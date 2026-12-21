/**
 * SiglusDisplay teardown, extracted from display.ts following the
 * display-*.ts leaf pattern: SiglusDisplay keeps a thin `dispose`
 * delegate and passes `this as unknown as SiglusDisplayDisposeState`,
 * so plain-object `.call()` receivers keep working (own-property
 * stubs for `refreshRangedEffects` / `updateWaitIcon` /
 * `finishWipe` / `clearPreloadedMovie` / `clearG00Buffers` /
 * `clearSelectionButtons` / `clearStageEffects` / `resetSlide` /
 * `cancelMessageVisibilityAnimation` win over the extracted
 * fallbacks). Teardown order is preserved exactly: presenter
 * disposal first, then effect/wipe/animation stops, cache clears,
 * input listener removal, font unsubscription, and finally the
 * stage detach — a second dispose is a no-op-safe repeat of the
 * guarded steps.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - Blend setter 0x70e010 reads the record blend dword at +0x98
 *   (`mov eax, dword ptr [eax+0x98]` at 0x70e016); disposing the
 *   presenter releases the D3D9 device state those blends were
 *   programmed into, before any DOM layer is detached.
 * - Capture writer 0x66ce20 owns the backbuffer snapshot the
 *   presenter reads; `siglusDisposeWebGlCompositor` runs before
 *   the stage element is removed so no capture can race teardown.
 */
import type {ByteSource} from '../../core/source.js';
import type {G00Image} from '../../formats/siglus/g00.js';
import type {Graphic} from './object-events.js';
import {siglusDisposeWebGlCompositor, type SiglusDisplayWebGlState} from './display-webgl.js';
import {siglusClearG00Buffers, type SiglusDisplayGraphicsState} from './display-graphics.js';
import {
  siglusClearPreloadedMovie,
  siglusClearStageEffects,
  type SiglusDisplayStageState,
} from './display-stage.js';
import {siglusClearSelectionButtons, type SiglusDisplayUiState} from './display-ui.js';
import {siglusUpdateWaitIcon, type SiglusDisplayMwndState} from './display-mwnd.js';
import {siglusDisplayFinishWipe, type SiglusDisplayPresentState} from './display-present.js';
import {
  siglusDisplayRefreshRangedEffects,
  type SiglusDisplayRangedEffectsState,
} from './display-ranged-effects.js';
import {
  siglusDisplayCancelMessageVisibilityAnimation,
  siglusDisplayResetSlide,
  type SiglusDisplayMessageTextState,
} from './display-message-text.js';

export interface SiglusDisplayDisposeState {
  stage?: HTMLElement;
  frameLoop?: {dispose(): void};
  systemLayer?: HTMLElement;
  systemFrontLayer?: HTMLElement;
  editLayer?: HTMLElement;
  stopScreenEffect?: () => void;
  rangedEffects?: unknown;
  castAtlasWarm?: unknown;
  sharedCastGraphics?: Map<ByteSource, Promise<Uint8Array>>;
  nextCastAtlasBytes?: Map<ByteSource, Promise<Uint8Array>>;
  castActorDirections?: Map<string, unknown>;
  g00Worker?: {terminate(): void};
  systemLayerDraws?: WeakMap<HTMLElement, object>;
  objectMaskRestoreGeneration?: number;
  pendingObjectMasks?: Map<number, object>;
  wipeAnimations?: Animation[];
  wipe?: unknown;
  activeWipeLayer?: HTMLElement;
  resolvePendingWipeMount?: () => void;
  pendingWipeMount?: Promise<void>;
  frameActionsByWaku?: Map<number, {motion?: Animation}[]>;
  edits?: Map<number, unknown>;
  colorFilterSvg?: {remove(): void};
  colorFilterCache?: Map<string, string>;
  webglTextCache?: Map<string, Graphic>;
  graphicCache?: Map<string, {graphic: Graphic; bytes: number; cuts: number}>;
  graphicCacheBytes?: number;
  inFlightGraphics?: Map<string, Promise<Graphic>>;
  compositeCache?: Map<string, {graphic: Graphic; bytes: number}>;
  compositeCacheBytes?: number;
  inFlightComposites?: Map<string, Promise<Graphic | undefined>>;
  numberGraphicCache?: Map<string, Graphic>;
  numberCutCache?: Map<string, Graphic>;
  weatherCutCache?: Map<string, Graphic>;
  weatherCutCounts?: Map<string, number>;
  maskUrlCache?: Map<string, string>;
  maskWipeCache?: Map<string, unknown>;
  fanMaskUrls?: Map<number, string>;
  media?: Map<string, Promise<G00Image>>;
  windowDisplay?: {dispose(): void};
  click?: (event: MouseEvent) => void;
  pointerDown?: (event: PointerEvent) => void;
  key?: (event: KeyboardEvent) => void;
  loadedFonts?: FontFace[];
  fontNames?: Map<string, string>;
  unsubscribeDomTextStyle?: () => void;
  signal?: AbortSignal;
  /** Display-private seams; own-property stubs on plain receivers win. */
  refreshRangedEffects?(): void;
  updateWaitIcon?(visible: boolean, pageWait?: boolean): void;
  finishWipe?(): boolean;
  clearPreloadedMovie?(): void;
  clearG00Buffers?(): void;
  clearSelectionButtons?(): void;
  clearStageEffects?(): void;
  resetSlide?(): void;
  cancelMessageVisibilityAnimation?(): void;
}

function refreshRangedEffectsOf(state: SiglusDisplayDisposeState): void {
  if (typeof state.refreshRangedEffects === 'function') state.refreshRangedEffects();
  else siglusDisplayRefreshRangedEffects(state as unknown as SiglusDisplayRangedEffectsState);
}
function updateWaitIconOf(state: SiglusDisplayDisposeState): void {
  if (typeof state.updateWaitIcon === 'function') state.updateWaitIcon(false);
  else siglusUpdateWaitIcon(state as unknown as SiglusDisplayMwndState, false);
}
function finishWipeOf(state: SiglusDisplayDisposeState): void {
  if (typeof state.finishWipe === 'function') state.finishWipe();
  else siglusDisplayFinishWipe(state as unknown as SiglusDisplayPresentState);
}
function clearPreloadedMovieOf(state: SiglusDisplayDisposeState): void {
  if (typeof state.clearPreloadedMovie === 'function') state.clearPreloadedMovie();
  else siglusClearPreloadedMovie(state as unknown as SiglusDisplayStageState);
}
function clearG00BuffersOf(state: SiglusDisplayDisposeState): void {
  if (typeof state.clearG00Buffers === 'function') state.clearG00Buffers();
  else siglusClearG00Buffers(state as unknown as SiglusDisplayGraphicsState);
}
function clearSelectionButtonsOf(state: SiglusDisplayDisposeState): void {
  if (typeof state.clearSelectionButtons === 'function') state.clearSelectionButtons();
  else siglusClearSelectionButtons(state as unknown as SiglusDisplayUiState);
}
function clearStageEffectsOf(state: SiglusDisplayDisposeState): void {
  if (typeof state.clearStageEffects === 'function') state.clearStageEffects();
  else siglusClearStageEffects(state as unknown as SiglusDisplayStageState);
}
function resetSlideOf(state: SiglusDisplayDisposeState): void {
  if (typeof state.resetSlide === 'function') state.resetSlide();
  else siglusDisplayResetSlide(state as unknown as SiglusDisplayMessageTextState);
}
function cancelMessageVisibilityAnimationOf(state: SiglusDisplayDisposeState): void {
  if (typeof state.cancelMessageVisibilityAnimation === 'function')
    state.cancelMessageVisibilityAnimation();
  else
    siglusDisplayCancelMessageVisibilityAnimation(
      state as unknown as SiglusDisplayMessageTextState,
    );
}

/** Tear the display down (see header for the preserved order). */
export function siglusDisplayDispose(state: SiglusDisplayDisposeState): void {
  siglusDisposeWebGlCompositor(state as unknown as SiglusDisplayWebGlState);
  state.frameLoop?.dispose();
  state.stopScreenEffect?.();
  state.stopScreenEffect = undefined;
  state.rangedEffects = undefined;
  refreshRangedEffectsOf(state);
  state.castAtlasWarm = undefined;
  state.sharedCastGraphics?.clear();
  state.nextCastAtlasBytes?.clear();
  state.castActorDirections?.clear();
  state.g00Worker?.terminate();
  state.g00Worker = undefined;
  if (state.systemLayerDraws) {
    if (state.systemLayer) state.systemLayerDraws.delete(state.systemLayer);
    if (state.systemFrontLayer) state.systemLayerDraws.delete(state.systemFrontLayer);
  }
  state.objectMaskRestoreGeneration = (state.objectMaskRestoreGeneration ?? 0) + 1;
  state.pendingObjectMasks?.clear();
  updateWaitIconOf(state);
  finishWipeOf(state);
  for (const animation of state.wipeAnimations ?? [])
    if (animation.playState !== 'finished') animation.cancel();
  state.wipeAnimations = [];
  state.wipe = undefined;
  state.activeWipeLayer = undefined;
  state.resolvePendingWipeMount?.();
  state.pendingWipeMount = undefined;
  state.resolvePendingWipeMount = undefined;
  cancelMessageVisibilityAnimationOf(state);
  for (const entries of state.frameActionsByWaku?.values() ?? [])
    for (const entry of entries) {
      entry.motion?.cancel();
      entry.motion = undefined;
    }
  clearPreloadedMovieOf(state);
  state.edits?.clear();
  state.editLayer?.replaceChildren();
  state.colorFilterSvg?.remove();
  state.colorFilterSvg = undefined;
  state.colorFilterCache?.clear();
  state.webglTextCache?.clear();
  for (const entry of [
    ...(state.graphicCache?.values() ?? []),
    ...(state.compositeCache?.values() ?? []),
  ]) {
    if (typeof ImageBitmap !== 'undefined' && entry.graphic.image instanceof ImageBitmap) {
      entry.graphic.image.close();
    }
  }
  state.graphicCache?.clear();
  state.graphicCacheBytes = 0;
  state.inFlightGraphics?.clear();
  state.compositeCache?.clear();
  state.compositeCacheBytes = 0;
  state.inFlightComposites?.clear();
  state.numberGraphicCache?.clear();
  state.numberCutCache?.clear();
  state.weatherCutCache?.clear();
  state.weatherCutCounts?.clear();
  state.maskUrlCache?.clear();
  state.maskWipeCache?.clear();
  state.fanMaskUrls?.clear();
  clearG00BuffersOf(state);
  state.media?.clear();
  clearSelectionButtonsOf(state);
  clearStageEffectsOf(state);
  resetSlideOf(state);
  state.windowDisplay?.dispose();
  state.stage?.removeEventListener('click', state.click!);
  state.stage?.removeEventListener('pointerdown', state.pointerDown!);
  state.stage?.removeEventListener('keydown', state.key!);
  state.stage?.removeEventListener('keyup', state.key!);
  for (const font of state.loadedFonts ?? []) document.fonts.delete(font);
  if (state.loadedFonts) state.loadedFonts.length = 0;
  state.fontNames?.clear();
  if (state.unsubscribeDomTextStyle) {
    const unsubscribe = state.unsubscribeDomTextStyle;
    state.unsubscribeDomTextStyle = undefined;
    unsubscribe();
    state.signal?.removeEventListener?.('abort', unsubscribe);
  }
  state.stage?.remove();
}
