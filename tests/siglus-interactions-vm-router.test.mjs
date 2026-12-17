import assert from 'node:assert/strict';
import test from 'node:test';
import {SiglusDisplay} from '../dist/engines/siglus/display.js';
import {SiglusJoypad} from '../dist/engines/siglus/joypad.js';
import {createSiglusMouseKeyState} from '../dist/engines/siglus/input-state.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {SiglusVm} from '../dist/engines/siglus/vm.js';
import {updateMouseCursor} from '../dist/engines/siglus/cursor-shortcuts.js';

// Multi-subsystem VM + router interaction coverage for the Lane 4
// (vm-router) high-priority ledger entries:
//   cur_call local declarations/strings/elements/scalars (root 83),
//   confirm/cancel input aggregation (86.0.5 / 86.1.5), joypad state (188),
//   pointer/cursor auto-hide (46.2), mask list set/clear (135),
//   EXCALL allocation/button groups (65.8 / 65.-1.*.1.6.-1.*.4/.10),
//   global capture/free/page/frame (80 / 81 / 115 / 96), and
//   real/frame counter wait/start (40.-1.*.8 / 40.-1.*.9).
//
// Exercises the production SiglusVm bytecode interpreter, SiglusPlayer
// command router + private helpers, SiglusDisplay input/mask delegates,
// SiglusJoypad sampler and cursor-shortcuts updater. Display IO edges that
// would touch canvas/DOM/audio devices are in-memory fixtures; every state
// transition under test runs the real engine logic.

const vmI32 = (value) => [
  value & 0xff,
  (value >>> 8) & 0xff,
  (value >>> 16) & 0xff,
  value >>> 24,
];
const vmPush = (form, value) => [0x02, ...vmI32(form), ...vmI32(value)];
const vmPushInt = (value) => vmPush(10, value);
const vmPushStr = (index) => vmPush(20, index);
const vmElm = (...segments) => [0x08, ...segments.flatMap((s) => vmPushInt(s))];

function vmEncodeArgList(forms) {
  const out = [...vmI32(forms.length)];
  for (let i = forms.length - 1; i >= 0; i--) {
    const f = forms[i];
    if (Array.isArray(f)) out.push(...vmI32(-1), ...vmEncodeArgList(f));
    else out.push(...vmI32(f));
  }
  return out;
}

function vmCmd(alId, forms, namedIds, retForm) {
  return [
    0x30,
    ...vmI32(alId),
    ...vmEncodeArgList(forms),
    ...vmI32(namedIds.length),
    ...namedIds.toReversed().flatMap(vmI32),
    ...vmI32(retForm),
  ];
}

function vmScene(name, code, strings = [], entries = [0], labels = []) {
  return {
    name,
    code: Uint8Array.from(code),
    strings,
    labels,
    entries,
    properties: [],
    commands: [],
    commandNames: [],
  };
}

function makeVm(scenesByName, sceneNames, hooks = {}) {
  const props = new Map();
  const commandPaths = [];
  const pack = {
    sceneNames,
    properties: [],
    propertyNames: [],
    commands: [],
    commandNames: [],
    commandScenes: [],
    scene: (name) => scenesByName[name],
  };
  const vm = new SiglusVm(
    pack,
    {
      command: async (command) => {
        commandPaths.push(command.path.join('.'));
        if (hooks.command) return hooks.command(command, vm, props);
        return 0;
      },
      property: (p, v) => {
        if (p[0] === 83) return undefined; // VM owns cur_call storage
        const key = p.join('.');
        if (v !== undefined) props.set(key, v);
        return props.get(key);
      },
      message: () => {},
      trace: () => {},
    },
    new AbortController().signal,
  );
  return {vm, props, commandPaths, pack};
}

function makeBuilder() {
  const code = [];
  const readInto = (slot, path, form = 10) => {
    code.push(
      ...vmElm(25, -1, slot),
      ...vmElm(...path),
      0x05,
      0x20,
      ...vmI32(13),
      ...vmI32(form),
      ...vmI32(1),
    );
  };
  const assign = (path, bytes, form) => {
    code.push(...vmElm(...path), ...bytes, 0x20, ...vmI32(13), ...vmI32(form), ...vmI32(1));
  };
  const assignInt = (path, value) => assign(path, vmPushInt(value), 10);
  const assignStr = (path, stringIndex) => assign(path, vmPushStr(stringIndex), 20);
  const execInto = (slot, path, argBytes, forms, retForm) => {
    code.push(
      ...vmElm(25, -1, slot),
      ...vmElm(...path),
      ...argBytes,
      ...vmCmd(0, forms, [], retForm),
      0x20,
      ...vmI32(13),
      ...vmI32(retForm),
      ...vmI32(1),
    );
  };
  const execVoid = (path, argBytes, forms) => {
    code.push(...vmElm(...path), ...argBytes, ...vmCmd(0, forms, [], 0));
  };
  const declSlots = (forms, sizes = {}) => {
    forms.forEach((form, index) => {
      if (form === 11 || form === 21) code.push(...vmPushInt(sizes[index] ?? 0));
      code.push(0x07, ...vmI32(form), ...vmI32(index));
    });
  };
  const out = (slot) => `25.-1.${slot}`;
  return {code, readInto, assign, assignInt, assignStr, execInto, execVoid, declSlots, out};
}

// --- VM cur_call locals/strings/elements/scalars -----------------------------

test('VM cur_call locals round-trip with string mid, set-list, element bounds and scalars (cmd:83.2097152000.3 cmd:83.2097152003.1 prop:83.2097152003.-1.* prop:83.2097152005.-1.* prop:83.2097152007.-1.* prop:83.2097152008.-1.* prop:83.2097152017 prop:83.2097152018 prop:83.2097152019)', async () => {
  const b = makeBuilder();
  // Declarations: slot 0 string scalar, slot 3 intlist (size 3),
  // slot 5 strlist (size 2), slot 7 intlist (size 3), slot 8 intlist
  // (size 2), slot 17 string scalar, slots 18/19 int scalars.
  const forms = Array.from({length: 20}, (_, index) =>
    index === 0 || index === 17
      ? 20
      : index === 3 || index === 7 || index === 8
        ? 11
        : index === 5
          ? 21
          : 10,
  );
  b.declSlots(forms, {3: 3, 5: 2, 7: 3, 8: 2});

  // Scalar defaults before any write (prop:83.2097152017/2018/2019).
  b.readInto(0, [83, 2097152017], 20);
  b.readInto(1, [83, 2097152018]);
  b.readInto(2, [83, 2097152019]);

  // Write all three scalar declarations before reading them back so a
  // path-key collision between members is observable.
  b.assignStr([83, 2097152017], 0);
  b.assignInt([83, 2097152018], 1818);
  b.assignInt([83, 2097152019], 1919);
  b.readInto(3, [83, 2097152017], 20);
  b.readInto(4, [83, 2097152018]);
  b.readInto(5, [83, 2097152019]);

  // Slot 0 string scalar through the 0x55e150 string dispatcher, member 3.
  b.assignStr([83, 2097152000], 1);
  b.execInto(6, [83, 2097152000, 3], vmPushInt(6), [10], 20);
  b.execInto(
    7,
    [83, 2097152000, 3],
    [...vmPushInt(6), ...vmPushInt(5)],
    [10, 10],
    20,
  );

  // Slot 3 intlist: set-list via member 1 (0x55d3d0), then element reads.
  b.execInto(
    8,
    [83, 2097152003, 1],
    [...vmPushInt(0), ...vmPushInt(7), ...vmPushInt(8), ...vmPushInt(9)],
    [10, 10, 10, 10],
    10,
  );
  b.readInto(9, [83, 2097152003, -1, 0]);
  b.readInto(10, [83, 2097152003, -1, 1]);
  b.readInto(11, [83, 2097152003, -1, 2]);
  // Element index == declared size 3 must be rejected by the bound leaf.
  b.assignInt([83, 2097152003, -1, 3], 99);
  b.readInto(12, [83, 2097152003, -1, 3]);

  // Slot 5 strlist: in-bounds value round-trips; out-of-bounds get reads ''.
  b.assignStr([83, 2097152005, -1, 0], 2);
  b.readInto(13, [83, 2097152005, -1, 0], 20);
  b.readInto(14, [83, 2097152005, -1, 5], 20);

  // Slot 7 intlist: in-bounds write/read and out-of-bounds drop.
  b.assignInt([83, 2097152007, -1, 0], 70);
  b.readInto(15, [83, 2097152007, -1, 0]);
  b.assignInt([83, 2097152007, -1, 3], 99);
  b.readInto(16, [83, 2097152007, -1, 3]);

  // Slot 8 intlist: size 2 rejects index 2; index 1 remains writable.
  b.assignInt([83, 2097152008, -1, 2], 88);
  b.readInto(17, [83, 2097152008, -1, 2]);
  b.assignInt([83, 2097152008, -1, 1], 81);
  b.readInto(18, [83, 2097152008, -1, 1]);
  b.code.push(0x16);

  const scene = vmScene('lane4_vm', b.code, ['seventeen', 'Hello World', 'keep']);
  const {vm, props, commandPaths} = makeVm({lane4_vm: scene}, ['lane4_vm']);
  await vm.run('lane4_vm', 0);
  const got = (slot) => props.get(b.out(slot));

  assert.equal(got(0), '', 'slot 17 string default is empty');
  assert.equal(got(1), 0, 'slot 18 int default is 0');
  assert.equal(got(2), 0, 'slot 19 int default is 0');
  assert.equal(got(3), 'seventeen', 'slot 17 round-trips independent of siblings');
  assert.equal(got(4), 1818, 'slot 18 round-trips independent of siblings');
  assert.equal(got(5), 1919, 'slot 19 round-trips independent of siblings');
  assert.equal(got(6), 'World', 'slot 0 string mid(6) returns the suffix');
  assert.equal(got(7), 'World', 'slot 0 string mid(6, 5) returns the slice');
  assert.equal(got(8), 0, 'declared slot 3 set-list returns 0');
  assert.equal(got(9), 7, 'slot 3 element 0 set by list member 1');
  assert.equal(got(10), 8, 'slot 3 element 1 set by list member 1');
  assert.equal(got(11), 9, 'slot 3 element 2 set by list member 1');
  assert.equal(got(12), 0, 'slot 3 element index 3 rejected by declared size');
  assert.equal(got(13), 'keep', 'slot 5 strlist element 0 stores a string');
  assert.equal(got(14), '', 'slot 5 OOB strlist element reads empty string');
  assert.equal(got(15), 70, 'slot 7 intlist in-bounds element reads back');
  assert.equal(got(16), 0, 'slot 7 OOB intlist element drops the write');
  assert.equal(got(17), 0, 'slot 8 OOB intlist element drops the write');
  assert.equal(got(18), 81, 'slot 8 in-bounds element reads back');
  assert.deepEqual(
    commandPaths.filter((p) => p.startsWith('83.')),
    [],
    'cur_call declarations never fall through to the host command router',
  );
});

// --- Shared real-player/display/router harness -------------------------------

function makePlayerHarness(configOverrides = {}) {
  const calls = {
    pageInput: [],
    renderObjects: 0,
    tickFrameActions: 0,
    delay: [],
    nextInput: [],
    sampleInputNow: 0,
    clearSystemObjects: 0,
    syncButtonGroups: [],
    clearExcallQuakes: 0,
    captureThumbnail: 0,
    annotate: [],
    clearFace: 0,
    selectMessageWindow: [],
    renderMessageObjects: 0,
    penOffset: [],
    selectionFinish: [],
  };
  const config = new Map([
    ['SCREEN_SIZE', '1920,1080'],
    ['MWND.CNT', '2'],
    ['MWND.000.WAKU_NO', '0'],
    ['MWND.000.WINDOW_POS', '10,20'],
    ['MWND.000.WINDOW_SIZE', '800,200'],
    ['MWND.000.MOJI_CNT', '40,5'],
    ['SAVE.CNT', '10'],
    ['SEL_SAVE.CNT', '2'],
    ['MSGBK.HISTORY_CNT', '16'],
    ['MESSAGE_BACK_SAVE.CNT', '4'],
    ['COUNTER.CNT', '2'],
    ['MASK.CNT', '4'],
    ['FLAG.CNT', '4'],
    ['GLOBAL_FLAG.CNT', '4'],
    ['CALL_FLAG.CNT', '50'],
    ...Object.entries(configOverrides),
  ]);
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    config,
    width: 1920,
    height: 1080,
    windowIndex: 0,
    pointer: [100, 200],
    sampledWheel: 0,
    wheelDelta: 0,
    stage: {
      style: {cursor: ''},
      getBoundingClientRect: () => ({left: 0, top: 0, width: 1920, height: 1080}),
      ownerDocument: {elementFromPoint: () => null},
      contains: () => false,
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    keys: [createSiglusMouseKeyState(), createSiglusMouseKeyState()],
    vkDown: new Set(),
    vkPressed: new Set(),
    vkReleased: new Set(),
    vkSampledPressed: new Set(),
    vkSampledReleased: new Set(),
    vkSampledDownUp: new Set(),
    vkDownUpPhase: new Map(),
    vkHolds: new Map(),
    disabledShortcutKeys: new Set(),
    objectMasks: new Map(),
    pendingObjectMasks: new Map(),
    objectMaskRestoreGeneration: 0,
    maskUrlCache: new Map(),
    maskGraphics: new Map(),
    colorFilterCache: new Map(),
    captureThumbnail: () => {
      calls.captureThumbnail++;
      return 'thumb-url';
    },
    saveGans: () => ['gan'],
    saveMovieEffects: () => ['movieFx'],
    saveRectangleEffects: () => ['rectFx'],
    clearExcallQuakes: () => {
      calls.clearExcallQuakes++;
    },
    clearSystemObjects: () => {
      calls.clearSystemObjects++;
    },
    syncObjectButtonGroups: (groups) => {
      calls.syncButtonGroups.push([...groups]);
    },
    buttonState: () => -1,
    graphic: async (name) => ({name, width: 4, height: 4, image: {}}),
    node: () => ({toDataURL: () => 'data:mask'}),
    annotate: (value) => {
      calls.annotate.push(value);
    },
    clearText: () => {},
    prepareOpenAnimation: () => {},
    finishMessageSlide: () => {},
    clearFace: () => {
      calls.clearFace++;
    },
    selectMessageWindow: (index) => {
      calls.selectMessageWindow.push(index);
      display.windowIndex = index;
    },
    setMessageFrame: () => {},
    setMwndPenOffset: (x, y) => {
      calls.penOffset.push(['set', x, y]);
    },
    resetMwndPenOffset: () => {
      calls.penOffset.push(['reset']);
    },
    saveMessage: () => ({
      index: display.windowIndex ?? 0,
      frame: 0,
      open: false,
      hidden: false,
      name: '',
      text: [],
    }),
    saveObjectMasks: () => [],
    clearPreloadedMovie: () => {},
    showSelectionButtons: async (call, onChoose) => {
      calls.selectionCall = call;
      onChoose(1);
    },
    finishSelectionButtons: async (chosen, animate) => {
      calls.selectionFinish.push([chosen, animate]);
    },
    clearSelectionButtons: () => {},
    selectionInputReady: () => true,
  });
  const levels = new Map([
    ['bgm', 200],
    ['voice', 180],
    ['se', 160],
    ['pcm', 140],
  ]);
  const audio = {
    bgmCheckpoint: () => ({name: 'bgmX', loop: true}),
    pcmCheckpoint: () => [{slot: 0}],
    channelLevel: (channel) => levels.get(channel) ?? 255,
    stop() {},
    effectStart() {},
    voiceStart() {},
    setChannelLevel() {},
    channelState: () => 1,
    bgmName: () => '',
    hasBgmTrack: () => false,
    isLoopingBgm: () => false,
    bgmStart() {},
    readyBgm: async () => {},
    bgmPlayPosition: () => 0,
    fadeRemaining: () => 0,
    setVoiceDuck() {},
    characterEnabled: () => true,
    setCharacterEnabled() {},
    characterLevel: () => 255,
    setCharacterLevel() {},
    soundLevel: () => 255,
    setSoundLevel() {},
    soundEnabled: () => true,
    setSoundEnabled() {},
    volume: () => 1,
    resetPlayback() {},
    restoreBgm: async () => {},
    restorePcm: async () => {},
    setScriptBgmFade() {},
    effect: async () => {},
    voice: async () => {},
    pcm: async () => {},
    pausePcm() {},
    resumePcm() {},
    stopPcmChannels() {},
    stopEffects() {},
    prefetchSound() {},
    prefetchVoice() {},
    waitForEnd: async () => {},
    channelRemainingMs: () => 0,
    isPending: () => false,
  };
  const player = Object.assign(Object.create(SiglusPlayer.prototype), {
    root: {dataset: {}},
    game: {
      config,
      saveKey: 'siglus-interactions-vm-router',
      title: 'vm-router',
      pack: {
        commandNames: [],
        commandScenes: [],
        sceneNames: ['main'],
        propertyNames: [],
        scene: () => ({commandNames: []}),
      },
    },
    display,
    audio,
    controller: new AbortController(),
    usesLegacyIncludes: false,
    objects: [new Map(), new Map()],
    systemObjects: undefined,
    systemBackObjects: new Map(),
    systemFrontObjects: undefined,
    messageObjects: new Map(),
    messageFaces: new Map(),
    messageButtonOffsets: new Map(),
    messageCloseAnimations: new Map(),
    messageOpenAnimations: new Map(),
    messageFilterFiles: new Map(),
    messageFrameFiles: new Map(),
    mwndWindowOverrides: new Map(),
    stageEffects: new Map(),
    maskEvents: new Map(),
    stageProperties: new Map(),
    castAnchors: new Map(),
    objectsDirty: false,
    messageObjectsDirty: false,
    systemObjectsDirty: false,
    systemFrontObjectsDirty: false,
    excallAllocated: false,
    excallFlags: new Map(),
    excallFlagSize: undefined,
    excallJoypadModeOverride: -1,
    joypadModeOverride: -1,
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
    backButtonGroups: new Map(),
    decisions: new Map(),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    groupProps: new Map(),
    sceneCounters: new Map(),
    systemCounters: new Map(),
    system: new Map(),
    options: new Map(),
    worldsByPage: new Map(),
    btnSelItemsByPage: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    endingFrameActions: new Set(),
    pendingButtonCalls: [],
    flushingButtonCalls: false,
    tickingFrameActions: false,
    pendingFrameWatchers: new Set(),
    selectionSaves: [],
    stagedSelectionSave: undefined,
    savePoint: undefined,
    saveTitle: '',
    galleryFlags: new Map(),
    cgFlags: new Map(),
    cgTable: new Map(),
    cgNameByFlag: new Map(),
    namaeIds: new Map(),
    namaeValues: new Map(),
    namaeAliases: new Map(),
    pendingText: false,
    pageVoices: [],
    backlog: [],
    historyNext: false,
    historyPoints: new WeakMap(),
    historyTarget: undefined,
    msgbackCurrentPoint: undefined,
    pageCharacters: 0,
    revealWholePage: false,
    currentCast: [],
    currentCastCostumes: [],
    speed: -1,
    systemMenuEnabled: true,
    messageButtonsEnabled: true,
    disabledMessageButtons: new Set(),
    skipAllowed: true,
    skipUnreadOverride: undefined,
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
    scriptKoeDontStopOn: false,
    scriptKoeDontStopOff: false,
    scriptMwndOpenAnimeForce: false,
    keyWaitDisabled: true,
    scriptFlag10: false,
    scriptAutoMode: false,
    msgAsyncMode: false,
    msgAsyncModeOnce: false,
    skipTriggerArmed: false,
    mouseMoveByKeyDisabled: false,
    messageHidden: false,
    quakeStopped: false,
    systemSkipDisabled: false,
    cgTableDisabled: false,
    scriptBgmFade: false,
    scriptMsgBackDispOff: false,
    scriptMouseCursorForceHidden: false,
    lastKoeNo: -1,
    lastKoeChar: -1,
    scriptFont: undefined,
    noSaveObjectIds: new Set(),
    pcmEvents: new Map(),
    saveTitle: '',
    lastSelectionMessage: '',
    pageAlreadyRead: false,
    inputSampled: false,
    readFlags: new Map(),
    pageReadFlags: [],
    readSkipEnabled: false,
    unhandledCommands: new Map(),
    unhandledProperties: new Map(),
    messagePointerChanged: false,
    scriptMessageAnimationsDisabled: false,
    systemCallDepth: 0,
    historyOpen: false,
    skip: false,
    skipAllowed: true,
    skipUnreadOverride: undefined,
    systemSkipDisabled: false,
    skipTriggerFired: false,
    mouseCursorNo: 0,
    mouseCursorTable: undefined,
    mouseCursorLastMoveAt: undefined,
    mouseCursorLastPointer: undefined,
    mouseCursorUrls: new Map(),
    mouseCursorHideEnabled: undefined,
    mouseCursorHideTime: undefined,
    scriptMouseCursorHideOnoff: -1,
    scriptMouseCursorHideTime: -1,
    scriptMouseCursorForceHidden: false,
    joypad: new SiglusJoypad(),
    pageInput: async (continuesMessage = false) => {
      calls.pageInput.push(continuesMessage);
    },
    renderObjects: async () => {
      calls.renderObjects++;
    },
    renderMessageObjects: async () => {
      calls.renderMessageObjects++;
    },
    tickFrameActions: async () => {
      calls.tickFrameActions++;
    },
    delay: async (ms, skippable = false) => {
      calls.delay.push([ms, skippable]);
      return 1;
    },
    nextInput: async (forceYield = false) => {
      calls.nextInput.push(forceYield);
      return 0;
    },
    sampleInputNow: () => {
      calls.sampleInputNow++;
    },
    releaseUnusedObjectMovies: () => {},
  });
  const cmd = (path, args = []) =>
    player.command({path, args, named: [], scene: 'main', line: 1});
  return {player, display, audio, calls, config, cmd};
}

// --- input-state aggregate + joypad ------------------------------------------

test('confirm/cancel input aggregation and joypad state compose with mouse/key edges (cmd:86.0.5 cmd:86.1.5 cmd:188.0.-1.*.6)', async () => {
  const {player, display, cmd} = makePlayerHarness();
  const gamepadWith = (buttons) => ({
    mapping: 'standard',
    buttons,
    axes: [0, 0, 0, 0],
  });
  const buttons = Array.from({length: 16}, () => ({pressed: false, value: 0}));
  const padA = gamepadWith(buttons.map((b, i) => ({...b, pressed: i === 0, value: i === 0 ? 1 : 0})));
  const padB = gamepadWith(buttons.map((b, i) => ({...b, pressed: i === 1, value: i === 1 ? 1 : 0})));
  const padNone = gamepadWith(buttons);

  // Left mouse press -> release completes the 3-state down_up_phase.
  display.keys[0].pending.push(true);
  assert.equal(await cmd([46, 8]), 0, 'mouse.next samples pending press');
  assert.equal(await cmd([46, 7, 6]), 1, 'left mouse is_down after sample');
  assert.equal(await cmd([86, 0, 5]), 0, 'held left mouse has not completed down_up');
  display.keys[0].pending.push(false);
  await cmd([46, 8]);
  assert.equal(await cmd([86, 0, 5]), 1, 'left mouse release completes confirm op5');
  assert.equal(await cmd([86, 1, 5]), 0, 'cancel member is independent of confirm mouse');
  await cmd([46, 4]);
  assert.equal(await cmd([86, 0, 5]), 0, 'mouse.clear resets the confirm phase');

  // Right mouse release drives cancel only.
  display.keys[1].pending.push(true);
  await cmd([46, 8]);
  display.keys[1].pending.push(false);
  await cmd([46, 8]);
  assert.equal(await cmd([86, 1, 5]), 1, 'right mouse release completes cancel op5');
  assert.equal(await cmd([86, 0, 5]), 0, 'confirm member is independent of cancel mouse');
  await cmd([46, 4]);

  // Keyboard Return (13) confirms; Escape (27) cancels.
  display.recordKeyInput({target: null, keyCode: 13, type: 'keydown'});
  assert.equal(await cmd([24, 5]), 0, 'keylist.next promotes the pending key press');
  assert.equal(await cmd([86, 0, 5]), 0, 'held Return has not completed down_up');
  display.recordKeyInput({target: null, keyCode: 13, type: 'keyup'});
  await cmd([24, 5]);
  assert.equal(await cmd([86, 0, 5]), 1, 'Return release completes confirm op5');
  assert.equal(await cmd([86, 1, 5]), 0, 'Return does not cancel');
  await cmd([24, 3]);
  assert.equal(await cmd([86, 0, 5]), 0, 'keylist.clear resets sampled edges');

  display.recordKeyInput({target: null, keyCode: 27, type: 'keydown'});
  await cmd([24, 5]);
  display.recordKeyInput({target: null, keyCode: 27, type: 'keyup'});
  await cmd([24, 5]);
  assert.equal(await cmd([86, 1, 5]), 1, 'Escape release completes cancel op5');
  assert.equal(await cmd([86, 0, 5]), 0, 'Escape does not confirm');
  await cmd([24, 3]);

  // Joypad: real SiglusJoypad sampler -> state query -> aggregate matcher.
  player.joypad.sample(padA);
  assert.equal(await cmd([188, 0, -1, 4, 6]), 1, 'pad A held reports is_down via 188.0.-1.*.6');
  assert.equal(await cmd([86, 0, 5]), 0, 'held pad A does not complete confirm op5');
  player.joypad.sample(padNone);
  assert.equal(await cmd([188, 0, -1, 4, 6]), 0, 'pad A release clears is_down');
  assert.equal(await cmd([86, 0, 5]), 1, 'pad A release completes confirm op5');
  assert.equal(await cmd([86, 1, 5]), 0, 'pad A release does not cancel');

  player.joypad.sample(padB);
  player.joypad.sample(padNone);
  assert.equal(await cmd([86, 1, 5]), 1, 'pad B release completes cancel op5');
  assert.equal(await cmd([86, 0, 5]), 0, 'pad B release does not confirm');
});

// --- cursor/pointer root and auto-hide ---------------------------------------

test('mouse pointer root 46.2 feeds the cursor auto-hide idle tracker (cmd:46.2)', async () => {
  const {player, display, cmd} = makePlayerHarness({
    'CONFIG.MOUSE_CURSOR_HIDE_ONOFF': '1',
    'CONFIG.MOUSE_CURSOR_HIDE_TIME': '5000',
  });
  player.mouseCursorTable = {count: 2, def: 0, entries: new Map(), speeds: new Map()};
  display.pointer = [100, 200];
  assert.equal(await cmd([46, 1]), 200, 'mouse root y reads pointer axis 1');
  assert.equal(await cmd([46, 2]), 100, 'mouse root 46.2 reads pointer x axis 0');

  updateMouseCursor(player, 1000);
  assert.equal(player.mouseCursorLastMoveAt, 1000, 'first cursor update anchors last move');
  assert.deepEqual(player.mouseCursorLastPointer, [100, 200]);
  assert.notEqual(display.stage.style.cursor, 'none');

  // Move only X: the cursor idle timestamp must reset.
  display.pointer = [101, 200];
  assert.equal(await cmd([46, 2]), 101, '46.2 observes the moved pointer x');
  updateMouseCursor(player, 1100);
  assert.equal(player.mouseCursorLastMoveAt, 1100, 'x-only movement resets lastMoveAt');
  assert.deepEqual(player.mouseCursorLastPointer, [101, 200]);

  updateMouseCursor(player, 6099);
  assert.notEqual(display.stage.style.cursor, 'none', '4999ms idle is below hide time');
  updateMouseCursor(player, 6100);
  assert.equal(display.stage.style.cursor, 'none', '5000ms idle hides the cursor');
});

// --- mask list set/clear -----------------------------------------------------

test('mask list set and clear update display masks, events and main-object dirty state (cmd:135.-1.*.0 cmd:135.-1.*.1)', async () => {
  const {player, display, cmd} = makePlayerHarness();
  assert.equal(player.objectsDirty, false);
  assert.equal(await cmd([135, -1, 2, 0], ['mask_a']), 0, 'mask set name');
  assert.equal(display.objectMasks.get(2)?.name, 'mask_a', 'display mask entry carries the name');
  assert.equal(display.objectMasks.get(2)?.x, 0);
  assert.equal(display.objectMasks.get(2)?.y, 0);
  assert.equal(player.objectsDirty, true, 'mask set invalidates main objects');

  // Attach x/y intEvent channels through the router, then clear the slot.
  assert.equal(await cmd([135, -1, 2, 2, 1], [0, 5, 100, 0, 0]), 0, 'mask x_eve loop');
  assert.equal(await cmd([135, -1, 2, 3, 1], [0, 7, 100, 0, 0]), 0, 'mask y_eve loop');
  assert.equal(player.maskEvents.has('2.x'), true);
  assert.equal(player.maskEvents.has('2.y'), true);
  assert.ok(display.objectMasks.get(2)?.xEvent, 'display mask carries x event');
  assert.ok(display.objectMasks.get(2)?.yEvent, 'display mask carries y event');

  player.objectsDirty = false;
  assert.equal(await cmd([135, -1, 2, 1]), 0, 'mask clear');
  assert.equal(display.objectMasks.has(2), false, 'clear removes the display mask');
  assert.equal(player.maskEvents.has('2.x'), false, 'clear drops the router x event');
  assert.equal(player.maskEvents.has('2.y'), false, 'clear drops the router y event');
  assert.equal(player.objectsDirty, true, 'mask clear invalidates main objects');

  // Out-of-range slot is a handled no-op on both forms.
  assert.equal(await cmd([135, -1, 9, 0], ['mask_oob']), 0);
  assert.equal(display.objectMasks.has(9), false);
  assert.equal(await cmd([135, -1, -1, 1]), 0);
});

// --- EXCALL allocation + button groups ---------------------------------------

test('EXCALL allocation query and button-group start_cancel/init transitions share the partition lifecycle (cmd:65.8 cmd:65.-1.*.1.6.-1.*.10 cmd:65.-1.*.1.6.-1.*.4)', async () => {
  const {player, display, calls, cmd} = makePlayerHarness();
  assert.equal(player.excallAllocated, false);
  assert.equal(await cmd([65, 8]), 0, '65.8 unallocated query');
  assert.equal(await cmd([65, 4]), 0, 'EXCALL alloc (65.4)');
  assert.equal(player.excallAllocated, true);
  assert.equal(calls.clearExcallQuakes, 1);
  assert.equal(await cmd([65, 8]), 1, '65.8 allocated query');

  // EXCALL stage group index 2 -> partition group 100002.
  assert.equal(await cmd([65, -1, 1, 1, 6, -1, 2, 10]), 0, 'start_cancel without SE arg');
  assert.equal(player.activeGroups.has(100002), true);
  assert.equal(player.cancelGroups.has(100002), true);
  assert.equal(player.groupCancelSe.has(100002), false, 'absent cancel SE stores no entry');
  assert.equal(calls.syncButtonGroups.at(-1).includes(100002), true);

  // start_cancel with an explicit SE stores it, and init props are per group.
  assert.equal(await cmd([65, -1, 1, 1, 6, -1, 2, 10], [7]), 0);
  assert.equal(player.groupCancelSe.get(100002), 7);
  await cmd([65, -1, 1, 1, 6, -1, 2, 8], [42]);
  await cmd([65, -1, 1, 1, 6, -1, 2, 13], [43]);
  await cmd([65, -1, 1, 1, 6, -1, 2, 14], [44]);
  assert.equal(await cmd([65, -1, 1, 1, 6, -1, 2, 8]), 42, 'order prop reads back');
  assert.equal(player.groupProps.get('65.1.6.-1.2.13'), 43);
  assert.equal(player.groupProps.get('65.1.6.-1.2.14'), 44);

  // Seed retained decision/result/sticky fields; init (command 4) must
  // clear them and delete the group's order/layer/cancel-priority props.
  player.activeGroups.add(100002);
  player.cancelGroups.add(100002);
  player.groupCancelSe.set(100002, 9);
  player.decisions.set(100002, 123);
  player.lastGroupResults.set(100002, 1);
  player.lastGroupActions.set(100002, 55);
  player.groupHitNos.set(100002, 7);
  player.groupPushedNos.set(100002, 8);
  assert.equal(await cmd([65, -1, 1, 1, 6, -1, 2, 4]), 0, 'EXCALL group init');
  assert.equal(player.activeGroups.has(100002), false);
  assert.equal(player.cancelGroups.has(100002), false);
  assert.equal(player.groupCancelSe.has(100002), false);
  assert.equal(player.decisions.has(100002), false);
  assert.equal(player.lastGroupResults.has(100002), false);
  assert.equal(player.lastGroupActions.has(100002), false);
  assert.equal(player.groupHitNos.has(100002), false);
  assert.equal(player.groupPushedNos.has(100002), false);
  assert.equal(player.groupProps.has('65.1.6.-1.2.8'), false);
  assert.equal(player.groupProps.has('65.1.6.-1.2.13'), false);
  assert.equal(player.groupProps.has('65.1.6.-1.2.14'), false);

  // A second EXCALL group is freed with the EXCALL partition (65.5).
  assert.equal(await cmd([65, -1, 1, 1, 6, -1, 5, 10]), 0);
  assert.equal(player.activeGroups.has(100005), true);
  assert.equal(await cmd([65, 5]), 0, 'EXCALL free (65.5)');
  assert.equal(player.excallAllocated, false);
  assert.equal(await cmd([65, 8]), 0, '65.8 query after free');
  assert.equal(player.activeGroups.has(100005), false, 'free releases EXCALL groups');
  assert.equal(player.decisions.has(100005), false);
  assert.equal(calls.clearSystemObjects, 1);
});

// --- global capture/page/frame + counters ------------------------------------

test('global capture/free, page wait, frame tick and counter commands compose through one player (cmd:80 cmd:81 cmd:115 cmd:96 cmd:40.-1.*.8 cmd:40.-1.*.9)', async (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const {player, display, calls, cmd} = makePlayerHarness();

  // capture (80): outside a system call only the thumbnail is refreshed in
  // place; inside a system call the whole save point is rebuilt.
  const original = {keep: 1};
  player.savePoint = original;
  assert.equal(player.systemCallActive, false);
  assert.equal(await cmd([80]), 0, 'plain capture');
  assert.equal(player.savePoint, original, 'plain capture mutates thumbnail in place');
  assert.equal(player.savePoint.thumbnail, 'thumb-url');
  assert.equal('gans' in player.savePoint, false, 'plain capture does not rebuild effects');
  assert.equal(calls.captureThumbnail, 1);

  player.systemCallDepth = 1;
  Object.defineProperty(display, 'sceneCovered', {value: true, configurable: true});
  assert.equal(await cmd([80]), 0, 'system-call capture');
  assert.notEqual(player.savePoint, original, 'system capture rebuilds the save point');
  assert.equal(player.savePoint.thumbnail, 'thumb-url');
  assert.deepEqual(player.savePoint.gans, ['gan']);
  assert.deepEqual(player.savePoint.movieEffects, ['movieFx']);
  assert.deepEqual(player.savePoint.rectangleEffects, ['rectFx']);
  assert.equal(player.savePoint.sceneCovered, true);
  assert.equal(player.savePoint.bgm, 'bgmX');
  assert.deepEqual(player.savePoint.bgmPlayback, {name: 'bgmX', loop: true});
  assert.equal(player.savePoint.bgmLevel, 200);
  assert.deepEqual(player.savePoint.pcmPlayback, [{slot: 0}]);
  assert.equal(player.savePoint.voiceLevel, 180);
  assert.equal(player.savePoint.seLevel, 160);
  assert.equal(player.savePoint.pcmLevel, 140);
  const rebuilt = player.savePoint;
  assert.equal(await cmd([81]), 0, 'capture_free resolves 0');
  assert.equal(player.savePoint, rebuilt, 'capture_free leaves the rebuild intact');
  assert.equal(calls.captureThumbnail, 2);

  // global.pp (115) waits like mwnd 0x36, continuing the current message.
  assert.equal(await cmd([115]), 0, 'global pp');
  assert.deepEqual(calls.pageInput, [true]);

  // frame (96): ticks/renders and clears inputSampled without sampling input.
  player.inputSampled = true;
  calls.tickFrameActions = 0;
  calls.renderObjects = 0;
  calls.nextInput.length = 0;
  calls.sampleInputNow = 0;
  assert.equal(await cmd([96]), 0, 'frame command');
  assert.equal(calls.tickFrameActions, 1);
  assert.equal(calls.renderObjects, 1);
  assert.equal(player.inputSampled, false);
  assert.deepEqual(calls.nextInput, [], 'frame never calls nextInput');
  assert.equal(calls.sampleInputNow, 0, 'frame never samples input');
  // Contrast disp (6): with inputSampled clear and a system call active it
  // drives nextInput + sampleInputNow.
  calls.nextInput.length = 0;
  calls.sampleInputNow = 0;
  assert.equal(await cmd([6]), 0, 'disp command');
  assert.deepEqual(calls.nextInput, [false]);
  assert.equal(calls.sampleInputNow, 1);

  // Counter start_real (40.-1.*.9) and wait_key (40.-1.*.8).
  assert.equal(await cmd([40, -1, 0, 9]), 0, 'counter start_real');
  assert.deepEqual(player.sceneCounters.get(0), {start: 1000, from: 0});
  now = 1250;
  assert.equal(await cmd([40, -1, 0, 1]), 250, 'start_real accumulates elapsed ms');
  calls.renderObjects = 0;
  calls.delay.length = 0;
  assert.equal(await cmd([40, -1, 0, 8], [100]), 1, 'counter wait_key returns delay result');
  assert.equal(calls.renderObjects, 1, 'counter wait renders before delaying');
  assert.deepEqual(calls.delay.at(-1), [-150, true], 'op8 waits skippable target-elapsed');

  // id == COUNTER.CNT (2) is out of range and must not start a counter.
  assert.equal(await cmd([40, -1, 2, 9]), 0, 'counter id == limit rejected');
  assert.equal(player.sceneCounters.has(2), false, 'rejected id leaves counters untouched');
});

// --- Shared VM -> real player-router bridge -----------------------------------

function makePlayerVm(player, scenesByName, sceneNames, options = {}) {
  const commandPaths = [];
  const pack = {
    sceneNames,
    properties: [],
    propertyNames: [],
    commands: [],
    commandNames: [],
    commandScenes: [],
    scene: (name) => scenesByName[name],
  };
  const vm = new SiglusVm(
    pack,
    {
      command: async (command) => {
        commandPaths.push(command.path.join('.'));
        const result = await player.command(command);
        if (result === undefined)
          throw new Error(`Unsupported Siglus command ${command.path.join('.')}`);
        return result;
      },
      property: (path, value) => {
        const root = path[0];
        if (root === undefined || root === 83 || (root >= 25 && root <= 35)) return undefined;
        return player.property(path, value);
      },
      message: () => {},
      trace: () => {},
      resetStageForMenu: () => {},
    },
    new AbortController().signal,
    options.menu,
    options.flagCounts,
  );
  player.vm = vm;
  return {vm, commandPaths, pack};
}

// --- VM globals/cur_call + player router/savepoint interaction ---------------

test('VM intlist banks 26/27 and cur_call slots compose with player router globals and selection savepoint capture (cmd:1 cmd:13 cmd:61 cmd:74 cmd:84 cmd:93 cmd:95 cmd:131 cmd:158 prop:26.-1.* prop:27.-1.* prop:83.2097152004.-1.* prop:83.2097152016)', async () => {
  const {player, calls} = makePlayerHarness();
  const specs = {
    lineNo: {path: [158]},
    sceneName: {path: [131]},
    saveTitle: {path: [74]},
    getSaveTitle: {path: [75]},
    messageBoundary: {path: [84]},
    nextMsg: {path: [93]},
    asyncMsg: {path: [95]},
    pagePause: {path: [13]},
    ruby: {path: [61]},
    selpoint: {path: [1]},
    set27: {path: [27, 1]},
    clear27: {path: [27, 10]},
    set26: {path: [26, 1]},
  };
  const b = makeBuilder();
  // Declarations: slot 4 intlist (size 3), slot 16 string scalar, others int.
  const forms = Array.from({length: 17}, (_, index) =>
    index === 4 ? 11 : index === 16 ? 20 : 10,
  );
  b.declSlots(forms, {4: 3});

  b.code.push(0x01, ...vmI32(77)); // line marker for global 158
  b.execInto(0, specs.lineNo.path, [], [], 10);
  b.execInto(1, specs.sceneName.path, [], [], 20);
  b.execInto(2, specs.saveTitle.path, vmPushStr(0), [20], 10);
  b.execInto(3, specs.getSaveTitle.path, [], [], 20);
  b.execInto(4, specs.messageBoundary.path, [], [], 10);
  b.execInto(5, specs.nextMsg.path, [], [], 10);
  b.execInto(6, specs.asyncMsg.path, [], [], 10);
  b.execInto(7, specs.pagePause.path, [], [], 10);
  b.execInto(8, specs.ruby.path, vmPushStr(1), [20], 10);

  // Bank 27: consecutive set [27,1], single element write, element reads.
  b.execVoid(
    specs.set27.path,
    [...vmPushInt(0), ...vmPushInt(10), ...vmPushInt(20), ...vmPushInt(30)],
    [10, 10, 10, 10],
  );
  b.readInto(9, [27, -1, 2]);
  b.assignInt([27, -1, 1], 99);
  b.readInto(10, [27, -1, 1]);

  // Bank 26: consecutive set [26,1], in-bounds element read.
  b.execVoid(
    specs.set26.path,
    [...vmPushInt(0), ...vmPushInt(5), ...vmPushInt(6)],
    [10, 10, 10],
  );
  b.readInto(11, [26, -1, 1]);

  // cur_call local intlist at slot 4: in-bounds elements and size bound.
  b.assignInt([83, 2097152004, -1, 0], 40);
  b.assignInt([83, 2097152004, -1, 1], 41);
  b.readInto(12, [83, 2097152004, -1, 0]);
  b.readInto(13, [83, 2097152004, -1, 1]);
  b.assignInt([83, 2097152004, -1, 3], 99);
  b.readInto(14, [83, 2097152004, -1, 3]);

  // cur_call string scalar at slot 16: default then store/read.
  b.readInto(15, [83, 2097152016], 20);
  b.assignStr([83, 2097152016], 1);
  b.readInto(16, [83, 2097152016], 20);

  // Real router selpoint (global 1) captures a real VM checkpoint.
  b.execInto(17, specs.selpoint.path, [], [], 10);
  // Clear bank 27 after capture so live state and captured checkpoint diverge.
  b.execVoid(specs.clear27.path, [], []);
  b.code.push(0x16);

  const scene = vmScene('lane4_main', b.code, ['Chapter 7', 'ruby_text']);
  const {vm, commandPaths} = makePlayerVm(player, {lane4_main: scene}, ['lane4_main']);
  await vm.run('lane4_main', 0);

  const got = (slot) => vm.globals.get(`25.-1.${slot}`);
  assert.equal(got(0), 77, 'cmd 158 returns the VM line number');
  assert.equal(got(1), 'lane4_main', 'cmd 131 returns the command scene');
  assert.equal(got(2), 0, 'cmd 74 succeeds');
  assert.equal(got(3), 'Chapter 7', 'cmd 75 reads the title stored by cmd 74');
  assert.equal(got(4), 0, 'cmd 84 message-block boundary returns 0');
  assert.equal(got(5), 0, 'cmd 93 next_msg boundary returns 0');
  assert.equal(got(6), 0, 'cmd 95 async-message boundary returns 0');
  assert.equal(got(7), 0, 'cmd 13 page pause returns 0');
  assert.equal(got(8), 0, 'cmd 61 ruby returns 0');
  assert.equal(got(9), 30, 'prop:27.-1.2 set via [27,1] reads back');
  assert.equal(got(10), 99, 'prop:27.-1.1 single element write reads back');
  assert.equal(got(11), 6, 'prop:26.-1.1 set via [26,1] reads back');
  assert.equal(got(12), 40, 'prop:83.2097152004.-1.0 in-bounds element reads back');
  assert.equal(got(13), 41, 'prop:83.2097152004.-1.1 in-bounds element reads back');
  assert.equal(got(14), 0, 'prop:83.2097152004.-1.3 rejected by declared size 3');
  assert.equal(got(15), '', 'prop:83.2097152016 string default is empty');
  assert.equal(got(16), 'ruby_text', 'prop:83.2097152016 stores and reads the string');
  assert.equal(got(17), 0, 'cmd 1 selpoint succeeds');

  assert.deepEqual(calls.pageInput, [true], 'cmd 13 continues the message page');
  assert.deepEqual(calls.annotate, ['ruby_text'], 'cmd 61 annotates the ruby text');
  assert.equal(player.pendingText, true);
  assert.equal(player.msgAsyncMode377, true, 'cmd 95 enables the async reveal byte');
  assert.equal(player.saveTitle, 'Chapter 7');
  assert.equal(
    [...vm.globals.keys()].some((key) => key.startsWith('27.')),
    false,
    '[27,10] clears the live bank 27 keys',
  );
  assert.equal(
    [...vm.globals.keys()].some((key) => key.startsWith('26.')),
    true,
    'bank 26 keys remain after clearing only bank 27',
  );

  // The captured checkpoint preserves VM globals/locals independently of the
  // later live clear, and carries the player-visible title.
  assert.equal(player.selectionSaves.length, 1);
  const save = player.selectionSaves[0];
  assert.equal(save.title, 'Chapter 7');
  const savedGlobals = new Map(save.vm.globals);
  assert.equal(savedGlobals.get('27.-1.2'), 30);
  assert.equal(savedGlobals.get('26.-1.1'), 6);
  assert.equal(savedGlobals.get('25.-1.0'), 77);
  const frameLocals = new Map(save.vm.frames[0].locals);
  assert.equal(frameLocals.get('83.2097152004.-1.0'), 40);
  assert.equal(frameLocals.get('83.2097152016'), 'ruby_text');
  assert.ok(commandPaths.includes('1'));
  assert.ok(commandPaths.includes('131'));
  assert.ok(commandPaths.includes('158'));
});

// --- Player router display/backlog/selection interactions --------------------

test('router message window, ruby, face, backlog image, pen offset, title and selection state interact through real player/display state (cmd:8 cmd:61 cmd:72 cmd:74 cmd:75 cmd:114 cmd:151 cmd:162)', async () => {
  const {player, display, calls, cmd} = makePlayerHarness();

  // cmd 8 selects the message window, marks message objects dirty, renders.
  player.messageObjectsDirty = false;
  assert.equal(await cmd([8], [1]), 0);
  assert.equal(display.windowIndex, 1);
  assert.deepEqual(calls.selectMessageWindow, [1]);
  assert.equal(calls.renderMessageObjects, 1);
  assert.equal(player.messageObjectsDirty, true);

  // cmd 61 annotates ruby and begins a message only when ruby is nonempty.
  player.pendingText = false;
  calls.annotate.length = 0;
  assert.equal(await cmd([61], ['ruby alpha']), 0);
  assert.equal(player.pendingText, true, 'nonempty ruby begins the message');
  assert.deepEqual(calls.annotate, ['ruby alpha']);
  player.pendingText = false;
  assert.equal(await cmd([61], ['']), 0);
  assert.equal(player.pendingText, false, 'empty ruby does not begin a message');
  assert.deepEqual(calls.annotate, ['ruby alpha', '']);

  // cmd 72 clears only the active window face and invokes display.clearFace.
  display.windowIndex = 1;
  player.messageFaces.set(1, new Map([[0, {name: 'active'}]]));
  player.messageFaces.set(0, new Map([[0, {name: 'other'}]]));
  calls.clearFace = 0;
  assert.equal(await cmd([72]), 0);
  assert.equal(player.messageFaces.has(1), false, 'active message face removed');
  assert.equal(player.messageFaces.has(0), true, 'other window face retained');
  assert.equal(calls.clearFace, 1, 'display.clearFace invoked');

  // cmd 114 appends typed backlog image entries with explicit/default x.
  player.backlog.length = 0;
  assert.equal(await cmd([114], ['backlog.png', 12]), 0);
  assert.equal(player.backlog.length, 1);
  assert.deepEqual(player.backlog[0].text, [{text: '', image: 'backlog.png', imageX: 12}]);
  assert.equal(await cmd([114], ['second.png']), 0);
  assert.equal(player.backlog.length, 2);
  assert.deepEqual(player.backlog[1].text, [{text: '', image: 'second.png', imageX: 0}]);

  // cmd 151 maps no-arg/2-arg forms to reset/set pen offset, ignoring 1 arg.
  calls.penOffset.length = 0;
  assert.equal(await cmd([151]), 0);
  assert.equal(await cmd([151], [10, -20]), 0);
  assert.equal(await cmd([151], [5]), 0);
  assert.deepEqual(calls.penOffset, [['reset'], ['set', 10, -20]]);

  // cmd 74/75 title round-trip feeds the selection save title.
  assert.equal(await cmd([74], ['Save Title']), 0);
  assert.equal(player.saveTitle, 'Save Title');
  assert.equal(await cmd([75]), 'Save Title');

  // Real selbtn flow (cmd 76) sets lastSelectionMessage read by cmd 162.
  assert.equal(await cmd([76], [0, 'Choice A', 1, 'Choice B', 1]), 1);
  assert.equal(player.lastSelectionMessage, 'Choice B');
  assert.deepEqual(calls.selectionFinish.at(-1), [1, true]);
  assert.equal(await cmd([162]), 'Choice B');
  assert.equal(await cmd([76], [0, 'First', 1, 'Second', 1]), 1);
  assert.equal(await cmd([162]), 'Second');
});

// --- Input clear/next and frame_action start ---------------------------------

test('input clear/next drive real mouse/key sampling and frame_action start records channel state (cmd:86.2 cmd:86.3 cmd:53.-1.*.1)', async () => {
  // cmd 86.2 input.clear clears sampled keyboard edges and pending mouse input.
  const {display, calls, cmd} = makePlayerHarness();
  display.recordKeyInput({target: null, keyCode: 13, type: 'keydown'});
  assert.equal(await cmd([24, 5]), 0, 'keylist.next samples the pending press');
  assert.equal(display.virtualKeyState(13, 1), 1, 'sampled key press visible');
  display.keys[0].pending.push(true);
  assert.equal(await cmd([46, 8]), 0, 'mouse.next samples pending mouse press');
  assert.equal(display.inputState(0, 6), 1, 'mouse is_down set');
  display.keys[0].pending.push(false);
  assert.equal(await cmd([86, 2]), 0, 'input.clear');
  assert.equal(display.virtualKeyState(13, 1), 0, 'sampled key press cleared');
  assert.equal(display.keys[0].pending.length, 0, 'pending mouse event cleared');
  assert.equal(display.inputState(0, 5), 0, 'mouse down_up phase cleared');
  assert.equal(calls.sampleInputNow, 0);

  // cmd 86.3 input.next yields, samples real display input, marks inputSampled.
  const {
    player: player2,
    display: display2,
    calls: calls2,
    cmd: cmd2,
  } = makePlayerHarness();
  player2.sampleInputNow = () => {
    calls2.sampleInputNow++;
    display2.sampleInput();
  };
  display2.recordKeyInput({target: null, keyCode: 13, type: 'keydown'});
  assert.equal(display2.virtualKeyState(13, 1), 0, 'key press unsampled before 86.3');
  assert.equal(await cmd2([86, 3]), 0);
  assert.deepEqual(calls2.nextInput, [true], 'input.next forces a yield');
  assert.equal(calls2.sampleInputNow, 1);
  assert.equal(player2.inputSampled, true);
  assert.equal(display2.virtualKeyState(13, 1), 1, '86.3 samples the key press edge');
  assert.equal(display2.virtualKeyState(13, 6), 1, '86.3 samples key is_down');
  display2.recordKeyInput({target: null, keyCode: 13, type: 'keyup'});
  assert.equal(await cmd2([86, 3]), 0);
  assert.equal(display2.virtualKeyState(13, 4), 1, 'key release sampled');
  assert.equal(display2.virtualKeyState(13, 5), 1, 'down_up completes on release');
  assert.equal(display2.virtualKeyState(13, 6), 0, 'key is_up after release');
  assert.equal(await cmd2([86, 2]), 0);
  assert.equal(display2.virtualKeyState(13, 4), 0, 'input.clear clears sampled release');

  // cmd 53.-1.*.1 frame_action start stores path/command/args/timing.
  const {player: player3, calls: calls3, cmd: cmd3} = makePlayerHarness();
  player3.game.pack = {
    commandNames: [],
    commandScenes: [],
    sceneNames: ['main'],
    propertyNames: [],
    scene: () => ({commandNames: ['frame_cb', 't_mwnd_btn_check']}),
  };
  assert.equal(await cmd3([53, -1, 6, 1], [-1, 'frame_cb', 7]), 0);
  const active = player3.frameActions.get('53.-1.6');
  assert.ok(active, 'frame action slot 6 registered');
  assert.deepEqual(active.path, [53, -1, 6]);
  assert.equal(active.command, 'frame_cb');
  assert.deepEqual(active.args, [7]);
  assert.equal(active.endTime, -1);
  assert.equal(active.realTime, false);
  assert.equal(player3.frameActionCounters.has('53.-1.6'), true);
  assert.equal(await cmd3([53, -1, 7, 3], [-1, 'frame_cb']), 0);
  assert.equal(player3.frameActions.get('53.-1.7').realTime, true);

  // Message pointer watcher uses the same 53.-1.*.1 release, without starting a
  // frame action, and 53.-1.*.2 releases it when the channel matches.
  assert.equal(await cmd3([53, -1, 5, 1], [-1, 't_mwnd_btn_check']), 0);
  assert.deepEqual(player3.messagePointerAction, {
    channel: 5,
    scene: 'main',
    command: 't_mwnd_btn_check',
  });
  assert.equal(player3.messagePointerChanged, true);
  assert.equal(player3.frameActions.has('53.-1.5'), false);
  assert.equal(await cmd3([53, -1, 5, 2]), 0);
  assert.equal(player3.messagePointerAction, undefined);
  assert.equal(player3.messagePointerChanged, false);
  assert.equal(calls3.penOffset.length, 0);
});

// --- Pointer root + cursor idle tracking -------------------------------------

test('mouse pointer y root 46.1 drives cursor idle tracking on y-axis moves (cmd:46.1 cmd:46.0)', async () => {
  const {player, display, cmd} = makePlayerHarness({
    'CONFIG.MOUSE_CURSOR_HIDE_ONOFF': '1',
    'CONFIG.MOUSE_CURSOR_HIDE_TIME': '5000',
  });
  player.mouseCursorTable = {count: 2, def: 0, entries: new Map(), speeds: new Map()};
  display.pointer = [100, 200];
  assert.equal(await cmd([46, 1]), 200, 'root 46.1 reads pointer y');
  assert.equal(await cmd([46, 0]), 100, 'root 46.0 reads pointer x');
  updateMouseCursor(player, 1000);
  assert.equal(player.mouseCursorLastMoveAt, 1000);
  assert.deepEqual(player.mouseCursorLastPointer, [100, 200]);
  display.pointer = [100, 201];
  assert.equal(await cmd([46, 1]), 201, 'root 46.1 observes the moved pointer y');
  updateMouseCursor(player, 1200);
  assert.equal(player.mouseCursorLastMoveAt, 1200, 'y-only movement resets lastMoveAt');
  assert.deepEqual(player.mouseCursorLastPointer, [100, 201]);
  updateMouseCursor(player, 6199);
  assert.notEqual(display.stage.style.cursor, 'none', '4999ms idle is below hide time');
  updateMouseCursor(player, 6200);
  assert.equal(display.stage.style.cursor, 'none', '5000ms idle hides the cursor');
});

// --- VM return (cmd:3) and jump (cmd:4) across player router scenes ----------

test('VM return/jump control flow reloads scenes and routes title/ruby through the player (cmd:3 cmd:4 cmd:61 cmd:74)', async () => {
  // cmd 4: jump with explicit entry binds parameters and replaces the frame.
  const jumpSpec = {path: [4], args: ['target', 1, 777], named: []};
  const {player: playerA, calls: callsA} = makePlayerHarness();
  const targetA0 = makeBuilder();
  targetA0.execVoid([74], vmPushStr(0), [20]);
  targetA0.execVoid([61], vmPushStr(1), [20]);
  targetA0.code.push(0x16);
  const targetA1 = makeBuilder();
  targetA1.readInto(3, [83, 0, -1, 0]);
  targetA1.execVoid([74], vmPushStr(2), [20]);
  targetA1.execVoid([61], vmPushStr(3), [20]);
  targetA1.code.push(0x16);
  const targetA = vmScene(
    'targetA',
    [...targetA0.code, ...targetA1.code],
    ['zero_title', 'zero_ruby', 'one_title', 'one_ruby'],
    [0, targetA0.code.length],
  );
  const mainJump = makeBuilder();
  mainJump.execInto(2, jumpSpec.path, [...vmPushStr(0), ...vmPushInt(1), ...vmPushInt(777)], [20, 10, 10], 10);
  mainJump.assignInt([25, -1, 1], 111); // tail must never execute after jump
  mainJump.code.push(0x16);
  const mainScene = vmScene('mainJump', mainJump.code, ['targetA'], [0]);
  const runA = makePlayerVm(playerA, {mainJump: mainScene, targetA}, ['mainJump', 'targetA']);
  await runA.vm.run('mainJump', 0);
  assert.equal(runA.vm.globals.get('25.-1.3'), 777, 'jump binds the int parameter');
  assert.equal(runA.vm.globals.has('25.-1.1'), false, 'tail after cmd 4 never runs');
  assert.equal(playerA.saveTitle, 'one_title');
  assert.deepEqual(callsA.annotate, ['one_ruby']);
  assert.equal(runA.commandPaths.includes('4'), false, 'cmd 4 is handled by the VM');

  // cmd 4 scene-only form defaults entry to 0.
  const {player: playerB, calls: callsB} = makePlayerHarness();
  const targetB0 = makeBuilder();
  targetB0.execVoid([74], vmPushStr(0), [20]);
  targetB0.execVoid([61], vmPushStr(1), [20]);
  targetB0.assignInt([25, -1, 4], 222);
  targetB0.code.push(0x16);
  const targetB1 = makeBuilder();
  targetB1.execVoid([61], vmPushStr(2), [20]);
  targetB1.code.push(0x16);
  const targetB = vmScene(
    'targetB',
    [...targetB0.code, ...targetB1.code],
    ['zero_title', 'zero_ruby', 'one_ruby'],
    [0, targetB0.code.length],
  );
  const mainZero = makeBuilder();
  mainZero.execInto(5, jumpSpec.path, vmPushStr(0), [20], 10);
  mainZero.code.push(0x16);
  const mainZeroScene = vmScene('mainZero', mainZero.code, ['targetB'], [0]);
  const runB = makePlayerVm(playerB, {mainZero: mainZeroScene, targetB}, ['mainZero', 'targetB']);
  await runB.vm.run('mainZero', 0);
  assert.equal(playerB.saveTitle, 'zero_title');
  assert.deepEqual(callsB.annotate, ['zero_ruby']);
  assert.equal(runB.vm.globals.get('25.-1.4'), 222, 'omitted entry defaults to 0');

  // cmd 3 form 0 returns to the configured menu scene/entry through the router.
  const returnSpec = {path: [3], args: [], named: []};
  const {player: playerC, calls: callsC} = makePlayerHarness();
  const menuBuilder = makeBuilder();
  menuBuilder.execVoid([74], vmPushStr(0), [20]);
  menuBuilder.execVoid([61], vmPushStr(1), [20]);
  menuBuilder.assignInt([25, -1, 6], 333);
  menuBuilder.code.push(0x16);
  const menu = vmScene('menu', menuBuilder.code, ['menu_title', 'menu_ruby'], [0, 0]);
  const callerBuilder = makeBuilder();
  callerBuilder.code.push(...vmElm(...returnSpec.path), ...vmCmd(0, [], [], 0));
  callerBuilder.assignInt([25, -1, 7], 999); // tail after return must never execute
  callerBuilder.code.push(0x16);
  const caller = vmScene('caller', callerBuilder.code, [], [0]);
  const runC = makePlayerVm(playerC, {caller, menu}, ['caller', 'menu'], {
    menu: {scene: 'menu', entry: 0},
  });
  await runC.vm.run('caller', 0);
  assert.equal(playerC.saveTitle, 'menu_title');
  assert.deepEqual(callsC.annotate, ['menu_ruby']);
  assert.equal(runC.vm.globals.get('25.-1.6'), 333, 'menu entry executed');
  assert.equal(runC.vm.globals.has('25.-1.7'), false, 'caller tail after cmd 3 dropped');
  assert.equal(runC.commandPaths.includes('3'), false, 'cmd 3 is handled by the VM');
});

// --- Slice 3: cur_call slots, EXCALL groups/system paths, router roots ------

test('VM cur_call string/list slot members compose with player title/ruby/savepoint capture (cmd:83.2097152000.6 cmd:83.2097152002.3 cmd:83.2097152003.2 cmd:83.2097152004.1 cmd:83.2097152005.1)', async () => {
  const {player, calls} = makePlayerHarness();
  const b = makeBuilder();
  // Slot 0/2/3/5 are string scalars; slot 4 is a declared intlist of size 2.
  const forms = Array.from({length: 12}, (_, index) =>
    index === 0 || index === 2 || index === 3 || index === 5
      ? 20
      : index === 4
        ? 11
        : 10,
  );
  b.declSlots(forms, {4: 2});

  // cmd:83.2097152000.6: string cnt counts UTF-16 code units (surrogate pair = 2).
  b.assignStr([83, 2097152000], 0);
  b.execInto(0, [83, 2097152000, 6], [], [], 10);
  // cmd:83.2097152002.3: string mid with positive and clamped-negative raw starts.
  b.assignStr([83, 2097152002], 1);
  b.execInto(
    1,
    [83, 2097152002, 3],
    [...vmPushInt(2), ...vmPushInt(3)],
    [10, 10],
    20,
  );
  b.execInto(
    2,
    [83, 2097152002, 3],
    [...vmPushInt(-2), ...vmPushInt(4)],
    [10, 10],
    20,
  );
  // cmd:83.2097152003.2: string left clamps both negative and overlong counts.
  b.assignStr([83, 2097152003], 2);
  b.execInto(3, [83, 2097152003, 2], vmPushInt(5), [10], 20);
  b.execInto(4, [83, 2097152003, 2], vmPushInt(-1), [10], 20);
  // cmd:83.2097152004.1: declared intlist set-list writes in bounds and drops index 2.
  b.execInto(
    5,
    [83, 2097152004, 1],
    [...vmPushInt(0), ...vmPushInt(41), ...vmPushInt(42), ...vmPushInt(99)],
    [10, 10, 10, 10],
    10,
  );
  b.readInto(6, [83, 2097152004, -1, 0]);
  b.readInto(7, [83, 2097152004, -1, 1]);
  b.readInto(8, [83, 2097152004, -1, 2]);
  // cmd:83.2097152005.1: string lower folds ASCII only.
  b.assignStr([83, 2097152005], 3);
  b.execInto(9, [83, 2097152005, 1], [], [], 20);

  // Interleave real player router + savepoint capture while locals are live.
  b.execVoid([74], vmPushStr(4), [20]);
  b.execVoid([61], vmPushStr(5), [20]);
  b.execInto(10, [1], [], [], 10);
  // Mutate live element after capture: saved locals must keep element 0 = 41.
  b.assignInt([83, 2097152004, -1, 0], 777);
  b.readInto(11, [83, 2097152004, -1, 0]);
  b.code.push(0x16);

  const scene = vmScene('lane4_curcall_cmds', b.code, [
    'ab😀',
    'あいうえおabc',
    'Hello World',
    'AbCあ',
    'VM Slot Title',
    'ruby_slot',
  ]);
  const {vm, commandPaths} = makePlayerVm(
    player,
    {lane4_curcall_cmds: scene},
    ['lane4_curcall_cmds'],
  );
  await vm.run('lane4_curcall_cmds', 0);
  const got = (slot) => vm.globals.get(`25.-1.${slot}`);

  assert.equal(got(0), 4, 'slot 0 string cnt counts UTF-16 units including surrogate pair');
  assert.equal(got(1), 'うえお', 'slot 2 string mid(2,3)');
  assert.equal(got(2), 'あい', 'slot 2 string mid(-2,4) clamps start and end');
  assert.equal(got(3), 'Hello', 'slot 3 string left(5)');
  assert.equal(got(4), '', 'slot 3 string left(-1) clamps to empty');
  assert.equal(got(5), 0, 'slot 4 intlist set-list returns 0');
  assert.equal(got(6), 41, 'slot 4 set-list wrote element 0');
  assert.equal(got(7), 42, 'slot 4 set-list wrote element 1');
  assert.equal(got(8), 0, 'slot 4 set-list dropped element 2 past declared size');
  assert.equal(got(9), 'abcあ', 'slot 5 string lower folds ASCII only');
  assert.equal(got(10), 0, 'selpoint command returns success');
  assert.equal(got(11), 777, 'live slot 4 element 0 overwritten after checkpoint');
  assert.equal(player.saveTitle, 'VM Slot Title');
  assert.deepEqual(calls.annotate, ['ruby_slot']);
  assert.equal(player.selectionSaves.length, 1);
  const save = player.selectionSaves[0];
  assert.equal(save.title, 'VM Slot Title');
  const savedLocals = new Map(save.vm.frames[0].locals);
  assert.equal(savedLocals.get('83.2097152000'), 'ab😀');
  assert.equal(savedLocals.get('83.2097152004.-1.0'), 41);
  assert.equal(savedLocals.get('83.2097152004.-1.1'), 42);
  assert.equal(savedLocals.get('83.2097152005'), 'AbCあ');
  assert.ok(commandPaths.includes('74'));
  assert.ok(commandPaths.includes('61'));
  assert.ok(commandPaths.includes('1'));
  assert.equal(
    commandPaths.some((p) => p.startsWith('83.')),
    false,
    'cur_call slot member commands never fall through to host router',
  );
});

test('VM cur_call declared scalar locals slots 20 and 24-31 round-trip beside player mask and selection checkpoint (prop:83.2097152020 prop:83.2097152024 prop:83.2097152025 prop:83.2097152026 prop:83.2097152027 prop:83.2097152028 prop:83.2097152029 prop:83.2097152030 prop:83.2097152031)', async () => {
  const {player, display} = makePlayerHarness();
  const b = makeBuilder();
  // 32 declarations: slot 21 is a string filler; 26/29 are string scalars,
  // all target scalar slots are ints except 26/29.
  const forms = Array.from({length: 32}, (_, index) =>
    index === 21 || index === 26 || index === 29 ? 20 : 10,
  );
  b.declSlots(forms);

  const targets = [
    [0, 2097152020, 10],
    [1, 2097152024, 10],
    [2, 2097152025, 10],
    [3, 2097152026, 20],
    [4, 2097152027, 10],
    [5, 2097152028, 10],
    [6, 2097152029, 20],
    [7, 2097152030, 10],
    [8, 2097152031, 10],
  ];
  for (const [slot, code, form] of targets) b.readInto(slot, [83, code], form);
  b.assignInt([83, 2097152020], 2020);
  b.assignInt([83, 2097152024], 2401);
  b.assignInt([83, 2097152025], -2502);
  b.assignStr([83, 2097152026], 0);
  b.assignInt([83, 2097152027], 2707);
  b.assignInt([83, 2097152028], 2808);
  b.assignStr([83, 2097152029], 1);
  b.assignInt([83, 2097152030], 2147483647);
  b.assignInt([83, 2097152031], -2147483648);
  for (const [slot, code, form] of targets) b.readInto(9 + slot, [83, code], form);

  // Real router display mask + title state while cur_call locals live.
  b.execVoid([135, -1, 2, 0], vmPushStr(2), [20]);
  b.execVoid([74], vmPushStr(3), [20]);
  b.execInto(18, [1], [], [], 10);
  b.assignInt([83, 2097152024], 999);
  b.readInto(19, [83, 2097152024]);
  b.code.push(0x16);

  const scene = vmScene('lane4_curcall_scalars', b.code, [
    'twentysix',
    'twentynine',
    'mask_scalar',
    'Scalar Locals Title',
  ]);
  const {vm, commandPaths} = makePlayerVm(
    player,
    {lane4_curcall_scalars: scene},
    ['lane4_curcall_scalars'],
  );
  await vm.run('lane4_curcall_scalars', 0);
  const got = (slot) => vm.globals.get(`25.-1.${slot}`);

  assert.deepEqual(
    targets.map(([slot]) => got(slot)),
    [0, 0, 0, '', 0, 0, '', 0, 0],
    'scalar defaults follow declaration forms including string slot 26/29',
  );
  assert.deepEqual(
    targets.map(([slot]) => got(9 + slot)),
    [2020, 2401, -2502, 'twentysix', 2707, 2808, 'twentynine', 2147483647, -2147483648],
    'slots 20 and 24-31 round-trip independently',
  );
  assert.equal(got(18), 0, 'selpoint succeeds');
  assert.equal(got(19), 999, 'live slot 24 overwritten after checkpoint');
  assert.equal(display.objectMasks.get(2)?.name, 'mask_scalar');
  assert.equal(player.saveTitle, 'Scalar Locals Title');
  assert.equal(player.selectionSaves.length, 1);
  const save = player.selectionSaves[0];
  const savedLocals = new Map(save.vm.frames[0].locals);
  assert.equal(savedLocals.get('83.2097152020'), 2020);
  assert.equal(savedLocals.get('83.2097152024'), 2401);
  assert.equal(savedLocals.get('83.2097152025'), -2502);
  assert.equal(savedLocals.get('83.2097152026'), 'twentysix');
  assert.equal(savedLocals.get('83.2097152027'), 2707);
  assert.equal(savedLocals.get('83.2097152028'), 2808);
  assert.equal(savedLocals.get('83.2097152029'), 'twentynine');
  assert.equal(savedLocals.get('83.2097152030'), 2147483647);
  assert.equal(savedLocals.get('83.2097152031'), -2147483648);
  assert.equal(
    commandPaths.some((p) => p.startsWith('83.')),
    false,
    'cur_call scalar locals never fall through to host router',
  );
});

test('EXCALL raw front group init, order property, system counter reset and system-call query compose with VM property/command dispatch (cmd:65.0.-1.*.6.-1.*.4 prop:65.-1.*.1.6.-1.*.8 cmd:65.6.-1.*.2 cmd:65.12)', async () => {
  const {player, calls, cmd} = makePlayerHarness();
  assert.equal(await cmd([65, 4]), 0, 'EXCALL alloc');
  assert.equal(player.excallAllocated, true);
  // Start cancel group index 2 (partition group 100002) via raw excall front.
  assert.equal(await cmd([65, 0, -1, 1, 6, -1, 2, 10], [7]), 0, 'EXCALL front start_cancel');
  assert.equal(player.activeGroups.has(100002), true);
  assert.equal(player.cancelGroups.has(100002), true);
  assert.equal(player.groupCancelSe.get(100002), 7);
  // Seed retained fields that raw init must clear.
  player.decisions.set(100002, 123);
  player.lastGroupResults.set(100002, 1);
  player.lastGroupActions.set(100002, 55);
  player.groupHitNos.set(100002, 7);
  player.groupPushedNos.set(100002, 8);

  const b = makeBuilder();
  let out = 0;
  b.assignInt([65, -1, 1, 1, 6, -1, 2, 8], 42);
  b.readInto(out++, [65, -1, 1, 1, 6, -1, 2, 8]);
  // Raw front init path 65.0.-1.1... normalizes to stage member 1 group command 4.
  b.execVoid([65, 0, -1, 1, 6, -1, 2, 4], [], []);
  b.readInto(out++, [65, -1, 1, 1, 6, -1, 2, 8]);
  // EXCALL system counter start_real, active, reset, active again, get.
  b.execInto(out++, [65, 6, -1, 1, 9], [], [], 10);
  b.execInto(out++, [65, 6, -1, 1, 14], [], [], 10);
  // 65.12 reports systemCallActive (false outside a system call).
  b.execInto(out++, [65, 12], [], [], 10);
  b.code.push(0x16);

  const scene = vmScene('lane4_excall', b.code, []);
  const {vm, commandPaths} = makePlayerVm(player, {lane4_excall: scene}, ['lane4_excall']);
  await vm.run('lane4_excall', 0);
  const got = (slot) => vm.globals.get(`25.-1.${slot}`);

  assert.equal(
    got(0),
    42,
    'order property 65.-1.*.1.6.-1.*.8 stores through object-properties after stagePath',
  );
  assert.equal(player.groupProps.has('65.1.6.-1.2.8'), false, 'raw init cleared order prop');
  assert.equal(got(1), 0, 'order property reads 0 after raw init');
  assert.equal(player.activeGroups.has(100002), false, 'raw init clears active group');
  assert.equal(player.cancelGroups.has(100002), false);
  assert.equal(player.groupCancelSe.has(100002), false);
  assert.equal(player.decisions.has(100002), false);
  assert.equal(player.lastGroupResults.has(100002), false);
  assert.equal(player.lastGroupActions.has(100002), false);
  assert.equal(player.groupHitNos.has(100002), false);
  assert.equal(player.groupPushedNos.has(100002), false);
  assert.equal(
    calls.syncButtonGroups.at(-1).includes(100002),
    false,
    'display sync reflects cleared active groups',
  );
  assert.equal(got(2), 0, 'start_real returns 0');
  assert.equal(player.systemCounters.has(1), true, 'EXCALL counter 1 started');
  assert.equal(got(3), 1, 'counter check_active after start');
  assert.equal(got(4), 0, '65.12 reports systemCallActive false');

  // Reset the same EXCALL system counter (operation 2) and observe it cleared.
  assert.equal(await cmd([65, 6, -1, 1, 2]), 0, 'counter reset op 2 returns 0');
  assert.equal(player.systemCounters.has(1), false, 'reset deletes EXCALL counter');
  assert.equal(await cmd([65, 6, -1, 1, 14]), 0, 'check_active after reset');
  assert.equal(await cmd([65, 6, -1, 1, 1]), 0, 'get after reset');
  assert.equal(player.systemCallDepth, 0);

  // Inside a system call the same query differs from excallAllocated.
  player.systemCallDepth = 1;
  const b2 = makeBuilder();
  b2.execInto(0, [65, 12], [], [], 10);
  b2.code.push(0x16);
  const scene2 = vmScene('lane4_excall_syscall', b2.code, []);
  const run2 = makePlayerVm(player, {lane4_excall_syscall: scene2}, ['lane4_excall_syscall']);
  await run2.vm.run('lane4_excall_syscall', 0);
  assert.equal(run2.vm.globals.get('25.-1.0'), 1, '65.12 reports systemCallActive true');
  player.systemCallDepth = 0;
  assert.ok(commandPaths.includes('65.12'));
});

test('SE stop, history clear, scene counter start, savepoint query, message slide and mode-5 capture compose through player, audio, backlog and display state (cmd:45.7 cmd:118 cmd:40.-1.*.3 cmd:112 cmd:120 cmd:164)', async (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const {player, display, calls, config, cmd} = makePlayerHarness({
    'TWITTER.OVERLAP_IMAGE': '"overlay.png"',
  });

  // cmd:45.7 SE stop fade forms: default 100ms, explicit, negative clamp,
  // and named-only argument staying non-positional.
  const stops = [];
  player.audio.stop = (channel, fade) => stops.push([channel, fade]);
  assert.equal(await cmd([45, 7]), 0);
  assert.equal(await cmd([45, 7], [250]), 0);
  assert.equal(await cmd([45, 7], [-15]), 0);
  assert.equal(
    await player.command({path: [45, 7], args: [5], named: [0], scene: 'main', line: 1}),
    0,
  );
  assert.deepEqual(stops, [
    ['se', 100],
    ['se', 250],
    ['se', 0],
    ['se', 100],
  ]);

  // cmd:118 clears real backlog entries, historyNext and the current point.
  player.backlog.length = 0;
  assert.equal(await cmd([114], ['one.png', 3]), 0);
  assert.equal(await cmd([114], ['two.png', 4]), 0);
  player.historyNext = true;
  player.msgbackCurrentPoint = {scene: 'main', line: 9};
  assert.equal(player.backlog.length, 2);
  assert.equal(await cmd([118]), 0);
  assert.equal(player.backlog.length, 0);
  assert.equal(player.historyNext, false);
  assert.equal(player.msgbackCurrentPoint, undefined);
  assert.equal(await cmd([114], ['after.png']), 0);
  assert.equal(player.backlog.length, 1);

  // cmd:40.-1.*.3 starts the scene counter at zero; get/check_value observe it.
  assert.equal(player.sceneCounters.has(0), false);
  assert.equal(await cmd([40, -1, 0, 3]), 0);
  assert.deepEqual(player.sceneCounters.get(0), {start: 1000, from: 0});
  now = 1400;
  assert.equal(await cmd([40, -1, 0, 1]), 400);
  assert.equal(await cmd([40, -1, 0, 7], [350]), 1);
  assert.equal(await cmd([40, -1, 0, 7], [500]), 0);

  // cmd:112 savepoint presence interacts with capture (80) and free (113).
  assert.equal(await cmd([112]), 0);
  player.savePoint = {title: 'saved'};
  assert.equal(await cmd([112]), 1);
  assert.equal(await cmd([80]), 0);
  assert.equal(player.savePoint.thumbnail, 'thumb-url');
  assert.equal(await cmd([112]), 1);
  assert.equal(await cmd([113]), 0);
  assert.equal(player.savePoint, undefined);
  assert.equal(await cmd([112]), 0);

  // cmd:120 message slide is forced to 0 when animations are disabled or
  // CONFIG.NO_MWND_ANIME.ONOFF is enabled.
  const slides = [];
  display.setMessageSlide = (value) => slides.push(value);
  assert.equal(await cmd([120], [250]), 0);
  player.scriptMessageAnimationsDisabled = true;
  assert.equal(await cmd([120], [300]), 0);
  player.scriptMessageAnimationsDisabled = false;
  config.set('CONFIG.NO_MWND_ANIME.ONOFF', '1');
  assert.equal(await cmd([120], [180]), 0);
  assert.deepEqual(slides, [250, 0, 0]);

  // cmd:164 renders dirty objects then captures with the configured overlay.
  const captureCalls = [];
  const captureBytes = Uint8Array.from([1, 2, 3]);
  display.capturePng = async (x, y, options) => {
    captureCalls.push([x, y, options]);
    return captureBytes;
  };
  player.objectsDirty = true;
  calls.renderObjects = 0;
  assert.equal(await cmd([164]), 0);
  assert.equal(calls.renderObjects, 1, 'dirty objects render before mode-5 capture');
  assert.deepEqual(captureCalls, [[0, 0, {overlay: 'overlay.png'}]]);
  assert.equal(player.shareCapture, captureBytes);
  assert.equal(await cmd([165]), 0);
  assert.equal(player.shareCapture, undefined);
});

// --- Slice 4: remaining high-priority vm-router interaction coverage --------

test('VM cur_call string members compose with player mask/title/selection capture across width, mid, left, right, find and parse ops (cmd:83.2097152000.5 cmd:83.2097152001.5 cmd:83.2097152002.2 cmd:83.2097152002.5 cmd:83.2097152002.9 cmd:83.2097152002.12 cmd:83.2097152003.3 cmd:83.2097152003.5 cmd:83.2097152003.9 cmd:83.2097152003.10 cmd:83.2097152005.9)', async () => {
  const {player, display} = makePlayerHarness();
  const b = makeBuilder();
  const local = (slot) => 2097152000 + slot;
  const forms = Array.from({length: 32}, (_, index) =>
    index === 0 || index === 1 || index === 2 || index === 3 || index === 5 ? 20 : 10,
  );
  b.declSlots(forms);

  // Display-column widths: ASCII/fullwidth, surrogate pair, halfwidth kana.
  b.assignStr([83, local(0)], 0);
  b.execInto(10, [83, local(0), 5], [], [], 10);
  b.assignStr([83, local(1)], 1);
  b.execInto(11, [83, local(1), 5], [], [], 10);

  b.assignStr([83, local(2)], 2);
  b.execInto(12, [83, local(2), 5], [], [], 10);
  b.execInto(13, [83, local(2), 9], vmPushInt(3), [10], 20);
  b.execInto(14, [83, local(2), 2], vmPushInt(3), [10], 20);
  b.execInto(15, [83, local(2), 2], vmPushInt(-1), [10], 20);

  b.assignStr([83, local(3)], 3);
  b.execInto(16, [83, local(3), 3], [...vmPushInt(1), ...vmPushInt(3)], [10, 10], 20);
  b.execInto(17, [83, local(3), 3], [...vmPushInt(-1), ...vmPushInt(3)], [10, 10], 20);
  b.assignStr([83, local(3)], 2);
  b.execInto(18, [83, local(3), 5], [], [], 10);
  b.assignStr([83, local(3)], 4);
  b.execInto(19, [83, local(3), 10], vmPushStr(13), [20], 10);
  b.execInto(20, [83, local(3), 10], vmPushStr(14), [20], 10);
  b.execInto(21, [83, local(3), 10], [], [], 10);
  b.assignStr([83, local(3)], 5);
  b.execInto(22, [83, local(3), 9], vmPushInt(4), [10], 20);

  b.assignStr([83, local(5)], 5);
  b.execInto(23, [83, local(5), 9], vmPushInt(4), [10], 20);

  b.assignStr([83, local(2)], 6);
  b.execInto(24, [83, local(2), 12], [], [], 10);
  b.assignStr([83, local(2)], 7);
  b.execInto(25, [83, local(2), 12], [], [], 10);

  // Reset the parsed slot and interleave real router/display state plus a
  // selection savepoint; then mutate slot 0 so saved locals diverge from live.
  b.assignStr([83, local(2)], 2);
  b.execVoid([135, -1, 2, 0], vmPushStr(8), [20]);
  b.execVoid([74], vmPushStr(9), [20]);
  b.execInto(26, [1], [], [], 10);
  b.assignStr([83, local(0)], 11);
  b.readInto(27, [83, local(0)], 20);
  b.code.push(0x16);

  const scene = vmScene('lane4_slice4_strings', b.code, [
    'AあB',
    '😀A',
    'ｱｲAあ',
    'あいうえおabc',
    'AbCあ',
    'abあい',
    '-17',
    '+42x9',
    'mask_string',
    'String Slot Title',
    '',
    'changed',
    '',
    'B',
    'c',
  ]);
  const {vm, commandPaths} = makePlayerVm(
    player,
    {lane4_slice4_strings: scene},
    ['lane4_slice4_strings'],
  );
  await vm.run('lane4_slice4_strings', 0);
  const got = (slot) => vm.globals.get(`25.-1.${slot}`);

  assert.equal(got(10), 4, 'slot 0 display width counts fullwidth chars as 2');
  assert.equal(got(11), 5, 'slot 1 display width counts surrogate pair as 2+2 plus ASCII');
  assert.equal(got(12), 5, 'slot 2 display width counts halfwidth kana as 1');
  assert.equal(got(13), 'Aあ', 'slot 2 right(3) clamps on display width');
  assert.equal(got(14), 'ｱｲA', 'slot 2 left(3) slices to the requested count');
  assert.equal(got(15), '', 'slot 2 left(-1) clamps to empty');
  assert.equal(got(16), 'いうえ', 'slot 3 mid(1,3) returns the requested slice');
  assert.equal(got(17), 'あい', 'slot 3 mid(-1,3) clamps the negative start');
  assert.equal(got(18), 5, 'slot 3 display width counts halfwidth kana as 1');
  assert.equal(got(19), 1, 'slot 3 find folds ASCII receiver and needle case');
  assert.equal(got(20), 2, 'slot 3 find folds uppercase receiver letters');
  assert.equal(got(21), 0, 'slot 3 find with no needle returns 0');
  assert.equal(got(22), 'あい', 'slot 3 right(4) returns the trailing width-4 slice');
  assert.equal(got(23), 'あい', 'slot 5 right(4) returns the trailing width-4 slice');
  assert.equal(got(24), -17, 'slot 2 parse_int keeps the negative sign');
  assert.equal(got(25), 42, 'slot 2 parse_int stops at the first non-digit');
  assert.equal(got(26), 0, 'selpoint succeeds');
  assert.equal(got(27), 'changed', 'live slot 0 overwritten after capture');
  assert.equal(display.objectMasks.get(2)?.name, 'mask_string');
  assert.equal(player.saveTitle, 'String Slot Title');
  assert.equal(player.selectionSaves.length, 1);
  const save = player.selectionSaves[0];
  assert.equal(save.title, 'String Slot Title');
  const savedLocals = new Map(save.vm.frames[0].locals);
  assert.equal(savedLocals.get('83.2097152000'), 'AあB');
  assert.equal(savedLocals.get('83.2097152002'), 'ｱｲAあ');
  assert.equal(savedLocals.get('83.2097152003'), 'abあい');
  assert.equal(savedLocals.get('83.2097152005'), 'abあい');
  assert.ok(commandPaths.includes('135.-1.2.0'));
  assert.ok(commandPaths.includes('74'));
  assert.ok(commandPaths.includes('1'));
  assert.equal(
    commandPaths.some((p) => p.startsWith('83.')),
    false,
    'cur_call string slot commands never fall through to the host router',
  );
});

test('VM cur_call intlist resize/get_size, cur_call.L set-list and story flag bank 29 clear compose with router mask/title/capture (cmd:83.2097152004.2 cmd:83.2097152007.2 cmd:83.2097152008.2 cmd:83.2097152008.9 cmd:83.0.1 cmd:29.10)', async () => {
  const {player, display} = makePlayerHarness();
  const b = makeBuilder();
  const local = (slot) => 2097152000 + slot;
  const forms = Array.from({length: 32}, () => 10);
  forms[4] = 11;
  forms[7] = 11;
  forms[8] = 11;
  b.declSlots(forms, {4: 3, 7: 3, 8: 3});

  // Slot 4: resize 3 -> 1 drops elements at and past the new size.
  b.assignInt([83, local(4), -1, 0], 40);
  b.assignInt([83, local(4), -1, 1], 41);
  b.assignInt([83, local(4), -1, 2], 42);
  b.execInto(10, [83, local(4), 2], vmPushInt(1), [10], 10);
  b.readInto(11, [83, local(4), -1, 0]);
  b.readInto(12, [83, local(4), -1, 1]);
  // Re-expanding the list must not resurrect the element dropped at index 1.
  b.execInto(9, [83, local(4), 2], vmPushInt(3), [10], 10);
  b.readInto(8, [83, local(4), -1, 1]);

  // Slot 7: resize 3 -> 2 keeps index 1 and drops index 2.
  b.assignInt([83, local(7), -1, 0], 70);
  b.assignInt([83, local(7), -1, 1], 71);
  b.assignInt([83, local(7), -1, 2], 72);
  b.execInto(13, [83, local(7), 2], vmPushInt(2), [10], 10);
  b.readInto(14, [83, local(7), -1, 1]);
  b.readInto(15, [83, local(7), -1, 2]);

  // Slot 8: get_size reports declared size, resize updates it and drops index 2.
  b.assignInt([83, local(8), -1, 0], 80);
  b.assignInt([83, local(8), -1, 1], 81);
  b.assignInt([83, local(8), -1, 2], 82);
  b.execInto(16, [83, local(8), 9], [], [], 10);
  b.execInto(17, [83, local(8), 2], vmPushInt(2), [10], 10);
  b.execInto(18, [83, local(8), 9], [], [], 10);
  b.readInto(19, [83, local(8), -1, 1]);
  b.readInto(20, [83, local(8), -1, 2]);

  // cur_call.L: set-list member 1 writes consecutive elements in bounds.
  b.execInto(
    21,
    [83, 0, 1],
    [...vmPushInt(0), ...vmPushInt(5), ...vmPushInt(6), ...vmPushInt(7)],
    [10, 10, 10, 10],
    10,
  );
  b.readInto(22, [83, 0, -1, 1]);
  b.readInto(23, [83, 0, -1, 2]);
  b.execInto(24, [83, 0, 9], [], [], 10);

  // Story flag bank 29 clear ([29,10]) removes only bank 29 keys.
  b.assignInt([29, -1, 0], 290);
  b.assignInt([29, -1, 3], 293);
  b.assignInt([30, -1, 0], 300);
  b.assignInt([26, -1, 0], 260);
  b.execInto(25, [29, 10], [], [], 10);
  b.readInto(26, [29, -1, 0]);
  b.readInto(27, [29, -1, 3]);
  b.readInto(28, [30, -1, 0]);
  b.readInto(29, [26, -1, 0]);

  // Real router mask/title/capture while the resized locals are live.
  b.execVoid([135, -1, 2, 0], vmPushStr(0), [20]);
  b.execVoid([74], vmPushStr(1), [20]);
  b.execInto(30, [1], [], [], 10);
  b.assignInt([83, local(8), -1, 0], 888);
  b.readInto(31, [83, local(8), -1, 0]);
  b.code.push(0x16);

  const scene = vmScene('lane4_slice4_lists', b.code, [
    'intlist_mask',
    'Intlist Slot Title',
  ]);
  const {vm, commandPaths} = makePlayerVm(player, {lane4_slice4_lists: scene}, ['lane4_slice4_lists'], {
    flagCounts: {flag: 32, globalFlag: 7, callFlag: 8},
  });
  await vm.run('lane4_slice4_lists', 0);
  const got = (slot) => vm.globals.get(`25.-1.${slot}`);

  assert.equal(got(10), 0, 'slot 4 resize returns 0');
  assert.equal(got(11), 40, 'slot 4 element 0 survives resize to 1');
  assert.equal(got(12), 0, 'slot 4 element 1 dropped when resized to 1');
  assert.equal(got(8), 0, 'slot 4 element 1 stays dropped after re-expanding to 3');
  assert.equal(got(9), 0, 'slot 4 re-expansion resize returns 0');
  assert.equal(got(13), 0, 'slot 7 resize returns 0');
  assert.equal(got(14), 71, 'slot 7 element 1 survives resize to 2');
  assert.equal(got(15), 0, 'slot 7 element 2 dropped when resized to 2');
  assert.equal(got(16), 3, 'slot 8 initial get_size is the declared size');
  assert.equal(got(17), 0, 'slot 8 resize returns 0');
  assert.equal(got(18), 2, 'slot 8 get_size reflects the resized length');
  assert.equal(got(19), 81, 'slot 8 in-bounds element 1 survives resize');
  assert.equal(got(20), 0, 'slot 8 element 2 dropped when resized to 2');
  assert.equal(got(21), 0, 'cur_call.L set-list returns 0');
  assert.equal(got(22), 6, 'cur_call.L set-list wrote element 1');
  assert.equal(got(23), 7, 'cur_call.L set-list wrote element 2');
  assert.equal(got(24), 8, 'cur_call.L get_size reports CALL_FLAG.CNT');
  assert.equal(got(25), 0, 'flag bank 29 clear returns 0');
  assert.equal(got(26), 0, 'flag bank 29 element 0 cleared by [29,10]');
  assert.equal(got(27), 0, 'flag bank 29 element 3 cleared by [29,10]');
  assert.equal(got(28), 300, 'flag bank 30 untouched by [29,10]');
  assert.equal(got(29), 260, 'flag bank 26 untouched by [29,10]');
  assert.equal(got(30), 0, 'selpoint succeeds');
  assert.equal(got(31), 888, 'live slot 8 element 0 overwritten after capture');
  assert.equal(display.objectMasks.get(2)?.name, 'intlist_mask');
  assert.equal(player.saveTitle, 'Intlist Slot Title');
  assert.equal(player.selectionSaves.length, 1);
  const save = player.selectionSaves[0];
  const savedLocals = new Map(save.vm.frames[0].locals);
  assert.equal(savedLocals.get('83.2097152004.-1.0'), 40);
  assert.equal(savedLocals.get('83.2097152007.-1.0'), 70);
  assert.equal(savedLocals.get('83.2097152008.-1.0'), 80);
  assert.equal(savedLocals.get('83.0.-1.1'), 6);
  assert.equal(savedLocals.get('83.0.-1.2'), 7);
  const savedGlobals = new Map(save.vm.globals);
  assert.equal(savedGlobals.has('29.-1.0'), false, 'cleared flag bank 29 is absent from the checkpoint');
  assert.equal(savedGlobals.get('30.-1.0'), 300);
  assert.ok(commandPaths.includes('135.-1.2.0'));
  assert.ok(commandPaths.includes('74'));
  assert.ok(commandPaths.includes('1'));
  assert.equal(
    commandPaths.some((p) => p.startsWith('83.')),
    false,
    'cur_call intlist commands never fall through to the host router',
  );
});

test('router message frame, joypad pressed edge, keylist is_down and EXCALL group hit/init compose through real display and input state (cmd:22 cmd:188.0.-1.*.1 cmd:24.-1.*.6 cmd:65.-1.*.6.-1.*.4 cmd:65.-1.*.1.6.-1.*.6)', async () => {
  const {player, display, calls, cmd} = makePlayerHarness();

  // Real SiglusDisplay.setMessageFrame -> siglusApplyMessageFrame.
  delete display.setMessageFrame;
  display.frameIndex = 0;
  display.portrait = {style: {}};
  display.controls = {hidden: false, style: {}, replaceChildren() {}};
  display.mwndLayout = {windowSize: [820, 210]};
  const filterLayer = {hidden: true};
  const wakuLayer = {hidden: true};
  display.wakuAssets = new Map([
    [
      4,
      {
        config: {filterConfigColor: false, filterConfigTr: false},
        filterLayer,
        filterFrame: undefined,
        wakuLayer,
      },
    ],
  ]);
  display.messageFilterOverrides = new Map();
  display.messageFrameOverrides = new Map();
  display.frameActionsByWaku = new Map();
  display.activeFrameActions = [];
  assert.equal(
    await player.command({path: [22], args: [4], named: [], scene: 'main', line: 1}),
    0,
  );
  assert.equal(display.frameIndex, 4, '22 applies the requested waku frame');
  assert.equal(wakuLayer.hidden, false, 'frame asset layer is shown');
  assert.equal(filterLayer.hidden, true, 'filter layer stays hidden');
  assert.equal(display.portrait.style.width, '820px');
  assert.equal(
    await player.command({path: [22], args: [], named: [], scene: 'main', line: 1}),
    0,
  );
  assert.equal(display.frameIndex, 0, '22 without args selects frame 0');

  // Joypad pressed edge (op 1) vs held (op 6) across real samplers.
  const buttons = Array.from({length: 16}, () => ({pressed: false, value: 0}));
  const padWith = (pressedIndex) => ({
    mapping: 'standard',
    axes: [0, 0, 0, 0],
    buttons: buttons.map((b, i) => ({
      ...b,
      pressed: i === pressedIndex,
      value: i === pressedIndex ? 1 : 0,
    })),
  });
  player.joypad.sample(padWith(0));
  assert.equal(await cmd([188, 0, -1, 4, 1]), 1, 'pad A press edge visible at 188.0.-1.*.1');
  assert.equal(await cmd([188, 0, -1, 4, 6]), 1, 'pad A held visible at op 6');
  player.joypad.sample(padWith(0));
  assert.equal(await cmd([188, 0, -1, 4, 1]), 0, 'pressed edge clears on the next sample');
  assert.equal(await cmd([188, 0, -1, 4, 6]), 1, 'still held after the edge clears');
  player.joypad.sample(padWith(-1));
  assert.equal(await cmd([188, 0, -1, 4, 1]), 0);
  assert.equal(await cmd([188, 0, -1, 4, 6]), 0, 'held clears after release');
  // Sample once more so the one-frame joypad release edge does not leak into
  // the keyboard confirm aggregation below.
  player.joypad.sample(padWith(-1));

  // Keyboard is_down (op 6) through real key edges plus confirm aggregation.
  display.recordKeyInput({target: null, keyCode: 13, type: 'keydown'});
  assert.equal(await cmd([24, 5]), 0, 'keylist.next samples the pending press');
  assert.equal(await cmd([24, -1, 13, 6]), 1, 'keylist is_down via 24.-1.*.6');
  assert.equal(await cmd([24, -1, 13, 1]), 1, 'keylist on_down edge');
  assert.equal(await cmd([86, 0, 5]), 0, 'held Return has not completed confirm down_up');
  display.recordKeyInput({target: null, keyCode: 13, type: 'keyup'});
  assert.equal(await cmd([24, 5]), 0);
  assert.equal(await cmd([24, -1, 13, 6]), 0, 'keylist is_down clears on release');
  assert.equal(await cmd([24, -1, 13, 4]), 1, 'keylist on_up edge');
  assert.equal(await cmd([86, 0, 5]), 1, 'Return release completes confirm op5');

  // EXCALL group sticky hit_no and indirect init lifecycle with real display
  // buttonState driven by hovered/pressed groups.
  delete display.buttonState;
  display.pressed = undefined;
  display.hovered = {group: 100002, id: 9};
  assert.equal(await cmd([65, 4]), 0, 'EXCALL alloc');
  assert.equal(player.excallAllocated, true);
  assert.equal(await cmd([65, -1, 9, 1, 6, -1, 2, 10], [7]), 0);
  assert.equal(player.activeGroups.has(100002), true);
  assert.equal(player.cancelGroups.has(100002), true);
  assert.equal(player.groupCancelSe.get(100002), 7);
  assert.equal(
    await cmd([65, -1, 9, 1, 6, -1, 2, 6]),
    9,
    'indirect get_hit_no records the live hovered id',
  );
  display.hovered = undefined;
  assert.equal(
    await cmd([65, -1, 9, 1, 6, -1, 2, 6]),
    9,
    'sticky hit_no survives hover release',
  );
  assert.equal(await cmd([65, 1, 6, -1, 2, 6]), 9, 'direct get_hit_no reads the sticky field');

  assert.equal(await cmd([65, 1, 6, -1, 2, 8], [33]), undefined);
  assert.equal(await cmd([65, 1, 6, -1, 2, 13], [34]), undefined);
  assert.equal(await cmd([65, 1, 6, -1, 2, 14], [35]), undefined);
  player.decisions.set(100002, 12);
  player.lastGroupResults.set(100002, 1);
  player.lastGroupActions.set(100002, 55);
  player.groupHitNos.set(100002, 9);
  player.groupPushedNos.set(100002, 8);
  display.hovered = {group: 100002, id: 9};
  assert.equal(await cmd([65, -1, 9, 1, 6, -1, 2, 4]), 0, 'indirect EXCALL group init');
  assert.equal(player.activeGroups.has(100002), false);
  assert.equal(player.cancelGroups.has(100002), false);
  assert.equal(player.groupCancelSe.has(100002), false);
  assert.equal(player.decisions.has(100002), false);
  assert.equal(player.lastGroupResults.has(100002), false, 'init clears the last result');
  assert.equal(player.lastGroupActions.has(100002), false, 'init clears the last action');
  assert.equal(player.groupHitNos.has(100002), false, 'init clears the sticky hit');
  assert.equal(player.groupPushedNos.has(100002), false, 'init clears the sticky pushed');
  assert.equal(player.groupProps.has('65.1.6.-1.2.8'), false);
  assert.equal(player.groupProps.has('65.1.6.-1.2.13'), false);
  assert.equal(player.groupProps.has('65.1.6.-1.2.14'), false);
  display.hovered = undefined;
  assert.equal(await cmd([65, 1, 6, -1, 2, 6]), -1, 'post-init get_hit_no has no sticky value');
  assert.equal(calls.syncButtonGroups.at(-1).includes(100002), false);
});

test('router clear_selpoint and capture free clear live selection/share state composed with selpoint, staging and capture (cmd:111 cmd:165)', async () => {
  const {player, display, calls, cmd} = makePlayerHarness();

  player.savePoint = {title: 'checkpoint'};
  const b = makeBuilder();
  b.execInto(0, [1], [], [], 10);
  b.execInto(1, [149], [], [], 10);
  b.execInto(2, [110], [], [], 10);
  b.code.push(0x16);
  const scene = vmScene('lane4_slice4_clear', b.code, []);
  const {vm} = makePlayerVm(player, {lane4_slice4_clear: scene}, ['lane4_slice4_clear']);
  await vm.run('lane4_slice4_clear', 0);
  const got = (slot) => vm.globals.get(`25.-1.${slot}`);

  assert.equal(got(0), 0, 'selpoint captures a real selection save');
  assert.equal(got(1), 0, '149 stages a checkpoint copy');
  assert.equal(got(2), 1, 'check_selpoint reports a stored selection save');
  assert.equal(player.selectionSaves.length, 1);
  assert.notEqual(player.stagedSelectionSave, player.savePoint);
  assert.equal(player.stagedSelectionSave.title, 'checkpoint');
  assert.equal(
    await player.command({path: [111], args: [], named: [], scene: 'main', line: 1}),
    0,
  );
  assert.equal(player.selectionSaves.length, 0, '111 clears selection saves');
  assert.equal(player.stagedSelectionSave, undefined, '111 clears the staged selection save');
  assert.equal(await cmd([110]), 0, 'check_selpoint reports empty after 111');
  assert.equal(
    await player.command({path: [111], args: [], named: [], scene: 'main', line: 1}),
    0,
  );

  const bytes = Uint8Array.from([9, 8, 7]);
  const captured = [];
  display.capturePng = async (x, y, options) => {
    captured.push([x, y, options]);
    return bytes;
  };
  player.objectsDirty = false;
  calls.renderObjects = 0;
  assert.equal(await cmd([80]), 0, 'capture updates the save point thumbnail');
  assert.equal(player.savePoint.thumbnail, 'thumb-url');
  assert.equal(await cmd([164]), 0, 'mode-5 capture stores shareCapture');
  assert.equal(player.shareCapture, bytes);
  assert.deepEqual(captured, [[0, 0, {overlay: undefined}]]);
  player.objectsDirty = true;
  assert.equal(await cmd([164]), 0, 'dirty objects render before mode-5 capture');
  assert.equal(calls.renderObjects, 1);
  assert.equal(player.shareCapture, bytes);
  assert.equal(
    await player.command({path: [165], args: [], named: [], scene: 'main', line: 1}),
    0,
  );
  assert.equal(player.shareCapture, undefined, '165 frees shareCapture');
  assert.equal(player.savePoint.thumbnail, 'thumb-url', '165 leaves the save point intact');
  assert.equal(
    await player.command({path: [165], args: [], named: [], scene: 'main', line: 1}),
    0,
  );
  assert.equal(player.shareCapture, undefined);
});
