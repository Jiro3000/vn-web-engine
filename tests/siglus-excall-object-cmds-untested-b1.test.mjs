import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {siglusObjectCommand} from '../dist/engines/siglus/object-commands.js';
import {siglusStagePath} from '../dist/engines/siglus/object-properties.js';

// Phase 7 Option B slice "11-excall-stage-object-cmds-batch1-top77".
//
// Closes the top 77 highest-call untested `command` entries on surface
// `excall.stage.object` (status.unit_tested === false in
// verification-ledger.json, sorted by corpusUsage.totalCalls desc, id asc
// tie-break; boundary falls inside the 5-call group at rank 77). Every
// ledger path below is exercised through a literal siglusObjectCommand
// call site. The indexed/zero-alias EXCALL spellings are resolved through
// siglusStagePath first, mirroring the command router (siglusDispatchCommand
// at command-router.ts:308), with the resolved literal asserted alongside;
// the direct [65,1,2,...]/[65,2,2,...] spellings reach the dispatcher
// unchanged. Wildcard slots after `-1` are concretized as: indexed form
// index 0 (+ member 1 = main front [38,...], member 2 = main back [37,...],
// or the nested-zero sel 0/1 pair), zero-alias sel 0 = excall back
// [65,2,...] / sel 1 = excall front [65,1,...] -- all four pages are kept
// distinct in the fixtures and cross-checked untouched.
//
// Native 1.1.141.3 (SiglusEngine.exe, objdump -d --x86-asm-syntax=intel):
// - EXCALL root resolver 0x54cf80: a leading -1 recurses on the next
//   element (idx 0 -> ecx=0 at 0x54cfdb/0x54cfdd, idx 1 -> EXCALL receiver
//   [0xae1a54] at 0x54cfef). Members: 2 -> stage dispatcher 0x566580 with
//   receiver [receiver+0x6b8] (back page, call at 0x54d1ba), 1 -> same
//   dispatcher with receiver+0x8fc (front page, add at 0x54d1ec, call at
//   0x54d1f2); the null (idx-0) receiver falls back to the story stage
//   [0xae1a40]+0xa4 at 0x54d1a6/0x54d1d8, i.e. the main [37,2]/[38,2] pages.
// - Allocation guard 0x54d089: when the receiver exists and its allocated
//   byte at +0x868 is clear (cmp imm at 0x54d08b), members outside
//   {4,5,8,12} jump to the success return at 0x54d3ff (je at 0x54d096)
//   when the context byte at [edx+0x18] is clear. JS mirrors the silent
//   no-op: siglusObjectAddress returns undefined for unallocated EXCALL
//   pages and siglusObjectCommand returns undefined without materializing.
// - Object dispatcher 0x5593a0: index <= 0xc1 checked at 0x559468 (imm at
//   0x55946a), `jmp [4*edx+0x55ca08]` at 0x559476; GAN detour `cmp
//   dword [ecx],0x1000000` at 0x559456 with `je 0x55c914` at 0x559462 and
//   start_gan `cmp 0x1000001` at 0x55c934 (je 0x55c994 at 0x55c93e).
//   Jump-table handlers pinned in the PE test below: 25 size_y 0x55a9d3,
//   35 init 0x55abc3, 38 create 0x55abed, 40 create_rect 0x55acd6,
//   41 copy 0x55ba3b, 42 set_button 0x55c39c, 48 set_pos 0x55972b,
//   51 x_eve 0x55a2bc, 52 frame_action 0x55c352, 63 y_rep 0x5596ed,
//   67 scale_x_eve 0x55a478, 68 scale_y_eve 0x55a49d, 71 rotate_z_eve
//   0x55a531, 72 tr_eve 0x55a67e, 76 dark_eve 0x55a737, 91 all_eve
//   0x55a85f, 95/96/97 button state 0x55c4ec/0x55c4fb/0x55c50a,
//   99 set_string 0x55bae7, 104 set_string_param 0x55bbad, 111 f-list
//   0x55ab9e, 112/113 rep-eve 0x55a32b/0x55a350, 116 create_save_thumb
//   0x55b259, 132 create_number 0x55af3e, 133 set_number 0x55bd36,
//   134 set_number_param 0x55bd5d, 159 set_center_rep 0x559927. The shared
//   intEvent leaf 0x55db90 stores args unclamped (0x55dc06..0x55dc48), so
//   event targets above 255 stay raw; unanchored back-stage events run on
//   the frozen stage clock (remaining = duration+delay), front and
//   excall-front events stay anchored to the live clock. Child access
//   (93) recurses through the object-list receiver 0x559200 (call at
//   0x55943c); the array-4 child resize and array-3 count live on the
//   same list leaf family.
//
// Native discrepancy found and fixed in this slice
// (object-create-commands.ts, command 116): JT[116] 0x55b259 loads the
// thumbnail via 0x5fa910, stores x/y from arg2/arg3 (0x55b287..0x55b2a5),
// then the shared visible tail at 0x55b34c stores
// visible = (arg1 != 0) via setne at 0x55b357..0x55b360 whether or not a
// thumbnail frame loaded. JS additionally required frames.length > 0, so
// a thumbnail-less slot with disp=1 read invisible. The frame condition
// is dropped; the 1-arg form still defaults disp=0 (stateful-interactions
// disc-009).
//
// All fixtures are authored in-memory doubles; no game assets are read.

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const optional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);

function openAnemoi() {
  const bytes = fs.readFileSync(exe);
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
  );
  const image = PeImage.parse(bytes);
  assert.equal(image.imageBase, 0x400000n);
  const offset = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
  const u32 = (va) => bytes.readUInt32LE(offset(va, 4));
  const operand = (at, expected) => {
    const va = u32(at);
    assert.equal(va, expected, 'operand at 0x' + at.toString(16));
    return va;
  };
  const callTarget = (at) => at + 5 + (u32(at + 1) | 0);
  const relTarget = (at, len) => at + len + (u32(at + len - 4) | 0);
  const byte = (va) => bytes[offset(va, 1)];
  return {u32, operand, callTarget, relTarget, byte};
}

test(
  'PE: excall resolver/guard, object dispatcher bound/table, JT slots and GAN detours for the batch-1 commands',
  {skip: optional},
  () => {
    const {operand, u32, callTarget, relTarget, byte} = openAnemoi();
    // EXCALL allocation guard: +0x868 byte cmp imm at 0x54d08b, silent
    // success je at 0x54d096 -> 0x54d3ff.
    assert.equal(u32(0x54d08b), 0x868, 'allocated-byte offset at 0x54d089');
    assert.equal(relTarget(0x54d096, 6), 0x54d3ff, 'guard je success target');
    // Stage receivers: back [receiver+0x6b8] (imm at 0x54d19e) and front
    // receiver+0x8fc (imm at 0x54d1ec), both into dispatcher 0x566580.
    assert.equal(u32(0x54d1a0), 0x6b8, 'back receiver offset at 0x54d19e');
    assert.equal(callTarget(0x54d1ba), 0x566580, 'back stage dispatch call');
    assert.equal(u32(0x54d1ee), 0x8fc, 'front receiver add imm at 0x54d1ec');
    assert.equal(callTarget(0x54d1f2), 0x566580, 'front stage dispatch call');
    // Object dispatcher bound/table.
    assert.equal(u32(0x55946a), 0xc1, 'object bound imm at 0x559468');
    const table = operand(0x559479, 0x55ca08);
    const slots = new Map([
      [25, 0x55a9d3],
      [35, 0x55abc3],
      [38, 0x55abed],
      [40, 0x55acd6],
      [41, 0x55ba3b],
      [42, 0x55c39c],
      [48, 0x55972b],
      [51, 0x55a2bc],
      [52, 0x55c352],
      [63, 0x5596ed],
      [67, 0x55a478],
      [68, 0x55a49d],
      [71, 0x55a531],
      [72, 0x55a67e],
      [76, 0x55a737],
      [91, 0x55a85f],
      [95, 0x55c4ec],
      [96, 0x55c4fb],
      [97, 0x55c50a],
      [99, 0x55bae7],
      [104, 0x55bbad],
      [111, 0x55ab9e],
      [112, 0x55a32b],
      [113, 0x55a350],
      [116, 0x55b259],
      [132, 0x55af3e],
      [133, 0x55bd36],
      [134, 0x55bd5d],
      [159, 0x559927],
    ]);
    for (const [index, target] of slots) {
      assert.equal(u32(table + index * 4), target, 'object JT[' + index + ']');
    }
    // 116 visible tail: cmp arg1 slot (+0x16c) / setne at 0x55b357.
    assert.equal(u32(0x55b359), 0x16c, '116 visible cmp slot imm at 0x55b357');
    assert.equal(byte(0x55b35d), 0x0f, '116 visible setne opcode at 0x55b35d');
    // GAN detours: load_gan je at 0x559462 -> 0x55c914; start_gan cmp
    // 0x1000001 at 0x55c934, je at 0x55c93e -> 0x55c994.
    assert.equal(relTarget(0x559462, 6), 0x55c914, 'load_gan je target');
    assert.equal(u32(0x55c93a), 0x1000001, 'start_gan cmp imm at 0x55c934');
    assert.equal(0x55c93e + 2 + byte(0x55c93f), 0x55c994, 'start_gan je rel8 target');
  },
);

// --- Harness ---------------------------------------------------------------

function makeObject(name, extra = {}) {
  return {...emptyDrawObject(), name, visible: true, ...extra};
}

// root(5) -> child(2) -> grand(3) -> great(4), mirroring the 93 nesting.
function makeTree(prefix) {
  const great = makeObject(prefix + '-great');
  const grand = makeObject(prefix + '-grand', {children: new Map([[4, great]])});
  const child = makeObject(prefix + '-child', {children: new Map([[3, grand]])});
  const root = makeObject(prefix + '-root', {children: new Map([[2, child]])});
  return {root, child, grand, great};
}

function makeState() {
  const ef = makeTree('ef'); // excall front [65,1,2,...] -> systemObjects
  const eb = makeTree('eb'); // excall back  [65,2,2,...] -> systemBackObjects
  const mf = makeTree('mf'); // main front   [38,2,...]   -> objects[0]
  const mb = makeTree('mb'); // main back    [37,2,...]   -> objects[1]
  const displayCalls = [];
  const delayCalls = [];
  const faStarts = [];
  const faEnds = [];
  const saves = new Map([[3, {thumbnail: 'thumb3'}]]);
  const state = {
    game: {
      config: new Map([
        ['OBJECT.CNT', '64'],
        ['MWND.MOJI_COLOR', '101'],
        ['MWND.SHADOW_COLOR', '102'],
        ['MWND.FUCHI_COLOR', '103'],
      ]),
      saveKey: 'exb1',
    },
    display: {
      objectGraphic: async (name, pattern) => {
        displayCalls.push(['objectGraphic', name, pattern]);
        return {width: 100 + pattern, height: 50 + pattern, x: 0, y: 0, centerX: 0, centerY: 0};
      },
      graphicCutCount: async () => 7,
      graphicPixelChannel: () => 9,
      rectangle: (width, height, r, g, b, a, x, y) => {
        displayCalls.push(['rectangle', width, height, r, g, b, a, x, y]);
        return {width, height, x, y, centerX: 0, centerY: 0};
      },
      numberGraphic: async (name, spec) => {
        displayCalls.push(['numberGraphic', name, {...spec}]);
        return {width: 8, height: 8, x: 0, y: 0, centerX: 0, centerY: 0};
      },
      numberedLooseGraphic: async () => undefined,
      savedThumbnail: async (url) => {
        displayCalls.push(['savedThumbnail', url]);
        return {width: 64, height: 36, x: 0, y: 0, centerX: 0, centerY: 0};
      },
      openMovie: async () => {
        throw new Error('unexpected movie open in excall object cmds test');
      },
      buttonState: () => -1,
    },
    objects: [new Map([[5, mf.root]]), new Map([[5, mb.root]])],
    systemObjects: new Map([[5, ef.root]]),
    systemBackObjects: new Map([[5, eb.root]]),
    excallAllocated: true,
    objectMovies: new Set(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    cgTable: new Map(),
    cgFlags: new Map(),
    messageFont: {name: 'TestFont', bold: false, shadow: 0, showProportional: false},
    saveSlot: (slot) => saves.get(slot),
    renderObjects: async () => {
      state.renderCount = (state.renderCount ?? 0) + 1;
    },
    delay: async (ms, skippable) => {
      delayCalls.push([ms, skippable]);
      return state.delayResult ?? 0;
    },
    startFrameAction: async (...args) => {
      faStarts.push(args);
    },
    endFrameAction: async (path) => {
      faEnds.push([...path]);
    },
    // No markObjectsDirty stub: the real leaf runs so the front-only
    // dirty flags (objectsDirty / systemObjectsDirty) are asserted.
  };
  const cmd = (path, args = [], named = []) =>
    siglusObjectCommand(state, {path, args, named, scene: 't'});
  return {state, cmd, ef, eb, mf, mb, displayCalls, delayCalls, faStarts, faEnds, saves};
}

test('exb1 routing: stagePath spellings land on four distinct pages; allocation guard and missing parent', async () => {
  // Direct spellings pass through the router unchanged.
  assert.deepEqual(siglusStagePath([65, 1, 2, -1, 5, 48]), [65, 1, 2, -1, 5, 48]);
  assert.deepEqual(siglusStagePath([65, 2, 2, -1, 5, 48]), [65, 2, 2, -1, 5, 48]);
  // Zero-alias sel 0/1 -> excall back/front.
  assert.deepEqual(siglusStagePath([65, 0, -1, 0, 2, -1, 5, 48]), [65, 2, 2, -1, 5, 48]);
  assert.deepEqual(siglusStagePath([65, 0, -1, 1, 2, -1, 5, 48]), [65, 1, 2, -1, 5, 48]);
  // Indexed-0 member 1/2 -> main front/back.
  assert.deepEqual(siglusStagePath([65, -1, 0, 1, 2, -1, 5, 48]), [38, 2, -1, 5, 48]);
  assert.deepEqual(siglusStagePath([65, -1, 0, 2, 2, -1, 5, 48]), [37, 2, -1, 5, 48]);
  // Nested-zero sel 0/1 -> main back/front.
  assert.deepEqual(siglusStagePath([65, -1, 0, 0, -1, 0, 2, -1, 5, 48]), [37, 2, -1, 5, 48]);
  assert.deepEqual(siglusStagePath([65, -1, 0, 0, -1, 1, 2, -1, 5, 48]), [38, 2, -1, 5, 48]);

  const {state, cmd, mf} = makeState();
  state.excallAllocated = false;
  state.systemObjects = undefined;
  state.systemBackObjects = undefined;

  // Unallocated direct excall-front set_pos is a silent no-op (guard
  // 0x54d089 -> success return): undefined, and no page materializes.
  assert.equal(await cmd([65, 1, 2, -1, 5, 48], [1, 2]), undefined, 'pre-alloc front set_pos');
  assert.equal(state.systemObjects, undefined, 'guarded write materializes no front page');
  // Unallocated zero-alias excall-back create is guarded the same way.
  const guardedCreate = siglusStagePath([65, 0, -1, 0, 2, -1, 5, 38]);
  assert.deepEqual(guardedCreate, [65, 2, 2, -1, 5, 38]);
  assert.equal(await cmd(guardedCreate, ['nope', 1, 0, 0]), undefined, 'pre-alloc back create');
  assert.equal(state.systemBackObjects, undefined, 'guarded create materializes no back page');

  // The idx-0 main-stage spelling bypasses the guard (null receiver at
  // 0x54d1a6 falls back to the story stage): the write lands.
  const mainPos = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 48]);
  assert.deepEqual(mainPos, [38, 2, -1, 5, 48]);
  assert.equal(await cmd(mainPos, [7, 8, 9]), 0, 'idx-0 main front set_pos while unallocated');
  assert.deepEqual([mf.root.x, mf.root.y, mf.root.z], [7, 8, 9]);

  // The system-call context admits the write and materializes the page.
  state.systemCallActive = true;
  assert.equal(await cmd([65, 1, 2, -1, 5, 48], [3, 4]), 0, 'system-call front set_pos');
  assert.ok(state.systemObjects instanceof Map, 'front page materialized');
  assert.deepEqual([state.systemObjects.get(5).x, state.systemObjects.get(5).y], [3, 4]);

  // Child access on a missing parent no-ops with 0 and materializes nothing.
  assert.equal(
    await cmd([65, 1, 2, -1, 99, 93, -1, 2, 48], [1, 2]),
    0,
    'missing-parent set_pos returns 0',
  );
  assert.equal(state.systemObjects.has(99), false, 'missing root is not materialized');
});

test('exb1 create (38) on excall pages at depths 0-3: direct, zero-alias and indexed spellings', async () => {
  // #73 cmd:65.1.2.-1.*.38 direct excall-front root create.
  {
    const {state, cmd, mf, displayCalls} = makeState();
    state.frameActions.set('65.1.2.-1.5.52', {path: [65, 1, 2, -1, 5, 52]});
    assert.equal(await cmd([65, 1, 2, -1, 5, 38], ['sysbg', 1, 10, 20, 2]), 0);
    const created = state.systemObjects.get(5);
    assert.equal(created.type, 2);
    assert.equal(created.name, 'sysbg');
    assert.equal(created.frames[2].width, 102, 'pattern-2 frame loaded (init at 0x55abed)');
    assert.deepEqual([created.x, created.y, created.visible], [10, 20, true]);
    assert.deepEqual(displayCalls.at(-1), ['objectGraphic', 'sysbg', 2]);
    assert.equal(state.frameActions.has('65.1.2.-1.5.52'), false, 'create clears frame actions');
    assert.equal(mf.root.name, 'mf-root', 'main front root untouched');
    // Empty filename logs and leaves the slot empty.
    assert.equal(await cmd([65, 1, 2, -1, 5, 38], ['']), 0);
    assert.equal(state.systemObjects.has(5), false, 'empty-name create drops the slot');
  }

  // #12 cmd:65.0.-1.*.2.-1.*.38 zero-alias excall-back root create.
  {
    const {state, cmd, mf, eb} = makeState();
    const resolved = siglusStagePath([65, 0, -1, 0, 2, -1, 5, 38]);
    assert.deepEqual(resolved, [65, 2, 2, -1, 5, 38]);
    assert.equal(await cmd(resolved, ['ebbg', 0, 1, 2]), 0);
    assert.equal(state.systemBackObjects.get(5).name, 'ebbg');
    assert.equal(state.systemBackObjects.get(5).visible, false);
    assert.notEqual(state.systemBackObjects.get(5), eb.root, 'slot replaced wholesale');
    assert.equal(mf.root.name, 'mf-root', 'main front untouched');
  }

  // #28 cmd:65.-1.*.2.2.-1.*.93.-1.*.38 indexed-0 main-back child create.
  {
    const {cmd, mb, mf} = makeState();
    const resolved = siglusStagePath([65, -1, 0, 2, 2, -1, 5, 93, -1, 2, 38]);
    assert.deepEqual(resolved, [37, 2, -1, 5, 93, -1, 2, 38]);
    assert.equal(await cmd(resolved, ['bchild', 1, 7, 8]), 0);
    assert.equal(mb.root.children.get(2).name, 'bchild');
    assert.equal(mb.root.children.get(2).type, 2);
    assert.equal(mf.child.name, 'mf-child', 'main front child untouched');
  }

  // #1 cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.38 indexed-0 main-back grandchild create.
  {
    const {cmd, mb, mf} = makeState();
    const resolved = siglusStagePath([65, -1, 0, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 38]);
    assert.deepEqual(resolved, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 38]);
    assert.equal(await cmd(resolved, ['bkid', 0, 3, 4]), 0);
    assert.equal(mb.child.children.get(3).name, 'bkid');
    assert.equal(mf.grand.name, 'mf-grand', 'main front grandchild untouched');
  }

  // #18 cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.93.-1.*.38 main-back depth-3 create.
  {
    const {cmd, mb, mf, displayCalls} = makeState();
    const resolved = siglusStagePath([65, -1, 0, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 38]);
    assert.deepEqual(resolved, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 38]);
    assert.equal(await cmd(resolved, ['deepback', 1, 5, 6, 1]), 0);
    assert.equal(mb.grand.children.get(4).name, 'deepback');
    assert.equal(mb.grand.children.get(4).frames[1].width, 101, 'pattern-1 frame loaded');
    assert.deepEqual(displayCalls.at(-1), ['objectGraphic', 'deepback', 1]);
    assert.equal(mf.great.name, 'mf-great', 'main front depth-3 untouched');
  }

  // #36 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.38 main-front depth-3 create.
  {
    const {cmd, mf, mb} = makeState();
    const resolved = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 38]);
    assert.deepEqual(resolved, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 38]);
    assert.equal(await cmd(resolved, ['deepfront', 0, 9, 10]), 0);
    assert.equal(mf.grand.children.get(4).name, 'deepfront');
    assert.equal(mb.great.name, 'mb-great', 'main back depth-3 untouched');
  }

  // #21 cmd:65.2.2.-1.*.93.-1.*.38 direct excall-back child create.
  {
    const {cmd, eb, ef} = makeState();
    assert.equal(await cmd([65, 2, 2, -1, 5, 93, -1, 2, 38], ['sysbkid', 1, 1, 2]), 0);
    assert.equal(eb.root.children.get(2).name, 'sysbkid');
    assert.equal(ef.child.name, 'ef-child', 'excall front child untouched');
  }

  // #24 cmd:65.0.-1.*.2.-1.*.93.-1.*.38 zero-alias excall-back child create.
  {
    const {cmd, eb, ef} = makeState();
    const resolved = siglusStagePath([65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 38]);
    assert.deepEqual(resolved, [65, 2, 2, -1, 5, 93, -1, 2, 38]);
    assert.equal(await cmd(resolved, ['sysbkid0', 0, 3, 4]), 0);
    assert.equal(eb.root.children.get(2).name, 'sysbkid0');
    assert.equal(eb.root.children.get(2).visible, false);
    assert.equal(ef.child.name, 'ef-child', 'excall front child untouched');
  }

  // #29 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.38 zero-alias excall-back grandchild create.
  {
    const {cmd, eb, ef} = makeState();
    const resolved = siglusStagePath([65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 38]);
    assert.deepEqual(resolved, [65, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 38]);
    assert.equal(await cmd(resolved, ['sysbgrand', 1, 4, 5]), 0);
    assert.equal(eb.child.children.get(3).name, 'sysbgrand');
    assert.equal(ef.grand.name, 'ef-grand', 'excall front grandchild untouched');
  }
});

test('exb1 init (35) drops the addressed slot only, on every excall page and depth', async () => {
  // #8 cmd:65.1.2.-1.*.35 direct excall-front root init.
  {
    const {state, cmd, mf} = makeState();
    state.frameActions.set('65.1.2.-1.5.52', {path: [65, 1, 2, -1, 5, 52]});
    state.frameActions.set('65.1.2.-1.5.115.-1.0', {path: [65, 1, 2, -1, 5, 115, -1, 0]});
    assert.equal(await cmd([65, 1, 2, -1, 5, 35]), 0);
    assert.equal(state.systemObjects.has(5), false, 'excall front root dropped (0x55abc3)');
    assert.equal(state.frameActions.size, 0, 'owned frame actions cleared');
    assert.equal(state.objects[0].has(5), true, 'main front root survives');
    assert.equal(mf.root.name, 'mf-root');
  }

  // #74 cmd:65.1.2.-1.*.93.-1.*.35 direct excall-front child init.
  {
    const {cmd, ef} = makeState();
    assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 35]), 0);
    assert.equal(ef.root.children.has(2), false, 'excall front child dropped');
    assert.equal(ef.root.name, 'ef-root', 'root slot survives child init');
  }

  // #9 cmd:65.-1.*.1.2.-1.*.35 indexed-0 main-front root init.
  {
    const {state, cmd, mb} = makeState();
    const resolved = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 35]);
    assert.deepEqual(resolved, [38, 2, -1, 5, 35]);
    assert.equal(await cmd(resolved), 0);
    assert.equal(state.objects[0].has(5), false, 'main front root dropped');
    assert.equal(state.objects[1].has(5), true, 'main back root survives');
    assert.equal(mb.root.name, 'mb-root');
  }

  // #44 cmd:65.-1.*.2.2.-1.*.35 indexed-0 main-back root init.
  {
    const {state, cmd} = makeState();
    const resolved = siglusStagePath([65, -1, 0, 2, 2, -1, 5, 35]);
    assert.deepEqual(resolved, [37, 2, -1, 5, 35]);
    assert.equal(await cmd(resolved), 0);
    assert.equal(state.objects[1].has(5), false, 'main back root dropped');
    assert.equal(state.objects[0].has(5), true, 'main front root survives');
  }

  // #26 cmd:65.0.-1.*.2.-1.*.35 zero-alias excall-back root init.
  {
    const {state, cmd} = makeState();
    const resolved = siglusStagePath([65, 0, -1, 0, 2, -1, 5, 35]);
    assert.deepEqual(resolved, [65, 2, 2, -1, 5, 35]);
    assert.equal(await cmd(resolved), 0);
    assert.equal(state.systemBackObjects.has(5), false, 'excall back root dropped');
    assert.equal(state.systemObjects.has(5), true, 'excall front root survives');
  }

  // #57 cmd:65.-1.*.0.-1.*.2.-1.*.35 nested-zero sel-1 main-front root init.
  {
    const {state, cmd} = makeState();
    const resolved = siglusStagePath([65, -1, 0, 0, -1, 1, 2, -1, 5, 35]);
    assert.deepEqual(resolved, [38, 2, -1, 5, 35]);
    assert.equal(await cmd(resolved), 0);
    assert.equal(state.objects[0].has(5), false, 'nested-zero main front root dropped');
    assert.equal(state.systemObjects.has(5), true, 'excall front root survives');
  }

  // #2 cmd:65.-1.*.2.2.-1.*.93.-1.*.35 indexed-0 main-back child init.
  {
    const {cmd, mb} = makeState();
    const resolved = siglusStagePath([65, -1, 0, 2, 2, -1, 5, 93, -1, 2, 35]);
    assert.deepEqual(resolved, [37, 2, -1, 5, 93, -1, 2, 35]);
    assert.equal(await cmd(resolved), 0);
    assert.equal(mb.root.children.has(2), false, 'main back child dropped');
    assert.equal(mb.root.name, 'mb-root', 'back root slot survives');
  }

  // #54 cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.93.-1.*.35 main-back depth-3 init.
  {
    const {cmd, mb, mf} = makeState();
    const resolved = siglusStagePath([65, -1, 0, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 35]);
    assert.deepEqual(resolved, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 35]);
    assert.equal(await cmd(resolved), 0);
    assert.equal(mb.grand.children.has(4), false, 'main back depth-3 slot dropped');
    assert.equal(mf.great.name, 'mf-great', 'main front depth-3 untouched');
  }
});

test('exb1 child-list resize (93.4) shrinks the addressed page and purges removed slots', async () => {
  // #19 cmd:65.1.2.-1.*.93.4 direct excall-front root child resize.
  {
    const {cmd, ef, mf} = makeState();
    ef.root.children.set(3, makeObject('ef-extra'));
    ef.root.children.set(7, makeObject('ef-extra7'));
    assert.equal(await cmd([65, 1, 2, -1, 5, 93, 4], [3]), 0);
    assert.equal(ef.root.childCount, 3);
    assert.equal(ef.root.children.has(2), true, 'in-range child kept');
    assert.equal(ef.root.children.has(3), false, 'child at the bound dropped');
    assert.equal(ef.root.children.has(7), false, 'child past the bound dropped');
    assert.equal(mf.root.childCount, undefined, 'main front root untouched');
  }

  // #59 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.93.4 nested-zero main-front child-page resize.
  {
    const {cmd, mf, mb} = makeState();
    mf.child.children.set(9, makeObject('mf-extra'));
    const resolved = siglusStagePath([65, -1, 0, 0, -1, 1, 2, -1, 5, 93, -1, 2, 93, 4]);
    assert.deepEqual(resolved, [38, 2, -1, 5, 93, -1, 2, 93, 4]);
    assert.equal(await cmd(resolved, [4]), 0);
    assert.equal(mf.child.childCount, 4);
    assert.equal(mf.child.children.has(3), true, 'grandchild kept below the bound');
    assert.equal(mf.child.children.has(9), false, 'extra grandchild dropped');
    assert.equal(mb.child.childCount, undefined, 'main back child untouched');
  }
});

test('exb1 create_rect (40) via excall spellings: byte-wrapped colors, tail defaults', async () => {
  // #62 cmd:65.-1.*.1.2.-1.*.93.-1.*.40 indexed-0 main-front child create_rect.
  {
    const {cmd, mf, displayCalls} = makeState();
    const resolved = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 40]);
    assert.deepEqual(resolved, [38, 2, -1, 5, 93, -1, 2, 40]);
    assert.equal(await cmd(resolved, [10.9, 20, 5, 80, 256, -1, 300, 511, 1, 30.9, 40.9]), 0);
    const rectObj = mf.root.children.get(2);
    assert.equal(rectObj.type, 1);
    assert.deepEqual(rectObj.rect, {
      left: 10,
      top: 20,
      right: 5,
      bottom: 80,
      r: 0,
      g: 255,
      b: 44,
      a: 255,
    });
    assert.deepEqual(displayCalls.at(-1), ['rectangle', 0, 60, 0, 255, 44, 255, 10, 20]);
    assert.equal(rectObj.visible, true);
    assert.deepEqual([rectObj.x, rectObj.y], [30, 40], 'tail x/y truncate to int32');
  }

  // #70 cmd:65.0.-1.*.2.-1.*.93.-1.*.40 zero-alias excall-back child create_rect.
  {
    const {cmd, eb, ef, displayCalls} = makeState();
    const resolved = siglusStagePath([65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 40]);
    assert.deepEqual(resolved, [65, 2, 2, -1, 5, 93, -1, 2, 40]);
    assert.equal(await cmd(resolved, [0, 0, 10, 10, 1, 2, 3, 4]), 0);
    const rectObj = eb.root.children.get(2);
    assert.equal(rectObj.type, 1);
    assert.equal(rectObj.visible, false, '8-arg form leaves disp at the init default');
    assert.deepEqual([rectObj.x, rectObj.y], [0, 0]);
    assert.deepEqual(displayCalls.at(-1), ['rectangle', 10, 10, 1, 2, 3, 4, 0, 0]);
    assert.equal(ef.child.type, undefined, 'excall front child untouched');
  }
});

test('exb1 copy (41) indexed-0 main-back root from the excall-front page', async () => {
  const {state, cmd, mb} = makeState();
  const source = makeObject('copy-src', {x: 66, y: 77, scale: [111, 222]});
  state.systemObjects.set(9, source);
  state.frameActions.set('37.2.-1.5.52', {path: [37, 2, -1, 5, 52]});

  // #52 cmd:65.-1.*.2.2.-1.*.41
  const resolved = siglusStagePath([65, -1, 0, 2, 2, -1, 5, 41]);
  assert.deepEqual(resolved, [37, 2, -1, 5, 41]);
  assert.equal(await cmd(resolved, [[65, 1, 2, -1, 9]]), 0);
  const copied = state.objects[1].get(5);
  assert.notEqual(copied, source);
  assert.equal(copied.name, 'copy-src');
  assert.deepEqual([copied.x, copied.y], [66, 77]);
  assert.deepEqual(copied.scale, [111, 222]);
  assert.equal(state.frameActions.has('37.2.-1.5.52'), false, 'copy clears target frame actions');
  source.x = 999;
  assert.equal(copied.x, 66, 'copy is independent of the source');
  assert.equal(state.systemObjects.get(9), source, 'source slot intact');

  // An unresolvable source leaves the init-reset target empty (0x55ba62).
  assert.equal(await cmd(resolved, [42]), 0);
  assert.equal(state.objects[1].has(5), false, 'unresolvable copy drops the back root slot');
  assert.equal(mb.root.name, 'mb-root', 'fixture reference unchanged (slot dropped, not mutated)');
});

test('exb1 set_pos (48) truncates and preserves z on every excall page; dirty flags stay front-only', async () => {
  // #11 cmd:65.2.2.-1.*.93.-1.*.48 direct excall-back child set_pos.
  {
    const {state, cmd, eb, ef} = makeState();
    assert.equal(await cmd([65, 2, 2, -1, 5, 93, -1, 2, 48], [11.9, 22.9, 33.9]), 0);
    assert.deepEqual([eb.child.x, eb.child.y, eb.child.z], [11, 22, 33]);
    assert.deepEqual([ef.child.x, ef.child.y, ef.child.z], [0, 0, undefined], 'front untouched');
    assert.equal(state.objectsDirty, undefined, 'excall back write sets no main dirty flag');
    assert.equal(
      state.systemObjectsDirty,
      undefined,
      'excall back write sets no system dirty flag',
    );
  }

  // Direct excall-front set_pos sets only the system front dirty flag.
  {
    const {state, cmd, ef} = makeState();
    assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 48], [21, 22]), 0);
    assert.deepEqual([ef.child.x, ef.child.y], [21, 22]);
    assert.equal(state.systemObjectsDirty, true, 'excall front write dirties the system page');
    assert.equal(state.objectsDirty, undefined, 'main page stays clean');
  }

  const {cmd, mf, mb} = makeState();
  mb.child.z = 66;
  mf.root.z = 203;

  // #22 cmd:65.-1.*.2.2.-1.*.93.-1.*.48 indexed-0 main-back child, 2-arg form.
  const backChild = siglusStagePath([65, -1, 0, 2, 2, -1, 5, 93, -1, 2, 48]);
  assert.deepEqual(backChild, [37, 2, -1, 5, 93, -1, 2, 48]);
  assert.equal(await cmd(backChild, [44.9, 55.9]), 0);
  assert.deepEqual([mb.child.x, mb.child.y, mb.child.z], [44, 55, 66], '2-arg form preserves z');
  assert.deepEqual([mf.child.x, mf.child.y], [0, 0], 'main front child untouched');

  // #33 cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.48 indexed-0 main-back grandchild.
  const backGrand = siglusStagePath([65, -1, 0, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 48]);
  assert.deepEqual(backGrand, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 48]);
  assert.equal(await cmd(backGrand, [77, 88, 99]), 0);
  assert.deepEqual([mb.grand.x, mb.grand.y, mb.grand.z], [77, 88, 99]);
  assert.deepEqual([mf.grand.x, mf.grand.y], [0, 0], 'main front grandchild untouched');

  // #45 cmd:65.-1.*.2.2.-1.*.48 indexed-0 main-back root, negative coords stay raw.
  const backRoot = siglusStagePath([65, -1, 0, 2, 2, -1, 5, 48]);
  assert.deepEqual(backRoot, [37, 2, -1, 5, 48]);
  assert.equal(await cmd(backRoot, [-1, -2, -3]), 0);
  assert.deepEqual([mb.root.x, mb.root.y, mb.root.z], [-1, -2, -3]);
  assert.deepEqual([mf.root.x, mf.root.y], [0, 0], 'main front root untouched by back writes');

  // #51 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.48 indexed-0 main-front grandchild.
  const frontGrand = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 48]);
  assert.deepEqual(frontGrand, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 48]);
  assert.equal(await cmd(frontGrand, [101, 102, 103]), 0);
  assert.deepEqual([mf.grand.x, mf.grand.y, mf.grand.z], [101, 102, 103]);
  assert.deepEqual([mb.grand.x, mb.grand.y], [77, 88], 'main back grandchild untouched');

  // #58 cmd:65.-1.*.0.-1.*.2.-1.*.48 nested-zero sel-1 main-front root, 2-arg form.
  const frontRoot = siglusStagePath([65, -1, 0, 0, -1, 1, 2, -1, 5, 48]);
  assert.deepEqual(frontRoot, [38, 2, -1, 5, 48]);
  assert.equal(await cmd(frontRoot, [201, 202]), 0);
  assert.deepEqual([mf.root.x, mf.root.y, mf.root.z], [201, 202, 203], '2-arg form preserves z');
  assert.deepEqual([mb.root.x, mb.root.y], [-1, -2], 'main back root untouched');
});

test('exb1 intEvent sets (72/71/67/51/76/68) store raw targets; front/system-front anchored, back/system-back not', async () => {
  const {cmd, ef, eb, mf, mb} = makeState();
  mf.root.transparency = 200;
  mb.root.transparency = 201;
  eb.root.transparency = 190;
  ef.child.transparency = 180;
  mf.root.rotateZ = 10;
  mf.root.scale = [1000, 1000];
  mf.child.x = 15;
  ef.child.x = 16;
  eb.root.x = 17;
  mf.great.scale = [1000, 500];

  // #6 cmd:65.-1.*.1.2.-1.*.72.0 indexed-0 main-front root tr_eve.set: raw
  // target 300 (no [0,255] clamp, leaf 0x55db90), opacity tuple carries
  // the previous transparency as `from`.
  const frontTr = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 72, 0]);
  assert.deepEqual(frontTr, [38, 2, -1, 5, 72, 0]);
  assert.equal(await cmd(frontTr, [300, 1000, 10, 2]), 0);
  assert.equal(mf.root.transparency, 300, 'event target stored unclamped');
  assert.deepEqual(mf.root.opacity.slice(0, 4), [300, 1000, 10, 2]);
  assert.equal(mf.root.opacity[4], 200, 'opacity from defaults to current transparency');
  const frontTrEv = mf.root.intEvents.get('ch:72');
  assert.deepEqual(
    [
      frontTrEv.mode,
      frontTrEv.from,
      frontTrEv.target,
      frontTrEv.duration,
      frontTrEv.delay,
      frontTrEv.easing,
    ],
    [0, 200, 300, 1000, 10, 2],
  );
  assert.equal(frontTrEv.anchored, true, 'main front events anchor to the stage clock');
  assert.equal(mb.root.transparency, 201, 'main back root untouched');

  // #53 cmd:65.0.-1.*.2.-1.*.72.0 zero-alias excall-back root tr_eve.set.
  const backTr = siglusStagePath([65, 0, -1, 0, 2, -1, 5, 72, 0]);
  assert.deepEqual(backTr, [65, 2, 2, -1, 5, 72, 0]);
  assert.equal(await cmd(backTr, [280, 900, 5, 1]), 0);
  assert.equal(eb.root.transparency, 280);
  assert.equal(eb.root.opacity[4], 190, 'from defaults to current transparency');
  assert.equal(
    eb.root.intEvents.get('ch:72').anchored,
    undefined,
    'excall back events stay unanchored (frozen stage clock)',
  );

  // #67 cmd:65.1.2.-1.*.93.-1.*.93.-1.*.72.0 direct excall-front grandchild tr_eve.set.
  ef.grand.transparency = 180;
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 72, 0], [260, 800, 0, 0]), 0);
  assert.equal(ef.grand.transparency, 260);
  assert.equal(ef.grand.opacity[4], 180);
  assert.equal(ef.grand.intEvents.get('ch:72').anchored, true, 'excall front events anchor');
  assert.equal(ef.child.transparency, 180, 'excall front child untouched by grandchild set');

  // #7 cmd:65.-1.*.1.2.-1.*.71.0 indexed-0 main-front root rotate_z_eve.set
  // (JT[71] 0x55a531 -> leaf 0x55db90 on +0x618): truncates, from = current.
  const rotZ = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 71, 0]);
  assert.deepEqual(rotZ, [38, 2, -1, 5, 71, 0]);
  assert.equal(await cmd(rotZ, [45.9, 1000, 10, 3]), 0);
  assert.equal(mf.root.rotateZ, 45);
  assert.deepEqual(
    [mf.root.intEvents.get('ch:71').from, mf.root.intEvents.get('ch:71').target],
    [10, 45],
  );
  assert.equal(mf.root.intEvents.get('ch:71').anchored, true);
  assert.equal(mf.root.rotateX, undefined, 'rotate_x untouched by rotate_z set');

  // #17 cmd:65.-1.*.1.2.-1.*.67.0 indexed-0 main-front root scale_x_eve.set.
  const scaleX = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 67, 0]);
  assert.deepEqual(scaleX, [38, 2, -1, 5, 67, 0]);
  assert.equal(await cmd(scaleX, [2000, 1000, 0, 0]), 0);
  assert.deepEqual(mf.root.scale, [2000, 1000], 'scale_x set preserves scale_y');
  assert.equal(mf.root.scaleEvents.x.from, 1000);
  assert.equal(mf.root.scaleEvents.x.anchored, true);
  assert.equal(mf.root.intEvents.get('ch:67').target, 2000);

  // #43 cmd:65.-1.*.1.2.-1.*.93.-1.*.51.0 main-front child x_eve.set mirrors
  // positionEvents.x (the [38,...] specialized branch).
  const frontX = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 51, 0]);
  assert.deepEqual(frontX, [38, 2, -1, 5, 93, -1, 2, 51, 0]);
  assert.equal(await cmd(frontX, [120, 800, 5, 1]), 0);
  assert.equal(mf.child.x, 120);
  assert.equal(mf.child.positionEvents.x.from, 15);
  assert.equal(mf.child.positionEvents.x.anchored, true);
  assert.equal(mf.child.horizontalMotion, undefined, 'main-front x_eve uses positionEvents');

  // #48 cmd:65.1.2.-1.*.93.-1.*.51.0 direct excall-front child x_eve.set
  // takes the path[0]===65 horizontalMotion branch with anchoring.
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 51, 0], [121, 800, 5, 1]), 0);
  assert.equal(ef.child.x, 121);
  assert.equal(ef.child.horizontalMotion.from, 16);
  assert.equal(ef.child.horizontalMotion.anchored, true, 'excall front x_eve anchors');
  assert.equal(ef.child.positionEvents, undefined, 'no DOM position mirror on the excall branch');
  assert.equal(ef.child.intEvents.get('ch:51').anchored, true);

  // #23 cmd:65.0.-1.*.2.-1.*.51.0 zero-alias excall-back root x_eve.set:
  // same horizontalMotion branch, unanchored on the frozen back clock.
  const backX = siglusStagePath([65, 0, -1, 0, 2, -1, 5, 51, 0]);
  assert.deepEqual(backX, [65, 2, 2, -1, 5, 51, 0]);
  assert.equal(await cmd(backX, [122, 800, 5, 1]), 0);
  assert.equal(eb.root.x, 122);
  assert.equal(eb.root.horizontalMotion.from, 17);
  assert.equal(eb.root.horizontalMotion.anchored, undefined, 'excall back x_eve unanchored');
  assert.equal(eb.root.intEvents.get('ch:51').anchored, undefined);

  // #61 cmd:65.-1.*.1.2.-1.*.76.0 indexed-0 main-front root dark_eve.set:
  // raw target into colorProps.dark (JT[76] 0x55a737).
  const dark = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 76, 0]);
  assert.deepEqual(dark, [38, 2, -1, 5, 76, 0]);
  assert.equal(await cmd(dark, [300, 1000, 0, 0]), 0);
  assert.equal(mf.root.colorProps.dark, 300, 'dark_eve target raw');
  assert.equal(mf.root.colorProps.bright, undefined);
  assert.equal(mf.root.intEvents.get('ch:76').target, 300);

  // #76 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.67.0 and
  // #77 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.68.0 depth-3 main-front
  // scale_x/scale_y eve sets preserve the other axis.
  const deepScaleXRaw = [65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 67, 0];
  const deepScaleX = siglusStagePath(deepScaleXRaw);
  assert.deepEqual(deepScaleX, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 67, 0]);
  assert.equal(await cmd(deepScaleX, [1500, 700, 0, 0]), 0);
  assert.deepEqual(mf.great.scale, [1500, 500], 'depth-3 scale_x preserves scale_y');
  assert.equal(mf.great.scaleEvents.x.anchored, true);
  const deepScaleYRaw = [65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 68, 0];
  const deepScaleY = siglusStagePath(deepScaleYRaw);
  assert.deepEqual(deepScaleY, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 68, 0]);
  assert.equal(await cmd(deepScaleY, [250, 700, 0, 0]), 0);
  assert.deepEqual(mf.great.scale, [1500, 250], 'depth-3 scale_y preserves scale_x');
  assert.deepEqual(mb.great.scale, undefined, 'main back depth-3 untouched');
});

test('exb1 intEvent waits (72.4/72.10/71.4/76.4/67.4) clear one-shots; delay asserted as a range', async () => {
  const {state, cmd, ef, mf, delayCalls} = makeState();

  // #10 cmd:65.-1.*.1.2.-1.*.72.4 indexed-0 main-front root tr_eve.wait.
  const frontTrSet = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 72, 0]);
  assert.equal(await cmd(frontTrSet, [90, 60000, 0, 0]), 0);
  const frontTrWait = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 72, 4]);
  assert.deepEqual(frontTrWait, [38, 2, -1, 5, 72, 4]);
  assert.equal(await cmd(frontTrWait), 0);
  assert.equal(delayCalls.length, 1);
  assert.ok(delayCalls[0][0] > 0 && delayCalls[0][0] <= 60000, 'wait delay within duration');
  assert.equal(delayCalls[0][1], false, 'op4 wait is not skippable');
  assert.equal(mf.root.opacity, undefined, 'wait clears the opacity animation');
  assert.equal(mf.root.intEvents.has('ch:72'), false, 'wait clears the one-shot event');
  assert.equal(mf.root.transparency, 90, 'wait preserves the settled target');

  // #47 cmd:65.1.2.-1.*.72.4 direct excall-front root tr_eve.wait.
  assert.equal(await cmd([65, 1, 2, -1, 5, 72, 0], [91, 60000, 0, 0]), 0);
  assert.equal(await cmd([65, 1, 2, -1, 5, 72, 4]), 0);
  assert.equal(delayCalls.length, 2);
  assert.ok(delayCalls[1][0] > 0 && delayCalls[1][0] <= 60000, 'excall wait delay within duration');
  assert.equal(ef.root.opacity, undefined);
  assert.equal(ef.root.transparency, 91);

  // #56 cmd:65.1.2.-1.*.72.10 direct excall-front root tr_eve.wait_key:
  // a skipped (key) wait reports 1, an unskipped wait reports 0.
  assert.equal(await cmd([65, 1, 2, -1, 5, 72, 0], [92, 60000, 0, 0]), 0);
  state.delayResult = 1;
  assert.equal(await cmd([65, 1, 2, -1, 5, 72, 10]), 1, 'wait_key reports the skip');
  assert.equal(delayCalls.at(-1)[1], true, 'op10 wait is skippable');
  assert.equal(await cmd([65, 1, 2, -1, 5, 72, 0], [93, 60000, 0, 0]), 0);
  state.delayResult = 0;
  assert.equal(await cmd([65, 1, 2, -1, 5, 72, 10]), 0, 'unskipped wait_key returns 0');
  assert.equal(ef.root.transparency, 93);

  // #60 cmd:65.-1.*.1.2.-1.*.71.4 indexed-0 main-front root rotate_z_eve.wait.
  const rotSet = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 71, 0]);
  assert.equal(await cmd(rotSet, [45, 60000, 0, 0]), 0);
  const rotWait = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 71, 4]);
  assert.deepEqual(rotWait, [38, 2, -1, 5, 71, 4]);
  const rotDelays = delayCalls.length;
  assert.equal(await cmd(rotWait), 0);
  assert.equal(delayCalls.length, rotDelays + 1);
  assert.ok(delayCalls.at(-1)[0] > 0 && delayCalls.at(-1)[0] <= 60000);
  assert.equal(mf.root.intEvents.has('ch:71'), false, 'rotate_z one-shot cleared');
  assert.equal(mf.root.rotateZ, 45, 'settled rotate_z preserved');

  // #32 cmd:65.-1.*.1.2.-1.*.93.-1.*.76.4 main-front child dark_eve.wait.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 76, 0], [77, 60000, 0, 0]), 0);
  const darkWait = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 76, 4]);
  assert.deepEqual(darkWait, [38, 2, -1, 5, 93, -1, 2, 76, 4]);
  assert.equal(await cmd(darkWait), 0);
  assert.equal(mf.child.colorProps.dark, 77, 'settled dark value preserved');
  assert.equal(mf.child.intEvents.has('ch:76'), false, 'dark one-shot cleared');

  // #40 cmd:65.-1.*.1.2.-1.*.93.-1.*.67.4 main-front child scale_x_eve.wait.
  mf.child.scale = [1000, 1000];
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 67, 0], [2000, 60000, 0, 0]), 0);
  const scaleWait = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 67, 4]);
  assert.deepEqual(scaleWait, [38, 2, -1, 5, 93, -1, 2, 67, 4]);
  assert.equal(await cmd(scaleWait), 0);
  assert.equal(mf.child.scaleEvents?.x, undefined, 'wait clears the DOM scale mirror');
  assert.equal(mf.child.intEvents.has('ch:67'), false);
  assert.deepEqual(mf.child.scale, [2000, 1000], 'settled scale preserved');
});

test('exb1 rep lists: y_rep resize (63.2) and rep-eve slots (112/113) across pages', async () => {
  const {state, cmd, ef, eb, mf, mb, delayCalls} = makeState();

  // #30 cmd:65.-1.*.1.2.-1.*.93.-1.*.63.2 indexed-0 main-front child y_rep.resize.
  mf.child.positionOffsets = {y: [20, 21]};
  mf.child.offsetEvents = {
    y: new Map([
      [0, {from: 0, started: 0, time: {duration: 10, delay: 0}}],
      [1, {from: 0, started: 0, time: {duration: 10, delay: 0}}],
    ]),
  };
  const frontResize = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 63, 2]);
  assert.deepEqual(frontResize, [38, 2, -1, 5, 93, -1, 2, 63, 2]);
  assert.equal(await cmd(frontResize, [4]), 0);
  assert.equal(mf.child.positionOffsets.y.length, 4, 'grow extends the list');
  assert.deepEqual([mf.child.positionOffsets.y[0], mf.child.positionOffsets.y[1]], [20, 21]);
  assert.equal(mf.child.positionOffsets.y[2] ?? 0, 0, 'grown slot reads the 0 default');
  assert.equal(mf.child.offsetEvents.y.has(1), true, 'in-range slot events survive grow');
  assert.equal(await cmd(frontResize, [1]), 0);
  assert.equal(mf.child.positionOffsets.y.length, 1, 'shrink truncates the list');
  assert.equal(mf.child.offsetEvents.y.has(1), false, 'truncated slot events destroyed');
  assert.equal(mf.child.offsetEvents.y.has(0), true, 'kept slot event survives');

  // #68 cmd:65.0.-1.*.2.-1.*.93.-1.*.63.2 zero-alias excall-back child y_rep.resize.
  eb.child.positionOffsets = {y: [30]};
  const backResize = siglusStagePath([65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 63, 2]);
  assert.deepEqual(backResize, [65, 2, 2, -1, 5, 93, -1, 2, 63, 2]);
  assert.equal(await cmd(backResize, [3]), 0);
  assert.equal(eb.child.positionOffsets.y.length, 3);
  assert.equal(eb.child.positionOffsets.y[0], 30);
  assert.equal(eb.child.positionOffsets.y[1] ?? 0, 0, 'grown excall-back slot reads 0');
  assert.equal(mb.child.positionOffsets, undefined, 'main back child untouched');

  // #41 cmd:65.-1.*.1.2.-1.*.93.-1.*.113.-1.*.0 main-front child y_rep_eve slot set.
  mf.child.positionOffsets = {y: [20, 21]};
  const slotSet = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 113, -1, 0, 0]);
  assert.deepEqual(slotSet, [38, 2, -1, 5, 93, -1, 2, 113, -1, 0, 0]);
  assert.equal(await cmd(slotSet, [88, 1000, 10, 2]), 0);
  assert.equal(mf.child.positionOffsets.y[0], 88);
  const slotEv = mf.child.offsetEvents.y.get(0);
  assert.equal(slotEv.from, 20, 'slot from defaults to the current offset');
  assert.deepEqual([slotEv.time.duration, slotEv.time.delay], [1000, 10]);
  assert.equal(slotEv.anchored, true, 'main front slot event anchors');

  // #42 cmd:65.-1.*.1.2.-1.*.93.-1.*.113.-1.*.4 main-front child y_rep_eve slot wait.
  const slotWait = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 113, -1, 0, 4]);
  assert.deepEqual(slotWait, [38, 2, -1, 5, 93, -1, 2, 113, -1, 0, 4]);
  const slotDelays = delayCalls.length;
  assert.equal(await cmd(slotWait), 0);
  assert.equal(delayCalls.length, slotDelays + 1, 'slot wait delayed');
  assert.ok(
    delayCalls.at(-1)[0] > 0 && delayCalls.at(-1)[0] <= 1010,
    'slot wait within duration+delay',
  );
  assert.equal(delayCalls.at(-1)[1], false, 'op4 slot wait is not skippable');
  assert.equal(mf.child.offsetEvents.y.has(0), false, 'slot wait clears the one-shot');
  assert.equal(mf.child.positionOffsets.y[0], 88, 'settled slot offset preserved');

  // #66 cmd:65.1.2.-1.*.93.-1.*.93.-1.*.113.-1.*.0 direct excall-front grandchild slot set.
  ef.grand.positionOffsets = {y: [40]};
  assert.equal(
    await cmd([65, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 113, -1, 0, 0], [99, 500, 0, 0]),
    0,
  );
  assert.equal(ef.grand.positionOffsets.y[0], 99);
  assert.equal(ef.grand.offsetEvents.y.get(0).from, 40);
  assert.equal(ef.grand.offsetEvents.y.get(0).anchored, true, 'excall front slot anchors');
  assert.equal(eb.grand.positionOffsets, undefined, 'excall back grandchild untouched');

  // #34 cmd:65.0.-1.*.2.-1.*.93.-1.*.112.-1.*.4 zero-alias excall-back child
  // x_rep_eve slot wait: unanchored back events run on the frozen stage
  // clock, so the wait is exactly duration+delay (no wall-clock term).
  eb.child.positionOffsets = {x: [10]};
  const backSlotSet = siglusStagePath([65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 112, -1, 0, 0]);
  assert.deepEqual(backSlotSet, [65, 2, 2, -1, 5, 93, -1, 2, 112, -1, 0, 0]);
  assert.equal(await cmd(backSlotSet, [55, 60000, 0, 0]), 0);
  assert.equal(eb.child.positionOffsets.x[0], 55);
  assert.equal(
    eb.child.offsetEvents.x.get(0).anchored,
    undefined,
    'excall back slot event unanchored',
  );
  const backSlotWait = siglusStagePath([65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 112, -1, 0, 4]);
  assert.deepEqual(backSlotWait, [65, 2, 2, -1, 5, 93, -1, 2, 112, -1, 0, 4]);
  const rendersBefore = state.renderCount ?? 0;
  assert.equal(await cmd(backSlotWait), 0);
  assert.equal(delayCalls.at(-1)[0], 60000, 'back slot wait uses the full frozen-clock remaining');
  assert.equal(delayCalls.at(-1)[1], false);
  assert.ok((state.renderCount ?? 0) > rendersBefore, 'slot wait renders first');
  assert.equal(eb.child.offsetEvents.x.has(0), false, 'slot wait clears the event');
  assert.equal(eb.child.positionOffsets.x[0], 55, 'settled offset preserved');
});

test('exb1 button states (95/96/97) and set_button (42) group offset splits excall vs main pages', async () => {
  const {cmd, ef, eb, mf} = makeState();
  const zeroAliasChild = [65, 2, 2, -1, 5, 93, -1, 2].join('.');

  // #3 cmd:65.0.-1.*.2.-1.*.93.-1.*.96 zero-alias excall-back child select (3).
  eb.child.disabled = true;
  eb.child.buttonState = 'disable';
  const sel96 = siglusStagePath([65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 96]);
  assert.deepEqual(sel96, [65, 2, 2, -1, 5, 93, -1, 2, 96], zeroAliasChild + '.96 resolved');
  assert.equal(await cmd(sel96), 0);
  assert.equal(eb.child.buttonState, 'select');
  assert.equal(eb.child.disabled, false);

  // #5 cmd:65.0.-1.*.2.-1.*.93.-1.*.95 zero-alias excall-back child normal (0).
  const norm95 = siglusStagePath([65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 95]);
  assert.deepEqual(norm95, [65, 2, 2, -1, 5, 93, -1, 2, 95]);
  assert.equal(await cmd(norm95), 0);
  assert.equal(eb.child.buttonState, 'normal');
  assert.equal(eb.child.disabled, false);

  // #13 cmd:65.0.-1.*.2.-1.*.93.-1.*.97 zero-alias excall-back child disable (4).
  const dis97 = siglusStagePath([65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 97]);
  assert.deepEqual(dis97, [65, 2, 2, -1, 5, 93, -1, 2, 97]);
  assert.equal(await cmd(dis97), 0);
  assert.equal(eb.child.buttonState, 'disable');
  assert.equal(eb.child.disabled, true);
  assert.equal(ef.child.buttonState, undefined, 'excall front child untouched');

  // #31 cmd:65.2.2.-1.*.93.-1.*.97 direct excall-back child disable.
  eb.child.buttonState = 'normal';
  eb.child.disabled = false;
  assert.equal(await cmd([65, 2, 2, -1, 5, 93, -1, 2, 97]), 0);
  assert.equal(eb.child.buttonState, 'disable', 'direct spelling lands on the same child');
  assert.equal(eb.child.disabled, true);

  // #25 cmd:65.2.2.-1.*.93.-1.*.42 direct excall-back child set_button:
  // the excall group offset (+100000) applies to the resolved group.
  assert.equal(await cmd([65, 2, 2, -1, 5, 93, -1, 2, 42], [11, 9, 3, 0]), 0);
  assert.deepEqual(eb.child.button, {id: 11, group: 100009, groupNo: 9, actionNo: 3, seNo: 0});

  // #46 cmd:65.0.-1.*.2.-1.*.93.-1.*.42 zero-alias excall-back child
  // set_button short form: later slots take the 0 initializers.
  const btn46 = siglusStagePath([65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 42]);
  assert.deepEqual(btn46, [65, 2, 2, -1, 5, 93, -1, 2, 42]);
  assert.equal(await cmd(btn46, [12, 4]), 0);
  assert.deepEqual(eb.child.button, {id: 12, group: 100004, groupNo: 4, actionNo: 0, seNo: 0});

  // #71 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.42 zero-alias excall-back grandchild.
  const btn71 = siglusStagePath([65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 42]);
  assert.deepEqual(btn71, [65, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 42]);
  assert.equal(await cmd(btn71, [13, 5, 2, 1]), 0);
  assert.deepEqual(eb.grand.button, {id: 13, group: 100005, groupNo: 5, actionNo: 2, seNo: 1});

  // #69 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.42 indexed-0 main-front
  // grandchild: resolved [38,...] carries NO excall group offset.
  const btn69 = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 42]);
  assert.deepEqual(btn69, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 42]);
  assert.equal(await cmd(btn69, [14, 6, 2, 1]), 0);
  assert.deepEqual(mf.grand.button, {id: 14, group: 6, groupNo: 6, actionNo: 2, seNo: 1});
  assert.deepEqual(
    eb.grand.button,
    {id: 13, group: 100005, groupNo: 5, actionNo: 2, seNo: 1},
    'excall back grandchild untouched by the main-front write',
  );
});

test('exb1 text/number/media: set_string_param (104), set_string (99), create/set number (132/133/134), save-thumb (116)', async () => {
  const {cmd, ef, eb, mf, displayCalls} = makeState();
  const textPreset = (value) => ({
    value,
    font: 'F',
    bold: false,
    shadow: 0,
    size: 0,
    spaceX: 0,
    spaceY: 0,
    maxChars: 0,
    color: 0,
    shadowColor: 0,
    outlineColor: 0,
    shadowMode: 0,
  });

  // #27 cmd:65.1.2.-1.*.93.-1.*.116 direct excall-front child create_save_thumb.
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 116], [3, 1, 30, 40]), 0);
  const thumb = ef.root.children.get(2);
  assert.equal(thumb.type, 10);
  assert.equal(thumb.name, '');
  assert.equal(thumb.frames[0].width, 64, 'saved thumbnail frame loaded');
  assert.deepEqual([thumb.x, thumb.y, thumb.visible], [30, 40, true]);
  assert.deepEqual(displayCalls.at(-1), ['savedThumbnail', 'thumb3']);
  // Native visible tail (0x55b34c setne on arg1) is unconditional on the
  // thumbnail load: a slot with no save still stores disp from arg1.
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 116], [9, 1, 31, 41]), 0);
  const thumbMissing = ef.root.children.get(2);
  assert.equal(thumbMissing.type, 10);
  assert.deepEqual(thumbMissing.frames, [], 'no thumbnail frame for an empty slot');
  assert.deepEqual(
    [thumbMissing.x, thumbMissing.y, thumbMissing.visible],
    [31, 41, true],
    'disp=1 stored even without a thumbnail (0x55b357 setne)',
  );
  // The 1-arg form defaults disp=0 (init(1) reset stands).
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 116], [3]), 0);
  assert.equal(ef.root.children.get(2).visible, false, '1-arg create_save_thumb disp defaults 0');

  // #4 cmd:65.1.2.-1.*.93.-1.*.104 direct excall-front child set_string_param.
  const efChild = ef.root.children.get(2);
  efChild.type = 3;
  efChild.text = textPreset('hi');
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 104], [20, 4, 5, 9]), 0);
  assert.deepEqual(
    [efChild.text.size, efChild.text.spaceX, efChild.text.spaceY, efChild.text.maxChars],
    [20, 4, 5, 9],
  );
  assert.deepEqual(
    [
      efChild.text.color,
      efChild.text.shadowColor,
      efChild.text.outlineColor,
      efChild.text.shadowMode,
    ],
    [101, 102, 103, -1],
    '4-arg form defaults colors to MWND.* with shadowMode -1',
  );
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 104], [22, 1, 2, 3, 111, 112, 2, 113]), 0);
  assert.deepEqual(
    [
      efChild.text.color,
      efChild.text.shadowColor,
      efChild.text.shadowMode,
      efChild.text.outlineColor,
    ],
    [111, 112, 2, 113],
    '8-arg form stores every slot',
  );
  assert.equal(efChild.text.value, 'hi', 'param writes preserve the string value');

  // #35 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.104 zero-alias excall-back
  // grandchild set_string_param, 7-arg form (outline defaults).
  eb.grand.type = 3;
  eb.grand.text = textPreset('deep');
  const param35 = siglusStagePath([65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 104]);
  assert.deepEqual(param35, [65, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 104]);
  assert.equal(await cmd(param35, [18, 2, 3, 7, 201, 202, 1]), 0);
  assert.deepEqual(
    [
      eb.grand.text.size,
      eb.grand.text.color,
      eb.grand.text.shadowColor,
      eb.grand.text.shadowMode,
      eb.grand.text.outlineColor,
    ],
    [18, 201, 202, 1, 103],
    '7-arg form defaults only the outline color',
  );

  // #20 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.99 zero-alias excall-back
  // grandchild set_string: assigns +0xd9c on the type-3 object, gated off
  // for other types (0x55bb03).
  const str20 = siglusStagePath([65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 99]);
  assert.deepEqual(str20, [65, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 99]);
  assert.equal(await cmd(str20, ['hello']), 0);
  assert.equal(eb.grand.text.value, 'hello');
  assert.equal(eb.grand.text.size, 18, 'set_string preserves the param block');
  eb.grand.type = 2;
  assert.equal(await cmd(str20, ['nope']), 0);
  assert.equal(eb.grand.text.value, 'hello', 'type-2 object ignores set_string');

  // #14/#15/#16 create_number -> set_number -> set_number_param chain on
  // the excall-back grandchild (replaces the text object wholesale).
  const numCalls = () => displayCalls.filter((c) => c[0] === 'numberGraphic').length;
  const create132 = siglusStagePath([65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 132]);
  assert.deepEqual(create132, [65, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 132]);
  const beforeNum = numCalls();
  assert.equal(await cmd(create132, ['digits', 1, 10, 20]), 0);
  const numObj = eb.child.children.get(3);
  assert.equal(numObj.type, 5);
  assert.equal(numObj.name, 'digits');
  assert.deepEqual([numObj.x, numObj.y, numObj.visible], [10, 20, true]);
  assert.deepEqual(numObj.number, {
    value: 0,
    ketaMax: 0,
    dispZero: 0,
    dispSign: 0,
    tumeruSign: 0,
    spaceMod: 0,
    space: 0,
  });
  assert.equal(numCalls(), beforeNum + 1, 'create_number loads the digit graphic');
  assert.equal(numObj.text, undefined, 'number create replaces the text block');

  // #15 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.133 set_number truncates and
  // rebuilds the digit graphic only on change (0x55bd36).
  const num133 = siglusStagePath([65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 133]);
  assert.deepEqual(num133, [65, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 133]);
  assert.equal(await cmd(num133, [42.9]), 0);
  assert.equal(numObj.number.value, 42, 'set_number truncates to int32');
  assert.equal(numCalls(), beforeNum + 2, 'changed value rebuilds the graphic');
  assert.equal(await cmd(num133, [42]), 0);
  assert.equal(numCalls(), beforeNum + 2, 'same value skips the rebuild');

  // #16 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.134 set_number_param (0x55bd5d).
  const num134 = siglusStagePath([65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 134]);
  assert.deepEqual(num134, [65, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 134]);
  assert.equal(await cmd(num134, [5, 1, 0, 1, 2, 3]), 0);
  assert.deepEqual(
    [
      numObj.number.ketaMax,
      numObj.number.dispZero,
      numObj.number.dispSign,
      numObj.number.tumeruSign,
      numObj.number.spaceMod,
      numObj.number.space,
    ],
    [5, 1, 0, 1, 2, 3],
  );
  assert.equal(numCalls(), beforeNum + 3, 'changed params rebuild the graphic');
  assert.equal(await cmd(num134, [5, 1, 0, 1, 2, 3]), 0);
  assert.equal(numCalls(), beforeNum + 3, 'unchanged params skip the rebuild');
  assert.equal(numObj.pattern, 0);
  assert.equal(mf.grand.name, 'mf-grand', 'main front grandchild untouched throughout');
});

test('exb1 frame_action (52.1/52.2), all_eve wait (91.1), f get_size (111.9), size_y (25), set_center_rep (159), GAN detours', async () => {
  const {state, cmd, ef, eb, mf, mb, delayCalls, faStarts, faEnds} = makeState();

  // #39 cmd:65.1.2.-1.*.93.-1.*.52.1 direct excall-front child frame_action.start.
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 52, 1], [1000, 'fa_scene', 7, 8]), 0);
  assert.equal(faStarts.length, 1);
  assert.deepEqual(faStarts[0], [
    [65, 1, 2, -1, 5, 93, -1, 2, 52],
    't',
    1000,
    'fa_scene',
    [7, 8],
    false,
  ]);
  // The $sys_change_mark special form sets patternCycle instead of starting.
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 52, 1], [0, '$sys_change_mark']), 0);
  assert.equal(faStarts.length, 1, 'change-mark form does not start a frame action');
  assert.equal(ef.child.patternCycle.count, 11);
  assert.equal(ef.child.patternCycle.duration, 1000);
  assert.equal(ef.child.patternCycle.anchored, true, 'excall front pattern cycle anchors');
  assert.ok(Number.isFinite(ef.child.patternCycle.started));

  // #49 cmd:65.1.2.-1.*.93.-1.*.52.2 direct excall-front child frame_action.end.
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 52, 2]), 0);
  assert.deepEqual(faEnds, [[65, 1, 2, -1, 5, 93, -1, 2, 52]]);

  // #72 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.52.2 zero-alias excall-back grandchild end.
  const fa72 = siglusStagePath([65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 52, 2]);
  assert.deepEqual(fa72, [65, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 52, 2]);
  assert.equal(await cmd(fa72), 0);
  assert.deepEqual(faEnds.at(-1), [65, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 52]);
  assert.equal(faStarts.length, 1, 'back grandchild end starts nothing');

  // #65 cmd:65.1.2.-1.*.91.1 direct excall-front root all_eve.wait: renders
  // first, waits out the longest one-shot, clears mode-0 events only.
  const now = performance.now();
  ef.root.opacity = [90, 5000, 0, 0, 200];
  ef.root.opacityStarted = now;
  ef.root.intEvents = new Map([
    [
      'ch:72',
      {
        mode: 0,
        from: 200,
        target: 90,
        duration: 5000,
        delay: 0,
        easing: 0,
        started: now,
        endAt: now + 5000,
      },
    ],
    [
      'ch:51',
      {
        mode: 1,
        from: 0,
        target: 1,
        duration: 100,
        delay: 0,
        easing: 0,
        started: 0,
        endAt: Infinity,
      },
    ],
  ]);
  assert.equal(await cmd([65, 1, 2, -1, 5, 91, 1]), 0);
  assert.ok((state.renderCount ?? 0) >= 1, 'all_eve.wait renders first (0x55a85f op1)');
  assert.ok(delayCalls.length >= 1, 'all_eve.wait delayed for the running one-shot');
  assert.ok(
    delayCalls.at(-1)[0] > 0 && delayCalls.at(-1)[0] <= 5000,
    'waited no longer than the longest channel',
  );
  assert.equal(ef.root.opacity, undefined);
  assert.equal(ef.root.intEvents.has('ch:72'), false, 'one-shot cleared by all_eve wait');
  assert.equal(ef.root.intEvents.has('ch:51'), true, 'loop event survives the wait');

  // #55 cmd:65.1.2.-1.*.111.9 direct excall-front root f.get_size.
  ef.root.flags = [11, 22, 33];
  assert.equal(await cmd([65, 1, 2, -1, 5, 111, 9]), 3);
  assert.equal(await cmd([65, 1, 2, -1, 5, 111, 2], [5]), 0, 'f.resize grows the flag list');
  assert.deepEqual(ef.root.flags, [11, 22, 33, 0, 0]);
  assert.equal(await cmd([65, 1, 2, -1, 5, 111, 9]), 5, 'get_size reads the resized length');
  assert.equal(mf.root.flags, undefined, 'main front root flags untouched');

  // #50 cmd:65.-1.*.1.2.-1.*.93.-1.*.25 indexed-0 main-front child size_y:
  // overload 0 queries pattern 0, overload 1 queries arg0, >=2 pushes 0
  // (JT[25] 0x55a9d3, xor eax at 0x55a9e3).
  mf.child.frames = [
    {width: 100, height: 50, x: 0, y: 0, centerX: 0, centerY: 0},
    {width: 101, height: 60, x: 0, y: 0, centerX: 0, centerY: 0},
  ];
  const sizeY = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 25]);
  assert.deepEqual(sizeY, [38, 2, -1, 5, 93, -1, 2, 25]);
  assert.equal(await cmd(sizeY), 50, 'no-arg form queries pattern 0');
  assert.equal(await cmd(sizeY, [1]), 60, 'one-arg form queries arg0 pattern');
  assert.equal(await cmd(sizeY, [1, 999]), 0, 'two-arg overload pushes 0');
  assert.equal(await cmd(sizeY, [-1]), 0, 'negative pattern reads 0');
  const sizeYMissing = siglusStagePath([65, -1, 0, 1, 2, -1, 99, 25]);
  assert.deepEqual(sizeYMissing, [38, 2, -1, 99, 25]);
  assert.equal(await cmd(sizeYMissing), 0, 'missing root reads 0 without materializing');
  assert.equal(state.objects[0].has(99), false);

  // #75 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.159 main-front depth-3
  // set_center_rep (JT[159] 0x559927): 2-arg form preserves z, 3-arg stores it.
  mf.great.centerRepZ = 88;
  const centerRep = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 159]);
  assert.deepEqual(centerRep, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 159]);
  assert.equal(await cmd(centerRep, [30, -10]), 0);
  assert.deepEqual(mf.great.centerRep, [30, -10]);
  assert.equal(mf.great.centerRepZ, 88, '2-arg form leaves centerRepZ');
  assert.equal(await cmd(centerRep, [40, -20, 9]), 0);
  assert.deepEqual(mf.great.centerRep, [40, -20]);
  assert.equal(mf.great.centerRepZ, 9);
  assert.equal(mb.great.centerRep, undefined, 'main back depth-3 untouched');

  // #37/#38 GAN detours on the indexed-0 main-front child:
  // load_gan (0x1000000 at 0x559456 -> 0x55c914) replaces the loaded file;
  // start_gan (0x1000001 at 0x55c934 -> 0x55c994) stores (sequence, loop)
  // and keeps the file, with the no-arg form presetting loop=1 (0x55c996).
  mf.child.gan = {file: 'old.gan', sequence: 9, loop: false};
  const loadFront = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 16777216]);
  assert.deepEqual(loadFront, [38, 2, -1, 5, 93, -1, 2, 16777216]);
  assert.equal(await cmd(loadFront, ['child.gan']), 0);
  assert.equal(mf.child.gan.file, 'child.gan');
  assert.equal(mf.child.gan.sequence, undefined, 'load_gan clears prior playback state (0x691ea0)');
  const startFront = siglusStagePath([65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 16777217]);
  assert.deepEqual(startFront, [38, 2, -1, 5, 93, -1, 2, 16777217]);
  assert.equal(await cmd(startFront, [3.9, 1]), 0);
  assert.equal(mf.child.gan.file, 'child.gan', 'start_gan keeps the loaded file');
  assert.deepEqual([mf.child.gan.sequence, mf.child.gan.loop], [3, true]);
  assert.ok(Number.isFinite(mf.child.gan.started));
  assert.equal(await cmd(startFront), 0);
  assert.deepEqual(
    [mf.child.gan.sequence, mf.child.gan.loop],
    [0, true],
    'no-arg start_gan: sequence 0, loop preset 1',
  );
  assert.equal(await cmd(startFront, [5, 0]), 0);
  assert.deepEqual([mf.child.gan.sequence, mf.child.gan.loop], [5, false]);

  // #63/#64 GAN detours on the indexed-0 main-back grandchild.
  mb.grand.gan = {file: 'old-grand.gan'};
  const loadBack = siglusStagePath([65, -1, 0, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 16777216]);
  assert.deepEqual(loadBack, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 16777216]);
  assert.equal(await cmd(loadBack, ['grand.gan']), 0);
  assert.equal(mb.grand.gan.file, 'grand.gan');
  const startBack = siglusStagePath([65, -1, 0, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 16777217]);
  assert.deepEqual(startBack, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 16777217]);
  assert.equal(await cmd(startBack, [5, 0]), 0);
  assert.deepEqual([mb.grand.gan.sequence, mb.grand.gan.loop], [5, false]);
  assert.equal(mb.grand.gan.file, 'grand.gan');
  assert.equal(mf.grand.gan, undefined, 'main front grandchild untouched by back GAN writes');
  assert.equal(eb.grand.gan, undefined, 'excall back grandchild untouched');
});
