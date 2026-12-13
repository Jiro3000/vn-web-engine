import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  executeSiglusBgmCommand,
  executeSiglusBgmtableCommand,
  executeSiglusChrkoeCommand,
  executeSiglusKoeCommand,
  executeSiglusMessageVoice,
  executeSiglusPcmchCommand,
  executeSiglusPcmCommand,
  executeSiglusPcmeventCommand,
  playSiglusBgm,
  siglusVoicePlaybackRate,
  startSiglusPcmEventSequence,
  stopSiglusPcmEvent,
  waitSiglusAudio,
} from '../dist/engines/siglus/audio-dispatch.js';

// PE-pinned contracts for the audio roots on Anemoi SiglusEngine.exe
// 1.1.141.3 (SHA-256 checked before any PE read; the binary is never
// executed). Global dispatcher 0x54fc20 bounds the root with
// `cmp eax,0xbd / ja` at 0x54fceb and jumps through table 0x551e5c
// (`jmp [4*eax+0x551e5c]` at 0x54fcf6): 42 -> bgm case 0x5504cb calling
// dispatcher 0x563ce0, 43 -> pcm case 0x55057e (play leaf 0x60ee80, stop
// 0x60f0e0), 44 -> pcmch case 0x5505fe calling 0x5644d0, 52 -> pcmevent
// case 0x5506cd calling 0x5652f0, 123 -> bgmtable case 0x55017c (set_all
// compare at 0x5501e6). Koe roots route through the message-voice leaf
// 0x659930 (op 9/26/27 at 0x55156d/0x55157c/0x55158b) or the shared exkoe
// case 0x550a53 -> leaf 0x60e7a0. Runtime fixtures below are authored
// independently of game files.
const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const optional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);

// Node can expose a localStorage getter without a configured storage file.
if (!globalThis.localStorage) {
  const store = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, String(value)),
    },
  });
}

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
  const callTarget = (at) => at + 5 + bytes.readInt32LE(offset(at + 1, 4));
  const bodyHash = (va, size) => {
    const start = offset(va, size);
    return createHash('sha256')
      .update(bytes.subarray(start, start + size))
      .digest('hex');
  };
  return {u32, byte, operand, callTarget, bodyHash};
}

test('Anemoi global table 0x551e5c routes every audio root', {skip: optional}, () => {
  const {operand, u32} = openAnemoi();
  assert.equal(u32(0x54fcec), 0xbd, 'unsigned root bound at 0x54fceb');
  const table = operand(0x54fcf9, 0x551e5c);
  const entries = new Map([
    [18, 0x55156d], // koe -> mode 9 store, shared message-voice block
    [42, 0x5504cb], // bgm case -> 0x563ce0
    [43, 0x55057e], // pcm case (inline play/stop leaves)
    [44, 0x5505fe], // pcmch case -> 0x5644d0
    [52, 0x5506cd], // pcmevent case -> 0x5652f0
    [68, 0x551622], // koe_stop
    [69, 0x55166b], // koe_check
    [85, 0x55164f], // koe_wait -> wait pump (0,0)
    [87, 0x550a53], // exkoe_play* share one case body
    [88, 0x550a53],
    [89, 0x550a53],
    [90, 0x55157c], // koe_play_wait -> mode 26
    [91, 0x55158b], // koe_play_wait_key -> mode 27
    [99, 0x55165d], // koe_wait_key -> wait pump (1,1)
    [123, 0x55017c], // bgmtable case (member switch inline)
    [152, 0x55159a], // koe_set_volume
    [153, 0x5515cf], // koe_set_volume_max
    [154, 0x5515f1], // koe_set_volume_min
    [155, 0x55160c], // koe_get_volume
  ]);
  for (const [index, target] of entries) operand(table + index * 4, target);
  // Root cases hand off to the dedicated dispatchers / leaves.
  const {callTarget} = openAnemoi();
  assert.equal(callTarget(0x5504d9), 0x563ce0, 'bgm case calls dispatcher 0x563ce0');
  assert.equal(callTarget(0x550641), 0x5644d0, 'pcmch case calls dispatcher 0x5644d0');
  assert.equal(callTarget(0x55070a), 0x5652f0, 'pcmevent case calls dispatcher 0x5652f0');
  assert.equal(callTarget(0x550b61), 0x60e7a0, 'exkoe case calls leaf 0x60e7a0');
  // pcm root 43 inline: play -> 0x60ee80, stop form1 pushes the 100ms fade.
  assert.equal(callTarget(0x5505b4), 0x60ee80, 'pcm.play leaf at 0x5505b4');
  assert.equal(u32(0x5505c4) & 0xff, 0x64, 'pcm.stop pushes 100 at 0x5505c3');
});

test('Anemoi bgm named tables 0x564498/0x5644b0 and dispatchers 0x563ce0', {skip: optional}, () => {
  const {operand, byte, callTarget, bodyHash} = openAnemoi();
  assert.equal(byte(0x563db7), 5, 'play named bound cmp eax,5 at 0x563db5');
  const playTable = operand(0x563dbd, 0x564498);
  // 0=name, 1=loop(setne [ebp-0x41]), 2=wait_flag(setne [ebp-0x49]),
  // 3=start([ebp-0x50]), 4=fade_in([ebp-0x54]), 5=fade_out([ebp-0x58]).
  [0x563dc1, 0x563dd5, 0x563de1, 0x563ded, 0x563df5, 0x563dfd].forEach((target, i) =>
    operand(playTable + i * 4, target),
  );
  assert.equal(byte(0x564034), 5, 'ready named bound cmp eax,5 at 0x564032');
  const readyTable = operand(0x56403a, 0x5644b0);
  // Ready scan reuses ids 0/1/3/5; ids 2 and 4 continue at 0x56406c.
  [0x56403e, 0x564052, 0x56406c, 0x56405e, 0x56406c, 0x564066].forEach((target, i) =>
    operand(readyTable + i * 4, target),
  );
  // Member dispatch inside 0x563ce0: play_oneshot/play_wait positional
  // wrappers 0x60dd90 (loop 0) and 0x60de00 (loop 0, wait 1); ready
  // member16 loop path calls 0x60dd20, member17 calls 0x60dd90.
  assert.equal(callTarget(0x563efe), 0x60dd90);
  assert.equal(callTarget(0x563f7a), 0x60de00);
  assert.equal(callTarget(0x5640be), 0x60dd20);
  assert.equal(callTarget(0x56411f), 0x60dd90);
  assert.equal(
    bodyHash(0x563ce0, 0x7b8),
    'c9e0993585755240d8538f23bd9e6b8034196715f358aeda4a18df87824c229d',
    'bgm dispatcher body 0x563ce0',
  );
  assert.equal(
    bodyHash(0x60dba0, 0x175),
    '528d2350a75e67922b626d3f46ae0834a64d79c6d02b5fe4126c8691c6b67ac3',
    'bgm play leaf 0x60dba0',
  );
});

test(
  'Anemoi bgm immediates: fade defaults, wait_flag loop force, resume clamp',
  {skip: optional},
  () => {
    const {u32, byte} = openAnemoi();
    // member4 stop / member10 pause form0 push 0x64 (100ms) before leaves
    // 0x60de70 / 0x60dec0; member16 ready defaults slot B to 100.
    assert.equal(byte(0x564133), 0x64, 'bgm.stop default fade push at 0x564132');
    assert.equal(byte(0x564165), 0x64, 'bgm.pause default fade push at 0x564164');
    assert.equal(u32(0x563fef), 100, 'bgm.ready slot B default mov ecx,0x64 at 0x563fee');
    // wait_flag path: test dl,dl at 0x563e11; je +0x31 skips to the loop-only
    // path at 0x563e46. The wait path pushes arg1=0 (loop) then arg2=1 (wait).
    assert.deepEqual([byte(0x563e11), byte(0x563e12)], [0x84, 0xd2], 'test dl,dl at 0x563e11');
    assert.equal(0x563e15 + (byte(0x563e14) | 0) - (byte(0x563e14) & 0x80 ? 0x100 : 0), 0x563e46);
    assert.equal(byte(0x563e41), 1, 'wait path pushes wait=1 at 0x563e40');
    assert.equal(byte(0x563e43), 0, 'wait path pushes loop=0 at 0x563e42');
    // member11 resume: named(0) scan keeps the last value (loop at 0x5641a0),
    // cmovns at 0x5641c1 clamps a negative delay to the 0 in edi.
    assert.deepEqual([byte(0x5641c1), byte(0x5641c2), byte(0x5641c3)], [0x0f, 0x49, 0xfa]);
    // Play leaf 0x60dba0 same-track no-op: old-loop byte +0xc4 compared at
    // 0x60dc15, new loop byte in bl tested at 0x60dc1e.
    assert.deepEqual(
      [byte(0x60dc15), byte(0x60dc16), byte(0x60dc17)],
      [0x80, 0xbf, 0xc4],
      'cmp byte [edi+0xc4],0 at 0x60dc15',
    );
    assert.deepEqual([byte(0x60dc1e), byte(0x60dc1f)], [0x84, 0xdb], 'test bl,bl at 0x60dc1e');
  },
);

test('Anemoi pcmch scans 0x564d94/0x564dc4 bound the volumeType clamp', {skip: optional}, () => {
  const {operand, byte, u32, callTarget, bodyHash} = openAnemoi();
  assert.equal(byte(0x5645bb), 0xb, 'play named bound cmp eax,0xb at 0x5645b9');
  const playTable = operand(0x5645c5, 0x564d94);
  // ids: 0=loop,1=wait,2=fade,3=volumeType,4=applyAll,5=bgmFadeTarget,
  // 6=character,7=file,8=koe_no,9=se_no,10=bgm_name,11=bgmFadeSource.
  [
    0x5645c9, 0x5645d3, 0x5645dd, 0x5645e5, 0x5645f6, 0x564600, 0x56460a, 0x564612, 0x564623,
    0x56462b, 0x564633, 0x564644,
  ].forEach((target, i) => operand(playTable + i * 4, target));
  assert.equal(byte(0x5648db), 0xb, 'ready named bound cmp eax,0xb at 0x5648d9');
  const readyTable = operand(0x5648e1, 0x564dc4);
  // Ready scan: ids 1 and 2 are continue cases at 0x564956.
  [
    0x5648e5, 0x564956, 0x564956, 0x5648ef, 0x564900, 0x56490a, 0x564914, 0x56491c, 0x56492d,
    0x564935, 0x56493d, 0x56494e,
  ].forEach((target, i) => operand(readyTable + i * 4, target));
  // volumeType clamp: lea eax,[ecx+1]; cmp eax,0x20; cmova ecx,edx retains.
  assert.deepEqual(
    [0x5645e8, 0x5645e9, 0x5645ea, 0x5645eb, 0x5645ec, 0x5645ed].map(byte),
    [0x8d, 0x41, 0x01, 0x83, 0xf8, 0x20],
    'volumeType (val+1) bound at 0x5645e5',
  );
  assert.deepEqual(
    [byte(0x5645ee), byte(0x5645ef), byte(0x5645f0)],
    [0x0f, 0x47, 0xca],
    'cmova retains previous volumeType at 0x5645ee',
  );
  // Stored default is 2 in both blocks (mov ecx,2).
  assert.equal(u32(0x564552), 2, 'play block volumeType default at 0x564551');
  assert.equal(u32(0x56488c), 2, 'ready block volumeType default at 0x56488b');
  // Opcode 2 (play_loop) positional form0 calls the play leaf directly.
  assert.equal(callTarget(0x564784), 0x60f820);
  assert.equal(
    bodyHash(0x5644d0, 0x8c2),
    '93ed69421cf746c8d31c933ed829601f016c9c88d60ed5745a4ffb3a7628a679',
    'pcmch dispatcher body 0x5644d0',
  );
  assert.equal(
    bodyHash(0x60f820, 0x122),
    '5bca18e962f7e994d63d7d85b08a983a4e4fe27a70e03fdd6583896a7277cf90',
    'pcm play leaf 0x60f820',
  );
  // Leaf stores the duck/fade flag bytes (+0xed/+0xee/+0xef) at 0x60f8e0+.
  assert.equal(u32(0x60f8e2), 0xed, 'named(4) -> +0xed store at 0x60f8e0');
  assert.equal(u32(0x60f8eb), 0xee, 'named(5) -> +0xee store at 0x60f8e9');
  assert.equal(u32(0x60f90e), 0xef, 'named(11) -> +0xef store at 0x60f90c');
  assert.equal(callTarget(0x60f883), 0x612520, 'leaf loads source via 0x612520');
});

test('Anemoi pcmevent table 0x565cb8, volumeType default, tick 0x607760', {skip: optional}, () => {
  const {operand, byte, u32, bodyHash} = openAnemoi();
  assert.equal(byte(0x5655a5), 0xc, 'named bound cmp eax,0xc at 0x5655a3');
  const table = operand(0x5655ab, 0x565cb8);
  // ids 0,1,2,7,8,9,10 continue at 0x565600; 3=volumeType, 4/5 fade-target
  // bytes, 6=character (+0xac), 11=addClipDuration (+0xb4), 12=fade source.
  [
    0x565600, 0x565600, 0x565600, 0x5655af, 0x5655c3, 0x5655d0, 0x5655dd, 0x565600, 0x565600,
    0x565600, 0x565600, 0x5655e8, 0x5655f5,
  ].forEach((target, i) => operand(table + i * 4, target));
  // volumeType: inc eax; cmp eax,0x20; ja retains the stored default 2.
  assert.deepEqual([byte(0x5655b2), byte(0x5655b3), byte(0x5655b4)], [0x40, 0x83, 0xf8]);
  assert.equal(byte(0x5655b5), 0x20, 'volumeType bound at 0x5655b3');
  assert.equal(u32(0x565514), 2, 'volumeType default mov [ebp-0x1a8],2 at 0x56550e');
  assert.equal(
    bodyHash(0x5652f0, 0x9c8),
    '7bef10fe95c7961c2d0303af11f6749d49ea66727ef854547017de596fb903fb',
    'pcmevent dispatcher body 0x5652f0',
  );
  // Tick 0x607760: clip duration folds in only when byte +0xb4 is set
  // (cmovne at 0x60798f), signed min/max swap via cmovl at 0x607995/0x60799f,
  // then lo + rem(rand, hi-lo) with signed idiv at 0x6079b3.
  assert.deepEqual(
    [byte(0x60798f), byte(0x607990), byte(0x607991), byte(0x607992)],
    [0x0f, 0x45, 0x45, 0xc4],
    'cmovne clip-duration gate at 0x60798f',
  );
  assert.deepEqual([byte(0x607995), byte(0x607996), byte(0x607997)], [0x0f, 0x4c, 0xca]);
  assert.deepEqual([byte(0x60799f), byte(0x6079a0), byte(0x6079a1)], [0x0f, 0x4c, 0xfa]);
  assert.deepEqual([byte(0x6079b3), byte(0x6079b4)], [0xf7, 0xff], 'idiv at 0x6079b3');
});

test(
  'Anemoi koe leaves: gate 0x62f190, message leaf 0x659930, exkoe 0x60e7a0',
  {skip: optional},
  () => {
    const {byte, u32, callTarget, bodyHash} = openAnemoi();
    // Voice gate 0x62f190 returns al=0 when [mgr+0x15c] (koe_mode) == 1:
    // cmp dword ptr [ecx+0x15c],1 at 0x62f205, je -> xor al,al at 0x62f290.
    assert.deepEqual(
      [byte(0x62f205), byte(0x62f206), byte(0x62f207)],
      [0x83, 0xb9, 0x5c],
      'koe_mode compare at 0x62f205',
    );
    assert.equal(byte(0x62f208), 1, 'koe_mode == 1 immediate at 0x62f208');
    const jeAt = 0x62f20c;
    assert.equal(jeAt + 6 + u32(jeAt + 2), 0x62f290, 'je to the al=0 return at 0x62f212');
    assert.equal(
      bodyHash(0x62f190, 0x100),
      '4cc24e71cc35253eb235f6dea2cfa9cda653fa896924666e519ee24d705edbd8',
      'voice gate body 0x62f190',
    );
    // Message-voice leaf: named(0) byte stored at +0x1fd (0x6599f8) and the
    // named(1) compare at 0x659976 inverts the suppress flag handed to the
    // exkoe leaf; default playback rate register is 100 (0x64) at 0x6599b6.
    assert.deepEqual(
      [byte(0x659976), byte(0x659977), byte(0x659978), byte(0x659979)],
      [0x80, 0x7d, 0x24, 0x00],
      'cmp byte [ebp+0x24],0 at 0x659976',
    );
    assert.equal(u32(0x6599b7), 100, 'default voice speed 100 at 0x6599b6');
    assert.equal(callTarget(0x6599de), 0x60e7a0, 'koe leaf calls exkoe leaf');
    assert.equal(
      bodyHash(0x659930, 0x46),
      'a2d784b1ed143ee877a6497fdf3be7421a259dd21b4637684d23ab980a2a494c',
      'message-voice leaf body 0x659930',
    );
    // Exkoe leaf stop precedence: arg9 (+0x28) == 0 stops the current voice
    // branch via 0x6f2760(1) at 0x60e7ba before the play call at 0x60e7f5.
    assert.deepEqual(
      [byte(0x60e7a7), byte(0x60e7a8), byte(0x60e7a9), byte(0x60e7aa)],
      [0x80, 0x7d, 0x28, 0x00],
      'cmp byte [ebp+0x28],0 at 0x60e7a7',
    );
    assert.equal(
      0x60e7b2 + (byte(0x60e7b1) & 0x80 ? (byte(0x60e7b1) | 0) - 0x100 : byte(0x60e7b1) | 0),
      0x60e7bf,
    );
    assert.equal(callTarget(0x60e7ba), 0x6f2760, 'voice-stop leaf at 0x60e7ba');
    assert.equal(
      bodyHash(0x60e7a0, 0x8a),
      '8a09af89fe83761b2da8c802d0317406c763f5086e8d5f3b1361efd102127c2d',
      'exkoe leaf body 0x60e7a0',
    );
    // Global exkoe case named table 0x552154 (bound 4 at 0x550ae2).
    assert.equal(byte(0x550ae4), 4, 'exkoe named bound cmp ecx,4 at 0x550ae2');
    const {operand} = openAnemoi();
    const table = operand(0x550aea, 0x552154);
    [0x550aee, 0x550b11, 0x550b16, 0x550b23, 0x550b30].forEach((target, i) =>
      operand(table + i * 4, target),
    );
    // koe_stop (68) form0 pushes the 100ms default fade at 0x551626.
    assert.equal(byte(0x551627), 0x64, 'koe_stop default fade push at 0x551626');
  },
);

test('Anemoi bgmtable case 0x55017c: count/set/set_all/check compares', {skip: optional}, () => {
  const {byte} = openAnemoi();
  assert.deepEqual([byte(0x55017f), byte(0x550180)], [0x85, 0xc0], 'test eax,eax (member 0)');
  assert.equal(byte(0x5501a3), 2, 'member 2 compare at 0x5501a1');
  assert.equal(byte(0x5501b9), 0xff, 'set guards lookup == -1 at 0x5501b7');
  assert.deepEqual([byte(0x5501e6), byte(0x5501e7), byte(0x5501e8)], [0x83, 0xf8, 0x04]);
  assert.equal(byte(0x550244), 1, 'member 1 compare at 0x550242');
  assert.equal(byte(0x550254), 0xff, 'check returns -1 on lookup miss at 0x550252');
});

// --- Runtime harness -------------------------------------------------------

function makeState(overrides = {}) {
  const log = [];
  const tracks = new Set(['theme', 'rain', 'bgm01', 'track']);
  const audio = {
    stop: (...args) => log.push(['stop', ...args]),
    pauseBgm: (...args) => log.push(['pauseBgm', ...args]),
    resumeBgm: (...args) => log.push(['resumeBgm', ...args]),
    bgmName: () => 'theme',
    bgmStart: (...args) => log.push(['bgmStart', ...args]),
    readyBgm: async (...args) => log.push(['readyBgm', ...args]),
    isLoopingBgm: () => false,
    hasBgmTrack: (name) => tracks.has(String(name).toLowerCase()),
    channelLevel: (channel) => {
      log.push(['channelLevel', channel]);
      return 42;
    },
    setChannelLevel: (...args) => log.push(['setChannelLevel', ...args]),
    channelState: () => 0,
    channelRemainingMs: () => 0,
    isPending: () => false,
    fadeRemaining: () => 123,
    bgmPlayPosition: () => 1234,
    pcm: async (...args) => log.push(['pcm', ...args]),
    pcmStart: (...args) => log.push(['pcmStart', ...args]),
    pausePcm: (...args) => log.push(['pausePcm', ...args]),
    resumePcm: (...args) => log.push(['resumePcm', ...args]),
    effect: async (...args) => log.push(['effect', ...args]),
    effectDurationMs: async () => 0,
    effectStart: (...args) => log.push(['effectStart', ...args]),
    voice: async (...args) => log.push(['voice', ...args]),
    voiceStart: (...args) => log.push(['voiceStart', ...args]),
    characterEnabled: (group) => group === 2,
    characterLevel: (group) => 90 + group,
    setCharacterEnabled: (...args) => log.push(['setCharacterEnabled', ...args]),
    setCharacterLevel: (...args) => log.push(['setCharacterLevel', ...args]),
  };
  const state = {
    audio,
    game: {
      config: new Map([
        ['BGM.000', '"Theme", "theme", 48000, 480000, 96000'],
        ['BGM.001', '"Rain", "rain", 48000, 480000, 96000'],
        ['SE.007', '"click"'],
      ]),
      saveKey: 'siglus-test-contracts-audio',
    },
    bgmListened: new Set(),
    pcmEvents: new Map(),
    controller: new AbortController(),
    delay: async (ms, skippable) => {
      log.push(['delay', ms, skippable]);
      return 0;
    },
    readFlags: new Map(),
    pageReadFlags: [],
    pageVoices: [],
    readSkipEnabled: true,
    voiceMode: 0,
    voiceSpeedSwitches: [false, false, false],
    voiceSpeedRate: 100,
    autoEnabled: false,
    scriptAutoMode: false,
    lastKoeNo: -1,
    lastKoeChar: -1,
    skipping: false,
    skipUnread: false,
    ...overrides,
  };
  return {state, log, audio};
}

const cmd = (args, named = [], extra = {}) => ({
  path: [42, 0],
  args,
  named,
  scene: 'main',
  line: 1,
  offset: 0,
  ...extra,
});

test('contracts-audio bgm: unknown named ids are ignored, never a delay (0x563db8)', async () => {
  const {state, log} = makeState();
  // Native scan bound is 5 (0x563db8 ja skips larger ids): named(6)=777 must
  // not become a start delay and named(9) must not suppress the play.
  assert.equal(await executeSiglusBgmCommand(state, 0, cmd(['track', 777], [6])), 0);
  assert.deepEqual(log, [['bgmStart', 'track', true, 0, 0, 0, -1]]);
  log.length = 0;
  assert.equal(await executeSiglusBgmCommand(state, 0, cmd(['track', 5], [9])), 0);
  assert.deepEqual(log, [['bgmStart', 'track', true, 0, 0, 0, -1]]);
});

test('contracts-audio bgm: duplicate named(2) last-wins; wait_flag beats named(1) loop', async () => {
  const {state, log} = makeState({
    waitAudio: async (channel, skippable) => {
      log.push(['waitAudio', channel, skippable]);
      return 7;
    },
  });
  // named(2) twice: 1 then 0 -> last wins, no wait, loop from named(1)=1.
  assert.equal(await executeSiglusBgmCommand(state, 0, cmd(['track', 1, 1, 0], [1, 2, 2])), 0);
  assert.deepEqual(log, [['bgmStart', 'track', true, 0, 0, 0, -1]]);
  log.length = 0;
  // wait_flag=1 forces loop=false (pushed arg1=0 at 0x563e42) even with
  // named(1)=1, then waits non-skippably on the bgm channel.
  assert.equal(await executeSiglusBgmCommand(state, 0, cmd(['track', 1, 1], [1, 2])), 7);
  assert.deepEqual(log, [
    ['bgmStart', 'track', false, 0, 0, 0, -1],
    ['waitAudio', 'bgm', false],
  ]);
});

test('contracts-audio bgm: resume_wait (12), resume form0 (11), wait_fade (5/15)', async () => {
  const {state, log} = makeState({
    waitAudio: async (channel, skippable) => {
      log.push(['waitAudio', channel, skippable]);
      return 3;
    },
  });
  state.recordBgmListened = (name) => log.push(['recordBgmListened', name]);
  // member12 positional fade resumes then waits (0x56426a form1).
  assert.equal(await executeSiglusBgmCommand(state, 12, cmd([250])), 3);
  assert.deepEqual(log, [
    ['recordBgmListened', 'theme'],
    ['resumeBgm', 250],
    ['waitAudio', 'bgm', false],
  ]);
  log.length = 0;
  // member12 form0 still resumes (fade 0) and waits.
  assert.equal(await executeSiglusBgmCommand(state, 12, cmd([])), 3);
  assert.deepEqual(log, [
    ['recordBgmListened', 'theme'],
    ['resumeBgm', 0],
    ['waitAudio', 'bgm', false],
  ]);
  log.length = 0;
  // member11 with only named(0): positional fade is 0, delay is the named value.
  assert.equal(await executeSiglusBgmCommand(state, 11, cmd([700], [0])), 0);
  assert.deepEqual(log, [
    ['recordBgmListened', 'theme'],
    ['resumeBgm', 0, 700],
  ]);
  log.length = 0;
  // wait_fade members delay on the native fade remainder; 15 is skippable.
  assert.equal(await executeSiglusBgmCommand(state, 5, cmd([])), 0);
  assert.equal(await executeSiglusBgmCommand(state, 15, cmd([])), 0);
  assert.deepEqual(log, [
    ['delay', 123, false],
    ['delay', 123, true],
  ]);
});

test('contracts-audio bgm: ready named overrides and volume positional forms', async () => {
  const {state, log} = makeState();
  // member16: named(5) overrides slot B, named(3) is start, named(1)=0 unloops.
  assert.equal(await executeSiglusBgmCommand(state, 16, cmd(['theme', 333, 999, 0], [5, 3, 1])), 0);
  assert.deepEqual(log, [['readyBgm', 'theme', false, 333, 999]]);
  log.length = 0;
  // member6 form1: level=arg0, fade=arg1; member8 form1: level 0, fade=arg0.
  assert.equal(await executeSiglusBgmCommand(state, 6, cmd([100, 250])), 0);
  assert.equal(await executeSiglusBgmCommand(state, 8, cmd([77])), 0);
  assert.deepEqual(log, [
    ['setChannelLevel', 'bgm', 100, 250],
    ['setChannelLevel', 'bgm', 0, 77],
  ]);
});

test('contracts-audio bgm legacy playSiglusBgm: looping same-track is a no-op', async () => {
  const {state, log} = makeState();
  state.audio.isLoopingBgm = () => true;
  await playSiglusBgm(state, 'theme', 10, 20);
  assert.deepEqual(log, [], 'no bgmStart while the same track loops (0x60dc15)');
  state.audio.isLoopingBgm = () => false;
  await playSiglusBgm(state, 'theme', 10, 20);
  assert.deepEqual(log, [['bgmStart', 'theme', true, 10, 20]]);
});

test('contracts-audio pcm root43: stop always fades 100ms, play starts the effect', async () => {
  const {state, log} = makeState();
  assert.equal(executeSiglusPcmCommand(state, 0, cmd(['hit'])), 0);
  // Native form1 pushes 0x64 unconditionally (0x5505c3); the arg is ignored.
  assert.equal(executeSiglusPcmCommand(state, 1, cmd([250])), 0);
  assert.deepEqual(log, [
    ['effectStart', 'pcm', 'hit'],
    ['stop', 'pcm', 100],
  ]);
});

test('contracts-audio pcmch: volumeType defaults to 2; 32 retains previous (0x5645ee)', async () => {
  const {state, log} = makeState();
  const play = (args, named) => executeSiglusPcmchCommand(state, 1, 0, cmd(args, named));
  await play(['wind'], []);
  assert.equal(log.at(-1)[2].volumeType, 2, 'absent named(3) stores the native default 2');
  await play(['wind', 32], [3]);
  assert.equal(log.at(-1)[2].volumeType, 2, '32 is out of [-1..31] -> default 2');
  await play(['wind', 9, 32], [3, 3]);
  assert.equal(log.at(-1)[2].volumeType, 9, 'out-of-range after valid retains 9');
  await play(['wind', -2], [3]);
  assert.equal(log.at(-1)[2].volumeType, 2, '-2 is out of range -> default 2');
});

test('contracts-audio pcmch: unknown named id 12 ignored; duplicate file/bgm last-wins', async () => {
  const {state, log} = makeState();
  state.recordBgmListened = (name) => log.push(['recordBgmListened', name]);
  // Bound is 0xb (0x5645b9): id 12 is skipped, the play still happens.
  assert.equal(await executeSiglusPcmchCommand(state, 1, 0, cmd(['wind', 1], [12])), 0);
  assert.equal(log.at(-1)[0], 'pcmStart');
  assert.equal(log.at(-1)[2].resource, 'wind');
  log.length = 0;
  // duplicate named(7): last file wins; duplicate named(10): last bgm wins.
  await executeSiglusPcmchCommand(state, 1, 0, cmd(['a.wav', 'b.wav'], [7, 7]));
  assert.equal(log.at(-1)[2].resource, 'b.wav', 'last named(7) wins');
  log.length = 0;
  await executeSiglusPcmchCommand(state, 1, 0, cmd(['theme', 'rain'], [10, 10]));
  assert.equal(log.at(-1)[2].resource, 'rain', 'last named(10) wins');
  assert.deepEqual(log[0], ['recordBgmListened', 'rain']);
  // With no file, bgm_name beats koe_no (native scan order at 0x56465e).
  log.length = 0;
  await executeSiglusPcmchCommand(state, 1, 0, cmd(['alias', 42], [10, 8]));
  assert.equal(log.at(-1)[2].resource, 'alias', 'bgm_name beats koe_no');
  // opcode 2 is the positional play_loop form: loop defaults true.
  log.length = 0;
  await executeSiglusPcmchCommand(state, 1, 2, cmd(['wind']));
  assert.equal(log.at(-1)[2].loop, true, 'opcode 2 loops');
});

test('contracts-audio pcmch: pause/resume defaults, resume_wait (17), wait_fade (7/8)', async () => {
  const {state, log} = makeState({
    waitAudio: async (channel, skippable) => {
      log.push(['waitAudio', channel, skippable]);
      return 5;
    },
  });
  // opcode10 pause: no positional fade -> 100ms (ready-block default family).
  assert.equal(await executeSiglusPcmchCommand(state, 2, 10, cmd([])), 0);
  assert.equal(await executeSiglusPcmchCommand(state, 2, 10, cmd([0])), 0);
  assert.equal(await executeSiglusPcmchCommand(state, 2, 10, cmd([-30])), 0);
  assert.deepEqual(log, [
    ['pausePcm', 2, 100],
    ['pausePcm', 2, 0],
    ['pausePcm', 2, 0],
  ]);
  log.length = 0;
  // opcode9 resume: duplicate named(0) delay is last-wins.
  assert.equal(await executeSiglusPcmchCommand(state, 2, 9, cmd([40, 300, 700], [0, 0])), 0);
  assert.deepEqual(log, [['resumePcm', 2, 40, 700]]);
  log.length = 0;
  // opcode17 resume_wait resumes then waits non-skippably (0x564b8c).
  assert.equal(await executeSiglusPcmchCommand(state, 2, 17, cmd([90])), 5);
  assert.deepEqual(log, [
    ['resumePcm', 2, 90],
    ['waitAudio', 'pcm2', false],
  ]);
  log.length = 0;
  // opcode7 wait_fade_key is skippable, opcode8 wait_fade is not (0x564c47).
  assert.equal(await executeSiglusPcmchCommand(state, 2, 7, cmd([])), 0);
  assert.equal(await executeSiglusPcmchCommand(state, 2, 8, cmd([])), 0);
  assert.deepEqual(log, [
    ['delay', 123, true],
    ['delay', 123, false],
  ]);
});

test('contracts-audio pcmch: wait/check/volume opcodes 3/4/6/12/13/14/15', async () => {
  const {state, log} = makeState({
    waitAudio: async (channel, skippable) => {
      log.push(['waitAudio', channel, skippable]);
      return 4;
    },
  });
  state.audio.channelState = () => 2;
  assert.equal(await executeSiglusPcmchCommand(state, 1, 3, cmd([])), 4);
  assert.equal(await executeSiglusPcmchCommand(state, 1, 6, cmd([])), 4);
  assert.equal(await executeSiglusPcmchCommand(state, 1, 4, cmd([])), 2);
  assert.equal(await executeSiglusPcmchCommand(state, 1, 12, cmd([])), 42);
  assert.deepEqual(log.slice(0, 2), [
    ['waitAudio', 'pcm1', false],
    ['waitAudio', 'pcm1', true],
  ]);
  log.length = 0;
  // Volume forms: 13 al1 fade=arg1; 14 al1 level 255 fade=arg0; 15 al0 fade=arg0.
  assert.equal(await executeSiglusPcmchCommand(state, 1, 13, cmd([100, 250])), 0);
  assert.equal(await executeSiglusPcmchCommand(state, 1, 14, cmd([60])), 0);
  assert.equal(await executeSiglusPcmchCommand(state, 1, 15, cmd([70])), 0);
  assert.deepEqual(log, [
    ['setChannelLevel', 'pcm1', 100, 250],
    ['setChannelLevel', 'pcm1', 255, 60],
    ['setChannelLevel', 'pcm1', 0, 70],
  ]);
});

test('contracts-audio pcmevent: volumeType default 2 and stop fade gate (0x565388)', async () => {
  const {state, log} = makeState();
  // No named(3): the stored default 2 (0x56550e) lands in the event config.
  assert.equal(await executeSiglusPcmeventCommand(state, 0, 0, cmd([1, ['rain', 10, 20]])), 0);
  assert.equal(state.pcmEvents.get(0).config.options.volumeType, 2);
  // op3 with arg0=1 fades the channel 100ms (push 0x64 at 0x565388) and clears.
  assert.equal(await executeSiglusPcmeventCommand(state, 0, 3, cmd([1])), 0);
  assert.deepEqual(
    log.filter(([op]) => op === 'stop'),
    [['stop', 'pcm1', 100]],
  );
  assert.equal(state.pcmEvents.has(0), false);
  // op3 with no args resets silently: no fade call, slot still cleared.
  startSiglusPcmEventSequence(state, 4, 1, [{file: 'x', minTime: 0, maxTime: 0}], {}, false);
  log.length = 0;
  assert.equal(await executeSiglusPcmeventCommand(state, 4, 3, cmd([])), 0);
  assert.deepEqual(
    log.filter(([op]) => op === 'stop'),
    [],
  );
  assert.equal(state.pcmEvents.has(4), false);
});

test('contracts-audio pcmevent: wait op4/op6 only park on oneshot events', async () => {
  const {state, log} = makeState();
  startSiglusPcmEventSequence(state, 1, 2, [{file: 'x', minTime: 0, maxTime: 0}], {}, true);
  try {
    // Loop-mode event: op4 returns immediately without touching delay.
    assert.equal(await executeSiglusPcmeventCommand(state, 1, 4, cmd([])), 0);
    assert.deepEqual(
      log.filter(([op]) => op === 'delay'),
      [],
    );
  } finally {
    stopSiglusPcmEvent(state, 1, false);
  }
  // Oneshot event: op6 polls with 32ms skippable slices until delay aborts.
  startSiglusPcmEventSequence(state, 2, 2, [{file: 'x', minTime: 0, maxTime: 0}], {}, false);
  try {
    state.delay = async (ms, skippable) => {
      log.push(['delay', ms, skippable]);
      return 1;
    };
    assert.equal(await executeSiglusPcmeventCommand(state, 2, 6, cmd([])), 1);
    assert.deepEqual(log.at(-1), ['delay', 32, true]);
  } finally {
    stopSiglusPcmEvent(state, 2, false);
  }
  // Oneshot event removed mid-wait: op4 exits 0 once the slot is gone.
  startSiglusPcmEventSequence(state, 3, 2, [{file: 'x', minTime: 0, maxTime: 0}], {}, false);
  try {
    state.delay = async (ms, skippable) => {
      log.push(['delay', ms, skippable]);
      stopSiglusPcmEvent(state, 3, false);
      return 0;
    };
    assert.equal(await executeSiglusPcmeventCommand(state, 3, 4, cmd([])), 0);
    assert.deepEqual(log.at(-1), ['delay', 32, false]);
  } finally {
    stopSiglusPcmEvent(state, 3, false);
  }
});

test('contracts-audio pcmevent random: entry defaults keep raw min/max order', async () => {
  const {state} = makeState();
  await executeSiglusPcmeventCommand(state, 5, 2, cmd([3, ['a'], ['b', 50], ['c', 70, 90, 40]]));
  const config = state.pcmEvents.get(5)?.config;
  stopSiglusPcmEvent(state, 5, false);
  assert.equal(config.mode, 'random');
  assert.equal(config.pcmchNo, 3);
  assert.deepEqual(config.entries, [
    {file: 'a', minTime: 0, maxTime: 0, probability: 1},
    {file: 'b', minTime: 0, maxTime: 0, probability: 50},
    {file: 'c', minTime: 90, maxTime: 40, probability: 70},
  ]);
});

test('contracts-audio koe message: op26/op27 waits, missing voice, mode gate precedence', async () => {
  const {state, log} = makeState({
    waitAudio: async (channel, skippable) => {
      log.push(['waitAudio', channel, skippable]);
      return 9;
    },
  });
  // op26 waits non-skippably after the voice starts; op27 skippably.
  assert.equal(await executeSiglusMessageVoice(state, cmd([101, 2]), 26, 0), 9);
  assert.deepEqual(log, [
    ['voice', 101, 'voice', 2, undefined, 1],
    ['waitAudio', 'voice', false],
  ]);
  log.length = 0;
  assert.equal(await executeSiglusMessageVoice(state, cmd([102]), 27, 0), 9);
  assert.deepEqual(log, [
    ['voice', 102, 'voice', undefined, undefined, 1],
    ['waitAudio', 'voice', true],
  ]);
  // Missing voice: playVoiceSafe reports false, op26 returns 0 without waiting.
  log.length = 0;
  state.playVoiceSafe = async () => false;
  assert.equal(await executeSiglusMessageVoice(state, cmd([103]), 26, 0), 0);
  assert.deepEqual(log, []);
  delete state.playVoiceSafe;
  // koe_mode == 1 (gate 0x62f205) precedes the named(1) skip bypass: a muted
  // cue stays silent even when named(1) would bypass skipping.
  state.voiceMode = 1;
  state.skipping = true;
  assert.equal(await executeSiglusMessageVoice(state, cmd([104, 1], [1]), 9, 0), 0);
  assert.deepEqual(log, []);
  assert.equal(state.lastKoeNo, 104, 'latest koe is still recorded (0x659a63)');
  // Duplicate named(1) is last-wins: [0,1] plays while skipping, [1,0] does not.
  state.voiceMode = 0;
  assert.equal(await executeSiglusMessageVoice(state, cmd([105, 0, 1], [1, 1]), 9, 0), 0);
  assert.deepEqual(log, [['voiceStart', 105, 'voice', undefined, undefined, 1]]);
  log.length = 0;
  assert.equal(await executeSiglusMessageVoice(state, cmd([106, 1, 0], [1, 1]), 9, 0), 0);
  assert.deepEqual(log, []);
});

test('contracts-audio exkoe: root defaults 87/88/89 and named overrides (0x550a53)', async () => {
  const {state, log} = makeState({
    waitAudio: async (channel, skippable) => {
      log.push(['waitAudio', channel, skippable]);
      return 6;
    },
  });
  // 87 fire-and-forget, 88 wait, 89 wait with key.
  assert.equal(await executeSiglusKoeCommand(state, 87, cmd([201]), 0), 0);
  assert.equal(await executeSiglusKoeCommand(state, 88, cmd([202]), 0), 6);
  assert.equal(await executeSiglusKoeCommand(state, 89, cmd([203]), 0), 6);
  assert.deepEqual(log, [
    ['voiceStart', 201, 'voice', undefined, undefined, 1],
    ['voice', 202, 'voice', undefined, undefined, 1],
    ['waitAudio', 'voice', false],
    ['voice', 203, 'voice', undefined, undefined, 1],
    ['waitAudio', 'voice', true],
  ]);
  log.length = 0;
  // named(2)=0 overrides the 88 wait default; named(2)=1/named(3)=1 arms 87.
  assert.equal(await executeSiglusKoeCommand(state, 88, cmd([204, 0], [2]), 0), 0);
  assert.deepEqual(log, [['voiceStart', 204, 'voice', undefined, undefined, 1]]);
  log.length = 0;
  assert.equal(await executeSiglusKoeCommand(state, 87, cmd([205, 1, 1], [2, 3]), 0), 6);
  assert.deepEqual(log, [
    ['voice', 205, 'voice', undefined, undefined, 1],
    ['waitAudio', 'voice', true],
  ]);
  log.length = 0;
  // Negative chara_no falls back to no character (edi=-1 default at 0x550acb).
  assert.equal(await executeSiglusKoeCommand(state, 87, cmd([206, -1]), 0), 0);
  assert.deepEqual(log, [['voiceStart', 206, 'voice', undefined, undefined, 1]]);
  // While skipping, exkoe is fully suppressed: no stop, no play, no wait.
  log.length = 0;
  state.skipping = true;
  assert.equal(await executeSiglusKoeCommand(state, 89, cmd([207]), 0), 0);
  assert.deepEqual(log, []);
  state.skipping = false;
  // koe_wait (85) waits non-skippably and returns 0; koe_wait_key (99) returns
  // the wait result with skippable=true.
  log.length = 0;
  assert.equal(await executeSiglusKoeCommand(state, 85, cmd([]), 0), 0);
  assert.equal(await executeSiglusKoeCommand(state, 99, cmd([]), 0), 6);
  assert.deepEqual(log, [
    ['waitAudio', 'voice', false],
    ['waitAudio', 'voice', true],
  ]);
});

test('contracts-audio chrkoe/bgmtable: reset forms and member 3 has no handler', async () => {
  const {state, log} = makeState();
  // 143 with a nonzero flag enables; 144 resets to the Gameexe default
  // (undefined at the mixer), mirroring setCharacterEnabled at 0x62f200.
  assert.equal(executeSiglusChrkoeCommand(state, 143, [2, 2]), 0);
  assert.equal(executeSiglusChrkoeCommand(state, 144, [2]), 0);
  assert.deepEqual(log, [
    ['setCharacterEnabled', 2, true],
    ['setCharacterEnabled', 2, undefined],
  ]);
  // bgmtable member 3 falls through every native compare (0/2/4/1) -> no result.
  assert.equal(executeSiglusBgmtableCommand(state, 3, cmd([])), undefined);
  // member2 with flag 0 unmarks a listened track; member4 with no arg clears
  // all declared tracks (Boolean(0) at 0x550222 setne on the arg word).
  state.bgmListened.add('theme');
  assert.equal(executeSiglusBgmtableCommand(state, 2, cmd(['theme', 0])), 0);
  assert.equal(state.bgmListened.has('theme'), false);
  state.bgmListened.add('theme');
  state.bgmListened.add('rain');
  assert.equal(executeSiglusBgmtableCommand(state, 4, cmd([])), 0);
  assert.equal(state.bgmListened.size, 0);
});

test('contracts-audio wait/voice-rate helpers: paused channel, pending poll, auto switch', async () => {
  const {state, log} = makeState({
    delay: async (ms, skippable) => {
      log.push(['delay', ms, skippable]);
      return 0;
    },
  });
  // Channel state 2 (paused/fading) is not "playing": wait returns at once.
  state.audio.channelState = () => 2;
  assert.equal(await waitSiglusAudio(state, 'voice', true), 0);
  assert.deepEqual(log, []);
  // Remaining time 0 with a pending decode polls in 16ms slices (leaf 0x60e830).
  let polls = 0;
  state.audio.channelState = () => (++polls <= 2 ? 1 : 0);
  state.audio.channelRemainingMs = () => 0;
  state.audio.isPending = () => true;
  assert.equal(await waitSiglusAudio(state, 'voice', false), 0);
  assert.deepEqual(log, [
    ['delay', 16, false],
    ['delay', 16, false],
  ]);
  // scriptAutoMode also selects the auto switch slot ([mgr+0x155] at 0x6599a5).
  state.voiceSpeedSwitches = [false, true, false];
  state.voiceSpeedRate = 150;
  state.scriptAutoMode = true;
  assert.equal(siglusVoicePlaybackRate(state), 1.5);
});
