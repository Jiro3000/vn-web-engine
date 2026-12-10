import type {SiglusOmvPlayback} from '../../video/siglus-omv-playback.js';
import type {SiglusFontSettings} from './configuration.js';
import {
  clearSiglusObjectFrameActions,
  endSiglusFrameAction,
  siglusFrameActionKey,
  siglusIsFrameActionEnding,
  startSiglusFrameAction,
  type ActiveFrameAction,
  type SiglusFrameActionState,
} from './frame-actions.js';
import {parseMwndColors, type MwndColors} from './mwnd.js';
import type {RealCounter} from './world-state.js';
import {recordSiglusCgSeen, type SiglusNamaeCgTableState} from './namae-cgtable.js';
import {
  copySiglusDrawObject,
  emptyDrawObject,
  pruneExpiredSiglusObjectEvents,
  type DrawObject,
  type Graphic,
} from './object-events.js';
import {
  siglusMarkObjectsDirty,
  siglusObject,
  siglusObjectAddress,
  siglusStagePath,
  type SiglusObjectAddress,
  type SiglusObjectPropertiesState,
} from './object-properties.js';
import {siglusLocalCaptureGraphic, siglusSaveSlot, type SiglusSaveSlotState} from './save-slots.js';
import {
  INTLIST_BIT_WIDTH,
  formatNumberedStem,
  siglusResizeCount,
  type ScriptFontOverride,
} from './syscom-state.js';
import {eventEasing} from './timing.js';
import type {Argument, SiglusCommand, Value} from './vm.js';
import {siglusIsBackStagePath} from './wipe-pipeline.js';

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

function objectOf(
  state: SiglusObjectCommandsState,
  path: readonly number[],
): DrawObject | undefined {
  return hasOwnFunction(state, 'object')
    ? state.object!(path)
    : siglusObject(state as unknown as SiglusObjectPropertiesState, path);
}

function stagePathOf(state: SiglusObjectCommandsState, path: number[]): number[] {
  return hasOwnFunction(state, 'stagePath') ? state.stagePath!(path) : siglusStagePath(path);
}

function copyObjectOf(state: SiglusObjectCommandsState, object: DrawObject): DrawObject {
  return hasOwnFunction(state, 'copyObject')
    ? state.copyObject!(object)
    : copySiglusDrawObject(state, object);
}

function pruneExpiredObjectEventsOf(
  state: SiglusObjectCommandsState,
  object: DrawObject,
  now: number,
): void {
  if (hasOwnFunction(state, 'pruneExpiredObjectEvents'))
    state.pruneExpiredObjectEvents!(object, now);
  else pruneExpiredSiglusObjectEvents(state, object, now);
}

interface SiglusObjectCommandsSave {
  thumbnail?: string;
}

function saveSlotOf(
  state: SiglusObjectCommandsState,
  slot: number,
): SiglusObjectCommandsSave | undefined {
  if (hasOwnFunction(state, 'saveSlot')) return state.saveSlot!(slot);
  return siglusSaveSlot(
    state as unknown as SiglusSaveSlotState<SiglusObjectCommandsSave, unknown>,
    slot,
  );
}

function localCaptureGraphicOf(
  state: SiglusObjectCommandsState,
  name: string,
): Promise<Graphic | undefined> {
  return siglusLocalCaptureGraphic(
    state as unknown as SiglusSaveSlotState<SiglusObjectCommandsSave, unknown>,
    name,
  );
}

export function siglusResolveFont(
  state: SiglusObjectCommandsState,
  overrides?: ScriptFontOverride,
): SiglusFontSettings {
  const base: SiglusFontSettings = state.messageFont ?? {
    name: '',
    bold: false,
    shadow: 0,
    showProportional: false,
  };
  if (!overrides) return base;
  const {name, bold = -1, shadow = -1} = overrides;
  return {
    ...base,
    name: name || base.name,
    bold: bold >= 0 ? Boolean(bold) : base.bold,
    shadow: shadow >= 0 ? shadow : base.shadow,
  };
}

export function siglusStoryFont(state: SiglusObjectCommandsState): SiglusFontSettings {
  return siglusResolveFont(state, state.scriptFont);
}

function resolveFontOf(
  state: SiglusObjectCommandsState,
  overrides?: ScriptFontOverride,
): SiglusFontSettings {
  return hasOwnFunction(state, 'resolveFont')
    ? state.resolveFont!(overrides)
    : siglusResolveFont(state, overrides);
}

function storyFontOf(state: SiglusObjectCommandsState): SiglusFontSettings {
  return hasOwnFunction(state, 'storyFont') ? state.storyFont!() : siglusStoryFont(state);
}

export function siglusButtonActionCount(state: SiglusObjectCommandsState): number {
  if (state.buttonActionCountCache !== undefined) return state.buttonActionCountCache;
  const cfg = state.game?.config as ReadonlyMap<string, string> | undefined;
  let count = 0;
  if (cfg?.keys) {
    for (const key of cfg.keys()) if (/^BUTTON_ACTION\.\d+$/.test(key)) count++;
  }
  state.buttonActionCountCache = count;
  return count;
}

function buttonActionCountOf(state: SiglusObjectCommandsState): number {
  return hasOwnFunction(state, 'buttonActionCount')
    ? state.buttonActionCount!()
    : siglusButtonActionCount(state);
}

export async function siglusWaitObjectMovie(
  state: SiglusObjectCommandsState,
  movie: SiglusOmvPlayback,
  skippable: boolean,
): Promise<number> {
  await state.renderObjects();
  while (movie.playing) {
    if (await state.delay(16, skippable)) {
      movie.pause();
      return 1;
    }
  }
  return 0;
}

function waitObjectMovieOf(
  state: SiglusObjectCommandsState,
  movie: SiglusOmvPlayback,
  skippable: boolean,
): Promise<number> {
  return hasOwnFunction(state, 'waitObjectMovie')
    ? state.waitObjectMovie!(movie, skippable)
    : siglusWaitObjectMovie(state, movie, skippable);
}

export function siglusReleaseUnusedObjectMovies(state: SiglusObjectCommandsState): void {
  if (!state.objectMovies?.size) return;
  const used = new Set<SiglusOmvPlayback>();
  const visit = (page?: ReadonlyMap<number, DrawObject>) => {
    for (const object of page?.values() ?? []) {
      if (object.movie) used.add(object.movie);
      if (object.children) visit(object.children);
    }
  };
  for (const page of [
    ...(state.objects ?? []),
    state.systemObjects,
    state.systemBackObjects,
    state.systemFrontObjects,
  ])
    visit(page);
  for (const movie of state.objectMovies) {
    if (used.has(movie)) continue;
    movie.close();
    state.objectMovies.delete(movie);
  }
}

function releaseUnusedObjectMoviesOf(state: SiglusObjectCommandsState): void {
  if (hasOwnFunction(state, 'releaseUnusedObjectMovies')) state.releaseUnusedObjectMovies!();
  else siglusReleaseUnusedObjectMovies(state);
}

function isBackStagePathOf(state: SiglusObjectCommandsState, path: readonly number[]): boolean {
  return hasOwnFunction(state, 'isBackStagePath')
    ? state.isBackStagePath!(path)
    : siglusIsBackStagePath(path);
}

function frameActionKeyOf(state: SiglusObjectCommandsState, path: readonly number[]): string {
  return hasOwnFunction(state, 'frameActionKey')
    ? state.frameActionKey!(path)
    : siglusFrameActionKey(state as unknown as SiglusFrameActionState, path);
}

function endFrameActionOf(
  state: SiglusObjectCommandsState,
  faPath: readonly number[],
): Promise<void> {
  return hasOwnFunction(state, 'endFrameAction')
    ? state.endFrameAction!(faPath)
    : endSiglusFrameAction(state as unknown as SiglusFrameActionState, faPath);
}

function isFrameActionEndingOf(
  state: SiglusObjectCommandsState,
  faPath: readonly number[],
): number {
  return hasOwnFunction(state, 'isFrameActionEnding')
    ? state.isFrameActionEnding!(faPath)
    : siglusIsFrameActionEnding(state as unknown as SiglusFrameActionState, faPath);
}

function startFrameActionOf(
  state: SiglusObjectCommandsState,
  faPath: readonly number[],
  scene: string,
  endTime: number,
  command: string,
  extraArgs: readonly Argument[],
  realTime: boolean,
): Promise<void> {
  return hasOwnFunction(state, 'startFrameAction')
    ? state.startFrameAction!(faPath, scene, endTime, command, extraArgs, realTime)
    : startSiglusFrameAction(
        state as unknown as SiglusFrameActionState,
        faPath,
        scene,
        endTime,
        command,
        extraArgs,
        realTime,
      );
}

/**
 * object.init_param (37) field resets: JT[37] 0x55abdf -> 0x5f5730(1) zeroes
 * the transform/color/clip/button/event block (scale back to the 1000
 * defaults, transparency 255, mask/tonecurve -1) WITHOUT freeing
 * graphic/type/name/text/number/movie or wipeCopy/wipeErase.
 */
export function siglusInitObjectParam(object: DrawObject): void {
  object.visible = false;
  object.pattern = 0;
  object.order = 0;
  object.layer = 0;
  object.world = -1;
  object.x = 0;
  object.y = 0;
  object.z = 0;
  object.center = undefined;
  object.centerZ = undefined;
  object.centerRep = undefined;
  object.centerRepZ = undefined;
  object.scale = undefined;
  object.scaleZ = undefined;
  object.rotateX = undefined;
  object.rotateY = undefined;
  object.rotateZ = undefined;
  object.clip = undefined;
  object.sourceClipEnabled = undefined;
  object.sourceClipBounds = undefined;
  object.transparency = 255;
  object.opacity = undefined;
  object.opacityStarted = undefined;
  object.opacityElapsed = undefined;
  object.colorProps = undefined;
  object.mask = -1;
  object.tonecurveNo = -1;
  object.lightNo = -1;
  object.fogUse = false;
  object.culling = false;
  object.alphaTest3d = true;
  object.alphaBlend3d = true;
  object.blend = 0;
  object.clickDisable = false;
  object.childSortType = 0;
  object.positionOffsets = undefined;
  object.trOffsets = undefined;
  object.offsetEventCounts = undefined;
  object.positionEvents = undefined;
  object.scaleEvents = undefined;
  object.offsetEvents = undefined;
  object.horizontalMotion = undefined;
  object.patternCycle = undefined;
  object.movement = undefined;
  object.movementStarted = undefined;
  object.movementElapsed = undefined;
  object.intEvents?.clear();
  object.button = undefined;
  object.buttonCall = undefined;
  object.buttonState = undefined;
  object.disabled = undefined;
  object.pushKeep = undefined;
  object.alphaTest = undefined;
  // Native 1.1.141.3 0x5f5730 lines 2156-2165: also resets renderFlags (+0x9d8), f[] (0x560c70), frame_action/ch (0x5cfff0/0x5d06c0), and GAN (0x691ea0).
  object.renderFlags = undefined;
  object.flags?.fill(0);
  object.gan = undefined;
  object.frameActionChannelCount = undefined;
}

/**
 * object.free (36) resource reset: JT[36] 0x55abd1 -> 0x5f5100(1) sets type
 * +0x1ac=0 (0x5f5120), clears the name/text strings (+0xd84/+0xd9c through
 * 0x5f5449), resets moji defaults (size 12 at 0x5f5131, MWND colors at
 * 0x5f5171, shadowMode -1 at 0x5f5195) and the number block, and clears the
 * frame/rect vectors via 0x5f5460(0). Transform, visibility, pattern,
 * children, GAN and frame actions are preserved.
 */
export function siglusFreeObjectResource(object: DrawObject, defaults: MwndColors): void {
  object.type = 0;
  object.name = '';
  object.frames = [];
  object.rect = undefined;
  object.movie = undefined;
  object.movieMeta = undefined;
  object.weather = undefined;
  object.emoteRepX = undefined;
  object.emoteRepY = undefined;
  if (object.text) {
    object.text.value = '';
    object.text.size = 12;
    object.text.spaceX = 0;
    object.text.spaceY = 0;
    object.text.maxChars = 0;
    object.text.color = defaults.mojiColor;
    object.text.shadowColor = defaults.shadowColor;
    object.text.outlineColor = defaults.fuchiColor;
    object.text.shadowMode = -1;
  }
  if (object.number) {
    object.number = {
      value: 0,
      ketaMax: 0,
      dispZero: 0,
      dispSign: 0,
      tumeruSign: 0,
      spaceMod: 0,
      space: 0,
    };
  }
}

/**
 * object.all_eve.end (91.0): JT[91] 0x55a85f -> 0x5fff20 sets every channel
 * loop_type (+0x20 per channel, e.g. patno 0x390 at 0x5fff29, x 0x3cc at
 * 0x5fff33) to -1 and ends the rep-list events. Base values are preserved.
 */
export function siglusEndAllObjectEvents(object: DrawObject): void {
  object.positionEvents = undefined;
  object.scaleEvents = undefined;
  object.offsetEvents = undefined;
  object.horizontalMotion = undefined;
  object.movement = undefined;
  object.movementStarted = undefined;
  object.movementElapsed = undefined;
  object.opacity = undefined;
  object.opacityStarted = undefined;
  object.opacityElapsed = undefined;
  object.intEvents?.clear();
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
    const length = Math.max(0, Number(args[0] ?? 0) | 0);
    if (parent) parent.childCount = length;
    // Native shrink destroys removed elements (dtor 0x556bb0 incl. the
    // +0xea4/+0x1170 frame-action storage); purge their frame actions.
    for (const key of page.keys())
      if (key >= length) {
        clearObjectFrameActionsOf(state, [...path.slice(0, index), -1, key]);
        page.delete(key);
      }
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
    // 179 clear slots (0x55c6cb). Native objects are pre-allocated, so
    // slot ops materialize the TS record like other creates.
    const en = (i: number) => Number(args[i] ?? 0);
    let object = page.get(id!);
    if (!object) {
      object = emptyDrawObject();
      page.set(id!, object);
    }
    const blankSlots = () => Array.from({length: 8}, () => ({name: '', value: 0}));
    if (command === 177) {
      const positional = args.length - named.length;
      const namedVal = (i: number): number => {
        const at = named.indexOf(i);
        return at >= 0 ? Number(args[positional + at] ?? 0) : 0;
      };
      object.emote = {
        arg0: en(0) | 0,
        arg1: en(1) | 0,
        named0: namedVal(0) | 0,
        named1: namedVal(1) | 0,
        slots: blankSlots(),
      };
      const name = String(args[2] ?? '');
      if (!name) return 0;
      object.type = 12;
      object.name = name;
      if (args.length > 3) object.visible = en(3) !== 0;
      // Native 0x55b716..0x55b72b: arg4 (+0x598) -> [esi+0x3b0] (x), arg5 (+0x6fc) -> [esi+0x3dc] (y).
      object.x = en(4) | 0;
      object.y = en(5) | 0;
      return 0;
    }
    const emote = (object.emote ??= {
      arg0: 0,
      arg1: 0,
      named0: 0,
      named1: 0,
      slots: blankSlots(),
    });
    if (command === 178) {
      const idx = en(0) | 0;
      if (idx < 0 || idx > 7) return 0;
      emote.slots[idx] = {
        name: String(args[1] ?? ''),
        value: args.length - named.length >= 3 ? en(2) | 0 : 0,
      };
      return 0;
    }
    if (args.length === 0) {
      emote.slots = blankSlots();
    } else {
      const idx = en(0) | 0;
      if (idx >= 0 && idx <= 7) emote.slots[idx] = {name: '', value: 0};
    }
    return 0;
  }
  if (command === 123) {
    // 1.1.141.3: 0x55c529 -> 0x689020 returns 0 (normal), 1 (hit/hover), or 2 (push/pressed).
    const existing = page.get(id!);
    const btn = existing?.button;
    if (
      !existing?.visible ||
      !btn ||
      btn.group < 0 ||
      existing.disabled ||
      !state.activeGroups?.has(btn.group)
    ) {
      return 0;
    }
    if (state.display.buttonState(btn.group, true) === btn.id) return 2;
    if (state.display.buttonState(btn.group, false) === btn.id) return 1;
    return 0;
  }
  if (command === 188) {
    // 1.1.141.3: 0x55c45b reads the base button number set by 0x602460.
    return page.get(id!)?.button?.id ?? 0;
  }
  if (command === 189) {
    // 1.1.141.3: 0x55c46b -> 0x602570: count dword (+0x344) == 0 -> -1,
    // else the raw stored group_no (negative arg1 to set_button clears
    // the count in leaf 0x6024d0, so it reads -1; never modulo).
    const btn = page.get(id!)?.button;
    if (!btn) return -1;
    const raw = btn.groupNo ?? (btn.group >= 100_000 ? btn.group - 100_000 : btn.group);
    return raw < 0 ? -1 : raw;
  }
  if (command === 190) {
    // 1.1.141.3: 0x55c47e reads button action_no (+0x2bc, default -1 in 0x602380).
    return page.get(id!)?.button?.actionNo ?? -1;
  }
  if (command === 191) {
    // 1.1.141.3: 0x55c48e reads button se_no (+0x2c0, default -1 in 0x602380).
    return page.get(id!)?.button?.seNo ?? -1;
  }
  if (command === 119) {
    // 1.1.141.3: 0x55c4b5 reads button push_keep (+0x348) as the raw stored int.
    return page.get(id!)?.pushKeep ?? 0;
  }
  if (command === 176) {
    // 1.1.141.3: 0x55c4dc reads button alpha_test (+0x368) as the raw stored int.
    return page.get(id!)?.alphaTest ?? 0;
  }
  if (command === 135) {
    // 1.1.141.3: 0x55bb82 get_string (+0xd9c).
    return page.get(id!)?.text?.value ?? '';
  }
  if (command === 136) {
    // 1.1.141.3: 0x55bd4d get_number (+0x1f0).
    return page.get(id!)?.number?.value ?? 0;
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
  if (command === 35) {
    // Native JT[35] 0x55abc3 -> 0x5f5010(1): full init (children/graphic/text freed,
    // then init_param(0)); the TS slot is dropped wholesale.
    page.delete(id!);
    clearObjectFrameActionsOf(state, objectPath);
    return 0;
  }
  if (command === 36) {
    // Native JT[36] 0x55abd1 -> 0x5f5100(1) only: frees the resource/string/number
    // block (type +0x1ac=0 at 0x5f5120, moji defaults at 0x5f5131, name strings
    // cleared through 0x5f5449) WITHOUT resetting transform/visibility/children
    // and without touching frame-action storage (no 0x5cfff0 call in 0x5f5100).
    const existing = page.get(id!);
    if (existing)
      siglusFreeObjectResource(existing, parseMwndColors(state.game?.config ?? new Map(), -1));
    return 0;
  }
  if (command === 37) {
    // object.init_param (0x55abdf -> FUN_005f5730(1)): resets transform/color/clip/button/events
    // WITHOUT freeing graphic/type/name/text/number/movie or wipeCopy/wipeErase.
    const existing = page.get(id!);
    if (existing) {
      siglusInitObjectParam(existing);
      clearObjectFrameActionsOf(state, objectPath);
    }
    return 0;
  }
  if (command === 41) {
    const source = args[0];
    clearObjectFrameActionsOf(state, objectPath);
    if (!Array.isArray(source)) {
      // Native JT[41] 0x55ba62: an unresolvable source reference logs sev2
      // (string 0xa5120c) and leaves the init(1)-reset target empty.
      page.delete(id!);
      return 0;
    }
    const object = objectOf(state, stagePathOf(state, [...source]));
    if (object) {
      const copy = copyObjectOf(state, object);
      pruneExpiredObjectEventsOf(state, copy, performance.now());
      page.set(id!, copy);
    } else page.delete(id!);
    return 0;
  }
  if (command === 38) {
    // Native 1.1.141.3 0x55abed..0x55ac4a: calls object.init(1) first; empty filename logs error and leaves slot empty.
    clearObjectFrameActionsOf(state, objectPath);
    const name = String(args[0] ?? '');
    if (!name) {
      page.delete(id!);
      return 0;
    }
    recordCgSeenOf(state, name);
    const pattern = n(4) | 0;
    const frames = [];
    frames[pattern] = await state.display.objectGraphic(name, pattern);
    page.set(id!, {
      type: 2,
      name,
      frames,
      x: n(2) | 0,
      y: n(3) | 0,
      visible: args.length >= 2 ? Boolean(n(1)) : false,
      pattern,
    });
    return 0;
  }
  if (command === 45) {
    // Native 1.1.141.3 0x55b1f1 (JT 45 of dispatcher 0x5593a0): create_billboard.
    // A non-empty string name creates a kind-7 g00 object (0x55b310: kind=7,
    // name at +0xd84, load 0x5fb0a0), skipping the reload when the slot already
    // holds kind 7 with the same name (compare at 0x55b2bd-0x55b302). An int or
    // empty name logs the empty-filename error (string 0xa51098 at 0x55b223,
    // sev 10) and creates a kind-8 object (0x5fa910: kind=8 at 0x5fa926) that
    // loads the numbered loose file built by 0x68d160 ("%04d" + ".png"/".bmp")
    // via 0x5fa950/0x636220. Shared tails copy
    // arg2->x (+0x3b0), arg3->y (+0x3dc) and arg1->visible (+0x36c).
    clearObjectFrameActionsOf(state, objectPath);
    const rawName = typeof args[0] === 'string' ? args[0] : '';
    const visible = args.length >= 2 ? Boolean(n(1)) : false;
    if (rawName) {
      const existing = page.get(id!);
      if (existing?.type === 7 && existing.name === rawName) {
        existing.x = n(2);
        existing.y = n(3);
        existing.visible = visible;
        return 0;
      }
      recordCgSeenOf(state, rawName);
      const frame = await state.display.objectGraphic(rawName, 0);
      page.set(id!, {
        type: 7,
        name: rawName,
        frames: frame ? [frame] : [],
        x: n(2),
        y: n(3),
        visible,
        pattern: 0,
      });
      return 0;
    }
    // Native 0x68d160 formats "%04d" (PE wide string @0xa73f94) plus ".png"
    // iff [0xae1abc]+0x14868==1 else ".bmp" (@0xa6dfd0/@0xa72924); 0x5fa950
    // loads that loose root file (0x636220), never a g00 asset (Pillar2 #1004).
    const stem = formatNumberedStem(n(0) | 0);
    const loaded = await state.display.numberedLooseGraphic(stem);
    page.set(id!, {
      type: 8,
      name: loaded?.filename ?? stem,
      frames: loaded ? [loaded.graphic] : [],
      x: n(2),
      y: n(3),
      visible,
      pattern: 0,
    });
    return 0;
  }
  if (command === 120 || command === 121 || command === 122 || command === 143) {
    clearObjectFrameActionsOf(state, objectPath);
    const name = String(args[0] ?? '');
    // Native JT[120] 0x55b4af: empty filename logs sev10 (0xa510e8) after init(1)
    // and returns before opening/waiting the movie.
    if (!name) {
      page.delete(id!);
      return 0;
    }
    const movie = await state.display.openMovie(name, command === 121);
    (state.objectMovies ??= new Set()).add(movie);
    const positional = args.length - named.length;
    // 1.1.141.3 0x55b415..0x55b551: named(0)=auto_free (default 1), named(1)=real_time_flag (default 1), named(2)=ready_only (default 0)
    const autoFreeIdx = named.indexOf(0);
    const realTimeIdx = named.indexOf(1);
    const readyIdx = named.indexOf(2);
    const autoFree = autoFreeIdx >= 0 ? Boolean(n(positional + autoFreeIdx)) : true;
    const realTime = realTimeIdx >= 0 ? Boolean(n(positional + realTimeIdx)) : true;
    const readyOnly = readyIdx >= 0 ? Boolean(n(positional + readyIdx)) : false;
    const object: DrawObject = {
      ...emptyDrawObject(),
      type: 9,
      name,
      visible: positional >= 2 ? Boolean(n(1)) : false,
      x: positional >= 4 ? n(2) | 0 : 0,
      y: positional >= 4 ? n(3) | 0 : 0,
      movie,
      movieMeta: {loop: command === 121, autoFree, readyOnly, realTime},
    };
    page.set(id!, object);
    if (!readyOnly) movie.play();
    if (command === 122 || command === 143) {
      const result = await waitObjectMovieOf(state, movie, command === 143);
      if (autoFree && page.get(id!) === object) {
        page.delete(id!);
        markObjectsDirtyOf(state, path);
        releaseUnusedObjectMoviesOf(state);
      }
      return result;
    }
    return 0;
  }
  if (command === 116) {
    clearObjectFrameActionsOf(state, objectPath);
    const save = saveSlotOf(state, n(0));
    const thumbnail = save?.thumbnail;
    const frames = thumbnail ? [await state.display.savedThumbnail(thumbnail)] : [];
    page.set(id!, {
      type: 10,
      name: '',
      frames,
      x: n(2),
      y: n(3),
      visible: frames.length > 0 && args.length >= 2 && Boolean(n(1)),
      pattern: 0,
    });
    return 0;
  }
  if (command === 170) {
    clearObjectFrameActionsOf(state, objectPath);
    // 1.1.141.3 0x637d10 (via 0x5fab80): stem "%010d" @0xa73fa0 plus the
    // TYPE-selected ext (".png" @0xa6dfd0 iff [0xae1abc]+0x14868==1 else
    // ".bmp" @0xa72924; cmp @637d5d), then 0x6c36f0 @637e06 strips the ext
    // and 0x636220 @637e67 loads the stem from the root, probing loose
    // bmp/png. Session captures written by member 314 keep the script
    // format in their store key, so probe .png then .bmp in the store,
    // then the loose numbered root files (Pillar2 #1004/#1295).
    const stem = formatNumberedStem(n(0), 10);
    let name = `${stem}.png`;
    let frame = await localCaptureGraphicOf(state, name);
    if (!frame) {
      name = `${stem}.bmp`;
      frame = await localCaptureGraphicOf(state, name);
    }
    if (!frame) {
      const loose = await state.display.numberedLooseGraphic?.(stem);
      if (loose) {
        name = loose.filename;
        frame = loose.graphic;
      }
    }
    page.set(id!, {
      type: 11,
      name,
      frames: frame ? [frame] : [],
      x: n(2),
      y: n(3),
      visible: args.length >= 2 && Boolean(n(1)),
      pattern: 0,
    });
    return 0;
  }
  if (command === 39) {
    clearObjectFrameActionsOf(state, objectPath);
    // Native 1.1.141.3 0x55ae7a -> 0x5f5100 (0x5f5131..0x5f5195):
    // moji_size=12, space=(0,0), moji_cnt=0, colors=MWND.{MOJI,SHADOW,FUCHI}_COLOR, shadowMode=-1.
    const inExcall = state.systemCallActive || path[0] === 65;
    const resolved = inExcall ? resolveFontOf(state, state.systemFont) : storyFontOf(state);
    const defaults = parseMwndColors(state.game?.config ?? new Map(), -1);
    page.set(id!, {
      type: 3,
      name: '',
      frames: [],
      x: n(2) | 0,
      y: n(3) | 0,
      visible: args.length >= 2 ? Boolean(n(1)) : false,
      pattern: 0,
      text: {
        value: String(args[0] ?? ''),
        font: resolved.name,
        bold: resolved.bold,
        shadow: resolved.shadow,
        size: 12,
        spaceX: 0,
        spaceY: 0,
        maxChars: 0,
        color: defaults.mojiColor,
        shadowColor: defaults.shadowColor,
        outlineColor: defaults.fuchiColor,
        shadowMode: -1,
      },
    });
    return 0;
  }
  if (command === 129) {
    clearObjectFrameActionsOf(state, objectPath);
    // object.create_weather (0x55b03c -> 0x6055c0): type=4 weather particle object
    const name = String(args[0] ?? '');
    // Native 0x55b061: empty filename logs sev10 (0xa51010) and leaves the init(1) slot empty.
    if (!name) {
      page.delete(id!);
      return 0;
    }
    page.set(id!, {
      type: 4,
      name,
      frames: [],
      x: n(2) | 0,
      y: n(3) | 0,
      visible: args.length >= 2 ? Boolean(n(1)) : false,
      pattern: 0,
      weather: {mode: 0, params: {}, started: performance.now()},
    });
    return 0;
  }
  if (command === 132) {
    clearObjectFrameActionsOf(state, objectPath);
    // object.create_number (0x55af3e -> 0x603940): type=5 bitmap-digit sprite sheet object
    const name = String(args[0] ?? '');
    // Native 0x55af63: empty filename logs sev10 (0xa50fc8) and leaves the init(1) slot empty.
    if (!name) {
      page.delete(id!);
      return 0;
    }
    const spec = {
      value: 0,
      ketaMax: 0,
      dispZero: 0,
      dispSign: 0,
      tumeruSign: 0,
      spaceMod: 0,
      space: 0,
    };
    const frame = await state.display.numberGraphic(name, spec);
    page.set(id!, {
      type: 5,
      name,
      frames: frame ? [frame] : [],
      x: n(2) | 0,
      y: n(3) | 0,
      visible: args.length >= 2 ? Boolean(n(1)) : false,
      pattern: 0,
      number: spec,
    });
    return 0;
  }
  if (command === 40) {
    clearObjectFrameActionsOf(state, objectPath);
    // object.create_rect (0x556c90): al=0 (l,t,r,b,R,G,B,A), al=1 (+disp), al=2 (+disp,x,y)
    const left = n(0) | 0;
    const top = n(1) | 0;
    const right = n(2) | 0;
    const bottom = n(3) | 0;
    // Native JT[40] reads the color args as bytes (mov byte at 0x55ace8/0x55acee/
    // 0x55acf4/0x55ad27), so r/g/b/a wrap modulo 256 instead of clamping.
    const r = n(4) & 0xff;
    const g = n(5) & 0xff;
    const b = n(6) & 0xff;
    const a = n(7) & 0xff;
    const width = Math.max(0, right - left);
    const height = Math.max(0, bottom - top);
    const visible = args.length >= 9 ? Boolean(n(8)) : false;
    const x = args.length >= 11 ? n(9) : 0;
    const y = args.length >= 11 ? n(10) : 0;
    page.set(id!, {
      type: 1,
      name: '',
      frames: [state.display.rectangle(width, height, r, g, b, a, left, top)],
      rect: {left, top, right, bottom, r, g, b, a},
      x,
      y,
      visible,
      pattern: 0,
    });
    return 0;
  }
  let object = page.get(id!);
  if (command === 62) return object?.name ?? '';
  if (
    !object &&
    (command === 26 ||
      command === 42 ||
      command === 48 ||
      command === 49 ||
      command === 50 ||
      command === 54 ||
      command === 60 ||
      command === 63 ||
      command === 95 ||
      command === 96 ||
      command === 97 ||
      command === 98 ||
      command === 99 ||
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
    // 1.1.102.1 0x52ebbf/0x52ebf5 query cel zero unless the caller supplies an index.
    const pattern = n(0) | 0;
    if (pattern < 0) return 0;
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
      command === 127 ||
      command === 138 ||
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
    if (object?.disabled || object?.buttonState === 'disable') return 4;
    return object?.buttonState === 'select' ? 3 : 0;
  }
  if (!object) throw new Error(`Missing Siglus object ${id}`);
  if (command === 26) {
    const cmdName = String(args[0] ?? '');
    object.buttonCall = cmdName ? {scene, command: cmdName} : undefined;
    return 0;
  }
  if (command === 124) {
    // 1.1.141.3 0x55c570 -> 0x602670 exact order: (1) signed action_no
    // bounds (js / count jle -> 0) before any state; (2) availability
    // switch (script sprites type 0 skip it); test al/je -> 4;
    // (3) script state +0x34c: 3 -> 3, 4 -> 4; (4) touch gate -> 0;
    // (5) group resolver null -> rect fallback; (6) decided -> 2;
    // (7) sticky hit -> 1; (8) sticky pushed -> 2; (9) rect fallback.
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
  if (command === 172) {
    (object.movieMeta ??= {loop: false, autoFree: false, readyOnly: false}).autoFree = Boolean(
      n(0),
    );
    return 0;
  }
  if (command === 130 || command === 131) {
    // object.set_weather_param_type_a (130, 0x5f7b60) / type_b (131, 0x5f7c20)
    const weather =
      object.weather ?? (object.weather = {mode: 0, params: {}, started: performance.now()});
    weather.mode = command === 130 ? 1 : 2;
    const positional = args.length - named.length;
    for (let i = 0; i < named.length; i++) {
      weather.params[named[i]!] = Number(args[positional + i] ?? 0) | 0;
    }
    return 0;
  }
  if (command === 0x1000000) {
    // object.load_gan (0x557cbd)
    object.gan = {file: String(args[0] ?? '')};
    return 0;
  }
  if (command === 0x1000001) {
    // object.start_gan (0x557d45): (sequence, loop)
    object.gan = {
      file: object.gan?.file || object.name,
      sequence: n(0),
      loop: Boolean(n(1)),
      started: performance.now(),
    };
    return 0;
  }
  if (command === 133 || command === 134) {
    // object.set_number (133) / object.set_number_param (134) (0x5f5b60)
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
    return 0;
  }
  if (command === 127) return Number(object.movie?.active ?? false);
  if (command === 138) {
    // Native jt[138] (0x55c2ae): null movie or duration <= 0 -> 0; else
    // signed remainder of the raw seek position by duration (idiv edx).
    const movie = object?.movie;
    if (!movie) return 0;
    const duration = movie.duration | 0;
    if (duration <= 0) return 0;
    return (movie.rawTime | 0) % duration;
  }
  if (object.movie) {
    if (command === 128 || command === 142) {
      const result = await waitObjectMovieOf(state, object.movie, command === 142);
      if (object.movieMeta?.autoFree && page.get(id!) === object) {
        page.delete(id!);
        markObjectsDirtyOf(state, path);
        releaseUnusedObjectMoviesOf(state);
      }
      return result;
    }
    if (command === 125 || command === 126 || command === 137 || command === 171) {
      if (command === 125) object.movie.pause();
      if (command === 126) object.movie.play();
      if (command === 137) object.movie.seek(n(0));
      if (command === 171) object.movie.endLoop();
      return 0;
    }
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
    return 0;
  }
  if (command === 141 && path[index + 3] === 8) {
    // object.tr_rep.clear(start, end[, value]) (0x55d9f0)
    const trs = (object.trOffsets ??= []);
    const start = Math.max(0, n(0) | 0);
    const end = args.length >= 2 ? Math.min(trs.length - 1, n(1) | 0) : trs.length - 1;
    const fill = args.length >= 3 ? n(2) | 0 : 0;
    for (let i = start; i <= end; i++) trs[i] = fill;
    return 0;
  }
  if (command === 91 && path.length === index + 4) {
    // object.all_eve: 0=end (0x5fff20), 1=wait (0x67de60), 2=check (0x600170) (1.1.141.3 at 0x55a85f).
    const op = path[index + 3];
    if (op === 0) {
      siglusEndAllObjectEvents(object);
      return 0;
    }
    if (op === 1 || op === 2) {
      if (op === 1) await state.renderObjects();
      const now = performance.now();
      const backStage = isBackStagePathOf(state, path);
      let maxRem = 0;
      const consider = (rem: number) => {
        if (rem > maxRem) maxRem = rem;
      };
      if (object.opacity && object.opacityStarted !== undefined) {
        const unanchoredBack = backStage && !state.anchoredOpacities?.has(object.opacity);
        consider(
          object.opacity[1] +
            object.opacity[2] -
            (unanchoredBack ? 0 : now - object.opacityStarted),
        );
      }
      if (object.movement && object.movementStarted !== undefined) {
        const unanchoredBack = backStage && !state.anchoredMovements?.has(object.movement);
        consider(
          object.movement[1] +
            object.movement[2] -
            (unanchoredBack ? 0 : now - object.movementStarted),
        );
      }
      if (object.horizontalMotion) {
        const unanchoredBack = backStage && !object.horizontalMotion.anchored;
        consider(
          object.horizontalMotion.duration +
            object.horizontalMotion.delay -
            (unanchoredBack ? 0 : now - object.horizontalMotion.started),
        );
      }
      for (const ev of [
        object.positionEvents?.x,
        object.positionEvents?.y,
        object.scaleEvents?.x,
        object.scaleEvents?.y,
      ]) {
        if (ev) {
          const unanchoredBack = backStage && !ev.anchored;
          consider(
            Number(ev.time.duration ?? 0) +
              Number(ev.time.delay ?? 0) -
              (unanchoredBack ? 0 : now - ev.started),
          );
        }
      }
      for (const map of [object.offsetEvents?.x, object.offsetEvents?.y]) {
        for (const ev of map?.values() ?? []) {
          if (ev.time.iterations === Infinity) {
            if (op === 2) return 1;
            continue;
          }
          const unanchoredBack = backStage && !ev.anchored;
          consider(
            Number(ev.time.duration ?? 0) +
              Number(ev.time.delay ?? 0) -
              (unanchoredBack ? 0 : now - ev.started),
          );
        }
      }
      for (const ev of object.intEvents?.values() ?? []) {
        if (ev.mode === 0) {
          const unanchoredBack = backStage && !ev.anchored;
          consider(unanchoredBack ? ev.duration + ev.delay : ev.endAt - now);
        } else if (op === 2) return 1;
      }
      if (op === 2) return Number(maxRem > 0);
      if (maxRem > 0 && !state.skipping) await state.delay(maxRem, false);
      object.positionEvents = undefined;
      object.scaleEvents = undefined;
      object.horizontalMotion = undefined;
      object.movement = undefined;
      object.movementStarted = undefined;
      object.movementElapsed = undefined;
      object.opacity = undefined;
      object.opacityStarted = undefined;
      object.opacityElapsed = undefined;
      for (const map of [object.offsetEvents?.x, object.offsetEvents?.y]) {
        for (const [k, ev] of map?.entries() ?? []) {
          if (ev.time.iterations !== Infinity) map!.delete(k);
        }
      }
      for (const [k, ev] of object.intEvents?.entries() ?? []) {
        if (ev.mode === 0) object.intEvents!.delete(k);
      }
      return 0;
    }
    return undefined;
  }
  if (command === 99) {
    // object.set_string (0x5575be -> 0x5f69d0)
    if (object.text) object.text.value = String(args[0] ?? '');
    return 0;
  }
  if (command === 158 || command === 159) {
    // 1.1.141.3 0x559829/0x559927: 2-arg (x, y) and 3-arg (x, y, z) overloads.
    const center: [number, number] = [n(0) | 0, n(1) | 0];
    if (command === 158) {
      object.center = center;
      if (args.length >= 3) object.centerZ = n(2) | 0;
    } else {
      object.centerRep = center;
      if (args.length >= 3) object.centerRepZ = n(2) | 0;
    }
    return 0;
  }
  if (command !== undefined && command >= 154 && command <= 157 && path.length === index + 4) {
    // 0x52e84d–0x52e8c4 dispatch integer events to the four source-clip edges.
    const edge = command - 154;
    const bounds = (object.sourceClipBounds ??= [0, 0, 0, 0]);
    return siglusRunObjectIntEvent(
      state,
      object,
      `sourceClip:${edge}`,
      path[index + 3]!,
      args,
      () => bounds[edge]!,
      (value) => {
        bounds[edge] = value;
      },
      isBackStagePathOf(state, path),
    );
  }
  if (command !== undefined && command >= 105 && command <= 108 && path.length === index + 4) {
    // 0x52ff18 105..108 dispatch dst_clip_left/top/right/bottom_eve to object.clip[1..4].
    const edge = command - 105;
    const clip = (object.clip ??= [0, 0, 0, 0, 0]);
    return siglusRunObjectIntEvent(
      state,
      object,
      `dstClip:${edge}`,
      path[index + 3]!,
      args,
      () => clip[edge + 1]!,
      (value) => {
        clip[edge + 1] = value;
      },
      isBackStagePathOf(state, path),
    );
  }
  if (command === 140 && path[index + 3] === 1 && path.length === index + 4) {
    // 1.1.141.3 resizes the transparency event vector at 0x561640
    // (unsigned count, >0x5d1745d throws; Pillar2 #88).
    const count = siglusResizeCount(n(0), 0x5d1745d, 'object.tr_rep_eve');
    (object.offsetEventCounts ??= {}).tr = count;
    for (const key of object.intEvents?.keys() ?? []) {
      if (key.startsWith('tr_rep:') && Number(key.slice(7)) >= count) object.intEvents?.delete(key);
    }
    return 0;
  }
  if (command === 140 && path[index + 3] === -1 && path.length === index + 6) {
    // object.tr_rep_eve[slot].<op> (0x5590e0)
    const slot = path[index + 4]!;
    if (slot < 0 || slot >= (object.offsetEventCounts?.tr ?? Infinity)) return 0;
    const op = path[index + 5]!;
    const trs = (object.trOffsets ??= []);
    while (trs.length <= slot) trs.push(255);
    return siglusRunObjectIntEvent(
      state,
      object,
      `tr_rep:${slot}`,
      op,
      args,
      () => trs[slot] ?? 255,
      (v) => {
        trs[slot] = v;
      },
      isBackStagePathOf(state, path),
    );
  }
  if (
    (command === 51 ||
      command === 64 ||
      command === 65 ||
      command === 66 ||
      command === 67 ||
      command === 68 ||
      command === 69 ||
      command === 70 ||
      command === 71 ||
      command === 73 ||
      command === 74 ||
      command === 75 ||
      command === 76 ||
      command === 77 ||
      command === 78 ||
      command === 79 ||
      command === 80 ||
      command === 81 ||
      command === 82 ||
      command === 83 ||
      command === 84 ||
      command === 85 ||
      command === 86 ||
      command === 87 ||
      command === 88 ||
      command === 89 ||
      command === 90) &&
    path.length === index + 4
  ) {
    const op = path[index + 3]!;
    // Preserve specialized animated DOM events for 51/64/67/68 op=0 (set) and op=7 (set_real)
    if (
      (command === 51 || command === 64 || command === 67 || command === 68) &&
      (op === 0 || op === 7) &&
      (args.length === 4 || (args.length === 5 && (named.length === 0 || named[0] === 0)))
    ) {
      const started = performance.now();
      const anchored = !isBackStagePathOf(state, path);
      const target = n(0) | 0;
      const duration = n(1) | 0;
      // 1.1.141.3 0x55db90 line 716 & 0x5d3d40 line 98: signed delay_time allows negative pre-advance.
      const waitDelay = n(2) | 0;
      const easing = n(3) | 0;
      const endAt = started + Math.max(0, duration + waitDelay);
      if (path[0] === 65 && command === 51 && args.length >= 4) {
        const from = args.length === 5 ? n(4) | 0 : object.x;
        object.horizontalMotion = {
          from,
          duration,
          delay: waitDelay,
          easing,
          started,
          ...(anchored ? {anchored: true} : {}),
        };
        object.x = target;
        (object.intEvents ??= new Map()).set(`ch:${command}`, {
          mode: 0,
          from,
          target,
          duration,
          delay: waitDelay,
          easing,
          started,
          endAt,
          ...(anchored ? {anchored: true} : {}),
        });
        return 0;
      }
      const axis = command === 51 || command === 67 ? 'x' : 'y';
      const scale = command === 67 || command === 68;
      const axisIdx = axis === 'x' ? 0 : 1;
      const previousScale = object.scale ?? ([1000, 1000] as const);
      const event = {
        from: args.length === 5 ? n(4) | 0 : scale ? previousScale[axisIdx] : object[axis],
        started,
        time: {
          duration,
          delay: waitDelay,
          easing: eventEasing(easing),
          fill: 'backwards' as const,
        },
        ...(anchored ? {anchored: true} : {}),
      };
      if (scale) {
        object.scaleEvents = {...object.scaleEvents, [axis]: event};
        object.scale = axisIdx === 0 ? [target, previousScale[1]] : [previousScale[0], target];
      } else {
        object.positionEvents = {...object.positionEvents, [axis]: event};
        object[axis] = target;
      }
      (object.intEvents ??= new Map()).set(`ch:${command}`, {
        mode: 0,
        from: event.from,
        target,
        duration,
        delay: waitDelay,
        easing,
        started,
        endAt,
        ...(anchored ? {anchored: true} : {}),
      });
      return 0;
    }
    if (op === 3 || op === 1 || op === 2 || op === 8 || op === 9) {
      // Native 0x55db90: end/loop/turn replaces any prior one-shot event on the same channel.
      if (command === 51) {
        object.horizontalMotion = undefined;
        if (object.positionEvents) delete object.positionEvents.x;
      } else if (command === 64 && object.positionEvents) delete object.positionEvents.y;
      else if (command === 67 && object.scaleEvents) delete object.scaleEvents.x;
      else if (command === 68 && object.scaleEvents) delete object.scaleEvents.y;
    }
    const getVal = (): number => {
      if (command === 51) return object.x;
      if (command === 64) return object.y;
      if (command === 65) return object.z ?? 0;
      if (command === 66) return object.scaleZ ?? 1000;
      if (command === 67) return (object.scale ?? [1000, 1000])[0];
      if (command === 68) return (object.scale ?? [1000, 1000])[1];
      if (command === 69) return object.rotateX ?? 0;
      if (command === 70) return object.rotateY ?? 0;
      if (command === 71) return object.rotateZ ?? 0;
      if (command === 73) return object.colorProps?.mono ?? 0;
      if (command === 74) return object.colorProps?.reverse ?? 0;
      if (command === 75) return object.colorProps?.bright ?? 0;
      if (command === 76) return object.colorProps?.dark ?? 0;
      if (command === 77) return (object.center ?? [0, 0])[0];
      if (command === 78) return (object.center ?? [0, 0])[1];
      if (command === 79) return object.centerZ ?? 0;
      if (command === 80) return (object.centerRep ?? [0, 0])[0];
      if (command === 81) return (object.centerRep ?? [0, 0])[1];
      if (command === 82) return object.centerRepZ ?? 0;
      if (command === 83) return object.colorProps?.colorRate ?? 0;
      if (command === 84) return object.colorProps?.addR ?? 0;
      if (command === 85) return object.colorProps?.addG ?? 0;
      if (command === 86) return object.colorProps?.addB ?? 0;
      if (command === 87) return object.colorProps?.colorR ?? 0;
      if (command === 88) return object.colorProps?.colorG ?? 0;
      if (command === 89) return object.colorProps?.colorB ?? 0;
      if (command === 90) return object.pattern;
      return 0;
    };
    const setVal = (v: number): void => {
      if (command === 51) object.x = v;
      else if (command === 64) object.y = v;
      else if (command === 65) object.z = v;
      else if (command === 66) object.scaleZ = v;
      else if (command === 67) object.scale = [v, (object.scale ?? [1000, 1000])[1]];
      else if (command === 68) object.scale = [(object.scale ?? [1000, 1000])[0], v];
      else if (command === 69) object.rotateX = v;
      else if (command === 70) object.rotateY = v;
      else if (command === 71) object.rotateZ = v;
      else if (command === 73) (object.colorProps ??= {}).mono = v;
      else if (command === 74) (object.colorProps ??= {}).reverse = v;
      else if (command === 75) (object.colorProps ??= {}).bright = v;
      else if (command === 76) (object.colorProps ??= {}).dark = v;
      else if (command === 77) object.center = [v, (object.center ?? [0, 0])[1]];
      else if (command === 78) object.center = [(object.center ?? [0, 0])[0], v];
      else if (command === 79) object.centerZ = v;
      else if (command === 80) object.centerRep = [v, (object.centerRep ?? [0, 0])[1]];
      else if (command === 81) object.centerRep = [(object.centerRep ?? [0, 0])[0], v];
      else if (command === 82) object.centerRepZ = v;
      else if (command === 83) (object.colorProps ??= {}).colorRate = v;
      else if (command === 84) (object.colorProps ??= {}).addR = v;
      else if (command === 85) (object.colorProps ??= {}).addG = v;
      else if (command === 86) (object.colorProps ??= {}).addB = v;
      else if (command === 87) (object.colorProps ??= {}).colorR = v;
      else if (command === 88) (object.colorProps ??= {}).colorG = v;
      else if (command === 89) (object.colorProps ??= {}).colorB = v;
      else if (command === 90) object.pattern = v;
    };
    return siglusRunObjectIntEvent(
      state,
      object,
      `ch:${command}`,
      op,
      args,
      getVal,
      setVal,
      isBackStagePathOf(state, path),
    );
  }
  if ((command === 54 || command === 63 || command === 110) && path[index + 3] === 2) {
    const axis = command === 54 ? 'x' : command === 63 ? 'y' : 'z';
    const offsets = ((object.positionOffsets ??= {})[axis] ??= []);
    offsets.length = Math.max(0, n(0) | 0);
    if (axis !== 'z') {
      const events = object.offsetEvents?.[axis];
      for (const index of events?.keys() ?? []) if (index >= offsets.length) events?.delete(index);
    }
    return 0;
  }
  if ((command === 54 || command === 63 || command === 110) && path[index + 3] === 8) {
    // x_rep/y_rep/z_rep.clear(start, end[, value]) (0x55d9f0)
    const axis = command === 54 ? 'x' : command === 63 ? 'y' : 'z';
    const offsets = ((object.positionOffsets ??= {})[axis] ??= []);
    const start = Math.max(0, n(0) | 0);
    const end = args.length >= 2 ? Math.min(offsets.length - 1, n(1) | 0) : offsets.length - 1;
    const fill = args.length >= 3 ? n(2) | 0 : 0;
    for (let i = start; i <= end; i++) offsets[i] = fill;
    return 0;
  }
  if (command === 114 && path[index + 3] === 1 && path.length === index + 4) {
    // object.z_rep_eve.resize(n) (0x55a375 -> 0x55dea0)
    const count = Math.max(0, n(0) | 0);
    (object.offsetEventCounts ??= {}).z = count;
    return 0;
  }
  if (command === 114 && path[index + 3] === -1 && path.length === index + 6) {
    const slot = path[index + 4]!;
    if (slot < 0 || slot >= (object.offsetEventCounts?.z ?? Infinity)) return 0;
    const op = path[index + 5]!;
    const zs = ((object.positionOffsets ??= {}).z ??= []);
    return siglusRunObjectIntEvent(
      state,
      object,
      `z_rep:${slot}`,
      op,
      args,
      () => zs[slot] ?? 0,
      (v) => {
        zs[slot] = v;
      },
      isBackStagePathOf(state, path),
    );
  }
  if (command === 112 || command === 113) {
    const axis = command === 112 ? 'x' : 'y';
    const member = path[index + 3];
    if (member === 1) {
      // 1.1.102.1 0x531a80 -> 0x535600 resizes the event list independently
      // of the position offsets that the events animate.
      const count = Math.max(0, n(0) | 0);
      (object.offsetEventCounts ??= {})[axis] = count;
      const events = object.offsetEvents?.[axis];
      for (const index of events?.keys() ?? []) if (index >= count) events?.delete(index);
      return 0;
    }
    if (member !== -1) return undefined;
    const indexInList = path[index + 4]!;
    if (indexInList < 0 || indexInList >= (object.offsetEventCounts?.[axis] ?? Infinity)) return 0;
    const operation = path[index + 5];
    const event = object.offsetEvents?.[axis]?.get(indexInList);
    const remaining = event
      ? Number(event.time.duration ?? 0) +
        Number(event.time.delay ?? 0) -
        (performance.now() - event.started)
      : 0;
    if (operation === 3) {
      object.offsetEvents?.[axis]?.delete(indexInList);
      return 0;
    }
    if (operation === 5) {
      if (!event) return 0;
      if (event.time.iterations === Infinity) return 1;
      if (!event.anchored && isBackStagePathOf(state, path)) {
        return Number(Number(event.time.duration ?? 0) + Number(event.time.delay ?? 0) > 0);
      }
      if (remaining <= 0) {
        object.offsetEvents?.[axis]?.delete(indexInList);
        return 0;
      }
      return 1;
    }
    if (operation === 4 || operation === 10) {
      await state.renderObjects();
      if (!event || event.time.iterations === Infinity) return 0;
      let skipped = 0;
      if (remaining > 0) {
        skipped = state.skipping
          ? operation === 10
            ? 1
            : 0
          : await state.delay(remaining, operation === 10);
      }
      // Native 0x67dd50 / 0x67de41: marks loop_type = -1 when wait finishes or is key-skipped.
      object.offsetEvents?.[axis]?.delete(indexInList);
      return operation === 10 ? Number(Boolean(skipped)) : 0;
    }
    // 1.1.141.3 0x55dea0 -> 0x55db90: 0/7=set/set_real, 1/8=loop/loop_real (0x5d2100), 2/9=turn/turn_real (0x5d2140).
    const anchored = !isBackStagePathOf(state, path);
    if (operation === 1 || operation === 2 || operation === 8 || operation === 9) {
      const events = ((object.offsetEvents ??= {})[axis] ??= new Map());
      const start = n(0) | 0;
      const target = n(1) | 0;
      const duration = n(2) | 0;
      // Raw signed delay, same leaf 0x55db90 as the (already raw) set path.
      const waitDelay = n(3) | 0;
      const easing = eventEasing(n(4) | 0);
      const direction = operation === 2 || operation === 9 ? 'alternate' : 'normal';
      events.set(indexInList, {
        from: start,
        to: target,
        started: performance.now(),
        time: {duration, delay: waitDelay, easing, fill: 'both', iterations: Infinity, direction},
        ...(anchored ? {anchored: true} : {}),
      });
      return 0;
    }
    if (operation !== 0 && operation !== 7) return undefined;
    const offsets = ((object.positionOffsets ??= {})[axis] ??= []);
    const events = ((object.offsetEvents ??= {})[axis] ??= new Map());
    const target = n(0) | 0;
    const duration = n(1) | 0;
    const waitDelay = n(2) | 0;
    const easing = eventEasing(n(3) | 0);
    events.set(indexInList, {
      from: args.length >= 5 ? n(4) | 0 : (offsets[indexInList] ?? 0),
      started: performance.now(),
      time: {duration, delay: waitDelay, easing, fill: 'backwards'},
      ...(anchored ? {anchored: true} : {}),
    });
    offsets[indexInList] = target;
    return 0;
  }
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
  if (command === 72 && path.length === index + 4) {
    const event = path[index + 3];
    if (
      (event === 0 || event === 7) &&
      (args.length === 4 || (args.length === 5 && (named.length === 0 || named[0] === 0)))
    ) {
      const started = performance.now();
      const anchored = !isBackStagePathOf(state, path);
      // Raw signed duration/delay: handler 0x55a67e (table 0x55ca08[72])
      // lea ecx,[esi+0x7a8] -> leaf 0x55db90 stores int32 args unclamped.
      const target = n(0) | 0;
      const duration = n(1) | 0;
      const waitDelay = n(2) | 0;
      const easing = n(3) | 0;
      const from = args.length === 5 ? n(4) | 0 : (object.transparency ?? 255);
      const opacityTuple: NonNullable<DrawObject['opacity']> = [
        target,
        duration,
        waitDelay,
        easing,
        from,
      ];
      if (anchored) (state.anchoredOpacities ??= new WeakSet()).add(opacityTuple);
      object.opacity = opacityTuple;
      object.opacityStarted = started;
      object.opacityElapsed = undefined;
      object.transparency = target;
      (object.intEvents ??= new Map()).set('ch:72', {
        mode: 0,
        from,
        target,
        duration,
        delay: waitDelay,
        easing,
        started,
        endAt: started + duration + waitDelay,
        ...(anchored ? {anchored: true} : {}),
      });
      return 0;
    }
    if (event === 3 || event === 1 || event === 2 || event === 8 || event === 9) {
      // Native 0x55db90: end/loop/turn replaces any prior one-shot opacity event.
      object.opacity = undefined;
      object.opacityStarted = undefined;
      object.opacityElapsed = undefined;
    }
    if (event === 4 || event === 10) {
      await state.renderObjects();
      const animation = object.opacity;
      if (animation && object.opacityStarted !== undefined) {
        const rem = animation[1] + animation[2] - (performance.now() - object.opacityStarted);
        let skipped = 0;
        if (rem > 0) {
          skipped = state.skipping ? (event === 10 ? 1 : 0) : await state.delay(rem, event === 10);
        }
        object.opacity = undefined;
        object.opacityStarted = undefined;
        object.opacityElapsed = undefined;
        if (object.intEvents?.get('ch:72')?.mode === 0) object.intEvents.delete('ch:72');
        return event === 10 ? Number(Boolean(skipped)) : 0;
      }
      return 0;
    }
    return siglusRunObjectIntEvent(
      state,
      object,
      'ch:72',
      event!,
      args,
      () => object.transparency ?? 255,
      (v) => {
        object.transparency = v;
      },
      isBackStagePathOf(state, path),
    );
  }
  if (command === 53) {
    // object.change_file (0x556c2a -> 0x5ec520): reload graphic preserving transform/children
    const name = String(args[0]);
    recordCgSeenOf(state, name);
    object.name = name;
    object.frames = [];
    const pattern = Math.max(0, object.pattern);
    object.frames[pattern] = await state.display.objectGraphic(name, pattern);
    return 0;
  }
  if (command === 115) {
    // object.frame_action_ch (0x55b6d0): resize(1) or channel start(1)/end(2)/start_real(3)
    if (path.length === index + 4 && path[index + 3] === 1) {
      // 0x5618d0 -> 0x5627b0: unsigned count, >0x5b87dd throws (Pillar2 #89).
      const size = siglusResizeCount(n(0), 0x5b87dd, 'object.frame_action_ch');
      object.frameActionChannelCount = size;
      const prefix = frameActionKeyOf(state, path.slice(0, index + 3)) + '.-1.';
      for (const key of new Set([
        ...state.frameActions.keys(),
        ...state.frameActionCounters.keys(),
      ])) {
        if (!key.startsWith(prefix)) continue;
        const ch = Number(key.slice(prefix.length));
        if (ch >= size) {
          state.frameActions.delete(key);
          state.frameActionCounters.delete(key);
        }
      }
      return 0;
    }
    if (path.length === index + 4 && path[index + 3] === 2) {
      // 1.1.141.3 reports allocated channels even when they have no running action (0x56051f).
      return object.frameActionChannelCount ?? 0;
    }
    if (path.length === index + 6 && path[index + 3] === -1) {
      const channel = path[index + 4]!;
      // Native 1.1.141.3 0x5619a0 returns NULL for idx >= count (empty
      // vector included) and caller 0x560440 never reaches the start
      // call 0x560590 on NULL (Pillar2 #436); unresized counts as 0,
      // matching the count query at 0x56051f above.
      if (channel < 0 || channel >= (object.frameActionChannelCount ?? 0)) return 0;
      const faPath = path.slice(0, index + 5);
      const op = path[index + 5];
      if (op === 2) {
        await endFrameActionOf(state, faPath);
        return 0;
      }
      if (op === 4) return isFrameActionEndingOf(state, faPath);
      if (op === 1 || op === 3) {
        await startFrameActionOf(
          state,
          faPath,
          scene,
          n(0),
          String(args[1] ?? ''),
          args.slice(2),
          op === 3,
        );
        return 0;
      }
    }
    return undefined;
  }
  if (command === 52 && path.length === index + 4) {
    const faPath = path.slice(0, index + 3);
    const op = path[index + 3];
    if (op === 1 && args[1] === '$sys_change_mark') {
      object.patternCycle = {
        count: 11,
        duration: 1000,
        started: performance.now(),
        ...(!isBackStagePathOf(state, path) ? {anchored: true} : {}),
      };
      markObjectsDirtyOf(state, path);
      return 0;
    }
    if (op === 2) {
      await endFrameActionOf(state, faPath);
      return 0;
    }
    if (op === 4) return isFrameActionEndingOf(state, faPath);
    if (op === 1 || op === 3) {
      await startFrameActionOf(
        state,
        faPath,
        scene,
        n(0),
        String(args[1] ?? ''),
        args.slice(2),
        op === 3,
      );
      return 0;
    }
    return undefined;
  }
  if (command === 104 && object.text) {
    // Native 1.1.141.3 0x5593a0 case 0x68 (lines 1123-1163):
    // al=2 (4 args): (size, spaceX, spaceY, maxChars) -> colors default to MWND.{MOJI,SHADOW,FUCHI}_COLOR, shadowMode=-1.
    // al=0 (7 args): (size, spaceX, spaceY, maxChars, color, shadowColor, shadowMode) -> outlineColor=MWND.FUCHI_COLOR.
    // al=1 (8 args): (size, spaceX, spaceY, maxChars, color, shadowColor, shadowMode, outlineColor).
    const defaults = parseMwndColors(state.game?.config ?? new Map(), -1);
    object.text.size = n(0);
    if (args.length >= 2) object.text.spaceX = n(1);
    if (args.length >= 3) object.text.spaceY = n(2);
    if (args.length >= 4) object.text.maxChars = n(3);
    object.text.color = args.length >= 5 ? n(4) : defaults.mojiColor;
    object.text.shadowColor = args.length >= 6 ? n(5) : defaults.shadowColor;
    object.text.shadowMode = args.length >= 7 ? n(6) : -1;
    object.text.outlineColor = args.length >= 8 ? n(7) : defaults.fuchiColor;
  } else if (command === 60) {
    // object.clear_button_call (0x55c5d9 -> 0x602590)
    object.buttonCall = undefined;
  } else if (command === 61) {
    // Siglus 1.1.102.1 0x52fba4 -> 0x5ca740 resets the button fields on a live sprite.
    object.button = undefined;
    object.buttonCall = undefined;
    object.buttonState = undefined;
    object.disabled = undefined;
    object.pushKeep = undefined;
    object.alphaTest = undefined;
  } else if (command === 160)
    // 1.1.141.3 0x559c8e: set_clip normalizes clip_use to 0 | 1 (setne cl).
    object.clip = [Number(Boolean(n(0))), n(1) | 0, n(2) | 0, n(3) | 0, n(4) | 0];
  else if (command === 42) {
    // Handler 0x55c39c forms: 1-arg / 2-arg overloads leave the later
    // slots at their zero initializers (arg1=0/arg2=0/arg3=0), NOT the
    // -1 init defaults of leaf 0x602380 — the short forms overwrite
    // action_no/se_no with 0.
    const positional42 = args.length - named.length;
    object.button = {
      id: n(0),
      group: (path[0] === 65 ? 100_000 : 0) + n(1),
      groupNo: n(1) | 0,
      actionNo: positional42 >= 3 ? n(2) | 0 : 0,
      seNo: positional42 >= 4 ? n(3) | 0 : 0,
    };
  }
  // 1.1.141.3: setters 98 (0x55c49e, +0x348) and 175 (0x55c4c5, +0x368) store
  // the raw int argument; getters 119/176 push it back unnormalized.
  else if (command === 175) object.alphaTest = n(0) | 0;
  else if (command === 98) object.pushKeep = n(0) | 0;
  else if (command === 166) object.childSortType = 0;
  else if (command === 167) object.childSortType = 1;
  else if (command === 161) {
    // Native 0x555d2a writes the same enable flag and LTRB bounds as properties 149–153.
    object.sourceClipEnabled = Boolean(n(0));
    object.sourceClipBounds = [n(1) | 0, n(2) | 0, n(3) | 0, n(4) | 0];
  } else if (command === 162 || command === 163) {
    // Native 1.1.141.3 0x5593a0 cases 0xa2 (162) & 0xa3 (163) @ 0x55c61f..0x55c66a:
    // 163 clears object+0x9d8; both apply named arg 0 to bit 0 of object+0x9d8.
    let flags = command === 163 ? 0 : (object.renderFlags ?? 0);
    const positional = args.length - named.length;
    const idx0 = named.indexOf(0);
    if (idx0 >= 0) flags = n(positional + idx0) ? flags | 1 : flags & ~1;
    object.renderFlags = flags;
  } else if (command === 48) {
    // Native JT[48] 0x55972b stores x/y dwords (+0x3b0/+0x3dc) and the 3-arg
    // form also stores z (+0x408 at 0x559782); a z-only change must repaint too.
    const nextX = n(0) | 0;
    const nextY = n(1) | 0;
    const nextZ = args.length >= 3 ? n(2) | 0 : object.z;
    if (object.x !== nextX || object.y !== nextY || object.z !== nextZ) {
      object.x = nextX;
      object.y = nextY;
      object.z = nextZ;
      markObjectsDirtyOf(state, path, object);
    }
  } else if (command === 49) {
    object.scale = [n(0) | 0, n(1) | 0];
    if (args.length >= 3) object.scaleZ = n(2) | 0;
  } else if (command === 50) {
    // object.set_rotate(rx, ry[, rz]) (0x559b23)
    object.rotateX = n(0) | 0;
    object.rotateY = n(1) | 0;
    if (args.length >= 3) object.rotateZ = n(2) | 0;
  } else if (command === 97) {
    object.disabled = true;
    object.buttonState = 'disable';
  } else if (command === 96) {
    object.disabled = false;
    object.buttonState = 'select';
  } else if (command === 95) {
    object.disabled = false;
    object.buttonState = 'normal';
  } else if (path.at(-1) === 0 && args.length === 5) {
    const animation: NonNullable<DrawObject['opacity']> = [n(0), n(1), n(2), n(3), n(4)];
    const anchored = !isBackStagePathOf(state, path);
    if (command === 72) {
      if (anchored) (state.anchoredOpacities ??= new WeakSet()).add(animation);
      object.opacity = animation;
      object.opacityStarted = performance.now();
      object.opacityElapsed = undefined;
    } else {
      if (anchored) (state.anchoredMovements ??= new WeakSet()).add(animation);
      object.movement = animation;
      object.movementStarted = performance.now();
      object.movementElapsed = undefined;
    }
  } else return undefined;
  return 0;
}

export async function siglusRunObjectIntEvent(
  state: SiglusObjectCommandsState,
  object: DrawObject,
  key: string,
  op: number,
  args: readonly Argument[],
  getVal: () => number,
  setVal: (value: number) => void,
  backStage = false,
): Promise<number | undefined> {
  const n = (i: number) => Number(args[i] ?? 0);
  const events = (object.intEvents ??= new Map());
  const clearDomAnim = (): void => {
    if (key === 'ch:51') {
      object.horizontalMotion = undefined;
      if (object.positionEvents) delete object.positionEvents.x;
    } else if (key === 'ch:64' && object.positionEvents) delete object.positionEvents.y;
    else if (key === 'ch:67' && object.scaleEvents) delete object.scaleEvents.x;
    else if (key === 'ch:68' && object.scaleEvents) delete object.scaleEvents.y;
    else if (key === 'ch:72') {
      object.opacity = undefined;
      object.opacityStarted = undefined;
      object.opacityElapsed = undefined;
    }
  };
  if (op === 0 || op === 7) {
    // intevent.set / set_real (0x55db90): (target, time, delay, type[, start]); delay is signed (0x5d3d40).
    const target = n(0) | 0;
    const duration = n(1) | 0;
    const waitDelay = n(2) | 0;
    const easing = n(3) | 0;
    const from = args.length >= 5 ? n(4) | 0 : getVal();
    const now = performance.now();
    setVal(target);
    events.set(key, {
      mode: 0,
      from,
      target,
      duration,
      delay: waitDelay,
      easing,
      started: now,
      endAt: now + Math.max(0, duration + waitDelay),
      ...(!backStage ? {anchored: true} : {}),
    });
    return 0;
  }
  if (op === 1 || op === 8 || op === 2 || op === 9) {
    // intevent.loop / loop_real (0x5d2100, mode=1) & turn / turn_real (0x5d2140, mode=2):
    // (start, end, time, delay, type); preserves base_value (+0x04) rather than overwriting with target.
    const from = n(0) | 0;
    const target = n(1) | 0;
    const duration = n(2) | 0;
    const waitDelay = n(3) | 0;
    const easing = n(4) | 0;
    const now = performance.now();
    events.set(key, {
      mode: op === 1 || op === 8 ? 1 : 2,
      from,
      target,
      duration,
      delay: waitDelay,
      easing,
      started: now,
      endAt: Infinity,
      ...(!backStage ? {anchored: true} : {}),
    });
    return 0;
  }
  if (op === 3) {
    // intevent.end (0x55db90 case 3): marks loop_type=-1 without overwriting base_value (+0x04).
    events.delete(key);
    clearDomAnim();
    return 0;
  }
  if (op === 4 || op === 10) {
    // intevent.wait (4) / wait_key (10) (0x67dd50): only waits/clears one-shot (mode=0) events;
    // wait_key (10) returns 1 when interrupted by skip/key (0x67de37), 0 otherwise.
    await state.renderObjects();
    const ev = events.get(key);
    if (ev && ev.mode === 0) {
      const rem = Math.ceil(ev.endAt - performance.now());
      let skipped = 0;
      if (rem > 0) {
        skipped = state.skipping ? (op === 10 ? 1 : 0) : await state.delay(rem, op === 10);
      }
      events.delete(key);
      clearDomAnim();
      return op === 10 ? Number(Boolean(skipped)) : 0;
    }
    return 0;
  }
  if (op === 5) {
    // intevent.check (0x5590e0)
    const ev = events.get(key);
    if (!ev) return 0;
    if (!ev.anchored && backStage) return Number(ev.mode !== 0 || ev.duration + ev.delay > 0);
    if (ev.mode === 0 && performance.now() >= ev.endAt) {
      events.delete(key);
      clearDomAnim();
      return 0;
    }
    return 1;
  }
  return undefined;
}
