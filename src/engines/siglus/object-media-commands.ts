import type {SiglusOmvPlayback} from '../../video/siglus-omv-playback.js';
import {siglusRawNow} from './clock.js';
import {parseMwndColors} from './mwnd.js';
import {layoutObjectText} from './object-text.js';
import type {DrawObject, Graphic} from './object-events.js';
import {siglusMarkObjectsDirty, type SiglusObjectPropertiesState} from './object-properties.js';
import type {Argument} from './vm.js';

export {layoutObjectText};

/**
 * Stage-object media/interactive command leaves (`stage.object[-1][id].*`)
 * extracted from SiglusPlayer/object-commands (anemoi SiglusEngine.exe
 * 1.1.141.3). The dispatcher in object-commands.ts keeps the branch order,
 * dirty marking and object materialization; these leaves own the individual
 * button/GAN/emote/text/number/movie/weather semantics.
 *
 * Raw-x86 evidence (objdump -d --x86-asm-syntax=intel, anemoi):
 * - Dispatcher 0x5593a0: `cmp [ecx],0x1000000 / jg 0x55c934 / je 0x55c914`
 *   (0x559456..0x559462), `cmp [ecx],0xc1 / ja 0x55c940` then
 *   `jmp [4*edx+0x55ca08]` at 0x559468..0x559476. Jump-table entries used
 *   here: 26 set_button_call 0x55c583 -> 0x602490, 42 set_button 0x55c39c ->
 *   0x602460 (group leaf 0x6024d0), 60 clear_button_call 0x55c5d9,
 *   61 button reset 0x55c390 -> 0x602380, 95/96/97 button state
 *   0x55c4ec/0x55c4fb/0x55c50a (+0x34c = 0/3/4), 98 push_keep 0x55c49e,
 *   99 set_string 0x55bae7 (type-3 gate 0x55bb03), 104 set_string_param
 *   0x55bbad (dword stores 0x55bcd8..0x55bd26), 118 get state 0x55c519,
 *   119 get push_keep 0x55c4b5, 123 get hit 0x55c529 -> 0x689020,
 *   124 get result 0x55c570 -> 0x602670, 125/126 movie pause flag
 *   0x55c260/0x55c26c (+0x26b), 127 check_movie 0x55c2e7 -> 0x6036b0,
 *   128/142 movie wait 0x55c2fb/0x55c30b -> 0x6036e0(0,0)/(1,1),
 *   130/131 weather params 0x55bdc8/0x55bfda (type-4 gates 0x55bf0b/
 *   0x55c16b, named-id bounds `cmp 0xe,ja` 0x55be42 / `cmp 0x13,ja`
 *   0x55c067, respawn call 0x6055c0 at 0x55bfd0), 133/134 number
 *   0x55bd36/0x55bd5d, 135 get_string 0x55bb82, 136 get_number 0x55bd4d,
 *   137 seek 0x55c278 (dword store +0x15f8 at 0x55c284, `setge` ended flag
 *   at 0x55c2a0), 138 time 0x55c2ae (`idiv` remainder), 171 loop-off
 *   0x55c31b (byte +0x110 cleared at 0x55c32b), 172 auto_free 0x55c337
 *   (`setne` +0x269 at 0x55c344), 175/176 alpha_test 0x55c4c5/0x55c4dc,
 *   177 create_emote 0x55b5d1 (init(1) 0x5f5010 at 0x55b652 before the
 *   empty-name check 0x55b65b; x/y/visible tail 0x55b70d..0x55b73c ->
 *   0x55acc0), 178 set_emote_slot 0x55c66f -> 0x6005a0 (unsigned
 *   `cmp edi,7 / ja` at 0x6005d6), 179 clear_emote_slots 0x55c6cb
 *   (single-slot `cmp eax,7 / ja` at 0x55c7ce), 186/187 emote_rep_x/y
 *   0x55c83e/0x55c872 (+0x294/-1 default at 0x5f53de, +0x298/0),
 *   188/189/190/191 button no/group/action/se 0x55c45b/0x55c46b/
 *   0x55c47e/0x55c48e (group getter 0x602570: count +0x344 == 0 -> -1),
 *   load_gan 0x55c914 (clear 0x691ea0, load 0x6922a0) and start_gan
 *   0x55c994 -> 0x6923b0 (sequence dword +0x28 at 0x6923b6, playing word
 *   +0x30=1 at 0x6923c9). There are no separate GAN stop/wait or
 *   object-movie volume jump-table entries in this binary: stopping a
 *   GAN is load_gan('') clearing through 0x691ea0 at 0x55c914 (the
 *   0x6922a0 empty-length early-out at 0x6922d3), and movie volume only
 *   exists on the fullscreen-movie path in player.ts.
 *
 * Player-facing helpers are plain functions taking the player (or a
 * plain-object receiver state) as their first argument: SiglusPlayer
 * passes `this as unknown as SiglusObjectCommandsState` through
 * siglusObjectCommand, and own-property helper overrides on the state
 * (test stubs used through `SiglusPlayer.prototype.*.call(plainObject)`)
 * are honored, otherwise the shared leaves run directly without
 * prototype-only helper methods.
 */

export interface SiglusObjectMediaCommandsDisplay {
  buttonState(group: number, pressed: boolean): number;
  numberGraphic(
    name: string,
    spec: NonNullable<DrawObject['number']>,
  ): Promise<Graphic | undefined>;
}

export interface SiglusObjectMediaCommandsState {
  game?: {
    config: ReadonlyMap<string, string>;
    saveKey?: string;
  };
  display: SiglusObjectMediaCommandsDisplay;
  objects?: [Map<number, DrawObject>, Map<number, DrawObject>];
  systemObjects?: Map<number, DrawObject>;
  systemBackObjects?: Map<number, DrawObject>;
  systemFrontObjects?: Map<number, DrawObject>;
  objectMovies?: Set<SiglusOmvPlayback>;
  messageObjects?: ReadonlyMap<number, Map<number, DrawObject>>;
  backMessageObjects?: ReadonlyMap<number, Map<number, DrawObject>>;
  messageFaces?: ReadonlyMap<number, Map<number, DrawObject>>;
  btnSelItemsByPage?: ReadonlyMap<number, readonly {objects?: Map<number, DrawObject>}[]>;
  activeGroups?: ReadonlySet<number>;
  decisions?: ReadonlyMap<number, number>;
  mwndBtnTouchEnabled?: boolean;
  buttonActionCountCache?: number;
  controller?: {signal?: {aborted?: boolean}};
  renderObjects: () => Promise<void>;
  delay: (time?: number, skippable?: boolean, skipImmediately?: boolean) => Promise<number>;
  // Optional SiglusPlayer helper overrides, honored only as OWN properties
  // (plain-object `.call()` receivers and test mocks); prototype wrappers
  // delegate to the same leaves used here, so real players never own them.
  buttonActionCount?: () => number;
  waitObjectMovie?: (movie: SiglusOmvPlayback, skippable: boolean) => Promise<number>;
  releaseUnusedObjectMovies?: () => void;
  markObjectsDirty?: (path: readonly number[], moved?: DrawObject) => void;
}

function hasOwnFunction(state: object, key: string): boolean {
  return (
    Object.hasOwn(state, key) &&
    typeof (state as unknown as Record<string, unknown>)[key] === 'function'
  );
}

function markObjectsDirtyOf(
  state: SiglusObjectMediaCommandsState,
  path: readonly number[],
  moved?: DrawObject,
): void {
  if (hasOwnFunction(state, 'markObjectsDirty')) state.markObjectsDirty!(path, moved);
  else siglusMarkObjectsDirty(state as unknown as SiglusObjectPropertiesState, path, moved);
}

/** BUTTON_ACTION.* config count (native vector size at [0xae19f8]). */
export function siglusButtonActionCount(state: SiglusObjectMediaCommandsState): number {
  if (state.buttonActionCountCache !== undefined) return state.buttonActionCountCache;
  const cfg = state.game?.config as ReadonlyMap<string, string> | undefined;
  let count = 0;
  if (cfg?.keys) {
    for (const key of cfg.keys()) if (/^BUTTON_ACTION\.\d+$/.test(key)) count++;
  }
  state.buttonActionCountCache = count;
  return count;
}

function buttonActionCountOf(state: SiglusObjectMediaCommandsState): number {
  return hasOwnFunction(state, 'buttonActionCount')
    ? state.buttonActionCount!()
    : siglusButtonActionCount(state);
}

export async function siglusWaitObjectMovie(
  state: SiglusObjectMediaCommandsState,
  movie: SiglusOmvPlayback,
  skippable: boolean,
): Promise<number> {
  await state.renderObjects();
  const signal = state.controller?.signal;
  for (;;) {
    if (signal?.aborted) return 0;
    let playing: boolean;
    try {
      playing = movie.playing;
    } catch {
      // A corrupt/undecodable OMV reports its failure from the playback
      // clock (OMV resolver 0x61db90); the wait leaf 0x6036e0 must finish
      // instead of rejecting and wedging the VM.
      return 0;
    }
    if (!playing) break;
    let skipped: number;
    try {
      skipped = await state.delay(16, skippable);
    } catch (error) {
      // Disposal/load abort rejects delay with the abort reason; treat the
      // interrupted wait as ended instead of surfacing a decoder rejection.
      if (signal?.aborted || (error as {name?: string} | undefined)?.name === 'AbortError')
        return 0;
      throw error;
    }
    if (skipped) {
      try {
        movie.pause();
      } catch {
        // Playback already failed or closed.
      }
      return 1;
    }
  }
  return 0;
}

function waitObjectMovieOf(
  state: SiglusObjectMediaCommandsState,
  movie: SiglusOmvPlayback,
  skippable: boolean,
): Promise<number> {
  return hasOwnFunction(state, 'waitObjectMovie')
    ? state.waitObjectMovie!(movie, skippable)
    : siglusWaitObjectMovie(state, movie, skippable);
}

type MoviePage = 'main' | 'back' | 'system' | 'modal' | 'message';

// Lifetime and playback must agree on all object owners, including child
// arrays (native 0x5fba6d recurses with the same two clock deltas).
export function visitSiglusMovieObjects(
  state: SiglusObjectMediaCommandsState,
  visit: (object: DrawObject, page: Map<number, DrawObject>, id: number, owner: MoviePage) => void,
): void {
  function walk(page: Map<number, DrawObject> | undefined, owner: MoviePage) {
    if (!page) return;
    for (const [id, object] of page) {
      if (object.movie) visit(object, page, id, owner);
      if (object.children && page.get(id) === object) walk(object.children, owner);
    }
  }
  walk(state.objects?.[0], 'main');
  walk(state.objects?.[1], 'back');
  for (const page of state.backMessageObjects?.values() ?? []) walk(page, 'back');
  walk(state.systemObjects, 'system');
  walk(state.systemBackObjects, 'back');
  walk(state.systemFrontObjects, 'modal');
  for (const pages of [state.messageObjects, state.messageFaces]) {
    if (pages) for (const page of pages.values()) walk(page, 'message');
  }
  if (state.btnSelItemsByPage)
    for (const [root, items] of state.btnSelItemsByPage) {
      for (const item of items)
        walk(item?.objects, root === 38 ? 'main' : root >= 651 ? 'system' : 'back');
    }
}

export function siglusReleaseUnusedObjectMovies(state: SiglusObjectMediaCommandsState): void {
  if (!state.objectMovies?.size) return;
  const used = new Set<SiglusOmvPlayback>();
  visitSiglusMovieObjects(state, (object) => used.add(object.movie!));
  for (const movie of state.objectMovies) {
    if (used.has(movie)) continue;
    try {
      movie.close();
    } catch {
      // A decoder that already failed during teardown must not block the rest
      // of the sweep (loadSave/init/free release every stale handle).
    }
    state.objectMovies.delete(movie);
  }
}

/**
 * Release every tracked object-movie decoder (loadSave replaces all pages;
 * native free leaf 0x5f5460 releases the +0x15f0 movie handle with the
 * object resource).
 */
export function siglusCloseObjectMovies(state: SiglusObjectMediaCommandsState): void {
  if (!state.objectMovies?.size) return;
  for (const movie of [...state.objectMovies]) {
    try {
      movie.close();
    } catch {
      // Best-effort teardown; the live set is cleared regardless.
    }
    state.objectMovies.delete(movie);
  }
}

function releaseUnusedObjectMoviesOf(state: SiglusObjectMediaCommandsState): void {
  if (hasOwnFunction(state, 'releaseUnusedObjectMovies')) state.releaseUnusedObjectMovies!();
  else siglusReleaseUnusedObjectMovies(state);
}

function argNumber(args: readonly Argument[], index: number): number {
  return Number(args[index] ?? 0);
}

// --- Button ---------------------------------------------------------------

/** object.set_button (42, 0x55c39c -> 0x602460): 1/2/3/4-arg forms leave
 * later slots at the 0 initializers, NOT the -1 defaults of 0x602380. */
export function siglusSetObjectButton(
  object: DrawObject,
  args: readonly Argument[],
  named: readonly number[],
  excall: boolean,
): void {
  const n = (i: number) => argNumber(args, i);
  const positional = args.length - named.length;
  object.button = {
    id: n(0) | 0,
    group: (excall ? 100_000 : 0) + (n(1) | 0),
    groupNo: n(1) | 0,
    actionNo: positional >= 3 ? n(2) | 0 : 0,
    seNo: positional >= 4 ? n(3) | 0 : 0,
  };
}

/** object.set_button_call (26, 0x55c583 -> 0x602490). */
export function siglusSetObjectButtonCall(
  object: DrawObject,
  scene: string,
  args: readonly Argument[],
): void {
  const cmdName = String(args[0] ?? '');
  object.buttonCall = cmdName ? {scene, command: cmdName} : undefined;
}

/** object.clear_button_call (60, 0x55c5d9 -> 0x602590). */
export function siglusClearObjectButtonCall(object: DrawObject): void {
  object.buttonCall = undefined;
}

/** object button reset (61, 0x55c390 -> 0x602380). */
export function siglusResetObjectButton(object: DrawObject): void {
  object.button = undefined;
  object.buttonCall = undefined;
  object.buttonState = undefined;
  object.disabled = undefined;
  object.pushKeep = undefined;
  object.alphaTest = undefined;
}

/** object.set_button_state forms (95 normal/96 select/97 disable):
 * native stores 0/3/4 at +0x34c (0x55c4ec/0x55c4fb/0x55c50a). */
export function siglusSetObjectButtonState(object: DrawObject, command: number): void {
  if (command === 97) {
    object.disabled = true;
    object.buttonState = 'disable';
  } else if (command === 96) {
    object.disabled = false;
    object.buttonState = 'select';
  } else {
    object.disabled = false;
    object.buttonState = 'normal';
  }
}

/** object.get_button_state (118, 0x55c519 reads +0x34c). */
export function siglusGetObjectButtonState(object: DrawObject | undefined): number {
  if (object?.disabled || object?.buttonState === 'disable') return 4;
  return object?.buttonState === 'select' ? 3 : 0;
}

/** object.set_button_push_keep (98, 0x55c49e stores raw +0x348). */
export function siglusSetObjectButtonPushKeep(object: DrawObject, args: readonly Argument[]): void {
  object.pushKeep = argNumber(args, 0) | 0;
}

/** object.get_button_push_keep (119, 0x55c4b5 reads +0x348). */
export function siglusGetObjectButtonPushKeep(object: DrawObject | undefined): number {
  return object?.pushKeep ?? 0;
}

/** object.set_button_alpha_test (175, 0x55c4c5 stores raw +0x368). */
export function siglusSetObjectButtonAlphaTest(
  object: DrawObject,
  args: readonly Argument[],
): void {
  object.alphaTest = argNumber(args, 0) | 0;
}

/** object.get_button_alpha_test (176, 0x55c4dc reads +0x368). */
export function siglusGetObjectButtonAlphaTest(object: DrawObject | undefined): number {
  return object?.alphaTest ?? 0;
}

/** object.get_button_no (188, 0x55c45b reads +0x2c4). */
export function siglusGetObjectButtonNo(object: DrawObject | undefined): number {
  return object?.button?.id ?? 0;
}

/** object.get_button_group_no (189, 0x55c46b -> 0x602570: count +0x344
 * == 0 -> -1, else the raw stored group_no; a negative set_button group
 * clears the count in leaf 0x6024d0 at 0x602556, never modulo). */
export function siglusGetObjectButtonGroupNo(object: DrawObject | undefined): number {
  const btn = object?.button;
  if (!btn) return -1;
  const raw = btn.groupNo ?? (btn.group >= 100_000 ? btn.group - 100_000 : btn.group);
  return raw < 0 ? -1 : raw;
}

/** object.get_button_action_no (190, 0x55c47e reads +0x2bc). */
export function siglusGetObjectButtonActionNo(object: DrawObject | undefined): number {
  return object?.button?.actionNo ?? -1;
}

/** object.get_button_se_no (191, 0x55c48e reads +0x2c0). */
export function siglusGetObjectButtonSeNo(object: DrawObject | undefined): number {
  return object?.button?.seNo ?? -1;
}

/**
 * object.get_button_state_ex / hit query (123, 0x55c529 -> 0x689020):
 * returns 0 (normal), 1 (hit/hover), or 2 (push/pressed). Native checks
 * the signed action_no first (`js` at 0x55c531, count `jle` at 0x55c548)
 * before the hover/pressed test in 0x689020. TS button records always
 * carry actionNo after set_button/reset; an undefined actionNo only
 * occurs on legacy records predating the field, which skip the bounds
 * check instead of reading as the native -1 reset default.
 */
export function siglusObjectButtonHit(
  state: SiglusObjectMediaCommandsState,
  object: DrawObject | undefined,
): number {
  const btn = object?.button;
  if (!object?.visible || !btn) return 0;
  const actionNo = btn.actionNo;
  if (actionNo !== undefined && (actionNo < 0 || actionNo >= buttonActionCountOf(state))) return 0;
  if (btn.group < 0 || object.disabled || !state.activeGroups?.has(btn.group)) return 0;
  if (state.display.buttonState(btn.group, true) === btn.id) return 2;
  if (state.display.buttonState(btn.group, false) === btn.id) return 1;
  return 0;
}

/**
 * MWND-touch button result query (124, 0x55c570 -> 0x602670): (1) signed
 * action_no bounds (`js` 0x60267b / count `jle` 0x602696) before any
 * state; (2) script state +0x34c: 3 -> 3, 4 -> 4 (0x6027f7..0x602807);
 * (3) touch gate byte [0xae1a84+0x37c] -> 0 (0x602810); (4) group
 * resolver fields: decided +0x134 -> 2 (0x602833), sticky hit +0x1cc
 * -> 1 (0x602845), sticky pushed +0x1d0 -> 2 (0x60285e); (5) rect
 * fallback 0x689020.
 */
export function siglusObjectButtonResult(
  state: SiglusObjectMediaCommandsState,
  object: DrawObject,
): number {
  const btn = object.button;
  if (!btn) return 0;
  const actionNo = btn.actionNo ?? -1;
  if (actionNo < 0 || actionNo >= buttonActionCountOf(state)) return 0;
  if (object.buttonState === 'select') return 3;
  if (object.disabled || object.buttonState === 'disable') return 4;
  if (!state.mwndBtnTouchEnabled) return 0;
  if (state.decisions?.get(btn.group) === btn.id) return 2;
  if (!object.visible) return 0;
  if (state.display.buttonState(btn.group, false) === btn.id) return 1;
  if (state.display.buttonState(btn.group, true) === btn.id) return 2;
  return 0;
}

// --- GAN ------------------------------------------------------------------

/** GAN clear/stop leaf (0x691ea0, called by load_gan at 0x55c922 and by
 * init_param): drops the loaded file and playback state. */
export function siglusClearObjectGan(object: DrawObject): void {
  object.gan = undefined;
}

/** object.load_gan (0x1000000, 0x55c914: clear 0x691ea0 then load
 * 0x6922a0; an empty name early-outs at 0x6922d9 leaving the slot clear). */
export function siglusLoadObjectGan(object: DrawObject, args: readonly Argument[]): void {
  object.gan = {file: String(args[0] ?? '')};
}

/** object.start_gan (0x1000001, 0x55c994 -> 0x6923b0): (sequence, loop);
 * the sequence is stored as a dword at +0x28 (0x6923b6). The dispatcher
 * branches on the overload id in argstruct+0 (edi at 0x55c994): overload 0
 * reads sequence=slot0/loop=slot1, overload 1 also reads real=slot2, and
 * overload >=2 (the no-arg form) skips both reads with eax=0/loop byte
 * preset to 1 at 0x55c996. The TS VM discards the overload word, so the
 * no-arg shape is recovered from args.length below. */
export function siglusStartObjectGan(
  object: DrawObject,
  args: readonly Argument[],
  now = siglusRawNow(),
): void {
  object.gan = {
    file: object.gan?.file || object.name,
    sequence: argNumber(args, 0) | 0,
    loop: (argNumber(args, 1) | 0) !== 0,
    // The 3-arg overload (form 1) reads slot2 as the real-time byte
    // (+0x33 in leaf 0x6923b0); the shorter forms leave it 0.
    real: args.length >= 3 ? (argNumber(args, 2) | 0) !== 0 : false,
    started: now,
  };
  if (args.length === 0) object.gan.loop = true;
}

// --- Emote ----------------------------------------------------------------

function blankEmoteSlots(): {name: string; value: number}[] {
  return Array.from({length: 8}, () => ({name: '', value: 0}));
}

/**
 * object.create_emote (177, 0x55b5d1). Returns false for an empty name:
 * native runs init(1) (0x5f5010 at 0x55b652) before the empty check
 * (0x55b65b), so the caller must drop the slot (and its frame actions)
 * exactly like the other creates. Short forms leave disp/x/y at the
 * init defaults (visible tail at 0x55acc0 / x/y stores at
 * 0x55b716..0x55b72b only run in the longer overloads).
 */
export function siglusCreateEmoteObject(
  object: DrawObject,
  args: readonly Argument[],
  named: readonly number[],
): boolean {
  const en = (i: number) => argNumber(args, i);
  const positional = args.length - named.length;
  const namedVal = (i: number): number => {
    const at = named.indexOf(i);
    return at >= 0 ? argNumber(args, positional + at) : 0;
  };
  object.emote = {
    arg0: en(0) | 0,
    arg1: en(1) | 0,
    named0: namedVal(0) | 0,
    named1: namedVal(1) | 0,
    slots: blankEmoteSlots(),
  };
  const name = String(args[2] ?? '');
  if (!name) return false;
  object.type = 12;
  object.name = name;
  object.visible = args.length > 3 ? en(3) !== 0 : false;
  object.x = en(4) | 0;
  object.y = en(5) | 0;
  return true;
}

/** object.set_emote_slot (178, 0x55c66f -> 0x6005a0; slot index is
 * unsigned-bounded at 0x6005d6, and the value arg only counts as a
 * third positional). */
export function siglusSetEmoteSlot(
  object: DrawObject,
  args: readonly Argument[],
  named: readonly number[],
): void {
  const en = (i: number) => argNumber(args, i);
  const emote = (object.emote ??= {
    arg0: 0,
    arg1: 0,
    named0: 0,
    named1: 0,
    slots: blankEmoteSlots(),
  });
  const idx = en(0) | 0;
  if (idx < 0 || idx > 7) return;
  emote.slots[idx] = {
    name: String(args[1] ?? ''),
    value: args.length - named.length >= 3 ? en(2) | 0 : 0,
  };
}

/** object.clear_emote_slots (179, 0x55c6cb): no args clears all eight
 * slots, one arg clears that slot (unsigned `cmp eax,7 / ja` 0x55c7ce). */
export function siglusClearEmoteSlots(object: DrawObject, args: readonly Argument[]): void {
  const emote = (object.emote ??= {
    arg0: 0,
    arg1: 0,
    named0: 0,
    named1: 0,
    slots: blankEmoteSlots(),
  });
  if (args.length === 0) {
    emote.slots = blankEmoteSlots();
  } else {
    const idx = argNumber(args, 0) | 0;
    if (idx >= 0 && idx <= 7) emote.slots[idx] = {name: '', value: 0};
  }
}

/** object.emote_rep_x property (186, 0x55c83e; +0x294, default -1). */
export function siglusEmoteRepX(object: DrawObject, value?: unknown): number {
  if (value !== undefined) object.emoteRepX = Number(value) | 0;
  return object.emoteRepX ?? -1;
}

/** object.emote_rep_y property (187, 0x55c872; +0x298, default 0). */
export function siglusEmoteRepY(object: DrawObject, value?: unknown): number {
  if (value !== undefined) object.emoteRepY = Number(value) | 0;
  return object.emoteRepY ?? 0;
}

// --- Object text ----------------------------------------------------------

/** object.set_string (99, 0x55bae7 -> assigns +0xd9c at 0x55bb69; the
 * type-3 gate at 0x55bb03 no-ops preserved text blocks on freed objects). */
export function siglusSetObjectString(object: DrawObject, args: readonly Argument[]): void {
  if (object.text && (object.type === undefined || object.type === 3))
    object.text.value = String(args[0] ?? '');
}

/** object.get_string (135, 0x55bb82 reads +0xd9c). */
export function siglusGetObjectString(object: DrawObject | undefined): string {
  return object?.text?.value ?? '';
}

/**
 * object.set_string_param (104, 0x55bbad): dword stores at
 * 0x55bcd8..0x55bd26 (size/spaceX/spaceY/maxChars/color/shadowColor/
 * outline/shadowMode); the 4-arg form defaults colors to
 * MWND.{MOJI,SHADOW,FUCHI}_COLOR with shadowMode -1, the 7-arg form
 * defaults only the outline color. Inline #S/#C codes in the string
 * value are interpreted later by layoutObjectText (0x5efd60).
 */
export function siglusSetObjectStringParam(
  state: SiglusObjectMediaCommandsState,
  object: DrawObject,
  args: readonly Argument[],
): void {
  // Native gate at 0x55bc28 (`cmp [esi+0x1ac],3 / jne` success): legacy
  // records without a type keep the text-presence behavior above.
  if (!object.text || (object.type !== undefined && object.type !== 3)) return;
  const n = (i: number) => argNumber(args, i);
  const defaults = parseMwndColors(state.game?.config ?? new Map(), -1);
  // Native forms are exactly 4 args (all colors default, shadowMode -1),
  // 7 args (only the outline color defaults), and 8 args; the color
  // slots only consume args in the long forms, while missing size slots
  // keep their prior values (dword-store gates at 0x55bcd8).
  const longForm = args.length >= 7;
  object.text.size = n(0) | 0;
  if (args.length >= 2) object.text.spaceX = n(1) | 0;
  if (args.length >= 3) object.text.spaceY = n(2) | 0;
  if (args.length >= 4) object.text.maxChars = n(3) | 0;
  object.text.color = longForm ? n(4) | 0 : defaults.mojiColor;
  object.text.shadowColor = longForm ? n(5) | 0 : defaults.shadowColor;
  object.text.shadowMode = longForm ? n(6) | 0 : -1;
  object.text.outlineColor = args.length >= 8 ? n(7) | 0 : defaults.fuchiColor;
}

// --- Number ---------------------------------------------------------------

/** object.get_number (136, 0x55bd4d reads +0x1f0). */
export function siglusGetObjectNumber(object: DrawObject | undefined): number {
  return object?.number?.value ?? 0;
}

/**
 * object.set_number (133, 0x55bd36 stores +0x1f0) / set_number_param
 * (134, 0x55bd5d stores +0x1f4..+0x208). Rebuilds the digit graphic
 * only when the spec actually changes.
 */
export async function siglusSetObjectNumber(
  state: SiglusObjectMediaCommandsState,
  object: DrawObject,
  command: number,
  args: readonly Argument[],
  path: readonly number[],
): Promise<void> {
  const n = (i: number) => argNumber(args, i);
  const hadSpec = Boolean(object.number);
  const spec =
    object.number ??
    (object.number = {
      value: 0,
      ketaMax: 0,
      dispZero: 0,
      dispSign: 0,
      tumeruSign: 0,
      spaceMod: 0,
      space: 0,
    });
  let changed = !hadSpec || !object.frames.length || object.pattern !== 0;
  if (command === 133) {
    const nextVal = n(0) | 0;
    if (spec.value !== nextVal) {
      spec.value = nextVal;
      changed = true;
    }
  } else {
    const nextKeta = n(0) | 0;
    const nextZero = n(1) | 0;
    const nextSign = n(2) | 0;
    const nextTumeru = n(3) | 0;
    const nextMod = n(4) | 0;
    const nextSpace = n(5) | 0;
    if (
      spec.ketaMax !== nextKeta ||
      spec.dispZero !== nextZero ||
      spec.dispSign !== nextSign ||
      spec.tumeruSign !== nextTumeru ||
      spec.spaceMod !== nextMod ||
      spec.space !== nextSpace
    ) {
      spec.ketaMax = nextKeta;
      spec.dispZero = nextZero;
      spec.dispSign = nextSign;
      spec.tumeruSign = nextTumeru;
      spec.spaceMod = nextMod;
      spec.space = nextSpace;
      changed = true;
    }
  }
  if (changed) {
    const frame = await state.display.numberGraphic(object.name, spec);
    object.frames = frame ? [frame] : [];
    object.pattern = 0;
    markObjectsDirtyOf(state, path);
  }
}

// --- Weather --------------------------------------------------------------

/**
 * object.set_weather_param_type_a (130, 0x55bdc8) / type_b (131,
 * 0x55bfda): both handlers bail out unless the object type is 4
 * (`cmp [esi+0x1ac],4 / jne` at 0x55bf0b and 0x55c16b), ignore named ids
 * past their jump-table bounds (130: `cmp ecx,0xe / ja` at 0x55be42;
 * 131: `cmp ecx,0x13 / ja` at 0x55c067), set mode 1/2, and finish by
 * calling the weather (re)start leaf 0x6055c0 (0x55bfd0), so the spawn
 * clock restarts on every parameter write.
 */
export function siglusSetObjectWeatherParams(
  object: DrawObject,
  command: number,
  args: readonly Argument[],
  named: readonly number[],
  now = siglusRawNow(),
): void {
  if (object.type !== 4) return;
  const weather = object.weather ?? (object.weather = {mode: 0, params: {}, started: now});
  // Both handlers initialize a fresh parameter block before reading named arguments.
  weather.params = {};
  weather.mode = command === 130 ? 1 : 2;
  const maxNamedId = command === 130 ? 0xe : 0x13;
  const positional = args.length - named.length;
  for (let i = 0; i < named.length; i++) {
    const id = named[i]!;
    if (id < 0 || id > maxNamedId || (command === 131 && id === 6)) continue;
    weather.params[id] = argNumber(args, positional + i) | 0;
  }
  weather.started = now;
}

// --- Movie ----------------------------------------------------------------

/** object.set_movie_pause (125, 0x55c260 sets pause flag +0x26b). */
export function siglusPauseObjectMovie(object: DrawObject): void {
  try {
    object.movie?.pause();
  } catch {
    // Failed/closed decoder: pause is a safe no-op.
  }
}

/** object.set_movie_resume (126, 0x55c26c clears pause flag +0x26b). */
export function siglusResumeObjectMovie(object: DrawObject): void {
  try {
    object.movie?.play();
  } catch {
    // Failed/closed decoder: resume is a safe no-op.
  }
}

/** object.check_movie (127, 0x55c2e7 -> 0x6036b0). */
export function siglusObjectMovieActive(object: DrawObject | undefined): number {
  try {
    return Number(object?.movie?.active ?? false);
  } catch {
    // Native check_movie 0x6036b0 / OMV decoder errors make the movie
    // inactive (0) rather than faulting the VM.
    return 0;
  }
}

/** object.set_movie_seek (137, 0x55c278: dword arg stored at +0x15f8
 * 0x55c284; the ended flag is derived from seek >= duration at
 * 0x55c29a `setge`). */
export function siglusSeekObjectMovie(object: DrawObject, args: readonly Argument[]): void {
  try {
    object.movie?.seek(argNumber(args, 0) | 0);
  } catch {
    // Failed/closed decoder: seek is a safe no-op.
  }
}

/** object.get_movie_time (138, 0x55c2ae: signed `idiv` remainder of the
 * raw seek position by duration at 0x55c2cb; null/duration<=0 -> 0). */
export function siglusObjectMovieTime(object: DrawObject | undefined): number {
  const movie = object?.movie;
  if (!movie) return 0;
  try {
    const duration = movie.duration | 0;
    if (duration <= 0) return 0;
    return (movie.rawTime | 0) % duration;
  } catch {
    return 0;
  }
}

/** object.set_movie_end_loop (171, 0x55c31b clears loop byte +0x110 at
 * 0x55c32b). */
export function siglusEndObjectMovieLoop(object: DrawObject): void {
  if (!object.movie) return;
  try {
    object.movie.endLoop();
  } catch {
    // Failed/closed decoder: keep the metadata toggle below.
  }
  if (object.movieMeta) object.movieMeta.loop = false;
}

/** object.set_movie_auto_free (172, 0x55c337: `setne` +0x269 at
 * 0x55c344). */
export function siglusSetObjectMovieAutoFree(object: DrawObject, args: readonly Argument[]): void {
  (object.movieMeta ??= {loop: false, autoFree: false, readyOnly: false}).autoFree = Boolean(
    argNumber(args, 0),
  );
}

/**
 * object.movie_wait (128, 0x55c2fb) / movie_wait_key (142, 0x55c30b),
 * both -> wait leaf 0x6036e0(0,0)/(1,1). On completion an auto_free
 * movie drops its slot and releases the unused playback handle.
 */
export async function siglusWaitObjectMovieCommand(
  state: SiglusObjectMediaCommandsState,
  object: DrawObject,
  page: Map<number, DrawObject>,
  id: number,
  path: readonly number[],
  skippable: boolean,
): Promise<number> {
  const movie = object.movie!;
  const result = await waitObjectMovieOf(state, movie, skippable);
  if (object.movieMeta?.autoFree && page.get(id) === object) {
    page.delete(id);
    markObjectsDirtyOf(state, path);
    releaseUnusedObjectMoviesOf(state);
  }
  return result;
}
