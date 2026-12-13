import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {siglusStageMwndCommand, siglusWorldCommand} from '../dist/engines/siglus/mwnd-commands.js';
import {
  clearSiglusMessageWaitState,
  siglusAutoCharacterWait,
  siglusAutoMinimumWait,
  siglusAutoModeVoiceWaitMs,
  siglusAutoModeWaitMs,
  siglusMessageAnimation,
  siglusRevealVisibleCount,
} from '../dist/engines/siglus/mwnd-flow.js';
import {parseMwndAnimation, parseMwndLayout, parseWakuConfig} from '../dist/engines/siglus/mwnd.js';
import {
  layoutSelbtnItems,
  parseSelbtnArgs,
  readSelbtnTemplate,
  selbtnPresentation,
} from '../dist/engines/siglus/selbtn.js';
import {executeSiglusMsgbkCommand} from '../dist/engines/siglus/backlog-state.js';

// PE-pinned contracts for stage.mwnd / global.selbtn / msgbk (145) /
// mwnd-flow on Anemoi SiglusEngine.exe 1.1.141.3 (SHA-256 checked before
// any PE read; the binary is never executed). Dispatchers:
// - stage.mwnd element dispatcher 0x553e80: `add eax,5` at 0x553efc,
//   unsigned bound `cmp eax,0x5b` / `ja` at 0x553eff/0x553f02, then
//   `jmp [4*eax+0x555520]` at 0x553f08. Table indices 0..0x5b map to
//   script members -5..86 (92 entries, 81 distinct targets).
// - global.selbtn/selbtn_cancel dispatcher 0x54fc20: roots 76/77 share
//   case 0x5517c0 in table 0x551e5c; named-arg table 0x55217c maps ids
//   1..4 to capture/scene/int/int handlers at 0x551936..0x551962.
//   Layout leaf is 0x5c1d10 in this build (0x5b0d60 is the push operand
//   inside the selbtn string initializer at 0x5b0070).
// - msgbk dispatcher 0x555b20 is a compare chain (no jump table):
//   1=insert_msg, 4=add_koe, 5=add_namae, 3=add_msg, 2=go_next, 6=clear,
//   with named-arg helper 0x555860 (0=scene, 1=line, 2=no_save).
// Runtime fixtures below are authored independently of game files.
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
  const u8 = (va) => bytes[offset(va, 1)];
  const operand = (at, expected) => {
    const va = u32(at);
    assert.equal(va, expected, 'operand at 0x' + at.toString(16));
    return va;
  };
  const double = (at, expected) => bytes.readDoubleLE(offset(operand(at, expected), 8));
  const relTarget = (dispAt) => {
    const disp = u32(dispAt) | 0;
    return dispAt + 4 + disp;
  };
  const bodyHash = (va, size) => {
    const start = offset(va, size);
    return createHash('sha256')
      .update(bytes.subarray(start, start + size))
      .digest('hex');
  };
  return {u32, u8, operand, double, relTarget, bodyHash};
}

// Dispatcher 0x553e80 jump table 0x555520, indices 0..0x5b (member = idx-5).
const MWND_TABLE = [
  0x553f0f, 0x5554a5, 0x5554a5, 0x5554a5, 0x5554a5, 0x553f4c, 0x554036, 0x5540d1, 0x55424e,
  0x554392, 0x554ae1, 0x554826, 0x554cae, 0x554d43, 0x554e94, 0x5550c6, 0x5550f4, 0x55461c,
  0x5540d1, 0x5540df, 0x554095, 0x5540b0, 0x5548d3, 0x5546e6, 0x5546f2, 0x55480e, 0x554ff4,
  0x554fe8, 0x5554a5, 0x5554a5, 0x5554a5, 0x554f52, 0x554fb2, 0x5549c5, 0x554a2a, 0x55516a,
  0x554a19, 0x555122, 0x555448, 0x5553b4, 0x5553d6, 0x555427, 0x5553a3, 0x555407, 0x555487,
  0x555469, 0x55531f, 0x555340, 0x555361, 0x555382, 0x5553c5, 0x555417, 0x5553f7, 0x5553e7,
  0x55410e, 0x554ae1, 0x554ae1, 0x554ae1, 0x555146, 0x55481a, 0x55430a, 0x55494b, 0x554478,
  0x554a36, 0x55421c, 0x554a4e, 0x554a64, 0x5554a5, 0x554559, 0x5540ff, 0x5540bc, 0x55518e,
  0x5551bc, 0x55526d, 0x55528a, 0x5552bf, 0x5552cf, 0x5552df, 0x5552ef, 0x5551ea, 0x5552a7,
  0x55530f, 0x5552ff, 0x553f8c, 0x553f7c, 0x553fb6, 0x553fe9, 0x553fd9, 0x554013, 0x554c3c,
  0x554e74, 0x554dd8,
];

test(
  'Anemoi mwnd dispatcher 0x553e80 bound and 92-entry jump table at 0x555520',
  {skip: optional},
  () => {
    const {operand, u32, u8} = openAnemoi();
    assert.equal(u8(0x553efe), 5, 'add eax,5 at 0x553efc (member bias)');
    assert.equal(u8(0x553f01), 0x5b, 'unsigned bound imm at 0x553eff');
    const table = operand(0x553f0b, 0x555520);
    assert.equal(MWND_TABLE.length, 92);
    MWND_TABLE.forEach((target, i) => operand(table + i * 4, target));
    assert.equal(new Set(MWND_TABLE).size, 81, '81 distinct native targets');
    // Out-of-range members 23/24/25/62 and -4..-1 share the error logger
    // at 0x5554a5 (string operand 0xa50e00 at 0x5554bf); success tail at
    // 0x5554f1 is `mov al,1`.
    operand(0x5554c0, 0xa50e00);
    assert.equal(u32(0x5554f1) & 0xffff, 0x01b0);
  },
);

test(
  'Anemoi mwnd handler bodies (open/close/clear leaves, layer/order, anime, window, waku)',
  {
    skip: optional,
  },
  () => {
    const {bodyHash} = openAnemoi();
    const bodies = [
      // check_open 0x5540bc: setne on [esi+0x1d6], call int-push leaf.
      [0x5540bc, 0x15, '3fbf6b661ae2d56f35176d4bb42c28e4e1be1f41ebdaf56675a2487d03e56e2a'],
      // end_close 0x5540df: early `je` exit at 0x5540e6 when closed.
      [0x5540df, 0x20, '69ecbb7a3cd8ad20983402e612371e54498caa45593afd0acf74162be11cc79b'],
      // op64 0x5540ff: stores -1 at [esi+0x20c].
      [0x5540ff, 0xf, '31d56de04d777943983673c640e6c026ce4648659a6ee9ee3a9b23c7479564db'],
      [0x5550c6, 0x2e, '4b9bdcaf31139d4fc9f618a2f4691370b50482a96f5453d8f7d51d436842138e'],
      [0x5550f4, 0x2e, '16a8f5bfc3bfa66cafdc0dfdc97a2363b864684f10febfa8d3cb40da27956dfc'],
      // anime setters: arg0 -> +0x1c0/+0x1c4/+0x1c8/+0x1cc respectively.
      [0x5553a3, 0x11, 'fcf089f36abb0c97ae025d9881aae82c2d298b740292b830219c4e37dd5a8d7a'],
      [0x5553b4, 0x11, 'b0df3e5ee9f433bd333b2135086d8d93ddbd11433d9c5f26d050ff4fe33a21bd'],
      [0x5553c5, 0x11, '397cf7ce2315811212d90de1b78685764a35f70e1a66811f27acbf2b8ae45bda'],
      [0x5553d6, 0x11, 'd20e163a025599a61fecfeb26ebc001137b2e1ed1b3bd2404affddbcad83dfb2'],
      // window_pos/size resets copy config fields a32870..a3287c.
      [0x55518e, 0x2e, '9737cb78626cdce0e5a2e03f814a022d705923233ddebfebc604daca2ff0b747'],
      [0x5551bc, 0x2e, '78f6731ef9784af827ae30ed44b2c228809456fab78c8d0afbdcb0dc1ea53093'],
      // moji_cnt getters: 77 reads +0x160 (cnt_x), 76 reads +0x164 (cnt_y).
      [0x5552ff, 0x10, '4a5fa22e532b028627a57d97a5ccb6005eae1b9f8db838a213ddf5c0daa3d9ff'],
      [0x55530f, 0x10, '7f3ff79871debfa43b062297eca3f5bd65f714517d606b621ce3ed7fab0826da'],
      // init_waku_file 0x553f7c -> leaf on [esi+0x234].
      [0x553f7c, 0x10, '7210b3e75e8f91732b331e6d5da0eabdab445dea8f317a7d92fa914c580d3fab'],
      // pen-offset (84) and layer-tuple (86) overload ladders.
      [0x554c3c, 0x72, 'b62a54c1849dfbe56e0871eb8a5f0edec5dde2d8e9ec67aad652ab74db6c68ba'],
      [0x554dd8, 0x9c, '4556f3768aa52b15f9f93e27e8bb028096d4f0e0fe56ac553fcd01d281ea6349'],
      // size (7, layer +0xf0) and color (8, layer +0xfc, -1 reset).
      [0x554cae, 0x95, '237213b297cce756196c83cbf561ec891b0738d6d543dfff82761fd6c36fb956'],
      [0x554d43, 0x95, '3cc1c7284b98d800b5a44b2c2db20e0fd4dd0a2701c3b691a4002b6d899feb6a'],
    ];
    for (const [va, size, hash] of bodies) {
      assert.equal(bodyHash(va, size), hash, 'handler at 0x' + va.toString(16));
    }
  },
);

test(
  'Anemoi selbtn global case, named table, layout leaf and decision tick',
  {skip: optional},
  () => {
    const {operand, u32, u8, relTarget, bodyHash} = openAnemoi();
    assert.equal(u32(0x54fcec), 0xbd, 'global unsigned bound imm at 0x54fceb');
    const table = operand(0x54fcf9, 0x551e5c);
    assert.equal(u32(table + 76 * 4), 0x5517c0, 'root 76 selbtn case');
    assert.equal(u32(table + 77 * 4), 0x5517c0, 'root 77 selbtn_cancel shares the case');
    // First positional arg is the template only when its type tag is 0xa.
    assert.equal(u8(0x55182a), 0xa, 'template-int tag cmp at 0x551827');
    assert.equal(operand(0x551932, 0x55217c), 0x55217c, 'named-arg jump table disp');
    const named = [0x551936, 0x551942, 0x551950, 0x55195a];
    named.forEach((target, i) => operand(0x55217c + i * 4, target));
    assert.equal(
      bodyHash(0x551936, 0xc),
      'dab71119bdaf90f4153cdd03681cf186e3d2b80f534a07da9ba2aed153f21401',
      'named(1) capture setne handler',
    );
    assert.equal(
      bodyHash(0x551950, 0xa),
      'e4781992489548d093a09fdf6439398cf9dad097e7ebb7993e97a3047f4547df',
      'named(3) int handler',
    );
    assert.equal(
      bodyHash(0x55195a, 0x8),
      'f9381fe4722637f565fbf818a375bf7aa7c89d081bc6b7cf0a93e6e13a55ace8',
      'named(4) int handler',
    );
    // VA 0x5b0d60 is the push operand inside the selbtn string initializer
    // at 0x5b0070; the layout leaf itself is 0x5c1d10.
    operand(0x5b0d60, 0xa6ba24);
    assert.equal(
      bodyHash(0x5c1d10, 0x1ce),
      '1fcc7066802bdec6e6b464691a732c32f5dfc35cc5d8ff4cf6279ca8ea948fe4',
      'layout leaf 0x5c1d10',
    );
    assert.equal(u32(0x5c1d79), 0x2a8, 'dispFlag field cmp disp at 0x5c1d76');
    assert.equal(u32(0x5c1d98), 0x13c, 'REP_POS (+0x13c) add disp at 0x5c1d96');
    assert.equal(u32(0x5c1dc9), 0x14c, 'MAX_Y_CNT (+0x14c) cmp disp at 0x5c1dc7');
    assert.equal(u32(0x5c1de2), 0x150, 'LINE_WIDTH (+0x150) add disp at 0x5c1de0');
    assert.equal(u32(0x5c1e5f), 0x144, 'ALIGN x (+0x144) load disp at 0x5c1e5d');
    assert.equal(u32(0x5c1e86), 0x148, 'ALIGN y (+0x148) load disp at 0x5c1e84');
    // Decision tick: SE index = (result sar 31 & 1) + 1 via leaf 0x60efe0.
    assert.equal(u8(0x5c1aed), 0x1f, 'sar eax,0x1f imm at 0x5c1aeb');
    assert.equal(relTarget(0x5c1b00), 0x60efe0, 'SE leaf call at 0x5c1aff');
  },
);

test('Anemoi msgbk dispatcher 0x555b20 compare chain and leaves', {skip: optional}, () => {
  const {operand, u8, relTarget, bodyHash} = openAnemoi();
  assert.equal(
    bodyHash(0x555b20, 0x2e3),
    '9e205120f134c903b49b1bdb11a771d7cb851bf3ee8ad3dd734589a4548bd564',
    'msgbk dispatcher body',
  );
  assert.equal(u8(0x555b68), 1, 'insert_msg cmp at 0x555b66');
  assert.equal(u8(0x555bd6), 4, 'add_koe cmp at 0x555bd4');
  assert.equal(u8(0x555c38), 5, 'add_namae cmp at 0x555c36');
  assert.equal(u8(0x555c9e), 3, 'add_msg cmp at 0x555c9c');
  assert.equal(u8(0x555d07), 2, 'go_next cmp at 0x555d05');
  assert.equal(u8(0x555d16), 6, 'clear cmp at 0x555d14');
  assert.equal(relTarget(0x555bb7), 0x680d40, 'insert_msg go_next call at 0x555bb6');
  assert.equal(relTarget(0x555bc8), 0x65a830, 'insert_msg add_msg call at 0x555bc7');
  assert.equal(relTarget(0x555c2a), 0x680d90, 'add_koe call at 0x555c29');
  assert.equal(relTarget(0x555c90), 0x680e40, 'add_namae call at 0x555c8f');
  assert.equal(relTarget(0x555cf9), 0x65a830, 'add_msg call at 0x555cf8');
  operand(0x555db4, 0xa50ed4);
  assert.equal(
    bodyHash(0x555860, 0x2b8),
    'ce415c115e18da6583fdc4f7c1202715e17a1afafa342a21b3c2ee4520d3ab98',
    'named-arg helper 0x555860',
  );
  assert.equal(relTarget(0x555a26), 0x6a5140, 'scene lookup call at 0x555a25');
  assert.equal(
    bodyHash(0x680d40, 0x4b),
    '969a4ae61e5c835744f0479edfa735ab20bc90a0ab746fb23e728e30e2db8e11',
    'go_next leaf 0x680d40',
  );
  assert.equal(
    bodyHash(0x680d90, 0xa9),
    'e541e2ada6f3349dffb4a2c0466818f1b9d5ae69beb14102b8c205f6bafdd458',
    'add_koe leaf 0x680d90 (js guard at 0x680da3)',
  );
});

test('Anemoi mwnd-flow skipping/auto leaves, voice-stop and novel parser', {skip: optional}, () => {
  const {operand, u32, u8, double, bodyHash} = openAnemoi();
  const bodies = [
    [0x62f000, 0x4b, 'f9f63589e6b0b9a42d9c53212dcfc73c331377050fb4f81f37aef2a366879232'],
    [0x62f050, 0x42, 'fb1f096b45509c541498f8ac1003a789a5da10be144a30cb0a8a51083553c845'],
    [0x62f0a0, 0x54, '35b898594d220ba0b53424dbefbf4bf886d1fe611939959cfa2e119f65271ecd'],
    [0x62f100, 0x22, '2a83aa803e3bf8e5f1683cff5f038e2af7c726cca0e43e0ef97e2ecfc132ae23'],
    [0x62f130, 0x24, '5dd7f3e3aa8a370700a21ee8ee07d1a1ffb2d61a99db583b1a0e4b14740e93c5'],
    [0x62f160, 0x24, '49beeff592e96bb73e2d8d763088c41e8ba2764d7892449a6e15f3421475581e'],
  ];
  for (const [va, size, hash] of bodies) {
    assert.equal(bodyHash(va, size), hash, 'flow leaf at 0x' + va.toString(16));
  }
  // Auto formula: `jle` at 0x67db21, `imul` at 0x67db23; voice-end branch
  // compares against the raw configured minimum field +0x148 at 0x67daec.
  assert.equal(u8(0x67db21), 0x7e);
  assert.equal(u32(0x67daee), 0x148);
  // Voice-stop-on-clear gates in the clear handler (0x55424e).
  assert.equal(u32(0x55429d), 0x379, 'script_koe_dont_stop_on disp at 0x55429b');
  assert.equal(u32(0x5542a6), 0x37a, 'script_koe_dont_stop_off disp at 0x5542a4');
  assert.equal(u32(0x5542b4), 0x199, 'KOE_DONT_STOP config byte disp at 0x5542b2');
  assert.equal(u8(0x5542c2), 100, 'voice-stop fade push 100 at 0x5542c1');
  // NOVEL_MODE parser: format push at 0x6a1fd3, raw store to +0xa32868.
  operand(0x6a1fd4, 0xa79004);
  assert.equal(u32(0x6a200d), 0xa32868);
  // World spherical constants shared by sub 9 (0x56e92c) and sub 16.
  assert.equal(double(0x56e946, 0xa86d28), 10);
  assert.equal(double(0x56e953, 0xa86bf8), 0.01745329238474369);
  assert.equal(double(0x56ea86, 0xa86d28), 10);
  assert.equal(double(0x56ea8e, 0xa86bf8), 0.01745329238474369);
});

// ---- Runtime fixtures (authored, independent of game files) ----

function makeDisplay(calls, overrides = {}) {
  return {
    messageWindow: 0,
    stage: {
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    openMessage: (anime) => {
      calls.push(['openMessage', anime]);
      return Promise.resolve();
    },
    closeMessage: () => calls.push(['closeMessage']),
    closeMessageWithAnimation: async (anime) => calls.push(['closeMessageWithAnimation', anime]),
    isMessageOpen: () => true,
    clearText: () => calls.push(['clearText']),
    setTextSize: (size) => calls.push(['setTextSize', size]),
    setMessageTextColor: (color, window) => calls.push(['setMessageTextColor', color, window]),
    resetMwndPenOffset: () => calls.push(['resetMwndPenOffset']),
    setMwndPenOffset: (x, y) => calls.push(['setMwndPenOffset', x, y]),
    clearMwndLayerTupleFlag: () => calls.push(['clearMwndLayerTupleFlag']),
    setMwndLayerTuple: (values) => calls.push(['setMwndLayerTuple', values]),
    setMessageFrameFile: async (window, file) => calls.push(['setMessageFrameFile', window, file]),
    setMessageFilterFile: async (window, file) =>
      calls.push(['setMessageFilterFile', window, file]),
    messageButtonCount: (window) => {
      calls.push(['messageButtonCount', window]);
      return 3;
    },
    messageButtonPointerState: (window, id) => {
      calls.push(['messageButtonPointerState', window, id]);
      return 2;
    },
    messageButtonPositionEventActive: (window, id, axis) => {
      calls.push(['messageButtonPositionEventActive', window, id, axis]);
      return true;
    },
    endMessageButtonPositionEvent: (window, id, axis) =>
      calls.push(['endMessageButtonPositionEvent', window, id, axis]),
    offsetMessageButton: (...args) => calls.push(['offsetMessageButton', ...args]),
    showSelectionButtons: async () => {},
    finishSelectionButtons: async (...args) => calls.push(['finishSelectionButtons', ...args]),
    clearSelectionButtons: () => calls.push(['clearSelectionButtons']),
    selectionInputReady: () => true,
    ...overrides,
  };
}

function makeState(overrides = {}) {
  const calls = [];
  const config = new Map([
    ['MWND.000.OPEN_ANIME_TYPE', '2'],
    ['MWND.000.OPEN_ANIME_TIME', '250'],
    ['MWND.000.CLOSE_ANIME_TYPE', '3'],
    ['MWND.000.CLOSE_ANIME_TIME', '300'],
    ['MWND.000.MOJI_CNT', '28, 4'],
    ['MWND.000.WINDOW_POS', '10, 20'],
    ['MWND.000.WINDOW_SIZE', '800, 600'],
    ['MWND.000.WAKU_NO', '0'],
    ['MWND.ORDER', '77'],
    ['WAKU.000.WAKU_FILE', '"waku_default"'],
    ['WAKU.000.FILTER_FILE', '"filter_default"'],
  ]);
  const state = {
    game: {config, saveKey: 'test-contracts-mwnd-selbtn'},
    display: makeDisplay(calls),
    messageFaces: new Map(),
    pageVoices: [{id: 1}],
    pendingText: true,
    mwndWindowOverrides: new Map(),
    messageOpenAnimations: new Map(),
    messageCloseAnimations: new Map(),
    messageFrameFiles: new Map(),
    messageFilterFiles: new Map(),
    worldsByPage: new Map(),
    btnSelItemsByPage: new Map(),
    controller: new AbortController(),
    skip: false,
    skipping: false,
    scriptMessageAnimationsDisabled: false,
    readFlags: new Map(),
    lastSelectionMessage: '',
    audio: {
      stop: (...args) => calls.push(['audioStop', ...args]),
      effectStart: (...args) => calls.push(['effectStart', ...args]),
    },
    options: new Map(),
    namaeValues: new Map(),
    systemOption: () => false,
    releaseUnusedObjectMovies: () => calls.push(['releaseUnusedObjectMovies']),
    ...overrides,
  };
  return {state, calls, config};
}

const mwnd = (state, op, idx = 0, ...args) =>
  siglusStageMwndCommand(
    state,
    {path: [38, 3, -1, idx, op], args, named: [], scene: 'main', line: 1},
    [38, 3, -1, idx, op],
    args,
  );

test('contracts mwnd: open_nowait (16) does not await, open/open_wait (1/15) join (0x5540b0)', async () => {
  const {state, calls} = makeState();
  const resolvers = [];
  state.display.openMessage = (anime) => {
    calls.push(['openMessage', anime]);
    return new Promise((resolve) => resolvers.push(resolve));
  };
  const opening16 = mwnd(state, 16);
  let settled16 = false;
  void opening16.then(() => (settled16 = true));
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  const nowaitSettled = settled16;
  resolvers.forEach((resolve) => resolve());
  assert.equal(await opening16, 0);
  assert.equal(nowaitSettled, true, 'open_nowait returns while the leaf runs');
  assert.deepEqual(calls.at(-1), ['openMessage', {type: 2, time: 250}]);
  let settled15 = false;
  const waiting15 = mwnd(state, 15).then(() => (settled15 = true));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(settled15, false, 'open_wait (15) awaits the joined animation');
  resolvers.at(-1)();
  await waiting15;
  assert.equal(settled15, true);
});

test('contracts mwnd: close_nowait (22) skips animation, close_wait (13) animates (0x554fe8)', async () => {
  const {state, calls} = makeState();
  assert.equal(await mwnd(state, 22), 0);
  assert.deepEqual(calls, [['closeMessage']], 'close_nowait never runs the close anime');
  calls.length = 0;
  assert.equal(await mwnd(state, 13), 0);
  assert.deepEqual(calls, [['closeMessageWithAnimation', {type: 3, time: 300}]]);
});

test('contracts mwnd: clear on a non-active window preserves active text/voices (0x55424e)', async () => {
  const {state, calls} = makeState();
  state.pageVoices = [{id: 9}];
  state.pendingText = true;
  state.messageFaces.set(1, new Map([[0, {name: 'g'}]]));
  assert.equal(await mwnd(state, 3, 1), 0);
  assert.equal(state.messageFaces.has(1), false, 'that window faces are dropped');
  assert.deepEqual(state.pageVoices, [{id: 9}], 'active page voices belong to the active window');
  assert.equal(state.pendingText, true);
  assert.equal(
    calls.some((c) => c[0] === 'clearText'),
    false,
  );
});

test('contracts mwnd: pen offset truncates int32 in order, layer tuple forms (0x554c3c/0x554dd8)', async () => {
  const {state, calls} = makeState();
  await mwnd(state, 84, 0, -3.7, 4.9);
  assert.deepEqual(calls, [['setMwndPenOffset', -3, 4]], 'x/y order and int32 trunc');
  calls.length = 0;
  await mwnd(state, 86);
  assert.deepEqual(calls, [['clearMwndLayerTupleFlag']], '() clears only the flag byte');
  calls.length = 0;
  await mwnd(state, 86, 0, 7, 8);
  assert.deepEqual(calls, [['setMwndLayerTuple', [7, 8, 0, 0]]], 'short tuple is zero-padded');
});

test('contracts mwnd: layer/order defaults and per-window isolation (0x5550c6/0x5550f4)', async () => {
  const {state} = makeState();
  assert.equal(await mwnd(state, 10), 0, 'layer field (+0x128) defaults to 0');
  assert.equal(await mwnd(state, 11), 77, 'order field (+0x12c) defaults to MWND.ORDER');
  await mwnd(state, 10, 0, 5);
  await mwnd(state, 11, 1, 250);
  assert.equal(await mwnd(state, 10), 5);
  assert.equal(await mwnd(state, 11), 77, 'window 1 order override does not leak to window 0');
  assert.equal(await mwnd(state, 11, 1), 250);
  assert.equal(await mwnd(state, 10, 1), 0);
});

test('contracts mwnd: window_pos reset (66) leaves the size override intact (0x55518e)', async () => {
  const {state} = makeState();
  await mwnd(state, 68, 0, 100, 200);
  await mwnd(state, 69, 0, 640, 480);
  await mwnd(state, 66);
  assert.equal(await mwnd(state, 70), 10, 'pos reset restores Gameexe WINDOW_POS');
  assert.equal(await mwnd(state, 72), 640, 'size override survives the pos reset');
  await mwnd(state, 67);
  assert.equal(await mwnd(state, 72), 800, 'size reset restores Gameexe WINDOW_SIZE');
  assert.equal(await mwnd(state, 71), 20);
});

test('contracts mwnd: set_waku/filter("") stores empty, init restores Gameexe (0x553f8c/0x553f7c)', async () => {
  const {state, calls} = makeState();
  assert.equal(await mwnd(state, 80), 'waku_default');
  await mwnd(state, 78, 0, '');
  assert.equal(await mwnd(state, 80), '', 'native set stores the empty string verbatim');
  await mwnd(state, 79);
  assert.equal(await mwnd(state, 80), 'waku_default', 'init_waku_file reloads the config file');
  await mwnd(state, 81, 0, '');
  assert.equal(await mwnd(state, 83), '', 'native set_filter stores empty verbatim');
  await mwnd(state, 82);
  assert.equal(await mwnd(state, 83), 'filter_default');
  assert.deepEqual(calls.at(-1), ['setMessageFilterFile', 0, '']);
});

test('contracts mwnd: button position axis 51=x/64=y with raw negative delay (0x555122)', async () => {
  const {state, calls} = makeState();
  const cmd = (path, ...args) =>
    siglusStageMwndCommand(state, {path, args, named: [], scene: 'main', line: 1}, path, args);
  assert.equal(await cmd([38, 3, -1, 0, 32, -1, 2, 51, 0], 12.9, -5, -50.8, 1.9), 0);
  assert.equal(await cmd([38, 3, -1, 0, 32, -1, 2, 64, 0], -7, 250, 30, 2), 0);
  assert.deepEqual(calls, [
    [
      'offsetMessageButton',
      0,
      2,
      'x',
      12,
      {
        duration: 0,
        delay: -50,
        easing: 'cubic-bezier(0.3333333333, 0, 0.6666666667, 0.3333333333)',
        fill: 'backwards',
      },
    ],
    [
      'offsetMessageButton',
      0,
      2,
      'y',
      -7,
      {
        duration: 250,
        delay: 30,
        easing: 'cubic-bezier(0.3333333333, 0.6666666667, 0.6666666667, 1)',
        fill: 'backwards',
      },
    ],
  ]);
});

test('contracts mwnd-flow: auto wait getters, voice-end raw minimum and int32 formula (0x62f130/0x67db21)', () => {
  const playback = {autoCharacterWait: 70, autoMinimumWait: 300};
  assert.equal(
    siglusAutoCharacterWait({playback, scriptAutoMode: true, scriptAutoModeMojiWait: -1}),
    70,
    'negative script char wait falls back (jns at 0x62f146)',
  );
  assert.equal(
    siglusAutoMinimumWait({playback, scriptAutoMode: true, scriptAutoModeMinWait: 0}),
    0,
    'zero script minimum wins (jns at 0x62f176)',
  );
  const scripted = {
    playback,
    scriptAutoMode: true,
    scriptAutoModeMinWait: 9999,
    scriptAutoModeMojiWait: 45,
    autoModeMojiCnt: 10,
    pageCharacters: 10,
  };
  assert.equal(siglusAutoModeVoiceWaitMs(scripted), 300, 'voice-end uses raw +0x148 (0x67daec)');
  assert.equal(siglusAutoModeWaitMs(scripted), 9999 + 45 * 10);
  assert.equal(
    siglusAutoModeWaitMs({
      playback: {autoCharacterWait: 500, autoMinimumWait: 300},
      autoModeMojiCnt: 5000000,
    }),
    -1794966996,
    'imul wraps signed 32-bit (0x67db23)',
  );
  assert.equal(
    siglusAutoModeWaitMs({
      playback: {autoCharacterWait: 1000, autoMinimumWait: 1000},
      autoModeMojiCnt: 2147483,
    }),
    -2147483296,
    'the lea add of the minimum wraps past INT32_MAX (0x67db26)',
  );
});

test('contracts mwnd-flow: clear async-once gate and forced-open scope (0x554276)', () => {
  const persistent = {msgAsyncMode: true, msgAsyncModeOnce: false, autoModeMojiCnt: 4};
  clearSiglusMessageWaitState(persistent, 0);
  assert.equal(persistent.msgAsyncMode, true, 'persistent async mode survives (once flag clear)');
  assert.equal(persistent.autoModeMojiCnt, 0);

  const config = new Map([
    ['MWND.000.OPEN_ANIME_TYPE', '2'],
    ['MWND.000.OPEN_ANIME_TIME', '240'],
    ['MWND.000.CLOSE_ANIME_TYPE', '1'],
    ['MWND.000.CLOSE_ANIME_TIME', '180'],
  ]);
  const disabled = {
    game: {config},
    display: {messageWindow: 0},
    scriptMessageAnimationsDisabled: true,
    scriptMwndOpenAnimeForce: true,
  };
  assert.deepEqual(
    siglusMessageAnimation(disabled, 'open'),
    {type: 2, time: 240},
    'forced open plays even when animations are disabled',
  );
  assert.deepEqual(
    siglusMessageAnimation(disabled, 'close'),
    {type: 0, time: 0},
    'the force flag must not force the close animation',
  );
  assert.equal(siglusRevealVisibleCount(0, 20, 10), 1, 'first glyph is immediate');
  assert.equal(siglusRevealVisibleCount(19, 20, 10), 1);
  assert.equal(siglusRevealVisibleCount(20, 20, 10), 2);
});

test('contracts mwnd layout: novel mode, moji defaults, extend origin, filter defaults', () => {
  const novel = (v) =>
    parseMwndLayout(v === undefined ? new Map() : new Map([['MWND.000.NOVEL_MODE', v]]), 0)
      .novelMode;
  assert.equal(novel(undefined), false, 'missing NOVEL_MODE defaults off');
  assert.equal(novel('0'), false);
  assert.equal(novel('1'), true);
  assert.equal(novel('2'), true, 'any nonzero %d enables novel mode');
  assert.equal(novel('-1'), true);
  assert.equal(novel('1abc'), true, 'digit-prefix %d grammar');
  assert.equal(novel('abc'), false, 'no digits retains the default');

  const plain = parseMwndLayout(new Map(), 0);
  assert.deepEqual([plain.columns, plain.rows], [32, 3], 'MOJI_CNT defaults (0x6a21b5 pair)');

  const origin = new Map([
    ['MWND.000.MESSAGE_POS', '365, 128'],
    ['MWND.000.MESSAGE_MARGIN', '31, 32, 33, 34'],
  ]);
  origin.set('MWND.000.EXTEND_TYPE', '0');
  assert.deepEqual(
    [parseMwndLayout(origin, 0).textX, parseMwndLayout(origin, 0).textY],
    [365, 128],
    'EXTEND_TYPE 0 reads MESSAGE_POS',
  );
  origin.set('MWND.000.EXTEND_TYPE', '1');
  assert.deepEqual(
    [parseMwndLayout(origin, 0).textX, parseMwndLayout(origin, 0).textY],
    [31, 32],
    'EXTEND_TYPE 1 reads MESSAGE_MARGIN',
  );

  const waku = parseWakuConfig(new Map(), 0);
  assert.equal(waku.filterConfigColor, true, 'FILTER_CONFIG_COLOR defaults on');
  assert.equal(waku.filterConfigTr, true, 'FILTER_CONFIG_TR defaults on');
});

test('contracts mwnd anime: config/override values stay raw signed (parser stores at 0x6a2a2a)', async () => {
  const config = new Map([
    ['MWND.000.OPEN_ANIME_TYPE', '-2'],
    ['MWND.000.OPEN_ANIME_TIME', '-50'],
  ]);
  assert.deepEqual(parseMwndAnimation(config, 0, 'open'), {type: -2, time: -50});
  assert.deepEqual(parseMwndAnimation(config, 0, 'open', {time: -7}), {type: -2, time: -7});
  const {state} = makeState();
  state.game.config = config;
  assert.equal(await mwnd(state, 33), -50, 'get_default_open_anime_time returns the raw field');
  assert.equal(await mwnd(state, 36), -2);
});

test('contracts selbtn: presentation flags, non-string arg skip, int32 template (0x551827)', () => {
  assert.equal(selbtnPresentation(1), 'enabled', 'flag 1 hit-tests (0x5882db)');
  assert.equal(selbtnPresentation(2), 'disabled', 'flag 2 draws disabled (0x58b520)');
  assert.equal(selbtnPresentation(0), 'hidden');
  assert.equal(selbtnPresentation(3), 'hidden');
  assert.equal(selbtnPresentation(-1), 'hidden');

  const parsed = parseSelbtnArgs([0, 42, 'A', 1, 7, 'B'], []);
  assert.deepEqual(parsed.items, [
    {index: 0, text: 'A', dispFlag: 1, colorMode: 7},
    {index: 1, text: 'B', dispFlag: 1, colorMode: -1},
  ]);
  assert.equal(parseSelbtnArgs([4294967297, 'A'], []).templateNo, 1, 'template slot is int32');
  const frac = parseSelbtnArgs(['A', 1.9, 2.9], []);
  assert.deepEqual(frac.items, [{index: 0, text: 'A', dispFlag: 1, colorMode: 2}]);
});

test('contracts selbtn template: anime pairs stay raw signed (stores at 0x69f1d3)', () => {
  const tpl = readSelbtnTemplate(
    new Map([
      ['SELBTN.000.OPEN_ANIME', '-2, -500'],
      ['SELBTN.000.MOJI_SIZE', '36'],
    ]),
    0,
  );
  assert.deepEqual(tpl.openAnime, [-2, -500]);
  assert.deepEqual(tpl.closeAnime, [1, 500], 'missing CLOSE_ANIME keeps the preset default');
  assert.equal(tpl.fontSize, 25, 'short MOJI_SIZE quad fails whole parse, preset 25 stands');
  assert.equal(tpl.lineWidth, 100);
});

test('contracts selbtn layout: int32 cursor wrap (0x5c1d96 adds)', () => {
  const cfg = new Map([
    ['SELBTN.000.BASE_POS', '0, 0'],
    ['SELBTN.000.REP_POS', '2147483647, 0'],
    ['SELBTN.000.ALIGN', '0, 0'],
  ]);
  const tpl = readSelbtnTemplate(cfg, 0);
  const items = [0, 1, 2].map((index) => ({index, text: 'x', dispFlag: 1, colorMode: -1}));
  const placed = layoutSelbtnItems(items, tpl, 100, 10);
  assert.deepEqual(
    placed.map((p) => p.x),
    [0, 2147483647, -2],
    'third cursor wraps signed 32-bit like the native add',
  );
  // Center alignment consumes the wrapped maxX/totalbox (0x5c1e1d..0x5c1e29):
  // total = 100 - repX + maxX = 100, offset = -50.
  cfg.set('SELBTN.000.ALIGN', '1, 0');
  const centered = layoutSelbtnItems(items, readSelbtnTemplate(cfg, 0), 100, 10);
  assert.deepEqual(
    centered.map((p) => p.x),
    [-50, 2147483597, -52],
  );
});

test('contracts msgbk: add_koe negative id and add_msg empty string are no-ops (0x680da3/0x65a85d)', () => {
  const state = {backlog: [], historyNext: false, historyPoints: new WeakMap()};
  assert.equal(executeSiglusMsgbkCommand(state, 4, [-5], [], ['s01'], 4), 0);
  assert.deepEqual(state.backlog, [], 'negative koe id js-guards before entry creation');
  assert.equal(executeSiglusMsgbkCommand(state, 3, [''], [], ['s01'], 4), 0);
  assert.deepEqual(state.backlog, [], 'empty add_msg string skips entry creation');
  assert.equal(executeSiglusMsgbkCommand(state, 3, ['hello'], [], ['s01'], 4), 0);
  assert.equal(state.backlog.length, 1);
  assert.deepEqual(state.backlog[0].text, [{text: 'hello'}]);
  // Positional >=3 add_koe form falls back to (0, -1) per the dispatcher.
  assert.equal(executeSiglusMsgbkCommand(state, 4, [5, 2, 99], [], ['s01'], 4), 0);
  assert.deepEqual(state.backlog[0].voices, [{id: 0, character: -1}]);
});

test('contracts msgbk: scene lookup is case-insensitive and rejects unknown scenes (0x555a25)', () => {
  const state = {backlog: [], historyNext: false, historyPoints: new WeakMap()};
  assert.equal(executeSiglusMsgbkCommand(state, 3, ['hi', 'S01'], [0], ['s01'], 4), 0);
  assert.equal(state.backlog.length, 1, 'S01 matches s01 in the scene table');
  const rejected = {backlog: [], historyNext: false, historyPoints: new WeakMap()};
  assert.equal(executeSiglusMsgbkCommand(rejected, 3, ['hi', 'nope'], [0], ['s01'], 4), 0);
  assert.deepEqual(rejected.backlog, [], 'lookup -1 skips the leaf (js at 0x555ce4)');
});

test('contracts msgbk: no_save named(2) drops the history point transfer', () => {
  const point = {scene: 'main'};
  const fresh = () => {
    const entry = {name: '', text: [{text: 'a'}], voices: []};
    const state = {backlog: [entry], historyNext: false, historyPoints: new WeakMap()};
    state.historyPoints.set(entry, point);
    return {state, entry};
  };
  const saved = fresh();
  executeSiglusMsgbkCommand(saved.state, 3, ['b'], [], ['s01'], 4);
  assert.equal(saved.state.historyPoints.get(saved.state.backlog[0]), point, 'point carries over');

  const nosave = fresh();
  executeSiglusMsgbkCommand(nosave.state, 3, ['b', 1], [2], ['s01'], 4);
  assert.equal(
    nosave.state.historyPoints.get(nosave.state.backlog[0]),
    undefined,
    'no_save_flag=1 drops the saved point for the mutated row',
  );
  assert.deepEqual(nosave.state.backlog[0].text, [{text: 'a'}, {text: 'b'}]);
});

test('contracts world spherical subs use the PE angle constants (0x56e942/0x56ea82)', () => {
  const {state} = makeState();
  const wcmd = (tail, ...args) => siglusWorldCommand(state, 38, 8, [38, 8, ...tail], args);
  wcmd([1]);
  const world = state.worldsByPage.get(38)[0];
  wcmd([-1, 0, 11], 100, 200, 300);
  // a1 = 900 decNow-degrees = 90 degrees, a2 = 0: sub 9 pulls x to
  // center_x - dist and keeps y/z (cos/sin at the PE constants).
  assert.equal(wcmd([-1, 0, 9], 100, 900, 0), 0);
  // 90 * [0xa86bf8] = 1.5707963146269321 (not pi/2), so cos*100 ~= 1.2e-6
  // and cvttsd2si truncates 299.9999987 toward zero to 299.
  assert.deepEqual(world.values.slice(0, 3), [0, 200, 299]);
});
