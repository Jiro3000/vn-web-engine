import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  siglusNewestSlot,
  siglusQuickUnifiedSlot,
  siglusSaveCount,
  siglusUnifiedSlot,
} from '../dist/engines/siglus/save-slots.js';
import {siglusSyscomCommand} from '../dist/engines/siglus/syscom-commands.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';

// PE-pinned contracts for root-63 (syscom) save-family handlers on Anemoi
// SiglusEngine.exe 1.1.141.3 (SHA-256 checked before any PE read; the binary
// is never executed): save 249 / quick_save 18, load 256 / quick_load 20,
// end_save 271 / end_load 269 / end_exist 270, inner_save..del 272..276,
// newest 79/170, and every getter (exist 69/169, dates 70..77/171..178,
// title 78/179, comment 131/132 + set 180/181, message 129/130/324/325,
// append_dir/name 320..323, custom values 182..185) over the unified slot
// space (getter 0x65cf60, exist 0x65d000, total SAVE+QUICK+END), plus the
// SYSCOMMENU.* availability family 194..262 and the return/end commands
// 228/235/242. Dispatcher 0x569f60 (`cmp eax,0x154` at 0x569f9c, unsigned
// `ja` default at 0x569fa1, `jmp [4*eax+0x56db3c]` at 0x569fa7).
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

// Dispatcher 0x569f60 jump table 0x56db3c, save-family members in scope.
const SYSCOM_TABLE = new Map([
  [18, 0x56adf1],
  [19, 0x56be5d],
  [20, 0x56ae24],
  [22, 0x56be3f],
  [65, 0x56becf],
  [66, 0x56bea2],
  [67, 0x56be21],
  [68, 0x56b151],
  [69, 0x56b216],
  [70, 0x56b22e],
  [71, 0x56b265],
  [72, 0x56b29c],
  [73, 0x56b2d3],
  [74, 0x56b30a],
  [75, 0x56b341],
  [76, 0x56b378],
  [77, 0x56b3af],
  [78, 0x56b3e6],
  [79, 0x56b17d],
  [128, 0x56be75],
  [129, 0x56b438],
  [130, 0x56ba25],
  [131, 0x56b4b9],
  [132, 0x56babf],
  [168, 0x56b167],
  [169, 0x56b7a5],
  [170, 0x56b1d1],
  [171, 0x56b7c8],
  [172, 0x56b80a],
  [173, 0x56b84c],
  [174, 0x56b88e],
  [175, 0x56b8d0],
  [176, 0x56b912],
  [177, 0x56b954],
  [178, 0x56b996],
  [179, 0x56b9d8],
  [180, 0x56b4fb],
  [181, 0x56bb0c],
  [182, 0x56b648],
  [183, 0x56b57e],
  [184, 0x56bba5],
  [185, 0x56bc88],
  [194, 0x56a67d],
  [195, 0x56a694],
  [196, 0x56a6ab],
  [197, 0x56a6c2],
  [198, 0x56a6d9],
  [200, 0x56a1e1],
  [201, 0x56a207],
  [202, 0x56a21d],
  [203, 0x56a232],
  [204, 0x56a249],
  [205, 0x56a25e],
  [206, 0x56a275],
  [207, 0x56a287],
  [208, 0x56a29e],
  [209, 0x56a2b5],
  [210, 0x56a2cc],
  [211, 0x56a2e3],
  [212, 0x56a2fa],
  [213, 0x56a311],
  [214, 0x56a323],
  [215, 0x56a33d],
  [216, 0x56a357],
  [217, 0x56a36e],
  [218, 0x56a385],
  [219, 0x56a39c],
  [220, 0x56a3b3],
  [221, 0x56a3c5],
  [222, 0x56a3dc],
  [223, 0x56a3f3],
  [224, 0x56a40a],
  [225, 0x56a421],
  [226, 0x56a438],
  [227, 0x56a44f],
  [228, 0x56a705],
  [230, 0x56a734],
  [231, 0x56a74b],
  [232, 0x56a762],
  [233, 0x56a779],
  [234, 0x56a790],
  [235, 0x56a7a2],
  [237, 0x56a7fe],
  [238, 0x56a815],
  [239, 0x56a82c],
  [240, 0x56a843],
  [241, 0x56a85a],
  [242, 0x56a882],
  [244, 0x56a8c2],
  [245, 0x56a8d9],
  [246, 0x56a8f0],
  [247, 0x56a907],
  [248, 0x56a91e],
  [249, 0x56ad88],
  [251, 0x56aca0],
  [252, 0x56acb7],
  [253, 0x56acce],
  [254, 0x56ace5],
  [255, 0x56acfc],
  [256, 0x56adbb],
  [258, 0x56ad1a],
  [259, 0x56ad31],
  [260, 0x56ad48],
  [261, 0x56ad5f],
  [262, 0x56ad76],
  [269, 0x56ae80],
  [270, 0x56be0b],
  [271, 0x56ae5a],
  [272, 0x56aeaf],
  [273, 0x56af84],
  [274, 0x56afdf],
  [275, 0x56b03c],
  [276, 0x56afc5],
  [310, 0x56b0f7],
  [320, 0x56b721],
  [321, 0x56b763],
  [322, 0x56bd71],
  [323, 0x56bdbe],
  [324, 0x56b477],
  [325, 0x56ba72],
]);

test(
  'Anemoi syscom dispatcher bound and save-family jump-table targets at 0x56db3c',
  {skip: optional},
  () => {
    const {operand, u32} = openAnemoi();
    assert.equal(u32(0x569f9d), 0x154, 'unsigned bound imm at 0x569f9c');
    const table = operand(0x569faa, 0x56db3c);
    for (const [member, va] of SYSCOM_TABLE) {
      assert.equal(u32(table + member * 4), va, '63.' + member);
    }
  },
);

test('Anemoi SYSCOMMENU byte displacements and availability leaf bodies', {skip: optional}, () => {
  const {byte, u32, bodyHash} = openAnemoi();
  const callTarget = (at) => at + 5 + (u32(at + 1) | 0);
  // set-enable / set-exist store disp8s in the [0xae19e0] menu block:
  // enable is written by the group's first member, exist by the third.
  const menuBytes = [
    [194, 0x56a68c, 0xf],
    [196, 0x56a6ba, 0xe],
    [202, 0x56a22d, 0x5],
    [204, 0x56a259, 0x4],
    [209, 0x56a2c4, 0x9],
    [211, 0x56a2f2, 0x8],
    [216, 0x56a366, 0xb],
    [218, 0x56a394, 0xa],
    [223, 0x56a402, 0xd],
    [225, 0x56a430, 0xc],
    [230, 0x56a743, 0x15],
    [232, 0x56a771, 0x14],
    [237, 0x56a80d, 0x1d],
    [239, 0x56a83b, 0x1c],
    [244, 0x56a8d1, 0x1f],
    [246, 0x56a8ff, 0x1e],
    [251, 0x56acaf, 0x11],
    [253, 0x56acdd, 0x10],
    [258, 0x56ad29, 0x13],
    [260, 0x56ad57, 0x12],
  ];
  for (const [member, at, disp] of menuBytes) {
    assert.equal(byte(at + 2), disp, '63.' + member + ' menu byte +' + disp.toString(16));
  }
  // Availability leaves: MSG_BACK 0x66b8d0 (+0xf/+0xe, backlog>0 at
  // [0xae1a90]+0x148, script byte +0x34e==0), READ_SKIP 0x66b750 (+5/+4 with
  // the three-way read-page gate), AUTO_SKIP 0x66b7b0, AUTO_MODE 0x66b7d0,
  // HIDE_MWND 0x66b7f0 (+0xd/+0xc, +0x34d==0), SAVE 0x66bad0
  // (+0x11/+0x10 + snapshot stack), LOAD 0x66bc50 (+0x13/+0x12),
  // RETURN_SEL 0x66c970 (+0x15/+0x14 + selection stack [0xbc]vs[0xc0]).
  const leaves = new Map([
    [0x66b8d0, [0x32, 'f196c3d044493013da8537cdf63c9cf82d6dbb99f943d21550a615c1a41a0c51']],
    [0x66b750, [0x53, 'fa28ff0c21b8b2f2f83d89121094fc47df4dad4402c3539c3cddd8a1b2ecdb21']],
    [0x66b7b0, [0x16, '79580d8b54e8b7dcc9e189cd615a02763d79f54d085f02eea5a24f19c4eaee8b']],
    [0x66b7d0, [0x16, 'b54f1be1ab903df5ba8127e4091b69b1c9e12f36cdbc1e2e4c3e18c14b20a504']],
    [0x66b7f0, [0x24, 'b60c381b149ee19c784f98ce38a99cb30e423a2a8e26f6723024beca70068b6f']],
    [0x66bad0, [0x2a, 'acdb0c9cb0129298910eb2e8c0833e146285b0cc6ab5ad7c87876ed4130a37a7']],
    [0x66bc50, [0x16, '7347f914e948c6b92cabffadf09d7c08fcb22c12a3ba842d2803e839571bcc2d']],
    [0x66c970, [0x2a, 'eb70d6ef99de5d02e37cd505cfe4c5c1c6f35967b00ce36ea2b17479b96213a7']],
  ]);
  for (const [va, [size, hash]] of leaves) {
    assert.equal(bodyHash(va, size), hash, 'leaf 0x' + va.toString(16));
  }
  // The generic check cases (AUTO_SKIP 213 -> 0x66b7b0, AUTO_MODE 220 ->
  // 0x66b7d0, HIDE_MWND 227 -> 0x66b7f0) call those leaves directly.
  assert.equal(callTarget(0x56a311), 0x66b7b0, '213 calls AUTO_SKIP leaf');
  assert.equal(callTarget(0x56a3b3), 0x66b7d0, '220 calls AUTO_MODE leaf');
  assert.equal(callTarget(0x56a44f), 0x66b7f0, '227 calls HIDE_MWND leaf');
});

test('Anemoi save-count presets, validator ranges and cfg field offsets', {skip: optional}, () => {
  const {u32, byte} = openAnemoi();
  // Loader presets (initializer stores at 0x696318.., imm at store+6):
  // SAVE.CNT +0x1482c = 10, QUICK_SAVE.CNT +0x14830 = 3, END_SAVE.CNT
  // +0x14834 = 0, INNER_SAVE.CNT +0x14838 = 0, MESSAGE_BACK_SAVE.CNT
  // +0x14840 = 0, SEL_SAVE.CNT +0x14848 = 1.
  assert.equal(u32(0x69631e), 10, 'SAVE.CNT preset 10 (0x696318)');
  assert.equal(u32(0x69632e), 3, 'QUICK_SAVE.CNT preset 3 (0x696328)');
  assert.equal(u32(0x696338), 0, 'END_SAVE.CNT preset 0 (0x696332)');
  assert.equal(u32(0x69634c), 0, 'MESSAGE_BACK_SAVE.CNT preset 0 (0x696346)');
  assert.equal(u32(0x69636f), 0, 'INNER_SAVE.CNT preset 0 (0x696369)');
  assert.equal(u32(0x696360), 1, 'SEL_SAVE.CNT preset 1 (0x69635a)');
  // Validator pushes into leaf 0x6a2d80 (min 0 always): SAVE/QUICK/
  // MESSAGE_BACK push 0x2710, END_SAVE push 1 (imm8), INNER_SAVE push 0x64.
  assert.equal(u32(0x69cc41), 10000, 'SAVE.CNT validator max 10000 (0x69cc40)');
  assert.equal(u32(0x69cc88), 10000, 'QUICK_SAVE.CNT validator max 10000 (0x69cc87)');
  assert.equal(byte(0x69cccf), 1, 'END_SAVE.CNT validator max 1 (push imm8 0x69ccce)');
  assert.equal(byte(0x69cd13), 0x64, 'INNER_SAVE.CNT validator max 100 (0x69cd12)');
  assert.equal(u32(0x69cd57), 10000, 'MESSAGE_BACK_SAVE.CNT validator max (0x69cd56)');
  // Member field reads: 68 reads +0x1482c (0x56b157), 168 reads +0x14830
  // (0x56b16d); 270 adds +0x14830 at 0x56be16 before +0x1482c at 0x56b7b0.
  assert.equal(u32(0x56b159), 0x1482c, '68 SAVE.CNT field');
  assert.equal(u32(0x56b16f), 0x14830, '168 QUICK_SAVE.CNT field');
  assert.equal(u32(0x56be18), 0x14830, '270 adds QUICK_SAVE.CNT');
  assert.equal(u32(0x56b7b2), 0x1482c, '270/169 add SAVE.CNT');
});

test('Anemoi unified getter/exist leaves and save/load case bodies', {skip: optional}, () => {
  const {u32, bodyHash} = openAnemoi();
  // Getter 0x65cf60: zero the 0x122c record (memset at 0x65cf6a), js fail
  // (0x65cf7c), total = +0x14834+0x14830+0x1482c (0x65cf83..0x65cf8f),
  // jle fail at 0x65cf97, then delegate to 0x6b2360.
  assert.equal(
    bodyHash(0x65cf60, 0x58),
    'b1cb240cd78c2bfe449fcd5b47ac13f30be4521665bb7bbf367b1ab05b87cdd9',
  );
  // Exist leaf 0x65d000: same signed total bound before 0x6b24c0.
  assert.equal(
    bodyHash(0x65d000, 0x3c),
    'ea399778adbb05e5634b44af1572eed25f693984d2fbd01c2519b893fca46bd1',
  );
  // Dispatcher cases: save 249 (dl=setne arg1 prompt flag, push setne arg2
  // SE), quick_save 18 (same, SAVE.CNT added inside leaf 0x66bf30),
  // load 256 / quick_load 20 (dl=setne arg1 confirm, pushes arg3 then arg2),
  // end_save 271 (cl=setne arg0 confirm, dl=setne arg1 SE), end_load 269
  // (cl=arg0 confirm, dl=arg1 SE, push arg2 wipe), end_game 242
  // ([esi]==1 form reads arg2 SE), return_sel 228 (cl=arg0 prompt,
  // dl=arg1 SE.007, push arg2 wipe).
  const cases = new Map([
    [0x56ad88, [0x33, 'e93b3f950086c83ff94448cf5a546fa07fb2e22e050ac6133d7a2a6598e5babb']],
    [0x56adf1, [0x33, 'a65aed171b868a73872db6c0efb164db0eef82f5c7932d01f6959219d4ec8f7b']],
    [0x56adbb, [0x36, 'f2e374dd244cb0657988bb9a0283d5c26741c3a5810cbaf277b55ff45eeb33c7']],
    [0x56ae24, [0x36, '228cc1c4740efcb3cd67195647bd0564a0d57e7f67d304961642e62972771449']],
    [0x56ae5a, [0x26, 'd00272ab555552395648e19122f95167b9bb4ba172eec208f72d84fde939bf13']],
    [0x56ae80, [0x2f, '72e474f405dfc43f4090500e965c34ddfa070388d70831667bff6cb9d67dd771']],
    [0x56a882, [0x40, '80f3857414c76602479806142f5e8c9de2edb5b2177d7436f83241dbc2689866']],
    [0x56a705, [0x2f, '23add371c2f62f7d92889bfdd9d58a0c0e3182ac0ee5a90c0e28ae44e94a386d']],
  ]);
  for (const [va, [size, hash]] of cases) {
    assert.equal(bodyHash(va, size), hash, 'case 0x' + va.toString(16));
  }
  // Prompt gates read the +0x19b dialog-confirm byte: save leaf 0x66bc70
  // (disp32 at 0x66bcd2) and load leaf 0x66be60 (disp32 at 0x66beb5).
  assert.equal(u32(0x66bcd2), 0x19b, 'save prompt +0x19b gate');
  assert.equal(u32(0x66beb5), 0x19b, 'load prompt +0x19b gate');
});

// --- Runtime harness ---------------------------------------------------------

function makeAudio() {
  const calls = [];
  return {
    calls,
    level: () => 255,
    setLevel: (...args) => calls.push(['setLevel', ...args]),
    enabled: () => true,
    setEnabled: (...args) => calls.push(['setEnabled', ...args]),
    soundLevel: () => 255,
    setSoundLevel: (...args) => calls.push(['setSoundLevel', ...args]),
    soundEnabled: () => true,
    setSoundEnabled: (...args) => calls.push(['setSoundEnabled', ...args]),
    voiceStart: (...args) => calls.push(['voiceStart', ...args]),
    effectStart: (...args) => calls.push(['effectStart', ...args]),
    setVoiceDuck: (level) => calls.push(['setVoiceDuck', level]),
    setScriptBgmFade: () => {},
    volume: () => 1,
  };
}

function makeState(configEntries = [], extra = {}) {
  const audio = makeAudio();
  const state = {
    game: {
      config: new Map([
        ['SAVE.CNT', '2'],
        ['QUICK_SAVE.CNT', '2'],
        ['END_SAVE.CNT', '1'],
        ['INNER_SAVE.CNT', '2'],
        ...configEntries,
      ]),
      pack: {sceneNames: ['main'], commandNames: []},
      appendDir: 'gdir',
      appendName: 'gname',
      saveKey: 'syscomsaves-test',
    },
    audio,
    display: {
      stage: {focus() {}, style: {cursor: ''}},
      fontChoices: [{name: 'Foo'}],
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
      readIntList: (_ref, ofs, cnt) =>
        Array.from({length: cnt}, (_, i) => {
          const idx = ofs + i;
          return idx >= 0 && idx < 4 ? [10, 20, 30, 40][idx] : 0;
        }),
      writeIntList: (ref, ofs, values) => state.intListWrites.push([ref, ofs, values]),
      returnFromHostScene() {},
      returnToMenu() {},
    },
    root: {dataset: {}},
    joypad: {settings: {swapAB: false, swapXY: false}, active: false},
    windowDisplay: {
      isExpanded: false,
      fullscreenLayout: 0,
      setPresentation() {},
      setFullscreen() {},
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
    pages: 7,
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
    playTimeBase: 0n,
    intListWrites: [],
    sounds: [],
    loadedSave: undefined,
    returnedFromHost: 0,
    returnedToMenu: 0,
    persisted: 0,
    persistOptions() {
      this.persisted++;
    },
    writeSlot: async (slots, index, save) => slots.set(index, save),
    updateSlots: async (changes) => {
      for (const [slots, index, save] of changes) {
        if (save) slots.set(index, save);
        else slots.delete(index);
      }
    },
    playSystemSound: async (id) => {
      state.sounds.push(id);
    },
    loadSave: (save) => {
      state.loadedSave = save;
    },
    releaseSystemObjects: async () => {},
    stagePath: (path) => path,
    ...extra,
  };
  state.vm.returnFromHostScene = () => state.returnedFromHost++;
  state.vm.returnToMenu = () => state.returnedToMenu++;
  return state;
}

const cmd = (state, member, ...args) =>
  siglusSyscomCommand(state, member, {path: [63, member], args, named: []});

test('counts 68/168: presets, configured values, invalid retains preset (0x56b151/0x56b167)', async () => {
  const bare = makeState();
  bare.game.config.clear();
  assert.equal(await cmd(bare, 68), 10, 'SAVE.CNT preset 10 (0x696318)');
  assert.equal(await cmd(bare, 168), 3, 'QUICK_SAVE.CNT preset 3 (0x696328)');
  const state = makeState();
  assert.equal(await cmd(state, 68), 2, 'configured SAVE.CNT (cfg+0x1482c 0x56b157)');
  assert.equal(await cmd(state, 168), 2, 'configured QUICK_SAVE.CNT (0x56b16d)');
  for (const bad of ['10001', '-1', 'abc', '']) {
    state.game.config.set('SAVE.CNT', bad);
    assert.equal(await cmd(state, 68), 10, `SAVE.CNT "${bad}" retains preset (validator 0x6a2d80)`);
  }
  state.game.config.set('SAVE.CNT', '4294967296');
  assert.equal(await cmd(state, 68), 0, 'int32 wrap to 0 passes [0..10000] (imul 0x6be262)');
  state.game.config.set('SAVE.CNT', '7junk');
  assert.equal(await cmd(state, 68), 7, '%d prefix parse (leaf 0x6be110)');
  state.game.config.set('SAVE.CNT', '0');
  assert.equal(await cmd(state, 68), 0, '0 is in [0..10000]');
  assert.equal(siglusSaveCount({game: {config: new Map()}}, 'END_SAVE.CNT', 0, 1), 0);
  assert.equal(
    siglusSaveCount({game: {config: new Map([['END_SAVE.CNT', '2']])}}, 'END_SAVE.CNT', 0, 1),
    0,
    'END_SAVE.CNT 2 retains preset 0 (max push imm8 1 at 0x69ccce)',
  );
});

test('unified slot space: SAVE [0,2) QUICK [2,4) END [4,5), all getters isolated', async () => {
  const state = makeState(); // SAVE 2, QUICK 2, END 1
  const ts0 = new Date(2024, 0, 2, 3, 4, 5, 6).getTime();
  const ts1 = new Date(2025, 5, 6, 7, 8, 9, 10).getTime();
  state.saves.set(0, {
    timestamp: ts0,
    title: 'S0',
    comment: 'cs0',
    message: {text: [{text: 'a\r\n'}, {text: 'b\nc'}]},
    appendDir: 'sd0',
    appendName: 'sn0',
  });
  state.saves.set(1, {timestamp: ts1, title: 'S1'});
  state.quickSaves.set(0, {
    timestamp: ts1,
    title: 'Q0',
    comment: 'cq0',
    message: {text: [{text: 'q\rmsg'}]},
    appendDir: 'qd0',
    appendName: 'qn0',
  });
  state.quickSaves.set(1, {timestamp: ts0, title: 'Q1'});
  state.endSaves.set(0, {timestamp: ts1, title: 'E0'});

  // Direct leaf equivalents (getter 0x65cf60 / exist 0x65d000 bounds).
  assert.deepEqual(siglusUnifiedSlot(state, 0), [state.saves, 0]);
  assert.deepEqual(siglusUnifiedSlot(state, 2), [state.quickSaves, 0], 'abs 2 = quick rel 0');
  assert.deepEqual(siglusUnifiedSlot(state, 4), [state.endSaves, 0], 'abs 4 = end slot');
  assert.equal(siglusUnifiedSlot(state, 5), undefined, 'abs == total fails (jle 0x65cf97)');
  assert.equal(siglusUnifiedSlot(state, -1), undefined, 'negative fails (js 0x65cf7c)');
  assert.deepEqual(
    siglusQuickUnifiedSlot(state, 2),
    [state.endSaves, 0],
    'quick rel crosses into END',
  );

  // Exist 69 (abs) / 169 (rel + SAVE.CNT at 0x56b7b0).
  assert.equal(await cmd(state, 69, 0), 1);
  assert.equal(await cmd(state, 69, 4), 1, '69 reaches the end slot through the unified space');
  assert.equal(await cmd(state, 69, 5), 0, '69 OOB total -> 0');
  assert.equal(await cmd(state, 69, -1), 0);
  assert.equal(await cmd(state, 169, 0), 1);
  assert.equal(await cmd(state, 169, 2), 1, '169 rel 2 = end slot (0x65d000 unified)');
  assert.equal(await cmd(state, 169, 3), 0);
  assert.equal(await cmd(state, 169, -1), 1, '169 rel -1 = abs 1 (save slot 1 exists)');

  // Title 78 (abs) / 179 (quick rel): same index, different receivers.
  assert.equal(await cmd(state, 78, 0), 'S0');
  assert.equal(await cmd(state, 78, 2), 'Q0', '78 abs 2 crosses into quick space');
  assert.equal(await cmd(state, 78, 4), 'E0', '78 abs 4 is the end slot');
  assert.equal(await cmd(state, 179, 0), 'Q0');
  assert.equal(await cmd(state, 179, 1), 'Q1');
  assert.equal(await cmd(state, 78, 5), '', 'OOB title is the zeroed record field');
  assert.equal(await cmd(state, 179, 3), '');

  // Dates 70..77 (abs) / 171..178 (quick rel) read the zeroed record's
  // SYSTEMTIME fields, so missing slots read 0, never throw.
  assert.equal(await cmd(state, 70, 0), 2024);
  assert.equal(await cmd(state, 71, 0), 1);
  assert.equal(await cmd(state, 72, 0), 2);
  assert.equal(await cmd(state, 73, 0), 2, 'weekday field (record +0xc at 0x56b2d3)');
  assert.equal(await cmd(state, 171, 0), 2025, 'quick date receiver (0x56b7c8)');
  assert.equal(await cmd(state, 70, 9), 0, 'missing save date fields are 0 (zeroed 0x122c record)');
  assert.equal(await cmd(state, 171, 9), 0);

  // Comment 131 (abs) / 132 (quick rel); message 129/324 (abs) / 130/325
  // (quick rel) strips CR/LF; append 320..323 slot field > game > ''.
  assert.equal(await cmd(state, 131, 0), 'cs0');
  assert.equal(await cmd(state, 132, 0), 'cq0');
  assert.equal(await cmd(state, 129, 0), 'abc', 'save message strips CR/LF (0x56b438)');
  assert.equal(await cmd(state, 324, 0), 'abc', '324 aliases the save message receiver');
  assert.equal(await cmd(state, 130, 0), 'qmsg');
  assert.equal(await cmd(state, 325, 0), 'qmsg');
  assert.equal(await cmd(state, 320, 0), 'sd0', 'append_dir slot field (record +0x28, 0x56b721)');
  assert.equal(await cmd(state, 321, 1), 'gname', 'field-less save falls back to game append_name');
  assert.equal(await cmd(state, 322, 0), 'qd0', 'quick append_dir (0x56bd71)');
  assert.equal(await cmd(state, 323, 1), 'gname', 'field-less quick falls back to game');
  assert.equal(await cmd(state, 320, 9), '', 'missing save append_dir is empty');

  // Dual-map isolation: writes through one receiver never touch the other.
  assert.equal(state.saves.size, 2);
  assert.equal(state.quickSaves.size, 2);
  assert.equal(state.saves.get(0).title, 'S0');
});

test('empty slots: getters return untouched defaults and create nothing', async () => {
  const state = makeState();
  for (const member of [69, 70, 71, 72, 73, 74, 75, 76, 77, 169, 171, 270]) {
    assert.equal(await cmd(state, member, 0), 0, `member ${member} on empty slot`);
  }
  for (const member of [78, 129, 131, 179, 132, 320, 321, 322, 323, 324, 325]) {
    assert.equal(await cmd(state, member, 0), '', `member ${member} on empty slot`);
  }
  assert.equal(state.saves.size, 0, 'getters create no save entries');
  assert.equal(state.quickSaves.size, 0);
  assert.equal(state.endSaves.size, 0);
  // Setters on missing slots are no-ops (180 test al at 0x56b522 je success).
  assert.equal(await cmd(state, 180, 0, 'nope'), 0);
  assert.equal(await cmd(state, 181, 0, 'nope'), 0);
  assert.equal(state.saves.size, 0);
  assert.equal(state.quickSaves.size, 0);
  // Load on a missing slot leaves the pending flags untouched.
  state.pendingLoadSound = true;
  state.pendingLoadWipe = true;
  assert.equal(await cmd(state, 256, 0, 0, 0, 0), 0);
  assert.equal(state.pendingLoadSound, true, 'failed load does not clear pending sound');
  assert.equal(state.pendingLoadWipe, true);
  assert.equal(state.loadedSave, undefined);
});

test('newest 79/170: overall bounds, tie rules, ranged and ranged-quick forms', async () => {
  const state = makeState(); // SAVE 2, QUICK 2
  assert.equal(await cmd(state, 79), -1, 'empty overall save newest (0x6b2630)');
  assert.equal(await cmd(state, 170), -1, 'empty overall quick newest (0x6b26e0)');
  state.saves.set(0, {timestamp: 100, title: 'B'});
  state.saves.set(1, {timestamp: 100, title: 'A'});
  state.saves.set(7, {timestamp: 9999, title: 'stray'});
  assert.equal(
    await cmd(state, 79),
    0,
    'tie on timestamp: greater title wins; stray past SAVE.CNT ignored (0x6b2666 bound)',
  );
  state.saves.set(1, {timestamp: 100, title: 'B'});
  assert.equal(await cmd(state, 79), 1, 'exact tie accepts the later slot (compare 0x65c760)');
  state.saves.set(0, {timestamp: 200, title: 'A'});
  assert.equal(await cmd(state, 79), 0, 'newer timestamp wins over title');
  assert.equal(await cmd(state, 79, 1, 1), 1, 'ranged save (0x65d040) scans start..start+count-1');
  assert.equal(await cmd(state, 79, 0, 0), -1, 'ranged count 0 -> -1 (jle 0x65d07e)');
  assert.equal(await cmd(state, 79, 5, 3), -1, 'ranged start past SAVE.CNT -> -1 (jge 0x65d0b6)');

  state.quickSaves.set(0, {timestamp: 300, title: 'q0'});
  state.quickSaves.set(1, {timestamp: 100, title: 'q1'});
  state.quickSaves.set(2, {timestamp: 9999, title: 'stray-rel2'});
  assert.equal(
    await cmd(state, 170),
    0,
    'overall quick bounds by QUICK_SAVE.CNT (0x6b2716); rel 2 stray ignored',
  );
  assert.equal(await cmd(state, 170, 0, 2), -1, 'ranged quick: all found -> -1 (0x65d130 jne)');
  assert.equal(
    await cmd(state, 170, 0, 3),
    2,
    'ranged quick returns the last missing rel slot (zeroed-candidate accept)',
  );
  assert.equal(
    siglusNewestSlot(state, state.quickSaves, 0, Infinity, 2),
    0,
    'direct leaf agrees with the syscom form',
  );
  // Overall quick bases at SAVE.CNT with QUICK_SAVE.CNT steps (0x6b2725):
  // with QUICK > SAVE the scan reaches rel 2, which a base-0 scan bound by
  // SAVE.CNT would miss.
  const wide = makeState([
    ['SAVE.CNT', '1'],
    ['QUICK_SAVE.CNT', '3'],
  ]);
  wide.quickSaves.set(2, {timestamp: 500, title: 'q2'});
  wide.quickSaves.set(0, {timestamp: 100, title: 'q0'});
  assert.equal(await cmd(wide, 170), 2, 'overall quick reaches rel 2 when QUICK>SAVE');
});

test('save 249 / quick_save 18: unified write, comment preserved, no menu gate', async () => {
  const state = makeState();
  state.savePoint = {version: 1, title: 'SP', timestamp: 1};
  // SAVE menu disabled still writes: leaves 0x66bc70/0x66bf30 read no
  // SYSCOMMENU bytes (snapshot stack at +0x98 only).
  await cmd(state, 251, 0); // SAVE enable = 0
  assert.equal(await cmd(state, 252), 0);
  assert.equal(await cmd(state, 249, 1, 0, 0), 1, 'save ignores the SAVE enable byte (0x56ad88)');
  assert.equal(state.saves.get(1).title, 'SP');
  assert.ok(state.saves.get(1).timestamp > 1, 'timestamp refreshed at write');
  assert.equal(state.root.dataset.savedPage, '7', 'savedPage dataset stamped');

  state.saves.get(1).comment = 'keep-me';
  state.sounds.length = 0;
  assert.equal(await cmd(state, 249, 1, 0, 1), 1);
  assert.equal(state.saves.get(1).comment, 'keep-me', 'overwrite preserves the existing comment');
  assert.deepEqual(state.sounds, [4], 'arg2 plays SE.004 (push setne at 0x56ad95)');
  state.sounds.length = 0;
  assert.equal(await cmd(state, 249, 1, 0, 0), 1);
  assert.deepEqual(state.sounds, [], 'arg2=0 stays silent');

  // Quick receiver offsets by SAVE.CNT (0x66bf7f) into the unified space.
  assert.equal(await cmd(state, 18, 1, 0, 0), 1, 'quick_save writes rel 1');
  assert.equal(state.quickSaves.get(1).title, 'SP');
  assert.equal(state.saves.has(3), false, 'quick rel 1 is not ordinary slot 3 storage');
  assert.equal(await cmd(state, 18, 2, 0, 0), 1, 'quick rel 2 crosses into the end slot');
  assert.equal(state.endSaves.get(0).title, 'SP', 'quick rel 2 lands in END_SAVE storage');

  // Bounds: unified total is 5, so abs 5 / rel 3 / negatives fail untouched.
  assert.equal(await cmd(state, 249, 5, 0, 0), 0, 'abs == total fails (0x660d76 jle)');
  assert.equal(await cmd(state, 249, -1, 0, 0), 0);
  assert.equal(await cmd(state, 18, 3, 0, 0), 0, 'quick rel 3 -> abs 5 fails');
  assert.equal(state.saves.size, 1);

  // No snapshot: native stack empty -> return 0 before bounds/prompt.
  state.savePoint = undefined;
  assert.equal(await cmd(state, 249, 0, 0, 0), 0, 'no save point -> 0 (0x66bcc1 je)');
  assert.equal(state.saves.has(0), false);
});

test('save/quick overwrite confirm: arg1 + dialog flag + existing slot (0x66bcc3)', async () => {
  const state = makeState();
  state.savePoint = {version: 1, title: 'NEW'};
  state.saves.set(0, {title: 'OLD', comment: 'old-c'});
  let asked = 0;
  state.saveOverwriteConfirm = async () => {
    asked++;
    return false;
  };
  assert.equal(await cmd(state, 249, 0, 1, 1), 0, 'IDNO declines before write and SE (0x66bd19)');
  assert.equal(asked, 1);
  assert.equal(state.saves.get(0).title, 'OLD', 'decline leaves the slot intact');
  assert.deepEqual(state.sounds, [], 'decline plays no SE.004');
  assert.equal(await cmd(state, 249, 0, 0, 0), 1, 'arg1=0 skips the prompt (test dl 0x66bcc3)');
  assert.equal(asked, 1);
  assert.equal(state.saves.get(0).title, 'NEW');
  assert.equal(state.saves.get(0).comment, 'old-c', 'comment survives overwrite');

  state.saveOverwriteConfirm = async () => {
    asked++;
    return true;
  };
  assert.equal(await cmd(state, 249, 1, 1, 0), 1, 'empty slot: file-exists test skips prompt');
  assert.equal(asked, 1, 'no prompt for a fresh slot (0x66bcfc GetFileAttributes)');
  state.dialogConfirmEnabled = false;
  assert.equal(await cmd(state, 249, 0, 1, 0), 1, '+0x19b off skips the prompt (0x66bcd0)');
  assert.equal(asked, 1);
});

test('comment set 180/181 writes through the unified/quick receivers', async () => {
  const state = makeState();
  state.saves.set(0, {title: 'S0', comment: 'old'});
  state.quickSaves.set(1, {title: 'Q1', comment: 'oldq'});
  state.endSaves.set(0, {title: 'E0'});
  assert.equal(await cmd(state, 180, 0, 'new-c'), 0);
  assert.equal(state.saves.get(0).comment, 'new-c', '180 sets the save comment (0x56b4fb)');
  assert.equal(await cmd(state, 180, 4, 'end-c'), 0, '180 abs 4 reaches the end slot');
  assert.equal(state.endSaves.get(0).comment, 'end-c');
  assert.equal(await cmd(state, 181, 1, 'new-q'), 0, '181 sets the quick comment (0x56bb0c)');
  assert.equal(state.quickSaves.get(1).comment, 'new-q');
  assert.equal(state.saves.get(1), undefined, 'quick set creates no ordinary slot');
  assert.equal(await cmd(state, 132, 1), 'new-q', '132 reads it back');
  assert.equal(await cmd(state, 181, 9, 'nope'), 0);
  assert.equal(state.quickSaves.size, 1);
});

test('custom values 182..185: set/get receivers, 256 clamp, missing untouched', async () => {
  const state = makeState();
  state.saves.set(0, {title: 'S0', customValues: [1, 2, 3]});
  state.quickSaves.set(0, {title: 'Q0', customValues: [7, 8]});
  const listRef = ['list-token'];
  // 182 set (0x56b648): reads ofs..ofs+cnt-1 from the list, tail preserved.
  assert.equal(await cmd(state, 182, 0, listRef, 0, 2), 0);
  assert.deepEqual(state.saves.get(0).customValues, [10, 20, 3], '182 overwrites the prefix');
  // 183 get (0x56b57e): writes slot values padded with 0 to cnt.
  state.intListWrites.length = 0;
  assert.equal(await cmd(state, 183, 0, listRef, 1, 3), 0);
  assert.deepEqual(
    state.intListWrites,
    [[listRef, 1, [10, 20, 3]]],
    '183 writes custom[0..cnt) at list ofs (element leaf 0x560da0, cmovg 256 at 0x56b5a5)',
  );
  // 185 set quick / 184 get quick: SAVE.CNT offset (0x56bc98 / 0x56bbb8).
  assert.equal(await cmd(state, 185, 0, listRef, 2, 2), 0);
  assert.deepEqual(state.quickSaves.get(0).customValues, [30, 40], '185 sets quick values');
  state.intListWrites.length = 0;
  assert.equal(await cmd(state, 184, 0, listRef, 0, 4), 0);
  assert.deepEqual(state.intListWrites, [[listRef, 0, [30, 40, 0, 0]]], '184 gets quick values');
  // cnt clamps to 256 (cmovg edi,0x100 at 0x56b667), ofs passed raw.
  state.intListWrites.length = 0;
  assert.equal(await cmd(state, 183, 0, listRef, -1, 999), 0);
  assert.equal(state.intListWrites[0][2].length, 256, 'cnt 999 clamps to 256');
  assert.deepEqual(state.intListWrites[0][2].slice(0, 3), [10, 20, 3]);
  // Missing / OOB slots leave the destination list alone (test al 0x56b5ee).
  state.intListWrites.length = 0;
  assert.equal(await cmd(state, 183, 9, listRef, 0, 2), 0);
  assert.equal(await cmd(state, 182, 9, listRef, 0, 2), 0);
  assert.deepEqual(state.intListWrites, [], 'missing slot never writes the list');
  assert.equal(state.saves.size, 1, 'missing set creates no entry');
});

test('load 256/quick 20: arg mapping, confirm gate, system-call routing', async () => {
  const state = makeState();
  const save0 = {title: 'S0'};
  const quick0 = {title: 'Q0'};
  state.saves.set(0, save0);
  state.quickSaves.set(0, quick0);
  // arg2=SE.005 ([ebp+8]), arg3=LOAD.WIPE ([ebp+0xc]); distinct arms pin both.
  assert.equal(await cmd(state, 256, 0, 0, 1, 0), 0);
  assert.equal(state.loadedSave, save0);
  assert.equal(state.pendingLoadSound, true, 'arg2 -> pendingLoadSound (0x66bf04)');
  assert.equal(state.pendingLoadWipe, false, 'arg3=0 -> no wipe');
  assert.equal(await cmd(state, 256, 0, 0, 0, 1), 0);
  assert.equal(state.pendingLoadSound, false);
  assert.equal(state.pendingLoadWipe, true, 'arg3 -> pendingLoadWipe (0x66beea)');
  assert.equal(await cmd(state, 20, 0, 0, 1), 0, 'quick_load missing arg3 -> wipe false');
  assert.equal(state.loadedSave, quick0, '20 loads through the quick receiver (+SAVE.CNT)');
  assert.equal(state.pendingLoadWipe, false);

  // LOAD menu disabled still loads: leaf 0x66be60 reads no SYSCOMMENU bytes.
  await cmd(state, 258, 0); // LOAD enable = 0
  assert.equal(await cmd(state, 262), 0, 'check_load reports unavailable');
  state.loadedSave = undefined;
  assert.equal(await cmd(state, 256, 0, 0, 0, 0), 0, 'load ignores the LOAD enable byte');
  assert.equal(state.loadedSave, save0);

  // Confirm: arg1 + +0x19b + hook; IDNO cancels before flags/queue (0x66becd je).
  let asked = 0;
  state.loadConfirm = async () => {
    asked++;
    return false;
  };
  state.pendingLoadSound = true;
  state.pendingLoadWipe = true;
  state.loadedSave = undefined;
  assert.equal(await cmd(state, 256, 0, 1, 0, 0), 0, 'declined load returns 0');
  assert.equal(asked, 1, 'arg1 prompts (test bl 0x66beaa)');
  assert.equal(state.loadedSave, undefined, 'decline does not load');
  assert.equal(state.pendingLoadSound, true, 'decline leaves pending flags untouched');
  assert.equal(state.pendingLoadWipe, true);
  state.dialogConfirmEnabled = false;
  assert.equal(await cmd(state, 256, 0, 1, 0, 0), 0, '+0x19b off skips prompt (0x66beb3)');
  assert.equal(asked, 1);
  assert.equal(state.loadedSave, save0);
  state.dialogConfirmEnabled = true;
  assert.equal(await cmd(state, 256, 0, 0, 0, 0), 0, 'arg1=0 skips prompt');
  assert.equal(asked, 1);

  // System-call routing: selectedSave + returnFromHostScene, no direct load.
  state.systemCallActive = true;
  state.loadedSave = undefined;
  assert.equal(await cmd(state, 256, 0, 0, 0, 0), 0);
  assert.equal(state.selectedSave, save0);
  assert.equal(state.returnedFromHost, 1);
  assert.equal(state.loadedSave, undefined, 'host-scene path does not call loadSave directly');
});

test('end_save 271 / end_load 269 / end_exist 270 over the unified end index', async () => {
  const state = makeState(); // END_SAVE.CNT 1
  state.savePoint = {version: 1, title: 'SP', timestamp: 5};
  await cmd(state, 251, 0); // SAVE enable 0: leaf 0x66c370 reads no menu bytes
  assert.equal(await cmd(state, 271, 0, 0), 1, 'end_save writes despite SAVE disabled');
  assert.equal(state.endSaves.get(0).title, 'SP');
  assert.ok(state.endSaves.get(0).timestamp > 5);
  assert.equal(state.saves.size, 0, 'end write does not touch ordinary slots');
  assert.deepEqual(state.sounds, [], 'arg1=0 -> no SE.004 (test bl 0x66c45a)');
  assert.equal(await cmd(state, 271, 0, 1), 1);
  assert.deepEqual(state.sounds, [4], 'arg1 plays SE.004');

  // Overwrite confirm: arg0 + +0x19b + existing end file (0x66c3ca).
  let asked = 0;
  state.saveOverwriteConfirm = async () => {
    asked++;
    return false;
  };
  state.endSaves.set(0, {title: 'OLD'});
  assert.equal(await cmd(state, 271, 1, 0), 0, 'IDNO declines (cmp 0x66c415)');
  assert.equal(state.endSaves.get(0).title, 'OLD');

  // end_exist 270: abs = arg0 + QUICK + SAVE through 0x65d000 (0x56be0b).
  assert.equal(await cmd(state, 270, 0), 1, 'arg0=0 probes the end slot');
  assert.equal(await cmd(state, 270, 1), 0, 'arg0=1 -> abs == total -> 0');
  state.quickSaves.set(1, {title: 'Q1'});
  assert.equal(await cmd(state, 270, -1), 1, 'arg0=-1 probes the last quick slot (unified)');
  state.quickSaves.delete(1);
  assert.equal(await cmd(state, 270, -1), 0);

  // end_load 269: arg0 confirm (bl=cl, +0x19b at 0x66c4da), arg1 SE, arg2 wipe.
  const endSave = state.endSaves.get(0);
  let loadAsked = 0;
  state.loadConfirm = async () => {
    loadAsked++;
    return false;
  };
  assert.equal(await cmd(state, 269, 1, 1, 1), 0, 'declined end_load');
  assert.equal(loadAsked, 1, 'arg0 prompts (test bl 0x66c4d1)');
  assert.equal(state.loadedSave, undefined);
  state.loadConfirm = async () => true;
  assert.equal(await cmd(state, 269, 0, 1, 0), 0);
  assert.equal(state.loadedSave, endSave);
  assert.equal(state.pendingLoadSound, true, 'arg1 -> SE.005 (bh=dl 0x66c529)');
  assert.equal(state.pendingLoadWipe, false, 'arg2=0 -> no wipe ([ebp+8] 0x66c50f)');
  assert.equal(await cmd(state, 269, 0, 0, 1), 0);
  assert.equal(state.pendingLoadWipe, true, 'arg2 -> LOAD.WIPE');

  // END_SAVE.CNT=0: no end slot exists in any form.
  const noEnd = makeState([['END_SAVE.CNT', '0']]);
  noEnd.savePoint = {title: 'SP'};
  noEnd.endSaves.set(0, {title: 'stray'});
  assert.equal(
    await cmd(noEnd, 271, 0, 0),
    0,
    'END_SAVE.CNT=0 -> end_save 0 (abs==total in 0x660cf0)',
  );
  assert.equal(await cmd(noEnd, 269, 0, 0, 0), 0, 'END_SAVE.CNT=0 -> end_load 0');
  assert.equal(await cmd(noEnd, 270, 0), 0, 'END_SAVE.CNT=0 -> end_exist 0');
  assert.equal(noEnd.endSaves.get(0).title, 'stray', 'stray end entry untouched');
});

test('inner_save..del 272..276: separate receiver, vector bound, load confirm', async () => {
  const state = makeState(); // INNER_SAVE.CNT 2
  state.savePoint = {version: 1, title: 'ISP'};
  assert.equal(await cmd(state, 272, 0), 1, 'inner_save returns 1 (mov ecx,1 at 0x56af75)');
  assert.equal(state.innerSaves.get(0).title, 'ISP');
  assert.equal(state.saves.size, 0, 'inner receiver is separate from ordinary slots');
  assert.equal(await cmd(state, 275, 0), 1, 'inner_exist (0x56b03c begin!=end)');
  assert.equal(await cmd(state, 275, 1), 0);
  assert.equal(await cmd(state, 275, 2), 0, 'idx == INNER_SAVE.CNT bound fails (jle 0x56b064)');
  assert.equal(await cmd(state, 275, -1), 0, 'negative fails (js 0x56b044)');
  assert.equal(await cmd(state, 272, 2), 1, 'OOB inner_save still returns 1');
  assert.equal(state.innerSaves.has(2), false, 'OOB inner_save writes nothing (jle 0x56aede)');
  assert.equal(await cmd(state, 272, -1), 1);
  assert.equal(state.innerSaves.size, 1);

  // Copy 274: in-range destination overwritten, empty source clears it.
  assert.equal(await cmd(state, 274, 0, 1), 1);
  assert.equal(state.innerSaves.get(1).title, 'ISP');
  assert.equal(await cmd(state, 274, 1, 9), 1, 'OOB destination still returns 1');
  assert.equal(state.innerSaves.size, 2);
  assert.equal(await cmd(state, 276, 1), 1, 'inner_del returns 1 (0x56afc5)');
  assert.equal(await cmd(state, 275, 1), 0);
  assert.equal(await cmd(state, 274, 1, 0), 1, 'copying an empty source clears the destination');
  assert.equal(await cmd(state, 275, 0), 0, 'destination cleared by the empty copy (0x65aa90)');

  // Load 273: no LOAD menu read; arg1 confirm, arg2 SE, arg3 wipe, returns leaf al.
  state.innerSaves.set(1, {title: 'IL'});
  await cmd(state, 258, 0); // LOAD enable 0
  let asked = 0;
  state.loadConfirm = async () => {
    asked++;
    return false;
  };
  assert.equal(await cmd(state, 273, 1, 1, 1, 1), 0, 'IDNO cancels inner_load (cmp 0x66c5cf)');
  assert.equal(asked, 1, 'arg1 prompts (test dl 0x66c5ac)');
  assert.equal(state.loadedSave, undefined);
  state.loadConfirm = async () => true;
  assert.equal(await cmd(state, 273, 1, 0, 1, 0), 1, 'inner_load returns 1 on success');
  assert.equal(state.loadedSave.title, 'IL', 'loads despite LOAD disabled (no menu read)');
  assert.equal(state.pendingLoadSound, true, 'arg2 -> SE.005 ([ebp+8] 0x66c606)');
  assert.equal(state.pendingLoadWipe, false, 'arg3=0 -> no wipe ([ebp+0xc] 0x66c5ec)');
  assert.equal(await cmd(state, 273, 1, 0, 0, 1), 1);
  assert.equal(state.pendingLoadWipe, true, 'arg3 -> LOAD.WIPE');
  assert.equal(
    await cmd(state, 273, 0, 0, 0, 0),
    0,
    'missing inner slot -> 0 (begin==end 0x66c5aa)',
  );

  // INNER_SAVE.CNT preset 0: the vector is empty, everything is OOB.
  const bare = makeState([['INNER_SAVE.CNT', '999']]);
  bare.savePoint = {title: 'X'};
  assert.equal(await cmd(bare, 272, 0), 1);
  assert.equal(bare.innerSaves.size, 0, 'CNT>100 retains preset 0 -> no inner slots (0x69cd12)');
});

test('del/copy/swap 19/65/67/128/22/66 over the unified space (0x662330/0x6624f0/0x662780)', async () => {
  const state = makeState(); // SAVE 2 QUICK 2 END 1 (abs: S0 S1 Q0 Q1 E0)
  state.saves.set(0, {title: 'S0'});
  state.quickSaves.set(0, {title: 'Q0'});
  state.endSaves.set(0, {title: 'E0'});
  assert.equal(await cmd(state, 19, 4), 1, 'del abs 4 removes the end save');
  assert.equal(state.endSaves.size, 0);
  assert.equal(await cmd(state, 19, 4), 0, 'del absent -> 0');
  assert.equal(await cmd(state, 19, 5), 0, 'del OOB total -> 0 (jle 0x66237d)');
  assert.equal(await cmd(state, 65, 1), 0, 'quick_del rel 1 (empty) -> 0');

  assert.equal(await cmd(state, 67, 0, 2), 1, 'copy save0 -> quick0 unified (0x6624f0)');
  assert.equal(state.quickSaves.get(0).title, 'S0');
  assert.equal(state.saves.get(0).title, 'S0', 'copy keeps the source');
  assert.equal(await cmd(state, 67, 0, 0), 0, 'copy onto itself -> 0 (cmp edi,esi 0x66255d)');
  assert.equal(await cmd(state, 67, 1, 0), 0, 'copy from missing -> 0');
  assert.equal(await cmd(state, 128, 0, 2), 1, 'quick_copy rel2 (end) <- rel0 adds SAVE.CNT twice');
  assert.equal(state.endSaves.get(0).title, 'S0');

  assert.equal(await cmd(state, 22, 0, 4), 1, 'swap save0 <-> end (0x662780)');
  assert.equal(state.saves.get(0).title, 'S0', 'swap of equal titles keeps both');
  state.saves.set(0, {title: 'A'});
  state.endSaves.set(0, {title: 'B'});
  assert.equal(await cmd(state, 22, 0, 4), 1);
  assert.equal(state.saves.get(0).title, 'B');
  assert.equal(state.endSaves.get(0).title, 'A');
  assert.equal(await cmd(state, 66, 0, 5), 0, 'quick_swap rel5 OOB -> 0');
  assert.equal(await cmd(state, 22, 0, 0), 0, 'swap with itself -> 0 (0x6627ed je)');
  assert.equal(await cmd(state, 22, 1, 3), 0, 'both missing -> 0 (exist flags 0x662800)');
  assert.equal(await cmd(state, 66, 0, 1), 1, 'swap into an empty quick slot moves');
  assert.equal(state.quickSaves.get(1).title, 'S0', 'rel0 content moved to rel1 (both +SAVE.CNT)');
  assert.equal(state.quickSaves.get(0), undefined, 'source cleared by the move');
});

test('SYSCOMMENU availability family 194..262: enable/exist/check semantics', async () => {
  const state = makeState();
  const menus = [
    ['MSG_BACK', 194],
    ['READ_SKIP', 202],
    ['AUTO_SKIP', 209],
    ['AUTO_MODE', 216],
    ['HIDE_MWND', 223],
    ['RETURN_SEL', 230],
    ['RETURN_MENU', 237],
    ['GAME_END', 244],
    ['SAVE', 251],
    ['LOAD', 258],
  ];
  for (const [name, first] of menus) {
    assert.equal(await cmd(state, first + 1), 1, `${name} enable defaults 1 (preset word 0x101)`);
    assert.equal(await cmd(state, first + 3), 1, `${name} exist defaults 1`);
    assert.equal(await cmd(state, first, 0), 0, `${name} set enable returns handled`);
    assert.equal(await cmd(state, first + 1), 0, `${name} enable stored setne (0x56a67d family)`);
    assert.equal(await cmd(state, first, 7), 0);
    assert.equal(await cmd(state, first + 1), 1, `${name} any nonzero enables`);
    assert.equal(await cmd(state, first + 2, 0), 0, `${name} set exist`);
    assert.equal(await cmd(state, first + 3), 0, `${name} exist stored`);
    assert.equal(await cmd(state, first + 2, 1), 0);
    assert.equal(await cmd(state, first + 3), 1);
  }
  // Generic checks are exist && enable inline (RETURN_MENU 241 at 0x56a85a,
  // GAME_END 248 at 0x56a91e je to the shared 0-false tail).
  assert.equal(await cmd(state, 241), 1, 'RETURN_MENU check (0x56a85a)');
  assert.equal(await cmd(state, 248), 1, 'GAME_END check (0x56a91e)');
  await cmd(state, 237, 0);
  assert.equal(await cmd(state, 241), 0, 'RETURN_MENU check requires enable (+0x1d)');
  await cmd(state, 237, 1);
  await cmd(state, 239, 0);
  assert.equal(await cmd(state, 241), 0, 'RETURN_MENU check requires exist (+0x1c)');
  await cmd(state, 239, 1);
  await cmd(state, 246, 0);
  assert.equal(await cmd(state, 248), 0, 'GAME_END check requires enable (+0x1f)');
  await cmd(state, 246, 1);
  assert.equal(await cmd(state, 213), 1, 'AUTO_SKIP check leaf 0x66b7b0 (both bytes)');
  assert.equal(await cmd(state, 220), 1, 'AUTO_MODE check leaf 0x66b7d0 (both bytes)');

  // LOAD check (262 -> 0x66bc50) is flags-only.
  assert.equal(await cmd(state, 262), 1);
  await cmd(state, 260, 0);
  assert.equal(await cmd(state, 262), 0, 'LOAD check requires exist (+0x12)');
  await cmd(state, 260, 1);
  await cmd(state, 258, 0);
  assert.equal(await cmd(state, 262), 0, 'LOAD check requires enable (+0x13)');
  await cmd(state, 258, 1);

  // SAVE check (255 -> 0x66bad0) additionally needs a snapshot checkpoint.
  state.savePoint = undefined;
  assert.equal(await cmd(state, 255), 0, 'SAVE check needs a save point (stack cmp 0x66bae1)');
  state.savePoint = {title: 'SP'};
  assert.equal(await cmd(state, 255), 1);
  await cmd(state, 253, 0);
  assert.equal(await cmd(state, 255), 0, 'SAVE check requires exist (+0x10)');
  await cmd(state, 253, 1);

  // MSG_BACK check (198 -> 0x66b8d0): backlog count + script-disable byte.
  assert.equal(await cmd(state, 198), 0, 'no backlog rows -> unavailable (jle 0x66b8ed)');
  state.backlog = [{name: 'A', text: [{text: 'hi'}], voices: []}];
  assert.equal(await cmd(state, 198), 1);
  state.scriptMsgBackDisabled = true;
  assert.equal(await cmd(state, 198), 0, 'scriptMsgBackDisabled (+0x34e) blocks (jne 0x66b8fb)');
  state.scriptMsgBackDisabled = false;

  // RETURN_SEL check (234 -> 0x66c970): selection stack nonempty.
  assert.equal(await cmd(state, 234), 0, 'empty selection stack -> 0 (cmp 0x66c98d)');
  state.selectionSaves.push({title: 'sel'});
  assert.equal(await cmd(state, 234), 1);
  state.selectionSaves.pop();

  // HIDE_MWND check (227 -> 0x66b7f0): script-disable byte +0x34d.
  assert.equal(await cmd(state, 227), 1);
  state.scriptHideMwndDisabled = true;
  assert.equal(await cmd(state, 227), 0, 'scriptHideMwndDisabled blocks (jne 0x66b80d)');
  state.scriptHideMwndDisabled = false;

  // READ_SKIP check (206 -> 0x66b750): flags + (read page || override ||
  // SKIP_UNREAD_MESSAGE_ONOFF). Setting 200 is gated the same way (0x56a1f3).
  assert.equal(await cmd(state, 206), 0, 'unread page and option off -> unavailable');
  await cmd(state, 200, 1);
  assert.equal(state.readSkipEnabled, false, '200 set is re-gated (0x56a1e1 -> 0x56a1f3)');
  state.pageAlreadyRead = true;
  assert.equal(await cmd(state, 206), 1, 'read page satisfies the gate (0x66b783 path)');
  await cmd(state, 200, 1);
  assert.equal(state.readSkipEnabled, true);
  state.pageAlreadyRead = false;
  state.options.set('SKIP_UNREAD_MESSAGE_ONOFF', true);
  assert.equal(await cmd(state, 206), 1, 'SKIP_UNREAD option satisfies the gate');
  state.options.set('SKIP_UNREAD_MESSAGE_ONOFF', false);
  state.skipUnreadOverride = true;
  assert.equal(await cmd(state, 206), 1, 'skipUnreadOverride satisfies the gate');
  // Disabling the menu (202 enable / 204 exist) clears the runtime byte.
  await cmd(state, 204, 0);
  assert.equal(state.readSkipEnabled, false, '204 clears read-skip via leaf 0x66b750 (0x56a249)');
  assert.equal(await cmd(state, 206), 0);
});

test('SYSCOMMENU Gameexe defaults parse setne(%d) (loader at 0x69b616 family)', async () => {
  const state = makeState([
    ['SYSCOMMENU.SAVE', '0,2'],
    ['SYSCOMMENU.LOAD', '2,0'],
    ['SYSCOMMENU.GAME_END', '4294967296,1'],
  ]);
  assert.equal(await cmd(state, 254), 0, 'SAVE exist "0" (get exist = first+3)');
  assert.equal(await cmd(state, 252), 1, 'SAVE enable "2" setne (get enable = first+1)');
  assert.equal(await cmd(state, 261), 1, 'LOAD exist "2" setne');
  assert.equal(await cmd(state, 259), 0, 'LOAD enable "0"');
  assert.equal(await cmd(state, 247), 0, 'GAME_END exist wraps to int32 0 -> disabled (0x6be110)');
  assert.equal(await cmd(state, 245), 1, 'GAME_END enable "1"');
  assert.equal(await cmd(state, 255), 0, 'check_save needs exist (0x66badb)');
});

test('return_sel 228: confirm decline keeps the stack, accept pops with SE/wipe', async () => {
  const state = makeState();
  const sel = {title: 'SEL'};
  state.selectionSaves.push(sel);
  let asked = 0;
  state.returnSelConfirm = async () => {
    asked++;
    return false;
  };
  assert.equal(await cmd(state, 228, 1, 1, 1), 0, 'IDNO cancels return_sel (cmp 0x66c90f)');
  assert.equal(asked, 1, 'arg0 prompts with no +0x19b gate (test cl 0x66c8fa)');
  assert.equal(state.selectionSaves.length, 1, 'decline leaves the selection stack untouched');
  assert.deepEqual(state.sounds, [], 'decline plays no SE.007');
  assert.equal(state.pendingLoadWipe, false, 'decline queues no wipe');
  state.returnSelConfirm = async () => true;
  assert.equal(await cmd(state, 228, 1, 1, 1), 0);
  assert.equal(state.selectionSaves.length, 0, 'accept pops the checkpoint');
  assert.deepEqual(state.sounds, [7], 'arg1 plays SE.007 (0x66c94f)');
  assert.equal(state.pendingLoadWipe, true, 'arg2 queues LOAD.WIPE (0x66c92a)');
  assert.equal(state.loadedSave, sel);
  // Empty stack: no pop target, no SE/wipe side effects.
  state.sounds.length = 0;
  state.pendingLoadWipe = false;
  assert.equal(await cmd(state, 228, 0, 1, 1), 0);
  assert.deepEqual(state.sounds, []);
  assert.equal(state.pendingLoadWipe, false);
});

test('return_menu 235: confirm gate, SE.006/wipe args, full modal reset', async () => {
  const state = makeState();
  state.autoSkipEnabled = true;
  state.readSkipEnabled = true;
  let asked = 0;
  let released = 0;
  state.returnMenuConfirm = async () => {
    asked++;
    return false;
  };
  state.releaseSystemObjects = async () => released++;
  assert.equal(await cmd(state, 235, 1, 1, 1), 0, 'IDNO cancels return_to_menu (cmp 0x66c9e3)');
  assert.equal(asked, 1, 'arg0 prompts (test cl 0x66c9ce)');
  assert.equal(state.returnedToMenu, 0, 'decline never reaches the title transition');
  assert.equal(released, 0, 'decline does not release system objects');
  assert.deepEqual(state.sounds, [], 'decline plays no SE.006');
  assert.equal(state.autoSkipEnabled, true, 'decline leaves runtime toggles untouched');
  assert.equal(state.pendingLoadWipe, false, 'decline queues no wipe');

  state.returnMenuConfirm = async () => true;
  await cmd(state, 235, 1, 1, 1);
  assert.equal(state.returnedToMenu, 1, 'accept returns to title');
  assert.equal(released, 1);
  assert.deepEqual(state.sounds, [6], 'arg1 plays SE.006 (push 6 at 0x66ca64)');
  assert.equal(state.pendingLoadWipe, true, 'arg2 queues LOAD.WIPE ([ebp+8] 0x66ca3f)');
  assert.equal(state.autoSkipEnabled, false, 'modal toggles reset (0x66b460 family)');
  assert.equal(state.readSkipEnabled, false);

  // Wipe-only arms: arg1=0 (no SE.006) with arg2=1 still queues the wipe.
  state.sounds.length = 0;
  state.pendingLoadWipe = false;
  state.returnMenuConfirm = async () => {
    throw new Error('must not prompt for arg0=0');
  };
  await cmd(state, 235, 0, 0, 1);
  assert.equal(state.pendingLoadWipe, true, 'arg2 alone queues LOAD.WIPE');
  assert.deepEqual(state.sounds, [], 'arg1=0 plays no SE.006');
});

test('end_game 242: confirm, SE.004, end-save write through 0x66c230, dispose', async () => {
  const state = makeState();
  state.savePoint = {version: 1, title: 'SP', timestamp: 5};
  let disposed = 0;
  let asked = 0;
  const sounds = [];
  state.dispose = async () => disposed++;
  state.playSystemSound = async (id) => sounds.push(id);
  state.endGameConfirm = async () => {
    asked++;
    return false;
  };
  assert.equal(await cmd(state, 242, 1, 0, 1), 0);
  assert.equal(asked, 1, 'arg0 prompts (0x66cac6)');
  assert.equal(disposed, 0, 'IDNO cancels (cmp 0x66cad7)');
  assert.deepEqual(sounds, [], 'cancel plays no SE');
  assert.equal(state.endSaves.size, 0, 'cancel writes no end save');

  state.endGameConfirm = async () => true;
  assert.equal(await cmd(state, 242, 1, 0, 1), 0);
  assert.deepEqual(sounds, [4], 'arg2 plays SE.004 (0x66cb07) before ending');
  assert.equal(state.endSaves.get(0).title, 'SP', 'snapshot written to the end slot (0x66c230)');
  assert.ok(state.endSaves.get(0).timestamp > 5, 'end-save timestamp refreshed');
  assert.equal(disposed, 1, 'accept ends the session');

  // END_SAVE.CNT=0: unified end index == total, bounds inside 0x660cf0 fail.
  const noEnd = makeState([['END_SAVE.CNT', '0']]);
  noEnd.savePoint = {version: 1, title: 'SP'};
  let noEndDisposed = 0;
  noEnd.dispose = async () => noEndDisposed++;
  assert.equal(await cmd(noEnd, 242, 0), 0);
  assert.equal(noEnd.endSaves.size, 0, 'END_SAVE.CNT=0 writes nothing');
  assert.equal(noEndDisposed, 1, 'dispose still runs');

  // No snapshot: leaf 0x66c230 stack check (0x66cb12) skips the write.
  const noPoint = makeState();
  let bareDisposed = 0;
  noPoint.dispose = async () => bareDisposed++;
  assert.equal(await cmd(noPoint, 242, 0, 0, 0), 0);
  assert.equal(noPoint.endSaves.size, 0);
  assert.equal(bareDisposed, 1);
});

test('dual receivers: plain-object .call() isolation across two states', async () => {
  const a = makeState();
  const b = makeState();
  a.unhandledCommands = new Map();
  b.unhandledCommands = new Map();
  a.savePoint = {version: 1, title: 'A-SP'};
  b.savePoint = {version: 1, title: 'B-SP'};
  const viaA = (member, ...args) =>
    SiglusPlayer.prototype.command.call(a, {path: [63, member], args, named: []});
  const viaB = (member, ...args) =>
    SiglusPlayer.prototype.command.call(b, {path: [63, member], args, named: []});
  assert.equal(await viaA(249, 0, 0, 0), 1);
  assert.equal(a.saves.get(0).title, 'A-SP');
  assert.equal(b.saves.size, 0, 'save on receiver A is invisible to B');
  assert.equal(await viaB(249, 1, 0, 0), 1);
  assert.equal(b.saves.get(1).title, 'B-SP');
  assert.equal(a.saves.has(1), false);
  assert.equal(await viaA(79), 0, 'newest on A sees only A slots');
  assert.equal(await viaB(69, 0), 0, 'exist on B misses A slot 0');
  assert.equal(await viaB(69, 1), 1);
  // Interleaved newest: B gets a newer save; A newest is unchanged.
  b.savePoint = {version: 1, title: 'B2', timestamp: 99999};
  assert.equal(await viaB(249, 0, 0, 0), 1);
  assert.equal(await viaB(79), 0);
  assert.equal(await viaA(79), 0);
  assert.equal(a.saves.get(0).title, 'A-SP', 'A slot 0 untouched by B writes');
});
