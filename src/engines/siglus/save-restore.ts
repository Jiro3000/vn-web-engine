import {IndexedDbStore} from '../../platform/store.js';
import {siglusGameNow, siglusRealNow, type SiglusClockState} from './clock.js';
import type {SiglusAudio, SiglusBgmCheckpoint, SiglusPcmCheckpoint} from './audio.js';
import {
  startSiglusPcmEventRandom as startSiglusPcmEventRandomLeaf,
  startSiglusPcmEventSequence as startSiglusPcmEventSequenceLeaf,
  type SiglusAudioDispatchState,
  type SiglusPcmEventOptions,
  type SiglusPcmEventRecord,
} from './audio-dispatch.js';
import {
  siglusPersistGalleryFlags as siglusPersistGalleryFlagsLeaf,
  siglusInvalidateMainObjects,
  type SiglusObjectPropertiesState,
} from './object-properties.js';
import {
  siglusCloseObjectMovies as siglusCloseObjectMoviesLeaf,
  siglusReleaseUnusedObjectMovies as siglusReleaseUnusedObjectMoviesLeaf,
  type SiglusObjectMediaCommandsState,
} from './object-media-commands.js';
import type {SiglusDisplay} from './display.js';
import type {SiglusMwndWindowOverride} from './mwnd-commands.js';
import type {SiglusQuakeCheckpoint} from './display-quake.js';
import {parseLoadWipeConfig} from './mwnd.js';
import {
  orderedObjects,
  serializeDrawObject,
  type DrawObject,
  type ObjectIntEvent,
  type SerializedDrawObject,
  type SiglusBackground,
  type SiglusGanCheckpoint,
  type SiglusMovieEffectCheckpoint,
  type SiglusRectangleEffectCheckpoint,
} from './object-events.js';
import {
  siglusDeserializeDrawObject,
  siglusObjectPersisted,
  siglusSaveHistorySlice,
  type SiglusSaveSlotState,
  type SiglusSlotChange,
} from './save-slots.js';
import {
  captureSiglusFrameActions,
  type ActiveFrameAction,
  type SavedFrameAction,
  type SiglusFrameActionState,
} from './frame-actions.js';
import {siglusHistoryCapacity} from './backlog-state.js';
import {
  siglusApplyScreenEffects,
  type SiglusScreenEffectState,
  type SiglusStageEffectSlot,
} from './screen-effects.js';
import {siglusWipeDuration, type SiglusWipePipelineState} from './wipe-pipeline.js';
import {
  readSyscomMenuFlags,
  type ScriptFontOverride,
  type SyscomMenu,
  type SyscomMenuFlags,
  type SyscomMenus,
} from './syscom-state.js';
import type {SiglusHistoryEntry} from './text-layout.js';
import type {SiglusPendingGroup} from './button-groups.js';
import type {SiglusJoypad} from './joypad.js';
import type {SiglusFontSettings, SiglusMoviePlayer, SiglusScreenSettings} from './configuration.js';
import type {PlaybackSettings, SystemOption} from './syscom-state.js';
import type {RealCounter, SiglusWorld, SiglusWorldSave} from './world-state.js';
import type {Argument, SiglusVm, SiglusCheckpoint, Value} from './vm.js';
import {
  siglusFinishPageWait,
  siglusRestoreCastCostumes as siglusRestoreCastCostumesLeaf,
  type SiglusSceneRunnerState,
} from './scene-runner.js';
export {siglusRestoreCastCostumes} from './scene-runner.js';

/**
 * Gallery-flag persistence leaf (object-properties.ts): writes the
 * ':gallery' localStorage record from the galleryFlags map.
 */
export function siglusPersistGalleryFlags(state: SiglusSaveRestoreState): void {
  siglusPersistGalleryFlagsLeaf(state as unknown as SiglusObjectPropertiesState);
}

/**
 * Save/restore checkpoint capture, restore, slot persistence and the
 * localStorage-backed play-time/options/read-flag persistence, extracted
 * from player.ts.
 *
 * Native counterparts in SiglusEngine 1.1.141.3 (anemoi, sha256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28):
 * the snapshot recorder history gate at 0x65a905 (cmp [edi+0x14840],0 at
 * 0x65a905 / jle 0x65a90c skips history when MESSAGE_BACK_SAVE.CNT <= 0);
 * the unified save-slot getter leaf 0x660cf0 (js 0x660d57, total =
 * +0x14834++0x14830++0x1482c at 0x660d62..0x660d6e, jle 0x660d76); the
 * syscom save leaf 0x66bc70 (confirm-arg test dl 0x66bcc3, dialog-flag
 * byte +0x19b cmp 0x66bcd0, MessageBoxW leaf 0x61ab30 call 0x66bd11,
 * IDNO cmp eax,7 at 0x66bd16 aborting the write) and load leaf 0x66be60
 * (js 0x66be70, total cmp/jle 0x66be8d..0x66be8f, exists leaf 0x6b24c0
 * call 0x66bea1, prompt text cfg+0x1476c via 0x61ab30 at 0x66bec8, IDNO
 * cmp at 0x66becd); game load/reset reinitializes EXCALL and modal
 * state (0x6321f0 -> 0x5bb740, as recorded in the restore body below);
 * the player flag block serializer 0x5a9470 copies the live script flags
 * (+0x34c..+0x355, +0x370, +0x374..+0x381 except +0x376, +0x38c/+0x38d,
 * +0x494..+0x498, +0x49a -- reads at 0x5a94dd..0x5a96b4) into the save
 * stream, leaving the gaps (+0x358/+0x35c waits, +0x376 one-shot async,
 * +0x499 key-wait disable) untouched by a load. The same 31-field copy
 * sequence exists in 1.1.137.0 (serializer 0x59c7e0: reads at 0x59c864
 * for +0x34c through 0x59ca8c for +0x494, the MWND async byte +0x377 read
 * at 0x59c945) and in 1.1.80.8 (serializer 0x625c50: reads at 0x625cd4
 * for +0x31c through 0x625efc for +0x459, the MWND async byte at +0x347
 * read at 0x625db5), with the struct shifted by -0x30 in the first block
 * and the tail block at +0x454..+0x459. The same 31-field sequence with
 * identical stack slots exists in 1.1.102.1 (serializer 0x573a60: reads
 * at 0x573ae4 for +0x334 through 0x573d0c for +0x471, the MWND async byte
 * at +0x35f read at 0x573bc5, MWND member 31 set at 0x528a55, message
 * clear cmp +0x35e / clear +0x35f at 0x624a91, reveal-gate cmps at
 * 0x623758/0x623761) and in 1.1.134.0 (tsukikana serializer 0x59b630:
 * reads at 0x59b6b4 for +0x34c through 0x59b8dc for +0x493, MWND31 set at
 * 0x54f6c5, clear at 0x650351, reveal cmps at 0x64f149/0x64f152; ssr
 * serializer 0x59c810: reads at 0x59c894 through 0x59cabc for +0x494,
 * MWND31 set at 0x550825, clear at 0x651621, reveal cmps at
 * 0x65024c/0x650255). The two 1.1.134.0 builds differ only in the tail
 * gap displacement (scriptFlag96 sits after scriptFlag10 at +0x494 in
 * tsukikana but before cgTableDisabled at +0x48f in ssr; the copied tail
 * positions are the same: quake/cg/bgm-fade/auto-save-point/flag10), so
 * the web capture maps fields by copy position, never by displacement.
 * The same 31-field sequence exists in 1.1.137.0 fortune-world (the
 * SdWrap-embedded PE at file offset 0x1c000 has .text byte-identical to
 * hoshiori-pe: serializer 0x59c7e0 reads at 0x59c864 for +0x34c through
 * 0x59ca8c for +0x494, MWND member 31 set at 0x5507f0, message clear
 * cmp +0x376 / clear +0x377 at 0x651081, reveal-gate cmps at
 * 0x64fcac/0x64fcb5; its MSGBK.HISTORY_CNT loader key push is at
 * 0x693fe4 with validator push 0x400 at 0x693ffb, store +0xa47f78 at
 * 0x694017 and preset-256 store at 0x68c6f4, and its Gameexe ships
 * HISTORY_CNT 1000 inside the [0,1024] validator). Angel-beats 1.1.80.7
 * is a packed PE (unnamed/sitvnkto/gsjibryo packer sections) whose
 * engine code is not statically exposed, so no per-build serializer VA
 * exists for it; the nearest unpacked revision 1.1.80.8 (serializer
 * 0x625c50, above) pins the same copy positions, and its Gameexe values
 * (MESSAGE_BACK_SAVE.CNT 500, MSGBK.HISTORY_CNT absent so the preset
 * 256 applies, SAVE.CNT 1010) are read as data, never by name.
 * The gap bytes between the copied
 * fields differ per revision (+0x495/+0x499 in 1.1.141.3, +0x48f/+0x493
 * in 1.1.137.0, +0x458 in 1.1.80.8) but are never copied: scriptFlag96,
 * scriptFlag68/69/70, the mouse-cursor-hide onoff/time pair (+0x364/
 * +0x368) and keyWaitDisabled all stay live across a load. Legacy web
 * blobs that carry those gap fields still restore them when present.
 * The IndexedDB slot store and the localStorage keys (':options',
 * ':play-time', ':read', ':gallery') are the browser adaptations of
 * the native save/system files; no native VA exists for those keys.
 *
 * All functions take the player state directly (plain-object `.call()`
 * compatible): they read/write fields on `state` and invoke SiglusPlayer
 * helper methods through `state` when present (prototype delegates or
 * own-property test stubs), falling back to the extracted leaves in
 * frame-actions.ts / save-slots.ts / backlog-state.ts / syscom-state.ts /
 * wipe-pipeline.ts / object-properties.ts / screen-effects.ts for bare
 * plain-object receivers.
 */

export type HistoryPoint = Omit<PlayerSave, 'history' | 'historyPoints'>;

export interface PlayerSave {
  version: 1;
  vm: SiglusCheckpoint;
  stage: [string, Value][];
  /** Empty costume maps are intentional in current saves, including pre-cast pages. */
  stageCostumesStored?: true;
  message: ReturnType<SiglusDisplay['saveMessage']>;
  background?: string;
  bgm?: string;
  bgmPlayback?: SiglusBgmCheckpoint;
  bgmLevel?: number;
  pcmPlayback?: SiglusPcmCheckpoint[];
  voiceLevel?: number;
  seLevel?: number;
  /** Root-43 `pcm.play` channel level (the single pcm channel, not pcmch 44.*). */
  pcmLevel?: number;
  cast: string[];
  castCostumes?: (string | null)[];
  gan?: SiglusGanCheckpoint;
  gans?: SiglusGanCheckpoint[];
  /**
   * Live quake entries at capture (display-quake.ts checkpoints):
   * the native restore dispatch (0x640590, `.quake` segment at
   * 0x64105e) resets and rebuilds the quake containers on load, so
   * a mid-quake save resumes the same waveform phase after reload.
   */
  quakes?: SiglusQuakeCheckpoint[];
  movieEffects?: SiglusMovieEffectCheckpoint[];
  rectangleEffects?: SiglusRectangleEffectCheckpoint[];
  sceneCovered?: boolean;
  speed: number;
  timestamp?: number;
  title?: string;
  comment?: string;
  thumbnail?: string;
  customValues?: number[];
  waitsForInput?: boolean;
  messagePause?: {
    readFlags: {scene: string; flag: number}[];
    voices: SiglusHistoryEntry['voices'];
  };
  history?: SiglusHistoryEntry[];
  historyNext?: boolean;
  historyPoints?: [number, HistoryPoint][];
  historyCurrentIndex?: number;
  messageBackSaveCounter?: number;
  worlds?: [number, SiglusWorldSave[]][];
  btnSelItems?: [number, {name: string; objects?: [number, SerializedDrawObject][]}[]][];
  messageFaces?: [number, [number, SerializedDrawObject][]][];
  messageObjects?: [number, [number, SerializedDrawObject][]][];
  backMessageObjects?: [number, [number, SerializedDrawObject][]][];
  messageOpenAnimations?: [number, {type?: number; time?: number}][];
  messageCloseAnimations?: [number, {type?: number; time?: number}][];
  controls?: {
    systemMenu: boolean;
    messageButtons: boolean;
    returnMenu?: [enabled: boolean, visible: boolean];
    disabledButtons: number[];
    save?: boolean;
    load?: boolean;
    selectionReturnFlags?: [boolean, boolean];
    controlSkip: boolean;
    skipUnread?: boolean;
    messageAnimationsOff?: boolean;
    localExtraSwitches?: [number, number][];
    localExtraSwitchEnable?: [number, number][];
    localExtraSwitchExist?: [number, number][];
    localExtraModeValues?: [number, number][];
    localExtraModeEnable?: [number, number][];
    localExtraModeExist?: [number, number][];
    msgBackEnabled?: boolean;
    scriptMsgBackDisabled?: boolean;
    scriptHistoryRecordingDisabled?: boolean;
    scriptAutoSavePointDisabled?: boolean;
    messageBackSaveCounter?: number;
    shortcutDisabled?: boolean;
    syscomMenus?: SyscomMenus;
    hideMwndEnabled?: boolean;
    scriptHideMwndDisabled?: boolean;
    mwndBtnTouchEnabled?: boolean;
    endMsgByKeyDisabled?: boolean;
    scriptMessageNowait?: boolean;
    messageSpeedOverride?: number;
    joypadModeOverride?: number;
    scriptFlag96?: boolean;
    scriptFlag10?: boolean;
    scriptAutoMode?: boolean;
    msgAsyncMode?: boolean;
    msgAsyncMode377?: boolean;
    scriptMwndOpenAnimeForce?: boolean;
    mouseMoveByKeyDisabled?: boolean;
    skipTriggerArmed?: boolean;
    messageHidden?: boolean;
    mouseCursorNo?: number;
    scriptFont?: ScriptFontOverride;
    scriptFlag30?: boolean;
    backButtonGroups?: [number, SiglusPendingGroup][];
    systemSkipDisabled?: boolean;
    quakeStopped?: boolean;
    cgTableDisabled?: boolean;
    scriptKoeDontStopOn?: boolean;
    scriptKoeDontStopOff?: boolean;
    scriptBgmFade?: boolean;
    scriptMsgBackDispOff?: boolean;
    scriptFlag68?: boolean;
    scriptFlag69?: boolean;
    scriptFlag70?: boolean;
    scriptMouseCursorHideOnoff?: number;
    scriptMouseCursorHideTime?: number;
    scriptMouseCursorForceHidden?: boolean;
    lastKoeNo?: number;
    lastKoeChar?: number;
    activeKoeNo?: number;
    activeKoeCharaNo?: number;
    activeKoeJitanFlag?: number;
  };
  mwndWindowOverrides?: [number, SiglusMwndWindowOverride][];
  stageObjects?: [[number, SerializedDrawObject][], [number, SerializedDrawObject][]];
  frameActions?: SavedFrameAction[];
  stageEffects?: [string, [number, number][]][];
  stageEffectEvents?: [
    string,
    [
      number,
      {
        mode: 0 | 1 | 2;
        from: number;
        target: number;
        duration: number;
        delay: number;
        easing: number;
        elapsed: number;
      },
    ][],
  ][];
  maskEvents?: [
    string,
    {
      mode: 0 | 1 | 2;
      from: number;
      target: number;
      duration: number;
      delay: number;
      easing: number;
      elapsed: number;
    },
  ][];
  excallFlags?: [number, number][];
  pcmEvents?: [
    number,
    {
      mode?: 'oneshot' | 'loop' | 'random';
      pcmchNo: number;
      entries: {file: string; minTime: number; maxTime: number; probability: number}[];
      options: {
        volumeType?: number;
        bgmFadeTarget?: boolean;
        bgmFadeSource?: boolean;
        addClipDuration?: boolean;
        character?: number;
      };
    },
  ][];
  namaeValues?: [number, string][];
  namaeIds?: [string, number][];
  messageFilterFiles?: [number, string][];
  messageFrameFiles?: [number, string][];
  messageButtonOffsets?: [string, number[]][];
  objectMasks?: [number, {name?: string; x: number; y: number}][];
  messagePointerAction?: {channel: number; scene: string; command: string};
  appendDir?: string;
  appendName?: string;
}

export interface SiglusSaveRestoreState {
  game: {
    config: ReadonlyMap<string, string>;
    saveKey: string;
    appendDir?: string;
    appendName?: string;
    pack: {propertyNames: readonly string[]};
  };
  root: {dataset: {background?: string; loaded?: string; page?: string}};
  controller: {signal: AbortSignal};
  display: SiglusDisplay;
  audio: SiglusAudio;
  vm: SiglusVm;
  objects: [Map<number, DrawObject>, Map<number, DrawObject>];
  messageObjects: Map<number, Map<number, DrawObject>>;
  backMessageObjects?: Map<number, Map<number, DrawObject>>;
  messageFaces: Map<number, Map<number, DrawObject>>;
  messageButtonOffsets: Map<string, number[]>;
  messageOpenAnimations: Map<number, {type?: number; time?: number}>;
  messageCloseAnimations: Map<number, {type?: number; time?: number}>;
  mwndWindowOverrides: Map<number, SiglusMwndWindowOverride>;
  stageEffects: Map<string, SiglusStageEffectSlot>;
  maskEvents: Map<string, ObjectIntEvent>;
  selectionSaves: PlayerSave[];
  stagedSelectionSave?: PlayerSave;
  excallFlags: Map<number, number>;
  excallFlagSize?: number;
  pageReadFlags: {scene: string; flag: number}[];
  pageVoices: SiglusHistoryEntry['voices'];
  readFlags: Map<string, Set<number>>;
  readFlagsDirty: boolean;
  readFlagsTimer?: ReturnType<typeof setTimeout>;
  saves: Map<number, PlayerSave>;
  quickSaves: Map<number, PlayerSave>;
  endSaves: Map<number, PlayerSave>;
  saveStore?: IndexedDbStore;
  unreadableSlots?: Set<string>;
  savePoint?: PlayerSave;
  saveTitle: string;
  stageProperties: Map<string, Value>;
  sceneCounters: Map<number, RealCounter>;
  worldsByPage?: Map<number, SiglusWorld[]>;
  btnSelItemsByPage?: Map<number, {name: string; objects?: Map<number, DrawObject>}[]>;
  currentCast: string[];
  currentCastCostumes: (string | null)[];
  noSaveObjectIds: ReadonlySet<number>;
  backlog: SiglusHistoryEntry[];
  historyNext: boolean;
  historyPoints: WeakMap<SiglusHistoryEntry, HistoryPoint>;
  msgbackCurrentPoint?: HistoryPoint;
  messageBackSaveCounter?: number;
  objectMovies?: Set<{close(): void}>;
  activeGroups: Set<number>;
  cancelGroups: Set<number>;
  groupCancelSe?: Map<number, number>;
  decisions: Map<number, number>;
  lastGroupResults?: Map<number, number>;
  lastGroupActions?: Map<number, number>;
  groupHitNos?: Map<number, number>;
  groupPushedNos?: Map<number, number>;
  groupProps?: Map<string, number>;
  pendingButtonCalls: {scene: string; command: string}[];
  frameActions: Map<string, ActiveFrameAction>;
  frameActionCounters: Map<string, RealCounter>;
  pcmEvents: Map<number, SiglusPcmEventRecord>;
  namaeValues: Map<number, string>;
  namaeIds: Map<string, number>;
  messageFilterFiles: Map<number, string>;
  messageFrameFiles: Map<number, string>;
  messagePointerAction?: {channel: number; scene: string; command: string};
  messagePointerChanged: boolean;
  systemMenuEnabled: boolean;
  messageButtonsEnabled: boolean;
  disabledMessageButtons: Set<number>;
  skip: boolean;
  skipAllowed: boolean;
  skipUnreadOverride?: boolean;
  readSkipEnabled: boolean;
  autoSkipEnabled: boolean;
  autoEnabled: boolean;
  joypadModeOverride: number;
  backButtonGroups: Map<number, SiglusPendingGroup>;
  lastKoeNo: number;
  lastKoeChar: number;
  activeKoeNo?: number;
  activeKoeCharaNo?: number;
  activeKoeJitanFlag?: number;
  quakeStopped: boolean;
  systemSkipDisabled: boolean;
  cgTableDisabled: boolean;
  scriptKoeDontStopOn: boolean;
  scriptKoeDontStopOff: boolean;
  scriptBgmFade: boolean;
  scriptMsgBackDispOff: boolean;
  scriptFlag96: boolean;
  scriptFlag10?: boolean;
  mouseMoveByKeyDisabled?: boolean;
  scriptFlag30: boolean;
  scriptFlag68: boolean;
  scriptFlag69: boolean;
  scriptFlag70: boolean;
  scriptMouseCursorHideOnoff: number;
  scriptMouseCursorHideTime: number;
  scriptMouseCursorForceHidden: boolean;
  mouseCursorNo: number;
  scriptFont?: ScriptFontOverride;
  scriptMessageAnimationsDisabled: boolean;
  scriptMsgBackDisabled: boolean;
  scriptHistoryRecordingDisabled: boolean;
  scriptAutoSavePointDisabled: boolean;
  shortcutDisabled: boolean;
  scriptHideMwndDisabled: boolean;
  mwndBtnTouchEnabled: boolean;
  endMsgByKeyDisabled: boolean;
  scriptMessageNowait: boolean;
  syscomMenus?: SyscomMenus;
  localExtraSwitches: Map<number, number>;
  localExtraSwitchEnable: Map<number, number>;
  localExtraSwitchExist: Map<number, number>;
  localExtraModeValues: Map<number, number>;
  localExtraModeEnable: Map<number, number>;
  localExtraModeExist: Map<number, number>;
  skipTriggerArmed: boolean;
  skipTriggerFired: boolean;
  msgAsyncMode: boolean;
  msgAsyncModeOnce: boolean;
  msgAsyncMode377: boolean;
  scriptAutoMode: boolean;
  scriptAutoModeMojiWait: number;
  scriptAutoModeMinWait: number;
  scriptMwndOpenAnimeForce: boolean;
  keyWaitDisabled: boolean;
  voiceAutoWaitBypassWindow?: number;
  pageAlreadyRead: boolean;
  pageCharacters: number;
  revealWholePage: boolean;
  messageObjectsDirty: boolean;
  objectsDirty: boolean;
  objectMoves?: Set<DrawObject>;
  pendingText: boolean;
  pendingLoadSound: boolean;
  pendingLoadWipe: boolean;
  pendingWipe?: Promise<void>;
  wipeKeyWaitMode?: number;
  systemCallDepth?: number;
  tickingFrameActions?: boolean;
  pendingBackground?: SiglusBackground;
  stagedBackground?: SiglusBackground;
  timeStopped: boolean;
  userMessageHidden: boolean;
  messageHidden: boolean;
  speed: number;
  pages: number;
  playTimeBase: bigint;
  playTimeStartedAt?: number;
  options: Map<SystemOption, boolean>;
  globalExtraSwitches: Map<number, boolean>;
  messageFont: SiglusFontSettings;
  screenSettings: SiglusScreenSettings;
  moviePlayer: SiglusMoviePlayer;
  playback: PlaybackSettings;
  joypad: SiglusJoypad;
  filterColor: [number, number, number, number];
  voiceSpeedSwitches: [boolean, boolean, boolean];
  voiceSpeedRate: number;
  galleryFlags?: Map<number, number>;
  // Optional SiglusPlayer helper overrides (prototype delegates or
  // own-property plain-object stubs). When absent, the leaves named in
  // the module header provide the fallback behavior.
  releaseSystemObjects?: () => Promise<void>;
  clearDayObjects?: () => void;
  beginDayObjects?: () => void;
  applyMessageFont?: () => void;
  deserializeDrawObject?: (saved: SerializedDrawObject, anchored?: boolean) => Promise<DrawObject>;
  captureFrameActions?: (now: number) => SavedFrameAction[] | undefined;
  objectPersisted?: (id: number) => boolean;
  historyCapacity?: () => number;
  syscomMenuFlags?: (menu: SyscomMenu) => SyscomMenuFlags;
  wipeDuration?: (ms: number) => number;
  invalidateMainObjects?: () => void;
  applyScreenEffects?: () => void;
  playSystemSound?: (id: number) => Promise<void>;
  spriteCostume?: (name: string, slot: number, portrait: number) => Promise<string>;
  cast?: (names: string[], fade: number, costumes?: readonly (string | null)[]) => Promise<void>;
  startPcmEventSequence?: (
    slot: number,
    pcmchNo: number,
    entries: readonly {file: string; minTime: number; maxTime: number; probability: number}[],
    options: SiglusPcmEventOptions,
    loop: boolean,
  ) => void;
  startPcmEventRandom?: (
    slot: number,
    pcmchNo: number,
    entries: readonly {file: string; minTime: number; maxTime: number; probability: number}[],
    options: SiglusPcmEventOptions,
  ) => void;
  renderObjects?: () => Promise<void>;
  renderMessageObjects?: () => Promise<void>;
  waitAtPage?: () => Promise<void>;
  tracePage?: () => void;
  choose?: (target: NonNullable<DrawObject['button']>) => void;
  restoreCastCostumes?: (save: PlayerSave) => Promise<void>;
  restoreSave?: (save: PlayerSave) => Promise<void>;
  updateSlots?: (changes: SiglusSlotChange<PlayerSave>[]) => Promise<void>;
  startPlayTime?: () => number;
  totalPlayTime?: () => bigint;
  releaseUnusedObjectMovies?: () => void;
  stopMovie?: () => void;
  movies?: {playing?: boolean; close(): void};
  runOriginalCommand?: (command: string, parameters?: Argument[]) => Promise<void>;
}

function hasFunction(state: SiglusSaveRestoreState, key: string): boolean {
  return typeof (state as unknown as Record<string, unknown>)[key] === 'function';
}

function startPlayTimeOf(state: SiglusSaveRestoreState): number {
  return hasFunction(state, 'startPlayTime') ? state.startPlayTime!() : siglusStartPlayTime(state);
}

function totalPlayTimeOf(state: SiglusSaveRestoreState): bigint {
  return hasFunction(state, 'totalPlayTime') ? state.totalPlayTime!() : siglusTotalPlayTime(state);
}

function captureFrameActionsOf(
  state: SiglusSaveRestoreState,
  now: number,
): SavedFrameAction[] | undefined {
  return hasFunction(state, 'captureFrameActions')
    ? state.captureFrameActions!(now)
    : captureSiglusFrameActions(state as unknown as SiglusFrameActionState, now);
}

function objectPersistedOf(state: SiglusSaveRestoreState, id: number): boolean {
  return hasFunction(state, 'objectPersisted')
    ? state.objectPersisted!(id)
    : siglusObjectPersisted(state as unknown as SiglusSaveSlotState<PlayerSave, HistoryPoint>, id);
}

function deserializeDrawObjectOf(
  state: SiglusSaveRestoreState,
  saved: SerializedDrawObject,
  anchored = false,
): Promise<DrawObject> {
  return hasFunction(state, 'deserializeDrawObject')
    ? state.deserializeDrawObject!(saved, anchored)
    : siglusDeserializeDrawObject(
        state as unknown as SiglusSaveSlotState<PlayerSave, HistoryPoint>,
        saved,
        anchored,
      );
}

function historyCapacityOf(state: SiglusSaveRestoreState): number {
  return hasFunction(state, 'historyCapacity')
    ? state.historyCapacity!()
    : siglusHistoryCapacity(state.game.config);
}

function syscomMenuFlagsOf(state: SiglusSaveRestoreState, menu: SyscomMenu): SyscomMenuFlags {
  return hasFunction(state, 'syscomMenuFlags')
    ? state.syscomMenuFlags!(menu)
    : readSyscomMenuFlags((state.syscomMenus ??= {}), state.game.config, menu);
}

function wipeDurationOf(state: SiglusSaveRestoreState, ms: number): number {
  return hasFunction(state, 'wipeDuration')
    ? state.wipeDuration!(ms)
    : siglusWipeDuration(state as unknown as SiglusWipePipelineState, ms);
}

function invalidateMainObjectsOf(state: SiglusSaveRestoreState): void {
  if (hasFunction(state, 'invalidateMainObjects')) state.invalidateMainObjects!();
  else siglusInvalidateMainObjects(state as unknown as SiglusObjectPropertiesState);
}

function applyScreenEffectsOf(state: SiglusSaveRestoreState): void {
  if (hasFunction(state, 'applyScreenEffects')) state.applyScreenEffects!();
  else siglusApplyScreenEffects(state as unknown as SiglusScreenEffectState);
}

function releaseUnusedObjectMoviesOf(state: SiglusSaveRestoreState): void {
  if (hasFunction(state, 'releaseUnusedObjectMovies')) state.releaseUnusedObjectMovies!();
  else siglusReleaseUnusedObjectMoviesLeaf(state as unknown as SiglusObjectMediaCommandsState);
}

function closeStaleObjectMoviesOf(state: SiglusSaveRestoreState): void {
  if (state.objectMovies?.size)
    siglusCloseObjectMoviesLeaf(state as unknown as SiglusObjectMediaCommandsState);
}

function stopFullscreenMovieOf(state: SiglusSaveRestoreState): void {
  if (hasFunction(state, 'stopMovie')) {
    try {
      state.stopMovie!();
    } catch {
      // A failed fullscreen movie teardown must not abort the save load.
    }
    return;
  }
  if (state.movies && typeof state.movies.close === 'function') {
    try {
      state.movies.close();
    } catch {
      // Best-effort teardown; the load still proceeds.
    }
    delete (state.root.dataset as Record<string, string | undefined>).movie;
  }
}

function startPcmEventSequenceOf(
  state: SiglusSaveRestoreState,
  slot: number,
  pcmchNo: number,
  entries: readonly {file: string; minTime: number; maxTime: number; probability: number}[],
  options: SiglusPcmEventOptions,
  loop: boolean,
): void {
  if (hasFunction(state, 'startPcmEventSequence'))
    state.startPcmEventSequence!(slot, pcmchNo, entries, options, loop);
  else
    startSiglusPcmEventSequenceLeaf(
      state as unknown as SiglusAudioDispatchState,
      slot,
      pcmchNo,
      entries,
      options,
      loop,
    );
}

function startPcmEventRandomOf(
  state: SiglusSaveRestoreState,
  slot: number,
  pcmchNo: number,
  entries: readonly {file: string; minTime: number; maxTime: number; probability: number}[],
  options: SiglusPcmEventOptions,
): void {
  if (hasFunction(state, 'startPcmEventRandom'))
    state.startPcmEventRandom!(slot, pcmchNo, entries, options);
  else
    startSiglusPcmEventRandomLeaf(
      state as unknown as SiglusAudioDispatchState,
      slot,
      pcmchNo,
      entries,
      options,
    );
}

async function restoreCastCostumesOf(
  state: SiglusSaveRestoreState,
  save: PlayerSave,
): Promise<void> {
  if (hasFunction(state, 'restoreCastCostumes')) await state.restoreCastCostumes!(save);
  else await siglusRestoreCastCostumesLeaf(state as unknown as SiglusSceneRunnerState, save);
}

export function siglusStartPlayTime(state: SiglusSaveRestoreState): number {
  if (state.playTimeStartedAt === undefined) {
    const stored = globalThis.localStorage?.getItem(state.game.saveKey + ':play-time');
    state.playTimeBase =
      stored && /^-?\d{1,19}$/.test(stored) ? BigInt.asIntN(64, BigInt(stored)) : 0n;
    state.playTimeStartedAt = Math.trunc(siglusRealNow(state as unknown as SiglusClockState));
  }
  return state.playTimeStartedAt;
}

export function siglusTotalPlayTime(state: SiglusSaveRestoreState): bigint {
  const startedAt = startPlayTimeOf(state);
  return BigInt.asIntN(
    64,
    state.playTimeBase +
      BigInt(Math.trunc(siglusRealNow(state as unknown as SiglusClockState)) - startedAt),
  );
}

export function siglusPersistPlayTime(state: SiglusSaveRestoreState): void {
  if (state.playTimeStartedAt === undefined) return;
  try {
    globalThis.localStorage?.setItem(
      state.game.saveKey + ':play-time',
      totalPlayTimeOf(state).toString(),
    );
  } catch (error) {
    console.warn('Could not save Siglus play time', error);
  }
}

export function siglusPersistOptions(state: SiglusSaveRestoreState): void {
  localStorage.setItem(
    state.game.saveKey + ':options',
    JSON.stringify({
      ...Object.fromEntries(state.options),
      globalExtraSwitches: Object.fromEntries(state.globalExtraSwitches),
      font: state.messageFont.name,
      fontBold: state.messageFont.bold,
      fontShadow: state.messageFont.shadow,
      fontShowProportional: state.messageFont.showProportional,
      fullscreen: state.screenSettings.fullscreen,
      screen: state.screenSettings,
      moviePlayer: state.moviePlayer,
      playback: state.playback,
      joypad: state.joypad.settings,
      filter: state.filterColor,
      voiceSpeedSwitches: state.voiceSpeedSwitches,
      voiceSpeedRate: state.voiceSpeedRate,
    }),
  );
}

/** A corrupt auxiliary record must not prevent opening the slot database. */
export function siglusReadLocalFlags(
  saveKey: string,
  read: Map<string, Set<number>>,
  system: Map<number, number>,
  gallery: Map<number, number>,
): void {
  for (const suffix of ['read', 'system', 'gallery']) {
    try {
      const raw = localStorage.getItem(saveKey + ':' + suffix);
      if (raw === null) continue;
      const rows: unknown = JSON.parse(raw);
      if (!Array.isArray(rows)) throw new Error('Invalid flag table');
      for (const pair of rows) {
        if (!Array.isArray(pair)) continue;
        const [key, value] = pair;
        if (suffix === 'read') {
          if (typeof key === 'string' && Array.isArray(value) && value.every(Number.isInteger))
            read.set(key, new Set(value));
        } else if (Number.isInteger(key) && Number.isFinite(value)) {
          (suffix === 'system' ? system : gallery).set(key, value);
        }
      }
    } catch {
      console.warn('Could not read Siglus flags', suffix);
    }
  }
}

export function siglusScheduleReadFlagsFlush(state: SiglusSaveRestoreState): void {
  state.readFlagsDirty = true;
  if (state.readFlagsTimer !== undefined) return;
  state.readFlagsTimer = setTimeout(() => {
    state.readFlagsTimer = undefined;
    siglusFlushReadFlags(state);
  }, 1500);
}

export function siglusFlushReadFlags(state: SiglusSaveRestoreState): void {
  if (state.readFlagsTimer !== undefined) {
    clearTimeout(state.readFlagsTimer);
    state.readFlagsTimer = undefined;
  }
  if (!state.readFlagsDirty) return;
  try {
    localStorage.setItem(
      state.game.saveKey + ':read',
      JSON.stringify(Array.from(state.readFlags, ([scene, flags]) => [scene, [...flags]])),
    );
    state.readFlagsDirty = false;
  } catch (error) {
    // Retain the dirty bit for the next page or disposal. Never spin on a full store.
    console.warn('Could not save Siglus read flags', error);
  }
}

export function siglusCaptureSave(
  state: SiglusSaveRestoreState,
  waitsForInput = true,
  includeHistory = true,
  commandResult = 0,
): PlayerSave {
  // Capture in the presenter-clock domain (pause-frozen): elapsed
  // values computed from event anchors must not include any span the
  // scene spent paused, matching the frozen WAAPI clocks.
  const now = siglusGameNow(state as unknown as SiglusClockState);
  const {background} = state.root.dataset;
  const bgmPlayback = state.audio.bgmCheckpoint();
  const savedHistory = includeHistory
    ? siglusSaveHistorySlice(state as unknown as SiglusSaveSlotState<PlayerSave, HistoryPoint>)
    : undefined;
  const history = savedHistory?.history;
  const historyPoints: [number, HistoryPoint][] = savedHistory?.historyPoints ?? [];
  // EXCALL partition (world pages 651/652, effect slots 65.*, btnsel pages
  // 651/652) lives outside the saved story slot: native load re-inits
  // G_excall (0x6321f0 -> 0x5bb740), the free leaf 0x5cb710 destroys the
  // EXCALL stage group, and EXCALL frame actions already exclude
  // themselves from this checkpoint (disc-124). A story save taken while
  // the system menu is up must not resurrect EXCALL stage state on load.
  const savedWorldEntries = state.worldsByPage?.size
    ? [...state.worldsByPage].filter(([page]) => page !== 651 && page !== 652)
    : [];
  const savedBtnSelEntries = state.btnSelItemsByPage?.size
    ? [...state.btnSelItemsByPage].filter(([page]) => page !== 651 && page !== 652)
    : [];
  const savedStageEffectEntries = [...state.stageEffects].filter(([key]) => !key.startsWith('65.'));
  return {
    version: 1,
    vm: state.vm.checkpoint(commandResult),
    stage: [...state.stageProperties],
    stageCostumesStored: true,
    message: state.display.saveMessage(),
    worlds: savedWorldEntries.length
      ? savedWorldEntries.map(
          ([page, worlds]) =>
            [
              page,
              worlds.map((w) => ({
                values: [...w.values],
                extra234: w.extra234,
                extra238: w.extra238,
                flags: [...w.flags],
                view240: w.view240,
                view244: w.view244,
                view24c: w.view24c,
                extraBc: w.extraBc,
                extraC4: w.extraC4,
                extra114: w.extra114,
                extra11c: w.extra11c,
                id0: w.id0,
                intEvents: (() => {
                  const out: NonNullable<SiglusWorldSave['intEvents']> = [];
                  for (const [k, ev] of w.intEvents) {
                    const elapsed = ev.savedElapsed ?? Math.max(0, now - ev.started);
                    if (ev.mode === 0 && elapsed + 1e-6 >= ev.duration + ev.delay) continue;
                    out.push([
                      k,
                      {
                        mode: ev.mode,
                        from: ev.from,
                        target: ev.target,
                        duration: ev.duration,
                        delay: ev.delay,
                        easing: ev.easing,
                        elapsed,
                      },
                    ]);
                  }
                  return out.length ? out : undefined;
                })(),
              })),
            ] as [number, SiglusWorldSave[]],
        )
      : undefined,
    btnSelItems: savedBtnSelEntries.length
      ? savedBtnSelEntries.map(
          ([page, items]) =>
            [
              page,
              items.map((item) => ({
                name: item.name,
                objects: item.objects?.size
                  ? [...item.objects].map(
                      ([id, obj]) =>
                        [id, serializeDrawObject(obj, now)] as [number, SerializedDrawObject],
                    )
                  : undefined,
              })),
            ] as [number, {name: string; objects?: [number, SerializedDrawObject][]}[]],
        )
      : undefined,
    messageFaces: state.messageFaces?.size
      ? [...state.messageFaces]
          .sort(([a], [b]) => a - b)
          .map(([window, faces]) => [
            window,
            [...faces]
              .sort(([a], [b]) => a - b)
              .map(([id, face]) => [id, serializeDrawObject(face, now)]),
          ])
      : undefined,
    messageObjects: state.messageObjects?.size
      ? [...state.messageObjects]
          .sort(([a], [b]) => a - b)
          .map(([window, objects]) => [
            window,
            [...objects]
              .sort(([a], [b]) => a - b)
              .map(([id, obj]) => [id, serializeDrawObject(obj, now)]),
          ])
      : undefined,
    backMessageObjects: state.backMessageObjects?.size
      ? [...state.backMessageObjects]
          .sort(([a], [b]) => a - b)
          .map(([window, objects]) => [
            window,
            [...objects]
              .sort(([a], [b]) => a - b)
              .map(([id, obj]) => [id, serializeDrawObject(obj, now)]),
          ])
      : undefined,
    messageOpenAnimations: state.messageOpenAnimations?.size
      ? [...state.messageOpenAnimations].map(([k, v]) => [k, {...v}])
      : undefined,
    messageCloseAnimations: state.messageCloseAnimations?.size
      ? [...state.messageCloseAnimations].map(([k, v]) => [k, {...v}])
      : undefined,
    background,
    bgm: bgmPlayback?.name,
    bgmPlayback,
    bgmLevel: state.audio.channelLevel('bgm'),
    pcmPlayback: state.audio.pcmCheckpoint(),
    voiceLevel: state.audio.channelLevel('voice'),
    seLevel: state.audio.channelLevel('se'),
    pcmLevel: state.audio.channelLevel('pcm'),
    cast: [...state.currentCast],
    castCostumes: [...state.currentCastCostumes],
    quakes: state.display.saveQuakes?.(),
    gans: state.display.saveGans(),
    movieEffects: state.display.saveMovieEffects(),
    rectangleEffects: state.display.saveRectangleEffects(),
    sceneCovered: state.display.sceneCovered || undefined,
    speed: state.speed === -1 ? 0 : state.speed,
    title: state.saveTitle,
    waitsForInput,
    history,
    historyNext: state.historyNext || undefined,
    historyPoints: history ? historyPoints : undefined,
    historyCurrentIndex: savedHistory?.historyCurrentIndex,
    // Native recorder counter [mgr+0x36c] at 0x65a95f/0x65a96d gates
    // MESSAGE_BACK_SAVE.INTERVAL; persist it so a JSON slot reload keeps
    // the same capture phase (also mirrored in controls for legacy readers).
    messageBackSaveCounter: state.messageBackSaveCounter,
    controls: {
      systemMenu: state.systemMenuEnabled,
      messageButtons: state.messageButtonsEnabled,
      disabledButtons: [...state.disabledMessageButtons],
      controlSkip: state.skipAllowed,
      skipUnread: state.skipUnreadOverride,
      messageAnimationsOff: state.scriptMessageAnimationsDisabled || undefined,
      localExtraSwitches: state.localExtraSwitches.size ? [...state.localExtraSwitches] : undefined,
      localExtraSwitchEnable: state.localExtraSwitchEnable.size
        ? [...state.localExtraSwitchEnable]
        : undefined,
      localExtraSwitchExist: state.localExtraSwitchExist.size
        ? [...state.localExtraSwitchExist]
        : undefined,
      localExtraModeValues: state.localExtraModeValues.size
        ? [...state.localExtraModeValues]
        : undefined,
      localExtraModeEnable: state.localExtraModeEnable.size
        ? [...state.localExtraModeEnable]
        : undefined,
      localExtraModeExist: state.localExtraModeExist.size
        ? [...state.localExtraModeExist]
        : undefined,
      scriptMsgBackDisabled: state.scriptMsgBackDisabled || undefined,
      scriptHistoryRecordingDisabled: state.scriptHistoryRecordingDisabled || undefined,
      scriptAutoSavePointDisabled: state.scriptAutoSavePointDisabled || undefined,
      messageBackSaveCounter: state.messageBackSaveCounter,
      shortcutDisabled: state.shortcutDisabled || undefined,
      syscomMenus: state.syscomMenus && {...state.syscomMenus},
      scriptHideMwndDisabled: state.scriptHideMwndDisabled || undefined,
      mwndBtnTouchEnabled: state.mwndBtnTouchEnabled,
      endMsgByKeyDisabled: state.endMsgByKeyDisabled || undefined,
      scriptMessageNowait: state.scriptMessageNowait || undefined,
      joypadModeOverride: state.joypadModeOverride === -1 ? undefined : state.joypadModeOverride,
      // Native 1.1.141.3 flag-block serializer 0x5a9470 copies these live
      // bytes into the save stream: scriptFlag10 +0x49a (read 0x5a96b4),
      // scriptAutoMode +0x355 (0x5a9564), msgAsyncMode +0x375 (0x5a9591),
      // skipTriggerArmed +0x378 (0x5a95af), scriptMwndOpenAnimeForce +0x37d
      // (0x5a95fa), mouseMoveByKeyDisabled +0x38d (0x5a9663), messageHidden
      // +0x37f (0x5a9618). The neighbouring waits (+0x358/+0x35c), the
      // one-shot async byte (+0x376) and keyWaitDisabled (+0x499) fall in
      // the gaps of that copy sequence and are NOT saved natively. The
      // same gaps hold in 1.1.137.0 (serializer 0x59c7e0) and 1.1.80.8
      // (serializer 0x625c50, -0x30 first block): scriptFlag96 (+0x495/
      // +0x48f), scriptFlag68/69/70 (+0x49d..+0x49f) and the cursor-hide
      // pair (+0x364/+0x368) are never copied either, so they are not
      // captured here (legacy blobs still restore them when present).
      scriptFlag10: state.scriptFlag10 || undefined,
      scriptAutoMode: state.scriptAutoMode || undefined,
      msgAsyncMode: state.msgAsyncMode || undefined,
      // MWND async byte +0x377 (read at 0x5a95a0 in 1.1.141.3, at 0x59c945
      // in 1.1.137.0, at +0x347 read 0x625db5 in 1.1.80.8): set by MWND
      // member 31, tested by the reveal gate, cleared at message clear.
      msgAsyncMode377: state.msgAsyncMode377 || undefined,
      scriptMwndOpenAnimeForce: state.scriptMwndOpenAnimeForce || undefined,
      mouseMoveByKeyDisabled: state.mouseMoveByKeyDisabled || undefined,
      skipTriggerArmed: state.skipTriggerArmed || undefined,
      messageHidden: state.messageHidden || undefined,
      mouseCursorNo: state.mouseCursorNo || undefined,
      scriptFont: state.scriptFont && {...state.scriptFont},
      scriptFlag30: state.scriptFlag30 || undefined,
      backButtonGroups: state.backButtonGroups.size ? [...state.backButtonGroups] : undefined,
      messageSpeedOverride: state.speed !== -1 ? state.speed : undefined,
      systemSkipDisabled: state.systemSkipDisabled || undefined,
      quakeStopped: state.quakeStopped || undefined,
      cgTableDisabled: state.cgTableDisabled || undefined,
      scriptKoeDontStopOn: state.scriptKoeDontStopOn || undefined,
      scriptKoeDontStopOff: state.scriptKoeDontStopOff || undefined,
      scriptBgmFade: state.scriptBgmFade || undefined,
      scriptMsgBackDispOff: state.scriptMsgBackDispOff || undefined,
      scriptMouseCursorForceHidden: state.scriptMouseCursorForceHidden || undefined,
      lastKoeNo: state.lastKoeNo >= 0 ? state.lastKoeNo : undefined,
      lastKoeChar: state.lastKoeNo >= 0 ? state.lastKoeChar : undefined,
      ...(state.activeKoeNo !== undefined &&
      (state.activeKoeNo !== -1 ||
        (state.activeKoeCharaNo ?? -1) !== -1 ||
        (state.activeKoeJitanFlag ?? 0) !== 0)
        ? {
            activeKoeNo: state.activeKoeNo | 0,
            activeKoeCharaNo: (state.activeKoeCharaNo ?? -1) | 0,
            activeKoeJitanFlag: (state.activeKoeJitanFlag ?? 0) | 0,
          }
        : {}),
    },
    mwndWindowOverrides: state.mwndWindowOverrides?.size
      ? [...state.mwndWindowOverrides].map(([k, v]) => [
          k,
          {
            ...(v.pos ? {pos: [v.pos[0], v.pos[1]] as [number, number]} : {}),
            ...(v.size ? {size: [v.size[0], v.size[1]] as [number, number]} : {}),
            ...(v.mojiCnt ? {mojiCnt: [v.mojiCnt[0], v.mojiCnt[1]] as [number, number]} : {}),
            ...(v.waku ? {waku: [...v.waku] as [number, number]} : {}),
            ...(v.layer !== undefined ? {layer: v.layer} : {}),
            ...(v.order !== undefined ? {order: v.order} : {}),
          },
        ])
      : undefined,
    stageObjects:
      state.objects[0]!.size || state.objects[1]!.size
        ? [
            [...state.objects[0]!]
              .filter(([id]) => !state.noSaveObjectIds.has(id) && objectPersistedOf(state, id))
              .sort(([a], [b]) => a - b)
              .map(([id, obj]) => [id, serializeDrawObject(obj, now)]),
            [...state.objects[1]!]
              .filter(([id]) => !state.noSaveObjectIds.has(id) && objectPersistedOf(state, id))
              .sort(([a], [b]) => a - b)
              .map(([id, obj]) => [id, serializeDrawObject(obj, now)]),
          ]
        : undefined,
    frameActions: captureFrameActionsOf(state, now),
    stageEffects: savedStageEffectEntries.length
      ? savedStageEffectEntries.map(([k, v]) => [k, [...v.props]] as [string, [number, number][]])
      : undefined,
    stageEffectEvents: (() => {
      const out: NonNullable<PlayerSave['stageEffectEvents']> = [];
      for (const [k, v] of state.stageEffects) {
        if (k.startsWith('65.')) continue;
        const evs: NonNullable<PlayerSave['stageEffectEvents']>[number][1] = [];
        for (const [prop, ev] of v.events) {
          const elapsed = Math.max(0, now - ev.started);
          if (ev.mode === 0 && elapsed + 1e-6 >= ev.duration + ev.delay) continue;
          evs.push([
            prop,
            {
              mode: ev.mode,
              from: ev.from,
              target: ev.target,
              duration: ev.duration,
              delay: ev.delay,
              easing: ev.easing,
              elapsed,
            },
          ]);
        }
        if (evs.length) out.push([k, evs]);
      }
      return out.length ? out : undefined;
    })(),
    maskEvents: (() => {
      const out: NonNullable<PlayerSave['maskEvents']> = [];
      for (const [k, ev] of state.maskEvents) {
        const elapsed = Math.max(0, now - ev.started);
        if (ev.mode === 0 && elapsed + 1e-6 >= ev.duration + ev.delay) continue;
        out.push([
          k,
          {
            mode: ev.mode,
            from: ev.from,
            target: ev.target,
            duration: ev.duration,
            delay: ev.delay,
            easing: ev.easing,
            elapsed,
          },
        ]);
      }
      return out.length ? out : undefined;
    })(),
    excallFlags: state.excallFlags.size ? [...state.excallFlags] : undefined,
    pcmEvents: state.pcmEvents.size
      ? [...state.pcmEvents].map(([slot, ev]) => [
          slot,
          {
            mode: ev.config.mode,
            pcmchNo: ev.config.pcmchNo,
            entries: ev.config.entries.map((e) => ({...e})),
            options: {...ev.config.options},
          },
        ])
      : undefined,
    namaeValues: state.namaeValues.size ? [...state.namaeValues] : undefined,
    namaeIds: state.namaeIds.size ? [...state.namaeIds] : undefined,
    messageFilterFiles: state.messageFilterFiles.size ? [...state.messageFilterFiles] : undefined,
    messageFrameFiles: state.messageFrameFiles.size ? [...state.messageFrameFiles] : undefined,
    messageButtonOffsets: state.messageButtonOffsets.size
      ? [...state.messageButtonOffsets].map(([k, v]) => [k, v.slice()])
      : undefined,
    objectMasks: (() => {
      const masks = state.display.saveObjectMasks();
      return masks.length ? masks : undefined;
    })(),
    messagePointerAction: state.messagePointerAction ? {...state.messagePointerAction} : undefined,
    appendDir: state.game.appendDir,
    appendName: state.game.appendName,
  };
}

// Validate the envelope before exposing a slot to menu code. Unknown versions
// must survive older players opening the same IndexedDB database.
function isSiglusSlot(value: unknown): value is PlayerSave {
  if (!value || typeof value !== 'object') return false;
  const slot = value as Partial<PlayerSave>;
  return (
    slot.version === 1 &&
    !!slot.vm &&
    typeof slot.vm === 'object' &&
    !Array.isArray(slot.vm) &&
    !!slot.message &&
    typeof slot.message === 'object' &&
    !Array.isArray(slot.message) &&
    Array.isArray(slot.stage) &&
    Array.isArray(slot.cast)
  );
}

export async function siglusOpenSaveStore(state: SiglusSaveRestoreState): Promise<void> {
  const store = await IndexedDbStore.open([state.game.saveKey, 'slots']);
  if (state.controller.signal.aborted) {
    store.close();
    state.controller.signal.throwIfAborted();
  }
  state.saveStore = store;
  const {saveKey} = state.game;
  const encoder = new TextEncoder();
  const legacySlots = new Map<string, Uint8Array>();
  const migratedKeys: string[] = [];
  for (const suffix of ['saves', 'quick-saves', 'slot']) {
    const key = saveKey + ':' + suffix;
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) continue;
      const parsed: unknown = JSON.parse(raw);
      const entries = suffix === 'slot' ? [[0, parsed]] : parsed;
      if (!Array.isArray(entries)) throw new Error('Invalid legacy slot list');
      let complete = true;
      for (const pair of entries) {
        if (
          !Array.isArray(pair) ||
          !Number.isSafeInteger(pair[0]) ||
          pair[0] < 0 ||
          !isSiglusSlot(pair[1])
        ) {
          complete = false;
          continue;
        }
        const record = (suffix === 'quick-saves' ? 'quick-saves:' : 'saves:') + pair[0];
        if (!legacySlots.has(record))
          legacySlots.set(record, encoder.encode(JSON.stringify(pair[1])));
        else complete = false;
      }
      if (complete) migratedKeys.push(key);
      else console.warn('Retained incomplete Siglus save data', suffix);
    } catch (error) {
      console.warn('Could not read legacy Siglus save data', suffix, error);
    }
  }
  if (legacySlots.size || migratedKeys.length) {
    // Never replace a newer slot with a legacy copy. Retain the original
    // whenever any record could not be migrated or the transaction failed.
    let complete = true;
    try {
      await store.update((records) => {
        if (records.has('migrated')) {
          complete = false;
          return;
        }
        for (const [key, bytes] of legacySlots) {
          if (records.has(key)) complete = false;
          else records.set(key, bytes);
        }
        records.set('migrated', new Uint8Array());
      });
    } catch (error) {
      complete = false;
      console.warn('Could not migrate Siglus slots, keeping legacy data for retry', error);
    }
    if (complete)
      for (const key of migratedKeys) {
        try {
          localStorage.removeItem(key);
        } catch (error) {
          console.warn('Could not remove migrated Siglus save data', error);
        }
      }
  }
  siglusReadSaveSlots(state, await store.snapshot());
}

/** Decode a snapshot independently of the storage backend. */
export function siglusReadSaveSlots(
  state: SiglusSaveRestoreState,
  records: ReadonlyMap<string, Uint8Array>,
): void {
  const decoder = new TextDecoder('utf-8', {fatal: true});
  for (const [key, value] of records) {
    const match = /^(saves|quick-saves|end-saves):(\d+)$/.exec(key);
    if (!match) continue;
    try {
      const save: unknown = JSON.parse(decoder.decode(value));
      if (!isSiglusSlot(save)) throw new Error('Invalid or unsupported Siglus save');
      const target =
        match[1] === 'saves'
          ? state.saves
          : match[1] === 'quick-saves'
            ? state.quickSaves
            : state.endSaves;
      target.set(Number(match[2]), save);
      state.unreadableSlots?.delete(key);
    } catch {
      (state.unreadableSlots ??= new Set()).add(key);
      console.warn('Skipping unreadable Siglus slot', key);
    }
  }
}

export function siglusWriteSlot(
  state: SiglusSaveRestoreState,
  slots: Map<number, PlayerSave>,
  slot: number,
  save: PlayerSave,
): Promise<void> {
  const changes: SiglusSlotChange<PlayerSave>[] = [[slots, slot, save]];
  return hasFunction(state, 'updateSlots')
    ? state.updateSlots!(changes)
    : siglusUpdateSlots(state, changes);
}

export async function siglusUpdateSlots(
  state: SiglusSaveRestoreState,
  changes: SiglusSlotChange<PlayerSave>[],
): Promise<void> {
  // One transaction even when a swap crosses regular, quick or end saves.
  // Publish the in-memory changes only after both records commit.
  const encoder = new TextEncoder();
  const stored = changes.map(([slots, slot, save]) => {
    const kind =
      slots === state.saves ? 'saves:' : slots === state.quickSaves ? 'quick-saves:' : 'end-saves:';
    return [kind + slot, save ? encoder.encode(JSON.stringify(save)) : undefined] as const;
  });
  await state.saveStore!.update((records) => {
    for (const [key, value] of stored) {
      // An unreadable slot looks empty to the script. Preserve its original
      // bytes atomically even when an automatic quicksave reuses the index.
      if (state.unreadableSlots?.has(key) && records.has(key)) {
        let index = 0;
        while (records.has(`recovery:${key}:${index}`)) index++;
        records.set(`recovery:${key}:${index}`, records.get(key)!);
      }
      if (value) records.set(key, value);
      else records.delete(key);
    }
  });
  for (const [key] of stored) state.unreadableSlots?.delete(key);
  for (const [slots, slot, save] of changes) {
    if (save) slots.set(slot, save);
    else slots.delete(slot);
  }
}

export function siglusLoadSave(state: SiglusSaveRestoreState, save: PlayerSave): never {
  const restore = hasFunction(state, 'restoreSave')
    ? () => state.restoreSave!(save)
    : () => siglusRestoreSave(state, save);
  return state.vm.requestLoad(save.vm, restore);
}

export async function siglusRestoreSave(
  state: SiglusSaveRestoreState,
  save: PlayerSave,
): Promise<void> {
  state.display.clearPreloadedMovie?.();
  // Native 0x565100 case 1 -> 0x5daf30 stops the active fullscreen movie;
  // a load replaces playback (0x6321f0 reinit), so the old media graph must
  // not outlive the restored page.
  stopFullscreenMovieOf(state);
  state.skip = false;
  state.readSkipEnabled = false;
  state.autoSkipEnabled = false;
  state.autoEnabled = false;
  // Native 0x6321f0 -> 0x5bb740: game load/reset reinitializes G_excall and modal state.
  await state.releaseSystemObjects?.();
  closeStaleObjectMoviesOf(state);
  state.display.clearEdits?.();
  if (state.selectionSaves) state.selectionSaves.length = 0;
  state.stagedSelectionSave = undefined;
  state.activeGroups.clear();
  state.cancelGroups.clear();
  state.groupCancelSe?.clear();
  state.decisions.clear();
  state.lastGroupResults?.clear();
  state.lastGroupActions?.clear();
  state.groupHitNos?.clear();
  state.groupPushedNos?.clear();
  // Native load reinit (0x6321f0 -> 0x5bb740) zeroes the per-group
  // order/layer/cancel_priority fields (+0x124/+0x128/+0x12c, init writes
  // at 0x567eac/0x567eb6/0x567ec0); they are not in the save stream, so a
  // load clears any live groupProps instead of leaking them across.
  state.groupProps?.clear();
  state.display.syncObjectButtonGroups(state.activeGroups);
  state.timeStopped = false;
  state.userMessageHidden = false;
  // Native flag block +0x37f (copied at 0x5a9618): the script-hidden
  // message state survives a load; the user toggle above does not.
  state.messageHidden = save.controls?.messageHidden ?? false;
  state.systemSkipDisabled = save.controls?.systemSkipDisabled ?? false;
  state.quakeStopped = save.controls?.quakeStopped ?? false;
  state.display.setScenePaused(false);
  state.display.setMessageDisplayed(!state.messageHidden && !state.userMessageHidden);
  state.display.stage.style.cursor = '';
  state.savePoint = save;
  state.sceneCounters.clear();
  state.clearDayObjects?.();
  if (save.vm.frames.at(-1)?.scene === '__sys_day_change') state.beginDayObjects?.();
  const savedHistory = save.history ?? [];
  const historyStart = Math.max(0, savedHistory.length - historyCapacityOf(state));
  state.backlog.splice(0, state.backlog.length, ...savedHistory.slice(historyStart));
  state.historyNext = save.historyNext ?? false;
  // Legacy slots lack an index. Only an ordinary page pause could have
  // been on the last saved row, never a continuation or a script save.
  const currentIndex =
    save.historyCurrentIndex ??
    (save.messagePause || save.waitsForInput === false ? -1 : save.historyPoints?.at(-1)?.[0]);
  state.msgbackCurrentPoint = undefined;
  for (const [index, point] of save.historyPoints ?? []) {
    const entry = state.backlog[index - historyStart];
    if (entry) {
      state.historyPoints.set(entry, point);
      if (index === currentIndex) state.msgbackCurrentPoint = point;
    }
  }
  state.pageVoices = [...(save.messagePause?.voices ?? [])];
  state.voiceAutoWaitBypassWindow = undefined;
  state.pageReadFlags = [...(save.messagePause?.readFlags ?? [])];
  state.revealWholePage = false;
  state.systemMenuEnabled = save.controls?.systemMenu ?? true;
  state.messageButtonsEnabled = save.controls?.messageButtons ?? true;
  state.disabledMessageButtons.clear();
  for (const id of save.controls?.disabledButtons ?? []) state.disabledMessageButtons.add(id);
  state.skipAllowed = save.controls?.controlSkip ?? true;
  state.skipUnreadOverride = save.controls?.skipUnread;
  state.joypadModeOverride = save.controls?.joypadModeOverride ?? -1;
  // Gap byte +0x495 (+0x48f in 1.1.137.0): never copied by the flag-block
  // serializer, so a load leaves the live value untouched unless a legacy
  // web blob carries the field.
  if (save.controls?.scriptFlag96 !== undefined) state.scriptFlag96 = save.controls.scriptFlag96;
  state.scriptFlag10 = save.controls?.scriptFlag10 ?? false;
  state.mouseMoveByKeyDisabled = save.controls?.mouseMoveByKeyDisabled ?? false;
  state.mouseCursorNo = save.controls?.mouseCursorNo ?? 0;
  if (state.scriptFont || save.controls?.scriptFont) {
    state.scriptFont = save.controls?.scriptFont && {...save.controls.scriptFont};
    state.applyMessageFont?.();
  }
  state.backButtonGroups.clear();
  for (const [group, cancel] of save.controls?.backButtonGroups ?? [])
    state.backButtonGroups.set(group, cancel);
  state.scriptMessageAnimationsDisabled = save.controls?.messageAnimationsOff ?? false;
  state.scriptMsgBackDisabled = save.controls?.scriptMsgBackDisabled ?? false;
  state.scriptHistoryRecordingDisabled = save.controls?.scriptHistoryRecordingDisabled ?? false;
  state.scriptAutoSavePointDisabled = save.controls?.scriptAutoSavePointDisabled ?? false;
  {
    const counter = save.messageBackSaveCounter ?? save.controls?.messageBackSaveCounter;
    if (counter !== undefined) state.messageBackSaveCounter = counter | 0;
  }
  state.shortcutDisabled = save.controls?.shortcutDisabled ?? false;
  state.syscomMenus = save.controls?.syscomMenus && {...save.controls.syscomMenus};
  for (const [menu, legacy] of [
    ['HIDE_MWND', save.controls?.hideMwndEnabled],
    ['MSG_BACK', save.controls?.msgBackEnabled],
    ['SAVE', save.controls?.save],
    ['LOAD', save.controls?.load],
  ] as const) {
    if (!state.syscomMenus?.[menu] && legacy !== undefined) {
      const [exists] = syscomMenuFlagsOf(state, menu);
      state.syscomMenus = {...state.syscomMenus, [menu]: [exists, legacy]};
    }
  }
  if (!state.syscomMenus?.RETURN_SEL && save.controls?.selectionReturnFlags) {
    const [enabled, exists] = save.controls.selectionReturnFlags;
    state.syscomMenus = {...state.syscomMenus, RETURN_SEL: [exists, enabled]};
  }
  if (!state.syscomMenus?.RETURN_MENU && save.controls?.returnMenu) {
    const [enabled, visible] = save.controls.returnMenu;
    state.syscomMenus = {...state.syscomMenus, RETURN_MENU: [visible, enabled]};
  }
  state.lastKoeNo = save.controls?.lastKoeNo ?? -1;
  state.lastKoeChar = save.controls?.lastKoeChar ?? -1;
  state.activeKoeNo = save.controls?.activeKoeNo ?? -1;
  state.activeKoeCharaNo = save.controls?.activeKoeCharaNo ?? -1;
  state.activeKoeJitanFlag = save.controls?.activeKoeJitanFlag ?? 0;
  state.scriptHideMwndDisabled = save.controls?.scriptHideMwndDisabled ?? false;
  state.mwndBtnTouchEnabled = save.controls?.mwndBtnTouchEnabled ?? true;
  state.endMsgByKeyDisabled = save.controls?.endMsgByKeyDisabled ?? false;
  state.scriptMessageNowait = save.controls?.scriptMessageNowait ?? false;
  state.cgTableDisabled = save.controls?.cgTableDisabled ?? false;
  state.scriptKoeDontStopOn = save.controls?.scriptKoeDontStopOn ?? false;
  state.scriptKoeDontStopOff = save.controls?.scriptKoeDontStopOff ?? false;
  state.scriptBgmFade = save.controls?.scriptBgmFade ?? false;
  state.scriptMsgBackDispOff = save.controls?.scriptMsgBackDispOff ?? false;
  state.scriptFlag30 = save.controls?.scriptFlag30 ?? false;
  // Gap bytes +0x49d..+0x49f and +0x364/+0x368: outside the serializer
  // copy sequence in every revision, so legacy values restore only when
  // present; otherwise the live bytes survive the load untouched.
  if (save.controls?.scriptFlag68 !== undefined) state.scriptFlag68 = save.controls.scriptFlag68;
  if (save.controls?.scriptFlag69 !== undefined) state.scriptFlag69 = save.controls.scriptFlag69;
  if (save.controls?.scriptFlag70 !== undefined) state.scriptFlag70 = save.controls.scriptFlag70;
  if (save.controls?.scriptMouseCursorHideOnoff !== undefined)
    state.scriptMouseCursorHideOnoff = save.controls.scriptMouseCursorHideOnoff;
  if (save.controls?.scriptMouseCursorHideTime !== undefined)
    state.scriptMouseCursorHideTime = save.controls.scriptMouseCursorHideTime;
  state.scriptMouseCursorForceHidden = save.controls?.scriptMouseCursorForceHidden ?? false;
  state.mwndWindowOverrides?.clear();
  for (const [win, ov] of save.mwndWindowOverrides ?? []) {
    state.mwndWindowOverrides?.set(win, {
      ...(ov.pos ? {pos: [ov.pos[0], ov.pos[1]] as [number, number]} : {}),
      ...(ov.size ? {size: [ov.size[0], ov.size[1]] as [number, number]} : {}),
      ...(ov.mojiCnt ? {mojiCnt: [ov.mojiCnt[0], ov.mojiCnt[1]] as [number, number]} : {}),
      ...(ov.waku ? {waku: [...ov.waku] as [number, number]} : {}),
      ...(ov.layer !== undefined ? {layer: ov.layer} : {}),
      ...(ov.order !== undefined ? {order: ov.order} : {}),
    });
  }
  // Native flag block 0x5a9470 copies +0x355/+0x375/+0x378/+0x37d (reads
  // at 0x5a9564/0x5a9591/0x5a95af/0x5a95fa), so the armed trigger, async
  // mode, script auto mode and the MWND-open-animation force all restore
  // from the blob. The fired trigger (+0x1a5, cleared at every message
  // clear 0x554294) is transient and resets. The one-shot async byte
  // (+0x376), the auto waits (+0x358/+0x35c) and keyWaitDisabled (+0x499)
  // fall in the gaps of the native copy sequence: a load leaves the live
  // values untouched (a fresh player already holds the init defaults).
  state.skipTriggerArmed = save.controls?.skipTriggerArmed ?? false;
  state.skipTriggerFired = false;
  state.msgAsyncMode = save.controls?.msgAsyncMode ?? false;
  // MWND async byte +0x377 (copied at 0x5a95a0 / 0x59c945 / +0x347 at
  // 0x625db5): restored from the blob like msgAsyncMode.
  state.msgAsyncMode377 = save.controls?.msgAsyncMode377 ?? false;
  state.scriptAutoMode = save.controls?.scriptAutoMode ?? false;
  state.scriptMwndOpenAnimeForce = save.controls?.scriptMwndOpenAnimeForce ?? false;
  state.localExtraSwitches.clear();
  for (const [index, value] of save.controls?.localExtraSwitches ?? [])
    state.localExtraSwitches.set(index, value);
  state.localExtraSwitchEnable.clear();
  for (const [index, value] of save.controls?.localExtraSwitchEnable ?? [])
    state.localExtraSwitchEnable.set(index, value);
  state.localExtraSwitchExist.clear();
  for (const [index, value] of save.controls?.localExtraSwitchExist ?? [])
    state.localExtraSwitchExist.set(index, value);
  state.localExtraModeValues.clear();
  for (const [index, value] of save.controls?.localExtraModeValues ?? [])
    state.localExtraModeValues.set(index, value);
  state.localExtraModeEnable.clear();
  for (const [index, value] of save.controls?.localExtraModeEnable ?? [])
    state.localExtraModeEnable.set(index, value);
  state.localExtraModeExist.clear();
  for (const [index, value] of save.controls?.localExtraModeExist ?? [])
    state.localExtraModeExist.set(index, value);
  state.excallFlags.clear();
  state.excallFlagSize = undefined;
  for (const [slot, val] of save.excallFlags ?? []) state.excallFlags.set(slot, val);
  // One restore instant for every rebased event clock below, read in
  // the presenter-clock domain so paused spans stay excluded.
  const restoreNow = siglusGameNow(state as unknown as SiglusClockState);
  (state.worldsByPage ??= new Map()).clear();
  for (const [page, worlds] of save.worlds ?? []) {
    // EXCALL world pages (651/652) are outside the story slot: a legacy
    // blob carrying them must not resurrect EXCALL worlds after the
    // load-time G_excall reinit already freed the partition.
    if (page === 651 || page === 652) continue;
    const restored: SiglusWorld[] = [];
    for (const w of worlds) {
      restored.push({
        ...w,
        values: [...w.values],
        flags: [...w.flags],
        intEvents: new Map(
          (w.intEvents ?? []).map(([k, ev]) => {
            const started = restoreNow - ev.elapsed;
            return [
              k,
              {
                mode: ev.mode,
                from: ev.from,
                target: ev.target,
                duration: ev.duration,
                delay: ev.delay,
                easing: ev.easing,
                started,
                // Native 0x5d3d40 expires only mode 0 (latch -1 at 0x5d3d70);
                // perpetual world events get the same Infinity deadline as
                // object intEvents and mask events on restore.
                endAt: ev.mode === 0 ? started + Math.max(0, ev.duration + ev.delay) : Infinity,
              },
            ] as [string, ObjectIntEvent];
          }),
        ),
      });
    }
    state.worldsByPage.set(page, restored);
  }
  (state.btnSelItemsByPage ??= new Map()).clear();
  for (const [page, items] of save.btnSelItems ?? []) {
    if (page === 651 || page === 652) continue;
    const restored: {name: string; objects?: Map<number, DrawObject>}[] = [];
    for (const item of items) {
      restored.push({
        name: item.name,
        objects: item.objects
          ? new Map(
              await Promise.all(
                item.objects.map(
                  async ([id, obj]) =>
                    [id, await deserializeDrawObjectOf(state, obj, page !== 37)] as [
                      number,
                      DrawObject,
                    ],
                ),
              ),
            )
          : undefined,
      });
    }
    state.btnSelItemsByPage.set(page, restored);
  }
  state.namaeValues.clear();
  for (const [slot, val] of save.namaeValues ?? []) state.namaeValues.set(slot, val);
  state.namaeIds.clear();
  for (const [key, id] of save.namaeIds ?? []) state.namaeIds.set(key, id);
  state.messageFilterFiles.clear();
  state.display.clearMessageFilterFiles();
  for (const [mwIdx, file] of save.messageFilterFiles ?? []) {
    state.messageFilterFiles.set(mwIdx, file);
    await state.display.setMessageFilterFile(mwIdx, file);
  }
  state.messageFrameFiles.clear();
  state.display.clearMessageFrameFiles();
  for (const [mwIdx, file] of save.messageFrameFiles ?? []) {
    state.messageFrameFiles.set(mwIdx, file);
    await state.display.setMessageFrameFile(mwIdx, file);
  }
  const savedOffsets = new Map(save.messageButtonOffsets);
  const offsetKeys = new Set([...state.messageButtonOffsets.keys(), ...savedOffsets.keys()]);
  state.messageButtonOffsets.clear();
  for (const key of offsetKeys) {
    const offsets = savedOffsets.get(key);
    if (offsets) state.messageButtonOffsets.set(key, offsets.slice());
    const [mwStr, btnStr, axisStr] = key.split('.');
    const axis = Number(axisStr) === 54 ? 'x' : 'y';
    state.display.offsetMessageButton(
      Number(mwStr),
      Number(btnStr),
      axis,
      offsets?.reduce((sum, v) => sum + v, 0) ?? 0,
      undefined,
      'rep',
    );
  }
  await state.display.restoreObjectMasks(save.objectMasks);
  // Native event reset leaf 0x607130 drops the old tickers without fading an
  // unrelated SE; 0x6f28b0 releases the old sound player branch right after.
  for (const active of state.pcmEvents.values()) active.cancel(false);
  state.pcmEvents.clear();
  state.frameActions.clear();
  state.frameActionCounters.clear();
  for (const {elapsed, counter, ...action} of save.frameActions ?? []) {
    const key = action.path.join('.');
    state.frameActions.set(key, {...action, started: restoreNow - elapsed, modalFront: false});
    if (counter) {
      state.frameActionCounters.set(key, {
        ...counter,
        start: restoreNow + counter.start,
        pausedAt: counter.pausedAt === undefined ? undefined : restoreNow + counter.pausedAt,
        range: counter.range && {...counter.range},
      });
    }
  }
  state.pendingButtonCalls.length = 0;
  state.messagePointerAction = save.messagePointerAction
    ? {...save.messagePointerAction}
    : undefined;
  state.messagePointerChanged = false;
  state.maskEvents.clear();
  for (const [key, savedEv] of save.maskEvents ?? []) {
    const started = restoreNow - savedEv.elapsed;
    const ev: ObjectIntEvent = {
      mode: savedEv.mode,
      from: savedEv.from,
      target: savedEv.target,
      duration: savedEv.duration,
      delay: savedEv.delay,
      easing: savedEv.easing,
      started,
      endAt: savedEv.mode === 0 ? started + savedEv.duration + savedEv.delay : Infinity,
    };
    state.maskEvents.set(key, ev);
    const dot = key.lastIndexOf('.');
    const slot = Number(key.slice(0, dot));
    const axis = key.slice(dot + 1) as 'x' | 'y';
    if (Number.isInteger(slot) && (axis === 'x' || axis === 'y')) {
      state.display.setObjectMaskEvent?.(slot, axis, ev);
    }
  }
  state.stageEffects.clear();
  const savedEffectEvents = new Map(save.stageEffectEvents ?? []);
  for (const [key, entries] of save.stageEffects ?? []) {
    if (key.startsWith('65.')) continue;
    const props = new Map(entries);
    const events = new Map<number, ObjectIntEvent>();
    for (const [prop, savedEv] of savedEffectEvents.get(key) ?? []) {
      const started = restoreNow - savedEv.elapsed;
      events.set(prop, {
        mode: savedEv.mode,
        from: savedEv.from,
        target: savedEv.target,
        duration: savedEv.duration,
        delay: savedEv.delay,
        easing: savedEv.easing,
        started,
        endAt: savedEv.mode === 0 ? started + savedEv.duration + savedEv.delay : Infinity,
      });
    }
    state.stageEffects.set(key, {props, events});
  }
  applyScreenEffectsOf(state);
  state.display.finishWipe();
  state.pendingWipe = undefined;
  // A load replaces the running frames, so the pre-load wipe/system/tick
  // nesting must not leak into the restored story: the orphaned wipe run
  // only resets wipeKeyWaitMode while it is still the pending run
  // (wipe-pipeline.ts), which the clear above defeats, and the native
  // wait_wipe leaf 0x6b3800 (mode test 0x6b386b / cmp 1 0x6b3874 / config
  // byte [cfg+0x196] 0x6b3883) reads -1 as "fall through to the config
  // skip-wipe byte". The system-call depth and frame-action tick guard
  // are likewise re-initialized with the EXCALL/modal state on load
  // (0x6321f0 -> 0x5bb740), alongside the skip/async resets above.
  state.wipeKeyWaitMode = -1;
  state.systemCallDepth = 0;
  state.tickingFrameActions = false;
  state.objects[0]!.clear();
  state.objects[1]!.clear();
  if (save.stageObjects) {
    for (const [id, savedObj] of save.stageObjects[0]) {
      state.objects[0]!.set(id, await deserializeDrawObjectOf(state, savedObj, true));
    }
    for (const [id, savedObj] of save.stageObjects[1]) {
      state.objects[1]!.set(id, await deserializeDrawObjectOf(state, savedObj, false));
    }
    invalidateMainObjectsOf(state);
  }
  state.messageObjects?.clear();
  for (const [window, savedObjects] of save.messageObjects ?? []) {
    const objs = new Map<number, DrawObject>();
    for (const [id, obj] of savedObjects)
      objs.set(id, await deserializeDrawObjectOf(state, obj, true));
    state.messageObjects?.set(window, objs);
  }
  state.backMessageObjects?.clear();
  for (const [window, savedObjects] of save.backMessageObjects ?? []) {
    const objects = new Map<number, DrawObject>();
    for (const [id, obj] of savedObjects)
      objects.set(id, await deserializeDrawObjectOf(state, obj, false));
    (state.backMessageObjects ??= new Map()).set(window, objects);
  }
  state.messageOpenAnimations?.clear();
  for (const [window, cfg] of save.messageOpenAnimations ?? []) {
    state.messageOpenAnimations?.set(window, {...cfg});
  }
  state.messageCloseAnimations?.clear();
  for (const [window, cfg] of save.messageCloseAnimations ?? []) {
    state.messageCloseAnimations?.set(window, {...cfg});
  }
  state.audio.resetPlayback();
  if (state.pendingLoadSound) {
    state.pendingLoadSound = false;
    void state.playSystemSound?.(5);
  }
  // resetPlayback clears C_sound_player::release branch state (0x6f28b0),
  // including the script-fade byte; re-apply the restored flag before BGM
  // reopens so script.start_bgm_fade continuity survives save/load and
  // SCENE BACK jumps.
  state.audio.setScriptBgmFade?.(state.scriptBgmFade);
  // A load replaces the running frames: cancel every pre-load quake
  // animation now (the saved quakes are rebuilt after the restored
  // page mounts) so no stale waveform shakes the incoming page or
  // resurrects in the GL frame clock during the load transition.
  state.display.clearQuakes?.();
  state.display.endEffect();
  state.stageProperties.clear();
  for (const [key, value] of save.stage) state.stageProperties.set(key, value);
  await restoreCastCostumesOf(state, save);
  state.pendingBackground = undefined;
  state.stagedBackground = undefined;
  const loadWipeDuration = state.pendingLoadWipe
    ? wipeDurationOf(state, parseLoadWipeConfig(state.game.config).time)
    : 0;
  state.pendingLoadWipe = false;
  if (save.background) {
    await state.display.setBackground(
      save.background,
      loadWipeDuration,
      undefined,
      false,
      save.sceneCovered,
    );
  } else {
    // A checkpoint can have an empty object page, even if the current scene does not.
    await state.display.show(orderedObjects(state.objects[0]!, true), loadWipeDuration, (button) =>
      state.choose?.(button),
    );
    state.objectsDirty = false;
    state.objectMoves = undefined;
  }
  await state.cast?.(save.cast, -1, save.castCostumes);
  await state.display.loadStageEffects(
    save.gans ?? (save.gan ? [save.gan] : []),
    save.movieEffects ?? [],
    save.rectangleEffects ?? [],
  );
  // Rebuild the saved quakes on the restored page (cleared above
  // with the other pre-load effects): a checkpoint taken mid-quake
  // resumes the same waveform phase, and a checkpoint without
  // quakes settles to identity.
  state.display.restoreQuakes?.(save.quakes);
  const music = save.bgmPlayback ?? (save.bgm ? {name: save.bgm, loop: true} : undefined);
  await state.audio.restoreBgm(music, save.bgmLevel);
  state.audio.setChannelLevel('voice', save.voiceLevel ?? 255, 0);
  state.audio.setChannelLevel('se', save.seLevel ?? 255, 0);
  // Legacy blobs carry no root-43 pcm level; resetPlayback already
  // dropped the stale channel level, so only newer captures re-apply it.
  if (save.pcmLevel !== undefined) state.audio.setChannelLevel('pcm', save.pcmLevel, 0);
  await state.audio.restorePcm(save.pcmPlayback ?? []);
  for (const [slot, ev] of save.pcmEvents ?? []) {
    if (ev.mode === 'oneshot' || ev.mode === 'loop') {
      startPcmEventSequenceOf(state, slot, ev.pcmchNo, ev.entries, ev.options, ev.mode === 'loop');
    } else {
      startPcmEventRandomOf(state, slot, ev.pcmchNo, ev.entries, ev.options);
    }
  }
  state.speed = save.controls?.messageSpeedOverride ?? (save.speed || -1);
  state.saveTitle = save.title ?? '';
  state.messageFaces.clear();
  for (const [window, savedFaces] of save.messageFaces ?? []) {
    const faces = new Map<number, DrawObject>();
    for (const [id, face] of savedFaces)
      faces.set(id, await deserializeDrawObjectOf(state, face, true));
    state.messageFaces.set(window, faces);
  }
  // The old message pages can keep decoders alive until both maps are replaced.
  releaseUnusedObjectMoviesOf(state);
  const waitsForInput = save.waitsForInput ?? true;
  if (waitsForInput) {
    const message = save.message;
    const faceCostume = message.face
      ? (message.faceCostume ?? (await state.spriteCostume?.(message.face, 0, 1)))
      : undefined;
    await state.display.loadMessage({...message, faceCostume});
    const faces = state.messageFaces.get(message.index);
    if (faces?.size) await state.display.showMessageFaces(orderedObjects(faces));
    state.pageCharacters = save.message.text.reduce(
      (count, {text, emoji}) =>
        count + (emoji ? 1 : Array.from(text.replaceAll('\n', '')).length),
      0,
    );
    state.pageAlreadyRead =
      !save.messagePause ||
      (state.pageReadFlags.length > 0 &&
        state.pageReadFlags.every(({scene, flag}) => state.readFlags.get(scene)?.has(flag)));
  } else {
    state.display.closeMessage();
    // Re-select the saved window even for legacy blobs without a WAKU
    // override: the live receiver may point at a different window, and the
    // saved message text/colors/pen context belongs to message.index.
    state.display.selectMessageWindow?.(save.message.index);
    state.display.restoreMessageTextColors(save.message.textColors);
    state.display.repPosition(...(save.message.position ?? [0, 0]));
    state.display.setMessageSlide(save.message.slideTime);
    // The non-waiting close path skips loadMessage; still restore the MWND
    // pen/layer context (op84 pen offset 0x554c3c, op86 layer tuple 0x554dd8
    // stored at +0xe8/+0xec and +0x194..+0x1a0) so a subsequent page resumes
    // the saved layout.
    if (save.message.penOffset) {
      if (typeof state.display.setMwndPenOffset === 'function')
        state.display.setMwndPenOffset(save.message.penOffset.x, save.message.penOffset.y);
      else
        (state.display as unknown as {mwndPenOffset?: {x: number; y: number}}).mwndPenOffset = {
          ...save.message.penOffset,
        };
    }
    if (save.message.layerTuple) {
      if (typeof state.display.setMwndLayerTuple === 'function') {
        state.display.setMwndLayerTuple(save.message.layerTuple.values);
        if (!save.message.layerTuple.enabled) state.display.clearMwndLayerTupleFlag?.();
      } else
        (
          state.display as unknown as {
            mwndLayerTuple?: {values: number[]; enabled: boolean};
          }
        ).mwndLayerTuple = {
          values: [...save.message.layerTuple.values],
          enabled: Boolean(save.message.layerTuple.enabled),
        };
    }
  }
  const waku = state.mwndWindowOverrides?.get(state.display.messageWindow)?.waku;
  if (waku) state.display.setMessageWakus(state.display.messageWindow, ...waku);
  state.pendingText = waitsForInput;
  state.messageObjectsDirty = true;
  const loadAfter = state.game.config.get('LOAD_AFTER_CALL');
  if (loadAfter) {
    const [, scene, entry] = loadAfter.split('"');
    if (scene) {
      const label = entry?.replace(/^\s*,\s*/, '').trim();
      await state.vm.callScene(scene, Number(label || 0));
    }
  }
  await state.renderObjects?.();
  await state.renderMessageObjects?.();
  state.savePoint = {...save, vm: state.vm.checkpoint()};
  state.root.dataset.loaded = 'true';
  if (waitsForInput) {
    state.root.dataset.page = String(++state.pages);
    state.tracePage?.();
    await state.waitAtPage?.();
    if (!save.messagePause) {
      siglusFinishPageWait(state as unknown as SiglusSceneRunnerState, save.message.index);
    }
  }
  state.pendingText = Boolean(save.messagePause);
}
