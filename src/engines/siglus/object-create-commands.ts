import type {SiglusOmvPlayback} from '../../video/siglus-omv-playback.js';
import {siglusClockNow, type SiglusClockState} from './clock.js';
import type {SiglusFontSettings} from './configuration.js';
import {clearSiglusObjectFrameActions, type SiglusFrameActionState} from './frame-actions.js';
import {parseMwndColors, type MwndColors} from './mwnd.js';
import {recordSiglusCgSeen, type SiglusNamaeCgTableState} from './namae-cgtable.js';
import {
  copySiglusDrawObject,
  emptyDrawObject,
  pruneExpiredSiglusObjectEvents,
  type DrawObject,
  type Graphic,
  type SiglusEventAnchorSets,
} from './object-events.js';
import {
  siglusMarkObjectsDirty,
  siglusObject,
  siglusStagePath,
  type SiglusObjectPropertiesState,
} from './object-properties.js';
import type {SiglusObjectMediaCommandsState} from './object-media-commands.js';
import {siglusReleaseUnusedObjectMovies, siglusWaitObjectMovie} from './object-media-commands.js';
import {siglusLocalCaptureGraphic, siglusSaveSlot, type SiglusSaveSlotState} from './save-slots.js';
import {formatNumberedStem, type ScriptFontOverride} from './syscom-state.js';
import type {Argument, Value} from './vm.js';

/**
 * Stage-object create/init/free/copy and transform setter commands
 * (`stage.object[-1][id].<command>`) extracted from object-commands.ts
 * (anemoi SiglusEngine.exe 1.1.141.3). The dispatcher in
 * object-commands.ts keeps the branch order, dirty marking and object
 * materialization; these helpers own the create-family semantics.
 *
 * Raw-x86 evidence (objdump -d --x86-asm-syntax=intel, anemoi):
 * - Dispatcher 0x5593a0 jumps through table 0x55ca08 (command index <= 0xc1
 *   checked at 0x559468..0x559476). Verified handlers: init 0x55abc3 ->
 *   0x5f5010(1), free 0x55abd1 -> 0x5f5100(1), init_param 0x55abdf ->
 *   0x5f5730(1), create 0x55abed, create_rect byte color stores at
 *   0x55ace8/0x55acee/0x55acf4/0x55ad27, create_string 0x55ae7a ->
 *   0x5f5100, create_number 0x55af3e -> 0x603940, create_weather 0x55b03c
 *   -> 0x6055c0, create_billboard 0x55b1f1, create_movie 0x55b4af (named
 *   auto_free/real_time/ready_only read at 0x55b415..0x55b551), copy
 *   0x55ba3b -> init(1) 0x5f5010 at 0x55ba3f before source resolve
 *   0x54fb90 at 0x55ba58, set_pos 0x55972b (z store +0x408 at 0x559782),
 *   set_scale 0x559a25, set_rotate 0x559b23, set_center 0x559829,
 *   set_center_rep 0x559927, set_clip 0x559c8e (setne-normalized use flag
 *   at 0x559c9c, bounds +0x648/+0x674/+0x6a0/+0x6cc), set_source_clip
 *   0x559def, render-flag bits 162/163 at 0x55c61f (clear +0x9d8).
 * - Init leaf 0x5f5730: transform block zeroed with -1 holes, scale 1000
 *   at +0x538/+0x564/+0x590 (0x5f5bcd), transparency 255 at +0x7a8/+0x7ac,
 *   mask -1 +0x9b8, tonecurve -1 +0x9bc, rep-list clears 0x600ff0, f[]
 *   0x560c70, button reset 0x602380, GAN clear 0x691ea0. Free leaf
 *   0x5f5100(1): type +0x1ac=0 at 0x5f5120, moji size 12 at 0x5f5131,
 *   MWND colors at 0x5f5171, shadowMode -1 at 0x5f5195.
 *
 * Player-facing helpers are plain functions taking the player (or a
 * plain-object receiver state) as their first argument: the router passes
 * `state as unknown as SiglusObjectCreateCommandsState` directly, and
 * own-property helper overrides on the state (test stubs used through
 * `SiglusPlayer.prototype.*.call(plainObject)`) are honored.
 */

export interface SiglusObjectCreateCommandsDisplay {
  objectGraphic(name: string, pattern: number): Promise<Graphic | undefined>;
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
  presenterNow?(): number;
}

export interface SiglusObjectCreateCommandsState extends SiglusEventAnchorSets {
  game?: {
    config: ReadonlyMap<string, string>;
    saveKey?: string;
  };
  display: SiglusObjectCreateCommandsDisplay;
  objectMovies?: Set<SiglusOmvPlayback>;
  systemCallActive?: boolean;
  systemFont?: ScriptFontOverride;
  scriptFont?: ScriptFontOverride;
  messageFont?: SiglusFontSettings;
  // Optional SiglusPlayer helper overrides, honored only as OWN properties.
  markObjectsDirty?: (path: readonly number[], moved?: DrawObject) => void;
  clearObjectFrameActions?: (objectPath: readonly number[]) => void;
  recordCgSeen?: (name: string) => void;
  object?: (path: readonly number[]) => DrawObject | undefined;
  stagePath?: (path: number[]) => number[];
  copyObject?: (object: DrawObject) => DrawObject;
  pruneExpiredObjectEvents?: (object: DrawObject, now: number) => void;
  saveSlot?: (number: number) => {thumbnail?: string} | undefined;
  resolveFont?: (overrides?: ScriptFontOverride) => SiglusFontSettings;
  storyFont?: () => SiglusFontSettings;
  waitObjectMovie?: (movie: SiglusOmvPlayback, skippable: boolean) => Promise<number>;
  releaseUnusedObjectMovies?: () => void;
}

/** Sentinel: the create/transform helper did not handle this command. */
export const SIGLUS_OBJECT_CREATE_UNHANDLED = Symbol('siglusObjectCreateUnhandled');

export interface SiglusObjectCreateContext {
  page: Map<number, DrawObject>;
  id: number | undefined;
  parent?: DrawObject;
  index: number;
  command: number | undefined;
  path: number[];
  args: readonly Argument[];
  named: readonly number[];
  objectPath: readonly number[];
}

export interface SiglusObjectTransformContext {
  object: DrawObject;
  parent?: DrawObject;
  command: number | undefined;
  path: readonly number[];
  args: readonly Argument[];
  named: readonly number[];
}

function hasOwnFunction(state: object, key: string): boolean {
  return (
    Object.hasOwn(state, key) &&
    typeof (state as unknown as Record<string, unknown>)[key] === 'function'
  );
}

function markObjectsDirtyOf(
  state: SiglusObjectCreateCommandsState,
  path: readonly number[],
  moved?: DrawObject,
): void {
  if (hasOwnFunction(state, 'markObjectsDirty')) state.markObjectsDirty!(path, moved);
  else siglusMarkObjectsDirty(state as unknown as SiglusObjectPropertiesState, path, moved);
}

function clearObjectFrameActionsOf(
  state: SiglusObjectCreateCommandsState,
  objectPath: readonly number[],
): void {
  if (hasOwnFunction(state, 'clearObjectFrameActions')) state.clearObjectFrameActions!(objectPath);
  else clearSiglusObjectFrameActions(state as unknown as SiglusFrameActionState, objectPath);
}

function recordCgSeenOf(state: SiglusObjectCreateCommandsState, name: string): void {
  if (hasOwnFunction(state, 'recordCgSeen')) state.recordCgSeen!(name);
  else recordSiglusCgSeen(state as unknown as SiglusNamaeCgTableState, name);
}

function objectOf(
  state: SiglusObjectCreateCommandsState,
  path: readonly number[],
): DrawObject | undefined {
  return hasOwnFunction(state, 'object')
    ? state.object!(path)
    : siglusObject(state as unknown as SiglusObjectPropertiesState, path);
}

function stagePathOf(state: SiglusObjectCreateCommandsState, path: number[]): number[] {
  return hasOwnFunction(state, 'stagePath') ? state.stagePath!(path) : siglusStagePath(path);
}

function copyObjectOf(state: SiglusObjectCreateCommandsState, object: DrawObject): DrawObject {
  return hasOwnFunction(state, 'copyObject')
    ? state.copyObject!(object)
    : copySiglusDrawObject(state, object);
}

function pruneExpiredObjectEventsOf(
  state: SiglusObjectCreateCommandsState,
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
  state: SiglusObjectCreateCommandsState,
  slot: number,
): SiglusObjectCommandsSave | undefined {
  if (hasOwnFunction(state, 'saveSlot')) return state.saveSlot!(slot);
  return siglusSaveSlot(
    state as unknown as SiglusSaveSlotState<SiglusObjectCommandsSave, unknown>,
    slot,
  );
}

function localCaptureGraphicOf(
  state: SiglusObjectCreateCommandsState,
  name: string,
): Promise<Graphic | undefined> {
  return siglusLocalCaptureGraphic(
    state as unknown as SiglusSaveSlotState<SiglusObjectCommandsSave, unknown>,
    name,
  );
}

export function siglusResolveFont(
  state: SiglusObjectCreateCommandsState,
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

export function siglusStoryFont(state: SiglusObjectCreateCommandsState): SiglusFontSettings {
  return siglusResolveFont(state, state.scriptFont);
}

function resolveFontOf(
  state: SiglusObjectCreateCommandsState,
  overrides?: ScriptFontOverride,
): SiglusFontSettings {
  return hasOwnFunction(state, 'resolveFont')
    ? state.resolveFont!(overrides)
    : siglusResolveFont(state, overrides);
}

function storyFontOf(state: SiglusObjectCreateCommandsState): SiglusFontSettings {
  return hasOwnFunction(state, 'storyFont') ? state.storyFont!() : siglusStoryFont(state);
}

function waitObjectMovieOf(
  state: SiglusObjectCreateCommandsState,
  movie: SiglusOmvPlayback,
  skippable: boolean,
): Promise<number> {
  return hasOwnFunction(state, 'waitObjectMovie')
    ? state.waitObjectMovie!(movie, skippable)
    : siglusWaitObjectMovie(state as unknown as SiglusObjectMediaCommandsState, movie, skippable);
}

function releaseUnusedObjectMoviesOf(state: SiglusObjectCreateCommandsState): void {
  if (hasOwnFunction(state, 'releaseUnusedObjectMovies')) state.releaseUnusedObjectMovies!();
  else siglusReleaseUnusedObjectMovies(state as unknown as SiglusObjectMediaCommandsState);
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
  object.emote = undefined;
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

async function siglusObjectCreateCommandBody(
  state: SiglusObjectCreateCommandsState,
  ctx: SiglusObjectCreateContext,
): Promise<Value | undefined | typeof SIGLUS_OBJECT_CREATE_UNHANDLED> {
  const {page, id, command, path, args, named, objectPath} = ctx;
  const n = (index: number) => Number(args[index] ?? 0);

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
    if (existing) {
      const movie = existing.movie;
      siglusFreeObjectResource(existing, parseMwndColors(state.game?.config ?? new Map(), -1));
      // Native 0x5f5460(0) releases the movie handle (+0x15f0) with the
      // resource block; run the release sweep so the now-unreferenced
      // playback is closed and dropped from the live set.
      if (movie) releaseUnusedObjectMoviesOf(state);
    }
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
    // Native 0x55ba3b runs init(1) on the target (0x55ba3f) BEFORE resolving
    // the source (0x54fb90 at 0x55ba58), so a self-copy copies the just-reset
    // empty object onto itself; the TS slot is dropped like the empty result.
    if (object && object !== page.get(id!)) {
      const copy = copyObjectOf(state, object);
      const now = siglusClockNow(state as unknown as SiglusClockState, path[0] === 65);
      pruneExpiredObjectEventsOf(state, copy, now);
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
    // Native JT[116] 0x55b259: init(1) 0x5f5010, thumbnail load 0x5fa910 on
    // arg0, then the shared tail at 0x55b34c stores visible from arg1
    // (`cmp [eax+0x16c],0` / setne at 0x55b357..0x55b360) whether or not a
    // thumbnail frame loaded; x/y come from arg2/arg3 (0x55b287..0x55b2a5).
    clearObjectFrameActionsOf(state, objectPath);
    const save = saveSlotOf(state, n(0));
    const thumbnail = save?.thumbnail;
    const frames = thumbnail ? [await state.display.savedThumbnail(thumbnail)] : [];
    page.set(id!, {
      type: 10,
      name: '',
      frames,
      x: n(2) | 0,
      y: n(3) | 0,
      visible: args.length >= 2 ? Boolean(n(1)) : false,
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
      x: n(2) | 0,
      y: n(3) | 0,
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
      weather: {
        mode: 0,
        params: {},
        started: siglusClockNow(state as unknown as SiglusClockState, path[0] === 65),
      },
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
    // The disp/x/y tail stores the same int32 arg dwords as the rect coords.
    const x = args.length >= 11 ? n(9) | 0 : 0;
    const y = args.length >= 11 ? n(10) | 0 : 0;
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
  return SIGLUS_OBJECT_CREATE_UNHANDLED;
}

/**
 * Every create/init/copy branch replaces or drops the old slot subtree
 * after its own init(1) reset (0x5f5010 recursion releases child movie
 * handles through 0x5f5460); run the shared unused-playback sweep once
 * on exit so replaced/deleted descendant movies close instead of
 * continuing to decode after their owner is gone.
 */
export async function siglusObjectCreateCommand(
  state: SiglusObjectCreateCommandsState,
  ctx: SiglusObjectCreateContext,
): Promise<Value | undefined | typeof SIGLUS_OBJECT_CREATE_UNHANDLED> {
  try {
    return await siglusObjectCreateCommandBody(state, ctx);
  } finally {
    releaseUnusedObjectMoviesOf(state);
  }
}

export function siglusObjectCenterCommand(
  object: DrawObject,
  command: number | undefined,
  args: readonly Argument[],
): number | typeof SIGLUS_OBJECT_CREATE_UNHANDLED {
  const n = (index: number) => Number(args[index] ?? 0);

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
  return SIGLUS_OBJECT_CREATE_UNHANDLED;
}

export function siglusObjectTransformCommand(
  state: SiglusObjectCreateCommandsState,
  ctx: SiglusObjectTransformContext,
): number | typeof SIGLUS_OBJECT_CREATE_UNHANDLED {
  const {object, parent, command, path, args, named} = ctx;
  const n = (index: number) => Number(args[index] ?? 0);
  if (command === 160)
    // 1.1.141.3 0x559c8e: set_clip normalizes clip_use to 0 | 1 (setne cl).
    object.clip = [Number(Boolean(n(0))), n(1) | 0, n(2) | 0, n(3) | 0, n(4) | 0];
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
      const reorder = parent?.childSortType === 1 && (object.z ?? 0) !== (nextZ ?? 0);
      object.x = nextX;
      object.y = nextY;
      object.z = nextZ;
      markObjectsDirtyOf(state, path, reorder ? undefined : object);
    }
  } else if (command === 49) {
    object.scale = [n(0) | 0, n(1) | 0];
    if (args.length >= 3) object.scaleZ = n(2) | 0;
  } else if (command === 50) {
    // object.set_rotate(rx, ry[, rz]) (0x559b23)
    object.rotateX = n(0) | 0;
    object.rotateY = n(1) | 0;
    if (args.length >= 3) object.rotateZ = n(2) | 0;
  } else return SIGLUS_OBJECT_CREATE_UNHANDLED;
  return 0;
}
