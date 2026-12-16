/**
 * Ranged/screen effect wiring for SiglusDisplay, extracted from
 * display.ts following the display-*.ts leaf pattern: SiglusDisplay
 * keeps thin delegates and passes
 * `this as unknown as SiglusDisplayRangedEffectsState`, so
 * plain-object `.call()` receivers keep working (own-property stubs
 * for `renderScreenEffect` / `refreshRangedEffects` win over the
 * extracted fallbacks). The DOM filter rendering itself lives in
 * display-stage.ts (`siglusRenderScreenEffect` /
 * `siglusSetScreenEffect`); this leaf owns the binding lifecycle:
 * stop/rebind ranged DOM animations, remember the resolved
 * aggregates the WebGL2 presenter synthesizes slots from, and
 * re-present after every change.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel` (same
 * citations as display-webgl-effects.ts):
 * - Ranged stage-effect gate 0x61fe60..0x61fea0 (`cmp dword ptr
 *   [edi+0x308], eax` at 0x61fe6e, signed `jl` at 0x61fe74) reaches
 *   the compose leaf 0x637ef0 at 0x61fead only for in-range
 *   records; the DOM bindings below apply the same inclusive
 *   (order, layer) predicate to the mounted roots.
 * - The screen pass (caller 0x620040, screen records via the
 *   0x61fee0 entry) applies 70.* slots to every record, then the
 *   EXCALL pass applies 65.1.* front slots only while the
 *   allocation flag is set (`mov eax, dword ptr [0xae1a54]` at
 *   0x62036b, `cmp byte ptr [eax+0x868], 0` at 0x620370).
 * - Blend setter 0x70e010 reads the record blend dword at +0x98
 *   (`mov eax, dword ptr [eax+0x98]` at 0x70e016) for the D3D9
 *   states the screen blend folds through.
 */
import type {RangedEffect} from './screen-effects.js';
import type {ScreenEffectState} from './object-events.js';
import {
  siglusRenderScreenEffect,
  siglusSetScreenEffect,
  type SiglusDisplayStageState,
} from './display-stage.js';
import {siglusMarkWebGlStageEffectsDirty} from './display-webgl-effects.js';
import type {SiglusDisplayWebGlState} from './display-webgl-dom-skip.js';

export interface SiglusDisplayRangedEffectsState {
  rangedEffects?: {effects: RangedEffect[]; message: (index: number) => [number, number]};
  stopRangedEffects?: (() => void)[];
  layers?: HTMLElement;
  message?: HTMLElement;
  controls?: HTMLElement;
  /** Active message-window index (getter on SiglusDisplay; field on plain receivers). */
  messageWindow?: number;
  windowIndex?: number;
  messageOrderLayer?: readonly [number, number];
  /** Resolved aggregates for the WebGL2 presenter (display-webgl-effects.ts). */
  webglRangedEffects?: readonly RangedEffect[];
  webglMessageOrderLayerOf?: (index: number) => [number, number];
  webglScreenEffect?: ScreenEffectState;
  /** Display-private seams; own-property stubs on plain receivers win. */
  renderScreenEffect?(
    state: ScreenEffectState,
    apply: (filter: string, translate: string) => void,
  ): () => void;
  refreshRangedEffects?(): void;
}

function messageWindowOf(state: SiglusDisplayRangedEffectsState): number {
  const active = state.messageWindow;
  return typeof active === 'number' ? active : (state.windowIndex ?? 0);
}

function renderScreenEffectOf(
  state: SiglusDisplayRangedEffectsState,
  value: ScreenEffectState,
  apply: (filter: string, translate: string) => void,
): () => void {
  return typeof state.renderScreenEffect === 'function'
    ? state.renderScreenEffect(value, apply)
    : siglusRenderScreenEffect(state as unknown as SiglusDisplayStageState, value, apply);
}

function refreshRangedEffectsOf(state: SiglusDisplayRangedEffectsState): void {
  if (typeof state.refreshRangedEffects === 'function') state.refreshRangedEffects();
  else siglusDisplayRefreshRangedEffects(state);
}

/**
 * Store the live ranged set, mirror the resolved aggregates for
 * the WebGL2 presenter, and rebind the DOM effect animations.
 */
export function siglusDisplaySetRangedEffects(
  state: SiglusDisplayRangedEffectsState,
  effects: RangedEffect[],
  message: (index: number) => [number, number],
): void {
  state.rangedEffects = effects.length ? {effects, message} : undefined;
  // Resolved aggregates for the WebGL2 presenter (display-webgl.ts):
  // a present synthesizes frame-clock slots from these when no live
  // slot map is synced, and predicate-only entries ride into
  // `compositor.renderScene` as ranged effects (gate 0x61fe60).
  state.webglRangedEffects = effects;
  state.webglMessageOrderLayerOf = message;
  refreshRangedEffectsOf(state);
}

/**
 * Rebind every ranged effect onto its DOM roots (additive filter/
 * translate animations without replacing sprite animations), then
 * re-present so GL-owned quads fold the same effects in-shader.
 * Clearing the ranged set is a stage change too: re-present GL
 * without the old folds (no-op without a live presenter).
 */
export function siglusDisplayRefreshRangedEffects(state: SiglusDisplayRangedEffectsState): void {
  for (const stop of state.stopRangedEffects ?? []) stop();
  state.stopRangedEffects = undefined;
  if (!state.rangedEffects) {
    siglusMarkWebGlStageEffectsDirty(state as unknown as SiglusDisplayWebGlState);
    return;
  }
  const {effects, message} = state.rangedEffects;
  const coords = message(messageWindowOf(state));
  // Plain-object .call() receivers (test mocks) may lack the layers root;
  // real displays always provide it. EXCALL slots reaching such a mock
  // must not crash the wipe that promoted them.
  const roots = [
    ...(state.layers?.querySelectorAll<HTMLElement>('[data-siglus-draw-order]') ?? []),
  ];
  const stops: (() => void)[] = [];
  state.stopRangedEffects = stops;
  for (const {includes, value} of effects) {
    const targets = roots.filter(({dataset: d}) =>
      includes(Number(d.siglusDrawOrder), Number(d.siglusDrawLayer)),
    );
    if (state.message && state.controls && includes(...coords)) {
      targets.push(state.message, state.controls);
    }
    if (!targets.length) continue;
    // Add to the sprite's own filter and position without replacing its animations.
    let bindings: Animation[] = [];
    let previousFilter: string | undefined, previousTranslate: string | undefined;
    const stop = renderScreenEffectOf(state, value, (filter, translate) => {
      if (filter === previousFilter && translate === previousTranslate) return;
      previousFilter = filter;
      previousTranslate = translate;
      const frame: Keyframe = {};
      if (filter) frame.filter = filter;
      if (translate) frame.translate = translate;
      if (!bindings.length)
        bindings = targets.map((el) =>
          el.animate([frame, frame], {duration: 0, fill: 'both', composite: 'add'}),
        );
      else
        for (const animation of bindings)
          (animation.effect as KeyframeEffect).setKeyframes([frame, frame]);
    });
    stops.push(() => {
      stop();
      for (const animation of bindings) animation.cancel();
    });
  }
  // The DOM bindings above keep DOM-owned roots (and the message
  // window, when the coords are in range) filtered; GL-owned quads
  // fold the same effects in-shader instead, so re-present now and
  // let animated effect events keep the frame loop ticking.
  state.messageOrderLayer = coords;
  siglusMarkWebGlStageEffectsDirty(state as unknown as SiglusDisplayWebGlState);
}

/**
 * Store the resolved 70.* aggregate for the GL presenter, apply the
 * DOM filter with GL-aware routing (never on the GL canvas itself,
 * which receives the effect in-shader), then re-present.
 */
export function siglusDisplaySetScreenEffect(
  state: SiglusDisplayRangedEffectsState,
  screenState: ScreenEffectState,
): void {
  state.webglScreenEffect = {...screenState};
  siglusSetScreenEffect(state as unknown as SiglusDisplayStageState, screenState);
  siglusMarkWebGlStageEffectsDirty(state as unknown as SiglusDisplayWebGlState);
}
