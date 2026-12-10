import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {executeSiglusPcmchCommand} from '../dist/engines/siglus/audio-dispatch.js';
import {siglusObjectCommand} from '../dist/engines/siglus/object-commands.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {
  SiglusPlayer,
  executeSiglusPcmchCommand as playerExecuteSiglusPcmchCommand,
  siglusMathCommand as playerSiglusMathCommand,
  siglusObjectCommand as playerSiglusObjectCommand,
  siglusSyscomCommand as playerSiglusSyscomCommand,
} from '../dist/engines/siglus/player.js';
import {siglusMathCommand} from '../dist/engines/siglus/system-commands.js';
import {siglusSyscomCommand} from '../dist/engines/siglus/syscom-commands.js';
import {auditScenePackBytecode} from './helpers/siglus-game-suite.mjs';
import {SiglusScenePack} from '../dist/formats/siglus/scene-pack.js';

// Parity-1 (roots 0..64): every anemoi Scene.pck command/property path with
// root <= 64 was enumerated (faithful VM stack walk + reachable audit) and
// cross-checked against the TypeScript dispatchers and raw objdump of the
// pinned anemoi SiglusEngine.exe (1.1.141.3). Findings below cite native VAs.

const GAME_DIR = '/Volumes/Transcend/Torrents/1GAMES/anemoi';
const installed = fs.existsSync(path.join(GAME_DIR, 'Scene.pck'));

test(
  'anemoi roots 0..64 reachable command paths are present in the corpus audit',
  {
    skip: !installed,
  },
  () => {
    const pack = new SiglusScenePack(fs.readFileSync(path.join(GAME_DIR, 'Scene.pck')));
    const coverage = auditScenePackBytecode(pack, {
      expectedSceneCount: 538,
      exactInstructions: 8_837_083,
    });
    assert.equal(coverage.commandPaths.size, 773);
    // Representative paths per root family audited in this slice.
    for (const key of [
      '20.3',
      '24.-1.*.1',
      '36',
      '37.2.-1.*.126',
      '37.6.-1.*.2',
      '38.2.-1.*.137',
      '39.1',
      '39.2',
      '40.-1.*.1',
      '42.0',
      '44.-1.*.0',
      '45.9',
      '46.10',
      '52.-1.*.5',
      '53.-1.*.1',
      '57',
      '60',
      '61',
      '63.0',
      '63.192',
    ]) {
      assert.ok(coverage.commandPaths.has(key), `missing audited path ${key}`);
    }
  },
);

test('syscom scene routing 63.0..63.3: missing config key is a handled no-op (0x56a0e3/0x56db0f)', async () => {
  // Native cases call leaves 0x66b680/0x66ba70/0x66bb00/0x66cb90, which
  // search the configured scene vector via 0x669940 (severity-9 log at
  // 0x6699a7 when absent) and jump to success 0x56db0f regardless.
  const calls = [];
  const state = {
    game: {
      config: new Map(),
      pack: {sceneNames: [], commandNames: []},
      saveKey: 'parity-1',
    },
    runSystemScene: async (scene, entry, parameters) => {
      calls.push([scene, entry, parameters]);
    },
  };
  for (const member of [0, 1, 2, 3]) {
    assert.equal(
      await siglusSyscomCommand(state, member, {path: [63, member], args: [], named: []}),
      0,
      `member ${member} without config key must not throw or fall through`,
    );
  }
  assert.deepEqual(calls, []);

  // Malformed (unquoted) values resolve to no scene name: also a no-op.
  state.game.config.set('SAVE_SCENE', 'no-quotes-here');
  assert.equal(
    await siglusSyscomCommand(state, 1, {path: [63, 1], args: [], named: []}),
    0,
    'unquoted SAVE_SCENE value is a no-op',
  );
  assert.deepEqual(calls, []);

  // Present keys route through the same fallback (anemoi carries all four).
  state.game.config.set('SAVE_SCENE', '"__sys_saveload", 00');
  state.game.config.set('CANCEL_SCENE', '"__sys_cancel", 00');
  assert.equal(await siglusSyscomCommand(state, 1, {path: [63, 1], args: [], named: []}), 0);
  assert.equal(await siglusSyscomCommand(state, 0, {path: [63, 0], args: [], named: []}), 0);
  assert.deepEqual(calls, [
    ['__sys_saveload', 0, []],
    ['__sys_cancel', 0, []],
  ]);
  assert.equal(playerSiglusSyscomCommand, siglusSyscomCommand, 'player re-export identity');
});

test('syscom 63.0 missing CANCEL_SCENE through SiglusPlayer.prototype.command is handled (0x56a0e3)', async () => {
  const plain = {
    game: {
      config: new Map(),
      pack: {sceneNames: [], commandNames: []},
      saveKey: 'parity-1',
    },
    stagePath: (path) => path,
    unhandledCommands: new Map(),
  };
  const result = await SiglusPlayer.prototype.command.call(plain, {
    path: [63, 0],
    args: [],
    named: [],
    scene: '__sys_flick',
    offset: 0xd3,
    line: 31,
  });
  assert.equal(result, 0);
  assert.equal(plain.unhandledCommands.size, 0, '63.0 must not fall through to recordUnhandled');
});

test('syscom 63.235 return-to-menu reset clears containers then throws through vm.returnToMenu (0x56a7a2)', async () => {
  let cancelled = 0;
  const marker = new Error('menu');
  const state = {
    game: {config: new Map(), pack: {sceneNames: [], commandNames: []}, saveKey: 'parity-1'},
    audio: {},
    pcmEvents: new Map([
      [
        1,
        {
          cancel: () => {
            cancelled++;
          },
        },
      ],
    ]),
    frameActions: new Map([['a', {}]]),
    frameActionCounters: new Map([['a', {}]]),
    pendingButtonCalls: [{}],
    lastSelectionMessage: 'x',
    releaseSystemObjects: async () => {},
    activeGroups: new Set([1]),
    cancelGroups: new Set([1]),
    groupCancelSe: new Map([[1, 1]]),
    backButtonGroups: new Map([[1, true]]),
    decisions: new Map([[1, 1]]),
    lastGroupResults: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    lastGroupActions: new Map(),
    display: {
      syncObjectButtonGroups: () => {},
      setScenePaused: () => {},
      setMessageDisplayed: () => {},
      stage: {style: {cursor: ''}},
      closeMessage: () => {},
      clearMessageFilterFiles: () => {},
      clearMessageFrameFiles: () => {},
    },
    messageFilterFiles: new Map([[1, 'f']]),
    messageFrameFiles: new Map([[1, 'f']]),
    mwndWindowOverrides: new Map([[1, {}]]),
    stageEffects: new Map(),
    maskEvents: new Map(),
    worldsByPage: new Map(),
    btnSelItemsByPage: new Map(),
    sceneCounters: new Map([[1, {}]]),
    vm: {
      returnToMenu: () => {
        throw marker;
      },
    },
  };
  await assert.rejects(
    siglusSyscomCommand(state, 235, {path: [63, 235], args: [], named: []}),
    (error) => error === marker,
  );
  assert.equal(cancelled, 1);
  assert.equal(state.pcmEvents.size, 0);
  assert.equal(state.frameActions.size, 0);
  assert.equal(state.pendingButtonCalls.length, 0);
  assert.equal(state.sceneCounters.size, 0);
});

test('object movie pause/resume/seek/end-loop without a movie are handled no-ops (jt 0x55c260/0x55c26c/0x55c278/0x55c31b)', async () => {
  const page = new Map([[1, {...emptyDrawObject(), visible: true}]]);
  const state = {
    game: {config: new Map()},
    display: {},
    objects: [page, new Map()],
    objectMovies: new Set(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    renderObjects: async () => {},
    delay: async () => 0,
    objectAddress: () => ({page, index: 2}),
    markObjectsDirty: () => {},
  };
  const cmd = (tail, ...args) =>
    siglusObjectCommand(state, {path: [37, 2, -1, 1, ...tail], args, named: [], scene: 't'});
  // Native sets the pause byte / stores the seek dword unconditionally and
  // je-successes on a null movie; returning undefined here made the VM
  // throw "Unsupported Siglus command" for movie-less objects.
  assert.equal(await cmd([125]), 0, 'pause (125) without movie');
  assert.equal(await cmd([126]), 0, 'resume (126) without movie');
  assert.equal(await cmd([137], 300), 0, 'seek (137) without movie');
  assert.equal(await cmd([171]), 0, 'end-loop (171) without movie');
  assert.equal(page.get(1).movie, undefined);
  assert.equal(playerSiglusObjectCommand, siglusObjectCommand, 'player re-export identity');
});

test('object movie seek truncates its dword argument (0x55c284)', async () => {
  const calls = [];
  const movie = {
    playing: false,
    seek: (t) => calls.push(t),
    pause: () => {},
    play: () => {},
    endLoop: () => {},
  };
  const page = new Map([[1, {...emptyDrawObject(), movie}]]);
  const state = {
    game: {config: new Map()},
    display: {},
    objects: [page, new Map()],
    objectMovies: new Set(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    renderObjects: async () => {},
    delay: async () => 0,
    objectAddress: () => ({page, index: 2}),
    markObjectsDirty: () => {},
  };
  const cmd = (tail, ...args) =>
    siglusObjectCommand(state, {path: [38, 2, -1, 1, ...tail], args, named: [], scene: 't'});
  assert.equal(await cmd([137], 300.9), 0);
  assert.deepEqual(calls, [300], 'seek stores arg0 as int32 (mov [esi+0x15f8], eax at 0x55c284)');
});

const math = (member, command) =>
  siglusMathCommand({}, member, {path: [39, member], args: command.args, named: []});

test('math tostr arg-count edges leave the untouched result (39.1 at 0x55f513, 39.12 at 0x55f5bb)', () => {
  assert.equal(math(1, {args: []}), '', '39.1 with no args -> untouched default');
  assert.equal(math(1, {args: [5]}), '5');
  assert.equal(math(1, {args: [5, 3]}), '  5');
  assert.equal(math(1, {args: [5, 3, 9]}), '', '39.1 with 3 args -> untouched default');
  assert.equal(math(12, {args: []}), '', '39.12 with no args -> untouched default');
  assert.equal(math(12, {args: [5]}), '５');
  assert.equal(math(12, {args: [5, 3]}), '　　５');
  assert.equal(math(12, {args: [5, 3, 9]}), '', '39.12 with 3 args -> untouched default');
  assert.equal(playerSiglusMathCommand, siglusMathCommand, 'player re-export identity');
});

test('math timetable with fewer than 3 args returns 0 (slot defaults, 0x55f397/0x55f3cc)', () => {
  // Reference-element calls such as [39,2,<ref>,0,1] carry an empty arg
  // list; the native argstruct slots read as 0 and the segment loop exits.
  assert.equal(math(2, {args: []}), 0);
  assert.equal(math(2, {args: [10]}), 0);
  assert.equal(math(2, {args: [10, 20]}), 0);
  assert.equal(math(2, {args: [250, 0, 1678]}), 1678, 'no segments -> initial value');
  assert.equal(math(2, {args: [250, 0, 1678, [0, 500, 1628, 2]]}), 1641);
});

test('single globals: text-size/color defaults, ruby empty form, selpoint capture and no-ops (roots 16/17/36/57/60/61)', async () => {
  const calls = [];
  const plain = {
    stagePath: (path) => path,
    display: {
      messageWindow: 0,
      setTextSize: (size) => calls.push(['setTextSize', size]),
      setMessageTextColor: (color) => calls.push(['setMessageTextColor', color]),
      annotate: (ruby) => calls.push(['annotate', ruby]),
      closeMessage: () => calls.push(['closeMessage']),
    },
    queueMessageAction: (fn) => fn(),
    beginMessage: () => calls.push(['beginMessage']),
    beginDayObjects: () => calls.push(['beginDayObjects']),
    captureSave: (...args) => {
      calls.push(['captureSave', ...args]);
      return {id: 'point'};
    },
    messageFaces: new Map(),
    pageVoices: [],
    pendingText: false,
    savePoint: undefined,
  };
  const run = (path, args = [], scene = 'main') =>
    SiglusPlayer.prototype.command.call(plain, {path, args, named: [], scene, offset: 0, line: 1});

  assert.equal(await run([16]), 0);
  assert.equal(await run([16], [24]), 0);
  assert.equal(await run([17]), 0, 'color al0 form defaults to -1 (clear override)');
  assert.equal(await run([17], [255]), 0);
  assert.equal(await run([61]), 0, 'ruby al0 form annotates empty without opening a page');
  assert.equal(await run([61], ['ルビ']), 0);
  assert.equal(await run([57]), 0, 'root 57 closes the active message (0x5540df)');
  assert.equal(await run([60]), 0, 'root 60 is the direct success return (0x551e30)');
  assert.equal(await run([36], [], '__sys_day_change'), 0);
  assert.deepEqual(plain.savePoint, {id: 'point'});
  assert.equal(await run([36]), 0);
  assert.deepEqual(calls, [
    ['setTextSize', undefined],
    ['setTextSize', 24],
    ['setMessageTextColor', -1],
    ['setMessageTextColor', 255],
    ['annotate', ''],
    ['beginMessage'],
    ['annotate', 'ルビ'],
    ['closeMessage'],
    ['beginDayObjects'],
    ['captureSave', false, true, 1],
    ['captureSave', false, true, 1],
  ]);
});

test('mouse root 46: members 0/2 read x and 1/3 read y (0x552e20), member 10 truncates to int32', async () => {
  const calls = [];
  const plain = {
    stagePath: (path) => path,
    display: {
      pointerPosition: (axis) => [111, 222][axis],
      inputWheel: () => -3,
      movePointer: (x, y) => calls.push(['movePointer', x, y]),
      clearMouseInput: () => calls.push(['clearMouseInput']),
      sampleMouseInput: () => calls.push(['sampleMouseInput']),
    },
  };
  const run = (path, args = []) =>
    SiglusPlayer.prototype.command.call(plain, {
      path,
      args,
      named: [],
      scene: 't',
      offset: 0,
      line: 1,
    });
  assert.equal(await run([46, 0]), 111);
  assert.equal(await run([46, 2]), 111, 'member 2 shares the member-0 x leaf (0x552e8d)');
  assert.equal(await run([46, 1]), 222);
  assert.equal(await run([46, 3]), 222, 'member 3 shares the member-1 y leaf (0x552ea5)');
  assert.equal(await run([46, 5]), -3, 'member 5 wheel delta (0x552f53)');
  assert.equal(await run([46, 10], [10.9, -20.9]), 0);
  assert.deepEqual(calls, [['movePointer', 10, -20]], 'member 10 args truncate via |0 (0x552ef6)');
});

test('keylist root 24: virtual key indices above 0xFF are rejected (0x552ff0)', async () => {
  const calls = [];
  const plain = {
    stagePath: (path) => path,
    display: {
      virtualKeyState: (vk, op) => {
        calls.push([vk, op]);
        return 7;
      },
    },
  };
  const run = (path) =>
    SiglusPlayer.prototype.command.call(plain, {
      path,
      args: [],
      named: [],
      scene: 't',
      offset: 0,
      line: 1,
    });
  assert.equal(await run([24, -1, 65, 1]), 7);
  assert.equal(await run([24, -1, 255, 1]), 7, '0xFF is the last accepted index (0x55302d)');
  assert.equal(await run([24, -1, 256, 1]), 0, 'index 256 rejected with handled 0');
  assert.equal(await run([24, -1, -1, 1]), 0);
  assert.deepEqual(calls, [
    [65, 1],
    [255, 1],
  ]);
});

test('pcmch play (44.-1.*.0) with a string file argument is handled (0x5644d0)', async () => {
  const starts = [];
  const state = {
    game: {config: new Map()},
    audio: {
      pcmStart: (channel, source, ready, fade) => starts.push([channel, source, ready, fade]),
    },
  };
  const result = await executeSiglusPcmchCommand(state, 0, 0, {
    path: [44, -1, 0, 0],
    args: ['se.wav'],
    named: [],
  });
  assert.equal(result, 0);
  assert.equal(starts.length, 1);
  assert.equal(starts[0][0], 0);
  assert.equal(starts[0][1].resource, 'se.wav');
  assert.equal(
    playerExecuteSiglusPcmchCommand,
    executeSiglusPcmchCommand,
    'player re-export identity',
  );
});
