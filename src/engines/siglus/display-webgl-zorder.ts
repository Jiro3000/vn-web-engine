/**
 * Hybrid DOM/GL z-order barrier classification and barrier-aware
 * scene rendering for the Siglus WebGL2 presenter, extracted from
 * display-webgl.ts (which re-exports every symbol here, so existing
 * display-webgl.js / display.js imports are unchanged).
 *
 * The GL canvas is inserted below every DOM layer, so a DOM-owned
 * stage object (movie, DOM text, DOM button, pattern cycle without decoded cuts,
 * unresolved GAN/mask, ...) would otherwise paint over every GL
 * sprite regardless of native draw order. `partitionSiglusHybridZOrder`
 * walks the stage in native draw order (order, layer, slot —
 * comparator 0x6143c0, verified at 0x6143c0 with objdump) and finds
 * the first visible DOM-owned object: GL-owned sprites strictly
 * below that barrier keep drawing in the GL canvas behind the DOM
 * stage, while sprites at or above it cleanly fall back to DOM
 * (the presenter withholds their texture, the DOM builders paint
 * their canvases), so a background movie/button can never cover a
 * foreground character. `siglusIsWebGlOwnedSprite` is the single
 * ownership predicate both sides consult; sprites below a
 * scaled/rotated parent are eligible because the frame clock folds
 * the ancestor chain (compose-B leaf 0x638350 at 0x638350) into
 * every descendant quad's corners.
 *
 * This leaf also owns the (name, pattern) graphic index the
 * ownership gate evaluates, the texture-cache uploads for owned
 * sprites/masks, the synthetic background quad, the barrier-aware
 * scene renderer (`renderWebGlSceneInternal`, shared with the GPU
 * wipe page captures), and the recursive `[order, layer]` capture
 * prune. The native capture writer at 0x66ce20 composites one
 * top-down frame; `siglusCaptureWebGlCanvas` in display-webgl.ts
 * re-renders only objects at or below its limit (then restores the
 * live frame) so PNG/BMP/thumbnail captures match the screen in
 * hybrid scenes.
 */

import type {DrawObject, Graphic} from './object-events.js';
import {siglusWeatherRequiredCuts} from './weather.js';
import {siglusWebGlDomSkipLive, type SiglusDisplayWebGlState} from './display-webgl-dom-skip.js';
import type {SiglusWebGlPresenter} from './display-webgl.js';
import {
  siglusWebGlLiveAssetsFor as siglusResolveWebGlLiveAssets,
  siglusWebGlLiveMaskSources,
  siglusWebGlMaskGraphicFor,
  type SiglusWebGlLiveAssetState,
  type SiglusWebGlSpriteAssets,
} from './display-webgl-masks-gan.js';
import {evaluateSiglusSceneFrame} from './webgl/frame-clock.js';
import {siglusQuakeProjectStagePoint} from './webgl/wipes.js';
import {siglusComposerRectGeometry, type SiglusComposerMaskRef} from './webgl/composer.js';
import type {SiglusTextureHandle} from './webgl/texture-cache.js';
import type {
  SiglusFrameQuakeSpec,
  SiglusMaskSource,
  SiglusRenderQuad,
  SiglusRenderScene,
} from './webgl/types.js';
import {
  SIGLUS_WEBGL_IDENTITY_LIVE_QUAKE,
  siglusResolveWebGlLiveQuakes,
  type SiglusWebGlLiveQuakes,
} from './display-webgl-quakes.js';
import {
  siglusResolveWebGlLiveStageEffects,
  type SiglusWebGlLiveStageEffects,
} from './display-webgl-effects.js';
import {
  siglusApplyButtonVisualStateToObject,
  siglusButtonSpriteAvailableFor,
  siglusMovieFrameAvailableFor,
  siglusTextGraphicAvailableFor,
  siglusUploadWebGlMovieFrame,
  siglusWebGlMovieMarkerToken,
  siglusWebGlTextGraphic,
  siglusWebGlTextMarkerToken,
  type SiglusGpuMovieLike,
  type SiglusWebGlStageAssetState,
} from './display-webgl-stage-assets.js';

/** Quad name reserved for the synthetic background quad in GL presents. */
export const SIGLUS_WEBGL_BACKGROUND_NAME = '__siglus_webgl_background__';

/**
 * Shared WebGL-ownership eligibility for one plain sprite: the single
 * predicate both the DOM compositor (`siglusAppendObjects`, which may
 * skip creating/painting the sprite canvas) and this presenter
 * (`siglusPresentWebGlScene` texture resolution, which may draw the
 * sprite quad) consult, so the two sides can never disagree about who
 * owns a sprite. It is deliberately conservative: anything the GL
 * pass cannot draw exactly like the DOM path (buttons, movies, text,
 * tone curves with no uploaded LUT, missing/zero-size frames)
 * returns false and stays DOM-owned. Masked sprites, GAN objects and
 * pattern-animated sprites (`patternCycle` / `ch:90` intEvents) are
 * eligible only when the matching live asset is reported available
 * (`assets`): a decoded mask graphic for the object's mask slot, a
 * loaded GAN frame table for its sequence, or decoded per-cut
 * `Graphic`s for every pattern the animation can select — otherwise
 * they stay DOM-owned and the graceful DOM fallback paints them
 * (CSS mask viewport / WAAPI GAN layer / DOM pattern-cycle WAAPI).
 * When those cut frames ARE available the frame clock selects the cut
 * on the unified GPU timestamp and the presenter uploads that cut's
 * texture, so a pattern-animated sprite no longer forms a hybrid
 * z-order DOM barrier. Sprites below a
 * scaled/rotated parent ARE eligible: the frame clock folds the
 * full ancestor chain (compose-B leaf 0x638350 called from draw
 * preparation at 0x5fc875) into every child quad's corners, so GL
 * draws the whole hierarchy at the native stage positions. The
 * `underTransformedParent` parameter is retained for call-site
 * compatibility and no longer gates ownership.
 *
 * `frame` is the object's resolved graphic for the pattern being
 * drawn; a movie's synthesized frame (no `image`) is never eligible.
 * `toneCurveAvailable` reports whether `object.tonecurveNo` resolves
 * to an uploaded curve in the live state; a tone-curved sprite with
 * unknown/missing availability stays DOM-owned (its SVG filter path
 * draws it identically). `assets` reports the live mask/GAN/pattern
 * asset availability for this object (see `siglusWebGlLiveAssetsFor`);
 * `patternFramesAvailable` unlocks `patternCycle` / `ch:90` ownership
 * only when the presenter has every decoded cut graphic (valid image
 * plus positive dimensions, each cut a distinct Graphic instance so a
 * missing/aliased cut keeps the DOM WAAPI fallback). The
 * presenter passes the evaluated quad's GAN frame resolution, so a
 * GAN whose frame table was not supplied to the frame clock
 * (frameIndex -1) stays DOM-owned even when a stale table exists.
 */
export interface SiglusWebGlPatternSpriteAssets extends SiglusWebGlSpriteAssets {
  readonly patternFramesAvailable?: boolean;
  /** All required decoded G00 digit cuts are present for a number object. */
  readonly numberGlyphsAvailable?: boolean;
  /** Live OMV movie exposes decoded GPU frames via `sampleFrame()`. */
  readonly movieFrameAvailable?: boolean;
  /** Stage text (`object.text`) rasterized to a cached Canvas2D `Graphic`. */
  readonly textGraphicAvailable?: boolean;
  /** Stage button sprite rendered in WebGL2 with `webgl/hit-test.ts` picking. */
  readonly buttonSpriteAvailable?: boolean;
  /** All required decoded G00 particle cuts are present for a weather object. */
  readonly weatherCutsAvailable?: boolean;
}

export function siglusIsWebGlOwnedSprite(
  object: DrawObject | null | undefined,
  frame: Graphic | null | undefined,
  // Retained for call-site compatibility: ancestor transforms are
  // folded into child corners by the frame clock, so a transformed
  // parent no longer makes a sprite DOM-owned.
  _underTransformedParent = false,
  toneCurveAvailable?: boolean,
  assets?: SiglusWebGlPatternSpriteAssets,
): boolean {
  if (!object) return false;
  if (object.visible === false) return false;
  const textPrimitive = !!object.text;
  const moviePrimitive = !!object.movie;
  const weatherPrimitive =
    (object.weather?.mode === 1 || object.weather?.mode === 2) && !textPrimitive && !moviePrimitive;
  if (textPrimitive) {
    if (assets?.textGraphicAvailable !== true) return false;
    if (!frame || !('image' in frame) || !frame.image) return false;
    if (!(frame.width > 0) || !(frame.height > 0)) return false;
  } else if (moviePrimitive) {
    if (assets?.movieFrameAvailable !== true) return false;
    if (!(object.movie!.width > 0) || !(object.movie!.height > 0)) return false;
  } else if (weatherPrimitive) {
    if (!object.name) return false;
    if (assets?.weatherCutsAvailable !== true) return false;
  } else if (object.button !== undefined && assets?.buttonSpriteAvailable !== true) {
    return false;
  }
  const rectPrimitive =
    !!object.rect && !object.number && !textPrimitive && !moviePrimitive && !weatherPrimitive;
  const numberPrimitive = !!object.number && !textPrimitive && !moviePrimitive && !weatherPrimitive;
  if (numberPrimitive && frame === undefined) frame = object.frames?.[object.pattern];
  if (textPrimitive || moviePrimitive || weatherPrimitive) {
    // Validated above; fall through to shared mask and tone-curve gates.
  } else if (rectPrimitive) {
    if (object.children?.size) return false;
    if (object.pattern < 0) return false;
    if (object.patternCycle || object.intEvents?.has('ch:90')) return false;
    if ((object.weather?.mode ?? 0) > 0) return false;
    if (object.gan?.file || object.gan?.sequence !== undefined) return false;
    const geometry = siglusComposerRectGeometry(object.rect);
    if (
      !geometry ||
      !(geometry.right > geometry.left) ||
      !(geometry.bottom > geometry.top) ||
      geometry.a <= 0
    )
      return false;
  } else if (numberPrimitive) {
    if (!object.name || !frame) return false;
    if (object.children?.size) return false;
    if (object.patternCycle || object.intEvents?.has('ch:90')) return false;
    if (!assets?.numberGlyphsAvailable) return false;
    if (!('image' in frame) || !frame.image) return false;
    if (!(frame.width > 0) || !(frame.height > 0)) return false;
  } else {
    if (!object.name) return false;
    if (!frame) return false;
  }
  if (
    !rectPrimitive &&
    !numberPrimitive &&
    !textPrimitive &&
    !moviePrimitive &&
    !weatherPrimitive
  ) {
    const patternFramesAvailable = assets?.patternFramesAvailable === true;
    if (object.patternCycle || object.intEvents?.has('ch:90')) {
      // The DOM compositor's marker-only fast path only covers childless
      // leaves; a pattern-animated parent still builds a full DOM canvas
      // subtree, so keep it DOM-owned rather than creating a mixed path.
      if (object.children?.size) return false;
      if (!patternFramesAvailable) {
        if (object.patternCycle) return false;
        if (object.intEvents?.has('ch:90')) return false;
      }
    }
  }
  if ((object.gan?.file || object.gan?.sequence !== undefined) && assets?.ganAvailable !== true)
    return false;
  if (object.mask !== undefined && assets?.maskAvailable !== true) return false;
  if (object.tonecurveNo !== undefined && object.tonecurveNo >= 0 && toneCurveAvailable !== true)
    return false;
  if (rectPrimitive || textPrimitive || moviePrimitive || weatherPrimitive) return true;
  if (!frame) return false;
  if (!('image' in frame) || !frame.image) return false;
  if (!(frame.width > 0) || !(frame.height > 0)) return false;
  return true;
}

/**
 * Conservative availability check for a pattern-animated sprite's
 * decoded cut graphics. Every cut the animation can select must be a
 * decoded `Graphic` with a live image and positive dimensions, and
 * each cut must be its own Graphic instance: a missing, zero-size or
 * aliased cut stays on the DOM WAAPI path so the DOM builder can load
 * the missing cut and never collapses two cut placements into one.
 */
export function siglusPatternFramesAvailableFor(object: DrawObject): boolean {
  if (!object || typeof object !== 'object') return false;
  const cutValid = (frame: Graphic | undefined, seen: Set<Graphic>): frame is Graphic =>
    !!frame &&
    'image' in frame &&
    !!frame.image &&
    frame.width > 0 &&
    frame.height > 0 &&
    !seen.has(frame);
  if (object.patternCycle) {
    const count = Math.trunc(Number(object.patternCycle.count));
    if (!Number.isFinite(count) || count <= 0 || count > 4096) return false;
    const seen = new Set<Graphic>();
    for (let index = 0; index < count; index++) {
      const frame = object.frames?.[index];
      if (!cutValid(frame, seen)) return false;
      seen.add(frame);
    }
    return true;
  }
  if (!object.intEvents?.has('ch:90')) return false;
  const event = object.intEvents.get('ch:90');
  if (!event) return false;
  const from = Math.trunc(Number(event.from));
  const target = Math.trunc(Number(event.target));
  if (!Number.isFinite(from) || !Number.isFinite(target)) return false;
  // Native 0x5d3d40 evaluates the integer pattern current; negative
  // cuts hide the quad and every non-negative cut between from/target
  // can be selected (loop idiv 0x5d3d8c, turn reflection 0x5d3d9b..).
  const lo = Math.max(0, Math.min(from, target));
  const hi = Math.max(from, target);
  if (!(hi >= lo) || hi - lo + 1 > 4096) return false;
  const seen = new Set<Graphic>();
  for (let pattern = lo; pattern <= hi; pattern++) {
    const frame = object.frames?.[pattern];
    if (!cutValid(frame, seen)) return false;
    seen.add(frame);
  }
  return true;
}

/**
 * One visible glyph placement in the GPU-native number layout. The
 * placements mirror `siglusNumberGraphic` byte-for-byte (display-
 * graphics.ts), whose native formatting is verified at 0x603c81..
 * 0x604197: sign cuts 12/11/10 at 0x603e5b..0x603e82, tumeruSign
 * suppressed when dispZero != 0 (0x603cbf..0x603cd9), and horizontal
 * advance by space verbatim under spaceMod (0x603fdd..0x60417e) or
 * by glyph width + space (fallback cell width at 0x604148).
 */
export interface SiglusNumberGlyphPlacement {
  readonly slotIndex: number;
  readonly cut: number;
  /** Composite-local draw origin (matches Canvas2D drawImage x/y). */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly graphic: Graphic;
}

export interface SiglusNumberGlyphLayout {
  readonly intValue: number;
  readonly digits: string;
  readonly signIndex: number;
  readonly packSign: boolean;
  readonly keta: number;
  readonly padCount: number;
  /** Slot cut indices in draw order; `-1` is a blank (space) slot. */
  readonly slots: readonly number[];
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly width: number;
  readonly height: number;
  readonly glyphs: readonly SiglusNumberGlyphPlacement[];
}

function isRenderableNumberCutGraphic(graphic: Graphic | null | undefined): graphic is Graphic {
  return (
    !!graphic &&
    typeof graphic === 'object' &&
    'image' in graphic &&
    !!graphic.image &&
    typeof graphic.width === 'number' &&
    typeof graphic.height === 'number' &&
    graphic.width > 0 &&
    graphic.height > 0
  );
}

/**
 * Exact digit/sign/space/zero-padding/keta layout shared by the
 * graphics.ts composite builder and the GPU-glyph emitter. Returns
 * undefined when any required cut (including base cell cut 0) is not
 * a decoded, positive-sized Graphic, so callers keep the DOM fallback
 * until every required G00 digit cut exists.
 */
export function siglusNumberGlyphLayout(
  spec: NonNullable<DrawObject['number']> | null | undefined,
  graphicForCut: (cut: number) => Graphic | undefined,
): SiglusNumberGlyphLayout | undefined {
  if (!spec || typeof spec !== 'object' || typeof graphicForCut !== 'function') return undefined;
  const intValue = Math.trunc(spec.value) | 0;
  // Native abs (0x603c87..0x603c90 cdq/xor/sub) wraps INT32_MIN to
  // itself; its unsigned digit-count loop exits at 0x603cfb with zero
  // digits, leaving only the sign/pad slots (matching display-graphics).
  const digits = intValue === -2147483648 ? '' : String(Math.abs(intValue));
  const signIndex = intValue < 0 ? 10 : spec.dispSign ? (intValue > 0 ? 11 : 12) : -1;
  const packSign = Boolean(spec.tumeruSign) && !spec.dispZero;
  const keta = Math.max(spec.ketaMax || 0, digits.length);
  const padCount = Math.max(0, keta - digits.length);
  if (!Number.isFinite(keta) || !Number.isFinite(padCount)) return undefined;
  if (padCount + digits.length + 2 > 4096) return undefined;
  const slots: number[] = [];
  if (signIndex >= 0 && !packSign) slots.push(signIndex);
  for (let i = 0; i < padCount; i++) slots.push(spec.dispZero ? 0 : -1);
  if (signIndex >= 0 && packSign) slots.push(signIndex);
  for (const ch of digits) slots.push(ch.charCodeAt(0) - 48);
  const baseDigit = graphicForCut(0);
  if (!isRenderableNumberCutGraphic(baseDigit)) return undefined;
  const glyphGraphics: (Graphic | undefined)[] = [];
  for (const cut of slots) {
    if (cut < 0) {
      glyphGraphics.push(undefined);
      continue;
    }
    const graphic = cut === 0 ? baseDigit : graphicForCut(cut);
    if (!isRenderableNumberCutGraphic(graphic)) return undefined;
    glyphGraphics.push(graphic);
  }
  const cellW = baseDigit.width;
  const cellH = Math.max(baseDigit.height, ...glyphGraphics.map((g) => g?.height ?? 0));
  const xs: number[] = [];
  let cursorX = 0;
  let maxRight = cellW;
  for (let i = 0; i < glyphGraphics.length; i++) {
    xs.push(cursorX);
    const glyph = glyphGraphics[i];
    const width = glyph ? glyph.width : cellW;
    if (cursorX + width > maxRight) maxRight = cursorX + width;
    cursorX += spec.spaceMod ? spec.space | 0 : width + (spec.space | 0);
  }
  const width = Math.max(1, maxRight);
  const height = Math.max(1, cellH);
  const glyphs: SiglusNumberGlyphPlacement[] = [];
  for (let i = 0; i < slots.length; i++) {
    const cut = slots[i]!;
    const graphic = glyphGraphics[i];
    if (cut < 0 || !graphic) continue;
    glyphs.push({
      slotIndex: i,
      cut,
      x: xs[i]!,
      y: 0,
      width: graphic.width,
      height: graphic.height,
      graphic,
    });
  }
  return {
    intValue,
    digits,
    signIndex,
    packSign,
    keta,
    padCount,
    slots: Object.freeze(slots),
    cellWidth: cellW,
    cellHeight: cellH,
    width,
    height,
    glyphs: Object.freeze(glyphs),
  };
}

interface SiglusNumberCutAssetState {
  readonly graphicCache?: ReadonlyMap<string, {readonly graphic?: Graphic} | Graphic>;
  readonly numberCutCache?: ReadonlyMap<string, Graphic>;
  readonly weatherCutCache?: ReadonlyMap<string, Graphic>;
  readonly weatherCutCounts?: ReadonlyMap<string, number>;
  readonly numberCutGraphics?:
    | ReadonlyMap<string, Graphic>
    | readonly (Graphic | undefined)[]
    | ((name: string, cut: number) => Graphic | undefined);
}

function numberCutGraphicFromState(state: unknown, name: string, cut: number): Graphic | undefined {
  if (!name) return undefined;
  const lower = name.toLowerCase();
  const fromMap = (map: ReadonlyMap<string, unknown>): Graphic | undefined => {
    if (!map || typeof map.get !== 'function') return undefined;
    for (const key of [`${lower}#${cut}`, `${name}#${cut}`]) {
      const value = map.get(key);
      const graphic =
        value && typeof value === 'object' && 'graphic' in value
          ? (value as {readonly graphic?: Graphic}).graphic
          : (value as Graphic | undefined);
      if (isRenderableNumberCutGraphic(graphic)) return graphic;
    }
    return undefined;
  };
  const extended = state as SiglusNumberCutAssetState | null | undefined;
  if (extended?.graphicCache) {
    const hit = fromMap(extended.graphicCache as ReadonlyMap<string, unknown>);
    if (hit) return hit;
  }
  if (extended?.numberCutCache) {
    const hit = fromMap(extended.numberCutCache as ReadonlyMap<string, unknown>);
    if (hit) return hit;
  }
  const cuts = extended?.numberCutGraphics;
  if (cuts) {
    if (typeof cuts === 'function') {
      const graphic = cuts(name, cut);
      if (isRenderableNumberCutGraphic(graphic)) return graphic;
    } else if (Array.isArray(cuts)) {
      const graphic = cuts[cut];
      if (isRenderableNumberCutGraphic(graphic)) return graphic;
    } else {
      const map = cuts as ReadonlyMap<string, unknown>;
      for (const key of [`${lower}#${cut}`, `${name}#${cut}`, String(cut)]) {
        const value = map.get(key);
        const graphic =
          value && typeof value === 'object' && 'graphic' in value
            ? (value as {readonly graphic?: Graphic}).graphic
            : (value as Graphic | undefined);
        if (isRenderableNumberCutGraphic(graphic)) return graphic;
      }
    }
  }
  return undefined;
}

/**
 * Resolve the decoded digit-cut layout for one live number object.
 * The real `SiglusDisplay.graphicCache` (the lowercase `name#cut`
 * keys populated by siglusObjectGraphic/graphic) is consulted first;
 * a host/test `numberCutGraphics` seam and a multi-cut `object.frames`
 * table are honoured as fallbacks. A single `frames[0]` is the
 * composite DOM canvas, NOT digit cut 0, so it is never mistaken for
 * an available cut table — missing cuts stay conservatively
 * DOM-owned.
 */
export function siglusWebGlNumberGlyphLayout(
  state: unknown,
  object: DrawObject | null | undefined,
): SiglusNumberGlyphLayout | undefined {
  if (!object || !object.number || !object.name) return undefined;
  const frames = object.frames;
  const framesAreCutTable = Array.isArray(frames) && frames.length > 1;
  return siglusNumberGlyphLayout(object.number, (cut) => {
    const loaded = numberCutGraphicFromState(state, object.name, cut);
    if (loaded) return loaded;
    if (!framesAreCutTable) return undefined;
    const frame = frames[cut];
    return isRenderableNumberCutGraphic(frame) ? frame : undefined;
  });
}

/** Conservative availability check for GPU-native number glyphs. */
export function siglusNumberGlyphsAvailableFor(
  state: unknown,
  object: DrawObject | null | undefined,
): boolean {
  return !!siglusWebGlNumberGlyphLayout(state, object);
}

/** Resolve one decoded weather particle cut from graphicCache or weatherCutCache. */
export function siglusWebGlWeatherCutGraphic(
  state: unknown,
  name: string,
  cut: number,
): Graphic | undefined {
  if (!name || cut < 0) return undefined;
  const lower = name.toLowerCase();
  const extended = state as SiglusNumberCutAssetState | null | undefined;
  const lookup = (map: ReadonlyMap<string, unknown> | undefined): Graphic | undefined => {
    if (!map || typeof map.get !== 'function') return undefined;
    for (const key of [`${lower}#${cut}`, `${name}#${cut}`]) {
      const value = map.get(key);
      const graphic =
        value && typeof value === 'object' && 'graphic' in value
          ? (value as {readonly graphic?: Graphic}).graphic
          : (value as Graphic | undefined);
      if (isRenderableNumberCutGraphic(graphic)) return graphic;
    }
    return undefined;
  };
  return lookup(extended?.graphicCache) ?? lookup(extended?.weatherCutCache);
}

/**
 * Conservative availability check for GPU-native weather particles:
 * requires a live WebGL2 presenter and every cut the weather emitter
 * can sample to be decoded and available, so synthetic unit tests
 * without a presenter keep their existing DOM-fallback behavior.
 */
export function siglusWeatherCutsAvailableFor(
  state: unknown,
  object: DrawObject | null | undefined,
): boolean {
  if (!object?.weather || !object.name) return false;
  if (object.weather.mode !== 1 && object.weather.mode !== 2) return false;
  if (!siglusWebGlDomSkipLive(state as SiglusDisplayWebGlState | null | undefined)) return false;
  const extended = state as SiglusNumberCutAssetState | null | undefined;
  const cutCount = extended?.weatherCutCounts?.get(object.name.toLowerCase());
  const cuts = siglusWeatherRequiredCuts(object.weather, cutCount);
  if (!cuts.length) return true;
  for (const cut of cuts) {
    const frame = object.frames?.[cut];
    if (isRenderableNumberCutGraphic(frame)) continue;
    if (!siglusWebGlWeatherCutGraphic(state, object.name, cut)) return false;
  }
  return true;
}

const siglusRectGraphicTokens = new WeakMap<Graphic, string>();
let nextSiglusRectGraphicToken = 1;

/**
 * Stable marker token for an unnamed `object.rect` DOM placeholder:
 * create_rect objects carry an empty `name`, so the DOM marker's
 * `data-siglus-webgl-sprite` value is empty. Keying the token by the
 * rect frame Graphic (plus the root stage-slot dataset tag when the
 * placeholder carries one) lets the DOM visibility sync hide/restore
 * the exact GPU-drawn rect without changing the DOM compositor.
 */
export function siglusWebGlRectMarkerToken(
  graphic: Graphic | null | undefined,
  order?: number,
  layer?: number,
  slotId?: number,
): string | undefined {
  if (!graphic || typeof graphic !== 'object') return undefined;
  let base = siglusRectGraphicTokens.get(graphic);
  if (!base) {
    base = `__siglus_gl_rect_${nextSiglusRectGraphicToken++}__`;
    siglusRectGraphicTokens.set(graphic, base);
  }
  if (order === undefined && layer === undefined && slotId === undefined) return base;
  return `${base}:${order ?? 0}:${layer ?? 0}:${slotId === undefined ? '' : slotId}`;
}

/**
 * Live-asset availability for one object, extending the base
 * mask/GAN resolution with `patternFramesAvailable` for
 * `patternCycle` / `ch:90` sprites and `numberGlyphsAvailable` for
 * `object.number` digit objects. Objects without pattern animation or
 * number glyphs keep the exact base shape (maskAvailable/ganAvailable).
 */
export function siglusWebGlLiveSpriteAssets(
  state: SiglusWebGlLiveAssetState | null | undefined,
  object: DrawObject,
): SiglusWebGlPatternSpriteAssets {
  const base = siglusResolveWebGlLiveAssets(state, object);
  const stageAssetState = state as unknown as SiglusWebGlStageAssetState | null | undefined;
  const hasPatternSlices = !!(object.patternCycle || object.intEvents?.has('ch:90'));
  const hasNumber = object.number !== undefined;
  const hasMovie = object.movie !== undefined;
  const hasText = object.text !== undefined;
  const hasButton = object.button !== undefined;
  const hasWeather = object.weather?.mode === 1 || object.weather?.mode === 2;
  if (!hasPatternSlices && !hasNumber && !hasMovie && !hasText && !hasButton && !hasWeather)
    return base;
  return {
    ...base,
    ...(hasPatternSlices ? {patternFramesAvailable: siglusPatternFramesAvailableFor(object)} : {}),
    ...(hasNumber ? {numberGlyphsAvailable: siglusNumberGlyphsAvailableFor(state, object)} : {}),
    ...(hasMovie ? {movieFrameAvailable: siglusMovieFrameAvailableFor(object)} : {}),
    ...(hasText
      ? {textGraphicAvailable: siglusTextGraphicAvailableFor(stageAssetState, object)}
      : {}),
    ...(hasButton
      ? {
          buttonSpriteAvailable: siglusButtonSpriteAvailableFor(
            stageAssetState,
            object,
            object.frames?.[object.pattern],
          ),
        }
      : {}),
    ...(hasWeather ? {weatherCutsAvailable: siglusWeatherCutsAvailableFor(state, object)} : {}),
  };
}

/**
 * True when `object` carries a non-identity own scale or rotation
 * (base fields only). Informational since ancestor folding landed:
 * the frame clock composes this transform into every descendant's
 * corners (compose-B leaf 0x638350), so descendants of such a
 * parent are WebGL-owned like any other plain sprite. Retained
 * for callers that reason about the hierarchy shape.
 */
export function siglusObjectIsTransformedParent(object: DrawObject): boolean {
  const [scaleX, scaleY] = object.scale ?? [1000, 1000];
  return (
    scaleX !== 1000 ||
    scaleY !== 1000 ||
    (object.rotateZ ?? 0) !== 0 ||
    (object.rotateX ?? 0) !== 0 ||
    (object.rotateY ?? 0) !== 0
  );
}

/**
 * True when a visible stage object can paint something on its own
 * (as opposed to an empty grouping wrapper that only carries
 * children). Used to decide whether a non-GL-owned object is a real
 * DOM layer that must act as a hybrid z-order barrier: invisible
 * objects and empty wrappers never paint, so they never block GL
 * sprites behind them.
 */
export function siglusStageObjectHasVisualContent(object: DrawObject | null | undefined): boolean {
  if (!object || object.visible === false) return false;
  if (object.movie) return true;
  if (object.text) return Boolean(object.text.value);
  if (object.button !== undefined) {
    if (object.pattern < 0) return false;
    if (object.rect) {
      const geometry = siglusComposerRectGeometry(object.rect);
      return (
        !!geometry &&
        geometry.right > geometry.left &&
        geometry.bottom > geometry.top &&
        geometry.a > 0
      );
    }
    return Boolean(object.name || (object.frames?.length ?? 0) > 0);
  }
  if (object.patternCycle || object.intEvents?.has('ch:90')) return true;
  if ((object.weather?.mode ?? 0) > 0) return true;
  if (object.gan?.file || object.gan?.sequence !== undefined) return true;
  if (object.number) return true;
  if (object.rect) {
    if (object.pattern < 0) return false;
    const geometry = siglusComposerRectGeometry(object.rect);
    return (
      !!geometry &&
      geometry.right > geometry.left &&
      geometry.bottom > geometry.top &&
      geometry.a > 0
    );
  }
  if (object.name && (object.frames?.length ?? 0) > 0) return true;
  return false;
}

/**
 * Structural GL-ownership fallback used when
 * {@link partitionSiglusHybridZOrder} is called without a classifier:
 * plain named sprites count as GL-owned; movies, DOM text, buttons,
 * pattern cycles, `ch:90` step sequences, GAN objects and masked
 * sprites count as DOM-owned. Live callers pass the exact
 * {@link siglusIsWebGlOwnedSprite} predicate (with frame/tone/mask/
 * GAN availability) through {@link siglusIsGlOwnedForHybridBarrier}
 * instead.
 */
function defaultHybridIsGlOwned(object: DrawObject): boolean {
  return !(
    object.movie ||
    object.text ||
    object.button !== undefined ||
    object.patternCycle ||
    object.intEvents?.has('ch:90') ||
    object.gan?.file ||
    object.gan?.sequence !== undefined ||
    object.mask !== undefined
  );
}

/**
 * Barrier-aware ownership classifier shared by the GL presenter and
 * the DOM compositor: true when the object may draw in the WebGL2
 * canvas (the exact {@link siglusIsWebGlOwnedSprite} predicate with
 * live tone/mask/GAN availability), or when the object paints
 * nothing on its own (an empty wrapper — neither GL nor a barrier).
 * A visible object with visual content that the predicate rejects
 * (movie, DOM text, button, pattern cycle, unresolved GAN/mask,
 * missing tone curve, ...) returns false and is DOM-owned.
 */
export function siglusIsGlOwnedForHybridBarrier(
  state:
    | (SiglusWebGlLiveAssetState & {
        readonly toneCurves?: ReadonlyMap<number, unknown>;
      })
    | null
    | undefined,
  object: DrawObject,
  frame?: Graphic | null,
): boolean {
  const toneAvailable =
    object.tonecurveNo === undefined || object.tonecurveNo < 0
      ? true
      : state?.toneCurves?.has(object.tonecurveNo) === true;
  let ownershipFrame = frame;
  if (object.text) {
    ownershipFrame = siglusWebGlTextGraphic(
      state as unknown as SiglusWebGlStageAssetState | null | undefined,
      object,
    );
  }
  if (
    (object.patternCycle || object.intEvents?.has('ch:90')) &&
    !(
      ownershipFrame &&
      'image' in ownershipFrame &&
      ownershipFrame.image &&
      ownershipFrame.width > 0 &&
      ownershipFrame.height > 0
    )
  ) {
    ownershipFrame = object.frames?.find(
      (graphic): graphic is Graphic =>
        !!graphic &&
        'image' in graphic &&
        !!graphic.image &&
        graphic.width > 0 &&
        graphic.height > 0,
    );
  }
  if (
    siglusIsWebGlOwnedSprite(
      object,
      ownershipFrame,
      false,
      toneAvailable,
      siglusWebGlLiveSpriteAssets(state, object),
    )
  )
    return true;
  return !siglusStageObjectHasVisualContent(object);
}

/** One visible stage object placed in native draw order. */
export interface SiglusHybridZOrderEntry {
  readonly object: DrawObject;
  /** Slot id (map key, `slotId`, or input position) — the final tie-break. */
  readonly slotId: number;
  readonly order: number;
  readonly layer: number;
  /** Nesting depth: 0 for stage roots, +1 per ancestor level. */
  readonly depth: number;
  readonly glOwned: boolean;
}

/**
 * Deterministic hybrid DOM/GL z-order partition (see the file-level
 * barrier note). `glBelowBarrier` sprites are safe in the GL canvas
 * behind the DOM stage; `glAtOrAboveBarrier` sprites must fall back
 * to DOM (or an overlay pass) so no DOM layer ever covers them.
 */
export interface SiglusHybridZOrderPartition {
  /** Visible objects flattened in native draw order (parents before children). */
  readonly ordered: readonly DrawObject[];
  readonly entries: readonly SiglusHybridZOrderEntry[];
  /** `(order, layer)` of the lowest visible DOM-owned object, when one exists. */
  readonly barrier?: readonly [number, number];
  /** Index of the barrier object in `ordered`, or -1 when there is no barrier. */
  readonly barrierIndex: number;
  readonly hasBarrier: boolean;
  readonly glOwned: readonly DrawObject[];
  readonly domOwned: readonly DrawObject[];
  readonly glBelowBarrier: readonly DrawObject[];
  readonly glAtOrAboveBarrier: readonly DrawObject[];
}

interface HybridSibling {
  readonly slot: number;
  readonly object: DrawObject;
}

function hybridSiblings(
  objects: Iterable<DrawObject> | ReadonlyMap<number, DrawObject> | null | undefined,
): HybridSibling[] {
  if (!objects) return [];
  const out: HybridSibling[] = [];
  if (Array.isArray(objects)) {
    objects.forEach((object, index) => {
      if (object) out.push({slot: object.slotId ?? index, object});
    });
    return out;
  }
  if (objects instanceof Map) {
    objects.forEach((object, slot) => {
      if (object)
        out.push({slot: typeof slot === 'number' ? slot : (object.slotId ?? out.length), object});
    });
    return out;
  }
  if (typeof objects[Symbol.iterator] === 'function') {
    let index = 0;
    for (const object of objects as Iterable<DrawObject>) {
      if (object) out.push({slot: object.slotId ?? index, object});
      index++;
    }
    return out;
  }
  const maybeMap = objects as unknown as {
    forEach?: (callback: (object: DrawObject, slot: number) => void) => void;
  };
  if (typeof maybeMap.forEach === 'function') {
    maybeMap.forEach((object, slot) => {
      if (object)
        out.push({slot: typeof slot === 'number' ? slot : (object.slotId ?? out.length), object});
    });
  }
  return out;
}

/**
 * Partition stage objects into GL-safe and DOM-fallback sets around
 * the lowest visible DOM-owned object.
 *
 * Objects are walked in native draw order — siblings sorted by
 * `(order, layer, slot)` (comparator 0x6143c0; children of a
 * `childSortType === 1` parent sort by descending z first, exactly
 * like `orderedObjects`) — flattened depth-first so a subtree stays
 * contiguous. Only visible objects participate (an invisible parent
 * hides its whole subtree, matching the DOM builders). The barrier
 * is the first DOM-owned object in that sequence; a GL-owned sprite
 * draws in the GL canvas only when it is strictly below the barrier
 * both in sequence position and in `(order, layer)` tuple — every
 * other GL-owned sprite is reported in `glAtOrAboveBarrier` for DOM
 * fallback. The tuple arm keeps same-`(order, layer)` sprites
 * conservative (DOM paints above the GL canvas, so an earlier-slot
 * tie is only safe by position, never by tuple), and the sequence
 * arm keeps nested subtrees behind a lower DOM root safe.
 *
 * `isGlOwned` decides GL vs DOM ownership per object; omit it for
 * the structural fallback (see `defaultHybridIsGlOwned`). Inputs may
 * be an array/iterable of stage objects or a slot-keyed map (the
 * children shape). The result is frozen; inputs are never mutated.
 */
export function partitionSiglusHybridZOrder(
  objects: Iterable<DrawObject> | ReadonlyMap<number, DrawObject> | null | undefined,
  isGlOwned?: (object: DrawObject) => boolean,
): SiglusHybridZOrderPartition {
  const owned = isGlOwned ?? defaultHybridIsGlOwned;
  const entries: SiglusHybridZOrderEntry[] = [];
  const visit = (
    siblings: HybridSibling[],
    depth: number,
    childSortType: number,
    parentOrder?: number,
    parentLayer?: number,
  ): void => {
    const sorted = siblings
      .filter((sibling) => sibling.object.visible !== false)
      .sort(
        (a, b) =>
          (childSortType === 1 ? (b.object.z ?? 0) - (a.object.z ?? 0) : 0) ||
          (a.object.order ?? 0) - (b.object.order ?? 0) ||
          (a.object.layer ?? 0) - (b.object.layer ?? 0) ||
          a.slot - b.slot,
      );
    for (const {slot, object} of sorted) {
      // Children draw inside their root ancestor's stage (order, layer) slot
      // in native draw order (0x5fc858/0x6143c0), so a child's local order 0
      // under a higher-order container (e.g. a sidebar at order 3) never pulls
      // the global hybrid barrier below its parent's stage slot.
      const rawOrder = object.order ?? 0;
      const rawLayer = object.layer ?? 0;
      const effOrder = parentOrder === undefined || rawOrder > parentOrder ? rawOrder : parentOrder;
      const effLayer =
        parentOrder === undefined || rawOrder > parentOrder
          ? rawLayer
          : rawOrder === parentOrder
            ? Math.max(rawLayer, parentLayer ?? 0)
            : (parentLayer ?? 0);
      entries.push(
        Object.freeze({
          object,
          slotId: slot,
          order: effOrder,
          layer: effLayer,
          depth,
          glOwned: Boolean(owned(object)),
        }),
      );
      if (object.children?.size) {
        visit(
          hybridSiblings(object.children),
          depth + 1,
          object.childSortType ?? 0,
          effOrder,
          effLayer,
        );
      }
    }
  };
  visit(hybridSiblings(objects), 0, 0);
  const barrierIndex = entries.findIndex((entry) => !entry.glOwned);
  const barrierEntry = barrierIndex >= 0 ? entries[barrierIndex]! : undefined;
  const barrier: readonly [number, number] | undefined = barrierEntry
    ? Object.freeze([barrierEntry.order, barrierEntry.layer] as const)
    : undefined;
  const glOwned: DrawObject[] = [];
  const domOwned: DrawObject[] = [];
  const glBelowBarrier: DrawObject[] = [];
  const glAtOrAboveBarrier: DrawObject[] = [];
  entries.forEach((entry, index) => {
    if (!entry.glOwned) {
      domOwned.push(entry.object);
      return;
    }
    glOwned.push(entry.object);
    if (!barrierEntry) {
      glBelowBarrier.push(entry.object);
      return;
    }
    const tupleCmp =
      entry.order !== barrierEntry.order
        ? entry.order - barrierEntry.order
        : entry.layer - barrierEntry.layer;
    if (index < barrierIndex && tupleCmp < 0) glBelowBarrier.push(entry.object);
    else glAtOrAboveBarrier.push(entry.object);
  });
  return Object.freeze({
    ordered: Object.freeze(entries.map((entry) => entry.object)),
    entries: Object.freeze(entries),
    ...(barrier ? {barrier} : {}),
    barrierIndex,
    hasBarrier: barrierIndex >= 0,
    glOwned: Object.freeze(glOwned),
    domOwned: Object.freeze(domOwned),
    glBelowBarrier: Object.freeze(glBelowBarrier),
    glAtOrAboveBarrier: Object.freeze(glAtOrAboveBarrier),
  });
}

/**
 * True when `quad` sits at or above the hybrid barrier tuple
 * `(order, layer)`: exactly at the barrier counts as above (the
 * DOM layer would paint over the GL canvas there), matching the
 * partition's strict-below rule.
 */
export function siglusQuadAboveHybridBarrier(
  quad: SiglusRenderQuad,
  barrier: readonly [number, number] | undefined,
): boolean {
  if (!barrier) return false;
  const order = quad.order ?? 0;
  const layer = quad.layer ?? 0;
  return order > barrier[0] || (order === barrier[0] && layer >= barrier[1]);
}

export interface GraphicIndex {
  readonly byName: Map<string, Map<number, Graphic>>;
  /**
   * First object contributing each (name, pattern) cut, with its
   * transformed-ancestor flag: the texture gate evaluates the shared
   * `siglusIsWebGlOwnedSprite` predicate on it so GL draws exactly
   * the sprites the DOM compositor skips. There is no name skip set
   * any more: the frame clock folds ancestor transforms into child
   * corners, so children below transformed parents draw in GL.
   */
  readonly entries: ReadonlyMap<
    string,
    {object: DrawObject; graphic: Graphic; underTransformedParent: boolean}
  >;
  /** First object contributing each sprite name (hidden-cut ownership check). */
  readonly objectsByName: ReadonlyMap<string, DrawObject>;
}

function graphicEntryKey(name: string, pattern: number): string {
  return `${name}\u0000${pattern}`;
}

function buildGraphicIndex(objects: readonly DrawObject[]): GraphicIndex {
  const byName = new Map<string, Map<number, Graphic>>();
  const entries = new Map<
    string,
    {object: DrawObject; graphic: Graphic; underTransformedParent: boolean}
  >();
  const objectsByName = new Map<string, DrawObject>();
  const visit = (object: DrawObject, underTransformedParent: boolean): void => {
    const transformed = underTransformedParent || siglusObjectIsTransformedParent(object);
    if (object.name && !object.text && !object.movie) {
      if (!objectsByName.has(object.name)) objectsByName.set(object.name, object);
      let cuts = byName.get(object.name);
      if (!cuts) byName.set(object.name, (cuts = new Map()));
      object.frames?.forEach((graphic, pattern) => {
        if (graphic && 'image' in graphic && !cuts!.has(pattern)) cuts!.set(pattern, graphic);
        if (graphic && 'image' in graphic) {
          const key = graphicEntryKey(object.name, pattern);
          if (!entries.has(key)) entries.set(key, {object, graphic, underTransformedParent});
        }
      });
    }
    for (const child of object.children?.values() ?? []) visit(child, transformed);
  };
  for (const object of objects) visit(object, false);
  return {byName, entries, objectsByName};
}

export function textureKey(name: string, pattern: number, graphic: Graphic): string {
  return `graphic:${name.length}:${name}:${pattern}:${graphic.width}x${graphic.height}`;
}

export function graphicUploadSource(graphic: Graphic):
  | {
      width: number;
      height: number;
      data: Uint8ClampedArray;
    }
  | (TexImageSource & {width: number; height: number}) {
  return graphic.pixels
    ? {width: graphic.width, height: graphic.height, data: graphic.pixels}
    : (graphic.image as unknown as TexImageSource & {width: number; height: number});
}

export function uploadGraphic(
  state: SiglusDisplayWebGlState,
  presenter: SiglusWebGlPresenter,
  name: string,
  pattern: number,
  graphic: Graphic,
): SiglusTextureHandle | undefined {
  if (!graphic.width || !graphic.height) return undefined;
  const key = textureKey(name, pattern, graphic);
  const cached = presenter.textureCache.get(key);
  if (cached) return cached;
  try {
    return presenter.textureCache.upload(key, 'graphic', graphicUploadSource(graphic));
  } catch {
    return undefined;
  }
}

/**
 * Upload one decoded mask graphic through the texture cache (kind
 * `'mask'`, nearest sampling for the shader mask stage — shaders.ts
 * uMask unit). The cache key carries the lowercase mask name, so
 * repeated presents of the same mask reuse one GPU texture and
 * animated mask offsets never re-upload (only uv offsets change).
 */
export function uploadMaskGraphic(
  presenter: SiglusWebGlPresenter,
  loweredName: string,
  graphic: Graphic,
): SiglusTextureHandle | undefined {
  if (!graphic.width || !graphic.height) return undefined;
  const key = `mask:${loweredName.length}:${loweredName}:${graphic.width}x${graphic.height}`;
  const cached = presenter.textureCache.get(key);
  if (cached) return cached;
  try {
    return presenter.textureCache.upload(key, 'mask', graphicUploadSource(graphic));
  } catch {
    return undefined;
  }
}

export function backgroundQuad(
  state: SiglusDisplayWebGlState,
  graphic: Graphic,
  quake: SiglusWebGlLiveQuakes['quake'] = SIGLUS_WEBGL_IDENTITY_LIVE_QUAKE,
  zoomCenterOffset: readonly [number, number] = [0, 0],
): SiglusRenderQuad {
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
  // The background is stage content like every sprite quad: the live
  // quake projects its corners (zoom about the stage centre plus
  // offset, then translate — the forward form of the wipe shader's
  // inverse sampling in wipes.ts) so the backdrop shakes with the
  // foreground instead of sitting still behind moving sprites.
  const baseCorners: readonly (readonly [number, number])[] = [
    [graphic.x - graphic.centerX, graphic.y - graphic.centerY],
    [graphic.x - graphic.centerX + graphic.width, graphic.y - graphic.centerY],
    [graphic.x - graphic.centerX + graphic.width, graphic.y - graphic.centerY + graphic.height],
    [graphic.x - graphic.centerX, graphic.y - graphic.centerY + graphic.height],
  ];
  const shakes =
    state.width > 0 &&
    state.height > 0 &&
    (quake.dx !== 0 || quake.dy !== 0 || quake.zoomPermille !== 1000);
  const project = (point: readonly [number, number]): readonly [number, number] =>
    shakes
      ? siglusQuakeProjectStagePoint(
          point,
          quake,
          {width: state.width, height: state.height},
          zoomCenterOffset,
        )
      : point;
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
    pivot: project([graphic.centerX, graphic.centerY]),
    corners: baseCorners.map(project),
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

/**
 * Prune stage objects to those at or below the capture `limit`
 * `[order, layer]` (limit tuple inclusive, mirroring the DOM
 * include in `captureStage` and the capture writer order at
 * 0x66ce20). The prune is recursive — a child above the limit is
 * excluded with its subtree even under a below-limit parent —
 * without mutating the live objects (kept objects keep identity
 * unless a descendant was pruned). Returns the filtered roots, or
 * undefined when every object (children included) is within the
 * limit and the plain framebuffer snapshot can be used instead.
 */
export function siglusPruneObjectsForCaptureLimit(
  objects: readonly DrawObject[],
  limit: readonly [number, number],
): readonly DrawObject[] | undefined {
  const withinLimit = (object: DrawObject): boolean => {
    const order = object.order ?? 0;
    const layer = object.layer ?? 0;
    return order < limit[0] || (order === limit[0] && layer <= limit[1]);
  };
  // Recursive prune mirroring the DOM capture include: excluded
  // objects drop their whole subtree; kept objects keep identity
  // unless a descendant was pruned (shallow copy, live tree intact).
  let prunedAny = false;
  const pruneForLimit = (object: DrawObject): DrawObject | undefined => {
    if (!withinLimit(object)) {
      prunedAny = true;
      return undefined;
    }
    if (!object.children?.size) return object;
    let changed = false;
    const children = new Map<number, DrawObject>();
    for (const [slot, child] of object.children) {
      const kept = pruneForLimit(child);
      if (kept === undefined) changed = true;
      else {
        children.set(slot, kept);
        if (kept !== child) changed = true;
      }
    }
    if (!changed) return object;
    prunedAny = true;
    return {...object, children};
  };
  const filtered: DrawObject[] = [];
  for (const object of objects) {
    const kept = pruneForLimit(object);
    if (kept !== undefined) filtered.push(kept);
  }
  return prunedAny ? filtered : undefined;
}

/** Result of rendering one evaluated scene through the compositor. */
export interface SiglusWebGlSceneRenderResult {
  readonly scene: SiglusRenderScene;
  readonly drawn: Set<string>;
  readonly liveQuakes: SiglusWebGlLiveQuakes;
  readonly liveEffects: SiglusWebGlLiveStageEffects;
  readonly liveMasks: ReadonlyMap<number, SiglusMaskSource> | undefined;
  readonly gpuQuakeSpecs: readonly SiglusFrameQuakeSpec[];
}

interface SiglusNumberQuadInfo {
  readonly object: DrawObject;
  readonly graphic: Graphic;
  readonly glyph: SiglusNumberGlyphPlacement;
}

/**
 * Rect primitive evaluation frame: create_rect (0x556c90 / 0x55acd6)
 * builds the DOM frame with width=max(0,right-left),
 * height=max(0,bottom-top) at (left,top) and zero center. Cloning the
 * rect leaf with this canonical frame lets the frame clock evaluate
 * the exact same transform/parent-fold/quake/clip chain as a regular
 * sprite, including synthetic rect objects whose live `frames` array
 * was not pre-populated.
 */
function rectEvaluationClone(object: DrawObject): DrawObject | undefined {
  if (!object.rect || object.number || object.children?.size) return undefined;
  const pattern = object.pattern;
  if (!Number.isFinite(pattern) || pattern < 0) return undefined;
  const geometry = siglusComposerRectGeometry(object.rect);
  if (!geometry || !(geometry.right > geometry.left) || !(geometry.bottom > geometry.top))
    return undefined;
  const width = geometry.right - geometry.left;
  const height = geometry.bottom - geometry.top;
  const base = object.frames?.[pattern];
  const image =
    base && 'image' in base && base.image
      ? base.image
      : ({width, height} as unknown as CanvasImageSource);
  const frame: Graphic = {
    image,
    width,
    height,
    x: geometry.left,
    y: geometry.top,
    centerX: 0,
    centerY: 0,
  };
  const frames = Array.isArray(object.frames) ? [...object.frames] : [];
  frames[pattern] = frame;
  return {...object, frames};
}

function movieEvaluationClone(object: DrawObject): DrawObject | undefined {
  if (!object.movie || !siglusMovieFrameAvailableFor(object)) return undefined;
  const width = object.movie.width;
  const height = object.movie.height;
  const frame: Graphic = {
    image: {width, height} as unknown as CanvasImageSource,
    width,
    height,
    x: 0,
    y: 0,
    centerX: 0,
    centerY: 0,
  };
  const frames = Array.isArray(object.frames) ? [...object.frames] : [];
  frames[object.pattern >= 0 ? object.pattern : 0] = frame;
  return {...object, pattern: object.pattern >= 0 ? object.pattern : 0, frames};
}

function textEvaluationClone(
  state: SiglusWebGlStageAssetState,
  object: DrawObject,
  textGraphics: Map<DrawObject, Graphic>,
): DrawObject | undefined {
  if (!object.text) return undefined;
  const graphic = siglusWebGlTextGraphic(state, object);
  if (!graphic) return undefined;
  textGraphics.set(object, graphic);
  const pattern = object.pattern >= 0 ? object.pattern : 0;
  const frames = Array.isArray(object.frames) ? [...object.frames] : [];
  frames[pattern] = graphic;
  return {...object, pattern, frames};
}

function evaluationObjectFor(
  state: SiglusWebGlStageAssetState,
  object: DrawObject,
  cache: Map<DrawObject, DrawObject>,
  textGraphics: Map<DrawObject, Graphic>,
  onButtonCutLoaded?: () => void,
): DrawObject {
  const cached = cache.get(object);
  if (cached) return cached;
  let result =
    rectEvaluationClone(object) ??
    movieEvaluationClone(object) ??
    textEvaluationClone(state, object, textGraphics) ??
    (object.button !== undefined
      ? siglusApplyButtonVisualStateToObject(state, object, onButtonCutLoaded)
      : object);
  if (object.children?.size) {
    const children = new Map<number, DrawObject>();
    let changed = false;
    for (const [slot, child] of object.children) {
      const evaluated = evaluationObjectFor(state, child, cache, textGraphics, onButtonCutLoaded);
      children.set(slot, evaluated);
      if (evaluated !== child) changed = true;
    }
    if (changed) result = {...result, children};
  }
  cache.set(object, result);
  return result;
}

function sortedSiglusSceneObjectEntries(
  objects: ReadonlyMap<number, DrawObject>,
  visibleOnly: boolean,
): [number, DrawObject][] {
  const entries: [number, DrawObject][] = [];
  objects.forEach((object, slot) => {
    if (!visibleOnly || object.visible) entries.push([slot, object]);
  });
  entries.sort(
    ([a, first], [b, second]) =>
      (first.order ?? 0) - (second.order ?? 0) || (first.layer ?? 0) - (second.layer ?? 0) || a - b,
  );
  return entries;
}

function sortedSiglusChildObjectEntries(object: DrawObject): [number, DrawObject][] {
  const entries: [number, DrawObject][] = [];
  object.children?.forEach((child, slot) => entries.push([slot, child]));
  const childSortType = object.childSortType ?? 0;
  entries.sort(
    ([a, first], [b, second]) =>
      (childSortType === 1 ? (second.z ?? 0) - (first.z ?? 0) : 0) ||
      (first.order ?? 0) - (second.order ?? 0) ||
      (first.layer ?? 0) - (second.layer ?? 0) ||
      a - b,
  );
  return entries;
}

/**
 * Emit one GL quad per visible glyph of a number object from the
 * layout computed by {@link siglusNumberGlyphLayout}. Each glyph is
 * cropped to both the composite canvas bounds (Canvas2D clips
 * negative-space runs at the left/top edge) and the object's source
 * clip, then mapped through the composite quad's affine stage corners
 * (frame-clock quad geometry already carries the object transform,
 * ancestor transform fold and quake). The glyph UVs select the
 * cropped texel window of that cut's G00 graphic; non-glyph object
 * fields (color effects, alpha, blend, dst clip, mask, tone, effect)
 * ride the cloned quad unchanged.
 */
function createNumberGlyphQuads(
  quad: SiglusRenderQuad,
  layout: SiglusNumberGlyphLayout,
): readonly {readonly quad: SiglusRenderQuad; readonly glyph: SiglusNumberGlyphPlacement}[] {
  const corners = quad.corners;
  if (!corners || corners.length !== 4) return [];
  const baseWidth = quad.width ?? layout.width;
  const baseHeight = quad.height ?? layout.height;
  if (!(baseWidth > 0) || !(baseHeight > 0)) return [];
  const [tl, tr, br, bl] = corners;
  if (!tl || !tr || !br || !bl) return [];
  const at = (x: number, y: number): readonly [number, number] => {
    const u = x / baseWidth;
    const v = y / baseHeight;
    const a = (1 - u) * (1 - v);
    const b = u * (1 - v);
    const c = u * v;
    const d = (1 - u) * v;
    return [
      a * tl[0] + b * tr[0] + c * br[0] + d * bl[0],
      a * tl[1] + b * tr[1] + c * br[1] + d * bl[1],
    ];
  };
  const sourceClip = quad.sourceClip;
  const clipEnabled = sourceClip?.enabled === true;
  if (
    clipEnabled &&
    (!(sourceClip.right > sourceClip.left) || !(sourceClip.bottom > sourceClip.top))
  )
    return [];
  const maxX = Math.min(layout.width, baseWidth);
  const maxY = Math.min(layout.height, baseHeight);
  const out: {readonly quad: SiglusRenderQuad; readonly glyph: SiglusNumberGlyphPlacement}[] = [];
  for (const glyph of layout.glyphs) {
    const graphic = glyph.graphic;
    if (!isRenderableNumberCutGraphic(graphic)) continue;
    const rawX = glyph.x;
    const rawY = glyph.y;
    let x0 = Math.max(0, rawX);
    let x1 = Math.min(maxX, rawX + glyph.width);
    let y0 = Math.max(0, rawY);
    let y1 = Math.min(maxY, rawY + glyph.height);
    if (clipEnabled && sourceClip) {
      x0 = Math.max(x0, sourceClip.left);
      x1 = Math.min(x1, sourceClip.right);
      y0 = Math.max(y0, sourceClip.top);
      y1 = Math.min(y1, sourceClip.bottom);
    }
    if (!(x1 > x0) || !(y1 > y0)) continue;
    const u0 = (x0 - rawX) / glyph.width;
    const u1 = (x1 - rawX) / glyph.width;
    const v0 = (y0 - rawY) / glyph.height;
    const v1 = (y1 - rawY) / glyph.height;
    const glyphQuad: SiglusRenderQuad = {
      ...quad,
      pattern: glyph.cut,
      width: x1 - x0,
      height: y1 - y0,
      placedX: (quad.placedX ?? 0) + x0,
      placedY: (quad.placedY ?? 0) + y0,
      corners: [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)],
      uvs: [
        [u0, v0],
        [u1, v0],
        [u1, v1],
        [u0, v1],
      ],
      children: [],
    };
    out.push({quad: glyphQuad, glyph});
  }
  return out;
}

function uploadNumberCutGraphic(
  presenter: SiglusWebGlPresenter,
  name: string,
  cut: number,
  graphic: Graphic,
): SiglusTextureHandle | undefined {
  if (!name || !graphic.width || !graphic.height) return undefined;
  const key = `number:${name.length}:${name}:${cut}:${graphic.width}x${graphic.height}`;
  const cached = presenter.textureCache.get(key);
  if (cached) return cached;
  try {
    return presenter.textureCache.upload(key, 'graphic', graphicUploadSource(graphic));
  } catch {
    return undefined;
  }
}

/**
 * Evaluate `list` at `now` and draw it (plus `background`) into the
 * compositor target (`framebuffer` null = the canvas, otherwise a
 * wipe-presenter stage FBO). Shared by the steady present and by the
 * live-wipe page captures; touches no presenter bookkeeping beyond
 * texture-cache uploads and the hybrid-barrier snapshot, so captures
 * never perturb visibility or the frame loop. GL-eligible sprites
 * at or above the hybrid DOM barrier are withheld here (their DOM
 * canvases/placeholders stay the visible surface), exactly like
 * sprites the ownership predicate rejects.
 */
// Exported for display-webgl-wipes.ts, whose page captures render
// stage pages through this same internal path into wipe FBOs.
export function renderWebGlSceneInternal(
  state: SiglusDisplayWebGlState,
  presenter: SiglusWebGlPresenter,
  list: readonly DrawObject[],
  background: {name: string; graphic: Graphic} | undefined,
  now: number,
  framebuffer: WebGLFramebuffer | null,
): SiglusWebGlSceneRenderResult {
  const index = buildGraphicIndex(list);
  const objectMap = new Map<number, DrawObject>();
  list.forEach((object, position) => {
    objectMap.set(object.slotId ?? position, object);
  });
  const stageAssetState = state as unknown as SiglusWebGlStageAssetState;
  const textGraphics = new Map<DrawObject, Graphic>();
  const evaluationCache = new Map<DrawObject, DrawObject>();
  const evaluationObjectMap = new Map<number, DrawObject>();
  const onButtonCutLoaded = (): void => {
    const host = state as unknown as {
      webglDirtyEpoch?: number;
      webglFrameHandle?: number;
      frameLoop?: {subscribe?: unknown};
    };
    host.webglDirtyEpoch = (host.webglDirtyEpoch ?? 0) + 1;
    // Let the presenter's next tick pick up the newly decoded button cut.
    const presentFn = (state as unknown as {presentWebGlNow?: () => void}).presentWebGlNow;
    presentFn?.();
  };
  objectMap.forEach((object, slot) => {
    evaluationObjectMap.set(
      slot,
      evaluationObjectFor(
        stageAssetState,
        object,
        evaluationCache,
        textGraphics,
        onButtonCutLoaded,
      ),
    );
  });
  // Hybrid z-order barrier: the GL canvas sits behind every DOM
  // layer, so GL-eligible sprites at or above the lowest visible
  // DOM-owned stage object must not draw here — they fall back to
  // their DOM canvases (painted by the DOM builders, or restored
  // into skipped placeholders by the visibility sync when their
  // name is absent from `drawn`). Sprites strictly below the
  // barrier draw in GL behind the DOM stage, which is exactly
  // their native position.
  const hybridPartition = partitionSiglusHybridZOrder(list, (object) =>
    siglusIsGlOwnedForHybridBarrier(
      state,
      object,
      object.frames?.[object.pattern] ?? index.byName.get(object.name)?.get(object.pattern),
    ),
  );
  const hybridFallbackObjects = new Set(hybridPartition.glAtOrAboveBarrier);
  state.webglHybridBarrier = hybridPartition.barrier;
  state.webglHybridFallbackCount = hybridPartition.glAtOrAboveBarrier.filter((object) =>
    siglusStageObjectHasVisualContent(object),
  ).length;
  const aboveHybridBarrier = (quad: SiglusRenderQuad): boolean =>
    siglusQuadAboveHybridBarrier(quad, hybridPartition.barrier);
  // Live stage/screen effects: raw slots (or synthesized aggregates)
  // fold into per-quad `effect` and the scene screen effect at this
  // one timestamp (gate 0x61fe60, compose 0x637ef0); predicate-only
  // resolved ranged effects ride into the compositor below.
  const liveEffects = siglusResolveWebGlLiveStageEffects(state, now);
  // Live masks + GAN frame tables feed the same unified-clock
  // evaluation: mask x/y currents (eval leaf 0x5d3d40) land on
  // `quad.mask`, and the GAN tick (0x69243c) selects the frame
  // pattern/geometry for `quad.pattern`/`quad.placedX/Y`.
  const liveMasks = siglusWebGlLiveMaskSources(state);
  // Live quakes: spec-carrying entries evaluate in the shader at
  // this same timestamp (calc 0x60a3a0). An unsupported entry
  // (stub/custom/paused/bad mode) withholds every spec: the
  // visibility sync below then hides the canvas behind the DOM
  // quake instead of half-shaking the stage.
  const liveQuakes = siglusResolveWebGlLiveQuakes(state, now);
  const gpuQuakeSpecs = liveQuakes.hasUnsupportedQuake ? [] : liveQuakes.specs;
  const scene = evaluateSiglusSceneFrame(evaluationObjectMap, now, {
    width: state.width,
    height: state.height,
    ...(liveEffects.slots ? {stageEffects: liveEffects.slots} : {}),
    ...(state.excallAllocated !== undefined ? {excallAllocated: state.excallAllocated} : {}),
    ...(liveEffects.messageOrderLayer ? {messageOrderLayer: liveEffects.messageOrderLayer} : {}),
    ...(liveMasks ? {masks: liveMasks} : {}),
    ...(state.ganSequences ? {ganSequences: state.ganSequences} : {}),
    ...(gpuQuakeSpecs.length ? {quakes: gpuQuakeSpecs} : {}),
  });
  const drawn = new Set<string>();
  const numberQuadGraphics = new Map<SiglusRenderQuad, SiglusNumberQuadInfo>();
  const directQuadTextures = new Map<SiglusRenderQuad, () => SiglusTextureHandle | undefined>();
  // Pin every cache texture referenced by this frame until the
  // compositor has flushed it. With a tight texture budget, uploading
  // a later mask/weather/tone/dynamic texture mid-frame would
  // otherwise evict and delete a texture still queued in the pending
  // batch (or bound to the current scene), leaving a dangling GL
  // handle or letting a re-upload under the same key replace it.
  // Unpinning the last reference re-drains the budget immediately.
  const pinnedKeys = new Set<string>();
  const pinHandle = <T extends {readonly key?: string} | undefined>(handle: T): T => {
    if (handle?.key !== undefined) {
      presenter.textureCache.pin(handle.key);
      pinnedKeys.add(handle.key);
    }
    return handle;
  };
  const toneForQuad = (quad: SiglusRenderQuad) => {
    if (quad.tonecurveNo === undefined || quad.tonecurveNo < 0) return undefined;
    const curve = state.toneCurves?.get(quad.tonecurveNo);
    if (!curve) return undefined;
    const handle = pinHandle(presenter.textureCache.uploadToneCurve(quad.tonecurveNo, curve));
    return {...handle, monochrome: 0};
  };
  // One ownership gate for every sprite kind, consulted with the
  // same live-asset availability the DOM builders use, so a sprite
  // is never skipped on both sides or drawn on both: plain sprites
  // always; masked sprites only with a decoded mask graphic (the
  // shader mask stage then draws them — `maskForQuad` below);
  // GAN sprites only when the frame clock resolved a frame from a
  // loaded sequence table (frameIndex >= 0), with the cut graphic
  // taken at the GAN-selected pattern. Anything unresolved returns
  // undefined here and stays DOM-owned (CSS mask / WAAPI GAN).
  const ownedAssets = (
    quad: SiglusRenderQuad,
    entryObject: DrawObject,
  ): SiglusWebGlPatternSpriteAssets => {
    const liveAssets = siglusWebGlLiveSpriteAssets(state, entryObject);
    return quad.gan ? {...liveAssets, ganAvailable: quad.gan.frameIndex >= 0} : liveAssets;
  };
  const textureForQuad = (quad: SiglusRenderQuad) => {
    const glyphEntry = numberQuadGraphics.get(quad);
    if (glyphEntry) {
      const handle = pinHandle(
        uploadNumberCutGraphic(
          presenter,
          glyphEntry.object.name,
          glyphEntry.glyph.cut,
          glyphEntry.graphic,
        ),
      );
      if (handle) drawn.add(glyphEntry.object.name);
      return handle;
    }
    const directTexture = directQuadTextures.get(quad);
    if (directTexture) return directTexture();
    if (quad.name === SIGLUS_WEBGL_BACKGROUND_NAME) {
      if (!background) return undefined;
      const handle = pinHandle(
        uploadGraphic(state, presenter, background.name, 0, background.graphic),
      );
      if (handle) drawn.add(SIGLUS_WEBGL_BACKGROUND_NAME);
      return handle;
    }
    const entry = index.entries.get(graphicEntryKey(quad.name, quad.pattern));
    if (!entry) {
      // A pattern-animated sprite whose resolved cut is negative,
      // out of range or undecoded has no quad geometry this frame (the
      // frame clock hid it). It is still GL-owned for visibility
      // purposes: record the name as drawn so the visibility sync
      // hides its DOM placeholder instead of restoring a stale base
      // frame over the hidden GPU cut.
      const hiddenObject = index.objectsByName.get(quad.name);
      if (
        hiddenObject &&
        (hiddenObject.patternCycle || hiddenObject.intEvents?.has('ch:90')) &&
        siglusPatternFramesAvailableFor(hiddenObject) &&
        hybridPartition.glOwned.includes(hiddenObject) &&
        !hybridFallbackObjects.has(hiddenObject) &&
        !aboveHybridBarrier(quad)
      ) {
        drawn.add(quad.name);
      }
      return undefined;
    }
    // The shared predicate decides GL ownership here exactly as the
    // DOM compositor does when it skips the canvas paint, so a
    // sprite is never skipped on both sides or drawn on both.
    if (
      !siglusIsWebGlOwnedSprite(
        entry.object,
        entry.graphic,
        entry.underTransformedParent,
        entry.object.tonecurveNo === undefined || entry.object.tonecurveNo < 0
          ? true
          : state.toneCurves?.has(entry.object.tonecurveNo) === true,
        ownedAssets(quad, entry.object),
      )
    )
      return undefined;
    // Hybrid barrier: a GL-eligible sprite at/above the lowest
    // DOM-owned stage object stays DOM-owned (its canvas paints
    // above the GL canvas in native order); the tuple arm also
    // catches same-name instances the entry lookup resolved to a
    // below-barrier contributor.
    if (hybridFallbackObjects.has(entry.object) || aboveHybridBarrier(quad)) return undefined;
    const graphic = entry.graphic;
    const handle = pinHandle(uploadGraphic(state, presenter, quad.name, quad.pattern, graphic));
    if (handle) drawn.add(quad.name);
    return handle;
  };
  const maskForQuad = (quad: SiglusRenderQuad): SiglusComposerMaskRef | undefined => {
    const evaluated = quad.mask;
    if (!evaluated) return undefined;
    const source = liveMasks?.get(evaluated.slot);
    const name = evaluated.name ?? source?.name;
    if (!name) return undefined;
    const graphic = siglusWebGlMaskGraphicFor(state, name);
    if (!graphic) return undefined;
    const handle = pinHandle(uploadMaskGraphic(presenter, name.toLowerCase(), graphic));
    if (!handle) return undefined;
    // Evaluated x/y (intEvent currents included) ride along for the
    // raw item API; `renderScene` recomputes the uv transform from
    // `quad.mask` against the quad's placed origin.
    return {...handle, x: evaluated.x, y: evaluated.y};
  };
  const weatherTextureForCut = (quad: SiglusRenderQuad, cut: number) => {
    const entry = index.entries.get(graphicEntryKey(quad.name, cut));
    const graphic =
      entry?.graphic ??
      index.byName.get(quad.name)?.get(cut) ??
      siglusWebGlWeatherCutGraphic(state, quad.name, cut);
    if (!graphic) return undefined;
    if (
      entry &&
      !siglusIsWebGlOwnedSprite(
        entry.object,
        entry.graphic,
        entry.underTransformedParent,
        entry.object.tonecurveNo === undefined || entry.object.tonecurveNo < 0
          ? true
          : state.toneCurves?.has(entry.object.tonecurveNo) === true,
        ownedAssets(quad, entry.object),
      )
    )
      return undefined;
    if (
      (entry !== undefined && hybridFallbackObjects.has(entry.object)) ||
      aboveHybridBarrier(quad)
    )
      return undefined;
    const handle = pinHandle(uploadGraphic(state, presenter, quad.name, cut, graphic));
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
  const toneAvailableFor = (object: DrawObject): boolean =>
    object.tonecurveNo === undefined || object.tonecurveNo < 0
      ? true
      : state.toneCurves?.has(object.tonecurveNo) === true;
  const liveAssetsFor = (object: DrawObject) => siglusWebGlLiveSpriteAssets(state, object);
  const objectDepth = new Map<DrawObject, number>();
  for (const entry of hybridPartition.entries) objectDepth.set(entry.object, entry.depth);
  // Mark GPU-drawn rect/number DOM placeholders before the compositor
  // runs: the compositor's rect branch uses the 1x1 white texture
  // directly (no textureForQuad resolver call), and glyph quads are
  // derived from the number object, so both sides must agree on the
  // placeholder token. GL-owned objects at/above the barrier are
  // excluded (their DOM canvases stay the visible surface).
  for (const object of hybridPartition.glBelowBarrier) {
    if (hybridFallbackObjects.has(object)) continue;
    const frame = object.frames?.[object.pattern];
    if (
      !siglusIsWebGlOwnedSprite(
        object,
        frame,
        false,
        toneAvailableFor(object),
        liveAssetsFor(object),
      )
    )
      continue;
    if (object.number) {
      if (object.name) drawn.add(object.name);
      continue;
    }
    if (object.weather && (object.weather.mode === 1 || object.weather.mode === 2)) {
      if (object.name) drawn.add(object.name);
      continue;
    }
    if (!object.rect) continue;
    if (object.name) {
      drawn.add(object.name);
      continue;
    }
    const depth = objectDepth.get(object) ?? 0;
    const token =
      depth === 0
        ? siglusWebGlRectMarkerToken(frame, object.order ?? 0, object.layer ?? 0, object.slotId)
        : siglusWebGlRectMarkerToken(frame);
    if (token) drawn.add(token);
  }
  const expandNumberQuad = (
    quad: SiglusRenderQuad,
    object: DrawObject,
  ): SiglusRenderQuad[] | undefined => {
    if (!object.number) return undefined;
    if (hybridFallbackObjects.has(object) || aboveHybridBarrier(quad)) return undefined;
    if (
      !siglusIsWebGlOwnedSprite(
        object,
        object.frames?.[object.pattern],
        false,
        toneAvailableFor(object),
        ownedAssets(quad, object),
      )
    )
      return undefined;
    const layout = siglusWebGlNumberGlyphLayout(state, object);
    if (!layout) return undefined;
    const glyphQuads = createNumberGlyphQuads(quad, layout);
    for (const glyph of glyphQuads) {
      numberQuadGraphics.set(glyph.quad, {
        object,
        graphic: glyph.glyph.graphic,
        glyph: glyph.glyph,
      });
    }
    return glyphQuads.map((glyph) => glyph.quad);
  };
  const expandQuadList = (
    quads: readonly SiglusRenderQuad[],
    objects: readonly (DrawObject | undefined)[],
  ): SiglusRenderQuad[] => {
    const expanded: SiglusRenderQuad[] = [];
    for (let index = 0; index < quads.length; index++) {
      const quad = quads[index]!;
      const object = objects[index];
      if (object) {
        const glyphQuads = expandNumberQuad(quad, object);
        if (glyphQuads) {
          expanded.push(...glyphQuads);
          continue;
        }
        if (!hybridFallbackObjects.has(object) && !aboveHybridBarrier(quad)) {
          if (
            object.movie &&
            siglusIsWebGlOwnedSprite(
              object,
              undefined,
              false,
              toneAvailableFor(object),
              ownedAssets(quad, object),
            )
          ) {
            const movie = object.movie as unknown as SiglusGpuMovieLike;
            const markerToken = siglusWebGlMovieMarkerToken(movie);
            directQuadTextures.set(quad, () => {
              const handle = pinHandle(siglusUploadWebGlMovieFrame(presenter, movie));
              if (handle) {
                drawn.add(markerToken);
                if (object.name) drawn.add(object.name);
              }
              return handle;
            });
          } else if (object.text) {
            const textGraphic = textGraphics.get(object);
            if (
              textGraphic &&
              siglusIsWebGlOwnedSprite(
                object,
                textGraphic,
                false,
                toneAvailableFor(object),
                ownedAssets(quad, object),
              )
            ) {
              const markerToken = siglusWebGlTextMarkerToken(object);
              const textTexKey = `text:${markerToken}`;
              directQuadTextures.set(quad, () => {
                const handle = pinHandle(
                  uploadGraphic(state, presenter, textTexKey, 0, textGraphic),
                );
                if (handle) drawn.add(markerToken);
                return handle;
              });
            }
          } else if (object.button !== undefined) {
            const evaluated = evaluationCache.get(object) ?? object;
            const cut = evaluated.pattern;
            const btnGraphic = object.frames?.[cut] ?? object.frames?.[object.pattern];
            if (
              btnGraphic &&
              siglusIsWebGlOwnedSprite(
                object,
                btnGraphic,
                false,
                toneAvailableFor(object),
                ownedAssets(quad, object),
              )
            ) {
              directQuadTextures.set(quad, () => {
                const handle = pinHandle(
                  uploadGraphic(state, presenter, object.name, cut, btnGraphic),
                );
                if (handle && object.name) drawn.add(object.name);
                return handle;
              });
            }
          }
        }
      }
      let nextQuad = quad;
      if (quad.children.length) {
        const childObjects = object
          ? sortedSiglusChildObjectEntries(object).map(([, child]) => child)
          : [];
        const nextChildren = expandQuadList(quad.children, childObjects);
        if (
          nextChildren.length !== quad.children.length ||
          nextChildren.some((child, childIndex) => child !== quad.children[childIndex])
        ) {
          nextQuad = {...quad, children: nextChildren};
        }
      }
      expanded.push(nextQuad);
    }
    return expanded;
  };
  const rootObjects = sortedSiglusSceneObjectEntries(objectMap, true).map(([, object]) => object);
  const expandedQuads = expandQuadList(scene.quads, rootObjects);
  const fullScene: SiglusRenderScene = background
    ? {
        ...scene,
        quads: [
          backgroundQuad(
            state,
            background.graphic,
            gpuQuakeSpecs.length ? liveQuakes.quake : SIGLUS_WEBGL_IDENTITY_LIVE_QUAKE,
            liveQuakes.zoomCenterOffset,
          ),
          ...expandedQuads,
        ],
      }
    : {...scene, quads: expandedQuads};
  try {
    presenter.compositor.renderScene(
      fullScene,
      {
        textureForQuad,
        maskForQuad,
        toneForQuad,
        weatherTextureForCut,
      },
      {
        ...(liveEffects.rangedEffects?.length ? {rangedEffects: liveEffects.rangedEffects} : {}),
        framebuffer,
        width: state.width,
        height: state.height,
      },
    );
  } finally {
    for (const key of pinnedKeys) presenter.textureCache.unpin(key);
  }
  return {scene, drawn, liveQuakes, liveEffects, liveMasks, gpuQuakeSpecs};
}
