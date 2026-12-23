import type {SiglusFrameAction} from './object-events.js';
import {
  siglusClockNow,
  siglusGameNow,
  siglusRealNow,
  type SiglusClockState,
} from './clock.js';
import {
  configIntPrefix,
  isSyscomHideMwndAvailable,
  isSyscomLoadAvailable,
  isSyscomMsgBackAvailable,
  isSyscomReadSkipAvailable,
  isSyscomReturnSelAvailable,
  isSyscomSaveAvailable,
  readSyscomMenuFlags,
  type SyscomMenu,
  type SyscomMenuFlags,
  type SyscomMenus,
} from './syscom-state.js';
import {evalSiglusCounterValue, type RealCounter} from './world-state.js';
import type {Argument, Value} from './vm.js';
import {siglusSaveCount, type SiglusSaveSlotState} from './save-slots.js';

/**
 * One native frame_action storage slot (anemoi SiglusEngine.exe):
 * scene index +0x120, command index +0x124, end_time +0x128,
 * scene name +0x12c, command name +0x144, extra args +0x15c,
 * counter object +0x214 (started +0xa0, frame_mode +0xa2, loop +0xa3,
 * from +0xa4, to +0xa8, duration +0xac, elapsed +0xb0), active byte
 * +0x2b4, real_time byte +0x2b5, is_end_action byte +0x2c8.
 */
export interface ActiveFrameAction {
  readonly path: readonly number[];
  readonly scene: string;
  readonly command: string;
  readonly args: readonly Argument[];
  readonly endTime: number;
  readonly realTime: boolean;
  readonly started: number;
  readonly modalFront: boolean;
}

export type SavedFrameAction = Omit<ActiveFrameAction, 'started' | 'modalFront'> & {
  elapsed: number;
  counter?: RealCounter;
};

export interface SiglusFrameActionPack {
  commandNames: readonly string[];
  commandScenes: readonly number[];
  sceneNames: readonly string[];
  scene?: (name: string) => {commandNames: readonly string[]};
}

export interface SiglusFrameActionState {
  frameActions: Map<string, ActiveFrameAction>;
  frameActionCounters: Map<string, RealCounter>;
  endingFrameActions?: Set<string>;
  modalFrontObjects?: unknown;
  excallAllocated?: boolean;
  timeStopped?: boolean;
  tickingFrameActions?: boolean;
  mainFrameActionDepth?: number;
  systemCallDepth?: number;
  noSaveObjectIds?: ReadonlySet<number>;
  game?: {
    pack?: SiglusFrameActionPack;
    config?: ReadonlyMap<string, string>;
  };
  vm?: {
    callScene(scene: string, command: string, args: readonly Argument[]): Promise<unknown>;
    canSuspend?: boolean;
    currentPosition?: () => {scene: string; line: number} | undefined;
  };
  controller?: {signal?: {aborted?: boolean} | undefined};
  unhandledCommands?: Map<string, {count: number; scene: string; line: number}>;
  // Message-window button state consulted by siglusFrameActionState.
  autoEnabled?: boolean;
  readSkipEnabled?: boolean;
  mwndBtnTouchEnabled?: boolean;
  disabledMessageButtons?: ReadonlySet<number>;
  globalExtraSwitches?: ReadonlyMap<number, boolean>;
  syscomMenus?: SyscomMenus;
  scriptMsgBackDisabled?: boolean;
  backlog?: readonly unknown[];
  savePoint?: unknown;
  scriptHideMwndDisabled?: boolean;
  selectionSaves?: readonly unknown[];
  pageAlreadyRead?: boolean;
  skipUnreadOverride?: boolean;
  options?: ReadonlyMap<string, boolean>;
  lastKoeNo?: number;
  quickSaves?: ReadonlyMap<number, unknown>;
  // Optional SiglusPlayer helper overrides (prototype/stub compatibility).
  // When absent, availability is derived from the raw fields above.
  syscomMenuFlags?: (menu: SyscomMenu) => SyscomMenuFlags;
  readSkipAvailable?: () => boolean;
  msgBackAvailable?: () => boolean;
  saveAvailable?: () => boolean;
  loadAvailable?: () => boolean;
  hideMwndAvailable?: () => boolean;
  returnSelAvailable?: () => boolean;
  saveCount?: (key: string, preset: number, max: number, min?: number) => number;
  globalExtraSwitch?: (slot: number) => boolean;
  systemOption?: (option: string) => boolean;
  recordUnhandled?: (
    bucket: Map<string, {count: number; scene: string; line: number}>,
    path: readonly number[],
    scene?: string,
    line?: number,
  ) => void;
}

const realTimeCounters = new WeakSet<RealCounter>();

function tagCounterClock(counter: RealCounter, realTime: boolean): RealCounter {
  if (realTime) realTimeCounters.add(counter);
  return counter;
}

/**
 * Native 1.1.141.3 counter dispatcher 0x560090 (leaves 0x5c91e0 get / 0x5c9290 set):
 * 0=set, 1=get, 2=reset, 3=start, 4=stop, 5=resume, 7=check_value,
 * 9=start_real, 10=start_frame, 11=start_frame_real, 12=start_frame_loop,
 * 13=start_frame_loop_real, 14=check_active (started byte +0xa0, 0x5603bb).
 * Shared by scene/system counters and frame_action counters (+0x214).
 */
export function executeSiglusCounterCommand<K>(
  counters: Map<K, RealCounter>,
  id: K,
  member: number,
  args: readonly Argument[],
  clockHost?: SiglusClockState,
  defaultRealTime = false,
): Value | undefined {
  const counter = counters.get(id);
  // EXCALL keeps running while the main stage is paused. All start variants
  // inherit the owner's clock, including the ordinary start used by save UI.
  const restart = member === 3 || member === 10 || member === 12;
  const isReal =
    defaultRealTime ||
    member === 9 ||
    member === 11 ||
    member === 13 ||
    (!restart && counter !== undefined && realTimeCounters.has(counter));
  const now = siglusClockNow(clockHost, isReal);
  const elapsed = counter ? (counter.pausedAt ?? now) - counter.start : 0;
  switch (member) {
    case 0: {
      // set (1.1.141.3 0x5c9290..0x5c9306): in frame_mode (+0xa2 != 0), preserves range and inverse-maps value to elapsed.
      const val = Number(args[0] ?? 0) | 0;
      if (counter?.range) {
        const {from, range} = counter;
        let nextElapsed = 0;
        if (range.to !== from) {
          // Native 0x5c9290: duration*(val-from) wraps int32 (imul at
          // 0x5c92cc) before signed idiv (0x5c92d0) — replicate the wrap.
          const raw = Math.trunc(Math.imul(range.duration, val - from) / (range.to - from));
          const maxElapsed = range.loop ? range.duration - 1 : range.duration;
          nextElapsed = Math.max(0, Math.min(maxElapsed, raw));
        }
        const refTime = counter.pausedAt ?? now;
        counters.set(
          id,
          tagCounterClock(
            {
              ...counter,
              start: refTime - nextElapsed,
            },
            isReal,
          ),
        );
      } else {
        counters.set(
          id,
          tagCounterClock(
            {
              start: now,
              from: val,
              ...(!counter || counter.pausedAt !== undefined ? {pausedAt: now} : {}),
            },
            isReal,
          ),
        );
      }
      return 0;
    }
    case 1: {
      // get
      return evalSiglusCounterValue(counter, elapsed);
    }
    case 7: {
      // 1.1.141.3 0x560090 case 7 (check_value): returns 1 iff current counter value >= target.
      const target = Number(args[0] ?? 0) | 0;
      return Number(evalSiglusCounterValue(counter, elapsed) >= target);
    }
    case 2: // reset
      counters.delete(id);
      return 0;
    case 3: // start
    case 9: // start_real
      counters.set(id, {start: now, from: 0});
      if (isReal) realTimeCounters.add(counters.get(id)!);
      return 0;
    case 4: // 1.1.102.1 0x533b7b pauses the counter without resetting its value.
      if (counter) counter.pausedAt ??= now;
      return 0;
    case 5: // 1.1.102.1 0x533b8c resumes the counter at its retained value.
      if (!counter) {
        counters.set(id, {start: now, from: 0});
        if (isReal) realTimeCounters.add(counters.get(id)!);
      } else if (counter.pausedAt !== undefined) {
        counter.start += now - counter.pausedAt;
        delete counter.pausedAt;
      }
      return 0;
    case 10: // start_frame (1.1.141.3 0x560090 case 10)
    case 11: // start_frame_real
      counters.set(id, {
        start: now,
        from: Number(args[0] ?? 0) | 0,
        range: {to: Number(args[1] ?? 0) | 0, duration: Number(args[2] ?? 0) | 0},
      });
      if (isReal) realTimeCounters.add(counters.get(id)!);
      return 0;
    case 12: // start_frame_loop (1.1.141.3 0x560090 case 12)
    case 13: // start_frame_loop_real
      counters.set(id, {
        start: now,
        from: Number(args[0] ?? 0) | 0,
        // Duration stored raw int32 (0x5601f5..0x560201): get leaf 0x5c91e0
        // returns `to` for duration <= 0 before any loop handling.
        range: {to: Number(args[1] ?? 0) | 0, duration: Number(args[2] ?? 0) | 0, loop: true},
      });
      if (isReal) realTimeCounters.add(counters.get(id)!);
      return 0;
    case 14: // check_active: 0x5603b6 tests only the started byte +0xa0
      return Number(Boolean(counter && counter.pausedAt === undefined));
  }
}

export function siglusFrameActionKey(
  state: SiglusFrameActionState,
  path: readonly number[],
): string {
  const modal = (path[0] === 38 || path[0] === 53 || path[0] === 79) && state.modalFrontObjects;
  return (modal ? 'modal:' : '') + path.join('.');
}

function frameActionCallbackParams(action: ActiveFrameAction): Argument[] {
  const p = action.path;
  const ownerPath =
    p.length >= 2 && p.at(-1) === 52
      ? p.slice(0, -1)
      : p.length >= 4 && p.at(-3) === 115 && p.at(-2) === -1
        ? p.slice(0, -3)
        : undefined;
  return ownerPath ? [action.path, ownerPath, ...action.args] : [action.path, ...action.args];
}

function recordSiglusFrameActionUnhandled(
  state: SiglusFrameActionState,
  faPath: readonly number[],
  scene: string,
): void {
  const bucket = state.unhandledCommands;
  if (!bucket) return;
  if (typeof state.recordUnhandled === 'function') {
    state.recordUnhandled(bucket, faPath, scene);
    return;
  }
  const key = faPath
    .map((part, i) => (i > 0 && faPath[i - 1] === -1 ? '*' : String(part)))
    .join('.');
  const existing = bucket.get(key);
  if (existing) {
    existing.count++;
    return;
  }
  if (bucket.size >= 256) return;
  const pos = state.vm?.currentPosition?.();
  bucket.set(key, {count: 1, scene: scene ?? pos?.scene ?? '', line: pos?.line ?? -1});
}

/**
 * Native Gameexe save-count parse (loader 0x69cc29): %d digit prefix, int32
 * wrap, range else preset; shared with save-slots.ts (siglusSaveCount).
 * A state double's own/prototype saveCount helper, when present, still
 * wins (plain-object .call() compatibility).
 */
function siglusFrameActionSaveCount(
  state: SiglusFrameActionState,
  key: string,
  preset: number,
  max: number,
  min = 0,
): number {
  if (typeof state.saveCount === 'function') return state.saveCount(key, preset, max, min);
  return siglusSaveCount(state as unknown as SiglusSaveSlotState, key, preset, max, min);
}

export function siglusFrameActionState(
  state: SiglusFrameActionState,
  {id, type, state: switchState, slot, call}: SiglusFrameAction,
  readSkipping: boolean,
): 'hidden' | 'disabled' | 'enabled' {
  const menuFlags = (menu: SyscomMenu): SyscomMenuFlags =>
    typeof state.syscomMenuFlags === 'function'
      ? state.syscomMenuFlags(menu)
      : readSyscomMenuFlags((state.syscomMenus ??= {}), state.game?.config, menu);
  // 1.1.141.3 loader stores setne(%d) for CONFIG.*.ONOFF bytes (global-extra
  // switch at 0x69b3c5, KOE_DONT_STOP at 0x69b54b), so any nonzero %d is on.
  const globalExtraSwitch = (slotNo: number): boolean =>
    typeof state.globalExtraSwitch === 'function'
      ? state.globalExtraSwitch(slotNo)
      : (state.globalExtraSwitches?.get(slotNo) ??
        configIntPrefix(
          state.game?.config?.get(
            `CONFIG.GLOBAL_EXTRA_SWITCH.${String(slotNo).padStart(3, '0')}.ONOFF`,
          ),
          0,
        ) !== 0);
  const systemOption = (option: string): boolean => {
    if (typeof state.systemOption === 'function') return state.systemOption(option);
    const configKey = 'CONFIG.' + option.replace(/_ONOFF$/, '.ONOFF');
    return (
      state.options?.get(option) ??
      configIntPrefix(
        state.game?.config?.get(configKey) ?? state.game?.config?.get('CONFIG.' + option),
        0,
      ) !== 0
    );
  };
  const readSkipAvailable = (): boolean =>
    typeof state.readSkipAvailable === 'function'
      ? state.readSkipAvailable()
      : isSyscomReadSkipAvailable(
          menuFlags('READ_SKIP'),
          Boolean(state.pageAlreadyRead),
          Boolean(state.skipUnreadOverride),
          systemOption('SKIP_UNREAD_MESSAGE_ONOFF'),
        );
  const msgBackAvailable = (): boolean =>
    typeof state.msgBackAvailable === 'function'
      ? state.msgBackAvailable()
      : isSyscomMsgBackAvailable(
          menuFlags('MSG_BACK'),
          Boolean(state.scriptMsgBackDisabled),
          state.backlog?.length ?? 0,
        );
  const saveAvailable = (): boolean =>
    typeof state.saveAvailable === 'function'
      ? state.saveAvailable()
      : isSyscomSaveAvailable(menuFlags('SAVE'), Boolean(state.savePoint));
  const loadAvailable = (): boolean =>
    typeof state.loadAvailable === 'function'
      ? state.loadAvailable()
      : isSyscomLoadAvailable(menuFlags('LOAD'));
  const hideMwndAvailable = (): boolean =>
    typeof state.hideMwndAvailable === 'function'
      ? state.hideMwndAvailable()
      : isSyscomHideMwndAvailable(menuFlags('HIDE_MWND'), Boolean(state.scriptHideMwndDisabled));
  const returnSelAvailable = (): boolean =>
    typeof state.returnSelAvailable === 'function'
      ? state.returnSelAvailable()
      : isSyscomReturnSelAvailable(menuFlags('RETURN_SEL'), state.selectionSaves?.length ?? 0);

  if (type === 'auto_mode' && switchState !== Number(state.autoEnabled)) return 'hidden';
  if (type === 'read_skip' && switchState !== Number(state.readSkipEnabled)) return 'hidden';
  if (slot !== undefined && switchState !== Number(globalExtraSwitch(slot))) return 'hidden';
  if (
    !state.mwndBtnTouchEnabled ||
    state.disabledMessageButtons?.has(id) ||
    (readSkipping && type !== 'read_skip')
  )
    return 'disabled';
  let enabled: boolean;
  switch (type) {
    case 'auto_mode':
      enabled = menuFlags('AUTO_MODE').every(Boolean);
      break;
    case 'global_switch':
    case 'none':
      enabled = Boolean(call);
      break;
    case 'read_skip':
      enabled = readSkipAvailable();
      break;
    case 'config':
      // 1.1.141.3 0x602670 case 0xb: CONFIG button requires CONFIG_SCENE plus SYSCOMMENU.CONFIG (+0x16/+0x17).
      enabled =
        Boolean(state.game?.config?.has('CONFIG_SCENE')) && menuFlags('CONFIG').every(Boolean);
      break;
    case 'msg_log':
      enabled = msgBackAvailable();
      break;
    case 'koe_play':
      // 1.1.141.3 0x602670: koe_play button checks latest voice ID ([0xae1a84 + 0x338] >= 0).
      enabled = (state.lastKoeNo ?? -1) >= 0;
      break;
    case 'close_mwnd':
      enabled = hideMwndAvailable();
      break;
    case 'return_sel':
      enabled = returnSelAvailable();
      break;
    case 'save':
      enabled = saveAvailable();
      break;
    case 'qsave':
      // 1.1.141.3 0x602670 case 7: qsave also requires QUICK_SAVE.CNT > 0.
      enabled =
        saveAvailable() && siglusFrameActionSaveCount(state, 'QUICK_SAVE.CNT', 3, 10000) > 0;
      break;
    case 'load':
      enabled = loadAvailable();
      break;
    case 'qload':
      // 1.1.141.3 0x602670 case 8: qload also requires QUICK_SAVE.CNT > 0 and an existing quick save.
      enabled =
        loadAvailable() &&
        siglusFrameActionSaveCount(state, 'QUICK_SAVE.CNT', 3, 10000) > 0 &&
        (state.quickSaves?.size ?? 0) > 0;
      break;
    default:
      enabled = false;
  }
  return enabled ? 'enabled' : 'disabled';
}

export async function startSiglusFrameAction(
  state: SiglusFrameActionState,
  faPath: readonly number[],
  scene: string,
  endTime: number,
  command: string,
  extraArgs: readonly Argument[],
  realTime: boolean,
): Promise<void> {
  const key = siglusFrameActionKey(state, faPath);
  // Native start gate (0x5605d7/0x5606da -> lookup 0x6a4f70 at 0x56064f,
  // signed test/jns at 0x560654): the command name is resolved (global
  // table, then current scene; ASCII-only fold via 0x6bbaf0) BEFORE the
  // start leaf 0x5d0450 runs. A miss logs severity 9 and returns — the
  // previous action and its counter are completely untouched.
  const name = command.replace(/[A-Z]/g, (ch) => ch.toLowerCase());
  const pack = state.game?.pack;
  const exported = pack ? pack.commandNames.indexOf(name) : -1;
  let callbackScene: string | undefined;
  if (exported >= 0) callbackScene = pack!.sceneNames[pack!.commandScenes[exported * 2]!];
  else if (pack?.scene?.(scene)?.commandNames?.includes(name)) callbackScene = scene;
  else {
    if (state.unhandledCommands) recordSiglusFrameActionUnhandled(state, faPath, scene);
    return;
  }
  // 1.1.141.3 0x5d0454 -> 0x5cfff0(1) -> 0x5d0090: overwriting an active frame_action runs end_action first.
  const previous = state.frameActions.get(key);
  if (previous) await runSiglusFrameActionEnd(state, key, previous);
  const isReal = faPath[0] === 65 || realTime;
  const now = siglusClockNow(state as unknown as SiglusClockState, isReal);
  state.frameActions.set(key, {
    path: [...faPath],
    scene: callbackScene ?? scene,
    command: name,
    args: [...extraArgs],
    endTime,
    realTime,
    started: now,
    modalFront: key.startsWith('modal:'),
  });
  state.frameActionCounters.set(key, {start: now, from: 0});
  if (isReal) realTimeCounters.add(state.frameActionCounters.get(key)!);
}

/**
 * Native save leaf 0x5d0130: serializes end_time (+0x128), scene/command
 * names (+0x12c/+0x144), extra args (+0x15c) and the counter block
 * (started/frame/loop/from/to/duration/elapsed at +0x2b4..+0x2c4).
 */
export function captureSiglusFrameActions(
  state: SiglusFrameActionState,
  now: number,
): SavedFrameAction[] | undefined {
  // disc-124: anemoi 1.1.141.3 0x5d0130 / 0x5d0250 serialize the
  // callback, arguments and current clocks for story frame actions.
  const saved: SavedFrameAction[] = [];
  for (const [key, {modalFront, started, ...action}] of state.frameActions) {
    const path = action.path;
    if (modalFront || path[0] === 65) continue;
    if (
      (path[0] === 37 || path[0] === 38) &&
      path[1] === 2 &&
      path[2] === -1 &&
      state.noSaveObjectIds?.has(path[3]!)
    )
      continue;
    const counter = state.frameActionCounters.get(key);
    saved.push({
      ...action,
      elapsed: now - started,
      counter: counter && {
        ...counter,
        start: counter.start - now,
        pausedAt: counter.pausedAt === undefined ? undefined : counter.pausedAt - now,
        range: counter.range && {...counter.range},
      },
    });
  }
  return saved.length ? saved : undefined;
}

export async function endSiglusFrameAction(
  state: SiglusFrameActionState,
  faPath: readonly number[],
): Promise<void> {
  const key = siglusFrameActionKey(state, faPath);
  // 1.1.141.3 0x5607c4 -> 0x5cfff0(1) -> 0x5d0090: end() triggers final callback with is_end_action=1.
  const active = state.frameActions.get(key);
  if (active) {
    await runSiglusFrameActionEnd(state, key, active);
  } else {
    state.frameActions.delete(key);
    state.frameActionCounters.delete(key);
  }
}

/**
 * Pin the frame_action counter (+0x214) before the end callback.
 * Native 0x5d0090 @0x5d0102 calls the counter-set leaf 0x5c9290, which in
 * frame_mode (+0xa2) preserves from/to/duration and inverse-maps the
 * pinned value to elapsed via idiv @0x5c92d0 (loop clamp duration-1
 * @0x5c92db, negative clamp 0 @0x5c92de, max clamp @0x5c92ee; to === from
 * stores elapsed 0 @0x5c92b0). The callback therefore observes the
 * 0x5c91e0 get value of that inverse mapping, not raw endTime.
 */
function pinSiglusFrameActionCounter(
  state: SiglusFrameActionState,
  key: string,
  endCounter: number,
  now: number,
): void {
  const counter = state.frameActionCounters.get(key);
  if (counter?.range) {
    const {from, range} = counter;
    let nextElapsed = 0;
    if (range.to !== from) {
      const raw = Math.trunc(Math.imul(range.duration, endCounter - from) / (range.to - from));
      const maxElapsed = range.loop ? range.duration - 1 : range.duration;
      nextElapsed = Math.max(0, Math.min(maxElapsed, raw));
    }
    state.frameActionCounters.set(key, {...counter, start: now - nextElapsed, pausedAt: now});
    return;
  }
  state.frameActionCounters.set(key, {start: now, from: endCounter, pausedAt: now});
}

export async function runSiglusFrameActionEnd(
  state: SiglusFrameActionState,
  key: string,
  action: ActiveFrameAction,
): Promise<void> {
  // 1.1.141.3 0x5d0090: clear active slot, set is_end_action=1 ([esi+0x2c8]), pin counter to
  // (end_time === -1 ? 0 : end_time) via 0x5c9290, invoke callback once, then clear is_end_action=0.
  state.frameActions.delete(key);
  const pack = state.game?.pack;
  const vmCanSuspend =
    !state.controller?.signal?.aborted &&
    (state.vm?.canSuspend === undefined || state.vm.canSuspend);
  const canRun = Boolean(
    vmCanSuspend &&
    typeof state.vm?.callScene === 'function' &&
    pack &&
    (pack.commandNames.includes(action.command) ||
      pack.scene?.(action.scene)?.commandNames.includes(action.command)),
  );
  if (!canRun) {
    state.frameActionCounters.delete(key);
    return;
  }
  const now = siglusClockNow(
    state as unknown as SiglusClockState,
    action.path[0] === 65 || action.realTime,
  );
  const endCounter = action.endTime === -1 ? 0 : action.endTime;
  pinSiglusFrameActionCounter(state, key, endCounter, now);
  const ending = state.endingFrameActions;
  ending?.add(key);
  const previousDepth = state.mainFrameActionDepth;
  try {
    const p = action.path;
    const isExcallAction = p[0] === 65;
    const params = frameActionCallbackParams(action);
    state.mainFrameActionDepth =
      !isExcallAction && !action.modalFront ? state.systemCallDepth : undefined;
    await state.vm!.callScene(action.scene, action.command, params);
  } finally {
    state.mainFrameActionDepth = previousDepth;
    ending?.delete(key);
    if (!state.frameActions.has(key)) state.frameActionCounters.delete(key);
  }
}

export function siglusIsFrameActionEnding(
  state: SiglusFrameActionState,
  faPath: readonly number[],
): number {
  // 1.1.141.3 0x5607e9..0x5607fe: case 4 (is_end_action) returns byte ptr [esi + 0x2c8] != 0.
  return Number(Boolean(state.endingFrameActions?.has(siglusFrameActionKey(state, faPath))));
}

export function siglusFrameActionCounter(
  state: SiglusFrameActionState,
  faPath: readonly number[],
  member: number,
  args: readonly Argument[] = [],
): Value | undefined {
  const key = siglusFrameActionKey(state, faPath);
  const isReal = faPath[0] === 65 || Boolean(state.frameActions.get(key)?.realTime);
  const value = executeSiglusCounterCommand(
    state.frameActionCounters,
    key,
    member,
    args,
    state as unknown as SiglusClockState,
    isReal,
  );
  // Native 0x5603bb (counter case 14): returns the started byte (+0xa0) alone,
  // with no accompanying frame_action-active test.
  if (member === 14) return Number(Boolean(value));
  return value;
}

export async function tickSiglusFrameActions(state: SiglusFrameActionState): Promise<void> {
  if (state.tickingFrameActions || !state.frameActions?.size) return;
  state.tickingFrameActions = true;
  const previousDepth = state.mainFrameActionDepth;
  try {
    const clockHost = state as unknown as SiglusClockState;
    const gameNow = siglusGameNow(clockHost);
    const realNow = siglusRealNow(clockHost);
    // Native tick (anemoi 0x630870 accumulation, then the 0x6311cc/0x631210
    // expiry pass calling 0x5cfff0(1)) expires actions before the normal
    // callback pass runs, so every end_action lands before any tick callback.
    for (const [key, action] of [...state.frameActions]) {
      if (state.frameActions.get(key) !== action) continue;
      const isExcallAction = action.path[0] === 65;
      // Native 0x622e70 / 0x625c10: time_stop freezes normal-stage frame_actions,
      // while G_excall.is_ready (excallAllocated) frame_actions continue ticking.
      // Real-time actions accumulate the real delta even under time_stop
      // (accumulation loops 0x63088b cmovne selects real delta by +0x2b5).
      if (isExcallAction ? !state.excallAllocated : state.timeStopped && !action.realTime) continue;
      // Native expiry (0x6311cc): compare the counter-get leaf 0x5c91e0 value
      // against endTime (signed jl skip), not wall-clock since start — pause,
      // set-value, and frame-mode interpolation all move the expiry point.
      const counter = state.frameActionCounters.get(key);
      const now =
        isExcallAction || action.realTime || (counter && realTimeCounters.has(counter))
          ? realNow
          : gameNow;
      const counterElapsed = counter ? (counter.pausedAt ?? now) - counter.start : 0;
      if (
        action.endTime >= 0 &&
        evalSiglusCounterValue(counter, counterElapsed) >= action.endTime
      ) {
        await runSiglusFrameActionEnd(state, key, action);
      }
    }
    for (const [key, action] of [...state.frameActions]) {
      if (state.frameActions.get(key) !== action) continue;
      const isExcallAction = action.path[0] === 65;
      if (isExcallAction ? !state.excallAllocated : state.timeStopped && !action.realTime) continue;
      const pack = state.game?.pack;
      const canRun = Boolean(
        pack &&
        (pack.commandNames.includes(action.command) ||
          pack.scene?.(action.scene)?.commandNames.includes(action.command)),
      );
      if (!canRun) continue;
      // Native Siglus passes (frame_action_ref, owner_object_ref, ...extra_args)
      // for object.frame_action (52) and object.frame_action_ch (115.-1.<ch>),
      // and (frame_action_ref, ...extra_args) for global frame_action (79 / 53.-1.<ch>).
      const params = frameActionCallbackParams(action);
      // Native 0x5c8080 -> 0x598300 runs the callback on its owning object page.
      state.mainFrameActionDepth =
        !isExcallAction && !action.modalFront ? state.systemCallDepth : undefined;
      await state.vm?.callScene(action.scene, action.command, params);
    }
  } finally {
    state.mainFrameActionDepth = previousDepth;
    state.tickingFrameActions = false;
  }
}

export function clearSiglusObjectFrameActions(
  state: SiglusFrameActionState,
  objectPath: readonly number[],
): void {
  const prefix = siglusFrameActionKey(state, objectPath) + '.';
  const keys = new Set([
    ...(state.frameActions?.keys() ?? []),
    ...(state.frameActionCounters?.keys() ?? []),
  ]);
  for (const key of keys) {
    if (key.startsWith(prefix)) {
      state.frameActions?.delete(key);
      state.frameActionCounters?.delete(key);
    }
  }
}
