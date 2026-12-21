/**
 * WebGL2 stage-presenter integration for SiglusDisplay, extracted from
 * display.ts following the display-*.ts leaf pattern: SiglusDisplay
 * keeps thin delegates/getters and passes
 * `this as unknown as SiglusDisplayWebGlState`, so plain-object
 * `.call()` receivers keep working. The DOM renderer stays the
 * fallback and keeps owning the text overlay, EditBox layer, message
 * window controls, system layers, movies, GAN layers and button hit
 * areas; when a WebGL2 context is available the compositor draws the
 * evaluated stage scene (background + plain sprite objects) into a
 * canvas behind those DOM layers, and the DOM sprite canvases the
 * GPU actually drew are hidden until the next present.
 *
 * This module is the presenter orchestrator: mode resolution,
 * presenter construction/init/disposal, the steady present, snapshot
 * rendering, surface liveness, and capture. Focused leaves own the
 * rest, and every symbol they own is re-exported here unchanged so
 * existing display-webgl.js / display.js imports keep working:
 * - display-webgl-zorder.ts: hybrid barrier classifier, sprite
 *   eligibility, graphic index/texture uploads, barrier-aware scene
 *   rendering, and the capture-limit prune.
 * - display-webgl-dom-skip.ts: shared presenter state, DOM-skip
 *   placeholder lifecycle, presenter clock, and the dirty-driven
 *   continuous-frame predicate/loop scheduling.
 * - display-webgl-quakes.ts (live quakes), display-webgl-wipes.ts
 *   (GPU wipe sessions), display-webgl-effects.ts (stage/screen
 *   effects), display-webgl-masks-gan.ts (mask/GAN assets).
 *
 * Mode selection (`compositorMode: 'auto' | 'webgl2' | 'dom'`):
 * - An explicit URL/global override wins over the option, for
 *   apples-to-apples benchmarking: `?siglusCompositor=dom|webgl2` in
 *   `location.search`, else the `siglusCompositor` /
 *   `__SIGLUS_COMPOSITOR__` globals.
 * - `'dom'` never probes GL; `'webgl2'` probes and falls back to DOM
 *   with a recorded reason when the probe fails; `'auto'` (the
 *   default) probes and selects WebGL2 only on success — in
 *   Node/JSDOM and other no-GL hosts it resolves to `'dom'`
 *   transparently.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - Blend setter 0x70e010 reads the record blend dword at +0x98
 *   (`mov eax, dword ptr [eax+0x98]` at 0x70e016) and programs the
 *   D3D9 states the compositor's shader descriptors mirror.
 * - Ranged stage-effect gate 0x61fe60..0x61fea0 (`cmp dword ptr
 *   [edi+0x308], eax` at 0x61fe6e, signed `jl` at 0x61fe74) reaches
 *   the compose leaf 0x637ef0 at 0x61fead; frame-clock snapshots
 *   carry those folds into `SiglusWebGl2Compositor.renderScene`.
 * - Capture writer 0x66ce20 writes a top-down 32-bit BMP, matching
 *   the compositor's `snapshotPixels` row flip used by
 *   `captureCanvas` here.
 */
import type {DrawObject, Graphic} from './object-events.js';
import {SiglusWebGl2Compositor} from './webgl/composer.js';
import {SiglusTextureCache} from './webgl/texture-cache.js';
import type {SiglusRenderScene} from './webgl/types.js';
import {
  siglusMarkWebGlQuakesDirty,
  siglusResolveWebGlLiveQuakes,
  siglusWebGlLiveQuakeUniforms,
} from './display-webgl-quakes.js';
import type {SiglusWebGl2WipePresenter} from './webgl/wipes.js';
import {
  driveSiglusWebGlWipeFrame,
  settleSiglusWebGlWipe,
  siglusEnsureWipePresenter,
  siglusFinishWebGlWipe,
  siglusStartWebGlWipe,
  siglusWebGlWipeActive,
  siglusWebGlWipeSourceForStageSpec,
} from './display-webgl-wipes.js';
import {
  siglusMarkWebGlStageEffectsDirty,
  siglusResolveWebGlLiveStageEffects,
} from './display-webgl-effects.js';
import {siglusMarkWebGlMasksDirty} from './display-webgl-masks-gan.js';
import {
  renderWebGlSceneInternal,
  partitionSiglusHybridZOrder,
  siglusIsWebGlOwnedSprite,
  siglusPruneObjectsForCaptureLimit,
} from './display-webgl-zorder.js';
import {
  nowOf,
  siglusStopWebGlFrameLoop,
  startWebGlFrameLoop,
  syncWebGlDomVisibility,
  siglusSceneNeedsContinuousFrames,
  siglusSceneContinuousFrameReasons,
  siglusWebGlDomSkipLive,
  siglusRestoreSkippedWebGlDom,
  siglusWebGlAdjustedNow,
  siglusSetWebGlScenePaused,
  type SiglusDisplayWebGlState,
} from './display-webgl-dom-skip.js';

export {
  siglusMarkWebGlQuakesDirty,
  siglusQuakesNeedContinuousFrames,
  siglusResolveWebGlLiveQuakes,
  siglusWebGlLiveQuakeUniforms,
} from './display-webgl-quakes.js';
export type {SiglusWebGlLiveQuakes} from './display-webgl-quakes.js';
export {
  settleSiglusWebGlWipe,
  siglusEnsureWipePresenter,
  siglusFinishWebGlWipe,
  siglusStartWebGlWipe,
  siglusWebGlWipeActive,
  siglusWebGlWipeSourceForStageSpec,
  siglusWipeNeedsContinuousFrames,
} from './display-webgl-wipes.js';
export type {
  SiglusLiveWebGlWipe,
  SiglusWebGlWipeRequest,
  SiglusWebGlWipeSettleReason,
} from './display-webgl-wipes.js';
export {
  siglusMarkWebGlStageEffectsDirty,
  siglusResolveWebGlLiveStageEffects,
} from './display-webgl-effects.js';
export type {SiglusWebGlLiveStageEffects} from './display-webgl-effects.js';
export {
  siglusMarkWebGlMasksDirty,
  siglusWebGlLiveMaskSources,
  siglusWebGlMaskGraphicFor,
} from './display-webgl-masks-gan.js';
export type {
  SiglusWebGlLiveAssetState,
  SiglusWebGlSpriteAssets,
} from './display-webgl-masks-gan.js';
export {
  siglusMovieFrameAvailableFor,
  siglusUploadWebGlMovieFrame,
  siglusWebGlMovieMarkerToken,
  siglusWebGlTextGraphic,
  siglusWebGlTextMarkerToken,
  siglusTextGraphicAvailableFor,
  siglusButtonSpriteAvailableFor,
  siglusResolveButtonVisualState,
  siglusApplyButtonVisualStateToObject,
} from './display-webgl-stage-assets.js';
export type {
  SiglusGpuMovieFrame,
  SiglusGpuMovieLike,
  SiglusWebGlStageAssetState,
  SiglusResolvedButtonVisual,
} from './display-webgl-stage-assets.js';
export {
  SIGLUS_WEBGL_BACKGROUND_NAME,
  siglusIsWebGlOwnedSprite,
  siglusWebGlLiveSpriteAssets as siglusWebGlLiveAssetsFor,
  siglusWebGlLiveSpriteAssets,
  siglusPatternFramesAvailableFor,
  siglusNumberGlyphLayout,
  siglusNumberGlyphsAvailableFor,
  siglusWebGlNumberGlyphLayout,
  siglusWeatherCutsAvailableFor,
  siglusWebGlWeatherCutGraphic,
  siglusWebGlRectMarkerToken,
  siglusObjectIsTransformedParent,
  siglusStageObjectHasVisualContent,
  siglusIsGlOwnedForHybridBarrier,
  partitionSiglusHybridZOrder,
  renderWebGlSceneInternal,
} from './display-webgl-zorder.js';
export type {
  SiglusHybridZOrderEntry,
  SiglusHybridZOrderPartition,
  SiglusWebGlPatternSpriteAssets,
  SiglusWebGlSceneRenderResult,
  SiglusNumberGlyphLayout,
  SiglusNumberGlyphPlacement,
} from './display-webgl-zorder.js';
export {siglusComposerRectGeometry} from './webgl/composer.js';
export type {SiglusComposerRectGeometry} from './webgl/composer.js';
export {
  siglusWebGlDomSkipLive,
  siglusIntEventNeedsContinuousFrames,
  siglusWaapiEventNeedsContinuousFrames,
  siglusObjectNeedsContinuousFrames,
  siglusObjectContinuousFrameReasons,
  siglusSceneContinuousFrameReasons,
  siglusRenderSceneNeedsContinuousFrames,
  siglusSceneNeedsContinuousFrames,
  siglusWebGlAdjustedNow,
  siglusSetWebGlScenePaused,
  siglusStopWebGlFrameLoop,
  startWebGlFrameLoop,
  siglusRegisterWebGlSkippedGraphic,
  siglusHasWebGlSkippedGraphic,
  siglusRestoreSkippedWebGlDom,
  syncWebGlDomVisibility,
  siglusWebGlCompositorStats,
} from './display-webgl-dom-skip.js';
export type {
  SiglusWebGlSkipGateState,
  SiglusDisplayWebGlState,
  SiglusContinuousFrameContext,
  SiglusDisplayCompositorStats,
  SiglusWaapiClockEvent,
  SiglusContinuousFrameScene,
  SiglusContinuousFrameReason,
} from './display-webgl-dom-skip.js';

export type SiglusCompositorMode = 'auto' | 'webgl2' | 'dom';
export type SiglusResolvedCompositorMode = 'webgl2' | 'dom';

export interface SiglusDisplayCompositorOptions {
  /** Requested mode; default `'auto'`. URL/global override wins. */
  readonly compositorMode?: SiglusCompositorMode;
  /** Caller-supplied canvas (tools/tests); created internally otherwise. */
  readonly canvas?: HTMLCanvasElement;
  /** Context factory seam; defaults to `canvas.getContext('webgl2', …)`. */
  readonly glFactory?: (canvas: HTMLCanvasElement) => WebGL2RenderingContext | null | undefined;
  readonly maxQuadsPerBatch?: number;
  readonly fboPoolSize?: number;
  readonly textureCacheMaxBytes?: number;
  readonly textureCacheMaxEntries?: number;
  /** Clock seam for deterministic present timestamps (tests). */
  readonly now?: () => number;
  readonly requestAnimationFrame?: (callback: (time: number) => void) => number;
  readonly cancelAnimationFrame?: (handle: number) => void;
}

export interface SiglusCompositorEnv {
  /** `location.search` string or URLSearchParams-like source. */
  readonly search?: string | URLSearchParams | null;
  /** Global override value (`siglusCompositor` / `__SIGLUS_COMPOSITOR__`). */
  readonly override?: unknown;
}

export interface SiglusCompositorResolution {
  /** Effective requested mode after the URL/global override. */
  readonly compositorMode: SiglusCompositorMode;
  readonly override?: 'webgl2' | 'dom';
}

/** Live GPU presenter owned by a display (or a bare test state). */
export interface SiglusWebGlPresenter {
  readonly canvas: HTMLCanvasElement;
  readonly gl: WebGL2RenderingContext;
  readonly compositor: SiglusWebGl2Compositor;
  readonly textureCache: SiglusTextureCache;
  /**
   * Live wipe presenter (webgl/wipes.ts), created lazily on the first
   * GPU wipe so steady-state presents never pay its shader setup;
   * disposed with the presenter and context-loss-safe (it registers
   * its own canvas listeners once created).
   */
  wipePresenter?: SiglusWebGl2WipePresenter;
  dispose(): void;
}

/** Parse one override value; anything unrecognised means "no override". */
export function siglusCompositorOverrideFromValue(value: unknown): 'webgl2' | 'dom' | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'webgl2' || normalized === 'dom') return normalized;
  return undefined;
}

function overrideFromSearch(search: SiglusCompositorEnv['search']): 'webgl2' | 'dom' | undefined {
  if (search === undefined || search === null) return undefined;
  try {
    const params =
      typeof search === 'string'
        ? new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
        : search;
    return siglusCompositorOverrideFromValue(params.get('siglusCompositor'));
  } catch {
    return undefined;
  }
}

/**
 * Read the URL/global override. URL (`?siglusCompositor=…`) wins over
 * the globals. Reads no browser API beyond `globalThis`, so it is
 * safe (and simply finds nothing) in Node/JSDOM.
 */
export function siglusCompositorOverride(env?: SiglusCompositorEnv): 'webgl2' | 'dom' | undefined {
  if (env) return overrideFromSearch(env.search) ?? siglusCompositorOverrideFromValue(env.override);
  const scope = globalThis as {
    location?: {search?: string};
    siglusCompositor?: unknown;
    __SIGLUS_COMPOSITOR__?: unknown;
  };
  let search: string | undefined;
  try {
    search = scope.location?.search;
  } catch {
    search = undefined;
  }
  return (
    overrideFromSearch(search) ??
    siglusCompositorOverrideFromValue(scope.siglusCompositor) ??
    siglusCompositorOverrideFromValue(scope.__SIGLUS_COMPOSITOR__)
  );
}

/**
 * Effective requested mode: override ?? option ?? `'auto'`. An
 * invalid programmatic mode is a TypeError; junk overrides are
 * ignored (benchmark URLs must never crash the player).
 */
export function resolveSiglusCompositorMode(
  requested?: SiglusCompositorMode,
  env?: SiglusCompositorEnv,
): SiglusCompositorResolution {
  if (
    requested !== undefined &&
    requested !== 'auto' &&
    requested !== 'webgl2' &&
    requested !== 'dom'
  ) {
    throw new TypeError(
      `Siglus compositorMode must be 'auto', 'webgl2' or 'dom', got ${String(requested)}`,
    );
  }
  const override = siglusCompositorOverride(env);
  return {compositorMode: override ?? requested ?? 'auto', ...(override ? {override} : {})};
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Try to build a presenter on `canvas`. Never throws: any probe or
 * construction failure returns null so the caller falls back to DOM.
 * `preserveDrawingBuffer` is required so captures read the last
 * presented frame after compositing.
 */
export function createSiglusWebGlPresenter(
  canvas: HTMLCanvasElement,
  options: SiglusDisplayCompositorOptions = {},
): SiglusWebGlPresenter | null {
  if (!canvas || typeof canvas.getContext !== 'function') {
    if (!options.glFactory) return null;
  }
  let gl: WebGL2RenderingContext | null | undefined;
  try {
    gl = options.glFactory
      ? options.glFactory(canvas)
      : (canvas.getContext('webgl2', {
          alpha: true,
          antialias: true,
          depth: false,
          stencil: false,
          preserveDrawingBuffer: true,
          powerPreference: 'high-performance',
        }) as WebGL2RenderingContext | null);
  } catch {
    return null;
  }
  if (!gl) return null;
  const contextTarget =
    typeof (canvas as {addEventListener?: unknown}).addEventListener === 'function'
      ? (canvas as unknown as {
          addEventListener(type: string, listener: (event: Event) => void): void;
          removeEventListener(type: string, listener: (event: Event) => void): void;
        })
      : undefined;
  let textureCache: SiglusTextureCache | undefined;
  try {
    textureCache = new SiglusTextureCache(gl, {
      ...(contextTarget ? {contextTarget} : {}),
      ...(options.textureCacheMaxBytes !== undefined
        ? {maxBytes: options.textureCacheMaxBytes}
        : {}),
      ...(options.textureCacheMaxEntries !== undefined
        ? {maxEntries: options.textureCacheMaxEntries}
        : {}),
    });
    const compositor = new SiglusWebGl2Compositor(gl, {
      ...(contextTarget ? {contextTarget} : {}),
      textureCache,
      ...(options.maxQuadsPerBatch !== undefined
        ? {maxQuadsPerBatch: options.maxQuadsPerBatch}
        : {}),
      ...(options.fboPoolSize !== undefined ? {fboPoolSize: options.fboPoolSize} : {}),
    });
    const presenter: SiglusWebGlPresenter = {
      canvas,
      gl,
      compositor,
      textureCache,
      dispose(): void {
        try {
          presenter.wipePresenter?.dispose();
        } catch {
          // Wipe disposal is best-effort; compositor teardown continues.
        }
        compositor.dispose();
        textureCache?.dispose();
      },
    };
    return presenter;
  } catch {
    try {
      textureCache?.dispose();
    } catch {
      // Partial construction already failed; dropping records is enough.
    }
    return null;
  }
}

/**
 * Resolve the mode for `state` and, when WebGL2 is requested,
 * create/size/insert the presenter canvas as the first child of
 * `stageContent` (behind layers/cast/effect and every DOM overlay).
 * Returns the resolved mode; never throws.
 */
export function siglusInitWebGlCompositor(
  state: SiglusDisplayWebGlState,
  options: SiglusDisplayCompositorOptions = {},
): SiglusResolvedCompositorMode {
  let resolution: SiglusCompositorResolution;
  try {
    resolution = resolveSiglusCompositorMode(options.compositorMode);
  } catch (error) {
    state.compositorModeValue = 'auto';
    state.resolvedCompositorModeValue = 'dom';
    state.compositorFallbackReason = errorMessage(error);
    return 'dom';
  }
  state.compositorModeValue = resolution.compositorMode;
  state.webglNow = options.now;
  state.webglRequestAnimationFrame = options.requestAnimationFrame;
  state.webglCancelAnimationFrame = options.cancelAnimationFrame;
  state.webglDirtyEpoch ??= 0;
  state.webglContinuousFrames ??= 0;
  state.webglIdleFramesSkipped ??= 0;
  if (resolution.compositorMode === 'dom') {
    state.resolvedCompositorModeValue = 'dom';
    state.compositorFallbackReason = resolution.override
      ? 'dom selected by siglusCompositor override'
      : 'dom compositor requested';
    return 'dom';
  }
  let canvas = options.canvas;
  if (!canvas) {
    try {
      canvas = document.createElement('canvas');
    } catch (error) {
      state.resolvedCompositorModeValue = 'dom';
      state.compositorFallbackReason = `webgl2 canvas unavailable: ${errorMessage(error)}`;
      return 'dom';
    }
  }
  canvas.width = state.width;
  canvas.height = state.height;
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
  canvas.dataset.siglusWebglCompositor = '';
  const presenter = createSiglusWebGlPresenter(canvas, options);
  if (!presenter) {
    state.resolvedCompositorModeValue = 'dom';
    state.compositorFallbackReason =
      resolution.compositorMode === 'webgl2'
        ? 'webgl2 requested but no WebGL2 context is available; falling back to dom'
        : 'no WebGL2 context available; falling back to dom';
    return 'dom';
  }
  state.webglCanvas = canvas;
  state.webglPresenter = presenter;
  state.resolvedCompositorModeValue = 'webgl2';
  state.compositorFallbackReason = undefined;
  try {
    state.stageContent?.insertBefore?.(canvas, state.stageContent.firstChild ?? null);
    if (canvas.parentElement !== state.stageContent) state.stageContent?.append?.(canvas);
  } catch {
    // The constructor appends the remaining layers after this canvas;
    // a host without insertBefore still receives it via append above.
  }
  // Context-loss safety net: DOM paints skipped for GL are restored
  // (painted into their lightweight placeholders) the moment the GL
  // context is lost, instead of waiting for a present to fail against
  // the dead context. The texture cache/compositor register their own
  // restore listeners on the same canvas; a later successful present
  // (mutation or explicit) clears the failed flag and resumes DOM
  // skipping for newly built pages.
  const onContextLost = (): void => {
    if (state.webglDisposed) return;
    // A live GPU wipe can never finish against a lost context: settle
    // it (resolving its promise) without GL calls; the wipe
    // presenter's own context listener drops its GPU records.
    settleSiglusWebGlWipe(state, 'lost', false);
    state.webglPresented = false;
    state.webglFailed = true;
    state.webglPresentFailures = (state.webglPresentFailures ?? 0) + 1;
    state.compositorFallbackReason = 'webgl2 context lost; falling back to dom';
    siglusStopWebGlFrameLoop(state);
    syncWebGlDomVisibility(state, new Set());
  };
  state.webglContextLostHandler = onContextLost;
  try {
    canvas.addEventListener?.('webglcontextlost', onContextLost as EventListener);
  } catch {
    // A canvas without listener support still recovers via the
    // present-failure path in siglusPresentWebGlScene.
  }
  // Restore recovery: the texture cache/compositor/wipe presenters
  // rebuild their GPU records lazily, and re-presenting the remembered
  // scene resumes a quake/animation loop that context loss stopped
  // instead of leaving the stage on the DOM fallback until the next
  // script mutation. The presenter's own restored listeners are
  // registered before this handler, so GL resources are live again.
  const onContextRestored = (): void => {
    if (state.webglDisposed || !state.webglPresenter) return;
    const objects = state.webglObjects;
    if (!objects && !state.webglBackground) return;
    try {
      siglusPresentWebGlScene(state, objects ?? [], {
        ...(state.webglBackground ? {background: state.webglBackground} : {}),
      });
    } catch {
      // Recovery is best-effort; present records its own failure state.
    }
  };
  state.webglContextRestoredHandler = onContextRestored;
  try {
    canvas.addEventListener?.('webglcontextrestored', onContextRestored as EventListener);
  } catch {
    // A canvas without listener support still recovers on the next
    // explicit present after the context returns.
  }
  return 'webgl2';
}

/** Dispose the presenter and loop; marked DOM sprites become visible again. */
export function siglusDisposeWebGlCompositor(state: SiglusDisplayWebGlState): void {
  if (state.webglDisposed) return;
  state.webglDisposed = true;
  if (state.webglContextLostHandler) {
    try {
      state.webglCanvas?.removeEventListener?.(
        'webglcontextlost',
        state.webglContextLostHandler as EventListener,
      );
    } catch {
      // Listener removal is best-effort; the disposed flag above
      // already neutralizes a handler that could not be removed.
    }
    state.webglContextLostHandler = null;
  }
  if (state.webglContextRestoredHandler) {
    try {
      state.webglCanvas?.removeEventListener?.(
        'webglcontextrestored',
        state.webglContextRestoredHandler as EventListener,
      );
    } catch {
      // Listener removal is best-effort; the disposed flag above
      // already neutralizes a handler that could not be removed.
    }
    state.webglContextRestoredHandler = null;
  }
  siglusStopWebGlFrameLoop(state);
  // Resolve any in-flight GPU wipe promise instead of leaving the
  // awaiting show()/setBackground() suspended on a dead presenter.
  settleSiglusWebGlWipe(state, 'disposed', false);
  state.webglPresented = false;
  state.webglHybridBarrier = undefined;
  state.webglHybridFallbackCount = 0;
  state.webglScreenEffect = undefined;
  state.webglRangedEffects = undefined;
  syncWebGlDomVisibility(state, new Set());
  try {
    state.webglPresenter?.dispose();
  } catch {
    // Disposal is best-effort; DOM teardown continues regardless.
  }
  state.webglPresenter = null;
}

export interface SiglusPresentWebGlOptions {
  readonly now?: number;
  readonly background?: {name: string; graphic: Graphic};
}

/**
 * Evaluate `objects` with the frame clock at one timestamp and draw
 * the scene (plus any background) through the WebGL2 compositor.
 * Returns false — with DOM canvases restored — when no presenter is
 * live or the GL pass fails, so callers can simply keep the DOM page.
 * While a live GPU wipe session is active, the present instead
 * re-captures the incoming (front) page and composites one wipe
 * frame, so `refreshObjects` and the rAF loop drive the incoming
 * page live instead of interrupting the transition.
 */
export function siglusPresentWebGlScene(
  state: SiglusDisplayWebGlState,
  objects: Iterable<DrawObject>,
  options: SiglusPresentWebGlOptions = {},
): boolean {
  const presenter = state.webglPresenter;
  if (!presenter || state.webglDisposed) return false;
  const list = [...objects];
  const background = options.background ?? state.webglBackground;
  const session = state.webglWipe;
  if (session) {
    if (state.wipe !== undefined) {
      // A DOM wipe animation (or an injected legacy `display.wipe`
      // stub) owns the transition again: drop the GPU session
      // without a final present and fall through to the DOM-hiding
      // steady present below.
      settleSiglusWebGlWipe(state, 'aborted', false);
    } else {
      try {
        const now = options.now ?? nowOf(state);
        return driveSiglusWebGlWipeFrame(
          state,
          presenter,
          session,
          list,
          options.background,
          now,
          true,
        );
      } catch (error) {
        state.webglPresented = false;
        state.webglFailed = true;
        state.webglPresentFailures = (state.webglPresentFailures ?? 0) + 1;
        state.compositorFallbackReason = `webgl2 present failed: ${errorMessage(error)}`;
        state.webglObjects = list;
        if (background) state.webglBackground = background;
        settleSiglusWebGlWipe(state, 'lost', false);
        siglusStopWebGlFrameLoop(state);
        syncWebGlDomVisibility(state, new Set());
        if (state.webglDomFallbackRebuild) {
          try {
            void Promise.resolve(state.webglDomFallbackRebuild()).catch(() => {});
          } catch {
            // The synchronous placeholder restore above already rebuilt
            // the visible DOM; a failing host hook must not lose it.
          }
        }
        return false;
      }
    }
  }
  try {
    const now = options.now ?? nowOf(state);
    const rendered = renderWebGlSceneInternal(state, presenter, list, background, now, null);
    const {scene, drawn, liveQuakes, liveEffects, liveMasks, gpuQuakeSpecs} = rendered;
    state.webglPresented = true;
    state.webglObjects = list;
    if (background) state.webglBackground = background;
    state.webglPresentCount = (state.webglPresentCount ?? 0) + 1;
    state.webglLastNow = now;
    state.webglDirtyEpoch = (state.webglDirtyEpoch ?? 0) + 1;
    state.webglFailed = false;
    state.compositorFallbackReason = undefined;
    syncWebGlDomVisibility(state, drawn, liveQuakes);
    // Dirty-driven loop: keep ticking only while a live channel can
    // still change the evaluated frame. The present above already drew
    // the settled end frame when every animation has finished, so a
    // settled scene stops here (cancelling any tick a superseded
    // animated scene left pending) until the next mutation present.
    const continuousReasons = siglusSceneContinuousFrameReasons(list, scene, now, {
      wipe: state.wipe,
      // GPU-backed quakes tick on their spec lifetimes (finite
      // totals expire at now, settled presents stop); unsupported
      // entries keep the legacy map-membership rule.
      quakes: liveQuakes.hasUnsupportedQuake
        ? state.quakes
        : gpuQuakeSpecs.length
          ? gpuQuakeSpecs
          : undefined,
      stageEffects: liveEffects.slots ?? state.stageEffects,
      effectEvents: liveEffects.events,
      masks: liveMasks,
      ganSequences: state.ganSequences,
      width: state.width,
      height: state.height,
      excallAllocated: state.excallAllocated,
    });
    if (continuousReasons.length > 0) {
      state.webglContinuousFrames = (state.webglContinuousFrames ?? 0) + 1;
      const counts = {...(state.webglContinuousReasons ?? {})};
      for (const reason of continuousReasons) counts[reason] = (counts[reason] ?? 0) + 1;
      state.webglContinuousReasons = counts;
      startWebGlFrameLoop(state);
    } else {
      state.webglIdleFramesSkipped = (state.webglIdleFramesSkipped ?? 0) + 1;
      siglusStopWebGlFrameLoop(state);
    }
    return true;
  } catch (error) {
    state.webglPresented = false;
    state.webglFailed = true;
    state.webglPresentFailures = (state.webglPresentFailures ?? 0) + 1;
    state.compositorFallbackReason = `webgl2 present failed: ${errorMessage(error)}`;
    // Remember the attempted scene so a host rebuild hook (and any
    // later recovery) works from the latest objects/background, then
    // stop the loop: retrying against a lost context would only fail
    // repeatedly while the DOM page below is already visible again.
    state.webglObjects = list;
    if (background) state.webglBackground = background;
    siglusStopWebGlFrameLoop(state);
    // Clean fallback: the sync restores (paints) every skipped DOM
    // sprite/background placeholder and shows the DOM surface, so no
    // visual is lost when GL dies after the DOM paint was skipped.
    syncWebGlDomVisibility(state, new Set());
    if (state.webglDomFallbackRebuild) {
      try {
        void Promise.resolve(state.webglDomFallbackRebuild()).catch(() => {});
      } catch {
        // The synchronous placeholder restore above already rebuilt
        // the visible DOM; a failing host hook must not lose it.
      }
    }
    return false;
  }
}

/**
 * Render a pre-evaluated snapshot through the presenter (tools and
 * tests that already hold a `SiglusRenderScene`). Quads resolve
 * through the caller-supplied resolvers verbatim.
 */
export function siglusRenderWebGlScene(
  state: SiglusDisplayWebGlState,
  scene: SiglusRenderScene,
  resolvers: Parameters<SiglusWebGl2Compositor['renderScene']>[1],
): boolean {
  const presenter = state.webglPresenter;
  if (!presenter || state.webglDisposed) return false;
  try {
    presenter.compositor.renderScene(scene, resolvers, {
      width: state.width,
      height: state.height,
    });
    state.webglPresented = true;
    state.webglFailed = false;
    state.webglPresentCount = (state.webglPresentCount ?? 0) + 1;
    state.webglDirtyEpoch = (state.webglDirtyEpoch ?? 0) + 1;
    state.webglLastNow = scene.now;
    return true;
  } catch (error) {
    state.webglPresented = false;
    state.webglFailed = true;
    state.webglPresentFailures = (state.webglPresentFailures ?? 0) + 1;
    state.compositorFallbackReason = `webgl2 present failed: ${errorMessage(error)}`;
    siglusStopWebGlFrameLoop(state);
    syncWebGlDomVisibility(state, new Set());
    return false;
  }
}

/**
 * True while the GL canvas is the visible stage surface: a frame
 * was presented, the presenter is live and not in its failed
 * fallback, no DOM wipe owns the transition, and no quake entry
 * without GPU parameters is shaking the DOM layers instead (the
 * visibility sync hides the canvas in exactly those states and
 * restores the DOM sprite paints, so a capture must then read the
 * DOM page, never the stale GL framebuffer).
 */
export function siglusWebGlSurfaceLive(state: SiglusDisplayWebGlState): boolean {
  if (!state.webglPresenter || !state.webglPresented || state.webglDisposed) return false;
  if (state.webglFailed) return false;
  if (state.wipe !== undefined) return false;
  try {
    return !siglusResolveWebGlLiveQuakes(state, nowOf(state)).hasUnsupportedQuake;
  } catch {
    return false;
  }
}

/**
 * Top-down snapshot canvas of the presented GL frame, or undefined
 * when DOM capture should be used instead (no live GL surface —
 * see {@link siglusWebGlSurfaceLive}). Never throws.
 *
 * With `limit` `[order, layer]`, only stage objects at or below the
 * limit are rendered for the snapshot: the filtered scene draws to
 * the canvas, is captured (capture writer 0x66ce20 order), and the
 * full live scene is immediately re-rendered so the visible stage
 * never changes. The filter prunes recursively — a child above the
 * limit is excluded (with its subtree) even under a below-limit
 * parent, exactly like the DOM capture include in `captureStage`
 * (per-element `siglusDrawOrder` test, subtree pruned at the first
 * excluded element) — without mutating the live objects. When every
 * presented object (children included) is within the limit (or a GPU
 * wipe composite is on screen, where the wipe frame itself is the
 * capture), the plain framebuffer snapshot is used.
 */
export function siglusCaptureWebGlCanvas(
  state: SiglusDisplayWebGlState,
  canvas?: HTMLCanvasElement,
  limit?: readonly [number, number],
): HTMLCanvasElement | undefined {
  if (!siglusWebGlSurfaceLive(state)) return undefined;
  const presenter = state.webglPresenter;
  if (!presenter) return undefined;
  try {
    const target = canvas ?? document.createElement('canvas');
    const objects = state.webglObjects;
    if (limit && !state.webglWipe && objects?.length) {
      const filtered = siglusPruneObjectsForCaptureLimit(objects, limit);
      if (filtered) {
        const now = nowOf(state);
        try {
          renderWebGlSceneInternal(state, presenter, filtered, state.webglBackground, now, null);
          presenter.compositor.captureCanvas(target);
        } finally {
          try {
            renderWebGlSceneInternal(state, presenter, objects, state.webglBackground, now, null);
          } catch (error) {
            state.webglPresented = false;
            state.webglFailed = true;
            state.webglPresentFailures = (state.webglPresentFailures ?? 0) + 1;
            state.compositorFallbackReason = `webgl2 present failed: ${errorMessage(error)}`;
            syncWebGlDomVisibility(state, new Set());
          }
        }
        return target;
      }
    }
    presenter.compositor.captureCanvas(target);
    return target;
  } catch {
    return undefined;
  }
}

// Short-name aliases matching the display-*.ts leaf convention.
export const sceneNeedsContinuousFrames = siglusSceneNeedsContinuousFrames;
export const presentWebGlScene = siglusPresentWebGlScene;
export const renderWebGlScene = siglusRenderWebGlScene;
export const captureWebGlCanvas = siglusCaptureWebGlCanvas;
export const webGlSurfaceLive = siglusWebGlSurfaceLive;
export const hybridZOrderPartition = partitionSiglusHybridZOrder;
export const initWebGlCompositor = siglusInitWebGlCompositor;
export const disposeWebGlCompositor = siglusDisposeWebGlCompositor;
export const isWebGlOwnedSprite = siglusIsWebGlOwnedSprite;
export const webGlDomSkipLive = siglusWebGlDomSkipLive;
export const restoreSkippedWebGlDom = siglusRestoreSkippedWebGlDom;
export const markWebGlStageEffectsDirty = siglusMarkWebGlStageEffectsDirty;
export const markWebGlMasksDirty = siglusMarkWebGlMasksDirty;
export const markWebGlQuakesDirty = siglusMarkWebGlQuakesDirty;
export const resolveWebGlLiveStageEffects = siglusResolveWebGlLiveStageEffects;
export const resolveWebGlLiveQuakes = siglusResolveWebGlLiveQuakes;
export const webGlLiveQuakeUniforms = siglusWebGlLiveQuakeUniforms;
export const setWebGlScenePaused = siglusSetWebGlScenePaused;
export const webGlAdjustedNow = siglusWebGlAdjustedNow;
export const startWebGlWipe = siglusStartWebGlWipe;
export const finishWebGlWipe = siglusFinishWebGlWipe;
export const webGlWipeActive = siglusWebGlWipeActive;
export const webGlWipeSourceForStageSpec = siglusWebGlWipeSourceForStageSpec;
export const ensureWipePresenter = siglusEnsureWipePresenter;
