import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  siglusObjectCommand,
  siglusRunObjectIntEvent,
} from '../dist/engines/siglus/object-commands.js';
import {siglusProperty} from '../dist/engines/siglus/object-properties.js';
import {
  copySiglusDrawObject,
  emptyDrawObject,
  evalObjectIntEvent,
  pruneExpiredSiglusObjectEvents,
} from '../dist/engines/siglus/object-events.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';

// PE-pinned contracts for stage.object core transforms/color/clip/init on
// Anemoi SiglusEngine.exe 1.1.141.3 (SHA-256 checked before any PE read; the
// binary is never executed). Dispatch table 0x55ca08 is reached from
// dispatcher 0x5593a0 (`cmp [ecx],0xc1` at 0x559468, unsigned `ja` at
// 0x55946e, `jmp [4*edx+0x55ca08]` at 0x559476). Runtime fixtures below are
// authored independently of game files and interleave the two native stage
// receivers (back root 37 -> objects[1], front root 38 -> objects[0]).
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
  const bodyHash = (va, size) => {
    const start = offset(va, size);
    return createHash('sha256')
      .update(bytes.subarray(start, start + size))
      .digest('hex');
  };
  return {u32, operand, bodyHash};
}

// Dispatcher 0x5593a0 jump table 0x55ca08, indices 0..0xc1. Core-relevant
// slots: disp 0, patno 1, pos 3/4/5+48, scale 12/13/14+49, rotate
// 15/16/17+50, center 6/7/8+158, center_rep 9/10/11+159, tr 27+72,
// tr_rep 141+140, color_rate 23+83, mono 28+73, reverse 29+74, bright
// 30+75, dark 31+76, colorRGB 32/33/34+87/88/89, addRGB 57/58/59+84/85/86,
// blend 46, tonecurve 109, mask 145, clip 18..22+160, source_clip
// 149..153+161, dst_clip_eve 105..108, source_clip_eve 154..157, patno_eve
// 90, x/y/z/scale/rotate/center eve 51/64/65/66/67/68/69/70/71/77/78/79/
// 80/81/82, offset (x_rep/y_rep/z_rep) 54/63/110, offset_eve 112/113/114,
// init 35, free 36, init_param 37, copy 41, child 93.
const OBJECT_TABLE = [
  0x559528, 0x559561, 0x5595fe, 0x559632, 0x559666, 0x55969a, 0x55978d, 0x5597c1, 0x5597f5,
  0x55988b, 0x5598bf, 0x5598f3, 0x559989, 0x5599bd, 0x5599f1, 0x559a87, 0x559abb, 0x559aef,
  0x559b85, 0x559bbe, 0x559bf2, 0x559c26, 0x559c5a, 0x55a00e, 0x55a987, 0x55a9d3, 0x55c583,
  0x559e47, 0x559e9b, 0x559ed0, 0x559f05, 0x559f3a, 0x559f6f, 0x559fa4, 0x559fd9, 0x55abc3,
  0x55abd1, 0x55abdf, 0x55abed, 0x55ae7a, 0x55acd6, 0x55ba3b, 0x55c39c, 0x55b0f3, 0x559596,
  0x55b1f1, 0x55a1f5, 0x55aa1f, 0x55972b, 0x559a25, 0x559b23, 0x55a2bc, 0x55c352, 0x55baa5,
  0x5596ce, 0x5595ca, 0x55947d, 0x55a043, 0x55a078, 0x55a0ad, 0x55c5d9, 0x55c390, 0x55ab73,
  0x5596ed, 0x55a2e1, 0x55a306, 0x55a4c2, 0x55a478, 0x55a49d, 0x55a4e7, 0x55a50c, 0x55a531,
  0x55a67e, 0x55a6c8, 0x55a6ed, 0x55a712, 0x55a737, 0x55a39a, 0x55a3bf, 0x55a3e4, 0x55a409,
  0x55a42e, 0x55a453, 0x55a7cb, 0x55a7f0, 0x55a815, 0x55a83a, 0x55a75c, 0x55a781, 0x55a7a6,
  0x55a297, 0x55a85f, 0x5594b6, 0x55c8a6, 0x55c940, 0x55c4ec, 0x55c4fb, 0x55c50a, 0x55c49e,
  0x55bae7, 0x55ab29, 0x55aa4b, 0x55aa95, 0x55aadf, 0x55bbad, 0x55a556, 0x55a57b, 0x55a5a0,
  0x55a5c5, 0x55a116, 0x55970c, 0x55ab9e, 0x55a32b, 0x55a350, 0x55a375, 0x55c371, 0x55b259,
  0x55c8e9, 0x55c519, 0x55c4b5, 0x55b3ec, 0x55b3ec, 0x55b3ec, 0x55c529, 0x55c570, 0x55c260,
  0x55c26c, 0x55c2e7, 0x55c2fb, 0x55b03c, 0x55bdc8, 0x55bfda, 0x55af3e, 0x55bd36, 0x55bd5d,
  0x55bb82, 0x55bd4d, 0x55c278, 0x55c2ae, 0x5594ef, 0x55a6a3, 0x559e7c, 0x55c30b, 0x55b3ec,
  0x55a25e, 0x55a0e2, 0x55a14a, 0x55a183, 0x55a1bc, 0x559ce6, 0x559d1f, 0x559d53, 0x559d87,
  0x559dbb, 0x55a5ea, 0x55a60f, 0x55a634, 0x55a659, 0x559829, 0x559927, 0x559c8e, 0x559def,
  0x55c629, 0x55c61f, 0x55c41e, 0x55b38c, 0x55c8cb, 0x55c8da, 0x55a22a, 0x55a94f, 0x55b36b,
  0x55c31b, 0x55c337, 0x55c940, 0x55bad2, 0x55c4c5, 0x55c4dc, 0x55b5d1, 0x55c66f, 0x55c6cb,
  0x55c940, 0x55a97b, 0x55c81e, 0x55c82e, 0x55c9e8, 0x55c9e8, 0x55c83e, 0x55c872, 0x55c45b,
  0x55c46b, 0x55c47e, 0x55c48e, 0x55b757, 0x55b8d7,
];

test(
  'Anemoi object dispatcher bound and 194-entry jump table at 0x55ca08',
  {skip: optional},
  () => {
    const {operand, u32} = openAnemoi();
    assert.equal(u32(0x55946a), 0xc1, 'unsigned bound imm at 0x559468');
    const table = operand(0x559479, 0x55ca08);
    assert.equal(OBJECT_TABLE.length, 0xc2);
    OBJECT_TABLE.forEach((target, i) => operand(table + i * 4, target));
  },
);

test(
  'Anemoi object core handler bodies (init/free/init_param/copy/child/transforms/clip)',
  {skip: optional},
  () => {
    const {bodyHash} = openAnemoi();
    // JT[35..37]: push 1 + call 0x5f5010 / 0x5f5100 / 0x5f5730, jmp success.
    assert.equal(
      bodyHash(0x55abc3, 0x2a),
      '93787f5c3f390037aa9d47806e12a1e4b00b47620a5d6eb53529dbec161b59aa',
    );
    // JT[41] copy: init(1), resolve source, sev2 log at 0x55ba64 on null, copy 0x5f9b80.
    assert.equal(
      bodyHash(0x55ba3b, 0x6a),
      '9f470a3dc6f195f25830736a3985f93cab73f2fedbfff70b3b5c72c4d22c5281',
    );
    // JT[93] child: lea [esi+0x13a0] child vector -> 0x559200.
    assert.equal(
      bodyHash(0x55c8a6, 0x25),
      '8072b25d68709d431701dc07c7866dcc961e2a002116116f63edf1f27e0d04ed',
    );
    // disp property 0 (setne at 0x559553) and patno property 1 (setter 0x5ff2c0).
    assert.equal(
      bodyHash(0x559528, 0x39),
      '4a2c5bc9c58c2f290be69edd0d55467660b2f6869aef4c62d7c61ec01feca88f',
    );
    assert.equal(
      bodyHash(0x559561, 0x35),
      'bcf9f87634bd691292e5e2b9c2e639fb75e25add3f2c245f05b82e0afa6ebab6',
    );
    // set_pos/set_scale/set_rotate/set_center/set_center_rep: 2-arg form
    // leaves the z dword untouched, 1-flag form also stores arg3 to z.
    for (const [va, hash] of [
      [0x55972b, 'a14bf9b98aa98ec7bf8b5f02c395bf0f2390ab137222c939e1cd737aa46dfba7'],
      [0x559a25, '850c961262ae9115ee5987dc052c53e1dbac1de17677f98dfa869e264bc834f9'],
      [0x559b23, '5a5d3eeb4b7b39ab5a5c0b4914395383784b3fe179241fbc39083013c4c48bcb'],
      [0x559829, '76b5c23b14d4a06b5c8102066209c6c19d612829217c54a3060dbc1b06da8004'],
      [0x559927, '3c172cd3ac919f633d14b98ef6dcc6a038a940ea71e69797510ce1245d028c77'],
    ]) {
      assert.equal(bodyHash(va, 0x62), hash, 'handler at 0x' + va.toString(16));
    }
    // set_clip 160 (setne use at 0x559c9c) and set_source_clip 161 (setne at 0x559dfd).
    assert.equal(
      bodyHash(0x559c8e, 0x58),
      '64ff5dc3e12dc530d3262e7dd932c68474f0660c076f96f48f7de12c60e21752',
    );
    assert.equal(
      bodyHash(0x559def, 0x58),
      'bc5bcd7a10d535d56fe55edeab6a001b41fc8b4d14b9c0fdf8ec7020c05dd6ae',
    );
  },
);

test(
  'Anemoi clamp setters, intEvent leaves and init/free leaves match the lifted PE',
  {skip: optional},
  () => {
    const {bodyHash, u32} = openAnemoi();
    // Clamp setters share the js->0 / cmovg shape: tr 0x558ad0, mono
    // 0x558b00 (first of 0x558b00..0x558ce0), color_rate 0x558c50, blend
    // 0x558d10 (clamp 4). Raw pattern store tail at 0x5ff37a.
    for (const [va, hash] of [
      [0x558ad0, '3ca033f4884db3685ee68c106f64ac14cab40ebad9fe4ff18dbd9f9c21dc1580'],
      [0x558b00, '32ce9c0e2c912a13c315e19ce568ea08096c3673102385b5bf99b0965ff4d33b'],
      [0x558c50, '5da4be939e1fe924f9e3b391b3a8b2a9372e65fc819313d66a0e0928f72e5289'],
      [0x558d10, 'f5cb65e559263ce2f6ec769f96685ee17568a9f2e58b7866c971e1219ec031c9'],
      [0x5ff37a, '991adc7703b0f1a13823475353438c27a5e089e5822edb63629f763de990b8d7'],
    ]) {
      assert.equal(bodyHash(va, va === 0x5ff37a ? 0x24 : 0x2c), hash);
    }
    // intEvent leaf 0x55db90 (ops 0/7 set, 1/8 loop->0x5d2100, 2/9
    // turn->0x5d2140, 3 end, 4/10 wait, 5 check) and offset-event leaf
    // 0x55dea0 (bound element 0x561710, resize 0x561640).
    assert.equal(
      bodyHash(0x55db90, 0x305),
      '450cace4f9316bc4fcf573e7d4e3dc2424d0f587527666df77ce0a478ec13a62',
    );
    assert.equal(
      bodyHash(0x55dea0, 0x132),
      '46466176a5585328e70d13a0a106ca70a9bd75ecf126635341c56183bdbd974a',
    );
    // init_param leaf 0x5f5730 and free leaf 0x5f5100.
    assert.equal(
      bodyHash(0x5f5730, 0x10a2),
      'f49b6d70502eeda1d627a98fb338ff082f2d80287c3025dafc01d11844d3b551',
    );
    assert.equal(
      bodyHash(0x5f5100, 0x351),
      '0b94c162792ae951c18cf7d82f989957563b06c52d7cc82d19a6bb23ac4bf5a3',
    );
    // Clamp immediates: 255 in tr/mono setters, 4 in blend setter.
    assert.equal(u32(0x558ae9), 255);
    assert.equal(u32(0x558b19), 255);
    assert.equal(u32(0x558d29), 4);
    // Free leaf: type store +0x1ac=0 at 0x5f5120, moji size 12 at 0x5f5131.
    assert.equal(u32(0x5f5120 + 2), 0x1ac);
    assert.equal(u32(0x5f5120 + 6), 0);
    assert.equal(u32(0x5f5131 + 6), 12);
  },
);

test(
  'Anemoi object field displacements and init_param defaults read from the PE',
  {skip: optional},
  () => {
    const {u32} = openAnemoi();
    // `mov [esi+disp32],eax` stores: disp32 lives at store VA + 2.
    const stores = new Map([
      [0x55965b, 0x3b0], // x (property 3)
      [0x55968f, 0x3dc], // y (property 4)
      [0x5596c3, 0x408], // z (property 5)
      [0x5599b2, 0x53c], // scale_x (property 12)
      [0x5599e6, 0x568], // scale_y (property 13)
      [0x559a1a, 0x594], // scale_z (property 14)
      [0x559ab0, 0x5c0], // rotate_x (property 15)
      [0x559ae4, 0x5ec], // rotate_y (property 16)
      [0x559b18, 0x618], // rotate_z (property 17)
      [0x5597b6, 0x434], // center_x (property 6)
      [0x5597ea, 0x460], // center_y (property 7)
      [0x55981e, 0x48c], // center_z (property 8)
      [0x5598b4, 0x4b8], // center_rep_x (property 9)
      [0x559bb3, 0x640], // clip_use (property 18, setne)
      [0x559be7, 0x648], // clip_left (property 19)
      [0x55a10b, 0x9b8], // mask (property 145, raw)
      [0x55a13f, 0x9bc], // tonecurve_no (property 109, raw)
      [0x559c9f, 0x640], // set_clip use (command 160, setne at 0x559c9c)
      [0x558af2, 0x7ac], // transparency setter store
      [0x558b22, 0x7d8], // mono setter store
      [0x558c72, 0x90c], // color_rate setter store
      [0x558d32, 0x9d4], // blend setter store
      [0x5ff37a, 0x374], // pattern raw store in setter 0x5ff2c0
    ]);
    for (const [va, disp] of stores) {
      assert.equal(u32(va + 2), disp, 'disp at 0x' + va.toString(16));
    }
    // Init leaf 0x5f5730 immediate defaults: `mov [esi+disp],imm32`.
    const defaults = new Map([
      [0x5f57db, -1], // world +0x3a4
      [0x5f5bd7, 1000], // scale_x +0x53c (0x3e8)
      [0x5f5cb3, 1000], // scale_z +0x594
      [0x5f61ef, 255], // transparency +0x7ac (0xff)
      [0x5f670d, -1], // mask +0x9b8
      [0x5f671d, -1], // tonecurve_no +0x9bc
      [0x5f6727, -1], // light_no +0x9c0
      [0x5f6745, 1], // alpha_test +0x9cc
      [0x5f6759, 0], // blend +0x9d4
      [0x5f57bd, 0], // visible +0x36c
    ]);
    for (const [va, imm] of defaults) {
      assert.equal(u32(va + 6) | 0, imm, 'imm at 0x' + va.toString(16));
    }
  },
);

// --- Runtime harness -------------------------------------------------------

function makeState() {
  const delayCalls = [];
  const state = {
    game: {config: new Map([['OBJECT.CNT', '64']]), saveKey: 'objcore-test'},
    display: {
      objectGraphic: async () => ({width: 32, height: 16, x: 0, y: 0, centerX: 0, centerY: 0}),
      graphicCutCount: async () => 4,
      graphicPixelChannel: () => 7,
      rectangle: (width, height, r, g, b, a, x, y) => ({
        width,
        height,
        x,
        y,
        centerX: 0,
        centerY: 0,
      }),
      numberGraphic: async () => ({width: 8, height: 8, x: 0, y: 0, centerX: 0, centerY: 0}),
      numberedLooseGraphic: async () => undefined,
      savedThumbnail: async () => ({width: 1, height: 1, x: 0, y: 0, centerX: 0, centerY: 0}),
      openMovie: async () => ({playing: false, play() {}, pause() {}, close() {}}),
      buttonState: () => -1,
      offsetMessageButton: () => {},
      setMessageButtonProperty: () => 0,
      setObjectMaskOffset: () => 0,
      getObjectMaskOffset: () => 0,
    },
    objects: [new Map(), new Map()],
    messageObjects: new Map(),
    messageFaces: new Map(),
    messageButtonOffsets: new Map(),
    excallFlags: new Map(),
    namaeValues: new Map(),
    cgFlags: new Map(),
    system: new Map(),
    galleryFlags: new Map(),
    groupProps: new Map(),
    castAnchors: new Map(),
    stageProperties: new Map(),
    unhandledProperties: new Map(),
    usesLegacyIncludes: false,
    frameActions: new Map(),
    frameActionCounters: new Map(),
    messageFont: {name: 'TestFont', bold: false, shadow: 0, showProportional: false},
    renderObjects: async () => {},
    delay: async (time, skippable) => {
      delayCalls.push([time, skippable]);
      return 0;
    },
    delayCalls,
  };
  return state;
}

const BACK = 37;
const FRONT = 38;

function seed(state, root, id, extra = {}) {
  const object = {...emptyDrawObject(), ...extra};
  (root === BACK ? state.objects[1] : state.objects[0]).set(id, object);
  return object;
}

const cmd = (state, root, id, tail, ...args) =>
  siglusObjectCommand(state, {path: [root, 2, -1, id, ...tail], args, named: [], scene: 't'});

const prop = (state, root, id, property, value) =>
  siglusProperty(state, [root, 2, -1, id, property], value);

function resetDirty(state) {
  state.objectsDirty = false;
  state.objectMoves = undefined;
}

test('disp (0) setne-normalizes and dirties only on change, per receiver', () => {
  const state = makeState();
  const front = seed(state, FRONT, 5, {visible: true});
  const back = seed(state, BACK, 5, {visible: false});
  assert.equal(prop(state, FRONT, 5, 0), 1);
  resetDirty(state);
  assert.equal(prop(state, FRONT, 5, 0, 2), 1, 'nonzero disp reads back 1 (setne 0x559553)');
  assert.equal(state.objectsDirty, false, 'no change, no dirty');
  assert.equal(prop(state, FRONT, 5, 0, 0), 0);
  assert.equal(state.objectsDirty, true);
  assert.equal(back.visible, false, 'back receiver untouched');
  assert.equal(prop(state, BACK, 5, 0, -3), 1);
  assert.equal(front.visible, false, 'front receiver untouched by back write');
  assert.equal(prop(state, BACK, 5, 0), 1);
});

test('patno (1) stores the raw int32 dword via setter 0x5ff2c0', () => {
  const state = makeState();
  const front = seed(state, FRONT, 5, {pattern: 1});
  const back = seed(state, BACK, 5, {pattern: 2});
  assert.equal(prop(state, FRONT, 5, 1, 0x1_0000_0007), 7, 'int32 wrap before store (0x5ff37a)');
  assert.equal(prop(state, FRONT, 5, 1, -2), -2, 'negative pattern stored raw');
  assert.equal(front.pattern, -2);
  assert.equal(prop(state, BACK, 5, 1), 2, 'back pattern independent');
});

test('pos properties and set_pos (48): 2-arg leaves z, 3-arg sets z, int32 trunc', async () => {
  const state = makeState();
  const front = seed(state, FRONT, 5, {x: 10, y: 20, z: 30});
  const back = seed(state, BACK, 5, {x: 1, y: 2, z: 3});
  assert.equal(prop(state, FRONT, 5, 3, -7.9), -7);
  assert.equal(prop(state, FRONT, 5, 4, 8.9), 8);
  assert.equal(prop(state, FRONT, 5, 5, 99), 99);
  assert.equal(await cmd(state, FRONT, 5, [48], 100, 200), 0);
  assert.deepEqual(
    [front.x, front.y, front.z],
    [100, 200, 99],
    '2-arg set_pos (edi=0 at 0x55972b) keeps z',
  );
  assert.equal(await cmd(state, BACK, 5, [48], -1, -2, -3), 0);
  assert.deepEqual([back.x, back.y, back.z], [-1, -2, -3]);
  assert.deepEqual(
    [front.x, front.y, front.z],
    [100, 200, 99],
    'interleaved back write leaves front',
  );
  assert.equal(await cmd(state, FRONT, 5, [48], 1.9, 2.9, 3.9), 0);
  assert.deepEqual([front.x, front.y, front.z], [1, 2, 3]);
});

test('scale (12/13/14 + set_scale 49): defaults 1000, z only in 3-arg form', async () => {
  const state = makeState();
  const front = seed(state, FRONT, 5);
  const back = seed(state, BACK, 5, {scaleZ: 42});
  assert.equal(prop(state, FRONT, 5, 12), 1000, 'scale_x default 0x3e8 at 0x5f5bd7');
  assert.equal(prop(state, FRONT, 5, 13), 1000);
  assert.equal(prop(state, FRONT, 5, 14), 1000, 'scale_z default at 0x5f5cb3');
  assert.equal(prop(state, BACK, 5, 14), 42);
  assert.equal(await cmd(state, FRONT, 5, [49], 500, 250), 0);
  assert.deepEqual(front.scale, [500, 250]);
  assert.equal(front.scaleZ, undefined, '2-arg set_scale (0x559a25) leaves scale_z');
  assert.equal(prop(state, FRONT, 5, 14), 1000);
  assert.equal(await cmd(state, FRONT, 5, [49], 500, 250, 700), 0);
  assert.equal(front.scaleZ, 700);
  assert.equal(await cmd(state, BACK, 5, [49], 1, 2), 0);
  assert.equal(back.scaleZ, 42, 'back scale_z preserved by its own 2-arg form');
  assert.equal(prop(state, FRONT, 5, 12, -5), -5, 'scale_x raw negative');
  assert.equal(prop(state, BACK, 5, 12), 1);
});

test('rotate (15/16/17 + set_rotate 50): defaults 0, z only in 3-arg form', async () => {
  const state = makeState();
  const front = seed(state, FRONT, 5, {rotateZ: 77});
  const back = seed(state, BACK, 5);
  assert.equal(prop(state, FRONT, 5, 15), 0);
  assert.equal(prop(state, FRONT, 5, 17), 77);
  assert.equal(await cmd(state, FRONT, 5, [50], 10, 20), 0);
  assert.deepEqual([front.rotateX, front.rotateY, front.rotateZ], [10, 20, 77]);
  assert.equal(await cmd(state, FRONT, 5, [50], 1, 2, 3), 0);
  assert.equal(front.rotateZ, 3);
  assert.equal(await cmd(state, BACK, 5, [50], -9, -8, -7), 0);
  assert.deepEqual([back.rotateX, back.rotateY, back.rotateZ], [-9, -8, -7]);
  assert.equal(prop(state, FRONT, 5, 15), 1, 'front unaffected by back rotate');
});

test('center (6/7/8 + set_center 158): z preserved in 2-arg form at 0x559829', async () => {
  const state = makeState();
  const front = seed(state, FRONT, 5, {centerZ: 55});
  const back = seed(state, BACK, 5);
  assert.equal(prop(state, FRONT, 5, 6), 0);
  assert.equal(await cmd(state, FRONT, 5, [158], 512, 300), 0);
  assert.deepEqual(front.center, [512, 300]);
  assert.equal(front.centerZ, 55);
  assert.equal(await cmd(state, FRONT, 5, [158], 1, 2, 3), 0);
  assert.equal(prop(state, FRONT, 5, 8), 3);
  assert.equal(prop(state, FRONT, 5, 6, 9), 9);
  assert.deepEqual(front.center, [9, 2], 'center_x write preserves center_y');
  assert.equal(await cmd(state, BACK, 5, [158], 7, 8, 9), 0);
  assert.deepEqual(back.center, [7, 8]);
  assert.deepEqual(front.center, [9, 2]);
});

test('center_rep (9/10/11 + set_center_rep 159): independent z at 0x559927', async () => {
  const state = makeState();
  const front = seed(state, FRONT, 5, {centerRepZ: 66});
  const back = seed(state, BACK, 5, {center: [4, 5]});
  assert.equal(await cmd(state, FRONT, 5, [159], 30, -10), 0);
  assert.deepEqual(front.centerRep, [30, -10]);
  assert.equal(front.centerRepZ, 66);
  assert.equal(await cmd(state, FRONT, 5, [159], 30, -10, 9), 0);
  assert.equal(front.centerRepZ, 9);
  assert.equal(prop(state, FRONT, 5, 10, 44), 44);
  assert.deepEqual(front.centerRep, [30, 44], 'center_rep_y write preserves x');
  assert.equal(back.centerRep, undefined, 'back center_rep untouched');
  assert.deepEqual(back.center, [4, 5], 'back plain center untouched');
});

test('tr (27) clamps [0,255] via 0x558ad0 but tr_eve (72) stores raw via 0x55db90', async () => {
  const state = makeState();
  const front = seed(state, FRONT, 5, {transparency: 200});
  const back = seed(state, BACK, 5);
  assert.equal(prop(state, BACK, 5, 27), 255, 'fresh transparency default');
  assert.equal(prop(state, FRONT, 5, 27, 300), 255);
  assert.equal(prop(state, FRONT, 5, 27, -5), 0);
  assert.equal(prop(state, FRONT, 5, 27, 200), 200);
  // Event set uses leaf 0x55db90 dword stores at 0x55dc06..0x55dc48: no clamp.
  assert.equal(await cmd(state, FRONT, 5, [72, 0], 300, 100000, 0, 0), 0);
  assert.equal(front.transparency, 300);
  assert.equal(front.intEvents.get('ch:72').from, 200);
  assert.equal(prop(state, BACK, 5, 27), 255, 'back transparency independent');
  // Loop preserves the base value instead of overwriting with target.
  assert.equal(await cmd(state, FRONT, 5, [72, 1], 10, 90, 1000, 0, 0), 0);
  assert.equal(front.transparency, 300, 'loop (0x5d2100) preserves base');
  assert.equal(front.intEvents.get('ch:72').mode, 1);
  assert.equal(await cmd(state, FRONT, 5, [72, 5]), 1, 'check: loop_type != -1');
  assert.equal(await cmd(state, FRONT, 5, [72, 3]), 0);
  assert.equal(front.transparency, 300, 'end preserves base (0x55dd35)');
  assert.equal(await cmd(state, FRONT, 5, [72, 5]), 0);
});

test('tr_rep (141) bounds and tr_rep_eve (140) slot events with resize shrink', async () => {
  const state = makeState();
  const front = seed(state, FRONT, 5);
  const back = seed(state, BACK, 5, {trOffsets: [10, 20]});
  const trRep = (root, idx, value) => siglusProperty(state, [root, 2, -1, 5, 141, -1, idx], value);
  assert.equal(trRep(FRONT, 0), 0, 'unresized tr_rep reads 0 (bound leaf 0x561710)');
  assert.equal(trRep(FRONT, 0, 99), 0, 'OOB write stores nothing');
  assert.equal(front.trOffsets.length, 0, 'vector never expands on property access');
  assert.equal(trRep(BACK, 0), 10);
  assert.equal(trRep(BACK, 1, 77), 77);
  assert.equal(trRep(BACK, 2), 0);
  // Resize fills with the 255 default; eve slots follow offsetEventCounts.
  assert.equal(await cmd(state, FRONT, 5, [141, 2], 2), 0);
  assert.deepEqual(front.trOffsets, [255, 255]);
  assert.equal(trRep(FRONT, 0, 42), 42);
  assert.equal(await cmd(state, FRONT, 5, [140, 1], 2), 0);
  assert.equal(await cmd(state, FRONT, 5, [140, -1, 1, 0], 111, 100000, 0, 0), 0);
  assert.equal(front.trOffsets[1], 111, 'eve set stores raw target');
  assert.equal(await cmd(state, FRONT, 5, [140, -1, 1, 5]), 1);
  assert.equal(
    await cmd(state, FRONT, 5, [140, -1, 5, 0], 1, 1000, 0, 0),
    0,
    'slot >= count no-ops',
  );
  // Shrinking the rep vector destroys trailing eve elements (0x561640).
  assert.equal(await cmd(state, FRONT, 5, [141, 2], 1), 0);
  assert.equal(await cmd(state, FRONT, 5, [140, 1], 2), 0);
  assert.equal(
    await cmd(state, FRONT, 5, [140, -1, 1, 5]),
    0,
    'stale slot-1 eve destroyed by shrink',
  );
});

test('color properties clamp [0,255] (0x558b00..0x558ce0) while color eve channels store raw', async () => {
  const state = makeState();
  const front = seed(state, FRONT, 5);
  seed(state, BACK, 5, {colorProps: {mono: 7}});
  // mono 28 / reverse 29 / bright 30 / dark 31
  assert.equal(prop(state, FRONT, 5, 28, 300), 255);
  assert.equal(prop(state, FRONT, 5, 28, -3), 0);
  assert.equal(prop(state, FRONT, 5, 29, 128), 128);
  assert.equal(prop(state, FRONT, 5, 30, 999), 255);
  assert.equal(prop(state, FRONT, 5, 31, -1), 0);
  // colorR 32 / colorG 33 / colorB 34 and addR 57 / addG 58 / addB 59
  assert.equal(prop(state, FRONT, 5, 32, 300), 255);
  assert.equal(prop(state, FRONT, 5, 33, 12), 12);
  assert.equal(prop(state, FRONT, 5, 34, -9), 0);
  assert.equal(prop(state, FRONT, 5, 57, 260), 255);
  assert.equal(prop(state, FRONT, 5, 58, 2.9), 2);
  assert.equal(prop(state, FRONT, 5, 59, 70), 70);
  // color_rate 23 via setter 0x558c50
  assert.equal(prop(state, FRONT, 5, 23, 300), 255);
  assert.equal(prop(state, FRONT, 5, 23, -2), 0);
  assert.equal(prop(state, BACK, 5, 28), 7, 'back color independent');
  // Eve channels (73 mono, 75 bright, 83 color_rate, 87 colorR) bypass the
  // clamp setters: lea ecx,[esi+0x7d4] etc. -> leaf 0x55db90 stores raw.
  assert.equal(await cmd(state, FRONT, 5, [73, 0], 300, 100000, 0, 0), 0);
  assert.equal(front.colorProps.mono, 300);
  assert.equal(await cmd(state, FRONT, 5, [75, 0], -40, 100000, 0, 0), 0);
  assert.equal(front.colorProps.bright, -40);
  assert.equal(await cmd(state, FRONT, 5, [83, 0], 999, 100000, 0, 0), 0);
  assert.equal(front.colorProps.colorRate, 999);
  assert.equal(await cmd(state, FRONT, 5, [87, 0], 400, 100000, 0, 0, 123), 0);
  assert.equal(front.colorProps.colorR, 400);
  assert.equal(
    front.intEvents.get('ch:87').from,
    123,
    'explicit start arg (arg5) becomes the event from-value',
  );
  // Loop on dark (76) preserves the base dark channel.
  front.colorProps.dark = 33;
  assert.equal(await cmd(state, FRONT, 5, [76, 1], 0, 80, 1000, 0, 0), 0);
  assert.equal(front.colorProps.dark, 33);
  assert.equal(front.intEvents.get('ch:76').mode, 1);
});

test('blend (46) clamps [0,4] via 0x558d10 with int32 truncation', () => {
  const state = makeState();
  const front = seed(state, FRONT, 5);
  seed(state, BACK, 5, {blend: 3});
  assert.equal(prop(state, FRONT, 5, 46), 0, 'fresh blend default');
  assert.equal(prop(state, FRONT, 5, 46, 99), 4);
  assert.equal(prop(state, FRONT, 5, 46, 4), 4);
  assert.equal(prop(state, FRONT, 5, 46, 2.9), 2, 'dword arg truncates (0x558d13)');
  assert.equal(prop(state, FRONT, 5, 46, -1), 0);
  assert.equal(prop(state, BACK, 5, 46), 3);
});

test('tonecurve_no (109) and mask (145) store raw int32 with -1 defaults', () => {
  const state = makeState();
  const front = seed(state, FRONT, 5);
  seed(state, BACK, 5, {tonecurveNo: 5, mask: 2});
  assert.equal(prop(state, FRONT, 5, 109), -1, 'tonecurve default -1 (0x5f671d)');
  assert.equal(prop(state, FRONT, 5, 145), -1, 'mask default -1 (0x5f670d)');
  assert.equal(prop(state, FRONT, 5, 109, 9999), 9999, 'tonecurve raw, no clamp');
  assert.equal(
    prop(state, FRONT, 5, 145, 3.9),
    3,
    'mask truncates like the dword store (0x55a10b)',
  );
  assert.equal(prop(state, FRONT, 5, 145, -7), -7);
  assert.equal(prop(state, BACK, 5, 109), 5);
  assert.equal(prop(state, BACK, 5, 145), 2);
});

test('clip properties (18..22) + set_clip (160): use flag setne at 0x559c9c', async () => {
  const state = makeState();
  const front = seed(state, FRONT, 5);
  const back = seed(state, BACK, 5);
  assert.equal(prop(state, FRONT, 5, 18), 0);
  assert.equal(prop(state, FRONT, 5, 19), 0);
  assert.equal(prop(state, FRONT, 5, 18, -3), 1, 'clip_use normalizes via setne (0x559bb0)');
  assert.equal(prop(state, FRONT, 5, 19, -7), -7, 'clip bounds raw');
  assert.equal(await cmd(state, FRONT, 5, [160], -1, 10, 20, 100, 200), 0);
  assert.deepEqual(front.clip, [1, 10, 20, 100, 200]);
  assert.equal(await cmd(state, FRONT, 5, [160], 0, 1, 2, 3, 4), 0);
  assert.deepEqual(front.clip, [0, 1, 2, 3, 4]);
  assert.equal(back.clip, undefined, 'back clip independent');
  assert.equal(await cmd(state, BACK, 5, [160], 5, -1, -2, -3, -4), 0);
  assert.deepEqual(back.clip, [1, -1, -2, -3, -4]);
});

test('source_clip (149..153 + set 161) and dst/source clip eve channels 105..108/154..157', async () => {
  const state = makeState();
  const front = seed(state, FRONT, 5);
  const back = seed(state, BACK, 5);
  assert.equal(prop(state, FRONT, 5, 149), 0);
  assert.equal(prop(state, FRONT, 5, 150), 0);
  assert.equal(await cmd(state, FRONT, 5, [161], 9, 1, 2, 3, 4), 0);
  assert.equal(front.sourceClipEnabled, true, 'setne enable at 0x559dfd');
  assert.deepEqual(front.sourceClipBounds, [1, 2, 3, 4]);
  assert.equal(prop(state, FRONT, 5, 149, 0), 0);
  assert.equal(prop(state, FRONT, 5, 153, 77), 77);
  assert.deepEqual(front.sourceClipBounds, [1, 2, 3, 77]);
  // dst_clip eve: 105 left -> clip[1], 108 bottom -> clip[4] (lea +0x644..+0x6c8).
  front.clip = [1, 10, 20, 30, 40];
  assert.equal(await cmd(state, FRONT, 5, [105, 0], 111, 100000, 0, 0), 0);
  assert.deepEqual(front.clip, [1, 111, 20, 30, 40]);
  assert.equal(await cmd(state, FRONT, 5, [108, 0], 222, 100000, 0, 0), 0);
  assert.deepEqual(front.clip, [1, 111, 20, 30, 222]);
  assert.equal(front.intEvents.get('dstClip:0').from, 10);
  // source_clip eve: 154 left -> bounds[0], 157 bottom -> bounds[3].
  assert.equal(await cmd(state, FRONT, 5, [154, 0], 55, 100000, 0, 0), 0);
  assert.equal(front.sourceClipBounds[0], 55);
  assert.equal(await cmd(state, FRONT, 5, [157, 0], 66, 100000, 0, 0), 0);
  assert.equal(front.sourceClipBounds[3], 66);
  assert.equal(await cmd(state, FRONT, 5, [157, 3]), 0);
  assert.equal(front.sourceClipBounds[3], 66, 'eve end preserves base bounds');
  assert.equal(back.clip, undefined);
  assert.equal(back.sourceClipBounds, undefined);
});

test('intEvent channels default their from-value (scale 1000, center 0, patno pattern)', async () => {
  const state = makeState();
  const front = seed(state, FRONT, 5, {pattern: 4});
  // scale_x eve (67) from defaults to the 1000 init scale, not 0.
  assert.equal(await cmd(state, FRONT, 5, [67, 0], 800, 100000, 0, 0), 0);
  assert.equal(front.intEvents.get('ch:67').from, 1000);
  assert.deepEqual(front.scale, [800, 1000], 'scale_y kept at default when scale_x event sets');
  // center_x eve (77) from defaults to 0.
  assert.equal(await cmd(state, FRONT, 5, [77, 0], 44, 100000, 0, 0), 0);
  assert.equal(front.intEvents.get('ch:77').from, 0);
  assert.deepEqual(front.center, [44, 0]);
  // patno eve (90): set writes pattern raw; loop preserves it.
  assert.equal(await cmd(state, FRONT, 5, [90, 0], 300, 100000, 0, 0), 0);
  assert.equal(front.pattern, 300);
  assert.equal(front.intEvents.get('ch:90').from, 4);
  assert.equal(await cmd(state, FRONT, 5, [90, 1], 0, 9, 1000, 0, 0), 0);
  assert.equal(front.pattern, 300, 'patno loop preserves base pattern');
  // rotate_z turn (71 op2) becomes mode 2; loop (70 op1) becomes mode 1.
  assert.equal(await cmd(state, FRONT, 5, [71, 2], 0, 90, 1000, 0, 0), 0);
  assert.equal(front.intEvents.get('ch:71').mode, 2);
  assert.equal(await cmd(state, FRONT, 5, [70, 8], 0, 90, 1000, 0, 0), 0);
  assert.equal(front.intEvents.get('ch:70').mode, 1, 'loop_real (op8 -> 0x5d2100) is mode 1');
});

test('intEvent wait (4) waits only one-shot events and clears the channel', async () => {
  const state = makeState();
  const front = seed(state, FRONT, 5, {x: 5});
  assert.equal(await cmd(state, FRONT, 5, [51, 0], 100, 60000, 0, 0), 0);
  assert.equal(front.x, 100);
  state.delayCalls.length = 0;
  assert.equal(await cmd(state, FRONT, 5, [51, 4]), 0);
  assert.equal(state.delayCalls.length, 1, 'wait delays by the remaining time');
  assert.ok(state.delayCalls[0][0] > 0);
  assert.equal(front.intEvents.has('ch:51'), false);
  // A loop event is not waited on or cleared by op4 (0x67dd50 mode gate).
  assert.equal(await cmd(state, FRONT, 5, [51, 1], 0, 90, 1000, 0, 0), 0);
  state.delayCalls.length = 0;
  assert.equal(await cmd(state, FRONT, 5, [51, 4]), 0);
  assert.equal(state.delayCalls.length, 0);
  assert.equal(front.intEvents.get('ch:51').mode, 1);
});

test('evalObjectIntEvent boundaries: expiry at duration, loop wrap, easing shapes', () => {
  const base = {
    mode: 0,
    from: 10,
    target: 110,
    duration: 100,
    delay: 0,
    easing: 0,
    started: 0,
    endAt: 100,
  };
  assert.equal(evalObjectIntEvent(base, 0), 10, 't<=0 returns from');
  assert.equal(evalObjectIntEvent(base, 50), 60, 'linear midpoint truncates');
  assert.equal(evalObjectIntEvent(base, 100), undefined, 't == duration expires (mode 0)');
  assert.equal(evalObjectIntEvent({...base, delay: 20}, 10), 10, 'inside delay returns from');
  assert.equal(evalObjectIntEvent({...base, delay: 20}, 70), 60, 't = elapsed - delay');
  assert.equal(
    evalObjectIntEvent({...base, easing: 1}, 50),
    35,
    'ease-in quadratic: 10 + 100*50^2/100^2',
  );
  assert.equal(evalObjectIntEvent({...base, easing: 2}, 50), 85, 'ease-out: 110 - 100*50^2/100^2');
  assert.equal(
    evalObjectIntEvent({...base, easing: 7}, 50),
    undefined,
    'unknown easing exits (0x5d3e34)',
  );
  assert.equal(
    evalObjectIntEvent({...base, mode: 1}, 250),
    60,
    'loop wraps by signed remainder (0x5d3d8c)',
  );
  assert.equal(
    evalObjectIntEvent({...base, mode: 2}, 150),
    60,
    'turn reflects in the second period (0x5d3d97)',
  );
  assert.equal(
    evalObjectIntEvent({...base, mode: 2}, 250),
    60,
    'turn reflects back in the third period',
  );
});

test('offset rep properties (54/63/110) and clear/resize via 0x55d9f0 forms', async () => {
  const state = makeState();
  const front = seed(state, FRONT, 5, {positionOffsets: {x: [1, 2, 3], y: [4, 5], z: [6]}});
  const xRep = (idx, value) => siglusProperty(state, [FRONT, 2, -1, 5, 54, -1, idx], value);
  const yRep = (idx, value) => siglusProperty(state, [FRONT, 2, -1, 5, 63, -1, idx], value);
  const zRep = (idx, value) => siglusProperty(state, [FRONT, 2, -1, 5, 110, -1, idx], value);
  assert.equal(xRep(1), 2);
  assert.equal(xRep(1, 99), 99);
  assert.equal(xRep(9), 0, 'OOB rep read is 0');
  assert.equal(xRep(9, 5), 0, 'OOB rep write stores nothing');
  assert.equal(yRep(0, -4), -4);
  assert.equal(zRep(0), 6);
  // x_rep.clear (54 op8): inclusive range fill, end defaults to last.
  assert.equal(await cmd(state, FRONT, 5, [54, 8], 0, 1, 7), 0);
  assert.deepEqual(front.positionOffsets.x, [7, 7, 3]);
  assert.equal(await cmd(state, FRONT, 5, [63, 8], 1), 0);
  assert.deepEqual(front.positionOffsets.y, [-4, 0], 'clear defaults fill 0');
  // x_rep.resize (54 op2) truncates values.
  assert.equal(await cmd(state, FRONT, 5, [54, 2], 2), 0);
  assert.deepEqual(front.positionOffsets.x, [7, 7]);
});

test('x_rep_eve/y_rep_eve (112/113): resize, slot set/check/end, OOB slots', async () => {
  const state = makeState();
  const front = seed(state, FRONT, 5, {positionOffsets: {x: [10, 20], y: [30]}});
  const eve = (command, member, ...rest) =>
    siglusObjectCommand(state, {
      path: [FRONT, 2, -1, 5, command, ...member],
      args: rest,
      named: [],
      scene: 't',
    });
  assert.equal(await eve(112, [1], 2), 0, 'x_rep_eve.resize(2)');
  assert.equal(front.offsetEventCounts.x, 2);
  assert.equal(await eve(112, [-1, 1, 0], 77, 100000, 0, 0), 0);
  assert.equal(front.positionOffsets.x[1], 77, 'slot set writes the rep target');
  assert.equal(front.offsetEvents.x.get(1).from, 20, 'from defaults to the current offset');
  assert.equal(await eve(112, [-1, 1, 5]), 1, 'check reports the running eve');
  assert.equal(await eve(112, [-1, 9, 0], 1, 1000, 0, 0), 0, 'slot beyond resized count no-ops');
  assert.equal(front.offsetEvents.x.has(9), false);
  assert.equal(await eve(112, [-1, 1, 3]), 0, 'end deletes the slot eve');
  assert.equal(front.offsetEvents.x.has(1), false);
  assert.equal(front.positionOffsets.x[1], 77, 'end preserves the rep value');
  // y_rep_eve loop form stores an infinite offset event.
  assert.equal(await eve(113, [1], 1), 0);
  assert.equal(await eve(113, [-1, 0, 1], 30, 90, 1000, 0, 0), 0);
  assert.equal(front.offsetEvents.y.get(0).time.iterations, Infinity);
  assert.equal(front.positionOffsets.y[0], 30, 'loop does not overwrite the rep base');
});

test('z_rep_eve (114) resize shrink destroys stale slot events', async () => {
  const state = makeState();
  const front = seed(state, FRONT, 5, {positionOffsets: {z: [3, 4]}});
  const eve = (member, ...args) =>
    siglusObjectCommand(state, {
      path: [FRONT, 2, -1, 5, 114, ...member],
      args,
      named: [],
      scene: 't',
    });
  assert.equal(await eve([1], 2), 0);
  assert.equal(await eve([-1, 1, 0], 88, 100000, 0, 0), 0);
  assert.equal(front.positionOffsets.z[1], 88);
  assert.equal(await eve([-1, 1, 5]), 1);
  // Vector shrink via 0x561640 destroys trailing elements incl. eve structs.
  assert.equal(await eve([1], 1), 0);
  assert.equal(await eve([1], 2), 0);
  assert.equal(await eve([-1, 1, 5]), 0, 'regrown slot has no stale event');
  assert.equal(front.intEvents.has('z_rep:1'), false);
  // The rep-vector resize (110 op2) truncates the same native vector.
  assert.equal(await eve([-1, 1, 0], 55, 100000, 0, 0), 0);
  assert.equal(await cmd(state, FRONT, 5, [110, 2], 1), 0);
  assert.equal(await eve([1], 2), 0);
  assert.equal(await eve([-1, 1, 5]), 0, 'rep resize also destroys the slot eve');
});

test('init (35) drops only its receiver slot; free (36) resets resources only', async () => {
  const state = makeState();
  const frame = {width: 4, height: 4, x: 0, y: 0, centerX: 0, centerY: 0};
  const front = seed(state, FRONT, 5, {
    type: 3,
    name: 'spr',
    frames: [frame],
    x: 40,
    y: 50,
    visible: true,
    pattern: 2,
    children: new Map([[0, {...emptyDrawObject(), name: 'kid'}]]),
    text: {
      value: 'hi',
      font: 'F',
      bold: true,
      shadow: 2,
      size: 30,
      spaceX: 4,
      spaceY: 5,
      maxChars: 9,
      color: 1,
      shadowColor: 2,
      outlineColor: 3,
      shadowMode: 4,
    },
    number: {value: 42, ketaMax: 3, dispZero: 1, dispSign: 0, tumeruSign: 0, spaceMod: 0, space: 1},
  });
  const back = seed(state, BACK, 5, {name: 'back-spr', x: 1});
  state.frameActions.set('38.2.-1.5.114', {path: [38, 2, -1, 5, 114]});
  assert.equal(await cmd(state, FRONT, 5, [36]), 0, 'free');
  assert.equal(state.objects[0].get(5), front, 'free keeps the slot object');
  assert.equal(front.type, 0, 'type +0x1ac cleared (0x5f5120)');
  assert.equal(front.name, '');
  assert.deepEqual(front.frames, []);
  assert.equal(front.text.value, '');
  assert.equal(front.text.size, 12, 'moji size reset (0x5f5131)');
  assert.equal(front.text.font, 'F', 'font fields preserved');
  assert.equal(front.text.shadowMode, -1);
  assert.equal(front.number.value, 0);
  assert.deepEqual(
    [front.x, front.y, front.visible, front.pattern],
    [40, 50, true, 2],
    'transform preserved',
  );
  assert.equal(front.children.get(0).name, 'kid', 'children preserved');
  assert.ok(state.frameActions.has('38.2.-1.5.114'), 'free never touches frame actions');
  assert.equal(back.name, 'back-spr', 'back receiver untouched by front free');
  assert.equal(await cmd(state, FRONT, 5, [35]), 0, 'init');
  assert.equal(state.objects[0].has(5), false, 'init (0x5f5010) drops the slot');
  assert.equal(state.frameActions.has('38.2.-1.5.114'), false, 'init clears frame actions');
  assert.equal(state.objects[1].get(5), back);
});

test('init_param (37) restores PE defaults, preserves resources, per receiver', async () => {
  const state = makeState();
  const frame = {width: 4, height: 4, x: 0, y: 0, centerX: 0, centerY: 0};
  const movie = {playing: false};
  const front = seed(state, FRONT, 5, {
    type: 2,
    name: 'spr',
    frames: [frame],
    x: 10,
    y: 20,
    z: 30,
    visible: true,
    pattern: 3,
    layer: 9,
    order: 8,
    world: 4,
    scale: [500, 2000],
    scaleZ: 42,
    rotateX: 1,
    rotateY: 2,
    rotateZ: 3,
    center: [1, 2],
    centerZ: 3,
    centerRep: [4, 5],
    centerRepZ: 6,
    transparency: 12,
    colorProps: {mono: 9, colorRate: 8},
    clip: [1, 1, 2, 3, 4],
    sourceClipEnabled: true,
    sourceClipBounds: [1, 2, 3, 4],
    mask: 5,
    tonecurveNo: 2,
    lightNo: 1,
    blend: 3,
    fogUse: true,
    culling: true,
    alphaTest3d: false,
    alphaBlend3d: false,
    clickDisable: true,
    childSortType: 1,
    positionOffsets: {x: [1]},
    trOffsets: [1],
    flags: [7, 8],
    gan: {file: 'a.gan'},
    renderFlags: 1,
    wipeErase: true,
    wipeCopy: true,
    movie,
    text: {value: 'hi', size: 20, bold: false, shadow: 0},
    intEvents: new Map([['ch:51', {mode: 0}]]),
  });
  const back = seed(state, BACK, 5, {name: 'back', visible: true, x: 99, transparency: 3});
  state.frameActions.set('38.2.-1.5.114', {path: [38, 2, -1, 5, 114]});
  assert.equal(await cmd(state, FRONT, 5, [37]), 0);
  // Defaults equal the immediates pinned from 0x5f5730 above.
  assert.equal(front.visible, false);
  assert.equal(front.pattern, 0);
  assert.equal(front.order, 0);
  assert.equal(front.layer, 0);
  assert.equal(prop(state, FRONT, 5, 44), -1, 'world -1');
  assert.deepEqual([front.x, front.y, front.z], [0, 0, 0]);
  assert.equal(prop(state, FRONT, 5, 12), 1000, 'scale_x 1000');
  assert.equal(prop(state, FRONT, 5, 14), 1000, 'scale_z 1000');
  assert.equal(prop(state, FRONT, 5, 15), 0, 'rotate_x 0');
  assert.equal(prop(state, FRONT, 5, 6), 0, 'center_x 0');
  assert.equal(prop(state, FRONT, 5, 9), 0, 'center_rep_x 0');
  assert.equal(prop(state, FRONT, 5, 27), 255, 'transparency 255');
  assert.equal(prop(state, FRONT, 5, 28), 0, 'mono 0');
  assert.equal(prop(state, FRONT, 5, 19), 0, 'clip_left 0');
  assert.equal(prop(state, FRONT, 5, 149), 0, 'source_clip_use 0');
  assert.equal(prop(state, FRONT, 5, 145), -1, 'mask -1');
  assert.equal(prop(state, FRONT, 5, 109), -1, 'tonecurve -1');
  assert.equal(prop(state, FRONT, 5, 168), -1, 'light_no -1');
  assert.equal(prop(state, FRONT, 5, 147), 1, 'alpha_test 1');
  assert.equal(prop(state, FRONT, 5, 148), 1, 'alpha_blend 1');
  assert.equal(prop(state, FRONT, 5, 46), 0, 'blend 0');
  assert.equal(front.fogUse, false);
  assert.equal(front.culling, false);
  assert.equal(front.clickDisable, false);
  assert.equal(front.childSortType, 0);
  assert.equal(front.positionOffsets, undefined);
  assert.equal(front.trOffsets, undefined);
  assert.deepEqual(front.flags, [0, 0], 'f[] zero-filled, size preserved (0x560c70)');
  assert.equal(front.gan, undefined);
  assert.equal(front.renderFlags, undefined);
  assert.equal(front.intEvents.size, 0);
  assert.equal(front.opacity, undefined);
  assert.equal(state.frameActions.has('38.2.-1.5.114'), false, 'frame actions cleared (0x5cfff0)');
  // Resources survive init_param.
  assert.equal(front.type, 2);
  assert.equal(front.name, 'spr');
  assert.equal(front.frames[0], frame);
  assert.equal(front.text.value, 'hi');
  assert.equal(front.movie, movie);
  assert.equal(front.wipeErase, true);
  assert.equal(front.wipeCopy, true);
  // Back receiver untouched.
  assert.deepEqual([back.x, back.visible, back.transparency], [99, true, 3]);
});

test('copy (41): deep-enough clone across receivers; self-copy resets (0x55ba3f order)', async () => {
  const state = makeState();
  const source = seed(state, FRONT, 5, {
    name: 'spr',
    x: 10,
    center: [3, 4],
    colorProps: {mono: 9},
    trOffsets: [100, 200],
    positionOffsets: {x: [1, 2]},
    intEvents: new Map([
      [
        'ch:51',
        {
          mode: 0,
          from: 0,
          target: 5,
          duration: 100000,
          delay: 0,
          easing: 0,
          started: 0,
          endAt: 100000,
        },
      ],
    ]),
    children: new Map([[0, {...emptyDrawObject(), name: 'kid', x: 1}]]),
  });
  const target = seed(state, BACK, 5, {name: 'old-back'});
  const copyPath = [FRONT, 2, -1, 5];
  assert.equal(
    await siglusObjectCommand(state, {
      path: [BACK, 2, -1, 5, 41],
      args: [copyPath],
      named: [],
      scene: 't',
    }),
    0,
  );
  const copied = state.objects[1].get(5);
  assert.notEqual(copied, source);
  assert.equal(copied.name, 'spr');
  assert.deepEqual(copied.center, [3, 4]);
  copied.center = [9, 9];
  copied.colorProps.mono = 1;
  copied.trOffsets.push(300);
  copied.positionOffsets.x.push(3);
  copied.children.get(0).x = 99;
  copied.intEvents.get('ch:51').target = 999;
  assert.deepEqual(source.center, [3, 4], 'source center unaffected');
  assert.equal(source.colorProps.mono, 9);
  assert.deepEqual(source.trOffsets, [100, 200]);
  assert.deepEqual(source.positionOffsets.x, [1, 2]);
  assert.equal(source.children.get(0).x, 1);
  assert.equal(source.intEvents.get('ch:51').target, 5, 'copied eve structs are independent');
  assert.equal(target.name, 'old-back', 'replaced target object is detached');
  // Native order at 0x55ba3b: init(1) the target BEFORE resolving the
  // source, so a self-copy copies the just-reset empty object.
  seed(state, BACK, 7, {name: 'self', x: 42});
  assert.equal(
    await siglusObjectCommand(state, {
      path: [BACK, 2, -1, 7, 41],
      args: [[BACK, 2, -1, 7]],
      named: [],
      scene: 't',
    }),
    0,
  );
  assert.equal(state.objects[1].has(7), false, 'self-copy leaves the reset-empty slot');
  // Unresolvable source leaves the init-reset target empty (sev2 at 0x55ba62).
  seed(state, FRONT, 8, {name: 'victim'});
  assert.equal(await cmd(state, FRONT, 8, [41], [FRONT, 2, -1, 12345]), 0);
  assert.equal(state.objects[0].has(8), false);
});

test('child (93) addressing keeps front/back children independent', async () => {
  const state = makeState();
  const frontParent = seed(state, FRONT, 5, {
    children: new Map([[0, {...emptyDrawObject(), name: 'fkid', x: 1, visible: true}]]),
  });
  const backParent = seed(state, BACK, 5, {
    children: new Map([[0, {...emptyDrawObject(), name: 'bkid', x: 2, visible: false}]]),
  });
  const childProp = (root, property, value) =>
    siglusProperty(state, [root, 2, -1, 5, 93, -1, 0, property], value);
  assert.equal(childProp(FRONT, 3), 1);
  assert.equal(childProp(BACK, 3), 2);
  assert.equal(childProp(FRONT, 3, 50), 50);
  assert.equal(backParent.children.get(0).x, 2, 'back child unaffected');
  assert.equal(childProp(FRONT, 0, 0), 0);
  assert.equal(backParent.children.get(0).visible, false);
  assert.equal(frontParent.children.get(0).visible, false);
  // Missing parent: reads 0, writes nothing, get_file_name returns ''.
  assert.equal(childProp(FRONT, 3), 50);
  const missing = siglusProperty(state, [FRONT, 2, -1, 99, 93, -1, 0, 3], 5);
  assert.equal(missing, 5, 'missing-parent write echoes the value but stores nothing');
  assert.equal(state.objects[0].has(99), false);
  assert.equal(
    await siglusObjectCommand(state, {
      path: [FRONT, 2, -1, 99, 93, -1, 0, 62],
      args: [],
      named: [],
      scene: 't',
    }),
    '',
  );
});

test('plain-object receivers drive both extractors (prototype .call compatibility)', async () => {
  const page = new Map();
  const dirty = [];
  const receiver = {
    objectAddress: () => ({page, index: 2}),
    markObjectsDirty: (path, moved) => dirty.push({path, moved}),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    game: {config: new Map(), saveKey: 'plain', pack: {propertyNames: []}},
    display: {},
  };
  const command = (id, ...args) =>
    SiglusPlayer.prototype.objectCommand.call(receiver, {
      path: [37, 2, -1, 1, id],
      args,
      named: [],
    });
  assert.equal(await command(158, 512, 300, 7), 0);
  assert.deepEqual(page.get(1).center, [512, 300]);
  assert.equal(page.get(1).centerZ, 7);
  assert.equal(await command(160, 4, 1, 2, 3, 4), 0);
  assert.deepEqual(page.get(1).clip, [1, 1, 2, 3, 4]);
  const visible = (v) => SiglusPlayer.prototype.property.call(receiver, [37, 2, -1, 1, 0], v);
  page.get(1).visible = true;
  const dirtyBefore = dirty.length;
  assert.equal(visible(1), 1);
  assert.equal(dirty.length, dirtyBefore, 'no-op visible write adds no dirty entry');
  assert.equal(visible(0), 0);
  assert.equal(dirty.length, dirtyBefore + 1, 'visible toggle dirties once');
});

test('extracted object helpers are re-exported from player.js', () => {
  const anchors = {};
  const object = {
    ...emptyDrawObject(),
    colorProps: {mono: 1},
    intEvents: new Map([
      [
        'ch:51',
        {mode: 0, from: 0, target: 10, duration: 10, delay: 0, easing: 0, started: 0, endAt: 10},
      ],
    ]),
  };
  const copied = copySiglusDrawObject(anchors, object);
  copied.intEvents.get('ch:51').target = 99;
  assert.equal(object.intEvents.get('ch:51').target, 10, 'copy deep-copies eve structs (0x5f9b80)');
  // Prune boundary: elapsed == duration + delay prunes (0x5d3d40 mode-0 gate).
  const stale = {
    ...emptyDrawObject(),
    intEvents: new Map([
      [
        'ch:51',
        {
          mode: 0,
          from: 0,
          target: 1,
          duration: 100,
          delay: 20,
          easing: 0,
          started: 0,
          endAt: 120,
          anchored: true,
        },
      ],
      [
        'ch:64',
        {
          mode: 1,
          from: 0,
          target: 1,
          duration: 100,
          delay: 0,
          easing: 0,
          started: 0,
          endAt: Infinity,
          anchored: true,
        },
      ],
    ]),
  };
  pruneExpiredSiglusObjectEvents({}, stale, 119);
  assert.ok(stale.intEvents.has('ch:51'), 'not yet expired at 119');
  pruneExpiredSiglusObjectEvents({}, stale, 120);
  assert.equal(stale.intEvents.has('ch:51'), false, 'expired at exactly duration+delay');
  assert.ok(stale.intEvents.has('ch:64'), 'loop events never prune');
  const state = makeState();
  assert.equal(typeof siglusRunObjectIntEvent, 'function');
  assert.equal(
    evalObjectIntEvent(
      {mode: 0, from: 0, target: 10, duration: 100, delay: 0, easing: 0, started: 0, endAt: 100},
      25,
    ),
    2,
  );
  assert.ok(state.objects[0] instanceof Map);
});
