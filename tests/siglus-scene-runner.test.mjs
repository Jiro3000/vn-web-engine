import assert from 'node:assert/strict';
import test from 'node:test';
import {siglusPageControls} from '../dist/engines/siglus/display-ui.js';
import {
  siglusBackground,
  siglusCallSystemScene,
  siglusCast,
  siglusCastPlacements,
  siglusFade,
  siglusPageInput,
  siglusPreloadNextLine,
  siglusPreloadSharedCastAtPage,
  siglusQueueMessageFrameInput,
  siglusRefreshMessageFrame,
  siglusReleaseUnusedObjectMovies,
  siglusRenderMessageObjects,
  siglusRenderObjects,
  siglusResetStageForMenu,
  siglusRestoreCastCostumes,
  siglusRunSystemScene,
  siglusSpriteCostume,
  siglusWaitAtPage,
} from '../dist/engines/siglus/scene-runner.js';
import {
  siglusPageInput as playerPageInput,
  siglusRestoreCastCostumes as playerRestoreCastCostumes,
  SiglusPlayer,
} from '../dist/engines/siglus/player.js';
import {siglusRestoreCastCostumes as saveRestoreRestoreCastCostumes} from '../dist/engines/siglus/save-restore.js';

// Slice 18: scene/page lifecycle & stage-cast helpers extracted from
// player.ts into scene-runner.ts. Native pins (verified by raw x86
// disassembly, see siglus-native-contracts): page-input skip_trigger disarm
// at 0x67d6b7, auto voice wait at 0x67dab2/0x67daec, auto getters
// 0x62f130/0x62f160, message-clear voice gate at 0x554276..0x5542b2.

function makeDisplay(calls) {
  return {
    messageWindow: 0,
    stage: {style: {cursor: 'auto'}},
    clearPreloadedMovie: () => calls.push(['clearPreloadedMovie']),
    finishWipe: () => calls.push(['finishWipe']),
    clearEdits: () => calls.push(['clearEdits']),
    restoreObjectMasks: async (masks) => calls.push(['restoreObjectMasks', masks]),
    endEffect: () => calls.push(['endEffect']),
    setScenePaused: (value) => calls.push(['setScenePaused', value]),
    setMessageDisplayed: (value) => calls.push(['setMessageDisplayed', value]),
    setSystemInput: (value) => calls.push(['setSystemInput', value]),
    clearSystemFrontObjects: () => calls.push(['clearSystemFrontObjects']),
    clearSystemObjects: () => calls.push(['clearSystemObjects']),
    pageControls: (...args) => calls.push(['pageControls', ...args]),
    closeMessage: () => calls.push(['closeMessage']),
    fadeStageEffects: () => calls.push(['fadeStageEffects']),
    setBackground: async (...args) => calls.push(['setBackground', ...args]),
    showCast: async (...args) => calls.push(['showCast', ...args]),
    showSystemObjects: async (...args) => calls.push(['showSystemObjects', ...args]),
    updateSystemObjectPositions: async () => true,
    updateStageObjectPositions: async () => true,
    refreshObjects: async (...args) => calls.push(['refreshObjects', ...args]),
    showMessageObjects: async (...args) => calls.push(['showMessageObjects', ...args]),
    showMessageFaces: async (...args) => calls.push(['showMessageFaces', ...args]),
    finishMessageSlide: () => calls.push(['finishMessageSlide']),
    saveMessage: () => ({index: 0, text: [{text: 'hi'}], textColors: []}),
    captureThumbnail: () => 'thumb',
    preloadGraphic: async (...args) => calls.push(['preloadGraphic', ...args]),
    graphic: async (...args) => {
      calls.push(['graphic', ...args]);
      return {name: args[0]};
    },
    preloadPortrait: async (...args) => calls.push(['preloadPortrait', ...args]),
    preloadMovie: async (...args) => calls.push(['preloadMovie', ...args]),
    preloadCastFaces: async (...args) => calls.push(['preloadCastFaces', ...args]),
    preloadSharedCastGraphics: async (...args) =>
      calls.push(['preloadSharedCastGraphics', ...args]),
  };
}

function makeState(overrides = {}) {
  const calls = [];
  const state = {
    calls,
    game: {
      config: new Map(),
      saveKey: 'test-scene-runner',
      pack: {
        commandNames: [],
        commandScenes: [],
        sceneNames: [],
        propertyNames: [],
        scene: () => ({strings: [], commandNames: []}),
      },
    },
    root: {dataset: {}, dispatchEvent: () => true},
    controller: new AbortController(),
    display: makeDisplay(calls),
    audio: {
      stop: (...args) => calls.push(['audio.stop', ...args]),
      voiceStart: (...args) => calls.push(['audio.voiceStart', ...args]),
      channelState: () => 0,
      prefetchVoice: async (...args) => calls.push(['prefetchVoice', ...args]),
      prefetchSound: async (...args) => calls.push(['prefetchSound', ...args]),
    },
    vm: {
      callScene: async (...args) => calls.push(['vm.callScene', ...args]),
      peekNextLineAssets: () => [],
      commandArity: () => undefined,
      returnFromHostScene: () => calls.push(['vm.returnFromHostScene']),
    },
    systemCallDepth: 0,
    timeStopped: false,
    systemSkipDisabled: false,
    messageHidden: false,
    quakeStopped: false,
    userMessageHidden: false,
    inputSampled: true,
    systemFrontObjectsDirty: false,
    systemObjectsDirty: false,
    frameActions: new Map(),
    frameActionCounters: new Map(),
    objects: [new Map(), new Map()],
    objectsDirty: false,
    messageObjects: new Map(),
    messageFaces: new Map(),
    messageObjectsDirty: false,
    stageEffects: new Map(),
    maskEvents: new Map(),
    worldsByPage: new Map(),
    btnSelItemsByPage: new Map(),
    messageOpenAnimations: new Map(),
    messageCloseAnimations: new Map(),
    mwndWindowOverrides: new Map(),
    selectionSaves: [],
    dayStage: false,
    backButtonGroups: new Map(),
    stageProperties: new Map(),
    castAnchors: new Map(),
    currentCast: [],
    currentCastCostumes: [],
    pendingText: false,
    skipTriggerArmed: false,
    skipping: false,
    skipUnread: false,
    revealWholePage: false,
    pageAlreadyRead: false,
    pageReadFlags: [],
    pageVoices: [],
    readFlags: new Map(),
    readFlagsDirty: false,
    scriptHistoryRecordingDisabled: false,
    scriptAutoSavePointDisabled: false,
    keyWaitDisabled: false,
    backlog: [],
    historyPoints: new WeakMap(),
    historyNext: false,
    saveHistory: [],
    lastSaveHistoryTime: -Infinity,
    pages: 0,
    pendingFrameWatchers: new Set(),
    system: new Map(),
    waitingForPage: false,
    readSkipEnabled: false,
    autoEnabled: false,
    voiceMode: 0,
    sharedCastPreloadStarted: false,
    printing: false,
    lastKoeNo: -1,
    lastKoeChar: -1,
    voiceSpeedSwitches: [false, false, false],
    voiceSpeedRate: 100,
    autoModeMojiCnt: 0,
    quickSaves: new Map(),
    pendingLoadSound: false,
    replayGeneration: 0,
    tickingFrameActions: false,
    objectMovies: new Set(),
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
    decisions: new Map(),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    syscomMenus: {},
    scriptKoeDontStopOn: false,
    scriptKoeDontStopOff: false,
    scriptAutoMode: false,
    msgAsyncMode: false,
    msgAsyncModeOnce: false,
    skipTriggerFired: false,
    skip: false,
    skipAllowed: true,
    historyOpen: false,
    options: new Map(),
    messageButtonsEnabled: true,
    playback: {autoCharacterWait: 10, autoMinimumWait: 20, messageSpeed: 100, messageNowait: false},
    ...overrides,
  };
  return state;
}

const named = (state) => state.calls.filter((c) => c[0] === 'vm.callScene');
const flushMicrotasks = async () => {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

// ---------------------------------------------------------------------------
// callSystemScene / runSystemScene
// ---------------------------------------------------------------------------

test('scene-runner: callSystemScene resolves config entries and throws when missing', async () => {
  const state = makeState();
  state.game.config = new Map([
    ['SAVE_SCENE', '"_sys_save", 3'],
    ['MENU_SCENE', '"_menu", "_top"'],
  ]);
  const runs = [];
  state.runSystemScene = async (...args) => runs.push(args);
  await siglusCallSystemScene(state, 'SAVE_SCENE');
  await siglusCallSystemScene(state, 'MENU_SCENE');
  assert.deepEqual(runs, [
    ['_sys_save', 3, []],
    ['_menu', '_top', []],
  ]);
  await assert.rejects(
    () => siglusCallSystemScene(state, 'CONFIG_SCENE'),
    /Missing Siglus CONFIG_SCENE/,
  );
});

test('scene-runner: runSystemScene outermost entry/exit restores cursor, flags and modal state', async () => {
  const state = makeState();
  state.quakeStopped = true;
  const seen = [];
  state.vm.callScene = async (scene, entry, params) => {
    seen.push({
      scene,
      entry,
      params,
      depth: state.systemCallDepth,
      cursor: state.display.stage.style.cursor,
      frontIsMap: state.systemFrontObjects instanceof Map,
      inputSampled: state.inputSampled,
    });
    state.timeStopped = true;
    state.frameActions.set('modal:1', {path: [79], modalFront: true});
    state.frameActions.set('keep:1', {path: [79], modalFront: false});
    state.frameActionCounters.set('modal:1', {start: 0});
  };
  let releases = 0;
  state.releaseSystemObjects = async () => releases++;
  state.display.stage.style.cursor = 'help';
  await siglusRunSystemScene(state, '_sys', 2, [['a']]);
  assert.deepEqual(seen, [
    {
      scene: '_sys',
      entry: 2,
      params: [['a']],
      depth: 1,
      cursor: '',
      frontIsMap: true,
      inputSampled: false,
    },
  ]);
  assert.equal(state.systemCallDepth, 0);
  assert.equal(state.display.stage.style.cursor, 'help');
  assert.equal(state.systemFrontObjects, undefined);
  assert.equal(state.timeStopped, false, 'previous flags restored after the call');
  assert.equal(state.quakeStopped, true);
  assert.ok(!state.frameActions.has('modal:1'), 'modalFront frame action removed');
  assert.ok(state.frameActions.has('keep:1'), 'ordinary frame action retained');
  assert.ok(!state.frameActionCounters.has('modal:1'));
  assert.equal(releases, 1);
  assert.deepEqual(
    state.calls.filter((c) => c[0] === 'setSystemInput').map((c) => c[1]),
    [true, false],
  );
  assert.ok(state.calls.some((c) => c[0] === 'clearSystemFrontObjects'));
  assert.ok(state.calls.some((c) => c[0] === 'clearEdits'));
  assert.deepEqual(state.calls.at(-2), ['setScenePaused', false]);
  assert.deepEqual(state.calls.at(-1), ['setMessageDisplayed', true]);
});

test('scene-runner: nested runSystemScene shares outermost setup and defers selected-save load', async () => {
  const state = makeState();
  const order = [];
  const sentinel = {vm: {}};
  state.selectedSave = sentinel;
  let nested = false;
  state.vm.callScene = async (scene) => {
    if (scene === 'outer' && !nested) {
      nested = true;
      await siglusRunSystemScene(state, 'inner', 0);
    }
  };
  state.vm.returnFromHostScene = () => order.push('returnFromHostScene');
  state.loadSave = (save) => order.push(['loadSave', save === sentinel]);
  let releases = 0;
  state.releaseSystemObjects = async () => releases++;
  await siglusRunSystemScene(state, 'outer', 0);
  assert.deepEqual(order, ['returnFromHostScene', ['loadSave', true]]);
  assert.equal(releases, 1, 'releaseSystemObjects runs only at the outermost exit');
  assert.equal(state.selectedSave, undefined);
  assert.equal(state.systemCallDepth, 0);
});

// ---------------------------------------------------------------------------
// pageInput
// ---------------------------------------------------------------------------

test('scene-runner: pageInput disarms skip trigger, flushes dirty objects, records read flags and history', async () => {
  const state = makeState();
  state.skipTriggerArmed = true;
  state.objectsDirty = true;
  state.pendingText = true;
  state.readSkipEnabled = true;
  state.pageReadFlags = [{scene: 'main', flag: 7}];
  state.pageVoices = [{id: 3}];
  state.backlog = [{name: 'n', text: [{text: 'x'}]}];
  state.syscomMenus = {SAVE: [true, false], LOAD: [true, false]};
  state.messageFaces.set(0, new Map([[0, {name: 'face'}]]));
  const log = [];
  state.renderObjects = async () => log.push('render');
  state.tracePage = () => log.push('trace');
  state.scheduleReadFlagsFlush = () => log.push('flush');
  state.addHistory = (entry) => log.push(['history', entry.voices]);
  state.waitAtPage = async () => log.push('wait');
  await siglusPageInput(state);
  assert.equal(state.skipTriggerArmed, false, '0x67d6b7 disarm');
  assert.deepEqual(log[0], 'render');
  assert.ok(state.readFlags.get('main').has(7));
  assert.deepEqual(state.pageReadFlags, []);
  assert.ok(log.some((e) => Array.isArray(e) && e[0] === 'history'));
  assert.ok(log.includes('flush'));
  assert.equal(state.readSkipEnabled, false, 'unread page disables read-skip');
  assert.equal(state.pendingText, false);
  assert.equal(state.messageFaces.has(0), false);
  assert.equal(state.autoModeMojiCnt, 0, 'message-clear leaf resets the char count');
  assert.equal(state.pages, 1);
  assert.equal(state.root.dataset.page, '1');
  assert.ok(state.calls.some((c) => c[0] === 'audio.stop' && c[1] === 'voice' && c[2] === 100));
  assert.equal(state.replayGeneration, 1);
});

test('scene-runner: pageInput voice stop is suppressed by script_koe_dont_stop_on (0x55429b)', async () => {
  const state = makeState({scriptKoeDontStopOn: true});
  state.syscomMenus = {SAVE: [true, false], LOAD: [true, false]};
  state.waitAtPage = async () => {};
  state.tracePage = () => {};
  await siglusPageInput(state);
  assert.ok(!state.calls.some((c) => c[0] === 'audio.stop'));
  assert.equal(state.replayGeneration, 0);
});

test('scene-runner: pageInput continuation records a save point without consuming read flags', async () => {
  const state = makeState();
  state.pages = 4;
  state.msgbackCurrentPoint = {sentinel: 'old'};
  state.pageReadFlags = [{scene: 'main', flag: 1}];
  state.pageVoices = [{id: 9}];
  state.autoModeMojiCnt = 9;
  state.syscomMenus = {SAVE: [true, true], LOAD: [true, false]};
  state.captureSave = () => ({vm: {frames: []}});
  let waits = 0;
  state.waitAtPage = async () => waits++;
  state.tracePage = () => {};
  await siglusPageInput(state, true);
  assert.equal(state.pages, 5);
  assert.equal(state.root.dataset.page, '5');
  assert.equal(state.msgbackCurrentPoint, undefined);
  assert.equal(waits, 1);
  assert.equal(state.autoModeMojiCnt, 0);
  assert.deepEqual(
    state.pageReadFlags,
    [{scene: 'main', flag: 1}],
    'continuation keeps read flags pending',
  );
  assert.deepEqual(state.savePoint.messagePause.readFlags, [{scene: 'main', flag: 1}]);
  assert.equal(state.savePoint.messagePause.voices, state.pageVoices);
});

test('scene-runner: pageInput records history point and save point when SAVE/LOAD menus are on', async () => {
  const state = makeState();
  state.pendingText = true;
  const entry = {name: 'n', text: [{text: 'x'}]};
  state.backlog = [entry];
  state.syscomMenus = {SAVE: [true, true], LOAD: [true, true]};
  state.trace = () => {};
  const base = {vm: {frames: []}, marker: 'base'};
  const captureArgs = [];
  state.captureSave = (...args) => {
    captureArgs.push(args);
    return base;
  };
  state.attachHistoryToSave = (b) => ({...b, attached: true});
  const recorded = [];
  state.recordSaveHistory = (save) => recorded.push(save);
  state.addHistory = () => {};
  state.tracePage = () => {};
  state.waitAtPage = async () => {};
  await siglusPageInput(state);
  assert.deepEqual(captureArgs, [[true, false, 0]]);
  assert.equal(state.msgbackCurrentPoint, base);
  assert.equal(state.historyPoints.get(entry), base);
  assert.deepEqual(state.savePoint, {...base, attached: true});
  assert.deepEqual(recorded, [base]);
});

test('scene-runner: pageInput honors keyWaitDisabled for both branches', async () => {
  const state = makeState({keyWaitDisabled: true});
  state.syscomMenus = {SAVE: [true, false], LOAD: [true, false]};
  let waits = 0;
  state.waitAtPage = async () => waits++;
  state.tracePage = () => {};
  await siglusPageInput(state, true);
  await siglusPageInput(state, false);
  assert.equal(waits, 0);
});

// ---------------------------------------------------------------------------
// waitAtPage
// ---------------------------------------------------------------------------

function waitState(overrides = {}) {
  const state = makeState(overrides);
  state.showMessageControls = () => {};
  state.queueLinePreload = () => undefined;
  state.preloadSharedCastAtPage = () => {};
  state.pruneDeadButtonGroups = () => {};
  return state;
}

test('scene-runner: waitAtPage returns on a plain advance and clears waiting state', async () => {
  const state = waitState();
  state.delay = async () => 1;
  await siglusWaitAtPage(state);
  assert.equal(state.waitingForPage, false);
  assert.equal(state.requestedFrameAction, undefined);
});

test('scene-runner: waitAtPage shortcut wake (result 7) calls the pending system scene', async () => {
  const state = waitState();
  state.pendingSystemShortcut = 'JOYPAD_MENU';
  state.readSkipEnabled = true;
  state.autoEnabled = true;
  const seq = [7, 1];
  state.delay = async () => seq.shift() ?? 1;
  const scenes = [];
  state.callSystemScene = async (key) => scenes.push(key);
  await siglusWaitAtPage(state);
  assert.deepEqual(scenes, ['JOYPAD_MENU']);
  assert.equal(state.pendingSystemShortcut, undefined);
  assert.equal(state.readSkipEnabled, false);
  assert.equal(state.autoEnabled, false);
});

test('scene-runner: waitAtPage cancel wake (result 3) calls CANCEL_SCENE and re-waits', async () => {
  const state = waitState();
  const seq = [3, 1];
  state.delay = async () => seq.shift() ?? 1;
  const scenes = [];
  state.callSystemScene = async (key) => scenes.push(key);
  await siglusWaitAtPage(state);
  assert.deepEqual(scenes, ['CANCEL_SCENE']);
});

test('scene-runner: waitAtPage backlog wake (result 5) opens history and re-waits', async () => {
  const state = waitState();
  const seq = [5, 1];
  state.delay = async () => seq.shift() ?? 1;
  let opened = 0;
  state.openHistory = async () => opened++;
  await siglusWaitAtPage(state);
  assert.equal(opened, 1);
});

test('scene-runner: waitAtPage frame-action menu (save) plays the decide sound and calls SAVE_SCENE', async () => {
  const state = waitState();
  let armed = false;
  state.showMessageControls = () => {
    if (armed) return;
    armed = true;
    state.requestedFrameAction = {type: 'save', sound: 3, call: undefined};
  };
  state.delay = async () => 1;
  const sounds = [];
  state.playButtonSound = async (...args) => sounds.push(args);
  const scenes = [];
  state.callSystemScene = async (key) => scenes.push(key);
  await siglusWaitAtPage(state);
  assert.deepEqual(sounds, [[3, 'decide']]);
  assert.deepEqual(scenes, ['SAVE_SCENE']);
  assert.equal(state.requestedFrameAction, undefined);
});

test('scene-runner: waitAtPage qsave menu snapshots thumbnail and updates quick slot 0', async () => {
  const state = waitState();
  let armed = false;
  state.showMessageControls = () => {
    if (armed) return;
    armed = true;
    state.requestedFrameAction = {type: 'qsave', sound: 4, call: undefined};
  };
  state.delay = async () => 1;
  state.saveAvailable = () => true;
  state.saveStore = {};
  state.savePoint = {marker: 'point'};
  state.attachHistoryToSave = (base) => ({...base, attached: true});
  const updates = [];
  state.updateSlots = async (changes) => updates.push(changes);
  const se = [];
  state.playSystemSound = async (id) => se.push(id);
  state.playButtonSound = async () => {};
  await siglusWaitAtPage(state);
  assert.equal(updates.length, 1);
  const [[slots, slot, snapshot]] = updates[0];
  assert.equal(slots, state.quickSaves);
  assert.equal(slot, 0);
  assert.equal(snapshot.marker, 'point');
  assert.equal(snapshot.attached, true);
  assert.equal(snapshot.thumbnail, 'thumb');
  assert.deepEqual(se, [4]);
});

function attachWakuControls(state, onCapture) {
  const controls = {hidden: true, inert: false};
  const entry = {
    action: {id: 1, type: 'save'},
    decorative: false,
    button: {disabled: false},
    pointerState: 'normal',
    refresh() {},
  };
  const display = state.display;
  Object.assign(display, {
    controls,
    message: {hidden: false},
    frameIndex: 0,
    activeFrameActions: [entry],
    systemInput: false,
    updateWaitIcon() {},
    pageControls(activate, resolver, waitIcon, visible) {
      siglusPageControls(display, activate, resolver, waitIcon, visible);
    },
    captureThumbnail() {
      onCapture?.({
        hidden: controls.hidden,
        inert: controls.inert,
        active: Boolean(display.activateFrameAction),
        label: entry.button.disabled ? 'disabled' : 'normal',
      });
      return 'thumb';
    },
  });
  return {controls, display};
}

test('scene-runner: qsave capture sees visible inert WAKU controls', async () => {
  const state = waitState();
  const captures = [];
  const {controls} = attachWakuControls(state, (snapshot) => captures.push(snapshot));
  let armed = false;
  state.showMessageControls = (pageWait = false) => {
    if (!pageWait) {
      state.display.pageControls();
      return;
    }
    state.display.pageControls(
      () => {},
      () => 'enabled',
      true,
    );
    if (!armed) {
      armed = true;
      state.requestedFrameAction = {type: 'qsave', sound: 4, call: undefined};
    }
  };
  state.delay = async () => 1;
  state.saveAvailable = () => true;
  state.saveStore = {};
  state.savePoint = {marker: 'point'};
  state.attachHistoryToSave = (base) => ({...base});
  state.updateSlots = async () => {};
  state.playSystemSound = async () => {};
  state.playButtonSound = async () => {};
  await siglusWaitAtPage(state);
  assert.equal(captures.length, 1);
  assert.deepEqual(captures[0], {hidden: false, inert: true, active: false, label: 'normal'});
  assert.equal(controls.hidden, true, 'normal page advance hides the controls again');
});

test('scene-runner: SAVE_SCENE capture sees visible inert WAKU controls', async () => {
  const state = waitState();
  const captures = [];
  const {controls, display} = attachWakuControls(state, (snapshot) => captures.push(snapshot));
  let armed = false;
  state.showMessageControls = (pageWait = false) => {
    if (!pageWait) {
      state.display.pageControls();
      return;
    }
    display.pageControls(
      () => {},
      () => 'enabled',
      true,
    );
    if (!armed) {
      armed = true;
      state.requestedFrameAction = {type: 'save', sound: 3, call: undefined};
    }
  };
  state.delay = async () => 1;
  state.playButtonSound = async () => {};
  const scenes = [];
  state.callSystemScene = async (key) => {
    scenes.push(key);
    // Native runSystemScene makes the game layers inert without hiding the
    // message window; SAVE_SCENE then runs the capture global opcode.
    display.systemInput = true;
    display.controls.inert = true;
    display.captureThumbnail();
    display.systemInput = false;
    display.controls.inert = false;
  };
  await siglusWaitAtPage(state);
  assert.deepEqual(scenes, ['SAVE_SCENE']);
  assert.equal(captures.length, 1);
  assert.deepEqual(captures[0], {hidden: false, inert: true, active: false, label: 'normal'});
  assert.equal(controls.hidden, true, 'normal page advance hides the controls again');
});

test('scene-runner: waitAtPage auto mode waits for voice end then uses the raw minimum (0x67daec)', async () => {
  const state = waitState();
  state.autoEnabled = true;
  state.playback.autoMinimumWait = 50;
  let channelCalls = 0;
  state.audio.channelState = () => (++channelCalls <= 1 ? 1 : 0);
  const delays = [];
  state.delay = async (time) => {
    delays.push(time);
    return 0;
  };
  await siglusWaitAtPage(state);
  assert.equal(delays.length, 1);
  assert.ok(delays[0] > 0 && delays[0] <= 50, `voice-end timer uses raw minimum, got ${delays[0]}`);
});

test('scene-runner: waitAtPage frame timeout (result 6) ticks and re-renders without advancing', async () => {
  const state = waitState({needsFrameTick: true});
  let ticks = 0;
  let renders = 0;
  state.tickFrameActions = async () => ticks++;
  state.renderObjects = async () => renders++;
  const seq = [6, 1];
  state.delay = async () => seq.shift() ?? 1;
  await siglusWaitAtPage(state);
  assert.equal(ticks, 2);
  assert.equal(renders, 2);
});

test('scene-runner: waitAtPage queues message-frame input only when controls are shown', async () => {
  const state = waitState();
  let queued = 0;
  state.queueMessageFrameInput = () => queued++;
  state.delay = async () => 1;
  await siglusWaitAtPage(state);
  assert.equal(queued, 1);
});

// ---------------------------------------------------------------------------
// Message frame watchers
// ---------------------------------------------------------------------------

test('scene-runner: queueMessageFrameInput watches enabled commands and pointer changes', () => {
  const state = makeState();
  state.game.pack.commandNames = ['$msg_btn_watch01', '$msg_btn_watch02'];
  state.system.set(1010, 0);
  state.system.set(1011, 1);
  state.messagePointerAction = {channel: 2, scene: 's', command: 'c'};
  siglusQueueMessageFrameInput(state);
  assert.equal(state.pendingFrameWatchers.size, 1);
  assert.ok(state.pendingFrameWatchers.has([...state.pendingFrameWatchers][0]));
  assert.equal([...state.pendingFrameWatchers][0].command, '$msg_btn_watch01');
  assert.equal(state.messagePointerChanged, true);
});

test('scene-runner: refreshMessageFrame runs queued watchers, pointer scene, then renders', async () => {
  const state = makeState();
  state.pendingFrameWatchers.add({flag: 1010, slot: 2, command: '$msg_btn_watch01'});
  state.messagePointerChanged = true;
  state.messagePointerAction = {channel: 5, scene: 'btn', command: '$$check'};
  const ran = [];
  state.runOriginalCommand = async (command) => ran.push(command);
  let renders = 0;
  state.renderMessageObjects = async () => renders++;
  await siglusRefreshMessageFrame(state);
  assert.deepEqual(ran, ['$msg_btn_watch01']);
  assert.equal(state.pendingFrameWatchers.size, 0);
  assert.equal(state.messagePointerChanged, false);
  assert.deepEqual(named(state), [['vm.callScene', 'btn', '$$check', [[53, -1, 5]]]]);
  assert.equal(renders, 1);
});

// ---------------------------------------------------------------------------
// Preloading
// ---------------------------------------------------------------------------

test('scene-runner: preloadNextLine lanes audio, visuals and cast faces; skips none backgrounds', async () => {
  const state = makeState();
  const signal = new AbortController().signal;
  await siglusPreloadNextLine(state, signal, [
    {kind: 'voice', id: 42},
    {kind: 'music', name: 'bgm1'},
    {kind: 'sound', name: 'se1'},
    {kind: 'graphic', name: 'cut1', pattern: 2},
    {kind: 'background', name: 'bg01'},
    {kind: 'background', name: 'none'},
    {kind: 'portrait', name: 'rk01'},
    {kind: 'movie', name: 'op', loop: true},
    {kind: 'cast', name: 'rk'},
  ]);
  assert.ok(state.calls.some((c) => c[0] === 'prefetchVoice' && c[1] === 42));
  assert.ok(state.calls.some((c) => c[0] === 'prefetchSound' && c[1] === 'bgm1' && c[2] === true));
  assert.ok(state.calls.some((c) => c[0] === 'prefetchSound' && c[1] === 'se1' && c[2] === false));
  assert.ok(state.calls.some((c) => c[0] === 'preloadGraphic' && c[1] === 'cut1' && c[2] === 2));
  assert.ok(
    state.calls.some((c) => c[0] === 'graphic' && c[1] === 'bg01a'),
    'short bg name resolves to the a-cut',
  );
  assert.ok(!state.calls.some((c) => c[0] === 'graphic' && String(c[1]).includes('none')));
  assert.ok(state.calls.some((c) => c[0] === 'preloadPortrait' && c[1] === 'rk01'));
  assert.ok(state.calls.some((c) => c[0] === 'preloadMovie' && c[1] === 'op' && c[2] === true));
  assert.ok(
    state.calls.some((c) => c[0] === 'preloadCastFaces' && Array.isArray(c[1]) && c[1][0] === 'rk'),
  );
});

test('scene-runner: preloadNextLine honors voiceMode 1, abort, and swallows lane errors', async () => {
  const muted = makeState({voiceMode: 1});
  await siglusPreloadNextLine(muted, new AbortController().signal, [{kind: 'voice', id: 1}]);
  assert.ok(!muted.calls.some((c) => c[0] === 'prefetchVoice'));

  const aborted = makeState();
  const controller = new AbortController();
  controller.abort();
  await siglusPreloadNextLine(aborted, controller.signal, [
    {kind: 'graphic', name: 'g', pattern: 0},
  ]);
  assert.ok(!aborted.calls.some((c) => c[0] === 'preloadGraphic'));

  const failing = makeState();
  failing.audio.prefetchVoice = async () => {
    throw new Error('decode failed');
  };
  await siglusPreloadNextLine(failing, new AbortController().signal, [{kind: 'voice', id: 5}]);
});

test('scene-runner: preloadSharedCastAtPage preloads __lib_bs strings exactly once', async () => {
  const state = makeState();
  state.game.pack.sceneNames = ['main', '__Lib_BS'];
  state.game.pack.scene = () => ({strings: ['shared1', 'shared2'], commandNames: []});
  siglusPreloadSharedCastAtPage(state);
  siglusPreloadSharedCastAtPage(state);
  await flushMicrotasks();
  const hits = state.calls.filter((c) => c[0] === 'preloadSharedCastGraphics');
  assert.equal(hits.length, 1);
  assert.deepEqual(hits[0][1], ['shared1', 'shared2']);
  assert.equal(state.sharedCastPreloadStarted, true);
});

// ---------------------------------------------------------------------------
// Stage reset / rendering
// ---------------------------------------------------------------------------

test('scene-runner: resetStageForMenu clears pages, effects, selections and 37/38 frame actions', async () => {
  const state = makeState();
  state.objects[0].set(1, {name: 'a', visible: true});
  state.objects[1].set(2, {name: 'b', visible: true});
  state.backButtonGroups.set(1, {});
  state.maskEvents.set('m', {mode: 0});
  state.worldsByPage.set(1, []);
  state.btnSelItemsByPage.set(1, []);
  state.messageObjects.set(0, new Map());
  state.messageFaces.set(0, new Map());
  state.messageOpenAnimations.set(0, {});
  state.messageCloseAnimations.set(0, {});
  state.mwndWindowOverrides.set(0, {});
  state.selectionSaves = [{marker: 1}];
  state.stagedSelectionSave = {marker: 2};
  state.timeStopped = true;
  state.userMessageHidden = true;
  state.quakeStopped = true;
  state.dayStage = true;
  state.voiceAutoWaitBypassWindow = 3;
  state.stageEffects.set('37.0', {props: new Map()});
  let effects = 0;
  state.applyScreenEffects = () => effects++;
  state.frameActions.set('back', {path: [37, 1], modalFront: false});
  state.frameActions.set('front', {path: [38, 1], modalFront: false});
  state.frameActions.set('keep', {path: [65, 1], modalFront: false});
  state.frameActionCounters.set('back', {start: 0});
  let released = 0;
  state.releaseUnusedObjectMovies = () => released++;
  siglusResetStageForMenu(state);
  assert.equal(state.objects[0].size, 0);
  assert.equal(state.objects[1].size, 0);
  assert.equal(state.backButtonGroups.size, 0);
  assert.equal(state.maskEvents.size, 0);
  assert.equal(state.worldsByPage.size, 0);
  assert.equal(state.btnSelItemsByPage.size, 0);
  assert.equal(state.messageObjects.size, 0);
  assert.equal(state.messageFaces.size, 0);
  assert.equal(state.selectionSaves.length, 0);
  assert.equal(state.stagedSelectionSave, undefined);
  assert.equal(state.timeStopped, false);
  assert.equal(state.userMessageHidden, false);
  assert.equal(state.quakeStopped, false);
  assert.equal(state.dayStage, false);
  assert.equal(state.voiceAutoWaitBypassWindow, undefined);
  assert.equal(state.stageEffects.size, 0);
  assert.equal(effects, 1);
  assert.ok(!state.frameActions.has('back') && !state.frameActions.has('front'));
  assert.ok(state.frameActions.has('keep'));
  assert.ok(!state.frameActionCounters.has('back'));
  assert.equal(released, 1);
  assert.ok(state.calls.some((c) => c[0] === 'finishWipe'));
  assert.deepEqual(state.calls.find((c) => c[0] === 'restoreObjectMasks')[1], []);
  assert.equal(state.display.stage.style.cursor, '');
});

test('scene-runner: renderObjects renders message, modal-front, system moves and main stage in order', async () => {
  const state = makeState();
  const order = [];
  state.renderMessageObjects = async () => order.push('message');
  const chosen = [];
  state.choose = (target) => chosen.push(target);
  state.systemFrontObjects = new Map([[1, {name: 'front', visible: true, order: 0, layer: 0}]]);
  state.systemFrontObjectsDirty = true;
  state.display.showSystemObjects = async (objects, choose, modal) => {
    order.push(['front', objects.map((o) => o.name), modal]);
    choose({id: 9});
  };
  const moved = new Set([{name: 'moved'}]);
  state.systemObjects = new Map([[2, {name: 'sys', visible: true, order: 0, layer: 0}]]);
  state.systemObjectsDirty = true;
  state.systemObjectMoves = moved;
  let movedSeen;
  state.display.updateSystemObjectPositions = async (set) => {
    movedSeen = set;
    order.push('system-moved');
    return true;
  };
  state.objects[0].set(3, {name: 'main', visible: true, order: 0, layer: 0});
  state.objectsDirty = true;
  state.display.updateStageObjectPositions = async () => false;
  state.display.refreshObjects = async (objects, choose) => {
    order.push(['main', objects.map((o) => o.name)]);
    choose({id: 4});
  };
  let released = 0;
  state.releaseUnusedObjectMovies = () => released++;
  await siglusRenderObjects(state);
  assert.equal(order[0], 'message');
  assert.deepEqual(order[1], ['front', ['front'], true]);
  assert.equal(order[2], 'system-moved');
  assert.equal(movedSeen, moved);
  assert.deepEqual(order[3], ['main', ['main']]);
  assert.deepEqual(chosen, [{id: 9}, {id: 4}]);
  assert.equal(state.systemFrontObjectsDirty, false);
  assert.equal(state.systemObjectsDirty, false);
  assert.equal(state.systemObjectMoves, undefined);
  assert.equal(state.objectsDirty, false);
  assert.equal(released, 1);
});

test('scene-runner: renderObjects skips the main stage while time is stopped but still releases movies', async () => {
  const state = makeState({timeStopped: true});
  state.renderMessageObjects = async () => {};
  state.objects[0].set(1, {name: 'main', visible: true, order: 0, layer: 0});
  state.objectsDirty = true;
  let refreshes = 0;
  state.display.refreshObjects = async () => refreshes++;
  let released = 0;
  state.releaseUnusedObjectMovies = () => released++;
  await siglusRenderObjects(state);
  assert.equal(refreshes, 0);
  assert.equal(state.objectsDirty, true, 'dirty flag survives a stopped render');
  assert.equal(released, 1);
});

test('scene-runner: renderMessageObjects is a no-op when clean and publishes objects/faces when dirty', async () => {
  const state = makeState();
  await siglusRenderMessageObjects(state);
  assert.ok(!state.calls.some((c) => c[0] === 'showMessageObjects'));
  state.messageObjectsDirty = true;
  state.messageObjects.set(0, new Map([[1, {name: 'msg', visible: true, order: 0, layer: 0}]]));
  state.messageFaces.set(0, new Map([[2, {name: 'face', visible: true, order: 0, layer: 0}]]));
  await siglusRenderMessageObjects(state);
  assert.equal(state.messageObjectsDirty, false);
  assert.deepEqual(
    state.calls.find((c) => c[0] === 'showMessageObjects')[1].map((o) => o.name),
    ['msg'],
  );
  assert.deepEqual(
    state.calls.find((c) => c[0] === 'showMessageFaces')[1].map((o) => o.name),
    ['face'],
  );
});

test('scene-runner: releaseUnusedObjectMovies closes only unreferenced movies', () => {
  const state = makeState();
  const used = {
    closed: 0,
    close() {
      this.closed++;
    },
  };
  const unused = {
    closed: 0,
    close() {
      this.closed++;
    },
  };
  state.objects[0].set(1, {name: 'clip', visible: true, movie: used});
  state.objectMovies = new Set([used, unused]);
  siglusReleaseUnusedObjectMovies(state);
  assert.equal(used.closed, 0);
  assert.equal(unused.closed, 1);
  assert.ok(state.objectMovies.has(used));
  assert.ok(!state.objectMovies.has(unused));
});

// ---------------------------------------------------------------------------
// fade / background / cast
// ---------------------------------------------------------------------------

test('scene-runner: fade clears groups/day stage, closes message, sets bg none and clears cast', async () => {
  const state = makeState();
  state.pendingText = true;
  state.pendingBackground = {name: 'bg01a'};
  state.stagedBackground = {name: 'bg02a'};
  const order = [];
  state.clearDayObjects = () => order.push('day');
  state.clearMainButtonGroups = () => order.push('groups');
  state.wipeDuration = (ms) => ms;
  const casts = [];
  state.cast = async (...args) => casts.push(args);
  await siglusFade(state, 'black', 2);
  assert.deepEqual(order, ['day', 'groups']);
  assert.equal(state.pendingText, false);
  assert.ok(state.calls.some((c) => c[0] === 'closeMessage'));
  assert.ok(state.calls.some((c) => c[0] === 'fadeStageEffects'));
  assert.equal(state.stageProperties.get('$bg_name.-1.0'), 'none');
  assert.equal(state.stageProperties.get('$bg_set_ready'), 0);
  assert.equal(state.stageProperties.get('$bs_name.-1.0'), 'none');
  assert.equal(state.pendingBackground, undefined);
  assert.equal(state.stagedBackground, undefined);
  const bg = state.calls.find((c) => c[0] === 'setBackground');
  assert.deepEqual(bg.slice(1), ['black', 500, undefined, true, true]);
  assert.deepEqual(casts, [[[], -1, undefined, false]]);
});

test('scene-runner: background records raw and resolved names and passes pan/clearCast through', async () => {
  const state = makeState();
  state.wipeDuration = (ms) => ms;
  const seen = [];
  state.recordCgSeen = (name) => seen.push(name);
  state.clearDayObjects = () => {};
  state.clearMainButtonGroups = () => {};
  await siglusBackground(state, 'BG01', 3, {time: 100}, true);
  assert.equal(state.stageProperties.get('$bg_name.-1.0'), 'BG01');
  assert.equal(state.stageProperties.get('$bg_name_prev.-1.0'), 'BG01');
  assert.deepEqual(seen, ['BG01', 'bg01a']);
  const bg = state.calls.find((c) => c[0] === 'setBackground');
  assert.deepEqual(bg.slice(1), ['bg01a', 1000, {time: 100}, true]);
});

test('scene-runner: cast resolves short actor codes against the current cast and fills costumes', async () => {
  const state = makeState();
  state.currentCast = ['bs2_rk9999', 'bs1_sp8888'];
  state.wipeDuration = (ms) => ms;
  state.castPlacements = async () => [
    {position: [10, 20], drawOrder: [3, 7]},
    {position: [30, 40]},
  ];
  const costumes = [];
  state.spriteCostume = async (name, slot, portrait) => {
    costumes.push([name, slot, portrait]);
    return '07';
  };
  await siglusCast(state, ['rk', 'zz', 'none'], -1);
  assert.deepEqual(state.currentCast, ['bs2_rk9999', 'none', 'none']);
  assert.deepEqual(costumes, [['bs2_rk9999', 0, 0]]);
  assert.deepEqual(state.currentCastCostumes, ['07', null, null]);
  const show = state.calls.find((c) => c[0] === 'showCast');
  assert.deepEqual(show[1], [
    {name: 'bs2_rk9999', costume: '07', position: [10, 20], drawOrder: [3, 7]},
  ]);
  assert.equal(show[2], 0, 'fade -1 indexes no fadeTimes entry and wipes instantly');
  assert.equal(show[3], false);
  assert.equal(show[4], undefined);
});

test('scene-runner: cast honors explicit costumes and publishes the staged backdrop once', async () => {
  const state = makeState();
  state.wipeDuration = (ms) => ms;
  state.castPlacements = async () => undefined;
  let costumeCalls = 0;
  state.spriteCostume = async () => {
    costumeCalls++;
    return '99';
  };
  const seen = [];
  state.recordCgSeen = (name) => seen.push(name);
  state.stagedBackground = {name: 'bg05a'};
  await siglusCast(state, ['bs2_rk0101'], 0, ['03'], true);
  assert.equal(costumeCalls, 0, 'explicit costume suppresses the dress lookup');
  assert.deepEqual(seen, ['bg05a']);
  const show = state.calls.find((c) => c[0] === 'showCast');
  assert.deepEqual(show[1], [{name: 'bs2_rk0101', costume: '03'}]);
  assert.equal(show[3], true);
  assert.equal(show[4].name, 'bg05a');
  assert.equal(state.stagedBackground, undefined, 'backdrop consumed by publish');
});

test('scene-runner: castPlacements returns undefined without anchors or the formation command', async () => {
  const state = makeState();
  assert.equal(await siglusCastPlacements(state, ['bs2_rk0101']), undefined);
  state.castAnchors.set('k', 1);
  assert.equal(
    await siglusCastPlacements(state, ['bs2_rk0101']),
    undefined,
    'no $bs_disp_in export',
  );
  state.game.pack.commandNames = ['$bs_disp_in'];
  state.game.pack.commandScenes = [0, 0];
  state.game.pack.sceneNames = ['lib'];
  state.game.pack.scene = () => ({strings: [], commandNames: ['$$other']});
  assert.equal(
    await siglusCastPlacements(state, ['bs2_rk0101']),
    undefined,
    'no formation command',
  );
  assert.equal(named(state).length, 0);
});

test('scene-runner: castPlacements runs identify commands with pending names and reads placements', async () => {
  const state = makeState();
  state.castAnchors.set('k', 1);
  state.game.pack.commandNames = ['$bs_disp_in'];
  state.game.pack.commandScenes = [0, 0];
  state.game.pack.sceneNames = ['lib'];
  state.game.pack.scene = () => ({
    strings: [],
    commandNames: ['$$bs_wipe_ready01', '$$bs_far_decide', '$$bs_repeat_decide'],
  });
  state.stageProperties.set('$bs_name.-1.0', 'previous0');
  const duringIdentify = [];
  state.vm.callScene = async (scene, command) => {
    if (command.startsWith('$$bs_') && command !== '$$bs_wipe_ready01') {
      duringIdentify.push([
        command,
        state.stageProperties.get('$bs_name.-1.0'),
        state.stageProperties.get('$bs_exist_decide.-1.0'),
        state.stageProperties.get('$bs_size_info.-1.0'),
      ]);
    }
    if (command === '$$bs_wipe_ready01') {
      state.stageProperties.set('$bs_cha_num.-1.0', 7);
      state.stageProperties.set('$bs_posx_next.-1.0', 111);
      state.stageProperties.set('$bs_posy_next.-1.0', 222);
      state.stageProperties.set('$chara_layer_next.-1.7', 3);
    }
  };
  const placements = await siglusCastPlacements(state, ['bs1_rk0101', 'none']);
  assert.deepEqual(duringIdentify, [
    ['$$bs_far_decide', 'bs1_rk0101', -1, '1'],
    ['$$bs_repeat_decide', 'bs1_rk0101', -1, '1'],
  ]);
  assert.equal(
    state.stageProperties.get('$bs_name.-1.0'),
    'previous0',
    'pending names restored afterwards',
  );
  assert.equal(state.stageProperties.get('$bs_exist_decide.-1.1'), 0);
  assert.equal(
    state.stageProperties.get('$bs_size_info.-1.1'),
    '2',
    'default size for unprefixed slots',
  );
  assert.deepEqual(placements[0], {position: [111, 222], drawOrder: [3, 7]});
  assert.deepEqual(placements[1], {position: [0, 0], drawOrder: undefined});
});

test('scene-runner: spriteCostume records the actor, honors dress arity and defaults to 01', async () => {
  const state = makeState();
  state.game.pack.commandNames = ['$dress_control'];
  state.game.pack.commandScenes = [0, 0];
  state.game.pack.sceneNames = ['dress'];
  state.vm.commandArity = () => 2;
  const ran = [];
  state.runOriginalCommand = async (...args) => {
    ran.push(args);
    state.stageProperties.set('$bs_dress_info.-1.2', '05');
  };
  assert.equal(await siglusSpriteCostume(state, 'bs2_rk0101', 2, 1), '05');
  assert.equal(state.stageProperties.get('$bs_name_info.-1.2'), 'rk');
  assert.deepEqual(ran, [['$dress_control', [2, 1]]]);

  state.vm.commandArity = () => 1;
  ran.length = 0;
  state.stageProperties.delete('$bs_dress_info.-1.2');
  state.runOriginalCommand = async (...args) => ran.push(args);
  assert.equal(
    await siglusSpriteCostume(state, 'bs2_rk0101', 2, 1),
    '01',
    'missing dress info defaults to 01',
  );
  assert.deepEqual(ran, [['$dress_control', [2]]], 'arity-1 dress scripts receive only the slot');
});

test('scene-runner: restoreCastCostumes maps legacy $cha_dress globals only for older saves', async () => {
  const state = makeState();
  state.game.pack.propertyNames = ['other'];
  let inits = 0;
  state.runOriginalCommand = async () => inits++;
  const save = {stage: [['$foo', 1]], vm: {globals: []}};
  await siglusRestoreCastCostumes(state, save);
  assert.equal(inits, 0, 'no $cha_dress property id -> early return');

  state.game.pack.propertyNames = ['$cha_dress'];
  await siglusRestoreCastCostumes(state, {...save, stage: [['$cha_dress.0', 4]]});
  assert.equal(inits, 0, 'modern $cha_dress stage keys -> early return');

  const prefix = 0x7f000000 + '.';
  await siglusRestoreCastCostumes(state, {
    stage: [],
    vm: {
      globals: [
        [prefix + '1', 9],
        ['999.1', 3],
        [prefix + '2', -2],
      ],
    },
  });
  assert.equal(inits, 1);
  assert.equal(state.stageProperties.get('$cha_dress.1'), 9);
  assert.equal(state.stageProperties.get('$cha_dress.2'), -2);
  assert.equal(state.stageProperties.get('$cha_dress.999'), undefined);
});

// ---------------------------------------------------------------------------
// Player compatibility: prototype delegates + re-exports
// ---------------------------------------------------------------------------

test('scene-runner: player.ts delegates keep plain-object .call() compatibility', async () => {
  const player = Object.assign(Object.create(SiglusPlayer.prototype), {
    display: {messageWindow: 0, finishMessageSlide() {}},
    root: {dataset: {}},
    messageFaces: new Map([[0, new Map()]]),
    pageReadFlags: [],
    pageVoices: [],
    pages: 0,
    pendingText: true,
    scriptAutoSavePointDisabled: true,
    scriptHistoryRecordingDisabled: true,
    syscomMenus: {SAVE: [true, false], LOAD: [true, false]},
    systemOption: () => true,
    readFlags: new Map(),
    skip: false,
    skipAllowed: true,
    readSkipEnabled: false,
    tracePage() {},
    waitAtPage() {
      assert.equal(this.messageFaces.get(0).get(0), undefined);
    },
  });
  await player.pageInput(true);
  assert.equal(player.pages, 1);
  await player.pageInput(false);
  assert.equal(player.pages, 2);
  assert.equal(player.messageFaces.has(0), false);
});

test('scene-runner: moved symbols are re-exported identically from player.ts and save-restore.ts', () => {
  assert.equal(playerPageInput, siglusPageInput);
  assert.equal(playerRestoreCastCostumes, siglusRestoreCastCostumes);
  assert.equal(saveRestoreRestoreCastCostumes, siglusRestoreCastCostumes);
});
