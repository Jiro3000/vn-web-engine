import type {RangedEffect, SiglusStageEffectSlot} from './screen-effects.js';
import {type ByteSource} from '../../core/source.js';
import {BrowserWindowDisplayHost} from '../../platform/browser-window-display.js';
import {WorkerPool} from '../../platform/worker-pool.js';
import {
  domTextClasses,
  domTextFamily,
  getDomTextStyle,
  subscribeDomTextStyle,
} from '../../text/dom-text-style.js';
import {G00Image} from '../../formats/siglus/g00.js';
import type {GanFrame} from '../../formats/siglus/gan.js';
import {readSiglusToneCurves, type SiglusToneCurve} from '../../formats/siglus/tonecurve.js';
import {SiglusOmvPlayback} from '../../video/siglus-omv-playback.js';
import {captureLayers} from './capture.js';
import {
  consumeSiglusKeyHold,
  consumeSiglusMouseHold,
  createSiglusMouseKeyState,
  readSiglusMouseButtonState,
  readSiglusVirtualKeyState,
  type SiglusDownUpPhase,
  type SiglusKeyBankState,
  type SiglusMouseKeyState,
  type SiglusFlickMeasurement,
} from './input-state.js';
import type {SiglusHoldEntry} from './joypad.js';
import type {G00WorkerRequest, G00WorkerResponse} from './g00-worker.js';
import {siglusFontShadow, type SiglusFontChoice} from './configuration.js';
import {
  compositeReverseSubtract,
  evalObjectIntEvent,
  orderedObjects,
  serializeDrawObject,
  type BackgroundPan,
  type DrawObject,
  type Graphic,
  type ObjectIntEvent,
  type ScreenEffectState,
  type SerializedDrawObject,
  type SiglusBackground,
  type SiglusCaptureOptions,
  type SiglusCastPlacement,
  type SiglusFrameAction,
  type SiglusGanCheckpoint,
  type SiglusMovieEffectCheckpoint,
  type SiglusRectangleEffectCheckpoint,
} from './object-events.js';
import {
  isCompositeGraphic,
  layoutSiglusCompositeLayers,
  mergeSiglusSystemFontChoices,
  parseSiglusCompositeSpec,
  selectionOpenAnimation,
  splitSiglusEmojiTokens,
  type SiglusCompositeLayerSpec,
  type SiglusEmojiSegment,
  type SiglusHistoryEntry,
  type SiglusMessageSnapshot,
  type SiglusTextFragment,
} from './text-layout.js';
export {
  compositeReverseSubtract,
  evalObjectIntEvent,
  layoutSiglusCompositeLayers,
  mergeSiglusSystemFontChoices,
  orderedObjects,
  parseSiglusCompositeSpec,
  selectionOpenAnimation,
  serializeDrawObject,
  splitSiglusEmojiTokens,
  type BackgroundPan,
  type DrawObject,
  type Graphic,
  type ObjectIntEvent,
  type ScreenEffectState,
  type SerializedDrawObject,
  type SiglusBackground,
  type SiglusCaptureOptions,
  type SiglusCastPlacement,
  type SiglusCompositeLayerSpec,
  type SiglusEmojiSegment,
  type SiglusFrameAction,
  type SiglusGanCheckpoint,
  type SiglusHistoryEntry,
  type SiglusMovieEffectCheckpoint,
  type SiglusRectangleEffectCheckpoint,
};
import {
  computeAlignedNameLeft,
  computeSpriteOffset,
  listConfiguredWakuIndices,
  parseDefaultMwndNo,
  parseEmojiTable,
  parseIconConfig,
  parseLayerOrders,
  parseMwndLayout,
  parseSpaceHideObjectIds,
  parseWakuConfig,
  type ButtonActionSet,
  type EmojiSpec,
  type IconConfig,
  type MwndAnimation,
  type MwndLayout,
  type NameAlign,
  type SiglusLayerOrders,
  type WakuConfig,
} from './mwnd.js';
import type {SelbtnCall, SelbtnTemplate} from './selbtn.js';
import {eventEasing} from './timing.js';
import {g00MaskValues, type CustomMaskWipe, type FanWipe} from './wipe.js';
import {
  siglusAnimateQuake,
  siglusDizzy,
  siglusEndEffect,
  siglusEndLayerEffects,
  siglusEndShake,
  siglusIsQuakeActive,
  siglusQuakeCheck,
  siglusQuakeDecayFactor,
  siglusQuakeEaseIn,
  siglusQuakeEaseOut,
  siglusQuakeRemainingMs,
  siglusClearExcallQuakes,
  siglusClearQuakes,
  siglusRestoreQuakes,
  siglusSaveQuakes,
  siglusShake,
  siglusStartQuake,
  siglusStartShakeSteps,
  siglusStartZoomQuake,
  siglusVecQuakeDisplacement,
  siglusZoomQuakePermille,
  type SiglusAnimateQuakeOptions,
  type SiglusDisplayQuakeState,
  type SiglusQuakeDisplacement,
  type SiglusQuakeCheckpoint,
  type SiglusQuakeEntry,
  type SiglusQuakeTarget,
} from './display-quake.js';
export {
  siglusAnimateQuake,
  siglusDizzy,
  siglusEndEffect,
  siglusEndLayerEffects,
  siglusEndShake,
  siglusIsQuakeActive,
  siglusQuakeCheck,
  siglusQuakeDecayFactor,
  siglusQuakeEaseIn,
  siglusQuakeEaseOut,
  siglusQuakeRemainingMs,
  siglusClearExcallQuakes,
  siglusClearQuakes,
  siglusRestoreQuakes,
  siglusSaveQuakes,
  siglusShake,
  siglusStartQuake,
  siglusStartShakeSteps,
  siglusStartZoomQuake,
  siglusVecQuakeDisplacement,
  siglusZoomQuakePermille,
  type SiglusAnimateQuakeOptions,
  type SiglusDisplayQuakeState,
  type SiglusQuakeDisplacement,
  type SiglusQuakeCheckpoint,
  type SiglusQuakeEntry,
  type SiglusQuakeTarget,
};

import {
  MissingSiglusImageError,
  siglusAppendColorMatrix,
  siglusApplyObjectMask,
  siglusColorFilterUrl,
  siglusGetObjectMaskOffset,
  siglusRestoreObjectMasks,
  siglusReverseSubtractFilterUrl,
  siglusSaveObjectMasks,
  siglusSetObjectMask,
  siglusSetObjectMaskEvent,
  siglusSetObjectMaskOffset,
  siglusToneCurveFilterUrl,
  type SiglusDisplayMaskState,
  type SiglusObjectMaskEntry,
} from './display-masks.js';
export {
  MissingSiglusImageError,
  siglusAppendColorMatrix,
  siglusApplyObjectMask,
  siglusColorFilterUrl,
  siglusGetObjectMaskOffset,
  siglusRestoreObjectMasks,
  siglusReverseSubtractFilterUrl,
  siglusSaveObjectMasks,
  siglusSetObjectMask,
  siglusSetObjectMaskEvent,
  siglusSetObjectMaskOffset,
  siglusToneCurveFilterUrl,
  type SiglusDisplayMaskState,
  type SiglusObjectMaskEntry,
};

import {
  siglusButtonHitPath,
  siglusCaptureBmp,
  siglusCapturePng,
  siglusCaptureThumbnail,
  siglusCapturedGraphic,
  siglusClearG00Buffers,
  siglusCompositeGraphic,
  siglusGraphic,
  siglusGraphicAlpha,
  siglusGraphicCutCount,
  siglusGraphicPixelChannel,
  siglusLooseGraphic,
  siglusNode,
  siglusNumberedLooseGraphic,
  siglusNumberGraphic,
  siglusObjectGraphic,
  siglusPrepareG00Bitmap,
  siglusReadG00,
  siglusRectangle,
  siglusRememberComposite,
  siglusRememberGraphic,
  siglusResource,
  siglusSavedThumbnail,
  siglusSetG00Buffer,
  type SiglusDisplayGraphicsState,
} from './display-graphics.js';
export {
  siglusButtonHitPath,
  siglusCaptureBmp,
  siglusCapturePng,
  siglusCaptureThumbnail,
  siglusCapturedGraphic,
  siglusClearG00Buffers,
  siglusCompositeGraphic,
  siglusGraphic,
  siglusGraphicAlpha,
  siglusGraphicCutCount,
  siglusGraphicPixelChannel,
  siglusLooseGraphic,
  siglusNode,
  siglusNumberedLooseGraphic,
  siglusNumberGraphic,
  siglusObjectGraphic,
  siglusPrepareG00Bitmap,
  siglusReadG00,
  siglusRectangle,
  siglusRememberComposite,
  siglusRememberGraphic,
  siglusResource,
  siglusSavedThumbnail,
  siglusSetG00Buffer,
  type SiglusDisplayGraphicsState,
};

import {
  siglusAlignDomText,
  siglusApplyMessageFrame,
  siglusDrawNativeMessage,
  siglusEndMessageButtonPositionEvent,
  siglusMessageButtonCount,
  siglusMessageButtonPointerState,
  siglusMessageButtonPositionEventActive,
  siglusMessageButtonState,
  siglusMountFrameActions,
  siglusOffsetMessageButton,
  siglusOverflowSlideAllowed,
  siglusPaintMessageFilter,
  siglusPositionMessageButtons,
  siglusSetMessageButtonProperty,
  siglusSyncDomHangingIndent,
  siglusUpdateWaitIcon,
  type SiglusDisplayMwndState,
  type SiglusFrameActionEntry,
  type SiglusMessageButtonState,
  type SiglusWakuAsset,
} from './display-mwnd.js';
import {
  siglusApplyLeafOpacity,
  siglusApplyObjectClip,
  siglusApplyObjectOpacity,
  siglusApplyObjectPosition,
  siglusApplyObjectScale,
  siglusDestinationClipLayer,
  siglusRegisterAnimatedNumber,
  siglusUpdateLayerObjectPositions,
  type SiglusDisplayObjectRenderState,
} from './display-object-render.js';
export {
  siglusApplyLeafOpacity,
  siglusApplyObjectClip,
  siglusApplyObjectOpacity,
  siglusApplyObjectPosition,
  siglusApplyObjectScale,
  siglusDestinationClipLayer,
  siglusRegisterAnimatedNumber,
  siglusUpdateLayerObjectPositions,
  type SiglusDisplayObjectRenderState,
};
export {
  siglusAlignDomText,
  siglusApplyMessageFrame,
  siglusDrawNativeMessage,
  siglusEndMessageButtonPositionEvent,
  siglusMessageButtonCount,
  siglusMessageButtonPointerState,
  siglusMessageButtonPositionEventActive,
  siglusMessageButtonState,
  siglusMountFrameActions,
  siglusOffsetMessageButton,
  siglusOverflowSlideAllowed,
  siglusPaintMessageFilter,
  siglusPositionMessageButtons,
  siglusSetMessageButtonProperty,
  siglusSyncDomHangingIndent,
  siglusUpdateWaitIcon,
  type SiglusDisplayMwndState,
  type SiglusFrameActionEntry,
  type SiglusMessageButtonState,
  type SiglusWakuAsset,
};

import {
  siglusClearEditBoxInputs,
  siglusClearEdits,
  siglusClearSelectionButtons,
  siglusEditBox,
  siglusFinishSelectionButtons,
  siglusHistoryLayout,
  siglusHistorySliderTop,
  siglusHistorySliderTrack,
  siglusHistoryTextShadow,
  siglusPageControls,
  siglusSelectionDecideOffset,
  siglusSelectionInputReady,
  siglusSelectionTextShadow,
  siglusShowHistory,
  siglusShowSelectionButtons,
  type SiglusDisplayUiState,
  type SiglusEditBoxEntry,
  type SiglusHistoryLayout,
} from './display-ui.js';
import {
  siglusButtonState,
  siglusClearInput,
  siglusClearKeyInput,
  siglusClearMouseInput,
  siglusConsumePointer,
  siglusDisplayButtonHitPath,
  siglusEnterButtonHover,
  siglusGuardPointerClick,
  siglusHandleStageFocusOut,
  siglusHasTextSelection,
  siglusLeaveButtonHover,
  siglusMovePointer,
  siglusPointerConsumed,
  siglusPreserveStageFocus,
  siglusRecordKeyInput,
  siglusRecordReleaseGesture,
  siglusSampleInput,
  siglusSampleKeyInput,
  siglusSampleMouseInput,
  siglusSyncHoverAfterDomUpdate,
  siglusSyncObjectButtonGroups,
  siglusTrackHoveredButton,
  siglusTrackPointer,
  siglusWireDisplayInput,
  type SiglusDisplayInputState,
  type SiglusDisplayInputWiring,
  type SiglusDisplayObjectButtonView,
} from './display-input.js';
export {
  siglusButtonState,
  siglusClearInput,
  siglusClearKeyInput,
  siglusClearMouseInput,
  siglusConsumePointer,
  siglusDisplayButtonHitPath,
  siglusEnterButtonHover,
  siglusGuardPointerClick,
  siglusHandleStageFocusOut,
  siglusHasTextSelection,
  siglusLeaveButtonHover,
  siglusMovePointer,
  siglusPointerConsumed,
  siglusPreserveStageFocus,
  siglusRecordKeyInput,
  siglusRecordReleaseGesture,
  siglusSampleInput,
  siglusSampleKeyInput,
  siglusSampleMouseInput,
  siglusSyncHoverAfterDomUpdate,
  siglusSyncObjectButtonGroups,
  siglusTrackHoveredButton,
  siglusTrackPointer,
  siglusWireDisplayInput,
  type SiglusDisplayInputState,
  type SiglusDisplayInputWiring,
  type SiglusDisplayObjectButtonView,
};
export {
  siglusClearEditBoxInputs,
  siglusClearEdits,
  siglusClearSelectionButtons,
  siglusEditBox,
  siglusFinishSelectionButtons,
  siglusHistoryLayout,
  siglusHistorySliderTop,
  siglusHistorySliderTrack,
  siglusHistoryTextShadow,
  siglusPageControls,
  siglusSelectionDecideOffset,
  siglusSelectionInputReady,
  siglusSelectionTextShadow,
  siglusShowHistory,
  siglusShowSelectionButtons,
  type SiglusDisplayUiState,
  type SiglusEditBoxEntry,
  type SiglusHistoryLayout,
};

import {
  siglusAnimateFanWipe,
  siglusApplyStageEffectChanges,
  siglusBackgroundLayer,
  siglusClearPreloadedMovie,
  siglusClearStageEffects,
  siglusCopyStageLayer,
  siglusFadeStageEffects,
  siglusFinishCastTransition,
  siglusFinishWipe,
  siglusGanAnimation,
  siglusLoadMovie,
  siglusLoadStageEffects,
  siglusObjectGanLayer,
  siglusOpenMovie,
  siglusPlaceStageRectangles,
  siglusPreloadMovie,
  siglusPresentStage,
  siglusRemoveStageEffect,
  siglusRenderScreenEffect,
  siglusReplaceLayer,
  siglusRetireStageEffects,
  siglusSaveGans,
  siglusSaveMovieEffects,
  siglusSaveRectangleEffects,
  siglusSetBackground,
  siglusSetScreenEffect,
  siglusShowCast,
  siglusStageGan,
  siglusStageMovieEffect,
  siglusStageRectangleEffect,
  siglusWeatherLayer,
  type SiglusDisplayStageState,
  type SiglusGanLayer,
  type SiglusMovieEffectLayer,
  type SiglusRectangleEffect,
  type SiglusStageEffect,
  type SiglusStageWipeSpec,
} from './display-stage.js';
export {
  siglusAnimateFanWipe,
  siglusApplyStageEffectChanges,
  siglusBackgroundLayer,
  siglusClearPreloadedMovie,
  siglusClearStageEffects,
  siglusCopyStageLayer,
  siglusFadeStageEffects,
  siglusFinishCastTransition,
  siglusFinishWipe,
  siglusGanAnimation,
  siglusLoadMovie,
  siglusLoadStageEffects,
  siglusObjectGanLayer,
  siglusOpenMovie,
  siglusPlaceStageRectangles,
  siglusPreloadMovie,
  siglusPresentStage,
  siglusRemoveStageEffect,
  siglusRenderScreenEffect,
  siglusReplaceLayer,
  siglusRetireStageEffects,
  siglusSaveGans,
  siglusSaveMovieEffects,
  siglusSaveRectangleEffects,
  siglusSetBackground,
  siglusSetScreenEffect,
  siglusShowCast,
  siglusStageGan,
  siglusStageMovieEffect,
  siglusStageRectangleEffect,
  siglusWeatherLayer,
  type SiglusDisplayStageState,
  type SiglusGanLayer,
  type SiglusMovieEffectLayer,
  type SiglusRectangleEffect,
  type SiglusStageEffect,
  type SiglusStageWipeSpec,
};

import {
  LayerRedraw,
  SiglusLayerRedraw,
  appendChildren,
  appendObjects,
  drawObjects,
  preloadObjectGraphics,
  show,
  showSystemObjects,
  siglusAppendChildren,
  siglusAppendObjects,
  siglusDrawObjects,
  siglusPreloadObjectGraphics,
  siglusShow,
  siglusShowSystemObjects,
  type SiglusDisplayCompositorState,
  type SiglusObjectButtonView,
} from './display-compositor.js';
export {
  LayerRedraw,
  SiglusLayerRedraw,
  appendChildren,
  appendObjects,
  drawObjects,
  preloadObjectGraphics,
  show,
  showSystemObjects,
  siglusAppendChildren,
  siglusAppendObjects,
  siglusDrawObjects,
  siglusPreloadObjectGraphics,
  siglusShow,
  siglusShowSystemObjects,
  type ObjectButtonView,
  type SiglusDisplayCompositorState,
  type SiglusObjectButtonView,
};

import {
  createSiglusWebGlPresenter,
  resolveSiglusCompositorMode,
  siglusCaptureWebGlCanvas,
  siglusCompositorOverride,
  siglusCompositorOverrideFromValue,
  siglusDisposeWebGlCompositor,
  siglusEnsureWipePresenter,
  siglusFinishWebGlWipe,
  partitionSiglusHybridZOrder,
  siglusInitWebGlCompositor,
  siglusIsGlOwnedForHybridBarrier,
  siglusIsWebGlOwnedSprite,
  siglusMarkWebGlQuakesDirty,
  siglusMarkWebGlStageEffectsDirty,
  siglusObjectIsTransformedParent,
  siglusPresentWebGlScene,
  siglusRegisterWebGlSkippedGraphic,
  siglusRenderWebGlScene,
  siglusResolveWebGlLiveQuakes,
  siglusResolveWebGlLiveStageEffects,
  siglusRestoreSkippedWebGlDom,
  siglusSceneNeedsContinuousFrames,
  siglusSetWebGlScenePaused,
  siglusStageObjectHasVisualContent,
  siglusStartWebGlWipe,
  siglusStopWebGlFrameLoop,
  siglusWebGlAdjustedNow,
  siglusWebGlCompositorStats,
  siglusWebGlDomSkipLive,
  siglusWebGlSurfaceLive,
  siglusWebGlLiveQuakeUniforms,
  siglusWebGlWipeActive,
  siglusWebGlWipeSourceForStageSpec,
  SIGLUS_WEBGL_BACKGROUND_NAME,
  type SiglusCompositorEnv,
  type SiglusCompositorMode,
  type SiglusCompositorResolution,
  type SiglusContinuousFrameContext,
  type SiglusDisplayCompositorOptions,
  type SiglusDisplayCompositorStats,
  type SiglusDisplayWebGlState,
  type SiglusHybridZOrderEntry,
  type SiglusHybridZOrderPartition,
  type SiglusLiveWebGlWipe,
  type SiglusPresentWebGlOptions,
  type SiglusResolvedCompositorMode,
  type SiglusWebGlLiveQuakes,
  type SiglusWebGlLiveStageEffects,
  type SiglusWebGlPresenter,
  type SiglusWebGlSkipGateState,
  type SiglusWebGlWipeRequest,
  type SiglusWebGlWipeSettleReason,
} from './display-webgl.js';
export {
  createSiglusWebGlPresenter,
  resolveSiglusCompositorMode,
  siglusCaptureWebGlCanvas,
  siglusCompositorOverride,
  siglusCompositorOverrideFromValue,
  siglusDisposeWebGlCompositor,
  siglusEnsureWipePresenter,
  siglusFinishWebGlWipe,
  partitionSiglusHybridZOrder,
  siglusInitWebGlCompositor,
  siglusIsGlOwnedForHybridBarrier,
  siglusIsWebGlOwnedSprite,
  siglusMarkWebGlQuakesDirty,
  siglusMarkWebGlStageEffectsDirty,
  siglusObjectIsTransformedParent,
  siglusPresentWebGlScene,
  siglusRegisterWebGlSkippedGraphic,
  siglusRenderWebGlScene,
  siglusResolveWebGlLiveQuakes,
  siglusResolveWebGlLiveStageEffects,
  siglusRestoreSkippedWebGlDom,
  siglusSceneNeedsContinuousFrames,
  siglusSetWebGlScenePaused,
  siglusStageObjectHasVisualContent,
  siglusStartWebGlWipe,
  siglusStopWebGlFrameLoop,
  siglusWebGlAdjustedNow,
  siglusWebGlCompositorStats,
  siglusWebGlDomSkipLive,
  siglusWebGlSurfaceLive,
  siglusWebGlLiveQuakeUniforms,
  siglusWebGlWipeActive,
  siglusWebGlWipeSourceForStageSpec,
  SIGLUS_WEBGL_BACKGROUND_NAME,
  type SiglusCompositorEnv,
  type SiglusCompositorMode,
  type SiglusCompositorResolution,
  type SiglusContinuousFrameContext,
  type SiglusDisplayCompositorOptions,
  type SiglusDisplayCompositorStats,
  type SiglusDisplayWebGlState,
  type SiglusHybridZOrderEntry,
  type SiglusHybridZOrderPartition,
  type SiglusLiveWebGlWipe,
  type SiglusPresentWebGlOptions,
  type SiglusResolvedCompositorMode,
  type SiglusWebGlLiveQuakes,
  type SiglusWebGlLiveStageEffects,
  type SiglusWebGlPresenter,
  type SiglusWebGlSkipGateState,
  type SiglusWebGlWipeRequest,
  type SiglusWebGlWipeSettleReason,
};
import type {SiglusTextureCache} from './webgl/texture-cache.js';
import type {SiglusWebGl2WipePresenter} from './webgl/wipes.js';
import type {
  SiglusComposerSceneResolvers,
  SiglusWebGl2Compositor,
} from './webgl/composer.js';
import type {SiglusRenderScene} from './webgl/types.js';
import {
  siglusHitButtonInfoForObject,
  siglusHitTestDrawObjects,
  siglusAlphaTestPasses,
  siglusButtonDrawState,
  siglusButtonHitContains,
  siglusHitTestQuad,
  siglusHitTestQuads,
  siglusHitTestScene,
  siglusPixelsAlphaAt,
  siglusPointToQuadUv,
  siglusQuadCorners,
  SIGLUS_HIT_ALPHA_THRESHOLD,
  SIGLUS_HIT_TEST_VA,
  type SiglusHitButtonInfo,
  type SiglusHitTestOptions,
  type SiglusQuadHit,
} from './webgl/hit-test.js';
export {
  siglusHitButtonInfoForObject,
  siglusHitTestDrawObjects,
  siglusAlphaTestPasses,
  siglusButtonDrawState,
  siglusButtonHitContains,
  siglusHitTestQuad,
  siglusHitTestQuads,
  siglusHitTestScene,
  siglusPixelsAlphaAt,
  siglusPointToQuadUv,
  siglusQuadCorners,
  SIGLUS_HIT_ALPHA_THRESHOLD,
  SIGLUS_HIT_TEST_VA,
  type SiglusHitButtonInfo,
  type SiglusHitTestOptions,
  type SiglusQuadHit,
};

import {
  siglusAppendRun,
  siglusCastAtlasNames,
  siglusPreloadCastFaces,
  siglusPrepareFonts,
  siglusPrepareFrameActions,
  siglusRememberCastAtlasBytes,
  siglusSelectMessageWindow,
  siglusWarmSceneCastAtlases,
  type SiglusDisplayMessageFlowState,
} from './display-message-flow.js';
export {
  siglusAppendRun,
  siglusCastAtlasNames,
  siglusPreloadCastFaces,
  siglusPrepareFonts,
  siglusPrepareFrameActions,
  siglusRememberCastAtlasBytes,
  siglusSelectMessageWindow,
  siglusWarmSceneCastAtlases,
  type SiglusDisplayMessageFlowState,
};

export type WipeSpec = FanWipe | CustomMaskWipe;

type StageEffect = SiglusStageEffect;

interface ObjectButtonView {
  seNo?: number;
  paint?: (state: 'rest' | 'hit' | 'push') => Promise<void>;
}

export class SiglusDisplay {
  private castAtlasWarm?: {
    literals: readonly string[];
    anchor: number;
    bytes: Map<ByteSource, Promise<Uint8Array>>;
  };
  private castAtlasWarmJob?: Promise<void>;
  private readonly sharedCastGraphics = new Map<ByteSource, Promise<Uint8Array>>();
  private readonly nextCastAtlasBytes = new Map<ByteSource, Promise<Uint8Array>>();
  private castActorDirections?: Map<string, {prefix: string; direction: number}>;
  private preloadedMovie?: {name: string; loop: boolean; pending: Promise<SiglusOmvPlayback>};
  readonly stage = document.createElement('div');
  private readonly sceneLayers = document.createElement('div');
  private readonly stageContent = document.createElement('div');
  private readonly layers = document.createElement('div');
  private readonly cast = document.createElement('div');
  private readonly effect = document.createElement('div');
  private readonly effectTint = document.createElement('div');
  private stopScreenEffect?: () => void;
  private rangedEffects?: {effects: RangedEffect[]; message: (index: number) => [number, number]};
  private stopRangedEffects?: (() => void)[];
  private readonly activeEffects = new Map<number, StageEffect>();
  private readonly pendingEffects = new Map<number, StageEffect | null>();
  private castTransition?: Promise<void>;
  private readonly controls = document.createElement('div');
  private objectButtonGroups?: ReadonlySet<number>;
  private readonly objectMasks = new Map<
    number,
    {
      name?: string;
      url?: string;
      x: number;
      y: number;
      xEvent?: ObjectIntEvent;
      yEvent?: ObjectIntEvent;
    }
  >();
  /**
   * Decoded mask graphics by lowercase mask name (display-masks.ts
   * loader stash), uploaded by the WebGL2 presenter as `'mask'`
   * textures; absent entries keep masked sprites DOM-owned.
   */
  private readonly maskGraphics = new Map<string, Graphic>();
  /**
   * Loaded GAN frame tables keyed by `siglusGanSequenceKey(file,
   * sequence)` (webgl/frame-clock.ts), populated when the DOM GAN
   * layer builder reads a `.gan` file (display-stage.ts) and fed to
   * the frame clock so GAN objects advance on the GPU clock;
   * sequences never read stay DOM-owned.
   */
  private readonly ganSequences = new Map<string, readonly GanFrame[]>();
  private readonly pendingObjectMasks = new Map<number, object>();
  private objectMaskRestoreGeneration = 0;
  private readonly spaceHideIds: ReadonlySet<number>;
  private messageDisplayed = true;
  private readonly messageFilterOverrides = new Map<
    number,
    {file: string; layer?: HTMLCanvasElement; frame?: Graphic}
  >();
  private readonly messageFrameOverrides = new Map<
    number,
    {file: string; layer?: HTMLCanvasElement; frame?: Graphic}
  >();
  private messageColors = {
    text: 'white',
    shadow: 'black',
    fuchi: 'black',
    nameText: 'white',
    nameShadow: 'black',
    nameFuchi: 'black',
  };
  private readonly layerOrders: SiglusLayerOrders;
  private readonly emojiTable: ReadonlyMap<number, EmojiSpec>;
  private emojiFrames = new Map<number, Graphic>();
  private hasMessageFaces = false;
  private readonly frameActionsByWaku = new Map<
    number,
    {
      action: SiglusFrameAction;
      decorative: boolean;
      element: HTMLElement;
      button?: HTMLButtonElement;
      canvas: HTMLCanvasElement;
      frames: Graphic[];
      baseCut: number;
      actionStates: ButtonActionSet;
      anchor: number;
      posX: number;
      posY: number;
      frameOrigin: {x: number; y: number; centerX: number; centerY: number};
      pointerState: 'normal' | 'hit' | 'push';
      refresh: () => void;
      motion?: Animation;
    }[]
  >();
  private readonly frameActionsLoading = new Map<number, Promise<void>>();
  private activeFrameActions: NonNullable<ReturnType<SiglusDisplay['frameActionsByWaku']['get']>> =
    [];
  private readonly messageButtonStates = new Map<
    string,
    {
      visible: boolean;
      posX: number;
      posY: number;
      repX: number;
      repY: number;
      patno: number;
      positionEventEnds?: Partial<Record<'x' | 'y', number>>;
    }
  >();
  private activateFrameAction?: (action: SiglusFrameAction) => void;
  private waitIconRequested = false;
  private frameActionStateResolver?: (
    action: SiglusFrameAction,
  ) => 'hidden' | 'disabled' | 'enabled';
  private readonly editLayer = document.createElement('div');
  private readonly edits = new Map<
    number,
    {input: HTMLInputElement; result: string; destroyed?: boolean}
  >();
  private readonly systemLayer = document.createElement('div');
  private readonly systemFrontLayer = document.createElement('div');
  private readonly message = document.createElement('div');
  private messagePosition?: readonly [number, number];
  private readonly messageObjects = document.createElement('div');
  private readonly nameplate = document.createElement('div');
  private nameplateFilter?: HTMLCanvasElement;
  private nameplateFrame?: HTMLCanvasElement;
  private readonly speaker = document.createElement('div');
  private readonly text = document.createElement('div');
  private readonly nativeText = document.createElement('canvas');
  private nativeTextTop = 0;
  private textMode: 'native' | 'dom' = 'dom';
  private textMetrics = {
    x: 0,
    y: 0,
    width: 0,
    rows: 0,
    spacing: 0,
    lineSpace: 0,
    rubySize: 13,
    rubySpace: 2,
  };
  private speakerMetrics: {x: number; y: number; align: NameAlign; spacing: number; size: number} =
    {
      x: 0,
      y: 0,
      align: 0,
      spacing: 0,
      size: 0,
    };
  private mwndLayout?: MwndLayout;
  private readonly wakuAssets = new Map<
    number,
    {
      config: WakuConfig;
      filterLayer?: HTMLCanvasElement;
      filterFrame?: Graphic;
      wakuLayer?: HTMLCanvasElement;
      wakuFrame?: Graphic;
    }
  >();
  private readonly waitIcons = new Map<number, {config: IconConfig; frames: Graphic[]}>();
  private waitIconElement?: HTMLCanvasElement;
  private waitIconTimer?: ReturnType<typeof setInterval>;
  private colorFilterSvg?: SVGSVGElement;
  private readonly colorFilterCache = new Map<string, string>();
  private toneCurves?: ReadonlyMap<number, SiglusToneCurve>;
  private lastFilterColor: readonly number[] = [0, 0, 0, 255];
  private readonly domBaselineOffsets = new Map<string, number>();
  private messageShadow = 2;
  private readonly portrait = document.createElement('div');
  private readonly media = new Map<string, Promise<G00Image>>();
  private readonly g00Buffers = new Map<number, {path: string; image: Promise<G00Image>}>();
  private g00Worker?: WorkerPool<G00WorkerRequest, G00WorkerResponse>;
  private workerBitmapsUnavailable = false;
  private readonly graphicCache = new Map<
    string,
    {graphic: Graphic; bytes: number; cuts: number}
  >();
  private graphicCacheBytes = 0;
  private readonly numberGraphicCache = new Map<string, Graphic>();
  private readonly inFlightGraphics = new Map<string, Promise<Graphic>>();
  private readonly compositeCache = new Map<string, {graphic: Graphic; bytes: number}>();
  private compositeCacheBytes = 0;
  private readonly inFlightComposites = new Map<string, Promise<Graphic | undefined>>();
  private readonly maskUrlCache = new Map<string, string>();
  private readonly maskWipeCache = new Map<string, CustomMaskWipe>();
  private readonly hitPaths = new WeakMap<Graphic, string>();
  private background?: HTMLElement;
  private objectLayer?: HTMLElement;
  private positionTargets?: SiglusDisplayObjectRenderState['positionTargets'];
  private stageGeneration = 0;
  private refreshGeneration = 0;
  private activeWipeLayer?: HTMLElement;
  private pendingWipeMount?: Promise<void>;
  private resolvePendingWipeMount?: () => void;
  private readonly wipeMaskUrlCache = new WeakMap<WipeSpec, string>();
  private readonly fanMaskUrls = new Map<number, string>();
  private dynamicColorFilterId = 0;
  private readonly systemLayerDraws = new WeakMap<HTMLElement, object>();
  private wipe?: Animation;
  private wipeAnimations: Animation[] = [];
  private compositorModeValue: SiglusCompositorMode = 'auto';
  private resolvedCompositorModeValue: SiglusResolvedCompositorMode = 'dom';
  private compositorFallbackReason?: string;
  private webglCanvas?: HTMLCanvasElement;
  private webglPresenter?: SiglusWebGlPresenter | null;
  private webglWipe?: SiglusLiveWebGlWipe;
  private webglWipeRequest?: SiglusWebGlWipeRequest;
  private webglBackground?: {name: string; graphic: Graphic};
  private webglObjects?: readonly DrawObject[];
  private webglPresented = false;
  private webglPresentCount = 0;
  private webglPresentFailures = 0;
  private webglLastNow?: number;
  private webglFrameHandle?: number;
  private webglDirtyEpoch = 0;
  private webglContinuousFrames = 0;
  private webglIdleFramesSkipped = 0;
  private webglDisposed = false;
  private webglFailed = false;
  private webglDomSkipped = false;
  private webglDomSkippedCount = 0;
  private webglDomRestoredCount = 0;
  private webglContextLostHandler: ((event: Event) => void) | null = null;
  private webglNow?: () => number;
  /**
   * Scene-pause freeze for the presenter clock (display-webgl.ts
   * `webglPausedAt`/`webglPauseOffset` state shape): maintained by
   * `siglusSetWebGlScenePaused` from `setScenePaused` so GL-evaluated
   * clocks freeze together with the WAAPI animations.
   */
  private webglPausedAt?: number;
  private webglPauseOffset?: number;
  private webglRequestAnimationFrame?: (callback: (time: number) => void) => number;
  private webglCancelAnimationFrame?: (handle: number) => void;
  /**
   * Live WebGL2 stage-effect inputs (display-webgl.ts state shape):
   * the player's slot map is synced by reference from
   * `siglusApplyScreenEffects`, alongside the EXCALL allocation flag
   * and message-window coords; the resolved aggregates below are the
   * fallback when no slot map was synced.
   */
  stageEffects?: ReadonlyMap<string, SiglusStageEffectSlot>;
  excallAllocated?: boolean;
  messageOrderLayer?: readonly [number, number];
  private webglScreenEffect?: ScreenEffectState;
  private webglRangedEffects?: readonly RangedEffect[];
  private webglMessageOrderLayerOf?: (index: number) => [number, number];
  private readonly webglHitPixels = new WeakMap<Graphic, Uint8ClampedArray>();
  /** WebGL2 exact-picking seam consumed by display-input.ts. */
  webglHitTest = (x: number, y: number): Element | null | undefined =>
    this.siglusWebGlHitElementAt(x, y);
  onMouseReset?: () => void;
  private systemInput = false;
  // Native 0x552e20 mouse buttons: left/right only. Keyboard state lives in the vk* sets (0x6c0c00)
  // because 0x553230 reads the two surfaces independently.
  private readonly keys: SiglusMouseKeyState[] = [
    createSiglusMouseKeyState(),
    createSiglusMouseKeyState(),
  ];
  private readonly vkDown = new Set<number>();
  private readonly vkPressed = new Set<number>();
  private readonly vkReleased = new Set<number>();
  private readonly vkSampledPressed = new Set<number>();
  private readonly vkSampledReleased = new Set<number>();
  private readonly vkDownUpPhase = new Map<number, SiglusDownUpPhase>();
  private readonly vkSampledDownUp = new Set<number>();
  private vkHolds = new Map<number, SiglusHoldEntry>();
  private readonly disabledShortcutKeys = new Set<number>();
  private wheelDelta = 0;
  private sampledWheel = 0;
  private pressed?: {id: number; group: number};
  private heldButton?: {
    pointerId: number;
    pushKeep: number;
    element: HTMLButtonElement;
    target: {id: number; group: number};
    release: () => void;
    webglSyntheticHit?: boolean;
  };
  private hovered?: {id: number; group: number};
  private hoveredObjectButton?: HTMLButtonElement;
  private readonly objectButtonViews = new WeakMap<HTMLButtonElement, ObjectButtonView>();
  private hoveredControlKey?: string;
  private pointer: [number, number] = [-1, -1];
  private currentFace?: string;
  private currentFaceCostume?: string;
  private currentName = '';
  private currentText: SiglusTextFragment[] = [];
  private messageTextColors = new Map<number, number>();
  private messageVisibilityAnimation?: Animation;
  private messageOpening?: Promise<void>;
  private pendingOpenAnimation?: MwndAnimation;
  private selectionTemplate?: SelbtnTemplate;
  /** Open-anime input gate deadline (native tick counters +0x1ac/+0x1c4 at 0x5c19ba/0x5c19c7). */
  private selectionOpenUntil = 0;
  private windowIndex = 0;
  private frameIndex = 0;
  private defaultTextSize = 38;
  private messageTextSize = 0;
  private mwndPenOffset = {x: 0, y: 0};
  private fragmentDomNodes = new WeakMap<object, Node>();
  private mwndLayerTuple = {values: [-1, -1, -1, -1], enabled: false};
  private ruby = '';
  private slideTime?: number;
  private slideOffset = 0;
  private slideTarget = 0;
  private slideOrigin = 0;
  private slideStarted = 0;
  private slideFrame = 0;
  readonly windowDisplay: BrowserWindowDisplayHost;
  private readonly click: (event: MouseEvent) => void;
  private readonly pointerDown: (event: PointerEvent) => void;
  private consumedPointers = new Set<number>();
  private readonly buttonPointers = new Map<number, number>();
  private readonly key: (event: KeyboardEvent) => void;

  constructor(
    readonly root: HTMLElement,
    private readonly files: ReadonlyMap<string, ByteSource>,
    private readonly config: ReadonlyMap<string, string>,
    readonly width: number,
    readonly height: number,
    private readonly signal: AbortSignal,
    private readonly advance: () => void,
    windowOptions: {root: HTMLElement; changed(): void; report(message: string): void},
    skip: (active: boolean) => void,
    cancel: () => boolean,
    private readonly onButtonSound?: (seNo: number, kind: 'hit' | 'push' | 'decide') => void,
    toggleHideMessage?: () => boolean,
    canAdvanceDialogueOnPress?: () => boolean,
    compositorOptions?: SiglusDisplayCompositorOptions,
  ) {
    this.spaceHideIds = parseSpaceHideObjectIds(config);
    this.layerOrders = parseLayerOrders(config);
    this.emojiTable = parseEmojiTable(config);
    this.windowIndex = parseDefaultMwndNo(config);
    root.replaceChildren(this.stage);
    this.stage.dataset.textMode = this.textMode;
    // Keep focus and history scrolling from moving the fixed game viewport.
    this.stage.style.cssText =
      'position:absolute;overflow:clip;isolation:isolate;background:#000;color:white';
    this.layers.style.cssText = 'position:absolute;inset:0;pointer-events:none';
    this.message.style.cssText = 'position:absolute;isolation:isolate;pointer-events:none';
    this.messageObjects.style.cssText = 'position:absolute;inset:0;pointer-events:none';
    this.nameplate.style.cssText = 'position:absolute;inset:0;z-index:-1;pointer-events:none';
    this.nameplate.dataset.siglusNameplate = '';
    this.nameplate.hidden = true;
    this.speaker.style.cssText = 'position:absolute;white-space:pre;text-shadow:0 1px 4px #000';
    this.text.style.cssText =
      'position:absolute;white-space:pre-wrap;overflow-wrap:anywhere;text-shadow:0 1px 4px #000';
    for (const element of [this.speaker, this.text]) {
      element.classList.add(domTextClasses.text, domTextClasses.horizontal);
      element.dataset.gameText = '';
      element.style.pointerEvents = 'auto';
      element.style.userSelect = 'text';
      element.style.cursor = 'text';
    }
    this.text.classList.add(domTextClasses.multiline);
    this.message.classList.add('game-glyph-slots');
    this.unsubscribeDomTextStyle = subscribeDomTextStyle(() => this.styleMessageText());
    signal.addEventListener('abort', this.unsubscribeDomTextStyle, {once: true});
    this.portrait.style.cssText = 'position:absolute;overflow:hidden';
    this.cast.style.cssText = 'position:absolute;inset:0;pointer-events:none';
    this.effect.style.cssText = 'position:absolute;inset:0;pointer-events:none;isolation:isolate';
    this.effectTint.style.cssText = 'position:absolute;inset:0;pointer-events:none;display:none';
    this.effect.append(this.effectTint);
    this.controls.style.cssText = 'position:absolute;inset:0;pointer-events:none';
    this.controls.hidden = true;
    this.systemLayer.style.cssText = 'position:absolute;inset:0;pointer-events:none';
    this.systemFrontLayer.style.cssText = this.systemLayer.style.cssText;
    this.editLayer.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:3';
    this.sceneLayers.style.cssText = 'position:absolute;inset:0;pointer-events:none';
    this.sceneLayers.dataset.siglusSceneLayers = '';
    this.stageContent.style.cssText = 'position:absolute;inset:0;pointer-events:none';
    this.stageContent.dataset.siglusStageContent = '';
    try {
      siglusInitWebGlCompositor(
        this as unknown as SiglusDisplayWebGlState,
        compositorOptions,
      );
    } catch {
      this.resolvedCompositorModeValue = 'dom';
      this.compositorFallbackReason = 'webgl2 init failed; falling back to dom';
    }
    this.stageContent.append(this.layers, this.cast, this.effect);
    this.sceneLayers.append(
      this.stageContent,
      this.message,
      this.controls,
      this.systemFrontLayer,
      this.systemLayer,
      this.editLayer,
    );
    this.stage.append(this.sceneLayers);
    this.nativeText.style.cssText = 'position:absolute;inset:0;pointer-events:none';
    this.nativeText.dataset.siglusNativeText = '';
    this.nativeText.hidden = true;
    this.message.append(
      this.nameplate,
      this.portrait,
      this.nativeText,
      this.speaker,
      this.text,
      this.messageObjects,
    );
    this.message.hidden = true;
    this.windowDisplay = new BrowserWindowDisplayHost(
      windowOptions.root,
      root,
      this.stage,
      windowOptions.changed,
      windowOptions.report,
      this.stage,
      false,
    );
    this.windowDisplay.configure({width, height, fullscreen: false});
    const wired = siglusWireDisplayInput(this as unknown as SiglusDisplayInputState, {
      signal,
      advance,
      skip,
      cancel,
      toggleHideMessage,
      canAdvanceDialogueOnPress,
    });
    this.click = wired.click;
    this.pointerDown = wired.pointerDown;
    this.key = wired.key;
  }

  /** Effective requested compositor mode (URL/global override applied). */
  get compositorMode(): SiglusCompositorMode {
    return this.compositorModeValue;
  }

  /** Mode actually in use: `'webgl2'` only while a presenter is live. */
  get resolvedCompositorMode(): SiglusResolvedCompositorMode {
    return this.resolvedCompositorModeValue;
  }

  /** WebGL2 canvas behind the DOM layers, when one was created. */
  get webGlCanvas(): HTMLCanvasElement | undefined {
    return this.webglCanvas;
  }

  get webGlCompositor(): SiglusWebGl2Compositor | undefined {
    return this.webglPresenter?.compositor;
  }

  get webGlTextureCache(): SiglusTextureCache | undefined {
    return this.webglPresenter?.textureCache;
  }

  /**
   * Live GPU wipe presenter, created on the first GPU wipe and
   * disposed with the compositor; undefined before that or in DOM
   * mode (steady presents never pay its setup cost).
   */
  get webGlWipePresenter(): SiglusWebGl2WipePresenter | undefined {
    return this.webglPresenter?.wipePresenter;
  }

  compositorStats(): SiglusDisplayCompositorStats {
    return siglusWebGlCompositorStats(this as unknown as SiglusDisplayWebGlState);
  }

  /**
   * Draw `objects` (plus the current background) through the WebGL2
   * compositor. Returns false in DOM mode or on GL failure, with the
   * DOM page left fully visible.
   */
  presentWebGlScene(
    objects: Iterable<DrawObject>,
    options?: SiglusPresentWebGlOptions,
  ): boolean {
    return siglusPresentWebGlScene(
      this as unknown as SiglusDisplayWebGlState,
      objects,
      options,
    );
  }

  /** Render a pre-evaluated frame-clock snapshot through the presenter. */
  renderWebGlScene(
    scene: SiglusRenderScene,
    resolvers: SiglusComposerSceneResolvers,
  ): boolean {
    return siglusRenderWebGlScene(
      this as unknown as SiglusDisplayWebGlState,
      scene,
      resolvers,
    );
  }

  /**
   * Exact WebGL2 pick for a stage point against the presented
   * objects (webgl/hit-test.ts): the evaluated button quad, its
   * texture pixel and alpha. Returns null in DOM mode, during a
   * wipe/quake (the DOM layers own the visible hit geometry then),
   * or when no button is under the point.
   */
  webglHitAt(
    x: number,
    y: number,
    now?: number,
  ): (SiglusQuadHit & {readonly object: DrawObject; readonly element?: unknown}) | null {
    if (
      !this.webglPresenter ||
      this.webglDisposed ||
      !this.webglPresented ||
      this.wipe ||
      (this.quakes?.size ?? 0) > 0
    ) {
      return null;
    }
    const objects = this.webglObjects;
    if (!objects?.length) return null;
    const at = now ?? this.webglNow?.() ?? performance.now();
    let buttonsByKey: Map<string, HTMLButtonElement> | undefined;
    const buttonFor = (id: number, group: number): HTMLButtonElement | undefined => {
      buttonsByKey ??= new Map();
      const key = `${group}:${id}`;
      if (!buttonsByKey.has(key)) {
        let found: HTMLButtonElement | undefined;
        const scope = this.objectLayer ?? this.stage;
        for (const el of scope.querySelectorAll<HTMLButtonElement>('button[data-siglus-button]')) {
          if (
            el.isConnected &&
            Number(el.dataset.siglusButton) === id &&
            Number(el.dataset.siglusGroup) === group &&
            !(el.dataset.siglusHoverKey ?? '').startsWith('obj:system') &&
            !this.message.contains(el)
          ) {
            found = el;
            break;
          }
        }
        buttonsByKey.set(key, found as HTMLButtonElement);
      }
      return buttonsByKey.get(key);
    };
    return siglusHitTestDrawObjects(
      x,
      y,
      objects,
      at,
      (object, quad) => {
        const element = object.button
          ? buttonFor(object.button.id, object.button.group)
          : undefined;
        const info = siglusHitButtonInfoForObject(object, quad, {
          ...(this.objectButtonGroups ? {activeGroups: this.objectButtonGroups} : {}),
          ...(element ? {element} : {}),
        });
        if (!info || !info.alphaTest || info.pixels) return info;
        // Alpha-tested cut without retained pixels: sample the
        // mounted button canvas once per graphic object (the same
        // readback the DOM clip-path builder performs at mount).
        const frame = quad.pattern >= 0 ? object.frames?.[quad.pattern] : undefined;
        if (!frame || !element) return info;
        let pixels = this.webglHitPixels.get(frame);
        if (!pixels) {
          try {
            const canvas = element.querySelector<HTMLCanvasElement>('canvas');
            const data = canvas
              ?.getContext('2d', {willReadFrequently: true})
              ?.getImageData(0, 0, frame.width, frame.height).data;
            if (data) {
              pixels = data;
              this.webglHitPixels.set(frame, data);
            }
          } catch {
            // Unreadable canvas: the picker falls back to bounds only.
          }
        }
        return pixels ? {...info, pixels} : info;
      },
      {context: {width: this.width, height: this.height}},
    );
  }

  private siglusWebGlHitElementAt(x: number, y: number): Element | null | undefined {
    if (!this.webglPresenter || this.webglDisposed) return undefined;
    // During a wipe or quake the DOM layers are the visible surface
    // (the presenter shows them again) and own the hit geometry.
    if (this.wipe || (this.quakes?.size ?? 0) > 0) return undefined;
    if (!this.webglPresented) return null;
    try {
      const hit = this.webglHitAt(x, y);
      const element = hit?.button.element ?? hit?.element;
      return element && typeof (element as Element).closest === 'function'
        ? (element as Element)
        : null;
    } catch {
      // A malformed live object must never break the pointer stream:
      // fall back to the DOM hit for this point.
      return undefined;
    }
  }

  private handleStageFocusOut(event: FocusEvent, skip: (active: boolean) => void): void {
    siglusHandleStageFocusOut(this as unknown as SiglusDisplayInputState, event, skip);
  }

  private preserveStageFocus(mutate: () => void): void {
    siglusPreserveStageFocus(this as unknown as SiglusDisplayInputState, mutate);
  }

  private hasTextSelection(): boolean {
    return siglusHasTextSelection(this as unknown as SiglusDisplayInputState);
  }

  private trackPointer(event: PointerEvent): void {
    siglusTrackPointer(this as unknown as SiglusDisplayInputState, event);
  }

  movePointer(x: number, y: number): void {
    siglusMovePointer(this as unknown as SiglusDisplayInputState, x, y);
  }

  private trackHoveredButton(target: Element | null): void {
    siglusTrackHoveredButton(this as unknown as SiglusDisplayInputState, target);
  }

  private enterButtonHover(key: string, seNo: number | undefined): void {
    siglusEnterButtonHover(this as unknown as SiglusDisplayInputState, key, seNo);
  }

  private leaveButtonHover(key: string, element: HTMLElement): void {
    siglusLeaveButtonHover(this as unknown as SiglusDisplayInputState, key, element);
  }

  private syncHoverAfterDomUpdate(): void {
    siglusSyncHoverAfterDomUpdate(this as unknown as SiglusDisplayInputState);
  }

  buttonState(group: number, pressed: boolean): number {
    return siglusButtonState(this as unknown as SiglusDisplayInputState, group, pressed);
  }

  syncObjectButtonGroups(groups: ReadonlySet<number>): void {
    siglusSyncObjectButtonGroups(this as unknown as SiglusDisplayInputState, groups);
  }

  pointerPosition(axis: number): number {
    return this.pointer[axis]!;
  }

  setMessageDisplayed(displayed: boolean): void {
    this.messageDisplayed = displayed;
    const visibility = displayed ? '' : 'hidden';
    this.message.style.visibility = visibility;
    this.controls.style.visibility = visibility;
    for (const el of this.layers.querySelectorAll<HTMLElement>('[data-siglus-space-hide="1"]')) {
      el.style.visibility = visibility;
    }
  }

  /**
   * Presenter-clock reading with the scene-pause freeze applied (the
   * same clock `siglusPresentWebGlScene` evaluates frames on): save
   * capture/restore rebase event anchors in this domain so a save
   * taken mid-pause — or after a long pause — reproduces the frozen
   * elapsed values instead of jumping by the paused wall span.
   */
  presenterNow(): number {
    return siglusWebGlAdjustedNow(this as unknown as SiglusDisplayWebGlState);
  }

  setScenePaused(paused: boolean): void {
    // Freeze the GL presenter clock alongside the WAAPI animations:
    // intEvents/quakes/GAN/GPU-wipe progress are evaluated from this
    // clock on the GPU path, so without the freeze they would keep
    // advancing while the DOM surface sits paused.
    siglusSetWebGlScenePaused(this as unknown as SiglusDisplayWebGlState, paused);
    const animations = [
      ...this.sceneLayers.getAnimations(),
      ...this.stageContent.getAnimations(),
      ...[this.layers, this.cast, this.effect].flatMap((layer) =>
        layer.getAnimations({subtree: true}),
      ),
      // Full-screen quakes mirror onto the message overlay while GL
      // is live (display-quake overlay targets); the overlay sits
      // outside the stage subtrees above, so pause it explicitly or
      // it would keep shaking through the pause.
      ...(this.message ? this.message.getAnimations() : []),
    ];
    for (const effect of this.activeEffects.values()) {
      if (!('movie' in effect)) continue;
      if (paused) effect.movie.pause();
      else effect.movie.play();
    }
    for (const animation of new Set(animations)) {
      if (paused && animation.playState === 'running') animation.pause();
      else if (!paused && animation.playState === 'paused') animation.play();
    }
  }

  // A single physical gesture can produce a press, release and a later browser
  // click. Keep ownership through that click, even across a scene change.
  consumePointer(id: number): void {
    siglusConsumePointer(this as unknown as SiglusDisplayInputState, id);
  }

  pointerConsumed(id: number): boolean {
    return siglusPointerConsumed(this as unknown as SiglusDisplayInputState, id);
  }

  private guardPointerClick(event: MouseEvent): void {
    siglusGuardPointerClick(this as unknown as SiglusDisplayInputState, event);
  }

  recordReleaseGesture(button: number, measurement: SiglusFlickMeasurement): void {
    siglusRecordReleaseGesture(this as unknown as SiglusDisplayInputState, button, measurement);
  }

  // Native 1.1.141.3 0x6c0a10 (mouse.clear): clears mouse button/wheel edges
  // and zeroes the button hold accum/state/downFlag/timestamp fields.
  clearMouseInput(reset = false): void {
    siglusClearMouseInput(this as unknown as SiglusDisplayInputState, reset);
  }

  // Native 1.1.141.3 0x6c0ba0 (keylist.clear): clears all 256 keyboard
  // pending & sampled edges and zeroes every entry's hold fields
  // (accum/state/downFlag and rotate timestamps, Pillar2 #119).
  clearKeyInput(reset = false): void {
    siglusClearKeyInput(this as unknown as SiglusDisplayInputState, reset);
  }

  // Native 1.1.141.3 0x6c0e20 (input.clear): calls mouse.clear (0x6c0a10) + keylist.clear (0x6c0ba0).
  clearInput(reset = false): void {
    siglusClearInput(this as unknown as SiglusDisplayInputState, reset);
  }

  /**
   * Native 1.1.141.3 0x6c0c00: keyboard sampling is independent of the 0x552e20 mouse buttons.
   * Recording a key never changes the mouse button state read by 0x553230.
   */
  recordKeyInput(event: KeyboardEvent): number {
    return siglusRecordKeyInput(this as unknown as SiglusDisplayInputState, event);
  }

  // Native 1.1.141.3 0x553230 (key[vk]): reads current-frame sampled edges non-destructively
  // until the next sampleKeyInput() / clearKeyInput() (0x6c0c00 / 0x6c0ba0).
  virtualKeyState(vk: number, command: number): number {
    return readSiglusVirtualKeyState(this as unknown as SiglusKeyBankState, vk, command);
  }

  /** Consuming keyboard hold query for the aggregate matcher (leaf 0x6c09b0). */
  consumeKeyHold(vk: number): number {
    return consumeSiglusKeyHold(this as unknown as SiglusKeyBankState, vk);
  }

  setShortcutKeyDisabled(vk: number, disabled: boolean): void {
    if (vk < 0 || vk >= 256) return;
    if (disabled) this.disabledShortcutKeys.add(vk);
    else this.disabledShortcutKeys.delete(vk);
  }

  /** Native 1.1.141.3 0x645368: script+0x38e+vk key-disable mask checked by aggregate input. */
  isShortcutKeyDisabled(vk: number): boolean {
    return this.disabledShortcutKeys?.has(vk) ?? false;
  }

  // Native 1.1.141.3 0x6c0b60 (mouse.next): advances mouse button edges and wheel delta.
  sampleMouseInput(): void {
    siglusSampleMouseInput(this as unknown as SiglusDisplayInputState);
  }

  // Native 1.1.141.3 0x6c0c00 + 0x6c0f70 (keylist.next): clears previous frame's sampled edges
  // and promotes pending press/release edges into the current frame.
  sampleKeyInput(): void {
    siglusSampleKeyInput(this as unknown as SiglusDisplayInputState);
  }

  // Native 1.1.141.3 0x6c0f70 (input.next): advances mouse + keyboard frame state together.
  sampleInput(): void {
    siglusSampleInput(this as unknown as SiglusDisplayInputState);
  }

  /** Native 1.1.141.3 0x552e20/0x553230: mouse button state (0=left, 1=right), independent of keys. */
  inputState(index: number, command: number): number | undefined {
    return readSiglusMouseButtonState(this.keys[index]!, command);
  }

  /** Consuming mouse-button hold query for the aggregate matcher (leaf 0x6c09b0). */
  consumeMouseHold(index: number): number {
    return consumeSiglusMouseHold(this.keys[index]);
  }

  inputWheel(): number {
    return this.sampledWheel;
  }

  setSystemInput(active: boolean): void {
    this.systemInput = active;
    this.clearInput(true);
    this.layers.inert = active;
    this.message.inert = active;
    this.controls.inert = active;
    if (active) {
      for (const entry of this.activeFrameActions) {
        if (entry.pointerState !== 'normal') {
          entry.pointerState = 'normal';
          entry.refresh();
        }
      }
    }
    this.stage.focus({preventScroll: true});
    this.syncHoverAfterDomUpdate();
  }

  async showSystemObjects(
    objects: Iterable<DrawObject>,
    button: (target: NonNullable<DrawObject['button']>) => void,
    front = false,
    duration = 0,
    speedMode = 0,
    startTime = 0,
  ): Promise<void> {
    return siglusShowSystemObjects(
      this as unknown as SiglusDisplayCompositorState,
      objects,
      button,
      front,
      duration,
      speedMode,
      startTime,
    );
  }

  editBox(
    id: number,
    command: number,
    n: (index: number) => number,
    s: (index: number) => string,
  ): number | string | undefined {
    return siglusEditBox(this as unknown as SiglusDisplayUiState, id, command, n, s);
  }

  clearEditBoxInputs(): void {
    siglusClearEditBoxInputs(this as unknown as SiglusDisplayUiState);
  }

  clearEdits(): void {
    siglusClearEdits(this as unknown as SiglusDisplayUiState);
  }

  clearSystemObjects(): void {
    this.systemLayerDraws.delete(this.systemLayer);
    this.preserveStageFocus(() => this.systemLayer.replaceChildren());
    this.syncHoverAfterDomUpdate();
  }

  clearSystemFrontObjects(): void {
    this.systemLayerDraws.delete(this.systemFrontLayer);
    this.preserveStageFocus(() => this.systemFrontLayer.replaceChildren());
    this.syncHoverAfterDomUpdate();
  }

  async prepare(): Promise<void> {
    const defaultMwnd = parseDefaultMwndNo(this.config);
    const defaultWaku = Math.max(0, parseMwndLayout(this.config, defaultMwnd).wakuNo);
    await Promise.all([
      this.prepareToneCurves(),
      this.prepareFonts(),
      this.prepareWakuLayers(),
      this.prepareFrameActions(defaultWaku),
    ]);
    this.signal.throwIfAborted();
    this.setMessageFont(this.config.get('CONFIG.FONT.NAME')?.split('"')[1]);
    this.selectMessageWindow(defaultMwnd);
  }

  private async prepareToneCurves(): Promise<void> {
    const toneFile = this.config.get('TONECURVE_FILE')?.split('"')[1]?.toLowerCase();
    const toneSource = toneFile && this.files.get(`dat/${toneFile}`);
    if (toneSource)
      this.toneCurves = readSiglusToneCurves(
        await toneSource.read(0, toneSource.size, this.signal),
      );
  }

  private async prepareFonts(): Promise<void> {
    return siglusPrepareFonts(this as unknown as SiglusDisplayMessageFlowState);
  }

  private async prepareWakuLayers(): Promise<void> {
    for (const wakuIndex of listConfiguredWakuIndices(this.config)) {
      const config = parseWakuConfig(this.config, wakuIndex);
      let filterLayer: HTMLCanvasElement | undefined;
      let filterFrame: Graphic | undefined;
      let wakuLayer: HTMLCanvasElement | undefined;
      let wakuFrame: Graphic | undefined;
      if (config.filterFile && this.files.has(`g00/${config.filterFile.toLowerCase()}.g00`)) {
        filterFrame = await this.graphic(config.filterFile);
        const offset = computeSpriteOffset(0, 0, filterFrame);
        filterLayer = this.node(filterFrame);
        filterLayer.style.left = `${offset.left}px`;
        filterLayer.style.top = `${offset.top}px`;
        filterLayer.style.zIndex = '-2';
        filterLayer.style.pointerEvents = 'none';
        filterLayer.dataset.siglusWakuFilter = String(wakuIndex);
        filterLayer.hidden = true;
        this.message.prepend(filterLayer);
      }
      if (config.wakuFile && this.files.has(`g00/${config.wakuFile.toLowerCase()}.g00`)) {
        wakuFrame = await this.graphic(config.wakuFile);
        const offset = computeSpriteOffset(0, 0, wakuFrame);
        wakuLayer = this.node(wakuFrame);
        wakuLayer.style.left = `${offset.left}px`;
        wakuLayer.style.top = `${offset.top}px`;
        wakuLayer.style.zIndex = '-1';
        wakuLayer.style.pointerEvents = 'none';
        wakuLayer.dataset.siglusWakuFrame = String(wakuIndex);
        wakuLayer.hidden = true;
        this.message.prepend(wakuLayer);
      }
      this.wakuAssets.set(wakuIndex, {
        config,
        filterLayer,
        filterFrame,
        wakuLayer,
        wakuFrame,
      });
      for (const iconId of [config.iconNo, config.pageIconNo]) {
        if (iconId >= 0 && !this.waitIcons.has(iconId)) {
          const iconCfg = parseIconConfig(this.config, iconId);
          if (iconCfg.file && this.files.has(`g00/${iconCfg.file.toLowerCase()}.g00`)) {
            const res = await this.resource(iconCfg.file);
            const count = Math.max(1, Math.min(res.count, iconCfg.count));
            const frames: Graphic[] = [];
            for (let cut = 0; cut < count; cut++)
              frames.push(await this.graphic(iconCfg.file, cut));
            this.waitIcons.set(iconId, {config: iconCfg, frames});
          }
        }
      }
    }
  }

  private updateWaitIcon(visible: boolean, pageWait = true): void {
    siglusUpdateWaitIcon(this as unknown as SiglusDisplayMwndState, visible, pageWait);
  }

  private paintMessageFilter(
    config: WakuConfig,
    canvas: HTMLCanvasElement,
    frame: Graphic,
    color: readonly number[],
  ): void {
    siglusPaintMessageFilter(config, canvas, frame, color);
  }

  setMessageFilter(color: readonly number[]): void {
    this.lastFilterColor = color;
    const nameAsset = this.wakuAssets.get(this.mwndLayout?.nameWakuNo ?? -1);
    if (this.nameplateFilter && nameAsset?.filterFrame)
      this.paintMessageFilter(nameAsset.config, this.nameplateFilter, nameAsset.filterFrame, color);
    const asset = this.wakuAssets.get(this.frameIndex);
    const cfg = asset?.config ?? parseWakuConfig(this.config, Math.max(0, this.frameIndex));
    const override = this.messageFilterOverrides.get(this.windowIndex);
    if (override?.layer && override.frame) {
      this.paintMessageFilter(cfg, override.layer, override.frame, color);
      return;
    }
    if (!asset?.filterLayer || !asset.filterFrame) return;
    this.paintMessageFilter(asset.config, asset.filterLayer, asset.filterFrame, color);
  }

  private async setMessageLayerOverride(
    overrides: Map<number, {file: string; layer?: HTMLCanvasElement; frame?: Graphic}>,
    windowIndex: number,
    file: string,
    zIndex: string,
    dataKey: 'siglusWakuFilterOverride' | 'siglusWakuFrameOverride',
  ): Promise<void> {
    const prev = overrides.get(windowIndex);
    if (prev?.layer && prev.file === file) return;
    prev?.layer?.remove();
    if (!file) {
      overrides.delete(windowIndex);
      if (windowIndex === this.windowIndex) this.applyMessageFrame(this.frameIndex);
      return;
    }
    const entry: {file: string; layer?: HTMLCanvasElement; frame?: Graphic} = {file};
    overrides.set(windowIndex, entry);
    if (this.files.has(`g00/${file.toLowerCase()}.g00`)) {
      const frame = await this.graphic(file);
      if (overrides.get(windowIndex) !== entry || this.signal.aborted) return;
      const offset = computeSpriteOffset(0, 0, frame);
      const layer = this.node(frame);
      layer.style.left = `${offset.left}px`;
      layer.style.top = `${offset.top}px`;
      layer.style.zIndex = zIndex;
      layer.style.pointerEvents = 'none';
      layer.dataset[dataKey] = String(windowIndex);
      layer.hidden = true;
      this.message.prepend(layer);
      entry.frame = frame;
      entry.layer = layer;
    }
    if (windowIndex === this.windowIndex) this.applyMessageFrame(this.frameIndex);
  }

  async setMessageFilterFile(windowIndex: number, file: string): Promise<void> {
    return this.setMessageLayerOverride(
      this.messageFilterOverrides,
      windowIndex,
      file,
      '-2',
      'siglusWakuFilterOverride',
    );
  }

  async setMessageFrameFile(windowIndex: number, file: string): Promise<void> {
    return this.setMessageLayerOverride(
      this.messageFrameOverrides,
      windowIndex,
      file,
      '-1',
      'siglusWakuFrameOverride',
    );
  }

  clearMessageFilterFiles(): void {
    for (const entry of this.messageFilterOverrides.values()) entry.layer?.remove();
    this.messageFilterOverrides.clear();
  }

  clearMessageFrameFiles(): void {
    for (const entry of this.messageFrameOverrides.values()) entry.layer?.remove();
    this.messageFrameOverrides.clear();
  }

  private applyMessageFrame(index: number): void {
    siglusApplyMessageFrame(this as unknown as SiglusDisplayMwndState, index);
  }

  private mountFrameActions(wakuIndex: number): void {
    siglusMountFrameActions(this as unknown as SiglusDisplayMwndState, wakuIndex);
  }

  setTextMode(mode: 'native' | 'dom'): void {
    if (mode === this.textMode) return;
    const selection = this.stage.ownerDocument.getSelection();
    if (selection && this.message.contains(selection.anchorNode)) selection.removeAllRanges();
    this.textMode = mode;
    this.nativeText.hidden = mode !== 'native';
    this.text.hidden = mode === 'native';
    this.updateSpeakerVisibility();
    this.stage.dataset.textMode = mode;
    this.styleMessageText();
    if (mode === 'native') {
      this.text.style.top = `${this.textMetrics.y}px`;
      this.speaker.style.top = `${this.speakerMetrics.y}px`;
    }
    this.paintMessageText();
    this.stage.focus({preventScroll: true});
  }

  private styleMessageText(): void {
    const reader = getDomTextStyle();
    const styled = reader.enabled && this.textMode === 'dom';
    const scale = styled ? reader.scale : 1;
    const natural = styled && reader.layout === 'natural';
    const pitch = this.messageTextSize + this.textMetrics.lineSpace;
    const vertical = Boolean(this.mwndLayout?.vertical);
    this.message.classList.toggle('game-glyph-slots', this.textMode === 'dom');
    for (const [element, size] of [
      [this.text, this.defaultTextSize],
      [this.speaker, this.speakerMetrics.size],
    ] as const) {
      element.dataset.fontSize = String(size);
      element.style.fontFamily = styled ? domTextFamily(reader, this.message.style.fontFamily) : '';
      element.style.fontWeight = styled && reader.weight !== null ? String(reader.weight) : '';
      element.style.fontSize = size > 0 ? `${size * scale}px` : '';
      // disc-120: anemoi 1.1.141.3 0x5f00d9..0x5f0136 stages each glyph's
      // fill, shadow, and outline from the name palette.
      const name = element === this.speaker;
      const outline = name ? this.messageColors.nameFuchi : this.messageColors.fuchi;
      const shade = name ? this.messageColors.nameShadow : this.messageColors.shadow;
      element.style.textShadow =
        styled && !reader.effects ? 'none' : siglusFontShadow(this.messageShadow, outline, shade);
    }
    this.text.style.lineHeight = natural
      ? `${this.messageTextSize * scale + Math.max(0, this.textMetrics.lineSpace)}px`
      : `${pitch}px`;
    this.text.style[vertical ? 'width' : 'height'] =
      natural && this.slideTime === undefined ? 'auto' : `${pitch * this.textMetrics.rows}px`;
    const fitClip = styled && !natural && this.slideTime === undefined;
    const rubyRoom = this.textMetrics.rubySize + this.textMetrics.rubySpace + 2;
    this.text.style.clipPath = fitClip
      ? vertical
        ? `inset(-8px ${-rubyRoom}px -8px 0)`
        : `inset(${-rubyRoom}px -8px 0 -8px)`
      : '';
    this.text.style.setProperty('--siglus-ruby-size', `${this.textMetrics.rubySize * scale}px`);
    this.text.style.setProperty(
      '--siglus-ruby-offset',
      `${(this.messageTextSize * scale) / 2 + this.textMetrics.rubySpace}px`,
    );
    if (this.messageTextSize > 0) this.alignDomText();
    this.paintMessageText();
  }

  private alignDomText(): void {
    siglusAlignDomText(this as unknown as SiglusDisplayMwndState);
  }

  private overflowSlideAllowed(
    lines?: readonly {
      cells: readonly {width: number; size?: number}[];
      indent?: number;
      width: number;
    }[],
  ): boolean {
    return siglusOverflowSlideAllowed(this as unknown as SiglusDisplayMwndState, lines);
  }

  private syncDomHangingIndent(): void {
    siglusSyncDomHangingIndent(this as unknown as SiglusDisplayMwndState);
  }

  private paintMessageText(): void {
    if (this.textMode === 'dom') {
      this.syncDomHangingIndent();
      if (this.slideTime === undefined) return;
      const vertical = this.mwndLayout?.vertical;
      const measured = vertical
        ? this.text.scrollWidth - this.text.clientWidth
        : this.text.scrollHeight - this.text.clientHeight;
      const overflow = this.overflowSlideAllowed() ? measured : 0;
      const offset = this.updateSlide(overflow);
      this.text.style.translate = vertical ? `${offset}px 0` : `0 ${-offset}px`;
      const rubyRoom = this.textMetrics.rubySize + this.textMetrics.rubySpace + 2;
      this.text.style.clipPath = vertical
        ? `inset(-8px ${offset - rubyRoom}px -8px ${-offset}px)`
        : `inset(${offset - rubyRoom}px -8px ${-offset}px -8px)`;
      return;
    }
    this.drawNativeMessage(this.nativeText);
  }

  private drawNativeMessage(canvas: HTMLCanvasElement, slideOffset?: number): void {
    siglusDrawNativeMessage(this as unknown as SiglusDisplayMwndState, canvas, slideOffset);
  }

  selectMessageWindow(index: number): void {
    siglusSelectMessageWindow(this as unknown as SiglusDisplayMessageFlowState, index);
  }

  get messageWindowLayout(): MwndLayout | undefined {
    return this.mwndLayout;
  }

  get orders(): SiglusLayerOrders {
    return this.layerOrders;
  }

  emojiSpec(index: number): EmojiSpec | undefined {
    return this.emojiTable.get(index);
  }

  get messageWindow(): number {
    return this.windowIndex;
  }

  setMessageFrame(index: number): void {
    this.applyMessageFrame(index);
  }

  messageButtonCount(window: number): number {
    return siglusMessageButtonCount(this as unknown as SiglusDisplayMwndState, window);
  }

  messageButtonPointerState(window: number, buttonId: number): number {
    return siglusMessageButtonPointerState(
      this as unknown as SiglusDisplayMwndState,
      window,
      buttonId,
    );
  }

  private messageButtonState(window: number, id: number) {
    return siglusMessageButtonState(this as unknown as SiglusDisplayMwndState, window, id);
  }

  offsetMessageButton(
    window: number,
    id: number,
    axis: 'x' | 'y',
    value: number,
    timing?: KeyframeAnimationOptions,
    kind: 'pos' | 'rep' = 'pos',
  ): void {
    siglusOffsetMessageButton(
      this as unknown as SiglusDisplayMwndState,
      window,
      id,
      axis,
      value,
      timing,
      kind,
    );
  }

  messageButtonPositionEventActive(window: number, id: number, axis: 'x' | 'y'): boolean {
    return siglusMessageButtonPositionEventActive(
      this as unknown as SiglusDisplayMwndState,
      window,
      id,
      axis,
    );
  }

  endMessageButtonPositionEvent(window: number, id: number, axis: 'x' | 'y'): void {
    siglusEndMessageButtonPositionEvent(
      this as unknown as SiglusDisplayMwndState,
      window,
      id,
      axis,
    );
  }

  setMessageButtonProperty(
    window: number,
    id: number,
    prop: 0 | 1 | 3 | 4,
    value?: number,
  ): number {
    return siglusSetMessageButtonProperty(
      this as unknown as SiglusDisplayMwndState,
      window,
      id,
      prop,
      value,
    );
  }

  private positionMessageButtons(): void {
    siglusPositionMessageButtons(this as unknown as SiglusDisplayMwndState);
  }

  async showMessageObjects(objects: Iterable<DrawObject>): Promise<void> {
    const layer = await this.drawObjects(objects, () => {}, false);
    this.messageObjects.replaceChildren(layer);
  }

  async showMessageFaces(objects: Iterable<DrawObject>): Promise<void> {
    const list = [...objects];
    this.hasMessageFaces = list.some((o) => o.visible);
    if (this.mwndLayout?.faceHideName) {
      this.updateSpeakerVisibility();
      if (this.textMode === 'native') this.paintMessageText();
    }
    const layer = await this.drawObjects(list, () => {}, false);
    this.portrait.replaceChildren(layer);
  }
  private readonly loadedFonts: FontFace[] = [];
  private readonly fontNames = new Map<string, string>();
  private unsubscribeDomTextStyle?: () => void;
  readonly fontChoices: SiglusFontChoice[] = [];

  private tableColor(index: number): string | undefined {
    if (index < 0) return undefined;
    const raw =
      this.config.get(`COLOR_TABLE.${String(index).padStart(3, '0')}`) ??
      this.config.get(`COLOR_TABLE.${index}`);
    if (!raw) return undefined;
    const m = raw.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    return m ? `rgb(${m[1]},${m[2]},${m[3]})` : undefined;
  }

  private fontFamily(name?: string): string {
    const family = name && this.fontNames.get(name.toLowerCase());
    return family ? family + ', sans-serif' : (this.loadedFonts[0]?.family ?? 'sans-serif');
  }

  setMessageFont(name?: string, bold = false, shadow = 2): void {
    this.message.style.fontFamily = this.fontFamily(name);
    this.message.style.fontWeight = bold ? 'bold' : 'normal';
    this.messageShadow = shadow;
    this.styleMessageText();
  }

  private async resource(name: string): Promise<G00Image> {
    return siglusResource(this as unknown as SiglusDisplayGraphicsState, name);
  }

  async setG00Buffer(slot: number, name?: string): Promise<void> {
    return siglusSetG00Buffer(this as unknown as SiglusDisplayGraphicsState, slot, name);
  }

  clearG00Buffers(): void {
    siglusClearG00Buffers(this as unknown as SiglusDisplayGraphicsState);
  }

  private async readG00(file: ByteSource): Promise<G00Image> {
    return siglusReadG00(this as unknown as SiglusDisplayGraphicsState, file);
  }

  private rememberGraphic(key: string, graphic: Graphic, cuts: number): void {
    siglusRememberGraphic(this as unknown as SiglusDisplayGraphicsState, key, graphic, cuts);
  }

  private rememberComposite(key: string, graphic: Graphic): void {
    siglusRememberComposite(this as unknown as SiglusDisplayGraphicsState, key, graphic);
  }

  async objectGraphic(
    name: string,
    pattern: number,
    compositeLayer = false,
  ): Promise<Graphic | undefined> {
    return siglusObjectGraphic(
      this as unknown as SiglusDisplayGraphicsState,
      name,
      pattern,
      compositeLayer,
    );
  }

  async graphicCutCount(name: string): Promise<number> {
    return siglusGraphicCutCount(this as unknown as SiglusDisplayGraphicsState, name);
  }

  private async compositeGraphic(specification: string): Promise<Graphic | undefined> {
    return siglusCompositeGraphic(this as unknown as SiglusDisplayGraphicsState, specification);
  }

  async setObjectMask(slot: number, name?: string): Promise<void> {
    return siglusSetObjectMask(this as unknown as SiglusDisplayMaskState, slot, name);
  }

  setObjectMaskOffset(slot: number, axis: 'x' | 'y', value: number): number {
    return siglusSetObjectMaskOffset(this as unknown as SiglusDisplayMaskState, slot, axis, value);
  }

  setObjectMaskEvent(slot: number, axis: 'x' | 'y', event?: ObjectIntEvent): void {
    siglusSetObjectMaskEvent(this as unknown as SiglusDisplayMaskState, slot, axis, event);
  }

  private applyObjectMask(
    element: HTMLElement,
    mask: {url?: string; x: number; y: number; xEvent?: ObjectIntEvent; yEvent?: ObjectIntEvent},
    baseOffsetX: number,
    baseOffsetY: number,
  ): void {
    siglusApplyObjectMask(
      this as unknown as SiglusDisplayMaskState,
      element,
      mask,
      baseOffsetX,
      baseOffsetY,
    );
  }

  getObjectMaskOffset(slot: number, axis: 'x' | 'y'): number {
    return siglusGetObjectMaskOffset(this as unknown as SiglusDisplayMaskState, slot, axis);
  }

  saveObjectMasks(): [number, {name?: string; x: number; y: number}][] {
    return siglusSaveObjectMasks(this as unknown as SiglusDisplayMaskState);
  }

  async restoreObjectMasks(
    saved?: readonly [number, {name?: string; x: number; y: number}][],
  ): Promise<void> {
    return siglusRestoreObjectMasks(this as unknown as SiglusDisplayMaskState, saved);
  }

  async graphic(name: string, pattern = 0): Promise<Graphic> {
    return siglusGraphic(this as unknown as SiglusDisplayGraphicsState, name, pattern);
  }

  private async prepareG00Bitmap(request: Exclude<G00WorkerRequest, Uint8Array>, area: number) {
    return siglusPrepareG00Bitmap(this as unknown as SiglusDisplayGraphicsState, request, area);
  }

  async numberGraphic(
    name: string,
    spec: NonNullable<DrawObject['number']>,
  ): Promise<Graphic | undefined> {
    return siglusNumberGraphic(this as unknown as SiglusDisplayGraphicsState, name, spec);
  }

  rectangle(
    width: number,
    height: number,
    r: number,
    g: number,
    b: number,
    alpha: number,
    x = 0,
    y = 0,
  ): Graphic {
    return siglusRectangle(width, height, r, g, b, alpha, x, y);
  }

  captureThumbnail(): string | undefined {
    return siglusCaptureThumbnail(this as unknown as SiglusDisplayGraphicsState);
  }

  private captureStage(
    x = 0,
    y = 0,
    limit?: readonly [number, number],
  ): HTMLCanvasElement | undefined {
    const webglState = this as unknown as SiglusDisplayWebGlState;
    const stageLayers = [this.layers, this.cast, this.effect, this.message, this.controls].filter(
      (layer) =>
        !!layer &&
        (layer.parentElement === this.sceneLayers || layer.parentElement === this.stageContent),
    );
    // True when any capture layer subtree carries a visible painted
    // element (canvas, button, video/image, DOM text object) above
    // the GL canvas. GL-owned sprites appear here only as hidden
    // placeholders, so a pure-GL scene takes the plain snapshot
    // fast path below; hybrid scenes composite instead of dropping
    // these overlays from PNG/BMP/thumbnail captures.
    const hasVisibleDomOverlay = (roots: readonly HTMLElement[]): boolean => {
      const visit = (element: HTMLElement, inheritedVisible: boolean): boolean => {
        const style = element.style;
        const visible =
          inheritedVisible &&
          !element.hidden &&
          style?.display !== 'none' &&
          style?.visibility !== 'hidden' &&
          style?.opacity !== '0';
        if (!visible) return false;
        const tag = element.tagName;
        if (
          (tag === 'CANVAS' &&
            (element as HTMLCanvasElement).width > 0 &&
            (element as HTMLCanvasElement).height > 0) ||
          tag === 'BUTTON' ||
          tag === 'VIDEO' ||
          tag === 'IMG' ||
          (element.dataset !== undefined && 'siglusObjectText' in element.dataset)
        )
          return true;
        for (const child of element.children ?? []) {
          if (visit(child as HTMLElement, visible)) return true;
        }
        return false;
      };
      return roots.some((root) => visit(root, true));
    };
    const glSurfaceLive = siglusWebGlSurfaceLive(webglState);
    if (glSurfaceLive && !limit && x === 0 && y === 0 && !hasVisibleDomOverlay(stageLayers)) {
      const glCanvas = siglusCaptureWebGlCanvas(webglState);
      if (glCanvas) return glCanvas;
    }
    const bounds = this.stage.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    let substitute: Parameters<typeof captureLayers>[4];
    if (
      this.textMode === 'dom' &&
      !this.message.hidden &&
      getComputedStyle(this.message).visibility !== 'hidden'
    ) {
      const image = document.createElement('canvas');
      image.width = this.nativeText.width;
      image.height = this.nativeText.height;
      this.drawNativeMessage(image, this.slideOffset);
      const message = this.message.getBoundingClientRect();
      const scale = message.height / (image.height + this.nativeTextTop);
      substitute = {
        target: this.nativeText,
        image,
        bounds: new DOMRect(
          message.left,
          message.top + this.nativeTextTop * scale,
          message.width,
          image.height * scale,
        ),
      };
    }
    const include =
      limit &&
      ((element: HTMLElement) => {
        const value =
          element === this.message || element === this.controls
            ? (this.config.get('MWND.ORDER') ?? '200')
            : element.dataset.siglusDrawOrder;
        if (value === undefined) return true;
        const order = Number(value);
        const layer = Number(element.dataset.siglusDrawLayer ?? 0);
        return order < limit[0] || (order === limit[0] && layer <= limit[1]);
      });
    // Composite capture: the GL framebuffer snapshot goes beneath
    // the visible DOM layers (honoring `limit` for the GL objects
    // too, via the filtered re-render in siglusCaptureWebGlCanvas).
    // Without a live GL surface the DOM layers carry every sprite
    // paint themselves and captureLayers keeps its black backing.
    const glBase = glSurfaceLive ? siglusCaptureWebGlCanvas(webglState, undefined, limit) : undefined;
    return captureLayers(this.width, this.height, bounds, stageLayers, substitute, x, y, include, glBase);
  }

  async capturePng(
    x: number,
    y: number,
    {limit, overlay, size}: SiglusCaptureOptions = {},
  ): Promise<Uint8Array | undefined> {
    return siglusCapturePng(this as unknown as SiglusDisplayGraphicsState, x, y, {
      limit,
      overlay,
      size,
    });
  }

  async capturedGraphic(bytes: Uint8Array, bmp = false): Promise<Graphic> {
    return siglusCapturedGraphic(bytes, bmp);
  }

  async looseGraphic(filename: string): Promise<Graphic | undefined> {
    return siglusLooseGraphic(this as unknown as SiglusDisplayGraphicsState, filename);
  }

  async numberedLooseGraphic(
    stem: string,
  ): Promise<{filename: string; graphic: Graphic} | undefined> {
    return siglusNumberedLooseGraphic(this as unknown as SiglusDisplayGraphicsState, stem);
  }

  async captureBmp(png: Uint8Array, flags: readonly number[]): Promise<Uint8Array> {
    return siglusCaptureBmp(this as unknown as SiglusDisplayGraphicsState, png, flags);
  }

  async savedThumbnail(url: string): Promise<Graphic> {
    return siglusSavedThumbnail(url);
  }

  graphicPixelChannel(graphic: Graphic, x: number, y: number, channel: 0 | 1 | 2 | 3): number {
    return siglusGraphicPixelChannel(
      this as unknown as SiglusDisplayGraphicsState,
      graphic,
      x,
      y,
      channel,
    );
  }

  graphicAlpha(graphic: Graphic, x: number, y: number): number {
    return siglusGraphicAlpha(this as unknown as SiglusDisplayGraphicsState, graphic, x, y);
  }

  private node(graphic: Graphic, readFrequently = false): HTMLCanvasElement {
    return siglusNode(graphic, readFrequently);
  }

  private buttonHitPath(frame: Graphic, canvas: HTMLCanvasElement, object: DrawObject): string {
    return siglusDisplayButtonHitPath(
      this as unknown as SiglusDisplayInputState,
      frame,
      canvas,
      object,
    );
  }

  private selectionLayer?: HTMLElement;

  async loadMaskWipe(
    name: string,
    softness: number,
    reverse = false,
  ): Promise<CustomMaskWipe | undefined> {
    const key = `${name.toLowerCase()}|${softness}|${reverse ? 1 : 0}`;
    const cached = this.maskWipeCache.get(key);
    if (cached) {
      this.maskWipeCache.delete(key);
      this.maskWipeCache.set(key, cached);
      return cached;
    }
    const path = `g00/${name.toLowerCase()}.g00`;
    if (!this.files.has(path)) return undefined;
    const image = await this.resource(name);
    let result: CustomMaskWipe;
    if (image.type === 3) {
      const graphic = await this.graphic(name, 0);
      const canvas = document.createElement('canvas');
      canvas.width = graphic.width;
      canvas.height = graphic.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(graphic.image, 0, 0);
      const rgba = ctx.getImageData(0, 0, graphic.width, graphic.height).data;
      const values = new Uint8Array(graphic.width * graphic.height);
      for (let i = 0; i < values.length; i++) {
        const luma = Math.round(
          (rgba[i * 4]! * 77 + rgba[i * 4 + 1]! * 150 + rgba[i * 4 + 2]! * 29) / 256,
        );
        values[i] = reverse ? 255 - luma : luma;
      }
      result = {softness, width: graphic.width, height: graphic.height, values};
    } else {
      const frame = image.frame(0);
      result = {
        softness,
        width: frame.width,
        height: frame.height,
        values: g00MaskValues(frame.bgra, frame.width, frame.height, reverse),
      };
    }
    this.maskWipeCache.set(key, result);
    if (this.maskWipeCache.size > 32) {
      this.maskWipeCache.delete(this.maskWipeCache.keys().next().value!);
    }
    return result;
  }

  selectionInputReady(): boolean {
    return siglusSelectionInputReady(this as unknown as SiglusDisplayUiState);
  }

  clearSelectionButtons(): void {
    siglusClearSelectionButtons(this as unknown as SiglusDisplayUiState);
  }

  async finishSelectionButtons(chosenIndex: number, animate = true): Promise<void> {
    return siglusFinishSelectionButtons(
      this as unknown as SiglusDisplayUiState,
      chosenIndex,
      animate,
    );
  }

  async showSelectionButtons(
    call: SelbtnCall,
    onChoose: (index: number) => void,
    onHover?: () => void,
    animate = true,
  ): Promise<void> {
    return siglusShowSelectionButtons(
      this as unknown as SiglusDisplayUiState,
      call,
      onChoose,
      onHover,
      animate,
    );
  }

  async show(
    objects: Iterable<DrawObject>,
    duration: number,
    button: (target: NonNullable<DrawObject['button']>) => void,
    fan?: WipeSpec,
    speedMode = 0,
    startTime = 0,
  ): Promise<void> {
    const list = Array.isArray(objects) ? objects : [...objects];
    // Live GPU wipe candidate: siglusReplaceLayer consumes this
    // stash at the transition mount and composites the wipe on the
    // WebGL2 canvas (outgoing page already presented into the back
    // FBO). A DOM wipe animation/stub already owning the stage, a
    // failed/disposed presenter, or a zero duration keeps the DOM
    // transition exactly as before.
    let wipeRequest: SiglusWebGlWipeRequest | undefined;
    const wipeCountBefore =
      (this as unknown as SiglusDisplayWebGlState).webglWipeCount ?? 0;
    if (
      this.webglPresenter &&
      !this.webglDisposed &&
      !this.webglFailed &&
      duration > 0 &&
      startTime < duration &&
      !this.wipe &&
      !this.wipeAnimations?.length
    ) {
      wipeRequest = {
        objects: list,
        ...(this.webglBackground ? {background: this.webglBackground} : {}),
        duration,
        source: siglusWebGlWipeSourceForStageSpec(fan) ?? {kind: 'crossfade'},
        speedMode,
        startTime,
        signal: this.signal,
      };
      this.webglWipeRequest = wipeRequest;
    }
    try {
      await siglusShow(
        this as unknown as SiglusDisplayCompositorState,
        list,
        duration,
        button,
        fan,
        speedMode,
        startTime,
      );
    } finally {
      if (wipeRequest && this.webglWipeRequest === wipeRequest) {
        this.webglWipeRequest = undefined;
      }
    }
    if (this.webglPresenter) {
      const webglState = this as unknown as SiglusDisplayWebGlState;
      // A GPU wipe that ran settles on its latest incoming objects
      // (a mid-wipe refreshObjects may have replaced them): present
      // those instead of reverting to the show() list.
      const settledOnWipeObjects =
        wipeRequest !== undefined &&
        (webglState.webglWipeCount ?? 0) > wipeCountBefore &&
        this.webglObjects;
      siglusPresentWebGlScene(webglState, settledOnWipeObjects ? this.webglObjects! : list);
    }
  }

  async refreshObjects(
    objects: Iterable<DrawObject>,
    button: (target: NonNullable<DrawObject['button']>) => void,
  ): Promise<void> {
    if (this.pendingWipeMount) await this.pendingWipeMount;
    const list = Array.isArray(objects) ? objects : [...objects];
    const wipingLayer =
      (this.wipe?.playState === 'running' || !!this.webglWipe) && this.activeWipeLayer?.isConnected
        ? this.activeWipeLayer
        : undefined;
    if (wipingLayer) {
      // Update the incoming wipe layer in place so non-blocking (wait=0) wipes
      // keep running smoothly while front-stage objects animate.
      const rGen = ++this.refreshGeneration;
      const redraw = new LayerRedraw(wipingLayer);
      const next = await this.drawObjects(list, button, false, 'stage', redraw);
      if (rGen !== this.refreshGeneration || !wipingLayer.isConnected) return;
      this.preserveStageFocus(() => {
        for (const child of wipingLayer.children) (child as HTMLElement).inert = true;
        redraw.commit();
        wipingLayer.replaceChildren(...next.children);
      });
      this.objectLayer = wipingLayer;
      this.refreshRangedEffects?.();
      this.syncHoverAfterDomUpdate();
      if (this.webglPresenter) {
        siglusPresentWebGlScene(this as unknown as SiglusDisplayWebGlState, list);
      }
      return;
    }
    const layer = this.objectLayer;
    if (!layer?.isConnected) return;
    const generation = ++this.stageGeneration;
    const redraw = new LayerRedraw(layer);
    const next = await this.drawObjects(list, button, false, 'stage', redraw);
    if (generation !== this.stageGeneration) return;
    this.signal.throwIfAborted();
    redraw.commit();
    await this.replaceLayer(next, 0);
    if (generation !== this.stageGeneration) return;
    this.objectLayer = next;
    if (this.webglPresenter) {
      siglusPresentWebGlScene(this as unknown as SiglusDisplayWebGlState, list);
    }
  }

  updateStageObjectPositions(moved: ReadonlySet<DrawObject>): boolean | Promise<boolean> {
    if (this.wipe || this.castTransition) return false;
    return this.updateLayerObjectPositions(this.objectLayer, moved);
  }

  updateSystemObjectPositions(
    moved: ReadonlySet<DrawObject>,
    front = false,
  ): boolean | Promise<boolean> {
    if (this.wipe) return false;
    const container = front ? this.systemFrontLayer : this.systemLayer;
    if (container.childElementCount !== 1) return false;
    return this.updateLayerObjectPositions(
      container.firstElementChild as HTMLElement | null,
      moved,
    );
  }

  private updateLayerObjectPositions(
    layer: HTMLElement | null | undefined,
    moved: ReadonlySet<DrawObject>,
  ): boolean | Promise<boolean> {
    const result = siglusUpdateLayerObjectPositions(
      this as unknown as SiglusDisplayObjectRenderState,
      layer,
      moved,
    );
    if (result) {
      for (const object of moved) {
        if (!object.button && !object.children?.size) continue;
        this.syncHoverAfterDomUpdate();
        break;
      }
      if (this.webglPresenter && this.webglObjects) {
        // Position-patch mutation: DOM elements moved in place, so the
        // GL canvas (which hides the DOM sprites it drew) must
        // re-present; the dirty-driven loop re-evaluates from there.
        const present = (): void => {
          if (this.webglPresenter && this.webglObjects) {
            siglusPresentWebGlScene(
              this as unknown as SiglusDisplayWebGlState,
              this.webglObjects,
            );
          }
        };
        if (result === true) present();
        else void (result as Promise<boolean>).then((ok) => ok && present());
      }
    }
    return result;
  }

  private async preloadObjectGraphics(objects: Iterable<DrawObject>): Promise<void> {
    return siglusPreloadObjectGraphics(
      this as unknown as SiglusDisplayCompositorState,
      objects,
    );
  }

  private async drawObjects(
    objects: Iterable<DrawObject>,
    button: (target: NonNullable<DrawObject['button']>) => void,
    animate = true,
    layerScope: 'stage' | 'system' | 'systemFront' = 'stage',
    redraw?: SiglusLayerRedraw,
  ): Promise<HTMLElement> {
    return siglusDrawObjects(
      this as unknown as SiglusDisplayCompositorState,
      objects,
      button,
      animate,
      layerScope,
      redraw,
    );
  }

  private applyObjectClip(
    element: HTMLElement,
    object: DrawObject,
    key: 'dstClip' | 'sourceClip',
    bounds: readonly [number, number, number, number],
    width: number,
    height: number,
  ): void {
    siglusApplyObjectClip(
      this as unknown as SiglusDisplayObjectRenderState,
      element,
      object,
      key,
      bounds,
      width,
      height,
    );
  }

  private destinationClipLayer(
    object: DrawObject,
    origin: readonly [number, number],
  ): {viewport: HTMLElement; content: HTMLElement} | undefined {
    return siglusDestinationClipLayer(
      this as unknown as SiglusDisplayObjectRenderState,
      object,
      origin,
    );
  }

  private async appendObjects(
    parent: HTMLElement,
    objects: Iterable<DrawObject>,
    button: (target: NonNullable<DrawObject['button']>) => void,
    animate: boolean,
    parentOpacity: readonly string[] = [],
    isRootStage = false,
    parentOrigin: readonly [number, number] = [0, 0],
    layerScope: 'stage' | 'system' | 'systemFront' = 'stage',
    redraw?: SiglusLayerRedraw,
  ): Promise<void> {
    return siglusAppendObjects(
      this as unknown as SiglusDisplayCompositorState,
      parent,
      objects,
      button,
      animate,
      parentOpacity,
      isRootStage,
      parentOrigin,
      layerScope,
      redraw,
    );
  }

  private applyLeafOpacity(
    element: HTMLElement,
    object: DrawObject,
    animate: boolean,
    parentOpacity: readonly string[],
  ): void {
    siglusApplyLeafOpacity(
      this as unknown as SiglusDisplayObjectRenderState,
      element,
      object,
      animate,
      parentOpacity,
    );
  }

  private applyObjectOpacity(
    element: HTMLElement,
    object: DrawObject,
    animate: boolean,
    property: string,
  ): void {
    siglusApplyObjectOpacity(
      this as unknown as SiglusDisplayObjectRenderState,
      element,
      object,
      animate,
      property,
    );
  }

  private async appendChildren(
    parent: HTMLElement,
    object: DrawObject,
    button: (target: NonNullable<DrawObject['button']>) => void,
    animate: boolean,
    parentOpacity: readonly string[],
    parentOrigin: readonly [number, number] = [0, 0],
    layerScope: 'stage' | 'system' | 'systemFront' = 'stage',
    redraw?: SiglusLayerRedraw,
  ): Promise<HTMLElement> {
    return siglusAppendChildren(
      this as unknown as SiglusDisplayCompositorState,
      parent,
      object,
      button,
      animate,
      parentOpacity,
      parentOrigin,
      layerScope,
      redraw,
    );
  }

  private applyObjectPosition(
    element: HTMLElement,
    object: DrawObject,
    originX = 0,
    originY = 0,
  ): void {
    siglusApplyObjectPosition(
      this as unknown as SiglusDisplayObjectRenderState,
      element,
      object,
      originX,
      originY,
    );
  }

  private colorFilterUrl(key: string, setup: (filter: SVGFilterElement) => void): string {
    return siglusColorFilterUrl(this as unknown as SiglusDisplayMaskState, key, setup);
  }

  private appendColorMatrix(filter: SVGFilterElement, matrix: string): void {
    siglusAppendColorMatrix(filter, matrix);
  }

  private reverseSubtractFilterUrl(): string {
    return siglusReverseSubtractFilterUrl(this as unknown as SiglusDisplayMaskState);
  }

  private toneCurveFilterUrl(index: number): string | undefined {
    return siglusToneCurveFilterUrl(this as unknown as SiglusDisplayMaskState, index);
  }

  private applyObjectScale(
    element: HTMLElement,
    object: DrawObject,
    origin: readonly [number, number],
  ): void {
    siglusApplyObjectScale(
      this as unknown as SiglusDisplayObjectRenderState,
      element,
      object,
      origin,
    );
  }

  finishWipe(): boolean {
    const finished = siglusFinishWipe(this as unknown as SiglusDisplayStageState);
    if (this.webglPresenter && this.webglObjects) {
      siglusPresentWebGlScene(this as unknown as SiglusDisplayWebGlState, this.webglObjects);
    }
    return finished;
  }

  private async replaceLayer(
    next: HTMLElement,
    duration: number,
    fan?: WipeSpec,
    speedMode = 0,
    startTime = 0,
    onWipeMounted?: () => void,
  ): Promise<void> {
    return siglusReplaceLayer(
      this as unknown as SiglusDisplayStageState,
      next,
      duration,
      fan,
      speedMode,
      startTime,
      onWipeMounted,
    );
  }

  private async animateFanWipe(
    layer: HTMLElement,
    duration: number,
    fan: WipeSpec,
    speedMode = 0,
    startTime = 0,
  ): Promise<void> {
    return siglusAnimateFanWipe(
      this as unknown as SiglusDisplayStageState,
      layer,
      duration,
      fan,
      speedMode,
      startTime,
    );
  }

  async setBackground(
    name: string,
    duration: number,
    pan?: BackgroundPan,
    clearCast = false,
    coversScene = false,
  ): Promise<void> {
    // Live GPU wipe candidate (see show()): the incoming background
    // graphic is decoded up front so siglusReplaceLayer can capture
    // the front page synchronously at the mount. A pan (not modelled
    // by the GL background quad), a DOM wipe already owning the
    // stage, or an unloadable graphic keeps the DOM transition.
    let wipeRequest: SiglusWebGlWipeRequest | undefined;
    if (
      this.webglPresenter &&
      !this.webglDisposed &&
      !this.webglFailed &&
      duration > 0 &&
      !pan &&
      !this.wipe &&
      !this.wipeAnimations?.length
    ) {
      try {
        const graphic = await this.graphic(name, 0);
        wipeRequest = {
          objects: this.webglObjects ?? [],
          background: {name, graphic},
          duration,
          source: siglusWebGlWipeSourceForStageSpec(undefined) ?? {kind: 'crossfade'},
          signal: this.signal,
        };
        this.webglWipeRequest = wipeRequest;
      } catch {
        wipeRequest = undefined;
      }
    }
    try {
      await siglusSetBackground(
        this as unknown as SiglusDisplayStageState,
        name,
        duration,
        pan,
        clearCast,
        coversScene,
      );
    } finally {
      if (wipeRequest && this.webglWipeRequest === wipeRequest) {
        this.webglWipeRequest = undefined;
      }
    }
    if (!this.webglPresenter) return;
    try {
      const graphic = await this.graphic(name, 0);
      this.webglBackground = {name, graphic};
    } catch {
      this.webglBackground = undefined;
    }
    siglusPresentWebGlScene(
      this as unknown as SiglusDisplayWebGlState,
      this.webglObjects ?? [],
    );
  }

  private async backgroundLayer(
    background: SiglusBackground,
    duration: number,
  ): Promise<HTMLElement> {
    return siglusBackgroundLayer(this as unknown as SiglusDisplayStageState, background, duration);
  }

  async showCast(
    sprites: readonly ({name: string; costume: string} & Partial<SiglusCastPlacement>)[],
    duration: number,
    publish = false,
    backdrop?: SiglusBackground,
  ): Promise<void> {
    return siglusShowCast(
      this as unknown as SiglusDisplayStageState,
      sprites,
      duration,
      publish,
      backdrop,
    );
  }

  setTextSize(size?: number): void {
    // Native MWND size op (0x554cae) writes the active text layer's size,
    // affecting subsequent glyphs only — existing glyphs keep the size
    // recorded at append time (fragment.size), so no container restyle.
    this.messageTextSize = size ?? this.defaultTextSize;
  }

  // MWND op84 (0x554c3c): set the active layer pen offset (+0xe8/+0xec)
  // added to the pen state at layout (0x5ee8a5); al0 restores the layer
  // defaults (+0x10/+0x14, modeled as the current window text base).
  setMwndPenOffset(x: number, y: number): void {
    this.mwndPenOffset = {x: x | 0, y: y | 0};
  }

  private currentPenShift(): {x: number; y: number} {
    const o = this.mwndPenOffset ?? {x: this.textMetrics.x, y: this.textMetrics.y};
    return {x: o.x - this.textMetrics.x, y: o.y - this.textMetrics.y};
  }

  resetMwndPenOffset(): void {
    this.mwndPenOffset = {x: this.textMetrics.x, y: this.textMetrics.y};
  }

  // MWND op86 (0x554dd8 -> leaf 0x5ea0d0): layer tuple +0x194..+0x1a0 with
  // flag byte +0x1a7. Consumers (rect computation at 0x5e8830) not yet
  // mirrored in TS layout — storage/routing only for now.
  setMwndLayerTuple(values: readonly number[]): void {
    this.mwndLayerTuple = {
      values: [values[0]! | 0, values[1]! | 0, values[2]! | 0, values[3]! | 0],
      enabled: true,
    };
  }

  clearMwndLayerTupleFlag(): void {
    this.mwndLayerTuple.enabled = false;
  }

  centerText(center: boolean): void {
    this.text.style.textAlign = center ? 'center' : '';
    this.paintMessageText();
  }

  setMessageSlide(time?: number): void {
    this.slideTime = time;
    if (time === undefined) this.resetSlide();
    this.text.toggleAttribute('data-siglus-slide', time !== undefined);
    this.styleMessageText();
  }

  finishMessageSlide(): void {
    if (this.slideTime === undefined || this.slideOffset === this.slideTarget) return;
    this.slideStarted = -Infinity;
    this.paintMessageText();
  }

  private updateSlide(overflow: number): number {
    if (this.slideTime === undefined) return 0;
    const now = performance.now();
    const target = Math.max(0, overflow);
    if (target !== this.slideTarget) {
      this.slideOrigin = this.slideOffset;
      this.slideTarget = target;
      this.slideStarted = now;
    }
    const progress =
      this.slideTime > 0 ? Math.min(1, (now - this.slideStarted) / this.slideTime) : 1;
    this.slideOffset = this.slideOrigin + (target - this.slideOrigin) * progress;
    if (progress < 1 && this.slideOffset !== target && !this.slideFrame)
      this.slideFrame = requestAnimationFrame(() => {
        this.slideFrame = 0;
        this.paintMessageText();
      });
    return this.slideOffset;
  }

  private resetSlide(): void {
    cancelAnimationFrame(this.slideFrame);
    this.slideFrame = this.slideOffset = this.slideTarget = this.slideOrigin = 0;
    this.text.style.translate = '';
    this.text.style.clipPath = '';
  }

  async autosaveNotice(): Promise<void> {
    const graphic = await this.graphic('__sys_mw_info00', 1);
    const node = this.node(graphic);
    node.style.left = `${1678 + graphic.x}px`;
    node.style.top = `${783 + graphic.y}px`;
    this.stage.append(node);
    node.animate(
      [
        {opacity: 0, offset: 0, easing: eventEasing(2)},
        {opacity: 1, offset: 0.12},
        {opacity: 1, offset: 0.32, easing: eventEasing(2)},
        {opacity: 0, offset: 0.44},
        {opacity: 0, offset: 1},
      ],
      {duration: 2500, fill: 'both'},
    );
    const animation = node.animate(
      [
        {translate: '0px', offset: 0, easing: eventEasing(2)},
        {translate: '-50px', offset: 0.2},
        {translate: '-50px', offset: 0.8, easing: eventEasing(2)},
        {translate: '0px', offset: 1},
      ],
      {duration: 2500},
    );
    void animation.finished.then(
      () => node.remove(),
      () => node.remove(),
    );
  }

  private async weatherLayer(object: DrawObject): Promise<HTMLElement | undefined> {
    return siglusWeatherLayer(this as unknown as SiglusDisplayStageState, object);
  }

  private async objectGanLayer(object: DrawObject): Promise<HTMLElement | undefined> {
    return siglusObjectGanLayer(this as unknown as SiglusDisplayStageState, object);
  }

  private async ganAnimation(checkpoint: SiglusGanCheckpoint): Promise<SiglusGanLayer> {
    return siglusGanAnimation(this as unknown as SiglusDisplayStageState, checkpoint);
  }

  get hasStageEffectChanges(): boolean {
    return this.pendingEffects.size > 0;
  }

  async stageGan(checkpoint: SiglusGanCheckpoint): Promise<void> {
    return siglusStageGan(this as unknown as SiglusDisplayStageState, checkpoint);
  }

  private async loadMovie(name: string, loop: boolean): Promise<SiglusOmvPlayback> {
    return siglusLoadMovie(this as unknown as SiglusDisplayStageState, name, loop);
  }

  async preloadMovie(name: string, loop: boolean): Promise<void> {
    return siglusPreloadMovie(this as unknown as SiglusDisplayStageState, name, loop);
  }

  clearPreloadedMovie(): void {
    siglusClearPreloadedMovie(this as unknown as SiglusDisplayStageState);
  }

  async openMovie(name: string, loop: boolean): Promise<SiglusOmvPlayback> {
    return siglusOpenMovie(this as unknown as SiglusDisplayStageState, name, loop);
  }

  async stageMovieEffect(checkpoint: SiglusMovieEffectCheckpoint): Promise<void> {
    return siglusStageMovieEffect(this as unknown as SiglusDisplayStageState, checkpoint);
  }

  stageRectangleEffect(checkpoint: SiglusRectangleEffectCheckpoint): void {
    siglusStageRectangleEffect(this as unknown as SiglusDisplayStageState, checkpoint);
  }

  fadeStageEffects(): void {
    siglusFadeStageEffects(this as unknown as SiglusDisplayStageState);
  }

  retireStageEffects(first: number, count: number): void {
    siglusRetireStageEffects(this as unknown as SiglusDisplayStageState, first, count);
  }

  async loadStageEffects(
    gans: readonly SiglusGanCheckpoint[],
    movies: readonly SiglusMovieEffectCheckpoint[],
    rectangles: readonly SiglusRectangleEffectCheckpoint[],
  ): Promise<void> {
    return siglusLoadStageEffects(
      this as unknown as SiglusDisplayStageState,
      gans,
      movies,
      rectangles,
    );
  }

  get sceneCovered(): boolean {
    return this.background?.hasAttribute('data-siglus-scene-cover') ?? false;
  }

  saveRectangleEffects(): SiglusRectangleEffectCheckpoint[] | undefined {
    return siglusSaveRectangleEffects(this as unknown as SiglusDisplayStageState);
  }

  saveMovieEffects(): SiglusMovieEffectCheckpoint[] | undefined {
    return siglusSaveMovieEffects(this as unknown as SiglusDisplayStageState);
  }

  saveGans(): SiglusGanCheckpoint[] | undefined {
    return siglusSaveGans(this as unknown as SiglusDisplayStageState);
  }

  private applyStageEffectChanges(incoming: HTMLElement, outgoing?: HTMLElement): void {
    siglusApplyStageEffectChanges(this as unknown as SiglusDisplayStageState, incoming, outgoing);
  }

  private removeStageEffect(effect: StageEffect): void {
    siglusRemoveStageEffect(this as unknown as SiglusDisplayStageState, effect);
  }

  private clearStageEffects(): void {
    siglusClearStageEffects(this as unknown as SiglusDisplayStageState);
  }

  private placeStageRectangles(page: HTMLElement, cast?: HTMLElement): void {
    siglusPlaceStageRectangles(this as unknown as SiglusDisplayStageState, page, cast);
  }

  private copyStageLayer(layer: HTMLElement): HTMLElement {
    return siglusCopyStageLayer(this as unknown as SiglusDisplayStageState, layer);
  }

  private async finishCastTransition(): Promise<void> {
    return siglusFinishCastTransition(this as unknown as SiglusDisplayStageState);
  }

  private async presentStage(
    next: HTMLElement,
    characters: readonly Element[],
    duration: number,
    fan?: WipeSpec,
    speedMode = 0,
    startTime = 0,
  ): Promise<void> {
    return siglusPresentStage(
      this as unknown as SiglusDisplayStageState,
      next,
      characters,
      duration,
      fan,
      speedMode,
      startTime,
    );
  }

  private shakeAnimation?: Animation;

  private readonly quakes = new Map<string, SiglusQuakeEntry>();

  private animateQuake(
    slot: number,
    duration: number,
    displacement: (elapsed: number) => readonly [number, number],
    container = 'screen',
    ending = false,
  ): void {
    siglusAnimateQuake(
      this as unknown as SiglusDisplayQuakeState,
      slot,
      duration,
      displacement,
      container,
      ending,
    );
    // A custom displacement has no GPU spec: the dirty present
    // resolves it as unsupported and falls back to the DOM surface.
    siglusMarkWebGlQuakesDirty(this as unknown as SiglusDisplayWebGlState);
  }

  startQuake(
    slot: number,
    period: number,
    cycles: number,
    decayCycles: number,
    power: number,
    direction: readonly [number, number],
    centered = false,
    shakeAll = false,
    container = 'screen',
  ): number {
    const duration = siglusStartQuake(
      this as unknown as SiglusDisplayQuakeState,
      slot,
      period,
      cycles,
      decayCycles,
      power,
      direction,
      centered,
      shakeAll,
      container,
    );
    // Re-present immediately: the spec-carrying entry shakes in the
    // shader from this frame and starts the 60 Hz dirty loop.
    siglusMarkWebGlQuakesDirty(this as unknown as SiglusDisplayWebGlState);
    return duration;
  }

  startZoomQuake(
    slot: number,
    period: number,
    cycles: number,
    decayCycles: number,
    power: number,
    centerX: number,
    centerY: number,
    shakeAll = false,
    container = 'screen',
  ): number {
    const duration = siglusStartZoomQuake(
      this as unknown as SiglusDisplayQuakeState,
      slot,
      period,
      cycles,
      decayCycles,
      power,
      centerX,
      centerY,
      shakeAll,
      container,
    );
    siglusMarkWebGlQuakesDirty(this as unknown as SiglusDisplayWebGlState);
    return duration;
  }

  /** Plays a `SHAKE.NNN` step pattern `(dx, dy, ms)` via the stage quake channel. */
  startShakeSteps(slot: number, steps: readonly (readonly [number, number, number])[]): number {
    const duration = siglusStartShakeSteps(
      this as unknown as SiglusDisplayQuakeState,
      slot,
      steps,
    );
    siglusMarkWebGlQuakesDirty(this as unknown as SiglusDisplayWebGlState);
    return duration;
  }

  isQuakeActive(slot: number, container = 'screen'): boolean {
    return siglusIsQuakeActive(this as unknown as SiglusDisplayQuakeState, slot, container);
  }

  /** Native op 9 (0x54eaed): 0 inactive, 2 infinite-active, 1 finite-active. */
  quakeCheck(slot: number, container = 'screen'): number {
    return siglusQuakeCheck(this as unknown as SiglusDisplayQuakeState, slot, container);
  }

  quakeRemainingMs(slot: number, container = 'screen'): number {
    return siglusQuakeRemainingMs(this as unknown as SiglusDisplayQuakeState, slot, container);
  }

  endShake(slot: number, duration: number, container = 'screen'): void {
    siglusEndShake(this as unknown as SiglusDisplayQuakeState, slot, duration, container);
    // An ending fade re-presents with its end spec; a zero-duration
    // end (cancel) presents the settled identity frame and stops.
    siglusMarkWebGlQuakesDirty(this as unknown as SiglusDisplayWebGlState);
  }

  /** Cancel every live quake animation and entry (display-quake.ts). */
  clearQuakes(): void {
    siglusClearQuakes(this as unknown as SiglusDisplayQuakeState);
    siglusMarkWebGlQuakesDirty(this as unknown as SiglusDisplayWebGlState);
  }

  /** Cancel only EXCALL-container quakes on EXCALL alloc/free (0x5cb710). */
  clearExcallQuakes(): void {
    siglusClearExcallQuakes(this as unknown as SiglusDisplayQuakeState);
    siglusMarkWebGlQuakesDirty(this as unknown as SiglusDisplayWebGlState);
  }

  /** Snapshot live quakes for a save checkpoint (display-quake.ts). */
  saveQuakes(): SiglusQuakeCheckpoint[] | undefined {
    return siglusSaveQuakes(this as unknown as SiglusDisplayQuakeState, this.presenterNow());
  }

  /** Rebuild saved quakes on the restored page (display-quake.ts). */
  restoreQuakes(saved: readonly SiglusQuakeCheckpoint[] | undefined): void {
    siglusRestoreQuakes(
      this as unknown as SiglusDisplayQuakeState,
      saved,
      this.presenterNow(),
    );
    siglusMarkWebGlQuakesDirty(this as unknown as SiglusDisplayWebGlState);
  }

  shake(strength: number): void {
    siglusShake(this as unknown as SiglusDisplayQuakeState, strength);
  }

  dizzy(delay: number, strength: number): void {
    siglusDizzy(this as unknown as SiglusDisplayQuakeState, delay, strength);
  }

  endEffect(): void {
    siglusEndEffect(this as unknown as SiglusDisplayQuakeState);
  }

  endLayerEffects(): void {
    siglusEndLayerEffects(this as unknown as SiglusDisplayQuakeState);
  }

  repPosition(x: number, y: number): void {
    this.messagePosition = x || y ? [x, y] : undefined;
    const translate = `${x}px ${y}px`;
    this.message.style.translate = translate;
    if (this.controls?.style) this.controls.style.translate = translate;
  }

  async face(code: string, costume = '01'): Promise<void> {
    const [actor, pose, expression] = code.match(/../g) ?? [];
    const body = await this.graphic(`bs2_${actor}${costume}${pose}01`);
    const face = await this.spriteFace('bs2_', actor!, pose!, expression!);
    const composite = document.createElement('div');
    composite.style.cssText =
      'position:absolute;left:100px;top:100px;transform:scale(.7);transform-origin:0 0';
    for (const graphic of [body, face])
      composite.append(this.node({...graphic, x: -graphic.centerX, y: -graphic.centerY}));
    this.portrait.replaceChildren(composite);
    this.currentFace = code;
    this.currentFaceCostume = costume;
  }

  async preloadPortrait(code: string): Promise<void> {
    const parts = /^([a-z][a-z0-9])(\d\d)(\d\d)$/i.exec(code);
    if (parts) await this.spriteFace('bs2_', parts[1]!, parts[2]!, parts[3]!);
  }

  async preloadGraphic(name: string, pattern: number): Promise<void> {
    if (isCompositeGraphic(name) && parseSiglusCompositeSpec(name).layers.length > 4) return;
    await this.objectGraphic(name, pattern);
  }

  async preloadSharedCastGraphics(literals: readonly string[]): Promise<void> {
    for (const literal of literals) {
      if (this.signal.aborted || this.sharedCastGraphics.size === 4) break;
      const name = literal.toLowerCase();
      const file = this.files.get(`g00/${name}.g00`);
      if (!file || file.size > 512 * 1024 || this.sharedCastGraphics.has(file)) continue;
      // Keep compressed bytes for the lifetime of the player. Intro and menu
      // graphics can evict a decoded entry before the scenario uses it.
      const bytes = file.read(0, file.size, this.signal);
      this.sharedCastGraphics.set(file, bytes);
      try {
        await bytes;
      } catch {
        this.sharedCastGraphics.delete(file);
      }
    }
  }

  private castAtlasNames(code: string, direction = 4) {
    return siglusCastAtlasNames(this as unknown as SiglusDisplayMessageFlowState, code, direction);
  }

  async preloadCastFaces(codes: readonly string[], signal?: AbortSignal): Promise<void> {
    return siglusPreloadCastFaces(
      this as unknown as SiglusDisplayMessageFlowState,
      codes,
      signal,
    );
  }

  private rememberCastAtlasBytes(file: ByteSource, bytes: Promise<Uint8Array>): void {
    siglusRememberCastAtlasBytes(this as unknown as SiglusDisplayMessageFlowState, file, bytes);
  }

  warmSceneCastAtlases(literals: readonly string[], index = 0, canWarm?: () => boolean): void {
    siglusWarmSceneCastAtlases(
      this as unknown as SiglusDisplayMessageFlowState,
      literals,
      index,
      canWarm,
    );
  }

  private spriteFace(prefix: string, actor: string, pose: string, expression: string) {
    const specific = `${prefix}${actor}_f${pose.charAt(0)}1_${expression}`;
    const generic = `${prefix}${actor}_f01_${expression}`;
    return this.graphic(this.files.has(`g00/${specific}.g00`) ? specific : generic);
  }

  name(value: string, emitInline = true): void {
    this.currentName = value;
    this.updateSpeakerVisibility();
    if (this.mwndLayout?.nameDispMode === 2) {
      this.speaker.textContent = '';
      if (emitInline && value) {
        const formatted = this.mwndLayout.nameBracket ? `【${value}】` : value;
        this.append(this.mwndLayout.nameNewline ? `${formatted}\n` : formatted);
      } else {
        this.paintMessageText();
      }
      return;
    }
    this.speaker.textContent = value;
    this.paintMessageText();
  }

  private hasSeparateSpeaker(): boolean {
    return Boolean(
      this.currentName &&
      this.speakerMetrics.size > 0 &&
      this.mwndLayout?.nameDispMode !== 2 &&
      !(this.mwndLayout?.faceHideName && this.hasMessageFaces),
    );
  }

  private mountNameplate(index: number): void {
    const asset = this.wakuAssets.get(index);
    this.nameplateFilter = asset?.filterFrame ? this.node(asset.filterFrame) : undefined;
    this.nameplateFrame = asset?.wakuFrame ? this.node(asset.wakuFrame) : undefined;
    this.nameplate.replaceChildren(
      ...[this.nameplateFilter, this.nameplateFrame].filter(
        (layer): layer is HTMLCanvasElement => layer !== undefined,
      ),
    );
    if (this.nameplateFilter && asset?.filterFrame)
      this.paintMessageFilter(
        asset.config,
        this.nameplateFilter,
        asset.filterFrame,
        this.lastFilterColor,
      );
  }

  private updateSpeakerVisibility(): void {
    const visible = this.hasSeparateSpeaker();
    this.speaker.hidden = !visible || this.textMode === 'native';
    const layout = this.mwndLayout;
    const asset = this.wakuAssets.get(layout?.nameWakuNo ?? -1);
    this.nameplate.hidden = !(visible && asset && (this.nameplateFilter || this.nameplateFrame));
    if (!visible || !asset || !layout) return;

    // disc-118: anemoi 1.1.141.3 0x5ea7c0 and 0x5e8733..0x5e8858
    // align the WAKU rectangle at NAME_WINDOW_POS, before applying text offsets.
    const [x, y] = layout.nameWindowPos;
    const [width] = layout.nameWindowSize;
    let left = computeAlignedNameLeft(x, layout.nameAlign, width);
    let top = y;
    if (layout.nameExtendType === 1) {
      const context = this.nativeText.getContext('2d')!;
      context.save();
      context.font = `${this.message.style.fontWeight || 'normal'} ${layout.nameMojiSize}px ${this.message.style.fontFamily || 'sans-serif'}`;
      const textWidth = Math.round(context.measureText(this.currentName).width);
      context.restore();
      left = computeAlignedNameLeft(x, layout.nameAlign, textWidth) - layout.nameMessageMargin[0];
      top -= layout.nameMessageMargin[1];
    }
    for (const [layer, frame] of [
      [this.nameplateFilter, asset.filterFrame],
      [this.nameplateFrame, asset.wakuFrame],
    ] as const) {
      if (!layer || !frame) continue;
      const offset = computeSpriteOffset(left, top, frame);
      layer.style.left = `${offset.left}px`;
      layer.style.top = `${offset.top}px`;
    }
  }

  append(value: string): void {
    this.appendRun(value);
  }

  setMessageTextColor(color: number, windowIndex = this.windowIndex): void {
    if (color < 0) this.messageTextColors.delete(windowIndex);
    else this.messageTextColors.set(windowIndex, color);
  }

  restoreMessageTextColors(colors: SiglusMessageSnapshot['textColors']): void {
    this.messageTextColors = new Map(colors);
  }

  appendRun(value: string, color?: number) {
    return siglusAppendRun(this as unknown as SiglusDisplayMessageFlowState, value, color);
  }

  get hasPendingRuby(): boolean {
    return Boolean(this.ruby);
  }

  annotate(value: string): void {
    this.ruby = value;
  }

  newline(): void {
    // Native ruby placer 0x5ef2b0 suppresses ruby when a newline intervenes
    // before the base run ("ルビの途中で改行されています" gate at 0x5ef3b3):
    // drop any pending reading instead of attaching it to the next line
    // (Pillar2 #170).
    this.ruby = '';
    this.text.append('\n');
    this.currentText.push({text: '\n'});
    this.paintMessageText();
  }

  clearText(): void {
    this.currentName = '';
    this.currentText = [];
    this.ruby = '';
    this.speaker.textContent = '';
    this.updateSpeakerVisibility();
    this.text.textContent = '';
    this.resetSlide();
    this.paintMessageText();
    this.clearFace();
    delete this.root.dataset.sprite;
  }

  clearFace(): void {
    this.portrait.replaceChildren();
    this.currentFace = undefined;
    this.currentFaceCostume = undefined;
    if (this.hasMessageFaces) {
      this.hasMessageFaces = false;
      if (this.mwndLayout?.faceHideName) {
        this.updateSpeakerVisibility();
        if (this.textMode === 'native') this.paintMessageText();
      }
    }
  }

  private cancelMessageVisibilityAnimation(): void {
    if (!this.messageVisibilityAnimation) return;
    this.messageVisibilityAnimation.cancel();
    this.messageVisibilityAnimation = undefined;
    this.messageOpening = undefined;
  }

  private messageAnimationKeyframes(type: number, closing: boolean): Keyframe[] {
    const start =
      type === 2
        ? {opacity: 0, transform: 'scale(0.94)'}
        : type === 3
          ? {opacity: 0, transform: 'translateY(14px)'}
          : {opacity: 0};
    const end =
      type === 2
        ? {opacity: 1, transform: 'scale(1)'}
        : type === 3
          ? {opacity: 1, transform: 'translateY(0px)'}
          : {opacity: 1};
    return closing ? [end, start] : [start, end];
  }

  private playMessageOpenAnimation(anime: MwndAnimation): Promise<void> | undefined {
    this.cancelMessageVisibilityAnimation();
    if (anime.type <= 0 || anime.time <= 0 || typeof this.message.animate !== 'function') return;
    const animation = this.message.animate(this.messageAnimationKeyframes(anime.type, false), {
      duration: anime.time,
      easing: 'ease-out',
    });
    this.messageVisibilityAnimation = animation;
    const finish = () => {
      if (this.messageVisibilityAnimation === animation) {
        this.messageVisibilityAnimation = undefined;
        this.messageOpening = undefined;
      }
    };
    this.messageOpening = animation.finished.then(finish, finish);
    return this.messageOpening;
  }

  prepareOpenAnimation(anime?: MwndAnimation): void {
    this.pendingOpenAnimation = anime && anime.type > 0 && anime.time > 0 ? anime : undefined;
  }

  isMessageOpen(): boolean {
    return !this.message.hidden && this.message.style.display !== 'none';
  }

  openMessage(anime?: MwndAnimation): Promise<void> | undefined {
    const wasHidden = this.message.hidden || this.message.style.display === 'none';
    this.message.hidden = false;
    this.message.style.display = '';
    this.pendingOpenAnimation = undefined;
    if (!wasHidden && this.messageOpening) return this.messageOpening;
    if (wasHidden && anime && anime.type > 0 && anime.time > 0) {
      return this.playMessageOpenAnimation(anime);
    }
    this.cancelMessageVisibilityAnimation();
  }

  setRangedEffects(effects: RangedEffect[], message: (index: number) => [number, number]): void {
    this.rangedEffects = effects.length ? {effects, message} : undefined;
    // Resolved aggregates for the WebGL2 presenter (display-webgl.ts):
    // a present synthesizes frame-clock slots from these when no live
    // slot map is synced, and predicate-only entries ride into
    // `compositor.renderScene` as ranged effects (gate 0x61fe60).
    this.webglRangedEffects = effects;
    this.webglMessageOrderLayerOf = message;
    this.refreshRangedEffects();
  }

  refreshRangedEffects(): void {
    for (const stop of this.stopRangedEffects ?? []) stop();
    this.stopRangedEffects = undefined;
    if (!this.rangedEffects) {
      // Clearing the ranged set is a stage change too: re-present GL
      // without the old folds (no-op without a live presenter).
      siglusMarkWebGlStageEffectsDirty(this as unknown as SiglusDisplayWebGlState);
      return;
    }
    const {effects, message} = this.rangedEffects;
    const coords = message(this.messageWindow);
    // Plain-object .call() receivers (test mocks) may lack the layers root;
    // real displays always provide it. EXCALL slots reaching such a mock
    // must not crash the wipe that promoted them.
    const roots = [...(this.layers?.querySelectorAll<HTMLElement>('[data-siglus-draw-order]') ?? [])];
    const stops: (() => void)[] = [];
    this.stopRangedEffects = stops;
    for (const {includes, value} of effects) {
      const targets = roots.filter(({dataset: d}) =>
        includes(Number(d.siglusDrawOrder), Number(d.siglusDrawLayer)),
      );
      if (includes(...coords)) targets.push(this.message, this.controls);
      if (!targets.length) continue;
      // Add to the sprite's own filter and position without replacing its animations.
      let bindings: Animation[] = [];
      let previousFilter: string | undefined, previousTranslate: string | undefined;
      const stop = this.renderScreenEffect(value, (filter, translate) => {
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
    this.messageOrderLayer = coords;
    siglusMarkWebGlStageEffectsDirty(this as unknown as SiglusDisplayWebGlState);
  }

  setScreenEffect(state: ScreenEffectState): void {
    // Store the resolved 70.* aggregate for the GL presenter, apply the
    // DOM filter with GL-aware routing (never on the GL canvas itself,
    // which receives the effect in-shader), then re-present.
    this.webglScreenEffect = {...state};
    siglusSetScreenEffect(this as unknown as SiglusDisplayStageState, state);
    siglusMarkWebGlStageEffectsDirty(this as unknown as SiglusDisplayWebGlState);
  }

  private renderScreenEffect(
    state: ScreenEffectState,
    apply: (filter: string, translate: string) => void,
  ): () => void {
    return siglusRenderScreenEffect(this as unknown as SiglusDisplayStageState, state, apply);
  }

  closeMessage(): void {
    this.cancelMessageVisibilityAnimation();
    this.pendingOpenAnimation = undefined;
    this.clearText();
    this.message.hidden = true;
    this.pageControls();
  }

  async closeMessageWithAnimation(anime: MwndAnimation): Promise<void> {
    this.pageControls();
    if (
      anime.type > 0 &&
      anime.time > 0 &&
      !this.message.hidden &&
      typeof this.message.animate === 'function'
    ) {
      this.cancelMessageVisibilityAnimation();
      const animation = this.message.animate(this.messageAnimationKeyframes(anime.type, true), {
        duration: anime.time,
        easing: 'ease-in',
        fill: 'forwards',
      });
      this.messageVisibilityAnimation = animation;
      const cancel = () => animation.cancel();
      this.signal.addEventListener('abort', cancel, {once: true});
      try {
        await animation.finished;
      } catch {
        // Cancelled by abort or a subsequent open/close call.
      } finally {
        this.signal.removeEventListener('abort', cancel);
      }
      if (this.messageVisibilityAnimation !== animation) return;
    }
    this.closeMessage();
  }

  async closeMessageWithFade(duration: number): Promise<void> {
    await this.closeMessageWithAnimation({type: duration > 0 ? 1 : 0, time: duration});
  }

  saveMessage(): SiglusMessageSnapshot {
    return {
      name: this.currentName,
      text: this.currentText.map((fragment) => ({...fragment})),
      face: this.currentFace,
      faceCostume: this.currentFaceCostume,
      index: this.windowIndex,
      size: this.messageTextSize,
      slideTime: this.slideTime,
      position: this.messagePosition,
      textColors: this.messageTextColors.size ? [...this.messageTextColors] : undefined,
      penOffset: {...this.mwndPenOffset},
      layerTuple: {
        values: [...(this.mwndLayerTuple?.values ?? [-1, -1, -1, -1])],
        enabled: this.mwndLayerTuple?.enabled ?? false,
      },
    };
  }

  async loadMessage(message: SiglusMessageSnapshot): Promise<void> {
    this.clearText();
    this.restoreMessageTextColors(message.textColors);
    this.repPosition(...(message.position ?? [0, 0]));
    this.setMessageSlide(message.slideTime);
    this.selectMessageWindow(message.index);
    if (message.penOffset) this.mwndPenOffset = {...message.penOffset};
    if (message.layerTuple) {
      this.mwndLayerTuple = {
        values: [...message.layerTuple.values],
        enabled: message.layerTuple.enabled,
      };
    }
    this.setTextSize(message.size);
    this.name(message.name, false);
    if (message.face) await this.face(message.face, message.faceCostume);
    const baseX = this.textMetrics?.x ?? 0;
    const baseY = this.textMetrics?.y ?? 0;
    for (const {text, ruby, color, size, penShift, emoji} of message.text) {
      if (size !== undefined) this.messageTextSize = size;
      this.mwndPenOffset = penShift
        ? {x: baseX + penShift.x, y: baseY + penShift.y}
        : {x: baseX, y: baseY};
      if (ruby) this.annotate(ruby);
      const beforeCount = this.currentText.length;
      this.appendRun(text, color ?? -1);
      if (emoji) {
        const added = this.currentText[beforeCount];
        if (added && !added.emoji) added.emoji = {...emoji};
      }
    }
    this.setTextSize(message.size);
    this.mwndPenOffset = message.penOffset ? {...message.penOffset} : {x: baseX, y: baseY};
    this.finishMessageSlide();
  }

  private async prepareFrameActions(wakuIndex = 0): Promise<void> {
    return siglusPrepareFrameActions(this as unknown as SiglusDisplayMessageFlowState, wakuIndex);
  }

  async showHistory(
    entries: readonly SiglusHistoryEntry[],
    play: (entry?: SiglusHistoryEntry, sound?: number) => void,
    canJump: (entry: SiglusHistoryEntry) => boolean,
    focus?: SiglusHistoryEntry,
  ): Promise<SiglusHistoryEntry | undefined> {
    return siglusShowHistory(
      this as unknown as SiglusDisplayUiState,
      entries,
      play,
      canJump,
      focus,
    );
  }

  pageControls(
    activate?: (action: SiglusFrameAction) => void,
    state?: (action: SiglusFrameAction) => 'hidden' | 'disabled' | 'enabled',
    waitIcon = Boolean(activate),
  ): void {
    siglusPageControls(this as unknown as SiglusDisplayUiState, activate, state, waitIcon);
  }

  sepia(active: boolean): void {
    this.layers.style.filter = active ? 'sepia(1)' : '';
  }

  throb(time: number): void {
    this.background?.animate(
      {transform: ['scale(1.13)', 'scale(1)']},
      {duration: time, easing: 'ease-out'},
    );
  }

  dispose(): void {
    siglusDisposeWebGlCompositor(this as unknown as SiglusDisplayWebGlState);
    this.stopScreenEffect?.();
    this.stopScreenEffect = undefined;
    this.rangedEffects = undefined;
    this.refreshRangedEffects();
    this.castAtlasWarm = undefined;
    this.sharedCastGraphics.clear();
    this.nextCastAtlasBytes.clear();
    this.castActorDirections?.clear();
    this.g00Worker?.terminate();
    this.g00Worker = undefined;
    this.systemLayerDraws.delete(this.systemLayer);
    this.systemLayerDraws.delete(this.systemFrontLayer);
    this.objectMaskRestoreGeneration++;
    this.pendingObjectMasks.clear();
    this.updateWaitIcon(false);
    this.finishWipe();
    for (const animation of this.wipeAnimations ?? [])
      if (animation.playState !== 'finished') animation.cancel();
    this.wipeAnimations = [];
    this.wipe = undefined;
    this.activeWipeLayer = undefined;
    this.resolvePendingWipeMount?.();
    this.pendingWipeMount = undefined;
    this.resolvePendingWipeMount = undefined;
    this.cancelMessageVisibilityAnimation();
    for (const entries of this.frameActionsByWaku?.values() ?? [])
      for (const entry of entries) {
        entry.motion?.cancel();
        entry.motion = undefined;
      }
    this.clearPreloadedMovie();
    this.edits?.clear();
    this.editLayer?.replaceChildren();
    this.colorFilterSvg?.remove();
    this.colorFilterSvg = undefined;
    this.colorFilterCache.clear();
    for (const entry of [...this.graphicCache.values(), ...this.compositeCache.values()]) {
      if (typeof ImageBitmap !== 'undefined' && entry.graphic.image instanceof ImageBitmap) {
        entry.graphic.image.close();
      }
    }
    this.graphicCache.clear();
    this.graphicCacheBytes = 0;
    this.inFlightGraphics.clear();
    this.compositeCache.clear();
    this.compositeCacheBytes = 0;
    this.inFlightComposites.clear();
    this.numberGraphicCache.clear();
    this.maskUrlCache.clear();
    this.maskWipeCache.clear();
    this.fanMaskUrls.clear();
    this.clearG00Buffers();
    this.media.clear();
    this.clearSelectionButtons();
    this.clearStageEffects();
    this.resetSlide();
    this.windowDisplay.dispose();
    this.stage.removeEventListener('click', this.click);
    this.stage.removeEventListener('pointerdown', this.pointerDown);
    this.stage.removeEventListener('keydown', this.key);
    this.stage.removeEventListener('keyup', this.key);
    for (const font of this.loadedFonts) document.fonts.delete(font);
    this.loadedFonts.length = 0;
    this.fontNames?.clear();
    if (this.unsubscribeDomTextStyle) {
      const unsubscribe = this.unsubscribeDomTextStyle;
      this.unsubscribeDomTextStyle = undefined;
      unsubscribe();
      this.signal?.removeEventListener?.('abort', unsubscribe);
    }
    this.stage.remove();
  }
}
