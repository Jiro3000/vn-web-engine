/**
 * Unified dual-clock and master `requestAnimationFrame` loop for the
 * SiglusEngine runtime (`src/engines/siglus/`).
 *
 * Native SiglusEngine (`SiglusEngine.exe` `tnm_frame`) maintains a
 * single frame loop driving two monotonic millisecond domains:
 *   - **Real time** (`realNow`): unpaused wall-monotonic time used by
 *     EXCALL (`65.*`) / system layers, play-time accounting, cursor
 *     idle hide, input sampling, and debug/history throttling.
 *   - **Game / stage time** (`gameNow`): pausable stage time that
 *     freezes while modal EXCALL menus or `time_stop` hold the stage,
 *     used by all main-stage (`37.*` / `38.*` / `70.*`) object events,
 *     wipes, quakes, masks, weather, stage screen effects, world
 *     camera events, non-real frame actions/counters, text reveal,
 *     timed waits, save/restore rebasing, and WebGL2 hit-testing.
 *
 * Every other module in `src/engines/siglus/` MUST obtain timestamps
 * and frame ticks through this module (enforced by
 * `tools/siglus-contract-audit.mjs --strict`): no raw
 * `performance.now()` or raw `requestAnimationFrame()` calls exist
 * outside `clock.ts`.
 */

export interface SiglusClockState {
  clock?: SiglusClock;
  frameLoop?: SiglusFrameLoop;
  display?: SiglusClockState;
  presenterNow?: () => number;
  webglNow?: () => number;
  webglPausedAt?: number;
  webglPauseOffset?: number;
  webglRequestAnimationFrame?: (callback: (time: number) => void) => number;
  webglCancelAnimationFrame?: (handle: number) => void;
}

export interface SiglusFrameTick {
  /** Unpaused monotonic host timestamp for this frame (ms). */
  readonly realNow: number;
  /** Pause-adjusted stage timestamp for this frame (ms). */
  readonly gameNow: number;
  /** Whether the stage clock is currently frozen. */
  readonly paused: boolean;
}

/**
 * Per-frame callback registered on {@link SiglusFrameLoop}. Returning
 * `false` automatically unsubscribes the entry; returning `void` or
 * `true` keeps it subscribed for subsequent frames.
 */
export type SiglusFrameSubscriber = (tick: SiglusFrameTick) => boolean | void;

export interface SiglusFrameSubscriptionOptions {
  /**
   * Optional deduplication key: registering a second callback with
   * the same key replaces the previous entry without duplicating work.
   */
  readonly key?: string;
  /**
   * When true, the callback is skipped while the stage clock is
   * paused and resumes automatically when the stage unpauses.
   */
  readonly pauseWithGame?: boolean;
}

type FrameRequestFn = (callback: (time: number) => void) => number;
type FrameCancelFn = (handle: number) => void;

interface HostFrameTarget {
  requestAnimationFrame?: FrameRequestFn;
  cancelAnimationFrame?: FrameCancelFn;
}

/**
 * Single raw monotonic millisecond read for the Siglus engine.
 * Prefer {@link siglusGameNow} / {@link siglusRealNow} /
 * {@link siglusClockNow} whenever a display or player state is in
 * scope; use `siglusRawNow()` only for pure helper default arguments.
 */
export function siglusRawNow(): number {
  const scope = globalThis as {performance?: {now(): number}};
  return scope.performance?.now?.() ?? Date.now();
}

function unwrapClockHost(host?: SiglusClockState | null): SiglusClockState | undefined {
  if (!host || typeof host !== 'object') return undefined;
  return host.display && typeof host.display === 'object' ? host.display : host;
}

function hasOwnOrProtoKey(obj: object, key: string): boolean {
  return key in obj;
}

function readRawFromHost(target?: SiglusClockState): number {
  if (target && hasOwnOrProtoKey(target, 'webglNow') && typeof target.webglNow === 'function') {
    return target.webglNow();
  }
  return siglusRawNow();
}

function readGameFromTarget(target?: SiglusClockState, raw?: number): number {
  const value = raw ?? readRawFromHost(target);
  if (!target) return value;
  const offset =
    hasOwnOrProtoKey(target, 'webglPauseOffset') && typeof target.webglPauseOffset === 'number'
      ? target.webglPauseOffset
      : 0;
  const pausedAt =
    hasOwnOrProtoKey(target, 'webglPausedAt') && typeof target.webglPausedAt === 'number'
      ? target.webglPausedAt
      : undefined;
  return pausedAt === undefined ? value - offset : pausedAt - offset;
}

function hasSiglusClock(target?: SiglusClockState): target is SiglusClockState & {clock: SiglusClock} {
  if (!target || !hasOwnOrProtoKey(target, 'clock')) return false;
  const candidate = target.clock;
  return Boolean(
    candidate &&
      typeof candidate === 'object' &&
      typeof (candidate as {gameNow?: unknown}).gameNow === 'function' &&
      typeof (candidate as {realNow?: unknown}).realNow === 'function',
  );
}

/**
 * Read the unpaused monotonic clock (EXCALL / system / input /
 * play-time domain). Honours an injected `webglNow` test clock when
 * present on the display or host state.
 */
export function siglusRealNow(host?: SiglusClockState | null): number {
  const target = unwrapClockHost(host);
  if (hasSiglusClock(target)) return target.clock.realNow();
  return readRawFromHost(target);
}

/**
 * Read the pausable stage / game clock (main-stage objects, wipes,
 * quakes, masks, weather, stage effects, world cameras, non-real
 * frame actions, text reveal, waits, save/restore, WebGL2 hit-test).
 *
 * Plain test hosts that supply `presenterNow()` without a `SiglusClock`
 * are respected automatically; `SiglusDisplay` instances carry a
 * `SiglusClock` so calling from `SiglusDisplay.presenterNow()` hits
 * `clock.gameNow()` directly and never recurses.
 */
export function siglusGameNow(host?: SiglusClockState | null, raw?: number): number {
  if (!host || typeof host !== 'object') return raw ?? siglusRawNow();
  if (hasOwnOrProtoKey(host, 'display') && host.display && typeof host.display === 'object') {
    const d = host.display;
    if (hasSiglusClock(d)) return d.clock.gameNow(raw);
    if (raw === undefined && hasOwnOrProtoKey(d, 'presenterNow') && typeof d.presenterNow === 'function') {
      return d.presenterNow();
    }
    return readGameFromTarget(d, raw);
  }
  if (hasSiglusClock(host)) return host.clock.gameNow(raw);
  if (raw === undefined && hasOwnOrProtoKey(host, 'presenterNow') && typeof host.presenterNow === 'function') {
    return host.presenterNow();
  }
  return readGameFromTarget(host, raw);
}

/** Select the real-time or game-time domain from a single host handle. */
export function siglusClockNow(host?: SiglusClockState | null, realTime = false): number {
  return realTime ? siglusRealNow(host) : siglusGameNow(host);
}

/** True while the stage/game clock on `host` is frozen. */
export function siglusIsClockPaused(host?: SiglusClockState | null): boolean {
  const target = unwrapClockHost(host);
  if (!target) return false;
  if (hasSiglusClock(target)) return target.clock.paused;
  return hasOwnOrProtoKey(target, 'webglPausedAt') && target.webglPausedAt !== undefined;
}

/**
 * Freeze or unfreeze the stage clock on `host` (idempotent, never
 * throws). Keeps `webglPausedAt` / `webglPauseOffset` in sync on the
 * target state and notifies the master {@link SiglusFrameLoop}.
 */
export function siglusSetClockPaused(
  host: SiglusClockState | null | undefined,
  paused: boolean,
): void {
  const target = unwrapClockHost(host);
  if (!target) return;
  try {
    if (paused) {
      target.webglPausedAt ??= readRawFromHost(target);
    } else if (target.webglPausedAt !== undefined) {
      const span = readRawFromHost(target) - target.webglPausedAt;
      if (Number.isFinite(span) && span > 0) {
        target.webglPauseOffset = (target.webglPauseOffset ?? 0) + span;
      }
      target.webglPausedAt = undefined;
    }
    target.frameLoop?.onPauseChange(paused);
  } catch {
    // A failing clock source must not break the scene pause itself.
  }
}

/**
 * Unified dual-clock facade backed directly by a {@link SiglusClockState}
 * (`webglNow`, `webglPausedAt`, `webglPauseOffset`) so direct field
 * inspection/injection in tests and runtime clock reads stay in lockstep.
 */
export class SiglusClock {
  private readonly host: SiglusClockState;

  constructor(host: SiglusClockState = {}) {
    this.host = host;
  }

  get paused(): boolean {
    return this.host.webglPausedAt !== undefined;
  }

  realNow(): number {
    return readRawFromHost(this.host);
  }

  gameNow(raw?: number): number {
    return readGameFromTarget(this.host, raw);
  }

  now(realTime = false): number {
    return realTime ? this.realNow() : this.gameNow();
  }

  setPaused(paused: boolean): void {
    siglusSetClockPaused(this.host, paused);
  }
}

/** Return (or lazily attach) the canonical {@link SiglusClock} for `host`. */
export function siglusClockOf(host: SiglusClockState): SiglusClock {
  const target = unwrapClockHost(host) ?? host;
  if (hasSiglusClock(target)) return target.clock;
  const created = new SiglusClock(target);
  target.clock = created;
  return created;
}

function resolveRequestFrame(host?: SiglusClockState | HostFrameTarget | null): FrameRequestFn | undefined {
  const target =
    host && typeof host === 'object' && 'display' in host && host.display && typeof host.display === 'object'
      ? host.display
      : host;
  if (target && typeof target === 'object') {
    if ('webglRequestAnimationFrame' in target && typeof target.webglRequestAnimationFrame === 'function') {
      return target.webglRequestAnimationFrame;
    }
    if ('requestAnimationFrame' in target && typeof target.requestAnimationFrame === 'function') {
      return (cb) => target.requestAnimationFrame!(cb);
    }
  }
  const scope = globalThis as {requestAnimationFrame?: unknown};
  return typeof scope.requestAnimationFrame === 'function'
    ? (scope.requestAnimationFrame as FrameRequestFn)
    : undefined;
}

function resolveCancelFrame(host?: SiglusClockState | HostFrameTarget | null): FrameCancelFn | undefined {
  const target =
    host && typeof host === 'object' && 'display' in host && host.display && typeof host.display === 'object'
      ? host.display
      : host;
  if (target && typeof target === 'object') {
    if ('webglCancelAnimationFrame' in target && typeof target.webglCancelAnimationFrame === 'function') {
      return target.webglCancelAnimationFrame;
    }
    if ('cancelAnimationFrame' in target && typeof target.cancelAnimationFrame === 'function') {
      return (handle) => target.cancelAnimationFrame!(handle);
    }
  }
  const scope = globalThis as {cancelAnimationFrame?: unknown};
  return typeof scope.cancelAnimationFrame === 'function'
    ? (scope.cancelAnimationFrame as FrameCancelFn)
    : undefined;
}

/** True when a host `requestAnimationFrame` function is available. */
export function siglusHasAnimationFrame(host?: SiglusClockState | null): boolean {
  return resolveRequestFrame(host) !== undefined;
}

interface FrameEntry {
  readonly fn: SiglusFrameSubscriber;
  readonly pauseWithGame: boolean;
}

/**
 * Single master `requestAnimationFrame` pump shared by every active
 * Siglus subsystem (WebGL2 presenter, GPU/DOM wipes, masks, DOM color
 * filters, screen effects, message slide, weather, page shortcuts).
 *
 * Guarantees:
 * - At most ONE live `requestAnimationFrame` request per display.
 * - Zero `rAF` scheduling when idle (0 active runnable subscribers).
 * - Every subscriber invoked in a frame receives the same unified
 *   `{realNow, gameNow, paused}` timestamp snapshot.
 * - `dispose()` tears down every subscriber and cancels the single
 *   frame handle in one call.
 */
export class SiglusFrameLoop {
  private readonly host: SiglusClockState;
  private readonly subscribers = new Map<string | symbol, FrameEntry>();
  private rafHandle?: number;
  private disposed = false;

  constructor(host: SiglusClockState = {}) {
    this.host = host;
  }

  get activeCount(): number {
    return this.subscribers.size;
  }

  get running(): boolean {
    return this.rafHandle !== undefined;
  }

  has(key: string): boolean {
    return this.subscribers.has(key);
  }

  subscribe(
    fn: SiglusFrameSubscriber,
    options: SiglusFrameSubscriptionOptions = {},
  ): () => void {
    if (this.disposed) return () => {};
    const token: string | symbol = options.key ?? Symbol('siglus-frame');
    const entry: FrameEntry = {
      fn,
      pauseWithGame: Boolean(options.pauseWithGame),
    };
    this.subscribers.set(token, entry);
    this.ensureScheduled();
    return () => {
      if (this.subscribers.get(token) !== entry) return;
      this.subscribers.delete(token);
      if (!this.hasRunnableSubscriber()) this.cancelScheduled();
    };
  }

  unsubscribeKey(key: string): void {
    if (!this.subscribers.delete(key)) return;
    if (!this.hasRunnableSubscriber()) this.cancelScheduled();
  }

  onPauseChange(paused: boolean): void {
    if (this.disposed) return;
    if (paused) {
      if (!this.hasRunnableSubscriber()) this.cancelScheduled();
    } else if (this.hasRunnableSubscriber()) {
      this.ensureScheduled();
    }
  }

  /**
   * Execute one unified frame tick synchronously. Called by the
   * master `rAF` callback in production, and directly by headless or
   * unit tests for deterministic frame stepping.
   */
  step(rawOverride?: number): void {
    this.rafHandle = undefined;
    if (this.disposed || this.subscribers.size === 0) return;
    const realNow = rawOverride ?? siglusRealNow(this.host);
    const gameNow = siglusGameNow(this.host, realNow);
    const paused = siglusIsClockPaused(this.host);
    const tick: SiglusFrameTick = {realNow, gameNow, paused};
    for (const [token, entry] of [...this.subscribers.entries()]) {
      if (this.subscribers.get(token) !== entry) continue;
      if (paused && entry.pauseWithGame) continue;
      let keep: boolean | void = undefined;
      try {
        keep = entry.fn(tick);
      } catch {
        keep = false;
      }
      if (keep === false && this.subscribers.get(token) === entry) {
        this.subscribers.delete(token);
      }
    }
    if (!this.disposed && this.hasRunnableSubscriber()) {
      this.ensureScheduled();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.subscribers.clear();
    this.cancelScheduled();
  }

  private hasRunnableSubscriber(): boolean {
    if (this.subscribers.size === 0) return false;
    const paused = siglusIsClockPaused(this.host);
    if (!paused) return true;
    for (const entry of this.subscribers.values()) {
      if (!entry.pauseWithGame) return true;
    }
    return false;
  }

  private ensureScheduled(): void {
    if (this.disposed || this.rafHandle !== undefined || !this.hasRunnableSubscriber()) return;
    const requestFrame = resolveRequestFrame(this.host);
    if (!requestFrame) return;
    try {
      this.rafHandle = requestFrame(() => {
        this.step();
      });
    } catch {
      this.rafHandle = undefined;
    }
  }

  private cancelScheduled(): void {
    if (this.rafHandle === undefined) return;
    const handle = this.rafHandle;
    this.rafHandle = undefined;
    try {
      resolveCancelFrame(this.host)?.(handle);
    } catch {
      // A host cancel that throws must not break teardown.
    }
  }
}

/** Return (or lazily attach) the master {@link SiglusFrameLoop} for `host`. */
export function siglusFrameLoopOf(host: SiglusClockState): SiglusFrameLoop {
  const target = unwrapClockHost(host) ?? host;
  if (!target.frameLoop) target.frameLoop = new SiglusFrameLoop(target);
  return target.frameLoop;
}

/**
 * Subscribe a per-frame callback to `host`'s master frame loop, or
 * fall back to a self-contained single-loop driver when invoked by a
 * standalone helper without a display/player host (e.g. unit tests).
 */
export function siglusSubscribeFrame(
  host: SiglusClockState | null | undefined,
  fn: SiglusFrameSubscriber,
  options: SiglusFrameSubscriptionOptions = {},
): () => void {
  if (host && typeof host === 'object') {
    return siglusFrameLoopOf(host).subscribe(fn, options);
  }
  const requestFrame = resolveRequestFrame(undefined);
  if (!requestFrame) return () => {};
  let active = true;
  let handle: number | undefined;
  const pump = (): void => {
    handle = undefined;
    if (!active) return;
    const now = siglusRawNow();
    let keep: boolean | void = undefined;
    try {
      keep = fn({realNow: now, gameNow: now, paused: false});
    } catch {
      keep = false;
    }
    if (keep === false || !active) {
      active = false;
      return;
    }
    try {
      handle = requestFrame(pump);
    } catch {
      active = false;
    }
  };
  try {
    handle = requestFrame(pump);
  } catch {
    active = false;
  }
  return () => {
    active = false;
    if (handle !== undefined) {
      const id = handle;
      handle = undefined;
      try {
        resolveCancelFrame(undefined)?.(id);
      } catch {
        // Ignore cancel errors during cleanup.
      }
    }
  };
}

/** Schedule a single one-shot callback on the next animation frame. */
export function siglusScheduleNextFrame(
  callback: () => void,
  hostOrWindow?: SiglusClockState | HostFrameTarget | null,
): () => void {
  const requestFrame = resolveRequestFrame(hostOrWindow);
  if (!requestFrame) return () => {};
  let active = true;
  let handle: number | undefined;
  try {
    handle = requestFrame(() => {
      handle = undefined;
      if (active) callback();
    });
  } catch {
    active = false;
  }
  return () => {
    active = false;
    if (handle !== undefined) {
      const id = handle;
      handle = undefined;
      try {
        resolveCancelFrame(hostOrWindow)?.(id);
      } catch {
        // Ignore cancel errors during cleanup.
      }
    }
  };
}

/** Cancel a raw legacy animation-frame handle (for test/compat seams). */
export function siglusCancelRawFrame(
  handle: number | undefined,
  hostOrWindow?: SiglusClockState | HostFrameTarget | null,
): void {
  if (!handle) return;
  try {
    resolveCancelFrame(hostOrWindow)?.(handle);
  } catch {
    // Ignore cancel errors during cleanup.
  }
}

/**
 * Pause-aware deadline scheduler: resolves `complete` once the chosen
 * clock domain (`gameNow` by default, or `realNow` when `realTime` is
 * true) has advanced by `milliseconds`. While `gameNow` is paused,
 * a game-time deadline waits instead of expiring behind a modal menu.
 */
export function siglusScheduleClockDeadline(
  host: SiglusClockState | null | undefined,
  milliseconds: number,
  complete: () => void,
  realTime = false,
): () => void {
  const delay = Math.max(0, milliseconds);
  const readNow = () => siglusClockNow(host, realTime);
  const deadline = readNow() + delay;
  let done = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let unsubFrame: (() => void) | undefined;

  const cancel = (): void => {
    done = true;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    unsubFrame?.();
    unsubFrame = undefined;
  };

  const finish = (): void => {
    if (done) return;
    cancel();
    complete();
  };

  const armTimer = (waitMs: number): void => {
    if (done || !Number.isFinite(waitMs)) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (done) return;
      const remaining = deadline - readNow();
      if (!realTime && siglusIsClockPaused(host)) {
        // A zero or already-due timer must not reveal text behind a modal.
        armTimer(Math.min(50, Math.max(16, remaining)));
      } else if (remaining <= 0) {
        finish();
      } else {
        armTimer(remaining);
      }
    }, waitMs);
  };

  if (delay === 0 && !(siglusIsClockPaused(host) && !realTime)) {
    armTimer(0);
    return cancel;
  }

  armTimer(delay);
  if (Number.isFinite(delay) && siglusHasAnimationFrame(host)) {
    unsubFrame = siglusSubscribeFrame(
      host,
      (tick) => {
        if (done) return false;
        const now = realTime ? tick.realNow : tick.gameNow;
        if (now >= deadline) {
          finish();
          return false;
        }
        return true;
      },
      {pauseWithGame: !realTime},
    );
  }
  return cancel;
}
