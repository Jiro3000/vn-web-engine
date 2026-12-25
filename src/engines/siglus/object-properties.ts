import {canPatchSprite, emptyDrawObject, type DrawObject} from './object-events.js';
import {siglusEmoteRepX, siglusEmoteRepY} from './object-media-commands.js';
import {siglusCgFlagCount, siglusMaskCnt, siglusNamaeKey} from './namae-cgtable.js';
import {siglusEffectProperty, type SiglusScreenEffectState} from './screen-effects.js';
import {INTLIST_BIT_WIDTH, SCREEN_PROP_TO_EFFECT, configIntPrefix} from './syscom-state.js';
import {parseSiglusFlagCounts, type Value} from './vm.js';
import {evalSiglusWorldValue, type SiglusWorld} from './world-state.js';

/**
 * Stage/EXCALL object addressing and `property()` read/write sub-handlers,
 * extracted from SiglusPlayer (anemoi SiglusEngine.exe 1.1.141.3).
 *
 * Raw-x86 evidence (objdump -d, intel syntax, anemoi):
 * - Intlist bit views: dispatcher 0x55d587 maps members 3/4/5/7/6 to widths
 *   1/2/4/8/16 (edx=1 at 0x55d597, 2 at 0x55d5b9, 4 at 0x55d5db, 8 at
 *   0x55d5fd, 0x10 at 0x55d61f) calling dispatcher 0x55d3d0, whose width jump
 *   table (index width-1 via 0x55d918/0x55d8fc at 0x55d441..0x55d448) selects
 *   get leaves 0x5d2ea0/0x5d3060/0x5d3230/0x5d3410/0x5d35f0 and set leaves
 *   0x5d2430/0x5d2620/0x5d2840/0x5d2a60/0x5d2c80. Get leaves form bitPos=idx*w
 *   in int32 (`lea`/`shl` at 0x5d3092/0x5d3262/0x5d3442/0x5d3622), test its sign
 *   (`js` at 0x5d2ed4/0x5d3097/0x5d326b/0x5d344b/0x5d3627), bounds-check
 *   wordIdx=bitPos>>5 against the word count with signed `jle`, then
 *   `sar eax,cl` + mask (`and 1` 0x5d2ef5, `and 3` 0x5d30be, `and 0xf`
 *   0x5d3292, `movzx eax,al` 0x5d3472, `movzx eax,ax` 0x5d364e). Set leaves
 *   store `(value<<shift) & (mask<<shift) | (cur & ~(mask<<shift))`
 *   (e.g. width 4: `shl eax,cl` 0x5d28ca, `shl edx,cl` 0x5d28cc,
 *   `and eax,edx` 0x5d28d4) after the same sign/bounds tests (`js` 0x5d2893,
 *   `jle` 0x5d28be). The JS helpers below mirror this with Math.imul so the
 *   multiply wraps in int32 exactly like the native `lea`/`shl`.
 * - Bound element leaves: int 0x560da0 (`js` 0x560de7, count `sar 2` +
 *   `cmp/jle` 0x560dfa..0x560dfc) and str 0x5610b0 (`js` 0x5610f5, count
 *   `sar 3`/`imul 0xaaaaaaab` + `jle` 0x561107..0x561112) return NULL outside
 *   [0, size): int getters push 0, setters store nothing; str getters push ''.
 *   The 106/107 strlists are pre-sized to 702 (`get_size` at 0x55e0c0:
 *   (end-begin)>>3 * 0xaaaaaaab in dispatcher 0x55dfe0).
 * - Stage object properties: dispatcher jump table 0x55ca08 (index <= 0xc1
 *   checked at 0x559468..0x559476 `jmp [4*edx+0x55ca08]`). Handlers verified
 *   against the JS branches below include visible +0x36c setne boolean
 *   (0x559528/0x559556), pattern +0x374 via setter 0x5ff2c0 storing the raw
 *   dword at 0x5ff37a, layer +0x3a0 (0x5595fe), x +0x3b0 (0x559632),
 *   y +0x3dc (0x559666), z +0x408 (0x55969a), world +0x3a4 (0x559596),
 *   order +0x39c (0x5595ca), center_x/y +0x434/+0x460 (0x55978d/0x5597c1),
 *   center_z +0x48c (0x5597f5), center_rep_x/y/z +0x4b8/+0x4e4/+0x510
 *   (0x55988b/0x5598bf/0x5598f3), scale_x/y/z +0x53c/+0x568/+0x594
 *   (0x559989/0x5599bd/0x5599f1), rotate_x/y/z +0x5c0/+0x5ec/+0x618
 *   (0x559a87/0x559abb/0x559aef), clip_use +0x640 setne (0x559b85/0x559bb0)
 *   with clip rect +0x648/+0x674/+0x6a0/+0x6cc raw dwords (0x559bbe..),
 *   source_clip +0x6f4 setne (0x559ce6/0x559d11) and bounds
 *   +0x6fc/+0x728/+0x754/+0x780 raw (0x559d1f..0x559dbb), transparency +0x7ac
 *   via clamp setter 0x558ad0 (js->0 at 0x558ad8, cmovg 0xff at 0x558aef),
 *   color fields via clamp setters 0x558b00..0x558ce0 ([0,255] js/cmovg,
 *   e.g. color_rate +0x90c via 0x558c50 called at 0x55a039), blend +0x9d4 via
 *   setter 0x558d10 (dword arg at 0x558d13, clamp 4 with cmovg at
 *   0x558d28..0x558d32), mask +0x9b8 raw (0x55a0e2), tonecurve_no +0x9bc raw
 *   (0x55a116), light_no +0x9c0 raw (0x55a22a), fog_use +0x9c4 setne
 *   (0x55a25e), culling +0x9c8 setne (0x55a14a), alpha_test +0x9cc setne
 *   (0x55a183), alpha_blend +0x9d0 setne (0x55a1bc), emote_rep_x/y
 *   +0x294/+0x298 raw (0x55c83e/0x55c872), wipe_copy +0x1b0 setne (0x55947d),
 *   wipe_erase +0x1b4 setne (0x5594b6), click_disable +0x1b8 setne (0x5594ef),
 *   x_rep/y_rep lists at +0x9dc/+0xa98 via leaf 0x55d9f0 (0x5596ce/0x5596ed),
 *   tr_rep list at +0xc10 via 0x55d9f0 (0x559e7c), and object.f intlist at
 *   +0xccc via dispatcher 0x55d3d0 (0x55ab9e).
 *
 * Player-facing helpers are plain functions taking the player (or a
 * plain-object receiver state) as their first argument: SiglusPlayer
 * passes `this as unknown as SiglusObjectPropertiesState` directly, and
 * own-property helper overrides on the state (test stubs used through
 * `SiglusPlayer.prototype.*.call(plainObject)`) are honored, otherwise the
 * shared leaves run directly without prototype-only helper methods.
 */

export interface SiglusObjectAddress {
  page: Map<number, DrawObject>;
  index: number;
  parent?: DrawObject;
  missingParent?: boolean;
}

export interface SiglusObjectPropertiesState {
  game: {
    config: ReadonlyMap<string, string>;
    saveKey: string;
    pack: {propertyNames: readonly string[]};
  };
  display: {
    offsetMessageButton(
      window: number,
      id: number,
      axis: 'x' | 'y',
      value: number,
      timing?: KeyframeAnimationOptions,
      kind?: 'pos' | 'rep',
    ): void;
    setMessageButtonProperty(
      window: number,
      id: number,
      prop: 0 | 1 | 3 | 4,
      value?: number,
    ): number;
    setObjectMaskOffset(slot: number, axis: 'x' | 'y', value: number): number;
    getObjectMaskOffset(slot: number, axis: 'x' | 'y'): number;
  };
  objects: [Map<number, DrawObject>, Map<number, DrawObject>];
  messageObjects: Map<number, Map<number, DrawObject>>;
  backMessageObjects?: Map<number, Map<number, DrawObject>>;
  messageFaces: Map<number, Map<number, DrawObject>>;
  messageButtonOffsets: Map<string, number[]>;
  systemObjects?: Map<number, DrawObject>;
  systemBackObjects?: Map<number, DrawObject>;
  systemFrontObjects?: Map<number, DrawObject>;
  systemFrontObjectsDirty?: boolean;
  systemObjectsDirty?: boolean;
  systemObjectMoves?: Set<DrawObject>;
  objectsDirty?: boolean;
  objectMoves?: Set<DrawObject>;
  messageObjectsDirty?: boolean;
  excallAllocated?: boolean;
  excallFlags: Map<number, number>;
  excallFlagSize?: number;
  systemCallActive?: boolean;
  systemCallDepth?: number;
  mainFrameActionDepth?: number;
  btnSelItemsByPage?: Map<number, {name: string; objects?: Map<number, DrawObject>}[]>;
  worldsByPage?: Map<number, SiglusWorld[]>;
  namaeValues: Map<number, string>;
  cgFlags: Map<number, number>;
  system: Map<number, number>;
  galleryFlags: Map<number, number>;
  globalFlagCount?: number;
  groupProps: Map<string, number>;
  castAnchors: Map<string, Value>;
  stageProperties: Map<string, Value>;
  unhandledProperties: Map<string, {count: number; scene: string; line: number}>;
  usesLegacyIncludes?: boolean;
  auditObserve?: {properties: Set<string>};
  vm?: {currentPosition?: () => {scene: string; line: number} | undefined};
  joypad?: {
    state(index: number, command: number): number | undefined;
    axisValue(selector: number, operation: number): number | undefined;
    triggerValue(selector: number, operation: number): number | undefined;
  };
  // Optional SiglusPlayer helper overrides, honored only as OWN properties
  // (plain-object `.call()` receivers and test mocks); prototype wrappers
  // delegate to the same leaves used here, so real players never own them.
  objectAddress?: (path: readonly number[]) => SiglusObjectAddress | undefined;
  stagePath?: (path: number[]) => number[];
  modalFrontObjects?: Map<number, DrawObject>;
  markObjectsDirty?: (path: readonly number[], moved?: DrawObject) => void;
  invalidateMainObjects?: () => void;
  messageButtonList?: (path: readonly number[]) => number[] | undefined;
  updateMessageButton?: (
    path: readonly number[],
    list: readonly number[],
    timing?: KeyframeAnimationOptions,
  ) => void;
  effectProperty?: (key: string, prop: number, value?: Value) => number;
  evalWorldValue?: (world: SiglusWorld, chan: number) => number;
  cgFlagCount?: () => number;
  maskCnt?: () => number;
  namaeKey?: (root: number, id: number) => number;
  excallFlagCount?: () => number;
  persistGalleryFlags?: () => void;
  recordUnhandled?: (
    bucket: Map<string, {count: number; scene: string; line: number}>,
    path: readonly number[],
    scene?: string,
    line?: number,
  ) => void;
  normalizePathKey?: (path: readonly number[]) => string;
}

function hasOwnFunction(state: object, key: string): boolean {
  return (
    Object.hasOwn(state, key) &&
    typeof (state as unknown as Record<string, unknown>)[key] === 'function'
  );
}

function objectAddressOf(
  state: SiglusObjectPropertiesState,
  path: readonly number[],
): SiglusObjectAddress | undefined {
  return hasOwnFunction(state, 'objectAddress')
    ? state.objectAddress!(path)
    : siglusObjectAddress(state, path);
}

function stagePathOf(state: SiglusObjectPropertiesState, path: number[]): number[] {
  return hasOwnFunction(state, 'stagePath') ? state.stagePath!(path) : siglusStagePath(path);
}

function modalFrontObjectsOf(
  state: SiglusObjectPropertiesState,
): Map<number, DrawObject> | undefined {
  if (Object.hasOwn(state, 'modalFrontObjects')) return state.modalFrontObjects;
  return siglusModalFrontObjects(state);
}

function markObjectsDirtyOf(
  state: SiglusObjectPropertiesState,
  path: readonly number[],
  moved?: DrawObject,
): void {
  if (hasOwnFunction(state, 'markObjectsDirty')) state.markObjectsDirty!(path, moved);
  else siglusMarkObjectsDirty(state, path, moved);
}

function invalidateMainObjectsOf(state: SiglusObjectPropertiesState): void {
  if (hasOwnFunction(state, 'invalidateMainObjects')) state.invalidateMainObjects!();
  else siglusInvalidateMainObjects(state);
}

function messageButtonListOf(
  state: SiglusObjectPropertiesState,
  path: readonly number[],
): number[] | undefined {
  return hasOwnFunction(state, 'messageButtonList')
    ? state.messageButtonList!(path)
    : siglusMessageButtonList(state, path);
}

function updateMessageButtonOf(
  state: SiglusObjectPropertiesState,
  path: readonly number[],
  list: readonly number[],
  timing?: KeyframeAnimationOptions,
): void {
  if (hasOwnFunction(state, 'updateMessageButton')) state.updateMessageButton!(path, list, timing);
  else siglusUpdateMessageButton(state, path, list, timing);
}

function effectPropertyOf(
  state: SiglusObjectPropertiesState,
  key: string,
  prop: number,
  value?: Value,
): number {
  return hasOwnFunction(state, 'effectProperty')
    ? state.effectProperty!(key, prop, value)
    : siglusEffectProperty(state as unknown as SiglusScreenEffectState, key, prop, value);
}

function evalWorldValueOf(
  state: SiglusObjectPropertiesState,
  world: SiglusWorld,
  chan: number,
): number {
  return hasOwnFunction(state, 'evalWorldValue')
    ? state.evalWorldValue!(world, chan)
    : evalSiglusWorldValue(world, chan);
}

function cgFlagCountOf(state: SiglusObjectPropertiesState): number {
  return hasOwnFunction(state, 'cgFlagCount')
    ? state.cgFlagCount!()
    : siglusCgFlagCount(state.game?.config);
}

function maskCntOf(state: SiglusObjectPropertiesState): number {
  return hasOwnFunction(state, 'maskCnt') ? state.maskCnt!() : siglusMaskCnt(state.game?.config);
}

function namaeKeyOf(state: SiglusObjectPropertiesState, root: number, id: number): number {
  return hasOwnFunction(state, 'namaeKey') ? state.namaeKey!(root, id) : siglusNamaeKey(root, id);
}

function excallFlagCountOf(state: SiglusObjectPropertiesState): number {
  if (hasOwnFunction(state, 'excallFlagCount')) return state.excallFlagCount!();
  if (state.excallFlagSize !== undefined) return state.excallFlagSize;
  // Player excallFlagCount(): excallFlagSize ?? defaultFlagCount('FLAG.CNT')
  // (preset 1000, validator [0, 10000] at 0x6963e0/0x69d47c..0x69d498).
  const parsed = configIntPrefix(state.game?.config?.get('FLAG.CNT'), 1000);
  return parsed >= 0 && parsed <= 10000 ? parsed : 1000;
}

function globalFlagCountOf(state: SiglusObjectPropertiesState): number {
  if (typeof state.globalFlagCount === 'number') return state.globalFlagCount;
  return parseSiglusFlagCounts(state.game?.config).globalFlag;
}

function persistGalleryFlagsOf(state: SiglusObjectPropertiesState): void {
  if (hasOwnFunction(state, 'persistGalleryFlags')) state.persistGalleryFlags!();
  else siglusPersistGalleryFlags(state);
}

function normalizePathKeyOf(state: SiglusObjectPropertiesState, path: readonly number[]): string {
  return hasOwnFunction(state, 'normalizePathKey')
    ? state.normalizePathKey!(path)
    : siglusNormalizePathKey(path);
}

function recordUnhandledOf(state: SiglusObjectPropertiesState, path: readonly number[]): void {
  const bucket = (state.unhandledProperties ??= new Map());
  if (hasOwnFunction(state, 'recordUnhandled')) {
    state.recordUnhandled!(bucket, path);
    return;
  }
  const key = normalizePathKeyOf(state, path);
  const existing = bucket.get(key);
  if (existing) {
    existing.count++;
    return;
  }
  if (bucket.size >= 256) return;
  const pos = state.vm?.currentPosition?.();
  bucket.set(key, {count: 1, scene: pos?.scene ?? '', line: pos?.line ?? -1});
}

export function siglusNormalizePathKey(path: readonly number[]): string {
  const out: string[] = [];
  for (let i = 0; i < path.length; i++) {
    out.push(i > 0 && path[i - 1] === -1 ? '*' : String(path[i]));
  }
  return out.join('.');
}

export function siglusIsBuiltinPropertyRoot(root: number | undefined): boolean {
  if (root === undefined || root < 0 || root >= 0x10000) return false;
  if (root >= 23 && root <= 35) return false;
  if (root === 83 || root === 106 || root === 107 || root === 108) return false;
  return true;
}

export function siglusStagePath(path: number[]): number[] {
  if (path[0] === 65) {
    if (path[1] === -1) {
      const index = path[2]!;
      const rest = path.slice(3);
      if (index === 0) {
        if (rest[0] === 0 && rest[1] === -1) {
          if (rest[2] === 0) return [37, ...rest.slice(3)];
          if (rest[2] === 1) return [38, ...rest.slice(3)];
        }
        if (rest[0] === 1) return [38, ...rest.slice(1)];
        if (rest[0] === 2) return [37, ...rest.slice(1)];
        // 1.1.141.3 0x54d0cc & 0x54d102: excall[0] routes f[] (7 -> [0xae1a50]+0x398 = F, root 30) and counter[] (6) to story state.
        if (rest[0] === 6) return [40, ...rest.slice(1)];
        if (rest[0] === 7) return [30, ...rest.slice(1)];
        return [65, ...rest];
      }
      return siglusStagePath([65, ...rest]);
    }
    if (path[1] === 0 && path[2] === -1) {
      if (path[3] === 0) return [65, 2, ...path.slice(4)];
      if (path[3] === 1) return [65, 1, ...path.slice(4)];
    }
    return path;
  }
  if (path[0] !== 49 || path[1] !== -1) return path;
  if (path[2] === 0) return [37, ...path.slice(3)];
  if (path[2] === 1) return [38, ...path.slice(3)];
  return path;
}

export function siglusModalFrontObjects(
  state: SiglusObjectPropertiesState,
): Map<number, DrawObject> | undefined {
  if (!state.excallAllocated && state.mainFrameActionDepth !== state.systemCallDepth)
    return state.systemFrontObjects;
}

export function siglusObjectAddress(
  state: SiglusObjectPropertiesState,
  path: readonly number[],
): SiglusObjectAddress | undefined {
  let page: Map<number, DrawObject>;
  let index: number;
  if (path[0] === 65 && (path[1] === 1 || path[1] === 2) && path[2] === 2) {
    if (!state.excallAllocated && !state.systemCallActive && !state.systemObjects) return;
    if (path[1] === 1) page = state.systemObjects ??= new Map();
    else page = state.systemBackObjects ??= new Map();
    index = 3;
  } else if (
    (path[0] === 37 || path[0] === 38 || path[0] === 651 || path[0] === 652) &&
    path[1] === 5 &&
    path[2] === -1 &&
    path[4] === 0
  ) {
    // Native stage member 5 is btnselitem_list (+0x4cc, receiver
    // 0x5556e0; error string tagged "(btnselitem)" at 0xa50e6c) —
    // separate from world_list (member 8, +0x6d4). Element 0 delegates
    // to the object receiver on item+0xa0 (0x55576d). Pages 651/652 are
    // the EXCALL stage owners (0x54d195/0x54d1c7 -> 0x566580 member 5),
    // mirroring the EXCALL world pages in siglusWorldCommand.
    const item = state.btnSelItemsByPage?.get(path[0])?.[path[3]!];
    if (!item) return {page: new Map(), index: 5, missingParent: true};
    page = item.objects ??= new Map();
    index = 5;
  } else if ((path[0] === 37 || path[0] === 38) && path[1] === 2) {
    page = path[0] === 37 ? state.objects[1]! : (modalFrontObjectsOf(state) ?? state.objects[0]!);
    index = 2;
  } else if (
    (path[0] === 38 || (path[0] === 37 && path[4] === 30)) &&
    path[1] === 3 &&
    path[2] === -1 &&
    (path[4] === 30 || path[4] === 53)
  ) {
    const window = path[3]!;
    const front = path[4] === 30 ? state.messageObjects : state.messageFaces;
    const windows = path[0] === 37 ? (state.backMessageObjects ??= new Map()) : front;
    page = windows.get(window) ?? new Map();
    windows.set(window, page);
    index = 5;
  } else return;
  let parent: DrawObject | undefined;
  while (path[index] === -1 && path[index + 2] === 93) {
    const id = path[index + 1]!;
    // Native child lookup 0x55ce70 rejects negative ids before the vector
    // bound check (`js` at 0x55cea3; SSR 0x558160 `js` at 0x558194), so a
    // negative id never resolves or materializes a nested child.
    if (id < 0) return {page, index, missingParent: true};
    parent = page.get(id);
    if (!parent && path[index + 3] === 4 && path.length === index + 4) {
      parent = emptyDrawObject();
      page.set(id, parent);
    }
    if (!parent) return {page, index, missingParent: true};
    page = parent.children ??= new Map();
    index += 3;
  }
  if (path[index] === -1 && path[index + 1] !== undefined && path[index + 1]! < 0) {
    // The final objectlist element resolves through the same signed lookup.
    return {page, index, missingParent: true};
  }
  return {page, index, parent};
}

export function siglusMarkObjectsDirty(
  state: SiglusObjectPropertiesState,
  [root, member]: readonly number[],
  moved?: DrawObject,
): void {
  if (root === 38 && member === 3) state.messageObjectsDirty = true;
  else if (root === 38 && modalFrontObjectsOf(state)) state.systemFrontObjectsDirty = true;
  else if (root === 38) {
    if (!moved) state.objectMoves = undefined;
    else if (!state.objectsDirty) state.objectMoves = new Set([moved]);
    else state.objectMoves?.add(moved);
    state.objectsDirty = true;
  }
  if (root === 65 && member === 1) {
    if (!moved) state.systemObjectMoves = undefined;
    else if (!state.systemObjectsDirty) state.systemObjectMoves = new Set([moved]);
    else state.systemObjectMoves?.add(moved);
    state.systemObjectsDirty = true;
  }
}

export function siglusInvalidateMainObjects(state: SiglusObjectPropertiesState): void {
  state.objectMoves = undefined;
  state.objectsDirty = true;
}

export function siglusMessageButtonList(
  state: SiglusObjectPropertiesState,
  path: readonly number[],
): number[] | undefined {
  const [root, windows, windowArray, window, buttons, buttonArray, button, axis] = path;
  if (
    root !== 38 ||
    windows !== 3 ||
    windowArray !== -1 ||
    buttons !== 32 ||
    buttonArray !== -1 ||
    (axis !== 54 && axis !== 63)
  )
    return;
  const key = `${window}.${button}.${axis}`;
  let list = (state.messageButtonOffsets ??= new Map()).get(key);
  if (!list) (state.messageButtonOffsets ??= new Map()).set(key, (list = []));
  return list;
}

export function siglusUpdateMessageButton(
  state: SiglusObjectPropertiesState,
  path: readonly number[],
  list: readonly number[],
  timing?: KeyframeAnimationOptions,
): void {
  state.display.offsetMessageButton(
    path[3]!,
    path[6]!,
    path[7] === 54 ? 'x' : 'y',
    list.reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0),
    timing,
    'rep',
  );
}

export function siglusObject(
  state: SiglusObjectPropertiesState,
  path: readonly number[],
): DrawObject | undefined {
  if (
    path.length === 7 &&
    path[0] === 38 &&
    path[1] === 3 &&
    path[2] === -1 &&
    path[4] === 32 &&
    path[5] === -1
  ) {
    const read = (prop: 0 | 1 | 3 | 4) =>
      state.display.setMessageButtonProperty(path[3]!, path[6]!, prop);
    return {
      ...emptyDrawObject(),
      visible: Boolean(read(0)),
      pattern: read(1),
      x: read(3),
      y: read(4),
    };
  }
  const address = objectAddressOf(state, path);
  if (!address || address.missingParent) return undefined;
  return address.page.get(path[address.index + 1]!);
}

export function siglusProperty(
  state: SiglusObjectPropertiesState,
  path: number[],
  value?: Value,
): Value | undefined {
  const root = path[0];
  if (state.auditObserve && root !== undefined && root >= 0 && root < 0x10000) {
    state.auditObserve.properties.add(normalizePathKeyOf(state, path));
  }
  // Call locals, story integers/strings and modern includes are owned by the VM.
  if (
    root === undefined ||
    root === 83 ||
    (root >= 25 && root <= 30) ||
    root === 34 ||
    root === 35 ||
    (root >= 0x10000 && !state.usesLegacyIncludes)
  )
    return undefined;
  // Native VM property reads/writes call the global dispatcher 0x54fc20
  // directly (0x67ec38 `call 0x54fc20`), so joypad paths route through the
  // same root-188 handler (0x550875 -> 0x5534c0 axis / 0x553580 trigger /
  // 0x552ff0 indexed input receiver) as commands.
  if (root === 188 && state.joypad) {
    if (path.length === 3) {
      const member = path[1]!;
      if (member >= 1 && member <= 4) {
        const result =
          member <= 2
            ? state.joypad.axisValue(member - 1, path[2]!)
            : state.joypad.triggerValue(member - 3, path[2]!);
        return result ?? 0;
      }
    }
    if (path.length === 5 && path[1] === 0 && path[2] === -1) {
      return state.joypad.state(path[3]!, path[4]!) ?? 0;
    }
  }
  path = stagePathOf(state, path);
  const page = path[0];
  const list = path[1];
  const array = path[2];
  if (page === 108 && list !== undefined && path.length === 2) {
    if (value !== undefined) (state.namaeValues ??= new Map()).set(2000 + list, String(value));
    return (state.namaeValues ??= new Map()).get(2000 + list) ?? '';
  }
  // Native strlists 106 (％) / 107 (＊): 702 pre-sized entries; bound leaf
  // 0x5610b0 signed (idx<0 or idx>=count -> get '' / set skipped).
  if ((page === 106 || page === 107) && path.length === 2) {
    // Strref deref form [root, idx]: the native bound leaf 0x5610b0 rejects
    // idx<0 (`js` at 0x5610f5) and idx>=702 (`jle` at 0x561112, count from
    // `sar 3`/`imul 0xaaaaaaab` at 0x561107..0x56110a; get_size 702 at
    // 0x55e0c0), so out-of-range refs read '' and store nothing.
    if (list === undefined || list < 0 || list >= 702) return '';
    const key = namaeKeyOf(state, page, list);
    if (value !== undefined) (state.namaeValues ??= new Map()).set(key, String(value));
    return (state.namaeValues ??= new Map()).get(key) ?? '';
  }
  if ((page === 106 || page === 107) && list === -1 && path.length === 3) {
    const idx = path[2]!;
    if (idx < 0 || idx >= 702) return '';
    const key = namaeKeyOf(state, page, idx);
    if (value !== undefined) (state.namaeValues ??= new Map()).set(key, String(value));
    return (state.namaeValues ??= new Map()).get(key) ?? '';
  }
  // Native intlist bit views (dispatcher 0x55d587: members 3/4/5/7/6 ->
  // widths 1/2/4/8/16): logical element i packs into dword (i*w)>>5 at
  // shift (i*w)&31 (get leaf 0x5d2ea0: word idx>>5, sar, and mask).
  if (page === 78 && list === 0 && path.length === 5 && path[3] === -1) {
    const bw = ({3: 1, 4: 2, 5: 4, 6: 16, 7: 8} as Record<number, number>)[array!];
    if (bw !== undefined) {
      const idx = path[4]!;
      // Native bit leaves form bitPos=idx*bw in int32 and test its sign
      // (0x5d2893 `js`); the multiply wraps (Pillar2 #390-#394).
      const bitPos = Math.imul(idx, bw);
      if (bitPos < 0) return 0;
      const word = bitPos >> 5;
      if (word >= cgFlagCountOf(state)) return 0;
      const shift = bitPos & 31;
      const mask = (1 << bw) - 1;
      if (value !== undefined) {
        const cur = (state.cgFlags ??= new Map()).get(word) ?? 0;
        (state.cgFlags ??= new Map()).set(
          word,
          (cur & ~(mask << shift)) | ((Number(value) << shift) & (mask << shift)) | 0,
        );
        localStorage.setItem(
          state.game.saveKey + ':cgtable',
          JSON.stringify([...(state.cgFlags ??= new Map()).entries()]),
        );
      }
      return (((state.cgFlags ??= new Map()).get(word) ?? 0) >> shift) & mask;
    }
  }
  // Native cgtable member 0 delegates to the intlist dispatcher on the
  // embedded flag vector (0x55f7d2 lea ecx,[esi+0x38] -> 0x55d3d0):
  // [78,0,-1,idx] is the raw flag element (bound leaf 0x560da0).
  if (page === 78 && list === 0 && array === -1 && path.length === 4) {
    const idx = path[3]!;
    if (idx < 0 || idx >= cgFlagCountOf(state)) return 0;
    if (value !== undefined) {
      (state.cgFlags ??= new Map()).set(idx, Number(value) | 0);
      localStorage.setItem(
        state.game.saveKey + ':cgtable',
        JSON.stringify([...(state.cgFlags ??= new Map()).entries()]),
      );
    }
    return (state.cgFlags ??= new Map()).get(idx) ?? 0;
  }
  // Stage worlds (member 8 -> receiver 0x56e560; also excall.back/front via 0x54d195..0x54d1f7 -> 0x566580):
  // raw dwords 0..8, +0x234 (13), clamped byte +0x238 (17), intevent chans 18..26 and bool fields 28..31 (+0x250..).
  const isMainWorldProp =
    (page === 37 || page === 38) && list === 8 && array === -1 && path.length === 5;
  const isExcallWorldProp =
    page === 65 &&
    (list === 1 || list === 2) &&
    path[2] === 8 &&
    path[3] === -1 &&
    path.length === 6;
  if (isMainWorldProp || isExcallWorldProp) {
    const worldPage = isExcallWorldProp ? 650 + list! : page;
    const worldIndex = isExcallWorldProp ? path[4]! : path[3]!;
    const sub = isExcallWorldProp ? path[5]! : path[4]!;
    const world = state.worldsByPage?.get(worldPage)?.[worldIndex];
    if (!world) return 0;
    if (sub >= 0 && sub <= 8) {
      if (value !== undefined) world.values[sub] = Number(value) | 0;
      return evalWorldValueOf(state, world, sub);
    }
    if (sub === 13) {
      if (value !== undefined) world.extra234 = Number(value) | 0;
      return world.extra234;
    }
    if (sub === 14) return world.id0;
    if (sub === 17) {
      if (value !== undefined) {
        const v = Number(value) | 0;
        world.extra238 = v < 0 ? 0 : v > 255 ? 255 : v;
      }
      return world.extra238;
    }
    if (sub >= 18 && sub <= 26) {
      if (value !== undefined) world.values[sub - 18] = Number(value) | 0;
      return evalWorldValueOf(state, world, sub - 18);
    }
    if (sub >= 28 && sub <= 31) {
      if (value !== undefined) world.flags[sub - 28] = Number(value) !== 0;
      return Number(world.flags[sub - 28]!);
    }
    return 0;
  }
  // global.mask[].x (4) / .y (5): global case 135 at 0x5502dc -> lookup
  // 0x561d60 -> mask dispatcher 0x560a20 (cmp 4 at 0x560afa -> +0xbc,
  // cmp 5 at 0x560b2f -> +0xe8). Not 0x55be20, which is the weather
  // named-arg local init (45000 at 0x55be28) inside the weather setter.
  if (page === 135 && list === -1 && path.length === 4 && (path[3] === 4 || path[3] === 5)) {
    const slot = path[2]!;
    if (slot < 0 || slot >= maskCntOf(state)) return 0;
    const axis = path[3] === 4 ? 'x' : 'y';
    if (value !== undefined) {
      state.display.setObjectMaskOffset(slot, axis, Number(value) | 0);
      invalidateMainObjectsOf(state);
    }
    return state.display.getObjectMaskOffset(slot, axis);
  }
  if (page === 65 && list === 7 && array === -1 && path.length === 4) {
    // Native 1.1.141.3 0x54d0c4 -> 0x55d3d0 -> 0x560da0: excall.f bounded to [0, excallFlagCount()).
    const slot = path[3]! | 0;
    const limit = excallFlagCountOf(state);
    if (slot < 0 || slot >= limit) return 0;
    if (value !== undefined) (state.excallFlags ??= new Map()).set(slot, Number(value) | 0);
    return (state.excallFlags ??= new Map()).get(slot) ?? 0;
  }
  if (
    page === 65 &&
    list === 7 &&
    array !== undefined &&
    INTLIST_BIT_WIDTH[array] &&
    path[3] === -1 &&
    path.length === 5
  ) {
    // Native 1.1.141.3 0x54d0c4 -> 0x55d3d0 (0x55d587..0x55d629): excall.f bit views.
    const width = INTLIST_BIT_WIDTH[array]!;
    const idx = path[4]! | 0;
    // Native bit leaves form bitPos=idx*w in int32 (0x5d288a); wraps apply
    // (Pillar2 #390-#394).
    const bitPos = Math.imul(idx, width);
    if (bitPos < 0) return 0;
    const wordIdx = bitPos >> 5;
    const limit = excallFlagCountOf(state);
    if (wordIdx >= limit) return 0;
    const mask = (1 << width) - 1;
    const shift = bitPos & 31;
    if (value !== undefined) {
      const cur = (state.excallFlags ??= new Map()).get(wordIdx) ?? 0;
      const next = (cur & ~(mask << shift)) | ((Number(value) & mask) << shift);
      (state.excallFlags ??= new Map()).set(wordIdx, next);
    }
    return (((state.excallFlags ??= new Map()).get(wordIdx) ?? 0) >>> shift) & mask;
  }
  if (
    page === 32 &&
    list !== undefined &&
    INTLIST_BIT_WIDTH[list] &&
    array === -1 &&
    path[3] !== undefined
  ) {
    // 1.1.141.3 0x55d587..0x55d629: G.bit/bit2/bit4/bit16(6)/bit8(7) views alias galleryFlags.
    const width = INTLIST_BIT_WIDTH[list]!;
    const mask = (1 << width) - 1;
    const idx = path[3];
    // Native bit leaves form bitPos=idx*w in int32 (0x5d288a); wraps apply
    // (Pillar2 #390-#394).
    const bitPos = Math.imul(idx, width);
    if (bitPos < 0) return 0;
    const wordIdx = bitPos >> 5;
    // Bound leaf 0x560da0: wordIdx >= GLOBAL_FLAG.CNT word count -> 0/no-op.
    if (wordIdx >= globalFlagCountOf(state)) return 0;
    const shift = bitPos & 31;
    if (value !== undefined) {
      const cur = (state.galleryFlags ??= new Map()).get(wordIdx) ?? 0;
      const next = (cur & ~(mask << shift)) | ((Number(value) & mask) << shift);
      if (next !== cur) {
        (state.galleryFlags ??= new Map()).set(wordIdx, next);
        persistGalleryFlagsOf(state);
      }
    }
    return (((state.galleryFlags ??= new Map()).get(wordIdx) ?? 0) >>> shift) & mask;
  }
  if (page === 32 && list === -1 && array !== undefined && path.length === 3) {
    // Both G[] and the G bit view address the same list (1.1.141.3 at 0x54fe1f).
    // Bound leaf 0x560da0: idx outside [0, GLOBAL_FLAG.CNT) -> 0/no-op.
    if (array < 0 || array >= globalFlagCountOf(state)) return 0;
    if (
      value !== undefined &&
      (state.galleryFlags ??= new Map()).get(array) !== (Number(value) | 0)
    ) {
      (state.galleryFlags ??= new Map()).set(array, Number(value) | 0);
      persistGalleryFlagsOf(state);
    }
    return (state.galleryFlags ??= new Map()).get(array) ?? 0;
  }
  if (
    page === 31 &&
    list !== undefined &&
    INTLIST_BIT_WIDTH[list] &&
    array === -1 &&
    path[3] !== undefined
  ) {
    // 1.1.141.3 0x55d587..0x55d629: Z.bit/bit2/bit4/bit16(6)/bit8(7) views alias the system map.
    const width = INTLIST_BIT_WIDTH[list]!;
    const mask = (1 << width) - 1;
    const idx = path[3];
    // Native bit leaves form bitPos=idx*w in int32 (0x5d288a); wraps apply
    // (Pillar2 #390-#394).
    const bitPos = Math.imul(idx, width);
    if (bitPos < 0) return 0;
    const wordIdx = bitPos >> 5;
    // Bound leaf 0x560da0: wordIdx >= GLOBAL_FLAG.CNT word count -> 0/no-op.
    if (wordIdx >= globalFlagCountOf(state)) return 0;
    const shift = bitPos & 31;
    const previous = (state.system ??= new Map()).get(wordIdx) ?? 0;
    if (value !== undefined) {
      const next = (previous & ~(mask << shift)) | ((Number(value) & mask) << shift);
      siglusProperty(state, [31, -1, wordIdx], next);
    }
    return (((state.system ??= new Map()).get(wordIdx) ?? 0) >>> shift) & mask;
  }
  if (page === 31 && list === -1 && array !== undefined) {
    // Bound leaf 0x560da0: idx outside [0, GLOBAL_FLAG.CNT) -> 0/no-op
    // (`js` at 0x560de7, word-count `cmp/jle` at 0x560dfa..0x560dfc). The
    // native dispatcher loads idx from the element after -1 and ignores
    // any tail (0x55d426..0x55d434), so the bound applies at every length.
    if (array < 0 || array >= globalFlagCountOf(state)) return 0;
    if (value !== undefined && (state.system ??= new Map()).get(array) !== (Number(value) | 0)) {
      (state.system ??= new Map()).set(array, Number(value) | 0);
      localStorage.setItem(
        state.game.saveKey + ':system',
        JSON.stringify([...(state.system ??= new Map())]),
      );
    }
    return (state.system ??= new Map()).get(array) ?? 0;
  }
  if (state.usesLegacyIncludes && page !== undefined && page >>> 24 === 127) {
    const name = state.game.pack.propertyNames[page & 0xffff];
    if (name && /^\$pos_(fl|l|hl|nl|c|nr|hr|r|fr|m)$/.test(name)) {
      if (value !== undefined) (state.castAnchors ??= new Map()).set(name, value);
      return (state.castAnchors ??= new Map()).get(name) ?? 0;
    }
    if (
      name &&
      /^\$(bg_(?:name|name_prev|wipe|set_ready|type|file_exist)|bs_(?:name|name_info|dress_info|wipe_set|exist_decide|size_info|posx_next|posy_next|cha_num)|cha_dress|chara_layer_next)$/.test(
        name,
      )
    ) {
      const key = [name, ...path.slice(1)].join('.');
      if (value !== undefined) (state.stageProperties ??= new Map()).set(key, value);
      return (state.stageProperties ??= new Map()).get(key) ?? (name.includes('name') ? '' : 0);
    }
  }
  // 1.1.102.1 MWND member 32 uses object properties (0x528e74 -> 0x52d600).
  // The entries expose the object's display flag, image pattern, and position.
  if (
    path.length === 8 &&
    path[0] === 38 &&
    path[1] === 3 &&
    path[2] === -1 &&
    path[4] === 32 &&
    path[5] === -1 &&
    (path[7] === 0 || path[7] === 1 || path[7] === 3 || path[7] === 4)
  ) {
    return state.display.setMessageButtonProperty(
      path[3]!,
      path[6]!,
      path[7],
      value !== undefined ? Number(value) : undefined,
    );
  }
  if (path.length === 10 && path[8] === -1) {
    const offsets = messageButtonListOf(state, path);
    if (offsets) {
      const index = path[9]!;
      if (value !== undefined && index >= 0 && index < offsets.length) {
        offsets[index] = Number(value) | 0;
        updateMessageButtonOf(state, path, offsets);
      }
      return offsets[index] ?? 0;
    }
  }
  if (
    ((path[0] === 37 || path[0] === 38) && path[1] === 4 && path[2] === -1 && path.length === 5) ||
    (path[0] === 70 && path[1] === 31 && path[2] === -1 && path.length === 5)
  ) {
    return effectPropertyOf(state, `${path[0]}.${path[3]}`, path[4]!, value);
  }
  if (
    path[0] === 65 &&
    (path[1] === 1 || path[1] === 2) &&
    path[2] === 4 &&
    path[3] === -1 &&
    path.length === 6
  ) {
    return effectPropertyOf(state, `65.${path[1]}.${path[4]}`, path[5]!, value);
  }
  if (path[0] === 70 && path.length === 2) {
    // 1.1.141.3 0x54d970 (screen): direct screen props alias screen.effect[0] ([screen+0x144]).
    const mappedProp = SCREEN_PROP_TO_EFFECT[path[1]!];
    if (mappedProp !== undefined) return effectPropertyOf(state, '70.0', mappedProp, value);
  }
  // objbtngroup properties (0x562970): 8=order, 13=layer (e.g. excall[i].front.objbtngroup[g].order/layer)
  if (
    (path[0] === 65 &&
      path[1] === -1 &&
      path[3] === 1 &&
      path[4] === 6 &&
      path[5] === -1 &&
      path.length === 8) ||
    (path[0] === 65 &&
      (path[1] === 1 || path[1] === 2) &&
      path[2] === 6 &&
      path[3] === -1 &&
      path.length === 6) ||
    ((path[0] === 37 || path[0] === 38) && path[1] === 6 && path[2] === -1 && path.length === 5)
  ) {
    const key = path.join('.');
    if (value !== undefined) (state.groupProps ??= new Map()).set(key, Number(value) | 0);
    return (state.groupProps ??= new Map()).get(key) ?? 0;
  }
  const address = objectAddressOf(state, path);
  if (address?.missingParent) return value === undefined ? 0 : value;
  if (!address || path[address.index] !== -1) {
    // Native EXCALL dispatcher guard 0x54d085..0x54d096 (cmp byte
    // [eax+0x868],0 allocated flag; je 0x54d3ff success tail when clear):
    // reads/writes on the EXCALL stage object lists take the same handled
    // tail as commands — reads yield the zero result slot, writes store
    // nothing, and neither is unhandled. siglusObjectAddress keeps its
    // undefined contract for unallocated EXCALL, so the guard answer lives
    // here. Reproduced live: tsukikana _03_sl_common -> _00grp:814 touches
    // `65.2.2.-1.*.93.-1.*.27` (child transparency) before allocation and
    // recorded an unhandled property on every touch.
    if (
      page === 65 &&
      (list === 1 || list === 2) &&
      array === 2 &&
      !state.excallAllocated &&
      !state.systemCallActive &&
      !state.systemObjects
    )
      return value === undefined ? 0 : value;
    if (siglusIsBuiltinPropertyRoot(page)) recordUnhandledOf(state, path);
    return;
  }
  const property = path[address.index + 2];
  const id = path[address.index + 1]!;
  let object = address.page.get(id);
  if (!object) {
    if (value === undefined) return 0;
    object = emptyDrawObject();
    address.page.set(id, object);
  }
  if (property === 0) {
    if (value !== undefined && object.visible !== Boolean(value)) {
      object.visible = Boolean(value);
      markObjectsDirtyOf(state, path, canPatchSprite(object) ? object : undefined);
    }
    return Number(object.visible);
  }
  if (property === 56) {
    if (value !== undefined) object.wipeCopy = Boolean(value);
    return Number(Boolean(object.wipeCopy));
  }
  if (property === 92) {
    // object.wipe_erase (+0x1b4, 0x5594b6)
    if (value !== undefined) object.wipeErase = Boolean(value);
    return Number(Boolean(object.wipeErase));
  }
  if (property === 139) {
    // object.click_disable (+0x1b8, 0x5594ef)
    if (value !== undefined) {
      const next = Boolean(value);
      if (Boolean(object.clickDisable) !== next) {
        object.clickDisable = next;
        markObjectsDirtyOf(state, path);
      }
    }
    return Number(Boolean(object.clickDisable));
  }
  if (property === 44) {
    // object.world (+0x3a4, default -1, 0x559596)
    if (value !== undefined && object.world !== (Number(value) | 0)) {
      object.world = Number(value) | 0;
      markObjectsDirtyOf(state, path);
    }
    return object.world ?? -1;
  }
  if (property === 5) {
    // object.z (+0x408, 0x55969a)
    if (value !== undefined) {
      const previous = object.z ?? 0;
      object.z = Number(value) | 0;
      if (address.parent?.childSortType === 1 && previous !== object.z)
        markObjectsDirtyOf(state, path);
    }
    return object.z ?? 0;
  }
  if (property === 8) {
    // object.center_z (+0x48c, 0x5597f5)
    if (value !== undefined) object.centerZ = Number(value) | 0;
    return object.centerZ ?? 0;
  }
  if (property === 11) {
    // object.center_rep_z (+0x510, 0x5598f3)
    if (value !== undefined) object.centerRepZ = Number(value) | 0;
    return object.centerRepZ ?? 0;
  }
  if (property === 14) {
    // object.scale_z (+0x594, default 1000, 0x5599f1)
    if (value !== undefined) object.scaleZ = Number(value) | 0;
    return object.scaleZ ?? 1000;
  }
  if (property === 144) {
    // object.fog_use (+0x9c4, 0x55a25e)
    if (value !== undefined) object.fogUse = Boolean(value);
    return Number(Boolean(object.fogUse));
  }
  if (property === 146) {
    // object.culling (+0x9c8, 0x55a14a)
    if (value !== undefined) object.culling = Boolean(value);
    return Number(Boolean(object.culling));
  }
  if (property === 147) {
    // object.alpha_test (+0x9cc, default 1, 0x55a183)
    if (value !== undefined) object.alphaTest3d = Boolean(value);
    return Number(object.alphaTest3d ?? true);
  }
  if (property === 148) {
    // object.alpha_blend (+0x9d0, default 1, 0x55a1bc)
    if (value !== undefined) object.alphaBlend3d = Boolean(value);
    return Number(object.alphaBlend3d ?? true);
  }
  if (property === 168) {
    // object.light_no (+0x9c0, default -1, 0x55a22a)
    if (value !== undefined) object.lightNo = Number(value) | 0;
    return object.lightNo ?? -1;
  }
  if (property === 186) {
    // object.emote_rep_x (+0x294, default -1, 0x55c83e)
    return siglusEmoteRepX(object, value);
  }
  if (property === 187) {
    // object.emote_rep_y (+0x298, default 0, 0x55c872)
    return siglusEmoteRepY(object, value);
  }
  if (property === 145) {
    // Native 1.1.141.3 0x55a0e2: object.mask stores raw int32 slot index.
    const next = Number(value) | 0;
    if (value !== undefined && object.mask !== next) {
      object.mask = next;
      markObjectsDirtyOf(state, path);
    }
    return object.mask ?? -1;
  }
  if (property === 111 && path[address.index + 3] === -1) {
    // object.f[] (0x55ab9e -> 0x55d3d0, ecx=object+0xccc): per-object intlist.
    // Bound leaf 0x560da0 rejects idx<0 or idx>=vector size (NULL -> 0/no-op).
    const idx = path[address.index + 4]!;
    const flags = (object.flags ??= []);
    if (idx < 0 || idx >= flags.length) return 0;
    if (value !== undefined) flags[idx] = Number(value) | 0;
    return flags[idx] ?? 0;
  }
  if (
    property === 111 &&
    path[address.index + 3] !== undefined &&
    INTLIST_BIT_WIDTH[path[address.index + 3]!] &&
    path[address.index + 4] === -1
  ) {
    // object.f.bit/bit2/bit4/bit16(6)/bit8(7)[idx] (0x55d587..0x55d629)
    const width = INTLIST_BIT_WIDTH[path[address.index + 3]!]!;
    const mask = (1 << width) - 1;
    const idx = path[address.index + 5]!;
    // Native bit leaves form bitPos=idx*w in int32 (0x5d288a); wraps apply
    // (Pillar2 #390-#394).
    const bitPos = Math.imul(idx, width);
    if (bitPos < 0) return 0;
    const wordIdx = bitPos >> 5;
    const shift = bitPos & 31;
    const flags = (object.flags ??= []);
    if (wordIdx >= flags.length) return 0;
    const cur = flags[wordIdx] ?? 0;
    if (value !== undefined) {
      flags[wordIdx] = (cur & ~(mask << shift)) | ((Number(value) & mask) << shift);
    }
    return ((flags[wordIdx] ?? 0) >>> shift) & mask;
  }
  if (property === 141 && path[address.index + 3] === -1) {
    // object.tr_rep[] (1.1.141.3 jump table 0x55ca08[141]=0x559e7c -> 0x55d9f0):
    // indexed element resolves through leaf 0x561710, which returns NULL for
    // idx < 0 or idx >= count (0x5618a1). The caller pushes 0 for an int get
    // (0x55dab1) and stores nothing for a set, so out-of-range accesses never
    // expand the vector; only resized slots read back their stored value.
    const idx = path[address.index + 4]!;
    const trs = (object.trOffsets ??= []);
    // 140 (0x55dea0) and 141 (0x55d9f0) share the same rep vector; the
    // resized slot count gates this access even when the offset array was
    // created later or preserved across an event-list resize.
    const limit = object.offsetEventCounts?.tr ?? trs.length;
    if (value !== undefined && idx >= 0 && idx < limit) {
      while (trs.length <= idx) trs.push(255);
      const next = Number(value) | 0;
      if (trs[idx] !== next) {
        trs[idx] = next;
        markObjectsDirtyOf(state, path);
      }
    }
    return idx >= 0 && idx < limit ? (trs[idx] ?? 255) : 0;
  }
  if (property === 12 || property === 13) {
    const cur = object.scale ?? [1000, 1000];
    if (value !== undefined) {
      const next = Number(value) | 0;
      if (cur[property === 12 ? 0 : 1] !== next) {
        object.scale = property === 12 ? [next, cur[1]] : [cur[0], next];
        markObjectsDirtyOf(state, path, canPatchSprite(object) ? object : undefined);
      }
    }
    return (object.scale ?? [1000, 1000])[property === 12 ? 0 : 1];
  }
  if (property === 15 || property === 16 || property === 17) {
    const rk = property === 15 ? 'rotateX' : property === 16 ? 'rotateY' : 'rotateZ';
    if (value !== undefined && object[rk] !== (Number(value) | 0)) {
      object[rk] = Number(value) | 0;
      markObjectsDirtyOf(
        state,
        path,
        property === 17 && canPatchSprite(object) ? object : undefined,
      );
    }
    return object[rk] ?? 0;
  }
  if (property === 55) {
    if (value !== undefined && object.order !== (Number(value) | 0)) {
      object.order = Number(value) | 0;
      markObjectsDirtyOf(state, path);
    }
    return object.order ?? 0;
  }
  if (property === 6 || property === 7) {
    // object.center_x (6) / center_y (7) (0x5553c0)
    const cur = object.center ?? [0, 0];
    if (value !== undefined) {
      const next = Number(value) | 0;
      if (cur[property === 6 ? 0 : 1] !== next) {
        object.center = property === 6 ? [next, cur[1]] : [cur[0], next];
        markObjectsDirtyOf(state, path);
      }
    }
    return (object.center ?? [0, 0])[property === 6 ? 0 : 1];
  }
  if (property === 9 || property === 10) {
    // object.center_rep_x (9) / center_rep_y (10) (0x5553c0)
    const cur = object.centerRep ?? [0, 0];
    if (value !== undefined) {
      const next = Number(value) | 0;
      if (cur[property === 9 ? 0 : 1] !== next) {
        object.centerRep = property === 9 ? [next, cur[1]] : [cur[0], next];
        markObjectsDirtyOf(state, path);
      }
    }
    return (object.centerRep ?? [0, 0])[property === 9 ? 0 : 1];
  }
  if (property === 23) {
    // object.color_rate (0x55a00e -> FUN_00558c50: clamps [0, 255])
    const cp = (object.colorProps ??= {});
    if (value !== undefined) {
      const next = Math.min(255, Math.max(0, Number(value) | 0));
      if ((cp.colorRate ?? 0) !== next) {
        cp.colorRate = next;
        markObjectsDirtyOf(state, path);
      }
    }
    return cp.colorRate ?? 0;
  }
  if (property === 109) {
    // object.tonecurve_no (0x5553c0)
    if (value !== undefined && object.tonecurveNo !== (Number(value) | 0)) {
      object.tonecurveNo = Number(value) | 0;
      markObjectsDirtyOf(state, path);
    }
    return object.tonecurveNo ?? -1;
  }
  if (property === 149) {
    if (value !== undefined && Boolean(object.sourceClipEnabled) !== Boolean(value)) {
      object.sourceClipEnabled = Boolean(value);
      markObjectsDirtyOf(state, path);
    }
    return Number(Boolean(object.sourceClipEnabled));
  }
  if (property !== undefined && property >= 150 && property <= 153) {
    const bounds = (object.sourceClipBounds ??= [0, 0, 0, 0]);
    const idx = property - 150;
    if (value !== undefined && bounds[idx] !== (Number(value) | 0)) {
      bounds[idx] = Number(value) | 0;
      markObjectsDirtyOf(state, path);
    }
    return bounds[idx];
  }
  if (
    property !== undefined &&
    ((property >= 28 && property <= 34) || (property >= 57 && property <= 59))
  ) {
    const cp = (object.colorProps ??= {});
    const map: Record<number, keyof NonNullable<DrawObject['colorProps']>> = {
      28: 'mono',
      29: 'reverse',
      30: 'bright',
      31: 'dark',
      32: 'colorR',
      33: 'colorG',
      34: 'colorB',
      57: 'addR',
      58: 'addG',
      59: 'addB',
    };
    const k = map[property];
    if (k) {
      if (value !== undefined) {
        // Native FUN_00558b00..FUN_00558ce0 clamp all 10 color fields to [0, 255].
        const next = Math.min(255, Math.max(0, Number(value) | 0));
        if ((cp[k] ?? 0) !== next) {
          cp[k] = next;
          markObjectsDirtyOf(state, path);
        }
      }
      return cp[k] ?? 0;
    }
  }
  if ((property === 54 || property === 63 || property === 110) && path[address.index + 3] === -1) {
    const axis = property === 54 ? 'x' : property === 63 ? 'y' : 'z';
    const index = path[address.index + 4]!;
    const offsets = object.positionOffsets?.[axis];
    if (value !== undefined && offsets && index >= 0 && index < offsets.length) {
      const next = Number(value) | 0;
      const hadEvent = axis !== 'z' && Boolean(object.offsetEvents?.[axis]?.delete(index));
      if ((offsets[index] ?? 0) !== next || hadEvent) {
        offsets[index] = next;
        if (axis !== 'z') markObjectsDirtyOf(state, path, hadEvent ? undefined : object);
      }
    }
    return offsets?.[index] ?? 0;
  }
  if (property !== undefined && property >= 18 && property <= 22) {
    const clip = (object.clip ??= [0, 0, 0, 0, 0]);
    const index = property - 18;
    // 1.1.141.3 0x559b85: clip_use (property 18) normalizes non-zero values to 1 (setne cl).
    const next = index === 0 ? Number(Boolean(value)) : Number(value) | 0;
    if (value !== undefined && clip[index] !== next) {
      clip[index] = next;
      markObjectsDirtyOf(state, path);
    }
    return clip[index];
  }
  const field =
    property === 1
      ? 'pattern'
      : property === 2
        ? 'layer'
        : property === 3
          ? 'x'
          : property === 4
            ? 'y'
            : property === 27
              ? 'transparency'
              : property === 46
                ? 'blend'
                : undefined;
  if (!field) {
    recordUnhandledOf(state, path);
    return;
  }
  if (value !== undefined) {
    // Native stores are raw int32 dwords / dword-arg clamp setters:
    // pattern setter 0x5ff2c0 stores [edi+0x374] at 0x5ff37a, layer/x/y
    // mov [esi+0x3a0/+0x3b0/+0x3dc] at 0x559627/0x55965b/0x55968f,
    // transparency setter 0x558ad0 takes [ebp+0x8] at 0x558ad3 and clamps
    // [0,255] (cmovg at 0x558aef), blend setter 0x558d10 takes [ebp+0x8]
    // at 0x558d13 and clamps [0,4] (cmovg at 0x558d2f).
    const raw = Number(value) | 0;
    const next =
      field === 'blend'
        ? Math.min(4, Math.max(0, raw))
        : field === 'transparency'
          ? Math.min(255, Math.max(0, raw))
          : raw;
    if (object[field] !== next) {
      object[field] = next;
      markObjectsDirtyOf(
        state,
        path,
        field === 'x' || field === 'y' || (field === 'transparency' && canPatchSprite(object))
          ? object
          : undefined,
      );
    }
  }
  return object[field] ?? (field === 'transparency' ? 255 : 0);
}

export function siglusSetGalleryFlag(
  state: SiglusObjectPropertiesState,
  bit: number,
  value: number,
): boolean {
  if (bit < 0) return false;
  const index = bit >>> 5;
  const mask = 1 << (bit & 31);
  const previous = (state.galleryFlags ??= new Map()).get(index) ?? 0;
  const next = value & 1 ? previous | mask : previous & ~mask;
  if (previous === next) return false;
  (state.galleryFlags ??= new Map()).set(index, next);
  return true;
}

export function siglusPersistGalleryFlags(state: SiglusObjectPropertiesState): void {
  localStorage.setItem(
    state.game.saveKey + ':gallery',
    JSON.stringify([...(state.galleryFlags ??= new Map())]),
  );
}
