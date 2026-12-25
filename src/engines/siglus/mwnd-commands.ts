import {executeSiglusMessageVoice, type SiglusAudioDispatchState} from './audio-dispatch.js';
import {siglusGameNow, type SiglusClockState} from './clock.js';
import {siglusTruncateInt32} from './math.js';
import {parseMwndAnimation, parseMwndLayout, parseMwndWakus, parseWakuFiles} from './mwnd.js';
import {
  clearSiglusMessageWaitState,
  shouldStopSiglusVoiceOnClear,
  siglusMessageAnimation,
  siglusMessageSkipping,
  type SiglusMwndFlowState,
} from './mwnd-flow.js';
import {expandSiglusNamae, type SiglusNamaeCgTableState} from './namae-cgtable.js';
import {
  siglusObjectCommand,
  siglusRunObjectIntEvent,
  type SiglusObjectCommandsState,
} from './object-commands.js';
import type {DrawObject} from './object-events.js';
import {
  siglusReleaseUnusedObjectMovies,
  type SiglusObjectMediaCommandsState,
} from './object-media-commands.js';
import {
  siglusMessageButtonList,
  siglusObject,
  siglusStagePath,
  siglusUpdateMessageButton,
  type SiglusObjectPropertiesState,
} from './object-properties.js';
import {parseSelbtnArgs, selbtnPresentation, type SelbtnCall} from './selbtn.js';
import {SIGLUS_CONFIRM_KEYS} from './input-state.js';
import {configIntPrefix} from './syscom-state.js';
import {eventEasing} from './timing.js';
import type {Argument, SiglusCommand, Value} from './vm.js';
import {
  evalSiglusWorldValue,
  freshSiglusWorld,
  resetSiglusWorld,
  type SiglusWorld,
} from './world-state.js';

/**
 * Stage message-window (`stage.mwnd[idx].*` / `excall.stage.mwnd[idx].*`),
 * btnsel-item (`stage.btnselitem_list`) and world (`stage.world_list`)
 * command dispatchers, plus the `global.selbtn` choice loop, extracted
 * from SiglusPlayer (anemoi SiglusEngine.exe 1.1.141.3).
 *
 * Raw-x86 evidence (`objdump -d --x86-asm-syntax=intel`, anemoi):
 * - Stage dispatcher 0x566580 routes member 3 to the mwnd list receiver
 *   0x553d50 (stage base +0x394 at 0x5665e8), member 5 to the btnselitem
 *   receiver 0x5556e0 (+0x4cc at 0x5666e3), member 8 to the world list
 *   inline at 0x566703 (+0x6d4): elem -1 delegates to element dispatcher
 *   0x56e560 via lookup 0x56edc0, elem 1 allocs (old count pushed at
 *   0x566771..0x566782 after resize via 0x56ecf0), elem 2 frees
 *   (empty-list error string 0xa51700 at 0x5667aa, else resize count-1
 *   at 0x5667d4). EXCALL stage routing reaches the same dispatcher at
 *   0x54d1ec (member 1, stage base +0x8fc) and 0x54d19e (member 2).
 * - MWND element dispatcher 0x553e80 jumps through table 0x555520 with
 *   index op+5 (checked at 0x553efc..0x553f08). Verified handlers:
 *   open_nowait leaf 0x5e9d70 at 0x5540b0, open/open_wait at
 *   0x554036/0x554095 (stack wait struct type 0x16, leaves
 *   0x5521b0/0x681370), close/close_wait leaf 0x65bd10 at 0x5540d1,
 *   end_close at 0x5540df (early exit when open byte +0x1d6 is clear
 *   at 0x5540e6, before any clear), close_nowait leaf 0x5e9e80 at
 *   0x554fe8, clear at 0x55424e, size at 0x554cae (layer +0xf0),
 *   color at 0x554d43 (layer +0xfc, -1 reset at 0x554d7a), voice ops
 *   9/26/27 at 0x554e94/0x554f52/0x554fb2 through koe leaf 0x659930,
 *   layer +0x128 at 0x5550c6, order +0x12c at 0x5550f4, check_open
 *   +0x1d6 at 0x5540bc, window_pos/size resets from config storage at
 *   0x55518e/0x5551bc, setters at 0x55526d/0x55528a, getters at
 *   0x5552bf..0x5552ef (pos), 0x5552ff reads cnt_x [esi+0x160] and
 *   0x55530f reads cnt_y [esi+0x164], moji reset at 0x5551ea, anime
 *   default/active getters at 0x555427..0x55549e and setters/resets
 *   at 0x55531f..0x5553e2, waku file setters/getters at
 *   0x553f7c..0x554013 (leaves 0x5f3e50/0x5f3f50/0x5f41d0/0x5f42d0),
 *   object delegation ops 30/53 at 0x55516a/0x555146, button receiver
 *   delegation op 32 at 0x555122 (leaf receiver 0x559200 on +0x490).
 *   The overload index in ecx selects getter/setter forms per command
 *   (0 = no-arg form, 1 = full form for scalar ops; multi-int ops use
 *   their full forms unconditionally, e.g. pen offset op 84 at
 *   0x554c3c and layer tuple op 86 at 0x554dd8 -> leaf 0x5ea0d0).
 *   Ops 23/24/25/62 route to the error logger at 0x5554a5 and remain
 *   unhandled here (fall through to the player's unhandled record).
 * - Btnselitem receiver 0x5556e0: elem 1 clears all (leaf 0x5560b0 at
 *   0x5557cf) then resizes grow-only to arg0 (leaf 0x555fe0 at
 *   0x5557dc, `cmp edi,ebx` / `jle` grow check at 0x556036..0x556038);
 *   elem 2 clears all only (0x5557e8). Elem -1 delegates element 0 to
 *   the object receiver 0x559200 on item+0xa0 (0x55576d).
 * - World element dispatcher 0x56e560: channels 0..8 get/set overloads
 *   at 0x56e5cf.. (value fields +0xac/+0xd8/+0x104/+0x130/+0x15c/+0x188
 *   stride 0x2c), reset sub 15 -> leaf 0x617ad0 at 0x56e5b0, id sub 14
 *   reads +0xa0 at 0x56e5bf, spherical subs 9/16 at 0x56e92c/0x56ea47,
 *   channel int-event subs 18..26 delegate to the shared int-event
 *   receiver. Sub 13/17 setters store their fields directly (17 is
 *   clamped to [0,255] by its setter leaf).
 * - Global selbtn/selbtn_cancel (roots 76/77) in dispatcher 0x54fc20
 *   delegate to leaves 0x65b990/0x65bc20; argument parsing lives in
 *   selbtn.ts (0x54da44..0x54db18, named ids at 0x65b990 call sites).
 *   The decision tick plays system SE 1 for a real choice and SE 2 for
 *   cancel (-1) through the same `(index sar 31 & 1) + 1` selection
 *   (0x5c1ae2 -> leaf 0x60efe0), and hover plays SE 0.
 *
 * Player-facing helpers are plain functions taking the player (or a
 * plain-object `.call()` receiver state) first: `SiglusPlayer` passes
 * `this as unknown as SiglusMwndCommandsState` directly. Own-property
 * or prototype helper overrides on the state (test stubs) are honored;
 * otherwise the shared extracted leaves run directly, so no
 * prototype-only helper method is ever required on the receiver.
 */

export interface SiglusMwndCommandsDisplay {
  refreshRangedEffects?(): void;
  messageWindow: number;
  setMessageWakus(index: number, frame: number, name: number): void;
  finishMessageClose(): void;
  name(value: string): void;
  stage?: {
    addEventListener(
      type: string,
      listener: (event: never) => void,
      options?: boolean | AddEventListenerOptions,
    ): void;
    removeEventListener(
      type: string,
      listener: (event: never) => void,
      options?: boolean | AddEventListenerOptions,
    ): void;
  };
  openMessage(anime?: {type: number; time: number}): Promise<void> | undefined;
  closeMessage(): void;
  closeMessageWithAnimation(anime: {type: number; time: number}): Promise<void>;
  isMessageOpen(): boolean;
  clearText(): void;
  setTextSize(size?: number): void;
  setMessageTextColor(color: number, windowIndex?: number): void;
  resetMwndPenOffset(): void;
  setMwndPenOffset(x: number, y: number): void;
  clearMwndLayerTupleFlag(): void;
  setMwndLayerTuple(values: readonly number[]): void;
  setMessageFrameFile(windowIndex: number, file: string): Promise<void>;
  setMessageFilterFile(windowIndex: number, file: string): Promise<void>;
  setMessageButtonProperty(window: number, id: number, prop: 0 | 1 | 3 | 4, value?: number): number;
  messageButtonCount(window: number): number;
  messageButtonPointerState(window: number, buttonId: number): number;
  messageButtonPositionEventActive(window: number, id: number, axis: 'x' | 'y'): boolean;
  endMessageButtonPositionEvent?(window: number, id: number, axis: 'x' | 'y'): void;
  offsetMessageButton(
    window: number,
    id: number,
    axis: 'x' | 'y',
    value: number,
    timing?: KeyframeAnimationOptions,
  ): void;
  showSelectionButtons(
    call: SelbtnCall,
    onChoose: (index: number) => void,
    onHover?: () => void,
    animate?: boolean,
  ): Promise<void>;
  finishSelectionButtons(chosenIndex: number, animate?: boolean): Promise<void>;
  clearSelectionButtons(): void;
  selectionInputReady?(): boolean;
  selectionHitAtPointer?(): number | undefined;
}

export interface SiglusMwndWindowOverride {
  pos?: [number, number];
  size?: [number, number];
  mojiCnt?: [number, number];
  waku?: [number, number];
  layer?: number;
  order?: number;
}

export interface SiglusMwndCommandsState {
  game?: {config: ReadonlyMap<string, string>; saveKey?: string};
  display?: SiglusMwndCommandsDisplay;
  messageFaces?: Map<number, Map<number, DrawObject>>;
  messageObjects?: Map<number, Map<number, DrawObject>>;
  messageObjectsDirty?: boolean;
  beginMessage?: () => void;
  namaeAliases?: ReadonlyMap<string, string>;
  asyncReveal?: Promise<void>;
  pageVoices?: unknown[];
  pendingText?: boolean;
  mwndWindowOverrides?: Map<number, SiglusMwndWindowOverride>;
  messageOpenAnimations?: Map<number, {type?: number; time?: number}>;
  messageCloseAnimations?: Map<number, {type?: number; time?: number}>;
  messageFrameFiles?: Map<number, string>;
  messageFilterFiles?: Map<number, string>;
  worldsByPage?: Map<number, SiglusWorld[]>;
  btnSelItemsByPage?: Map<number, {name: string; objects?: Map<number, DrawObject>}[]>;
  controller?: AbortController;
  skip?: boolean;
  skipping?: boolean;
  scriptMessageAnimationsDisabled?: boolean;
  readFlags?: Map<string, Set<number>>;
  lastSelectionMessage?: string;
  audio?: {
    stop?: (channel: string, fade: number) => void;
    effectStart?: (channel: string, name: string) => void;
  };
  options?: ReadonlyMap<string, boolean>;
  namaeValues?: Map<number, string>;
  // Optional SiglusPlayer helper overrides (own property stubs on test
  // doubles, or the prototype wrappers on real players). When absent the
  // shared leaves / fallbacks below run directly on the state.
  queueMessageAction?: (action: () => void) => void;
  objectCommand?: (command: SiglusCommand) => Promise<Value | undefined> | Value | undefined;
  messageButtonList?: (path: readonly number[]) => number[] | undefined;
  updateMessageButton?: (
    path: readonly number[],
    list: readonly number[],
    timing?: KeyframeAnimationOptions,
  ) => void;
  runObjectIntEvent?: (
    object: DrawObject,
    key: string,
    op: number,
    args: readonly Argument[],
    getVal: () => number,
    setVal: (value: number) => void,
    backStage?: boolean,
  ) => Promise<number | undefined> | number | undefined;
  releaseUnusedObjectMovies?: () => void;
  runSelbtn?: (command: SiglusCommand, cancelable: boolean) => Promise<number> | number;
  msgAsyncMode377?: boolean;
  renderObjects?: () => Promise<void> | void;
  expandNamae?: (text: string) => string;
  playSystemSound?: (id: number) => Promise<void> | void;
  systemOption?: (option: string) => boolean;
  freshWorld?: () => SiglusWorld;
  resetWorld?: (world: SiglusWorld) => void;
  evalWorldValue?: (world: SiglusWorld, chan: number) => number;
}

const EMPTY_CONFIG: ReadonlyMap<string, string> = new Map();

function configOf(state: SiglusMwndCommandsState): ReadonlyMap<string, string> {
  return state.game?.config ?? EMPTY_CONFIG;
}

function queueMessageActionOf(state: SiglusMwndCommandsState, action: () => void): void {
  if (typeof state.queueMessageAction === 'function') state.queueMessageAction(action);
  else action();
}

function objectCommandOf(
  state: SiglusMwndCommandsState,
  command: SiglusCommand,
): Promise<Value | undefined> | Value | undefined {
  if (typeof state.objectCommand === 'function') return state.objectCommand(command);
  return siglusObjectCommand(state as unknown as SiglusObjectCommandsState, command);
}

function messageButtonListOf(
  state: SiglusMwndCommandsState,
  path: readonly number[],
): number[] | undefined {
  if (typeof state.messageButtonList === 'function') return state.messageButtonList(path);
  return siglusMessageButtonList(state as unknown as SiglusObjectPropertiesState, path);
}

function updateMessageButtonOf(
  state: SiglusMwndCommandsState,
  path: readonly number[],
  list: readonly number[],
  timing?: KeyframeAnimationOptions,
): void {
  if (typeof state.updateMessageButton === 'function') {
    state.updateMessageButton(path, list, timing);
    return;
  }
  siglusUpdateMessageButton(state as unknown as SiglusObjectPropertiesState, path, list, timing);
}

function releaseUnusedObjectMoviesOf(state: SiglusMwndCommandsState): void {
  if (typeof state.releaseUnusedObjectMovies === 'function') {
    state.releaseUnusedObjectMovies();
    return;
  }
  siglusReleaseUnusedObjectMovies(state as unknown as SiglusObjectMediaCommandsState);
}

function expandNamaeOf(state: SiglusMwndCommandsState, text: string): string {
  if (typeof state.expandNamae === 'function') return state.expandNamae(text);
  if (state.namaeValues instanceof Map)
    return expandSiglusNamae(state as unknown as SiglusNamaeCgTableState, text);
  return text;
}

function systemOptionOf(state: SiglusMwndCommandsState, option: string): boolean {
  if (typeof state.systemOption === 'function') return state.systemOption(option);
  // Matches SiglusPlayer.systemOption (1.1.141.3 0x699d00 / 0x6198b0): a
  // stored runtime boolean wins, else CONFIG.<NAME>.ONOFF is setne(%d) in
  // the loader (e.g. KOE_DONT_STOP at 0x69b54b), so any nonzero value is on.
  const stored = state.options?.get(option);
  if (stored !== undefined) return stored;
  const configKey = 'CONFIG.' + option.replace(/_ONOFF$/, '.ONOFF');
  return (
    configIntPrefix(
      configOf(state).get(configKey) ?? configOf(state).get('CONFIG.' + option),
      0,
    ) !== 0
  );
}

function skippingOf(state: SiglusMwndCommandsState): boolean {
  return typeof state.skipping === 'boolean'
    ? state.skipping
    : siglusMessageSkipping(state as unknown as SiglusMwndFlowState);
}

function playSystemSoundOf(state: SiglusMwndCommandsState, id: number): void {
  if (typeof state.playSystemSound === 'function') {
    void state.playSystemSound(id);
    return;
  }
  // SiglusPlayer.playSystemSound: SE.<nnn> config file through the
  // effect channel; negative ids are silent (decision tick 0x5c1ae2
  // passes 1 for a choice and 2 for cancel, hover passes 0).
  if (id < 0) return;
  const name = configOf(state)
    .get(`SE.${String(id).padStart(3, '0')}`)
    ?.split('"')[1];
  if (name) state.audio?.effectStart?.('se', name);
}

function stopVoiceOnClearOf(state: SiglusMwndCommandsState): void {
  if (shouldStopSiglusVoiceOnClear(state as unknown as SiglusMwndFlowState))
    state.audio?.stop?.('voice', 100);
}

/**
 * Front and back `stage.mwnd[idx].*` (roots 38 and 37) and, routed with a
 * transformed [38, 3, ...] path, `excall.stage.mwnd[idx].*` (native EXCALL
 * stage structs at 0x54d1ec/0x54d19e into the same receiver 0x566580 ->
 * 0x553d50). Returns `undefined` for paths this receiver does not handle
 * so the caller can fall through exactly like the inline block did.
 */
export async function siglusStageMwndCommand(
  state: SiglusMwndCommandsState,
  command: SiglusCommand,
  path: number[],
  args: readonly Argument[],
): Promise<Value | undefined> {
  const n = (i: number) => Number(args[i] ?? 0);
  const s = (i: number) => String(args[i] ?? '');
  const display = state.display;
  // The back page owns a separate MWND object list. Its file queries
  // read the configured frame, never a live front-window override.
  const back = path[0] === 37;
  // Member 31 writes the shared script async flag regardless of page.
  if (back && path[4] !== 30 && path[4] !== 31 && path[4] !== 80 && path[4] !== 83)
    return undefined;
  if (path[2] === -1 && path.length === 5) {
    const idx = path[3]!;
    const op = path[4]!;
    if (op === 0) {
      // 1.1.142.1 0x554f4c -> 0x5e91a0 selects two independent WAKU
      // indices. -2 reads Gameexe, -1 explicitly disables that layer.
      // The handler only reads arg0 for argc 1/2 and arg1 for argc 2
      // (0x554f53..0x554f6c); other arg counts leave both at -2 defaults.
      const layout = parseMwndWakus(configOf(state), idx);
      const argCount = args.length;
      const frame =
        (argCount === 1 || argCount === 2) && n(0) !== -2 ? n(0) | 0 : layout.wakuNo;
      const name = argCount === 2 && n(1) !== -2 ? n(1) | 0 : layout.nameWakuNo;
      const overrides = (state.mwndWindowOverrides ??= new Map());
      const current = overrides.get(idx) ?? {};
      current.waku = [frame, name];
      overrides.set(idx, current);
      state.messageObjects?.delete(idx);
      state.messageFaces?.delete(idx);
      if (idx === display?.messageWindow) state.messageObjectsDirty = true;
      if (state.messageFrameFiles?.delete(idx)) await display?.setMessageFrameFile(idx, '');
      if (state.messageFilterFiles?.delete(idx)) await display?.setMessageFilterFile(idx, '');
      display?.setMessageWakus(idx, frame, name);
      releaseUnusedObjectMoviesOf(state);
      return 0;
    }
    if (op === 5) {
      // Native 1.1.141.3 global.sel (19) 0x55173c delegates to the active
      // MWND receiver's selection handler 0x554ae1 (dispatch index 5+5).
      // Respect own-property runSelbtn stubs (headless harnesses / tests)
      // while avoiding recursion with SiglusPlayer.prototype.runSelbtn.
      if (
        Object.prototype.hasOwnProperty.call(state, 'runSelbtn') &&
        typeof state.runSelbtn === 'function'
      ) {
        return state.runSelbtn(command, false);
      }
      return siglusRunSelbtn(state, command, false);
    }
    if (op === 18) {
      // Wait descriptor 0x19 (0x664d38 -> 0x63ac47 -> 0x685b80)
      // drains pending glyphs without advancing the page or the backlog.
      if (state.asyncReveal) await state.asyncReveal;
      return 0;
    }
    if (op === 49 || op === 85) {
      // 0x55510e guards block begin. 0x555e74 sends the name through
      // the same alias and user-name expansion as a CD_NAME tag.
      if (idx === display?.messageWindow) {
        if (!state.pendingText) state.beginMessage?.();
        if (op === 85) {
          const name = state.namaeAliases?.get(s(0).toLowerCase()) ?? s(0);
          display.name(expandNamaeOf(state, name));
        }
      }
      return 0;
    }
    if (op === 64) {
      // 0x5550ff ends only the close animation (+0x20c), even if
      // another window has already started opening.
      if (idx === display?.messageWindow) display.finishMessageClose();
      return 0;
    }
    if (op === 1 || op === 15 || op === 16) {
      // 1 and 15 queue the animation wait. 16 starts the same animation without waiting.
      if (idx === display?.messageWindow) {
        const opening = display?.openMessage(
          siglusMessageAnimation(state as unknown as SiglusMwndFlowState, 'open', idx),
        );
        if (op !== 16) await opening;
      }
      return 0;
    }
    if (op === 2 || op === 13 || op === 14 || op === 22) {
      // 2=close / 13=close_wait (0x5540d1), 14=end_close (0x5540df), 22=close_nowait (0x554fe8)
      if (idx !== display?.messageWindow) {
        state.messageFaces?.delete(idx);
        return 0;
      }
      // Native end_close (0x5540df): the open-byte test at 0x5540e6 exits
      // before any face/text clear when the window is already closed.
      if (op === 14 && !display?.isMessageOpen()) return 0;
      state.messageFaces?.delete(idx);
      if (op === 2 || op === 13) {
        const anime = siglusMessageAnimation(state as unknown as SiglusMwndFlowState, 'close', idx);
        if (anime.type > 0 && anime.time > 0) {
          await display?.closeMessageWithAnimation(anime);
        } else display?.closeMessage();
      } else {
        display?.closeMessage();
      }
      state.pageVoices = [];
      state.pendingText = false;
      return 0;
    }
    if (op === 31) {
      // MWND async byte (1.1.141.3 0x554a19: mov byte [script+0x377],1;
      // 1.1.137.0 0x5507f5 at +0x377, 1.1.80.8 0x640afe at +0x347): set
      // unconditionally, tested by the reveal gate (0x65a79e), cleared at
      // every message clear (0x55427d).
      state.msgAsyncMode377 = true;
      return 0;
    }
    if (op === 3) {
      // clear (0x55424e lines 289-314)
      state.messageFaces?.delete(idx);
      clearSiglusMessageWaitState(state as unknown as SiglusMwndFlowState, idx);
      if (idx === display?.messageWindow) {
        display?.clearText();
        state.pageVoices = [];
        state.pendingText = false;
      }
      stopVoiceOnClearOf(state);
      return 0;
    }
    if (op === 7) {
      // size([n]) (0x554cae)
      if (idx === display?.messageWindow) {
        const textSize = args.length ? n(0) : undefined;
        queueMessageActionOf(state, () => display?.setTextSize(textSize));
      }
      return 0;
    }
    if (op === 8) {
      // color([n]) (0x554d43): queued like size and the global color op
      // so a pending async reveal keeps appending with the old color
      // (native stores into the text layer at +0xfc immediately).
      const color = args.length ? n(0) : -1;
      queueMessageActionOf(state, () => display?.setMessageTextColor(color, idx));
      return 0;
    }
    if (op === 84) {
      // pen offset ([layer+0xe8/+0xec], 0x554c3c): () resets to the
      // layer defaults, (x,y) sets the pen base for subsequent text.
      if (idx === display?.messageWindow) {
        if (args.length === 0) display?.resetMwndPenOffset();
        else if (args.length === 2) display?.setMwndPenOffset(n(0) | 0, n(1) | 0);
      }
      return 0;
    }
    if (op === 86) {
      // layer tuple (+0x194..+0x1a0, flag +0x1a7; leaf 0x5ea0d0):
      // () clears only the flag; (a..) stores tuple + sets flag.
      if (idx === display?.messageWindow) {
        if (args.length === 0) display?.clearMwndLayerTupleFlag();
        else if (args.length <= 4) display?.setMwndLayerTuple([n(0), n(1), n(2), n(3)]);
      }
      return 0;
    }
    if (op === 9 || op === 26 || op === 27)
      return executeSiglusMessageVoice(
        state as unknown as SiglusAudioDispatchState,
        command,
        op,
        idx,
      );
    if (op === 10 || op === 11) {
      // 10=layer (+0x128, 0x5550c6), 11=order (+0x12c, 0x5550f4)
      const overrides = (state.mwndWindowOverrides ??= new Map());
      const cur = overrides.get(idx);
      if (!args.length) {
        if (op === 10) return cur?.layer ?? 0;
        return cur?.order ?? Number(configOf(state).get('MWND.ORDER') ?? 200) | 0;
      }
      const next = cur ?? {};
      if (op === 10) next.layer = n(0) | 0;
      else next.order = n(0) | 0;
      overrides.set(idx, next);
      if (display?.messageWindow === idx) display.refreshRangedEffects?.();
      return 0;
    }
    if (op === 65) {
      // check_open (0x5540bc -> [esi + 0x1d6])
      return idx === display?.messageWindow ? Number(display?.isMessageOpen()) : 0;
    }
    if (op >= 66 && op <= 77) {
      // 66..77 (0x42..0x4d, 0x55518e..0x555315): window_pos, window_size, window_moji_cnt.
      // Note native x86: 76 (0x4c -> 0x55530f) reads [esi+0x164] (cnt_y); 77 (0x4d -> 0x5552ff) reads [esi+0x160] (cnt_x).
      const layout = parseMwndLayout(configOf(state), idx);
      const overrides = (state.mwndWindowOverrides ??= new Map());
      const ov = overrides.get(idx);
      if (op === 66) {
        if (ov) delete ov.pos;
        return 0;
      }
      if (op === 67) {
        if (ov) delete ov.size;
        return 0;
      }
      if (op === 68) {
        const next = ov ?? {};
        next.pos = [n(0) | 0, n(1) | 0];
        overrides.set(idx, next);
        return 0;
      }
      if (op === 69) {
        const next = ov ?? {};
        next.size = [n(0) | 0, n(1) | 0];
        overrides.set(idx, next);
        return 0;
      }
      if (op === 70) return (ov?.pos ?? layout.windowPos)[0];
      if (op === 71) return (ov?.pos ?? layout.windowPos)[1];
      if (op === 72) return (ov?.size ?? layout.windowSize)[0];
      if (op === 73) return (ov?.size ?? layout.windowSize)[1];
      if (op === 74) {
        if (ov) delete ov.mojiCnt;
        return 0;
      }
      if (op === 75) {
        const next = ov ?? {};
        next.mojiCnt = [n(0) | 0, n(1) | 0];
        overrides.set(idx, next);
        return 0;
      }
      if (op === 76) return ov?.mojiCnt ? ov.mojiCnt[1] : layout.rows;
      if (op === 77) return ov?.mojiCnt ? ov.mojiCnt[0] : layout.columns;
    }
    if (op === 33 || op === 36 || op === 39 || op === 40) {
      // 1.1.141.3 0x555427..0x55549e: default open/close anime type & time from Gameexe.
      const cfg = parseMwndAnimation(
        configOf(state),
        idx,
        op === 33 || op === 36 ? 'open' : 'close',
      );
      return op === 36 || op === 40 ? cfg.type : cfg.time;
    }
    if (op === 38 || op === 46 || op === 47 || op === 48) {
      // 1.1.141.3 0x5553e7..0x55541d: active (overridden or default) open/close anime type & time.
      const isOpen = op === 47 || op === 48;
      const base = parseMwndAnimation(configOf(state), idx, isOpen ? 'open' : 'close');
      const ov = isOpen
        ? state.messageOpenAnimations?.get(idx)
        : state.messageCloseAnimations?.get(idx);
      return op === 38 || op === 48 ? (ov?.type ?? base.type) : (ov?.time ?? base.time);
    }
    if (op === 34 || op === 37 || op === 41 || op === 42) {
      // 34=set_open_anime_time, 37=set_open_anime_type, 41=init_open_anime_type, 42=init_open_anime_time
      const animations = (state.messageOpenAnimations ??= new Map());
      const settings = animations.get(idx) ?? {};
      if (op === 34) settings.time = n(0) | 0;
      if (op === 37) settings.type = n(0) | 0;
      if (op === 41) delete settings.type;
      if (op === 42) delete settings.time;
      if (settings.type === undefined && settings.time === undefined) animations.delete(idx);
      else animations.set(idx, settings);
      return 0;
    }
    if (op === 35 || op === 43 || op === 44 || op === 45) {
      // 35=set_close_anime_time, 43=init_close_anime_type, 44=init_close_anime_time, 45=set_close_anime_type
      const animations = (state.messageCloseAnimations ??= new Map());
      const settings = animations.get(idx) ?? {};
      if (op === 35) settings.time = n(0) | 0;
      if (op === 44) delete settings.time;
      if (op === 45) settings.type = n(0) | 0;
      if (op === 43) delete settings.type;
      if (settings.type === undefined && settings.time === undefined) animations.delete(idx);
      else animations.set(idx, settings);
      return 0;
    }
    if (op === 78 || op === 79) {
      // 78=set_waku_file (0x553f8c -> 0x5f3f50), 79=init_waku_file (0x553f7c -> 0x5f3e50)
      // Native set stores the argument string verbatim (empty stays empty
      // and get_waku_file at 0x553fb6 reads it back); only init reloads the
      // Gameexe file, modeled here by dropping the override.
      const file = op === 78 ? s(0) : '';
      const files = (state.messageFrameFiles ??= new Map());
      if (op === 78) files.set(idx, file);
      else files.delete(idx);
      await display?.setMessageFrameFile(idx, file);
      return 0;
    }
    if (op === 80 || op === 83) {
      // 80=get_waku_file (0x553fb6), 83=get_filter_file (0x554013)
      const override =
        op === 80 ? state.messageFrameFiles?.get(idx) : state.messageFilterFiles?.get(idx);
      if (!back && override !== undefined) return override;
      const wakuNo =
        (back ? undefined : state.mwndWindowOverrides?.get(idx)?.waku?.[0]) ??
        parseMwndWakus(configOf(state), idx).wakuNo;
      const waku = wakuNo >= 0 ? parseWakuFiles(configOf(state), wakuNo) : undefined;
      return (op === 80 ? waku?.wakuFile : waku?.filterFile) ?? '';
    }
    if (op === 81 || op === 82) {
      // 81=set_filter_file (0x553fe9 -> 0x5f42d0), 82=init_filter_file (0x553fd9 -> 0x5f41d0)
      // Set stores the argument verbatim (see set_waku_file above); only
      // init drops the override back to the Gameexe filter file.
      const file = op === 81 ? s(0) : '';
      const files = (state.messageFilterFiles ??= new Map());
      if (op === 81) files.set(idx, file);
      else files.delete(idx);
      await display?.setMessageFilterFile(idx, file);
      return 0;
    }
  }
  if (path[4] === 30 || path[4] === 53) return objectCommandOf(state, {...command, path});
  if (path.length === 6 && path[2] === -1 && path[4] === 32 && path[5] === 3) {
    // 1.1.141.3 0x555122 -> 0x559200 @ 0x559315 returns the configured button count for this MWND.
    return display?.messageButtonCount(path[3]!);
  }
  if (path.length === 8 && path[2] === -1 && path[4] === 32 && path[5] === -1 && path[7] === 41) {
    // A WAKU rebuild can stage its buttons in ordinary child objects.
    // Restore the script-controlled properties onto the new live controls.
    const source = args[0];
    const object = Array.isArray(source)
      ? siglusObject(state as unknown as SiglusObjectPropertiesState, siglusStagePath([...source]))
      : undefined;
    const window = path[3]!,
      button = path[6]!;
    display?.setMessageButtonProperty(window, button, 0, Number(Boolean(object?.visible)));
    display?.setMessageButtonProperty(window, button, 1, object?.pattern ?? 0);
    display?.setMessageButtonProperty(window, button, 3, object?.x ?? 0);
    display?.setMessageButtonProperty(window, button, 4, object?.y ?? 0);
    return 0;
  }
  if (path.length === 8 && path[2] === -1 && path[4] === 32 && path[5] === -1 && path[7] === 124) {
    return display?.messageButtonPointerState(path[3]!, path[6]!);
  }
  if (
    path.length === 9 &&
    path[2] === -1 &&
    path[4] === 32 &&
    path[5] === -1 &&
    (path[7] === 51 || path[7] === 64)
  ) {
    // The MWND button receiver delegates X/Y to object integer events (0x555122).
    const window = path[3]!;
    const button = path[6]!;
    const axis = path[7] === 51 ? 'x' : 'y';
    if (path[8] === 5)
      return Number(display?.messageButtonPositionEventActive(window, button, axis));
    if (path[8] === 3) {
      display?.endMessageButtonPositionEvent?.(window, button, axis);
      return 0;
    }
    if (path[8] === 0 || path[8] === 7) {
      // Delay is stored raw signed natively (0x55db90 op0 [edi+0x10]=arg2
      // via delegation 0x555133 -> 0x559200 -> 0x55a2bc); the active
      // window ends at duration+delay (possibly already past). Duration
      // stays clamped only because the WAAPI consumer rejects negatives.
      display?.offsetMessageButton(window, button, axis, n(0) | 0, {
        duration: Math.max(0, n(1) | 0),
        delay: n(2) | 0,
        easing: eventEasing(n(3) | 0),
        fill: 'backwards',
      });
      return 0;
    }
  }
  if (path.length === 9 && path[8] === 2) {
    const offsets = messageButtonListOf(state, path);
    if (offsets) {
      // Native object y_rep/x_rep resize (0x55d9f0 -> 0x561640) stores an int32 count.
      offsets.length = Math.max(0, n(0) | 0);
      updateMessageButtonOf(state, path, offsets);
      return 0;
    }
  }
  if (
    path.length === 11 &&
    path[8] === -1 &&
    path[10] === 0 &&
    (path[7] === 112 || path[7] === 113)
  ) {
    const offsetPath = [...path.slice(0, 7), path[7] === 112 ? 54 : 63];
    const slot = path[9]!;
    // Native 0x55db90 intEvent slot set rejects negative list indices.
    if (slot < 0) return 0;
    const offsets = messageButtonListOf(state, offsetPath);
    if (offsets) {
      offsets[slot] = n(0) | 0;
      const duration = Math.max(0, n(1) | 0);
      updateMessageButtonOf(
        state,
        offsetPath,
        offsets,
        duration > 0
          ? {
              duration,
              delay: n(2) | 0,
              easing: eventEasing(n(3) | 0),
              fill: 'backwards',
            }
          : undefined,
      );
      return 0;
    }
  }
  return undefined;
}

/**
 * `stage.btnselitem_list` (member 5, receiver 0x5556e0) extracted from
 * `SiglusPlayer.btnSelCommand`. For `excall.stage` the player routes with a
 * transformed [38, 5, ...] path (native 0x5666da -> 0x5556e0 on the EXCALL
 * stage base), sharing the front btnsel page like the indexed EXCALL form.
 */
export function siglusBtnSelCommand(
  state: SiglusMwndCommandsState,
  page: number,
  path: number[],
  args: readonly Argument[],
  command: SiglusCommand,
): Promise<Value | undefined> | Value | undefined {
  const n = (i: number) => Number(args[i] ?? 0);
  const byPage = (state.btnSelItemsByPage ??= new Map());
  let items = byPage.get(page);
  if (!items) byPage.set(page, (items = []));
  if (path.length === 3) {
    // Receiver 0x5556e0 elem 1: clear-all (0x5560b0) + resize-to-arg0
    // (0x555fe0, grow-only after clear); elem 2: clear-all only.
    if (path[2] === 1) {
      const count = Math.max(0, n(0) | 0);
      byPage.set(
        page,
        Array.from({length: count}, () => ({name: ''})),
      );
      releaseUnusedObjectMoviesOf(state);
      return 0;
    }
    if (path[2] === 2) {
      byPage.set(page, []);
      releaseUnusedObjectMoviesOf(state);
      return 0;
    }
    return undefined;
  }
  if (path[2] !== -1 || path.length < 5) return undefined;
  const item = items[path[3]!];
  if (!item) return path[4] === 0 ? objectCommandOf(state, {...command, path}) : 0;
  if (path[4] !== 0) return undefined;
  return objectCommandOf(state, {...command, path});
}

/**
 * `stage.world_list` (member 8, element dispatcher 0x56e560) extracted
 * from `SiglusPlayer.worldCommand`. Alloc/free live in the stage
 * dispatcher (0x56675d alloc pushes the old count, 0x56678c free pops).
 */
export function siglusWorldCommand(
  state: SiglusMwndCommandsState,
  page: number,
  member: number,
  path: number[],
  args: readonly Argument[],
): Promise<Value | undefined> | Value | undefined {
  const n = (i: number) => Number(args[i] ?? 0);
  const freshWorld = (): SiglusWorld =>
    typeof state.freshWorld === 'function' ? state.freshWorld() : freshSiglusWorld();
  const resetWorld = (world: SiglusWorld): void => {
    if (typeof state.resetWorld === 'function') state.resetWorld(world);
    else resetSiglusWorld(world);
  };
  const evalWorldValue = (world: SiglusWorld, chan: number): number =>
    typeof state.evalWorldValue === 'function'
      ? state.evalWorldValue(world, chan)
      : evalSiglusWorldValue(world, chan, siglusGameNow(state as unknown as SiglusClockState));
  const byPage = (state.worldsByPage ??= new Map());
  let worlds = byPage.get(page);
  if (!worlds) byPage.set(page, (worlds = []));
  if (member === 8) {
    if (path.length === 3) {
      if (path[2] === 1) {
        // Native 0x566771..0x566782: pushes old count (0-based index of new world).
        // The alloc grow stores that index at +0xa0 (0x61867c) before the
        // reset leaf 0x617ad0 (0x618682), so sub 14 reads back the index.
        const index = worlds.length;
        const world = freshWorld();
        world.id0 = index;
        worlds.push(world);
        return index;
      }
      if (path[2] === 2) {
        if (worlds.length) worlds.pop();
        return 0;
      }
      return undefined;
    }
    if (path[2] !== -1 || path.length < 5) return undefined;
    const world = worlds[path[3]!];
    if (!world) return 0;
    const sub = path[4]!;
    if (sub >= 0 && sub <= 8) {
      if (path.length === 5) {
        if (args.length) {
          world.values[sub] = n(0) | 0;
          return 0;
        }
        return evalWorldValue(world, sub);
      }
      return undefined;
    }
    if (sub === 9 || sub === 16) {
      // Spherical recompute (0x56e92c / 0x56ea47): angles are decNow-degrees
      // converted as (arg/10) * [0xa86bf8] in f64, dist arg0 re-multiplied
      // per component; stores via cvttsd2si.
      const dist = n(0);
      const a1 = (n(1) / 10) * 0.01745329238474369;
      const a2 = (n(2) / 10) * 0.01745329238474369;
      const cosA2 = Math.cos(a2);
      const sinA1 = Math.sin(a1);
      const cosA1 = Math.cos(a1);
      const sinA2 = Math.sin(a2);
      if (sub === 9) {
        world.values[0] = siglusTruncateInt32(world.values[3]! - sinA1 * dist * cosA2);
        world.values[1] = siglusTruncateInt32(world.values[4]! + sinA2 * dist);
        world.values[2] = siglusTruncateInt32(world.values[5]! - cosA1 * dist * cosA2);
      } else {
        world.values[3] = siglusTruncateInt32(world.values[0]! + sinA1 * dist * cosA2);
        world.values[4] = siglusTruncateInt32(world.values[1]! + sinA2 * dist);
        world.values[5] = siglusTruncateInt32(world.values[2]! + cosA1 * dist * cosA2);
      }
      return 0;
    }
    if (sub >= 10 && sub <= 12) {
      const base = (sub - 10) * 3;
      world.values[base] = n(0) | 0;
      world.values[base + 1] = n(1) | 0;
      world.values[base + 2] = n(2) | 0;
      return 0;
    }
    if (sub === 13) {
      if (args.length) world.extra234 = n(0) | 0;
      return args.length ? 0 : world.extra234;
    }
    if (sub === 14) return world.id0;
    if (sub === 15) {
      resetWorld(world);
      return 0;
    }
    if (sub === 17) {
      if (args.length) {
        const v = n(0) | 0;
        world.extra238 = v < 0 ? 0 : v > 255 ? 255 : v;
        return 0;
      }
      return world.extra238;
    }
    if (sub >= 18 && sub <= 26) {
      const chan = sub - 18;
      if (path.length === 5) return evalWorldValue(world, chan);
      const op = path[5]!;
      const runIntEvent = (): Promise<number | undefined> | number | undefined =>
        typeof state.runObjectIntEvent === 'function'
          ? state.runObjectIntEvent(
              world as unknown as DrawObject,
              `w:${chan}`,
              op,
              args,
              () => evalWorldValue(world, chan),
              (v) => {
                world.values[chan] = v | 0;
              },
            )
          : siglusRunObjectIntEvent(
              state as unknown as SiglusObjectCommandsState,
              world as unknown as DrawObject,
              `w:${chan}`,
              op,
              args,
              () => evalWorldValue(world, chan),
              (v) => {
                world.values[chan] = v | 0;
              },
            );
      return runIntEvent();
    }
    if (sub === 27) {
      world.extraBc = world.values[0]!;
      world.extra114 = world.values[2]!;
      world.view240 = n(2) | 0;
      world.view244 = n(3) | 0;
      world.view24c = n(4) | 0;
      world.values[0] = n(0) | 0;
      world.extraC4 = world.values[0]!;
      world.values[2] = n(1) | 0;
      world.extra11c = world.values[2]!;
      return 0;
    }
    if (sub >= 28 && sub <= 31) {
      if (args.length) world.flags[sub - 28] = n(0) !== 0;
      return args.length ? 0 : Number(world.flags[sub - 28]!);
    }
    return undefined;
  }
  return undefined;
}

/**
 * `global.selbtn` (76) / `global.selbtn_cancel` (77) choice loop extracted
 * from `SiglusPlayer.runSelbtn`. Returns -1 immediately when no item is
 * visible, or when none is enabled and the call is not cancelable
 * (native would softlock on an empty enabled set otherwise), and -1 on
 * Escape/Backspace/context-menu cancel when cancelable.
 */
export async function siglusRunSelbtn(
  state: SiglusMwndCommandsState,
  command: SiglusCommand,
  cancelable: boolean,
): Promise<number> {
  if (typeof state.renderObjects === 'function') await state.renderObjects();
  const rawCall = parseSelbtnArgs(command.args, command.named);
  const call = {
    ...rawCall,
    items: rawCall.items.map((item) => ({...item, text: expandNamaeOf(state, item.text)})),
  };
  const hasEnabled = call.items.some((item) => selbtnPresentation(item.dispFlag) === 'enabled');
  const hasVisible = call.items.some((item) => selbtnPresentation(item.dispFlag) !== 'hidden');
  if (!hasVisible || (!hasEnabled && !cancelable)) return -1;
  const controller = (state.controller ??= new AbortController());
  const signal = controller.signal;
  signal.throwIfAborted();
  state.skip = false;
  const animate =
    !state.scriptMessageAnimationsDisabled && !systemOptionOf(state, 'NO_MWND_ANIME_ONOFF');
  const display = state.display;
  const win = (globalThis as {window?: Window}).window;
  const stage = display?.stage;
  const chosen = await new Promise<number>((resolve, reject) => {
    let settled = false;
    const cleanup = (): void => {
      settled = true;
      signal.removeEventListener('abort', abort);
      win?.removeEventListener('keydown', onKey);
      stage?.removeEventListener('contextmenu', onContextMenu, true);
    };
    const finish = (index: number): void => {
      if (settled) return;
      cleanup();
      // Decision tick 0x5c1ae2: SE index = (ebx sar 31 & 1) + 1, so a real
      // choice plays system SE 1 and a cancel (-1) plays SE 2 (0x60efe0).
      playSystemSoundOf(state, index >= 0 ? 1 : 2);
      resolve(index);
    };
    const fail = (error: unknown): void => {
      if (settled) return;
      cleanup();
      display?.clearSelectionButtons();
      reject(error);
    };
    const abort = (): void => fail(signal.reason);
    const onKey = (event: KeyboardEvent): void => {
      if (display?.selectionInputReady?.() === false) return;
      if (cancelable && (event.key === 'Escape' || event.key === 'Backspace')) {
        event.preventDefault();
        finish(-1);
        return;
      }
      const keyCode =
        event.key === 'Enter'
          ? 13
          : typeof event.key === 'string' && event.key.length === 1
            ? event.key.toUpperCase().charCodeAt(0)
            : (event.keyCode ?? 0);
      if (!event.repeat && SIGLUS_CONFIRM_KEYS.includes(keyCode)) {
        const hit = display?.selectionHitAtPointer?.();
        if (hit !== undefined && hit >= 0) {
          event.preventDefault();
          finish(hit);
        }
      }
    };
    const onContextMenu = (event: MouseEvent): void => {
      if (display?.selectionInputReady?.() === false) return;
      if (!cancelable) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      finish(-1);
    };
    signal.addEventListener('abort', abort, {once: true});
    win?.addEventListener('keydown', onKey);
    stage?.addEventListener('contextmenu', onContextMenu, true);
    void Promise.resolve(
      display?.showSelectionButtons(
        call,
        (index) => finish(index),
        () => playSystemSoundOf(state, 0),
        animate,
      ),
    ).catch(fail);
  });
  await display?.finishSelectionButtons(chosen, animate && !skippingOf(state));
  if (command.readFlag !== undefined && command.readFlag >= 0) {
    const readFlags = (state.readFlags ??= new Map());
    let flags = readFlags.get(command.scene);
    if (!flags) readFlags.set(command.scene, (flags = new Set()));
    if (!flags.has(command.readFlag)) {
      flags.add(command.readFlag);
      globalThis.localStorage?.setItem(
        (state.game?.saveKey ?? '') + ':read',
        JSON.stringify([...readFlags].map(([scene, set]) => [scene, [...set]])),
      );
    }
  }
  state.lastSelectionMessage = chosen >= 0 ? (call.items[chosen]?.text ?? '') : '';
  return chosen;
}
