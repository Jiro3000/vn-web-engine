/**
 * WebGL2 stage-presenter integration for SiglusDisplay, extracted from
 * display.ts following the display-*.ts leaf pattern: SiglusDisplay
 * keeps thin delegates/getters and passes
 * `this as unknown as SiglusDisplayWebGlState`, so plain-object
 * `.call()` receivers keep working. The DOM renderer stays the
 * fallback and keeps owning the text overlay, EditBox layer, message
 * window controls, system layers, movies, GAN layers and button hit
 * areas; when a WebGL2 context is available the compositor draws the
 * evaluated stage scene (background + plain sprite objects) into a
 * canvas behind those DOM layers, and the DOM sprite canvases the
 * GPU actually drew are hidden until the next present.
 *
 * Mode selection (`compositorMode: 'auto' | 'webgl2' | 'dom'`):
 * - An explicit URL/global override wins over the option, for
 *   apples-to-apples benchmarking: `?siglusCompositor=dom|webgl2` in
 *   `location.search`, else the `siglusCompositor` /
 *   `__SIGLUS_COMPOSITOR__` globals.
 * - `'dom'` never probes GL; `'webgl2'` probes and falls back to DOM
 *   with a recorded reason when the probe fails; `'auto'` (the
 *   default) probes and selects WebGL2 only on success — in
 *   Node/JSDOM and other no-GL hosts it resolves to `'dom'`
 *   transparently.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - Blend setter 0x70e010 reads the record blend dword at +0x98
 *   (`mov eax, dword ptr [eax+0x98]` at 0x70e016) and programs the
 *   D3D9 states the compositor's shader descriptors mirror.
 * - Ranged stage-effect gate 0x61fe60..0x61fea0 (`cmp dword ptr
 *   [edi+0x308], eax` at 0x61fe6e, signed `jl` at 0x61fe74) reaches
 *   the compose leaf 0x637ef0 at 0x61fead; frame-clock snapshots
 *   carry those folds into `SiglusWebGl2Compositor.renderScene`.
 * - Capture writer 0x66ce20 writes a top-down 32-bit BMP, matching
 *   the compositor's `snapshotPixels` row flip used by
 *   `captureCanvas` here.
 */
import type {SiglusToneCurve} from '../../formats/siglus/tonecurve.js';
import type {DrawObject, Graphic} from './object-events.js';
import {evaluateSiglusSceneFrame} from './webgl/frame-clock.js';
import {
  SiglusWebGl2Compositor,
  type SiglusComposerStats,
  type SiglusComposerTextureRef,
} from './webgl/composer.js';
import {SiglusTextureCache, type SiglusTextureCacheStats} from './webgl/texture-cache.js';
import type {SiglusRenderQuad, SiglusRenderScene} from './webgl/types.js';

export type SiglusCompositorMode = 'auto' | 'webgl2' | 'dom';
export type SiglusResolvedCompositorMode = 'webgl2' | 'dom';

/** Quad name reserved for the synthetic background quad in GL presents. */
export const SIGLUS_WEBGL_BACKGROUND_NAME = '__siglus_webgl_background__';

export interface SiglusDisplayCompositorOptions {
  /** Requested mode; default `'auto'`. URL/global override wins. */
  readonly compositorMode?: SiglusCompositorMode;
  /** Caller-supplied canvas (tools/tests); created internally otherwise. */
  readonly canvas?: HTMLCanvasElement;
  /** Context factory seam; defaults to `canvas.getContext('webgl2', …)`. */
  readonly glFactory?: (canvas: HTMLCanvasElement) => WebGL2RenderingContext | null | undefined;
  readonly maxQuadsPerBatch?: number;
  readonly fboPoolSize?: number;
  readonly textureCacheMaxBytes?: number;
  readonly textureCacheMaxEntries?: number;
  /** Clock seam for deterministic present timestamps (tests). */
  readonly now?: () => number;
  readonly requestAnimationFrame?: (callback: (time: number) => void) => number;
  readonly cancelAnimationFrame?: (handle: number) => void;
}

export interface SiglusCompositorEnv {
  /** `location.search` string or URLSearchParams-like source. */
  readonly search?: string | URLSearchParams | null;
  /** Global override value (`siglusCompositor` / `__SIGLUS_COMPOSITOR__`). */
  readonly override?: unknown;
}

export interface SiglusCompositorResolution {
  /** Effective requested mode after the URL/global override. */
  readonly compositorMode: SiglusCompositorMode;
  readonly override?: 'webgl2' | 'dom';
}

/** Live GPU presenter owned by a display (or a bare test state). */
export interface SiglusWebGlPresenter {
  readonly canvas: HTMLCanvasElement;
  readonly gl: WebGL2RenderingContext;
  readonly compositor: SiglusWebGl2Compositor;
  readonly textureCache: SiglusTextureCache;
  dispose(): void;
}

export interface SiglusDisplayWebGlState {
  width: number;
  height: number;
  stageContent?: HTMLElement;
  layers?: HTMLElement;
  cast?: HTMLElement;
  effect?: HTMLElement;
  sceneLayers?: HTMLElement;
  compositorModeValue: SiglusCompositorMode;
  resolvedCompositorModeValue: SiglusResolvedCompositorMode;
  compositorFallbackReason?: string;
  webglCanvas?: HTMLCanvasElement;
  webglPresenter?: SiglusWebGlPresenter | null;
  webglBackground?: {name: string; graphic: Graphic};
  webglObjects?: readonly DrawObject[];
  webglPresented: boolean;
  webglPresentCount: number;
  webglPresentFailures: number;
  webglLastNow?: number;
  webglFrameHandle?: number;
  webglDisposed: boolean;
  webglNow?: () => number;
  webglRequestAnimationFrame?: (callback: (time: number) => void) => number;
  webglCancelAnimationFrame?: (handle: number) => void;
  quakes?: {size: number};
  wipe?: unknown;
  toneCurves?: ReadonlyMap<number, SiglusToneCurve>;
}

export interface SiglusDisplayCompositorStats {
  readonly mode: SiglusCompositorMode;
  readonly resolvedMode: SiglusResolvedCompositorMode;
  readonly fallbackReason?: string;
  readonly presented: boolean;
  readonly presentCount: number;
  readonly presentFailures: number;
  readonly lastNow?: number;
  readonly compositor?: SiglusComposerStats;
  readonly textureCache?: SiglusTextureCacheStats;
}

/** Parse one override value; anything unrecognised means "no override". */
export function siglusCompositorOverrideFromValue(value: unknown): 'webgl2' | 'dom' | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'webgl2' || normalized === 'dom') return normalized;
  return undefined;
}

function overrideFromSearch(search: SiglusCompositorEnv['search']): 'webgl2' | 'dom' | undefined {
  if (search === undefined || search === null) return undefined;
  try {
    const params =
      typeof search === 'string'
        ? new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
        : search;
    return siglusCompositorOverrideFromValue(params.get('siglusCompositor'));
  } catch {
    return undefined;
  }
}

/**
 * Read the URL/global override. URL (`?siglusCompositor=…`) wins over
 * the globals. Reads no browser API beyond `globalThis`, so it is
 * safe (and simply finds nothing) in Node/JSDOM.
 */
export function siglusCompositorOverride(env?: SiglusCompositorEnv): 'webgl2' | 'dom' | undefined {
  if (env) return overrideFromSearch(env.search) ?? siglusCompositorOverrideFromValue(env.override);
  const scope = globalThis as {
    location?: {search?: string};
    siglusCompositor?: unknown;
    __SIGLUS_COMPOSITOR__?: unknown;
  };
  let search: string | undefined;
  try {
    search = scope.location?.search;
  } catch {
    search = undefined;
  }
  return (
    overrideFromSearch(search) ??
    siglusCompositorOverrideFromValue(scope.siglusCompositor) ??
    siglusCompositorOverrideFromValue(scope.__SIGLUS_COMPOSITOR__)
  );
}

/**
 * Effective requested mode: override ?? option ?? `'auto'`. An
 * invalid programmatic mode is a TypeError; junk overrides are
 * ignored (benchmark URLs must never crash the player).
 */
export function resolveSiglusCompositorMode(
  requested?: SiglusCompositorMode,
  env?: SiglusCompositorEnv,
): SiglusCompositorResolution {
  if (
    requested !== undefined &&
    requested !== 'auto' &&
    requested !== 'webgl2' &&
    requested !== 'dom'
  ) {
    throw new TypeError(
      `Siglus compositorMode must be 'auto', 'webgl2' or 'dom', got ${String(requested)}`,
    );
  }
  const override = siglusCompositorOverride(env);
  return {compositorMode: override ?? requested ?? 'auto', ...(override ? {override} : {})};
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Try to build a presenter on `canvas`. Never throws: any probe or
 * construction failure returns null so the caller falls back to DOM.
 * `preserveDrawingBuffer` is required so captures read the last
 * presented frame after compositing.
 */
export function createSiglusWebGlPresenter(
  canvas: HTMLCanvasElement,
  options: SiglusDisplayCompositorOptions = {},
): SiglusWebGlPresenter | null {
  if (!canvas || typeof canvas.getContext !== 'function') {
    if (!options.glFactory) return null;
  }
  let gl: WebGL2RenderingContext | null | undefined;
  try {
    gl = options.glFactory
      ? options.glFactory(canvas)
      : (canvas.getContext('webgl2', {
          alpha: true,
          antialias: true,
          depth: false,
          stencil: false,
          preserveDrawingBuffer: true,
          powerPreference: 'high-performance',
        }) as WebGL2RenderingContext | null);
  } catch {
    return null;
  }
  if (!gl) return null;
  const contextTarget =
    typeof (canvas as {addEventListener?: unknown}).addEventListener === 'function'
      ? (canvas as unknown as {
          addEventListener(type: string, listener: (event: Event) => void): void;
          removeEventListener(type: string, listener: (event: Event) => void): void;
        })
      : undefined;
  let textureCache: SiglusTextureCache | undefined;
  try {
    textureCache = new SiglusTextureCache(gl, {
      ...(contextTarget ? {contextTarget} : {}),
      ...(options.textureCacheMaxBytes !== undefined
        ? {maxBytes: options.textureCacheMaxBytes}
        : {}),
      ...(options.textureCacheMaxEntries !== undefined
        ? {maxEntries: options.textureCacheMaxEntries}
        : {}),
    });
    const compositor = new SiglusWebGl2Compositor(gl, {
      ...(contextTarget ? {contextTarget} : {}),
      textureCache,
      ...(options.maxQuadsPerBatch !== undefined
        ? {maxQuadsPerBatch: options.maxQuadsPerBatch}
        : {}),
      ...(options.fboPoolSize !== undefined ? {fboPoolSize: options.fboPoolSize} : {}),
    });
    return {
      canvas,
      gl,
      compositor,
      textureCache,
      dispose(): void {
        compositor.dispose();
        textureCache?.dispose();
      },
    };
  } catch {
    try {
      textureCache?.dispose();
    } catch {
      // Partial construction already failed; dropping records is enough.
    }
    return null;
  }
}

/**
 * Resolve the mode for `state` and, when WebGL2 is requested,
 * create/size/insert the presenter canvas as the first child of
 * `stageContent` (behind layers/cast/effect and every DOM overlay).
 * Returns the resolved mode; never throws.
 */
export function siglusInitWebGlCompositor(
  state: SiglusDisplayWebGlState,
  options: SiglusDisplayCompositorOptions = {},
): SiglusResolvedCompositorMode {
  let resolution: SiglusCompositorResolution;
  try {
    resolution = resolveSiglusCompositorMode(options.compositorMode);
  } catch (error) {
    state.compositorModeValue = 'auto';
    state.resolvedCompositorModeValue = 'dom';
    state.compositorFallbackReason = errorMessage(error);
    return 'dom';
  }
  state.compositorModeValue = resolution.compositorMode;
  state.webglNow = options.now;
  state.webglRequestAnimationFrame = options.requestAnimationFrame;
  state.webglCancelAnimationFrame = options.cancelAnimationFrame;
  if (resolution.compositorMode === 'dom') {
    state.resolvedCompositorModeValue = 'dom';
    state.compositorFallbackReason = resolution.override
      ? 'dom selected by siglusCompositor override'
      : 'dom compositor requested';
    return 'dom';
  }
  let canvas = options.canvas;
  if (!canvas) {
    try {
      canvas = document.createElement('canvas');
    } catch (error) {
      state.resolvedCompositorModeValue = 'dom';
      state.compositorFallbackReason = `webgl2 canvas unavailable: ${errorMessage(error)}`;
      return 'dom';
    }
  }
  canvas.width = state.width;
  canvas.height = state.height;
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
  canvas.dataset.siglusWebglCompositor = '';
  const presenter = createSiglusWebGlPresenter(canvas, options);
  if (!presenter) {
    state.resolvedCompositorModeValue = 'dom';
    state.compositorFallbackReason =
      resolution.compositorMode === 'webgl2'
        ? 'webgl2 requested but no WebGL2 context is available; falling back to dom'
        : 'no WebGL2 context available; falling back to dom';
    return 'dom';
  }
  state.webglCanvas = canvas;
  state.webglPresenter = presenter;
  state.resolvedCompositorModeValue = 'webgl2';
  state.compositorFallbackReason = undefined;
  try {
    state.stageContent?.insertBefore?.(canvas, state.stageContent.firstChild ?? null);
    if (canvas.parentElement !== state.stageContent) state.stageContent?.append?.(canvas);
  } catch {
    // The constructor appends the remaining layers after this canvas;
    // a host without insertBefore still receives it via append above.
  }
  return 'webgl2';
}

function nowOf(state: SiglusDisplayWebGlState): number {
  if (state.webglNow) return state.webglNow();
  const scope = globalThis as {performance?: {now(): number}};
  return scope.performance?.now?.() ?? Date.now();
}

function requestFrameOf(
  state: SiglusDisplayWebGlState,
): ((callback: (time: number) => void) => number) | undefined {
  if (state.webglRequestAnimationFrame) return state.webglRequestAnimationFrame;
  const scope = globalThis as {requestAnimationFrame?: unknown};
  return typeof scope.requestAnimationFrame === 'function'
    ? (scope.requestAnimationFrame as (callback: (time: number) => void) => number)
    : undefined;
}

function cancelFrameOf(state: SiglusDisplayWebGlState): ((handle: number) => void) | undefined {
  if (state.webglCancelAnimationFrame) return state.webglCancelAnimationFrame;
  const scope = globalThis as {cancelAnimationFrame?: unknown};
  return typeof scope.cancelAnimationFrame === 'function'
    ? (scope.cancelAnimationFrame as (handle: number) => void)
    : undefined;
}

/** Stop the per-frame re-present loop (if any) owned by `state`. */
export function siglusStopWebGlFrameLoop(state: SiglusDisplayWebGlState): void {
  if (state.webglFrameHandle === undefined) return;
  const handle = state.webglFrameHandle;
  state.webglFrameHandle = undefined;
  try {
    cancelFrameOf(state)?.(handle);
  } catch {
    // A host cancel that throws must not break disposal.
  }
}

/** Dispose the presenter and loop; marked DOM sprites become visible again. */
export function siglusDisposeWebGlCompositor(state: SiglusDisplayWebGlState): void {
  if (state.webglDisposed) return;
  state.webglDisposed = true;
  siglusStopWebGlFrameLoop(state);
  state.webglPresented = false;
  syncWebGlDomVisibility(state, new Set());
  try {
    state.webglPresenter?.dispose();
  } catch {
    // Disposal is best-effort; DOM teardown continues regardless.
  }
  state.webglPresenter = null;
}

interface GraphicIndex {
  readonly byName: Map<string, Map<number, Graphic>>;
  /** Names below a scaled/rotated parent: frame-clock does not fold
   * parent transforms into child corners, so GL must not draw them. */
  readonly skip: ReadonlySet<string>;
}

function parentTransformed(object: DrawObject): boolean {
  const [scaleX, scaleY] = object.scale ?? [1000, 1000];
  return (
    scaleX !== 1000 ||
    scaleY !== 1000 ||
    (object.rotateZ ?? 0) !== 0 ||
    (object.rotateX ?? 0) !== 0 ||
    (object.rotateY ?? 0) !== 0
  );
}

function buildGraphicIndex(objects: readonly DrawObject[]): GraphicIndex {
  const byName = new Map<string, Map<number, Graphic>>();
  const skip = new Set<string>();
  const visit = (object: DrawObject, underTransformedParent: boolean): void => {
    const transformed = underTransformedParent || parentTransformed(object);
    if (object.name && !object.text && !object.movie) {
      if (transformed && underTransformedParent) skip.add(object.name);
      let cuts = byName.get(object.name);
      if (!cuts) byName.set(object.name, (cuts = new Map()));
      object.frames?.forEach((graphic, pattern) => {
        if (graphic && 'image' in graphic && !cuts!.has(pattern)) cuts!.set(pattern, graphic);
      });
    }
    for (const child of object.children?.values() ?? []) visit(child, transformed);
  };
  for (const object of objects) visit(object, false);
  return {byName, skip};
}

function textureKey(name: string, pattern: number, graphic: Graphic): string {
  return `graphic:${name.length}:${name}:${pattern}:${graphic.width}x${graphic.height}`;
}

function uploadGraphic(
  state: SiglusDisplayWebGlState,
  presenter: SiglusWebGlPresenter,
  name: string,
  pattern: number,
  graphic: Graphic,
): SiglusComposerTextureRef | undefined {
  if (!graphic.width || !graphic.height) return undefined;
  const key = textureKey(name, pattern, graphic);
  const cached = presenter.textureCache.get(key);
  if (cached) return cached;
  const source = graphic.pixels
    ? {width: graphic.width, height: graphic.height, data: graphic.pixels}
    : (graphic.image as unknown as TexImageSource & {width: number; height: number});
  try {
    return presenter.textureCache.upload(key, 'graphic', source);
  } catch {
    return undefined;
  }
}

function backgroundQuad(state: SiglusDisplayWebGlState, graphic: Graphic): SiglusRenderQuad {
  const color = {
    mono: 0,
    reverse: 0,
    bright: 0,
    dark: 0,
    colorR: 0,
    colorG: 0,
    colorB: 0,
    colorRate: 0,
    addR: 0,
    addG: 0,
    addB: 0,
  };
  const disabledClip = {enabled: false, left: 0, top: 0, right: 0, bottom: 0};
  const quake = {dx: 0, dy: 0, zoomPermille: 1000, active: false};
  return {
    name: SIGLUS_WEBGL_BACKGROUND_NAME,
    visible: true,
    pattern: 0,
    x: 0,
    y: 0,
    z: 0,
    offsetX: 0,
    offsetY: 0,
    horizontalOffset: 0,
    movementOffset: 0,
    scale: [1000, 1000],
    scaleZ: 1000,
    rotateX: 0,
    rotateY: 0,
    rotateZ: 0,
    center: [graphic.centerX, graphic.centerY],
    centerZ: 0,
    centerRep: [0, 0],
    centerRepZ: 0,
    transparency: 255,
    alphaByte: 255,
    alpha: 1,
    color,
    clip: disabledClip,
    sourceClip: disabledClip,
    quake,
    width: graphic.width,
    height: graphic.height,
    placedX: graphic.x - graphic.centerX,
    placedY: graphic.y - graphic.centerY,
    pivot: [graphic.centerX, graphic.centerY],
    corners: [
      [graphic.x - graphic.centerX, graphic.y - graphic.centerY],
      [graphic.x - graphic.centerX + graphic.width, graphic.y - graphic.centerY],
      [graphic.x - graphic.centerX + graphic.width, graphic.y - graphic.centerY + graphic.height],
      [graphic.x - graphic.centerX, graphic.y - graphic.centerY + graphic.height],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    events: {},
    children: [],
  };
}

function markedElements(state: SiglusDisplayWebGlState, selector: string): readonly HTMLElement[] {
  const roots = [state.stageContent, state.layers, state.cast, state.effect, state.sceneLayers];
  const found: HTMLElement[] = [];
  for (const root of roots) {
    if (!root || typeof root.querySelectorAll !== 'function') continue;
    try {
      for (const element of root.querySelectorAll(selector)) found.push(element as HTMLElement);
    } catch {
      // A host element without selector support simply keeps DOM visible.
    }
  }
  return found;
}

/**
 * Hide DOM sprite canvases the GPU drew (and the background canvas
 * when the background quad drew). While a wipe or quake owns the DOM
 * animation, or after a failed present / disposal, everything DOM-owned
 * is shown again and the GL canvas itself is hidden so a stale or
 * un-shaken GL frame never ghosts behind DOM transitions.
 */
export function syncWebGlDomVisibility(
  state: SiglusDisplayWebGlState,
  drawnNames: ReadonlySet<string>,
): void {
  const hide =
    state.webglPresented &&
    !state.webglDisposed &&
    state.wipe === undefined &&
    !(state.quakes && state.quakes.size > 0);
  if (state.webglCanvas?.style) {
    state.webglCanvas.style.display = hide ? '' : 'none';
  }
  for (const element of markedElements(state, '[data-siglus-webgl-sprite]')) {
    const name = element.dataset?.siglusWebglSprite;
    if (element.style) element.style.display = hide && name && drawnNames.has(name) ? 'none' : '';
  }
  for (const element of markedElements(state, '[data-siglus-webgl-background]')) {
    if (element.style)
      element.style.display = hide && drawnNames.has(SIGLUS_WEBGL_BACKGROUND_NAME) ? 'none' : '';
  }
}

function startWebGlFrameLoop(state: SiglusDisplayWebGlState): void {
  if (state.webglFrameHandle !== undefined || state.webglDisposed) return;
  if (!state.webglPresenter || !state.webglObjects) return;
  const requestFrame = requestFrameOf(state);
  if (!requestFrame) return;
  const tick = (): void => {
    state.webglFrameHandle = undefined;
    if (state.webglDisposed || !state.webglPresenter || !state.webglObjects) return;
    siglusPresentWebGlScene(state, state.webglObjects);
  };
  try {
    state.webglFrameHandle = requestFrame(tick);
  } catch {
    state.webglFrameHandle = undefined;
  }
}

export interface SiglusPresentWebGlOptions {
  readonly now?: number;
  readonly background?: {name: string; graphic: Graphic};
}

/**
 * Evaluate `objects` with the frame clock at one timestamp and draw
 * the scene (plus any background) through the WebGL2 compositor.
 * Returns false — with DOM canvases restored — when no presenter is
 * live or the GL pass fails, so callers can simply keep the DOM page.
 */
export function siglusPresentWebGlScene(
  state: SiglusDisplayWebGlState,
  objects: Iterable<DrawObject>,
  options: SiglusPresentWebGlOptions = {},
): boolean {
  const presenter = state.webglPresenter;
  if (!presenter || state.webglDisposed) return false;
  const list = [...objects];
  const background = options.background ?? state.webglBackground;
  try {
    const now = options.now ?? nowOf(state);
    const index = buildGraphicIndex(list);
    const objectMap = new Map<number, DrawObject>();
    list.forEach((object, position) => {
      objectMap.set(object.slotId ?? position, object);
    });
    const scene = evaluateSiglusSceneFrame(objectMap, now, {
      width: state.width,
      height: state.height,
    });
    const drawn = new Set<string>();
    const toneForQuad = (quad: SiglusRenderQuad) => {
      if (quad.tonecurveNo === undefined || quad.tonecurveNo < 0) return undefined;
      const curve = state.toneCurves?.get(quad.tonecurveNo);
      if (!curve) return undefined;
      const handle = presenter.textureCache.uploadToneCurve(quad.tonecurveNo, curve);
      return {...handle, monochrome: 0};
    };
    const textureForQuad = (quad: SiglusRenderQuad) => {
      if (quad.name === SIGLUS_WEBGL_BACKGROUND_NAME) {
        if (!background) return undefined;
        const handle = uploadGraphic(state, presenter, background.name, 0, background.graphic);
        if (handle) drawn.add(SIGLUS_WEBGL_BACKGROUND_NAME);
        return handle;
      }
      if (quad.gan || quad.mask || index.skip.has(quad.name)) return undefined;
      if (
        quad.tonecurveNo !== undefined &&
        quad.tonecurveNo >= 0 &&
        !state.toneCurves?.has(quad.tonecurveNo)
      )
        return undefined;
      const graphic = index.byName.get(quad.name)?.get(quad.pattern);
      if (!graphic) return undefined;
      const handle = uploadGraphic(state, presenter, quad.name, quad.pattern, graphic);
      if (handle) drawn.add(quad.name);
      return handle;
    };
    const weatherTextureForCut = (quad: SiglusRenderQuad, cut: number) => {
      const graphic = index.byName.get(quad.name)?.get(cut);
      if (!graphic) return undefined;
      const handle = uploadGraphic(state, presenter, quad.name, cut, graphic);
      if (!handle) return undefined;
      drawn.add(quad.name);
      return {
        ...handle,
        width: graphic.width,
        height: graphic.height,
        x: graphic.x,
        y: graphic.y,
        centerX: graphic.centerX,
        centerY: graphic.centerY,
      };
    };
    const fullScene: SiglusRenderScene = background
      ? {...scene, quads: [backgroundQuad(state, background.graphic), ...scene.quads]}
      : scene;
    presenter.compositor.renderScene(fullScene, {
      textureForQuad,
      toneForQuad,
      weatherTextureForCut,
    });
    state.webglPresented = true;
    state.webglObjects = list;
    if (background) state.webglBackground = background;
    state.webglPresentCount = (state.webglPresentCount ?? 0) + 1;
    state.webglLastNow = now;
    state.compositorFallbackReason = undefined;
    syncWebGlDomVisibility(state, drawn);
    startWebGlFrameLoop(state);
    return true;
  } catch (error) {
    state.webglPresented = false;
    state.webglPresentFailures = (state.webglPresentFailures ?? 0) + 1;
    state.compositorFallbackReason = `webgl2 present failed: ${errorMessage(error)}`;
    syncWebGlDomVisibility(state, new Set());
    return false;
  }
}

/**
 * Render a pre-evaluated snapshot through the presenter (tools and
 * tests that already hold a `SiglusRenderScene`). Quads resolve
 * through the caller-supplied resolvers verbatim.
 */
export function siglusRenderWebGlScene(
  state: SiglusDisplayWebGlState,
  scene: SiglusRenderScene,
  resolvers: Parameters<SiglusWebGl2Compositor['renderScene']>[1],
): boolean {
  const presenter = state.webglPresenter;
  if (!presenter || state.webglDisposed) return false;
  try {
    presenter.compositor.renderScene(scene, resolvers, {
      width: state.width,
      height: state.height,
    });
    state.webglPresented = true;
    state.webglPresentCount = (state.webglPresentCount ?? 0) + 1;
    state.webglLastNow = scene.now;
    return true;
  } catch (error) {
    state.webglPresented = false;
    state.webglPresentFailures = (state.webglPresentFailures ?? 0) + 1;
    state.compositorFallbackReason = `webgl2 present failed: ${errorMessage(error)}`;
    return false;
  }
}

/**
 * Top-down snapshot canvas of the last presented GL frame, or
 * undefined when DOM capture should be used instead. Never throws.
 */
export function siglusCaptureWebGlCanvas(
  state: SiglusDisplayWebGlState,
  canvas?: HTMLCanvasElement,
): HTMLCanvasElement | undefined {
  const presenter = state.webglPresenter;
  if (!presenter || !state.webglPresented || state.webglDisposed) return undefined;
  try {
    const target = canvas ?? document.createElement('canvas');
    presenter.compositor.captureCanvas(target);
    return target;
  } catch {
    return undefined;
  }
}

/** Frozen counters snapshot for telemetry/benchmarks. */
export function siglusWebGlCompositorStats(
  state: SiglusDisplayWebGlState,
): SiglusDisplayCompositorStats {
  const presenter = state.webglPresenter ?? undefined;
  return Object.freeze({
    mode: state.compositorModeValue,
    resolvedMode: state.resolvedCompositorModeValue,
    ...(state.compositorFallbackReason ? {fallbackReason: state.compositorFallbackReason} : {}),
    presented: state.webglPresented,
    presentCount: state.webglPresentCount ?? 0,
    presentFailures: state.webglPresentFailures ?? 0,
    ...(state.webglLastNow !== undefined ? {lastNow: state.webglLastNow} : {}),
    ...(presenter ? {compositor: presenter.compositor.stats} : {}),
    ...(presenter ? {textureCache: presenter.textureCache.stats} : {}),
  });
}

// Short-name aliases matching the display-*.ts leaf convention.
export const presentWebGlScene = siglusPresentWebGlScene;
export const renderWebGlScene = siglusRenderWebGlScene;
export const captureWebGlCanvas = siglusCaptureWebGlCanvas;
export const initWebGlCompositor = siglusInitWebGlCompositor;
export const disposeWebGlCompositor = siglusDisposeWebGlCompositor;
