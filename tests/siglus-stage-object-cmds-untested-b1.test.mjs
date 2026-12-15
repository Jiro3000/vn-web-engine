import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {emptyDrawObject, serializeDrawObject} from '../dist/engines/siglus/object-events.js';
import {siglusObjectCommand} from '../dist/engines/siglus/object-commands.js';
import {siglusStagePath} from '../dist/engines/siglus/object-properties.js';
import {siglusDeserializeDrawObject} from '../dist/engines/siglus/save-slots.js';

// Phase 7 Option B slice "07-stage-object-cmds-batch1-top75".
//
// Closes the top 75 highest-call untested `command` entries on surface
// `stage.object` (sorted by corpusUsage.totalCalls desc, id asc tie-break;
// boundary falls inside the 9-call group). Every ledger path below is
// exercised through a literal siglusObjectCommand call site (stage-list 49
// paths are resolved through siglusStagePath first, mirroring the command
// router, with the raw 49 literal asserted alongside).
//
// Native 1.1.141.3 (SiglusEngine.exe, objdump -d --x86-asm-syntax=intel,
// dispatcher 0x5593a0, `cmp [ecx],0xc1` at 0x559468, `ja` 0x55946e,
// `jmp [4*edx+0x55ca08]` at 0x559476; GAN detour `cmp 0x1000000` at
// 0x559456..0x559462). Jump-table handlers pinned in the PE test below:
// 24 size_x 0x55a987 (edi overloads: 0->pattern0, 1->arg0, >=2->push 0 at
// 0x55a997), 25 size_y 0x55a9d3, 26 set_button_call 0x55c583, 35 init
// 0x55abc3, 38 create 0x55abed, 40 create_rect 0x55acd6, 41 copy 0x55ba3b,
// 42 set_button 0x55c39c, 48 set_pos 0x55972b, 49 set_scale 0x559a25,
// 51 x_eve 0x55a2bc, 52 frame_action 0x55c352, 53 change_file 0x55baa5,
// 63 y_rep 0x5596ed (->0x55d9f0), 64 y_eve 0x55a2e1, 67 scale_x_eve
// 0x55a478, 68 scale_y_eve 0x55a49d, 72 tr_eve 0x55a67e, 76 dark_eve
// 0x55a737, 91 all_eve 0x55a85f, 95/96/97 button state 0x55c4ec/
// 0x55c4fb/0x55c50a, 99 set_string 0x55bae7, 104 set_string_param
// 0x55bbad, 107 dst_clip_eve 0x55a5a0, 112 x_rep_eve 0x55a32b and
// 113 y_rep_eve 0x55a350 (both ->0x55dea0), 115 frame_action_ch
// 0x55c371, 120/121 movie create 0x55b3ec (loop sete cmp 0x79 at
// 0x55b41e), 124 button result 0x55c570, 129 create_weather 0x55b03c,
// 130 weather params 0x55bdc8, 132 create_number 0x55af3e, 133 set_number
// 0x55bd36, 134 set_number_param 0x55bd5d, 140 tr_rep_eve 0x55a6a3,
// 158 set_center 0x559829, 159 set_center_rep 0x559927, load_gan detour
// 0x55c914 / start_gan 0x55c994. Event leaf 0x55db90 stores args unclamped
// (0x55dc06..0x55dc48), so event targets above 255 stay raw.
//
// Native discrepancies found and fixed in this slice:
// - Commands 24/25 with >= 2 supplied args returned the arg0 cel size in
//   JS; native overload >= 2 pushes int 0 (0x55a997/0x55a9e3).
// - create_rect tail x/y stored untruncated doubles; native stores the
//   int32 arg dwords like the rect coordinates.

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
  'PE: object dispatcher bound/table, JT slots for the batch-1 commands, change_file and start_gan detour',
  {skip: optional},
  () => {
    const {operand, u32, callTarget, relTarget, byte} = openAnemoi();
    assert.equal(u32(0x55946a), 0xc1, 'object bound imm at 0x559468');
    const table = operand(0x559479, 0x55ca08);
    const slots = new Map([
      [24, 0x55a987],
      [25, 0x55a9d3],
      [26, 0x55c583],
      [35, 0x55abc3],
      [38, 0x55abed],
      [40, 0x55acd6],
      [41, 0x55ba3b],
      [42, 0x55c39c],
      [48, 0x55972b],
      [49, 0x559a25],
      [51, 0x55a2bc],
      [52, 0x55c352],
      [53, 0x55baa5],
      [63, 0x5596ed],
      [64, 0x55a2e1],
      [67, 0x55a478],
      [68, 0x55a49d],
      [72, 0x55a67e],
      [76, 0x55a737],
      [91, 0x55a85f],
      [95, 0x55c4ec],
      [96, 0x55c4fb],
      [97, 0x55c50a],
      [99, 0x55bae7],
      [104, 0x55bbad],
      [107, 0x55a5a0],
      [112, 0x55a32b],
      [113, 0x55a350],
      [115, 0x55c371],
      [120, 0x55b3ec],
      [121, 0x55b3ec],
      [124, 0x55c570],
      [129, 0x55b03c],
      [130, 0x55bdc8],
      [132, 0x55af3e],
      [133, 0x55bd36],
      [134, 0x55bd5d],
      [140, 0x55a6a3],
      [158, 0x559829],
      [159, 0x559927],
    ]);
    for (const [index, target] of slots) {
      assert.equal(u32(table + index * 4), target, 'object JT[' + index + ']');
    }
    // change_file 0x55baa5: frame clear 0x5f5460 at 0x55bab5, reload
    // leaf 0x5fa3e0 at 0x55bac8.
    assert.equal(callTarget(0x55bab5), 0x5f5460, '53 frame-clear call');
    assert.equal(callTarget(0x55bac8), 0x5fa3e0, '53 reload call');
    // 120/121 share handler 0x55b3ec; the loop byte is `sete` from
    // `cmp eax,0x79` (121) at 0x55b41e/0x55b428.
    assert.equal(byte(0x55b420), 0x79, 'create-movie loop cmp imm8 (83 f8 79)');
    // start_gan detour: `cmp dword [ebp-0x274],0x1000001` at 0x55c934,
    // short `je 0x55c994` (74 54) at 0x55c93e; no-arg overload presets loop
    // byte 1 at 0x55c996.
    assert.equal(u32(0x55c93a), 0x1000001, 'start_gan cmp imm at 0x55c934');
    assert.equal(0x55c93e + 2 + byte(0x55c93f), 0x55c994, 'start_gan je rel8 target');
    void relTarget;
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
      saveKey: 'sob1',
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

test('sob1 intEvent.set family: y/x/scale/tr/dark/dst_clip store raw targets with DOM mirrors (64/51/67/68/72/76/107)', async () => {
  const {cmd, back, front} = makeState();

  // #1 cmd:38.2.-1.*.64.0 front root y_eve.set: target stored, mirror event
  // captures the previous y as `from`, front events are anchored.
  front.root.y = 40;
  assert.equal(await cmd([38, 2, -1, 5, 64, 0], [90, 1000, 10, 2]), 0);
  assert.equal(front.root.y, 90);
  assert.equal(front.root.positionEvents.y.from, 40);
  assert.equal(front.root.positionEvents.y.time.duration, 1000);
  assert.equal(front.root.positionEvents.y.time.delay, 10);
  assert.equal(front.root.positionEvents.y.time.fill, 'backwards');
  assert.equal(
    front.root.positionEvents.y.anchored,
    true,
    'front events anchor to the stage clock',
  );
  const yEv = front.root.intEvents.get('ch:64');
  assert.deepEqual(
    [yEv.mode, yEv.from, yEv.target, yEv.duration, yEv.delay, yEv.easing],
    [0, 40, 90, 1000, 10, 2],
  );
  assert.ok(Number.isFinite(yEv.started) && Number.isFinite(yEv.endAt));

  // #7 cmd:38.2.-1.*.93.-1.*.64.0 front child y_eve.set with explicit from (5th arg).
  front.child.y = 41;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 64, 0], [91, 500, 0, 0, 7]), 0);
  assert.equal(front.child.y, 91);
  assert.equal(front.child.intEvents.get('ch:64').from, 7, '5-arg form reads the start value');
  assert.equal(front.child.positionEvents.y.from, 7);

  // #59 cmd:37.2.-1.*.93.-1.*.64.0 back child y_eve.set: unanchored, and the
  // back root is not touched.
  back.child.y = 42;
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 64, 0], [92, 500, 0, 0]), 0);
  assert.equal(back.child.y, 92);
  assert.equal(
    back.child.intEvents.get('ch:64').anchored,
    undefined,
    'back events stay unanchored',
  );
  assert.equal(back.root.y, 0, 'back root y untouched by child write');

  // #36 cmd:38.2.-1.*.93.-1.*.51.0 front child x_eve.set mirrors positionEvents.x.
  front.child.x = 15;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 51, 0], [120, 800, 5, 1]), 0);
  assert.equal(front.child.x, 120);
  assert.equal(front.child.positionEvents.x.from, 15);
  assert.equal(front.child.intEvents.get('ch:51').target, 120);

  // #15/#21 scale_x_eve.set (67.0) back/front child: scale default 1000 preserved on y.
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 67, 0], [2000, 1000, 0, 0]), 0);
  assert.deepEqual(back.child.scale, [2000, 1000], 'back child scale_x set keeps scale_y default');
  assert.equal(back.child.scaleEvents.x.from, 1000);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 67, 0], [1500, 1000, 0, 0]), 0);
  assert.deepEqual(front.child.scale, [1500, 1000]);

  // cmd:49.-1.*.2.-1.*.93.-1.*.67.0 stage 1 child scale_x_eve.set -> front child.
  const stageScaleX = siglusStagePath([49, -1, 1, 2, -1, 5, 93, -1, 2, 67, 0]);
  assert.deepEqual(stageScaleX, [38, 2, -1, 5, 93, -1, 2, 67, 0]);
  assert.equal(await cmd(stageScaleX, [1750, 1000, 0, 0]), 0);
  assert.deepEqual(front.child.scale, [1750, 1000], 'stage-1 write lands on the front child');
  assert.deepEqual(back.child.scale, [2000, 1000], 'back child untouched by stage-1 write');

  // #20/#24/#27 scale_y_eve.set (68.0): preserves scale_x, both pages.
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 68, 0], [250, 1000, 0, 0]), 0);
  assert.deepEqual(back.child.scale, [2000, 250], 'scale_y set preserves the scale_x just set');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 68, 0], [500, 1000, 0, 0]), 0);
  assert.deepEqual(front.child.scale, [1750, 500], 'scale_y preserves the stage-1 scale_x');
  assert.equal(await cmd([38, 2, -1, 5, 68, 0], [750, 1000, 0, 0]), 0);
  assert.deepEqual(front.root.scale, [1000, 750], 'front root scale_y set');

  // #47 cmd:38.2.-1.*.72.7 front root tr_eve.set_real: leaf 0x55db90 stores
  // the target raw (300, no [0,255] clamp) into transparency + opacity tuple.
  front.root.transparency = 200;
  assert.equal(await cmd([38, 2, -1, 5, 72, 7], [300, 1000, 0, 2]), 0);
  assert.equal(front.root.transparency, 300, 'event target is stored unclamped');
  assert.deepEqual(front.root.opacity.slice(0, 4), [300, 1000, 0, 2]);
  assert.equal(front.root.opacity[4], 200, 'opacity tuple from defaults to current transparency');
  assert.equal(front.root.intEvents.get('ch:72').from, 200);

  // #44 cmd:38.2.-1.*.76.0 front root dark_eve.set -> colorProps.dark raw.
  assert.equal(await cmd([38, 2, -1, 5, 76, 0], [300, 1000, 0, 0]), 0);
  assert.equal(front.root.colorProps.dark, 300, 'dark_eve target raw (0x55a737 -> 0x55db90)');
  assert.equal(front.root.colorProps.bright, undefined);
  assert.equal(front.root.intEvents.get('ch:76').target, 300);

  // #74 cmd:38.2.-1.*.107.0 front root dst_clip_eve.set: channel writes clip[3].
  front.root.clip = [1, 10, 20, 30, 40];
  assert.equal(await cmd([38, 2, -1, 5, 107, 0], [77, 1000, 0, 0]), 0);
  assert.deepEqual(front.root.clip, [1, 10, 20, 77, 40], '107 addresses clip[3] (+0x69c)');
  assert.equal(front.root.intEvents.get('dstClip:2').from, 30);
});

test('sob1 intEvent turn/wait/wait_key/check on y_eve (64.2/64.4/64.10)', async () => {
  const {state, cmd, front, delayCalls} = makeState();

  // #55 cmd:37.2.-1.*.64.2 back root y_eve.turn: mode 2 preserves base y.
  front.root.y = 55;
  assert.equal(await cmd([38, 2, -1, 5, 64, 0], [99, 1000, 0, 0]), 0);
  assert.equal(front.root.y, 99);
  assert.equal(await cmd([37, 2, -1, 5, 64, 2], [10, 80, 1000, 0, 0]), 0);
  assert.equal(front.root.y, 99, 'back turn does not touch the front root base');
  const back = state.objects[1].get(5);
  assert.equal(back.y, 0, 'turn preserves the base value instead of storing the target');
  const turnEv = back.intEvents.get('ch:64');
  assert.deepEqual([turnEv.mode, turnEv.from, turnEv.target], [2, 10, 80]);

  // #46 cmd:38.2.-1.*.64.4 front root y_eve.wait: waits out the one-shot and
  // clears the DOM mirror; recorded delay is a range, never exact ms.
  assert.equal(await cmd([38, 2, -1, 5, 64, 4]), 0);
  assert.equal(delayCalls.length, 1);
  assert.ok(delayCalls[0][0] > 0 && delayCalls[0][0] <= 1000, 'wait delay within duration');
  assert.equal(delayCalls[0][1], false, 'op4 wait is not skippable');
  assert.equal(front.root.intEvents.has('ch:64'), false, 'wait clears the one-shot event');
  assert.equal(front.root.positionEvents.y, undefined, 'wait clears the DOM mirror');
  assert.equal(front.root.y, 99, 'wait preserves the settled target');

  // Waiting again with nothing running resolves 0 without delaying.
  assert.equal(await cmd([38, 2, -1, 5, 64, 4]), 0);
  assert.equal(delayCalls.length, 1);

  // #68 cmd:38.2.-1.*.64.10 front root y_eve.wait_key: a skipped wait
  // (delay reports 1) returns 1, an unskipped wait returns 0.
  assert.equal(await cmd([38, 2, -1, 5, 64, 0], [70, 60000, 0, 0]), 0);
  state.delayResult = 1;
  assert.equal(await cmd([38, 2, -1, 5, 64, 10]), 1, 'wait_key reports the skip');
  assert.equal(delayCalls.at(-1)[1], true, 'op10 wait is skippable');
  assert.equal(await cmd([38, 2, -1, 5, 64, 0], [71, 60000, 0, 0]), 0);
  state.delayResult = 0;
  assert.equal(await cmd([38, 2, -1, 5, 64, 10]), 0, 'unskipped wait_key returns 0');
  assert.equal(front.root.y, 71);
});

test('sob1 y_rep resize and rep-eve slots (63.2/112/113/140)', async () => {
  const {cmd, front, back, delayCalls} = makeState();

  // #6 cmd:38.2.-1.*.93.-1.*.63.2 front child y_rep.resize: growing extends
  // the list (new slots read back as the 0 default through the bound rep
  // leaf, the established sparse-vector model), shrinking drops slot events.
  front.child.positionOffsets = {y: [20, 21]};
  front.child.offsetEvents = {
    y: new Map([
      [0, {from: 0, started: 0, time: {duration: 10}}],
      [1, {from: 0, started: 0, time: {duration: 10}}],
    ]),
  };
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 63, 2], [4]), 0);
  assert.equal(front.child.positionOffsets.y.length, 4, 'grow extends the list');
  assert.deepEqual(
    [front.child.positionOffsets.y[0], front.child.positionOffsets.y[1]],
    [20, 21],
    'existing slots preserved',
  );
  assert.equal(front.child.positionOffsets.y[2] ?? 0, 0, 'grown slot reads the 0 default');
  assert.equal(front.child.positionOffsets.y[3] ?? 0, 0);
  assert.equal(front.child.offsetEvents.y.has(1), true, 'in-range slot events survive grow');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 63, 2], [1]), 0);
  assert.deepEqual(front.child.positionOffsets.y, [20], 'shrink truncates the list');
  assert.equal(front.child.offsetEvents.y.has(1), false, 'shrink destroys truncated slot events');

  // #34 cmd:37.2.-1.*.63.2 back root y_rep.resize truncates the count (3.7 -> 3).
  back.root.positionOffsets = {y: [1]};
  assert.equal(await cmd([37, 2, -1, 5, 63, 2], [3.7]), 0);
  assert.equal(back.root.positionOffsets.y.length, 3);
  assert.equal(back.root.positionOffsets.y[0], 1);
  assert.equal(back.root.positionOffsets.y[1] ?? 0, 0);
  assert.equal(back.root.positionOffsets.y[2] ?? 0, 0);

  // #10 cmd:38.2.-1.*.113.-1.*.0 front root y_rep_eve[0].set.
  front.root.positionOffsets = {y: [30, 31]};
  assert.equal(await cmd([38, 2, -1, 5, 113, -1, 0, 0], [88, 100000, 0, 0]), 0);
  assert.equal(front.root.positionOffsets.y[0], 88);
  assert.equal(front.root.offsetEvents.y.get(0).from, 30, 'from defaults to the current offset');
  assert.equal(front.root.offsetEvents.y.get(0).time.duration, 100000);

  // #8 cmd:38.2.-1.*.93.-1.*.113.-1.*.0 front child y_rep_eve slot set.
  front.child.positionOffsets = {y: [40]};
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 113, -1, 0, 0], [44, 100000, 0, 0]), 0);
  assert.equal(front.child.positionOffsets.y[0], 44);

  // #33 cmd:37.2.-1.*.113.-1.*.0 back root y_rep_eve slot set (31 stays).
  back.root.positionOffsets = {y: [33]};
  assert.equal(await cmd([37, 2, -1, 5, 113, -1, 0, 0], [55, 100000, 0, 0]), 0);
  assert.equal(back.root.positionOffsets.y[0], 55);

  // #23 cmd:38.2.-1.*.93.-1.*.113.1 front child y_rep_eve.resize(1) shrinks
  // the event count and destroys slot events beyond it.
  front.child.offsetEvents.y.set(1, {from: 0, started: 0, time: {duration: 10}});
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 113, 1], [1]), 0);
  assert.equal(front.child.offsetEventCounts.y, 1);
  assert.equal(front.child.offsetEvents.y.has(0), true);
  assert.equal(front.child.offsetEvents.y.has(1), false, 'slot 1 event destroyed by resize');
  assert.equal(
    await cmd([38, 2, -1, 5, 93, -1, 2, 113, -1, 1, 0], [99, 1000, 0, 0]),
    0,
    'slot beyond the resized count no-ops',
  );
  assert.equal(front.child.offsetEvents.y.has(1), false);

  // #42 cmd:37.2.-1.*.112.-1.*.0 back root x_rep_eve[0].set.
  back.root.positionOffsets = {x: [10, 11]};
  assert.equal(await cmd([37, 2, -1, 5, 112, -1, 0, 0], [66, 100000, 0, 0]), 0);
  assert.equal(back.root.positionOffsets.x[0], 66);
  assert.equal(back.root.offsetEvents.x.get(0).from, 10);

  // #61 cmd:38.2.-1.*.93.-1.*.112.-1.*.0 front child x_rep_eve slot set.
  front.child.positionOffsets = {x: [12]};
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 112, -1, 0, 0], [77, 100000, 0, 0]), 0);
  assert.equal(front.child.positionOffsets.x[0], 77);

  // #50 cmd:38.2.-1.*.112.-1.*.4 front root x_rep_eve[0].wait clears the slot
  // (seeded through the slot set just above on the front root).
  front.root.positionOffsets = {...front.root.positionOffsets, x: [15]};
  assert.equal(await cmd([38, 2, -1, 5, 112, -1, 0, 0], [66, 100000, 0, 0]), 0);
  const delaysBeforeSlotWait = delayCalls.length;
  assert.equal(await cmd([38, 2, -1, 5, 112, -1, 0, 4]), 0);
  assert.ok(delayCalls.length > delaysBeforeSlotWait, 'slot wait delayed');
  const slotDelay = delayCalls.at(-1)[0];
  assert.ok(slotDelay > 0 && slotDelay <= 100000, 'slot wait delay within its duration');
  assert.equal(front.root.offsetEvents.x.has(0), false, 'wait clears the slot event');

  // #60 cmd:38.2.-1.*.113.-1.*.4 front root y_rep_eve[0].wait clears the slot.
  assert.equal(await cmd([38, 2, -1, 5, 113, -1, 0, 4]), 0);
  assert.equal(front.root.offsetEvents.y.has(0), false);
  assert.equal(front.root.positionOffsets.y[0], 88, 'wait preserves the settled offset');

  // #62 cmd:38.2.-1.*.93.-1.*.140.-1.*.0 front child tr_rep_eve[1].set.
  front.child.trOffsets = [200, 201];
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 140, -1, 1, 0], [88, 100000, 0, 0]), 0);
  assert.equal(front.child.trOffsets[1], 88);
  assert.equal(front.child.intEvents.get('tr_rep:1').from, 201);
  assert.equal(front.child.intEvents.get('tr_rep:1').target, 88);
});

test('sob1 all_eve end/wait (91.0/91.1) and stage-49 tr_eve.set (72.0)', async () => {
  const {state, cmd, front, back, delayCalls} = makeState();

  // #66 cmd:49.-1.*.2.-1.*.93.-1.*.72.0 stage 1 child tr_eve.set -> front child.
  const stageChild = siglusStagePath([49, -1, 1, 2, -1, 5, 93, -1, 2, 72, 0]);
  assert.deepEqual(stageChild, [38, 2, -1, 5, 93, -1, 2, 72, 0]);
  front.child.transparency = 210;
  assert.equal(await cmd(stageChild, [120, 1000, 0, 0]), 0);
  assert.equal(front.child.transparency, 120);
  assert.deepEqual(front.child.opacity.slice(0, 4), [120, 1000, 0, 0]);
  assert.equal(back.child.opacity, undefined, 'stage-1 write spares the back child');

  // #25 cmd:38.2.-1.*.93.-1.*.91.0 front child all_eve.end clears every
  // channel but preserves base values (0x5fff20 loop_type -1).
  front.child.positionEvents = {x: {from: 0, started: 0, time: {duration: 10}}};
  front.child.scaleEvents = {y: {from: 0, started: 0, time: {duration: 10}}};
  front.child.intEvents = new Map([
    [
      'ch:51',
      {mode: 1, from: 0, target: 1, duration: 10, delay: 0, easing: 0, started: 0, endAt: Infinity},
    ],
  ]);
  front.child.x = 42;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 91, 0]), 0);
  assert.equal(front.child.positionEvents, undefined);
  assert.equal(front.child.scaleEvents, undefined);
  assert.equal(front.child.opacity, undefined);
  assert.equal(front.child.intEvents.size, 0, 'all_eve.end clears intEvents too');
  assert.equal(front.child.x, 42, 'base values preserved');

  // #49 cmd:38.2.-1.*.93.-1.*.91.1 front child all_eve.wait: waits out the
  // one-shot channels, clears them, and keeps loop events running.
  const now = performance.now();
  front.child.opacity = [10, 5000, 0, 0, 200];
  front.child.opacityStarted = now;
  front.child.intEvents = new Map([
    [
      'ch:72',
      {
        mode: 0,
        from: 200,
        target: 10,
        duration: 5000,
        delay: 0,
        easing: 0,
        started: now,
        endAt: now + 5000,
        anchored: true,
      },
    ],
    [
      'ch:51',
      {
        mode: 1,
        from: 0,
        target: 1,
        duration: 5000,
        delay: 0,
        easing: 0,
        started: now,
        endAt: Infinity,
      },
    ],
  ]);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 91, 1]), 0);
  assert.ok(delayCalls.length >= 1, 'all_eve.wait delayed for the running one-shot');
  const waited = delayCalls.at(-1)[0];
  assert.ok(waited > 0 && waited <= 5000, 'waited no longer than the longest channel');
  assert.equal(front.child.opacity, undefined);
  assert.equal(front.child.intEvents.has('ch:72'), false, 'one-shot event cleared by wait');
  assert.equal(front.child.intEvents.has('ch:51'), true, 'loop event survives wait');
  assert.equal(state.renderCount >= 1, true, 'all_eve.wait renders first (0x67de60)');
});

test('sob1 frame_action and frame_action_ch (52.1/52.2/115.1/115.-1.*.1)', async () => {
  const {state, cmd, faStarts, faEnds} = makeState();

  // #17 cmd:37.2.-1.*.52.1 back root frame_action.start forwards
  // (endTime, scene-name, extra args, realTime=false) to leaf 0x560590.
  assert.equal(await cmd([37, 2, -1, 5, 52, 1], [1000, 'fa_scene', 7, 8]), 0);
  assert.equal(faStarts.length, 1);
  const [faPath, faScene, faEnd, faName, faExtra, faReal] = faStarts[0];
  assert.deepEqual(faPath, [37, 2, -1, 5, 52]);
  assert.deepEqual(
    [faScene, faEnd, faName, faExtra, faReal],
    ['t', 1000, 'fa_scene', [7, 8], false],
  );

  // The $sys_change_mark special form sets patternCycle instead of starting.
  assert.equal(await cmd([37, 2, -1, 5, 52, 1], [0, '$sys_change_mark']), 0);
  assert.equal(faStarts.length, 1, 'change-mark form does not start a frame action');
  const cycle = state.objects[1].get(5).patternCycle;
  assert.equal(cycle.count, 11);
  assert.equal(cycle.duration, 1000);
  assert.ok(Number.isFinite(cycle.started));

  // #51 cmd:38.2.-1.*.52.2 front root frame_action.end.
  assert.equal(await cmd([38, 2, -1, 5, 52, 2]), 0);
  assert.deepEqual(faEnds, [[38, 2, -1, 5, 52]]);

  // #43 cmd:38.2.-1.*.115.1 frame_action_ch.resize(2): count stored, channel
  // actions at/above the new size are purged from both maps.
  state.objects[0].get(5).frameActionChannelCount = 3;
  for (const ch of [0, 1, 2]) {
    state.frameActions.set('38.2.-1.5.115.-1.' + ch, {path: [38, 2, -1, 5, 115, -1, ch]});
    state.frameActionCounters.set('38.2.-1.5.115.-1.' + ch, {});
  }
  assert.equal(await cmd([38, 2, -1, 5, 115, 1], [2]), 0);
  assert.equal(state.objects[0].get(5).frameActionChannelCount, 2);
  assert.equal(state.frameActions.has('38.2.-1.5.115.-1.2'), false, 'channel 2 purged');
  assert.equal(state.frameActionCounters.has('38.2.-1.5.115.-1.0'), true, 'channel 0 kept');

  // #39 cmd:38.2.-1.*.115.-1.*.1 front root frame_action_ch[1].start.
  assert.equal(await cmd([38, 2, -1, 5, 115, -1, 1, 1], [500, 'ch_fa', 3]), 0);
  assert.equal(faStarts.length, 2);
  assert.deepEqual(faStarts[1][0], [38, 2, -1, 5, 115, -1, 1]);
  assert.deepEqual(faStarts[1].slice(2), [500, 'ch_fa', [3], false]);

  // A channel at/above the allocated count never reaches the start leaf
  // (native 0x5619a0 NULL, Pillar2 #436).
  assert.equal(await cmd([38, 2, -1, 5, 115, -1, 5, 1], [500, 'nope']), 0);
  assert.equal(faStarts.length, 2, 'out-of-range channel start is a no-op');
});

test('sob1 transforms and creates: set_scale/set_pos/set_center(_rep)/create/copy (49/48/158/159/38/41)', async () => {
  const {state, cmd, back, front, displayCalls} = makeState();

  // #3 cmd:37.2.-1.*.93.-1.*.49 back child set_scale truncates int32 (0x559a25).
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 49], [1500.9, 250.2, 700]), 0);
  assert.deepEqual(back.child.scale, [1500, 250]);
  assert.equal(back.child.scaleZ, 700);

  // #13 cmd:38.2.-1.*.93.-1.*.49 front child 2-arg set_scale preserves scaleZ.
  front.child.scaleZ = 321;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 49], [1250, 250]), 0);
  assert.deepEqual(front.child.scale, [1250, 250]);
  assert.equal(front.child.scaleZ, 321, '2-arg form leaves z untouched');

  // #64 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.48 stage 0 great-grandchild
  // set_pos: truncates, stores z, and spares the front page.
  const deepPos = siglusStagePath([49, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 48]);
  assert.deepEqual(deepPos, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 48]);
  assert.equal(await cmd(deepPos, [11.9, 22.9, 33.9]), 0);
  assert.deepEqual([back.great.x, back.great.y, back.great.z], [11, 22, 33]);
  assert.deepEqual(
    [front.great.x, front.great.y],
    [0, 0],
    'front great untouched by stage-0 write',
  );
  assert.equal(await cmd(deepPos, [11, 22]), 0);
  assert.equal(back.great.z, 33, '2-arg set_pos preserves z');

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.48 front great-grandchild set_pos
  // addressed directly on the front page (depth 3, JT[48] 0x55972b).
  assert.equal(
    await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 48], [44.9, 55.9, 66.9]),
    0,
  );
  assert.deepEqual([front.great.x, front.great.y, front.great.z], [44, 55, 66]);
  assert.deepEqual([back.great.x, back.great.y], [11, 22], 'back great untouched');

  // #19 cmd:37.2.-1.*.93.-1.*.158 back child set_center 2-arg/3-arg forms.
  back.child.centerZ = 77;
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 158], [512, 300]), 0);
  assert.deepEqual(back.child.center, [512, 300]);
  assert.equal(back.child.centerZ, 77);
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 158], [1, 2, 3]), 0);
  assert.equal(back.child.centerZ, 3);

  // #41/#52 set_center_rep (159) on back/front children.
  back.child.centerRepZ = 88;
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 159], [30, -10]), 0);
  assert.deepEqual(back.child.centerRep, [30, -10]);
  assert.equal(back.child.centerRepZ, 88);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 159], [40, -20, 9]), 0);
  assert.deepEqual(front.child.centerRep, [40, -20]);
  assert.equal(front.child.centerRepZ, 9);

  // #14 cmd:49.-1.*.2.-1.*.38 stage 0 root create -> back root only, pattern
  // frame loaded, frame actions for the object cleared (init(1) at 0x55abed).
  state.frameActions.set('37.2.-1.5.52', {path: [37, 2, -1, 5, 52]});
  const stageCreate = siglusStagePath([49, -1, 0, 2, -1, 5, 38]);
  assert.deepEqual(stageCreate, [37, 2, -1, 5, 38]);
  assert.equal(await cmd(stageCreate, ['bg', 1, 10, 20, 2]), 0);
  const created = state.objects[1].get(5);
  assert.equal(created.type, 2);
  assert.equal(created.name, 'bg');
  assert.equal(created.frames[2].width, 102, 'pattern 2 frame loaded');
  assert.deepEqual([created.x, created.y, created.visible], [10, 20, true]);
  assert.equal(state.frameActions.has('37.2.-1.5.52'), false);
  assert.equal(state.objects[0].get(5).name, 'front-root', 'front root untouched');

  // #16 cmd:49.-1.*.2.-1.*.93.-1.*.38 stage 1 child create -> front child.
  const stageChildCreate = siglusStagePath([49, -1, 1, 2, -1, 5, 93, -1, 2, 38]);
  assert.deepEqual(stageChildCreate, [38, 2, -1, 5, 93, -1, 2, 38]);
  assert.equal(await cmd(stageChildCreate, ['kid', 0, 3, 4]), 0);
  const createdChild = front.root.children.get(2);
  assert.equal(createdChild.name, 'kid');
  assert.equal(createdChild.type, 2);
  assert.equal(createdChild.visible, false);
  assert.deepEqual(displayCalls.at(-1), ['objectGraphic', 'kid', 0]);

  // #69 cmd:37.2.-1.*.93.-1.*.41 back child copy from the front page id 7:
  // deep copy, source edits afterwards do not leak. (The stage-0 create
  // above replaced the back root, so seed its child slot first.)
  const newBackRoot = state.objects[1].get(5);
  newBackRoot.children = new Map([[2, makeObject('back-child2')]]);
  const source = makeObject('src-copy', {x: 66, scale: [111, 222]});
  state.objects[0].set(7, source);
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 41], [[38, 2, -1, 7]]), 0);
  const copied = newBackRoot.children.get(2);
  assert.notEqual(copied, source);
  assert.equal(copied.name, 'src-copy');
  assert.deepEqual(copied.scale, [111, 222]);
  source.x = 999;
  assert.equal(copied.x, 66, 'copy is independent of the source');

  // cmd:38.2.-1.*.93.-1.*.41 front child copy from the back page id 9.
  const frontSource = makeObject('front-copy-src', {y: 88});
  state.objects[1].set(9, frontSource);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 41], [[37, 2, -1, 9]]), 0);
  const frontCopied = front.root.children.get(2);
  assert.notEqual(frontCopied, frontSource);
  assert.equal(frontCopied.name, 'front-copy-src');
  assert.equal(frontCopied.y, 88);

  // Unresolvable copy source clears the target slot (0x55ba62).
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 41], [42]), 0);
  assert.equal(newBackRoot.children.has(2), false);
});

test('sob1 create_rect/change_file/init across depths (40/53/35)', async () => {
  const {state, cmd, back, front, displayCalls} = makeState();

  // #5 cmd:38.2.-1.*.93.-1.*.40 front child create_rect: byte-wrapped colors
  // (0x55ace8..), negative extent clamps to 0, tail x/y truncate to int32.
  assert.equal(
    await cmd([38, 2, -1, 5, 93, -1, 2, 40], [10.9, 20, 5, 80, 256, -1, 300, 511, 1, 30.9, 40.9]),
    0,
  );
  const rectObj = front.root.children.get(2);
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
  assert.deepEqual([rectObj.x, rectObj.y], [30, 40], 'tail x/y truncate like the rect coords');

  // #22 cmd:37.2.-1.*.93.-1.*.40 back child 8-arg create_rect: disp/x/y defaults.
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 40], [0, 0, 10, 10, 1, 2, 3, 4]), 0);
  const backRect = back.root.children.get(2);
  assert.equal(backRect.visible, false, '8-arg form leaves disp at the init default');
  assert.deepEqual([backRect.x, backRect.y], [0, 0]);

  // #53 cmd:38.2.-1.*.53 front root change_file: reloads the current pattern
  // frame under the new name, preserves transform (0x55baa5 -> 0x5fa3e0).
  const root = front.root;
  root.type = 2;
  root.pattern = 1;
  root.x = 12;
  root.frames = [
    {width: 1, height: 1, x: 0, y: 0, centerX: 0, centerY: 0},
    {width: 2, height: 2, x: 0, y: 0, centerX: 0, centerY: 0},
  ];
  assert.equal(await cmd([38, 2, -1, 5, 53], ['newbg']), 0);
  assert.equal(root.name, 'newbg');
  assert.equal(root.frames[1].width, 101, 'current pattern reloaded');
  assert.equal(root.x, 12, 'transform preserved');
  assert.deepEqual(displayCalls.at(-1), ['objectGraphic', 'newbg', 1]);

  // #58 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.53 stage 0 depth-3 change_file.
  // (The back-child create_rect above replaced that subtree root, so
  // re-attach the original grandchild chain under it first.)
  backRect.children = new Map([[3, back.child.children.get(3)]]);
  const deepChange = siglusStagePath([49, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 53]);
  assert.deepEqual(deepChange, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 53]);
  back.great.type = 2;
  assert.equal(await cmd(deepChange, ['deep-bg']), 0);
  assert.equal(back.great.name, 'deep-bg');
  assert.equal(front.great.name, 'front-great', 'front great untouched');

  // #29 cmd:38.2.-1.*.93.-1.*.93.-1.*.35 front grandchild init (before the
  // child init below detaches the subtree). The front-child create_rect
  // above replaced that subtree root, so re-attach the grandchild first.
  rectObj.children = new Map([[3, front.grand]]);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 35]), 0);
  assert.equal(rectObj.children.has(3), false, 'grandchild slot dropped from the child');
  assert.equal(front.root.children.has(2), true, 'child slot survives grandchild init');

  // #9 cmd:38.2.-1.*.93.-1.*.35 front child init drops the slot and clears
  // its frame actions; the sibling root survives.
  state.frameActions.set('38.2.-1.5.93.-1.2.52', {path: [38, 2, -1, 5, 93, -1, 2, 52]});
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 35]), 0);
  assert.equal(front.root.children.has(2), false);
  assert.equal(state.frameActions.has('38.2.-1.5.93.-1.2.52'), false);
  assert.equal(state.objects[0].has(5), true, 'root slot survives child init');

  // #38 cmd:37.2.-1.*.93.-1.*.35 back child init.
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 35]), 0);
  assert.equal(back.root.children.has(2), false);
  assert.equal(
    front.root.children.has(2),
    false,
    'front child already gone, back child now gone too',
  );
});

test('sob1 init via stage list (35) and button state setters (95/96/97/42/26)', async () => {
  const {state, cmd, back, front} = makeState();

  // #4 cmd:49.-1.*.2.-1.*.93.-1.*.95 stage 1 child button-state normal (0).
  const stage95 = siglusStagePath([49, -1, 1, 2, -1, 5, 93, -1, 2, 95]);
  assert.deepEqual(stage95, [38, 2, -1, 5, 93, -1, 2, 95]);
  front.child.disabled = true;
  front.child.buttonState = 'disable';
  assert.equal(await cmd(stage95), 0);
  assert.equal(front.child.buttonState, 'normal');
  assert.equal(front.child.disabled, false);

  // #12 cmd:49.-1.*.2.-1.*.93.-1.*.96 stage 0 child button-state select (3).
  const stage96 = siglusStagePath([49, -1, 0, 2, -1, 5, 93, -1, 2, 96]);
  assert.deepEqual(stage96, [37, 2, -1, 5, 93, -1, 2, 96]);
  assert.equal(await cmd(stage96), 0);
  assert.equal(back.child.buttonState, 'select');
  assert.equal(back.child.disabled, false);

  // #2 cmd:49.-1.*.2.-1.*.93.-1.*.97 stage 0 child button-state disable (4),
  // overwriting the select state without touching the front child.
  const stage97 = siglusStagePath([49, -1, 0, 2, -1, 5, 93, -1, 2, 97]);
  assert.deepEqual(stage97, [37, 2, -1, 5, 93, -1, 2, 97]);
  assert.equal(await cmd(stage97), 0);
  assert.equal(back.child.buttonState, 'disable');
  assert.equal(back.child.disabled, true);
  assert.equal(front.child.buttonState, 'normal', 'front child untouched by stage-0 disable');

  // #30 cmd:38.2.-1.*.93.-1.*.42 front child set_button full form.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 42], [11, 9, 3, 0]), 0);
  assert.deepEqual(front.child.button, {id: 11, group: 9, groupNo: 9, actionNo: 3, seNo: 0});

  // #63 cmd:38.2.-1.*.93.-1.*.93.-1.*.42 front grandchild set_button 1-arg
  // form: later slots take the 0 initializers, not the -1 reset defaults.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 42], [11]), 0);
  assert.deepEqual(front.grand.button, {id: 11, group: 0, groupNo: 0, actionNo: 0, seNo: 0});

  // #70 cmd:38.2.-1.*.93.-1.*.93.-1.*.26 front grandchild set_button_call.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 26], ['next.scene']), 0);
  assert.deepEqual(front.grand.buttonCall, {scene: 't', command: 'next.scene'});
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 26], ['']), 0);
  assert.equal(front.grand.buttonCall, undefined, 'empty call name clears the button call');

  // #32 cmd:49.-1.*.2.-1.*.35 stage 0 root init -> back root dropped only.
  const stageInit = siglusStagePath([49, -1, 0, 2, -1, 5, 35]);
  assert.deepEqual(stageInit, [37, 2, -1, 5, 35]);
  assert.equal(await cmd(stageInit), 0);
  assert.equal(state.objects[1].has(5), false);
  assert.equal(state.objects[0].has(5), true, 'front root survives stage-0 init');

  // #65 cmd:49.-1.*.2.-1.*.93.-1.*.35 stage 1 child init -> front child dropped.
  const stageChildInit = siglusStagePath([49, -1, 1, 2, -1, 5, 93, -1, 2, 35]);
  assert.deepEqual(stageChildInit, [38, 2, -1, 5, 93, -1, 2, 35]);
  assert.equal(await cmd(stageChildInit), 0);
  assert.equal(front.root.children.has(2), false);
});

test('sob1 button result query (124) follows the native precedence chain', async () => {
  const {state, cmd, front, buttonStates} = makeState();
  const grand = front.grand;
  grand.button = {id: 5, group: 2, groupNo: 2, actionNo: 1, seNo: 0};
  grand.visible = true;

  // #54 cmd:38.2.-1.*.93.-1.*.93.-1.*.124 decided group id -> 2 (touch on).
  state.mwndBtnTouchEnabled = true;
  state.decisions = new Map([[2, 5]]);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 124]), 2);

  // Sticky hover (buttonState pressed=false) -> 1 when not decided.
  state.decisions = new Map();
  buttonStates.set('2.false', 5);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 124]), 1);
  buttonStates.clear();
  buttonStates.set('2.true', 5);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 124]), 2, 'sticky pushed -> 2');

  // Script select state wins over the touch gate (3 even with touch off).
  state.mwndBtnTouchEnabled = false;
  grand.buttonState = 'select';
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 124]), 3);
  grand.disabled = true;
  grand.buttonState = 'disable';
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 124]), 4, 'disabled -> 4');

  // Out-of-bounds action_no (config has 3 BUTTON_ACTION entries) -> 0 first.
  grand.button = {id: 5, group: 2, groupNo: 2, actionNo: 99, seNo: 0};
  grand.buttonState = undefined;
  grand.disabled = false;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 124]), 0);

  // No button record -> 0.
  grand.button = undefined;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 124]), 0);
});

test('sob1 text/number commands (99/104/133/134)', async () => {
  const {cmd, back, front, displayCalls} = makeState();

  // #11 cmd:38.2.-1.*.93.-1.*.99 front child set_string on a type-3 text
  // object assigns +0xd9c (0x55bb69) and preserves the param block.
  front.child.type = 3;
  front.child.text = {
    value: 'old',
    font: 'F',
    bold: true,
    shadow: 1,
    size: 20,
    spaceX: 2,
    spaceY: 3,
    maxChars: 9,
    color: 1,
    shadowColor: 2,
    outlineColor: 3,
    shadowMode: 4,
  };
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 99], ['hello']), 0);
  assert.equal(front.child.text.value, 'hello');
  assert.equal(front.child.text.size, 20, 'param block preserved');
  // Type gate at 0x55bb03: a non-string object keeps its preserved text block.
  front.child.type = 2;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 99], ['nope']), 0);
  assert.equal(front.child.text.value, 'hello', 'type-2 object ignores set_string');

  // #28 cmd:38.2.-1.*.93.-1.*.104 front child set_string_param: the 4-arg
  // form defaults colors to MWND.* and shadowMode to -1 (0x55bbad).
  front.child.type = 3;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 104], [20, 4, 5, 9]), 0);
  assert.deepEqual(
    [
      front.child.text.size,
      front.child.text.spaceX,
      front.child.text.spaceY,
      front.child.text.maxChars,
    ],
    [20, 4, 5, 9],
  );
  assert.equal(front.child.text.color, -1, 'no MWND config -> -1 defaults');
  assert.equal(front.child.text.shadowMode, -1);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 104], [22, 1, 2, 3, 111, 112, 2, 113]), 0);
  assert.deepEqual(
    [
      front.child.text.color,
      front.child.text.shadowColor,
      front.child.text.shadowMode,
      front.child.text.outlineColor,
    ],
    [111, 112, 2, 113],
    '8-arg form stores every slot',
  );

  // #26 cmd:38.2.-1.*.93.-1.*.133 front child set_number rebuilds the digit
  // graphic only when the value changes (0x55bd36).
  front.child.type = 5;
  front.child.name = 'digits';
  front.child.number = {
    value: 42,
    ketaMax: 3,
    dispZero: 1,
    dispSign: 0,
    tumeruSign: 0,
    spaceMod: 0,
    space: 1,
  };
  front.child.frames = [{width: 8, height: 8, x: 0, y: 0, centerX: 0, centerY: 0}];
  front.child.pattern = 0;
  const beforeNum = displayCalls.filter((c) => c[0] === 'numberGraphic').length;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 133], [42]), 0);
  assert.equal(
    displayCalls.filter((c) => c[0] === 'numberGraphic').length,
    beforeNum,
    'same value does not rebuild the digit graphic',
  );
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 133], [43.9]), 0);
  assert.equal(front.child.number.value, 43, 'value truncates to int32');
  assert.equal(displayCalls.filter((c) => c[0] === 'numberGraphic').length, beforeNum + 1);
  assert.equal(front.child.pattern, 0);

  // #48 cmd:38.2.-1.*.93.-1.*.134 front child set_number_param same/change.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 134], [3, 1, 0, 0, 0, 1]), 0);
  assert.equal(
    displayCalls.filter((c) => c[0] === 'numberGraphic').length,
    beforeNum + 1,
    'unchanged params skip rebuild',
  );
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 134], [5, 0, 1, 1, 2, 3]), 0);
  assert.deepEqual(
    [
      front.child.number.ketaMax,
      front.child.number.dispZero,
      front.child.number.dispSign,
      front.child.number.tumeruSign,
      front.child.number.spaceMod,
      front.child.number.space,
    ],
    [5, 0, 1, 1, 2, 3],
  );
  assert.equal(displayCalls.filter((c) => c[0] === 'numberGraphic').length, beforeNum + 2);

  // #72/#73 depth-3 set_number / set_number_param via stage 0 -> back great.
  const deepNum = siglusStagePath([49, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 133]);
  assert.deepEqual(deepNum, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 133]);
  back.great.type = 5;
  back.great.name = 'deepdigits';
  back.great.number = {
    value: 1,
    ketaMax: 0,
    dispZero: 0,
    dispSign: 0,
    tumeruSign: 0,
    spaceMod: 0,
    space: 0,
  };
  back.great.frames = [];
  assert.equal(await cmd(deepNum, [77]), 0);
  assert.equal(back.great.number.value, 77);
  const deepParam = siglusStagePath([49, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 134]);
  assert.deepEqual(deepParam, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 134]);
  assert.equal(await cmd(deepParam, [4, 1, 0, 0, 0, 2]), 0);
  assert.equal(back.great.number.ketaMax, 4);
  assert.equal(front.great.number, undefined, 'front great untouched');
});

test('sob1 weather and number creates plus weather params (129/130/132)', async () => {
  const {cmd, back, front} = makeState();

  // #35 cmd:37.2.-1.*.93.-1.*.129 back child create_weather (0x55b03c).
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 129], ['snow', 1, 10, 20]), 0);
  const weatherChild = back.root.children.get(2);
  assert.equal(weatherChild.type, 4);
  assert.equal(weatherChild.name, 'snow');
  assert.equal(weatherChild.weather.mode, 0);
  assert.deepEqual([weatherChild.x, weatherChild.y, weatherChild.visible], [10, 20, true]);

  // #56 cmd:37.2.-1.*.93.-1.*.130 back child set_weather_param_type_a:
  // type-4 gate, named ids <= 0xe, mode 1, spawn clock restarted.
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 130], [111, 222], [2, 5]), 0);
  assert.deepEqual(weatherChild.weather.params, {2: 111, 5: 222});
  assert.equal(weatherChild.weather.mode, 1);
  assert.ok(weatherChild.weather.started > 0, 'respawn clock restarted (0x6055c0)');
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 130], [999], [15]), 0);
  assert.deepEqual(
    weatherChild.weather.params,
    {},
    'named id 15 is past the 0xe bound and ignored after re-init',
  );
  // Type gate: a type-2 object never gains weather params (0x55bf0b).
  front.child.type = 2;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 130], [1], [0]), 0);
  assert.equal(front.child.weather, undefined);

  // #40 cmd:38.2.-1.*.93.-1.*.132 front child create_number (0x55af3e).
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 132], ['digits', 1, 45, 99]), 0);
  const numberChild = front.root.children.get(2);
  assert.equal(numberChild.type, 5);
  assert.equal(numberChild.number.value, 0);
  assert.deepEqual([numberChild.x, numberChild.y], [45, 99]);

  // #71 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.132 stage 0 depth-3
  // create_number -> back great; empty name leaves the slot empty.
  // (create_weather replaced the back child, so re-attach the grandchild.)
  weatherChild.children = new Map([[3, back.grand]]);
  const deep132 = siglusStagePath([49, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 132]);
  assert.deepEqual(deep132, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 132]);
  assert.equal(await cmd(deep132, ['']), 0);
  assert.equal(back.grand.children.has(4), false, 'empty create_number leaves the init-empty slot');
  assert.equal(await cmd(deep132, ['deepnum', 1, 7, 8]), 0);
  const deepCreated = back.grand.children.get(4);
  assert.equal(deepCreated.type, 5);
  assert.equal(deepCreated.name, 'deepnum');
  assert.equal(front.great.type, undefined, 'front great untouched');
});

test('sob1 movie creates and start_gan (120/121/16777217)', async () => {
  const {state, cmd, back, front, movies} = makeState();

  // #75 cmd:38.2.-1.*.93.-1.*.120 front child create_movie: loop=false,
  // auto_free defaults true (named 0), playback starts (0x55b3ec).
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 120], ['op.mpg', 1, 3, 4]), 0);
  const movieChild = front.root.children.get(2);
  assert.equal(movieChild.type, 9);
  assert.equal(movieChild.movie, movies[0]);
  assert.deepEqual(
    [movieChild.movieMeta.loop, movieChild.movieMeta.autoFree, movieChild.movieMeta.readyOnly],
    [false, true, false],
  );
  assert.equal(movies[0].plays, 1, 'non-ready-only movie plays immediately');
  assert.deepEqual([movieChild.x, movieChild.y, movieChild.visible], [3, 4, true]);

  // #18 cmd:37.2.-1.*.93.-1.*.121 back child create_movie_loop: loop=true.
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 121], ['loop.mpg', 1, 10, 20]), 0);
  assert.equal(back.root.children.get(2).movieMeta.loop, true, '121 sets the loop byte (cmp 0x79)');
  assert.equal(movies[1].loop, true);

  // #57 cmd:38.2.-1.*.121 front root create_movie_loop with ready_only
  // named arg: playback does not start.
  assert.equal(await cmd([38, 2, -1, 5, 121], ['idle.mpg', 1, 5, 6, 1], [2]), 0);
  assert.equal(state.objects[0].get(5).movieMeta.readyOnly, true);
  assert.equal(movies[2].plays, 0, 'ready_only suppresses the initial play');

  // #37 cmd:37.2.-1.*.16777217 back root start_gan (0x55c994 -> 0x6923b0):
  // (sequence, loop) form stores both; the no-arg overload>=2 form keeps
  // sequence 0 and presets loop=1 (0x55c996).
  back.root.gan = {file: 'a.gan'};
  assert.equal(await cmd([37, 2, -1, 5, 16777217], [3, 1]), 0);
  assert.equal(back.root.gan.file, 'a.gan');
  assert.deepEqual([back.root.gan.sequence, back.root.gan.loop], [3, true]);
  assert.ok(Number.isFinite(back.root.gan.started));
  assert.equal(await cmd([37, 2, -1, 5, 16777217]), 0);
  assert.deepEqual(
    [back.root.gan.sequence, back.root.gan.loop],
    [0, true],
    'no-arg form: sequence 0, loop preset 1',
  );
  assert.equal(await cmd([37, 2, -1, 5, 16777217], [5, 0]), 0);
  assert.deepEqual([back.root.gan.sequence, back.root.gan.loop], [5, false]);
});

test('sob1 cel size queries (24/25) incl. the native >=2-arg overload', async () => {
  const {cmd, back, displayCalls} = makeState();
  const child = back.child;
  child.type = 2;
  child.name = 'cel';
  child.frames = [
    {width: 64, height: 32, x: 0, y: 0, centerX: 0, centerY: 0},
    {width: 10, height: 20, x: 0, y: 0, centerX: 0, centerY: 0},
  ];

  // #67 cmd:37.2.-1.*.93.-1.*.24 size_x: form 0 -> pattern 0, form 1 -> arg0
  // (JT[24] 0x55a987 -> leaf 0x5ff3a0).
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 24]), 64);
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 24], [1]), 10);
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 24], [-1]), 0, 'negative pattern reads 0');
  child.name = '';
  assert.equal(
    await cmd([37, 2, -1, 5, 93, -1, 2, 24], [9]),
    0,
    'missing cel on an unnamed object reads 0',
  );
  child.name = 'cel';
  // Native overload >= 2 pushes int 0 without consulting the leaf.
  assert.equal(
    await cmd([37, 2, -1, 5, 93, -1, 2, 24], [1, 999]),
    0,
    '2-arg form pushes 0 (0x55a997)',
  );

  // #45 cmd:37.2.-1.*.93.-1.*.25 size_y mirrors with leaf 0x5ff5c0.
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 25]), 32);
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 25], [1]), 20);
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 25], [0, 999]), 0);

  // Type-2 objects load the requested cel once and cache it in frames[].
  child.frames = [];
  const beforeLoads = displayCalls.filter((c) => c[0] === 'objectGraphic').length;
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 24], [2]), 102);
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 25], [2]), 52);
  assert.equal(
    displayCalls.filter((c) => c[0] === 'objectGraphic').length,
    beforeLoads + 1,
    'cel cached after first load',
  );

  // Movie objects report the movie dimensions (leaf type-12 path).
  child.movie = {width: 640, height: 360, rawTime: 0, duration: 0};
  child.frames = [];
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 24], [3]), 640);
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 25]), 360);
});

test('sob1 interaction chain and save/load round-trip', async () => {
  const {state, cmd, back, front} = makeState();

  // Chain on the front child: create -> button -> scale set -> y_eve set ->
  // wait -> init, each step consuming the previous step's state.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 38], ['hero', 1, 100, 200]), 0);
  const hero = front.root.children.get(2);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 42], [3, 1, 0, 0]), 0);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 49], [1250, 750]), 0);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 64, 0], [250, 100000, 0, 0]), 0);
  assert.equal(hero.y, 250);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 64, 4]), 0);
  assert.equal(hero.intEvents.has('ch:64'), false);
  assert.deepEqual(hero.scale, [1250, 750], 'scale survives the y event wait');
  assert.deepEqual(hero.button, {id: 3, group: 1, groupNo: 1, actionNo: 0, seNo: 0});

  // Save/load: fields written through commands serialize and restore.
  hero.type = 3;
  hero.text = {
    value: 'saved-text',
    font: 'F',
    bold: false,
    shadow: 0,
    size: 12,
    spaceX: 0,
    spaceY: 0,
    maxChars: 0,
    color: -1,
    shadowColor: -1,
    outlineColor: -1,
    shadowMode: -1,
  };
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 99], ['saved-text']), 0);
  const saved = JSON.parse(JSON.stringify(serializeDrawObject(front.root, 1000)));
  const savedChild = saved.children[0][1];
  assert.deepEqual(savedChild.scale, [1250, 750]);
  assert.deepEqual(savedChild.button, {id: 3, group: 1, groupNo: 1, actionNo: 0, seNo: 0});
  assert.equal(savedChild.text.value, 'saved-text');
  assert.equal(savedChild.y, 250);

  const restored = await siglusDeserializeDrawObject({display: state.display}, saved, true);
  const restoredChild = restored.children.get(2);
  assert.deepEqual(restoredChild.scale, [1250, 750], 'restored scale');
  assert.equal(restoredChild.text.value, 'saved-text', 'restored text');
  assert.equal(restoredChild.y, 250, 'restored y');
  assert.deepEqual(
    restoredChild.button,
    {id: 3, group: 1, groupNo: 1, actionNo: 0, seNo: 0},
    'restored button',
  );

  // Init at the end of the chain drops the restored slot cleanly.
  state.objects[0].set(5, restored);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 35]), 0);
  assert.equal(restored.children.has(2), false);
  assert.equal(back.root.name, 'back-root', 'back tree untouched throughout');
});
