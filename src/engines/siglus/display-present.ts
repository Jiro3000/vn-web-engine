/**
 * Stage-present orchestration for SiglusDisplay, extracted from
 * display.ts following the display-*.ts leaf pattern: SiglusDisplay
 * keeps thin delegates and passes
 * `this as unknown as SiglusDisplayPresentState`, so plain-object
 * `.call()` receivers keep working (own-property stubs for
 * `graphic` / `drawObjects` / `replaceLayer` /
 * `preserveStageFocus` / `syncHoverAfterDomUpdate` /
 * `refreshRangedEffects` / `clearInput` win over the extracted
 * fallbacks). The DOM builders live in display-compositor.ts
 * (`siglusShow` / `siglusDrawObjects`) and display-stage.ts
 * (`siglusSetBackground` / `siglusReplaceLayer`); this leaf owns
 * the WebGL2 wiring around them: stashing the live GPU wipe
 * request, presenting the settled objects on the GL canvas, and
 * freezing the presenter clock with the WAAPI animations on scene
 * pause.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - Blend setter 0x70e010 reads the record blend dword at +0x98
 *   (`mov eax, dword ptr [eax+0x98]` at 0x70e016); the crossfade
 *   wipe source stashed here (`{kind: 'crossfade'}` fallback) is
 *   the GPU mirror of that D3D9 alpha blend.
 * - Snapshot compose tick 0x5fe5b0 (scale permille `/1000.0` at
 *   0x5fe6f8) and record compose leaves 0x637ef0/0x638350 build
 *   the evaluated scene `siglusPresentWebGlScene` draws; a settled
 *   GPU wipe presents its latest incoming objects, matching the
 *   native backbuffer state after the transition.
 * - Capture writer 0x66ce20 (top-down 32-bit BMP) orients the
 *   snapshot readback used when a wipe settles mid-refresh.
 */
import type {ByteSource} from '../../core/source.js';
import {
  LayerRedraw,
  siglusDrawObjects,
  siglusShow,
  type SiglusDisplayCompositorState,
  type SiglusLayerRedraw,
} from './display-compositor.js';
import {
  siglusFinishWipe,
  siglusReplaceLayer,
  siglusSetBackground,
  type SiglusDisplayStageState,
  type SiglusStageWipeSpec,
} from './display-stage.js';
import {siglusGraphic, type SiglusDisplayGraphicsState} from './display-graphics.js';
import {
  siglusPresentWebGlScene,
  siglusWebGlWipeSourceForStageSpec,
  type SiglusLiveWebGlWipe,
  type SiglusWebGlWipeRequest,
} from './display-webgl.js';
import {siglusSetWebGlScenePaused} from './display-webgl-dom-skip.js';
import type {SiglusDisplayWebGlState} from './display-webgl-dom-skip.js';
import {
  siglusClearInput,
  siglusPreserveStageFocus,
  siglusSyncHoverAfterDomUpdate,
  type SiglusDisplayInputState,
} from './display-input.js';
import {
  siglusUpdateLayerObjectPositions,
  type SiglusDisplayObjectRenderState,
} from './display-object-render.js';
import {siglusDisplayRefreshRangedEffects} from './display-ranged-effects.js';
import type {BackgroundPan, DrawObject, Graphic} from './object-events.js';

export interface SiglusDisplayPresentState {
  width: number;
  height: number;
  signal?: AbortSignal;
  stage?: HTMLElement;
  stageContent?: HTMLElement;
  sceneLayers?: HTMLElement;
  layers?: HTMLElement;
  cast?: HTMLElement;
  effect?: HTMLElement;
  message?: HTMLElement;
  controls?: HTMLElement;
  stageGeneration?: number;
  refreshGeneration?: number;
  pendingWipeMount?: Promise<void>;
  activeWipeLayer?: HTMLElement;
  objectLayer?: HTMLElement;
  wipe?: Animation;
  wipeAnimations?: Animation[];
  webglPresenter?: unknown;
  webglDisposed?: boolean;
  webglFailed?: boolean;
  webglBackground?: {name: string; graphic: Graphic};
  webglObjects?: readonly DrawObject[];
  webglWipe?: SiglusLiveWebGlWipe;
  webglWipeRequest?: SiglusWebGlWipeRequest;
  webglWipeCount?: number;
  activeEffects?: Map<number, {movie?: {pause(): void; play(): void}}>;
  pausedStageMovies?: WeakSet<object>;
  systemInput?: boolean;
  activeFrameActions?: {
    pointerState: string;
    refresh(): void;
  }[];
  files?: ReadonlyMap<string, ByteSource>;
  /** Display-private seams; own-property stubs on plain receivers win. */
  graphic?(name: string, pattern?: number): Promise<Graphic>;
  drawObjects?(
    objects: Iterable<DrawObject>,
    button: (target: NonNullable<DrawObject['button']>) => void,
    animate?: boolean,
    layerScope?: 'stage' | 'system' | 'systemFront',
    redraw?: SiglusLayerRedraw,
  ): Promise<HTMLElement>;
  replaceLayer(
    next: HTMLElement,
    duration: number,
    fan?: SiglusStageWipeSpec,
    speedMode?: number,
    startTime?: number,
    onWipeMounted?: () => void,
  ): Promise<void>;
  preserveStageFocus?(mutate: () => void): void;
  syncHoverAfterDomUpdate?(): void;
  refreshRangedEffects?(): void;
  clearInput?(reset?: boolean): void;
}

type PresentButton = (target: NonNullable<DrawObject['button']>) => void;

function webglStateOf(state: SiglusDisplayPresentState): SiglusDisplayWebGlState {
  return state as unknown as SiglusDisplayWebGlState;
}

function nextGenerationOf(state: SiglusDisplayPresentState): number {
  state.stageGeneration ??= 0;
  return ++state.stageGeneration;
}

function graphicOf(state: SiglusDisplayPresentState, name: string, pattern = 0): Promise<Graphic> {
  return typeof state.graphic === 'function'
    ? state.graphic(name, pattern)
    : siglusGraphic(state as unknown as SiglusDisplayGraphicsState, name, pattern);
}

function drawObjectsOf(
  state: SiglusDisplayPresentState,
  objects: Iterable<DrawObject>,
  button: PresentButton,
  animate: boolean,
  layerScope: 'stage' | 'system' | 'systemFront',
  redraw?: SiglusLayerRedraw,
): Promise<HTMLElement> {
  return typeof state.drawObjects === 'function'
    ? state.drawObjects(objects, button, animate, layerScope, redraw)
    : siglusDrawObjects(
        state as unknown as SiglusDisplayCompositorState,
        objects,
        button,
        animate,
        layerScope,
        redraw,
      );
}

function replaceLayerOf(
  state: SiglusDisplayPresentState,
  next: HTMLElement,
  duration: number,
): Promise<void> {
  return typeof state.replaceLayer === 'function'
    ? state.replaceLayer(next, duration)
    : siglusReplaceLayer(state as unknown as SiglusDisplayStageState, next, duration);
}

function preserveStageFocusOf(state: SiglusDisplayPresentState, mutate: () => void): void {
  if (typeof state.preserveStageFocus === 'function') state.preserveStageFocus(mutate);
  else siglusPreserveStageFocus(state as unknown as SiglusDisplayInputState, mutate);
}

function syncHoverAfterDomUpdateOf(state: SiglusDisplayPresentState): void {
  if (typeof state.syncHoverAfterDomUpdate === 'function') state.syncHoverAfterDomUpdate();
  else siglusSyncHoverAfterDomUpdate(state as unknown as SiglusDisplayInputState);
}

function refreshRangedEffectsOf(state: SiglusDisplayPresentState): void {
  if (typeof state.refreshRangedEffects === 'function') state.refreshRangedEffects();
  else siglusDisplayRefreshRangedEffects(state);
}

function clearInputOf(state: SiglusDisplayPresentState, reset: boolean): void {
  if (typeof state.clearInput === 'function') state.clearInput(reset);
  else siglusClearInput(state as unknown as SiglusDisplayInputState, reset);
}

function presentObjects(state: SiglusDisplayPresentState, objects: Iterable<DrawObject>): boolean {
  if (!state.webglPresenter) return false;
  return siglusPresentWebGlScene(webglStateOf(state), objects);
}

/**
 * Show a stage page: stash the live GPU wipe candidate for
 * `siglusReplaceLayer` (a DOM wipe already owning the stage, a
 * failed/disposed presenter, or a zero duration keeps the DOM
 * transition), run the DOM show, then present the settled objects
 * on the GL canvas — a mid-wipe refresh may have replaced them.
 */
export async function siglusDisplayShow(
  state: SiglusDisplayPresentState,
  objects: Iterable<DrawObject>,
  duration: number,
  button: PresentButton,
  fan?: SiglusStageWipeSpec,
  speedMode = 0,
  startTime = 0,
): Promise<void> {
  const list = Array.isArray(objects) ? objects : [...objects];
  let wipeRequest: SiglusWebGlWipeRequest | undefined;
  const wipeCountBefore = webglStateOf(state).webglWipeCount ?? 0;
  if (
    state.webglPresenter &&
    !state.webglDisposed &&
    !state.webglFailed &&
    duration > 0 &&
    startTime < duration &&
    !state.wipe &&
    !state.wipeAnimations?.length
  ) {
    wipeRequest = {
      objects: list,
      ...(state.webglBackground ? {background: state.webglBackground} : {}),
      duration,
      source: siglusWebGlWipeSourceForStageSpec(fan) ?? {kind: 'crossfade'},
      speedMode,
      startTime,
      signal: state.signal!,
    };
    state.webglWipeRequest = wipeRequest;
  }
  try {
    await siglusShow(
      state as unknown as SiglusDisplayCompositorState,
      list,
      duration,
      button,
      fan,
      speedMode,
      startTime,
    );
  } finally {
    if (wipeRequest && state.webglWipeRequest === wipeRequest) {
      state.webglWipeRequest = undefined;
    }
  }
  if (state.webglPresenter) {
    const webglState = webglStateOf(state);
    // A GPU wipe that ran settles on its latest incoming objects
    // (a mid-wipe refreshObjects may have replaced them): present
    // those instead of reverting to the show() list.
    const settledOnWipeObjects =
      wipeRequest !== undefined &&
      (webglState.webglWipeCount ?? 0) > wipeCountBefore &&
      state.webglObjects;
    siglusPresentWebGlScene(webglState, settledOnWipeObjects ? state.webglObjects! : list);
  }
}

/**
 * Set the stage background with the same GPU wipe candidate as
 * `show` (a pan, a DOM wipe owning the stage, or an unloadable
 * graphic keeps the DOM transition), then present the new
 * background through the presenter.
 */
export async function siglusDisplaySetBackground(
  state: SiglusDisplayPresentState,
  name: string,
  duration: number,
  pan?: BackgroundPan,
  clearCast = false,
  coversScene = false,
): Promise<void> {
  let wipeRequest: SiglusWebGlWipeRequest | undefined;
  if (
    state.webglPresenter &&
    !state.webglDisposed &&
    !state.webglFailed &&
    duration > 0 &&
    !pan &&
    !state.wipe &&
    !state.wipeAnimations?.length
  ) {
    try {
      const graphic = await graphicOf(state, name, 0);
      wipeRequest = {
        objects: state.webglObjects ?? [],
        background: {name, graphic},
        duration,
        source: siglusWebGlWipeSourceForStageSpec(undefined) ?? {kind: 'crossfade'},
        signal: state.signal!,
      };
      state.webglWipeRequest = wipeRequest;
    } catch {
      wipeRequest = undefined;
    }
  }
  try {
    await siglusSetBackground(
      state as unknown as SiglusDisplayStageState,
      name,
      duration,
      pan,
      clearCast,
      coversScene,
    );
  } finally {
    if (wipeRequest && state.webglWipeRequest === wipeRequest) {
      state.webglWipeRequest = undefined;
    }
  }
  if (!state.webglPresenter) return;
  try {
    const graphic = await graphicOf(state, name, 0);
    state.webglBackground = {name, graphic};
  } catch {
    state.webglBackground = undefined;
  }
  siglusPresentWebGlScene(webglStateOf(state), state.webglObjects ?? []);
}

/**
 * Refresh the visible stage objects in place: mid-wipe refreshes
 * update the incoming wipe layer so non-blocking (wait=0) wipes
 * keep running; settled refreshes redraw + replace the object
 * layer. Both paths re-present on the GL canvas when live.
 */
export async function siglusDisplayRefreshObjects(
  state: SiglusDisplayPresentState,
  objects: Iterable<DrawObject>,
  button: PresentButton,
): Promise<void> {
  if (state.pendingWipeMount) await state.pendingWipeMount;
  const list = Array.isArray(objects) ? objects : [...objects];
  const wipingLayer =
    (state.wipe?.playState === 'running' || !!state.webglWipe) && state.activeWipeLayer?.isConnected
      ? state.activeWipeLayer
      : undefined;
  if (wipingLayer) {
    // Update the incoming wipe layer in place so non-blocking (wait=0) wipes
    // keep running smoothly while front-stage objects animate.
    state.refreshGeneration ??= 0;
    const rGen = ++state.refreshGeneration;
    const redraw = new LayerRedraw(wipingLayer);
    const next = await drawObjectsOf(state, list, button, false, 'stage', redraw);
    if (rGen !== state.refreshGeneration || !wipingLayer.isConnected) return;
    preserveStageFocusOf(state, () => {
      for (const child of wipingLayer.children) (child as HTMLElement).inert = true;
      redraw.commit();
      wipingLayer.replaceChildren(...next.children);
    });
    state.objectLayer = wipingLayer;
    refreshRangedEffectsOf(state);
    syncHoverAfterDomUpdateOf(state);
    presentObjects(state, list);
    return;
  }
  const layer = state.objectLayer;
  if (!layer?.isConnected) return;
  const generation = nextGenerationOf(state);
  const redraw = new LayerRedraw(layer);
  const next = await drawObjectsOf(state, list, button, false, 'stage', redraw);
  if (generation !== state.stageGeneration) return;
  state.signal?.throwIfAborted();
  redraw.commit();
  await replaceLayerOf(state, next, 0);
  if (generation !== state.stageGeneration) return;
  state.objectLayer = next;
  presentObjects(state, list);
}

/**
 * Position-patch a mounted layer in place, then sync hover and
 * re-present: DOM elements moved in place, so the GL canvas (which
 * hides the DOM sprites it drew) must re-present; the dirty-driven
 * loop re-evaluates from there.
 */
export function siglusDisplayUpdateLayerObjectPositions(
  state: SiglusDisplayPresentState,
  layer: HTMLElement | null | undefined,
  moved: ReadonlySet<DrawObject>,
  systemLayer = false,
): boolean | Promise<boolean> {
  const result = siglusUpdateLayerObjectPositions(
    state as unknown as SiglusDisplayObjectRenderState,
    layer,
    moved,
    systemLayer,
  );
  if (result) {
    for (const object of moved) {
      if (!object.button && !object.children?.size) continue;
      syncHoverAfterDomUpdateOf(state);
      break;
    }
    if (state.webglPresenter && state.webglObjects) {
      const present = (): void => {
        if (state.webglPresenter && state.webglObjects) {
          siglusPresentWebGlScene(webglStateOf(state), state.webglObjects);
        }
      };
      if (result === true) present();
      else void (result as Promise<boolean>).then((ok) => ok && present());
    }
  }
  return result;
}

/** Finish the DOM wipe, then re-present the settled GL objects. */
export function siglusDisplayFinishWipe(state: SiglusDisplayPresentState): boolean {
  const finished = siglusFinishWipe(state as unknown as SiglusDisplayStageState);
  if (state.webglPresenter && state.webglObjects) {
    siglusPresentWebGlScene(webglStateOf(state), state.webglObjects);
  }
  return finished;
}

/**
 * Freeze the GL presenter clock alongside the WAAPI animations:
 * intEvents/quakes/GAN/GPU-wipe progress are evaluated from this
 * clock on the GPU path, so without the freeze they would keep
 * advancing while the DOM surface sits paused.
 */
export function siglusDisplaySetScenePaused(
  state: SiglusDisplayPresentState,
  paused: boolean,
): void {
  siglusSetWebGlScenePaused(state as unknown as SiglusDisplayWebGlState, paused);
  const animations = [
    ...(state.sceneLayers?.getAnimations() ?? []),
    ...(state.stageContent?.getAnimations() ?? []),
    ...[state.layers, state.cast, state.effect].flatMap(
      (layer) => layer?.getAnimations({subtree: true}) ?? [],
    ),
    // Full-screen quakes mirror onto the message overlay while GL
    // is live (display-quake overlay targets); the overlay sits
    // outside the stage subtrees above, so pause it explicitly or
    // it would keep shaking through the pause.
    // Include descendant WAAPI animations (portrait/message sprites, text
    // runs) so the story clock freezes the whole message window during pause.
    ...(state.message ? state.message.getAnimations({subtree: true}) : []),
  ];
  for (const effect of state.activeEffects?.values() ?? []) {
    if (!('movie' in effect)) continue;
    if (paused) effect.movie?.pause();
    else effect.movie?.play();
  }
  const visitStageMovies = (objects?: Iterable<DrawObject>): void => {
    if (!objects) return;
    for (const object of objects) {
      const movie = object?.movie as
        | {playing?: boolean; pause?(): void; play?(): void}
        | undefined;
      if (movie && typeof movie.pause === 'function' && typeof movie.play === 'function') {
        if (paused) {
          if (movie.playing) {
            (state.pausedStageMovies ??= new WeakSet()).add(movie);
            movie.pause();
          }
        } else if (state.pausedStageMovies?.has(movie)) {
          state.pausedStageMovies.delete(movie);
          movie.play();
        }
      }
      if (object?.children?.size) visitStageMovies(object.children.values());
    }
  };
  visitStageMovies(state.webglObjects);
  for (const animation of new Set(animations)) {
    if (paused && animation.playState === 'running') animation.pause();
    else if (!paused && animation.playState === 'paused') animation.play();
  }
}

/** Route system input: clear pending input, inert the game layers, refocus the stage. */
export function siglusDisplaySetSystemInput(
  state: SiglusDisplayPresentState,
  active: boolean,
): void {
  state.systemInput = active;
  clearInputOf(state, true);
  if (state.layers) state.layers.inert = active;
  if (state.message) state.message.inert = active;
  if (state.controls) state.controls.inert = active;
  if (active) {
    for (const entry of state.activeFrameActions ?? []) {
      if (entry.pointerState !== 'normal') {
        entry.pointerState = 'normal';
        entry.refresh();
      }
    }
  }
  state.stage?.focus({preventScroll: true});
  syncHoverAfterDomUpdateOf(state);
}
