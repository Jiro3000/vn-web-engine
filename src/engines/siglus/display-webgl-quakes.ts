/**
 * Live WebGL2 quake resolution for the Siglus presenter, extracted
 * from display-webgl.ts (which re-exports every symbol here, so
 * existing display-webgl.js / display.js imports are unchanged).
 *
 * Quake entries started through display-quake.ts carry a frame-clock
 * spec capturing the native quake struct fields (calc leaf 0x60a3a0:
 * type at [this+0xa0], period at [this+0xb0], cycles at [this+0xc0],
 * decay cycles at [this+0xc4], elapsed at [this+0xac]; the finite
 * total expires at the `imul` gate 0x60a3f1 and the decay stage
 * rescales at the compare at 0x60a784; the end leaf 0x60a2a0 sets
 * [this+0xb4] = 1, [this+0xb8] = 0 and [this+0xbc] = duration, with
 * duration 0 re-running the init leaf 0x60a1e0 at 0x60a2c0), anchored
 * at `started` in the presenter clock domain. These helpers resolve
 * those specs (or legacy entries without GPU parameters) into the
 * evaluated quake and UV uniforms the presenter feeds to the frame
 * clock and the wipe composite, exactly once per present.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3, verified with
 * `/usr/bin/objdump -d --x86-asm-syntax=intel` at 0x60a2a0 (end leaf),
 * 0x60a3a0 (calc), 0x60a3f1 (`imul ecx, edi` gate) and 0x60a784
 * (decay-stage compare).
 */

import {siglusPresentWebGlScene, type SiglusDisplayWebGlState} from './display-webgl.js';
import {evaluateSiglusQuakeFrame} from './webgl/frame-clock.js';
import type {SiglusFrameQuakeSpec} from './webgl/types.js';
import {
  SIGLUS_WIPE_IDENTITY_QUAKE,
  evaluateSiglusNativeQuakeFrame,
  siglusQuakeSpecExpiredAt,
  siglusWipeQuakeUvUniforms,
  type SiglusWipeQuakeUniforms,
} from './webgl/wipes.js';

/**
 * True while any quake can still change the presented frame. Accepts
 * frame-clock quake specs (evaluated at `now`, finite totals expire)
 * or a DOM quake-entry map (entries are removed on finish, so map
 * membership means live unless an animation reports a finished
 * playState). A bare `{size}` shape cannot be inspected and is
 * conservatively live while non-empty.
 */
export function siglusQuakesNeedContinuousFrames(
  quakes: SiglusDisplayWebGlState['quakes'],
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

export const SIGLUS_WEBGL_IDENTITY_LIVE_QUAKE: SiglusWebGlLiveQuakes['quake'] = Object.freeze({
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
    value === undefined
      ? 0
      : typeof value === 'number' && Number.isFinite(value)
        ? value
        : undefined;
  const period = finiteOrZero(spec.period);
  const cycles = finiteOrZero(spec.cycles);
  const decayCycles = finiteOrZero(spec.decayCycles);
  const power = finiteOrZero(spec.power);
  if (
    period === undefined ||
    cycles === undefined ||
    decayCycles === undefined ||
    power === undefined
  )
    return undefined;
  for (const value of [
    spec.centerX,
    spec.centerY,
    spec.endDuration,
    spec.endStarted,
    spec.endBaseElapsed,
  ]) {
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
  // Native calc 0x60a3a0 gates at 0x60a3f4/0x60a3f6 and 0x60a9b3 reset
  // expired finite/ending specs through init leaf 0x60a1e0: drop them so
  // they contribute identity (0, 0, 1000) to the quake uniforms and the
  // frame-clock scene instead of holding a stale waveform sample.
  const liveSpecs = Number.isFinite(now)
    ? specs.filter((spec) => !siglusQuakeSpecExpiredAt(spec, now))
    : specs;
  let quake = SIGLUS_WEBGL_IDENTITY_LIVE_QUAKE;
  if (liveSpecs.length && Number.isFinite(now)) {
    try {
      quake = evaluateSiglusNativeQuakeFrame(liveSpecs, now);
    } catch {
      unsupported = true;
      quake = SIGLUS_WEBGL_IDENTITY_LIVE_QUAKE;
    }
  }
  return Object.freeze({
    specs: Object.freeze(liveSpecs),
    hasUnsupportedQuake: unsupported,
    hasQuake,
    quake,
    zoomCenterOffset: Object.freeze(liveQuakeZoomCenterOffset(liveSpecs, now)),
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
