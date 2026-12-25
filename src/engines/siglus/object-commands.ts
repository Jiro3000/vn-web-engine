import type {SiglusOmvPlayback} from '../../video/siglus-omv-playback.js';
import {siglusClockNow, type SiglusClockState} from './clock.js';
import type {SiglusFontSettings} from './configuration.js';
import {
  clearSiglusObjectFrameActions,
  type ActiveFrameAction,
  type SiglusFrameActionState,
} from './frame-actions.js';
import type {RealCounter} from './world-state.js';
import {recordSiglusCgSeen, type SiglusNamaeCgTableState} from './namae-cgtable.js';
import {emptyDrawObject, type DrawObject, type Graphic} from './object-events.js';
import {
  siglusMarkObjectsDirty,
  siglusObjectAddress,
  type SiglusObjectAddress,
  type SiglusObjectPropertiesState,
} from './object-properties.js';
import {INTLIST_BIT_WIDTH, siglusResizeCount, type ScriptFontOverride} from './syscom-state.js';
import type {Argument, SiglusCommand, Value} from './vm.js';
import {siglusIsBackStagePath} from './wipe-pipeline.js';
import {
  siglusButtonActionCount,
  siglusClearEmoteSlots,
  siglusClearObjectButtonCall,
  siglusCreateEmoteObject,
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
  siglusReleaseUnusedObjectMovies,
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
  siglusWaitObjectMovie,
  siglusWaitObjectMovieCommand,
  type SiglusObjectMediaCommandsState,
} from './object-media-commands.js';
import {
  SIGLUS_OBJECT_CREATE_UNHANDLED,
  siglusObjectCenterCommand,
  siglusObjectCreateCommand,
  siglusObjectTransformCommand,
  type SiglusObjectCreateCommandsState,
} from './object-create-commands.js';
import {
  SIGLUS_OBJECT_EVENT_UNHANDLED,
  siglusObjectAllEveCommand,
  siglusObjectFrameActionCommand,
  siglusObjectIntEventCommand,
  type SiglusObjectEventCommandsState,
} from './object-event-commands.js';
export {siglusButtonActionCount, siglusReleaseUnusedObjectMovies, siglusWaitObjectMovie};
export {
  siglusFreeObjectResource,
  siglusInitObjectParam,
  siglusResolveFont,
  siglusStoryFont,
} from './object-create-commands.js';
export {siglusEndAllObjectEvents, siglusRunObjectIntEvent} from './object-event-commands.js';

/**
 * Stage-object command dispatcher (`stage.object[-1][id].<command>`) extracted
 * from SiglusPlayer (anemoi SiglusEngine.exe 1.1.141.3).
 *
 * Raw-x86 evidence (objdump -d --x86-asm-syntax=intel, anemoi):
 * - Dispatcher 0x5593a0 jumps through table 0x55ca08 (command index <= 0xc1
 *   checked at 0x559468..0x559476; `edi` carries the supplied arg count:
 *   0 = getter/no-arg form, 1 = one-arg form, >=2 = full form). The core
 *   handlers verified here include init 0x55abc3 -> 0x5f5010(1), free
 *   0x55abd1 -> 0x5f5100(1), init_param 0x55abdf -> 0x5f5730(1), create
 *   0x55abed, create_rect 0x55acd6, create_string 0x55ae7a -> 0x5f5100,
 *   create_number 0x55af3e, create_weather 0x55b03c -> 0x6055c0, copy
 *   0x55ba3b -> 0x5f9b80, set_pos 0x55972b, set_scale 0x559a25, set_rotate
 *   0x559b23, set_center 0x559829, set_center_rep 0x559927, set_clip
 *   0x559c8e (setne-normalized use flag at 0x559c9c), set_source_clip
 *   0x559def, and the intEvent channels (x 0x55a2bc, y 0x55a2e1, z 0x55a306,
 *   scale_x/y 0x55a478/0x55a49d, rotate 0x55a4e7.., tr 0x55a67e, mono
 *   0x55a6c8.., color 0x55a7cb.., patno 0x55a297, dst_clip 0x55a556..,
 *   source_clip 0x55a5ea.., x_rep/y_rep/z_rep/tr_rep list events through
 *   0x55dea0, all_eve 0x55a85f -> end 0x5fff20 / check 0x600170). The shared
 *   intEvent leaf 0x55db90 stores args unclamped (set at 0x55dc06..0x55dc48:
 *   target/duration/delay/easing dwords, signed delay) which is why the
 *   [0,255] clamp setters (0x558ad0 transparency, 0x558b00..0x558ce0 colors,
 *   0x558d10 blend) only apply to direct property writes, never to events.
 * - Init leaf 0x5f5730: transform block +0x370..+0x67c zeroed with -1 holes,
 *   scale 1000 at +0x538/+0x564/+0x590 (0x5f5bcd/0x5f5c45/0x5f5ca9),
 *   transparency 255 at +0x7a8/+0x7ac (0x5f61e5/0x5f61ef), mask -1 +0x9b8
 *   (0x5f670d), tonecurve -1 +0x9bc (0x5f671d), alpha_test/blend 1 at
 *   +0x9cc/+0x9d0 (0x5f6745/0x5f674f), then rep-list clears 0x600ff0 on
 *   +0x9dc/+0xa98/+0xb54/+0xc10, f[] 0x560c70 on +0xccc, frame-action clears
 *   0x5cfff0/0x5d06c0, button reset 0x602380, GAN clear 0x691ea0.
 * - Free leaves: 0x5f5010(1) (command 35) recurses children (0x5f5070),
 *   frees graphics (0x5f5460) and the child vector (0x601440 on +0x13a0),
 *   then 0x5f5100(0) + 0x5f5730(0); 0x5f5100(1) (command 36) only resets the
 *   string/number/resource block (type +0x1ac=0 at 0x5f5120, moji size 12 at
 *   0x5f5131, MWND colors at 0x5f5171.., shadowMode -1 at 0x5f5195, strings
 *   cleared through 0x5f5449) plus the 0x5f5460(0) frame-vector clear.
 *
 * Player-facing helpers are plain functions taking the player (or a
 * plain-object receiver state) as their first argument: SiglusPlayer passes
 * `this as unknown as SiglusObjectCommandsState` directly, and own-property
 * helper overrides on the state (test stubs used through
 * `SiglusPlayer.prototype.*.call(plainObject)`) are honored, otherwise the
 * shared leaves run directly without prototype-only helper methods.
 *
 * Create/init/free/copy and transform setters live in
 * object-create-commands.ts; intEvent/offsetEvent/all_eve/frame-action
 * timed events live in object-event-commands.ts. This file remains the
 * dispatcher/router and re-exports every previously exported symbol.
 */

export interface SiglusObjectCommandsDisplay {
  objectGraphic(name: string, pattern: number): Promise<Graphic | undefined>;
  graphicCutCount(name: string): Promise<number>;
  graphicPixelChannel(graphic: Graphic, x: number, y: number, channel: 0 | 1 | 2 | 3): number;
  rectangle(
    width: number,
    height: number,
    r: number,
    g: number,
    b: number,
    alpha: number,
    x?: number,
    y?: number,
  ): Graphic;
  numberGraphic(
    name: string,
    spec: NonNullable<DrawObject['number']>,
  ): Promise<Graphic | undefined>;
  numberedLooseGraphic(stem: string): Promise<{filename: string; graphic: Graphic} | undefined>;
  savedThumbnail(url: string): Promise<Graphic>;
  openMovie(name: string, loop: boolean): Promise<SiglusOmvPlayback>;
  buttonState(group: number, pressed: boolean): number;
  presenterNow?(): number;
}

export interface SiglusObjectCommandsState {
  game?: {
    config: ReadonlyMap<string, string>;
    saveKey?: string;
  };
  display: SiglusObjectCommandsDisplay;
  objects?: [Map<number, DrawObject>, Map<number, DrawObject>];
  systemObjects?: Map<number, DrawObject>;
  systemBackObjects?: Map<number, DrawObject>;
  systemFrontObjects?: Map<number, DrawObject>;
  objectMovies?: Set<SiglusOmvPlayback>;
  frameActions: Map<string, ActiveFrameAction>;
  frameActionCounters: Map<string, RealCounter>;
  endingFrameActions?: Set<string>;
  modalFrontObjects?: unknown;
  excallAllocated?: boolean;
  timeStopped?: boolean;
  tickingFrameActions?: boolean;
  mainFrameActionDepth?: number;
  systemCallDepth?: number;
  activeGroups?: ReadonlySet<number>;
  decisions?: ReadonlyMap<number, number>;
  mwndBtnTouchEnabled?: boolean;
  skipping?: boolean;
  systemCallActive?: boolean;
  systemFont?: ScriptFontOverride;
  scriptFont?: ScriptFontOverride;
  messageFont?: SiglusFontSettings;
  buttonActionCountCache?: number;
  anchoredOpacities?: WeakSet<NonNullable<DrawObject['opacity']>>;
  anchoredMovements?: WeakSet<NonNullable<DrawObject['movement']>>;
  saves?: Map<number, {thumbnail?: string}>;
  quickSaves?: Map<number, {thumbnail?: string}>;
  endSaves?: Map<number, {thumbnail?: string}>;
  innerSaves?: Map<number, {thumbnail?: string}>;
  saveStore?: {snapshot(): Promise<ReadonlyMap<string, Uint8Array>>};
  cgTable?: Map<string, number>;
  cgFlags?: Map<number, number>;
  cgTableDisabled?: boolean;
  autoEnabled?: boolean;
  readSkipEnabled?: boolean;
  disabledMessageButtons?: ReadonlySet<number>;
  vm?: SiglusFrameActionState['vm'];
  controller?: SiglusFrameActionState['controller'];
  unhandledCommands?: SiglusFrameActionState['unhandledCommands'];
  renderObjects: () => Promise<void>;
  delay: (time?: number, skippable?: boolean, skipImmediately?: boolean) => Promise<number>;
  // Optional SiglusPlayer helper overrides, honored only as OWN properties
  // (plain-object `.call()` receivers and test mocks); prototype wrappers
  // delegate to the same leaves used here, so real players never own them.
  objectAddress?: (path: readonly number[]) => SiglusObjectAddress | undefined;
  markObjectsDirty?: (path: readonly number[], moved?: DrawObject) => void;
  clearObjectFrameActions?: (objectPath: readonly number[]) => void;
  recordCgSeen?: (name: string) => void;
  object?: (path: readonly number[]) => DrawObject | undefined;
  stagePath?: (path: number[]) => number[];
  copyObject?: (object: DrawObject) => DrawObject;
  pruneExpiredObjectEvents?: (object: DrawObject, now: number) => void;
  saveSlot?: (number: number) => {thumbnail?: string} | undefined;
  localCaptureGraphic?: (name: string) => Promise<Graphic | undefined>;
  resolveFont?: (overrides?: ScriptFontOverride) => SiglusFontSettings;
  storyFont?: () => SiglusFontSettings;
  buttonActionCount?: () => number;
  waitObjectMovie?: (movie: SiglusOmvPlayback, skippable: boolean) => Promise<number>;
  releaseUnusedObjectMovies?: () => void;
  isBackStagePath?: (path: readonly number[]) => boolean;
  frameActionKey?: (path: readonly number[]) => string;
  endFrameAction?: (faPath: readonly number[]) => Promise<void>;
  isFrameActionEnding?: (faPath: readonly number[]) => number;
  startFrameAction?: (
    faPath: readonly number[],
    scene: string,
    endTime: number,
    command: string,
    extraArgs: readonly Argument[],
    realTime: boolean,
  ) => Promise<void>;
}

function hasOwnFunction(state: object, key: string): boolean {
  return (
    Object.hasOwn(state, key) &&
    typeof (state as unknown as Record<string, unknown>)[key] === 'function'
  );
}

function objectAddressOf(
  state: SiglusObjectCommandsState,
  path: readonly number[],
): SiglusObjectAddress | undefined {
  return hasOwnFunction(state, 'objectAddress')
    ? state.objectAddress!(path)
    : siglusObjectAddress(state as unknown as SiglusObjectPropertiesState, path);
}

function markObjectsDirtyOf(
  state: SiglusObjectCommandsState,
  path: readonly number[],
  moved?: DrawObject,
): void {
  if (hasOwnFunction(state, 'markObjectsDirty')) state.markObjectsDirty!(path, moved);
  else siglusMarkObjectsDirty(state as unknown as SiglusObjectPropertiesState, path, moved);
}

function clearObjectFrameActionsOf(
  state: SiglusObjectCommandsState,
  objectPath: readonly number[],
): void {
  if (hasOwnFunction(state, 'clearObjectFrameActions')) state.clearObjectFrameActions!(objectPath);
  else clearSiglusObjectFrameActions(state as unknown as SiglusFrameActionState, objectPath);
}

function recordCgSeenOf(state: SiglusObjectCommandsState, name: string): void {
  if (hasOwnFunction(state, 'recordCgSeen')) state.recordCgSeen!(name);
  else recordSiglusCgSeen(state as unknown as SiglusNamaeCgTableState, name);
}

function mediaStateOf(state: SiglusObjectCommandsState): SiglusObjectMediaCommandsState {
  return state as unknown as SiglusObjectMediaCommandsState;
}

function isBackStagePathOf(state: SiglusObjectCommandsState, path: readonly number[]): boolean {
  return hasOwnFunction(state, 'isBackStagePath')
    ? state.isBackStagePath!(path)
    : siglusIsBackStagePath(path);
}

function releaseUnusedMoviesOf(state: SiglusObjectCommandsState): void {
  if (!state.objectMovies?.size) return;
  if (hasOwnFunction(state, 'releaseUnusedObjectMovies')) state.releaseUnusedObjectMovies!();
  else siglusReleaseUnusedObjectMovies(state as unknown as SiglusObjectMediaCommandsState);
}

export async function siglusObjectCommand(
  state: SiglusObjectCommandsState,
  {path, args, named, scene}: SiglusCommand,
): Promise<Value | undefined> {
  const address = objectAddressOf(state, path);
  if (address?.missingParent) {
    // Native 1.1.80.8 0x641df0 / 0x641fb0: child access on an unallocated/freed parent
    // returns "" for get_file_name (62), 0 for queries, and no-ops safely.
    return path.at(-1) === 62 ? '' : 0;
  }
  if (!address) return path.at(-2) === 93 && path.at(-1) === 3 ? 0 : undefined;
  const {page, index, parent} = address;
  const [array, id, command] = path.slice(index);
  if (array === 3 && id === undefined) {
    // 1.1.102.1 0x5dd431 allocates the stage vector to OBJECT.CNT (default 256).
    if (index === 2) {
      const count = Number.parseInt(state.game?.config.get('OBJECT.CNT') ?? '', 10);
      return Number.isFinite(count) ? count : 256;
    }
    return parent?.childCount ?? Math.max(-1, ...page.keys()) + 1;
  }
  if (array === 4 && id === undefined) {
    // Native child-vector resize (0x55cda0 -> 0x55d040): the count is an
    // unsigned dword capped at 0xb9c93 (cmp at 0x55d0fd, ja length_error).
    const length = siglusResizeCount(Number(args[0] ?? 0), 0xb9c93, 'object children');
    if (parent) parent.childCount = length;
    // Native shrink destroys removed elements (dtor 0x556bb0 incl. the
    // +0xea4/+0x1170 frame-action storage); purge their frame actions.
    let removed = false;
    for (const key of page.keys())
      if (key >= length) {
        clearObjectFrameActionsOf(state, [...path.slice(0, index), -1, key]);
        page.delete(key);
        removed = true;
      }
    if (removed) releaseUnusedMoviesOf(state);
    markObjectsDirtyOf(state, path);
    return 0;
  }
  if (command === 174) {
    // Siglus 1.1.134.0 tests the type field with SETNZ at 0x557448.
    const existing = page.get(id!);
    if (!existing) return 0;
    if (existing.type !== undefined) return Number(existing.type !== 0);
    // Some browser save records omit the type field.
    const drawable =
      existing.text || existing.number || existing.movie || existing.frames.length || existing.name;
    return drawable ? 1 : 0;
  }
  if (command === 177 || command === 178 || command === 179) {
    // JT 177 create_emote (0x55b5d1), 178 set slot (0x55c66f -> 0x6005a0),
    // 179 clear slots (0x55c6cb); leaf semantics in object-media-commands.ts.
    // Native objects are pre-allocated, so slot ops materialize the TS
    // record like other creates. create_emote runs init(1) first
    // (0x55b652), so its frame actions clear and an empty name drops
    // the slot (empty check at 0x55b65b).
    let object = page.get(id!);
    if (!object) {
      object = emptyDrawObject();
      page.set(id!, object);
    }
    if (command === 177) {
      clearObjectFrameActionsOf(state, path.slice(0, index + 2));
      if (!siglusCreateEmoteObject(object, args, named)) {
        page.delete(id!);
        releaseUnusedMoviesOf(state);
      }
      return 0;
    }
    if (command === 178) siglusSetEmoteSlot(object, args, named);
    else siglusClearEmoteSlots(object, args);
    return 0;
  }
  if (command === 123) {
    // 1.1.141.3: 0x55c529 -> 0x689020 returns 0 (normal), 1 (hit/hover), or 2 (push/pressed).
    return siglusObjectButtonHit(mediaStateOf(state), page.get(id!));
  }
  if (command === 188) {
    // 1.1.141.3: 0x55c45b reads the base button number set by 0x602460.
    return siglusGetObjectButtonNo(page.get(id!));
  }
  if (command === 189) {
    // 1.1.141.3: 0x55c46b -> 0x602570: count dword (+0x344) == 0 -> -1,
    // else the raw stored group_no (negative arg1 to set_button clears
    // the count in leaf 0x6024d0, so it reads -1; never modulo).
    return siglusGetObjectButtonGroupNo(page.get(id!));
  }
  if (command === 190) {
    // 1.1.141.3: 0x55c47e reads button action_no (+0x2bc, default -1 in 0x602380).
    return siglusGetObjectButtonActionNo(page.get(id!));
  }
  if (command === 191) {
    // 1.1.141.3: 0x55c48e reads button se_no (+0x2c0, default -1 in 0x602380).
    return siglusGetObjectButtonSeNo(page.get(id!));
  }
  if (command === 119) {
    // 1.1.141.3: 0x55c4b5 reads button push_keep (+0x348) as the raw stored int.
    return siglusGetObjectButtonPushKeep(page.get(id!));
  }
  if (command === 176) {
    // 1.1.141.3: 0x55c4dc reads button alpha_test (+0x368) as the raw stored int.
    return siglusGetObjectButtonAlphaTest(page.get(id!));
  }
  if (command === 135) {
    // 1.1.141.3: 0x55bb82 get_string (+0xd9c).
    return siglusGetObjectString(page.get(id!));
  }
  if (command === 136) {
    // 1.1.141.3: 0x55bd4d get_number (+0x1f0).
    return siglusGetObjectNumber(page.get(id!));
  }
  if (command === 47) {
    // 1.1.141.3: 0x55aa1f -> 0x5ff7e0 get_size_z (0 for 2D object types).
    return 0;
  }
  const isReadOnlyObjectCommand =
    command === 24 ||
    command === 25 ||
    command === 47 ||
    command === 52 ||
    command === 62 ||
    command === 100 ||
    command === 101 ||
    command === 102 ||
    command === 103 ||
    command === 111 ||
    command === 115 ||
    command === 118 ||
    command === 119 ||
    command === 124 ||
    command === 127 ||
    command === 133 ||
    command === 134 ||
    command === 135 ||
    command === 136 ||
    command === 138 ||
    command === 169 ||
    command === 176 ||
    command === 189 ||
    command === 190 ||
    command === 191 ||
    (command === 91 && (path[index + 3] === 1 || path[index + 3] === 2)) ||
    ((command === 51 ||
      command === 64 ||
      command === 72 ||
      (command !== undefined && command >= 67 && command <= 90) ||
      (command !== undefined && command >= 105 && command <= 108) ||
      (command !== undefined && command >= 154 && command <= 157)) &&
      (path[index + 3] === 4 || path[index + 3] === 5 || path[index + 3] === 10)) ||
    ((command === 112 || command === 113 || command === 140) &&
      path[index + 3] === -1 &&
      (path[index + 5] === 4 || path[index + 5] === 5 || path[index + 5] === 10));
  if (command !== 175 && command !== 48 && !isReadOnlyObjectCommand)
    markObjectsDirtyOf(state, path);
  const n = (index: number) => Number(args[index] ?? 0);
  const objectPath = path.slice(0, index + 2);
  const createResult = await siglusObjectCreateCommand(
    state as unknown as SiglusObjectCreateCommandsState,
    {page, id, parent, index, command, path, args, named, objectPath},
  );
  if (createResult !== SIGLUS_OBJECT_CREATE_UNHANDLED) return createResult;
  let object = page.get(id!);
  if (command === 62) return object?.name ?? '';
  if (
    !object &&
    (command === 26 ||
      command === 42 ||
      command === 48 ||
      command === 49 ||
      command === 50 ||
      command === 53 ||
      command === 54 ||
      command === 60 ||
      command === 63 ||
      command === 95 ||
      command === 96 ||
      command === 97 ||
      command === 98 ||
      command === 99 ||
      command === 104 ||
      command === 110 ||
      command === 111 ||
      command === 112 ||
      command === 113 ||
      command === 114 ||
      command === 130 ||
      command === 131 ||
      command === 133 ||
      command === 134 ||
      command === 140 ||
      command === 141 ||
      command === 158 ||
      command === 159 ||
      command === 160 ||
      command === 161 ||
      command === 162 ||
      command === 163 ||
      command === 166 ||
      command === 167 ||
      command === 172 ||
      command === 175 ||
      command === 0x1000000 ||
      command === 0x1000001)
  ) {
    object = emptyDrawObject();
    page.set(id!, object);
  }
  if (command === 24 || command === 25) {
    if (!object) return 0;
    // 1.1.141.3 JT[24] 0x55a987 / JT[25] 0x55a9d3 branch on the supplied arg
    // count (edi): overload 0 queries pattern 0, overload 1 queries arg0, and
    // overload >= 2 pushes int 0 (xor eax at 0x55a997 / 0x55a9e3) without
    // touching the width/height leaves 0x5ff3a0 / 0x5ff5c0.
    if (args.length >= 2) return 0;
    const pattern = n(0) | 0;
    if (pattern < 0) return 0;
    // Native width/height leaves 0x5ff3a0/0x5ff5c0 gate on the type field
    // (+0x1ac): graphic-vector types (2,5,8,9,10,11) read the frame, type
    // 6 reads movie dims, types 12/13/14 read stored dims, and every other
    // type (0,1,3,4,7) falls through to xor eax at 0x5ff596. Rect (1) and
    // billboard (7) objects carry a TS frame but must still read 0 here.
    // Typeless legacy records keep the pre-gate frame/movie behavior.
    if (object.type === 1 || object.type === 7) return 0;
    if (object.movie) return command === 24 ? object.movie.width : object.movie.height;
    const frame =
      object.frames[pattern] ??
      (object.type === 2 && object.name
        ? (object.frames[pattern] = await state.display.objectGraphic(object.name, pattern))
        : undefined);
    return (command === 24 ? frame?.width : frame?.height) ?? 0;
  }
  if (
    !object &&
    (command === 51 ||
      command === 52 ||
      command === 54 ||
      command === 63 ||
      command === 64 ||
      command === 65 ||
      command === 66 ||
      command === 67 ||
      command === 68 ||
      (command !== undefined && command >= 69 && command <= 90) ||
      command === 91 ||
      command === 95 ||
      command === 96 ||
      command === 97 ||
      command === 98 ||
      (command !== undefined && command >= 100 && command <= 103) ||
      (command !== undefined && command >= 105 && command <= 108) ||
      command === 110 ||
      command === 112 ||
      command === 113 ||
      command === 114 ||
      command === 115 ||
      command === 124 ||
      command === 125 ||
      command === 126 ||
      // Native slots are preallocated. An untouched child has the same
      // null movie as an empty object, including seek, wait and loop end.
      command === 127 ||
      command === 128 ||
      command === 137 ||
      command === 138 ||
      command === 142 ||
      command === 171 ||
      command === 140 ||
      (command !== undefined && command >= 154 && command <= 157) ||
      command === 160 ||
      command === 161 ||
      command === 162 ||
      command === 163 ||
      command === 172 ||
      command === 175)
  )
    return 0;
  if (command === 169) {
    // 1.1.141.3 0x55a94f returns the cut count for both PCT (type=2) and number (type=5) objects.
    return object?.type === 2 || object?.type === 5
      ? state.display.graphicCutCount(object.name)
      : 0;
  }
  if (command === 118) {
    // 1.1.141.3 reads the script-set button state at 0x55c519.
    return siglusGetObjectButtonState(object);
  }
  if (!object) throw new Error(`Missing Siglus object ${id}`);
  if (command === 26) {
    siglusSetObjectButtonCall(object, scene, args);
    return 0;
  }
  if (command === 124) {
    // 1.1.141.3 0x55c570 -> 0x602670 exact order: (1) signed action_no
    // bounds (js / count jle -> 0) before any state; (2) availability
    // switch (script sprites type 0 skip it); test al/je -> 4;
    // (3) script state +0x34c: 3 -> 3, 4 -> 4; (4) touch gate -> 0;
    // (5) group resolver null -> rect fallback; (6) decided -> 2;
    // (7) sticky hit -> 1; (8) sticky pushed -> 2; (9) rect fallback.
    return siglusObjectButtonResult(mediaStateOf(state), object);
  }
  if (command === 172) {
    siglusSetObjectMovieAutoFree(object, args);
    return 0;
  }
  if (command === 130 || command === 131) {
    // object.set_weather_param_type_a (130, 0x55bdc8) / type_b (131, 0x55bfda)
    siglusSetObjectWeatherParams(
      object,
      command,
      args,
      named,
      siglusClockNow(state as unknown as SiglusClockState, path[0] === 65),
    );
    return 0;
  }
  if (command === 0x1000000) {
    // object.load_gan (0x55c914)
    siglusLoadObjectGan(object, args);
    return 0;
  }
  if (command === 0x1000001) {
    // object.start_gan (0x55c994 -> 0x6923b0): (sequence, loop)
    siglusStartObjectGan(
      object,
      args,
      siglusClockNow(state as unknown as SiglusClockState, path[0] === 65),
    );
    return 0;
  }
  if (command === 133 || command === 134) {
    // object.set_number (133) / object.set_number_param (134) (0x55bd36/0x55bd5d)
    await siglusSetObjectNumber(mediaStateOf(state), object, command, args, path);
    return 0;
  }
  if (command === 127) return siglusObjectMovieActive(object);
  if (command === 138) {
    // Native jt[138] (0x55c2ae): null movie or duration <= 0 -> 0; else
    // signed remainder of the raw seek position by duration (idiv edx).
    return siglusObjectMovieTime(object);
  }
  if (object.movie) {
    if (command === 128 || command === 142) {
      return siglusWaitObjectMovieCommand(
        mediaStateOf(state),
        object,
        page,
        id!,
        path,
        command === 142,
      );
    }
  } else if (command === 128 || command === 142) {
    // Native JT[128] 0x55c2fb / JT[142] 0x55c30b call the wait leaf
    // 0x6036e0(0,0)/(1,1) unconditionally on the (preallocated) object;
    // a null movie pointer (+0x15f0, cf. check_movie `test eax,eax / je`
    // at 0x6036b6) is never playing, so the wait returns 0 immediately,
    // like the handled flag leaves 125/126/137/171 above.
    return 0;
  }
  if (command === 125 || command === 126 || command === 137 || command === 171) {
    // Native jt[125] 0x55c260 / jt[126] 0x55c26c set/clear the pause byte
    // +0x26b unconditionally; jt[137] 0x55c278 stores the seek dword at
    // +0x15f8 then je-success on a null movie (0x55c292); jt[171] 0x55c31b
    // je-success on a null movie (0x55c323). All four are handled no-ops
    // (return 0) when the object has no movie attached.
    if (command === 125) siglusPauseObjectMovie(object);
    if (command === 126) siglusResumeObjectMovie(object);
    if (command === 137) siglusSeekObjectMovie(object, args);
    if (command === 171) siglusEndObjectMovieLoop(object);
    return 0;
  }
  if (command === 111 && path[index + 3] === 1) {
    // object.f.sets(start, v0, v1, ...) (0x55d3d0): bound leaf 0x560da0
    // skips negative and >= size indices without expanding the vector.
    const flags = (object.flags ??= []);
    const start = n(0) | 0;
    for (let i = 1; i < args.length; i++) {
      const idx = start + i - 1;
      if (idx >= 0 && idx < flags.length) flags[idx] = n(i) | 0;
    }
    return 0;
  }
  if (command === 111 && path[index + 3] === 2) {
    // object.f.resize(n) (0x55d3d0 -> 0x560cd0 -> 0x562350): unsigned
    // count, >0x3fffffff throws length_error (Pillar2 #91).
    const flags = (object.flags ??= []);
    const size = siglusResizeCount(n(0), 0x3fffffff, 'object.f');
    while (flags.length < size) flags.push(0);
    flags.length = size;
    return 0;
  }
  if (command === 111 && path[index + 3] === 8) {
    // object.f.clear(start, end[, value]) (0x55d3d0)
    const flags = (object.flags ??= []);
    const start = Math.max(0, n(0) | 0);
    const end = args.length >= 2 ? Math.min(flags.length - 1, n(1) | 0) : flags.length - 1;
    const fill = args.length >= 3 ? n(2) | 0 : 0;
    for (let i = start; i <= end; i++) flags[i] = fill;
    return 0;
  }
  if (command === 111 && path[index + 3] === 9) {
    return (object.flags ?? []).length;
  }
  if (command === 111 && path[index + 3] === 10) {
    // object.f.init() (0x55d3d0): zero-fills all elements
    const flags = (object.flags ??= []);
    flags.fill(0);
    return 0;
  }
  if (
    command === 111 &&
    path[index + 3] !== undefined &&
    INTLIST_BIT_WIDTH[path[index + 3]!] &&
    path.length === index + 5
  ) {
    // object.f.bit/bit2/bit4/bit16(6)/bit8(7) commands (0x55abb6 -> 0x55d3d0): 1=sets, 2=resize, 8=clear, 9=get_size, 10=init
    const width = INTLIST_BIT_WIDTH[path[index + 3]!]!;
    const op = path[index + 4]!;
    const flags = (object.flags ??= []);
    const perWord = 32 / width;
    const mask = (1 << width) - 1;
    const viewLimit = (flags.length * perWord) | 0;
    const writeBit = (idx: number, val: number): void => {
      // Bulk ops loop through the setter leaves in 0x55d3d0 (0x55d769+
      // op8, 0x55d811+ op1), which form bitPos=idx*w in int32 and test
      // its sign (Pillar2 #390-#394 residual, found via #415/#430).
      const bitPos = Math.imul(idx | 0, width);
      if (bitPos < 0) return;
      const wordIdx = bitPos >> 5;
      if (wordIdx >= flags.length) return;
      const shift = bitPos & 31;
      const cur = flags[wordIdx] ?? 0;
      flags[wordIdx] = (cur & ~(mask << shift)) | ((val & mask) << shift);
    };
    if (op === 1) {
      const start = n(0) | 0;
      for (let i = 1; i < args.length; i++) writeBit((start + i - 1) | 0, n(i) | 0);
      return 0;
    }
    if (op === 2) {
      // Bit-view resize shares leaf 0x560cd0 (unsigned count, Pillar2 #91).
      const size = siglusResizeCount(n(0), 0x3fffffff, 'object.f bit-view');
      while (flags.length < size) flags.push(0);
      flags.length = size;
      return 0;
    }
    if (op === 8 && (args.length === 2 || args.length === 3)) {
      const first = n(0) | 0;
      const last = n(1) | 0;
      const fill = args.length >= 3 ? n(2) | 0 : 0;
      // Native 0x55d720 loops ebx=first..last (signed, int32 incl at
      // 0x55d774) calling the setter leaf per index; the leaf bounds-
      // checks after the int32 bitPos wrap, so no viewLimit clamp here.
      // The iteration cap only guards pathological ranges (native would
      // spin through the negative-bitPos desert the same way); every
      // word is fully covered within 64*len steps of valid indices.
      if (first > last) return 0;
      const count = last - first + 1;
      const steps = Math.min(count, Math.max(1 << 22, flags.length * 64 + 1024));
      for (let k = 0; k < steps; k++) writeBit((first + k) | 0, fill);
      return 0;
    }
    if (op === 9) return viewLimit;
    if (op === 10) {
      flags.fill(0);
      return 0;
    }
  }
  if (command === 141 && path[index + 3] === 2) {
    // object.tr_rep.resize(n) (0x55d9f0 -> 0x561640 -> 0x562970):
    // unsigned count, >0x5d1745d throws length_error (Pillar2 #88).
    const trs = (object.trOffsets ??= []);
    const size = siglusResizeCount(n(0), 0x5d1745d, 'object.tr_rep');
    while (trs.length < size) trs.push(255);
    trs.length = size;
    // Native 141 (0x55d9f0) and 140 (0x55dea0) share the same 44-byte
    // rep-slot vector at object+0xc10; record the resized count so
    // tr_rep_eve slot operations (140.-1.*.*) gate on the same size.
    (object.offsetEventCounts ??= {}).tr = size;
    // Native resize (0x561640) destroys truncated elements incl. their eve
    // structs, mirroring the tr_rep_eve resize (140) cleanup above.
    for (const key of object.intEvents?.keys() ?? [])
      if (key.startsWith('tr_rep:') && Number(key.slice(7)) >= size) object.intEvents?.delete(key);
    return 0;
  }
  if (command === 141 && path[index + 3] === 8) {
    // object.tr_rep.clear(start, end[, value]) (0x55d9f0)
    const trs = (object.trOffsets ??= []);
    const count = object.offsetEventCounts?.tr;
    const size = count !== undefined ? Math.min(trs.length, count) : trs.length;
    const start = Math.max(0, n(0) | 0);
    const end = args.length >= 2 ? Math.min(size - 1, n(1) | 0) : size - 1;
    const fill = args.length >= 3 ? n(2) | 0 : 0;
    for (let i = start; i <= end; i++) trs[i] = fill;
    return 0;
  }
  const allEveResult = await siglusObjectAllEveCommand(
    state as unknown as SiglusObjectEventCommandsState,
    {object, command, index, path, args, named},
  );
  if (allEveResult !== SIGLUS_OBJECT_EVENT_UNHANDLED) return allEveResult;
  if (command === 99) {
    // object.set_string (0x55bae7 -> assigns +0xd9c at 0x55bb69)
    siglusSetObjectString(object, args);
    return 0;
  }
  const centerResult = siglusObjectCenterCommand(object, command, args);
  if (centerResult !== SIGLUS_OBJECT_CREATE_UNHANDLED) return centerResult;
  const intEventResult = await siglusObjectIntEventCommand(
    state as unknown as SiglusObjectEventCommandsState,
    {object, command, index, path, args, named},
  );
  if (intEventResult !== SIGLUS_OBJECT_EVENT_UNHANDLED) return intEventResult;
  if (command !== undefined && command >= 100 && command <= 103) {
    // 1.1.141.3 0x55aa4b..0x55ab72: 2-arg overload always pushes pat=0 (NOT object.pattern).
    const pattern = args.length >= 3 ? n(2) : 0;
    const frame =
      object.frames[pattern] ??
      (object.name
        ? (object.frames[pattern] = await state.display.objectGraphic(object.name, pattern))
        : undefined);
    const channel = (command === 100 ? 3 : command - 101) as 0 | 1 | 2 | 3;
    return frame ? state.display.graphicPixelChannel(frame, n(0), n(1), channel) : 0;
  }
  if (command === 53) {
    // object.change_file (JT[53] 0x55baa5 -> frame clear 0x5f5460(0), name
    // assign +0xd84 at 0x55babb, reload dispatch 0x5fa3e0 at 0x55bac8):
    // the reload leaf dispatches on type -- graphic types (2, and the
    // typeless legacy records) reload the current pattern frame, type 5
    // rebuilds the number graphic, and the remaining types (rect, text,
    // weather, movie-adjacent, thumb/capture/emote) keep the cleared
    // frame vector. A missing arg slot defaults the name to "".
    const name = String(args[0] ?? '');
    object.name = name;
    object.frames = [];
    const pattern = Math.max(0, object.pattern);
    if (object.type === 5 && object.number) {
      recordCgSeenOf(state, name);
      const frame = await state.display.numberGraphic(name, object.number);
      if (frame) object.frames[0] = frame;
      object.pattern = 0;
    } else if (object.type === undefined || object.type === 2 || object.type === 7) {
      recordCgSeenOf(state, name);
      object.frames[pattern] = await state.display.objectGraphic(name, pattern);
    }
    return 0;
  }
  const frameActionResult = await siglusObjectFrameActionCommand(
    state as unknown as SiglusObjectEventCommandsState,
    {object, command, index, path, args, scene},
  );
  if (frameActionResult !== SIGLUS_OBJECT_EVENT_UNHANDLED) return frameActionResult;
  const transformResult = siglusObjectTransformCommand(
    state as unknown as SiglusObjectCreateCommandsState,
    {object, parent, command, path, args, named},
  );
  if (transformResult !== SIGLUS_OBJECT_CREATE_UNHANDLED) return transformResult;
  if (command === 104) {
    // Native 1.1.141.3 0x5593a0 case 0x68 (lines 1123-1163):
    // al=2 (4 args): (size, spaceX, spaceY, maxChars) -> colors default to MWND.{MOJI,SHADOW,FUCHI}_COLOR, shadowMode=-1.
    // al=0 (7 args): (size, spaceX, spaceY, maxChars, color, shadowColor, shadowMode) -> outlineColor=MWND.FUCHI_COLOR.
    // al=1 (8 args): (size, spaceX, spaceY, maxChars, color, shadowColor, shadowMode, outlineColor).
    siglusSetObjectStringParam(mediaStateOf(state), object, args);
  } else if (command === 60) {
    // object.clear_button_call (0x55c5d9 -> 0x602590)
    siglusClearObjectButtonCall(object);
  } else if (command === 61) {
    // Native 0x55c390 -> 0x602380 resets the button fields on a live sprite.
    siglusResetObjectButton(object);
  } else if (command === 42) {
    // Handler 0x55c39c forms: 1-arg / 2-arg overloads leave the later
    // slots at their zero initializers (arg1=0/arg2=0/arg3=0), NOT the
    // -1 init defaults of leaf 0x602380 — the short forms overwrite
    // action_no/se_no with 0.
    siglusSetObjectButton(object, args, named, path[0] === 65);
  }
  // 1.1.141.3: setters 98 (0x55c49e, +0x348) and 175 (0x55c4c5, +0x368) store
  // the raw int argument; getters 119/176 push it back unnormalized.
  else if (command === 175) {
    const previous = Boolean(object.alphaTest);
    siglusSetObjectButtonAlphaTest(object, args);
    // The alpha hit path is clipped into the button when it is mounted.
    if (object.button && previous !== Boolean(object.alphaTest)) markObjectsDirtyOf(state, path);
  } else if (command === 98) siglusSetObjectButtonPushKeep(object, args);
  else if (command === 95 || command === 96 || command === 97) {
    siglusSetObjectButtonState(object, command);
  } else if (path.at(-1) === 0 && args.length === 5) {
    const animation: NonNullable<DrawObject['opacity']> = [n(0), n(1), n(2), n(3), n(4)];
    const anchored = !isBackStagePathOf(state, path);
    const now = siglusClockNow(state as unknown as SiglusClockState, path[0] === 65);
    if (command === 72) {
      if (anchored) (state.anchoredOpacities ??= new WeakSet()).add(animation);
      object.opacity = animation;
      object.opacityStarted = now;
      object.opacityElapsed = undefined;
    } else {
      if (anchored) (state.anchoredMovements ??= new WeakSet()).add(animation);
      object.movement = animation;
      object.movementStarted = now;
      object.movementElapsed = undefined;
    }
  } else return undefined;
  return 0;
}
