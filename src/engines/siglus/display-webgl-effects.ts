/**
 * Live stage/screen effect resolution for the Siglus WebGL2
 * presenter, extracted from display-webgl.ts (which re-exports
 * every symbol here, so existing display-webgl.js / display.js
 * imports are unchanged).
 *
 * This leaf resolves the live `70.*` screen slots, the `38.*`
 * front ranged slots, and the `65.1.*` EXCALL front slots (the
 * `65.2.*`/`37.*` families never reach the presenter) into the
 * inputs the frame clock folds per quad exactly once: either the
 * host's synced slot map by reference, or slots synthesized from
 * the last `setScreenEffect` / `setRangedEffects` aggregates.
 * Predicate-only ranged aggregates — which the frame clock
 * cannot range-gate — are evaluated at `now` and handed to the
 * compositor as ranged-effect entries instead, so no slot ever
 * applies twice.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - Ranged stage-effect gate 0x61fe60..0x61fea0 (`cmp dword ptr
 *   [edi+0x308], eax` at 0x61fe6e, signed `jl` at 0x61fe74,
 *   `cmp ebx, dword ptr [ecx+0x124]` at 0x61fe78 and
 *   `cmp eax, dword ptr [edi+0x310]` at 0x61fe8e) reaches the
 *   compose leaf 0x637ef0 via the `call` at 0x61fead only for
 *   in-range records; inside the leaf, screen blending reads the
 *   `/255` magic at 0x63809d, the tint `idiv` at 0x6381a6 is
 *   skipped by the `je` at 0x638185 when both rates are zero, and
 *   saturating adds clamp via `cmp eax, 0xff` at 0x638276 /
 *   `cmova eax, edx` at 0x63827b.
 * - The screen pass (caller 0x620040, screen records via the
 *   0x61fee0 entry) applies `70.*` slots to every record, then
 *   the EXCALL pass applies `65.1.*` front slots only while the
 *   allocation flag is set: `mov eax, dword ptr [0xae1a54]` at
 *   0x62036b, `cmp byte ptr [eax+0x868], 0` at 0x620370, and the
 *   skip `je` at 0x620377; allocation sets it with
 *   `mov byte ptr [esi+0x868], 1` at 0x5cb6e9.
 * - Evaluated effect currents are native temp bytes (the low
 *   byte of the int32 current via `movzx` at 0x61fd9c), mirrored
 *   by the byte truncation in `evaluatedScreenEffect` below.
 */

import {evalObjectIntEvent, type ObjectIntEvent, type ScreenEffectState} from './object-events.js';
import {siglusEffectColorByte, type SiglusStageEffectSlot} from './screen-effects.js';
import type {WipeRange} from './syscom-state.js';
import {siglusPresentWebGlScene, type SiglusDisplayWebGlState} from './display-webgl.js';
import type {SiglusComposerRangedEffect} from './webgl/composer.js';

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
function slotFromScreenEffect(value: ScreenEffectState, range?: WipeRange): SiglusStageEffectSlot {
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
  if (screen && screenEffectHasContent(screen)) slots.set('70.0', slotFromScreenEffect(screen));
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
