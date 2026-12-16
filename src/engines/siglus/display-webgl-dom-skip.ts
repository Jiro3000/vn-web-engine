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
import type {SiglusObjectMaskEntry} from './display-masks.js';
import {
  objectGanElapsed,
  type DrawObject,
  type Graphic,
  type ObjectIntEvent,
  type ScreenEffectState,
} from './object-events.js';
import type {RangedEffect, SiglusStageEffectSlot} from './screen-effects.js';
import {siglusGanSequenceKey} from './webgl/frame-clock.js';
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
import {SIGLUS_WEBGL_BACKGROUND_NAME} from './display-webgl-zorder.js';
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
