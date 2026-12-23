import {siglusClockNow, type SiglusClockState} from './clock.js';
import {
  copySiglusDrawObject,
  copySiglusDrawObjects,
  orderedObjects,
  pruneExpiredSiglusObjectEvents,
  reanchorSiglusObjectEvents,
  type DrawObject,
  type SiglusEventAnchorSets,
} from './object-events.js';
import {isInSiglusWipeRange, type RealCounter} from './world-state.js';
import {siglusPromoteStageEffectsOnWipe, type SiglusScreenEffectState} from './screen-effects.js';
import {
  pruneDeadSiglusButtonGroups,
  type SiglusButtonGroupState,
  type SiglusPendingGroup,
} from './button-groups.js';
import {parseLayerOrders} from './mwnd.js';
import {proceduralWipeMask, type CustomMaskWipe} from './wipe.js';
import {configIntPrefix, type WipeRange} from './syscom-state.js';
import type {WipeSpec} from './display.js';
import type {ActiveFrameAction} from './frame-actions.js';

/**
 * Wipe command execution and the stage transition (anemoi SiglusEngine.exe
 * 1.1.141.3). Native call chain verified with raw x86 (`objdump -d`):
 * dispatcher 0x56e0d0 builds the wipe request (500ms default time stored at
 * 0x56e122, wait byte 1 at 0x56e165, key_wait_mode -1 at 0x56e169, range
 * defaults start_layer INT32_MIN at 0x56e157 / end_layer INT32_MAX at
 * 0x56e15e, end_order INT32_MAX for wipe_all/mask_wipe_all at 0x56e194;
 * named-arg jump table 0x56e524 maps ids 0..11 to type/time/speed/options/
 * start_order/end_order/start_layer/end_layer/wait/key_wait_mode/
 * real_time_flag/start_time). 0x6b3640 stores the request (target selector
 * [esi+0x44] at 0x6b370c, start_time [esi+0x2c] at 0x6b36e2). 0x6b3730 runs
 * the stage transition 0x616060 (dispatch on target at 0x6b3740..0x6b3775;
 * EXCALL manager via [0xae1a54]+0x614 at 0x6b3757, main via [0xae1a40]+0xa4
 * at 0x6b3763) and then waits via 0x6b3800 when the wait arg is set
 * (0x6b3787..0x6b378c). 0x616060 loops, in order: stage objects
 * (0x616060..0x6161d9), cast list (0x6161de..0x61628e), a 0x1d4-stride list
 * (0x616294..0x6163fd), a 0x260-stride list whose back slot is reset through
 * the world leaf 0x617ad0 (0x61642a..0x6164ed, call at 0x6164cf), stage
 * effects (0x616520..0x61658e), and a final 0xe8-stride list
 * (0x616590..0x616664). This module mirrors the object loop, effect
 * promotion (screen-effects.ts), frame-action and button-group promotion,
 * and the message-window close; the cast list is reset wholesale by
 * `currentCast` below, matching prior player behavior.
 *
 * Player-facing helpers are plain functions taking the player (or a
 * plain-object receiver state) as their first argument, mirroring the
 * other extracted siglus subsystems: own-property helper overrides on the
 * state are honored (test mocks), otherwise the shared leaf functions run
 * directly, so `SiglusPlayer.prototype.*.call(plainObject)` keeps working
 * without prototype-only helper methods.
 */

type ButtonTarget = NonNullable<DrawObject['button']>;

export interface SiglusWipeDisplay {
  finishWipe(): boolean;
  show(
    objects: Iterable<DrawObject>,
    duration: number,
    button: (target: ButtonTarget) => void,
    fan?: WipeSpec,
    speedMode?: number,
    startTime?: number,
  ): Promise<void>;
  showSystemObjects(
    objects: Iterable<DrawObject>,
    button: (target: ButtonTarget) => void,
    front?: boolean,
    duration?: number,
    speedMode?: number,
    startTime?: number,
  ): Promise<void>;
  closeMessage(): void;
  syncObjectButtonGroups(groups: ReadonlySet<number>): void;
  messageWindow: number;
  presenterNow?(): number;
}

export interface SiglusWipePipelineState {
  skipping?: boolean;
  options?: ReadonlyMap<string, boolean>;
  game?: {config?: ReadonlyMap<string, string>};
  display: SiglusWipeDisplay;
  controller?: {signal?: {aborted?: boolean} | undefined};
  wipeKeyWaitMode?: number;
  pendingWipe?: Promise<void>;
  proceduralWipeMasks?: Map<string, NonNullable<CustomMaskWipe>>;
  excallAllocated?: boolean;
  objects: [Map<number, DrawObject>, Map<number, DrawObject>];
  systemObjects?: Map<number, DrawObject>;
  systemBackObjects?: Map<number, DrawObject>;
  systemObjectsDirty?: boolean;
  systemObjectMoves?: Set<DrawObject>;
  objectsDirty?: boolean;
  objectMoves?: Set<DrawObject>;
  activeGroups: Set<number>;
  cancelGroups: Set<number>;
  backButtonGroups: Map<number, SiglusPendingGroup>;
  groupCancelSe?: Map<number, number>;
  decisions: Map<number, number>;
  lastGroupResults?: Map<number, number>;
  lastGroupActions?: Map<number, number>;
  groupHitNos?: Map<number, number>;
  groupPushedNos?: Map<number, number>;
  frameActions: Map<string, ActiveFrameAction>;
  frameActionCounters: Map<string, RealCounter>;
  currentCast: string[];
  currentCastCostumes: (string | null)[];
  messageFaces?: Map<number, Map<number, DrawObject>>;
  messageObjects?: Map<number, Map<number, DrawObject>>;
  backMessageObjects?: Map<number, Map<number, DrawObject>>;
  messageObjectsDirty?: boolean;
  pendingText?: boolean;
  pageVoices?: unknown[];
  mwndWindowOverrides?: Map<number, {layer?: number; order?: number}>;
  // Optional SiglusPlayer helper overrides. copy/prune/reanchor/promote
  // helpers are honored only as OWN properties (test stubs); the prototype
  // wrappers on SiglusPlayer delegate to the same leaves used here, so
  // real players never take the own-property path. renderObjects,
  // releaseUnusedObjectMovies, choose and systemOption resolve through
  // the prototype chain when present and degrade to no-ops/fallbacks for
  // plain-object receivers.
  wipe?: (
    ms: number,
    fan?: WipeSpec,
    speedMode?: number,
    range?: WipeRange,
    startTime?: number,
  ) => Promise<void>;
  copyObject?: (object: DrawObject) => DrawObject;
  copyObjects?: (objects: Map<number, DrawObject>) => Map<number, DrawObject>;
  reanchorObjectEvents?: (object: DrawObject, now: number) => void;
  pruneExpiredObjectEvents?: (object: DrawObject, now: number) => void;
  pruneDeadButtonGroups?: (visibleOnly?: boolean) => void;
  promoteStageEffectsOnWipe?: (now?: number, backPrefix?: string, frontPrefix?: string) => void;
  renderObjects?: () => Promise<void>;
  releaseUnusedObjectMovies?: () => void;
  choose?: (target: ButtonTarget) => void;
  systemOption?: (option: string) => boolean;
}

function hasOwnFunction(state: object, key: string): boolean {
  return (
    Object.hasOwn(state, key) &&
    typeof (state as unknown as Record<string, unknown>)[key] === 'function'
  );
}

function copyWipeObject(state: SiglusWipePipelineState, object: DrawObject): DrawObject {
  return hasOwnFunction(state, 'copyObject')
    ? state.copyObject!(object)
    : copySiglusDrawObject(state as unknown as SiglusEventAnchorSets, object);
}

function copyWipeObjects(
  state: SiglusWipePipelineState,
  objects: Map<number, DrawObject>,
): Map<number, DrawObject> {
  return hasOwnFunction(state, 'copyObjects')
    ? state.copyObjects!(objects)
    : copySiglusDrawObjects(state as unknown as SiglusEventAnchorSets, objects);
}

function reanchorWipeObjectEvents(
  state: SiglusWipePipelineState,
  object: DrawObject,
  now: number,
): void {
  if (hasOwnFunction(state, 'reanchorObjectEvents')) state.reanchorObjectEvents!(object, now);
  else reanchorSiglusObjectEvents(state as unknown as SiglusEventAnchorSets, object, now);
}

function pruneWipeObjectEvents(
  state: SiglusWipePipelineState,
  object: DrawObject,
  now: number,
): void {
  if (hasOwnFunction(state, 'pruneExpiredObjectEvents'))
    state.pruneExpiredObjectEvents!(object, now);
  else pruneExpiredSiglusObjectEvents(state as unknown as SiglusEventAnchorSets, object, now);
}

function promoteWipeStageEffects(
  state: SiglusWipePipelineState,
  now: number,
  backPrefix?: string,
  frontPrefix?: string,
): void {
  if (hasOwnFunction(state, 'promoteStageEffectsOnWipe'))
    state.promoteStageEffectsOnWipe!(now, backPrefix, frontPrefix);
  else
    siglusPromoteStageEffectsOnWipe(
      state as unknown as SiglusScreenEffectState,
      now,
      backPrefix,
      frontPrefix,
    );
}

function pruneWipeDeadButtonGroups(state: SiglusWipePipelineState, visibleOnly = false): void {
  if (hasOwnFunction(state, 'pruneDeadButtonGroups')) state.pruneDeadButtonGroups!(visibleOnly);
  else
    pruneDeadSiglusButtonGroups(
      state as unknown as SiglusButtonGroupState,
      state.objects[0],
      visibleOnly,
    );
}

function wipeButtonCallback(state: SiglusWipePipelineState): (target: ButtonTarget) => void {
  return (button) => {
    state.choose?.(button);
  };
}

/**
 * Native 1.1.141.3 config byte reads (SKIP_WIPE at [cfg + 0x196], jumped to
 * at 0x6b387e..0x6b3883; NO_WIPE gate [cfg + 0x195] at 0x6b3796). The player
 * prototype method resolves through `systemOption` when present; plain
 * receivers fall back to the same options-map / Gameexe `CONFIG.*.ONOFF`
 * lookup as SiglusPlayer.systemOption (player.ts).
 */
export function siglusWipeSystemOption(state: SiglusWipePipelineState, option: string): boolean {
  if (typeof state.systemOption === 'function') return state.systemOption(option);
  const override = state.options?.get(option);
  if (override !== undefined) return override;
  // 1.1.141.3 loader stores setne(%d) for CONFIG.*.ONOFF bytes (e.g.
  // NO_WIPE_ANIME at 0x69b48a), so any nonzero %d value enables the option.
  const configKey = 'CONFIG.' + option.replace(/_ONOFF$/, '.ONOFF');
  return (
    configIntPrefix(
      state.game?.config?.get(configKey) ?? state.game?.config?.get('CONFIG.' + option),
      0,
    ) !== 0
  );
}

/**
 * Effective wipe animation duration. Native stores the authored time
 * unmodified ([esi + 0x30] at 0x6b36e8) and finishes the transition early
 * through the wait/skip path; at the display layer a zero duration is the
 * instant transition, used while skipping or when NO_WIPE_ANIME is off.
 */
export function siglusWipeDuration(state: SiglusWipePipelineState, ms: number): number {
  return state.skipping || siglusWipeSystemOption(state, 'NO_WIPE_ANIME_ONOFF') ? 0 : ms;
}

/** Cached procedural mask lookup (256x144 raster, oldest entry evicted past 32). */
export function siglusProceduralWipe(
  state: SiglusWipePipelineState,
  type: number,
  options: readonly number[],
): ReturnType<typeof proceduralWipeMask> {
  const masks = (state.proceduralWipeMasks ??= new Map());
  const key = `${type}:${options.map((value) => value | 0).join(',')}`;
  const cached = masks.get(key);
  if (cached) return cached;
  const mask = proceduralWipeMask(type, 256, 144, options);
  if (mask) {
    masks.set(key, mask);
    if (masks.size > 32) masks.delete(masks.keys().next().value!);
  }
  return mask;
}

/**
 * Native wait_wipe skip byte at 0x6b3800: the key_wait_mode argument
 * ([ebp + 0x8]) is tested at 0x6b386b (0 -> result byte 0 at 0x6b386f),
 * compared against 1 at 0x6b3874 (1 -> result byte 1), and any other value
 * falls through to the config byte [cfg + 0x196] at 0x6b3883
 * (SKIP_WIPE_ANIME_ONOFF).
 */
export function siglusCanSkipWipe(state: SiglusWipePipelineState): boolean {
  if (state.wipeKeyWaitMode === 0) return false;
  if (state.wipeKeyWaitMode === 1) return true;
  return siglusWipeSystemOption(state, 'SKIP_WIPE_ANIME_ONOFF');
}

/** Back-stage path roots: main back page 37 and EXCALL back page 65.2. */
export function siglusIsBackStagePath(path: readonly number[]): boolean {
  return path[0] === 37 || (path[0] === 65 && path[1] === 2);
}

/**
 * Native object promotion loop (0x616060 lines at 0x6160a0..0x6161d9,
 * verified against raw x86):
 * - front `order` [edi + 0x39c] / `layer` [edi + 0x3a0] range test is the
 *   signed lexicographic sequence at 0x6160dd..0x616108 (includes both
 *   bounds). Property jump table 0x55ca08 maps prop 55 -> order handler
 *   0x5595ca (+0x39c), prop 2 -> layer handler 0x5595fe (+0x3a0).
 * - The front slot is staged (copied toward the new page) when in range
 *   (0x6160f5 -> 0x616130) or when the back slot is active: back type
 *   [esi + 0x1ac] != 0 at 0x61610a, or back children count > 0 at
 *   0x616113..0x61612a; otherwise the whole slot is skipped (0x6161c1).
 * - The back slot then replaces the front slot at 0x616170 (copy leaf
 *   0x5f9b80 with ecx=front, src=back at 0x616173..0x616175) iff the front
 *   `wipe_copy` [edi + 0x1b0] == 0 (cmp at 0x61613c, prop 56 handler
 *   0x55947d via jump table 0x55ca08[56]), or the back is active as above
 *   (0x616145 / 0x616165), or back `wipe_erase` [esi + 0x1b4] == 1
 *   (cmp at 0x616167, prop 92 handler 0x5594b6). Installed back slots are
 *   re-initialized (flags cleared at 0x616199/0x6161a3, init leaf 0x5f5100
 *   at 0x6161ad); skipped back slots are left untouched (0x6161bb).
 * TS type 0 is the untyped slot (native init leaf 0x5f5100 stores 0 at
 * [esi + 0x1ac] at 0x5f5120), so `type !== undefined && type !== 0` mirrors
 * the native `!= 0` test.
 */
export function siglusPromoteWipeObjects(
  state: SiglusWipePipelineState,
  range: WipeRange | undefined,
): {nextFront: Map<number, DrawObject>; copiedIds: Set<number>} {
  const front = state.objects[0]!;
  const back = state.objects[1]!;
  const nextFront = new Map<number, DrawObject>();
  const copiedIds = new Set<number>();
  const backActive = (entry: DrawObject | undefined): boolean =>
    entry !== undefined &&
    ((entry.type !== undefined && entry.type !== 0) || (entry.children?.size ?? 0) > 0);
  const eraseEmpty = (entry: DrawObject): boolean =>
    entry.wipeErase === true && !backActive(entry) && !entry.name;
  for (const [id, object] of front) {
    const inRange = isInSiglusWipeRange(object.order ?? 0, object.layer ?? 0, range);
    const backEntry = back.get(id);
    const backTyped =
      backEntry !== undefined && backEntry.type !== undefined && backEntry.type !== 0;
    const backChildren = (backEntry?.children?.size ?? 0) > 0;
    const backErase = backEntry?.wipeErase === true;
    const staged = inRange || backTyped || backChildren;
    const install = staged && (!object.wipeCopy || backTyped || backChildren || backErase);
    if (install) {
      if (backEntry && !eraseEmpty(backEntry)) {
        const copied = copyWipeObject(state, backEntry);
        if (backErase) copied.wipeErase = false;
        nextFront.set(id, copied);
      }
      back.delete(id);
    } else {
      nextFront.set(id, copyWipeObject(state, object));
      copiedIds.add(id);
      // Native leaves the back slot untouched when the install is skipped
      // (0x6161bb) or never staged (0x6161c1).
    }
  }
  for (const [id, backEntry] of [...back]) {
    if (front.has(id)) continue;
    if (eraseEmpty(backEntry)) {
      back.delete(id);
      continue;
    }
    const copied = copyWipeObject(state, backEntry);
    if (backEntry.wipeErase === true) copied.wipeErase = false;
    nextFront.set(id, copied);
    back.delete(id);
  }
  return {nextFront, copiedIds};
}

/**
 * Back-page button groups become active on the main-stage wipe (native
 * back-page group list consumed by 0x616060's caller-side stage commit):
 * cancel flags follow the back entry, prior decisions/results are dropped,
 * dead groups are pruned, and the display is re-synced when any group was
 * actually promoted.
 */
export function siglusPromoteWipeButtonGroups(state: SiglusWipePipelineState): void {
  const pendingGroups = state.backButtonGroups.size;
  for (const [group, cancel] of state.backButtonGroups) {
    state.activeGroups.add(group);
    if (cancel) state.cancelGroups.add(group);
    else state.cancelGroups.delete(group);
    if (typeof cancel === 'object') (state.groupCancelSe ??= new Map()).set(group, cancel.cancelSe);
    else state.groupCancelSe?.delete(group);
    state.decisions.delete(group);
    state.lastGroupResults?.delete(group);
    state.lastGroupActions?.delete(group);
    state.groupHitNos?.delete(group);
    state.groupPushedNos?.delete(group);
  }
  state.backButtonGroups.clear();
  pruneWipeDeadButtonGroups(state);
  if (pendingGroups) state.display.syncObjectButtonGroups(state.activeGroups);
}

/**
 * Object frame_action promotion on wipe. Main stage: overwritten front
 * actions (38.2.-1.<id>) are dropped unless the front object survived via
 * `copiedIds`, and back actions (37.2.-1.<id>) are re-keyed to 38.* with
 * their counters. EXCALL stage: same shape for 65.2.2.-1.<id> -> 65.1.2.-1.
 */
export function siglusPromoteWipeFrameActions(
  state: SiglusWipePipelineState,
  preservedIds: ReadonlySet<number>,
  excall: boolean,
): void {
  if (!state.frameActions.size) return;
  const promoted: [string, ActiveFrameAction, RealCounter | undefined][] = [];
  for (const [key, action] of [...state.frameActions]) {
    if (excall) {
      if (
        action.path[0] === 65 &&
        action.path[1] === 1 &&
        action.path[2] === 2 &&
        action.path[3] === -1
      ) {
        const objId = action.path[4];
        if (objId !== undefined && !preservedIds.has(objId)) {
          state.frameActions.delete(key);
          state.frameActionCounters.delete(key);
        }
      } else if (
        action.path[0] === 65 &&
        action.path[1] === 2 &&
        action.path[2] === 2 &&
        action.path[3] === -1
      ) {
        state.frameActions.delete(key);
        const counter = state.frameActionCounters.get(key);
        state.frameActionCounters.delete(key);
        const frontPath = [65, 1, ...action.path.slice(2)];
        promoted.push([frontPath.join('.'), {...action, path: frontPath}, counter]);
      }
    } else {
      if (action.modalFront) continue;
      if (action.path[0] === 38 && action.path[1] === 2 && action.path[2] === -1) {
        const objId = action.path[3];
        if (objId !== undefined && !preservedIds.has(objId)) {
          state.frameActions.delete(key);
          state.frameActionCounters.delete(key);
        }
      } else if (action.path[0] === 37 && action.path[1] === 2 && action.path[2] === -1) {
        state.frameActions.delete(key);
        const counter = state.frameActionCounters.get(key);
        state.frameActionCounters.delete(key);
        const frontPath = [38, ...action.path.slice(1)];
        promoted.push([frontPath.join('.'), {...action, path: frontPath}, counter]);
      }
    }
  }
  for (const [k, a, c] of promoted) {
    state.frameActions.set(k, a);
    if (c) state.frameActionCounters.set(k, c);
  }
}

/**
 * Runs one wipe command (native 0x6b3730): records key_wait_mode, starts
 * the transition (an own-property `wipe` override on the state — used by
 * test mocks — is honored exactly where the player called `this.wipe`),
 * tracks it as pendingWipe, and either awaits it (wait flag) or lets it
 * run in the background, always clearing the pending slot and restoring
 * key_wait_mode -1 when this run is still the latest.
 */
export async function runSiglusWipeCommand(
  state: SiglusWipePipelineState,
  duration: number,
  spec: WipeSpec | undefined,
  waitFlag: boolean,
  speedMode = 0,
  range?: WipeRange,
  keyWaitMode = -1,
  startTime = 0,
): Promise<void> {
  state.wipeKeyWaitMode = keyWaitMode;
  // disc-125: anemoi 1.1.141.3 0x630f54..0x630f78 copies the signed
  // start_time [ecx + 0x2c] to the elapsed clock [ecx + 0x28] while
  // retaining the authored total duration [ecx + 0x30].
  let run: Promise<void>;
  if (hasOwnFunction(state, 'wipe')) {
    run = state.wipe!(duration, spec, speedMode, range, startTime);
  } else {
    run = siglusWipe(state, duration, spec, speedMode, range, startTime);
  }
  state.pendingWipe = run;
  if (waitFlag) {
    await run;
    if (state.pendingWipe === run) {
      state.pendingWipe = undefined;
      state.wipeKeyWaitMode = -1;
    }
    return;
  }
  void run
    .catch((error) => {
      if (!state.controller?.signal?.aborted) console.error(error);
    })
    .finally(() => {
      if (state.pendingWipe === run) {
        state.pendingWipe = undefined;
        state.wipeKeyWaitMode = -1;
      }
    });
}

/**
 * Stage transition for one wipe (native 0x616060, entered from 0x6b3730
 * for both the main manager at 0x6b3763 and the EXCALL manager at
 * 0x6b3757). Commits the front/back swap and all promotions synchronously
 * before the first await so wait=0 wipes and later commands never observe
 * a half-swapped stage, then hands the new front page to the display.
 */
export async function siglusWipe(
  state: SiglusWipePipelineState,
  ms: number,
  fan?: WipeSpec,
  speedMode = 0,
  range?: WipeRange,
  startTime = 0,
): Promise<void> {
  const excallWipe = Boolean(state.excallAllocated && state.systemBackObjects);
  const wipeNow = siglusClockNow(state as unknown as SiglusClockState, excallWipe);
  if (state.excallAllocated && state.systemBackObjects) {
    // Native 0x6b3757 -> 0x616060 on the EXCALL manager: the system stage
    // swaps its own back->front pages (same range/copy gates as the main
    // object loop) without touching the main stage, cast, or message
    // window. Front system objects survive when wipe_copy is set or when
    // their (order, layer) is outside the wipe range (0x6160dd..0x616108).
    const back = state.systemBackObjects;
    const copiedIds = new Set<number>();
    if (state.systemObjects) {
      for (const [id, object] of state.systemObjects) {
        const inRange = isInSiglusWipeRange(object.order ?? 0, object.layer ?? 0, range);
        if ((object.wipeCopy || !inRange) && !back.has(id)) {
          back.set(id, copyWipeObject(state, object));
          copiedIds.add(id);
        }
      }
    }
    state.systemObjects = copyWipeObjects(state, back);
    for (const obj of state.systemObjects.values()) {
      reanchorWipeObjectEvents(state, obj, wipeNow);
      pruneWipeObjectEvents(state, obj, wipeNow);
    }
    back.clear();
    promoteWipeStageEffects(state, wipeNow, '65.2.', '65.1.');
    state.systemObjectsDirty = false;
    state.systemObjectMoves = undefined;
    if (state.activeGroups.size || state.cancelGroups.size) {
      const liveGroups = new Set<number>();
      const collectGroups = (map?: ReadonlyMap<number, DrawObject>) => {
        if (!map) return;
        for (const obj of map.values()) {
          if (obj.button) liveGroups.add(obj.button.group);
          if (obj.children) collectGroups(obj.children);
        }
      };
      collectGroups(state.systemObjects);
      for (const group of [...state.activeGroups]) {
        if (group >= 100_000 && !liveGroups.has(group)) {
          state.activeGroups.delete(group);
          state.cancelGroups.delete(group);
          state.decisions.delete(group);
        }
      }
    }
    siglusPromoteWipeFrameActions(state, copiedIds, true);
    await state.display.showSystemObjects(
      orderedObjects(state.systemObjects),
      wipeButtonCallback(state),
      false,
      siglusWipeDuration(state, ms),
      speedMode,
      startTime,
    );
    state.releaseUnusedObjectMovies?.();
    return;
  }
  state.display.finishWipe();
  const {nextFront, copiedIds} = siglusPromoteWipeObjects(state, range);
  for (const obj of nextFront.values()) {
    reanchorWipeObjectEvents(state, obj, wipeNow);
    pruneWipeObjectEvents(state, obj, wipeNow);
  }
  state.objects[0] = nextFront;
  promoteWipeStageEffects(state, wipeNow);
  state.objectsDirty = false;
  state.objectMoves = undefined;
  siglusPromoteWipeButtonGroups(state);
  siglusPromoteWipeFrameActions(state, copiedIds, false);
  // Native 1.1.141.3 0x616060 (final 0xe8-stride loop at 0x616590): the
  // message window is swapped/closed only when its (order, layer) falls
  // inside (startOrder, startLayer)..(endOrder, endLayer).
  const mwndWindow = state.display.messageWindow;
  const mwndOverride = state.mwndWindowOverrides?.get(mwndWindow);
  const defaultOrder = state.game?.config ? parseLayerOrders(state.game.config).mwndOrder : 200;
  const mwndOrder = mwndOverride?.order ?? defaultOrder;
  const mwndLayer = mwndOverride?.layer ?? 0;
  const mwndInRange = isInSiglusWipeRange(mwndOrder, mwndLayer, range);
  // Promote staged MWND sprites with their owning window. A partial
  // wipe outside its order/layer leaves both pages untouched.
  for (const [index, objects] of state.backMessageObjects ?? []) {
    const override = state.mwndWindowOverrides?.get(index);
    const order = override?.order ?? defaultOrder;
    if (!isInSiglusWipeRange(order, override?.layer ?? 0, range)) continue;
    const promoted = copyWipeObjects(state, objects);
    for (const object of promoted.values()) {
      reanchorWipeObjectEvents(state, object, wipeNow);
      pruneWipeObjectEvents(state, object, wipeNow);
    }
    state.messageObjects?.set(index, promoted);
    state.backMessageObjects?.delete(index);
    if (index === mwndWindow) state.messageObjectsDirty = true;
  }
  if (mwndInRange) {
    state.display.closeMessage();
    state.messageFaces?.delete(mwndWindow);
    state.pendingText = false;
    state.pageVoices = [];
  }
  state.currentCast = [];
  state.currentCastCostumes = [];
  if (state.systemBackObjects && state.systemBackObjects.size) {
    if (state.systemObjects)
      for (const [id, object] of state.systemObjects)
        if (object.wipeCopy && !state.systemBackObjects.has(id))
          state.systemBackObjects.set(id, copyWipeObject(state, object));
    state.systemObjects = copyWipeObjects(state, state.systemBackObjects);
    state.systemBackObjects.clear();
    state.systemObjectMoves = undefined;
    state.systemObjectsDirty = true;
    await state.renderObjects?.();
  }
  await state.display.show(
    orderedObjects(nextFront, true),
    siglusWipeDuration(state, ms),
    wipeButtonCallback(state),
    fan,
    speedMode,
    startTime,
  );
  state.releaseUnusedObjectMovies?.();
}
