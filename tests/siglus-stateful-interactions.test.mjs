import {siglusPromoteWipeButtonGroups} from '../dist/engines/siglus/wipe-pipeline.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import {SiglusAudio, siglusVolumeGain} from '../dist/engines/siglus/audio.js';
import {
  SiglusDisplay,
  compositeReverseSubtract,
  evalObjectIntEvent,
  orderedObjects,
  serializeDrawObject,
} from '../dist/engines/siglus/display.js';
import {
  parseButtonSe,
  parseChrkoeNotLookName,
  parseDefaultMwndNo,
  parseDefaultSelMwndNo,
  parseEmojiTable,
  parseLayerOrders,
  parseLoadWipeConfig,
  parseMwndColors,
  parseMwndLayout,
  parseNoSaveObjectIds,
  parseSpaceHideObjectIds,
  parseWakuConfig,
  computeWakuButtonOrigin,
} from '../dist/engines/siglus/mwnd.js';
import {SiglusPlayer, resolveSiglusMovieSource} from '../dist/engines/siglus/player.js';
import {
  layoutSelbtnItems,
  parseSelbtnArgs,
  readSelbtnTemplate,
} from '../dist/engines/siglus/selbtn.js';
import {layoutObjectText} from '../dist/engines/siglus/object-text.js';
import {SiglusVm, parseSiglusFlagCounts} from '../dist/engines/siglus/vm.js';
import {SiglusJoypad} from '../dist/engines/siglus/joypad.js';
import {
  g00MaskValues,
  proceduralWipeMask,
  selectPcmEventIndex,
  wipeSoftness,
} from '../dist/engines/siglus/wipe.js';
import {parseCgTable} from '../dist/formats/siglus/cgtable.js';
import {unpackSiglusLz, xorByteInPlace, xorCycle} from '../dist/formats/siglus/compression.js';
import {SiglusDbs} from '../dist/formats/siglus/dbs.js';
import {G00Image} from '../dist/formats/siglus/g00.js';
import {cgmXor, dbsMask} from '../dist/formats/siglus/tables.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeBaseObject(overrides = {}) {
  return {
    name: 'sprite_a',
    frames: [],
    x: 0,
    y: 0,
    visible: true,
    pattern: 0,
    transparency: 255,
    ...overrides,
  };
}

test('disc-118 and disc-120: speaker nameplate placement, visibility, and DOM palette', () => {
  const config = new Map([
    ['MWND.000.NAME_WINDOW_POS', '581, 47'],
    ['MWND.000.NAME_WINDOW_SIZE', '571, 52'],
    ['MWND.000.NAME_WINDOW_ALIGN', '1'],
    ['MWND.000.NAME_MESSAGE_POS', '62, 7'],
    ['MWND.000.NAME_MOJI_COLOR', '21'],
    ['MWND.000.NAME_FUCHI_COLOR', '0'],
    ['MWND.000.NAME_WAKU_NO', '1'],
    ['COLOR_TABLE.021', '64, 95, 155'],
    ['COLOR_TABLE.000', '255, 255, 255'],
  ]);
  const element = () => ({
    style: {setProperty() {}},
    dataset: {},
    classList: {toggle() {}},
    replaceChildren(...children) {
      this.children = children;
    },
  });
  const graphic = {width: 571, height: 52, x: 0, y: 0, centerX: 0, centerY: 0};
  const node = element();
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    config,
    message: element(),
    speaker: element(),
    text: element(),
    nativeText: element(),
    nameplate: element(),
    wakuAssets: new Map([[1, {config: {}, filterFrame: graphic}]]),
    textMode: 'dom',
    messageShadow: 2,
    currentName: '',
    applyMessageFrame() {},
    positionMessageButtons() {},
    alignDomText() {},
    paintMessageText() {},
    setTextSize() {
      this.messageTextSize = 38;
      this.styleMessageText();
    },
    node: () => node,
    paintMessageFilter() {},
  });
  display.selectMessageWindow(0);
  assert.equal(display.nameplate.hidden, true);
  display.name('有一');
  assert.equal(display.nameplate.hidden, false);
  assert.equal(node.style.left, '296px');
  assert.equal(node.style.top, '47px');
  assert.equal(display.speaker.style.left, '581px');
  assert.equal(display.speaker.style.color, 'rgb(64,95,155)');
  assert.match(display.speaker.style.textShadow, /rgb\(255,255,255\)/);
  display.name('');
  assert.equal(display.nameplate.hidden, true);
  display.textMode = 'native';
  display.name('有一');
  assert.equal(display.nameplate.hidden, false);
  assert.equal(display.speaker.hidden, true);
});

test('disc-129: creating an edit box focuses it after it is mounted', (t) => {
  const events = [];
  const input = {
    style: {},
    setAttribute() {},
    addEventListener() {},
    focus(options) {
      events.push(['focus', options]);
    },
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {createElement: () => input},
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    edits: new Map(),
    editLayer: {
      append(node) {
        events.push(['append', node]);
      },
    },
  });
  assert.equal(
    display.editBox(
      0,
      0,
      (index) => [4, 8, 90, 30, 20][index],
      () => '',
    ),
    0,
  );
  assert.deepEqual(events, [
    ['append', input],
    ['focus', {preventScroll: true}],
  ]);
});

function makeMockPlayer(overrides = {}) {
  const config = new Map([
    ['SCREEN_SIZE', '1920, 1080'],
    ['OBJECT.CNT', '64'],
    ['MWND.CNT', '2'],
    ['MWND.000.WAKU_NO', '0'],
    ['WAKU.000.BTN.000.TYPE', '"save"'],
    ['WAKU.000.BTN.001.TYPE', '"load"'],
    ['SAVE.CNT', '10'],
    ['QUICK_SAVE.CNT', '5'],
    ['JOYPAD.ALLOW_JOYPAD_MODE', '1'],
  ]);
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    config,
    width: 1920,
    height: 1080,
    windowIndex: 0,
    messageTextColors: new Map(),
    messageButtonStates: new Map(),
    currentText: [],
    activeFrameActions: [],
    frameActionsByWaku: new Map(),
    message: {hidden: false, style: {}},
    buttonState: () => -1,
    objectGraphic: async (name, pat = 0) => ({name, width: 64, height: 48, pattern: pat}),
    graphicCutCount: async () => 4,
    setMessageFont() {},
    setMessageDisplayed() {},
    sampleInput() {},
    finishMessageSlide() {},
    clearText() {},
    setMessageSlide() {},
    selectMessageWindow() {},
    setTextSize() {},
    name() {},
    pageControls() {},
    clearSystemObjects() {},
    syncObjectButtonGroups() {},
    isMessageOpen() {
      return !this.message.hidden;
    },
    setMessageFrameFile: async () => {},
    setMessageFilterFile: async () => {},
  });
  return Object.assign(Object.create(SiglusPlayer.prototype), {
    game: {config, pack: {commandNames: [], commandScenes: [], sceneNames: ['main']}},
    display,
    objects: [new Map(), new Map()],
    systemObjects: new Map(),
    systemBackObjects: new Map(),
    messageFaces: new Map(),
    messageOpenAnimations: new Map(),
    messageCloseAnimations: new Map(),
    messageFrameFiles: new Map(),
    messageFilterFiles: new Map(),
    mwndWindowOverrides: new Map(),
    excallAllocated: false,
    systemCallDepth: 0,
    excallJoypadModeOverride: -1,
    joypadModeOverride: -1,
    messageFont: {name: 'Default', bold: false, shadow: 0},
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    groupProps: new Map(),
    excallFlags: new Map(),
    backButtonGroups: new Map(),
    localExtraSwitches: new Map(),
    localExtraSwitchEnable: new Map(),
    localExtraSwitchExist: new Map(),
    localExtraModeValues: new Map(),
    localExtraModeEnable: new Map(),
    localExtraModeExist: new Map(),
    voiceMode: 0,
    voiceSpeedSwitches: [false, false, false],
    voiceSpeedRate: 100,
    autoEnabled: false,
    scriptAutoMode: false,
    readFlags: new Map(),
    pageReadFlags: [],
    pageVoices: [],
    backlog: [],
    options: new Map(),
    sceneCounters: new Map(),
    systemCounters: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    endingFrameActions: new Set(),
    pendingFrameWatchers: new Set(),
    pendingButtonCalls: [],
    decisions: new Map(),
    messageFaces: new Map(),
    namaeIds: new Map(),
    namaeValues: new Map(),
    namaeAliases: new Map(),
    saves: new Map(),
    quickSaves: new Map(),
    endSaves: new Map(),
    innerSaves: new Map(),
    selectionSaves: [],
    lastKoeNo: -1,
    lastKoeChar: -1,
    disabledMessageButtons: new Set(),
    mwndBtnTouchEnabled: true,
    historyOpen: false,
    renderObjects: async () => {},
    sampleInputNow() {},
    delay: async () => 0,
    pruneDeadButtonGroups() {},
    releaseUnusedObjectMovies() {},
    ...overrides,
  });
}

test('Auto Skip menu availability follows Gameexe and both syscom flags', async () => {
  const player = makeMockPlayer({autoSkipEnabled: false});
  const sys = (member, ...args) => player.command({path: [63, member], args, named: []});
  assert.equal(await sys(213), 1, 'both flags default to enabled');

  const configured = makeMockPlayer();
  configured.game.config.set('SYSCOMMENU.AUTO_SKIP', '0, 1, "Auto Skip"');
  const configSys = (member, ...args) => configured.command({path: [63, member], args, named: []});
  assert.equal(await configSys(210), 1);
  assert.equal(await configSys(212), 0);
  assert.equal(await configSys(213), 0);
  await configSys(211, -1);
  assert.equal(await configSys(213), 1);
  await configSys(209, 0);
  assert.equal(await configSys(213), 0);
  await configSys(5);
  assert.equal(await configSys(210), 1);
  assert.equal(await configSys(212), 0);
  assert.equal(await sys(208), 0, 'menu presence does not start Auto Skip');
});

test('Auto Mode menu flags control authored Auto buttons independently of active mode', async () => {
  const player = makeMockPlayer({autoEnabled: false});
  player.game.config.set('SYSCOMMENU.AUTO_MODE', '1, 0, "Auto Mode"');
  const sys = (member, ...args) => player.command({path: [63, member], args, named: []});
  const button = {id: 0, type: 'auto_mode', state: 0};
  assert.equal(await sys(220), 0);
  assert.equal(await sys(217), 0);
  assert.equal(await sys(219), 1);
  assert.equal(player.frameActionState(button, false), 'disabled');
  await sys(216, 1);
  assert.equal(await sys(220), 1);
  assert.equal(player.frameActionState(button, false), 'enabled');
  await sys(214, 1);
  await sys(218, 0);
  assert.equal(await sys(220), 0);
  assert.equal(await sys(215), 1);
  assert.equal(player.frameActionState({...button, state: 1}, false), 'disabled');
  await sys(5);
  assert.equal(await sys(217), 0);
  assert.equal(await sys(219), 1);
});

test('Hide Message Window combines Gameexe flags with the script prohibition', async () => {
  const player = makeMockPlayer();
  player.game.config.set('SYSCOMMENU.HIDE_MWND', '0, 1, "Hide Window"');
  const sys = (member, ...args) => player.command({path: [63, member], args, named: []});
  const script = (member) => player.command({path: [64, member], args: [], named: []});
  const button = {id: 0, type: 'close_mwnd'};
  assert.equal(await sys(227), 0);
  assert.equal(await sys(224), 1);
  assert.equal(await sys(226), 0);
  assert.equal(player.frameActionState(button, false), 'disabled');
  await sys(225, 1);
  assert.equal(await sys(227), 1);
  assert.equal(player.frameActionState(button, false), 'enabled');
  await script(46);
  assert.equal(await sys(227), 0);
  assert.equal(player.frameActionState(button, false), 'disabled');
  await script(47);
  assert.equal(await sys(227), 1);
  await sys(223, 0);
  assert.equal(await sys(224), 0);
  assert.equal(await sys(227), 0);
  await sys(5);
  assert.equal(await sys(224), 1);
  assert.equal(await sys(226), 0);
});

test('Read Skip requires an available menu and a read page or an unread-skip setting', async () => {
  const player = makeMockPlayer({pageAlreadyRead: true, skipAllowed: true, readSkipEnabled: false});
  player.game.config.set('SYSCOMMENU.READ_SKIP', '1, 0, "Read Skip"');
  const sys = (member, ...args) => player.command({path: [63, member], args, named: []});
  const button = {id: 0, type: 'read_skip', state: 0};

  assert.equal(await sys(206), 0);
  assert.equal(await sys(203), 0);
  assert.equal(await sys(205), 1);
  await sys(200, 1);
  assert.equal(await sys(201), 0);
  assert.equal(player.frameActionState(button, false), 'disabled');
  await sys(202, 1);
  player.skipAllowed = false;
  assert.equal(await sys(206), 1, 'the Control key restriction applies independently');
  assert.equal(player.frameActionState(button, false), 'enabled');
  player.pageAlreadyRead = false;
  assert.equal(await sys(206), 0);
  player.skipUnreadOverride = true;
  assert.equal(await sys(206), 1);
  player.skipUnreadOverride = false;
  player.game.config.set('CONFIG.SKIP_UNREAD_MESSAGE.ONOFF', '1');
  assert.equal(await sys(206), 1);
  await sys(204, 0);
  assert.equal(await sys(206), 0);
  await sys(5);
  assert.equal(await sys(203), 0);
  assert.equal(await sys(205), 1);
});

test('total play time advances, persists per game and normalizes the five components', async (t) => {
  let now = 100;
  t.mock.method(performance, 'now', () => now);
  const stored = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => stored.get(key) ?? null,
      setItem: (key, value) => stored.set(key, value),
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  const values = new Map();
  const create = () => {
    const player = makeMockPlayer({
      vm: {assign: ([index], value) => values.set(index, value), currentPosition: () => undefined},
      unhandledCommands: new Map(),
    });
    player.game.saveKey = 'test-play-time';
    return player;
  };
  const run = (player, member, args) => player.command({path: [63, member], args, named: []});
  const refs = [[0], [1], [2], [3], [4]];
  const player = create();
  await run(player, 229, [2, 25, 0, 59, 1500]);
  await run(player, 199, refs);
  assert.deepEqual([...values.values()], [3, 1, 1, 0, 500]);
  now += 2500;
  await run(player, 199, refs);
  assert.deepEqual([...values.values()], [3, 1, 1, 3, 0]);
  player.persistPlayTime();

  const next = create();
  await run(next, 199, refs);
  assert.deepEqual([...values.values()], [3, 1, 1, 3, 0]);
  await run(next, 229, [2147483647, 0, 0, 0, 1]);
  await run(next, 199, refs);
  assert.deepEqual([...values.values()], [2147483647, 0, 0, 0, 1]);
  await run(next, 229, [0, 0, 0, 0, -1001]);
  await run(next, 199, refs);
  assert.deepEqual([...values.values()], [0, 0, 0, -1, -1]);
  const other = create();
  other.game.saveKey = 'separate-game';
  await run(other, 199, refs);
  assert.deepEqual([...values.values()], [0, 0, 0, 0, 0]);
});

test('Siglus logarithms use the single-precision log2 divisor and signed conversion overflow', async () => {
  const player = makeMockPlayer();
  const math = (member, ...args) => player.command({path: [39, member], args, named: []});
  assert.equal(await math(20, 2, 1), 0);
  assert.equal(await math(20, 1024, 1), 9);
  assert.equal(await math(20, 3, 1_000_000_000), 1_584_962_496);
  assert.equal(await math(19, 5, 50_000), 80_471);
  assert.equal(await math(21, 5, 50_000), 34_948);
  for (const member of [19, 20, 21]) {
    assert.equal(await math(member, 2147483647, 2147483647), -2147483648);
    assert.equal(await math(member, 2147483647, -2147483647), -2147483648);
    assert.equal(await math(member, -7, 50), 0);
  }
});

test('Save menu requires both flags and an available checkpoint', async () => {
  const player = makeMockPlayer({saveEnabled: true, savePoint: {title: 'checkpoint'}});
  player.game.config.set('SYSCOMMENU.SAVE', '0, 1, "Save"');
  const sys = (member, ...args) => player.command({path: [63, member], args, named: []});
  const button = {id: 0, type: 'save'};
  assert.equal(await sys(255), 0);
  assert.equal(await sys(252), 1);
  assert.equal(await sys(254), 0);
  assert.equal(player.frameActionState(button, false), 'disabled');
  await sys(253, 1);
  assert.equal(await sys(255), 1);
  assert.equal(player.frameActionState(button, false), 'enabled');
  player.savePoint = undefined;
  assert.equal(await sys(255), 0);
  player.savePoint = {title: 'checkpoint'};
  await sys(251, 0);
  assert.equal(await sys(255), 0);
  await sys(5);
  assert.equal(await sys(252), 1);
  assert.equal(await sys(254), 0);
});

test('Load menu availability is independent of save slots', async () => {
  const player = makeMockPlayer({loadEnabled: true});
  player.game.config.set('SYSCOMMENU.LOAD', '0, 1, "Load"');
  const sys = (member, ...args) => player.command({path: [63, member], args, named: []});
  const button = {id: 0, type: 'load'};
  assert.equal(await sys(262), 0);
  assert.equal(await sys(259), 1);
  assert.equal(await sys(261), 0);
  assert.equal(player.frameActionState(button, false), 'disabled');
  await sys(260, 1);
  assert.equal(await sys(262), 1);
  assert.equal(player.frameActionState(button, false), 'enabled');
  assert.equal(player.frameActionState({...button, type: 'qload'}, false), 'disabled');
  player.quickSaves.set(0, {title: 'quick save'});
  assert.equal(player.frameActionState({...button, type: 'qload'}, false), 'enabled');
  await sys(258, 0);
  assert.equal(await sys(262), 0);
  assert.equal(player.frameActionState({...button, type: 'qload'}, false), 'disabled');
  await sys(5);
  assert.equal(await sys(259), 1);
  assert.equal(await sys(261), 0);
});

test('Message Back menu checks its flags, history entries, and the script prohibition', async () => {
  const entry = {name: '', text: [{text: 'line'}], voices: []};
  const player = makeMockPlayer({backlog: [entry], msgBackEnabled: true});
  player.game.config.set('SYSCOMMENU.MSG_BACK', '0, 1, "History"');
  const sys = (member, ...args) => player.command({path: [63, member], args, named: []});
  const script = (member) => player.command({path: [64, member], args: [], named: []});
  const button = {id: 0, type: 'msg_log'};
  assert.equal(await sys(198), 0);
  assert.equal(await sys(195), 1);
  assert.equal(await sys(197), 0);
  assert.equal(player.frameActionState(button, false), 'disabled');
  await sys(196, 1);
  assert.equal(await sys(198), 1);
  assert.equal(player.frameActionState(button, false), 'enabled');
  await script(12);
  assert.equal(await sys(198), 0);
  await script(13);
  player.backlog.length = 0;
  assert.equal(await sys(198), 0);
  player.backlog.push(entry);
  await sys(194, 0);
  assert.equal(await sys(198), 0);
  await sys(5);
  assert.equal(await sys(195), 1);
  assert.equal(await sys(197), 0);
});

test('slow dialogue exposes the message buttons before showing the page wait icon', async () => {
  const player = makeMockPlayer({
    messageButtonsEnabled: true,
    loadEnabled: true,
    system: new Map(),
    vm: {},
  });
  const display = player.display;
  const action = {id: 1, type: 'load', state: 0};
  const button = {disabled: true};
  const menus = [];
  let icon = false;
  let text = '';
  Object.assign(display, {
    frameIndex: 0,
    controls: {hidden: true},
    activeFrameActions: [{action, button, pointerState: 'normal', refresh() {}}],
    pageControls: SiglusDisplay.prototype.pageControls,
    updateWaitIcon: (visible) => {
      icon = visible;
    },
    appendRun: (first) => {
      text = first;
      return {
        reveal: (value) => {
          text = value;
        },
      };
    },
  });
  player.delay = () =>
    new Promise((resolve) => {
      player.wait = resolve;
    });
  player.playButtonSound = async () => {};
  player.callSystemScene = async (scene) => {
    // Native WAKU controls remain visible (for EXCALL capture) while inert and detached.
    assert.equal(display.controls.hidden, false);
    assert.equal(display.controls.inert, true);
    assert.equal(display.activateFrameAction, undefined);
    menus.push(scene);
  };

  const printing = player.revealRun('Hello', Array.from('Hello'), 20, false);
  assert.equal(text, 'H');
  assert.equal(display.controls.hidden, false);
  assert.equal(button.disabled, false);
  assert.equal(icon, false);
  display.activateFrameAction(action);
  await printing;

  player.delay = async () => {
    assert.equal(display.controls.hidden, false);
    assert.equal(icon, true);
    return 1;
  };
  await player.waitAtPage();
  assert.equal(text, 'Hello');
  assert.deepEqual(menus, ['LOAD_SCENE']);
  assert.equal(display.controls.hidden, false);
  assert.equal(icon, false);
});

test('Stateful interaction: seeded object + intEvent + wipe + save/load round-trip preserves mid-animation state', async () => {
  const rng = mulberry32(0x51610501);
  const player = makeMockPlayer();
  const call = (path, ...args) => player.command({path, args, named: []});

  for (let seedStep = 0; seedStep < 25; seedStep++) {
    const objId = Math.floor(rng() * 8);
    const x = Math.floor(rng() * 1200) - 200;
    const y = Math.floor(rng() * 800) - 100;
    const tr = Math.floor(rng() * 256);
    const duration = 200 + Math.floor(rng() * 800);

    // Mutate story front object (38.2.-1.<objId>.*)
    const obj = makeBaseObject({x, y, transparency: tr, sourceClipBounds: [0, 0, 64, 48]});
    player.objects[0].set(objId, obj);

    // Start x_eve (51.0) and tr_eve (72.0) and sourceClip bottom event (157.0)
    const targetX = x + 120;
    const targetTr = Math.max(0, Math.min(255, 255 - tr));
    await call([38, 2, -1, objId, 51, 0], targetX, duration, 0, 0);
    await call([38, 2, -1, objId, 72, 0], targetTr, duration, 0, 0);
    await call([38, 2, -1, objId, 157, 0], 32, duration, 0, 0);

    assert.equal(
      await call([38, 2, -1, objId, 51, 5]),
      1,
      `step ${seedStep}: x_eve must be active`,
    );
    assert.equal(
      await call([38, 2, -1, objId, 72, 5]),
      1,
      `step ${seedStep}: tr_eve must be active`,
    );

    // Interleave procedural wipe mask generation across supported wipe families
    const wipeTypes = [10, 11, 60, 70, 80, 100, 101, 102, 110, 120, 150];
    const wipeType = wipeTypes[seedStep % wipeTypes.length];
    const mask = proceduralWipeMask(wipeType, 16, 12, [seedStep % 9, 1, seedStep & 1]);
    assert.ok(mask && mask.values.length === 16 * 12, `wipe type ${wipeType} mask shape`);

    // Capture serialized object mid-animation (at +50ms) and restore via deserializeDrawObject
    const startedAt = obj.opacityStarted ?? performance.now();
    obj.offsetEvents = {
      x: new Map([
        [0, {from: x, started: startedAt, time: {duration, delay: 0, easing: 'linear'}}],
      ]),
    };
    obj.offsetEventCounts = {x: 1};
    obj.positionOffsets = {x: [targetX]};
    const midNow = startedAt + 50;
    const saved = serializeDrawObject(obj, midNow);
    assert.ok(saved.opacity, 'serialized tr_eve (opacity) preserved mid-animation');
    assert.ok(
      saved.offsetEvents?.x?.length === 1,
      'serialized x offsetEvent preserved mid-animation',
    );

    const restored = await player.deserializeDrawObject(saved);
    assert.equal(restored.x, targetX);
    assert.equal(restored.transparency, targetTr);
    assert.deepEqual(restored.opacity, obj.opacity);
    assert.equal(restored.offsetEvents?.x?.get(0)?.from, x);

    // Ending events clears active status cleanly
    player.objects[0].set(objId, restored);
    await call([38, 2, -1, objId, 72, 3]);
    assert.equal(await call([38, 2, -1, objId, 72, 5]), 0);
  }
});

test('Stateful interaction: EXCALL entry/exit isolates systemObjects, fonts, button groups, and frame_actions from story state', async () => {
  const rng = mulberry32(0x51610502);
  const player = makeMockPlayer();
  // #79: frame_action starts now resolve commands before storing — provide
  // the tick commands in the global table so both actions store.
  player.game.pack = {
    commandNames: ['$$story_tick', '$$excall_tick'],
    commandScenes: [0, 0],
    sceneNames: ['story_scene', 'excall_scene'],
    scene: (name) => ({
      commandNames: name === 'excall_scene' ? ['$$excall_tick'] : ['$$story_tick'],
    }),
  };
  const call = (path, ...args) => player.command({path, args, named: []});

  for (let round = 0; round < 12; round++) {
    // Establish story objects, story font override, story button group, and story frame_action
    player.objects[0].set(
      round,
      makeBaseObject({x: 100 + round, y: 200, button: {id: round, group: 5}}),
    );
    player.activeGroups.add(5);
    await call([64, 87], `StoryFont_${round}`);
    player.startFrameAction([53, -1, 0], 'story_scene', 0, '$$story_tick', [], false);

    // Enter EXCALL modal scope
    player.excallAllocated = true;
    player.systemCallDepth = 1;
    player.systemObjects.set(
      0,
      makeBaseObject({x: 500 + Math.floor(rng() * 100), y: 50, button: {id: 1, group: 100001}}),
    );
    player.activeGroups.add(100001);
    await call([65, 13, 87], `ExcallFont_${round}`);
    await call([65, 13, 98], 0); // excall joypad override = 0
    player.startFrameAction([65, 1, 53, -1, 0], 'excall_scene', 1, '$$excall_tick', [], false);

    // Verify EXCALL font & objects do NOT pollute story state
    assert.equal(await call([64, 88]), `StoryFont_${round}`);
    assert.equal(await call([65, 13, 88]), `ExcallFont_${round}`);
    assert.equal(player.objects[0].get(round)?.x, 100 + round);

    // Exit EXCALL via releaseSystemObjects() (async: ends frame actions first)
    await player.releaseSystemObjects();
    player.systemCallDepth = 0;

    assert.equal(player.excallAllocated, false);
    assert.equal(player.systemObjects, undefined);
    // Story object, story font, story button group (<100000), and story frame_action MUST survive EXCALL exit intact!
    assert.equal(player.objects[0].get(round)?.x, 100 + round);
    assert.equal(
      player.activeGroups.has(5),
      true,
      `round ${round}: story button group 5 must survive EXCALL exit`,
    );
    assert.equal(
      player.activeGroups.has(100001),
      false,
      `round ${round}: EXCALL button group 100001 must be cleared`,
    );
    assert.equal(await call([64, 88]), `StoryFont_${round}`);
    assert.ok(
      [...player.frameActions.values()].some((a) => a.command === '$$story_tick'),
      `round ${round}: story frame_action must survive EXCALL exit`,
    );
    assert.equal(
      [...player.frameActions.values()].some((a) => a.command === '$$excall_tick'),
      false,
      `round ${round}: EXCALL frame_action must be cleaned up on release`,
    );
    // Re-allocate systemObjects Map for next EXCALL round
    player.systemObjects = new Map();
    player.systemBackObjects = new Map();
  }
});

test('Stateful interaction: counter start/pause/resume/stop and save/copy/swap invariants across seeded interleavings', async () => {
  const rng = mulberry32(0x51610503);
  const player = makeMockPlayer({
    writeSlot: async (map, idx, data) => {
      map.set(idx, data);
    },
    updateSlots: async (entries) => {
      for (const [map, idx, data] of entries) {
        if (data === undefined) map.delete(idx);
        else map.set(idx, data);
      }
    },
  });
  const call = (path, ...args) => player.command({path, args, named: []});

  // Counter lifecycle: set(0), get(1), reset(2), start(3), pause(4), resume(5), check_active(14)
  for (let i = 0; i < 10; i++) {
    const id = i % 4;
    await call([40, -1, id, 3]); // start
    assert.equal(await call([40, -1, id, 14]), 1, `counter ${id} active after start`);
    await call([40, -1, id, 4]); // pause
    assert.equal(await call([40, -1, id, 14]), 0, `counter ${id} inactive while paused`);
    await call([40, -1, id, 5]); // resume
    assert.equal(await call([40, -1, id, 14]), 1, `counter ${id} active after resume`);
    await call([40, -1, id, 2]); // reset
    assert.equal(await call([40, -1, id, 14]), 0, `counter ${id} inactive after reset`);
  }

  // Unified save copy (63.67) and swap (63.22) preserve exact slot bijection
  player.saves.set(0, {version: 1, title: 'S0'});
  player.saves.set(1, {version: 1, title: 'S1'});
  player.quickSaves.set(0, {version: 1, title: 'Q0'});
  for (let step = 0; step < 15; step++) {
    const a = Math.floor(rng() * 3);
    const b = 10 + Math.floor(rng() * 2); // quick slot 0 or 1
    const beforeA = player.saves.get(a)?.title;
    const beforeB = player.quickSaves.get(b - 10)?.title;
    if (step % 2 === 0) {
      await call([63, 22], a, b);
      assert.equal(player.saves.get(a)?.title, beforeB);
      assert.equal(player.quickSaves.get(b - 10)?.title, beforeA);
    } else if (beforeA !== undefined) {
      assert.equal(await call([63, 67], a, b), 1);
      assert.equal(player.quickSaves.get(b - 10)?.title, beforeA);
    }
  }
});

test('Stateful interaction: read-only queries and no-op writes NEVER trigger objectsDirty or systemObjectsDirty', async () => {
  const rng = mulberry32(0x51610504);
  const obj = makeBaseObject({
    x: 320,
    y: 180,
    pattern: 2,
    transparency: 200,
    visible: true,
    button: {id: 7, group: 100001},
    frames: [
      {width: 100, height: 50},
      {width: 120, height: 60},
      {width: 140, height: 70},
    ],
  });
  const player = makeMockPlayer({
    excallAllocated: true,
    objects: [new Map([[3, obj]]), new Map()],
    systemObjects: new Map([[3, {...obj, frames: obj.frames}]]),
    systemBackObjects: new Map([[3, {...obj, frames: obj.frames}]]),
    objectsDirty: false,
    systemObjectsDirty: false,
  });
  const call = (path, ...args) => player.command({path, args, named: []});

  for (let i = 0; i < 40; i++) {
    const pick = Math.floor(rng() * 8);
    if (pick === 0)
      await call([38, 2, -1, 3, 24]); // get_size_x
    else if (pick === 1)
      await call([38, 2, -1, 3, 25]); // get_size_y
    else if (pick === 2)
      await call([38, 2, -1, 3, 123]); // get_button_hit_state
    else if (pick === 3)
      await call([38, 2, -1, 3, 188]); // get_button_no
    else if (pick === 4)
      await call([38, 2, -1, 3, 51, 5]); // x_eve.check
    else if (pick === 5)
      await call([65, 1, 2, -1, 3, 72, 5]); // excall tr_eve.check
    else if (pick === 6)
      await call([38, 2, 3]); // stage.object.cnt
    else {
      // Property reads on x(3), y(4), pattern(1), transparency(27)
      assert.equal(player.property([38, 2, -1, 3, 3]), 320);
      assert.equal(player.property([38, 2, -1, 3, 4]), 180);
      assert.equal(player.property([38, 2, -1, 3, 1]), 2);
      assert.equal(player.property([38, 2, -1, 3, 27]), 200);
      // No-op writes (identical values) MUST NOT dirty stage
      player.property([38, 2, -1, 3, 0], 1); // visible already true
      player.property([38, 2, -1, 3, 3], 320);
      player.property([38, 2, -1, 3, 4], 180);
      player.property([38, 2, -1, 3, 1], 2);
      player.property([38, 2, -1, 3, 27], 200);
    }
    assert.equal(
      player.objectsDirty,
      false,
      `iter ${i} pick ${pick}: read-only query dirtied objectsDirty`,
    );
    assert.equal(
      player.systemObjectsDirty,
      false,
      `iter ${i} pick ${pick}: read-only query dirtied systemObjectsDirty`,
    );
  }

  // Real write MUST dirty objectsDirty
  player.property([38, 2, -1, 3, 3], 400);
  assert.equal(player.objectsDirty, true);
});

test('Stateful interaction: mwnd text color, vertical layout, wipe/audio curves, and format edge invariants', () => {
  // 1. DirectSound volume curve (audio.ts)
  assert.equal(siglusVolumeGain(0), 0);
  assert.equal(siglusVolumeGain(-0.5), 0);
  assert.equal(siglusVolumeGain(Number.NaN), 0);
  assert.equal(siglusVolumeGain(1), 1);
  assert.equal(siglusVolumeGain(1.5), 1);
  const gHalf = siglusVolumeGain(0.5);
  const gQuarter = siglusVolumeGain(0.25);
  assert.ok(
    gQuarter > 0 && gQuarter < gHalf && gHalf < 1,
    `monotonic curve: ${gQuarter} < ${gHalf} < 1`,
  );
  // 0.5^2.5 ≈ 0.1768
  assert.ok(Math.abs(gHalf - Math.pow(0.5, 2.5)) < 0.01);

  // 2. Wipe softness table & PCM event 1x/2x weighted selector
  assert.equal(wipeSoftness(-1), 0);
  assert.equal(wipeSoftness(0), 0);
  assert.equal(wipeSoftness(1), 0.5);
  assert.equal(wipeSoftness(2), 0.75);
  assert.equal(wipeSoftness(99), 1);
  // With probs [10, 10] and previousIndex=0, weights are [10, 20] (total=30): r=0.33->0, r=0.34->1
  assert.equal(
    selectPcmEventIndex([10, 10], 0, () => 0.3),
    0,
  );
  assert.equal(
    selectPcmEventIndex([10, 10], 0, () => 0.35),
    1,
  );
  assert.equal(selectPcmEventIndex([], -1), -1);

  // 3. g00MaskValues reverse polarity
  const bgra = Uint8Array.of(0, 0, 255, 255, 255, 255, 255, 255); // red (lum=76), white (lum=255)
  const fwd = g00MaskValues(bgra, 2, 1, false);
  const rev = g00MaskValues(bgra, 2, 1, true);
  assert.equal(fwd[0], 76);
  assert.equal(fwd[1], 255);
  assert.equal(rev[0], 255 - 76);
  assert.equal(rev[1], 0);

  // 4. MWND layout & WAKU button anchor modes 0..3
  const cfg = new Map([
    ['SCREEN_SIZE', '1280, 720'],
    ['MWND.000.WINDOW_POS', '100, 500'],
    ['MWND.000.WINDOW_SIZE', '1080, 200'],
    ['MWND.000.NAME_EXTEND_TYPE', '0'],
    ['MWND.000.NAME_WINDOW_ALIGN', '2'],
    ['MWND.000.NAME_WINDOW_POS', '40, -30'],
    ['MWND.000.NAME_MESSAGE_POS', '12, 8'],
  ]);
  const layout = parseMwndLayout(cfg, 0);
  assert.equal(layout.nameAnchorX, 28); // 40 - 12 (align 2 subtracts NAME_MESSAGE_POS.x)
  assert.equal(layout.nameAnchorY, -22); // -30 + 8
  const sp = {x: 0, y: 0, centerX: 0, centerY: 0};
  assert.deepEqual(computeWakuButtonOrigin(0, [100, 500], [1080, 200], 10, 20, sp), {
    left: 110,
    top: 520,
  });
  assert.deepEqual(computeWakuButtonOrigin(1, [100, 500], [1080, 200], 10, 20, sp), {
    left: 1170,
    top: 520,
  });
  assert.deepEqual(computeWakuButtonOrigin(2, [100, 500], [1080, 200], 10, 20, sp), {
    left: 110,
    top: 680,
  });
  assert.deepEqual(computeWakuButtonOrigin(3, [100, 500], [1080, 200], 10, 20, sp), {
    left: 1170,
    top: 680,
  });

  // 5. Compression: xorByteInPlace (aligned + unaligned) & unpackSiglusLz overlapping RLE distance=1
  const buf = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  const sub = buf.subarray(1, 10); // unaligned byteOffset=1, length=9
  xorByteInPlace(sub, 0x39);
  assert.deepEqual(
    [...sub],
    [2, 3, 4, 5, 6, 7, 8, 9, 10].map((v) => v ^ 0x39),
  );
  xorByteInPlace(sub, 0x39);
  assert.deepEqual([...sub], [2, 3, 4, 5, 6, 7, 8, 9, 10]);

  // LZSS: literal 0x41 ('A'), then back-ref distance=1 count=5 (word = (1 << 4) | (5 - 2) = 0x13)
  const lz = new Uint8Array(8 + 1 + 1 + 2);
  const lzv = new DataView(lz.buffer);
  lzv.setUint32(0, lz.length, true);
  lzv.setUint32(4, 6, true);
  lz[8] = 0x01; // bit0=literal, bit1=backref
  lz[9] = 0x41;
  lz[10] = 0x13;
  lz[11] = 0x00;
  assert.deepEqual([...unpackSiglusLz(lz)], [0x41, 0x41, 0x41, 0x41, 0x41, 0x41]);

  // 6. CGTABLE v2 synthetic raw + XOR-packed round-trip
  const cg = new Uint8Array(32 + 60);
  cg.set(Buffer.from('CGTABLE2'), 0);
  const cgv = new DataView(cg.buffer);
  cgv.setInt32(16, 1, true);
  cgv.setInt32(20, 0, true);
  cg.set(Buffer.from('CG_TEST_01'), 32);
  cgv.setInt32(32 + 32, 42, true);
  cgv.setInt32(32 + 36, 101, true);
  cgv.setInt32(32 + 40, 202, true);
  cgv.setInt32(32 + 56, 2, true);
  const parsedCg = parseCgTable(cg);
  assert.equal(parsedCg.version, 2);
  assert.equal(parsedCg.byName.get('cg_test_01'), 42);
  assert.deepEqual(parsedCg.entries[0].codes, [101, 202]);

  // 7. SiglusDbs synthetic round-trip with duplicate rowId first-match semantics & non-zero string offset
  // Build raw unpacked DBS buffer: 28-byte header + 2 rows + 2 cols ('V','S') + 4 cells + padding + UTF-16LE string at rel=4
  const strBytes = Buffer.from('\0\0hello\0', 'utf16le');
  const rawDbsLen = Math.ceil((28 + 8 + 16 + 16 + strBytes.length) / 4) * 4;
  const dbsRaw = new Uint8Array(rawDbsLen);
  const dv = new DataView(dbsRaw.buffer);
  dv.setUint32(0, rawDbsLen, true);
  dv.setUint32(4, 2, true); // rowCount=2
  dv.setUint32(8, 2, true); // colCount=2
  dv.setUint32(12, 28, true); // rowHeaderOffset
  dv.setUint32(16, 36, true); // colHeaderOffset
  dv.setUint32(20, 52, true); // dataOffset
  dv.setUint32(24, 68, true); // stringOffset
  dv.setInt32(28, 10, true); // row 0 id=10
  dv.setInt32(32, 10, true); // row 1 id=10 (duplicate!)
  dv.setInt32(36, 1, true);
  dv.setUint32(40, 'V'.charCodeAt(0), true);
  dv.setInt32(44, 2, true);
  dv.setUint32(48, 'S'.charCodeAt(0), true);
  dv.setInt32(52, 777, true); // row0 col0
  dv.setUint32(56, 4, true); // row0 col1 -> non-zero rel offset 4 -> "hello"
  dv.setInt32(60, 999, true); // row1 col0 (must NOT shadow row0!)
  dv.setUint32(64, 4, true);
  dbsRaw.set(strBytes, 68);
  // Apply inner dbsMask XOR
  for (let i = 0; i < rawDbsLen / 4; i++) {
    const r = Math.floor(i / 16);
    const c = i % 16;
    const k = dbsMask[(r % 5) * 5 + (c % 5)] >= 0x80 ? 0x7190c70e : 0x499bf135;
    dv.setUint32(i * 4, (dv.getUint32(i * 4, true) ^ k) >>> 0, true);
  }
  // Pack as all-literal Siglus LZSS
  const chunks = [];
  for (let p = 0; p < dbsRaw.length; p += 8) {
    chunks.push(0xff);
    for (let j = 0; j < 8 && p + j < dbsRaw.length; j++) chunks.push(dbsRaw[p + j]);
  }
  const packed = new Uint8Array(8 + chunks.length);
  const pv = new DataView(packed.buffer);
  pv.setUint32(0, packed.length, true);
  pv.setUint32(4, dbsRaw.length, true);
  packed.set(chunks, 8);
  // Apply outer XOR 0x89f4622d
  for (let i = 0; i + 4 <= packed.length; i += 4) {
    pv.setUint32(i, (pv.getUint32(i, true) ^ 0x89f4622d) >>> 0, true);
  }
  const fileBuf = new Uint8Array(4 + packed.length);
  new DataView(fileBuf.buffer).setUint32(0, 1, true); // encodingType=1 (UTF-16LE)
  fileBuf.set(packed, 4);
  const dbs = new SiglusDbs(fileBuf);
  assert.equal(dbs.hasRow(10), true);
  assert.equal(dbs.hasRow(11), false);
  assert.equal(dbs.checkColumn(1), 1); // 'V' -> 1 (1.1.141.3 0x55fd7a)
  assert.equal(dbs.checkColumn(2), 2); // 'S' -> 2 (cmove at 0x55fde2)
  assert.equal(dbs.checkColumn(99), 0);
  assert.equal(dbs.getNum(10, 1), 777); // first-match wins over 999!
  assert.equal(dbs.getNum(10, 2), 0); // type guard 'V' rejects 'S'
  assert.equal(dbs.getStr(10, 2), 'hello');
  assert.equal(dbs.getStr(10, 1), ''); // type guard 'S' rejects 'V'
});

test('Stateful interaction: SiglusVm signed 32-bit math, div-by-zero, GOSUB/RETURN, and checkpoint restore', async () => {
  // Build minimal synthetic bytecode:
  // push 10, push 0, div -> 0; push -7, push 3, mod -> -1; push 100000, push 100000, imul -> 1410065408 (32-bit wrap);
  // gosub label 1 -> returns 42; call host cmd [60, 0] with result
  const code = [];
  const pushU8 = (v) => code.push(v & 0xff);
  const pushI32 = (v) => {
    const b = new ArrayBuffer(4);
    new DataView(b).setInt32(0, v, true);
    for (const x of new Uint8Array(b)) code.push(x);
  };
  const pushInt = (v) => {
    pushU8(2);
    pushI32(10);
    pushI32(v);
  };
  const emitBin = (op) => {
    pushU8(34);
    pushI32(10);
    pushI32(10);
    pushU8(op);
  };
  const emitCmd = (root, nArgs) => {
    pushU8(48);
    pushI32(0); // overload
    pushI32(nArgs);
    for (let i = 0; i < nArgs; i++) pushI32(10);
    pushI32(0); // named count
    pushI32(0); // retForm void
  };

  // Element path [60] (math) with 5 int args: divByZero, modByZero, negMod, imulWrap, gosubVal
  pushU8(8); // mark element
  pushInt(60);
  pushInt(10);
  pushInt(0);
  emitBin(4); // 10 / 0 == 0
  pushInt(10);
  pushInt(0);
  emitBin(5); // 10 % 0 == 0
  pushInt(-7);
  pushInt(3);
  emitBin(5); // -7 % 3 == -1
  pushInt(100000);
  pushInt(100000);
  emitBin(3); // Math.imul(100000, 100000) == 1410065408
  // GOSUB label 1 (op 19: label=1, 0 args) -> pushes return value
  pushU8(19);
  pushI32(1);
  pushI32(0);
  emitCmd(60, 5);
  pushU8(0); // EOF

  const label1Offset = code.length;
  pushInt(42);
  pushU8(21); // RETURN with 1 int arg
  pushI32(1);
  pushI32(10);

  const scene = {
    name: 'synth',
    code: new Uint8Array(code),
    strings: [],
    labels: [0, label1Offset],
    entries: [0],
    properties: [],
    commands: [],
    commandNames: [],
  };
  const jumpedScene = {
    name: 'target_scene',
    code: new Uint8Array([0]),
    strings: [],
    labels: [0],
    entries: [0],
    properties: [],
    commands: [],
    commandNames: [],
  };
  const pack = {
    sceneNames: ['synth', 'target_scene'],
    commandNames: [],
    commandScenes: [],
    propertyNames: [],
    properties: [],
    scene: (name) => (name === 'target_scene' ? jumpedScene : scene),
  };
  const observed = [];
  let checkpointAfterJump = null;
  const vm = new SiglusVm(
    pack,
    {
      async command(cmd) {
        observed.push(cmd);
        // Simulate a post-jump frame mapping and verify vm.checkpoint() captures the jumped activeFrame!
        const origFrame = vm.frames[0];
        const fakeJumped = {
          scene: jumpedScene,
          pc: 0,
          line: 99,
          stack: [],
          points: [],
          locals: new Map(),
          declarations: new Map(),
          localListSizes: new Map(),
          localListInitialSizes: new Map(),
          references: new Map(),
          pendingRetForm: 0,
        };
        vm.sceneJumps.set(origFrame, fakeJumped);
        checkpointAfterJump = vm.checkpoint();
        vm.sceneJumps.delete(origFrame);
        return 0;
      },
      property: () => 0,
      message() {},
      trace() {},
    },
    new AbortController().signal,
  );
  await vm.run('synth', 0);
  assert.equal(observed.length, 1);
  assert.deepEqual(observed[0].path, [60]);
  assert.deepEqual(observed[0].args, [0, 0, -1, Math.imul(100000, 100000), 42]);
  assert.equal(checkpointAfterJump.frames[0].scene, 'target_scene');
  assert.equal(checkpointAfterJump.frames[0].line, 99);
});

test('Stateful interaction: display buttonHitPath empty bounds, numberGraphicCache LRU cap, G00 Type 2 negative dedup length, and Scene.pck string XOR key', async (t) => {
  // 1. display.buttonHitPath empty/degenerate contentBounds -> inset(100%)
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    hitPaths: new WeakMap(),
    numberGraphicCache: new Map(),
    objectGraphic: async () => ({
      image: {},
      width: 10,
      height: 16,
      x: 0,
      y: 0,
      centerX: 0,
      centerY: 0,
    }),
  });
  const emptyFrame = {width: 64, height: 64, contentBounds: [20, 20, 20, 20]};
  assert.equal(display.buttonHitPath(emptyFrame, null, {}), 'inset(100%)');

  // 2. display.numberGraphicCache LRU eviction cap <= 256
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({drawImage() {}}),
      }),
    },
  });
  t.after(() => {
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
    else delete globalThis.document;
  });
  for (let v = 0; v < 265; v++) {
    await display.numberGraphic('digits', {
      value: v,
      ketaMax: 3,
      dispZero: false,
      dispSign: false,
      tumeruSign: false,
      spaceMod: 0,
      space: 0,
    });
  }
  assert.ok(
    display.numberGraphicCache.size <= 256,
    `numberGraphicCache exceeded 256: ${display.numberGraphicCache.size}`,
  );

  // 3. G00 Type 2 deduplicated cut with negative signed length (-N)
  // Construct minimal Type 2 resource directly via G00Resource (cut 0 at offset 12, length = -212)
  const chipBytes = 4; // 1x1 BGRA pixel
  const cutLen = 116 + 92 + chipBytes; // 212 bytes
  const g00Data = new Uint8Array(12 + cutLen);
  const gv = new DataView(g00Data.buffer);
  gv.setUint32(0, 1, true); // cut count
  gv.setUint32(4, 12, true); // cut 0 offset
  gv.setInt32(8, -cutLen, true); // NEGATIVE signed length (deduplicated Type 2 cut!)
  gv.setUint16(12 + 2, 1, true); // 1 chip
  gv.setInt32(12 + 28, 1, true); // cut width = 1
  gv.setInt32(12 + 32, 1, true); // cut height = 1
  gv.setUint16(12 + 116 + 0, 0, true); // chip left
  gv.setUint16(12 + 116 + 2, 0, true); // chip top
  gv.setUint16(12 + 116 + 6, 1, true); // chip width
  gv.setUint16(12 + 116 + 8, 1, true); // chip height
  g00Data.set([11, 22, 33, 255], 12 + 116 + 92);
  const g00Img = new G00Image({type: 2, width: 1, height: 1, count: 1, data: g00Data});
  const frame0 = g00Img.frame(0);
  assert.deepEqual([...frame0.bgra], [11, 22, 33, 255]);

  // 4. Scene.pck stringTable XOR key (index >= 1 uses (i * 0x7087) & 0xffff)
  const {SiglusScenePack} = await import('../dist/formats/siglus/scene-pack.js');
  const {sceneXor} = await import('../dist/formats/siglus/tables.js');
  // Build a minimal uncompressed scene payload (132-byte header + 1-byte code + 2-entry string table)
  const s0 = Buffer.from('A', 'utf16le');
  const s1 = Buffer.from('BC', 'utf16le');
  // XOR s1 with (1 * 0x7087) & 0xffff
  const s1Enc = Buffer.from(s1);
  for (let p = 0; p < s1Enc.length; p += 2) {
    s1Enc.writeUInt16LE(s1Enc.readUInt16LE(p) ^ 0x7087, p);
  }
  const codeOff = 132;
  const strIdxOff = 136;
  const strDataOff = strIdxOff + 16;
  const sceneBuf = new Uint8Array(strDataOff + s0.length + s1Enc.length);
  const sv = new DataView(sceneBuf.buffer);
  sv.setUint32(0, 132, true);
  sv.setUint32(4, codeOff, true);
  sv.setUint32(8, 1, true);
  sv.setUint32(12, strIdxOff, true);
  sv.setUint32(16, 2, true);
  sv.setUint32(20, strDataOff, true);
  sv.setUint32(strIdxOff + 0, 0, true);
  sv.setUint32(strIdxOff + 4, 1, true);
  sv.setUint32(strIdxOff + 8, 1, true);
  sv.setUint32(strIdxOff + 12, 2, true);
  sceneBuf.set(s0, strDataOff);
  sceneBuf.set(s1Enc, strDataOff + s0.length);
  // LZSS-wrap sceneBuf as all literals and XOR with sceneXor
  const lzBody = [];
  for (let p = 0; p < sceneBuf.length; p += 8) {
    lzBody.push(0xff);
    for (let j = 0; j < 8 && p + j < sceneBuf.length; j++) lzBody.push(sceneBuf[p + j]);
  }
  const packedScene = new Uint8Array(8 + lzBody.length);
  new DataView(packedScene.buffer).setUint32(0, packedScene.length, true);
  new DataView(packedScene.buffer).setUint32(4, sceneBuf.length, true);
  packedScene.set(lzBody, 8);
  xorCycle(packedScene, sceneXor);
  // Build minimal 92-byte Scene.pck header + 1 scene name "s0" + 1 entry
  const nameBuf = Buffer.from('s0', 'utf16le');
  const nameIdxOff = 92;
  const nameDataOff = 100;
  const entryOff = 104;
  const sceneBase = 112;
  const pck = new Uint8Array(sceneBase + packedScene.length);
  const pv = new DataView(pck.buffer);
  pv.setUint32(0, 92, true);
  pv.setUint32(52, nameIdxOff, true);
  pv.setUint32(56, 1, true);
  pv.setUint32(60, nameDataOff, true);
  pv.setUint32(68, entryOff, true);
  pv.setUint32(72, 1, true);
  pv.setUint32(76, sceneBase, true);
  pv.setUint32(88, 1, true); // word22 > 0: packed (non-raw) branch
  pv.setUint32(nameIdxOff, 0, true);
  pv.setUint32(nameIdxOff + 4, 2, true);
  pck.set(nameBuf, nameDataOff);
  pv.setUint32(entryOff, 0, true);
  pv.setUint32(entryOff + 4, packedScene.length, true);
  pck.set(packedScene, sceneBase);
  const parsedPack = new SiglusScenePack(pck);
  assert.deepEqual(parsedPack.scene('s0').strings, ['A', 'BC']);
});

test('Scene.pck signed word22<=0 takes the raw-copy branch (#99)', async () => {
  const {SiglusScenePack} = await import('../dist/formats/siglus/scene-pack.js');
  // Plain (unpacked, un-XORed) scene buffer with one string 'A'.
  const s0 = Buffer.from('A', 'utf16le');
  const s0Enc = Buffer.from(s0); // index 0 string key is (0 * 0x7087) & 0xffff = 0
  const codeOff = 132;
  const strIdxOff = 136;
  const strDataOff = 152;
  const sceneBuf = new Uint8Array(strDataOff + s0Enc.length);
  const sv = new DataView(sceneBuf.buffer);
  sv.setUint32(0, 132, true);
  sv.setUint32(4, codeOff, true);
  sv.setUint32(8, 1, true);
  sv.setUint32(12, strIdxOff, true);
  sv.setUint32(16, 1, true);
  sv.setUint32(20, strDataOff, true);
  sv.setUint32(strIdxOff + 0, 0, true);
  sv.setUint32(strIdxOff + 4, 1, true);
  sceneBuf.set(s0Enc, strDataOff);
  const buildPack = (word21, word22, secondSize) => {
    const nameIdxOff = 92;
    const nameDataOff = 108;
    const entryOff = 116;
    const sceneBase = 132;
    const pck = new Uint8Array(sceneBase + sceneBuf.length);
    const pv = new DataView(pck.buffer);
    pv.setUint32(0, 92, true);
    pv.setUint32(52, nameIdxOff, true);
    pv.setUint32(56, 2, true);
    pv.setUint32(60, nameDataOff, true);
    pv.setUint32(68, entryOff, true);
    pv.setUint32(72, 2, true);
    pv.setUint32(76, sceneBase, true);
    pv.setUint32(84, word21, true);
    pv.setUint32(88, word22, true);
    pv.setUint32(nameIdxOff, 0, true);
    pv.setUint32(nameIdxOff + 4, 2, true);
    pv.setUint32(nameIdxOff + 8, 2, true);
    pv.setUint32(nameIdxOff + 12, 2, true);
    pck.set(Buffer.from('s0s1', 'utf16le'), nameDataOff);
    pv.setUint32(entryOff, 0, true);
    pv.setUint32(entryOff + 4, sceneBuf.length, true);
    pv.setUint32(entryOff + 8, 0, true);
    pv.setUint32(entryOff + 12, secondSize, true);
    pck.set(sceneBuf, sceneBase);
    return pck;
  };
  // word22 = -1 (signed) with word21=1: raw branch, constructor must not
  // attempt the embedded-key span (which would throw out of range).
  const rawPack = new SiglusScenePack(buildPack(1, 0xffffffff, sceneBuf.length));
  assert.deepEqual(rawPack.scene('s0').strings, ['A'], 'raw scene bytes parsed verbatim');
  // word22 = 0 also raw.
  const rawPack0 = new SiglusScenePack(buildPack(0, 0, sceneBuf.length));
  assert.deepEqual(rawPack0.scene('s1').strings, ['A']);
  // Signed-negative entry size: zero-size entry; other scene unaffected.
  const badPack = new SiglusScenePack(buildPack(1, 0xffffffff, 0xffffffff));
  assert.deepEqual(badPack.scene('s0').strings, ['A']);
  assert.throws(() => badPack.scene('s1'), /Invalid Siglus scene s1/);
});

test('Phase 5 Ghidra fix: database root 105 dispatch (0x55fb30) supports check_item_no=3, check_column_no=4, find_num=5, find_str=6, find_str_real=7', async () => {
  // Build a synthetic UTF-16LE DBS table with 3 rows (rowId 10, 20, 30) and 2 columns (col 1='V', col 2='S');
  // row 30's string cell is fullwidth 'Ａ' (U+FF21) for the ASCII-only fold asserts (#4).
  const str0 = Buffer.from('Alpha\0', 'utf16le');
  const str1 = Buffer.from('Beta\0', 'utf16le');
  const str2 = Buffer.from('\uFF21\0', 'utf16le');
  const rowIdsOff = 28;
  const colHdrOff = rowIdsOff + 12;
  const dataOff = colHdrOff + 16;
  const strOff = dataOff + 24;
  const rawBodyLen = strOff + str0.length + str1.length + str2.length;
  const bodyLen = Math.ceil(rawBodyLen / 4) * 4;
  const body = new Uint8Array(bodyLen);
  const bv = new DataView(body.buffer);
  bv.setUint32(4, 3, true); // rowCount
  bv.setUint32(8, 2, true); // colCount
  bv.setUint32(12, rowIdsOff, true);
  bv.setUint32(16, colHdrOff, true);
  bv.setUint32(20, dataOff, true);
  bv.setUint32(24, strOff, true);
  bv.setInt32(rowIdsOff + 0, 10, true);
  bv.setInt32(rowIdsOff + 4, 20, true);
  bv.setInt32(rowIdsOff + 8, 30, true);
  bv.setInt32(colHdrOff + 0, 1, true);
  bv.setUint32(colHdrOff + 4, 'V'.charCodeAt(0), true);
  bv.setInt32(colHdrOff + 8, 2, true);
  bv.setUint32(colHdrOff + 12, 'S'.charCodeAt(0), true);
  bv.setInt32(dataOff + 0, 111, true);
  bv.setUint32(dataOff + 4, 0, true);
  bv.setInt32(dataOff + 8, 222, true);
  bv.setUint32(dataOff + 12, str0.length, true);
  bv.setInt32(dataOff + 16, 333, true);
  bv.setUint32(dataOff + 20, str0.length + str1.length, true);
  body.set(str0, strOff);
  body.set(str1, strOff + str0.length);
  body.set(str2, strOff + str0.length + str1.length);
  for (let i = 0; i < bodyLen / 4; i++) {
    const r = Math.floor(i / 16);
    const c = i % 16;
    const key = dbsMask[(r % 5) * 5 + (c % 5)] >= 0x80 ? 0x7190c70e : 0x499bf135;
    bv.setUint32(i * 4, (bv.getUint32(i * 4, true) ^ key) >>> 0, true);
  }
  const lzBody = [];
  for (let p = 0; p < body.length; p += 8) {
    lzBody.push(0xff);
    for (let j = 0; j < 8 && p + j < body.length; j++) lzBody.push(body[p + j]);
  }
  const outer = new Uint8Array(8 + lzBody.length);
  const ov = new DataView(outer.buffer);
  ov.setUint32(0, outer.length, true);
  ov.setUint32(4, body.length, true);
  outer.set(lzBody, 8);
  for (let i = 0; i + 4 <= outer.length; i += 4) {
    ov.setUint32(i, (ov.getUint32(i, true) ^ 0x89f4622d) >>> 0, true);
  }
  const fileBuf = new Uint8Array(4 + outer.length);
  new DataView(fileBuf.buffer).setUint32(0, 1, true); // UTF-16LE
  fileBuf.set(outer, 4);
  const db = new SiglusDbs(fileBuf);

  const player = makeMockPlayer({
    loadDatabase: async () => db,
  });
  player.game.config.set('DATABASE.CNT', '1');
  const call = (path, ...args) => player.command({path, args, named: []});

  assert.equal(await call([105, -1, 0, 0], 10, 1), 111);
  assert.equal(await call([105, -1, 0, 1], 20, 2), 'Beta');
  assert.equal(await call([105, -1, 0, 3], 10), 1); // check_item_no
  assert.equal(await call([105, -1, 0, 3], 99), 0);
  assert.equal(await call([105, -1, 0, 4], 1), 1); // check_column_no ('V' -> 1, 0x55fd7a)
  assert.equal(await call([105, -1, 0, 4], 2), 2); // check_column_no ('S' -> 2, 0x55fde2)
  assert.equal(await call([105, -1, 0, 4], 9), 0); // check_column_no (missing -> 0)
  assert.equal(await call([105, -1, 0, 5], 1, 222), 20); // find_num
  assert.equal(await call([105, -1, 0, 5], 1, 999), -1);
  assert.equal(await call([105, -1, 0, 5], 2, 111), -1); // wrong column type
  assert.equal(await call([105, -1, 0, 6], 2, 'ALPHA'), 10); // find_str case-insensitive
  assert.equal(await call([105, -1, 0, 6], 2, 'beta'), 20);
  assert.equal(await call([105, -1, 0, 6], 2, 'gamma'), -1);
  assert.equal(await call([105, -1, 0, 7], 2, 'ALPHA'), -1); // find_str_real case-sensitive
  assert.equal(await call([105, -1, 0, 7], 2, 'Alpha'), 10);
  // #4: find_str folds via leaf 0x6bbaf0 (ASCII A-Z only), not Unicode lowercase:
  // fullwidth 'ａ' (U+FF41) must NOT match fullwidth 'Ａ' (U+FF21) cell, while the
  // exact fullwidth string still matches both find_str and find_str_real.
  assert.equal(await call([105, -1, 0, 6], 2, '\uFF41'), -1);
  assert.equal(await call([105, -1, 0, 6], 2, '\uFF21'), 30);
  assert.equal(await call([105, -1, 0, 7], 2, '\uFF41'), -1);
  assert.equal(await call([105, -1, 0, 7], 2, '\uFF21'), 30);
  assert.equal(db.findStr(2, '\uFF41', false), -1);
  assert.equal(db.findStr(2, 'ALPHA', false), 10);
  // #86: indexed members bound-checked against validated DATABASE.CNT
  // (lookup 0x5612a0 signed jle at 0x5612ec): the null slot je-exits at
  // 0x5500d7 to the success tail 0x551e30 with the result untouched, so
  // the web handler resolves to 0 instead of falling through unhandled.
  assert.equal(await call([105, -1, 1, 0], 10, 1), 0, 'idx >= CNT leaves the untouched 0 result');
  assert.equal(
    await call([105, -1, -1, 0], 10, 1),
    0,
    'negative idx leaves the untouched 0 result',
  );
  assert.equal(await call([105, 1]), 1, 'member 1 returns validated CNT');
});

test('Phase 5 Ghidra fix: cgtable root 78 (0x55f780) supports set_disable=7, set_enable=8, and get_name_by_flag_no=10', async () => {
  const saved = new Map();
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => saved.get(k) ?? null,
    setItem: (k, v) => saved.set(k, String(v)),
    removeItem: (k) => saved.delete(k),
  };
  try {
    const player = makeMockPlayer({
      game: {saveKey: 'test-cgtable', config: new Map(), files: new Map()},
      cgTableLoaded: true,
      cgTable: new Map([
        ['ev01_a', 10],
        ['ev02_b', 20],
      ]),
      cgNameByFlag: new Map([
        [10, 'EV01_A'],
        [20, 'EV02_B'],
      ]),
      cgFlags: new Map(),
      cgTableDisabled: false,
    });
    const call = (path, ...args) => player.command({path, args, named: []});

    // get_name_by_flag_no (member 10)
    assert.equal(await call([78, 10], 10), 'EV01_A');
    assert.equal(await call([78, 10], 20), 'EV02_B');
    assert.equal(await call([78, 10], 99), '');

    // set_disable (member 7) suppresses automatic recordCgSeen
    await call([78, 7]);
    player.recordCgSeen('EV01_A');
    assert.equal(await call([78, 2], 'EV01_A'), 0);

    // set_enable (member 8) re-enables automatic recordCgSeen
    await call([78, 8]);
    player.recordCgSeen('EV01_A');
    assert.equal(await call([78, 2], 'EV01_A'), 1);

    // #90: member 0 delegates to the intlist dispatcher on the flag vector.
    assert.equal(await call([78, 0, 9]), 1000, 'get_size = CGTABLE_FLAG_CNT (default 1000)');
    assert.equal(await call([78, 0, -1, 10]), 1, 'element get reads raw flag');
    await call([78, 0, -1, 10], 7);
    assert.equal(await call([78, 2], 'EV01_A'), 7, 'element write visible by name');
    assert.equal(player.property([78, 0, -1, 20]), 0);
    player.property([78, 0, -1, 20], 5);
    assert.equal(await call([78, 2], 'EV02_B'), 5, 'property write visible by name');
    await call([78, 0, 1], 10, 3, 4);
    assert.equal(await call([78, 2], 'EV01_A'), 3, 'sets form writes consecutive flags');
    assert.equal(player.property([78, 0, -1, 9999]), 0, 'OOB get is 0');
    player.property([78, 0, -1, 9999], 9);
    assert.equal(player.property([78, 0, -1, 9999]), 0, 'OOB write skipped');
    // #95: bit views pack logical elements into the flag dwords
    // (width-1 leaf 0x5d2ea0: word idx>>5, shift idx&31, mask 1).
    await call([78, 3], 'EV01_A', 10);
    assert.equal(await call([78, 0, 3, -1, 321]), 1, 'bit 1 of dword 10');
    assert.equal(await call([78, 0, 3, -1, 320]), 0, 'bit 0 of dword 10');
    player.property([78, 0, 3, -1, 322], 1);
    assert.equal(await call([78, 2], 'EV01_A'), 14, 'property bit write visible by name');
    assert.equal(await call([78, 0, 6, 9]), 2000, 'width-16 get_size = count*2');
    await call([78, 0, 4, 1], 160, 3);
    assert.equal(await call([78, 2], 'EV01_A'), 15, 'width-2 sets replaces low bits');
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  }
});

test('BGM listened state applies only to tracks declared in Gameexe', async (t) => {
  const saved = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {setItem: (key, value) => saved.set(key, value)},
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  const audio = Object.assign(Object.create(SiglusAudio.prototype), {
    bgmTable: new Map([
      ['bgm_title', []],
      ['bgm_ending', []],
    ]),
  });
  const player = makeMockPlayer({audio, bgmListened: new Set(['old_unknown'])});
  const call = (member, ...args) => player.command({path: [123, member], args, named: []});

  assert.equal(await call(1, 'old_unknown'), -1);
  assert.equal(await call(1, 'BGM_TITLE'), 0);
  await call(2, 'missing', 1);
  player.recordBgmListened('unlisted_file');
  assert.equal(saved.size, 0);

  player.recordBgmListened('BGM_TITLE');
  assert.equal(await call(1, 'bgm_title'), 1);
  assert.ok(JSON.parse(saved.values().next().value).includes('bgm_title'));
  await call(2, 'BGM_TITLE', 0);
  assert.equal(await call(1, 'bgm_title'), 0);
  await call(2, 'BGM_ENDING', 1);
  assert.equal(await call(1, 'bgm_ending'), 1);
});

test('CG completion counts table entries that share a viewed flag', async () => {
  const rows = [
    ['CG_A', 10],
    ['CG_A_ALIAS', 10],
    ['CG_B', 20],
    ['CG_INVALID', 100],
  ];
  const bytes = new Uint8Array(32 + rows.length * 36);
  const view = new DataView(bytes.buffer);
  const encoder = new TextEncoder();
  bytes.set(encoder.encode('CGTABLE'));
  view.setInt32(16, rows.length, true);
  for (const [index, [name, flag]] of rows.entries()) {
    bytes.set(encoder.encode(name), 32 + index * 36);
    view.setInt32(64 + index * 36, flag, true);
  }
  const player = makeMockPlayer({
    game: {
      config: new Map([['CGTABLE_FILE', '"table.cgm"']]),
      files: new Map([['dat/table.cgm', {size: bytes.length, read: async () => bytes}]]),
    },
    cgTable: new Map(),
    cgNameByFlag: new Map(),
    cgFlagLimit: 100,
    cgFlags: new Map([
      [10, 1],
      [99, 1],
      [100, 1],
    ]),
  });
  const call = (member) => player.command({path: [78, member], args: [], named: []});

  assert.equal(await call(4), 4);
  assert.equal(await call(5), 2);
  assert.equal(await call(6), 50);
  player.cgFlags.set(20, 1);
  assert.equal(await call(5), 3);
  assert.equal(await call(6), 75);

  // #16: flag values are raw dwords (set leaf 0x6899b0, get via 0x560da0 at
  // 0x55f96f, viewed iff == 1 per 0x689992, set_all raw at 0x55f876).
  const callA = (member, ...args) => player.command({path: [78, member], args, named: []});
  const prevStorage = globalThis.localStorage;
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };
  try {
    await callA(3, 'CG_A', 42);
    assert.equal(await callA(2, 'CG_A'), 42, 'get_flag_value returns the raw stored dword');
    assert.equal(
      await call(5),
      1,
      'value 42 (two entries sharing flag 10) no longer counts as viewed',
    );
    await callA(9, 7);
    assert.equal(await callA(2, 'CG_A'), 7, 'set_all stores the raw arg0 dword');
    assert.equal(await call(5), 0, 'value 7 counts as not viewed');
    assert.deepEqual(
      JSON.parse(storage.get(player.game.saveKey + ':cgtable') ?? '[]').find(([f]) => f === 20),
      [20, 7],
    );
    await callA(9, 1);
    assert.equal(await call(5), 3, 'set_all(1) marks all valid entries viewed');
    assert.equal(await callA(2, 'CG_B'), 1);
  } finally {
    globalThis.localStorage = prevStorage;
  }
});

test('G00 buffer slots retain resources for all cuts and reject out-of-range slots', async () => {
  let reads = 0;
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    files: new Map([['g00/scene.g00', {}]]),
    media: new Map(),
    g00Buffers: new Map(),
    readG00: async () => {
      reads++;
      return {count: 4};
    },
    graphic: async (_name, pattern) => ({pattern}),
  });
  const player = makeMockPlayer({display, g00Buffers: new Map()});
  const call = (path, ...args) => player.command({path: [124, ...path], args, named: []});
  assert.equal(await call([2]), 16);
  player.game.config.set('G00BUF.CNT', '2');

  await call([-1, 0, 0], 'Scene');
  await call([-1, 1, 0], 'scene');
  display.media.clear();
  assert.deepEqual(await display.objectGraphic('scene', 3), {pattern: 3});
  assert.equal(reads, 1);
  await call([-1, 0, 1]);
  assert.equal(await display.graphicCutCount('scene'), 4);
  assert.equal(reads, 1);

  await call([0]);
  await call([-1, -1, 0], 'scene');
  await call([-1, 2, 0], 'scene');
  assert.equal(reads, 1);
  assert.equal(await display.graphicCutCount('scene'), 4);
  assert.equal(reads, 2);
});

test('math linear interpolation uses signed 32-bit differences and return values', async () => {
  const player = makeMockPlayer();
  const linear = (...args) => player.command({path: [39, 9], args, named: []});
  assert.equal(await linear(1, 0, -10, 3, 1), -6);
  assert.equal(await linear(8, 2, -6, 2, 11), -6);
  assert.equal(await linear(-2147483648, 1, 0, 2, 1), 2147483647);
  assert.equal(await linear(1, 0, 2147483647, 2, -2147483648), 2147483647);
  assert.equal(await linear(2147483647, 0, 10, 1, 12), -2147483648);
});

test('math sine and cosine retain native float32 rounding before integer conversion', async () => {
  const player = makeMockPlayer();
  const call = (member, ...args) => player.command({path: [39, member], args, named: []});
  assert.equal(await call(6, 302, 100000), 50302);
  assert.equal(await call(7, 2426, 10000), -4602);
  assert.equal(await call(6, 0, -1000), 0);
});

test('Phase 5 Ghidra fix: counter root 40 (0x560090) supports start_frame=10, start_frame_loop=12, and check_value=7', async () => {
  const player = makeMockPlayer();
  const call = (path, ...args) => player.command({path, args, named: []});

  // Normal counter check_value(target): returns 1 iff current value >= target
  await call([40, -1, 0, 0], 50); // set 50 (paused)
  assert.equal(await call([40, -1, 0, 7], 40), 1);
  assert.equal(await call([40, -1, 0, 7], 50), 1);
  assert.equal(await call([40, -1, 0, 7], 51), 0);

  // start_frame (member 10)
  await call([40, -1, 1, 10], 10, 100, 5000);
  assert.equal(await call([40, -1, 1, 14]), 1);
  assert.equal(await call([40, -1, 1, 7], 10), 1);
  assert.equal(await call([40, -1, 1, 7], 200), 0);

  // start_frame_loop (member 12)
  await call([40, -1, 2, 12], 0, 60, 1000);
  assert.equal(await call([40, -1, 2, 14]), 1);
  assert.equal(await call([40, -1, 2, 7], 0), 1);
  assert.equal(await call([40, -1, 2, 7], 100), 0);

  // #103: set inverse-map wraps duration*(val-from) in int32 (imul 0x5c92cc)
  await call([40, -1, 9, 10], 0, 50000, 50000);
  await call([40, -1, 9, 0], 50000);
  await call([40, -1, 9, 4]); // pause freezes elapsed
  assert.equal(await call([40, -1, 9, 1]), 0, 'imul wrap goes negative -> elapsed clamps to 0');

  // #14: loop-frame duration <= 0 returns `to` immediately — native get leaf
  // 0x5c91e0 tests duration (signed jg at 0x5c91f5) before loop handling, and
  // duration is stored raw at ingestion.
  await call([40, -1, 3, 12], 10, 20, 0);
  assert.equal(await call([40, -1, 3, 1]), 20, 'loop duration 0: get returns to');
  assert.equal(
    await call([40, -1, 3, 7], 15),
    1,
    'loop duration 0: check_value compares against to',
  );
  assert.equal(await call([40, -1, 3, 7], 21), 0);
  await call([40, -1, 4, 12], 10, 20, -100);
  assert.equal(await call([40, -1, 4, 1]), 20, 'loop duration -100: get returns to');
  assert.equal(await call([40, -1, 4, 7], 20), 1);
});

test('Phase 5 Ghidra fix: math root 39 (0x55eed0) supports tostr(val,width), tan=8, tostr_zen_zero=13, and sqrt=14', async () => {
  const player = makeMockPlayer();
  const call = (path, ...args) => player.command({path, args, named: []});

  // math.tostr(val, width) (member 1, 2 args)
  assert.equal(await call([39, 1], 7, 4), '   7');
  assert.equal(await call([39, 1], 0, 3), '  0');
  assert.equal(await call([39, 1], -5, 4), '-  5');
  assert.equal(await call([39, 1], 1234, 2), '1234');

  // math.tan(deg10, scale) (member 8, 1.1.141.3 0x55f165 -> 0x562eb0 -> 0x55f126)
  // float32(450 * float32(pi/180)) / 10f -> tanf = 0.99999994f -> * 1000f -> 999.
  assert.equal(await call([39, 8], 0, 1000), 0);
  assert.equal(await call([39, 8], 450, 1000), 999);

  // math.tostr_zen_zero(val, width) (member 13)
  assert.equal(await call([39, 13], 7, 4), '０００７');
  assert.equal(await call([39, 13], 0, 3), '０００');
  assert.equal(await call([39, 13], -5, 4), '－００５');

  // math.sqrt(x) (member 14)
  assert.equal(await call([39, 14], -9), 0);
  assert.equal(await call([39, 14], 0), 0);
  assert.equal(await call([39, 14], 15), 3);
  assert.equal(await call([39, 14], 16), 4);
  // #76: cvttsd2si saturation on overflow (no |0 wrap).
  assert.equal(await call([39, 14], 2147483647, 100000), -2147483648);
  assert.equal(await call([39, 14], 2, 2147483647), -2147483648);
  assert.equal(
    await call([39, 14], 2, -100000),
    -141421,
    'in-range negative product truncates normally',
  );
  assert.equal(await call([39, 14], 2, 1000), 1414, 'control');
});

test('math.tostr family (0x55eed0 -> 0x55e8a0): tostr_zen pads after minus, no 1024 width clamp, INT32_MIN digit-count quirk', async () => {
  const player = makeMockPlayer();
  const call = (path, ...args) => player.command({path, args, named: []});

  // Member 12 tostr_zen 2-arg goes through 0x55e8a0 padChar 0x20 (0x55f5d2)
  // then zenkaku 0x6bbb40: '-' first, then U+3000 pads, then fullwidth digits.
  assert.equal(await call([39, 12], -12, 5), '－\u3000\u3000１２');
  assert.equal(await call([39, 12], 7, 3), '\u3000\u3000７');
  assert.equal(await call([39, 12], 0, 3), '\u3000\u3000０');
  // Member 12 1-arg bypasses the padded helper (0x6baac0 itos): no pads.
  assert.equal(await call([39, 12], -12), '－１２');
  assert.equal(
    await call([39, 12], -2147483648),
    '\uff0d\uff12\uff11\uff14\uff17\uff14\uff18\uff13\uff16\uff14\uff18',
  );
  // Member 13 tostr_zen_zero: pads after '-' with fullwidth zeros.
  assert.equal(await call([39, 13], -12, 5), '－００１２');

  // The repeat leaf 0x5630b0 loops while count > 0 with no upper clamp, so
  // widths above 1024 are honored by members 1, 11, 12 and 13 alike.
  const wide = await call([39, 1], 7, 2000);
  assert.equal(wide.length, 2000);
  assert.equal(wide, ' '.repeat(1999) + '7');
  const wideNeg = await call([39, 1], -5, 2000);
  assert.equal(wideNeg, '-' + ' '.repeat(1998) + '5');
  const wideZero = await call([39, 11], -5, 2000);
  assert.equal(wideZero, '-' + '0'.repeat(1998) + '5');
  assert.equal((await call([39, 12], 7, 2000)).length, 2000);
  assert.equal((await call([39, 13], 7, 2000)).length, 2000);

  // INT32_MIN padded form: digit-count leaf 0x6c31f0 returns 0 (abs overflow,
  // signed jle at 0x6c3208) so padCount = width - 0 - 1, and swprintf("%I32d",
  // negated INT32_MIN) at 0x5ddb30 prints a second '-'. The 1-arg itos form
  // (member 1, one arg) keeps a single '-'.
  assert.equal(await call([39, 1], -2147483648, 5), '-    -2147483648');
  assert.equal(await call([39, 1], -2147483648), '-2147483648');
});

test('Phase 5 Batch 2 Ghidra fix: pcmevent.start_random (52.-1.*.2, 0x5652f0) parses [file, prob, minTime, maxTime] and stop(stopSound) respects arg0', async () => {
  const stopped = [];
  const player = makeMockPlayer({
    controller: new AbortController(),
    pcmEvents: new Map(),
    audio: {
      pcm: async () => {},
      effect: async () => {},
      effectDurationMs: async () => 50,
      stop: (ch, fade) => stopped.push([ch, fade]),
    },
  });
  const call = (path, ...args) => player.command({path, args, named: []});
  try {
    // Native 0x5652f0 lines 1288-1320:
    // 1 arg: [file] -> prob=1, min=0, max=0
    // 2 args: [file, prob] -> prob=arg1, min=0, max=0
    // 3 args: [file, prob, time] -> prob=arg1, min=arg2, max=arg2
    // 4 args: [file, prob, min, max] -> prob=arg1, min=arg2, max=arg3
    await call([52, -1, 0, 2], 3, ['a'], ['b', 40], ['c', 60, 500], ['d', 80, 1000, 2000]);
    const cfg = player.pcmEvents.get(0)?.config;
    assert.ok(cfg, 'pcmevent slot 0 should be registered');
    assert.equal(cfg.mode, 'random');
    assert.equal(cfg.pcmchNo, 3);
    assert.deepEqual(cfg.entries, [
      {file: 'a', probability: 1, minTime: 0, maxTime: 0},
      {file: 'b', probability: 40, minTime: 0, maxTime: 0},
      {file: 'c', probability: 60, minTime: 500, maxTime: 500},
      {file: 'd', probability: 80, minTime: 1000, maxTime: 2000},
    ]);

    // stop(0) cancels schedule without cutting off playing sound; stop(1) fades channel out with 100ms
    await call([52, -1, 0, 3], 0);
    assert.equal(player.pcmEvents.has(0), false);
    assert.deepEqual(stopped, []);

    await call([52, -1, 0, 2], 3, ['a', 50]);
    await call([52, -1, 0, 3], 1);
    assert.equal(player.pcmEvents.has(0), false);
    assert.deepEqual(stopped, [['pcm3', 100]]);
  } finally {
    player.controller.abort();
    for (const ev of player.pcmEvents.values()) ev.cancel(false);
  }
});

test('Phase 5 Batch 2 Ghidra fix: global 138/139/140/141 (0x54fc20 -> 0x5c71f0) manipulate VM call stack without wiping backlog', async () => {
  // Build a minimal 3-scene pack: s0 -> farcall s1 -> farcall s2
  const makeCode = (bytes) => new Uint8Array(bytes);
  const w32 = (n) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >> 24) & 0xff];
  // Encode a scene that executes command(cmdId, args...) then RETURN(0)
  const buildScene = (name, strings, codeBytes) => ({
    name,
    code: makeCode(codeBytes),
    view: new DataView(makeCode(codeBytes).buffer),
    labels: [0],
    entries: [0],
    strings,
    properties: [],
    commands: [],
  });
  // Helper: CD_PUSH(10, val), CD_PUSH(20, strIdx), CD_ELM_POINT(8), CD_PUSH(10, root), CD_COMMAND(48)
  const pushInt = (v) => [2, ...w32(10), ...w32(v)];
  const pushStr = (idx) => [2, ...w32(20), ...w32(idx)];
  const callCmd = (root, argSpecs, retForm = 0) => [
    8, // CD_ELM_POINT
    ...pushInt(root),
    ...argSpecs.flatMap((a) => (a.str !== undefined ? pushStr(a.str) : pushInt(a.int))),
    48, // CD_COMMAND
    ...w32(0), // overload
    ...w32(argSpecs.length),
    ...argSpecs.flatMap((a) => w32(a.str !== undefined ? 20 : 10)),
    ...w32(0), // named count
    ...w32(retForm),
  ];
  const retVoid = [21, ...w32(0)]; // CD_RETURN(0 args)

  // s0: farcall("s1", 0), then callCmd(900) [marker: s0 resumed]
  const s0 = buildScene(
    's0',
    ['s1'],
    [...callCmd(5, [{str: 0}, {int: 0}]), ...callCmd(900, []), ...retVoid],
  );
  // s1: farcall("s2", 0), then callCmd(901) [marker: s1 resumed]
  const s1 = buildScene(
    's1',
    ['s2'],
    [...callCmd(5, [{str: 0}, {int: 0}]), ...callCmd(901, []), ...retVoid],
  );
  // s2: callCmd(902) [hook inside deepest frame], then RETURN
  const s2 = buildScene('s2', [], [...callCmd(902, []), ...retVoid]);

  const scenes = new Map([
    ['s0', s0],
    ['s1', s1],
    ['s2', s2],
  ]);
  const pack = {
    sceneNames: ['s0', 's1', 's2'],
    commandNames: [],
    commandScenes: [],
    properties: [],
    scene: (n) => scenes.get(n),
  };

  const log = [];
  const controller = new AbortController();
  let player;
  const vm = new SiglusVm(
    pack,
    {
      trace() {},
      property() {
        return undefined;
      },
      async command(cmd) {
        if (cmd.path[0] === 900 || cmd.path[0] === 901) {
          log.push(`resumed:${cmd.path[0]}`);
          return 0;
        }
        if (cmd.path[0] === 902) {
          // Inside s2: stack is [s0, s1, s2] => depth 3
          const depthBefore = await player.command({path: [139], args: [], named: []});
          log.push(`depthBefore:${depthBefore}`);
          // del_call_stack(1) removes s1 (immediate caller), leaving [s0, s2] => depth 2!
          await player.command({path: [138], args: [1], named: []});
          const depthAfterDel = await player.command({path: [139], args: [], named: []});
          log.push(`depthAfterDel:${depthAfterDel}`);
          return 0;
        }
        return player.command(cmd);
      },
    },
    controller.signal,
  );
  player = makeMockPlayer({
    vm,
    backlog: [
      {name: 'Hero', text: [{text: 'Line 1'}], voices: []},
      {name: 'Hero', text: [{text: 'Line 2'}], voices: []},
    ],
    historyPoints: new WeakMap(),
  });

  await vm.run('s0', 0);
  assert.deepEqual(log, ['depthBefore:3', 'depthAfterDel:2', 'resumed:900']);
  // Dialogue backlog MUST be completely untouched by del_call_stack (138)!
  assert.equal(player.backlog.length, 2);

  // Also test clear_call_stack (141) does not wipe backlog
  await player.command({path: [141], args: [], named: []});
  assert.equal(player.backlog.length, 2);
});

test('Phase 5 Batch 2 Ghidra fix: msgbk.clear (145.6, 0x555b20) clears backlog and database.cnt (105.1, 0x54fc20) returns database count', async () => {
  const player = makeMockPlayer({
    backlog: [{name: 'A', text: [{text: 'hi'}], voices: []}],
    historyPoints: new WeakMap(),
  });
  player.game.config.set('DATABASE.000', '"db0"');
  player.game.config.set('DATABASE.001', '"db1"');
  player.game.config.set('DATABASE.002', '"db2"');
  const call = (path, ...args) => player.command({path, args, named: []});

  assert.equal(await call([145, 6]), 0);
  assert.equal(player.backlog.length, 0);
  // #86: cnt is the validated DATABASE.CNT (preset 0), not a config-key count.
  assert.equal(await call([105, 1]), 0, 'absent CNT -> preset 0');
  player.game.config.set('DATABASE.CNT', '300');
  assert.equal(await call([105, 1]), 0, 'CNT > 256 rejected by validator');
  player.game.config.set('DATABASE.CNT', '3');
  assert.equal(await call([105, 1]), 3);
});

test('Phase 5 Batch 4 Ghidra fixes: object 1-arg disp defaults, color clamping [0..255], get_pixel_color default pat=0, init_param, getters, and intlist/rep ops (0x5593a0)', async () => {
  const pixelCalls = [];
  const player = makeMockPlayer({
    display: {
      objectGraphic: async (name, pat) => ({
        image: {},
        width: 32,
        height: 32,
        x: 0,
        y: 0,
        centerX: 0,
        centerY: 0,
        tag: `${name}#${pat}`,
      }),
      numberGraphic: async (name, spec) => ({
        image: {},
        width: 16,
        height: 16,
        x: 0,
        y: 0,
        centerX: 0,
        centerY: 0,
      }),
      graphicCutCount: () => 10,
      graphicPixelChannel: (frame, x, y, ch) => {
        pixelCalls.push({tag: frame.tag, x, y, ch});
        return frame.tag.endsWith('#0') ? 100 + ch : 200 + ch;
      },
      savedThumbnail: async () => ({
        image: {},
        width: 64,
        height: 36,
        x: 0,
        y: 0,
        centerX: 0,
        centerY: 0,
      }),
    },
    saves: new Map([[0, {thumbnail: new Uint8Array([1])}]]),
    cgTable: new Map(),
    cgFlags: new Map(),
    resolveFont: () => ({name: 'sans-serif', bold: false, shadow: 0}),
    storyFont: () => ({name: 'sans-serif', bold: false, shadow: 0}),
  });
  const cmd = (id, tail, args = [], named = []) =>
    player.objectCommand({path: [37, 2, -1, id, ...tail], args, named, scene: 's0'});
  const prop = (id, tail, val) => player.property([37, 2, -1, id, ...tail], val);

  // 1. disc-009: 1-arg create_string (39), create_number (132), create_weather (129), create_save_thumb (116)
  // Native FUN_005f5010(1) -> FUN_005f5730(0) resets disp=0; overload 0 leaves disp=0!
  await cmd(1, [39], ['hello']);
  assert.equal(prop(1, [0]), 0, '1-arg create_string must default disp=0');
  assert.equal(await cmd(1, [135]), 'hello', 'get_string (135) returns text value');
  await cmd(2, [39], ['shown', 1]);
  assert.equal(prop(2, [0]), 1, '2-arg create_string with disp=1 sets disp=1');

  await cmd(3, [132], ['num_g00']);
  assert.equal(prop(3, [0]), 0, '1-arg create_number must default disp=0');
  await cmd(3, [133], [42]);
  assert.equal(await cmd(3, [136]), 42, 'get_number (136) returns current number value');
  assert.equal(await cmd(3, [169]), 10, 'get_pat_cnt (169) supports type=5 number objects');

  await cmd(4, [129], ['snow']);
  assert.equal(prop(4, [0]), 0, '1-arg create_weather must default disp=0');

  await cmd(5, [116], [0]);
  assert.equal(prop(5, [0]), 0, '1-arg create_save_thumb must default disp=0');

  // #102: create_emote (177) type 12 + slot set/clear (178/179).
  await cmd(7, [177], [10, 20, 'act', 1, 100, 200]);
  assert.equal(await cmd(7, [62]), 'act');
  assert.equal(prop(7, [3]), 100, 'emote x from arg4');
  assert.equal(prop(7, [4]), 200, 'emote y from arg5');
  assert.equal(prop(7, [0]), 1, 'disp from arg3');
  assert.equal(await cmd(7, [174]), 1, 'type 12 exists');
  await cmd(8, [177], [0, 0, '']);
  assert.equal(await cmd(8, [174]), 0, 'empty name leaves untyped object');
  assert.equal(await cmd(8, [62]), '');
  const emoteObj = player.object([37, 2, -1, 7]);
  await cmd(7, [178], [3, 'smile', 42]);
  assert.deepEqual(emoteObj.emote.slots[3], {name: 'smile', value: 42});
  await cmd(7, [178], [4, 'wave', 99], [2]);
  assert.deepEqual(
    emoteObj.emote.slots[4],
    {name: 'wave', value: 0},
    'named value does not count as third positional (Trap 1)',
  );
  await cmd(7, [178], [8, 'nope', 1]);
  await cmd(7, [178], [-1, 'nope', 1]);
  assert.deepEqual(emoteObj.emote.slots[3], {name: 'smile', value: 42}, 'OOB slot index no-op');
  await cmd(7, [179], [3]);
  assert.deepEqual(emoteObj.emote.slots[3], {name: '', value: 0}, 'single-slot clear');
  await cmd(7, [178], [1, 'a', 1]);
  await cmd(7, [179]);
  assert.ok(
    emoteObj.emote.slots.every((s) => s.name === '' && s.value === 0),
    'bare 179 clears all',
  );

  // 2. disc-010: get_pixel_color_a/r/g/b (100..103) with 2 args MUST query pattern 0, NOT object.pattern!
  await cmd(6, [38], ['spr', 1, 0, 0, 2]); // pattern = 2
  assert.equal(prop(6, [1]), 2);
  assert.equal(await cmd(6, [101], [5, 6]), 100, 'get_pixel_color_r 2-arg must query pattern 0');
  assert.equal(
    await cmd(6, [100], [5, 6, 2]),
    203,
    'get_pixel_color_a 3-arg queries explicit pattern 2',
  );

  // 3. disc-011: All 12 color/tr properties clamp strictly to [0, 255] (FUN_00558ad0..FUN_00558ce0)
  for (const p of [27, 28, 29, 30, 31, 32, 33, 34, 23, 57, 58, 59]) {
    prop(6, [p], -50);
    assert.equal(prop(6, [p]), 0, `property ${p} must clamp negative to 0`);
    prop(6, [p], 999);
    assert.equal(prop(6, [p]), 255, `property ${p} must clamp >255 to 255`);
    prop(6, [p], 128);
    assert.equal(prop(6, [p]), 128);
  }

  // 4. disc-012: init_param (37) resets transform/color/visibility/button WITHOUT freeing graphic/name/type
  prop(6, [3], 123);
  prop(6, [4], 456);
  prop(6, [5], 789);
  prop(6, [44], 3);
  prop(6, [92], 1);
  prop(6, [139], 1);
  await cmd(6, [50], [10, 20, 30]); // set_rotate(rx, ry, rz)
  assert.deepEqual([prop(6, [15]), prop(6, [16]), prop(6, [17])], [10, 20, 30]);
  await cmd(6, [42], [7, 2, 4, 9]); // set_button(id, group, actionNo, seNo)
  await cmd(6, [26], ['on_btn']); // set_button_call
  await cmd(6, [98], [1]); // set_button_push_keep
  await cmd(6, [175], [1]); // set_button_alpha_test
  assert.equal(await cmd(6, [188]), 7);
  assert.equal(await cmd(6, [189]), 2);
  assert.equal(await cmd(6, [190]), 4);
  assert.equal(await cmd(6, [191]), 9);
  // #131: short set_button overloads zero later slots (0x55c39c forms);
  // negative group clears the count (getter -1); group_no is raw.
  await cmd(6, [42], [7, 2]);
  assert.equal(await cmd(6, [190]), 0, '2-arg form: action_no=0 not -1');
  assert.equal(await cmd(6, [191]), 0, '2-arg form: se_no=0');
  assert.equal(await cmd(6, [189]), 2);
  await cmd(6, [42], [7, -5, 4, 9]);
  assert.equal(await cmd(6, [189]), -1, 'negative group clears count -> get = -1');
  await cmd(6, [42], [7, 123456]);
  assert.equal(await cmd(6, [189]), 123456, 'raw group_no, no modulo');
  // #132: hit-state bounds precede script state (0x602673 signed js).
  player.game.config.set('BUTTON_ACTION.000', '"a"');
  await cmd(6, [42], [7, 2, 0, 9]);
  await cmd(6, [96]);
  assert.equal(await cmd(6, [124]), 3, 'select state with valid action_no');
  await cmd(6, [42], [7, 2, -1, 9]);
  assert.equal(await cmd(6, [124]), 0, 'action_no=-1 bounds before select state');
  await cmd(6, [42], [7, 2, 5, 9]);
  assert.equal(await cmd(6, [124]), 0, 'action_no>=count bounds');
  await cmd(6, [42], [7, 2, 0, 9]);
  await cmd(6, [95]);
  player.decisions.set(2, 7);
  assert.equal(await cmd(6, [124]), 2, 'decided -> 2 even when group inactive');
  player.decisions.delete(2);
  const realButtonState = player.display.buttonState;
  player.display.buttonState = () => 7;
  assert.equal(await cmd(6, [124]), 1, 'hit checked before pushed');
  player.display.buttonState = realButtonState;
  await cmd(6, [42], [7, 2, 4, 9]);
  assert.equal(await cmd(6, [119]), 1);
  assert.equal(await cmd(6, [176]), 1);
  await cmd(6, [60]); // clear_button_call
  assert.equal(player.objects[1].get(6).buttonCall, undefined);

  await cmd(6, [37]); // init_param!
  assert.equal(await cmd(6, [62]), 'spr', 'init_param preserves file name');
  assert.equal(await cmd(6, [174]), 1, 'init_param preserves object type');
  assert.equal(prop(6, [0]), 0, 'init_param resets disp=0');
  assert.equal(prop(6, [3]), 0, 'init_param resets x=0');
  assert.equal(prop(6, [5]), 0, 'init_param resets z=0');
  assert.equal(prop(6, [12]), 1000, 'init_param resets scale_x=1000');
  assert.equal(prop(6, [14]), 1000, 'init_param resets scale_z=1000');
  assert.equal(prop(6, [27]), 255, 'init_param resets tr=255');
  assert.equal(prop(6, [44]), -1, 'init_param resets world=-1');
  assert.equal(prop(6, [139]), 0, 'init_param resets click_disable=0');
  assert.equal(prop(6, [92]), 1, 'init_param preserves wipe_erase (+0x1b4, only reset by init 35)');
  assert.equal(await cmd(6, [189]), -1, 'init_param clears button -> group_no=-1');
  assert.equal(await cmd(6, [190]), -1, 'init_param clears button -> action_no=-1');
  assert.equal(await cmd(6, [191]), -1, 'init_param clears button -> se_no=-1');

  // 5. disc-013: object.f (111) sets/clear/init & bit views + z_rep (110) / x_rep clear (8) + z_eve (65)
  await cmd(6, [111, 2], [4]); // resize(4)
  await cmd(6, [111, 1], [1, 10, 20, 30]); // sets(1, 10, 20, 30)
  assert.deepEqual(
    [prop(6, [111, -1, 0]), prop(6, [111, -1, 1]), prop(6, [111, -1, 2]), prop(6, [111, -1, 3])],
    [0, 10, 20, 30],
  );
  await cmd(6, [111, 8], [1, 2, 77]); // clear(1, 2, 77)
  assert.deepEqual(
    [prop(6, [111, -1, 1]), prop(6, [111, -1, 2]), prop(6, [111, -1, 3])],
    [77, 77, 30],
  );
  prop(6, [111, 3, -1, 0], 1); // bit[0] = 1
  assert.equal(prop(6, [111, 3, -1, 0]), 1);
  assert.equal(prop(6, [111, -1, 0]), 1);
  await cmd(6, [111, 10]); // init
  assert.deepEqual([prop(6, [111, -1, 0]), prop(6, [111, -1, 1])], [0, 0]);
  // #17: object.f element bounds == current vector size (0x55ab9e -> 0x55d3d0
  // -> bound leaf 0x560da0): OOB sets store nothing and do not expand.
  prop(6, [111, -1, 4], 99);
  assert.equal(prop(6, [111, -1, 4]), 0, 'f[4] at size 4 is out of bounds');
  assert.equal(player.objects[1].get(6).flags.length, 4, 'OOB set does not expand flags');
  await cmd(6, [111, 1], [3, 7, 8]); // sets(3, 7, 8): idx 3 stored, idx 4 dropped
  assert.equal(prop(6, [111, -1, 3]), 7);
  assert.equal(prop(6, [111, -1, 4]), 0);
  prop(6, [111, 3, -1, 128], 1); // bit word 4 >= size 4
  assert.equal(prop(6, [111, 3, -1, 128]), 0, 'f.bit word at size is out of bounds');
  assert.equal(player.objects[1].get(6).flags.length, 4);

  await cmd(6, [54, 2], [3]); // x_rep.resize(3)
  await cmd(6, [54, 8], [0, 2, 55]); // x_rep.clear(0, 2, 55)
  assert.deepEqual(
    [prop(6, [54, -1, 0]), prop(6, [54, -1, 1]), prop(6, [54, -1, 2])],
    [55, 55, 55],
  );
  await cmd(6, [65, 0], [300, 0, 0, 0]); // z_eve.set
  assert.equal(prop(6, [5]), 300);
});

test('math.tan mulss+cvttss2si parity, tr_rep[] out-of-range no-op/0, and raw push_keep/alpha_test storage (1.1.141.3)', async () => {
  const player = makeMockPlayer({
    display: {
      objectGraphic: async (name, pat) => ({
        image: {},
        width: 32,
        height: 32,
        x: 0,
        y: 0,
        centerX: 0,
        centerY: 0,
        tag: `${name}#${pat}`,
      }),
      graphicCutCount: () => 10,
    },
    saves: new Map([[0, {thumbnail: new Uint8Array([1])}]]),
    cgTable: new Map(),
    cgFlags: new Map(),
  });
  const math = (member, ...args) => player.command({path: [39, member], args, named: []});
  // Native tan case 0x55f165 (mulss, divss) -> leaf 0x562eb0 -> shared tail 0x55f126 (mulss, cvttss2si):
  // both angle conversion and scaled product round at each single-precision op before truncation.
  assert.equal(await math(8, 450, 1000), 999);
  assert.equal(
    await math(8, 900, 3),
    39736208,
    'tan must round mulss before divss and mulss product',
  );
  assert.equal(await math(8, -900, 3), -39736208);
  // Overflow saturates to INT32_MIN via cvttss2si instead of wrapping modulo 2^32.
  assert.equal(await math(8, 900, 1000), -2147483648);
  assert.equal(await math(8, -900, 1000), -2147483648);

  const cmd = (id, tail, args = [], named = []) =>
    player.objectCommand({path: [37, 2, -1, id, ...tail], args, named, scene: 's0'});
  const prop = (id, tail, val) => player.property([37, 2, -1, id, ...tail], val);
  await cmd(6, [38], ['spr', 1, 0, 0, 2]);

  // tr_rep[141]: jump table 0x55ca08[141]=0x559e7c -> 0x55d9f0 -> leaf 0x561710.
  // Out-of-range index returns NULL: int get pushes 0 (0x55dab1), set stores nothing.
  await cmd(6, [141, 2], [2]); // tr_rep.resize(2)
  assert.deepEqual([prop(6, [141, -1, 0]), prop(6, [141, -1, 1])], [255, 255]);
  prop(6, [141, -1, 1], 100);
  assert.equal(prop(6, [141, -1, 1]), 100);
  prop(6, [141, -1, 5], 77); // out-of-range set must not expand the vector
  assert.equal(prop(6, [141, -1, 5]), 0, 'out-of-range tr_rep get returns 0');
  assert.equal(prop(6, [141, -1, 2]), 0, 'tr_rep[count] is out of range');
  assert.equal(player.objects[1].get(6).trOffsets.length, 2, 'tr_rep length must not grow');

  // push_keep (98/+0x348 @0x55c49e, get 119 @0x55c4b5) and alpha_test
  // (175/+0x368 @0x55c4c5, get 176 @0x55c4dc) store the raw int argument.
  await cmd(6, [98], [5]);
  assert.equal(await cmd(6, [119]), 5, 'push_keep getter returns the raw stored int');
  await cmd(6, [175], [-3]);
  assert.equal(await cmd(6, [176]), -3, 'alpha_test getter returns the raw stored int');
  await cmd(6, [98], [0]);
  assert.equal(await cmd(6, [119]), 0);
  await cmd(6, [175], [1]);
  assert.equal(await cmd(6, [176]), 1);
});

test('save-count fields use native %d wrap + validator + presets (#28)', async () => {
  const mk = (entries) =>
    makeMockPlayer({
      game: {
        config: new Map(entries),
        pack: {commandNames: [], commandScenes: [], sceneNames: ['main']},
        saveKey: 'test-savecounts',
      },
      selectionSaves: [],
      savePoint: {timestamp: 1},
    });
  const sys = (player, member, ...args) => player.command({path: [63, member], args, named: []});

  // Presets (loader writes at 0x696318..): SAVE 10, QUICK 3 retained when keys absent.
  const empty = mk([]);
  assert.equal(await sys(empty, 68), 10, 'SAVE.CNT preset 10 (syscom 68)');
  assert.equal(await sys(empty, 168), 3, 'QUICK_SAVE.CNT preset 3 (syscom 168)');
  assert.equal(
    empty.saveSlotAddress(10)[0],
    empty.quickSaves,
    'slot 10 is quick[0] under preset counts',
  );
  assert.equal(empty.saveSlotAddress(10)[1], 0);

  // %d grammar then signed validator 0x6a2d80: junk/wrap parse, range-fail -> preset.
  for (const raw of ['10abc', '4294967306', '10001']) {
    const p = mk([['SAVE.CNT', raw]]);
    assert.equal(await sys(p, 68), 10, `SAVE.CNT=${raw} resolves to 10`);
  }
  assert.equal(await sys(mk([['SAVE.CNT', '7']]), 68), 7);
  assert.equal(
    await sys(mk([['QUICK_SAVE.CNT', '0']]), 168),
    0,
    'QUICK_SAVE.CNT=0 passes [0,10000]',
  );

  // END_SAVE.CNT validator max is 1: '2' fails -> preset 0 (no end slot).
  const endBad = mk([['END_SAVE.CNT', '2']]);
  assert.equal(
    endBad.saveSlotAddress(13)[0],
    endBad.saves,
    'END_SAVE.CNT=2 invalid -> preset 0, slot 13 stays ordinary',
  );
  const endOk = mk([
    ['END_SAVE.CNT', '1'],
    ['SAVE.CNT', '10'],
    ['QUICK_SAVE.CNT', '3'],
  ]);
  assert.equal(endOk.saveSlotAddress(13)[0], endOk.endSaves, 'END_SAVE.CNT=1: slot 13 is end[0]');

  // SEL_SAVE.CNT validator min is 1: '0' fails -> preset 1 (one checkpoint kept).
  const sel = mk([['SEL_SAVE.CNT', '0']]);
  sel.rememberSelection({timestamp: 1});
  sel.rememberSelection({timestamp: 2});
  assert.equal(
    sel.selectionSaves.length,
    1,
    'SEL_SAVE.CNT=0 invalid -> preset 1 retains one checkpoint',
  );
});

test('Phase 5 Batch 5 Ghidra fixes: syscom (0x569f60) message_speed [0..100], auto_min_wait [0..5000], koe_mode clamp, get_quick_save_value (184), sound_onoff (280..282), font/extra/msg_back getters', async () => {
  const written = [];
  const listState = [7, 7, 7];
  const audio = Object.assign(Object.create(SiglusAudio.prototype), {
    levels: new Map(),
    disabled: new Set(),
    soundLevels: new Map(),
    soundDisabled: new Set(),
    updateGains() {},
  });
  const player = makeMockPlayer({
    audio,
    playback: {
      messageSpeed: 50,
      autoCharacterWait: 100,
      autoMinimumWait: 1000,
      voiceDuckLevel: 128,
      messageNowait: false,
      voiceDuckEnabled: true,
    },
    playbackDefaults: {
      messageSpeed: 50,
      autoCharacterWait: 100,
      autoMinimumWait: 1000,
      voiceDuckLevel: 128,
      messageNowait: false,
      voiceDuckEnabled: true,
    },
    messageFont: {name: 'CustomFont', bold: false, shadow: 0},
    defaultMessageFont: {name: 'DefaultFont', bold: false, shadow: 1},
    applyMessageFont() {},
    persistOptions() {},
    quickSaves: new Map([[0, {customValues: [11, 22, 33]}]]),
    writeSlot(slots, idx, save) {
      slots.set(idx, save);
    },
    localExtraSwitches: new Map(),
    backlog: [{name: 'Alice', text: [{text: 'Hello'}, {text: ' world'}], voices: [{id: 500}]}],
    historyPoints: new WeakMap(),
    // Bounds-emulating intlist (leaf 0x560da0 semantics via vm.property):
    // read OOB/negative -> 0, write OOB/negative -> skip.
    vm: {
      readIntList: (_ref, ofs, cnt) =>
        Array.from({length: cnt}, (_, i) => {
          const idx = ofs + i;
          return idx >= 0 && idx < listState.length ? listState[idx] : 0;
        }),
      writeIntList: (_ref, ofs, out) => {
        written.push(...out);
        out.forEach((v, i) => {
          const idx = ofs + i;
          if (idx >= 0 && idx < listState.length) listState[idx] = v;
        });
      },
    },
  });
  const call = (member, ...args) => player.command({path: [63, member], args, named: []});

  // 1. disc-014: messageSpeed clamps to [0, 100] (0x56cb52) and autoMinimumWait clamps to [0, 5000] (0x56cc3f)
  await call(46, 200);
  assert.equal(await call(48), 100, 'syscom.set_message_speed (46) must clamp to 100');
  await call(54, 9999);
  assert.equal(await call(56), 5000, 'syscom.set_auto_mode_min_wait (54) must clamp to 5000');

  // 2. disc-015: set_koe_mode (148, 0x56c7fd) resets invalid values outside {0,1,2} to 0
  await call(148, 2);
  assert.equal(await call(150), 2);
  await call(148, 99);
  assert.equal(await call(150), 0, 'syscom.set_koe_mode (148) must clamp invalid values to 0');

  // 3. disc-016: get_quick_save_value (184, 0x56bba5) reads quick-save customValues into VM intlist
  await call(184, 0, [30], 0, 3);
  assert.deepEqual(
    written,
    [11, 22, 33],
    'syscom.get_quick_save_value (184) must populate intlist',
  );
  assert.deepEqual(listState, [11, 22, 33]);

  // #8: ofs is passed unclamped natively (0x56b64d stores [eax+0x2d0] raw;
  // per-element leaf 0x560da0 rejects negative/OOB). With ofs=-1,cnt=3:
  // get (184) skips index -1 and shifts transfers; set (185) reads 0 at -1.
  listState.splice(0, 3, 7, 7, 7);
  await call(184, 0, [30], -1, 3);
  assert.deepEqual(listState, [22, 33, 7], '184 with ofs=-1 shifts: idx -1 skipped, 0<-22, 1<-33');
  listState.splice(0, 3, 7, 8, 9);
  await call(185, 0, [30], -1, 3);
  assert.deepEqual(
    player.quickSaves.get(0).customValues,
    [0, 7, 8],
    '185 with ofs=-1 writes custom[0]=0 (negative read), custom[1]=list[0], custom[2]=list[1]',
  );

  // 4. disc-017: sound_onoff (280/281/282), font bold/shadow/reset (296/297/307/308/326), local extra switch/mode (189..191, 164..166), msg_back (336..339)
  assert.equal(await call(282, 5), 1);
  await call(280, 5, 0);
  assert.equal(await call(282, 5), 0);
  await call(281, 5);
  assert.equal(await call(282, 5), 1);
  assert.equal(await call(282, 99), 1, 'OOB sound_onoff returns 1');

  await call(296, 1);
  assert.equal(await call(307), 1);
  await call(297, 2);
  assert.equal(await call(308), 2);
  await call(326);
  assert.equal(await call(284), 'DefaultFont');

  await call(189, 2, 1);
  assert.equal(await call(191, 2), 1);
  await call(190, 2);
  assert.equal(await call(191, 2), 0);

  await call(164, 1, 3);
  assert.equal(await call(166, 1), 3);
  await call(165, 1);
  assert.equal(await call(166, 1), 0);

  assert.equal(await call(336, 0), 'Alice');
  assert.equal(await call(337, 0), 'Hello world');
  assert.equal(await call(338, 0), 1);
  assert.equal(await call(339, 0), 0);
});

test('Phase 5 Batch 6+7 Ghidra fixes (disc-018..023): CONFIG.*.ONOFF dot keys, syscom 330/331/164..166/189..191/311..319 defaults, effect clamps+intevent 14..16, pcmch/bgm fades+pause+wait, vm include prune+str.mid/search_last', async () => {
  // 1. disc-018, disc-019, disc-020: CONFIG.*.ONOFF dot lookup, syscom 330/331, Gameexe defaults for 164..166, 189..191, 311..313, 317..319
  const stoppedAudio = [];
  const pausedPcm = [];
  const startedPcm = [];
  const startedBgm = [];
  let waitedBgm = 0;
  const player = makeMockPlayer({
    options: new Map(),
    localExtraSwitches: new Map(),
    stageEffects: new Map(),
    bgmListened: new Set(),
    recordBgmListened() {},
    persistOptions() {},
    applyScreenEffects() {},
    waitAudio: async (ch, canSkip) => {
      if (ch === 'bgm') waitedBgm++;
      return 0;
    },
    audio: {
      stop: (ch, fade) => stoppedAudio.push([ch, fade]),
      pausePcm: (ch, fade) => pausedPcm.push([ch, fade]),
      pcmStart: (ch, src, ready, fade) => startedPcm.push({ch, src, ready, fade}),
      bgmStart: (name, loop, fadeIn, fadeOut, delay, start) =>
        startedBgm.push({name, loop, fadeIn, fadeOut, delay, start}),
      bgmName: () => 'bgm01',
    },
  });
  // Native Gameexe keys use dots before ONOFF (0x699d00)
  player.game.config.set('CONFIG.WHEEL_NEXT_MESSAGE.ONOFF', '1');
  player.game.config.set('CONFIG.SKIP_WIPE_ANIME.ONOFF', '1');
  player.game.config.set('SYSTEM.EXTRA_INT_VALUE.CNT', '2');
  player.game.config.set('SYSTEM.EXTRA_INT_VALUE.000', '42');
  player.game.config.set('SYSTEM.EXTRA_INT_VALUE.001', '-7');
  player.game.config.set('SYSTEM.EXTRA_STR_VALUE.CNT', '2');
  player.game.config.set('SYSTEM.EXTRA_STR_VALUE.000', '"BG"');
  player.game.config.set('SYSTEM.EXTRA_STR_VALUE.001', '"TK"');
  player.game.config.set('SYSTEM.EXTRA_STR_VALUE.002', '"OOB"');
  player.game.config.set('CONFIG.GLOBAL_EXTRA_MODE.001.MODE', '4');
  player.game.config.set('CONFIG.OBJECT_DISP.002.ONOFF', '1');
  player.game.config.set('CONFIG.MOUSE_CURSOR_HIDE_ONOFF', '1');
  player.game.config.set('CONFIG.MOUSE_CURSOR_HIDE_TIME', '5000');
  player.game.config.set('SE.007', '"sys_click"');

  const sys = (member, ...args) => player.command({path: [63, member], args, named: []});

  // disc-018: CONFIG.WHEEL_NEXT_MESSAGE.ONOFF and CONFIG.SKIP_WIPE_ANIME.ONOFF read dot-form keys
  assert.equal(
    await sys(121),
    1,
    'WHEEL_NEXT_MESSAGE_ONOFF must read CONFIG.WHEEL_NEXT_MESSAGE.ONOFF',
  );
  assert.equal(await sys(118), 1, 'SKIP_WIPE_ANIME_ONOFF must read CONFIG.SKIP_WIPE_ANIME.ONOFF');
  await sys(119, 0);
  assert.equal(await sys(121), 0);
  await sys(120); // reset to Gameexe default
  assert.equal(await sys(121), 1);

  // disc-019: syscom 330 (get_system_extra_int_value) & 331 (get_system_extra_str_value)
  assert.equal(await sys(330, 0), 42);
  assert.equal(await sys(330, 1), -7);
  assert.equal(await sys(330, 2), 0, 'OOB extra_int returns 0');
  assert.equal(await sys(330, -1), 0);
  assert.equal(await sys(331, 0), 'BG');
  assert.equal(await sys(331, 1), 'TK');
  assert.equal(await sys(331, 2), '', 'OOB extra_str returns empty string');
  assert.equal(await sys(331, -1), '');

  // disc-020: Gameexe defaults + reset for 164..166 (global_extra_mode), 189..191 (object_disp), 311..313 & 317..319 (mouse_cursor_hide)
  assert.equal(
    await sys(166, 1),
    4,
    'global_extra_mode[1] defaults to CONFIG.GLOBAL_EXTRA_MODE.001.MODE',
  );
  await sys(164, 1, 9);
  assert.equal(await sys(166, 1), 9);
  await sys(165, 1);
  assert.equal(await sys(166, 1), 4, 'global_extra_mode reset restores Gameexe default');

  assert.equal(await sys(191, 2), 1, 'object_disp[2] defaults to CONFIG.OBJECT_DISP.002.ONOFF');
  await sys(189, 2, 0);
  assert.equal(await sys(191, 2), 0);
  await sys(190, 2);
  assert.equal(await sys(191, 2), 1, 'object_disp reset restores Gameexe default');
  // local_extra_switch (300/301) remains completely independent from object_disp (189..191)
  await sys(300, 2, 0);
  assert.equal(await sys(301, 2), 0);
  assert.equal(await sys(191, 2), 1, 'syscom 300 must not overwrite object_disp 191');

  assert.equal(
    await sys(313),
    1,
    'mouse_cursor_hide_onoff defaults to CONFIG.MOUSE_CURSOR_HIDE_ONOFF',
  );
  await sys(311, 0);
  assert.equal(await sys(313), 0);
  await sys(312);
  assert.equal(await sys(313), 1);

  assert.equal(
    await sys(319),
    5000,
    'mouse_cursor_hide_time defaults to CONFIG.MOUSE_CURSOR_HIDE_TIME',
  );
  await sys(317, 1500);
  assert.equal(await sys(319), 1500);
  await sys(318);
  assert.equal(await sys(319), 5000);

  // 2. disc-021: effect property clamps [0..255] (props 3..13), bool 31/32, intevent channels 14..16 (x/y/z)
  player.property([70, 31, -1, 0, 3], -20);
  assert.equal(player.property([70, 31, -1, 0, 3]), 0, 'effect mono (prop 3) clamps <0 to 0');
  player.property([70, 31, -1, 0, 10], 400);
  assert.equal(
    player.property([70, 31, -1, 0, 10]),
    255,
    'effect color_rate (prop 10) clamps >255 to 255',
  );
  player.property([70, 31, -1, 0, 31], 5);
  assert.equal(player.property([70, 31, -1, 0, 31]), 1, 'effect prop 31 normalizes to boolean 0|1');
  await player.command({path: [70, 31, -1, 0, 14, 0], args: [120, 0, 0], named: []});
  assert.equal(
    player.property([70, 31, -1, 0, 0]),
    120,
    'effect x_eve (channel 14) writes prop 0 (x)',
  );
  await player.command({path: [70, 31, -1, 0, 16, 0], args: [-45, 0, 0], named: []});
  assert.equal(
    player.property([70, 31, -1, 0, 2]),
    -45,
    'effect z_eve (channel 16) writes prop 2 (z)',
  );

  // 3. disc-022: pcmch.stop (5) 100ms 0-arg default, pcmch.pause (10), pcmch.play named(9) se_no + volumeType clamp, bgm.play named(2) wait_flag
  await player.command({path: [44, -1, 2, 5], args: [], named: []});
  assert.deepEqual(
    stoppedAudio,
    [['pcm2', 100]],
    'pcmch.stop() with 0 args defaults fade to 100ms',
  );
  await player.command({path: [44, -1, 2, 10], args: [], named: []});
  assert.deepEqual(pausedPcm, [[2, 100]], 'pcmch.pause() with 0 args defaults fade to 100ms');
  await player.command({path: [44, -1, 2, 10], args: [250], named: []});
  assert.deepEqual(pausedPcm[1], [2, 250], 'pcmch.pause(250) passes explicit fade');
  await player.command({path: [44, -1, 1, 0], args: [7, 99], named: [9, 3]});
  assert.equal(startedPcm.length, 1);
  assert.equal(startedPcm[0].src.resource, 'sys_click', 'pcmch.play named(9) resolves SE.007');
  assert.equal(startedPcm[0].src.volumeType, 2, 'pcmch.play clamps OOB volumeType >31 to 2');

  await player.command({path: [42, 0], args: ['bgm01', 1], named: [2]});
  assert.equal(waitedBgm, 1, 'bgm.play with named(2)=1 waits for bgm');

  // 4. disc-023: vm.ts user command (include >= 0) pruned-frame unwinding + str.mid negative start + str.search_last("") === -1
  const w32 = (v) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff];
  const pushInt = (v) => [2, ...w32(10), ...w32(v)];
  const callCmd = (root, argSpecs, retForm = 0) => [
    8,
    ...pushInt(root),
    ...argSpecs.flatMap((a) => pushInt(a)),
    48,
    ...w32(0),
    ...w32(argSpecs.length),
    ...argSpecs.map(() => w32(10)).flat(),
    ...w32(0),
    ...w32(retForm),
  ];
  const retVoid = [21, ...w32(0)];
  const makeScene = (name, codeBytes, entries = [0], commands = []) => {
    const code = new Uint8Array(codeBytes);
    return {
      name,
      code,
      view: new DataView(code.buffer),
      labels: entries,
      entries,
      strings: [],
      properties: [],
      commands,
    };
  };
  // User command ID = (0x7e << 24) | idx -> globalCommand include index -> scene u1/u2 entry 0
  const USER_CMD_0 = (0x7e << 24) | 0;
  const USER_CMD_1 = (0x7e << 24) | 1;
  const u0 = makeScene('u0', [...callCmd(USER_CMD_0, []), ...callCmd(910, []), ...retVoid]);
  const u1 = makeScene('u1', [...callCmd(USER_CMD_1, []), ...callCmd(911, []), ...retVoid]);
  const u2 = makeScene('u2', [...callCmd(912, []), ...retVoid]);
  const scenes = new Map([
    ['u0', u0],
    ['u1', u1],
    ['u2', u2],
  ]);
  const pack = {
    sceneNames: ['u0', 'u1', 'u2'],
    commandNames: ['cmd0', 'cmd1'],
    commandScenes: [1, 0, 2, 0],
    properties: [],
    scene: (name) => scenes.get(name),
  };
  const log = [];
  const ctrl = new AbortController();
  const vm = new SiglusVm(
    pack,
    {
      trace() {},
      property() {
        return undefined;
      },
      async command(c) {
        if (c.path[0] === 910 || c.path[0] === 911) {
          log.push(`resumed:${c.path[0]}`);
          return 0;
        }
        if (c.path[0] === 912) {
          // Prune caller u1 (depth 1 below u2)
          vm.delCallStack(1);
          return 0;
        }
        return undefined;
      },
    },
    ctrl.signal,
  );
  await vm.run('u0', 0);
  assert.deepEqual(
    log,
    ['resumed:910'],
    'pruned intermediate user-command frame u1 must NOT resume',
  );

  // str.mid negative start + str.search_last("") === receiver.length (verified raw x86 1.1.141.3 0x55e792..0x55e7df, disc-056)
  assert.equal(
    vm.stringCommand('abcdef', 3, [-2, 4]),
    'ab',
    'str.mid(-2, 4) matches native end=rawStart+len=2',
  );
  assert.equal(vm.stringCommand('abcdef', 3, [-5, 2]), '', 'str.mid(-5, 2) returns empty');
  assert.equal(
    vm.stringCommand('abcdef', 11, ['']),
    6,
    'str.search_last("") returns receiver.length in native x86',
  );
  assert.equal(vm.stringCommand('ababa', 11, ['ba']), 3);
});

test('Final Audit Ghidra fixes (disc-024..025): math.angle/asin/acos/atan (39.16/17/18/22, 0x55f187..0x55f32e) and intlist bit16/bit8 mapping (6=16bit, 7=8bit, 0x55d587..0x55d629)', async () => {
  const player = makeMockPlayer({
    system: new Map(),
    galleryFlags: new Map(),
    persistGalleryFlags() {},
  });
  // Stub global localStorage for system (31) writes
  const prevStorage = globalThis.localStorage;
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  try {
    const call = (path, ...args) => player.command({path, args, named: []});
    // 1. disc-024: math.angle (39.22) returns [0..3599] tenths of a degree
    assert.equal(await call([39, 22], 0, 0, 10, 0), 0);
    assert.equal(await call([39, 22], 0, 0, 0, 10), 900);
    assert.equal(await call([39, 22], 0, 0, -10, 0), 1800);
    assert.equal(await call([39, 22], 0, 0, 0, -10), 2700);
    assert.equal(await call([39, 22], 0, 0, 10, -10), 3150);
    // Tier B: math.asin (16), math.acos (17), math.atan (18)
    assert.equal(await call([39, 16], 1, 2), 300);
    assert.equal(await call([39, 16], 1, 0), 0, 'asin div-by-zero returns 0');
    assert.equal(await call([39, 17], 1, 2), 600);
    assert.equal(await call([39, 17], 1, 0), 0, 'acos div-by-zero returns 0');
    assert.equal(await call([39, 18], 1, 1), 450);
    assert.equal(await call([39, 18], 1, 0), 0, 'atan div-by-zero returns 0');

    // 2. disc-025: Native 0x55d587..0x55d629 maps 3->1bit, 4->2bit, 5->4bit, 6->16bit, 7->8bit!
    // Z.bit16[0] & Z.bit16[1] (31.6.-1.*) MUST alias Z[0] (31.-1.0) and persist unsigned 16-bit!
    player.property([31, 6, -1, 0], 0x1234);
    player.property([31, 6, -1, 1], 0xabcd);
    assert.equal(player.property([31, 6, -1, 0]), 0x1234);
    assert.equal(player.property([31, 6, -1, 1]), 0xabcd, 'bit16 read must be unsigned (movzx)');
    assert.equal(player.property([31, -1, 0]) | 0, 0xabcd1234 | 0, 'Z.bit16 must alias Z[0]');
    assert.ok(
      store.has(player.game.saveKey + ':system'),
      'Z.bit16 writes must persist to localStorage',
    );

    // Z.bit8[0..3] (31.7.-1.*) reads the 4 bytes of Z[0]
    assert.equal(player.property([31, 7, -1, 0]), 0x34);
    assert.equal(player.property([31, 7, -1, 1]), 0x12);
    assert.equal(player.property([31, 7, -1, 2]), 0xcd);
    assert.equal(player.property([31, 7, -1, 3]), 0xab);

    // G.bit16 (32.6.-1.*) & G.bit8 (32.7.-1.*) alias G[0] (galleryFlags)
    player.property([32, 6, -1, 1], 0x5678);
    assert.equal(player.property([32, -1, 0]), 0x56780000);
    assert.equal(player.property([32, 7, -1, 2]), 0x78);
    assert.equal(player.property([32, 7, -1, 3]), 0x56);

    // object.f bit views (111.6 = 16bit, 111.7 = 8bit) MUST NOT be swapped!
    // Native f vector starts at size 0 (DrawObject ctor stack arg 0 at
    // 0x5f4c01 -> register helper 0x5d23b0), so resize(1) first (#17 bounds).
    await call([38, 2, -1, 5, 111, 2], 1);
    player.property([38, 2, -1, 5, 111, 6, -1, 1], 0xbeef);
    assert.equal(
      player.property([38, 2, -1, 5, 111, -1, 0]) | 0,
      0xbeef0000 | 0,
      'object.f.bit16[1] shifts by 16 bits',
    );
    assert.equal(
      player.property([38, 2, -1, 5, 111, 7, -1, 2]),
      0xef,
      'object.f.bit8[2] reads byte 2',
    );
    assert.equal(
      player.property([38, 2, -1, 5, 111, 7, -1, 3]),
      0xbe,
      'object.f.bit8[3] reads byte 3',
    );
  } finally {
    globalThis.localStorage = prevStorage;
  }
});

test('Anemoi Minigame Audit Ghidra fixes (disc-026..028): frame-synchronous key/input edges, objbtngroup start reset, editbox, and nested 112/113/115 channels', async () => {
  // 1. disc-026: Native 0x6c0e20 (input.clear), 0x6c0f70 (input.next), 0x6c0ba0 (keylist.clear),
  //    0x6c0c00 (keylist.next), and 0x553230 (key[vk]): edges stay readable all frame, clear on next frame or input.clear().
  const disp = Object.assign(Object.create(SiglusDisplay.prototype), {
    keys: [
      {down: false, edge: undefined, pending: []},
      {down: false, edge: undefined, pending: []},
    ],
    vkDown: new Set([87]), // 'W' held
    vkPressed: new Set([87, 38]), // 'W' and ArrowUp pressed pending
    vkReleased: new Set([83]), // 'S' released pending
    vkSampledPressed: new Set(),
    vkSampledReleased: new Set(),
    wheelDelta: 2,
    sampledWheel: 0,
    edits: new Map([
      [
        0,
        {
          input: {value: 'UMA', remove() {}, focus() {}},
          result: 'Enter',
        },
      ],
    ]),
    stage: {focus() {}},
  });

  // Before sampleInput(), pending press isn't visible yet; after sampleInput() it stays readable multiple times in same frame
  assert.equal(disp.virtualKeyState(87, 1), 0);
  disp.sampleInput();
  assert.equal(disp.virtualKeyState(87, 1), 1, 'W on_down visible after sampleInput');
  assert.equal(disp.virtualKeyState(87, 1), 1, 'W on_down stays 1 on second read in same frame');
  assert.equal(disp.virtualKeyState(38, 1), 1, 'ArrowUp on_down visible after sampleInput');
  assert.equal(disp.virtualKeyState(83, 4), 1, 'S on_up visible after sampleInput');
  assert.equal(disp.virtualKeyState(87, 6), 1, 'W is_down reflects live held state');
  assert.equal(disp.inputWheel(), 2, 'mouse.wheel sampled cleanly');

  // Next frame clears unrepeated edges without touching held vkDown
  disp.sampleInput();
  assert.equal(disp.virtualKeyState(87, 1), 0, 'W on_down clears on next frame');
  assert.equal(disp.virtualKeyState(38, 1), 0, 'ArrowUp on_down clears on next frame');
  assert.equal(disp.virtualKeyState(83, 4), 0, 'S on_up clears on next frame');
  assert.equal(disp.virtualKeyState(87, 6), 1, 'W is_down still held');
  assert.equal(disp.inputWheel(), 0);

  // input.clear() (0x6c0e20) clears BOTH mouse AND keyboard pending + sampled edges, preserving vkDown
  disp.vkPressed.add(82);
  disp.sampleKeyInput();
  assert.equal(disp.virtualKeyState(82, 1), 1);
  disp.vkPressed.add(72); // pending for next frame
  disp.wheelDelta = -3;
  disp.clearInput(false);
  assert.equal(disp.virtualKeyState(82, 1), 0, 'input.clear clears sampled key edges');
  disp.sampleInput();
  assert.equal(disp.virtualKeyState(72, 1), 0, 'input.clear clears pending key edges');
  assert.equal(disp.inputWheel(), 0, 'input.clear clears pending wheel delta');
  assert.equal(disp.virtualKeyState(87, 6), 1, 'input.clear(false) preserves held vkDown');

  // editbox.clear_input (97.1 -> 0x54fc20 case 0x61 member 1) clears result across all editboxes
  assert.equal(
    disp.editBox(
      0,
      4,
      () => 0,
      () => '',
    ),
    1,
  );
  disp.clearEditBoxInputs();
  assert.equal(
    disp.editBox(
      0,
      4,
      () => 0,
      () => '',
    ),
    0,
  );
  assert.equal(
    disp.editBox(
      0,
      3,
      () => 0,
      () => '',
    ),
    'UMA',
  );

  // #36: destroy (cmd1) keeps the stale result (leaf 0x5cacf0 never writes
  // +0x14c); the entry stays in the vector until clear (cmd7)/recreate.
  disp.edits.get(0).result = 'Escape';
  disp.editBox(
    0,
    1,
    () => 0,
    () => '',
  );
  assert.equal(
    disp.editBox(
      0,
      5,
      () => 0,
      () => '',
    ),
    1,
    'destroyed box keeps Escape result',
  );
  assert.equal(
    disp.editBox(
      0,
      3,
      () => 0,
      () => '',
    ),
    '',
    'destroyed box text is gone',
  );
  disp.editBox(
    0,
    7,
    () => 0,
    () => '',
  );
  assert.equal(
    disp.editBox(
      0,
      5,
      () => 0,
      () => '',
    ),
    0,
    'clear (cmd7) resets stale result',
  );

  // 2. disc-027: objbtngroup.start (case 2, 0x5668e0 -> 0x5d1900) MUST clear prior start_cancel flag & stale decision
  const synced = [];
  const player = makeMockPlayer({
    display: {
      ...disp,
      syncObjectButtonGroups: (groups) => synced.push([...groups]),
      buttonState: () => -1,
      clearKeyInput: () => disp.clearKeyInput(),
      sampleKeyInput: () => disp.sampleKeyInput(),
      clearMouseInput: () => disp.clearMouseInput(),
      sampleMouseInput: () => disp.sampleMouseInput(),
      clearEditBoxInputs: () => disp.clearEditBoxInputs(),
      editBox: (id, cmd, n, s) => disp.editBox(id, cmd, n, s),
      virtualKeyState: (vk, op) => disp.virtualKeyState(vk, op),
    },
    activeGroups: new Set(),
    cancelGroups: new Set(),
    decisions: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    endingFrameActions: new Set(),
    game: {
      saveKey: 'siglus:test',
      config: new Map(),
      pack: {
        commandNames: ['$$fa_swim_uma_tip'],
        commandScenes: [0],
        sceneNames: ['main'],
        scene: () => ({commandNames: ['$$fa_swim_uma_tip']}),
      },
    },
  });
  const call = (path, ...args) =>
    player.command({path, args, named: [], scene: '___mng_hhp', line: 1});

  await call([38, 6, -1, 3, 10]); // start_cancel
  assert.equal(player.cancelGroups.has(3), true);
  player.decisions.set(3, 42);
  await call([38, 6, -1, 3, 2]); // start (non-cancel) must clear cancelGroups and stale decision (-2)
  assert.equal(
    player.cancelGroups.has(3),
    false,
    'objbtngroup.start must clear prior start_cancel flag',
  );
  assert.equal(
    await call([38, 6, -1, 3, 3]),
    -2,
    'objbtngroup.start must clear stale decision to -2',
  );

  // 3. Player keylist.clear (24.3) / keylist.next (24.5) / mouse.clear (46.4) / mouse.next (46.8) / editbox.clear_input (97.1)
  disp.vkPressed.add(74);
  await call([24, 5]); // keylist.next
  assert.equal(await call([24, -1, 74, 1]), 1);
  await call([24, 3]); // keylist.clear
  assert.equal(await call([24, -1, 74, 1]), 0);
  disp.wheelDelta = 4;
  await call([46, 8]); // mouse.next
  assert.equal(disp.inputWheel(), 4);
  await call([46, 4]); // mouse.clear
  assert.equal(disp.inputWheel(), 0);
  disp.edits.get(0).result = 'Escape';
  await call([97, 1]); // editbox.clear_input
  assert.equal(await call([97, -1, 0, 5]), 0);

  // 4. Nested grandchild 113 (y_rep_eve) and 115 (frame_action_ch) channels (used by ___mng_urace_flow_race)
  await call([38, 2, -1, 10, 93, 4], 2); // allocate parent 10 + child list
  await call([38, 2, -1, 10, 93, -1, 1, 93, 4], 3); // allocate child 1 + grandchild list
  await call([38, 2, -1, 10, 93, -1, 1, 93, -1, 2, 48], 0, 0); // instantiate grandchild 2
  await call([38, 2, -1, 10, 93, -1, 1, 93, -1, 2, 113, -1, 1, 0], 48, 200, 0, 0);
  const rootObj = player.objects[0].get(10);
  const grandChild = rootObj?.children?.get(1)?.children?.get(2);
  assert.equal(grandChild?.positionOffsets?.y?.[1], 48);
  assert.equal(grandChild?.offsetEvents?.y?.has(1), true);
  await call([38, 2, -1, 10, 93, -1, 1, 93, -1, 2, 113, -1, 1, 3]); // end
  assert.equal(grandChild?.offsetEvents?.y?.has(1), false);
  assert.equal(grandChild?.positionOffsets?.y?.[1], 48);

  await call([38, 2, -1, 10, 93, -1, 1, 93, -1, 2, 115, 1], 2); // resize(2)
  assert.equal(
    await call([38, 2, -1, 10, 93, -1, 1, 93, -1, 2, 115, 2]),
    2,
    'frame_action_ch.get_size',
  );
  await call([38, 2, -1, 10, 93, -1, 1, 93, -1, 2, 115, -1, 0, 1], -1, '$$fa_swim_uma_tip');
  assert.equal(player.frameActions.has('38.2.-1.10.93.-1.1.93.-1.2.115.-1.0'), true);
  await call([38, 2, -1, 10, 93, -1, 1, 93, -1, 2, 115, -1, 0, 2]);
  assert.equal(player.frameActions.has('38.2.-1.10.93.-1.1.93.-1.2.115.-1.0'), false);

  // 5. disc-029: Native 0x636220 returns empty album (undefined / cutCount=0) for missing G00 instead of throwing
  const emptyDisp = Object.assign(Object.create(SiglusDisplay.prototype), {
    files: new Map(),
    media: new Map(),
    graphicCache: new Map(),
    inFlightGraphics: new Map(),
    compositeCache: new Map(),
    inFlightComposites: new Map(),
    objectMasks: new Map(),
    pendingObjectMasks: new Map(),
    maskUrlCache: new Map(),
  });
  assert.equal(await emptyDisp.objectGraphic('__mng_hp_enemy01', 0), undefined);
  assert.equal(await emptyDisp.graphicCutCount('__mng_hp_enemy01'), 0);
  await emptyDisp.setObjectMask(0, '__mng_ur_paddock_practice_mask');
  assert.deepEqual(emptyDisp.objectMasks.get(0), {
    name: '__mng_ur_paddock_practice_mask',
    x: 0,
    y: 0,
  });

  // 6. disc-030: object.162 (0xa2) & 163 (0xa3) @ 0x55c61f..0x55c66a (called by ___mng_hhp_effect on object ref)
  assert.equal(await call([38, 2, -1, 10, 162], 0), 0);
  await player.command({
    path: [38, 2, -1, 10, 162],
    args: [1],
    named: [0],
    scene: '___mng_hhp_effect',
    line: 117,
  });
  assert.equal(player.objects[0].get(10).renderFlags, 1);
  await call([38, 2, -1, 10, 163]);
  assert.equal(player.objects[0].get(10).renderFlags, 0);

  // 7. disc-031 + disc-058: x_rep_eve (112) & y_rep_eve (113) turn/loop (op 1/2/8/9, 0x55dea0 -> 0x5d2140)
  // Native loop/turn preserves base positionOffsets (0) and stores [from, to] on the offsetEvent.
  assert.equal(
    await call([38, 2, -1, 10, 93, -1, 1, 93, -1, 2, 112, -1, 0, 2], -10, 10, 300, 0, 0),
    0,
  );
  assert.equal(grandChild.positionOffsets?.x?.[0] ?? 0, 0);
  assert.equal(grandChild.offsetEvents.x.get(0).from, -10);
  assert.equal(grandChild.offsetEvents.x.get(0).to, 10);
  assert.equal(grandChild.offsetEvents.x.get(0).time.iterations, Infinity);
  assert.equal(grandChild.offsetEvents.x.get(0).time.direction, 'alternate');
  assert.equal(
    await call([38, 2, -1, 10, 93, -1, 1, 93, -1, 2, 112, -1, 0, 5]),
    1,
    'turn event reports active=1',
  );
  await call([38, 2, -1, 10, 93, -1, 1, 93, -1, 2, 112, -1, 0, 3]);
  assert.equal(await call([38, 2, -1, 10, 93, -1, 1, 93, -1, 2, 112, -1, 0, 5]), 0);
  // #128: child-list shrink destroys removed children incl. frame actions.
  await call([38, 2, -1, 10, 93, -1, 1, 93, -1, 2, 115, -1, 0, 1], -1, '$$fa_swim_uma_tip');
  assert.equal(player.frameActions.has('38.2.-1.10.93.-1.1.93.-1.2.115.-1.0'), true);
  await call([38, 2, -1, 10, 93, 4], 1);
  assert.equal(
    player.frameActions.has('38.2.-1.10.93.-1.1.93.-1.2.115.-1.0'),
    false,
    'ghost FA purged on shrink (dtor 0x556bb0)',
  );
  assert.equal(
    [...player.frameActionCounters.keys()].some((k) => k.startsWith('38.2.-1.10.93.-1.1.')),
    false,
  );
  await call([38, 2, -1, 10, 93, 4], 2);
  assert.equal(await call([38, 2, -1, 10, 93, -1, 1, 115, 2]), 0, 'fresh channels on regrow');
});

test('Batch 1 leaf-verification (disc-032): stage effect wipe promotion, wipe_copy/wipe_erase, and INT32_MIN/INT32_MAX layer defaults (0x609350 & 0x616060)', async () => {
  const display = {
    messageWindow: 0,
    finishWipe() {},
    closeMessage() {},
    clearFace() {},
    setScreenEffect(agg) {
      display.lastEffect = agg;
    },
    show: async () => {},
    showObjects: async () => {},
    syncObjectButtonGroups() {},
  };
  const player = Object.create(SiglusPlayer.prototype);
  Object.assign(player, {
    display,
    objects: [new Map(), new Map()],
    stageEffects: new Map(),
    messageFaces: new Map(),
    options: new Map(),
    backButtonGroups: new Map(),
    activeGroups: new Set(),
    cancelGroups: new Set(),
    decisions: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    endingFrameActions: new Set(),
    objectMovies: new Set(),
    excallAllocated: false,
    objectsDirty: false,
    messageObjectsDirty: false,
    systemObjectsDirty: false,
    systemFrontObjectsDirty: false,
    unhandledCommands: new Map(),
    unhandledProperties: new Map(),
    game: {config: new Map(), pack: {sceneNames: [], commandNames: []}},
  });

  // 1. Default begin_layer (33) = INT32_MIN, end_layer (34) = INT32_MAX (0x609350)
  assert.equal(
    player.property([37, 4, -1, 0, 33]),
    -2147483648,
    'begin_layer defaults to INT32_MIN',
  );
  assert.equal(player.property([37, 4, -1, 0, 34]), 2147483647, 'end_layer defaults to INT32_MAX');
  assert.equal(player.property([38, 4, -1, 0, 31]), 0, 'wipe_copy defaults to 0');

  // 2. Back-stage effect promotes to front on wipe and back resets (0x616060)
  player.property([37, 4, -1, 0, 3], 180); // back.effect[0].mono = 180
  player.property([37, 4, -1, 0, 6], 64); // back.effect[0].dark = 64
  assert.equal(player.property([38, 4, -1, 0, 3]), 0, 'front effect untouched before wipe');
  await player.wipe(0);
  assert.equal(
    player.property([38, 4, -1, 0, 3]),
    180,
    'back.effect[0].mono promoted to front on wipe',
  );
  assert.equal(
    player.property([38, 4, -1, 0, 6]),
    64,
    'back.effect[0].dark promoted to front on wipe',
  );
  assert.equal(player.property([37, 4, -1, 0, 3]), 0, 'back.effect[0] re-initialized after wipe');
  assert.equal(display.lastEffect.mono, 180, 'promoted front effect applied to display');

  // 3. front.effect[0].wipe_copy = 1 preserves front across wipe unless back.effect[0].wipe_erase = 1
  player.property([38, 4, -1, 0, 31], 1);
  player.property([37, 4, -1, 0, 3], 50);
  await player.wipe(0);
  assert.equal(player.property([38, 4, -1, 0, 3]), 180, 'front.wipe_copy=1 preserves front effect');
  player.property([37, 4, -1, 0, 32], 1); // back.wipe_erase = 1
  await player.wipe(0);
  assert.equal(
    player.property([38, 4, -1, 0, 3]),
    50,
    'back.wipe_erase=1 overrides front.wipe_copy=1',
  );
  assert.equal(player.property([37, 4, -1, 0, 32]), 0, 'back.wipe_erase reset after promotion');
});

test('Batch 2 leaf-verification (disc-033..034): quake compass dir + centered/zoom waveforms (0x54ea00/0x60a3a0), koe_stop 100ms default fade (0x54fc20), and wipe 500ms default duration (0x56e0d0)', async () => {
  const quakeCalls = [];
  const stopCalls = [];
  const wipeCalls = [];
  const player = Object.create(SiglusPlayer.prototype);
  Object.assign(player, {
    display: {
      startQuake(slot, period, cycles, decayCycles, power, direction, centered) {
        quakeCalls.push({slot, period, cycles, decayCycles, power, direction, centered});
        return period * (cycles + decayCycles);
      },
      startZoomQuake(slot, period, cycles, decayCycles, power, cx, cy) {
        quakeCalls.push({zoom: true, slot, period, cycles, decayCycles, power, cx, cy});
        return period * (cycles + decayCycles);
      },
    },
    audio: {
      stop(channel, fade) {
        stopCalls.push({channel, fade});
      },
    },
    runWipeCommand: async (duration) => {
      wipeCalls.push(duration);
    },
    quakeStopped: false,
    unhandledCommands: new Map(),
    unhandledProperties: new Map(),
    game: {config: new Map(), pack: {sceneNames: [], commandNames: []}},
  });

  // 1. disc-033: type 0 uses 8-way compass table (dir=4 -> [0, 1] down, NOT 4 degrees)
  await player.command({
    path: [70, 25, -1, 0, 0],
    args: [0, 100, 1, [20, 4]],
    named: [],
    scene: 's',
    line: 1,
  });
  assert.deepEqual(
    quakeCalls[0].direction,
    [0, 1],
    'quake type 0 dir=4 must map to compass down [0, 1]',
  );
  assert.equal(quakeCalls[0].centered, false);

  // Out-of-range dir_idx yields [0, 0] (not masked & 7)
  await player.command({
    path: [70, 25, -1, 0, 0],
    args: [1, 100, 1, [20, 8]],
    named: [],
    scene: 's',
    line: 2,
  });
  assert.deepEqual(
    quakeCalls[1].direction,
    [0, 0],
    'quake dir_idx=8 must yield [0, 0], not wrap to 0',
  );
  assert.equal(quakeCalls[1].centered, true, 'quake type 1 passes centered=true');

  // Verify SiglusDisplay.startQuake centered bidirectional waveform & startZoomQuake 0x3e800/(256-power) peak
  let capturedKeyframes = null;
  const fakeDisplay = Object.create(SiglusDisplay.prototype);
  Object.assign(fakeDisplay, {
    width: 1280,
    height: 720,
    quakes: new Map(),
    sceneLayers: {
      style: {},
      animate(kf) {
        capturedKeyframes = kf;
        return {playState: 'running', cancel() {}, onfinish: null};
      },
    },
  });
  fakeDisplay.startQuake(0, 100, 1, 0, 20, [1, 0], true);
  // At phase = 75ms (3/4 period), centered type 1 is at negative peak -halfPower = -10px
  const atThreeQuarters = capturedKeyframes.find((k) => Math.abs(k.offset - 0.75) < 0.01);
  assert.equal(atThreeQuarters.translate, '-10px 0px', 'centered quake reaches -power/2 at 3T/4');

  fakeDisplay.startZoomQuake(1, 100, 1, 0, 128, 0, 0);
  // power=128 -> trunc(0x3e800 / (256 - 128)) = 2000 -> scale(2.0000) at phase = T/2
  const atHalf = capturedKeyframes.find((k) => Math.abs(k.offset - 0.5) < 0.01);
  assert.equal(
    atHalf.transform,
    'scale(2.0000)',
    'zoom quake peak at power=128 is 2.0000x (0x60a3a0)',
  );

  // #33: infinite iff cycles==0 && decay==0 exactly (0x60a3cf jne / 0x60a3d7 jne);
  // negative values take the finite path with non-positive total and reset.
  assert.equal(fakeDisplay.startQuake(0, 100, -1, 0, 20, [1, 0]), 0);
  assert.equal(fakeDisplay.isQuakeActive(0), false, 'cycles=-1 resets immediately, not infinite');
  assert.equal(fakeDisplay.startQuake(0, 100, 0, -1, 20, [1, 0]), 0);
  assert.equal(fakeDisplay.isQuakeActive(0), false, 'decay=-1 resets immediately, not infinite');
  assert.equal(fakeDisplay.startZoomQuake(1, 100, 0, -1, 64, 0, 0), 0);
  assert.equal(fakeDisplay.isQuakeActive(1), false, 'zoom decay=-1 resets immediately');
  assert.equal(fakeDisplay.startQuake(0, 100, 0, 0, 20, [1, 0]), 0);
  assert.equal(fakeDisplay.isQuakeActive(0), true, 'cycles=0 decay=0 stays infinite');

  // #44: stage container is slot-independent from screen; op9 check is
  // 2 for infinite-active, 1 for finite-active, 0 inactive (0x54eaed).
  assert.equal(fakeDisplay.quakeCheck(0), 1, 'screen infinite quake checks 1 (b4=0, #127)');
  assert.equal(fakeDisplay.startQuake(0, 100, 0, 0, 20, [1, 0], false, false, 'front'), 0);
  assert.equal(fakeDisplay.quakeCheck(0, 'front'), 1, 'front infinite quake checks 1');
  fakeDisplay.startQuake(0, 100, 1, 0, 20, [1, 0], false, false, 'front');
  assert.equal(fakeDisplay.quakeCheck(0, 'front'), 1, 'front finite quake checks 1');
  fakeDisplay.endShake(0, 300, 'front');
  assert.equal(fakeDisplay.quakeCheck(0, 'front'), 2, 'ending-fade quake checks 2 (#127)');
  fakeDisplay.endShake(0, 0, 'front');
  assert.equal(fakeDisplay.quakeCheck(0, 'front'), 0, 'ended front quake checks 0');
  assert.equal(fakeDisplay.quakeCheck(0), 1, 'screen container unaffected by front end');

  // 2. disc-034: koe_stop (68) defaults fade to 100ms, honors explicit fade arg
  await player.command({path: [68], args: [], named: [], scene: 's', line: 3});
  await player.command({path: [68], args: [250], named: [], scene: 's', line: 4});
  assert.deepEqual(stopCalls, [
    {channel: 'voice', fade: 100},
    {channel: 'voice', fade: 250},
  ]);

  // 3. disc-034: wipe (7) with omitted time defaults to 500ms (instant 0ms for type=1)
  await player.command({path: [7], args: [0], named: [], scene: 's', line: 5});
  await player.command({path: [7], args: [1], named: [], scene: 's', line: 6});
  await player.command({path: [51], args: [''], named: [], scene: 's', line: 7});
  assert.deepEqual(wipeCalls, [500, 0, 500]);
});

test('Batch 3 leaf-verification (disc-035): SYSCOMMENU.LOCAL_EXTRA_SWITCH.NNN default onoff (0x699d00)', async () => {
  const player = Object.create(SiglusPlayer.prototype);
  Object.assign(player, {
    localExtraSwitches: new Map(),
    unhandledCommands: new Map(),
    unhandledProperties: new Map(),
    game: {
      config: new Map([
        ['SYSCOMMENU.LOCAL_EXTRA_SWITCH.000', '1, 1, 1, "Switch 0"'],
        ['SYSCOMMENU.LOCAL_EXTRA_SWITCH.001', '1, 1, 0, "Switch 1"'],
      ]),
      pack: {sceneNames: [], commandNames: []},
    },
  });
  assert.equal(
    await player.command({path: [63, 301], args: [0], named: [], scene: 's', line: 1}),
    1,
  );
  assert.equal(
    await player.command({path: [63, 301], args: [1], named: [], scene: 's', line: 2}),
    0,
  );
  assert.equal(
    await player.command({path: [63, 301], args: [2], named: [], scene: 's', line: 3}),
    0,
  );
  await player.command({path: [63, 300], args: [0, 0], named: [], scene: 's', line: 4});
  assert.equal(
    await player.command({path: [63, 301], args: [0], named: [], scene: 's', line: 5}),
    0,
  );
});

test('Engine parity (disc-036..039): wipe/mask_wipe order-layer range & named args, animated stage.effect, quake start_all scoping, and blend mode 2 reverse subtract', async () => {
  // 1) disc-036: wipe (7) preserves objects outside [startOrder..endOrder]/[startLayer..endLayer],
  //    wipe_all (23) wipes higher orders, and mask_wipe (51) honors named time/speedMode/wipeType=1.
  const wipeCalls = [];
  const maskCalls = [];
  const pWipe = makeMockPlayer({
    backButtonGroups: new Map(),
    options: new Map(),
    display: {
      finishWipe() {},
      closeMessage() {},
      clearFace() {},
      setScreenEffect() {},
      async loadMaskWipe(name, softness, reverse) {
        maskCalls.push({name, softness, reverse});
        return {softness, width: 4, height: 4, values: new Uint8Array(16)};
      },
      async show(_objs, duration, _choose, spec, speedMode) {
        wipeCalls.push({duration, hasSpec: Boolean(spec), speedMode});
      },
    },
  });
  pWipe.objects[0].set(1, makeBaseObject({name: 'bg', order: 0, layer: 10}));
  pWipe.objects[0].set(2, makeBaseObject({name: 'hud_hi_order', order: 1, layer: 0}));
  pWipe.objects[0].set(3, makeBaseObject({name: 'overlay_hi_layer', order: 0, layer: 500}));
  // Normal wipe (7) with named start_layer=0, end_layer=100 (named IDs 6, 7):
  // slot 1 (order 0, layer 10) is in range -> cleared; slot 2 (order 1) and slot 3 (layer 500) survive!
  await pWipe.command({path: [7], args: [0, 300, 0, 100], named: [6, 7], scene: 's', line: 1});
  assert.equal(pWipe.objects[0].has(1), false);
  assert.equal(pWipe.objects[0].has(2), true);
  assert.equal(pWipe.objects[0].has(3), true);
  // wipe_all (23) defaults endOrder=INT32_MAX, clearing slot 2 (order 1) and slot 3 (layer 500)
  await pWipe.command({path: [23], args: [0, 200], named: [], scene: 's', line: 2});
  assert.equal(pWipe.objects[0].size, 0);
  // mask_wipe (51) with named time=850 (id 1) and speed_mode=2 (id 2)
  await pWipe.command({
    path: [51],
    args: ['wipe_mask', 850, 2],
    named: [1, 2],
    scene: 's',
    line: 3,
  });
  assert.equal(wipeCalls.at(-1).duration, 850);
  assert.equal(wipeCalls.at(-1).speedMode, 2);
  assert.equal(wipeCalls.at(-1).hasSpec, true);
  assert.equal(maskCalls.at(-1).name, 'wipe_mask');
  // mask_wipe (51) with wipeType=1 (instant) must run 0ms with no mask
  await pWipe.command({path: [51], args: ['wipe_mask', 1, 700], named: [], scene: 's', line: 4});
  assert.equal(wipeCalls.at(-1).duration, 0);
  assert.equal(wipeCalls.at(-1).hasSpec, false);

  // 2) disc-037: stage.effect animated intEvent (set/loop/turn), x/y offset, and order scoping (affectAll)
  const effectSnapshots = [];
  const pFx = makeMockPlayer({
    stageEffects: new Map(),
    display: {
      setScreenEffect(state) {
        effectSnapshots.push(state);
      },
    },
  });
  // Stage front effect 38.4.-1.0: x=12, y=-8, mono_eve.set(200, 500, 0, 2, 20)
  pFx.property([38, 4, -1, 0, 0], 12);
  pFx.property([38, 4, -1, 0, 1], -8);
  await pFx.command({
    path: [38, 4, -1, 0, 17, 0],
    args: [200, 500, 0, 2, 20],
    named: [],
    scene: 's',
    line: 10,
  });
  const fx1 = effectSnapshots.at(-1);
  assert.equal(fx1.x, 12);
  assert.equal(fx1.y, -8);
  assert.equal(fx1.mono, 200);
  assert.equal(fx1.affectAll, false);
  assert.equal(fx1.events?.get(3)?.mode, 0);
  assert.equal(fx1.events?.get(3)?.from, 20);
  assert.equal(fx1.events?.get(3)?.target, 200);
  assert.equal(fx1.events?.get(3)?.easing, 2);
  assert.equal(
    await pFx.command({path: [38, 4, -1, 0, 17, 5], args: [], named: [], scene: 's', line: 11}),
    1,
  );
  // loop (op 1) and turn (op 2) emit repeating mode 1/2 events with endAt=Infinity
  await pFx.command({
    path: [38, 4, -1, 0, 20, 1],
    args: [0, 180, 400, 0, 0],
    named: [],
    scene: 's',
    line: 12,
  });
  assert.equal(effectSnapshots.at(-1).events?.get(6)?.mode, 1);
  assert.equal(effectSnapshots.at(-1).events?.get(6)?.endAt, Infinity);
  await pFx.command({
    path: [38, 4, -1, 0, 20, 2],
    args: [10, 150, 300, 0, 1],
    named: [],
    scene: 's',
    line: 13,
  });
  assert.equal(effectSnapshots.at(-1).events?.get(6)?.mode, 2);
  assert.equal(effectSnapshots.at(-1).events?.get(6)?.from, 10);
  // #9: intevent wait/wait_key (ops 4/10) must preserve loop/turn events —
  // native leaf 0x55db90 cases 4/10 (0x55dd41/0x55dd9d) only build a wait
  // request and never touch loop_type at +0x20. Only one-shot mode-0 clears.
  await pFx.command({path: [38, 4, -1, 0, 20, 4], args: [], named: [], scene: 's', line: 14});
  assert.equal(effectSnapshots.at(-1).events?.get(6)?.mode, 2, 'turn event survives wait');
  assert.equal(
    await pFx.command({path: [38, 4, -1, 0, 20, 5], args: [], named: [], scene: 's', line: 15}),
    1,
    'check still reports active after wait',
  );
  await pFx.command({
    path: [38, 4, -1, 0, 20, 1],
    args: [0, 180, 400, 0, 0],
    named: [],
    scene: 's',
    line: 16,
  });
  await pFx.command({path: [38, 4, -1, 0, 20, 10], args: [], named: [], scene: 's', line: 17});
  assert.equal(effectSnapshots.at(-1).events?.get(6)?.mode, 1, 'loop event survives wait_key');
  pFx.skipAllowed = true;
  pFx.skip = true; // backing fields of the getter-only `skipping`
  await pFx.command({
    path: [38, 4, -1, 0, 20, 0],
    args: [50, 400, 0, 0, 0],
    named: [],
    scene: 's',
    line: 18,
  });
  await pFx.command({path: [38, 4, -1, 0, 20, 4], args: [], named: [], scene: 's', line: 19});
  assert.equal(
    effectSnapshots.at(-1).events?.get(6),
    undefined,
    'one-shot event still clears on wait while skipping',
  );
  pFx.skip = false;
  // #10: intevent ingestion stores raw signed values (leaf 0x55db90 op0 at
  // 0x55dc06, loop leaves 0x5d2100/0x5d2140): no [0,255] clamp on target/from
  // for props 3..13 and negative delay is preserved (eval 0x5d3d40 jle).
  await pFx.command({
    path: [38, 4, -1, 0, 17, 0],
    args: [300, 0, 0, 0],
    named: [],
    scene: 's',
    line: 20,
  });
  assert.equal(
    pFx.property([38, 4, -1, 0, 3]),
    300,
    'mono_eve.set(300) ingestion not clamped to 255',
  );
  await pFx.command({
    path: [38, 4, -1, 0, 14, 0],
    args: [100, 1000, -500, 0, 0],
    named: [],
    scene: 's',
    line: 21,
  });
  const negDelayEv = effectSnapshots.at(-1).events?.get(0);
  assert.equal(negDelayEv?.delay, -500, 'x_eve.set negative delay preserved');
  assert.ok(
    Math.abs(negDelayEv?.endAt - negDelayEv?.started - 500) < 1,
    'endAt = started + duration + delay',
  );
  await pFx.command({
    path: [38, 4, -1, 0, 17, 1],
    args: [0, 300, 400, 0, 0],
    named: [],
    scene: 's',
    line: 22,
  });
  assert.equal(
    effectSnapshots.at(-1).events?.get(3)?.target,
    300,
    'loop target not clamped to 255',
  );
  // Raising end_order (prop 29) >= MWND.ORDER (200) or using screen.effect (70.31.*) sets affectAll=true
  pFx.property([38, 4, -1, 0, 29], 250);
  assert.equal(effectSnapshots.at(-1).affectAll, true);
  pFx.property([38, 4, -1, 0, 29], 0);
  assert.equal(effectSnapshots.at(-1).affectAll, false);
  pFx.property([70, 31, -1, 0, 6], 100);
  assert.equal(effectSnapshots.at(-1).affectAll, true);

  // 3) disc-038: screen.quake[] start (0..3) shakes stageContent only; start_all (4..7) & high end_order shake sceneLayers
  const quakeCalls = [];
  const pQuake = makeMockPlayer({
    display: {
      startQuake(slot, period, cycles, decayCycles, power, direction, centered, shakeAll) {
        quakeCalls.push({kind: 'move', slot, shakeAll});
        return period * Math.max(1, cycles);
      },
      startZoomQuake(slot, period, cycles, decayCycles, power, cx, cy, shakeAll) {
        quakeCalls.push({kind: 'zoom', slot, shakeAll});
        return period * Math.max(1, cycles);
      },
    },
  });
  await pQuake.command({
    path: [70, 25, -1, 0, 0],
    args: [0, 100, 1, [16, 2]],
    named: [],
    scene: 's',
    line: 20,
  });
  assert.equal(quakeCalls.at(-1).shakeAll, false);
  await pQuake.command({
    path: [70, 25, -1, 0, 4],
    args: [0, 100, 1, [16, 2]],
    named: [],
    scene: 's',
    line: 21,
  });
  assert.equal(quakeCalls.at(-1).shakeAll, true);
  // Explicit overload 2+ (7 args): begin_order=0, end_order=300 >= MWND.ORDER(200) -> shakeAll=true even on op 0
  await pQuake.command({
    path: [70, 25, -1, 0, 0],
    args: [2, 100, 1, 0, 0, 300, [64, 0, 0]],
    named: [],
    scene: 's',
    line: 22,
  });
  assert.equal(quakeCalls.at(-1).kind, 'zoom');
  assert.equal(quakeCalls.at(-1).shakeAll, true);
  // Verify SiglusDisplay routes shakeAll=false to stageContent and shakeAll=true to sceneLayers
  const animTargets = [];
  const fakeDisp = Object.assign(Object.create(SiglusDisplay.prototype), {
    width: 1280,
    height: 720,
    quakes: new Map(),
    stageContent: {
      style: {},
      animate() {
        animTargets.push('stageContent');
        return {cancel() {}, onfinish: null};
      },
    },
    sceneLayers: {
      style: {},
      animate() {
        animTargets.push('sceneLayers');
        return {cancel() {}, onfinish: null};
      },
    },
  });
  fakeDisp.startQuake(0, 100, 1, 0, 20, [1, 0], false, false);
  fakeDisp.startQuake(1, 100, 1, 0, 20, [1, 0], false, true);
  fakeDisp.startZoomQuake(2, 100, 1, 0, 64, 0, 0, false);
  fakeDisp.startZoomQuake(3, 100, 1, 0, 64, 0, 0, true);
  assert.deepEqual(animTargets, ['stageContent', 'sceneLayers', 'stageContent', 'sceneLayers']);

  // 4) disc-039: blend mode 2 reverse subtraction (compositeReverseSubtract) pixel math & clamping
  const dst = new Uint8ClampedArray([
    100,
    50,
    200,
    255, // pixel (0,0)
    30,
    255,
    10,
    180, // pixel (1,0)
  ]);
  const src = new Uint8ClampedArray([
    40,
    100,
    100,
    255, // full alpha: (100-40=60, max(0,50-100)=0, 200-100=100), alpha preserved 255
    100,
    100,
    20,
    128, // half alpha: sub = trunc(c*128/255) = (50, 50, 10) -> (0, 205, 0), alpha preserved 180
  ]);
  compositeReverseSubtract(dst, 2, 1, src, 2, 1, 0, 0);
  assert.deepEqual([...dst], [60, 0, 100, 255, 0, 205, 0, 180]);
});

test('Engine parity (disc-040..042): audio set_volume fadeRemaining & pcmch wait_flag/bgm_fade2, animated mask x_eve/y_eve wait guard, and object.click_disable dirtying', async () => {
  // 1) disc-040a: SiglusAudio.setChannelLevel(fade > 0) populates fadeRemaining() while channelState() stays 1 (playing)
  const fakeGain = {
    value: 1,
    cancelAndHoldAtTime() {},
    cancelScheduledValues() {},
    setValueAtTime() {},
    linearRampToValueAtTime() {},
  };
  const fakeAudio = Object.assign(Object.create(SiglusAudio.prototype), {
    context: {currentTime: 10},
    playing: new Map([['bgm', {gain: {gain: fakeGain}, kind: 'BGM'}]]),
    pendingPromises: new Map(),
    channelLevels: new Map(),
    levels: new Map(),
    disabled: new Set(),
    soundLevels: new Map(),
    soundDisabled: new Set(),
    characterLevels: new Map(),
    fadeEnds: new Map(),
    volumeFadeEnds: new Map(),
    config: new Map(),
    voiceDuck: 1,
    voiceDuckingActive: false,
  });
  fakeAudio.setChannelLevel('bgm', 64, 1500);
  assert.equal(fakeAudio.fadeRemaining('bgm'), 1500);
  assert.equal(fakeAudio.channelState('bgm'), 1);
  fakeAudio.setChannelLevel('bgm', 255, 0);
  assert.equal(fakeAudio.fadeRemaining('bgm'), 0);

  // 2) disc-040b: pcmch.play (44.-1.*.0) accepts named(1)=wait_flag & named(5)=bgm_fade2_target (0x5644d0)
  const pcmStarts = [];
  const waitedChannels = [];
  const pAudio = makeMockPlayer({
    audio: {
      pcmStart(ch, src, ready, fade) {
        pcmStarts.push({ch, src, ready, fade});
      },
      channelState() {
        return 0;
      },
    },
    async waitAudio(key, skippable) {
      waitedChannels.push({key, skippable});
      return 0;
    },
  });
  await pAudio.command({
    path: [44, -1, 2, 0],
    args: ['wind_loop', 1, 1],
    named: [1, 5],
    scene: 's',
    line: 1,
  });
  assert.equal(pcmStarts.length, 1);
  assert.equal(pcmStarts[0].ch, 2);
  assert.equal(pcmStarts[0].src.bgmFadeTarget, true);
  assert.deepEqual(waitedChannels, [{key: 'pcm2', skippable: false}]);

  // 3) disc-041: mask.x_eve/y_eve (135.-1.*.2/3) stores full ObjectIntEvent, passes to display,
  //    and wait (op 4) on a looping event (mode 1) does NOT call delay(Infinity).
  const maskEventLog = [];
  const delayCalls = [];
  let maskOffsetX = 10;
  const pMask = makeMockPlayer({
    maskEvents: new Map(),
    display: {
      getObjectMaskOffset(_slot, axis) {
        return axis === 'x' ? maskOffsetX : 0;
      },
      setObjectMaskOffset(_slot, axis, val) {
        if (axis === 'x') maskOffsetX = val;
        return val;
      },
      setObjectMaskEvent(slot, axis, ev) {
        maskEventLog.push({slot, axis, ev});
      },
    },
    async delay(ms, skippable) {
      delayCalls.push({ms, skippable});
      return false;
    },
  });
  // set (op 0): from defaults to current offset (10), target=100, duration=500, delay=0, easing=2
  await pMask.command({
    path: [135, -1, 0, 2, 0],
    args: [100, 500, 0, 2],
    named: [],
    scene: 's',
    line: 10,
  });
  const evSet = maskEventLog.at(-1).ev;
  assert.equal(evSet.mode, 0);
  assert.equal(evSet.from, 10);
  assert.equal(evSet.target, 100);
  assert.equal(evSet.easing, 2);
  // loop (op 1): mode=1, endAt=Infinity; calling wait (op 4) must NOT invoke delay(Infinity) AND must preserve loop event (disc-069)!
  await pMask.command({
    path: [135, -1, 0, 2, 1],
    args: [0, 200, 400, 0, 0],
    named: [],
    scene: 's',
    line: 11,
  });
  assert.equal(maskEventLog.at(-1).ev.mode, 1);
  assert.equal(maskEventLog.at(-1).ev.endAt, Infinity);
  await pMask.command({path: [135, -1, 0, 2, 4], args: [], named: [], scene: 's', line: 12});
  assert.equal(delayCalls.length, 0);
  assert.equal(
    pMask.maskEvents.get('0.x')?.mode,
    1,
    'wait on loop mask event preserves active loop',
  );
  await pMask.command({path: [135, -1, 0, 2, 3], args: [], named: [], scene: 's', line: 13});
  assert.equal(maskEventLog.at(-1).ev, undefined);
  // #10: mask intevent ingestion keeps raw signed delay (leaf 0x55db90 via
  // 0x560a20): duration 1000 + delay -500 -> endAt-started = 500.
  await pMask.command({
    path: [135, -1, 0, 2, 0],
    args: [100, 1000, -500, 0],
    named: [],
    scene: 's',
    line: 14,
  });
  const maskNegEv = maskEventLog.at(-1).ev;
  assert.equal(maskNegEv.delay, -500, 'mask x_eve.set negative delay preserved');
  assert.ok(Math.abs(maskNegEv.endAt - maskNegEv.started - 500) < 1);

  // #96: MASK.CNT validated [0,256] preset 16; mask slots bound-checked
  // against it (resolver 0x561d60 signed js/jle exits).
  assert.equal(
    await pMask.command({path: [135, 1], args: [], named: [], scene: 's', line: 15}),
    16,
    'mask.cnt default preset',
  );
  pMask.game.config.set('MASK.CNT', '3');
  assert.equal(await pMask.command({path: [135, 1], args: [], named: [], scene: 's', line: 15}), 3);
  pMask.game.config.set('MASK.CNT', '300');
  assert.equal(
    await pMask.command({path: [135, 1], args: [], named: [], scene: 's', line: 15}),
    16,
    'validator rejects >256, preset retained',
  );
  pMask.game.config.set('MASK.CNT', '3');
  let offsetSets = 0;
  const origSetOffset = pMask.display.setObjectMaskOffset;
  pMask.display.setObjectMaskOffset = (...a) => {
    offsetSets++;
    return origSetOffset(...a);
  };
  assert.equal(pMask.property([135, -1, 2, 4], 123), 123, 'in-range x round-trips');
  assert.equal(pMask.property([135, -1, 3, 4], 123), 0, 'OOB set skipped, get 0');
  assert.equal(pMask.property([135, -1, 3, 4]), 0);
  assert.equal(pMask.property([135, -1, -1, 4], 7), 0, 'negative slot get 0');
  assert.equal(offsetSets, 1, 'no display entry created by OOB writes');

  // 4) disc-042: object.click_disable (prop 139) marks stage objects dirty only when changed
  const pClick = makeMockPlayer();
  pClick.objects[0].set(5, makeBaseObject({name: 'btn_ok'}));
  pClick.objectsDirty = false;
  assert.equal(pClick.property([38, 2, -1, 5, 139], 1), 1);
  assert.equal(pClick.objectsDirty, true);
  pClick.objectsDirty = false;
  // No-op write leaves objectsDirty false
  assert.equal(pClick.property([38, 2, -1, 5, 139], 1), 1);
  assert.equal(pClick.objectsDirty, false);
  // Re-enabling marks dirty again
  assert.equal(pClick.property([38, 2, -1, 5, 139], 0), 0);
  assert.equal(pClick.objectsDirty, true);
});

test('disc-132: backlog insertion evicts the oldest rows at the native capacity', async () => {
  for (const [configured, capacity] of [
    [undefined, 256],
    [2, 2],
    [0, 0],
  ]) {
    const config = new Map();
    if (configured !== undefined) config.set('MSGBK.HISTORY_CNT', String(configured));
    const player = makeMockPlayer({
      game: {config},
      historyPoints: new WeakMap(),
    });
    for (let index = 0; index <= capacity; index++) {
      await player.command({path: [145, 1], args: [String(index)], named: [], scene: 's', line: 4});
    }
    assert.equal(player.backlog.length, capacity, String(configured));
    if (capacity > 0) {
      assert.equal(player.backlog[0].text[0].text, '1');
      assert.equal(player.backlog.at(-1).text[0].text, String(capacity));
    }
  }
});

test('disc-131: advancing backlog history reserves a row without displaying an empty one', async () => {
  const player = makeMockPlayer({historyPoints: new WeakMap()});
  const call = (member, ...args) =>
    player.command({
      path: [145, member],
      args,
      named: [],
      scene: 's',
      line: 4,
    });
  await call(2);
  assert.equal(player.backlog.length, 0);
  await call(3, 'First');
  await call(2);
  await call(2);
  assert.equal(player.backlog.length, 1);
  assert.equal(player.attachHistoryToSave({}).historyNext, true);
  await call(5, 'Speaker');
  await call(3, 'Second');
  assert.deepEqual(
    player.backlog.map((entry) => [entry.name, entry.text[0].text]),
    [
      ['', 'First'],
      ['Speaker', 'Second'],
    ],
  );
  assert.equal(player.attachHistoryToSave({}).historyNext, undefined);
  await call(2);
  await call(6);
  assert.equal(player.attachHistoryToSave({}).historyNext, undefined);

  // #67: name-only / voice-only slots are not occupied (leaf 0x680d40 checks
  // kind byte + message length only) — go_next_msg must not advance past them.
  await call(5, 'Alice');
  await call(2);
  await call(3, 'hello');
  assert.equal(player.backlog.length, 1, 'name-only slot not advanced');
  assert.equal(player.backlog[0].name, 'Alice');
  assert.equal(player.backlog[0].text.map((f) => f.text).join(''), 'hello');
  await call(6);
  await call(4, 500, 3);
  await call(2);
  await call(3, 'hi');
  assert.equal(player.backlog.length, 1, 'voice-only slot not advanced');
  assert.equal(player.backlog[0].voices[0].id, 500);
  assert.equal(player.backlog[0].text.map((f) => f.text).join(''), 'hi');
});

test('disc-130: omitted fan wipe options use the same full-stage mask as explicit zeros', async () => {
  const masks = [];
  const player = makeMockPlayer({
    options: new Map(),
    async wipe(_duration, mask) {
      masks.push(mask);
    },
  });
  await player.command({path: [7], args: [60, 500], named: [], scene: 's', line: 4});
  await player.command({path: [7], args: [60, 500, [0, 0, 0]], named: [3], scene: 's', line: 4});
  assert.equal(Object.hasOwn(masks[0], 'values'), false);
  assert.deepEqual(masks[0], {softness: 0, quadrant: 0, reverse: false});
  assert.deepEqual(masks[1], masks[0]);
});

test('disc-125: wipe commands preserve the signed initial clock and full duration', async () => {
  const calls = [];
  const player = makeMockPlayer({
    options: new Map(),
    async wipe(duration, _mask, _speed, _range, startTime) {
      calls.push([duration, startTime]);
    },
  });
  for (const startTime of [200, -30]) {
    await player.command({path: [7], args: [500, startTime], named: [1, 11], scene: 's', line: 4});
  }
  assert.deepEqual(calls, [
    [500, 200],
    [500, -30],
  ]);
});

test('disc-043..047: exkoe named args, capture_to_file dimensions, wipe key_wait_mode/start_time, msgbk named args, and live event serialization', async () => {
  // 1) disc-043: global.exkoe_play (87, 0x54fc20 case 0x57 -> 0x60e7a0)
  // Calling exkoe_play(koeNo=1005, named(4)=1) must NOT pass named(4) as charaNo and must apply voiceSpeedRate/100.
  const voiceCalls = [];
  const pKoe = makeMockPlayer({
    voiceSpeedRate: 150,
    audio: {
      voiceStart(id, ch, chara, volType, rate) {
        voiceCalls.push({id, ch, chara, volType, rate});
      },
      async voice(id, ch, chara, volType, rate) {
        voiceCalls.push({id, ch, chara, volType, rate, waited: true});
      },
    },
    async waitAudio(_ch, skippable) {
      return skippable ? 1 : 0;
    },
  });
  await pKoe.command({path: [87], args: [1005, 1], named: [4], scene: 's', line: 1});
  assert.equal(voiceCalls.length, 1);
  assert.equal(voiceCalls[0].id, 1005);
  assert.equal(voiceCalls[0].chara, undefined);
  assert.equal(voiceCalls[0].rate, 1.5);
  // Named arg 2 (wait_flag=1) + named arg 3 (key_wait_flag=1) + named arg 1 (chara_no=7)
  const waitRes = await pKoe.command({
    path: [87],
    args: [2009, 7, 1, 1],
    named: [1, 2, 3],
    scene: 's',
    line: 2,
  });
  assert.equal(waitRes, 1);
  assert.equal(voiceCalls[1].chara, 7);
  assert.equal(voiceCalls[1].rate, 1);
  assert.equal(voiceCalls[1].waited, true);

  // 2) disc-044: global.capture_to_file (144, 0x54fc20 case 0x90) honors named(3)=width and named(4)=height
  const captureCalls = [];
  const pCap = makeMockPlayer({
    async storeCapture(file, width, height, opts) {
      captureCalls.push({file, width, height, opts});
      return true;
    },
  });
  const ts = await pCap.command({
    path: [144],
    args: [10, 640, 360],
    named: [0, 3, 4],
    scene: 's',
    line: 3,
  });
  assert.ok(ts > 0);
  assert.equal(captureCalls.length, 1);
  assert.equal(captureCalls[0].width, 640);
  assert.equal(captureCalls[0].height, 360);
  assert.deepEqual(captureCalls[0].opts.limit, [10, 0x7fffffff]);

  // 3) disc-045: global.wipe (7) named(9)=key_wait_mode & named(11)=start_time + wait_wipe (103) named(0)
  const wipeCalls = [];
  const pWipe = makeMockPlayer({
    wipeKeyWaitMode: -1,
    options: new Map([['SKIP_WIPE_ANIME_ONOFF', true]]),
    async wipe(ms, spec, speedMode, range, startTime) {
      wipeCalls.push({ms, speedMode, range, startTime, canSkip: this.canSkipWipe()});
    },
  });
  // named(1)=500, named(9)=0 (disable skip even though SKIP_WIPE_ANIME_ONOFF=true), named(11)=200 (start_time)
  await pWipe.command({
    path: [7],
    args: [500, 0, 200],
    named: [1, 9, 11],
    scene: 's',
    line: 4,
  });
  assert.equal(wipeCalls.length, 1);
  assert.equal(wipeCalls[0].ms, 500);
  assert.equal(wipeCalls[0].startTime, 200);
  assert.equal(wipeCalls[0].canSkip, false);
  // named(9)=1 forces skip even when SKIP_WIPE_ANIME_ONOFF=false
  pWipe.options.set('SKIP_WIPE_ANIME_ONOFF', false);
  await pWipe.command({path: [7], args: [400, 1], named: [1, 9], scene: 's', line: 5});
  assert.equal(wipeCalls[1].ms, 400);
  assert.equal(wipeCalls[1].canSkip, true);
  // wait_wipe (103) named(0)=0 overrides wipeKeyWaitMode while awaiting pendingWipe
  let observedWaitSkip = null;
  pWipe.options.set('SKIP_WIPE_ANIME_ONOFF', true);
  pWipe.pendingWipe = new Promise((resolve) => {
    queueMicrotask(() => {
      observedWaitSkip = pWipe.canSkipWipe();
      resolve();
    });
  });
  await pWipe.command({path: [103], args: [0], named: [0], scene: 's', line: 6});
  assert.equal(observedWaitSkip, false);

  // 4) disc-046: msgbk (145, 0x555b20 -> 0x555860) named(0)=scene & positional separation
  const pMsg = makeMockPlayer({
    game: {
      config: new Map(),
      files: new Map(),
      pack: {sceneNames: ['_00_mess', '_01_story']},
    },
    backlog: [],
    historyPoints: new WeakMap(),
  });
  // Unknown scene in named(0) skips insertion (native 0x555860 returns -1)
  await pMsg.command({
    path: [145, 3],
    args: ['ignored_text', 'nonexistent_scene', 10],
    named: [0, 1],
    scene: '_00_mess',
    line: 7,
  });
  assert.equal(pMsg.backlog.length, 0);
  // Known scene inserts text cleanly
  await pMsg.command({
    path: [145, 3],
    args: ['kept_text', '_00_mess', 10],
    named: [0, 1],
    scene: '_00_mess',
    line: 8,
  });
  assert.equal(pMsg.backlog.length, 1);
  assert.equal(pMsg.backlog[0].text[0].text, 'kept_text');
  // add_koe (145.4) with 1 positional arg + named(0)=scene must NOT treat named(0) as charaNo
  await pMsg.command({
    path: [145, 4],
    args: [4201, '_00_mess'],
    named: [0],
    scene: '_00_mess',
    line: 9,
  });
  assert.deepEqual(pMsg.backlog[0].voices, [{id: 4201, character: undefined}]);

  // 5) disc-047: serializeDrawObject preserves live intEvents, scaleEvents, positionEvents, patternCycle,
  // horizontalMotion, movement, and orderedObjects honors childSortType === 1 (z descending)
  const now = 10_000;
  const liveObj = makeBaseObject({
    name: 'anim_sprite',
    intEvents: new Map([
      [
        'ch:51',
        {
          mode: 1,
          from: 0,
          target: 100,
          duration: 500,
          delay: 0,
          easing: 0,
          started: now - 120,
          endAt: Infinity,
        },
      ],
      [
        'ch:64',
        {
          mode: 0,
          from: 0,
          target: 50,
          duration: 100,
          delay: 0,
          easing: 0,
          started: now - 500,
          endAt: now - 400,
        },
      ],
    ]),
    positionEvents: {x: {from: 10, started: now - 50, time: {duration: 300, delay: 0}}},
    scaleEvents: {y: {from: 1000, started: now - 30, time: {duration: 400, delay: 0}}},
    patternCycle: {count: 4, duration: 200, started: now - 80},
    horizontalMotion: {from: 0, duration: 400, delay: 0, easing: 1, started: now - 100},
    movement: [200, 500, 0, 0, 0],
    movementStarted: now - 75,
  });
  const ser = serializeDrawObject(liveObj, now);
  // Active looping intEvent survives, completed one-shot intEvent is pruned
  assert.equal(ser.intEvents?.length, 1);
  assert.equal(ser.intEvents[0][0], 'ch:51');
  assert.equal(ser.intEvents[0][1].elapsed, 120);
  assert.equal(ser.positionEvents?.x?.elapsed, 50);
  assert.equal(ser.scaleEvents?.y?.elapsed, 30);
  assert.equal(ser.patternCycle?.elapsed, 80);
  assert.equal(ser.horizontalMotion?.elapsed, 100);
  assert.equal(ser.movement?.elapsed, 75);

  const pRestore = makeMockPlayer({
    display: {
      async objectGraphic(name) {
        return {image: null, width: 64, height: 64, x: 0, y: 0, centerX: 32, centerY: 32, name};
      },
    },
  });
  const restored = await pRestore.deserializeDrawObject(ser);
  assert.equal(restored.intEvents?.get('ch:51')?.mode, 1);
  assert.equal(restored.intEvents?.get('ch:51')?.endAt, Infinity);
  assert.equal(restored.positionEvents?.x?.from, 10);
  assert.equal(restored.scaleEvents?.y?.from, 1000);
  assert.equal(restored.patternCycle?.count, 4);
  assert.equal(restored.horizontalMotion?.duration, 400);
  assert.deepEqual(restored.movement, [200, 500, 0, 0, 0]);

  // childSortType === 1 sorts children by descending z before order/layer/id
  const children = new Map([
    [0, makeBaseObject({name: 'near', z: 10})],
    [1, makeBaseObject({name: 'far', z: 50})],
  ]);
  assert.deepEqual(
    orderedObjects(children, false, 0).map((o) => o.name),
    ['near', 'far'],
  );
  assert.deepEqual(
    orderedObjects(children, false, 1).map((o) => o.name),
    ['far', 'near'],
  );
});

test('MWND button x_eve delay is raw signed (#21): active window ends at duration+delay', async () => {
  const calls = [];
  const player = makeMockPlayer({
    display: {
      offsetMessageButton(window, button, axis, value, timing) {
        calls.push({window, button, axis, value, timing});
      },
      messageButtonCount: () => 4,
    },
  });
  // Path [38,3,-1,window,32,-1,button,51,0]: button x_eve.set via delegation
  // 0x555133 -> 0x559200 -> object table [51] 0x55a2bc -> leaf 0x55db90.
  await player.command({
    path: [38, 3, -1, 0, 32, -1, 3, 51, 0],
    args: [100, 1000, -500, 0, 0],
    named: [],
    scene: 's',
    line: 1,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].timing.delay, -500, 'button x_eve delay stored raw (not clamped to 0)');
  assert.equal(calls[0].timing.duration, 1000);

  // Real display active-window derivation: ends = now + duration + delay.
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    messageButtonStates: new Map(),
    windowIndex: 0,
    activeFrameActions: [],
  });
  const before = performance.now();
  display.offsetMessageButton(0, 3, 'x', 100, {duration: 1000, delay: -500, fill: 'backwards'});
  const ends = display.messageButtonStates.get('0.3').positionEventEnds.x;
  assert.ok(
    Math.abs(ends - (before + 500)) < 100,
    `active window ends ~now+500, got delta ${ends - before}`,
  );
  assert.equal(display.messageButtonPositionEventActive(0, 3, 'x'), true);
});

test('disc-048: selbtn parses native named args 1..4 (0x54fc20) and template LINE_WIDTH/hit colors', () => {
  // 0x54fc20 case 0x4c: leading int=templateNo, named(1)=captureFlag, named(2)=selStartCallScene,
  // named(3)=selStartCallZNo, named(4)=syncType
  const parsed = parseSelbtnArgs(
    [2, 'Opt A', 1, -1, 'Opt B', 2, 5, 1, '__sel_hook', 42, 3],
    [1, 2, 3, 4],
  );
  assert.equal(parsed.templateNo, 2);
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.captureFlag, true);
  assert.equal(parsed.selStartCallScene, '__sel_hook');
  assert.equal(parsed.selStartCallZNo, 42);
  assert.equal(parsed.syncType, 3);

  const cfg = new Map([
    ['SELBTN.000.LINE_WIDTH', '940'],
    ['SELBTN.000.MOJI_COLOR', '1'],
    ['SELBTN.000.MOJI_SHADOW_COLOR', '2'],
    ['SELBTN.000.MOJI_FUCHI_COLOR', '3'],
    ['SELBTN.000.MOJI_HIT_COLOR', '10'],
    ['SELBTN.000.MOJI_HIT_SHADOW_COLOR', '20'],
    ['SELBTN.000.MOJI_HIT_FUCHI_COLOR', '21'],
  ]);
  const tmpl = readSelbtnTemplate(cfg, 0);
  assert.equal(tmpl.lineWidth, 940);
  assert.equal(tmpl.textShadowColor, 2);
  assert.equal(tmpl.textFuchiColor, 3);
  assert.equal(tmpl.textHitShadowColor, 20);
  assert.equal(tmpl.textHitFuchiColor, 21);
});

test('selbtn decision plays system SE 1 on choose and SE 2 on cancel (#31)', async () => {
  const sounds = [];
  let keyHandler;
  const prevWindow = globalThis.window;
  globalThis.window = {
    addEventListener: (type, handler) => {
      if (type === 'keydown') keyHandler = handler;
    },
    removeEventListener: () => {},
  };
  try {
    const player = makeMockPlayer({
      game: {
        config: new Map([
          ['SE.000', '"hover"'],
          ['SE.001', '"decide"'],
          ['SE.002', '"cancel"'],
        ]),
        pack: {commandNames: [], commandScenes: [], sceneNames: ['main']},
        saveKey: 'test-selbtn-se',
      },
      audio: {
        effectStart: (kind, name) => sounds.push([kind, name]),
      },
      display: {
        stage: {removeEventListener() {}, addEventListener() {}},
        clearSelectionButtons() {},
        finishSelectionButtons: async () => {},
        showSelectionButtons: async (call, onChoose, onHover) => {
          onHover?.();
          onChoose(1);
        },
      },
      controller: new AbortController(),
    });
    player.renderObjects = async () => {};
    player.recordUnhandled = () => {};
    const chosen = await player.command({
      path: [76],
      args: [0, 'Yes', 1, 'No', 2],
      named: [],
      scene: 'main',
      line: 1,
    });
    assert.equal(chosen, 1);
    assert.deepEqual(
      sounds,
      [
        ['se', 'hover'],
        ['se', 'decide'],
      ],
      'hover SE0 then decision SE1 (decide tick 0x5c1980)',
    );

    // Cancel path: selbtn_cancel (root 77) + Escape key -> SE 2.
    sounds.length = 0;
    player.display.showSelectionButtons = async () => {
      keyHandler({key: 'Escape', preventDefault() {}});
    };
    const cancelled = await player.command({
      path: [77],
      args: [0, 'Yes', 1, 'No', 2],
      named: [],
      scene: 'main',
      line: 2,
    });
    assert.equal(cancelled, -1);
    assert.deepEqual(sounds, [['se', 'cancel']], 'cancel decision plays SE2');

    // #81: while the open-anime gate is closed (tick 0x5c19ba), Escape
    // cancel is ignored; once open, cancel resolves.
    sounds.length = 0;
    player.display.selectionInputReady = () => false;
    player.display.showSelectionButtons = async () => {
      keyHandler({key: 'Escape', preventDefault() {}});
    };
    const gated = player.command({
      path: [77],
      args: [0, 'Yes', 1, 'No', 2],
      named: [],
      scene: 'main',
      line: 3,
    });
    assert.equal(
      await Promise.race([gated.then(() => 'resolved'), Promise.resolve('pending')]),
      'pending',
    );
    assert.deepEqual(sounds, []);
    player.display.selectionInputReady = () => true;
    keyHandler({key: 'Escape', preventDefault() {}});
    assert.equal(await gated, -1);
    assert.deepEqual(sounds, [['se', 'cancel']]);
  } finally {
    globalThis.window = prevWindow;
  }
});

test('set_face offsets the object by its per-slot FACE pos (#35)', async () => {
  const shown = [];
  const player = makeMockPlayer({
    game: {
      config: new Map([
        ['MWND.000.WAKU_NO', '0'],
        ['WAKU.000.FACE.000.POS', '24,24'],
        ['WAKU.000.FACE.001.POS', '500,80'],
      ]),
      pack: {commandNames: [], commandScenes: [], sceneNames: ['main']},
      saveKey: 'test-face-pos',
    },
    display: {
      messageWindow: 0,
      objectGraphic: async (name) => ({name}),
      showMessageFaces: async (objects) => shown.push(...objects),
    },
  });
  await player.command({path: [41], args: [0, 'face-a'], named: [], scene: 'main', line: 1});
  await player.command({path: [41], args: [1, 'face-b'], named: [], scene: 'main', line: 2});
  const faces = player.messageFaces.get(0);
  assert.deepEqual([faces.get(0).x, faces.get(0).y], [24, 24], 'slot 0 offset');
  assert.deepEqual([faces.get(1).x, faces.get(1).y], [500, 80], 'slot 1 offset');
  assert.ok(shown.length >= 2);
});

test('disc-049: syscom local_extra_mode (23,57..59,62..64) & local_extra_switch (300..306) defaults & bounds', async () => {
  const player = makeMockPlayer();
  player.game.config.set('SYSCOMMENU.LOCAL_EXTRA_MODE.000', '1, 1, 2, "Mode0"');
  player.game.config.set('SYSCOMMENU.LOCAL_EXTRA_MODE.001', '1, 0, 1, "Mode1"');
  player.game.config.set('SYSCOMMENU.LOCAL_EXTRA_SWITCH.000', '1, 1, 1, "Sw0"');
  const sys = (member, args = []) =>
    player.command({path: [63, member], args, named: [], scene: 'main', line: 1});

  // Defaults from Gameexe SYSCOMMENU.LOCAL_EXTRA_MODE
  assert.equal(await sys(57, [0]), 2);
  assert.equal(await sys(59, [0]), 1);
  assert.equal(await sys(63, [0]), 1);
  assert.equal(await sys(64, [0]), 1);
  assert.equal(await sys(64, [1]), 0); // exist=1, enable=0 -> check=0
  // Out-of-bounds idx > 3 returns 0 (0x56a587..0x56a651)
  assert.equal(await sys(57, [4]), 0);
  assert.equal(await sys(64, [4]), 0);

  // Mutations
  await sys(23, [0, 3]);
  assert.equal(await sys(57, [0]), 3);
  await sys(58, [1, 1]);
  assert.equal(await sys(64, [1]), 1);
  await sys(62, [1, 0]);
  assert.equal(await sys(64, [1]), 0);

  // local_extra_switch 300..306
  assert.equal(await sys(301, [0]), 1);
  assert.equal(await sys(303, [0]), 1);
  assert.equal(await sys(305, [0]), 1);
  assert.equal(await sys(306, [0]), 1);
  await sys(302, [0, 0]);
  assert.equal(await sys(306, [0]), 0);
});

test('disc-050..052 & disc-054: MWND name colors, defaults, novelMode, msgBackInsertNl, WAKU icon, LOAD.WIPE, CHRKOE, orders, emoji', () => {
  const cfg = new Map([
    ['MWND.DEFAULT_MWND_NO', '2'],
    ['MWND.DEFAULT_SEL_MWND_NO', '3'],
    ['MWND.MOJI_COLOR', '1'],
    ['MWND.SHADOW_COLOR', '2'],
    ['MWND.FUCHI_COLOR', '3'],
    ['MWND.000.NAME_MOJI_COLOR', '21'],
    ['MWND.000.NAME_FUCHI_COLOR', '22'],
    ['MWND.000.NOVEL_MODE', '1'],
    ['MWND.000.MSG_BACK_INSERT_NL', '0'],
    ['MWND.000.FACE_HIDE_NAME', '1'],
    ['MWND.000.TALK_MARGIN', '26, 36, 0, 36'],
    ['MWND.000.OVERFLOW_CHECK_SIZE', '200'],
    ['MWND.000.NAME_WINDOW_SIZE', '571, 52'],
    ['WAKU.000.ICON_NO', '0'],
    ['WAKU.000.PAGE_ICON_NO', '2'],
    ['WAKU.000.ICON_POS_TYPE', '1'],
    ['LOAD.WIPE', '4, 350'],
    ['CHRKOE.NOT_LOOK_NAME_STR', '"???"'],
    ['EXCALL.ORDER', '120'],
    ['MSGBK.ORDER', '95'],
    ['MWND.ORDER', '210'],
    ['MWND.MOJI_LAYER_REP', '55'],
    ['EMOJI.CNT', '1'], // #54: native entry validator requires index < CNT
    ['EMOJI.000', '"ef_kn_moji00", 26'],
  ]);

  assert.equal(parseDefaultMwndNo(cfg), 2);
  assert.equal(parseDefaultSelMwndNo(cfg), 3);
  const colors = parseMwndColors(cfg, 0);
  assert.equal(colors.mojiColor, 1);
  assert.equal(colors.nameMojiColor, 21);
  assert.equal(colors.nameShadowColor, 2); // falls back to MWND.SHADOW_COLOR (0x5ef2b0)
  assert.equal(colors.nameFuchiColor, 22);

  const layout = parseMwndLayout(cfg, 0);
  assert.equal(layout.novelMode, true);
  assert.equal(layout.msgBackInsertNl, false);
  assert.equal(layout.faceHideName, true);
  assert.deepEqual(layout.talkMargin, [26, 36, 0, 36]);
  assert.equal(layout.overflowCheckSize, 200);
  assert.deepEqual(layout.nameWindowSize, [571, 52]);

  const waku = parseWakuConfig(cfg, 0);
  assert.equal(waku.pageIconNo, 2);
  assert.equal(waku.iconPosType, 1);

  assert.deepEqual(parseLoadWipeConfig(cfg), {type: 4, time: 350});
  assert.equal(parseChrkoeNotLookName(cfg), '???');
  const orders = parseLayerOrders(cfg);
  assert.equal(orders.excallOrder, 120);
  assert.equal(orders.msgbkOrder, 95);
  assert.equal(orders.mwndOrder, 210);
  assert.equal(orders.mojiLayerRep, 55);
  const emojis = parseEmojiTable(cfg);
  assert.deepEqual(emojis.get(0), {index: 0, file: 'ef_kn_moji00', size: 26});

  // NOVEL_MODE=1 preserves prior text in beginMessage; MSG_BACK_INSERT_NL=0 merges same-speaker backlog
  let clearCount = 0;
  const player = makeMockPlayer({
    game: {config: cfg, pack: {commandNames: [], commandScenes: [], sceneNames: ['main']}},
    display: {
      messageWindow: 0,
      clearText: () => {
        clearCount++;
      },
      prepareOpenAnimation: () => {},
    },
    messageOpenAnimations: new Map(),
    messageCloseAnimations: new Map(),
  });
  player.beginMessage();
  assert.equal(clearCount, 0, 'NOVEL_MODE=1 must not auto-clear text on beginMessage');
  player.addHistory({name: 'Alice', text: [{text: 'Line1'}], voices: []});
  player.addHistory({name: 'Alice', text: [{text: 'Line2'}], voices: []});
  assert.equal(
    player.backlog.length,
    1,
    'MSG_BACK_INSERT_NL=0 merges consecutive same-speaker entries',
  );
  assert.equal(player.backlog[0].text.length, 2);
});

test('disc-053 & disc-055: global.koe honors koe_mode==1 suppression and jitan speed; releaseSystemObjects clears systemFrontObjects & EXCALL backButtonGroups', async () => {
  const voiceCalls = [];
  const player = makeMockPlayer({
    audio: {
      voiceStart: (id, ch, chara, _fade, rate) => voiceCalls.push({id, ch, chara, rate}),
    },
    voiceSpeedSwitches: [true, false, false],
    voiceSpeedRate: 150,
    voiceMode: 0,
    systemFrontObjects: new Map([[1, makeBaseObject()]]),
    backButtonGroups: new Map([
      [1, true],
      [100_005, true],
    ]),
  });

  // Normal mode with jitan switch[0]=true -> playbackRate 1.5 (0x659930)
  await player.command({path: [18], args: [1001, 2], named: [], scene: 'main', line: 1});
  assert.equal(voiceCalls.length, 1);
  assert.equal(voiceCalls[0].rate, 1.5);

  // Auto mode with jitan switch[1]=false -> playbackRate 1.0
  player.autoEnabled = true;
  await player.command({path: [18], args: [1002, 2], named: [], scene: 'main', line: 2});
  assert.equal(voiceCalls.length, 2);
  assert.equal(voiceCalls[1].rate, 1);

  // koe_mode === 1 (text-only, 0x62f190) suppresses voice playback completely
  player.voiceMode = 1;
  await player.command({path: [18], args: [1003, 2], named: [], scene: 'main', line: 3});
  assert.equal(voiceCalls.length, 2);

  // script 64.19 / 64.20 toggle mouseMoveByKeyDisabled
  await player.command({path: [64, 19], args: [], named: [], scene: 'main', line: 4});
  assert.equal(player.mouseMoveByKeyDisabled, true);
  await player.command({path: [64, 20], args: [], named: [], scene: 'main', line: 5});
  assert.equal(player.mouseMoveByKeyDisabled, false);

  // releaseSystemObjects clears systemFrontObjects and EXCALL backButtonGroups (>=100000) while preserving main group 1
  player.releaseSystemObjects();
  assert.equal(player.systemFrontObjects, undefined);
  assert.equal(player.backButtonGroups.has(100_005), false);
  assert.equal(player.backButtonGroups.has(1), true);
});

test('disc-056 & disc-057: VM string leaf parity (upper/lower/get_code/tonum/mid_len/search_last) & universal intlist bit views/clear/G/Z coercion', async () => {
  const vm = new SiglusVm(
    {sceneNames: [], commandNames: [], commandScenes: [], properties: [], scene: () => undefined},
    {trace() {}, property: () => undefined, command: async () => undefined},
    new AbortController().signal,
  );
  // disc-056: ASCII-only upper/lower (0x6bba90 / 0x6bbaf0)
  assert.equal(vm.stringCommand('aBcéＡｂ', 0, []), 'ABCéＡｂ', 'str.upper folds ASCII a-z only');
  assert.equal(vm.stringCommand('aBcÉＡｂ', 1, []), 'abcÉＡｂ', 'str.lower folds ASCII A-Z only');
  // get_code out-of-bounds returns -1 (0x55e7f1..0x55e81c)
  assert.equal(vm.stringCommand('AB', 13, [0]), 65);
  assert.equal(vm.stringCommand('AB', 13, [-1]), -1);
  assert.equal(vm.stringCommand('AB', 13, [2]), -1);
  // tonum: no leading whitespace skip, optional +/-, 32-bit signed wrap (0x6bd940)
  assert.equal(vm.stringCommand('  42', 12, []), 0, 'tonum does not skip leading spaces');
  assert.equal(vm.stringCommand('+123abc', 12, []), 123);
  assert.equal(vm.stringCommand('-45', 12, []), -45);
  assert.equal(vm.stringCommand('4294967297', 12, []), 1, 'tonum wraps mod 2^32');
  // mid_len negative start uses rawStart for limit = rawStart + len (0x55e150 lines 254-290)
  assert.equal(vm.stringCommand('abcdef', 8, [-2, 4]), 'ab', 'mid_len(-2, 4) -> limit=2 -> ab');
  assert.equal(vm.stringCommand('abcdef', 8, [-5, 2]), '', 'mid_len(-5, 2) -> limit=-3 -> empty');
  // mid_len limit wraps at 32 bits (0x55e68c add, signed jg at 0x55e691):
  // INT32_MIN + -1 wraps to INT32_MAX, so every column passes and all append.
  assert.equal(vm.stringCommand('abc', 8, [-2147483648, -1]), 'abc', 'mid_len limit wraps int32');
  assert.equal(
    vm.stringCommand('abc', 8, [2, 2147483647]),
    '',
    'mid_len(2, INT32_MAX) wraps limit negative -> empty',
  );

  // disc-057: cur_call.L bit views (83.0.7.-1.i = bit8) & non-throwing out-of-bounds clear
  const fakeFrame = {
    scene: {name: 'main', properties: []},
    locals: new Map(),
    declarations: new Map(),
    localListSizes: new Map(),
  };
  // Write via cur_call.L.bit8[1] = 0xAB, read back via cur_call.L[0]
  vm.property(fakeFrame, [83, 0, 7, -1, 1], 0xab);
  assert.equal(vm.property(fakeFrame, [83, 0, -1, 0]), 0xab00);
  assert.equal(vm.property(fakeFrame, [83, 0, 7, -1, 1]), 0xab);
  // setList skips negative indices silently (0x560da0) while writing valid indices
  vm.setList(fakeFrame, [25], [-1, 55, 66], 11);
  assert.equal(vm.property(fakeFrame, [25, -1, 0]), 66);

  // #7: element access at idx >= get_size() is out of bounds (bound leaves
  // 0x560da0/0x5610b0 signed jle): sets store nothing, gets return 0/''.
  // Default counts here: FLAG.CNT=1000, GLOBAL_FLAG.CNT=1000, CALL_FLAG.CNT=50.
  vm.property(fakeFrame, [25, -1, 999], 5);
  assert.equal(vm.property(fakeFrame, [25, -1, 999]), 5, 'A[999] last valid index stores');
  vm.property(fakeFrame, [25, -1, 1000], 7);
  assert.equal(vm.property(fakeFrame, [25, -1, 1000]), 0, 'A[1000] == get_size is out of bounds');
  vm.property(fakeFrame, [25, -1, -1], 7);
  assert.equal(vm.property(fakeFrame, [25, -1, -1]), 0, 'negative plain index is out of bounds');
  vm.property(fakeFrame, [34, -1, 0], 'hi');
  assert.equal(vm.property(fakeFrame, [34, -1, 0]), 'hi', 'S[0] in-range stores');
  vm.property(fakeFrame, [34, -1, 1000], 'x');
  assert.equal(vm.property(fakeFrame, [34, -1, 1000]), '', 'S[1000] out of bounds returns empty');
  vm.property(fakeFrame, [25, 3, -1, 32000], 1);
  assert.equal(vm.property(fakeFrame, [25, 3, -1, 32000]), 0, 'A.bit word 1000 >= word count');
  vm.property(fakeFrame, [83, 0, -1, 49], 9);
  assert.equal(vm.property(fakeFrame, [83, 0, -1, 49]), 9, 'cur_call.L[49] last valid index');
  assert.equal(vm.property(fakeFrame, [83, 0, -1, 50]), 0, 'cur_call.L[50] == CALL_FLAG.CNT');
  vm.setList(fakeFrame, [25], [999, 7, 8]);
  assert.equal(vm.property(fakeFrame, [25, -1, 999]), 7, 'setList writes in-bound tail');
  assert.equal(vm.property(fakeFrame, [25, -1, 1000]), 0, 'setList drops out-of-bound tail');

  // G[] returns 0 when unset & Z[] coerces signed 32-bit int
  const prevStorage = globalThis.localStorage;
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  try {
    const player = makeMockPlayer({
      system: new Map(),
      galleryFlags: new Map(),
      persistGalleryFlags() {},
    });
    assert.equal(player.property([32, -1, 9]), 0, 'unset G[9] returns 0');
    player.property([31, -1, 3], 4294967298);
    assert.equal(player.property([31, -1, 3]), 2, 'Z[3] coerces to signed 32-bit int');
    // #7: Z/G plain+bit element bounds at GLOBAL_FLAG.CNT (default 1000 here).
    player.property([32, -1, 999], 5);
    assert.equal(player.property([32, -1, 999]), 5, 'G[999] last valid index stores');
    player.property([32, -1, 1000], 7);
    assert.equal(player.property([32, -1, 1000]), 0, 'G[1000] out of bounds returns 0');
    assert.equal(player.galleryFlags.has(1000), false, 'G[1000] set stores nothing');
    player.property([31, -1, 1000], 7);
    assert.equal(player.property([31, -1, 1000]), 0, 'Z[1000] out of bounds returns 0');
    player.property([31, -1, -1], 7);
    assert.equal(player.property([31, -1, -1]), 0, 'Z[-1] negative out of bounds');
    assert.equal(player.property([32, 3, -1, 32000], 1), 0, 'G.bit word 1000 out of bounds');
  } finally {
    globalThis.localStorage = prevStorage;
  }
});

test('disc-121: an object button decision stays readable until restart or group reset', async () => {
  const player = makeMockPlayer();
  player.groupCommand(2, 2);
  player.choose({id: 27, group: 2});
  const result = player.groupCommand(2, 3);
  assert.equal(result, 27);
  assert.equal(player.groupCommand(2, 3), 27);
  assert.equal(player.activeGroups.has(2), false);
  player.choose({id: 88, group: 2});
  assert.equal(player.groupCommand(2, 3), 27);
  player.groupCommand(2, 2);
  assert.equal(player.groupCommand(2, 3), -2);
  player.choose({id: 41, group: 2});
  await player.command({path: [38, 6, 2], args: [], named: [], scene: 'main', line: 1});
  assert.equal(player.groupCommand(2, 3), -2);
  assert.equal(player.groupCommand(2, 15), 0);
});

test('disc-122: object button results distinguish confirmation, cancellation, and button ID', () => {
  const player = makeMockPlayer();
  assert.equal(player.groupCommand(2, 15), 0);
  player.groupCommand(2, 2);
  player.choose({id: 27, group: 2, actionNo: 12});
  assert.equal(player.groupCommand(2, 15), 1);
  assert.equal(player.groupCommand(2, 16), 27);
  player.groupCommand(2, 10);
  player.display.buttonState = () => 31;
  player.choose({id: -1, group: 2}, true);
  assert.equal(player.groupCommand(2, 3), -1);
  assert.equal(player.groupCommand(2, 15), -1);
  assert.equal(player.groupCommand(2, 16), 31);
});

test('disc-123: ending an object button group clears the decision and retains its result', () => {
  const player = makeMockPlayer();
  player.groupCommand(2, 2);
  player.choose({id: 27, group: 2});
  const result = player.groupCommand(2, 15);
  const button = player.groupCommand(2, 16);
  player.groupCommand(2, 5);
  assert.equal(player.groupCommand(2, 3), -2);
  assert.equal(player.groupCommand(2, 15), result);
  assert.equal(player.groupCommand(2, 16), button);
});

test('disc-058..061: intEvent base preservation & easing, object.init_param cleanup, objbtngroup get_result/init/cancel_se, set_string_param args', async () => {
  // disc-058: evalObjectIntEvent returns undefined for unknown easing (0x5d3d40)
  assert.equal(
    evalObjectIntEvent(
      {mode: 0, from: 0, target: 100, started: 0, delay: 0, duration: 100, endAt: 100, easing: 5},
      50,
    ),
    undefined,
  );
  assert.equal(
    evalObjectIntEvent(
      {mode: 0, from: 0, target: 100, started: 0, delay: 0, duration: 100, endAt: 100, easing: 0},
      50,
    ),
    50,
  );

  const player = makeMockPlayer({
    frameActions: new Map([
      [
        '38.2.-1.4.114',
        {
          path: [38, 2, -1, 4, 114],
          scene: 'main',
          command: 'cb',
          args: [],
          real: false,
          counter: 0,
        },
      ],
    ]),
    frameActionCounters: new Map([['38.2.-1.4.114', 5]]),
    renderObjects: async () => {},
    sampleInputNow() {},
    delay: async () => false,
  });
  const call = (path, ...args) => player.command({path, args, named: [], scene: 'main', line: 1});
  player.objects[0].set(
    4,
    makeBaseObject({
      x: 25,
      flags: [1, 2, 3],
      gan: {file: 'g.gan', index: 0, loop: true, started: 0},
      frameActionChannelCount: 2,
    }),
  );

  // disc-058: x_eve (51) loop/turn preserves base_value (x=25), wait keeps loop alive, end preserves base_value (25)
  await call([38, 2, -1, 4, 51, 1], 10, 90, 200, 0, 0);
  assert.equal(player.objects[0].get(4).x, 25, 'intEvent.loop must not overwrite base x');
  assert.equal(await call([38, 2, -1, 4, 51, 5]), 1);
  await call([38, 2, -1, 4, 51, 4]);
  assert.equal(
    await call([38, 2, -1, 4, 51, 5]),
    1,
    'intEvent.wait must leave active loop event running',
  );
  await call([38, 2, -1, 4, 51, 3]);
  assert.equal(
    player.objects[0].get(4).x,
    25,
    'intEvent.end must not overwrite base x with target',
  );
  assert.equal(await call([38, 2, -1, 4, 51, 5]), 0);

  // disc-059: object.init_param (37) clears flags, gan, frameActionChannelCount, and object frameActions
  await call([38, 2, -1, 4, 37]);
  assert.deepEqual(player.objects[0].get(4).flags, [0, 0, 0]);
  assert.equal(player.objects[0].get(4).gan, undefined);
  assert.equal(player.objects[0].get(4).frameActionChannelCount, undefined);
  assert.equal(player.frameActions.has('38.2.-1.4.114'), false);

  // disc-060: objbtngroup start_cancel(10) stores cancelSe, choose records get_result(15) & get_result_button_action(16), init(4) clears groupProps
  await call([38, 6, -1, 2, 10], 7);
  assert.equal(player.groupCancelSe.get(2), 7);
  player.property([38, 6, -1, 2, 8], 42);
  assert.equal(player.property([38, 6, -1, 2, 8]), 42);
  player.choose({id: 3, group: 2, actionNo: 9});
  assert.equal(await call([38, 6, -1, 2, 3]), 3, 'get_decided_no reads the decision');
  assert.equal(await call([38, 6, -1, 2, 3]), 3, 'second get_decided_no retains the decision');
  assert.equal(await call([38, 6, -1, 2, 15]), 1, 'get_result reports a confirmation');
  assert.equal(await call([38, 6, -1, 2, 16]), 3, 'get_result_button_action reports the button ID');
  await call([38, 6, -1, 2, 4]);
  assert.equal(player.property([38, 6, -1, 2, 8]), 0, 'objbtngroup.init clears groupProps');
  assert.equal(await call([38, 6, -1, 2, 15]), 0);

  // #61: sticky hit/pushed fields (+0x1cc/+0x1d0) survive hover-leave and
  // end; cleared only by start/decide/cancel (writers 0x602976/0x602a00).
  let hoverId = -1;
  let pushedId = -1;
  player.display.buttonState = (group, pressed) => (pressed ? pushedId : hoverId);
  await call([38, 6, -1, 2, 2]); // start resets stickies
  assert.equal(await call([38, 6, -1, 2, 6]), -1);
  hoverId = 5;
  assert.equal(await call([38, 6, -1, 2, 6]), 5, 'hit recorded while hovered');
  hoverId = -1;
  assert.equal(await call([38, 6, -1, 2, 6]), 5, 'hit sticky after leave');
  pushedId = 7;
  assert.equal(await call([38, 6, -1, 2, 7]), 7, 'pushed recorded while pressed');
  pushedId = -1;
  assert.equal(await call([38, 6, -1, 2, 7]), 7, 'pushed sticky after release');
  await call([38, 6, -1, 2, 5]); // end does not clear
  assert.equal(await call([38, 6, -1, 2, 6]), 5, 'end retains sticky hit');
  await call([38, 6, -1, 2, 2]); // start clears
  assert.equal(await call([38, 6, -1, 2, 6]), -1, 'start resets sticky hit');
  assert.equal(await call([38, 6, -1, 2, 7]), -1, 'start resets sticky pushed');
  hoverId = 9;
  assert.equal(await call([38, 6, -1, 2, 6]), 9);
  hoverId = -1;
  player.choose({id: -1, group: 2}, true);
  assert.equal(await call([38, 6, -1, 2, 16]), 9, 'cancel result = last-hit id');
  assert.equal(await call([38, 6, -1, 2, 6]), -1, 'cancel clears sticky hit');

  // #62: call-form order/layer/cancel_priority (al_id 0=get / 1=set), unified
  // with property-form storage; start resets only cancel_priority (+0x12c).
  assert.equal(await call([38, 6, -1, 3, 8]), 0);
  assert.equal(await call([38, 6, -1, 3, 13]), 0);
  assert.equal(await call([38, 6, -1, 3, 14]), 0);
  await call([38, 6, -1, 3, 8], 7);
  assert.equal(await call([38, 6, -1, 3, 8]), 7);
  assert.equal(player.property([38, 6, -1, 3, 8]), 7, 'call-set visible via property get');
  player.property([38, 6, -1, 3, 13], 42);
  assert.equal(await call([38, 6, -1, 3, 13]), 42, 'property-set visible via call get');
  await call([38, 6, -1, 3, 14], 5);
  await call([38, 6, -1, 3, 2]); // start
  assert.equal(await call([38, 6, -1, 3, 14]), 0, 'start resets cancel_priority');
  assert.equal(await call([38, 6, -1, 3, 8]), 7, 'start leaves order');
  assert.equal(await call([38, 6, -1, 3, 8], 1, 2), undefined, 'count>=2 handled no-push');
  assert.equal(await call([38, 6, -1, 3, 8]), 7, 'count>=2 stores nothing');

  // #73: screen 70.9 shake gate — signed CNT bound (0x54da10), default 16.
  const shakeCalls = [];
  player.display.startShakeSteps = (container, steps) => {
    shakeCalls.push(steps);
    return 0;
  };
  player.game.config.set('SHAKE.CNT', '1');
  player.game.config.set('SHAKE.000', '(5,0,50)');
  player.game.config.set('SHAKE.001', '(10,0,100)');
  player.game.config.set('SHAKE.020', '(1,1,10)');
  assert.equal(await call([70, 9], 1), 0);
  assert.equal(shakeCalls.length, 0, 'idx >= CNT is a silent no-op');
  assert.equal(await call([70, 9], 0), 0);
  assert.deepEqual(shakeCalls, [[[5, 0, 50]]], 'in-bounds idx plays');
  player.game.config.delete('SHAKE.CNT');
  assert.equal(await call([70, 9], 20), 0);
  assert.equal(shakeCalls.length, 1, 'default CNT=16 rejects idx 20');
  assert.equal(await call([70, 9], -1), 0);
  assert.equal(shakeCalls.length, 1, 'negative idx exits (signed js)');

  // disc-061: object.set_string_param (104) native arg order (arg6=shadowMode, arg7=outlineColor) & 4-arg MWND defaults
  player.game.config.set('MWND.MOJI_COLOR', '11');
  player.game.config.set('MWND.SHADOW_COLOR', '12');
  player.game.config.set('MWND.FUCHI_COLOR', '13');
  player.objects[0].set(
    5,
    makeBaseObject({
      text: {
        value: 'hi',
        size: 20,
        spaceX: 0,
        spaceY: 0,
        maxChars: 0,
        color: 0,
        shadowColor: 0,
        outlineColor: 0,
        shadowMode: 0,
      },
    }),
  );
  await call([38, 2, -1, 5, 104], 24, 1, 2, 10);
  assert.equal(player.objects[0].get(5).text.color, 11);
  assert.equal(player.objects[0].get(5).text.shadowColor, 12);
  assert.equal(player.objects[0].get(5).text.shadowMode, -1);
  assert.equal(player.objects[0].get(5).text.outlineColor, 13);
  await call([38, 2, -1, 5, 104], 28, 2, 3, 20, 4, 5, 2, 6);
  assert.equal(player.objects[0].get(5).text.shadowMode, 2, 'arg6 is shadowMode');
  assert.equal(player.objects[0].get(5).text.outlineColor, 6, 'arg7 is outlineColor');
});

test('disc-062 & disc-063: bgm.play wait_flag forces non-loop, pcmch positional guard & precedence, script 64.75/38/39/85/86', async () => {
  const bgmStarts = [];
  const pcmCalls = [];
  const duckCalls = [];
  const player = makeMockPlayer({
    audio: {
      bgmStart: (name, loop) => bgmStarts.push({name, loop}),
      pcmStart: (ch, req) => pcmCalls.push({ch, req}),
      pcm: (ch, req) => {
        pcmCalls.push({ch, req});
        return Promise.resolve();
      },
      setScriptBgmFade: (active) => duckCalls.push(active),
    },
    waitAudio: async () => 0,
    playback: {skipUnread: true, voiceDuckEnabled: true, voiceDuckLevel: 80},
    skipUnreadOverride: false,
    systemSkipDisabled: false,
    skipAllowed: true,
    recordBgmListened() {},
  });
  // disc-062: bgm.play with named(2) wait_flag=1 forces loop=false (0x563ce0 lines 431-455)
  await player.command({path: [42, 0], args: ['track01', 1], named: [2], scene: 'main', line: 1});
  assert.equal(bgmStarts.length, 1);
  assert.equal(bgmStarts[0].loop, false);

  // disc-062: pcmch.play with only named bgm_name (id 10) must NOT mistake args[0] for positional file
  await player.command({
    path: [44, -1, 1, 0],
    args: ['bgm_alias_01'],
    named: [10],
    scene: 'main',
    line: 2,
  });
  assert.equal(pcmCalls.length, 1);
  assert.equal(pcmCalls[0].req.resource, 'bgm_alias_01');
  assert.equal(pcmCalls[0].req.bgmName, 'bgm_alias_01');

  // disc-063: script 64.75 reads skipUnreadOverride ONLY (not playback.skipUnread)
  assert.equal(
    await player.command({path: [64, 75], args: [], named: [], scene: 'main', line: 3}),
    0,
  );
  await player.command({path: [64, 74], args: [1], named: [], scene: 'main', line: 4});
  assert.equal(
    await player.command({path: [64, 75], args: [], named: [], scene: 'main', line: 5}),
    1,
  );
  // script 64.36/37 bgm_fade (+0x497), 64.83..86 skip_disable/ctrl_skip_disable (+0x350/+0x351)
  await player.command({path: [64, 36], args: [], named: [], scene: 'main', line: 6});
  await player.command({path: [64, 37], args: [], named: [], scene: 'main', line: 7});
  assert.deepEqual(duckCalls, [true, false]);
  await player.command({path: [64, 85], args: [1], named: [], scene: 'main', line: 8});
  assert.equal(
    await player.command({path: [64, 83], args: [], named: [], scene: 'main', line: 9}),
    1,
  );
  await player.command({path: [64, 86], args: [1], named: [], scene: 'main', line: 10});
  assert.equal(
    await player.command({path: [64, 84], args: [], named: [], scene: 'main', line: 11}),
    1,
  );
});

test('disc-064: stage.mwnd open/close/check_open, animations, frame, layout and layering', async () => {
  const player = makeMockPlayer({
    audio: {
      stop: () => {},
    },
    systemOption: () => false,
  });
  player.game.config.set('MWND.000.OPEN_ANIME_TYPE', '2');
  player.game.config.set('MWND.000.OPEN_ANIME_TIME', '250');
  player.game.config.set('MWND.000.CLOSE_ANIME_TYPE', '3');
  player.game.config.set('MWND.000.CLOSE_ANIME_TIME', '300');
  player.game.config.set('MWND.000.MOJI_CNT', '28, 4');
  player.game.config.set('WAKU.000.WAKU_FILE', '"waku_default"');
  player.game.config.set('WAKU.000.FILTER_FILE', '"filter_default"');
  const call = (op, ...args) =>
    player.command({path: [38, 3, -1, 0, op], args, named: [], scene: 'main', line: 1});

  // check_open (65): visible=true -> 1, close_nowait (22) -> 0
  player.display.message.hidden = false;
  assert.equal(await call(65), 1);
  player.display.closeMessage = () => {
    player.display.message.hidden = true;
  };
  await call(22);
  assert.equal(await call(65), 0);

  // Open/close anime getters/setters/resets (33..48, 0x55531f..0x55549e)
  assert.equal(await call(36), 2, 'get_default_open_anime_type');
  assert.equal(await call(40), 3, 'get_default_close_anime_type');
  assert.equal(await call(48), 2, 'get_open_anime_type defaults to config');
  assert.equal(await call(47), 250, 'get_open_anime_time defaults to config');
  assert.equal(await call(38), 3, 'get_close_anime_type defaults to config');
  assert.equal(await call(46), 300, 'get_close_anime_time defaults to config');
  await call(37, 5);
  await call(34, 420);
  assert.equal(await call(48), 5);
  assert.equal(await call(47), 420);
  await call(41);
  assert.equal(await call(48), 2, 'init_open_anime_type restores default');

  // window_pos/size/moji_cnt (66..77): note 76=cnt_y (rows=4), 77=cnt_x (cols=28) per 0x55530f/0x5552ff
  assert.equal(await call(76), 4, 'case 76 reads cnt_y ([esi+0x164])');
  assert.equal(await call(77), 28, 'case 77 reads cnt_x ([esi+0x160])');
  await call(75, 40, 5);
  assert.equal(await call(76), 5);
  assert.equal(await call(77), 40);
  await call(68, 100, 200);
  assert.equal(await call(70), 100);
  assert.equal(await call(71), 200);
  await call(69, 800, 300);
  assert.equal(await call(72), 800);
  assert.equal(await call(73), 300);

  // waku/filter getters & resets (78..83)
  assert.equal(await call(80), 'waku_default');
  assert.equal(await call(83), 'filter_default');
  await call(78, 'waku_custom');
  await call(81, 'filter_custom');
  assert.equal(await call(80), 'waku_custom');
  assert.equal(await call(83), 'filter_custom');
  await call(79);
  assert.equal(await call(80), 'waku_default');

  // layer(10) & order(11)
  await call(10, 5);
  await call(11, 250);
  assert.equal(await call(10), 5);
  assert.equal(await call(11), 250);
});

test('message window open_nowait animates and open_wait joins the running animation', async () => {
  const animations = [];
  const player = makeMockPlayer({systemOption: () => false});
  player.game.config.set('MWND.000.OPEN_ANIME_TYPE', '2');
  player.game.config.set('MWND.000.OPEN_ANIME_TIME', '250');
  player.display.signal = new AbortController().signal;
  player.display.message.hidden = true;
  player.display.message.animate = (_frames, {duration}) => {
    const completion = Promise.withResolvers();
    animations.push({duration, finish: completion.resolve});
    return {finished: completion.promise, cancel: completion.reject};
  };
  const call = (op) =>
    player.command({path: [38, 3, -1, 0, op], args: [], named: [], scene: 'main', line: 1});
  await call(16);
  assert.equal(animations[0].duration, 250);
  let completed = false;
  const waiting = call(15).then(() => {
    completed = true;
  });
  await Promise.resolve();
  assert.equal(completed, false);
  assert.equal(animations.length, 1);
  animations[0].finish();
  await waiting;
  assert.equal(await call(65), 1);

  const closing = player.display.closeMessageWithAnimation({type: 1, time: 300});
  await call(16);
  await closing;
  assert.equal(await call(65), 1);
});

test('message window voice commands distinguish auto pacing, explicit waits, and skip eligibility', async () => {
  const voiceCalls = [];
  const waits = [];
  const delays = [];
  const player = makeMockPlayer({
    audio: {
      voiceStart: (id, _channel, character, _volume, rate) =>
        voiceCalls.push({id, character, rate}),
      voice: async (id, _channel, character, _volume, rate) =>
        voiceCalls.push({id, character, rate}),
      channelState: () => 1,
    },
    waitAudio: async (_channel, skippable) => {
      waits.push(skippable);
      return Number(skippable);
    },
    delay: async (ms) => {
      delays.push(ms);
      return 1;
    },
    vm: {},
    playback: {autoCharacterWait: 0, autoMinimumWait: 500},
    pageCharacters: 0,
    skipAllowed: true,
    skipUnreadOverride: false,
    readSkipEnabled: true,
    autoEnabled: true,
    voiceSpeedSwitches: [false, true, false],
    voiceSpeedRate: 150,
  });
  const call = (path, args, named = [], readFlag) =>
    player.command({path, args, named, readFlag, scene: 'main', line: 1});
  const window = (op) => [38, 3, -1, 0, op];

  await call(window(9), [5000]);
  assert.equal(voiceCalls.length, 0);
  await call(window(9), [5007, 1, 0], [0, 1]);
  assert.equal(voiceCalls.length, 0, 'named(0) alone leaves skip suppression active');
  await call(window(9), [5001, 2, 1, 1], [1, 0]);
  assert.deepEqual(voiceCalls, [{id: 5001, character: 2, rate: 1.5}]);
  assert.deepEqual(waits, []);
  player.readSkipEnabled = false;
  await player.waitAtPage();
  assert.ok(delays.at(-1) > 100, 'named(0) uses the normal auto timer while audio is active');

  player.readSkipEnabled = true;
  await call([18], [5002], [], 8);
  assert.equal(player.readSkipEnabled, false);
  assert.deepEqual(player.pageReadFlags, [{scene: 'main', flag: 8}]);
  assert.deepEqual(voiceCalls.at(-1), {id: 5002, character: undefined, rate: 1.5});
  await player.waitAtPage();
  assert.equal(delays.at(-1), 100, 'a regular cue waits for active voice before the auto timer');

  player.readSkipEnabled = true;
  assert.equal(await call(window(26), [5003], [], 9), 0);
  assert.equal(await call(window(27), [5004]), 1);
  assert.deepEqual(player.pageReadFlags.at(-1), {scene: 'main', flag: 9});
  assert.deepEqual(waits, [false, true]);
  assert.deepEqual(
    player.pageVoices.map(({id}) => id),
    [5000, 5007, 5001, 5002, 5003, 5004],
  );

  player.voiceMode = 1;
  await call(window(9), [5005]);
  await call(window(26), [5006]);
  assert.deepEqual(
    voiceCalls.map(({id}) => id),
    [5001, 5002, 5003, 5004],
  );
});

test('global and indexed message clears reset one-shot waits and honor the voice stop override', async () => {
  const stops = [];
  const player = makeMockPlayer({audio: {stop: (...args) => stops.push(args)}});
  for (const [path, keepVoice] of [
    [[11], false],
    [[38, 3, -1, 0, 3], true],
  ]) {
    Object.assign(player, {
      skipTriggerFired: true,
      msgAsyncMode: true,
      msgAsyncModeOnce: true,
      autoModeMojiCnt: 10,
      scriptKoeDontStopOn: keepVoice,
    });
    await player.command({path, args: [], named: [], scene: 'main', line: 1});
    assert.equal(player.skipTriggerFired, false);
    assert.equal(player.msgAsyncMode, false);
    assert.equal(player.msgAsyncModeOnce, false);
    assert.equal(player.autoModeMojiCnt, 0);
  }
  assert.deepEqual(stops, [['voice', 100]]);
});

test('disc-065..068: script koe_dont_stop (64.42..45), bgm same-loop idempotency (0x60dba0), pcmevent named args (0x5652f0), counter.set frame_mode (0x5c9290)', async () => {
  const voiceStops = [];
  const bgmStarts = [];
  let loopingBgm = '';
  const pcmCalls = [];
  let configDontStop = true;
  const player = makeMockPlayer({
    audio: {
      stop: (ch, fade) => voiceStops.push({ch, fade}),
      isLoopingBgm: (name) => loopingBgm.toLowerCase() === name.toLowerCase(),
      bgmStart: (name, loop) => {
        bgmStarts.push({name, loop});
        if (loop) loopingBgm = name;
      },
      pauseBgm: () => {},
      pcm: (ch, req) => {
        pcmCalls.push({ch, req});
        return Promise.resolve();
      },
      effectDurationMs: async () => 0,
    },
    systemOption: (key) => (key === 'KOE_DONT_STOP_ONOFF' ? configDontStop : false),
    recordBgmListened() {},
    pcmEvents: new Map(),
    sceneCounters: new Map(),
    controller: new AbortController(),
  });

  // disc-065: script 64.42..45 override config KOE_DONT_STOP_ONOFF on global.clear (11)
  await player.command({path: [11], args: [], named: [], scene: 'main', line: 1});
  assert.equal(voiceStops.length, 0, 'config KOE_DONT_STOP_ONOFF=1 keeps voice playing');
  await player.command({path: [64, 44], args: [1], named: [], scene: 'main', line: 2});
  assert.equal(
    await player.command({path: [64, 45], args: [], named: [], scene: 'main', line: 3}),
    1,
  );
  await player.command({path: [11], args: [], named: [], scene: 'main', line: 4});
  assert.deepEqual(
    voiceStops,
    [{ch: 'voice', fade: 100}],
    'koe_dont_stop_off overrides config with 100ms fade',
  );
  await player.command({path: [64, 42], args: [1], named: [], scene: 'main', line: 5});
  assert.equal(
    await player.command({path: [64, 43], args: [], named: [], scene: 'main', line: 6}),
    1,
  );
  await player.command({path: [11], args: [], named: [], scene: 'main', line: 7});
  assert.equal(voiceStops.length, 1, 'koe_dont_stop_on takes precedence over koe_dont_stop_off');

  // disc-066: bgm.play (42.0) with fade/named args skips restart when same track already looping (0x60dba0)
  await player.command({path: [42, 0], args: ['BGM01', 500], named: [], scene: 'main', line: 8});
  await player.command({path: [42, 0], args: ['bgm01', 500], named: [], scene: 'main', line: 9});
  assert.equal(bgmStarts.length, 1, 're-playing same looping track is a no-op');
  // Also exercise bgm.pause (42.10) & back.objbtngroup.start (37.6.-1.0.2)
  assert.equal(
    await player.command({path: [42, 10], args: [200], named: [], scene: 'main', line: 10}),
    0,
  );
  assert.equal(
    await player.command({path: [37, 6, -1, 0, 2], args: [], named: [], scene: 'main', line: 11}),
    0,
  );
  assert.equal(player.backButtonGroups.get(0), false);

  // disc-066 on real SiglusAudio.bgm(): same looping track returns early without touching loadBgm
  let bgmLoads = 0;
  const fakeAudio = Object.assign(Object.create(SiglusAudio.prototype), {
    closed: false,
    pendingBgm: undefined,
    playing: new Map([['bgm', {bgm: {name: 'TrackA', loop: true}}]]),
    loadBgm: async () => {
      bgmLoads++;
      throw new Error('should not load');
    },
  });
  await fakeAudio.bgm('tracka', true);
  assert.equal(bgmLoads, 0, 'SiglusAudio.bgm() skips reload when same track is already looping');

  // disc-067: pcmevent named(3) volumeType clamped to [-1..31] else 2; named(4) bgm_fade_target.
  // #11 leaf trace (named loop 0x565cb8, storage 0x565c3e/0x565c61, tick 0x607760,
  // play leaf 0x60f820 arg8): named(12) is bgm_fade_source (+0xb2 -> [pcmch+0xef]);
  // named(11) is the clip-duration scheduling gate (+0xb4, cmovne 0x60798f).
  await player.command({
    path: [52, -1, 0, 0],
    args: [1, ['rain'], 99, 1, 1],
    named: [3, 4, 11],
    scene: 'main',
    line: 12,
  });
  const evCfg = player.pcmEvents.get(0).config;
  assert.equal(evCfg.options.volumeType, 2, 'out-of-range volumeType defaults to 2 (0x5652f0)');
  assert.equal(evCfg.options.bgmFadeTarget, true, 'named(4) sets bgmFadeTarget');
  assert.equal(evCfg.options.bgmFadeSource, false, 'named(11) does NOT set bgmFadeSource');
  assert.equal(evCfg.options.addClipDuration, true, 'named(11) sets the clip-duration gate');
  player.stopPcmEvent(0, false);
  await player.command({
    path: [52, -1, 0, 0],
    args: [1, ['rain'], 1, 1],
    named: [4, 12],
    scene: 'main',
    line: 12,
  });
  const evCfg12 = player.pcmEvents.get(0).config;
  assert.equal(evCfg12.options.bgmFadeSource, true, 'named(12) sets bgmFadeSource');
  assert.equal(evCfg12.options.addClipDuration, false, 'named(12) does not set the duration gate');
  player.stopPcmEvent(0, false);

  // disc-068: counter.set(v) in frame_mode preserves range and inverse-maps elapsed (0x5c9290)
  await player.command({
    path: [40, -1, 0, 10],
    args: [100, 200, 1000],
    named: [],
    scene: 'main',
    line: 13,
  });
  await player.command({path: [40, -1, 0, 4], args: [], named: [], scene: 'main', line: 14}); // pause
  await player.command({path: [40, -1, 0, 0], args: [150], named: [], scene: 'main', line: 15}); // set(150)
  assert.equal(
    await player.command({path: [40, -1, 0, 1], args: [], named: [], scene: 'main', line: 16}),
    150,
  );
  assert.ok(player.sceneCounters.get(0).range, 'counter.set preserves frame_mode range');
});

test('pcmevent scheduling (#11): clip duration gated by named(11), signed gap (tick 0x607760)', async (t) => {
  const calls = [];
  const player = makeMockPlayer({
    audio: {
      pcm: async (_ch, req) => {
        calls.push(req.resource);
      },
      effect: async () => {},
      effectDurationMs: async () => 8000,
      stop() {},
    },
    pcmEvents: new Map(),
    controller: new AbortController(),
  });
  // Let each async playback schedule its next timer before advancing the clock.
  t.mock.timers.enable({apis: ['setTimeout']});
  const advance = async (ms) => {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(ms);
  };
  // No named(11): tick adds NO clip duration (cmovne gate at 0x60798f), so the
  // next clip fires after the 30 ms gap alone, not after 8000+30 ms.
  await player.command({
    path: [52, -1, 0, 2],
    args: [3, ['a', 100, 30, 30]],
    named: [],
    scene: 'main',
    line: 1,
  });
  await advance(30);
  await advance(30);
  player.stopPcmEvent(0, false);
  assert.ok(calls.length >= 3, `expected >=3 plays without duration gate, got ${calls.length}`);
  // With named(11)=1 (+0xb4 set): clip duration (8000 ms) is added to the gap.
  calls.length = 0;
  await player.command({
    path: [52, -1, 0, 2],
    args: [3, ['a', 100, 30, 30], 1],
    named: [11],
    scene: 'main',
    line: 2,
  });
  await advance(350);
  player.stopPcmEvent(0, false);
  assert.equal(calls.length, 1, 'named(11) adds the 8000 ms clip duration to the gap');
  t.mock.timers.reset();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // Signed gap: sequence entry min=-500 max=-100 with gate on schedules at
  // 8000 + (-500..-100) ∈ [7500,7900), not at 8000 (old >=0 clamp).
  const delays = [];
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...rest) => {
    delays.push(ms);
    return realSetTimeout(fn, 0, ...rest);
  };
  try {
    await player.command({
      path: [52, -1, 0, 1],
      args: [3, ['a', -500, -100], 1],
      named: [11],
      scene: 'main',
      line: 3,
    });
    await sleep(0);
    await sleep(0);
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
  player.stopPcmEvent(0, false);
  const sched = delays.filter((d) => d >= 1000);
  assert.ok(
    sched.length >= 1 && sched[0] >= 7500 && sched[0] < 7900,
    `signed-gap delay ${sched[0]} in [7500,7900)`,
  );
});

test('bgm ready/ready_oneshot old-track fade slot (#24): member16 default 100, member17 arg2', async () => {
  const readyCalls = [];
  const player = makeMockPlayer({
    audio: {
      readyBgm: async (...args) => {
        readyCalls.push(args);
      },
      bgmStart() {},
      isLoopingBgm: () => false,
      hasBgmTrack: () => true,
    },
  });
  const call = (member, args, named = []) =>
    player.command({path: [42, member], args, named, scene: 'main', line: 1});
  // Member 17 (ready_oneshot, positional-only): (name, fadeIn=A, fadeOut=B);
  // leaf 0x60dba0 stops the old track with B (arg4 at 0x60dc30).
  await call(17, ['B', 4000, 100]);
  assert.deepEqual(
    readyCalls.at(-1),
    ['B', false, 100, -1],
    '17: fadeOut is arg2 (100), not fadeIn arg1',
  );
  await call(17, ['B', 4000]);
  assert.deepEqual(
    readyCalls.at(-1),
    ['B', false, 0, -1],
    '17 single arg: immediate old-track stop',
  );
  // Member 16 (ready): B slot defaults to 100 ms (0x563fee), overwritten by
  // positional arg1 (0x56400c) or named(5) (0x564066 handler).
  await call(16, ['B']);
  assert.deepEqual(
    readyCalls.at(-1),
    ['B', true, 100, -1],
    '16 bare: default 100 ms old-track fade',
  );
  await call(16, ['B', 250]);
  assert.deepEqual(readyCalls.at(-1), ['B', true, 250, -1], '16 positional arg1 is the fade slot');
  await call(16, ['B', 250], [5]);
  assert.deepEqual(readyCalls.at(-1), ['B', true, 250, -1], '16 named(5) is the fade slot');
});

test('Batch 4 Ghidra leaf parity: intlist/G.init, math bounds/sqrt/tochar, screen aliases, mov, input/keylist, frame_action end_action, system (disc-090..095)', async () => {
  const movieCalls = [];
  const screenEffects = [];
  const keyQueries = [];
  const callbackLog = [];
  const player = makeMockPlayer({
    root: {dataset: {}},
    unhandledCommands: new Map(),
    stageEffects: new Map(),
    movies: {
      playing: false,
      play: async (req) => {
        movieCalls.push(['play', req.path]);
        return true;
      },
      close: () => {
        movieCalls.push(['close']);
      },
    },
    audio: {
      volume: () => 255,
    },
    display: {
      pageControls() {},
      setScreenEffect(agg) {
        screenEffects.push(agg);
      },
      virtualKeyState(vk, op) {
        keyQueries.push([vk, op]);
        return vk === 38 && op === 1 ? 1 : 0;
      },
      clearKeyInput() {},
      sampleKeyInput() {},
      clearInput() {},
      inputState: () => 0,
    },
    joypadDirectionState: () => undefined,
    waitAtPage: async () => {},
    persistGalleryFlags() {},
    galleryFlags: new Map([
      [0, 7],
      [5, 99],
    ]),
    game: {
      config: new Map([['MWND.ORDER', '200']]),
      saveKey: 'test-b4',
      files: new Map(),
      pack: {
        commandNames: ['cb_fa'],
        commandScenes: [0, 0],
        sceneNames: ['main'],
        scene: () => ({commandNames: ['cb_fa']}),
      },
    },
  });
  player.vm = {
    currentPosition: () => ({scene: 'main', line: 1}),
    callScene: async (scene, cmd, params) => {
      const isEnd = await player.command({
        path: [79, 4],
        args: [],
        named: [],
        scene: 'main',
        line: 1,
      });
      const counter = player.frameActionCounter([79], 1, []);
      callbackLog.push({scene, cmd, isEnd, counter, paramsLen: params.length});
    },
  };

  // disc-090: G.init (32.10) clears galleryFlags; unknown root 23.10 is NOT swallowed as a no-op
  assert.equal(
    await player.command({path: [32, 10], args: [], named: [], scene: 'main', line: 1}),
    0,
  );
  assert.equal(player.galleryFlags.size, 0, 'G.init (32.10) clears galleryFlags');
  assert.equal(
    await player.command({path: [23, 10], args: [], named: [], scene: 'main', line: 1}),
    undefined,
  );

  // disc-091: math.rand (39.0) & math.limit (39.10) swap reversed bounds; math.sqrt (39.14) multiplies by scale; math.tochar (39.23)
  for (let i = 0; i < 20; i++) {
    const r = await player.command({
      path: [39, 0],
      args: [10, 5],
      named: [],
      scene: 'main',
      line: 2,
    });
    assert.ok(r >= 5 && r <= 10, `math.rand(10, 5) must swap bounds, got ${r}`);
  }
  assert.equal(
    await player.command({path: [39, 10], args: [100, 50, 10], named: [], scene: 'main', line: 3}),
    50,
  );
  assert.equal(
    await player.command({path: [39, 10], args: [100, 5, 10], named: [], scene: 'main', line: 3}),
    10,
  );
  assert.equal(
    await player.command({path: [39, 10], args: [100, 200, 10], named: [], scene: 'main', line: 3}),
    100,
  );
  assert.equal(
    await player.command({path: [39, 14], args: [2, 1000], named: [], scene: 'main', line: 4}),
    1414,
  );
  assert.equal(
    await player.command({path: [39, 14], args: [-5, 1000], named: [], scene: 'main', line: 4}),
    0,
  );
  assert.equal(
    await player.command({path: [39, 23], args: [65], named: [], scene: 'main', line: 5}),
    'A',
  );
  assert.equal(
    await player.command({path: [39, 23], args: [0], named: [], scene: 'main', line: 5}),
    '',
  );

  // disc-092: direct screen (root 70) props & intEvents alias screen.effect[0] (70.0)
  assert.equal(player.property([70, 0], 180), 180); // screen.mono -> effect[0].mono (prop 3)
  assert.equal(
    player.property([70, 31, -1, 0, 3]),
    180,
    'screen.mono aliases screen.effect[0].mono',
  );
  assert.equal(player.property([70, 10], 42), 42); // screen.x -> effect[0].x (prop 0)
  assert.equal(player.property([70, 31, -1, 0, 0]), 42, 'screen.x aliases screen.effect[0].x');
  assert.equal(
    await player.command({
      path: [70, 11, 0],
      args: [200, 0, 0, 0],
      named: [],
      scene: 'main',
      line: 6,
    }),
    0,
  );
  assert.equal(player.property([70, 0]), 200, 'screen.mono_eve.set updates screen.mono');
  assert.ok(screenEffects.at(-1).mono === 200 && screenEffects.at(-1).affectAll === true);

  // disc-093: mov.play (20.0) starts non-blocking movie; mov.stop (20.1) closes it
  assert.equal(
    await player.command({path: [20, 0], args: ['intro'], named: [], scene: 'main', line: 7}),
    0,
  );
  assert.equal(player.root.dataset.movie, 'intro');
  assert.equal(
    await player.command({path: [20, 1], args: [], named: [], scene: 'main', line: 8}),
    0,
  );
  assert.equal(player.root.dataset.movie, undefined);
  assert.deepEqual(movieCalls, [['play', 'intro'], ['close']]);

  // disc-094: input 86.6..9 directions, 86.4/5 wait, 86.10 device; keylist 24.1 & <256 bounds guard
  assert.equal(
    await player.command({path: [86, 6, 1], args: [], named: [], scene: 'main', line: 9}),
    1,
  );
  assert.equal(
    await player.command({path: [86, 10], args: [], named: [], scene: 'main', line: 9}),
    0,
  );
  assert.equal(
    await player.command({path: [86, 4], args: [], named: [], scene: 'main', line: 9}),
    0,
  );
  assert.equal(
    await player.command({path: [24, 1], args: [], named: [], scene: 'main', line: 9}),
    0,
  );
  keyQueries.length = 0;
  assert.equal(
    await player.command({path: [24, -1, 300, 1], args: [], named: [], scene: 'main', line: 9}),
    0,
  );
  assert.equal(
    keyQueries.length,
    0,
    'keylist index >= 256 must return 0 without querying virtualKeyState',
  );

  // disc-095: frame_action end() & overwrite run final callback with is_end_action()=1 and counter=endTime (0x5d0090)
  assert.equal(
    await player.command({path: [79, 4], args: [], named: [], scene: 'main', line: 10}),
    0,
  );
  await player.command({
    path: [79, 1],
    args: [500, 'cb_fa', 7],
    named: [],
    scene: 'main',
    line: 10,
  });
  assert.equal(callbackLog.length, 0);
  // Starting a replacement frame_action triggers end_action on the previous one first (0x5d0454 -> 0x5cfff0(1))
  await player.command({path: [79, 1], args: [-1, 'cb_fa', 9], named: [], scene: 'main', line: 11});
  assert.equal(callbackLog.length, 1);
  assert.deepEqual(callbackLog[0], {
    scene: 'main',
    cmd: 'cb_fa',
    isEnd: 1,
    counter: 500,
    paramsLen: 2,
  });
  // Explicit frame_action.end() triggers final callback with counter=0 when endTime=-1
  await player.command({path: [79, 2], args: [], named: [], scene: 'main', line: 12});
  assert.equal(callbackLog.length, 2);
  assert.deepEqual(callbackLog[1], {
    scene: 'main',
    cmd: 'cb_fa',
    isEnd: 1,
    counter: 0,
    paramsLen: 2,
  });
  assert.equal(
    await player.command({path: [79, 4], args: [], named: [], scene: 'main', line: 12}),
    0,
  );

  // #34: expiry compares the counter-get value (0x5c91e0 at 0x6311cc), not
  // wall-clock since start. Paused counter never expires despite 600ms wall.
  await player.command({
    path: [79, 1],
    args: [500, 'cb_fa', 3],
    named: [],
    scene: 'main',
    line: 12,
  });
  await player.command({path: [79, 0, 4], args: [], named: [], scene: 'main', line: 12}); // counter stop
  const faKey = player.frameActionKey([79]);
  const faAction = player.frameActions.get(faKey);
  faAction.started -= 600; // wall elapsed now exceeds endTime=500
  const endsBefore = callbackLog.filter((e) => e.isEnd === 1).length;
  await player.tickFrameActions();
  assert.equal(
    callbackLog.filter((e) => e.isEnd === 1).length,
    endsBefore,
    'paused counter does not expire on wall time',
  );
  assert.ok(player.frameActions.has(faKey), 'action survives while counter paused');
  // Resume + set counter past endTime -> expires on the counter value.
  await player.command({path: [79, 0, 5], args: [], named: [], scene: 'main', line: 12});
  await player.command({path: [79, 0, 0], args: [6000], named: [], scene: 'main', line: 12});
  await player.tickFrameActions();
  assert.equal(
    callbackLog.filter((e) => e.isEnd === 1).length,
    endsBefore + 1,
    'counter set past endTime expires on tick',
  );
  assert.deepEqual(callbackLog.at(-1), {
    scene: 'main',
    cmd: 'cb_fa',
    isEnd: 1,
    counter: 500,
    paramsLen: 2,
  });

  // #78: excall.free ends EXCALL frame_actions with their end callbacks
  // (helper 0x5cb590) before clearing containers — not a silent delete.
  assert.equal(
    await player.command({path: [65, 4], args: [], named: [], scene: 'main', line: 12}),
    0,
  );
  player.systemObjects.set(5, makeBaseObject({}));
  await player.command({
    path: [65, 1, 2, -1, 5, 52, 1],
    args: [500, 'cb_fa', 7],
    named: [],
    scene: 'main',
    line: 12,
  });
  const excallKey = player.frameActionKey([65, 1, 2, -1, 5, 52]);
  assert.ok(player.frameActions.has(excallKey), 'excall action stored');
  const logBeforeFree = callbackLog.length;
  player.display.clearSystemObjects = () => {};
  player.display.syncObjectButtonGroups = () => {};
  assert.equal(
    await player.command({path: [65, 5], args: [], named: [], scene: 'main', line: 12}),
    0,
  );
  assert.equal(callbackLog.length, logBeforeFree + 1, 'end callback fired on free');
  assert.equal(callbackLog.at(-1).cmd, 'cb_fa');
  assert.equal(callbackLog.at(-1).paramsLen, 3, 'fa_ref + owner_ref + extra arg');
  assert.equal(player.frameActions.has(excallKey), false, 'action ended and cleared');
  assert.equal(player.excallAllocated, false);

  // #79: unresolvable frame_action command is a no-op (lookup gate at
  // 0x560654 before the start leaf): previous action survives untouched.
  await player.command({
    path: [79, 1],
    args: [500, 'cb_fa', 3],
    named: [],
    scene: 'main',
    line: 13,
  });
  const faKey79 = player.frameActionKey([79]);
  const startedBefore79 = player.frameActions.get(faKey79).started;
  const logBefore79 = callbackLog.length;
  await player.command({
    path: [79, 1],
    args: [1000, 'no_such_cmd_xyz'],
    named: [],
    scene: 'main',
    line: 13,
  });
  assert.equal(callbackLog.length, logBefore79, 'no end callback on lookup miss');
  assert.equal(player.frameActions.get(faKey79).command, 'cb_fa', 'previous action survives');
  assert.equal(
    player.frameActions.get(faKey79).started,
    startedBefore79,
    'counter start unchanged',
  );

  // system 92.16 (get_language) & 92.17..20 (msgbox_ok/okcancel/yesno/yesnocancel) & 92.21
  assert.equal(
    await player.command({path: [92, 16], args: [], named: [], scene: 'main', line: 13}),
    'ja',
  );
  assert.equal(
    await player.command({path: [92, 17], args: ['ok'], named: [], scene: 'main', line: 13}),
    0,
  );
  const msgCalls = [];
  let nextBtn = 1;
  player.messageBox = {
    async messageBox(text, caption, flags) {
      msgCalls.push([text, caption, flags]);
      return nextBtn;
    },
  };
  nextBtn = 2; // IDCANCEL on MB_OKCANCEL -> 1 (0x5698b2)
  assert.equal(
    await player.command({path: [92, 18], args: [42], named: [], scene: 'main', line: 13}),
    1,
  );
  nextBtn = 7; // IDNO on MB_YESNO -> 1 (0x56993c)
  assert.equal(
    await player.command({path: [92, 19], args: ['yn'], named: [], scene: 'main', line: 13}),
    1,
  );
  nextBtn = 2; // IDCANCEL on MB_YESNOCANCEL -> 2 (0x56994d)
  assert.equal(
    await player.command({path: [92, 20], args: ['ync'], named: [], scene: 'main', line: 13}),
    2,
  );
  nextBtn = 6; // IDYES on MB_YESNOCANCEL -> 0 (0x569935)
  assert.equal(
    await player.command({path: [92, 20], args: ['ync'], named: [], scene: 'main', line: 13}),
    0,
  );
  assert.deepEqual(
    msgCalls.map(([, , f]) => f),
    [1, 4, 3, 3],
  );
  assert.equal(msgCalls[0][0], '42');
  player.messageBox = undefined;
  assert.equal(
    await player.command({path: [92, 21], args: [], named: [], scene: 'main', line: 13}),
    0,
  );
});

test('Batch 5 native parity: syscom RETURN_SEL/RETURN_MENU/GAME_END/CONFIG/init_flag, replay_koe, quick append/savepoint meta, wipe60 softness & qsave/qload QUICK_SAVE.CNT (disc-096..disc-102)', async () => {
  const voiceStarts = [];
  const wipeSpecs = [];
  const config = new Map([
    ['SYSCOMMENU.RETURN_SEL', '0, 1, "Return Sel"'],
    ['SYSCOMMENU.RETURN_MENU', '1, 0, "Return Menu"'],
    ['SYSCOMMENU.GAME_END', '1, 1, "Game End"'],
    ['SYSCOMMENU.CONFIG', '1, 0, "Config"'],
    ['SYSCOMMENU.LOCAL_EXTRA_SWITCH.000', '1, 1, 0, "Sw0"'],
    ['SYSCOMMENU.LOCAL_EXTRA_MODE.000', '1, 1, 2, "Mode0"'],
    ['CONFIG_SCENE', '"__sys_menu_config"'],
    ['SAVE.CNT', '10'],
    ['QUICK_SAVE.CNT', '0'],
  ]);
  const player = makeMockPlayer({
    game: {
      gameId: 'batch5-test',
      appendDir: 'app_dir',
      appendName: 'app_name',
      config,
      pack: {sceneNames: ['main'], commandNames: [], commandScenes: []},
    },
    audio: {
      voiceStart: (...args) => voiceStarts.push(args),
      stop: () => {},
    },
    voiceSpeedSwitches: [false, false, true],
    voiceSpeedRate: 150,
    voiceMode: 1, // muted: messageVoice must STILL record lastKoeNo/lastKoeChar (0x659930)
    runWipeCommand: async (_dur, spec) => {
      wipeSpecs.push(spec);
    },
  });
  const sys = (member, ...args) =>
    player.command({path: [63, member], args, named: [], scene: 'main', line: 1});
  const btn = {id: 0, state: 0};

  // disc-096: RETURN_SEL reads Gameexe SYSCOMMENU.RETURN_SEL and requires selectionSaves.length > 0
  assert.equal(await sys(231), 1, 'RETURN_SEL enable from Gameexe');
  assert.equal(await sys(233), 0, 'RETURN_SEL exist from Gameexe');
  player.selectionSaves.push({version: 1});
  assert.equal(await sys(234), 0, 'RETURN_SEL unavailable when exist=0');
  assert.equal(player.frameActionState({...btn, type: 'return_sel'}, false), 'disabled');
  await sys(232, 1);
  assert.equal(await sys(234), 1);
  assert.equal(player.frameActionState({...btn, type: 'return_sel'}, false), 'enabled');

  // disc-097: RETURN_MENU unified into syscomMenus & reset by syscom 5
  assert.equal(await sys(238), 0, 'RETURN_MENU enable defaults from Gameexe');
  assert.equal(await sys(240), 1, 'RETURN_MENU exist defaults from Gameexe');
  assert.equal(await sys(241), 0);
  await sys(237, 1);
  assert.equal(await sys(241), 1);

  // disc-098: GAME_END (244..248) & CONFIG frame button checks SYSCOMMENU.CONFIG
  assert.equal(await sys(245), 1);
  assert.equal(await sys(247), 1);
  assert.equal(await sys(248), 1);
  await sys(244, 0);
  assert.equal(await sys(245), 0);
  assert.equal(await sys(248), 0);
  await sys(244, 1);
  await sys(246, 0);
  assert.equal(await sys(247), 0);
  assert.equal(await sys(248), 0);
  assert.equal(
    player.frameActionState({...btn, type: 'config'}, false),
    'disabled',
    'CONFIG disabled by SYSCOMMENU.CONFIG=1,0',
  );
  config.set('SYSCOMMENU.CONFIG', '1, 1, "Config"');
  await sys(5);
  assert.equal(player.frameActionState({...btn, type: 'config'}, false), 'enabled');

  // disc-099: syscom 5 resets readSkip, autoSkip, hideMwnd, all syscomMenus, and localExtra switches/modes
  player.readSkipEnabled = true;
  player.autoSkipEnabled = true;
  player.userMessageHidden = true;
  await sys(232, 1);
  await sys(237, 1);
  await sys(244, 0);
  await sys(300, 0, 1); // local_extra_switch[0] = 1 (Gameexe default 0)
  await sys(302, 0, 0); // local_extra_switch enable = 0 (Gameexe default 1)
  await sys(23, 0, 5); // local_extra_mode[0] = 5 (Gameexe default 2)
  assert.equal(await sys(301, 0), 1);
  assert.equal(await sys(303, 0), 0);
  assert.equal(await sys(57, 0), 5);
  await sys(5);
  assert.equal(player.readSkipEnabled, false, 'syscom 5 clears readSkipEnabled');
  assert.equal(player.autoSkipEnabled, false, 'syscom 5 clears autoSkipEnabled');
  assert.equal(player.userMessageHidden, false, 'syscom 5 clears userMessageHidden');
  assert.equal(await sys(233), 0, 'syscom 5 restores RETURN_SEL exist from Gameexe');
  assert.equal(await sys(238), 0, 'syscom 5 restores RETURN_MENU enable from Gameexe');
  assert.equal(await sys(245), 1, 'syscom 5 restores GAME_END enable from Gameexe');
  assert.equal(await sys(301, 0), 0, 'syscom 5 restores local_extra_switch value');
  assert.equal(await sys(303, 0), 1, 'syscom 5 restores local_extra_switch enable');
  assert.equal(await sys(57, 0), 2, 'syscom 5 restores local_extra_mode value');

  // disc-100: replay_koe (288/289/291/292/293), messageVoice recording even when muted, clearMessageWaitState reset, koe_play frame button
  assert.equal(await sys(289), -1);
  assert.equal(await sys(291), -1);
  assert.equal(await sys(292), 0);
  assert.equal(player.frameActionState({...btn, type: 'koe_play'}, false), 'disabled');
  await player.command({path: [18], args: [1203, 7], named: [], scene: 'main', line: 2});
  assert.equal(voiceStarts.length, 0, 'muted voiceMode=1 skips immediate playback');
  assert.equal(await sys(289), 1203, 'lastKoeNo recorded even when muted (0x659930)');
  assert.equal(await sys(291), 7, 'lastKoeChar recorded even when muted');
  assert.equal(await sys(292), 1);
  assert.equal(player.frameActionState({...btn, type: 'koe_play'}, false), 'enabled');
  await sys(288);
  assert.equal(voiceStarts.length, 1);
  assert.deepEqual(
    voiceStarts[0],
    [1203, 'voice', 7, undefined, 1.5],
    'replay_koe uses voiceSpeedSwitches[2]',
  );
  await sys(293);
  assert.equal(await sys(289), -1);
  assert.equal(await sys(291), -1);
  assert.equal(await sys(292), 0);
  assert.equal(player.frameActionState({...btn, type: 'koe_play'}, false), 'disabled');
  await player.command({path: [18], args: [500], named: [], scene: 'main', line: 3});
  assert.equal(await sys(289), 500);
  assert.equal(await sys(291), -1);
  player.clearMessageWaitState(0);
  assert.equal(await sys(289), -1, 'clearMessageWaitState clears lastKoeNo (0x5542e0)');

  // disc-101: syscom 322/323 (quick save append_dir/name) & 294/295 (current save-point title/message)
  player.game.config.set('QUICK_SAVE.CNT', '1');
  assert.equal(await sys(322, 0), '', 'missing quick save returns empty append_dir');
  assert.equal(await sys(323, 0), '', 'missing quick save returns empty append_name');
  player.quickSaves.set(0, {version: 1, appendDir: 'qdir', appendName: 'qname'});
  assert.equal(await sys(322, 0), 'qdir');
  assert.equal(await sys(323, 0), 'qname');
  player.savePoint = {
    version: 1,
    title: 'Chapter 1',
    message: {text: [{text: 'Hello\n'}, {text: 'World'}]},
  };
  assert.equal(await sys(294), 'Chapter 1');
  assert.equal(await sys(295), 'HelloWorld');
  player.game.config.set('QUICK_SAVE.CNT', '0');

  // disc-102: wipe mode 60 negative softness -> 0 (0x61c210) & qsave/qload honor QUICK_SAVE.CNT > 0 (0x602670)
  await player.command({
    path: [7],
    args: [60, 300, 0, [-3, 1, 0]],
    named: [],
    scene: 'main',
    line: 4,
  });
  assert.equal(wipeSpecs.length, 1);
  assert.equal(wipeSpecs[0].softness, 0, 'negative wipe60 softness maps to 0 (sharp edge)');
  assert.equal(
    player.frameActionState({...btn, type: 'qsave'}, false),
    'disabled',
    'qsave disabled when QUICK_SAVE.CNT=0',
  );
  assert.equal(
    player.frameActionState({...btn, type: 'qload'}, false),
    'disabled',
    'qload disabled when QUICK_SAVE.CNT=0',
  );
  config.set('QUICK_SAVE.CNT', '5');
  assert.equal(player.frameActionState({...btn, type: 'qsave'}, false), 'enabled');
  assert.equal(player.frameActionState({...btn, type: 'qload'}, false), 'enabled');

  // #47: syscom 285 font-name existence (handler 0x56d389, search 0x53df10):
  // exact case-sensitive match against the registered font list.
  player.display.fontChoices = [{name: 'FontA'}, {name: 'ＭＳ 明朝'}];
  assert.equal(await sys(285, 'FontA'), 1);
  assert.equal(await sys(285, 'ＭＳ 明朝'), 1);
  assert.equal(await sys(285, 'fonta'), 0, 'case-sensitive');
  assert.equal(await sys(285, 'Nope'), 0);
  assert.equal(await sys(285, ''), 0);

  // #68: script 64.18 is_skipping leaf 0x62f000 chain — history-open gate
  // first, then ctrl-disable, skip, skip-disable, trigger, raw read-skip byte.
  const isSkipping = async (overrides) => {
    Object.assign(player, {
      historyOpen: false,
      skipAllowed: true,
      skip: false,
      systemSkipDisabled: false,
      skipTriggerFired: false,
      readSkipEnabled: false,
      ...overrides,
    });
    return player.command({path: [64, 18], args: [], named: [], scene: 'main', line: 6});
  };
  assert.equal(await isSkipping({readSkipEnabled: true}), 1, 'read-skip byte fallback');
  assert.equal(
    await isSkipping({historyOpen: true, skipTriggerFired: true}),
    0,
    'history-open gate wins',
  );
  assert.equal(
    await isSkipping({skipAllowed: false, readSkipEnabled: true}),
    0,
    'ctrl-disable gate',
  );
  assert.equal(await isSkipping({skip: true}), 1, 'skip active');
  assert.equal(
    await isSkipping({systemSkipDisabled: true, skipTriggerFired: true}),
    0,
    'skip-disable gate',
  );
  assert.equal(await isSkipping({skipTriggerFired: true}), 1, 'trigger fired');
  assert.equal(await isSkipping({}), 0, 'all clear');

  // #97: newest-save scans bound by SAVE.CNT (overall 0x6b2630 / ranged
  // 0x65d040) and break time ties by UTF-16 title (compare 0x65c760:
  // candidate accepted iff (time,title) >= best, exact tie -> later slot).
  player.game.config.set('SAVE.CNT', '10');
  player.saves = new Map([
    [3, {timestamp: 100, title: 'b'}],
    [15, {timestamp: 200, title: 'z'}],
  ]);
  assert.equal(await sys(79), 3, 'overall scan stops at SAVE.CNT');
  assert.equal(await sys(79, 0, 20), 3, 'ranged scan skips slot >= CNT');
  assert.equal(await sys(79, 0, 0), -1, 'ranged count<=0 -> -1');
  player.game.config.set('SAVE.CNT', '20');
  assert.equal(await sys(79), 15, 'newest in range wins');
  player.saves = new Map([
    [5, {timestamp: 100, title: 'A'}],
    [2, {timestamp: 100, title: 'B'}],
  ]);
  assert.equal(
    await sys(79),
    2,
    'time tie: larger title at earlier slot wins over insertion order',
  );
  player.saves = new Map([
    [2, {timestamp: 100, title: 'B'}],
    [5, {timestamp: 100, title: 'A'}],
  ]);
  assert.equal(await sys(79), 2, 'time tie: smaller-title candidate rejected');
  player.saves = new Map([
    [2, {timestamp: 100, title: 'A'}],
    [5, {timestamp: 100, title: 'A'}],
  ]);
  assert.equal(await sys(79), 5, 'exact tie accepts later slot');

  // #101: stage worlds — member 8 alloc/free + receiver 0x56e560 fields.
  const wcmd = (path, ...args) => player.command({path, args, named: [], scene: 'main', line: 20});
  assert.equal(await wcmd([38, 8, 1]), 0, 'alloc first world returns 0-based index 0');
  assert.equal(await wcmd([38, 8, 1]), 1, 'alloc second world returns 0-based index 1');
  assert.equal(player.property([38, 8, -1, 0, 2]), -1000, 'reset default member2');
  assert.equal(player.property([38, 8, -1, 0, 7]), 1, 'reset default member7');
  player.property([38, 8, -1, 0, 17], 300);
  assert.equal(player.property([38, 8, -1, 0, 17]), 255, 'member17 clamps [0,255]');
  player.property([38, 8, -1, 0, 17], -5);
  assert.equal(player.property([38, 8, -1, 0, 17]), 0, 'member17 clamps negative to 0');
  player.property([38, 8, -1, 0, 0], -12345);
  assert.equal(player.property([38, 8, -1, 0, 0]), -12345, 'raw dword round-trips unclamped');
  await wcmd([38, 8, -1, 0, 15]);
  assert.equal(player.property([38, 8, -1, 0, 0]), 0, 'member15 resets raw0');
  assert.equal(player.property([38, 8, -1, 0, 17]), 0, 'member15 resets clamped field');
  player.property([38, 8, -1, 1, 28], 999);
  assert.equal(player.property([38, 8, -1, 1, 28]), 1, 'bool field normalized via setne');
  await wcmd([38, 8, -1, 0, 11], 0, 0, 0);
  await wcmd([38, 8, -1, 0, 9], 100, 900, 0);
  assert.equal(
    player.property([38, 8, -1, 0, 0]),
    -99,
    'Ax = Bx - sin(a1)*d*cos(a2), const C<pi/180',
  );
  assert.equal(player.property([38, 8, -1, 0, 1]), 0, 'Ay = By + sin(a2)*d');
  assert.ok(player.property([38, 8, -1, 0, 2]) === 0, 'Az = Bz - cos(a1)*d*cos(a2) truncates to 0');
  assert.equal(await wcmd([38, 8, 2]), 0, 'free last world');
  assert.equal(player.property([38, 8, -1, 1, 0]), 0, 'freed world OOB reads 0');
  // #105: world intevents survive checkpoint capture/restore (elapsed-rebased).
  await wcmd([38, 8, -1, 0, 15]);
  await wcmd([38, 8, -1, 0, 18, 0], 500, 1000, 0, 0);
  player.root ??= {dataset: {}};
  player.audio.bgmCheckpoint ??= () => undefined;
  player.audio.pcmCheckpoint ??= () => [];
  player.audio.channelLevel ??= () => 255;
  player.audio.resetPlayback = () => {};
  player.audio.setScriptBgmFade = () => {};
  player.audio.setChannelLevel = () => {};
  player.audio.restoreBgm = async () => {};
  player.audio.restorePcm = async () => {};
  player.display.saveGans = () => [];
  player.display.saveMovieEffects = () => [];
  player.display.saveRectangleEffects = () => [];
  player.display.sceneCovered ??= false;
  player.display.restoreMessage = () => {};
  player.display.saveObjectMasks = () => [];
  player.vm ??= {};
  player.vm.checkpoint ??= () => ({frames: []});
  player.display.syncObjectButtonGroups = () => {};
  player.display.setScenePaused = () => {};
  player.display.setMessageDisplayed = () => {};
  player.display.clearEdits = () => {};
  player.display.clearPreloadedMovie = () => {};
  player.display.clearMessageFilterFiles = () => {};
  player.display.clearMessageFrameFiles = () => {};
  player.display.offsetMessageButton = () => {};
  player.display.restoreObjectMasks = () => {};
  player.display.setMessageFilterFile = () => {};
  player.display.setMessageFrameFile = () => {};
  player.display.setObjectMaskEvent = () => {};
  player.display.setScreenEffect = () => {};
  player.display.finishWipe = () => {};
  player.display.endEffect = () => {};
  player.castCostumes ??= [];
  player.objects ??= [new Map(), new Map()];
  player.messageObjects ??= new Map();
  player.messageFaces ??= new Map();
  player.messageObjectsDirty = false;
  player.display.showMessageObjects = async () => {};
  player.display.showMessageFaces = async () => {};
  player.game.pack ??= {};
  player.game.pack.propertyNames ??= [];
  player.display.showCast = async () => {};
  player.display.loadStageEffects = async () => {};
  player.display.stage ??= {};
  player.display.stage.style ??= {};
  player.stageProperties ??= new Map();
  player.display.saveMessage ??= () => ({});
  for (const field of [
    'backButtonGroups',
    'currentCast',
    'currentCastCostumes',
    'disabledMessageButtons',
    'localExtraModeEnable',
    'localExtraModeExist',
    'localExtraModeValues',
    'localExtraSwitchEnable',
    'localExtraSwitchExist',
    'localExtraSwitches',
    'messageButtonOffsets',
    'messageCloseAnimations',
    'messageFilterFiles',
    'messageFrameFiles',
    'messageOpenAnimations',
    'mwndWindowOverrides',
  ])
    player[field] ??= field.includes('Cast')
      ? []
      : field === 'disabledMessageButtons' || field === 'backButtonGroups'
        ? new Set()
        : new Map();
  player.maskEvents ??= new Map();
  player.excallFlags ??= new Map();
  player.pcmEvents ??= new Map();
  player.stageEffects ??= new Map();
  const snap = player.captureSave(false, false);
  const savedWorld = snap.worlds.find(([p]) => p === 38)[1][0];
  assert.equal(savedWorld.intEvents?.length, 1, 'world intevent serialized');
  assert.equal(savedWorld.intEvents[0][1].target, 500);
  player.worldsByPage.clear();
  await player.restoreSave(snap);
  assert.equal(player.worldsByPage.get(38).length, 1, 'worlds restored');
  assert.equal(player.worldsByPage.get(38)[0].intEvents.size, 1, 'world intevent restored');
  const resumed = player.property([38, 8, -1, 0, 0]);
  assert.ok(resumed >= 0 && resumed < 500, 'world value resumes from rebased event');
  // #108: 63.11/12 global toggle never clears per-button disables;
  // per-button forms are signed-bounds-checked (0x56a10f/0x56a162).
  await sys(12, 2);
  assert.equal(player.disabledMessageButtons.has(2), true);
  await sys(11);
  assert.equal(player.messageButtonsEnabled, true);
  assert.equal(
    player.disabledMessageButtons.has(2),
    true,
    'global enable keeps per-button disables',
  );
  await sys(12);
  assert.equal(player.messageButtonsEnabled, false);
  await sys(11, -1);
  assert.equal(player.messageButtonsEnabled, false, 'per-button form does not toggle global');
  await sys(12, -1);
  await sys(12, 999);
  assert.equal(player.disabledMessageButtons.has(-1), false);
  assert.equal(player.disabledMessageButtons.has(999), false);
  await sys(11, 2);
  assert.equal(player.disabledMessageButtons.has(2), false, 'per-button enable deletes');
  // #113: msgbk leaf guards — empty add_msg/add_namae create nothing,
  // negative add_koe is a no-op, al>=2 add_koe pushes (0,-1), insert_msg
  // fills the current unoccupied slot (0x680d40 occupancy).
  const mb = (member, ...args) =>
    player.command({path: [145, member], args, named: [], scene: 's', line: 30});
  player.backlog = [];
  player.historyPoints ??= new Map();
  await mb(5, 'Alice');
  await mb(5, '');
  assert.equal(player.backlog.at(-1).name, 'Alice', 'empty add_namae clobbers nothing');
  await mb(4, -5);
  assert.equal(player.backlog.at(-1).voices.length, 0, 'negative add_koe is no-op');
  await mb(4, 500, 7, 9);
  assert.deepEqual(
    player.backlog.at(-1).voices.at(-1),
    {id: 0, character: -1},
    'al>=2 form drops positionals',
  );
  await mb(5, 'Bob');
  await mb(1, 'hi');
  assert.equal(player.backlog.length, 1, 'insert_msg fills the name-only slot');
  assert.equal(player.backlog.at(-1).name, 'Bob');
  assert.equal(
    player.backlog
      .at(-1)
      .text.map((f) => f.text)
      .join(''),
    'hi',
  );
  await mb(3, '');
  assert.equal(
    player.backlog
      .at(-1)
      .text.map((f) => f.text)
      .join(''),
    'hi',
    'empty add_msg creates nothing',
  );
  // #114: quick getters form absolute slots (rel + SAVE.CNT) and resolve
  // through the unified bound (0x65d000/0x65cf60 shape).
  player.game.config.set('SAVE.CNT', '10');
  player.game.config.set('QUICK_SAVE.CNT', '3');
  player.game.config.set('END_SAVE.CNT', '1');
  player.saves = new Map([
    [9, {timestamp: Date.UTC(2020, 5, 15, 12), title: 'R9', appendDir: 'rd', appendName: 'rn'}],
  ]);
  player.quickSaves = new Map();
  player.endSaves = new Map([
    [0, {timestamp: Date.UTC(2021, 5, 15, 12), title: 'E0', appendDir: 'ed', appendName: 'en'}],
  ]);
  const q = async (m, a) =>
    player.command({path: [63, m], args: [a], named: [], scene: 'main', line: 31});
  assert.equal(await q(169, -1), 1, 'abs 9 exists via quick getter');
  assert.equal(await q(171, -1), 2020, 'abs 9 year via quick getter');
  assert.equal(await q(179, 3), 'E0', 'rel 3 -> abs 13 = end slot 0 title');
  assert.equal(await q(322, -1), 'rd', 'abs 9 append_dir');
  assert.equal(await q(323, 3), 'en', 'rel 3 -> end slot 0 append_name');
  assert.equal(await q(169, 99), 0, 'abs beyond total -> 0');
  // #119: MOUSE_CURSOR table parsed; script-no bounded at use in the
  // updater (0x68cf29: js / CNT jle -> IDC_ARROW load at 0x68cf7a).
  player.game.config.set('MOUSE_CURSOR.CNT', '2');
  player.game.config.set('MOUSE_CURSOR.DEFAULT', '1');
  player.game.config.set('MOUSE_CURSOR.0', '"a.cur"');
  player.game.config.set('MOUSE_CURSOR.1', '"b.cur"');
  player.game.files ??= new Map();
  player.game.files.set('dat/a.cur', {
    size: 10,
    read: async () => Uint8Array.of(0, 0, 2, 0, 1, 0, 3, 0, 4, 0),
  });
  player.game.files.set('dat/b.cur', {
    size: 10,
    read: async () => Uint8Array.of(0, 0, 2, 0, 1, 0, 5, 0, 6, 0),
  });
  player.display.stage = {style: {}};
  player.mouseCursorNo = 0;
  player.updateMouseCursor();
  await new Promise((r) => setTimeout(r, 0));
  assert.match(player.display.stage.style.cursor, /^url\(blob:/);
  assert.match(player.display.stage.style.cursor, / 3 4, auto$/, 'hotspot from .cur header');
  player.mouseCursorNo = 99;
  player.updateMouseCursor();
  await new Promise((r) => setTimeout(r, 0));
  // Raw x86 (anemoi SiglusEngine.exe 0x68cf31 js / 0x68cf39 jle -> 0x68cf7a
  // IDC_ARROW): an out-of-range script cursor number loads the system
  // arrow, not the MOUSE_CURSOR.DEFAULT entry.
  assert.equal(player.display.stage.style.cursor, '', 'out-of-range loads IDC_ARROW at 0x68cf7a');
  // #134: timed hide after idle (main onoff + hide_time), shown on move.
  player.game.config.set('CONFIG.MOUSE_CURSOR_HIDE_ONOFF', '1');
  player.game.config.set('CONFIG.MOUSE_CURSOR_HIDE_TIME', '1000');
  player.mouseCursorHideEnabled = undefined;
  player.mouseCursorHideTime = undefined;
  player.scriptMouseCursorHideOnoff = -1;
  player.scriptMouseCursorHideTime = -1;
  player.mouseCursorLastMoveAt = performance.now() - 2000;
  player.mouseCursorLastPointer = undefined;
  player.updateMouseCursor();
  assert.equal(player.display.stage.style.cursor, 'none', 'idle past hide_time hides cursor');
  player.mouseCursorLastMoveAt = performance.now();
  player.mouseCursorNo = 0; // back in range: the updater shows the selected entry again
  player.updateMouseCursor();
  await new Promise((r) => setTimeout(r, 0));
  assert.match(player.display.stage.style.cursor, /^url\(blob:/, 'recent move shows cursor again');
  // #122: stage member 5 is btnselitem_list, separate from world_list (8).
  player.cgTable ??= new Map();
  player.cgFlags ??= new Map();
  assert.equal(await wcmd([38, 5, 1], 2), 0, 'btnsel resize to 2');
  assert.equal(player.btnSelItemsByPage.get(38).length, 2);
  await wcmd([38, 5, -1, 1, 0, -1, 3, 38], 'spr', 1, 10, 20);
  assert.equal(await wcmd([38, 5, -1, 1, 0, -1, 3, 62]), 'spr', 'object in btnselitem 1');
  assert.equal(player.object([38, 2, -1, 3]), undefined, 'not in main stage page');
  assert.equal(player.worldsByPage.get(38).length, 1, 'worlds untouched by member 5');
  assert.equal(await wcmd([38, 5, -1, 9, 0, -1, 3, 62]), '', 'missing item reads empty');
  assert.equal(await wcmd([38, 5, 2]), 0, 'btnsel clear-all');
  assert.equal(player.btnSelItemsByPage.get(38).length, 0);
});

test('Batch 6 native parity & Stage 3 burn-down: unified sound_volume/volumeType, multi-group CHRKOE, VOLUME_*_ONOFF, object init_param/create/y_rep/container/clip_use & top unexercised paths (disc-103..disc-108)', async () => {
  // disc-103, disc-104, disc-105: SiglusAudio unified sound_volume[0..4], volumeType routing, multi-group CHRKOE, CONFIG.VOLUME.*_ONOFF, se.play_by_koe_no SE mix
  const audioConfig = new Map([
    ['CONFIG.VOLUME.ALL', '200'],
    ['CONFIG.VOLUME.BGM', '150'],
    ['CONFIG.VOLUME.KOE', '180'],
    ['CONFIG.VOLUME.PCM', '120'],
    ['CONFIG.VOLUME.SE', '100'],
    ['CONFIG.VOLUME.MOV', '90'],
    ['CONFIG.VOLUME.PCM_ONOFF', '0'],
    ['CHRKOE.CNT', '8'],
    ['CHRKOE.000', '"Heroine", 1, "h", 1, 200, (10, 11)'],
    ['CHRKOE.001', '"GroupAll", 1, "a", 1, 128, (10, 20)'],
    ['CHRKOE.002', '"Muted", 1, "m", 0, 255, (20)'],
  ]);
  const audio = Object.assign(Object.create(SiglusAudio.prototype), {
    config: audioConfig,
    levels: new Map(),
    disabled: new Set(['PCM']),
    soundLevels: new Map(),
    soundDisabled: new Set(),
    channelLevels: new Map(),
    playing: new Map(),
    pendingPlayback: new Map(),
    pendingPromises: new Map(),
    fading: new Map(),
    fadeEnds: new Map(),
    volumeFadeEnds: new Map(),
    characterGroupCount: 8,
    characterDefaults: new Map([
      [0, {enabled: true, level: 200}],
      [1, {enabled: true, level: 128}],
      [2, {enabled: false, level: 255}],
    ]),
    characterLevels: new Map(),
    characterSwitches: new Map(),
    voiceGroups: new Map([
      [10, [0, 1]],
      [11, [0]],
      [20, [1, 2]],
    ]),
    voiceDuck: 0.5,
    voiceDuckingActive: false,
    updateGains() {},
    saveMix() {},
  });

  // disc-103: soundLevel/setSoundLevel/soundEnabled/setSoundEnabled 0..4 alias BGM/KOE/PCM/SE/MOV
  assert.equal(audio.soundLevel(0), 150);
  assert.equal(audio.soundLevel(1), 180);
  assert.equal(audio.soundLevel(2), 120);
  assert.equal(audio.soundLevel(3), 100);
  assert.equal(audio.soundLevel(4), 90);
  assert.equal(audio.soundEnabled(2), false, 'PCM_ONOFF=0 reflected in soundEnabled(2)');
  audio.setSoundLevel(2, 210);
  assert.equal(audio.level('PCM'), 210, 'setSoundLevel(2) updates PCM level');
  audio.setSoundLevel(2, undefined); // syscom 278 writes 255 (0x56c522)
  assert.equal(audio.level('PCM'), 255);
  audio.setLevel('PCM', undefined); // syscom 30 restores Gameexe CONFIG.VOLUME.PCM (0x56c4c6)
  assert.equal(audio.level('PCM'), 120);

  // disc-105: setEnabled(kind, undefined) restores CONFIG.VOLUME.<kind>_ONOFF
  audio.setEnabled('PCM', true);
  assert.equal(audio.enabled('PCM'), true);
  assert.equal(audio.soundEnabled(2), true);
  audio.setEnabled('PCM', undefined);
  assert.equal(audio.enabled('PCM'), false, 'init_pcm_onoff restores CONFIG.VOLUME.PCM_ONOFF=0');
  audio.setSoundEnabled(2, true);
  assert.equal(audio.enabled('PCM'), true);

  // disc-103: playbackVolume volumeType dispatch (-1=ALL only, 0..4=BGM..MOV, 5..15=255, 16..31=ALL*sound_volume[t])
  const vAllOnly = audio.playbackVolume('pcm0', 'PCM', undefined, -1, false);
  const vBgm = audio.playbackVolume('pcm0', 'PCM', undefined, 0, false);
  const vMid = audio.playbackVolume('pcm0', 'PCM', undefined, 7, false);
  audio.setSoundLevel(20, 64);
  const vCustom = audio.playbackVolume('pcm0', 'PCM', undefined, 20, false);
  assert.ok(vAllOnly > vBgm, 'volumeType=-1 uses ALL only (> ALL*BGM)');
  assert.ok(vMid > vAllOnly, 'volumeType 5..15 ignores ALL and uses 255 (0x681df8)');
  assert.ok(vCustom > 0 && vCustom < vBgm, 'volumeType 16..31 uses ALL * sound_volume[t]');
  audio.setSoundEnabled(20, false);
  assert.equal(audio.playbackVolume('pcm0', 'PCM', undefined, 20, false), 0);

  // #91: mix slots are pre-multiplied by ALL at refresh (0x682070) and
  // branch bytes +0xed/+0xee gate duck stages ([mgr+0x140]/[mgr+0x150]),
  // not an ALL stage — the Wave-3 #60 ALL-gate asserts are superseded.
  assert.equal(
    audio.volumeLevel255('PCM', undefined, 0, false, true),
    117,
    'vt0 premultiplied slot trunc255(200*150)',
  );
  assert.equal(
    audio.volumeLevel255('PCM', undefined, 0, false, false),
    117,
    'named(4) no longer gates ALL',
  );
  assert.equal(
    audio.volumeLevel255('PCM', undefined, 7, false, false),
    255,
    'vt5..15 dispatch 255',
  );
  assert.equal(
    audio.volumeLevel255('PCM', undefined, 7, false, true),
    255,
    'duck gates idle while not ducking',
  );

  // disc-104: multi-group CHRKOE accumulates with trunc(vol*g/255) and mutes if any group disabled
  const vChara11 = audio.playbackVolume(
    'voice',
    'KOE',
    audio.voiceGroups.get(11),
    undefined,
    false,
  );
  const vCharaGroup1 = audio.playbackVolume('voice', 'KOE', [1], undefined, false);
  const vChara10 = audio.playbackVolume(
    'voice',
    'KOE',
    audio.voiceGroups.get(10),
    undefined,
    false,
  );
  const vChara20 = audio.playbackVolume(
    'voice',
    'KOE',
    audio.voiceGroups.get(20),
    undefined,
    false,
  );
  assert.ok(
    vChara10 > 0 && vChara10 < vChara11 && vChara10 < vCharaGroup1,
    'multi-group chara 10 multiplies groups 0 & 1',
  );
  assert.equal(
    audio.characterFactor(audio.voiceGroups.get(10)),
    Math.trunc((200 * 128) / 255) / 255,
  );
  assert.equal(vChara20, 0, 'chara 20 muted because group 2 is disabled');

  // disc-103: se.play_by_koe_no (channel='se') starts with kind='SE', not 'KOE'
  const startedKinds = [];
  const seAudio = Object.assign(Object.create(SiglusAudio.prototype), {
    closed: false,
    context: {currentTime: 0},
    nextSeVoice: 0,
    pendingPlayback: new Map(),
    pendingPromises: new Map(),
    playing: new Map(),
    fadeEnds: new Map(),
    voiceGroups: new Map(),
    voiceBuffer: async () => ({duration: 0.25}),
    start: (_ch, _buf, kind) => startedKinds.push(kind),
  });
  await seAudio.voice(100, 'se');
  assert.deepEqual(startedKinds, ['SE'], 'se.play_by_koe_no must play on SE mix kind');

  // disc-106, disc-107, disc-108 & Stage 3 top unexercised paths
  let filterCalls = [];
  let dirtyCount = 0;
  const player = makeMockPlayer({
    excallAllocated: true,
    quickSaves: new Map([[0, {version: 1, title: 'Q0'}]]),
    writeSlot: async (slots, idx, save) => {
      slots.set(idx, save);
    },
    markObjectsDirty() {
      dirtyCount++;
    },
    recordCgSeen() {},
    audio,
  });
  player.display.setMessageFilterFile = async (idx, file) => filterCalls.push([idx, file]);
  const cmd = (path, ...args) => player.command({path, args, named: [], scene: 'main', line: 1});

  // #60: pcmch play named semantics — named(3) volumeType clamps to default 2 outside
  // [-1,31] (0x564551/0x5645b7/0x5645ee); named(4)/named(5) split into ALL/duck gates.
  const pcmStarts = [];
  const realPcmStart = audio.pcmStart;
  audio.pcmStart = (channel, source) => pcmStarts.push(source);
  await player.command({path: [44, -1, 3, 0], args: ['f', 32], named: [3], scene: 'main', line: 1});
  assert.equal(pcmStarts.at(-1).volumeType, 2, 'named(3)=32 -> volumeType 2');
  assert.equal(pcmStarts.at(-1).applyAllVolume, false, 'named(4) absent -> ALL gate off');
  assert.equal(pcmStarts.at(-1).bgmFadeTarget, false, 'named(5) absent -> duck gate off');
  await player.command({
    path: [44, -1, 3, 0],
    args: ['f', 1, 1],
    named: [4, 5],
    scene: 'main',
    line: 1,
  });
  assert.equal(pcmStarts.at(-1).applyAllVolume, true, 'named(4)=1 -> ALL gate on');
  assert.equal(pcmStarts.at(-1).bgmFadeTarget, true, 'named(5)=1 -> duck gate on');
  audio.pcmStart = realPcmStart;

  // disc-106: object.init_param resets renderFlags (+0x9d8); object.create* clears stale frameActions
  await cmd([38, 2, -1, 1, 38], 'bg01', 1, 0, 0, 0);
  await cmd([38, 2, -1, 1, 162], 1); // named(0)=1 -> use command with named=[0]
  await player.command({path: [38, 2, -1, 1, 162], args: [1], named: [0], scene: 'main', line: 1});
  assert.equal(player.objects[0].get(1).renderFlags, 1);
  player.frameActions.set('38.2.-1.1.114', {
    path: [38, 2, -1, 1, 114],
    scene: 'main',
    command: 'cb',
    args: [],
    real: false,
    counter: 0,
  });
  await cmd([38, 2, -1, 1, 37]); // init_param
  assert.equal(player.objects[0].get(1).renderFlags, undefined, 'init_param resets renderFlags');
  assert.equal(player.frameActions.has('38.2.-1.1.114'), false, 'init_param clears frameActions');

  player.frameActions.set('38.2.-1.1.114', {
    path: [38, 2, -1, 1, 114],
    scene: 'main',
    command: 'cb',
    args: [],
    real: false,
    counter: 0,
  });
  await cmd([38, 2, -1, 1, 39], 'hello', 1, 0, 0); // create_string clears stale frameActions
  assert.equal(
    player.frameActions.has('38.2.-1.1.114'),
    false,
    'create_string clears stale frameActions',
  );

  // disc-108: object.create(38) with empty filename clears slot without throwing
  player.frameActions.set('38.2.-1.1.114', {
    path: [38, 2, -1, 1, 114],
    scene: 'main',
    command: 'cb',
    args: [],
    real: false,
    counter: 0,
  });
  assert.equal(await cmd([38, 2, -1, 1, 38], ''), 0);
  assert.equal(player.objects[0].has(1), false, 'create("") deletes slot');
  assert.equal(player.frameActions.has('38.2.-1.1.114'), false, 'create("") clears frameActions');

  // disc-107: container-slot set_clip(160) normalizes clip_use to 0|1, property 18 normalizes, y_rep(63) marks dirty & clear defaults end
  assert.equal(await cmd([38, 2, -1, 5, 160], -3, 10, 20, 100, 200), 0);
  assert.deepEqual(
    player.objects[0].get(5).clip,
    [1, 10, 20, 100, 200],
    'set_clip on uncreated container materializes & normalizes clip_use',
  );
  assert.equal(player.property([38, 2, -1, 5, 18], -7), 1, 'property 18 normalizes non-zero to 1');
  dirtyCount = 0;
  await cmd([38, 2, -1, 5, 63, 2], 3); // y_rep.resize(3)
  assert.ok(dirtyCount > 0, 'y_rep (63) must mark objects dirty');
  await cmd([38, 2, -1, 5, 63, 8], 0); // 1-arg clear defaults end to length-1
  assert.deepEqual(player.objects[0].get(5).positionOffsets.y, [0, 0, 0]);

  // Stage 3 high-call unexercised burn-down:
  // cmd:37.6.-1.*.2 (objbtngroup.start on back stage)
  assert.equal(await cmd([37, 6, -1, 0, 2]), 0);
  assert.equal(player.backButtonGroups.has(0), true);
  // cmd:38.3.-1.*.81 (stage.mwnd.set_filter_file)
  assert.equal(await cmd([38, 3, -1, 0, 81], 'flt_bg'), 0);
  assert.deepEqual(filterCalls, [[0, 'flt_bg']]);
  // cmd:65.0.-1.*.2.-1.*.93.-1.*.112.-1.*.0 & 72.0 (excall stage child x_rep_eve.set & tr_eve.set)
  await cmd([65, 0, -1, 1, 2, -1, 2, 93, 4], 2);
  await cmd([65, 0, -1, 1, 2, -1, 2, 93, -1, 0, 112, 1], 2);
  assert.equal(await cmd([65, 0, -1, 1, 2, -1, 2, 93, -1, 0, 112, -1, 0, 0], 40, 100, 0, 0), 0);
  assert.equal(await cmd([65, 0, -1, 1, 2, -1, 2, 93, -1, 0, 72, 0], 128, 100, 0, 0), 0);
  // cmd:63.128 (syscom.copy_quick_save)
  assert.equal(await cmd([63, 128], 0, 1), 1);
  assert.equal(player.quickSaves.get(1)?.title, 'Q0');
  // cmd:38.2.-1.*.75.10 (object.bright_eve.wait_key)
  assert.equal(await cmd([38, 2, -1, 5, 75, 10]), 0);
  // prop:38.2.-1.*.93.-1.*.145 (stage child mask_no)
  await cmd([38, 2, -1, 5, 93, 4], 1);
  assert.equal(player.property([38, 2, -1, 5, 93, -1, 0, 145], 2), 2);
  assert.equal(player.property([38, 2, -1, 5, 93, -1, 0, 145]), 2);
  // cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.35 (doubly-nested excall child init)
  await cmd([65, -1, 1, 1, 2, -1, 2, 93, -1, 0, 93, 4], 1);
  await cmd([65, -1, 1, 1, 2, -1, 2, 93, -1, 0, 93, -1, 0, 39], 'nested', 1, 0, 0);
  assert.equal(await cmd([65, -1, 1, 1, 2, -1, 2, 93, -1, 0, 93, -1, 0, 35]), 0);
});

test('Batch 7 native parity & Stage 3 burn-down: FLAG/CALL_FLAG sizes & strlist/cur_call, CD_RETURN type check, scriptBgmFade, script(64) flags/getters, intEvent trunc/neg-delay/wait cleanup, and top-10 unexercised paths (disc-109..disc-113)', async () => {
  // disc-109: parseSiglusFlagCounts defaults (1000/1000/50) and Gameexe range clamps (0x6963e1..0x69d54d)
  assert.deepEqual(parseSiglusFlagCounts(new Map()), {flag: 1000, globalFlag: 1000, callFlag: 50});
  assert.deepEqual(
    parseSiglusFlagCounts(
      new Map([
        ['FLAG.CNT', '1024'],
        ['GLOBAL_FLAG.CNT', '4000'],
        ['CALL_FLAG.CNT', '8'],
      ]),
    ),
    {flag: 1024, globalFlag: 4000, callFlag: 8},
  );
  assert.deepEqual(
    parseSiglusFlagCounts(
      new Map([
        ['FLAG.CNT', '99999'],
        ['GLOBAL_FLAG.CNT', '-1'],
        ['CALL_FLAG.CNT', '300'],
      ]),
    ),
    {flag: 1000, globalFlag: 1000, callFlag: 50},
  );
  // #20: native %d leaf wraps BEFORE the signed range validator (0x6a2d80):
  // trailing junk ignored, 4294972296 wraps to 5000 and passes [0,10000].
  assert.deepEqual(
    parseSiglusFlagCounts(
      new Map([
        ['FLAG.CNT', '5000abc'],
        ['GLOBAL_FLAG.CNT', '4294972296'],
        ['CALL_FLAG.CNT', '8xyz'],
      ]),
    ),
    {flag: 5000, globalFlag: 5000, callFlag: 8},
  );

  // Build synthetic bytecode exercising disc-109 (A/G/S/M/L/K get_size, bit.get_size, L/K resize/init),
  // disc-110 (CD_RETURN type mismatch + str.mid int32 overflow), and Stage 3 cur_call slots 6/32/34.
  const out = [];
  const pushU8 = (v) => out.push(v & 0xff);
  const pushI32 = (v) => {
    out.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  };
  const emitPushInt = (v) => {
    pushU8(2);
    pushI32(10);
    pushI32(v);
  };
  const emitPushStr = (idx) => {
    pushU8(2);
    pushI32(20);
    pushI32(idx);
  };
  const emitElem = (parts) => {
    pushU8(8);
    for (const p of parts) emitPushInt(p);
  };
  const emitCmd = (pathParts, args = [], retForm = 10) => {
    emitElem(pathParts);
    for (const [form, val] of args) {
      if (form === 20) emitPushStr(val);
      else emitPushInt(val);
    }
    pushU8(48);
    pushI32(0); // overload
    pushI32(args.length);
    for (const [form] of [...args].reverse()) pushI32(form);
    pushI32(0); // named
    pushI32(retForm);
  };
  const emitAssign = (pathParts, val, form = 10) => {
    emitElem(pathParts);
    if (form === 20) emitPushStr(val);
    else emitPushInt(val);
    pushU8(32);
    pushI32(form);
    pushI32(form);
    pushI32(0);
  };
  const emitReadProp = (pathParts) => {
    emitElem(pathParts);
    pushU8(5);
  };
  const emitRecord = (nameIdx, retForm = 10) => {
    // Call host cmd [999] with top-of-stack value? Easier: assign to A[slot]!
    emitElem([25, -1, nameIdx]);
    // swap not available; use direct assign helper below
    void retForm;
  };
  void emitRecord;

  // Declare 35 local properties (slots 0..34), with slot 6 as intlist(11, size=4) -> Stage 3 prop:83.2097152032/2034/2006.-1.*
  for (let i = 0; i < 35; i++) {
    if (i === 6) emitPushInt(4);
    pushU8(7);
    pushI32(i === 6 ? 11 : 10);
    pushI32(i);
  }
  const CALL_PROP = 125 << 24;
  emitAssign([83, CALL_PROP | 32], 321);
  emitAssign([83, CALL_PROP | 34], 654);
  emitAssign([83, CALL_PROP | 6, -1, 2], 777);

  // Store command results into A[0..14]:
  const saveIntCmd = (slot, pathParts, args = []) => {
    emitElem([25, -1, slot]);
    emitCmd(pathParts, args, 10);
    pushU8(32);
    pushI32(10);
    pushI32(10);
    pushI32(0);
  };
  saveIntCmd(0, [25, 9]); // A.get_size -> 1024
  saveIntCmd(1, [31, 9]); // G.get_size -> 4000
  saveIntCmd(2, [25, 3, 9]); // A.bit.get_size -> 1024 * 32 = 32768
  saveIntCmd(3, [34, 4]); // S.get_size -> 1024
  saveIntCmd(4, [35, 4]); // M.get_size -> 4000
  saveIntCmd(5, [83, 0, 9]); // cur_call.L.get_size -> 8
  saveIntCmd(6, [83, 1, 4]); // cur_call.K.get_size -> 8
  // Resize L to 12, K to 15, verify get_size & truncation, then init back to 8
  emitAssign([83, 0, -1, 10], 99);
  emitCmd([83, 0, 2], [[10, 12]], 0);
  saveIntCmd(7, [83, 0, 9]); // 12
  saveIntCmd(8, [83, 0, 3, 9]); // L.bit.get_size -> 12 * 32 = 384
  emitCmd([83, 0, 2], [[10, 5]], 0); // truncate >= 5
  emitElem([25, -1, 9]);
  emitReadProp([83, 0, -1, 10]); // should be 0 after truncation
  pushU8(32);
  pushI32(10);
  pushI32(10);
  pushI32(0);
  emitCmd([83, 0, 10], [], 0); // L.init resets size back to CALL_FLAG.CNT (8)
  saveIntCmd(10, [83, 0, 9]); // 8

  emitCmd([83, 1, 2], [[10, 15]], 0);
  saveIntCmd(11, [83, 1, 4]); // 15
  emitCmd([83, 1, 3], [], 0); // K.init resets size back to 8
  saveIntCmd(12, [83, 1, 4]); // 8

  // Read back Stage 3 local props into A[13..15]
  for (const [slot, propPath] of [
    [13, [83, CALL_PROP | 32]],
    [14, [83, CALL_PROP | 34]],
    [15, [83, CALL_PROP | 6, -1, 2]],
  ]) {
    emitElem([25, -1, slot]);
    emitReadProp(propPath);
    pushU8(32);
    pushI32(10);
    pushI32(10);
    pushI32(0);
  }

  // disc-110: GOSUB (expects int=10) to label 1 which executes RETURN("wrong") -> must yield 0!
  emitElem([25, -1, 16]);
  pushU8(19);
  pushI32(1);
  pushI32(0);
  pushU8(32);
  pushI32(10);
  pushI32(10);
  pushI32(0);

  // disc-110: GOSUBSTR (expects str=20) to label 2 which executes RETURN(123) -> must yield ""!
  emitElem([34, -1, 0]);
  pushU8(20);
  pushI32(2);
  pushI32(0);
  pushU8(32);
  pushI32(20);
  pushI32(20);
  pushI32(0);

  // disc-110: str.mid signed 32-bit overflow: S[1] = "abcdef"; S[2] = S[1].mid(2, 0x7fffffff) -> ""
  emitAssign([34, -1, 1], 1, 20);
  emitElem([34, -1, 2]);
  emitCmd(
    [34, -1, 1, 3],
    [
      [10, 2],
      [10, 0x7fffffff],
    ],
    20,
  );
  pushU8(32);
  pushI32(20);
  pushI32(20);
  pushI32(0);

  // #6: fixed-list resize (member 2) on locked roots logs natively (leaves
  // 0x560cd0/0x560fe0) and keeps the size; it must not throw like an
  // unsupported command. Roots 106/107 resize likewise (completion asserts).
  emitCmd([25, 2], [[10, 5]], 0);
  saveIntCmd(17, [25, 9]);
  emitCmd([31, 2], [[10, 1]], 0);
  saveIntCmd(18, [31, 9]);
  emitCmd([34, 2], [[10, 12]], 0);
  saveIntCmd(19, [34, 4]);
  emitCmd([35, 2], [[10, 7]], 0);
  saveIntCmd(20, [35, 4]);
  emitCmd([106, 2], [[10, 3]], 0);
  emitCmd([107, 2], [[10, 3]], 0);

  // #41: strlist member 1 (sets) does not exist natively (dispatcher
  // 0x55dfe0 cmp chain 3/2/4 only): handled invalid-command no-op.
  emitCmd(
    [34, 1],
    [
      [10, 0],
      [20, 0],
      [20, 1],
    ],
    0,
  );
  emitElem([25, -1, 21]);
  emitElem([34, -1, 0]);
  pushU8(5);
  pushU8(32);
  pushI32(20);
  pushI32(20);
  pushI32(0);

  // #42: opcode32 reference-form RHS binds the local intref (leaf 0x682fb0)
  // instead of scalar-storing through the RHS path segment.
  emitAssign([25, -1, 23], 42); // A[23] = 42
  pushU8(7);
  pushI32(13);
  pushI32(0); // declare local intref slot 0 (form 13)
  emitElem([83, 0x7d000000]);
  emitElem([25, -1, 23]);
  pushU8(32);
  pushI32(13);
  pushI32(13);
  pushI32(1);
  emitElem([25, -1, 22]);
  emitElem([83, 0x7d000000]);
  pushU8(5);
  pushU8(32);
  pushI32(10);
  pushI32(10);
  pushI32(0);

  // #55: opcode 34 form routing (leaf 0x67f660). Sentinel pattern: LHS elem,
  // sentinel int, operands, op34, op32(10,10,0) — consumed-without-push ops
  // leave the sentinel on top for the assign.
  const emitOp34 = (f1, f2, sub) => {
    pushU8(34);
    pushI32(f1);
    pushI32(f2);
    pushU8(sub);
  };
  const emitOp32 = (rhsForm) => {
    pushU8(32);
    pushI32(rhsForm);
    pushI32(rhsForm);
    pushI32(0);
  };
  // (20,10,sub1): both operands consumed, nothing pushed.
  emitElem([25, -1, 24]);
  emitPushInt(777);
  emitPushStr(1);
  emitPushInt(3);
  emitOp34(20, 10, 1);
  emitOp32(10);
  // (10,10,sub6): invalid subop consumes both, pushes nothing (was: throw).
  emitElem([25, -1, 25]);
  emitPushInt(888);
  emitPushInt(7);
  emitPushInt(2);
  emitOp34(10, 10, 6);
  emitOp32(10);
  // (20,20,sub2): invalid string subop consumes both, pushes nothing.
  emitElem([25, -1, 26]);
  emitPushInt(999);
  emitPushStr(0);
  emitPushStr(1);
  emitOp34(20, 20, 2);
  emitOp32(10);
  // (10,20,sub16): mismatched forms untouched — operands remain for the
  // following invalid-sub op33s to consume.
  emitElem([25, -1, 27]);
  emitPushInt(111);
  emitPushInt(5);
  emitPushStr(0);
  emitOp34(10, 20, 16);
  pushU8(33);
  pushI32(10);
  pushU8(3);
  pushU8(33);
  pushI32(10);
  pushU8(3);
  emitOp32(10);
  // (20,10,sub3): string repeat pushes the repeated string.
  emitElem([25, -1, 28]);
  emitPushStr(0);
  emitPushInt(2);
  emitOp34(20, 10, 3);
  emitOp32(20);
  // Opcode 33: form 20 is a pre-pop no-op (operand untouched, consumed later
  // by an invalid-sub form-10 op33); form 10 invalid sub consumes.
  emitElem([25, -1, 29]);
  emitPushInt(222);
  emitPushStr(1);
  pushU8(33);
  pushI32(20);
  pushU8(2);
  pushU8(33);
  pushI32(10);
  pushU8(3);
  emitOp32(10);
  emitElem([25, -1, 30]);
  emitPushInt(333);
  emitPushInt(7);
  pushU8(33);
  pushI32(10);
  pushU8(3);
  emitOp32(10);

  pushU8(22); // EOF main

  const label1 = out.length;
  emitPushStr(0); // "wrong"
  pushU8(21);
  pushI32(1);
  pushI32(20);

  const label2 = out.length;
  emitPushInt(123);
  pushU8(21);
  pushI32(1);
  pushI32(10);

  const fakeScene = {
    name: 'test_b7',
    code: new Uint8Array(out),
    strings: ['wrong', 'abcdef'],
    labels: [0, label1, label2],
    entries: [0],
    commands: [],
    commandNames: [],
    properties: [],
  };
  const fakePack = {
    scene: () => fakeScene,
    sceneNames: ['test_b7'],
    commandNames: [],
    commandScenes: [],
    properties: [],
  };
  const vm = new SiglusVm(
    fakePack,
    {command: async () => undefined, property: () => undefined, message: () => {}, trace: () => {}},
    new AbortController().signal,
    undefined,
    {flag: 1024, globalFlag: 4000, callFlag: 8},
  );
  await vm.run('test_b7', 0);
  const g = vm.globals;
  assert.equal(g.get('25.-1.0'), 1024, 'A.get_size reads FLAG.CNT');
  assert.equal(g.get('25.-1.1'), 4000, 'G.get_size reads GLOBAL_FLAG.CNT');
  assert.equal(g.get('25.-1.2'), 32768, 'A.bit.get_size scales FLAG.CNT * 32');
  assert.equal(g.get('25.-1.3'), 1024, 'S.get_size reads FLAG.CNT');
  assert.equal(g.get('25.-1.4'), 4000, 'M.get_size reads GLOBAL_FLAG.CNT');
  assert.equal(g.get('25.-1.5'), 8, 'cur_call.L.get_size reads CALL_FLAG.CNT');
  assert.equal(g.get('25.-1.6'), 8, 'cur_call.K.get_size reads CALL_FLAG.CNT');
  assert.equal(g.get('25.-1.7'), 12, 'cur_call.L.resize updates size');
  assert.equal(g.get('25.-1.8'), 384, 'cur_call.L.bit.get_size scales resized L');
  assert.equal(g.get('25.-1.9'), 0, 'cur_call.L.resize truncates out-of-range elements');
  assert.equal(g.get('25.-1.10'), 8, 'cur_call.L.init resets size to CALL_FLAG.CNT');
  assert.equal(g.get('25.-1.11'), 15, 'cur_call.K.resize updates size');
  assert.equal(g.get('25.-1.12'), 8, 'cur_call.K.init resets size to CALL_FLAG.CNT');
  assert.equal(g.get('25.-1.13'), 321, 'prop:83.2097152032 local slot 32');
  assert.equal(g.get('25.-1.14'), 654, 'prop:83.2097152034 local slot 34');
  assert.equal(g.get('25.-1.15'), 777, 'prop:83.2097152006.-1.* local intlist slot 6');
  assert.equal(g.get('25.-1.16'), 0, 'disc-110: GOSUB returning string coerces to 0');
  assert.equal(
    g.get('25.-1.17'),
    1024,
    'A.resize on locked fixed list keeps FLAG.CNT size (0x560cd0)',
  );
  assert.equal(g.get('25.-1.18'), 4000, 'Z.resize on locked fixed list keeps GLOBAL_FLAG.CNT size');
  assert.equal(
    g.get('25.-1.19'),
    1024,
    'S.resize on locked fixed list keeps FLAG.CNT size (0x560fe0)',
  );
  assert.equal(g.get('25.-1.20'), 4000, 'M.resize on locked fixed list keeps GLOBAL_FLAG.CNT size');
  assert.equal(g.get('25.-1.21'), '', 'strlist sets (member 1) stores nothing natively');
  assert.deepEqual(g.get('25.-1.22'), [25, -1, 23], 'ref read binds through opcode32 (array RHS)');
  // #55: opcode 33/34 form routing sentinel results.
  assert.equal(g.get('25.-1.24'), 777, '(20,10,1) consumed both operands, no push');
  assert.equal(g.has('25.-1.24.777'), false, 'no stray store through sentinel path');
  assert.equal(g.get('25.-1.25'), 888, '(10,10,6) invalid sub consumed, no throw');
  assert.equal(g.get('25.-1.26'), 999, '(20,20,2) invalid string sub consumed');
  assert.equal(g.get('25.-1.27'), 111, '(10,20,16) mismatched forms untouched');
  assert.equal(g.get('25.-1.28'), 'wrongwrong', '(20,10,3) repeats the string');
  assert.equal(g.get('25.-1.29'), 222, 'op33 form20 pre-pop no-op');
  assert.equal(g.get('25.-1.30'), 333, 'op33 form10 invalid sub consumes, no throw');
  assert.equal(g.has('25.-1'), false, 'no stray scalar store through the RHS path segment');
  assert.equal(g.get('34.-1.0'), '', 'disc-110: GOSUBSTR returning int coerces to ""');
  assert.equal(g.get('34.-1.2'), '', 'disc-110: str.mid wraps rawStart+len as signed 32-bit');

  // disc-111: script.start_bgm_fade / end_bgm_fade (64.36/37) & muted KOE duck gate (0x682367..0x6823d0)
  const audio = Object.assign(Object.create(SiglusAudio.prototype), {
    config: new Map([
      ['CONFIG.VOLUME.ALL', '255'],
      ['CONFIG.VOLUME.BGM', '255'],
      ['CONFIG.VOLUME.KOE', '255'],
    ]),
    levels: new Map(),
    disabled: new Set(),
    soundLevels: new Map(),
    soundDisabled: new Set(),
    channelLevels: new Map(),
    playing: new Map(),
    fading: new Map(),
    characterGroupCount: 2,
    voiceGroups: new Map(),
    characterDefaults: new Map(),
    characterLevels: new Map(),
    characterSwitches: new Map(),
    voiceDuck: 0.5,
    voiceDuckingActive: false,
    scriptBgmFade: false,
    bgmFadeInStart: 0,
    bgmFadeInLen: 0,
    bgmFadeOutStart: 0,
    bgmFadeOutLen: 0,
    context: {currentTime: 0},
    updateGains() {},
    saveMix() {},
  });
  assert.equal(audio.isVoiceDucking(), false);
  // Muted KOE playing must NOT trigger voice ducking (0x682386)
  audio.playing.set('voice', {kind: 'KOE', character: undefined});
  audio.setEnabled('KOE', false);
  assert.equal(audio.isVoiceDucking(), false, 'muted KOE must not duck BGM');
  audio.setEnabled('KOE', true);
  assert.equal(audio.isVoiceDucking(), true, 'audible KOE ducks BGM');
  audio.playing.clear();
  assert.equal(audio.isVoiceDucking(), false);

  let scriptBgmFadeArg = null;
  let charEnabledCalls = [];
  const player = makeMockPlayer({
    excallAllocated: true,
    scriptMessageAnimationsDisabled: false,
    scriptMsgBackDispOff: false,
    scriptFlag68: false,
    scriptFlag69: false,
    scriptFlag70: false,
    scriptMouseCursorHideOnoff: -1,
    scriptMouseCursorHideTime: -1,
    audio: Object.assign(audio, {
      setCharacterEnabled: (g, v) => charEnabledCalls.push([g, v]),
    }),
  });
  const origSetScriptBgmFade = audio.setScriptBgmFade.bind(audio);
  audio.setScriptBgmFade = (active) => {
    scriptBgmFadeArg = active;
    origSetScriptBgmFade(active);
  };
  const cmd = (p, ...args) =>
    player.command({scene: 'test', offset: 0, line: 1, path: p, args, named: []});

  assert.equal(await cmd([64, 36]), 0); // start_bgm_fade
  assert.equal(scriptBgmFadeArg, true);
  assert.equal(audio.isVoiceDucking(), true, '64.36 forces BGM ducking even without active voice');
  assert.equal(audio.voiceDuck, 0.5, '64.36 preserves configured voiceDuck');
  assert.equal(await cmd([64, 37]), 0); // end_bgm_fade
  assert.equal(scriptBgmFadeArg, false);
  assert.equal(audio.isVoiceDucking(), false);
  assert.equal(audio.voiceDuck, 0.5, '64.37 must NOT clobber voiceDuck to 1');

  // disc-112: missing script(64) flags/getters (9, 56/57, 68..73, 77..82)
  assert.equal(await cmd([64, 9]), 0);
  await cmd([64, 3], 1);
  assert.equal(await cmd([64, 9]), 1, '64.9 reads scriptMessageAnimationsDisabled (+0x37e)');
  assert.equal(await cmd([64, 56]), 0);
  assert.equal(player.scriptMsgBackDispOff, true);
  assert.equal(await cmd([64, 57]), 0);
  assert.equal(player.scriptMsgBackDispOff, false);
  await cmd([64, 68], 1);
  assert.equal(await cmd([64, 73]), 1, '64.68/73 round-trip +0x49d');
  await cmd([64, 69], 1);
  assert.equal(await cmd([64, 72]), 1, '64.69/72 round-trip +0x49e');
  await cmd([64, 70], 1);
  assert.equal(await cmd([64, 71]), 1, '64.70/71 round-trip +0x49f');
  assert.equal(await cmd([64, 78]), -1, '64.78 mouse_cursor_hide_onoff defaults to -1');
  await cmd([64, 77], 1);
  assert.equal(await cmd([64, 78]), 1);
  await cmd([64, 82]);
  assert.equal(await cmd([64, 78]), -1, '64.82 resets mouse_cursor_hide_onoff to -1');
  assert.equal(await cmd([64, 81]), -1, '64.81 mouse_cursor_hide_time defaults to -1');
  await cmd([64, 79], 2500);
  assert.equal(await cmd([64, 81]), 2500);
  await cmd([64, 80]);
  assert.equal(await cmd([64, 81]), -1, '64.80 resets mouse_cursor_hide_time to -1');

  // disc-113: evalObjectIntEvent native truncation & negative delay (0x5d3d40), plus wait cleanup
  assert.equal(
    evalObjectIntEvent(
      {mode: 0, from: 0, target: 10, duration: 30, delay: 0, easing: 0, started: 0, endAt: 30},
      10,
    ),
    3,
    'evalObjectIntEvent truncates to integer like native (int)',
  );
  assert.equal(
    evalObjectIntEvent(
      {
        mode: 0,
        from: 0,
        target: 100,
        duration: 100,
        delay: -50,
        easing: 0,
        started: 1000,
        endAt: 1050,
      },
      1000,
    ),
    50,
    'negative delay pre-advances intEvent (0x5d3d40 line 98)',
  );
  // #19: negative duration evaluates via signed idiv remainders (0x5d3d40):
  // mode1 250 % -100 = 50 -> trunc(100*50/-100) = -50; mode2 folds to -250 -> 250.
  assert.equal(
    evalObjectIntEvent(
      {
        mode: 1,
        from: 0,
        target: 100,
        duration: -100,
        delay: 0,
        easing: 0,
        started: 0,
        endAt: Infinity,
      },
      250,
    ),
    -50,
    'loop with negative duration uses signed remainder',
  );
  assert.equal(
    evalObjectIntEvent(
      {
        mode: 2,
        from: 0,
        target: 100,
        duration: -100,
        delay: 0,
        easing: 0,
        started: 0,
        endAt: Infinity,
      },
      250,
    ),
    250,
    'turn with negative duration folds on signed 2*duration remainder',
  );
  // #104: delta wraps int32 before f64 conversion; cvttsd2si saturates.
  assert.equal(
    evalObjectIntEvent(
      {
        mode: 1,
        from: -2000000000,
        target: 2000000000,
        duration: 1000,
        delay: 0,
        easing: 0,
        started: 0,
        endAt: Infinity,
      },
      250,
    ),
    -2073741824,
    'delta wraps int32 (-294967296) before interpolation',
  );
  assert.equal(
    evalObjectIntEvent(
      {
        mode: 1,
        from: 2000000000,
        target: -2000000000,
        duration: 1000,
        delay: 0,
        easing: 0,
        started: 0,
        endAt: Infinity,
      },
      500,
    ),
    -2147483648,
    'out-of-range result saturates to INT32_MIN (cvttsd2si)',
  );
  assert.equal(
    evalObjectIntEvent(
      {mode: 0, from: 0, target: 100, duration: -100, delay: 50, easing: 0, started: 0, endAt: -50},
      25,
    ),
    undefined,
    'one-shot with negative duration expires immediately (signed t>=duration)',
  );
  await cmd([38, 2, -1, 4, 39], 'mover', 1, 0, 0);
  await cmd([38, 2, -1, 4, 51, 0], 200, 100, -40, 0); // x_eve.set with negative delay=-40
  const obj4 = player.objects[0].get(4);
  assert.equal(
    obj4.intEvents.get('ch:51').delay,
    -40,
    'intevent.set preserves signed negative delay',
  );
  assert.ok(obj4.positionEvents?.x, 'positionEvents.x created');
  player.skip = true;
  player.skipAllowed = true;
  await cmd([38, 2, -1, 4, 51, 4]); // x_eve.wait under skip
  assert.equal(obj4.positionEvents?.x, undefined, 'x_eve.wait clears stale positionEvents.x');
  assert.equal(obj4.intEvents.has('ch:51'), false);
  // #19: loop ingestion stores raw negative duration (leaf 0x5d2100).
  await cmd([38, 2, -1, 4, 51, 1], 0, 100, -100, 0, 0); // x_eve.loop(0,100,-100,0,0)
  assert.equal(obj4.intEvents.get('ch:51').duration, -100, 'loop duration stored raw signed');
  assert.equal(obj4.intEvents.get('ch:51').mode, 1);
  // #22: opacity eve (command 72, handler 0x55a67e -> leaf 0x55db90) stores
  // raw signed duration/delay; negative delay pre-advances, negative
  // duration expires immediately under signed eval.
  await cmd([38, 2, -1, 4, 72, 0], 100, 1000, -500, 0, 200); // tr_eve.set(100,1000,-500,0,200)
  assert.deepEqual(
    [...obj4.opacity],
    [100, 1000, -500, 0, 200],
    'opacity tuple stores raw signed delay',
  );
  const opEv = obj4.intEvents.get('ch:72');
  assert.equal(opEv.duration, 1000);
  assert.equal(opEv.delay, -500);
  assert.equal(
    evalObjectIntEvent(opEv, opEv.started),
    150,
    'negative delay pre-advances opacity eval (t=500 -> halfway 200->100)',
  );
  await cmd([38, 2, -1, 4, 72, 0], 100, -100, 50, 0, 0); // tr_eve.set with negative duration
  const opEvNeg = obj4.intEvents.get('ch:72');
  assert.equal(opEvNeg.duration, -100, 'opacity duration stored raw signed');
  assert.equal(
    evalObjectIntEvent(opEvNeg, opEvNeg.started + 25),
    undefined,
    'negative-duration opacity expires immediately (signed t>=duration)',
  );

  // Stage 3 remaining top-10 unexercised burn-down:
  // prop:65.0.-1.*.2.-1.*.93.-1.*.3 (excall child patno)
  await cmd([65, 0, -1, 1, 2, -1, 2, 93, 4], 1);
  assert.equal(player.property([65, 0, -1, 1, 2, -1, 2, 93, -1, 0, 3], 4), 4);
  assert.equal(player.property([65, 0, -1, 1, 2, -1, 2, 93, -1, 0, 3]), 4);
  // prop:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.1 (doubly-nested excall child y) & 54.-1.* (x_rep[i])
  await cmd([65, -1, 1, 2, 2, -1, 2, 93, 4], 1);
  await cmd([65, -1, 1, 2, 2, -1, 2, 93, -1, 0, 93, 4], 1);
  assert.equal(player.property([65, -1, 1, 2, 2, -1, 2, 93, -1, 0, 93, -1, 0, 1], 77), 77);
  await cmd([65, 0, -1, 1, 2, -1, 2, 93, -1, 0, 93, 4], 1);
  await cmd([65, 0, -1, 1, 2, -1, 2, 93, -1, 0, 93, -1, 0, 54, 2], 2);
  assert.equal(player.property([65, 0, -1, 1, 2, -1, 2, 93, -1, 0, 93, -1, 0, 54, -1, 0], 19), 19);
  // cmd:65.-1.*.1.2.-1.*.93.-1.*.35 & 72.0 (excall child init & tr_eve.set)
  assert.equal(await cmd([65, -1, 1, 1, 2, -1, 2, 93, -1, 0, 72, 0], 128, 50, 0, 0), 0);
  assert.equal(await cmd([65, -1, 1, 1, 2, -1, 2, 93, -1, 0, 35]), 0);
  // cmd:24.-1.*.1 (keylist[vk].on_down_up / press edge)
  player.display.vkSampledPressed = new Set();
  assert.equal(await cmd([24, -1, 65, 1]), 0);
  player.display.vkSampledPressed.add(65);
  assert.equal(await cmd([24, -1, 65, 1]), 1);
  // cmd:63.144 (syscom.init_charakoe_onoff)
  assert.equal(await cmd([63, 144], 1), 0);
  assert.deepEqual(charEnabledCalls, [[1, undefined]]);
});

test('mouse flick angle command uses native 0..1800 tenths-of-a-degree scale (1.1.141.3 0x5533a5)', async () => {
  const player = makeMockPlayer();
  const keys = (player.display.keys = [
    {},
    {flick: {angle: 0, pixelsPerSecond: 0, millimetresPerSecond: 0}},
  ]);
  const op = (member, operation) =>
    player.command({path: [46, member, operation], args: [], named: []});
  // member 6 reads button slot 1 (right); member 7 reads button slot 0 (left).
  // trunc((180 - (angle / Math.fround(Math.PI)) * 180) * 10)
  assert.equal(await op(6, 0), 1800);
  keys[1].flick = {angle: Math.PI / 2, pixelsPerSecond: 0, millimetresPerSecond: 0};
  assert.equal(await op(6, 0), 900);
  keys[1].flick = {
    angle: Math.fround(Math.PI),
    pixelsPerSecond: 0,
    millimetresPerSecond: 0,
  };
  assert.equal(await op(6, 0), 0);
  keys[1].flick = {angle: -Math.PI / 2, pixelsPerSecond: 0, millimetresPerSecond: 0};
  // Native divisor 0xa86d10 is float(pi) > Math.PI, so -Math.PI/2 truncates to 2699 while -float(pi)/2 gives 2700.
  assert.equal(await op(6, 0), 2699);
  keys[1].flick = {
    angle: -Math.fround(Math.PI) / 2,
    pixelsPerSecond: 0,
    millimetresPerSecond: 0,
  };
  assert.equal(await op(6, 0), 2700);
  keys[0].flick = {angle: 0, pixelsPerSecond: 0, millimetresPerSecond: 0};
  assert.equal(await op(7, 0), 1800);
});

test('input[0]/input[1] aggregate the native confirm/cancel source lists (1.1.141.3 0x645a20 -> 0x645280)', async () => {
  const player = makeMockPlayer();
  const input = (member, operation) =>
    player.command({path: [86, member, operation], args: [], named: []});
  // Lists built at 0x645df4 (0xa87540 = {VK_LBUTTON, VK_RETURN, 'X', pad A}) and
  // 0x645ebf (0xa87550 = {VK_RBUTTON, VK_ESCAPE, 'Z', pad B}) are OR-ed by 0x645280.
  player.display.inputState = (index, operation) => (index === 0 && operation === 1 ? 1 : 0);
  player.display.virtualKeyState = (vk, operation) => (vk === 88 && operation === 1 ? 1 : 0);
  player.joypad = {state: (index, operation) => (index === 5 && operation === 6 ? 1 : 0)};
  assert.equal(await input(0, 1), 1, 'left mouse button confirms');
  assert.equal(await input(1, 1), 0, 'confirm sources never cancel');
  player.display.inputState = () => 0;
  assert.equal(await input(0, 1), 1, "the 'X' key confirms");
  player.display.virtualKeyState = (vk) => (vk === 32 ? 1 : 0);
  assert.equal(await input(0, 1), 0, 'space is not in the native confirm list');
  player.display.virtualKeyState = (vk, operation) => (vk === 90 && operation === 6 ? 1 : 0);
  assert.equal(await input(1, 6), 1, "the 'Z' key cancels");
  assert.equal(await input(0, 6), 0);
  player.display.virtualKeyState = () => 0;
  player.joypad = {state: (index, operation) => (index === 4 && operation === 6 ? 1 : 0)};
  assert.equal(await input(0, 6), 1, 'pad A confirms');
  assert.equal(await input(1, 6), 0);

  // Native 1.1.80.7/1.1.102.x 0x530330: is_up (op 7) for confirm/cancel is a conjunction
  // across all bound sources so holding LMB makes decide.is_up() === 0 even while Return/'X'/pad A are up.
  player.display.inputState = (index, operation) => (operation === 7 ? Number(index !== 0) : 0);
  player.display.virtualKeyState = (_vk, operation) => (operation === 7 ? 1 : 0);
  player.joypad = {state: (_index, operation) => (operation === 7 ? 1 : 0)};
  assert.equal(await input(0, 7), 0, 'holding LMB makes confirm is_up return 0');
  assert.equal(await input(1, 7), 1, 'all cancel sources up makes cancel is_up return 1');
  player.display.inputState = (_index, operation) => (operation === 7 ? 1 : 0);
  assert.equal(await input(0, 7), 1, 'releasing all confirm sources makes confirm is_up return 1');
  player.joypad = {
    state: (index, operation) => (index === 4 && operation === 6 ? 1 : operation === 7 ? 1 : 0),
  };
  assert.equal(await input(0, 7), 0, 'holding pad A makes confirm is_up return 0');
});

test('keyboard input never feeds the native mouse button surface (1.1.141.3 0x553230 vs 0x6c0c00)', () => {
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    keys: [
      {down: false, pending: []},
      {down: false, pending: []},
    ],
    vkDown: new Set(),
    vkPressed: new Set(),
    vkReleased: new Set(),
    vkSampledPressed: new Set(),
    vkSampledReleased: new Set(),
    disabledShortcutKeys: new Set(),
  });
  assert.equal(display.recordKeyInput({target: null, keyCode: 13, type: 'keydown'}), 13);
  display.recordKeyInput({target: null, keyCode: 32, type: 'keydown'});
  display.recordKeyInput({target: null, keyCode: 27, type: 'keydown'});
  display.sampleMouseInput();
  display.sampleKeyInput();
  // 0x552e20 -> 0x553230 reads the mouse button slice only; the keys live in the vk sets.
  assert.equal(display.inputState(0, 6), 0, 'Enter/Space must not hold mouse.left');
  assert.equal(display.inputState(0, 1), 0, 'Enter/Space must not press mouse.left');
  assert.equal(display.inputState(1, 6), 0, 'Escape must not hold mouse.right');
  assert.equal(display.virtualKeyState(13, 1), 1);
  assert.equal(display.virtualKeyState(32, 1), 1);
  assert.equal(display.virtualKeyState(27, 1), 1);
  display.keys[0].pending.push(true);
  display.sampleMouseInput();
  assert.equal(display.inputState(0, 1), 1, 'pointer events still drive the mouse surface');
  assert.equal(display.inputState(0, 6), 1);
});

test('input operation 16 hold peek/consume across keyboard, mouse, and aggregate matcher (#30)', async (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    keys: [
      {down: false, pending: []},
      {down: false, pending: []},
    ],
    vkDown: new Set(),
    vkPressed: new Set(),
    vkReleased: new Set(),
    vkSampledPressed: new Set(),
    vkSampledReleased: new Set(),
    disabledShortcutKeys: new Set(),
    sampledWheel: 0,
    wheelDelta: 0,
  });
  // Keyboard hold: first sample initializes the rotate timestamp (0x6c0670).
  display.recordKeyInput({target: null, keyCode: 13, type: 'keydown'});
  display.sampleKeyInput();
  assert.equal(display.virtualKeyState(13, 16), 0);
  now = 1600;
  display.sampleKeyInput();
  assert.equal(display.virtualKeyState(13, 16), 1, 'keyboard hold >=500ms peeks 1 (0x6c0917 jb)');
  assert.equal(display.virtualKeyState(13, 16), 1, 'peek does not consume');
  assert.equal(display.consumeKeyHold(13), 1, 'consume fires once (0x6c09b0)');
  assert.equal(display.consumeKeyHold(13), 0, 'downFlag cleared by consume');
  assert.equal(display.virtualKeyState(13, 16), 1, 'state1 accum 100 still >= 30');
  now = 1640;
  display.sampleKeyInput();
  assert.equal(display.consumeKeyHold(13), 1, 'state1 consume at >=30ms re-arms');
  display.recordKeyInput({target: null, keyCode: 13, type: 'keyup'});
  display.sampleKeyInput();
  assert.equal(display.virtualKeyState(13, 16), 0, 'release resets accum and state');

  // Mouse hold uses the same per-entry fields (sampleMouseInput update).
  display.keys[0].pending.push(true);
  now = 2000;
  display.sampleMouseInput();
  assert.equal(display.inputState(0, 16), 0);
  now = 2600;
  display.sampleMouseInput();
  assert.equal(display.inputState(0, 16), 1, 'mouse hold >=500ms peeks 1');
  assert.equal(display.consumeMouseHold(0), 1);
  assert.equal(display.consumeMouseHold(0), 0);

  // Aggregate matcher (root 86 member 0, op 16) consumes per source.
  const joypad = new SiglusJoypad();
  const padButtons = Array.from({length: 16}, () => ({pressed: false, value: 0}));
  padButtons[0] = {pressed: true, value: 1}; // standard A -> pad code 4 (confirm)
  const gamepad = {mapping: 'standard', buttons: padButtons, axes: [0, 0, 0, 0]};
  now = 3000;
  joypad.sample(gamepad);
  now = 3600;
  joypad.sample(gamepad);
  const player = makeMockPlayer({
    display: {
      consumeMouseHold: () => 0,
      consumeKeyHold: () => 0,
      inputState: () => 0,
      virtualKeyState: () => 0,
    },
    joypad,
  });
  const input = (member, operation) =>
    player.command({path: [86, member, operation], args: [], named: []});
  assert.equal(await input(0, 16), 1, 'matcher consumes held pad A at >=500ms');
  assert.equal(await input(0, 16), 0, 'second matcher query finds downFlag cleared');
  now = 3640;
  joypad.sample(gamepad);
  assert.equal(await input(0, 16), 1, 'state1 re-consume after +30ms re-arm');
  // #110: raw axes/triggers via members 1-4 (leaves 0x5534c0/0x553580).
  const pad2 = {
    mapping: 'standard',
    axes: [-0.75, 0.5, 1, -0.5],
    buttons: Array.from({length: 17}, () => ({pressed: false, value: 0})),
  };
  pad2.buttons[6] = {pressed: true, value: 200 / 255};
  pad2.buttons[7] = {pressed: true, value: 1};
  joypad.sample(pad2);
  const joy = (m, op) => player.command({path: [188, m, op], args: [], named: []});
  assert.equal(await joy(1, 0), -24575, 'LX raw int16');
  assert.equal(await joy(1, 1), 16384, 'LY raw int16');
  assert.equal(await joy(2, 0), 32767, 'RX raw int16');
  assert.equal(await joy(2, 1), -16383, 'RY raw int16');
  assert.equal(await joy(3, 0), 200, 'LT raw byte');
  assert.equal(await joy(4, 0), 255, 'RT raw byte');
  assert.equal(await joy(3, 1), undefined, 'trigger op>0 pushes nothing');
  assert.equal(await joy(1, 2), undefined, 'axis op>1 pushes nothing');
});

test('directional input ORs keyboard, d-pad and stick for every state (1.1.141.3 0x645a20)', async () => {
  const player = makeMockPlayer();
  player.game.config.set('JOYPAD.DPAD_CONTROL_MODE', '1');
  player.game.config.set('JOYPAD.LEFT_STICK_CONTROL_MODE', '1');
  player.joypad = {state: (index, operation) => (index === 16 && operation === 7 ? 1 : 0)};
  player.display.virtualKeyState = (vk, operation) => (vk === 38 && operation === 1 ? 1 : 0);
  const dir = (member, operation) =>
    player.command({path: [86, member, operation], args: [], named: []});
  // 0x645a20 builds {VK_UP, 0x200, 0x210} (0x645bc4..0x645c17) and 0x645280 ORs the list.
  assert.equal(await dir(6, 7), 1, 'the stick alone reporting up makes is_up true');
  assert.equal(await dir(6, 1), 1, 'the keyboard alone still reports the pressed edge');
  player.display.virtualKeyState = () => 0;
  player.joypad = {
    state: (index, operation) =>
      operation === 6 && index === 0 ? 1 : operation === 7 && index === 16 ? 1 : 0,
  };
  assert.equal(await dir(6, 6), 1, 'held d-pad reports is_down');
  // A held d-pad with a released stick still satisfies is_up because the list is OR-ed.
  assert.equal(await dir(6, 7), 1, 'is_up is a disjunction over every enabled source');
  // Pillar2 #748/#749 (0x62f450/0x62f4b0): the native getters rewrite a
  // resolved mode of exactly 0 to 1 (cmovel at 0x62f499/0x62f4f9), so an
  // explicit config 0 ENABLES the pad; only non-{0,1} values disable it.
  player.game.config.set('JOYPAD.DPAD_CONTROL_MODE', '0');
  player.game.config.set('JOYPAD.LEFT_STICK_CONTROL_MODE', '0');
  assert.equal(await dir(6, 6), 1, 'explicit DPAD_CONTROL_MODE=0 still enables the held d-pad');
  assert.equal(await dir(6, 7), 1, 'explicit LEFT_STICK_CONTROL_MODE=0 still enables the stick');
  player.game.config.set('JOYPAD.DPAD_CONTROL_MODE', '2');
  player.game.config.set('JOYPAD.LEFT_STICK_CONTROL_MODE', '2');
  assert.equal(await dir(6, 6), 0, 'keyboard-only direction query still returns a number');
});

test('Pillar2 #905: keyboard SHORTCUT bank scans COND 0/1 with KEY<=255 gate (0x632ce0)', () => {
  const player = makeMockPlayer();
  const cfg = player.game.config;
  cfg.set('SHORTCUT.CNT', '4');
  cfg.set('SHORTCUT.000.KEY', '65');
  cfg.set('SHORTCUT.000.COND', '0');
  cfg.set('SHORTCUT.000.SCENE', '"menu", 1');
  cfg.set('SHORTCUT.001.KEY', '66');
  cfg.set('SHORTCUT.001.COND', '1');
  cfg.set('SHORTCUT.001.SCENE', '"back"');
  cfg.set('SHORTCUT.002.KEY', '300'); // >255: native ja skip at 0x632d59
  cfg.set('SHORTCUT.002.COND', '0');
  cfg.set('SHORTCUT.002.SCENE', '"never"');
  cfg.set('SHORTCUT.003.KEY', '67');
  cfg.set('SHORTCUT.003.COND', '2'); // neither 0 nor 1: skipped
  cfg.set('SHORTCUT.003.SCENE', '"never2"');
  player.display.virtualKeyState = (vk, op) => (vk === 66 && op === 5 ? 1 : 0);
  assert.equal(player.keyboardShortcut(), 'SHORTCUT.001.SCENE', 'COND=1 matches on released edge');
  player.display.virtualKeyState = (vk, op) => (vk === 65 && op === 1 ? 1 : 0);
  assert.equal(player.keyboardShortcut(), 'SHORTCUT.000.SCENE', 'COND=0 matches on pressed edge');
  player.display.virtualKeyState = (vk, op) =>
    vk === 300 && op === 1 ? 1 : vk === 67 && op === 1 ? 1 : 0;
  assert.equal(player.keyboardShortcut(), undefined, 'KEY>255 and COND=2 never match');
  player.shortcutDisabled = true;
  player.display.virtualKeyState = () => 1;
  assert.equal(player.keyboardShortcut(), undefined, 'shortcutDisabled suppresses the bank');
});

test('Wave-6 Batch 2 (#154-#156): unified save/quick-save bounds, cgtable bounds & bit-view init/resize, and load wipe flags', async () => {
  // #154: unified save/quick-save bounds (0 <= abs < SAVE.CNT + QUICK_SAVE.CNT + END_SAVE.CNT)
  const player = makeMockPlayer();
  player.game.config.set('SAVE.CNT', '3');
  player.game.config.set('QUICK_SAVE.CNT', '2');
  player.game.config.set('END_SAVE.CNT', '1');
  player.savePoint = {version: 1, title: 'SP'};
  player.root = {dataset: {}};
  player.writeSlot = async (map, idx, save) => {
    map.set(idx, save);
  };
  player.updateSlots = async (entries) => {
    for (const [map, idx, val] of entries) {
      if (val === undefined) map.delete(idx);
      else map.set(idx, val);
    }
  };
  const cmd = (path, ...args) => player.command({path, args, named: []});

  // Out-of-bounds save/quick_save/del/copy/swap fail with 0 and never pollute maps.
  assert.equal(await cmd([63, 249], -1, 0, 0), 0);
  assert.equal(await cmd([63, 249], 6, 0, 0), 0);
  assert.equal(await cmd([63, 18], 3, 0, 0), 0); // rel 3 -> abs 6 == total (OOB)
  assert.equal(await cmd([63, 18], -4, 0, 0), 0); // rel -4 -> abs -1 (OOB)
  assert.equal(player.saves.size, 0);
  assert.equal(player.quickSaves.size, 0);

  // quick_save with negative rel addresses regular saves in unified space (SAVE.CNT + rel).
  assert.equal(await cmd([63, 18], -1, 0, 0), 1); // abs 2 -> saves[2]
  assert.equal(player.saves.has(2), true);
  assert.equal(await cmd([63, 18], 0, 0, 0), 1); // abs 3 -> quickSaves[0]
  assert.equal(player.quickSaves.has(0), true);
  // quick_copy/quick_swap/quick_del route through unified space & reject OOB
  assert.equal(await cmd([63, 128], 0, 1), 1); // quick[0] -> quick[1]
  assert.equal(player.quickSaves.has(1), true);
  assert.equal(await cmd([63, 128], 0, 5), 0); // OOB dst
  assert.equal(await cmd([63, 66], 0, -1), 1); // swap quick[0] <-> saves[2]
  assert.equal(await cmd([63, 66], 0, 9), 0); // OOB
  assert.equal(await cmd([63, 65], -1), 1); // del saves[2]
  assert.equal(player.saves.has(2), false);
  assert.equal(await cmd([63, 65], 9), 0); // OOB

  // #156: quick_load (20), end_load (269), and inner_load (273) honor wipe_flag
  player.systemCallDepth = 1;
  player.vm = {returnFromHostScene() {}};
  player.pendingLoadWipe = false;
  await cmd([63, 20], 0, 0, 0, 1);
  assert.equal(player.pendingLoadWipe, true, 'quick_load arg3 sets pendingLoadWipe');
  player.pendingLoadWipe = false;
  await cmd([63, 20], 0, 0, 0, 0);
  assert.equal(player.pendingLoadWipe, false);

  player.endSaves.set(0, {version: 1, title: 'END'});
  await cmd([63, 269], 0, 0, 1);
  assert.equal(player.pendingLoadWipe, true, 'end_load arg2 sets pendingLoadWipe');
  await cmd([63, 269], 0, 0, 0);
  assert.equal(player.pendingLoadWipe, false);

  player.game.config.set('INNER_SAVE.CNT', '2');
  player.innerSaves.set(0, {version: 1, title: 'INNER'});
  assert.equal(await cmd([63, 273], 0, 0, 0, 1), 1);
  assert.equal(player.pendingLoadWipe, true, 'inner_load arg3 sets pendingLoadWipe');
  assert.equal(await cmd([63, 273], 0, 0, 0, 0), 1);
  assert.equal(player.pendingLoadWipe, false);

  // #155: cgtable bounds checks (members 2/3/9), member 10 int32, and bit-view init/resize
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = {getItem: () => null, setItem: () => {}};
  try {
    player.game.config.set('CGTABLE_FLAG_CNT', '2');
    player.cgTableLoaded = true;
    player.cgTable = new Map([
      ['cg_in', 1],
      ['cg_oob', 5],
    ]);
    player.cgNameByFlag = new Map([[1, 'cg_in']]);
    player.cgFlags = new Map();
    player.unhandledCommands = new Map();

    // set_all skips OOB flagNo=5, writes in-bounds flagNo=1
    assert.equal(await cmd([78, 9], 7), 0);
    assert.equal(player.cgFlags.get(1), 7);
    assert.equal(player.cgFlags.has(5), false);
    // set_flag_value_by_name skips OOB, writes in-bounds
    assert.equal(await cmd([78, 3], 'cg_oob', 9), 0);
    assert.equal(player.cgFlags.has(5), false);
    assert.equal(await cmd([78, 2], 'cg_oob'), 0); // found name but OOB -> 0
    assert.equal(await cmd([78, 2], 'cg_missing'), -1); // missing name -> -1
    assert.equal(await cmd([78, 2], 'cg_in'), 7);
    assert.equal(await cmd([78, 10], 1.9), 'cg_in'); // int32 truncation

    // member 0 bit view: resize (2) locked no-op, init (10) clears flags, neither unhandled
    assert.equal(await cmd([78, 0, 3, 2], 100), 0);
    assert.equal(await cmd([78, 0, 3, 10]), 0);
    assert.equal(player.cgFlags.size, 0);
    assert.equal(player.unhandledCommands.size, 0);
  } finally {
    globalThis.localStorage = prevStorage;
  }
});

test('Wave-6 Batch 3 (#157-#158): counter get_size & COUNTER.CNT bounds, quake positional/named arg separation', async () => {
  const player = makeMockPlayer();
  const cmd = (path, args = [], named = []) => player.command({path, args, named});

  // #157: COUNTER.CNT preset=16, [0,256], get_size on [40, 1] and [65, 6, 1], OOB returns 0
  assert.equal(await cmd([40, 1]), 16);
  assert.equal(await cmd([65, 6, 1]), 16);
  player.game.config.set('COUNTER.CNT', '3 ; comment');
  assert.equal(await cmd([40, 1]), 3);
  assert.equal(await cmd([65, 6, 1]), 3);
  await cmd([40, -1, 2, 0], [42]);
  assert.equal(await cmd([40, -1, 2, 1]), 42);
  await cmd([40, -1, 3, 0], [99]); // OOB (>= 3)
  assert.equal(await cmd([40, -1, 3, 1]), 0);
  assert.equal(player.sceneCounters.has(3), false);
  await cmd([40, -1, -1, 0], [99]); // negative OOB
  assert.equal(player.sceneCounters.has(-1), false);
  // Out-of-range COUNTER.CNT (257 or -1) keeps preset 16
  player.game.config.set('COUNTER.CNT', '257');
  assert.equal(await cmd([40, 1]), 16);
  player.game.config.set('COUNTER.CNT', '-1');
  assert.equal(await cmd([40, 1]), 16);

  // #158: quake start reads parameter array from last POSITIONAL arg (not args.at(-1))
  const quakeCalls = [];
  player.display.startQuake = (
    slot,
    period,
    cycles,
    decay,
    power,
    dir,
    centered,
    shakeAll,
    container,
  ) => {
    quakeCalls.push({slot, period, cycles, decay, power, dir, centered, shakeAll, container});
    return 100;
  };
  // 4 positional args (type=1, period=120, cycles=3, params=[25, 2]) + 1 trailing named arg
  assert.equal(await cmd([70, 25, -1, 0, 0], [1, 120, 3, [25, 2], 999], [1]), 0);
  assert.equal(quakeCalls.length, 1);
  assert.deepEqual(quakeCalls[0], {
    slot: 0,
    period: 120,
    cycles: 3,
    decay: 0,
    power: 25,
    dir: [1, 0],
    centered: true,
    shakeAll: false,
    container: 'screen',
  });
});

test('Wave-6 Batch 4 (#160-#162): excall[0].f->F & excall.f intlist parity, captureFileCommand all-intlist bounds, SELBTN defaults & %d parse', async () => {
  // #160a: excall[0].f ([65,-1,0,7,...]) aliases story flag bank F (30), NOT E (29)
  const pack = {
    properties: [],
    commandNames: [],
    commandScenes: [],
    sceneNames: ['main'],
    scene: () => ({
      name: 'main',
      code: new Uint8Array([0x16]),
      labels: [0],
      strings: [],
      properties: [],
      commandNames: [],
      commandOffsets: [],
    }),
  };
  const vm = new SiglusVm(
    pack,
    {property: () => undefined, command: async () => 0},
    new AbortController().signal,
    undefined,
    {
      flag: 8,
      globalFlag: 6,
      callFlag: 4,
    },
  );
  vm.frames.push({
    scene: pack.scene(0),
    pc: 0,
    line: 0,
    stack: [],
    points: [],
    locals: new Map(),
    declarations: new Map(),
    localListSizes: new Map(),
    localListInitialSizes: new Map(),
    references: new Map(),
  });
  vm.writeIntList([65, -1, 0, 7], 2, [77, 88]);
  assert.deepEqual(vm.readIntList([30], 2, 2), [77, 88], 'excall[0].f writes to F (30)');
  assert.deepEqual(vm.readIntList([29], 2, 2), [0, 0], 'E (29) stays untouched');
  assert.equal(vm.intListSize([65, -1, 0, 7]), 8);
  assert.equal(vm.intListSize([25]), 8);
  assert.equal(vm.intListSize([32]), 6);
  assert.equal(vm.intListSize([83, 0]), 4);

  // #160b: excall.f ([65,7,...]) bounds, int32, bit views, and C_elm_int_list commands
  const player = makeMockPlayer();
  const cmd = (path, args = [], named = []) => player.command({path, args, named});
  player.game.config.set('FLAG.CNT', '4');
  assert.deepEqual(player.stagePath([65, -1, 0, 7, -1, 1]), [30, -1, 1]);
  assert.equal(await cmd([65, 7, 9]), 4);
  assert.equal(await cmd([65, 7, 3, 9]), 128); // bit1 get_size = 4 * 32
  assert.equal(player.property([65, 7, -1, 3], 0x1_0000_0005), 5); // int32 wrap
  assert.equal(player.property([65, 7, -1, 4], 99), 0); // OOB write ignored
  assert.equal(player.excallFlags.has(4), false);
  // bit view write/read on excall.f.bit8 (member 7)
  assert.equal(player.property([65, 7, 7, -1, 1], 0xab), 0xab);
  assert.equal(player.property([65, 7, -1, 0]), 0xab00);
  // sets (1), clear (8), resize (2), init (10)
  await cmd([65, 7, 1], [1, 10, 20, 30, 40]); // index 4 OOB skipped
  assert.equal(player.property([65, 7, -1, 2]), 20);
  assert.equal(player.property([65, 7, -1, 3]), 30);
  await cmd([65, 7, 8], [1, 2, 7]);
  assert.equal(player.property([65, 7, -1, 1]), 7);
  assert.equal(player.property([65, 7, -1, 2]), 7);
  await cmd([65, 7, 2], [2]); // resize down to 2 prunes indices >= 2
  assert.equal(await cmd([65, 7, 9]), 2);
  assert.equal(player.property([65, 7, -1, 2]), 0);
  await cmd([65, 7, 10]); // init clears values
  assert.equal(player.property([65, 7, -1, 1]), 0);

  // #161: captureFileCommand (314/315) bounds against actual target intlist size for all receivers
  const readCalls = [];
  player.vm = {
    intListSize: (ref) => vm.intListSize(ref),
    readIntList: (ref, offset, count) => {
      readCalls.push({ref, offset, count});
      return new Array(count).fill(1);
    },
    writeIntList: () => {},
  };
  const savedFiles = new Map();
  player.saveStore = {
    update: async (fn) => fn(savedFiles),
    snapshot: async () => savedFiles,
  };
  player.captureBuffer = new Uint8Array([1, 2, 3, 4]);
  player.display.captureBmp = async () => new Uint8Array([0x42, 0x4d]);
  // Target A ([25], size=8): start=5, requested=10 -> clamped to 3
  await player.captureFileCommand(314, ['capA', 'bmp', [25], 5, 10], [2, 3, 4]);
  assert.deepEqual(readCalls.at(-1), {ref: [25], offset: 5, count: 3});
  // Target G ([32], size=6): start=4, requested=10 -> clamped to 2
  await player.captureFileCommand(314, ['capG', 'bmp', [32], 4, 10], [2, 3, 4]);
  assert.deepEqual(readCalls.at(-1), {ref: [32], offset: 4, count: 2});
  // Target excall.f ([65,7], resized to 2): start=0, requested=10 -> clamped to 2
  await player.captureFileCommand(314, ['capEx', 'bmp', [65, 7], 0, 10], [2, 3, 4]);
  assert.deepEqual(readCalls.at(-1), {ref: [65, 7], offset: 0, count: 2});
  // Negative requested -> skipped (0 flags read)
  const beforeLen = readCalls.length;
  await player.captureFileCommand(314, ['capNeg', 'bmp', [25], 0, -5], [2, 3, 4]);
  assert.equal(readCalls.length, beforeLen);

  // #162: readSelbtnTemplate native defaults (0x6989a0 / 0x69783f..0x697994) and %d prefix parsing
  const defaults = readSelbtnTemplate(new Map(), 0);
  assert.deepEqual([defaults.baseX, defaults.baseY], [0, 0]);
  assert.deepEqual([defaults.repX, defaults.repY], [0, 0]);
  assert.deepEqual([defaults.alignX, defaults.alignY], [0, 0]);
  assert.deepEqual([defaults.textX, defaults.textY], [0, 0]);
  assert.deepEqual([defaults.textAlignX, defaults.textAlignY], [0, 0]);
  assert.equal(defaults.fontSize, 25);
  assert.equal(defaults.lineWidth, 100);
  assert.equal(defaults.textColor, 0);
  assert.equal(defaults.textHitColor, 5);
  assert.equal(defaults.btnAction, 0);
  assert.deepEqual(defaults.openAnime, [1, 500]);
  assert.deepEqual(defaults.closeAnime, [1, 500]);
  assert.deepEqual(defaults.decideAnime, [1, 500]);

  const commented = readSelbtnTemplate(
    new Map([
      ['SELBTN.000.MOJI_SIZE', '0, 0, 0, 0 ; explicit zero'],
      ['SELBTN.000.BASE_POS', '120, 340 ; comment'],
      ['SELBTN.000.LINE_WIDTH', '480 ; px'],
      ['SELBTN.000.OPEN_ANIME', '2, 250 ; fade'],
    ]),
    0,
  );
  assert.equal(commented.fontSize, 0, 'explicit MOJI_SIZE=0 must not be replaced by default');
  assert.deepEqual([commented.baseX, commented.baseY], [120, 340]);
  assert.equal(commented.lineWidth, 480);
  assert.deepEqual(commented.openAnime, [2, 250]);
});

test('Wave-6 Batch 5 (#163-#165): EDITBOX.CNT bounds, create_string native defaults (size=12/shadowMode=-1), numberGraphic zero-sign/tumeruSign/spaceMod', async (t) => {
  // #163: editbox (root 97) enforces EDITBOX.CNT (preset 4, [0,256]), OOB returns '' for op 3 else 0
  const player = makeMockPlayer();
  const cmd = (path, args = [], named = []) => player.command({path, args, named});
  const editCalls = [];
  player.display.editBox = (idx, op) => {
    editCalls.push([idx, op]);
    return op === 3 ? `box-${idx}` : 1;
  };
  assert.equal(await cmd([97, -1, 3, 3]), 'box-3'); // default limit=4 -> idx 3 valid
  assert.equal(await cmd([97, -1, 4, 3]), ''); // OOB get_text -> ''
  assert.equal(await cmd([97, -1, 4, 4]), 0); // OOB is_decided -> 0
  assert.equal(await cmd([97, -1, -1, 3]), ''); // negative OOB -> ''
  assert.deepEqual(editCalls, [[3, 3]]);
  player.game.config.set('EDITBOX.CNT', '2 ; custom');
  assert.equal(await cmd([97, -1, 1, 3]), 'box-1');
  assert.equal(await cmd([97, -1, 2, 3]), '');
  player.game.config.set('EDITBOX.CNT', '999'); // > 256 -> keeps preset 4
  assert.equal(await cmd([97, -1, 3, 3]), 'box-3');

  // #164: object.create_string (39) initializes size=12, MWND colors, shadowMode=-1 (0x5f5100)
  player.game.config.set('MWND.MOJI_COLOR', '7');
  player.game.config.set('MWND.SHADOW_COLOR', '8');
  player.game.config.set('MWND.FUCHI_COLOR', '9');
  await cmd([38, 2, -1, 0, 39], ['hello', 1, 10, 20]);
  const strObj = player.object([38, 2, -1, 0]);
  assert.equal(strObj.text.size, 12);
  assert.equal(strObj.text.spaceX, 0);
  assert.equal(strObj.text.spaceY, 0);
  assert.equal(strObj.text.maxChars, 0);
  assert.equal(strObj.text.color, 7);
  assert.equal(strObj.text.shadowColor, 8);
  assert.equal(strObj.text.outlineColor, 9);
  assert.equal(strObj.text.shadowMode, -1);

  // #165: SiglusDisplay.numberGraphic (0x603c81..0x604197)
  const draws = [];
  const prevDocument = globalThis.document;
  globalThis.document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({
        drawImage: (img, x, y) => draws.push({cut: img.cut, x, y}),
      }),
    }),
  };
  t.after(() => {
    globalThis.document = prevDocument;
  });
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    numberGraphicCache: new Map(),
    objectGraphic: async (_name, cut) => ({
      image: {cut},
      width: 10,
      height: 20,
      x: 0,
      y: 0,
      centerX: 0,
      centerY: 0,
    }),
  });
  // (a) value===0 with dispSign=1 uses cut 12 (not cut 11 '+')
  draws.length = 0;
  await display.numberGraphic('num', {
    value: 0,
    ketaMax: 1,
    dispZero: 0,
    dispSign: 1,
    tumeruSign: 0,
    spaceMod: 0,
    space: 0,
  });
  assert.deepEqual(
    draws.map((d) => [d.cut, d.x]),
    [
      [12, 0],
      [0, 10],
    ],
  );
  // (b) tumeruSign=1 suppressed when dispZero=1 -> '-005' (cut 10 first), NOT '00-5'
  draws.length = 0;
  await display.numberGraphic('num', {
    value: -5,
    ketaMax: 3,
    dispZero: 1,
    dispSign: 0,
    tumeruSign: 1,
    spaceMod: 0,
    space: 0,
  });
  assert.deepEqual(
    draws.map((d) => [d.cut, d.x]),
    [
      [10, 0],
      [0, 10],
      [0, 20],
      [5, 30],
    ],
  );
  // (c) spaceMod=1 with space=0 advances by 0 verbatim (width stays cellW=10, all digits at x=0)
  draws.length = 0;
  const zeroStep = await display.numberGraphic('num', {
    value: 42,
    ketaMax: 2,
    dispZero: 0,
    dispSign: 0,
    tumeruSign: 0,
    spaceMod: 1,
    space: 0,
  });
  assert.equal(zeroStep.width, 10);
  assert.deepEqual(
    draws.map((d) => [d.cut, d.x]),
    [
      [4, 0],
      [2, 0],
    ],
  );
});

test('Wave-6 Batch 6 (#168): SiglusDisplay.loadMessage preserves per-fragment size, penShift, and emoji across checkpoint restore', async (t) => {
  const makeNode = (tag = 'div') => ({
    tagName: tag,
    style: {},
    dataset: {},
    children: [],
    textContent: '',
    hidden: false,
    append(...nodes) {
      this.children.push(...nodes);
    },
    replaceChildren(...nodes) {
      this.children = [...nodes];
    },
    setAttribute() {},
  });
  const prevDocument = globalThis.document;
  globalThis.document = {
    createElement: (tag) => makeNode(tag),
    createTextNode: (data) => ({data}),
  };
  t.after(() => {
    globalThis.document = prevDocument;
  });
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    config: new Map(),
    currentName: '',
    currentText: [],
    ruby: '',
    defaultTextSize: 28,
    messageTextSize: 28,
    textMetrics: {x: 100, y: 200},
    mwndPenOffset: {x: 100, y: 200},
    messageTextColors: new Map(),
    messagePosition: [0, 0],
    windowIndex: 0,
    speaker: makeNode('div'),
    text: makeNode('div'),
    message: makeNode('div'),
    portrait: makeNode('div'),
    root: makeNode('div'),
    mwndLayout: {vertical: false},
    updateSpeakerVisibility() {},
    resetSlide() {},
    paintMessageText() {},
    clearFace() {},
    restoreMessageTextColors() {},
    repPosition() {},
    setMessageSlide() {},
    selectMessageWindow() {},
    setTextSize(s) {
      this.messageTextSize = s;
    },
    name(v) {
      this.currentName = v;
    },
    tableColor: () => undefined,
    finishMessageSlide() {},
  });
  await display.loadMessage({
    name: 'Hero',
    text: [
      {text: 'Big', size: 42, penShift: {x: 5, y: -3}},
      {text: '', emoji: {index: 3, flag: 1, size: 32}, penShift: {x: 2, y: 4}},
      {text: 'Norm', size: 28},
    ],
    index: 0,
    size: 28,
    penOffset: {x: 1, y: 2},
  });
  assert.equal(display.currentText.length, 3);
  assert.equal(display.currentText[0].size, 42);
  assert.deepEqual(display.currentText[0].penShift, {x: 5, y: -3});
  assert.deepEqual(display.currentText[1].emoji, {index: 3, flag: 1, size: 32});
  assert.deepEqual(display.currentText[1].penShift, {x: 2, y: 4});
  assert.equal(display.currentText[2].size, 28);
  assert.equal(display.messageTextSize, 28);
  assert.deepEqual(display.mwndPenOffset, {x: 1, y: 2});
});

test('Wave-6 Batch 7 (#169-#171): VM stringCommand/intlist.clear int32, object.all_eve, and x_rep_eve/tr_eve lifecycle', async () => {
  // #169: SiglusVm.stringCommand (left/right/left_len/right_len int32) & declared intlist.clear int32
  const vm = Object.assign(Object.create(SiglusVm.prototype), {});
  assert.equal(vm.stringCommand('abcd', 2, [0x100000002]), 'ab');
  assert.equal(vm.stringCommand('abcd', 2, [0x80000000]), ''); // int32 -2147483648 -> clamped 0
  assert.equal(vm.stringCommand('abcd', 4, [-0x80000000]), 'abcd'); // (4 - (-2147483648))|0 < 0 -> clamped 0
  assert.equal(vm.stringCommand('abcd', 4, [0x100000002]), 'cd');
  assert.equal(vm.stringCommand('abあ', 7, [0x100000002]), 'ab');
  assert.equal(vm.stringCommand('abあ', 7, [0x80000000]), '');
  assert.equal(vm.stringCommand('abあ', 9, [0x100000002]), 'あ');
  assert.equal(vm.stringCommand('abあ', 9, [0x80000000]), '');
  // Declared intlist.clear int32 via mini VM scene (user property intlist size 4, clear(1.9, 2.9, 0x100000007))
  const buf = [];
  const u8 = (v) => buf.push(v & 0xff);
  const i32 = (v) => buf.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  // Push element [0x7f000000, 8] (userProp 0 . clear) FIRST (stack bottom)
  u8(8); // CD_ELM_POINT
  u8(2);
  i32(10);
  i32(0x7f000000);
  u8(2);
  i32(10);
  i32(8);
  // Push 3 args via services.command([999, 0..2]) returning 1.9, 2.9, 0x100000007
  for (let k = 0; k < 3; k++) {
    u8(8); // CD_ELM_POINT
    u8(2);
    i32(10);
    i32(999);
    u8(2);
    i32(10);
    i32(k);
    u8(48);
    i32(0);
    i32(0);
    i32(0);
    i32(10); // overload=0, argCount=0, namedCount=0, retForm=10
  }
  // Invoke clear(arg0, arg1, arg2): overload=0, argCount=3 (10,10,10), namedCount=0, retForm=0
  u8(48);
  i32(0);
  i32(3);
  i32(10);
  i32(10);
  i32(10);
  i32(0);
  i32(0);
  u8(21);
  i32(0); // CD_RETURN (0 args)
  const clearBytes = new Uint8Array(buf);
  const clearVm2 = new SiglusVm(
    {
      sceneNames: ['test'],
      properties: [11, 4],
      commandScenes: [],
      commandNames: [],
      scene: () => ({
        name: 'test',
        code: clearBytes,
        strings: [],
        labels: [0],
        entries: [0],
        commands: [],
        properties: [],
      }),
    },
    {
      property: () => undefined,
      command: ({path}) => {
        if (path[0] === 999) return [1.9, 2.9, 0x100000007][path[1]];
        return undefined;
      },
      message: () => undefined,
    },
    new AbortController().signal,
  );
  await clearVm2.run('test', 0);
  assert.equal(clearVm2.globals.get('2130706432.-1.0'), undefined);
  assert.equal(clearVm2.globals.get('2130706432.-1.1'), 7);
  assert.equal(clearVm2.globals.get('2130706432.-1.2'), 7);
  assert.equal(clearVm2.globals.get('2130706432.-1.1.9'), undefined);

  // #170 & #171: object.all_eve (91), x_rep_eve (112), tr_eve (72), x_eve (51)
  const player = makeMockPlayer();
  const cmd = (path, args = [], named = []) => player.command({path, args, named});
  const objPath = [38, 2, -1, 0];

  // (a) x_rep_eve loop/turn keeps all_eve.check === 1 even after duration+delay has elapsed
  await cmd([...objPath, 112, 1], [2]);
  await cmd([...objPath, 112, -1, 0, 1], [0, 100, 10, 0, 0]); // loop
  const obj = player.object(objPath);
  obj.offsetEvents.x.get(0).started = performance.now() - 5000;
  assert.equal(await cmd([...objPath, 91, 2]), 1); // all_eve.check must still be 1 for infinite loop!
  // all_eve.end clears movement as well as loop events
  obj.movement = [10, 1000, 0, 0, 0];
  obj.movementStarted = performance.now();
  await cmd([...objPath, 91, 0]);
  assert.equal(obj.movement, undefined);
  assert.equal(await cmd([...objPath, 91, 2]), 0);

  // (b) all_eve.wait under skipping clears finished/skipped one-shot events
  player.skipAllowed = true;
  player.skip = true;
  await cmd([...objPath, 72, 0], [128, 5000, 0, 0]); // tr_eve.set
  assert.equal(await cmd([...objPath, 91, 2]), 1);
  await cmd([...objPath, 91, 1]); // all_eve.wait
  assert.equal(await cmd([...objPath, 91, 2]), 0);

  // (c) x_rep_eve wait_key under skipping deletes the event and returns 1
  await cmd([...objPath, 112, -1, 0, 0], [50.8, 5000.4, 0, 0]);
  assert.equal(obj.positionOffsets.x[0], 50); // int32 truncated
  assert.equal(await cmd([...objPath, 112, -1, 0, 10]), 1); // wait_key returns 1 when skipped
  assert.equal(await cmd([...objPath, 112, -1, 0, 5]), 0); // check is now 0 (deleted)

  // (d) tr_eve.loop replaces prior tr_eve.set opacity so wait does not hang on stale opacity
  player.skip = false;
  await cmd([...objPath, 72, 0], [100, 10000, 0, 0]);
  assert.ok(obj.opacity);
  await cmd([...objPath, 72, 1], [0, 255, 500, 0, 0]); // loop
  assert.equal(obj.opacity, undefined);
  assert.equal(await cmd([...objPath, 72, 4]), 0); // wait on loop does not hang on stale opacity
  assert.equal(await cmd([...objPath, 72, 5]), 1); // loop still active

  // (e) x_eve.loop replaces prior x_eve.set positionEvents.x
  await cmd([...objPath, 51, 0], [100, 10000, 0, 0]);
  assert.ok(obj.positionEvents?.x);
  await cmd([...objPath, 51, 1], [0, 50, 500, 0, 0]);
  assert.equal(obj.positionEvents?.x, undefined);
});

test('Wave-6 Batch 8 (#172-#174): mwnd %d grammar, object.f bit-view commands & rep int32, and excall stage world/effect', async () => {
  // #172: %d prefix grammar in parseButtonSe, parseSpaceHideObjectIds, parseNoSaveObjectIds, parseMwndColors, parseLayerOrders
  const cfg = new Map([
    ['BUTTON.SE.000.HIT', '3 ; hover'],
    ['BUTTON.SE.000.PUSH', '4 ; push'],
    ['BUTTON.SE.000.DECIDE', '5 ; ok'],
    ['OBJECT.001.SPACE_HIDE', '0 ; disabled'],
    ['OBJECT.002.SPACE_HIDE', '1 ; enabled'],
    ['OBJECT.003.SAVE', '0 ; transient'],
    ['OBJECT.004.SAVE', ''],
    ['MWND.MOJI_COLOR', '7 ; white'],
    ['MWND.000.NAME_MOJI_COLOR', '9 ; speaker'],
    ['MWND.ORDER', '250 ; top'],
  ]);
  assert.deepEqual(parseButtonSe(cfg, 0), {hit: 3, push: 4, decide: 5});
  assert.deepEqual([...parseSpaceHideObjectIds(cfg)], [2]);
  assert.deepEqual([...parseNoSaveObjectIds(cfg)], [3]);
  const colors = parseMwndColors(cfg, 0);
  assert.equal(colors.mojiColor, 7);
  assert.equal(colors.nameMojiColor, 9);
  assert.equal(parseLayerOrders(cfg).mwndOrder, 250);

  // #173: object.f bit-view commands (sets/resize/clear/get_size/init) + rep resize/property int32
  const player = makeMockPlayer();
  const cmd = (path, args = [], named = []) => player.command({path, args, named});
  const prop = (path, value) => player.property(path, value);
  const objPath = [38, 2, -1, 0];
  await cmd([...objPath, 111, 2], [2.9]); // resize(2.9) -> int32 2
  assert.equal(await cmd([...objPath, 111, 9]), 2);
  assert.equal(await cmd([...objPath, 111, 7, 9]), 8); // bit8.get_size = 2 * 4 = 8
  await cmd([...objPath, 111, 7, 1], [1, 0x12, 0x34]); // bit8.sets(1, 0x12, 0x34)
  assert.equal(prop([...objPath, 111, 7, -1, 1]), 0x12);
  assert.equal(prop([...objPath, 111, 7, -1, 2]), 0x34);
  await cmd([...objPath, 111, 7, 8], [0, 3, 0xab]); // bit8.clear(0, 3, 0xab)
  assert.equal(prop([...objPath, 111, 7, -1, 0]), 0xab);
  assert.equal(prop([...objPath, 111, 7, -1, 3]), 0xab);
  await cmd([...objPath, 111, 7, 10]); // bit8.init()
  assert.equal(prop([...objPath, 111, 7, -1, 0]), 0);
  await cmd([...objPath, 54, 2], [3.7]); // x_rep.resize(3.7) -> 3
  prop([...objPath, 54, -1, 1], 42.9);
  assert.equal(prop([...objPath, 54, -1, 1]), 42);
  await cmd([...objPath, 141, 2], [2.4]); // tr_rep.resize(2.4) -> 2
  assert.equal(prop([...objPath, 141, -1, 1]), 255);

  // #174: excall.front/back world_list (member 8) and effect_list (member 4) + releaseSystemObjects cleanup
  player.stageEffects = new Map();
  player.applyScreenEffects = () => {};
  await cmd([65, 4]); // excall.alloc
  assert.equal(await cmd([65, 2, 8, 1]), 0); // excall.front.world.create_world -> 0
  prop([65, 2, 8, -1, 0, 0], 123);
  assert.equal(prop([65, 2, 8, -1, 0, 0]), 123);
  assert.equal(await cmd([65, 2, 8, -1, 0, 0]), 123);
  prop([65, 1, 4, -1, 0, 3], 180); // excall.back.effect[0].mono = 180
  assert.equal(prop([65, 1, 4, -1, 0, 3]), 180);
  await cmd([65, 1, 4, -1, 0, 30]); // excall.back.effect[0].init()
  assert.equal(prop([65, 1, 4, -1, 0, 3]), 0);
  prop([65, 1, 4, -1, 0, 3], 99);
  await cmd([65, 5]); // excall.free -> releaseSystemObjects
  assert.equal(prop([65, 2, 8, -1, 0, 0]), 0);
  assert.equal(prop([65, 1, 4, -1, 0, 3]), 0);
});

test('Wave-6 Batch 9 (#177): MSGBK.HISTORY_CNT %d grammar & showHistory native MSGBK presets/parsing', async (t) => {
  const player = makeMockPlayer();
  player.game.config.set('MSGBK.HISTORY_CNT', '128 ; ring');
  assert.equal(player.historyCapacity(), 128);
  player.game.config.set('MSGBK.HISTORY_CNT', '2000'); // > 1024 retains 256
  assert.equal(player.historyCapacity(), 256);
  player.game.config.set('MSGBK.HISTORY_CNT', 'bad'); // retains 256
  assert.equal(player.historyCapacity(), 256);

  // Verify showHistory uses native MSGBK presets (WINDOW_POS=10,10; DISP_MARGIN=20; MOJI_SIZE=24; MESSAGE_POS=30; MOJI_CNT=20; MOJI_SPACE=-1,10)
  const makeNode = (tag = 'div') => {
    const node = {
      tagName: tag,
      style: {cssText: ''},
      dataset: {},
      children: [],
      textContent: '',
      listeners: new Map(),
      append(...nodes) {
        this.children.push(...nodes);
      },
      remove() {},
      focus() {},
      setAttribute() {},
      addEventListener(ev, fn) {
        this.listeners.set(ev, fn);
      },
      removeEventListener() {},
      querySelectorAll: () => [],
    };
    return node;
  };
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = {createElement: (tag) => makeNode(tag)};
  globalThis.window = {addEventListener() {}, removeEventListener() {}};
  t.after(() => {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  });
  const stage = makeNode('div');
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    config: new Map([
      ['MSGBK.BACK_FILE', '"bg_hist"'],
      ['MSGBK.MOJI_SIZE', '28 ; custom'],
    ]),
    files: new Map(),
    width: 1920,
    height: 1080,
    root: stage,
    stage,
    systemLayer: stage,
    signal: new AbortController().signal,
    message: makeNode('div'),
    graphic: async () => ({
      image: {},
      width: 1920,
      height: 1080,
      x: 0,
      y: 0,
      centerX: 0,
      centerY: 0,
    }),
    node: () => makeNode('canvas'),
    tableColor: () => undefined,
    setSystemInput() {},
    preserveStageFocus: (fn) => fn(),
  });
  const promise = display.showHistory(
    [],
    () => {},
    () => false,
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  const overlay = stage.children[0];
  assert.ok(overlay, 'history overlay appended');
  const clip = overlay.children[1];
  const scroll = clip.children[0];
  // left = 10 + 20 = 30px, top = 10 + 20 = 30px, font-size = 28px (%d parsed), line-height = 28 + 10 = 38px, letter-spacing = -1px
  assert.match(clip.style.cssText, /left:30px/);
  assert.match(clip.style.cssText, /top:30px/);
  assert.match(clip.style.cssText, /overflow:hidden/);
  assert.match(scroll.style.cssText, /font-size:28px/);
  assert.match(scroll.style.cssText, /line-height:38px/);
  assert.match(scroll.style.cssText, /letter-spacing:-1px/);
  overlay.onkeydown?.({key: 'Escape', stopPropagation() {}});
  await promise;
});

test('Wave-6 Batch 10 (#178-#180): mask/script/mouse int32 & skip wait_key, object-text odd-size halfwidth advance, CGTABLE2 native record layout', async () => {
  // #178: global.mask int32 + wait_key skip return, script.64.76 int32, mouse.set_pos int32
  const player = makeMockPlayer();
  const cmd = (path, args = [], named = []) => player.command({path, args, named});
  const prop = (path, value) => player.property(path, value);
  const maskOffsets = new Map();
  let moved = null;
  player.maskEvents = new Map();
  player.display.setObjectMaskOffset = (slot, axis, val) => maskOffsets.set(`${slot}.${axis}`, val);
  player.display.getObjectMaskOffset = (slot, axis) => maskOffsets.get(`${slot}.${axis}`) ?? 0;
  player.display.setObjectMaskEvent = () => {};
  player.display.movePointer = (x, y) => {
    moved = [x, y];
  };

  prop([135, -1, 0, 4], 15.9);
  assert.equal(maskOffsets.get('0.x'), 15);
  await cmd([135, -1, 0, 2, 0], [100.7, 5000.9, 10.6, 0]);
  const ev = player.maskEvents.get('0.x');
  assert.equal(ev.duration, 5000);
  assert.equal(ev.delay, 10);
  player.skipAllowed = true;
  player.skip = true;
  player.objectsDirty = false; // The animation has already been presented.
  assert.equal(await cmd([135, -1, 0, 2, 10]), 1); // wait_key returns 1 when skipped
  assert.equal(player.objectsDirty, true, 'skipping a mounted animation redraws the final offset');
  assert.equal(player.maskEvents.has('0.x'), false);
  await cmd([64, 76], [42.8]);
  assert.equal(player.autoModeMojiCnt, 42);
  await cmd([46, 10], [123.9, 456.7]);
  assert.deepEqual(moved, [123, 456]);

  // #179: layoutObjectText halfwidth advance Math.trunc((size + 1) / 2) for odd font sizes (0x604aeb..0x604af7)
  // For size=13, 'A' advances by trunc((13+1)/2) = 7px (NOT 6px); '#2C' starts next run at x=7
  const runs = layoutObjectText('A#2CB', {size: 13, spaceX: 0, color: 1});
  assert.equal(runs[0].x, 0);
  assert.equal(runs[1].x, 7);
  // Size=25 with spaceX=1: 'A' advances by 13 + 1 = 14px; digit-by-digit int32 wrap on #4294967306X -> x=10
  const runs2 = layoutObjectText('A#4294967306XB', {size: 25, spaceX: 1});
  assert.equal(runs2[1].x, 10);

  // #180: parseCgTable CGTABLE2 native layout (codes[5] at +36..+52, codeExistCnt at +56) & signed count <= 0
  const rec = new Uint8Array(60);
  rec.set(Buffer.from('CG_NATIVE', 'ascii'), 0);
  const rdv = new DataView(rec.buffer);
  rdv.setInt32(32, 7, true); // flagNo
  rdv.setInt32(36, 11, true); // codes[0]
  rdv.setInt32(40, 22, true); // codes[1]
  rdv.setInt32(44, 33, true); // codes[2]
  rdv.setInt32(56, 3, true); // codeExistCnt = 3 at offset 56!
  const rawCgm = new Uint8Array(32 + 60);
  rawCgm.set(Buffer.from('CGTABLE2', 'ascii'), 0);
  const hdv = new DataView(rawCgm.buffer);
  hdv.setInt32(16, 1, true);
  hdv.setInt32(20, 0, true);
  rawCgm.set(rec, 32);
  const parsed = parseCgTable(rawCgm);
  assert.equal(parsed.entries[0].flagNo, 7);
  assert.deepEqual(parsed.entries[0].codes, [11, 22, 33]);
  // Signed negative count <= 0 returns empty table instead of throwing (0x689ff7)
  const negCgm = new Uint8Array(32);
  negCgm.set(Buffer.from('CGTABLE2', 'ascii'), 0);
  new DataView(negCgm.buffer).setInt32(16, -5, true);
  assert.deepEqual(parseCgTable(negCgm).entries, []);
});

test('wipe only closes the message window when its (order, layer) is inside the wipe range (1.1.141.3 0x616060)', async () => {
  let closeCalls = 0;
  const player = makeMockPlayer();
  player.game.config.set('MWND.ORDER', '2');
  player.display.closeMessage = () => {
    closeCalls++;
  };
  player.display.finishWipe = () => false;
  player.display.show = async () => {};
  player.display.syncObjectButtonGroups = () => {};
  player.display.setScreenEffect = () => {};
  player.display.setScreenEffects = () => {};
  player.display.setMessageTextColor = () => {};
  player.messageFaces.set(
    0,
    new Map([[0, {name: 'face0', frames: [], x: 0, y: 0, visible: true, pattern: 0}]]),
  );
  player.pendingText = true;
  player.pageVoices = [1001];

  // Sprite-only wipe (startOrder=0, endOrder=0): MWND.ORDER=2 is outside range -> must stay open!
  await player.command({
    path: [7],
    args: [0, 250, 0, [], 0, 0, 0, 2000, 1],
    named: [0, 1, 2, 3, 4, 5, 6, 7, 8],
    scene: '010',
    line: 162,
  });
  assert.equal(closeCalls, 0, 'sprite wipe (order 0..0) must not close MWND at order 2');
  assert.equal(player.pendingText, true);
  assert.equal(player.messageFaces.has(0), true);
  assert.deepEqual(player.pageVoices, [1001]);

  // Dynamic mwnd order override inside range (order=0, layer=100) -> wipe (order 0..0, layer 0..2000) closes it
  await player.command({path: [38, 3, -1, 0, 11], args: [0], named: [], scene: '010', line: 163});
  await player.command({path: [38, 3, -1, 0, 10], args: [100], named: [], scene: '010', line: 164});
  await player.command({
    path: [7],
    args: [0, 250, 0, [], 0, 0, 0, 2000, 1],
    named: [0, 1, 2, 3, 4, 5, 6, 7, 8],
    scene: '010',
    line: 165,
  });
  assert.equal(closeCalls, 1, 'wipe covering overridden mwnd (order=0, layer=100) must close MWND');
  assert.equal(player.pendingText, false);
  assert.equal(player.messageFaces.has(0), false);
  assert.deepEqual(player.pageVoices, []);

  // Restore order=2 and verify wipe_all (root 23, default endOrder=INT32_MAX) closes MWND
  await player.command({path: [38, 3, -1, 0, 11], args: [2], named: [], scene: '010', line: 166});
  player.pendingText = true;
  player.pageVoices = [1002];
  await player.command({path: [23], args: [0, 250], named: [], scene: '010', line: 167});
  assert.equal(closeCalls, 2, 'wipe_all covers MWND.ORDER=2 and closes MWND');
  assert.equal(player.pendingText, false);
  assert.deepEqual(player.pageVoices, []);
});

test('create_copy_from + wipe never replays finished or rewinds in-progress front events, while anchoring new back events', async () => {
  const origNow = performance.now;
  let fakeNow = 10_000;
  performance.now = () => fakeNow;
  try {
    const player = makeMockPlayer();
    player.cgTable = new Map();
    player.stageEffects = new Map();
    player.game.config.set('MWND.ORDER', '2');
    player.display.objectGraphic = async (name, pattern) => ({
      name,
      pattern,
      width: 100,
      height: 100,
      x: 0,
      y: 0,
      centerX: 50,
      centerY: 50,
    });
    player.display.finishWipe = () => false;
    player.display.show = async () => {};
    player.display.showSystemObjects = async () => {};
    player.display.syncObjectButtonGroups = () => {};
    player.display.setScreenEffect = () => {};
    const cmd = (path, args = [], named = []) =>
      player.command({path, args, named, scene: '010_プロローグ0701', line: 156});

    // 1. Prepare sprite on back with x_eve (1160 -> 1260 over 2000ms) and tr_eve (0 -> 255 over 1000ms)
    await cmd([37, 2, -1, 7, 38], ['bs3_rk21_01', 1, 1160, 0]);
    await cmd([37, 2, -1, 7, 51, 0], [1260, 2000, 0, 2]);
    await cmd([37, 2, -1, 7, 72, 0], [255, 1000, 0, 0, 0]);
    // Unanchored back event reports active even if wall clock advances before wipe
    fakeNow = 15_000;
    assert.equal(
      await cmd([37, 2, -1, 7, 51, 5]),
      1,
      'back-stage x_eve does not expire before wipe',
    );

    // Wipe back -> front at t=15_000: both events anchor at 15_000
    await cmd([7], [0, 1000, 0, [], 0, 0, 0, 2000, 1], [0, 1, 2, 3, 4, 5, 6, 7, 8]);
    let front7 = player.objects[0].get(7);
    assert.equal(front7.positionEvents.x.started, 15_000);
    assert.equal(front7.intEvents.get('ch:51').started, 15_000);
    assert.equal(front7.opacityStarted, 15_000);

    // 2. Click mid-pan at t=15_800 (tr_eve at 800/1000, x_eve at 800/2000):
    //    $$change_bs_face copies front -> back, changes file, and adds a new y_eve on back
    fakeNow = 15_800;
    await cmd([37, 2, -1, 7, 41], [[38, 2, -1, 7]]);
    await cmd([37, 2, -1, 7, 53], ['bs3_rk21_05']);
    await cmd([37, 2, -1, 7, 64, 0], [50, 500, 0, 0]);
    fakeNow = 15_900;
    await cmd([7], [0, 250, 0, [], 0, 0, 0, 2000, 1], [0, 1, 2, 3, 4, 5, 6, 7, 8]);
    front7 = player.objects[0].get(7);
    // Copied in-progress x_eve and opacity keep their original t=15_000 clock (NO rewind!)
    assert.equal(
      front7.positionEvents.x.started,
      15_000,
      'in-progress x_eve must not rewind on create_copy_from + wipe',
    );
    assert.equal(front7.intEvents.get('ch:51').started, 15_000);
    assert.equal(
      front7.opacityStarted,
      15_000,
      'in-progress tr_eve must not rewind on create_copy_from + wipe',
    );
    // Brand-new y_eve created on back anchors cleanly at wipeNow=15_900
    assert.equal(
      front7.positionEvents.y.started,
      15_900,
      'new back-stage y_eve anchors at wipeNow',
    );

    // 3. After all one-shot events finish (t=20_000), another $$change_bs_face (create_copy_from + wipe)
    //    must prune them completely and NEVER replay them!
    fakeNow = 20_000;
    await cmd([37, 2, -1, 7, 41], [[38, 2, -1, 7]]);
    await cmd([37, 2, -1, 7, 53], ['bs3_rk21_06']);
    await cmd([7], [0, 250, 0, [], 0, 0, 0, 2000, 1], [0, 1, 2, 3, 4, 5, 6, 7, 8]);
    front7 = player.objects[0].get(7);
    assert.equal(
      front7.positionEvents,
      undefined,
      'completed x_eve/y_eve must not replay after create_copy_from + wipe',
    );
    assert.equal(
      front7.opacity,
      undefined,
      'completed tr_eve must not replay after create_copy_from + wipe',
    );
    assert.equal(front7.intEvents.size, 0, 'completed intEvents must be pruned');

    // 4. intEvent.check (op=5) clears companion DOM animation on expiry
    await cmd([38, 2, -1, 7, 51, 0], [1300, 200, 0, 0]);
    assert.ok(player.objects[0].get(7).positionEvents?.x);
    fakeNow = 20_300;
    assert.equal(await cmd([38, 2, -1, 7, 51, 5]), 0);
    assert.equal(
      player.objects[0].get(7).positionEvents?.x,
      undefined,
      'expired x_eve.check must clear positionEvents.x',
    );

    // 5. EXCALL wipe promotes EXCALL stageEffects (65.2.* -> 65.1.*) and respects anchored copied events
    player.excallAllocated = true;
    player.systemObjects = new Map();
    player.systemBackObjects = new Map();
    await cmd([65, 2, 4, -1, 0, 19, 0], [128, 300, 0, 0]); // back excall effect bright_eve
    assert.equal(player.stageEffects.has('65.2.0'), true);
    fakeNow = 21_000;
    await cmd([7], [0, 100], [0, 1]);
    assert.equal(player.stageEffects.has('65.2.0'), false, 'EXCALL wipe clears back excall effect');
    assert.equal(
      player.stageEffects.get('65.1.0')?.props.get(5),
      128,
      'EXCALL wipe promotes back excall effect to front',
    );
    assert.equal(player.stageEffects.get('65.1.0')?.events.get(19)?.started, 21_000);
  } finally {
    performance.now = origNow;
  }
});

test('refreshObjects waits for an in-flight non-blocking wipe show() to mount instead of cancelling the crossfade', async () => {
  const {SiglusDisplay} = await import('../dist/engines/siglus/display.js');
  let resolveShowDraw;
  let drawCount = 0;
  let wipeStarted = false;
  let replacedInPlace = null;
  let finishWipeCalls = 0;
  let wipeAnimResolve;
  const wipingLayer = {
    isConnected: true,
    style: {backgroundColor: '', isolation: '', removeProperty() {}},
    children: [{inert: false}],
    querySelector: () => null,
    replaceChildren: (...nodes) => {
      replacedInPlace = nodes;
    },
    animate: () => {
      wipeStarted = true;
      return {
        playState: 'running',
        currentTime: 0,
        finished: new Promise((resolve) => {
          wipeAnimResolve = resolve;
        }),
        finish() {
          finishWipeCalls++;
          this.playState = 'finished';
          wipeAnimResolve?.();
        },
      };
    },
  };
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    signal: new AbortController().signal,
    stageGeneration: 0,
    refreshGeneration: 0,
    wipeAnimations: [],
    pendingEffects: new Set(),
    layers: {children: [], append() {}},
    cast: {replaceChildren() {}, parentElement: null},
    stageContent: {},
    root: {dataset: {}},
    objectLayer: {isConnected: true},
    finishCastTransition: async () => {},
    placeStageRectangles: () => {},
    preserveStageFocus: (fn) => fn(),
    syncHoverAfterDomUpdate: () => {},
    drawObjects: () => {
      drawCount++;
      if (drawCount === 1) {
        return new Promise((resolve) => {
          resolveShowDraw = () => resolve(wipingLayer);
        });
      }
      return Promise.resolve({children: ['refreshed-node']});
    },
  });

  // Start a wait=0 250ms wipe whose drawObjects() is still resolving asynchronously
  const showPromise = display.show([], 250, () => {});
  await Promise.resolve();
  assert.equal(wipeStarted, false);

  // A frame_action triggers refreshObjects() before show() finishes drawObjects()
  const refreshPromise = display.refreshObjects([], () => {});
  await Promise.resolve();
  assert.equal(
    display.stageGeneration,
    1,
    'refreshObjects must wait for pending wipe mount instead of bumping stageGeneration',
  );

  // Now show() finishes drawObjects() and mounts the wipe; refreshObjects() updates in place!
  resolveShowDraw();
  await refreshPromise;
  assert.equal(wipeStarted, true, 'non-blocking wipe animation must still start');
  assert.equal(finishWipeCalls, 0, 'refreshObjects must not abort the running wipe');
  assert.deepEqual(replacedInPlace, ['refreshed-node']);

  wipeAnimResolve();
  await showPromise;
});

test('updateLayerObjectPositions uses fast path once one-shot positionEvents expire', async () => {
  const {SiglusDisplay} = await import('../dist/engines/siglus/display.js');
  const now = performance.now();
  const obj = {
    name: 'sprite',
    frames: [],
    x: 200,
    y: 100,
    visible: true,
    pattern: 0,
    positionEvents: {x: {from: 100, started: now - 5000, time: {duration: 200, delay: 0}}},
    intEvents: new Map([
      [
        'ch:51',
        {
          mode: 0,
          from: 100,
          target: 200,
          duration: 200,
          delay: 0,
          easing: 0,
          started: now - 5000,
          endAt: now - 4800,
        },
      ],
    ]),
  };
  const el = {
    style: {left: '100px', top: '100px'},
    querySelector: () => null,
  };
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    positionTargets: new WeakMap([[el, {object: obj, originX: 0, originY: 0}]]),
  });
  const layer = {
    isConnected: true,
    querySelectorAll: () => [el],
  };
  assert.equal(display.updateLayerObjectPositions(layer, new Set([obj])), true);
  assert.equal(el.style.left, '200px');

  // While active, fast path must still bail out to full render so WAAPI animation plays
  obj.positionEvents.x.started = now;
  assert.equal(display.updateLayerObjectPositions(layer, new Set([obj])), false);
});

test('releaseSystemObjects always clears EXCALL state even when frame_action end cannot suspend or throws', async () => {
  const player = makeMockPlayer({
    excallAllocated: true,
    systemObjects: new Map([[1, makeBaseObject()]]),
    systemBackObjects: new Map([[2, makeBaseObject()]]),
    systemFrontObjects: new Map([[3, makeBaseObject()]]),
    excallFlags: new Map([[0, 42]]),
    excallJoypadModeOverride: 1,
    activeGroups: new Set([100001]),
    cancelGroups: new Set([100001]),
    groupProps: new Map([['65.1.6.-1.1.14', 1]]),
    worldsByPage: new Map([
      [651, [{id: 0}]],
      [38, [{id: 0}]],
    ]),
    stageEffects: new Map([['65.1.0', {props: new Map(), events: new Map()}]]),
    frameActions: new Map([
      ['65.52', {path: [65, 52], scene: '__sys_config', command: '$end_cb', args: [], endTime: -1}],
      [
        '65.1.2.-1.0.52',
        {
          path: [65, 1, 2, -1, 0, 52],
          scene: '__sys_config',
          command: '$end_cb2',
          args: [],
          endTime: 100,
        },
      ],
    ]),
    frameActionCounters: new Map([
      ['65.52', {start: 0, from: 0}],
      ['65.1.2.-1.0.52', {start: 0, from: 0}],
    ]),
    game: {
      config: new Map(),
      pack: {
        commandNames: ['$end_cb', '$end_cb2'],
        scene: () => ({commandNames: []}),
      },
    },
    vm: {
      canSuspend: false,
      callScene: async () => {
        throw new Error('should not be invoked when canSuspend is false');
      },
    },
  });

  await player.releaseSystemObjects();
  assert.equal(player.excallAllocated, false);
  assert.equal(player.systemObjects, undefined);
  assert.equal(player.systemBackObjects, undefined);
  assert.equal(player.systemFrontObjects, undefined);
  assert.equal(player.excallFlags.size, 0);
  assert.equal(player.excallJoypadModeOverride, -1);
  assert.equal(player.activeGroups.size, 0);
  assert.equal(player.cancelGroups.size, 0);
  assert.equal(player.frameActions.size, 0);
  assert.equal(player.worldsByPage.has(651), false);
  assert.equal(player.worldsByPage.has(38), true);

  // Also verify cleanup still runs when a live end callback throws (e.g. abort/save-load unwind)
  player.excallAllocated = true;
  player.systemObjects = new Map([[1, makeBaseObject()]]);
  player.excallFlags.set(0, 7);
  player.frameActions.set('65.52', {
    path: [65, 52],
    scene: '__sys_config',
    command: '$end_cb',
    args: [],
    endTime: -1,
  });
  player.frameActions.set('65.1.52', {
    path: [65, 1, 52],
    scene: '__sys_config',
    command: '$end_cb2',
    args: [],
    endTime: -1,
  });
  player.vm = {
    canSuspend: true,
    callScene: async () => {
      throw new Error('simulated unwind');
    },
  };
  await assert.rejects(() => player.releaseSystemObjects(), /simulated unwind/);
  assert.equal(player.excallAllocated, false);
  assert.equal(player.systemObjects, undefined);
  assert.equal(player.excallFlags.size, 0);
  assert.equal(player.frameActions.size, 0);
});

test('syscom 235 (return_to_menu) and restoreSave clear autoSkipEnabled, scriptBgmFade, stageEffects, and maskEvents', async () => {
  let scriptBgmFadeCalls = [];
  let restoredMasks = null;
  let endEffectCalls = 0;
  let returnedToMenu = false;
  const player = makeMockPlayer({
    pcmEvents: new Map(),
    autoSkipEnabled: true,
    readSkipEnabled: true,
    autoEnabled: true,
    scriptBgmFade: true,
    scriptFlag68: true,
    scriptMsgBackDisabled: true,
    scriptMouseCursorHideOnoff: 1,
    scriptMouseCursorHideTime: 2500,
    stageEffects: new Map([['38.0', {props: new Map([[3, 128]]), events: new Map()}]]),
    maskEvents: new Map([
      [
        '0.x',
        {mode: 0, from: 0, target: 100, duration: 500, delay: 0, easing: 0, started: 0, endAt: 500},
      ],
    ]),
    worldsByPage: new Map([[38, [{id: 0}]]]),
    btnSelItemsByPage: new Map([[38, [{name: 'item'}]]]),
    audio: {
      setScriptBgmFade: (enabled) => scriptBgmFadeCalls.push(enabled),
      resetPlayback() {},
    },
    vm: {
      returnToMenu: () => {
        returnedToMenu = true;
        throw new Error('RETURN_TO_MENU');
      },
    },
  });
  player.display.restoreObjectMasks = async (masks) => {
    restoredMasks = masks;
  };
  player.display.endEffect = () => {
    endEffectCalls++;
  };
  player.display.setScreenEffect = () => {};
  player.display.setScreenEffects = () => {};
  player.display.closeMessage = () => {};
  player.display.clearMessageFilterFiles = () => {};
  player.display.clearMessageFrameFiles = () => {};
  player.display.setScenePaused = () => {};
  player.display.setMessageDisplayed = () => {};
  player.display.stage = {style: {}};

  await assert.rejects(
    () => player.command({path: [63, 235], args: [0, 0], named: [], scene: '010', line: 1}),
    /RETURN_TO_MENU/,
  );
  assert.equal(returnedToMenu, true);
  assert.equal(player.autoSkipEnabled, false);
  assert.equal(player.readSkipEnabled, false);
  assert.equal(player.autoEnabled, false);
  assert.equal(player.scriptBgmFade, false);
  assert.deepEqual(scriptBgmFadeCalls, [false]);
  assert.equal(player.scriptFlag68, false);
  assert.equal(player.scriptMsgBackDisabled, false);
  assert.equal(player.scriptMouseCursorHideOnoff, -1);
  assert.equal(player.scriptMouseCursorHideTime, -1);
  assert.equal(player.stageEffects.size, 0);
  assert.equal(player.maskEvents.size, 0);
  assert.equal(player.worldsByPage.size, 0);
  assert.equal(player.btnSelItemsByPage.size, 0);
  assert.deepEqual(restoredMasks, []);
  assert.equal(endEffectCalls, 1);
});

test('170-op anemoi audit fixes: syscom 228/310 pendingLoadWipe, mwnd button x_eve int32 & end, and object.mask int32', async () => {
  // 1. syscom 228 (return_to_sel, 0x66c8f0) & syscom 310 (msg_back_load, 0x66c750) wire arg2 -> pendingLoadWipe
  let loadedSave = null;
  let returnedFromHost = 0;
  const fakeSave = {
    vm: {globals: [], frames: []},
    stage: [],
    message: {index: 0, frame: 0, open: false, hidden: false, name: '', text: []},
  };
  const player = makeMockPlayer({
    systemCallDepth: 1,
    selectionSaves: [fakeSave],
    historyTarget: fakeSave,
    vm: {
      returnFromHostScene: () => {
        returnedFromHost++;
      },
    },
    loadSave: (s) => {
      loadedSave = s;
    },
  });
  await player.command({path: [63, 228], args: [0, 0, 1], named: [], scene: '010', line: 1});
  assert.equal(
    player.pendingLoadWipe,
    true,
    'syscom 228 arg2=1 must set pendingLoadWipe (0x66c92a)',
  );
  assert.equal(player.selectedSave, fakeSave);
  assert.equal(returnedFromHost, 1);

  player.pendingLoadWipe = false;
  player.selectedSave = undefined;
  await player.command({path: [63, 310], args: [0, 0, 1], named: [], scene: '010', line: 2});
  assert.equal(
    player.pendingLoadWipe,
    true,
    'syscom 310 arg2=1 must set pendingLoadWipe (0x66c87d)',
  );
  assert.equal(player.selectedSave, fakeSave);
  assert.equal(returnedFromHost, 2);

  // 2. mwnd.button.x_eve (38.3.-1.0.32.-1.2.51.{7,3}): int32 truncation & op 3 end
  const offsetCalls = [];
  const endCalls = [];
  player.display.offsetMessageButton = (w, b, axis, val, timing) =>
    offsetCalls.push({w, b, axis, val, timing});
  player.display.endMessageButtonPositionEvent = (w, b, axis) => endCalls.push({w, b, axis});
  await player.command({
    path: [38, 3, -1, 0, 32, -1, 2, 51, 7],
    args: [12.9, 250.7, -50.8, 1.9],
    named: [],
    scene: '010',
    line: 3,
  });
  assert.deepEqual(offsetCalls[0], {
    w: 0,
    b: 2,
    axis: 'x',
    val: 12,
    timing: {
      duration: 250,
      delay: -50,
      easing: 'cubic-bezier(0.3333333333, 0, 0.6666666667, 0.3333333333)',
      fill: 'backwards',
    },
  });
  await player.command({
    path: [38, 3, -1, 0, 32, -1, 2, 51, 3],
    args: [],
    named: [],
    scene: '010',
    line: 4,
  });
  assert.deepEqual(endCalls, [{w: 0, b: 2, axis: 'x'}]);

  // 3. object.mask (prop 145, 0x55a0e2) truncates to signed int32
  player.objects[1].set(0, makeBaseObject());
  player.property([37, 2, -1, 0, 145], 3.9);
  assert.equal(player.property([37, 2, -1, 0, 145]), 3);
  player.property([37, 2, -1, 0, 145], 0x1_0000_0002);
  assert.equal(player.property([37, 2, -1, 0, 145]), 2);
  assert.equal(loadedSave, null);
});

test('Pillar2 #22: counter range paths truncate fractional elapsed (1.1.141.3 0x5c91e0)', async (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const player = makeMockPlayer();
  const call = (path, ...args) => player.command({path, args, named: []});
  // start_frame_loop from=0,to=3,dur=10 at t=1000. Native elapsed field is
  // int32 (movd/cvtdq2pd at 0x5c9213): at 1096.7ms elapsed truncates to
  // 1096, q=trunc(1096*3/10)=328, 328%3=1 (float elapsed would give 2).
  await call([40, -1, 5, 12], 0, 3, 10);
  now = 1000 + 1096.7;
  assert.equal(await call([40, -1, 5, 1]), 1, 'loop get truncates elapsed to int ms');
  now = 1000 + 1096;
  assert.equal(await call([40, -1, 5, 1]), 1, 'integer elapsed control');
  now = 1000 + 1099.9;
  assert.equal(await call([40, -1, 5, 1]), 2, 'trunc 1099: q=329, 329%3=2');
});

test('Pillar2 #33/#119: keyboard hold sweep initializes rotate timestamps; keylist.clear zeroes holds (1.1.141.3 0x6c0c00/0x6c0ba0)', (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    keys: [
      {down: false, pending: [], hold: undefined},
      {down: false, pending: [], hold: undefined},
    ],
    vkDown: new Set(),
    vkPressed: new Set(),
    vkReleased: new Set(),
    vkSampledPressed: new Set(),
    vkSampledReleased: new Set(),
    disabledShortcutKeys: new Set(),
    sampledWheel: 0,
    wheelDelta: 0,
  });
  // Native sweep runs every sample (256 entries), so timestamps exist
  // before the key is first pressed: press at t=16 credits delta since
  // the t=0 sweep, reaching 500ms three frames earlier than lazy init.
  display.sampleKeyInput();
  now = 1016;
  display.recordKeyInput({target: null, keyCode: 13, type: 'keydown'});
  display.sampleKeyInput();
  now = 1500;
  display.sampleKeyInput();
  assert.equal(
    display.virtualKeyState(13, 16),
    1,
    'swept entry accumulates from t=1000 (500ms at t=1500)',
  );
  // keylist.clear zeroes accum/state/downFlag/timestamps (0x6c0ba0).
  display.clearKeyInput();
  display.sampleKeyInput();
  assert.equal(display.virtualKeyState(13, 16), 0, 'clear resets the hold accumulator');
  now = 1900;
  display.sampleKeyInput();
  assert.equal(
    display.virtualKeyState(13, 16),
    0,
    '400ms after clear is below the 500ms threshold',
  );
  now = 2000;
  display.sampleKeyInput();
  assert.equal(display.virtualKeyState(13, 16), 1, 'fresh 500ms accumulates after clear');
});

test('Pillar2 #33: joypad hold sweep initializes timestamps before first press', (t) => {
  const {SiglusJoypad: Joypad} = {SiglusJoypad};
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const pad = new Joypad();
  const buttons = Array.from({length: 16}, () => ({pressed: false, value: 0}));
  const gamepad = {mapping: 'standard', axes: [0, 0, 0, 0], buttons};
  pad.sample(gamepad);
  now = 1016;
  buttons[12].pressed = true; // standardButtons[0] -> joypad code 0
  pad.sample(gamepad);
  now = 1500;
  pad.sample(gamepad);
  assert.equal(pad.state(0, 16), 1, 'joypad hold accumulates from the pre-press sweep');
});

test('Pillar2 #88/#89/#91: negative/huge vector resize counts throw like native length_error, size unchanged', async () => {
  const player = makeMockPlayer({
    saves: new Map([[0, {thumbnail: new Uint8Array([1])}]]),
    cgTable: new Map(),
    cgFlags: new Map(),
  });
  const cmd = (id, tail, args = [], named = []) =>
    player.objectCommand({path: [37, 2, -1, id, ...tail], args, named, scene: 's0'});
  const prop = (id, tail, val) => player.property([37, 2, -1, id, ...tail], val);
  await cmd(6, [38], ['spr', 1, 0, 0, 2]);
  const obj = player.objects[1].get(6);

  // object.f.resize (0x560cd0 -> 0x562350, max 0x3fffffff unsigned)
  await cmd(6, [111, 2], [3]);
  assert.equal(obj.flags.length, 3);
  await assert.rejects(cmd(6, [111, 2], [-1]), /vector too long/);
  assert.equal(obj.flags.length, 3, 'failed f.resize leaves flags unchanged');
  await assert.rejects(cmd(6, [111, 2], [0x40000000]), /vector too long/);
  assert.equal(obj.flags.length, 3);

  // object.tr_rep.resize (0x561640 -> 0x562970, max 0x5d1745d unsigned)
  await cmd(6, [141, 2], [2]);
  assert.equal(obj.trOffsets.length, 2);
  await assert.rejects(cmd(6, [141, 2], [-1]), /vector too long/);
  assert.equal(obj.trOffsets.length, 2, 'failed tr_rep.resize leaves offsets unchanged');
  assert.deepEqual([prop(6, [141, -1, 0]), prop(6, [141, -1, 1])], [255, 255]);

  // object.tr_rep_eve resize count (command 140 op 1, same 44-byte leaf)
  await cmd(6, [140, 1], [2]);
  await assert.rejects(cmd(6, [140, 1], [-5]), /vector too long/);
  assert.equal(obj.offsetEventCounts.tr, 2);

  // object.frame_action_ch.resize (0x5618d0 -> 0x5627b0, max 0x5b87dd)
  await cmd(6, [115, 1], [2]);
  assert.equal(obj.frameActionChannelCount, 2);
  await assert.rejects(cmd(6, [115, 1], [-1]), /vector too long/);
  assert.equal(
    obj.frameActionChannelCount,
    2,
    'failed frame_action_ch.resize leaves count unchanged',
  );
  await assert.rejects(cmd(6, [115, 1], [0x5b87de]), /vector too long/);
});

test('Pillar2 #58: save/quick_save overwrite confirmation gate (1.1.141.3 0x66bc70/0x66bf30 -> 0x61ab30)', async () => {
  const player = makeMockPlayer();
  player.game.config.set('SAVE.CNT', '3');
  player.game.config.set('QUICK_SAVE.CNT', '2');
  player.game.config.set('END_SAVE.CNT', '1');
  player.savePoint = {version: 1, title: 'SP'};
  player.root = {dataset: {}};
  player.writeSlot = async (map, idx, save) => {
    map.set(idx, save);
  };
  const cmd = (path, ...args) => player.command({path, args, named: []});
  player.dialogConfirmEnabled = true; // mock bypasses ctor field init
  player.saves.set(0, {version: 1, title: 'OLD'});

  let asked = 0;
  player.saveOverwriteConfirm = () => {
    asked++;
    return false;
  };
  // arg1=1 + occupied slot + decline -> return 0, no write (IDNO at 0x66bfef).
  assert.equal(await cmd([63, 249], 0, 1, 0), 0, 'declined overwrite returns 0');
  assert.equal(asked, 1);
  assert.equal(player.saves.get(0).title, 'OLD', 'declined overwrite leaves the slot intact');

  // Confirming proceeds and overwrites.
  player.saveOverwriteConfirm = () => true;
  assert.equal(await cmd([63, 249], 0, 1, 0), 1);
  assert.equal(player.saves.get(0).title, 'SP');

  // arg1=0 never prompts (caller EDX gate at 0x56ad95).
  player.saveOverwriteConfirm = () => {
    asked++;
    return false;
  };
  const before = asked;
  assert.equal(await cmd([63, 249], 0, 0, 0), 1, 'arg1=0 skips the prompt entirely');
  assert.equal(asked, before);

  // Confirmation-dialog flag off (syscom 80 -> +0x19b) skips the prompt.
  player.dialogConfirmEnabled = false;
  assert.equal(await cmd([63, 249], 0, 1, 0), 1);
  assert.equal(asked, before, 'dialogConfirmEnabled=false skips the prompt');
  player.dialogConfirmEnabled = true;

  // quick_save (member 18) shares the gate; empty slot never prompts.
  assert.equal(await cmd([63, 18], 1, 1, 0), 1, 'empty quick slot writes without prompting');
  assert.equal(asked, before);
  player.saveOverwriteConfirm = () => false;
  assert.equal(await cmd([63, 18], 1, 1, 0), 0, 'occupied quick slot prompts and declines');
});

test('Pillar2 #246: global.message_box host hook + ID normalization (1.1.141.3 0x61aae0 -> 0x5698a8)', async () => {
  const player = makeMockPlayer();
  player.game.title = 'Test Title';
  const cmd = (path, ...args) => player.command({path, args, named: []});
  const seen = [];
  player.messageBox = {
    messageBox: async (text, caption, type) => {
      seen.push([text, caption, type]);
      return 2; // IDCANCEL
    },
  };
  assert.equal(await cmd([0], 'hello'), 1, 'IDCANCEL normalizes to 1 (0x5698a8)');
  assert.deepEqual(seen, [['hello', 'Test Title', 0]]);
  player.messageBox = {
    messageBox: async (text) => {
      seen.push([text]);
      return 1; // IDOK
    },
  };
  assert.equal(await cmd([0], 42), 0, 'IDOK normalizes to 0; int arg formatted decimal');
  assert.deepEqual(seen.at(-1), ['42']);
  delete player.messageBox;
  assert.equal(
    await cmd([0], 'no host'),
    0,
    'no host returns the OK normalization without a dialog',
  );
});

test('Pillar2 #390-#394: intlist bit-view index multiply wraps in int32 (1.1.141.3 0x5d2840 leal)', async () => {
  const player = makeMockPlayer({cgTable: new Map(), cgFlags: new Map()});
  const cmd = (id, tail, args = [], named = []) =>
    player.objectCommand({path: [37, 2, -1, id, ...tail], args, named, scene: 's0'});
  const prop = (id, tail, val) => player.property([37, 2, -1, id, ...tail], val);
  await cmd(6, [38], ['spr', 1, 0, 0, 2]);
  await cmd(6, [111, 2], [4]); // f.resize(4 words)
  await cmd(6, [111, 10]); // f.init()
  const raw = () => prop(6, [111, -1, 0]) | 0;
  // .b16 idx=0x10000000: bitPos wraps to 0 -> word0 low halfword.
  prop(6, [111, 6, -1, 0x10000000], 0x1234);
  assert.equal(raw() & 0xffff, 0x1234, '.b16 wrap stores into word 0');
  assert.equal(prop(6, [111, 6, -1, 0x10000000]), 0x1234, '.b16 wrap reads back');
  // .b8 idx=0x20000000 -> word0 low byte.
  prop(6, [111, 7, -1, 0x20000000], 0xab);
  assert.equal(raw() & 0xff, 0xab, '.b8 wrap stores into word 0');
  // .b4 idx=0x40000000 -> word0 bits 0..3.
  prop(6, [111, 5, -1, 0x40000000], 0x9);
  assert.equal(raw() & 0xf, 0x9, '.b4 wrap stores into word 0');
  // .b2 idx=INT_MIN: bitPos wraps to 0 -> word0 bits 0..1.
  prop(6, [111, 4, -1, -2147483648], 2);
  assert.equal(raw() & 3, 2, '.b2 wrap stores into word 0');
  // Negative control: bitPos stays negative for idx=-1 at width 16 -> no store.
  const before = raw();
  prop(6, [111, 6, -1, -1], 0xffff);
  assert.equal(raw(), before, 'negative bitPos stores nothing');
});

test('Pillar2 #390-bulk: object.f bit bulk ops wrap through the setter leaves (0x55d3d0 loops)', async () => {
  const player = makeMockPlayer({cgTable: new Map(), cgFlags: new Map()});
  const cmd = (id, tail, args = [], named = []) =>
    player.objectCommand({path: [37, 2, -1, id, ...tail], args, named, scene: 's0'});
  const prop = (id, tail, val) => player.property([37, 2, -1, id, ...tail], val);
  await cmd(6, [38], ['spr', 1, 0, 0, 2]);
  await cmd(6, [111, 2], [4]); // f.resize(4 words)
  await cmd(6, [111, 10]); // f.init()
  const raw = () => prop(6, [111, -1, 0]) | 0;
  // Bulk set (.b4 op1) at start=0x40000000: native loop 0x55d831 calls leaf
  // 0x5d2840 whose bitPos wraps to 0 -> word0 bits 0..3.
  await cmd(6, [111, 5, 1], [0x40000000, 0x9]);
  assert.equal(raw() & 0xf, 0x9, 'bulk .b4 set wraps into word 0');
  // Bulk clear (.b8 op8) over the wrapping range stores through the same leaf.
  await cmd(6, [111, 7, 8], [0x20000000, 0x20000000, 0x5a]);
  assert.equal(raw() & 0xff, 0x5a, 'bulk .b8 clear wraps into word 0 low byte');
  // Large positive range (0..0x7fffffff) must not int32-overflow count to negative.
  await cmd(6, [111, 7, 8], [0, 0x7fffffff, 0x3c]);
  assert.equal(
    raw() & 0xff,
    0x3c,
    'bulk .b8 fill handles 0..0x7fffffff without int32 count overflow',
  );
});

test('Pillar2 #446: bare #S/#C reset to object defaults in layoutObjectText (0x5efd60/0x5eff20)', () => {
  const runs = layoutObjectText('#5SA#SB', {size: 20, color: 7});
  assert.equal(runs.length, 2);
  assert.equal(runs[0].text, 'A');
  assert.equal(runs[0].size, 5);
  assert.equal(runs[1].text, 'B');
  assert.equal(runs[1].size, 20, 'bare #S resets size to format default (0x5effec)');
  const colored = layoutObjectText('#3CA#CB', {size: 20, color: 7});
  assert.equal(colored[0].color, 3);
  assert.equal(colored[1].text, 'B');
  assert.equal(colored[1].color, 7, 'bare #C resets color to format default (0x5f0012)');
});

test('Pillar2 #436: frame_action_ch start on a never-resized object is a no-op (0x5619a0/0x560440)', async () => {
  const player = makeMockPlayer({cgTable: new Map(), cgFlags: new Map()});
  const cmd = (id, tail, args = [], named = []) =>
    player.objectCommand({path: [37, 2, -1, id, ...tail], args, named, scene: 's0'});
  await cmd(6, [38], ['spr', 1, 0, 0, 2]);
  let started = 0;
  player.startFrameAction = async () => {
    started++;
  };
  // Channel 0 start (op 1) before any resize: native getter returns NULL
  // for the empty vector and 0x560440 never reaches 0x560590.
  assert.equal(await cmd(6, [115, -1, 0, 1], [100, '$$tick']), 0);
  assert.equal(started, 0, 'no start on never-resized object');
  await cmd(6, [115, 1], [2]); // frame_action_ch.resize(2)
  assert.equal(await cmd(6, [115, -1, 0, 1], [100, '$$tick']), 0);
  assert.equal(started, 1, 'start works after resize');
  assert.equal(await cmd(6, [115, -1, 5, 1], [100, '$$tick']), 0);
  assert.equal(started, 1, 'channel >= resized count still blocked');
});

test('Pillar2 #503: movie volume is linear by player mode, re-applied live (0x5db3f0)', async () => {
  const player = makeMockPlayer();
  let slot = 128;
  const seen = [];
  player.audio = {
    volume: () => slot / 255,
    setLevel: (kind, level) => {
      slot = level;
    },
  };
  player.movies = {playing: true, setVolume: (att) => seen.push(att)};
  player.moviePlayer = 'wmp';
  // WMP percent: trunc(128*100/255)/100 = 0.50 -> 2000*log10(0.5) hundredths dB.
  assert.ok(Math.abs(player.movieAttenuation() - 2000 * Math.log10(0.5)) < 1e-9);
  player.moviePlayer = 'mci';
  // MCI 0..1000: trunc(128*1000/255)/1000 = 0.501, not the DS curve (~0.179 gain).
  assert.ok(Math.abs(player.movieAttenuation() - 2000 * Math.log10(0.501)) < 1e-9);
  // Live re-apply: MOV volume set member 263 refreshes the playing movie.
  await player.command({path: [63, 263], args: [255], named: []});
  assert.deepEqual(seen, [0], 'full slot re-applied as 0 hundredths dB (was DS-curved)');
});

test('Pillar2 #339: CGTABLE name map is first-wins (1.1.141.3 0x68a4d0 insert-if-absent)', () => {
  const bytes = new Uint8Array(32 + 3 * 36);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode('CGTABLE'), 0);
  view.setInt32(16, 3, true);
  view.setInt32(20, 0, true);
  const put = (i, name, flag) => {
    bytes.set(new TextEncoder().encode(name), 32 + i * 36);
    view.setInt32(32 + i * 36 + 32, flag, true);
  };
  put(0, 'ev01', 10);
  put(1, 'ev01', 20);
  put(2, 'EV02', 30);
  const parsed = parseCgTable(bytes);
  assert.equal(parsed.byName.get('ev01'), 10, 'duplicate name keeps the first entry');
  assert.equal(parsed.byName.get('ev02'), 30);
  assert.deepEqual(
    parsed.entries.map((e) => e.flagNo),
    [10, 20, 30],
    'entries keep file order',
  );
});

test('Pillar2 #319: external movie resolver tries .wmv/.mpg/.avi only (1.1.141.3 0x61e010)', () => {
  const src = (tag) => ({tag, size: 1, read: async () => new ArrayBuffer(1)});
  const files = new Map([
    ['mov/foo.mpg', src('mpg')],
    ['mov/bar.avi', src('avi')],
    ['mov/baz', src('bare')],
    ['mov/baz.mp4', src('mp4')],
    ['mov/all.wmv', src('wmv')],
    ['mov/all.mpg', src('mpg2')],
    ['mov/all.avi', src('avi2')],
  ]);
  assert.equal(resolveSiglusMovieSource(files, 'foo')?.tag, 'mpg');
  assert.equal(resolveSiglusMovieSource(files, 'BAR')?.tag, 'avi');
  assert.equal(resolveSiglusMovieSource(files, 'all')?.tag, 'wmv', '.wmv wins over .mpg/.avi');
  assert.equal(resolveSiglusMovieSource(files, 'baz'), null, 'extensionless/.mp4 never probed');
  assert.equal(resolveSiglusMovieSource(files, 'missing'), null);
});

test('Pillar1: SELBTN LINE_WIDTH drives multi-column X-stride (0x5c1dc7..0x5c1df6) without wrapping labels', () => {
  const cfg = new Map([
    ['SELBTN.000.BASE_POS', '960, 130'],
    ['SELBTN.000.REP_POS', '0, 120'],
    ['SELBTN.000.ALIGN', '0, 0'],
    ['SELBTN.000.MAX_Y_CNT', '2'],
    ['SELBTN.000.LINE_WIDTH', '940'],
  ]);
  const tpl = readSelbtnTemplate(cfg, 0);
  const items = [0, 1, 2, 3].map((index) => ({
    index,
    text: `choice-${index}`,
    dispFlag: 1,
    colorMode: -1,
  }));
  const laid = layoutSelbtnItems(items, tpl, 400, 80);
  assert.equal(laid.length, 4);
  assert.deepEqual([laid[0].x, laid[0].y], [960, 130]);
  assert.deepEqual([laid[1].x, laid[1].y], [960, 250]);
  assert.deepEqual(
    [laid[2].x, laid[2].y],
    [960 + 940, 130],
    'column 1 advances by LINE_WIDTH (940)',
  );
  assert.deepEqual([laid[3].x, laid[3].y], [960 + 940, 250]);
});

test('Pillar1: MWND hanging quote indent (0x5ee9aa..0x5eeadf) indents continuation lines in native canvas and DOM modes', () => {
  const drawn = [];
  const fakeCtx = {
    save() {},
    restore() {},
    clearRect() {},
    beginPath() {},
    rect() {},
    clip() {},
    fillText(ch, x, y) {
      drawn.push({ch, x, y});
    },
    strokeText() {},
    drawImage() {},
    fillStyle: '',
    strokeStyle: '',
    lineJoin: '',
    lineWidth: 0,
    shadowColor: '',
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    shadowBlur: 0,
    textBaseline: '',
    font: '',
  };
  const fakeCanvas = {width: 1280, height: 720, getContext: () => fakeCtx};
  const display = Object.create(SiglusDisplay.prototype);
  display.message = {style: {fontFamily: 'sans-serif', fontWeight: 'normal'}};
  display.messageColors = {
    text: 'white',
    shadow: 'black',
    fuchi: 'black',
    nameText: 'white',
    nameShadow: 'black',
    nameFuchi: 'black',
  };
  display.messageShadow = 0;
  display.messageTextSize = 26;
  display.textMetrics = {
    x: 250,
    y: 580,
    width: 725,
    rows: 3,
    spacing: -1,
    lineSpace: 10,
    rubySize: 9,
    rubySpace: 1,
  };
  display.speakerMetrics = {x: 250, y: 536, size: 28, spacing: -1};
  display.hasSeparateSpeaker = () => false;
  display.mwndLayout = {vertical: false, overflowCheckSize: 0};
  display.nativeTextTop = 0;
  display.text = {style: {textAlign: '', boxSizing: '', paddingInlineStart: '', textIndent: ''}};
  display.slideTime = undefined;
  display.currentName = '';
  display.currentText = [
    {text: '「ご予約ありがとうございます～。'},
    {text: '\n'},
    {text: 'では、注文書にお名前を」'},
    {text: '\n'},
    {text: '通常の行。'},
  ];
  display.updateSlide = () => 0;
  display.overflowSlideAllowed = () => false;
  display.tableColor = () => undefined;

  display.drawNativeMessage(fakeCanvas);
  const openQ = drawn.find((d) => d.ch === '「');
  const secondCharLine1 = drawn.find((d) => d.ch === 'ご');
  const firstCharLine2 = drawn.find((d) => d.ch === 'で');
  const firstCharLine3 = drawn.find((d) => d.ch === '通');
  assert.equal(openQ.x, 250);
  assert.equal(secondCharLine1.x, 275, 'pitch = 26 + (-1) = 25');
  assert.equal(firstCharLine2.x, 275, 'line 2 indents under ご after opening 「');
  assert.equal(firstCharLine3.x, 250, 'line 3 resets to x=250 after closing 」');

  // DOM mode hanging indent CSS
  display.currentText = [{text: '「ご予約ありがとうございます～。\nでは、注文書にお名前を」'}];
  display.syncDomHangingIndent();
  assert.equal(display.text.style.paddingInlineStart, '25px');
  assert.equal(display.text.style.textIndent, '-25px');
  display.currentText = [{text: '通常の行。'}];
  display.syncDomHangingIndent();
  assert.equal(display.text.style.paddingInlineStart, '');
  assert.equal(display.text.style.textIndent, '');
});

test('Pillar1: editBox create uses native Windows light COLOR_WINDOW styling', () => {
  const appended = [];
  const origDoc = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      return {
        tag,
        type: '',
        value: '',
        style: {cssText: '', fontFamily: ''},
        attrs: new Map(),
        setAttribute(k, v) {
          this.attrs.set(k, v);
        },
        addEventListener() {},
        focus() {},
        remove() {},
      };
    },
  };
  try {
    const display = Object.create(SiglusDisplay.prototype);
    display.edits = new Map();
    display.editLayer = {append: (el) => appended.push(el)};
    display.message = {style: {fontFamily: 'Yu Gothic'}};
    display.editBox(
      0,
      0,
      (i) => [500, 200, 180, 36, 24][i],
      () => '',
    );
    assert.equal(appended.length, 1);
    assert.match(appended[0].style.cssText, /background:#fff/);
    assert.match(appended[0].style.cssText, /color:#000/);
    assert.match(appended[0].style.cssText, /color-scheme:light/);
    assert.equal(appended[0].style.fontFamily, 'Yu Gothic');
  } finally {
    globalThis.document = origDoc;
  }
});

test('Pillar1: MSGBK backlog color presets (0x697a47), place speaker in message column, and clamp slider to [from,to]', async () => {
  const origDoc = globalThis.document;
  const created = [];
  const makeEl = (tag) => {
    const el = {
      tag,
      style: {cssText: '', left: '', top: '', fontFamily: '', color: '', textShadow: ''},
      dataset: {},
      children: [],
      scrollTop: 0,
      scrollHeight: 200,
      clientHeight: 600,
      textContent: '',
      tabIndex: 0,
      setAttribute() {},
      addEventListener() {},
      append(...nodes) {
        this.children.push(...nodes);
      },
      focus() {},
      remove() {},
    };
    created.push(el);
    return el;
  };
  globalThis.document = {createElement: makeEl};
  try {
    const display = Object.create(SiglusDisplay.prototype);
    display.width = 1280;
    display.height = 720;
    display.config = new Map([
      ['COLOR_TABLE.000', '255, 255, 255'],
      ['COLOR_TABLE.001', '0, 0, 0'],
      ['MWND.MOJI_COLOR', '0'],
      ['MWND.FUCHI_COLOR', '1'],
      ['MWND.SHADOW_COLOR', '1'],
      ['MWND.000.MSG_BACK_INSERT_NL', '1'],
      ['MSGBK.WINDOW_POS', '0, 0'],
      ['MSGBK.WINDOW_SIZE', '1280, 720'],
      ['MSGBK.MESSAGE_POS', '240'],
      ['MSGBK.BACK_FILE', '"_bl00"'],
      ['MSGBK_ITEM.SLIDER.FILE', '"_bl00_sld"'],
      ['MSGBK_ITEM.SLIDER.POS', '1151, 88, 629'],
    ]);
    display.files = new Map([
      ['g00/_bl00.g00', {}],
      ['g00/_bl00_sld.g00', {}],
    ]);
    display.message = {style: {fontFamily: 'sans-serif'}};
    display.signal = new AbortController().signal;
    display.systemLayer = {append() {}};
    display.stage = {ownerDocument: {getSelection: () => null, hasFocus: () => false}};
    display.setSystemInput = () => {};
    display.preserveStageFocus = (fn) => fn();
    display.tableColor = (i) =>
      i === 0 ? 'rgb(255, 255, 255)' : i === 1 ? 'rgb(0, 0, 0)' : undefined;
    display.graphic = async (name) =>
      name === '_bl00_sld'
        ? {image: {}, width: 10, height: 52, x: 0, y: 0, centerX: 0, centerY: 0}
        : {image: {}, width: 1280, height: 720, x: 0, y: 0, centerX: 0, centerY: 0};
    display.node = () => makeEl('canvas');

    const promise = display.showHistory(
      [{name: 'ケーキ屋店員', text: [{text: '「はい」'}], voices: []}],
      () => {},
    );
    await new Promise((r) => setTimeout(r, 10));
    const scroll = created.find((el) => el.style.cssText.includes('overflow:auto'));
    assert.ok(scroll);
    assert.match(
      scroll.style.cssText,
      /color:rgb\(255, 255, 255\)/,
      'absent MSGBK.MOJI_COLOR inherits MWND.MOJI_COLOR=0 (tableColor(0) white)',
    );
    assert.match(
      scroll.style.cssText,
      /1px 0 0 rgb\(0, 0, 0\)/,
      'absent MSGBK.MOJI_FUCHI_COLOR inherits MWND.FUCHI_COLOR=1 (tableColor(1) black)',
    );

    const speaker = created.find((el) => el.dataset.siglusHistorySpeaker !== undefined);
    assert.ok(speaker);
    assert.equal(speaker.tag, 'div');
    assert.equal(
      speaker.style.cssText,
      'margin-left:240px',
      'speaker aligns at MSGBK.MESSAGE_POS inside frame',
    );

    const track = created.find((el) => el.style.cssText.includes('touch-action:none'));
    assert.ok(track);
    assert.match(track.style.cssText, /height:541px/, 'track spans exact [88, 629] (541px)');
    const thumbIcon = track.children[0];
    // travel = 541 - 52 = 489px so bottom edge rests at 88 + 489 + 52 = 629 (above MSG_DOWN_BTN)
    assert.equal(
      thumbIcon.style.top,
      '489px',
      'thumb rests cleanly at bottom of [88, 629] when single-page',
    );

    // Close via Escape to resolve promise cleanly
    const overlay = created.find((el) => typeof el.onkeydown === 'function');
    overlay.onkeydown({key: 'Escape', stopPropagation() {}});
    await promise;
  } finally {
    globalThis.document = origDoc;
  }
});

test('Anemoi objbtngroup start, init and free isolate the two stage receivers', async () => {
  const player = makeMockPlayer();
  const cmd = (page, member, ...args) =>
    player.command({path: [page, 6, -1, 2, member], args, named: []});
  for (const member of [8, 13, 14]) {
    await cmd(37, member, 70 + member);
    await cmd(38, member, 80 + member);
  }
  await cmd(38, 4);
  for (const member of [8, 13, 14]) {
    assert.equal(await cmd(37, member), 70 + member);
    assert.equal(await cmd(38, member), 0);
  }
  await cmd(38, 10, 7);
  await cmd(37, 2);
  assert.equal(await cmd(37, 14), 0);
  assert.equal(await cmd(37, 8), 78);
  assert.equal(await cmd(37, 13), 83);
  assert.equal(await cmd(37, 3), -2);
  assert.equal(await cmd(37, 15), 0);
  assert.equal(await cmd(37, 16), 0);
  assert.equal(player.groupCancelSe.get(2), 7);
  await cmd(37, 5);
  assert.equal(await cmd(37, 8), 78);
  await cmd(37, 4);
  assert.equal(await cmd(37, 8), 0);
  assert.equal(await cmd(37, 13), 0);
  assert.equal(player.activeGroups.has(2), true);
  await cmd(37, 8, 30);
  await cmd(38, 8, 40);
  await player.command({path: [37, 6, 2], args: [], named: []});
  assert.equal(await cmd(37, 8), 0);
  assert.equal(await cmd(38, 8), 40);
  await cmd(37, 10, 0);
  player.objects[0].set(1, {button: {group: 2, id: 1}});
  siglusPromoteWipeButtonGroups(player);
  assert.equal(player.groupCancelSe.get(2), 0);
  assert.equal(player.cancelGroups.has(2), true);
  await cmd(37, 2);
  siglusPromoteWipeButtonGroups(player);
  assert.equal(player.groupCancelSe.has(2), false);
  assert.equal(player.cancelGroups.has(2), false);
});

test('idle dialogue updates frame actions without treating a frame timeout as page advance', async () => {
  const waits = [];
  let ticks = 0;
  const player = makeMockPlayer({
    frameActions: new Map([['caption', {}]]),
    tickFrameActions: async () => {
      if (++ticks === 3) player.frameActions.clear();
    },
    renderObjects: async () => {},
    delay: async (ms) => {
      waits.push(ms);
      return waits.length >= 3 ? 1 : 0;
    },
    autoEnabled: false,
    readSkipEnabled: false,
  });
  await player.waitAtPage();
  assert.equal(ticks, 3);
  assert.deepEqual(waits, [16, 16, undefined]);
});
