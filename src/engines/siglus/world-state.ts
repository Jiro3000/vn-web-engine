import {siglusTruncateInt32} from './math.js';
import {siglusRawNow} from './clock.js';
import {evalObjectIntEvent, type ObjectIntEvent} from './object-events.js';
import type {WipeRange} from './syscom-state.js';

export interface RealCounter {
  start: number;
  from: number;
  pausedAt?: number;
  range?: {to: number; duration: number; loop?: boolean};
}

export type {ActiveFrameAction, SavedFrameAction} from './frame-actions.js';

export interface SiglusWorld {
  values: number[];
  extra234: number;
  extra238: number;
  flags: boolean[];
  view240: number;
  view244: number;
  view24c: number;
  extraBc: number;
  extraC4: number;
  extra114: number;
  extra11c: number;
  id0: number;
  intEvents: Map<string, ObjectIntEvent>;
}

export interface SiglusWorldSave {
  values: number[];
  extra234: number;
  extra238: number;
  flags: boolean[];
  view240: number;
  view244: number;
  view24c: number;
  extraBc: number;
  extraC4: number;
  extra114: number;
  extra11c: number;
  id0: number;
  intEvents?: [
    string,
    {
      mode: number;
      from: number;
      target: number;
      duration: number;
      delay: number;
      easing: number;
      elapsed: number;
    },
  ][];
}

export function freshSiglusWorld(): SiglusWorld {
  return {
    values: [0, 0, -1000, 0, 0, 0, 0, 1, 0],
    // Reset leaf 0x617ad0 stores 450 at +0x234 (0x617eb8: imm 0x1c2) and
    // -1000 at +0x114/+0x11c (0x617be8/0x617bfc: imm 0xfffffc18); the alloc
    // grow path (0x618682) runs that leaf on the new element.
    extra234: 450,
    extra238: 0,
    flags: [false, false, false, false],
    view240: 0,
    view244: 0,
    view24c: 0,
    extraBc: 0,
    extraC4: 0,
    extra114: -1000,
    extra11c: -1000,
    id0: 0,
    intEvents: new Map(),
  };
}

/**
 * Native reset leaf 0x617ad0: stores the fresh channel defaults
 * (values[2] -1000 at +0x104/0x617bb6, values[7] 1 at +0x1e0/0x617de6),
 * 450 at +0x234 (0x617eb8), -1000 at +0x114/+0x11c, and -1 at +0x248
 * (no TS field). It does not store +0xa0 (id0, set to the element index
 * by the alloc grow at 0x61867c), +0x23c, or +0x240/+0x244/+0x24c, so a
 * reset retains id0 and the view240/244/24c fields. intEvents cleared.
 */
export function resetSiglusWorld(world: SiglusWorld): void {
  world.values = [0, 0, -1000, 0, 0, 0, 0, 1, 0];
  world.extra234 = 450;
  world.extra238 = 0;
  world.flags = [false, false, false, false];
  world.extraBc = 0;
  world.extraC4 = 0;
  world.extra114 = -1000;
  world.extra11c = -1000;
  world.intEvents.clear();
}

export function evalSiglusWorldValue(
  world: SiglusWorld,
  chan: number,
  now = siglusRawNow(),
): number {
  const key = `w:${chan}`;
  const ev = world.intEvents.get(key);
  if (ev) {
    const v = evalObjectIntEvent(ev, now);
    if (v !== undefined) {
      world.values[chan] = siglusTruncateInt32(v);
      if (ev.mode === 0 && now >= ev.endAt) world.intEvents.delete(key);
    }
  }
  return world.values[chan]!;
}

/**
 * Native 1.1.141.3 0x5c91e0 (counter.get): exact x86 range arithmetic.
 * - duration <= 0 returns `to` (0x5c91ed..0x5c91fd)
 * - from === to returns `to` (0x5c920b..0x5c9212)
 * - q = cvttsd2si((double(elapsed|0) * double((to - from)|0)) / double(duration)) (0x5c9213..0x5c9243)
 * - loop mode: return from + (q % diff) via signed idiv (0x5c9249..0x5c9252)
 * - non-loop mode: clamp (from + q) into [min(from, to), max(from, to)] (0x5c9253..0x5c927c)
 */
export function evalSiglusCounterValue(counter: RealCounter | undefined, elapsed: number): number {
  if (!counter) return 0;
  const {from, range} = counter;
  if (!range) return (from + Math.trunc(elapsed)) | 0;
  if (range.duration <= 0) return range.to | 0;
  const fromI = from | 0;
  const toI = range.to | 0;
  if (fromI === toI) return toI;
  const e = Math.trunc(elapsed) | 0;
  const diff = (toI - fromI) | 0;
  const q = siglusTruncateInt32((e * diff) / range.duration);
  if (range.loop) {
    return (fromI + (q % diff)) | 0;
  }
  const val = (fromI + q) | 0;
  const lo = fromI > toI ? toI : fromI;
  const hi = fromI > toI ? fromI : toI;
  return val < lo ? lo : val > hi ? hi : val;
}

/**
 * Native 1.1.141.3 0x616060: inclusive lexicographical check of (order, layer) against
 * (startOrder, startLayer)..(endOrder, endLayer).
 */
export function isInSiglusWipeRange(
  order: number,
  layer: number,
  range: WipeRange | undefined,
): boolean {
  if (!range) return true;
  return (
    (range.startOrder < order || (range.startOrder === order && range.startLayer <= layer)) &&
    (order < range.endOrder || (order === range.endOrder && layer <= range.endLayer))
  );
}
