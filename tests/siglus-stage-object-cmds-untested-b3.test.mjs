import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {siglusObjectCommand} from '../dist/engines/siglus/object-commands.js';
import {siglusStagePath} from '../dist/engines/siglus/object-properties.js';

// Phase 7 Option B slice "09-stage-object-cmds-batch3-remaining".
//
// Closes ALL remaining untested `command` entries on surface `stage.object`
// (63 entries with status.unit_tested === false in verification-ledger.json
// after batch 2; stage.object properties already sit at 100% unit_tested).
// Every ledger path below is exercised through a literal siglusObjectCommand
// call site (stage-list 49 paths are resolved through siglusStagePath first,
// mirroring the command router, with the raw 49 literal asserted alongside).
//
// Native 1.1.141.3 (SiglusEngine.exe, objdump -d --x86-asm-syntax=intel,
// dispatcher 0x5593a0, `cmp [ecx],0xc1` at 0x559468, `ja` 0x55946e,
// `jmp [4*edx+0x55ca08]` at 0x559476; GAN detour `cmp 0x1000000` at
// 0x559456..0x559462). Jump-table handlers pinned in the PE test below:
// 24 width 0x55a987, 25 height 0x55a9d3, 26 set_button_call 0x55c583,
// 35 init 0x55abc3, 41 copy 0x55ba3b, 42 set_button 0x55c39c,
// 49 set_scale 0x559a25, 51 x_eve 0x55a2bc, 53 change_file 0x55baa5,
// 62 get_file_name 0x55ab73, 64 y_eve 0x55a2e1, 67 scale_x_eve 0x55a478,
// 68 scale_y_eve 0x55a49d, 71 rotate_z_eve 0x55a531, 72 tr_eve 0x55a67e,
// 75 bright_eve 0x55a712, 83 color_rate_eve 0x55a7cb, 90 patno_eve 0x55a297,
// 91 all_eve 0x55a85f, 93 child list 0x55c8a6, 98 push_keep 0x55c49e,
// 99 set_string 0x55bae7, 104 set_string_param 0x55bbad, 112 x_rep_eve
// 0x55a32b, 113 y_rep_eve 0x55a350, 115 frame_action_ch 0x55c371,
// 128 movie_wait 0x55c2fb, 132 create_number 0x55af3e, 133 set_number
// 0x55bd36, 134 set_number_param 0x55bd5d, 140 tr_rep_eve 0x55a6a3,
// 141 tr_rep 0x559e7c, 156 source_clip_right_eve 0x55a634,
// 160 set_clip 0x559c8e, 174 type query 0x55bad2, 175 alpha_test 0x55c4c5.
// Event leaf 0x55db90 stores args unclamped (0x55dc06..0x55dc48); loop leaf
// 0x5d2100 (mode 1) and turn leaf 0x5d2140 (mode 2) preserve base_value;
// end (op 3) marks loop_type -1 without overwriting the base value.
//
// Native discrepancy found and fixed in this slice (object-commands.ts):
// movie_wait/movie_wait_key (128/142) on an existing object with no movie
// attached fell through the dispatcher and returned undefined. Native
// JT[128] at 0x55c2fb pushes (0,0) and JT[142] at 0x55c30b pushes (1,1)
// into the wait leaf 0x6036e0 unconditionally; a null movie pointer
// (+0x15f0, cf. check_movie `test eax,eax / je 0x6036d1` at 0x6036b6) is
// never playing, so the wait returns 0 immediately -- exactly like the
// sibling flag leaves 125/126/137/171, which are handled no-ops returning
// 0 on movie-less objects. The dispatcher now returns 0 for 128/142 when
// the object has no movie.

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
  const byte = (va) => bytes[offset(va, 1)];
  return {u32, operand, callTarget, byte};
}

test(
  'PE: object dispatcher table, JT slots for the batch-3 commands, and leaf pins',
  {skip: optional},
  () => {
    const {operand, u32, callTarget, byte} = openAnemoi();
    assert.equal(u32(0x55946a), 0xc1, 'object bound imm at 0x559468');
    const table = operand(0x559479, 0x55ca08);
    const slots = new Map([
      [24, 0x55a987],
      [25, 0x55a9d3],
      [26, 0x55c583],
      [35, 0x55abc3],
      [41, 0x55ba3b],
      [42, 0x55c39c],
      [49, 0x559a25],
      [51, 0x55a2bc],
      [53, 0x55baa5],
      [62, 0x55ab73],
      [64, 0x55a2e1],
      [67, 0x55a478],
      [68, 0x55a49d],
      [71, 0x55a531],
      [72, 0x55a67e],
      [75, 0x55a712],
      [83, 0x55a7cb],
      [90, 0x55a297],
      [91, 0x55a85f],
      [93, 0x55c8a6],
      [98, 0x55c49e],
      [99, 0x55bae7],
      [104, 0x55bbad],
      [112, 0x55a32b],
      [113, 0x55a350],
      [115, 0x55c371],
      [128, 0x55c2fb],
      [132, 0x55af3e],
      [133, 0x55bd36],
      [134, 0x55bd5d],
      [140, 0x55a6a3],
      [141, 0x559e7c],
      [156, 0x55a634],
      [160, 0x559c8e],
      [174, 0x55bad2],
      [175, 0x55c4c5],
    ]);
    for (const [index, target] of slots) {
      assert.equal(u32(table + index * 4), target, 'object JT[' + index + ']');
    }
    // 24/25 overload >= 2: `xor eax,eax` at 0x55a997 / 0x55a9e3 (33 c0)
    // pushes 0 without calling the width/height leaves 0x5ff3a0/0x5ff5c0.
    assert.equal(byte(0x55a997), 0x33, '24 xor opcode at 0x55a997');
    assert.equal(byte(0x55a998), 0xc0, '24 xor modrm at 0x55a997');
    assert.equal(byte(0x55a9e3), 0x33, '25 xor opcode at 0x55a9e3');
    assert.equal(byte(0x55a9e4), 0xc0, '25 xor modrm at 0x55a9e3');
    // 62 get_file_name: `add esi,0xd84` at 0x55ab73 (name field +0xd84).
    assert.equal(u32(0x55ab75), 0xd84, '62 name disp at 0x55ab73');
    // 99 set_string type gate: `cmp [esi+0x1ac],3` at 0x55bb03.
    assert.equal(u32(0x55bb05), 0x1ac, '99 type disp at 0x55bb03');
    assert.equal(byte(0x55bb09), 3, '99 type-3 gate imm8 at 0x55bb03');
    // 128 movie_wait: push 0 / push 0 at 0x55c2fb, call wait leaf 0x6036e0
    // at 0x55c301. check_movie null test: `mov eax,[ecx+0x15f0]` at 0x6036b0.
    assert.equal(byte(0x55c2fb), 0x6a, '128 push imm8 at 0x55c2fb');
    assert.equal(byte(0x55c2fc), 0, '128 push-0 imm at 0x55c2fb');
    assert.equal(callTarget(0x55c301), 0x6036e0, '128 wait-leaf call');
    assert.equal(u32(0x6036b2), 0x15f0, 'check_movie movie disp at 0x6036b0');
    // 83 color_rate_eve: `lea ecx,[esi+0x908]` at 0x55a7dd -> leaf 0x55db90.
    assert.equal(u32(0x55a7df), 0x908, '83 channel disp at 0x55a7dd');
    assert.equal(callTarget(0x55a7e3), 0x55db90, '83 intEvent-leaf call');
    // 156 source_clip_right_eve: `lea ecx,[esi+0x750]` at 0x55a646.
    assert.equal(u32(0x55a648), 0x750, '156 channel disp at 0x55a646');
    assert.equal(callTarget(0x55a64c), 0x55db90, '156 intEvent-leaf call');
    // 140 tr_rep_eve: `lea ecx,[esi+0xc10]` at 0x55a6b5 -> rep leaf 0x55dea0.
    assert.equal(u32(0x55a6b7), 0xc10, '140 tr_rep disp at 0x55a6b5');
    assert.equal(callTarget(0x55a6bb), 0x55dea0, '140 rep-leaf call');
    // 141 tr_rep: `lea ecx,[esi+0xc10]` at 0x559e88 -> rep leaf 0x55d9f0.
    assert.equal(u32(0x559e8a), 0xc10, '141 tr_rep disp at 0x559e88');
    assert.equal(callTarget(0x559e8e), 0x55d9f0, '141 rep-leaf call');
    // 98 push_keep store: mov [esi+0x348],eax at 0x55c4aa.
    assert.equal(u32(0x55c4ac), 0x348, '98 push_keep disp at 0x55c4aa');
    // 175 alpha_test store: mov [esi+0x368],eax at 0x55c4d1.
    assert.equal(u32(0x55c4d3), 0x368, '175 alpha_test disp at 0x55c4d1');
    // 174 type query: cmp [esi+0x1ac],ecx at 0x55bad4, setne cl at 0x55bada.
    assert.equal(u32(0x55bad6), 0x1ac, '174 type-field disp at 0x55bad4');
    assert.equal(byte(0x55badb), 0x95, '174 setne opcode at 0x55bada');
  },
);

// --- Harness ---------------------------------------------------------------

function makeObject(name, extra = {}) {
  return {...emptyDrawObject(), name, visible: true, ...extra};
}

function makeTree(prefix) {
  const great = makeObject(prefix + '-great');
  const grand = makeObject(prefix + '-grand', {children: new Map([[4, great]])});
  const child = makeObject(prefix + '-child', {children: new Map([[3, grand]])});
  const root = makeObject(prefix + '-root', {children: new Map([[2, child]])});
  return {root, child, grand, great};
}

function makeState() {
  const back = makeTree('back');
  const front = makeTree('front');
  const dirtyCalls = [];
  const displayCalls = [];
  const delayCalls = [];
  const faStarts = [];
  const faEnds = [];
  const state = {
    game: {
      config: new Map([
        ['OBJECT.CNT', '64'],
        ['BUTTON_ACTION.0', 'a'],
        ['BUTTON_ACTION.1', 'b'],
        ['BUTTON_ACTION.2', 'c'],
      ]),
      saveKey: 'sob3',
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
      savedThumbnail: async () => ({width: 1, height: 1, x: 0, y: 0, centerX: 0, centerY: 0}),
      openMovie: async (name, loop) => {
        displayCalls.push(['openMovie', name, loop]);
        const movie = {
          name,
          loop,
          playing: false,
          plays: 0,
          pauses: 0,
          closes: 0,
          play() {
            this.plays++;
            this.playing = true;
          },
          pause() {
            this.pauses++;
            this.playing = false;
          },
          close() {
            this.closes++;
          },
        };
        return movie;
      },
      buttonState: () => -1,
    },
    // objects[0] is the front page (38), objects[1] the back page (37).
    objects: [new Map([[5, front.root]]), new Map([[5, back.root]])],
    objectMovies: new Set(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    cgTable: new Map(),
    cgFlags: new Map(),
    messageFont: {name: 'TestFont', bold: false, shadow: 0, showProportional: false},
    renderObjects: async () => {
      state.renderCount = (state.renderCount ?? 0) + 1;
    },
    delay: async (ms, skippable) => {
      delayCalls.push([ms, skippable]);
      return state.delayResult ?? 0;
    },
    markObjectsDirty: (path, moved) => dirtyCalls.push({path: [...path], moved}),
    startFrameAction: async (...args) => {
      faStarts.push(args);
    },
    endFrameAction: async (path) => {
      faEnds.push([...path]);
    },
  };
  const cmd = (path, args = [], named = []) =>
    siglusObjectCommand(state, {path, args, named, scene: 't'});
  return {state, cmd, back, front, dirtyCalls, displayCalls, delayCalls, faStarts, faEnds};
}

function fakeMovie(extra = {}) {
  return {
    name: 'child-movie',
    loop: false,
    playing: false,
    plays: 0,
    pauses: 0,
    closes: 0,
    width: 640,
    height: 480,
    play() {
      this.plays++;
      this.playing = true;
    },
    pause() {
      this.pauses++;
      this.playing = false;
    },
    close() {
      this.closes++;
    },
    ...extra,
  };
}

test('sob3 width/height queries and get_file_name at grandchild depth (24/25/62)', async () => {
  const {cmd, front, back, displayCalls} = makeState();
  const grand = front.grand;

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.62 front grandchild get_file_name reads
  // the name field (+0xd84 at 0x55ab73); a missing slot reads "" and is
  // not materialized, and a missing parent also reads "".
  grand.type = 2;
  grand.name = 'gfile-b3';
  grand.frames = [];
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 62]), 'gfile-b3');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 99, 62]), '');
  assert.equal(front.child.children.has(99), false, 'missing grandchild not materialized by 62');

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.24 front grandchild width: no-arg form
  // queries pattern 0 (JT[24] 0x55a987 overload 0 -> push 0, leaf 0x5ff3a0);
  // the 1-arg form queries arg0; both load the pattern frame on demand.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 24]), 100, 'pattern 0 width');
  assert.deepEqual(displayCalls.at(-1), ['objectGraphic', 'gfile-b3', 0]);

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.25 front grandchild height: 1-arg form
  // queries pattern arg0 through leaf 0x5ff5c0 (height 50 + pattern here).
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 25], [2]), 52, 'pattern 2 height');
  assert.deepEqual(displayCalls.at(-1), ['objectGraphic', 'gfile-b3', 2]);

  // Overload >= 2 pushes 0 (xor eax at 0x55a997/0x55a9e3) without touching
  // the width/height leaves: no graphic load is issued for pattern 1.
  const ogBefore = displayCalls.filter((c) => c[0] === 'objectGraphic').length;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 24], [1, 99]), 0, '2-arg width is 0');
  assert.equal(
    await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 25], [1, 99]),
    0,
    '2-arg height is 0',
  );
  assert.equal(
    displayCalls.filter((c) => c[0] === 'objectGraphic').length,
    ogBefore,
    'overload >= 2 loads no frame',
  );
  // Negative pattern reads 0 without loading.
  assert.equal(
    await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 24], [-1]),
    0,
    'negative pattern width',
  );
  assert.equal(
    displayCalls.filter((c) => c[0] === 'objectGraphic').length,
    ogBefore,
    'negative pattern loads no frame',
  );

  // A movie object (type 9 branch of the width leaf) reports the movie
  // dimensions through 24/25; the 2-arg overload still short-circuits to 0.
  grand.type = 9;
  grand.movie = fakeMovie();
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 24]), 640, 'movie width');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 25], [1]), 480, 'movie height');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 24], [0, 1]), 0, 'movie 2-arg width');
  // A frameless non-graphic object without a movie reads 0 for both.
  grand.movie = undefined;
  grand.frames = [];
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 24]), 0, 'frameless width');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 25]), 0, 'frameless height');
  assert.equal(back.grand.name, 'back-grand', 'back grandchild untouched');

  // Missing parent (child slot dropped): 62 reads "" via the missing-parent
  // guard instead of throwing.
  front.root.children.delete(2);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 62]), '', 'missing parent file name');
});

test('sob3 init/copy/change_file/set_scale and button_call/set_button (35/41/53/49/26/42)', async () => {
  const {state, cmd, back, front} = makeState();

  // cmd:37.2.-1.*.93.-1.*.93.-1.*.35 back grandchild init drops only that
  // slot and clears its frame actions (JT[35] 0x55abc3 -> 0x5f5010(1)).
  state.frameActions.set('37.2.-1.5.93.-1.2.93.-1.3.52', {path: []});
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 35]), 0);
  assert.equal(back.child.children.has(3), false, 'back grandchild slot dropped by init');
  assert.equal(state.frameActions.has('37.2.-1.5.93.-1.2.93.-1.3.52'), false);
  assert.equal(back.child.name, 'back-child', 'back child survives grandchild init');
  assert.equal(front.grand.name, 'front-grand', 'front grandchild untouched by back init');
  // Restore the back grandchild slot under the back child for later steps.
  back.child.children.set(3, back.grand);

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.41 front grandchild copy deep-copies the
  // resolved back source (JT[41] 0x55ba3b -> copy leaf 0x5f9b80); later
  // source edits do not leak, and an unresolvable source drops the slot.
  const source = makeObject('src-b3', {
    x: 66,
    scale: [111, 222],
    children: new Map([[9, makeObject('src-kid')]]),
  });
  state.objects[1].set(7, source);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 41], [[37, 2, -1, 7]]), 0);
  const copied = front.child.children.get(3);
  assert.notEqual(copied, source);
  assert.equal(copied.name, 'src-b3');
  assert.equal(copied.x, 66);
  assert.deepEqual(copied.scale, [111, 222]);
  assert.equal(copied.children.get(9).name, 'src-kid');
  source.x = 999;
  source.scale[0] = 1;
  source.children.get(9).name = 'mutated-kid';
  assert.equal(copied.x, 66, 'copy x independent of source');
  assert.deepEqual(copied.scale, [111, 222], 'copy scale independent of source');
  assert.equal(copied.children.get(9).name, 'src-kid', 'copy child independent of source');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 41], [42]), 0);
  assert.equal(front.child.children.has(3), false, 'unresolvable copy source clears the slot');
  // Re-attach the original front grandchild under the front child.
  front.child.children.set(3, front.grand);

  // cmd:37.2.-1.*.93.-1.*.53 back child change_file clears the frame
  // vector (0x5f5460 at 0x55bab5), assigns the new name (+0xd84 at
  // 0x55babb) and reloads the current pattern frame (0x5fa3e0 at 0x55bac8).
  back.child.type = 2;
  back.child.pattern = 1;
  back.child.x = 12;
  back.child.frames = [
    {width: 1, height: 1, x: 0, y: 0, centerX: 0, centerY: 0},
    {width: 2, height: 2, x: 0, y: 0, centerX: 0, centerY: 0},
  ];
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 53], ['new-bg-b3']), 0);
  assert.equal(back.child.name, 'new-bg-b3');
  assert.equal(back.child.frames[1].width, 101, 'current pattern 1 frame reloaded');
  assert.equal(back.child.frames[0], undefined, 'frame vector cleared before reload');
  assert.equal(back.child.x, 12, 'transform preserved by change_file');
  assert.equal(front.child.name, 'front-child', 'front child untouched by back change_file');

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.49 front grandchild set_scale: the 2-arg
  // form truncates and preserves scaleZ; the 3-arg form stores scaleZ
  // (JT[49] 0x559a25).
  front.grand.scaleZ = 321;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 49], [1500.9, 250.2]), 0);
  assert.deepEqual(front.grand.scale, [1500, 250]);
  assert.equal(front.grand.scaleZ, 321, '2-arg set_scale preserves scaleZ');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 49], [1250, 750, 700]), 0);
  assert.deepEqual(front.grand.scale, [1250, 750]);
  assert.equal(front.grand.scaleZ, 700, '3-arg set_scale stores scaleZ');

  // cmd:37.2.-1.*.93.-1.*.26 back child set_button_call records the call
  // scene/name (JT[26] 0x55c583 -> 0x602490); an empty name clears it.
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 26], ['next.b3']), 0);
  assert.deepEqual(back.child.buttonCall, {scene: 't', command: 'next.b3'});
  assert.equal(front.child.buttonCall, undefined, 'front child untouched by back button_call');
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 26], ['']), 0);
  assert.equal(back.child.buttonCall, undefined, 'empty call name clears the button call');

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.26 front great-grandchild
  // set_button_call at depth 4.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 26], ['deep.b3']), 0);
  assert.deepEqual(front.great.buttonCall, {scene: 't', command: 'deep.b3'});
  assert.equal(back.great.buttonCall, undefined, 'back great untouched by front call');

  // cmd:37.2.-1.*.93.-1.*.42 back child set_button: 1-arg and 2-arg forms
  // leave the later slots at the 0 initializers (JT[42] 0x55c39c zeroes
  // the arg slots at 0x55c3a6.. before the overload reads).
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 42], [7]), 0);
  assert.deepEqual(back.child.button, {id: 7, group: 0, groupNo: 0, actionNo: 0, seNo: 0});
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 42], [7, 9]), 0);
  assert.deepEqual(
    back.child.button,
    {id: 7, group: 9, groupNo: 9, actionNo: 0, seNo: 0},
    '2-arg set_button zeroes action/se slots',
  );

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.42 front grandchild set_button full form.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 42], [8, 10, 2, 5]), 0);
  assert.deepEqual(front.grand.button, {id: 8, group: 10, groupNo: 10, actionNo: 2, seNo: 5});

  // cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.42 stage 1 grandchild set_button
  // resolves to the front grandchild only.
  const stage42 = siglusStagePath([49, -1, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 42]);
  assert.deepEqual(stage42, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 42]);
  assert.equal(await cmd(stage42, [11, 12]), 0);
  assert.deepEqual(
    front.grand.button,
    {id: 11, group: 12, groupNo: 12, actionNo: 0, seNo: 0},
    'stage-1 set_button lands on front grandchild',
  );
  assert.equal(back.grand.button, undefined, 'back grandchild untouched by stage-1 set_button');

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.42 front great-grandchild
  // set_button at depth 4: the 2-arg form zeroes action/se slots.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 42], [21, 22]), 0);
  assert.deepEqual(front.great.button, {id: 21, group: 22, groupNo: 22, actionNo: 0, seNo: 0});
  assert.equal(back.great.button, undefined, 'back great-grandchild untouched');
});

test('sob3 text and number commands at depth (99/104/132/133/134)', async () => {
  const {cmd, back, front, displayCalls} = makeState();

  // cmd:49.-1.*.2.-1.*.99 stage 1 root set_string: the type-3 gate
  // (`cmp [esi+0x1ac],3` at 0x55bb03) assigns the string block only on
  // text objects; a type-2 root keeps its preserved text value.
  front.root.type = 3;
  front.root.text = {
    value: 'old-b3',
    font: 'F',
    bold: false,
    shadow: 0,
    size: 12,
    spaceX: 0,
    spaceY: 0,
    maxChars: 0,
    color: 1,
    shadowColor: 2,
    outlineColor: 3,
    shadowMode: -1,
  };
  const stage99 = siglusStagePath([49, -1, 1, 2, -1, 5, 99]);
  assert.deepEqual(stage99, [38, 2, -1, 5, 99]);
  assert.equal(await cmd(stage99, ['hello-b3']), 0);
  assert.equal(front.root.text.value, 'hello-b3', 'stage-1 set_string lands on front root');
  front.root.type = 2;
  assert.equal(await cmd(stage99, ['ignored-b3']), 0);
  assert.equal(front.root.text.value, 'hello-b3', 'type-2 root ignores set_string');
  front.root.type = 3;
  assert.equal(await cmd([38, 2, -1, 5, 99], ['']), 0);
  assert.equal(front.root.text.value, '', 'empty string is stored on a text root');
  assert.equal(back.root.text, undefined, 'back root text untouched');

  // cmd:49.-1.*.2.-1.*.93.-1.*.99 stage 1 child set_string: resolves to
  // the front child only, under the same type-3 gate.
  front.child.type = 3;
  front.child.text = {
    value: 'child-old-b3',
    font: 'F',
    bold: false,
    shadow: 0,
    size: 12,
    spaceX: 0,
    spaceY: 0,
    maxChars: 0,
    color: 1,
    shadowColor: 2,
    outlineColor: 3,
    shadowMode: -1,
  };
  const stageChild99 = siglusStagePath([49, -1, 1, 2, -1, 5, 93, -1, 2, 99]);
  assert.deepEqual(stageChild99, [38, 2, -1, 5, 93, -1, 2, 99]);
  assert.equal(await cmd(stageChild99, ['child-new-b3']), 0);
  assert.equal(front.child.text.value, 'child-new-b3', 'stage-1 set_string lands on front child');
  front.child.type = 2;
  assert.equal(await cmd(stageChild99, ['child-ignored-b3']), 0);
  assert.equal(front.child.text.value, 'child-new-b3', 'type-2 child ignores set_string');
  assert.equal(back.child.text, undefined, 'back child text untouched by stage-1 set_string');

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.104 front grandchild set_string_param:
  // the 4-arg form defaults colors/shadowMode; the 8-arg form stores the
  // outline color; a type-2 object keeps its preserved text block
  // (JT[104] 0x55bbad, dword stores 0x55bcd8..0x55bd26).
  front.grand.type = 3;
  front.grand.text = {
    value: 'hi-b3',
    font: 'F',
    bold: false,
    shadow: 0,
    size: 12,
    spaceX: 0,
    spaceY: 0,
    maxChars: 0,
    color: 1,
    shadowColor: 2,
    outlineColor: 3,
    shadowMode: 4,
  };
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 104], [20, 4, 5, 9]), 0);
  assert.deepEqual(
    [
      front.grand.text.size,
      front.grand.text.spaceX,
      front.grand.text.spaceY,
      front.grand.text.maxChars,
      front.grand.text.color,
      front.grand.text.shadowColor,
      front.grand.text.outlineColor,
      front.grand.text.shadowMode,
    ],
    [20, 4, 5, 9, -1, -1, -1, -1],
    '4-arg param defaults colors and shadowMode to -1',
  );
  assert.equal(
    await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 104], [22, 1, 2, 3, 111, 112, 2, 113]),
    0,
  );
  assert.deepEqual(
    [
      front.grand.text.color,
      front.grand.text.shadowColor,
      front.grand.text.shadowMode,
      front.grand.text.outlineColor,
    ],
    [111, 112, 2, 113],
    '8-arg param stores the outline color',
  );
  front.grand.type = 2;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 104], [99, 9, 9, 9]), 0);
  assert.equal(front.grand.text.size, 22, 'type-2 grandchild ignores set_string_param');

  // cmd:37.2.-1.*.93.-1.*.93.-1.*.132 back grandchild create_number:
  // type 5 with a zeroed spec and the digit graphic loaded
  // (JT[132] 0x55af3e); an empty name drops the slot.
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 132], ['digits-b3', 1, 45, 99]), 0);
  const numberGrand = back.child.children.get(3);
  assert.equal(numberGrand.type, 5);
  assert.equal(numberGrand.name, 'digits-b3');
  assert.deepEqual(numberGrand.number, {
    value: 0,
    ketaMax: 0,
    dispZero: 0,
    dispSign: 0,
    tumeruSign: 0,
    spaceMod: 0,
    space: 0,
  });
  assert.deepEqual([numberGrand.x, numberGrand.y, numberGrand.visible], [45, 99, true]);
  assert.deepEqual(displayCalls.at(-1), [
    'numberGraphic',
    'digits-b3',
    {value: 0, ketaMax: 0, dispZero: 0, dispSign: 0, tumeruSign: 0, spaceMod: 0, space: 0},
  ]);
  assert.equal(front.grand.number, undefined, 'front grandchild number untouched');

  // cmd:37.2.-1.*.93.-1.*.93.-1.*.133 back grandchild set_number rebuilds
  // the digit graphic only when the value changes (JT[133] 0x55bd36).
  numberGrand.number.value = 42;
  numberGrand.frames = [{width: 8, height: 8, x: 0, y: 0, centerX: 0, centerY: 0}];
  numberGrand.pattern = 0;
  const ngBefore133 = displayCalls.filter((c) => c[0] === 'numberGraphic').length;
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 133], [42]), 0);
  assert.equal(
    displayCalls.filter((c) => c[0] === 'numberGraphic').length,
    ngBefore133,
    'same value does not rebuild the grandchild digit graphic',
  );
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 133], [43.9]), 0);
  assert.equal(numberGrand.number.value, 43, 'grandchild set_number truncates to int32');
  assert.equal(displayCalls.filter((c) => c[0] === 'numberGraphic').length, ngBefore133 + 1);

  // cmd:37.2.-1.*.93.-1.*.93.-1.*.134 back grandchild set_number_param
  // stores the six param dwords and rebuilds on change (JT[134] 0x55bd5d).
  numberGrand.number = {
    value: 43,
    ketaMax: 0,
    dispZero: 0,
    dispSign: 0,
    tumeruSign: 0,
    spaceMod: 0,
    space: 0,
  };
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 134], [4, 1, 0, 0, 0, 1]), 0);
  assert.deepEqual(
    [
      numberGrand.number.ketaMax,
      numberGrand.number.dispZero,
      numberGrand.number.dispSign,
      numberGrand.number.tumeruSign,
      numberGrand.number.spaceMod,
      numberGrand.number.space,
    ],
    [4, 1, 0, 0, 0, 1],
    'grandchild set_number_param stores params on the created slot',
  );
  // Empty create_number name leaves the slot empty (checked last here).
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 132], ['']), 0);
  assert.equal(back.child.children.has(3), false, 'empty number name leaves slot empty');
  back.child.children.set(3, numberGrand);

  // cmd:37.2.-1.*.93.-1.*.134 back child set_number_param same/change gate.
  back.child.type = 5;
  back.child.name = 'childdigits-b3';
  back.child.number = {
    value: 1,
    ketaMax: 0,
    dispZero: 0,
    dispSign: 0,
    tumeruSign: 0,
    spaceMod: 0,
    space: 0,
  };
  back.child.frames = [{width: 8, height: 8, x: 0, y: 0, centerX: 0, centerY: 0}];
  back.child.pattern = 0;
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 134], [3, 1, 0, 0, 0, 1]), 0);
  assert.deepEqual(
    [
      back.child.number.ketaMax,
      back.child.number.dispZero,
      back.child.number.dispSign,
      back.child.number.tumeruSign,
      back.child.number.spaceMod,
      back.child.number.space,
    ],
    [3, 1, 0, 0, 0, 1],
  );
  const ngBefore134 = displayCalls.filter((c) => c[0] === 'numberGraphic').length;
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 134], [3, 1, 0, 0, 0, 1]), 0);
  assert.equal(
    displayCalls.filter((c) => c[0] === 'numberGraphic').length,
    ngBefore134,
    'unchanged child params skip rebuild',
  );
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 134], [5.9, 0, 1, 1, 2, 3]), 0);
  assert.equal(back.child.number.ketaMax, 5, 'child param truncates to int32');
  assert.equal(displayCalls.filter((c) => c[0] === 'numberGraphic').length, ngBefore134 + 1);
  assert.equal(front.child.number, undefined, 'front child number untouched');
});

test('sob3 push_keep/alpha_test/clip/type-query at depth (98/175/160/174)', async () => {
  const {cmd, back, front} = makeState();

  // cmd:37.2.-1.*.93.-1.*.98 back child set_button_push_keep stores the
  // raw int32 arg (+0x348 at 0x55c49e), negatives unnormalized.
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 98], [7.9]), 0);
  assert.equal(back.child.pushKeep, 7, 'push_keep truncates int32 at back child');
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 98], [-3]), 0);
  assert.equal(back.child.pushKeep, -3, 'negative push_keep stored raw');
  assert.equal(front.child.pushKeep, undefined, 'front child push_keep untouched');

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.175 front grandchild set_button_alpha_test
  // stores the raw int (+0x368 at 0x55c4c5), not a boolean.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 175], [-2]), 0);
  assert.equal(front.grand.alphaTest, -2, 'alpha_test stored raw at front grandchild');
  assert.equal(back.grand.alphaTest, undefined, 'back grandchild alpha untouched');

  // cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.175 stage 1 grandchild alpha_test
  // resolves to the front grandchild only.
  const stage175 = siglusStagePath([49, -1, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 175]);
  assert.deepEqual(stage175, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 175]);
  assert.equal(await cmd(stage175, [5.9]), 0);
  assert.equal(front.grand.alphaTest, 5, 'stage-1 alpha_test truncates on front grandchild');
  assert.equal(back.grand.alphaTest, undefined, 'back grandchild untouched by stage-1 alpha');

  // cmd:38.2.-1.*.93.-1.*.160 front child set_clip: use normalized to
  // 0|1 via setne at 0x559c9c, bounds truncate int32 (JT[160] 0x559c8e).
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 160], [2, 10.9, 20, 30, 40]), 0);
  assert.deepEqual(front.child.clip, [1, 10, 20, 30, 40], 'nonzero clip use normalizes to 1');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 160], [0, 1, 2, 3, 4]), 0);
  assert.deepEqual(front.child.clip, [0, 1, 2, 3, 4]);
  assert.equal(back.child.clip, undefined, 'back child clip untouched');

  // cmd:38.2.-1.*.93.-1.*.174 front child type query: setne on the type
  // field (+0x1ac at 0x55bad4) -- type 2 reads 1, type 0 reads 0, and a
  // missing child reads 0 without materializing (JT[174] 0x55bad2).
  front.child.type = 2;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 174]), 1, 'type-2 child reads 1');
  front.child.type = 0;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 174]), 0, 'type-0 child reads 0');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 99, 174]), 0, 'missing child type reads 0');
  assert.equal(front.root.children.has(99), false, 'type query does not materialize a child');
  assert.equal(back.child.type, undefined, 'back child type untouched by front query');
});

test('sob3 movie_wait at child depth incl. no-movie fix (128)', async () => {
  const {state, cmd, front, back} = makeState();

  // cmd:38.2.-1.*.93.-1.*.128 front child movie_wait on a finished
  // auto_free movie returns 0, drops the child slot, and releases the
  // playback handle (JT[128] 0x55c2fb -> wait leaf 0x6036e0(0,0)).
  const autoMovie = fakeMovie();
  front.child.type = 9;
  front.child.movie = autoMovie;
  front.child.movieMeta = {loop: false, autoFree: true, readyOnly: false};
  state.objectMovies.add(autoMovie);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 128]), 0);
  assert.equal(front.root.children.has(2), false, 'auto_free wait drops the child slot');
  assert.equal(autoMovie.closes, 1, 'unused movie handle released and closed');
  assert.equal(state.objectMovies.has(autoMovie), false);
  assert.equal(back.child.movie, undefined, 'back child untouched by front movie wait');

  // Re-seed the child slot: a playing non-auto_free movie that is skipped
  // by the wait delay reports 1, pauses, and keeps the slot.
  const skipMovie = fakeMovie({playing: true});
  front.child.movie = skipMovie;
  front.child.movieMeta = {loop: false, autoFree: false, readyOnly: false};
  front.root.children.set(2, front.child);
  state.delayResult = 1;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 128]), 1, 'skipped movie wait reports 1');
  assert.equal(skipMovie.pauses, 1, 'skipped wait pauses the movie');
  assert.equal(front.root.children.has(2), true, 'non-auto_free wait keeps the child slot');
  state.delayResult = 0;

  // Fix interaction: an existing object with no movie attached waits 0
  // immediately for both 128 and the wait_key sibling 142 (wait leaf runs
  // unconditionally; a null movie pointer is never playing).
  const bareChild = makeObject('bare-child', {type: 2});
  front.root.children.set(2, bareChild);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 128]), 0, 'no-movie movie_wait returns 0');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 142]), 0, 'no-movie movie_wait_key returns 0');
  assert.equal(front.root.children.get(2), bareChild, 'no-movie wait keeps the child slot');
});

test('sob3 x/y/scale eve loop/turn/end and grandchild sets (51/64/67/68)', async () => {
  const {cmd, back, front} = makeState();

  // cmd:37.2.-1.*.51.1 back root x_eve.loop: mode 1 preserves the base x
  // (leaf 0x5d2100) and drops the DOM x mirror + horizontal motion,
  // unanchored on the back page (JT[51] 0x55a2bc).
  back.root.x = 44;
  back.root.positionEvents = {
    x: {from: 0, started: 0, time: {duration: 1}},
    y: {from: 7, started: 0, time: {duration: 1}},
  };
  back.root.horizontalMotion = {from: 0, duration: 1, delay: 0, easing: 0, started: 0};
  assert.equal(await cmd([37, 2, -1, 5, 51, 1], [10, 80, 1000, 0, 0]), 0);
  assert.equal(back.root.x, 44, 'x loop preserves base x');
  assert.equal(back.root.positionEvents.x, undefined, 'x loop drops the DOM x mirror');
  assert.equal(back.root.positionEvents.y.from, 7, 'y mirror survives x loop');
  assert.equal(back.root.horizontalMotion, undefined, 'x loop drops horizontal motion');
  assert.deepEqual(
    [
      back.root.intEvents.get('ch:51').mode,
      back.root.intEvents.get('ch:51').from,
      back.root.intEvents.get('ch:51').target,
    ],
    [1, 10, 80],
  );
  assert.equal(back.root.intEvents.get('ch:51').endAt, Infinity);
  assert.equal(back.root.intEvents.get('ch:51').anchored, undefined, 'back loop stays unanchored');

  // cmd:37.2.-1.*.51.2 back root x_eve.turn: mode 2 on the back page
  // preserves base x, drops the mirrors, and stays unanchored.
  back.root.x = 64;
  back.root.positionEvents = {
    x: {from: 0, started: 0, time: {duration: 1}},
    y: {from: 9, started: 0, time: {duration: 1}},
  };
  back.root.horizontalMotion = {from: 0, duration: 1, delay: 0, easing: 0, started: 0};
  assert.equal(await cmd([37, 2, -1, 5, 51, 2], [10, 81, 1000, 0, 0]), 0);
  assert.equal(back.root.x, 64, 'back x turn preserves base x');
  assert.equal(back.root.positionEvents.x, undefined, 'back x turn drops the DOM x mirror');
  assert.equal(back.root.positionEvents.y.from, 9, 'back y mirror survives x turn');
  assert.equal(back.root.horizontalMotion, undefined, 'back x turn drops horizontal motion');
  assert.deepEqual(
    [
      back.root.intEvents.get('ch:51').mode,
      back.root.intEvents.get('ch:51').from,
      back.root.intEvents.get('ch:51').target,
      back.root.intEvents.get('ch:51').anchored,
    ],
    [2, 10, 81, undefined],
  );

  // cmd:38.2.-1.*.93.-1.*.51.1 front child x_eve.loop: mode 1 at child
  // depth preserves base x and the y mirror, anchored on the front page.
  front.child.x = 66;
  front.child.positionEvents = {
    x: {from: 0, started: 0, time: {duration: 1}},
    y: {from: 4, started: 0, time: {duration: 1}},
  };
  front.child.horizontalMotion = {from: 0, duration: 1, delay: 0, easing: 0, started: 0};
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 51, 1], [5, 50, 1000, 0, 0]), 0);
  assert.equal(front.child.x, 66, 'front child x loop preserves base x');
  assert.equal(front.child.positionEvents.x, undefined, 'front child x loop drops the x mirror');
  assert.equal(front.child.positionEvents.y.from, 4, 'front child y mirror survives x loop');
  assert.equal(front.child.horizontalMotion, undefined);
  assert.deepEqual(
    [
      front.child.intEvents.get('ch:51').mode,
      front.child.intEvents.get('ch:51').from,
      front.child.intEvents.get('ch:51').target,
      front.child.intEvents.get('ch:51').anchored,
    ],
    [1, 5, 50, true],
  );
  assert.equal(back.child.x, 0, 'back child x untouched by front child loop');

  // cmd:38.2.-1.*.51.2 front root x_eve.turn: mode 2 preserves base x,
  // anchored on the front page.
  front.root.x = 55;
  front.root.positionEvents = {x: {from: 0, started: 0, time: {duration: 1}}};
  assert.equal(await cmd([38, 2, -1, 5, 51, 2], [10, 80, 1000, 0, 0]), 0);
  assert.equal(front.root.x, 55, 'x turn preserves base x');
  assert.equal(front.root.positionEvents.x, undefined, 'x turn drops the DOM x mirror');
  assert.deepEqual(
    [
      front.root.intEvents.get('ch:51').mode,
      front.root.intEvents.get('ch:51').from,
      front.root.intEvents.get('ch:51').target,
    ],
    [2, 10, 80],
  );
  assert.equal(front.root.intEvents.get('ch:51').anchored, true, 'front turn anchors');
  assert.equal(back.root.x, 64, 'back root x untouched by front turn');

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.64.0 front grandchild y_eve.set mirrors
  // positionEvents.y with from = previous y (JT[64] 0x55a2e1 specialized).
  front.grand.y = 11;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 64, 0], [66, 800, 5, 1]), 0);
  assert.equal(front.grand.y, 66);
  assert.equal(front.grand.positionEvents.y.from, 11);
  assert.equal(front.grand.positionEvents.y.time.duration, 800);
  assert.deepEqual(
    [
      front.grand.intEvents.get('ch:64').mode,
      front.grand.intEvents.get('ch:64').from,
      front.grand.intEvents.get('ch:64').target,
      front.grand.intEvents.get('ch:64').anchored,
    ],
    [0, 11, 66, true],
  );

  // cmd:37.2.-1.*.93.-1.*.93.-1.*.64.0 back grandchild y_eve.set unanchored.
  back.grand.y = 12;
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 64, 0], [67, 800, 0, 0]), 0);
  assert.equal(back.grand.y, 67);
  assert.equal(back.grand.intEvents.get('ch:64').anchored, undefined, 'back y set unanchored');
  assert.equal(front.grand.y, 66, 'front grandchild y untouched by back set');

  // cmd:38.2.-1.*.64.2 front root y_eve.turn: mode 2 preserves base y and
  // drops only the DOM y mirror.
  front.root.y = 22;
  front.root.positionEvents = {
    x: {from: 3, started: 0, time: {duration: 1}},
    y: {from: 0, started: 0, time: {duration: 1}},
  };
  assert.equal(await cmd([38, 2, -1, 5, 64, 2], [10, 90, 1000, 0, 0]), 0);
  assert.equal(front.root.y, 22, 'y turn preserves base y');
  assert.equal(front.root.positionEvents.y, undefined, 'y turn drops the DOM y mirror');
  assert.equal(front.root.positionEvents.x.from, 3, 'x mirror survives y turn');
  assert.equal(front.root.intEvents.get('ch:64').mode, 2);

  // cmd:38.2.-1.*.93.-1.*.64.3 front child y_eve.end: after a set, end
  // clears the channel and the DOM y mirror while preserving settled y.
  front.child.y = 20;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 64, 0], [77, 1000, 0, 0]), 0);
  assert.equal(front.child.positionEvents.y.from, 20);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 64, 3]), 0);
  assert.equal(front.child.y, 77, 'y end preserves the settled y');
  assert.equal(front.child.positionEvents.y, undefined, 'y end drops the DOM y mirror');
  assert.equal(front.child.intEvents.has('ch:64'), false, 'y end clears the channel');

  // cmd:38.2.-1.*.67.2 front root scale_x_eve.turn: mode 2 preserves
  // scale[0] and drops only the DOM scale-x mirror (JT[67] 0x55a478).
  front.root.scale = [1200, 900];
  front.root.scaleEvents = {
    x: {from: 0, started: 0, time: {duration: 1}},
    y: {from: 8, started: 0, time: {duration: 1}},
  };
  assert.equal(await cmd([38, 2, -1, 5, 67, 2], [1000, 2000, 1000, 0, 0]), 0);
  assert.deepEqual(front.root.scale, [1200, 900], 'scale_x turn preserves scale');
  assert.equal(front.root.scaleEvents.x, undefined, 'scale_x turn drops the x mirror');
  assert.equal(front.root.scaleEvents.y.from, 8, 'scale-y mirror survives scale_x turn');
  assert.deepEqual(
    [
      front.root.intEvents.get('ch:67').mode,
      front.root.intEvents.get('ch:67').from,
      front.root.intEvents.get('ch:67').target,
      front.root.intEvents.get('ch:67').anchored,
    ],
    [2, 1000, 2000, true],
  );

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.67.2 front grandchild scale_x_eve.turn.
  front.grand.scale = [1100, 800];
  front.grand.scaleEvents = {x: {from: 0, started: 0, time: {duration: 1}}};
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 67, 2], [1000, 1500, 1000, 0, 0]), 0);
  assert.deepEqual(front.grand.scale, [1100, 800], 'grandchild scale_x turn preserves scale');
  assert.equal(front.grand.scaleEvents.x, undefined);
  assert.equal(front.grand.intEvents.get('ch:67').mode, 2);

  // cmd:38.2.-1.*.68.2 front root scale_y_eve.turn (JT[68] 0x55a49d).
  front.root.scaleEvents = {
    x: {from: 9, started: 0, time: {duration: 1}},
    y: {from: 0, started: 0, time: {duration: 1}},
  };
  assert.equal(await cmd([38, 2, -1, 5, 68, 2], [500, 1500, 1000, 0, 0]), 0);
  assert.deepEqual(front.root.scale, [1200, 900], 'scale_y turn preserves scale');
  assert.equal(front.root.scaleEvents.y, undefined, 'scale_y turn drops the y mirror');
  assert.equal(front.root.scaleEvents.x.from, 9, 'scale-x mirror survives scale_y turn');
  assert.equal(front.root.intEvents.get('ch:68').mode, 2);

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.68.2 front grandchild scale_y_eve.turn.
  front.grand.scaleEvents = {y: {from: 0, started: 0, time: {duration: 1}}};
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 68, 2], [500, 1600, 1000, 0, 0]), 0);
  assert.deepEqual(front.grand.scale, [1100, 800], 'grandchild scale_y turn preserves scale');
  assert.equal(front.grand.scaleEvents.y, undefined);
  assert.equal(back.grand.scale, undefined, 'back grandchild scale untouched');
});

test('sob3 rotate/bright/color-rate/patno eve loop-turn-end (71/75/83/90)', async () => {
  const {cmd, back, front} = makeState();

  // cmd:38.2.-1.*.93.-1.*.71.0 front child rotate_z_eve.set truncates the
  // target and defaults from to the current rotateZ (JT[71] 0x55a531).
  front.child.rotateZ = 9;
  front.child.rotateY = 3;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 71, 0], [44.9, 1000, 0, 0]), 0);
  assert.equal(front.child.rotateZ, 44, 'rotate_z set truncates the target');
  assert.equal(front.child.rotateY, 3, 'rotateY untouched by rotate_z set');
  assert.deepEqual(
    [
      front.child.intEvents.get('ch:71').mode,
      front.child.intEvents.get('ch:71').from,
      front.child.intEvents.get('ch:71').target,
      front.child.intEvents.get('ch:71').anchored,
    ],
    [0, 9, 44, true],
  );

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.71.0 front grandchild rotate_z_eve.set.
  front.grand.rotateZ = 8;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 71, 0], [45, 1000, 0, 0]), 0);
  assert.equal(front.grand.rotateZ, 45);
  assert.equal(front.grand.intEvents.get('ch:71').from, 8);

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.71.1 front grandchild rotate_z_eve.loop
  // preserves the base rotateZ (leaf 0x5d2100, mode 1).
  front.grand.rotateZ = 33;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 71, 1], [0, 90, 1000, 0, 0]), 0);
  assert.equal(front.grand.rotateZ, 33, 'rotate_z loop preserves base');
  assert.deepEqual(
    [
      front.grand.intEvents.get('ch:71').mode,
      front.grand.intEvents.get('ch:71').from,
      front.grand.intEvents.get('ch:71').target,
    ],
    [1, 0, 90],
  );
  assert.equal(front.grand.intEvents.get('ch:71').endAt, Infinity);

  // cmd:37.2.-1.*.93.-1.*.71.1 back child rotate_z_eve.loop unanchored.
  back.child.rotateZ = 34;
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 71, 1], [1, 91, 1000, 0, 0]), 0);
  assert.equal(back.child.rotateZ, 34, 'back rotate_z loop preserves base');
  assert.equal(back.child.intEvents.get('ch:71').anchored, undefined, 'back loop unanchored');
  assert.equal(front.child.rotateZ, 44, 'front child rotateZ untouched by back loop');

  // cmd:38.2.-1.*.93.-1.*.75.2 front child bright_eve.turn (JT[75] 0x55a712):
  // mode 2 preserves colorProps.bright.
  front.child.colorProps = {bright: 33, colorRate: 44, dark: 55};
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 75, 2], [10, 200, 1000, 0, 0]), 0);
  assert.deepEqual(front.child.colorProps, {bright: 33, colorRate: 44, dark: 55});
  assert.deepEqual(
    [
      front.child.intEvents.get('ch:75').mode,
      front.child.intEvents.get('ch:75').from,
      front.child.intEvents.get('ch:75').target,
    ],
    [2, 10, 200],
  );

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.75.2 front grandchild bright_eve.turn.
  front.grand.colorProps = {bright: 66};
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 75, 2], [10, 210, 1000, 0, 0]), 0);
  assert.equal(front.grand.colorProps.bright, 66, 'grandchild bright turn preserves base');
  assert.equal(front.grand.intEvents.get('ch:75').mode, 2);

  // cmd:38.2.-1.*.75.3 front root bright_eve.end: a set followed by end
  // keeps the settled bright value and clears the channel (op 3 marks
  // loop_type -1 without overwriting base_value).
  front.root.colorProps = {bright: 31};
  assert.equal(await cmd([38, 2, -1, 5, 75, 0], [200, 1000, 0, 0]), 0);
  assert.equal(
    front.root.intEvents.get('ch:75').from,
    31,
    'bright set defaults from current bright',
  );
  assert.equal(await cmd([38, 2, -1, 5, 75, 3]), 0);
  assert.equal(front.root.colorProps.bright, 200, 'bright end preserves settled bright');
  assert.equal(front.root.intEvents.has('ch:75'), false, 'bright end clears the channel');

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.75.3 front grandchild bright_eve.end.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 75, 0], [210, 1000, 0, 0]), 0);
  assert.equal(front.grand.colorProps.bright, 210);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 75, 3]), 0);
  assert.equal(front.grand.colorProps.bright, 210, 'grandchild bright end preserves settled');
  assert.equal(front.grand.intEvents.has('ch:75'), false);

  // cmd:38.2.-1.*.83.2 front root color_rate_eve.turn (JT[83] 0x55a7cb,
  // lea [esi+0x908]): mode 2 preserves colorProps.colorRate.
  front.root.colorProps = {bright: 200, colorRate: 77, dark: 5};
  assert.equal(await cmd([38, 2, -1, 5, 83, 2], [10, 200, 1000, 0, 0]), 0);
  assert.deepEqual(
    front.root.colorProps,
    {bright: 200, colorRate: 77, dark: 5},
    'color_rate turn preserves the whole color block',
  );
  assert.deepEqual(
    [
      front.root.intEvents.get('ch:83').mode,
      front.root.intEvents.get('ch:83').from,
      front.root.intEvents.get('ch:83').target,
    ],
    [2, 10, 200],
  );

  // cmd:38.2.-1.*.93.-1.*.83.2 front child color_rate_eve.turn.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 83, 2], [10, 201, 1000, 0, 0]), 0);
  assert.equal(front.child.colorProps.colorRate, 44, 'child color_rate turn preserves base');
  assert.equal(front.child.colorProps.bright, 33, 'child bright untouched by color_rate turn');

  // cmd:38.2.-1.*.93.-1.*.83.3 front child color_rate_eve.end after a set:
  // the set stores colorRate (not bright), end preserves it and clears.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 83, 0], [202, 1000, 0, 0]), 0);
  assert.equal(front.child.colorProps.colorRate, 202, 'color_rate set stores colorRate');
  assert.equal(front.child.colorProps.bright, 33, 'color_rate set leaves bright alone');
  assert.equal(front.child.intEvents.get('ch:83').from, 44, 'color_rate set defaults from current');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 83, 3]), 0);
  assert.equal(front.child.colorProps.colorRate, 202, 'color_rate end preserves settled rate');
  assert.equal(front.child.intEvents.has('ch:83'), false, 'color_rate end clears the channel');

  // cmd:38.2.-1.*.93.-1.*.90.1 front child patno_eve.loop preserves the
  // base pattern (JT[90] 0x55a297 -> loop leaf 0x5d2100, mode 1).
  front.child.pattern = 3;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 90, 1], [0, 5, 1000, 0, 0]), 0);
  assert.equal(front.child.pattern, 3, 'patno loop preserves base pattern');
  assert.deepEqual(
    [
      front.child.intEvents.get('ch:90').mode,
      front.child.intEvents.get('ch:90').from,
      front.child.intEvents.get('ch:90').target,
    ],
    [1, 0, 5],
  );
  assert.equal(front.child.intEvents.get('ch:90').endAt, Infinity);
  assert.equal(back.child.pattern, 0, 'back child pattern untouched');
});

test('sob3 transparency eve set/turn/wait/wait_key incl. stage-49 (72.0/72.2/72.4/72.10)', async () => {
  const {state, cmd, back, front, delayCalls} = makeState();

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.72.0 front grandchild tr_eve.set stores
  // the target raw into transparency plus the opacity tuple, from
  // defaulting to the previous transparency (JT[72] 0x55a67e -> 0x55db90).
  front.grand.transparency = 201;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 72, 0], [120, 1000, 0, 0]), 0);
  assert.equal(front.grand.transparency, 120);
  assert.deepEqual(front.grand.opacity.slice(0, 5), [120, 1000, 0, 0, 201]);
  assert.deepEqual(
    [
      front.grand.intEvents.get('ch:72').mode,
      front.grand.intEvents.get('ch:72').from,
      front.grand.intEvents.get('ch:72').target,
      front.grand.intEvents.get('ch:72').anchored,
    ],
    [0, 201, 120, true],
  );
  assert.equal(
    state.anchoredOpacities?.has(front.grand.opacity),
    true,
    'front grandchild opacity tuple anchored',
  );

  // cmd:38.2.-1.*.72.2 front root tr_eve.turn preserves transparency and
  // drops the one-shot opacity tuple (turn replaces the prior event).
  front.root.transparency = 77;
  front.root.opacity = [1, 2, 3, 4, 5];
  assert.equal(await cmd([38, 2, -1, 5, 72, 2], [10, 200, 1000, 0, 0]), 0);
  assert.equal(front.root.transparency, 77, 'tr turn preserves base transparency');
  assert.equal(front.root.opacity, undefined, 'tr turn drops the one-shot opacity tuple');
  assert.deepEqual(
    [
      front.root.intEvents.get('ch:72').mode,
      front.root.intEvents.get('ch:72').from,
      front.root.intEvents.get('ch:72').target,
    ],
    [2, 10, 200],
  );

  // cmd:38.2.-1.*.93.-1.*.72.2 front child tr_eve.turn.
  front.child.transparency = 78;
  front.child.opacity = [1, 2, 3, 4, 5];
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 72, 2], [10, 201, 1000, 0, 0]), 0);
  assert.equal(front.child.transparency, 78, 'child tr turn preserves base');
  assert.equal(front.child.opacity, undefined, 'child tr turn drops the opacity tuple');
  assert.equal(back.child.transparency, undefined, 'back child transparency untouched');

  // cmd:49.-1.*.2.-1.*.93.-1.*.72.4 stage 0 child tr_eve.wait -> back
  // child only, on the frozen stage clock: backdating the wall start
  // must not shorten the wait (full duration+delay is delayed).
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 72, 0], [111, 50000, 0, 0]), 0);
  back.child.opacityStarted = performance.now() - 999999;
  const stageWait = siglusStagePath([49, -1, 0, 2, -1, 5, 93, -1, 2, 72, 4]);
  assert.deepEqual(stageWait, [37, 2, -1, 5, 93, -1, 2, 72, 4]);
  const delaysBeforeStageWait = delayCalls.length;
  assert.equal(await cmd(stageWait), 0);
  assert.deepEqual(
    delayCalls.slice(delaysBeforeStageWait),
    [[50000, false]],
    'back child tr wait delays the full duration on the frozen clock',
  );
  assert.equal(back.child.opacity, undefined, 'stage wait clears back child opacity');
  assert.equal(back.child.transparency, 111, 'settled transparency preserved by wait');
  assert.equal(back.child.intEvents.has('ch:72'), false, 'wait clears the tr channel');
  assert.deepEqual(
    front.grand.opacity.slice(0, 5),
    [120, 1000, 0, 0, 201],
    'front opacity survives',
  );

  // cmd:38.2.-1.*.93.-1.*.72.10 front child tr_eve.wait_key: a skipped
  // wait returns 1 with a skippable delay, an unskipped wait returns 0,
  // and the already-skipping fast-path returns 1 without delaying.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 72, 0], [112, 60000, 0, 0]), 0);
  state.delayResult = 1;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 72, 10]), 1, 'skipped wait_key reports 1');
  assert.equal(delayCalls.at(-1)[1], true, 'op10 wait is skippable');
  assert.equal(front.child.opacity, undefined);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 72, 0], [113, 60000, 0, 0]), 0);
  state.delayResult = 0;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 72, 10]), 0, 'unskipped wait_key returns 0');
  assert.equal(front.child.transparency, 113);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 72, 0], [114, 60000, 0, 0]), 0);
  state.skipping = true;
  const delaysBeforeSkip = delayCalls.length;
  assert.equal(
    await cmd([38, 2, -1, 5, 93, -1, 2, 72, 10]),
    1,
    'already-skipping wait_key fast-path',
  );
  assert.equal(delayCalls.length, delaysBeforeSkip, 'skipping wait_key does not delay');
  state.skipping = false;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 72, 10]), 0, 'idle wait_key resolves 0');
});

test('sob3 rep-eve/tr_rep/source-clip/all_eve/frame_action_ch (112/113/140/141/156/91/115)', async () => {
  const {state, cmd, back, front, faEnds, delayCalls} = makeState();

  // cmd:38.2.-1.*.112.-1.*.7 front root x_rep_eve[0].set_real stores the
  // offset with from defaulting to the current slot offset, anchored
  // (JT[112] 0x55a32b -> 0x55dea0 set_real op 7).
  front.root.positionOffsets = {x: [30]};
  assert.equal(await cmd([38, 2, -1, 5, 112, -1, 0, 7], [88, 100000, 0, 0]), 0);
  assert.equal(front.root.positionOffsets.x[0], 88);
  assert.equal(front.root.offsetEvents.x.get(0).from, 30, 'set_real defaults from current offset');
  assert.equal(front.root.offsetEvents.x.get(0).anchored, true);

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.113.-1.*.4 front grandchild
  // y_rep_eve[0].wait: front event waits wall-clock remaining within
  // the duration, clears the slot event, preserves the settled offset.
  front.grand.positionOffsets = {y: [31]};
  assert.equal(
    await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 113, -1, 0, 0], [77, 100000, 0, 0]),
    0,
  );
  assert.equal(front.grand.offsetEvents.y.get(0).from, 31);
  const delaysBefore113 = delayCalls.length;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 113, -1, 0, 4]), 0);
  assert.ok(delayCalls.length > delaysBefore113, 'grandchild y_rep wait delayed');
  const d113 = delayCalls.at(-1)[0];
  assert.ok(d113 > 0 && d113 <= 100000, 'front y_rep wait within duration');
  assert.equal(delayCalls.at(-1)[1], false, 'op4 wait is not skippable');
  assert.equal(front.grand.offsetEvents.y.has(0), false, 'wait clears the y_rep slot event');
  assert.equal(front.grand.positionOffsets.y[0], 77, 'settled y offset preserved');

  // cmd:38.2.-1.*.93.-1.*.113.-1.*.4 front child y_rep_eve[0].wait at
  // child depth (JT[113] 0x55a350 -> 0x55dea0 wait op 4).
  front.child.positionOffsets = {y: [41]};
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 113, -1, 0, 0], [88, 100000, 0, 0]), 0);
  assert.equal(front.child.offsetEvents.y.get(0).from, 41);
  const delaysBeforeChild113 = delayCalls.length;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 113, -1, 0, 4]), 0);
  assert.ok(delayCalls.length > delaysBeforeChild113, 'child y_rep wait delayed');
  const dChild113 = delayCalls.at(-1)[0];
  assert.ok(dChild113 > 0 && dChild113 <= 100000, 'child y_rep wait within duration');
  assert.equal(delayCalls.at(-1)[1], false, 'child op4 wait is not skippable');
  assert.equal(front.child.offsetEvents.y.has(0), false, 'child wait clears the slot event');
  assert.equal(front.child.positionOffsets.y[0], 88, 'child settled y offset preserved');
  assert.equal(front.grand.positionOffsets.y[0], 77, 'grandchild y offset untouched by child wait');

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.140.-1.*.0 front grandchild
  // tr_rep_eve[0].set: target stored truncating, from defaults to the
  // current tr offset, anchored (JT[140] 0x55a6a3 -> 0x55dea0).
  front.grand.trOffsets = [200, 201];
  assert.equal(
    await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 140, -1, 0, 0], [88.9, 1000, 0, 0]),
    0,
  );
  assert.deepEqual(front.grand.trOffsets, [88, 201], 'tr_rep_eve set stores truncated target');
  assert.deepEqual(
    [
      front.grand.intEvents.get('tr_rep:0').mode,
      front.grand.intEvents.get('tr_rep:0').from,
      front.grand.intEvents.get('tr_rep:0').target,
      front.grand.intEvents.get('tr_rep:0').anchored,
    ],
    [0, 200, 88, true],
  );

  // cmd:37.2.-1.*.93.-1.*.140.-1.*.0 back child tr_rep_eve[1].set extends
  // the vector with the 255 default; the padded slot reads from 255 and
  // the back event stays unanchored.
  back.child.trOffsets = [150];
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 140, -1, 1, 0], [77, 1000, 0, 0]), 0);
  assert.deepEqual(back.child.trOffsets, [150, 77], 'tr_rep_eve set pads with the 255 default');
  assert.deepEqual(
    [
      back.child.intEvents.get('tr_rep:1').mode,
      back.child.intEvents.get('tr_rep:1').from,
      back.child.intEvents.get('tr_rep:1').target,
    ],
    [0, 255, 77],
  );
  assert.equal(back.child.intEvents.get('tr_rep:1').anchored, undefined, 'back tr_rep unanchored');
  assert.equal(front.grand.trOffsets[1], 201, 'front tr_offsets untouched by back set');

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.141.2 front grandchild tr_rep.resize:
  // grow pads with 255, shrink truncates values and destroys truncated
  // slot events (JT[141] 0x559e7c -> rep leaf 0x55d9f0 op 2); a negative
  // count throws the vector-length error.
  front.grand.intEvents.set('tr_rep:2', {
    mode: 0,
    from: 0,
    target: 1,
    duration: 1,
    delay: 0,
    easing: 0,
    started: 0,
    endAt: 1,
  });
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 141, 2], [3]), 0);
  assert.deepEqual(front.grand.trOffsets, [88, 201, 255], 'tr_rep grow pads with 255');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 141, 2], [1]), 0);
  assert.deepEqual(front.grand.trOffsets, [88], 'tr_rep shrink truncates');
  assert.equal(
    front.grand.intEvents.has('tr_rep:2'),
    false,
    'shrink destroys truncated slot event',
  );
  assert.equal(front.grand.intEvents.has('tr_rep:0'), true, 'in-range slot event survives');
  await assert.rejects(
    cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 141, 2], [-1]),
    /Siglus vector too long/,
    'negative tr_rep resize throws',
  );

  // cmd:37.2.-1.*.93.-1.*.141.2 back child tr_rep.resize shrink.
  back.child.trOffsets = [10, 20, 30];
  back.child.intEvents.set('tr_rep:2', {
    mode: 0,
    from: 0,
    target: 1,
    duration: 1,
    delay: 0,
    easing: 0,
    started: 0,
    endAt: 1,
  });
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 141, 2], [2]), 0);
  assert.deepEqual(back.child.trOffsets, [10, 20], 'back child tr_rep shrink truncates');
  assert.equal(back.child.intEvents.has('tr_rep:2'), false, 'back shrink destroys slot 2 event');
  assert.deepEqual(front.grand.trOffsets, [88], 'front tr_offsets untouched by back resize');

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.156.0 front grandchild source_clip
  // right-edge eve set writes bounds[2] only (JT[156] 0x55a634,
  // lea [esi+0x750] -> leaf 0x55db90), from defaulting to bounds[2].
  front.grand.sourceClipBounds = [10, 20, 30, 40];
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 156, 0], [99.9, 1000, 0, 0]), 0);
  assert.deepEqual(front.grand.sourceClipBounds, [10, 20, 99, 40], '156 addresses bounds[2]');
  assert.deepEqual(
    [
      front.grand.intEvents.get('sourceClip:2').mode,
      front.grand.intEvents.get('sourceClip:2').from,
      front.grand.intEvents.get('sourceClip:2').target,
    ],
    [0, 30, 99],
  );

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.91.0 front grandchild all_eve.end
  // clears every event channel/mirror on that object while preserving
  // base values (JT[91] 0x55a85f op 0 -> end leaf 0x5fff20).
  const grand = front.grand;
  grand.x = 42;
  grand.y = 43;
  grand.transparency = 190;
  grand.pattern = 2;
  grand.intEvents.set('ch:51', {
    mode: 0,
    from: 0,
    target: 1,
    duration: 1,
    delay: 0,
    easing: 0,
    started: 0,
    endAt: 1,
  });
  grand.positionEvents = {x: {from: 0, started: 0, time: {duration: 1}}};
  grand.scaleEvents = {x: {from: 0, started: 0, time: {duration: 1}}};
  grand.offsetEvents = {x: new Map([[0, {from: 0, started: 0, time: {duration: 1}}]])};
  grand.opacity = [1, 2, 3, 4, 5];
  grand.horizontalMotion = {from: 0, duration: 1, delay: 0, easing: 0, started: 0};
  (front.child.intEvents ??= new Map()).set('ch:51', {
    mode: 0,
    from: 0,
    target: 9,
    duration: 1,
    delay: 0,
    easing: 0,
    started: 0,
    endAt: 1,
  });
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 91, 0]), 0);
  assert.equal(grand.intEvents.size, 0, 'all_eve end clears grandchild intEvents');
  assert.equal(grand.positionEvents, undefined);
  assert.equal(grand.scaleEvents, undefined);
  assert.equal(grand.offsetEvents, undefined);
  assert.equal(grand.opacity, undefined);
  assert.equal(grand.horizontalMotion, undefined);
  assert.deepEqual(
    [grand.x, grand.y, grand.transparency, grand.pattern],
    [42, 43, 190, 2],
    'base values preserved',
  );
  assert.equal(
    front.child.intEvents.has('ch:51'),
    true,
    'child events survive grandchild all_eve end',
  );

  // cmd:38.2.-1.*.93.-1.*.115.1 front child frame_action_ch.resize stores
  // the count and purges channels at/above the new size from both action
  // maps (JT[115] 0x55c371 -> channel leaf 0x560440 resize op).
  front.child.frameActionChannelCount = 3;
  for (const ch of [0, 1, 2]) {
    const key = '38.2.-1.5.93.-1.2.115.-1.' + ch;
    state.frameActions.set(key, {path: [38, 2, -1, 5, 93, -1, 2, 115, -1, ch]});
    state.frameActionCounters.set(key, {});
  }
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 115, 1], [2]), 0);
  assert.equal(front.child.frameActionChannelCount, 2);
  assert.equal(state.frameActions.has('38.2.-1.5.93.-1.2.115.-1.2'), false, 'channel 2 purged');
  assert.equal(state.frameActionCounters.has('38.2.-1.5.93.-1.2.115.-1.2'), false);
  assert.equal(state.frameActions.has('38.2.-1.5.93.-1.2.115.-1.1'), true, 'channel 1 kept');
  assert.equal(back.child.frameActionChannelCount, undefined, 'back child channels untouched');

  // cmd:38.2.-1.*.115.-1.*.2 front root frame_action_ch[1].end forwards
  // the channel path to the end leaf; a channel at/above the allocated
  // count never reaches it (native channel lookup returns NULL).
  front.root.frameActionChannelCount = 3;
  assert.equal(await cmd([38, 2, -1, 5, 115, -1, 1, 2]), 0);
  assert.deepEqual(faEnds, [[38, 2, -1, 5, 115, -1, 1]], 'channel end forwards the channel path');
  assert.equal(await cmd([38, 2, -1, 5, 115, -1, 5, 2]), 0);
  assert.equal(faEnds.length, 1, 'out-of-range channel end is a no-op');
});

test('sob3 back child children resize (93.4) with frame-action purge', async () => {
  const {state, cmd, back, front} = makeState();

  // cmd:37.2.-1.*.93.-1.*.93.4 back child children-vector resize: grow
  // records the size keeping elements; shrink destroys ids at/after the
  // size and purges their frame actions (list dispatcher 0x559200 case 4
  // at 0x559303 -> resize leaf 0x55cda0, via JT[93] 0x55c8a6).
  state.frameActions.set('37.2.-1.5.93.-1.2.93.-1.3.52', {path: []});
  state.frameActions.set('37.2.-1.5.93.-1.2.93.-1.3.93.-1.4.52', {path: []});
  state.frameActions.set('37.2.-1.5.93.-1.2.52', {path: []});
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 93, 4], [5]), 0);
  assert.equal(back.child.childCount, 5, 'grow records the vector size on the back child');
  assert.equal(back.child.children.has(3), true, 'grow keeps the grandchild element');
  assert.equal(
    state.frameActions.has('37.2.-1.5.93.-1.2.93.-1.3.52'),
    true,
    'grow keeps descendant frame actions',
  );
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 93, 4], [2]), 0);
  assert.equal(back.child.childCount, 2);
  assert.equal(back.child.children.has(3), false, 'shrink to 2 destroys grandchild id 3');
  assert.equal(
    state.frameActions.has('37.2.-1.5.93.-1.2.93.-1.3.52'),
    false,
    'shrink purges the destroyed grandchild frame action',
  );
  assert.equal(
    state.frameActions.has('37.2.-1.5.93.-1.2.93.-1.3.93.-1.4.52'),
    false,
    'shrink purges descendant frame actions',
  );
  assert.equal(
    state.frameActions.has('37.2.-1.5.93.-1.2.52'),
    true,
    'the child own frame action survives',
  );
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 93, 3]), 2, 'count query agrees after shrink');
  assert.equal(front.child.childCount, undefined, 'front child untouched by back resize');
  assert.equal(front.child.children.has(3), true, 'front grandchild survives back shrink');
});

test('sob3 interaction chain: create_number -> set_number -> param -> width/name queries', async () => {
  const {cmd, back, front, displayCalls} = makeState();

  // Each step consumes the previous step's slot: create_number builds
  // the back grandchild slot, set_number/param rebuild its digit frame,
  // then the width (24) and file-name (62) queries read the same slot.
  assert.equal(
    await cmd([37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 132], ['chain-digits-b3', 1, 10, 20]),
    0,
  );
  const slot = back.child.children.get(3);
  assert.equal(slot.type, 5);
  assert.deepEqual([slot.x, slot.y, slot.visible], [10, 20, true]);

  const ngBefore = displayCalls.filter((c) => c[0] === 'numberGraphic').length;
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 133], [123]), 0);
  assert.equal(slot.number.value, 123, 'chain set_number lands on the created slot');
  assert.equal(displayCalls.filter((c) => c[0] === 'numberGraphic').length, ngBefore + 1);

  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 134], [3, 1, 0, 0, 0, 1]), 0);
  assert.equal(slot.number.ketaMax, 3, 'chain param lands on the created slot');
  assert.deepEqual([slot.number.dispZero, slot.number.dispSign, slot.number.space], [1, 0, 1]);

  assert.equal(
    await cmd([37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 24]),
    8,
    'chain width reads rebuilt frame',
  );
  assert.equal(
    await cmd([37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 62]),
    'chain-digits-b3',
    'chain file name reads the created slot',
  );
  assert.equal(front.grand.number, undefined, 'front grandchild untouched by the back chain');
  assert.equal(front.grand.name, 'front-grand');
});
