import assert from 'node:assert/strict';
import {test} from 'node:test';
import {siglusDispatchCommand} from '../dist/engines/siglus/command-router.js';
import {
  SiglusPlayer,
  siglusDispatchCommand as playerSiglusDispatchCommand,
} from '../dist/engines/siglus/player.js';

// Isolated unit tests for the extracted SiglusPlayer.command() router
// (src/engines/siglus/command-router.ts, global dispatcher 0x54fc20 in
// anemoi SiglusEngine.exe 1.1.141.3). States are plain objects with no
// SiglusPlayer prototype in the chain unless noted; helper overrides on
// the state must be honored exactly as the original `this.*` calls did.

function stubLocalStorage() {
  const saved = new Map();
  const prev = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => saved.get(k) ?? null,
    setItem: (k, v) => saved.set(k, String(v)),
    removeItem: (k) => saved.delete(k),
  };
  return {
    saved,
    restore: () => {
      if (prev === undefined) delete globalThis.localStorage;
      else globalThis.localStorage = prev;
    },
  };
}

function makeState(overrides = {}) {
  const calls = [];
  const state = {
    calls,
    usesLegacyIncludes: false,
    stagePath: (path) => path,
    game: {
      config: new Map(),
      pack: {
        sceneNames: [],
        scene: () => ({commandNames: []}),
      },
      saveKey: 'router-test',
      title: 'Router Test',
    },
    display: {
      messageWindow: 3,
      closeMessage: () => calls.push(['closeMessage']),
      captureThumbnail: () => 'thumb',
      saveGans: () => [],
      saveMovieEffects: () => [],
      saveRectangleEffects: () => [],
      capturePng: async (...args) => {
        calls.push(['capturePng', ...args]);
        return new Uint8Array([1]);
      },
      clearText: () => calls.push(['clearText']),
      setTextSize: (size) => calls.push(['setTextSize', size]),
      setMessageTextColor: (color) => calls.push(['setMessageTextColor', color]),
      annotate: (ruby) => calls.push(['annotate', ruby]),
      newline: () => calls.push(['newline']),
      setMessageFrame: (n) => calls.push(['setMessageFrame', n]),
      finishWipe: () => calls.push(['finishWipe']),
      selectMessageWindow: (n) => calls.push(['selectMessageWindow', n]),
      setMessageSlide: (n) => calls.push(['setMessageSlide', n]),
      resetMwndPenOffset: () => calls.push(['resetMwndPenOffset']),
      setMwndPenOffset: (x, y) => calls.push(['setMwndPenOffset', x, y]),
      clearFace: () => calls.push(['clearFace']),
      showMessageFaces: async (faces) => calls.push(['showMessageFaces', faces.length]),
      objectGraphic: async (name, frame) => ({name, frame}),
      virtualKeyState: (key, op) => {
        calls.push(['virtualKeyState', key, op]);
        return 7;
      },
      clearKeyInput: () => calls.push(['clearKeyInput']),
      sampleKeyInput: () => calls.push(['sampleKeyInput']),
      clearInput: () => calls.push(['clearInput']),
      inputState: (button, op) => button * 100 + op,
      consumeMouseHold: () => false,
      consumeKeyHold: () => false,
      isShortcutKeyDisabled: () => false,
      pointerPosition: (axis) => [111, 222][axis],
      inputWheel: () => -3,
      movePointer: (x, y) => calls.push(['movePointer', x, y]),
      clearMouseInput: () => calls.push(['clearMouseInput']),
      sampleMouseInput: () => calls.push(['sampleMouseInput']),
      setObjectMask: async (...args) => calls.push(['setObjectMask', ...args]),
      getObjectMaskOffset: () => 0,
      setObjectMaskOffset: (...args) => calls.push(['setObjectMaskOffset', ...args]),
      setObjectMaskEvent: (...args) => calls.push(['setObjectMaskEvent', ...args]),
      startShakeSteps: (...args) => {
        calls.push(['startShakeSteps', ...args]);
        return 0;
      },
      endShake: (...args) => calls.push(['endShake', ...args]),
      quakeCheck: () => 5,
      quakeRemainingMs: () => 0,
      startQuake: (...args) => {
        calls.push(['startQuake', ...args]);
        return 450;
      },
      startZoomQuake: (...args) => {
        calls.push(['startZoomQuake', ...args]);
        return 0;
      },
      loadMaskWipe: async (...args) => {
        calls.push(['loadMaskWipe', ...args]);
        return undefined;
      },
    },
    audio: {
      bgmCheckpoint: () => undefined,
      pcmCheckpoint: () => undefined,
      channelLevel: () => 128,
      channelState: () => 1,
      effectStart: (...args) => calls.push(['effectStart', ...args]),
      voiceStart: (...args) => calls.push(['voiceStart', ...args]),
      setChannelLevel: (...args) => calls.push(['setChannelLevel', ...args]),
      stop: (...args) => calls.push(['audioStop', ...args]),
    },
    vm: {
      returnToMenu: () => {
        calls.push(['returnToMenu']);
        return 9;
      },
      delCallStack: (...args) => calls.push(['delCallStack', ...args]),
      callStackCount: () => 4,
      setCallStackCount: (...args) => calls.push(['setCallStackCount', ...args]),
      clearCallStack: () => calls.push(['clearCallStack']),
      assign: (...args) => calls.push(['vmAssign', ...args]),
    },
    joypad: {
      state: (code, op) => code * 10 + op,
      consumeHold: () => false,
      axisValue: (sel, op) => sel * 100 + op,
      triggerValue: (sel, op) => sel * 100 + op,
    },
    messageFaces: new Map([[3, new Map([[0, {}]])]]),
    pendingText: true,
    pageVoices: [{id: 1}],
    savePoint: undefined,
    stagedSelectionSave: undefined,
    selectionSaves: [],
    saveTitle: '',
    lastSelectionMessage: 'sel-msg',
    galleryFlags: new Map(),
    cgFlags: new Map(),
    cgTable: new Map([['cg_a', 2]]),
    cgNameByFlag: new Map([[2, 'cg_a']]),
    cgEntryFlags: [2, 9],
    cgTableDisabled: false,
    namaeValues: new Map(),
    excallFlags: new Map([[1, 10]]),
    excallFlagSize: undefined,
    excallAllocated: false,
    excallJoypadModeOverride: -1,
    systemFont: undefined,
    systemObjects: undefined,
    systemBackObjects: undefined,
    stageEffects: new Map([['65.1.slot', {}]]),
    maskEvents: new Map(),
    objectsDirty: false,
    messageObjectsDirty: false,
    inputSampled: false,
    activeGroups: new Set(),
    systemCallActive: false,
    historyOpen: false,
    skipping: false,
    skipUnread: false,
    quakeStopped: false,
    pendingWipe: undefined,
    wipeKeyWaitMode: -1,
    messagePointerAction: undefined,
    messagePointerChanged: false,
    readFlags: new Map(),
    pageReadFlags: [],
    readSkipEnabled: false,
    sceneCounters: new Map(),
    systemCounters: new Map(),
    system: new Map(),
    worldsByPage: new Map([[651, []]]),
    backButtonGroups: new Map(),
    shareCapture: undefined,
    unhandledCommands: new Map(),
    scriptMessageAnimationsDisabled: false,
    include: async (command) => {
      calls.push(['include', command.name]);
      return 77;
    },
    setGalleryFlag: (bit, value) => {
      calls.push(['setGalleryFlag', bit, value]);
      state.galleryFlags.set(bit, value);
      return true;
    },
    persistGalleryFlags: () => calls.push(['persistGalleryFlags']),
    syscomMenuFlags: (menu) => [menu === 'SAVE', false],
    rememberSelection: (save) => calls.push(['rememberSelection', save]),
    captureSave: (...args) => {
      calls.push(['captureSave', ...args]);
      return {id: 'point'};
    },
    tickFrameActions: async () => calls.push(['tickFrameActions']),
    renderObjects: async () => calls.push(['renderObjects']),
    renderMessageObjects: async () => calls.push(['renderMessageObjects']),
    nextInput: async (...args) => {
      calls.push(['nextInput', ...args]);
      return 0;
    },
    sampleInputNow: () => calls.push(['sampleInputNow']),
    proceduralWipe: (...args) => {
      calls.push(['proceduralWipe', ...args]);
      return undefined;
    },
    runWipeCommand: async (...args) => calls.push(['runWipeCommand', ...args]),
    beginMessage: () => calls.push(['beginMessage']),
    printMessage: async (value) => calls.push(['printMessage', value]),
    pageInput: async (...args) => calls.push(['pageInput', ...args]),
    queueMessageAction: (action) => action(),
    runSelbtn: async (...args) => {
      calls.push(['runSelbtn', ...args]);
      return 3;
    },
    resolveNamae: (key) => {
      calls.push(['resolveNamae', key]);
      return [108, 0];
    },
    beginDayObjects: () => calls.push(['beginDayObjects']),
    appendHistory: (entry) => calls.push(['appendHistory', entry]),
    clearHistory: () => calls.push(['clearHistory']),
    historyCapacity: () => 256,
    counter: (...args) => {
      calls.push(['counter', args[1], args[2]]);
      return 30;
    },
    delay: async (...args) => {
      calls.push(['delay', ...args]);
      return 1;
    },
    worldCommand: (...args) => {
      calls.push(['worldCommand', ...args]);
      return 11;
    },
    btnSelCommand: (...args) => {
      calls.push(['btnSelCommand', args[0], args[1]]);
      return 12;
    },
    objectCommand: async (...args) => {
      calls.push(['objectCommand', args[0].path]);
      return 13;
    },
    effectCommand: async (...args) => {
      calls.push(['effectCommand', args[0], args[1]]);
      return 14;
    },
    resetButtonGroups: (...args) => calls.push(['resetButtonGroups', ...args]),
    selectGroup: async (...args) => {
      calls.push(['selectGroup', ...args]);
      return 15;
    },
    groupCommand: (...args) => {
      calls.push(['groupCommand', args[0], args[1]]);
      return 16;
    },
    releaseSystemObjects: async () => calls.push(['releaseSystemObjects']),
    waitAtPage: async () => calls.push(['waitAtPage']),
    joypadDirectionState: (dir, op) => dir * 10 + op,
    joypadDirectionConsume: (dir) => dir,
    frameActionCounter: (...args) => {
      calls.push(['frameActionCounter', args[0], args[1]]);
      return 42;
    },
    startFrameAction: async (...args) => calls.push(['startFrameAction', args[0], args[2]]),
    endFrameAction: async (...args) => calls.push(['endFrameAction', args[0]]),
    isFrameActionEnding: () => 0,
    loadDatabase: async () => undefined,
    loadCgTable: async () => calls.push(['loadCgTable']),
    cgFlagCount: () => 10,
    maskCnt: () => 4,
    invalidateMainObjects: () => calls.push(['invalidateMainObjects']),
    recordUnhandled: (bucket, path) => {
      calls.push(['recordUnhandled', [...path]]);
      bucket.set(path.join('.'), {count: 1, scene: '', line: -1});
    },
    systemOption: () => false,
    playSystemSound: async (...args) => calls.push(['playSystemSound', ...args]),
    waitAudio: async (...args) => {
      calls.push(['waitAudio', ...args]);
      return 2;
    },
    storeCapture: async (...args) => {
      calls.push(['storeCapture', ...args]);
      return new Uint8Array([1]);
    },
    ...overrides,
  };
  return state;
}

const cmd = (path, args = [], named = [], extra = {}) => ({
  path,
  args,
  named,
  scene: 'main',
  offset: 0,
  line: 1,
  ...extra,
});

test('command-router: player re-export identity and prototype .call() delegate', async () => {
  assert.equal(playerSiglusDispatchCommand, siglusDispatchCommand);
  const plain = makeState();
  assert.equal(await SiglusPlayer.prototype.command.call(plain, cmd([60])), 0);
  assert.equal(await siglusDispatchCommand(plain, cmd([60])), 0);
  // Prototype-created receiver: stagePath resolves through the prototype.
  const receiver = Object.create(SiglusPlayer.prototype);
  assert.equal(await receiver.command(cmd([60])), 0);
  assert.equal(await receiver.command(cmd([131])), 'main');
});

test('command-router: named commands gate on usesLegacyIncludes (0x54fc20 name path)', async () => {
  const legacy = makeState({usesLegacyIncludes: true});
  assert.equal(await siglusDispatchCommand(legacy, cmd([], [], [], {name: '$fade'})), 77);
  assert.deepEqual(legacy.calls, [['include', '$fade']]);
  const modern = makeState({usesLegacyIncludes: false});
  assert.equal(await siglusDispatchCommand(modern, cmd([], [], [], {name: '$fade'})), undefined);
  assert.deepEqual(modern.calls, []);
});

test('command-router: root 57 close clears faces/text/voices (0x5540df), root 60 returns 0 (0x551e30)', async () => {
  const state = makeState();
  assert.equal(await siglusDispatchCommand(state, cmd([57])), 0);
  assert.deepEqual(state.calls, [['closeMessage']]);
  assert.equal(state.messageFaces.has(3), false);
  assert.equal(state.pendingText, false);
  assert.deepEqual(state.pageVoices, []);
  assert.equal(await siglusDispatchCommand(state, cmd([132])), undefined);
});

test('command-router: gallery range 32.3.8 routes through setGalleryFlag (0x55d3d0)', async () => {
  const state = makeState();
  assert.equal(await siglusDispatchCommand(state, cmd([32, 3, 8], [5, 7, 1])), 0);
  assert.deepEqual(state.calls, [
    ['setGalleryFlag', 5, 1],
    ['setGalleryFlag', 6, 1],
    ['setGalleryFlag', 7, 1],
    ['persistGalleryFlags'],
  ]);
  const bad = makeState();
  await assert.rejects(
    siglusDispatchCommand(bad, cmd([32, 3, 8], [7, 5, 1])),
    /Invalid Siglus gallery flag range/,
  );
});

test('command-router: wipe defaults and type-60 fan spec (0x56e0d0, 0x61c210)', async () => {
  const state = makeState();
  assert.equal(await siglusDispatchCommand(state, cmd([7], [])), 0);
  assert.deepEqual(state.calls.at(-1), [
    'runWipeCommand',
    500,
    undefined,
    true,
    0,
    {
      startOrder: 0,
      endOrder: 0,
      startLayer: -2147483648,
      endLayer: 2147483647,
    },
    -1,
    0,
  ]);
  const instant = makeState();
  await siglusDispatchCommand(instant, cmd([23], [1]));
  assert.equal(instant.calls.at(-1)[1], 0, 'type 1 wipe is instant');
  assert.equal(
    instant.calls.at(-1)[5].endOrder,
    2147483647,
    'wipe_all defaults end_order to INT32_MAX',
  );
  const fan = makeState();
  await siglusDispatchCommand(fan, cmd([7], [60, 100, 0, [-1, 9, 1]]));
  assert.deepEqual(fan.calls.at(-1)[2], {softness: 0, quadrant: 0, reverse: true});
});

test('command-router: capture_to_file named dimensions feed storeCapture (case 144)', async () => {
  const state = makeState();
  const result = await siglusDispatchCommand(state, cmd([144], [640, 480], [3, 4]));
  assert.ok(Number.isInteger(result) && result > 0, 'returns the timestamp seconds');
  const store = state.calls.find(([op]) => op === 'storeCapture');
  assert.match(store[1], /^\d+\.png$/);
  assert.equal(store[2], 640);
  assert.equal(store[3], 480);
  assert.deepEqual(store[4], {limit: [2147483647, 2147483647]});
});

test('command-router: counter list get_size fallback and wait op renders first (0x55fff9)', async () => {
  const state = makeState();
  assert.equal(await siglusDispatchCommand(state, cmd([40, 1])), 16);
  state.counterCount = () => 99;
  assert.equal(await siglusDispatchCommand(state, cmd([40, 1])), 99);
  const wait = makeState();
  assert.equal(await siglusDispatchCommand(wait, cmd([40, -1, 3, 8], [100])), 1);
  assert.deepEqual(wait.calls, [['renderObjects'], ['counter', 3, 1], ['delay', 70, true]]);
});

test('command-router: excall script font table 65.13 ops 87..95 (0x54d24e)', async () => {
  const state = makeState();
  assert.equal(await siglusDispatchCommand(state, cmd([65, 13, 87], ['font-a'])), 0);
  assert.equal(state.systemFont.name, 'font-a');
  assert.equal(await siglusDispatchCommand(state, cmd([65, 13, 88])), 'font-a');
  assert.equal(await siglusDispatchCommand(state, cmd([65, 13, 90], [1])), 0);
  assert.equal(await siglusDispatchCommand(state, cmd([65, 13, 92])), 1);
  assert.equal(await siglusDispatchCommand(state, cmd([65, 13, 89])), 0);
  assert.equal(await siglusDispatchCommand(state, cmd([65, 13, 88])), '');
});

test('command-router: excall alloc/free and objbtngroup alloc route through helpers (0x566580)', async () => {
  const state = makeState();
  assert.equal(await siglusDispatchCommand(state, cmd([65, 4])), 0);
  assert.equal(state.excallAllocated, true);
  assert.equal(state.excallFlags.size, 0);
  assert.equal(state.stageEffects.size, 0);
  assert.equal(state.worldsByPage.has(651), false);
  assert.equal(await siglusDispatchCommand(state, cmd([65, 5])), 0);
  assert.deepEqual(state.calls, [['releaseSystemObjects']]);
  const groups = makeState();
  assert.equal(await siglusDispatchCommand(groups, cmd([38, 6, 1])), 0);
  assert.deepEqual(groups.calls, [['resetButtonGroups', false]]);
});

test('command-router: syscom delegation handles 63.0 without unhandled record (0x56a0e3)', async () => {
  const state = makeState();
  const result = await siglusDispatchCommand(
    state,
    cmd([63, 0], [], [], {scene: '__sys_flick', offset: 0xd3, line: 31}),
  );
  assert.equal(result, 0);
  assert.equal(state.unhandledCommands.size, 0);
});

test('command-router: frame-action counter early route (53.-1 channel op 0)', async () => {
  const state = makeState();
  assert.equal(await siglusDispatchCommand(state, cmd([53, -1, 2, 0, 14], [])), 42);
  assert.deepEqual(state.calls, [['frameActionCounter', [53, -1, 2], 14]]);
});

test('command-router: SE root 45 default fades and channel reads', async () => {
  const state = makeState();
  assert.equal(await siglusDispatchCommand(state, cmd([45, 7], [])), 0);
  assert.deepEqual(state.calls, [['audioStop', 'se', 100]]);
  const level = makeState();
  assert.equal(await siglusDispatchCommand(level, cmd([45, 4])), 128);
  const wait = makeState();
  assert.equal(await siglusDispatchCommand(wait, cmd([45, 10])), 2);
  assert.deepEqual(wait.calls, [['waitAudio', 'se', true]]);
});

test('command-router: mouse root 46 members and keylist bound (0x552e20, 0x552ff0)', async () => {
  const state = makeState();
  assert.equal(await siglusDispatchCommand(state, cmd([46, 0])), 111);
  assert.equal(await siglusDispatchCommand(state, cmd([46, 3])), 222);
  assert.equal(await siglusDispatchCommand(state, cmd([46, 5])), -3);
  assert.equal(await siglusDispatchCommand(state, cmd([24, -1, 65, 1])), 7);
  assert.equal(await siglusDispatchCommand(state, cmd([24, -1, 256, 1])), 0);
  assert.deepEqual(
    state.calls.filter(([op]) => op === 'virtualKeyState'),
    [['virtualKeyState', 65, 1]],
  );
});

test('command-router: quake compass clamps out-of-range direction index (0x54ea00)', async () => {
  const state = makeState();
  const result = await siglusDispatchCommand(
    state,
    cmd([70, 25, -1, 0, 0], [0, 150, 1, 2, [20, 99]]),
  );
  assert.equal(result, 0);
  const quake = state.calls.find(([op]) => op === 'startQuake');
  assert.deepEqual(quake[6], [0, 0]);
  assert.equal(quake[5], 20);
});

test('command-router: mask event one-shot records endAt from its own start (0x55db90)', async () => {
  const state = makeState();
  const result = await siglusDispatchCommand(state, cmd([135, -1, 1, 2, 0], [100, 300, 50, 0, 10]));
  assert.equal(result, 0);
  const ev = state.maskEvents.get('1.x');
  assert.ok(ev && ev.mode === 0 && ev.target === 100 && ev.from === 10);
  assert.ok(Math.abs(ev.endAt - ev.started - 350) < 1e-6);
  assert.equal(
    await siglusDispatchCommand(state, cmd([135, -1, 9, 2, 0], [100, 300])),
    0,
    'out-of-range mask slot is a silent no-op',
  );
});

test('command-router: cgtable name lookup and set_all persist (0x55f780)', async (t) => {
  const storage = stubLocalStorage();
  t.after(() => storage.restore());
  const state = makeState();
  assert.equal(await siglusDispatchCommand(state, cmd([78, 1], ['CG_A'])), 2);
  assert.equal(await siglusDispatchCommand(state, cmd([78, 1], ['missing'])), -1);
  assert.equal(await siglusDispatchCommand(state, cmd([78, 9], [1])), 0);
  assert.equal(state.cgFlags.get(2), 1);
  assert.equal(state.cgFlags.get(9), 1);
  assert.deepEqual(JSON.parse(storage.saved.get('router-test:cgtable')), [
    [2, 1],
    [9, 1],
  ]);
});

test('command-router: insert_msgbk_img (114) sets historyNext and msgbk (145) clears pageVoices & honors interval/noSave', async () => {
  const snaps = [];
  const state = makeState({
    backlog: [],
    historyNext: false,
    historyPoints: new WeakMap(),
    pageVoices: [{id: 99, character: 1}],
    root: {dataset: {}},
    vm: {checkpoint: () => ({frames: []})},
    game: {
      config: new Map([['MESSAGE_BACK_SAVE.INTERVAL', '3']]),
      pack: {sceneNames: ['a'], scene: () => ({commandNames: []})},
      saveKey: 'router-test',
      title: 'Router Test',
    },
    historyCapacity: () => 256,
    syscomMenuFlags: () => [true, true],
    appendHistory(entry) {
      this.backlog.push(entry);
      this.historyNext = false;
    },
    captureSave: () => {
      const snap = {id: snaps.length};
      snaps.push(snap);
      return snap;
    },
  });
  // cmd:114 (0x680ee0 -> 0x680f73): image entry leaves historyNext=true.
  assert.equal(await siglusDispatchCommand(state, cmd([114], ['banner', 10])), 0);
  assert.equal(state.backlog.length, 1);
  assert.equal(state.historyNext, true);
  // Explicit msgbk sequence after banner opens a fresh row, clears leaked pageVoices,
  // and increments messageBackSaveCounter (0 -> 1, captures on 0 % 3 === 0).
  await siglusDispatchCommand(state, cmd([145, 2]));
  assert.deepEqual(state.pageVoices, []);
  await siglusDispatchCommand(state, cmd([145, 4], [53100020, 20]));
  await siglusDispatchCommand(state, cmd([145, 5], ['Announcer']));
  await siglusDispatchCommand(state, cmd([145, 3], ['Line 1']));
  assert.equal(state.backlog.length, 2, 'banner and spoken line remain separate rows');
  assert.equal(state.messageBackSaveCounter, 1);
  assert.equal(state.historyPoints.has(state.backlog[1]), true);
  // Second msgbk entry with no_save_flag=1 (named 2) skips counter increment (0x65a912).
  await siglusDispatchCommand(state, cmd([145, 2]));
  await siglusDispatchCommand(state, cmd([145, 3], ['NoSave', 1], [2]));
  assert.equal(state.backlog.length, 3);
  assert.equal(state.messageBackSaveCounter, 1, 'no_save_flag=1 skips interval counter (0x65a912)');
  assert.equal(state.historyPoints.has(state.backlog[2]), false);
});

test('command-router: unhandled paths fall through to recordUnhandled', async () => {
  const state = makeState();
  assert.equal(await siglusDispatchCommand(state, cmd([999, 1])), undefined);
  assert.deepEqual(state.calls, [['recordUnhandled', [999, 1]]]);
  assert.equal(state.unhandledCommands.size, 1);
});
