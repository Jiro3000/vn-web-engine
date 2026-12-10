import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  executeSiglusBgmtableCommand as playerExecuteSiglusBgmtableCommand,
  executeSiglusKoeCommand as playerExecuteSiglusKoeCommand,
  SiglusPlayer,
  siglusEditboxCommand as playerSiglusEditboxCommand,
  siglusSystemCommand as playerSiglusSystemCommand,
} from '../dist/engines/siglus/player.js';
import {executeSiglusBgmtableCommand} from '../dist/engines/siglus/audio-dispatch.js';
import {executeSiglusKoeCommand} from '../dist/engines/siglus/audio-dispatch.js';
import {siglusEditboxCommand} from '../dist/engines/siglus/system-commands.js';
import {siglusSystemCommand} from '../dist/engines/siglus/system-commands.js';
import {auditScenePackBytecode} from './helpers/siglus-game-suite.mjs';
import {SiglusScenePack} from '../dist/formats/siglus/scene-pack.js';

// Parity-2 (roots 65..255): every anemoi Scene.pck command/property path with
// root >= 65 was enumerated (faithful VM stack walk + reachable op48/op5/op32
// audit) and cross-checked against the TypeScript dispatchers and raw objdump
// of the pinned anemoi SiglusEngine.exe (1.1.141.3,
// sha256 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28).
// Plain roots used: 65 excall, 68 koe_stop, 70 screen.quake, 74 save title,
// 76 selbtn, 78 cgtable, 80/81 capture(_free), 83 locals (VM-internal),
// 84 message delim, 85 koe_wait, 86 input, 87 koe play, 92 system, 96 frame,
// 97 editbox, 99 koe_wait_key, 105 database, 114 insert_msgbk_img, 115 pp,
// 116 mwnd no, 123 bgmtable, 131 scene name, 135 mask, 141 clear_call_stack,
// 145 msgbk, 149/150 selpoint staging, 151 pen offset, 158 get_line_no,
// 164/165 share capture, 188 joypad. Linear-walk-only composites starting
// 93/100/400 are unreachable stack artifacts (no reachable op48/op5/op32
// dispatch has those roots); findings below cite native VAs.

const GAME_DIR = '/Volumes/Transcend/Torrents/1GAMES/anemoi';
const installed = fs.existsSync(path.join(GAME_DIR, 'Scene.pck'));

const plainPlayer = (extra = {}) => ({
  stagePath: (pathArr) => pathArr,
  display: {},
  game: {config: new Map(), saveKey: 'parity-2'},
  unhandledCommands: new Map(),
  ...extra,
});
const runPlain = (plain, pathArr, args = [], extra = {}) =>
  SiglusPlayer.prototype.command.call(plain, {
    path: pathArr,
    args,
    named: [],
    scene: 't',
    offset: 0,
    line: 1,
    ...extra,
  });

test(
  'anemoi roots >=65 reachable command paths are present in the corpus audit',
  {skip: !installed},
  () => {
    const pack = new SiglusScenePack(fs.readFileSync(path.join(GAME_DIR, 'Scene.pck')));
    const coverage = auditScenePackBytecode(pack, {
      expectedSceneCount: 538,
      exactInstructions: 8_837_083,
    });
    assert.equal(coverage.commandPaths.size, 773);
    const roots = new Set();
    for (const key of coverage.commandPaths.keys()) {
      const root = Number(key.split('.')[0]);
      if (root >= 65) roots.add(root);
    }
    for (const root of [
      65, 68, 70, 74, 76, 78, 80, 81, 83, 84, 85, 86, 87, 92, 96, 97, 99, 105, 114, 115, 116, 123,
      131, 135, 141, 145, 149, 150, 151, 158, 164, 165, 188,
    ]) {
      assert.ok(roots.has(root), `missing audited root ${root}`);
    }
    // Representative paths per root family audited in this slice.
    for (const key of [
      '65.12',
      '65.13.87',
      '65.13.98',
      '68',
      '70.25.-1.*.0',
      '70.25.-1.*.8',
      '70.25.-1.*.10',
      '74',
      '76',
      '78.2',
      '78.3',
      '78.6',
      '78.9',
      '80',
      '81',
      '84',
      '85',
      '86.0.1',
      '86.0.5',
      '86.0.6',
      '86.1.5',
      '86.2',
      '86.3',
      '87',
      '92.0',
      '92.6',
      '92.7',
      '92.11',
      '92.13',
      '92.15',
      '96',
      '97.-1.*.0',
      '97.-1.*.3',
      '97.-1.*.7',
      '99',
      '105.-1.*.0',
      '105.-1.*.1',
      '114',
      '115',
      '116',
      '123.1',
      '123.2',
      '123.4',
      '131',
      '135.-1.*.0',
      '135.-1.*.1',
      '135.-1.*.2.0',
      '141',
      '145.1',
      '145.2',
      '145.3',
      '145.4',
      '145.5',
      '149',
      '150',
      '151',
      '158',
      '164',
      '165',
      '188.0.-1.*.1',
      '188.0.-1.*.6',
    ]) {
      assert.ok(coverage.commandPaths.has(key), `missing audited path ${key}`);
    }
  },
);

test('bare 151 is the mwnd pen-offset alias, not a window translate (0x551504 -> 0x554c3c)', async () => {
  const calls = [];
  const plain = plainPlayer({
    display: {
      resetMwndPenOffset: () => calls.push(['reset']),
      setMwndPenOffset: (x, y) => calls.push(['set', x, y]),
      // The old routing called this; native never touches CSS translate here.
      repPosition: () => calls.push(['repPosition']),
    },
  });
  assert.equal(await runPlain(plain, [151]), 0);
  assert.equal(await runPlain(plain, [151], [10.9, -20.9]), 0);
  assert.equal(await runPlain(plain, [151], [5]), 0, '1-arg form is a no-op (0x554c3c overloads)');
  assert.deepEqual(calls, [['reset'], ['set', 10, -20]]);

  // Plain receivers without the display seams stay handled (optional calls).
  const bare = plainPlayer({display: {}});
  assert.equal(await runPlain(bare, [151]), 0);
  assert.equal(await runPlain(bare, [151], [1, 2]), 0);
});

test('selpoint staging 149 copies the checkpoint instead of aliasing it (0x550ed3 -> 0x65aa90)', async () => {
  const plain = Object.assign(Object.create(SiglusPlayer.prototype), {
    stagePath: (pathArr) => pathArr,
    game: {config: new Map(), saveKey: 'parity-2', pack: {sceneNames: [], commandNames: []}},
    savePoint: {thumbnail: 'before', bgm: 'theme'},
    selectionSaves: [],
    saveCount: () => 100,
  });
  assert.equal(await runPlain(plain, [149]), 0);
  plain.savePoint.thumbnail = 'after';
  assert.equal(
    plain.stagedSelectionSave.thumbnail,
    'before',
    'staged copy is insulated from later edits',
  );
  assert.notEqual(plain.stagedSelectionSave, plain.savePoint);
  assert.equal(await runPlain(plain, [150]), 0);
  assert.equal(plain.selectionSaves.length, 1);
  assert.equal(plain.selectionSaves[0].thumbnail, 'before');
  assert.equal(plain.stagedSelectionSave, undefined);

  // No checkpoint yet: staging stays empty and commits nothing (0x550ec3
  // copies the zeroed checkpoint struct; the commit guard 0x65cac0 then
  // has no selection point to remember in the web model).
  const empty = Object.assign(Object.create(SiglusPlayer.prototype), {
    stagePath: (pathArr) => pathArr,
    game: {config: new Map(), saveKey: 'parity-2'},
    selectionSaves: [],
    saveCount: () => 100,
  });
  assert.equal(await runPlain(empty, [149]), 0);
  assert.equal(await runPlain(empty, [150]), 0);
  assert.equal(empty.selectionSaves.length, 0);
});

test('database 105 out-of-range slots resolve to the untouched result (0x5500d7 -> 0x551e30)', async () => {
  const calls = [];
  const db = {
    getNum: (a, b) => 1000 + a + b,
    getStr: (a, b) => `row${a}:${b}`,
    hasRow: () => true,
    checkColumn: (c) => c,
    findNum: () => -1,
    findStr: () => -1,
  };
  const plain = plainPlayer({
    game: {config: new Map([['DATABASE.CNT', '8']]), saveKey: 'parity-2'},
    loadDatabase: async (index) => {
      calls.push(index);
      return index === 3 ? undefined : db;
    },
  });
  // anemoi declares DATABASE.CNT=8 and uses slots 0..7; slot 8 is out of range.
  assert.equal(await runPlain(plain, [105, -1, 8, 0], [1, 2]), 0);
  assert.equal(await runPlain(plain, [105, -1, 8, 1], [1, 2]), '');
  assert.equal(await runPlain(plain, [105, -1, -1, 1], [1, 2]), '');
  assert.deepEqual(
    calls,
    [],
    'out-of-range slots never reach the loader (0x5612a0 null at 0x5500d5)',
  );
  // In-range but unloaded slot: same untouched-result success tail.
  assert.equal(await runPlain(plain, [105, -1, 3, 0], [1, 2]), 0);
  assert.equal(await runPlain(plain, [105, -1, 3, 1], [1, 2]), '');
  assert.equal(await runPlain(plain, [105, -1, 3, 5], [1, 2]), 0);
  // Loaded slot dispatches normally; unknown members stay untouched.
  assert.equal(await runPlain(plain, [105, -1, 0, 0], [1, 2]), 1003);
  assert.equal(await runPlain(plain, [105, -1, 0, 1], [1, 2]), 'row1:2');
  assert.equal(await runPlain(plain, [105, -1, 0, 2], [1, 2]), 0);
  assert.equal(playerSiglusEditboxCommand, siglusEditboxCommand, 'player re-export identity');
});

test('system get_calendar 92.14 fills present refs without requiring 8 args (0x569322)', async () => {
  const calls = [];
  const state = {vm: {assign: (ref, value) => calls.push([ref, value])}};
  const now = new Date();
  const refs = [
    [31, -1, 0],
    [31, -1, 1],
    [31, -1, 2],
  ];
  assert.equal(
    await siglusSystemCommand(state, 14, {path: [92, 14], args: refs, named: []}),
    0,
    'fewer than 8 refs is handled (missing slots are zeroed defaults natively)',
  );
  assert.deepEqual(calls, [
    [refs[0], now.getFullYear()],
    [refs[1], now.getMonth() + 1],
    [refs[2], now.getDate()],
  ]);
  calls.length = 0;
  assert.equal(await siglusSystemCommand(state, 14, {path: [92, 14], args: [], named: []}), 0);
  assert.deepEqual(calls, []);
  assert.equal(playerSiglusSystemCommand, siglusSystemCommand, 'player re-export identity');

  // File-existence member 6 normalizes separators and case (0x569763 prefix check).
  const files = new Map([['wav/se.wav', {}]]);
  const fileState = {game: {files}};
  assert.equal(
    await siglusSystemCommand(fileState, 6, {path: [92, 6], args: ['WAV\\SE.WAV'], named: []}),
    1,
  );
  assert.equal(
    await siglusSystemCommand(fileState, 6, {path: [92, 6], args: ['wav/missing.wav'], named: []}),
    0,
  );
});

test('insert_msgbk_img 114 creates a typed image backlog entry (0x5516f2 -> 0x680ee0)', async () => {
  const plain = Object.assign(Object.create(SiglusPlayer.prototype), {
    stagePath: (pathArr) => pathArr,
    game: {config: new Map(), saveKey: 'parity-2'},
    backlog: [],
    historyNext: false,
  });
  assert.equal(await runPlain(plain, [114], ['ev01']), 0);
  assert.deepEqual(plain.backlog[0], {
    name: '',
    text: [{text: '', image: 'ev01', imageX: 0}],
    voices: [],
  });
  assert.equal(await runPlain(plain, [114], ['ev02', 25.9]), 0);
  assert.deepEqual(plain.backlog[1].text[0], {text: '', image: 'ev02', imageX: 25});
});

test('excall joypad override getter defaults to -1 on plain receivers (0x54d31e)', async () => {
  const plain = plainPlayer({});
  assert.equal(await runPlain(plain, [65, 13, 100]), -1);
  assert.equal(await runPlain(plain, [65, 13, 98], [2]), 0);
  assert.equal(await runPlain(plain, [65, 13, 100]), 2);
  assert.equal(await runPlain(plain, [65, 13, 99]), 0);
  assert.equal(await runPlain(plain, [65, 13, 100]), -1);
});

test('bare handled roots: 84 delimiter, 116 mwnd no, 131 scene name, 141 clear stack, 158 line no', async () => {
  const plain = plainPlayer({
    display: {messageWindow: 3},
    vm: {
      clearCallStack: () => {
        plain.cleared = (plain.cleared ?? 0) + 1;
      },
    },
  });
  assert.equal(await runPlain(plain, [84]), 0, 'mwnd member 49 alias is an idempotent no-op here');
  assert.equal(await runPlain(plain, [116]), 3);
  assert.equal(await runPlain(plain, [131], [], {scene: '__sys_x'}), '__sys_x');
  assert.equal(await runPlain(plain, [141]), 0);
  assert.equal(plain.cleared, 1);
  assert.equal(await runPlain(plain, [158], [], {line: 42}), 42);
  assert.equal(plain.unhandledCommands.size, 0);
});

test('input confirm op6 (86.0.6) and joypad state (188.0.-1.code.op) stay handled', async () => {
  const plain = plainPlayer({
    display: {
      inputState: (button, operation) => (button === 0 && operation === 6 ? 1 : 0),
      consumeMouseHold: () => 0,
      virtualKeyState: () => 0,
      consumeKeyHold: () => 0,
      isShortcutKeyDisabled: () => false,
    },
    joypad: {state: (code, op) => code * 10 + op, consumeHold: () => 0},
    systemCallActive: false,
    historyOpen: false,
  });
  assert.equal(
    await runPlain(plain, [86, 0, 6]),
    1,
    'confirm is_down aggregates mouse op6 (0x552c40)',
  );
  assert.equal(await runPlain(plain, [188, 0, -1, 4, 6]), 46);
  assert.equal(await runPlain(plain, [188, 0, -1, 5, 1]), 51);
});

test('cgtable percentage 78.6 returns 0 when nothing is viewed (0x55f8ec je)', async () => {
  const plain = plainPlayer({
    loadCgTable: async () => {},
    cgTable: new Map(),
    cgFlags: new Map(),
    cgEntryFlags: [0, 1],
    cgNameByFlag: new Map(),
    cgFlagCount: () => 2,
  });
  assert.equal(await runPlain(plain, [78, 6], []), 0);
  plain.cgFlags.set(0, 1);
  assert.equal(await runPlain(plain, [78, 6], []), 50);
  assert.equal(await runPlain(plain, [78, 2], ['missing']), -1);
});

test('editbox out-of-range slot and bgmtable missing track keep native defaults', async () => {
  const editState = {game: {config: new Map()}, display: {}};
  assert.equal(
    siglusEditboxCommand(editState, -1, [97, -1, 9, 3], {
      path: [97, -1, 9, 3],
      args: [],
      named: [],
    }),
    '',
  );
  assert.equal(
    siglusEditboxCommand(editState, -1, [97, -1, 9, 0], {
      path: [97, -1, 9, 0],
      args: [],
      named: [],
    }),
    0,
  );
  assert.equal(playerSiglusEditboxCommand, siglusEditboxCommand, 'player re-export identity');

  const bgmState = {
    game: {config: new Map([['BGM.000', '"theme"']])},
    audio: {hasBgmTrack: (key) => key === 'theme'},
    bgmListened: new Set(),
  };
  assert.equal(
    executeSiglusBgmtableCommand(bgmState, 1, {path: [123, 1], args: ['missing'], named: []}),
    -1,
    'lookup failure returns -1 (0x550247)',
  );
  assert.equal(
    executeSiglusBgmtableCommand(bgmState, 1, {path: [123, 1], args: ['theme'], named: []}),
    0,
  );
  assert.equal(
    playerExecuteSiglusBgmtableCommand,
    executeSiglusBgmtableCommand,
    'player re-export identity',
  );
});

test('koe_stop 68 defaults to a 100ms fade and clamps negative fades (0x551626 -> 0x612760)', async () => {
  const calls = [];
  const state = {audio: {stop: (channel, fade) => calls.push([channel, fade])}};
  assert.equal(await executeSiglusKoeCommand(state, 68, {path: [68], args: [], named: []}, 0), 0);
  assert.equal(await executeSiglusKoeCommand(state, 68, {path: [68], args: [-5], named: []}, 0), 0);
  assert.deepEqual(calls, [
    ['voice', 100],
    ['voice', 0],
  ]);
  assert.equal(playerExecuteSiglusKoeCommand, executeSiglusKoeCommand, 'player re-export identity');
});

test('excall counter 65.6 indexed ops route to system counters with bounds', async () => {
  const calls = [];
  const plain = plainPlayer({
    systemCounters: new Map(),
    counterCount: () => 16,
    counter: (counters, id, operation, args) => {
      calls.push([id, operation]);
      return id * 10 + operation;
    },
  });
  assert.equal(await runPlain(plain, [65, 6, -1, 2, 1], []), 21);
  assert.equal(await runPlain(plain, [65, 6, -1, 2, 3], []), 23);
  assert.equal(
    await runPlain(plain, [65, 6, -1, 99, 1], []),
    0,
    'out-of-range counter id is a handled 0',
  );
  assert.deepEqual(calls, [
    [2, 1],
    [2, 3],
  ]);
});
