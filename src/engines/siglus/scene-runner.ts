import {scheduleFrameDeadline} from '../../core/frame-deadline.js';
import {siglusGameNow, siglusRealNow, type SiglusClockState} from './clock.js';
import type {SiglusAudio} from './audio.js';
import type {SiglusMwndWindowOverride} from './mwnd-commands.js';
import {
  siglusAttachHistoryToSave,
  siglusNewestSlot,
  siglusSaveCount,
  type SiglusSaveSlotState,
  type SiglusSlotChange,
} from './save-slots.js';
import {
  addSiglusHistory,
  siglusHistoryCapacity,
  siglusShouldCaptureHistoryPoint,
  type SiglusBacklogState,
} from './backlog-state.js';
import {pruneDeadSiglusButtonGroups, type SiglusButtonGroupState} from './button-groups.js';
import type {SiglusDisplay} from './display.js';
import {
  siglusFrameActionState,
  tickSiglusFrameActions,
  type ActiveFrameAction,
  type SiglusFrameActionState,
} from './frame-actions.js';
import {parseMwndLayout} from './mwnd.js';
import {
  orderedObjects,
  type DrawObject,
  type ObjectIntEvent,
  type SiglusBackground,
  type SiglusCastPlacement,
  type SiglusFrameAction,
} from './object-events.js';
import {
  siglusReleaseUnusedObjectMovies as siglusReleaseUnusedObjectMoviesLeaf,
  type SiglusObjectCommandsState,
} from './object-commands.js';
import {recordSiglusCgSeen, type SiglusNamaeCgTableState} from './namae-cgtable.js';
import {
  clearSiglusMessageWaitState,
  shouldStopSiglusVoiceOnClear,
  siglusAutoModeEnabled,
  siglusAutoModeVoiceWaitMs,
  siglusAutoModeWaitMs,
  siglusMessageSkipUnread,
  siglusMessageSkipping,
  siglusPageControlsShown,
  siglusReadSkipping,
  siglusShouldDisableReadSkip,
  type SiglusMwndFlowState,
} from './mwnd-flow.js';
import {
  siglusApplyScreenEffects,
  type SiglusScreenEffectState,
  type SiglusStageEffectSlot,
} from './screen-effects.js';
import {
  fadeTimes,
  isEmptyStageSlot,
  isSyscomLoadAvailable,
  isSyscomSaveAvailable,
  messageFrameWatchers,
  readSyscomMenuFlags,
  spriteActor,
  type SyscomMenu,
  type SyscomMenuFlags,
  type SyscomMenus,
} from './syscom-state.js';
import type {SiglusHistoryEntry} from './text-layout.js';
import type {HistoryPoint, PlayerSave} from './save-restore.js';
import type {Argument, SiglusLineAsset, SiglusVm, Value} from './vm.js';
import {siglusWipeDuration, type SiglusWipePipelineState} from './wipe-pipeline.js';
import type {RealCounter, SiglusWorld} from './world-state.js';

/**
 * Scene/page lifecycle and stage-cast helpers extracted from player.ts:
 * system-scene calls (EXCALL entry/exit), the page input/wait loop and its
 * message-frame watchers, next-line and shared-cast preloading, stage/back
 * fade and cast placement, sprite costume resolution, menu stage reset and
 * stage/message object rendering. SiglusPlayer keeps thin delegates with the
 * original private names, so script dispatch and plain-object `.call()`
 * receivers (prototype-created players and bare-object test stubs alike)
 * keep working unchanged.
 *
 * Native counterparts in SiglusEngine 1.1.141.3 (anemoi, sha256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28), verified
 * with raw x86 disassembly: the page-input leaf at 0x67d6b4 disarms
 * skip_trigger with `mov byte ptr [eax+0x378],0` at 0x67d6b7; the auto-mode
 * wait loop at 0x67daa1 tests the voice channel state (`cmp eax,1` at
 * 0x67dab2) and, once voice ends, compares against the raw configured
 * minimum at [eax+0x148] (0x67daec); the script-aware auto getters gate on
 * +0x355 with overrides at +0x358/+0x35c and configured fallbacks +0x144 /
 * +0x148 (0x62f130 / 0x62f160, mwnd-flow leaves consumed by the page wait);
 * the message-clear segment at 0x55424e clears the async word at +0x375 only
 * when +0x376 is set (cmp at 0x554276, store at 0x554286) and gates the
 * voice stop on +0x379 / +0x37a / config +0x199 (0x55429b / 0x5542a4 /
 * 0x5542b2). The reset-stage and EXCALL-cursor comments carried over from
 * player.ts record the Perfect Edition 0x65f5eb -> 0x6321a0 stage reset and
 * the 0x621ec0 cursor-visible rule respectively.
 *
 * All extracted functions take the player state directly (plain-object
 * `.call()` compatible): they read/write fields on `state` and invoke
 * SiglusPlayer helper methods through `state` when present (prototype
 * delegates or own-property test stubs), falling back to the extracted
 * leaves in mwnd-flow.ts / frame-actions.ts / button-groups.ts /
 * save-slots.ts / backlog-state.ts / syscom-state.ts / wipe-pipeline.ts /
 * namae-cgtable.ts / screen-effects.ts / object-commands.ts for bare
 * plain-object receivers.
 */

export interface SiglusSceneRunnerState {
  game: {
    config: ReadonlyMap<string, string>;
    saveKey?: string;
    pack: {
      commandNames: readonly string[];
      commandScenes: readonly number[];
      sceneNames: readonly string[];
      propertyNames: readonly string[];
      scene(name: string): {
        strings: readonly string[];
        commandNames: readonly string[];
      };
    };
  };
  root: {
    dataset: {background?: string; loaded?: string; page?: string};
    dispatchEvent?: (event: Event) => boolean;
  };
  controller?: {signal: AbortSignal};
  display: SiglusDisplay;
  audio: SiglusAudio;
  vm: SiglusVm;
  trace?: unknown;
  systemCallDepth: number;
  systemCallActive?: boolean;
  timeStopped: boolean;
  systemSkipDisabled: boolean;
  messageHidden: boolean;
  quakeStopped: boolean;
  userMessageHidden: boolean;
  inputSampled: boolean;
  systemFrontObjects?: Map<number, DrawObject>;
  systemFrontObjectsDirty: boolean;
  systemObjects?: Map<number, DrawObject>;
  systemObjectsDirty: boolean;
  systemObjectMoves?: Set<DrawObject>;
  frameActions: Map<string, ActiveFrameAction>;
  frameActionCounters: Map<string, RealCounter>;
  selectedSave?: PlayerSave;
  objects: [Map<number, DrawObject>, Map<number, DrawObject>];
  objectsDirty: boolean;
  objectMoves?: Set<DrawObject>;
  messageObjects: Map<number, Map<number, DrawObject>>;
  backMessageObjects?: Map<number, Map<number, DrawObject>>;
  messageFaces: Map<number, Map<number, DrawObject>>;
  messageObjectsDirty: boolean;
  stageEffects: Map<string, SiglusStageEffectSlot>;
  maskEvents: Map<string, ObjectIntEvent>;
  worldsByPage?: Map<number, SiglusWorld[]>;
  btnSelItemsByPage?: Map<number, {name: string; objects?: Map<number, DrawObject>}[]>;
  voiceAutoWaitBypassWindow?: number;
  messageOpenAnimations: Map<number, {type?: number; time?: number}>;
  messageCloseAnimations: Map<number, {type?: number; time?: number}>;
  mwndWindowOverrides: Map<number, SiglusMwndWindowOverride>;
  selectionSaves: PlayerSave[];
  stagedSelectionSave?: PlayerSave;
  dayStage: boolean;
  backButtonGroups: Map<number, unknown>;
  stageProperties: Map<string, Value>;
  castAnchors: Map<string, Value>;
  currentCast: string[];
  currentCastCostumes: (string | null)[];
  pendingBackground?: SiglusBackground;
  stagedBackground?: SiglusBackground;
  pendingText: boolean;
  skipTriggerArmed: boolean;
  skipping?: boolean;
  skipUnread?: boolean;
  asyncReveal?: Promise<void>;
  revealWholePage: boolean;
  pageAlreadyRead: boolean;
  pageReadFlags: {scene: string; flag: number}[];
  pageVoices: SiglusHistoryEntry['voices'];
  readFlags: Map<string, Set<number>>;
  readFlagsDirty: boolean;
  readFlagsTimer?: ReturnType<typeof setTimeout>;
  scriptHistoryRecordingDisabled: boolean;
  scriptAutoSavePointDisabled: boolean;
  keyWaitDisabled: boolean;
  savePoint?: PlayerSave;
  msgbackCurrentPoint?: HistoryPoint;
  messageBackSaveCounter?: number;
  backlog: SiglusHistoryEntry[];
  historyPoints: WeakMap<SiglusHistoryEntry, HistoryPoint>;
  historyNext: boolean;
  saveHistory: HistoryPoint[];
  lastSaveHistoryTime: number;
  pages: number;
  messagePointerAction?: {channel: number; scene: string; command: string};
  messagePointerChanged: boolean;
  pendingFrameWatchers: Set<(typeof messageFrameWatchers)[number]>;
  system: Map<number, number>;
  waitingForPage: boolean;
  requestedFrameAction?: SiglusFrameAction;
  pendingSystemShortcut?: string;
  readSkipEnabled: boolean;
  autoEnabled: boolean;
  voiceMode: number;
  linePreload?: Promise<void>;
  sharedCastPreloadStarted: boolean;
  printing: boolean;
  finishAsyncReveal?: () => void;
  wait?: (value: number) => void;
  lastKoeNo: number;
  lastKoeChar: number;
  voiceSpeedSwitches: [boolean, boolean, boolean];
  voiceSpeedRate: number;
  autoModeMojiCnt: number;
  saveStore?: unknown;
  quickSaves: Map<number, PlayerSave>;
  pendingLoadSound: boolean;
  replayGeneration: number;
  tickingFrameActions: boolean;
  objectMovies?: ReadonlySet<{needsEndCheck?: boolean}>;
  needsFrameTick?: boolean;
  syscomMenus?: SyscomMenus;
  activeGroups: Set<number>;
  cancelGroups: Set<number>;
  groupCancelSe: Map<number, number>;
  decisions: Map<number, number>;
  lastGroupResults: Map<number, number>;
  lastGroupActions: Map<number, number>;
  groupHitNos?: Map<number, number>;
  groupPushedNos?: Map<number, number>;
  // Optional SiglusPlayer helper overrides (prototype delegates or
  // own-property plain-object stubs). When absent, the leaves named in the
  // module header provide the fallback behavior.
  renderObjects?: () => Promise<void>;
  renderMessageObjects?: () => Promise<void>;
  releaseUnusedObjectMovies?: () => void;
  waitAtPage?: () => Promise<void>;
  callSystemScene?: (key: string) => Promise<void>;
  runSystemScene?: (
    scene: string,
    entry: number | string,
    parameters?: Argument[],
  ) => Promise<void>;
  queueMessageFrameInput?: () => void;
  refreshMessageFrame?: () => Promise<void>;
  preloadNextLine?: (signal: AbortSignal, assets?: readonly SiglusLineAsset[]) => Promise<void>;
  preloadSharedCastAtPage?: () => void;
  cast?: (
    names: string[],
    fade: number,
    costumes?: readonly (string | null)[],
    publish?: boolean,
  ) => Promise<void>;
  castPlacements?: (names: readonly string[]) => Promise<SiglusCastPlacement[] | undefined>;
  spriteCostume?: (name: string, slot: number, portrait: number) => Promise<string>;
  finishRevealWithPreload?: (printing: Promise<void>, reveal: 'async' | 'sync') => Promise<void>;
  queueLinePreload?: (reveal?: 'async' | 'sync') => AbortController | undefined;
  tracePage?: () => void;
  syscomMenuFlags?: (menu: SyscomMenu) => SyscomMenuFlags;
  captureSave?: (
    waitsForInput?: boolean,
    includeHistory?: boolean,
    commandResult?: number,
  ) => PlayerSave;
  attachHistoryToSave?: (base: PlayerSave) => PlayerSave;
  recordSaveHistory?: (save: HistoryPoint) => void;
  addHistory?: (entry: SiglusHistoryEntry) => void;
  scheduleReadFlagsFlush?: () => void;
  historyCapacity?: () => number;
  delay?: (time?: number, skippable?: boolean, skipImmediately?: boolean) => Promise<number>;
  tickFrameActions?: () => Promise<void>;
  showMessageControls?: (pageWait: boolean, readSkipping: boolean) => void;
  pruneDeadButtonGroups?: (visibleOnly?: boolean) => void;
  saveAvailable?: () => boolean;
  loadAvailable?: () => boolean;
  newestSlot?: (
    slots: Map<number, PlayerSave>,
    start?: number,
    count?: number,
    base?: number,
  ) => number;
  saveCount?: (key: string, preset: number, max: number, min?: number) => number;
  setUserMessageHidden?: (hidden: boolean) => void;
  clearDayObjects?: () => void;
  clearMainButtonGroups?: () => void;
  clearStageObjectPages?: () => void;
  applyScreenEffects?: () => void;
  wipeDuration?: (ms: number) => number;
  recordCgSeen?: (name: string) => void;
  backgroundName?: (name: string) => string;
  runOriginalCommand?: (command: string, parameters?: Argument[]) => Promise<void>;
  choose?: (target: NonNullable<DrawObject['button']>, cancelled?: boolean) => void;
  playButtonSound?: (seNo: number, kind: 'hit' | 'push' | 'decide') => Promise<void>;
  playSystemSound?: (id: number) => Promise<void>;
  openHistory?: () => Promise<void>;
  loadSave?: (save: PlayerSave) => void;
  updateSlots?: (changes: SiglusSlotChange<PlayerSave>[]) => Promise<void>;
  releaseSystemObjects?: () => Promise<void>;
}

function hasFunction(state: SiglusSceneRunnerState, key: string): boolean {
  return typeof (state as unknown as Record<string, unknown>)[key] === 'function';
}

function systemCallActiveOf(state: SiglusSceneRunnerState): boolean {
  return typeof state.systemCallDepth === 'number'
    ? state.systemCallDepth > 0
    : Boolean(state.systemCallActive);
}

function skippingOf(state: SiglusSceneRunnerState): boolean {
  return typeof state.skipping === 'boolean'
    ? state.skipping
    : siglusMessageSkipping(state as unknown as SiglusMwndFlowState);
}

function skipUnreadOf(state: SiglusSceneRunnerState): boolean {
  return typeof state.skipUnread === 'boolean'
    ? state.skipUnread
    : siglusMessageSkipUnread(state as unknown as SiglusMwndFlowState);
}

function needsFrameTickOf(state: SiglusSceneRunnerState): boolean {
  if (typeof state.needsFrameTick === 'boolean') return state.needsFrameTick;
  if (state.tickingFrameActions) return false;
  if (state.frameActions?.size) return true;
  for (const movie of state.objectMovies ?? []) if (movie.needsEndCheck) return true;
  return false;
}

async function runOriginalCommandOf(
  state: SiglusSceneRunnerState,
  command: string,
  parameters: Argument[] = [],
): Promise<void> {
  if (hasFunction(state, 'runOriginalCommand')) {
    await state.runOriginalCommand!(command, parameters);
    return;
  }
  const index = state.game.pack.commandNames.indexOf(command);
  const scene = state.game.pack.sceneNames[state.game.pack.commandScenes[index * 2]!];
  if (scene) await state.vm.callScene(scene, command, parameters);
}

function delayOf(
  state: SiglusSceneRunnerState,
  time?: number,
  skippable = false,
  skipImmediately = true,
): Promise<number> {
  if (hasFunction(state, 'delay')) return state.delay!(time, skippable, skipImmediately);
  const signal = state.controller!.signal;
  signal.throwIfAborted();
  if (skipImmediately && skippable && skippingOf(state)) return Promise.resolve(1);
  return new Promise((resolve, reject) => {
    let cancelTimer: (() => void) | undefined;
    const finish = (value: number): void => {
      cancelTimer?.();
      signal.removeEventListener('abort', cancel);
      if (state.wait === finish) state.wait = undefined;
      resolve(value);
    };
    const cancel = (): void => {
      cancelTimer?.();
      if (state.wait === finish) state.wait = undefined;
      reject(signal.reason);
    };
    signal.addEventListener('abort', cancel, {once: true});
    if (skippable) state.wait = finish;
    if (time !== undefined) cancelTimer = scheduleFrameDeadline(time, () => finish(0));
  });
}

async function tickFrameActionsOf(state: SiglusSceneRunnerState): Promise<void> {
  if (hasFunction(state, 'tickFrameActions')) await state.tickFrameActions!();
  else await tickSiglusFrameActions(state as unknown as SiglusFrameActionState);
}

function showMessageControlsOf(
  state: SiglusSceneRunnerState,
  pageWait: boolean,
  readSkipping: boolean,
): void {
  if (hasFunction(state, 'showMessageControls')) {
    state.showMessageControls!(pageWait, readSkipping);
    return;
  }
  if (!siglusPageControlsShown(state as unknown as SiglusMwndFlowState, readSkipping)) {
    state.display.pageControls();
    return;
  }
  state.display.pageControls(
    (action) => {
      if (state.requestedFrameAction) return;
      if (state.waitingForPage) {
        state.requestedFrameAction = action;
        state.wait?.(1);
      } else if (state.printing && !state.keyWaitDisabled) {
        state.requestedFrameAction = action;
        state.revealWholePage = true;
        if (state.finishAsyncReveal) state.finishAsyncReveal();
        else state.wait?.(1);
      }
    },
    (action) =>
      siglusFrameActionState(state as unknown as SiglusFrameActionState, action, readSkipping),
    pageWait,
  );
}

function pruneDeadButtonGroupsOf(state: SiglusSceneRunnerState, visibleOnly = false): void {
  if (hasFunction(state, 'pruneDeadButtonGroups')) state.pruneDeadButtonGroups!(visibleOnly);
  else
    pruneDeadSiglusButtonGroups(
      state as unknown as SiglusButtonGroupState,
      state.objects[0],
      visibleOnly,
    );
}

function preloadNextLineOf(
  state: SiglusSceneRunnerState,
  signal: AbortSignal,
  assets?: readonly SiglusLineAsset[],
): Promise<void> {
  return hasFunction(state, 'preloadNextLine')
    ? state.preloadNextLine!(signal, assets)
    : siglusPreloadNextLine(state, signal, assets);
}

function queueLinePreloadOf(
  state: SiglusSceneRunnerState,
  reveal?: 'async' | 'sync',
): AbortController | undefined {
  if (hasFunction(state, 'queueLinePreload')) return state.queueLinePreload!(reveal);
  if (systemCallActiveOf(state) || skippingOf(state) || !state.vm) return;
  const upcoming = state.vm.peekNextLineAssets?.(8, 384, reveal === 'sync') ?? [];
  const assets = reveal ? upcoming.filter((asset) => asset.kind === 'cast') : upcoming;
  const preload = new AbortController();
  const {signal} = preload;
  if (assets.length) {
    state.linePreload = Promise.resolve(state.linePreload)
      .then(() => {
        if (!signal.aborted) return preloadNextLineOf(state, signal, assets);
      })
      .catch(() => {});
  }
  return preload;
}

async function finishRevealWithPreloadOf(
  state: SiglusSceneRunnerState,
  printing: Promise<void>,
  reveal: 'async' | 'sync',
): Promise<void> {
  if (hasFunction(state, 'finishRevealWithPreload')) {
    await state.finishRevealWithPreload!(printing, reveal);
    return;
  }
  const preload = state.keyWaitDisabled ? undefined : queueLinePreloadOf(state, reveal);
  try {
    await printing;
  } finally {
    preload?.abort();
  }
}

function tracePageOf(state: SiglusSceneRunnerState): void {
  if (hasFunction(state, 'tracePage')) {
    state.tracePage!();
    return;
  }
  if (!state.trace) return;
  state.root.dispatchEvent?.(
    new CustomEvent('siglus-page', {detail: {skipping: skippingOf(state)}}),
  );
}

function syscomMenuFlagsOf(state: SiglusSceneRunnerState, menu: SyscomMenu): SyscomMenuFlags {
  return hasFunction(state, 'syscomMenuFlags')
    ? state.syscomMenuFlags!(menu)
    : readSyscomMenuFlags((state.syscomMenus ??= {}), state.game.config, menu);
}

function captureSaveOf(
  state: SiglusSceneRunnerState,
  waitsForInput = true,
  includeHistory = true,
  commandResult = 0,
): PlayerSave {
  if (hasFunction(state, 'captureSave'))
    return state.captureSave!(waitsForInput, includeHistory, commandResult);
  throw new Error('SiglusSceneRunnerState.captureSave is required to record a page save point');
}

function attachHistoryToSaveOf(state: SiglusSceneRunnerState, base: PlayerSave): PlayerSave {
  return hasFunction(state, 'attachHistoryToSave')
    ? state.attachHistoryToSave!(base)
    : siglusAttachHistoryToSave(
        state as unknown as SiglusSaveSlotState<PlayerSave, HistoryPoint>,
        base,
      );
}

function saveCountOf(
  state: SiglusSceneRunnerState,
  key: string,
  preset: number,
  max: number,
  min = 0,
): number {
  return hasFunction(state, 'saveCount')
    ? state.saveCount!(key, preset, max, min)
    : siglusSaveCount(
        state as unknown as SiglusSaveSlotState<PlayerSave, HistoryPoint>,
        key,
        preset,
        max,
        min,
      );
}

function recordSaveHistoryOf(state: SiglusSceneRunnerState, save: HistoryPoint): void {
  if (hasFunction(state, 'recordSaveHistory')) {
    state.recordSaveHistory!(save);
    return;
  }
  const capacity = saveCountOf(state, 'SAVE_HISTORY.CNT', 100, 10000);
  const now = siglusRealNow(state as unknown as SiglusClockState);
  if (capacity < 1 || now - state.lastSaveHistoryTime < 3000) return;
  state.lastSaveHistoryTime = now;
  state.saveHistory.push(save);
  if (state.saveHistory.length > capacity) state.saveHistory.shift();
}

function addHistoryOf(state: SiglusSceneRunnerState, entry: SiglusHistoryEntry): void {
  if (hasFunction(state, 'addHistory')) {
    state.addHistory!(entry);
    return;
  }
  const insertNl = parseMwndLayout(state.game.config, state.display.messageWindow).msgBackInsertNl;
  const capacity = hasFunction(state, 'historyCapacity')
    ? state.historyCapacity!()
    : siglusHistoryCapacity(state.game.config);
  addSiglusHistory(state as unknown as SiglusBacklogState<HistoryPoint>, entry, insertNl, capacity);
}

function scheduleReadFlagsFlushOf(state: SiglusSceneRunnerState): void {
  if (hasFunction(state, 'scheduleReadFlagsFlush')) {
    state.scheduleReadFlagsFlush!();
    return;
  }
  state.readFlagsDirty = true;
  if (state.readFlagsTimer !== undefined) return;
  state.readFlagsTimer = setTimeout(() => {
    state.readFlagsTimer = undefined;
    if (!state.readFlagsDirty) return;
    state.readFlagsDirty = false;
    globalThis.localStorage?.setItem(
      state.game.saveKey + ':read',
      JSON.stringify(Array.from(state.readFlags, ([scene, flags]) => [scene, [...flags]])),
    );
  }, 1500);
}

function saveAvailableOf(state: SiglusSceneRunnerState): boolean {
  return hasFunction(state, 'saveAvailable')
    ? state.saveAvailable!()
    : isSyscomSaveAvailable(syscomMenuFlagsOf(state, 'SAVE'), Boolean(state.savePoint));
}

function loadAvailableOf(state: SiglusSceneRunnerState): boolean {
  return hasFunction(state, 'loadAvailable')
    ? state.loadAvailable!()
    : isSyscomLoadAvailable(syscomMenuFlagsOf(state, 'LOAD'));
}

function newestSlotOf(
  state: SiglusSceneRunnerState,
  slots: Map<number, PlayerSave>,
  start = 0,
  count = Infinity,
  base = 0,
): number {
  return hasFunction(state, 'newestSlot')
    ? state.newestSlot!(slots, start, count, base)
    : siglusNewestSlot(
        state as unknown as SiglusSaveSlotState<PlayerSave, HistoryPoint>,
        slots,
        start,
        count,
        base,
      );
}

function setUserMessageHiddenOf(state: SiglusSceneRunnerState, hidden: boolean): void {
  if (hasFunction(state, 'setUserMessageHidden')) {
    state.setUserMessageHidden!(hidden);
    return;
  }
  if (hidden && !syscomMenuFlagsOf(state, 'HIDE_MWND')[1]) return;
  if (hidden) state.readSkipEnabled = state.autoEnabled = false;
  state.userMessageHidden = hidden;
  state.display.setMessageDisplayed(!hidden && !state.messageHidden);
  if (hidden && state.waitingForPage) state.wait?.(4);
}

function clearStageObjectPagesOf(state: SiglusSceneRunnerState): void {
  if (hasFunction(state, 'clearStageObjectPages')) {
    state.clearStageObjectPages!();
    return;
  }
  state.objects[0]!.clear();
  state.objects[1]!.clear();
  state.backButtonGroups.clear();
  state.objectsDirty = false;
  state.objectMoves = undefined;
  pruneDeadButtonGroupsOf(state);
}

function clearDayObjectsOf(state: SiglusSceneRunnerState): void {
  if (hasFunction(state, 'clearDayObjects')) {
    state.clearDayObjects!();
    return;
  }
  if (!state.dayStage) return;
  clearStageObjectPagesOf(state);
  state.dayStage = false;
}

function clearMainButtonGroupsOf(state: SiglusSceneRunnerState): void {
  if (hasFunction(state, 'clearMainButtonGroups')) {
    state.clearMainButtonGroups!();
    return;
  }
  const groups = new Set([
    ...state.activeGroups,
    ...state.decisions.keys(),
    ...state.lastGroupResults.keys(),
  ]);
  for (const group of groups) {
    if (group < 100_000) {
      state.activeGroups.delete(group);
      state.cancelGroups.delete(group);
      state.groupCancelSe.delete(group);
      state.decisions.delete(group);
      state.lastGroupResults.delete(group);
      state.lastGroupActions.delete(group);
      state.groupHitNos?.delete(group);
      state.groupPushedNos?.delete(group);
    }
  }
  state.display.syncObjectButtonGroups(state.activeGroups);
}

function applyScreenEffectsOf(state: SiglusSceneRunnerState): void {
  if (hasFunction(state, 'applyScreenEffects')) state.applyScreenEffects!();
  else siglusApplyScreenEffects(state as unknown as SiglusScreenEffectState);
}

function wipeDurationOf(state: SiglusSceneRunnerState, ms: number): number {
  return hasFunction(state, 'wipeDuration')
    ? state.wipeDuration!(ms)
    : siglusWipeDuration(state as unknown as SiglusWipePipelineState, ms);
}

function recordCgSeenOf(state: SiglusSceneRunnerState, name: string): void {
  if (hasFunction(state, 'recordCgSeen')) state.recordCgSeen!(name);
  else recordSiglusCgSeen(state as unknown as SiglusNamaeCgTableState, name);
}

function backgroundNameOf(state: SiglusSceneRunnerState, name: string): string {
  if (hasFunction(state, 'backgroundName')) return state.backgroundName!(name);
  const key = name.toLowerCase();
  return /^(?:b_)?bg\d\d$/.test(key) ? key + 'a' : key;
}

function chooseOf(state: SiglusSceneRunnerState, target: NonNullable<DrawObject['button']>): void {
  if (hasFunction(state, 'choose')) state.choose!(target);
}

async function renderObjectsOf(state: SiglusSceneRunnerState): Promise<void> {
  if (hasFunction(state, 'renderObjects')) await state.renderObjects!();
  else await siglusRenderObjects(state);
}

async function renderMessageObjectsOf(state: SiglusSceneRunnerState): Promise<void> {
  if (hasFunction(state, 'renderMessageObjects')) await state.renderMessageObjects!();
  else await siglusRenderMessageObjects(state);
}

function releaseUnusedObjectMoviesOf(state: SiglusSceneRunnerState): void {
  if (hasFunction(state, 'releaseUnusedObjectMovies')) state.releaseUnusedObjectMovies!();
  else siglusReleaseUnusedObjectMovies(state);
}

async function waitAtPageOf(state: SiglusSceneRunnerState): Promise<void> {
  if (hasFunction(state, 'waitAtPage')) await state.waitAtPage!();
  else await siglusWaitAtPage(state);
}

async function callSystemSceneOf(state: SiglusSceneRunnerState, key: string): Promise<void> {
  if (hasFunction(state, 'callSystemScene')) await state.callSystemScene!(key);
  else await siglusCallSystemScene(state, key);
}

async function runSystemSceneOf(
  state: SiglusSceneRunnerState,
  scene: string,
  entry: number | string,
  parameters: Argument[] = [],
): Promise<void> {
  if (hasFunction(state, 'runSystemScene')) await state.runSystemScene!(scene, entry, parameters);
  else await siglusRunSystemScene(state, scene, entry, parameters);
}

function queueMessageFrameInputOf(state: SiglusSceneRunnerState): void {
  if (hasFunction(state, 'queueMessageFrameInput')) state.queueMessageFrameInput!();
  else siglusQueueMessageFrameInput(state);
}

async function refreshMessageFrameOf(state: SiglusSceneRunnerState): Promise<void> {
  if (hasFunction(state, 'refreshMessageFrame')) await state.refreshMessageFrame!();
  else await siglusRefreshMessageFrame(state);
}

function preloadSharedCastAtPageOf(state: SiglusSceneRunnerState): void {
  if (hasFunction(state, 'preloadSharedCastAtPage')) state.preloadSharedCastAtPage!();
  else siglusPreloadSharedCastAtPage(state);
}

async function castOf(
  state: SiglusSceneRunnerState,
  names: string[],
  fade: number,
  costumes?: readonly (string | null)[],
  publish = false,
): Promise<void> {
  if (hasFunction(state, 'cast')) await state.cast!(names, fade, costumes, publish);
  else await siglusCast(state, names, fade, costumes, publish);
}

async function castPlacementsOf(
  state: SiglusSceneRunnerState,
  names: readonly string[],
): Promise<SiglusCastPlacement[] | undefined> {
  return hasFunction(state, 'castPlacements')
    ? state.castPlacements!(names)
    : siglusCastPlacements(state, names);
}

async function spriteCostumeOf(
  state: SiglusSceneRunnerState,
  name: string,
  slot: number,
  portrait: number,
): Promise<string> {
  return hasFunction(state, 'spriteCostume')
    ? state.spriteCostume!(name, slot, portrait)
    : siglusSpriteCostume(state, name, slot, portrait);
}

export async function siglusCallSystemScene(
  state: SiglusSceneRunnerState,
  key: string,
): Promise<void> {
  const [scene, label] = state.game.config.get(key)?.split(',') ?? [];
  const name = scene?.split('"')[1];
  if (!name) throw new Error(`Missing Siglus ${key}`);
  await runSystemSceneOf(state, name, label?.split('"')[1] ?? Number(label ?? 0));
}

export async function siglusRunSystemScene(
  state: SiglusSceneRunnerState,
  scene: string,
  entry: number | string,
  parameters: Argument[] = [],
): Promise<void> {
  const outermost = state.systemCallDepth === 0;
  const previous = [
    state.timeStopped,
    state.systemSkipDisabled,
    state.messageHidden,
    state.quakeStopped,
  ] as const;
  const savedCursor = outermost ? state.display.stage.style.cursor : undefined;
  state.systemCallDepth++;
  if (outermost) {
    state.systemFrontObjects = new Map();
    state.inputSampled = false;
    state.display.setSystemInput(true);
    // Native 0x621ec0: mouse cursor is always visible while EXCALL is active.
    state.display.stage.style.cursor = '';
  }
  try {
    await state.vm.callScene(scene, entry, parameters);
  } finally {
    state.systemCallDepth--;
    if (outermost) {
      state.systemFrontObjects = undefined;
      state.systemFrontObjectsDirty = false;
      state.display.clearSystemFrontObjects();
      for (const [key, action] of [...state.frameActions])
        if (action.modalFront) {
          state.frameActions.delete(key);
          state.frameActionCounters.delete(key);
        }
      await state.releaseSystemObjects?.();
      state.display.clearEdits();
      state.display.setSystemInput(false);
      state.display.stage.style.cursor = savedCursor ?? '';
    }
    [state.timeStopped, state.systemSkipDisabled, state.messageHidden, state.quakeStopped] =
      previous;
    state.display.setScenePaused(state.timeStopped);
    state.display.setMessageDisplayed(!state.messageHidden && !state.userMessageHidden);
  }
  if (outermost) {
    const selected = state.selectedSave;
    state.selectedSave = undefined;
    if (selected) state.loadSave?.(selected);
    if (state.objectsDirty && !state.timeStopped) await renderObjectsOf(state);
  } else if (state.selectedSave) {
    state.vm.returnFromHostScene();
  }
}

export async function siglusPageInput(
  state: SiglusSceneRunnerState,
  continuesMessage = false,
): Promise<void> {
  state.skipTriggerArmed = false;
  if (state.asyncReveal) await finishRevealWithPreloadOf(state, state.asyncReveal, 'async');
  if (state.objectsDirty) await renderObjectsOf(state);
  const messageWindow = state.display.messageWindow;
  const hadPendingText = state.pendingText;
  state.revealWholePage = false;
  state.pageAlreadyRead =
    state.pageReadFlags.length > 0 &&
    state.pageReadFlags.every(({scene, flag}) => state.readFlags.get(scene)?.has(flag));
  if (siglusShouldDisableReadSkip(state.pageAlreadyRead, skipUnreadOf(state)))
    state.readSkipEnabled = false;
  if (hadPendingText) state.display.finishMessageSlide();
  if (continuesMessage) {
    // Mid-box continuation pause advances past the previous backlog checkpoint
    // (Pillar2 #407: msgbackCurrentPoint must not remain pinned to the earlier page).
    state.msgbackCurrentPoint = undefined;
    state.root.dataset.page = String(++state.pages);
    tracePageOf(state);
    if (
      !skippingOf(state) &&
      syscomMenuFlagsOf(state, 'SAVE')[1] &&
      !state.scriptAutoSavePointDisabled
    ) {
      state.savePoint = {
        ...captureSaveOf(state),
        messagePause: {readFlags: [...state.pageReadFlags], voices: state.pageVoices},
      };
    }
    if (!state.keyWaitDisabled) await waitAtPageOf(state);
    state.autoModeMojiCnt = 0;
    return;
  }
  let changed = false;
  for (const {scene, flag} of state.pageReadFlags) {
    let flags = state.readFlags.get(scene);
    if (!flags) state.readFlags.set(scene, (flags = new Set()));
    if (flags.has(flag)) continue;
    flags.add(flag);
    changed = true;
  }
  if (changed) scheduleReadFlagsFlushOf(state);
  state.pageReadFlags = [];
  const history =
    hadPendingText && !state.scriptHistoryRecordingDisabled
      ? {...state.display.saveMessage(), voices: state.pageVoices}
      : undefined;
  if (history) addHistoryOf(state, history);
  // Native recorder (0x65a949): MESSAGE_BACK_SAVE.INTERVAL thins history
  // point capture to every Nth recorded page (counter at [mgr+0x36c]).
  const captureHistoryPoint = history
    ? siglusShouldCaptureHistoryPoint(state, state.game?.config)
    : false;
  const makeSavePoint = syscomMenuFlagsOf(state, 'SAVE')[1] && !state.scriptAutoSavePointDisabled;
  const needHistoryPoint = makeSavePoint && syscomMenuFlagsOf(state, 'LOAD')[1];
  const needSavePoint = makeSavePoint && !skippingOf(state);
  const baseSnapshot =
    needHistoryPoint || needSavePoint ? captureSaveOf(state, true, false) : undefined;
  if (needHistoryPoint && baseSnapshot && captureHistoryPoint) {
    state.msgbackCurrentPoint = baseSnapshot;
    const targetEntry = state.backlog.at(-1);
    if (targetEntry && !state.historyPoints.has(targetEntry)) {
      state.historyPoints.set(targetEntry, baseSnapshot);
    }
  }
  state.pageVoices = [];
  state.root.dataset.page = String(++state.pages);
  tracePageOf(state);
  if (needSavePoint && baseSnapshot) {
    state.savePoint = attachHistoryToSaveOf(state, baseSnapshot);
    if (state.trace) recordSaveHistoryOf(state, baseSnapshot);
  }
  // 1.1.141.3 0x65c105 / 0x67d650: 64.51 (async_msg_mode_once) only makes text reveal
  // non-blocking (0x65a79e); key-wait still runs unless 64.49 (+0x499) disabled it.
  if (!state.keyWaitDisabled) {
    await waitAtPageOf(state);
  }
  siglusFinishPageWait(state, messageWindow);
}

/** Leaving a restored page consumes the same replay/one-shot state as a live click. */
export function siglusFinishPageWait(state: SiglusSceneRunnerState, messageWindow: number): void {
  clearSiglusMessageWaitState(state as unknown as SiglusMwndFlowState, messageWindow);
  // 1.1.141.3 0x55424e lines 304-309: stop voice (100ms fade, 0x612760) unless script_koe_dont_stop_on (+0x379),
  // or when script_koe_dont_stop_off (+0x37a) overrides config KOE_DONT_STOP_ONOFF (+0x199).
  if (typeof state.audio?.stop === 'function') {
    if (shouldStopSiglusVoiceOnClear(state as unknown as SiglusMwndFlowState)) {
      state.replayGeneration = (state.replayGeneration ?? 0) + 1;
      state.audio.stop('voice', 100);
      state.audio.stop('history-voice');
    }
  }
  // The next page can set its face before its first name or text command.
  state.messageFaces.delete(messageWindow);
  state.pendingText = false;
}

export async function siglusWaitAtPage(state: SiglusSceneRunnerState): Promise<void> {
  state.display.clearPreloadedMovie?.();
  if (!systemCallActiveOf(state)) pruneDeadButtonGroupsOf(state, true);
  for (;;) {
    const readSkipping = siglusReadSkipping(state as unknown as SiglusMwndFlowState);
    const showControls = siglusPageControlsShown(
      state as unknown as SiglusMwndFlowState,
      readSkipping,
    );
    if (showControls) {
      queueMessageFrameInputOf(state);
    }
    showMessageControlsOf(state, true, readSkipping);
    let result = 1;
    let preload: AbortController | undefined;
    try {
      const autoActive =
        siglusAutoModeEnabled(state as unknown as SiglusMwndFlowState) && !state.userMessageHidden;
      // 1.1.141.3 0x62f130 / 0x62f160: script auto mode overrides apply only while 64.0 (+0x355) is active.
      const autoWaitMs = autoActive
        ? siglusAutoModeWaitMs(state as unknown as SiglusMwndFlowState)
        : 0;
      let waitingForVoice =
        autoActive &&
        state.voiceAutoWaitBypassWindow !== state.display.messageWindow &&
        state.audio?.channelState?.('voice') === 1;
      const clockHost = state as unknown as SiglusClockState;
      let deadline =
        !autoActive || waitingForVoice ? undefined : siglusGameNow(clockHost) + autoWaitMs;
      do {
        state.waitingForPage = false;
        if (needsFrameTickOf(state) && !skippingOf(state)) {
          await tickFrameActionsOf(state);
          await renderObjectsOf(state);
        }
        while (state.pendingFrameWatchers.size || state.messagePointerChanged)
          await refreshMessageFrameOf(state);
        state.waitingForPage = true;
        if (state.requestedFrameAction) {
          result = 1;
          break;
        }
        if (!preload && !systemCallActiveOf(state) && !skippingOf(state) && state.vm) {
          preloadSharedCastAtPageOf(state);
          preload = queueLinePreloadOf(state);
        }
        // 1.1.141.3 0x67daa1..0x67daf2: auto mode waits for active voice playback to end
        // before starting the minimum wait timer.
        if (waitingForVoice && state.audio.channelState('voice') !== 1) {
          waitingForVoice = false;
          // 1.1.141.3 0x67daec: the voice-end timer uses the raw configured
          // minimum (+0x148), not the script-aware 0x62f160 getter.
          deadline =
            siglusGameNow(clockHost) +
            siglusAutoModeVoiceWaitMs(state as unknown as SiglusMwndFlowState);
        }
        if (readSkipping && showControls) {
          result = await delayOf(state, 16, true, false);
        } else {
          const ticking = needsFrameTickOf(state) && !skippingOf(state);
          const remaining = waitingForVoice
            ? 100
            : deadline === undefined
              ? undefined
              : deadline - siglusGameNow(clockHost);
          result = await delayOf(state, ticking ? Math.min(16, remaining ?? 16) : remaining, true);
          if (
            result === 0 &&
            (waitingForVoice ||
              (ticking && (deadline === undefined || siglusGameNow(clockHost) < deadline)))
          )
            result = 6;
        }
      } while (result === 6);
    } finally {
      preload?.abort();
      state.waitingForPage = false;
      if (state.requestedFrameAction || result === 3 || result === 7) {
        // Native WAKU buttons belong to the message window layer and stay drawn
        // during qsave / EXCALL (SAVE_SCENE, LOAD_SCENE, CANCEL_SCENE, capture)
        // while system input makes them inert. Keep them visible but detached
        // from the page-wait action handler until the loop re-arms them.
        state.display.pageControls(undefined, undefined, false, true);
      } else if (result === 5) {
        state.display.pageControls();
      } else if (!readSkipping || result !== 0) {
        showMessageControlsOf(state, false, readSkipping);
      }
    }
    const menu = state.requestedFrameAction;
    state.requestedFrameAction = undefined;
    if (result === 5) {
      await state.openHistory?.();
      continue;
    }
    if (result === 4) continue;
    if (result === 7) {
      const shortcut = state.pendingSystemShortcut;
      state.pendingSystemShortcut = undefined;
      state.readSkipEnabled = state.autoEnabled = false;
      if (shortcut) await callSystemSceneOf(state, shortcut);
      continue;
    }
    if (result === 3) {
      state.readSkipEnabled = state.autoEnabled = false;
      await callSystemSceneOf(state, 'CANCEL_SCENE');
      continue;
    }
    if (!menu) {
      // Native main loop (accumulation 0x630870, expiry 0x6311cc) keeps
      // ticking frame actions while the page wait is being skipped; only
      // the wait itself ends early. Flush one pass so expiring end actions
      // land before the next page, as the non-skipped slices above do.
      if (skippingOf(state) && needsFrameTickOf(state)) await tickFrameActionsOf(state);
      return;
    }
    const {type, sound, call} = menu;
    await state.playButtonSound?.(sound, 'decide');
    if (call) await callSystemSceneOf(state, call);
    else if (type === 'msg_log') await state.openHistory?.();
    else if (type === 'close_mwnd') setUserMessageHiddenOf(state, true);
    else if (type === 'koe_play') {
      if (state.lastKoeNo >= 0) {
        const rate = state.voiceSpeedSwitches[2] ? state.voiceSpeedRate / 100 : 1;
        state.audio.voiceStart(
          state.lastKoeNo,
          'voice',
          state.lastKoeChar >= 0 ? state.lastKoeChar : undefined,
          undefined,
          rate,
        );
      }
    } else if (type === 'save') await callSystemSceneOf(state, 'SAVE_SCENE');
    else if (type === 'load') await callSystemSceneOf(state, 'LOAD_SCENE');
    else if (type === 'qsave') {
      if (saveAvailableOf(state) && state.saveStore) {
        const snapshot: PlayerSave = {
          ...attachHistoryToSaveOf(state, state.savePoint!),
          timestamp: Date.now(),
          thumbnail: state.display.captureThumbnail(),
        };
        await state.updateSlots?.([[state.quickSaves, 0, snapshot]]);
        await state.playSystemSound?.(4);
      }
    } else if (type === 'qload') {
      if (loadAvailableOf(state)) {
        const slot = newestSlotOf(
          state,
          state.quickSaves,
          0,
          Infinity,
          saveCountOf(state, 'SAVE.CNT', 10, 10000),
        );
        const target = slot >= 0 ? state.quickSaves.get(slot) : undefined;
        if (target) {
          state.pendingLoadSound = true;
          state.loadSave?.(target);
        }
      }
    } else if (type === 'config') await callSystemSceneOf(state, 'CONFIG_SCENE');
    else if (type === 'auto_mode') state.autoEnabled = !state.autoEnabled;
    else if (type === 'read_skip') state.readSkipEnabled = !state.readSkipEnabled;
    else if (type === 'return_sel') {
      const target = state.selectionSaves.pop();
      if (target) {
        await state.playSystemSound?.(7);
        state.loadSave?.(target);
      }
    }
  }
}

export function siglusQueueMessageFrameInput(state: SiglusSceneRunnerState): void {
  state.messagePointerChanged = Boolean(state.messagePointerAction);
  for (const watcher of messageFrameWatchers)
    if (
      state.system.get(watcher.flag) === 0 &&
      state.game.pack.commandNames.includes(watcher.command)
    )
      state.pendingFrameWatchers.add(watcher);
}

export async function siglusRefreshMessageFrame(state: SiglusSceneRunnerState): Promise<void> {
  const queued = [...state.pendingFrameWatchers];
  state.pendingFrameWatchers.clear();
  for (const {command} of queued) await runOriginalCommandOf(state, command);
  if (state.messagePointerChanged && state.messagePointerAction) {
    state.messagePointerChanged = false;
    const {channel, scene, command} = state.messagePointerAction;
    await state.vm.callScene(scene, command, [[53, -1, channel]]);
  }
  if (queued.length) await renderMessageObjectsOf(state);
}

export async function siglusPreloadNextLine(
  state: SiglusSceneRunnerState,
  signal: AbortSignal,
  assets: readonly SiglusLineAsset[] = state.vm.peekNextLineAssets?.() ?? [],
): Promise<void> {
  const audio: SiglusLineAsset[] = [];
  const visuals: SiglusLineAsset[] = [];
  const cast: string[] = [];
  for (const asset of assets) {
    switch (asset.kind) {
      case 'voice':
      case 'music':
      case 'sound':
        audio.push(asset);
        break;
      case 'cast':
        cast.push(asset.name);
        break;
      default:
        visuals.push(asset);
    }
  }
  // One job per lane bounds speculative work while a slow read or decoder in
  // one lane can overlap the other lane's I/O and decoding.
  const preload = async (assets: readonly SiglusLineAsset[]) => {
    for (const asset of assets) {
      if (signal.aborted || skippingOf(state) || systemCallActiveOf(state)) break;
      try {
        switch (asset.kind) {
          case 'voice':
            if (state.voiceMode !== 1) await state.audio.prefetchVoice(asset.id);
            break;
          case 'graphic':
            await state.display.preloadGraphic(asset.name, asset.pattern);
            break;
          case 'background':
            if (!asset.name.includes('none') && !isEmptyStageSlot(asset.name))
              await state.display.graphic(backgroundNameOf(state, asset.name));
            break;
          case 'portrait':
            await state.display.preloadPortrait(asset.name);
            break;
          case 'movie':
            await state.display.preloadMovie(asset.name, asset.loop);
            break;
          case 'music':
          case 'sound':
            await state.audio.prefetchSound(asset.name, asset.kind === 'music');
            break;
        }
      } catch {
        // Speculation leaves errors and retries to the real command.
      }
    }
  };
  await Promise.all([
    preload(visuals),
    preload(audio),
    cast.length && state.display.preloadCastFaces(cast, signal).catch(() => {}),
  ]);
}

export function siglusPreloadSharedCastAtPage(state: SiglusSceneRunnerState): void {
  if (state.sharedCastPreloadStarted) return;
  state.sharedCastPreloadStarted = true;
  // The library's shared graphics do not need to appear in the calling scene.
  const pack = state.game?.pack;
  const library = pack?.sceneNames.find((name) => name.toLowerCase() === '__lib_bs');
  if (library && pack) {
    void Promise.resolve()
      .then(() => state.display.preloadSharedCastGraphics(pack.scene(library).strings))
      .catch(() => {});
  }
}

export function siglusResetStageForMenu(state: SiglusSceneRunnerState): void {
  // Perfect Edition 0x65f5eb -> 0x6321a0 resets both native stage object lists
  // before the menu script builds the next page.
  state.display.clearPreloadedMovie?.();
  state.display.finishWipe();
  state.display.clearEdits?.();
  clearStageObjectPagesOf(state);
  if (state.stageEffects?.size) {
    state.stageEffects.clear();
    applyScreenEffectsOf(state);
  }
  state.maskEvents?.clear();
  state.worldsByPage?.clear();
  state.btnSelItemsByPage?.clear();
  void state.display.restoreObjectMasks?.([]);
  state.display.endEffect?.();
  state.messageObjects?.clear();
  state.backMessageObjects?.clear();
  state.messageFaces?.clear();
  state.voiceAutoWaitBypassWindow = undefined;
  state.messageOpenAnimations?.clear();
  state.messageCloseAnimations?.clear();
  if (state.mwndWindowOverrides?.get(state.display.messageWindow)?.waku)
    state.display.selectMessageWindow(state.display.messageWindow);
  state.mwndWindowOverrides?.clear();
  if (state.selectionSaves) state.selectionSaves.length = 0;
  state.stagedSelectionSave = undefined;
  state.timeStopped = false;
  state.systemSkipDisabled = false;
  state.userMessageHidden = false;
  state.messageHidden = false;
  state.quakeStopped = false;
  state.display.setScenePaused?.(false);
  state.display.setMessageDisplayed?.(true);
  if (state.display.stage?.style) state.display.stage.style.cursor = '';
  state.dayStage = false;
  for (const [key, action] of state.frameActions) {
    if (action.path[0] === 37 || action.path[0] === 38) {
      state.frameActions.delete(key);
      state.frameActionCounters.delete(key);
    }
  }
  releaseUnusedObjectMoviesOf(state);
}

export async function siglusRenderObjects(state: SiglusSceneRunnerState): Promise<void> {
  await renderMessageObjectsOf(state);
  if (state.systemFrontObjectsDirty && state.systemFrontObjects) {
    state.systemFrontObjectsDirty = false;
    await state.display.showSystemObjects(
      orderedObjects(state.systemFrontObjects),
      (button) => chooseOf(state, button),
      true,
    );
  }
  if (state.systemObjectsDirty && state.systemObjects) {
    const moved = state.systemObjectMoves;
    state.systemObjectMoves = undefined;
    state.systemObjectsDirty = false;
    if (!moved || !(await state.display.updateSystemObjectPositions(moved)))
      await state.display.showSystemObjects(orderedObjects(state.systemObjects), (button) =>
        chooseOf(state, button),
      );
  }
  if (state.objectsDirty && !state.timeStopped) {
    const moved = state.objectMoves;
    state.objectMoves = undefined;
    state.objectsDirty = false;
    if (!moved || !(await state.display.updateStageObjectPositions(moved)))
      await state.display.refreshObjects(orderedObjects(state.objects[0]!, true), (button) =>
        chooseOf(state, button),
      );
  }
  releaseUnusedObjectMoviesOf(state);
}

export function siglusReleaseUnusedObjectMovies(state: SiglusSceneRunnerState): void {
  siglusReleaseUnusedObjectMoviesLeaf(state as unknown as SiglusObjectCommandsState);
}

export async function siglusRenderMessageObjects(state: SiglusSceneRunnerState): Promise<void> {
  if (!state.messageObjectsDirty) return;
  state.messageObjectsDirty = false;
  const objects = state.messageObjects.get(state.display.messageWindow);
  await state.display.showMessageObjects(objects ? orderedObjects(objects) : []);
  const faces = state.messageFaces.get(state.display.messageWindow);
  await state.display.showMessageFaces(faces?.size ? orderedObjects(faces) : []);
}

export async function siglusFade(
  state: SiglusSceneRunnerState,
  name: string,
  transition: number,
): Promise<void> {
  clearDayObjectsOf(state);
  clearMainButtonGroupsOf(state);
  state.pendingText = false;
  state.display.closeMessage();
  state.display.fadeStageEffects();
  state.stageProperties.set('$bg_name.-1.0', 'none');
  state.stageProperties.set('$bg_set_ready', 0);
  state.stageProperties.set('$bs_name.-1.0', 'none');
  state.pendingBackground = undefined;
  state.stagedBackground = undefined;
  await state.display.setBackground(
    name,
    wipeDurationOf(state, fadeTimes[transition] ?? 0),
    undefined,
    true,
    true,
  );
  await castOf(state, [], -1);
}

export async function siglusBackground(
  state: SiglusSceneRunnerState,
  name: string,
  fade: number,
  pan?: SiglusBackground['pan'],
  clearCast = false,
): Promise<void> {
  clearDayObjectsOf(state);
  clearMainButtonGroupsOf(state);
  state.pendingText = false;
  state.display.closeMessage();
  state.stageProperties.set('$bg_name.-1.0', name);
  state.stageProperties.set('$bg_name_prev.-1.0', name);
  state.stagedBackground = undefined;
  const resolvedName = backgroundNameOf(state, name);
  recordCgSeenOf(state, name);
  recordCgSeenOf(state, resolvedName);
  await state.display.setBackground(
    resolvedName,
    wipeDurationOf(state, fadeTimes[fade] ?? 0),
    pan,
    clearCast,
  );
}

export async function siglusRestoreCastCostumes(
  state: SiglusSceneRunnerState,
  save: PlayerSave,
): Promise<void> {
  if (save.stageCostumesStored) return;
  const dressId = state.game.pack.propertyNames.indexOf('$cha_dress');
  if (dressId < 0 || save.stage.some(([key]) => key.startsWith('$cha_dress.'))) return;
  // Older saves kept costume globals in the VM and did not run the costume initializer.
  await state.runOriginalCommand?.('$bs_dress_init');
  const prefix = (0x7f000000 | dressId) + '.';
  for (const [key, value] of save.vm.globals) {
    if (key.startsWith(prefix)) {
      state.stageProperties.set('$cha_dress.' + key.slice(prefix.length), value);
    }
  }
}

export async function siglusCast(
  state: SiglusSceneRunnerState,
  names: string[],
  fade: number,
  costumes?: readonly (string | null)[],
  publish = false,
): Promise<void> {
  const resolved = names.map((name) =>
    /^[a-z][a-z0-9]$/i.test(name)
      ? (state.currentCast.find((previous) => spriteActor(previous) === name) ?? 'none')
      : name,
  );
  state.currentCast = resolved;
  state.currentCastCostumes = resolved.map(() => null);
  const placements = resolved.some((name) => !isEmptyStageSlot(name))
    ? await castPlacementsOf(state, resolved)
    : undefined;
  const sprites: ({name: string; costume: string} & Partial<SiglusCastPlacement>)[] = [];
  for (const [slot, name] of resolved.entries()) {
    if (isEmptyStageSlot(name)) continue;
    const costume = costumes?.[slot] ?? (await spriteCostumeOf(state, name, slot, 0));
    state.currentCastCostumes[slot] = costume;
    sprites.push({name, costume, ...placements?.[slot]});
  }
  const backdrop = publish ? state.stagedBackground : undefined;
  if (backdrop) recordCgSeenOf(state, backdrop.name);
  await state.display.showCast(
    sprites,
    wipeDurationOf(state, fadeTimes[fade] ?? 0),
    publish,
    backdrop,
  );
  if (publish) state.stagedBackground = undefined;
}

export async function siglusCastPlacements(
  state: SiglusSceneRunnerState,
  names: readonly string[],
): Promise<SiglusCastPlacement[] | undefined> {
  const exportIndex = state.game.pack.commandNames.indexOf('$bs_disp_in');
  const scene = state.game.pack.sceneNames[state.game.pack.commandScenes[exportIndex * 2]!];
  if (!state.castAnchors.size || !scene) return;
  const commands = state.game.pack.scene(scene).commandNames;
  const formation = '$$bs_wipe_ready01';
  if (!commands.includes(formation)) return;
  const identifyCast = ['$$bs_far_decide', '$$bs_repeat_decide'];
  const hasLayerCommands = identifyCast.every((command) => commands.includes(command));
  for (let slot = 0; slot < 6; slot++) {
    const name = names[slot] || 'none';
    state.stageProperties.set('$bs_exist_decide.-1.' + slot, isEmptyStageSlot(name) ? 0 : -1);
    state.stageProperties.set('$bs_size_info.-1.' + slot, /^bs([123])_/.exec(name)?.[1] ?? '2');
  }
  if (hasLayerCommands) {
    // Loading and face-only updates can supply a resolved cast independently
    // of the scenario's pending slot names.
    const previous = new Map<string, Value | undefined>();
    for (let slot = 0; slot < 6; slot++) {
      const key = '$bs_name.-1.' + slot;
      previous.set(key, state.stageProperties.get(key));
      state.stageProperties.set(key, names[slot] || 'none');
    }
    try {
      for (const command of identifyCast) await state.vm.callScene(scene, command);
    } finally {
      for (const [key, name] of previous) {
        if (name === undefined) state.stageProperties.delete(key);
        else state.stageProperties.set(key, name);
      }
    }
  }
  await state.vm.callScene(scene, formation);
  return names.map((_, slot) => {
    const objectId = Number(state.stageProperties.get('$bs_cha_num.-1.' + slot) ?? 0);
    const layer = state.stageProperties.get('$chara_layer_next.-1.' + objectId);
    return {
      position: [
        Number(state.stageProperties.get('$bs_posx_next.-1.' + slot) ?? 0),
        Number(state.stageProperties.get('$bs_posy_next.-1.' + slot) ?? 0),
      ],
      drawOrder:
        hasLayerCommands && objectId && layer !== undefined ? [Number(layer), objectId] : undefined,
    };
  });
}

export async function siglusSpriteCostume(
  state: SiglusSceneRunnerState,
  name: string,
  slot: number,
  portrait: number,
): Promise<string> {
  state.stageProperties.set('$bs_name_info.-1.' + slot, spriteActor(name));
  const index = state.game.pack.commandNames.indexOf('$dress_control');
  const scene =
    index >= 0 ? state.game.pack.sceneNames[state.game.pack.commandScenes[index * 2]!] : undefined;
  const arity = scene ? state.vm.commandArity(scene, '$dress_control') : undefined;
  const all: Argument[] = [slot, portrait];
  const params = arity !== undefined && arity < all.length ? all.slice(0, arity) : all;
  await runOriginalCommandOf(state, '$dress_control', params);
  return String(state.stageProperties.get('$bs_dress_info.-1.' + slot) || '01');
}
