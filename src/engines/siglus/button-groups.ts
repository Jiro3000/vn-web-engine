import type {Argument, Value} from './vm.js';
import type {DrawObject} from './display.js';

export const EXCALL_GROUP_OFFSET = 100_000;

// Older saves store only the cancel flag. Preserve that representation
// unless start_cancel supplies an explicit sound (including sound zero).
export type SiglusPendingGroup = boolean | {cancelSe: number};

export interface SiglusButtonGroupState {
  activeGroups: Set<number>;
  cancelGroups: Set<number>;
  groupCancelSe?: Map<number, number>;
  backButtonGroups?: Map<number, SiglusPendingGroup>;
  decisions: Map<number, number>;
  lastGroupResults?: Map<number, number>;
  lastGroupActions?: Map<number, number>;
  groupHitNos?: Map<number, number>;
  groupPushedNos?: Map<number, number>;
  groupProps?: Map<string, number>;
}

/**
 * Sticky hit_no field (+0x1cc, written at 0x602976 during input update):
 * updated only when the live button state hits this group, cleared only on init/start/decide/cancel.
 */
export function stickySiglusGroupHitNo(
  state: SiglusButtonGroupState,
  group: number,
  liveHit: number,
): number {
  if (liveHit >= 0) (state.groupHitNos ??= new Map()).set(group, liveHit);
  return state.groupHitNos?.get(group) ?? -1;
}

/**
 * Sticky pushed_no field (+0x1d0, written at 0x602a00 during input update):
 * updated only when the live button state pushes this group, cleared only on init/start/decide/cancel.
 */
export function stickySiglusGroupPushedNo(
  state: SiglusButtonGroupState,
  group: number,
  livePushed: number,
): number {
  if (livePushed >= 0) (state.groupPushedNos ??= new Map()).set(group, livePushed);
  return state.groupPushedNos?.get(group) ?? -1;
}

/**
 * Native 1.1.141.3 0x602a55..0x602a82 (decide) and 0x5d19ac..0x5d1a0d (cancel):
 * deactivates the group, records decided (+0x134), result (+0x138 = 1 or -1), and
 * result_button_action (+0x13c = id on decide, sticky hit_no on cancel), then clears sticky fields.
 */
export function decideSiglusButtonGroup(
  state: SiglusButtonGroupState,
  group: number,
  id: number,
  cancelled: boolean,
  liveHit: number,
): boolean {
  if (!state.activeGroups.delete(group)) return false;
  const resultButton = cancelled ? stickySiglusGroupHitNo(state, group, liveHit) : id;
  state.cancelGroups.delete(group);
  state.decisions.set(group, id);
  state.lastGroupResults?.set(group, cancelled ? -1 : 1);
  state.lastGroupActions?.set(group, resultButton);
  state.groupHitNos?.delete(group);
  state.groupPushedNos?.delete(group);
  return true;
}

function initGroupProperties(state: SiglusButtonGroupState, prefix: string): void {
  // 0x5d186f, 0x5d187f and 0x5d188c write just this receiver's
  // order, layer and cancel priority. Another page may reuse its index.
  for (const member of [8, 13, 14]) state.groupProps?.delete(`${prefix}.${member}`);
}

export function clearGroupPageProperties(state: SiglusButtonGroupState, page: string): void {
  if (!state.groupProps) return;
  const prefix = page + '.6.-1.';
  for (const key of state.groupProps.keys())
    if (key.startsWith(prefix)) state.groupProps.delete(key);
}

/**
 * Native 1.1.141.3 0x5668e0 (objbtngroup dispatcher) -> 0x5d1860 (init) / 0x5d1900 (start).
 * Returns `{value, syncActive}` so callers sync active groups with the display only when needed.
 */
export function executeSiglusButtonGroupCommand(
  state: SiglusButtonGroupState,
  group: number,
  command: number,
  args: readonly Argument[],
  propKeyPrefix: string | undefined,
  readLiveButton: (group: number, pressed: boolean) => number,
): {value: Value | undefined; syncActive: boolean} {
  // Native lookup 0x566dc0 rejects negative indices (js at 0x566df3) and
  // out-of-range indices (jle at 0x566e0e) before dispatching 0x5668e0:
  // the command is a silent no-op with no value on both stage receivers.
  if (group < 0) return {value: undefined, syncActive: false};
  // The back page shares the native dispatch table, but cannot receive
  // a front-page hit or decision while waiting for a wipe.
  if (propKeyPrefix?.startsWith('37.6.-1.')) {
    const pending = (state.backButtonGroups ??= new Map());
    switch (command) {
      case 2:
      case 10: {
        const cancelSe = command === 10 && args.length ? Number(args[0]) | 0 : -1;
        pending.set(group, cancelSe >= 0 ? {cancelSe} : command === 10);
        state.groupProps?.delete(propKeyPrefix + '.14');
        return {value: 0, syncActive: false};
      }
      case 4:
      case 5:
        pending.delete(group);
        if (command === 4) initGroupProperties(state, propKeyPrefix);
        return {value: 0, syncActive: false};
      case 3:
        return {value: -2, syncActive: false};
      case 6:
      case 7:
        return {value: -1, syncActive: false};
      case 15:
      case 16:
        return {value: 0, syncActive: false};
    }
  }
  switch (command) {
    case 2: // start (0x5668e0 -> 0x5d1900: clears cancel flag, cancel_priority, and resets decided=-2)
    case 10: // start_cancel (0x5668e0: sets cancel flag +0x143=1, cancel_se_no +0x130, decided=-2)
      state.activeGroups.add(group);
      if (command === 10) {
        state.cancelGroups.add(group);
        const cancelSe = args.length >= 1 ? Number(args[0]) | 0 : -1;
        if (cancelSe >= 0) (state.groupCancelSe ??= new Map()).set(group, cancelSe);
        else state.groupCancelSe?.delete(group);
      } else {
        state.cancelGroups.delete(group);
        state.groupCancelSe?.delete(group);
      }
      state.decisions.delete(group);
      state.lastGroupResults?.delete(group);
      state.lastGroupActions?.delete(group);
      state.groupHitNos?.delete(group);
      state.groupPushedNos?.delete(group);
      if (propKeyPrefix) state.groupProps?.delete(`${propKeyPrefix}.14`);
      return {value: 0, syncActive: true};
    case 3: // get_decided_no (0x566ab4)
      return {value: state.decisions.get(group) ?? -2, syncActive: false};
    case 15: // get_result (0x566ac4, +0x138)
      return {value: state.lastGroupResults?.get(group) ?? 0, syncActive: false};
    case 16: // get_result_button_action (0x566ad4, +0x13c)
      return {value: state.lastGroupActions?.get(group) ?? 0, syncActive: false};
    case 4: // init (0x5668e0 -> 0x5d1860: also resets order/layer/cancel_priority +0x124..+0x12c)
    case 5: // end (0x566a7e: only clears active flag and decision)
      state.activeGroups.delete(group);
      state.cancelGroups.delete(group);
      state.groupCancelSe?.delete(group);
      state.decisions.delete(group);
      if (command === 4) {
        state.lastGroupResults?.delete(group);
        state.lastGroupActions?.delete(group);
        state.groupHitNos?.delete(group);
        state.groupPushedNos?.delete(group);
        if (propKeyPrefix) initGroupProperties(state, propKeyPrefix);
      }
      return {value: 0, syncActive: true};
    case 6: // get_hit_no (+0x1cc sticky field read at 0x566a94)
      return {
        value: stickySiglusGroupHitNo(state, group, readLiveButton(group, false)),
        syncActive: false,
      };
    case 7: // get_pushed_no (+0x1d0 sticky field read at 0x566aa4)
      return {
        value: stickySiglusGroupPushedNo(state, group, readLiveButton(group, true)),
        syncActive: false,
      };
    case 8: // order (+0x124, 0x566ae4)
    case 13: // layer (+0x128, 0x566b12)
    case 14: {
      // cancel_priority (+0x12c, 0x566b39)
      if (!propKeyPrefix) return {value: undefined, syncActive: false};
      const key = `${propKeyPrefix}.${command}`;
      if (args.length === 0) return {value: state.groupProps?.get(key) ?? 0, syncActive: false};
      if (args.length === 1) {
        (state.groupProps ??= new Map()).set(key, Number(args[0]) | 0);
        return {value: undefined, syncActive: false};
      }
      return {value: undefined, syncActive: false};
    }
    default:
      return {value: undefined, syncActive: false};
  }
}

/**
 * Native 1.1.141.3 0x566580 -> 0x566ce0: frees every group in either the EXCALL (>=100_000)
 * or main stage (<100_000) partition, including retained decisions, sticky hit/push fields, and props.
 */
export function resetSiglusButtonGroups(
  state: SiglusButtonGroupState,
  excall: boolean,
  readLiveButton: (group: number, pressed: boolean) => number,
): boolean {
  // Alloc/free includes entries with only properties and no active button.
  for (const page of excall ? ['65.1', '65.2'] : ['38']) clearGroupPageProperties(state, page);
  const groups = new Set<number>([
    ...state.activeGroups,
    ...state.cancelGroups,
    ...(state.groupCancelSe?.keys() ?? []),
    ...state.decisions.keys(),
    ...(state.lastGroupResults?.keys() ?? []),
    ...(state.lastGroupActions?.keys() ?? []),
    ...(state.groupHitNos?.keys() ?? []),
    ...(state.groupPushedNos?.keys() ?? []),
  ]);
  let changed = false;
  for (const group of groups) {
    if (group >= EXCALL_GROUP_OFFSET === excall) {
      executeSiglusButtonGroupCommand(state, group, 4, [], undefined, readLiveButton);
      changed = true;
    }
  }
  return changed;
}

/** Removes active main-stage button groups that no longer have any backing object on the stage. */
export function pruneDeadSiglusButtonGroups(
  state: SiglusButtonGroupState,
  stageObjects: ReadonlyMap<number, DrawObject> | undefined,
  visibleOnly = false,
): void {
  if (!state.activeGroups.size && !state.cancelGroups.size) return;
  const liveGroups = new Set<number>();
  const collectGroups = (map?: ReadonlyMap<number, DrawObject>) => {
    if (!map) return;
    for (const obj of map.values()) {
      if (obj.button && (!visibleOnly || obj.visible)) liveGroups.add(obj.button.group);
      if (obj.children) collectGroups(obj.children);
    }
  };
  collectGroups(stageObjects);
  for (const group of [...state.activeGroups]) {
    if (group < EXCALL_GROUP_OFFSET && !liveGroups.has(group)) {
      state.activeGroups.delete(group);
      state.cancelGroups.delete(group);
      state.decisions.delete(group);
    }
  }
}

/** Clears every EXCALL-partition (>=100_000) button group entry during releaseSystemObjects(). */
export function releaseExcallButtonGroups(state: SiglusButtonGroupState): void {
  for (const group of [...state.activeGroups]) {
    if (group >= EXCALL_GROUP_OFFSET) {
      state.activeGroups.delete(group);
      state.cancelGroups.delete(group);
      state.groupCancelSe?.delete(group);
      state.decisions.delete(group);
    }
  }
  for (const map of [
    state.groupCancelSe,
    state.decisions,
    state.lastGroupResults,
    state.lastGroupActions,
    (state.groupHitNos ??= new Map()),
    (state.groupPushedNos ??= new Map()),
  ]) {
    if (!map) continue;
    for (const group of [...map.keys()]) if (group >= EXCALL_GROUP_OFFSET) map.delete(group);
  }
  if (state.backButtonGroups) {
    for (const group of [...state.backButtonGroups.keys()]) {
      if (group >= EXCALL_GROUP_OFFSET) state.backButtonGroups.delete(group);
    }
  }
  if (state.groupProps) {
    for (const key of [...state.groupProps.keys()]) {
      if (key.startsWith('65.')) state.groupProps.delete(key);
    }
  }
}
