/**
 * G00 buffer/graphic/composite/number/rectangle/capture/pixel-alpha
 * helpers, extracted from display.ts. SiglusDisplay passes
 * `this as unknown as SiglusDisplayGraphicsState` so plain-object
 * `.call()` invocation of the prototype delegates keeps working
 * (own-property stubs for `resource` / `readG00` / `graphic` /
 * `objectGraphic` / `compositeGraphic` / `looseGraphic` / `node` /
 * `captureStage` on plain receivers are honoured via the *Of seams).
 *
 * Native reference: anemoi SiglusEngine.exe, verified with
 * `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - G00BUF slot retention: 0x5d1050 loads the shared G00 resource
 *   (0x637c00), swaps it into the slot at +0xb8, releases the old
 *   handle, and reports non-null; slot bounds are checked against
 *   the configured count at 0x561bb2..0x561bd2 (G00BUF.CNT %d parse
 *   at 0x69d862 lives in system-commands.ts).
 * - Loose .bmp/.png loads (0x636220) and numbered sets (0x68d160,
 *   ".png" iff TYPE config at [0xae1abc]+0x14868 equals 1) return an
 *   empty album for missing/unloadable assets.
 * - Number sprites: object fields +0x1f0..+0x208 are stored by
 *   set_number_param at 0x55bd5d..0x55bdbd; formatting at
 *   0x603c81..0x604197 picks sign cuts 12/11/10 at
 *   0x603e5b..0x603e82, suppresses tumeruSign when dispZero != 0
 *   (0x603cbf..0x603cd9), and advances by space verbatim under
 *   spaceMod (0x603fdd..0x60417e) or by glyph width + space
 *   (fallback width at 0x604148).
 * - Pixel channels: the get-pixel dispatch at 0x55aa4b..0x55ab72
 *   truncates coordinates and yields 0 outside the graphic.
 * - Alpha hit paths: alpha_test (+0x368) is copied with setne at
 *   0x5fe427..0x5fe434; hit runs below treat any non-zero alpha
 *   byte as inside (alpha === 0 is outside).
 * - Captured BMPs carry a flag footer (0x66ce20).
 */
import {readsFreshBytes, type ByteSource} from '../../core/source.js';
import {WorkerPool} from '../../platform/worker-pool.js';
import {G00Image} from '../../formats/siglus/g00.js';
import {encodeCaptureBmp} from './capture.js';
import {MissingSiglusImageError} from './display-masks.js';
import type {G00WorkerRequest, G00WorkerResponse} from './g00-worker.js';
import {
  compositeReverseSubtract,
  type DrawObject,
  type Graphic,
  type SiglusCaptureOptions,
} from './object-events.js';
import {parseNumbers} from './mwnd.js';
import {configIntPrefix} from './syscom-state.js';
import {
  embeddedCut,
  isCompositeGraphic,
  layoutSiglusCompositeLayers,
  parseSiglusCompositeSpec,
} from './text-layout.js';

const GRAPHIC_CACHE_MAX_BYTES = 192 * 1024 * 1024;
const GRAPHIC_CACHE_MAX_ENTRIES = 256;
const COMPOSITE_CACHE_MAX_BYTES = 128 * 1024 * 1024;
const COMPOSITE_CACHE_MAX_ENTRIES = 96;
const NEXT_CAST_ATLAS_BYTES = 20 * 1024 * 1024;
const WORKER_BITMAP_MIN_PIXELS = 128 * 1024;
const emptyFiles: ReadonlyMap<string, ByteSource> = new Map();

export interface SiglusDisplayGraphicsState {
  files: ReadonlyMap<string, ByteSource>;
  config: ReadonlyMap<string, string>;
  signal: AbortSignal;
  width: number;
  height: number;
  stage?: {ownerDocument: Document};
  media?: Map<string, Promise<G00Image>>;
  g00Buffers?: Map<number, {path: string; image: Promise<G00Image>}>;
  g00Worker?: WorkerPool<G00WorkerRequest, G00WorkerResponse>;
  workerBitmapsUnavailable?: boolean;
  graphicCache?: Map<string, {graphic: Graphic; bytes: number; cuts: number}>;
  graphicCacheBytes?: number;
  inFlightGraphics?: Map<string, Promise<Graphic>>;
  compositeCache?: Map<string, {graphic: Graphic; bytes: number}>;
  compositeCacheBytes?: number;
  inFlightComposites?: Map<string, Promise<Graphic | undefined>>;
  numberGraphicCache?: Map<string, Graphic>;
  /** Small non-BG-evicted digit cuts (`name#cut`) for GPU-native number objects. */
  numberCutCache?: Map<string, Graphic>;
  /** Small non-BG-evicted weather particle cuts (`name#cut`) for GPU-native weather. */
  weatherCutCache?: Map<string, Graphic>;
  /** Resolved G00 cut counts (`name`) for weather range-mode clamping. */
  weatherCutCounts?: Map<string, number>;
  hitPaths?: WeakMap<Graphic, string>;
  castActorDirections?: Map<string, {prefix: string; direction: number}>;
  castAtlasWarm?: {bytes: Map<ByteSource, Promise<Uint8Array>>};
  sharedCastGraphics?: Map<ByteSource, Promise<Uint8Array>>;
  nextCastAtlasBytes?: Map<ByteSource, Promise<Uint8Array>>;
  resource?(name: string): Promise<G00Image>;
  readG00?(file: ByteSource): Promise<G00Image>;
  graphic?(name: string, pattern?: number): Promise<Graphic>;
  objectGraphic?(
    name: string,
    pattern: number,
    compositeLayer?: boolean,
  ): Promise<Graphic | undefined>;
  compositeGraphic?(specification: string): Promise<Graphic | undefined>;
  looseGraphic(filename: string): Promise<Graphic | undefined>;
  prepareG00Bitmap?(
    request: Exclude<G00WorkerRequest, Uint8Array>,
    area: number,
  ): Promise<{image: ImageBitmap | null; pixels?: Uint8ClampedArray<ArrayBuffer>} | undefined>;
  node?(graphic: Graphic, readFrequently?: boolean): HTMLCanvasElement;
  captureStage?(
    x?: number,
    y?: number,
    limit?: readonly [number, number],
  ): HTMLCanvasElement | undefined;
  rememberCastAtlasBytes?(file: ByteSource, bytes: Promise<Uint8Array>): void;
}

function filesOf(state: SiglusDisplayGraphicsState): ReadonlyMap<string, ByteSource> {
  return state.files ?? emptyFiles;
}
function mediaOf(state: SiglusDisplayGraphicsState): Map<string, Promise<G00Image>> {
  state.media ??= new Map();
  return state.media;
}
function g00BuffersOf(
  state: SiglusDisplayGraphicsState,
): Map<number, {path: string; image: Promise<G00Image>}> {
  state.g00Buffers ??= new Map();
  return state.g00Buffers;
}
function graphicCacheOf(
  state: SiglusDisplayGraphicsState,
): Map<string, {graphic: Graphic; bytes: number; cuts: number}> {
  state.graphicCache ??= new Map();
  return state.graphicCache;
}
function inFlightGraphicsOf(state: SiglusDisplayGraphicsState): Map<string, Promise<Graphic>> {
  state.inFlightGraphics ??= new Map();
  return state.inFlightGraphics;
}
function compositeCacheOf(
  state: SiglusDisplayGraphicsState,
): Map<string, {graphic: Graphic; bytes: number}> {
  state.compositeCache ??= new Map();
  return state.compositeCache;
}
function inFlightCompositesOf(
  state: SiglusDisplayGraphicsState,
): Map<string, Promise<Graphic | undefined>> {
  state.inFlightComposites ??= new Map();
  return state.inFlightComposites;
}
function numberGraphicCacheOf(state: SiglusDisplayGraphicsState): Map<string, Graphic> {
  state.numberGraphicCache ??= new Map();
  return state.numberGraphicCache;
}
function hitPathsOf(state: SiglusDisplayGraphicsState): WeakMap<Graphic, string> {
  state.hitPaths ??= new WeakMap();
  return state.hitPaths;
}

function resourceOf(state: SiglusDisplayGraphicsState, name: string): Promise<G00Image> {
  return state.resource ? state.resource(name) : siglusResource(state, name);
}
function readG00Of(state: SiglusDisplayGraphicsState, file: ByteSource): Promise<G00Image> {
  return state.readG00 ? state.readG00(file) : siglusReadG00(state, file);
}
function graphicOf(
  state: SiglusDisplayGraphicsState,
  name: string,
  pattern?: number,
): Promise<Graphic> {
  return state.graphic ? state.graphic(name, pattern) : siglusGraphic(state, name, pattern);
}
function objectGraphicOf(
  state: SiglusDisplayGraphicsState,
  name: string,
  pattern: number,
  compositeLayer = false,
): Promise<Graphic | undefined> {
  return state.objectGraphic
    ? state.objectGraphic(name, pattern, compositeLayer)
    : siglusObjectGraphic(state, name, pattern, compositeLayer);
}
function compositeGraphicOf(
  state: SiglusDisplayGraphicsState,
  specification: string,
): Promise<Graphic | undefined> {
  return state.compositeGraphic
    ? state.compositeGraphic(specification)
    : siglusCompositeGraphic(state, specification);
}
function looseGraphicOf(
  state: SiglusDisplayGraphicsState,
  filename: string,
): Promise<Graphic | undefined> {
  return state.looseGraphic ? state.looseGraphic(filename) : siglusLooseGraphic(state, filename);
}
function prepareBitmapOf(
  state: SiglusDisplayGraphicsState,
  request: Exclude<G00WorkerRequest, Uint8Array>,
  area: number,
) {
  return state.prepareG00Bitmap
    ? state.prepareG00Bitmap(request, area)
    : siglusPrepareG00Bitmap(state, request, area);
}
function nodeOf(
  state: SiglusDisplayGraphicsState,
  graphic: Graphic,
  readFrequently = false,
): HTMLCanvasElement {
  return state.node ? state.node(graphic, readFrequently) : siglusNode(graphic, readFrequently);
}
function captureStageOf(
  state: SiglusDisplayGraphicsState,
  x = 0,
  y = 0,
  limit?: readonly [number, number],
): HTMLCanvasElement | undefined {
  return state.captureStage?.(x, y, limit);
}

export async function siglusResource(
  state: SiglusDisplayGraphicsState,
  name: string,
): Promise<G00Image> {
  const key = name.toLowerCase();
  const path = `g00/${key}.g00`;
  const pose = /^(bs[123]_)([a-z][a-z0-9]\d)_base([1-9])\d$/.exec(key);
  if (pose && filesOf(state).has(path)) {
    const [, prefix, actor, direction] = pose;
    const directions = (state.castActorDirections ??= new Map());
    const hint = {prefix: prefix!, direction: Number(direction)};
    for (const key of [actor!, actor!.slice(0, 2)]) {
      directions.delete(key);
      directions.set(key, hint);
      if (directions.size > 64) directions.delete(directions.keys().next().value!);
    }
  }
  let pending = mediaOf(state).get(path);
  if (pending) {
    mediaOf(state).delete(path);
    mediaOf(state).set(path, pending);
  } else {
    const file = filesOf(state).get(path);
    if (!file) throw new MissingSiglusImageError(`Missing Siglus image ${name}`);
    for (const buffer of g00BuffersOf(state).values()) {
      if (buffer.path === path) return buffer.image;
    }
    pending = readG00Of(state, file);
    mediaOf(state).set(path, pending);
    void pending.catch(() => {
      if (mediaOf(state).get(path) === pending) mediaOf(state).delete(path);
    });
    if (mediaOf(state).size > 24) mediaOf(state).delete(mediaOf(state).keys().next().value!);
  }
  return pending;
}

export async function siglusSetG00Buffer(
  state: SiglusDisplayGraphicsState,
  slot: number,
  name?: string,
): Promise<void> {
  if (name === undefined) {
    g00BuffersOf(state).delete(slot);
    return;
  }
  // 0x5d1050 keeps a shared G00 resource alive for every cut while the slot is occupied.
  const buffer = {path: `g00/${name.toLowerCase()}.g00`, image: resourceOf(state, name)};
  g00BuffersOf(state).set(slot, buffer);
  try {
    await buffer.image;
  } catch (error) {
    if (g00BuffersOf(state).get(slot) === buffer) g00BuffersOf(state).delete(slot);
    if (!(error instanceof MissingSiglusImageError)) throw error;
  }
}

export function siglusClearG00Buffers(state: SiglusDisplayGraphicsState): void {
  g00BuffersOf(state).clear();
}

export async function siglusReadG00(
  state: SiglusDisplayGraphicsState,
  file: ByteSource,
): Promise<G00Image> {
  const signal = state.signal;
  signal.throwIfAborted();
  const pool = (state.g00Worker ??= new WorkerPool<G00WorkerRequest, G00WorkerResponse>(
    () => new Worker(new URL('./g00-worker.js', import.meta.url), {type: 'module'}),
  ));
  // Start file I/O independently of the decoder queue. Scene warming shares
  // the same compressed bytes, including a read that is still in flight.
  const read = () => file.read(0, file.size, signal);
  const sceneBytes = state.castAtlasWarm?.bytes.get(file);
  const retained = state.nextCastAtlasBytes?.get(file);
  const warming = state.sharedCastGraphics?.get(file) ?? retained ?? sceneBytes;
  const bytes = await (warming ? warming.catch(read) : read());
  signal.throwIfAborted();
  // A requested cast atlas is a better reuse candidate than a prediction.
  // Retain the existing compressed allocation across scene windows.
  if (state.nextCastAtlasBytes && (retained || sceneBytes) && file.size <= NEXT_CAST_ATLAS_BYTES) {
    state.rememberCastAtlasBytes?.(file, Promise.resolve(bytes));
  }
  if (pool.available) {
    // Transfer an owned file buffer. The scene cache and arbitrary sources
    // can still have other readers of their bytes.
    const ownedBuffer =
      !warming && readsFreshBytes(file) && bytes.buffer instanceof ArrayBuffer
        ? bytes.buffer
        : undefined;
    const input = ownedBuffer
      ? new Uint8Array(ownedBuffer, bytes.byteOffset, bytes.byteLength)
      : bytes.slice();
    const decoded = await pool.run(input, [input.buffer]);
    signal.throwIfAborted();
    if (decoded && 'data' in decoded) return new G00Image(decoded);
    if (ownedBuffer?.byteLength === 0) return new G00Image(await read());
  }
  return new G00Image(bytes);
}

export function siglusRememberGraphic(
  state: SiglusDisplayGraphicsState,
  key: string,
  graphic: Graphic,
  cuts: number,
): void {
  state.graphicCacheBytes ??= 0;
  const existing = graphicCacheOf(state).get(key);
  if (existing) {
    state.graphicCacheBytes -= existing.bytes;
    graphicCacheOf(state).delete(key);
  }
  const bytes = Math.max(4, graphic.width * graphic.height * (graphic.pixels ? 8 : 4));
  graphicCacheOf(state).set(key, {graphic, bytes, cuts});
  state.graphicCacheBytes += bytes;
  while (
    graphicCacheOf(state).size > GRAPHIC_CACHE_MAX_ENTRIES ||
    (state.graphicCacheBytes > GRAPHIC_CACHE_MAX_BYTES && graphicCacheOf(state).size > 1)
  ) {
    const oldestKey = graphicCacheOf(state).keys().next().value!;
    const oldest = graphicCacheOf(state).get(oldestKey)!;
    graphicCacheOf(state).delete(oldestKey);
    state.graphicCacheBytes -= oldest.bytes;
    // An active draw object can still own this cel after cache eviction.
  }
}

export function siglusRememberComposite(
  state: SiglusDisplayGraphicsState,
  key: string,
  graphic: Graphic,
): void {
  state.compositeCacheBytes ??= 0;
  const existing = compositeCacheOf(state).get(key);
  if (existing) {
    state.compositeCacheBytes -= existing.bytes;
    compositeCacheOf(state).delete(key);
  }
  const bytes = Math.max(4, graphic.width * graphic.height * (graphic.pixels ? 8 : 4));
  compositeCacheOf(state).set(key, {graphic, bytes});
  state.compositeCacheBytes += bytes;
  while (
    compositeCacheOf(state).size > COMPOSITE_CACHE_MAX_ENTRIES ||
    (state.compositeCacheBytes > COMPOSITE_CACHE_MAX_BYTES && compositeCacheOf(state).size > 1)
  ) {
    const oldestKey = compositeCacheOf(state).keys().next().value!;
    const oldest = compositeCacheOf(state).get(oldestKey)!;
    compositeCacheOf(state).delete(oldestKey);
    state.compositeCacheBytes -= oldest.bytes;
  }
}

export async function siglusObjectGraphic(
  state: SiglusDisplayGraphicsState,
  name: string,
  pattern: number,
  compositeLayer = false,
): Promise<Graphic | undefined> {
  if (pattern < 0 && !compositeLayer) return;
  if (isCompositeGraphic(name)) return pattern === 0 ? compositeGraphicOf(state, name) : undefined;
  const split = `${name}___${String(pattern).padStart(3, '0')}`;
  if (filesOf(state).has(`g00/${split.toLowerCase()}.g00`)) return graphicOf(state, split);
  const cut = embeddedCut(filesOf(state), name);
  if (cut) [name, pattern] = cut;
  // The rendered cut can outlive the much larger decompressed atlas.
  const cached = graphicCacheOf(state)?.get(`${name.toLowerCase()}#${pattern}`);
  if (cached && pattern >= 0 && pattern < cached.cuts) return graphicOf(state, name, pattern);
  // Native 0x636220 loads loose .bmp/.png files by full name (numbered
  // billboards via 0x68d160); a loose file never shadows an existing g00.
  if (
    pattern === 0 &&
    /\.(bmp|png)$/i.test(name) &&
    !filesOf(state).has(`g00/${name.toLowerCase()}.g00`)
  ) {
    const loose = await looseGraphicOf(state, name);
    if (loose) return loose;
  }
  let resource: G00Image;
  try {
    resource = await resourceOf(state, name);
  } catch (error) {
    // Native 1.1.141.3 0x636220 returns an empty album for missing assets.
    if (error instanceof MissingSiglusImageError) return undefined;
    throw error;
  }
  // 1.1.102.1 (0x6c4bae) clamps a composite layer's cut before drawing it.
  if (compositeLayer && resource.count > 0)
    pattern = Math.max(0, Math.min(pattern, resource.count - 1));
  if (pattern >= resource.count) return;
  return graphicOf(state, name, pattern);
}

export async function siglusGraphicCutCount(
  state: SiglusDisplayGraphicsState,
  name: string,
): Promise<number> {
  if (!name) return 0;
  if (isCompositeGraphic(name)) return 1;
  try {
    return (await resourceOf(state, embeddedCut(filesOf(state), name)?.[0] ?? name)).count;
  } catch (error) {
    if (error instanceof MissingSiglusImageError) return 0;
    throw error;
  }
}

export async function siglusCompositeGraphic(
  state: SiglusDisplayGraphicsState,
  specification: string,
): Promise<Graphic | undefined> {
  const cached = compositeCacheOf(state).get(specification);
  if (cached) {
    compositeCacheOf(state).delete(specification);
    compositeCacheOf(state).set(specification, cached);
    return cached.graphic;
  }
  const inflight = inFlightCompositesOf(state).get(specification);
  if (inflight) return inflight;
  const job = (async () => {
    const {explicitDim, layers: parsed} = parseSiglusCompositeSpec(specification);
    const frames = await Promise.all(
      parsed.map((p) => objectGraphicOf(state, p.name, p.pattern, true)),
    );
    const loaded: {frame: Graphic; dx: number; dy: number; blend?: string}[] = [];
    for (let idx = 0; idx < parsed.length; idx++) {
      const frame = frames[idx];
      if (!frame) return undefined;
      const p = parsed[idx]!;
      loaded.push({frame, dx: p.dx, dy: p.dy, blend: p.blend});
    }
    const {width, height, baseX, baseY, baseCenterX, baseCenterY, placements} =
      layoutSiglusCompositeLayers(loaded, explicitDim);
    if (width <= 0 || height <= 0 || width * height > 16_777_216)
      throw new Error('Invalid Siglus composite image dimensions');
    // Only the composition needs a drawing context. Retain its immutable
    // bitmap so a long route cannot lose the cached cel's Canvas2D context.
    const composition = new OffscreenCanvas(width, height);
    // Ordinary blends can remain accelerated. Reverse subtract needs readbacks.
    const readback = loaded.some(({blend}) => blend === '2');
    const context = composition.getContext('2d', {willReadFrequently: readback})!;
    for (const [idx, {frame, blend}] of loaded.entries()) {
      if (frame.width <= 0 || frame.height <= 0) continue;
      const {drawX, drawY} = placements[idx]!;
      if (blend === '2') {
        const srcCanvas = new OffscreenCanvas(frame.width, frame.height);
        const srcCtx = srcCanvas.getContext('2d', {willReadFrequently: true})!;
        srcCtx.drawImage(frame.image, 0, 0);
        const srcImg = srcCtx.getImageData(0, 0, frame.width, frame.height);
        const dstImg = context.getImageData(0, 0, width, height);
        compositeReverseSubtract(
          dstImg.data,
          width,
          height,
          srcImg.data,
          frame.width,
          frame.height,
          drawX,
          drawY,
        );
        context.putImageData(dstImg, 0, 0);
      } else {
        context.globalCompositeOperation =
          blend === '4'
            ? 'screen'
            : blend === '3'
              ? 'multiply'
              : blend === '1'
                ? 'lighter'
                : 'source-over';
        context.drawImage(frame.image, drawX, drawY);
      }
    }
    const result: Graphic = {
      image: composition.transferToImageBitmap(),
      width,
      height,
      x: baseX,
      y: baseY,
      centerX: baseCenterX,
      centerY: baseCenterY,
    };
    siglusRememberComposite(state, specification, result);
    return result;
  })();
  inFlightCompositesOf(state).set(specification, job);
  try {
    return await job;
  } finally {
    if (inFlightCompositesOf(state).get(specification) === job) {
      inFlightCompositesOf(state).delete(specification);
    }
  }
}

export async function siglusGraphic(
  state: SiglusDisplayGraphicsState,
  name: string,
  pattern = 0,
): Promise<Graphic> {
  const cacheKey = `${name.toLowerCase()}#${pattern}`;
  const cached = graphicCacheOf(state).get(cacheKey);
  if (cached) {
    graphicCacheOf(state).delete(cacheKey);
    graphicCacheOf(state).set(cacheKey, cached);
    return cached.graphic;
  }
  const inflight = inFlightGraphicsOf(state).get(cacheKey);
  if (inflight) return inflight;
  const job = (async (): Promise<Graphic> => {
    const resource = await resourceOf(state, name);
    state.signal.throwIfAborted();
    let result: Graphic & {image: ImageBitmap};
    if (resource.type === 3) {
      const jpeg = new Blob([resource.jpeg()], {type: 'image/jpeg'});
      const prepared = await prepareBitmapOf(state, jpeg, resource.width * resource.height);
      const image = prepared?.image ?? (await createImageBitmap(jpeg));
      result = {
        image,
        width: image.width,
        height: image.height,
        x: 0,
        y: 0,
        centerX: 0,
        centerY: 0,
      };
    } else {
      const {width, height, x, y, centerX, centerY, contentBounds, rgba} =
        resource.rgbaFrame(pattern);
      const prepared = await prepareBitmapOf(state, {pixels: rgba, width, height}, width * height);
      // A terminated worker may have detached the transfer before returning it.
      const pixels =
        prepared?.pixels ?? (rgba.byteLength ? rgba : resource.rgbaFrame(pattern).rgba);
      const image =
        prepared?.image ??
        (await createImageBitmap(new ImageData(pixels, width, height), {
          colorSpaceConversion: 'none',
        }));
      result = {image, width, height, x, y, centerX, centerY, contentBounds, pixels};
    }
    if (state.signal.aborted) {
      result.image.close();
      state.signal.throwIfAborted();
    }
    siglusRememberGraphic(state, cacheKey, result, resource.count);
    return result;
  })();
  inFlightGraphicsOf(state).set(cacheKey, job);
  try {
    return await job;
  } finally {
    if (inFlightGraphicsOf(state).get(cacheKey) === job) {
      inFlightGraphicsOf(state).delete(cacheKey);
    }
  }
}

export async function siglusPrepareG00Bitmap(
  state: SiglusDisplayGraphicsState,
  request: Exclude<G00WorkerRequest, Uint8Array>,
  area: number,
) {
  const worker = state.g00Worker;
  if (area < WORKER_BITMAP_MIN_PIXELS || state.workerBitmapsUnavailable || !worker?.available)
    return;
  const transfer = 'pixels' in request ? [request.pixels.buffer] : [];
  const prepared = await worker.run(request, transfer);
  if (!prepared || !('image' in prepared)) {
    state.workerBitmapsUnavailable = true;
    state.signal.throwIfAborted();
    return;
  }
  if (state.signal.aborted) {
    prepared.image?.close();
    state.signal.throwIfAborted();
  }
  if (!prepared.image) state.workerBitmapsUnavailable = true;
  return prepared;
}

const SIGLUS_SMALL_CUT_CACHE_MAX = 512;

export function siglusCacheNumberCut(
  state: SiglusDisplayGraphicsState,
  name: string,
  cut: number,
  graphic: Graphic,
): void {
  if (!name || cut < 0) return;
  const cache = (state.numberCutCache ??= new Map());
  const key = `${name.toLowerCase()}#${cut}`;
  cache.delete(key);
  cache.set(key, graphic);
  while (cache.size > SIGLUS_SMALL_CUT_CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export function siglusCacheWeatherCut(
  state: SiglusDisplayGraphicsState,
  name: string,
  cut: number,
  graphic: Graphic,
): void {
  if (!name || cut < 0) return;
  const cache = (state.weatherCutCache ??= new Map());
  const key = `${name.toLowerCase()}#${cut}`;
  cache.delete(key);
  cache.set(key, graphic);
  while (cache.size > SIGLUS_SMALL_CUT_CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** Unique non-negative G00 digit/sign cuts required to render `spec` on GPU. */
export function siglusNumberRequiredCuts(spec: NonNullable<DrawObject['number']>): number[] {
  const intVal = Math.trunc(spec.value) | 0;
  const digits = intVal === -2147483648 ? '' : String(Math.abs(intVal));
  const signIndex = intVal < 0 ? 10 : spec.dispSign ? (intVal > 0 ? 11 : 12) : -1;
  const cuts = new Set<number>([0]);
  if (signIndex >= 0) cuts.add(signIndex);
  for (const ch of digits) cuts.add(ch.charCodeAt(0) - 48);
  return [...cuts];
}

export async function siglusNumberGraphic(
  state: SiglusDisplayGraphicsState,
  name: string,
  spec: NonNullable<DrawObject['number']>,
): Promise<Graphic | undefined> {
  if (!name) return undefined;
  const cacheKey = `${name.toLowerCase()}:${Math.trunc(spec.value)}:${spec.ketaMax}:${spec.dispZero}:${spec.dispSign}:${spec.tumeruSign}:${spec.spaceMod}:${spec.space}`;
  const cached = numberGraphicCacheOf(state).get(cacheKey);
  if (cached) {
    numberGraphicCacheOf(state).delete(cacheKey);
    numberGraphicCacheOf(state).set(cacheKey, cached);
    return cached;
  }
  const baseDigit = await objectGraphicOf(state, name, 0);
  if (!baseDigit) return undefined;
  siglusCacheNumberCut(state, name, 0, baseDigit);
  // Native 1.1.141.3 0x603c81..0x604197:
  // - sign cut: <0 -> 10 (always), >0 -> 11 (when dispSign), ===0 -> 12 (when dispSign)
  // - tumeruSign is suppressed when dispZero != 0 (0x603cbf..0x603cd9)
  // - spaceMod != 0 advances by spec.space verbatim (0x603fdd..0x603ff2);
  //   spaceMod == 0 advances by (glyph?.width ?? cellW) + spec.space (0x604148).
  const intVal = Math.trunc(spec.value) | 0;
  // Native abs (0x603c87..0x603c90 cdq/xor/sub) wraps INT32_MIN to itself;
  // its unsigned digit-count loop then exits at 0x603cfb (jle) with zero
  // digits, so only the sign/pad slots are drawn for that one value.
  const digits = intVal === -2147483648 ? '' : String(Math.abs(intVal));
  const signIndex = intVal < 0 ? 10 : spec.dispSign ? (intVal > 0 ? 11 : 12) : -1;
  const packSign = Boolean(spec.tumeruSign) && !spec.dispZero;
  const keta = Math.max(spec.ketaMax || 0, digits.length);
  const padCount = Math.max(0, keta - digits.length);
  const slots: number[] = [];
  if (signIndex >= 0 && !packSign) slots.push(signIndex);
  for (let i = 0; i < padCount; i++) slots.push(spec.dispZero ? 0 : -1);
  if (signIndex >= 0 && packSign) slots.push(signIndex);
  for (const ch of digits) slots.push(ch.charCodeAt(0) - 48);
  const glyphs = await Promise.all(
    slots.map((idx) => (idx >= 0 ? objectGraphicOf(state, name, idx) : Promise.resolve(undefined))),
  );
  for (let i = 0; i < slots.length; i++) {
    const idx = slots[i]!;
    const g = glyphs[i];
    if (idx >= 0 && g) siglusCacheNumberCut(state, name, idx, g);
  }
  const cellW = baseDigit.width;
  const cellH = Math.max(baseDigit.height, ...glyphs.map((g) => g?.height ?? 0));
  const xs: number[] = [];
  let cursorX = 0;
  let maxRight = cellW;
  for (let i = 0; i < glyphs.length; i++) {
    xs.push(cursorX);
    const g = glyphs[i];
    const w = g ? g.width : cellW;
    if (cursorX + w > maxRight) maxRight = cursorX + w;
    cursorX += spec.spaceMod ? spec.space | 0 : w + (spec.space | 0);
  }
  const width = Math.max(1, maxRight);
  const height = Math.max(1, cellH);
  const image = document.createElement('canvas');
  image.width = width;
  image.height = height;
  const context = image.getContext('2d')!;
  for (let i = 0; i < glyphs.length; i++) {
    const g = glyphs[i];
    if (g) context.drawImage(g.image, xs[i]!, 0);
  }
  const graphic: Graphic = {
    image,
    width,
    height,
    x: baseDigit.x,
    y: baseDigit.y,
    centerX: baseDigit.centerX,
    centerY: baseDigit.centerY,
  };
  numberGraphicCacheOf(state).set(cacheKey, graphic);
  if (numberGraphicCacheOf(state).size > 256)
    numberGraphicCacheOf(state).delete(numberGraphicCacheOf(state).keys().next().value!);
  return graphic;
}

export function siglusRectangle(
  width: number,
  height: number,
  r: number,
  g: number,
  b: number,
  alpha: number,
  x = 0,
  y = 0,
): Graphic {
  const image = document.createElement('canvas');
  image.width = width;
  image.height = height;
  const context = image.getContext('2d')!;
  if (width > 0 && height > 0) {
    context.fillStyle = `rgba(${r},${g},${b},${alpha / 255})`;
    context.fillRect(0, 0, width, height);
  }
  return {image, width, height, x, y, centerX: 0, centerY: 0};
}

export function siglusCaptureThumbnail(state: SiglusDisplayGraphicsState): string | undefined {
  // 1.1.141.3 loader: SAVE_THUMB.USE is setne(%d) (store at 0x69ceab, preset
  // byte 0 at 0x696378), SIZE is '%d , %d' all-or-nothing (0x69cef6) with
  // preset (200, 150) at 0x696389/0x696393, and TYPE is a raw %d dword
  // (store at 0x69cee0, preset 0 at 0x69637f) compared against 1 at runtime.
  if (configIntPrefix(state.config?.get('SAVE_THUMB.USE'), 0) === 0) return;
  const [width, height] = parseNumbers(
    state.config ?? new Map(),
    'SAVE_THUMB.SIZE',
    [200, 150],
  ) as [number, number];
  if (!width || !height || width > state.width! || height > state.height!) return;
  const stage = captureStageOf(state);
  if (!stage) return;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')!.drawImage(stage, 0, 0, width, height);
  return configIntPrefix(state.config?.get('SAVE_THUMB.TYPE'), 0) === 1
    ? canvas.toDataURL('image/png')
    : canvas.toDataURL('image/jpeg', 0.8);
}

export async function siglusCapturePng(
  state: SiglusDisplayGraphicsState,
  x: number,
  y: number,
  {limit, overlay, size}: SiglusCaptureOptions = {},
): Promise<Uint8Array | undefined> {
  let stage = captureStageOf(state, x, y, limit);
  if (!stage) return;
  if (overlay && filesOf(state).has(`g00/${overlay.toLowerCase()}.g00`)) {
    const graphic = await graphicOf(state, overlay);
    stage.getContext('2d')!.drawImage(graphic.image, 0, 0);
  }
  if (size && (size[0] !== stage.width || size[1] !== stage.height)) {
    const result = document.createElement('canvas');
    [result.width, result.height] = size;
    const context = result.getContext('2d')!;
    context.fillStyle = 'black';
    context.fillRect(0, 0, result.width, result.height);
    context.drawImage(stage, 0, 0);
    stage = result;
  }
  const blob = await new Promise<Blob | null>((resolve) => stage.toBlob(resolve, 'image/png'));
  if (blob) return new Uint8Array(await blob.arrayBuffer());
}

export async function siglusCapturedGraphic(bytes: Uint8Array, bmp = false): Promise<Graphic> {
  // Member-314 bmp captures carry BMP bytes plus the flag footer
  // (0x66ce20); select the blob type by source format (Pillar2 #1295).
  const image = await createImageBitmap(
    new Blob([new Uint8Array(bytes)], {type: bmp ? 'image/bmp' : 'image/png'}),
  );
  return {image, width: image.width, height: image.height, x: 0, y: 0, centerX: 0, centerY: 0};
}

export async function siglusLooseGraphic(
  state: SiglusDisplayGraphicsState,
  filename: string,
): Promise<Graphic | undefined> {
  const key = filename.toLowerCase();
  const file = filesOf(state).get(key);
  if (!file) return;
  let image: ImageBitmap;
  try {
    const bytes = await file.read(0, file.size, state.signal);
    const type = key.endsWith('.png') ? 'image/png' : 'image/bmp';
    image = await createImageBitmap(new Blob([new Uint8Array(bytes)], {type}));
  } catch (error) {
    if (state.signal.aborted) throw error;
    // Native 0x636220 returns an empty album for unloadable assets.
    return;
  }
  if (state.signal.aborted) {
    image.close();
    state.signal.throwIfAborted();
  }
  const graphic: Graphic = {
    image,
    width: image.width,
    height: image.height,
    x: 0,
    y: 0,
    centerX: 0,
    centerY: 0,
  };
  siglusRememberGraphic(state, `${key}#0`, graphic, 1);
  return graphic;
}

export async function siglusNumberedLooseGraphic(
  state: SiglusDisplayGraphicsState,
  stem: string,
): Promise<{filename: string; graphic: Graphic} | undefined> {
  // Native 0x68d160 selects ".png" iff the TYPE config global
  // ([0xae1abc]+0x14868) equals 1, else ".bmp" (default 0 stored at
  // 0x69637f; TYPE parsed at 0x69cee0). The TS config layer has no TYPE
  // source, so probe the native default first — shipped numbered sets
  // contain a single format (Pillar2 #1004).
  for (const extension of ['.bmp', '.png']) {
    const filename = `${stem}${extension}`;
    const graphic = await looseGraphicOf(state, filename);
    if (graphic) return {filename, graphic};
  }
  return;
}

export async function siglusCaptureBmp(
  state: SiglusDisplayGraphicsState,
  png: Uint8Array,
  flags: readonly number[],
): Promise<Uint8Array> {
  const image = await createImageBitmap(new Blob([new Uint8Array(png)], {type: 'image/png'}));
  try {
    const surface = (state.stage?.ownerDocument ?? document).createElement('canvas');
    surface.width = image.width;
    surface.height = image.height;
    const context = surface.getContext('2d', {willReadFrequently: true})!;
    context.drawImage(image, 0, 0);
    return encodeCaptureBmp(context.getImageData(0, 0, image.width, image.height), flags);
  } finally {
    image.close();
  }
}

export async function siglusSavedThumbnail(url: string): Promise<Graphic> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return {
    image,
    width: image.naturalWidth,
    height: image.naturalHeight,
    x: 0,
    y: 0,
    centerX: 0,
    centerY: 0,
  };
}

export function siglusGraphicPixelChannel(
  state: SiglusDisplayGraphicsState,
  graphic: Graphic,
  x: number,
  y: number,
  channel: 0 | 1 | 2 | 3,
): number {
  const ix = Math.trunc(x);
  const iy = Math.trunc(y);
  if (ix < 0 || iy < 0 || ix >= graphic.width || iy >= graphic.height) return 0;
  if (graphic.pixels) {
    return graphic.pixels[(iy * graphic.width + ix) * 4 + channel]!;
  }
  const canvas =
    graphic.image instanceof HTMLCanvasElement ? graphic.image : nodeOf(state, graphic, true);
  return canvas.getContext('2d')!.getImageData(ix, iy, 1, 1).data[channel]!;
}

export function siglusGraphicAlpha(
  state: SiglusDisplayGraphicsState,
  graphic: Graphic,
  x: number,
  y: number,
): number {
  return siglusGraphicPixelChannel(state, graphic, x, y, 3);
}

export function siglusNode(graphic: Graphic, readFrequently = false): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = graphic.width;
  canvas.height = graphic.height;
  canvas.style.cssText = `position:absolute;left:${graphic.x}px;top:${graphic.y}px`;
  if (graphic.width > 0 && graphic.height > 0) {
    const image = graphic.image;
    const context = canvas.getContext('2d', {willReadFrequently: readFrequently})!;
    const draw = () => context.drawImage(image, 0, 0);
    draw();
    if (!readFrequently) {
      canvas.addEventListener('contextrestored', () => {
        if (canvas.isConnected) draw();
      });
    }
  }
  return canvas;
}

export function siglusButtonHitPath(
  state: SiglusDisplayGraphicsState,
  frame: Graphic,
  canvas: HTMLCanvasElement,
  object: DrawObject,
): string {
  const {width, height} = frame;
  const cached = object.alphaTest ? hitPathsOf(state).get(frame) : undefined;
  if (cached !== undefined) return cached;
  const [cutLeft, cutTop, cutRight, cutBottom] = frame.contentBounds ?? [0, 0, width, height];
  const left = Math.max(0, cutLeft);
  const top = Math.max(0, cutTop);
  const right = Math.min(width, cutRight);
  const bottom = Math.min(height, cutBottom);
  if (right <= left || bottom <= top) return 'inset(100%)';
  if (!object.alphaTest) return `inset(${top}px ${width - right}px ${height - bottom}px ${left}px)`;
  const data =
    frame.pixels ??
    (canvas ? canvas.getContext('2d')?.getImageData(0, 0, width, height).data : undefined);
  if (!data) return `inset(${top}px ${width - right}px ${height - bottom}px ${left}px)`;
  const runs: string[] = [];
  for (let row = top; row < bottom; row++) {
    let column = left;
    while (column < right) {
      while (column < right && data[(row * width + column) * 4 + 3] === 0) column++;
      const start = column;
      while (column < right && data[(row * width + column) * 4 + 3] !== 0) column++;
      const length = column - start;
      if (length) runs.push(`M${start} ${row}h${length}v1h${-length}z`);
    }
  }
  const path = runs.length ? `path("${runs.join('')}")` : 'inset(100%)';
  hitPathsOf(state).set(frame, path);
  return path;
}
