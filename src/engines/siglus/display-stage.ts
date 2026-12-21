/**
 * Stage layers, transitions, GAN/movie/weather mounting and screen
 * effects, extracted from display.ts (slice 20). SiglusDisplay keeps
 * thin delegates with the original method names and passes
 * `this as unknown as SiglusDisplayStageState`, so plain-object
 * `.call()` receivers (prototype delegates and bare-object test stubs
 * alike) keep working: cross-method calls inside these leaves dispatch
 * through the receiver when it carries the method (own-property stub
 * or prototype delegate) and fall back to the extracted leaf for bare
 * plain-object states.
 *
 * Native reference: anemoi SiglusEngine.exe (Siglus 1.1.141.3, sha256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel` and the
 * PE contracts in tests/siglus-native-contracts.test.mjs:
 * - OMV resolver 0x61db90 tries only '<name>.omv' (non-directory probe
 *   in the 0x61db90 body); no extensionless candidate exists.
 * - GAN tick 0x69243c: `cmp dword ptr [esi+0xc],0` at 0x69243c with a
 *   signed `jle 0x692499` at 0x692440 still selects frame 0 for a
 *   nonpositive total, and the lookup at 0x6924a6..0x6924b9 reduces the
 *   clock modulo the total (idiv at 0x6924a7) before the first
 *   cumulative end >= clock test (`cmp [eax+0x18],edx` / `jge`).
 * - Weather spawn/tick/draw 0x605930 / 0x605e10 / 0x605f80 (88-byte
 *   particle stride; bodies pinned in siglus-native-contracts).
 * - Screen-effect draw-record comparisons at 0x61fe60..0x61fea0 are
 *   signed: order compared first (`jl 0x61fe88` at 0x61fe74,
 *   `jg 0x61feb5` at 0x61fe84), layer only on an endpoint order
 *   (`jl 0x61fea2` at 0x61fe94, `jg` at 0x61fea0); layer defaults are
 *   INT32_MIN at +0x30c / INT32_MAX at +0x314 (stores at 0x609968 /
 *   0x609972); animated color bytes are the low byte of the int32
 *   current (`movzx eax, byte ptr [edi+0x13c]` at 0x61fd9c in
 *   0x61fcf0), and the embedded shader at 0xa83fa0 blends toward the
 *   original pixel's luminance then subtracts darkness.
 * - Wipe progress 0x630f6c..0x630ff4 computes the signed 16.16 value
 *   (duration test at 0x630f6c, easing dispatch at 0x630f8d..);
 *   the stage transition 0x616060 loops objects, cast and stage
 *   effects in order before the wipe wait.
 * - Object/movie tick 0x5fb290 advances the raw movie counter until
 *   paused (body pinned in siglus-native-contracts).
 *
 * Browser-only mounting (crossfade compositing, fan-mask SVG,
 * effect promotion onto the incoming page) mirrors the parity guide
 * ("Stage effect routing"): order first, layer only on an endpoint
 * order, each front slot selecting its own stage roots, screen
 * receiver global.
 */
import type {ByteSource} from '../../core/source.js';
import {readGan, type GanFrame} from '../../formats/siglus/gan.js';
import {siglusGanSequenceKey} from './webgl/frame-clock.js';
import {SiglusOmvPlayback} from '../../video/siglus-omv-playback.js';
import {renderWeather, siglusDisposeWeatherLayer} from './weather.js';
import {
  siglusGameNow,
  siglusHasAnimationFrame,
  siglusRealNow,
  siglusSubscribeFrame,
  type SiglusClockState,
} from './clock.js';
import {eventEasing} from './timing.js';
import {fanWipeMask, wipeProgress16, type CustomMaskWipe, type FanWipe} from './wipe.js';
import {
  evalObjectIntEvent,
  objectGanElapsed,
  type BackgroundPan,
  type DrawObject,
  type Graphic,
  type ObjectIntEvent,
  type ScreenEffectState,
  type SiglusBackground,
  type SiglusCastPlacement,
  type SiglusGanCheckpoint,
  type SiglusMovieEffectCheckpoint,
  type SiglusRectangleEffectCheckpoint,
} from './object-events.js';
import {computeColorMatrix} from './mwnd.js';
import {
  siglusGraphic,
  siglusGraphicCutCount,
  siglusNode,
  siglusObjectGraphic,
  type SiglusDisplayGraphicsState,
} from './display-graphics.js';
import {
  siglusAppendColorMatrix,
  siglusColorFilterUrl,
  type SiglusDisplayMaskState,
} from './display-masks.js';
import {
  siglusPreserveStageFocus,
  siglusSyncHoverAfterDomUpdate,
  type SiglusDisplayInputState,
} from './display-input.js';
import {siglusEndLayerEffects, type SiglusDisplayQuakeState} from './display-quake.js';
import {
  siglusFinishWebGlWipe,
  siglusRegisterWebGlSkippedGraphic,
  siglusStartWebGlWipe,
  siglusStopWebGlFrameLoop,
  siglusWebGlAdjustedNow,
  siglusWebGlDomSkipLive,
  siglusWebGlWipeSourceForStageSpec,
  syncWebGlDomVisibility,
  type SiglusDisplayWebGlState,
  type SiglusLiveWebGlWipe,
  type SiglusWebGlWipeRequest,
} from './display-webgl.js';

function stageClockNow(state: SiglusDisplayStageState): number {
  return siglusGameNow(state as unknown as SiglusClockState);
}

export type SiglusStageWipeSpec = FanWipe | CustomMaskWipe;

export type SiglusGanLayer = {
  checkpoint: SiglusGanCheckpoint;
  layer: HTMLElement;
  animations: Animation[];
};
export type SiglusMovieEffectLayer = {
  checkpoint: SiglusMovieEffectCheckpoint;
  layer: HTMLElement;
  movie: SiglusOmvPlayback;
};
export type SiglusRectangleEffect = {geometry: SiglusRectangleEffectCheckpoint};
export type SiglusStageEffect = SiglusGanLayer | SiglusMovieEffectLayer | SiglusRectangleEffect;
// Backwards-compatible short names for the pre-extraction private types.
export type GanLayer = SiglusGanLayer;
export type MovieEffectLayer = SiglusMovieEffectLayer;
export type RectangleEffect = SiglusRectangleEffect;
export type StageEffect = SiglusStageEffect;

export interface SiglusDisplayStageState {
  width: number;
  height: number;
  files: ReadonlyMap<string, ByteSource>;
  signal?: AbortSignal;
  stage: HTMLElement;
  sceneLayers: HTMLElement;
  stageContent: HTMLElement;
  layers: HTMLElement;
  cast: HTMLElement;
  effect: HTMLElement;
  effectTint: HTMLElement;
  root: {dataset: Record<string, string | undefined>};
  background?: HTMLElement;
  preloadedMovie?: {name: string; loop: boolean; pending: Promise<SiglusOmvPlayback>};
  activeEffects?: Map<number, SiglusStageEffect>;
  pendingEffects?: Map<number, SiglusStageEffect | null>;
  castTransition?: Promise<void>;
  stageGeneration?: number;
  activeWipeLayer?: HTMLElement;
  wipe?: Animation;
  wipeAnimations?: Animation[];
  wipeMaskUrlCache?: WeakMap<SiglusStageWipeSpec, string>;
  fanMaskUrls?: Map<number, string>;
  stopScreenEffect?: () => void;
  /** Live WebGL2 presenter (display-webgl.ts), when GL is active. */
  webglPresenter?: unknown;
  webglCanvas?: HTMLElement;
  /**
   * Pending live-GPU-wipe request stashed by SiglusDisplay.show /
   * setBackground and consumed by siglusReplaceLayer below; the
   * active session (display-webgl.ts) while a GPU wipe composites.
   */
  webglWipeRequest?: SiglusWebGlWipeRequest;
  webglWipe?: SiglusLiveWebGlWipe;
  /** Display clock seams used by DOM weather layers for game/real-time flags. */
  webglNow?: () => number;
  webglPausedAt?: number;
  webglPauseOffset?: number;
  /**
   * Loaded GAN frame tables keyed by `siglusGanSequenceKey(file,
   * sequence)`; `siglusObjectGanLayer` caches each sequence it reads
   * here so the WebGL2 presenter can advance GAN objects on the GPU
   * clock (tick 0x69243c) without re-reading the file.
   */
  ganSequences?: Map<string, readonly GanFrame[]>;
  /** DOM overlay roots a GL-live screen filter routes to (see siglusSetScreenEffect). */
  message?: HTMLElement;
  controls?: HTMLElement;
  systemLayer?: HTMLElement;
  systemFrontLayer?: HTMLElement;
  editLayer?: HTMLElement;
  /** True while the last screen filter was routed per-layer for GL (see siglusSetScreenEffect). */
  webglScreenRouting?: boolean;
  /** WebGL2 liveness for DOM-skip gating (display-webgl.ts state). */
  webglDisposed?: boolean;
  /** True after a failed present until one succeeds (DOM owns stage). */
  webglFailed?: boolean;
  webglDomSkipped?: boolean;
  webglDomSkippedCount?: number;
  webglDomRestoredCount?: number;
  colorFilterSvg?: SVGSVGElement;
  dynamicColorFilterId?: number;
  // Optional delegate methods carried by SiglusDisplay (prototype) or
  // by plain-object test receivers (own-property stubs). Cross-method
  // dispatch below prefers them so `.call()` receivers keep working.
  preserveStageFocus?(mutate: () => void): void;
  refreshRangedEffects?(): void;
  syncHoverAfterDomUpdate?(): void;
  finishWipe?(): boolean;
  endLayerEffects?(): void;
  graphic?(name: string, pattern?: number): Promise<Graphic>;
  objectGraphic?(
    name: string,
    pattern: number,
    compositeLayer?: boolean,
  ): Promise<Graphic | undefined>;
  graphicCutCount?(name: string): Promise<number>;
  node?(graphic: Graphic, readFrequently?: boolean): HTMLCanvasElement;
  spriteFace?(prefix: string, actor: string, pose: string, expression: string): Promise<Graphic>;
  renderScreenEffect?(
    state: ScreenEffectState,
    apply: (filter: string, translate: string) => void,
  ): () => void;
}

const svgNamespace = 'http://www.w3.org/2000/svg';
let nextWipeMaskId = 0;
const ganLayerCleanups = new WeakMap<HTMLElement, () => void>();
const weatherGameClocks = new WeakMap<object, {started: number; gameStart: number}>();

/** Cancel a mounted object-GAN layer's WAAPI animations (loop fills leak otherwise). */
export function siglusDisposeGanLayer(layer: HTMLElement | null | undefined): void {
  if (!layer) return;
  const cleanup = ganLayerCleanups.get(layer);
  if (!cleanup) return;
  ganLayerCleanups.delete(layer);
  cleanup();
}

/**
 * Walk a removed/discarded stage subtree and release layer-owned timers:
 * weather RAF loops/canvases and object-GAN WAAPI animations. Native object
 * free/wipe tears the object's draw records down; DOM pages replace whole
 * subtrees, so the browser equivalent must stop their external clocks too.
 */
export function siglusDisposeObjectLayers(root: Element | null | undefined): void {
  if (!root) return;
  const visit = (node: Element): void => {
    siglusDisposeWeatherLayer(node as HTMLElement);
    siglusDisposeGanLayer(node as HTMLElement);
    const children = (node as unknown as {children?: ArrayLike<Element>}).children;
    if (!children) return;
    for (let index = 0; index < children.length; index++) visit(children[index]!);
  };
  visit(root);
}

type StateMethod = (...args: any[]) => any;

function methodOf(state: SiglusDisplayStageState, name: string): StateMethod | undefined {
  const fn = (state as unknown as Record<string, unknown>)[name];
  return typeof fn === 'function' ? (fn as StateMethod) : undefined;
}

function activeOf(state: SiglusDisplayStageState): Map<number, SiglusStageEffect> {
  state.activeEffects ??= new Map();
  return state.activeEffects;
}

function pendingOf(state: SiglusDisplayStageState): Map<number, SiglusStageEffect | null> {
  state.pendingEffects ??= new Map();
  return state.pendingEffects;
}

function preserveFocusOf(state: SiglusDisplayStageState, mutate: () => void): void {
  const method = methodOf(state, 'preserveStageFocus');
  if (method) method.call(state, mutate);
  else siglusPreserveStageFocus(state as unknown as SiglusDisplayInputState, mutate);
}

function refreshRangedOf(state: SiglusDisplayStageState): void {
  const method = methodOf(state, 'refreshRangedEffects');
  // refreshRangedEffects itself stays on SiglusDisplay (it owns the
  // ranged-effect bindings); bare receivers have nothing to refresh.
  if (method) method.call(state);
}

function syncHoverOf(state: SiglusDisplayStageState): void {
  const method = methodOf(state, 'syncHoverAfterDomUpdate');
  if (method) method.call(state);
  else siglusSyncHoverAfterDomUpdate(state as unknown as SiglusDisplayInputState);
}

function finishWipeOf(state: SiglusDisplayStageState): boolean {
  const method = methodOf(state, 'finishWipe');
  return method ? method.call(state) : siglusFinishWipe(state);
}

function animateFanWipeOf(
  state: SiglusDisplayStageState,
  layer: HTMLElement,
  duration: number,
  fan: SiglusStageWipeSpec,
  speedMode: number,
  startTime: number,
): Promise<void> {
  const method = methodOf(state, 'animateFanWipe');
  return method
    ? method.call(state, layer, duration, fan, speedMode, startTime)
    : siglusAnimateFanWipe(state, layer, duration, fan, speedMode, startTime);
}

function replaceLayerOf(
  state: SiglusDisplayStageState,
  next: HTMLElement,
  duration: number,
  fan?: SiglusStageWipeSpec,
  speedMode = 0,
  startTime = 0,
  onWipeMounted?: () => void,
): Promise<void> {
  const method = methodOf(state, 'replaceLayer');
  return method
    ? method.call(state, next, duration, fan, speedMode, startTime, onWipeMounted)
    : siglusReplaceLayer(state, next, duration, fan, speedMode, startTime, onWipeMounted);
}

function presentStageOf(
  state: SiglusDisplayStageState,
  next: HTMLElement,
  characters: readonly Element[],
  duration: number,
  fan?: SiglusStageWipeSpec,
  speedMode = 0,
  startTime = 0,
): Promise<void> {
  const method = methodOf(state, 'presentStage');
  return method
    ? method.call(state, next, characters, duration, fan, speedMode, startTime)
    : siglusPresentStage(state, next, characters, duration, fan, speedMode, startTime);
}

function backgroundLayerOf(
  state: SiglusDisplayStageState,
  background: SiglusBackground,
  duration: number,
): Promise<HTMLElement> {
  const method = methodOf(state, 'backgroundLayer');
  return method
    ? method.call(state, background, duration)
    : siglusBackgroundLayer(state, background, duration);
}

function copyStageLayerOf(state: SiglusDisplayStageState, layer: HTMLElement): HTMLElement {
  const method = methodOf(state, 'copyStageLayer');
  return method ? method.call(state, layer) : siglusCopyStageLayer(state, layer);
}

function finishCastTransitionOf(state: SiglusDisplayStageState): Promise<void> {
  const method = methodOf(state, 'finishCastTransition');
  return method ? method.call(state) : siglusFinishCastTransition(state);
}

function placeRectanglesOf(
  state: SiglusDisplayStageState,
  page: HTMLElement,
  cast?: HTMLElement,
): void {
  const method = methodOf(state, 'placeStageRectangles');
  if (method) method.call(state, page, cast);
  else siglusPlaceStageRectangles(state, page, cast);
}

function applyChangesOf(
  state: SiglusDisplayStageState,
  incoming: HTMLElement,
  outgoing?: HTMLElement,
): void {
  const method = methodOf(state, 'applyStageEffectChanges');
  if (method) method.call(state, incoming, outgoing);
  else siglusApplyStageEffectChanges(state, incoming, outgoing);
}

function removeEffectOf(state: SiglusDisplayStageState, effect: SiglusStageEffect): void {
  const method = methodOf(state, 'removeStageEffect');
  if (method) method.call(state, effect);
  else siglusRemoveStageEffect(state, effect);
}

function retireOf(state: SiglusDisplayStageState, first: number, count: number): void {
  const method = methodOf(state, 'retireStageEffects');
  if (method) method.call(state, first, count);
  else siglusRetireStageEffects(state, first, count);
}

function stageGanOf(
  state: SiglusDisplayStageState,
  checkpoint: SiglusGanCheckpoint,
): Promise<void> {
  const method = methodOf(state, 'stageGan');
  return method ? method.call(state, checkpoint) : siglusStageGan(state, checkpoint);
}

function stageMovieOf(
  state: SiglusDisplayStageState,
  checkpoint: SiglusMovieEffectCheckpoint,
): Promise<void> {
  const method = methodOf(state, 'stageMovieEffect');
  return method ? method.call(state, checkpoint) : siglusStageMovieEffect(state, checkpoint);
}

function stageRectangleOf(
  state: SiglusDisplayStageState,
  checkpoint: SiglusRectangleEffectCheckpoint,
): void {
  const method = methodOf(state, 'stageRectangleEffect');
  if (method) method.call(state, checkpoint);
  else siglusStageRectangleEffect(state, checkpoint);
}

function ganAnimationOf(
  state: SiglusDisplayStageState,
  checkpoint: SiglusGanCheckpoint,
): Promise<SiglusGanLayer> {
  const method = methodOf(state, 'ganAnimation');
  return method ? method.call(state, checkpoint) : siglusGanAnimation(state, checkpoint);
}

function loadMovieOf(
  state: SiglusDisplayStageState,
  name: string,
  loop: boolean,
): Promise<SiglusOmvPlayback> {
  const method = methodOf(state, 'loadMovie');
  return method ? method.call(state, name, loop) : siglusLoadMovie(state, name, loop);
}

function openMovieOf(
  state: SiglusDisplayStageState,
  name: string,
  loop: boolean,
): Promise<SiglusOmvPlayback> {
  const method = methodOf(state, 'openMovie');
  return method ? method.call(state, name, loop) : siglusOpenMovie(state, name, loop);
}

function endLayerEffectsOf(state: SiglusDisplayStageState): void {
  const method = methodOf(state, 'endLayerEffects');
  if (method) method.call(state);
  else siglusEndLayerEffects(state as unknown as SiglusDisplayQuakeState);
}

function graphicOf(state: SiglusDisplayStageState, name: string, pattern = 0): Promise<Graphic> {
  const method = methodOf(state, 'graphic');
  return method
    ? method.call(state, name, pattern)
    : siglusGraphic(state as unknown as SiglusDisplayGraphicsState, name, pattern);
}

function objectGraphicOf(
  state: SiglusDisplayStageState,
  name: string,
  pattern: number,
): Promise<Graphic | undefined> {
  const method = methodOf(state, 'objectGraphic');
  return method
    ? method.call(state, name, pattern)
    : siglusObjectGraphic(state as unknown as SiglusDisplayGraphicsState, name, pattern);
}

function graphicCutCountOf(state: SiglusDisplayStageState, name: string): Promise<number> {
  const method = methodOf(state, 'graphicCutCount');
  return method
    ? method.call(state, name)
    : siglusGraphicCutCount(state as unknown as SiglusDisplayGraphicsState, name);
}

function nodeOf(
  state: SiglusDisplayStageState,
  graphic: Graphic,
  readFrequently = false,
): HTMLCanvasElement {
  const method = methodOf(state, 'node');
  return method ? method.call(state, graphic, readFrequently) : siglusNode(graphic, readFrequently);
}

function spriteFaceOf(
  state: SiglusDisplayStageState,
  prefix: string,
  actor: string,
  pose: string,
  expression: string,
): Promise<Graphic> {
  const method = methodOf(state, 'spriteFace');
  if (method) return method.call(state, prefix, actor, pose, expression);
  const specific = `${prefix}${actor}_f${pose.charAt(0)}1_${expression}`;
  const generic = `${prefix}${actor}_f01_${expression}`;
  return graphicOf(state, state.files?.has(`g00/${specific}.g00`) ? specific : generic);
}

function renderScreenOf(
  state: SiglusDisplayStageState,
  effectState: ScreenEffectState,
  apply: (filter: string, translate: string) => void,
): () => void {
  const method = methodOf(state, 'renderScreenEffect');
  return method
    ? method.call(state, effectState, apply)
    : siglusRenderScreenEffect(state, effectState, apply);
}

export function siglusFinishWipe(state: SiglusDisplayStageState): boolean {
  // A live GPU wipe settles instantly on the incoming page first;
  // DOM animations remain the fallback for DOM-owned transitions.
  // Paused animations finish too: a scene pause freezes WAAPI
  // playState at 'paused', and a skip/load landing mid-pause must
  // still settle the wipe instantly instead of leaving it stuck
  // behind the incoming page (the progress leaf 0x630f6c..0x630ff4
  // settles on elapsed >= duration regardless of display ticking).
  if (siglusFinishWebGlWipe(state as unknown as SiglusDisplayWebGlState)) return true;
  state.wipeAnimations ??= [];
  let finished = false;
  if (state.wipeAnimations.length) {
    for (const anim of state.wipeAnimations) {
      if (anim.playState === 'running' || anim.playState === 'paused') {
        anim.finish();
        finished = true;
      }
    }
    if (finished) return true;
  }
  if (state.wipe?.playState !== 'running' && state.wipe?.playState !== 'paused') return false;
  state.wipe.finish();
  return true;
}

export async function siglusReplaceLayer(
  state: SiglusDisplayStageState,
  next: HTMLElement,
  duration: number,
  fan?: SiglusStageWipeSpec,
  speedMode = 0,
  startTime = 0,
  onWipeMounted?: () => void,
): Promise<void> {
  state.signal?.throwIfAborted();
  finishWipeOf(state);
  const previous = [...state.layers.children];
  const priorBackground = state.background;
  preserveFocusOf(state, () => {
    for (const child of previous) (child as HTMLElement).inert = true;
    state.layers.append(next);
  });
  state.background = next;
  try {
    if (duration > 0 && startTime < duration) refreshRangedOf(state);
    // Live GPU wipe: when the display stashed its incoming GL objects
    // (SiglusDisplay.show/setBackground), the transition composites on
    // the WebGL2 canvas instead of a DOM/WAAPI wipe — outgoing and
    // incoming pages were captured into the wipe presenter's FBO pair
    // (native front/back swap 0x616060) and the rAF loop drives
    // progress (leaf 0x630f6c..0x630ff4) while this promise waits.
    // The outgoing DOM page leaves immediately (its pixels live on in
    // the back FBO); the incoming DOM page mounts underneath the GL
    // canvas. Any unsupported request falls through to the DOM wipe.
    const wipeRequest = state.webglWipeRequest;
    const wipeSource = wipeRequest ? siglusWebGlWipeSourceForStageSpec(fan) : undefined;
    const gpuWipe =
      duration > 0 && startTime < duration && wipeRequest && wipeSource
        ? siglusStartWebGlWipe(state as unknown as SiglusDisplayWebGlState, {
            objects: wipeRequest.objects,
            ...(wipeRequest.background ? {background: wipeRequest.background} : {}),
            duration,
            source: wipeSource,
            speedMode,
            startTime,
            ...(state.signal ? {signal: state.signal} : {}),
          })
        : undefined;
    if (
      wipeRequest &&
      duration > 0 &&
      startTime < duration &&
      state.webglWipeRequest === wipeRequest
    ) {
      // Consumed by this transition (started above or DOM fallback):
      // a later replaceLayer in the same command must not re-read it.
      state.webglWipeRequest = undefined;
    }
    if (gpuWipe) {
      state.activeWipeLayer = next;
      try {
        preserveFocusOf(state, () => {
          for (const child of previous) {
            siglusDisposeObjectLayers(child);
            child.remove();
          }
        });
        onWipeMounted?.();
        await gpuWipe;
      } finally {
        if (state.activeWipeLayer === next) state.activeWipeLayer = undefined;
      }
    } else if (duration > 0 && startTime < duration) {
      state.activeWipeLayer = next;
      try {
        if (fan) {
          onWipeMounted?.();
          await animateFanWipeOf(state, next, duration, fan, speedMode, startTime);
        } else {
          // Composite an opaque backdrop behind the incoming stage during crossfade so
          // fading to black or removing sprites smoothly blends instead of popping at t=duration.
          const hadBg = next.style.backgroundColor;
          next.style.backgroundColor = hadBg || 'black';
          next.style.isolation = 'isolate';
          const animation = next.animate(
            {opacity: [0, 1]},
            {duration, easing: eventEasing(speedMode), fill: 'backwards'},
          );
          animation.currentTime = startTime;
          state.wipe = animation;
          if (state.webglPresenter) {
            const webglState = state as unknown as SiglusDisplayWebGlState;
            siglusStopWebGlFrameLoop(webglState);
            syncWebGlDomVisibility(webglState, new Set());
          }
          onWipeMounted?.();
          const stop = () => animation.cancel();
          state.signal?.addEventListener('abort', stop, {once: true});
          try {
            await animation.finished;
          } finally {
            state.signal?.removeEventListener('abort', stop);
            if (state.wipe === animation) state.wipe = undefined;
            if (!hadBg) next.style.removeProperty('background-color');
          }
        }
      } finally {
        if (state.activeWipeLayer === next) state.activeWipeLayer = undefined;
      }
    } else {
      onWipeMounted?.();
    }
  } catch (error) {
    // Aborted/superseded transition: roll back the uncommitted incoming
    // page and release its weather/GAN clocks instead of leaking both
    // pages under the inert outgoing layer.
    for (const child of previous) (child as HTMLElement).inert = false;
    if (state.background === next) state.background = priorBackground;
    siglusDisposeObjectLayers(next);
    next.remove?.();
    throw error;
  }
  preserveFocusOf(state, () => {
    for (const child of previous) {
      siglusDisposeObjectLayers(child);
      child.remove();
    }
  });
  refreshRangedOf(state);
  syncHoverOf(state);
}

export async function siglusAnimateFanWipe(
  state: SiglusDisplayStageState,
  layer: HTMLElement,
  duration: number,
  fan: SiglusStageWipeSpec,
  speedMode = 0,
  startTime = 0,
): Promise<void> {
  const {width, height} = state;
  state.wipeMaskUrlCache ??= new WeakMap();
  state.fanMaskUrls ??= new Map();
  // Softness changes the transfer function. The fan raster depends only on
  // the direction and quadrant for this fixed-size stage.
  const fanKey = 'values' in fan ? undefined : fan.quadrant * 2 + Number(fan.reverse);
  let maskHref =
    fanKey === undefined ? state.wipeMaskUrlCache.get(fan) : state.fanMaskUrls.get(fanKey);
  if (!maskHref) {
    const maskWidth = 'values' in fan ? fan.width : width;
    const maskHeight = 'values' in fan ? fan.height : height;
    const values = 'values' in fan ? fan.values : fanWipeMask(width, height, fan);
    const canvas = document.createElement('canvas');
    canvas.width = maskWidth;
    canvas.height = maskHeight;
    const context = canvas.getContext('2d')!;
    const pixels = context.createImageData(maskWidth, maskHeight);
    for (let index = 0; index < values.length; index++) {
      pixels.data[index * 4 + 3] = values[index]!;
    }
    context.putImageData(pixels, 0, 0);
    maskHref = canvas.toDataURL();
    if (fanKey === undefined) state.wipeMaskUrlCache.set(fan, maskHref);
    else state.fanMaskUrls.set(fanKey, maskHref);
  }
  const svg = document.createElementNS(svgNamespace, 'svg');
  svg.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
  const mask = document.createElementNS(svgNamespace, 'mask');
  const filter = document.createElementNS(svgNamespace, 'filter');
  const image = document.createElementNS(svgNamespace, 'image');
  const transfer = document.createElementNS(svgNamespace, 'feComponentTransfer');
  const alpha = document.createElementNS(svgNamespace, 'feFuncA');
  mask.id = 'siglus-wipe-mask-' + nextWipeMaskId++;
  filter.id = mask.id + '-filter';
  mask.setAttribute('maskUnits', 'userSpaceOnUse');
  mask.setAttribute('mask-type', 'alpha');
  filter.setAttribute('filterUnits', 'userSpaceOnUse');
  for (const node of [mask, filter, image]) {
    node.setAttribute('x', '0');
    node.setAttribute('y', '0');
    node.setAttribute('width', String(width));
    node.setAttribute('height', String(height));
  }
  alpha.setAttribute('type', 'linear');
  // The embedded tex2_mask preshader derives the coefficient and offset
  // from the softness and 16.16 time progress.
  const slope = 255 - 254 * fan.softness;
  alpha.setAttribute('slope', String(slope));
  image.setAttribute('preserveAspectRatio', 'none');
  image.setAttribute('href', maskHref);
  image.setAttribute('filter', `url(#${filter.id})`);
  transfer.append(alpha);
  filter.append(transfer);
  mask.append(image);
  svg.append(filter, mask);
  state.stage.append(svg);
  const hadBg = layer.style.backgroundColor;
  layer.style.backgroundColor = hadBg || 'black';
  layer.style.maskImage = `url(#${mask.id})`;
  const animation = layer.animate([], {duration, fill: 'both'});
  animation.currentTime = startTime;
  state.wipe = animation;
  if (state.webglPresenter) {
    const webglState = state as unknown as SiglusDisplayWebGlState;
    siglusStopWebGlFrameLoop(webglState);
    syncWebGlDomVisibility(webglState, new Set());
  }
  const stop = () => animation.cancel();
  state.signal?.addEventListener('abort', stop, {once: true});
  const render = () => {
    const time = Number(animation.currentTime ?? 0);
    const progress = wipeProgress16(time, duration, speedMode) / 65536;
    alpha.setAttribute('intercept', String((slope + 1) * progress - slope));
  };
  render();
  const stopLoop = siglusSubscribeFrame(
    state as unknown as SiglusClockState,
    () => {
      render();
      return true;
    },
    {key: 'fan-wipe', pauseWithGame: true},
  );
  try {
    await animation.finished;
  } finally {
    stopLoop();
    state.signal?.removeEventListener('abort', stop);
    layer.style.removeProperty('mask-image');
    if (!hadBg) layer.style.removeProperty('background-color');
    svg.remove();
    if (state.wipe === animation) state.wipe = undefined;
  }
}

export async function siglusSetBackground(
  state: SiglusDisplayStageState,
  name: string,
  duration: number,
  pan?: BackgroundPan,
  clearCast = false,
  coversScene = false,
): Promise<void> {
  const generation = (state.stageGeneration = (state.stageGeneration ?? 0) + 1);
  await finishCastTransitionOf(state);
  if (generation !== state.stageGeneration) return;
  const next = await backgroundLayerOf(state, {name, pan}, duration);
  if (generation !== state.stageGeneration) return;
  if (coversScene) next.dataset.siglusSceneCover = '';
  if (pendingOf(state).size) {
    const cast = clearCast ? [] : [...copyStageLayerOf(state, state.cast).children];
    await presentStageOf(state, next, cast, duration);
  } else {
    placeRectanglesOf(state, next);
    await replaceLayerOf(state, next, duration);
  }
  if (generation !== state.stageGeneration) return;
  state.root.dataset.background = name;
  state.root.dataset.phase = 'scene';
}

export async function siglusBackgroundLayer(
  state: SiglusDisplayStageState,
  {name, pan}: SiglusBackground,
  duration: number,
): Promise<HTMLElement> {
  const graphic = await graphicOf(state, name);
  const next = document.createElement('div');
  next.style.cssText = 'position:absolute;inset:0';
  // Skip the full-screen DOM background canvas when the live WebGL2
  // presenter will draw the background quad (display-webgl.ts): a
  // lightweight marked placeholder replaces the painted canvas, and
  // the visibility sync paints it back on demand if GL stops owning
  // the background (failed present, context loss, active wipe).
  // A DOM wipe/fade (duration > 0 or a running wipe animation), a pan
  // (not modelled by the GL background quad), a failed/disposed
  // presenter, or an unloadable graphic all keep the painted canvas.
  const skipForWebGl =
    siglusWebGlDomSkipLive(state) &&
    duration === 0 &&
    !pan &&
    !state.wipe &&
    'image' in graphic &&
    graphic.width > 0 &&
    graphic.height > 0;
  if (skipForWebGl) {
    const placeholder = document.createElement('div');
    placeholder.dataset.siglusWebglBackground = '';
    placeholder.style.cssText = `position:absolute;left:0;top:0;width:${state.width}px;height:${state.height}px;pointer-events:none`;
    siglusRegisterWebGlSkippedGraphic(placeholder, graphic);
    state.webglDomSkipped = true;
    state.webglDomSkippedCount = (state.webglDomSkippedCount ?? 0) + 1;
    next.append(placeholder);
    return next;
  }
  const layer = nodeOf(state, graphic);
  // Hidden by display-webgl.ts once the GL background quad has drawn.
  if (state.webglPresenter) layer.dataset.siglusWebglBackground = '';
  layer.style.width = `${state.width}px`;
  layer.style.height = `${state.height}px`;
  layer.style.left = '0';
  layer.style.top = '0';
  next.append(layer);
  if (pan)
    layer.animate(
      {
        transform: [pan.from, pan.to].map(
          ([x, y], i) => `translate(${x}px,${y}px) scale(${(pan.scale?.[i] ?? 150) / 100})`,
        ),
      },
      {duration: pan.time, fill: 'both', delay: duration},
    );
  return next;
}

export async function siglusShowCast(
  state: SiglusDisplayStageState,
  sprites: readonly ({name: string; costume: string} & Partial<SiglusCastPlacement>)[],
  duration: number,
  publish = false,
  backdrop?: SiglusBackground,
): Promise<void> {
  await finishCastTransitionOf(state);
  const characters = await Promise.all(
    sprites.map(async ({name, costume, position, drawOrder}, index) => {
      const match = /^(bs\d_)?([a-z][a-z0-9])(\d\d)(\d\d)/i.exec(name);
      if (!match) throw new Error(`Invalid Siglus sprite ${name}`);
      const [, prefix = 'bs2_', actor, pose, expression] = match;
      const [x, y] = position ?? [
        (state.width * (index + 1)) / (sprites.length + 1),
        Math.round(state.height * 0.32),
      ];
      const bodyCode = `${actor}${costume}${pose}01`;
      const requested = prefix + bodyCode;
      const medium = 'bs2_' + bodyCode;
      const useMedium =
        !state.files.has(`g00/${requested.toLowerCase()}.g00`) &&
        state.files.has(`g00/${medium.toLowerCase()}.g00`);
      const bodyName = useMedium ? medium : requested;
      const body = await graphicOf(state, bodyName);
      const face = await spriteFaceOf(
        state,
        useMedium ? 'bs2_' : prefix,
        actor!,
        pose!,
        expression!,
      );
      const layer = document.createElement('div');
      layer.dataset.siglusCastBody = bodyName;
      if (drawOrder) layer.dataset.siglusCastLayer = String(drawOrder[0]);
      layer.style.cssText = `position:absolute;left:${x}px;top:${y}px`;
      for (const graphic of [body, face])
        layer.append(nodeOf(state, {...graphic, x: -graphic.centerX, y: -graphic.centerY}));
      return {layer, drawOrder: drawOrder ?? [0, index]};
    }),
  ).then((layers) =>
    layers
      .sort((a, b) => a.drawOrder[0]! - b.drawOrder[0]! || a.drawOrder[1]! - b.drawOrder[1]!)
      .map(({layer}) => layer),
  );
  state.signal?.throwIfAborted();
  if (publish && pendingOf(state).size) {
    const next = backdrop
      ? await backgroundLayerOf(state, backdrop, duration)
      : state.background
        ? copyStageLayerOf(state, state.background)
        : document.createElement('div');
    const transition = presentStageOf(state, next, characters, duration);
    state.castTransition = transition;
    void transition
      .catch((error) => {
        if (!state.signal?.aborted) console.error(error);
      })
      .finally(() => {
        if (state.castTransition === transition) state.castTransition = undefined;
      });
    if (backdrop) state.root.dataset.background = backdrop.name;
  } else if (duration > 0 && state.cast.childElementCount > 0) {
    const outgoing = document.createElement('div');
    outgoing.style.cssText = 'position:absolute;inset:0;pointer-events:none';
    outgoing.append(...state.cast.children);
    const incoming = document.createElement('div');
    incoming.style.cssText = 'position:absolute;inset:0;pointer-events:none';
    incoming.append(...characters);
    state.cast.replaceChildren(outgoing, incoming);
    const outAnim = outgoing.animate({opacity: [1, 0]}, {duration, fill: 'forwards'});
    const inAnim = characters.length ? incoming.animate({opacity: [0, 1]}, {duration}) : undefined;
    void Promise.all([outAnim.finished, inAnim?.finished].filter(Boolean)).then(
      () => {
        if (outgoing.parentElement === state.cast) outgoing.remove();
        if (incoming.parentElement === state.cast) {
          state.cast.replaceChildren(...incoming.children);
        }
      },
      () => {
        if (outgoing.parentElement === state.cast) outgoing.remove();
      },
    );
  } else {
    state.cast.replaceChildren(...characters);
    if (duration > 0 && characters.length) state.cast.animate({opacity: [0, 1]}, {duration});
  }
  state.root.dataset.cast = sprites.map(({name}) => name).join(',');
}

export async function siglusWeatherLayer(
  state: SiglusDisplayStageState,
  object: DrawObject,
): Promise<HTMLElement | undefined> {
  const weather = object.weather;
  if (!weather || weather.mode === 0) return undefined;
  if (weather.mode !== 1 && weather.mode !== 2) return undefined;
  const rawNow = (): number => siglusRealNow(state as unknown as SiglusClockState);
  const gameStartOf = (): number => {
    const cached = weatherGameClocks.get(weather);
    if (cached && cached.started === weather.started) return cached.gameStart;
    const offset = state.webglPauseOffset ?? 0;
    const pausedAt = state.webglPausedAt;
    const creationOffset = weather.started === 0 ? 0 : offset;
    // A weather command executed inside an active scene pause records its
    // raw start timestamp mid-pause; anchor it at the frozen game instant.
    const gameStart =
      pausedAt !== undefined && weather.started >= pausedAt
        ? pausedAt - offset
        : weather.started - creationOffset;
    weatherGameClocks.set(weather, {started: weather.started, gameStart});
    return gameStart;
  };
  const now = (realTime: boolean): number => {
    const raw = rawNow();
    if (realTime) return raw;
    const offset = state.webglPauseOffset ?? 0;
    const gameNow = state.webglPausedAt === undefined ? raw - offset : state.webglPausedAt - offset;
    return gameNow + (weather.started - gameStartOf());
  };
  return renderWeather(
    {
      width: state.width,
      height: state.height,
      objectGraphic: (name, cut) => objectGraphicOf(state, name, cut),
      graphicCutCount: (name) => graphicCutCountOf(state, name),
      now,
      clockHost: state as unknown as SiglusClockState,
    },
    object.name,
    weather,
    state.signal,
  );
}

export async function siglusObjectGanLayer(
  state: SiglusDisplayStageState,
  object: DrawObject,
): Promise<HTMLElement | undefined> {
  const gan = object.gan;
  if (!gan || gan.sequence === undefined) return undefined;
  const ganKey = `gan/${gan.file.toLowerCase()}.gan`;
  const source = state.files.get(ganKey);
  if (!source) return undefined;
  const bytes = await source.read(0, source.size, state.signal);
  state.signal?.throwIfAborted();
  const sequences = readGan(bytes);
  const frames = sequences[gan.sequence];
  // Cache the table for the WebGL2 presenter (frame-clock GAN input,
  // keyed exactly as the evaluator resolves it); the DOM layer below
  // is still built and stays visible until a present draws the GAN
  // quad on GPU, at which point the visibility sync hides the layer.
  if (frames?.length)
    (state.ganSequences ??= new Map()).set(siglusGanSequenceKey(gan.file, gan.sequence), frames);
  if (!frames?.length) return undefined;
  const duration = frames.reduce((sum, f) => sum + f.duration, 0) | 0;
  const graphicName = object.name || gan.file;
  if (duration <= 0) {
    // Native tick 0x69243c: total <= 0 (signed jle) still selects and
    // draws frame 0 statically instead of showing nothing.
    const frame = frames[0]!;
    if (frame.pattern < 0) return undefined;
    const graphic = await objectGraphicOf(state, graphicName, frame.pattern);
    state.signal?.throwIfAborted();
    if (!graphic) return undefined;
    const staticLayer = document.createElement('div');
    staticLayer.dataset.siglusGan = gan.file;
    staticLayer.style.cssText = `position:absolute;left:${object.x}px;top:${object.y}px;pointer-events:none`;
    const objCenterX = object.center?.[0] ?? 0;
    const objCenterY = object.center?.[1] ?? 0;
    const staticNode = nodeOf(state, {
      ...graphic,
      x: frame.x + graphic.x - graphic.centerX - objCenterX,
      y: frame.y + graphic.y - graphic.centerY - objCenterY,
    });
    staticNode.style.opacity = String(frame.alpha / 255);
    staticLayer.append(staticNode);
    return staticLayer;
  }
  const loop = Boolean(gan.loop);
  const layer = document.createElement('div');
  layer.dataset.siglusGan = gan.file;
  layer.style.cssText = `position:absolute;left:${object.x}px;top:${object.y}px;pointer-events:none`;
  const patterns = new Map<number, Graphic | undefined>();
  const animations: Animation[] = [];
  let elapsed = 0;
  for (const [index, frame] of frames.entries()) {
    const start = elapsed === 0 && index === 0 ? 0 : Math.min(duration, elapsed + 1);
    elapsed += frame.duration;
    const end = Math.min(duration, elapsed + 1);
    if (frame.pattern < 0 || (end <= start && (loop || index + 1 < frames.length))) continue;
    let graphic: Graphic | undefined;
    try {
      if (!patterns.has(frame.pattern))
        patterns.set(frame.pattern, await objectGraphicOf(state, graphicName, frame.pattern));
      state.signal?.throwIfAborted();
      graphic = patterns.get(frame.pattern);
    } catch (error) {
      for (const animation of animations) animation.cancel();
      layer.remove?.();
      throw error;
    }
    if (!graphic) continue;
    const objCenterX = object.center?.[0] ?? 0;
    const objCenterY = object.center?.[1] ?? 0;
    const node = nodeOf(state, {
      ...graphic,
      x: frame.x + graphic.x - graphic.centerX - objCenterX,
      y: frame.y + graphic.y - graphic.centerY - objCenterY,
    });
    node.style.opacity = '0';
    const keyframes: Keyframe[] = [{opacity: start ? 0 : frame.alpha / 255, offset: 0}];
    const offset = (time: number) => (time < duration ? (time - 0.001) / duration : 1);
    if (start > 0 && start < duration)
      keyframes.push({opacity: frame.alpha / 255, offset: offset(start)});
    keyframes.push({
      opacity: !loop && index + 1 === frames.length ? frame.alpha / 255 : 0,
      offset: !loop && index + 1 === frames.length ? 1 : offset(end),
    });
    animations.push(
      node.animate(
        keyframes.map((k) => ({...k, easing: 'steps(1, end)'})),
        {
          duration,
          iterations: loop ? Infinity : 1,
          fill: 'both',
        },
      ),
    );
    layer.append(node);
  }
  ganLayerCleanups.set(layer, () => {
    for (const animation of animations) animation.cancel();
  });
  const now = stageClockNow(state);
  gan.started ??= now;
  const position = objectGanElapsed(gan, now);
  const phase = loop ? position % duration : Math.min(duration, position);
  for (const animation of animations) animation.currentTime = phase;
  return layer;
}

export async function siglusGanAnimation(
  state: SiglusDisplayStageState,
  checkpoint: SiglusGanCheckpoint,
): Promise<SiglusGanLayer> {
  const {name, sequence, loop, x, y} = checkpoint;
  state.signal?.throwIfAborted();
  const source = state.files.get(`gan/${name.toLowerCase()}.gan`);
  if (!source) throw new Error(`Missing Siglus GAN ${name}`);
  const bytes = await source.read(0, source.size, state.signal);
  state.signal?.throwIfAborted();
  const frames = readGan(bytes)[sequence];
  if (!frames?.length) throw new Error(`Invalid Siglus GAN sequence ${sequence}`);
  const duration = frames.reduce((time, frame) => time + frame.duration, 0) | 0;
  if (duration <= 0) {
    // Native tick 0x69243c: total <= 0 still draws frame 0 statically.
    const frame = frames[0]!;
    const staticLayer = document.createElement('div');
    staticLayer.dataset.siglusGan = name;
    staticLayer.style.cssText = 'position:absolute;inset:0;pointer-events:none';
    if (frame.pattern >= 0) {
      const graphic = await objectGraphicOf(state, name, frame.pattern);
      state.signal?.throwIfAborted();
      if (graphic) {
        const staticNode = nodeOf(state, {
          ...graphic,
          x: x + frame.x + graphic.x - graphic.centerX,
          y: y + frame.y + graphic.y - graphic.centerY,
        });
        staticNode.dataset.siglusGanPattern = String(frame.pattern);
        staticNode.style.opacity = String(frame.alpha / 255);
        staticLayer.append(staticNode);
      }
    }
    return {checkpoint, layer: staticLayer, animations: []};
  }
  const layer = document.createElement('div');
  layer.dataset.siglusGan = name;
  layer.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  const patterns = new Map<number, Graphic | undefined>();
  const animations: Animation[] = [];
  let elapsed = 0;
  for (const [index, frame] of frames.entries()) {
    // The native lookup selects the first cumulative end >= its integer clock.
    // Looping reduces that clock modulo the total before looking up the frame.
    const start = elapsed === 0 && index === 0 ? 0 : Math.min(duration, elapsed + 1);
    elapsed += frame.duration;
    const end = Math.min(duration, elapsed + 1);
    if (frame.pattern < 0 || (end <= start && (loop || index + 1 < frames.length))) continue;
    let graphic: Graphic | undefined;
    try {
      if (!patterns.has(frame.pattern))
        patterns.set(frame.pattern, await objectGraphicOf(state, name, frame.pattern));
      state.signal?.throwIfAborted();
      graphic = patterns.get(frame.pattern);
    } catch (error) {
      for (const animation of animations) animation.cancel();
      layer.remove?.();
      throw error;
    }
    if (!graphic) continue;
    const node = nodeOf(state, {
      ...graphic,
      x: x + frame.x + graphic.x - graphic.centerX,
      y: y + frame.y + graphic.y - graphic.centerY,
    });
    node.dataset.siglusGanPattern = String(frame.pattern);
    node.style.opacity = '0';
    const keyframes: Keyframe[] = [{opacity: start ? 0 : frame.alpha / 255, offset: 0}];
    // Keep an exact integer sample on the new side of a boundary even
    // when the browser computes iteration progress just below the keyframe.
    const offset = (time: number) => (time < duration ? (time - 0.001) / duration : 1);
    if (start > 0 && start < duration)
      keyframes.push({opacity: frame.alpha / 255, offset: offset(start)});
    keyframes.push({
      opacity: !loop && index + 1 === frames.length ? frame.alpha / 255 : 0,
      offset: !loop && index + 1 === frames.length ? 1 : offset(end),
    });
    animations.push(
      node.animate(
        keyframes.map((keyframe) => ({...keyframe, easing: 'steps(1, end)'})),
        {duration, iterations: loop ? Infinity : 1, fill: 'both'},
      ),
    );
    layer.append(node);
  }
  return {checkpoint, layer, animations};
}

export async function siglusStageGan(
  state: SiglusDisplayStageState,
  checkpoint: SiglusGanCheckpoint,
): Promise<void> {
  state.signal?.throwIfAborted();
  const slot = checkpoint.slot ?? 200;
  let gan: SiglusGanLayer | undefined;
  try {
    gan = await ganAnimationOf(state, checkpoint);
    state.signal?.throwIfAborted();
  } catch (error) {
    if (gan) {
      for (const animation of gan.animations) animation.cancel();
      gan.layer?.remove?.();
    }
    throw error;
  }
  const previous = pendingOf(state).get(slot);
  if (previous) removeEffectOf(state, previous);
  pendingOf(state).set(slot, gan);
  const now = (document.timeline?.currentTime ?? 0) as number;
  for (const animation of gan.animations) {
    animation.startTime = now;
    animation.currentTime = checkpoint.elapsed;
  }
}

export async function siglusLoadMovie(
  state: SiglusDisplayStageState,
  name: string,
  loop: boolean,
): Promise<SiglusOmvPlayback> {
  state.signal?.throwIfAborted();
  const basename = 'mov/' + name.toLowerCase();
  // Native OMV resolver 0x61db90 tries only '<name>.omv' (probed
  // non-directory at 0x61def7); no extensionless candidate exists
  // (Pillar2 #186).
  const source = state.files.get(basename + '.omv');
  if (!source) throw new Error('Missing Siglus OMV ' + name);
  return SiglusOmvPlayback.open(source, state.signal!, loop);
}

export async function siglusPreloadMovie(
  state: SiglusDisplayStageState,
  name: string,
  loop: boolean,
): Promise<void> {
  if (state.preloadedMovie) return;
  const entry = {name: name.toLowerCase(), loop, pending: loadMovieOf(state, name, loop)};
  state.preloadedMovie = entry;
  try {
    await entry.pending;
  } catch (error) {
    if (state.preloadedMovie === entry) state.preloadedMovie = undefined;
    throw error;
  }
}

export function siglusClearPreloadedMovie(state: SiglusDisplayStageState): void {
  const entry = state.preloadedMovie;
  state.preloadedMovie = undefined;
  if (entry)
    void entry.pending.then(
      (movie) => movie.close(),
      () => {},
    );
}

export async function siglusOpenMovie(
  state: SiglusDisplayStageState,
  name: string,
  loop: boolean,
): Promise<SiglusOmvPlayback> {
  const entry = state.preloadedMovie;
  if (entry?.name === name.toLowerCase() && entry.loop === loop) {
    state.preloadedMovie = undefined;
    try {
      return await entry.pending;
    } catch {
      // Retry a failed speculative read on demand.
    }
  }
  return loadMovieOf(state, name, loop);
}

export async function siglusStageMovieEffect(
  state: SiglusDisplayStageState,
  checkpoint: SiglusMovieEffectCheckpoint,
): Promise<void> {
  state.signal?.throwIfAborted();
  const movie = await openMovieOf(state, checkpoint.name, checkpoint.loop);
  let layer: HTMLElement;
  let canvas: HTMLCanvasElement;
  try {
    state.signal?.throwIfAborted();
    layer = document.createElement('div');
    layer.style.cssText = 'position:absolute;inset:0;pointer-events:none';
    // All stage effects are above the cast, and offset layer numbers preserve their order.
    layer.style.zIndex = String(Math.max(0, checkpoint.layer));
    canvas = document.createElement('canvas');
    canvas.dataset.siglusMovieEffect = checkpoint.name;
    canvas.dataset.siglusMovieEffectSlot = String(checkpoint.slot);
    canvas.width = movie.width;
    canvas.height = movie.height;
    canvas.style.cssText =
      `width:${(movie.width * checkpoint.scale[0]) / 1000}px;` +
      `height:${(movie.height * checkpoint.scale[1]) / 1000}px;display:block`;
    layer.append(canvas);
    await movie.restoreFrame(checkpoint.elapsed);
    state.signal?.throwIfAborted();
    movie.connect(canvas);
    movie.play();
  } catch (error) {
    movie.close();
    throw error;
  }
  const previous = pendingOf(state).get(checkpoint.slot);
  if (previous) removeEffectOf(state, previous);
  pendingOf(state).set(checkpoint.slot, {checkpoint, layer, movie});
}

export function siglusStageRectangleEffect(
  state: SiglusDisplayStageState,
  checkpoint: SiglusRectangleEffectCheckpoint,
): void {
  const previous = pendingOf(state).get(checkpoint.slot);
  if (previous) removeEffectOf(state, previous);
  pendingOf(state).set(checkpoint.slot, {geometry: checkpoint});
}

export function siglusFadeStageEffects(state: SiglusDisplayStageState): void {
  endLayerEffectsOf(state);
  for (const [slot, effect] of activeOf(state)) {
    if (!('geometry' in effect) && !pendingOf(state).has(slot)) pendingOf(state).set(slot, null);
  }
}

export function siglusRetireStageEffects(
  state: SiglusDisplayStageState,
  first: number,
  count: number,
): void {
  for (const slot of activeOf(state).keys())
    if (slot >= first && slot < first + count && !pendingOf(state).has(slot))
      pendingOf(state).set(slot, null);
}

export async function siglusLoadStageEffects(
  state: SiglusDisplayStageState,
  gans: readonly SiglusGanCheckpoint[],
  movies: readonly SiglusMovieEffectCheckpoint[],
  rectangles: readonly SiglusRectangleEffectCheckpoint[],
): Promise<void> {
  for (const checkpoint of gans) await stageGanOf(state, checkpoint);
  for (const checkpoint of movies) await stageMovieOf(state, checkpoint);
  for (const checkpoint of rectangles) stageRectangleOf(state, checkpoint);
  applyChangesOf(state, state.effect);
  if (state.background) placeRectanglesOf(state, state.background);
  for (const {slot, retire} of rectangles) if (retire) retireOf(state, slot, 1);
}

export function siglusSaveRectangleEffects(
  state: SiglusDisplayStageState,
): SiglusRectangleEffectCheckpoint[] | undefined {
  // Pending (staged for the incoming page, not yet applied) effects
  // are part of the saved page too: a save landing between staging
  // and the wipe's apply step must not drop them. A pending entry
  // wins its slot; an explicit pending null still means "retire".
  const bySlot = new Map<number, SiglusRectangleEffectCheckpoint>();
  for (const effect of activeOf(state).values()) {
    if (!('geometry' in effect)) continue;
    const {geometry} = effect;
    bySlot.set(geometry.slot, {
      ...geometry,
      retire: pendingOf(state).get(geometry.slot) === null || undefined,
    });
  }
  for (const effect of pendingOf(state).values()) {
    if (effect && 'geometry' in effect) bySlot.set(effect.geometry.slot, {...effect.geometry});
  }
  return bySlot.size ? [...bySlot.values()] : undefined;
}

export function siglusSaveMovieEffects(
  state: SiglusDisplayStageState,
): SiglusMovieEffectCheckpoint[] | undefined {
  const bySlot = new Map<number, SiglusMovieEffectCheckpoint>();
  const collect = (effect: SiglusStageEffect): void => {
    if ('movie' in effect)
      bySlot.set(effect.checkpoint.slot, {...effect.checkpoint, elapsed: effect.movie.elapsed});
  };
  for (const effect of activeOf(state).values()) collect(effect);
  for (const effect of pendingOf(state).values()) if (effect) collect(effect);
  return bySlot.size ? [...bySlot.values()] : undefined;
}

export function siglusSaveGans(state: SiglusDisplayStageState): SiglusGanCheckpoint[] | undefined {
  const bySlot = new Map<number, SiglusGanCheckpoint>();
  const collect = (effect: SiglusStageEffect): void => {
    if (!('animations' in effect)) return;
    const {checkpoint, animations} = effect;
    const animation = animations[0];
    const time = Math.max(0, Math.floor(Number(animation?.currentTime ?? 0)));
    const duration = Number(animation?.effect?.getTiming().duration ?? 0);
    const elapsed = duration && checkpoint.loop ? time % duration : time;
    bySlot.set(checkpoint.slot ?? 200, {...checkpoint, elapsed});
  };
  for (const effect of activeOf(state).values()) collect(effect);
  for (const effect of pendingOf(state).values()) if (effect) collect(effect);
  return bySlot.size ? [...bySlot.values()] : undefined;
}

export function siglusApplyStageEffectChanges(
  state: SiglusDisplayStageState,
  incoming: HTMLElement,
  outgoing?: HTMLElement,
): void {
  for (const [slot, next] of pendingOf(state)) {
    const previous = activeOf(state).get(slot);
    if (previous) {
      if (outgoing && 'layer' in previous) outgoing.append(previous.layer);
      else removeEffectOf(state, previous);
      activeOf(state).delete(slot);
    }
    if (next) {
      if ('layer' in next) incoming.append(next.layer);
      activeOf(state).set(slot, next);
    }
  }
  pendingOf(state).clear();
}

export function siglusRemoveStageEffect(
  _state: SiglusDisplayStageState,
  effect: SiglusStageEffect,
): void {
  if ('movie' in effect) effect.movie.close();
  else if ('animations' in effect) for (const animation of effect.animations) animation.cancel();
  if ('layer' in effect) effect.layer.remove();
}

export function siglusClearStageEffects(state: SiglusDisplayStageState): void {
  for (const gan of activeOf(state).values()) removeEffectOf(state, gan);
  for (const gan of pendingOf(state).values()) if (gan) removeEffectOf(state, gan);
  activeOf(state).clear();
  pendingOf(state).clear();
  for (const group of state.layers.querySelectorAll('[data-siglus-stage-rects]')) group.remove();
  const roots = new Set<Element | null | undefined>([
    state.layers,
    state.stage,
    state.effect,
    state.sceneLayers,
    (state as unknown as {stageContent?: Element}).stageContent,
    (state as unknown as {cast?: Element}).cast,
    (state as unknown as {message?: Element}).message,
    (state as unknown as {systemLayer?: Element}).systemLayer,
    (state as unknown as {systemFrontLayer?: Element}).systemFrontLayer,
  ]);
  for (const root of roots) siglusDisposeObjectLayers(root);
}

export function siglusPlaceStageRectangles(
  state: SiglusDisplayStageState,
  page: HTMLElement,
  cast?: HTMLElement,
): void {
  for (const old of page.querySelectorAll(':scope > [data-siglus-stage-rects]')) old.remove();
  const effects = [...activeOf(state).values()]
    .filter((effect) => 'geometry' in effect)
    .sort((a, b) => a.geometry.layer - b.geometry.layer || a.geometry.slot - b.geometry.slot);
  const groups = document.createDocumentFragment();
  for (const {geometry} of effects) {
    const group = document.createElement('div');
    group.dataset.siglusStageRects = String(geometry.slot);
    group.style.cssText = 'position:absolute;inset:0;pointer-events:none';
    const [r, g, b, a] = geometry.rgba;
    for (const [x, y, width, height] of geometry.rectangles) {
      const rect = document.createElement('div');
      rect.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${width}px;height:${height}px`;
      rect.style.backgroundColor = `rgba(${r}, ${g}, ${b}, ${a / 255})`;
      group.append(rect);
    }
    groups.append(group);
  }
  if (page.hasAttribute('data-siglus-scene-cover')) page.prepend(groups);
  else page.insertBefore(groups, cast ?? null);
}

export function siglusCopyStageLayer(
  _state: SiglusDisplayStageState,
  layer: HTMLElement,
): HTMLElement {
  const copy = layer.cloneNode(true) as HTMLElement;
  const originals = layer.querySelectorAll('canvas');
  for (const [index, canvas] of [...copy.querySelectorAll('canvas')].entries()) {
    const original = originals[index]!;
    canvas.getContext('2d')!.drawImage(original, 0, 0);
    canvas.style.transform = getComputedStyle(original).transform;
  }
  return copy;
}

export async function siglusFinishCastTransition(state: SiglusDisplayStageState): Promise<void> {
  if (!state.castTransition) return;
  finishWipeOf(state);
  await state.castTransition;
}

export async function siglusPresentStage(
  state: SiglusDisplayStageState,
  next: HTMLElement,
  characters: readonly Element[],
  duration: number,
  fan?: SiglusStageWipeSpec,
  speedMode = 0,
  startTime = 0,
): Promise<void> {
  const previous = state.background;
  const retired = [...pendingOf(state).keys()].flatMap((slot) => activeOf(state).get(slot) ?? []);
  next.style.position = 'absolute';
  next.style.inset = '0';
  next.style.backgroundColor = 'black';
  next.style.pointerEvents ||= 'none';
  if (previous && duration > 0) {
    previous.style.isolation = 'isolate';
    previous.append(state.cast);
  }
  // Keep the effect's internal layer order local to the scene page during the wipe.
  next.style.isolation = 'isolate';
  const cast = document.createElement('div');
  cast.style.cssText = state.cast.style.cssText;
  cast.append(...characters);
  next.append(cast);
  applyChangesOf(state, next, duration > 0 ? previous : undefined);
  placeRectanglesOf(state, next, cast);
  try {
    await replaceLayerOf(state, next, duration, fan, speedMode, startTime);
  } finally {
    for (const gan of retired) removeEffectOf(state, gan);
    state.cast.replaceChildren(...cast.children);
    if (state.cast.parentElement !== state.stageContent) state.layers.after(state.cast);
    state.cast.inert = false;
    cast.remove();
    for (const effect of activeOf(state).values())
      if ('layer' in effect && effect.layer.parentElement === next)
        state.effect.append(effect.layer);
  }
}

export function siglusSetScreenEffect(
  state: SiglusDisplayStageState,
  effectState: ScreenEffectState,
): void {
  state.stopScreenEffect?.();
  state.effectTint.style.display = 'none';
  const render = (targets: readonly HTMLElement[]) =>
    renderScreenOf(state, effectState, (filter, translate) => {
      for (const element of targets) {
        element.style.filter = filter;
        element.style.translate = translate;
      }
    });
  // The containers are always cleared first (legacy routing). The
  // per-layer/message candidates are cleared only when GL routing was
  // or is in play, so a live<->dead GL transition can never stack a
  // container filter on top of a per-layer one — while independent
  // layer filters (e.g. sepia) keep their DOM-mode behaviour.
  const glLive = siglusWebGlDomSkipLive(state);
  const clearElements = (elements: readonly (HTMLElement | undefined)[]) => {
    for (const element of new Set(elements)) {
      if (!element?.style) continue;
      element.style.filter = '';
      element.style.translate = '';
    }
  };
  clearElements([state.sceneLayers, state.stageContent]);
  if (glLive || state.webglScreenRouting) {
    clearElements([
      state.layers,
      state.cast,
      state.effect,
      state.message,
      state.controls,
      state.systemFrontLayer,
      state.systemLayer,
      state.editLayer,
      state.webglCanvas,
    ]);
  }
  state.webglScreenRouting = glLive;
  if (glLive) {
    // The GL canvas is a child of stageContent and receives the screen
    // effect in its shader (frame-clock scene.effect -> composer), so a
    // container filter would apply the same bytes twice to GL pixels.
    // Route the DOM filter to the stage layers beside the canvas
    // (layers/cast/effect: DOM-owned sprites, cast, GAN/movie layers)
    // instead, and — only when affectAll covers the message window —
    // to the DOM overlays that have no GL equivalent.
    const targets = [state.layers, state.cast, state.effect].filter(
      (element): element is HTMLElement => !!element,
    );
    if (effectState.affectAll) {
      for (const element of [
        state.message,
        state.controls,
        state.systemFrontLayer,
        state.systemLayer,
        state.editLayer,
      ]) {
        if (element) targets.push(element);
      }
    }
    state.stopScreenEffect = targets.length
      ? render(targets)
      : render([(state.stageContent ?? state.sceneLayers) as HTMLElement]);
    return;
  }
  const target =
    (effectState.affectAll ? state.sceneLayers : state.stageContent) ?? state.sceneLayers;
  state.stopScreenEffect = render([target]);
}

export function siglusRenderScreenEffect(
  state: SiglusDisplayStageState,
  effectState: ScreenEffectState,
  apply: (filter: string, translate: string) => void,
): () => void {
  let stopLoop: (() => void) | undefined;
  let dynamic: SVGFilterElement | undefined;
  const stop = () => {
    stopLoop?.();
    stopLoop = undefined;
    dynamic?.remove();
  };
  const staticFilter = () => {
    const matrix = computeColorMatrix(effectState);
    return matrix
      ? siglusColorFilterUrl(state as unknown as SiglusDisplayMaskState, matrix, (filter) =>
          siglusAppendColorMatrix(filter, matrix),
        )
      : '';
  };
  const translation = (cur: ScreenEffectState) => {
    const x = Math.trunc(cur.x ?? 0),
      y = Math.trunc(cur.y ?? 0);
    return x || y ? `${x}px ${y}px` : '';
  };
  const applyStatic = () => apply(staticFilter(), translation(effectState));
  const events = effectState.events;
  if (!events || !events.size) {
    applyStatic();
    return stop;
  }
  const now = stageClockNow(state);
  const active: [number, ObjectIntEvent][] = [];
  for (const [prop, ev] of events) {
    // A zero-duration one-shot still holds its start value during the delay.
    if (ev.mode === 0 ? now < ev.endAt : ev.duration !== 0) active.push([prop, ev]);
  }
  if (!active.length) {
    applyStatic();
    return stop;
  }
  const propKeys: Readonly<Record<number, keyof ScreenEffectState>> = {
    0: 'x',
    1: 'y',
    2: 'z',
    3: 'mono',
    4: 'reverse',
    5: 'bright',
    6: 'dark',
    7: 'colorR',
    8: 'colorG',
    9: 'colorB',
    10: 'colorRate',
    11: 'addR',
    12: 'addG',
    13: 'addB',
  };
  const hasColorEvent = active.some(([prop]) => prop >= 3 && prop <= 13);
  let matrixEl: SVGFEColorMatrixElement | undefined;
  const identityMatrix = '1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0';
  if (hasColorEvent && typeof document !== 'undefined') {
    if (!state.colorFilterSvg) {
      const svg = document.createElementNS(svgNamespace, 'svg');
      svg.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
      svg.append(document.createElementNS(svgNamespace, 'defs'));
      state.stage.append(svg);
      state.colorFilterSvg = svg;
    }
    const filterId = `siglus-screen-fx-${(state.dynamicColorFilterId = (state.dynamicColorFilterId ?? 0) + 1)}`;
    const filterEl = document.createElementNS(svgNamespace, 'filter');
    filterEl.id = filterId;
    filterEl.setAttribute('color-interpolation-filters', 'sRGB');
    matrixEl = document.createElementNS(svgNamespace, 'feColorMatrix');
    matrixEl.setAttribute('type', 'matrix');
    filterEl.append(matrixEl);
    state.colorFilterSvg.firstElementChild!.append(filterEl);
    dynamic = filterEl;
  }
  const filter = dynamic ? `url(#${dynamic.id})` : staticFilter();
  const sample = (t: number): boolean => {
    let running = false;
    const cur: ScreenEffectState = {...effectState};
    for (const [prop, ev] of active) {
      const v = evalObjectIntEvent(ev, t);
      if (v !== undefined) {
        running = true;
        // Native temp bytes are the low byte of the int32 current
        // (0x61fd9c `movzx byte` in 0x61fcf0), so out-of-range animated
        // values wrap instead of clamping to [0, 255].
        const clamped = prop >= 3 && prop <= 13 ? Math.trunc(v) & 0xff : Math.trunc(v);
        const key = propKeys[prop];
        if (key) (cur as unknown as Record<string, number>)[key] = clamped;
      }
    }
    if (matrixEl) matrixEl.setAttribute('values', computeColorMatrix(cur) ?? identityMatrix);
    apply(filter, translation(cur));
    return running;
  };
  if (!sample(now)) {
    stop();
    applyStatic();
    return stop;
  }
  if (!siglusHasAnimationFrame(state as unknown as SiglusClockState)) return stop;
  stopLoop = siglusSubscribeFrame(
    state as unknown as SiglusClockState,
    (tick) => {
      if (state.signal?.aborted) {
        stop();
        return false;
      }
      if (!sample(tick.gameNow)) {
        stop();
        applyStatic();
        return false;
      }
      return true;
    },
    {pauseWithGame: true},
  );
  return stop;
}

// Short-name aliases matching the original SiglusDisplay method names,
// mirroring the alias block in display-input.ts (slice 19).
export const finishWipe = siglusFinishWipe;
export const replaceLayer = siglusReplaceLayer;
export const animateFanWipe = siglusAnimateFanWipe;
export const setBackground = siglusSetBackground;
export const backgroundLayer = siglusBackgroundLayer;
export const showCast = siglusShowCast;
export const weatherLayer = siglusWeatherLayer;
export const objectGanLayer = siglusObjectGanLayer;
export const ganAnimation = siglusGanAnimation;
export const stageGan = siglusStageGan;
export const loadMovie = siglusLoadMovie;
export const preloadMovie = siglusPreloadMovie;
export const clearPreloadedMovie = siglusClearPreloadedMovie;
export const openMovie = siglusOpenMovie;
export const stageMovieEffect = siglusStageMovieEffect;
export const stageRectangleEffect = siglusStageRectangleEffect;
export const fadeStageEffects = siglusFadeStageEffects;
export const retireStageEffects = siglusRetireStageEffects;
export const loadStageEffects = siglusLoadStageEffects;
export const saveRectangleEffects = siglusSaveRectangleEffects;
export const saveMovieEffects = siglusSaveMovieEffects;
export const saveGans = siglusSaveGans;
export const applyStageEffectChanges = siglusApplyStageEffectChanges;
export const removeStageEffect = siglusRemoveStageEffect;
export const clearStageEffects = siglusClearStageEffects;
export const placeStageRectangles = siglusPlaceStageRectangles;
export const copyStageLayer = siglusCopyStageLayer;
export const finishCastTransition = siglusFinishCastTransition;
export const presentStage = siglusPresentStage;
export const setScreenEffect = siglusSetScreenEffect;
export const renderScreenEffect = siglusRenderScreenEffect;
