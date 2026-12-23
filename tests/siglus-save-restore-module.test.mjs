import assert from 'node:assert/strict';
import test from 'node:test';
import {MemoryStore} from '../dist/platform/store.js';
import {serializeDrawObject} from '../dist/engines/siglus/object-events.js';
import {
  siglusCaptureSave,
  siglusFlushReadFlags,
  siglusLoadSave,
  siglusPersistGalleryFlags,
  siglusPersistOptions,
  siglusPersistPlayTime,
  siglusRestoreCastCostumes,
  siglusRestoreSave,
  siglusScheduleReadFlagsFlush,
  siglusStartPlayTime,
  siglusTotalPlayTime,
  siglusUpdateSlots,
  siglusWriteSlot,
} from '../dist/engines/siglus/save-restore.js';
import {
  siglusCaptureSave as playerCaptureSave,
  siglusPersistPlayTime as playerPersistPlayTime,
  SiglusPlayer,
} from '../dist/engines/siglus/player.js';

// Slice 17: save/restore & persistence coordinator extracted from player.ts
// into save-restore.ts. Native pins: history gate 0x65a905, unified getter
// 0x660cf0, load/reset reinit 0x6321f0 -> 0x5bb740 (see siglus-native-contracts).

const T0 = 10000;

function installLocalStorage(t) {
  const values = new Map();
  const writes = [];
  const stub = {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => {
      writes.push([key, String(value)]);
      values.set(key, String(value));
    },
    removeItem: (key) => values.delete(key),
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {value: stub, configurable: true});
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  return {values, writes, stub};
}

const liveObject = (extra = {}) =>
  serializeDrawObject({
    type: 1,
    name: 'bg.bmp',
    frames: [],
    x: 1,
    y: 2,
    z: 0,
    visible: true,
    layer: 0,
    order: 0,
    pattern: 0,
    transparency: 255,
    ...extra,
  });

/** Bare plain-object state for siglusCaptureSave (no SiglusPlayer prototype). */
function makeCaptureState(configEntries = [['MESSAGE_BACK_SAVE.CNT', '2']]) {
  const state = {
    game: {
      config: new Map(configEntries),
      saveKey: 'test-save-restore',
      appendDir: 'appd',
      appendName: 'appn',
      files: new Map(),
      pack: {propertyNames: []},
    },
    root: {dataset: {background: 'bg006_09'}},
    controller: new AbortController(),
    audio: {
      bgmCheckpoint: () => ({name: 'bgm1', loop: true, position: 5}),
      pcmCheckpoint: () => [],
      channelLevel: () => 200,
    },
    vm: {
      checkpoint: (result = 0) => ({
        frames: [{scene: 'main', line: 1, pc: result}],
        globals: [],
        ints: [],
        system: [],
      }),
    },
    display: {
      saveMessage: () => ({index: 0, text: [{text: 'hi'}], textColors: []}),
      saveGans: () => [],
      saveMovieEffects: () => [],
      saveRectangleEffects: () => [],
      saveObjectMasks: () => [],
      sceneCovered: false,
    },
    stageProperties: new Map([['k', 'v']]),
    objects: [
      new Map([
        [
          1,
          {
            type: 1,
            name: 'one',
            frames: [],
            x: 0,
            y: 0,
            z: 0,
            visible: true,
            layer: 0,
            order: 0,
            pattern: 0,
            transparency: 255,
          },
        ],
        [
          5,
          {
            type: 1,
            name: 'five',
            frames: [],
            x: 0,
            y: 0,
            z: 0,
            visible: true,
            layer: 0,
            order: 0,
            pattern: 0,
            transparency: 255,
          },
        ],
        [
          99,
          {
            type: 1,
            name: 'nosave',
            frames: [],
            x: 0,
            y: 0,
            z: 0,
            visible: true,
            layer: 0,
            order: 0,
            pattern: 0,
            transparency: 255,
          },
        ],
      ]),
      new Map(),
    ],
    noSaveObjectIds: new Set([99]),
    worldsByPage: new Map(),
    btnSelItemsByPage: new Map(),
    messageFaces: new Map(),
    messageObjects: new Map(),
    messageOpenAnimations: new Map(),
    messageCloseAnimations: new Map(),
    currentCast: ['rk'],
    currentCastCostumes: [null],
    stageEffects: new Map([
      [
        '37.0',
        {
          props: new Map([[0, 128]]),
          events: new Map([
            [
              0,
              {
                mode: 0,
                from: 0,
                target: 255,
                duration: 100,
                delay: 10,
                easing: 0,
                started: T0 - 50,
                endAt: T0 + 60,
              },
            ],
            [
              1,
              {
                mode: 1,
                from: 0,
                target: 100,
                duration: 100,
                delay: 0,
                easing: 0,
                started: T0 - 30,
                endAt: Infinity,
              },
            ],
            [
              2,
              {
                mode: 0,
                from: 0,
                target: 1,
                duration: 10,
                delay: 0,
                easing: 0,
                started: T0 - 500,
                endAt: T0 - 490,
              },
            ],
          ]),
        },
      ],
    ]),
    maskEvents: new Map([
      [
        '3.x',
        {
          mode: 0,
          from: 0,
          target: 10,
          duration: 100,
          delay: 0,
          easing: 0,
          started: T0 - 40,
          endAt: T0 + 60,
        },
      ],
    ]),
    excallFlags: new Map([[3, 1]]),
    pcmEvents: new Map([
      [
        1,
        {
          config: {
            mode: 'loop',
            pcmchNo: 2,
            entries: [{file: 'a', minTime: 1, maxTime: 2, probability: 1}],
            options: {volumeType: 3},
          },
          cancel() {},
        },
      ],
    ]),
    namaeValues: new Map(),
    namaeIds: new Map(),
    messageFilterFiles: new Map(),
    messageFrameFiles: new Map(),
    messageButtonOffsets: new Map(),
    mwndWindowOverrides: new Map([[1, {pos: [10, 20], layer: 3}]]),
    messagePointerAction: undefined,
    speed: -1,
    saveTitle: 'My Title',
    systemMenuEnabled: true,
    messageButtonsEnabled: true,
    disabledMessageButtons: new Set(),
    skipAllowed: true,
    skipUnreadOverride: undefined,
    scriptMessageAnimationsDisabled: false,
    localExtraSwitches: new Map(),
    localExtraSwitchEnable: new Map(),
    localExtraSwitchExist: new Map(),
    localExtraModeValues: new Map(),
    localExtraModeEnable: new Map(),
    localExtraModeExist: new Map(),
    scriptMsgBackDisabled: false,
    scriptHistoryRecordingDisabled: false,
    scriptAutoSavePointDisabled: false,
    shortcutDisabled: false,
    scriptHideMwndDisabled: false,
    mwndBtnTouchEnabled: true,
    endMsgByKeyDisabled: false,
    scriptMessageNowait: false,
    joypadModeOverride: -1,
    scriptFlag96: false,
    mouseCursorNo: 0,
    scriptFont: undefined,
    scriptFlag30: false,
    backButtonGroups: new Map(),
    systemSkipDisabled: false,
    quakeStopped: false,
    cgTableDisabled: false,
    scriptKoeDontStopOn: false,
    scriptKoeDontStopOff: false,
    scriptBgmFade: false,
    scriptMsgBackDispOff: false,
    scriptFlag68: false,
    scriptFlag69: false,
    scriptFlag70: false,
    scriptMouseCursorHideOnoff: -1,
    scriptMouseCursorHideTime: -1,
    scriptMouseCursorForceHidden: false,
    lastKoeNo: -1,
    lastKoeChar: -1,
    syscomMenus: undefined,
    backlog: [],
    historyNext: true,
    historyPoints: new WeakMap(),
    msgbackCurrentPoint: undefined,
    frameActions: new Map([
      [
        '37.0.0',
        {
          path: [37, 0, 0],
          scene: 'main',
          command: 'cb',
          args: [],
          endTime: 100,
          realTime: false,
          started: T0 - 200,
          modalFront: false,
        },
      ],
      [
        '65.0',
        {
          path: [65, 0],
          scene: 'sys',
          command: 'x',
          args: [],
          endTime: 10,
          realTime: true,
          started: T0 - 10,
          modalFront: false,
        },
      ],
      [
        'modal:1',
        {
          path: [38, 0],
          scene: 'main',
          command: 'm',
          args: [],
          endTime: 5,
          realTime: false,
          started: T0 - 10,
          modalFront: true,
        },
      ],
    ]),
    frameActionCounters: new Map([
      ['37.0.0', {start: T0 - 150, from: 5, range: {to: 100, duration: 1000, loop: true}}],
    ]),
  };
  const mk = (name) => ({name: 'A', text: [{text: name}], voices: []});
  const [e1, e2, e3] = [mk('e1'), mk('e2'), mk('e3')];
  state.backlog = [e1, e2, e3];
  const p2 = {id: 'p2'};
  const p3 = {id: 'p3'};
  state.historyPoints.set(e2, p2);
  state.historyPoints.set(e3, p3);
  state.msgbackCurrentPoint = p3;
  state._points = {p2, p3};
  return state;
}

test('save-restore: captureSave history gate, speed mapping and object gates (0x65a905, loops 0x600cc9)', (t) => {
  t.mock.method(performance, 'now', () => T0);
  const state = makeCaptureState([
    ['MESSAGE_BACK_SAVE.CNT', '2'],
    ['OBJECT.005.SAVE', '0'],
  ]);

  const withHistory = siglusCaptureSave(state, true, true, 7);
  assert.equal(withHistory.version, 1);
  assert.equal(withHistory.vm.frames[0].pc, 7, 'commandResult reaches vm.checkpoint');
  assert.equal(withHistory.waitsForInput, true);
  assert.deepEqual(
    withHistory.history.map((h) => h.text[0].text),
    ['e2', 'e3'],
    'last MESSAGE_BACK_SAVE.CNT rows',
  );
  assert.deepEqual(withHistory.historyPoints, [
    [0, state._points.p2],
    [1, state._points.p3],
  ]);
  assert.equal(withHistory.historyCurrentIndex, 1, 'current point re-indexed inside the slice');
  assert.equal(withHistory.historyNext, true);
  assert.equal(withHistory.speed, 0, 'speed -1 serializes as 0');
  assert.equal(withHistory.controls.messageSpeedOverride, undefined);
  assert.deepEqual(
    withHistory.stageObjects[0].map(([id]) => id),
    [1],
    'noSaveObjectIds (99) and OBJECT.nnn.SAVE=0 (5) objects are excluded',
  );
  assert.deepEqual(
    withHistory.frameActions.map((a) => a.path),
    [[37, 0, 0]],
    'EXCALL and modal frame actions excluded',
  );
  assert.equal(withHistory.frameActions[0].elapsed, 200);
  assert.equal(withHistory.frameActions[0].counter.start, -150);
  assert.deepEqual(
    withHistory.stageEffectEvents,
    [
      [
        '37.0',
        [
          [0, {mode: 0, from: 0, target: 255, duration: 100, delay: 10, easing: 0, elapsed: 50}],
          [1, {mode: 1, from: 0, target: 100, duration: 100, delay: 0, easing: 0, elapsed: 30}],
        ],
      ],
    ],
    'expired mode-0 effect events drop out; running and perpetual events keep elapsed',
  );
  assert.deepEqual(withHistory.maskEvents, [
    ['3.x', {mode: 0, from: 0, target: 10, duration: 100, delay: 0, easing: 0, elapsed: 40}],
  ]);

  const withoutHistory = siglusCaptureSave(state, false, false);
  assert.equal(withoutHistory.waitsForInput, false);
  assert.equal(withoutHistory.history, undefined, 'includeHistory=false drops history');
  assert.equal(
    withoutHistory.historyPoints,
    undefined,
    'historyPoints stay undefined without history (0x65a905 gate)',
  );
  assert.equal(withoutHistory.historyCurrentIndex, undefined);

  state.speed = 42;
  const fast = siglusCaptureSave(state);
  assert.equal(fast.speed, 42);
  assert.equal(fast.controls.messageSpeedOverride, 42);
});

/** Bare plain-object state for siglusRestoreSave with recording collaborators. */
function makeRestoreState() {
  const calls = {
    setBackground: [],
    show: 0,
    loadMessage: [],
    closeMessage: 0,
    restoreMessageTextColors: [],
    repPosition: [],
    setMessageSlide: [],
    pcmSeq: [],
    pcmRand: [],
    pcmCancelled: false,
    cast: [],
    maskEvents: [],
    levels: [],
    restoreBgm: undefined,
    released: false,
    screenEffects: false,
    sound: undefined,
    costumes: false,
    finishWipe: false,
  };
  const state = {
    game: {
      config: new Map(),
      saveKey: 'test-save-restore',
      appendDir: 'appd',
      appendName: 'appn',
      files: new Map(),
      pack: {propertyNames: []},
    },
    root: {dataset: {}},
    controller: new AbortController(),
    audio: {
      resetPlayback() {},
      restoreBgm: async (music, level) => {
        calls.restoreBgm = [music, level];
      },
      setChannelLevel: (c, v) => calls.levels.push([c, v]),
      restorePcm: async () => {},
      setScriptBgmFade() {},
    },
    vm: {
      checkpoint: () => ({
        frames: [{scene: 'main', line: 9, pc: 0}],
        globals: [],
        ints: [],
        system: [],
      }),
      callScene: async () => {},
    },
    display: {
      stage: {style: {}},
      clearPreloadedMovie() {},
      clearEdits() {},
      syncObjectButtonGroups() {},
      setScenePaused() {},
      setMessageDisplayed() {},
      clearMessageFilterFiles() {},
      setMessageFilterFile: async () => {},
      clearMessageFrameFiles() {},
      setMessageFrameFile: async () => {},
      offsetMessageButton() {},
      restoreObjectMasks: async () => {},
      setObjectMaskEvent: (slot, axis, ev) => calls.maskEvents.push([slot, axis, ev?.mode]),
      finishWipe() {
        calls.finishWipe = true;
      },
      endEffect() {},
      setBackground: async (name) => {
        calls.setBackground.push(name);
      },
      show: async () => {
        calls.show++;
      },
      loadStageEffects: async () => {},
      loadMessage: async (message) => {
        calls.loadMessage.push(message);
      },
      showMessageFaces: async () => {},
      closeMessage() {
        calls.closeMessage++;
      },
      restoreMessageTextColors: (colors) => calls.restoreMessageTextColors.push(colors),
      repPosition: (...args) => calls.repPosition.push(args),
      setMessageSlide: (v) => calls.setMessageSlide.push(v),
    },
    releaseSystemObjects: async () => {
      calls.released = true;
    },
    cast: async (names, fade, costumes) => {
      calls.cast.push([names, fade, costumes]);
    },
    renderObjects: async () => {},
    renderMessageObjects: async () => {},
    waitAtPage: async () => {},
    tracePage() {},
    applyScreenEffects() {
      calls.screenEffects = true;
    },
    spriteCostume: async () => 'costume1',
    playSystemSound: async (id) => {
      calls.sound = id;
    },
    deserializeDrawObject: async (saved) => ({restored: saved.name}),
    restoreCastCostumes: async () => {
      calls.costumes = true;
    },
    startPcmEventSequence(slot, pcmchNo, entries, options, loop) {
      calls.pcmSeq.push([slot, pcmchNo, entries, options, loop]);
    },
    startPcmEventRandom(slot, pcmchNo, entries, options) {
      calls.pcmRand.push([slot, pcmchNo, entries, options]);
    },
    objects: [new Map(), new Map()],
    messageObjects: new Map(),
    messageFaces: new Map(),
    messageButtonOffsets: new Map(),
    messageOpenAnimations: new Map(),
    messageCloseAnimations: new Map(),
    mwndWindowOverrides: new Map(),
    stageEffects: new Map(),
    maskEvents: new Map(),
    selectionSaves: [{}],
    stagedSelectionSave: {},
    excallFlags: new Map(),
    excallFlagSize: 1000,
    pageReadFlags: [],
    pageVoices: [],
    readFlags: new Map(),
    sceneCounters: new Map([[1, {}]]),
    worldsByPage: new Map(),
    btnSelItemsByPage: new Map(),
    currentCast: [],
    currentCastCostumes: [],
    noSaveObjectIds: new Set(),
    backlog: [],
    historyNext: false,
    historyPoints: new WeakMap(),
    msgbackCurrentPoint: undefined,
    activeGroups: new Set([9]),
    cancelGroups: new Set([9]),
    groupCancelSe: new Map([[9, 1]]),
    decisions: new Map([[9, 1]]),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    pendingButtonCalls: [{scene: 'main', command: 'x'}],
    frameActions: new Map(),
    frameActionCounters: new Map(),
    pcmEvents: new Map([
      [
        1,
        {
          cancel() {
            calls.pcmCancelled = true;
          },
        },
      ],
    ]),
    namaeValues: new Map(),
    namaeIds: new Map(),
    messageFilterFiles: new Map(),
    messageFrameFiles: new Map(),
    messagePointerAction: undefined,
    messagePointerChanged: true,
    systemMenuEnabled: true,
    messageButtonsEnabled: true,
    disabledMessageButtons: new Set(),
    skip: true,
    skipAllowed: true,
    skipUnreadOverride: undefined,
    readSkipEnabled: true,
    autoSkipEnabled: true,
    autoEnabled: true,
    joypadModeOverride: -1,
    backButtonGroups: new Map(),
    lastKoeNo: -1,
    lastKoeChar: -1,
    quakeStopped: false,
    systemSkipDisabled: false,
    cgTableDisabled: false,
    scriptKoeDontStopOn: false,
    scriptKoeDontStopOff: false,
    scriptBgmFade: false,
    scriptMsgBackDispOff: false,
    scriptFlag96: false,
    scriptFlag30: false,
    scriptFlag68: false,
    scriptFlag69: false,
    scriptFlag70: false,
    scriptMouseCursorHideOnoff: -1,
    scriptMouseCursorHideTime: -1,
    scriptMouseCursorForceHidden: false,
    mouseCursorNo: 0,
    scriptFont: undefined,
    scriptMessageAnimationsDisabled: false,
    scriptMsgBackDisabled: false,
    scriptHistoryRecordingDisabled: false,
    scriptAutoSavePointDisabled: false,
    shortcutDisabled: false,
    scriptHideMwndDisabled: false,
    mwndBtnTouchEnabled: true,
    endMsgByKeyDisabled: false,
    scriptMessageNowait: false,
    syscomMenus: undefined,
    localExtraSwitches: new Map(),
    localExtraSwitchEnable: new Map(),
    localExtraSwitchExist: new Map(),
    localExtraModeValues: new Map(),
    localExtraModeEnable: new Map(),
    localExtraModeExist: new Map(),
    skipTriggerArmed: true,
    skipTriggerFired: true,
    msgAsyncMode: true,
    msgAsyncModeOnce: true,
    scriptAutoMode: true,
    scriptAutoModeMojiWait: 5,
    scriptAutoModeMinWait: 6,
    scriptMwndOpenAnimeForce: true,
    keyWaitDisabled: true,
    pageAlreadyRead: true,
    pageCharacters: 99,
    revealWholePage: true,
    messageObjectsDirty: false,
    objectsDirty: true,
    objectMoves: new Set(),
    pendingText: true,
    pendingLoadSound: false,
    pendingLoadWipe: false,
    pendingWipe: Promise.resolve(),
    pendingBackground: {},
    stagedBackground: {},
    timeStopped: true,
    userMessageHidden: true,
    messageHidden: true,
    speed: 0,
    pages: 3,
    savePoint: undefined,
    saveTitle: '',
    stageProperties: new Map(),
    voiceAutoWaitBypassWindow: undefined,
  };
  return {state, calls};
}

function restoreSaveFixture(overrides = {}) {
  const row1 = {name: 'A', text: [{text: 'r1'}], voices: []};
  const row2 = {name: 'B', text: [{text: 'r2'}], voices: []};
  const point = {id: 'point'};
  const save = {
    version: 1,
    vm: {frames: [{scene: 'main', line: 1, pc: 0}], globals: [], ints: [], system: []},
    stage: [['$k', 3]],
    message: {
      index: 0,
      text: [{text: 'hello'}],
      textColors: ['red'],
      position: [5, 6],
      slideTime: 99,
    },
    cast: ['rk'],
    castCostumes: ['c1'],
    speed: 7,
    title: 'T',
    waitsForInput: false,
    history: [row1, row2],
    historyPoints: [[1, point]],
    historyCurrentIndex: 1,
    historyNext: true,
    controls: {
      systemMenu: false,
      messageButtons: false,
      disabledButtons: [4],
      controlSkip: false,
      skipUnread: true,
      messageSpeedOverride: 42,
      joypadModeOverride: 2,
      scriptFlag96: true,
      mouseCursorNo: 5,
      localExtraSwitches: [[1, 1]],
      systemSkipDisabled: true,
      quakeStopped: true,
      lastKoeNo: 12,
      lastKoeChar: 3,
      hideMwndEnabled: true,
      mwndBtnTouchEnabled: false,
      backButtonGroups: [[5, true]],
      scriptFont: {name: 'F', bold: true},
    },
    excallFlags: [[3, 1]],
    namaeValues: [[1, 'n1']],
    messageFilterFiles: [[0, 'f.svg']],
    messageFrameFiles: [[0, 'w.png']],
    messageButtonOffsets: [['0.1.54', [5, -2]]],
    objectMasks: [[1, {name: 'm', x: 1, y: 2}]],
    pcmEvents: [
      [
        2,
        {
          mode: 'loop',
          pcmchNo: 3,
          entries: [{file: 'a', minTime: 1, maxTime: 2, probability: 1}],
          options: {volumeType: 1},
        },
      ],
      [3, {mode: 'random', pcmchNo: 1, entries: [], options: {}}],
    ],
    frameActions: [
      {
        path: [37, 0],
        scene: 'main',
        command: 'cb',
        args: [1],
        endTime: 100,
        realTime: false,
        elapsed: 200,
        counter: {
          start: -150,
          from: 5,
          pausedAt: -100,
          range: {to: 100, duration: 1000, loop: true},
        },
      },
    ],
    maskEvents: [
      ['3.x', {mode: 0, from: 0, target: 10, duration: 100, delay: 5, easing: 0, elapsed: 40}],
      ['3.y', {mode: 1, from: 0, target: 10, duration: 100, delay: 0, easing: 0, elapsed: 10}],
    ],
    stageEffects: [['37.0', [[0, 128]]]],
    stageEffectEvents: [
      [
        '37.0',
        [[0, {mode: 0, from: 0, target: 255, duration: 100, delay: 0, easing: 0, elapsed: 30}]],
      ],
    ],
    worlds: [
      [
        5,
        [
          {
            values: [1],
            extra234: 1,
            flags: [true],
            intEvents: [
              ['a', {mode: 0, from: 0, target: 9, duration: 100, delay: 5, easing: 0, elapsed: 20}],
              ['b', {mode: 1, from: 0, target: 9, duration: 100, delay: 0, easing: 0, elapsed: 0}],
            ],
          },
        ],
      ],
    ],
    stageObjects: [[[1, liveObject()]], []],
    messageFaces: [],
    messageObjects: [],
    messageOpenAnimations: [],
    messageCloseAnimations: [],
    bgmPlayback: {name: 'bgm1', loop: true},
    bgmLevel: 180,
    voiceLevel: 190,
    seLevel: 170,
    pcmPlayback: [],
    mwndWindowOverrides: [[2, {pos: [1, 2], layer: 3}]],
    messagePointerAction: {channel: 0, scene: 's', command: 'c'},
    ...overrides,
  };
  return {save, row1, row2, point};
}

test('save-restore: restoreSave reinstates controls, clocks and casts (0x6321f0 -> 0x5bb740)', async (t) => {
  t.mock.method(performance, 'now', () => T0);
  const {state, calls} = makeRestoreState();
  const {save, row1, row2, point} = restoreSaveFixture();
  state.historyCapacity = () => 10;

  await siglusRestoreSave(state, save);

  assert.equal(calls.released, true, 'EXCALL/modal reinit runs first (0x6321f0)');
  assert.equal(calls.costumes, true, 'own restoreCastCostumes stub honored');
  assert.equal(state.selectionSaves.length, 0);
  assert.equal(state.skip, false);
  assert.equal(state.readSkipEnabled, false);
  assert.equal(state.autoEnabled, false);
  assert.equal(state.systemMenuEnabled, false);
  assert.equal(state.messageButtonsEnabled, false);
  assert.deepEqual([...state.disabledMessageButtons], [4]);
  assert.equal(state.skipAllowed, false);
  assert.equal(state.speed, 42, 'messageSpeedOverride wins over the raw speed field');
  assert.equal(state.joypadModeOverride, 2);
  assert.equal(state.scriptFlag96, true);
  assert.equal(state.mouseCursorNo, 5);
  assert.equal(state.lastKoeNo, 12);
  assert.equal(state.lastKoeChar, 3);
  assert.equal(state.scriptHideMwndDisabled, false);
  assert.equal(state.mwndBtnTouchEnabled, false);
  assert.deepEqual(state.scriptFont, {name: 'F', bold: true});
  assert.equal(state.backButtonGroups.get(5), true);
  assert.deepEqual([...state.backlog], [row1, row2]);
  assert.equal(state.historyNext, true);
  assert.equal(state.msgbackCurrentPoint, point, 'historyCurrentIndex pins the current point');
  assert.deepEqual([...state.excallFlags], [[3, 1]]);
  assert.equal(state.excallFlagSize, undefined);
  assert.deepEqual(state.stageProperties.get('$k'), 3);
  // World int events: mode 0 expires, perpetual modes keep Infinity (0x5d3d40).
  const worldEvents = state.worldsByPage.get(5)[0].intEvents;
  assert.equal(worldEvents.get('a').endAt, worldEvents.get('a').started + 105);
  assert.equal(worldEvents.get('b').endAt, Infinity);
  // Frame actions restart from the saved elapsed, counters re-based.
  const action = state.frameActions.get('37.0');
  assert.equal(action.started, T0 - 200);
  assert.equal(action.modalFront, false);
  const counter = state.frameActionCounters.get('37.0');
  assert.equal(counter.start, T0 - 150);
  assert.equal(counter.pausedAt, T0 - 100);
  assert.equal(state.pendingButtonCalls.length, 0);
  assert.deepEqual(state.messagePointerAction, {channel: 0, scene: 's', command: 'c'});
  const maskX = state.maskEvents.get('3.x');
  assert.equal(maskX.endAt, maskX.started + 105);
  assert.equal(state.maskEvents.get('3.y').endAt, Infinity);
  assert.deepEqual(calls.maskEvents, [
    [3, 'x', 0],
    [3, 'y', 1],
  ]);
  const effect = state.stageEffects.get('37.0');
  assert.equal(effect.props.get(0), 128);
  assert.equal(effect.events.get(0).endAt, effect.events.get(0).started + 100);
  assert.equal(calls.screenEffects, true);
  assert.equal(calls.finishWipe, true);
  assert.deepEqual(
    state.objects[0].get(1),
    {restored: 'bg.bmp'},
    'own deserializeDrawObject stub honored',
  );
  assert.equal(
    state.objectsDirty,
    false,
    'show branch clears the dirty flag set by invalidateMainObjects',
  );
  assert.equal(calls.pcmCancelled, true);
  assert.deepEqual(calls.pcmSeq, [
    [2, 3, [{file: 'a', minTime: 1, maxTime: 2, probability: 1}], {volumeType: 1}, true],
  ]);
  assert.equal(calls.pcmRand.length, 1);
  assert.equal(calls.pcmRand[0][0], 3);
  assert.deepEqual(calls.cast, [[['rk'], -1, ['c1']]]);
  assert.deepEqual(calls.restoreBgm, [{name: 'bgm1', loop: true}, 180]);
  assert.deepEqual(calls.levels, [
    ['voice', 190],
    ['se', 170],
  ]);
  assert.equal(
    calls.show,
    1,
    'no saved background: restored stage objects go through display.show',
  );
  assert.equal(calls.closeMessage, 1, 'waitsForInput=false closes the message');
  assert.deepEqual(calls.restoreMessageTextColors, [['red']]);
  assert.deepEqual(calls.repPosition, [[5, 6]]);
  assert.deepEqual(calls.setMessageSlide, [99]);
  assert.equal(state.pendingText, false);
  assert.equal(state.saveTitle, 'T');
  assert.equal(
    state.savePoint.vm.frames[0].line,
    9,
    'savePoint refreshed from the restored VM checkpoint',
  );
});

test('save-restore: restoreSave waitsForInput path loads the message with the face costume', async (t) => {
  t.mock.method(performance, 'now', () => T0);
  const {state, calls} = makeRestoreState();
  const {save} = restoreSaveFixture({
    waitsForInput: true,
    background: 'bg2',
    message: {
      index: 0,
      text: [{text: 'ab\ncd'}],
      face: 'rkface',
      textColors: [],
      position: [0, 0],
      slideTime: 0,
    },
  });
  state.historyCapacity = () => 10;
  await siglusRestoreSave(state, save);
  assert.deepEqual(calls.setBackground, ['bg2']);
  assert.equal(calls.loadMessage.length, 1);
  assert.equal(
    calls.loadMessage[0].faceCostume,
    'costume1',
    'spriteCostume resolves the missing face costume',
  );
  assert.equal(state.pageCharacters, 4, 'newlines stripped from the restored page text');
  assert.equal(state.pageAlreadyRead, true, 'no messagePause: page counts as read');
  assert.equal(
    state.pendingText,
    false,
    'no messagePause: pendingText clears after the restored wait',
  );
  assert.equal(state.pages, 4, 'page counter advances on the restored wait');
});

test('save-restore: legacy syscom menu fields rebuild syscomMenus via the flags fallback', async (t) => {
  t.mock.method(performance, 'now', () => T0);
  const {state} = makeRestoreState();
  const {save} = restoreSaveFixture({
    controls: {
      systemMenu: true,
      messageButtons: true,
      disabledButtons: [],
      controlSkip: true,
      hideMwndEnabled: false,
      save: true,
      selectionReturnFlags: [true, false],
      returnMenu: [true, true],
    },
  });
  state.historyCapacity = () => 10;
  await siglusRestoreSave(state, save);
  assert.deepEqual(
    state.syscomMenus.HIDE_MWND,
    [true, false],
    'exists from config default, enabled from legacy field',
  );
  assert.deepEqual(state.syscomMenus.SAVE, [true, true]);
  assert.deepEqual(
    state.syscomMenus.RETURN_SEL,
    [false, true],
    'legacy [enabled, exists] flips to [exists, enabled]',
  );
  assert.deepEqual(state.syscomMenus.RETURN_MENU, [true, true]);
});

test('save-restore: loadSave queues the restore through vm.requestLoad (load leaf 0x66be60)', async (t) => {
  t.mock.method(performance, 'now', () => T0);
  const {state} = makeRestoreState();
  state.historyCapacity = () => 10;
  const {save} = restoreSaveFixture();
  let captured;
  state.vm.requestLoad = (checkpoint, beforeResume) => {
    captured = [checkpoint, beforeResume];
    return 'queued';
  };
  assert.equal(siglusLoadSave(state, save), 'queued');
  assert.equal(captured[0], save.vm);
  await captured[1]();
  assert.equal(state.saveTitle, 'T', 'queued callback runs the restore');

  // An own restoreSave stub is honored over the leaf.
  const seen = [];
  state.restoreSave = async (s) => seen.push(s);
  siglusLoadSave(state, save);
  await captured[1]();
  assert.deepEqual(seen, [save]);
});

test('save-restore: updateSlots publishes only after the store commit; end saves use end-saves: keys (0x660cf0)', async () => {
  const store = new MemoryStore();
  const state = {saveStore: store, saves: new Map(), quickSaves: new Map(), endSaves: new Map()};
  const endSave = {version: 1, title: 'E'};
  await siglusWriteSlot(state, state.endSaves, 0, endSave);
  let snapshot = await store.snapshot();
  assert.deepEqual(JSON.parse(new TextDecoder().decode(snapshot.get('end-saves:0'))), endSave);
  assert.equal(snapshot.has('saves:0'), false, 'end record must not alias the ordinary slot');
  assert.equal(state.endSaves.get(0), endSave);

  const replacement = {version: 1, title: 'E2'};
  state.saveStore = {
    update: async () => {
      throw new Error('transaction aborted');
    },
  };
  await assert.rejects(
    siglusUpdateSlots(state, [[state.endSaves, 0, replacement]]),
    /transaction aborted/,
  );
  assert.equal(state.endSaves.get(0), endSave, 'failed commit leaves the in-memory slot intact');

  state.saveStore = store;
  await siglusUpdateSlots(state, [[state.endSaves, 0, undefined]]);
  snapshot = await store.snapshot();
  assert.equal(snapshot.has('end-saves:0'), false, 'undefined change deletes the stored record');
  assert.equal(state.endSaves.has(0), false);
});

test('save-restore: play time starts from the stored record and wraps as int64', (t) => {
  t.mock.method(performance, 'now', () => 1005);
  const {values} = installLocalStorage(t);
  const state = {game: {saveKey: 'pt'}, playTimeBase: 0n, playTimeStartedAt: undefined};

  values.set('pt:play-time', '-5');
  assert.equal(siglusStartPlayTime(state), 1005);
  assert.equal(state.playTimeBase, -5n);
  assert.equal(siglusTotalPlayTime(state), -5n, 'zero elapsed at the start instant');

  values.clear();
  const fresh = {game: {saveKey: 'pt'}, playTimeBase: 99n, playTimeStartedAt: undefined};
  values.set('pt:play-time', 'not-a-number');
  siglusStartPlayTime(fresh);
  assert.equal(fresh.playTimeBase, 0n, 'malformed stored play time resets to zero');

  const overflow = {
    game: {saveKey: 'pt'},
    playTimeBase: 9223372036854775807n,
    playTimeStartedAt: 1000,
  };
  assert.equal(
    siglusTotalPlayTime(overflow),
    -9223372036854775804n,
    'INT64_MAX + 5 wraps negative',
  );
  siglusPersistPlayTime(overflow);
  assert.equal(values.get('pt:play-time'), '-9223372036854775804');
  siglusPersistPlayTime({game: {saveKey: 'pt'}, playTimeBase: 1n, playTimeStartedAt: undefined});
  assert.equal(
    values.get('pt:play-time'),
    '-9223372036854775804',
    'unstarted clocks never persist',
  );
});

test('save-restore: persistOptions and persistGalleryFlags write their localStorage records', (t) => {
  const {values} = installLocalStorage(t);
  const state = {
    game: {saveKey: 'opt'},
    options: new Map([['SLEEP_ONOFF', true]]),
    globalExtraSwitches: new Map([[1, true]]),
    messageFont: {name: 'F', bold: true, shadow: false, showProportional: true},
    screenSettings: {fullscreen: true, width: 800},
    moviePlayer: 'mpv',
    playback: {voiceDuckEnabled: true},
    joypad: {settings: {pad: 1}},
    filterColor: [1, 2, 3, 4],
    voiceSpeedSwitches: [true, false, true],
    voiceSpeedRate: 120,
    galleryFlags: new Map([[1, 5]]),
  };
  siglusPersistOptions(state);
  const options = JSON.parse(values.get('opt:options'));
  assert.equal(options.SLEEP_ONOFF, true);
  assert.deepEqual(options.globalExtraSwitches, {1: true});
  assert.equal(options.font, 'F');
  assert.equal(options.fontBold, true);
  assert.equal(options.fullscreen, true);
  assert.equal(options.moviePlayer, 'mpv');
  assert.deepEqual(options.joypad, {pad: 1});
  assert.deepEqual(options.filter, [1, 2, 3, 4]);
  assert.equal(options.voiceSpeedRate, 120);

  siglusPersistGalleryFlags(state);
  assert.deepEqual(JSON.parse(values.get('opt:gallery')), [[1, 5]]);
});

test('save-restore: read-flag flush debounces 1500 ms and writes the :read record once', (t) => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {values, writes} = installLocalStorage(t);
  const state = {
    game: {saveKey: 'rf'},
    readFlags: new Map([['scene1', new Set([3, 4])]]),
    readFlagsDirty: false,
    readFlagsTimer: undefined,
  };
  siglusScheduleReadFlagsFlush(state);
  siglusScheduleReadFlagsFlush(state);
  assert.equal(state.readFlagsDirty, true);
  t.mock.timers.tick(1499);
  assert.equal(values.has('rf:read'), false, 'no write before the debounce window closes');
  t.mock.timers.tick(1);
  assert.deepEqual(JSON.parse(values.get('rf:read')), [['scene1', [3, 4]]]);
  assert.equal(state.readFlagsTimer, undefined);
  assert.equal(state.readFlagsDirty, false);

  siglusFlushReadFlags(state);
  assert.equal(writes.filter(([k]) => k === 'rf:read').length, 1, 'clean flush writes nothing');

  state.readFlags.set('scene2', new Set([1]));
  siglusScheduleReadFlagsFlush(state);
  siglusFlushReadFlags(state);
  assert.equal(
    writes.filter(([k]) => k === 'rf:read').length,
    2,
    'explicit flush writes immediately',
  );
  t.mock.timers.tick(5000);
  assert.equal(
    writes.filter(([k]) => k === 'rf:read').length,
    2,
    'cleared timer never fires a second write',
  );
  t.mock.timers.reset();
});

test('save-restore: restoreCastCostumes maps legacy $cha_dress globals and honors early returns', async () => {
  const calls = [];
  const dressId = 1;
  const prefix = (0x7f000000 | dressId) + '.';
  const state = {
    game: {config: new Map(), saveKey: 'x', pack: {propertyNames: ['$foo', '$cha_dress']}},
    stageProperties: new Map(),
    runOriginalCommand: async (name) => calls.push(name),
  };
  const save = {
    stage: [],
    vm: {
      globals: [
        [prefix + '0', 5],
        [prefix + '2', 'x'],
        ['other.0', 1],
      ],
    },
  };
  await siglusRestoreCastCostumes(state, save);
  assert.deepEqual(calls, ['$bs_dress_init']);
  assert.equal(state.stageProperties.get('$cha_dress.0'), 5);
  assert.equal(state.stageProperties.get('$cha_dress.2'), 'x');
  assert.equal(state.stageProperties.size, 2);

  calls.length = 0;
  await siglusRestoreCastCostumes(state, {...save, stage: [['$cha_dress.1', 2]]});
  assert.deepEqual(
    calls,
    [],
    'saves already carrying $cha_dress stage properties skip the initializer',
  );
});

test('save-restore: player re-exports and prototype .call() compatibility', async (t) => {
  t.mock.method(performance, 'now', () => T0);
  assert.equal(playerCaptureSave, siglusCaptureSave, 'player re-exports the save-restore leaf');
  assert.equal(playerPersistPlayTime, siglusPersistPlayTime);

  const bare = makeCaptureState();
  const captured = SiglusPlayer.prototype.captureSave.call(bare, true, false);
  assert.equal(captured.version, 1);
  assert.equal(captured.history, undefined);

  const {values} = installLocalStorage(t);
  const clock = {game: {saveKey: 'pt2'}, playTimeBase: 40n, playTimeStartedAt: 1000};
  SiglusPlayer.prototype.persistPlayTime.call(clock);
  assert.equal(values.get('pt2:play-time'), '9040', 'BigInt 40 + (10000-1000)');

  const flags = {
    game: {saveKey: 'rf2'},
    readFlags: new Map([['s', new Set([1])]]),
    readFlagsDirty: true,
    readFlagsTimer: undefined,
  };
  SiglusPlayer.prototype.flushReadFlags.call(flags);
  assert.deepEqual(JSON.parse(values.get('rf2:read')), [['s', [1]]]);

  const {state} = makeRestoreState();
  state.historyCapacity = () => 10;
  const {save} = restoreSaveFixture();
  await SiglusPlayer.prototype.restoreSave.call(state, save);
  assert.equal(
    state.saveTitle,
    'T',
    'prototype restoreSave delegates with the bare receiver as state',
  );
});

test('the restored voice can be replayed until advance and only survives a continuation', async () => {
  for (const continuation of [false, true]) {
    const {state} = makeRestoreState();
    const {save} = restoreSaveFixture({
      waitsForInput: true,
      messagePause: continuation ? {readFlags: [], voices: []} : undefined,
    });
    const observed = [];
    state.waitAtPage = async () => observed.push([state.lastKoeNo, state.lastKoeChar]);
    state.historyCapacity = () => 10;
    await siglusRestoreSave(state, save);
    assert.deepEqual(observed, [[12, 3]]);
    assert.deepEqual([state.lastKoeNo, state.lastKoeChar], continuation ? [12, 3] : [-1, -1]);
    assert.equal(state.pendingText, continuation);
  }
});

test('scripted frame selection and staged MWND sprites survive a JSON save and clear on legacy load', async () => {
  const capture = makeCaptureState();
  const waku = [0, 11];
  capture.mwndWindowOverrides.set(0, {waku});
  capture.backMessageObjects = new Map([[0, new Map([[3, liveObject({name: 'incoming'})]])]]);
  const snapshot = siglusCaptureSave(capture, false, false);
  waku[1] = 1;
  const {backMessageObjects, mwndWindowOverrides} = JSON.parse(JSON.stringify(snapshot));
  const {state} = makeRestoreState();
  const selected = [];
  state.display.messageWindow = 1;
  state.display.selectMessageWindow = (index) => {
    state.display.messageWindow = index;
    selected.push(index);
  };
  state.display.setMessageWakus = (...args) => selected.push(args);
  const {save} = restoreSaveFixture({backMessageObjects, mwndWindowOverrides});
  await siglusRestoreSave(state, save);
  assert.deepEqual(selected, [0, [0, 0, 11]]);
  assert.equal(state.backMessageObjects.get(0).get(3).restored, 'incoming');
  assert.equal(state.messageObjects.size, 0);
  await siglusRestoreSave(state, restoreSaveFixture().save);
  assert.deepEqual(selected, [0, [0, 0, 11], 0]);
  assert.equal(state.backMessageObjects.size, 0);
});
