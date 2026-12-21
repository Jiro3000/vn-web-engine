import {parseLayerOrders} from './mwnd.js';
import {
  siglusClockNow,
  siglusGameNow,
  siglusRawNow,
  siglusRealNow,
  type SiglusClockState,
} from './clock.js';
import {isInSiglusWipeRange} from './world-state.js';
import type {WipeRange} from './syscom-state.js';
import type {ObjectIntEvent, ScreenEffectState} from './object-events.js';
import type {Argument, Value} from './vm.js';

/**
 * One stage/screen effect slot (native effect struct, 0x320 bytes at
 * anemoi SiglusEngine.exe): intEvent channels at +0xa0..+0x2dc,
 * properties x/y/z at +0xa4/+0xd0/+0xfc, mono/reverse/bright/dark at
 * +0x128/+0x154/+0x180/+0x1ac, color_r/g/b/rate at
 * +0x1d8/+0x204/+0x230/+0x25c, add_r/g/b at +0x288/+0x2b4/+0x2e0,
 * begin/end_order at +0x308/+0x310, begin/end_layer at +0x30c/+0x314,
 * wipe_copy/wipe_erase booleans at +0x318/+0x31c.
 */
export interface SiglusStageEffectSlot {
  props: Map<number, number>;
  events: Map<number, ObjectIntEvent>;
}

export interface SiglusScreenEffectState {
  stageEffects: Map<string, SiglusStageEffectSlot>;
  // Native EXCALL draw pass runs only while [0xae1a54]+0x868 is set (gate at
  // 0x62036b, set by alloc at 0x5cb6e9); SiglusPlayer carries the same flag.
  // Only an explicit false suppresses 65.1.* slots so plain-object receivers
  // without the field keep the combined-preview behaviour.
  excallAllocated?: boolean;
  skipping?: boolean;
  game?: {
    config?: ReadonlyMap<string, string>;
  };
  mwndWindowOverrides?: ReadonlyMap<number, {order?: number; layer?: number}>;
  display?: {
    messageWindow?: number;
    setRangedEffects?(effects: RangedEffect[], message: (index: number) => [number, number]): void;
    setScreenEffect(state: ScreenEffectState): void;
    // Live WebGL2 presenter inputs (display-webgl.ts): the same slot map
    // reference the player mutates, so a present always evaluates the
    // current native currents (gate 0x61fe60, compose 0x637ef0) instead
    // of a stale aggregate snapshot.
    stageEffects?: ReadonlyMap<string, SiglusStageEffectSlot>;
    excallAllocated?: boolean;
    messageOrderLayer?: readonly [number, number];
    presenterNow?(): number;
  };
  delay?: (time: number, skippable?: boolean) => Promise<number>;
  // Optional SiglusPlayer helper override for plain-object .call() receivers
  // and test mocks. When present as an OWN property it replaces the computed
  // apply (see notifySiglusScreenEffects); the prototype wrapper on
  // SiglusPlayer is never own, so real players always take the computed path.
  applyScreenEffects?: () => void;
}

/**
 * Native 1.1.141.3 setters for effect props 3..13 clamp to [0, 255]
 * (negative stores 0, >255 stores 255): mono 0x54d750, reverse 0x54d780,
 * bright 0x54d7b0, dark 0x54d7e0, color_r 0x54d810, color_g 0x54d840,
 * color_b 0x54d870, color_rate 0x54d8a0, add_r 0x54d8d0, add_g 0x54d900,
 * add_b 0x54d930. Props 31/32 (wipe_copy/wipe_erase) store only 0|1 via
 * setne at 0x54e2c6..0x54e2cc and 0x54e2fb..0x54e301. All other props
 * (x/y/z 0x54e331/0x54e361/0x54e391, begin/end_order 0x54e764/0x54e794,
 * begin/end_layer 0x54e7bd/0x54e7e3) store the raw signed int32.
 */
export function clampSiglusEffectValue(prop: number, value: Value): number {
  const raw = Number(value) | 0;
  if (prop >= 3 && prop <= 13) return Math.min(255, Math.max(0, raw));
  if (prop === 31 || prop === 32) return raw !== 0 ? 1 : 0;
  return raw;
}

/**
 * Native 1.1.141.3 effect.init 0x609350 defaults: every property is 0
 * except begin_layer (33, +0x30c) = INT32_MIN at 0x609968 and end_layer
 * (34, +0x314) = INT32_MAX at 0x609972.
 */
export function siglusEffectPropertyDefault(prop: number): number {
  if (prop === 33) return -2147483648;
  if (prop === 34) return 2147483647;
  return 0;
}

export function siglusEffectSlot(
  state: SiglusScreenEffectState,
  key: string,
): SiglusStageEffectSlot {
  state.stageEffects ??= new Map<string, SiglusStageEffectSlot>();
  let slot = state.stageEffects.get(key);
  if (!slot) {
    slot = {props: new Map(), events: new Map()};
    state.stageEffects.set(key, slot);
  }
  return slot;
}

function notifySiglusScreenEffects(state: SiglusScreenEffectState): void {
  if (
    Object.hasOwn(state, 'applyScreenEffects') &&
    typeof state.applyScreenEffects === 'function'
  ) {
    state.applyScreenEffects();
    return;
  }
  siglusApplyScreenEffects(state);
}

export function siglusEffectProperty(
  state: SiglusScreenEffectState,
  key: string,
  prop: number,
  value?: Value,
): number {
  const slot = siglusEffectSlot(state, key);
  // 1.1.141.3 0x54e296 (effect prop 30): unconditional effect.init 0x609350.
  if (prop === 30) {
    slot.props.clear();
    slot.events.clear();
    notifySiglusScreenEffects(state);
    return 0;
  }
  if (value !== undefined) {
    slot.props.set(prop, clampSiglusEffectValue(prop, value));
    notifySiglusScreenEffects(state);
  }
  const existing = slot.props.get(prop);
  if (existing !== undefined) return existing;
  return siglusEffectPropertyDefault(prop);
}

/**
 * Native 1.1.141.3 wipe promotion in 0x616060 (effect loop at 0x616520):
 * when front.wipe_copy (+0x318) == 0 (cmp at 0x61654f) or back.wipe_erase
 * (+0x31c) == 1 (cmp at 0x616558), the back effect struct is copied over
 * the front slot and the back slot is re-initialized (0x609350 at
 * 0x616576). Copy-adjusted intEvent channels skip finished one-shot
 * events whose loop_type was set to -1 by the eval leaf (0x5d3d6e,
 * checked at 0x6099a3), so expired anchored events are not replayed.
 */
export function siglusPromoteStageEffectsOnWipe(
  state: SiglusScreenEffectState,
  now = siglusRawNow(),
  backPrefix = '37.',
  frontPrefix = '38.',
): void {
  if (!state.stageEffects?.size) return;
  const indices = new Set<string>();
  for (const key of state.stageEffects.keys()) {
    if (key.startsWith(backPrefix)) indices.add(key.slice(backPrefix.length));
    else if (key.startsWith(frontPrefix)) indices.add(key.slice(frontPrefix.length));
  }
  if (!indices.size) return;
  for (const idx of indices) {
    const backKey = `${backPrefix}${idx}`;
    const frontKey = `${frontPrefix}${idx}`;
    const front = state.stageEffects.get(frontKey);
    const back = state.stageEffects.get(backKey);
    const frontWipeCopy = front?.props.get(31) ?? 0;
    const backWipeErase = back?.props.get(32) ?? 0;
    if (frontWipeCopy === 0 || backWipeErase === 1) {
      if (back && (back.props.size > 0 || back.events.size > 0)) {
        const events = new Map<number, ObjectIntEvent>();
        for (const [ch, ev] of back.events) {
          if (ev.anchored && ev.mode === 0 && now >= ev.endAt) continue;
          const started = ev.anchored ? ev.started : now;
          events.set(ch, {
            ...ev,
            started,
            endAt: ev.mode === 0 ? started + ev.duration + ev.delay : Infinity,
            anchored: true,
          });
        }
        state.stageEffects.set(frontKey, {
          props: new Map(back.props),
          events,
        });
      } else {
        state.stageEffects.delete(frontKey);
      }
      state.stageEffects.delete(backKey);
    }
  }
  notifySiglusScreenEffects(state);
}

/**
 * Native 1.1.141.3 intevent leaf 0x55db90 shared by effect props 14..27
 * (channels dispatched at 0x54e5b7..0x54e723 in handler 0x54e240):
 * 0/7=set/set_real, 1/8=loop/loop_real (0x5d2100), 2/9=turn/turn_real
 * (0x5d2140), 3=end, 4/10=wait/wait_key, 5=check. Intevent ingestion
 * stores raw signed int32 dwords with no [0,255] clamp (set path stores
 * at 0x55dc06..0x55dc48: duration [edi+0xc], delay [edi+0x10], target
 * [edi+0x1c] and base [edi+0x04]; the clamp lives only in the direct
 * property setters above).
 */
function screenEffectNowOf(state: SiglusScreenEffectState, key: string): number {
  return siglusClockNow(state as unknown as SiglusClockState, key.startsWith('65.'));
}

export async function siglusEffectCommand(
  state: SiglusScreenEffectState,
  key: string,
  tail: readonly number[],
  args: readonly Argument[],
): Promise<number | undefined> {
  const slot = siglusEffectSlot(state, key);
  if (tail.length === 1 && tail[0] === 30) {
    slot.props.clear();
    slot.events.clear();
    notifySiglusScreenEffects(state);
    return 0;
  }
  if (tail.length === 2) {
    const channel = tail[0]!;
    const op = tail[1]!;
    // 1.1.141.3 0x54e5b7..0x54e723: intevent channels 14..27 map to props 0..13.
    const prop = channel >= 14 && channel <= 27 ? channel - 14 : -1;
    // Native handler 0x54e240: channel > 0x22 logs sev2 (string 0xa50af8
    // at 0x54e7eb..0x54e822) and reaches the success tail 0x54e82f
    // (`mov al,1`); direct-prop channels 0..13 in command form likewise
    // exit at the tail (form neither 0 nor 1, e.g. 0x54e2bb jne
    // 0x54e82f). Handled with the zero result slot, never undefined.
    if (prop < 0) return 0;
    if (op === 0 || op === 7) {
      // set / set_real: (target, time, delay, speed_mode[, start]).
      // The leaf stores the event unconditionally (0x55dc06..0x55dc48),
      // including zero/negative total durations, and overwrites the base
      // property (+0x04) with the target; a finished one-shot then simply
      // evaluates back to that base (eval leaf 0x5d3d68..0x5d3d78).
      const target = Number(args[0] ?? 0) | 0;
      const duration = Number(args[1] ?? 0) | 0;
      const waitDelay = Number(args[2] ?? 0) | 0;
      const easing = Number(args[3] ?? 0) | 0;
      const from = args.length >= 5 ? Number(args[4] ?? 0) | 0 : (slot.props.get(prop) ?? 0);
      const now = screenEffectNowOf(state, key);
      const anchored = !(key.startsWith('37.') || key.startsWith('65.2.'));
      slot.props.set(prop, target);
      slot.events.set(channel, {
        mode: 0,
        from,
        target,
        duration,
        delay: waitDelay,
        easing,
        started: now,
        endAt: now + Math.max(0, duration + waitDelay),
        ...(anchored ? {anchored: true} : {}),
      });
      notifySiglusScreenEffects(state);
      return 0;
    }
    if (op === 1 || op === 8 || op === 2 || op === 9) {
      // loop / loop_real (0x5d2100, mode=1 at 0x5d212e) & turn / turn_real
      // (0x5d2140, mode=2 at 0x5d216e): both leaves store the event
      // unconditionally (no duration cmp, so duration 0 still installs)
      // and preserve the base prop value (+0x04) rather than the target.
      const from = Number(args[0] ?? 0) | 0;
      const target = Number(args[1] ?? 0) | 0;
      const duration = Number(args[2] ?? 0) | 0;
      const waitDelay = Number(args[3] ?? 0) | 0;
      const easing = Number(args[4] ?? 0) | 0;
      const now = screenEffectNowOf(state, key);
      const anchored = !(key.startsWith('37.') || key.startsWith('65.2.'));
      slot.events.set(channel, {
        mode: op === 1 || op === 8 ? 1 : 2,
        from,
        target,
        duration,
        delay: waitDelay,
        easing,
        started: now,
        endAt: Infinity,
        ...(anchored ? {anchored: true} : {}),
      });
      notifySiglusScreenEffects(state);
      return 0;
    }
    if (op === 3) {
      // Native 1.1.141.3 0x55dd35 case 3: loop_type (+0x20) = -1, so the
      // current value restores to the base prop (+0x04).
      slot.events.delete(channel);
      notifySiglusScreenEffects(state);
      return 0;
    }
    if (op === 4 || op === 10) {
      // 1.1.141.3 0x55db90 cases 4/10 (0x55dd41/0x55dd9d) only build a wait
      // request (0x5521b0/0x681370); loop_type (+0x20) is untouched, so
      // loop/turn events survive wait/wait_key and only one-shot mode-0
      // events clear, mirroring the generic object intevent handler.
      // wait_key (10) returns 1 when the wait is interrupted (skip/key),
      // including the already-skipping fast path.
      const ev = slot.events.get(channel);
      if (ev && ev.mode === 0) {
        if (state.skipping) {
          slot.events.delete(channel);
          notifySiglusScreenEffects(state);
          return op === 10 ? 1 : 0;
        }
        const remaining = Math.ceil(ev.endAt - screenEffectNowOf(state, key));
        if (remaining > 0) {
          const skipped =
            typeof state.delay === 'function' ? await state.delay(remaining, op === 10) : 0;
          slot.events.delete(channel);
          notifySiglusScreenEffects(state);
          return op === 10 ? Number(skipped) : 0;
        }
        slot.events.delete(channel);
        notifySiglusScreenEffects(state);
      }
      return 0;
    }
    if (op === 5) {
      // Native 1.1.141.3 0x55de3c case 5: active iff loop_type (+0x20) != -1.
      const ev = slot.events.get(channel);
      if (!ev) return 0;
      if (!ev.anchored && (key.startsWith('37.') || key.startsWith('65.2.'))) {
        return Number(ev.mode !== 0 || ev.duration + ev.delay > 0);
      }
      if (ev.mode === 0 && screenEffectNowOf(state, key) >= ev.endAt) {
        slot.events.delete(channel);
        return 0;
      }
      return 1;
    }
    // Intevent leaf 0x55db90 default (past the op-5 cmp at 0x55de35):
    // sev-log at 0x55de52..0x55de6a then success tail 0x55de77, result
    // slot untouched. Unknown ops (e.g. 6) are handled no-ops (0).
    return 0;
  }
  return undefined;
}

export interface RangedEffect {
  value: ScreenEffectState;
  includes(order: number, layer: number): boolean;
  /**
   * Numeric (order, layer) range behind `includes` (native +0x308/+0x30c/
   * +0x310/+0x314, gate 0x61fe60..0x61fea0). Optional for callers that only
   * supply the predicate; the WebGL2 presenter's composer path gates by
   * predicate when no range is present.
   */
  range?: WipeRange;
}

// Anemoi 0x61fe60..0x61fead tests signed (order, layer) pairs per draw record.
function effectRangeOf(props: ReadonlyMap<number, number>): WipeRange {
  return {
    startOrder: props.get(28) ?? 0,
    startLayer: props.get(33) ?? siglusEffectPropertyDefault(33),
    endOrder: props.get(29) ?? 0,
    endLayer: props.get(34) ?? siglusEffectPropertyDefault(34),
  };
}

function effectRange(props: ReadonlyMap<number, number>) {
  const range = effectRangeOf(props);
  return (order: number, layer: number) => isInSiglusWipeRange(order, layer, range);
}

/**
 * Native 1.1.141.3 byte composition in compose leaf 0x637ef0, called once
 * per (effect slot, matching draw record) from 0x61fcf0 (ranged, gate at
 * 0x61fe60..0x61fea2) and 0x61fee0 (screen, order gate at 0x61fff2..0x62001d)
 * into the record's effect struct at +0x04. Temp bytes come from the
 * channel currents (+0x18 dwords) via `movzx byte` in 0x61fcf0
 * (0x61fd9c..0x61fe37), so animated/bases values wrap to the low byte.
 * All /255 work uses the 0x80808081 magic, which is truncating division
 * (floor for the non-negative byte products here), not rounded division.
 */

/** Low byte of a channel current (0x61fd9c `movzx eax, byte [edi+0x13c]`). */
export function siglusEffectColorByte(value: number): number {
  return (value | 0) & 0xff;
}

/**
 * Screen blend for mono/reverse/bright/dark (+0x79..+0x7c) and color_rate
 * (+0x80): `255 - ((255-a)*(255-b))/255` truncating, at 0x6380b1..0x63826b.
 */
export function siglusScreenBlendEffectByte(a: number, b: number): number {
  const x = siglusEffectColorByte(a);
  const y = siglusEffectColorByte(b);
  return 255 - Math.trunc(((255 - x) * (255 - y)) / 255);
}

/**
 * Saturating add for add_r/g/b (+0x81..+0x83): `min(255, a+b)` unsigned
 * `cmova` clamp at 0x638276..0x6382b4.
 */
export function siglusSaturatingAddEffectByte(a: number, b: number): number {
  return Math.min(255, siglusEffectColorByte(a) + siglusEffectColorByte(b));
}

/**
 * Tint weight for color_r/g/b (+0x7d..+0x7f) at 0x63818b..0x6381a8:
 * wSrc = trunc(srcRate*65025 / (65025-(255-srcRate)*(255-dstRate))) via
 * signed idiv; caller guarantees srcRate+dstRate > 0 so the denominator
 * 65025-(255-src)(255-dst) is positive. Returns [wSrc, 255-wSrc].
 */
export function siglusEffectTintWeights(srcRate: number, dstRate: number): [number, number] {
  const s = siglusEffectColorByte(srcRate);
  const d = siglusEffectColorByte(dstRate);
  const denom = 65025 - (255 - s) * (255 - d);
  const wSrc = Math.trunc((s * 65025) / denom);
  return [wSrc, 255 - wSrc];
}

/** Compose one tint channel: trunc((src*wSrc + dst*wDst)/255) at 0x6381af..0x638232. */
export function siglusComposeEffectTintChannel(
  src: number,
  dst: number,
  wSrc: number,
  wDst: number,
): number {
  return Math.trunc(
    (siglusEffectColorByte(src) * wSrc + siglusEffectColorByte(dst) * wDst) / 255,
  );
}

export function siglusApplyScreenEffects(state: SiglusScreenEffectState): void {
  const display = state.display;
  if (!display) return;
  const stageNow = siglusGameNow(state as unknown as SiglusClockState);
  const rawNow = siglusRealNow(state as unknown as SiglusClockState);
  const mwndOrder = parseLayerOrders(state.game?.config ?? new Map()).mwndOrder;
  const message = (index: number): [number, number] => {
    const override = state.mwndWindowOverrides?.get(index);
    return [override?.order ?? mwndOrder, override?.layer ?? 0];
  };
  const slots = [...(state.stageEffects ?? [])];
  const coords = message(display.messageWindow ?? 0);
  // Native caller 0x620040 runs a main pass (stage front effects at the
  // [0xae1a40]+0xa4 vector, 0x61fcf0 at 0x6201ce/0x620275) and then, only
  // while EXCALL is allocated ([0xae1a54]+0x868, gate at 0x62036b), an
  // EXCALL pass applying 65.1.* front slots the same way (0x6204d7). The
  // web display shares one DOM layer tree, so EXCALL slots join the ranged
  // list under their own (order, layer) ranges instead of a second list.
  const excallAllowed = state.excallAllocated !== false;
  const isFrontSlot = (key: string) =>
    key.startsWith('38.') || (excallAllowed && key.startsWith('65.1.'));
  // Sync the live presenter inputs before the DOM aggregates below: the
  // slot map is the player's own (mutated in place), the EXCALL gate is
  // the native allocated flag ([0xae1a54]+0x868, gate 0x62036b), and the
  // message coords drive `affectAll` for both DOM and GL paths.
  display.stageEffects = state.stageEffects;
  display.excallAllocated = state.excallAllocated;
  display.messageOrderLayer = coords;
  if (display.setRangedEffects) {
    const effects: RangedEffect[] = [];
    for (const entry of slots) {
      if (!isFrontSlot(entry[0])) continue;
      const slotNow = entry[0].startsWith('65.') ? rawNow : stageNow;
      const value = aggregateEffects([entry], slotNow, coords);
      if (value)
        effects.push({
          value,
          includes: effectRange(entry[1].props),
          range: effectRangeOf(entry[1].props),
        });
    }
    display.setRangedEffects(effects, message);
    display.setScreenEffect(
      aggregateEffects(
        slots.filter(([key]) => key.startsWith('70.')),
        stageNow,
        coords,
      ) ?? emptyEffect(),
    );
    return;
  }
  // Single-target adapters can only show the combined preview.
  display.setScreenEffect(
    aggregateEffects(
      slots.filter(([key]) => isFrontSlot(key) || key.startsWith('70.')),
      stageNow,
      coords,
    ) ?? emptyEffect(),
  );
}

function emptyEffect(): ScreenEffectState {
  return {
    x: 0,
    y: 0,
    z: 0,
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
    affectAll: false,
  };
}

function aggregateEffects(
  slots: [string, SiglusStageEffectSlot][],
  now: number,
  coords: [number, number],
): ScreenEffectState | undefined {
  let visible = false;
  const activeEvents = new Map<number, ObjectIntEvent>();
  let affectAll = false;
  const agg = emptyEffect();
  // Native composition (0x637ef0) seeds each record struct at identity
  // (mono/reverse/bright/dark/rate/adds 0, tint weights from rates) and
  // folds every matching slot in vector order: screen-blend bytes,
  // rate-weighted tint, saturating adds. x/y/z currents are full int32
  // floats in the temp (0x61fda3 cvtdq2ps), so translations simply add
  // for the identity scale/rotation stage temps.
  for (const [key, {props, events}] of slots) {
    // Only front (38.*), EXCALL front (65.1.*) and screen (70.*) effects
    // affect the visible stage.
    if (!key.startsWith('38.') && !key.startsWith('65.1.') && !key.startsWith('70.')) continue;
    let hasActive = false;
    const x = props.get(0) ?? 0;
    const y = props.get(1) ?? 0;
    const z = props.get(2) ?? 0;
    if (x || y || z) {
      agg.x = (agg.x ?? 0) + x;
      agg.y = (agg.y ?? 0) + y;
      agg.z = (agg.z ?? 0) + z;
      hasActive = true;
    }
    const mono = props.get(3) ?? 0;
    const reverse = props.get(4) ?? 0;
    const bright = props.get(5) ?? 0;
    const dark = props.get(6) ?? 0;
    const rate = props.get(10) ?? 0;
    const addR = props.get(11) ?? 0;
    const addG = props.get(12) ?? 0;
    const addB = props.get(13) ?? 0;
    if (mono || reverse || bright || dark || rate || addR || addG || addB) hasActive = true;
    agg.mono = siglusScreenBlendEffectByte(agg.mono, mono);
    agg.reverse = siglusScreenBlendEffectByte(agg.reverse, reverse);
    agg.bright = siglusScreenBlendEffectByte(agg.bright, bright);
    agg.dark = siglusScreenBlendEffectByte(agg.dark, dark);
    // Rate/tint fold (0x638170..0x638232). The stored rate is the
    // destination, but natively the temp rate byte is the per-frame
    // current: a slot whose base rate is 0 while its rate event animates
    // still contributes its tint once the display samples the event, so
    // retain its RGB while the composed rate is still zero. With a
    // positive base rate the idiv weights fold the tint exactly.
    const rateEvent = events.get(24);
    const animatingRate = rateEvent && (rateEvent.mode !== 0 || now < rateEvent.endAt);
    const rateByte = siglusEffectColorByte(rate);
    if (rateByte !== 0 || animatingRate) {
      if (agg.colorRate === 0 && rateByte === 0) {
        agg.colorR = siglusEffectColorByte(props.get(7) ?? 0);
        agg.colorG = siglusEffectColorByte(props.get(8) ?? 0);
        agg.colorB = siglusEffectColorByte(props.get(9) ?? 0);
      } else if (rateByte !== 0) {
        const [wSrc, wDst] = siglusEffectTintWeights(rateByte, agg.colorRate);
        agg.colorR = siglusComposeEffectTintChannel(props.get(7) ?? 0, agg.colorR, wSrc, wDst);
        agg.colorG = siglusComposeEffectTintChannel(props.get(8) ?? 0, agg.colorG, wSrc, wDst);
        agg.colorB = siglusComposeEffectTintChannel(props.get(9) ?? 0, agg.colorB, wSrc, wDst);
        agg.colorRate = siglusScreenBlendEffectByte(agg.colorRate, rateByte);
      }
    }
    agg.addR = siglusSaturatingAddEffectByte(agg.addR, addR);
    agg.addG = siglusSaturatingAddEffectByte(agg.addG, addG);
    agg.addB = siglusSaturatingAddEffectByte(agg.addB, addB);
    for (const [channel, ev] of events) {
      if (ev.mode === 0 && now >= ev.endAt) continue;
      const prop = channel - 14;
      if (prop >= 0 && prop <= 13) {
        activeEvents.set(prop, ev);
        hasActive = true;
      }
    }
    if (hasActive) {
      visible = true;
      if (key.startsWith('70.') || effectRange(props)(...coords)) affectAll = true;
    }
  }
  agg.affectAll = affectAll;
  if (activeEvents.size) agg.events = activeEvents;
  return visible ? agg : undefined;
}
