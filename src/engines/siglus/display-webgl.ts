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
 * - Live screen/stage effects: `siglusPresentWebGlScene` resolves the
 *   synced slot map (or the last `setScreenEffect`/`setRangedEffects`
 *   aggregates) into the frame-clock evaluation, so 70.* screen bytes,
 *   38.* and 65.1.* ranged folds (EXCALL gate 0x62036b on
 *   [0xae1a54]+0x868) and effect x/y offsets render in the shader;
 *   predicate-only ranged entries are handed to
 *   `compositor.renderScene` as `SiglusComposerRangedEffect`s. Effect
 *   setters mark the presenter dirty and re-present (see
 *   `siglusMarkWebGlStageEffectsDirty`), and the DOM screen filter is
 *   routed around the GL canvas while GL is live so the same effect
 *   never applies twice to GL pixels (display-stage.ts).
 * - Live masks and GAN playback: `siglusPresentWebGlScene` feeds the
 *   live mask sources (`masks`/`objectMasks`: x/y base offsets plus
 *   intEvent channels evaluated by leaf 0x5d3d40) and the loaded GAN
 *   frame tables (`ganSequences`) into `evaluateSiglusSceneFrame`, so
 *   masked quads carry their evaluated mask placement and GAN quads
 *   select frames on the unified clock (tick 0x69243c: `cmp [esi+0xc],0`
 *   / `jle` at 0x69243c..0x692440 still selects frame 0 for a
 *   nonpositive total; looping reduces modulo the total via `idiv` at
 *   0x6924a7). `textureForQuad` draws a masked sprite only when its
 *   mask graphic is decoded (`maskGraphics`, uploaded as texture-cache
 *   kind `'mask'` by `maskForQuad`) and a GAN sprite only when the
 *   frame clock resolved a frame (frameIndex >= 0) whose cut graphic
 *   is present; unresolved assets stay DOM-owned (CSS mask viewport /
 *   WAAPI GAN layer) with the DOM canvas left visible. Mask setters
 *   mark the presenter dirty and re-present (see
 *   `siglusMarkWebGlMasksDirty`); live mask intEvents and looping or
 *   in-window finite GAN clocks keep the dirty-driven rAF loop alive
 *   through the same predicate as every other channel.
 * - Live screen/object quakes: quake entries started through
 *   display-quake.ts carry a frame-clock spec (`frameSpec`: the
 *   native calc 0x60a3a0 struct fields — type/period/cycles/decay/
 *   power/dir/centre — anchored at `started` in the presenter clock
 *   domain, with end-leaf 0x60a2a0 ending fields on fades). The
 *   presenter resolves those specs (`siglusResolveWebGlLiveQuakes`)
 *   into `evaluateSiglusSceneFrame(..., {quakes})`, so the GPU
 *   corners and the background quad carry the exact per-frame
 *   `(dx, dy, zoomPermille)` at the unified timestamp (finite totals
 *   expire at the imul gate 0x60a3f1; the decay stage rescales at
 *   0x60a784) and the GL canvas stays visible driving the quake at
 *   60 Hz through the dirty loop. The DOM WAAPI quake is retargeted
 *   off the canvas ancestors onto the DOM layers/message overlay
 *   (display-quake.ts), so GL pixels are never shaken twice. A
 *   quake entry without GPU parameters (legacy/custom displacement
 *   closures, hand-built stubs such as `{stop() {}}`, paused entries,
 *   or a spec with an unsupported mode) has no spec to feed: the
 *   presenter then falls back cleanly — GL canvas hidden, DOM
 *   canvases restored — exactly like an active DOM wipe.
 * - Live GPU wipes: `siglusStartWebGlWipe` renders the outgoing
 *   stage into the wipe presenter's back FBO and the incoming stage
 *   into its front FBO (the FBO pair is the WebGL analogue of the
 *   native front/back pages swapped at 0x616060), then the dirty rAF
 *   loop composites each frame with `presentFrame` — wipe progress
 *   (`siglusWipeStateAt`: startTime seed 0x630f54, duration test
 *   0x630f6c, speed dispatch 0x630f8d, finish gate 0x630ff1) and any
 *   live quakes evaluated at the one frame timestamp. Incoming
 *   `refreshObjects` presents re-capture the front page so the
 *   incoming scene stays live during a non-blocking wipe;
 *   `finishWipe` settles instantly at progress 1. The session
 *   promise resolves on finish, abort, disposal, or context loss.
 *   A legacy DOM `wipe` animation (or injected stub) on the state,
 *   an unsupported wipe source, or any capture failure falls back
 *   to the DOM/WAAPI wipe untouched.
 * - Hybrid DOM/GL z-order barrier: the GL canvas is inserted below
 *   every DOM layer, so a DOM-owned stage object (movie, DOM text,
 *   DOM button, pattern cycle, unresolved GAN/mask, ...) would
 *   otherwise paint over every GL sprite regardless of native draw
 *   order. `partitionSiglusHybridZOrder` walks the stage in native
 *   draw order (order, layer, slot — comparator 0x6143c0, mirrored
 *   by `orderedObjects` in object-events.ts and `sortedEntries` in
 *   webgl/frame-clock.ts) and finds the first visible DOM-owned
 *   object: GL-owned sprites strictly below that barrier keep
 *   drawing in the GL canvas behind the DOM stage, while sprites
 *   at or above it cleanly fall back to DOM (the presenter withholds
 *   their texture, the DOM builders paint their canvases), so a
 *   background movie/button can never cover a foreground character.
 *   The capture writer 0x66ce20 composites one top-down frame;
 *   `siglusCaptureWebGlCanvas` with a `limit` re-renders only the
 *   objects at or below the limit (then restores the live frame),
 *   and `SiglusDisplay.captureStage` draws that GL snapshot beneath
 *   the visible DOM layers so PNG/BMP/thumbnail captures match the
 *   screen in hybrid scenes.
 *
 * Dirty-driven frame loop: the native compose tick (0x5fe5b0) is
 * state-driven — a settled stage composes identically at any later
 * timestamp, so re-presenting it at 60 Hz only burns GPU/battery. The
 * presenter therefore schedules `requestAnimationFrame` ticks only
 * while a live channel can still change the evaluated frame:
 * unfinished intEvents (native eval leaf 0x5d3d40, mode-0 finish gate
 * at 0x5d3d70 leaving the base current), horizontal-motion / movement
 * / opacity tuples inside their duration+delay window, WAAPI axis and
 * offset events not yet finished, looping pattern cycles, weather,
 * GAN playback (tick 0x69243c: looping clocks reduce modulo the total
 * at 0x6924a7, finite clocks clamp at the total), an active GPU wipe
 * (progress leaf 0x630f6c..0x630ff4, finish gate 0x630ff1), or an
 * active quake (calc 0x60a3a0, finite totals expire at the imul gate
 * 0x60a3f1). A settled scene presents its final frame once and stops;
 * the next state mutation (`show`, `refreshObjects`, `setBackground`,
 * `updateStageObjectPositions`, `finishWipe`, a stage-effect / mask /
 * quake change, or an explicit `presentWebGlScene`) re-evaluates the
 * predicate and resumes ticking only if a channel is live again. Each
 * successful present bumps the dirty epoch (`webglDirtyEpoch`); the
 * `continuousFrames` / `idleFramesSkipped` counters in
 * `SiglusDisplayCompositorStats` record how many presents kept the
 * loop alive versus settled idle (no rAF scheduled).
 */
import type {GanFrame} from '../../formats/siglus/gan.js';
import type {SiglusToneCurve} from '../../formats/siglus/tonecurve.js';
import type {SiglusObjectMaskEntry} from './display-masks.js';
import {
  evalObjectIntEvent,
  objectGanElapsed,
  type DrawObject,
  type Graphic,
  type ObjectIntEvent,
  type ScreenEffectState,
} from './object-events.js';
import {
  siglusEffectColorByte,
  type RangedEffect,
  type SiglusStageEffectSlot,
} from './screen-effects.js';
import type {WipeRange} from './syscom-state.js';
import {
  evaluateSiglusQuakeFrame,
  evaluateSiglusSceneFrame,
  siglusGanSequenceKey,
} from './webgl/frame-clock.js';
import type {CustomMaskWipe, FanWipe} from './wipe.js';
import {
  SiglusWebGl2WipePresenter,
  siglusMaskWipeSource,
  siglusQuakeProjectStagePoint,
  siglusWipeQuakeUvUniforms,
  siglusWipeResolveMask,
  siglusWipeSourceForNativeType,
  siglusWipeStateAt,
  SIGLUS_WIPE_IDENTITY_QUAKE,
  type SiglusWipeClockSpec,
  type SiglusWipePresenterStats,
  type SiglusWipeQuakeUniforms,
  type SiglusWipeSource,
  type SiglusWipeStagePair,
} from './webgl/wipes.js';
import {
  SiglusWebGl2Compositor,
  type SiglusComposerMaskRef,
  type SiglusComposerRangedEffect,
  type SiglusComposerStats,
  type SiglusComposerTextureRef,
} from './webgl/composer.js';
import {SiglusTextureCache, type SiglusTextureCacheStats} from './webgl/texture-cache.js';
import type {
  SiglusFrameQuakeSpec,
  SiglusMaskSource,
  SiglusRenderQuad,
  SiglusRenderScene,
} from './webgl/types.js';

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
  /**
   * Live wipe presenter (webgl/wipes.ts), created lazily on the first
   * GPU wipe so steady-state presents never pay its shader setup;
   * disposed with the presenter and context-loss-safe (it registers
   * its own canvas listeners once created).
   */
  wipePresenter?: SiglusWebGl2WipePresenter;
  dispose(): void;
}

/**
 * Shared WebGL-ownership eligibility for one plain sprite: the single
 * predicate both the DOM compositor (`siglusAppendObjects`, which may
 * skip creating/painting the sprite canvas) and this presenter
 * (`siglusPresentWebGlScene` texture resolution, which may draw the
 * sprite quad) consult, so the two sides can never disagree about who
 * owns a sprite. It is deliberately conservative: anything the GL
 * pass cannot draw exactly like the DOM path (buttons, movies, text,
 * pattern cycles and `ch:90` step sequences that stay on DOM WAAPI,
 * tone curves with no uploaded LUT, missing/zero-size frames)
 * returns false and stays DOM-owned. Masked sprites and GAN objects
 * are eligible only when the matching live asset is reported
 * available (`assets`): a decoded mask graphic for the object's mask
 * slot, or a loaded GAN frame table for its sequence — otherwise
 * they stay DOM-owned and the graceful DOM fallback paints them
 * (CSS mask viewport / WAAPI GAN layer). Sprites below a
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
 * draws it identically). `assets` reports the live mask/GAN asset
 * availability for this object (see `siglusWebGlLiveAssetsFor`); the
 * presenter passes the evaluated quad's GAN frame resolution, so a
 * GAN whose frame table was not supplied to the frame clock
 * (frameIndex -1) stays DOM-owned even when a stale table exists.
 */
export function siglusIsWebGlOwnedSprite(
  object: DrawObject | null | undefined,
  frame: Graphic | null | undefined,
  // Retained for call-site compatibility: ancestor transforms are
  // folded into child corners by the frame clock, so a transformed
  // parent no longer makes a sprite DOM-owned.
  _underTransformedParent = false,
  toneCurveAvailable?: boolean,
  assets?: SiglusWebGlSpriteAssets,
): boolean {
  if (!object || !frame) return false;
  if (object.visible === false) return false;
  if (!object.name) return false;
  if (object.text) return false;
  if (object.movie) return false;
  if (object.button !== undefined) return false;
  if (object.patternCycle) return false;
  if (object.intEvents?.has('ch:90')) return false;
  if ((object.gan?.file || object.gan?.sequence !== undefined) && assets?.ganAvailable !== true)
    return false;
  if (object.mask !== undefined && assets?.maskAvailable !== true) return false;
  if (
    object.tonecurveNo !== undefined &&
    object.tonecurveNo >= 0 &&
    toneCurveAvailable !== true
  )
    return false;
  if (!('image' in frame) || !frame.image) return false;
  if (!(frame.width > 0) || !(frame.height > 0)) return false;
  return true;
}

/**
 * Live-asset availability for the ownership predicate: whether the
 * object's mask graphic is decoded (so the shader mask stage can be
 * fed) and whether its GAN frame table is loaded (so the frame
 * clock can select frames on the unified GPU clock).
 */
export interface SiglusWebGlSpriteAssets {
  readonly maskAvailable?: boolean;
  readonly ganAvailable?: boolean;
}

/** Live mask/GAN asset sources a display state may carry. */
export interface SiglusWebGlLiveAssetState {
  readonly masks?: ReadonlyMap<number, SiglusMaskSource>;
  readonly objectMasks?: ReadonlyMap<number, SiglusObjectMaskEntry>;
  readonly maskGraphics?: ReadonlyMap<string, Graphic>;
  readonly ganSequences?: ReadonlyMap<string, readonly GanFrame[]>;
}

/**
 * Effective mask sources for one present: the explicit `masks` map
 * when the host carries one, else the live display-masks entries
 * (`objectMasks`, whose {name, x, y, xEvent, yEvent} shape feeds the
 * frame clock's mask evaluation verbatim — native mask intEvent
 * currents, eval leaf 0x5d3d40).
 */
export function siglusWebGlLiveMaskSources(
  state: SiglusWebGlLiveAssetState | null | undefined,
): ReadonlyMap<number, SiglusMaskSource> | undefined {
  return state?.masks ?? state?.objectMasks;
}

/**
 * Decoded mask graphic for one mask name from `maskGraphics`
 * (exact-name hit first, then the lowercase key the display-masks
 * loader stashes), or undefined when the mask graphic is not
 * decoded yet — the sprite then stays DOM-owned (CSS mask).
 */
export function siglusWebGlMaskGraphicFor(
  state: SiglusWebGlLiveAssetState | null | undefined,
  name: string,
): Graphic | undefined {
  if (!state?.maskGraphics || !name) return undefined;
  return state.maskGraphics.get(name) ?? state.maskGraphics.get(name.toLowerCase());
}

/**
 * Live-asset availability for one object on one state: a mask is
 * available when its slot entry names a decoded mask graphic; a GAN
 * is available when its sequence frame table is loaded (keyed by
 * `siglusGanSequenceKey(file, sequence)`). Both sides of the GL/DOM
 * ownership decision consult this helper so they can never disagree.
 */
export function siglusWebGlLiveAssetsFor(
  state: SiglusWebGlLiveAssetState | null | undefined,
  object: DrawObject,
): SiglusWebGlSpriteAssets {
  let maskAvailable = false;
  if (object.mask !== undefined) {
    const entry = siglusWebGlLiveMaskSources(state)?.get(object.mask);
    maskAvailable = !!entry?.name && !!siglusWebGlMaskGraphicFor(state, entry.name);
  }
  let ganAvailable = false;
  const gan = object.gan;
  if (gan?.file && gan.sequence !== undefined) {
    ganAvailable = !!state?.ganSequences?.get(siglusGanSequenceKey(gan.file, gan.sequence))?.length;
  }
  return {maskAvailable, ganAvailable};
}

/** Minimal liveness shape checked by both DOM builders before skipping a paint. */
export interface SiglusWebGlSkipGateState {
  readonly webglPresenter?: unknown;
  readonly webglDisposed?: boolean;
  readonly webglFailed?: boolean;
}

/**
 * True while a WebGL2 presenter is live and not in a failed-fallback
 * state, so DOM sprite/background paints may be skipped in favour of
 * the GL pass. A disposed presenter or a failed present (context
 * loss / GL throw) closes the gate until a present succeeds again.
 */
export function siglusWebGlDomSkipLive(state: SiglusWebGlSkipGateState | null | undefined): boolean {
  return !!state?.webglPresenter && !state.webglDisposed && !state.webglFailed;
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
export function siglusStageObjectHasVisualContent(
  object: DrawObject | null | undefined,
): boolean {
  if (!object || object.visible === false) return false;
  if (object.movie || object.text || object.button !== undefined) return true;
  if (object.patternCycle || object.intEvents?.has('ch:90')) return true;
  if ((object.weather?.mode ?? 0) > 0) return true;
  if (object.gan?.file || object.gan?.sequence !== undefined) return true;
  if (object.number || object.rect) return true;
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
  state: (SiglusWebGlLiveAssetState & {
    readonly toneCurves?: ReadonlyMap<number, unknown>;
  }) | null | undefined,
  object: DrawObject,
  frame?: Graphic | null,
): boolean {
  const toneAvailable =
    object.tonecurveNo === undefined || object.tonecurveNo < 0
      ? true
      : state?.toneCurves?.has(object.tonecurveNo) === true;
  if (
    siglusIsWebGlOwnedSprite(object, frame, false, toneAvailable, siglusWebGlLiveAssetsFor(state, object))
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
      if (object) out.push({slot: typeof slot === 'number' ? slot : (object.slotId ?? out.length), object});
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
      if (object) out.push({slot: typeof slot === 'number' ? slot : (object.slotId ?? out.length), object});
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
  const visit = (siblings: HybridSibling[], depth: number, childSortType: number): void => {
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
      entries.push(
        Object.freeze({
          object,
          slotId: slot,
          order: object.order ?? 0,
          layer: object.layer ?? 0,
          depth,
          glOwned: Boolean(owned(object)),
        }),
      );
      if (object.children?.size) {
        visit(hybridSiblings(object.children), depth + 1, object.childSortType ?? 0);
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
  /**
   * Dirty/epoch counter: bumped once per successful present (every
   * state mutation that reaches the presenter — explicit presents and
   * loop ticks alike). Telemetry only; loop restart decisions are made
   * by re-evaluating `siglusSceneNeedsContinuousFrames` per present.
   */
  webglDirtyEpoch?: number;
  /** Successful presents after which the scene still needed continuous frames. */
  webglContinuousFrames?: number;
  /** Successful settled presents after which no rAF tick was scheduled. */
  webglIdleFramesSkipped?: number;
  webglDisposed: boolean;
  /**
   * Set when a present failed (context loss / GL throw). While set,
   * the DOM builders must not skip any sprite/background painting:
   * the DOM page is the visible surface until a present succeeds
   * again (which clears the flag).
   */
  webglFailed?: boolean;
  /** True once any DOM sprite/background paint was skipped for GL. */
  webglDomSkipped?: boolean;
  /** Count of DOM sprite/background paints skipped for GL. */
  webglDomSkippedCount?: number;
  /** Count of skipped DOM paints restored after a GL failure/wipe. */
  webglDomRestoredCount?: number;
  /**
   * `(order, layer)` of the lowest visible DOM-owned stage object in
   * the last presented scene (the hybrid z-order barrier), when the
   * scene has one. GL sprites at or above it fell back to DOM.
   */
  webglHybridBarrier?: readonly [number, number];
  /** Visual GL-eligible sprites held back from GL by the hybrid barrier. */
  webglHybridFallbackCount?: number;
  /**
   * Optional host rebuild hook invoked after a failed present, once
   * the skipped placeholder paints have been restored synchronously.
   * Hosts that keep richer DOM state than the placeholders can rebuild
   * a full DOM page from `webglObjects` / `webglBackground` here.
   */
  webglDomFallbackRebuild?: () => void | Promise<void>;
  webglContextLostHandler?: ((event: Event) => void) | null;
  webglNow?: () => number;
  /**
   * Scene-pause freeze for the presenter clock: the pause instant
   * (raw-clock domain) while `SiglusDisplay.setScenePaused` holds the
   * scene, and the accumulated paused span excluded from every later
   * reading. Maintained by `siglusSetWebGlScenePaused` so GPU-evaluated
   * clocks (wipe progress, quake specs, intEvents, GAN, mask and
   * stage-effect events) freeze together with the paused WAAPI
   * animations instead of advancing through the pause.
   */
  webglPausedAt?: number;
  webglPauseOffset?: number;
  webglRequestAnimationFrame?: (callback: (time: number) => void) => number;
  webglCancelAnimationFrame?: (handle: number) => void;
  quakes?: {size: number} | ReadonlyMap<string, unknown> | readonly SiglusFrameQuakeSpec[];
  wipe?: unknown;
  /**
   * Active live GPU wipe session (see `siglusStartWebGlWipe`), or
   * undefined between transitions. Deliberately separate from
   * `wipe`: a legacy DOM wipe animation (or an injected stub) there
   * always wins the transition and hides the GL canvas.
   */
  webglWipe?: SiglusLiveWebGlWipe;
  /**
   * Pending GPU-wipe request stashed by `SiglusDisplay.show` /
   * `setBackground` and consumed by `siglusReplaceLayer`
   * (display-stage.ts) at the transition mount point.
   */
  webglWipeRequest?: SiglusWebGlWipeRequest;
  /** Count of live GPU wipes started on this state. */
  webglWipeCount?: number;
  toneCurves?: ReadonlyMap<number, SiglusToneCurve>;
  /** Live stage-effect slots, when the host state carries them (predicate input). */
  stageEffects?: ReadonlyMap<string, SiglusStageEffectSlot>;
  /**
   * Native EXCALL allocation flag ([0xae1a54]+0x868, gate 0x62036b):
   * only an explicit `false` suppresses 65.1.* front slots. Synced from
   * the player by `siglusApplyScreenEffects` (screen-effects.ts).
   */
  excallAllocated?: boolean;
  /** (order, layer) of the active message window, for effect `affectAll`. */
  messageOrderLayer?: readonly [number, number];
  /** Active message-window index when the host state exposes it. */
  messageWindow?: number;
  /** Layer orders when the host state exposes them (`orders.mwndOrder`). */
  orders?: {mwndOrder: number};
  /**
   * Last resolved screen (70.*) aggregate fed to `setScreenEffect`, and
   * the last ranged effects fed to `setRangedEffects`/`refreshRangedEffects`.
   * The presenter synthesizes frame-clock slots from these when no live
   * slot map is synced on the state, and re-presents on updates.
   */
  webglScreenEffect?: ScreenEffectState;
  webglRangedEffects?: readonly RangedEffect[];
  /** Message-window coords resolver captured by `setRangedEffects`. */
  webglMessageOrderLayerOf?: (index: number) => [number, number];
  /** Live mask sources keyed by slot, when the host state carries them. */
  masks?: ReadonlyMap<number, SiglusMaskSource>;
  /**
   * Live object-mask entries (display-masks.ts shape) keyed by slot.
   * Fed to the frame clock when no explicit `masks` map is carried;
   * coordinate/event updates mark the presenter dirty (see
   * `siglusMarkWebGlMasksDirty`) and live while their intEvents run.
   */
  objectMasks?: ReadonlyMap<number, SiglusObjectMaskEntry>;
  /**
   * Decoded mask graphics by mask name (the display-masks loader
   * stashes lowercase keys), uploaded through the texture cache as
   * kind `'mask'` by `maskForQuad`. An object whose mask graphic is
   * absent here stays DOM-owned (CSS mask viewport).
   */
  maskGraphics?: ReadonlyMap<string, Graphic>;
  /**
   * Loaded GAN frame tables keyed by `siglusGanSequenceKey(file,
   * sequence)`, fed to the frame clock so GAN objects advance on the
   * unified GPU clock (native tick 0x69243c). A GAN object whose
   * sequence is absent stays DOM-owned (WAAPI GAN layer).
   */
  ganSequences?: ReadonlyMap<string, readonly GanFrame[]>;
}

/**
 * Extra live-stage inputs for the continuous-frame predicate that are
 * not part of the evaluated snapshot: an in-flight wipe, quake specs
 * or DOM quake entries, stage-effect slots with intEvent channels,
 * and mask sources with intEvent channels. Every field is optional;
 * a host state object (`SiglusDisplayWebGlState` / `SiglusDisplay`)
 * satisfies this shape structurally.
 */
export interface SiglusContinuousFrameContext {
  readonly wipe?: unknown;
  readonly quakes?: SiglusDisplayWebGlState['quakes'];
  readonly stageEffects?: ReadonlyMap<string, SiglusStageEffectSlot>;
  /** Resolved screen/ranged effect intEvents (aggregates carry slot events). */
  readonly effectEvents?: Iterable<ObjectIntEvent>;
  readonly masks?: ReadonlyMap<number, SiglusMaskSource>;
  /**
   * Loaded GAN frame tables: with them, a finite GAN object settles
   * once its clock passes the sequence total (the looping clock
   * still wraps forever, tick 0x69243c); without them the object
   * layer keeps the conservative anchored-clock rule.
   */
  readonly ganSequences?: ReadonlyMap<string, readonly GanFrame[]>;
}

export interface SiglusDisplayCompositorStats {
  readonly mode: SiglusCompositorMode;
  readonly resolvedMode: SiglusResolvedCompositorMode;
  readonly fallbackReason?: string;
  readonly presented: boolean;
  readonly presentCount: number;
  readonly presentFailures: number;
  readonly lastNow?: number;
  /** Dirty/epoch counter: successful presents (mutations + loop ticks). */
  readonly epoch?: number;
  /** Alias of `epoch`, named for the dirty-driven loop contract. */
  readonly dirtyEpoch?: number;
  /** Successful presents that kept the continuous frame loop alive. */
  readonly continuousFrames?: number;
  /**
   * Successful settled presents after which no rAF tick was scheduled
   * (the loop stopped instead of spinning redundant 60 Hz presents).
   */
  readonly idleFramesSkipped?: number;
  /** Sprites/backgrounds whose DOM paint was skipped for the GL presenter. */
  readonly skippedDomSprites?: number;
  /** Skipped DOM paints restored (failure, wipe/quake, or undrawn name). */
  readonly restoredDomSprites?: number;
  /** True while the last present failed and DOM owns the stage. */
  readonly failed?: boolean;
  /** Hybrid barrier `(order, layer)` of the last presented scene, when present. */
  readonly hybridBarrier?: readonly [number, number];
  /** GL-eligible sprites that fell back to DOM at/above the hybrid barrier. */
  readonly hybridDomFallbackSprites?: number;
  /** True while a live GPU wipe session is compositing on canvas. */
  readonly wipeActive?: boolean;
  /** Live GPU wipes started on this state. */
  readonly wipeCount?: number;
  /** Wipe-presenter counters, once the presenter was created. */
  readonly wipe?: SiglusWipePresenterStats;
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

// --- Continuous-frame predicate (dirty-driven loop) ---------------------------
//
// Pure checks mirroring the frame-clock evaluator's channel lifetimes:
// a channel needs continuous frames while evaluating it at a later
// `now` can still produce a different frame. Finished one-shot
// intEvents (native 0x5d3d40 mode-0 gate at 0x5d3d70), expired tuples,
// and frozen saved clocks (frame-clock re-anchors `savedElapsed` onto
// every `now`, yielding the identical snapshot until a mutation
// clears it) do not. Weather, looping pattern cycles, looping GANs,
// infinite WAAPI iterations, and looping intEvents never finish on
// their own; they stop only when the scene is replaced or disposed.

/**
 * Elapsed ms for a clocked channel, or undefined when the channel's
 * clock is frozen (`savedElapsed` staged snapshot) or unanchored — in
 * both cases the frame-clock snapshot is identical at every `now`
 * until a state mutation re-anchors it and presents again.
 */
function liveElapsed(started: unknown, savedElapsed: unknown, now: number): number | undefined {
  if (savedElapsed !== undefined) return undefined;
  if (typeof started !== 'number' || !Number.isFinite(started) || !Number.isFinite(now)) {
    return undefined;
  }
  return Math.max(0, now - started);
}

/** True while an intEvent can still change its evaluated current (native 0x5d3d40). */
export function siglusIntEventNeedsContinuousFrames(event: ObjectIntEvent, now: number): boolean {
  if (!event || typeof event !== 'object') return false;
  const elapsed = liveElapsed(event.started, event.savedElapsed, now);
  if (elapsed === undefined) return false;
  const t = Math.trunc(elapsed) - (event.delay | 0);
  if (event.mode === 0) {
    // Finished one-shots evaluate to undefined (base current): settled.
    if (t >= event.duration) return false;
    if (t <= 0) return true;
  } else {
    if (t <= 0) return true;
    // Looping/turn modes sweep forever with a positive duration; a
    // zero duration sits on the target forever after the delay.
    if (!(event.duration > 0)) return false;
  }
  // Easings other than 0/1/2 evaluate to undefined (base) past t=0.
  return event.easing === 0 || event.easing === 1 || event.easing === 2;
}

/** Structural shape of a WAAPI axis/offset event clock. */
export interface SiglusWaapiClockEvent {
  readonly started?: number;
  readonly savedElapsed?: number;
  readonly time?: KeyframeAnimationOptions;
}

/** True while a WAAPI-carried axis/offset event is pending or running. */
export function siglusWaapiEventNeedsContinuousFrames(
  event: SiglusWaapiClockEvent | undefined,
  now: number,
): boolean {
  if (!event || typeof event !== 'object') return false;
  const elapsed = liveElapsed(event.started, event.savedElapsed, now);
  if (elapsed === undefined) return false;
  const time = event.time ?? {};
  const local = elapsed - Number(time.delay ?? 0);
  if (local < 0) return true;
  const duration = Number(time.duration ?? 0);
  if (!(duration > 0)) return false;
  const iterations = time.iterations === undefined ? 1 : Number(time.iterations);
  if (!Number.isFinite(iterations)) return true;
  return local < duration * Math.max(0, iterations);
}

/** True while a [target, duration, delay, easing, start] tuple is inside its window. */
function tupleNeedsContinuousFrames(
  elapsed: number | undefined,
  duration: number,
  delay: number,
): boolean {
  return elapsed !== undefined && elapsed < duration + delay;
}

/**
 * True while any animation channel of `object` (or a descendant) can
 * still change its evaluated frame at a later `now`: live intEvents,
 * WAAPI position/scale/offset events, horizontal motion, movement and
 * opacity tuples, pattern cycle, weather, and GAN playback.
 */
export function siglusObjectNeedsContinuousFrames(
  object: DrawObject,
  now: number,
  ganSequences?: ReadonlyMap<string, readonly GanFrame[]>,
): boolean {
  if (!object || typeof object !== 'object') return false;
  for (const event of object.intEvents?.values() ?? []) {
    if (siglusIntEventNeedsContinuousFrames(event, now)) return true;
  }
  if (siglusWaapiEventNeedsContinuousFrames(object.positionEvents?.x, now)) return true;
  if (siglusWaapiEventNeedsContinuousFrames(object.positionEvents?.y, now)) return true;
  if (siglusWaapiEventNeedsContinuousFrames(object.scaleEvents?.x, now)) return true;
  if (siglusWaapiEventNeedsContinuousFrames(object.scaleEvents?.y, now)) return true;
  for (const map of [object.offsetEvents?.x, object.offsetEvents?.y]) {
    for (const event of map?.values() ?? []) {
      if (siglusWaapiEventNeedsContinuousFrames(event, now)) return true;
    }
  }
  const motion = object.horizontalMotion;
  if (
    motion &&
    tupleNeedsContinuousFrames(
      liveElapsed(motion.started, motion.savedElapsed, now),
      motion.duration,
      motion.delay,
    )
  )
    return true;
  if (object.movement && object.movementElapsed === undefined) {
    // Frame-clock prefers a frozen movementElapsed (identical snapshot
    // at every now); only a started-anchored tuple progresses.
    const elapsed =
      object.movementStarted === undefined ? undefined : Math.max(0, now - object.movementStarted);
    if (
      object.movement[1] >= 0 &&
      tupleNeedsContinuousFrames(elapsed, object.movement[1], object.movement[2])
    )
      return true;
  }
  if (
    object.opacity &&
    object.opacityElapsed === undefined &&
    object.opacityStarted !== undefined
  ) {
    const elapsed = Math.max(0, now - object.opacityStarted);
    if (tupleNeedsContinuousFrames(elapsed, object.opacity[1], object.opacity[2])) return true;
  }
  const cycle = object.patternCycle;
  if (
    cycle &&
    cycle.savedElapsed === undefined &&
    Number.isFinite(cycle.started) &&
    cycle.count > 0 &&
    cycle.duration > 0
  )
    return true;
  if (object.weather && object.weather.mode !== 0) return true;
  const gan = object.gan;
  if (gan?.file) {
    // Looping GANs wrap modulo their total forever (0x6924a7). With a
    // loaded frame table (same key the frame clock resolves) a finite
    // GAN settles once its clock passes the sequence total and a
    // nonpositive total sits on frame 0 forever (0x692440 jle); without
    // a table an anchored finite clock is conservatively continuous.
    const frames =
      ganSequences && gan.sequence !== undefined
        ? ganSequences.get(siglusGanSequenceKey(gan.file, gan.sequence))
        : undefined;
    if (frames?.length) {
      if (gan.loop) return true;
      const total = frames.reduce((sum, frame) => sum + (frame.duration | 0), 0) | 0;
      if (total > 0 && objectGanElapsed(gan, now) < total) return true;
    } else {
      if (gan.loop) return true;
      if (gan.started !== undefined && Number.isFinite(gan.started)) return true;
    }
  }
  for (const child of object.children?.values() ?? []) {
    if (siglusObjectNeedsContinuousFrames(child, now, ganSequences)) return true;
  }
  return false;
}

/**
 * True while an evaluated snapshot can still change: a live intEvent
 * current on any quad, weather, a looping pattern cycle, GAN playback
 * (looping, or finite with elapsed < duration when frame tables were
 * known), or an active quake (scene-level or per-quad).
 */
export function siglusRenderSceneNeedsContinuousFrames(
  scene: SiglusRenderScene | null | undefined,
): boolean {
  if (!scene || !Array.isArray(scene.quads)) return false;
  if (scene.quake?.active) return true;
  const quadActive = (quad: SiglusRenderQuad): boolean => {
    if (quad.events && Object.keys(quad.events).length > 0) return true;
    if (quad.weather && quad.weather.mode !== 0) return true;
    if (quad.patternCycle && quad.patternCycle.count > 0 && quad.patternCycle.duration > 0) {
      return true;
    }
    if (quad.gan) {
      if (quad.gan.loop) return true;
      if (quad.gan.duration > 0 && quad.gan.elapsed < quad.gan.duration) return true;
    }
    if (quad.quake?.active) return true;
    for (const child of quad.children ?? []) {
      if (quadActive(child)) return true;
    }
    return false;
  };
  return scene.quads.some(quadActive);
}

/**
 * True while a wipe can still change the presented frame. Accepts a
 * DOM `Animation` (`playState`), an evaluated wipe state
 * (`{finished, elapsed, duration}`), or a wipe clock spec
 * (`{started, duration, startTime?, speedMode?}`, evaluated with the
 * native progress leaf via `siglusWipeStateAt`). Any other present
 * wipe object is treated as active, matching the DOM-visibility rule
 * that a non-undefined wipe owns the transition.
 */
export function siglusWipeNeedsContinuousFrames(wipe: unknown, now: number): boolean {
  if (!wipe || typeof wipe !== 'object') return false;
  const candidate = wipe as {
    playState?: unknown;
    finished?: unknown;
    duration?: unknown;
    elapsed?: unknown;
    started?: unknown;
    startTime?: unknown;
    speedMode?: unknown;
  };
  if (typeof candidate.playState === 'string') return candidate.playState === 'running';
  if (
    typeof candidate.finished === 'boolean' &&
    typeof candidate.duration === 'number' &&
    typeof candidate.elapsed === 'number'
  ) {
    return !candidate.finished;
  }
  if (typeof candidate.started === 'number' && typeof candidate.duration === 'number') {
    try {
      return !siglusWipeStateAt(
        {
          started: candidate.started,
          duration: candidate.duration,
          ...(typeof candidate.startTime === 'number' ? {startTime: candidate.startTime} : {}),
          ...(typeof candidate.speedMode === 'number' ? {speedMode: candidate.speedMode} : {}),
        },
        now,
      ).finished;
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * True while any quake can still change the presented frame. Accepts
 * frame-clock quake specs (evaluated at `now`, finite totals expire)
 * or a DOM quake-entry map (entries are removed on finish, so map
 * membership means live unless an animation reports a finished
 * playState). A bare `{size}` shape cannot be inspected and is
 * conservatively live while non-empty.
 */
export function siglusQuakesNeedContinuousFrames(
  quakes: SiglusContinuousFrameContext['quakes'],
  now: number,
): boolean {
  if (!quakes) return false;
  if (Array.isArray(quakes)) {
    if (quakes.length === 0) return false;
    try {
      return evaluateSiglusQuakeFrame(quakes, now).active;
    } catch {
      return true;
    }
  }
  const maybeMap = quakes as {values?: unknown; size?: unknown};
  if (typeof maybeMap.values === 'function') {
    for (const entry of (quakes as ReadonlyMap<string, unknown>).values()) {
      if (!entry || typeof entry !== 'object') return true;
      const candidate = entry as {
        playState?: unknown;
        animation?: {playState?: unknown} | null;
      };
      if (typeof candidate.playState === 'string') {
        if (candidate.playState === 'running') return true;
        continue;
      }
      if (candidate.animation && typeof candidate.animation === 'object') {
        if (typeof candidate.animation.playState === 'string') {
          if (candidate.animation.playState === 'running') return true;
          continue;
        }
      }
      // No inspectable finished state: map membership itself means the
      // quake is still registered (entries delete themselves on finish).
      return true;
    }
    return false;
  }
  return typeof maybeMap.size === 'number' && maybeMap.size > 0;
}

/**
 * Resolved live-quake inputs for one present at `now`: the valid
 * frame-clock specs carried by the host's quake entries (or a bare
 * spec array), whether any entry has no GPU parameters (legacy
 * stub/custom entry, paused entry, or unsupported spec mode — the
 * presenter must then fall back to the DOM surface), and the quake
 * evaluated from the valid specs at `now` (calc 0x60a3a0 via
 * `evaluateSiglusQuakeFrame`).
 */
export interface SiglusWebGlLiveQuakes {
  /** Valid normalized specs, in entry order (stacking order). */
  readonly specs: readonly SiglusFrameQuakeSpec[];
  /** True when any quake entry/spec cannot be evaluated on GPU. */
  readonly hasUnsupportedQuake: boolean;
  /** True when the host carries any quake entry/spec at all. */
  readonly hasQuake: boolean;
  /** Evaluated quake of the valid specs at `now` (identity when none/unsupported-only). */
  readonly quake: {
    readonly dx: number;
    readonly dy: number;
    readonly zoomPermille: number;
    readonly active: boolean;
  };
  /** Zoom centre offset of the first live zoom spec, game pixels. */
  readonly zoomCenterOffset: readonly [number, number];
}

const IDENTITY_LIVE_QUAKE: SiglusWebGlLiveQuakes['quake'] = Object.freeze({
  dx: 0,
  dy: 0,
  zoomPermille: 1000,
  active: false,
});

/** Clone/validate one spec candidate; undefined when it cannot be GPU-evaluated. */
function normalizeWebGlQuakeSpec(candidate: unknown): SiglusFrameQuakeSpec | undefined {
  if (!candidate || typeof candidate !== 'object') return undefined;
  const spec = candidate as Partial<SiglusFrameQuakeSpec>;
  if (typeof spec.started !== 'number' || !Number.isFinite(spec.started)) return undefined;
  if (spec.savedElapsed !== undefined && !Number.isFinite(spec.savedElapsed)) return undefined;
  const finiteOrZero = (value: unknown): number | undefined =>
    value === undefined ? 0 : typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  const period = finiteOrZero(spec.period);
  const cycles = finiteOrZero(spec.cycles);
  const decayCycles = finiteOrZero(spec.decayCycles);
  const power = finiteOrZero(spec.power);
  if (period === undefined || cycles === undefined || decayCycles === undefined || power === undefined)
    return undefined;
  for (const value of [spec.centerX, spec.centerY, spec.endDuration, spec.endStarted, spec.endBaseElapsed]) {
    if (value !== undefined && !Number.isFinite(value)) return undefined;
  }
  if (
    spec.direction !== undefined &&
    (!Array.isArray(spec.direction) ||
      spec.direction.length !== 2 ||
      spec.direction.some((value) => !Number.isFinite(value)))
  )
    return undefined;
  if (spec.type === 'steps') {
    if (!Array.isArray(spec.steps)) return undefined;
    const steps: readonly (readonly [number, number, number])[] = [];
    for (const step of spec.steps) {
      if (
        !Array.isArray(step) ||
        step.length !== 3 ||
        step.some((value) => !Number.isFinite(value))
      )
        return undefined;
      (steps as [number, number, number][]).push([step[0]!, step[1]!, step[2]!]);
    }
    return {
      started: spec.started,
      ...(spec.savedElapsed !== undefined ? {savedElapsed: spec.savedElapsed} : {}),
      type: 'steps',
      period,
      cycles,
      decayCycles,
      power,
      steps,
    };
  }
  if (spec.type !== 0 && spec.type !== 1 && spec.type !== 2) return undefined;
  if (spec.type !== 2 && period === undefined) return undefined;
  return {
    started: spec.started,
    ...(spec.savedElapsed !== undefined ? {savedElapsed: spec.savedElapsed} : {}),
    type: spec.type,
    ...(spec.centered !== undefined ? {centered: Boolean(spec.centered)} : {}),
    period,
    cycles,
    decayCycles,
    power,
    ...(spec.direction !== undefined
      ? {direction: [spec.direction[0]!, spec.direction[1]!] as const}
      : {}),
    ...(spec.centerX !== undefined ? {centerX: spec.centerX} : {}),
    ...(spec.centerY !== undefined ? {centerY: spec.centerY} : {}),
    ...(spec.endDuration !== undefined ? {endDuration: spec.endDuration} : {}),
    ...(spec.endStarted !== undefined ? {endStarted: spec.endStarted} : {}),
    ...(spec.endBaseElapsed !== undefined ? {endBaseElapsed: spec.endBaseElapsed} : {}),
  };
}

type QuakeEntryResolution =
  | {readonly kind: 'spec'; readonly spec: SiglusFrameQuakeSpec}
  | {readonly kind: 'settled'}
  | {readonly kind: 'unsupported'};

/**
 * Resolve one quake-map entry (or bare spec-array item) to a GPU
 * spec. Entries started by display-quake.ts carry `frameSpec`;
 * a direct spec shape on the entry itself is also accepted. A
 * finished/idle animation entry is settled (its entry normally
 * deletes itself on finish; a lingering finished entry must not
 * resurrect a quake). Paused entries freeze on the DOM transform,
 * so the frame clock cannot mirror them: unsupported. Everything
 * else without spec parameters (stubs, custom displacement
 * closures) is unsupported.
 */
function resolveWebGlQuakeEntry(entry: unknown): QuakeEntryResolution {
  if (!entry || typeof entry !== 'object') return {kind: 'unsupported'};
  const candidate = entry as {
    playState?: unknown;
    animation?: {playState?: unknown} | null;
    frameSpec?: unknown;
    spec?: unknown;
  };
  const playState =
    typeof candidate.animation?.playState === 'string'
      ? candidate.animation.playState
      : typeof candidate.playState === 'string'
        ? candidate.playState
        : undefined;
  if (playState === 'finished' || playState === 'idle') return {kind: 'settled'};
  if (playState === 'paused') return {kind: 'unsupported'};
  const rawSpec = candidate.frameSpec ?? candidate.spec ?? entry;
  const spec = normalizeWebGlQuakeSpec(rawSpec);
  return spec ? {kind: 'spec', spec} : {kind: 'unsupported'};
}

/** Zoom centre of the first zoom spec still live at `now` (frame-clock `zoomSeen` order). */
function liveQuakeZoomCenterOffset(
  specs: readonly SiglusFrameQuakeSpec[],
  now: number,
): readonly [number, number] {
  for (const spec of specs) {
    if (spec.type !== 2) continue;
    const endDuration = spec.endDuration ?? 0;
    if (endDuration > 0 && spec.endStarted !== undefined) {
      const endElapsed = Math.max(0, Math.trunc(now - spec.endStarted));
      if (endElapsed >= endDuration) continue;
    }
    return [spec.centerX ?? 0, spec.centerY ?? 0];
  }
  return [0, 0];
}

/**
 * Resolve the host state's live quakes at `now` (see
 * {@link SiglusWebGlLiveQuakes}). Accepts a spec array, a quake-entry
 * map (display-quake entries, legacy stubs, or a bare `{size}` shape
 * that cannot be inspected and is unsupported while non-empty), or
 * no quakes at all. Never throws for malformed entries: they resolve
 * as unsupported so the presenter falls back to DOM.
 */
export function siglusResolveWebGlLiveQuakes(
  state: {readonly quakes?: SiglusDisplayWebGlState['quakes']} | null | undefined,
  now: number,
): SiglusWebGlLiveQuakes {
  const specs: SiglusFrameQuakeSpec[] = [];
  let unsupported = false;
  let hasQuake = false;
  const quakes = state?.quakes;
  if (Array.isArray(quakes)) {
    hasQuake = quakes.length > 0;
    for (const entry of quakes) {
      const resolved = resolveWebGlQuakeEntry(entry);
      if (resolved.kind === 'spec') specs.push(resolved.spec);
      else if (resolved.kind === 'unsupported') unsupported = true;
    }
  } else if (quakes && typeof quakes === 'object') {
    const maybeMap = quakes as {values?: unknown; size?: unknown};
    if (typeof maybeMap.values === 'function') {
      for (const entry of (quakes as ReadonlyMap<string, unknown>).values()) {
        hasQuake = true;
        const resolved = resolveWebGlQuakeEntry(entry);
        if (resolved.kind === 'spec') specs.push(resolved.spec);
        else if (resolved.kind === 'unsupported') unsupported = true;
      }
      if (typeof maybeMap.size === 'number') hasQuake = maybeMap.size > 0;
    } else if (typeof maybeMap.size === 'number' && maybeMap.size > 0) {
      hasQuake = true;
      unsupported = true;
    }
  }
  let quake = IDENTITY_LIVE_QUAKE;
  if (specs.length && Number.isFinite(now)) {
    try {
      quake = evaluateSiglusQuakeFrame(specs, now);
    } catch {
      unsupported = true;
      quake = IDENTITY_LIVE_QUAKE;
    }
  }
  return Object.freeze({
    specs: Object.freeze(specs),
    hasUnsupportedQuake: unsupported,
    hasQuake,
    quake,
    zoomCenterOffset: Object.freeze(liveQuakeZoomCenterOffset(specs, now)),
  });
}

/**
 * UV-space quake uniforms for the wipe composite
 * (`siglusWipeQuakeUvUniforms`): the evaluated live quake at `now`
 * converted for a stage of `size` (default the state's stage size).
 * Identity when no GPU quake is live or any entry is unsupported —
 * the DOM fallback owns the transform in that case.
 */
export function siglusWebGlLiveQuakeUniforms(
  state: SiglusDisplayWebGlState,
  now: number,
  size: {readonly width: number; readonly height: number} = {
    width: state.width,
    height: state.height,
  },
): SiglusWipeQuakeUniforms {
  const live = siglusResolveWebGlLiveQuakes(state, now);
  if (live.hasUnsupportedQuake || !live.specs.length) return SIGLUS_WIPE_IDENTITY_QUAKE;
  return siglusWipeQuakeUvUniforms(live.quake, size, live.zoomCenterOffset);
}

function contextNeedsContinuousFrames(context: SiglusContinuousFrameContext, now: number): boolean {
  if (siglusWipeNeedsContinuousFrames(context.wipe, now)) return true;
  if (siglusQuakesNeedContinuousFrames(context.quakes, now)) return true;
  for (const slot of context.stageEffects?.values() ?? []) {
    for (const event of slot.events?.values() ?? []) {
      if (siglusIntEventNeedsContinuousFrames(event, now)) return true;
    }
  }
  for (const event of context.effectEvents ?? []) {
    if (siglusIntEventNeedsContinuousFrames(event, now)) return true;
  }
  for (const source of context.masks?.values() ?? []) {
    if (
      (source.xEvent && siglusIntEventNeedsContinuousFrames(source.xEvent, now)) ||
      (source.yEvent && siglusIntEventNeedsContinuousFrames(source.yEvent, now))
    )
      return true;
  }
  return false;
}

/** `scene` argument accepted by {@link siglusSceneNeedsContinuousFrames}. */
export type SiglusContinuousFrameScene =
  SiglusRenderScene | SiglusContinuousFrameContext | null | undefined;

/**
 * Pure predicate: does the scene (live `objects` and/or its evaluated
 * `scene` snapshot at `now`) still have a channel that can change the
 * next presented frame — active intEvents, horizontal motion,
 * movement/opacity tuples, WAAPI axis/offset events, weather, pattern
 * cycles, GAN animations, GPU wipes, GPU quakes, stage-effect or mask
 * intEvents? When false, the current present is the settled final
 * frame and scheduling further `requestAnimationFrame` ticks would
 * only redraw an identical stage. `scene` may be an evaluated
 * `SiglusRenderScene`, a live context carrying
 * wipe/quakes/stageEffects/masks, or undefined; `context` merges the
 * same live inputs when the evaluated snapshot is passed as `scene`.
 */
export function siglusSceneNeedsContinuousFrames(
  objects: Iterable<DrawObject> | ReadonlyMap<number, DrawObject> | DrawObject | null | undefined,
  scene: SiglusContinuousFrameScene,
  now: number,
  context?: SiglusContinuousFrameContext,
): boolean {
  const at = Number(now);
  if (context && contextNeedsContinuousFrames(context, at)) return true;
  const sceneIsSnapshot =
    !!scene && typeof scene === 'object' && Array.isArray((scene as SiglusRenderScene).quads);
  if (
    !sceneIsSnapshot &&
    scene &&
    contextNeedsContinuousFrames(scene as SiglusContinuousFrameContext, at)
  )
    return true;
  if (sceneIsSnapshot && siglusRenderSceneNeedsContinuousFrames(scene as SiglusRenderScene)) {
    return true;
  }
  if (!Number.isFinite(at) || !objects) return false;
  const candidate = objects as {
    values?: unknown;
    get?: unknown;
    [Symbol.iterator]?: unknown;
  };
  let list: Iterable<DrawObject>;
  if (
    typeof candidate.values === 'function' &&
    typeof candidate.get === 'function' &&
    typeof candidate[Symbol.iterator] === 'function'
  ) {
    // Object map keyed by slot (frame-clock input shape): iterating a
    // Map yields entries, so take the values instead.
    list = (objects as ReadonlyMap<number, DrawObject>).values();
  } else if (typeof candidate[Symbol.iterator] === 'function') {
    list = objects as Iterable<DrawObject>;
  } else {
    list = [objects as DrawObject];
  }
  for (const object of list) {
    // Mirror the scene evaluator: invisible roots (and their subtrees)
    // never reach the presented quads.
    if (!object || object.visible === false) continue;
    if (siglusObjectNeedsContinuousFrames(object, at, context?.ganSequences)) return true;
  }
  return false;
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
    const presenter: SiglusWebGlPresenter = {
      canvas,
      gl,
      compositor,
      textureCache,
      dispose(): void {
        try {
          presenter.wipePresenter?.dispose();
        } catch {
          // Wipe disposal is best-effort; compositor teardown continues.
        }
        compositor.dispose();
        textureCache?.dispose();
      },
    };
    return presenter;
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
  state.webglDirtyEpoch ??= 0;
  state.webglContinuousFrames ??= 0;
  state.webglIdleFramesSkipped ??= 0;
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
  // Context-loss safety net: DOM paints skipped for GL are restored
  // (painted into their lightweight placeholders) the moment the GL
  // context is lost, instead of waiting for a present to fail against
  // the dead context. The texture cache/compositor register their own
  // restore listeners on the same canvas; a later successful present
  // (mutation or explicit) clears the failed flag and resumes DOM
  // skipping for newly built pages.
  const onContextLost = (): void => {
    if (state.webglDisposed) return;
    // A live GPU wipe can never finish against a lost context: settle
    // it (resolving its promise) without GL calls; the wipe
    // presenter's own context listener drops its GPU records.
    settleSiglusWebGlWipe(state, 'lost', false);
    state.webglPresented = false;
    state.webglFailed = true;
    state.webglPresentFailures = (state.webglPresentFailures ?? 0) + 1;
    state.compositorFallbackReason = 'webgl2 context lost; falling back to dom';
    siglusStopWebGlFrameLoop(state);
    syncWebGlDomVisibility(state, new Set());
  };
  state.webglContextLostHandler = onContextLost;
  try {
    canvas.addEventListener?.('webglcontextlost', onContextLost as EventListener);
  } catch {
    // A canvas without listener support still recovers via the
    // present-failure path in siglusPresentWebGlScene.
  }
  return 'webgl2';
}

function rawNowOf(state: SiglusDisplayWebGlState): number {
  if (state.webglNow) return state.webglNow();
  const scope = globalThis as {performance?: {now(): number}};
  return scope.performance?.now?.() ?? Date.now();
}

/**
 * Presenter clock with the scene-pause freeze applied: raw readings
 * minus the accumulated paused span, pinned at the pause instant
 * while paused. With no pause recorded this is exactly the raw
 * clock, so unpaused behaviour is unchanged.
 */
export function siglusWebGlAdjustedNow(state: SiglusDisplayWebGlState, raw?: number): number {
  const value = raw ?? rawNowOf(state);
  const offset = state.webglPauseOffset ?? 0;
  return state.webglPausedAt === undefined ? value - offset : state.webglPausedAt - offset;
}

/**
 * Freeze/unfreeze the presenter clock (called by
 * `SiglusDisplay.setScenePaused` alongside the WAAPI pause). The
 * pause instant and span are recorded in the raw clock domain;
 * repeated pauses keep the original instant. Both directions are
 * idempotent and never throw.
 */
export function siglusSetWebGlScenePaused(state: SiglusDisplayWebGlState, paused: boolean): void {
  if (!state || typeof state !== 'object') return;
  try {
    if (paused) {
      state.webglPausedAt ??= rawNowOf(state);
    } else if (state.webglPausedAt !== undefined) {
      const span = rawNowOf(state) - state.webglPausedAt;
      if (Number.isFinite(span) && span > 0) {
        state.webglPauseOffset = (state.webglPauseOffset ?? 0) + span;
      }
      state.webglPausedAt = undefined;
    }
  } catch {
    // A failing clock source must not break the scene pause itself.
  }
}

function nowOf(state: SiglusDisplayWebGlState): number {
  return siglusWebGlAdjustedNow(state);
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
  if (state.webglContextLostHandler) {
    try {
      state.webglCanvas?.removeEventListener?.(
        'webglcontextlost',
        state.webglContextLostHandler as EventListener,
      );
    } catch {
      // Listener removal is best-effort; the disposed flag above
      // already neutralizes a handler that could not be removed.
    }
    state.webglContextLostHandler = null;
  }
  siglusStopWebGlFrameLoop(state);
  // Resolve any in-flight GPU wipe promise instead of leaving the
  // awaiting show()/setBackground() suspended on a dead presenter.
  settleSiglusWebGlWipe(state, 'disposed', false);
  state.webglPresented = false;
  state.webglHybridBarrier = undefined;
  state.webglHybridFallbackCount = 0;
  state.webglScreenEffect = undefined;
  state.webglRangedEffects = undefined;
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
  const visit = (object: DrawObject, underTransformedParent: boolean): void => {
    const transformed = underTransformedParent || siglusObjectIsTransformedParent(object);
    if (object.name && !object.text && !object.movie) {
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
  return {byName, entries};
}

function textureKey(name: string, pattern: number, graphic: Graphic): string {
  return `graphic:${name.length}:${name}:${pattern}:${graphic.width}x${graphic.height}`;
}

function graphicUploadSource(graphic: Graphic): {
  width: number;
  height: number;
  data: Uint8ClampedArray;
} | (TexImageSource & {width: number; height: number}) {
  return graphic.pixels
    ? {width: graphic.width, height: graphic.height, data: graphic.pixels}
    : (graphic.image as unknown as TexImageSource & {width: number; height: number});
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
function uploadMaskGraphic(
  presenter: SiglusWebGlPresenter,
  loweredName: string,
  graphic: Graphic,
): SiglusComposerMaskRef | undefined {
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

function backgroundQuad(
  state: SiglusDisplayWebGlState,
  graphic: Graphic,
  quake: SiglusWebGlLiveQuakes['quake'] = IDENTITY_LIVE_QUAKE,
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
 * Graphics whose DOM paint was skipped in favour of the GL presenter,
 * keyed by their lightweight placeholder elements (a sized div
 * carrying the `data-siglus-webgl-sprite` / `-background` marker the
 * visibility sync toggles). The graphic reference lets the sync paint
 * the placeholder's canvas on demand whenever GL is not the visible
 * surface for it — failed present, context loss, disposal, an active
 * DOM wipe/quake, or a sprite name GL ended up not drawing — so a
 * skipped paint can never become a lost visual.
 */
const skippedDomGraphics = new WeakMap<HTMLElement, Graphic>();

/** Record that `element`'s sprite/background paint was skipped for GL. */
export function siglusRegisterWebGlSkippedGraphic(element: HTMLElement, graphic: Graphic): void {
  if (element && graphic) skippedDomGraphics.set(element, graphic);
}

/** True while `element` is a skipped placeholder not yet painted. */
export function siglusHasWebGlSkippedGraphic(element: HTMLElement): boolean {
  return !!element && skippedDomGraphics.has(element);
}

function paintSkippedGraphic(element: HTMLElement, graphic: Graphic): boolean {
  if (!skippedDomGraphics.has(element)) return false;
  // A placeholder in a detached (still-building or discarded) page
  // keeps its registration until it is actually presented.
  if ((element as {isConnected?: unknown}).isConnected === false) return false;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = graphic.width;
    canvas.height = graphic.height;
    canvas.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none';
    if (graphic.width > 0 && graphic.height > 0) {
      const context = canvas.getContext('2d');
      if (context) {
        if (graphic.image) {
          context.drawImage(graphic.image as CanvasImageSource, 0, 0);
        } else if (graphic.pixels) {
          const imageData = context.createImageData(graphic.width, graphic.height);
          imageData.data.set(graphic.pixels);
          context.putImageData(imageData, 0, 0);
        }
      }
    }
    element.append(canvas);
  } catch {
    return false;
  }
  skippedDomGraphics.delete(element);
  if (element.dataset) element.dataset.siglusWebglRestored = '1';
  return true;
}

/**
 * Paint every skipped placeholder currently in the DOM (sprites and
 * the background) and return how many were restored. Used by the
 * failed-present / context-loss fallback; the visibility sync below
 * applies the same restore lazily per element.
 */
export function siglusRestoreSkippedWebGlDom(state: SiglusDisplayWebGlState): number {
  let restored = 0;
  for (const element of markedElements(state, '[data-siglus-webgl-sprite]')) {
    const graphic = skippedDomGraphics.get(element);
    if (graphic && paintSkippedGraphic(element, graphic)) restored++;
  }
  for (const element of markedElements(state, '[data-siglus-webgl-background]')) {
    const graphic = skippedDomGraphics.get(element);
    if (graphic && paintSkippedGraphic(element, graphic)) restored++;
  }
  if (restored > 0) {
    state.webglDomRestoredCount = (state.webglDomRestoredCount ?? 0) + restored;
  }
  return restored;
}

/**
 * Hide DOM sprite canvases the GPU drew (and the background canvas
 * when the background quad drew). While a DOM wipe or an unsupported
 * quake owns the DOM animation, or after a failed present / disposal,
 * everything DOM-owned is shown again and the GL canvas itself is
 * hidden so a stale or un-shaken GL frame never ghosts behind DOM
 * transitions. A live GPU quake (entries carrying frame-clock specs,
 * resolved at the presenter clock) does NOT hide the canvas: the
 * shader corners carry the shake, and the DOM animation is
 * retargeted to the DOM overlays by display-quake.ts. Skipped
 * placeholder paints are restored whenever their element would be
 * shown (never leave a visible-but-blank placeholder behind).
 */
export function syncWebGlDomVisibility(
  state: SiglusDisplayWebGlState,
  drawnNames: ReadonlySet<string>,
  liveQuakes?: SiglusWebGlLiveQuakes,
): void {
  let quakeUnsupported = false;
  if (liveQuakes) {
    quakeUnsupported = liveQuakes.hasUnsupportedQuake;
  } else {
    try {
      quakeUnsupported = siglusResolveWebGlLiveQuakes(state, nowOf(state)).hasUnsupportedQuake;
    } catch {
      quakeUnsupported = !!(
        state.quakes &&
        (Array.isArray(state.quakes)
          ? state.quakes.length > 0
          : Number((state.quakes as {size?: unknown}).size ?? 0) > 0)
      );
    }
  }
  const hide =
    state.webglPresented && !state.webglDisposed && state.wipe === undefined && !quakeUnsupported;
  if (state.webglCanvas?.style) {
    state.webglCanvas.style.display = hide ? '' : 'none';
  }
  for (const element of markedElements(state, '[data-siglus-webgl-sprite]')) {
    const name = element.dataset?.siglusWebglSprite;
    const glOwns = hide && !!name && drawnNames.has(name);
    if (!glOwns) {
      const graphic = skippedDomGraphics.get(element);
      if (graphic && paintSkippedGraphic(element, graphic)) {
        state.webglDomRestoredCount = (state.webglDomRestoredCount ?? 0) + 1;
      }
    }
    if (element.style) element.style.display = glOwns ? 'none' : '';
  }
  for (const element of markedElements(state, '[data-siglus-webgl-background]')) {
    const glOwns = hide && drawnNames.has(SIGLUS_WEBGL_BACKGROUND_NAME);
    if (!glOwns) {
      const graphic = skippedDomGraphics.get(element);
      if (graphic && paintSkippedGraphic(element, graphic)) {
        state.webglDomRestoredCount = (state.webglDomRestoredCount ?? 0) + 1;
      }
    }
    if (element.style) element.style.display = glOwns ? 'none' : '';
  }
}

/**
 * Schedule the next continuous-animation tick. Callers must gate this
 * on `siglusSceneNeedsContinuousFrames(...)`: a settled scene presents
 * once and never reaches here, so static stages stop consuming rAF
 * ticks (and redundant GPU presents) until the next mutation present
 * finds a live channel again. A tick superseded by a newer mutation
 * while pending still presents the current objects at the then-current
 * clock — the newer present could not schedule its own tick while this
 * handle was pending — and that present re-evaluates the predicate.
 */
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

// --- Live stage/screen effects (70.* / 38.* / 65.1.*) -----------------------
//
// Native composition: the ranged gate at 0x61fe60..0x61fea0 tests each
// draw record's (order, layer) (+0x120/+0x124) against a front slot's
// begin/end pair (+0x308/+0x30c/+0x310/+0x314) with signed jl/jg and
// inclusive endpoints; in-range records fold through compose leaf
// 0x637ef0 (call at 0x61fead) — screen-blend mono/reverse/bright/dark
// (0x6380b1..), rate-weighted tint via signed idiv (0x6381a6, skipped
// when both rates are zero at the je on 0x638185), saturating adds
// (cmova at 0x63827b), and the x/y position fold. The screen pass
// (caller 0x620040, screen records via 0x61fee0) applies 70.* slots to
// every record, then the EXCALL pass applies 65.1.* front slots only
// while [0xae1a54]+0x868 is set (gate 0x62036b, set by alloc 0x5cb6e9).
// The frame clock implements exactly that fold per quad; this resolver
// feeds it the live slots and hands the composer only the resolved
// ranged entries the frame clock could not range-gate (predicate-only
// effects), so every slot applies exactly once.

const EFFECT_PROP_KEYS = [
  'x',
  'y',
  'z',
  'mono',
  'reverse',
  'bright',
  'dark',
  'colorR',
  'colorG',
  'colorB',
  'colorRate',
  'addR',
  'addG',
  'addB',
] as const satisfies readonly (keyof ScreenEffectState)[];

const FULL_WIPE_RANGE: WipeRange = {
  startOrder: -2147483648,
  startLayer: -2147483648,
  endOrder: 2147483647,
  endLayer: 2147483647,
};

function screenEffectHasContent(value: ScreenEffectState): boolean {
  if (value.events && value.events.size > 0) return true;
  return EFFECT_PROP_KEYS.some((key) => ((value[key] as number | undefined) ?? 0) !== 0);
}

/** Synthesize one frame-clock slot from a resolved aggregate effect. */
function slotFromScreenEffect(
  value: ScreenEffectState,
  range?: WipeRange,
): SiglusStageEffectSlot {
  const props = new Map<number, number>();
  const events = new Map<number, ObjectIntEvent>();
  EFFECT_PROP_KEYS.forEach((key, prop) => {
    const current = value[key] as number | undefined;
    if (typeof current === 'number' && current !== 0) props.set(prop, current);
  });
  if (range) {
    props.set(28, range.startOrder);
    props.set(29, range.endOrder);
    props.set(33, range.startLayer);
    props.set(34, range.endLayer);
  }
  for (const [prop, event] of value.events ?? []) {
    if (prop >= 0 && prop <= 13) events.set(prop + 14, event);
  }
  return {props, events};
}

/** Aggregate effect fields with every live intEvent current folded in at `now`. */
function evaluatedScreenEffect(value: ScreenEffectState, now: number): ScreenEffectState {
  const current: ScreenEffectState = {
    x: value.x ?? 0,
    y: value.y ?? 0,
    z: value.z ?? 0,
    mono: value.mono ?? 0,
    reverse: value.reverse ?? 0,
    bright: value.bright ?? 0,
    dark: value.dark ?? 0,
    colorR: value.colorR ?? 0,
    colorG: value.colorG ?? 0,
    colorB: value.colorB ?? 0,
    colorRate: value.colorRate ?? 0,
    addR: value.addR ?? 0,
    addG: value.addG ?? 0,
    addB: value.addB ?? 0,
    affectAll: value.affectAll,
  };
  for (const [prop, event] of value.events ?? []) {
    const key = EFFECT_PROP_KEYS[prop];
    if (!key) continue;
    const evaluated = evalObjectIntEvent(event, now);
    if (evaluated === undefined) continue;
    // Native temp bytes are the low byte of the int32 current
    // (`movzx byte` at 0x61fd9c in caller 0x61fcf0).
    (current as unknown as Record<string, number>)[key] =
      prop >= 3 ? siglusEffectColorByte(evaluated) : Math.trunc(evaluated);
  }
  return current;
}

function liveMessageOrderLayer(
  state: SiglusDisplayWebGlState,
): readonly [number, number] | undefined {
  if (state.messageOrderLayer) return state.messageOrderLayer;
  const windowIndex = state.messageWindow;
  if (state.webglMessageOrderLayerOf && typeof windowIndex === 'number') {
    try {
      return state.webglMessageOrderLayerOf(windowIndex);
    } catch {
      return undefined;
    }
  }
  const mwndOrder = state.orders?.mwndOrder;
  return typeof mwndOrder === 'number' ? [mwndOrder, 0] : undefined;
}

/** Resolved live-effect inputs for one present at `now`. */
export interface SiglusWebGlLiveStageEffects {
  readonly slots?: ReadonlyMap<string, SiglusStageEffectSlot>;
  /** Predicate-only ranged entries for `compositor.renderScene` (gate 0x61fe60). */
  readonly rangedEffects?: readonly SiglusComposerRangedEffect[];
  /** Every resolved effect intEvent, for the continuous-frame predicate. */
  readonly events: readonly ObjectIntEvent[];
  readonly messageOrderLayer?: readonly [number, number];
}

/**
 * Resolve the live stage/screen effects for a present: the synced slot
 * map when the host carries one (the player syncs its own map by
 * reference in `siglusApplyScreenEffects`), otherwise slots synthesized
 * from the last `setScreenEffect`/`setRangedEffects` aggregates —
 * screen (70.*) as one `70.0` slot, range-carrying ranged effects as
 * `38.<i>` slots, and predicate-only ranged effects as composer entries
 * evaluated at `now`. Each effect applies exactly once: frame-clock
 * slots fold into `quad.effect`/`scene.effect`, composer entries fold
 * afterwards per quad.
 */
export function siglusResolveWebGlLiveStageEffects(
  state: SiglusDisplayWebGlState,
  now: number,
): SiglusWebGlLiveStageEffects {
  const events: ObjectIntEvent[] = [];
  const collect = (value: ScreenEffectState | undefined): void => {
    for (const event of value?.events?.values() ?? []) events.push(event);
  };
  collect(state.webglScreenEffect);
  for (const ranged of state.webglRangedEffects ?? []) collect(ranged.value);
  const messageOrderLayer = liveMessageOrderLayer(state);
  const coords = messageOrderLayer ? {messageOrderLayer} : {};
  if (state.stageEffects) return {slots: state.stageEffects, events, ...coords};
  const slots = new Map<string, SiglusStageEffectSlot>();
  const rangedEffects: SiglusComposerRangedEffect[] = [];
  const screen = state.webglScreenEffect;
  if (screen && screenEffectHasContent(screen))
    slots.set('70.0', slotFromScreenEffect(screen));
  (state.webglRangedEffects ?? []).forEach((ranged, index) => {
    if (!screenEffectHasContent(ranged.value)) return;
    if (ranged.range) {
      slots.set(`38.${index}`, slotFromScreenEffect(ranged.value, ranged.range));
      return;
    }
    const current = evaluatedScreenEffect(ranged.value, now);
    rangedEffects.push({
      range: FULL_WIPE_RANGE,
      bytes: {
        mono: current.mono,
        reverse: current.reverse,
        bright: current.bright,
        dark: current.dark,
        colorR: current.colorR,
        colorG: current.colorG,
        colorB: current.colorB,
        colorRate: current.colorRate,
        addR: current.addR,
        addG: current.addG,
        addB: current.addB,
      },
      includes: (order, layer) => ranged.includes(order, layer),
      offset: [current.x ?? 0, current.y ?? 0],
    });
  });
  return {
    ...(slots.size ? {slots} : {}),
    ...(rangedEffects.length ? {rangedEffects} : {}),
    events,
    ...coords,
  };
}

/**
 * Mark the WebGL2 stage dirty after a screen/ranged effect change and
 * re-present the last presented objects immediately. The present
 * re-evaluates the continuous-frame predicate with the live effect
 * events, so animated effect channels keep rAF ticks scheduled (and a
 * settled effect presents once and stops). No-op without a live,
 * non-failed presenter or without presented objects; never throws.
 */
export function siglusMarkWebGlStageEffectsDirty(state: SiglusDisplayWebGlState): boolean {
  if (!state || typeof state !== 'object') return false;
  if (!state.webglPresenter || state.webglDisposed || state.webglFailed) return false;
  const objects = state.webglObjects;
  if (!objects) return false;
  try {
    return siglusPresentWebGlScene(state, objects);
  } catch {
    return false;
  }
}

/**
 * Mark the WebGL2 stage dirty after a live object-mask change (entry
 * set/cleared, static x/y offset, or x/y intEvent installed — the
 * display-masks setters call this) and re-present the last presented
 * objects immediately. The present re-evaluates the frame clock with
 * the live mask sources (coordinate currents from eval leaf
 * 0x5d3d40) and the continuous-frame predicate, so an animated mask
 * keeps rAF ticks scheduled while its intEvents run and a static
 * offset change presents once and settles. No-op without a live,
 * non-failed presenter or without presented objects; never throws.
 * Plain-object mask receivers without presenter fields simply skip.
 */
export function siglusMarkWebGlMasksDirty(state: SiglusDisplayWebGlState): boolean {
  if (!state || typeof state !== 'object') return false;
  if (!state.webglPresenter || state.webglDisposed || state.webglFailed) return false;
  const objects = state.webglObjects;
  if (!objects) return false;
  try {
    return siglusPresentWebGlScene(state, objects);
  } catch {
    return false;
  }
}

/**
 * Mark the WebGL2 stage dirty after a screen/object quake starts,
 * ends, or is cancelled (the SiglusDisplay quake wrappers call this
 * after the display-quake leaf mutates `quakes`) and re-present the
 * last presented objects immediately. The present resolves the live
 * quake specs at the presenter clock and feeds them to the frame
 * clock, so a GPU-backed quake starts shaking in the shader on this
 * present and the dirty loop keeps ticking at 60 Hz while it runs;
 * an ending/cancelled quake presents its settled identity frame and
 * stops. A quake without GPU parameters presents into the DOM
 * fallback (canvas hidden) the same way. No-op without a live,
 * non-failed presenter or without presented objects; never throws.
 */
export function siglusMarkWebGlQuakesDirty(state: SiglusDisplayWebGlState): boolean {
  if (!state || typeof state !== 'object') return false;
  if (!state.webglPresenter || state.webglDisposed || state.webglFailed) return false;
  const objects = state.webglObjects;
  if (!objects) return false;
  try {
    return siglusPresentWebGlScene(state, objects);
  } catch {
    return false;
  }
}

// --- Live GPU wipes (SiglusWebGl2WipePresenter drive) -----------------------
//
// A live wipe session owns one acquired front/back FBO pair: the
// outgoing stage renders into `back`, the incoming stage into
// `front` (the WebGL analogue of the native page swap at 0x616060,
// entered from the transition runner 0x6b3730). Each rAF tick
// re-captures the incoming page (so animated front objects and
// mid-wipe `refreshObjects` stay live) and composites one
// `presentFrame` at the tick timestamp — wipe progress from
// `siglusWipeStateAt` (startTime seed 0x630f54, duration test
// 0x630f6c, speed dispatch 0x630f8d, finish gate 0x630ff1) and live
// quakes evaluated at that same timestamp. The session promise
// resolves exactly once: natural finish, `finishWipe`, abort,
// disposal, or context loss. Unsupported requests (no presenter,
// DOM wipe stub present, instant/zero duration, unresolvable mask,
// unsupported quake, capture failure) return undefined and leave
// the DOM transition untouched.

/** Request to start one live GPU wipe on a presenter state. */
export interface SiglusWebGlWipeRequest {
  /** Incoming stage objects (the front page). */
  readonly objects: Iterable<DrawObject>;
  /** Incoming background (defaults to the state's current background). */
  readonly background?: {name: string; graphic: Graphic};
  /** Authored total duration in ms (stored at [esi+0x30], 0x6b36e8). */
  readonly duration: number;
  /** Crossfade, fan, procedural, or custom-mask wipe source. */
  readonly source: SiglusWipeSource;
  /** Native speed mode: 0 linear, 1 quadratic-in, 2 quadratic-out. */
  readonly speedMode?: number;
  /** Authored start_time seed in ms (copied at 0x630f54). */
  readonly startTime?: number;
  /** Abort signal settling the wipe onto the incoming page. */
  readonly signal?: AbortSignal;
  /** Explicit start timestamp (defaults to the presenter clock). */
  readonly now?: number;
}

export type SiglusWebGlWipeSettleReason = 'finished' | 'aborted' | 'disposed' | 'lost';

/** One in-flight live GPU wipe owned by a presenter state. */
export interface SiglusLiveWebGlWipe {
  readonly pair: SiglusWipeStagePair;
  readonly source: SiglusWipeSource;
  readonly clock: SiglusWipeClockSpec;
  readonly started: number;
  /** Latest incoming objects (updated by mid-wipe refresh presents). */
  incomingObjects: readonly DrawObject[];
  incomingBackground?: {name: string; graphic: Graphic};
  readonly promise: Promise<void>;
  readonly resolve: () => void;
  /** Names the latest front capture actually drew on GPU. */
  drawnIncoming?: ReadonlySet<string>;
  mode?: 'crossfade' | 'mask';
  progress01?: number;
  abortSignal?: AbortSignal;
  onAbort?: () => void;
}

/**
 * Map a stage wipe spec (`FanWipe | CustomMaskWipe | undefined`, the
 * display-layer shape) to a wipe-presenter source: undefined is the
 * native crossfade (type 0), a spec carrying `values` is the custom
 * mask wipe, anything else is the type-60 fan (softness band via
 * `wipeSoftness`, tables at 0x61c210/0x61c64c). Returns undefined for
 * malformed specs so the caller keeps the DOM transition.
 */
export function siglusWebGlWipeSourceForStageSpec(
  fan: FanWipe | CustomMaskWipe | undefined | null,
): SiglusWipeSource | undefined {
  if (fan === undefined || fan === null) return siglusWipeSourceForNativeType(0);
  try {
    if ('values' in fan) return siglusMaskWipeSource(fan);
    const spec = fan as FanWipe;
    if (!Number.isFinite(spec.softness) || !Number.isFinite(spec.quadrant)) return undefined;
    return siglusWipeSourceForNativeType(60, [spec.softness, spec.quadrant, spec.reverse ? 1 : 0]);
  } catch {
    return undefined;
  }
}

/** True while a live GPU wipe session is compositing on `state`. */
export function siglusWebGlWipeActive(state: SiglusDisplayWebGlState | null | undefined): boolean {
  return !!state?.webglWipe;
}

/**
 * Lazily create and return the presenter's wipe presenter (never
 * throws; undefined when creation fails or the state is disposed).
 * Lazy creation keeps steady-state presents free of the wipe
 * program setup; once created the instance is owned by the
 * presenter and disposed with it.
 */
export function siglusEnsureWipePresenter(
  state: SiglusDisplayWebGlState,
  presenter: SiglusWebGlPresenter,
): SiglusWebGl2WipePresenter | undefined {
  if (state.webglDisposed) return undefined;
  const existing = presenter.wipePresenter;
  if (existing && !existing.isDisposed && !existing.contextLost) return existing;
  if (existing?.isDisposed) return undefined;
  try {
    const canvas = presenter.canvas as {addEventListener?: unknown} | undefined;
    const contextTarget =
      canvas && typeof canvas.addEventListener === 'function'
        ? (canvas as unknown as {
            addEventListener(type: string, listener: (event: Event) => void): void;
            removeEventListener(type: string, listener: (event: Event) => void): void;
          })
        : undefined;
    const created = new SiglusWebGl2WipePresenter(presenter.gl, {
      ...(contextTarget ? {contextTarget} : {}),
    });
    presenter.wipePresenter = created;
    return created;
  } catch {
    return undefined;
  }
}

/** Render one stage page into its wipe FBO; returns the drawn names. */
function captureSiglusWipeStage(
  state: SiglusDisplayWebGlState,
  presenter: SiglusWebGlPresenter,
  wipePresenter: SiglusWebGl2WipePresenter,
  pair: SiglusWipeStagePair,
  slot: 'front' | 'back',
  objects: Iterable<DrawObject>,
  background: {name: string; graphic: Graphic} | undefined,
  now: number,
): Set<string> {
  const surface = slot === 'front' ? pair.front : pair.back;
  wipePresenter.beginStageCapture(pair, slot);
  try {
    const rendered = renderWebGlSceneInternal(
      state,
      presenter,
      [...objects],
      background,
      now,
      surface.framebuffer,
    );
    return rendered.drawn;
  } finally {
    wipePresenter.endStageCapture();
  }
}

/**
 * Composite one wipe frame for `session` at `now`: re-capture the
 * front page when `recaptureFront` (every rAF tick and refresh
 * present), then `presentFrame` evaluates the wipe clock and live
 * quakes at that same timestamp. Finishing settles the session and
 * presents the incoming page directly. Returns true when handled.
 */
function driveSiglusWebGlWipeFrame(
  state: SiglusDisplayWebGlState,
  presenter: SiglusWebGlPresenter,
  session: SiglusLiveWebGlWipe,
  list: readonly DrawObject[],
  backgroundOption: {name: string; graphic: Graphic} | undefined,
  now: number,
  recaptureFront: boolean,
): boolean {
  const wipePresenter = siglusEnsureWipePresenter(state, presenter);
  if (!wipePresenter || wipePresenter.contextLost) {
    throw new Error('Siglus live wipe presenter is unavailable');
  }
  session.incomingObjects = list;
  if (backgroundOption) session.incomingBackground = backgroundOption;
  else if (!session.incomingBackground) session.incomingBackground = state.webglBackground;
  state.webglObjects = list;
  if (session.incomingBackground) state.webglBackground = session.incomingBackground;
  const liveQuakes = siglusResolveWebGlLiveQuakes(state, now);
  if (liveQuakes.hasUnsupportedQuake) {
    // A quake without GPU parameters owns the surface now: settle
    // onto the incoming page and let the DOM quake proceed there.
    settleSiglusWebGlWipe(state, 'aborted', true);
    return true;
  }
  let drawn: ReadonlySet<string>;
  if (recaptureFront) {
    drawn = captureSiglusWipeStage(
      state,
      presenter,
      wipePresenter,
      session.pair,
      'front',
      list,
      session.incomingBackground,
      now,
    );
    session.drawnIncoming = drawn;
  } else {
    drawn = session.drawnIncoming ?? new Set<string>();
  }
  const result = wipePresenter.presentFrame({
    now,
    clock: session.clock,
    source: session.source,
    front: session.pair.front.ref,
    back: session.pair.back.ref,
    width: state.width,
    height: state.height,
    quakes: liveQuakes.specs,
    zoomCenterOffset: liveQuakes.zoomCenterOffset,
  });
  session.mode = result.mode;
  session.progress01 = result.progress01;
  state.webglPresented = true;
  state.webglPresentCount = (state.webglPresentCount ?? 0) + 1;
  state.webglLastNow = now;
  state.webglDirtyEpoch = (state.webglDirtyEpoch ?? 0) + 1;
  state.webglFailed = false;
  state.compositorFallbackReason = undefined;
  syncWebGlDomVisibility(state, drawn, liveQuakes);
  if (result.finished) {
    settleSiglusWebGlWipe(state, 'finished', true);
    return true;
  }
  state.webglContinuousFrames = (state.webglContinuousFrames ?? 0) + 1;
  startWebGlFrameLoop(state);
  return true;
}

/**
 * Settle the active wipe session exactly once: detach the abort
 * listener, release the FBO pair (except after context loss, where
 * the presenter's records are already dropped), resolve the session
 * promise, and optionally present the incoming page directly so the
 * canvas never rests on a mid-wipe composite. Returns false when no
 * session is active.
 */
export function settleSiglusWebGlWipe(
  state: SiglusDisplayWebGlState,
  reason: SiglusWebGlWipeSettleReason,
  presentFinal: boolean,
): boolean {
  const session = state.webglWipe;
  if (!session) return false;
  state.webglWipe = undefined;
  if (session.abortSignal && session.onAbort) {
    try {
      session.abortSignal.removeEventListener('abort', session.onAbort);
    } catch {
      // Listener removal is best-effort; the session is already gone.
    }
  }
  const presenter = state.webglPresenter;
  const wipePresenter = presenter?.wipePresenter;
  if (presenter && wipePresenter && reason !== 'lost' && !wipePresenter.contextLost) {
    try {
      wipePresenter.releaseStagePair(session.pair);
    } catch {
      // A pair raced by disposal/context loss is dropped by the
      // presenter's own invalidation; releasing must not throw here.
    }
  }
  session.resolve();
  if (presentFinal && presenter && !state.webglDisposed) {
    try {
      siglusPresentWebGlScene(
        state,
        session.incomingObjects,
        session.incomingBackground ? {background: session.incomingBackground} : {},
      );
    } catch {
      // The DOM page below is already the incoming page; a failed
      // final present falls back to it through the normal path.
    }
  }
  return true;
}

/**
 * Finish the active GPU wipe instantly (the `finishWipe` skip path):
 * the incoming page is presented at progress 1 and the session
 * promise resolves. Returns false when no GPU wipe is active.
 */
export function siglusFinishWebGlWipe(state: SiglusDisplayWebGlState): boolean {
  if (!state?.webglWipe) return false;
  return settleSiglusWebGlWipe(state, 'finished', true);
}

/**
 * Start a live GPU wipe: capture the outgoing stage (current
 * presented objects/background) into the back FBO and the incoming
 * stage into the front FBO, present the first wipe frame, and drive
 * subsequent frames from the WebGL2 rAF loop. Returns the session
 * promise (resolving on finish/abort/dispose/context loss), or
 * undefined — with no side effects — when WebGL2 is unavailable, a
 * DOM wipe already owns the transition, the source/duration is
 * unsupported, or a capture fails, so callers keep the DOM wipe.
 */
export function siglusStartWebGlWipe(
  state: SiglusDisplayWebGlState,
  request: SiglusWebGlWipeRequest,
): Promise<void> | undefined {
  const presenter = state?.webglPresenter;
  if (!presenter || state.webglDisposed || state.webglFailed) return undefined;
  // A DOM wipe animation (or injected legacy stub) owns the stage.
  if (state.wipe !== undefined) return undefined;
  if (!request || typeof request !== 'object') return undefined;
  const duration = Math.trunc(request.duration);
  const startTime = Math.trunc(request.startTime ?? 0);
  const speedMode = Math.trunc(request.speedMode ?? 0);
  if (!Number.isFinite(duration) || !Number.isFinite(startTime) || !Number.isFinite(speedMode)) {
    return undefined;
  }
  if (duration <= 0 || startTime >= duration) return undefined;
  if (
    !Number.isInteger(state.width) ||
    !Number.isInteger(state.height) ||
    state.width <= 0 ||
    state.height <= 0
  ) {
    return undefined;
  }
  const source = request.source;
  if (!source || typeof source !== 'object') return undefined;
  // Instant transitions need no wipe session; the steady present
  // that follows already shows the incoming page.
  if (source.kind === 'instant') return undefined;
  try {
    const resolved = siglusWipeResolveMask(source, state.width, state.height);
    // A procedural type with no raster is unsupported at the live
    // layer (the presenter alone would crossfade-fallback, but a
    // real transition keeps its DOM wipe instead).
    if (source.kind === 'procedural' && !resolved) return undefined;
  } catch {
    return undefined;
  }
  const now = request.now ?? nowOf(state);
  if (!Number.isFinite(now)) return undefined;
  if (siglusResolveWebGlLiveQuakes(state, now).hasUnsupportedQuake) return undefined;
  const wipePresenter = siglusEnsureWipePresenter(state, presenter);
  if (!wipePresenter || wipePresenter.contextLost) return undefined;
  // A still-running wipe finishes instantly before the next page
  // swap, exactly like finishWipeOf at a DOM replaceLayer entry.
  if (state.webglWipe) siglusFinishWebGlWipe(state);
  const incomingObjects = [...request.objects];
  const incomingBackground = request.background ?? state.webglBackground;
  const outgoingObjects = state.webglObjects ?? [];
  const outgoingBackground = state.webglBackground;
  let pair: SiglusWipeStagePair;
  try {
    pair = wipePresenter.acquireStagePair(state.width, state.height);
  } catch {
    return undefined;
  }
  let resolveSession: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    resolveSession = resolve;
  });
  const session: SiglusLiveWebGlWipe = {
    pair,
    source,
    clock: {started: now, duration, speedMode, startTime},
    started: now,
    incomingObjects,
    ...(incomingBackground ? {incomingBackground} : {}),
    promise,
    resolve: resolveSession,
  };
  try {
    captureSiglusWipeStage(
      state,
      presenter,
      wipePresenter,
      pair,
      'back',
      outgoingObjects,
      outgoingBackground,
      now,
    );
    session.drawnIncoming = captureSiglusWipeStage(
      state,
      presenter,
      wipePresenter,
      pair,
      'front',
      incomingObjects,
      incomingBackground,
      now,
    );
  } catch {
    try {
      wipePresenter.releaseStagePair(pair);
    } catch {
      // The pair may already be dropped with the context; the DOM
      // fallback below does not need it back.
    }
    return undefined;
  }
  state.webglWipe = session;
  state.webglWipeCount = (state.webglWipeCount ?? 0) + 1;
  state.webglObjects = incomingObjects;
  if (incomingBackground) state.webglBackground = incomingBackground;
  if (request.signal) {
    session.abortSignal = request.signal;
    session.onAbort = () => {
      settleSiglusWebGlWipe(state, 'aborted', true);
    };
    try {
      if (request.signal.aborted) {
        settleSiglusWebGlWipe(state, 'aborted', true);
        return promise;
      }
      request.signal.addEventListener('abort', session.onAbort, {once: true});
    } catch {
      session.abortSignal = undefined;
      session.onAbort = undefined;
    }
  }
  try {
    driveSiglusWebGlWipeFrame(
      state,
      presenter,
      session,
      incomingObjects,
      incomingBackground,
      now,
      false,
    );
  } catch {
    settleSiglusWebGlWipe(state, 'lost', false);
    return undefined;
  }
  return promise;
}

export interface SiglusPresentWebGlOptions {
  readonly now?: number;
  readonly background?: {name: string; graphic: Graphic};
}

/** Result of rendering one evaluated scene through the compositor. */
interface SiglusWebGlSceneRenderResult {
  readonly scene: SiglusRenderScene;
  readonly drawn: Set<string>;
  readonly liveQuakes: SiglusWebGlLiveQuakes;
  readonly liveEffects: SiglusWebGlLiveStageEffects;
  readonly liveMasks: ReadonlyMap<number, SiglusMaskSource> | undefined;
  readonly gpuQuakeSpecs: readonly SiglusFrameQuakeSpec[];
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
function renderWebGlSceneInternal(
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
  const aboveHybridBarrier = (quad: SiglusRenderQuad): boolean => {
    const barrier = hybridPartition.barrier;
    if (!barrier) return false;
    const order = quad.order ?? 0;
    const layer = quad.layer ?? 0;
    return order > barrier[0] || (order === barrier[0] && layer >= barrier[1]);
  };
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
  const scene = evaluateSiglusSceneFrame(objectMap, now, {
    width: state.width,
    height: state.height,
    ...(liveEffects.slots ? {stageEffects: liveEffects.slots} : {}),
    ...(state.excallAllocated !== undefined ? {excallAllocated: state.excallAllocated} : {}),
    ...(liveEffects.messageOrderLayer
      ? {messageOrderLayer: liveEffects.messageOrderLayer}
      : {}),
    ...(liveMasks ? {masks: liveMasks} : {}),
    ...(state.ganSequences ? {ganSequences: state.ganSequences} : {}),
    ...(gpuQuakeSpecs.length ? {quakes: gpuQuakeSpecs} : {}),
  });
  const drawn = new Set<string>();
  const toneForQuad = (quad: SiglusRenderQuad) => {
    if (quad.tonecurveNo === undefined || quad.tonecurveNo < 0) return undefined;
    const curve = state.toneCurves?.get(quad.tonecurveNo);
    if (!curve) return undefined;
    const handle = presenter.textureCache.uploadToneCurve(quad.tonecurveNo, curve);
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
  const ownedAssets = (quad: SiglusRenderQuad, entryObject: DrawObject): SiglusWebGlSpriteAssets => {
    const liveAssets = siglusWebGlLiveAssetsFor(state, entryObject);
    return quad.gan ? {...liveAssets, ganAvailable: quad.gan.frameIndex >= 0} : liveAssets;
  };
  const textureForQuad = (quad: SiglusRenderQuad) => {
    if (quad.name === SIGLUS_WEBGL_BACKGROUND_NAME) {
      if (!background) return undefined;
      const handle = uploadGraphic(state, presenter, background.name, 0, background.graphic);
      if (handle) drawn.add(SIGLUS_WEBGL_BACKGROUND_NAME);
      return handle;
    }
    const entry = index.entries.get(graphicEntryKey(quad.name, quad.pattern));
    if (!entry) return undefined;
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
    const handle = uploadGraphic(state, presenter, quad.name, quad.pattern, graphic);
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
    const handle = uploadMaskGraphic(presenter, name.toLowerCase(), graphic);
    if (!handle) return undefined;
    // Evaluated x/y (intEvent currents included) ride along for the
    // raw item API; `renderScene` recomputes the uv transform from
    // `quad.mask` against the quad's placed origin.
    return {...handle, x: evaluated.x, y: evaluated.y};
  };
  const weatherTextureForCut = (quad: SiglusRenderQuad, cut: number) => {
    const entry = index.entries.get(graphicEntryKey(quad.name, cut));
    const graphic = entry?.graphic ?? index.byName.get(quad.name)?.get(cut);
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
      )
    )
      return undefined;
    if (
      (entry !== undefined && hybridFallbackObjects.has(entry.object)) ||
      aboveHybridBarrier(quad)
    )
      return undefined;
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
    ? {
        ...scene,
        quads: [
          backgroundQuad(
            state,
            background.graphic,
            gpuQuakeSpecs.length ? liveQuakes.quake : IDENTITY_LIVE_QUAKE,
            liveQuakes.zoomCenterOffset,
          ),
          ...scene.quads,
        ],
      }
    : scene;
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
  return {scene, drawn, liveQuakes, liveEffects, liveMasks, gpuQuakeSpecs};
}

/**
 * Evaluate `objects` with the frame clock at one timestamp and draw
 * the scene (plus any background) through the WebGL2 compositor.
 * Returns false — with DOM canvases restored — when no presenter is
 * live or the GL pass fails, so callers can simply keep the DOM page.
 * While a live GPU wipe session is active, the present instead
 * re-captures the incoming (front) page and composites one wipe
 * frame, so `refreshObjects` and the rAF loop drive the incoming
 * page live instead of interrupting the transition.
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
  const session = state.webglWipe;
  if (session) {
    if (state.wipe !== undefined) {
      // A DOM wipe animation (or an injected legacy `display.wipe`
      // stub) owns the transition again: drop the GPU session
      // without a final present and fall through to the DOM-hiding
      // steady present below.
      settleSiglusWebGlWipe(state, 'aborted', false);
    } else {
      try {
        const now = options.now ?? nowOf(state);
        return driveSiglusWebGlWipeFrame(
          state,
          presenter,
          session,
          list,
          options.background,
          now,
          true,
        );
      } catch (error) {
        state.webglPresented = false;
        state.webglFailed = true;
        state.webglPresentFailures = (state.webglPresentFailures ?? 0) + 1;
        state.compositorFallbackReason = `webgl2 present failed: ${errorMessage(error)}`;
        state.webglObjects = list;
        if (background) state.webglBackground = background;
        settleSiglusWebGlWipe(state, 'lost', false);
        siglusStopWebGlFrameLoop(state);
        syncWebGlDomVisibility(state, new Set());
        if (state.webglDomFallbackRebuild) {
          try {
            void Promise.resolve(state.webglDomFallbackRebuild()).catch(() => {});
          } catch {
            // The synchronous placeholder restore above already rebuilt
            // the visible DOM; a failing host hook must not lose it.
          }
        }
        return false;
      }
    }
  }
  try {
    const now = options.now ?? nowOf(state);
    const rendered = renderWebGlSceneInternal(state, presenter, list, background, now, null);
    const {scene, drawn, liveQuakes, liveEffects, liveMasks, gpuQuakeSpecs} = rendered;
    state.webglPresented = true;
    state.webglObjects = list;
    if (background) state.webglBackground = background;
    state.webglPresentCount = (state.webglPresentCount ?? 0) + 1;
    state.webglLastNow = now;
    state.webglDirtyEpoch = (state.webglDirtyEpoch ?? 0) + 1;
    state.webglFailed = false;
    state.compositorFallbackReason = undefined;
    syncWebGlDomVisibility(state, drawn, liveQuakes);
    // Dirty-driven loop: keep ticking only while a live channel can
    // still change the evaluated frame. The present above already drew
    // the settled end frame when every animation has finished, so a
    // settled scene stops here (cancelling any tick a superseded
    // animated scene left pending) until the next mutation present.
    if (
      siglusSceneNeedsContinuousFrames(list, scene, now, {
        wipe: state.wipe,
        // GPU-backed quakes tick on their spec lifetimes (finite
        // totals expire at now, settled presents stop); unsupported
        // entries keep the legacy map-membership rule.
        quakes: liveQuakes.hasUnsupportedQuake
          ? state.quakes
          : gpuQuakeSpecs.length
            ? gpuQuakeSpecs
            : undefined,
        stageEffects: liveEffects.slots ?? state.stageEffects,
        effectEvents: liveEffects.events,
        masks: liveMasks,
        ganSequences: state.ganSequences,
      })
    ) {
      state.webglContinuousFrames = (state.webglContinuousFrames ?? 0) + 1;
      startWebGlFrameLoop(state);
    } else {
      state.webglIdleFramesSkipped = (state.webglIdleFramesSkipped ?? 0) + 1;
      siglusStopWebGlFrameLoop(state);
    }
    return true;
  } catch (error) {
    state.webglPresented = false;
    state.webglFailed = true;
    state.webglPresentFailures = (state.webglPresentFailures ?? 0) + 1;
    state.compositorFallbackReason = `webgl2 present failed: ${errorMessage(error)}`;
    // Remember the attempted scene so a host rebuild hook (and any
    // later recovery) works from the latest objects/background, then
    // stop the loop: retrying against a lost context would only fail
    // repeatedly while the DOM page below is already visible again.
    state.webglObjects = list;
    if (background) state.webglBackground = background;
    siglusStopWebGlFrameLoop(state);
    // Clean fallback: the sync restores (paints) every skipped DOM
    // sprite/background placeholder and shows the DOM surface, so no
    // visual is lost when GL dies after the DOM paint was skipped.
    syncWebGlDomVisibility(state, new Set());
    if (state.webglDomFallbackRebuild) {
      try {
        void Promise.resolve(state.webglDomFallbackRebuild()).catch(() => {});
      } catch {
        // The synchronous placeholder restore above already rebuilt
        // the visible DOM; a failing host hook must not lose it.
      }
    }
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
    state.webglFailed = false;
    state.webglPresentCount = (state.webglPresentCount ?? 0) + 1;
    state.webglDirtyEpoch = (state.webglDirtyEpoch ?? 0) + 1;
    state.webglLastNow = scene.now;
    return true;
  } catch (error) {
    state.webglPresented = false;
    state.webglFailed = true;
    state.webglPresentFailures = (state.webglPresentFailures ?? 0) + 1;
    state.compositorFallbackReason = `webgl2 present failed: ${errorMessage(error)}`;
    siglusStopWebGlFrameLoop(state);
    syncWebGlDomVisibility(state, new Set());
    return false;
  }
}

/**
 * True while the GL canvas is the visible stage surface: a frame
 * was presented, the presenter is live and not in its failed
 * fallback, no DOM wipe owns the transition, and no quake entry
 * without GPU parameters is shaking the DOM layers instead (the
 * visibility sync hides the canvas in exactly those states and
 * restores the DOM sprite paints, so a capture must then read the
 * DOM page, never the stale GL framebuffer).
 */
export function siglusWebGlSurfaceLive(state: SiglusDisplayWebGlState): boolean {
  if (!state.webglPresenter || !state.webglPresented || state.webglDisposed) return false;
  if (state.webglFailed) return false;
  if (state.wipe !== undefined) return false;
  try {
    return !siglusResolveWebGlLiveQuakes(state, nowOf(state)).hasUnsupportedQuake;
  } catch {
    return false;
  }
}

/**
 * Top-down snapshot canvas of the presented GL frame, or undefined
 * when DOM capture should be used instead (no live GL surface —
 * see {@link siglusWebGlSurfaceLive}). Never throws.
 *
 * With `limit` `[order, layer]`, only stage objects at or below the
 * limit are rendered for the snapshot: the filtered scene draws to
 * the canvas, is captured (capture writer 0x66ce20 order), and the
 * full live scene is immediately re-rendered so the visible stage
 * never changes. The filter prunes recursively — a child above the
 * limit is excluded (with its subtree) even under a below-limit
 * parent, exactly like the DOM capture include in `captureStage`
 * (per-element `siglusDrawOrder` test, subtree pruned at the first
 * excluded element) — without mutating the live objects. When every
 * presented object (children included) is within the limit (or a GPU
 * wipe composite is on screen, where the wipe frame itself is the
 * capture), the plain framebuffer snapshot is used.
 */
export function siglusCaptureWebGlCanvas(
  state: SiglusDisplayWebGlState,
  canvas?: HTMLCanvasElement,
  limit?: readonly [number, number],
): HTMLCanvasElement | undefined {
  if (!siglusWebGlSurfaceLive(state)) return undefined;
  const presenter = state.webglPresenter;
  if (!presenter) return undefined;
  try {
    const target = canvas ?? document.createElement('canvas');
    const objects = state.webglObjects;
    if (limit && !state.webglWipe && objects?.length) {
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
      if (prunedAny) {
        const now = nowOf(state);
        try {
          renderWebGlSceneInternal(state, presenter, filtered, state.webglBackground, now, null);
          presenter.compositor.captureCanvas(target);
        } finally {
          try {
            renderWebGlSceneInternal(state, presenter, objects, state.webglBackground, now, null);
          } catch (error) {
            state.webglPresented = false;
            state.webglFailed = true;
            state.webglPresentFailures = (state.webglPresentFailures ?? 0) + 1;
            state.compositorFallbackReason = `webgl2 present failed: ${errorMessage(error)}`;
            syncWebGlDomVisibility(state, new Set());
          }
        }
        return target;
      }
    }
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
    epoch: state.webglDirtyEpoch ?? 0,
    dirtyEpoch: state.webglDirtyEpoch ?? 0,
    continuousFrames: state.webglContinuousFrames ?? 0,
    idleFramesSkipped: state.webglIdleFramesSkipped ?? 0,
    skippedDomSprites: state.webglDomSkippedCount ?? 0,
    restoredDomSprites: state.webglDomRestoredCount ?? 0,
    ...(state.webglFailed ? {failed: true} : {}),
    ...(state.webglHybridBarrier ? {hybridBarrier: state.webglHybridBarrier} : {}),
    hybridDomFallbackSprites: state.webglHybridFallbackCount ?? 0,
    wipeActive: !!state.webglWipe,
    wipeCount: state.webglWipeCount ?? 0,
    ...(presenter?.wipePresenter ? {wipe: presenter.wipePresenter.stats} : {}),
    ...(state.webglLastNow !== undefined ? {lastNow: state.webglLastNow} : {}),
    ...(presenter ? {compositor: presenter.compositor.stats} : {}),
    ...(presenter ? {textureCache: presenter.textureCache.stats} : {}),
  });
}

// Short-name aliases matching the display-*.ts leaf convention.
export const sceneNeedsContinuousFrames = siglusSceneNeedsContinuousFrames;
export const presentWebGlScene = siglusPresentWebGlScene;
export const renderWebGlScene = siglusRenderWebGlScene;
export const captureWebGlCanvas = siglusCaptureWebGlCanvas;
export const webGlSurfaceLive = siglusWebGlSurfaceLive;
export const hybridZOrderPartition = partitionSiglusHybridZOrder;
export const initWebGlCompositor = siglusInitWebGlCompositor;
export const disposeWebGlCompositor = siglusDisposeWebGlCompositor;
export const isWebGlOwnedSprite = siglusIsWebGlOwnedSprite;
export const webGlDomSkipLive = siglusWebGlDomSkipLive;
export const restoreSkippedWebGlDom = siglusRestoreSkippedWebGlDom;
export const markWebGlStageEffectsDirty = siglusMarkWebGlStageEffectsDirty;
export const markWebGlMasksDirty = siglusMarkWebGlMasksDirty;
export const markWebGlQuakesDirty = siglusMarkWebGlQuakesDirty;
export const resolveWebGlLiveStageEffects = siglusResolveWebGlLiveStageEffects;
export const resolveWebGlLiveQuakes = siglusResolveWebGlLiveQuakes;
export const webGlLiveQuakeUniforms = siglusWebGlLiveQuakeUniforms;
export const setWebGlScenePaused = siglusSetWebGlScenePaused;
export const webGlAdjustedNow = siglusWebGlAdjustedNow;
export const startWebGlWipe = siglusStartWebGlWipe;
export const finishWebGlWipe = siglusFinishWebGlWipe;
export const webGlWipeActive = siglusWebGlWipeActive;
export const webGlWipeSourceForStageSpec = siglusWebGlWipeSourceForStageSpec;
export const ensureWipePresenter = siglusEnsureWipePresenter;
