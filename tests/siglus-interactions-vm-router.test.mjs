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
  };
  const config = new Map([
    ['SCREEN_SIZE', '1920,1080'],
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
