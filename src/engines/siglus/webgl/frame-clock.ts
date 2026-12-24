/**
 * Deterministic frame-synchronous evaluator for the Siglus WebGL2
 * compositor. One call evaluates every live channel of an object at the
 * single unified timestamp `now` — intEvents, WAAPI-carried
 * position/scale events, offset (rep) events, the opacity tuple,
 * pattern cycle, GAN, weather, stage quake, and stage effects — and
 * returns an immutable `SiglusRenderQuad` snapshot. No channel reads
 * its own clock: there is no `performance.now()`, no WAAPI
 * `Animation`, and no requestAnimationFrame sampling anywhere in this
 * module, so two evaluations at the same `now` are bit-identical and a
 * whole scene evaluated through `evaluateSiglusSceneFrame` shares one
 * timestamp exactly like the native compose tick.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - IntEvent eval leaf 0x5d3d40: mode -1 leaves the current at the base
 *   value ([ecx+0x4] stored to [ecx+0x18] at 0x5d3d47, `cmp edi,-1` /
 *   `je` at 0x5d3d4a), elapsed is signed `cur_time - delay` from int32
 *   fields (+0x08 minus +0x10 at 0x5d3d53..0x5d3d56), a finished
 *   one-shot stores loop_type -1 (0x5d3d70) leaving the base current,
 *   mode 1/2 take signed `idiv` remainders (0x5d3d8c / 0x5d3d9b, the
 *   turn period doubled at 0x5d3d97 and reflected at 0x5d3da3), the
 *   easing selector is field +0x24 (read at 0x5d3da9), and every result
 *   truncates via `cvttsd2si` (0x5d3de4 / 0x5d3e29 / 0x5d3e6b). This
 *   module delegates that arithmetic to `evalObjectIntEvent` and only
 *   re-anchors saved (unanchored) clocks onto `now`.
 * - Compose tick 0x5fe5b0 snapshots the evaluated currents: positions
 *   plus every rep channel summed, scale permille /1000.0 (`divss` at
 *   0x5fe6f8), rotate tenths /10.0 (`divss` at 0x5fe745), and the
 *   transparency chain truncating by 255 per level (0x5feb3f, `sar` 7
 *   at 0x5feb5a) with the sprite copy keeping the low byte (0x6388e6).
 * - Effect compose 0x637ef0 folds each matching slot's byte currents
 *   (low bytes via `movzx` in the caller 0x61fcf0) with screen blends
 *   (0x6380b1..), the tint `idiv` weights (0x6381a6, skipped when both
 *   rates are zero at the `je` on 0x638185), saturating adds
 *   (`cmova` at 0x63827b), and clip intersection (0x6382c6..).
 * - Quake calc 0x60a3a0: zoom power clamped [0,255] (`cmovg` at
 *   0x60a6e1), peak = trunc(0x3e800/(256-power)) (`idiv` at 0x60a6f1),
 *   mid = trunc((peak-1000)/2)+1000 (0x60a6f6..0x60a705); finite totals
 *   gate at the int32 imul product (0x60a3f1) and the decay stage at
 *   0x60a784 rescales outputs. Vector/zoom waveforms are reused from
 *   display-quake.ts, which pins those helpers at 0x60a404/0x60a549 and
 *   the quadratic ease helpers 0x5bf610/0x5bf6b0.
 * - GAN tick 0x69243c: nonpositive total still selects a frame (signed
 *   `jle` at 0x692440), looping reduces the clock modulo the total
 *   (`idiv` at 0x6924a7), and the first cumulative end >= phase wins
 *   (`cmp [eax+0x18],edx` / `jge` at 0x6924b6..0x6924b9).
 * - Weather spawn/tick/draw at 0x605930 / 0x605e10 / 0x605f80, reused
 *   through `weatherParticle` with the same per-particle seed stream
 *   the DOM layer builds in renderWeather.
 * - Placement/pivot math (pos + reps + frame.xy - frame.center -
 *   center, pivot += centerRep) reuses `computeObjectPlacement`, the
 *   recovered 0x6f1865..0x6f1921 / 0x62a170 formulas.
 * - Child propagation: the tick first folds the parent-record ints
 *   at +0x12b0 into the snapshot (`mov ecx,[esi+0x12b0]` at 0x5feb70,
 *   z int `add` at 0x5feb80, x `addss` at 0x5feb90, y `addss` at
 *   0x5febb0, transparency byte `movzx` at 0x5febb8). The draw
 *   preparation then calls the tick (`call 0x5fe5b0` at 0x5fc858) and,
 *   when a parent record is passed down, the snapshot-record compose
 *   leaf (`call 0x638350` at 0x5fc875 with the child snapshot in ecx
 *   and the parent snapshot in edx). That leaf scales the child
 *   position about the parent centreRep field (+0x2c: `subss` at
 *   0x6383ab, `mulss` by parent scale at 0x6383b0, `addss` back at
 *   0x6383b5), rotates the scaled offset by the parent Z rotation
 *   only (cosf call 0x562ed0 at 0x638405, sinf call 0x562ef0 at
 *   0x638422, `x' = cos·dx − sin·dy` via `subss` at 0x63843a), adds
 *   the parent position (+0x14 `addss` at 0x63849a), multiplies all
 *   three scales (`mulss` at 0x6384bd..) and adds all three rotations
 *   (`addss` at 0x6384ea..), multiplies transparency trunc-by-255
 *   (`mov ecx,[ebx+0x78]` at 0x638575, `sar` 7 chain), and intersects
 *   destination clips (parent-enabled gate `cmp [ebx+0x50],0` at
 *   0x638517, max/min edges at 0x638523..0x638554). The child
 *   centreRep is folded into pos/centre afterwards (0x5fc8e2..
 *   0x5fc979) and the sprite copy repeats it (pos += centreRep at
 *   0x638824..0x63882e, pivot = centre + centreRep at 0x638851..).
 *   The evaluator below folds each ancestor exactly once per level
 *   in that B-record domain, so `x/y/z`, scale, rotation,
 *   transparency and clip on every quad are the fully composed
 *   stage values and the corners are baked from the totals.
 *
 * Deliberate divergences from the DOM/WAAPI render paths, all in favor
 * of the native integer tick: WAAPI-carried axis events are evaluated
 * with the native quadratic easings and truncated to integers (the DOM
 * path interpolates CSS floats and can differ by <1 game pixel);
 * pattern channel 90 uses the native interpolated intEvent current
 * computed by the intEvent evaluator leaf 0x5d3d40 (mode-0 finish gate
 * `mov dword ptr [ecx+0x20], -1` at 0x5d3d70, loop `idiv` at 0x5d3d8c,
 * turn period doubling/reflection at 0x5d3d97..0x5d3da7, easing field
 * +0x24 read at 0x5d3da9 and `cvttsd2si` truncations at 0x5d3de4/
 * 0x5d3e29/0x5d3e6b; patno base/current field +0x374 is written by
 * the patno setter 0x5ff2c0) instead of the DOM discrete step sequence;
 * pattern-cycle and ch:90 cuts both resolve the selected `Graphic`
 * from `object.frames` on the unified timestamp, so the quad bounds,
 * pivot and source-clip UVs come from that cut's
 * `x/y/width/height/centerX/centerY` and a negative/out-of-range or
 * missing cut contributes no geometry (hidden); and the transparency
 * chain truncates by 255 at every rep level like 0x5feb3f instead of
 * multiplying float opacity factors.
 */
import type {GanFrame} from '../../../formats/siglus/gan.js';
import {computeColorMatrix, computeObjectPlacement} from '../mwnd.js';
import {
  evalObjectIntEvent,
  objectGanElapsed,
  type DrawObject,
  type Graphic,
  type ObjectIntEvent,
} from '../object-events.js';
import {siglusTruncateInt32} from '../math.js';
import {weatherParticle} from '../weather.js';
import {siglusVecQuakeDisplacement, siglusZoomQuakePermille} from '../display-quake.js';
import {
  siglusComposeEffectTintChannel,
  siglusEffectColorByte,
  siglusEffectPropertyDefault,
  siglusEffectTintWeights,
  siglusSaturatingAddEffectByte,
  siglusScreenBlendEffectByte,
  type SiglusStageEffectSlot,
} from '../screen-effects.js';
import {isInSiglusWipeRange} from '../world-state.js';
import type {
  SiglusFrameClockContext,
  SiglusFrameClockObjects,
  SiglusFrameQuakeSpec,
  SiglusMaskSource,
  SiglusRenderClip,
  SiglusRenderEffect,
  SiglusRenderGan,
  SiglusRenderQuad,
  SiglusRenderQuake,
  SiglusRenderScene,
} from './types.js';

/** Native virtual addresses verified in anemoi SiglusEngine.exe 1.1.141.3. */
export const SIGLUS_FRAME_CLOCK_VA = {
  /** Compose tick 0x5fe5b0: channel currents → float snapshot fields. */
  composeTick: 0x5fe5b0,
  /** `divss` by 1000.0 ([0xa86e1c]) for scale permille at 0x5fe6f8. */
  scaleDiv1000: 0x5fe6f8,
  /** `divss` by 10.0 / `mulss` deg2rad for rotations at 0x5fe745. */
  rotateDiv10Deg2Rad: 0x5fe745,
  /** Transparency trunc-by-255 chain `sar` 7 at 0x5feb5a. */
  transparencyTruncSar7: 0x5feb5a,
  /** Tick parent-record fold head: `mov ecx,[esi+0x12b0]` at 0x5feb70. */
  tickParentFold: 0x5feb70,
  /** Draw-prep call of the compose tick at 0x5fc858. */
  drawPrepTickCall: 0x5fc858,
  /** Draw-prep call of snapshot-record compose B at 0x5fc875. */
  drawPrepComposeCall: 0x5fc875,
  /** Snapshot-record compose leaf B (centreRep pivot, +0x2c field). */
  composeRecordB: 0x638350,
  /** `mulss` by parent scaleX in compose B at 0x6383b0. */
  composeScaleX: 0x6383b0,
  /** cosf call (0x562ed0) for parent Z rotation in compose B at 0x638405. */
  composeCosZ: 0x638405,
  /** sinf call (0x562ef0) for parent Z rotation in compose B at 0x638422. */
  composeSinZ: 0x638422,
  /** `subss` forming `cos·dx − sin·dy` in compose B at 0x63843a. */
  composeRotateSub: 0x63843a,
  /** `addss` of parent position x in compose B at 0x63849a. */
  composeAddParentPosX: 0x63849a,
  /** Scale multiply head in compose B at 0x6384bd. */
  composeScaleMul: 0x6384bd,
  /** Rotation add head in compose B at 0x6384ea. */
  composeRotateAdd: 0x6384ea,
  /** Destination-clip parent-enabled gate in compose B at 0x638517. */
  composeClipGate: 0x638517,
  /** Transparency multiply head in compose B at 0x638575. */
  composeTransparencyMul: 0x638575,
  /** Draw-record compose leaf A (shifted layout, same formula). */
  composeRecordA: 0x637ef0,
  /** Sprite copy pos += centreRep at 0x638824. */
  spriteCopyPosCentreRep: 0x638824,
  /** Sprite copy pivot = centre + centreRep at 0x638851. */
  spriteCopyPivotCentreRep: 0x638851,
  /** Point helper `pos + R·S·(point − pivot)` at 0x703e30. */
  transformPoint: 0x703e30,
} as const;

/**
 * Fully folded ancestor record passed from a parent quad to its
 * children, in the native snapshot-record B domain of the compose
 * leaf at 0x638350: `pos` is the folded position float triple,
 * `centreRep` is the parent's own centreRep triple (the +0x2c pivot
 * field the leaf scales about; folds never rewrite it), scale and
 * rotation are the ancestor totals (permille / tenths), and
 * transparency/clip are the folded values.
 */
interface SiglusFoldedAncestor {
  readonly pos: readonly [number, number, number];
  readonly centreRep: readonly [number, number, number];
  readonly scalePermille: readonly [number, number, number];
  readonly rotateTenths: readonly [number, number, number];
  /** Composed visibility bit (compose B record +0: own && parent). */
  readonly visible: boolean;
  readonly transparency: number;
  readonly clip?: SiglusRenderClip;
}

/** Native trunc-by-255 multiply (imul + `sar` 7 chain at 0x5feb5a). */
function trunc255Multiply(a: number, b: number): number {
  return Math.trunc(Math.imul(a | 0, b | 0) / 255);
}

/**
 * Destination-clip intersection in the compose-B order (0x638517):
 * a disabled parent leaves the child clip untouched, an enabled
 * parent with a disabled child copies the parent edges, and two
 * enabled clips intersect (max left/top, min right/bottom).
 */
function foldDestinationClip(
  parentClip: SiglusRenderClip | undefined,
  ownClip: SiglusRenderClip,
): SiglusRenderClip {
  if (!parentClip?.enabled) return ownClip;
  if (!ownClip.enabled) return {...parentClip};
  return {
    enabled: true,
    left: Math.max(parentClip.left, ownClip.left),
    top: Math.max(parentClip.top, ownClip.top),
    right: Math.min(parentClip.right, ownClip.right),
    bottom: Math.min(parentClip.bottom, ownClip.bottom),
  };
}

function assertFrameTimestamp(now: number): void {
  if (!Number.isFinite(now)) {
    throw new TypeError('Siglus frame clock timestamp must be a finite number');
  }
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}

/**
 * Elapsed milliseconds for a possibly staged event: an unanchored event
 * restored from a save carries a frozen `savedElapsed` and only starts
 * running when a wipe reanchors it (mirrors `serializeDrawObject`).
 */
function eventElapsed(event: {started: number; savedElapsed?: number}, now: number): number {
  return event.savedElapsed ?? Math.max(0, now - event.started);
}

/** Native 0x5d3d40 evaluation with a frozen saved clock re-anchored onto `now`. */
function evalIntEvent(event: ObjectIntEvent, now: number): number | undefined {
  if (event.savedElapsed === undefined) return evalObjectIntEvent(event, now);
  return evalObjectIntEvent({...event, started: now - event.savedElapsed}, now);
}

/**
 * Active cut index of a `patternCycle` at `now`: elapsed is the
 * anchored clock (`started` or frozen `savedElapsed` from staged
 * restores), each cut occupies `duration / count` ms, and the index is
 * clamped to `[0, count - 1]`. A nonpositive count or duration falls
 * back to the object's base `pattern` (the idle/settled form).
 */
export function siglusPatternCycleIndex(
  cycle: NonNullable<DrawObject['patternCycle']>,
  basePattern: number,
  now: number,
): {index: number; elapsed: number} {
  const elapsed = eventElapsed(cycle, now);
  const index =
    cycle.count > 0 && cycle.duration > 0
      ? Math.min(
          cycle.count - 1,
          Math.floor(((elapsed % cycle.duration) / cycle.duration) * cycle.count),
        )
      : basePattern;
  return {index, elapsed};
}

/**
 * Resolved pattern state at `now`: `patternCycle` wins over a `ch:90`
 * intEvent, whose native evaluator current (0x5d3d40) is read through
 * the unified timestamp including delay, mode 0/1/2, easing and the
 * patno base fallback. Negative cuts and out-of-range cuts resolve to
 * `undefined` through `siglusPatternCutGraphic`, so the quad hides
 * exactly like a missing pattern.
 */
export function siglusEvaluatePatternState(
  object: DrawObject,
  now: number,
): {pattern: number; patternCycle?: SiglusRenderQuad['patternCycle']} {
  let pattern = object.pattern;
  let patternCycle: SiglusRenderQuad['patternCycle'];
  if (object.patternCycle) {
    const cycle = object.patternCycle;
    const evaluated = siglusPatternCycleIndex(cycle, pattern, now);
    pattern = evaluated.index;
    patternCycle = {
      count: cycle.count,
      duration: cycle.duration,
      elapsed: evaluated.elapsed,
      index: evaluated.index,
    };
  } else if (object.intEvents?.has('ch:90')) {
    pattern = channelValue(object, 'ch:90', pattern, now);
  }
  return {pattern, ...(patternCycle ? {patternCycle} : {})};
}

/** Selected `Graphic` cut for a resolved pattern, or undefined when hidden/missing. */
export function siglusPatternCutGraphic(object: DrawObject, pattern: number): Graphic | undefined {
  return pattern >= 0 && pattern < object.frames.length ? object.frames[pattern] : undefined;
}

function channelValue(object: DrawObject, key: string, base: number, now: number): number {
  const event = object.intEvents?.get(key);
  return event ? (evalIntEvent(event, now) ?? base) : base;
}

/**
 * Native one-shot tuple interpolation (mode-0 shape of 0x5d3d40):
 * signed elapsed minus delay, finished returns the target, still in
 * delay returns the start, easings 0/1/2 are the native linear /
 * quadratic-in / quadratic-out formulas truncated to int32, and any
 * other easing holds the start value until the finish (the steps(1)
 * fallback of `eventEasing`).
 */
function tupleInterp(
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
  if (easing === 0) return siglusTruncateInt32((delta * t) / dur + from);
  if (easing === 1) return siglusTruncateInt32((delta * t * t) / dur / dur + from);
  if (easing === 2) return siglusTruncateInt32(to - (delta * (t - dur) * (t - dur)) / dur / dur);
  return from;
}

function cubicBezierFunction(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): (u: number) => number {
  const axis = (a: number, b: number, t: number): number =>
    3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t * t * t;
  return (u: number): number => {
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    let lo = 0;
    let hi = 1;
    let t = u;
    for (let i = 0; i < 32; i++) {
      const x = axis(x1, x2, t);
      if (Math.abs(x - u) < 1e-7) break;
      if (x < u) lo = t;
      else hi = t;
      t = (lo + hi) / 2;
    }
    return axis(y1, y2, t);
  };
}

const NAMED_EASINGS: Readonly<Record<string, readonly [number, number, number, number]>> = {
  ease: [0.25, 0.1, 0.25, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
};

/** Pure-JS equivalent of the CSS easing carried by WAAPI axis events. */
export function siglusFrameEasingFunction(easing: unknown): (u: number) => number {
  if (typeof easing !== 'string') return (u) => u;
  const text = easing.trim().toLowerCase();
  if (text === 'linear' || text === '') return (u) => u;
  const named = NAMED_EASINGS[text];
  if (named) return cubicBezierFunction(named[0], named[1], named[2], named[3]);
  const steps = /^steps\(\s*(\d+)\s*(?:,\s*([a-z-]+)\s*)?\)$/.exec(text);
  if (steps) {
    const count = Math.max(1, Number(steps[1]));
    const jumpStart = steps[2] === 'start' || steps[2] === 'jump-start';
    return (u: number): number => {
      if (u >= 1) return 1;
      if (u <= 0) return jumpStart ? 1 / count : 0;
      const step = Math.floor(u * count);
      return jumpStart ? Math.min(1, (step + 1) / count) : step / count;
    };
  }
  const bezier = /^cubic-bezier\(([^)]*)\)$/.exec(text);
  if (bezier) {
    const parts = bezier[1]!.split(',').map((part) => Number(part.trim()));
    if (parts.length === 4 && parts.every((part) => Number.isFinite(part))) {
      return cubicBezierFunction(parts[0]!, parts[1]!, parts[2]!, parts[3]!);
    }
  }
  return (u) => u;
}

/** Iteration progress (pre-easing) of a WAAPI timing block at `elapsed`. */
function waapiProgress(time: KeyframeAnimationOptions, elapsed: number): number {
  const duration = Number(time.duration ?? 0);
  const delay = Number(time.delay ?? 0);
  const iterations = time.iterations === undefined ? 1 : Number(time.iterations);
  const local = elapsed - delay;
  if (local < 0) return 0;
  if (!(duration > 0)) return 1;
  const alternate = time.direction === 'alternate';
  if (Number.isFinite(iterations)) {
    const total = duration * Math.max(0, iterations);
    if (local >= total) {
      if (!(iterations > 0)) return 1;
      const last = Math.ceil(iterations) - 1;
      return alternate && last % 2 === 1 ? 0 : 1;
    }
  }
  const iteration = Math.floor(local / duration);
  let fraction = (local - iteration * duration) / duration;
  if (alternate && iteration % 2 === 1) fraction = 1 - fraction;
  return fraction;
}

/** Interpolated integer value of a WAAPI axis event at `elapsed`. */
function waapiAxisValue(
  from: number,
  to: number,
  time: KeyframeAnimationOptions,
  elapsed: number,
): number {
  // The DOM paths skip negative-duration WAAPI animations and sit on
  // the target; the native intEvent twin is already finished there too.
  if (Number(time.duration ?? 0) < 0) return to;
  const progress = siglusFrameEasingFunction(time.easing)(waapiProgress(time, elapsed));
  return siglusTruncateInt32(from + (to - from) * progress);
}

/** Looping intEvent (ch51/64/67/68) wins, then horizontal motion, then the WAAPI axis event. */
function evalPositionAxis(
  object: DrawObject,
  axis: 'x' | 'y',
  now: number,
): {value: number; horizontalOffset: number} {
  const raw = object[axis];
  const base = raw === undefined || raw === null ? 0 : raw;
  const event = object.intEvents?.get(axis === 'x' ? 'ch:51' : 'ch:64');
  if (event && event.mode !== 0) {
    return {value: evalIntEvent(event, now) ?? base, horizontalOffset: 0};
  }
  if (axis === 'x' && object.horizontalMotion) {
    const motion = object.horizontalMotion;
    const value = tupleInterp(
      motion.from,
      base,
      motion.duration,
      motion.delay,
      motion.easing,
      eventElapsed(motion, now),
    );
    return {value, horizontalOffset: value - base};
  }
  const axisEvent = axis === 'x' ? object.positionEvents?.x : object.positionEvents?.y;
  if (axisEvent) {
    return {
      value: waapiAxisValue(axisEvent.from, base, axisEvent.time, eventElapsed(axisEvent, now)),
      horizontalOffset: 0,
    };
  }
  return {value: event ? (evalIntEvent(event, now) ?? base) : base, horizontalOffset: 0};
}

/** Looping scale intEvent (ch67/68) wins, then the WAAPI scale event. */
function evalScaleAxis(
  object: DrawObject,
  axis: 'x' | 'y',
  base: [number, number],
  now: number,
): number {
  const index = axis === 'x' ? 0 : 1;
  const event = object.intEvents?.get(axis === 'x' ? 'ch:67' : 'ch:68');
  if (event && event.mode !== 0) return evalIntEvent(event, now) ?? base[index]!;
  const axisEvent = axis === 'x' ? object.scaleEvents?.x : object.scaleEvents?.y;
  if (axisEvent) {
    return waapiAxisValue(
      axisEvent.from,
      base[index]!,
      axisEvent.time,
      eventElapsed(axisEvent, now),
    );
  }
  return event ? (evalIntEvent(event, now) ?? base[index]!) : base[index]!;
}

/** Effective rep offsets for one axis plus their sum. */
function evalOffsetAxis(
  object: DrawObject,
  axis: 'x' | 'y',
  now: number,
): {sum: number; effective: number[]} {
  const bases = object.positionOffsets?.[axis] ?? [];
  const events = object.offsetEvents?.[axis];
  const slots = new Set<number>();
  for (let slot = 0; slot < bases.length; slot++) slots.add(slot);
  for (const slot of events?.keys() ?? []) slots.add(slot);
  const effective: number[] = [];
  let sum = 0;
  for (const slot of slots) {
    const rawBase = bases[slot];
    const base = rawBase === undefined || rawBase === null ? 0 : rawBase;
    const event = events?.get(slot);
    let value = base;
    if (event && !(event.time.iterations === Infinity && !(Number(event.time.duration ?? 0) > 0))) {
      value = waapiAxisValue(event.from, event.to ?? base, event.time, eventElapsed(event, now));
    }
    effective[slot] = value;
    sum += value;
  }
  return {sum, effective};
}

/** Summed z_rep channel currents (intEvents `z_rep:<slot>`), base offsets when finished. */
function evalZRepSum(object: DrawObject, now: number): number {
  const bases = object.positionOffsets?.z ?? [];
  const slots = new Set<number>();
  for (let slot = 0; slot < bases.length; slot++) slots.add(slot);
  for (const key of object.intEvents?.keys() ?? []) {
    if (key.startsWith('z_rep:')) slots.add(Number(key.slice(6)));
  }
  let sum = 0;
  for (const slot of slots) {
    const rawBase = bases[slot];
    const base = rawBase === undefined || rawBase === null ? 0 : rawBase;
    sum += channelValue(object, `z_rep:${slot}`, base, now);
  }
  return sum;
}

/**
 * Transparency at `now`: looping ch72 current or the opacity tuple is
 * the running value, then every tr_rep level multiplies with the
 * native trunc-by-255 chain (0x5feb3f).
 */
function evalTransparency(object: DrawObject, now: number): number {
  const base = object.transparency ?? 255;
  const trLoop = object.intEvents?.get('ch:72');
  let running: number;
  if (trLoop && trLoop.mode !== 0) {
    running = evalIntEvent(trLoop, now) ?? base;
  } else if (
    object.opacity &&
    (object.opacityStarted !== undefined || object.opacityElapsed !== undefined)
  ) {
    const elapsed = object.opacityElapsed ?? Math.max(0, now - (object.opacityStarted as number));
    const [target, duration, delay, easing, start] = object.opacity;
    running = tupleInterp(start, target, duration, delay, easing, elapsed);
  } else if (trLoop) {
    running = evalIntEvent(trLoop, now) ?? base;
  } else {
    running = base;
  }
  const trunc255Mul = (a: number, b: number): number => Math.trunc(Math.imul(a | 0, b | 0) / 255);
  let result = running | 0;
  for (const [slot, factor] of (object.trOffsets ?? []).entries()) {
    const event = object.intEvents?.get(`tr_rep:${slot}`);
    const evaluated = event ? evalIntEvent(event, now) : undefined;
    result = trunc255Mul(result, evaluated ?? factor);
  }
  return result;
}

function evalClipEdges(
  object: DrawObject,
  prefix: string,
  fallback: readonly [number, number, number, number],
  enabled: boolean,
  now: number,
): SiglusRenderClip {
  return {
    enabled,
    left: channelValue(object, `${prefix}:0`, fallback[0], now),
    top: channelValue(object, `${prefix}:1`, fallback[1], now),
    right: channelValue(object, `${prefix}:2`, fallback[2], now),
    bottom: channelValue(object, `${prefix}:3`, fallback[3], now),
  };
}

/** Context key for a GAN frame table (exact file name as loaded on the object). */
export function siglusGanSequenceKey(file: string, sequence: number): string {
  return `${file}:${sequence}`;
}

function evalGan(
  object: DrawObject,
  pattern: number,
  now: number,
  context: SiglusFrameClockContext,
): {snapshot: SiglusRenderGan; frame?: GanFrame} {
  const gan = object.gan!;
  const elapsed = Math.trunc(objectGanElapsed(gan, now));
  const loop = Boolean(gan.loop);
  const frames =
    gan.sequence === undefined
      ? undefined
      : context.ganSequences?.get(siglusGanSequenceKey(gan.file, gan.sequence));
  if (!frames?.length) {
    return {
      snapshot: {
        file: gan.file,
        ...(gan.sequence !== undefined ? {sequence: gan.sequence} : {}),
        loop,
        elapsed,
        phase: Math.max(0, elapsed),
        duration: 0,
        frameIndex: -1,
        pattern,
        alpha: 255,
        x: 0,
        y: 0,
      },
    };
  }
  const total = frames.reduce((sum, frame) => sum + (frame.duration | 0), 0) | 0;
  let phase: number;
  let frameIndex: number;
  if (total <= 0) {
    // Native tick 0x69243c: a nonpositive total still selects frame 0.
    phase = 0;
    frameIndex = 0;
  } else {
    const clock = loop
      ? ((elapsed % total) + total) % total
      : Math.min(Math.max(0, elapsed), total);
    phase = clock;
    frameIndex = frames.length - 1;
    let cumulative = 0;
    for (const [index, frame] of frames.entries()) {
      cumulative = (cumulative + (frame.duration | 0)) | 0;
      if (cumulative >= clock) {
        frameIndex = index;
        break;
      }
    }
  }
  const frame = frames[frameIndex]!;
  return {
    snapshot: {
      file: gan.file,
      ...(gan.sequence !== undefined ? {sequence: gan.sequence} : {}),
      loop,
      elapsed,
      phase,
      duration: total,
      frameIndex,
      pattern: frame.pattern,
      alpha: frame.alpha,
      x: frame.x,
      y: frame.y,
    },
    frame,
  };
}

function evalWeather(
  object: DrawObject,
  now: number,
  context: SiglusFrameClockContext,
): SiglusRenderQuad['weather'] {
  const weather = object.weather;
  if (!weather || weather.mode === 0) return undefined;
  const elapsed = Math.max(0, Math.trunc(now - weather.started));
  const width = context.width ?? 0;
  const height = context.height ?? 0;
  const count = weather.params[0] ?? 0;
  if (!(width > 0) || !(height > 0) || !(count > 0)) {
    return {mode: weather.mode, elapsed, particles: []};
  }
  // Same seed stream renderWeather builds for the DOM layer, so the
  // snapshot particles coincide with the mounted ones at this timestamp.
  let seed = weather.mode as number;
  for (const value of Object.values(weather.params)) seed = Math.imul(seed ^ value, 16777619);
  const particles = Array.from({length: count}, (_, index) => {
    const sample = weatherParticle(weather, width, height, seed ^ Math.imul(index + 1, 0x9e3779b1));
    const particle = sample(elapsed);
    return {
      x: particle.x,
      y: particle.y,
      scaleX: particle.scaleX,
      scaleY: particle.scaleY,
      opacity: particle.opacity,
      cut: particle.cut,
    };
  });
  return {mode: weather.mode, elapsed, particles};
}

function evaluateQuakes(
  specs: readonly SiglusFrameQuakeSpec[],
  now: number,
): {quake: SiglusRenderQuake; zoomCenterOffset: readonly [number, number]} {
  let dx = 0;
  let dy = 0;
  let zoomPermille = 1000;
  let zoomSeen = false;
  let active = false;
  let zoomCenterOffset: readonly [number, number] = [0, 0];
  for (const spec of specs) {
    const baseElapsed = spec.savedElapsed ?? Math.max(0, Math.trunc(now - spec.started));
    const endDuration = spec.endDuration ?? 0;
    const hasEnding = endDuration > 0 && spec.endStarted !== undefined;
    let rawElapsed = baseElapsed;
    let factor = 1;
    if (hasEnding) {
      const endElapsed = Math.max(0, Math.trunc(now - (spec.endStarted as number)));
      if (endElapsed >= endDuration) continue;
      factor = 1 - Math.min(1, endElapsed / endDuration);
      rawElapsed = (spec.endBaseElapsed ?? 0) + endElapsed;
      active = true;
    }
    if (spec.type === 'steps') {
      const steps = spec.steps ?? [];
      const total = steps.reduce((sum, [, , ms]) => sum + Math.max(0, ms), 0);
      if (!(total > 0) || rawElapsed >= total) continue;
      let cursor = 0;
      for (const [stepX, stepY, ms] of steps) {
        if (ms <= 0) continue;
        if (rawElapsed < cursor + ms) {
          dx += Math.trunc(stepX * factor) || 0;
          dy += Math.trunc(stepY * factor) || 0;
          active = true;
          break;
        }
        cursor += ms;
      }
      continue;
    }
    const period = spec.period | 0;
    if (!(period > 0)) continue;
    const cycles = spec.cycles | 0;
    const decayCycles = spec.decayCycles | 0;
    const infinite = cycles === 0 && decayCycles === 0;
    const total = Math.imul((cycles + decayCycles) | 0, period);
    const expired = !infinite && rawElapsed >= total;
    if (spec.type === 2) {
      const permille = siglusZoomQuakePermille(
        period,
        cycles,
        decayCycles,
        spec.power | 0,
      )(rawElapsed);
      const adjusted = hasEnding ? Math.trunc((permille - 1000) * factor) + 1000 : permille;
      if (!zoomSeen) {
        zoomSeen = true;
        zoomPermille = adjusted;
        zoomCenterOffset = [spec.centerX ?? 0, spec.centerY ?? 0];
      }
      if (!expired) active = true;
      continue;
    }
    const centered = spec.type === 1 || Boolean(spec.centered);
    const displacement = siglusVecQuakeDisplacement(
      period,
      cycles,
      decayCycles,
      spec.power | 0,
      spec.direction ?? [1, 0],
      centered,
    )(rawElapsed);
    dx += hasEnding ? Math.trunc(displacement[0]! * factor) || 0 : displacement[0]!;
    dy += hasEnding ? Math.trunc(displacement[1]! * factor) || 0 : displacement[1]!;
    if (!expired) active = true;
  }
  return {quake: {dx, dy, zoomPermille, active}, zoomCenterOffset};
}

/** Evaluated stage quake for a set of specs at one timestamp. */
export function evaluateSiglusQuakeFrame(
  specs: readonly SiglusFrameQuakeSpec[],
  now: number,
): SiglusRenderQuake {
  assertFrameTimestamp(now);
  return evaluateQuakes(specs, now).quake;
}

function effectRangeOf(props: ReadonlyMap<number, number>) {
  return {
    startOrder: props.get(28) ?? 0,
    startLayer: props.get(33) ?? siglusEffectPropertyDefault(33),
    endOrder: props.get(29) ?? 0,
    endLayer: props.get(34) ?? siglusEffectPropertyDefault(34),
  };
}

function slotCurrent(slot: SiglusStageEffectSlot, prop: number, now: number): number {
  const event = slot.events.get(prop + 14);
  if (event) {
    const value = evalIntEvent(event, now);
    if (value !== undefined) return value;
  }
  return slot.props.get(prop) ?? siglusEffectPropertyDefault(prop);
}

function parseColorMatrix(
  color: Parameters<typeof computeColorMatrix>[0],
): readonly number[] | undefined {
  const matrix = computeColorMatrix(color);
  if (!matrix) return undefined;
  const values = matrix.split(/\s+/).map(Number);
  return values.length === 20 && values.every((value) => Number.isFinite(value))
    ? values
    : undefined;
}

/**
 * Compose stage-effect slots into one record effect at `now`, folding
 * every slot intEvent current in and applying the native 0x637ef0
 * byte stages (screen blend, rate-weighted tint, saturating adds).
 * Returns undefined when no slot contributes a nonzero property or a
 * live event, mirroring the empty-slot suppression in screen-effects.
 */
export function composeSiglusRenderEffect(
  slots: Iterable<readonly [string, SiglusStageEffectSlot]>,
  now: number,
  affectAll = false,
): SiglusRenderEffect | undefined {
  assertFrameTimestamp(now);
  let visible = false;
  let x = 0;
  let y = 0;
  let z = 0;
  let mono = 0;
  let reverse = 0;
  let bright = 0;
  let dark = 0;
  let colorR = 0;
  let colorG = 0;
  let colorB = 0;
  let colorRate = 0;
  let addR = 0;
  let addG = 0;
  let addB = 0;
  for (const [, slot] of slots) {
    const curX = slotCurrent(slot, 0, now);
    const curY = slotCurrent(slot, 1, now);
    const curZ = slotCurrent(slot, 2, now);
    x += curX;
    y += curY;
    z += curZ;
    if (curX || curY || curZ) visible = true;
    const slotMono = siglusEffectColorByte(slotCurrent(slot, 3, now));
    const slotReverse = siglusEffectColorByte(slotCurrent(slot, 4, now));
    const slotBright = siglusEffectColorByte(slotCurrent(slot, 5, now));
    const slotDark = siglusEffectColorByte(slotCurrent(slot, 6, now));
    const slotRate = siglusEffectColorByte(slotCurrent(slot, 10, now));
    const slotAddR = siglusEffectColorByte(slotCurrent(slot, 11, now));
    const slotAddG = siglusEffectColorByte(slotCurrent(slot, 12, now));
    const slotAddB = siglusEffectColorByte(slotCurrent(slot, 13, now));
    if (
      slotMono ||
      slotReverse ||
      slotBright ||
      slotDark ||
      slotRate ||
      slotAddR ||
      slotAddG ||
      slotAddB
    )
      visible = true;
    for (const event of slot.events.values()) {
      if (evalIntEvent(event, now) !== undefined) {
        visible = true;
        break;
      }
    }
    mono = siglusScreenBlendEffectByte(mono, slotMono);
    reverse = siglusScreenBlendEffectByte(reverse, slotReverse);
    bright = siglusScreenBlendEffectByte(bright, slotBright);
    dark = siglusScreenBlendEffectByte(dark, slotDark);
    // Native tint gate (0x638183..0x638185): both rates zero skips the idiv.
    if (slotRate !== 0 || colorRate !== 0) {
      if (slotRate !== 0) {
        const [wSrc, wDst] = siglusEffectTintWeights(slotRate, colorRate);
        colorR = siglusComposeEffectTintChannel(slotCurrent(slot, 7, now), colorR, wSrc, wDst);
        colorG = siglusComposeEffectTintChannel(slotCurrent(slot, 8, now), colorG, wSrc, wDst);
        colorB = siglusComposeEffectTintChannel(slotCurrent(slot, 9, now), colorB, wSrc, wDst);
      }
      colorRate = siglusScreenBlendEffectByte(colorRate, slotRate);
    }
    addR = siglusSaturatingAddEffectByte(addR, slotAddR);
    addG = siglusSaturatingAddEffectByte(addG, slotAddG);
    addB = siglusSaturatingAddEffectByte(addB, slotAddB);
  }
  if (!visible) return undefined;
  const colorMatrix = parseColorMatrix({
    mono,
    reverse,
    bright,
    dark,
    colorR,
    colorG,
    colorB,
    colorRate,
    addR,
    addG,
    addB,
  });
  return {
    x,
    y,
    z,
    mono,
    reverse,
    bright,
    dark,
    colorR,
    colorG,
    colorB,
    colorRate,
    addR,
    addG,
    addB,
    affectAll,
    ...(colorMatrix ? {colorMatrix} : {}),
  };
}

function isFrontEffectSlot(key: string, context: SiglusFrameClockContext): boolean {
  return key.startsWith('38.') || (context.excallAllocated !== false && key.startsWith('65.1.'));
}

function evalQuadEffect(
  object: DrawObject,
  now: number,
  context: SiglusFrameClockContext,
): SiglusRenderEffect | undefined {
  if (!context.stageEffects?.size) return undefined;
  const order = object.order ?? 0;
  const layer = object.layer ?? 0;
  const entries: [string, SiglusStageEffectSlot][] = [];
  let affectAll = false;
  for (const entry of context.stageEffects) {
    if (!isFrontEffectSlot(entry[0], context)) continue;
    const range = effectRangeOf(entry[1].props);
    if (!isInSiglusWipeRange(order, layer, range)) continue;
    entries.push(entry);
    if (
      context.messageOrderLayer &&
      isInSiglusWipeRange(context.messageOrderLayer[0], context.messageOrderLayer[1], range)
    )
      affectAll = true;
  }
  return entries.length ? composeSiglusRenderEffect(entries, now, affectAll) : undefined;
}

/**
 * One object evaluated once, without recursing into children.
 * `ancestor` is the folded parent record from the compose-B fold
 * (0x638350, called at 0x5fc875 in draw preparation); when it is
 * absent a caller-supplied `context.parentOrigin` keeps the legacy
 * translation-only behaviour for standalone child evaluations.
 */
function evalObjectLocal(
  object: DrawObject,
  now: number,
  context: SiglusFrameClockContext,
  ancestor?: SiglusFoldedAncestor,
): {quad: Omit<SiglusRenderQuad, 'children'>; fold: SiglusFoldedAncestor} {
  const events: Record<string, number> = {};
  for (const [key, event] of object.intEvents ?? []) {
    const value = evalIntEvent(event, now);
    if (value !== undefined) events[key] = value;
  }
  const posX = evalPositionAxis(object, 'x', now);
  const posY = evalPositionAxis(object, 'y', now);
  const offsetsX = evalOffsetAxis(object, 'x', now);
  const offsetsY = evalOffsetAxis(object, 'y', now);
  const movementOffset = evalMovementOffset(object, now);
  // Own snapshot-record B position (tick 0x5fe5b0 stores at +0x12f4):
  // evaluated position plus every rep sum, before any ancestor fold.
  const ownPos: readonly [number, number, number] = [
    posX.value + offsetsX.sum,
    posY.value + offsetsY.sum + movementOffset,
    channelValue(object, 'ch:65', object.z ?? 0, now) + evalZRepSum(object, now),
  ];

  const scaleBase: [number, number] = [
    object.scale?.[0] === undefined || object.scale?.[0] === null ? 1000 : object.scale![0]!,
    object.scale?.[1] === undefined || object.scale?.[1] === null ? 1000 : object.scale![1]!,
  ];
  const ownScale: [number, number] = [
    evalScaleAxis(object, 'x', scaleBase, now),
    evalScaleAxis(object, 'y', scaleBase, now),
  ];
  const ownScaleZ = channelValue(object, 'ch:66', object.scaleZ ?? 1000, now);
  const ownRotateX = channelValue(object, 'ch:69', object.rotateX ?? 0, now);
  const ownRotateY = channelValue(object, 'ch:70', object.rotateY ?? 0, now);
  const ownRotateZ = channelValue(object, 'ch:71', object.rotateZ ?? 0, now);
  const center: [number, number] = [
    channelValue(object, 'ch:77', object.center?.[0] ?? 0, now),
    channelValue(object, 'ch:78', object.center?.[1] ?? 0, now),
  ];
  const centerZ = channelValue(object, 'ch:79', object.centerZ ?? 0, now);
  const centerRep: [number, number] = [
    channelValue(object, 'ch:80', object.centerRep?.[0] ?? 0, now),
    channelValue(object, 'ch:81', object.centerRep?.[1] ?? 0, now),
  ];
  const centerRepZ = channelValue(object, 'ch:82', object.centerRepZ ?? 0, now);

  const color = {
    mono: channelValue(object, 'ch:73', object.colorProps?.mono ?? 0, now),
    reverse: channelValue(object, 'ch:74', object.colorProps?.reverse ?? 0, now),
    bright: channelValue(object, 'ch:75', object.colorProps?.bright ?? 0, now),
    dark: channelValue(object, 'ch:76', object.colorProps?.dark ?? 0, now),
    colorRate: channelValue(object, 'ch:83', object.colorProps?.colorRate ?? 0, now),
    addR: channelValue(object, 'ch:84', object.colorProps?.addR ?? 0, now),
    addG: channelValue(object, 'ch:85', object.colorProps?.addG ?? 0, now),
    addB: channelValue(object, 'ch:86', object.colorProps?.addB ?? 0, now),
    colorR: channelValue(object, 'ch:87', object.colorProps?.colorR ?? 0, now),
    colorG: channelValue(object, 'ch:88', object.colorProps?.colorG ?? 0, now),
    colorB: channelValue(object, 'ch:89', object.colorProps?.colorB ?? 0, now),
  };

  const ownTransparency = evalTransparency(object, now);
  const ownClip = evalClipEdges(
    object,
    'dstClip',
    [object.clip?.[1] ?? 0, object.clip?.[2] ?? 0, object.clip?.[3] ?? 0, object.clip?.[4] ?? 0],
    Boolean(object.clip?.[0]),
    now,
  );

  // Ancestor folding in the snapshot-record B domain (compose leaf
  // 0x638350): scale the own position about the parent centreRep
  // pivot field (+0x2c), rotate by the parent total Z rotation only,
  // add the folded parent position, multiply scales, add rotations,
  // multiply transparency trunc-by-255, and intersect dst clips.
  let foldedPos: readonly [number, number, number] = ownPos;
  let foldedScalePermille: readonly [number, number, number] = [
    ownScale[0]!,
    ownScale[1]!,
    ownScaleZ,
  ];
  let foldedRotateTenths: readonly [number, number, number] = [ownRotateX, ownRotateY, ownRotateZ];
  let transparency = ownTransparency;
  let clip = ownClip;
  if (ancestor) {
    const parentScale = [
      ancestor.scalePermille[0]! / 1000,
      ancestor.scalePermille[1]! / 1000,
      ancestor.scalePermille[2]! / 1000,
    ] as const;
    const pivot = ancestor.centreRep;
    const scaled: readonly [number, number, number] = [
      pivot[0]! + (ownPos[0]! - pivot[0]!) * parentScale[0]!,
      pivot[1]! + (ownPos[1]! - pivot[1]!) * parentScale[1]!,
      pivot[2]! + (ownPos[2]! - pivot[2]!) * parentScale[2]!,
    ];
    const radiansZ = (ancestor.rotateTenths[2]! / 10) * (Math.PI / 180);
    const cosZ = Math.cos(radiansZ);
    const sinZ = Math.sin(radiansZ);
    const dx = scaled[0]! - pivot[0]!;
    const dy = scaled[1]! - pivot[1]!;
    foldedPos = [
      pivot[0]! + cosZ * dx - sinZ * dy + ancestor.pos[0]!,
      pivot[1]! + sinZ * dx + cosZ * dy + ancestor.pos[1]!,
      scaled[2]! + ancestor.pos[2]!,
    ];
    foldedScalePermille = [
      (ownScale[0]! * ancestor.scalePermille[0]!) / 1000,
      (ownScale[1]! * ancestor.scalePermille[1]!) / 1000,
      (ownScaleZ * ancestor.scalePermille[2]!) / 1000,
    ];
    foldedRotateTenths = [
      ownRotateX + ancestor.rotateTenths[0]!,
      ownRotateY + ancestor.rotateTenths[1]!,
      ownRotateZ + ancestor.rotateTenths[2]!,
    ];
    transparency = trunc255Multiply(ownTransparency, ancestor.transparency);
    clip = foldDestinationClip(ancestor.clip, ownClip);
  } else if (context.parentOrigin) {
    // Standalone child evaluation with a caller-supplied origin:
    // translation only, exactly as before ancestor folding landed.
    foldedPos = [
      context.parentOrigin[0]! + ownPos[0]!,
      context.parentOrigin[1]! + ownPos[1]!,
      ownPos[2]!,
    ];
  }
  const [x, y, z] = foldedPos;
  const recordVisible = (ancestor ? ancestor.visible : true) && object.visible !== false;
  const scale: [number, number] = [foldedScalePermille[0]!, foldedScalePermille[1]!];
  const scaleZ = foldedScalePermille[2]!;
  const [rotateX, rotateY, rotateZ] = foldedRotateTenths;
  const alphaByte = transparency & 0xff;
  const fold: SiglusFoldedAncestor = {
    pos: foldedPos,
    centreRep: [centerRep[0]!, centerRep[1]!, centerRepZ],
    scalePermille: foldedScalePermille,
    rotateTenths: foldedRotateTenths,
    visible: recordVisible,
    transparency,
    ...(clip.enabled ? {clip} : {}),
  };
  const sourceClip = evalClipEdges(
    object,
    'sourceClip',
    object.sourceClipBounds ?? [0, 0, 0, 0],
    Boolean(object.sourceClipEnabled),
    now,
  );

  const patternState = siglusEvaluatePatternState(object, now);
  let pattern = patternState.pattern;
  const patternCycle = patternState.patternCycle;

  let gan: SiglusRenderGan | undefined;
  let ganFrame: GanFrame | undefined;
  if (object.gan?.file) {
    const evaluated = evalGan(object, pattern, now, context);
    gan = evaluated.snapshot;
    ganFrame = evaluated.frame;
    if (ganFrame) pattern = ganFrame.pattern;
  }

  const weather = evalWeather(object, now, context);

  let mask: SiglusRenderQuad['mask'];
  if (object.mask !== undefined) {
    const source: SiglusMaskSource | undefined = context.masks?.get(object.mask);
    if (source) {
      mask = {
        slot: object.mask,
        ...(source.name !== undefined ? {name: source.name} : {}),
        x: source.xEvent ? (evalIntEvent(source.xEvent, now) ?? source.x) : source.x,
        y: source.yEvent ? (evalIntEvent(source.yEvent, now) ?? source.y) : source.y,
      };
    }
  }

  const {quake, zoomCenterOffset} = evaluateQuakes(context.quakes ?? [], now);
  const effect = evalQuadEffect(object, now, context);

  const frame = siglusPatternCutGraphic(object, pattern);
  const geometry = frame
    ? quadGeometry({
        object,
        frame,
        foldedPos,
        ganFrame,
        center,
        centerRep,
        scale,
        rotateX,
        rotateY,
        rotateZ,
        sourceClip,
        quake,
        zoomCenterOffset,
        context,
      })
    : undefined;

  const colorMatrix = parseColorMatrix(color);
  return {
    fold,
    quad: {
      name: object.name,
      ...(object.type !== undefined ? {type: object.type} : {}),
      ...(context.slotId !== undefined ? {slotId: context.slotId} : {}),
      ...(object.order !== undefined ? {order: object.order} : {}),
      ...(object.layer !== undefined ? {layer: object.layer} : {}),
      visible: ancestor && !ancestor.visible ? false : object.visible,
      pattern,
      x,
      y,
      z,
      offsetX: offsetsX.sum,
      offsetY: offsetsY.sum,
      horizontalOffset: posX.horizontalOffset,
      movementOffset,
      scale,
      scaleZ,
      rotateX,
      rotateY,
      rotateZ,
      center,
      centerZ,
      centerRep,
      centerRepZ,
      transparency,
      alphaByte,
      alpha: alphaByte / 255,
      color,
      ...(colorMatrix ? {colorMatrix} : {}),
      ...(object.blend !== undefined ? {blend: object.blend} : {}),
      ...(object.tonecurveNo !== undefined ? {tonecurveNo: object.tonecurveNo} : {}),
      ...(mask ? {mask} : {}),
      clip,
      sourceClip,
      ...(object.rect ? {rect: {...object.rect}} : {}),
      ...(gan ? {gan} : {}),
      ...(weather ? {weather} : {}),
      ...(patternCycle ? {patternCycle} : {}),
      ...(effect ? {effect} : {}),
      quake,
      ...(geometry ?? {}),
      events,
    },
  };
}

function evalMovementOffset(object: DrawObject, now: number): number {
  if (!object.movement) return 0;
  const [target, duration, delay, easing, start] = object.movement;
  const elapsed =
    object.movementElapsed ??
    (object.movementStarted === undefined ? 0 : Math.max(0, now - object.movementStarted));
  // The DOM movement is an additive translate that exists only while
  // the tuple is active; afterwards the element sits at its base y.
  if (!(duration >= 0) || elapsed >= duration + delay) return 0;
  return tupleInterp(start, target, duration, delay, easing, elapsed);
}

function quadGeometry(input: {
  object: DrawObject;
  frame: NonNullable<DrawObject['frames'][number]>;
  /** Folded snapshot position (own reps/movement plus ancestor fold). */
  foldedPos: readonly [number, number, number];
  ganFrame?: GanFrame;
  center: readonly [number, number];
  centerRep: readonly [number, number];
  /** Folded total scale permille (ancestor products included). */
  scale: readonly [number, number];
  /** Folded total rotations in tenths of a degree. */
  rotateX: number;
  rotateY: number;
  rotateZ: number;
  sourceClip: SiglusRenderClip;
  quake: SiglusRenderQuake;
  zoomCenterOffset: readonly [number, number];
  context: SiglusFrameClockContext;
}): {
  width: number;
  height: number;
  placedX: number;
  placedY: number;
  pivot: readonly [number, number];
  corners: readonly (readonly [number, number])[];
  uvs: readonly (readonly [number, number])[];
} {
  const {frame} = input;
  // foldedPos already carries the horizontal-motion interpolation,
  // every rep sum, the movement translateY and the ancestor fold,
  // so placement adds only the frame/centre offsets (no rep channels
  // are re-added here).
  const placement = computeObjectPlacement(
    {
      x: input.foldedPos[0]!,
      y: input.foldedPos[1]!,
      center: input.center,
      centerRep: input.centerRep,
    },
    frame,
  );
  // GAN frames offset their graphic by frame.x/y.
  const placedX = placement.placedX + (input.ganFrame?.x ?? 0);
  const placedY = placement.placedY + (input.ganFrame?.y ?? 0);
  const pivotX = placement.pivotX;
  const pivotY = placement.pivotY;
  const stagePivotX = placedX + pivotX;
  const stagePivotY = placedY + pivotY;
  const scaleX = input.scale[0]! / 1000;
  const scaleY = input.scale[1]! / 1000;
  // Point-helper order (0x703e30): scale about the pivot, then
  // RotationYawPitchRoll with roll = total rotateZ first, then
  // pitch = total rotateX, then yaw = total rotateY (row vectors).
  // Flat corners have z = 0 and the helper hardcodes sz = 1, so
  // scaleZ/pivotZ never enter the stage x/y corners. Screen-space
  // Z rotation is clockwise because stage Y points down.
  const toRad = (tenths: number): number => (tenths / 10) * (Math.PI / 180);
  const cosZ = Math.cos(toRad(input.rotateZ));
  const sinZ = Math.sin(toRad(input.rotateZ));
  const cosX = Math.cos(toRad(input.rotateX));
  const sinX = Math.sin(toRad(input.rotateX));
  const cosY = Math.cos(toRad(input.rotateY));
  const sinY = Math.sin(toRad(input.rotateY));
  const local: readonly (readonly [number, number])[] = [
    [0, 0],
    [frame.width, 0],
    [frame.width, frame.height],
    [0, frame.height],
  ];
  const zoomX =
    input.context.width !== undefined && input.quake.zoomPermille !== 1000
      ? input.context.width / 2 + input.zoomCenterOffset[0]
      : stagePivotX;
  const zoomY =
    input.context.height !== undefined && input.quake.zoomPermille !== 1000
      ? input.context.height / 2 + input.zoomCenterOffset[1]
      : stagePivotY;
  const toStage = (px: number, py: number): [number, number] => {
    const vx = (px - pivotX) * scaleX;
    const vy = (py - pivotY) * scaleY;
    // Rz (roll), then Rx (pitch), then Ry (yaw); z starts at 0 and
    // the pitched z feeds only the yawed x, exactly as in the
    // siglusRotationYawPitchRollMatrix product in transforms.ts.
    const rolledX = vx * cosZ - vy * sinZ;
    const rolledY = vx * sinZ + vy * cosZ;
    const pitchedY = rolledY * cosX;
    const pitchedZ = rolledY * sinX;
    let sx = stagePivotX + rolledX * cosY + pitchedZ * sinY;
    let sy = stagePivotY + pitchedY;
    if (input.quake.zoomPermille !== 1000) {
      const zoom = input.quake.zoomPermille / 1000;
      sx = zoomX + (sx - zoomX) * zoom;
      sy = zoomY + (sy - zoomY) * zoom;
    }
    return [sx + input.quake.dx, sy + input.quake.dy];
  };
  const corners = local.map(([px, py]) => toStage(px, py));
  const pivot = toStage(pivotX, pivotY);
  const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
  const u0 =
    input.sourceClip.enabled && frame.width > 0 ? clamp01(input.sourceClip.left / frame.width) : 0;
  const v0 =
    input.sourceClip.enabled && frame.height > 0 ? clamp01(input.sourceClip.top / frame.height) : 0;
  const u1 =
    input.sourceClip.enabled && frame.width > 0 ? clamp01(input.sourceClip.right / frame.width) : 1;
  const v1 =
    input.sourceClip.enabled && frame.height > 0
      ? clamp01(input.sourceClip.bottom / frame.height)
      : 1;
  return {
    width: frame.width,
    height: frame.height,
    placedX,
    placedY,
    pivot,
    corners,
    uvs: [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ],
  };
}

function sortedEntries(
  objects: ReadonlyMap<number, DrawObject>,
  visibleOnly: boolean,
  childSortType = 0,
): [number, DrawObject][] {
  const entries: [number, DrawObject][] = [];
  for (const entry of objects) {
    if (!visibleOnly || entry[1].visible) entries.push(entry);
  }
  return entries.sort(
    ([a, first], [b, second]) =>
      (childSortType === 1 ? (second.z ?? 0) - (first.z ?? 0) : 0) ||
      (first.order ?? 0) - (second.order ?? 0) ||
      (first.layer ?? 0) - (second.layer ?? 0) ||
      a - b,
  );
}

/**
 * Evaluate one live stage object and its subtree at the single
 * timestamp `now`, folding every ancestor into each descendant
 * exactly like the native draw preparation (tick at 0x5fc858, then
 * compose-B at 0x5fc875 per level): child positions are scaled
 * about the parent centreRep pivot and rotated by the parent total
 * Z rotation, scales multiply, rotations add, transparency
 * truncates by 255 per level, and destination clips intersect.
 * The result is deeply frozen and shares no references with the
 * live object graph.
 */
export function evaluateSiglusObjectFrame(
  object: DrawObject,
  now: number,
  context: SiglusFrameClockContext = {},
): SiglusRenderQuad {
  assertFrameTimestamp(now);
  if (!object || typeof object !== 'object') {
    throw new TypeError('Siglus frame clock requires a DrawObject');
  }
  return evaluateObjectSubtree(object, now, context, undefined);
}

function evaluateObjectSubtree(
  object: DrawObject,
  now: number,
  context: SiglusFrameClockContext,
  ancestor: SiglusFoldedAncestor | undefined,
): SiglusRenderQuad {
  const {quad: local, fold} = evalObjectLocal(object, now, context, ancestor);
  const children = object.children?.size
    ? sortedEntries(object.children, false, object.childSortType ?? 0).map(([slotId, child]) =>
        evaluateObjectSubtree(child, now, {...context, slotId, parentOrigin: undefined}, fold),
      )
    : [];
  return deepFreeze({...local, children});
}

/**
 * Evaluate a whole stage at one timestamp: visible objects in native
 * draw order, the composed screen effect, each front stage-effect slot
 * composed individually, and the stage quake — all at the same `now`.
 */
export function evaluateSiglusSceneFrame(
  objects: SiglusFrameClockObjects,
  now: number,
  context: SiglusFrameClockContext = {},
): SiglusRenderScene {
  assertFrameTimestamp(now);
  if (!objects || typeof objects !== 'object') {
    throw new TypeError('Siglus frame clock requires an object map');
  }
  const quads = sortedEntries(objects, true, 0).map(([slotId, object]) =>
    evaluateSiglusObjectFrame(object, now, {...context, slotId}),
  );
  const screenEntries = [...(context.stageEffects ?? [])].filter(([key]) => key.startsWith('70.'));
  const effect = screenEntries.length
    ? composeSiglusRenderEffect(screenEntries, now, true)
    : undefined;
  const stageEffects = [...(context.stageEffects ?? [])].flatMap((entry) => {
    if (!isFrontEffectSlot(entry[0], context)) return [];
    const composed = composeSiglusRenderEffect([entry], now);
    return composed ? [composed] : [];
  });
  const scene: SiglusRenderScene = {
    now,
    ...(context.width !== undefined ? {width: context.width} : {}),
    ...(context.height !== undefined ? {height: context.height} : {}),
    quads,
    ...(effect ? {effect} : {}),
    stageEffects,
    quake: evaluateQuakes(context.quakes ?? [], now).quake,
  };
  return deepFreeze(scene);
}
