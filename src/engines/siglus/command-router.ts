import type {SiglusDbs} from '../../formats/siglus/dbs.js';
import {siglusGameNow, type SiglusClockState} from './clock.js';
import type {WindowsMessageBoxHost} from '../../platform/windows-message-box.js';
import type {SiglusAudio} from './audio.js';
import {
  executeSiglusBgmtableCommand,
  executeSiglusBgmCommand,
  executeSiglusKoeCommand,
  executeSiglusMessageVoice,
  executeSiglusPcmchCommand,
  executeSiglusPcmCommand,
  executeSiglusPcmeventCommand,
  type SiglusAudioDispatchState,
} from './audio-dispatch.js';
import {
  executeSiglusMsgbkCommand,
  siglusShouldCaptureHistoryPoint,
  type SiglusBacklogState,
} from './backlog-state.js';
import {
  clearGroupPageProperties,
  type SiglusButtonGroupState,
  type SiglusPendingGroup,
} from './button-groups.js';
import type {SiglusDisplay, WipeSpec} from './display.js';
import {evalSiglusConfirmCancelInput, evalSiglusDirectionInput} from './input-state.js';
import type {SiglusJoypad} from './joypad.js';
import {parseMwndLayout, parseWakuConfig} from './mwnd.js';
import {
  clearSiglusMessageWaitState,
  shouldStopSiglusVoiceOnClear,
  siglusMessageAnimation,
  siglusShouldDisableReadSkip,
  type SiglusMwndFlowState,
} from './mwnd-flow.js';
import {
  siglusBtnSelCommand,
  siglusStageMwndCommand,
  type SiglusMwndCommandsState,
} from './mwnd-commands.js';
import {siglusDatabaseCnt} from './namae-cgtable.js';
import {
  emptyDrawObject,
  orderedObjects,
  type DrawObject,
  type ObjectIntEvent,
  type SiglusCaptureOptions,
} from './object-events.js';
import type {HistoryPoint, PlayerSave} from './save-restore.js';
import type {SiglusStageEffectSlot} from './screen-effects.js';
import {
  INTLIST_BIT_WIDTH,
  SCREEN_EVENT_TO_EFFECT,
  configIntPrefix,
  messageFrameWatchers,
  type ScriptFontOverride,
  type SyscomMenu,
  type SyscomMenuFlags,
  type SystemOption,
  type WipeRange,
} from './syscom-state.js';
import {siglusSyscomCommand, type SiglusSyscomCommandsState} from './syscom-commands.js';
import {
  siglusEditboxCommand,
  siglusG00bufCommand,
  siglusMathCommand,
  siglusMovieCommand,
  siglusScriptCommand,
  siglusSystemCommand,
  siglusTimewaitCommand,
  type SiglusSystemCommandsState,
} from './system-commands.js';
import type {SiglusHistoryEntry} from './text-layout.js';
import type {Argument, SiglusCommand, SiglusVm, Value} from './vm.js';
import {wipeSoftness} from './wipe.js';
import {siglusProceduralWipe} from './wipe-pipeline.js';
import type {RealCounter, SiglusWorld} from './world-state.js';

/**
 * Remaining `SiglusPlayer.command()` router extracted from player.ts
 * (anemoi SiglusEngine.exe 1.1.141.3, sha256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * exported as `siglusDispatchCommand(state, command)`.
 * `SiglusPlayer.prototype.command` is a thin delegate passing
 * `this as unknown as SiglusCommandRouterState`, so plain-object
 * `.call()` receivers (own-property stubs and prototype-created
 * players alike) keep working unchanged: every `state.*` access below
 * dispatches dynamically through the receiver, and the receiver's own
 * helper overrides (when a test double provides them) win over the
 * SiglusPlayer prototype helpers.
 *
 * Raw-x86 evidence (`objdump -d --x86-asm-syntax=intel`, anemoi;
 * function prologues spot-checked at the cited VAs): the global
 * dispatcher at 0x54fc20 routes roots 0..188 (cases cited inline:
 * 0x54cdbc selpoint, 0x550ec3 staged checkpoint copy leaf 0x65aa90,
 * 0x54fc20 case 0x8a..0x8d call-stack ops -> 0x5c71f0, 0x5540df mwnd
 * close, 0x55424e clear, 0x554d7a/0x554dcc text color, 0x551504
 * pen-offset store -> 0x553e80 member 84 at 0x554c3c); the stage
 * dispatcher at 0x566580 (spot-checked prologue; member 3 mwnd at
 * 0x5665e8 -> 0x553d50, member 5 btnselitem at 0x5666e3 -> 0x5556e0,
 * member 8 world at 0x566703 -> 0x56e560, EXCALL stage at 0x54d1ec /
 * 0x54d19e); the wipe entry at 0x56e0d0 (spot-checked prologue;
 * duration defaults and type-60 softness at 0x627d9d..0x627db9 /
 * leaf 0x61c210 inline); the message-box entry at 0x5692e0
 * (spot-checked prologue; %d formatter leaf 0x6baac0 and ID
 * normalization at 0x5698a8 inline); plus the per-root dispatchers
 * cited inline at their branch sites (syscom 0x569f60, script
 * 0x5631d0, movie 0x565100, editbox 0x5503b4, keylist 0x552ff0,
 * input 0x552c40/0x552e20, screen/quake 0x54d970/0x54ea00, math
 * 0x55eed0, database 0x55fb30/0x5612a0, strlist 0x55dfe0, cgtable
 * 0x55f780, mask 0x5502dc -> 0x560a20, counter lists 0x55fff9,
 * intlist 0x55d3d0). Extracted sub-dispatchers keep their own native
 * pins in syscom-commands.ts / mwnd-commands.ts / system-commands.ts /
 * audio-dispatch.ts; this router preserves their delegation order
 * and fall-through (undefined) semantics exactly.
 *
 * Player-facing helpers are invoked through `state` when present
 * (prototype delegates on real players, own-property stubs on plain
 * test doubles); no prototype-only helper is required beyond what
 * the original `this.*` calls required.
 */

export interface SiglusCommandRouterState {
  usesLegacyIncludes: boolean;
  game: {
    config: ReadonlyMap<string, string>;
    pack: {
      sceneNames: string[];
      scene(name: string): {commandNames: string[]};
    };
    saveKey: string;
    title: string;
  };
  display: SiglusDisplay;
  audio: SiglusAudio;
  vm: SiglusVm;
  joypad: SiglusJoypad;
  messageBox?: WindowsMessageBoxHost;
  messageFaces: Map<number, Map<number, DrawObject>>;
  mwndWindowOverrides?: SiglusMwndCommandsState['mwndWindowOverrides'];
  pendingText: boolean;
  msgAsyncMode377?: boolean;
  pageVoices: SiglusHistoryEntry['voices'];
  savePoint?: PlayerSave;
  stagedSelectionSave?: PlayerSave;
  selectionSaves: PlayerSave[];
  saveTitle: string;
  lastSelectionMessage: string;
  galleryFlags: Map<number, number>;
  cgFlags: Map<number, number>;
  cgTable: Map<string, number>;
  cgNameByFlag: Map<number, string>;
  cgEntryFlags?: readonly (number | undefined)[];
  cgTableDisabled: boolean;
  namaeValues: Map<number, string>;
  excallFlags: Map<number, number>;
  excallFlagSize?: number;
  excallAllocated: boolean;
  excallJoypadModeOverride: number;
  systemFont?: ScriptFontOverride;
  systemObjects?: Map<number, DrawObject>;
  systemBackObjects?: Map<number, DrawObject>;
  stageEffects: Map<string, SiglusStageEffectSlot>;
  maskEvents: Map<string, ObjectIntEvent>;
  objectsDirty: boolean;
  messageObjectsDirty: boolean;
  inputSampled: boolean;
  activeGroups: Set<number>;
  readonly systemCallActive: boolean;
  historyOpen: boolean;
  readonly skipping: boolean;
  readonly skipUnread: boolean;
  quakeStopped: boolean;
  pendingWipe?: Promise<void>;
  wipeKeyWaitMode: number;
  messagePointerAction?: {channel: number; scene: string; command: string};
  messagePointerChanged: boolean;
  readFlags: Map<string, Set<number>>;
  pageReadFlags: {scene: string; flag: number}[];
  readSkipEnabled: boolean;
  sceneCounters: Map<number, RealCounter>;
  systemCounters: Map<number, RealCounter>;
  system: Map<number, number>;
  worldsByPage?: Map<number, SiglusWorld[]>;
  btnSelItemsByPage?: Map<number, {name: string; objects?: Map<number, DrawObject>}[]>;
  backButtonGroups: Map<number, SiglusPendingGroup>;
  shareCapture?: Uint8Array;
  unhandledCommands: Map<string, {count: number; scene: string; line: number}>;
  scriptMessageAnimationsDisabled: boolean;
  scriptAutoSavePointDisabled?: boolean;
  backlog?: SiglusHistoryEntry[];
  historyNext?: boolean;
  historyPoints?: WeakMap<SiglusHistoryEntry, HistoryPoint>;
  msgbackCurrentPoint?: HistoryPoint;
  // Player helpers, invoked through the receiver exactly as the
  // original `this.*` calls did: SiglusPlayer prototype delegates on
  // real players, own-property stubs on plain test doubles.
  include(command: SiglusCommand): Promise<Value | undefined>;
  stagePath(path: number[]): number[];
  setGalleryFlag(bit: number, value: number): boolean;
  persistGalleryFlags(): void;
  syscomMenuFlags(menu: SyscomMenu): SyscomMenuFlags;
  rememberSelection(save: PlayerSave): void;
  captureSave(
    waitsForInput?: boolean,
    includeHistory?: boolean,
    commandResult?: number,
  ): PlayerSave;
  tickFrameActions(): Promise<void>;
  renderObjects(): Promise<void>;
  renderMessageObjects(): Promise<void>;
  nextInput(forceYield?: boolean): Promise<number>;
  sampleInputNow(): void;
  proceduralWipe(type: number, options: readonly number[]): ReturnType<typeof siglusProceduralWipe>;
  runWipeCommand(
    duration: number,
    spec: WipeSpec | undefined,
    waitFlag: boolean,
    speedMode?: number,
    range?: WipeRange,
    keyWaitMode?: number,
    startTime?: number,
  ): Promise<void>;
  beginMessage(): void;
  printMessage(value: string): Promise<void>;
  pageInput(continuesMessage?: boolean): Promise<void>;
  queueMessageAction(action: () => void): void;
  runSelbtn(command: SiglusCommand, cancelable: boolean): Promise<number>;
  mwndCommand?(command: SiglusCommand): Promise<Value | undefined> | Value | undefined;
  resolveNamae(key: string): number[];
  beginDayObjects(): void;
  appendHistory(entry: SiglusHistoryEntry): void;
  clearHistory(): void;
  historyCapacity(): number;
  counterCount?(): number;
  counter<K>(
    counters: Map<K, RealCounter>,
    id: K,
    member: number,
    args: SiglusCommand['args'],
  ): Value | undefined;
  delay(time?: number, skippable?: boolean, skipImmediately?: boolean): Promise<number>;
  worldCommand(
    page: number,
    member: number,
    path: number[],
    args: readonly Argument[],
  ): Promise<Value | undefined> | Value | undefined;
  btnSelCommand(
    page: number,
    path: number[],
    args: readonly Argument[],
    command: SiglusCommand,
  ): Promise<Value | undefined> | Value | undefined;
  objectCommand(command: SiglusCommand): Promise<Value | undefined>;
  effectCommand(
    key: string,
    tail: readonly number[],
    args: readonly Argument[],
  ): Promise<number | undefined>;
  resetButtonGroups(excall: boolean): void;
  selectGroup(
    group: number,
    cancel: boolean,
    args?: readonly Argument[],
    propKeyPrefix?: string,
  ): Promise<number>;
  groupCommand(
    group: number,
    command: number,
    args?: readonly Argument[],
    propKeyPrefix?: string,
  ): Value | undefined;
  releaseSystemObjects(): Promise<void>;
  waitAtPage(): Promise<void>;
  joypadDirectionState(direction: number, command: number): number;
  joypadDirectionConsume(direction: number): number;
  frameActionCounter(
    faPath: readonly number[],
    member: number,
    args?: SiglusCommand['args'],
  ): Value | undefined;
  startFrameAction(
    faPath: readonly number[],
    scene: string,
    endTime: number,
    command: string,
    extraArgs: readonly Argument[],
    realTime: boolean,
  ): Promise<void>;
  endFrameAction(faPath: readonly number[]): Promise<void>;
  isFrameActionEnding(faPath: readonly number[]): number;
  loadDatabase(index: number): Promise<SiglusDbs | undefined>;
  loadCgTable(): Promise<void>;
  cgFlagCount(): number;
  maskCnt(): number;
  invalidateMainObjects(): void;
  recordUnhandled(
    bucket: Map<string, {count: number; scene: string; line: number}>,
    path: readonly number[],
    scene?: string,
    line?: number,
  ): void;
  systemOption(option: SystemOption): boolean;
  playSystemSound(id: number): Promise<void>;
  waitAudio(channel: string, skippable: boolean): Promise<number>;
  storeCapture(
    name: string,
    x: number,
    y: number,
    options?: SiglusCaptureOptions,
  ): Promise<Uint8Array | undefined>;
  excallFlagCount?(): number;
}

export async function siglusDispatchCommand(
  state: SiglusCommandRouterState,
  command: SiglusCommand,
): Promise<Argument | undefined> {
  if (command.name) return state.usesLegacyIncludes ? state.include(command) : undefined;
  const {args} = command;
  const path = state.stagePath(command.path);
  const [root, member] = path;
  const n = (i: number) => Number(args[i] ?? 0);
  const s = (i: number) => String(args[i] ?? '');
  if (
    path.length >= 3 &&
    path.at(-2) === 0 &&
    (path.at(-3) === 79 ||
      path.at(-3) === 52 ||
      (path.length >= 5 && (path.at(-5) === 53 || path.at(-5) === 115) && path.at(-4) === -1))
  ) {
    return state.frameActionCounter(path.slice(0, -2), path.at(-1)!, args);
  }
  if (root === 32 && member === 3 && path.length === 3 && path[2] === 8) {
    const first = n(0);
    const last = n(1);
    const value = n(2);
    if (first < 0 || last < first || last - first > 1_000_000)
      throw new Error('Invalid Siglus gallery flag range');
    let changed = false;
    for (let bit = first; bit <= last; bit++) changed = state.setGalleryFlag(bit, value) || changed;
    if (changed) state.persistGalleryFlags();
    return 0;
  }
  if (path.length === 1) {
    switch (root) {
      case 57: // The 1.1.141.3 MWND receiver closes the active message (0x5540df).
        state.display.closeMessage();
        state.messageFaces.delete(state.display.messageWindow);
        state.pendingText = false;
        state.pageVoices = [];
        return 0;
      case 60: // Native 1.1.141.3 dispatches directly to the success return at 0x551e30.
        return 0;
      case 1: // global.selpoint (0x54cdbc)
        if (state.syscomMenuFlags('SAVE')[1]) state.rememberSelection(state.captureSave());
        break;
      case 149: // 1.1.141.3 at 0x550ec3 copies the current checkpoint to a temporary slot.
        // Native 0x550ed3 calls the checkpoint copy leaf 0x65aa90 (+0x10 ->
        // +0xf4), so later in-place savePoint edits (e.g. the thumbnail
        // store at global 80) must not leak into the staged checkpoint.
        state.stagedSelectionSave = state.savePoint ? {...state.savePoint} : undefined;
        break;
      case 150: // Commit the staged checkpoint to the selection history, then empty it.
        if (state.stagedSelectionSave) state.rememberSelection(state.stagedSelectionSave);
        state.stagedSelectionSave = undefined;
        break;
      case 80: // capture
        if (state.savePoint && !state.systemCallActive) {
          state.savePoint.thumbnail = state.display.captureThumbnail();
        } else if (state.savePoint) {
          const bgmPlayback = state.audio.bgmCheckpoint();
          state.savePoint = {
            ...state.savePoint,
            thumbnail: state.display.captureThumbnail(),
            gans: state.display.saveGans(),
            movieEffects: state.display.saveMovieEffects(),
            rectangleEffects: state.display.saveRectangleEffects(),
            sceneCovered: state.display.sceneCovered || undefined,
            bgm: bgmPlayback?.name,
            bgmPlayback,
            bgmLevel: state.audio.channelLevel('bgm'),
            pcmPlayback: state.audio.pcmCheckpoint(),
            voiceLevel: state.audio.channelLevel('voice'),
            seLevel: state.audio.channelLevel('se'),
            pcmLevel: state.audio.channelLevel('pcm'),
          };
        }
        return 0;
      case 81: // capture_free
        return 0;
      case 6: // disp
      case 96: // frame
        await state.tickFrameActions();
        await state.renderObjects();
        if (root === 6 && !state.inputSampled) {
          if (state.systemCallActive || state.activeGroups.size) await state.nextInput();
          state.sampleInputNow();
        }
        state.inputSampled = false;
        break;
      case 7:
      case 23: {
        // global.wipe (7) / global.wipe_all (23) (0x56e0d0 -> 0x6b3640):
        // named IDs: 0=type, 1=time, 2=speed_mode, 3=option[], 4=start_order, 5=end_order,
        // 6=start_layer, 7=end_layer, 8=wait (default 1), 9=key_wait_mode (default -1),
        // 10=real_time_flag, 11=start_time (ms, default 0)
        const positional = args.length - command.named.length;
        const parameter = (id: number) => {
          const index = command.named.indexOf(id);
          return index >= 0 ? args[positional + index] : id < positional ? args[id] : undefined;
        };
        const named = (id: number) => {
          const index = command.named.indexOf(id);
          return index >= 0 ? args[positional + index] : undefined;
        };
        const wipeType = Number(parameter(0) ?? 0);
        // 1.1.141.3 0x56e0d0 line 137: default wipe duration is 500ms (instant 0ms for type 1).
        const duration = wipeType === 1 ? 0 : Number(parameter(1) ?? 500);
        const speedMode = Number(parameter(2) ?? 0);
        const rawOptions = parameter(3);
        const options = Array.isArray(rawOptions) ? rawOptions.map((v) => Number(v)) : [];
        const waitFlag = parameter(8) === undefined ? true : Boolean(Number(parameter(8)));
        const keyWaitMode = named(9) === undefined ? -1 : Number(named(9)) | 0;
        const startTime = Number(named(11) ?? 0) | 0;
        const range: WipeRange = {
          startOrder: Number(named(4) ?? 0) | 0,
          endOrder: Number(named(5) ?? (root === 23 ? 2147483647 : 0)) | 0,
          startLayer: Number(named(6) ?? -2147483648) | 0,
          endLayer: Number(named(7) ?? 2147483647) | 0,
        };
        let spec: WipeSpec | undefined;
        // disc-130: anemoi 1.1.141.3 0x56e0d0 zero-fills omitted options.
        // Type 60 uses the stage dimensions at 0x627d9d..0x627db9 in either case.
        if (wipeType === 60) {
          const softness = Number(options[0] ?? 0);
          const quadrant = Number(options[1] ?? 0);
          const reverse = Boolean(options[2] ?? 0);
          spec = {
            // 1.1.141.3 0x61c210: negative softness maps to 0 (sharp edge), not 1.
            softness: wipeSoftness(softness),
            quadrant: quadrant >= 0 && quadrant < 4 ? quadrant : 0,
            reverse,
          };
        } else if (wipeType !== 0 && wipeType !== 1) {
          spec = state.proceduralWipe(wipeType, options);
        }
        await state.runWipeCommand(
          duration,
          spec,
          waitFlag,
          speedMode,
          range,
          keyWaitMode,
          startTime,
        );
        break;
      }
      case 8: {
        const window = n(0);
        state.display.selectMessageWindow(window);
        const waku = state.mwndWindowOverrides?.get(window)?.waku;
        if (waku) state.display.setMessageWakus(window, ...waku);
        state.messageObjectsDirty = true;
        await state.renderMessageObjects();
        break;
      }
      case 9:
      case 21:
      case 156: {
        // 1.1.142.1 JT 0x552e5c: global open, wait for text and name
        // dispatch to the current window via the shared tail at 0x5523a6.
        return siglusStageMwndCommand(
          state as unknown as SiglusMwndCommandsState,
          command,
          [38, 3, -1, state.display.messageWindow, root === 9 ? 1 : root === 21 ? 18 : 85],
          args,
        );
      }
      case 10: {
        const anime = siglusMessageAnimation(state as unknown as SiglusMwndFlowState, 'close');
        if (anime.type > 0 && anime.time > 0) {
          await state.display.closeMessageWithAnimation(anime);
        } else state.display.closeMessage();
        state.messageFaces.delete(state.display.messageWindow);
        state.pageVoices = [];
        state.pendingText = false;
        break;
      }
      case 11: // clear (1.1.141.3 0x55424e lines 289-314)
        state.display.clearText();
        state.messageFaces.delete(state.display.messageWindow);
        state.pageVoices = [];
        state.pendingText = false;
        clearSiglusMessageWaitState(
          state as unknown as SiglusMwndFlowState,
          state.display.messageWindow,
        );
        if (shouldStopSiglusVoiceOnClear(state as unknown as SiglusMwndFlowState))
          state.audio?.stop('voice', 100);
        break;
      case 12:
        state.beginMessage();
        if (command.readFlag !== undefined && command.readFlag >= 0) {
          if (
            siglusShouldDisableReadSkip(
              Boolean(state.readFlags.get(command.scene)?.has(command.readFlag)),
              state.skipUnread,
            )
          )
            state.readSkipEnabled = false;
          state.pageReadFlags.push({scene: command.scene, flag: command.readFlag});
        }
        await state.printMessage(s(0));
        break;
      case 13:
      case 115: // global.pp / mwnd 0x36 (0x54b340 -> 0x54f140 -> 0x650bd0)
        await state.pageInput(true);
        break;
      case 15:
      case 62:
        state.queueMessageAction(() => state.display.newline());
        break;
      case 14:
        await state.pageInput();
        break;
      case 16: {
        const textSize = args.length ? n(0) : undefined;
        state.queueMessageAction(() => state.display.setTextSize(textSize));
        break;
      }
      case 17: {
        // Native 1.1.141.3 at 0x554d7a/0x554dcc stores the per-window layer text color override.
        const color = args.length ? n(0) : -1;
        state.queueMessageAction(() => state.display.setMessageTextColor(color));
        break;
      }
      case 18:
        return executeSiglusMessageVoice(
          state as unknown as SiglusAudioDispatchState,
          command,
          9,
          state.display?.messageWindow ?? 0,
        );
      case 2: // global.owari: end script cleanly and return to title menu
        return state.vm.returnToMenu();
      case 138: // 1.1.141.3 0x54fc20 case 0x8a -> 0x5c71f0: del_call_stack(n)
        if (n(0) > 0) state.vm?.delCallStack(n(0) | 0);
        return 0;
      case 139: // 1.1.141.3 0x54fc20 case 0x8b: get_call_stack_cnt()
        return state.vm?.callStackCount() ?? 1;
      case 140: // 1.1.141.3 0x54fc20 case 0x8c -> 0x5c71f0: set_call_stack_cnt(n)
        state.vm?.setCallStackCount(n(0) | 0);
        return 0;
      case 141: // 1.1.141.3 0x54fc20 case 0x8d -> 0x5c71f0(1): clear_call_stack()
        state.vm?.clearCallStack();
        return 0;
      case 22:
        state.display.setMessageFrame(n(0));
        break;
      case 33: // global.wipe_end (0x6a7ff0)
        state.display.finishWipe();
        if (state.pendingWipe) {
          await state.pendingWipe;
          state.pendingWipe = undefined;
        }
        break;
      case 50: // global.mask_wipe_all (0x56e0d0 -> 0x6b3730)
      case 51: {
        // 1.1.141.3 0x56e0d0 lines 189-268:
        // positional: (mask_name, wipe_type?, time?, speed_mode?, options[]?)
        // named IDs: 0=type, 1=time, 2=speed_mode, 3=option[], 4=start_order, 5=end_order,
        // 6=start_layer, 7=end_layer, 8=wait (default 1), 9=key_wait_mode (default -1),
        // 10=real_time_flag, 11=start_time (ms, default 0)
        const positional = args.length - command.named.length;
        const named = (id: number) => {
          const index = command.named.indexOf(id);
          return index >= 0 ? args[positional + index] : undefined;
        };
        const maskName = s(0);
        const wipeType = Number(named(0) ?? (positional >= 2 ? args[1] : 0));
        const rawTime = Number(named(1) ?? (positional >= 3 ? args[2] : 500));
        const duration = wipeType === 1 ? 0 : rawTime;
        const speedMode = Number(named(2) ?? (positional >= 4 ? args[3] : 0));
        const rawOptions =
          named(3) ??
          (positional >= 5 && Array.isArray(args[4]) ? args[4] : args.find(Array.isArray));
        const options = Array.isArray(rawOptions) ? rawOptions.map((v) => Number(v)) : [];
        const waitFlag = named(8) === undefined ? true : Boolean(Number(named(8)));
        const keyWaitMode = named(9) === undefined ? -1 : Number(named(9)) | 0;
        const startTime = Number(named(11) ?? 0) | 0;
        const range: WipeRange = {
          startOrder: Number(named(4) ?? 0) | 0,
          endOrder: Number(named(5) ?? (root === 50 ? 2147483647 : 0)) | 0,
          startLayer: Number(named(6) ?? -2147483648) | 0,
          endLayer: Number(named(7) ?? 2147483647) | 0,
        };
        const softness = wipeSoftness(Number(options[0] ?? 0));
        const reverse = Boolean(options[1] ?? 0);
        const mask =
          wipeType === 1 || !maskName
            ? undefined
            : await state.display.loadMaskWipe(maskName, softness, reverse);
        await state.runWipeCommand(
          duration,
          mask,
          waitFlag,
          speedMode,
          range,
          keyWaitMode,
          startTime,
        );
        break;
      }
      case 54: // global.timewait (0x54ffec)
        return siglusTimewaitCommand(state as unknown as SiglusSystemCommandsState, false, command);
      case 55: // global.timewait_key (0x550057)
        return siglusTimewaitCommand(state as unknown as SiglusSystemCommandsState, true, command);
      case 61: {
        const ruby = s(0);
        if (ruby) state.beginMessage();
        state.queueMessageAction(() => state.display.annotate(ruby));
        break;
      }
      case 19:
        // Native 1.1.141.3 0x54fc20 case 0x13 -> 0x55173c delegates
        // global.sel to the active MWND receiver's selection handler (op 5).
        if (typeof state.mwndCommand === 'function') return state.mwndCommand(command);
        return state.runSelbtn(command, false);
      case 76:
      case 77:
        return state.runSelbtn(command, root === 77);
      case 90:
        return executeSiglusMessageVoice(
          state as unknown as SiglusAudioDispatchState,
          command,
          26,
          state.display?.messageWindow ?? 0,
        );
      case 91:
        return executeSiglusMessageVoice(
          state as unknown as SiglusAudioDispatchState,
          command,
          27,
          state.display?.messageWindow ?? 0,
        );
      case 93: // global.next_msg (0x5da150: multi-message sub-block advance)
        break;
      case 108: // global.namae (0x5bee20 -> 0x6791b0, ret=strref(23))
        return state.resolveNamae(s(0));
      case 158: // global.get_line_no (0x54cd14)
        return command.line;
      case 41: {
        const [slot, name] = typeof args[0] === 'number' ? [n(0), s(1)] : [0, s(0)];
        const window = state.display.messageWindow;
        let faces = state.messageFaces.get(window);
        if (!faces) state.messageFaces.set(window, (faces = new Map()));
        const object = emptyDrawObject();
        object.name = name;
        object.visible = Boolean(name);
        // Native draw adds the per-slot FACE.nnn.POS offset to the window
        // position per face (0x5f36c0 float adds); bake it into the object.
        if (state.game?.config) {
          const wakuNo =
            state.mwndWindowOverrides?.get(window)?.waku?.[0] ??
            parseMwndLayout(state.game.config, window).wakuNo;
          const facePos =
            wakuNo >= 0 ? parseWakuConfig(state.game.config, wakuNo).facePosList[slot] : undefined;
          if (facePos) {
            object.x = facePos[0];
            object.y = facePos[1];
          }
        }
        if (name) object.frames[0] = await state.display.objectGraphic(name, 0);
        faces.set(slot, object);
        await state.display.showMessageFaces?.(orderedObjects(faces));
        return 0;
      }
      case 68: // global.koe_stop (1.1.141.3 0x54fc20 case 0x44 -> 0x612760: default fade 100ms)
        return executeSiglusKoeCommand(
          state as unknown as SiglusAudioDispatchState,
          root,
          command,
          state.display?.messageWindow ?? 0,
        );
      case 69: // global.koe_check
        return executeSiglusKoeCommand(
          state as unknown as SiglusAudioDispatchState,
          root,
          command,
          state.display?.messageWindow ?? 0,
        );
      case 85: // global.koe_wait
        return executeSiglusKoeCommand(
          state as unknown as SiglusAudioDispatchState,
          root,
          command,
          state.display?.messageWindow ?? 0,
        );
      case 99: // global.koe_wait_key
        return executeSiglusKoeCommand(
          state as unknown as SiglusAudioDispatchState,
          root,
          command,
          state.display?.messageWindow ?? 0,
        );
      case 87:
      case 88:
      case 89: {
        return executeSiglusKoeCommand(
          state as unknown as SiglusAudioDispatchState,
          root,
          command,
          state.display?.messageWindow ?? 0,
        );
      }
      case 72:
        state.messageFaces.delete(state.display.messageWindow);
        state.display.clearFace();
        break;
      case 74:
        state.saveTitle = s(0);
        break;
      case 75:
        return state.saveTitle ?? '';
      case 103: {
        // 1.1.141.3 0x54fc20 case 0x67 -> 0x6b3800: named(0) = key_wait_mode (default -1).
        const positional = args.length - command.named.length;
        const idx0 = command.named.indexOf(0);
        const keyWaitMode = idx0 >= 0 ? n(positional + idx0) | 0 : -1;
        if (state.pendingWipe) {
          const prevMode = state.wipeKeyWaitMode;
          state.wipeKeyWaitMode = keyWaitMode;
          try {
            await state.pendingWipe;
          } finally {
            state.pendingWipe = undefined;
            state.wipeKeyWaitMode = prevMode === keyWaitMode ? -1 : prevMode;
          }
        }
        return 0;
      }
      case 131:
        return command.scene;
      case 84:
        break; // Message-block boundaries delimit CD_NAME / CD_TEXT.
      case 95:
        // Global 95 aliases mwnd member 31 (JT[95]=0x551531 stores 0x1f at
        // 0x551537 -> tail 0x5513a6 -> mwnd dispatcher 0x553e80, JT[36]=
        // 0x554a19 `mov byte ptr [[0xae1a84]+0x377],1` at 0x554a1e): the
        // async-message byte tested by the reveal gate (cmp +0x377 at
        // 0x65a7a7). The following message blocks reveal asynchronously.
        state.msgAsyncMode377 = true;
        break;
      case 120:
        state.display.setMessageSlide(
          state.scriptMessageAnimationsDisabled || state.systemOption('NO_MWND_ANIME_ONOFF')
            ? 0
            : n(0),
        );
        break;
      case 122:
        state.display.setMessageSlide();
        break;
      case 151: {
        // Native 1.1.141.3 0x551504 stores mwnd member 0x54 and jumps to the
        // shared tail 0x5513a6, which resolves the current mwnd via 0x6598f0
        // and dispatches 0x553e80 member 84 (0x554c3c pen offset) — the same
        // handler as stage.mwnd[84], not a CSS translate of the window.
        if (args.length === 0) state.display.resetMwndPenOffset?.();
        else if (args.length === 2) state.display.setMwndPenOffset?.(n(0) | 0, n(1) | 0);
        break;
      }
      case 152:
      case 153:
      case 154:
      case 155:
      case 159:
      case 160:
      case 161:
        return executeSiglusKoeCommand(
          state as unknown as SiglusAudioDispatchState,
          root,
          command,
          state.display?.messageWindow ?? 0,
        );
      case 110: // global.check_selpoint (0x54cdd9)
        return Number(state.selectionSaves.length > 0);
      case 111: // global.clear_selpoint (0x54cdcf)
        state.selectionSaves.length = 0;
        state.stagedSelectionSave = undefined;
        break;
      case 144: {
        // 1.1.141.3 0x54fc20 case 0x90 (1.1.102.1 0x52579b -> 0x635c10 -> 0x5e7ca0):
        // named IDs: 0=end_order, 1=end_layer, 2=disp_flag (default 1), 3=width, 4=height.
        const named = command.named ?? [];
        const positional = args.length - named.length;
        const namedNum = (id: number, fallback: number): number => {
          const index = named.indexOf(id);
          return index < 0 ? fallback : n(positional + index) | 0;
        };
        const limit: [number, number] = [namedNum(0, 0x7fffffff), namedNum(1, 0x7fffffff)];
        const width = Math.max(0, namedNum(3, 0));
        const height = Math.max(0, namedNum(4, 0));
        const timestamp = Math.floor(Date.now() / 1000);
        return (await state.storeCapture(`${timestamp}.png`, width, height, {limit}))
          ? timestamp | 0
          : 0;
      }
      case 113:
        state.savePoint = undefined;
        break;
      case 116:
        return state.display.messageWindow;
      case 36:
        if (command.scene === '__sys_day_change') state.beginDayObjects();
        state.savePoint = state.captureSave(false, true, 1);
        return 0;
      case 112:
        return Number(Boolean(state.savePoint));
      case 0: {
        // global.message_box (native 0x5692e0 -> 0x61aae0 MessageBoxW)
        // Text is arg0: int args go through the %d formatter leaf 0x6baac0
        // (push $0xa at 0x569881/0x569906), string args verbatim. The raw
        // MessageBox ID is normalized by the caller (IDOK→0 at 0x5698a8,
        // IDCANCEL→1); with no host the OK normalization 0 stands.
        if (state.messageBox) {
          const text = typeof args[0] === 'number' ? String(n(0)) : s(0);
          const raw = await state.messageBox.messageBox(text, state.game.title, 0);
          return raw === 2 ? 1 : 0;
        }
        break;
      }
      case 114: {
        // global.insert_msgbk_img (1.1.141.3 0x5516f2 -> 0x680ee0): (filename, x).
        // Native creates a typed image backlog entry (type byte 1, x dword
        // at +0x20c, filename wstring at +0x4), rendered as a graphic in
        // the backlog instead of literal text.
        const imageX = args.length >= 2 ? n(1) | 0 : 0;
        state.appendHistory({name: '', text: [{text: '', image: s(0), imageX}], voices: []});
        // Native 0x680ee0 -> 0x680f73 (call 0x5e4070): mark historyNext after an image
        // entry so subsequent text or msgbk commands open a new backlog row.
        state.historyNext = true;
        break;
      }
      case 164: // 1.1.102.1 mode 5 (0x635b00 -> 0x5ec770) includes the configured overlay.
        if (state.objectsDirty) await state.renderObjects();
        state.shareCapture = await state.display.capturePng(0, 0, {
          overlay: state.game.config.get('TWITTER.OVERLAP_IMAGE')?.split('"')[1],
        });
        break;
      case 165: // 1.1.102.1 (0x635b30) frees the separate mode-5 capture.
        state.shareCapture = undefined;
        break;
      case 118:
        state.clearHistory();
        break;
      case 162:
        return state.lastSelectionMessage;
      default:
        return undefined;
    }
    return 0;
  }
  if (root === 40 && member === 1 && path.length === 2) {
    // Native 1.1.141.3 C_elm_counter_list (0x55fff9..0x560018): get_size.
    return typeof state.counterCount === 'function' ? state.counterCount() : 16;
  }
  if (root === 40 && member === -1 && path.length === 4) {
    const id = path[2]! | 0;
    const operation = path[3]!;
    const limit = typeof state.counterCount === 'function' ? state.counterCount() : 16;
    if (id < 0 || id >= limit) return 0;
    if (operation === 6 || operation === 8) {
      // 1.1.102.1 (0x533c17 -> 0x64b4f0) yields to the frame loop while waiting.
      // A newly enabled object, such as the staff roll, must be drawn first.
      await state.renderObjects();
      const elapsed = state.counter(state.sceneCounters, id, 1, []) ?? 0;
      return state.delay(n(0) - Number(elapsed), operation === 8);
    }
    return state.counter(state.sceneCounters, id, operation, args);
  }
  if ((root === 37 || root === 38) && member === 8)
    return state.worldCommand(root, member, path, args);
  if ((root === 37 || root === 38) && member === 5)
    return state.btnSelCommand(root, path, args, command);
  if ((root === 37 || root === 38) && member === 2) return state.objectCommand({...command, path});
  if ((root === 37 || root === 38) && member === 3) {
    // Native 1.1.141.3 0x553e80 (jump table 0x555520): stage.mwnd[idx].*
    // (extracted to mwnd-commands.ts; undefined = fall through).
    const mwndResult = await siglusStageMwndCommand(
      state as unknown as SiglusMwndCommandsState,
      command,
      path,
      args,
    );
    if (mwndResult !== undefined) return mwndResult;
  }
  if (root === 65) {
    if (member === 13 && path.length === 3) {
      const operation = path[2];
      if (operation === 98 || operation === 99) {
        // The EXCALL override belongs to its own native context (0x54d31e–0x54d348).
        state.excallJoypadModeOverride = operation === 98 ? n(0) | 0 : -1;
        return 0;
      }
      if (operation === 100) return state.excallJoypadModeOverride ?? -1;
      // Native 1.1.141.3 0x54d24e (jump table 0x54d42c, excall.script font overrides):
      // 0x57=set_font_name, 0x58=get_font_name, 0x59=init_font_name,
      // 0x5a=set_font_futoku, 0x5b=init_font_futoku, 0x5c=get_font_futoku,
      // 0x5d=set_font_shadow, 0x5e=init_font_shadow, 0x5f=get_font_shadow
      const font = (state.systemFont ??= {});
      switch (path[2]) {
        case 87:
          font.name = s(0);
          return 0;
        case 88:
          return font.name ?? '';
        case 89:
          font.name = undefined;
          return 0;
        case 90:
          font.bold = n(0) | 0;
          return 0;
        case 91:
          font.bold = undefined;
          return 0;
        case 92:
          return font.bold ?? -1;
        case 93:
          font.shadow = n(0) | 0;
          return 0;
        case 94:
          font.shadow = undefined;
          return 0;
        case 95:
          return font.shadow ?? -1;
      }
    }
    if (member === 7 && (path.length === 3 || (path.length === 4 && INTLIST_BIT_WIDTH[path[2]!]))) {
      // Native 1.1.141.3 0x54d0c4 -> 0x55d3d0: excall.f full C_elm_int_list + bit-view commands.
      const bitWidth = path.length === 4 ? INTLIST_BIT_WIDTH[path[2]!]! : 32;
      const op = path[path.length - 1]!;
      const limit = typeof state.excallFlagCount === 'function' ? state.excallFlagCount() : 1000;
      const viewLimit = limit * (32 / bitWidth);
      const writeBit = (idx: number, val: number): void => {
        if (bitWidth === 32) {
          if (idx < 0 || idx >= limit) return;
          state.excallFlags.set(idx, val | 0);
          return;
        }
        // Native bit leaves form bitPos=idx*w in int32 (0x5d288a `leal
        // (,%eax,4)`) and bounds-check bitPos>>5; the multiply wraps
        // (Pillar2 #390-#394).
        const bitPos = Math.imul(idx, bitWidth);
        if (bitPos < 0) return;
        const wordIdx = bitPos >> 5;
        if (wordIdx >= limit) return;
        const mask = (1 << bitWidth) - 1;
        const shift = bitPos & 31;
        const cur = state.excallFlags.get(wordIdx) ?? 0;
        state.excallFlags.set(wordIdx, (cur & ~(mask << shift)) | ((val & mask) << shift));
      };
      if (op === 1) {
        const start = n(0) | 0;
        for (let i = 1; i < args.length; i++) writeBit((start + i - 1) | 0, Number(args[i]) | 0);
        return 0;
      }
      if (op === 2) {
        // Native 0x55d64f -> 0x560cd0: excall.f is resizable (excall.alloc calls 0x560cd0).
        const next = Math.max(0, n(0) | 0);
        state.excallFlagSize = next;
        for (const key of [...state.excallFlags.keys()]) {
          if (key >= next) state.excallFlags.delete(key);
        }
        return 0;
      }
      if (op === 8) {
        const first = n(0) | 0;
        const last = n(1) | 0;
        const fill = args.length >= 3 ? n(2) | 0 : 0;
        const lo = Math.max(0, first);
        const hi = Math.min(viewLimit - 1, last);
        for (let i = lo; i <= hi; i++) writeBit(i, fill);
        return 0;
      }
      if (op === 9) return viewLimit;
      if (op === 10) {
        state.excallFlags.clear();
        return 0;
      }
    }
    if (member === 6 && path.length === 3 && path[2] === 1) {
      // get_size (0x55fff9..0x560018) reads the preset list size even before
      // EXCALL allocation (Wave-6 #157); only indexed operations are guarded.
      return typeof state.counterCount === 'function' ? state.counterCount() : 16;
    }
    if (member === 6 && path.length === 5 && path[2] === -1) {
      // Native guard 0x54d089..0x54d096 (byte [receiver+0x868] clear,
      // context byte [edx+0x18] clear) jumps to the success tail
      // 0x54d3ff (`mov al,1`): handled, result slot left at its zero
      // default. Returning undefined here would make the VM throw
      // `Unsupported Siglus command` (vm.ts), which native never does
      // (it logs at 0xa50a04 only when that context byte is set).
      if (state.excallAllocated === false) return 0;
      const id = path[3]! | 0;
      const operation = path[4]!;
      const limit = typeof state.counterCount === 'function' ? state.counterCount() : 16;
      if (id < 0 || id >= limit) return 0;
      if (operation === 6 || operation === 8) {
        await state.renderObjects();
        const elapsed = state.counter(state.systemCounters, id, 1, []) ?? 0;
        return state.delay(n(0) - Number(elapsed), operation === 8);
      }
      return state.counter(state.systemCounters, id, operation, args);
    }
    if (
      (member === 1 || member === 2) &&
      path[2] === 6 &&
      path.length === 4 &&
      (path[3] === 1 || path[3] === 2)
    ) {
      // 1.1.141.3 0x566580 lines 2258-2270: excall stage.objbtngroup.alloc(1)/free(2) resets EXCALL groups.
      // Unallocated: native guard 0x54d085..0x54d096 -> success tail
      // 0x54d3ff (handled, zero result), never an unsupported-command throw.
      if (state.excallAllocated === false) return 0;
      state.resetButtonGroups(true);
      return 0;
    }
    if ((member === 1 || member === 2) && path[2] === 6 && path.length === 6 && path[3] === -1) {
      // Native 0x54d089 allocation guard (above) precedes the stage dispatch.
      // Unallocated: handled no-op with the zero result slot (success tail
      // 0x54d3ff); undefined would surface in the VM as an unsupported
      // command (e.g. __lib_input start_cancel 65.1.6.-1.*.10).
      if (state.excallAllocated === false) return 0;
      // Native lookup 0x566dc0 treats the index as a signed dword (js at
      // 0x566df3 rejects negatives); the EXCALL partition offset wraps int32.
      // A rejected lookup (negative index, or the wrapped partition offset
      // also negative) is a handled no-op on the dispatcher's success tail:
      // the result slot keeps its zero default, never an unsupported throw.
      const index = path[4]! | 0;
      if (index < 0) return 0;
      const group = (100_000 + index) | 0;
      const propKeyPrefix = `${path[0]}.${member}.6.-1.${index}`;
      if (group < 0) return 0;
      if (path[5] === 0 || path[5] === 1)
        return state.selectGroup(group, path[5] === 1, args, propKeyPrefix);
      return state.groupCommand(group, path[5]!, args, propKeyPrefix);
    }
    if ((member === 1 || member === 2) && state.excallAllocated === false) {
      // Native 1.1.141.3 EXCALL dispatcher guard 0x54d085..0x54d096:
      // cmp byte [eax+0x868],0 (allocated flag) jne dispatch; when clear
      // and context byte [edx+0x18] clear it jumps straight to the
      // success tail 0x54d3ff (`mov al,1`), otherwise it logs sev7
      // (string 0xa50a04) and reaches the same tail. Stage dispatches
      // (world/mwnd/btnsel/effect/object, members 0..3 routes at
      // 0x54d195/0x54d1c7/0x54d1ff -> 0x566580) therefore never run on an
      // unallocated EXCALL stage: handled with the zero result slot,
      // never an unsupported throw. Ginharu's _01sl_common -> _00grp
      // touches EXCALL objects before allocation in direct runs and
      // faulted here (`65.0...93.-1.30.38`) before this guard.
      return 0;
    }
    if ((member === 1 || member === 2) && path[2] === 8) {
      // 1.1.141.3 0x54d195/0x54d1c7 -> 0x566580 (member 8 = world_list -> 0x56e560)
      return state.worldCommand(650 + member, 8, [650 + member, ...path.slice(2)], args);
    }
    if ((member === 1 || member === 2) && path[2] === 3) {
      // 1.1.141.3 0x54d1ec (member 1, +0x8fc) / 0x54d19e (member 2) ->
      // 0x566580 member 3 = mwnd_list -> 0x553d50 -> 0x553e80. The web
      // display models a single front message window, so EXCALL stage
      // mwnd shares the front [38, 3, ...] receiver like the indexed
      // EXCALL form routed by siglusStagePath (0x54d0cc).
      const mwndPath = [38, 3, ...path.slice(3)];
      const mwndResult = await siglusStageMwndCommand(
        state as unknown as SiglusMwndCommandsState,
        command,
        mwndPath,
        args,
      );
      if (mwndResult !== undefined) return mwndResult;
    }
    if ((member === 1 || member === 2) && path[2] === 5) {
      // 1.1.141.3 0x54d195/0x54d1c7 -> 0x566580 (member 5 = btnselitem_list -> 0x5556e0
      // at stage+0x4cc, 0x5666e3): the EXCALL stage owns its btnsel items, so they
      // live on the EXCALL world pages 651/652 (member+650, like member 8 worlds)
      // instead of overwriting the main front page 38. The zero-alias
      // [65,-1,0,1,5,...] form still aliases main front via siglusStagePath.
      const btnPage = 650 + member;
      const btnPath = [btnPage, 5, ...path.slice(3)];
      return siglusBtnSelCommand(
        state as unknown as SiglusMwndCommandsState,
        btnPage,
        btnPath,
        args,
        {
          ...command,
          path: btnPath,
        },
      );
    }
    if ((member === 1 || member === 2) && path[2] === 4 && path[3] === -1 && path.length >= 6) {
      // 1.1.141.3 0x54d195/0x54d1c7 -> 0x566580 (member 4 = effect_list -> 0x54e140)
      return state.effectCommand(`65.${member}.${path[4]}`, path.slice(5), args);
    }
    if (path.length === 3 && (member === 1 || member === 2) && path[2] === 2) return undefined;
    if ((member === 1 || member === 2) && path[2] === 2)
      return state.objectCommand({...command, path});
    if (path.length === 2 && member === 8) return Number(state.excallAllocated);
    if (path.length === 2 && member === 12) {
      // 1.1.102.1 (0x522300): the system-call flag differs from EXCALL allocation.
      return Number(state.systemCallActive);
    }
    if (path.length === 2 && member === 4) {
      state.excallAllocated = true;
      state.systemObjects = new Map();
      state.systemBackObjects = new Map();
      state.excallFlags.clear();
      state.excallFlagSize = undefined;
      state.worldsByPage?.delete(651);
      state.worldsByPage?.delete(652);
      state.btnSelItemsByPage?.delete(651);
      state.btnSelItemsByPage?.delete(652);
      for (const key of [...(state.stageEffects?.keys() ?? [])]) {
        if (key.startsWith('65.')) state.stageEffects.delete(key);
      }
      // Fresh EXCALL partition: no EXCALL quake may shake the new menu
      // (native alloc leaf 0x5cb5f0 stage construction, 0x566580 member 7).
      state.display.clearExcallQuakes?.();
      return 0;
    }
    if (path.length === 2 && member === 5) {
      await state.releaseSystemObjects();
      state.systemFont = undefined;
      return 0;
    }
  }
  if (
    (root === 37 || root === 38) &&
    member === 6 &&
    path.length === 3 &&
    (path[2] === 1 || path[2] === 2)
  ) {
    // 1.1.141.3 0x566580 lines 2258-2270: stage.objbtngroup.alloc(1)/free(2).
    if (root === 37) {
      clearGroupPageProperties(state as unknown as SiglusButtonGroupState, '37');
      for (const group of [...state.backButtonGroups.keys()]) {
        if (group < 100_000) state.backButtonGroups.delete(group);
      }
    } else {
      state.resetButtonGroups(false);
    }
    return 0;
  }
  if ((root === 37 || root === 38) && member === 6 && path.length === 5 && path[2] === -1) {
    // Native lookup 0x566dc0: signed dword index, negatives (js 0x566df3)
    // reject to the handled success tail (zero result slot), like the
    // EXCALL form above — undefined would surface as an unsupported throw.
    const group = path[3]! | 0;
    if (group < 0) return 0;
    const propKeyPrefix = `${root}.6.-1.${group}`;
    if (root === 38 && (path[4] === 0 || path[4] === 1))
      return state.selectGroup(group, path[4] === 1, args, propKeyPrefix);
    return state.groupCommand(group, path[4]!, args, propKeyPrefix);
  }
  if (root === 63) {
    const syscomResult = await siglusSyscomCommand(
      state as unknown as SiglusSyscomCommandsState,
      member,
      command,
    );
    if (syscomResult !== undefined) return syscomResult;
  }
  if (root === 64) {
    // Native 1.1.141.3 0x5631d0 (jump table 0x563ad0): script.*
    // (extracted to system-commands.ts; undefined = fall through).
    const scriptResult = siglusScriptCommand(
      state as unknown as SiglusSystemCommandsState,
      member,
      command,
    );
    if (scriptResult !== undefined) return scriptResult;
  }
  if (root === 20) {
    // Native 1.1.141.3 0x565100: mov.* (extracted to system-commands.ts).
    const movieResult = await siglusMovieCommand(
      state as unknown as SiglusSystemCommandsState,
      member,
      command,
    );
    if (movieResult !== undefined) return movieResult;
  }
  if (root === 97) {
    // Native 1.1.141.3 global case 0x61 at 0x5503b4: editbox.*
    // (extracted to system-commands.ts; undefined = fall through).
    const editboxResult = siglusEditboxCommand(
      state as unknown as SiglusSystemCommandsState,
      member,
      path,
      command,
    );
    if (editboxResult !== undefined) return editboxResult;
  }
  if (root === 24) {
    // keylist (1.1.141.3 0x552ff0 -> 0x553230 / 0x6c0ba0 / 0x6c0c00)
    if (member === -1 && path.length === 4) {
      const key = path[2]!;
      const operation = path[3]!;
      // 1.1.141.3 0x552ff0 0x55302d–0x55304c rejects any key index above 0xFF; only the
      // input receiver (root 86) resolves 0x400..0x405 through 0x645a20.
      if (key < 0 || key >= 256) return 0;
      return state.display.virtualKeyState(key, operation);
    }
    if (member === 0 || member === 1) {
      // 1.1.141.3 0x552ff0 lines 463-491: 0=wait, 1=wait_key.
      await state.waitAtPage();
      return 0;
    }
    if (member === 3) {
      state.display.clearKeyInput();
      return 0;
    }
    if (member === 5) {
      state.display.sampleKeyInput();
      return 0;
    }
  }
  if (root === 145) {
    const backlogState = state as unknown as SiglusBacklogState<HistoryPoint>;
    const prevLast = backlogState.backlog?.at(-1);
    const wasFreshEntry =
      Boolean(backlogState.historyNext) || !prevLast || prevLast.text.length === 0;
    const result = executeSiglusMsgbkCommand(
      backlogState,
      member,
      args,
      command.named,
      state.game?.pack?.sceneNames,
      state.historyCapacity(),
    );
    if (result !== undefined) {
      // Native 0x659a39..0x659a56 & 0x680d40: voices played prior to explicit
      // msgbk commands belong to those entries and must not leak onto a later
      // unvoiced message window page.
      if (member === 1 || member === 2 || member === 3 || member === 4 || member === 6) {
        state.pageVoices = [];
      }
      // Native 0x65a949..0x65a975: tnm_msg_back_add_msg advances the
      // MESSAGE_BACK_SAVE.INTERVAL counter whenever a new backlog entry
      // receives its first text (both mwnd pages and msgbk.insert_msg/add_msg).
      const curLast = backlogState.backlog?.at(-1);
      const createdNewTextEntry =
        (member === 1 || member === 3) &&
        Boolean(curLast?.text.length) &&
        (member === 1 || wasFreshEntry);
      if (createdNewTextEntry && curLast) {
        const positional = args.length - command.named.length;
        const noSaveIdx = command.named.indexOf(2);
        const noSave = noSaveIdx >= 0 && Boolean(Number(args[positional + noSaveIdx] ?? 0));
        // Native 0x65a912: no_save_flag == 1 skips before incrementing the
        // MESSAGE_BACK_SAVE.INTERVAL counter at 0x65a95f.
        const shouldCapture = !noSave
          ? siglusShouldCaptureHistoryPoint(backlogState, state.game?.config)
          : false;
        const canSave =
          !noSave &&
          !state.scriptAutoSavePointDisabled &&
          (typeof state.syscomMenuFlags !== 'function' ||
            (state.syscomMenuFlags('SAVE')[1] && state.syscomMenuFlags('LOAD')[1]));
        if (
          shouldCapture &&
          canSave &&
          backlogState.historyPoints &&
          !backlogState.historyPoints.has(curLast) &&
          typeof state.captureSave === 'function' &&
          typeof state.vm?.checkpoint === 'function' &&
          Boolean((state as unknown as {root?: {dataset?: unknown}}).root?.dataset)
        ) {
          const snap = state.captureSave(true, false);
          backlogState.msgbackCurrentPoint = snap;
          backlogState.historyPoints.set(curLast, snap);
        }
      }
      return result;
    }
  }
  if (root === 86 && member === 2) {
    state.display.clearInput();
    return 0;
  }
  if (root === 86 && member === 3) {
    await state.nextInput(true);
    state.sampleInputNow();
    state.inputSampled = true;
    return 0;
  }
  if (root === 86 && (member === 4 || member === 5)) {
    // 1.1.141.3 0x552c40: 4=input.wait, 5=input.wait_key.
    await state.waitAtPage();
    return 0;
  }
  if (root === 86 && (member === 0 || member === 1) && path.length === 3) {
    return evalSiglusConfirmCancelInput(
      {
        mouseState: (button, op) => state.display.inputState(button, op),
        consumeMouseHold: (button) => state.display.consumeMouseHold(button),
        virtualKeyState: (vk, op) => state.display.virtualKeyState(vk, op),
        consumeKeyHold: (vk) => state.display.consumeKeyHold(vk),
        isKeyDisabled: (vk) => state.display.isShortcutKeyDisabled?.(vk) ?? false,
        joypadState: (code, op) => state.joypad.state(code, op),
        joypadConsumeHold: (code) => state.joypad.consumeHold(code),
        joypadDirectionState: (dir, op) => state.joypadDirectionState(dir, op),
        joypadDirectionConsume: (dir) => state.joypadDirectionConsume(dir),
      },
      member,
      path[2]!,
      !state.systemCallActive && !state.historyOpen,
    );
  }
  if (root === 86 && member !== undefined && member >= 6 && member <= 9 && path.length === 3) {
    return evalSiglusDirectionInput(
      {
        mouseState: (button, op) => state.display.inputState(button, op),
        consumeMouseHold: (button) => state.display.consumeMouseHold(button),
        virtualKeyState: (vk, op) => state.display.virtualKeyState(vk, op),
        consumeKeyHold: (vk) => state.display.consumeKeyHold(vk),
        isKeyDisabled: (vk) => state.display.isShortcutKeyDisabled?.(vk) ?? false,
        joypadState: (code, op) => state.joypad.state(code, op),
        joypadConsumeHold: (code) => state.joypad.consumeHold(code),
        joypadDirectionState: (dir, op) => state.joypadDirectionState(dir, op),
        joypadDirectionConsume: (dir) => state.joypadDirectionConsume(dir),
      },
      member - 6,
      path[2]!,
      !state.systemCallActive && !state.historyOpen,
    );
  }
  if (root === 86 && member === 10) {
    // 1.1.141.3 0x552dc3: input.get_last_input_device (0 = keyboard/mouse).
    return 0;
  }
  if (
    ((root === 37 || root === 38) && member === 4 && path[2] === -1 && path.length >= 5) ||
    (root === 70 && member === 31 && path[2] === -1 && path.length >= 5)
  ) {
    return state.effectCommand(`${root}.${path[3]}`, path.slice(4), args);
  }
  if (root === 70 && path.length === 3) {
    // 1.1.141.3 0x54d970 (screen): direct screen intEvent channels alias screen.effect[0] (0x55db90).
    const mappedChannel = SCREEN_EVENT_TO_EFFECT[member!];
    if (mappedChannel !== undefined)
      return state.effectCommand('70.0', [mappedChannel, path[2]!], args);
  }
  if (root === 70 && member === 9) {
    const idx = n(0) | 0;
    if (idx < 0) return 0;
    // Native handler 0x54d9f7: signed gate `CNT <= idx` exits silently
    // (0x54da10); CNT defaults to 16 (ctor preset 0x697d57), %d-parsed
    // (prefix grammar, int32 wrap) and validator-clamped to [0,256].
    // The %d leaf (0x6be110) skips only ASCII whitespace, so NBSP/BOM
    // must not introduce a count (preset 16 retained).
    const cntMatch = /^[ \t\n\v\f\r]*([+-]?)(\d+)/.exec(state.game.config.get('SHAKE.CNT') ?? '');
    let shakeCnt = 16;
    if (cntMatch) {
      let parsed = 0;
      for (const ch of cntMatch[2]!) parsed = (Math.imul(parsed, 10) + (ch.charCodeAt(0) - 48)) | 0;
      if (cntMatch[1] === '-') parsed = -parsed | 0;
      shakeCnt = Math.max(0, Math.min(256, parsed));
    }
    if (idx >= shakeCnt) return 0;
    const raw = state.game.config.get(`SHAKE.${String(idx).padStart(3, '0')}`) ?? '';
    const steps: [number, number, number][] = [];
    for (const m of raw.matchAll(
      /\([ \t\n\v\f\r]*(-?\d+)[ \t\n\v\f\r]*,[ \t\n\v\f\r]*(-?\d+)[ \t\n\v\f\r]*,[ \t\n\v\f\r]*(-?\d+)[ \t\n\v\f\r]*\)/g,
    )) {
      steps.push([Number(m[1]), Number(m[2]), Number(m[3])]);
    }
    if (steps.length && !state.skipping && !state.quakeStopped) {
      const dur = state.display.startShakeSteps(-1, steps);
      if (dur > 0) await state.delay(dur, false);
    }
    return 0;
  }
  // Quake containers share handler 0x54e8e0 -> 0x54ea00: screen (70.25,
  // container +0x168), stage back/front (37.7/38.7, +0x844 via 0x566580
  // segment 7), EXCALL back/front (65.1.7/65.2.7). Slot namespaces are
  // per-container natively; TS keys display quakes by container:slot.
  const quakeRoute =
    root === 70 && member === 25 && path[2] === -1 && path.length === 5
      ? {container: 'screen', slot: path[3]!, operation: path[4]!}
      : (root === 37 || root === 38) && member === 7 && path[2] === -1 && path.length === 5
        ? {container: root === 37 ? 'back' : 'front', slot: path[3]!, operation: path[4]!}
        : root === 65 &&
            (member === 1 || member === 2) &&
            path[2] === 7 &&
            path[3] === -1 &&
            path.length === 6
          ? {
              container: member === 1 ? 'excall-back' : 'excall-front',
              slot: path[4]!,
              operation: path[5]!,
            }
          : undefined;
  if (quakeRoute) {
    const {container: quakeContainer, slot, operation} = quakeRoute;
    if (operation === 8) {
      state.display.endShake(slot, n(0), quakeContainer);
      return 0;
    }
    if (operation === 9) return state.display.quakeCheck(slot, quakeContainer);
    if (operation === 10 || operation === 11) {
      const remaining = state.display.quakeRemainingMs(slot, quakeContainer);
      if (remaining > 0 && !state.skipping) await state.delay(remaining, operation === 11);
      return 0;
    }
    if (operation >= 0 && operation <= 7) {
      // Native 1.1.141.3 0x54ea00 (0x54ec6f..0x54ec9f): parameter list is the
      // last POSITIONAL argument (al_end), never a trailing named argument;
      // overload thresholds (4/5/7) likewise count positional args only.
      const positionalCount = args.length - command.named.length;
      const rawParameters = positionalCount > 0 ? args[positionalCount - 1] : undefined;
      // Native leaf 0x54ea00 reads the last positional argstruct's element
      // count (0x54ec6f..0x54ec9b); a scalar/missing parameter list has
      // count 0 and falls into the defaults branch (cmp eax,1/jl at
      // 0x54ecb4 -> power/dir 0 at 0x54ecc9), never an unsupported throw.
      const parameters: readonly Argument[] = Array.isArray(rawParameters) ? rawParameters : [];
      const type = n(0) | 0;
      const period = n(1) | 0;
      const cycles = n(2) | 0;
      const decayCycles = positionalCount >= 5 ? n(3) | 0 : 0;
      // 1.1.141.3 0x54ea00 lines 89-134: ops 0..3 default order=[0, 0] (stage only);
      // ops 4..7 (start_all*) default order=[INT32_MIN, INT32_MAX] (all orders incl. mwnd);
      // overload 2+ (positionalCount >= 7) supplies explicit begin_order (arg4), end_order (arg5).
      const defaultAll = operation >= 4;
      const beginOrder = positionalCount >= 7 ? n(4) | 0 : defaultAll ? -2147483648 : 0;
      const endOrder = positionalCount >= 7 ? n(5) | 0 : defaultAll ? 2147483647 : 0;
      const mwndOrder = configIntPrefix(state.game?.config?.get('MWND.ORDER'), 200);
      const shakeAll = endOrder >= mwndOrder || beginOrder < 0;
      if (state.skipping || state.quakeStopped) return 0;
      let duration = 0;
      if (type === 0 || type === 1) {
        // 1.1.141.3 0x54ea00 & 0x60a3a0: both type 0 (one-sided) and type 1 (centered bidirectional)
        // take [power, dir_idx] with 8-way compass table 0..7 (out-of-range -> [0, 0]).
        const directions = [
          [0, -1],
          [1, -1],
          [1, 0],
          [1, 1],
          [0, 1],
          [-1, 1],
          [-1, 0],
          [-1, -1],
        ] as const;
        const dirIdx = Number(parameters[1] ?? 0) | 0;
        const direction: readonly [number, number] =
          dirIdx >= 0 && dirIdx <= 7 ? directions[dirIdx]! : [0, 0];
        duration = state.display.startQuake(
          slot,
          period,
          cycles,
          decayCycles,
          Number(parameters[0] ?? 0) | 0,
          direction,
          type === 1,
          shakeAll,
          quakeContainer,
        );
      } else if (type === 2) {
        // 0x54ea00 & 0x60a3a0 start_zoom: [power, center_x, center_y]
        duration = state.display.startZoomQuake(
          slot,
          period,
          cycles,
          decayCycles,
          Number(parameters[0] ?? 0) | 0,
          Number(parameters[1] ?? 0) | 0,
          Number(parameters[2] ?? 0) | 0,
          shakeAll,
          quakeContainer,
        );
      } else {
        return 0;
      }
      const waitFlag = operation === 1 || operation === 2 || operation === 5 || operation === 6;
      const keyFlag = operation === 2 || operation === 6;
      if (waitFlag && duration > 0) await state.delay(duration, keyFlag);
      return 0;
    }
  }
  if (root === 79 && path.length === 2) {
    if (member === 2) {
      await state.endFrameAction([79]);
      return 0;
    }
    if (member === 4) return state.isFrameActionEnding([79]);
    if (member === 1 || member === 3) {
      await state.startFrameAction([79], command.scene, n(0), s(1), args.slice(2), member === 3);
      return 0;
    }
  }
  if (root === 53 && member === -1 && path.length === 4) {
    const faPath = path.slice(0, 3);
    if (path[3] === 2) {
      await state.endFrameAction(faPath);
      if (path[2] === state.messagePointerAction?.channel) {
        state.messagePointerAction = undefined;
        state.messagePointerChanged = false;
      }
      return 0;
    }
    if (path[3] === 4) return state.isFrameActionEnding(faPath);
    if (
      path[3] === 1 &&
      n(0) === -1 &&
      s(1).toLowerCase() === 't_mwnd_btn_check' &&
      state.game.pack.scene(command.scene).commandNames.includes('t_mwnd_btn_check')
    ) {
      state.messagePointerAction = {
        channel: path[2]!,
        scene: command.scene,
        command: 't_mwnd_btn_check',
      };
      state.messagePointerChanged = true;
      return 0;
    }
    // Input events drive the frame watchers. The release player has no debug shortcuts.
    if (
      path[3] === 1 &&
      n(0) === -1 &&
      (messageFrameWatchers.some(({command}) => command === s(1)) || s(1) === '$debug_key_shortcut')
    )
      return 0;
    if (path[3] === 1 || path[3] === 3) {
      await state.startFrameAction(faPath, command.scene, n(0), s(1), args.slice(2), path[3] === 3);
      return 0;
    }
  }
  if (root === 92) {
    // Native 1.1.141.3 0x5692e0 (jump table 0x569f04): system.*
    // (extracted to system-commands.ts; undefined = fall through).
    const systemResult = await siglusSystemCommand(
      state as unknown as SiglusSystemCommandsState,
      member,
      command,
    );
    if (systemResult !== undefined) return systemResult;
  }
  // 1.1.141.3 0x54fc20 case 0x69 member 1 (database.cnt) and 0x55fb30 (database[n]):
  // 0=get_num, 1=get_str, 3=check_item_no, 4=check_column_no, 5=find_num,
  // 6=find_str (case-insensitive), 7=find_str_real (exact).
  // Native DATABASE.CNT (parser 0x69d561): %d parse, signed validator
  // [0,256] (0x6a2d80) else preset 0 retained; the slot vector is resized
  // to it at init (0x619b90). Member 1 returns the vector size
  // ((bytes>>3)*0xc28f5c29 at 0x55010b); indexed lookup 0x5612a0 fails
  // signed (idx<0 or idx>=count, jle at 0x5612ec) pushing nothing.
  const databaseCnt = (): number => siglusDatabaseCnt(state.game.config);
  if (root === 105 && member === 1 && path.length === 2) {
    return databaseCnt();
  }
  if (root === 105 && member === -1 && path.length === 4) {
    const dbIndex = path[2]!;
    // Native 0x5500d0: indexed lookup 0x5612a0 returns null for an
    // out-of-range slot (signed bounds at 0x5612ec) and for an unloaded
    // slot; the je at 0x5500d7 then exits to the success tail 0x551e30
    // with the result untouched (0 / '') instead of dispatching 0x55fb30.
    if (dbIndex < 0 || dbIndex >= databaseCnt()) return path[3] === 1 ? '' : 0;
    const db = await state.loadDatabase(dbIndex);
    if (!db) return path[3] === 1 ? '' : 0;
    if (path[3] === 0) return db.getNum(n(0), n(1));
    if (path[3] === 1) return db.getStr(n(0), n(1));
    if (path[3] === 3) return Number(db.hasRow(n(0)));
    if (path[3] === 4) return db.checkColumn(n(0));
    if (path[3] === 5) return db.findNum(n(0), n(1));
    if (path[3] === 6) return db.findStr(n(0), s(1), false);
    if (path[3] === 7) return db.findStr(n(0), s(1), true);
    // Unknown members also leave the result untouched on the native
    // invalid-command success tail (0x551e30 via 0x55011b log path).
    return path[3] === 1 ? '' : 0;
  }
  // Native strlist dispatcher 0x55dfe0 for 106/107: member 3 init clears
  // the 702 entries (leaf 0x560f70), member 4 get_size = 702
  // (((end-begin)>>3)*0xaaaaaaab at 0x55e0c0).
  if ((root === 106 || root === 107) && path.length === 2 && (member === 3 || member === 4)) {
    if (member === 4) return 702;
    const base = root === 107 ? 1000 : 0;
    for (const key of [...state.namaeValues.keys()])
      if (key >= base && key < base + 702) state.namaeValues.delete(key);
    return 0;
  }
  if (root === 78) {
    // cgtable (CGTABLE / CGTABLE2, native 1.1.141.3 0x55f780)
    await state.loadCgTable();
    if (member === 0) {
      // Native member 0 delegates to the intlist dispatcher 0x55d3d0 on
      // the embedded flag vector (0x55f7d2), including recursive bit views
      // (3..7 at 0x55d587..0x55d624) with sets/get_size/clear/init and locked resize.
      const sub = path[2];
      const count = state.cgFlagCount();
      if (path.length === 4 && sub === -1) {
        const idx = path[3]!;
        // Native intlist dispatcher 0x55d3d0 indexed form: the bound leaf
        // 0x560da0 skips out-of-bounds writes and the dispatcher reaches
        // its success tail with the zero result slot (handled, never an
        // unsupported-command throw), for setters and getters alike.
        if (idx < 0 || idx >= count) return 0;
        if (args.length) {
          state.cgFlags.set(idx, n(0) | 0);
          localStorage.setItem(
            state.game.saveKey + ':cgtable',
            JSON.stringify([...state.cgFlags.entries()]),
          );
          return 0;
        }
        return state.cgFlags.get(idx) ?? 0;
      }
      if (path.length === 3 && sub === 1) {
        const start = n(0) | 0;
        for (let i = 1; i < args.length; i++) {
          const idx = start + i - 1;
          if (idx >= 0 && idx < count) state.cgFlags.set(idx, Number(args[i]) | 0);
        }
        localStorage.setItem(
          state.game.saveKey + ':cgtable',
          JSON.stringify([...state.cgFlags.entries()]),
        );
        return 0;
      }
      if (path.length === 3 && sub === 2) return 0;
      if (path.length === 3 && sub === 8 && (args.length === 2 || args.length === 3)) {
        const first = Math.max(0, n(0) | 0);
        const last = n(1) | 0;
        const fill = args.length >= 3 ? n(2) | 0 : 0;
        if (last >= first) {
          for (let idx = first; idx <= last && idx < count; idx++) state.cgFlags.set(idx, fill);
          localStorage.setItem(
            state.game.saveKey + ':cgtable',
            JSON.stringify([...state.cgFlags.entries()]),
          );
        }
        return 0;
      }
      if (path.length === 3 && sub === 9) return count;
      if (path.length === 3 && sub === 10) {
        state.cgFlags.clear();
        localStorage.setItem(
          state.game.saveKey + ':cgtable',
          JSON.stringify([...state.cgFlags.entries()]),
        );
        return 0;
      }
      const bitWidth = ({3: 1, 4: 2, 5: 4, 6: 16, 7: 8} as Record<number, number>)[sub!];
      if (bitWidth !== undefined) {
        const getBit = (idx: number): number => {
          if (idx < 0) return 0;
          const word = Math.floor((idx * bitWidth) / 32);
          if (word >= count) return 0;
          return (
            ((state.cgFlags.get(word) ?? 0) >> ((idx * bitWidth) & 31)) & ((1 << bitWidth) - 1)
          );
        };
        const setBit = (idx: number, val: number): void => {
          if (idx < 0) return;
          const word = Math.floor((idx * bitWidth) / 32);
          if (word >= count) return;
          const shift = (idx * bitWidth) & 31;
          const mask = ((1 << bitWidth) - 1) << shift;
          const cur = state.cgFlags.get(word) ?? 0;
          state.cgFlags.set(word, (cur & ~mask) | ((val << shift) & mask) | 0);
        };
        const persist = () =>
          localStorage.setItem(
            state.game.saveKey + ':cgtable',
            JSON.stringify([...state.cgFlags.entries()]),
          );
        if (path.length === 5 && path[3] === -1) {
          const idx = path[4]!;
          if (args.length) {
            setBit(idx, n(0) | 0);
            persist();
            return 0;
          }
          return getBit(idx);
        }
        if (path.length === 4 && path[3] === 1) {
          const start = n(0) | 0;
          for (let i = 1; i < args.length; i++) setBit(start + i - 1, Number(args[i]) | 0);
          persist();
          return 0;
        }
        if (path.length === 4 && path[3] === 2) return 0;
        if (path.length === 4 && path[3] === 8 && (args.length === 2 || args.length === 3)) {
          const first = Math.max(0, n(0) | 0);
          const last = n(1) | 0;
          const fill = args.length >= 3 ? n(2) | 0 : 0;
          if (last >= first) {
            for (let idx = first; idx <= last; idx++) setBit(idx, fill);
            persist();
          }
          return 0;
        }
        if (path.length === 4 && path[3] === 9) return (count * (32 / bitWidth)) | 0;
        if (path.length === 4 && path[3] === 10) {
          state.cgFlags.clear();
          persist();
          return 0;
        }
      }
      state.recordUnhandled(state.unhandledCommands, path, command.scene, command.line);
      return 0;
    }
    if (member === 1) {
      return state.cgTable.get(s(0).toLowerCase()) ?? -1;
    }
    if (member === 2) {
      // Native 0x55f950..0x55f99f: missing name -> -1; found name routes
      // through bound leaf 0x560da0 (OOB -> 0, in-bounds -> raw stored dword).
      const flagNo = state.cgTable.get(s(0).toLowerCase());
      if (flagNo === undefined) return -1;
      if (flagNo < 0 || flagNo >= state.cgFlagCount()) return 0;
      return state.cgFlags.get(flagNo) ?? 0;
    }
    if (member === 3) {
      // cgtable.set_flag_value_by_name (0x6899b0): bound leaf 0x560da0 skips
      // OOB writes; in-bounds stores raw arg1 dword ([eax] = arg1 at 0x6899fc).
      const flagNo = state.cgTable.get(s(0).toLowerCase());
      if (flagNo !== undefined && flagNo >= 0 && flagNo < state.cgFlagCount()) {
        state.cgFlags.set(flagNo, n(1) | 0);
        localStorage.setItem(
          state.game.saveKey + ':cgtable',
          JSON.stringify([...state.cgFlags.entries()]),
        );
      }
      return 0;
    }
    // 0x55f889 and 0x689930 count rows. Several rows can refer to the same flag.
    if (member === 4) return state.cgEntryFlags?.length ?? 0;
    if (member === 5 || member === 6) {
      const flags = state.cgEntryFlags;
      if (!flags?.length) return 0;
      const count = state.cgFlagCount();
      let viewed = 0;
      // Native counter leaf 0x689930: bound leaf 0x560da0 rejects OOB flags;
      // in-bounds entry counts iff stored value == 1 exactly (cmp dword [eax],1 at 0x689992).
      for (const flag of flags)
        if (flag !== undefined && flag >= 0 && flag < count && state.cgFlags.get(flag) === 1)
          viewed++;
      if (member === 5 || viewed === 0) return viewed;
      // Native percentage (0x55f8ee..0x55f8fb): int32 imul by 100 (wraps),
      // idiv by row count (trunc toward zero), 0 result replaced with 1.
      return Math.max(1, Math.trunc(Math.imul(viewed, 100) / flags.length));
    }
    if (member === 7) {
      // 1.1.141.3 0x55f780: cgtable.set_disable (+0x496 = 1)
      state.cgTableDisabled = true;
      return 0;
    }
    if (member === 8) {
      // 1.1.141.3 0x55f780: cgtable.set_enable (+0x496 = 0)
      state.cgTableDisabled = false;
      return 0;
    }
    if (member === 9) {
      // Native set_all (0x55f841 loop over the entry vector rows at 0x55f859,
      // bound leaf 0x560da0 at 0x55f867, raw store at 0x55f876): every row's
      // flagNo is visited (duplicates included), OOB indices skipped.
      const count = state.cgFlagCount();
      const value = n(0) | 0;
      for (const flagNo of state.cgEntryFlags ?? state.cgTable.values()) {
        if (flagNo !== undefined && flagNo >= 0 && flagNo < count) state.cgFlags.set(flagNo, value);
      }
      localStorage.setItem(
        state.game.saveKey + ':cgtable',
        JSON.stringify([...state.cgFlags.entries()]),
      );
      return 0;
    }
    if (member === 10) {
      // 1.1.141.3 0x55f9cb..0x55fa00: cgtable.get_name_by_flag_no (int32 key).
      return state.cgNameByFlag.get(n(0) | 0) ?? '';
    }
  }
  if (root === 123) {
    const bgmtableResult = executeSiglusBgmtableCommand(
      state as unknown as SiglusAudioDispatchState,
      member,
      command,
    );
    if (bgmtableResult !== undefined) return bgmtableResult;
  }
  if (root === 124) {
    // Native 1.1.141.3 g00buf slot accessor 0x561b70 (bounds at 0x561bb2):
    // (extracted to system-commands.ts; undefined = fall through).
    const g00bufResult = await siglusG00bufCommand(
      state as unknown as SiglusSystemCommandsState,
      member,
      path,
      command,
    );
    if (g00bufResult !== undefined) return g00bufResult;
  }
  if (root === 52 && member === -1 && path.length === 4) {
    const pcmeventResult = await executeSiglusPcmeventCommand(
      state as unknown as SiglusAudioDispatchState,
      path[2]!,
      path[3],
      command,
    );
    if (pcmeventResult !== undefined) return pcmeventResult;
  }
  if (root === 135 && member === 1 && path.length === 2) return state.maskCnt();
  if (root === 135 && member === -1 && path.length === 4 && (path[3] === 0 || path[3] === 1)) {
    const slot = path[2]!;
    if (slot < 0 || slot >= state.maskCnt()) return 0;
    await state.display.setObjectMask(slot, path[3] === 0 ? s(0) : undefined);
    if (path[3] === 1) {
      state.maskEvents.delete(`${slot}.x`);
      state.maskEvents.delete(`${slot}.y`);
    }
    state.invalidateMainObjects();
    return 0;
  }
  // global.mask[].x_eve (2) / y_eve (3) intevent commands: global case
  // 135 at 0x5502dc -> lookup 0x561d60 -> mask dispatcher 0x560a20
  // (cmp 2 -> chan +0xb8 at 0x560b71, cmp 3 -> chan +0xe4 at 0x560b8e)
  // -> intevent leaf 0x55db90 -> evaluator 0x5d3d40. Not 0x55be20,
  // which is the weather named-arg local init (45000 at 0x55be28).
  if (root === 135 && member === -1 && path.length === 5 && (path[3] === 2 || path[3] === 3)) {
    const slot = path[2]!;
    if (slot < 0 || slot >= state.maskCnt()) return 0;
    const axis = path[3] === 2 ? 'x' : 'y';
    const op = path[4]!;
    const evKey = `${slot}.${axis}`;
    if (op === 0 || op === 7) {
      const target = n(0) | 0;
      const duration = n(1) | 0;
      // Raw signed delay: native leaf 0x55db90 stores arg2 to [chan+0x10]
      // unclamped; eval 0x5d3d40 subtracts it (negative delay pre-advances).
      const waitDelay = n(2) | 0;
      const easing = n(3) | 0;
      const from =
        args.length >= 5 ? n(4) | 0 : (state.display.getObjectMaskOffset?.(slot, axis) ?? 0);
      const now = siglusGameNow(state as unknown as SiglusClockState);
      state.display.setObjectMaskOffset(slot, axis, target);
      if (duration + waitDelay > 0 && !state.skipping) {
        const ev: ObjectIntEvent = {
          mode: 0,
          from,
          target,
          duration,
          delay: waitDelay,
          easing,
          started: now,
          endAt: now + duration + waitDelay,
        };
        state.maskEvents.set(evKey, ev);
        state.display.setObjectMaskEvent?.(slot, axis, ev);
      } else {
        state.maskEvents.delete(evKey);
        state.display.setObjectMaskEvent?.(slot, axis, undefined);
      }
      state.invalidateMainObjects();
      return 0;
    }
    if (op === 1 || op === 8 || op === 2 || op === 9) {
      // Native 1.1.141.3 0x5d2100/0x5d2140: loop/turn preserves base offset (+0x04);
      // delay stored raw signed (no clamp in the leaves).
      const from = n(0) | 0;
      const target = n(1) | 0;
      const duration = n(2) | 0;
      const waitDelay = n(3) | 0;
      const easing = n(4) | 0;
      const now = siglusGameNow(state as unknown as SiglusClockState);
      if (duration !== 0) {
        const ev: ObjectIntEvent = {
          mode: op === 1 || op === 8 ? 1 : 2,
          from,
          target,
          duration,
          delay: waitDelay,
          easing,
          started: now,
          endAt: Infinity,
        };
        state.maskEvents.set(evKey, ev);
        state.display.setObjectMaskEvent?.(slot, axis, ev);
      } else {
        state.maskEvents.delete(evKey);
        state.display.setObjectMaskEvent?.(slot, axis, undefined);
      }
      state.invalidateMainObjects();
      return 0;
    }
    if (op === 3) {
      // Native 1.1.141.3 0x55db90 case 3: stops event and restores base offset (+0x04).
      state.maskEvents.delete(evKey);
      state.display.setObjectMaskEvent?.(slot, axis, undefined);
      state.invalidateMainObjects();
      return 0;
    }
    if (op === 4 || op === 10) {
      // 1.1.141.3 0x55db90 / 0x67dd50: wait/wait_key only waits/clears one-shot (mode=0) events;
      // wait_key (10) returns 1 when interrupted by skip/key (0x67de37), 0 otherwise.
      if (state.objectsDirty) await state.renderObjects();
      const ev = state.maskEvents.get(evKey);
      if (ev && ev.mode === 0) {
        const rem = Math.ceil(ev.endAt - siglusGameNow(state as unknown as SiglusClockState));
        let skipped = 0;
        if (rem > 0) {
          skipped = state.skipping ? (op === 10 ? 1 : 0) : await state.delay(rem, op === 10);
        }
        state.maskEvents.delete(evKey);
        state.display.setObjectMaskEvent?.(slot, axis, undefined);
        // A skipped wait leaves the old mask animation mounted until the next redraw.
        if (rem > 0 && (skipped || state.skipping)) state.invalidateMainObjects();
        return op === 10 ? Number(Boolean(skipped)) : 0;
      }
      return 0;
    }
    if (op === 5) {
      const ev = state.maskEvents.get(evKey);
      if (!ev) return 0;
      if (ev.mode === 0 && siglusGameNow(state as unknown as SiglusClockState) >= ev.endAt) {
        state.maskEvents.delete(evKey);
        state.display.setObjectMaskEvent?.(slot, axis, undefined);
        return 0;
      }
      return 1;
    }
    // Native mask dispatcher 0x560a20 funnels every other op into the
    // intevent leaf 0x55db90, whose cmp chain (0/7, 1/8, 2/9, 3, 4, 10, 5)
    // falls through to the sev-log default at 0x55de52 and the success
    // tail 0x55de77 with the result slot untouched: handled (0), never
    // an unsupported throw.
    return 0;
  }
  if (root === 46 && member !== undefined && member >= 0 && member <= 3)
    return state.display.pointerPosition(member % 2);
  if (root === 46 && member === 5) return state.display.inputWheel();
  if (root === 46 && member === 9) {
    // 1.1.102.1 (0x527576) writes the same stage coordinates as mouse.x/y.
    for (const axis of [0, 1]) {
      const ref = args[axis];
      if (Array.isArray(ref))
        state.vm.assign(ref as readonly number[], state.display.pointerPosition(axis));
    }
    return 0;
  }
  if (root === 46 && (member === 6 || member === 7) && path.length === 3) {
    const button = member === 6 ? 1 : 0;
    return state.display.inputState(button, path[2]!);
  }
  if (root === 46 && member === 4) {
    // 1.1.141.3 0x552e20 case 4 -> 0x6c0a10: mouse.clear
    state.display.clearMouseInput();
    return 0;
  }
  if (root === 46 && member === 8) {
    // 1.1.141.3 0x552e20 case 8 -> 0x6c0b60: mouse.next
    state.display.sampleMouseInput();
    return 0;
  }
  if (root === 46 && member === 10) {
    // 1.1.141.3 0x552ef6: int32 logical coordinates converted to native window cursor position.
    state.display.movePointer(n(0) | 0, n(1) | 0);
    return 0;
  }
  if (root === 188 && member === 0 && path.length === 5 && path[2] === -1)
    return state.joypad.state(path[3]!, path[4]!);
  if (root === 188 && path.length === 3 && member! >= 1 && member! <= 4) {
    // Native 0x550875: members 1/2 -> axis leaf 0x5534c0 (selector
    // member-1), members 3/4 -> trigger leaf 0x553580 (selector member-3).
    return member! <= 2
      ? state.joypad.axisValue(member! - 1, path[2]!)
      : state.joypad.triggerValue(member! - 3, path[2]!);
  }
  if (root === 39) {
    // Native 1.1.141.3 0x55eed0 (jump table 0x55f714): math.*
    // (extracted to system-commands.ts; undefined = fall through).
    const mathResult = siglusMathCommand(
      state as unknown as SiglusSystemCommandsState,
      member,
      command,
    );
    if (mathResult !== undefined) return mathResult;
  }
  if (root === 42) {
    const bgmResult = await executeSiglusBgmCommand(
      state as unknown as SiglusAudioDispatchState,
      member,
      command,
    );
    if (bgmResult !== undefined) return bgmResult;
  }
  if (root === 43) {
    const pcmResult = executeSiglusPcmCommand(
      state as unknown as SiglusAudioDispatchState,
      member,
      command,
    );
    if (pcmResult !== undefined) return pcmResult;
  }
  if (root === 44 && member === -1 && path.length === 4) {
    const pcmchResult = await executeSiglusPcmchCommand(
      state as unknown as SiglusAudioDispatchState,
      path[2]!,
      path[3],
      command,
    );
    if (pcmchResult !== undefined) return pcmchResult;
  }
  if (root === 45) {
    if (member === 0 || member === 9) {
      await state.playSystemSound(n(0));
      return 0;
    }
    if (member === 1 || member === 2 || member === 3) {
      const sePositional = args.length - command.named.length;
      state.audio.setChannelLevel(
        'se',
        member === 1 ? n(0) : member === 2 ? 255 : 0,
        member === 1 ? (sePositional > 1 ? n(1) : 0) : sePositional > 0 ? n(0) : 0,
      );
      return 0;
    }
    if (member === 4) return state.audio.channelLevel('se');
    if (member === 5) {
      state.audio.effectStart('se', s(0));
      return 0;
    }
    if (member === 6) {
      state.audio.voiceStart(n(0), 'se');
      return 0;
    }
    if (member === 7) {
      // SE stop al0 overload uses a 100 ms fade (0x564f98); named-only
      // args are not positional (al0).
      const sePositional = args.length - command.named.length;
      state.audio.stop('se', sePositional >= 1 ? Math.max(0, n(0)) : 100);
      return 0;
    }
    if (member === 8 || member === 10) return state.waitAudio('se', member === 10);
    if (member === 11) return state.audio.channelState('se');
  }
  if (root === 31 && member === 10) {
    if (state.system.size) {
      state.system.clear();
      localStorage.setItem(state.game.saveKey + ':system', '[]');
    }
    return 0;
  }
  if (root === 32 && member === 10) {
    // 1.1.141.3 0x55d3d0 line 522 -> 0x560c70: G.init clears global gallery flags.
    if (state.galleryFlags.size) {
      state.galleryFlags.clear();
      state.persistGalleryFlags();
    }
    return 0;
  }
  state.recordUnhandled(state.unhandledCommands, path, command.scene, command.line);
  return undefined;
}
