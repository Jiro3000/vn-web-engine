import type {SiglusHistoryEntry} from './display.js';
import type {Argument} from './vm.js';
import {configIntPrefix} from './syscom-state.js';

export interface SiglusBacklogState<TPoint = unknown> {
  backlog: SiglusHistoryEntry[];
  historyNext: boolean;
  historyPoints: WeakMap<SiglusHistoryEntry, TPoint>;
  msgbackCurrentPoint?: TPoint;
  /** Recorder counter incremented per recorded backlog page (native
   * [mgr+0x36c] at 0x65a95f); gates capture via MESSAGE_BACK_SAVE.INTERVAL. */
  messageBackSaveCounter?: number;
}

/**
 * Native MESSAGE_BACK_SAVE.INTERVAL (loader store at 0x69cda0 over
 * +0x14844, preset 1 at 0x696350): the snapshot recorder at 0x65a949
 * clamps it to at least 1 (`cmp edi,1` / `cmovl` at 0x65a95a) and only
 * captures a history point when counter % INTERVAL == 0. The remainder
 * is taken from the counter value loaded at 0x65a95f BEFORE the +1 store
 * at 0x65a96a/0x65a96d (idiv at 0x65a968, remainder test at 0x65a973), so
 * with the zero-initialised mgr counter the first recorded page always
 * captures and INTERVAL=3 captures pages 1, 4, 7, ... .
 */
export function siglusMessageBackSaveInterval(
  config: ReadonlyMap<string, string> | undefined,
): number {
  const value = configIntPrefix(config?.get('MESSAGE_BACK_SAVE.INTERVAL'), 1);
  return value < 1 ? 1 : value;
}

/** Advances the recorder counter and reports whether this page captures. */
export function siglusShouldCaptureHistoryPoint<TPoint>(
  state: SiglusBacklogState<TPoint>,
  config: ReadonlyMap<string, string> | undefined,
): boolean {
  const counter = state.messageBackSaveCounter ?? 0;
  state.messageBackSaveCounter = counter + 1;
  return counter % siglusMessageBackSaveInterval(config) === 0;
}

/**
 * Native 1.1.141.3 0x6979b1 & 0x69f2e7..0x69f320 (disc-132):
 * defaults MSGBK.HISTORY_CNT to 256, parses %d, accepts [0, 1024] else retains 256.
 */
export function siglusHistoryCapacity(config: ReadonlyMap<string, string>): number {
  const count = configIntPrefix(config.get('MSGBK.HISTORY_CNT'), 256);
  return count >= 0 && count <= 1024 ? count : 256;
}

/**
 * Native 1.1.141.3 0x5e3ca0: rotates the oldest entry on every insertion
 * into a full ring. A zero MSGBK.HISTORY_CNT ([0,1024] validator admits
 * 0) fails the capacity test at 0x5e3cb6 (`je 0x5e3e71` ret) BEFORE the
 * reservation flag +0x158 is cleared at 0x5e3cbc, so the ring stays empty
 * and historyNext survives the insertion attempt untouched.
 */
export function appendSiglusHistory<TPoint>(
  state: SiglusBacklogState<TPoint>,
  entry: SiglusHistoryEntry,
  capacity: number,
): void {
  if (capacity <= 0) return;
  state.backlog.push(entry);
  state.historyNext = false;
  const excess = state.backlog.length - capacity;
  if (excess > 0) state.backlog.splice(0, excess);
}

/** Native 1.1.141.3 0x555b20 case 6 (msgbk.clear): clears backlog entries and current-point pin. */
export function clearSiglusHistory<TPoint>(state: SiglusBacklogState<TPoint>): void {
  state.backlog.length = 0;
  state.historyNext = false;
  state.msgbackCurrentPoint = undefined;
}

/**
 * Native 1.1.141.3 0x6a1f20: MWND.nnn.MSG_BACK_INSERT_NL controls whether a new entry opens a
 * separate backlog line or appends to the current backlog entry when the speaker matches.
 */
export function addSiglusHistory<TPoint>(
  state: SiglusBacklogState<TPoint>,
  entry: SiglusHistoryEntry,
  insertNl: boolean,
  capacity: number,
): void {
  if (!entry.text.length) return;
  const last = state.backlog.at(-1);
  // Native 0x680f25/0x680f73: image rows are standalone and never merge with text rows.
  if (!last?.text.some((fragment) => Boolean(fragment.image))) {
    if (!state.historyNext && !insertNl && last && last.name === entry.name) {
      // Slots and selection checkpoints share immutable rows with the live ring.
      const merged = {
        ...last,
        text: [...last.text, ...entry.text],
        voices: [...last.voices, ...entry.voices],
      };
      const point = state.historyPoints?.get(last);
      if (point !== undefined) state.historyPoints.set(merged, point);
      state.backlog[state.backlog.length - 1] = merged;
      return;
    }
  }
  appendSiglusHistory(state, entry, capacity);
}

/**
 * Native 1.1.141.3 0x555b20 -> 0x555860 (msgbk root 145):
 * 1=insert_msg, 2=go_next_msg (0x680d40), 3=add_msg (0x65a830), 4=add_koe (0x680d90),
 * 5=add_namae (0x680e40), 6=clear.
 * Named args: 0=scene_name (str), 1=line_no (int), 2=no_save_flag (int).
 */
export function executeSiglusMsgbkCommand<TPoint>(
  state: SiglusBacklogState<TPoint>,
  member: number | undefined,
  args: readonly Argument[],
  named: readonly number[],
  sceneNames: readonly string[] | undefined,
  capacity: number,
): number | undefined {
  const n = (index: number): number => Number(args[index] ?? 0);
  const s = (index: number): string => String(args[index] ?? '');
  const positional = args.length - named.length;
  const namedSceneIdx = named.indexOf(0);
  const namedNoSaveIdx = named.indexOf(2);
  const namedScene = namedSceneIdx >= 0 ? s(positional + namedSceneIdx) : undefined;
  const noSaveFlag = namedNoSaveIdx >= 0 ? Boolean(n(positional + namedNoSaveIdx)) : false;
  const hasValidScene = (): boolean => {
    if (!namedScene) return true;
    if (!sceneNames?.length) return true;
    const lower = namedScene.toLowerCase();
    return sceneNames.some((name) => name.toLowerCase() === lower);
  };
  const ensureLast = (): {
    name: string;
    text: {text: string; ruby?: string}[];
    voices: {id: number; character?: number}[];
  } => {
    const last = state.backlog.at(-1);
    if (last && !state.historyNext) {
      const mutable = {name: last.name, text: [...last.text], voices: [...last.voices]};
      const point = state.historyPoints?.get(last);
      if (point && !noSaveFlag) state.historyPoints.set(mutable, point);
      state.backlog[state.backlog.length - 1] = mutable;
      return mutable;
    }
    const created = {
      name: '',
      text: [] as {text: string; ruby?: string}[],
      voices: [] as {id: number; character?: number}[],
    };
    appendSiglusHistory(state, created, capacity);
    return created;
  };
  if (member === 1) {
    // insert_msg (0x555bb6 -> go-next 0x680d40 -> add_msg 0x65a830)
    if (hasValidScene() && s(0)) {
      const last = state.backlog.at(-1);
      if (
        last &&
        !state.historyNext &&
        last.text.some((f) => f.text.length > 0 || Boolean(f.image))
      )
        state.historyNext = true;
      ensureLast().text.push({text: s(0)});
    }
    return 0;
  }
  if (member === 2) {
    // go_next_msg (0x680d40 / 0x5e4070): advance when image flag (+0x00) or text (+0x14) is set.
    const last = state.backlog.at(-1);
    if (last && last.text.some((fragment) => fragment.text.length > 0)) state.historyNext = true;
    if (last && last.text.some((fragment) => Boolean(fragment.image))) state.historyNext = true;
    return 0;
  }
  if (member === 3) {
    // add_msg (0x65a830): empty message string skips entry creation (0x65a85d).
    if (hasValidScene() && s(0)) ensureLast().text.push({text: s(0)});
    return 0;
  }
  if (member === 4) {
    // add_koe (0x680d90): negative id is a no-op (js at 0x680da3);
    // 1 positional -> (id, undefined), 2 positional -> (id, chara), >=3 -> (0, -1).
    if (hasValidScene()) {
      let id = 0;
      let character: number | undefined = -1;
      if (positional === 1) {
        id = n(0) | 0;
        character = undefined;
      } else if (positional === 2) {
        id = n(0) | 0;
        character = n(1) | 0;
      }
      if (id >= 0) ensureLast().voices.push({id, character});
    }
    return 0;
  }
  if (member === 5) {
    // add_namae (0x680e40): empty name is a no-op (0x680e50).
    if (hasValidScene() && s(0)) ensureLast().name = s(0);
    return 0;
  }
  if (member === 6) {
    // clear (0x555b20 case 6).
    clearSiglusHistory(state);
    return 0;
  }
  return undefined;
}
