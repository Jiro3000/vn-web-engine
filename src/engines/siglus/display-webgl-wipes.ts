/**
 * Live GPU wipe session orchestration for the Siglus presenter,
 * extracted from display-webgl.ts (which re-exports every symbol
 * here, so existing display-webgl.js / display.js imports are
 * unchanged).
 *
 * A live wipe session owns one acquired front/back FBO pair: the
 * outgoing stage renders into `back`, the incoming stage into
 * `front` (the WebGL analogue of the native page swap at 0x616060).
 * Each rAF tick re-captures the incoming page (so animated front
 * objects and mid-wipe `refreshObjects` stay live) and composites
 * one `presentFrame` at the tick timestamp — wipe progress from
 * `siglusWipeStateAt` (startTime seed `mov eax, [ecx+0x2c]` at
 * 0x630f54, duration test `cmp dword ptr [ecx+0x30], 0` at 0x630f6c,
 * speed dispatch on `[ecx+4]` at 0x630f8d, finish gate `sub`/`js` at
 * 0x630ff1) and live quakes (display-webgl-quakes.ts) evaluated at
 * that same timestamp. The session promise resolves exactly once:
 * natural finish, `finishWipe`, abort, disposal, or context loss.
 * Unsupported requests (no presenter, DOM wipe stub present,
 * instant/zero duration, unresolvable mask, unsupported quake,
 * capture failure) return undefined and leave the DOM transition
 * untouched.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3, verified with
 * `/usr/bin/objdump -d --x86-asm-syntax=intel` at 0x616060 (page
 * swap), 0x630f54 (startTime seed), 0x630f6c (duration test),
 * 0x630f8d (speed dispatch) and 0x630ff1 (finish gate).
 */

import type {DrawObject, Graphic} from './object-events.js';
import type {CustomMaskWipe, FanWipe} from './wipe.js';
import {
  partitionSiglusHybridZOrder,
  renderWebGlSceneInternal,
  siglusIsGlOwnedForHybridBarrier,
  siglusPresentWebGlScene,
  siglusStageObjectHasVisualContent,
  siglusWebGlAdjustedNow,
  startWebGlFrameLoop,
  syncWebGlDomVisibility,
  type SiglusDisplayWebGlState,
  type SiglusWebGlPresenter,
} from './display-webgl.js';
import {siglusResolveWebGlLiveQuakes} from './display-webgl-quakes.js';
import {
  SiglusWebGl2WipePresenter,
  siglusMaskWipeSource,
  siglusWipeResolveMask,
  siglusWipeSourceForNativeType,
  siglusWipeStateAt,
  type SiglusWipeClockSpec,
  type SiglusWipeSource,
  type SiglusWipeStagePair,
} from './webgl/wipes.js';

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
    // Native progress leaf finish gate (0x630ff1 `sub` / `js`): the
    // transition is settled once elapsed reaches duration or duration is
    // nonpositive, regardless of a stale finished flag.
    // prettier-ignore
    return (
      !candidate.finished &&
      candidate.duration > 0 &&
      candidate.elapsed < candidate.duration
    );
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
    if ('values' in fan) {
      const mask = fan as CustomMaskWipe;
      // Native procedural masks carry the originating wipe type/options
      // metadata from `proceduralWipeMask` (the command-router caches the
      // mask object). Rebuild a procedural source so the live GPU path
      // keeps the exact option slots/device level instead of flattening
      // them into a bare custom mask; hand-built / G00 masks remain custom.
      if (
        mask.nativeType !== undefined &&
        Number.isFinite(mask.nativeType) &&
        (mask.nativeOptions === undefined || Array.isArray(mask.nativeOptions))
      ) {
        return siglusWipeSourceForNativeType(
          mask.nativeType,
          mask.nativeOptions ?? [],
          undefined,
          mask.nativeDeviceLevel ?? 1,
        );
      }
    }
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
  if (existing) return existing.isDisposed ? undefined : existing;
  // Reuse a context-lost presenter while it is invalidated: creating a
  // replacement would overwrite the reference and leak the old
  // instance's canvas listeners. Callers gate on `contextLost` and
  // recover the same instance lazily after `webglcontextrestored`.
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
export function driveSiglusWebGlWipeFrame(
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
/**
 * Compact signature of the visible DOM-surface visuals (DOM-owned objects and
 * visual hybrid-fallback sprites) on a stage page. When outgoing and incoming
 * pages have identical DOM-surface overlays (both empty on pure GL scenes, or
 * unchanged persistent `wipeCopy` chrome like a sidebar/toast above the stage),
 * a GPU wipe cleanly transitions all GL sprites below the barrier. When the
 * DOM-surface visuals themselves change (title buttons, movies, DOM text, or
 * hybrid-fallback sprites appearing/changing), GPU wipe cannot blend the DOM
 * layer, so callers must fall back to the DOM wipe instead of snapping them.
 */
function siglusWipeDomSurfaceSignature(
  state: SiglusDisplayWebGlState,
  objects: readonly DrawObject[],
): string {
  const partition = partitionSiglusHybridZOrder(objects, (object) =>
    siglusIsGlOwnedForHybridBarrier(state, object, object.frames?.[object.pattern]),
  );
  if (!partition.hasBarrier) return '';
  const visuals: DrawObject[] = [];
  for (const obj of partition.domOwned) {
    if (siglusStageObjectHasVisualContent(obj)) visuals.push(obj);
  }
  for (const obj of partition.glAtOrAboveBarrier) {
    if (siglusStageObjectHasVisualContent(obj)) visuals.push(obj);
  }
  if (!visuals.length) return '';
  return visuals
    .map((obj) => {
      const tr = obj.transparency ?? 255;
      const rect = obj.rect
        ? `${obj.rect.left},${obj.rect.top},${obj.rect.right},${obj.rect.bottom},${obj.rect.r},${obj.rect.g},${obj.rect.b},${obj.rect.a}`
        : '';
      const text = obj.text ? `${obj.text.value}:${obj.text.size}:${obj.text.color ?? ''}` : '';
      const movie = obj.movie ? 'M' : '';
      const btn = obj.button ? `B${obj.button.group}:${obj.button.id}` : '';
      return `${obj.slotId ?? ''}|${obj.name}|${obj.pattern}|${obj.x}|${obj.y}|${obj.order ?? 0}|${obj.layer ?? 0}|${tr}|${text}|${movie}|${btn}|${rect}`;
    })
    .join('\n');
}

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
  const now = request.now ?? siglusWebGlAdjustedNow(state);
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
  if (
    siglusWipeDomSurfaceSignature(state, outgoingObjects) !==
    siglusWipeDomSurfaceSignature(state, incomingObjects)
  ) {
    return undefined;
  }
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
