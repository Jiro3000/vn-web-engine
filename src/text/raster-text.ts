import {intersectRect, type Rect} from '../graphics/surface.js';
import type {TextOutline, TextShadow} from './glyph-slots.js';
import {recordRuntimeMetric} from '../platform/runtime-performance.js';

/** Optional presentation provenance. These objects never replace engine-owned pixels. */
export interface RasterTextStorage {
  readonly bytes: Uint8Array;
  cloneRange(offset: number, length: number): RasterTextStorage;
}
export interface RasterTextBitmap {
  storage: RasterTextStorage | null;
  offset: number;
  stride: number;
  bytesPerPixel: number;
  width: number;
  height: number;
  /** A presentation owner can isolate control text from neighboring body text. */
  rasterTextFlow?: string;
}
export interface RasterTextGlyph extends Rect {
  id: number;
  flow?: string;
  text: string;
  clip: Rect;
  size: number;
  family: string;
  bold: boolean;
  /** CSS font weight; `bold` is true from 600. */
  weight: number;
  /** Native glyph width relative to `size`; advances beyond the glyph are spacing. */
  stretch: number;
  /** Fixed advance of a full-width cell in bitmap pixels. */
  pitch?: number;
  vertical: boolean;
  color: number;
  alpha: number;
  outline?: TextOutline;
  shadows?: readonly TextShadow[];
}
export interface RasterTextStyle {
  size?: number;
  family?: string;
  bold?: boolean;
  weight?: number;
  stretch?: number;
  pitch?: number;
  vertical?: boolean;
  decorative?: boolean;
  color?: number;
  alpha?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}
interface Plane {
  bitmap: RasterTextBitmap;
  blank: RasterTextStorage;
  glyphs: RasterTextGlyph[];
  clearedBytes: number;
  receivedText: boolean;
  differenceByte: number;
}
const planes = new WeakMap<RasterTextStorage, Plane>();
let nextGlyph = 0;
let depth = 0;
let presentationReplay = false;

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

function storageByteLength(storage: RasterTextStorage | null | undefined): number | null {
  if (!storage || typeof storage !== 'object') return null;
  const length = (storage as {byteLength?: unknown}).byteLength;
  if (typeof length === 'number') return Number.isSafeInteger(length) && length >= 0 ? length : null;
  let bytes: unknown;
  try {
    bytes = storage.bytes;
  } catch {
    return null;
  }
  return bytes instanceof Uint8Array ? bytes.length : null;
}

function validBitmap(bitmap: RasterTextBitmap): boolean {
  if (!bitmap || typeof bitmap !== 'object') return false;
  const length = storageByteLength(bitmap.storage);
  if (length === null) return false;
  const {offset, stride, bytesPerPixel, width, height} = bitmap;
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(stride) ||
    !Number.isSafeInteger(bytesPerPixel) ||
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height)
  )
    return false;
  if (offset < 0 || stride <= 0 || bytesPerPixel <= 0 || width <= 0 || height <= 0) return false;
  const rowBytes = width * bytesPerPixel;
  if (!Number.isSafeInteger(rowBytes) || stride < rowBytes) return false;
  const end = offset + (height - 1) * stride + rowBytes;
  return Number.isSafeInteger(end) && end <= length;
}

function bitmapBytes(bitmap: RasterTextBitmap): Uint8Array | null {
  if (!validBitmap(bitmap)) return null;
  let bytes: unknown;
  try {
    bytes = bitmap.storage!.bytes;
  } catch {
    return null;
  }
  return bytes instanceof Uint8Array ? bytes : null;
}

function finiteRect(rect: unknown): rect is Rect {
  return (
    !!rect &&
    typeof rect === 'object' &&
    finite((rect as Rect).x) &&
    finite((rect as Rect).y) &&
    finite((rect as Rect).width) &&
    finite((rect as Rect).height) &&
    (rect as Rect).width >= 0 &&
    (rect as Rect).height >= 0
  );
}

function sanitizeOutline(outline: unknown): TextOutline | undefined {
  if (!outline || typeof outline !== 'object') return undefined;
  const value = outline as TextOutline;
  if (
    !finite(value.radiusX) ||
    !finite(value.radiusY) ||
    value.radiusX < 0 ||
    value.radiusY < 0 ||
    !finite(value.color) ||
    !finite(value.alpha)
  )
    return undefined;
  if (
    value.weights !== undefined &&
    (!Array.isArray(value.weights) || !value.weights.every((weight) => finite(weight)))
  )
    return undefined;
  return value;
}

function sanitizeShadows(shadows: unknown): readonly TextShadow[] | undefined {
  if (!Array.isArray(shadows)) return undefined;
  const valid = shadows.filter(
    (shadow): shadow is TextShadow =>
      !!shadow &&
      typeof shadow === 'object' &&
      finite(shadow.x) &&
      finite(shadow.y) &&
      finite(shadow.color) &&
      finite(shadow.alpha),
  );
  return valid.length === shadows.length ? shadows : valid;
}

/** Clips may differ while one semantic glyph retains the same identity/geometry. */
export function rasterTextGlyphKey(g: RasterTextGlyph): string {
  return JSON.stringify([g.flow ?? null, g.id, g.x, g.y, g.width, g.height]);
}

/** A textless presentation may contain transparent pixels where native ink was
 * nonzero. Kernels can handle that presentation-only degeneracy without changing
 * the original invocation's arithmetic or faults. */
export function isRasterTextPresentation(): boolean {
  return presentationReplay;
}

function bounds(bitmap: RasterTextBitmap): Rect {
  return {x: 0, y: 0, width: bitmap.width, height: bitmap.height};
}
/** A descriptor crop changes only its origin; shared allocations retain one text plane. */
function origin(bitmap: RasterTextBitmap, plane: Plane): [number, number] {
  const delta = bitmap.offset - plane.bitmap.offset;
  const y = Math.floor(delta / plane.bitmap.stride);
  return [(delta - y * plane.bitmap.stride) / plane.bitmap.bytesPerPixel, y];
}
function shifted(rect: Rect, x: number, y: number): Rect {
  return {...rect, x: rect.x + x, y: rect.y + y};
}
function removeRegion(plane: Plane, region: Rect): void {
  let kept: RasterTextGlyph[] | undefined;
  for (let i = 0; i < plane.glyphs.length; i++) {
    const glyph = plane.glyphs[i]!,
      c = glyph.clip;
    const x = Math.max(c.x, region.x),
      y = Math.max(c.y, region.y),
      width = Math.min(c.x + c.width, region.x + region.width) - x,
      height = Math.min(c.y + c.height, region.y + region.height) - y;
    if (!(width > 0 && height > 0)) {
      kept?.push(glyph);
      continue;
    }
    // Damage usually misses most glyphs or covers them completely. Allocate
    // only surviving fragments, retaining their top/bottom/left/right order.
    kept ??= plane.glyphs.slice(0, i);
    const top = y - c.y,
      bottom = c.y + c.height - y - height,
      left = x - c.x,
      right = c.x + c.width - x - width;
    if (c.width > 0 && top > 0)
      kept.push({...glyph, clip: {x: c.x, y: c.y, width: c.width, height: top}});
    if (c.width > 0 && bottom > 0)
      kept.push({...glyph, clip: {x: c.x, y: y + height, width: c.width, height: bottom}});
    if (left > 0) kept.push({...glyph, clip: {x: c.x, y, width: left, height}});
    if (right > 0) kept.push({...glyph, clip: {x: x + width, y, width: right, height}});
  }
  if (kept) plane.glyphs = kept;
}
function ensure(bitmap: RasterTextBitmap): Plane | undefined {
  if (!validBitmap(bitmap)) return;
  const storage = bitmap.storage;
  if (!storage || typeof storage.cloneRange !== 'function') return;
  let plane = planes.get(storage);
  if (!plane) {
    // cloneRange preserves the engine's initialization/liveness semantics.
    depth++;
    try {
      let bytes: unknown, blank: RasterTextStorage | undefined;
      try {
        bytes = storage.bytes;
        if (!(bytes instanceof Uint8Array)) return;
        blank = storage.cloneRange(0, bytes.length);
      } catch {
        return;
      }
      if (
        !blank ||
        typeof blank !== 'object' ||
        !(blank.bytes instanceof Uint8Array) ||
        blank.bytes.length !== bytes.length
      )
        return;
      plane = {
        bitmap: {...bitmap, offset: 0},
        blank,
        glyphs: [],
        clearedBytes: 0,
        receivedText: false,
        differenceByte: -1,
      };
      planes.set(storage, plane);
    } finally {
      depth--;
    }
  }
  return plane;
}

/** Cropped clears can erase the last text without ever clearing a whole allocation at once. */
function retireClearedPlane(bitmap: RasterTextBitmap, plane: Plane): void {
  const storage = bitmap.storage;
  if (!storage) return;
  const length = storage.bytes.length;
  plane.clearedBytes += Math.min(length, bitmap.width * bitmap.height * bitmap.bytesPerPixel);
  if (!(plane.clearedBytes >= length)) return;
  plane.clearedBytes = 0;
  const receivedText = plane.receivedText;
  plane.receivedText = false;
  // An entire redraw can clear old text and immediately draw it again. Avoid
  // repeated full scans or retiring/recloning that still-active presentation.
  if (receivedText || plane.glyphs.length !== 0) return;
  const original = storage.bytes,
    blank = plane.blank.bytes;
  if (
    original.length !== blank.length ||
    !(original.buffer instanceof ArrayBuffer) ||
    !(blank.buffer instanceof ArrayBuffer)
  )
    return;
  // Unchanged decorative ink can have no glyphs or incoming text. Remember a
  // failed comparison so later clears elsewhere do not rescan the allocation.
  if (plane.differenceByte >= 0 && original[plane.differenceByte] !== blank[plane.differenceByte])
    return;
  recordRuntimeMetric('text.raster.retirement-checks', 1);
  let byte = 0;
  if (((original.byteOffset | blank.byteOffset) & 3) === 0) {
    const words = Math.floor(length / 4),
      first = new Uint32Array(original.buffer, original.byteOffset, words),
      second = new Uint32Array(blank.buffer, blank.byteOffset, words);
    for (let index = 0; index < words; index++)
      if (first[index] !== second[index]) {
        byte = index * 4;
        while (original[byte] === blank[byte]) byte++;
        plane.differenceByte = byte;
        return;
      }
    byte = words * 4;
  }
  for (; byte < length; byte++)
    if (original[byte] !== blank[byte]) {
      plane.differenceByte = byte;
      return;
    }
  // Empty glyph metadata alone is insufficient: decorative ink has no glyphs.
  // Only byte equality proves this alternate plane no longer contributes.
  planes.delete(storage);
  recordRuntimeMetric('text.raster.retired-stale-planes', 1);
}

export function readRasterText(bitmap: RasterTextBitmap): RasterTextGlyph[] {
  if (!validBitmap(bitmap)) return [];
  const plane = planes.get(bitmap.storage!);
  if (!plane) return [];
  const [x, y] = origin(bitmap, plane);
  const output: RasterTextGlyph[] = [];
  for (const glyph of plane.glyphs) {
    const left = glyph.clip.x - x,
      top = glyph.clip.y - y,
      cx = Math.max(left, 0),
      cy = Math.max(top, 0),
      width = Math.min(left + glyph.clip.width, bitmap.width) - cx,
      height = Math.min(top + glyph.clip.height, bitmap.height) - cy;
    if (width > 0 && height > 0)
      output.push({
        ...glyph,
        flow: bitmap.rasterTextFlow ?? glyph.flow,
        x: glyph.x - x,
        y: glyph.y - y,
        clip: {x: cx, y: cy, width, height},
      });
  }
  return output;
}
export function rasterTextBitmap<T extends RasterTextBitmap>(bitmap: T): T {
  if (!validBitmap(bitmap)) return bitmap;
  const plane = planes.get(bitmap.storage!);
  return plane ? ({...bitmap, storage: plane.blank} as T) : bitmap;
}
/** Restores a storage's text metadata, not its pixels, to the state at this call. */
export function snapshotRasterText(storage: RasterTextStorage): () => void {
  const plane = storage && typeof storage === 'object' ? planes.get(storage) : undefined;
  const glyphs = plane?.glyphs.map((g) => ({...g, clip: {...g.clip}})),
    receivedText = plane?.receivedText,
    clearedBytes = plane?.clearedBytes;
  return () => {
    if (plane === undefined) {
      if (storage && typeof storage === 'object') planes.delete(storage);
      return;
    }
    plane.glyphs = glyphs!.map((g) => ({...g, clip: {...g.clip}}));
    plane.receivedText = receivedText!;
    plane.clearedBytes = clearedBytes!;
    plane.differenceByte = -1;
    planes.set(storage, plane);
  };
}
export function hasRasterText(bitmap: RasterTextBitmap): boolean {
  return !!bitmap && validBitmap(bitmap) && !!bitmap.storage && planes.has(bitmap.storage);
}
/** Both planes receive the same draw in a region already cleared of text. */
export function syncTextlessPixels(bitmap: RasterTextBitmap): void {
  if (!validBitmap(bitmap)) return;
  const original = bitmap.storage;
  if (!original || !bitmapBytes(bitmap)) return;
  const plane = planes.get(original);
  if (!plane) return;
  let bytes: unknown;
  try {
    bytes = original.bytes;
  } catch {
    return;
  }
  if (!(bytes instanceof Uint8Array)) return;
  // A native reallocation can replace the byte array after the blank plane was
  // cloned. Its rows no longer align with that plane; writing them would run
  // past the clone, so treat the descriptor as stale like the clear path does.
  if (plane.blank.bytes.length !== bytes.length) return;
  const length = bitmap.width * bitmap.bytesPerPixel;
  for (let y = 0, at = bitmap.offset; y < bitmap.height; y++, at += bitmap.stride)
    plane.blank.bytes.set(bytes.subarray(at, at + length), at);
}
/** Forget glyphs in a region replaced by an opaque native draw. */
export function clearRasterTextGlyphs(bitmap: RasterTextBitmap): void {
  if (!validBitmap(bitmap)) return;
  const plane = planes.get(bitmap.storage!);
  if (!plane) return;
  const [x, y] = origin(bitmap, plane);
  removeRegion(plane, shifted(bounds(bitmap), x, y));
}
/** Opaque later artwork can cover text without going through a text-specific
 * API. Compare the two presentation planes to exclude fully covered glyphs. */
export function visibleRasterText(bitmap: RasterTextBitmap): RasterTextGlyph[] {
  if (!bitmapBytes(bitmap)) return [];
  const original = bitmap.storage!,
    alternate = rasterTextBitmap(bitmap).storage;
  if (!alternate || original === alternate) return [];
  let originalBytes: unknown, alternateBytes: unknown;
  try {
    originalBytes = original.bytes;
    alternateBytes = alternate.bytes;
  } catch {
    return [];
  }
  if (!(originalBytes instanceof Uint8Array) || !(alternateBytes instanceof Uint8Array)) return [];
  const glyphs = readRasterText(bitmap),
    visible = new Set<string>();
  for (const g of glyphs) {
    const identity = rasterTextGlyphKey(g);
    if (visible.has(identity)) continue;
    if (!g.text.trim()) {
      visible.add(identity);
      continue;
    }
    const c = intersectRect(g.clip, bounds(bitmap));
    if (!c) continue;
    let ink = false;
    for (
      let y = Math.max(0, Math.floor(c.y));
      y < Math.min(bitmap.height, Math.ceil(c.y + c.height));
      y++
    ) {
      const begin =
        bitmap.offset + y * bitmap.stride + Math.max(0, Math.floor(c.x)) * bitmap.bytesPerPixel;
      const end =
        bitmap.offset +
        y * bitmap.stride +
        Math.min(bitmap.width, Math.ceil(c.x + c.width)) * bitmap.bytesPerPixel;
      for (let byte = begin; byte < end; byte++)
        if (originalBytes[byte] !== alternateBytes[byte]) {
          ink = true;
          break;
        }
      if (ink) break;
    }
    if (ink) visible.add(identity);
  }
  // Damage splits one glyph into multiple clips, including strips containing
  // only its transparent margins. Visibility belongs to the whole glyph: keep
  // all retained coverage if any fragment still has ink. Filtering each strip
  // separately makes unchanged text bounds depend on damage partitioning.
  return glyphs.filter((g) => visible.has(rasterTextGlyphKey(g)));
}
export function releaseRasterText(storage: RasterTextStorage): void {
  if (storage && typeof storage === 'object') planes.delete(storage);
}
/** Synchronize a native write that contains no text, without replaying that write. */
export function clearRasterTextPresentation(bitmap: RasterTextBitmap): void {
  if (!validBitmap(bitmap)) return;
  const storage = bitmap.storage!,
    plane = planes.get(storage);
  if (!plane) return;
  let bytes: unknown;
  try {
    bytes = storage.bytes;
  } catch {
    return;
  }
  if (!(bytes instanceof Uint8Array) || plane.blank.bytes.length !== bytes.length) return;
  const [x, y] = origin(bitmap, plane);
  removeRegion(plane, shifted(bounds(bitmap), x, y));
  for (let row = 0; row < bitmap.height; row++) {
    const offset = bitmap.offset + row * bitmap.stride;
    plane.blank.bytes.set(
      bytes.subarray(offset, offset + bitmap.width * bitmap.bytesPerPixel),
      offset,
    );
  }
  if (
    bitmap.offset === 0 &&
    bitmap.width * bitmap.bytesPerPixel === bitmap.stride &&
    bitmap.height * bitmap.stride === bytes.length
  )
    planes.delete(storage);
  else retireClearedPlane(bitmap, plane);
}
/** Texture uploads may compare/skip native bytes, but still need the latest text
 * provenance (two different strings can have identical native raster pixels). */
export function copyRasterTextPresentation(
  destination: RasterTextBitmap,
  source: RasterTextBitmap,
): void {
  if (!validBitmap(destination) || !validBitmap(source)) return;
  if (!hasRasterText(source) && !hasRasterText(destination)) return;
  const glyphs = readRasterText(source),
    plane = ensure(destination);
  if (!plane) return;
  const input = rasterTextBitmap(source).storage;
  if (!input) return;
  let inputBytes: unknown, destinationBytes: unknown;
  try {
    inputBytes = input.bytes;
    destinationBytes = destination.storage?.bytes;
  } catch {
    return;
  }
  if (!(inputBytes instanceof Uint8Array) || !(destinationBytes instanceof Uint8Array)) return;
  if (plane.blank.bytes.length !== destinationBytes.length) return;
  const width = Math.min(destination.width, source.width),
    height = Math.min(destination.height, source.height);
  for (let row = 0; row < height; row++) {
    const start = source.offset + row * source.stride;
    plane.blank.bytes.set(
      inputBytes.subarray(start, start + width * source.bytesPerPixel),
      destination.offset + row * destination.stride,
    );
  }
  const [x, y] = origin(destination, plane);
  removeRegion(plane, shifted({x: 0, y: 0, width, height}, x, y));
  plane.glyphs.push(
    ...glyphs.map((g) => ({...g, x: g.x + x, y: g.y + y, clip: shifted(g.clip, x, y)})),
  );
  plane.receivedText ||= hasRasterText(source);
}
/** Called by native storage cloning, not by the presentation clone above. */
export function cloneRasterText(
  source: RasterTextStorage,
  target: RasterTextStorage,
  offset: number,
  length: number,
): void {
  if (depth) return;
  const plane =
    source && typeof source === 'object' ? planes.get(source) : undefined;
  if (!plane) return;
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    length < 0 ||
    typeof target !== 'object' ||
    !target
  )
    return;
  const sourceLength = storageByteLength(source);
  const targetLength = storageByteLength(target);
  if (
    sourceLength === null ||
    targetLength === null ||
    offset + length > sourceLength ||
    targetLength !== length ||
    typeof plane.blank.cloneRange !== 'function'
  )
    return;
  let blank: RasterTextStorage;
  try {
    blank = plane.blank.cloneRange(offset, length);
  } catch {
    return;
  }
  if (
    !blank ||
    typeof blank !== 'object' ||
    !(blank.bytes instanceof Uint8Array) ||
    blank.bytes.length !== length
  )
    return;
  depth++;
  try {
    planes.set(target, {
      bitmap: {...plane.bitmap, storage: target, offset: plane.bitmap.offset - offset},
      blank,
      glyphs: plane.glyphs.map((g) => ({...g, clip: {...g.clip}})),
      clearedBytes: 0,
      receivedText: true,
      differenceByte: -1,
    });
  } finally {
    depth--;
  }
}

/** Capture after rasterization, including decorative passes with no selectable string. */
export function recordRasterText(
  bitmap: RasterTextBitmap,
  text: string,
  style: RasterTextStyle = {},
): void {
  if (depth) return;
  const plane = ensure(bitmap);
  if (!plane) return;
  const options: RasterTextStyle =
    style && typeof style === 'object' ? style : ({} as RasterTextStyle);
  const content = typeof text === 'string' ? text : '';
  plane.receivedText = true;
  const [ox, oy] = origin(bitmap, plane);
  removeRegion(plane, shifted(bounds(bitmap), ox, oy));
  // Glyph buffers are transparent/black before composition. Preserve the native
  // allocation's validity map while removing ink only from this descriptor.
  for (let y = 0; y < bitmap.height; y++) {
    const start = bitmap.offset + y * bitmap.stride;
    plane.blank.bytes.fill(0, start, start + bitmap.width * bitmap.bytesPerPixel);
  }
  if (options.decorative || !content) return;
  if (
    (options.x !== undefined && !finite(options.x)) ||
    (options.y !== undefined && !finite(options.y))
  )
    return;
  const size = options.size ?? bitmap.height;
  if (!finite(size) || size <= 0) return;
  let width: number;
  if (options.width !== undefined) {
    if (!finite(options.width) || options.width <= 0) return;
    width = options.width;
  } else {
    const units = Array.from(content).reduce(
      (n, c) => n + ((c.codePointAt(0) ?? 0) < 0x100 ? 0.5 : 1),
      0,
    );
    width = Math.min(bitmap.width, units * size);
    if (!finite(width) || width <= 0) return;
  }
  const height = options.height ?? size;
  if (!finite(height) || height <= 0) return;
  const glyph = {x: options.x ?? 0, y: options.y ?? 0, width, height};
  if (!finiteRect(glyph) || !finite(glyph.x + glyph.width) || !finite(glyph.y + glyph.height))
    return;
  const clip = intersectRect(glyph, bounds(bitmap));
  if (!clip) return;
  const boldFlag = typeof options.bold === 'boolean' ? options.bold : undefined;
  const fallbackWeight = boldFlag === true ? 700 : boldFlag === false ? 400 : 400;
  const rawWeight = options.weight ?? (boldFlag === true ? 700 : 400);
  const weight = finite(rawWeight) && rawWeight > 0 ? rawWeight : fallbackWeight;
  const stretch =
    options.stretch === undefined
      ? 1
      : finite(options.stretch) && options.stretch > 0
        ? options.stretch
        : 1;
  const family = typeof options.family === 'string' ? options.family : 'serif';
  const color = finite(options.color) ? options.color : 0xffffff;
  const alpha = finite(options.alpha) ? options.alpha : 255;
  const pitch =
    options.pitch !== undefined && finite(options.pitch) && options.pitch >= 0
      ? options.pitch
      : undefined;
  plane.glyphs.push({
    ...shifted(glyph, ox, oy),
    clip: shifted(clip, ox, oy),
    id: ++nextGlyph,
    text: content,
    size,
    family,
    bold: boldFlag ?? weight >= 600,
    weight,
    stretch,
    ...(pitch !== undefined ? {pitch} : {}),
    vertical: options.vertical === true,
    color,
    alpha,
  });
}

/** Edge effects the engine composites around glyph ink, in bitmap pixels. */
export interface RasterTextEffect {
  outline?: TextOutline;
  shadows?: readonly TextShadow[];
}
/**
 * Attach an edge effect to the glyphs already recorded in `bitmap`. Engines call this on
 * the source glyph before compositing its effect passes, which are recorded as decorative
 * ink; copies of the glyph carry the effect so DOM text can redraw the edge.
 */
export function decorateRasterText(bitmap: RasterTextBitmap, effect: RasterTextEffect): void {
  if (depth || !validBitmap(bitmap) || !effect || typeof effect !== 'object') return;
  const plane = planes.get(bitmap.storage!);
  if (!plane) return;
  const outline = sanitizeOutline(effect.outline);
  const shadows = sanitizeShadows(effect.shadows);
  const [x, y] = origin(bitmap, plane),
    region = shifted(bounds(bitmap), x, y);
  plane.glyphs = plane.glyphs.map((g) =>
    intersectRect(g.clip, region)
      ? {
          ...g,
          ...(outline ? {outline} : {}),
          ...(shadows ? {shadows} : {}),
        }
      : g,
  );
}

// Pixel kernels are synchronous and pure with respect to engine state. Nesting
// suppresses duplicate presentation work when one kernel calls another.
type Kernel = (...args: any[]) => any;
export interface RasterTextOperationOptions<T extends Kernel> {
  source?: number | number[];
  destination?: number;
  map?: (x: number, y: number, args: Parameters<T>) => [number, number];
  replace?: boolean | ((args: Parameters<T>) => boolean);
  alternateArgs?: (args: Parameters<T>) => Parameters<T>;
  opacity?: (args: Parameters<T>) => number;
  region?: (args: Parameters<T>) => Rect;
  color?: (color: number, args: Parameters<T>) => number;
  sourceOpacity?: (sourceIndex: number, args: Parameters<T>) => number;
  clear?: boolean;
  applied?: (result: ReturnType<T>, args: Parameters<T>) => boolean;
}
function isBitmap(value: unknown): value is RasterTextBitmap {
  return (
    !!value &&
    typeof value === 'object' &&
    'storage' in value &&
    'stride' in value &&
    'bytesPerPixel' in value
  );
}
function transformBounds<T extends Kernel>(
  r: Rect,
  map: RasterTextOperationOptions<T>['map'],
  args: Parameters<T>,
): Rect | null {
  if (!finiteRect(r) || !Number.isFinite(r.x + r.width) || !Number.isFinite(r.y + r.height))
    return null;
  if (!map) {
    const right = r.x + r.width,
      bottom = r.y + r.height,
      x = Math.min(r.x, right),
      y = Math.min(r.y, bottom);
    return {x, y, width: Math.max(r.x, right) - x, height: Math.max(r.y, bottom) - y};
  }
  const a = map(r.x, r.y, args),
    b = map(r.x + r.width, r.y, args),
    c = map(r.x, r.y + r.height, args),
    d = map(r.x + r.width, r.y + r.height, args);
  const points = [a, b, c, d];
  if (
    points.some(
      (p) =>
        !p ||
        (typeof p !== 'object' && typeof p !== 'function') ||
        !finite(p[0]) ||
        !finite(p[1]),
    )
  )
    return null;
  const x = Math.min(a[0], b[0], c[0], d[0]),
    y = Math.min(a[1], b[1], c[1], d[1]),
    width = Math.max(a[0], b[0], c[0], d[0]) - x,
    height = Math.max(a[1], b[1], c[1], d[1]) - y;
  if (!finite(x) || !finite(y) || !finite(width) || !finite(height)) return null;
  return {x, y, width, height};
}
export function withRasterText<T extends Kernel>(
  kernel: T,
  options: RasterTextOperationOptions<T> = {},
): T {
  return function (this: unknown, ...args: Parameters<T>): ReturnType<T> {
    if (depth) return kernel.apply(this, args);
    const operation = beginOperation(options, args);
    if (!operation) return kernel.apply(this, args);
    depth++;
    let result: ReturnType<T>;
    try {
      result = kernel.apply(this, args);
      if (options.applied && !options.applied(result, args)) return result;
      let replayFailed = false,
        replayError: unknown;
      try {
        presentationReplay = true;
        recordRuntimeMetric(
          'text.raster.replay.destination-glyphs',
          operation.plane.glyphs.length,
        );
        recordRuntimeMetric('text.raster.replay.source-glyphs', operation.captured.length);
        kernel.apply(this, rasterTextArguments(options, args));
      } catch (error) {
        replayFailed = true;
        replayError = error;
      } finally {
        presentationReplay = false;
      }
      finishOperation(operation, options, args, true);
      if (replayFailed) throw replayError;
      return result;
    } finally {
      presentationReplay = false;
      depth--;
    }
  } as T;
}

/** The arguments of an operation's replay over the textless planes. */
export function rasterTextArguments<T extends Kernel>(
  options: RasterTextOperationOptions<T>,
  args: Parameters<T>,
): Parameters<T> {
  const alternate = args.map((a) => (isBitmap(a) ? rasterTextBitmap(a) : a)) as Parameters<T>;
  return options.alternateArgs ? options.alternateArgs(alternate) : alternate;
}

/**
 * Text bookkeeping of an operation whose pixels another owner produced on both planes, such as
 * a GPU display target. Partial clears keep their plane, since retiring one compares bytes that
 * owner has not written back yet.
 */
export function recordRasterTextOperation<T extends Kernel>(
  options: RasterTextOperationOptions<T>,
  args: Parameters<T>,
  result: ReturnType<T>,
): void {
  if (depth || (options.applied && !options.applied(result, args))) return;
  const operation = beginOperation(options, args);
  if (operation) finishOperation(operation, options, args, false);
}

interface Operation {
  destination: RasterTextBitmap;
  plane: Plane;
  sources: RasterTextBitmap[];
  captured: RasterTextGlyph[];
}
function beginOperation<T extends Kernel>(
  options: RasterTextOperationOptions<T>,
  args: Parameters<T>,
): Operation | null {
  const destination = args[options.destination ?? 0];
  if (!isBitmap(destination) || !validBitmap(destination)) return null;
  if (options.clear) {
    if (!hasRasterText(destination)) return null;
  } else if (!args.some((a) => isBitmap(a) && hasRasterText(a))) return null;
  const sourceIndices = options.clear
    ? []
    : Array.isArray(options.source)
      ? options.source
      : [options.source ?? 1];
  const sources = sourceIndices
    .map((i) => args[i])
    .filter((a): a is RasterTextBitmap => isBitmap(a) && validBitmap(a));
  const captured = sourceIndices.flatMap((i) => {
    const source = args[i];
    if (!isBitmap(source) || !validBitmap(source)) return [];
    const rawOpacity = options.sourceOpacity?.(i, args) ?? 1;
    const opacity = finite(rawOpacity) ? rawOpacity : 0;
    return readRasterText(source).map((g) => ({...g, alpha: g.alpha * opacity}));
  });
  const plane = ensure(destination);
  return plane ? {destination, plane, sources, captured} : null;
}
/** Identity of a placed glyph: damage strips and repeated overlay draws may carry it again. */
function placement(g: RasterTextGlyph): string {
  return `${g.id},${g.flow === undefined ? '' : 's' + g.flow.length + ':' + g.flow},${g.x},${g.y},${g.clip.x},${g.clip.y},${g.clip.width},${g.clip.height}`;
}

/**
 * Appends `added` in order, each replacing every glyph already at its placement: the plane
 * keeps its other glyphs in order, then the last of the added glyphs at each placement.
 */
function placeGlyphs(plane: Plane, added: readonly RasterTextGlyph[]): void {
  const last = new Map<string, number>();
  added.forEach((g, i) => last.set(placement(g), i));
  let count = 0;
  for (const g of plane.glyphs) if (!last.has(placement(g))) plane.glyphs[count++] = g;
  added.forEach((g, i) => {
    if (last.get(placement(g)) === i) plane.glyphs[count++] = g;
  });
  plane.glyphs.length = count;
}

function finishOperation<T extends Kernel>(
  {destination, plane, sources, captured}: Operation,
  options: RasterTextOperationOptions<T>,
  args: Parameters<T>,
  retire: boolean,
): void {
  if (!validBitmap(destination) || plane.blank.bytes.length !== storageByteLength(destination.storage))
    return;
  const [ox, oy] = origin(destination, plane);
  if (!options.clear)
    plane.receivedText ||=
      sources.some(hasRasterText) ||
      args.some((a, i) => i !== (options.destination ?? 0) && isBitmap(a) && hasRasterText(a));
  if (
    (typeof options.replace === 'function' ? options.replace(args) : options.replace) ||
    options.clear
  ) {
    const output = options.region?.(args) ?? bounds(destination);
    if (finiteRect(output)) {
      let region = {...output};
      if (!options.region && !options.clear && !options.map && sources.length) {
        region.width = Math.min(region.width, ...sources.map((s) => s.width));
        region.height = Math.min(region.height, ...sources.map((s) => s.height));
      }
      if (finiteRect(region)) removeRegion(plane, shifted(region, ox, oy));
    }
  }
  const rawAlpha = options.opacity?.(args) ?? 1;
  const alpha = finite(rawAlpha) ? rawAlpha : 0;
  const added: RasterTextGlyph[] = [];
  if (alpha > 0)
    for (const glyph of captured) {
      const nextAlpha = glyph.alpha * alpha;
      if (!Number.isFinite(nextAlpha) || !(nextAlpha > 0)) continue;
      const map = options.map,
        rect = transformBounds(glyph, map, args),
        clipRect = rect ? transformBounds(glyph.clip, map, args) : null,
        clip = clipRect ? intersectRect(clipRect, bounds(destination)) : null;
      if (!rect || !clip || !finiteRect(rect) || !rect.width || !rect.height) continue;
      const nextSize = glyph.size * (glyph.height ? rect.height / glyph.height : 1);
      if (!Number.isFinite(nextSize)) continue;
      const rawColor = options.color?.(glyph.color, args) ?? glyph.color;
      const color = Number.isFinite(rawColor) ? rawColor : glyph.color;
      if (!Number.isFinite(color)) continue;
      let pitch: number | undefined;
      if (glyph.pitch !== undefined) {
        const nextPitch = glyph.pitch * (glyph.width ? rect.width / glyph.width : 1);
        if (Number.isFinite(nextPitch)) pitch = nextPitch;
      }
      const {pitch: _pitch, ...base} = glyph;
      const item: RasterTextGlyph = {
        ...base,
        ...shifted(rect, ox, oy),
        clip: shifted(clip, ox, oy),
        size: nextSize,
        ...(pitch !== undefined ? {pitch} : {}),
        alpha: nextAlpha,
        color,
      };
      if (
        ![
          item.x,
          item.y,
          item.width,
          item.height,
          item.clip.x,
          item.clip.y,
          item.clip.width,
          item.clip.height,
          item.size,
          item.alpha,
          item.color,
        ].every(Number.isFinite)
      )
        continue;
      added.push(item);
    }
  if (added.length) placeGlyphs(plane, added);
  if (
    options.clear &&
    destination.storage &&
    destination.offset === 0 &&
    destination.width * destination.bytesPerPixel === destination.stride &&
    destination.height * destination.stride ===
      (storageByteLength(destination.storage) ?? -1)
  )
    planes.delete(destination.storage);
  else if (options.clear && retire) retireClearedPlane(destination, plane);
}
