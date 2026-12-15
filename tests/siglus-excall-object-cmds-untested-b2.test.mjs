import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {siglusObjectCommand} from '../dist/engines/siglus/object-commands.js';
import {siglusStagePath} from '../dist/engines/siglus/object-properties.js';

// Phase 7 Option B slice "12-excall-stage-object-cmds-batch2-remaining".
//
// Closes ALL remaining untested `command` entries on surface
// `excall.stage.object` (status.unit_tested === false in
// verification-ledger.json: 71 entries). Every ledger path below is
// exercised through a literal siglusObjectCommand call site. The
// indexed/zero-alias/nested-zero EXCALL spellings are resolved through
// siglusStagePath first, mirroring the command router, with the resolved
// literal asserted alongside; the direct [65,1,2,...]/[65,2,2,...]
// spellings reach the dispatcher unchanged. Wildcard slots after `-1`
// are concretized as: indexed form index 0 (+ member 1 = main front
// [38,...], member 2 = main back [37,...]), zero-alias sel 0 = excall
// back [65,2,...], nested-zero sel 0/1 = main back/front -- all four
// pages are kept distinct in the fixtures and cross-checked untouched.
//
// Native 1.1.141.3 (SiglusEngine.exe, objdump -d --x86-asm-syntax=intel):
// - Object dispatcher 0x5593a0 jumps through table 0x55ca08; jump-table
//   handlers pinned in the PE test below: 24 size_x 0x55a987 (xor-equal
//   0 push at 0x55a997 for the >=2-arg overload, width leaf 0x5ff3a0
//   calls at 0x55a9ad/0x55a9c2), 35 init 0x55abc3, 36 free 0x55abd1
//   (push 1 / call 0x5f5100 at 0x55abd5), 38 create 0x55abed, 40
//   create_rect 0x55acd6, 42 set_button 0x55c39c, 48 set_pos 0x55972b,
//   49 set_scale 0x559a25, 51 x_eve 0x55a2bc, 52 frame_action 0x55c352,
//   53 change_file 0x55baa5 (frame clear 0x5f5460 at 0x55bab5, name
//   assign +0xd84 at 0x55babb, reload 0x5fa3e0 at 0x55bac8), 54 x_rep
//   0x5596ce (lea ecx,[esi+0x9dc] at 0x5596da -> rep leaf 0x55d9f0),
//   62 get_file_name 0x55ab73 (add esi,0xd84 at 0x55ab73), 63 y_rep
//   0x5596ed (lea ecx,[esi+0xa98] at 0x5596f9), 72 tr_eve 0x55a67e,
//   90 patno_eve 0x55a297 (lea ecx,[esi+0x370] at 0x55a2a9 -> intEvent
//   leaf 0x55db90), 91 all_eve 0x55a85f, 93 child 0x55c8a6 (children
//   receiver [esi+0x13a0] imm at 0x55c8ba, recurse 0x559200 at
//   0x55c8be), 95/96 button state 0x55c4ec/0x55c4fb (dword stores
//   +0x34c = 0/3 at 0x55c4ec/0x55c4fb), 99 set_string 0x55bae7, 104
//   set_string_param 0x55bbad, 111 f-list 0x55ab9e, 112 x_rep_eve
//   0x55a32b, 115 frame_action_ch 0x55c371 (lea ecx,[esi+0x1170] at
//   0x55c37d -> 0x560440), 116 create_save_thumb 0x55b259, 120
//   create_movie 0x55b3ec (auto_free byte preset 1 at 0x55b415),
//   126 movie resume 0x55c26c (mov byte [esi+0x26b],0 at 0x55c26c --
//   the 125 pause twin stores 1 at 0x55c260), 157 source_clip_bottom_eve
//   0x55a659 (lea ecx,[esi+0x77c] at 0x55a66b -> 0x55db90), 158
//   set_center 0x559829, 159 set_center_rep 0x559927, 169 cut count
//   0x55a94f (type cmp 2 at 0x55a955, cmp 5 at 0x55a95a, else push 0),
//   170 create_capture 0x55b36b (init(1) push/call 0x5f5010 at
//   0x55b36f, load call 0x5fab40 at 0x55b382, shared visible/x/y tail
//   at 0x55b275). GAN detours as in batch 1: load_gan cmp 0x1000000 je
//   0x55c914 at 0x559456..0x559462, start_gan cmp 0x1000001 je 0x55c994
//   at 0x55c934..0x55c93e.
//
// Native discrepancies found and fixed in this slice:
// - size_x/size_y (24/25): the width/height leaves 0x5ff3a0/0x5ff5c0 gate
//   on the type field (+0x1ac) -- types 2,5,8,9,10,11 read the graphic
//   vector, 12/13/14 read stored dims, 6 reads movie dims, and types
//   0,1,3,4,7 fall through to xor eax at 0x5ff596. JS returned the TS
//   frame for rect (1) and billboard (7) objects; both now read 0
//   (typeless legacy records keep the frame/movie behavior).
// - change_file (53): JS threw on a missing slot, stringified a missing
//   arg slot as "undefined", and graphic-loaded every type. Native
//   objects are preallocated, slot0 defaults to "", and the reload leaf
//   0x5fa3e0 dispatches on type: graphic types reload the pattern frame,
//   type 5 rebuilds the number graphic, other types keep the cleared
//   frame vector (0x5f5460(0) at 0x55bab5). 53 now materializes like the
//   other setters, defaults the name to "", and reloads per type.
// - free (36): the resource leaf 0x5f5100(1) also releases the movie
//   handle (0x5f5460) and zeroes the emote block; JS kept both. Free now
//   clears the emote block and runs the movie-release sweep.
// - set_string_param (104): JS threw on a missing slot, returned
//   undefined for text-less objects, and consumed color args at lengths
//   5/6. Native forms are exactly 4/7/8 args (0x55bbad) with the leaf's
//   own type-3 gate; 104 now materializes, no-ops handled at 0, and
//   non-canonical lengths take the 4-arg branch.
// - movie resume (126): JS threw on a missing slot; the native pause-flag
//   clear at 0x55c26c is unconditional. Missing slots now return 0.
// - start_gan (16777217): the 3-arg overload's real-time byte (leaf
//   0x6923b0 +0x33) was dropped and the loop flag was Boolean() of the
//   raw double instead of the int32-truncated setne; both now store the
//   truncated byte, checkpointed with the GAN state.
// - create_save_thumb (116) / create_capture (170): x/y now truncate to
//   the int32 dword slots the shared tail at 0x55b275 stores.
// - child-list resize (93.4): the native vector resize 0x55d040 caps the
//   unsigned count at 0xb9c93 (cmp at 0x55d0fd); negative/over-cap counts
//   now throw length_error instead of clamping to 0.
// - tr_eve wait (72.4/72.10): generic-path sets store only the intEvent
//   channel; the wait now delegates to the shared leaf 0x67dd50 so it
//   delays and clears instead of returning immediately.
//
// Known pinned TS conventions retained (documented residuals, covered by
// earlier slices): rep-list resize clamps negative counts to 0, rep-eve
// slot bounds are tracked separately from the rep vectors, all_eve.wait
// keeps loop events alive, create_save_thumb/create_capture use the TS
// type numbering and store-probe order, and GAN stop/start keep the
// contracts-pinned empty-file/name-fallback shapes.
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
  'PE: object dispatcher table, JT slots, and operand pins for the batch-2 commands',
  {skip: optional},
  () => {
    const {operand, u32, callTarget, relTarget, byte} = openAnemoi();
    assert.equal(u32(0x55946a), 0xc1, 'object bound imm at 0x559468');
    const table = operand(0x559479, 0x55ca08);
    const slots = new Map([
      [24, 0x55a987],
      [35, 0x55abc3],
      [36, 0x55abd1],
      [38, 0x55abed],
      [40, 0x55acd6],
      [42, 0x55c39c],
      [48, 0x55972b],
      [49, 0x559a25],
      [51, 0x55a2bc],
      [52, 0x55c352],
      [53, 0x55baa5],
      [54, 0x5596ce],
      [62, 0x55ab73],
      [63, 0x5596ed],
      [72, 0x55a67e],
      [90, 0x55a297],
      [91, 0x55a85f],
      [93, 0x55c8a6],
      [95, 0x55c4ec],
      [96, 0x55c4fb],
      [99, 0x55bae7],
      [104, 0x55bbad],
      [111, 0x55ab9e],
      [112, 0x55a32b],
      [115, 0x55c371],
      [116, 0x55b259],
      [120, 0x55b3ec],
      [126, 0x55c26c],
      [157, 0x55a659],
      [158, 0x559829],
      [159, 0x559927],
      [169, 0x55a94f],
      [170, 0x55b36b],
    ]);
    for (const [index, target] of slots) {
      assert.equal(u32(table + index * 4), target, 'object JT[' + index + ']');
    }
    // 24 size_x: >=2-arg overload xor-pushes 0 at 0x55a997; the width
    // leaf 0x5ff3a0 is called from both live overloads.
    assert.equal(byte(0x55a997), 0x33, '24 xor eax opcode at 0x55a997');
    assert.equal(byte(0x55a998), 0xc0, '24 xor eax operand at 0x55a998');
    assert.equal(callTarget(0x55a9ad), 0x5ff3a0, '24 one-arg width leaf call');
    assert.equal(callTarget(0x55a9c2), 0x5ff3a0, '24 no-arg width leaf call');
    // 36 free: push 1, call 0x5f5100(1) at 0x55abd1..0x55abda.
    assert.equal(byte(0x55abd1), 0x6a, '36 push imm8 opcode at 0x55abd1');
    assert.equal(byte(0x55abd2), 0x1, '36 push 1 at 0x55abd2');
    assert.equal(callTarget(0x55abd5), 0x5f5100, '36 free leaf call');
    // 53 change_file: frame clear 0x5f5460, name lea +0xd84, reload 0x5fa3e0.
    assert.equal(callTarget(0x55bab5), 0x5f5460, '53 frame-clear call at 0x55bab5');
    assert.equal(u32(0x55babd), 0xd84, '53 name lea imm at 0x55babb');
    assert.equal(callTarget(0x55bac8), 0x5fa3e0, '53 reload call at 0x55bac8');
    // 54/63 rep lists: lea ecx,[esi+0x9dc]/[esi+0xa98] -> rep leaf 0x55d9f0.
    assert.equal(u32(0x5596dc), 0x9dc, '54 x_rep lea imm at 0x5596da');
    assert.equal(callTarget(0x5596e0), 0x55d9f0, '54 rep leaf call');
    assert.equal(u32(0x5596fb), 0xa98, '63 y_rep lea imm at 0x5596f9');
    assert.equal(callTarget(0x5596ff), 0x55d9f0, '63 rep leaf call');
    // 62 get_file_name: add esi,0xd84 at 0x55ab73.
    assert.equal(u32(0x55ab75), 0xd84, '62 name offset imm at 0x55ab73');
    // 90 patno_eve: lea ecx,[esi+0x370] -> intEvent leaf 0x55db90.
    assert.equal(u32(0x55a2ab), 0x370, '90 patno lea imm at 0x55a2a9');
    assert.equal(callTarget(0x55a2af), 0x55db90, '90 intEvent leaf call');
    // 93 child: children receiver [esi+0x13a0], recurse 0x559200.
    assert.equal(u32(0x55c8ba), 0x13a0, '93 children lea imm at 0x55c8b8');
    assert.equal(callTarget(0x55c8be), 0x559200, '93 recurse call at 0x55c8be');
    // 95/96 button state: dword stores +0x34c = 0 / 3.
    assert.equal(u32(0x55c4ee), 0x34c, '95 state offset imm at 0x55c4ec');
    assert.equal(u32(0x55c4f2), 0x0, '95 normal store imm at 0x55c4f2');
    assert.equal(u32(0x55c4fd), 0x34c, '96 state offset imm at 0x55c4fb');
    assert.equal(u32(0x55c501), 0x3, '96 select store imm at 0x55c501');
    // 115 frame_action_ch: lea ecx,[esi+0x1170] -> 0x560440.
    assert.equal(u32(0x55c37f), 0x1170, '115 channel lea imm at 0x55c37d');
    assert.equal(callTarget(0x55c383), 0x560440, '115 channel leaf call');
    // 116 visible tail setne (as batch 1).
    assert.equal(u32(0x55b359), 0x16c, '116 visible cmp slot imm at 0x55b357');
    assert.equal(byte(0x55b35d), 0x0f, '116 visible setne opcode at 0x55b35d');
    // 120 create_movie: auto_free byte preset to 1 at 0x55b415.
    assert.equal(byte(0x55b41b), 0x1, '120 auto_free default imm at 0x55b415');
    // 126 movie resume: mov byte [esi+0x26b],0 at 0x55c26c.
    assert.equal(byte(0x55c26c), 0xc6, '126 mov byte opcode at 0x55c26c');
    assert.equal(u32(0x55c26e), 0x26b, '126 pause-flag offset imm at 0x55c26c');
    assert.equal(byte(0x55c272), 0x0, '126 resume store imm at 0x55c272');
    // 157 source_clip_bottom_eve: lea ecx,[esi+0x77c] -> 0x55db90.
    assert.equal(u32(0x55a66d), 0x77c, '157 source-clip lea imm at 0x55a66b');
    assert.equal(callTarget(0x55a671), 0x55db90, '157 intEvent leaf call');
    // 169 cut count: type field +0x1ac, cmp 2 (je), cmp 5 (jne -> 0).
    assert.equal(u32(0x55a951), 0x1ac, '169 type offset imm at 0x55a94f');
    assert.equal(byte(0x55a957), 0x2, '169 type-2 cmp imm at 0x55a955');
    assert.equal(byte(0x55a95c), 0x5, '169 type-5 cmp imm at 0x55a95a');
    // 170 capture: init(1) push/call 0x5f5010, load call 0x5fab40.
    assert.equal(byte(0x55b36b), 0x6a, '170 push imm8 opcode at 0x55b36b');
    assert.equal(callTarget(0x55b36f), 0x5f5010, '170 init leaf call');
    assert.equal(callTarget(0x55b382), 0x5fab40, '170 capture load call');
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
  const cutCalls = [];
  const cutCounts = new Map();
  const captureCalls = [];
  const captureFrames = new Map();
  const looseCalls = [];
  const looseGraphics = new Map();
  const moviesCreated = [];
  const saves = new Map([[3, {thumbnail: 'thumb3'}]]);
  const frame = (width, height) => ({width, height, x: 0, y: 0, centerX: 0, centerY: 0});
  const state = {
    game: {
      config: new Map([
        ['OBJECT.CNT', '64'],
        ['MWND.MOJI_COLOR', '101'],
        ['MWND.SHADOW_COLOR', '102'],
        ['MWND.FUCHI_COLOR', '103'],
      ]),
      saveKey: 'exb2',
    },
    display: {
      objectGraphic: async (name, pattern) => {
        displayCalls.push(['objectGraphic', name, pattern]);
        return frame(100 + pattern, 50 + pattern);
      },
      graphicCutCount: async (name) => {
        cutCalls.push(name);
        return cutCounts.get(name) ?? 7;
      },
      graphicPixelChannel: () => 9,
      rectangle: (width, height, r, g, b, a, x, y) => {
        displayCalls.push(['rectangle', width, height, r, g, b, a, x, y]);
        return {width, height, x, y, centerX: 0, centerY: 0};
      },
      numberGraphic: async (name, spec) => {
        displayCalls.push(['numberGraphic', name, {...spec}]);
        return frame(8, 8);
      },
      numberedLooseGraphic: async (stem) => {
        looseCalls.push(stem);
        return looseGraphics.get(stem);
      },
      savedThumbnail: async (url) => {
        displayCalls.push(['savedThumbnail', url]);
        return frame(64, 36);
      },
      openMovie: async (name, loop) => {
        displayCalls.push(['openMovie', name, loop]);
        const movie = {
          name,
          loop,
          playing: false,
          active: true,
          duration: 60000,
          rawTime: 0,
          playCalls: 0,
          pauseCalls: 0,
          seekCalls: [],
          play() {
            this.playCalls++;
            this.playing = true;
          },
          pause() {
            this.pauseCalls++;
            this.playing = false;
          },
          seek(value) {
            this.seekCalls.push(value);
          },
          endLoop() {},
          close() {},
        };
        moviesCreated.push(movie);
        return movie;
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
    // Own-property stub honored by siglusLocalCaptureGraphic (170 probes).
    localCaptureGraphic: async (name) => {
      captureCalls.push(name);
      return captureFrames.get(name);
    },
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
  return {
    state,
    cmd,
    ef,
    eb,
    mf,
    mb,
    displayCalls,
    delayCalls,
    faStarts,
    faEnds,
    saves,
    cutCalls,
    cutCounts,
    captureCalls,
    captureFrames,
    looseCalls,
    looseGraphics,
    moviesCreated,
    frame,
  };
}

test('exb2 routing: stagePath spellings land on four distinct pages; nested-zero sel 0/1', () => {
  assert.deepEqual(siglusStagePath([65, 1, 2, -1, 5, 48]), [65, 1, 2, -1, 5, 48]);
  assert.deepEqual(siglusStagePath([65, 2, 2, -1, 5, 48]), [65, 2, 2, -1, 5, 48]);
  assert.deepEqual(siglusStagePath([65, 0, -1, 0, 2, -1, 5, 48]), [65, 2, 2, -1, 5, 48]);
  assert.deepEqual(siglusStagePath([65, 0, -1, 1, 2, -1, 5, 48]), [65, 1, 2, -1, 5, 48]);
  assert.deepEqual(siglusStagePath([65, -1, 0, 1, 2, -1, 5, 48]), [38, 2, -1, 5, 48]);
  assert.deepEqual(siglusStagePath([65, -1, 0, 2, 2, -1, 5, 48]), [37, 2, -1, 5, 48]);
  assert.deepEqual(siglusStagePath([65, -1, 0, 0, -1, 0, 2, -1, 5, 48]), [37, 2, -1, 5, 48]);
  assert.deepEqual(siglusStagePath([65, -1, 0, 0, -1, 1, 2, -1, 5, 48]), [38, 2, -1, 5, 48]);
});

test('exb2 size_x (24) / size_y (25) overloads, get_file_name (62), cut count (169)', async () => {
  // cmd:65.-1.*.1.2.-1.*.24 indexed-0 main-front root size_x.
  {
    const {state, cmd, mf, frame} = makeState();
    mf.root.frames = [frame(100, 50), frame(101, 60)];
    const raw = [65, -1, 0, 1, 2, -1, 5, 24];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [38, 2, -1, 5, 24]);
    assert.equal(await cmd(resolved), 100, 'no-arg form queries pattern 0 (0x55a987)');
    assert.equal(await cmd(resolved, [1]), 101, 'one-arg form queries arg0 pattern');
    assert.equal(await cmd(resolved, [1, 999]), 0, 'two-arg overload pushes 0 (xor at 0x55a997)');
    assert.equal(await cmd(resolved, [-1]), 0, 'negative pattern reads 0');
    // A movie object reports the movie width instead of the frame width.
    mf.root.movie = {width: 77, height: 88};
    assert.equal(await cmd(resolved), 77, 'movie size_x reads the movie width');
    // Native type gate (batch-2 fix): the width/height leaves 0x5ff3a0/
    // 0x5ff5c0 fall through to xor eax at 0x5ff596 for rect (1) and
    // billboard (7) types even though the TS frame vector is populated.
    mf.child.type = 1;
    mf.child.frames = [frame(100, 50)];
    assert.equal(
      await cmd([38, 2, -1, 5, 93, -1, 2, 24]),
      0,
      'rect type-1 size_x reads 0 despite its frame',
    );
    mf.child.type = 7;
    assert.equal(
      await cmd([38, 2, -1, 5, 93, -1, 2, 25]),
      0,
      'billboard type-7 size_y reads 0 despite its frame',
    );
    delete mf.root.movie;
    // Missing root reads 0 without materializing.
    const missing = siglusStagePath([65, -1, 0, 1, 2, -1, 99, 24]);
    assert.deepEqual(missing, [38, 2, -1, 99, 24]);
    assert.equal(await cmd(missing), 0, 'missing root size_x reads 0');
    assert.equal(state.objects[0].has(99), false, 'missing root not materialized');
  }

  // cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.25 depth-3 main-front size_y
  // and cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.93.-1.*.25 depth-3 main-back size_y.
  {
    const {cmd, mf, mb, frame} = makeState();
    mf.great.frames = [frame(100, 50), frame(101, 60)];
    mb.great.frames = [frame(200, 70), frame(201, 80)];
    const frontRaw = [65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 25];
    const front = siglusStagePath(frontRaw);
    assert.deepEqual(front, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 25]);
    assert.equal(await cmd(front), 50, 'depth-3 front no-arg size_y queries pattern 0');
    assert.equal(await cmd(front, [1]), 60, 'depth-3 front one-arg size_y');
    assert.equal(await cmd(front, [1, 2]), 0, 'depth-3 front two-arg size_y pushes 0');
    const backRaw = [65, -1, 0, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 25];
    const back = siglusStagePath(backRaw);
    assert.deepEqual(back, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 25]);
    assert.equal(await cmd(back), 70, 'depth-3 back no-arg size_y queries its own pattern 0');
    assert.equal(await cmd(back, [1]), 80, 'depth-3 back one-arg size_y');
    assert.equal(mf.great.frames[0].height, 50, 'front great frame untouched by back reads');
  }

  // cmd:65.-1.*.1.2.-1.*.62 indexed-0 main-front root get_file_name and
  // cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.62 main-front grandchild.
  {
    const {state, cmd, mf} = makeState();
    const rootRaw = [65, -1, 0, 1, 2, -1, 5, 62];
    const root62 = siglusStagePath(rootRaw);
    assert.deepEqual(root62, [38, 2, -1, 5, 62]);
    assert.equal(await cmd(root62), 'mf-root', 'root get_file_name reads +0xd84 (0x55ab73)');
    const grandRaw = [65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 62];
    const grand62 = siglusStagePath(grandRaw);
    assert.deepEqual(grand62, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 62]);
    assert.equal(await cmd(grand62), 'mf-grand', 'grandchild get_file_name');
    const missing = siglusStagePath([65, -1, 0, 1, 2, -1, 99, 62]);
    assert.deepEqual(missing, [38, 2, -1, 99, 62]);
    assert.equal(await cmd(missing), '', 'missing root get_file_name reads empty');
    assert.equal(state.objects[0].has(99), false, 'missing root not materialized by 62');
    assert.equal(
      await cmd([38, 2, -1, 99, 93, -1, 2, 62]),
      '',
      'missing-parent child get_file_name reads empty',
    );
    assert.equal(mf.root.name, 'mf-root', 'fixture root name unchanged');
  }

  // cmd:65.-1.*.1.2.-1.*.93.-1.*.169 indexed-0 main-front child cut count,
  // cmd:65.-1.*.2.2.-1.*.93.-1.*.169 indexed-0 main-back child, and
  // cmd:65.1.2.-1.*.169 direct excall-front root (0x55a94f: type 2/5 only).
  {
    const {state, cmd, mf, mb, ef, cutCalls, cutCounts} = makeState();
    mf.child.type = 2;
    cutCounts.set('mf-child', 13);
    const frontRaw = [65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 169];
    const front169 = siglusStagePath(frontRaw);
    assert.deepEqual(front169, [38, 2, -1, 5, 93, -1, 2, 169]);
    assert.equal(await cmd(front169), 13, 'type-2 child cut count');
    assert.deepEqual(cutCalls, ['mf-child'], 'cut count queried by object name');
    mb.child.type = 5;
    mb.child.name = 'mb-child';
    cutCounts.set('mb-child', 17);
    const backRaw = [65, -1, 0, 2, 2, -1, 5, 93, -1, 2, 169];
    const back169 = siglusStagePath(backRaw);
    assert.deepEqual(back169, [37, 2, -1, 5, 93, -1, 2, 169]);
    assert.equal(await cmd(back169), 17, 'type-5 (number) child cut count (cmp 5 at 0x55a95a)');
    // Direct excall-front root: typeless fixture reads 0 without querying.
    assert.equal(ef.root.type, undefined, 'fixture root starts typeless');
    assert.equal(await cmd([65, 1, 2, -1, 5, 169]), 0, 'typeless root cut count pushes 0');
    assert.deepEqual(cutCalls, ['mf-child', 'mb-child'], 'no cut query for the typeless root');
    ef.root.type = 3;
    assert.equal(await cmd([65, 1, 2, -1, 5, 169]), 0, 'type-3 root cut count pushes 0');
    ef.root.type = 2;
    cutCounts.set('ef-root', 19);
    assert.equal(await cmd([65, 1, 2, -1, 5, 169]), 19, 'type-2 excall-front root cut count');
    assert.equal(await cmd([65, 1, 2, -1, 99, 169]), 0, 'missing root cut count reads 0');
    assert.equal(state.systemObjects.has(99), false, 'missing root not materialized by 169');
  }
});

test('exb2 init (35) nested, create (38) indexed root, create_rect (40), set_button (42) indexed root', async () => {
  // cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.35 nested-zero main-back child init.
  {
    const {cmd, mb, mf} = makeState();
    const raw = [65, -1, 0, 0, -1, 0, 2, -1, 5, 93, -1, 2, 35];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [37, 2, -1, 5, 93, -1, 2, 35]);
    assert.equal(await cmd(resolved), 0);
    assert.equal(
      mb.root.children.has(2),
      false,
      'nested main-back child dropped by init (0x55abc3)',
    );
    assert.equal(mb.root.name, 'mb-root', 'back root slot survives child init');
    assert.equal(mf.child.name, 'mf-child', 'main front child untouched');
  }

  // cmd:65.-1.*.1.2.-1.*.38 indexed-0 main-front root create.
  {
    const {state, cmd, mf, displayCalls} = makeState();
    state.frameActions.set('38.2.-1.5.52', {path: [38, 2, -1, 5, 52]});
    const raw = [65, -1, 0, 1, 2, -1, 5, 38];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [38, 2, -1, 5, 38]);
    assert.equal(await cmd(resolved, ['idxbg', 1, 10, 20, 2]), 0);
    const created = state.objects[0].get(5);
    assert.equal(created.type, 2);
    assert.equal(created.name, 'idxbg');
    assert.equal(created.frames[2].width, 102, 'pattern-2 frame loaded (init at 0x55abed)');
    assert.deepEqual([created.x, created.y, created.visible], [10, 20, true]);
    assert.deepEqual(displayCalls.at(-1), ['objectGraphic', 'idxbg', 2]);
    assert.equal(state.frameActions.has('38.2.-1.5.52'), false, 'create clears frame actions');
    assert.equal(mf.root.name, 'mf-root', 'fixture reference replaced, not mutated');
    assert.equal(await cmd(resolved, ['']), 0);
    assert.equal(state.objects[0].has(5), false, 'empty-name create drops the slot');
  }

  // cmd:65.-1.*.1.2.-1.*.40 indexed-0 main-front root create_rect.
  {
    const {state, cmd, mf, displayCalls} = makeState();
    const raw = [65, -1, 0, 1, 2, -1, 5, 40];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [38, 2, -1, 5, 40]);
    assert.equal(await cmd(resolved, [2, 3, 12, 23, 300, -1, 44, 511, 1, 30, 40]), 0);
    const rectObj = state.objects[0].get(5);
    assert.notEqual(rectObj, mf.root, 'root slot replaced wholesale');
    assert.equal(rectObj.type, 1);
    assert.deepEqual(rectObj.rect, {
      left: 2,
      top: 3,
      right: 12,
      bottom: 23,
      r: 44,
      g: 255,
      b: 44,
      a: 255,
    });
    assert.deepEqual(displayCalls.at(-1), ['rectangle', 10, 20, 44, 255, 44, 255, 2, 3]);
    assert.equal(rectObj.visible, true);
    assert.deepEqual([rectObj.x, rectObj.y], [30, 40], 'tail x/y stored in the 11-arg form');
  }

  // cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.40 nested-zero main-back child create_rect.
  {
    const {cmd, mb, mf, displayCalls} = makeState();
    const raw = [65, -1, 0, 0, -1, 0, 2, -1, 5, 93, -1, 2, 40];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [37, 2, -1, 5, 93, -1, 2, 40]);
    assert.equal(await cmd(resolved, [0, 0, 10, 10, 1, 2, 3, 4]), 0);
    const rectObj = mb.root.children.get(2);
    assert.equal(rectObj.type, 1);
    assert.equal(rectObj.visible, false, '8-arg form leaves disp at the init default');
    assert.deepEqual([rectObj.x, rectObj.y], [0, 0]);
    assert.deepEqual(displayCalls.at(-1), ['rectangle', 10, 10, 1, 2, 3, 4, 0, 0]);
    assert.equal(mf.child.type, undefined, 'main front child untouched');
  }

  // cmd:65.-1.*.1.2.-1.*.42 indexed-0 main-front root set_button: the
  // resolved [38,...] path carries NO excall +100000 group offset.
  {
    const {cmd, mf, mb} = makeState();
    const raw = [65, -1, 0, 1, 2, -1, 5, 42];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [38, 2, -1, 5, 42]);
    assert.equal(await cmd(resolved, [21, 7, 2, 1]), 0);
    assert.deepEqual(mf.root.button, {id: 21, group: 7, groupNo: 7, actionNo: 2, seNo: 1});
    assert.equal(await cmd(resolved, [22, 8]), 0);
    assert.deepEqual(
      mf.root.button,
      {id: 22, group: 8, groupNo: 8, actionNo: 0, seNo: 0},
      'short set_button form leaves later slots at the 0 initializers',
    );
    assert.equal(mb.root.button, undefined, 'main back root untouched');
  }
});

test('exb2 free (36) preserves transform/children, set_scale (49), change_file (53)', async () => {
  // cmd:65.1.2.-1.*.93.-1.*.36 direct excall-front child free (0x5f5100(1)).
  {
    const {state, cmd, ef, frame} = makeState();
    const child = ef.root.children.get(2);
    child.type = 2;
    child.x = 44;
    child.y = 55;
    child.visible = true;
    child.pattern = 3;
    child.frames = [frame(10, 10)];
    child.rect = {left: 0, top: 0, right: 1, bottom: 1, r: 1, g: 2, b: 3, a: 4};
    child.text = {
      value: 'hello',
      font: 'F',
      bold: true,
      shadow: 1,
      size: 20,
      spaceX: 3,
      spaceY: 4,
      maxChars: 9,
      color: 1,
      shadowColor: 2,
      outlineColor: 3,
      shadowMode: 2,
    };
    child.number = {
      value: 42,
      ketaMax: 5,
      dispZero: 1,
      dispSign: 1,
      tumeruSign: 1,
      spaceMod: 2,
      space: 3,
    };
    state.frameActions.set('65.1.2.-1.5.93.-1.2.52', {path: [65, 1, 2, -1, 5, 93, -1, 2, 52]});
    child.emote = {arg0: 1, arg1: 2, named0: 3, named1: 4, slots: [{name: 's', value: 7}]};
    const freedMovie = {
      closed: false,
      close() {
        this.closed = true;
      },
    };
    child.movie = freedMovie;
    state.objectMovies.add(freedMovie);
    assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 36]), 0);
    assert.equal(child.emote, undefined, 'free clears the emote slot block');
    assert.equal(child.movie, undefined, 'free drops the movie handle (0x5f5460)');
    assert.equal(state.objectMovies.has(freedMovie), false, 'freed movie leaves the live set');
    assert.equal(freedMovie.closed, true, 'freed movie playback is closed');
    assert.equal(child.type, 0, 'free zeroes the type field (0x5f5120)');
    assert.equal(child.name, '', 'free clears the name string');
    assert.deepEqual(child.frames, [], 'free clears the frame vector');
    assert.equal(child.rect, undefined, 'free clears the rect');
    assert.deepEqual(
      [child.x, child.y, child.visible, child.pattern],
      [44, 55, true, 3],
      'free preserves transform/visibility/pattern',
    );
    assert.equal(child.children.get(3), ef.grand, 'free preserves children');
    assert.deepEqual(
      [
        child.text.value,
        child.text.size,
        child.text.spaceX,
        child.text.spaceY,
        child.text.maxChars,
        child.text.color,
        child.text.shadowColor,
        child.text.outlineColor,
        child.text.shadowMode,
      ],
      ['', 12, 0, 0, 0, 101, 102, 103, -1],
      'free resets moji defaults (size 12 at 0x5f5131, shadowMode -1)',
    );
    assert.deepEqual(child.number, {
      value: 0,
      ketaMax: 0,
      dispZero: 0,
      dispSign: 0,
      tumeruSign: 0,
      spaceMod: 0,
      space: 0,
    });
    assert.equal(
      state.frameActions.has('65.1.2.-1.5.93.-1.2.52'),
      true,
      'free does not touch frame-action storage',
    );
    assert.equal(
      await cmd([65, 1, 2, -1, 5, 93, -1, 99, 36]),
      0,
      'free on a missing slot is a no-op',
    );
    assert.equal(ef.root.children.has(99), false, 'free materializes nothing');
  }

  // cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.49 zero-alias excall-back grandchild set_scale.
  {
    const {cmd, eb, ef} = makeState();
    eb.grand.scaleZ = 66;
    const raw = [65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 49];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [65, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 49]);
    assert.equal(await cmd(resolved, [1500.9, 250.9]), 0);
    assert.deepEqual(eb.grand.scale, [1500, 250], 'set_scale truncates (0x559a25)');
    assert.equal(eb.grand.scaleZ, 66, '2-arg set_scale preserves scaleZ');
    assert.equal(await cmd(resolved, [1600, 260, 777]), 0);
    assert.deepEqual(eb.grand.scale, [1600, 260]);
    assert.equal(eb.grand.scaleZ, 777, '3-arg set_scale stores scaleZ');
    assert.equal(ef.grand.scale, undefined, 'excall front grandchild untouched');
  }

  // cmd:65.-1.*.1.2.-1.*.93.-1.*.53 indexed-0 main-front child change_file and
  // cmd:65.2.2.-1.*.93.-1.*.53 direct excall-back child change_file.
  {
    const {cmd, mf, mb, displayCalls, frame} = makeState();
    mf.child.frames = [frame(1, 1)];
    mf.child.pattern = 2;
    mf.child.x = 33;
    const frontRaw = [65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 53];
    const front53 = siglusStagePath(frontRaw);
    assert.deepEqual(front53, [38, 2, -1, 5, 93, -1, 2, 53]);
    assert.equal(await cmd(front53, ['newfile']), 0);
    assert.equal(mf.child.name, 'newfile', 'change_file assigns the name (+0xd84 at 0x55babb)');
    assert.equal(mf.child.frames[2].width, 102, 'reloads the current pattern frame (0x5fa3e0)');
    assert.equal(mf.child.frames[0], undefined, 'old frames cleared (0x5f5460)');
    assert.equal(mf.child.x, 33, 'change_file preserves transform');
    assert.deepEqual(displayCalls.at(-1), ['objectGraphic', 'newfile', 2]);
    // A negative stored pattern clamps to pattern 0 for the reload.
    mf.child.pattern = -3;
    assert.equal(await cmd(front53, ['negfile']), 0);
    assert.equal(mf.child.frames[0].width, 100, 'negative pattern reloads pattern 0');
    assert.equal(mb.child.name, 'mb-child', 'main back child untouched');
  }
  {
    const {cmd, eb, ef, displayCalls} = makeState();
    assert.equal(await cmd([65, 2, 2, -1, 5, 93, -1, 2, 53], ['backnew']), 0);
    assert.equal(eb.child.name, 'backnew');
    assert.equal(eb.child.frames[0].width, 100, 'pattern-0 frame reloaded on the excall back');
    assert.deepEqual(displayCalls.at(-1), ['objectGraphic', 'backnew', 0]);
    assert.equal(ef.child.name, 'ef-child', 'excall front child untouched');
  }

  // Batch-2 fixes: a missing slot materializes (native objects are
  // preallocated; the slot-0 string defaults the name to ""), the reload
  // dispatches on type (rect keeps the cleared frame vector, number
  // rebuilds its digit graphic).
  {
    const {state, cmd, mf, mb, displayCalls, frame} = makeState();
    assert.equal(await cmd([38, 2, -1, 99, 53], ['freshbg']), 0, 'missing-slot change_file');
    const fresh = state.objects[0].get(99);
    assert.ok(fresh, 'missing slot materialized by change_file');
    assert.equal(fresh.name, 'freshbg');
    assert.equal(fresh.frames[0].width, 100, 'materialized slot loads pattern 0');
    // 0-arg form defaults the name to "" (slot0 string), never "undefined".
    mf.child.type = 2;
    assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 53], []), 0);
    assert.equal(mf.child.name, '', '0-arg change_file name defaults empty');
    // Rect (type 1): frames cleared by 0x5f5460(0), reload leaf returns
    // without loading a graphic frame; the rect block is preserved.
    mf.child.type = 1;
    mf.child.rect = {left: 1, top: 2, right: 3, bottom: 4, r: 5, g: 6, b: 7, a: 8};
    mf.child.frames = [frame(9, 9)];
    const graphicsBefore = displayCalls.filter((c) => c[0] === 'objectGraphic').length;
    assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 53], ['rectnew']), 0);
    assert.equal(mf.child.name, 'rectnew');
    assert.deepEqual(mf.child.frames, [], 'rect change_file keeps the cleared frame vector');
    assert.deepEqual(mf.child.rect, {left: 1, top: 2, right: 3, bottom: 4, r: 5, g: 6, b: 7, a: 8});
    assert.equal(
      displayCalls.filter((c) => c[0] === 'objectGraphic').length,
      graphicsBefore,
      'rect change_file loads no graphic frame',
    );
    // Number (type 5): reload rebuilds the digit graphic under the new name.
    mb.child.type = 5;
    mb.child.name = 'oldnums';
    mb.child.number = {
      value: 7,
      ketaMax: 3,
      dispZero: 0,
      dispSign: 0,
      tumeruSign: 0,
      spaceMod: 0,
      space: 0,
    };
    assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 53], ['newnums']), 0);
    assert.equal(mb.child.name, 'newnums');
    assert.equal(mb.child.frames[0].width, 8, 'number change_file rebuilds the digit graphic');
    assert.deepEqual(displayCalls.at(-1)[0], 'numberGraphic');
    assert.equal(displayCalls.at(-1)[1], 'newnums');
  }
});

test('exb2 set_pos (48) nested main-back child and zero-alias excall-back root', async () => {
  // cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.48 nested-zero main-back child.
  {
    const {state, cmd, mb, mf} = makeState();
    mb.child.z = 66;
    const raw = [65, -1, 0, 0, -1, 0, 2, -1, 5, 93, -1, 2, 48];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [37, 2, -1, 5, 93, -1, 2, 48]);
    assert.equal(await cmd(resolved, [11.9, 22.9]), 0);
    assert.deepEqual([mb.child.x, mb.child.y, mb.child.z], [11, 22, 66], '2-arg form preserves z');
    assert.equal(await cmd(resolved, [13, 24, 35]), 0);
    assert.deepEqual(
      [mb.child.x, mb.child.y, mb.child.z],
      [13, 24, 35],
      '3-arg form stores z (0x559782)',
    );
    assert.deepEqual([mf.child.x, mf.child.y], [0, 0], 'main front child untouched');
    assert.equal(state.objectsDirty, undefined, 'back write sets no main dirty flag');
  }

  // cmd:65.0.-1.*.2.-1.*.93.-1.*.48 zero-alias excall-back child set_pos.
  {
    const {state, cmd, eb, ef} = makeState();
    eb.child.z = 66;
    const raw = [65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 48];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [65, 2, 2, -1, 5, 93, -1, 2, 48]);
    assert.equal(await cmd(resolved, [31.9, 32.9]), 0);
    assert.deepEqual([eb.child.x, eb.child.y, eb.child.z], [31, 32, 66], '2-arg form preserves z');
    assert.equal(await cmd(resolved, [33, 34, 35]), 0);
    assert.deepEqual([eb.child.x, eb.child.y, eb.child.z], [33, 34, 35], '3-arg form stores z');
    assert.deepEqual([ef.child.x, ef.child.y], [0, 0], 'excall front child untouched');
    assert.equal(
      state.systemObjectsDirty,
      undefined,
      'excall back write sets no system dirty flag',
    );
  }
});

test('exb2 x_eve (51.0 set / 51.4 waits) across pages and depths', async () => {
  // cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.51.0 indexed-0 main-front grandchild x_eve.set.
  {
    const {cmd, mf, mb} = makeState();
    mf.grand.x = 15;
    const raw = [65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 51, 0];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 51, 0]);
    assert.equal(await cmd(resolved, [120, 800, 5, 1]), 0);
    assert.equal(mf.grand.x, 120);
    assert.equal(mf.grand.positionEvents.x.from, 15, 'main-front x_eve mirrors positionEvents');
    assert.equal(mf.grand.positionEvents.x.anchored, true, 'main front events anchor');
    assert.equal(mf.grand.horizontalMotion, undefined, 'no excall horizontalMotion on [38,...]');
    assert.deepEqual(
      [
        mf.grand.intEvents.get('ch:51').from,
        mf.grand.intEvents.get('ch:51').target,
        mf.grand.intEvents.get('ch:51').mode,
      ],
      [15, 120, 0],
    );
    assert.equal(mb.grand.x, 0, 'main back grandchild untouched');
  }

  // cmd:65.-1.*.1.2.-1.*.51.4 indexed-0 main-front root x_eve.wait.
  {
    const {cmd, mf, delayCalls} = makeState();
    assert.equal(await cmd([38, 2, -1, 5, 51, 0], [50, 60000, 0, 0]), 0);
    const raw = [65, -1, 0, 1, 2, -1, 5, 51, 4];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [38, 2, -1, 5, 51, 4]);
    assert.equal(await cmd(resolved), 0);
    assert.equal(delayCalls.length, 1);
    assert.ok(delayCalls[0][0] > 0 && delayCalls[0][0] <= 60000, 'wait delay within duration');
    assert.equal(delayCalls[0][1], false, 'op4 wait is not skippable');
    assert.equal(mf.root.positionEvents?.x, undefined, 'wait clears the position mirror');
    assert.equal(mf.root.intEvents.has('ch:51'), false, 'wait clears the one-shot');
    assert.equal(mf.root.x, 50, 'settled target preserved');
    // A wait with nothing running delays nothing.
    assert.equal(await cmd(resolved), 0);
    assert.equal(delayCalls.length, 1, 'idle wait does not delay');
  }

  // cmd:65.-1.*.1.2.-1.*.93.-1.*.51.4 indexed-0 main-front child x_eve.wait.
  {
    const {cmd, mf, delayCalls} = makeState();
    assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 51, 0], [51, 60000, 0, 0]), 0);
    const raw = [65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 51, 4];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [38, 2, -1, 5, 93, -1, 2, 51, 4]);
    assert.equal(await cmd(resolved), 0);
    assert.ok(delayCalls.at(-1)[0] > 0 && delayCalls.at(-1)[0] <= 60000);
    assert.equal(mf.child.positionEvents?.x, undefined);
    assert.equal(mf.child.intEvents.has('ch:51'), false, 'child one-shot cleared');
    assert.equal(mf.child.x, 51);
  }

  // cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.51.4 indexed-0 main-front grandchild x_eve.wait.
  {
    const {cmd, mf, delayCalls} = makeState();
    assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 51, 0], [52, 60000, 0, 0]), 0);
    const raw = [65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 51, 4];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 51, 4]);
    assert.equal(await cmd(resolved), 0);
    assert.ok(delayCalls.at(-1)[0] > 0 && delayCalls.at(-1)[0] <= 60000);
    assert.equal(mf.grand.intEvents.has('ch:51'), false, 'grandchild one-shot cleared');
    assert.equal(mf.grand.x, 52);
    assert.ok(!mf.child.intEvents?.has('ch:51'), 'child event untouched');
  }

  // cmd:65.0.-1.*.2.-1.*.51.4 zero-alias excall-back root x_eve.wait: the
  // unanchored back event runs on the frozen stage clock, so the wait is
  // exactly duration+delay with no wall-clock term.
  {
    const {cmd, eb, delayCalls} = makeState();
    eb.root.x = 17;
    assert.equal(await cmd([65, 2, 2, -1, 5, 51, 0], [60, 60000, 0, 0]), 0);
    assert.equal(eb.root.horizontalMotion.from, 17, 'excall x_eve uses horizontalMotion');
    assert.equal(eb.root.horizontalMotion.anchored, undefined, 'excall back event unanchored');
    const raw = [65, 0, -1, 0, 2, -1, 5, 51, 4];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [65, 2, 2, -1, 5, 51, 4]);
    assert.equal(await cmd(resolved), 0);
    assert.equal(delayCalls.at(-1)[0], 60000, 'back wait uses the full frozen-clock remaining');
    assert.equal(delayCalls.at(-1)[1], false);
    assert.equal(eb.root.horizontalMotion, undefined, 'wait clears the excall mirror');
    assert.equal(eb.root.intEvents.has('ch:51'), false);
    assert.equal(eb.root.x, 60);
  }
});

test('exb2 tr_eve (72.0 depth-3 set / 72.4 back wait / 72.10 front wait_key)', async () => {
  // cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.72.0 depth-3 main-front tr_eve.set.
  {
    const {cmd, mf, mb} = makeState();
    mf.great.transparency = 180;
    mb.great.transparency = 201;
    const raw = [65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 72, 0];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 72, 0]);
    assert.equal(await cmd(resolved, [300, 1000, 10, 2]), 0);
    assert.equal(mf.great.transparency, 300, 'event target stored unclamped (leaf 0x55db90)');
    assert.deepEqual(mf.great.opacity.slice(0, 4), [300, 1000, 10, 2]);
    assert.equal(mf.great.opacity[4], 180, 'from defaults to current transparency');
    assert.equal(mf.great.intEvents.get('ch:72').anchored, true, 'main front tr_eve anchors');
    assert.equal(mb.great.transparency, 201, 'main back depth-3 untouched');
    assert.equal(mb.great.opacity, undefined, 'main back depth-3 has no opacity animation');
  }

  // cmd:65.0.-1.*.2.-1.*.72.4 zero-alias excall-back root tr_eve.wait.
  {
    const {cmd, eb, delayCalls} = makeState();
    eb.root.transparency = 111;
    assert.equal(await cmd([65, 2, 2, -1, 5, 72, 0], [44, 60000, 0, 0]), 0);
    assert.equal(eb.root.opacity[4], 111);
    const raw = [65, 0, -1, 0, 2, -1, 5, 72, 4];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [65, 2, 2, -1, 5, 72, 4]);
    assert.equal(await cmd(resolved), 0);
    assert.equal(delayCalls.at(-1)[0], 60000, 'back tr wait uses the frozen stage clock');
    assert.equal(delayCalls.at(-1)[1], false, 'op4 wait is not skippable');
    assert.equal(eb.root.opacity, undefined, 'wait clears the opacity animation');
    assert.equal(eb.root.intEvents.has('ch:72'), false);
    assert.equal(eb.root.transparency, 44, 'settled target preserved');
  }

  // cmd:65.1.2.-1.*.93.-1.*.72.10 direct excall-front child tr_eve.wait_key.
  {
    const {state, cmd, ef, delayCalls} = makeState();
    assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 72, 0], [92, 60000, 0, 0]), 0);
    state.delayResult = 1;
    assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 72, 10]), 1, 'wait_key reports the skip');
    assert.equal(delayCalls.at(-1)[1], true, 'op10 wait is skippable');
    assert.equal(ef.child.opacity, undefined);
    assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 72, 0], [93, 60000, 0, 0]), 0);
    state.delayResult = 0;
    assert.equal(
      await cmd([65, 1, 2, -1, 5, 93, -1, 2, 72, 10]),
      0,
      'unskipped wait_key returns 0',
    );
    assert.equal(ef.child.transparency, 93);
    assert.equal(ef.child.intEvents.has('ch:72'), false);
  }

  // Batch-2 fix: a generic-path tr_eve set (3-arg shape stores only the
  // intEvent channel, no opacity tuple) still waits and clears through
  // the shared wait leaf 0x67dd50 instead of returning immediately.
  {
    const {cmd, ef, delayCalls} = makeState();
    ef.child.transparency = 50;
    assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 72, 0], [80, 60000, 0]), 0);
    assert.equal(ef.child.transparency, 80);
    assert.equal(ef.child.opacity, undefined, 'generic set stores no opacity tuple');
    assert.equal(ef.child.intEvents.get('ch:72').target, 80);
    assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 72, 4]), 0);
    assert.ok(
      delayCalls.at(-1)[0] > 0 && delayCalls.at(-1)[0] <= 60000,
      'generic-path tr wait delays for the one-shot',
    );
    assert.equal(ef.child.intEvents.has('ch:72'), false, 'generic-path tr wait clears the channel');
    assert.equal(ef.child.transparency, 80, 'settled target preserved');
  }
});

test('exb2 patno_eve (90.0 set / 90.1 loop / 90.3 end)', async () => {
  // cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.90.0 main-front grandchild patno_eve.set.
  {
    const {cmd, mf, mb} = makeState();
    mf.grand.pattern = 4;
    const raw = [65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 90, 0];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 90, 0]);
    assert.equal(await cmd(resolved, [9.9, 1000, 10, 3]), 0);
    assert.equal(mf.grand.pattern, 9, 'patno set stores the truncated target (+0x370)');
    assert.deepEqual(
      [
        mf.grand.intEvents.get('ch:90').from,
        mf.grand.intEvents.get('ch:90').target,
        mf.grand.intEvents.get('ch:90').mode,
      ],
      [4, 9, 0],
    );
    assert.equal(mf.grand.intEvents.get('ch:90').anchored, true);
    assert.equal(mb.grand.pattern, 0, 'main back grandchild untouched');
  }

  // cmd:65.1.2.-1.*.90.1 direct excall-front root patno_eve.loop, then
  // cmd:65.1.2.-1.*.90.3 direct excall-front root patno_eve.end.
  {
    const {cmd, ef} = makeState();
    ef.root.pattern = 3;
    assert.equal(await cmd([65, 1, 2, -1, 5, 90, 1], [2, 8, 500, 10, 1]), 0);
    assert.deepEqual(
      [
        ef.root.intEvents.get('ch:90').mode,
        ef.root.intEvents.get('ch:90').from,
        ef.root.intEvents.get('ch:90').target,
      ],
      [1, 2, 8],
      'loop stores mode 1 with the supplied start/end',
    );
    assert.equal(ef.root.intEvents.get('ch:90').endAt, Infinity, 'loop has no end time');
    assert.equal(ef.root.pattern, 3, 'loop preserves the base pattern value');
    assert.equal(await cmd([65, 1, 2, -1, 5, 90, 3]), 0);
    assert.equal(ef.root.intEvents.has('ch:90'), false, 'end drops the channel event');
    assert.equal(ef.root.pattern, 3, 'end preserves the base pattern value');
  }
});

test('exb2 all_eve wait (91.1), frame_action end (52.2), frame_action start_real (52.3)', async () => {
  // cmd:65.-1.*.1.2.-1.*.91.1 indexed-0 main-front root all_eve.wait.
  {
    const {state, cmd, mf, delayCalls} = makeState();
    const now = performance.now();
    mf.root.opacity = [90, 5000, 0, 0, 200];
    mf.root.opacityStarted = now;
    mf.root.intEvents = new Map([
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
    const raw = [65, -1, 0, 1, 2, -1, 5, 91, 1];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [38, 2, -1, 5, 91, 1]);
    assert.equal(await cmd(resolved), 0);
    assert.ok((state.renderCount ?? 0) >= 1, 'all_eve.wait renders first (0x55a85f op1)');
    assert.ok(delayCalls.length >= 1, 'all_eve.wait delayed for the running one-shot');
    assert.ok(
      delayCalls.at(-1)[0] > 0 && delayCalls.at(-1)[0] <= 5000,
      'waited no longer than the longest channel',
    );
    assert.equal(mf.root.opacity, undefined);
    assert.equal(mf.root.intEvents.has('ch:72'), false, 'one-shot cleared by all_eve wait');
    assert.equal(mf.root.intEvents.has('ch:51'), true, 'loop event survives the wait');
    // With nothing running, all_eve.wait still returns 0 and delays nothing.
    const delays = delayCalls.length;
    assert.equal(await cmd(resolved), 0);
    assert.equal(delayCalls.length, delays, 'idle all_eve.wait does not delay');
  }

  // cmd:65.-1.*.1.2.-1.*.52.2 indexed-0 main-front root frame_action.end.
  {
    const {cmd, faEnds} = makeState();
    const raw = [65, -1, 0, 1, 2, -1, 5, 52, 2];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [38, 2, -1, 5, 52, 2]);
    assert.equal(await cmd(resolved), 0);
    assert.deepEqual(faEnds, [[38, 2, -1, 5, 52]], 'end targets the frame-action path (0x55c352)');
  }

  // cmd:65.1.2.-1.*.52.2 direct excall-front root frame_action.end.
  {
    const {cmd, faEnds, faStarts} = makeState();
    assert.equal(await cmd([65, 1, 2, -1, 5, 52, 2]), 0);
    assert.deepEqual(faEnds, [[65, 1, 2, -1, 5, 52]]);
    assert.equal(faStarts.length, 0, 'end starts nothing');
  }

  // cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.52.3 zero-alias excall-back
  // grandchild frame_action.start_real (op 3 -> realTime true).
  {
    const {cmd, eb, faStarts} = makeState();
    const raw = [65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 52, 3];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [65, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 52, 3]);
    assert.equal(await cmd(resolved, [250, 'real_scene', 9]), 0);
    assert.deepEqual(faStarts, [
      [[65, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 52], 't', 250, 'real_scene', [9], true],
    ]);
    assert.equal(eb.grand.name, 'eb-grand', 'start_real does not mutate the grandchild record');
  }
});

test('exb2 frame_action_ch (115.2 count / 115.-1.*.2 channel end) on the excall-front root', async () => {
  const {state, cmd, ef, faEnds} = makeState();

  // cmd:65.1.2.-1.*.115.2 direct excall-front root channel count: an
  // unresized object reports 0 allocated channels (0x560440 count query).
  assert.equal(ef.root.frameActionChannelCount, undefined, 'fixture starts unresized');
  assert.equal(await cmd([65, 1, 2, -1, 5, 115, 2]), 0, 'unresized channel count is 0');
  // Resize setup (115.1) allocates two channels.
  assert.equal(await cmd([65, 1, 2, -1, 5, 115, 1], [2]), 0);
  assert.equal(await cmd([65, 1, 2, -1, 5, 115, 2]), 2, 'count reads the resized channel count');

  // cmd:65.1.2.-1.*.115.-1.*.2 direct excall-front root channel end.
  assert.equal(await cmd([65, 1, 2, -1, 5, 115, -1, 0, 2]), 0);
  assert.deepEqual(faEnds, [[65, 1, 2, -1, 5, 115, -1, 0]], 'channel end targets channel 0');
  // An out-of-range channel ends nothing (the 0x5619a0 NULL path).
  assert.equal(await cmd([65, 1, 2, -1, 5, 115, -1, 5, 2]), 0);
  assert.equal(faEnds.length, 1, 'out-of-range channel end is a no-op');

  // Shrinking the channel vector destroys removed channels' actions.
  state.frameActions.set('65.1.2.-1.5.115.-1.1', {path: [65, 1, 2, -1, 5, 115, -1, 1]});
  state.frameActionCounters.set('65.1.2.-1.5.115.-1.1', {});
  state.frameActions.set('65.1.2.-1.5.115.-1.0', {path: [65, 1, 2, -1, 5, 115, -1, 0]});
  assert.equal(await cmd([65, 1, 2, -1, 5, 115, 1], [0]), 0);
  assert.equal(await cmd([65, 1, 2, -1, 5, 115, 2]), 0, 'count reads the shrunk size');
  assert.equal(state.frameActions.has('65.1.2.-1.5.115.-1.1'), false, 'removed channel purged');
  assert.equal(state.frameActionCounters.has('65.1.2.-1.5.115.-1.1'), false);
  assert.equal(state.frameActions.has('65.1.2.-1.5.115.-1.0'), false, 'channel 0 purged by size 0');
});

test('exb2 rep resizes (54.2 x_rep / 63.2 y_rep), x_rep_eve slots (112), f get_size (111.9)', async () => {
  const slotEvent = () => ({from: 0, started: 0, time: {duration: 10, delay: 0}});

  // cmd:65.-1.*.1.2.-1.*.93.-1.*.54.2 indexed-0 main-front child x_rep.resize.
  {
    const {cmd, mf, mb} = makeState();
    mf.child.positionOffsets = {x: [7, 8]};
    mf.child.offsetEvents = {
      x: new Map([
        [0, slotEvent()],
        [1, slotEvent()],
        [2, slotEvent()],
      ]),
    };
    const raw = [65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 54, 2];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [38, 2, -1, 5, 93, -1, 2, 54, 2]);
    assert.equal(await cmd(resolved, [4]), 0);
    assert.equal(mf.child.positionOffsets.x.length, 4, 'grow extends the x list (+0x9dc)');
    assert.deepEqual([mf.child.positionOffsets.x[0], mf.child.positionOffsets.x[1]], [7, 8]);
    assert.equal(mf.child.offsetEvents.x.has(2), true, 'in-range slot events survive grow');
    assert.equal(await cmd(resolved, [1]), 0);
    assert.equal(mf.child.positionOffsets.x.length, 1, 'shrink truncates the x list');
    assert.equal(mf.child.offsetEvents.x.has(1), false, 'truncated slot events destroyed');
    assert.equal(mf.child.offsetEvents.x.has(0), true, 'kept slot event survives');
    assert.equal(mb.child.positionOffsets, undefined, 'main back child untouched');
  }

  // cmd:65.0.-1.*.2.-1.*.93.-1.*.54.2 zero-alias excall-back child x_rep.resize.
  {
    const {cmd, eb, ef} = makeState();
    eb.child.positionOffsets = {x: [30]};
    const raw = [65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 54, 2];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [65, 2, 2, -1, 5, 93, -1, 2, 54, 2]);
    assert.equal(await cmd(resolved, [3]), 0);
    assert.equal(eb.child.positionOffsets.x.length, 3);
    assert.equal(eb.child.positionOffsets.x[0], 30);
    assert.equal(eb.child.positionOffsets.x[1] ?? 0, 0, 'grown slot reads the 0 default');
    assert.equal(ef.child.positionOffsets, undefined, 'excall front child untouched');
  }

  // cmd:65.1.2.-1.*.54.2 direct excall-front root x_rep.resize.
  {
    const {cmd, ef, mf} = makeState();
    ef.root.positionOffsets = {x: [1]};
    assert.equal(await cmd([65, 1, 2, -1, 5, 54, 2], [2]), 0);
    assert.equal(ef.root.positionOffsets.x.length, 2);
    assert.equal(ef.root.positionOffsets.x[0], 1);
    assert.equal(mf.root.positionOffsets, undefined, 'main front root untouched');
  }

  // cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.63.2 nested-zero main-back child y_rep.resize.
  {
    const {cmd, mb, mf} = makeState();
    mb.child.positionOffsets = {y: [20, 21]};
    mb.child.offsetEvents = {
      y: new Map([
        [0, slotEvent()],
        [1, slotEvent()],
      ]),
    };
    const raw = [65, -1, 0, 0, -1, 0, 2, -1, 5, 93, -1, 2, 63, 2];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [37, 2, -1, 5, 93, -1, 2, 63, 2]);
    assert.equal(await cmd(resolved, [1]), 0);
    assert.equal(mb.child.positionOffsets.y.length, 1, 'shrink truncates the y list (+0xa98)');
    assert.equal(mb.child.offsetEvents.y.has(1), false, 'truncated y slot events destroyed');
    assert.equal(mb.child.offsetEvents.y.has(0), true);
    assert.equal(mf.child.positionOffsets, undefined, 'main front child untouched');
  }

  // cmd:65.-1.*.2.2.-1.*.93.-1.*.63.2 indexed-0 main-back child y_rep.resize.
  {
    const {cmd, mb, eb} = makeState();
    mb.child.positionOffsets = {y: [5]};
    const raw = [65, -1, 0, 2, 2, -1, 5, 93, -1, 2, 63, 2];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [37, 2, -1, 5, 93, -1, 2, 63, 2]);
    assert.equal(await cmd(resolved, [3]), 0);
    assert.equal(mb.child.positionOffsets.y.length, 3, 'grow extends the y list');
    assert.equal(mb.child.positionOffsets.y[0], 5);
    assert.equal(eb.child.positionOffsets, undefined, 'excall back child untouched');
  }

  // cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.63.2 zero-alias excall-back grandchild y_rep.resize.
  {
    const {cmd, eb, ef} = makeState();
    eb.grand.positionOffsets = {y: [9, 9, 9]};
    const raw = [65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 63, 2];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [65, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 63, 2]);
    assert.equal(await cmd(resolved, [2]), 0);
    assert.deepEqual(eb.grand.positionOffsets.y, [9, 9]);
    assert.equal(ef.grand.positionOffsets, undefined, 'excall front grandchild untouched');
  }

  // cmd:65.1.2.-1.*.112.-1.*.0 direct excall-front root x_rep_eve slot set and
  // cmd:65.1.2.-1.*.112.-1.*.4 direct excall-front root x_rep_eve slot wait.
  {
    const {state, cmd, ef, delayCalls} = makeState();
    ef.root.positionOffsets = {x: [40]};
    // An out-of-range slot index (event-count bound) is a no-op.
    ef.root.offsetEventCounts = {x: 0};
    assert.equal(await cmd([65, 1, 2, -1, 5, 112, -1, 0, 0], [88, 1000, 10, 2]), 0);
    assert.equal(ef.root.positionOffsets.x[0], 40, 'bound slot set leaves the offset untouched');
    delete ef.root.offsetEventCounts;
    assert.equal(await cmd([65, 1, 2, -1, 5, 112, -1, 0, 0], [88, 1000, 10, 2]), 0);
    assert.equal(ef.root.positionOffsets.x[0], 88);
    const slotEv = ef.root.offsetEvents.x.get(0);
    assert.equal(slotEv.from, 40, 'slot from defaults to the current offset');
    assert.deepEqual([slotEv.time.duration, slotEv.time.delay], [1000, 10]);
    assert.equal(slotEv.anchored, true, 'excall front slot event anchors');
    const rendersBefore = state.renderCount ?? 0;
    assert.equal(await cmd([65, 1, 2, -1, 5, 112, -1, 0, 4]), 0);
    assert.ok((state.renderCount ?? 0) > rendersBefore, 'slot wait renders first');
    assert.ok(
      delayCalls.at(-1)[0] > 0 && delayCalls.at(-1)[0] <= 1010,
      'slot wait within duration+delay',
    );
    assert.equal(delayCalls.at(-1)[1], false, 'op4 slot wait is not skippable');
    assert.equal(ef.root.offsetEvents.x.has(0), false, 'slot wait clears the one-shot');
    assert.equal(ef.root.positionOffsets.x[0], 88, 'settled slot offset preserved');
  }

  // cmd:65.-1.*.1.2.-1.*.111.9 indexed-0 main-front root f.get_size and
  // cmd:65.2.2.-1.*.111.9 direct excall-back root f.get_size.
  {
    const {cmd, mf, eb} = makeState();
    mf.root.flags = [11, 22, 33];
    const frontRaw = [65, -1, 0, 1, 2, -1, 5, 111, 9];
    const front111 = siglusStagePath(frontRaw);
    assert.deepEqual(front111, [38, 2, -1, 5, 111, 9]);
    assert.equal(
      await cmd(front111),
      3,
      'f.get_size returns the flag vector length (0x55d3d0 op9)',
    );
    eb.root.flags = [5, 6];
    assert.equal(await cmd([65, 2, 2, -1, 5, 111, 9]), 2, 'excall back root f.get_size');
    assert.equal(eb.root.flags.length, 2, 'get_size does not mutate the flag list');
  }
});

test('exb2 child-list count (93.3) and resize (93.4) at every depth/page', async () => {
  const extra = (name) => makeObject(name);

  // cmd:65.-1.*.1.2.-1.*.93.-1.*.93.3 indexed-0 main-front child-page count.
  {
    const {cmd, mf, mb} = makeState();
    const raw = [65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 93, 3];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [38, 2, -1, 5, 93, -1, 2, 93, 3]);
    assert.equal(await cmd(resolved), 4, 'computed count is max child key + 1');
    mf.child.childCount = 9;
    assert.equal(await cmd(resolved), 9, 'stored childCount wins over the computed count');
    mf.child.childCount = undefined;
    mf.child.children = new Map();
    assert.equal(await cmd(resolved), 0, 'empty child page counts 0');
    assert.equal(mb.child.children.has(3), true, 'main back child page untouched');
  }

  // cmd:65.-1.*.2.2.-1.*.93.-1.*.93.3 indexed-0 main-back child-page count.
  {
    const {cmd, mb, mf} = makeState();
    const raw = [65, -1, 0, 2, 2, -1, 5, 93, -1, 2, 93, 3];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [37, 2, -1, 5, 93, -1, 2, 93, 3]);
    assert.equal(await cmd(resolved), 4, 'back child page computed count');
    assert.equal(mf.child.children.has(3), true, 'main front child page untouched');
  }

  // cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.3 main-front grandchild-page count.
  {
    const {cmd, mf, mb} = makeState();
    const raw = [65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, 3];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, 3]);
    assert.equal(await cmd(resolved), 5, 'grandchild page computed count (great key 4 + 1)');
    assert.equal(mb.grand.children.has(4), true, 'main back grandchild page untouched');
  }

  // cmd:65.2.2.-1.*.93.4 direct excall-back root child-page resize.
  {
    const {state, cmd, eb, ef} = makeState();
    eb.root.children.set(5, extra('eb-extra'));
    state.frameActions.set('65.2.2.-1.5.93.-1.5.52', {path: [65, 2, 2, -1, 5, 93, -1, 5, 52]});
    state.frameActions.set('65.2.2.-1.5.93.-1.2.52', {path: [65, 2, 2, -1, 5, 93, -1, 2, 52]});
    assert.equal(await cmd([65, 2, 2, -1, 5, 93, 4], [3]), 0);
    assert.equal(eb.root.childCount, 3);
    assert.equal(eb.root.children.has(2), true, 'in-range child kept');
    assert.equal(
      eb.root.children.has(5),
      false,
      'child past the bound destroyed (0x559200 vector)',
    );
    assert.equal(
      state.frameActions.has('65.2.2.-1.5.93.-1.5.52'),
      false,
      'removed child frame actions purged',
    );
    assert.equal(
      state.frameActions.has('65.2.2.-1.5.93.-1.2.52'),
      true,
      'kept child frame actions survive',
    );
    assert.equal(ef.root.childCount, undefined, 'excall front root untouched');
    // Batch-2 fix: the native child-vector resize (0x55d040) treats the
    // count as an unsigned dword capped at 0xb9c93 (cmp at 0x55d0fd).
    await assert.rejects(
      cmd([65, 2, 2, -1, 5, 93, 4], [-1]),
      /Siglus vector too long/,
      'negative child resize throws length_error',
    );
    await assert.rejects(
      cmd([65, 2, 2, -1, 5, 93, 4], [0xb9c94]),
      /Siglus vector too long/,
      'over-cap child resize throws length_error',
    );
    assert.equal(eb.root.childCount, 3, 'rejected resizes leave the vector unchanged');
  }

  // cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.93.4 zero-alias excall-back grandchild-page resize.
  {
    const {cmd, eb, ef} = makeState();
    eb.grand.children.set(8, extra('eb-grand-extra'));
    const raw = [65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, 4];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [65, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, 4]);
    assert.equal(await cmd(resolved, [5]), 0);
    assert.equal(eb.grand.childCount, 5);
    assert.equal(eb.grand.children.has(4), true, 'great-grandchild kept below the bound');
    assert.equal(eb.grand.children.has(8), false, 'extra grandchild-page slot dropped');
    assert.equal(ef.grand.childCount, undefined, 'excall front grandchild untouched');
  }

  // cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.4 main-front grandchild-page resize.
  {
    const {cmd, mf, mb} = makeState();
    mf.grand.children.set(9, extra('mf-grand-extra'));
    const raw = [65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, 4];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, 4]);
    assert.equal(await cmd(resolved, [9]), 0);
    assert.equal(mf.grand.childCount, 9);
    assert.equal(mf.grand.children.has(4), true, 'great-grandchild kept');
    assert.equal(mf.grand.children.has(9), false, 'slot at the bound dropped');
    assert.equal(mb.grand.childCount, undefined, 'main back grandchild untouched');
  }

  // cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.93.4 main-back grandchild-page resize.
  {
    const {cmd, mb, mf} = makeState();
    mb.grand.children.set(7, extra('mb-grand-extra'));
    const raw = [65, -1, 0, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, 4];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, 4]);
    assert.equal(await cmd(resolved, [4]), 0);
    assert.equal(mb.grand.childCount, 4);
    assert.equal(mb.grand.children.has(4), false, 'slot at the bound dropped');
    assert.equal(mb.grand.children.has(7), false, 'slot past the bound dropped');
    assert.equal(mf.grand.childCount, undefined, 'main front grandchild untouched');
  }
});

test('exb2 button states (95/96), set_center (158), set_center_rep (159), source_clip eve (157)', async () => {
  // cmd:65.1.2.-1.*.95 direct excall-front root button normal (state 0).
  {
    const {cmd, ef, eb} = makeState();
    ef.root.disabled = true;
    ef.root.buttonState = 'disable';
    assert.equal(await cmd([65, 1, 2, -1, 5, 95]), 0);
    assert.equal(ef.root.buttonState, 'normal', '95 stores state 0 at +0x34c (0x55c4ec)');
    assert.equal(ef.root.disabled, false);
    assert.equal(eb.root.buttonState, undefined, 'excall back root untouched');
  }

  // cmd:65.1.2.-1.*.96 direct excall-front root button select (state 3),
  // including materialization of a missing root slot.
  {
    const {state, cmd, ef} = makeState();
    assert.equal(await cmd([65, 1, 2, -1, 5, 96]), 0);
    assert.equal(ef.root.buttonState, 'select', '96 stores state 3 at +0x34c (0x55c4fb)');
    assert.equal(ef.root.disabled, false);
    assert.equal(await cmd([65, 1, 2, -1, 77, 96]), 0);
    assert.equal(state.systemObjects.get(77).buttonState, 'select', 'missing root materializes');
    assert.equal(state.systemObjects.get(77).name, '', 'materialized slot starts empty');
  }

  // cmd:65.2.2.-1.*.96 direct excall-back root button select.
  {
    const {cmd, eb, ef} = makeState();
    eb.root.disabled = true;
    eb.root.buttonState = 'disable';
    assert.equal(await cmd([65, 2, 2, -1, 5, 96]), 0);
    assert.equal(eb.root.buttonState, 'select');
    assert.equal(eb.root.disabled, false);
    assert.equal(ef.root.buttonState, undefined, 'excall front root untouched');
  }

  // cmd:65.-1.*.1.2.-1.*.93.-1.*.158 indexed-0 main-front child set_center.
  {
    const {cmd, mf, mb} = makeState();
    mf.child.centerZ = 88;
    const raw = [65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 158];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [38, 2, -1, 5, 93, -1, 2, 158]);
    assert.equal(await cmd(resolved, [30, -10]), 0);
    assert.deepEqual(mf.child.center, [30, -10], 'set_center stores x/y (0x559829)');
    assert.equal(mf.child.centerZ, 88, '2-arg form leaves centerZ');
    assert.equal(await cmd(resolved, [40.9, -20.9, 9]), 0);
    assert.deepEqual(mf.child.center, [40, -20], 'center truncates to int32');
    assert.equal(mf.child.centerZ, 9, '3-arg form stores centerZ');
    assert.equal(mb.child.center, undefined, 'main back child untouched');
  }

  // cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.93.-1.*.159 depth-3 main-back set_center_rep.
  {
    const {cmd, mb, mf} = makeState();
    mb.great.centerRepZ = 77;
    const raw = [65, -1, 0, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 159];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 159]);
    assert.equal(await cmd(resolved, [31, -11]), 0);
    assert.deepEqual(mb.great.centerRep, [31, -11], 'set_center_rep stores x/y (0x559927)');
    assert.equal(mb.great.centerRepZ, 77, '2-arg form leaves centerRepZ');
    assert.equal(await cmd(resolved, [41, -21, 8]), 0);
    assert.deepEqual(mb.great.centerRep, [41, -21]);
    assert.equal(mb.great.centerRepZ, 8, '3-arg form stores centerRepZ');
    assert.equal(mf.great.centerRep, undefined, 'main front depth-3 untouched');
  }

  // cmd:65.-1.*.1.2.-1.*.93.-1.*.157.0 indexed-0 main-front child
  // source_clip_bottom_eve.set, then cmd:65.-1.*.1.2.-1.*.93.-1.*.157.4 wait.
  {
    const {cmd, mf, mb, delayCalls} = makeState();
    mf.child.sourceClipBounds = [1, 2, 3, 4];
    const setRaw = [65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 157, 0];
    const setPath = siglusStagePath(setRaw);
    assert.deepEqual(setPath, [38, 2, -1, 5, 93, -1, 2, 157, 0]);
    assert.equal(await cmd(setPath, [333, 1000, 10, 2]), 0);
    assert.deepEqual(
      mf.child.sourceClipBounds,
      [1, 2, 3, 333],
      'command 157 addresses source-clip edge 3 raw (lea +0x77c)',
    );
    assert.deepEqual(
      [
        mf.child.intEvents.get('sourceClip:3').from,
        mf.child.intEvents.get('sourceClip:3').target,
        mf.child.intEvents.get('sourceClip:3').mode,
      ],
      [4, 333, 0],
    );
    assert.equal(mf.child.intEvents.get('sourceClip:3').anchored, true);
    const waitRaw = [65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 157, 4];
    const waitPath = siglusStagePath(waitRaw);
    assert.deepEqual(waitPath, [38, 2, -1, 5, 93, -1, 2, 157, 4]);
    assert.equal(await cmd(waitPath), 0);
    assert.ok(
      delayCalls.at(-1)[0] > 0 && delayCalls.at(-1)[0] <= 1010,
      'wait within duration+delay',
    );
    assert.equal(mf.child.intEvents.has('sourceClip:3'), false, 'wait clears the one-shot');
    assert.equal(mf.child.sourceClipBounds[3], 333, 'settled bound preserved');
    assert.equal(mb.child.sourceClipBounds, undefined, 'main back child untouched');
  }
});

test('exb2 GAN detours on main-back child and nested-zero grandchild', async () => {
  // cmd:65.-1.*.2.2.-1.*.93.-1.*.16777216 main-back child load_gan and
  // cmd:65.-1.*.2.2.-1.*.93.-1.*.16777217 main-back child start_gan.
  {
    const {cmd, mb, mf} = makeState();
    mb.child.gan = {file: 'old.gan', sequence: 9, loop: false};
    const loadRaw = [65, -1, 0, 2, 2, -1, 5, 93, -1, 2, 16777216];
    const loadPath = siglusStagePath(loadRaw);
    assert.deepEqual(loadPath, [37, 2, -1, 5, 93, -1, 2, 16777216]);
    assert.equal(await cmd(loadPath, ['backchild.gan']), 0);
    assert.equal(mb.child.gan.file, 'backchild.gan', 'load_gan loads arg0 (0x55c914 -> 0x6922a0)');
    assert.equal(mb.child.gan.sequence, undefined, 'load_gan clears prior playback state');
    const startRaw = [65, -1, 0, 2, 2, -1, 5, 93, -1, 2, 16777217];
    const startPath = siglusStagePath(startRaw);
    assert.deepEqual(startPath, [37, 2, -1, 5, 93, -1, 2, 16777217]);
    assert.equal(await cmd(startPath, [3.9, 1]), 0);
    assert.equal(mb.child.gan.file, 'backchild.gan', 'start_gan keeps the loaded file');
    assert.deepEqual([mb.child.gan.sequence, mb.child.gan.loop], [3, true]);
    assert.equal(mb.child.gan.real, false, '2-arg start_gan leaves the real byte 0');
    assert.ok(Number.isFinite(mb.child.gan.started));
    // Batch-2 fix: the 3-arg overload reads slot2 as the real-time byte
    // (leaf 0x6923b0 +0x33), truncated to int32 before the setne test.
    assert.equal(await cmd(startPath, [5, 0, 1]), 0);
    assert.deepEqual(
      [mb.child.gan.sequence, mb.child.gan.loop, mb.child.gan.real],
      [5, false, true],
      '3-arg start_gan stores the real byte',
    );
    assert.equal(await cmd(startPath, [6, 1, 0]), 0);
    assert.equal(mb.child.gan.real, false, 'explicit real 0 stores false');
    assert.equal(await cmd(startPath), 0);
    assert.deepEqual(
      [mb.child.gan.sequence, mb.child.gan.loop],
      [0, true],
      'no-arg start_gan: sequence 0, loop preset 1 (0x55c996)',
    );
    assert.equal(mf.child.gan, undefined, 'main front child untouched');
  }

  // cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.93.-1.*.16777216 nested-zero main-back
  // grandchild load_gan and ...16777217 start_gan.
  {
    const {cmd, mb, mf} = makeState();
    mb.grand.gan = {file: 'old-grand.gan', sequence: 2, loop: true};
    const loadRaw = [65, -1, 0, 0, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 16777216];
    const loadPath = siglusStagePath(loadRaw);
    assert.deepEqual(loadPath, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 16777216]);
    assert.equal(await cmd(loadPath, ['grand.gan']), 0);
    assert.equal(mb.grand.gan.file, 'grand.gan');
    assert.equal(mb.grand.gan.sequence, undefined, 'load_gan clears prior playback state');
    const startRaw = [65, -1, 0, 0, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 16777217];
    const startPath = siglusStagePath(startRaw);
    assert.deepEqual(startPath, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 16777217]);
    assert.equal(await cmd(startPath, [5, 0]), 0);
    assert.deepEqual([mb.grand.gan.sequence, mb.grand.gan.loop], [5, false]);
    assert.equal(mb.grand.gan.file, 'grand.gan', 'start_gan keeps the loaded file');
    assert.equal(mf.grand.gan, undefined, 'main front grandchild untouched');
  }
});

test('exb2 text/number-adjacent: set_string (99) and set_string_param (104) at depth 3', async () => {
  const textPreset = (value) => ({
    value,
    font: 'F',
    bold: false,
    shadow: 0,
    size: 18,
    spaceX: 1,
    spaceY: 2,
    maxChars: 7,
    color: 201,
    shadowColor: 202,
    outlineColor: 203,
    shadowMode: 1,
  });

  // cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.99 zero-alias excall-back
  // depth-3 set_string (type-3 gate at 0x55bb03).
  {
    const {cmd, eb, ef} = makeState();
    eb.great.type = 3;
    eb.great.text = textPreset('old-deep');
    const raw = [65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 99];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [65, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 99]);
    assert.equal(await cmd(resolved, ['hello-deep']), 0);
    assert.equal(eb.great.text.value, 'hello-deep');
    assert.equal(eb.great.text.size, 18, 'set_string preserves the param block');
    eb.great.type = 2;
    assert.equal(await cmd(resolved, ['nope']), 0);
    assert.equal(eb.great.text.value, 'hello-deep', 'type-2 object ignores set_string');
    assert.equal(ef.great.text, undefined, 'excall front depth-3 untouched');
  }

  // cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.104 zero-alias excall-back
  // depth-3 set_string_param (0x55bbad dword stores).
  {
    const {cmd, eb, ef} = makeState();
    eb.great.type = 3;
    eb.great.text = textPreset('deep');
    const raw = [65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 104];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [65, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 104]);
    assert.equal(await cmd(resolved, [20, 4, 5, 9]), 0);
    assert.deepEqual(
      [eb.great.text.size, eb.great.text.spaceX, eb.great.text.spaceY, eb.great.text.maxChars],
      [20, 4, 5, 9],
    );
    assert.deepEqual(
      [
        eb.great.text.color,
        eb.great.text.shadowColor,
        eb.great.text.outlineColor,
        eb.great.text.shadowMode,
      ],
      [101, 102, 103, -1],
      '4-arg form defaults colors to MWND.* with shadowMode -1',
    );
    assert.equal(await cmd(resolved, [22, 1, 2, 3, 111, 112, 2, 113]), 0);
    assert.deepEqual(
      [
        eb.great.text.size,
        eb.great.text.color,
        eb.great.text.shadowColor,
        eb.great.text.shadowMode,
        eb.great.text.outlineColor,
      ],
      [22, 111, 112, 2, 113],
      '8-arg form stores every slot',
    );
    assert.equal(eb.great.text.value, 'deep', 'param writes preserve the string value');
    eb.great.type = 2;
    assert.equal(await cmd(resolved, [30, 9, 9, 9, 9, 9, 9, 9]), 0);
    assert.equal(eb.great.text.size, 22, 'type-2 object ignores set_string_param');
    assert.equal(ef.great.text, undefined, 'excall front depth-3 untouched');
  }

  // Batch-2 fixes: 104 on a missing slot materializes instead of
  // throwing, a text-less object is a handled no-op returning 0, and
  // non-canonical lengths take the native 4-arg branch (colors default).
  {
    const {state, cmd, mf} = makeState();
    assert.equal(await cmd([65, 1, 2, -1, 99, 104], [20, 4, 5, 9]), 0, 'missing-slot 104');
    const created = state.systemObjects.get(99);
    assert.ok(created, 'missing slot materialized by 104');
    assert.equal(created.text, undefined, 'typeless slot has no text block to parameterize');
    assert.equal(
      await cmd([38, 2, -1, 5, 104], [20, 4, 5, 9]),
      0,
      'text-less PCT 104 returns 0, not undefined',
    );
    assert.equal(mf.root.text, undefined, 'text-less object stays text-less');
    mf.child.type = 3;
    mf.child.text = textPreset('five');
    assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 104], [24, 1, 2, 10, 999]), 0);
    assert.deepEqual(
      [mf.child.text.size, mf.child.text.spaceX, mf.child.text.spaceY, mf.child.text.maxChars],
      [24, 1, 2, 10],
    );
    assert.deepEqual(
      [
        mf.child.text.color,
        mf.child.text.shadowColor,
        mf.child.text.outlineColor,
        mf.child.text.shadowMode,
      ],
      [101, 102, 103, -1],
      '5-arg form takes the 4-arg branch: arg4 is not consumed as color',
    );
  }
});

test('exb2 create_save_thumb (116) at grandchild/depth-3 and create_capture (170)', async () => {
  // cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.116 zero-alias excall-back grandchild.
  {
    const {cmd, eb, ef, displayCalls} = makeState();
    const raw = [65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 116];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [65, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 116]);
    assert.equal(await cmd(resolved, [3, 1, 30, 40]), 0);
    const thumb = eb.child.children.get(3);
    assert.equal(thumb.type, 10);
    assert.equal(thumb.name, '');
    assert.equal(thumb.frames[0].width, 64, 'saved thumbnail frame loaded (0x55b259)');
    assert.deepEqual([thumb.x, thumb.y, thumb.visible], [30, 40, true]);
    assert.deepEqual(displayCalls.at(-1), ['savedThumbnail', 'thumb3']);
    // The visible setne tail (0x55b357) stores disp whether or not a
    // thumbnail loaded, and the slot comes from arg0 exactly.
    assert.equal(await cmd(resolved, [9, 1, 31, 41]), 0);
    const thumbMissing = eb.child.children.get(3);
    assert.equal(thumbMissing.type, 10);
    assert.deepEqual(thumbMissing.frames, [], 'no thumbnail frame for an empty slot');
    assert.deepEqual(
      [thumbMissing.x, thumbMissing.y, thumbMissing.visible],
      [31, 41, true],
      'disp=1 stored even without a thumbnail (0x55b357 setne)',
    );
    // Batch-2 fix: x/y truncate to int32 dword slots.
    assert.equal(await cmd(resolved, [3, 1, 30.9, 40.9]), 0);
    assert.deepEqual(
      [eb.child.children.get(3).x, eb.child.children.get(3).y],
      [30, 40],
      'create_save_thumb x/y truncate',
    );
    assert.equal(await cmd(resolved, [3]), 0);
    assert.equal(
      eb.child.children.get(3).visible,
      false,
      '1-arg create_save_thumb disp defaults 0',
    );
    assert.equal(ef.grand.type, undefined, 'excall front grandchild untouched');
  }

  // cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.116 depth-3 excall-back.
  {
    const {cmd, eb, ef, displayCalls} = makeState();
    const raw = [65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 116];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [65, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 116]);
    assert.equal(await cmd(resolved, [3, 0, 7, 8]), 0);
    const thumb = eb.grand.children.get(4);
    assert.equal(thumb.type, 10);
    assert.equal(thumb.frames[0].width, 64, 'depth-3 saved thumbnail loaded');
    assert.deepEqual([thumb.x, thumb.y, thumb.visible], [7, 8, false], 'disp=0 stored from arg1');
    assert.deepEqual(displayCalls.at(-1), ['savedThumbnail', 'thumb3']);
    assert.equal(ef.great.type, undefined, 'excall front depth-3 untouched');
  }

  // cmd:65.-1.*.1.2.-1.*.93.-1.*.170 indexed-0 main-front child create_capture
  // (0x55b36b: init(1), stem "%010d" load via 0x5fab80 family, x/y/visible tail).
  {
    const {state, cmd, mf, mb, captureCalls, captureFrames, looseCalls, looseGraphics, frame} =
      makeState();
    state.frameActions.set('38.2.-1.5.93.-1.2.52', {path: [38, 2, -1, 5, 93, -1, 2, 52]});
    captureFrames.set('0000000123.bmp', frame(33, 44));
    const raw = [65, -1, 0, 1, 2, -1, 5, 93, -1, 2, 170];
    const resolved = siglusStagePath(raw);
    assert.deepEqual(resolved, [38, 2, -1, 5, 93, -1, 2, 170]);
    assert.equal(await cmd(resolved, [123, 1, 15, 25]), 0);
    const captured = mf.root.children.get(2);
    assert.equal(captured.type, 11);
    assert.deepEqual(
      captureCalls,
      ['0000000123.png', '0000000123.bmp'],
      'capture probes the %010d png stem first, then bmp',
    );
    assert.equal(captured.name, '0000000123.bmp');
    assert.equal(captured.frames[0].width, 33, 'bmp capture frame loaded');
    assert.deepEqual([captured.x, captured.y, captured.visible], [15, 25, true]);
    assert.equal(
      state.frameActions.has('38.2.-1.5.93.-1.2.52'),
      false,
      'create clears frame actions',
    );
    // Store miss on both extensions falls back to the loose numbered file.
    looseGraphics.set('0000000124', {filename: '0000000124.png', graphic: frame(55, 66)});
    assert.equal(await cmd(resolved, [124, 0, 1.9, 2.9]), 0);
    const loose = mf.root.children.get(2);
    assert.equal(loose.type, 11);
    assert.equal(loose.name, '0000000124.png', 'loose fallback keeps the loose filename');
    assert.equal(loose.frames[0].width, 55);
    assert.deepEqual([loose.x, loose.y, loose.visible], [1, 2, false]);
    assert.ok(looseCalls.includes('0000000124'), 'loose stem probed after the store misses');
    assert.equal(mb.child.type, undefined, 'main back child untouched');
  }
});

test('exb2 create_movie (120) and movie resume (126) on the excall-front root', async () => {
  const {state, cmd, ef, displayCalls, moviesCreated} = makeState();

  // cmd:65.1.2.-1.*.126 direct excall-front root movie resume with no movie
  // attached is a handled no-op (pause flag clear at 0x55c26c).
  assert.equal(ef.root.movie, undefined, 'fixture root starts without a movie');
  assert.equal(await cmd([65, 1, 2, -1, 5, 126]), 0, 'resume without a movie returns 0');
  // Batch-2 fix: resume on a missing slot is a handled no-op (the pause
  // flag byte clear at 0x55c26c is unconditional), not a throw.
  assert.equal(await cmd([65, 1, 2, -1, 99, 126]), 0, 'missing-slot resume returns 0');
  assert.equal(state.systemObjects.has(99), false, 'missing slot not materialized by 126');

  // cmd:65.1.2.-1.*.120 direct excall-front root create_movie (0x55b3ec).
  assert.equal(await cmd([65, 1, 2, -1, 5, 120], ['mov1', 1, 10, 20]), 0);
  const created = state.systemObjects.get(5);
  assert.notEqual(created, ef.root, 'create_movie replaces the slot wholesale');
  assert.equal(created.type, 9);
  assert.equal(created.name, 'mov1');
  assert.deepEqual([created.x, created.y, created.visible], [10, 20, true]);
  assert.deepEqual(displayCalls.at(-1), ['openMovie', 'mov1', false], '120 opens a non-loop movie');
  assert.equal(moviesCreated.length, 1);
  const movie = moviesCreated[0];
  assert.equal(created.movie, movie);
  assert.equal(movie.playCalls, 1, 'ready_only defaults 0 so the movie plays (preset at 0x55b415)');
  assert.deepEqual(created.movieMeta, {
    loop: false,
    autoFree: true,
    readyOnly: false,
    realTime: true,
  });
  assert.equal(state.objectMovies.has(movie), true, 'opened movie registered for release tracking');

  // cmd:65.1.2.-1.*.126 resume now reaches the attached movie.
  assert.equal(await cmd([65, 1, 2, -1, 5, 126]), 0);
  assert.equal(movie.playCalls, 2, 'resume plays the attached movie');

  // Named ready_only/auto_free slots: named(2)=1 suppresses the play,
  // named(0)=0 records auto_free false.
  assert.equal(await cmd([65, 1, 2, -1, 5, 120], ['mov2', 0, 0, 1], [0, 2]), 0);
  const named = state.systemObjects.get(5);
  assert.equal(named.type, 9);
  assert.equal(named.visible, false, 'positional disp slot 0 stored');
  assert.deepEqual(named.movieMeta, {
    loop: false,
    autoFree: false,
    readyOnly: true,
    realTime: true,
  });
  assert.equal(moviesCreated.length, 2);
  assert.equal(moviesCreated[1].playCalls, 0, 'ready_only movie does not play at create');
  assert.equal(named.movie, moviesCreated[1]);

  // Empty filename logs after init(1) and leaves the slot empty without
  // opening another movie (0x55b4af empty-name early-out).
  assert.equal(await cmd([65, 1, 2, -1, 5, 120], ['']), 0);
  assert.equal(state.systemObjects.has(5), false, 'empty-name create_movie drops the slot');
  assert.equal(moviesCreated.length, 2, 'no movie opened for the empty name');
});
