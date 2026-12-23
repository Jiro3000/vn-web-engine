import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {siglusObjectCommand} from '../dist/engines/siglus/object-commands.js';
import {
  layoutObjectText,
  siglusGetObjectButtonActionNo,
  siglusGetObjectButtonGroupNo,
  siglusGetObjectButtonNo,
  siglusGetObjectButtonSeNo,
  siglusLoadObjectGan,
  siglusObjectMovieActive,
  siglusObjectMovieTime,
  siglusSetObjectButton,
  siglusSetObjectMovieAutoFree,
  siglusSetObjectString,
  siglusSetObjectStringParam,
  siglusSetObjectWeatherParams,
  siglusStartObjectGan,
  visitSiglusMovieObjects,
} from '../dist/engines/siglus/object-media-commands.js';
import {emptyDrawObject, objectGanElapsed} from '../dist/engines/siglus/object-events.js';
import {weatherParticle} from '../dist/engines/siglus/weather.js';
import {
  createSiglusHangingIndentState,
  splitSiglusEmojiTokens,
  stepSiglusHangingIndent,
} from '../dist/engines/siglus/text-layout.js';

// PE-pinned contracts for stage.object media/interactive commands on Anemoi
// SiglusEngine.exe 1.1.141.3 (SHA-256 checked before any PE read; the binary
// is never executed). Dispatcher 0x5593a0 reaches table 0x55ca08 through
// `cmp [ecx],0xc1 / ja` at 0x559468 and `jmp [4*edx+0x55ca08]` at 0x559476,
// after the signed 0x1000000/0x1000001 GAN detour at 0x559456..0x55c994.
// Runtime fixtures are authored independently of game files and interleave
// the two native stage receivers (back root 37 -> objects[1], front root
// 38 -> objects[0]).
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
  const byte = (va) => bytes[offset(va, 1)];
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
  return {u32, byte, operand, bodyHash};
}

// Dispatcher 0x5593a0 jump table 0x55ca08, media-relevant slots only.
const MEDIA_TABLE = new Map([
  [26, 0x55c583],
  [42, 0x55c39c],
  [60, 0x55c5d9],
  [61, 0x55c390],
  [95, 0x55c4ec],
  [96, 0x55c4fb],
  [97, 0x55c50a],
  [98, 0x55c49e],
  [99, 0x55bae7],
  [104, 0x55bbad],
  [118, 0x55c519],
  [119, 0x55c4b5],
  [120, 0x55b3ec],
  [121, 0x55b3ec],
  [122, 0x55b3ec],
  [123, 0x55c529],
  [124, 0x55c570],
  [125, 0x55c260],
  [126, 0x55c26c],
  [127, 0x55c2e7],
  [128, 0x55c2fb],
  [129, 0x55b03c],
  [130, 0x55bdc8],
  [131, 0x55bfda],
  [132, 0x55af3e],
  [133, 0x55bd36],
  [134, 0x55bd5d],
  [135, 0x55bb82],
  [136, 0x55bd4d],
  [137, 0x55c278],
  [138, 0x55c2ae],
  [142, 0x55c30b],
  [143, 0x55b3ec],
  [171, 0x55c31b],
  [172, 0x55c337],
  [175, 0x55c4c5],
  [176, 0x55c4dc],
  [177, 0x55b5d1],
  [178, 0x55c66f],
  [179, 0x55c6cb],
  [186, 0x55c83e],
  [187, 0x55c872],
  [188, 0x55c45b],
  [189, 0x55c46b],
  [190, 0x55c47e],
  [191, 0x55c48e],
]);

test(
  'Anemoi object-media jump table and GAN detour at 0x559456..0x55c994',
  {skip: optional},
  () => {
    const {operand, u32, byte} = openAnemoi();
    assert.equal(u32(0x559458), 0x1000000, 'load_gan selector imm at 0x559456');
    // `je 0x55c914` (load_gan) and `jg 0x55c934` (start_gan probe).
    assert.equal(0x559468 + (u32(0x559464) | 0), 0x55c914);
    assert.equal(0x559462 + (u32(0x55945e) | 0), 0x55c934);
    assert.equal(u32(0x55c93a), 0x1000001, 'start_gan selector imm at 0x55c934');
    assert.deepEqual([byte(0x55c93e), byte(0x55c93f)], [0x74, 0x54], 'je +0x54 -> 0x55c994');
    assert.equal(u32(0x55946a), 0xc1, 'unsigned table bound at 0x559468');
    const table = operand(0x559479, 0x55ca08);
    for (const [index, target] of MEDIA_TABLE) operand(table + index * 4, target);
  },
);

test('Anemoi button/GAN/movie leaves match the lifted PE bodies', {skip: optional}, () => {
  const {bodyHash} = openAnemoi();
  const leaves = [
    // Button reset 0x602380, set_button 0x602460, call 0x602490/0x602590,
    // group setter/getter 0x6024d0/0x602570, MWND-touch result 0x602670.
    [0x602380, 0xd5, '228da5830227af3d572d44b6813dca8ff0e4f2bfae63cac9701fef24358fcc90'],
    [0x602460, 0x28, '468eb73c8d1efe014ffe41880c33cfb63f3900668b43e3145cbd9ce1b6e57f16'],
    [0x602490, 0x3b, 'aec1567fce68f8b833d67d8534120825388f825ec1b63bce29d75e0d71f36a2e'],
    [0x6024d0, 0x99, '9e017bc448404899a148791c907c94242585501433547764a5e828fe5bf0df29'],
    [0x602570, 0x1b, 'd564fca59838707f470ec5e244def4926ae93d3b6c7f70acebf9de5284429c6f'],
    [0x602590, 0x3c, '6b3e48c697932e7c610019b1f8a64b08340f914b54fa8262754849db46b8cf1e'],
    [0x602670, 0x20f, '1ae1e0550f8ff5ba13ab89a8c4174c91e3e4660c5949ae7185573e61046f3759'],
    // GAN clear 0x691ea0, load 0x6922a0, start 0x6923b0, clock tick 0x6923e0.
    [0x691ea0, 0xa7, '3a14ee43a9e82b28be11cd8749b03727a1b145ebd19869e425b4a4ac7c3e0f77'],
    [0x6922a0, 0x100, '633a8796002aa55911c874c9f7fc21bfcf7ee1d724e499667c6ddcd8c002514d'],
    [0x6923b0, 0x28, '484854843223f1b39d8013999b269e2f4afeabb7d36185156316c262af07c029'],
    [0x6923e0, 0xf5, 'f98965f71a39bf6ae14e92a0352aa2253b97ee58fcf6499f59905339a775ee3c'],
    // Movie check 0x6036b0, wait pump 0x6036e0, object tick 0x5fb290.
    [0x6036b0, 0x24, '3a916cc37d5e04ad4cae350451f252fdffdbb646c697a2e5179e6f804afac95d'],
    [0x6036e0, 0x125, '49ddd9403c9c7a796924deaf09c78b7475b0f968539e4af43d0657306af45800'],
    [0x5fb290, 0x7fc, '01d63f0a779adc3b73b62eba4bda896ae8814927f961f054d6c57ef4eef05ca9'],
    // Text tokenizer leaf 0x5efd60 (bare #S -> 2, #C -> 4 at 0x5efdd9/0x5efdec).
    [0x5efd60, 0xb6, '6405a5835e22ccdb0b54cb3f1c672c9550a1ae51ae5905b5beebfb5c1a00309f'],
    // Emote slot leaf 0x6005a0.
    [0x6005a0, 0xae, '1747afd4b3af449689f6bc93f0c9cef207d9e6ce42e89c784d4b55c9c314f6fa'],
  ];
  for (const [va, size, hash] of leaves) {
    assert.equal(bodyHash(va, size), hash, 'leaf at 0x' + va.toString(16));
  }
});

test(
  'Anemoi media handler bodies (button state/seek/weather/text/number/emote)',
  {skip: optional},
  () => {
    const {bodyHash} = openAnemoi();
    const handlers = [
      [0x55c39c, 0x82, 'b52b01c86b3010ec23a94cec16104e3df0161885ab4899da3ae16b69c080d224'],
      [0x55c4ec, 0xf, '1b185c887f7d607b91604c475407c8bb6705d126033780fd936855b4b64eb298'],
      [0x55c4fb, 0xf, '11f27d466437109848fad7994e283ce1c7e51eb8c222a88645353a7f37e971ee'],
      [0x55c50a, 0xf, 'a44a23cb7dc3302fdad3b2e57a93f5e44548f015ce6421de7d52078c66080b12'],
      [0x55c519, 0x12, '40faa59319470909f1a03e1f5d0520cfad3da60578d0891f8010394cc12461b7'],
      [0x55c529, 0x41, 'd480ea5e2b911861ec27d39a3930f532ab12303ffc964b364cbf6555e15568ee'],
      [0x55c278, 0x36, 'e6a5d8db9a7832c01713c3a1eff3ebd81e27a6e62d4591e459c9eaa7f2213dd0'],
      [0x55c2ae, 0x39, '32c5b4fd7e4d701d8fea3ee5ca668f9fff9c1ba7190fa959c82aa5d9edff65e8'],
      [0x55c31b, 0x1c, '484e4922c92ecf95b6aaa5f74fbc4291df13e2c47bd807f2b32e8eb60809f3eb'],
      [0x55c337, 0x1a, 'b0f7874b81aaae435e497a6edf02795069e746dba31415a464eed6e5264880ce'],
      [0x55c2fb, 0x10, '967cd48fe6469f659a4cba5ed0d0fae5e0438172daa036770d3b3cedce114bd7'],
      [0x55c45b, 0x10, 'eafbf4922d6c1e493391c9e310372ab536c76071d49e191ccb901e339a2f2c0b'],
      [0x55c46b, 0x13, '29ef98b9b6e4a23078940804a2695f6e74340d46c32971de8d431943a603d988'],
      [0x55c47e, 0x10, 'c54c42051af82b7442210a1692ddfcee008b9c38fd029b9027f02459aa8ec530'],
      [0x55c48e, 0x10, 'dce19f27e84ea2bfc393e65561f4851ede5498b261e73359c7228260f0cb0a5e'],
      [0x55bdc8, 0x212, '62e73c30d0bef3ee4cec448f8e3d2bb8610806c9afd0f59238a223260c2ea8ed'],
      [0x55bfda, 0x285, '13e44dfbca87fc536fdec559c232fca5d0762dec9b845f44955c332d4e4b023c'],
      [0x55bae7, 0x9b, 'a8a6cbabdff30f16936770a74720adad2bb59b3102c146dac05f20d96e0e6291'],
      [0x55bbad, 0x189, 'fbc078d70629aca87334dafe338654982028bfc4f67a016118069c0b1e652b85'],
      [0x55bd36, 0x17, '998c33936c0070349ab823d564c94a44d90a0ac5595bb3f942de1439aac0b631'],
      [0x55bd4d, 0x10, '0605ca1b71e17343c36986da4a5d28f58d288668cc6c7d62ce392f5f60376541'],
      [0x55bd5d, 0x6b, '2668890cc31c6b1d370435893a848efd7d33302a38017c25ba99d1ce817c57b7'],
      [0x55b5d1, 0x186, '31e56e33f62ad4a5faf4bb899e95a74529efe6a4eccf400dee1f6548185a4b19'],
    ];
    for (const [va, size, hash] of handlers) {
      assert.equal(bodyHash(va, size), hash, 'handler at 0x' + va.toString(16));
    }
  },
);

test(
  'Anemoi media immediates: state codes, reset defaults, bounds, displacements',
  {skip: optional},
  () => {
    const {u32, byte} = openAnemoi();
    // set_button_state stores at +0x34c: 95 -> 0 (0x55c4f2), 96 -> 3
    // (0x55c501), 97 -> 4 (0x55c510); getter reads the same dword (0x55c519).
    assert.equal(u32(0x55c4ec + 2), 0x34c);
    assert.equal(u32(0x55c4f2), 0);
    assert.equal(u32(0x55c501), 3);
    assert.equal(u32(0x55c510), 4);
    // Reset leaf 0x602380 defaults: action/se -1, push_keep/state/alpha 0.
    assert.equal(u32(0x6023ae + 6) | 0, -1, 'action_no +0x2bc');
    assert.equal(u32(0x6023b8 + 6) | 0, -1, 'se_no +0x2c0');
    assert.equal(u32(0x6023c2 + 6), 0, 'push_keep +0x348');
    assert.equal(u32(0x6023cc + 6), 0, 'button state +0x34c');
    assert.equal(u32(0x602412 + 6), 0, 'alpha_test +0x368');
    assert.equal(u32(0x602570 + 2), 0x344, 'group count gate at 0x602570');
    // Movie seek dword at +0x15f8 (0x55c284), idiv remainder (0x55c2cb),
    // auto_free setne at 0x55c344 storing byte +0x269 (0x55c349).
    assert.equal(u32(0x55c284 + 2), 0x15f8);
    assert.deepEqual([byte(0x55c2cb), byte(0x55c2cc)], [0xf7, 0xf9]);
    assert.deepEqual([byte(0x55c344), byte(0x55c345), byte(0x55c346)], [0x0f, 0x95, 0xc0]);
    assert.equal(u32(0x55c349), 0x269);
    // Weather named-id bounds are unsigned byte compares: type A 0xe at
    // 0x55be42, type B 0x13 at 0x55c067; type-4 gates at 0x55bf0b/0x55c16b.
    assert.equal(byte(0x55be44), 0x0e);
    assert.equal(byte(0x55c069), 0x13);
    assert.equal(u32(0x55bf0d), 0x1ac);
    assert.equal(byte(0x55bf11), 4);
    assert.equal(u32(0x55c16d), 0x1ac);
    assert.equal(byte(0x55c171), 4);
    // Text type-3 gates at 0x55bb03 (set_string) and 0x55bc28 (param).
    assert.equal(u32(0x55bb05), 0x1ac);
    assert.equal(byte(0x55bb09), 3);
    assert.equal(u32(0x55bc2a), 0x1ac);
    assert.equal(byte(0x55bc2e), 3);
    assert.equal(u32(0x55bcd8 + 2), 0x1d0, 'first set_string_param store');
    assert.equal(u32(0x55bd26 + 2), 0x1ec, 'last set_string_param store');
    // Emote slot leaf unsigned bound `cmp edi,7 / ja` at 0x6005d6.
    assert.deepEqual([byte(0x6005d6), byte(0x6005d8), byte(0x6005d9)], [0x83, 0x07, 0x77]);
    // GAN start leaf stores: sequence dword +0x28 (0x6923b6), playing word
    // +0x30 = 1 (0x6923c9).
    assert.equal(byte(0x6923b8), 0x28);
    assert.equal(byte(0x6923cc), 0x30);
    // Object tick child recursion at 0x5fba6d re-enters 0x5fb290.
    assert.equal(0x5fba72 + (u32(0x5fba6e) | 0), 0x5fb290);
  },
);

test(
  'Anemoi weather named tables, respawn and particle leaves match the PE',
  {skip: optional},
  () => {
    const {operand, u32, bodyHash} = openAnemoi();
    const typeA = [
      0x55be52, 0x55be5a, 0x55be68, 0x55be76, 0x55be81, 0x55be8c, 0x55be97, 0x55bea2, 0x55bead,
      0x55beb8, 0x55bec3, 0x55bece, 0x55bed9, 0x55bee4, 0x55beef,
    ];
    typeA.forEach((target, i) => operand(0x55cd10 + i * 4, target));
    const typeB = [
      0x55c077, 0x55c085, 0x55c093, 0x55c0a1, 0x55c0af, 0x55c0bd, 0x55c158, 0x55c0c5, 0x55c0d3,
      0x55c0e1, 0x55c0ec, 0x55c0f7, 0x55c102, 0x55c10d, 0x55c118, 0x55c123, 0x55c12e, 0x55c139,
      0x55c144, 0x55c14f,
    ];
    typeB.forEach((target, i) => operand(0x55cd4c + i * 4, target));
    assert.equal(u32(0x55cd4c + 6 * 4), 0x55c158, 'type B id 6 is the loop-continue case');
    assert.equal(
      bodyHash(0x6055c0, 0x35c),
      '919e8dde69c5a0f565c34636db113ba2528c3ef0f0eba941a9bbf04348eb8167',
    );
    assert.equal(
      bodyHash(0x605930, 0x4da),
      '01fcf6b1ec07159ebf9fc80ce4c93039048c950334ce2396b089b202cef79984',
    );
    assert.equal(
      bodyHash(0x605e10, 0x168),
      '1c4eb7467ddd63bb9a756ec6101632a07f09fdaebb0870f78e2ddb7eb8f25b38',
    );
    assert.equal(
      bodyHash(0x605f80, 0x1081),
      '1fc27728b692868083283f7dcec590f6aa8b41b3f1fa474608b5bdc3a51d4a6c',
    );
    // Fresh-block defaults: type B radial speed local `edi = 1000` at
    // 0x55bfe2; type A hold-cycle local `0xafc8` (45000) at 0x55be28.
    assert.equal(u32(0x55bfe3), 1000);
    assert.equal(u32(0x55be28 + 6), 0xafc8);
  },
);

// --- Runtime harness -------------------------------------------------------

function makeState() {
  const dirty = [];
  const numberGraphics = [];
  const page = [new Map(), new Map()];
  const state = {
    game: {
      config: new Map([
        ['BUTTON_ACTION.000', '"a"'],
        ['MWND.MOJI_COLOR', '11'],
        ['MWND.SHADOW_COLOR', '12'],
        ['MWND.FUCHI_COLOR', '13'],
      ]),
      saveKey: 'objmedia-test',
    },
    display: {
      buttonState: () => -1,
      numberGraphic: async (name, spec) => {
        numberGraphics.push([name, spec.value, spec.ketaMax]);
        return {width: 8, height: 8, x: 0, y: 0, centerX: 0, centerY: 0};
      },
      objectGraphic: async () => ({width: 32, height: 16, x: 0, y: 0, centerX: 0, centerY: 0}),
      graphicCutCount: async () => 4,
      rectangle: (width, height) => ({width, height, x: 0, y: 0, centerX: 0, centerY: 0}),
      numberedLooseGraphic: async () => undefined,
      savedThumbnail: async () => ({width: 1, height: 1, x: 0, y: 0, centerX: 0, centerY: 0}),
      openMovie: async () => ({playing: false, play() {}, pause() {}, close() {}}),
      offsetMessageButton: () => {},
      setMessageButtonProperty: () => 0,
      setObjectMaskOffset: () => 0,
      getObjectMaskOffset: () => 0,
    },
    objects: page,
    messageObjects: new Map(),
    messageFaces: new Map(),
    messageButtonOffsets: new Map(),
    objectMovies: new Set(),
    activeGroups: new Set([2]),
    decisions: new Map(),
    mwndBtnTouchEnabled: true,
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
    delay: async () => 0,
    markObjectsDirty: (path, moved) => dirty.push({path, moved}),
    dirty,
    numberGraphics,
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

const namedCmd = (state, root, id, tail, args, named) =>
  siglusObjectCommand(state, {path: [root, 2, -1, id, ...tail], args, named, scene: 't'});

function makeMovie(overrides = {}) {
  const calls = [];
  return {
    playing: false,
    active: true,
    duration: 1000,
    rawTime: 0,
    closed: false,
    calls,
    play() {
      calls.push(['play']);
      this.playing = true;
    },
    pause() {
      calls.push(['pause']);
      this.playing = false;
    },
    seek(t) {
      calls.push(['seek', t]);
      this.rawTime = t;
    },
    endLoop() {
      calls.push(['endLoop']);
    },
    close() {
      this.closed = true;
    },
    ...overrides,
  };
}

test('set_button group/action/se/state/call leaves per receiver (42/26/60/61/95-98/118-119/175-176/188-191)', async () => {
  const state = makeState();
  const front = seed(state, FRONT, 5, {visible: true});
  const back = seed(state, BACK, 5, {visible: true});
  assert.equal(await cmd(state, FRONT, 5, [42], 7, 2, 1, 9), 0);
  assert.equal(await cmd(state, BACK, 5, [42], 8, 3, 0, 4), 0);
  assert.equal(await cmd(state, FRONT, 5, [188]), 7);
  assert.equal(await cmd(state, BACK, 5, [188]), 8);
  assert.equal(await cmd(state, FRONT, 5, [189]), 2);
  assert.equal(await cmd(state, BACK, 5, [189]), 3);
  assert.equal(await cmd(state, FRONT, 5, [190]), 1);
  assert.equal(await cmd(state, FRONT, 5, [191]), 9);
  assert.equal(await cmd(state, BACK, 5, [191]), 4);
  // Short 2-arg form zeroes action/se (0x55c39c), not the -1 reset defaults.
  assert.equal(await cmd(state, FRONT, 5, [42], 7, 2), 0);
  assert.equal(siglusGetObjectButtonActionNo(front), 0);
  assert.equal(siglusGetObjectButtonSeNo(front), 0);
  // Negative group clears the count in 0x6024d0 (js at 0x6024f4) -> -1.
  siglusSetObjectButton(front, [7, -2, 0, 0], [], false);
  assert.equal(siglusGetObjectButtonGroupNo(front), -1);
  assert.deepEqual([siglusGetObjectButtonNo(front), front.button.group], [7, -2]);
  assert.equal(back.button.group, 3, 'back receiver independent');
  // State stores 0/3/4 at +0x34c (0x55c4ec/0x55c4fb/0x55c50a), read at 0x55c519.
  assert.equal(await cmd(state, FRONT, 5, [96]), 0);
  assert.equal(await cmd(state, FRONT, 5, [118]), 3, 'select code 3');
  assert.equal(await cmd(state, FRONT, 5, [97]), 0);
  assert.equal(await cmd(state, FRONT, 5, [118]), 4, 'disable code 4');
  assert.equal(front.disabled, true);
  assert.equal(await cmd(state, FRONT, 5, [95]), 0);
  assert.equal(await cmd(state, FRONT, 5, [118]), 0, 'normal code 0');
  assert.equal(front.disabled, false);
  // push_keep/alpha_test raw dword round-trips (98/175, getters 119/176).
  siglusSetObjectButton(front, [7, 2, 0, 0], [], false);
  assert.equal(await cmd(state, FRONT, 5, [98], -3.7), 0);
  assert.equal(await cmd(state, FRONT, 5, [119]), -3, 'push_keep truncates at +0x348');
  assert.equal(await cmd(state, FRONT, 5, [175], 2), 0);
  assert.equal(await cmd(state, FRONT, 5, [176]), 2, 'alpha_test at +0x368');
  // Call set/clear and full reset (26/60/61 -> 0x602490/0x602590/0x602380).
  assert.equal(await cmd(state, FRONT, 5, [26], 'on_btn'), 0);
  assert.deepEqual(front.buttonCall, {scene: 't', command: 'on_btn'});
  assert.equal(await cmd(state, FRONT, 5, [26], ''), 0);
  assert.equal(front.buttonCall, undefined, 'empty command clears the call');
  assert.equal(await cmd(state, FRONT, 5, [26], 'go'), 0);
  assert.equal(await cmd(state, FRONT, 5, [60]), 0);
  assert.equal(front.buttonCall, undefined);
  assert.equal(await cmd(state, FRONT, 5, [61]), 0);
  assert.equal(front.button, undefined);
  assert.equal(siglusGetObjectButtonActionNo(front), -1, 'reset action default -1 (0x602380)');
  assert.equal(siglusGetObjectButtonSeNo(front), -1, 'reset se default -1');
  assert.equal(await cmd(state, FRONT, 5, [118]), 0);
  assert.equal(back.button.id, 8, 'back receiver untouched by front reset');
});

test('button hit/result boundaries: count-edge action, select before touch gate (123/124)', async () => {
  const state = makeState();
  const object = seed(state, FRONT, 5, {
    visible: true,
    button: {id: 7, group: 2, groupNo: 2, actionNo: 0, seNo: 0},
  });
  state.display.buttonState = (group, pressed) => (pressed ? 7 : -1);
  assert.equal(await cmd(state, FRONT, 5, [123]), 2, 'pressed hit');
  assert.equal(await cmd(state, FRONT, 5, [124]), 2, 'pressed result via rect fallback');
  state.display.buttonState = (group, pressed) => (pressed ? -1 : 7);
  assert.equal(await cmd(state, FRONT, 5, [123]), 1, 'hover hit');
  // Exactly at the BUTTON_ACTION count (1) the signed `jle` at 0x55c548 /
  // 0x602696 rejects before any hover test.
  object.button.actionNo = 1;
  assert.equal(await cmd(state, FRONT, 5, [123]), 0, 'action_no == count is out of range');
  assert.equal(await cmd(state, FRONT, 5, [124]), 0);
  object.button.actionNo = 0;
  // Select (state 3 at 0x6027fd) precedes the touch gate byte at 0x602810.
  assert.equal(await cmd(state, FRONT, 5, [96]), 0);
  state.mwndBtnTouchEnabled = false;
  assert.equal(await cmd(state, FRONT, 5, [124]), 3, 'select wins over touch-off');
  assert.equal(await cmd(state, FRONT, 5, [97]), 0);
  assert.equal(await cmd(state, FRONT, 5, [124]), 4, 'disable wins over touch-off');
  assert.equal(await cmd(state, FRONT, 5, [95]), 0);
  assert.equal(await cmd(state, FRONT, 5, [124]), 0, 'touch gate returns 0 (0x602810)');
  state.mwndBtnTouchEnabled = true;
  state.decisions.set(2, 7);
  assert.equal(await cmd(state, FRONT, 5, [124]), 2, 'decided +0x134 -> 2 (0x602833)');
});

test('GAN load/start/stop leaves and the elapsed clock (0x1000000/0x1000001)', async () => {
  const state = makeState();
  const front = seed(state, FRONT, 5, {name: 'base'});
  seed(state, BACK, 5, {name: 'back-base'});
  assert.equal(await cmd(state, FRONT, 5, [0x1000000], 'anim'), 0);
  assert.deepEqual(front.gan, {file: 'anim'});
  assert.equal(await cmd(state, FRONT, 5, [0x1000001], 2.9, 1), 0);
  assert.equal(front.gan.file, 'anim');
  assert.equal(front.gan.sequence, 2, 'sequence dword store at 0x6923b6');
  assert.equal(front.gan.loop, true, 'loop byte arg at 0x6923bf');
  assert.equal(typeof front.gan.started, 'number');
  // Stop is load_gan(''): dispatcher clears via 0x691ea0 first, and the
  // empty-length early-out at 0x6922d3 leaves the slot stopped.
  assert.equal(await cmd(state, FRONT, 5, [0x1000000], ''), 0);
  assert.equal(front.gan.file, '');
  assert.equal(front.gan.sequence, undefined, 'sequence cleared on stop');
  assert.equal(front.gan.loop, undefined);
  assert.equal(front.gan.started, undefined);
  // Start with no loaded file falls back to the object name; loop arg 0/1.
  assert.equal(await cmd(state, FRONT, 5, [0x1000001], 0, 0), 0);
  assert.equal(front.gan.file, 'base');
  assert.equal(front.gan.loop, false, 'explicit 0 loop stays false');
  assert.equal(await cmd(state, FRONT, 5, [0x1000001], 3), 0);
  assert.equal(front.gan.loop, false, 'missing loop arg defaults false (0x55c994)');
  assert.equal(state.objects[1].get(5).gan, undefined, 'back GAN untouched');
  // Elapsed clock: banked elapsed plus wall time since start, floored at 0.
  assert.equal(objectGanElapsed({file: 'a', elapsed: 40}, 5000), 40);
  assert.equal(objectGanElapsed({file: 'a', elapsed: 40, started: 1000}, 900), 40);
  assert.equal(objectGanElapsed({file: 'a', elapsed: 40, started: 1000}, 1250), 290);
});

test('movie leaves: pause/resume/seek/time/auto-free/end-loop (125-128/137-138/142/171-172)', async () => {
  const state = makeState();
  const movie = makeMovie({duration: 1000, rawTime: 2500});
  const front = seed(state, FRONT, 5, {type: 9, movie});
  seed(state, BACK, 5, {type: 9});
  assert.equal(siglusObjectMovieActive(front), 1, 'check_movie 0x6036b0');
  assert.equal(siglusObjectMovieTime(front), 500, 'idiv remainder at 0x55c2cb');
  movie.rawTime = -250;
  assert.equal(siglusObjectMovieTime(front), -250, 'signed remainder keeps dividend sign');
  movie.duration = 0;
  assert.equal(siglusObjectMovieTime(front), 0, 'duration <= 0 -> 0 (0x55c2c2 jle)');
  movie.duration = 1000;
  assert.equal(await cmd(state, FRONT, 5, [125]), 0);
  assert.equal(await cmd(state, FRONT, 5, [126]), 0);
  assert.equal(await cmd(state, FRONT, 5, [137], 300.9), 0);
  assert.deepEqual(
    movie.calls,
    [['pause'], ['play'], ['seek', 300]],
    'pause/resume bytes +0x26b, seek dword trunc at 0x55c284',
  );
  // auto_free is the `setne` byte at +0x269 (0x55c344): any nonzero counts.
  assert.equal(await cmd(state, FRONT, 5, [172], 2), 0);
  assert.equal(front.movieMeta.autoFree, true);
  assert.equal(await cmd(state, FRONT, 5, [172], 0), 0);
  assert.equal(front.movieMeta.autoFree, false);
  siglusSetObjectMovieAutoFree(front, [-1]);
  assert.equal(front.movieMeta.autoFree, true, 'negative is nonzero for setne');
  front.movieMeta.loop = true;
  assert.equal(await cmd(state, FRONT, 5, [171]), 0);
  assert.deepEqual(movie.calls.at(-1), ['endLoop'], 'loop byte +0x110 cleared at 0x55c32b');
  assert.equal(front.movieMeta.loop, false);
  // Movie-less objects are handled no-ops for the flag leaves.
  const bare = seed(state, FRONT, 6, {type: 2});
  assert.equal(await cmd(state, FRONT, 6, [125]), 0);
  assert.equal(await cmd(state, FRONT, 6, [137], 10), 0);
  assert.equal(siglusObjectMovieActive(bare), 0);
  // Wait (128) on a finished auto-free movie drops the slot (0x6036e0 path).
  const waiting = makeMovie({playing: false});
  const timed = seed(state, FRONT, 7, {type: 9, movie: waiting});
  timed.movieMeta = {loop: false, autoFree: true, readyOnly: false};
  state.objects[0].set(7, timed);
  assert.equal(await cmd(state, FRONT, 7, [128]), 0);
  assert.equal(state.objects[0].has(7), false, 'auto_free wait drops the slot');
  const kept = seed(state, FRONT, 8, {type: 9, movie: makeMovie()});
  kept.movieMeta = {loop: false, autoFree: false, readyOnly: false};
  assert.equal(await cmd(state, FRONT, 8, [142]), 0);
  assert.equal(state.objects[0].get(8), kept, 'non-auto_free wait keeps the slot');
});

test('movie child advance visits children after parents with the same leaves (0x5fba6d)', () => {
  const parentMovie = makeMovie();
  const childMovie = makeMovie();
  const systemMovie = makeMovie();
  const child = {...emptyDrawObject(), name: 'kid', movie: childMovie};
  const parent = {
    ...emptyDrawObject(),
    name: 'parent',
    movie: parentMovie,
    children: new Map([[0, child]]),
  };
  const orphan = {...emptyDrawObject(), name: 'orphan', movie: makeMovie()};
  const replaced = {
    ...emptyDrawObject(),
    name: 'replaced',
    movie: makeMovie(),
    children: new Map([[0, orphan]]),
  };
  const state = {
    objects: [new Map([[5, parent]]), new Map()],
    systemObjects: new Map([[1, {...emptyDrawObject(), movie: systemMovie}]]),
    messageObjects: new Map([[0, new Map([[9, replaced]])]]),
  };
  const seen = [];
  visitSiglusMovieObjects(state, (object) => seen.push(object));
  assert.deepEqual(
    seen.map((o) => o.name || 'movie'),
    ['parent', 'kid', 'movie', 'replaced', 'orphan'],
    'child recursion follows each parent in place (0x5fba6d per child)',
  );
  assert.ok(seen.includes(parent) && seen.includes(child) && seen.includes(replaced));
});

test('object text: type-3 gates, set_string_param forms, #S/#C reset (99/104/135, 0x5efd60)', async () => {
  const state = makeState();
  const text = seed(state, FRONT, 5, {
    type: 3,
    text: {value: 'hi', size: 12, bold: false, shadow: 0},
  });
  assert.equal(await cmd(state, FRONT, 5, [99], 'hello'), 0);
  assert.equal(await cmd(state, FRONT, 5, [135]), 'hello');
  // 1-arg param form: only size stores; later slots keep prior values
  // (the `>=` gates mirror the dword stores at 0x55bcd8..0x55bd26).
  text.text.spaceX = 9;
  text.text.spaceY = 8;
  text.text.maxChars = 7;
  siglusSetObjectStringParam(state, text, [30]);
  assert.equal(text.text.size, 30);
  assert.equal(text.text.spaceX, 9, '1-arg form leaves spaceX');
  assert.equal(text.text.spaceY, 8, '1-arg form leaves spaceY');
  assert.equal(text.text.maxChars, 7, '1-arg form leaves maxChars');
  assert.equal(text.text.color, 11, 'short forms default MWND colors');
  assert.equal(text.text.shadowColor, 12);
  assert.equal(text.text.outlineColor, 13);
  assert.equal(text.text.shadowMode, -1, 'shadowMode default -1 (0x55bbb8)');
  siglusSetObjectStringParam(state, text, [31, 4]);
  assert.equal(text.text.spaceX, 4, '2-arg form stores spaceX (second dword store)');
  assert.equal(text.text.spaceY, 8, '2-arg form leaves spaceY');
  siglusSetObjectStringParam(state, text, [28.9, 2, 3, 20, 4, 5, 2, 6]);
  assert.deepEqual(
    [
      text.text.size,
      text.text.spaceX,
      text.text.spaceY,
      text.text.maxChars,
      text.text.color,
      text.text.shadowColor,
      text.text.shadowMode,
      text.text.outlineColor,
    ],
    [28, 2, 3, 20, 4, 5, 2, 6],
    '8-arg form stores in order with dword truncation',
  );
  // Native cmp type,3 gates (0x55bb03/0x55bc28): a defined non-text type
  // preserves its text block; legacy records without a type still apply.
  const freed = {
    ...emptyDrawObject(),
    type: 0,
    text: {value: 'x', size: 12, bold: false, shadow: 0},
  };
  siglusSetObjectString(freed, ['ignored']);
  assert.equal(freed.text.value, 'x', 'set_string type gate at 0x55bb03');
  siglusSetObjectStringParam(state, freed, [99, 1, 1, 1, 1, 1, 1, 1]);
  assert.equal(freed.text.size, 12, 'set_string_param type gate at 0x55bc28');
  const legacy = {...emptyDrawObject(), text: {value: 'y', size: 12, bold: false, shadow: 0}};
  siglusSetObjectString(legacy, ['z']);
  assert.equal(legacy.text.value, 'z', 'type-less legacy record still applies');
  // Inline codes: #S/#C bare resets to the param defaults (0x5eff20 caller).
  siglusSetObjectString(text, ['#5SA#SB#3CA#CB']);
  const runs = layoutObjectText(text.text.value, text.text);
  assert.equal(runs[0].size, 5);
  assert.equal(runs[1].size, 28, 'bare #S resets to param size');
  assert.equal(runs[2].color, 3);
  assert.equal(runs[3].color, 4, 'bare #C resets to param color');
  // Halfwidth advance is trunc((size + 1) / 2) + spaceX (0x604aeb..0x604af7).
  const half = layoutObjectText('#21SA#SB', {
    size: 10,
    spaceX: 0,
    spaceY: 0,
    maxChars: 0,
    color: 0,
  });
  assert.equal(half[1].x, 11, 'size-21 halfwidth advance truncates to 11');
  assert.equal(half[1].size, 10);
  const positioned = layoutObjectText('#10XA#5RXB', {
    size: 20,
    spaceX: 1,
    spaceY: 2,
    maxChars: 0,
    color: 7,
  });
  assert.deepEqual(
    positioned.map((r) => [r.text, r.x]),
    [
      ['A', 10],
      ['B', 26],
    ],
    '#X absolute and #RX relative pen moves (0x5efd60 codes 5/6 territory)',
  );
  assert.equal(layoutObjectText('##', {size: 20})[0].text, '#', '## is a literal hash');
  const wrapped = layoutObjectText('あA', {size: 10, spaceX: 0, spaceY: 3, maxChars: 1, color: 0});
  assert.deepEqual(
    wrapped.map((r) => [r.text, r.y]),
    [
      ['あ', 0],
      ['A', 13],
    ],
    'fullwidth advance counts 2 units toward maxChars=1',
  );
});

test('number leaves rebuild only on change and store params in order (133/134/136)', async () => {
  const state = makeState();
  const object = seed(state, FRONT, 5, {type: 5, name: 'digits'});
  const path = [FRONT, 2, -1, 5, 133];
  assert.equal(await cmd(state, FRONT, 5, [133], 42.9), 0);
  assert.equal(await cmd(state, FRONT, 5, [136]), 42, 'get_number reads +0x1f0 (0x55bd4d)');
  assert.equal(state.numberGraphics.length, 1);
  assert.equal(await cmd(state, FRONT, 5, [133], 42), 0);
  assert.equal(state.numberGraphics.length, 1, 'unchanged value does not rebuild');
  assert.equal(await cmd(state, FRONT, 5, [134], 3, 1, 0, 1, 2, 4), 0);
  assert.deepEqual(
    [
      object.number.ketaMax,
      object.number.dispZero,
      object.number.dispSign,
      object.number.tumeruSign,
      object.number.spaceMod,
      object.number.space,
    ],
    [3, 1, 0, 1, 2, 4],
    'param stores +0x1f4..+0x208 in argument order (0x55bd93..0x55bdbd)',
  );
  assert.equal(state.numberGraphics.length, 2);
  assert.equal(await cmd(state, FRONT, 5, [134], 3, 1, 0, 1, 2, 4), 0);
  assert.equal(state.numberGraphics.length, 2, 'identical params do not rebuild');
  assert.equal(await cmd(state, FRONT, 5, [134], 3, 1, 0, 1, 2, 5), 0);
  assert.equal(state.numberGraphics.length, 3, 'changed space rebuilds');
  void path;
});

test('emote create/set/clear leaves and rep defaults per receiver (177-179/186/187)', async () => {
  const state = makeState();
  const front = seed(state, FRONT, 5, {visible: true, x: 50, y: 60});
  seed(state, BACK, 5, {name: 'back'});
  // Short form: init(1) at 0x55b652 clears disp/x/y; visible arg absent -> false.
  assert.equal(await cmd(state, FRONT, 5, [177], 0, 0, 'act'), 0);
  assert.equal(front.type, 12, 'type 12 store at 0x55b6b1');
  assert.equal(front.name, 'act');
  assert.equal(front.visible, false, 'short-form visible stays at the init default');
  assert.deepEqual([front.x, front.y], [0, 0]);
  assert.equal(front.emote.slots.length, 8);
  assert.equal(await cmd(state, FRONT, 5, [177], 10, 20, 'act2', 1, 100, 200), 0);
  assert.deepEqual([front.visible, front.x, front.y], [true, 100, 200]);
  assert.equal(front.emote.arg0, 10);
  assert.equal(front.emote.arg1, 20);
  // Slot set: unsigned bound 0..7 (0x6005d6); slot 8 and -1 are no-ops.
  assert.equal(await cmd(state, FRONT, 5, [178], 3, 'smile', 42.9), 0);
  assert.deepEqual(front.emote.slots[3], {name: 'smile', value: 42});
  assert.equal(await cmd(state, FRONT, 5, [178], 8, 'nope', 1), 0);
  assert.equal(front.emote.slots.length, 8, 'slot 8 does not extend the array');
  assert.equal(front.emote.slots[8], undefined);
  assert.equal(await cmd(state, FRONT, 5, [178], -1, 'nope', 1), 0);
  assert.deepEqual(front.emote.slots[3], {name: 'smile', value: 42});
  assert.equal(await cmd(state, FRONT, 5, [179], 3), 0);
  assert.deepEqual(front.emote.slots[3], {name: '', value: 0}, 'single-slot clear (0x55c6cb)');
  assert.equal(await cmd(state, FRONT, 5, [178], 1, 'wave', 7), 0);
  assert.equal(await cmd(state, FRONT, 5, [179]), 0);
  assert.ok(
    front.emote.slots.every((s) => s.name === '' && s.value === 0),
    'no-arg clear resets all',
  );
  // rep_x/rep_y property defaults: -1 at +0x294 (0x5f53de), 0 at +0x298.
  const {siglusProperty} = await import('../dist/engines/siglus/object-properties.js');
  const repX = (root, value) => siglusProperty(state, [root, 2, -1, 5, 186], value);
  const repY = (root, value) => siglusProperty(state, [root, 2, -1, 5, 187], value);
  assert.equal(repX(FRONT), -1);
  assert.equal(repY(FRONT), 0);
  assert.equal(repX(FRONT, 12.9), 12);
  assert.equal(repY(FRONT, -4), -4);
  assert.equal(repX(BACK), -1, 'back rep_x independent');
});

test('weather params: type gate, named bounds, mode, clock restart (130/131)', async () => {
  const state = makeState();
  const sprite = seed(state, FRONT, 5, {type: 2});
  assert.equal(await namedCmd(state, FRONT, 5, [130], [40], [0]), 0);
  assert.equal(sprite.weather, undefined, 'type != 4 no-ops after arg scan (0x55bf0b)');
  const front = seed(state, FRONT, 6, {type: 4, weather: {mode: 0, params: {9: 9}, started: 1}});
  seed(state, BACK, 6, {type: 4});
  assert.equal(await namedCmd(state, FRONT, 6, [130], [40, 7, 99], [0, 1, 15]), 0);
  assert.equal(front.weather.mode, 1, 'type A mode store +0x20c = 1 (0x55bf9d)');
  assert.deepEqual(
    front.weather.params,
    {0: 40, 1: 7},
    'fresh block; id 15 > 0xe dropped (0x55be42)',
  );
  assert.ok(front.weather.started > 1, 'respawn leaf 0x6055c0 restarts the clock');
  const firstStart = front.weather.started;
  assert.equal(await namedCmd(state, FRONT, 6, [131], [15, 20, 123, 55], [15, 20, 6, 5]), 0);
  assert.equal(front.weather.mode, 2, 'type B mode store +0x20c = 2 (0x55c1b5)');
  assert.equal(front.weather.params[15], 15, 'type B accepts ids up to 0x13 (0x55c067)');
  assert.equal(front.weather.params[20], undefined);
  assert.equal(front.weather.params[6], undefined, 'id 6 is the continue case at 0x55c158');
  assert.equal(front.weather.params[5], 55, 'id 5 is the radial speed local (0x55c0bd)');
  assert.equal(front.weather.params[0], undefined, 'previous block replaced, not merged');
  assert.ok(front.weather.started >= firstStart, 'clock restarts on every write');
  // Direct leaf mirrors the dispatcher gates.
  const direct = {...emptyDrawObject(), type: 4, weather: {mode: 0, params: {}, started: 1}};
  siglusSetObjectWeatherParams(direct, 130, [-3], [-2]);
  assert.equal(direct.weather.params[-2], undefined, 'negative ids fail the unsigned bound');
  siglusLoadObjectGan(direct, ['x.gan']);
  siglusStartObjectGan(direct, [1, 0]);
  assert.equal(direct.gan.loop, false);
});

test('weather particle wrap/cut leaves and text-layout emoji/hanging state', () => {
  // Cartesian wrap of a negative drift stays inside the stage (draw leaf
  // 0x605f80 wraps at the edges; TS wrap at weather.ts:32).
  const weather = {
    mode: 1,
    params: {0: 1, 1: 0, 2: 0, 3: 0, 4: 0, 5: -1000, 6: 0, 7: 0, 8: 0, 9: 0, 10: 0, 14: 45000},
    started: 0,
  };
  const sample = weatherParticle(weather, 800, 600, 7)(5000);
  assert.deepEqual([sample.x, sample.y], [641, 22]);
  assert.ok(sample.x >= 0 && sample.x < 800 && sample.y >= 0 && sample.y < 600);
  // Cut selector mode 1 with period 0 yields cut 0, not the range low.
  const cutWeather = {
    mode: 1,
    params: {1: 1, 2: 4, 3: 2, 4: 0, 5: 1000, 6: 1000, 14: 45000},
    started: 0,
  };
  assert.equal(weatherParticle(cutWeather, 800, 600, 42)(100).cut, 0);
  // Emoji tokens: fullwidth ＃Ｂ + digits; int32-wrapped negative index
  // (4294967295 -> -1) leaves the sequence as normal text (0x65b390).
  assert.deepEqual(splitSiglusEmojiTokens('＃Ｂ１２x'), [
    {text: '＃Ｂ１２', emoji: {index: 12, flag: 2}},
    {text: 'x'},
  ]);
  assert.deepEqual(splitSiglusEmojiTokens('＃Ａ４２９４９６７２９５x'), [
    {text: '＃Ａ４２９４９６７２９５x'},
  ]);
  // Hanging-indent nesting (0x5ee9aa): a second opener deepens the count,
  // and only the matching second closer clears the indent position.
  const indent = createSiglusHangingIndentState();
  stepSiglusHangingIndent(indent, 0x300c, 100);
  stepSiglusHangingIndent(indent, 0x300c, 120);
  assert.equal(indent.indentCnt, 2);
  stepSiglusHangingIndent(indent, 0x300d, 140);
  assert.equal(indent.indentPos, 100, 'first closer leaves the outer indent');
  stepSiglusHangingIndent(indent, 0x300d, 160);
  assert.deepEqual([indent.indentCnt, indent.indentPos], [0, 0]);
});

test('movie controls on an unused back-page child behave like an empty native slot', async () => {
  const state = makeState();
  const parent = seed(state, BACK, 280, {children: new Map()});
  for (const op of [125, 126, 127, 128, 137, 138, 142, 171]) {
    assert.equal(await cmd(state, BACK, 280, [93, -1, 1, op], 100), 0);
  }
  assert.equal(parent.children.size, 0);
});
