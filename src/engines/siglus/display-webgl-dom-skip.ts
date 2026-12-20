/**
 * DOM-skip placeholder lifecycle, presenter clock, and dirty-driven
 * continuous-frame scheduling for the Siglus WebGL2 presenter,
 * extracted from display-webgl.ts (which re-exports every symbol
 * here, so existing display-webgl.js / display.js imports are
 * unchanged).
 *
 * When a WebGL2 presenter is live, the DOM compositor may skip
 * creating/painting sprite and background canvases the GPU draws;
 * each skip leaves a lightweight placeholder element whose graphic
 * is registered here so the visibility sync can paint it on demand
 * whenever GL is not the visible surface (failed present, context
 * loss, disposal, an active DOM wipe/quake, or a sprite name GL
 * ended up not drawing) — a skipped paint can never become a lost
 * visual. The shared presenter state shape (`SiglusDisplayWebGlState`)
 * lives here because this leaf owns its DOM-skip, clock-freeze, and
 * dirty-epoch fields.
 *
 * Dirty-driven frame loop: the native compose tick (0x5fe5b0 at
 * 0x5fe5b0) is state-driven, so the presenter schedules
 * `requestAnimationFrame` ticks only while a live channel can still
 * change the evaluated frame: unfinished intEvents (native eval
 * leaf 0x5d3d40, mode-0 finish gate `mov dword ptr [ecx+0x20], -1`
 * at 0x5d3d70 leaving the base current), tuples inside their
 * duration+delay window, WAAPI events not yet finished, looping
 * pattern cycles, weather, GAN playback (tick 0x69243c:
 * `cmp dword ptr [esi+0xc], 0` at 0x69243c selects frame 0 for a
 * nonpositive total; looping reduces modulo the total), an active
 * GPU wipe (duration test `cmp dword ptr [ecx+0x30], 0` at
 * 0x630f6c), or an active quake. A settled scene presents its final
 * frame once and stops; the next mutation re-evaluates the
 * predicate and resumes ticking only if a channel is live again.
 * The presenter clock (`siglusWebGlAdjustedNow`) applies the
 * scene-pause freeze so GPU-evaluated channels freeze together
 * with the paused WAAPI animations.
 */

import type {GanFrame} from '../../formats/siglus/gan.js';
import type {SiglusToneCurve} from '../../formats/siglus/tonecurve.js';
import {evalObjectIntEvent} from './object-events.js';
import type {SiglusObjectMaskEntry} from './display-masks.js';
import {
  objectGanElapsed,
  type DrawObject,
  type Graphic,
  type ObjectIntEvent,
  type ScreenEffectState,
} from './object-events.js';
import type {RangedEffect, SiglusStageEffectSlot} from './screen-effects.js';
import {evaluateSiglusObjectFrame, siglusGanSequenceKey} from './webgl/frame-clock.js';
import type {
  SiglusFrameQuakeSpec,
  SiglusMaskSource,
  SiglusRenderQuad,
  SiglusRenderScene,
} from './webgl/types.js';
import type {SiglusComposerStats} from './webgl/composer.js';
import type {SiglusTextureCacheStats} from './webgl/texture-cache.js';
import type {SiglusWipePresenterStats} from './webgl/wipes.js';
import {
  siglusQuakesNeedContinuousFrames,
  siglusResolveWebGlLiveQuakes,
  type SiglusWebGlLiveQuakes,
} from './display-webgl-quakes.js';
import {
  siglusWipeNeedsContinuousFrames,
  type SiglusLiveWebGlWipe,
  type SiglusWebGlWipeRequest,
} from './display-webgl-wipes.js';
import {SIGLUS_WEBGL_BACKGROUND_NAME, siglusWebGlRectMarkerToken} from './display-webgl-zorder.js';
import {siglusPresentWebGlScene} from './display-webgl.js';
import type {
  SiglusCompositorMode,
  SiglusResolvedCompositorMode,
  SiglusWebGlPresenter,
} from './display-webgl.js';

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
export function siglusWebGlDomSkipLive(
  state: SiglusWebGlSkipGateState | null | undefined,
): boolean {
  return !!state?.webglPresenter && !state.webglDisposed && !state.webglFailed;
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
  /** Per-channel reason breakdown for continuous presents (diagnostics). */
  webglContinuousReasons?: Record<string, number>;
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
  webglContextRestoredHandler?: ((event: Event) => void) | null;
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
  /** Stage dimensions for off-stage culling of animated objects (optional). */
  readonly width?: number;
  readonly height?: number;
  /** Native EXCALL allocation gate for 65.1.* effects (0x62036b). */
  readonly excallAllocated?: boolean;
  /** Internal: mask slots referenced by supplied objects/scene (unused masks do not tick). */
  readonly referencedMaskSlots?: ReadonlySet<number>;
  /** Internal: rendered (order, layer) pairs for ranged stage-effect gating (0x61fe60). */
  readonly referencedOrderLayers?: readonly (readonly [number, number])[];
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
  /** Per-channel reason breakdown for continuous presents (diagnostics). */
  readonly continuousReasons?: Readonly<Record<string, number>>;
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

// --- Continuous-frame predicate (dirty-driven loop) ---------------------------
//
// Pure checks mirroring the frame-clock evaluator's channel lifetimes:
// a channel needs continuous frames while evaluating it at a later
// `now` can still produce a different frame. Finished one-shot
// intEvents (native 0x5d3d40 mode-0 finish gate at 0x5d3d70), expired
// tuples, and frozen saved clocks (frame-clock re-anchors `savedElapsed`
// onto every `now`, yielding the identical snapshot until a mutation
// clears it) do not. Weather, looping pattern cycles, looping GANs,
// infinite WAAPI iterations, and looping intEvents never finish on
// their own; they stop only when the scene is replaced or disposed.
//
// A live channel only keeps the loop alive while the evaluated record
// can actually change a pixel: hidden nodes/subtrees, empty destination
// clips (composer gate at the clip intersection chain 0x6382c9), fully
// transparent records (`alphaByte === 0`), unrendered/empty frames,
// off-stage geometry, weather with zero particles (draw leaf 0x605f80
// skips particle count <= 0 at 0x605feb), single-frame or zero-duration
// pattern cycles, single-frame/nonpositive-total GANs (tick 0x69243c
// `cmp [esi+0xc],0` / `jle` at 0x692440 selects frame 0 statically),
// and unused/back stage-effect slots (range gate 0x61fe60..0x61fead)
// are all filtered out. Each remaining channel class is reported as a
// named reason for diagnostics.

/** Named reasons recorded in `compositorStats().continuousReasons`. */
export type SiglusContinuousFrameReason =
  | 'intEvents'
  | 'waapiEvents'
  | 'horizontalMotion'
  | 'movement'
  | 'opacity'
  | 'patternCycle'
  | 'weather'
  | 'gan'
  | 'stageEffects'
  | 'effectEvents'
  | 'masks'
  | 'quakes'
  | 'wipe';

type FrameReasonKind = 'alpha' | 'geometry' | 'pattern' | 'weather' | 'gan' | 'color' | 'other';

interface RawFrameReason {
  readonly reason: SiglusContinuousFrameReason;
  readonly kind: FrameReasonKind;
  readonly key?: string;
}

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
  const duration = Number.isFinite(event.duration) ? event.duration | 0 : 0;
  const delay = Number.isFinite(event.delay) ? event.delay | 0 : 0;
  const t = Math.trunc(elapsed) - delay;
  if (event.mode === 0) {
    // Finished one-shots evaluate to undefined (base current): settled.
    if (t >= duration) return false;
    if (t <= 0) return true;
  } else if (event.mode === 1 || event.mode === 2) {
    if (t <= 0) return true;
    // Looping/turn modes sweep forever with a positive duration; a
    // zero duration sits on the target forever after the delay.
    if (!(duration > 0)) return false;
  } else {
    // Native eval leaf latches loop_type = -1 on finish (0x5d3d70);
    // any value outside 0/1/2 is a settled event, not a loop.
    return false;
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

/** Current tint/alpha multiplier for one tr_rep channel (native 0x5feb3f chain). */
function evaluatedIntEventCurrent(event: ObjectIntEvent, now: number): number | undefined {
  const anchored =
    event.savedElapsed === undefined
      ? event
      : {...event, started: now - event.savedElapsed, savedElapsed: undefined};
  return evalObjectIntEvent(anchored, now);
}

/** Same tuple interpolation the frame clock uses for opacity/movement tuples. */
function tupleCurrent(
  from: number,
  to: number,
  duration: number,
  delay: number,
  easing: number,
  elapsed: number,
): number {
  const dur = duration | 0;
  const t = (Math.trunc(elapsed) - (delay | 0)) | 0;
  if (t >= dur) return to;
  if (t <= 0) return from;
  if (dur === 0) return to;
  const delta = (to - from) | 0;
  if (easing === 0) return Math.trunc((delta * t) / dur + from) | 0;
  if (easing === 1) return Math.trunc((delta * t * t) / dur / dur + from) | 0;
  if (easing === 2) return Math.trunc(to - (delta * (t - dur) * (t - dur)) / dur / dur) | 0;
  return from;
}

/** Effective transparency low byte for one raw object (frame clock 0x5fe5b0). */
function objectTransparencyByte(object: DrawObject, now: number): number {
  const base = object.transparency ?? 255;
  const trLoop = object.intEvents?.get('ch:72');
  let running: number;
  if (trLoop && trLoop.mode !== 0) {
    running = evaluatedIntEventCurrent(trLoop, now) ?? base;
  } else if (
    object.opacity &&
    (object.opacityStarted !== undefined || object.opacityElapsed !== undefined)
  ) {
    const elapsed = object.opacityElapsed ?? Math.max(0, now - (object.opacityStarted as number));
    const [target, duration, delay, easing, start] = object.opacity;
    running = tupleCurrent(start, target, duration, delay, easing, elapsed);
  } else if (trLoop) {
    running = evaluatedIntEventCurrent(trLoop, now) ?? base;
  } else {
    running = base;
  }
  let result = running | 0;
  const trunc255Mul = (a: number, b: number): number => Math.trunc(Math.imul(a | 0, b | 0) / 255);
  for (const [slot, factor] of (object.trOffsets ?? []).entries()) {
    const event = object.intEvents?.get(`tr_rep:${slot}`);
    const evaluated = event ? evaluatedIntEventCurrent(event, now) : undefined;
    result = trunc255Mul(result, evaluated ?? factor);
  }
  return result & 0xff;
}

/** Classify an intEvent channel by what its current can change visually. */
function intEventKind(key: string): FrameReasonKind {
  if (key === 'ch:72' || key.startsWith('tr_rep:')) return 'alpha';
  if (key === 'ch:90') return 'pattern';
  if (
    key === 'ch:51' ||
    key === 'ch:64' ||
    key === 'ch:65' ||
    key === 'ch:66' ||
    key === 'ch:67' ||
    key === 'ch:68' ||
    key === 'ch:69' ||
    key === 'ch:70' ||
    key === 'ch:71' ||
    key === 'ch:77' ||
    key === 'ch:78' ||
    key === 'ch:79' ||
    key === 'ch:80' ||
    key === 'ch:81' ||
    key === 'ch:82' ||
    key.startsWith('dstClip:') ||
    key.startsWith('sourceClip:') ||
    key.startsWith('x_rep:') ||
    key.startsWith('y_rep:') ||
    key.startsWith('z_rep:')
  ) {
    return 'geometry';
  }
  if (key.startsWith('ch:')) {
    const channel = Number(key.slice(3));
    if (channel >= 73 && channel <= 89) return 'color';
  }
  return 'other';
}

/** Per-object raw channel candidates (before visibility/geometry gating). */
function rawObjectReasons(
  object: DrawObject,
  now: number,
  ganSequences?: ReadonlyMap<string, readonly GanFrame[]>,
): RawFrameReason[] {
  const out: RawFrameReason[] = [];
  for (const [key, event] of object.intEvents ?? []) {
    if (siglusIntEventNeedsContinuousFrames(event, now)) {
      out.push({reason: 'intEvents', kind: intEventKind(key), key});
    }
  }
  if (siglusWaapiEventNeedsContinuousFrames(object.positionEvents?.x, now)) {
    out.push({reason: 'waapiEvents', kind: 'geometry'});
  }
  if (siglusWaapiEventNeedsContinuousFrames(object.positionEvents?.y, now)) {
    out.push({reason: 'waapiEvents', kind: 'geometry'});
  }
  if (siglusWaapiEventNeedsContinuousFrames(object.scaleEvents?.x, now)) {
    out.push({reason: 'waapiEvents', kind: 'geometry'});
  }
  if (siglusWaapiEventNeedsContinuousFrames(object.scaleEvents?.y, now)) {
    out.push({reason: 'waapiEvents', kind: 'geometry'});
  }
  for (const map of [object.offsetEvents?.x, object.offsetEvents?.y]) {
    for (const event of map?.values() ?? []) {
      if (siglusWaapiEventNeedsContinuousFrames(event, now)) {
        out.push({reason: 'waapiEvents', kind: 'geometry'});
        break;
      }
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
  ) {
    out.push({reason: 'horizontalMotion', kind: 'geometry'});
  }
  if (object.movement && object.movementElapsed === undefined) {
    // Frame-clock prefers a frozen movementElapsed (identical snapshot
    // at every now); only a started-anchored tuple progresses.
    const elapsed =
      object.movementStarted === undefined ? undefined : Math.max(0, now - object.movementStarted);
    if (
      object.movement[1] >= 0 &&
      tupleNeedsContinuousFrames(elapsed, object.movement[1], object.movement[2])
    ) {
      out.push({reason: 'movement', kind: 'geometry'});
    }
  }
  if (
    object.opacity &&
    object.opacityElapsed === undefined &&
    object.opacityStarted !== undefined
  ) {
    const elapsed = Math.max(0, now - object.opacityStarted);
    if (tupleNeedsContinuousFrames(elapsed, object.opacity[1], object.opacity[2])) {
      out.push({reason: 'opacity', kind: 'alpha'});
    }
  }
  const cycle = object.patternCycle;
  if (
    cycle &&
    cycle.savedElapsed === undefined &&
    Number.isFinite(cycle.started) &&
    // One frame (or a nonpositive interval/duration) never changes the
    // pattern: the frame clock clamps the index to 0 / falls back to
    // the base pattern.
    cycle.count > 1 &&
    cycle.duration > 0
  ) {
    out.push({reason: 'patternCycle', kind: 'pattern'});
  }
  const weather = object.weather;
  if (
    weather &&
    (weather.mode === 1 || weather.mode === 2) &&
    (Number(weather.params?.[0]) || 0) > 0
  ) {
    // Native weather draw leaf 0x605f80 skips the particle loop when
    // the record count ([ebx]) is <= 0 (0x605feb `cmp [ebx],0` / `jle`).
    out.push({reason: 'weather', kind: 'weather'});
  }
  const gan = object.gan;
  if (gan?.file) {
    // Looping GANs wrap modulo their total forever (0x6924a7). With a
    // loaded frame table (same key the frame clock resolves) a finite
    // GAN settles once its clock passes the sequence total; a
    // nonpositive total selects frame 0 forever (0x692440 jle) and a
    // single-frame table never changes its frame, so neither keeps
    // the loop alive. Without a table an anchored finite clock is
    // conservatively continuous (existing contract).
    const frames =
      ganSequences && gan.sequence !== undefined
        ? ganSequences.get(siglusGanSequenceKey(gan.file, gan.sequence))
        : undefined;
    if (frames?.length) {
      const total = frames.reduce((sum, frame) => sum + (frame.duration | 0), 0) | 0;
      if (frames.length > 1 && total > 0) {
        if (gan.loop) out.push({reason: 'gan', kind: 'gan'});
        else if (objectGanElapsed(gan, now) < total) {
          out.push({reason: 'gan', kind: 'gan'});
        }
      }
    } else {
      if (gan.loop) out.push({reason: 'gan', kind: 'gan'});
      else if (gan.started !== undefined && Number.isFinite(gan.started)) {
        out.push({reason: 'gan', kind: 'gan'});
      }
    }
  }
  return out;
}

function orderedChildEntries(object: DrawObject): [number, DrawObject][] {
  if (!object.children?.size) return [];
  return [...object.children].sort(
    ([a, first], [b, second]) =>
      (first.order ?? 0) - (second.order ?? 0) || (first.layer ?? 0) - (second.layer ?? 0) || a - b,
  );
}

function treeHasRawReasons(
  object: DrawObject,
  now: number,
  ganSequences?: ReadonlyMap<string, readonly GanFrame[]>,
): boolean {
  if (!object || typeof object !== 'object' || object.visible === false) return false;
  if (rawObjectReasons(object, now, ganSequences).length > 0) return true;
  for (const [, child] of object.children ?? []) {
    if (treeHasRawReasons(child, now, ganSequences)) return true;
  }
  return false;
}

function hasLiveClipChannel(object: DrawObject, now: number): boolean {
  for (const [key, event] of object.intEvents ?? []) {
    if (key.startsWith('dstClip:') && siglusIntEventNeedsContinuousFrames(event, now)) return true;
  }
  return false;
}

function quadEffectiveAlphaByte(quad: SiglusRenderQuad): number {
  let alpha = quad.alphaByte ?? 255;
  if (quad.gan && quad.gan.frameIndex >= 0) {
    alpha = Math.trunc(((alpha | 0) * ((quad.gan.alpha ?? 255) | 0)) / 255);
  }
  return alpha;
}

function cornersBoundingBox(
  corners: readonly (readonly [number, number])[] | undefined,
): {minX: number; maxX: number; minY: number; maxY: number} | undefined {
  if (!corners?.length) return undefined;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const corner of corners) {
    if (!corner || !Number.isFinite(corner[0]) || !Number.isFinite(corner[1])) return undefined;
    if (corner[0] < minX) minX = corner[0];
    if (corner[0] > maxX) maxX = corner[0];
    if (corner[1] < minY) minY = corner[1];
    if (corner[1] > maxY) maxY = corner[1];
  }
  return {minX, maxX, minY, maxY};
}

interface QuadRenderGate {
  readonly visible: boolean;
  readonly clipEmpty: boolean;
  readonly offstage: boolean;
  readonly alphaZero: boolean;
  readonly sourceClipEmpty: boolean;
  readonly unrendered: boolean;
}

function rawQuadRenderGate(
  object: DrawObject,
  quad: SiglusRenderQuad | undefined,
  now: number,
  width?: number,
  height?: number,
): QuadRenderGate {
  if (object.visible === false || (quad && quad.visible === false)) {
    return {
      visible: false,
      clipEmpty: false,
      offstage: false,
      alphaZero: false,
      sourceClipEmpty: false,
      unrendered: true,
    };
  }
  const dims =
    typeof width === 'number' && width > 0 && typeof height === 'number' && height > 0
      ? {width, height}
      : undefined;
  const clip = quad?.clip;
  const clipEnabled = clip?.enabled === true;
  const clipEmpty =
    clipEnabled &&
    !(
      Number.isFinite(clip.right) &&
      Number.isFinite(clip.left) &&
      Number.isFinite(clip.bottom) &&
      Number.isFinite(clip.top) &&
      clip.right > clip.left &&
      clip.bottom > clip.top
    );
  const clipOffstage =
    clipEnabled &&
    !clipEmpty &&
    !!dims &&
    (clip.right <= 0 || clip.left >= dims.width || clip.bottom <= 0 || clip.top >= dims.height);
  const alphaByte = quad ? quadEffectiveAlphaByte(quad) : objectTransparencyByte(object, now);
  const sourceClip = quad?.sourceClip;
  const sourceClipEmpty =
    sourceClip?.enabled === true &&
    !(sourceClip.right > sourceClip.left && sourceClip.bottom > sourceClip.top);
  const weatherLive =
    !!object.weather &&
    (object.weather.mode === 1 || object.weather.mode === 2) &&
    (Number(object.weather.params?.[0]) || 0) > 0;
  const hasRect =
    !!object.rect &&
    object.rect.right > object.rect.left &&
    object.rect.bottom > object.rect.top &&
    (object.rect.a ?? 255) > 0;
  const domVisual = !!(object.text || object.movie || object.button !== undefined || object.number);
  const hasGeometry =
    !!quad &&
    typeof quad.width === 'number' &&
    quad.width > 0 &&
    typeof quad.height === 'number' &&
    quad.height > 0 &&
    Array.isArray(quad.corners) &&
    quad.corners.length > 0;
  const ownVisual = weatherLive || hasRect || domVisual || hasGeometry;
  const hasVisibleChildren =
    !!object.children?.size &&
    [...object.children.values()].some((child) => child && child.visible !== false);
  const box = quad ? cornersBoundingBox(quad.corners) : undefined;
  const offstage =
    ownVisual &&
    !weatherLive &&
    !hasVisibleChildren &&
    !!dims &&
    !!box &&
    (box.maxX <= 0 || box.minX >= dims.width || box.maxY <= 0 || box.minY >= dims.height);
  const zeroAreaScale = ownVisual && !!box && box.maxX === box.minX && box.maxY === box.minY;
  const unrendered = (!ownVisual && !hasVisibleChildren) || zeroAreaScale;
  return {
    visible: true,
    clipEmpty,
    offstage: clipOffstage || offstage,
    alphaZero: alphaByte === 0,
    sourceClipEmpty: sourceClipEmpty && !weatherLive,
    unrendered,
  };
}

function rawReasonsNeedFrames(
  entries: RawFrameReason[],
  gate: QuadRenderGate,
  object: DrawObject,
): RawFrameReason[] {
  if (!gate.visible) return [];
  if (!entries.length) return [];
  const renderable = !gate.alphaZero && !gate.offstage && !gate.sourceClipEmpty && !gate.unrendered;
  if (renderable) return entries;
  if (gate.alphaZero) {
    // A fully transparent record can only become visible through an
    // alpha channel (ch:72 / tr_rep / opacity tuple) or a GAN frame
    // whose per-frame alpha can rise.
    return entries.filter((entry) => entry.kind === 'alpha' || entry.kind === 'gan');
  }
  if (gate.sourceClipEmpty) {
    return entries.filter(
      (entry) => entry.kind === 'geometry' || entry.kind === 'pattern' || entry.reason === 'gan',
    );
  }
  if (gate.offstage) {
    // Only channels that can move/scale/rotate/clip the record into
    // the stage (or full-stage weather particles, GAN x/y frame
    // offsets, or pattern cuts whose own geometry can move the quad
    // on-stage) can make it visible again.
    return entries.filter(
      (entry) =>
        entry.kind === 'geometry' ||
        entry.kind === 'pattern' ||
        entry.kind === 'weather' ||
        entry.reason === 'gan',
    );
  }
  // Unrendered own record (empty frames / missing current pattern / zero scale):
  // pattern-selecting channels or a GAN can select a drawable frame, and
  // geometry channels (scale_x_eve / scale_y_eve) can grow a zero-scaled frame
  // back to visible area.
  const hasAnyFrame =
    Array.isArray(object.frames) &&
    object.frames.some(
      (frame) =>
        !!frame &&
        (frame.width === undefined ||
          frame.height === undefined ||
          (frame.width > 0 && frame.height > 0)),
    );
  const hasRectOrDom =
    (!!object.rect &&
      object.rect.right > object.rect.left &&
      object.rect.bottom > object.rect.top &&
      (object.rect.a ?? 255) > 0) ||
    Boolean(object.text || object.movie || object.button !== undefined || object.number);
  if (!hasAnyFrame && !hasRectOrDom) return [];
  return entries.filter(
    (entry) => entry.kind === 'geometry' || entry.kind === 'pattern' || entry.reason === 'gan',
  );
}

/** Collect raw object/subtree continuous-frame reasons (gated by evaluated visibility). */
export function siglusObjectContinuousFrameReasons(
  object: DrawObject,
  now: number,
  ganSequences?: ReadonlyMap<string, readonly GanFrame[]>,
): SiglusContinuousFrameReason[] {
  if (!object || typeof object !== 'object') return [];
  const out = new Set<SiglusContinuousFrameReason>();
  const at = Number(now);
  if (!Number.isFinite(at)) return [];
  const visit = (
    node: DrawObject,
    quad: SiglusRenderQuad | undefined,
    width?: number,
    height?: number,
  ): void => {
    if (!node || typeof node !== 'object' || node.visible === false) return;
    if (quad && quad.visible === false) return;
    const entries = rawObjectReasons(node, at, ganSequences);
    const gate = rawQuadRenderGate(node, quad, at, width, height);
    if (!gate.visible) return;
    if (gate.clipEmpty) {
      if (hasLiveClipChannel(node, at)) out.add('intEvents');
      return;
    }
    for (const entry of rawReasonsNeedFrames(entries, gate, node)) out.add(entry.reason);
    const children = orderedChildEntries(node);
    for (const [index, [, child]] of children.entries()) {
      visit(child, quad?.children?.[index], width, height);
    }
  };
  // Evaluate the tree once when it carries any live raw channel so the
  // visibility/alpha/clip/offstage gates use the exact frame-clock quad.
  const hasRaw = treeHasRawReasons(object, at, ganSequences);
  if (!hasRaw) return [];
  let quad: SiglusRenderQuad | undefined;
  try {
    quad = evaluateSiglusObjectFrame(object, at, {
      ...(ganSequences ? {ganSequences} : {}),
    });
  } catch {
    quad = undefined;
  }
  if (!quad) {
    // Evaluation failure: fall back to the raw channel check (never
    // throws from the predicate).
    const addRaw = (node: DrawObject): void => {
      if (!node || typeof node !== 'object' || node.visible === false) return;
      for (const entry of rawObjectReasons(node, at, ganSequences)) out.add(entry.reason);
      for (const [, child] of orderedChildEntries(node)) addRaw(child);
    };
    addRaw(object);
    return [...out];
  }
  visit(object, quad);
  return [...out];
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
  return siglusObjectContinuousFrameReasons(object, now, ganSequences).length > 0;
}

// --- Evaluated scene snapshot gating -----------------------------------------

function snapshotEventKeysAffectVisibility(key: string): boolean {
  const kind = intEventKind(key);
  return kind === 'alpha' || kind === 'geometry' || kind === 'pattern';
}

function snapshotQuadRenderGate(
  quad: SiglusRenderQuad,
  width?: number,
  height?: number,
): QuadRenderGate {
  if (quad.visible === false) {
    return {
      visible: false,
      clipEmpty: false,
      offstage: false,
      alphaZero: false,
      sourceClipEmpty: false,
      unrendered: true,
    };
  }
  const dims =
    typeof width === 'number' && width > 0 && typeof height === 'number' && height > 0
      ? {width, height}
      : undefined;
  const clip = quad.clip;
  const clipEnabled = clip?.enabled === true;
  const clipEmpty =
    clipEnabled &&
    !(
      Number.isFinite(clip.right) &&
      Number.isFinite(clip.left) &&
      Number.isFinite(clip.bottom) &&
      Number.isFinite(clip.top) &&
      clip.right > clip.left &&
      clip.bottom > clip.top
    );
  const clipOffstage =
    clipEnabled &&
    !clipEmpty &&
    !!dims &&
    (clip.right <= 0 || clip.left >= dims.width || clip.bottom <= 0 || clip.top >= dims.height);
  const alphaZero = quadEffectiveAlphaByte(quad) === 0;
  const sourceClip = quad.sourceClip;
  const sourceClipEmpty =
    sourceClip?.enabled === true &&
    !(sourceClip.right > sourceClip.left && sourceClip.bottom > sourceClip.top);
  const hasRenderableRect =
    quad.rect &&
    quad.rect.right > quad.rect.left &&
    quad.rect.bottom > quad.rect.top &&
    (quad.rect.a ?? 255) > 0;
  const hasWeatherParticles =
    quad.weather &&
    quad.weather.mode !== 0 &&
    (quad.weather.particles === undefined || quad.weather.particles.length > 0);
  const explicitGeometry = quad.width !== undefined || quad.height !== undefined || !!quad.corners;
  const hasGeometry =
    !explicitGeometry ||
    (quad.width !== undefined &&
      quad.height !== undefined &&
      quad.width > 0 &&
      quad.height > 0 &&
      !!cornersBoundingBox(quad.corners));
  const ownVisual = !!hasRenderableRect || !!hasWeatherParticles || hasGeometry;
  const box = cornersBoundingBox(quad.corners);
  const offstage =
    !!dims &&
    !!box &&
    !hasWeatherParticles &&
    (box.maxX <= 0 || box.minX >= dims.width || box.maxY <= 0 || box.minY >= dims.height);
  const unrendered =
    !ownVisual ||
    (!!quad.rect && !(quad.rect.right > quad.rect.left && quad.rect.bottom > quad.rect.top)) ||
    (!hasWeatherParticles &&
      !!explicitGeometry &&
      typeof quad.width === 'number' &&
      quad.width <= 0) ||
    (!!box && box.maxX === box.minX && box.maxY === box.minY);
  return {
    visible: true,
    clipEmpty,
    offstage: clipOffstage || offstage,
    alphaZero,
    sourceClipEmpty: sourceClipEmpty && !hasWeatherParticles,
    unrendered,
  };
}

/** Reason list for one evaluated scene snapshot (optionally gated to channels). */
function collectSnapshotReasons(
  scene: SiglusRenderScene,
  out: Set<SiglusContinuousFrameReason>,
): void {
  if (!scene || !Array.isArray(scene.quads)) return;
  if (scene.quake?.active) out.add('quakes');
  const width = scene.width;
  const height = scene.height;
  const visit = (quad: SiglusRenderQuad): void => {
    const gate = snapshotQuadRenderGate(quad, width, height);
    if (!gate.visible) return;
    if (gate.clipEmpty) {
      const keys = Object.keys(quad.events ?? {});
      if (keys.some((key) => key.startsWith('dstClip:'))) out.add('intEvents');
      return;
    }
    const events = Object.keys(quad.events ?? {});
    const eventKeys = events.filter((key) => {
      if (gate.alphaZero) return intEventKind(key) === 'alpha';
      if (gate.offstage) return snapshotEventKeysAffectVisibility(key);
      if (gate.sourceClipEmpty || gate.unrendered) {
        return intEventKind(key) === 'pattern' || key.startsWith('sourceClip:');
      }
      return true;
    });
    if (eventKeys.length > 0) out.add('intEvents');
    const weatherActive =
      !!quad.weather &&
      quad.weather.mode !== 0 &&
      (quad.weather.particles === undefined || quad.weather.particles.length > 0);
    if (weatherActive && !gate.alphaZero && !gate.unrendered) out.add('weather');
    const patternActive =
      !!quad.patternCycle && quad.patternCycle.count > 1 && quad.patternCycle.duration > 0;
    if (patternActive && !gate.alphaZero) {
      out.add('patternCycle');
    }
    const gan = quad.gan;
    const ganActive = !!gan && gan.duration > 0 && (gan.loop || gan.elapsed < gan.duration);
    if (ganActive && !(gate.offstage && !gate.unrendered)) {
      out.add('gan');
    }
    if (quad.quake?.active && !gate.alphaZero) out.add('quakes');
    for (const child of quad.children ?? []) visit(child);
  };
  for (const quad of scene.quads) visit(quad);
}

/**
 * True while an evaluated snapshot can still change: a live intEvent
 * current on any rendered quad, weather, a looping pattern cycle, GAN
 * playback (looping, or finite with elapsed < duration when frame
 * tables were known), or an active quake (scene-level or per-quad).
 */
export function siglusRenderSceneNeedsContinuousFrames(
  scene: SiglusRenderScene | null | undefined,
): boolean {
  if (!scene || !Array.isArray(scene.quads)) return false;
  const reasons = new Set<SiglusContinuousFrameReason>();
  collectSnapshotReasons(scene, reasons);
  return reasons.size > 0;
}

function continuousStageEffectSlot(key: string, excallAllocated?: boolean): boolean {
  // Screen slots 70.* apply to every record (screen pass caller 0x620040),
  // ranged 38.* gate per record at 0x61fe60..0x61fead, and EXCALL 65.1.*
  // front slots only while [0xae1a54]+0x868 is set (gate 0x62036b).
  // 37.* / 65.2.* back slots never reach the presenter's front compose.
  if (key.startsWith('70.') || key.startsWith('38.')) return true;
  if (key.startsWith('65.1.')) return excallAllocated !== false;
  return false;
}

function collectContextReasons(
  context: SiglusContinuousFrameContext,
  now: number,
  out: Set<SiglusContinuousFrameReason>,
): void {
  if (siglusWipeNeedsContinuousFrames(context.wipe, now)) out.add('wipe');
  if (siglusQuakesNeedContinuousFrames(context.quakes, now)) out.add('quakes');
  for (const [key, slot] of context.stageEffects ?? []) {
    if (!continuousStageEffectSlot(key, context.excallAllocated)) continue;
    if (
      (key.startsWith('38.') || key.startsWith('65.1.')) &&
      context.referencedOrderLayers &&
      context.referencedOrderLayers.length > 0
    ) {
      // Native ranged gate 0x61fe60..0x61fea0: signed inclusive
      // (order, layer) interval [startOrder/startLayer,
      // endOrder/endLayer] (props 28/33..29/34).
      const startOrder = slot.props?.get(28) ?? 0;
      const endOrder = slot.props?.get(29) ?? 0;
      const startLayer = slot.props?.get(33) ?? -2147483648;
      const endLayer = slot.props?.get(34) ?? 2147483647;
      const inRange = context.referencedOrderLayers.some(
        ([order, layer]) =>
          (order > startOrder || (order === startOrder && layer >= startLayer)) &&
          (order < endOrder || (order === endOrder && layer <= endLayer)),
      );
      if (!inRange) continue;
    }
    for (const event of slot.events?.values() ?? []) {
      if (siglusIntEventNeedsContinuousFrames(event, now)) {
        out.add('stageEffects');
        break;
      }
    }
  }
  for (const event of context.effectEvents ?? []) {
    if (siglusIntEventNeedsContinuousFrames(event, now)) {
      out.add('effectEvents');
      break;
    }
  }
  for (const [slot, source] of context.masks ?? []) {
    if (
      ((source.xEvent && siglusIntEventNeedsContinuousFrames(source.xEvent, now)) ||
        (source.yEvent && siglusIntEventNeedsContinuousFrames(source.yEvent, now))) &&
      maskSlotReferenced(context, slot)
    ) {
      out.add('masks');
      break;
    }
  }
}

function maskSlotReferenced(context: SiglusContinuousFrameContext, slot: number): boolean {
  const referenced = (context as {readonly referencedMaskSlots?: ReadonlySet<number>})
    .referencedMaskSlots;
  // Undefined means no object list was supplied (conservative legacy rule,
  // preserving context-only predicate callers).
  return !referenced || referenced.has(slot);
}

function objectCandidates(
  objects: Iterable<DrawObject> | ReadonlyMap<number, DrawObject> | DrawObject | null | undefined,
): DrawObject[] {
  if (!objects) return [];
  if (Array.isArray(objects)) return [...objects];
  if (typeof objects === 'object') {
    const candidate = objects as {
      values?: unknown;
      get?: unknown;
      [Symbol.iterator]?: unknown;
    };
    if (
      typeof candidate.values === 'function' &&
      typeof candidate.get === 'function' &&
      typeof candidate[Symbol.iterator] === 'function'
    ) {
      return [...(objects as ReadonlyMap<number, DrawObject>).values()];
    }
    if (typeof candidate[Symbol.iterator] === 'function') {
      return [...(objects as Iterable<DrawObject>)];
    }
    return [objects as DrawObject];
  }
  return [];
}

function collectReferencedMaskSlots(
  objects: Iterable<DrawObject> | ReadonlyMap<number, DrawObject> | DrawObject | null | undefined,
  scene: SiglusContinuousFrameScene,
): ReadonlySet<number> | undefined {
  const roots = objectCandidates(objects);
  const sceneIsSnapshot =
    !!scene && typeof scene === 'object' && Array.isArray((scene as SiglusRenderScene).quads);
  const sceneQuads = sceneIsSnapshot ? (scene as SiglusRenderScene).quads : [];
  if (roots.length === 0 && sceneQuads.length === 0) return undefined;
  const slots = new Set<number>();
  const visitObject = (object: DrawObject): void => {
    if (!object || typeof object !== 'object' || object.visible === false) return;
    if (object.mask !== undefined) slots.add(object.mask);
    for (const child of object.children?.values() ?? []) visitObject(child);
  };
  for (const root of roots) visitObject(root);
  const visitQuad = (quad: SiglusRenderQuad): void => {
    if (!quad || quad.visible === false) return;
    if (quad.mask) slots.add(quad.mask.slot);
    for (const child of quad.children ?? []) visitQuad(child);
  };
  for (const quad of sceneQuads) visitQuad(quad);
  return slots;
}

function collectRenderedOrderLayers(
  roots: DrawObject[],
  snapshot: SiglusRenderScene | undefined,
): readonly (readonly [number, number])[] | undefined {
  const layers: (readonly [number, number])[] = [];
  const visitObject = (object: DrawObject): void => {
    if (!object || typeof object !== 'object' || object.visible === false) return;
    layers.push([object.order ?? 0, object.layer ?? 0]);
    for (const child of object.children?.values() ?? []) visitObject(child);
  };
  for (const root of roots) visitObject(root);
  const visitQuad = (quad: SiglusRenderQuad): void => {
    if (!quad || quad.visible === false) return;
    layers.push([quad.order ?? 0, quad.layer ?? 0]);
    for (const child of quad.children ?? []) visitQuad(child);
  };
  for (const quad of snapshot?.quads ?? []) visitQuad(quad);
  return layers.length > 0 ? layers : undefined;
}

function sceneIsSnapshot(scene: SiglusContinuousFrameScene): scene is SiglusRenderScene {
  return !!scene && typeof scene === 'object' && Array.isArray((scene as SiglusRenderScene).quads);
}

/**
 * Pure diagnostic reason list: every channel that keeps the scene
 * needing continuous frames at `now`. Empty when the current present is
 * the settled final frame. The boolean predicates below are exact
 * wrappers over this collector.
 */
export function siglusSceneContinuousFrameReasons(
  objects: Iterable<DrawObject> | ReadonlyMap<number, DrawObject> | DrawObject | null | undefined,
  scene: SiglusContinuousFrameScene,
  now: number,
  context?: SiglusContinuousFrameContext,
): SiglusContinuousFrameReason[] {
  const at = Number(now);
  const reasons = new Set<SiglusContinuousFrameReason>();
  const snapshot = sceneIsSnapshot(scene) ? scene : undefined;
  const referencedMaskSlots = collectReferencedMaskSlots(objects, scene);
  const roots = objectCandidates(objects);
  const referencedOrderLayers = collectRenderedOrderLayers(roots, snapshot);
  const internalContext = {
    ...(referencedMaskSlots ? {referencedMaskSlots} : {}),
    ...(referencedOrderLayers ? {referencedOrderLayers} : {}),
  };
  const effectiveContext: SiglusContinuousFrameContext | undefined = context
    ? {...context, ...internalContext}
    : Object.keys(internalContext).length > 0
      ? internalContext
      : context;
  // A context passed as `scene` (legacy shape) is merged too.
  const sceneContext =
    !snapshot && scene && typeof scene === 'object'
      ? (scene as SiglusContinuousFrameContext)
      : undefined;
  if (effectiveContext) {
    collectContextReasons(effectiveContext, at, reasons);
  }
  if (sceneContext) {
    const merged: SiglusContinuousFrameContext = {
      ...sceneContext,
      ...internalContext,
    };
    collectContextReasons(merged, at, reasons);
  }
  if (snapshot) collectSnapshotReasons(snapshot, reasons);
  if (!Number.isFinite(at)) return [...reasons];
  const width = effectiveContext?.width ?? snapshot?.width;
  const height = effectiveContext?.height ?? snapshot?.height;
  for (const object of roots) {
    if (!object || object.visible === false) continue;
    if (!treeHasRawReasons(object, at, effectiveContext?.ganSequences)) continue;
    try {
      const quad = evaluateSiglusObjectFrame(object, at, {
        ...(effectiveContext?.ganSequences ? {ganSequences: effectiveContext.ganSequences} : {}),
        ...(typeof width === 'number' && width > 0 ? {width} : {}),
        ...(typeof height === 'number' && height > 0 ? {height} : {}),
      });
      const visit = (node: DrawObject, evaluated: SiglusRenderQuad | undefined): void => {
        if (!node || typeof node !== 'object' || node.visible === false) return;
        if (evaluated && evaluated.visible === false) return;
        const entries = rawObjectReasons(node, at, effectiveContext?.ganSequences);
        const gate = rawQuadRenderGate(node, evaluated, at, width, height);
        if (!gate.visible) return;
        if (gate.clipEmpty) {
          if (hasLiveClipChannel(node, at)) reasons.add('intEvents');
          return;
        }
        for (const entry of rawReasonsNeedFrames(entries, gate, node)) reasons.add(entry.reason);
        const children = orderedChildEntries(node);
        for (const [index, [, child]] of children.entries()) {
          visit(child, evaluated?.children?.[index]);
        }
      };
      visit(object, quad);
    } catch {
      // A malformed object falls back to the raw channel check (never
      // throws from the predicate).
      const raw = rawObjectReasons(object, at, effectiveContext?.ganSequences);
      for (const entry of raw) reasons.add(entry.reason);
    }
  }
  return [...reasons];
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
  return siglusSceneContinuousFrameReasons(objects, scene, now, context).length > 0;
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

export function nowOf(state: SiglusDisplayWebGlState): number {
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

/**
 * Deferred DOM descriptor for a GL-owned sprite placeholder: the
 * compositor skips wrapper styles/filters/clips/WAAPI/transforms while
 * the GPU owns the sprite and stores a one-shot callback here that
 * rebuilds them before the canvas is painted back on DOM fallback
 * (context loss, failed present, DOM wipe/quake). Background
 * placeholders have no descriptor and keep their pre-sized styles.
 */
const skippedDomPrepares = new WeakMap<HTMLElement, () => void>();

/** Record that `element`'s sprite/background paint was skipped for GL. */
export function siglusRegisterWebGlSkippedGraphic(
  element: HTMLElement,
  graphic: Graphic,
  prepare?: () => void,
): void {
  if (!element || !graphic) return;
  skippedDomGraphics.set(element, graphic);
  if (prepare) skippedDomPrepares.set(element, prepare);
}

/** True while `element` is a skipped placeholder not yet painted. */
export function siglusHasWebGlSkippedGraphic(element: HTMLElement): boolean {
  return !!element && skippedDomGraphics.has(element);
}

/**
 * Marker token for an unnamed rect placeholder. The DOM compositor
 * writes the empty object name into `data-siglus-webgl-sprite`, so
 * the rect frame Graphic plus the root stage-slot dataset tags
 * (order/layer/objectId, applied by tagStageSlot) identify the exact
 * GPU-drawn rect. Persisting the token on the element keeps later
 * present/fallback cycles hide/restore-capable after the skipped
 * graphic has been painted back once.
 */
function rectMarkerTokenForElement(
  element: HTMLElement,
  graphic: Graphic | undefined,
): string | undefined {
  const dataset = element.dataset;
  if (!dataset) return undefined;
  if (dataset.siglusWebglRectToken) return dataset.siglusWebglRectToken;
  if (!graphic) return undefined;
  const drawOrder = dataset.siglusDrawOrder;
  const drawLayer = dataset.siglusDrawLayer;
  const objectId = dataset.siglusObjectId;
  const token = siglusWebGlRectMarkerToken(
    graphic,
    drawOrder !== undefined ? Number(drawOrder) : undefined,
    drawLayer !== undefined ? Number(drawLayer) : undefined,
    objectId !== undefined ? Number(objectId) : undefined,
  );
  if (token) dataset.siglusWebglRectToken = token;
  return token;
}

function paintSkippedGraphic(element: HTMLElement, graphic: Graphic): boolean {
  if (!skippedDomGraphics.has(element)) return false;
  // A placeholder in a detached (still-building or discarded) page
  // keeps its registration until it is actually presented.
  if ((element as {isConnected?: unknown}).isConnected === false) return false;
  try {
    if (!element.dataset?.siglusWebglSprite) rectMarkerTokenForElement(element, graphic);
    const prepare = skippedDomPrepares.get(element);
    if (prepare) prepare();
    const canvas = document.createElement('canvas');
    canvas.width = graphic.width;
    canvas.height = graphic.height;
    canvas.style.position = 'absolute';
    canvas.style.left = '0';
    canvas.style.top = '0';
    canvas.style.pointerEvents = 'none';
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
  skippedDomPrepares.delete(element);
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
    const name = element.dataset?.siglusWebglSprite ?? '';
    const graphic = skippedDomGraphics.get(element);
    const token =
      name ||
      (graphic
        ? rectMarkerTokenForElement(element, graphic)
        : (element.dataset?.siglusWebglRectToken ?? ''));
    const glOwns = hide && !!token && drawnNames.has(token);
    if (!glOwns) {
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
// Exported for display-webgl-wipes.ts, whose session drive schedules
// the same dirty-driven loop while a GPU wipe composites.
export function startWebGlFrameLoop(state: SiglusDisplayWebGlState): void {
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
    continuousReasons: Object.freeze({...(state.webglContinuousReasons ?? {})}),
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
