import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {siglusSyscomCommand} from '../dist/engines/siglus/syscom-commands.js';
import {
  resolveSiglusKoeModeDefault,
  siglusInitDefaults,
} from '../dist/engines/siglus/syscom-state.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';

// PE-pinned contracts for root-63 (syscom) config/playback/volume/
// sound_onoff/voice/koe_mode/jitan/font/screen/cursor-hide/dialog-confirm/
// local_extra_mode/local_extra_switch/global_extra_mode/
// global_extra_switch/object_disp/system_extra_value handlers on Anemoi
// SiglusEngine.exe 1.1.141.3 (SHA-256 checked before any PE read; the binary
// is never executed). Dispatcher 0x569f60 (`cmp eax,0x154` at 0x569f9c,
// unsigned `ja` default at 0x569fa1, `jmp [4*eax+0x56db3c]` at 0x569fa7).
// Runtime fixtures are plain-object states (no SiglusPlayer prototype in the
// chain) with a faithful SiglusAudio double (clamps [0,255], OOB sound
// channels are no-ops whose getters return 255/true, per audio.ts).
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
  return {bytes, u32, byte, operand, bodyHash};
}

// Dispatcher 0x569f60 jump table 0x56db3c, in-scope members only.
const SYSCOM_TABLE = new Map([
  [4, 0x56c1f6],
  [9, 0x56c23f],
  [10, 0x56d0a8],
  [14, 0x56cf37],
  [15, 0x56cf72],
  [17, 0x56cf96],
  [21, 0x56c2d6],
  [23, 0x56a564],
  [24, 0x56c496],
  [25, 0x56c605],
  [26, 0x56c2f9],
  [27, 0x56c4ae],
  [28, 0x56c618],
  [29, 0x56c31c],
  [30, 0x56c4c6],
  [31, 0x56c62b],
  [32, 0x56c33f],
  [33, 0x56c4de],
  [34, 0x56c63e],
  [35, 0x56c3d2],
  [36, 0x56c3ec],
  [37, 0x56c406],
  [38, 0x56c420],
  [39, 0x56c2b3],
  [40, 0x56c47e],
  [41, 0x56c5f2],
  [42, 0x56c6ab],
  [43, 0x56c6c5],
  [44, 0x56c6df],
  [45, 0x56c6f9],
  [46, 0x56cb52],
  [47, 0x56cb75],
  [48, 0x56cb90],
  [49, 0x56cba6],
  [50, 0x56cbdb],
  [51, 0x56cbf5],
  [52, 0x56cc1b],
  [53, 0x56cc29],
  [54, 0x56cc3f],
  [55, 0x56cc65],
  [56, 0x56cc73],
  [57, 0x56a587],
  [58, 0x56a5b1],
  [59, 0x56a5d8],
  [60, 0x56c3b8],
  [61, 0x56c691],
  [62, 0x56a601],
  [63, 0x56a628],
  [64, 0x56a651],
  [80, 0x56d073],
  [94, 0x56c757],
  [95, 0x56c797],
  [96, 0x56c7cd],
  [97, 0x56c77d],
  [98, 0x56c7e3],
  [99, 0x56c21d],
  [101, 0x56c52f],
  [102, 0x56c54a],
  [103, 0x56c565],
  [104, 0x56c580],
  [105, 0x56c59b],
  [106, 0x56c7b2],
  [107, 0x56cbc0],
  [108, 0x56d08d],
  [148, 0x56c7fd],
  [149, 0x56c823],
  [150, 0x56c83e],
  [152, 0x56caf8],
  [153, 0x56ca17],
  [154, 0x56ca31],
  [155, 0x56ca4c],
  [156, 0x56ca62],
  [157, 0x56ca7c],
  [158, 0x56ca97],
  [159, 0x56caad],
  [160, 0x56cac7],
  [161, 0x56cae2],
  [162, 0x56cb21],
  [163, 0x56cb3c],
  [164, 0x56cfba],
  [165, 0x56cff4],
  [166, 0x56d03a],
  [189, 0x56ce7b],
  [190, 0x56ceb6],
  [191, 0x56cefc],
  [263, 0x56c362],
  [264, 0x56c4f6],
  [265, 0x56c651],
  [266, 0x56c43a],
  [267, 0x56c5b6],
  [268, 0x56c713],
  [277, 0x56c385],
  [278, 0x56c50e],
  [279, 0x56c664],
  [280, 0x56c454],
  [281, 0x56c5d1],
  [282, 0x56c72d],
  [283, 0x56d327],
  [284, 0x56d373],
  [285, 0x56d389],
  [296, 0x56d3eb],
  [297, 0x56d43a],
  [298, 0x56d405],
  [299, 0x56d450],
  [300, 0x56a461],
  [301, 0x56a48d],
  [302, 0x56a4a5],
  [303, 0x56a4cf],
  [304, 0x56a50a],
  [305, 0x56a534],
  [306, 0x56a54c],
  [307, 0x56d420],
  [308, 0x56d46b],
  [311, 0x56cc89],
  [312, 0x56cca3],
  [313, 0x56ccbe],
  [317, 0x56ccd8],
  [318, 0x56ccee],
  [319, 0x56cd09],
  [326, 0x56d34b],
  [330, 0x56d9a5],
  [331, 0x56d9d6],
]);

test(
  'Anemoi syscom dispatcher bound and config jump-table targets at 0x56db3c',
  {skip: optional},
  () => {
    const {operand, u32, byte} = openAnemoi();
    assert.equal(u32(0x569f9d), 0x154, 'unsigned bound imm at 0x569f9c');
    const table = operand(0x569faa, 0x56db3c);
    for (const [member, va] of SYSCOM_TABLE) {
      assert.equal(u32(table + member * 4), va, '63.' + member);
    }
    // Success tail at 0x56db0f (`mov al,1` at 0x56db0f) is the target of the
    // set handlers' final jmp (e.g. message-speed set at 0x56cb70).
    assert.equal(byte(0x56cb70), 0xe9, 'set jmp opcode at 0x56cb70');
    assert.equal(0x56cb75 + (u32(0x56cb71) | 0), 0x56db0f);
  },
);

test('Anemoi clamp leaf 0x54ef90 and every config clamp immediate', {skip: optional}, () => {
  const {u32, byte, bodyHash} = openAnemoi();
  // Signed clamp leaf: val<min=>min (0x54ef96 jge), val>max=>max (cmovg).
  assert.equal(
    bodyHash(0x54ef90, 0x17),
    'd8c728fdc103f11d87e2089954e379e6fd24580037c54ba984536ff832eab2d5',
  );
  assert.equal(byte(0x56cb58), 0x64, 'message speed push 100 (46)');
  assert.equal(u32(0x56cbfc), 500, 'auto char wait push 500 (51)');
  assert.equal(u32(0x56cc46), 5000, 'auto min wait push 5000 (54)');
  assert.equal(u32(0x56c75d), 255, 'voice duck push 255 (94)');
  assert.equal(u32(0x56cafc), 100, 'voice speed min ecx=100 (152)');
  assert.equal(u32(0x56cb01), 300, 'voice speed push 300 (152)');
  assert.equal(u32(0x56c2b9), 255, 'ALL volume push 255 (39)');
  // set_message_speed body (clamp call at 0x56cb5c, store +0x13c).
  assert.equal(
    bodyHash(0x56cb52, 0x23),
    '28d049625a2c904ec7a9469c11be9671aa18e1c6cdf9b4b0c41ba1a199e8156f',
  );
  // Resets 52/55 jmp into the set tails: 52 body loads cfg+0xf840 then
  // `jmp 0x56cbfb`; the paired get (53) closes the 0x24-byte block.
  assert.equal(
    bodyHash(0x56cc1b, 0x24),
    '1f8a9545c65d11361684cc0ae3ecf6af8a963c3d798fa82f57db21cbaf04b29b',
  );
  assert.equal(
    bodyHash(0x56cc65, 0x24),
    '933fe0e8644683416dab6ac3988dd5746a6ba26a45ba21ce0b80226ed73c83c9',
  );
  // Voice-duck reset 95 copies cfg+0xf7d8 RAW (no clamp tail).
  assert.equal(
    bodyHash(0x56c797, 0x1b),
    '64ced3911206c8871613c6c8b5dc4e42d0d1d15f1e75f0ab084c5c47d4928eb2',
  );
  // ALL volume set body (clamp push 255 at 0x56c2b8, store +0x68).
  assert.equal(
    bodyHash(0x56c2b3, 0x1f),
    '18faea6248c65401c6ca99a58f84702fc198fb1276b94c6e5267712c9a60f82b',
  );
});

test('Anemoi koe/jitan/fullscreen handlers and preset-only cfg fields', {skip: optional}, () => {
  const {bytes, u32, byte, bodyHash} = openAnemoi();
  // set_koe_mode keeps {0,1,2} else 0 (0x56c803..0x56c811); init copies
  // cfg+0xf858 raw (0x56c823..0x56c833).
  assert.equal(
    bodyHash(0x56c7fd, 0x26),
    '6c5643376dd04e46c285425a1415f81cfa0643245f98408fc6942091bb685ed6',
  );
  assert.equal(
    bodyHash(0x56c823, 0x1b),
    'c8c589d829f952e7b12553f1dfab8368f3ebe33753305ab179ad71373c6b3478',
  );
  // cfg+0xf858 preset 0 (0x695874 imm at +6) and no KOE_MODE key string
  // anywhere in the binary: the field is never parsed from Gameexe.
  assert.equal(u32(0x69587a), 0, 'KOE_MODE cfg preset 0');
  assert.equal(bytes.indexOf(Buffer.from('KOE_MODE', 'utf16le')), -1);
  // Jitan set 153 (+0x154 setne) and voice-speed set 152 (clamp [100,300]).
  assert.equal(
    bodyHash(0x56ca17, 0x16),
    'fc0f2b33a3a883a0bd0475b36279ab4f10e262660c6db613f258f660ecf0b12a',
  );
  assert.equal(
    bodyHash(0x56caf8, 0x29),
    'c2b19ea0962bbb97b177fc7dfc2229c4c1da58e0c820315201ca3f3b7c8edf0a',
  );
  // Presets: voice speed 100 at 0x69586a; jitan bytes zero at
  // 0x69585a (word) / 0x695863 (byte).
  assert.equal(u32(0x695870), 100, 'voice speed cfg preset 100 (0x69586a)');
  assert.equal(byte(0x695861), 0, 'jitan cfg word preset 0 (0x69585a)');
  assert.equal(byte(0x695862), 0, 'jitan cfg word preset 0 (0x69585a)');
  // set_fullscreen (0x56c1f6): arg 0 -> 0x6241e0, arg 1 -> 0x6242e0, else
  // success tail. init_fullscreen (0x56c21d) branches on cfg+0xf794 == 1.
  assert.equal(
    bodyHash(0x56c1f6, 0x27),
    'e7169c67dea60b9490e72d2c28132a33750c275eb03f93a20e98ec56d2578df3',
  );
  assert.equal(
    bodyHash(0x56c21d, 0x22),
    '8437d1d3b60552944995e497ff569fcffe8758ffcedf921885b972501ff292ea',
  );
  // WINDOW_MODE loader normalizes to {0,1}: stores 1 at 0x69adb8, 0 at
  // 0x69adc7, retains preset 0 (0x695722) for any other %d.
  assert.equal(u32(0x69adbe), 1, 'window mode store 1');
  assert.equal(u32(0x69adc7 + 6), 0, 'window mode store 0');
  assert.equal(byte(0x696190), 1, 'dialog-confirm cfg word preset 1 (0x696189)');
});

test('Anemoi playback cfg presets and loader-validated ranges', {skip: optional}, () => {
  const {u32, bodyHash} = openAnemoi();
  // Preset stores in initializer 0x6957c8..: `mov [edi+disp],imm32`.
  assert.equal(u32(0x695825), 20, 'MESSAGE_SPEED preset 20 (0x69581f)');
  assert.equal(u32(0x69583b), 70, 'auto char wait preset 70 (0x695835)');
  assert.equal(u32(0x695845), 300, 'auto min wait preset 300 (0x69583f)');
  assert.equal(u32(0x6957ce), 192, 'BGMFADE_VOLUME preset 192 (0x6957c8)');
  // EXTRA_INT_VALUE.CNT loader validator call args: push 256 / push 0 at
  // 0x69a3ea/0x69a3ef into leaf 0x6a2d80 (min<=v<=max signed, jg fail).
  assert.equal(u32(0x69a3eb), 256, 'EXTRA_INT CNT validator max 256');
  assert.equal(u32(0x56d9bb), 0x194, '330 bounds idx by cfg+0x194');
  assert.equal(u32(0x56d9e8), 0x194, '331 bounds idx by the same cfg+0x194');
  assert.equal(
    bodyHash(0x56d9a5, 0x31),
    '6e4c116a012336a798bc256671144792922cdc437f7fdb7ba3c3fd9a82b6a426',
  );
  assert.equal(
    bodyHash(0x56d9d6, 0x2e),
    '8df9ca6b1abe9256c5a60e618f6cb8a276bf73ab2cf89b272c1356a12ff6484f',
  );
});

test('Anemoi extra-vector CNT presets, builders, and handler bodies', {skip: optional}, () => {
  const {u32, byte, bodyHash} = openAnemoi();
  // OBJECT_DISP/GLOBAL_EXTRA_SWITCH/GLOBAL_EXTRA_MODE counts are preset
  // to 4 (0x6959a8/0x695b04/0x695c58) and never re-stored, so the native
  // vectors always have size 4 and the signed idx bound is exactly <=3.
  assert.equal(u32(0x6959ae), 4, 'OBJECT_DISP.CNT preset 4');
  assert.equal(u32(0x695b0a), 4, 'GLOBAL_EXTRA_SWITCH.CNT preset 4');
  assert.equal(u32(0x695c5e), 4, 'GLOBAL_EXTRA_MODE.CNT preset 4');
  assert.equal(
    bodyHash(0x619720, 0x7f),
    'cc4afe48a60b193dca377a92ccc9260fdf4be2f6c540c3ad210514288914ffd3',
  );
  assert.equal(
    bodyHash(0x6197a0, 0x7e),
    '6f12f712c72bc3a108fda14a00d6de79a4001736393366a9e09491b436d3a2d3',
  );
  assert.equal(
    bodyHash(0x619820, 0x8d),
    '76bb7f7ce90f6121f6bce01cefea4be3d88f753cc74fc6fda979e1ae5dd8e4cb',
  );
  // object_disp set 189 / global mode set 164 bodies (signed js + jge
  // against vector byte/dword size).
  assert.equal(
    bodyHash(0x56ce7b, 0x3b),
    'f9dec24b21317c266bd98ad71902da3cc08c130c6f429a3502f14e290655b00d',
  );
  assert.equal(
    bodyHash(0x56cfba, 0x36),
    '357beea8df7bb015f45be26ff42708ba650cb377e01a20ec1efa9b4ff07a45bc',
  );
  // Local extra switch set 300 / mode set 23 bodies (unsigned cmp 3, ja).
  assert.equal(
    bodyHash(0x56a461, 0x2d),
    '41e6fa13aea0cdad0188c97c17418ff4fe9f5a9618be2278913b44d33a2764b6',
  );
  assert.equal(
    bodyHash(0x56a564, 0x22),
    'b07f19e31008e9a3200325826275ca24660b601d610fdd882c409c1430c27820',
  );
  // Local check leaves: unsigned idx>3 -> 0; check = exist && enable.
  assert.equal(
    bodyHash(0x66cbe0, 0x18),
    '8a129448988fcb273a642d41bc75e64875b84aa6422080a060a4040fa8c7b2b8',
  );
  assert.equal(
    bodyHash(0x66cc00, 0x15),
    'eb7ebbafdec50ee62a4e91859831b6797e674c600e177367b321019233726dcf',
  );
  assert.equal(
    bodyHash(0x66cc20, 0x21),
    '17e0c95957ebb0d592e646f4f54db94c2ee533352de0ef596fe5a5ad8333f0fd',
  );
  assert.equal(
    bodyHash(0x66cc50, 0x21),
    'cb7ac78570faaaba8eb7441189f20161e832a07e429ad36640c8d2c96ce3d6e3',
  );
  // Sound channel bound: unsigned cmp ch,0x1f (277 at 0x56c38b, 280 at
  // 0x56c45a); OOB get_sound_level returns 0xff (0x56c682), OOB
  // get_sound_onoff returns 1 (0x56af75).
  assert.equal(byte(0x56c38d), 0x1f, '277 channel bound imm8');
  assert.equal(byte(0x56c45c), 0x1f, '280 channel bound imm8');
  assert.equal(u32(0x56c683), 0xff, '279 OOB level ecx=0xff at 0x56c682');
  assert.equal(u32(0x56af76), 1, '282 OOB onoff ecx=1 at 0x56af75');
  // Font set name body and cursor-hide/dialog set bodies.
  assert.equal(
    bodyHash(0x56d327, 0x24),
    '9f0c9faf486dc7eaef63e0267873a0e975fc24a870e1586602376cf29c044300',
  );
  assert.equal(
    bodyHash(0x56cc89, 0x16),
    'c51c51dc3aafddb81c5015b36205f79579cabe30c4fa5c1b9cd4ad432788312d',
  );
  assert.equal(
    bodyHash(0x56d073, 0x16),
    'edb61109b23dcf1854d00df8756648681223bd052b315191e9107730999ce003',
  );
});

// --- Runtime harness ---------------------------------------------------------

function makeAudio() {
  const levels = new Map();
  const disabled = new Set();
  const soundLevels = new Map();
  const soundDisabled = new Set();
  const calls = [];
  return {
    calls,
    levels,
    disabled,
    soundLevels,
    soundDisabled,
    level: (kind) => levels.get(kind) ?? 255,
    setLevel: (kind, level) => {
      calls.push(['setLevel', kind, level]);
      if (level === undefined) levels.delete(kind);
      else levels.set(kind, Math.max(0, Math.min(255, level)));
    },
    enabled: (kind) => !disabled.has(kind),
    setEnabled: (kind, enabled) => {
      calls.push(['setEnabled', kind, enabled]);
      if (enabled ?? true) disabled.delete(kind);
      else disabled.add(kind);
    },
    soundLevel: (type) =>
      (type | 0) < 0 || (type | 0) >= 32 ? 255 : (soundLevels.get(type | 0) ?? 255),
    setSoundLevel: (type, level) => {
      calls.push(['setSoundLevel', type, level]);
      const ch = type | 0;
      if (ch < 0 || ch >= 32) return;
      if (level === undefined) soundLevels.delete(ch);
      else soundLevels.set(ch, Math.max(0, Math.min(255, level)));
    },
    soundEnabled: (type) =>
      (type | 0) < 0 || (type | 0) >= 32 ? true : !soundDisabled.has(type | 0),
    setSoundEnabled: (type, enabled) => {
      calls.push(['setSoundEnabled', type, enabled]);
      const ch = type | 0;
      if (ch < 0 || ch >= 32) return;
      if (enabled ?? true) soundDisabled.delete(ch);
      else soundDisabled.add(ch);
    },
    voiceStart: (...args) => calls.push(['voiceStart', ...args]),
    effectStart: (...args) => calls.push(['effectStart', ...args]),
    setVoiceDuck: (level) => calls.push(['setVoiceDuck', level]),
    volume: () => 1,
  };
}

function makeState(configEntries = [], extra = {}) {
  const audio = makeAudio();
  const state = {
    game: {
      config: new Map(configEntries),
      pack: {sceneNames: [], commandNames: []},
      saveKey: 'syscomcfg-test',
    },
    audio,
    display: {
      stage: {focus() {}, style: {cursor: ''}},
      fontChoices: [{name: 'Foo'}, {name: 'Bar'}],
      setMessageFont() {},
      setMessageDisplayed() {},
      setMessageFilter() {},
      setScenePaused() {},
      syncObjectButtonGroups() {},
      clearMessageFilterFiles() {},
      clearMessageFrameFiles() {},
      closeMessage() {},
      capturePng: async () => new Uint8Array([1, 2, 3]),
    },
    configuration: {
      joypad: async () => {},
      screen: async () => {},
      autoMode: async () => {},
      font: async () => {},
      moviePlayer: async (current) => current,
      shareCapture: async () => {},
    },
    vm: {
      assign() {},
      readIntList: () => [],
      writeIntList() {},
      returnFromHostScene() {},
      returnToMenu() {},
    },
    root: {dataset: {}},
    joypad: {settings: {swapAB: false, swapXY: false}, active: false},
    windowDisplay: {
      isExpanded: false,
      fullscreenLayout: 0,
      presentCalls: 0,
      setPresentation() {
        this.presentCalls++;
      },
      setFullscreen(value) {
        this.isExpanded = value;
      },
    },
    playback: {
      messageSpeed: 20,
      autoCharacterWait: 70,
      autoMinimumWait: 300,
      voiceDuckLevel: 192,
      messageNowait: false,
      voiceDuckEnabled: true,
    },
    playbackDefaults: {
      messageSpeed: 33,
      autoCharacterWait: 71,
      autoMinimumWait: 301,
      voiceDuckLevel: 193,
      messageNowait: true,
      voiceDuckEnabled: false,
    },
    options: new Map(),
    screenSettings: {fullscreen: false, fullscreenLayout: 0},
    defaultScreenSettings: {fullscreen: true, fullscreenLayout: 0},
    messageFont: {name: 'Custom', bold: false, shadow: 1, showProportional: false},
    defaultMessageFont: {name: 'DefaultFont', bold: true, shadow: 2, showProportional: false},
    moviePlayer: 'wmp',
    filterColor: [10, 20, 30, 40],
    filterDefaults: [0, 0, 0, 255],
    backlog: [],
    historyPoints: new WeakMap(),
    historyOpen: false,
    saves: new Map(),
    quickSaves: new Map(),
    endSaves: new Map(),
    innerSaves: new Map(),
    selectionSaves: [],
    systemCallActive: false,
    pendingLoadSound: false,
    pendingLoadWipe: false,
    pages: 0,
    readSkipEnabled: false,
    autoSkipEnabled: false,
    autoEnabled: false,
    userMessageHidden: false,
    messageHidden: false,
    dialogConfirmEnabled: true,
    systemMenuEnabled: true,
    mwndBtnTouchEnabled: true,
    messageButtonsEnabled: true,
    disabledMessageButtons: new Set(),
    localExtraSwitches: new Map(),
    localExtraSwitchEnable: new Map(),
    localExtraSwitchExist: new Map(),
    localExtraModeValues: new Map(),
    localExtraModeEnable: new Map(),
    localExtraModeExist: new Map(),
    globalExtraSwitches: new Map(),
    voiceMode: 0,
    voiceSpeedRate: 100,
    voiceSpeedSwitches: [false, false, false],
    lastKoeNo: -1,
    lastKoeChar: -1,
    pendingFrameWatchers: new Set(),
    pendingText: false,
    objectsDirty: false,
    timeStopped: false,
    mouseCursorNo: 0,
    pcmEvents: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    pendingButtonCalls: [],
    lastSelectionMessage: '',
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
    backButtonGroups: new Map(),
    decisions: new Map(),
    lastGroupResults: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    lastGroupActions: new Map(),
    messageFilterFiles: new Map(),
    messageFrameFiles: new Map(),
    mwndWindowOverrides: new Map(),
    sceneCounters: new Map(),
    persistOptions() {
      this.persisted = (this.persisted ?? 0) + 1;
    },
    writeSlot: async (slots, index, save) => slots.set(index, save),
    playSystemSound: async () => {},
    loadSave: () => {},
    stagePath: (path) => path,
    ...extra,
  };
  return state;
}

const cmd = (state, member, ...args) =>
  siglusSyscomCommand(state, member, {path: [63, member], args, named: []});

test('playback clamps: every boundary for 46/51/54 and setne nowait 49', async () => {
  const state = makeState();
  for (const [input, expected] of [
    [-1, 0],
    [0, 0],
    [1, 1],
    [99, 99],
    [100, 100],
    [101, 100],
    [1000, 100],
  ]) {
    assert.equal(await cmd(state, 46, input), 0);
    assert.equal(await cmd(state, 48), expected, `46(${input}) clamp leaf [0..100] at 0x56cb52`);
  }
  for (const [input, expected] of [
    [-1, 0],
    [0, 0],
    [499, 499],
    [500, 500],
    [501, 500],
  ]) {
    await cmd(state, 51, input);
    assert.equal(await cmd(state, 53), expected, `51(${input}) clamp [0..500] at 0x56cbf5`);
  }
  for (const [input, expected] of [
    [-1, 0],
    [0, 0],
    [4999, 4999],
    [5000, 5000],
    [5001, 5000],
  ]) {
    await cmd(state, 54, input);
    assert.equal(await cmd(state, 56), expected, `54(${input}) clamp [0..5000] at 0x56cc3f`);
  }
  await cmd(state, 49, 2);
  assert.equal(await cmd(state, 50), 1, '49 setne nowait (0x56cba6 cmp/setne)');
  await cmd(state, 49, 0);
  assert.equal(await cmd(state, 50), 0);
  await cmd(state, 49, -3);
  assert.equal(await cmd(state, 50), 1);
});

test('playback resets: 47 raw, 52/55 clamped through the set tail, 107 cfg byte', async () => {
  const state = makeState();
  // 47 copies cfg+0xf838 RAW at 0x56cb75: an out-of-clamp default survives.
  state.playbackDefaults.messageSpeed = 150;
  await cmd(state, 47);
  assert.equal(await cmd(state, 48), 150, '47 reset is a raw cfg copy (0x56cb75)');
  // 52 jmps 0x56cc27 -> 0x56cbfb: the cfg value is clamped [0..500] again.
  state.playbackDefaults.autoCharacterWait = 999;
  await cmd(state, 52);
  assert.equal(state.playback.autoCharacterWait, 500, '52 reset clamps cfg (0x56cc1b tail)');
  state.playbackDefaults.autoCharacterWait = -5;
  await cmd(state, 52);
  assert.equal(state.playback.autoCharacterWait, 0);
  state.playbackDefaults.autoCharacterWait = 71;
  await cmd(state, 52);
  assert.equal(state.playback.autoCharacterWait, 71);
  // 55 jmps 0x56cc71 -> 0x56cc45: clamp [0..5000].
  state.playbackDefaults.autoMinimumWait = 99999;
  await cmd(state, 55);
  assert.equal(state.playback.autoMinimumWait, 5000, '55 reset clamps cfg (0x56cc65 tail)');
  state.playbackDefaults.autoMinimumWait = -3;
  await cmd(state, 55);
  assert.equal(state.playback.autoMinimumWait, 0);
  state.playbackDefaults.autoMinimumWait = 301;
  await cmd(state, 55);
  assert.equal(state.playback.autoMinimumWait, 301);
  // 107 copies cfg byte +0xf83c raw (0x56cbc0).
  await cmd(state, 49, 0);
  await cmd(state, 107);
  assert.equal(state.playback.messageNowait, true);
});

test('voice duck: 94 clamps [0..255], 95 reset copies cfg RAW, 97/106 setne', async () => {
  const state = makeState();
  for (const [input, expected] of [
    [-1, 0],
    [0, 0],
    [254, 254],
    [255, 255],
    [256, 255],
    [5000, 255],
  ]) {
    await cmd(state, 94, input);
    assert.equal(await cmd(state, 96), expected, `94(${input}) clamp [0..255] at 0x56c757`);
  }
  // 95 at 0x56c797 copies cfg+0xf7d8 directly: no clamp on reset.
  state.playbackDefaults.voiceDuckLevel = 300;
  await cmd(state, 95);
  assert.equal(await cmd(state, 96), 300, '95 reset is a raw cfg copy (0x56c797)');
  state.playbackDefaults.voiceDuckLevel = 193;
  await cmd(state, 95);
  assert.equal(state.playback.voiceDuckLevel, 193);
  await cmd(state, 97, 0);
  assert.equal(await cmd(state, 98), 0);
  await cmd(state, 97, 4);
  assert.equal(await cmd(state, 98), 1, '97 setne duck onoff (0x56c77d)');
  await cmd(state, 106);
  assert.equal(state.playback.voiceDuckEnabled, false, '106 reset cfg byte (0x56c7b2)');
});

test('koe_mode: 148 keeps {0,1,2} else 0; 149 copies the cfg field raw', async () => {
  const state = makeState([['CONFIG.KOE_MODE', '2']]);
  for (const [input, expected] of [
    [0, 0],
    [1, 1],
    [2, 2],
    [3, 0],
    [-1, 0],
    [99, 0],
  ]) {
    await cmd(state, 148, input);
    assert.equal(await cmd(state, 150), expected, `148(${input}) at 0x56c7fd`);
  }
  // 149 (0x56c823) is a raw dword copy of cfg+0xf858: no {0,1,2} re-clamp.
  // (In the PE the field is preset-only 0; plain states model it via the map.)
  await cmd(state, 149);
  assert.equal(state.voiceMode, 2, '149 init copies cfg field (0x56c823)');
  state.game.config.set('CONFIG.KOE_MODE', '5');
  await cmd(state, 149);
  assert.equal(state.voiceMode, 5, '149 stores the cfg dword raw, unlike 148');
  state.game.config.set('CONFIG.KOE_MODE', '-3');
  await cmd(state, 149);
  assert.equal(state.voiceMode, -3);
  state.game.config.delete('CONFIG.KOE_MODE');
  await cmd(state, 149);
  assert.equal(state.voiceMode, 0, '149 absent key keeps preset 0');
  // The player-init helper still clamps to {0,1,2} (pinned by killers tests).
  assert.equal(resolveSiglusKoeModeDefault(new Map([['CONFIG.KOE_MODE', '5']])), 0);
  assert.equal(resolveSiglusKoeModeDefault(new Map([['CONFIG.KOE_MODE', '2']])), 2);
});

test('voice speed rate [100..300], reset preset 100, jitan switches 153..161', async () => {
  const state = makeState();
  for (const [input, expected] of [
    [-50, 100],
    [0, 100],
    [99, 100],
    [100, 100],
    [200, 200],
    [300, 300],
    [301, 300],
  ]) {
    await cmd(state, 152, input);
    assert.equal(
      await cmd(state, 163),
      expected,
      `152(${input}) clamp ecx=100 push=300 at 0x56caf8`,
    );
  }
  await cmd(state, 162);
  assert.equal(state.voiceSpeedRate, 100, '162 reset copies cfg preset 100 (0x56cb21)');
  for (let idx = 0; idx < 3; idx++) {
    const set = 153 + idx * 3;
    const reset = set + 1;
    const get = set + 2;
    await cmd(state, set, 1);
    assert.equal(await cmd(state, get), 1, `jitan ${idx} set -> get`);
    await cmd(state, set, 5);
    assert.equal(await cmd(state, get), 1, `jitan ${idx} setne on any nonzero`);
    await cmd(state, set, 0);
    assert.equal(await cmd(state, get), 0);
    await cmd(state, set, 1);
    await cmd(state, reset);
    assert.equal(await cmd(state, get), 0, `jitan ${idx} reset copies cfg preset byte 0`);
    assert.equal(state.voiceSpeedSwitches[idx], false);
  }
  assert.deepEqual(state.voiceSpeedSwitches, [false, false, false]);
});

test('volume levels/switches: all six kinds clamp [0,255], resets forward undefined', async () => {
  const state = makeState();
  const levels = [
    ['ALL', 39, 40, 41],
    ['BGM', 21, 24, 25],
    ['KOE', 26, 27, 28],
    ['PCM', 29, 30, 31],
    ['SE', 32, 33, 34],
    ['MOV', 263, 264, 265],
  ];
  for (const [kind, set, reset, get] of levels) {
    await cmd(state, set, 300);
    assert.equal(await cmd(state, get), 255, `${kind} level clamps to 255 (push 0xff handlers)`);
    await cmd(state, set, -2);
    assert.equal(await cmd(state, get), 0, `${kind} level clamps to 0`);
    await cmd(state, set, 128);
    assert.equal(await cmd(state, get), 128);
    await cmd(state, reset);
    assert.deepEqual(
      state.audio.calls.at(-1),
      ['setLevel', kind, undefined],
      `${kind} reset forwards undefined -> cfg dword copy (0x56c47e..)`,
    );
    assert.equal(await cmd(state, get), 255, `${kind} level back to cfg default`);
  }
  const switches = [
    ['ALL', 60, 101, 61],
    ['BGM', 35, 102, 42],
    ['KOE', 36, 103, 43],
    ['PCM', 37, 104, 44],
    ['SE', 38, 105, 45],
    ['MOV', 266, 267, 268],
  ];
  for (const [kind, set, reset, get] of switches) {
    await cmd(state, set, 0);
    assert.equal(await cmd(state, get), 0, `${kind} onoff set 0`);
    await cmd(state, set, 7);
    assert.equal(await cmd(state, get), 1, `${kind} onoff setne`);
    await cmd(state, reset);
    assert.deepEqual(
      state.audio.calls.at(-1),
      ['setEnabled', kind, undefined],
      `${kind} init forwards undefined -> cfg byte copy`,
    );
    assert.equal(await cmd(state, get), 1, `${kind} onoff back to cfg default`);
  }
});

test('sound_onoff channels 277..282: unsigned ch<=31 gate, OOB getters 255/true', async () => {
  const state = makeState();
  await cmd(state, 277, 5, 300);
  assert.equal(await cmd(state, 279, 5), 255, '277 level clamps [0..255] (0x56c385)');
  await cmd(state, 277, 5, 42);
  assert.equal(await cmd(state, 279, 5), 42);
  await cmd(state, 277, 31, 77);
  assert.equal(await cmd(state, 279, 31), 77, 'ch 31 is in range (cmp 0x1f at 0x56c38b)');
  await cmd(state, 277, 32, 9);
  assert.equal(state.audio.soundLevels.has(32), false, '277 ch 32 is a no-op (unsigned ja)');
  assert.equal(await cmd(state, 279, 32), 255, '279 OOB returns 0xff (0x56c682)');
  assert.equal(await cmd(state, 279, -1), 255, '279 negative ch wraps unsigned -> 255');
  await cmd(state, 278, 5);
  assert.equal(await cmd(state, 279, 5), 255, '278 init_sound_volume writes 255 (0x56c50e)');
  await cmd(state, 278, 32);
  assert.equal(await cmd(state, 279, 32), 255);

  await cmd(state, 280, 5, 0);
  assert.equal(await cmd(state, 282, 5), 0, '280 set_sound_onoff (0x56c454)');
  await cmd(state, 280, 5, 3);
  assert.equal(await cmd(state, 282, 5), 1, '280 setne');
  await cmd(state, 281, 5);
  assert.equal(await cmd(state, 282, 5), 1, '281 init writes 1 (0x56c5d1)');
  await cmd(state, 280, 5, 0);
  await cmd(state, 281, 5);
  assert.equal(await cmd(state, 282, 5), 1);
  await cmd(state, 280, 32, 0);
  assert.equal(state.audio.soundDisabled.has(32), false, '280 ch 32 no-op');
  assert.equal(await cmd(state, 282, 32), 1, '282 OOB returns 1 (0x56af75)');
  assert.equal(await cmd(state, 282, -1), 1);
});

test('font: name/bold/shadow set-get-reset, exact search 285', async () => {
  const state = makeState();
  let applied = 0;
  state.applyMessageFont = () => applied++;
  await cmd(state, 283, 'Bar');
  assert.equal(state.messageFont.name, 'Bar');
  assert.equal(applied, 1, '283 applies font (0x56d327 -> 0x680af0)');
  assert.equal(await cmd(state, 284), 'Bar');
  assert.equal(await cmd(state, 285, 'Foo'), 1, '285 exact hit (0x56d389)');
  assert.equal(await cmd(state, 285, 'foo'), 0, '285 is case-exact, not folded');
  assert.equal(await cmd(state, 285, 'Fo'), 0, '285 needs the full name');
  assert.equal(await cmd(state, 285, ''), 0);
  await cmd(state, 326);
  assert.equal(state.messageFont.name, 'DefaultFont', '326 init name cfg (0x56d34b)');
  await cmd(state, 296, 5);
  assert.equal(await cmd(state, 307), 1, '296 setne bold (0x56d3eb)');
  await cmd(state, 296, 0);
  assert.equal(await cmd(state, 307), 0);
  await cmd(state, 298);
  assert.equal(state.messageFont.bold, true, '298 init bold cfg byte (0x56d405)');
  await cmd(state, 297, 9);
  assert.equal(await cmd(state, 308), 9, '297 shadow raw dword (0x56d43a)');
  await cmd(state, 297, -4);
  assert.equal(await cmd(state, 308), -4, '297 shadow stores negative raw');
  await cmd(state, 299);
  assert.equal(state.messageFont.shadow, 2, '299 init shadow cfg (0x56d450)');
  state.display.fontChoices = [];
  assert.equal(await cmd(state, 285, 'Foo'), 0, '285 empty list never hits');
});

test('screen: 4 acts only on arg 0/1 (else no-op), 99 init, 9 get', async () => {
  const state = makeState();
  assert.equal(await cmd(state, 9), 0);
  await cmd(state, 4, 1);
  assert.equal(state.screenSettings.fullscreen, true, '4(1) fullscreen leaf 0x6242e0');
  assert.equal(await cmd(state, 9), 1);
  await cmd(state, 4, 0);
  assert.equal(state.screenSettings.fullscreen, false, '4(0) windowed leaf 0x6241e0');
  const presentBefore = state.windowDisplay.presentCalls;
  for (const arg of [2, -1, 99]) {
    assert.equal(await cmd(state, 4, arg), 0, `4(${arg}) still returns success`);
    assert.equal(state.screenSettings.fullscreen, false, `4(${arg}) is a native no-op (0x56c1f6)`);
  }
  assert.equal(
    state.windowDisplay.presentCalls,
    presentBefore,
    'out-of-range 4 does not re-apply screen settings',
  );
  await cmd(state, 4, 1);
  await cmd(state, 4, 2);
  assert.equal(state.screenSettings.fullscreen, true, '4(2) leaves fullscreen untouched');
  await cmd(state, 99);
  assert.equal(state.screenSettings.fullscreen, true, '99 init from cfg defaults');
  state.defaultScreenSettings.fullscreen = false;
  await cmd(state, 99);
  assert.equal(state.screenSettings.fullscreen, false);
});

test('cursor hide 311..313/317..319 and dialog confirm 10/80/108', async () => {
  const state = makeState([
    ['CONFIG.MOUSE_CURSOR_HIDE_ONOFF', '2'],
    ['CONFIG.MOUSE_CURSOR_HIDE_TIME', '1234'],
  ]);
  assert.equal(await cmd(state, 313), 1, '313 cfg ONOFF setne(%d) (loader 0x69b2e7)');
  await cmd(state, 311, 0);
  assert.equal(await cmd(state, 313), 0);
  await cmd(state, 311, 7);
  assert.equal(await cmd(state, 313), 1, '311 setne (0x56cc89)');
  await cmd(state, 311, 0);
  await cmd(state, 312);
  assert.equal(await cmd(state, 313), 1, '312 init restores cfg byte (0x56cca3)');
  assert.equal(await cmd(state, 319), 1234, '319 cfg TIME raw (loader 0x69b318)');
  await cmd(state, 317, -5);
  assert.equal(await cmd(state, 319), -5, '317 stores raw dword (0x56ccd8)');
  await cmd(state, 317, 1500.9);
  assert.equal(await cmd(state, 319), 1500, '317 truncates to int32');
  await cmd(state, 318);
  assert.equal(await cmd(state, 319), 1234, '318 init restores cfg (0x56ccee)');
  const bare = makeState();
  assert.equal(await cmd(bare, 319), 5000, '319 preset 5000 when key absent (0x695850)');
  assert.equal(await cmd(bare, 313), 0, '313 absent key -> preset byte 0');

  assert.equal(await cmd(bare, 10), 1);
  await cmd(bare, 80, 0);
  assert.equal(await cmd(bare, 10), 0, '80 setne dialog flag (0x56d073)');
  await cmd(bare, 80, 3);
  assert.equal(await cmd(bare, 10), 1, '80 any nonzero is on');
  await cmd(bare, 80, 0);
  await cmd(bare, 108);
  assert.equal(await cmd(bare, 10), 1, '108 init copies preset-1 cfg byte (0x56d08d)');
});

test('local extra switch 300..306: cfg fields, unsigned idx<=3 gate, check combos', async () => {
  const state = makeState([
    ['SYSCOMMENU.LOCAL_EXTRA_SWITCH.000', '1,1,0,L0'],
    ['SYSCOMMENU.LOCAL_EXTRA_SWITCH.001', '1,0,1,L1'],
    ['SYSCOMMENU.LOCAL_EXTRA_SWITCH.002', '0,1,1,L2'],
    ['SYSCOMMENU.LOCAL_EXTRA_SWITCH.003', '0,0,0,L3'],
  ]);
  // Default value reads field 2 (default_onoff, leaf 0x66cbe0).
  assert.equal(await cmd(state, 301, 0), 0);
  assert.equal(await cmd(state, 301, 1), 1);
  assert.equal(await cmd(state, 301, 3), 0);
  assert.equal(await cmd(state, 303, 0), 1, 'enable field 1');
  assert.equal(await cmd(state, 303, 1), 0);
  assert.equal(await cmd(state, 305, 2), 0, 'exist field 0');
  assert.equal(await cmd(state, 305, 0), 1);
  // check (306, leaf 0x66cc20): exist && enable over all four cfg combos.
  assert.equal(await cmd(state, 306, 0), 1, 'exist=1 enable=1 -> 1');
  assert.equal(await cmd(state, 306, 1), 0, 'exist=1 enable=0 -> 0');
  assert.equal(await cmd(state, 306, 2), 0, 'exist=0 enable=1 -> 0');
  assert.equal(await cmd(state, 306, 3), 0, 'exist=0 enable=0 -> 0');
  // Sets are setne bytes at runtime offsets; runtime wins over cfg.
  await cmd(state, 300, 1, 5);
  assert.equal(await cmd(state, 301, 1), 1);
  await cmd(state, 300, 1, 0);
  assert.equal(await cmd(state, 301, 1), 0, 'runtime 0 wins over cfg default 1');
  await cmd(state, 302, 1, 1);
  assert.equal(await cmd(state, 306, 1), 1, 'runtime enable flips check');
  await cmd(state, 304, 1, 0);
  assert.equal(await cmd(state, 306, 1), 0, 'runtime exist flips check back');
  // Unsigned gate: idx 4 and -1 (wraps huge) never read or write.
  for (const bad of [4, -1, 100]) {
    assert.equal(await cmd(state, 301, bad), 0, `301(${bad}) OOB -> 0 (leaf 0x66cbe5 ja)`);
    assert.equal(await cmd(state, 303, bad), 0);
    assert.equal(await cmd(state, 305, bad), 0);
    assert.equal(await cmd(state, 306, bad), 0);
    await cmd(state, 300, bad, 1);
    await cmd(state, 302, bad, 1);
    await cmd(state, 304, bad, 1);
  }
  assert.equal(state.localExtraSwitches.has(4), false);
  assert.equal(state.localExtraSwitchEnable.has(-1), false);
  assert.equal(state.localExtraSwitchExist.has(100), false);
  assert.equal(await cmd(state, 301, 3), 0, 'idx 3 untouched by OOB writes');
});

test('local extra mode 23/57/58/59/62/63/64: raw value, fields, unsigned gate', async () => {
  const state = makeState([
    ['SYSCOMMENU.LOCAL_EXTRA_MODE.000', '1,1,-3,M0'],
    ['SYSCOMMENU.LOCAL_EXTRA_MODE.001', '1,0,7,M1'],
    ['SYSCOMMENU.LOCAL_EXTRA_MODE.002', '0,1,9,M2'],
  ]);
  assert.equal(await cmd(state, 57, 0), -3, '57 default_value field 2 raw (0x56a587)');
  assert.equal(await cmd(state, 57, 1), 7);
  assert.equal(await cmd(state, 59, 1), 0, '59 enable field 1');
  assert.equal(await cmd(state, 63, 2), 0, '63 exist field 0');
  assert.equal(await cmd(state, 64, 0), 1, '64 check exist&&enable (0x66cc50)');
  assert.equal(await cmd(state, 64, 1), 0);
  assert.equal(await cmd(state, 64, 2), 0);
  await cmd(state, 23, 1, 42);
  assert.equal(await cmd(state, 57, 1), 42, '23 stores the mode value raw (0x56a564)');
  await cmd(state, 23, 1, -9);
  assert.equal(await cmd(state, 57, 1), -9, '23 keeps negatives raw');
  await cmd(state, 58, 1, 1);
  assert.equal(await cmd(state, 64, 1), 1, 'runtime enable flips check');
  for (const bad of [4, -1]) {
    assert.equal(await cmd(state, 57, bad), 0, `57(${bad}) OOB -> 0 (0x56a590 ja)`);
    assert.equal(await cmd(state, 59, bad), 0);
    assert.equal(await cmd(state, 63, bad), 0);
    assert.equal(await cmd(state, 64, bad), 0);
    await cmd(state, 23, bad, 5);
    await cmd(state, 58, bad, 1);
    await cmd(state, 62, bad, 1);
  }
  assert.equal(state.localExtraModeValues.has(4), false);
  assert.equal(state.localExtraModeEnable.has(-1), false);
  assert.equal(await cmd(state, 57, 3), 0, 'idx 3 has no cfg row -> 0');
});

test('global extra switch 14/15/17: signed bound vs preset-4 vector, ONOFF grammar', async () => {
  const state = makeState([
    ['CONFIG.GLOBAL_EXTRA_SWITCH.001.ONOFF', '2'],
    ['CONFIG.GLOBAL_EXTRA_SWITCH.003.ONOFF', '-1'],
    ['CONFIG.GLOBAL_EXTRA_SWITCH.004.ONOFF', '1'],
  ]);
  assert.equal(await cmd(state, 17, 1), 1, 'ONOFF setne(%d): "2" is on (loader 0x69b3c5)');
  assert.equal(await cmd(state, 17, 3), 1, '"-1" is on');
  assert.equal(await cmd(state, 17, 0), 0, 'absent entry preset byte 0');
  assert.equal(await cmd(state, 17, 4), 0, 'idx >= vector size 4 -> 0 (0x56cf96 -> 0x56a5a5)');
  assert.equal(await cmd(state, 17, -1), 0, 'negative idx signed js -> 0');
  const persistedBefore = state.persisted ?? 0;
  await cmd(state, 14, 4, 1);
  assert.equal(state.globalExtraSwitches.has(4), false, 'OOB set is a no-op (0x56cf3f)');
  assert.equal(state.persisted ?? 0, persistedBefore, 'OOB set does not persist');
  await cmd(state, 14, 3, 0);
  assert.equal(await cmd(state, 17, 3), 0);
  await cmd(state, 15, 3);
  assert.equal(await cmd(state, 17, 3), 1, '15 init restores cfg byte (0x56cf72)');
  await cmd(state, 14, 1, 9);
  assert.equal(await cmd(state, 17, 1), 1, '14 setne stores boolean');
  // A player-provided globalExtraSwitch hook wins over the map/cfg.
  const hooked = makeState();
  hooked.globalExtraSwitch = (slot) => slot === 2;
  assert.equal(await cmd(hooked, 17, 2), 1);
  assert.equal(await cmd(hooked, 17, 1), 0);
});

test('global extra mode 164/165/166 and object_disp 189/190/191 bounds', async () => {
  const state = makeState([
    ['CONFIG.GLOBAL_EXTRA_MODE.001.MODE', '4'],
    ['CONFIG.GLOBAL_EXTRA_MODE.004.MODE', '8'],
    ['CONFIG.OBJECT_DISP.002.ONOFF', '3'],
    ['CONFIG.OBJECT_DISP.004.ONOFF', '1'],
  ]);
  assert.equal(await cmd(state, 166, 1), 4, '166 cfg MODE default (0x56d03a)');
  assert.equal(await cmd(state, 166, 4), 0, '166 idx>=4 -> 0 even with cfg row (0x56d060)');
  assert.equal(await cmd(state, 166, -1), 0);
  await cmd(state, 164, 1, 9);
  assert.equal(await cmd(state, 166, 1), 9, '164 stores raw dword (0x56cfba)');
  await cmd(state, 164, 1, -2);
  assert.equal(await cmd(state, 166, 1), -2, '164 keeps negatives raw');
  await cmd(state, 165, 1);
  assert.equal(await cmd(state, 166, 1), 4, '165 init restores cfg (0x56cff4)');
  await cmd(state, 164, 4, 3);
  assert.equal(state.localExtraModes?.has(4) ?? false, false, '164 OOB set no-op');

  assert.equal(await cmd(state, 191, 2), 1, '191 ONOFF setne(%d) "3" (loader 0x69b368)');
  assert.equal(await cmd(state, 191, 4), 0, '191 idx>=4 -> 0 (0x56cf1f)');
  assert.equal(await cmd(state, 191, -1), 0);
  await cmd(state, 189, 2, 0);
  assert.equal(await cmd(state, 191, 2), 0);
  await cmd(state, 189, 2, 5);
  assert.equal(await cmd(state, 191, 2), 1, '189 setne boolean byte');
  await cmd(state, 190, 2);
  assert.equal(await cmd(state, 191, 2), 1, '190 init restores cfg byte (0x56ceb6)');
  await cmd(state, 189, 9, 1);
  assert.equal(state.objectDispFlags?.has(9) ?? false, false, '189 OOB set no-op');
});

test('system extra values 330/331: both bound by INT CNT cfg+0x194 [0..256]', async () => {
  const state = makeState([
    ['SYSTEM.EXTRA_INT_VALUE.CNT', '2'],
    ['SYSTEM.EXTRA_STR_VALUE.CNT', '5'],
    ['SYSTEM.EXTRA_INT_VALUE.000', '42'],
    ['SYSTEM.EXTRA_INT_VALUE.001', '-7'],
    ['SYSTEM.EXTRA_INT_VALUE.002', '77'],
    ['SYSTEM.EXTRA_STR_VALUE.000', '"BG"'],
    ['SYSTEM.EXTRA_STR_VALUE.001', '"TK"'],
    ['SYSTEM.EXTRA_STR_VALUE.004', '"OOB"'],
  ]);
  assert.equal(await cmd(state, 330, 0), 42);
  assert.equal(await cmd(state, 330, 1), -7);
  assert.equal(await cmd(state, 330, 2), 0, '330 idx>=CNT -> 0 (0x56d9b9 cmp cfg+0x194)');
  assert.equal(await cmd(state, 330, -1), 0);
  assert.equal(await cmd(state, 331, 0), 'BG');
  assert.equal(await cmd(state, 331, 1), 'TK');
  assert.equal(await cmd(state, 331, 4), '', '331 also bounds by INT CNT, not STR CNT (0x56d9e6)');
  assert.equal(await cmd(state, 331, -1), '');
  state.game.config.set('SYSTEM.EXTRA_INT_VALUE.CNT', '256');
  state.game.config.set('SYSTEM.EXTRA_INT_VALUE.255', '12345');
  assert.equal(await cmd(state, 330, 255), 12345, 'CNT=256 admits idx 255 (validator <=256)');
  assert.equal(await cmd(state, 330, 256), 0);
  state.game.config.set('SYSTEM.EXTRA_INT_VALUE.CNT', '257');
  assert.equal(await cmd(state, 330, 0), 0, 'CNT>256 retains preset 0 (validator 0x6a2d80)');
  state.game.config.set('SYSTEM.EXTRA_INT_VALUE.CNT', '-1');
  assert.equal(await cmd(state, 330, 0), 0, 'CNT<0 retains preset 0');
  state.game.config.delete('SYSTEM.EXTRA_STR_VALUE.000');
  state.game.config.set('SYSTEM.EXTRA_INT_VALUE.CNT', '1');
  assert.equal(await cmd(state, 331, 0), '', '331 missing STR row -> empty string');
});

test('init_syscom_flag (5): clears toggles/menus/local-extras, keeps globals', async () => {
  const state = makeState([['SYSCOMMENU.SAVE', '1,1']]);
  state.readSkipEnabled = true;
  state.autoSkipEnabled = true;
  state.userMessageHidden = true;
  state.localExtraSwitches.set(0, 1);
  state.localExtraSwitchEnable.set(1, 1);
  state.localExtraSwitchExist.set(2, 1);
  state.localExtraModeValues.set(0, 9);
  state.localExtraModeEnable.set(1, 1);
  state.localExtraModeExist.set(2, 1);
  state.globalExtraSwitches.set(1, false);
  await cmd(state, 251, 0);
  assert.equal(await cmd(state, 252), 0);
  assert.equal(await cmd(state, 5), 0);
  assert.equal(state.readSkipEnabled, false, 'leaf 0x66b460 zeroes toggle dword');
  assert.equal(state.autoSkipEnabled, false);
  assert.equal(state.userMessageHidden, false);
  assert.equal(state.syscomMenus, undefined, 'menu flags re-read from cfg');
  assert.equal(await cmd(state, 252), 1, 'SAVE enable back to cfg default');
  assert.equal(state.localExtraSwitches.size, 0);
  assert.equal(state.localExtraSwitchEnable.size, 0);
  assert.equal(state.localExtraSwitchExist.size, 0);
  assert.equal(state.localExtraModeValues.size, 0);
  assert.equal(state.localExtraModeEnable.size, 0);
  assert.equal(state.localExtraModeExist.size, 0);
  assert.equal(
    state.globalExtraSwitches.get(1),
    false,
    'global extra vector survives init (0x66b460)',
  );
});

test('siglusInitDefaults presets match the PE initializer stores', () => {
  const empty = siglusInitDefaults(new Map());
  assert.equal(empty.playbackDefaults.messageSpeed, 20, 'preset 20 at 0x69581f');
  assert.equal(empty.playbackDefaults.autoCharacterWait, 70, 'preset 70 at 0x695835');
  assert.equal(empty.playbackDefaults.autoMinimumWait, 300, 'preset 300 at 0x69583f');
  assert.equal(empty.playbackDefaults.voiceDuckLevel, 192, 'preset 192 at 0x6957c8');
  assert.equal(empty.playbackDefaults.voiceDuckEnabled, true, 'BGMFADE_ONOFF preset 1');
  assert.equal(empty.playbackDefaults.messageNowait, false);
  assert.equal(empty.fontShadow, 2, 'FONT.SHADOW preset 2');
  assert.equal(empty.fontBold, false);
  assert.equal(empty.fullscreen, false, 'WINDOW_MODE preset 0 at 0x695722');
  // Raw (unvalidated) MESSAGE_SPEED store at 0x69b254.
  assert.equal(
    siglusInitDefaults(new Map([['CONFIG.MESSAGE_SPEED', '150']])).playbackDefaults.messageSpeed,
    150,
  );
  // BGMFADE_VOLUME validated unsigned [0..255] (0x69afdc store after 0x6a2b40).
  assert.equal(
    siglusInitDefaults(new Map([['CONFIG.BGMFADE_VOLUME', '300']])).playbackDefaults.voiceDuckLevel,
    192,
  );
  assert.equal(
    siglusInitDefaults(new Map([['CONFIG.BGMFADE_VOLUME', '-1']])).playbackDefaults.voiceDuckLevel,
    192,
  );
  assert.equal(
    siglusInitDefaults(new Map([['CONFIG.BGMFADE_VOLUME', '255']])).playbackDefaults.voiceDuckLevel,
    255,
  );
  // FONT.SHADOW validated [0..3] else preset 2.
  assert.equal(siglusInitDefaults(new Map([['CONFIG.FONT.SHADOW', '3']])).fontShadow, 3);
  assert.equal(siglusInitDefaults(new Map([['CONFIG.FONT.SHADOW', '5']])).fontShadow, 2);
  // WINDOW_MODE loader stores only 0/1 (0x69adad..0x69add1): 2 retains preset.
  assert.equal(siglusInitDefaults(new Map([['CONFIG.WINDOW_MODE', '1']])).fullscreen, true);
  assert.equal(siglusInitDefaults(new Map([['CONFIG.WINDOW_MODE', '2']])).fullscreen, false);
});

test('plain-object prototype .call() drives extracted syscom config handlers', async () => {
  const plain = makeState();
  plain.unhandledCommands = new Map();
  const viaProto = (member, ...args) =>
    SiglusPlayer.prototype.command.call(plain, {path: [63, member], args, named: []});
  assert.equal(await viaProto(46, 200), 0);
  assert.equal(plain.playback.messageSpeed, 100, 'clamp applies through prototype delegation');
  assert.equal(await viaProto(4, 2), 0);
  assert.equal(plain.screenSettings.fullscreen, false, '4(2) no-op through prototype too');
  assert.equal(await cmd(plain, 341), undefined, 'member > 0x154 bound is unhandled');
  assert.equal(await cmd(plain, 999), undefined);
});
