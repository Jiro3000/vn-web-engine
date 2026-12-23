import type {RangedEffect, SiglusStageEffectSlot} from './screen-effects.js';
import {SiglusClock, SiglusFrameLoop, siglusClockOf, type SiglusClockState} from './clock.js';
import {type ByteSource} from '../../core/source.js';
import {BrowserWindowDisplayHost} from '../../platform/browser-window-display.js';
import {WorkerPool} from '../../platform/worker-pool.js';
import {G00Image} from '../../formats/siglus/g00.js';
import type {GanFrame} from '../../formats/siglus/gan.js';
import type {SiglusToneCurve} from '../../formats/siglus/tonecurve.js';
import {SiglusOmvPlayback} from '../../video/siglus-omv-playback.js';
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
import type {SiglusFontChoice} from './configuration.js';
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
  parseDefaultMwndNo,
  parseEmojiTable,
  parseLayerOrders,
  parseSpaceHideObjectIds,
  type EmojiSpec,
  type IconConfig,
  type MwndAnimation,
  type MwndLayout,
  type NameAlign,
  type SiglusLayerOrders,
  type WakuConfig,
} from './mwnd.js';
import type {SelbtnCall, SelbtnTemplate} from './selbtn.js';
import type {CustomMaskWipe, FanWipe} from './wipe.js';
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
  siglusSelectionHitAtPointer,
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
  siglusSelectionHitAtPointer,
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
  type SiglusObjectLayerScope,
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
  type SiglusObjectLayerScope,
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
  siglusObjectContinuousFrameReasons,
  siglusPresentWebGlScene,
  siglusRegisterWebGlSkippedGraphic,
  siglusRenderWebGlScene,
  siglusResolveWebGlLiveQuakes,
  siglusResolveWebGlLiveStageEffects,
  siglusRestoreSkippedWebGlDom,
  siglusSceneNeedsContinuousFrames,
  siglusSceneContinuousFrameReasons,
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
  type SiglusContinuousFrameReason,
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
  siglusObjectContinuousFrameReasons,
  siglusPresentWebGlScene,
  siglusRegisterWebGlSkippedGraphic,
  siglusRenderWebGlScene,
  siglusResolveWebGlLiveQuakes,
  siglusResolveWebGlLiveStageEffects,
  siglusRestoreSkippedWebGlDom,
  siglusSceneNeedsContinuousFrames,
  siglusSceneContinuousFrameReasons,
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
  type SiglusContinuousFrameReason,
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
import type {SiglusComposerSceneResolvers, SiglusWebGl2Compositor} from './webgl/composer.js';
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
  siglusDisplayWebglHitAt,
  siglusDisplayWebglHitElementAt,
  type SiglusDisplayWebglHit,
  type SiglusDisplayWebGlHitState,
} from './display-webgl-hit.js';
export {
  siglusDisplayWebglHitAt,
  siglusDisplayWebglHitElementAt,
  type SiglusDisplayWebglHit,
  type SiglusDisplayWebGlHitState,
};
import {siglusCaptureStage, type SiglusDisplayCaptureState} from './display-capture.js';
export {siglusCaptureStage, type SiglusDisplayCaptureState};
import {
  siglusDisplayRefreshRangedEffects,
  siglusDisplaySetRangedEffects,
  siglusDisplaySetScreenEffect,
  type SiglusDisplayRangedEffectsState,
} from './display-ranged-effects.js';
export {
  siglusDisplayRefreshRangedEffects,
  siglusDisplaySetRangedEffects,
  siglusDisplaySetScreenEffect,
  type SiglusDisplayRangedEffectsState,
};
import {
  siglusDisplayFinishWipe,
  siglusDisplayRefreshObjects,
  siglusDisplaySetBackground,
  siglusDisplaySetScenePaused,
  siglusDisplaySetSystemInput,
  siglusDisplayShow,
  siglusDisplayUpdateLayerObjectPositions,
  type SiglusDisplayPresentState,
} from './display-present.js';
export {
  siglusDisplayFinishWipe,
  siglusDisplayRefreshObjects,
  siglusDisplaySetBackground,
  siglusDisplaySetScenePaused,
  siglusDisplaySetSystemInput,
  siglusDisplayShow,
  siglusDisplayUpdateLayerObjectPositions,
  type SiglusDisplayPresentState,
};
import {
  siglusDisplayAutosaveNotice,
  siglusDisplayFace,
  siglusDisplayLoadMaskWipe,
  siglusDisplayPreloadGraphic,
  siglusDisplayPreloadPortrait,
  siglusDisplayPreloadSharedCastGraphics,
  siglusDisplaySpriteFace,
  type SiglusDisplayMediaState,
} from './display-media.js';
export {
  siglusDisplayAutosaveNotice,
  siglusDisplayFace,
  siglusDisplayLoadMaskWipe,
  siglusDisplayPreloadGraphic,
  siglusDisplayPreloadPortrait,
  siglusDisplayPreloadSharedCastGraphics,
  siglusDisplaySpriteFace,
  type SiglusDisplayMediaState,
};

import {
  siglusDisplayCancelMessageVisibilityAnimation,
  siglusDisplayCenterText,
  siglusDisplayClearFace,
  siglusDisplayClearMessageFilterFiles,
  siglusDisplayClearMessageFrameFiles,
  siglusDisplayClearMwndLayerTupleFlag,
  siglusDisplayClearText,
  siglusDisplayCloseMessage,
  siglusDisplayCloseMessageWithAnimation,
  siglusDisplayCloseMessageWithFade,
  siglusDisplayCurrentPenShift,
  siglusDisplayFontFamily,
  siglusDisplayFinishMessageSlide,
  siglusDisplayHasSeparateSpeaker,
  siglusDisplayIsMessageOpen,
  siglusDisplayLoadMessage,
  siglusDisplayMessageAnimationKeyframes,
  siglusDisplayMountNameplate,
  siglusDisplayName,
  siglusDisplayNewline,
  siglusDisplayOpenMessage,
  siglusDisplayPaintMessageText,
  siglusDisplayPlayMessageOpenAnimation,
  siglusDisplayPrepare,
  siglusDisplayPrepareOpenAnimation,
  siglusDisplayPrepareToneCurves,
  siglusDisplayPrepareWakuLayers,
  siglusDisplayRepPosition,
  siglusDisplayResetMwndPenOffset,
  siglusDisplayResetSlide,
  siglusDisplayRestoreMessageTextColors,
  siglusDisplaySaveMessage,
  siglusDisplaySetMessageDisplayed,
  siglusDisplaySetMessageFilter,
  siglusDisplaySetMessageFont,
  siglusDisplaySetMessageLayerOverride,
  siglusDisplaySetMessageSlide,
  siglusDisplaySetMessageTextColor,
  siglusDisplaySetMessageFilterFile,
  siglusDisplaySetMessageFrameFile,
  siglusDisplaySetMwndLayerTuple,
  siglusDisplaySetMwndPenOffset,
  siglusDisplaySetTextSize,
  siglusDisplaySetTextMode,
  siglusDisplayShowMessageFaces,
  siglusDisplayShowMessageObjects,
  siglusDisplayStyleMessageText,
  siglusDisplayTableColor,
  siglusDisplayUpdateSlide,
  siglusDisplayUpdateSpeakerVisibility,
  type SiglusDisplayMessageTextState,
  type SiglusMessageLayerOverrideEntry,
} from './display-message-text.js';
export {
  siglusDisplayCancelMessageVisibilityAnimation,
  siglusDisplayCenterText,
  siglusDisplayClearFace,
  siglusDisplayClearMessageFilterFiles,
  siglusDisplayClearMessageFrameFiles,
  siglusDisplayClearMwndLayerTupleFlag,
  siglusDisplayClearText,
  siglusDisplayCloseMessage,
  siglusDisplayCloseMessageWithAnimation,
  siglusDisplayCloseMessageWithFade,
  siglusDisplayCurrentPenShift,
  siglusDisplayFontFamily,
  siglusDisplayFinishMessageSlide,
  siglusDisplayHasSeparateSpeaker,
  siglusDisplayIsMessageOpen,
  siglusDisplayLoadMessage,
  siglusDisplayMessageAnimationKeyframes,
  siglusDisplayMountNameplate,
  siglusDisplayName,
  siglusDisplayNewline,
  siglusDisplayOpenMessage,
  siglusDisplayPaintMessageText,
  siglusDisplayPlayMessageOpenAnimation,
  siglusDisplayPrepare,
  siglusDisplayPrepareOpenAnimation,
  siglusDisplayPrepareToneCurves,
  siglusDisplayPrepareWakuLayers,
  siglusDisplayRepPosition,
  siglusDisplayResetMwndPenOffset,
  siglusDisplayResetSlide,
  siglusDisplayRestoreMessageTextColors,
  siglusDisplaySaveMessage,
  siglusDisplaySetMessageDisplayed,
  siglusDisplaySetMessageFilter,
  siglusDisplaySetMessageFont,
  siglusDisplaySetMessageLayerOverride,
  siglusDisplaySetMessageSlide,
  siglusDisplaySetMessageTextColor,
  siglusDisplaySetMessageFilterFile,
  siglusDisplaySetMessageFrameFile,
  siglusDisplaySetMwndLayerTuple,
  siglusDisplaySetMwndPenOffset,
  siglusDisplaySetTextSize,
  siglusDisplaySetTextMode,
  siglusDisplayShowMessageFaces,
  siglusDisplayShowMessageObjects,
  siglusDisplayStyleMessageText,
  siglusDisplayTableColor,
  siglusDisplayUpdateSlide,
  siglusDisplayUpdateSpeakerVisibility,
  type SiglusDisplayMessageTextState,
  type SiglusMessageLayerOverrideEntry,
};

import {siglusDisplayDispose, type SiglusDisplayDisposeState} from './display-dispose.js';
export {siglusDisplayDispose, type SiglusDisplayDisposeState};
import {siglusDisplaySetupStage, type SiglusDisplayConstructState} from './display-construct.js';
export {siglusDisplaySetupStage, type SiglusDisplayConstructState};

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
  private readonly objectMasks = new Map<number, SiglusObjectMaskEntry>();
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
  private readonly messageFilterOverrides = new Map<number, SiglusMessageLayerOverrideEntry>();
  private readonly messageFrameOverrides = new Map<number, SiglusMessageLayerOverrideEntry>();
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
  private readonly frameActionsByWaku = new Map<number, SiglusFrameActionEntry[]>();
  private readonly frameActionsLoading = new Map<number, Promise<void>>();
  private activeFrameActions: SiglusFrameActionEntry[] = [];
  private readonly messageButtonStates = new Map<string, SiglusMessageButtonState>();
  private activateFrameAction?: (action: SiglusFrameAction) => void;
  private waitIconRequested = false;
  private frameActionStateResolver?: (
    action: SiglusFrameAction,
  ) => 'hidden' | 'disabled' | 'enabled';
  private readonly editLayer = document.createElement('div');
  private readonly edits = new Map<number, SiglusEditBoxEntry>();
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
  private readonly wakuAssets = new Map<number, SiglusWakuAsset>();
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
  /** Unified dual-clock (`gameNow` / `realNow`) and master rAF loop. */
  readonly clock: SiglusClock = new SiglusClock(this as unknown as SiglusClockState);
  readonly frameLoop: SiglusFrameLoop = new SiglusFrameLoop(this as unknown as SiglusClockState);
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
  /** Re-present the current WebGL2 stage scene (e.g. after async button cut load). */
  presentWebGlNow = (): void => {
    if (this.webglPresenter && this.webglObjects) {
      siglusPresentWebGlScene(this as unknown as SiglusDisplayWebGlState, this.webglObjects);
    }
  };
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
    siglusDisplaySetupStage(
      this as unknown as SiglusDisplayConstructState,
      root,
      signal,
      compositorOptions,
    );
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
  presentWebGlScene(objects: Iterable<DrawObject>, options?: SiglusPresentWebGlOptions): boolean {
    return siglusPresentWebGlScene(this as unknown as SiglusDisplayWebGlState, objects, options);
  }

  /** Render a pre-evaluated frame-clock snapshot through the presenter. */
  renderWebGlScene(scene: SiglusRenderScene, resolvers: SiglusComposerSceneResolvers): boolean {
    return siglusRenderWebGlScene(this as unknown as SiglusDisplayWebGlState, scene, resolvers);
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
    return siglusDisplayWebglHitAt(this as unknown as SiglusDisplayWebGlHitState, x, y, now);
  }

  private siglusWebGlHitElementAt(x: number, y: number): Element | null | undefined {
    return siglusDisplayWebglHitElementAt(this as unknown as SiglusDisplayWebGlHitState, x, y);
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
    siglusDisplaySetMessageDisplayed(this as unknown as SiglusDisplayMessageTextState, displayed);
  }

  /**
   * Presenter-clock reading with the scene-pause freeze applied (the
   * same clock `siglusPresentWebGlScene` evaluates frames on): save
   * capture/restore rebase event anchors in this domain so a save
   * taken mid-pause — or after a long pause — reproduces the frozen
   * elapsed values instead of jumping by the paused wall span.
   */
  presenterNow(): number {
    return (this.clock ?? siglusClockOf(this as unknown as SiglusClockState)).gameNow();
  }

  /** Unpaused monotonic wall clock for EXCALL / system layers and input. */
  realNow(): number {
    return (this.clock ?? siglusClockOf(this as unknown as SiglusClockState)).realNow();
  }

  setScenePaused(paused: boolean): void {
    siglusDisplaySetScenePaused(this as unknown as SiglusDisplayPresentState, paused);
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
    siglusDisplaySetSystemInput(this as unknown as SiglusDisplayPresentState, active);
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
    return siglusDisplayPrepare(this as unknown as SiglusDisplayMessageTextState);
  }

  private async prepareToneCurves(): Promise<void> {
    return siglusDisplayPrepareToneCurves(this as unknown as SiglusDisplayMessageTextState);
  }

  private async prepareFonts(): Promise<void> {
    return siglusPrepareFonts(this as unknown as SiglusDisplayMessageFlowState);
  }

  private async prepareWakuLayers(): Promise<void> {
    return siglusDisplayPrepareWakuLayers(this as unknown as SiglusDisplayMessageTextState);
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
    siglusDisplaySetMessageFilter(this as unknown as SiglusDisplayMessageTextState, color);
  }

  private async setMessageLayerOverride(
    overrides: Map<number, SiglusMessageLayerOverrideEntry>,
    windowIndex: number,
    file: string,
    zIndex: string,
    dataKey: 'siglusWakuFilterOverride' | 'siglusWakuFrameOverride',
  ): Promise<void> {
    return siglusDisplaySetMessageLayerOverride(
      this as unknown as SiglusDisplayMessageTextState,
      overrides,
      windowIndex,
      file,
      zIndex,
      dataKey,
    );
  }

  async setMessageFilterFile(windowIndex: number, file: string): Promise<void> {
    return siglusDisplaySetMessageFilterFile(
      this as unknown as SiglusDisplayMessageTextState,
      windowIndex,
      file,
    );
  }

  async setMessageFrameFile(windowIndex: number, file: string): Promise<void> {
    return siglusDisplaySetMessageFrameFile(
      this as unknown as SiglusDisplayMessageTextState,
      windowIndex,
      file,
    );
  }

  clearMessageFilterFiles(): void {
    siglusDisplayClearMessageFilterFiles(this as unknown as SiglusDisplayMessageTextState);
  }

  clearMessageFrameFiles(): void {
    siglusDisplayClearMessageFrameFiles(this as unknown as SiglusDisplayMessageTextState);
  }

  private applyMessageFrame(index: number): void {
    siglusApplyMessageFrame(this as unknown as SiglusDisplayMwndState, index);
  }

  private mountFrameActions(wakuIndex: number): void {
    siglusMountFrameActions(this as unknown as SiglusDisplayMwndState, wakuIndex);
  }

  setTextMode(mode: 'native' | 'dom'): void {
    siglusDisplaySetTextMode(this as unknown as SiglusDisplayMessageTextState, mode);
  }

  private styleMessageText(): void {
    siglusDisplayStyleMessageText(this as unknown as SiglusDisplayMessageTextState);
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
    siglusDisplayPaintMessageText(this as unknown as SiglusDisplayMessageTextState);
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

  setMessageWakus(index: number, frame: number, name: number): void {
    if (this.windowIndex !== index || !this.mwndLayout) return;
    if (
      this.frameIndex === frame &&
      this.mwndLayout.wakuNo === frame &&
      this.mwndLayout.nameWakuNo === name
    )
      return;
    this.mwndLayout = {...this.mwndLayout, wakuNo: frame, nameWakuNo: name};
    if (this.frameIndex !== frame) this.applyMessageFrame(frame);
    this.mountNameplate(name);
    this.updateSpeakerVisibility();
  }

  finishMessageClose(): void {
    if (this.messageVisibilityAnimation && !this.messageOpening) this.closeMessage();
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
    return siglusDisplayShowMessageObjects(
      this as unknown as SiglusDisplayMessageTextState,
      objects,
    );
  }

  async showMessageFaces(objects: Iterable<DrawObject>): Promise<void> {
    return siglusDisplayShowMessageFaces(this as unknown as SiglusDisplayMessageTextState, objects);
  }
  private readonly loadedFonts: FontFace[] = [];
  private readonly fontNames = new Map<string, string>();
  private unsubscribeDomTextStyle?: () => void;
  readonly fontChoices: SiglusFontChoice[] = [];

  private tableColor(index: number): string | undefined {
    return siglusDisplayTableColor(this as unknown as SiglusDisplayMessageTextState, index);
  }

  private fontFamily(name?: string): string {
    return siglusDisplayFontFamily(this as unknown as SiglusDisplayMessageTextState, name);
  }

  setMessageFont(name?: string, bold = false, shadow = 2): void {
    siglusDisplaySetMessageFont(
      this as unknown as SiglusDisplayMessageTextState,
      name,
      bold,
      shadow,
    );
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
    return siglusCaptureStage(this as unknown as SiglusDisplayCaptureState, x, y, limit);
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
    return siglusDisplayLoadMaskWipe(
      this as unknown as SiglusDisplayMediaState,
      name,
      softness,
      reverse,
    );
  }

  selectionInputReady(): boolean {
    return siglusSelectionInputReady(this as unknown as SiglusDisplayUiState);
  }

  selectionHitAtPointer(): number | undefined {
    return siglusSelectionHitAtPointer(this as unknown as SiglusDisplayUiState);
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
    return siglusDisplayShow(
      this as unknown as SiglusDisplayPresentState,
      objects,
      duration,
      button,
      fan,
      speedMode,
      startTime,
    );
  }

  async refreshObjects(
    objects: Iterable<DrawObject>,
    button: (target: NonNullable<DrawObject['button']>) => void,
  ): Promise<void> {
    return siglusDisplayRefreshObjects(
      this as unknown as SiglusDisplayPresentState,
      objects,
      button,
    );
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
      true,
    );
  }

  private updateLayerObjectPositions(
    layer: HTMLElement | null | undefined,
    moved: ReadonlySet<DrawObject>,
    systemLayer = false,
  ): boolean | Promise<boolean> {
    return siglusDisplayUpdateLayerObjectPositions(
      this as unknown as SiglusDisplayPresentState,
      layer,
      moved,
      systemLayer,
    );
  }

  private async preloadObjectGraphics(objects: Iterable<DrawObject>): Promise<void> {
    return siglusPreloadObjectGraphics(this as unknown as SiglusDisplayCompositorState, objects);
  }

  private async drawObjects(
    objects: Iterable<DrawObject>,
    button: (target: NonNullable<DrawObject['button']>) => void,
    animate = true,
    layerScope: SiglusObjectLayerScope = 'stage',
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
    systemLayer = false,
  ): void {
    siglusApplyObjectClip(
      this as unknown as SiglusDisplayObjectRenderState,
      element,
      object,
      key,
      bounds,
      width,
      height,
      systemLayer,
    );
  }

  private destinationClipLayer(
    object: DrawObject,
    origin: readonly [number, number],
    systemLayer = false,
  ): {viewport: HTMLElement; content: HTMLElement} | undefined {
    return siglusDestinationClipLayer(
      this as unknown as SiglusDisplayObjectRenderState,
      object,
      origin,
      systemLayer,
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
    layerScope: SiglusObjectLayerScope = 'stage',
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
    systemLayer = false,
  ): void {
    siglusApplyLeafOpacity(
      this as unknown as SiglusDisplayObjectRenderState,
      element,
      object,
      animate,
      parentOpacity,
      systemLayer,
    );
  }

  private applyObjectOpacity(
    element: HTMLElement,
    object: DrawObject,
    animate: boolean,
    property: string,
    systemLayer = false,
  ): void {
    siglusApplyObjectOpacity(
      this as unknown as SiglusDisplayObjectRenderState,
      element,
      object,
      animate,
      property,
      systemLayer,
    );
  }

  private async appendChildren(
    parent: HTMLElement,
    object: DrawObject,
    button: (target: NonNullable<DrawObject['button']>) => void,
    animate: boolean,
    parentOpacity: readonly string[],
    parentOrigin: readonly [number, number] = [0, 0],
    layerScope: SiglusObjectLayerScope = 'stage',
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
    systemLayer = false,
  ): void {
    siglusApplyObjectPosition(
      this as unknown as SiglusDisplayObjectRenderState,
      element,
      object,
      originX,
      originY,
      systemLayer,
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
    systemLayer = false,
  ): void {
    siglusApplyObjectScale(
      this as unknown as SiglusDisplayObjectRenderState,
      element,
      object,
      origin,
      systemLayer,
    );
  }

  finishWipe(): boolean {
    return siglusDisplayFinishWipe(this as unknown as SiglusDisplayPresentState);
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
    return siglusDisplaySetBackground(
      this as unknown as SiglusDisplayPresentState,
      name,
      duration,
      pan,
      clearCast,
      coversScene,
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
    siglusDisplaySetTextSize(this as unknown as SiglusDisplayMessageTextState, size);
  }

  // MWND op84 (0x554c3c): set the active layer pen offset (+0xe8/+0xec)
  // added to the pen state at layout (0x5ee8a5); al0 restores the layer
  // defaults (+0x10/+0x14, modeled as the current window text base).
  setMwndPenOffset(x: number, y: number): void {
    siglusDisplaySetMwndPenOffset(this as unknown as SiglusDisplayMessageTextState, x, y);
  }

  private currentPenShift(): {x: number; y: number} {
    return siglusDisplayCurrentPenShift(this as unknown as SiglusDisplayMessageTextState);
  }

  resetMwndPenOffset(): void {
    siglusDisplayResetMwndPenOffset(this as unknown as SiglusDisplayMessageTextState);
  }

  // MWND op86 (0x554dd8 -> leaf 0x5ea0d0): layer tuple +0x194..+0x1a0 with
  // flag byte +0x1a7. Consumers (rect computation at 0x5e8830) not yet
  // mirrored in TS layout — storage/routing only for now.
  setMwndLayerTuple(values: readonly number[]): void {
    siglusDisplaySetMwndLayerTuple(this as unknown as SiglusDisplayMessageTextState, values);
  }

  clearMwndLayerTupleFlag(): void {
    siglusDisplayClearMwndLayerTupleFlag(this as unknown as SiglusDisplayMessageTextState);
  }

  centerText(center: boolean): void {
    siglusDisplayCenterText(this as unknown as SiglusDisplayMessageTextState, center);
  }

  setMessageSlide(time?: number): void {
    siglusDisplaySetMessageSlide(this as unknown as SiglusDisplayMessageTextState, time);
  }

  finishMessageSlide(): void {
    siglusDisplayFinishMessageSlide(this as unknown as SiglusDisplayMessageTextState);
  }

  private updateSlide(overflow: number): number {
    return siglusDisplayUpdateSlide(this as unknown as SiglusDisplayMessageTextState, overflow);
  }

  private resetSlide(): void {
    siglusDisplayResetSlide(this as unknown as SiglusDisplayMessageTextState);
  }

  async autosaveNotice(): Promise<void> {
    return siglusDisplayAutosaveNotice(this as unknown as SiglusDisplayMediaState);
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
    const duration = siglusStartShakeSteps(this as unknown as SiglusDisplayQuakeState, slot, steps);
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
    siglusRestoreQuakes(this as unknown as SiglusDisplayQuakeState, saved, this.presenterNow());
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
    siglusDisplayRepPosition(this as unknown as SiglusDisplayMessageTextState, x, y);
  }

  async face(code: string, costume = '01'): Promise<void> {
    return siglusDisplayFace(this as unknown as SiglusDisplayMediaState, code, costume);
  }

  async preloadPortrait(code: string): Promise<void> {
    return siglusDisplayPreloadPortrait(this as unknown as SiglusDisplayMediaState, code);
  }

  async preloadGraphic(name: string, pattern: number): Promise<void> {
    return siglusDisplayPreloadGraphic(this as unknown as SiglusDisplayMediaState, name, pattern);
  }

  async preloadSharedCastGraphics(literals: readonly string[]): Promise<void> {
    return siglusDisplayPreloadSharedCastGraphics(
      this as unknown as SiglusDisplayMediaState,
      literals,
    );
  }

  private castAtlasNames(code: string, direction = 4) {
    return siglusCastAtlasNames(this as unknown as SiglusDisplayMessageFlowState, code, direction);
  }

  async preloadCastFaces(codes: readonly string[], signal?: AbortSignal): Promise<void> {
    return siglusPreloadCastFaces(this as unknown as SiglusDisplayMessageFlowState, codes, signal);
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
    return siglusDisplaySpriteFace(
      this as unknown as SiglusDisplayMediaState,
      prefix,
      actor,
      pose,
      expression,
    );
  }

  name(value: string, emitInline = true): void {
    siglusDisplayName(this as unknown as SiglusDisplayMessageTextState, value, emitInline);
  }

  private hasSeparateSpeaker(): boolean {
    return siglusDisplayHasSeparateSpeaker(this as unknown as SiglusDisplayMessageTextState);
  }

  private mountNameplate(index: number): void {
    siglusDisplayMountNameplate(this as unknown as SiglusDisplayMessageTextState, index);
  }

  private updateSpeakerVisibility(): void {
    siglusDisplayUpdateSpeakerVisibility(this as unknown as SiglusDisplayMessageTextState);
  }

  append(value: string): void {
    this.appendRun(value);
  }

  setMessageTextColor(color: number, windowIndex = this.windowIndex): void {
    siglusDisplaySetMessageTextColor(
      this as unknown as SiglusDisplayMessageTextState,
      color,
      windowIndex,
    );
  }

  restoreMessageTextColors(colors: SiglusMessageSnapshot['textColors']): void {
    siglusDisplayRestoreMessageTextColors(this as unknown as SiglusDisplayMessageTextState, colors);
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
    siglusDisplayNewline(this as unknown as SiglusDisplayMessageTextState);
  }

  clearText(): void {
    siglusDisplayClearText(this as unknown as SiglusDisplayMessageTextState);
  }

  clearFace(): void {
    siglusDisplayClearFace(this as unknown as SiglusDisplayMessageTextState);
  }

  private cancelMessageVisibilityAnimation(): void {
    siglusDisplayCancelMessageVisibilityAnimation(this as unknown as SiglusDisplayMessageTextState);
  }

  private messageAnimationKeyframes(type: number, closing: boolean): Keyframe[] {
    return siglusDisplayMessageAnimationKeyframes(type, closing);
  }

  private playMessageOpenAnimation(anime: MwndAnimation): Promise<void> | undefined {
    return siglusDisplayPlayMessageOpenAnimation(
      this as unknown as SiglusDisplayMessageTextState,
      anime,
    );
  }

  prepareOpenAnimation(anime?: MwndAnimation): void {
    siglusDisplayPrepareOpenAnimation(this as unknown as SiglusDisplayMessageTextState, anime);
  }

  isMessageOpen(): boolean {
    return siglusDisplayIsMessageOpen(this as unknown as SiglusDisplayMessageTextState);
  }

  openMessage(anime?: MwndAnimation): Promise<void> | undefined {
    return siglusDisplayOpenMessage(this as unknown as SiglusDisplayMessageTextState, anime);
  }

  setRangedEffects(effects: RangedEffect[], message: (index: number) => [number, number]): void {
    siglusDisplaySetRangedEffects(
      this as unknown as SiglusDisplayRangedEffectsState,
      effects,
      message,
    );
  }

  refreshRangedEffects(): void {
    siglusDisplayRefreshRangedEffects(this as unknown as SiglusDisplayRangedEffectsState);
  }

  setScreenEffect(state: ScreenEffectState): void {
    siglusDisplaySetScreenEffect(this as unknown as SiglusDisplayRangedEffectsState, state);
  }

  private renderScreenEffect(
    state: ScreenEffectState,
    apply: (filter: string, translate: string) => void,
  ): () => void {
    return siglusRenderScreenEffect(this as unknown as SiglusDisplayStageState, state, apply);
  }

  closeMessage(): void {
    siglusDisplayCloseMessage(this as unknown as SiglusDisplayMessageTextState);
  }

  async closeMessageWithAnimation(anime: MwndAnimation): Promise<void> {
    return siglusDisplayCloseMessageWithAnimation(
      this as unknown as SiglusDisplayMessageTextState,
      anime,
    );
  }

  async closeMessageWithFade(duration: number): Promise<void> {
    return siglusDisplayCloseMessageWithFade(
      this as unknown as SiglusDisplayMessageTextState,
      duration,
    );
  }

  saveMessage(): SiglusMessageSnapshot {
    return siglusDisplaySaveMessage(this as unknown as SiglusDisplayMessageTextState);
  }

  async loadMessage(message: SiglusMessageSnapshot): Promise<void> {
    return siglusDisplayLoadMessage(this as unknown as SiglusDisplayMessageTextState, message);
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
    visible = Boolean(activate),
  ): void {
    siglusPageControls(this as unknown as SiglusDisplayUiState, activate, state, waitIcon, visible);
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
    siglusDisplayDispose(this as unknown as SiglusDisplayDisposeState);
  }
}
