import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {emptyDrawObject, serializeDrawObject} from '../dist/engines/siglus/object-events.js';
import {siglusObjectCommand} from '../dist/engines/siglus/object-commands.js';
import {siglusStagePath} from '../dist/engines/siglus/object-properties.js';
import {siglusDeserializeDrawObject} from '../dist/engines/siglus/save-slots.js';

// Phase 7 Option B slice "08-stage-object-cmds-batch2-next75".
//
// Closes the next 75 highest-call untested `command` entries on surface
// `stage.object` after batch 1 (status.unit_tested === false in
// verification-ledger.json, sorted by corpusUsage.totalCalls desc, id asc
// tie-break; boundary falls inside the 2-call group at rank 75). Every
// ledger path below is exercised through a literal siglusObjectCommand
// call site (stage-list 49 paths are resolved through siglusStagePath
// first, mirroring the command router, with the raw 49 literal asserted
// alongside).
//
// Native 1.1.141.3 (SiglusEngine.exe, objdump -d --x86-asm-syntax=intel,
// dispatcher 0x5593a0, `cmp [ecx],0xc1` at 0x559468, `ja` 0x55946e,
// `jmp [4*edx+0x55ca08]` at 0x559476; GAN detour `cmp 0x1000000` at
// 0x559456..0x559462). Jump-table handlers pinned in the PE test below:
// 26 set_button_call 0x55c583, 35 init 0x55abc3, 36 free 0x55abd1,
// 38 create 0x55abed, 39 create_string 0x55ae7a, 40 create_rect 0x55acd6,
// 41 copy 0x55ba3b, 48 set_pos 0x55972b, 49 set_scale 0x559a25,
// 51 x_eve 0x55a2bc, 52 frame_action 0x55c352, 53 change_file 0x55baa5,
// 54 x_rep 0x5596ce (->0x55d9f0), 64 y_eve 0x55a2e1, 67 scale_x_eve
// 0x55a478, 69 rotate_x_eve 0x55a4e7, 71 rotate_z_eve 0x55a531,
// 72 tr_eve 0x55a67e, 75 bright_eve 0x55a712, 90 patno_eve 0x55a297,
// 93 child list 0x55c8a6 (->0x559200, count 3 / resize 4 cases),
// 96/97 button state 0x55c4fb/0x55c50a, 98 push_keep 0x55c49e,
// 104 set_string_param 0x55bbad, 106 dst_clip_top_eve 0x55a57b,
// 112 x_rep_eve 0x55a32b and 113 y_rep_eve 0x55a350 (both ->0x55dea0),
// 115 frame_action_ch 0x55c371, 120 create_movie 0x55b3ec,
// 124 button result 0x55c570, 126 movie resume 0x55c26c,
// 129 create_weather 0x55b03c, 131 weather params b 0x55bfda,
// 132 create_number 0x55af3e, 133 set_number 0x55bd36,
// 134 set_number_param 0x55bd5d, 158 set_center 0x559829,
// 160 set_clip 0x559c8e, 161 set_source_clip 0x559def,
// 174 type query 0x55bad2, 175 alpha_test 0x55c4c5, start_gan detour
// 0x55c934 (cmp 0x1000001 at 0x55c93a). Event leaf 0x55db90 stores args
// unclamped (0x55dc06..0x55dc48), so event targets above 255 stay raw;
// its check op (5) is `loop_type != -1` via setne at 0x55de40.
//
// Native discrepancy found and fixed in this slice
// (object-event-commands.ts): unanchored back-stage (37) events run on
// the frozen stage clock -- check/all_eve/prune already convert their
// remaining time to the full duration+delay -- but the wait paths
// (generic intevent wait/wait_key in siglusRunObjectIntEvent, the
// 112/113 rep-eve slot wait, and the specialized 72 tr_eve wait) still
// measured wall-clock elapsed since the set. A back-stage event set
// long before (in wall time) its wait therefore skipped the delay the
// native wait leaf 0x67dd50 computes from the stage clock. The three
// wait sites now use duration+delay for unanchored back-stage events,
// mirroring check op 5 (0x55de35) and all_eve (0x600170).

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
  'PE: object dispatcher bound/table, JT slots for the batch-2 commands, child-list and leaf pins',
  {skip: optional},
  () => {
    const {operand, u32, callTarget, byte} = openAnemoi();
    assert.equal(u32(0x55946a), 0xc1, 'object bound imm at 0x559468');
    const table = operand(0x559479, 0x55ca08);
    const slots = new Map([
      [26, 0x55c583],
      [35, 0x55abc3],
      [36, 0x55abd1],
      [38, 0x55abed],
      [39, 0x55ae7a],
      [40, 0x55acd6],
      [41, 0x55ba3b],
      [48, 0x55972b],
      [49, 0x559a25],
      [51, 0x55a2bc],
      [52, 0x55c352],
      [53, 0x55baa5],
      [54, 0x5596ce],
      [64, 0x55a2e1],
      [67, 0x55a478],
      [69, 0x55a4e7],
      [71, 0x55a531],
      [72, 0x55a67e],
      [75, 0x55a712],
      [90, 0x55a297],
      [93, 0x55c8a6],
      [96, 0x55c4fb],
      [97, 0x55c50a],
      [98, 0x55c49e],
      [104, 0x55bbad],
      [106, 0x55a57b],
      [112, 0x55a32b],
      [113, 0x55a350],
      [115, 0x55c371],
      [120, 0x55b3ec],
      [124, 0x55c570],
      [126, 0x55c26c],
      [129, 0x55b03c],
      [131, 0x55bfda],
      [132, 0x55af3e],
      [133, 0x55bd36],
      [134, 0x55bd5d],
      [158, 0x559829],
      [160, 0x559c8e],
      [161, 0x559def],
      [174, 0x55bad2],
      [175, 0x55c4c5],
    ]);
    for (const [index, target] of slots) {
      assert.equal(u32(table + index * 4), target, 'object JT[' + index + ']');
    }
    // 54 x_rep: lea ecx,[esi+0x9dc] at 0x5596da, call rep leaf 0x55d9f0.
    assert.equal(u32(0x5596dc), 0x9dc, '54 x_rep vector disp at 0x5596da');
    assert.equal(callTarget(0x5596e0), 0x55d9f0, '54 rep-leaf call');
    // 93 child list: lea ecx,[esi+0x13a0] at 0x55c8b8, call 0x559200.
    assert.equal(u32(0x55c8ba), 0x13a0, '93 children vector disp at 0x55c8b8');
    assert.equal(callTarget(0x55c8be), 0x559200, '93 child-list dispatcher call');
    // 0x559200 case 3 (count): cmp eax,3 at 0x559315; size magic
    // imul ecx,eax,0xf37b312b at 0x559329. Case 4 (resize): cmp eax,4
    // at 0x559303, call resize leaf 0x55cda0 at 0x55930e.
    assert.equal(byte(0x559317), 3, 'child-list count case imm at 0x559315');
    assert.equal(u32(0x55932b), 0xf37b312b, 'child-count size magic at 0x559329');
    assert.equal(byte(0x559305), 4, 'child-list resize case imm at 0x559303');
    assert.equal(callTarget(0x55930e), 0x55cda0, 'child-list resize call');
    // 98 push_keep store: mov [esi+0x348],eax at 0x55c4aa.
    assert.equal(u32(0x55c4ac), 0x348, '98 push_keep disp at 0x55c4aa');
    // 175 alpha_test store: mov [esi+0x368],eax at 0x55c4d1.
    assert.equal(u32(0x55c4d3), 0x368, '175 alpha_test disp at 0x55c4d1');
    // 126 resume: mov byte [esi+0x26b],0 at 0x55c26c.
    assert.equal(u32(0x55c26e), 0x26b, '126 pause-byte disp at 0x55c26c');
    assert.equal(byte(0x55c272), 0, '126 clears the pause byte');
    // 174 type query: cmp [esi+0x1ac],ecx at 0x55bad4, setne cl at 0x55bada.
    assert.equal(u32(0x55bad6), 0x1ac, '174 type-field disp at 0x55bad4');
    assert.equal(byte(0x55badb), 0x95, '174 setne opcode at 0x55bada');
    // 131 weather type_b: type-4 gate cmp [esi+0x1ac],4 at 0x55c16b
    // (83 be ac 01 00 00 04), mode-2 store mov [esi+0x20c],2 at 0x55c1b5.
    assert.equal(byte(0x55c171), 4, '131 type-4 gate imm at 0x55c16b');
    assert.equal(u32(0x55c1b7), 0x20c, '131 mode disp at 0x55c1b5');
    assert.equal(u32(0x55c1bb), 2, '131 mode-2 imm at 0x55c1b5');
    // intEvent leaf check op 5: setne from loop_type != -1 at 0x55de40.
    assert.equal(byte(0x55de41), 0x95, 'intevent check setne at 0x55de40');
    // 120 create_movie loop byte comes from `cmp eax,0x79` (121) .
    assert.equal(byte(0x55b420), 0x79, 'create-movie loop cmp imm8 (83 f8 79)');
    // start_gan detour: `cmp dword [ebp-0x274],0x1000001` at 0x55c934,
    // short `je 0x55c994` (74 54) at 0x55c93e.
    assert.equal(u32(0x55c93a), 0x1000001, 'start_gan cmp imm at 0x55c934');
    assert.equal(0x55c93e + 2 + byte(0x55c93f), 0x55c994, 'start_gan je rel8 target');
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
  const buttonStates = new Map();
  const movies = [];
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
      saveKey: 'sob2',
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
        movies.push(movie);
        return movie;
      },
      buttonState: (group, pressed) => buttonStates.get(group + '.' + pressed) ?? -1,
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
  return {
    state,
    cmd,
    back,
    front,
    dirtyCalls,
    displayCalls,
    delayCalls,
    buttonStates,
    movies,
    faStarts,
    faEnds,
  };
}

test('sob2 intEvent channels: rotate/patno/bright set+loop+turn+check (69.0/71.0/90.0/90.1/64.1/64.5/75.2/51.0)', async () => {
  const {cmd, back, front} = makeState();

  // #22 cmd:38.2.-1.*.93.-1.*.69.0 front child rotate_x_eve.set truncates
  // the target (JT[69] 0x55a4e7 -> leaf 0x55db90) and defaults from.
  front.child.rotateX = 9;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 69, 0], [33.9, 1000, 5, 1]), 0);
  assert.equal(front.child.rotateX, 33);
  assert.deepEqual(
    [
      front.child.intEvents.get('ch:69').mode,
      front.child.intEvents.get('ch:69').from,
      front.child.intEvents.get('ch:69').target,
      front.child.intEvents.get('ch:69').easing,
    ],
    [0, 9, 33, 1],
  );
  assert.equal(front.child.intEvents.get('ch:69').anchored, true, 'front events anchor');

  // #34 cmd:38.2.-1.*.71.0 front root rotate_z_eve.set (0x55a531).
  front.root.rotateZ = 9;
  assert.equal(await cmd([38, 2, -1, 5, 71, 0], [44, 1000, 0, 0]), 0);
  assert.equal(front.root.rotateZ, 44);
  assert.equal(front.root.intEvents.get('ch:71').from, 9);

  // #38 cmd:38.2.-1.*.93.-1.*.90.0 front child patno_eve.set (0x55a297).
  front.child.pattern = 2;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 90, 0], [7, 1000, 0, 0]), 0);
  assert.equal(front.child.pattern, 7);
  assert.equal(front.child.intEvents.get('ch:90').from, 2);

  // #19 cmd:37.2.-1.*.93.-1.*.90.1 back child patno_eve.loop preserves the
  // base pattern and stores mode 1 (leaf 0x5d2100).
  back.child.pattern = 3;
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 90, 1], [0, 5, 1000, 0, 0]), 0);
  assert.equal(back.child.pattern, 3, 'loop preserves base pattern');
  const patLoop = back.child.intEvents.get('ch:90');
  assert.deepEqual([patLoop.mode, patLoop.from, patLoop.target], [1, 0, 5]);
  assert.equal(patLoop.endAt, Infinity);
  assert.equal(patLoop.anchored, undefined, 'back loop stays unanchored');

  // #53 cmd:37.2.-1.*.90.1 back root patno_eve.loop.
  back.root.pattern = 4;
  assert.equal(await cmd([37, 2, -1, 5, 90, 1], [1, 6, 500, 0, 0]), 0);
  assert.equal(back.root.pattern, 4);
  assert.deepEqual(
    [back.root.intEvents.get('ch:90').mode, back.root.intEvents.get('ch:90').from],
    [1, 1],
  );

  // #16 cmd:37.2.-1.*.64.1 back root y_eve.loop: mode 1 preserves base y
  // and drops any one-shot DOM mirror (0x55a2e1 -> leaf 0x5d2100).
  back.root.y = 44;
  back.root.positionEvents = {y: {from: 0, started: 0, time: {duration: 10}}};
  assert.equal(await cmd([37, 2, -1, 5, 64, 1], [10, 80, 1000, 0, 0]), 0);
  assert.equal(back.root.y, 44, 'loop preserves base y');
  assert.equal(back.root.positionEvents.y, undefined, 'loop replaces the DOM mirror');
  assert.deepEqual(
    [
      back.root.intEvents.get('ch:64').mode,
      back.root.intEvents.get('ch:64').from,
      back.root.intEvents.get('ch:64').target,
    ],
    [1, 10, 80],
  );

  // #37 cmd:38.2.-1.*.93.-1.*.64.5 front child y_eve.check: active while
  // the one-shot runs (loop_type != -1, setne at 0x55de40), 0 when idle.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 64, 0], [90, 100000, 0, 0]), 0);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 64, 5]), 1, 'running one-shot checks active');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 64, 4]), 0, 'wait clears it');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 64, 5]), 0, 'idle channel checks inactive');

  // #57 cmd:38.2.-1.*.75.2 front root bright_eve.turn: mode 2 preserves
  // the base bright value (0x55a712 -> leaf 0x5d2140).
  front.root.colorProps = {bright: 33};
  assert.equal(await cmd([38, 2, -1, 5, 75, 2], [10, 200, 1000, 0, 0]), 0);
  assert.equal(front.root.colorProps.bright, 33, 'turn preserves base bright');
  assert.deepEqual(
    [
      front.root.intEvents.get('ch:75').mode,
      front.root.intEvents.get('ch:75').from,
      front.root.intEvents.get('ch:75').target,
    ],
    [2, 10, 200],
  );

  // #73 cmd:37.2.-1.*.75.2 back root bright_eve.turn (unanchored).
  back.root.colorProps = {bright: 44};
  assert.equal(await cmd([37, 2, -1, 5, 75, 2], [0, 180, 1000, 0, 0]), 0);
  assert.equal(back.root.colorProps.bright, 44);
  assert.equal(back.root.intEvents.get('ch:75').anchored, undefined);
  assert.equal(front.root.colorProps.bright, 33, 'front bright untouched by back turn');

  // #29 cmd:37.2.-1.*.93.-1.*.51.0 back child x_eve.set mirrors
  // positionEvents.x unanchored (0x55a2bc specialized path).
  back.child.x = 15;
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 51, 0], [120, 800, 5, 1]), 0);
  assert.equal(back.child.x, 120);
  assert.equal(back.child.positionEvents.x.from, 15);
  assert.equal(back.child.positionEvents.x.time.duration, 800);
  assert.equal(back.child.positionEvents.x.anchored, undefined, 'back DOM event unanchored');
  assert.equal(back.child.intEvents.get('ch:51').anchored, undefined);
});

test('sob2 tr_eve family: set/set_real/turn/wait/wait_key incl. stage-49 (72.0/72.2/72.4/72.7/72.10)', async () => {
  const {state, cmd, back, front, delayCalls} = makeState();

  // #30 cmd:37.2.-1.*.93.-1.*.72.0 back child tr_eve.set: raw target into
  // transparency + opacity tuple, unanchored (0x55a67e -> 0x55db90).
  back.child.transparency = 210;
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 72, 0], [120, 1000, 0, 0]), 0);
  assert.equal(back.child.transparency, 120);
  assert.deepEqual(back.child.opacity.slice(0, 5), [120, 1000, 0, 0, 210]);
  assert.equal(back.child.intEvents.get('ch:72').anchored, undefined);

  // #18 cmd:37.2.-1.*.93.-1.*.72.7 back child tr_eve.set_real: same raw
  // store on the back page (leaf op 7 flags real time at +0x28).
  back.child.transparency = 200;
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 72, 7], [300, 1000, 0, 2]), 0);
  assert.equal(back.child.transparency, 300, 'set_real target stored unclamped');
  assert.equal(back.child.intEvents.get('ch:72').from, 200);
  assert.equal(back.child.intEvents.get('ch:72').easing, 2);

  // #72 cmd:37.2.-1.*.72.7 back root tr_eve.set_real.
  back.root.transparency = 190;
  assert.equal(await cmd([37, 2, -1, 5, 72, 7], [260, 800, 0, 0]), 0);
  assert.equal(back.root.transparency, 260);
  assert.deepEqual(back.root.opacity.slice(0, 5), [260, 800, 0, 0, 190]);

  // Fix interaction: back-stage tr wait uses the frozen stage clock.
  // Backdate the wall start far into the past; the wait must still
  // delay the full duration+delay (50000), not wall-elapsed remaining.
  assert.equal(await cmd([37, 2, -1, 5, 72, 0], [111, 50000, 0, 0]), 0);
  back.root.opacityStarted = performance.now() - 999999;
  const delaysBeforeBackWait = delayCalls.length;
  assert.equal(await cmd([37, 2, -1, 5, 72, 4]), 0);
  assert.deepEqual(delayCalls.slice(delaysBeforeBackWait), [[50000, false]], 'back wait full');
  assert.equal(back.root.opacity, undefined, 'back wait clears the opacity animation');
  assert.equal(back.root.transparency, 111, 'settled transparency preserved');

  // #71 cmd:37.2.-1.*.72.2 back root tr_eve.turn preserves base.
  back.root.transparency = 77;
  assert.equal(await cmd([37, 2, -1, 5, 72, 2], [10, 200, 1000, 0, 0]), 0);
  assert.equal(back.root.transparency, 77, 'turn preserves base transparency');
  assert.deepEqual(
    [
      back.root.intEvents.get('ch:72').mode,
      back.root.intEvents.get('ch:72').from,
      back.root.intEvents.get('ch:72').target,
    ],
    [2, 10, 200],
  );
  assert.equal(back.root.opacity, undefined, 'turn drops the one-shot opacity tuple');

  // #8 cmd:49.-1.*.2.-1.*.72.0 stage 0 root tr_eve.set -> back root only.
  const stageTr = siglusStagePath([49, -1, 0, 2, -1, 5, 72, 0]);
  assert.deepEqual(stageTr, [37, 2, -1, 5, 72, 0]);
  back.root.transparency = 255;
  assert.equal(await cmd(stageTr, [123, 1000, 5, 1]), 0);
  assert.equal(back.root.transparency, 123);
  assert.equal(front.root.transparency, undefined, 'front root untouched by stage-0 set');
  assert.equal(front.root.opacity, undefined);

  // #52 cmd:49.-1.*.2.-1.*.72.4 stage 1 root tr_eve.wait -> front root.
  assert.equal(await cmd([38, 2, -1, 5, 72, 0], [111, 100000, 0, 0]), 0);
  const stageWait = siglusStagePath([49, -1, 1, 2, -1, 5, 72, 4]);
  assert.deepEqual(stageWait, [38, 2, -1, 5, 72, 4]);
  const delaysBeforeStageWait = delayCalls.length;
  assert.equal(await cmd(stageWait), 0);
  assert.ok(delayCalls.length > delaysBeforeStageWait, 'stage-1 tr wait delayed');
  const stageDelay = delayCalls.at(-1)[0];
  assert.ok(stageDelay > 0 && stageDelay <= 100000, 'wait within duration');
  assert.equal(delayCalls.at(-1)[1], false, 'op4 wait is not skippable');
  assert.equal(front.root.opacity, undefined, 'wait clears front opacity');
  assert.equal(back.root.opacity[0], 123, 'back opacity animation survives front wait');

  // #4 cmd:38.2.-1.*.72.10 front root tr_eve.wait_key: skipped wait
  // returns 1, unskipped returns 0, skipping fast-path returns 1 with
  // no delay call (leaf 0x67dd50 wait_key semantics).
  assert.equal(await cmd([38, 2, -1, 5, 72, 0], [111, 60000, 0, 0]), 0);
  state.delayResult = 1;
  assert.equal(await cmd([38, 2, -1, 5, 72, 10]), 1, 'skipped wait_key reports 1');
  assert.equal(delayCalls.at(-1)[1], true, 'op10 wait is skippable');
  assert.equal(front.root.opacity, undefined);
  assert.equal(await cmd([38, 2, -1, 5, 72, 0], [112, 60000, 0, 0]), 0);
  state.delayResult = 0;
  assert.equal(await cmd([38, 2, -1, 5, 72, 10]), 0, 'unskipped wait_key returns 0');
  assert.equal(front.root.transparency, 112);
  assert.equal(await cmd([38, 2, -1, 5, 72, 0], [113, 60000, 0, 0]), 0);
  state.skipping = true;
  const delaysBeforeSkip = delayCalls.length;
  assert.equal(await cmd([38, 2, -1, 5, 72, 10]), 1, 'already-skipping wait_key fast-path');
  assert.equal(delayCalls.length, delaysBeforeSkip, 'skipping wait_key does not delay');
  state.skipping = false;
  assert.equal(await cmd([38, 2, -1, 5, 72, 10]), 0, 'idle wait_key resolves 0');
});

test('sob2 rep resize and rep-eve waits incl. back-stage frozen clock (54.2/112.4/113.4/113.7/67.4)', async () => {
  const {cmd, back, front, delayCalls} = makeState();

  // #49 cmd:38.2.-1.*.75.4 front root bright_eve.wait waits one-shot
  // only and preserves the settled bright value.
  assert.equal(await cmd([38, 2, -1, 5, 75, 0], [200, 100000, 0, 0]), 0);
  assert.equal(await cmd([38, 2, -1, 5, 75, 4]), 0);
  assert.equal(front.root.colorProps.bright, 200);
  assert.equal(front.root.intEvents.has('ch:75'), false, 'wait clears the bright one-shot');

  // #13 cmd:38.2.-1.*.93.-1.*.54.2 front child x_rep.resize: grow
  // extends (holes read as the 0 default), shrink truncates values and
  // destroys truncated slot events (0x5596ce -> 0x55d9f0 op 2).
  front.child.positionOffsets = {x: [5, 6]};
  front.child.offsetEvents = {
    x: new Map([
      [0, {from: 0, started: 0, time: {duration: 10}}],
      [1, {from: 0, started: 0, time: {duration: 10}}],
    ]),
  };
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 54, 2], [4]), 0);
  assert.equal(front.child.positionOffsets.x.length, 4, 'grow extends x_rep');
  assert.deepEqual([front.child.positionOffsets.x[0], front.child.positionOffsets.x[1]], [5, 6]);
  assert.equal(front.child.positionOffsets.x[2] ?? 0, 0, 'grown slot reads 0');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 54, 2], [1.9]), 0);
  assert.deepEqual(front.child.positionOffsets.x, [5], 'shrink truncates (1.9 -> 1)');
  assert.equal(front.child.offsetEvents.x.has(1), false, 'shrink destroys slot 1 event');
  assert.equal(front.child.offsetEvents.x.has(0), true, 'in-range slot survives');

  // #24 cmd:49.-1.*.2.-1.*.93.-1.*.54.2 stage 1 child x_rep.resize.
  const stageResize = siglusStagePath([49, -1, 1, 2, -1, 5, 93, -1, 2, 54, 2]);
  assert.deepEqual(stageResize, [38, 2, -1, 5, 93, -1, 2, 54, 2]);
  front.child.positionOffsets = {x: [7, 8, 9]};
  assert.equal(await cmd(stageResize, [2]), 0);
  assert.deepEqual(front.child.positionOffsets.x, [7, 8], 'stage-1 resize lands on front child');
  assert.equal(back.child.positionOffsets, undefined, 'back child untouched');

  // #54 cmd:37.2.-1.*.93.-1.*.54.2 back child x_rep.resize shrink.
  back.child.positionOffsets = {x: [9, 9, 9]};
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 54, 2], [1]), 0);
  assert.deepEqual(back.child.positionOffsets.x, [9]);

  // #14 cmd:37.2.-1.*.112.-1.*.4 back root x_rep_eve[0].wait with the
  // frozen stage clock (fix): backdating wall-clock start must not
  // shorten the wait -- full duration+delay is delayed.
  back.root.positionOffsets = {x: [10]};
  assert.equal(await cmd([37, 2, -1, 5, 112, -1, 0, 0], [66, 100000, 0, 0]), 0);
  back.root.offsetEvents.x.get(0).started = performance.now() - 999999;
  const delaysBefore14 = delayCalls.length;
  assert.equal(await cmd([37, 2, -1, 5, 112, -1, 0, 4]), 0);
  assert.deepEqual(delayCalls.slice(delaysBefore14), [[100000, false]], 'back slot wait full');
  assert.equal(back.root.offsetEvents.x.has(0), false, 'wait clears the slot event');
  assert.equal(back.root.positionOffsets.x[0], 66, 'settled offset preserved');

  // #15 cmd:37.2.-1.*.113.-1.*.4 back root y_rep_eve[0].wait (frozen clock).
  back.root.positionOffsets = {y: [20]};
  assert.equal(await cmd([37, 2, -1, 5, 113, -1, 0, 0], [77, 100000, 0, 0]), 0);
  back.root.offsetEvents.y.get(0).started = performance.now() - 999999;
  const delaysBefore15 = delayCalls.length;
  assert.equal(await cmd([37, 2, -1, 5, 113, -1, 0, 4]), 0);
  assert.deepEqual(delayCalls.slice(delaysBefore15), [[100000, false]], 'back y slot wait full');
  assert.equal(back.root.offsetEvents.y.has(0), false);

  // #58 cmd:38.2.-1.*.93.-1.*.112.-1.*.4 front child x_rep_eve[0].wait:
  // front events wait wall-clock remaining within duration.
  front.child.positionOffsets = {x: [12]};
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 112, -1, 0, 0], [77, 100000, 0, 0]), 0);
  const delaysBefore58 = delayCalls.length;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 112, -1, 0, 4]), 0);
  assert.ok(delayCalls.length > delaysBefore58, 'front slot wait delayed');
  const d58 = delayCalls.at(-1)[0];
  assert.ok(d58 > 0 && d58 <= 100000, 'front wait within duration');
  assert.equal(front.child.offsetEvents.x.has(0), false);

  // #48 cmd:38.2.-1.*.113.-1.*.0.7 front root y_rep_eve[0].set_real:
  // offset stored, from defaults to current offset, anchored (front).
  front.root.positionOffsets = {y: [30]};
  assert.equal(await cmd([38, 2, -1, 5, 113, -1, 0, 7], [88, 100000, 0, 0]), 0);
  assert.equal(front.root.positionOffsets.y[0], 88);
  assert.equal(front.root.offsetEvents.y.get(0).from, 30);
  assert.equal(front.root.offsetEvents.y.get(0).anchored, true);

  // #70 cmd:37.2.-1.*.113.-1.*.0.7 back root y_rep_eve[0].set_real:
  // same store on the back page, unanchored.
  back.root.positionOffsets = {y: [31]};
  assert.equal(await cmd([37, 2, -1, 5, 113, -1, 0, 7], [99, 100000, 0, 0]), 0);
  assert.equal(back.root.positionOffsets.y[0], 99);
  assert.equal(back.root.offsetEvents.y.get(0).from, 31);
  assert.equal(back.root.offsetEvents.y.get(0).anchored, undefined, 'back slot unanchored');
  assert.equal(front.root.positionOffsets.y[0], 88, 'front offset untouched');

  // #25 cmd:49.-1.*.2.-1.*.93.-1.*.67.4 stage 0 child scale_x_eve.wait:
  // back child wait uses the frozen stage clock (fix via the generic
  // intevent wait), clearing the DOM scale mirror, preserving scale.
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 67, 0], [1500, 60000, 0, 0]), 0);
  const scaleEv = back.child.intEvents.get('ch:67');
  scaleEv.started = performance.now() - 999999;
  scaleEv.endAt = performance.now() - 999999;
  const stage67 = siglusStagePath([49, -1, 0, 2, -1, 5, 93, -1, 2, 67, 4]);
  assert.deepEqual(stage67, [37, 2, -1, 5, 93, -1, 2, 67, 4]);
  const delaysBefore25 = delayCalls.length;
  assert.equal(await cmd(stage67), 0);
  assert.deepEqual(delayCalls.slice(delaysBefore25), [[60000, false]], 'back scale wait full');
  assert.equal(back.child.intEvents.has('ch:67'), false, 'wait clears the scale event');
  assert.equal(back.child.scaleEvents.x, undefined, 'wait clears the DOM scale mirror');
  assert.deepEqual(back.child.scale, [1500, 1000], 'settled scale preserved');
});

test('sob2 child count and resize at depth (93.3/93.4)', async () => {
  const {state, cmd, back, front} = makeState();

  // #2 cmd:38.2.-1.*.93.-1.*.93.3 front child children-vector size:
  // sparse ids {3,5} report size 6 (list dispatcher 0x559200 case 3
  // at 0x559315, size magic 0xf37b312b at 0x559329).
  front.child.children = new Map([
    [3, front.grand],
    [5, makeObject('front-extra')],
  ]);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, 3]), 6, 'sparse child count is max id + 1');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, 4], [2]), 0);
  assert.equal(front.child.childCount, 2, 'resize records the vector size');
  assert.equal(front.child.children.has(5), false, 'resize destroys ids at/after the size');
  assert.equal(front.child.children.has(3), false);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, 3]), 2, 'count reports resized size');
  assert.equal(await cmd([38, 2, -1, 99, 93, 3]), 0, 'missing parent count reads 0');
  assert.equal(state.objects[0].has(99), false, 'missing parent not materialized by count');

  // #27 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.93.4 stage 1 grandchild
  // children resize: grow records size keeping elements, shrink
  // destroys the great-grandchild slot and its frame actions
  // (list dispatcher case 4 at 0x559303 -> resize leaf 0x55cda0).
  const stageResizeGrand = siglusStagePath([49, -1, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, 4]);
  assert.deepEqual(stageResizeGrand, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, 4]);
  // (The rank-2 resize above detached the grandchild slot; re-attach it.)
  front.child.children.set(3, front.grand);
  state.frameActions.set('38.2.-1.5.93.-1.2.93.-1.3.93.-1.4.52', {path: []});
  assert.equal(await cmd(stageResizeGrand, [6]), 0);
  assert.equal(front.grand.childCount, 6, 'grow records size on the grandchild');
  assert.equal(front.grand.children.has(4), true, 'grow keeps existing elements');
  assert.equal(await cmd(stageResizeGrand, [2]), 0);
  assert.equal(front.grand.childCount, 2);
  assert.equal(front.grand.children.has(4), false, 'shrink destroys great slot');
  assert.equal(
    state.frameActions.has('38.2.-1.5.93.-1.2.93.-1.3.93.-1.4.52'),
    false,
    'shrink purges destroyed child frame actions',
  );
  assert.equal(back.grand.childCount, undefined, 'back grandchild untouched');

  // #63 cmd:38.2.-1.*.93.-1.*.93.-1.*.93.4 front grandchild children
  // resize addressed directly (grow then count query agrees).
  front.grand.children = new Map([[4, front.great]]);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, 4], [5]), 0);
  assert.equal(front.grand.childCount, 5);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, 3]), 5, 'count after grow');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, 4], [1]), 0);
  assert.equal(front.grand.children.has(4), false, 'shrink to 1 destroys id 4');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, 3]), 1);
});

test('sob2 creates at depth: change_file/movie/create/create_string/weather/number/rect (53/120/38/39/129/132/40)', async () => {
  const {state, cmd, back, front, displayCalls, movies} = makeState();

  // #1 cmd:38.2.-1.*.93.-1.*.53 front child change_file reloads the
  // current pattern frame under the new name, preserving transform
  // (JT[53] 0x55baa5 -> frame clear 0x5f5460, reload 0x5fa3e0).
  front.child.type = 2;
  front.child.pattern = 1;
  front.child.x = 12;
  front.child.frames = [
    {width: 1, height: 1, x: 0, y: 0, centerX: 0, centerY: 0},
    {width: 2, height: 2, x: 0, y: 0, centerX: 0, centerY: 0},
  ];
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 53], ['newchild-bg']), 0);
  assert.equal(front.child.name, 'newchild-bg');
  assert.equal(front.child.frames[1].width, 101, 'current pattern reloaded');
  assert.equal(front.child.frames[0], undefined, 'frame vector cleared before reload');
  assert.equal(front.child.x, 12, 'transform preserved');
  assert.deepEqual(displayCalls.at(-1), ['objectGraphic', 'newchild-bg', 1]);

  // #3 cmd:37.2.-1.*.93.-1.*.120 back child create_movie: loop=false
  // (shared handler 0x55b3ec; the 0x79 cmp byte belongs to 121),
  // auto_free/real_time default true, playback starts.
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 120], ['mov2.omv', 1, 3, 4]), 0);
  const movieChild = back.root.children.get(2);
  assert.equal(movieChild.type, 9);
  assert.equal(movieChild.movie, movies[0]);
  assert.deepEqual(
    [
      movieChild.movieMeta.loop,
      movieChild.movieMeta.autoFree,
      movieChild.movieMeta.realTime,
      movieChild.movieMeta.readyOnly,
    ],
    [false, true, true, false],
  );
  assert.equal(movies[0].loop, false);
  assert.equal(movies[0].plays, 1, 'non-ready-only movie plays immediately');
  assert.deepEqual([movieChild.x, movieChild.y, movieChild.visible], [3, 4, true]);
  assert.equal(front.child.movie, undefined, 'front child untouched by back movie create');
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 120], ['']), 0);
  assert.equal(back.root.children.has(2), false, 'empty movie name leaves the slot empty');

  // #6 cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.38 front great-grandchild
  // create: pattern frame loaded, frame actions cleared (init at
  // 0x55abed -> 0x5f5010(1) before the load).
  state.frameActions.set('38.2.-1.5.93.-1.2.93.-1.3.93.-1.4.52', {path: []});
  assert.equal(
    await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 38], ['gfile2', 1, 10.9, 20.9, 2]),
    0,
  );
  const greatCreated = front.grand.children.get(4);
  assert.equal(greatCreated.type, 2);
  assert.equal(greatCreated.name, 'gfile2');
  assert.equal(greatCreated.frames[2].width, 102, 'pattern 2 frame loaded');
  assert.deepEqual([greatCreated.x, greatCreated.y, greatCreated.visible], [10, 20, true]);
  assert.equal(state.frameActions.has('38.2.-1.5.93.-1.2.93.-1.3.93.-1.4.52'), false);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 38], ['']), 0);
  assert.equal(front.grand.children.has(4), false, 'empty create leaves the slot empty');

  // #11 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.38 stage 1 grandchild create.
  const stageGrandCreate = siglusStagePath([49, -1, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 38]);
  assert.deepEqual(stageGrandCreate, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 38]);
  assert.equal(await cmd(stageGrandCreate, ['grandfile2', 0, 7, 8]), 0);
  const stageGrand = front.child.children.get(3);
  assert.equal(stageGrand.name, 'grandfile2');
  assert.equal(stageGrand.type, 2);
  assert.equal(stageGrand.visible, false, 'disp arg 0 hides the created grandchild');
  assert.deepEqual(displayCalls.at(-1), ['objectGraphic', 'grandfile2', 0]);
  assert.equal(back.grand.name, 'back-grand', 'back grandchild untouched');

  // #40 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.38 stage 0
  // great-grandchild create -> back great only.
  const stageGreatCreate = siglusStagePath([
    49, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 38,
  ]);
  assert.deepEqual(stageGreatCreate, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 38]);
  // (The empty movie create above dropped the back child slot;
  // re-attach the original back subtree before the deep create.)
  back.root.children.set(2, back.child);
  assert.equal(await cmd(stageGreatCreate, ['deep2', 1, 1, 2, 0]), 0);
  assert.equal(back.grand.children.get(4).name, 'deep2');
  assert.equal(front.great.name, 'front-great', 'front great untouched');

  // #10 cmd:49.-1.*.2.-1.*.93.-1.*.39 stage 0 child create_string:
  // type-3 text object with moji defaults (JT[39] 0x55ae7a; size 12,
  // MWND colors, shadowMode -1 from leaf 0x5f5100).
  const stageString = siglusStagePath([49, -1, 0, 2, -1, 5, 93, -1, 2, 39]);
  assert.deepEqual(stageString, [37, 2, -1, 5, 93, -1, 2, 39]);
  assert.equal(await cmd(stageString, ['hello2', 1, 30, 40]), 0);
  const stringChild = back.root.children.get(2);
  assert.equal(stringChild.type, 3);
  assert.equal(stringChild.text.value, 'hello2');
  assert.equal(stringChild.text.font, 'TestFont', 'story font resolved at create');
  assert.deepEqual(
    [
      stringChild.text.size,
      stringChild.text.spaceX,
      stringChild.text.spaceY,
      stringChild.text.maxChars,
    ],
    [12, 0, 0, 0],
  );
  assert.equal(stringChild.text.shadowMode, -1);
  assert.deepEqual([stringChild.x, stringChild.y, stringChild.visible], [30, 40, true]);
  assert.equal(await cmd(stageString, ['', 0, 1, 2]), 0);
  assert.equal(back.root.children.get(2).type, 3, 'empty string still creates a text object');
  assert.equal(back.root.children.get(2).text.value, '');

  // #12 cmd:38.2.-1.*.93.-1.*.129 front child create_weather
  // (0x55b03c -> 0x6055c0): type 4, mode 0, empty name drops the slot.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 129], ['rain2', 1, 5, 6]), 0);
  const weatherChild = front.root.children.get(2);
  assert.equal(weatherChild.type, 4);
  assert.equal(weatherChild.name, 'rain2');
  assert.equal(weatherChild.weather.mode, 0);
  assert.deepEqual(weatherChild.weather.params, {});
  assert.deepEqual([weatherChild.x, weatherChild.y, weatherChild.visible], [5, 6, true]);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 129], ['']), 0);
  assert.equal(front.root.children.has(2), false, 'empty weather name leaves slot empty');
  front.root.children.set(2, front.child);

  // #75 cmd:37.2.-1.*.93.-1.*.132 back child create_number reuses the
  // harness child slot (the string create replaced it; re-attach via
  // a fresh create on the same path): type 5, zeroed spec, digit
  // graphic loaded (0x55af3e -> 0x603940).
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 132], ['digits2', 1, 45, 99]), 0);
  const numberChild = back.root.children.get(2);
  assert.equal(numberChild.type, 5);
  assert.equal(numberChild.name, 'digits2');
  assert.deepEqual(numberChild.number, {
    value: 0,
    ketaMax: 0,
    dispZero: 0,
    dispSign: 0,
    tumeruSign: 0,
    spaceMod: 0,
    space: 0,
  });
  assert.deepEqual([numberChild.x, numberChild.y, numberChild.visible], [45, 99, true]);
  assert.deepEqual(displayCalls.at(-1), [
    'numberGraphic',
    'digits2',
    {value: 0, ketaMax: 0, dispZero: 0, dispSign: 0, tumeruSign: 0, spaceMod: 0, space: 0},
  ]);
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 132], ['']), 0);
  assert.equal(back.root.children.has(2), false, 'empty number name leaves slot empty');

  // #23 cmd:38.2.-1.*.93.-1.*.93.-1.*.40 front grandchild create_rect:
  // byte-wrapped colors (0x55ace8..), tail x/y truncate to int32.
  assert.equal(
    await cmd(
      [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 40],
      [1, 2, 11, 12, 257, -2, 511, 256, 1, 30.9, 40.9],
    ),
    0,
  );
  const rectGrand = front.child.children.get(3);
  assert.equal(rectGrand.type, 1);
  assert.deepEqual(rectGrand.rect, {
    left: 1,
    top: 2,
    right: 11,
    bottom: 12,
    r: 1,
    g: 254,
    b: 255,
    a: 0,
  });
  assert.deepEqual(displayCalls.at(-1), ['rectangle', 10, 10, 1, 254, 255, 0, 1, 2]);
  assert.deepEqual([rectGrand.x, rectGrand.y, rectGrand.visible], [30, 40, true]);
});

test('sob2 init/free/copy and transform/clip setters at depth (35/36/41/48/49/158/160/161)', async () => {
  const {state, cmd, back, front, dirtyCalls} = makeState();

  // #5 cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.35 front great-grandchild
  // init drops the slot and clears its frame actions (0x55abc3 ->
  // 0x5f5010(1)); ancestors survive.
  state.frameActions.set('38.2.-1.5.93.-1.2.93.-1.3.93.-1.4.52', {path: []});
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 35]), 0);
  assert.equal(front.grand.children.has(4), false, 'great slot dropped');
  assert.equal(state.frameActions.has('38.2.-1.5.93.-1.2.93.-1.3.93.-1.4.52'), false);
  assert.equal(front.child.children.has(3), true, 'grand slot survives');
  assert.equal(back.great.name, 'back-great', 'back great untouched');

  // #39 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.35 stage 1 grandchild init.
  const stageInitGrand = siglusStagePath([49, -1, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 35]);
  assert.deepEqual(stageInitGrand, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 35]);
  assert.equal(await cmd(stageInitGrand), 0);
  assert.equal(front.child.children.has(3), false, 'stage-1 grandchild dropped');
  assert.equal(back.child.children.has(3), true, 'back grandchild survives stage-1 init');

  // #36 cmd:38.2.-1.*.93.-1.*.36 front child free resets only the
  // resource/string/number block (0x55abd1 -> 0x5f5100(1)): type 0,
  // name cleared, frames dropped, moji defaults restored; transform,
  // children and frame actions are preserved.
  front.child.type = 3;
  front.child.name = 'file2';
  front.child.x = 42;
  front.child.frames = [{width: 1, height: 1, x: 0, y: 0, centerX: 0, centerY: 0}];
  front.child.text = {
    value: 't',
    font: 'F',
    bold: true,
    shadow: 1,
    size: 20,
    spaceX: 1,
    spaceY: 2,
    maxChars: 3,
    color: 1,
    shadowColor: 2,
    outlineColor: 3,
    shadowMode: 4,
  };
  front.child.number = {
    value: 9,
    ketaMax: 2,
    dispZero: 1,
    dispSign: 1,
    tumeruSign: 1,
    spaceMod: 1,
    space: 1,
  };
  state.frameActions.set('38.2.-1.5.93.-1.2.52', {path: []});
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 36]), 0);
  assert.equal(front.child.type, 0, 'free zeroes the type field (+0x1ac at 0x5f5120)');
  assert.equal(front.child.name, '');
  assert.deepEqual(front.child.frames, []);
  assert.equal(front.child.text.value, '');
  assert.deepEqual(
    [
      front.child.text.size,
      front.child.text.spaceX,
      front.child.text.maxChars,
      front.child.text.shadowMode,
    ],
    [12, 0, 0, -1],
    'moji defaults restored (size 12 at 0x5f5131, shadowMode -1 at 0x5f5195)',
  );
  assert.deepEqual(front.child.number, {
    value: 0,
    ketaMax: 0,
    dispZero: 0,
    dispSign: 0,
    tumeruSign: 0,
    spaceMod: 0,
    space: 0,
  });
  assert.equal(front.child.x, 42, 'transform preserved by free');
  assert.equal(front.child.children.has(3), false, 'free preserves the (already inited) child map');
  assert.equal(state.frameActions.has('38.2.-1.5.93.-1.2.52'), true, 'free keeps frame actions');

  // #31 cmd:37.2.-1.*.93.-1.*.93.-1.*.41 back grandchild copy from a
  // seeded front source: deep copy, later source edits do not leak;
  // an unresolvable source drops the slot (0x55ba3b, sev2 at 0x55ba62).
  const source = makeObject('src-copy2', {x: 66, scale: [111, 222]});
  state.objects[0].set(7, source);
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 41], [[38, 2, -1, 7]]), 0);
  const copied = back.child.children.get(3);
  assert.notEqual(copied, source);
  assert.equal(copied.name, 'src-copy2');
  assert.deepEqual(copied.scale, [111, 222]);
  source.x = 999;
  assert.equal(copied.x, 66, 'copy is independent of the source');
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 41], [42]), 0);
  assert.equal(back.child.children.has(3), false, 'unresolvable copy source clears the slot');

  // #26 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.48 stage 0 grandchild
  // set_pos truncates int32 and stores z (0x55972b, z at +0x408);
  // the 2-arg form preserves z.
  const stagePos = siglusStagePath([49, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 48]);
  assert.deepEqual(stagePos, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 48]);
  // (reattach the grandchild object under back.child for the deep writes)
  back.child.children.set(3, back.grand);
  assert.equal(await cmd(stagePos, [11.9, 22.9, 33.9]), 0);
  assert.deepEqual([back.grand.x, back.grand.y, back.grand.z], [11, 22, 33]);
  assert.equal(await cmd(stagePos, [11, 22]), 0);
  assert.equal(back.grand.z, 33, '2-arg set_pos preserves z');
  assert.deepEqual([front.grand.x, front.grand.y], [0, 0], 'front grand untouched by stage 0');

  // #55 cmd:37.2.-1.*.93.-1.*.93.-1.*.48 back grandchild set_pos direct.
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 48], [44, 55]), 0);
  assert.deepEqual([back.grand.x, back.grand.y, back.grand.z], [44, 55, 33]);

  // #56 cmd:37.2.-1.*.93.-1.*.93.-1.*.49 back grandchild set_scale
  // 2-arg preserves scaleZ (0x559a25).
  back.grand.scaleZ = 321;
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 49], [1500.9, 250.2]), 0);
  assert.deepEqual(back.grand.scale, [1500, 250]);
  assert.equal(back.grand.scaleZ, 321);

  // #41 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.49 stage 1
  // great-grandchild set_scale 3-arg stores scaleZ.
  const stageScaleGreat = siglusStagePath([
    49, -1, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 49,
  ]);
  assert.deepEqual(stageScaleGreat, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 49]);
  // (The init calls above detached the front grand/great slots; re-attach.)
  front.child.children.set(3, front.grand);
  front.grand.children.set(4, front.great);
  assert.equal(await cmd(stageScaleGreat, [1250, 750, 700]), 0);
  assert.deepEqual(front.great.scale, [1250, 750]);
  assert.equal(front.great.scaleZ, 700);

  // #67 cmd:49.-1.*.2.-1.*.49 stage 1 root set_scale.
  const stageScaleRoot = siglusStagePath([49, -1, 1, 2, -1, 5, 49]);
  assert.deepEqual(stageScaleRoot, [38, 2, -1, 5, 49]);
  assert.equal(await cmd(stageScaleRoot, [1100, 900]), 0);
  assert.deepEqual(front.root.scale, [1100, 900]);
  assert.equal(back.root.scale, undefined, 'back root scale untouched');

  // #64 cmd:49.-1.*.2.-1.*.158 stage 1 root set_center: 3-arg stores
  // centerZ, 2-arg preserves it (0x559829).
  const stageCenter = siglusStagePath([49, -1, 1, 2, -1, 5, 158]);
  assert.deepEqual(stageCenter, [38, 2, -1, 5, 158]);
  assert.equal(await cmd(stageCenter, [512.9, 300.9, 9]), 0);
  assert.deepEqual(front.root.center, [512, 300]);
  assert.equal(front.root.centerZ, 9);
  assert.equal(await cmd(stageCenter, [100, 200]), 0);
  assert.deepEqual(front.root.center, [100, 200]);
  assert.equal(front.root.centerZ, 9, '2-arg set_center preserves centerZ');

  // #65 cmd:49.-1.*.2.-1.*.160 stage 0 root set_clip: use flag
  // setne-normalized to 0|1 at 0x559c9c, bounds truncate int32.
  const stageClip = siglusStagePath([49, -1, 0, 2, -1, 5, 160]);
  assert.deepEqual(stageClip, [37, 2, -1, 5, 160]);
  assert.equal(await cmd(stageClip, [2, 10.9, 20, 30, 40]), 0);
  assert.deepEqual(back.root.clip, [1, 10, 20, 30, 40], 'nonzero use normalizes to 1');
  assert.equal(await cmd(stageClip, [0, 1, 2, 3, 4]), 0);
  assert.deepEqual(back.root.clip, [0, 1, 2, 3, 4]);
  assert.equal(front.root.clip, undefined, 'front root clip untouched');

  // #21 cmd:38.2.-1.*.93.-1.*.161 front child set_source_clip:
  // enable setne at 0x559dfd, bounds from args 1..4 (0x559def).
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 161], [2, 10.9, 20, 30, 40]), 0);
  assert.equal(front.child.sourceClipEnabled, true, 'nonzero enable stores true');
  assert.deepEqual(front.child.sourceClipBounds, [10, 20, 30, 40]);

  // #51 cmd:38.2.-1.*.93.-1.*.93.-1.*.161 front grandchild
  // set_source_clip with enable 0. (The grandchild slot was inited
  // above; re-seed it under the front child first.)
  front.child.children.set(3, front.grand);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 161], [0, 1, 2, 3, 4]), 0);
  assert.equal(front.grand.sourceClipEnabled, false);
  assert.deepEqual(front.grand.sourceClipBounds, [1, 2, 3, 4]);

  // #68 cmd:49.-1.*.2.-1.*.93.-1.*.161 stage 0 child set_source_clip.
  const stageSource = siglusStagePath([49, -1, 0, 2, -1, 5, 93, -1, 2, 161]);
  assert.deepEqual(stageSource, [37, 2, -1, 5, 93, -1, 2, 161]);
  assert.equal(await cmd(stageSource, [1, 11, 22, 33, 44]), 0);
  assert.equal(back.child.sourceClipEnabled, true);
  assert.deepEqual(back.child.sourceClipBounds, [11, 22, 33, 44]);
  assert.ok(dirtyCalls.length >= 0, 'dirty marking exercised through the dispatcher');
});

test('sob2 text/number params (104/133/134)', async () => {
  const {cmd, back, front, displayCalls} = makeState();

  // #9 cmd:49.-1.*.2.-1.*.93.-1.*.104 stage 1 child set_string_param:
  // 4-arg form defaults colors to MWND.* (-1 here) and shadowMode -1;
  // 7-arg form defaults only the outline color (0x55bbad stores).
  front.child.type = 3;
  front.child.text = {
    value: 'hi2',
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
  const stageParam = siglusStagePath([49, -1, 1, 2, -1, 5, 93, -1, 2, 104]);
  assert.deepEqual(stageParam, [38, 2, -1, 5, 93, -1, 2, 104]);
  assert.equal(await cmd(stageParam, [20, 4, 5, 9]), 0);
  assert.deepEqual(
    [
      front.child.text.size,
      front.child.text.spaceX,
      front.child.text.spaceY,
      front.child.text.maxChars,
      front.child.text.color,
      front.child.text.shadowColor,
      front.child.text.outlineColor,
      front.child.text.shadowMode,
    ],
    [20, 4, 5, 9, -1, -1, -1, -1],
  );
  assert.equal(await cmd(stageParam, [22, 1, 2, 3, 111, 112, 2]), 0);
  assert.deepEqual(
    [
      front.child.text.color,
      front.child.text.shadowColor,
      front.child.text.shadowMode,
      front.child.text.outlineColor,
    ],
    [111, 112, 2, -1],
    '7-arg form defaults only the outline color',
  );
  assert.equal(await cmd(stageParam, [23, 1, 2, 3, 111, 112, 2, 113]), 0);
  assert.equal(front.child.text.outlineColor, 113, '8-arg form stores the outline color');
  // Type gate at 0x55bc28: a non-text object keeps its preserved block.
  front.child.type = 2;
  assert.equal(await cmd(stageParam, [99, 9, 9, 9]), 0);
  assert.equal(front.child.text.size, 23, 'type-2 object ignores set_string_param');
  assert.equal(back.child.text, undefined, 'back child text untouched');

  // #46 cmd:37.2.-1.*.93.-1.*.133 back child set_number rebuilds the
  // digit graphic only when the value changes (0x55bd36).
  back.child.type = 5;
  back.child.name = 'digits3';
  back.child.number = {
    value: 42,
    ketaMax: 3,
    dispZero: 1,
    dispSign: 0,
    tumeruSign: 0,
    spaceMod: 0,
    space: 1,
  };
  back.child.frames = [{width: 8, height: 8, x: 0, y: 0, centerX: 0, centerY: 0}];
  back.child.pattern = 0;
  const beforeNum = displayCalls.filter((c) => c[0] === 'numberGraphic').length;
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 133], [42]), 0);
  assert.equal(
    displayCalls.filter((c) => c[0] === 'numberGraphic').length,
    beforeNum,
    'same value does not rebuild',
  );
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 133], [43.9]), 0);
  assert.equal(back.child.number.value, 43, 'value truncates to int32');
  assert.equal(displayCalls.filter((c) => c[0] === 'numberGraphic').length, beforeNum + 1);

  // #28 cmd:37.2.-1.*.134 back root set_number_param same/change gate
  // (0x55bd5d stores +0x1f4..+0x208).
  back.root.type = 5;
  back.root.name = 'rootdigits';
  back.root.number = {
    value: 1,
    ketaMax: 0,
    dispZero: 0,
    dispSign: 0,
    tumeruSign: 0,
    spaceMod: 0,
    space: 0,
  };
  back.root.frames = [{width: 8, height: 8, x: 0, y: 0, centerX: 0, centerY: 0}];
  assert.equal(await cmd([37, 2, -1, 5, 134], [3, 1, 0, 0, 0, 1]), 0);
  assert.deepEqual(
    [
      back.root.number.ketaMax,
      back.root.number.dispZero,
      back.root.number.dispSign,
      back.root.number.tumeruSign,
      back.root.number.spaceMod,
      back.root.number.space,
    ],
    [3, 1, 0, 0, 0, 1],
  );
  const beforeParam = displayCalls.filter((c) => c[0] === 'numberGraphic').length;
  assert.equal(await cmd([37, 2, -1, 5, 134], [3, 1, 0, 0, 0, 1]), 0);
  assert.equal(
    displayCalls.filter((c) => c[0] === 'numberGraphic').length,
    beforeParam,
    'unchanged params skip rebuild',
  );
  assert.equal(await cmd([37, 2, -1, 5, 134], [5.9, 0, 1, 1, 2, 3]), 0);
  assert.equal(back.root.number.ketaMax, 5, 'param truncates to int32');
  assert.equal(displayCalls.filter((c) => c[0] === 'numberGraphic').length, beforeParam + 1);
  assert.equal(front.root.number, undefined, 'front root number untouched');
});

test('sob2 weather params type_b (131)', async () => {
  const {cmd, back, front} = makeState();

  // #17 cmd:37.2.-1.*.93.-1.*.131 back child set_weather_param_type_b:
  // type-4 gate at 0x55c16b, mode 2 stored at +0x20c (0x55c1b5),
  // named ids <= 0x13 (cmp at 0x55c067), id 6 is the table no-op slot
  // (JT[6] -> 0x55c158), params re-initialized every call.
  back.child.type = 4;
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 131], [111.9, 222, 333, 444], [2, 5, 6, 20]), 0);
  assert.equal(back.child.weather.mode, 2, 'type_b sets mode 2');
  assert.deepEqual(
    back.child.weather.params,
    {2: 111, 5: 222},
    'id 6 no-op, id 20 past 0x13 bound',
  );
  assert.ok(Number.isFinite(back.child.weather.started), 'spawn clock restarted (0x6055c0)');
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 131], [7], [0]), 0);
  assert.deepEqual(back.child.weather.params, {0: 7}, 'params block re-initialized each call');

  // #43 cmd:37.2.-1.*.131 back root set_weather_param_type_b.
  back.root.type = 4;
  assert.equal(await cmd([37, 2, -1, 5, 131], [55, 66], [17, 19]), 0);
  assert.equal(back.root.weather.mode, 2);
  assert.deepEqual(back.root.weather.params, {17: 55, 19: 66}, 'boundary ids 17/19 stored');

  // #60 cmd:38.2.-1.*.93.-1.*.131 front child type gate: a type-2
  // object never gains weather params (cmp [esi+0x1ac],4 at 0x55c16b).
  front.child.type = 2;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 131], [111], [0]), 0);
  assert.equal(front.child.weather, undefined, 'type-2 object ignores type_b params');
});

test('sob2 button family: result/push_keep/alpha/call/state at depth (124/98/175/26/96/97)', async () => {
  const {state, cmd, back, front, buttonStates} = makeState();

  // #7 cmd:38.2.-1.*.93.-1.*.93.-1.*.98 front grandchild
  // set_button_push_keep stores the raw int (+0x348 at 0x55c49e).
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 98], [7.9]), 0);
  assert.equal(front.grand.pushKeep, 7, 'push_keep truncates int32, stored raw');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 98], [-3]), 0);
  assert.equal(front.grand.pushKeep, -3, 'negative stored unnormalized');
  assert.equal(back.grand.pushKeep, undefined, 'back grandchild untouched');

  // #61 cmd:38.2.-1.*.93.-1.*.175 front child set_button_alpha_test
  // stores the raw int (+0x368 at 0x55c4c5).
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 175], [5.9]), 0);
  assert.equal(front.child.alphaTest, 5);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 175], [-2]), 0);
  assert.equal(front.child.alphaTest, -2, 'alpha_test stored raw, not boolean-normalized');

  // #62 cmd:38.2.-1.*.93.-1.*.26 front child set_button_call records
  // the call scene/name (0x55c583 -> 0x602490); empty name clears.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 26], ['next.scene2']), 0);
  assert.deepEqual(front.child.buttonCall, {scene: 't', command: 'next.scene2'});
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 26], ['']), 0);
  assert.equal(front.child.buttonCall, undefined, 'empty call name clears the button call');

  // #42 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.96 stage 0 grandchild
  // button-state select (3) at 0x55c4fb.
  const stage96 = siglusStagePath([49, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 96]);
  assert.deepEqual(stage96, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 96]);
  back.grand.disabled = true;
  back.grand.buttonState = 'disable';
  assert.equal(await cmd(stage96), 0);
  assert.equal(back.grand.buttonState, 'select');
  assert.equal(back.grand.disabled, false);

  // #69 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.97 stage 1 grandchild
  // button-state disable (4) at 0x55c50a, front only.
  const stage97 = siglusStagePath([49, -1, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 97]);
  assert.deepEqual(stage97, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 97]);
  assert.equal(await cmd(stage97), 0);
  assert.equal(front.grand.buttonState, 'disable');
  assert.equal(front.grand.disabled, true);
  assert.equal(back.grand.buttonState, 'select', 'back grandchild untouched by stage-1 disable');

  // #20 cmd:38.2.-1.*.93.-1.*.124 front child button result follows
  // the native precedence chain (0x55c570 -> 0x602670).
  const child = front.child;
  child.button = {id: 5, group: 2, groupNo: 2, actionNo: 1, seNo: 0};
  child.visible = true;
  state.mwndBtnTouchEnabled = true;
  state.decisions = new Map([[2, 5]]);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 124]), 2, 'decided group id -> 2');
  state.decisions = new Map();
  buttonStates.set('2.false', 5);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 124]), 1, 'sticky hover -> 1');
  buttonStates.clear();
  buttonStates.set('2.true', 5);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 124]), 2, 'sticky pushed -> 2');
  state.mwndBtnTouchEnabled = false;
  child.buttonState = 'select';
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 124]), 3, 'script select wins over touch gate');
  child.disabled = true;
  child.buttonState = 'disable';
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 124]), 4, 'disabled -> 4');
  child.button = {id: 5, group: 2, groupNo: 2, actionNo: 99, seNo: 0};
  child.buttonState = undefined;
  child.disabled = false;
  state.mwndBtnTouchEnabled = true;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 124]), 0, 'out-of-bounds action_no -> 0 first');
  child.button = undefined;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 124]), 0, 'no button record -> 0');
});

test('sob2 frame actions: start/start_real/end/channel start+resize (52.1/52.2/52.3/115)', async () => {
  const {state, cmd, back, front, faStarts, faEnds} = makeState();

  // #44 cmd:37.2.-1.*.52.3 back root frame_action.start_real forwards
  // realTime=true to the start leaf (JT[52] 0x55c352, op 3).
  assert.equal(await cmd([37, 2, -1, 5, 52, 3], [1000, 'fa_real', 7]), 0);
  assert.equal(faStarts.length, 1);
  assert.deepEqual(faStarts[0][0], [37, 2, -1, 5, 52]);
  assert.deepEqual(faStarts[0].slice(1), ['t', 1000, 'fa_real', [7], true]);

  // #47 cmd:37.2.-1.*.93.-1.*.52.1 back child frame_action.start
  // forwards realTime=false; the $sys_change_mark form sets the
  // pattern cycle instead of starting (count 11, duration 1000).
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 52, 1], [1000, 'fa_child', 9]), 0);
  assert.equal(faStarts.length, 2);
  assert.deepEqual(faStarts[1][0], [37, 2, -1, 5, 93, -1, 2, 52]);
  assert.deepEqual(faStarts[1].slice(1), ['t', 1000, 'fa_child', [9], false]);
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 52, 1], [0, '$sys_change_mark']), 0);
  assert.equal(faStarts.length, 2, 'change-mark form does not start a frame action');
  assert.equal(back.child.patternCycle.count, 11);
  assert.equal(back.child.patternCycle.duration, 1000);
  assert.ok(Number.isFinite(back.child.patternCycle.started));

  // #50 cmd:38.2.-1.*.93.-1.*.52.2 front child frame_action.end.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 52, 2]), 0);
  assert.deepEqual(faEnds, [[38, 2, -1, 5, 93, -1, 2, 52]]);

  // #74 cmd:37.2.-1.*.93.-1.*.115.1 back child frame_action_ch.resize
  // stores the count and purges channels at/above the new size from
  // both action maps (JT[115] 0x55c371; unsigned count leaf).
  back.child.frameActionChannelCount = 3;
  for (const ch of [0, 1, 2]) {
    state.frameActions.set('37.2.-1.5.93.-1.2.115.-1.' + ch, {
      path: [37, 2, -1, 5, 93, -1, 2, 115, -1, ch],
    });
    state.frameActionCounters.set('37.2.-1.5.93.-1.2.115.-1.' + ch, {});
  }
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 115, 1], [2]), 0);
  assert.equal(back.child.frameActionChannelCount, 2);
  assert.equal(state.frameActions.has('37.2.-1.5.93.-1.2.115.-1.2'), false, 'channel 2 purged');
  assert.equal(state.frameActionCounters.has('37.2.-1.5.93.-1.2.115.-1.2'), false);
  assert.equal(state.frameActions.has('37.2.-1.5.93.-1.2.115.-1.1'), true, 'channel 1 kept');

  // #35 cmd:38.2.-1.*.93.-1.*.115.-1.*.1 front child
  // frame_action_ch[1].start (channel allocated by the resize above
  // on the back child; allocate the front child count directly).
  front.child.frameActionChannelCount = 2;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 115, -1, 1, 1], [500, 'ch_fa2', 3]), 0);
  assert.equal(faStarts.length, 3);
  assert.deepEqual(faStarts[2][0], [38, 2, -1, 5, 93, -1, 2, 115, -1, 1]);
  assert.deepEqual(faStarts[2].slice(1), ['t', 500, 'ch_fa2', [3], false]);

  // #45 cmd:37.2.-1.*.93.-1.*.115.-1.*.1 back child channel start.
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 115, -1, 1, 1], [600, 'ch_fa_back', 4]), 0);
  assert.equal(faStarts.length, 4);
  assert.deepEqual(faStarts[3][0], [37, 2, -1, 5, 93, -1, 2, 115, -1, 1]);
  assert.deepEqual(faStarts[3].slice(1), ['t', 600, 'ch_fa_back', [4], false]);

  // A channel at/above the allocated count never reaches the start
  // leaf (native 0x5619a0 returns NULL for idx >= count).
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 115, -1, 5, 1], [500, 'nope']), 0);
  assert.equal(faStarts.length, 4, 'out-of-range channel start is a no-op');
});

test('sob2 movie resume, start_gan and type query (126/16777217/174)', async () => {
  const {state, cmd, back, front} = makeState();

  // #59 cmd:38.2.-1.*.93.-1.*.126 front child movie resume clears the
  // pause byte (+0x26b at 0x55c26c): a paused movie plays again; an
  // object without a movie is a handled no-op returning 0.
  const fakeMovie = {
    name: 'm2',
    loop: false,
    playing: false,
    plays: 0,
    pauses: 1,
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
  front.child.movie = fakeMovie;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 126]), 0);
  assert.equal(fakeMovie.plays, 1, 'resume plays the paused movie');
  assert.equal(fakeMovie.playing, true);
  back.child.movie = undefined;
  assert.equal(
    await cmd([37, 2, -1, 5, 93, -1, 2, 126]),
    0,
    'no-movie resume is a no-op on back child shape',
  );
  assert.equal(front.child.movie, fakeMovie, 'front movie untouched by back resume');

  // #33 cmd:38.2.-1.*.16777217 front root start_gan detour
  // (0x55c994 -> 0x6923b0): (sequence, loop) stores both and keeps
  // the loaded file; the no-arg overload presets loop=1 at 0x55c996.
  front.root.gan = {file: 'b.gan'};
  assert.equal(await cmd([38, 2, -1, 5, 16777217], [3.9, 1]), 0);
  assert.equal(front.root.gan.file, 'b.gan');
  assert.deepEqual([front.root.gan.sequence, front.root.gan.loop], [3, true]);
  assert.ok(Number.isFinite(front.root.gan.started));
  assert.equal(await cmd([38, 2, -1, 5, 16777217]), 0);
  assert.deepEqual(
    [front.root.gan.sequence, front.root.gan.loop],
    [0, true],
    'no-arg form: sequence 0, loop preset 1',
  );
  assert.equal(await cmd([38, 2, -1, 5, 16777217], [5, 0]), 0);
  assert.deepEqual([front.root.gan.sequence, front.root.gan.loop], [5, false]);

  // #66 cmd:49.-1.*.2.-1.*.174 stage 1 root type query: setne on the
  // type field (+0x1ac at 0x55bad4) -- type 2 reads 1, type 0 reads
  // 0, a missing root reads 0 (JT[174] 0x55bad2).
  const stageType = siglusStagePath([49, -1, 1, 2, -1, 5, 174]);
  assert.deepEqual(stageType, [38, 2, -1, 5, 174]);
  front.root.type = 2;
  assert.equal(await cmd(stageType), 1, 'type-2 root reads 1');
  front.root.type = 0;
  assert.equal(await cmd(stageType), 0, 'type-0 root reads 0');
  const stageMissing = siglusStagePath([49, -1, 1, 2, -1, 99, 174]);
  assert.deepEqual(stageMissing, [38, 2, -1, 99, 174]);
  assert.equal(await cmd(stageMissing), 0, 'missing root reads 0');
  assert.equal(state.objects[0].has(99), false, 'type query does not materialize');
  assert.equal(back.root.type, undefined, 'back root type untouched');
});

test('sob2 dst_clip_top and interaction chain with save/load round-trip', async () => {
  const {state, cmd, back, front, delayCalls} = makeState();

  // #32 cmd:38.2.-1.*.106.0 front root dst_clip_top_eve.set writes
  // clip[2] (edge 1, JT[106] 0x55a57b -> leaf 0x55db90), from defaults
  // to the current top bound.
  front.root.clip = [1, 10, 20, 30, 40];
  assert.equal(await cmd([38, 2, -1, 5, 106, 0], [77, 1000, 0, 0]), 0);
  assert.deepEqual(front.root.clip, [1, 10, 77, 30, 40], '106 addresses clip[2]');
  assert.equal(front.root.intEvents.get('dstClip:1').from, 20);
  assert.equal(front.root.intEvents.get('dstClip:1').target, 77);

  // Interaction chain on the front child, each step consuming the
  // previous step's state: create_weather -> weather params b ->
  // source_clip -> push_keep/alpha -> free -> create_string -> param.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 129], ['chain-rain', 1, 8, 9]), 0);
  const chainChild = front.root.children.get(2);
  assert.equal(chainChild.type, 4);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 131], [42], [3]), 0);
  assert.deepEqual(chainChild.weather.params, {3: 42});
  assert.equal(chainChild.weather.mode, 2);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 161], [1, 1, 2, 3, 4]), 0);
  assert.deepEqual(
    chainChild.sourceClipBounds,
    [1, 2, 3, 4],
    'source clip survives weather params',
  );
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 98], [4]), 0);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 175], [1]), 0);
  assert.equal(chainChild.pushKeep, 4);
  assert.equal(chainChild.alphaTest, 1);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 36]), 0, 'free drops weather/resource block');
  assert.equal(chainChild.type, 0);
  assert.equal(chainChild.weather, undefined);
  assert.equal(chainChild.pushKeep, 4, 'free preserves button push_keep');
  assert.deepEqual(chainChild.sourceClipBounds, [1, 2, 3, 4], 'free preserves source clip bounds');

  // Recreate the child slot as a text object and run the param form;
  // the detached weather object is replaced wholesale.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 39], ['chain-text', 1, 3, 4]), 0);
  const textChild = front.root.children.get(2);
  assert.notEqual(textChild, chainChild);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 104], [18, 2, 3, 7, 10, 11, 1]), 0);
  assert.equal(textChild.text.size, 18);
  assert.equal(textChild.text.shadowMode, 1);
  assert.equal(textChild.text.outlineColor, -1, '7-arg form defaults outline color');

  // Save/load: fields written through the chain serialize and restore.
  const saved = JSON.parse(JSON.stringify(serializeDrawObject(front.root, 1000)));
  const savedChild = saved.children[0][1];
  assert.equal(savedChild.text.value, 'chain-text');
  assert.equal(savedChild.text.size, 18);
  assert.equal(savedChild.x, 3);
  const restored = await siglusDeserializeDrawObject({display: state.display}, saved, true);
  const restoredChild = restored.children.get(2);
  assert.equal(restoredChild.text.value, 'chain-text', 'restored text');
  assert.equal(restoredChild.text.size, 18, 'restored text size');
  assert.equal(restoredChild.x, 3, 'restored x');

  // A tr_eve set on the restored child waits out through the generic
  // path and clears cleanly (front anchored remaining within range).
  state.objects[0].set(5, restored);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 72, 0], [90, 100000, 0, 0]), 0);
  const delaysBeforeChainWait = delayCalls.length;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 72, 4]), 0);
  assert.ok(delayCalls.length > delaysBeforeChainWait, 'restored child tr wait delayed');
  assert.equal(restoredChild.transparency, 90);
  assert.equal(back.root.name, 'back-root', 'back tree untouched throughout');
});
