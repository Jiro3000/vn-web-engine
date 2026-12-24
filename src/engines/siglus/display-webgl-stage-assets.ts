/**
 * GPU-native stage asset resolvers for the three remaining Siglus
 * stage object kinds that previously formed hybrid DOM barriers:
 *   1. **OMV movies (`object.movie`)** — polls `SiglusOmvPlayback.sampleFrame()`
 *      and updates a `'dynamic'` WebGL2 texture in place via `texSubImage2D`
 *      whenever the decoded frame index advances (zero VRAM reallocation).
 *   2. **Stage string objects (`object.text`, `create_string`)** — rasterizes
 *      `layoutObjectText()` runs (with native shadow/outline modes 0..3 from
 *      `0x604e89..0x60514a`) into a bounded LRU offscreen 2D canvas `Graphic`
 *      uploaded to WebGL2 as a standard sprite texture.
 *   3. **Stage object buttons (`object.button`)** — evaluates live button
 *      action states (`normal`/`hit`/`push`/`select`/`disable`, native
 *      `0x6027f7`) so WebGL2 draws button sprites in native z-order while
 *      `webgl/hit-test.ts` handles exact alpha-tested picking.
 *
 * Every resolver is conservatively gated on live runtime capability
 * (a `sampleFrame()`-capable movie with a decoded frame, a real Canvas2D
 * `fillText` context, or a live WebGL2 presenter), so synthetic headless
 * unit tests without those capabilities keep their existing DOM-fallback
 * behaviour unchanged.
 */

import type {DrawObject, Graphic} from './object-events.js';
import {layoutObjectText} from './object-text.js';
import {parseButtonActionStates, type ButtonActionState} from './mwnd.js';
import type {SiglusWebGlPresenter} from './display-webgl.js';
import type {SiglusTextureHandle, SiglusTextureSource} from './webgl/texture-cache.js';

export interface SiglusGpuMovieFrame {
  readonly index: number;
  readonly source: ImageBitmap | ImageData;
}

export interface SiglusGpuMovieLike {
  readonly width: number;
  readonly height: number;
  readonly playing?: boolean;
  readonly active?: boolean;
  readonly needsEndCheck?: boolean;
  sampleFrame?: () => SiglusGpuMovieFrame | undefined;
}

export interface SiglusWebGlStageAssetState {
  readonly width?: number;
  readonly height?: number;
  readonly webglPresenter?: unknown;
  readonly webglDisposed?: boolean;
  readonly webglFailed?: boolean;
  readonly config?: ReadonlyMap<string, string>;
  readonly messageShadow?: number;
  readonly fontNames?: ReadonlyMap<string, string>;
  readonly message?: {readonly style?: {readonly fontFamily?: string}};
  readonly hovered?: {readonly id: number; readonly group: number};
  readonly pressed?: {readonly id: number; readonly group: number};
  readonly objectButtonGroups?: ReadonlySet<number>;
  objectGraphic?: (name: string, pattern: number) => Promise<Graphic | undefined>;
  webglTextCache?: Map<string, Graphic>;
}

const SIGLUS_WEBGL_TEXT_CACHE_MAX = 128;

const movieIds = new WeakMap<object, number>();
let nextMovieId = 1;
const movieUploadedIndex = new WeakMap<object, WeakMap<object, number>>();

const textTokens = new WeakMap<object, string>();
let nextTextToken = 1;

const inFlightButtonCuts = new WeakMap<object, Set<number>>();

function movieIdFor(movie: object): number {
  let id = movieIds.get(movie);
  if (!id) {
    id = nextMovieId++;
    movieIds.set(movie, id);
  }
  return id;
}

/** Stable DOM placeholder token for a GPU-owned movie object. */
export function siglusWebGlMovieMarkerToken(movie: object): string {
  return `__siglus_gl_movie_${movieIdFor(movie)}__`;
}

/** Stable DOM placeholder token for a GPU-owned `object.text` object. */
export function siglusWebGlTextMarkerToken(object: DrawObject): string {
  let token = textTokens.get(object);
  if (!token) {
    token = `__siglus_gl_text_${nextTextToken++}__`;
    textTokens.set(object, token);
  }
  return token;
}

/**
 * True when `object.movie` can deliver decoded frames directly to WebGL2
 * (`SiglusOmvPlayback.sampleFrame()`). Synthetic test mocks with only
 * `connect(canvas)` return false and keep the DOM fallback.
 */
export function siglusMovieFrameAvailableFor(object: DrawObject | null | undefined): boolean {
  const movie = object?.movie as SiglusGpuMovieLike | undefined;
  if (!movie || typeof movie.sampleFrame !== 'function') return false;
  if (!(movie.width > 0) || !(movie.height > 0)) return false;
  try {
    return movie.sampleFrame() !== undefined;
  } catch {
    return false;
  }
}

/**
 * Upload (or reuse in place via `'dynamic'` `texSubImage2D`) the latest
 * decoded OMV frame for `movie`. When `frame.index` is unchanged and the
 * texture is still cached, returns the existing handle with zero upload.
 */
export function siglusUploadWebGlMovieFrame(
  presenter: SiglusWebGlPresenter,
  movie: SiglusGpuMovieLike,
): SiglusTextureHandle | undefined {
  if (typeof movie.sampleFrame !== 'function') return undefined;
  if (!(movie.width > 0) || !(movie.height > 0)) return undefined;
  let frame: SiglusGpuMovieFrame | undefined;
  try {
    frame = movie.sampleFrame();
  } catch {
    return undefined;
  }
  if (!frame) return undefined;
  const key = `movie:${movieIdFor(movie)}:${movie.width}x${movie.height}`;
  let presenterMap = movieUploadedIndex.get(presenter);
  if (!presenterMap) {
    presenterMap = new WeakMap();
    movieUploadedIndex.set(presenter, presenterMap);
  }
  const cached = presenter.textureCache.get(key);
  if (cached && presenterMap.get(movie) === frame.index) return cached;
  const source: SiglusTextureSource =
    'data' in frame.source && frame.source.data instanceof Uint8ClampedArray
      ? {width: frame.source.width, height: frame.source.height, data: frame.source.data}
      : (frame.source as TexImageSource);
  try {
    const handle = presenter.textureCache.upload(key, 'dynamic', source);
    presenterMap.set(movie, frame.index);
    return handle;
  } catch {
    return undefined;
  }
}

function tableColorOf(state: SiglusWebGlStageAssetState | null | undefined, index: number): string | undefined {
  if (!state?.config || index < 0) return undefined;
  const padded = String(index).padStart(3, '0');
  const raw = state.config.get(`COLOR_TABLE.${padded}`) ?? state.config.get(`COLOR_TABLE.${index}`);
  if (!raw) return undefined;
  const m = raw.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  return m ? `rgb(${m[1]},${m[2]},${m[3]})` : undefined;
}

function fontFamilyOf(state: SiglusWebGlStageAssetState | null | undefined, font?: string): string {
  const base = state?.message?.style?.fontFamily || 'sans-serif';
  if (!font) return base;
  const mapped = state?.fontNames?.get(font.toLowerCase()) ?? font;
  return `"${mapped.replaceAll('"', '\\"')}", ${base}`;
}

/**
 * Rasterize a `create_string` (`object.text`) object onto a cached offscreen
 * 2D canvas `Graphic` for WebGL2 rendering. Returns `undefined` when Canvas2D
 * text rendering is unavailable (headless fake DOM) or the text has no runs.
 */
export function siglusWebGlTextGraphic(
  state: SiglusWebGlStageAssetState | null | undefined,
  object: DrawObject | null | undefined,
): Graphic | undefined {
  if (!object?.text) return undefined;
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return undefined;
  const {
    value,
    font,
    size,
    bold,
    shadow,
    spaceX,
    spaceY,
    maxChars,
    color,
    shadowColor,
    outlineColor,
    shadowMode,
  } = object.text;
  const runs = layoutObjectText(value, object.text);
  if (!runs.length) return undefined;
  const fillCss = color !== undefined ? (tableColorOf(state, color) ?? 'white') : 'white';
  const shadowCss =
    shadowColor !== undefined && shadowColor >= 0
      ? (tableColorOf(state, shadowColor) ?? 'black')
      : 'black';
  const outlineCss =
    outlineColor !== undefined && outlineColor >= 0
      ? (tableColorOf(state, outlineColor) ?? 'black')
      : 'black';
  // Native 1.1.141.3 0x604e89..0x60514a shadow/outline mode resolution.
  const resolvedShadowMode =
    shadowMode === -1
      ? (state?.messageShadow ?? 0)
      : shadowMode !== undefined
        ? shadowMode
        : outlineColor !== undefined && outlineColor >= 0
          ? 2
          : shadow
            ? 1
            : 0;
  const family = fontFamilyOf(state, font);
  const weight = bold ? 'bold' : 'normal';
  const pad = resolvedShadowMode > 0 ? 4 : 2;
  const cacheKey = [
    value,
    family,
    size,
    weight,
    spaceX ?? 0,
    spaceY ?? 0,
    maxChars ?? 0,
    fillCss,
    shadowCss,
    outlineCss,
    resolvedShadowMode,
    ...runs.map((r) => `${r.x},${r.y},${r.size},${r.color ?? ''}`),
  ].join('\u0001');

  const cache = state ? (state.webglTextCache ??= new Map()) : undefined;
  const hit = cache?.get(cacheKey);
  if (hit) {
    cache!.delete(cacheKey);
    cache!.set(cacheKey, hit);
    return hit;
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof ctx.fillText !== 'function' || typeof ctx.measureText !== 'function') {
    return undefined;
  }

  let minX = 0;
  let minY = 0;
  let maxX = 1;
  let maxY = 1;
  const glyphSpacing = spaceX ?? 0;

  for (const run of runs) {
    const runSize = Math.max(1, run.size);
    ctx.font = `${weight} ${runSize}px ${family}`;
    let cursorX = run.x;
    if (run.x < minX) minX = run.x;
    if (run.y < minY) minY = run.y;
    if (glyphSpacing !== 0) {
      for (const ch of run.text) {
        const w = Math.max(ctx.measureText(ch).width, runSize * 0.5);
        const cp = ch.codePointAt(0) ?? 0;
        const adv =
          (cp <= 0x7f || (cp >= 0xff61 && cp <= 0xff9f)
            ? Math.trunc((runSize + 1) / 2)
            : runSize) + glyphSpacing;
        if (cursorX + w > maxX) maxX = cursorX + w;
        cursorX += adv;
      }
    } else {
      const w = ctx.measureText(run.text).width;
      if (run.x + w > maxX) maxX = run.x + w;
    }
    if (run.y + runSize * 1.25 > maxY) maxY = run.y + runSize * 1.25;
  }

  const originOffsetX = pad - minX;
  const originOffsetY = pad - minY;
  const width = Math.max(1, Math.min(4096, Math.ceil(maxX - minX + pad * 2)));
  const height = Math.max(1, Math.min(4096, Math.ceil(maxY - minY + pad * 2)));
  canvas.width = width;
  canvas.height = height;

  const paintCtx = canvas.getContext('2d');
  if (!paintCtx) return undefined;
  paintCtx.textBaseline = 'top';
  paintCtx.textAlign = 'left';

  const drawRun = (
    run: ReturnType<typeof layoutObjectText>[number],
    dx: number,
    dy: number,
    style: string,
  ): void => {
    const runSize = Math.max(1, run.size);
    paintCtx.font = `${weight} ${runSize}px ${family}`;
    paintCtx.fillStyle = style;
    const baseY = run.y + originOffsetY + dy;
    if (glyphSpacing !== 0) {
      let cx = run.x + originOffsetX + dx;
      for (const ch of run.text) {
        paintCtx.fillText(ch, cx, baseY);
        const cp = ch.codePointAt(0) ?? 0;
        cx +=
          (cp <= 0x7f || (cp >= 0xff61 && cp <= 0xff9f)
            ? Math.trunc((runSize + 1) / 2)
            : runSize) + glyphSpacing;
      }
    } else {
      paintCtx.fillText(run.text, run.x + originOffsetX + dx, baseY);
    }
  };

  for (const run of runs) {
    const runFill =
      run.color !== color ? (tableColorOf(state, run.color ?? -1) ?? fillCss) : fillCss;
    if (resolvedShadowMode === 1 || resolvedShadowMode === 3) {
      paintCtx.save();
      paintCtx.shadowColor = shadowCss;
      paintCtx.shadowOffsetX = 1;
      paintCtx.shadowOffsetY = 1;
      paintCtx.shadowBlur = 2;
      drawRun(run, 0, 0, runFill);
      paintCtx.restore();
    }
    if (resolvedShadowMode === 2 || resolvedShadowMode === 3) {
      drawRun(run, 1, 0, outlineCss);
      drawRun(run, -1, 0, outlineCss);
      drawRun(run, 0, 1, outlineCss);
      drawRun(run, 0, -1, outlineCss);
    }
    drawRun(run, 0, 0, runFill);
  }

  const graphic: Graphic = {
    image: canvas,
    width,
    height,
    x: -originOffsetX,
    y: -originOffsetY,
    centerX: 0,
    centerY: 0,
  };
  if (cache) {
    if (cache.size >= SIGLUS_WEBGL_TEXT_CACHE_MAX) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(cacheKey, graphic);
  }
  return graphic;
}

/** True when `object.text` can be rasterized and owned by WebGL2. */
export function siglusTextGraphicAvailableFor(
  state: SiglusWebGlStageAssetState | null | undefined,
  object: DrawObject | null | undefined,
): boolean {
  if (!state?.webglPresenter || state.webglDisposed || state.webglFailed) return false;
  return siglusWebGlTextGraphic(state, object) !== undefined;
}

/**
 * True when a stage `object.button` sprite can be rendered directly on
 * the WebGL2 canvas (while its lightweight DOM `<button>` stays connected
 * for accessibility, focus, and `webgl/hit-test.ts` picking).
 */
export function siglusButtonSpriteAvailableFor(
  state: SiglusWebGlStageAssetState | null | undefined,
  object: DrawObject | null | undefined,
  frame?: Graphic | null,
): boolean {
  if (!object || object.button === undefined) return false;
  if (!state?.webglPresenter || state.webglDisposed || state.webglFailed) return false;
  if (object.text || object.movie) return false;
  if (object.rect && !object.number) {
    return object.pattern >= 0 && !object.children?.size;
  }
  if (!object.name) return false;
  const resolved = frame ?? object.frames?.[object.pattern];
  return Boolean(
    resolved &&
      'image' in resolved &&
      resolved.image &&
      resolved.width > 0 &&
      resolved.height > 0,
  );
}

function isSupportedStageButton(object: DrawObject): boolean {
  if (!object.name.startsWith('__sys_title_btn_')) return true;
  const role = object.name.split('_').at(-1);
  return (
    role === 'start' ||
    role === 'prol' ||
    role === 'exit' ||
    role === 'load' ||
    role === 'music' ||
    role === 'config'
  );
}

export interface SiglusResolvedButtonVisual {
  readonly cut: number;
  readonly dx: number;
  readonly dy: number;
  readonly alpha: number;
  readonly bright: number;
  readonly dark: number;
}

/**
 * Resolve the live `ButtonActionState` (`normal`/`hit`/`push`/`select`/`disable`)
 * for a stage button object (native `0x6027f7` priority order: disable →
 * select → push → hit → normal). Returns `undefined` when the button has
 * no `actionNo` or all state fields are identity.
 */
export function siglusResolveButtonVisualState(
  state: SiglusWebGlStageAssetState | null | undefined,
  object: DrawObject,
): SiglusResolvedButtonVisual | undefined {
  const btn = object.button;
  if (!btn || btn.actionNo === undefined || btn.actionNo < 0 || !state?.config) return undefined;
  const actionStates = parseButtonActionStates(state.config, btn.actionNo);
  const disabled =
    !isSupportedStageButton(object) || Boolean(object.disabled) || Boolean(object.clickDisable);
  const groupActive = state.objectButtonGroups ? state.objectButtonGroups.has(btn.group) : true;
  let spec: ButtonActionState;
  if (disabled) {
    spec = actionStates.disable;
  } else if (object.buttonState === 'select') {
    spec = actionStates.select;
  } else if (
    groupActive &&
    state.pressed?.group === btn.group &&
    state.pressed?.id === btn.id
  ) {
    spec = actionStates.push;
  } else if (
    groupActive &&
    state.hovered?.group === btn.group &&
    state.hovered?.id === btn.id
  ) {
    spec = actionStates.hit;
  } else {
    spec = actionStates.normal;
  }
  if (
    spec.cutOffset === 0 &&
    spec.dx === 0 &&
    spec.dy === 0 &&
    spec.alpha === 255 &&
    spec.bright === 0 &&
    spec.dark === 0
  ) {
    return undefined;
  }
  return {
    cut: object.pattern + spec.cutOffset,
    dx: spec.dx,
    dy: spec.dy,
    alpha: spec.alpha,
    bright: spec.bright,
    dark: spec.dark,
  };
}

/**
 * Clone a stage button `DrawObject` with its active `ButtonActionState`
 * applied for frame-clock GPU evaluation. If the target action cut is not
 * yet cached on `object.frames`, schedules a deduplicated async load and
 * invokes `onCutLoaded` when ready.
 */
export function siglusApplyButtonVisualStateToObject(
  state: SiglusWebGlStageAssetState | null | undefined,
  object: DrawObject,
  onCutLoaded?: () => void,
): DrawObject {
  const visual = siglusResolveButtonVisualState(state, object);
  if (!visual) return object;
  const baseTransparency = object.transparency ?? 255;
  const nextTransparency =
    visual.alpha < 255 ? Math.trunc((baseTransparency * visual.alpha) / 255) : baseTransparency;
  const baseColor = object.colorProps;
  const nextColorProps =
    visual.bright !== 0 || visual.dark !== 0
      ? {
          ...baseColor,
          bright: Math.max(0, Math.min(255, (baseColor?.bright ?? 0) + visual.bright)),
          dark: Math.max(0, Math.min(255, (baseColor?.dark ?? 0) + visual.dark)),
        }
      : baseColor;
  if (visual.cut < 0) {
    // Negative action cut offsets hide the button sprite (pattern < 0 skips
    // frame-clock draw and hit testing; never clamp to cut 0).
    return {
      ...object,
      pattern: -1,
      x: object.x + visual.dx,
      y: object.y + visual.dy,
      transparency: nextTransparency,
      ...(nextColorProps ? {colorProps: nextColorProps} : {}),
    };
  }
  let pattern = object.pattern;
  if (visual.cut !== object.pattern) {
    const cutFrame = object.frames?.[visual.cut];
    if (cutFrame && 'image' in cutFrame && cutFrame.image) {
      pattern = visual.cut;
    } else if (object.name && typeof state?.objectGraphic === 'function') {
      let pending = inFlightButtonCuts.get(object);
      if (!pending) {
        pending = new Set();
        inFlightButtonCuts.set(object, pending);
      }
      if (!pending.has(visual.cut)) {
        pending.add(visual.cut);
        void state
          .objectGraphic(object.name, visual.cut)
          .then((graphic) => {
            pending?.delete(visual.cut);
            if (graphic) {
              object.frames[visual.cut] = graphic;
              onCutLoaded?.();
            }
          })
          .catch(() => {
            pending?.delete(visual.cut);
          });
      }
    }
  }
  return {
    ...object,
    pattern,
    x: object.x + visual.dx,
    y: object.y + visual.dy,
    transparency: nextTransparency,
    ...(nextColorProps ? {colorProps: nextColorProps} : {}),
  };
}
