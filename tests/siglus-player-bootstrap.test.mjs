import assert from 'node:assert/strict';
import test from 'node:test';
import {SiglusScenePack} from '../dist/formats/siglus/scene-pack.js';
import {configXor} from '../dist/formats/siglus/tables.js';
import {xorCycle} from '../dist/formats/siglus/compression.js';
import {encodeCaptureBmp} from '../dist/engines/siglus/capture.js';
import {
  openSiglusGame,
  siglusCaptureFileCommand,
  siglusInstallFlickInput,
  siglusOpenHistory,
  siglusRevealRun,
  siglusSampleInputNow,
} from '../dist/engines/siglus/player-bootstrap.js';
import {
  openSiglusGame as playerOpenSiglusGame,
  siglusCaptureFileCommand as playerCaptureFileCommand,
  siglusInstallFlickInput as playerInstallFlickInput,
  siglusOpenHistory as playerOpenHistory,
  siglusRevealRun as playerRevealRun,
  siglusSampleInputNow as playerSampleInputNow,
  SiglusPlayer,
} from '../dist/engines/siglus/player.js';

// Slice 09: openSiglusGame, sampleInputNow, flick install, message reveal,
// capture file commands and backlog history opening extracted from player.ts
// into player-bootstrap.ts. Native pins (SiglusEngine 1.1.141.3 anemoni,
// sha256 778e27f4...d28, verified by raw x86 disassembly): capture writer
// 0x66ce20 / reader 0x66d950 with the flag-count clamp at 0x66de1c..0x66de7f;
// flick measurement 0x6c0770 (last completed pair) with the 0x633d90 scene
// scan; async reveal gate 0x65a79e (+0x377); backlog open gate 0x6348d4 and
// cursor-visible rule 0x621ec0.

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const flush = async () => {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
};

function byteSource(bytes) {
  return {
    size: bytes.byteLength,
    read: async (offset, length) => bytes.subarray(offset, offset + length),
  };
}

/** Minimal Gameexe.dat container (xorCycle(configXor) LZ payload, audit helper shape). */
function gameexeContainer(text) {
  const plain = Buffer.from(text, 'utf16le');
  const stream = [];
  for (let i = 0; i < plain.length; i += 8) stream.push(0xff, ...plain.subarray(i, i + 8));
  const lz = new Uint8Array(8 + stream.length);
  const lzView = new DataView(lz.buffer);
  lzView.setUint32(0, lz.length, true);
  lzView.setUint32(4, plain.length, true);
  lz.set(stream, 8);
  const container = new Uint8Array(8 + lz.length);
  container.set(lz, 8);
  xorCycle(container.subarray(8), configXor);
  return container;
}

function minimalScenePack() {
  const header = new Uint8Array(92);
  new DataView(header.buffer).setUint32(0, 92, true);
  return header;
}

function syntheticGameFiles() {
  const sceneBytes = minimalScenePack();
  const configBytes = gameexeContainer(
    '#GAMENAME="Bootstrap Game"\r\n#GAMEID="bootstrap-09"\r\n#SCREEN_SIZE=1920,1080\r\n',
  );
  const selectBytes = new TextEncoder().encode('append-a\tAppend A\r\nappend-b\tAppend B\r\n');
  const files = new Map([
    ['scene.pck', byteSource(sceneBytes)],
    ['gameexe.dat', byteSource(configBytes)],
    ['select.ini', byteSource(selectBytes)],
  ]);
  return {files, sceneBytes};
}

test('openSiglusGame rejects folders without Scene.pck/Gameexe.dat', async () => {
  await assert.rejects(openSiglusGame(new Map()), /Choose the Siglus game folder\./);
  const onlyScenes = new Map([['scene.pck', byteSource(minimalScenePack())]]);
  await assert.rejects(openSiglusGame(onlyScenes), /Choose the Siglus game folder\./);
});

test('openSiglusGame reads title/id, select.ini append entry and SHA-256 save key', async () => {
  const {files, sceneBytes} = syntheticGameFiles();
  const game = await openSiglusGame(files);
  assert.equal(game.title, 'Bootstrap Game');
  assert.equal(game.gameId, 'bootstrap-09');
  assert.equal(game.appendDir, 'append-a');
  assert.equal(game.appendName, 'Append A');
  assert.ok(game.pack instanceof SiglusScenePack);
  assert.equal(game.files, files);
  const hash = await crypto.subtle.digest('SHA-256', sceneBytes);
  const expectedKey =
    'siglus:' + Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
  assert.equal(game.saveKey, expectedKey);

  const preferred = await openSiglusGame(files, {appendDir: 'append-b'});
  assert.equal(preferred.appendDir, 'append-b');
  assert.equal(preferred.appendName, 'Append B');

  const explicit = await openSiglusGame(files, {appendDir: 'dir-x', appendName: 'Name X'});
  assert.equal(explicit.appendDir, 'dir-x');
  assert.equal(explicit.appendName, 'Name X');
});

test('player.ts re-exports the bootstrap functions identically', () => {
  assert.equal(playerOpenSiglusGame, openSiglusGame);
  assert.equal(playerCaptureFileCommand, siglusCaptureFileCommand);
  assert.equal(playerInstallFlickInput, siglusInstallFlickInput);
  assert.equal(playerOpenHistory, siglusOpenHistory);
  assert.equal(playerRevealRun, siglusRevealRun);
  assert.equal(playerSampleInputNow, siglusSampleInputNow);
});

test('siglusSampleInputNow samples display input before the joypad', () => {
  const calls = [];
  const state = {
    display: {sampleInput: () => calls.push('display')},
    sampleJoypad: () => calls.push('joypad'),
  };
  siglusSampleInputNow(state);
  assert.deepEqual(calls, ['display', 'joypad']);
});

test('siglusSampleInputNow falls back to root navigator gamepads for bare states', () => {
  const calls = [];
  const state = {
    display: {sampleInput: () => calls.push('display')},
    root: {
      ownerDocument: {defaultView: {navigator: {getGamepads: () => []}}},
    },
    joypad: {sample: (gamepad) => calls.push(['joypad.sample', gamepad])},
  };
  siglusSampleInputNow(state);
  assert.deepEqual(calls, ['display', ['joypad.sample', undefined]]);
});

test('SiglusPlayer.prototype.sampleInputNow delegates through the prototype', () => {
  const calls = [];
  const player = Object.assign(Object.create(SiglusPlayer.prototype), {
    display: {sampleInput: () => calls.push('display')},
    root: {ownerDocument: {defaultView: {navigator: {getGamepads: () => []}}}},
    joypad: {sample: () => calls.push('joypad')},
  });
  player.sampleInputNow();
  assert.deepEqual(calls, ['display', 'joypad']);
});

function makeFlickState(overrides = {}) {
  const calls = [];
  const handlers = new Map();
  const stage = {
    style: {cursor: 'auto'},
    ownerDocument: {
      defaultView: {devicePixelRatio: 1},
      getSelection: () => ({isCollapsed: true}),
    },
    addEventListener(type, fn) {
      if (!handlers.has(type)) handlers.set(type, []);
      handlers.get(type).push(fn);
    },
    dispatch(type, event) {
      for (const fn of handlers.get(type) ?? []) fn(event);
    },
    focus: () => {},
  };
  const state = {
    calls,
    handlers,
    stage,
    controller: new AbortController(),
    game: {
      config: new Map([
        ['FLICK_SCENE.CNT', '1'],
        ['FLICK_SCENE.000.ANGLE', '6'],
        ['FLICK_SCENE.000.SCENE', '"right"'],
      ]),
    },
    display: {
      stage,
      onMouseReset: undefined,
      recordReleaseGesture: (button) => calls.push(['record', button]),
      pointerConsumed: () => false,
      consumePointer: (id) => calls.push(['consume', id]),
    },
    waitingForPage: true,
    wait: (value) => calls.push(['wait', value]),
    systemMenuEnabled: true,
    systemCallActive: false,
    userMessageHidden: false,
    pendingSystemShortcut: undefined,
    ...overrides,
  };
  return state;
}

const flickEvent = (overrides = {}) => ({
  isPrimary: true,
  button: 0,
  pointerId: 7,
  clientX: 0,
  clientY: 0,
  target: {closest: () => null},
  ...overrides,
});

async function runFlick(t, state, install, button) {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  install(state);
  assert.equal(typeof state.display.onMouseReset, 'function');
  state.stage.dispatch('pointerdown', flickEvent({button}));
  now = 1030;
  state.stage.dispatch('pointermove', flickEvent({button, clientX: 280}));
  // Let one real 10 ms sampler interval fire under the frozen mock clock;
  // repeated samples at the same tick are no-ops in SiglusFlickSampler.
  await sleep(30);
  state.stage.dispatch('pointerup', flickEvent({button, clientX: 280}));
  state.controller.abort();
}

test('siglusInstallFlickInput fires the FLICK_SCENE shortcut on a left-button flick', async (t) => {
  const state = makeFlickState();
  await runFlick(t, state, (s) => siglusInstallFlickInput(s), 0);
  assert.equal(state.pendingSystemShortcut, 'FLICK_SCENE.000.SCENE');
  assert.deepEqual(state.calls, [
    ['record', 0],
    ['consume', 7],
    ['wait', 7],
  ]);
});

test('siglusInstallFlickInput records but never fires a scene for the right button', async (t) => {
  const state = makeFlickState();
  await runFlick(t, state, (s) => siglusInstallFlickInput(s), 2);
  assert.equal(state.pendingSystemShortcut, undefined);
  assert.deepEqual(state.calls, [['record', 1]]);
});

test('siglusInstallFlickInput does not fire while no page wait is armed', async (t) => {
  const state = makeFlickState({waitingForPage: false});
  await runFlick(t, state, (s) => siglusInstallFlickInput(s), 0);
  assert.equal(state.pendingSystemShortcut, undefined);
  assert.deepEqual(state.calls, [['record', 0]]);
});

test('SiglusPlayer.prototype.installFlickInput delegates with the player as state', async (t) => {
  const {systemCallActive, ...rest} = makeFlickState();
  void systemCallActive;
  const player = Object.assign(Object.create(SiglusPlayer.prototype), rest, {
    systemCallDepth: 0,
  });
  await runFlick(t, player, (s) => s.installFlickInput(), 0);
  assert.equal(player.pendingSystemShortcut, 'FLICK_SCENE.000.SCENE');
});

function makeRevealState(overrides = {}) {
  const calls = [];
  const reveals = [];
  const state = {
    calls,
    reveals,
    controller: new AbortController(),
    display: {
      hasPendingRuby: false,
      appendRun: (first) => {
        calls.push(['appendRun', first]);
        return {ruby: false, reveal: (value) => reveals.push(value)};
      },
    },
    messageButtonsEnabled: false,
    printing: false,
    revealWholePage: false,
    skipping: false,
    pendingFrameWatchers: new Set(),
    messagePointerChanged: false,
    showMessageControls: (pageWait, readSkipping) =>
      calls.push(['controls', pageWait, readSkipping]),
    queueMessageFrameInput: () => calls.push(['queueFrame']),
    refreshMessageFrame: async () => calls.push(['refreshFrame']),
    delay: async (ms, skippable) => {
      calls.push(['delay', skippable]);
      return 0;
    },
    ...overrides,
  };
  return state;
}

test('siglusRevealRun paces characters until the whole value is revealed', async () => {
  const state = makeRevealState();
  await siglusRevealRun(state, 'abc', ['a', 'b', 'c'], 20, false);
  assert.deepEqual(state.calls[0], ['appendRun', 'a']);
  assert.deepEqual(state.calls[1], ['controls', false, false]);
  assert.equal(state.reveals.at(-1), 'abc');
  assert.equal(state.printing, false);
});

test('siglusRevealRun completes instantly while skipping without calling delay', async () => {
  const state = makeRevealState({skipping: true});
  await siglusRevealRun(state, 'Hello', Array.from('Hello'), 20, false);
  assert.deepEqual(state.reveals, ['Hello']);
  assert.equal(
    state.calls.some(([name]) => name === 'delay'),
    false,
  );
  assert.equal(state.revealWholePage, true);
  assert.equal(state.printing, false);
});

test('siglusRevealRun completes when the skippable delay reports a skip', async () => {
  const state = makeRevealState({
    delay: async () => 1,
  });
  await siglusRevealRun(state, 'Hello', Array.from('Hello'), 20, false);
  assert.deepEqual(state.reveals, ['Hello']);
  assert.equal(state.revealWholePage, true);
});

test('siglusRevealRun async mode wakes through finishAsyncReveal', async () => {
  const state = makeRevealState();
  const printing = siglusRevealRun(state, 'Hello', Array.from('Hello'), 10_000, true);
  assert.equal(typeof state.finishAsyncReveal, 'function');
  state.finishAsyncReveal();
  await printing;
  assert.deepEqual(state.reveals, ['Hello']);
  assert.equal(state.finishAsyncReveal, undefined);
  assert.equal(state.printing, false);
});

test('siglusRevealRun appends an empty first run while ruby is pending', async () => {
  const state = makeRevealState({
    display: {
      hasPendingRuby: true,
      appendRun: (first) => {
        state.calls.push(['appendRun', first]);
        return {ruby: true, reveal: (value) => state.reveals.push(value)};
      },
    },
  });
  await siglusRevealRun(state, 'abc', ['a', 'b', 'c'], 20, false);
  assert.deepEqual(state.calls[0], ['appendRun', '']);
  assert.deepEqual(state.reveals, ['abc']);
});

test('SiglusPlayer.prototype.revealRun delegates with prototype helpers', async () => {
  const {skipping, ...rest} = makeRevealState();
  void skipping;
  const player = Object.assign(Object.create(SiglusPlayer.prototype), rest, {
    skipAllowed: false,
  });
  await player.revealRun('Hello', Array.from('Hello'), 20, false);
  assert.equal(player.reveals.at(-1), 'Hello');
  assert.equal(player.printing, false);
});

function makeCaptureState(overrides = {}) {
  const calls = [];
  const saved = new Map();
  const sizes = new Map([
    ['25', 8],
    ['32', 6],
  ]);
  const state = {
    calls,
    saved,
    game: {
      config: new Map([
        ['FLAG.CNT', '8'],
        ['GLOBAL_FLAG.CNT', '6'],
        ['CALL_FLAG.CNT', '4'],
      ]),
      files: new Map(),
    },
    controller: new AbortController(),
    configuration: {
      pickCaptureBmp: async (caption) => {
        calls.push(['pickCaptureBmp', caption]);
        return undefined;
      },
      shareCapture: async (...args) => {
        calls.push(['shareCapture', args[2]?.type]);
        return true;
      },
    },
    display: {
      stage: {focus: () => calls.push(['stage.focus'])},
      captureBmp: async (png, flags) => {
        calls.push(['captureBmp', [...flags]]);
        return new Uint8Array([0x42, 0x4d, ...png]);
      },
    },
    vm: {
      intListSize: (ref) => sizes.get(ref.join(',')),
      readIntList: (ref, offset, count) => {
        calls.push(['readIntList', [...ref], offset, count]);
        return Array.from({length: count}, (_, i) => offset + i + 1);
      },
      writeIntList: (ref, offset, flags) =>
        calls.push(['writeIntList', [...ref], offset, [...flags]]),
    },
    saveStore: {
      snapshot: async () => saved,
      update: async (fn) => fn(saved),
    },
    captureBuffer: new Uint8Array([1, 2, 3]),
    stagePath: (path) => [...path],
    excallFlagCount: () => 2,
    defaultFlagCount: (key) => (key === 'FLAG.CNT' ? 8 : 6),
    ...overrides,
  };
  return state;
}

const bmpBytes = (flags) =>
  encodeCaptureBmp({width: 1, height: 1, data: new Uint8ClampedArray([9, 8, 7, 255])}, flags);

test('siglusCaptureFileCommand 314 clamps bmp flags to the target intlist size', async () => {
  const state = makeCaptureState();
  const result = await siglusCaptureFileCommand(
    state,
    314,
    ['capA', 'bmp', [25], 5, 10],
    [2, 3, 4],
  );
  assert.equal(result, 1);
  assert.deepEqual(state.calls, [
    ['readIntList', [25], 5, 3],
    ['captureBmp', [6, 7, 8]],
  ]);
  assert.deepEqual([...state.saved.get('capture:capa.bmp')], [0x42, 0x4d, 1, 2, 3]);
});

test('siglusCaptureFileCommand 314 bounds excall.f by the excall flag count', async () => {
  const state = makeCaptureState();
  await siglusCaptureFileCommand(state, 314, ['capEx', 'bmp', [65, 7], 0, 10], [2, 3, 4]);
  assert.deepEqual(state.calls[0], ['readIntList', [65, 7], 0, 2]);
});

test('siglusCaptureFileCommand rejects non bmp/png formats without storing', async () => {
  const state = makeCaptureState();
  const result = await siglusCaptureFileCommand(state, 314, ['capG', 'gif'], []);
  assert.equal(result, 0);
  assert.deepEqual(state.calls, []);
  assert.equal(state.saved.size, 0);
});

test('siglusCaptureFileCommand skips flag reads when requested <= 0', async () => {
  const state = makeCaptureState();
  await siglusCaptureFileCommand(state, 314, ['capNeg', 'bmp', [25], 0, -5], [2, 3, 4]);
  assert.equal(
    state.calls.some(([name]) => name === 'readIntList'),
    false,
  );
});

test('siglusCaptureFileCommand returns 0 for png with a flag reference count', async () => {
  const state = makeCaptureState();
  const result = await siglusCaptureFileCommand(state, 314, ['capP', 'png', [25], 0, 2], [2, 3, 4]);
  assert.equal(result, 0);
  assert.deepEqual(state.calls, []);
});

test('siglusCaptureFileCommand 315 dialog reads BMP trailer flags into the list', async () => {
  const state = makeCaptureState();
  state.configuration.pickCaptureBmp = async (caption) => {
    state.calls.push(['pickCaptureBmp', caption]);
    return new File([bmpBytes([11, 22])], 'cap.bmp', {type: 'image/bmp'});
  };
  const result = await siglusCaptureFileCommand(state, 315, ['cap', 'bmp', 1, [25], 2], [0, 2, 4]);
  assert.equal(result, 1);
  assert.deepEqual(state.calls, [
    ['pickCaptureBmp', ''],
    ['stage.focus'],
    ['writeIntList', [25], 0, [11, 22]],
  ]);
});

test('siglusCaptureFileCommand 315 without a dialog reads the stored capture', async () => {
  const state = makeCaptureState();
  state.saved.set('capture:capx.bmp', bmpBytes([5, 6, 7]));
  const result = await siglusCaptureFileCommand(state, 315, ['capx', 'bmp', [32], 0, 2], [2, 3, 4]);
  assert.equal(result, 1);
  assert.deepEqual(state.calls, [['writeIntList', [32], 0, [5, 6]]]);
});

test('siglusCaptureFileCommand 314 with dialog shares the export file', async () => {
  const state = makeCaptureState();
  const result = await siglusCaptureFileCommand(state, 314, ['capD', 'png', 1], [0]);
  assert.equal(result, 1);
  assert.deepEqual(state.calls, [['shareCapture', 'image/png'], ['stage.focus']]);
});

test('SiglusPlayer.prototype.captureFileCommand delegates with prototype helpers', async () => {
  const {excallFlagCount, defaultFlagCount, ...rest} = makeCaptureState();
  void excallFlagCount;
  void defaultFlagCount;
  const player = Object.assign(Object.create(SiglusPlayer.prototype), rest, {
    game: {
      config: new Map([
        ['FLAG.CNT', '8'],
        ['GLOBAL_FLAG.CNT', '6'],
      ]),
      files: new Map(),
    },
    excallFlagSize: 2,
  });
  const result = await player.captureFileCommand(314, ['capEx', 'bmp', [65, 7], 0, 10], [2, 3, 4]);
  assert.equal(result, 1);
  assert.deepEqual(player.calls[0], ['readIntList', [65, 7], 0, 2]);
});

function makeHistoryState(overrides = {}) {
  const calls = [];
  const entries = [
    {name: 'A', text: [{text: 'one'}], voices: []},
    {name: 'B', text: [{text: 'two'}], voices: []},
  ];
  const point = {marker: 'point-1'};
  const historyPoints = new WeakMap([[entries[0], point]]);
  const state = {
    calls,
    entries,
    point,
    historyPoints,
    backlog: [...entries],
    scriptMsgBackDisabled: false,
    readSkipEnabled: true,
    autoEnabled: true,
    historyOpen: false,
    replayGeneration: 5,
    timeStopped: false,
    controller: new AbortController(),
    audio: {stop: (channel) => calls.push(['audio.stop', channel])},
    display: {
      stage: {style: {cursor: 'crosshair'}},
      setScenePaused: (value) => calls.push(['setScenePaused', value]),
      showHistory: async (backlogEntries, play, canJump, focus) => {
        calls.push(['showHistory', backlogEntries.length, focus]);
        state.historyPlay = play;
        state.historyCanJump = canJump;
        state.cursorWhileOpen = state.display.stage.style.cursor;
        state.historyOpenWhileOpen = state.historyOpen;
        return state.nextSelection;
      },
    },
    loadAvailable: () => true,
    playButtonSound: async (seNo, kind) => calls.push(['playButtonSound', seNo, kind]),
    replayHistoryVoice: async (entry) => calls.push(['replayHistoryVoice', entry?.name]),
    callSystemScene: async (key) => {
      calls.push([
        'callSystemScene',
        key,
        state.historyTarget?.history?.length,
        state.historyTargetPoint === point,
      ]);
    },
    nextSelection: undefined,
    ...overrides,
  };
  return state;
}

test('siglusOpenHistory returns immediately when script-disabled or backlog is empty', async () => {
  const disabled = makeHistoryState({scriptMsgBackDisabled: true});
  await siglusOpenHistory(disabled);
  assert.deepEqual(disabled.calls, []);

  const empty = makeHistoryState({backlog: []});
  await siglusOpenHistory(empty);
  assert.deepEqual(empty.calls, []);
});

test('siglusOpenHistory pauses, clears cursor, restores state and bumps replay generation', async () => {
  const state = makeHistoryState();
  await siglusOpenHistory(state);
  assert.equal(state.readSkipEnabled, false);
  assert.equal(state.autoEnabled, false);
  assert.equal(state.cursorWhileOpen, '');
  assert.equal(state.historyOpenWhileOpen, true);
  assert.equal(state.display.stage.style.cursor, 'crosshair');
  assert.equal(state.historyOpen, false);
  assert.equal(state.replayGeneration, 6);
  assert.deepEqual(state.calls, [
    ['setScenePaused', true],
    ['showHistory', 2, undefined],
    ['audio.stop', 'history-voice'],
    ['setScenePaused', false],
  ]);
});

test('siglusOpenHistory gates jumps on load availability and checkpoint points', async () => {
  const state = makeHistoryState();
  await siglusOpenHistory(state);
  assert.equal(state.historyCanJump(state.entries[0]), true);
  assert.equal(state.historyCanJump(state.entries[1]), false);
});

test('siglusOpenHistory play callback plays the decide sound and replays voice', async () => {
  const state = makeHistoryState();
  await siglusOpenHistory(state);
  state.historyPlay(state.entries[0], 7);
  await flush();
  assert.deepEqual(state.calls.at(-2), ['playButtonSound', 7, 'decide']);
  assert.deepEqual(state.calls.at(-1), ['replayHistoryVoice', 'A']);
});

test('siglusOpenHistory selecting a checkpoint pins the sliced target and reopens focused', async () => {
  const state = makeHistoryState();
  const selections = [state.entries[0], undefined];
  state.display.showHistory = async (_entries, _play, _canJump, focus) => {
    state.calls.push(['showHistory', focus?.name]);
    state.historyOpenWhileOpen = state.historyOpen;
    return selections.shift();
  };
  await siglusOpenHistory(state);
  assert.deepEqual(
    state.calls.filter(([name]) => name === 'showHistory'),
    [
      ['showHistory', undefined],
      ['showHistory', 'A'],
    ],
  );
  assert.deepEqual(
    state.calls.filter(([name]) => name === 'callSystemScene'),
    [['callSystemScene', 'MSGBK.LOAD_CALL', 1, true]],
  );
  assert.equal(state.historyTarget, undefined);
  assert.equal(state.historyTargetPoint, undefined);
  assert.equal(state.replayGeneration, 7);
});

test('SiglusPlayer.prototype.openHistory delegates with prototype helpers', async () => {
  const state = makeHistoryState();
  const player = Object.assign(Object.create(SiglusPlayer.prototype), state);
  await player.openHistory();
  assert.deepEqual(player.calls, [
    ['setScenePaused', true],
    ['showHistory', 2, undefined],
    ['audio.stop', 'history-voice'],
    ['setScenePaused', false],
  ]);
});
