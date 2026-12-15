/**
 * Display quake / screen-shake state and math, extracted from display.ts.
 *
 * Native reference: anemoi SiglusEngine.exe (Siglus 1.1.141.3), verified
 * with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - quake struct init leaf 0x60a1e0: type [this+0xa0] = -1, dir [this+0xa4],
 *   power [this+0xa8], elapsed [this+0xac], period [this+0xb0],
 *   ending flag [this+0xb4] = 0, end_elapsed [this+0xb8] = 0,
 *   end_duration [this+0xbc] = 0, cycles [this+0xc0] = 0,
 *   decay cycles (end_cnt) [this+0xc4] = 0, centre_x/y [this+0xc8]/[this+0xcc],
 *   begin/end_order [this+0xd0]/[this+0xd4], outputs x/y/zoom_permille
 *   [this+0xd8]/[this+0xdc]/[this+0xe0] = 0/0/1000.
 * - end leaf 0x60a2a0: [this+0xb4] = 1, [this+0xb8] = 0, [this+0xbc] = arg;
 *   arg == 0 (test at 0x60a2c0) re-runs init 0x60a1e0 immediately.
 * - wait leaf 0x60a2d0 copies the 0x25-dword struct into a wait request.
 * - calc leaf 0x60a3a0 (below), handler 0x54ea00 (start branches store
 *   type/period/cycles/decay at 0x54ed1d..0x54ed43, [this+0xa0] = 0/1/2;
 *   op 8 end at 0x54ea99..0x54eabd calls 0x60a2a0; op 9 check at
 *   0x54eaed..0x54eb15; ops 10/11 wait at 0x54eac7..0x54eae8 call 0x60a2d0
 *   with flag 0/1).
 * - quadratic ease helpers 0x5bf610 (ease-in) and 0x5bf6b0 (ease-out):
 *   double math, truncated toward zero via cvttsd2si.
 */

import type {SiglusFrameQuakeSpec} from './webgl/types.js';

/** Minimal animation-target shape shared by sceneLayers / stageContent / layers. */
export interface SiglusQuakeTarget {
  style: {transformOrigin?: string; filter?: string};
  animate(
    keyframes: Keyframe | Keyframe[] | Record<string, unknown>,
    options?: KeyframeAnimationOptions,
  ): Animation;
  getAnimations?: () => Animation[];
}

export type SiglusQuakeDisplacement = (elapsed: number) => readonly [number, number];

export interface SiglusQuakeEntry {
  animation: Animation;
  duration: number;
  infinite: boolean;
  ending?: boolean;
  hasDisplacement: boolean;
  displacement: SiglusQuakeDisplacement;
  /** Element the (possibly ending) animation runs on; native outputs are
   * per-struct, so an ending fade must continue on the original target. */
  target?: SiglusQuakeTarget;
  kind?: 'vec' | 'zoom' | 'steps';
  /** Raw (pre-ending-factor, post-decay) zoom permille for zoom quakes. */
  zoomPermille?: (elapsed: number) => number;
  /** Raw elapsed offset captured when an ending fade started (native
   * [this+0xac] keeps running while [this+0xb8] resets at 0x60a2a0). */
  endBaseElapsed?: number;
  /** Original finite total in ms (Infinity for infinite quakes). */
  totalDuration?: number;
  /**
   * Frame-clock spec capturing the native quake struct fields (calc
   * 0x60a3a0: type/period/cycles/decay/power/dir/centre) plus the
   * anchored `started` timestamp in the presenter's clock domain, so
   * `siglusPresentWebGlScene` can evaluate the exact same waveform in
   * the shader. Absent on legacy/custom entries (generic
   * `siglusAnimateQuake` displacement closures, hand-built stubs):
   * those quakes have no GPU parameters and the presenter falls back
   * to hiding the GL canvas behind the DOM animation.
   */
  frameSpec?: SiglusFrameQuakeSpec;
  /**
   * True for full-screen quakes (`shakeAll` starts and SHAKE steps):
   * natively they shake the whole scene including the message
   * window, so while GL is live the DOM transform is retargeted to
   * the DOM overlays (stage layers + message window) instead of an
   * ancestor of the GL canvas.
   */
  shakeAll?: boolean;
  /** DOM targets receiving the mirrored overlay animation while GL is live. */
  overlayTargets?: SiglusQuakeTarget[];
  /** Animations running on `overlayTargets` (cancelled/paused with the primary). */
  overlayAnimations?: Animation[];
}

export interface SiglusDisplayQuakeState {
  quakes: Map<string, SiglusQuakeEntry>;
  shakeAnimation?: Animation;
  sceneLayers: SiglusQuakeTarget;
  stageContent?: SiglusQuakeTarget;
  layers: SiglusQuakeTarget;
  width: number;
  height: number;
  /** Display-private stage-effect cleanup, supplied by SiglusDisplay (or an
   * own-property stub on plain-object receivers). */
  clearStageEffects?: () => void;
  /**
   * Live WebGL2 presenter state (display-webgl.ts shape, read
   * structurally): while a presenter is live the GL canvas already
   * shakes in the shader, so the DOM animation is retargeted away
   * from `stageContent`/`sceneLayers` (ancestors of the canvas)
   * onto `layers` (DOM-owned stage sprites) and, for full-screen
   * quakes, the `message` overlay — never double-shaking GL pixels.
   */
  webglPresenter?: unknown;
  webglDisposed?: boolean;
  webglFailed?: boolean;
  /** Presenter clock (injected in tests); anchors `frameSpec.started`. */
  webglNow?: () => number;
  /** Scene-pause freeze instants (display-webgl clock shape): while
   * `webglPausedAt` is set, anchors stay pinned at the pause instant
   * and the accumulated `webglPauseOffset` span is excluded after
   * resume, matching the frozen WAAPI quake keyframes. */
  webglPausedAt?: number;
  webglPauseOffset?: number;
  /** Message-window element shaken by full-screen quakes while GL is live. */
  message?: SiglusQuakeTarget;
}

function quakeMap(state: SiglusDisplayQuakeState): Map<string, SiglusQuakeEntry> {
  state.quakes ??= new Map<string, SiglusQuakeEntry>();
  return state.quakes;
}

/**
 * EXCALL stage quake containers (`65.1.7` / `65.2.7`): the native EXCALL
 * stage quake lists (+0x844 in stage dispatcher 0x566580) live in the
 * G_excall stage group destroyed by the free leaf 0x5cb710 (vector at
 * [esi+0x6b8] via 0x5cbcf0 at 0x5cb8e1), outside the saved story slot —
 * the same partition disc-124 established for EXCALL frame actions.
 */
function isExcallQuakeContainer(container: string): boolean {
  return container === 'excall-back' || container === 'excall-front';
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/**
 * Frame-clock timestamp for a new quake spec: the presenter's
 * injected clock when the host carries one (SiglusDisplay's
 * `webglNow`, so specs and presents share one domain), else the
 * performance timeline the WAAPI DOM animations run on.
 */
function quakeRawNow(state: SiglusDisplayQuakeState): number {
  const injected = state.webglNow?.();
  if (typeof injected === 'number' && Number.isFinite(injected)) return injected;
  const scope = globalThis as {performance?: {now(): number}};
  const value = scope.performance?.now?.() ?? Date.now();
  return Number.isFinite(value) ? value : Date.now();
}

/**
 * Presenter-clock timestamp with the scene-pause freeze applied (the
 * same adjustment `nowOf` applies in display-webgl.ts): while paused
 * the reading stays pinned at the pause instant, and the paused span
 * is excluded forever after resume, so quake specs anchored here
 * evaluate identically to the frozen WAAPI keyframe transforms.
 */
export function siglusQuakeAdjustedNow(state: SiglusDisplayQuakeState, raw?: number): number {
  const value = raw ?? quakeRawNow(state);
  const offset = state.webglPauseOffset ?? 0;
  return state.webglPausedAt === undefined ? value - offset : state.webglPausedAt - offset;
}

function quakeNow(state: SiglusDisplayQuakeState): number {
  return siglusQuakeAdjustedNow(state);
}

/** True while the WebGL2 presenter owns the stage pixels (not failed/disposed). */
function webGlQuakeLive(state: SiglusDisplayQuakeState): boolean {
  return !!state.webglPresenter && !state.webglDisposed && !state.webglFailed;
}

/**
 * DOM animation targets for one quake. Without a live presenter this
 * is the legacy single target (`sceneLayers` for full-screen quakes,
 * `stageContent` otherwise). With GL live, the canvas (a child of
 * `stageContent`, itself inside `sceneLayers`) already shakes via
 * the frame-clock corner fold, so animating either ancestor would
 * apply the same displacement twice to GL pixels: the DOM animation
 * instead retargets to `layers` (the DOM-owned stage sprites that
 * sit in the layers element beside the canvas) and, for
 * full-screen quakes, additionally to the message-window overlay,
 * which has no GL equivalent.
 */
function quakeDomTargets(
  state: SiglusDisplayQuakeState,
  shakeAll: boolean,
  legacyTarget: SiglusQuakeTarget,
): {target: SiglusQuakeTarget; overlayTargets: SiglusQuakeTarget[]} {
  if (!webGlQuakeLive(state) || !state.layers || state.layers === legacyTarget) {
    return {target: legacyTarget, overlayTargets: []};
  }
  if (shakeAll && state.message && state.message !== state.layers) {
    return {target: state.layers, overlayTargets: [state.message]};
  }
  return {target: state.layers, overlayTargets: []};
}

/** Cancel a quake entry's primary and overlay animations exactly once each. */
function cancelQuakeEntryAnimations(entry: SiglusQuakeEntry | undefined): void {
  if (!entry) return;
  try {
    entry.animation?.cancel();
  } catch {
    // A host cancel that throws must not break quake replacement.
  }
  for (const animation of entry.overlayAnimations ?? []) {
    try {
      animation?.cancel();
    } catch {
      // Best-effort, mirroring the primary cancel above.
    }
  }
}

/** Pause every animation of a freshly created ending entry (paused-state parity). */
function pauseQuakeEntryAnimations(entry: SiglusQuakeEntry | undefined): void {
  if (!entry) return;
  entry.animation.pause?.();
  for (const animation of entry.overlayAnimations ?? []) animation.pause?.();
}

/**
 * Run `keyframes` on the primary target plus every overlay target,
 * returning the primary animation and the overlay animations so an
 * ending fade can cancel/pause the whole set together.
 */
function animateQuakeTargets(
  target: SiglusQuakeTarget,
  overlayTargets: readonly SiglusQuakeTarget[] | undefined,
  keyframes: Parameters<SiglusQuakeTarget['animate']>[0],
  options: KeyframeAnimationOptions,
): {animation: Animation; overlayAnimations?: Animation[]} {
  const animation = target.animate(keyframes, options);
  const overlays = (overlayTargets ?? []).filter((candidate) => candidate && candidate !== target);
  if (!overlays.length) return {animation};
  return {
    animation,
    overlayAnimations: overlays.map((candidate) => candidate.animate(keyframes, options)),
  };
}

/**
 * Native ease-in helper 0x5bf610: duration ([ebp+0xc]) == 0 returns the
 * target ([ebp+0x10]) at 0x5bf61a; otherwise the time (ecx) is clamped to
 * [0, duration] and the result is trunc(from + t^2 * (to-from) / duration /
 * duration) computed in double (divsd at 0x5bf695/0x5bf699, cvttsd2si at
 * 0x5bf6a1).
 */
export function siglusQuakeEaseIn(
  from: number,
  to: number,
  duration: number,
  time: number,
): number {
  if (duration === 0) return to;
  const t = Math.max(0, Math.min(duration, time));
  return Math.trunc(from + (t * t * (to - from)) / duration / duration) || 0;
}

/**
 * Native ease-out helper 0x5bf6b0: edx (the zero start offset used by every
 * quake call site) == duration returns the target ([ebp+0x10]) at 0x5bf6ba;
 * otherwise trunc(to - (t-duration)^2 * (to-from) / duration / duration).
 * Note the zero-duration case returns `to`, unlike composing the old TS
 * easeOut through easeIn (which returned `from` when quarter == 0).
 */
export function siglusQuakeEaseOut(
  from: number,
  to: number,
  duration: number,
  time: number,
): number {
  if (duration === 0) return to;
  const t = Math.max(0, Math.min(duration, time));
  const remaining = t - duration;
  return Math.trunc(to - (remaining * remaining * (to - from)) / duration / duration) || 0;
}

/**
 * Native decay (end_cnt) factor from calc 0x60a3a0 at 0x60a784..0x60a988:
 * skipped while infinite (byte [ebp-1] set at 0x60a3d9, jne at 0x60a79b) or
 * while elapsed < cycles*period (js at 0x60a7b6); otherwise
 * 1 - clamp(elapsed, cycles*period, (cycles+decay)*period) /
 * (decay*period) with the doubles 1.0 [0xa86c90] / 1000.0 [0xa86d80], and a
 * zero denominator forces factor 0 (xorps xmm6 at 0x60a7ed). Products are
 * the wrapped int32 `imul` results at 0x60a7b1/0x60a7ce.
 */
export function siglusQuakeDecayFactor(
  elapsed: number,
  cycles: number,
  decayCycles: number,
  period: number,
  infinite: boolean,
): number {
  if (infinite) return 1;
  const start = Math.imul(cycles | 0, period | 0);
  if (elapsed < start) return 1;
  const total = Math.imul(((cycles | 0) + (decayCycles | 0)) | 0, period | 0);
  const span = total - start;
  if (span === 0) return 0;
  const clamped = Math.min(Math.max(elapsed, Math.min(start, total)), Math.max(start, total));
  return 1 - (clamped - start) / span;
}

function quakeQuarters(period: number): {quarter: number; half: number; lastQuarter: number} {
  // Native 0x60a486..0x60a4a2 (and twins): truncating signed divisions by 4
  // and 2 of the positive period (idiv/sar idiom after the period <= 0
  // reset gate at 0x60a3bf).
  return {
    quarter: Math.trunc(period / 4),
    half: Math.trunc(period / 2),
    lastQuarter: Math.trunc((period * 3) / 4),
  };
}

/**
 * Raw vector-quake displacement (type 0 one-sided / type 1 centered) from
 * calc 0x60a3a0 (type 0 at 0x60a404, type 1 at 0x60a549), before the
 * decay-factor truncations of outputs x/y at 0x60a848..0x60a8ed.
 * halfPower is trunc(power/2) via the (power - sign) sar idiom; direction
 * components are the compass values already mapped by the caller.
 */
export function siglusVecQuakeDisplacement(
  period: number,
  cycles: number,
  decayCycles: number,
  power: number,
  direction: readonly [number, number],
  centered = false,
): SiglusQuakeDisplacement {
  const p = period | 0;
  const cy = cycles | 0;
  const dc = decayCycles | 0;
  const pw = power | 0;
  const infinite = cy === 0 && dc === 0; // exact-zero tests at 0x60a3cf/0x60a3d7
  const {quarter, half, lastQuarter} = quakeQuarters(p);
  const halfPower = Math.trunc(pw / 2);
  const amplitudeAt = (phase: number): number => {
    if (centered) {
      if (phase < quarter) return siglusQuakeEaseOut(0, halfPower, quarter, phase);
      if (phase < half) return siglusQuakeEaseIn(halfPower, 0, quarter, phase - quarter);
      if (phase < lastQuarter) return siglusQuakeEaseOut(0, -halfPower, quarter, phase - half);
      return siglusQuakeEaseIn(-halfPower, 0, quarter, phase - lastQuarter);
    }
    if (phase < quarter) return siglusQuakeEaseIn(0, halfPower, quarter, phase);
    if (phase < half) return siglusQuakeEaseOut(halfPower, pw, quarter, phase - quarter);
    if (phase < lastQuarter) return siglusQuakeEaseIn(pw, halfPower, quarter, phase - half);
    return siglusQuakeEaseOut(halfPower, 0, quarter, phase - lastQuarter);
  };
  return (elapsed: number): readonly [number, number] => {
    if (p <= 0) return [0, 0];
    const amplitude = amplitudeAt(elapsed % p);
    // Native multiplies amplitude by dx/dy first (imul at 0x60a6ab/0x60a6af),
    // then truncates x*factor and y*factor in the decay stage.
    const factor = siglusQuakeDecayFactor(elapsed, cy, dc, p, infinite);
    return [
      Math.trunc(direction[0]! * amplitude * factor) || 0,
      Math.trunc(direction[1]! * amplitude * factor) || 0,
    ];
  };
}

/**
 * Raw zoom-quake permille (type 2) from calc 0x60a3a0 at 0x60a6c3: power is
 * clamped to [0, 255] (cmovg at 0x60a6e1), peak = trunc(0x3e800 /
 * (256-power)) (idiv at 0x60a6f1), mid = trunc((peak-1000)/2)+1000
 * (0x60a6f6..0x60a705), then quadratic quarters 1000 -> mid -> peak -> mid
 * -> 1000 and the decay stage rescales (permille-1000) at 0x60a961.
 */
export function siglusZoomQuakePermille(
  period: number,
  cycles: number,
  decayCycles: number,
  power: number,
): (elapsed: number) => number {
  const p = period | 0;
  const cy = cycles | 0;
  const dc = decayCycles | 0;
  const clampedPower = Math.max(0, Math.min(255, power | 0));
  const peak = Math.trunc(0x3e800 / (256 - clampedPower));
  const mid = Math.trunc((peak - 1000) / 2) + 1000;
  const infinite = cy === 0 && dc === 0; // exact-zero tests at 0x60a3cf/0x60a3d7
  const {quarter, half, lastQuarter} = quakeQuarters(p);
  return (elapsed: number): number => {
    if (p <= 0) return 1000;
    const phase = elapsed % p;
    let permille: number;
    if (phase < quarter) permille = siglusQuakeEaseIn(1000, mid, quarter, phase);
    else if (phase < half) permille = siglusQuakeEaseOut(mid, peak, quarter, phase - quarter);
    else if (phase < lastQuarter) permille = siglusQuakeEaseIn(peak, mid, quarter, phase - half);
    else permille = siglusQuakeEaseOut(mid, 1000, quarter, phase - lastQuarter);
    const factor = siglusQuakeDecayFactor(elapsed, cy, dc, p, infinite);
    return factor === 1 ? permille : Math.trunc((permille - 1000) * factor) + 1000;
  };
}

export interface SiglusAnimateQuakeOptions {
  target?: SiglusQuakeTarget;
  rawDisplacement?: SiglusQuakeDisplacement;
  baseElapsed?: number;
  totalDuration?: number;
  kind?: SiglusQuakeEntry['kind'];
  /**
   * Frame-clock spec for the entry (ending fades carry the original
   * waveform spec plus end fields). Without one the entry is a
   * custom displacement with no GPU parameters (DOM fallback).
   */
  frameSpec?: SiglusFrameQuakeSpec;
  /** Mirrored DOM overlay targets while GL is live (see `quakeDomTargets`). */
  overlayTargets?: readonly SiglusQuakeTarget[];
  shakeAll?: boolean;
}

export function siglusAnimateQuake(
  state: SiglusDisplayQuakeState,
  slot: number,
  duration: number,
  displacement: SiglusQuakeDisplacement,
  container = 'screen',
  ending = false,
  options?: SiglusAnimateQuakeOptions,
): void {
  if (!(duration > 0)) return;
  const key = `${container}:${slot}`;
  // Sample integer milliseconds for short effects without allocating
  // a frame per millisecond for an arbitrarily long script duration.
  const samples = Math.min(duration, 2000);
  const keyframes = Array.from({length: samples + 1}, (_, index) => {
    const offset = index / samples;
    const [x, y] = displacement(Math.round(duration * offset));
    return {offset, translate: `${x}px ${y}px`, easing: 'steps(1, end)'};
  });
  const target = options?.target ?? state.sceneLayers;
  const {animation, overlayAnimations} = animateQuakeTargets(
    target,
    options?.overlayTargets,
    keyframes,
    {duration, composite: 'add'},
  );
  quakeMap(state).set(key, {
    animation,
    duration,
    infinite: false,
    hasDisplacement: true,
    displacement: options?.rawDisplacement ?? displacement,
    target,
    kind: options?.kind ?? 'vec',
    totalDuration: options?.totalDuration ?? duration,
    ...(options?.frameSpec ? {frameSpec: options.frameSpec} : {}),
    ...(options?.shakeAll ? {shakeAll: true} : {}),
    ...(options?.overlayTargets?.length
      ? {overlayTargets: [...options.overlayTargets]}
      : {}),
    ...(overlayAnimations?.length ? {overlayAnimations} : {}),
    ...(ending ? {ending, endBaseElapsed: options?.baseElapsed ?? 0} : {}),
  });
  animation.onfinish = () => {
    if (quakeMap(state).get(key)?.animation === animation) quakeMap(state).delete(key);
  };
}

export function siglusStartQuake(
  state: SiglusDisplayQuakeState,
  slot: number,
  period: number,
  cycles: number,
  decayCycles: number,
  power: number,
  direction: readonly [number, number],
  centered = false,
  shakeAll = false,
  container = 'screen',
): number {
  const key = `${container}:${slot}`;
  const quakes = quakeMap(state);
  cancelQuakeEntryAnimations(quakes.get(key));
  quakes.delete(key);
  const p = period | 0;
  const cy = cycles | 0;
  const dc = decayCycles | 0;
  const infinite = cy === 0 && dc === 0; // exact-zero tests at 0x60a3cf/0x60a3d7
  const effectiveCycles = infinite ? 1 : cy;
  // Native finite-total gate at 0x60a3df..0x60a3f6: (cycles+decay)*period is
  // an int32 imul; elapsed >= total re-runs init 0x60a1e0.
  const duration = Math.imul((effectiveCycles + dc) | 0, p);
  if (p <= 0 || duration <= 0) return 0;
  const displacement = siglusVecQuakeDisplacement(p, cy, dc, power | 0, direction, centered);
  const samples = Math.min(duration, 2000);
  const keyframes = Array.from({length: samples + 1}, (_, index) => {
    const offset = index / samples;
    const [x, y] = displacement(Math.round(duration * offset));
    return {offset, translate: `${x}px ${y}px`, easing: 'steps(1, end)'};
  });
  const legacyTarget = (shakeAll ? state.sceneLayers : state.stageContent) ?? state.sceneLayers;
  const {target, overlayTargets} = quakeDomTargets(state, shakeAll, legacyTarget);
  const {animation, overlayAnimations} = animateQuakeTargets(target, overlayTargets, keyframes, {
    duration,
    iterations: infinite ? Infinity : 1,
    composite: 'add',
  });
  quakes.set(key, {
    animation,
    duration,
    infinite,
    hasDisplacement: true,
    displacement,
    target,
    kind: 'vec',
    totalDuration: infinite ? Infinity : Math.imul((cy + dc) | 0, p),
    frameSpec: {
      started: quakeNow(state),
      type: centered ? 1 : 0,
      centered,
      period: p,
      cycles: cy,
      decayCycles: dc,
      power: power | 0,
      direction: [direction[0] ?? 0, direction[1] ?? 0],
    },
    ...(shakeAll ? {shakeAll: true} : {}),
    ...(overlayTargets.length ? {overlayTargets} : {}),
    ...(overlayAnimations?.length ? {overlayAnimations} : {}),
  });
  animation.onfinish = () => {
    if (quakes.get(key)?.animation === animation) quakes.delete(key);
  };
  return infinite ? 0 : duration;
}

export function siglusStartZoomQuake(
  state: SiglusDisplayQuakeState,
  slot: number,
  period: number,
  cycles: number,
  decayCycles: number,
  power: number,
  centerX: number,
  centerY: number,
  shakeAll = false,
  container = 'screen',
): number {
  const key = `${container}:${slot}`;
  const quakes = quakeMap(state);
  cancelQuakeEntryAnimations(quakes.get(key));
  quakes.delete(key);
  const p = period | 0;
  const cy = cycles | 0;
  const dc = decayCycles | 0;
  const infinite = cy === 0 && dc === 0; // exact-zero tests at 0x60a3cf/0x60a3d7
  const effectiveCycles = infinite ? 1 : cy;
  const duration = Math.imul((effectiveCycles + dc) | 0, p);
  if (p <= 0 || duration <= 0) return 0;
  const originX = state.width / 2 + (centerX | 0);
  const originY = state.height / 2 + (centerY | 0);
  const legacyTarget = (shakeAll ? state.sceneLayers : state.stageContent) ?? state.sceneLayers;
  const {target, overlayTargets} = quakeDomTargets(state, shakeAll, legacyTarget);
  const origin = `${originX}px ${originY}px`;
  target.style.transformOrigin = origin;
  for (const overlay of overlayTargets) overlay.style.transformOrigin = origin;
  const zoomPermille = siglusZoomQuakePermille(p, cy, dc, power | 0);
  const samples = Math.min(duration, 1000);
  const keyframes = Array.from({length: samples + 1}, (_, index) => {
    const offset = index / samples;
    const permille = zoomPermille(Math.round(duration * offset));
    return {offset, transform: `scale(${(permille / 1000).toFixed(4)})`};
  });
  const {animation, overlayAnimations} = animateQuakeTargets(target, overlayTargets, keyframes, {
    duration,
    iterations: infinite ? Infinity : 1,
  });
  quakes.set(key, {
    animation,
    duration,
    infinite,
    hasDisplacement: false,
    displacement: () => [0, 0],
    target,
    kind: 'zoom',
    zoomPermille,
    totalDuration: infinite ? Infinity : Math.imul((cy + dc) | 0, p),
    frameSpec: {
      started: quakeNow(state),
      type: 2,
      period: p,
      cycles: cy,
      decayCycles: dc,
      power: power | 0,
      centerX: centerX | 0,
      centerY: centerY | 0,
    },
    ...(shakeAll ? {shakeAll: true} : {}),
    ...(overlayTargets.length ? {overlayTargets} : {}),
    ...(overlayAnimations?.length ? {overlayAnimations} : {}),
  });
  animation.onfinish = () => {
    if (quakes.get(key)?.animation === animation) quakes.delete(key);
  };
  return infinite ? 0 : duration;
}

/** Plays a `SHAKE.NNN` step pattern `(dx, dy, ms)` via the stage quake channel. */
export function siglusStartShakeSteps(
  state: SiglusDisplayQuakeState,
  slot: number,
  steps: readonly (readonly [number, number, number])[],
): number {
  const key = `screen:${slot}`;
  const quakes = quakeMap(state);
  cancelQuakeEntryAnimations(quakes.get(key));
  quakes.delete(key);
  const duration = steps.reduce((sum, [, , ms]) => sum + Math.max(0, ms), 0);
  if (duration <= 0) return 0;
  const keyframes: Keyframe[] = [];
  let elapsed = 0;
  for (const [dx, dy, ms] of steps) {
    if (ms <= 0) continue;
    keyframes.push({
      offset: elapsed / duration,
      translate: `${dx}px ${dy}px`,
      easing: 'steps(1, end)',
    });
    elapsed += ms;
  }
  keyframes.push({offset: 1, translate: '0px 0px', easing: 'steps(1, end)'});
  // SHAKE steps are full-screen (shakeAll): with GL live they shake
  // the DOM layers + message overlay in the DOM and the GL quads in
  // the shader, never the canvas ancestors.
  const {target, overlayTargets} = quakeDomTargets(state, true, state.sceneLayers);
  const {animation, overlayAnimations} = animateQuakeTargets(target, overlayTargets, keyframes, {
    duration,
    iterations: 1,
    composite: 'add',
  });
  quakes.set(key, {
    animation,
    duration,
    infinite: false,
    hasDisplacement: false,
    displacement: () => [0, 0],
    target,
    kind: 'steps',
    totalDuration: duration,
    frameSpec: {
      started: quakeNow(state),
      type: 'steps',
      period: 0,
      cycles: 0,
      decayCycles: 0,
      power: 0,
      steps: steps.map(([dx, dy, ms]) => [dx, dy, ms] as const),
    },
    shakeAll: true,
    ...(overlayTargets.length ? {overlayTargets} : {}),
    ...(overlayAnimations?.length ? {overlayAnimations} : {}),
  });
  animation.onfinish = () => {
    if (quakes.get(key)?.animation === animation) quakes.delete(key);
  };
  return duration;
}

export function siglusIsQuakeActive(
  state: SiglusDisplayQuakeState,
  slot: number,
  container = 'screen',
): boolean {
  const q = state.quakes?.get(`${container}:${slot}`);
  return Boolean(q && q.animation.playState === 'running');
}

/** Native op 9 (0x54eaed): 0 inactive, 2 infinite-active, 1 finite-active. */
export function siglusQuakeCheck(
  state: SiglusDisplayQuakeState,
  slot: number,
  container = 'screen',
): number {
  const q = state.quakes?.get(`${container}:${slot}`);
  if (!q || q.animation.playState !== 'running') return 0;
  // Native 0x54eaf2..0x54eb15: type [this+0xa0] == -1 -> 0; else
  // b4 ([this+0xb4], set by end leaf 0x60a2a0) ? 2 : 1 via dec/neg/sbb/add 2.
  // b4 is 0 for all normally-started quakes (finite or infinite alike) —
  // init leaf 0x60a1e0 writes [b4]=0 and start branches at
  // 0x54eccd/0x54ed89/0x54ee7c store 1 only transiently before that init call.
  return q.ending ? 2 : 1;
}

export function siglusQuakeRemainingMs(
  state: SiglusDisplayQuakeState,
  slot: number,
  container = 'screen',
): number {
  const q = state.quakes?.get(`${container}:${slot}`);
  if (!q || q.animation.playState !== 'running') return 0;
  if (q.infinite) return Number.POSITIVE_INFINITY;
  const elapsed = Number(q.animation.currentTime ?? 0);
  return Math.max(0, Math.ceil(q.duration - elapsed));
}

function siglusAnimateZoomQuakeEnding(
  state: SiglusDisplayQuakeState,
  slot: number,
  duration: number,
  zoomPermille: (elapsed: number) => number,
  baseElapsed: number,
  endDuration: number,
  container: string,
  target: SiglusQuakeTarget,
  totalDuration: number,
  options?: {
    frameSpec?: SiglusFrameQuakeSpec;
    overlayTargets?: readonly SiglusQuakeTarget[];
    shakeAll?: boolean;
  },
): void {
  const key = `${container}:${slot}`;
  const samples = Math.min(duration, 1000);
  const keyframes = Array.from({length: samples + 1}, (_, index) => {
    const offset = index / samples;
    const time = Math.round(duration * offset);
    // Ending stage at 0x60ab2a..0x60ab49: trunc((permille-1000)*factor+1000).
    const factor = 1 - clamp01(time / endDuration);
    const permille = Math.trunc((zoomPermille(baseElapsed + time) - 1000) * factor) + 1000;
    return {offset, transform: `scale(${(permille / 1000).toFixed(4)})`};
  });
  const {animation, overlayAnimations} = animateQuakeTargets(
    target,
    options?.overlayTargets,
    keyframes,
    {duration, iterations: 1},
  );
  quakeMap(state).set(key, {
    animation,
    duration,
    infinite: false,
    ending: true,
    hasDisplacement: false,
    displacement: () => [0, 0],
    target,
    kind: 'zoom',
    zoomPermille,
    endBaseElapsed: baseElapsed,
    totalDuration,
    ...(options?.frameSpec ? {frameSpec: options.frameSpec} : {}),
    ...(options?.shakeAll ? {shakeAll: true} : {}),
    ...(options?.overlayTargets?.length ? {overlayTargets: [...options.overlayTargets]} : {}),
    ...(overlayAnimations?.length ? {overlayAnimations} : {}),
  });
  animation.onfinish = () => {
    if (quakeMap(state).get(key)?.animation === animation) quakeMap(state).delete(key);
  };
}

export function siglusEndShake(
  state: SiglusDisplayQuakeState,
  slot: number,
  duration: number,
  container = 'screen',
): void {
  const key = `${container}:${slot}`;
  const quakes = quakeMap(state);
  const quake = quakes.get(key);
  if (quake) {
    const {animation} = quake;
    const elapsed = Math.floor(Number(animation.currentTime ?? 0));
    // Native end leaf 0x60a2a0 keeps the waveform clock [this+0xac] running
    // and only resets the end clock [this+0xb8]; re-ending therefore resumes
    // the raw displacement at base+elapsed instead of compounding factors.
    const rawElapsed = (quake.ending ? (quake.endBaseElapsed ?? 0) : 0) + elapsed;
    const totalDuration = quake.totalDuration ?? (quake.infinite ? Infinity : quake.duration);
    // arg is stored as the int32 end_duration [this+0xbc] at 0x60a2ba;
    // 0 re-runs init 0x60a1e0 (0x60a2c4) and a negative value resets on the
    // next calc pass (end_elapsed - end_duration >= 0 at 0x60a9b3..0x60a9b7).
    const endDuration = duration | 0;
    const paused = animation.playState === 'paused';
    cancelQuakeEntryAnimations(quake);
    quakes.delete(key);
    if (endDuration <= 0) return;
    const naturalRemaining = totalDuration === Infinity ? Infinity : totalDuration - rawElapsed;
    const remaining = Math.min(naturalRemaining, endDuration);
    if (!(remaining > 0)) return;
    // Ending fade continues on the original target (native outputs
    // are per-struct). While GL is live that target is recomputed
    // through the same retargeting as a fresh start, so a quake
    // started before the presenter recovered still never animates
    // an ancestor of the GL canvas.
    const shakeAll = quake.shakeAll ?? (quake.kind === 'steps');
    const legacyTarget = quake.target ?? state.sceneLayers;
    const {target, overlayTargets} = webGlQuakeLive(state)
      ? quakeDomTargets(state, shakeAll, legacyTarget)
      : {
          target: legacyTarget,
          overlayTargets: quake.overlayTargets ?? [],
        };
    // GPU ending spec (end leaf 0x60a2a0): the original waveform
    // keeps running from `endBaseElapsed` while the end clock
    // scales the output by 1 - endElapsed/endDuration.
    const frameSpec: SiglusFrameQuakeSpec | undefined = quake.frameSpec
      ? {
          ...quake.frameSpec,
          endDuration,
          endStarted: quakeNow(state),
          endBaseElapsed: rawElapsed,
        }
      : undefined;
    if (quake.kind === 'zoom' && quake.zoomPermille) {
      // Native ending stage applies to zoom too (0x60ab2a..0x60ab49); the
      // previous TS code dropped zoom quakes with no fade at all.
      siglusAnimateZoomQuakeEnding(state, slot, remaining, quake.zoomPermille, rawElapsed, endDuration, container, target, totalDuration, {
        frameSpec,
        overlayTargets,
        shakeAll,
      });
      if (paused) pauseQuakeEntryAnimations(quakes.get(key));
      return;
    }
    if (!quake.hasDisplacement) return;
    const rawDisplacement = quake.displacement;
    siglusAnimateQuake(
      state,
      slot,
      remaining,
      (time) => {
        const [x, y] = rawDisplacement(rawElapsed + time);
        // Ending factor 1 - clamp(end_elapsed, 0, end_duration)/end_duration
        // at 0x60a98e..0x60aa4a, truncating each output toward zero.
        const factor = 1 - clamp01(time / endDuration);
        return [Math.trunc(x * factor), Math.trunc(y * factor)];
      },
      container,
      true,
      {
        target,
        rawDisplacement,
        baseElapsed: rawElapsed,
        totalDuration,
        kind: quake.kind ?? 'vec',
        frameSpec,
        overlayTargets,
        shakeAll,
      },
    );
    if (paused) pauseQuakeEntryAnimations(quakes.get(key));
    return;
  }
  const animation = state.shakeAnimation;
  if (!animation || animation.playState !== 'running') return;
  if (duration <= 0) animation.cancel();
  else {
    const transform = getComputedStyle(state.layers as unknown as Element).transform;
    animation.cancel();
    state.shakeAnimation = state.layers.animate({transform: [transform, 'none']}, {duration});
  }
}

export function siglusShake(state: SiglusDisplayQuakeState, strength: number): void {
  const delta = 8 + Math.max(0, strength) * 2;
  state.shakeAnimation?.cancel();
  state.shakeAnimation = state.layers.animate(
    {transform: [0, -delta, delta, -delta / 2, 0].map((x) => `translateX(${x}px)`)},
    {duration: 350},
  );
}

export function siglusDizzy(state: SiglusDisplayQuakeState, delay: number, strength: number): void {
  state.layers.animate(
    {filter: ['blur(0)', `blur(${Math.max(2, strength)}px)`, 'blur(0)']},
    {duration: 1800, delay, iterations: Infinity},
  );
}

/** One live quake entry serialized at a save instant (presenter clock). */
export interface SiglusQuakeCheckpoint {
  readonly slot: number;
  readonly container: string;
  readonly elapsed: number;
  readonly shakeAll?: boolean;
  readonly paused?: boolean;
  readonly ending?: boolean;
  readonly endElapsed?: number;
  readonly endBaseElapsed?: number;
  readonly endDuration?: number;
  readonly spec: {
    readonly type: 0 | 1 | 2 | 'steps';
    readonly centered?: boolean;
    readonly period: number;
    readonly cycles: number;
    readonly decayCycles: number;
    readonly power: number;
    readonly direction?: readonly [number, number];
    readonly centerX?: number;
    readonly centerY?: number;
    readonly steps?: readonly (readonly [number, number, number])[];
  };
}

/** Finite quake total in ms (imul gate 0x60a3f1), or Infinity when perpetual. */
function quakeTotalMs(spec: SiglusQuakeCheckpoint['spec']): number {
  if (spec.type === 'steps') {
    return (spec.steps ?? []).reduce((sum, [, , ms]) => sum + Math.max(0, ms), 0);
  }
  if ((spec.cycles | 0) === 0 && (spec.decayCycles | 0) === 0) return Infinity;
  return Math.imul(((spec.cycles | 0) + (spec.decayCycles | 0)) | 0, spec.period | 0);
}

/**
 * Snapshot every live spec-carrying quake entry at `now` (presenter
 * clock). Entries without GPU parameters (custom displacement
 * closures, hand-built stubs) cannot be rebuilt from parameters and
 * settle on reload; finished/idle entries and finite quakes already
 * past their imul total are settled and skipped.
 */
export function siglusSaveQuakes(
  state: SiglusDisplayQuakeState,
  now: number,
): SiglusQuakeCheckpoint[] | undefined {
  const quakes = state.quakes;
  if (!quakes?.size || !Number.isFinite(now)) return undefined;
  const out: SiglusQuakeCheckpoint[] = [];
  for (const [key, entry] of quakes) {
    const spec = entry.frameSpec;
    if (!spec) continue;
    const playState = entry.animation?.playState;
    if (playState === 'finished' || playState === 'idle') continue;
    const paused = playState === 'paused';
    // A paused WAAPI animation's currentTime is frozen; the spec
    // clock already excludes paused spans (siglusQuakeAdjustedNow),
    // so both domains agree on the same elapsed.
    const elapsed = Math.max(0, now - spec.started);
    const total = quakeTotalMs({
      type: spec.type,
      period: spec.period,
      cycles: spec.cycles,
      decayCycles: spec.decayCycles,
      power: spec.power,
      ...(spec.steps ? {steps: spec.steps} : {}),
    });
    if (Number.isFinite(total) && elapsed >= total && !entry.ending) continue;
    const separator = key.lastIndexOf(':');
    const slot = separator > 0 ? Number(key.slice(separator + 1)) : Number(key);
    const container = separator > 0 ? key.slice(0, separator) : 'screen';
    // EXCALL quakes live outside the saved story slot (native free leaf
    // 0x5cb710 destroys the EXCALL stage group at 0x5cb8e1): never
    // serialize them into a story checkpoint.
    if (isExcallQuakeContainer(container)) continue;
    if (!Number.isInteger(slot)) continue;
    const ending = entry.ending === true;
    out.push({
      slot,
      container,
      elapsed,
      ...(entry.shakeAll ? {shakeAll: true} : {}),
      ...(paused ? {paused: true} : {}),
      ...(ending
        ? {
            ending: true,
            endElapsed: Math.max(0, spec.endStarted === undefined ? 0 : now - spec.endStarted),
            endBaseElapsed: entry.endBaseElapsed ?? spec.endBaseElapsed ?? elapsed,
            endDuration: spec.endDuration ?? 0,
          }
        : {}),
      spec: {
        type: spec.type,
        ...(spec.centered !== undefined ? {centered: spec.centered} : {}),
        period: spec.period,
        cycles: spec.cycles,
        decayCycles: spec.decayCycles,
        power: spec.power,
        ...(spec.direction
          ? {direction: [spec.direction[0] ?? 0, spec.direction[1] ?? 0] as const}
          : {}),
        ...(spec.centerX !== undefined ? {centerX: spec.centerX} : {}),
        ...(spec.centerY !== undefined ? {centerY: spec.centerY} : {}),
        ...(spec.steps ? {steps: spec.steps.map((step) => [...step] as const)} : {}),
      },
    });
  }
  return out.length ? out : undefined;
}

/**
 * Cancel every quake entry (primary + overlay animations), drop the
 * map, and cancel the legacy shake animation. A load replaces the
 * running frames, so no pre-load quake may keep shaking the restored
 * page: the native load path re-inits the quake blocks (init leaf
 * 0x60a1e0 writes type -1 / outputs 0,0,1000) and the restore
 * dispatch (0x640590 `.quake` segment at 0x64105e) rebuilds them
 * from the saved stream before the restored page composes.
 */
export function siglusClearQuakes(state: SiglusDisplayQuakeState): void {
  const quakes = quakeMap(state);
  for (const entry of quakes.values()) cancelQuakeEntryAnimations(entry);
  quakes.clear();
  try {
    state.shakeAnimation?.cancel();
  } catch {
    // A host cancel that throws must not break the load teardown.
  }
  state.shakeAnimation = undefined;
}

/**
 * Cancel only the EXCALL-container quake entries (`excall-back` /
 * `excall-front`), leaving screen/back/front story quakes untouched.
 * Native free leaf 0x5cb710 destroys the EXCALL stage group (vector at
 * [esi+0x6b8] via 0x5cbcf0 at 0x5cb8e1), whose stage quake lists
 * (+0x844) die with it; a stale EXCALL entry would otherwise keep
 * shaking the main stage through `siglusResolveWebGlLiveQuakes`.
 */
export function siglusClearExcallQuakes(state: SiglusDisplayQuakeState): void {
  const quakes = quakeMap(state);
  for (const [key, entry] of [...quakes]) {
    const separator = key.lastIndexOf(':');
    const container = separator > 0 ? key.slice(0, separator) : 'screen';
    if (!isExcallQuakeContainer(container)) continue;
    cancelQuakeEntryAnimations(entry);
    quakes.delete(key);
  }
}

/**
 * Rebuild saved quakes at `now` (presenter clock): restart each spec
 * through the normal start leaves, then rebase the frame-spec anchor
 * to `now - elapsed` and seek the WAAPI animation to the same elapsed
 * so DOM and GPU evaluations continue the identical waveform phase.
 * Ending fades re-enter through `siglusEndShake` with the saved base
 * elapsed, then their end clock is rebased to `now - endElapsed`.
 */
export function siglusRestoreQuakes(
  state: SiglusDisplayQuakeState,
  saved: readonly SiglusQuakeCheckpoint[] | undefined,
  now: number,
): void {
  siglusClearQuakes(state);
  if (!saved?.length || !Number.isFinite(now)) return;
  for (const checkpoint of saved) {
    const {slot, container, spec} = checkpoint;
    // EXCALL quakes are outside the story slot (free leaf 0x5cb710
    // destroys the EXCALL stage group): a legacy blob carrying them
    // must not resurrect a shake onto the restored page.
    if (isExcallQuakeContainer(container)) continue;
    if (!Number.isInteger(slot) || !spec) continue;
    if (spec.type === 'steps') {
      if (!spec.steps?.length) continue;
      siglusStartShakeSteps(state, slot, spec.steps);
    } else if (spec.type === 2) {
      siglusStartZoomQuake(
        state,
        slot,
        spec.period,
        spec.cycles,
        spec.decayCycles,
        spec.power,
        spec.centerX ?? 0,
        spec.centerY ?? 0,
        checkpoint.shakeAll ?? false,
        container,
      );
    } else {
      siglusStartQuake(
        state,
        slot,
        spec.period,
        spec.cycles,
        spec.decayCycles,
        spec.power,
        spec.direction ?? [0, 0],
        spec.centered ?? spec.type === 1,
        checkpoint.shakeAll ?? false,
        container,
      );
    }
    const key = `${container}:${slot}`;
    const entry = quakeMap(state).get(key);
    if (!entry?.frameSpec) continue;
    const elapsed = Math.max(0, checkpoint.elapsed);
    const total = quakeTotalMs({
      ...entry.frameSpec,
      ...(spec.steps ? {steps: spec.steps} : {}),
    });
    if (Number.isFinite(total) && elapsed >= total && !checkpoint.ending) {
      cancelQuakeEntryAnimations(entry);
      quakeMap(state).delete(key);
      continue;
    }
    // The spec object was created fresh by the start leaf above;
    // rebase its anchor through a mutable view (the public type is
    // readonly for evaluators).
    const mutableSpec = entry.frameSpec as {
      started: number;
      endStarted?: number;
      endBaseElapsed?: number;
    };
    mutableSpec.started = now - elapsed;
    try {
      entry.animation.currentTime = elapsed;
    } catch {
      // A host animation without a seekable currentTime still carries
      // the rebased GPU spec; the DOM keyframes settle on their own.
    }
    if (checkpoint.ending && checkpoint.endDuration && checkpoint.endDuration > 0) {
      try {
        entry.animation.currentTime = checkpoint.endBaseElapsed ?? elapsed;
      } catch {
        // Seeking is best-effort; the end spec below still rebases.
      }
      siglusEndShake(state, slot, checkpoint.endDuration, container);
      const endingEntry = quakeMap(state).get(key);
      if (endingEntry?.frameSpec) {
        const endElapsed = Math.max(0, checkpoint.endElapsed ?? 0);
        const mutableEndingSpec = endingEntry.frameSpec as {
          started: number;
          endStarted?: number;
          endBaseElapsed?: number;
        };
        mutableEndingSpec.endStarted = now - endElapsed;
        mutableEndingSpec.endBaseElapsed = checkpoint.endBaseElapsed ?? elapsed;
        try {
          endingEntry.animation.currentTime = endElapsed;
        } catch {
          // Same best-effort seek as the base entry above.
        }
      }
    }
    if (checkpoint.paused) pauseQuakeEntryAnimations(quakeMap(state).get(key));
  }
}

export function siglusEndEffect(state: SiglusDisplayQuakeState): void {
  state.clearStageEffects?.();
  siglusEndLayerEffects(state);
}

export function siglusEndLayerEffects(state: SiglusDisplayQuakeState): void {
  for (const animation of state.layers.getAnimations?.() ?? []) animation.cancel();
  state.layers.style.filter = '';
}
