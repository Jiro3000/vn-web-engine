import {IndexedDbStore} from '../../platform/store.js';
import type {WindowsMessageBoxHost} from '../../platform/windows-message-box.js';
import {scheduleFrameDeadline} from '../../core/frame-deadline.js';
import {BlobSource, type ByteSource} from '../../core/source.js';
import {SiglusDbs} from '../../formats/siglus/dbs.js';
import {SiglusScenePack} from '../../formats/siglus/scene-pack.js';
import {BrowserFullscreenMoviePlayer} from '../../video/fullscreen-movie.js';
import {SiglusOmvPlayback} from '../../video/siglus-omv-playback.js';
import {
  SiglusAudio,
  type SiglusAudioKind,
  type SiglusBgmCheckpoint,
  type SiglusPcmCheckpoint,
} from './audio.js';
import {readCaptureBmpFlags} from './capture.js';
import {SiglusFlickSampler, siglusFlickScene} from './flick.js';
import {
  clearGroupPageProperties,
  decideSiglusButtonGroup,
  executeSiglusButtonGroupCommand,
  pruneDeadSiglusButtonGroups,
  releaseExcallButtonGroups,
  resetSiglusButtonGroups,
  stickySiglusGroupHitNo,
  stickySiglusGroupPushedNo,
  type SiglusButtonGroupState,
  type SiglusPendingGroup,
} from './button-groups.js';
import {evalSiglusConfirmCancelInput, evalSiglusDirectionInput} from './input-state.js';
import {SiglusJoypad} from './joypad.js';
import {
  parseButtonSe,
  parseChrkoeNotLookName,
  parseDefaultSelMwndNo,
  parseLoadWipeConfig,
  parseLayerOrders,
  parseMwndColors,
  parseMwndLayout,
  parseNoSaveObjectIds,
  parseNumbers,
  parseWakuConfig,
  type MwndAnimation,
} from './mwnd.js';
import {
  SiglusConfiguration,
  type SiglusFontSettings,
  type SiglusMoviePlayer,
  type SiglusScreenSettings,
} from './configuration.js';
import {
  copySiglusDrawObject,
  copySiglusDrawObjects,
  emptyDrawObject,
  evalObjectIntEvent,
  orderedObjects,
  pruneExpiredSiglusObjectEvents,
  reanchorSiglusObjectEvents,
  serializeDrawObject,
  type DrawObject,
  type ObjectIntEvent,
  type SerializedDrawObject,
  type SiglusBackground,
  type SiglusCaptureOptions,
  type SiglusCastPlacement,
  type SiglusEventAnchorSets,
  type SiglusFrameAction,
  type SiglusGanCheckpoint,
  type SiglusMovieEffectCheckpoint,
  type SiglusRectangleEffectCheckpoint,
} from './object-events.js';
import {
  siglusInvalidateMainObjects,
  siglusIsBuiltinPropertyRoot,
  siglusMarkObjectsDirty,
  siglusMessageButtonList,
  siglusModalFrontObjects,
  siglusNormalizePathKey,
  siglusObject,
  siglusObjectAddress,
  siglusProperty,
  siglusSetGalleryFlag,
  siglusStagePath,
  siglusUpdateMessageButton,
  type SiglusObjectAddress,
  type SiglusObjectPropertiesState,
} from './object-properties.js';
import {
  siglusButtonActionCount,
  siglusEndAllObjectEvents,
  siglusFreeObjectResource,
  siglusInitObjectParam,
  siglusObjectCommand,
  siglusResolveFont,
  siglusRunObjectIntEvent,
  siglusStoryFont,
  siglusWaitObjectMovie,
  type SiglusObjectCommandsDisplay,
  type SiglusObjectCommandsState,
} from './object-commands.js';
export {
  siglusButtonActionCount,
  siglusEndAllObjectEvents,
  siglusFreeObjectResource,
  siglusInitObjectParam,
  siglusObjectCommand,
  siglusResolveFont,
  siglusRunObjectIntEvent,
  siglusStoryFont,
  siglusWaitObjectMovie,
  type SiglusObjectCommandsDisplay,
  type SiglusObjectCommandsState,
};
import {
  visitSiglusMovieObjects,
  type SiglusObjectMediaCommandsState,
} from './object-media-commands.js';
export {
  siglusClearEmoteSlots,
  siglusClearObjectButtonCall,
  siglusClearObjectGan,
  siglusCreateEmoteObject,
  siglusEmoteRepX,
  siglusEmoteRepY,
  siglusEndObjectMovieLoop,
  siglusGetObjectButtonActionNo,
  siglusGetObjectButtonAlphaTest,
  siglusGetObjectButtonGroupNo,
  siglusGetObjectButtonNo,
  siglusGetObjectButtonPushKeep,
  siglusGetObjectButtonSeNo,
  siglusGetObjectButtonState,
  siglusGetObjectNumber,
  siglusGetObjectString,
  siglusLoadObjectGan,
  siglusObjectButtonHit,
  siglusObjectButtonResult,
  siglusObjectMovieActive,
  siglusObjectMovieTime,
  siglusPauseObjectMovie,
  siglusResetObjectButton,
  siglusResumeObjectMovie,
  siglusSeekObjectMovie,
  siglusSetEmoteSlot,
  siglusSetObjectButton,
  siglusSetObjectButtonAlphaTest,
  siglusSetObjectButtonCall,
  siglusSetObjectButtonPushKeep,
  siglusSetObjectButtonState,
  siglusSetObjectMovieAutoFree,
  siglusSetObjectNumber,
  siglusSetObjectString,
  siglusSetObjectStringParam,
  siglusSetObjectWeatherParams,
  siglusStartObjectGan,
  siglusWaitObjectMovieCommand,
  type SiglusObjectMediaCommandsDisplay,
  type SiglusObjectMediaCommandsState,
} from './object-media-commands.js';
export {
  siglusInvalidateMainObjects,
  siglusIsBuiltinPropertyRoot,
  siglusMarkObjectsDirty,
  siglusMessageButtonList,
  siglusModalFrontObjects,
  siglusNormalizePathKey,
  siglusObject,
  siglusObjectAddress,
  siglusProperty,
  siglusSetGalleryFlag,
  siglusStagePath,
  siglusUpdateMessageButton,
  type SiglusObjectAddress,
  type SiglusObjectPropertiesState,
};
import {
  evalSiglusCounterValue,
  evalSiglusWorldValue,
  freshSiglusWorld,
  resetSiglusWorld,
  type RealCounter,
  type SiglusWorld,
  type SiglusWorldSave,
} from './world-state.js';
import {
  captureSiglusFrameActions,
  clearSiglusObjectFrameActions,
  endSiglusFrameAction,
  executeSiglusCounterCommand,
  runSiglusFrameActionEnd,
  siglusFrameActionCounter,
  siglusFrameActionKey,
  siglusFrameActionState,
  siglusIsFrameActionEnding,
  startSiglusFrameAction,
  tickSiglusFrameActions,
  type ActiveFrameAction,
  type SavedFrameAction,
  type SiglusFrameActionState,
} from './frame-actions.js';
export {
  captureSiglusFrameActions,
  clearSiglusObjectFrameActions,
  endSiglusFrameAction,
  executeSiglusCounterCommand,
  runSiglusFrameActionEnd,
  siglusFrameActionCounter,
  siglusFrameActionKey,
  siglusFrameActionState,
  siglusIsFrameActionEnding,
  startSiglusFrameAction,
  tickSiglusFrameActions,
  type ActiveFrameAction,
  type SavedFrameAction,
  type SiglusFrameActionState,
};
import {
  clampSiglusEffectValue,
  siglusApplyScreenEffects,
  siglusEffectCommand,
  siglusEffectProperty,
  siglusEffectPropertyDefault,
  siglusEffectSlot,
  siglusPromoteStageEffectsOnWipe,
  type SiglusScreenEffectState,
  type SiglusStageEffectSlot,
} from './screen-effects.js';
export {
  clampSiglusEffectValue,
  siglusApplyScreenEffects,
  siglusEffectCommand,
  siglusEffectProperty,
  siglusEffectPropertyDefault,
  siglusEffectSlot,
  siglusPromoteStageEffectsOnWipe,
  type SiglusScreenEffectState,
  type SiglusStageEffectSlot,
};
import {
  effectiveMouseCursor as siglusEffectiveMouseCursor,
  joypadDirectionConsume as siglusJoypadDirectionConsume,
  joypadDirectionState as siglusJoypadDirectionState,
  joypadModeActive as siglusJoypadModeActive,
  joypadShortcut as siglusJoypadShortcut,
  keyboardShortcut as siglusKeyboardShortcut,
  mouseCursorHidden as siglusMouseCursorHidden,
  updateMouseCursor as siglusUpdateMouseCursor,
  type SiglusCursorShortcutState,
  type SiglusMouseCursorTable,
} from './cursor-shortcuts.js';
export {
  siglusEffectiveMouseCursor as effectiveMouseCursor,
  siglusJoypadDirectionConsume as joypadDirectionConsume,
  siglusJoypadDirectionState as joypadDirectionState,
  siglusJoypadModeActive as joypadModeActive,
  siglusJoypadShortcut as joypadShortcut,
  siglusKeyboardShortcut as keyboardShortcut,
  siglusMouseCursorHidden as mouseCursorHidden,
  siglusUpdateMouseCursor as updateMouseCursor,
  type SiglusCursorShortcutState,
  type SiglusMouseCursorTable,
};
import {
  executeSiglusBgmCommand,
  executeSiglusBgmtableCommand,
  executeSiglusChrkoeCommand,
  executeSiglusKoeCommand,
  executeSiglusMessageVoice,
  executeSiglusPcmchCommand,
  executeSiglusPcmCommand,
  executeSiglusPcmeventCommand,
  playSiglusBgm,
  playSiglusVoiceSafe,
  recordSiglusBgmListened,
  siglusVoicePlaybackRate,
  startSiglusPcmEventRandom,
  startSiglusPcmEventSequence,
  stopSiglusPcmEvent,
  waitSiglusAudio,
  type SiglusAudioDispatchState,
  type SiglusPcmEventConfig,
  type SiglusPcmEventOptions,
  type SiglusPcmEventRecord,
} from './audio-dispatch.js';
export {
  executeSiglusBgmCommand,
  executeSiglusBgmtableCommand,
  executeSiglusChrkoeCommand,
  executeSiglusKoeCommand,
  executeSiglusMessageVoice,
  executeSiglusPcmchCommand,
  executeSiglusPcmCommand,
  executeSiglusPcmeventCommand,
  playSiglusBgm,
  playSiglusVoiceSafe,
  recordSiglusBgmListened,
  siglusVoicePlaybackRate,
  startSiglusPcmEventRandom,
  startSiglusPcmEventSequence,
  stopSiglusPcmEvent,
  waitSiglusAudio,
  type SiglusAudioDispatchState,
  type SiglusPcmEventConfig,
  type SiglusPcmEventOptions,
  type SiglusPcmEventRecord,
};
import {splitSiglusEmojiTokens, type SiglusHistoryEntry} from './text-layout.js';
import {SiglusDisplay, type WipeSpec} from './display.js';
import {wipeSoftness} from './wipe.js';
import {
  runSiglusWipeCommand,
  siglusCanSkipWipe,
  siglusIsBackStagePath,
  siglusProceduralWipe,
  siglusPromoteWipeButtonGroups,
  siglusPromoteWipeFrameActions,
  siglusPromoteWipeObjects,
  siglusWipe,
  siglusWipeDuration,
  type SiglusWipePipelineState,
} from './wipe-pipeline.js';
export {
  runSiglusWipeCommand,
  siglusCanSkipWipe,
  siglusIsBackStagePath,
  siglusProceduralWipe,
  siglusPromoteWipeButtonGroups,
  siglusPromoteWipeFrameActions,
  siglusPromoteWipeObjects,
  siglusWipe,
  siglusWipeDuration,
  type SiglusWipePipelineState,
};
import {
  SiglusVm,
  parseSiglusFlagCounts,
  type Argument,
  type SiglusCheckpoint,
  type SiglusCommand,
  type SiglusLineAsset,
  type SiglusTag,
  type Value,
} from './vm.js';

import {
  addSiglusHistory,
  appendSiglusHistory,
  clearSiglusHistory,
  executeSiglusMsgbkCommand,
  siglusHistoryCapacity,
  type SiglusBacklogState,
} from './backlog-state.js';
import {
  INTLIST_BIT_WIDTH,
  SCREEN_EVENT_TO_EFFECT,
  SCREEN_PROP_TO_EFFECT,
  configIntPrefix,
  formatNumberedStem,
  isSyscomHideMwndAvailable,
  isSyscomLoadAvailable,
  isSyscomMsgBackAvailable,
  isSyscomReadSkipAvailable,
  isSyscomReturnSelAvailable,
  isSyscomSaveAvailable,
  messageFrameWatchers,
  parseSelectIniEntry,
  playbackLimits,
  playbackSwitches,
  readSyscomMenuFlags,
  resolveSiglusKoeModeDefault,
  resolveSiglusMovieSource,
  siglusInitDefaults,
  siglusResizeCount,
  systemOptions,
  type PlaybackSettings,
  type ScriptFontOverride,
  type SiglusAuditObserver,
  type SyscomMenu,
  type SyscomMenuFlags,
  type SyscomMenus,
  type SystemOption,
  type WipeRange,
} from './syscom-state.js';
import {siglusSyscomCommand, type SiglusSyscomCommandsState} from './syscom-commands.js';
export {resolveSiglusMovieSource, siglusInitDefaults};
export {siglusSyscomCommand, type SiglusSyscomCommandsState};
import {siglusDispatchCommand, type SiglusCommandRouterState} from './command-router.js';
export {siglusDispatchCommand, type SiglusCommandRouterState};
import {
  siglusApplyMovieVolume,
  siglusEditboxCommand,
  siglusEditboxCount,
  siglusG00bufCommand,
  siglusG00bufCount,
  siglusIncludeCommand,
  siglusMathCommand,
  siglusMovieAttenuation,
  siglusMovieCommand,
  siglusPlayMovie,
  siglusScriptCommand,
  siglusStartMovie,
  siglusStopMovie,
  siglusSystemCommand,
  siglusTimewaitCommand,
  type SiglusSystemCommandsState,
} from './system-commands.js';
export {
  siglusApplyMovieVolume,
  siglusEditboxCommand,
  siglusEditboxCount,
  siglusG00bufCommand,
  siglusG00bufCount,
  siglusIncludeCommand,
  siglusMathCommand,
  siglusMovieAttenuation,
  siglusMovieCommand,
  siglusPlayMovie,
  siglusScriptCommand,
  siglusStartMovie,
  siglusStopMovie,
  siglusSystemCommand,
  siglusTimewaitCommand,
  type SiglusSystemCommandsState,
};
import {
  expandSiglusNamae,
  loadSiglusCgTable,
  loadSiglusDatabase,
  parseSiglusNamaeToken,
  recordSiglusCgSeen,
  resolveSiglusNamae,
  siglusCgFlagCount,
  siglusDatabaseCnt,
  siglusMaskCnt,
  siglusNamaeKey,
  type SiglusNamaeCgTableState,
  type SiglusNamaeToken,
} from './namae-cgtable.js';
export {
  expandSiglusNamae,
  loadSiglusCgTable,
  loadSiglusDatabase,
  parseSiglusNamaeToken,
  recordSiglusCgSeen,
  resolveSiglusNamae,
  siglusCgFlagCount,
  siglusDatabaseCnt,
  siglusMaskCnt,
  siglusNamaeKey,
  type SiglusNamaeCgTableState,
  type SiglusNamaeToken,
};

import {
  siglusAttachHistoryToSave,
  siglusCaptureFileKey,
  siglusDeserializeDrawObject,
  siglusLocalCaptureGraphic,
  siglusNewestSlot,
  siglusObjectPersisted,
  siglusParseConfigInt32,
  siglusQuickSlotAt,
  siglusQuickUnifiedSlot,
  siglusSaveCount,
  siglusSaveHistorySlice,
  siglusSaveSlot,
  siglusSaveSlotAddress,
  siglusUnifiedSlot,
  type SiglusSaveSlotState,
  type SiglusSlotSave,
  type SiglusSlotChange,
} from './save-slots.js';
export {
  siglusAttachHistoryToSave,
  siglusCaptureFileKey,
  siglusDeserializeDrawObject,
  siglusLocalCaptureGraphic,
  siglusNewestSlot,
  siglusObjectPersisted,
  siglusParseConfigInt32,
  siglusQuickSlotAt,
  siglusQuickUnifiedSlot,
  siglusSaveCount,
  siglusSaveHistorySlice,
  siglusSaveSlot,
  siglusSaveSlotAddress,
  siglusUnifiedSlot,
  type SiglusSaveSlotState,
  type SiglusSlotSave,
};
import {
  siglusCaptureSave,
  siglusFlushReadFlags,
  siglusLoadSave,
  siglusOpenSaveStore,
  siglusPersistGalleryFlags,
  siglusPersistOptions,
  siglusPersistPlayTime,
  siglusRestoreSave,
  siglusScheduleReadFlagsFlush,
  siglusStartPlayTime,
  siglusTotalPlayTime,
  siglusUpdateSlots,
  siglusWriteSlot,
  type HistoryPoint,
  type PlayerSave,
  type SiglusSaveRestoreState,
} from './save-restore.js';
export {
  siglusCaptureSave,
  siglusFlushReadFlags,
  siglusLoadSave,
  siglusOpenSaveStore,
  siglusPersistGalleryFlags,
  siglusPersistOptions,
  siglusPersistPlayTime,
  siglusRestoreSave,
  siglusScheduleReadFlagsFlush,
  siglusStartPlayTime,
  siglusTotalPlayTime,
  siglusUpdateSlots,
  siglusWriteSlot,
  type HistoryPoint,
  type PlayerSave,
  type SiglusSaveRestoreState,
};
import {
  siglusBackground,
  siglusCallSystemScene,
  siglusCast,
  siglusCastPlacements,
  siglusFade,
  siglusPageInput,
  siglusPreloadNextLine,
  siglusPreloadSharedCastAtPage,
  siglusQueueMessageFrameInput,
  siglusRefreshMessageFrame,
  siglusReleaseUnusedObjectMovies,
  siglusRenderMessageObjects,
  siglusRenderObjects,
  siglusResetStageForMenu,
  siglusRestoreCastCostumes,
  siglusRunSystemScene,
  siglusSpriteCostume,
  siglusWaitAtPage,
  type SiglusSceneRunnerState,
} from './scene-runner.js';
export {
  siglusBackground,
  siglusCallSystemScene,
  siglusCast,
  siglusCastPlacements,
  siglusFade,
  siglusPageInput,
  siglusPreloadNextLine,
  siglusPreloadSharedCastAtPage,
  siglusQueueMessageFrameInput,
  siglusRefreshMessageFrame,
  siglusReleaseUnusedObjectMovies,
  siglusRenderMessageObjects,
  siglusRenderObjects,
  siglusResetStageForMenu,
  siglusRestoreCastCostumes,
  siglusRunSystemScene,
  siglusSpriteCostume,
  siglusWaitAtPage,
  type SiglusSceneRunnerState,
};
import {
  clearSiglusMessageWaitState,
  shouldStopSiglusVoiceOnClear,
  siglusAutoCharacterWait,
  siglusAutoMinimumWait,
  siglusAutoModeChars,
  siglusAutoModeEnabled,
  siglusAutoModeVoiceWaitMs,
  siglusAutoModeWaitMs,
  siglusMessageAnimation,
  siglusMessageRevealInstant,
  siglusMessageRevealSpeed,
  siglusMessageSkipUnread,
  siglusMessageSkipping,
  siglusPageControlsShown,
  siglusReadSkipping,
  siglusRevealRemainingMs,
  siglusRevealVisibleCount,
  siglusScriptIsSkipping,
  siglusShouldDisableReadSkip,
  type SiglusMwndFlowState,
} from './mwnd-flow.js';
export {
  clearSiglusMessageWaitState,
  shouldStopSiglusVoiceOnClear,
  siglusAutoCharacterWait,
  siglusAutoMinimumWait,
  siglusAutoModeChars,
  siglusAutoModeEnabled,
  siglusAutoModeVoiceWaitMs,
  siglusAutoModeWaitMs,
  siglusMessageAnimation,
  siglusMessageRevealInstant,
  siglusMessageRevealSpeed,
  siglusMessageSkipUnread,
  siglusMessageSkipping,
  siglusPageControlsShown,
  siglusReadSkipping,
  siglusRevealRemainingMs,
  siglusRevealVisibleCount,
  siglusScriptIsSkipping,
  siglusShouldDisableReadSkip,
  type SiglusMwndFlowState,
};
import {
  siglusBtnSelCommand,
  siglusRunSelbtn,
  siglusStageMwndCommand,
  siglusWorldCommand,
  type SiglusMwndCommandsDisplay,
  type SiglusMwndCommandsState,
  type SiglusMwndWindowOverride,
} from './mwnd-commands.js';
export {
  siglusBtnSelCommand,
  siglusRunSelbtn,
  siglusStageMwndCommand,
  siglusWorldCommand,
  type SiglusMwndCommandsDisplay,
  type SiglusMwndCommandsState,
  type SiglusMwndWindowOverride,
};

export interface SiglusGame {
  files: ReadonlyMap<string, ByteSource>;
  pack: SiglusScenePack;
  config: ReadonlyMap<string, string> & {readonly nameEntries?: readonly string[]};
  title: string;
  gameId?: string;
  saveKey: string;
  appendDir?: string;
  appendName?: string;
}

export async function openSiglusGame(
  files: ReadonlyMap<string, ByteSource>,
  options?: {appendDir?: string; appendName?: string},
): Promise<SiglusGame> {
  const scenes = files.get('scene.pck');
  const configuration = files.get('gameexe.dat');
  if (!scenes || !configuration) throw new Error('Choose the Siglus game folder.');
  const selectSource = files.get('select.ini');
  const [sceneBytes, configBytes, selectBytes] = await Promise.all([
    scenes.read(0, scenes.size),
    configuration.read(0, configuration.size),
    selectSource?.read(0, selectSource.size),
  ]);
  const pack = new SiglusScenePack(sceneBytes);
  const config = pack.configuration(configBytes);
  const title = config.get('GAMENAME')?.split('"')[1]?.normalize('NFKC') ?? 'SiglusEngine';
  const gameId = config.get('GAMEID')?.split('"')[1];
  const selectEntry = selectBytes && parseSelectIniEntry(selectBytes, options?.appendDir);
  const appendDir = options?.appendDir ?? selectEntry?.appendDir;
  const appendName = options?.appendName ?? selectEntry?.appendName;
  const hashBytes =
    sceneBytes.buffer instanceof ArrayBuffer
      ? new Uint8Array(sceneBytes.buffer, sceneBytes.byteOffset, sceneBytes.byteLength)
      : sceneBytes.slice();
  const hash = await crypto.subtle.digest('SHA-256', hashBytes);
  const saveKey =
    'siglus:' +
    Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return {files, pack, config, title, gameId, saveKey, appendDir, appendName};
}

export class SiglusPlayer {
  private readonly controller = new AbortController();
  private readonly display: SiglusDisplay;
  private readonly audio: SiglusAudio;
  private readonly objects = [new Map<number, DrawObject>(), new Map<number, DrawObject>()];
  private readonly messageObjects = new Map<number, Map<number, DrawObject>>();
  private readonly messageFaces = new Map<number, Map<number, DrawObject>>();
  private readonly messageButtonOffsets = new Map<string, number[]>();
  private readonly messageCloseAnimations = new Map<number, {type?: number; time?: number}>();
  private readonly messageOpenAnimations = new Map<number, {type?: number; time?: number}>();
  private readonly messageFilterFiles = new Map<number, string>();
  private readonly messageFrameFiles = new Map<number, string>();
  private readonly mwndWindowOverrides = new Map<
    number,
    {
      pos?: [number, number];
      size?: [number, number];
      mojiCnt?: [number, number];
      layer?: number;
      order?: number;
    }
  >();
  private readonly stageEffects = new Map<string, SiglusStageEffectSlot>();
  private readonly maskEvents = new Map<string, ObjectIntEvent>();
  private anchoredOpacities?: WeakSet<NonNullable<DrawObject['opacity']>>;
  private anchoredMovements?: WeakSet<NonNullable<DrawObject['movement']>>;
  private messageObjectsDirty = false;
  private systemObjects?: Map<number, DrawObject>;
  private systemBackObjects?: Map<number, DrawObject>;
  private systemObjectsDirty = false;
  private systemObjectMoves?: Set<DrawObject>;
  private excallAllocated = false;
  private readonly excallFlags = new Map<number, number>();
  private excallFlagSize?: number;
  private readonly groupProps = new Map<string, number>();
  private readonly selectionSaves: PlayerSave[] = [];
  private stagedSelectionSave?: PlayerSave;
  private lastKoeNo = -1;
  private lastKoeChar = -1;
  private scriptMsgBackDisabled = false;
  private scriptHistoryRecordingDisabled = false;
  private scriptAutoSavePointDisabled = false;
  private shortcutDisabled = false;
  private scriptHideMwndDisabled = false;
  private mwndBtnTouchEnabled = true;
  private endMsgByKeyDisabled = false;
  private scriptMessageNowait = false;
  private scriptKoeDontStopOn = false;
  private scriptKoeDontStopOff = false;
  private scriptMwndOpenAnimeForce = false;
  private keyWaitDisabled = false;
  private scriptFlag10 = false;
  private scriptFlag30 = false;
  private mathRandSeed = 1;
  private skipTriggerArmed = false;
  private skipTriggerFired = false;
  private msgAsyncMode = false;
  private msgAsyncModeOnce = false;
  private asyncReveal?: Promise<void>;
  private finishAsyncReveal?: () => void;
  private scriptAutoMode = false;
  private scriptAutoModeMojiWait = -1;
  private scriptAutoModeMinWait = -1;
  private captureBuffer?: Uint8Array;
  private captureSize?: readonly [number, number];
  private shareCapture?: Uint8Array;
  private autoSkipEnabled = false;
  private mouseMoveByKeyDisabled = false;
  private autoModeMojiCnt = 0;
  private pendingWipe?: Promise<void>;
  private wipeKeyWaitMode = -1;
  private systemFrontObjects?: Map<number, DrawObject>;
  private systemFrontObjectsDirty = false;
  private systemFont?: ScriptFontOverride;
  private scriptFont?: ScriptFontOverride;
  private messageHidden = false;
  private quakeStopped = false;
  private timeStopped = false;
  private readonly joypad = new SiglusJoypad();
  private joypadModeOverride = -1;
  private excallJoypadModeOverride = -1;
  private pendingSystemShortcut?: string;
  private scriptFlag96 = false;
  private scriptBgmFade = false;
  private scriptMsgBackDispOff = false;
  private scriptFlag68 = false;
  private scriptFlag69 = false;
  private scriptFlag70 = false;
  private scriptMouseCursorHideOnoff = -1;
  private scriptMouseCursorHideTime = -1;
  private scriptMouseCursorForceHidden = false;
  private mouseCursorNo = 0;
  private mouseCursorTable?: SiglusMouseCursorTable;
  private mouseCursorLastMoveAt?: number;
  private mouseCursorLastPointer?: readonly [number, number];
  private mouseCursorUrls = new Map<number, Promise<string>>();
  private systemSkipDisabled = false;
  private systemCallDepth = 0;
  private get systemCallActive(): boolean {
    return this.systemCallDepth > 0;
  }
  private readSkipEnabled = false;
  private playTimeBase = 0n;
  private playTimeStartedAt?: number;
  private requestedFrameAction?: SiglusFrameAction;
  private readonly globalExtraSwitches = new Map<number, boolean>();
  private readonly localExtraSwitches = new Map<number, number>();
  private readonly localExtraSwitchEnable = new Map<number, number>();
  private readonly localExtraSwitchExist = new Map<number, number>();
  private readonly localExtraModeValues = new Map<number, number>();
  private readonly localExtraModeEnable = new Map<number, number>();
  private readonly localExtraModeExist = new Map<number, number>();
  private readonly pendingFrameWatchers = new Set<(typeof messageFrameWatchers)[number]>();
  private messagePointerAction?: {channel: number; scene: string; command: string};
  private messagePointerChanged = false;
  private skipUnreadOverride?: boolean;
  private scriptMessageAnimationsDisabled = false;
  private pageReadFlags: {scene: string; flag: number}[] = [];
  private readonly readFlags = new Map<string, Set<number>>();
  private pageAlreadyRead = false;
  private autoEnabled = false;
  private pageCharacters = 0;
  private voiceMode = 0;
  private readonly playbackDefaults: PlaybackSettings;
  private readonly playback: PlaybackSettings;
  private readonly options = new Map<SystemOption, boolean>();
  private messageFont: SiglusFontSettings;
  private readonly defaultMessageFont: SiglusFontSettings;
  private screenSettings: SiglusScreenSettings;
  private readonly defaultScreenSettings: SiglusScreenSettings;
  private moviePlayer: SiglusMoviePlayer = 'wmp';
  private readonly configuration: SiglusConfiguration;
  private readonly systemCounters = new Map<number, RealCounter>();
  private readonly sceneCounters = new Map<number, RealCounter>();
  private waitingForPage = false;
  private systemMenuEnabled = true;
  private userMessageHidden = false;
  private inputSampled = false;
  private sampleJoypad(): void {
    const navigator = this.root.ownerDocument.defaultView?.navigator;
    let gamepad: Gamepad | undefined;
    try {
      gamepad = navigator
        ?.getGamepads?.()
        .find((pad): pad is Gamepad => Boolean(pad?.connected && pad.mapping === 'standard'));
    } catch {
      // Gamepad access may be disabled by the document's permissions policy.
    }
    this.joypad.sample(gamepad);
  }

  private joypadModeActive(): boolean {
    return siglusJoypadModeActive(this as unknown as SiglusCursorShortcutState);
  }

  private joypadDirectionState(direction: number, command: number): number {
    return siglusJoypadDirectionState(
      this as unknown as SiglusCursorShortcutState,
      direction,
      command,
    );
  }

  /** Consuming twin of joypadDirectionState for operation 16 (leaf 0x6c09b0). */
  private joypadDirectionConsume(direction: number): number {
    return siglusJoypadDirectionConsume(this as unknown as SiglusCursorShortcutState, direction);
  }

  private sampleInputNow(): void {
    this.display.sampleInput();
    this.sampleJoypad();
  }
  private readonly filterDefaults: [number, number, number, number];
  private readonly filterColor: [number, number, number, number];
  private wait?: (value: number) => void;
  private readonly activeGroups = new Set<number>();
  private readonly cancelGroups = new Set<number>();
  private readonly groupCancelSe = new Map<number, number>();
  private readonly backButtonGroups = new Map<number, SiglusPendingGroup>();
  private readonly decisions = new Map<number, number>();
  private readonly lastGroupResults = new Map<number, number>();
  private readonly lastGroupActions = new Map<number, number>();
  // Sticky get_hit_no/get_pushed_no fields (+0x1cc/+0x1d0): written only on
  // hit/push transitions (0x602976/0x602a00), cleared only by init/start/
  // decide/cancel — never by hover-leave, release, or end.
  private groupHitNos = new Map<number, number>();
  private groupPushedNos = new Map<number, number>();
  private decisionReady?: () => void;
  private objectsDirty = false;
  private objectMoves?: Set<DrawObject>;
  private pages = 0;
  private pendingText = false;
  private pendingLoadSound = false;
  private pendingLoadWipe = false;
  private printing = false;
  private revealWholePage = false;
  private speed = -1;
  private readonly startScene: string;
  private readonly movies: BrowserFullscreenMoviePlayer;
  private readonly objectMovies = new Set<SiglusOmvPlayback>();
  private vm!: SiglusVm;
  private linePreload?: Promise<void>;
  private messageButtonsEnabled = true;
  private syscomMenus?: SyscomMenus;
  private readonly disabledMessageButtons = new Set<number>();
  private saveStore?: IndexedDbStore;
  private readonly saves = new Map<number, PlayerSave>();
  private readonly quickSaves = new Map<number, PlayerSave>();
  private readonly endSaves = new Map<number, PlayerSave>();
  private readonly innerSaves = new Map<number, PlayerSave>();
  private readonly saveHistory: HistoryPoint[] = [];
  private lastSaveHistoryTime = -Infinity;
  private savePoint?: PlayerSave;
  private dayStage = false;
  private selectedSave?: PlayerSave;
  private lastSelectionMessage = '';
  private voiceSpeedSwitches: [boolean, boolean, boolean] = [false, false, false];
  private voiceSpeedRate = 100;
  private localExtraModes?: Map<number, number>;
  private objectDispFlags?: Map<number, number>;
  private mouseCursorHideEnabled?: boolean;
  private mouseCursorHideTime?: number;
  private dialogConfirmEnabled = true;
  /**
   * Host overwrite-confirm hook for syscom save/quick_save. Native leaves
   * 0x66bc70/0x66bf30 show a MessageBoxW (leaf 0x61ab30) when arg1 and the
   * confirmation-dialog flag (+0x19b) are set and the target file exists;
   * IDNO (7) aborts without writing. Undefined (headless/host without a
   * dialog) proceeds, equivalent to IDYES. The browser runtime wires
   * window.confirm here (Pillar2 #58).
   */
  saveOverwriteConfirm?: (slot: number) => boolean | Promise<boolean>;
  /**
   * Host confirm hook for syscom.end_game (242). Native leaf 0x66caa0 shows
   * a MessageBoxW (0x61ab30) when arg0 is set and cancels on IDNO (7,
   * 0x66cad7). Undefined (headless/host without a dialog) proceeds,
   * equivalent to IDYES.
   */
  endGameConfirm?: () => boolean | Promise<boolean>;
  /**
   * Host MessageBox hooks for syscom load-family confirm prompts. Native
   * leaves 0x66be60 (load), 0x66c150 (quick_load), 0x66c480 (end_load) and
   * 0x66c560 (inner_load) show cfg+0x1476c via 0x61ab30 when the confirm
   * arg and the +0x19b dialog flag are set; IDNO (7) cancels before any
   * wipe/SE/load queue. return_sel (0x66c8f0, cfg+0x147fc) and
   * return_to_menu (0x66c9a0, cfg+0x147e4) prompt on arg0 with no +0x19b
   * gate. Undefined (headless/host without a dialog) proceeds, equivalent
   * to IDYES. The browser runtime wires window.confirm here.
   */
  loadConfirm?: () => boolean | Promise<boolean>;
  returnSelConfirm?: () => boolean | Promise<boolean>;
  returnMenuConfirm?: () => boolean | Promise<boolean>;
  /**
   * Host MessageBox hook for global.message_box. Native 0x61aae0 shows
   * MessageBoxW (caption = window-title wstring at [0xae1abc]+0x1c) and the
   * caller at 0x5692e0 normalizes the raw ID (IDOK/IDYES→0, IDCANCEL→1,
   * IDNO→1, YESNOCANCEL IDCANCEL→2). Undefined (headless) returns the OK
   * normalization 0 without a dialog. The browser runtime wires
   * BrowserWindowsMessageBoxHost (Pillar2 #246).
   */
  messageBox?: WindowsMessageBoxHost;
  private readonly system = new Map<number, number>();
  private readonly galleryFlags = new Map<number, number>();
  private readonly unhandledCommands = new Map<
    string,
    {count: number; scene: string; line: number}
  >();
  private readonly unhandledProperties = new Map<
    string,
    {count: number; scene: string; line: number}
  >();
  private readonly auditObserve?: SiglusAuditObserver;
  private movieError?: Error;
  private skip = false;
  private skipAllowed = true;
  private readonly stageProperties = new Map<string, Value>();
  private readonly castAnchors = new Map<string, Value>();
  private readonly usesLegacyIncludes: boolean;
  private readonly databases = new Map<number, Promise<SiglusDbs | undefined>>();
  private readonly bgmListened = new Set<string>();
  private readonly cgTable = new Map<string, number>();
  private readonly cgNameByFlag = new Map<number, string>();
  // Raw flag values by flagNo (native stores/returns full dwords via bound
  // leaf 0x560da0; viewed iff value == 1). Persisted as [flagNo, value] pairs;
  // legacy bare-number arrays load as value 1.
  private readonly cgFlags = new Map<number, number>();
  private worldsByPage = new Map<number, SiglusWorld[]>();
  private btnSelItemsByPage = new Map<
    number,
    {name: string; objects?: Map<number, DrawObject>}[]
  >();
  private readonly cgFlagLimit: number;
  private cgEntryFlags?: readonly (number | undefined)[];
  private cgTableLoaded = false;
  private cgTableDisabled = false;
  private readonly noSaveObjectIds: ReadonlySet<number>;
  private readonly namaeIds = new Map<string, number>();
  private readonly namaeValues = new Map<number, string>();
  private readonly namaeAliases = new Map<string, string>();
  private readonly frameActions = new Map<string, ActiveFrameAction>();
  private readonly frameActionCounters = new Map<string, RealCounter>();
  private readonly endingFrameActions = new Set<string>();
  private readonly pendingButtonCalls: {scene: string; command: string}[] = [];
  private flushingButtonCalls = false;
  private mainFrameActionDepth?: number;
  private tickingFrameActions = false;
  private readonly pcmEvents = new Map<number, SiglusPcmEventRecord>();
  private currentCast: string[] = [];
  private currentCastCostumes: (string | null)[] = [];
  private pendingBackground?: SiglusBackground;
  private stagedBackground?: SiglusBackground;

  private get needsFrameTick(): boolean {
    if (this.tickingFrameActions) return false;
    if (this.frameActions?.size) return true;
    for (const movie of this.objectMovies ?? []) if (movie.needsEndCheck) return true;
    return false;
  }

  private get skipping(): boolean {
    return siglusMessageSkipping(this as unknown as SiglusMwndFlowState);
  }

  private get skipUnread(): boolean {
    return siglusMessageSkipUnread(this as unknown as SiglusMwndFlowState);
  }

  private cachedGlobalFlagCount?: number;

  /** GLOBAL_FLAG.CNT (default 1000): Z/G vector size used by bound leaf 0x560da0. */
  private get globalFlagCount(): number {
    if (this.cachedGlobalFlagCount === undefined)
      this.cachedGlobalFlagCount = parseSiglusFlagCounts(this.game.config).globalFlag;
    return this.cachedGlobalFlagCount;
  }

  constructor(
    private readonly root: HTMLElement,
    private readonly game: SiglusGame,
    windowOptions: ConstructorParameters<typeof SiglusDisplay>[7],
    private readonly trace?: (tag: SiglusTag) => void,
  ) {
    const {files, config} = game;
    const observe = (
      root.ownerDocument?.defaultView as (Window & {__siglusObserve?: SiglusAuditObserver}) | null
    )?.__siglusObserve;
    if (observe) {
      this.auditObserve = observe;
      const rawConfig: unknown = config;
      if (rawConfig instanceof Map) {
        const cfgMap = rawConfig as Map<string, string>;
        const origGet = cfgMap.get.bind(cfgMap);
        const origHas = cfgMap.has.bind(cfgMap);
        const normKey = (k: string) => k.replace(/\.\d+(?=\.|$)/g, '.NNN');
        cfgMap.get = (k: string) => {
          observe.gameexe.add(normKey(k));
          return origGet(k);
        };
        cfgMap.has = (k: string) => {
          observe.gameexe.add(normKey(k));
          return origHas(k);
        };
      }
    }
    const [width, height] = (config.get('SCREEN_SIZE') ?? '1920,1080').split(',').map(Number);
    if (
      !width ||
      !height ||
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1 ||
      width * height > 16_777_216
    )
      throw new Error('Invalid Siglus screen size');
    this.startScene = config.get('START_SCENE')?.split('"')[1] ?? '_start';
    this.usesLegacyIncludes =
      game.pack.commandNames.includes('$bs_disp_in') &&
      game.pack.commandNames.includes('$check_file_exist');
    this.noSaveObjectIds = parseNoSaveObjectIds(config);
    for (const value of config.nameEntries ?? []) {
      const match = /^"([^"]*)"\s*,\s*"([^"]*)"/.exec(value);
      if (match) this.namaeAliases.set(match[1]!.toLowerCase(), match[2]!);
    }
    this.cgFlagLimit = Math.max(0, Number(config.get('CGTABLE_FLAG_CNT') ?? 10000) | 0);
    this.audio = new SiglusAudio(files, config, root, game.saveKey + ':audio');
    const initDefaults = siglusInitDefaults(config);
    this.defaultMessageFont = {
      name: config.get('CONFIG.FONT.NAME')?.split('"')[1] ?? '',
      bold: initDefaults.fontBold,
      shadow: initDefaults.fontShadow,
      showProportional: false,
    };
    this.messageFont = {...this.defaultMessageFont};
    this.defaultScreenSettings = {
      fullscreen: initDefaults.fullscreen,
      windowScale: 1,
      fullscreenLayout: 'fit',
      scaleX: 1,
      scaleY: 1,
      offsetX: 0,
      offsetY: 0,
      syncScale: true,
    };
    this.screenSettings = {...this.defaultScreenSettings};
    this.configuration = new SiglusConfiguration(
      root,
      files.get('siglusengine.exe'),
      this.controller.signal,
    );
    // 1.1.141.3 loader 0x69b02e ('FILTER_COLOR = %d , %d , %d , %d' via the
    // all-or-nothing sscanf engine 0x6be460) packs via 0x55d360 into the
    // dword at +0xf7dd; its preset 0x80000000 there (store at 0x6957d9) is
    // [0, 0, 0, 128] in component order. A partial/malformed value retains
    // every preset component, unlike per-element Number() fallbacks.
    const color = parseNumbers(config, 'CONFIG.FILTER_COLOR', [0, 0, 0, 128]);
    this.filterDefaults = [color[0] ?? 0, color[1] ?? 0, color[2] ?? 0, color[3] ?? 128];
    this.filterColor = [...this.filterDefaults];
    this.playbackDefaults = initDefaults.playbackDefaults;
    this.playback = {...this.playbackDefaults};
    this.voiceMode = resolveSiglusKoeModeDefault(config);
    const savedOptions = localStorage.getItem(game.saveKey + ':options');
    if (savedOptions) {
      try {
        const values = JSON.parse(savedOptions);
        this.joypad.settings = {
          swapAB: values?.joypad?.swapAB === true,
          swapXY: values?.joypad?.swapXY === true,
        };
        const playback = values?.playback;
        for (const key of Object.keys(playbackLimits) as (keyof typeof playbackLimits)[]) {
          const value = playback?.[key];
          if (Number.isInteger(value) && value >= 0 && value <= playbackLimits[key])
            this.playback[key] = value;
        }
        for (const key of playbackSwitches)
          if (typeof playback?.[key] === 'boolean') this.playback[key] = playback[key];
        if (
          Array.isArray(values?.filter) &&
          values.filter.length === 4 &&
          values.filter.every(
            (value: unknown) =>
              typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 255,
          )
        )
          this.filterColor.splice(0, 4, ...(values.filter as number[]));
        for (const [option] of systemOptions)
          if (typeof values?.[option] === 'boolean') this.options.set(option, values[option]);
        for (const [slot, enabled] of Object.entries(values?.globalExtraSwitches ?? {}))
          if (typeof enabled === 'boolean' && /^\d+$/.test(slot))
            this.globalExtraSwitches.set(Number(slot), enabled);
        if (typeof values?.font === 'string') this.messageFont.name = values.font;
        if (typeof values?.fontBold === 'boolean') this.messageFont.bold = values.fontBold;
        if ([0, 1, 2, 3].includes(values?.fontShadow)) this.messageFont.shadow = values.fontShadow;
        if (typeof values?.fontShowProportional === 'boolean')
          this.messageFont.showProportional = values.fontShowProportional;
        if (typeof values?.fullscreen === 'boolean')
          this.screenSettings.fullscreen = values.fullscreen;
        const screen = values?.screen;
        if (screen) {
          if ([0.5, 0.75, 1, 1.5, 2].includes(screen.windowScale))
            this.screenSettings.windowScale = screen.windowScale;
          if (
            ['native', 'stretch', 'fit', 'height', 'width', 'custom'].includes(
              screen.fullscreenLayout,
            )
          )
            this.screenSettings.fullscreenLayout = screen.fullscreenLayout;
          for (const axis of ['scaleX', 'scaleY'] as const)
            if (typeof screen[axis] === 'number' && screen[axis] >= 0.5 && screen[axis] <= 3)
              this.screenSettings[axis] = screen[axis];
          for (const axis of ['offsetX', 'offsetY'] as const)
            if (typeof screen[axis] === 'number' && Math.abs(screen[axis]) <= 1)
              this.screenSettings[axis] = screen[axis];
          if (typeof screen.syncScale === 'boolean')
            this.screenSettings.syncScale = screen.syncScale;
        }
        if (values?.moviePlayer === 'mci' || values?.moviePlayer === 'wmp')
          this.moviePlayer = values.moviePlayer;
        if (
          Array.isArray(values?.voiceSpeedSwitches) &&
          values.voiceSpeedSwitches.length === 3 &&
          values.voiceSpeedSwitches.every((v: unknown) => typeof v === 'boolean')
        )
          this.voiceSpeedSwitches = [...values.voiceSpeedSwitches] as [boolean, boolean, boolean];
        if (
          typeof values?.voiceSpeedRate === 'number' &&
          Number.isInteger(values.voiceSpeedRate) &&
          values.voiceSpeedRate >= 100 &&
          values.voiceSpeedRate <= 300
        )
          this.voiceSpeedRate = values.voiceSpeedRate;
      } catch {
        // An unreadable settings record falls back to the installation defaults.
      }
    }
    this.applyVoiceDuck();
    this.display = new SiglusDisplay(
      root,
      files,
      config,
      width,
      height,
      this.controller.signal,
      () => {
        if (this.canSkipWipe() && this.display.finishWipe()) return;
        if (this.systemCallActive) return;
        if (this.userMessageHidden) {
          this.revealMessage();
          return;
        }
        if (this.printing) {
          // 1.1.141.3 0x67d3dc: script.set_key_disable (64.54, +0x353) blocks key/click reveal skip.
          if (this.endMsgByKeyDisabled) return;
          this.revealWholePage = true;
          this.finishAsyncReveal?.();
          this.wait?.(1);
          return;
        }
        // 1.1.141.3 0x630392..0x630575: user advance input while 64.48 (+0x378) is armed
        // sets skip_trigger_fired (+0x1a5) to fast-forward async animations before page wait.
        if (this.skipTriggerArmed && !this.waitingForPage) {
          this.skipTriggerFired = true;
        }
        this.wait?.(1);
      },
      windowOptions,
      (active) => {
        this.skip = active;
        if (active && this.skipping && this.pendingText) {
          this.revealWholePage = true;
          this.finishAsyncReveal?.();
          this.wait?.(1);
        }
      },
      () => {
        if (this.cancelGroups.size && (!this.waitingForPage || this.systemCallActive)) {
          let cancelled = false;
          for (const group of this.cancelGroups) {
            if (!this.systemCallActive || group >= 100_000) {
              const cancelSe = this.groupCancelSe.get(group) ?? -1;
              if (cancelSe >= 0) void this.playSystemSound(cancelSe);
              this.choose({id: -1, group}, true);
              cancelled = true;
            }
          }
          if (cancelled) return true;
        }
        if (!this.waitingForPage || !this.systemMenuEnabled || this.systemCallActive) return false;
        if (this.userMessageHidden) this.revealMessage();
        else this.wait?.(3);
        return true;
      },
      (seNo, kind) => {
        void this.playButtonSound(seNo, kind);
      },
      () => {
        // Native SiglusEngine 0x623b80: VK_SPACE (0x20) toggles hide_mwnd during message display
        // without advancing dialogue; pressing Space while hidden restores the message window.
        if (this.systemCallActive) return false;
        if (this.userMessageHidden) {
          this.revealMessage();
          return true;
        }
        if (
          (this.waitingForPage || this.printing) &&
          this.hideMwndAvailable() &&
          !this.messageHidden
        ) {
          this.setUserMessageHidden(true);
          return true;
        }
        return false;
      },
      () =>
        Boolean(
          this.waitingForPage &&
          this.wait &&
          this.pendingText &&
          !this.printing &&
          !this.userMessageHidden &&
          !this.messageHidden &&
          !this.systemCallActive,
        ),
    );
    this.display.stage.addEventListener(
      'wheel',
      (event) => {
        if (
          event.deltaY < 0 &&
          this.waitingForPage &&
          !this.systemCallActive &&
          !this.userMessageHidden &&
          this.msgBackAvailable()
        ) {
          event.preventDefault();
          this.wait?.(5);
          return;
        }
        if (
          event.deltaY <= 0 ||
          this.userMessageHidden ||
          (!this.waitingForPage && !this.printing && !this.skipTriggerArmed) ||
          this.systemCallActive ||
          !this.systemOption('WHEEL_NEXT_MESSAGE_ONOFF')
        )
          return;
        event.preventDefault();
        if (this.printing) {
          if (this.endMsgByKeyDisabled) return;
          this.revealWholePage = true;
          this.finishAsyncReveal?.();
        } else if (this.skipTriggerArmed && !this.waitingForPage) {
          this.skipTriggerFired = true;
        }
        this.wait?.(1);
      },
      {passive: false, signal: this.controller.signal},
    );
    // Native SiglusEngine: VK_PRIOR (PageUp) opens backlog during message wait just like wheel-up.
    this.display.stage.addEventListener(
      'keydown',
      (event) => {
        if (
          event.key === 'PageUp' &&
          !event.repeat &&
          this.waitingForPage &&
          !this.systemCallActive &&
          !this.userMessageHidden &&
          this.msgBackAvailable()
        ) {
          event.preventDefault();
          this.wait?.(5);
        }
      },
      {signal: this.controller.signal},
    );
    const refreshFrameInput = () => {
      this.queueMessageFrameInput();
      if (
        this.waitingForPage &&
        (this.pendingFrameWatchers.size || this.messagePointerChanged || this.frameActions.size)
      )
        this.wait?.(6);
    };
    const frameInputOptions = {signal: this.controller.signal};
    for (const type of ['pointerenter', 'pointermove', 'pointerleave', 'pointerdown'] as const)
      this.display.stage.addEventListener(type, refreshFrameInput, frameInputOptions);
    for (const type of ['pointerdown', 'keydown'] as const)
      this.display.stage.addEventListener(
        type,
        () => (this.joypad.active = false),
        frameInputOptions,
      );
    if (
      config.has('X_MENU_SCENE') ||
      config.has('JOYPAD.SHORTCUT.CNT') ||
      config.has('SHORTCUT.CNT')
    ) {
      const pollShortcuts = () => {
        if (this.controller.signal.aborted) return;
        this.pollPageShortcuts();
        requestAnimationFrame(pollShortcuts);
      };
      requestAnimationFrame(pollShortcuts);
    }
    this.installFlickInput();
    const document = root.ownerDocument;
    for (const type of ['focus', 'blur'] as const)
      document.defaultView?.addEventListener(type, refreshFrameInput, frameInputOptions);
    document.addEventListener('visibilitychange', refreshFrameInput, frameInputOptions);
    document.defaultView?.addEventListener(
      'pagehide',
      () => this.persistPlayTime(),
      frameInputOptions,
    );
    this.movies = new BrowserFullscreenMoviePlayer({
      document: root.ownerDocument,
      container: this.display.stage,
      open: async (name) => resolveSiglusMovieSource(files, name),
      unsupported: (name, reason) => {
        this.movieError = new Error('Siglus movie ' + name + ': ' + reason);
      },
    });
    const read = localStorage.getItem(game.saveKey + ':read');
    if (read)
      for (const [scene, flags] of JSON.parse(read) as [string, number[]][])
        this.readFlags.set(scene, new Set(flags));
    const system = localStorage.getItem(game.saveKey + ':system');
    if (system)
      for (const [index, value] of JSON.parse(system) as [number, number][])
        this.system.set(index, value);
    const gallery = localStorage.getItem(game.saveKey + ':gallery');
    if (gallery)
      for (const [index, value] of JSON.parse(gallery) as [number, number][])
        this.galleryFlags.set(index, value);
    const bgmtable = localStorage.getItem(game.saveKey + ':bgmtable');
    if (bgmtable) {
      try {
        for (const name of JSON.parse(bgmtable) as string[])
          if (typeof name === 'string' && this.audio.hasBgmTrack(name))
            this.bgmListened.add(name.toLowerCase());
      } catch {
        // Ignore malformed bgmtable record
      }
    }
    const cgtable = localStorage.getItem(game.saveKey + ':cgtable');
    if (cgtable) {
      try {
        for (const entry of JSON.parse(cgtable) as unknown[]) {
          // Legacy format: bare flag numbers (value 1). Current: [flagNo, value].
          const [flag, value] = Array.isArray(entry) ? entry : [entry, 1];
          if (Number.isInteger(flag) && (flag as number) >= 0)
            this.cgFlags.set(flag as number, Number(value) | 0 || 0);
        }
      } catch {
        // Ignore malformed cgtable record
      }
    }
    if (this.trace) {
      const win = root.ownerDocument.defaultView as
        (Window & {__siglusDebug?: {snapshot: () => unknown}}) | null;
      if (win) {
        win.__siglusDebug = {snapshot: () => this.debugSnapshot()};
      }
    }
  }

  private debugSnapshot(): Record<string, unknown> {
    const now = performance.now();
    return {
      gameId: this.game.gameId,
      vm: this.vm.checkpoint(),
      mwnd: this.display.messageWindow,
      bgm: this.audio.bgmName(),
      stageObjects: [
        [...this.objects[0]!]
          .filter(([id]) => this.objectPersisted(id))
          .map(([id, obj]) => [id, serializeDrawObject(obj, now)]),
        [...this.objects[1]!]
          .filter(([id]) => this.objectPersisted(id))
          .map(([id, obj]) => [id, serializeDrawObject(obj, now)]),
      ],
      stageEffects: [...this.stageEffects].map(([k, v]) => [k, [...v.props]]),
      excallFlags: [...this.excallFlags],
      namaeValues: [...this.namaeValues],
      messageFilterFiles: [...this.messageFilterFiles],
      messageFrameFiles: [...this.messageFrameFiles],
      messageButtonOffsets: [...this.messageButtonOffsets],
      pcmEvents: [...this.pcmEvents].map(([slot, ev]) => [slot, ev.config]),
      objectMasks: this.display.saveObjectMasks(),
      bgmListened: [...this.bgmListened],
      cgFlags: [...this.cgFlags.entries()],
      systemFlags: [...this.system],
      galleryFlags: [...this.galleryFlags],
      saveHistory: this.saveHistory.map(({vm}) => {
        const frame = vm.frames.at(-1);
        return frame && {scene: frame.scene, line: frame.line, pc: frame.pc};
      }),
      unhandledCommands: [...this.unhandledCommands],
      unhandledProperties: [...this.unhandledProperties],
      mouseMoveByKeyDisabled: this.mouseMoveByKeyDisabled,
      messageChrColor: this.systemOption('MESSAGE_CHRCOLOR_ONOFF'),
      chrkoeNotLookName: parseChrkoeNotLookName(this.game.config),
      defaultSelMwndNo: parseDefaultSelMwndNo(this.game.config),
    };
  }

  private normalizePathKey(path: readonly number[]): string {
    return siglusNormalizePathKey(path);
  }

  private recordUnhandled(
    bucket: Map<string, {count: number; scene: string; line: number}>,
    path: readonly number[],
    scene?: string,
    line?: number,
  ): void {
    const key = this.normalizePathKey(path);
    const existing = bucket.get(key);
    if (existing) {
      existing.count++;
      return;
    }
    if (bucket.size >= 256) return;
    const pos = this.vm?.currentPosition();
    bucket.set(key, {
      count: 1,
      scene: scene ?? pos?.scene ?? '',
      line: line ?? pos?.line ?? -1,
    });
  }

  private isBuiltinPropertyRoot(root: number | undefined): boolean {
    return siglusIsBuiltinPropertyRoot(root);
  }

  get windowDisplay(): SiglusDisplay['windowDisplay'] {
    return this.display.windowDisplay;
  }

  setTextMode(mode: 'native' | 'dom'): void {
    this.display.setTextMode(mode);
  }

  async start(): Promise<void> {
    await Promise.all([this.audio.resume(), this.openSaveStore(), this.display.prepare()]);
    this.controller.signal.throwIfAborted();
    this.applyMessageFont();
    this.applyScreenSettings();
    this.display.setMessageFilter(this.filterColor);
    this.startPlayTime();
    const [menu, entry] = (this.game.config.get('MENU_SCENE') ?? '"_titlemenu", 0').split(',');
    const canWarmCast = () => !this.skipping && !this.systemCallActive;
    this.vm = new SiglusVm(
      this.game.pack,
      {
        command: (command) =>
          command.name && !this.usesLegacyIncludes ? undefined : this.command(command),
        property: (path, value) => this.property(path, value),
        trace:
          this.trace || this.auditObserve
            ? (tag) => {
                if (
                  this.auditObserve &&
                  tag.tag === 'command' &&
                  tag.path.length > 0 &&
                  tag.path[0]! >= 0 &&
                  tag.path[0]! < 0x10000
                ) {
                  this.auditObserve.commands.add(this.normalizePathKey(tag.path));
                }
                this.trace?.(tag);
              }
            : undefined,
        resetStageForMenu: () => this.resetStageForMenu(),
        sceneEntered: (scene) => this.display.warmSceneCastAtlases(scene.strings, 0, canWarmCast),
        sceneStringUsed: (scene, index) =>
          this.display.warmSceneCastAtlases(scene.strings, index, canWarmCast),
        yieldDelay: () => (this.systemOption('SLEEP_ONOFF') ? 16 : 0),
        message: (tag) => {
          this.beginMessage();
          if (tag.tag === 'name') {
            const name = this.namaeAliases.get(tag.value.toLowerCase()) ?? tag.value;
            this.display.name(this.expandNamae(name));
          } else {
            if (tag.readFlag !== undefined && tag.readFlag >= 0) {
              this.pageReadFlags.push({scene: tag.scene, flag: tag.readFlag});
              if (!this.skipUnread && !this.readFlags.get(tag.scene)?.has(tag.readFlag))
                this.readSkipEnabled = false;
            }
            return this.printMessage(tag.value);
          }
        },
      },
      this.controller.signal,
      {scene: menu!.split('"')[1] ?? '_titlemenu', entry: Number(entry ?? 0)},
      parseSiglusFlagCounts(this.game.config),
    );
    await this.loadCgTable();
    await this.vm.run(this.startScene);
  }

  private async callSystemScene(key: string): Promise<void> {
    return siglusCallSystemScene(this as unknown as SiglusSceneRunnerState, key);
  }

  private pollPageShortcuts(): void {
    if (this.waitingForPage && this.wait && !this.systemCallActive && !this.historyOpen) {
      if (this.game.config.has('SHORTCUT.CNT')) this.display.sampleKeyInput();
      this.sampleJoypad();
      if (this.systemMenuEnabled && !this.userMessageHidden) {
        // Pillar2 #905 (0x632ce0): the keyboard SHORTCUT bank is scanned
        // before the joypad bank under the shared head gates. Neither
        // bank is gated on joypad mode in the native dispatch (the
        // joypad bank at 0x632e0a follows the keyboard bank in the same
        // function); only the X_MENU_SCENE fallback inside
        // joypadShortcut carries the 0x62f510 gate from 0x633fe2.
        const shortcut = this.keyboardShortcut() ?? this.joypadShortcut();
        if (shortcut) {
          this.pendingSystemShortcut = shortcut;
          this.wait(7);
        }
      }
    }
  }

  private keyboardShortcut(): string | undefined {
    return siglusKeyboardShortcut(this as unknown as SiglusCursorShortcutState);
  }

  private joypadShortcut(): string | undefined {
    return siglusJoypadShortcut(this as unknown as SiglusCursorShortcutState);
  }

  private installFlickInput(): void {
    const {stage} = this.display;
    const {signal} = this.controller;
    let sampler: SiglusFlickSampler | undefined;
    let pointerId: number | undefined;
    let buttonIndex: number | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let position: {x: number; y: number} | undefined;
    const stop = () => {
      clearInterval(timer);
      timer = undefined;
      pointerId = undefined;
      buttonIndex = undefined;
      sampler = undefined;
      position = undefined;
    };
    const sample = () => {
      if (!position) return;
      sampler?.sample(position.x, position.y, performance.now());
    };
    stage.addEventListener(
      'pointerdown',
      (event) => {
        if (!event.isPrimary || (event.button !== 0 && event.button !== 2)) return;
        stop();
        sampler = new SiglusFlickSampler();
        pointerId = event.pointerId;
        buttonIndex = event.button === 0 ? 0 : 1;
        position = {x: event.clientX, y: event.clientY};
        sample();
        timer = setInterval(sample, 10);
      },
      {signal},
    );
    stage.addEventListener(
      'pointermove',
      (event) => {
        if (event.pointerId === pointerId) position = {x: event.clientX, y: event.clientY};
      },
      {signal},
    );
    this.display.onMouseReset = stop;
    stage.addEventListener('pointercancel', stop, {signal});
    stage.addEventListener('pointerleave', stop, {signal});
    stage.addEventListener(
      'pointerup',
      (event) => {
        if (event.pointerId !== pointerId || buttonIndex === undefined) return;
        const measurement = sampler?.release(stage.ownerDocument.defaultView?.devicePixelRatio);
        if (measurement) this.display.recordReleaseGesture(buttonIndex, measurement);
        const scene =
          buttonIndex === 0 && measurement && siglusFlickScene(this.game.config, measurement);
        stop();
        if (
          !scene ||
          this.display.pointerConsumed(event.pointerId) ||
          !this.waitingForPage ||
          !this.wait ||
          !this.systemMenuEnabled ||
          this.systemCallActive ||
          this.userMessageHidden ||
          (event.target as Element).closest('button, input, textarea') ||
          stage.ownerDocument.getSelection()?.isCollapsed === false
        )
          return;
        this.display.consumePointer(event.pointerId);
        this.pendingSystemShortcut = scene;
        this.wait(7);
      },
      {signal},
    );
    signal.addEventListener('abort', stop, {once: true});
  }

  private async runSystemScene(
    scene: string,
    entry: number | string,
    parameters: Argument[] = [],
  ): Promise<void> {
    return siglusRunSystemScene(this as unknown as SiglusSceneRunnerState, scene, entry, parameters);
  }

  private systemOption(option: SystemOption): boolean {
    // 1.1.141.3 0x699d00 & 0x6198b0: Gameexe.dat uses dot-form CONFIG.<NAME>.ONOFF;
    // the loader stores setne(%d) (e.g. KOE_DONT_STOP at 0x69b54b), so any
    // nonzero %d value ('2', '01') is on, not only the exact string '1'.
    const configKey = 'CONFIG.' + option.replace(/_ONOFF$/, '.ONOFF');
    return (
      this.options.get(option) ??
      configIntPrefix(
        this.game.config.get(configKey) ?? this.game.config.get('CONFIG.' + option),
        0,
      ) !== 0
    );
  }

  private setSystemOption(option: SystemOption, value?: boolean): void {
    if (value === undefined) this.options.delete(option);
    else this.options.set(option, value);
    this.persistOptions();
  }

  private startPlayTime(): number {
    return siglusStartPlayTime(this as unknown as SiglusSaveRestoreState);
  }

  private totalPlayTime(): bigint {
    return siglusTotalPlayTime(this as unknown as SiglusSaveRestoreState);
  }

  private persistPlayTime(): void {
    siglusPersistPlayTime(this as unknown as SiglusSaveRestoreState);
  }

  private persistOptions(): void {
    siglusPersistOptions(this as unknown as SiglusSaveRestoreState);
  }

  private setPlaybackOption<K extends keyof PlaybackSettings>(
    key: K,
    value: PlaybackSettings[K],
  ): void {
    if (this.playback[key] === value) return;
    this.playback[key] = value;
    this.persistOptions();
  }

  private applyVoiceDuck(): void {
    this.audio.setVoiceDuck(this.playback.voiceDuckEnabled ? this.playback.voiceDuckLevel : 255);
  }

  private applyMessageFont(): void {
    const {name, bold, shadow} = this.storyFont();
    this.display.setMessageFont(name, bold, shadow);
  }

  private resolveFont(overrides?: ScriptFontOverride): SiglusFontSettings {
    return siglusResolveFont(this as unknown as SiglusObjectCommandsState, overrides);
  }

  private storyFont(): SiglusFontSettings {
    return siglusStoryFont(this as unknown as SiglusObjectCommandsState);
  }

  private applyScreenSettings(): void {
    this.windowDisplay.setPresentation(this.screenSettings);
    if (this.windowDisplay.isExpanded !== this.screenSettings.fullscreen)
      this.windowDisplay.setFullscreen(this.screenSettings.fullscreen);
  }

  private counter<K>(
    counters: Map<K, RealCounter>,
    id: K,
    member: number,
    args: SiglusCommand['args'],
  ): Value | undefined {
    return executeSiglusCounterCommand(counters, id, member, args);
  }

  private counterCount(): number {
    // Native 1.1.141.3 0x696431 (preset 16) & 0x69d627..0x69d659 (#COUNTER . CNT = %d,
    // validator 0x6a2d80 [0, 256]; invalid/OOB retains preset 16).
    const raw = this.game?.config?.get('COUNTER.CNT');
    const parsed = configIntPrefix(raw, 16);
    return parsed >= 0 && parsed <= 256 ? parsed : 16;
  }

  private editboxCount(): number {
    return siglusEditboxCount(this as unknown as SiglusSystemCommandsState);
  }

  private defaultFlagCount(key: 'FLAG.CNT' | 'GLOBAL_FLAG.CNT' = 'FLAG.CNT'): number {
    // Native 1.1.141.3 0x6963e0/0x6963f0 (preset 1000) & 0x69d47c..0x69d498 ([0, 10000]).
    const raw = this.game?.config?.get(key);
    const parsed = configIntPrefix(raw, 1000);
    return parsed >= 0 && parsed <= 10000 ? parsed : 1000;
  }

  private excallFlagCount(): number {
    return this.excallFlagSize ?? this.defaultFlagCount('FLAG.CNT');
  }

  private counterValue(counter: RealCounter | undefined, elapsed: number): number {
    return evalSiglusCounterValue(counter, elapsed);
  }

  private async releaseSystemObjects(): Promise<void> {
    // Native free leaf 0x5cb710 first ends every EXCALL frame_action with
    // its end callback (helper 0x5cb590: global, channels, then stage
    // objects children-first) before clearing any container. Always finish
    // clearing EXCALL containers even if an end callback aborts or unwinds.
    try {
      for (const [key, action] of [...this.frameActions]) {
        if (action.path[0] === 65) await this.runFrameActionEnd(key, action);
      }
    } finally {
      for (const [key, action] of [...this.frameActions]) {
        if (action.path[0] === 65) {
          this.frameActions.delete(key);
          this.frameActionCounters.delete(key);
        }
      }
      this.excallAllocated = false;
      this.systemObjects = undefined;
      this.systemBackObjects = undefined;
      this.systemFrontObjects = undefined;
      this.systemFrontObjectsDirty = false;
      this.systemObjectsDirty = false;
      this.systemObjectMoves = undefined;
      this.excallFlags.clear();
      this.excallFlagSize = undefined;
      this.systemCounters.clear();
      this.systemFont = undefined;
      this.excallJoypadModeOverride = -1;
      releaseExcallButtonGroups(this as unknown as SiglusButtonGroupState);
      this.worldsByPage?.delete(651);
      this.worldsByPage?.delete(652);
      for (const key of [...(this.stageEffects?.keys() ?? [])]) {
        if (key.startsWith('65.')) this.stageEffects.delete(key);
      }
      this.display.clearSystemObjects();
      this.display.syncObjectButtonGroups(this.activeGroups);
      this.releaseUnusedObjectMovies();
    }
  }

  private objectAddress(path: readonly number[]): SiglusObjectAddress | undefined {
    return siglusObjectAddress(this as unknown as SiglusObjectPropertiesState, path);
  }

  private markObjectsDirty(path: readonly number[], moved?: DrawObject): void {
    siglusMarkObjectsDirty(this as unknown as SiglusObjectPropertiesState, path, moved);
  }

  private invalidateMainObjects(): void {
    siglusInvalidateMainObjects(this as unknown as SiglusObjectPropertiesState);
  }

  private get modalFrontObjects(): Map<number, DrawObject> | undefined {
    return siglusModalFrontObjects(this as unknown as SiglusObjectPropertiesState);
  }

  private messageButtonList(path: readonly number[]): number[] | undefined {
    return siglusMessageButtonList(this as unknown as SiglusObjectPropertiesState, path);
  }

  private updateMessageButton(
    path: readonly number[],
    list: readonly number[],
    timing?: KeyframeAnimationOptions,
  ): void {
    siglusUpdateMessageButton(this as unknown as SiglusObjectPropertiesState, path, list, timing);
  }

  private object(path: readonly number[]): DrawObject | undefined {
    return siglusObject(this as unknown as SiglusObjectPropertiesState, path);
  }

  private property(path: number[], value?: Value): Value | undefined {
    return siglusProperty(this as unknown as SiglusObjectPropertiesState, path, value);
  }

  private setGalleryFlag(bit: number, value: number): boolean {
    return siglusSetGalleryFlag(this as unknown as SiglusObjectPropertiesState, bit, value);
  }

  private persistGalleryFlags(): void {
    siglusPersistGalleryFlags(this as unknown as SiglusSaveRestoreState);
  }

  private readFlagsDirty = false;
  private readFlagsTimer?: ReturnType<typeof setTimeout>;

  private scheduleReadFlagsFlush(): void {
    siglusScheduleReadFlagsFlush(this as unknown as SiglusSaveRestoreState);
  }

  private flushReadFlags(): void {
    siglusFlushReadFlags(this as unknown as SiglusSaveRestoreState);
  }

  private delay(time?: number, skippable = false, skipImmediately = true): Promise<number> {
    const signal = this.controller.signal;
    signal.throwIfAborted();
    if (skipImmediately && skippable && this.skipping) return Promise.resolve(1);
    return new Promise((resolve, reject) => {
      let cancelTimer: (() => void) | undefined;
      const finish = (value: number): void => {
        cancelTimer?.();
        signal.removeEventListener('abort', cancel);
        if (this.wait === finish) this.wait = undefined;
        resolve(value);
      };
      const cancel = (): void => {
        cancelTimer?.();
        if (this.wait === finish) this.wait = undefined;
        reject(signal.reason);
      };
      signal.addEventListener('abort', cancel, {once: true});
      if (skippable) this.wait = finish;
      if (time !== undefined) cancelTimer = scheduleFrameDeadline(time, () => finish(0));
    });
  }

  private async pageInput(continuesMessage = false): Promise<void> {
    return siglusPageInput(this as unknown as SiglusSceneRunnerState, continuesMessage);
  }

  private clearMessageWaitState(window: number): void {
    clearSiglusMessageWaitState(this as unknown as SiglusMwndFlowState, window);
  }

  private shouldStopVoiceOnClear(): boolean {
    return shouldStopSiglusVoiceOnClear(this as unknown as SiglusMwndFlowState);
  }

  private messageAnimation(
    kind: 'open' | 'close',
    index = this.display.messageWindow,
  ): MwndAnimation {
    return siglusMessageAnimation(this as unknown as SiglusMwndFlowState, kind, index);
  }

  private beginMessage(): void {
    if (this.pendingText) return;
    this.requestedFrameAction = undefined;
    this.pageReadFlags = [];
    // 1.1.141.3 0x6a1f20: MWND.nnn.NOVEL_MODE=1 preserves prior page text until explicit clear.
    if (!parseMwndLayout(this.game.config, this.display.messageWindow).novelMode) {
      this.display.clearText();
    }
    this.display.prepareOpenAnimation(
      siglusMessageAnimation(this as unknown as SiglusMwndFlowState, 'open'),
    );
    this.pendingText = true;
    this.pageCharacters = 0;
    this.revealWholePage = false;
  }

  private queueMessageAction(action: () => void): void {
    const previous = this.asyncReveal;
    if (!previous) {
      action();
      return;
    }
    this.trackAsyncReveal(
      previous.then(() => {
        action();
      }),
    );
  }

  private trackAsyncReveal(task: Promise<void>): void {
    const pending = task.finally(() => {
      if (this.asyncReveal === pending) this.asyncReveal = undefined;
    });
    this.asyncReveal = pending;
  }

  private print(value: string): void | Promise<void> {
    // Emoji tokens (0x65b390) reveal as single glyph steps, not per code point.
    const characters = splitSiglusEmojiTokens(value).map((segment) => segment.text);
    this.pageCharacters += characters.length;
    const speed = siglusMessageRevealSpeed(this as unknown as SiglusMwndFlowState);
    if (
      siglusMessageRevealInstant(
        this.scriptMessageNowait,
        speed,
        characters.length,
        this.skipping,
        this.revealWholePage,
      )
    ) {
      this.queueMessageAction(() => this.display.append(value));
      return;
    }
    if (this.msgAsyncMode) {
      // 1.1.141.3 0x65a79e: async_msg_mode (+0x375) reveals text without blocking the VM.
      const previous = this.asyncReveal;
      this.trackAsyncReveal(
        (previous ?? Promise.resolve()).then(() => this.revealRun(value, characters, speed, true)),
      );
      return;
    }
    return this.revealRun(value, characters, speed, false);
  }

  private async printMessage(value: string): Promise<void> {
    if (this.objectsDirty) await this.renderObjects();
    const faces = this.messageFaces.get(this.display.messageWindow);
    if (faces?.size) await this.display.showMessageFaces(orderedObjects(faces));
    const printing = this.print(this.expandNamae(value));
    if (printing) await this.finishRevealWithPreload(printing, 'sync');
  }

  private async finishRevealWithPreload(
    printing: Promise<void>,
    reveal: 'async' | 'sync',
  ): Promise<void> {
    const preload = this.keyWaitDisabled ? undefined : this.queueLinePreload(reveal);
    try {
      await printing;
    } finally {
      preload?.abort();
    }
  }

  private async revealRun(
    value: string,
    characters: string[],
    speed: number,
    asyncMode: boolean,
  ): Promise<void> {
    const first = characters.length > 0 && !this.display.hasPendingRuby ? characters[0]! : '';
    const run = this.display.appendRun(first);
    const started = performance.now();
    let visible = first && !run.ruby ? 1 : 0;
    const trackMessageFrame = !asyncMode && this.messageButtonsEnabled;
    this.printing = true;
    try {
      this.showMessageControls(false, false);
      if (trackMessageFrame) this.queueMessageFrameInput();
      while (visible < characters.length) {
        if (trackMessageFrame && (this.pendingFrameWatchers.size || this.messagePointerChanged))
          await this.refreshMessageFrame();
        if (this.skipping || this.revealWholePage) {
          this.revealWholePage = true;
          run.reveal(value);
          return;
        }
        const next = run.ruby ? characters.length : visible + 1;
        const remaining = siglusRevealRemainingMs(
          run.ruby ? 1 : visible,
          speed,
          performance.now() - started,
        );
        if (asyncMode) {
          const skipped = await new Promise<boolean>((resolve, reject) => {
            const signal = this.controller.signal;
            if (signal.aborted) {
              reject(signal.reason);
              return;
            }
            let cancelTimer: (() => void) | undefined;
            const done = (instant: boolean): void => {
              cancelTimer?.();
              signal.removeEventListener('abort', onAbort);
              if (this.finishAsyncReveal === wake) this.finishAsyncReveal = undefined;
              resolve(instant);
            };
            const wake = (): void => done(true);
            const onAbort = (): void => {
              cancelTimer?.();
              if (this.finishAsyncReveal === wake) this.finishAsyncReveal = undefined;
              reject(signal.reason);
            };
            signal.addEventListener('abort', onAbort, {once: true});
            this.finishAsyncReveal = wake;
            cancelTimer = scheduleFrameDeadline(remaining, () => done(false));
          });
          if (skipped) {
            this.revealWholePage = true;
            run.reveal(value);
            return;
          }
        } else if (await this.delay(remaining, true)) {
          this.revealWholePage = true;
          run.reveal(value);
          return;
        }
        visible = Math.min(
          characters.length,
          Math.max(
            next,
            siglusRevealVisibleCount(performance.now() - started, speed, characters.length),
          ),
        );
        run.reveal(visible === characters.length ? value : characters.slice(0, visible).join(''));
      }
    } finally {
      this.printing = false;
    }
  }

  private revealMessage(): void {
    this.setUserMessageHidden(false);
    if (this.waitingForPage) this.wait?.(4);
  }

  private tracePage(): void {
    if (!this.trace) return;
    this.root.dispatchEvent(new CustomEvent('siglus-page', {detail: {skipping: this.skipping}}));
  }

  private syscomMenuFlags(menu: SyscomMenu): SyscomMenuFlags {
    return readSyscomMenuFlags((this.syscomMenus ??= {}), this.game?.config, menu);
  }

  private msgBackAvailable(): boolean {
    return isSyscomMsgBackAvailable(
      this.syscomMenuFlags('MSG_BACK'),
      this.scriptMsgBackDisabled,
      this.backlog.length,
    );
  }

  private saveAvailable(): boolean {
    return isSyscomSaveAvailable(this.syscomMenuFlags('SAVE'), Boolean(this.savePoint));
  }

  private loadAvailable(): boolean {
    return isSyscomLoadAvailable(this.syscomMenuFlags('LOAD'));
  }

  private hideMwndAvailable(): boolean {
    return isSyscomHideMwndAvailable(
      this.syscomMenuFlags('HIDE_MWND'),
      this.scriptHideMwndDisabled,
    );
  }

  private returnSelAvailable(): boolean {
    return isSyscomReturnSelAvailable(
      this.syscomMenuFlags('RETURN_SEL'),
      this.selectionSaves.length,
    );
  }

  private readSkipAvailable(): boolean {
    return isSyscomReadSkipAvailable(
      this.syscomMenuFlags('READ_SKIP'),
      this.pageAlreadyRead,
      Boolean(this.skipUnreadOverride),
      this.systemOption('SKIP_UNREAD_MESSAGE_ONOFF'),
    );
  }

  private setUserMessageHidden(hidden: boolean): void {
    if (hidden && !this.syscomMenuFlags('HIDE_MWND')[1]) return;
    if (hidden) this.readSkipEnabled = this.autoEnabled = false;
    this.userMessageHidden = hidden;
    this.display.setMessageDisplayed(!hidden && !this.messageHidden);
    if (hidden && this.waitingForPage) this.wait?.(4);
  }

  private frameActionState(
    action: SiglusFrameAction,
    readSkipping: boolean,
  ): 'hidden' | 'disabled' | 'enabled' {
    return siglusFrameActionState(this as unknown as SiglusFrameActionState, action, readSkipping);
  }

  private globalExtraSwitch(slot: number): boolean {
    // Native loader stores GLOBAL_EXTRA_SWITCH.%d.ONOFF setne(%d) (0x69b3c5).
    return (
      this.globalExtraSwitches.get(slot) ??
      configIntPrefix(
        this.game.config.get(`CONFIG.GLOBAL_EXTRA_SWITCH.${String(slot).padStart(3, '0')}.ONOFF`),
        0,
      ) !== 0
    );
  }

  private queueMessageFrameInput(): void {
    siglusQueueMessageFrameInput(this as unknown as SiglusSceneRunnerState);
  }

  private async refreshMessageFrame(): Promise<void> {
    return siglusRefreshMessageFrame(this as unknown as SiglusSceneRunnerState);
  }

  private async runOriginalCommand(command: string, parameters: Argument[] = []): Promise<void> {
    const index = this.game.pack.commandNames.indexOf(command);
    const scene = this.game.pack.sceneNames[this.game.pack.commandScenes[index * 2]!];
    if (scene) await this.vm.callScene(scene, command, parameters);
  }

  private showMessageControls(pageWait: boolean, readSkipping: boolean): void {
    if (!siglusPageControlsShown(this as unknown as SiglusMwndFlowState, readSkipping)) {
      this.display.pageControls();
      return;
    }
    this.display.pageControls(
      (action) => {
        if (this.requestedFrameAction) return;
        if (this.waitingForPage) {
          this.requestedFrameAction = action;
          this.wait?.(1);
        } else if (this.printing && !this.keyWaitDisabled) {
          // Dispatch through the page wait so saves use the completed page checkpoint.
          this.requestedFrameAction = action;
          this.revealWholePage = true;
          if (this.finishAsyncReveal) this.finishAsyncReveal();
          else this.wait?.(1);
        }
      },
      (action) => this.frameActionState(action, readSkipping),
      pageWait,
    );
  }

  private queueLinePreload(reveal?: 'async' | 'sync'): AbortController | undefined {
    if (this.systemCallActive || this.skipping || !this.vm) return;
    const upcoming = this.vm.peekNextLineAssets?.(8, 384, reveal === 'sync') ?? [];
    // During a reveal, stage only compressed cast data. The page wait still
    // handles audio, movies and the other normal next-line assets.
    const assets = reveal ? upcoming.filter((asset) => asset.kind === 'cast') : upcoming;
    const preload = new AbortController();
    const {signal} = preload;
    if (assets.length) {
      this.linePreload = Promise.resolve(this.linePreload)
        .then(() => {
          if (!signal.aborted) return this.preloadNextLine(signal, assets);
        })
        .catch(() => {});
    }
    return preload;
  }

  private async preloadNextLine(
    signal: AbortSignal,
    assets: readonly SiglusLineAsset[] = this.vm.peekNextLineAssets?.() ?? [],
  ): Promise<void> {
    return siglusPreloadNextLine(this as unknown as SiglusSceneRunnerState, signal, assets);
  }

  private sharedCastPreloadStarted = false;

  private preloadSharedCastAtPage(): void {
    siglusPreloadSharedCastAtPage(this as unknown as SiglusSceneRunnerState);
  }

  private async waitAtPage(): Promise<void> {
    return siglusWaitAtPage(this as unknown as SiglusSceneRunnerState);
  }

  private attachHistoryToSave(base: PlayerSave): PlayerSave {
    return siglusAttachHistoryToSave(
      this as unknown as SiglusSaveSlotState<PlayerSave, HistoryPoint>,
      base,
    );
  }

  private captureSave(waitsForInput = true, includeHistory = true, commandResult = 0): PlayerSave {
    return siglusCaptureSave(
      this as unknown as SiglusSaveRestoreState,
      waitsForInput,
      includeHistory,
      commandResult,
    );
  }

  private async deserializeDrawObject(
    saved: SerializedDrawObject,
    anchored = false,
  ): Promise<DrawObject> {
    return siglusDeserializeDrawObject(
      this as unknown as SiglusSaveSlotState<PlayerSave, HistoryPoint>,
      saved,
      anchored,
    );
  }

  private saveCount(key: string, preset: number, max: number, min = 0): number {
    return siglusSaveCount(
      this as unknown as SiglusSaveSlotState<PlayerSave, HistoryPoint>,
      key,
      preset,
      max,
      min,
    );
  }

  private objectPersisted(id: number): boolean {
    return siglusObjectPersisted(
      this as unknown as SiglusSaveSlotState<PlayerSave, HistoryPoint>,
      id,
    );
  }

  private saveSlotAddress(number: number): [Map<number, PlayerSave>, number] {
    return siglusSaveSlotAddress(
      this as unknown as SiglusSaveSlotState<PlayerSave, HistoryPoint>,
      number,
    );
  }

  private rememberSelection(save: PlayerSave): void {
    // 1.1.141.3 evicts the oldest selection checkpoint at the configured limit (0x65caf5).
    const count = this.saveCount('SEL_SAVE.CNT', 1, 100, 1);
    if (count <= 0) return;
    this.selectionSaves.push(save);
    this.selectionSaves.splice(0, Math.max(0, this.selectionSaves.length - count));
  }

  private recordSaveHistory(save: HistoryPoint): void {
    // 0x666309–0x6663ec records debug checkpoints at least three seconds apart.
    const capacity = this.saveCount('SAVE_HISTORY.CNT', 100, 10000);
    const now = performance.now();
    if (capacity < 1 || now - this.lastSaveHistoryTime < 3000) return;
    this.lastSaveHistoryTime = now;
    this.saveHistory.push(save);
    if (this.saveHistory.length > capacity) this.saveHistory.shift();
  }

  private saveSlot(number: number): PlayerSave | undefined {
    return siglusSaveSlot(this as unknown as SiglusSaveSlotState<PlayerSave, HistoryPoint>, number);
  }

  private async openSaveStore(): Promise<void> {
    return siglusOpenSaveStore(this as unknown as SiglusSaveRestoreState);
  }

  private writeSlot(slots: Map<number, PlayerSave>, slot: number, save: PlayerSave): Promise<void> {
    return siglusWriteSlot(this as unknown as SiglusSaveRestoreState, slots, slot, save);
  }

  private captureFileKey(name: string): string | undefined {
    return siglusCaptureFileKey(name);
  }

  private async storeCapture(
    name: string,
    x: number,
    y: number,
    options?: SiglusCaptureOptions,
  ): Promise<Uint8Array | undefined> {
    const key = this.captureFileKey(name);
    const store = this.saveStore;
    if (!key || !store) return;
    if (this.objectsDirty) await this.renderObjects();
    const png = options
      ? await this.display.capturePng(x, y, options)
      : await this.display.capturePng(x, y);
    if (!png || this.controller.signal.aborted) return;
    await store.update((records) => {
      records.set(key, png);
    });
    return png;
  }

  private async localCaptureGraphic(name: string) {
    return siglusLocalCaptureGraphic(
      this as unknown as SiglusSaveSlotState<PlayerSave, HistoryPoint>,
      name,
    );
  }

  private async captureFileCommand(
    member: number,
    args: Argument[],
    named: readonly number[],
  ): Promise<number> {
    const options = new Map(
      named.map((id, index) => [id, args[args.length - named.length + index]]),
    );
    const format = String(args[1] ?? '').toLowerCase();
    if (format !== 'bmp' && format !== 'png') return 0;
    const bmp = format === 'bmp';
    const withDialog = Boolean(options.get(0));
    const caption = String(options.get(1) ?? '');
    const reference = options.get(2);
    const start = Number(options.get(3) ?? 0) | 0;
    const offset = Math.max(0, start);
    const requested = Number(options.get(4) ?? 0) | 0;
    // Native 1.1.141.3 0x56d510->0x66ce20 / 0x56d6a0->0x66d950 (0x66de1c..0x66de7f):
    // requested <= 0 skips; otherwise clamp [max(0,start), min(start+requested, listSize)).
    let limit = Infinity;
    if (Array.isArray(reference) && reference.length > 0) {
      const refPath =
        typeof this.stagePath === 'function' ? this.stagePath([...reference]) : reference;
      if (refPath.length === 2 && refPath[0] === 65 && refPath[1] === 7) {
        limit = typeof this.excallFlagCount === 'function' ? this.excallFlagCount() : 1000;
      } else {
        const vmSize = (
          this.vm as {intListSize?: (p: readonly number[]) => number | undefined}
        )?.intListSize?.(refPath);
        if (vmSize !== undefined) {
          limit = vmSize;
        } else if (refPath.length === 1 && refPath[0]! >= 25 && refPath[0]! <= 30) {
          limit =
            typeof this.defaultFlagCount === 'function' ? this.defaultFlagCount('FLAG.CNT') : 1000;
        } else if (refPath.length === 1 && (refPath[0] === 31 || refPath[0] === 32)) {
          limit =
            typeof this.defaultFlagCount === 'function'
              ? this.defaultFlagCount('GLOBAL_FLAG.CNT')
              : 1000;
        } else if (refPath.length === 2 && refPath[0] === 83 && refPath[1] === 0) {
          const parsed = configIntPrefix(this.game?.config?.get('CALL_FLAG.CNT'), 50);
          limit = parsed >= 0 && parsed <= 256 ? parsed : 50;
        }
      }
    }
    const count = requested <= 0 ? 0 : Math.max(0, Math.min(start + requested, limit) - offset);
    const name = String(args[0] || 'siglus-capture');
    const filename = name.toLowerCase().endsWith('.' + format) ? name : name + '.' + format;
    const key = this.captureFileKey(filename);
    if (member === 315) {
      // 1.1.102.1 0x636440 reads the integer trailer from a BMP into the referenced list.
      if (!bmp || !Array.isArray(reference) || !count) return 0;
      let source: ByteSource | undefined;
      if (withDialog) {
        const file = await this.configuration.pickCaptureBmp(caption);
        this.display.stage.focus({preventScroll: true});
        if (file) source = new BlobSource(file, 0);
      } else if (key) {
        const stored = (await this.saveStore?.snapshot())?.get(key);
        source = stored
          ? new BlobSource(new Blob([new Uint8Array(stored)]), 0)
          : this.game.files.get(filename.replaceAll('\\', '/').toLowerCase());
      }
      if (!source) return 0;
      const flags = await readCaptureBmpFlags(source, count, this.controller.signal);
      if (!flags.length) return 0;
      this.vm.writeIntList(reference as readonly number[], offset, flags);
      return 1;
    }
    const png = this.captureBuffer;
    if (!png || (!bmp && count)) return 0;
    const flags =
      bmp && Array.isArray(reference) && count
        ? this.vm.readIntList(reference as readonly number[], offset, count)
        : [];
    const bytes = bmp ? await this.display.captureBmp(png, flags) : png;
    if (withDialog) {
      const basename = filename.split(/[\\/]/).at(-1) || 'siglus-capture.' + format;
      const file = new File([new Uint8Array(bytes)], basename, {type: 'image/' + format});
      const exported = await this.configuration.shareCapture(png, undefined, file, caption);
      this.display.stage.focus({preventScroll: true});
      return Number(exported);
    }
    if (!key || !this.saveStore) return 0;
    await this.saveStore.update((records) => {
      records.set(key, bytes);
    });
    return 1;
  }

  private async updateSlots(changes: SiglusSlotChange<PlayerSave>[]): Promise<void> {
    return siglusUpdateSlots(this as unknown as SiglusSaveRestoreState, changes);
  }

  private newestSlot(
    slots: Map<number, PlayerSave>,
    start = 0,
    count = Infinity,
    base = 0,
  ): number {
    return siglusNewestSlot(
      this as unknown as SiglusSaveSlotState<PlayerSave, HistoryPoint>,
      slots,
      start,
      count,
      base,
    );
  }

  private saveTitle = '';

  private loadSave(save: PlayerSave): never {
    return siglusLoadSave(this as unknown as SiglusSaveRestoreState, save);
  }

  private async restoreSave(save: PlayerSave): Promise<void> {
    return siglusRestoreSave(this as unknown as SiglusSaveRestoreState, save);
  }

  private stickyHitNo(group: number): number {
    return stickySiglusGroupHitNo(
      this as unknown as SiglusButtonGroupState,
      group,
      this.display.buttonState(group, false),
    );
  }

  private stickyPushedNo(group: number): number {
    return stickySiglusGroupPushedNo(
      this as unknown as SiglusButtonGroupState,
      group,
      this.display.buttonState(group, true),
    );
  }

  private choose(target: NonNullable<DrawObject['button']>, cancelled = false): void {
    const {id, group, seNo, buttonCall} = target;
    const liveHit = cancelled ? this.display.buttonState(group, false) : -1;
    if (
      !decideSiglusButtonGroup(
        this as unknown as SiglusButtonGroupState,
        group,
        id,
        cancelled,
        liveHit,
      )
    )
      return;
    this.skip = false;
    if (seNo !== undefined && seNo >= 0) void this.playButtonSound(seNo, 'decide');
    this.display.syncObjectButtonGroups(this.activeGroups);
    if (buttonCall) this.pendingButtonCalls.push(buttonCall);
    this.decisionReady?.();
    if (this.waitingForPage && this.frameActions.size) this.wait?.(6);
  }

  private groupCommand(
    group: number,
    command: number,
    args: readonly Argument[] = [],
    propKeyPrefix?: string,
  ): Value | undefined {
    const {value, syncActive} = executeSiglusButtonGroupCommand(
      this as unknown as SiglusButtonGroupState,
      group,
      command,
      args,
      propKeyPrefix,
      (g, pressed) => this.display.buttonState(g, pressed),
    );
    if (syncActive) this.display.syncObjectButtonGroups(this.activeGroups);
    return value;
  }

  private async selectGroup(
    group: number,
    cancel: boolean,
    args: readonly Argument[] = [],
    propKeyPrefix?: string,
  ): Promise<number> {
    this.groupCommand(group, cancel ? 10 : 2, args, propKeyPrefix);
    try {
      await this.renderObjects();
      for (;;) {
        const result = this.groupCommand(group, 3);
        if (typeof result === 'number' && result !== -2) return result;
        await this.nextInput();
      }
    } finally {
      this.groupCommand(group, 5);
    }
  }

  private resetButtonGroups(excall: boolean): void {
    if (
      resetSiglusButtonGroups(this as unknown as SiglusButtonGroupState, excall, (g, pressed) =>
        this.display.buttonState(g, pressed),
      )
    ) {
      this.display.syncObjectButtonGroups(this.activeGroups);
    }
  }

  private async flushButtonCalls(): Promise<void> {
    if (this.flushingButtonCalls || !this.pendingButtonCalls.length) return;
    this.flushingButtonCalls = true;
    try {
      while (this.pendingButtonCalls.length) {
        const call = this.pendingButtonCalls.shift()!;
        await this.vm.callScene(call.scene, call.command, []);
      }
    } finally {
      this.flushingButtonCalls = false;
    }
  }

  private async nextInput(forceYield = false): Promise<number> {
    if (this.pendingButtonCalls.length) await this.flushButtonCalls();
    if (!forceYield && !this.systemCallActive && !this.activeGroups.size) return 0;
    // The script polls group state, then calls input.next to yield between samples.
    // Wake on a decision or on the next frame so polling scripts can keep animating.
    const signal = this.controller.signal;
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const finish = (): void => {
        cancelTimer();
        signal.removeEventListener('abort', abort);
        this.decisionReady = undefined;
        resolve();
      };
      const abort = (): void => {
        cancelTimer();
        this.decisionReady = undefined;
        reject(signal.reason);
      };
      const cancelTimer = scheduleFrameDeadline(16, finish);
      this.decisionReady = finish;
      signal.addEventListener('abort', abort, {once: true});
    });
    if (this.pendingButtonCalls.length) await this.flushButtonCalls();
    return 0;
  }

  private wipeDuration(ms: number): number {
    return siglusWipeDuration(this as unknown as SiglusWipePipelineState, ms);
  }

  private proceduralWipeMasks?: Map<string, NonNullable<ReturnType<typeof siglusProceduralWipe>>>;

  private proceduralWipe(
    type: number,
    options: readonly number[],
  ): ReturnType<typeof siglusProceduralWipe> {
    return siglusProceduralWipe(this as unknown as SiglusWipePipelineState, type, options);
  }

  private canSkipWipe(): boolean {
    return siglusCanSkipWipe(this as unknown as SiglusWipePipelineState);
  }

  private async runWipeCommand(
    duration: number,
    spec: WipeSpec | undefined,
    waitFlag: boolean,
    speedMode = 0,
    range?: WipeRange,
    keyWaitMode = -1,
    startTime = 0,
  ): Promise<void> {
    return runSiglusWipeCommand(
      this as unknown as SiglusWipePipelineState,
      duration,
      spec,
      waitFlag,
      speedMode,
      range,
      keyWaitMode,
      startTime,
    );
  }

  private isBackStagePath(path: readonly number[]): boolean {
    return siglusIsBackStagePath(path);
  }

  private pruneExpiredObjectEvents(object: DrawObject, now: number): void {
    pruneExpiredSiglusObjectEvents(this as unknown as SiglusEventAnchorSets, object, now);
  }

  private reanchorObjectEvents(object: DrawObject, now: number): void {
    reanchorSiglusObjectEvents(this as unknown as SiglusEventAnchorSets, object, now);
  }

  private async wipe(
    ms: number,
    fan?: WipeSpec,
    speedMode = 0,
    range?: WipeRange,
    startTime = 0,
  ): Promise<void> {
    return siglusWipe(
      this as unknown as SiglusWipePipelineState,
      ms,
      fan,
      speedMode,
      range,
      startTime,
    );
  }

  private pruneDeadButtonGroups(visibleOnly = false): void {
    pruneDeadSiglusButtonGroups(
      this as unknown as SiglusButtonGroupState,
      this.objects[0],
      visibleOnly,
    );
  }

  private clearStageObjectPages(): void {
    this.objects[0]!.clear();
    this.objects[1]!.clear();
    this.backButtonGroups.clear();
    this.objectsDirty = false;
    this.objectMoves = undefined;
    this.pruneDeadButtonGroups();
  }

  private beginDayObjects(): void {
    this.dayStage = true;
    this.clearStageObjectPages();
  }

  private clearDayObjects(): void {
    if (!this.dayStage) return;
    this.clearStageObjectPages();
    this.dayStage = false;
  }

  private resetStageForMenu(): void {
    siglusResetStageForMenu(this as unknown as SiglusSceneRunnerState);
  }

  private async renderObjects(): Promise<void> {
    return siglusRenderObjects(this as unknown as SiglusSceneRunnerState);
  }

  private releaseUnusedObjectMovies(): void {
    siglusReleaseUnusedObjectMovies(this as unknown as SiglusSceneRunnerState);
  }

  private async renderMessageObjects(): Promise<void> {
    return siglusRenderMessageObjects(this as unknown as SiglusSceneRunnerState);
  }

  private copyObjects(objects: Map<number, DrawObject>): Map<number, DrawObject> {
    return copySiglusDrawObjects(this as unknown as SiglusEventAnchorSets, objects);
  }

  private copyObject(object: DrawObject): DrawObject {
    return copySiglusDrawObject(this as unknown as SiglusEventAnchorSets, object);
  }

  private backgroundName(name: string): string {
    const key = name.toLowerCase();
    return /^(?:b_)?bg\d\d$/.test(key) ? key + 'a' : key;
  }

  private clearMainButtonGroups(): void {
    const groups = new Set([
      ...this.activeGroups,
      ...this.decisions.keys(),
      ...this.lastGroupResults.keys(),
    ]);
    for (const group of groups) {
      if (group < 100_000) {
        this.activeGroups.delete(group);
        this.cancelGroups.delete(group);
        this.groupCancelSe.delete(group);
        this.decisions.delete(group);
        this.lastGroupResults.delete(group);
        this.lastGroupActions.delete(group);
        this.groupHitNos?.delete(group);
        this.groupPushedNos?.delete(group);
      }
    }
    this.display.syncObjectButtonGroups(this.activeGroups);
  }

  private async fade(name: string, transition: number): Promise<void> {
    return siglusFade(this as unknown as SiglusSceneRunnerState, name, transition);
  }

  private async background(
    name: string,
    fade: number,
    pan?: SiglusBackground['pan'],
    clearCast = false,
  ): Promise<void> {
    return siglusBackground(this as unknown as SiglusSceneRunnerState, name, fade, pan, clearCast);
  }

  private async restoreCastCostumes(save: PlayerSave): Promise<void> {
    return siglusRestoreCastCostumes(this as unknown as SiglusSceneRunnerState, save);
  }

  private async cast(
    names: string[],
    fade: number,
    costumes?: readonly (string | null)[],
    publish = false,
  ): Promise<void> {
    return siglusCast(this as unknown as SiglusSceneRunnerState, names, fade, costumes, publish);
  }

  private async castPlacements(
    names: readonly string[],
  ): Promise<SiglusCastPlacement[] | undefined> {
    return siglusCastPlacements(this as unknown as SiglusSceneRunnerState, names);
  }

  private async spriteCostume(name: string, slot: number, portrait: number): Promise<string> {
    return siglusSpriteCostume(this as unknown as SiglusSceneRunnerState, name, slot, portrait);
  }

  private movieAttenuation(): number {
    return siglusMovieAttenuation(this as unknown as SiglusSystemCommandsState);
  }

  private applyMovieVolume(): void {
    siglusApplyMovieVolume(this as unknown as SiglusSystemCommandsState);
  }

  private async startMovie(name: string): Promise<void> {
    return siglusStartMovie(this as unknown as SiglusSystemCommandsState, name);
  }

  private stopMovie(): void {
    siglusStopMovie(this as unknown as SiglusSystemCommandsState);
  }

  private async movie(name: string, skippable: boolean): Promise<number> {
    return siglusPlayMovie(this as unknown as SiglusSystemCommandsState, name, skippable);
  }

  private async include(command: SiglusCommand): Promise<Value | undefined> {
    return siglusIncludeCommand(this as unknown as SiglusSystemCommandsState, command);
  }

  private readonly backlog: SiglusHistoryEntry[] = [];
  private historyNext = false;
  private readonly historyPoints = new WeakMap<SiglusHistoryEntry, HistoryPoint>();
  private historyTarget?: PlayerSave;
  // Native msgback current snapshot identity (0x66ac50 compares the
  // resolved node against [0xae19e8] current): the last-created or
  // last-loaded history point (Pillar2 #407).
  private historyTargetPoint?: HistoryPoint;
  private msgbackCurrentPoint?: HistoryPoint;
  private historyOpen = false;
  private pageVoices: SiglusHistoryEntry['voices'] = [];
  private voiceAutoWaitBypassWindow?: number;

  private historyCapacity(): number {
    return siglusHistoryCapacity(this.game.config);
  }

  private appendHistory(entry: SiglusHistoryEntry): void {
    appendSiglusHistory(
      this as unknown as SiglusBacklogState<HistoryPoint>,
      entry,
      this.historyCapacity(),
    );
  }

  private clearHistory(): void {
    clearSiglusHistory(this as unknown as SiglusBacklogState<HistoryPoint>);
  }

  private addHistory(entry: SiglusHistoryEntry): void {
    const insertNl = parseMwndLayout(this.game.config, this.display.messageWindow).msgBackInsertNl;
    addSiglusHistory(
      this as unknown as SiglusBacklogState<HistoryPoint>,
      entry,
      insertNl,
      this.historyCapacity(),
    );
  }

  private replayGeneration = 0;

  private voicePlaybackRate(): number {
    return siglusVoicePlaybackRate(this as unknown as SiglusAudioDispatchState);
  }

  private async messageVoice(
    command: SiglusCommand,
    op: 9 | 26 | 27,
    window: number,
  ): Promise<number> {
    return executeSiglusMessageVoice(
      this as unknown as SiglusAudioDispatchState,
      command,
      op,
      window,
    );
  }

  private async playVoiceSafe(
    id: number,
    channel: string,
    character?: number,
    playbackRate?: number,
  ): Promise<boolean> {
    return playSiglusVoiceSafe(
      this as unknown as SiglusAudioDispatchState,
      id,
      channel,
      character,
      playbackRate,
    );
  }

  private async replayHistoryVoice(entry?: SiglusHistoryEntry): Promise<void> {
    const generation = ++this.replayGeneration;
    if (entry?.voices.length) this.audio.stop('voice');
    for (const {id, character} of entry?.voices ?? []) {
      if (generation !== this.replayGeneration) break;
      if (!(await this.playVoiceSafe(id, 'history-voice', character))) continue;
      await this.audio.waitForEnd('history-voice');
    }
  }

  private async openHistory(): Promise<void> {
    // Native 1.1.102.1 0x6348d4 tests the script's history access flag when opening the log.
    if (this.scriptMsgBackDisabled || !this.backlog.length) return;
    this.readSkipEnabled = false;
    this.autoEnabled = false;
    let focus: SiglusHistoryEntry | undefined;
    for (;;) {
      this.display.setScenePaused(true);
      const savedCursor = this.display.stage.style.cursor;
      // Native 0x621ec0: mouse cursor is always visible while backlog is open.
      this.display.stage.style.cursor = '';
      let selected: SiglusHistoryEntry | undefined;
      try {
        this.historyOpen = true;
        selected = await this.display.showHistory(
          this.backlog,
          (entry, sound) => {
            void (async () => {
              if (sound !== undefined) await this.playButtonSound(sound, 'decide');
              if (entry) await this.replayHistoryVoice(entry);
            })().catch((error) => {
              if (!this.controller.signal.aborted) console.error(error);
            });
          },
          (entry) => this.loadAvailable() && this.historyPoints.has(entry),
          focus,
        );
      } finally {
        this.historyOpen = false;
        this.replayGeneration++;
        this.audio.stop('history-voice');
        this.display.stage.style.cursor = savedCursor;
        this.display.setScenePaused(this.timeStopped);
      }
      if (!selected) return;
      const point = this.historyPoints.get(selected);
      if (!point) return;
      focus = selected;
      const slicedHistory = this.backlog.slice(0, this.backlog.indexOf(selected) + 1);
      const slicedPoints: [number, HistoryPoint][] = [];
      for (const [index, entry] of slicedHistory.entries()) {
        const entryPoint = this.historyPoints.get(entry);
        if (entryPoint) slicedPoints.push([index, entryPoint]);
      }
      this.historyTarget = {
        ...point,
        history: slicedHistory,
        historyPoints: slicedPoints,
        historyCurrentIndex: slicedHistory.length - 1,
      };
      this.historyTargetPoint = point;
      try {
        await this.callSystemScene('MSGBK.LOAD_CALL');
      } finally {
        this.historyTarget = undefined;
        this.historyTargetPoint = undefined;
      }
    }
  }

  private recordBgmListened(name: string): void {
    recordSiglusBgmListened(this as unknown as SiglusAudioDispatchState, name);
  }

  private async loadCgTable(): Promise<void> {
    await loadSiglusCgTable(this as unknown as SiglusNamaeCgTableState, this.cgFlagLimit);
  }

  private maskCnt(): number {
    return siglusMaskCnt(this.game?.config);
  }

  private cgFlagCount(): number {
    return siglusCgFlagCount(this.game?.config);
  }

  private freshWorld(): SiglusWorld {
    return freshSiglusWorld();
  }

  private resetWorld(world: SiglusWorld): void {
    resetSiglusWorld(world);
  }

  private evalWorldValue(world: SiglusWorld, chan: number): number {
    return evalSiglusWorldValue(world, chan, performance.now());
  }

  private btnSelCommand(
    page: number,
    path: number[],
    args: readonly Argument[],
    command: SiglusCommand,
  ): Promise<Value | undefined> | Value | undefined {
    return siglusBtnSelCommand(
      this as unknown as SiglusMwndCommandsState,
      page,
      path,
      args,
      command,
    );
  }

  private worldCommand(
    page: number,
    member: number,
    path: number[],
    args: readonly Argument[],
  ): Promise<Value | undefined> | Value | undefined {
    return siglusWorldCommand(this as unknown as SiglusMwndCommandsState, page, member, path, args);
  }

  private recordCgSeen(name: string): void {
    recordSiglusCgSeen(this as unknown as SiglusNamaeCgTableState, name);
  }

  private async playBgm(name: string, fade = 0, crossfade = 0): Promise<void> {
    await playSiglusBgm(this as unknown as SiglusAudioDispatchState, name, fade, crossfade);
  }

  private async waitAudio(channel: string, skippable: boolean): Promise<number> {
    return waitSiglusAudio(this as unknown as SiglusAudioDispatchState, channel, skippable);
  }

  private async loadDatabase(index: number): Promise<SiglusDbs | undefined> {
    return loadSiglusDatabase(this as unknown as SiglusNamaeCgTableState, index);
  }

  private parseNamaeToken(key: string): SiglusNamaeToken | undefined {
    return parseSiglusNamaeToken(key);
  }

  private namaeKey(root: number, id: number): number {
    return siglusNamaeKey(root, id);
  }

  private resolveNamae(key: string): number[] {
    return resolveSiglusNamae(key);
  }

  private expandNamae(text: string): string {
    return expandSiglusNamae(this as unknown as SiglusNamaeCgTableState, text);
  }

  private async startFrameAction(
    faPath: readonly number[],
    scene: string,
    endTime: number,
    command: string,
    extraArgs: readonly Argument[],
    realTime: boolean,
  ): Promise<void> {
    await startSiglusFrameAction(
      this as unknown as SiglusFrameActionState,
      faPath,
      scene,
      endTime,
      command,
      extraArgs,
      realTime,
    );
  }

  private captureFrameActions(now: number): SavedFrameAction[] | undefined {
    return captureSiglusFrameActions(this as unknown as SiglusFrameActionState, now);
  }

  private async endFrameAction(faPath: readonly number[]): Promise<void> {
    await endSiglusFrameAction(this as unknown as SiglusFrameActionState, faPath);
  }

  private async runFrameActionEnd(key: string, action: ActiveFrameAction): Promise<void> {
    await runSiglusFrameActionEnd(this as unknown as SiglusFrameActionState, key, action);
  }

  private isFrameActionEnding(faPath: readonly number[]): number {
    return siglusIsFrameActionEnding(this as unknown as SiglusFrameActionState, faPath);
  }

  private frameActionKey(path: readonly number[]): string {
    return siglusFrameActionKey(this as unknown as SiglusFrameActionState, path);
  }

  private effectSlot(key: string): SiglusStageEffectSlot {
    return siglusEffectSlot(this as unknown as SiglusScreenEffectState, key);
  }

  private effectProperty(key: string, prop: number, value?: Value): number {
    return siglusEffectProperty(this as unknown as SiglusScreenEffectState, key, prop, value);
  }

  private promoteStageEffectsOnWipe(
    now = performance.now(),
    backPrefix = '37.',
    frontPrefix = '38.',
  ): void {
    siglusPromoteStageEffectsOnWipe(
      this as unknown as SiglusScreenEffectState,
      now,
      backPrefix,
      frontPrefix,
    );
  }

  private async effectCommand(
    key: string,
    tail: readonly number[],
    args: readonly Argument[],
  ): Promise<number | undefined> {
    return siglusEffectCommand(this as unknown as SiglusScreenEffectState, key, tail, args);
  }

  private applyScreenEffects(): void {
    siglusApplyScreenEffects(this as unknown as SiglusScreenEffectState);
  }

  private frameActionCounter(
    faPath: readonly number[],
    member: number,
    args: SiglusCommand['args'] = [],
  ): Value | undefined {
    return siglusFrameActionCounter(
      this as unknown as SiglusFrameActionState,
      faPath,
      member,
      args,
    );
  }

  private effectiveMouseCursor(): number {
    return siglusEffectiveMouseCursor(this as unknown as SiglusCursorShortcutState);
  }

  private mouseCursorHidden(now: number): boolean {
    return siglusMouseCursorHidden(this as unknown as SiglusCursorShortcutState, now);
  }

  private updateMouseCursor(): void {
    siglusUpdateMouseCursor(this as unknown as SiglusCursorShortcutState);
  }

  // Native object-advance leaf 0x5fb290 movie tail (0x5fb9d6): at end of
  // non-looping playback, auto_free objects are freed (0x5f5100) and
  // others pause (+0x26b=1). Runs every frame tick regardless of waits.
  private sweepEndedMovies(): void {
    this.updateMouseCursor();
    this.audio?.processPendingBgmResume?.();
    let removed = false;
    visitSiglusMovieObjects(
      this as unknown as SiglusObjectMediaCommandsState,
      (object, page, id, owner) => {
        const movie = object.movie!;
        if (!object.movieMeta || object.movieMeta.loop) return;
        const duration = movie.duration | 0;
        if (duration <= 0 || movie.rawTime < duration) return;
        if (!object.movieMeta.autoFree) {
          // playing already reports false once the last frame is reached.
          movie.pause();
          return;
        }
        page.delete(id);
        removed = true;
        switch (owner) {
          case 'main':
            this.invalidateMainObjects();
            break;
          case 'modal':
            this.systemFrontObjectsDirty = true;
            break;
          case 'system':
            this.markObjectsDirty([65, 1, 2, -1, id]);
            break;
          case 'message':
            this.messageObjectsDirty = true;
            break;
          case 'back':
            break;
        }
      },
    );
    if (removed) this.releaseUnusedObjectMovies();
  }

  private async tickFrameActions(): Promise<void> {
    this.sweepEndedMovies?.();
    if (this.pendingButtonCalls?.length) await this.flushButtonCalls?.();
    await tickSiglusFrameActions(this as unknown as SiglusFrameActionState);
  }

  private stopPcmEvent(slot: number, stopSound = true): void {
    stopSiglusPcmEvent(this as unknown as SiglusAudioDispatchState, slot, stopSound);
  }

  private startPcmEventRandom(
    slot: number,
    pcmchNo: number,
    entries: readonly {file: string; minTime: number; maxTime: number; probability: number}[],
    options: SiglusPcmEventOptions,
  ): void {
    startSiglusPcmEventRandom(
      this as unknown as SiglusAudioDispatchState,
      slot,
      pcmchNo,
      entries,
      options,
    );
  }

  private startPcmEventSequence(
    slot: number,
    pcmchNo: number,
    entries: readonly {file: string; minTime: number; maxTime: number}[],
    options: SiglusPcmEventOptions,
    loop: boolean,
  ): void {
    startSiglusPcmEventSequence(
      this as unknown as SiglusAudioDispatchState,
      slot,
      pcmchNo,
      entries,
      options,
      loop,
    );
  }

  private async runSelbtn(command: SiglusCommand, cancelable: boolean): Promise<number> {
    return siglusRunSelbtn(this as unknown as SiglusMwndCommandsState, command, cancelable);
  }

  private async command(command: SiglusCommand): Promise<Argument | undefined> {
    return siglusDispatchCommand(this as unknown as SiglusCommandRouterState, command);
  }

  private async playSystemSound(id: number): Promise<void> {
    if (id < 0) return;
    const name = this.game.config.get(`SE.${String(id).padStart(3, '0')}`)?.split('"')[1];
    if (name) this.audio.effectStart('se', name);
  }

  private async playButtonSound(seNo: number, kind: 'hit' | 'push' | 'decide'): Promise<void> {
    const resolved = parseButtonSe(this.game.config, seNo)[kind];
    if (resolved >= 0) await this.playSystemSound(resolved);
  }

  private stagePath(path: number[]): number[] {
    return siglusStagePath(path);
  }

  private buttonActionCountCache?: number;

  private buttonActionCount(): number {
    return siglusButtonActionCount(this as unknown as SiglusObjectCommandsState);
  }

  private clearObjectFrameActions(objectPath: readonly number[]): void {
    clearSiglusObjectFrameActions(this as unknown as SiglusFrameActionState, objectPath);
  }

  private async objectCommand(command: SiglusCommand): Promise<Value | undefined> {
    return siglusObjectCommand(this as unknown as SiglusObjectCommandsState, command);
  }

  private async runObjectIntEvent(
    object: DrawObject,
    key: string,
    op: number,
    args: readonly Argument[],
    getVal: () => number,
    setVal: (value: number) => void,
    backStage = false,
  ): Promise<number | undefined> {
    return siglusRunObjectIntEvent(
      this as unknown as SiglusObjectCommandsState,
      object,
      key,
      op,
      args,
      getVal,
      setVal,
      backStage,
    );
  }

  async dispose(): Promise<void> {
    if (this.controller.signal.aborted) return;
    this.flushReadFlags();
    this.persistPlayTime();
    this.controller.abort();
    for (const active of this.pcmEvents.values()) active.cancel();
    this.pcmEvents.clear();
    this.frameActions.clear();
    this.frameActionCounters.clear();
    this.pendingButtonCalls.length = 0;
    this.movies.close();
    this.saveStore?.close();
    this.display.dispose();
    for (const key of [
      'phase',
      'audioState',
      'voice',
      'voiceDuration',
      'page',
      'background',
      'bgm',
      'sprite',
    ])
      delete this.root.dataset[key];
    await this.audio.dispose();
  }

  private async waitObjectMovie(movie: SiglusOmvPlayback, skippable: boolean): Promise<number> {
    return siglusWaitObjectMovie(this as unknown as SiglusObjectCommandsState, movie, skippable);
  }
}
