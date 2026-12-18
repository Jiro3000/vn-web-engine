// Wave 2 Lane 4: multi-subsystem stateful interaction tests for SiglusEngine
// vm-router-core and scene pack loader.
//
// Covered canonical families:
//   cmd:145.5, cmd:10, cmd:105.-1.*.1, cmd:105.-1.*.3, cmd:11, cmd:116,
//   cmd:12, cmd:135.-1.*.2.3, cmd:14, cmd:144, cmd:149, cmd:15, cmd:150,
//   cmd:16, cmd:17, cmd:2, cmd:32.3.8, cmd:40.-1.*.2, cmd:45.2,
//   cmd:65.6.-1.*.11, prop:135.-1.*.5, anchor:loader.scene_pck.
import assert from 'node:assert/strict';
import test from 'node:test';
import {SiglusAudio} from '../dist/engines/siglus/audio.js';
import {SiglusDisplay} from '../dist/engines/siglus/display.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {SiglusJoypad} from '../dist/engines/siglus/joypad.js';
import {createSiglusMouseKeyState} from '../dist/engines/siglus/input-state.js';
import {measureSiglusFlick} from '../dist/engines/siglus/flick.js';
import {SiglusVm} from '../dist/engines/siglus/vm.js';
import {SiglusScenePack} from '../dist/formats/siglus/scene-pack.js';
import {decodeOwp, ovkIndex, readOvk} from '../dist/formats/siglus/sound.js';
import {xorCycle} from '../dist/formats/siglus/compression.js';
import {configXor, dbsMask} from '../dist/formats/siglus/tables.js';

function makeHarness(configOverrides = {}) {
  const calls = {
    pageInput: [],
    closeMessage: 0,
    closeAnimation: [],
    clearText: 0,
    clearFace: 0,
    newline: 0,
    append: [],
    annotate: [],
    textSize: [],
    textColor: [],
    openAnimation: [],
    selectWindow: [],
    renderMessageObjects: 0,
    renderObjects: 0,
    sampleInputNow: 0,
    captureThumbnail: 0,
    stop: [],
    maskSet: [],
    capture: [],
    captureResult: new Uint8Array([1, 2, 3]),
  };
  const config = new Map([
    ['SCREEN_SIZE', '1920,1080'],
    ['MWND.CNT', '2'],
    ['MWND.000.WAKU_NO', '0'],
    ['MWND.000.WINDOW_POS', '10,20'],
    ['MWND.000.WINDOW_SIZE', '800,200'],
    ['MWND.000.MOJI_CNT', '40,5'],
    ['MWND.000.OPEN_ANIME_TYPE', '2'],
    ['MWND.000.OPEN_ANIME_TIME', '120'],
    ['MWND.000.CLOSE_ANIME_TYPE', '1'],
    ['MWND.000.CLOSE_ANIME_TIME', '300'],
    ['MWND.001.OPEN_ANIME_TYPE', '2'],
    ['MWND.001.OPEN_ANIME_TIME', '120'],
    ['MWND.001.CLOSE_ANIME_TYPE', '1'],
    ['MWND.001.CLOSE_ANIME_TIME', '300'],
    ['SAVE.CNT', '10'],
    ['SEL_SAVE.CNT', '4'],
    ['MSGBK.HISTORY_CNT', '16'],
    ['MESSAGE_BACK_SAVE.CNT', '4'],
    ['MASK.CNT', '4'],
    ['COUNTER.CNT', '4'],
    ['FLAG.CNT', '64'],
    ['GLOBAL_FLAG.CNT', '64'],
    ['CALL_FLAG.CNT', '50'],
    ['DATABASE.CNT', '1'],
    ['DATABASE.000', '"cg.dbs"'],
    ...Object.entries(configOverrides),
  ]);

  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    config,
    width: 1920,
    height: 1080,
    windowIndex: 0,
    objectMasks: new Map(),
    pendingObjectMasks: new Map(),
    objectMaskRestoreGeneration: 0,
    maskUrlCache: new Map(),
    maskGraphics: new Map(),
    colorFilterCache: new Map(),
    captureThumbnail() {
      calls.captureThumbnail++;
      return `capture-thumb-${calls.captureThumbnail}`;
    },
    clearText() {
      calls.clearText++;
    },
    closeMessage() {
      calls.closeMessage++;
    },
    async closeMessageWithAnimation(anime) {
      calls.closeAnimation.push(anime);
    },
    clearFace() {
      calls.clearFace++;
    },
    prepareOpenAnimation(anime) {
      calls.openAnimation.push(anime);
    },
    finishMessageSlide() {},
    setTextSize(size) {
      calls.textSize.push(size);
    },
    setMessageTextColor(color) {
      calls.textColor.push(color);
    },
    newline() {
      calls.newline++;
    },
    append(value) {
      calls.append.push(value);
    },
    annotate(value) {
      calls.annotate.push(value);
    },
    selectMessageWindow(index) {
      calls.selectWindow.push(index);
      display.windowIndex = index;
    },
    async setObjectMask(slot, name) {
      calls.maskSet.push([slot, name]);
      if (name === undefined) display.objectMasks.delete(slot);
      else {
        const previous = display.objectMasks.get(slot) ?? {x: 0, y: 0};
        display.objectMasks.set(slot, {...previous, name});
      }
    },
    async showMessageFaces() {},
    capturePng: async () => new Uint8Array([1, 2, 3]),
  });

  const audio = Object.assign(Object.create(SiglusAudio.prototype), {
    channelLevels: new Map(),
    playing: new Map(),
    volumeFadeEnds: new Map(),
    stop(channel, fade) {
      calls.stop.push([channel, fade]);
    },
  });

  const player = Object.assign(Object.create(SiglusPlayer.prototype), {
    root: {dataset: {}, dispatchEvent() {}},
    game: {
      config,
      saveKey: 'w2-lane4-vm-router',
      title: 'vm-router',
      files: new Map(),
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
    messageObjects: new Map(),
    messageFaces: new Map(),
    messageButtonOffsets: new Map(),
    messageCloseAnimations: new Map(),
    messageOpenAnimations: new Map(),
    stageEffects: new Map(),
    maskEvents: new Map(),
    stageProperties: new Map(),
    namaeIds: new Map(),
    namaeValues: new Map(),
    namaeAliases: new Map(),
    galleryFlags: new Map(),
    cgFlags: new Map(),
    cgTable: new Map(),
    cgNameByFlag: new Map(),
    databases: new Map(),
    cgTableLoaded: false,
    cgTableDisabled: false,
    excallAllocated: false,
    excallFlags: new Map(),
    excallFlagSize: undefined,
    excallJoypadModeOverride: -1,
    joypadModeOverride: -1,
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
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
    pendingButtonCalls: [],
    flushingButtonCalls: false,
    tickingFrameActions: false,
    pendingFrameWatchers: new Set(),
    selectionSaves: [],
    stagedSelectionSave: undefined,
    savePoint: undefined,
    saveTitle: '',
    backlog: [],
    historyNext: false,
    historyPoints: new WeakMap(),
    msgbackCurrentPoint: undefined,
    msgbackTargetPoint: undefined,
    messageBackSaveCounter: undefined,
    pendingText: false,
    pageVoices: [],
    pageReadFlags: [],
    readFlags: new Map(),
    readSkipEnabled: false,
    skipUnreadOverride: undefined,
    skip: false,
    skipAllowed: true,
    systemSkipDisabled: false,
    skipTriggerFired: false,
    historyOpen: false,
    msgAsyncMode: false,
    msgAsyncModeOnce: false,
    msgAsyncMode377: false,
    autoModeMojiCnt: 0,
    voiceAutoWaitBypassWindow: undefined,
    lastKoeNo: -1,
    lastKoeChar: -1,
    scriptKoeDontStopOn: false,
    scriptKoeDontStopOff: false,
    scriptMessageAnimationsDisabled: false,
    scriptMwndOpenAnimeForce: false,
    scriptMessageNowait: false,
    speed: -1,
    revealWholePage: false,
    pageCharacters: 0,
    pageAlreadyRead: false,
    requestedFrameAction: undefined,
    asyncReveal: undefined,
    objectsDirty: false,
    messageObjectsDirty: false,
    systemObjectsDirty: false,
    systemCallDepth: 0,
    keyWaitDisabled: true,
    renderObjects: async () => {
      calls.renderObjects++;
    },
    renderMessageObjects: async () => {
      calls.renderMessageObjects++;
    },
    pageInput: async (continuesMessage = false) => {
      calls.pageInput.push(continuesMessage);
    },
    nextInput: async () => 0,
    sampleInputNow: () => {
      calls.sampleInputNow++;
    },
    delay: async () => 0,
    releaseUnusedObjectMovies: () => {},
    storeCapture: async (name, x, y, options) => {
      calls.capture.push({name, x, y, options});
      return calls.captureResult;
    },
  });

  const cmd = (path, args = [], named = [], extra = {}) =>
    player.command({path, args, named, scene: 'main', line: 1, ...extra});
  return {player, display, audio, calls, config, cmd};
}

async function withLocalStorage(fn) {
  const previous = globalThis.localStorage;
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  try {
    return await fn(store);
  } finally {
    if (previous === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previous;
  }
}

// --- Message flow + mask events + mask property ------------------------------

test('message close/clear/print/newline/size/color/window and mask events compose through real router/display/audio state (cmd:10 cmd:11 cmd:12 cmd:14 cmd:15 cmd:16 cmd:17 cmd:116 cmd:135.-1.*.2.3 prop:135.-1.*.5)', async () => {
  const {player, display, audio, calls, cmd} = makeHarness();

  // cmd 12: beginMessage + printMessage with a trailing readFlag routes text
  // through the real message flow into display.append and records the read flag.
  assert.equal(await cmd([12], ['Hello World'], [], {readFlag: 7}), 0);
  assert.deepEqual(calls.append, ['Hello World']);
  assert.equal(player.pendingText, true);
  assert.deepEqual(player.pageReadFlags, [{scene: 'main', flag: 7}]);
  assert.equal(calls.openAnimation.at(-1).type, 2, 'beginMessage prepares the configured open animation');
  assert.equal(calls.openAnimation.at(-1).time, 120);
  assert.equal(calls.clearText, 1, 'beginMessage clears a non-novel window');

  // cmd 17: per-window text color argument and the no-arg reset sentinel -1.
  assert.equal(await cmd([17], [12]), 0);
  assert.equal(await cmd([17]), 0);
  assert.deepEqual(calls.textColor, [12, -1]);

  // cmd 16: text size argument and omitted-size reset to undefined.
  assert.equal(await cmd([16], [48]), 0);
  assert.equal(await cmd([16]), 0);
  assert.deepEqual(calls.textSize, [48, undefined]);

  // cmd 15: queueMessageAction runs display.newline.
  assert.equal(await cmd([15]), 0);
  assert.equal(calls.newline, 1);

  // cmd 14 vs 115: plain pageInput() vs continuation pageInput(true).
  assert.equal(await cmd([14]), 0);
  assert.equal(await cmd([115]), 0);
  assert.deepEqual(calls.pageInput, [false, true]);

  // cmd 10: configured close animation path deletes only the active face and
  // resets page voice/pending state.
  display.windowIndex = 1;
  player.messageFaces.set(1, new Map([[0, {name: 'active'}]]));
  player.messageFaces.set(0, new Map([[0, {name: 'other'}]]));
  player.pageVoices = [{id: 9}];
  player.pendingText = true;
  assert.equal(await cmd([10]), 0);
  assert.deepEqual(calls.closeAnimation.at(-1), {type: 1, time: 300});
  assert.equal(player.messageFaces.has(1), false, 'active window face deleted');
  assert.equal(player.messageFaces.has(0), true, 'inactive window face retained');
  assert.deepEqual(player.pageVoices, []);
  assert.equal(player.pendingText, false);

  // With animations disabled cmd 10 takes the instant closeMessage path.
  const closeCount = calls.closeMessage;
  const closeAnimeCount = calls.closeAnimation.length;
  player.scriptMessageAnimationsDisabled = true;
  display.windowIndex = 0;
  assert.equal(await cmd([10]), 0);
  assert.equal(calls.closeMessage, closeCount + 1);
  assert.equal(calls.closeAnimation.length, closeAnimeCount);

  // cmd 11: clear resets wait/voice state and stops voice with the 100ms fade.
  display.windowIndex = 1;
  player.messageFaces.set(1, new Map([[0, {name: 'face'}]]));
  player.pageVoices = [{id: 3}];
  player.pendingText = true;
  player.msgAsyncMode377 = true;
  player.msgAsyncMode = true;
  player.msgAsyncModeOnce = true;
  player.autoModeMojiCnt = 9;
  player.skipTriggerFired = true;
  player.lastKoeNo = 55;
  player.lastKoeChar = 4;
  const clearCount = calls.clearText;
  assert.equal(await cmd([11]), 0);
  assert.equal(calls.clearText, clearCount + 1);
  assert.equal(player.messageFaces.has(1), false);
  assert.deepEqual(player.pageVoices, []);
  assert.equal(player.pendingText, false);
  assert.equal(player.msgAsyncMode377, false);
  assert.equal(player.msgAsyncMode, false);
  assert.equal(player.msgAsyncModeOnce, false);
  assert.equal(player.autoModeMojiCnt, 0);
  assert.equal(player.skipTriggerFired, false);
  assert.equal(player.lastKoeNo, -1);
  assert.equal(player.lastKoeChar, -1);
  assert.deepEqual(calls.stop.at(-1), ['voice', 100]);

  // script_koe_dont_stop_on vetoes the clear-stop.
  player.scriptKoeDontStopOn = true;
  const stops = calls.stop.length;
  assert.equal(await cmd([11]), 0);
  assert.equal(calls.stop.length, stops);
  player.scriptKoeDontStopOn = false;

  // cmd 8 selects the display window; cmd 116 reports the same state.
  player.messageObjectsDirty = false;
  const renders = calls.renderMessageObjects;
  assert.equal(await cmd([8], [0]), 0);
  assert.equal(display.windowIndex, 0);
  assert.equal(calls.renderMessageObjects, renders + 1);
  assert.equal(player.messageObjectsDirty, true);
  assert.equal(await cmd([116]), 0);
  display.windowIndex = 3;
  assert.equal(await cmd([116]), 3);

  // cmd 135.-1.*.2.3: y_eve op0 starts the timed mask event; op3 stops it,
  // clears the display event and invalidates main objects.
  assert.equal(await cmd([135, -1, 2, 3, 0], [40, 100, 0, 0]), 0);
  assert.equal(player.maskEvents.has('2.y'), true);
  assert.equal(display.objectMasks.get(2).y, 40);
  assert.equal(display.objectMasks.get(2).yEvent.mode, 0);
  assert.equal(display.objectMasks.get(2).yEvent.target, 40);
  assert.equal(player.objectsDirty, true);
  player.objectsDirty = false;
  assert.equal(await cmd([135, -1, 2, 3, 3]), 0);
  assert.equal(player.maskEvents.has('2.y'), false, 'op3 deletes the router mask event');
  assert.equal(display.objectMasks.get(2).yEvent, undefined, 'op3 clears the display event');
  assert.equal(player.objectsDirty, true, 'op3 invalidates main objects');
  assert.equal(display.objectMasks.get(2).y, 40, 'base offset remains after stop');

  // prop:135.-1.*.5 / prop:135.-1.*.4 share the display mask offsets and
  // invalidation with the command paths above.
  player.objectsDirty = false;
  assert.equal(player.property([135, -1, 2, 5], 77), 77);
  assert.equal(display.objectMasks.get(2).y, 77);
  assert.equal(player.objectsDirty, true);
  assert.equal(player.property([135, -1, 2, 5]), 77);
  assert.equal(player.property([135, -1, 2, 4], 11), 11);
  assert.equal(player.property([135, -1, 2, 4]), 11);
  assert.equal(player.property([135, -1, 2, 5]), 77, 'x and y offsets stay independent');
  assert.equal(player.property([135, -1, 9, 5], 99), 0, 'out-of-range slot rejected');
  assert.equal(display.objectMasks.has(9), false);

  // backlog add_msg + add_namae (cmd:145.5) mutate the live ring state.
  assert.equal(await cmd([145, 3], ['line one']), 0);
  assert.equal(player.backlog.length, 1);
  assert.deepEqual(player.backlog[0].text, [{text: 'line one'}]);
  assert.equal(await cmd([145, 5], ['Alice']), 0);
  assert.equal(player.backlog[0].name, 'Alice');
});

// --- Database + capture + selection checkpoint + VM owari --------------------

function literalLz(raw) {
  const body = [];
  for (let i = 0; i < raw.length; i += 8) {
    body.push(0xff);
    for (let j = 0; j < 8 && i + j < raw.length; j++) body.push(raw[i + j]);
  }
  const stream = new Uint8Array(8 + body.length);
  const view = new DataView(stream.buffer);
  view.setUint32(0, stream.length, true);
  view.setUint32(4, raw.length, true);
  stream.set(body, 8);
  return stream;
}

function canonicalDbsPlain() {
  const rowIdsOff = 28;
  const colHdrOff = rowIdsOff + 8;
  const dataOff = colHdrOff + 16;
  const strOff = dataOff + 16;
  const strings = Uint8Array.from([
    ...Buffer.from('Alpha\0', 'utf16le'),
    ...Buffer.from('Beta\0', 'utf16le'),
  ]);
  const plain = new Uint8Array(Math.ceil((strOff + strings.length) / 4) * 4);
  const view = new DataView(plain.buffer);
  view.setUint32(4, 2, true);
  view.setUint32(8, 2, true);
  view.setUint32(12, rowIdsOff, true);
  view.setUint32(16, colHdrOff, true);
  view.setUint32(20, dataOff, true);
  view.setUint32(24, strOff, true);
  view.setInt32(rowIdsOff, 100, true);
  view.setInt32(rowIdsOff + 4, 200, true);
  view.setInt32(colHdrOff, 10, true);
  view.setUint32(colHdrOff + 4, 0x53, true);
  view.setInt32(colHdrOff + 8, 20, true);
  view.setUint32(colHdrOff + 12, 0x56, true);
  view.setUint32(dataOff, 0, true);
  view.setInt32(dataOff + 4, 111, true);
  view.setUint32(dataOff + 8, 12, true);
  view.setInt32(dataOff + 12, 222, true);
  plain.set(strings, strOff);
  return plain;
}

function packDbsFile() {
  const plain = canonicalDbsPlain();
  const body = new Uint8Array(Math.ceil(plain.length / 4) * 4);
  body.set(plain);
  const view = new DataView(body.buffer);
  for (let i = 0; i < body.length / 4; i++) {
    const row = Math.floor(i / 16);
    const col = i % 16;
    const key = dbsMask[(row % 5) * 5 + (col % 5)] >= 0x80 ? 0x7190c70e : 0x499bf135;
    view.setUint32(i * 4, (view.getUint32(i * 4, true) ^ key) >>> 0, true);
  }
  const outer = literalLz(body);
  const outerView = new DataView(outer.buffer);
  for (let i = 0; i + 4 <= outer.length; i += 4) {
    outerView.setUint32(i, (outerView.getUint32(i, true) ^ 0x89f4622d) >>> 0, true);
  }
  const raw = new Uint8Array(4 + outer.length);
  new DataView(raw.buffer).setUint32(0, 1, true);
  raw.set(outer, 4);
  return raw;
}

test('database get_str/check_item_no, storeCapture, staged selection checkpoint and VM owari compose across real formats/player/router/VM (cmd:105.-1.*.1 cmd:105.-1.*.3 cmd:144 cmd:149 cmd:150 cmd:2)', async (t) => {
  const {player, display, calls, cmd} = makeHarness();
  const dbs = packDbsFile();
  player.game.files.set('dat/cg.dbs', {
    size: dbs.length,
    read: async () => dbs,
  });

  // Real loadSiglusDatabase -> real SiglusDbs decoding through the router.
  assert.equal(await cmd([105, -1, 0, 1], [100, 10]), 'Alpha');
  assert.equal(await cmd([105, -1, 0, 1], [200, 10]), 'Beta');
  assert.equal(await cmd([105, -1, 0, 1], [100, 20]), '');
  assert.equal(await cmd([105, -1, 0, 3], [100]), 1);
  assert.equal(await cmd([105, -1, 0, 3], [999]), 0);

  // cmd 144 storeCapture receives width/height named args and timestamp name;
  // a missing capture result returns 0.
  const originalDateNow = Date.now;
  Date.now = () => 1_700_000_000_123;
  t.after(() => {
    Date.now = originalDateNow;
  });
  const capture = await cmd([144], [10, 20, 1, 640, 480], [0, 1, 2, 3, 4]);
  assert.equal(capture, 1_700_000_000);
  assert.equal(calls.capture.length, 1);
  assert.deepEqual(calls.capture[0], {
    name: '1700000000.png',
    x: 640,
    y: 480,
    options: {limit: [10, 20]},
  });
  calls.captureResult = undefined;
  assert.equal(await cmd([144], [], []), 0);
  assert.deepEqual(calls.capture[1], {
    name: '1700000000.png',
    x: 0,
    y: 0,
    options: {limit: [0x7fffffff, 0x7fffffff]},
  });

  // cmd 149 stages a shallow copy; cmd 80 updates the live thumbnail in place
  // without leaking into the staged checkpoint; cmd 150 commits that snapshot.
  player.savePoint = {thumbnail: 'before', gans: ['gan'], sceneCovered: true};
  assert.equal(await cmd([149]), 0);
  assert.notEqual(player.stagedSelectionSave, player.savePoint);
  assert.equal(player.stagedSelectionSave.thumbnail, 'before');
  assert.equal(await cmd([80]), 0);
  assert.equal(player.savePoint.thumbnail, 'capture-thumb-1');
  assert.equal(player.stagedSelectionSave.thumbnail, 'before', 'live edit does not leak');
  assert.equal(player.selectionSaves.length, 0);
  assert.equal(await cmd([150]), 0);
  assert.equal(player.selectionSaves.length, 1);
  assert.equal(player.selectionSaves[0].thumbnail, 'before');
  assert.equal(player.stagedSelectionSave, undefined);
  assert.equal(await cmd([150]), 0, 'second commit with empty staged slot is a no-op');
  assert.equal(player.selectionSaves.length, 1);

  // cmd 2 drives a real SiglusVm: global.owari throws ReturnToMenu, the VM
  // resets the stage and executes the configured menu scene instead of the
  // remainder of the main scene.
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
  const vmEncodeArgList = (forms) => {
    const out = [...vmI32(forms.length)];
    for (let i = forms.length - 1; i >= 0; i--) out.push(...vmI32(forms[i]));
    return out;
  };
  const vmCmd = (alId, forms, namedIds, retForm) => [
    0x30,
    ...vmI32(alId),
    ...vmEncodeArgList(forms),
    ...vmI32(namedIds.length),
    ...vmI32(retForm),
  ];
  const execVoid = (code, path, argBytes = [], forms = []) => {
    code.push(...vmElm(...path), ...argBytes, ...vmCmd(0, forms, [], 0));
  };
  const mainCode = [];
  execVoid(mainCode, [74], vmPushStr(0), [20]);
  execVoid(mainCode, [2]);
  execVoid(mainCode, [74], vmPushStr(1), [20]);
  mainCode.push(0x16);
  const menuCode = [];
  execVoid(menuCode, [74], vmPushStr(0), [20]);
  menuCode.push(0x16);
  const vmScene = (name, code, strings) => ({
    name,
    code: Uint8Array.from(code),
    strings,
    labels: [],
    entries: [0],
    properties: [],
    commands: [],
    commandNames: [],
  });
  const scenes = {
    main: vmScene('main', mainCode, ['before_owari', 'after_owari']),
    menu: vmScene('menu', menuCode, ['menu_title']),
  };
  const pack = {
    sceneNames: ['main', 'menu'],
    properties: [],
    propertyNames: [],
    commands: [],
    commandNames: [],
    commandScenes: [],
    scene: (name) => scenes[name],
  };
  const paths = [];
  let menuResets = 0;
  const vm = new SiglusVm(
    pack,
    {
      command: async (command) => {
        paths.push(command.path.join('.'));
        return player.command(command);
      },
      property: () => undefined,
      message: () => {},
      resetStageForMenu: () => {
        menuResets++;
      },
    },
    new AbortController().signal,
    {scene: 'menu', entry: 0},
  );
  player.vm = vm;
  await vm.run('main', 0);
  assert.deepEqual(paths, ['74', '2', '74']);
  assert.equal(menuResets, 1);
  assert.equal(player.saveTitle, 'menu_title');
  assert.equal(player.savePoint.thumbnail, 'capture-thumb-1');
});

// --- Gallery flags + counters + SE volume + EXCALL counter -------------------

test('gallery flag range, scene counter reset, SE max volume and EXCALL counter start_frame_real share real player/audio state (cmd:32.3.8 cmd:40.-1.*.2 cmd:45.2 cmd:65.6.-1.*.11)', async (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const {player, audio, calls, cmd} = makeHarness();

  await withLocalStorage(async (store) => {
    assert.equal(await cmd([32, 3, 8], [5, 7, 1]), 0);
    assert.equal(player.galleryFlags.get(0), 0xe0);
    assert.equal(
      store.get('w2-lane4-vm-router:gallery'),
      JSON.stringify([[0, 0xe0]]),
      'gallery range persisted through real setGalleryFlag/persistGalleryFlags',
    );
    assert.equal(await cmd([32, 3, 8], [6, 6, 0]), 0);
    assert.equal(player.galleryFlags.get(0), 0xa0);
    assert.equal(store.get('w2-lane4-vm-router:gallery'), JSON.stringify([[0, 0xa0]]));
    await assert.rejects(() => cmd([32, 3, 8], [7, 5, 1]), /Invalid Siglus gallery flag range/);
  });

  // cmd 40.-1.*.2: start_frame then reset removes the real counter entry.
  assert.equal(await cmd([40, -1, 0, 10], [10, 20, 1000]), 0);
  now = 1500;
  assert.equal(await cmd([40, -1, 0, 1]), 15);
  assert.equal(await cmd([40, -1, 0, 14]), 1);
  assert.equal(await cmd([40, -1, 0, 2]), 0);
  assert.equal(player.sceneCounters.has(0), false);
  assert.equal(await cmd([40, -1, 0, 1]), 0);
  assert.equal(await cmd([40, -1, 0, 14]), 0);

  // cmd 45.2: real SiglusAudio set_volume_max overrides the SE channel level.
  assert.equal(await cmd([45, 1], [100]), 0);
  assert.equal(audio.channelLevel('se'), 100);
  assert.equal(await cmd([45, 2]), 0);
  assert.equal(audio.channelLevel('se'), 255);
  assert.equal(await cmd([45, 3]), 0);
  assert.equal(audio.channelLevel('se'), 0);
  assert.equal(await cmd([45, 4]), 0);

  // cmd 65.6.-1.*.11: EXCALL allocation enables its counter partition;
  // start_frame_real stores the range and get/check/reset operate on it.
  player.systemCounters.clear();
  assert.equal(player.excallAllocated, false);
  assert.equal(await cmd([65, 4]), 0);
  assert.equal(player.excallAllocated, true);
  now = 2000;
  assert.equal(await cmd([65, 6, -1, 0, 11], [5, 15, 1000]), 0);
  const counter = player.systemCounters.get(0);
  assert.equal(counter.from, 5);
  assert.deepEqual(counter.range, {to: 15, duration: 1000});
  now = 2500;
  assert.equal(await cmd([65, 6, -1, 0, 1]), 10);
  assert.equal(await cmd([65, 6, -1, 0, 14]), 1);
  assert.equal(await cmd([65, 6, -1, 0, 2]), 0);
  assert.equal(player.systemCounters.has(0), false);
  assert.equal(await cmd([65, 6, -1, 0, 1]), 0);
  assert.equal(await cmd([65, 6, -1, 0, 14]), 0);
});

// --- Scene.pck loader anchor ------------------------------------------------

function utf16le(text) {
  return Uint8Array.from(Buffer.from(text, 'utf16le'));
}

function rawScenePack() {
  const sceneData = new Uint8Array(170);
  const sv = new DataView(sceneData.buffer);
  const setWords = (view, base, values) =>
    values.forEach((v, i) => view.setUint32(base + i * 4, v, true));
  sv.setUint32(0, 132, true);
  setWords(sv, 3 * 4, [132, 2, 148]);
  sv.setUint32(7 * 4, 170, true);
  sv.setUint32(9 * 4, 170, true);
  sv.setUint32(13 * 4, 170, true);
  sv.setUint32(19 * 4, 170, true);
  sv.setUint32(21 * 4, 170, true);
  sv.setUint32(132, 0, true);
  sv.setUint32(136, 5, true);
  sv.setUint32(140, 5, true);
  sv.setUint32(144, 6, true);
  sceneData.set(utf16le('hello'), 148);
  const world = utf16le('world!');
  const wv = new DataView(world.buffer);
  for (let i = 0; i < 6; i++) wv.setUint16(i * 2, wv.getUint16(i * 2, true) ^ 0x7087, true);
  sceneData.set(world, 158);

  const pack = new Uint8Array(116 + sceneData.length);
  const pv = new DataView(pack.buffer);
  const header = new Array(23).fill(0);
  header[0] = 92;
  header[3] = 92;
  header[9] = 92;
  header[13] = 92;
  header[14] = 1;
  header[15] = 100;
  header[17] = 108;
  header[18] = 1;
  header[19] = 116;
  header[21] = 0;
  header[22] = 0;
  setWords(pv, 0, header);
  pv.setUint32(92, 0, true);
  pv.setUint32(96, 4, true);
  pack.set(utf16le('main'), 100);
  pv.setUint32(108, 0, true);
  pv.setUint32(112, sceneData.length, true);
  pack.set(sceneData, 116);
  return pack;
}

test('loader.scene_pck decodes Scene.pck tables, XOR scene strings, raw gate and Gameexe configuration (anchor:loader.scene_pck)', () => {
  const pack = new SiglusScenePack(rawScenePack());
  assert.deepEqual(pack.sceneNames, ['main']);
  assert.deepEqual(pack.propertyNames, []);
  assert.deepEqual(pack.commandNames, []);
  const scene = pack.scene('MAIN');
  assert.equal(scene.name, 'main');
  assert.deepEqual([...scene.code], []);
  assert.deepEqual(scene.strings, ['hello', 'world!']);
  assert.deepEqual(scene.labels, []);
  assert.deepEqual(scene.entries, []);
  assert.equal(pack.scene('main'), scene, 'scene lookup caches decoded scenes');

  const text = utf16le('#FLAG . CNT = 7\r\n#NAMAE = "a"\r\n#NAMAE.1 = "b"\r\n');
  const payload = literalLz(text);
  xorCycle(payload, configXor);
  const configFile = new Uint8Array(8 + payload.length);
  new DataView(configFile.buffer).setUint32(4, 0, true);
  configFile.set(payload, 8);
  const config = pack.configuration(configFile);
  assert.equal(config.get('FLAG.CNT'), '7');
  assert.deepEqual(config.nameEntries, ['"a"', '"b"']);
});

// --- Wave 2 lane 4 slice 2: keylist, face, globals, SE, counters, EXCALL fonts,
// screen effects, and OVK/OWP decoders ---------------------------------------

test('keylist wait and indexed key edges compose across real router/display input state (cmd:24.-1.*.1 cmd:24.0)', async () => {
  const {player, display, cmd} = makeHarness();
  Object.assign(display, {
    vkDown: new Set(),
    vkPressed: new Set(),
    vkReleased: new Set(),
    vkSampledPressed: new Set(),
    vkSampledReleased: new Set(),
    vkDownUpPhase: new Map(),
    vkSampledDownUp: new Set(),
    vkHolds: new Map(),
    pageControls() {},
  });
  const delays = [];
  player.delay = async (ms, skippable) => {
    delays.push([ms, skippable]);
    return 0;
  };
  player.pruneDeadButtonGroups = () => {};

  // cmd:24.0 keylist.wait and member 1 wait_key both enter waitAtPage.
  assert.equal(await cmd([24, 0]), 0);
  assert.equal(delays.length, 1);
  assert.equal(await cmd([24, 1]), 0);
  assert.equal(delays.length, 2);

  // Record a press, sample the key bank through cmd:24.5, then read the
  // keylist[key] edge operations through cmd:24.-1.*.1 concrete paths.
  display.recordKeyInput({
    keyCode: 13,
    type: 'keydown',
    repeat: false,
    target: null,
    preventDefault() {},
  });
  assert.equal(await cmd([24, -1, 13, 1]), 0, 'press edge is pending before sample');
  assert.equal(await cmd([24, 5]), 0);
  assert.equal(await cmd([24, -1, 13, 1]), 1, 'op1 on_down reads the sampled press');
  assert.equal(await cmd([24, -1, 13, 6]), 1, 'op6 is_down');
  assert.equal(await cmd([24, -1, 13, 7]), 0, 'op7 is_up');
  assert.equal(await cmd([24, -1, 13, 0]), 1800, 'op0 angle default');
  assert.equal(await cmd([24, -1, 200, 0]), 1800, 'second key wildcard alias');
  assert.equal(await cmd([24, -1, 200, 6]), 0, 'second key not down');
  assert.equal(await cmd([24, -1, 256, 1]), 0, 'out-of-range key rejected');

  // cmd:24.3 clears sampled edges while keeping the physical down state.
  assert.equal(await cmd([24, 3]), 0);
  assert.equal(await cmd([24, -1, 13, 1]), 0, 'sampled edge cleared');
  assert.equal(await cmd([24, -1, 13, 6]), 1, 'physical key stays down');

  // Release and resample: op4 on_up, op7 is_up, op5 on_down_up.
  display.recordKeyInput({
    keyCode: 13,
    type: 'keyup',
    repeat: false,
    target: null,
    preventDefault() {},
  });
  assert.equal(await cmd([24, 5]), 0);
  assert.equal(await cmd([24, -1, 13, 4]), 1, 'op4 on_up reads the sampled release');
  assert.equal(await cmd([24, -1, 13, 5]), 0, 'clear reset the stored down_up phase');
  assert.equal(await cmd([24, -1, 13, 6]), 0, 'op6 is_down false');
  assert.equal(await cmd([24, -1, 13, 7]), 1, 'op7 is_up true');

  // A fresh down/up cycle completes the 3-state down_up phase.
  display.recordKeyInput({
    keyCode: 13,
    type: 'keydown',
    repeat: false,
    target: null,
    preventDefault() {},
  });
  assert.equal(await cmd([24, 5]), 0);
  display.recordKeyInput({
    keyCode: 13,
    type: 'keyup',
    repeat: false,
    target: null,
    preventDefault() {},
  });
  assert.equal(await cmd([24, 5]), 0);
  assert.equal(await cmd([24, -1, 13, 5]), 1, 'op5 on_down_up after a full cycle');
});

test('face, global close, no-op, newline and slide reset compose through real router/display state (cmd:41 cmd:57 cmd:60 cmd:62 cmd:122)', async () => {
  const {player, display, calls, cmd} = makeHarness({
    'WAKU.000.FACE.000.POS': '24,24',
    'WAKU.000.FACE.001.POS': '500,80',
  });
  const graphics = [];
  const shown = [];
  display.objectGraphic = async (name) => {
    graphics.push(name);
    return {name};
  };
  display.showMessageFaces = async (objects) => shown.push(objects);
  display.windowIndex = 0;

  // cmd:41 [slot, name] and [name] forms stamp FACE.nnn.POS offsets and
  // populate the active window face map.
  assert.equal(
    await player.command({
      path: [41],
      args: [0, 'face-a'],
      named: [],
      scene: 'main',
      line: 1,
    }),
    0,
  );
  let faces = player.messageFaces.get(0);
  assert.equal(faces.get(0).name, 'face-a');
  assert.equal(faces.get(0).visible, true);
  assert.deepEqual([faces.get(0).x, faces.get(0).y], [24, 24]);
  assert.deepEqual(faces.get(0).frames[0], {name: 'face-a'});
  assert.deepEqual(graphics, ['face-a']);
  assert.equal(shown.at(-1)[0].name, 'face-a');

  assert.equal(
    await player.command({
      path: [41],
      args: [1, 'face-b'],
      named: [],
      scene: 'main',
      line: 2,
    }),
    0,
  );
  faces = player.messageFaces.get(0);
  assert.equal(faces.get(1).name, 'face-b');
  assert.deepEqual([faces.get(1).x, faces.get(1).y], [500, 80]);

  // Single-argument form addresses slot 0; an empty name clears visibility.
  assert.equal(
    await player.command({path: [41], args: ['face-c'], named: [], scene: 'main', line: 3}),
    0,
  );
  assert.equal(player.messageFaces.get(0).get(0).name, 'face-c');
  assert.equal(
    await player.command({path: [41], args: [''], named: [], scene: 'main', line: 4}),
    0,
  );
  assert.equal(player.messageFaces.get(0).get(0).visible, false);
  assert.equal(player.messageFaces.get(0).get(0).name, '');

  // Faces are per message window.
  assert.equal(
    await player.command({
      path: [41],
      args: [0, 'face-w1'],
      named: [],
      scene: 'main',
      line: 5,
      // window selection via cmd 8 below
    }),
    0,
  );
  assert.equal(await cmd([8], [1]), 0);
  assert.equal(
    await player.command({
      path: [41],
      args: [0, 'face-window1'],
      named: [],
      scene: 'main',
      line: 6,
    }),
    0,
  );
  assert.equal(player.messageFaces.get(1).get(0).name, 'face-window1');

  // cmd:57 closes the active window only and resets page voice/text state.
  player.pageVoices = [{id: 3}];
  player.pendingText = true;
  const closeBefore = calls.closeMessage;
  assert.equal(
    await player.command({path: [57], args: [], named: [], scene: 'main', line: 7}),
    0,
  );
  assert.equal(calls.closeMessage, closeBefore + 1);
  assert.equal(player.messageFaces.has(1), false);
  assert.equal(player.messageFaces.has(0), true);
  assert.deepEqual(player.pageVoices, []);
  assert.equal(player.pendingText, false);

  // cmd:60 is a handled success no-op that leaves the remaining state intact.
  const closeAfter = calls.closeMessage;
  const remainingFaces = player.messageFaces.get(0);
  assert.equal(
    await player.command({path: [60], args: [], named: [], scene: 'main', line: 8}),
    0,
  );
  assert.equal(calls.closeMessage, closeAfter);
  assert.equal(player.messageFaces.get(0), remainingFaces);

  // cmd:62 queues display.newline through the same message-action queue.
  const newlineBefore = calls.newline;
  assert.equal(
    await player.command({path: [62], args: [], named: [], scene: 'main', line: 9}),
    0,
  );
  assert.equal(calls.newline, newlineBefore + 1);

  // cmd:122 resets the window slide with no time argument.
  const slides = [];
  display.setMessageSlide = (time) => slides.push(time);
  assert.equal(
    await player.command({path: [122], args: [], named: [], scene: 'main', line: 10}),
    0,
  );
  assert.deepEqual(slides, [undefined]);
});

test('SE min volume, play_koe, wait and wait_key share real router/audio state (cmd:45.3 cmd:45.6 cmd:45.8 cmd:45.10)', async () => {
  const {player, audio, cmd} = makeHarness();
  const voiceStarts = [];
  const waits = [];
  audio.voiceStart = (id, channel) => voiceStarts.push([id, channel]);
  audio.setChannelLevel('se', 120, 0);
  assert.equal(audio.channelLevel('se'), 120);

  // cmd:45.3 se.set_volume_min stores level 0 (with optional positional fade).
  assert.equal(await cmd([45, 3], [250]), 0);
  assert.equal(audio.channelLevel('se'), 0);
  audio.setChannelLevel('se', 200, 0);
  assert.equal(await cmd([45, 3]), 0);
  assert.equal(audio.channelLevel('se'), 0);

  // cmd:45.6 se.play_koe starts the voice on the SE mixer.
  assert.equal(await cmd([45, 6], [1234]), 0);
  assert.deepEqual(voiceStarts, [[1234, 'se']]);
  assert.equal(await cmd([45, 6], [77]), 0);
  assert.deepEqual(voiceStarts, [
    [1234, 'se'],
    [77, 'se'],
  ]);

  // cmd:45.8 wait is non-skippable; cmd:45.10 wait_key is skippable.
  player.waitAudio = async (channel, skippable) => {
    waits.push([channel, skippable]);
    return 0;
  };
  assert.equal(await cmd([45, 8]), 0);
  assert.equal(await cmd([45, 10]), 0);
  assert.deepEqual(waits, [
    ['se', false],
    ['se', true],
  ]);
});

test('scene and EXCALL counters compose across direct roots and stage alias spellings (cmd:40.-1.*.1 cmd:40.-1.*.6 cmd:40.-1.*.11 cmd:65.-1.*.6.-1.*.1 cmd:65.-1.*.6.-1.*.9)', async (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const {player, calls, cmd} = makeHarness({'COUNTER.CNT': '16'});
  const delays = [];
  player.delay = async (ms, skippable) => {
    delays.push([ms, skippable]);
    return 0;
  };

  // cmd:40.-1.*.11 start_frame_real stores from/to/duration on story counter 0.
  assert.equal(await cmd([40, -1, 0, 11], [10, 20, 1000]), 0);
  assert.deepEqual(player.sceneCounters.get(0), {
    start: 1000,
    from: 10,
    range: {to: 20, duration: 1000},
  });
  now = 1250;
  assert.equal(await cmd([40, -1, 0, 1]), 12);

  // cmd:40.-1.*.1 get and .9 start_real direct spellings.
  now = 1300;
  assert.equal(await cmd([40, -1, 0, 9]), 0);
  assert.deepEqual(player.sceneCounters.get(0), {start: 1300, from: 0});
  now = 1800;
  assert.equal(await cmd([40, -1, 0, 1]), 500);

  // Stage alias [65,-1,0,6,-1,id,op] routes to the story counter partition.
  now = 1900;
  assert.equal(await cmd([65, -1, 0, 6, -1, 0, 9]), 0);
  now = 2400;
  assert.equal(await cmd([65, -1, 0, 6, -1, 0, 1]), 500);
  assert.equal(await cmd([65, -1, 0, 6, -1, 1, 11], [10, 20, 1000]), 0);
  assert.equal(await cmd([40, -1, 1, 1]), 10);
  now = 2900;
  assert.equal(await cmd([40, -1, 1, 1]), 15);

  // cmd:40.-1.*.6 wait renders objects and delays target minus elapsed.
  const rendersBefore = calls.renderObjects;
  assert.equal(await cmd([40, -1, 1, 6], [25]), 0);
  assert.equal(calls.renderObjects, rendersBefore + 1);
  assert.deepEqual(delays.at(-1), [10, false]);
  assert.equal(await cmd([65, -1, 0, 6, -1, 0, 6], [1500]), 0);
  assert.equal(calls.renderObjects, rendersBefore + 2);
  assert.deepEqual(delays.at(-1), [500, false]);
  assert.equal(await cmd([40, -1, 1, 9]), 0);
  now = 3000;
  assert.equal(await cmd([40, -1, 1, 1]), 100);

  // EXCALL partition: allocate, then drive wildcard and member-6 alias forms.
  assert.equal(await cmd([65, 4]), 0);
  assert.equal(player.excallAllocated, true);
  assert.equal(await cmd([65, -1, 1, 6, -1, 0, 9]), 0);
  assert.deepEqual(player.systemCounters.get(0), {start: 3000, from: 0});
  assert.equal(await cmd([65, -1, 2, 6, -1, 1, 9]), 0);
  assert.deepEqual(player.systemCounters.get(1), {start: 3000, from: 0});
  assert.equal(await cmd([65, 6, -1, 2, 9]), 0);
  assert.deepEqual(player.systemCounters.get(2), {start: 3000, from: 0});
  assert.equal(await cmd([65, 6, -1, 3, 11], [10, 20, 1000]), 0);
  assert.deepEqual(player.systemCounters.get(3), {
    start: 3000,
    from: 10,
    range: {to: 20, duration: 1000},
  });
  now = 3500;
  assert.equal(await cmd([65, -1, 1, 6, -1, 0, 1]), 500);
  assert.equal(await cmd([65, -1, 2, 6, -1, 0, 1]), 500);
  assert.equal(await cmd([65, 6, -1, 0, 1]), 500);
  assert.equal(await cmd([65, -1, 1, 6, -1, 1, 1]), 500);
  assert.equal(await cmd([65, -1, 2, 6, -1, 1, 1]), 500);
  assert.equal(await cmd([65, 6, -1, 1, 1]), 500);
  assert.equal(await cmd([65, 6, -1, 2, 1]), 500);
  assert.equal(await cmd([65, 6, -1, 3, 1]), 15);
  assert.equal(await cmd([65, -1, 0, 6, -1, 1, 1]), 600);

  const rendersExcall = calls.renderObjects;
  assert.equal(await cmd([65, -1, 1, 6, -1, 3, 6], [25]), 0);
  assert.equal(calls.renderObjects, rendersExcall + 1);
  assert.deepEqual(delays.at(-1), [10, false]);
  assert.equal(await cmd([65, 6, -1, 3, 6], [25]), 0);
  assert.equal(calls.renderObjects, rendersExcall + 2);
  assert.deepEqual(delays.at(-1), [10, false]);

  assert.equal(await cmd([65, -1, 2, 6, -1, 4, 9]), 0);
  assert.equal(await cmd([65, 6, -1, 5, 9]), 0);
  now = 3600;
  assert.equal(await cmd([65, -1, 1, 6, -1, 4, 1]), 100);
  now = 3700;
  assert.equal(await cmd([65, 6, -1, 5, 1]), 200);
});

test('EXCALL script font name/bold overrides route direct and stage aliases and reset on init (cmd:65.13.89 cmd:65.13.90 cmd:65.13.91)', async () => {
  const {player, cmd} = makeHarness();
  assert.equal(await cmd([65, 4]), 0);
  assert.equal(player.excallAllocated, true);

  const nameSetters = [
    [65, 13, 87],
    [65, -1, 0, 13, 87],
    [65, -1, 1, 13, 87],
    [65, -1, 2, 13, 87],
  ];
  for (let i = 0; i < nameSetters.length; i++) {
    assert.equal(await cmd(nameSetters[i], [`Font${i}`]), 0);
    assert.equal(await cmd([65, 13, 88]), `Font${i}`);
  }

  const nameInits = [
    [65, 13, 89],
    [65, -1, 0, 13, 89],
    [65, -1, 1, 13, 89],
    [65, -1, 2, 13, 89],
  ];
  for (let i = 0; i < nameInits.length; i++) {
    assert.equal(await cmd(nameSetters[i], [`Reset${i}`]), 0);
    assert.equal(await cmd([65, 13, 88]), `Reset${i}`);
    assert.equal(await cmd(nameInits[i]), 0);
    assert.equal(await cmd([65, 13, 88]), '', `init_font_name alias ${i}`);
    assert.equal(player.systemFont.name, undefined);
  }

  const boldSetters = [
    [65, 13, 90],
    [65, -1, 0, 13, 90],
    [65, -1, 1, 13, 90],
    [65, -1, 2, 13, 90],
  ];
  const boldValues = [5, 7, 0, -3];
  for (let i = 0; i < boldSetters.length; i++) {
    assert.equal(await cmd(boldSetters[i], [boldValues[i]]), 0);
    assert.equal(await cmd([65, 13, 92]), boldValues[i]);
  }

  const boldInits = [
    [65, 13, 91],
    [65, -1, 0, 13, 91],
    [65, -1, 1, 13, 91],
    [65, -1, 2, 13, 91],
  ];
  for (let i = 0; i < boldInits.length; i++) {
    assert.equal(await cmd(boldSetters[i], [10 + i]), 0);
    assert.equal(await cmd([65, 13, 92]), 10 + i);
    assert.equal(await cmd(boldInits[i]), 0);
    assert.equal(await cmd([65, 13, 92]), -1, `init_font_futoku alias ${i}`);
    assert.equal(player.systemFont.bold, undefined);
  }
});

test('screen effect rate wait and layer props compose through real router/player state (cmd:70.31.-1.*.24.4 prop:70.31.-1.*.33)', async (t) => {
  let now = 7000;
  t.mock.method(performance, 'now', () => now);
  const {player, display, cmd} = makeHarness();
  const delays = [];
  const applied = [];
  player.delay = async (ms, skippable) => {
    delays.push([ms, skippable]);
    return 0;
  };
  display.setScreenEffect = (agg) => applied.push(agg);
  display.setRangedEffects = () => {};

  assert.equal(await cmd([70, 31, -1, 1, 24, 0], [255, 60000, 0, 0]), 0);
  assert.equal(player.stageEffects.has('70.1'), true);
  assert.equal(player.stageEffects.get('70.1').props.get(10), 255);
  assert.equal(await cmd([70, 31, -1, 1, 24, 4]), 0);
  assert.deepEqual(delays, [[60000, false]]);
  assert.equal(player.stageEffects.get('70.1').events.has(24), false);
  assert.ok(applied.length > 0);

  now = 8000;
  assert.equal(await cmd([70, 31, -1, 0, 24, 0], [128, 30000, 0, 0]), 0);
  assert.equal(player.stageEffects.get('70.0').props.get(10), 128);
  now = 9000;
  assert.equal(await cmd([70, 31, -1, 0, 24, 4]), 0);
  assert.deepEqual(delays.at(-1), [29000, false]);
  assert.equal(player.stageEffects.get('70.0').events.has(24), false);

  assert.equal(player.property([70, 31, -1, 2, 33]), -2147483648);
  assert.equal(player.property([70, 31, -1, 2, 34]), 2147483647);
  assert.equal(player.property([70, 31, -1, 2, 33], 300), 300);
  assert.equal(player.property([70, 31, -1, 2, 33]), 300);
  assert.equal(player.property([70, 31, -1, 3, 33]), -2147483648);
  assert.equal(player.property([70, 31, -1, 3, 34], -300), -300);
  assert.equal(player.property([70, 31, -1, 3, 33], 10), 10);
  assert.equal(player.property([70, 31, -1, 32, 33], 42), 42);
  assert.equal(player.property([70, 31, -1, 2, 33]), 300);
});

function decodeAudioSource(bytes) {
  const data = Uint8Array.from(bytes);
  return {
    size: data.length,
    async read(offset, length) {
      return data.slice(offset, offset + Math.min(length, data.length - offset));
    },
  };
}

function makeDecodeAudioHarness(t, files) {
  const decodedMagic = [];
  const document = new EventTarget();
  document.defaultView = Object.assign(new EventTarget(), {
    localStorage: {getItem: () => null, setItem() {}, removeItem() {}},
  });
  class Context extends EventTarget {
    currentTime = 10;
    destination = {};
    sampleRate = 48000;
    state = 'running';
    createBuffer(channels, length, sampleRate) {
      const data = Array.from({length: channels}, () => new Float32Array(length));
      return {
        duration: length / sampleRate,
        length,
        numberOfChannels: channels,
        sampleRate,
        getChannelData: (index) => data[index],
      };
    }
    async decodeAudioData(data) {
      const magic = new TextDecoder().decode(new Uint8Array(data, 0, 4));
      assert.ok(magic === 'OggS' || magic === 'RIFF');
      decodedMagic.push(magic);
      return this.createBuffer(1, magic === 'RIFF' ? 240000 : 480000, this.sampleRate);
    }
    createBufferSource() {
      return {
        connect: (destination) => destination,
        disconnect() {},
        start(...args) {
          this.started = args;
        },
        stop(time = 0) {
          this.stopped = time;
        },
      };
    }
    createGain() {
      const events = [];
      return {
        connect(destination) {
          return destination;
        },
        disconnect() {},
        events,
        gain: {
          setValueAtTime: (...args) => events.push(['set', ...args]),
          linearRampToValueAtTime: (...args) => events.push(['ramp', ...args]),
          cancelScheduledValues: (time) => events.push(['cancel', time]),
          cancelAndHoldAtTime: (time) => events.push(['hold', time]),
        },
      };
    }
    async close() {}
  }
  const previous = new Map();
  for (const [name, value] of Object.entries({
    AudioContext: Context,
    document,
    location: {search: ''},
  })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {value, configurable: true});
  }
  t.after(() => {
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  const audio = new SiglusAudio(
    new Map(files),
    new Map(),
    {
      ownerDocument: document,
      dataset: {},
      dispatchEvent() {},
    },
    '',
  );
  t.after(() => audio.dispose());
  return {audio, decodedMagic};
}

test('anchor:decoder.ovk voice bank and anchor:decoder.owp OWP effect decode end-to-end through real SiglusAudio', async (t) => {
  const plainOgg = Uint8Array.from([
    0x4f, 0x67, 0x67, 0x53, 0x00, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x01, 0x02, 0x11,
  ]);
  const owpKey = 0x5a;
  const encodedOwp = plainOgg.map((byte) => byte ^ owpKey);
  assert.deepEqual(decodeOwp(encodedOwp.slice()), plainOgg);

  const ovkKey = 0x33;
  const ovkEntryId = 7;
  const voicePayload = plainOgg.map((byte) => byte ^ ovkKey);
  const ovkBank = new Uint8Array(20 + voicePayload.length);
  const bankView = new DataView(ovkBank.buffer);
  bankView.setInt32(0, 1, true);
  bankView.setUint32(4, voicePayload.length, true);
  bankView.setUint32(8, 20, true);
  bankView.setUint32(12, ovkEntryId, true);
  ovkBank.set(voicePayload, 20);
  const bankSource = decodeAudioSource(ovkBank);
  const index = await ovkIndex(bankSource);
  assert.deepEqual(index.get(ovkEntryId), {offset: 20, size: voicePayload.length});
  assert.deepEqual(await readOvk(bankSource, index.get(ovkEntryId)), plainOgg);

  const {audio, decodedMagic} = makeDecodeAudioHarness(t, [
    ['wav/theme.owp', decodeAudioSource(encodedOwp)],
    ['koe/z0001.ovk', bankSource],
  ]);
  // OWP effect path: wav/theme.owp -> decodeOwp -> OggS decodeAudioData -> SE channel.
  await audio.effect('se', 'theme');
  assert.equal(audio.channelState('se'), 1);
  assert.deepEqual(decodedMagic, ['OggS']);
  audio.stop('se', 0);
  assert.equal(audio.channelState('se'), 0);

  // OVK voice path: koe/z0001.ovk -> ovkIndex/readOvk -> OggS decodeAudioData -> voice channel.
  await audio.voice(100000 + ovkEntryId, 'voice');
  assert.equal(audio.channelState('voice'), 1);
  assert.deepEqual(decodedMagic, ['OggS', 'OggS']);
  assert.equal(audio.channelLevel('voice'), 255);
  audio.stop('voice', 0);
  assert.equal(audio.channelState('voice'), 0);
});

// --- Wave 2 lane 4 slice 3: EXCALL script/counter, selbtn, cgtable, masks,
// screen effect init, SE check/play, mouse input and joypad release state ----

test('EXCALL shadow font, joypad override and counter start/get compose through real router/cursor-shortcuts/joypad state (cmd:65.13.93 cmd:65.13.94 cmd:65.13.98 cmd:65.13.99 cmd:65.6.-1.*.1 cmd:65.6.-1.*.3)', async (t) => {
  let now = 3000;
  t.mock.method(performance, 'now', () => now);
  const {player, cmd} = makeHarness({'JOYPAD.ALLOW_JOYPAD_MODE': '0'});
  player.joypad = new SiglusJoypad();

  // EXCALL.script font shadow override: set (93), query (95), init (94).
  assert.equal(await cmd([65, 13, 95]), -1, 'shadow defaults to -1');
  assert.equal(await cmd([65, 13, 87], ['ShadowFont']), 0);
  assert.equal(await cmd([65, 13, 90], [4]), 0);
  assert.equal(await cmd([65, 13, 93], [7]), 0);
  assert.equal(await cmd([65, 13, 95]), 7, 'set_font_shadow stores the supplied value');
  assert.equal(await cmd([65, 13, 88]), 'ShadowFont');
  assert.equal(await cmd([65, 13, 92]), 4);
  assert.equal(await cmd([65, 13, 94]), 0);
  assert.equal(await cmd([65, 13, 95]), -1, 'init_font_shadow resets the shadow override');
  assert.equal(await cmd([65, 13, 88]), 'ShadowFont', 'init_font_shadow leaves the name intact');
  assert.equal(await cmd([65, 13, 92]), 4, 'init_font_shadow leaves bold intact');

  // EXCALL joypad-mode override (98 set / 99 reset) drives real
  // cursor-shortcuts joypadModeActive under an active system call.
  player.joypad.active = true;
  player.systemCallDepth = 1;
  assert.equal(await cmd([65, 13, 100]), -1);
  assert.equal(player.joypadModeActive(), false, 'default config level 0 disables joypad mode');
  assert.equal(await cmd([65, 13, 98], [1]), 0);
  assert.equal(await cmd([65, 13, 100]), 1);
  assert.equal(player.joypadModeActive(), true, 'EXCALL override 1 enables joypad mode');
  assert.equal(await cmd([65, 13, 99]), 0);
  assert.equal(await cmd([65, 13, 100]), -1);
  assert.equal(player.joypadModeActive(), false, 'override reset restores config gating');
  assert.equal(await cmd([65, 13, 98], [0]), 0);
  assert.equal(player.joypadModeActive(), false, 'EXCALL override 0 forces joypad mode off');

  // EXCALL counter start (op 3) and get (op 1) through concrete wildcard slots.
  assert.equal(await cmd([65, 4]), 0);
  assert.equal(player.excallAllocated, true);
  player.systemCounters.clear();
  assert.equal(await cmd([65, 6, -1, 0, 3]), 0);
  assert.deepEqual(player.systemCounters.get(0), {start: 3000, from: 0});
  assert.equal(await cmd([65, 6, -1, 0, 1]), 0);
  now = 3250;
  assert.equal(await cmd([65, 6, -1, 0, 1]), 250, 'start then get elapsed counter value');
  assert.equal(await cmd([65, 6, -1, 2, 3]), 0);
  now = 3750;
  assert.equal(await cmd([65, 6, -1, 2, 1]), 500);
  assert.equal(await cmd([65, 6, -1, 0, 1]), 750);
  assert.equal(await cmd([65, 6, -1, 0, 2]), 0);
  assert.equal(player.systemCounters.has(0), false);
  assert.equal(await cmd([65, 6, -1, 0, 1]), 0);
  assert.equal(await cmd([65, 6, -1, 0, 3]), 0);
  now = 4250;
  assert.equal(await cmd([65, 6, -1, 0, 1]), 500);
});

test('screen effect init and end_layer property compose with real screen-effects/display aggregates (cmd:70.31.-1.*.30 prop:70.31.-1.*.34)', async (t) => {
  t.mock.method(performance, 'now', () => 7000);
  const {player, display, cmd} = makeHarness();
  const applied = [];
  const ranged = [];
  display.setScreenEffect = (agg) => applied.push(agg);
  display.setRangedEffects = (effects, message) => ranged.push({effects, message: message(0)});

  assert.equal(player.property([70, 31, -1, 1, 33]), -2147483648);
  assert.equal(player.property([70, 31, -1, 1, 34]), 2147483647);
  assert.equal(player.property([70, 31, -1, 1, 34], 500), 500);
  assert.equal(player.property([70, 31, -1, 1, 34]), 500);
  assert.equal(player.property([70, 31, -1, 2, 34]), 2147483647, 'sibling slot default');
  assert.equal(player.property([70, 31, -1, 2, 34], -300), -300);
  assert.equal(player.property([70, 31, -1, 2, 34]), -300, 'raw signed layer prop stores unclamped');

  assert.equal(player.property([70, 31, -1, 0, 5], 40), 40);
  assert.equal(player.property([70, 31, -1, 1, 5], 200), 200);
  assert.equal(player.stageEffects.get('70.0').props.get(5), 40);
  assert.equal(player.stageEffects.get('70.1').props.get(5), 200);
  assert.equal(await cmd([70, 31, -1, 1, 14, 0], [100, 1000, 0, 0]), 0);
  assert.equal(player.stageEffects.get('70.1').props.get(0), 100);
  assert.equal(player.stageEffects.get('70.1').events.has(14), true);

  assert.equal(await cmd([70, 31, -1, 1, 30]), 0);
  assert.equal(player.stageEffects.get('70.1').props.size, 0, 'init clears slot properties');
  assert.equal(player.stageEffects.get('70.1').events.size, 0, 'init clears slot intEvents');
  assert.equal(player.property([70, 31, -1, 1, 34]), 2147483647, 'init restores end_layer default');
  assert.equal(player.property([70, 31, -1, 1, 33]), -2147483648);
  assert.equal(player.stageEffects.get('70.0').props.get(5), 40, 'sibling slot untouched');
  assert.equal(applied.at(-1).bright, 40, 'screen aggregate shows only the sibling bright effect');
  assert.equal(ranged.at(-1).message[0], 200, 'message layer resolver remains wired');
});

test('cgtable set_all and look-percent compose with real CGTABLE parsing and localStorage persistence (cmd:78.9 cmd:78.6)', async () => {
  const rows = [
    ['CG_A', 0],
    ['CG_B', 1],
    ['CG_C', 2],
    ['CG_D', 3],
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
  const {player, cmd} = makeHarness({
    CGTABLE_FILE: '"table.cgm"',
    CGTABLE_FLAG_CNT: '32',
  });
  player.game.files.set('dat/table.cgm', {
    size: bytes.length,
    read: async () => bytes,
  });

  await withLocalStorage(async (store) => {
    assert.equal(await cmd([78, 9], [1]), 0);
    assert.equal(await cmd([78, 5]), 4);
    assert.equal(await cmd([78, 6]), 100, 'all four rows viewed is 100 percent');
    assert.deepEqual(
      new Map(JSON.parse(store.get('w2-lane4-vm-router:cgtable') ?? '[]')),
      new Map([
        [0, 1],
        [1, 1],
        [2, 1],
        [3, 1],
      ]),
    );
    assert.equal(await cmd([78, 9], [0]), 0);
    assert.equal(await cmd([78, 6]), 0);
    assert.equal(await cmd([78, 3], ['CG_A', 1]), 0);
    assert.equal(await cmd([78, 6]), 25, 'one of four viewed rounds to 25 percent');
    assert.equal(await cmd([78, 3], ['CG_B', 2]), 0);
    assert.equal(await cmd([78, 6]), 25, 'raw value 2 is not counted as viewed');
    assert.equal(await cmd([78, 2], ['CG_B']), 2);
    assert.equal(await cmd([78, 3], ['CG_B', 1]), 0);
    assert.equal(await cmd([78, 6]), 50, 'two of four viewed is 50 percent');
    assert.equal(await cmd([78, 2], ['CG_B']), 1);
  });
});

test('mask x offset property and x_eve command share real display mask state and save snapshot (prop:135.-1.*.4 cmd:135.-1.*.2.3)', async (t) => {
  t.mock.method(performance, 'now', () => 4000);
  const {player, display, cmd} = makeHarness({'MASK.CNT': '4'});

  player.objectsDirty = false;
  assert.equal(player.property([135, -1, 1, 4], 33), 33);
  assert.equal(display.objectMasks.get(1).x, 33);
  assert.equal(player.objectsDirty, true);
  assert.equal(player.property([135, -1, 1, 4]), 33);
  assert.equal(player.property([135, -1, 1, 5], 44), 44);
  assert.equal(player.property([135, -1, 1, 5]), 44);
  assert.equal(player.property([135, -1, 1, 4]), 33, 'x and y offsets stay independent');
  assert.equal(player.property([135, -1, 2, 4], 55), 55);
  assert.equal(display.objectMasks.get(2).x, 55);

  const saved = display.saveObjectMasks();
  assert.ok(saved.some(([slot, entry]) => slot === 1 && entry.x === 33 && entry.y === 44));
  assert.ok(saved.some(([slot, entry]) => slot === 2 && entry.x === 55));
  assert.equal(player.property([135, -1, 9, 4], 77), 0, 'out-of-range slot rejected');
  assert.equal(display.objectMasks.has(9), false);

  player.objectsDirty = false;
  assert.equal(await cmd([135, -1, 1, 2, 0], [100, 500, 0, 0]), 0);
  assert.equal(player.maskEvents.get('1.x').from, 33, 'x_eve starts from the property offset');
  assert.equal(player.maskEvents.get('1.x').target, 100);
  assert.equal(display.objectMasks.get(1).x, 100);
  assert.equal(player.objectsDirty, true);
  assert.equal(await cmd([135, -1, 1, 2, 3]), 0);
  assert.equal(player.maskEvents.has('1.x'), false);
  assert.equal(player.property([135, -1, 1, 4]), 100);
});

test('selbtn choice resolves through real router/player config, namae expansion and read-flag persistence (cmd:76)', async () => {
  const {player, display, audio, cmd} = makeHarness({
    'SE.000': '"hover"',
    'SE.001': '"decide"',
    'SE.002': '"cancel"',
  });
  const calls = [];
  const sounds = [];
  audio.effectStart = (channel, name) => sounds.push([channel, name]);
  display.showSelectionButtons = async (call, onChoose, onHover) => {
    calls.push(call);
    onHover?.();
    const enabled = call.items.filter((item) => item.dispFlag === 1).length;
    onChoose(enabled >= 2 ? 1 : enabled === 1 ? 0 : -1);
  };
  display.finishSelectionButtons = async (chosen, animate) => {
    calls.push({finished: chosen, animate});
  };
  display.clearSelectionButtons = () => {};

  await withLocalStorage(async (store) => {
    player.namaeValues.set(0, 'Alice');
    player.skip = true;
    const chosen = await cmd([76], ['％Ａ', 1, 'Opt B', 1], [], {readFlag: 7});
    assert.equal(chosen, 1);
    assert.equal(player.lastSelectionMessage, 'Opt B');
    assert.equal(player.skip, false);
    assert.equal(calls[0].items[0].text, 'Alice', 'choice text expands the namae token');
    assert.deepEqual(sounds, [
      ['se', 'hover'],
      ['se', 'decide'],
    ]);
    assert.equal(player.readFlags.get('main').has(7), true);
    assert.equal(
      store.get('w2-lane4-vm-router:read'),
      JSON.stringify([['main', [7]]]),
    );
    assert.equal(calls.at(-1).finished, 1);

    const callCount = calls.length;
    const disabled = await cmd([76], ['Disabled', 2]);
    assert.equal(disabled, -1);
    assert.equal(calls.length, callCount, 'disabled-only selbtn never opens the selection UI');
    assert.equal(player.lastSelectionMessage, 'Opt B', 'disabled-only early reject keeps prior choice');
  });
});

test('mouse clear/next, pointer coordinates, button edges and flick ops compose through real router/display input state (cmd:46.4 cmd:46.7.0 cmd:46.7.1 cmd:46.7.10 cmd:46.7.14)', async (t) => {
  t.mock.method(performance, 'now', () => 1000);
  const {display, cmd} = makeHarness();
  display.keys = [createSiglusMouseKeyState(), createSiglusMouseKeyState()];
  display.pointer = [120, 240];
  display.wheelDelta = 0;
  display.sampledWheel = 0;
  display.buttonPointers = new Map();

  assert.equal(await cmd([46, 0]), 120);
  assert.equal(await cmd([46, 1]), 240);
  assert.equal(await cmd([46, 7, 0]), 1800, 'unset flick angle returns 1800');

  display.keys[0].pending.push(true);
  assert.equal(await cmd([46, 8]), 0);
  assert.equal(await cmd([46, 7, 1]), 1, 'left on_down after mouse.next');
  assert.equal(await cmd([46, 7, 6]), 1);
  assert.equal(await cmd([46, 7, 7]), 0);
  assert.equal(await cmd([46, 7, 10]), 0, 'no flick measurement yet');
  assert.equal(await cmd([46, 6, 6]), 0, 'right button bank stays independent');

  const measurement = measureSiglusFlick(100, 0, 100);
  assert.ok(measurement.millimetresPerSecond >= 180);
  assert.equal(Math.trunc(measurement.pixelsPerSecond), 1000);
  display.keys[0].pending.push(measurement);
  assert.equal(await cmd([46, 8]), 0);
  assert.equal(await cmd([46, 7, 4]), 1, 'left on_up release edge');
  assert.equal(await cmd([46, 7, 5]), 1, 'down_up phase completed');
  assert.equal(await cmd([46, 7, 10]), 1, 'flickActive from the mm/s threshold');
  assert.equal(await cmd([46, 7, 14]), 1000, 'pixelsPerSecond flick velocity');
  assert.equal(await cmd([46, 7, 0]), 900, '90 degree flick angle maps to 900');

  display.keys[0].pending.push(true);
  assert.equal(await cmd([46, 8]), 0);
  assert.equal(await cmd([46, 7, 1]), 1);
  display.wheelDelta = 77;
  assert.equal(await cmd([46, 4]), 0);
  assert.equal(await cmd([46, 7, 1]), 0, 'mouse.clear drops the on_down edge');
  assert.equal(await cmd([46, 7, 4]), 0);
  assert.equal(await cmd([46, 7, 5]), 0);
  assert.equal(await cmd([46, 7, 6]), 1, 'mouse.clear keeps the physical down flag');
  assert.deepEqual(display.keys[0].pending, []);
  assert.equal(display.wheelDelta, 0);
  assert.equal(display.sampledWheel, 0);
  assert.equal(await cmd([46, 5]), 0);
});

test('SE play_wait and SE check compose through real router/player config and audio lifecycle state (cmd:45.9 cmd:45.11)', async () => {
  const {player, audio, cmd} = makeHarness({
    'SE.005': '"hilite"',
    'SE.006': '"confirm"',
  });
  const effects = [];
  let seState = 0;
  audio.effectStart = (channel, name) => {
    effects.push([channel, name]);
    seState = 1;
  };
  audio.channelState = (channel) => {
    assert.equal(channel, 'se');
    return seState;
  };
  assert.equal(await cmd([45, 11]), 0);
  assert.equal(await cmd([45, 9], [5]), 0);
  assert.deepEqual(effects, [['se', 'hilite']], '45.9 plays the configured SE id');
  assert.equal(await cmd([45, 11]), 1, '45.11 reports the busy SE channel');
  seState = 2;
  assert.equal(await cmd([45, 11]), 2);
  seState = 0;
  assert.equal(await cmd([45, 11]), 0);

  effects.length = 0;
  assert.equal(await cmd([45, 9], [-1]), 0, 'negative SE id is silent');
  assert.deepEqual(effects, []);
  assert.equal(await cmd([45, 9], [6]), 0);
  assert.deepEqual(effects, [['se', 'confirm']]);
  assert.equal(await cmd([45, 11]), 1);
});

test('joypad released-cycle flag and analog/trigger state compose through real SiglusJoypad sampling (cmd:188.0.-1.*.5)', async (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const {player, cmd} = makeHarness();
  player.joypad = new SiglusJoypad();
  const buttons = Array.from({length: 16}, () => ({pressed: false, value: 0}));
  const pad = {mapping: 'standard', buttons, axes: [0, 0, 0, 0]};
  const op = (code, operation) => cmd([188, 0, -1, code, operation]);

  player.joypad.sample(pad);
  assert.equal(await op(4, 5), 0);
  assert.equal(await op(4, 6), 0);
  buttons[0] = {pressed: true, value: 1};
  player.joypad.sample(pad);
  assert.equal(await op(4, 1), 1, 'pad A press edge');
  assert.equal(await op(4, 5), 0, 'held button is not a completed release cycle');
  now = 1100;
  player.joypad.sample(pad);
  assert.equal(await op(4, 5), 0, 'still held across samples');
  buttons[0] = {pressed: false, value: 0};
  now = 1200;
  player.joypad.sample(pad);
  assert.equal(await op(4, 4), 1, 'released edge');
  assert.equal(await op(4, 5), 1, 'press-cycle completed flag op5');
  assert.equal(await op(5, 5), 0, 'other code stays clear');
  now = 1300;
  player.joypad.sample(pad);
  assert.equal(await op(4, 5), 0, 'next sample clears the released flag');

  pad.axes = [0.25, -0.25, 0, 0];
  buttons[6] = {pressed: false, value: 0.5};
  player.joypad.sample(pad);
  assert.equal(await cmd([188, 1, 0]), 8192);
  assert.equal(await cmd([188, 1, 1]), -8192);
  assert.equal(await cmd([188, 3, 0]), 128);
});

test('story counter start_frame_loop_real wraps through direct and stage alias paths with real player counters (cmd:40.-1.*.13)', async (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const {player, cmd} = makeHarness({'COUNTER.CNT': '16'});

  assert.equal(await cmd([40, -1, 0, 13], [10, 20, 1000]), 0);
  assert.deepEqual(player.sceneCounters.get(0), {
    start: 1000,
    from: 10,
    range: {to: 20, duration: 1000, loop: true},
  });
  now = 1250;
  assert.equal(await cmd([40, -1, 0, 1]), 12);
  now = 3500;
  assert.equal(await cmd([40, -1, 0, 1]), 15, 'loop mode wraps instead of clamping at 20');

  now = 4000;
  assert.equal(await cmd([65, -1, 0, 6, -1, 1, 13], [0, 100, 1000]), 0);
  assert.deepEqual(player.sceneCounters.get(1), {
    start: 4000,
    from: 0,
    range: {to: 100, duration: 1000, loop: true},
  });
  now = 4500;
  assert.equal(await cmd([40, -1, 1, 1]), 50);
  assert.equal(await cmd([65, -1, 0, 6, -1, 1, 1]), 50);
  assert.equal(await cmd([65, -1, 0, 6, -1, 1, 2]), 0);
  assert.equal(player.sceneCounters.has(1), false);
  assert.equal(await cmd([40, -1, 1, 1]), 0);
  assert.equal(await cmd([40, -1, 32, 13], [1, 2, 3]), 0);
  assert.equal(player.sceneCounters.has(32), false);
});

// --- Wave 2 lane 4 slice 4: mouse, input, namae, syscom capture/history,
// anchor dispatchers (bgmtable, btnselitem*, group, key), intlist_event,
// pcmchlist and decoder.g00_loader -----------------------------------------

function lane4I32(value) {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, value >>> 24];
}

function lane4Push(form, value) {
  return [0x02, ...lane4I32(form), ...lane4I32(value)];
}

function lane4PushInt(value) {
  return lane4Push(10, value);
}

function lane4PushStr(index) {
  return lane4Push(20, index);
}

function lane4Elm(...segments) {
  return [0x08, ...segments.flatMap((s) => lane4PushInt(s))];
}

function lane4EncodeArgList(forms) {
  const out = [...lane4I32(forms.length)];
  for (let i = forms.length - 1; i >= 0; i--) {
    const form = forms[i];
    if (Array.isArray(form)) out.push(...lane4I32(-1), ...lane4EncodeArgList(form));
    else out.push(...lane4I32(form));
  }
  return out;
}

function lane4VmCommand(forms = [], namedIds = [], retForm = 0) {
  return [
    0x30,
    ...lane4I32(0),
    ...lane4EncodeArgList(forms),
    ...lane4I32(namedIds.length),
    ...namedIds.toReversed().flatMap(lane4I32),
    ...lane4I32(retForm),
  ];
}

function lane4VmScene(name, code, strings = []) {
  return {
    name,
    code: Uint8Array.from(code),
    strings,
    labels: [],
    entries: [0],
    properties: [],
    commands: [],
    commandNames: [],
  };
}

function lane4VmPack(scenesByName, names = Object.keys(scenesByName)) {
  return {
    sceneNames: names,
    properties: [],
    propertyNames: [],
    commands: [],
    commandNames: [],
    commandScenes: [],
    scene: (name) => scenesByName[name],
  };
}

test('mouse pointer axes, wheel sampling, left/right down_up phases and set_pos refs compose through real router/display/VM state (cmd:46.3 cmd:46.5 cmd:46.6.5 cmd:46.7.5 cmd:46.8 cmd:46.9)', async (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const {player, display, cmd} = makeHarness();
  display.keys = [createSiglusMouseKeyState(), createSiglusMouseKeyState()];
  display.pointer = [120, 240];
  display.wheelDelta = 0;
  display.sampledWheel = 0;
  display.buttonPointers = new Map();

  // cmd:46.3 / cmd:46.2 read the live display pointer axes (y / x).
  assert.equal(await cmd([46, 3]), 240);
  assert.equal(await cmd([46, 2]), 120);
  display.pointer = [512, 384];
  assert.equal(await cmd([46, 3]), 384);

  // cmd:46.5 reads the sampled wheel; cmd:46.8 mouse.next moves wheelDelta
  // into sampledWheel and clears the accumulator.
  display.wheelDelta = 3;
  assert.equal(await cmd([46, 5]), 0);
  assert.equal(await cmd([46, 8]), 0);
  assert.equal(await cmd([46, 5]), 3);
  assert.equal(display.wheelDelta, 0);
  assert.equal(await cmd([46, 8]), 0);
  assert.equal(await cmd([46, 5]), 0, 'next sample clears the sampled wheel');

  // Left button bank: op6 is_down, op7 is_up, op5 down_up_phase completion.
  display.keys[0].pending.push(true);
  now = 1100;
  assert.equal(await cmd([46, 8]), 0);
  assert.equal(await cmd([46, 7, 6]), 1);
  assert.equal(await cmd([46, 7, 7]), 0);
  assert.equal(await cmd([46, 7, 5]), 0, 'held left button has not completed down_up');
  display.keys[0].pending.push(false);
  now = 1200;
  assert.equal(await cmd([46, 8]), 0);
  assert.equal(await cmd([46, 7, 5]), 1, 'left release completes down_up');
  assert.equal(await cmd([46, 7, 4]), 1);
  now = 1300;
  assert.equal(await cmd([46, 8]), 0);
  assert.equal(await cmd([46, 7, 5]), 0, 'phase 2 clears on the following frame');

  // Right button bank is independent: cmd:46.6.5 down_up after release.
  display.keys[1].pending.push(true);
  now = 1400;
  assert.equal(await cmd([46, 8]), 0);
  assert.equal(await cmd([46, 6, 5]), 0, 'right button held');
  display.keys[1].pending.push(false);
  now = 1500;
  assert.equal(await cmd([46, 8]), 0);
  assert.equal(await cmd([46, 6, 5]), 1, 'right release completes down_up');
  assert.equal(await cmd([46, 7, 5]), 0, 'left bank stays untouched');

  // cmd:46.9 writes the display pointer axes through VM reference args.
  display.pointer = [321, 654];
  const assigned = [];
  const scene = lane4VmScene(
    'main',
    [
      ...lane4Elm(46, 9),
      ...lane4Elm(26, -1, 0),
      ...lane4Elm(26, -1, 1),
      ...lane4VmCommand([13, 13], [], 0),
      0x16,
    ],
  );
  const vm = new SiglusVm(
    lane4VmPack({main: scene}, ['main']),
    {
      command: async (command) => player.command(command),
      property: (path, value) => {
        if (value !== undefined) assigned.push([[...path], value]);
        return undefined;
      },
      message: () => {},
      trace: () => {},
    },
    new AbortController().signal,
  );
  player.vm = vm;
  await vm.run('main', 0);
  assert.deepEqual(assigned, [
    [[26, -1, 0], 321],
    [[26, -1, 1], 654],
  ]);
});

test('input decide/cancel mouse, keyboard and joypad aggregates with key state queries compose through real router/display/joypad state (cmd:86.0.1 cmd:86.0.6 cmd:86.1.1 anchor:dispatcher.key)', async () => {
  const {player, display, cmd} = makeHarness();
  Object.assign(display, {
    vkDown: new Set(),
    vkPressed: new Set(),
    vkReleased: new Set(),
    vkSampledPressed: new Set(),
    vkSampledReleased: new Set(),
    vkDownUpPhase: new Map(),
    vkSampledDownUp: new Set(),
    vkHolds: new Map(),
    disabledShortcutKeys: new Set(),
    keys: [createSiglusMouseKeyState(), createSiglusMouseKeyState()],
  });
  player.joypad = new SiglusJoypad();
  const keyEvent = (type, keyCode) => ({
    keyCode,
    type,
    repeat: false,
    target: null,
    preventDefault() {},
  });

  // Keyboard VK_RETURN drives the real display key bank sampled by keylist.next.
  display.recordKeyInput(keyEvent('keydown', 13));
  assert.equal(await cmd([24, 5]), 0);
  assert.equal(await cmd([24, -1, 13, 6]), 1, 'dispatcher.key is_down');
  assert.equal(await cmd([24, -1, 13, 7]), 0, 'dispatcher.key is_up');
  assert.equal(await cmd([86, 0, 1]), 1, 'decide on_down via VK_RETURN');
  assert.equal(await cmd([86, 0, 6]), 1, 'decide is_down via VK_RETURN');
  assert.equal(await cmd([86, 1, 1]), 0, 'cancel unaffected by confirm key');
  display.recordKeyInput(keyEvent('keyup', 13));
  assert.equal(await cmd([24, 5]), 0);
  assert.equal(await cmd([24, -1, 13, 6]), 0);
  assert.equal(await cmd([24, -1, 13, 7]), 1);
  assert.equal(await cmd([86, 0, 1]), 0);
  assert.equal(await cmd([86, 0, 6]), 0);

  // Keyboard 'X' confirm and VK_ESCAPE cancel.
  display.recordKeyInput(keyEvent('keydown', 88));
  display.recordKeyInput(keyEvent('keydown', 27));
  assert.equal(await cmd([24, 5]), 0);
  assert.equal(await cmd([86, 0, 1]), 1, 'X is confirm');
  assert.equal(await cmd([86, 1, 1]), 1, 'Escape is cancel');
  display.recordKeyInput(keyEvent('keyup', 88));
  display.recordKeyInput(keyEvent('keyup', 27));
  assert.equal(await cmd([24, 5]), 0);
  assert.equal(await cmd([86, 0, 1]), 0);
  assert.equal(await cmd([86, 1, 1]), 0);

  // Left mouse button confirm / right mouse button cancel through cmd:46.8.
  display.keys[0].pending.push(true);
  assert.equal(await cmd([46, 8]), 0);
  assert.equal(await cmd([86, 0, 1]), 1, 'left mouse confirms');
  assert.equal(await cmd([86, 1, 1]), 0);
  display.keys[1].pending.push(true);
  assert.equal(await cmd([46, 8]), 0);
  assert.equal(await cmd([86, 1, 1]), 1, 'right mouse cancels');
  assert.equal(await cmd([46, 4]), 0);
  assert.equal(await cmd([46, 8]), 0);
  assert.equal(await cmd([86, 0, 1]), 0);
  assert.equal(await cmd([86, 1, 1]), 0);

  // Joypad A (code 4) confirms, B (code 5) cancels; both banks stay separate.
  const buttons = Array.from({length: 16}, () => ({pressed: false, value: 0}));
  const pad = {mapping: 'standard', buttons, axes: [0, 0, 0, 0]};
  buttons[0] = {pressed: true, value: 1};
  player.joypad.sample(pad);
  assert.equal(await cmd([86, 0, 1]), 1, 'pad A confirms');
  assert.equal(await cmd([86, 1, 1]), 0);
  buttons[0] = {pressed: false, value: 0};
  buttons[1] = {pressed: true, value: 1};
  player.joypad.sample(pad);
  assert.equal(await cmd([86, 0, 1]), 0);
  assert.equal(await cmd([86, 1, 1]), 1, 'pad B cancels');
});

test('global namae resolution and namae strlist values compose through real player property/router/selbtn expansion (cmd:108)', async () => {
  const {player, display, cmd} = makeHarness();
  // Real player property paths back the two 702-entry namae strlists.
  assert.equal(player.property([106, -1, 0], 'Alice'), 'Alice');
  assert.equal(player.property([107, 1], 'Bob'), 'Bob');

  assert.deepEqual(await cmd([108], ['％Ａ']), [106, 0]);
  assert.deepEqual(await cmd([108], ['＊Ｂ']), [107, 1]);
  assert.deepEqual(await cmd([108], ['％ＡＢ']), [106, 27]);
  assert.deepEqual(await cmd([108], ['％Ｚ']), [106, 25]);
  assert.deepEqual(await cmd([108], ['Ｘ']), [108, 0], 'missing second letter falls back');
  assert.deepEqual(await cmd([108], ['abc']), [108, 0], 'non-fullwidth prefix falls back');
  assert.equal(player.property([106, -1, 0]), 'Alice');
  assert.equal(player.property([107, 1]), 'Bob');

  // Selbtn resolves the same namae tokens through real expansion state.
  const calls = [];
  display.showSelectionButtons = async (call, onChoose) => {
    calls.push(call);
    onChoose(0);
  };
  display.finishSelectionButtons = async () => {};
  display.clearSelectionButtons = () => {};
  assert.equal(await cmd([76], ['％Ａ', 1, '＊Ｂ', 1]), 0);
  assert.deepEqual(
    calls[0].items.map((item) => item.text),
    ['Alice', 'Bob'],
  );
});

test('history open via syscom 192 composes with real player bootstrap, display pause/cursor state and backlog guard (cmd:63.192)', async () => {
  const {player, display, calls: hostCalls, cmd} = makeHarness();
  const history = [];
  const paused = [];
  display.stage = {style: {cursor: 'crosshair'}, focus() {}};
  display.setScenePaused = (value) => paused.push(value);
  display.showHistory = async (backlog, play, canJump, focus) => {
    history.push({
      len: backlog.length,
      focus,
      cursor: display.stage.style.cursor,
      open: player.historyOpen,
    });
    return undefined;
  };
  const entry = {name: 'A', text: [{text: 'one'}], voices: []};
  player.backlog = [entry];
  player.readSkipEnabled = true;
  player.autoEnabled = true;
  player.replayGeneration = 5;
  player.scriptMsgBackDisabled = true;
  assert.equal(await cmd([63, 192]), 0);
  assert.equal(history.length, 0, 'script-disabled backlog open returns early');
  assert.equal(player.replayGeneration, 5);
  assert.equal(player.readSkipEnabled, true);

  player.scriptMsgBackDisabled = false;
  player.backlog = [];
  assert.equal(await cmd([63, 192]), 0);
  assert.equal(history.length, 0, 'empty backlog open returns early');
  assert.equal(player.replayGeneration, 5);

  player.backlog = [entry];
  const stopsBefore = hostCalls.stop.length;
  assert.equal(await cmd([63, 192]), 0);
  assert.deepEqual(history, [{len: 1, focus: undefined, cursor: '', open: true}]);
  assert.equal(player.readSkipEnabled, false);
  assert.equal(player.autoEnabled, false);
  assert.equal(player.replayGeneration, 6);
  assert.equal(display.stage.style.cursor, 'crosshair', 'cursor restored on close');
  assert.deepEqual(paused, [true, false]);
  assert.ok(hostCalls.stop.slice(stopsBefore).some(([channel]) => channel === 'history-voice'));
});

test('capture file syscom 314/315 writes and re-reads BMP trailer flags through real router/player-bootstrap/VM/save store (cmd:63.314 cmd:63.315)', async () => {
  const {encodeCaptureBmp} = await import('../dist/engines/siglus/capture.js');
  const {player, display, cmd} = makeHarness();
  const store = new Map();
  let focused = 0;
  display.stage = {
    style: {},
    focus() {
      focused++;
    },
  };
  display.captureBmp = async (png, flags) =>
    encodeCaptureBmp(
      {width: 1, height: 1, data: new Uint8ClampedArray([9, 8, 7, 255])},
      flags,
    );
  player.captureBuffer = new Uint8Array([1, 2, 3]);
  player.saveStore = {
    snapshot: async () => store,
    update: async (fn) => fn(store),
  };

  const outcomes = {};
  const scene = lane4VmScene(
    'main',
    [...lane4Elm(74), ...lane4PushStr(0), ...lane4VmCommand([20], [], 0), 0x16],
    ['capture-run'],
  );
  let vm;
  vm = new SiglusVm(
    lane4VmPack({main: scene}, ['main']),
    {
      command: async (command) => {
        if (command.path[0] !== 74) return player.command(command);
        vm.writeIntList([29], 0, [11, 22]);
        outcomes.before = vm.readIntList([29], 0, 2);
        outcomes.result314 = await player.command({
          path: [63, 314],
          args: ['capBmp', 'bmp', [29], 0, 2],
          named: [2, 3, 4],
          scene: 'main',
          line: 1,
        });
        outcomes.consumed = vm.readIntList([29], 0, 2);
        outcomes.result315 = await player.command({
          path: [63, 315],
          args: ['capBmp', 'bmp', [28], 0, 2],
          named: [2, 3, 4],
          scene: 'main',
          line: 1,
        });
        outcomes.written = vm.readIntList([28], 0, 2);
        return 0;
      },
      property: () => undefined,
      message: () => {},
      trace: () => {},
    },
    new AbortController().signal,
  );
  player.vm = vm;
  await vm.run('main', 0);

  assert.deepEqual(outcomes.before, [11, 22]);
  assert.equal(outcomes.result314, 1);
  assert.equal(outcomes.result315, 1);
  assert.deepEqual(outcomes.consumed, [11, 22]);
  assert.deepEqual(outcomes.written, [11, 22]);
  const stored = store.get('capture:capbmp.bmp');
  assert.ok(stored);
  assert.deepEqual([...stored.subarray(0, 2)], [0x42, 0x4d]);
  assert.equal(focused, 0, 'non-dialog captures never focus the stage');
  // Non-BMP/PNG formats are rejected by the real syscom path.
  const result = await player.command({
    path: [63, 314],
    args: ['capGif', 'gif'],
    named: [],
    scene: 'main',
    line: 1,
  });
  assert.equal(result, 0);
  assert.equal(store.has('capture:capgif.gif'), false);
});

test('anchor:dispatcher.bgmtable persisted listened state composes through real router/player/audio data (anchor:dispatcher.bgmtable)', async () => {
  const {player, audio, cmd} = makeHarness();
  player.bgmListened = new Set();
  audio.bgmTable = new Map([
    ['tracka', true],
    ['trackb', true],
    ['trackc', true],
  ]);
  await withLocalStorage(async (store) => {
    assert.equal(await cmd([123, 1], ['tracka']), 0, 'known track unlistened');
    assert.equal(await cmd([123, 1], ['missing']), -1, 'unknown track lookup fails');
    assert.equal(await cmd([123, 2], ['tracka', 1]), 0);
    assert.equal(player.bgmListened.has('tracka'), true);
    assert.equal(await cmd([123, 1], ['tracka']), 1);
    assert.deepEqual(JSON.parse(store.get('w2-lane4-vm-router:bgmtable')), ['tracka']);
    assert.equal(await cmd([123, 2], ['TRACKB', 1]), 0);
    assert.equal(player.bgmListened.has('trackb'), true, 'listened keys lower-cased');
    assert.equal(await cmd([123, 1], ['trackb']), 1);
    assert.equal(await cmd([123, 2], ['tracka', 0]), 0);
    assert.equal(player.bgmListened.has('tracka'), false);
    assert.equal(await cmd([123, 1], ['tracka']), 0);
    assert.deepEqual(JSON.parse(store.get('w2-lane4-vm-router:bgmtable')), ['trackb']);
  });
});

test('stage btnselitem and btnselitem_list alloc, indexed delegation and EXCALL page isolation compose through real router/player/object/display state', async () => {
  const {player, display, cmd} = makeHarness();
  display.objectGraphic = async (name, pattern = 0) => ({
    name,
    pattern,
    width: 4,
    height: 3,
    x: 0,
    y: 0,
    centerX: 0,
    centerY: 0,
    image: null,
  });
  assert.equal(await cmd([38, 5, 1], [2]), 0);
  assert.equal(player.btnSelItemsByPage.get(38).length, 2);
  assert.equal(await cmd([38, 5, -1, 0, 0, -1, 3, 38], ['zero', 1, 5, 6]), 0);
  assert.equal(await cmd([38, 5, -1, 1, 0, -1, 3, 38], ['spr', 1, 10, 20]), 0);
  assert.equal(await cmd([38, 5, -1, 0, 0, -1, 3, 62]), 'zero');
  assert.equal(await cmd([38, 5, -1, 1, 0, -1, 3, 62]), 'spr');
  assert.equal(await cmd([38, 5, -1, 9, 0, -1, 3, 62]), '', 'missing item reads empty');
  assert.equal(await cmd([38, 5, -1, 9, 0, -1, 3, 4]), 0, 'missing item non-object form');
  assert.equal(await cmd([38, 5, -1, 1, 4]), undefined, 'existing item non-object form is unhandled');
  assert.equal(await cmd([38, 5, -1, 9, 4]), 0, 'missing item non-object form returns 0');
  assert.equal(await cmd([38, 5, 2]), 0);
  assert.equal(player.btnSelItemsByPage.get(38).length, 0);

  // EXCALL stage member 5 owns pages 651/652, not the front page 38.
  assert.equal(await cmd([65, 4]), 0);
  assert.equal(await cmd([65, 1, 5, 1], [1]), 0);
  assert.equal(await cmd([65, 2, 5, 1], [1]), 0);
  assert.equal(player.btnSelItemsByPage.get(651).length, 1);
  assert.equal(player.btnSelItemsByPage.get(652).length, 1);
  assert.equal(player.btnSelItemsByPage.get(38).length, 0);
  assert.equal(await cmd([65, 1, 5, 2]), 0);
  assert.equal(player.btnSelItemsByPage.get(651).length, 0);
  assert.equal(player.btnSelItemsByPage.get(652).length, 1);
});

test('dispatcher.group lifecycle, sticky hits, decided/result, properties and EXCALL partition compose through real router/button-groups/player/display state', async () => {
  const {player, display, cmd} = makeHarness();
  const syncs = [];
  display.syncObjectButtonGroups = (groups) => syncs.push([...groups]);
  assert.equal(await cmd([38, 6, -1, 2, 2]), 0);
  assert.equal(player.activeGroups.has(2), true);
  assert.equal(syncs.length, 1);
  assert.equal(await cmd([38, 6, -1, 2, 3]), -2, 'start clears decided to -2');

  display.hovered = {group: 2, id: 9};
  assert.equal(await cmd([38, 6, -1, 2, 6]), 9, 'hit read captures live hover');
  display.hovered = undefined;
  assert.equal(await cmd([38, 6, -1, 2, 6]), 9, 'hit number stays sticky');
  display.pressed = {group: 2, id: 11};
  assert.equal(await cmd([38, 6, -1, 2, 7]), 11, 'pushed number read');
  display.pressed = undefined;

  assert.equal(await cmd([38, 6, -1, 2, 8], [42]), undefined);
  assert.equal(await cmd([38, 6, -1, 2, 8]), 42);
  player.property([38, 6, -1, 2, 13], 77);
  assert.equal(await cmd([38, 6, -1, 2, 13]), 77);
  assert.equal(await cmd([38, 6, -1, 2, 14], [5]), undefined);
  assert.equal(await cmd([38, 6, -1, 2, 14]), 5);

  player.choose({id: 3, group: 2});
  assert.equal(player.activeGroups.has(2), false);
  assert.equal(await cmd([38, 6, -1, 2, 3]), 3);
  assert.equal(await cmd([38, 6, -1, 2, 15]), 1);
  assert.equal(await cmd([38, 6, -1, 2, 16]), 3);
  assert.equal(await cmd([38, 6, -1, 2, 4]), 0);
  assert.equal(await cmd([38, 6, -1, 2, 8]), 0, 'init clears order property');
  assert.equal(await cmd([38, 6, -1, 2, 15]), 0);

  assert.equal(await cmd([38, 6, -1, 2, 10], [0]), 0);
  assert.equal(player.cancelGroups.has(2), true);
  assert.equal(player.groupCancelSe.get(2), 0, 'cancel sound zero retained');
  assert.equal(await cmd([38, 6, -1, 2, 5]), 0);
  assert.equal(player.activeGroups.has(2), false);

  assert.equal(await cmd([37, 6, -1, 4, 10], [0]), 0);
  assert.deepEqual(player.backButtonGroups.get(4), {cancelSe: 0});
  assert.equal(await cmd([37, 6, -1, 4, 3]), -2);

  assert.equal(await cmd([65, 4]), 0);
  assert.equal(await cmd([65, 1, 6, -1, 5, 2]), 0);
  assert.equal(player.activeGroups.has(100005), true);
  assert.equal(await cmd([65, 1, 6, -1, 5, 3]), -2);
  assert.equal(await cmd([65, 1, 6, 2]), 0, 'EXCALL objbtngroup.free resets the EXCALL partition');
  assert.equal(player.activeGroups.has(100005), false);
  assert.equal(await cmd([38, 6, -1, 7, 2]), 0);
  assert.equal(player.activeGroups.has(7), true);
  assert.equal(await cmd([38, 6, 1]), 0);
  assert.equal(player.activeGroups.has(7), false);
});

test('intlist_event anchor: stage.object.f intlist sets, resize, clear, bit views and init compose through real router/object-commands/display state (anchor:dispatcher.intlist_event)', async () => {
  const {emptyDrawObject} = await import('../dist/engines/siglus/object-events.js');
  const {player, cmd} = makeHarness();
  const front = Object.assign(emptyDrawObject(), {type: 2, name: 'spr', visible: true});
  player.objects[0].set(4, front);
  const obj = (tail, args = []) => cmd([38, 2, -1, 4, ...tail], args);
  const prop = (tail, value) => player.property([38, 2, -1, 4, ...tail], value);

  assert.equal(await cmd([38, 2, -1, 4, 111, 2], [2]), 0);
  assert.equal(front.flags.length, 2);
  assert.equal(await cmd([38, 2, -1, 4, 111, 1], [0, 5, 10]), 0);
  assert.deepEqual(front.flags, [5, 10]);
  assert.equal(await cmd([38, 2, -1, 4, 111, 9]), 2);

  // 1-bit view member 3: sets(8, 1) sets bit 8 of word 0.
  assert.equal(await cmd([38, 2, -1, 4, 111, 3, 1], [8, 1]), 0);
  assert.equal(front.flags[0], 0x105);
  assert.equal(prop([111, 3, -1, 8]), 1);
  assert.equal(prop([111, -1, 0]), 0x105);
  // bit-view clear op8 over bits 0..2.
  assert.equal(await cmd([38, 2, -1, 4, 111, 3, 8], [0, 2, 0]), 0);
  assert.equal(front.flags[0], 0x100);
  assert.equal(await cmd([38, 2, -1, 4, 111, 3, 10]), 0);
  assert.deepEqual(front.flags, [0, 0]);

  // Plain sets stops at the vector size; clear fills within bounds; init zeroes.
  assert.equal(await cmd([38, 2, -1, 4, 111, 1], [1, 99, 100]), 0);
  assert.deepEqual(front.flags, [0, 99]);
  assert.equal(await cmd([38, 2, -1, 4, 111, 8], [1, 1, 77]), 0);
  assert.deepEqual(front.flags, [0, 77]);
  assert.equal(await cmd([38, 2, -1, 4, 111, 10]), 0);
  assert.deepEqual(front.flags, [0, 0]);

  // Router intlist init branches clear the system and gallery stores.
  player.system.set(1, 3);
  player.galleryFlags.set(1, 3);
  await withLocalStorage(async (store) => {
    assert.equal(await cmd([31, 10]), 0);
    assert.equal(player.system.size, 0);
    assert.equal(store.get('w2-lane4-vm-router:system'), '[]');
    assert.equal(await cmd([32, 10]), 0);
    assert.equal(player.galleryFlags.size, 0);
    assert.equal(store.get('w2-lane4-vm-router:gallery'), '[]');
  });
});

test('pcmchlist indexed pcmch dispatch drives real router/player/audio channel state and named play options (anchor:dispatcher.pcmchlist)', async () => {
  const {player, audio, cmd} = makeHarness();
  Object.assign(audio, {
    pendingPromises: new Set(),
    fading: new Map(),
    fadeEnds: new Map(),
    pausedChannels: new Set(),
    preparedPcm: new Map(),
    context: {currentTime: 0},
  });
  const pcmStarts = [];
  const stops = [];
  audio.pcmStart = (...args) => pcmStarts.push(args);
  audio.stop = (channel, fade) => stops.push([channel, fade]);

  // Root 44 indexed channel 2 play with positional fade and named(3) volumeType.
  assert.equal(await cmd([44, -1, 2, 0], ['rain.wav', 150, 7], [3]), 0);
  assert.equal(pcmStarts.length, 1);
  const [channel, source, ready, fade] = pcmStarts[0];
  assert.equal(channel, 2);
  assert.equal(source.resource, 'rain.wav');
  assert.equal(source.loop, false);
  assert.equal(source.volumeType, 7);
  assert.equal(ready, false);
  assert.equal(fade, 150);

  // Channel level set/get and stop defaults share the real SiglusAudio fields.
  assert.equal(await cmd([44, -1, 2, 13], [200, 0]), 0);
  assert.equal(audio.channelLevel('pcm2'), 200);
  assert.equal(await cmd([44, -1, 2, 12]), 200);
  assert.equal(await cmd([44, -1, 2, 5]), 0);
  assert.deepEqual(stops.at(-1), ['pcm2', 100]);
  assert.equal(await cmd([44, -1, 2, 5], [-5]), 0);
  assert.deepEqual(stops.at(-1), ['pcm2', 0]);

  // channelState reflects pendingPromises and channel 3 stays isolated.
  audio.pendingPromises.add('pcm2');
  assert.equal(await cmd([44, -1, 2, 4]), 1);
  audio.pendingPromises.delete('pcm2');
  assert.equal(await cmd([44, -1, 2, 4]), 0);

  pcmStarts.length = 0;
  assert.equal(await cmd([44, -1, 3, 2], ['loop.wav', 1, 1], [0, 4]), 0);
  assert.equal(pcmStarts.length, 1);
  const [loopChannel, loopSource] = pcmStarts[0];
  assert.equal(loopChannel, 3);
  assert.equal(loopSource.resource, 'loop.wav');
  assert.equal(loopSource.loop, true);
  assert.equal(loopSource.applyAllVolume, true);
});

test('anchor:decoder.g00_loader resolves split/base/loose graphics and decodes real G00 palette pixels end-to-end', async () => {
  const {decodeG00, G00Image} = await import('../dist/formats/siglus/g00.js');
  const {siglusObjectGraphic, siglusResource} = await import(
    '../dist/engines/siglus/display-graphics.js'
  );
  const paletteG00 = (entries) => {
    const raw = new Uint8Array(2 + entries.length * 4 + 4);
    const rv = new DataView(raw.buffer);
    rv.setUint16(0, entries.length, true);
    entries.forEach((value, index) => rv.setUint32(2 + index * 4, value, true));
    raw.set([0, 1, 1, 0], 2 + entries.length * 4);
    const lz = literalLz(raw);
    const bytes = new Uint8Array(5 + lz.length);
    bytes[0] = 1; // palette G00
    const bv = new DataView(bytes.buffer);
    bv.setUint16(1, 2, true);
    bv.setUint16(3, 2, true);
    bytes.set(lz, 5);
    return bytes;
  };
  const sourceOf = (tag, bytes) => ({
    tag,
    size: bytes.length,
    read: async (offset = 0, length = bytes.length) => bytes.subarray(offset, offset + length),
  });
  const redBytes = paletteG00([0xff0000ff, 0xff00ff00]); // BGRA red, green
  const blueBytes = paletteG00([0xffff0000, 0xffffffff]); // BGRA blue, white
  assert.equal(decodeG00(redBytes).type, 1);

  const makeLoader = (files) => {
    const decoded = [];
    const graphics = [];
    const state = {
      signal: new AbortController().signal,
      config: new Map(),
      width: 1920,
      height: 1080,
      files,
      readG00: async (file) => {
        decoded.push(file.tag);
        return new G00Image(await file.read(0, file.size));
      },
      graphic: async (name, pattern = 0) => {
        const resource = await siglusResource(state, name);
        const frame = resource.frame(pattern ?? 0);
        graphics.push([name, pattern, frame.width, frame.height, [...frame.bgra.slice(0, 4)]]);
        return {name, pattern, width: frame.width, height: frame.height, image: null};
      },
      looseGraphic: async (name) => {
        graphics.push(['loose', name]);
        return {width: 1, height: 1, image: null};
      },
    };
    return {state, decoded, graphics};
  };

  // Split atlas g00/atlas___001.g00 shadows the base atlas and decodes real pixels.
  const split = makeLoader(
    new Map([
      ['g00/atlas.g00', sourceOf('base', redBytes)],
      ['g00/atlas___001.g00', sourceOf('split', blueBytes)],
    ]),
  );
  const splitGraphic = await siglusObjectGraphic(split.state, 'Atlas', 1);
  assert.equal(splitGraphic.name, 'Atlas___001');
  assert.deepEqual(split.decoded, ['split']);
  assert.deepEqual(split.graphics, [['Atlas___001', 0, 2, 2, [0, 0, 255, 255]]]);

  // Base resource decode and media-cache reuse.
  const resource = await siglusResource(split.state, 'ATLAS');
  assert.equal(resource.count, 1);
  assert.equal(resource.width, 2);
  assert.equal(resource.height, 2);
  assert.deepEqual(
    [...resource.frame(0).bgra],
    [255, 0, 0, 255, 0, 255, 0, 255, 0, 255, 0, 255, 255, 0, 0, 255],
  );
  await siglusResource(split.state, 'atlas');
  assert.deepEqual(split.decoded, ['split', 'base'], 'decoded resource cached per g00 path');

  // Embedded cut suffix rewrites to the base atlas when no split file exists.
  const base = makeLoader(new Map([['g00/atlas.g00', sourceOf('base', redBytes)]]));
  const cut = await siglusObjectGraphic(base.state, 'atlas___000', 0);
  assert.equal(cut.name, 'atlas');
  assert.deepEqual(base.graphics, [['atlas', 0, 2, 2, [255, 0, 0, 255]]]);
  assert.equal(await siglusObjectGraphic(base.state, 'atlas', 1), undefined, 'pattern >= cut count');

  // Loose bmp fallback and missing g00.
  const loose = makeLoader(new Map());
  const looseGraphic = await siglusObjectGraphic(loose.state, 'X.BMP', 0);
  assert.equal(looseGraphic.width, 1);
  assert.deepEqual(loose.graphics, [['loose', 'X.BMP']]);
  assert.equal(await siglusObjectGraphic(loose.state, 'missing', 0), undefined);
});

// --- Wave 2 lane 4 slice 5: cur_call routing, stage/objectlist/effectlist/
// world_list/quake/quakelist/calllist/mouse/pcm anchors and cmd:6 render flow

function lane5Builder() {
  const code = [];
  const i32 = lane4I32;
  const pushInt = lane4PushInt;
  const pushStr = lane4PushStr;
  const elm = lane4Elm;
  const cmd = (forms = [], retForm = 0) => lane4VmCommand(forms, [], retForm);
  const readInto = (slot, path, form = 10) => {
    code.push(
      ...elm(25, -1, slot),
      ...elm(...path),
      0x05,
      0x20,
      ...i32(13),
      ...i32(form),
      ...i32(1),
    );
  };
  const assign = (path, bytes, form) => {
    code.push(...elm(...path), ...bytes, 0x20, ...i32(13), ...i32(form), ...i32(1));
  };
  const assignInt = (path, value) => assign(path, pushInt(value), 10);
  const assignStr = (path, stringIndex) => assign(path, pushStr(stringIndex), 20);
  const execInto = (slot, path, argBytes, forms, retForm) => {
    code.push(
      ...elm(25, -1, slot),
      ...elm(...path),
      ...argBytes,
      ...cmd(forms, retForm),
      0x20,
      ...i32(13),
      ...i32(retForm),
      ...i32(1),
    );
  };
  const execVoid = (path, argBytes = [], forms = []) => {
    code.push(...elm(...path), ...argBytes, ...cmd(forms, 0));
  };
  const declSlots = (forms, sizes = {}) => {
    forms.forEach((form, index) => {
      if (form === 11 || form === 21) code.push(...pushInt(sizes[index] ?? 0));
      code.push(0x07, ...i32(form), ...i32(index));
    });
  };
  const copyProp = (dstPath, srcPath, form = 10) => {
    code.push(
      ...elm(...dstPath),
      ...elm(...srcPath),
      0x05,
      0x20,
      ...i32(13),
      ...i32(form),
      ...i32(1),
    );
  };
  const out = (slot) => `25.-1.${slot}`;
  return {code, readInto, assign, assignInt, assignStr, execInto, execVoid, declSlots, copyProp, out};
}

function lane5RunVm(player, code, strings = []) {
  let vm;
  const handled = [];
  const scene = lane4VmScene('main', code, strings);
  const pack = lane4VmPack({main: scene}, ['main']);
  vm = new SiglusVm(
    pack,
    {
      command: async (command) => {
        handled.push(command.path.join('.'));
        return player.command(command);
      },
      property: (path, value) => player.property(path, value),
      message: () => {},
      trace: () => {},
    },
    new AbortController().signal,
  );
  player.vm = vm;
  return {vm, handled, pack, scene};
}

test('cur_call L/K/declared-local string ops drive real VM, player persistence, audio and world state (cmd:83.0.10 cmd:83.1.-1.*.2 cmd:83.1.-1.*.3 cmd:83.1.-1.*.4 cmd:83.1.-1.*.6 cmd:83.2097152000.4 cmd:83.2097152000.9 cmd:83.2097152001.10 cmd:83.2097152001.11 cmd:83.2097152001.12 cmd:83.2097152001.4 cmd:83.2097152001.6 cmd:83.2097152003.11 cmd:83.2097152005.-1.*.2 cmd:83.2097152006.9 cmd:83.2097152010.1)', async () => {
  const {player, audio, cmd} = makeHarness({'CALL_FLAG.CNT': '50'});
  const effects = [];
  audio.effectStart = (channel, name) => effects.push([channel, name]);
  await withLocalStorage(async (store) => {
    const b = lane5Builder();
    // Declared locals: slot0/1/3/6/10 are string scalars (form 20),
    // slot5 is a 4-entry strlist (form 21); the rest are int fillers.
    const forms = Array.from({length: 11}, (_, i) =>
      i === 5 ? 21 : [2, 4, 7, 8, 9].includes(i) ? 10 : 20,
    );
    b.declSlots(forms, {5: 4});

    // cur_call.L clear-all (83.0.10): shrink L to 3, then clear restores the
    // default CALL_FLAG.CNT size (50) and drops stored entries.
    b.assignInt([83, 0, -1, 0], 11);
    b.assignInt([83, 0, -1, 1], 22);
    b.execVoid([83, 0, 2], lane4PushInt(3), [10]);
    b.execInto(0, [83, 0, 9], [], [], 10);
    b.execVoid([83, 0, 10], [], []);
    b.execInto(1, [83, 0, 9], [], [], 10);
    b.readInto(2, [83, 0, -1, 0]);
    b.copyProp([32, -1, 0], [25, -1, 1], 10);

    // cur_call.K element string commands (83.1.-1.*.2/.3/.4/.6) on K[0].
    b.assignStr([83, 1, -1, 0], 0); // 'AbCdef'
    b.execInto(3, [83, 1, -1, 0, 2], lane4PushInt(3), [10], 20);
    b.execInto(4, [83, 1, -1, 0, 3], [...lane4PushInt(2), ...lane4PushInt(3)], [10, 10], 20);
    b.execInto(5, [83, 1, -1, 0, 4], lane4PushInt(3), [10], 20);
    b.execInto(6, [83, 1, -1, 0, 6], [], [], 10);
    b.copyProp([32, -1, 1], [25, -1, 6], 10);

    // Declared slot0 string right (2000.4) and right-by-column (2000.9).
    b.assignStr([83, 2097152000], 7); // 'Hello World'
    b.execInto(7, [83, 2097152000, 4], lane4PushInt(5), [10], 20);
    b.assignStr([83, 2097152000], 8); // 'あいうえおabc'
    b.execInto(8, [83, 2097152000, 9], lane4PushInt(5), [10], 20);

    // Declared slot1 string find/rfind/cnt/right/toInt (2001.10/.11/.6/.4/.12).
    b.assignStr([83, 2097152001], 1); // 'abcabc'
    b.execInto(9, [83, 2097152001, 10], lane4PushStr(11), [20], 10); // 'bc'
    b.execInto(10, [83, 2097152001, 11], lane4PushStr(11), [20], 10);
    b.execInto(11, [83, 2097152001, 6], [], [], 10);
    b.execInto(12, [83, 2097152001, 4], lane4PushInt(2), [10], 20);
    b.assignStr([83, 2097152001], 2); // '-37abc'
    b.execInto(13, [83, 2097152001, 12], [], [], 10);
    b.copyProp([32, -1, 2], [25, -1, 11], 10);
    b.copyProp([32, -1, 3], [25, -1, 13], 10);

    // Declared slot3 rfind (2003.11) and slot10 ASCII-only lower (2010.1).
    b.assignStr([83, 2097152003], 3); // '0123-456-456'
    b.execInto(14, [83, 2097152003, 11], lane4PushStr(12), [20], 10); // '456'
    b.assignStr([83, 2097152010], 6); // 'ÄÖÜABC'
    b.execInto(17, [83, 2097152010, 1], [], [], 20);

    // Declared slot5 strlist element string left (2005.-1.*.2) and slot6
    // right-by-column (2006.9).
    b.assignStr([83, 2097152005, -1, 1], 4); // 'Kappa'
    b.execInto(15, [83, 2097152005, -1, 1, 2], lane4PushInt(2), [10], 20);
    b.assignStr([83, 2097152006], 5); // 'AbCあDEF'
    b.execInto(16, [83, 2097152006, 9], lane4PushInt(5), [10], 20);

    // Same VM frame also dispatches real player commands through the router.
    b.execVoid([45, 5], lane4PushStr(9), [20]); // audio SE play
    b.execVoid([38, 8, 1], [], []); // stage.world_list alloc
    b.code.push(0x16);

    const {vm} = lane5RunVm(
      player,
      b.code,
      [
        'AbCdef',
        'abcabc',
        '-37abc',
        '0123-456-456',
        'Kappa',
        'AbCあDEF',
        'ÄÖÜABC',
        'Hello World',
        'あいうえおabc',
        'cur_call_se',
        'unused',
        'bc',
        '456',
      ],
    );
    await vm.run('main', 0);
    const got = (slot) => vm.globals.get(b.out(slot));
    assert.equal(got(0), 3, 'L size after resize');
    assert.equal(got(1), 50, 'L clear restores default CALL_FLAG.CNT size');
    assert.equal(got(2), 0, 'L clear drops stored element');
    assert.equal(got(3), 'AbC', 'K element left(3)');
    assert.equal(got(4), 'Cde', 'K element mid(2,3)');
    assert.equal(got(5), 'def', 'K element right(3)');
    assert.equal(got(6), 6, 'K element cnt');
    assert.equal(got(7), 'World', 'slot0 right(5)');
    assert.equal(got(8), 'おabc', 'slot0 right-by-column(5)');
    assert.equal(got(9), 1, 'slot1 find folds ASCII');
    assert.equal(got(10), 4, 'slot1 rfind returns last index');
    assert.equal(got(11), 6, 'slot1 cnt');
    assert.equal(got(12), 'bc', 'slot1 right(2)');
    assert.equal(got(13), -37, 'slot1 toInt keeps the minus sign');
    assert.equal(got(14), 9, 'slot3 rfind(456)');
    assert.equal(got(15), 'Ka', 'strlist slot5 element left(2)');
    assert.equal(got(16), 'あDEF', 'slot6 right-by-column(5)');
    assert.equal(got(17), 'ÄÖÜabc', 'slot10 lower folds ASCII only');

    // cur_call integer results were written back through real player root 32
    // gallery persistence, and the same VM run played audio and alloc'd a world.
    assert.equal(player.galleryFlags.get(0), 50);
    assert.equal(player.galleryFlags.get(1), 6);
    assert.equal(player.galleryFlags.get(2), 6);
    assert.equal(player.galleryFlags.get(3), -37);
    const storedGallery = new Map(JSON.parse(store.get('w2-lane4-vm-router:gallery')));
    assert.equal(storedGallery.get(0), 50);
    assert.equal(storedGallery.get(3), -37);
    assert.deepEqual(effects, [['se', 'cur_call_se']]);
    assert.equal(player.worldsByPage.get(38).length, 1);
  });
});

test('cur_call element and scalar properties compose with real VM, player namae expansion and gallery persistence (prop:83.2097152001.-1.* prop:83.2097152011.-1.* prop:83.2097152023)', async () => {
  const {player, display, cmd} = makeHarness();
  await withLocalStorage(async (store) => {
    const b = lane5Builder();
    const forms = Array.from({length: 24}, (_, i) =>
      i === 1 ? 21 : i === 11 ? 11 : i === 23 ? 20 : 10,
    );
    b.declSlots(forms, {1: 4, 11: 5});
    b.readInto(0, [83, 2097152023], 20); // scalar default ''
    b.assignStr([83, 2097152001, -1, 1], 0); // strlist element 'alpha'
    b.assignInt([83, 2097152011, -1, 2], 42); // intlist element 42
    b.assignInt([83, 2097152011, -1, 5], 999); // OOB dropped
    b.assignInt([83, 2097152011, -1, -1], 999); // negative dropped
    b.assignStr([83, 2097152023], 1); // scalar 'slot23'
    b.readInto(2, [83, 2097152001, -1, 1], 20);
    b.readInto(3, [83, 2097152011, -1, 2], 10);
    b.readInto(4, [83, 2097152011, -1, 5], 10);
    b.readInto(5, [83, 2097152011, -1, -1], 10);
    b.readInto(6, [83, 2097152023], 20);
    b.assignStr([83, 2097152023], 2); // overwrite scalar 'beta'
    b.readInto(7, [83, 2097152023], 20);
    // Copy VM-owned element/scalar values into player-owned root 32 gallery
    // and root 106 namae strlist to exercise cross-subsystem property state.
    b.copyProp([32, -1, 4], [83, 2097152011, -1, 2], 10);
    b.copyProp([106, -1, 0], [83, 2097152001, -1, 1], 20);
    // Also exercise a real player command through the same VM run.
    b.execVoid([38, 8, 1], [], []);
    b.code.push(0x16);
    const {vm} = lane5RunVm(player, b.code, ['alpha', 'slot23', 'beta']);
    await vm.run('main', 0);
    const got = (slot) => vm.globals.get(b.out(slot));
    assert.equal(got(0), '', 'slot23 string default before store');
    assert.equal(got(2), 'alpha', 'slot1 strlist element property round-trip');
    assert.equal(got(3), 42, 'slot11 intlist element property round-trip');
    assert.equal(got(4), 0, 'slot11 OOB element stays default 0');
    assert.equal(got(5), 0, 'slot11 negative element stays default 0');
    assert.equal(got(6), 'slot23', 'slot23 scalar property round-trip');
    assert.equal(got(7), 'beta', 'slot23 scalar overwrite wins');
    assert.equal(player.galleryFlags.get(4), 42);
    assert.equal(
      new Map(JSON.parse(store.get('w2-lane4-vm-router:gallery'))).get(4),
      42,
      'gallery flag persisted from VM property copy',
    );
    assert.equal(player.property([106, -1, 0]), 'alpha', 'namae strlist copied through player state');
    assert.deepEqual(await cmd([108], ['％Ａ']), [106, 0], 'namae lookup reaches the real resolver');
    assert.equal(player.property([106, -1, 0]), 'alpha', 'namae entry still readable');
    assert.equal(player.worldsByPage.get(38).length, 1);
    assert.equal(display.windowIndex, 0);
  });
});

test('anchor:dispatcher.stage routes stage objectlist/effectlist/world_list/quake/quakelist through real player/display/world-state/effects (anchor:dispatcher.stage anchor:dispatcher.objectlist anchor:dispatcher.effectlist anchor:dispatcher.world_list anchor:dispatcher.quake anchor:dispatcher.quakelist)', async (t) => {
  t.mock.method(performance, 'now', () => 5000);
  const {player, display, cmd} = makeHarness({'OBJECT.CNT': '8'});
  const applied = [];
  const ranged = [];
  display.setScreenEffect = (agg) => applied.push(agg);
  display.setRangedEffects = (effects, message) => ranged.push({effects, message: message(0)});

  // stage.objectlist (objectlist): get_size 3 reads OBJECT.CNT; resize 4
  // purges objects at/after the new length and marks main objects dirty.
  player.objects[0].set(0, {visible: true, name: 'o0'});
  player.objects[0].set(1, {visible: true, name: 'o1'});
  player.objects[0].set(3, {visible: true, name: 'o3'});
  player.objectsDirty = false;
  assert.equal(await cmd([38, 2, 3]), 8);
  assert.equal(await cmd([38, 2, 4], [2]), 0);
  assert.deepEqual([...player.objects[0].keys()], [0, 1]);
  assert.equal(player.objectsDirty, true);

  // stage.effectlist (effectlist): property clamps and intevent channels drive
  // real screen-effects slots and display aggregate callbacks.
  assert.equal(player.property([38, 4, -1, 0, 3], 180), 180);
  assert.equal(player.property([38, 4, -1, 0, 3]), 180);
  assert.equal(player.property([38, 4, -1, 0, 4], 300), 255, 'prop clamp [0,255]');
  assert.ok(applied.length > 0);
  assert.equal(await cmd([38, 4, -1, 0, 14, 0], [128, 1000, 0, 0]), 0);
  assert.equal(player.stageEffects.get('38.0').props.get(0), 128);
  assert.equal(player.stageEffects.get('38.0').events.has(14), true);
  assert.equal(await cmd([38, 4, -1, 0, 14, 5]), 1);
  assert.equal(await cmd([38, 4, -1, 0, 14, 3]), 0);
  assert.equal(player.stageEffects.get('38.0').events.has(14), false);
  assert.equal(await cmd([38, 4, -1, 0, 30]), 0);
  assert.equal(player.stageEffects.get('38.0').props.size, 0);
  assert.equal(await cmd([65, 4]), 0);
  assert.equal(await cmd([65, 1, 4, -1, 0, 14, 0], [64, 500, 0, 0]), 0);
  assert.equal(player.stageEffects.has('65.1.0'), true, 'EXCALL effectlist slot');

  // stage.world_list (world_list): alloc/index/free with real world-state eval.
  assert.equal(await cmd([38, 8, 1]), 0);
  assert.equal(await cmd([38, 8, 1]), 1);
  assert.equal(await cmd([38, 8, -1, 0, 14]), 0);
  assert.equal(await cmd([38, 8, -1, 1, 14]), 1);
  assert.equal(player.property([38, 8, -1, 0, 17], 300), 255);
  assert.equal(player.property([38, 8, -1, 0, 0], -12345), -12345);
  assert.equal(await cmd([38, 8, 2]), 0);
  assert.equal(player.worldsByPage.get(38).length, 1);
  assert.equal(await cmd([38, 8, -1, 0, 14]), 0, 'world0 survives pop');
  assert.equal(await cmd([38, 8, -1, 1, 14]), 0, 'freed world1 OOB reads 0');
  assert.equal(await cmd([38, 8, -1, 0, 0]), -12345);
  assert.equal(await cmd([65, 1, 8, 1]), 0);
  assert.equal(player.worldsByPage.get(651).length, 1);
  assert.equal(player.property([65, 1, 8, -1, 0, 14]), 0);

  // Real display quake / quakelist state over fake DOM animation targets.
  const quakeTarget = {
    style: {},
    animate(keyframes, options) {
      return {
        keyframes,
        options,
        playState: 'running',
        currentTime: 0,
        onfinish: null,
        cancel() {
          this.playState = 'idle';
        },
        pause() {
          this.playState = 'paused';
        },
      };
    },
  };
  display.sceneLayers = quakeTarget;
  display.stageContent = quakeTarget;
  display.quakes = new Map();
  // front quake (dispatcher.quake): start vec, check, cancel end.
  assert.equal(await cmd([38, 7, -1, 0, 0], [0, 100, 3, [25, 2]]), 0);
  assert.equal(display.quakes.has('front:0'), true);
  assert.equal(display.quakes.has('back:0'), false);
  assert.equal(display.quakeCheck(0, 'front'), 1);
  assert.equal(await cmd([38, 7, -1, 0, 9]), 1);
  assert.equal(await cmd([38, 7, -1, 0, 8], [0]), 0);
  assert.equal(display.quakes.has('front:0'), false);
  assert.equal(await cmd([38, 7, -1, 0, 9]), 0);
  // front quakelist zoom: start, ending fade check returns 2, cancel.
  assert.equal(await cmd([38, 7, -1, 1, 0], [2, 100, 2, [64, 0, 0]]), 0);
  assert.equal(display.quakes.has('front:1'), true);
  assert.equal(display.quakes.get('front:1').kind, 'zoom');
  assert.equal(await cmd([38, 7, -1, 1, 8], [100]), 0);
  assert.equal(await cmd([38, 7, -1, 1, 9]), 2);
  assert.equal(await cmd([38, 7, -1, 1, 8], [0]), 0);
  assert.equal(await cmd([38, 7, -1, 1, 9]), 0);
  // back container separation and screen quakelist start/check/end.
  assert.equal(await cmd([37, 7, -1, 0, 0], [0, 100, 2, [25, 4]]), 0);
  assert.equal(display.quakes.has('back:0'), true);
  assert.equal(display.quakes.has('front:0'), false);
  assert.equal(await cmd([70, 25, -1, 2, 0], [0, 100, 2, [20, 4]]), 0);
  assert.equal(display.quakes.has('screen:2'), true);
  assert.equal(await cmd([70, 25, -1, 2, 9]), 1);
  assert.equal(await cmd([70, 25, -1, 2, 8], [0]), 0);
  assert.equal(display.quakes.has('screen:2'), false);
  // stage button-group dispatch remains reachable through the same dispatcher.
  display.syncObjectButtonGroups = () => {};
  assert.equal(await cmd([38, 6, -1, 2, 2]), 0);
  assert.equal(player.activeGroups.has(2), true);
  assert.equal(await cmd([38, 6, 1]), 0);
  assert.equal(player.activeGroups.has(2), false);
});

test('anchor:dispatcher.calllist VM depth and router gating compose with mouse and pcm anchors across real VM/player/display/audio state (anchor:dispatcher.calllist anchor:dispatcher.mouse anchor:dispatcher.pcm)', async (t) => {
  t.mock.method(performance, 'now', () => 1000);
  const {player, display, audio, calls, cmd} = makeHarness();

  // calllist (138-141): nested gosub reads depth 2; set/del gates prune callers.
  const save = (slot, path, argBytes = [], forms = [], retForm = 10) => [
    ...lane4Elm(25, -1, slot),
    ...lane4Elm(...path),
    ...argBytes,
    ...lane4VmCommand(forms, [], retForm),
    0x20,
    ...lane4I32(13),
    ...lane4I32(retForm),
    ...lane4I32(1),
  ];
  const execVoid = (path, argBytes = [], forms = []) => [
    ...lane4Elm(...path),
    ...argBytes,
    ...lane4VmCommand(forms, [], 0),
  ];
  const callee = [
    ...save(0, [139]),
    ...execVoid([38, 8, 1]),
    ...execVoid([140], lane4PushInt(9), [10]),
    ...save(1, [139]),
    ...execVoid([140], lane4PushInt(0), [10]),
    ...save(2, [139]),
    ...execVoid([138], lane4PushInt(0), [10]),
    ...save(3, [139]),
    ...execVoid([138], lane4PushInt(1), [10]),
    ...save(4, [139]),
    ...execVoid([141]),
    ...save(5, [139]),
    22,
  ];
  const entry = [19, ...lane4I32(1), ...lane4I32(0), 22];
  const code = [...entry, ...callee];
  const scene = lane4VmScene('main', code, []);
  scene.labels = [0, entry.length];
  scene.entries = [0];
  let vm;
  vm = new SiglusVm(
    lane4VmPack({main: scene}, ['main']),
    {
      command: async (command) => player.command(command),
      property: (path, value) => player.property(path, value),
      message: () => {},
      trace: () => {},
    },
    new AbortController().signal,
  );
  player.vm = vm;
  await vm.run('main', 0);
  assert.equal(vm.globals.get('25.-1.0'), 2, 'depth inside one gosub');
  assert.equal(vm.globals.get('25.-1.1'), 2, 'set_call_stack_cnt(9) cannot grow');
  assert.equal(vm.globals.get('25.-1.2'), 2, 'set_call_stack_cnt(0) is a no-op');
  assert.equal(vm.globals.get('25.-1.3'), 2, 'del_call_stack(0) gated off');
  assert.equal(vm.globals.get('25.-1.4'), 1, 'del_call_stack(1) prunes caller');
  assert.equal(vm.globals.get('25.-1.5'), 1, 'clear_call_stack keeps executing frame');
  assert.equal(player.worldsByPage.get(38).length, 1, 'calllist VM dispatched real player command');

  // mouse dispatcher (root 46): pointer axes, movePointer, wheel/edges sample/clear.
  display.keys = [createSiglusMouseKeyState(), createSiglusMouseKeyState()];
  display.pointer = [120, 340];
  display.wheelDelta = 0;
  display.sampledWheel = 0;
  display.buttonPointers = new Map();
  const moves = [];
  display.movePointer = (x, y) => {
    display.pointer = [x | 0, y | 0];
    moves.push([x, y]);
  };
  assert.equal(await cmd([46, 0]), 120);
  assert.equal(await cmd([46, 1]), 340);
  assert.equal(await cmd([46, 10], [333, 444]), 0);
  assert.deepEqual(moves, [[333, 444]]);
  assert.deepEqual(display.pointer, [333, 444]);
  display.wheelDelta = 5;
  display.keys[0].pending.push(true);
  assert.equal(await cmd([46, 8]), 0);
  assert.equal(await cmd([46, 5]), 5);
  assert.equal(await cmd([46, 7, 1]), 1);
  assert.equal(await cmd([46, 4]), 0);
  assert.equal(await cmd([46, 7, 1]), 0);
  assert.equal(await cmd([46, 5]), 0);

  // pcm dispatcher (root 43): play and stop(100ms) drive the audio channel edge.
  const pcmEffects = [];
  audio.effectStart = (channel, name) => pcmEffects.push([channel, name]);
  assert.equal(await cmd([43, 0], ['rain.ogg']), 0);
  assert.deepEqual(pcmEffects, [['pcm', 'rain.ogg']]);
  assert.equal(await cmd([43, 1]), 0);
  assert.deepEqual(calls.stop.at(-1), ['pcm', 100]);
});

test('cmd:6 disp/frame composes real router frame-action tick, scene-runner object render and input sampling (cmd:6)', async () => {
  const {player, display, calls, cmd} = makeHarness();
  delete player.renderObjects;
  delete player.renderMessageObjects;
  const refreshes = [];
  display.refreshObjects = async (objects) => refreshes.push(objects.map((o) => o.name));
  player.objects[0].set(0, {visible: true, order: 0, layer: 0, name: 'stage-sprite'});
  player.objectsDirty = true;
  player.timeStopped = false;
  player.inputSampled = false;
  const samplesStart = calls.sampleInputNow;
  assert.equal(await cmd([6]), 0);
  assert.equal(refreshes.length, 1);
  assert.deepEqual(refreshes[0], ['stage-sprite']);
  assert.equal(player.objectsDirty, false);
  assert.equal(calls.sampleInputNow, samplesStart + 1);
  assert.equal(player.inputSampled, false);

  // time_stop freezes scene-runner refreshObjects; cmd:6 still samples input.
  player.timeStopped = true;
  player.objectsDirty = true;
  const refreshesBefore = refreshes.length;
  const samplesBefore = calls.sampleInputNow;
  assert.equal(await cmd([6]), 0);
  assert.equal(refreshes.length, refreshesBefore, 'timeStopped freezes refreshObjects');
  assert.equal(player.objectsDirty, true);
  assert.equal(calls.sampleInputNow, samplesBefore + 1);

  // inputSampled true suppresses the redundant root-6 sample and clears it.
  player.timeStopped = false;
  player.objectsDirty = false;
  player.inputSampled = true;
  const samplesSuppressed = calls.sampleInputNow;
  assert.equal(await cmd([6]), 0);
  assert.equal(calls.sampleInputNow, samplesSuppressed);
  assert.equal(player.inputSampled, false);

  // active button group causes nextInput yield before sampling.
  let nextInputCalls = 0;
  player.nextInput = async () => {
    nextInputCalls++;
    return 0;
  };
  player.activeGroups.add(1);
  player.objectsDirty = true;
  const samplesSubmit = calls.sampleInputNow;
  assert.equal(await cmd([6]), 0);
  assert.equal(nextInputCalls, 1);
  assert.equal(refreshes.length, refreshesBefore + 1);
  assert.equal(calls.sampleInputNow, samplesSubmit + 1);
  player.activeGroups.delete(1);
});

// --- Wave 2 lane 4 slice 6: remaining cur_call string/list properties and
// global flag/strlist initialization composed with the real router, display,
// audio, namae/gallery persistence and save-restore surface.

function lane6ArgFromProp(builder, commandPath, argPath, argForm, retForm = 0) {
  builder.code.push(
    ...lane4Elm(...commandPath),
    ...lane4Elm(...argPath),
    0x05,
    ...lane4VmCommand([argForm], [], retForm),
  );
}

test('cur_call scalar string ops, L/K lists and flag/strlist clears drive real VM/router/display/audio/persistence state (cmd:83.2097152000.7 cmd:83.2097152000.12 cmd:83.2097152001.3 cmd:83.2097152001.9 cmd:83.2097152002.4 cmd:83.2097152002.6 cmd:83.2097152002.7 cmd:83.2097152002.10 cmd:83.2097152003.4 cmd:83.2097152003.7 cmd:83.2097152003.12 cmd:83.2097152004.3 cmd:83.2097152004.4 cmd:83.2097152004.6 cmd:83.2097152004.9 cmd:83.2097152004.12 cmd:83.2097152005.2 cmd:83.2097152005.3 cmd:83.2097152005.12 cmd:83.2097152007.4 cmd:83.2097152012.1 cmd:25.10 cmd:30.10 cmd:34.-1.*.6 cmd:83.1.-1.*.7)', async () => {
  const {player, display, audio, cmd} = makeHarness({'OBJECT.CNT': '8'});
  const effects = [];
  audio.effectStart = (channel, name) => effects.push([channel, name]);
  await withLocalStorage(async (store) => {
    const b = lane5Builder();
    let nextSlot = 0;
    const slot = () => nextSlot++;
    const strings = [
      'Hello World',
      'AbCdef',
      'abあいうえおxyz',
      '-42x',
      'あいうえおabc',
      '-456xyz',
      'AbCdEfGh',
      '+0012x',
      'XYZxyz',
      '-99-red',
      'HelloWorld',
      'ÄÖÜABC',
      'abcabc',
      'bc',
      'a😀b',
    ];
    const at = (value) => strings.indexOf(value);

    // Declared string scalars in slots 0..12 (form 20).
    b.declSlots(Array.from({length: 13}, () => 20));

    // cmd:25.10 / cmd:30.10 clear only their own flag bank while root 29
    // survives; the cleared slots are then read into the live root-25 bank.
    b.assignInt([25, -1, 0], 101);
    b.assignInt([25, -1, 1], 202);
    b.assignInt([29, -1, 0], 999);
    b.assignInt([30, -1, 0], 303);
    b.assignInt([30, -1, 1], 404);
    b.execVoid([25, 10]);
    b.execVoid([30, 10]);
    const sClear25 = slot();
    b.readInto(sClear25, [25, -1, 0]);
    const sClear30 = slot();
    b.readInto(sClear30, [30, -1, 0]);
    const sKeep29 = slot();
    b.readInto(sKeep29, [29, -1, 0]);

    // Slot 0: left-by-column(5) and toInt('-42x').
    b.assignStr([83, 2097152000], at('Hello World'));
    const s0LeftByColumn = slot();
    b.execInto(s0LeftByColumn, [83, 2097152000, 7], lane4PushInt(5), [10], 20);
    b.assignStr([83, 2097152000], at('-42x'));
    const s0ToInt = slot();
    b.execInto(s0ToInt, [83, 2097152000, 12], [], [], 10);

    // Slot 1: right-by-column(6) on fullwidth text and mid(2,3).
    b.assignStr([83, 2097152001], at('abあいうえおxyz'));
    const s1RightByColumn = slot();
    b.execInto(s1RightByColumn, [83, 2097152001, 9], lane4PushInt(6), [10], 20);
    b.assignStr([83, 2097152001], at('AbCdef'));
    const s1Mid = slot();
    b.execInto(
      s1Mid,
      [83, 2097152001, 3],
      [...lane4PushInt(2), ...lane4PushInt(3)],
      [10, 10],
      20,
    );

    // Slot 2: right(5), cnt, left-by-column(5) exact boundary, find('bc').
    b.assignStr([83, 2097152002], at('Hello World'));
    const s2Right = slot();
    b.execInto(s2Right, [83, 2097152002, 4], lane4PushInt(5), [10], 20);
    const s2Cnt = slot();
    b.execInto(s2Cnt, [83, 2097152002, 6], [], [], 10);
    const s2LeftByColumn = slot();
    b.execInto(s2LeftByColumn, [83, 2097152002, 7], lane4PushInt(5), [10], 20);
    b.assignStr([83, 2097152002], at('abcabc'));
    const s2Find = slot();
    b.execInto(s2Find, [83, 2097152002, 10], lane4PushStr(at('bc')), [20], 10);

    // Slot 3: right(3), left-by-column(6) on fullwidth text, toInt('-456xyz').
    b.assignStr([83, 2097152003], at('あいうえおabc'));
    const s3Right = slot();
    b.execInto(s3Right, [83, 2097152003, 4], lane4PushInt(3), [10], 20);
    const s3LeftByColumn = slot();
    b.execInto(s3LeftByColumn, [83, 2097152003, 7], lane4PushInt(6), [10], 20);
    b.assignStr([83, 2097152003], at('-456xyz'));
    const s3ToInt = slot();
    b.execInto(s3ToInt, [83, 2097152003, 12], [], [], 10);

    // Slot 4: mid(3,4), right(3), cnt, right-by-column(6), toInt('+0012x').
    b.assignStr([83, 2097152004], at('AbCdEfGh'));
    const s4Mid = slot();
    b.execInto(
      s4Mid,
      [83, 2097152004, 3],
      [...lane4PushInt(3), ...lane4PushInt(4)],
      [10, 10],
      20,
    );
    const s4Right = slot();
    b.execInto(s4Right, [83, 2097152004, 4], lane4PushInt(3), [10], 20);
    const s4Cnt = slot();
    b.execInto(s4Cnt, [83, 2097152004, 6], [], [], 10);
    b.assignStr([83, 2097152004], at('あいうえおabc'));
    const s4RightByColumn = slot();
    b.execInto(s4RightByColumn, [83, 2097152004, 9], lane4PushInt(6), [10], 20);
    b.assignStr([83, 2097152004], at('+0012x'));
    const s4ToInt = slot();
    b.execInto(s4ToInt, [83, 2097152004, 12], [], [], 10);

    // Slot 5: left(2), mid(1,3), toInt('-99-red').
    b.assignStr([83, 2097152005], at('XYZxyz'));
    const s5Left = slot();
    b.execInto(s5Left, [83, 2097152005, 2], lane4PushInt(2), [10], 20);
    const s5Mid = slot();
    b.execInto(
      s5Mid,
      [83, 2097152005, 3],
      [...lane4PushInt(1), ...lane4PushInt(3)],
      [10, 10],
      20,
    );
    b.assignStr([83, 2097152005], at('-99-red'));
    const s5ToInt = slot();
    b.execInto(s5ToInt, [83, 2097152005, 12], [], [], 10);

    // Slot 7 right(5) and slot 12 lower (ASCII-only fold).
    b.assignStr([83, 2097152007], at('HelloWorld'));
    const s7Right = slot();
    b.execInto(s7Right, [83, 2097152007, 4], lane4PushInt(5), [10], 20);
    b.assignStr([83, 2097152012], at('ÄÖÜABC'));
    const s12Lower = slot();
    b.execInto(s12Lower, [83, 2097152012, 1], [], [], 20);

    // cmd:83.1.-1.*.7 K element left-by-column(5).
    b.assignStr([83, 1, -1, 0], at('HelloWorld'));
    const sKLeftByColumn = slot();
    b.execInto(sKLeftByColumn, [83, 1, -1, 0, 7], lane4PushInt(5), [10], 20);

    // cmd:34.-1.*.6 global strlist element cnt (UTF-16 code units).
    b.assignStr([34, -1, 1], at('a😀b'));
    const s34Cnt = slot();
    b.execInto(s34Cnt, [34, -1, 1, 6], [], [], 10);

    // Feed cur_call results into real player persistence (gallery flags,
    // namae strlist) and audio dispatch through the same VM run.
    b.copyProp([32, -1, 0], [25, -1, s0ToInt], 10);
    b.copyProp([32, -1, 1], [25, -1, s3ToInt], 10);
    b.copyProp([32, -1, 2], [25, -1, s4ToInt], 10);
    b.copyProp([106, -1, 0], [25, -1, s2LeftByColumn], 20);
    b.execVoid([38, 8, 1], [], []);
    lane6ArgFromProp(b, [45, 5], [25, -1, s2LeftByColumn], 20);
    b.code.push(0x16);

    const {vm} = lane5RunVm(player, b.code, strings);
    await vm.run('main', 0);
    const got = (index) => vm.globals.get(b.out(index));

    assert.equal(got(sClear25), 0, 'cmd:25.10 clears root 25');
    assert.equal(got(sClear30), 0, 'cmd:30.10 clears root 30');
    assert.equal(got(sKeep29), 999, 'root 29 survives both clears');
    assert.equal(got(s0LeftByColumn), 'Hello');
    assert.equal(got(s0ToInt), -42);
    assert.equal(got(s1RightByColumn), 'おxyz', 'right-by-column weights fullwidth units');
    assert.equal(got(s1Mid), 'Cde');
    assert.equal(got(s2Right), 'World');
    assert.equal(got(s2Cnt), 11);
    assert.equal(got(s2LeftByColumn), 'Hello', 'exact width boundary included');
    assert.equal(got(s2Find), 1, 'case-folded first match');
    assert.equal(got(s3Right), 'abc');
    assert.equal(got(s3LeftByColumn), 'あいう');
    assert.equal(got(s3ToInt), -456);
    assert.equal(got(s4Mid), 'dEfG');
    assert.equal(got(s4Right), 'fGh');
    assert.equal(got(s4Cnt), 8);
    assert.equal(got(s4RightByColumn), 'おabc');
    assert.equal(got(s4ToInt), 12);
    assert.equal(got(s5Left), 'XY');
    assert.equal(got(s5Mid), 'YZx');
    assert.equal(got(s5ToInt), -99);
    assert.equal(got(s7Right), 'World');
    assert.equal(got(s12Lower), 'ÄÖÜabc', 'lower folds ASCII only');
    assert.equal(got(sKLeftByColumn), 'Hello');
    assert.equal(got(s34Cnt), 4, 'astral pair counts as two UTF-16 units');

    assert.equal(player.galleryFlags.get(0), -42);
    assert.equal(player.galleryFlags.get(1), -456);
    assert.equal(player.galleryFlags.get(2), 12);
    const storedGallery = new Map(JSON.parse(store.get('w2-lane4-vm-router:gallery')));
    assert.equal(storedGallery.get(0), -42);
    assert.equal(storedGallery.get(1), -456);
    assert.equal(storedGallery.get(2), 12);
    assert.equal(player.property([106, -1, 0]), 'Hello');
    assert.equal(player.worldsByPage.get(38).length, 1);
    assert.deepEqual(effects, [['se', 'Hello']]);

    // The numeric results also drive real router/display state outside the VM.
    assert.equal(await cmd([8], [1]), 0);
    assert.equal(display.windowIndex, 1);
    assert.equal(await cmd([45, 1], [got(s4ToInt)]), 0);
    assert.equal(audio.channelLevel('se'), 12);
    assert.equal(await cmd([45, 1], [got(s2Cnt)]), 0);
    assert.equal(audio.channelLevel('se'), 11);
    assert.deepEqual(await cmd([108], ['％Ａ']), [106, 0], 'namae entry resolves through real player state');
  });
});

test('cur_call declared list/scalar properties and strlist element ops compose with real VM/router/gallery/audio state (prop:83.2097152002.-1.* prop:83.2097152012.-1.* prop:83.2097152033 cmd:83.2097152005.-1.*.3)', async () => {
  const {player, display, audio, cmd} = makeHarness({'OBJECT.CNT': '8'});
  const effects = [];
  audio.effectStart = (channel, name) => effects.push([channel, name]);
  await withLocalStorage(async (store) => {
    const b = lane5Builder();
    let nextSlot = 0;
    const slot = () => nextSlot++;
    const strings = ['AbCdEf', 'twelve0', 'twelve2', 'nope'];
    const at = (value) => strings.indexOf(value);

    // Slot 2 is a 3-entry declared intlist (form 11); slot 5 and slot 12 are
    // 4-entry declared strlists (form 21); slot 33 is an int scalar (form 10).
    const forms = Array.from({length: 34}, () => 10);
    forms[2] = 11;
    forms[5] = 21;
    forms[12] = 21;
    b.declSlots(forms, {2: 3, 5: 4, 12: 4});

    // prop:83.2097152002.-1.* intlist element bounds and round-trip.
    b.assignInt([83, 2097152002, -1, 0], 11);
    b.assignInt([83, 2097152002, -1, 1], 77);
    b.assignInt([83, 2097152002, -1, 3], 999);
    b.assignInt([83, 2097152002, -1, -1], 999);
    const s2Elem0 = slot();
    b.readInto(s2Elem0, [83, 2097152002, -1, 0]);
    const s2Elem1 = slot();
    b.readInto(s2Elem1, [83, 2097152002, -1, 1]);
    const s2Elem3 = slot();
    b.readInto(s2Elem3, [83, 2097152002, -1, 3]);
    const s2ElemNeg = slot();
    b.readInto(s2ElemNeg, [83, 2097152002, -1, -1]);

    // cmd:83.2097152005.-1.*.3 strlist element str.mid(1,3).
    b.assignStr([83, 2097152005, -1, 1], at('AbCdEf'));
    const s5ElemMid = slot();
    b.execInto(
      s5ElemMid,
      [83, 2097152005, -1, 1, 3],
      [...lane4PushInt(1), ...lane4PushInt(3)],
      [10, 10],
      20,
    );

    // prop:83.2097152012.-1.* strlist element bounds and round-trip.
    b.assignStr([83, 2097152012, -1, 0], at('twelve0'));
    b.assignStr([83, 2097152012, -1, 2], at('twelve2'));
    b.assignStr([83, 2097152012, -1, 4], at('nope'));
    b.assignStr([83, 2097152012, -1, -1], at('nope'));
    const s12Elem0 = slot();
    b.readInto(s12Elem0, [83, 2097152012, -1, 0], 20);
    const s12Elem2 = slot();
    b.readInto(s12Elem2, [83, 2097152012, -1, 2], 20);
    const s12Elem4 = slot();
    b.readInto(s12Elem4, [83, 2097152012, -1, 4], 20);
    const s12ElemNeg = slot();
    b.readInto(s12ElemNeg, [83, 2097152012, -1, -1], 20);

    // prop:83.2097152033 scalar local round-trip across overwrite.
    b.assignInt([83, 2097152033], -33333);
    const s33Neg = slot();
    b.readInto(s33Neg, [83, 2097152033]);
    b.assignInt([83, 2097152033], 2147483647);
    const s33Max = slot();
    b.readInto(s33Max, [83, 2097152033]);

    // Compose list/scalar values with player gallery persistence, namae
    // strlist, world allocation and audio dispatch through the same VM run.
    b.copyProp([32, -1, 4], [83, 2097152002, -1, 1], 10);
    b.copyProp([32, -1, 5], [83, 2097152033], 10);
    b.copyProp([106, -1, 1], [83, 2097152012, -1, 0], 20);
    b.execVoid([38, 8, 1], [], []);
    lane6ArgFromProp(b, [45, 5], [83, 2097152012, -1, 2], 20);
    b.code.push(0x16);

    const {vm} = lane5RunVm(player, b.code, strings);
    await vm.run('main', 0);
    const got = (index) => vm.globals.get(b.out(index));

    assert.equal(got(s2Elem0), 11);
    assert.equal(got(s2Elem1), 77);
    assert.equal(got(s2Elem3), 0, 'OOB intlist element stays default 0');
    assert.equal(got(s2ElemNeg), 0, 'negative intlist element stays default 0');
    assert.equal(got(s5ElemMid), 'bCd');
    assert.equal(got(s12Elem0), 'twelve0');
    assert.equal(got(s12Elem2), 'twelve2');
    assert.equal(got(s12Elem4), '', 'OOB strlist element stays default empty');
    assert.equal(got(s12ElemNeg), '', 'negative strlist element stays default empty');
    assert.equal(got(s33Neg), -33333);
    assert.equal(got(s33Max), 2147483647);

    assert.equal(player.galleryFlags.get(4), 77);
    assert.equal(player.galleryFlags.get(5), 2147483647);
    const storedGallery = new Map(JSON.parse(store.get('w2-lane4-vm-router:gallery')));
    assert.equal(storedGallery.get(4), 77);
    assert.equal(storedGallery.get(5), 2147483647);
    assert.equal(player.property([106, -1, 1]), 'twelve0');
    assert.equal(player.worldsByPage.get(38).length, 1);
    assert.deepEqual(effects, [['se', 'twelve2']]);

    assert.equal(await cmd([8], [1]), 0);
    assert.equal(display.windowIndex, 1);
    assert.equal(await cmd([45, 1], [got(s2Elem1)]), 0);
    assert.equal(audio.channelLevel('se'), 77);
    assert.equal(await cmd([45, 1], [got(s2Elem0)]), 0);
    assert.equal(audio.channelLevel('se'), 11);
    assert.deepEqual(await cmd([108], ['％Ｂ']), [106, 1], 'namae entry resolves through real player state');
  });
});

// --- Wave 2 lane 4 slice 7: cur_call slot 5-8 string/element ops and
// global flag banks 26/28/31 ------------------------------------------------

test('cur_call declared-local slot 5-8 string/element ops, K-element find and properties compose through real VM/router/display/audio/persistence state (cmd:83.2097152005.5 cmd:83.2097152005.6 cmd:83.2097152005.7 cmd:83.2097152006.12 cmd:83.2097152006.2 cmd:83.2097152006.3 cmd:83.2097152006.5 cmd:83.2097152006.6 cmd:83.2097152006.7 cmd:83.2097152007.-1.*.6 cmd:83.2097152007.1 cmd:83.2097152007.9 cmd:83.2097152008.1 cmd:83.2097152008.10 cmd:83.2097152008.12 cmd:83.2097152000.1 cmd:83.2097152000.13 cmd:83.2097152000.8 cmd:83.2097152001.7 cmd:83.2097152003.6 cmd:83.2097152006.1 cmd:83.2097152008.-1.*.10 cmd:83.1.-1.*.10 prop:83.2097152009.-1.* prop:83.2097152021)', async () => {
  const {player, display, audio, cmd} = makeHarness({'CALL_FLAG.CNT': '50'});
  const effects = [];
  audio.effectStart = (channel, name) => effects.push([channel, name]);
  await withLocalStorage(async (store) => {
    const b = lane5Builder();
    let nextSlot = 0;
    const slot = () => nextSlot++;
    const strings = [
      'AbCdEf',
      'あいうえおabc',
      'a😀b',
      'あa😀',
      'AbCあDEF',
      '-457x',
      'AaBbCc',
      'HelloWorld',
      'ÄÖÜABC',
      'cd',
      '123x',
      'slot21-value',
    ];
    const at = (value) => strings.indexOf(value);
    const forms = Array.from({length: 22}, () => 10);
    for (const index of [0, 1, 3, 5, 6, 7, 8, 21]) forms[index] = 20;
    forms[9] = 11;
    b.declSlots(forms, {9: 4});

    // Slot 0: lower (2000.1), code unit (2000.13), display-column mid_len (2000.8).
    b.assignStr([83, 2097152000], at('AbCdEf'));
    const s0Lower = slot();
    b.execInto(s0Lower, [83, 2097152000, 1], [], [], 20);
    const s0Code = slot();
    b.execInto(s0Code, [83, 2097152000, 13], lane4PushInt(1), [10], 10);
    const s0CodeOob = slot();
    b.execInto(s0CodeOob, [83, 2097152000, 13], lane4PushInt(99), [10], 10);
    const s0MidLen = slot();
    b.execInto(
      s0MidLen,
      [83, 2097152000, 8],
      [...lane4PushInt(2), ...lane4PushInt(4)],
      [10, 10],
      20,
    );

    // Slot 1: str.left_by_column (2001.7) on fullwidth text.
    b.assignStr([83, 2097152001], at('あいうえおabc'));
    const s1LeftCol = slot();
    b.execInto(s1LeftCol, [83, 2097152001, 7], lane4PushInt(5), [10], 20);

    // Slot 3: str.cnt (2003.6) counts UTF-16 code units for an astral pair.
    b.assignStr([83, 2097152003], at('a😀b'));
    const s3Cnt = slot();
    b.execInto(s3Cnt, [83, 2097152003, 6], [], [], 10);

    // Slot 5: str.len (2005.5), str.cnt (2005.6), str.left_by_column (2005.7).
    b.assignStr([83, 2097152005], at('あa😀'));
    const s5Len = slot();
    b.execInto(s5Len, [83, 2097152005, 5], [], [], 10);
    const s5Cnt = slot();
    b.execInto(s5Cnt, [83, 2097152005, 6], [], [], 10);
    b.assignStr([83, 2097152005], at('AbCあDEF'));
    const s5LeftCol = slot();
    b.execInto(s5LeftCol, [83, 2097152005, 7], lane4PushInt(5), [10], 20);

    // Slot 6: lower (2006.1), left (2006.2), mid (2006.3), len (2006.5),
    // cnt (2006.6), left_by_column (2006.7), toInt (2006.12).
    b.assignStr([83, 2097152006], at('AbCあDEF'));
    const s6Lower = slot();
    b.execInto(s6Lower, [83, 2097152006, 1], [], [], 20);
    const s6Left = slot();
    b.execInto(s6Left, [83, 2097152006, 2], lane4PushInt(2), [10], 20);
    const s6LeftNeg = slot();
    b.execInto(s6LeftNeg, [83, 2097152006, 2], lane4PushInt(-1), [10], 20);
    const s6Mid = slot();
    b.execInto(
      s6Mid,
      [83, 2097152006, 3],
      [...lane4PushInt(2), ...lane4PushInt(3)],
      [10, 10],
      20,
    );
    const s6Len = slot();
    b.execInto(s6Len, [83, 2097152006, 5], [], [], 10);
    const s6Cnt = slot();
    b.execInto(s6Cnt, [83, 2097152006, 6], [], [], 10);
    const s6LeftCol = slot();
    b.execInto(s6LeftCol, [83, 2097152006, 7], lane4PushInt(5), [10], 20);
    b.assignStr([83, 2097152006], at('-457x'));
    const s6ToInt = slot();
    b.execInto(s6ToInt, [83, 2097152006, 12], [], [], 10);

    // Slot 7: lower (2007.1), right_by_column (2007.9).
    b.assignStr([83, 2097152007], at('AaBbCc'));
    const s7Lower = slot();
    b.execInto(s7Lower, [83, 2097152007, 1], [], [], 20);
    b.assignStr([83, 2097152007], at('HelloWorld'));
    const s7RightCol = slot();
    b.execInto(s7RightCol, [83, 2097152007, 9], lane4PushInt(5), [10], 20);

    // Slot 8: lower (2008.1), find (2008.10), toInt (2008.12).
    b.assignStr([83, 2097152008], at('ÄÖÜABC'));
    const s8Lower = slot();
    b.execInto(s8Lower, [83, 2097152008, 1], [], [], 20);
    b.assignStr([83, 2097152008], at('AbCdEf'));
    const s8Find = slot();
    b.execInto(s8Find, [83, 2097152008, 10], lane4PushStr(at('cd')), [20], 10);
    b.assignStr([83, 2097152008], at('123x'));
    const s8ToInt = slot();
    b.execInto(s8ToInt, [83, 2097152008, 12], [], [], 10);

    // prop:83.2097152009.-1.* declared intlist element property.
    b.assignInt([83, 2097152009, -1, 1], 909);
    const s9Elem = slot();
    b.readInto(s9Elem, [83, 2097152009, -1, 1], 10);
    const s9Oob = slot();
    b.readInto(s9Oob, [83, 2097152009, -1, 4], 10);

    // prop:83.2097152021 declared scalar string property default and round-trip.
    const s21Default = slot();
    b.readInto(s21Default, [83, 2097152021], 20);
    b.assignStr([83, 2097152021], at('slot21-value'));
    const s21Value = slot();
    b.readInto(s21Value, [83, 2097152021], 20);

    // cmd:83.1.-1.*.10 cur_call.K element string find.
    b.assignStr([83, 1, -1, 0], at('AbCdEf'));
    const sKFind = slot();
    b.execInto(sKFind, [83, 1, -1, 0, 10], lane4PushStr(at('cd')), [20], 10);

    // Feed VM results into real player gallery/namae persistence, audio
    // playback, world allocation and display window selection.
    b.copyProp([32, -1, 0], [25, -1, s5Len], 10);
    b.copyProp([32, -1, 1], [25, -1, s5Cnt], 10);
    b.copyProp([32, -1, 2], [25, -1, s6ToInt], 10);
    b.copyProp([32, -1, 3], [25, -1, s8ToInt], 10);
    b.copyProp([106, -1, 0], [25, -1, s6Mid], 20);
    b.copyProp([106, -1, 1], [25, -1, s21Value], 20);
    lane6ArgFromProp(b, [45, 5], [25, -1, s6Mid], 20);
    b.execVoid([38, 8, 1], [], []);
    b.execVoid([8], lane4PushInt(1), [10]);
    b.code.push(0x16);

    const {vm} = lane5RunVm(player, b.code, strings);
    await vm.run('main', 0);
    const got = (index) => vm.globals.get(b.out(index));

    assert.equal(got(s0Lower), 'abcdef', 'slot0 lower folds ASCII');
    assert.equal(got(s0Code), 98, 'slot0 code(1) is UTF-16 code unit b');
    assert.equal(got(s0CodeOob), -1, 'slot0 code out of range is -1');
    assert.equal(got(s0MidLen), 'CdEf', 'slot0 mid_len(2,4) respects column limit');
    assert.equal(got(s1LeftCol), 'あい', 'slot1 left_by_column(5) takes two fullwidth units');
    assert.equal(got(s3Cnt), 4, 'slot3 cnt counts astral pair as two code units');
    assert.equal(got(s5Len), 7, 'slot5 len weights fullwidth 2 and astral pair 2+2');
    assert.equal(got(s5Cnt), 4, 'slot5 cnt counts UTF-16 code units');
    assert.equal(got(s5LeftCol), 'AbCあ', 'slot5 left_by_column keeps exact width boundary');
    assert.equal(got(s6Lower), 'abcあdef', 'slot6 lower folds ASCII only');
    assert.equal(got(s6Left), 'Ab', 'slot6 left(2)');
    assert.equal(got(s6LeftNeg), '', 'slot6 left(-1) clamps to empty');
    assert.equal(got(s6Mid), 'CあD', 'slot6 mid(2,3)');
    assert.equal(got(s6Len), 8, 'slot6 len counts fullwidth as 2 columns');
    assert.equal(got(s6Cnt), 7, 'slot6 cnt counts code units');
    assert.equal(got(s6LeftCol), 'AbCあ', 'slot6 left_by_column(5)');
    assert.equal(got(s6ToInt), -457, 'slot6 toInt keeps the minus sign');
    assert.equal(got(s7Lower), 'aabbcc', 'slot7 lower');
    assert.equal(got(s7RightCol), 'World', 'slot7 right_by_column(5)');
    assert.equal(got(s8Lower), 'ÄÖÜabc', 'slot8 lower leaves non-ASCII uppercase unchanged');
    assert.equal(got(s8Find), 2, 'slot8 find folds both receiver and needle');
    assert.equal(got(s8ToInt), 123, 'slot8 toInt parses decimal digits');
    assert.equal(got(s9Elem), 909, 'slot9 declared intlist element property');
    assert.equal(got(s9Oob), 0, 'slot9 out-of-bounds element is 0');
    assert.equal(got(s21Default), '', 'slot21 declared string scalar default');
    assert.equal(got(s21Value), 'slot21-value', 'slot21 declared string scalar round-trip');
    assert.equal(got(sKFind), 2, 'cur_call.K element find folds case');

    assert.equal(player.galleryFlags.get(0), 7);
    assert.equal(player.galleryFlags.get(1), 4);
    assert.equal(player.galleryFlags.get(2), -457);
    assert.equal(player.galleryFlags.get(3), 123);
    const storedGallery = new Map(
      JSON.parse(store.get('w2-lane4-vm-router:gallery')),
    );
    assert.equal(storedGallery.get(0), 7);
    assert.equal(storedGallery.get(1), 4);
    assert.equal(storedGallery.get(2), -457);
    assert.equal(storedGallery.get(3), 123);
    assert.equal(player.property([106, -1, 0]), 'CあD');
    assert.equal(player.property([106, -1, 1]), 'slot21-value');
    assert.deepEqual(await cmd([108], ['％Ａ']), [106, 0]);
    assert.deepEqual(await cmd([108], ['％Ｂ']), [106, 1]);
    assert.deepEqual(effects, [['se', 'CあD']]);
    assert.equal(player.worldsByPage.get(38).length, 1);
    assert.equal(display.windowIndex, 1);
    assert.equal(await cmd([45, 1], [got(s8ToInt)]), 0);
    assert.equal(audio.channelLevel('se'), 123);

    // Separate VM run for the declared strlist element forms:
    // cmd:83.2097152007.-1.*.6 (element cnt) and cmd:83.2097152008.-1.*.10
    // (element find) feed gallery persistence and SE level state.
    const b2 = lane5Builder();
    let nextSlot2 = 0;
    const slot2 = () => nextSlot2++;
    const strings2 = ['Hello World', 'AbCdEf', 'cd'];
    const at2 = (value) => strings2.indexOf(value);
    const forms2 = Array.from({length: 9}, () => 20);
    forms2[7] = 21;
    forms2[8] = 21;
    b2.declSlots(forms2, {7: 3, 8: 3});
    b2.assignStr([83, 2097152007, -1, 0], at2('Hello World'));
    const s7ElemCnt = slot2();
    b2.execInto(s7ElemCnt, [83, 2097152007, -1, 0, 6], [], [], 10);
    b2.assignStr([83, 2097152008, -1, 1], at2('AbCdEf'));
    const s8ElemFind = slot2();
    b2.execInto(s8ElemFind, [83, 2097152008, -1, 1, 10], lane4PushStr(at2('cd')), [20], 10);
    b2.copyProp([32, -1, 4], [25, -1, s7ElemCnt], 10);
    b2.copyProp([32, -1, 5], [25, -1, s8ElemFind], 10);
    b2.code.push(0x16);

    const {vm: vm2} = lane5RunVm(player, b2.code, strings2);
    await vm2.run('main', 0);
    const got2 = (index) => vm2.globals.get(b2.out(index));
    assert.equal(got2(s7ElemCnt), 11, 'slot7 strlist element cnt');
    assert.equal(got2(s8ElemFind), 2, 'slot8 strlist element find folds case');
    assert.equal(player.galleryFlags.get(4), 11);
    assert.equal(player.galleryFlags.get(5), 2);
    const storedGallery2 = new Map(
      JSON.parse(store.get('w2-lane4-vm-router:gallery')),
    );
    assert.equal(storedGallery2.get(4), 11);
    assert.equal(storedGallery2.get(5), 2);
    assert.equal(await cmd([45, 1], [got2(s7ElemCnt)]), 0);
    assert.equal(audio.channelLevel('se'), 11);
  });
});

test('global flag banks 26/28/31 clear and elements compose through real VM/router/player/display/audio state (cmd:26.10 cmd:31.8 prop:28.-1.*)', async () => {
  const {player, display, audio} = makeHarness();
  await withLocalStorage(async (store) => {
    const b = lane5Builder();
    let nextSlot = 0;
    const slot = () => nextSlot++;

    // Root 25/27/28 remain live while cmd:26.10 clears only root 26.
    b.assignInt([25, -1, 0], 251);
    b.assignInt([26, -1, 0], 261);
    b.assignInt([26, -1, 1], 262);
    b.assignInt([27, -1, 0], 271);
    b.assignInt([28, -1, 0], 280);
    b.assignInt([28, -1, 1], 281);
    b.execVoid([26, 10], [], []);
    const s25 = slot();
    b.readInto(s25, [25, -1, 0], 10);
    const s26 = slot();
    b.readInto(s26, [26, -1, 0], 10);
    const s27 = slot();
    b.readInto(s27, [27, -1, 0], 10);
    const s28 = slot();
    b.readInto(s28, [28, -1, 0], 10);
    const s28b = slot();
    b.readInto(s28b, [28, -1, 1], 10);

    // Root 31 Z bank clear-range: fill 9 then default-zero fill, persisted
    // through the real player property root 31 and its localStorage store.
    b.assignInt([31, -1, 0], 7);
    b.assignInt([31, -1, 1], 7);
    b.assignInt([31, -1, 2], 7);
    b.assignInt([31, -1, 3], 7);
    b.execVoid(
      [31, 8],
      [...lane4PushInt(0), ...lane4PushInt(1), ...lane4PushInt(9)],
      [10, 10, 10],
    );
    const s31a = slot();
    b.readInto(s31a, [31, -1, 0], 10);
    const s31b = slot();
    b.readInto(s31b, [31, -1, 2], 10);
    b.execVoid([31, 8], [...lane4PushInt(2), ...lane4PushInt(3)], [10, 10]);
    const s31c = slot();
    b.readInto(s31c, [31, -1, 2], 10);
    const s31d = slot();
    b.readInto(s31d, [31, -1, 3], 10);

    // Gallery root 32 stays independent from the Z-bank clear and carries the
    // VM results into persisted player state / audio / display selection.
    b.assignInt([32, -1, 0], 333);
    b.copyProp([32, -1, 1], [25, -1, s28], 10);
    b.copyProp([32, -1, 2], [25, -1, s28b], 10);
    b.copyProp([32, -1, 3], [25, -1, s31a], 10);
    b.copyProp([32, -1, 4], [25, -1, s31b], 10);
    b.copyProp([32, -1, 5], [25, -1, s26], 10);
    lane6ArgFromProp(b, [45, 1], [25, -1, s31a], 10);
    b.execVoid([8], lane4PushInt(1), [10]);
    b.code.push(0x16);

    const {vm} = lane5RunVm(player, b.code, []);
    await vm.run('main', 0);
    const got = (index) => vm.globals.get(b.out(index));

    assert.equal(got(s25), 251, 'root 25 survives cmd:26.10');
    assert.equal(got(s26), 0, 'cmd:26.10 clears root 26');
    assert.equal(got(s27), 271, 'root 27 survives cmd:26.10');
    assert.equal(got(s28), 280, 'prop:28.-1.* element 0 round-trip');
    assert.equal(got(s28b), 281, 'prop:28.-1.* element 1 round-trip');
    assert.equal(got(s31a), 9, 'cmd:31.8 3-arg fill writes element 0');
    assert.equal(got(s31b), 7, 'cmd:31.8 leaves element 2 outside the range');
    assert.equal(got(s31c), 0, 'cmd:31.8 2-arg fill clears element 2 to 0');
    assert.equal(got(s31d), 0, 'cmd:31.8 2-arg fill clears element 3 to 0');

    assert.equal(player.system.get(0), 9);
    assert.equal(player.system.get(1), 9);
    assert.equal(player.system.get(2), 0);
    assert.equal(player.system.get(3), 0);
    const storedSystem = new Map(
      JSON.parse(store.get('w2-lane4-vm-router:system')),
    );
    assert.equal(storedSystem.get(0), 9);
    assert.equal(storedSystem.get(1), 9);
    assert.equal(storedSystem.get(2), 0);
    assert.equal(player.galleryFlags.get(0), 333, 'root 32 stays independent from root 31');
    assert.equal(player.galleryFlags.get(1), 280);
    assert.equal(player.galleryFlags.get(2), 281);
    assert.equal(player.galleryFlags.get(3), 9);
    assert.equal(player.galleryFlags.get(4), 7);
    assert.equal(player.galleryFlags.get(5), 0);
    const storedGallery = new Map(
      JSON.parse(store.get('w2-lane4-vm-router:gallery')),
    );
    assert.equal(storedGallery.get(1), 280);
    assert.equal(storedGallery.get(3), 9);
    assert.equal(audio.channelLevel('se'), 9);
    assert.equal(display.windowIndex, 1);
  });
});

// --- Wave 2 lane 4 slice 8: cur_call slot 8-11 string ops, K element len,
// declared strlist element properties, global flag/strlist properties and
// wait_wipe key_wait_mode routing -------------------------------------------

test('cur_call slot 8-11 string ops, K element len, global flag/strlist properties and wait_wipe key_wait_mode compose through real VM/router/player/display/audio/persistence state (cmd:83.2097152008.3 cmd:83.2097152008.4 cmd:83.2097152008.6 cmd:83.2097152009.1 cmd:83.2097152009.12 cmd:83.2097152009.6 cmd:83.2097152010.2 cmd:83.2097152011.1 cmd:83.2097152008.-1.*.3 cmd:83.1.-1.*.5 cmd:83.2097152000.10 cmd:83.2097152000.2 cmd:83.2097152001.1 cmd:83.2097152002.1 cmd:83.2097152004.10 cmd:83.2097152006.10 cmd:34.-1.*.2 cmd:28.10 prop:25.-1.* prop:30.-1.* prop:34.-1.* prop:35.-1.* prop:83.0.-1.* prop:83.1.-1.* prop:83.2097152006.-1.* prop:83.2097152010.-1.* prop:83.2097152022)', async () => {
  const {player, display, audio, cmd} = makeHarness({'CALL_FLAG.CNT': '50'});
  const effects = [];
  audio.effectStart = (channel, name) => effects.push([channel, name]);

  await withLocalStorage(async (store) => {
    const strings = [
      'AbCdEf',
      'ÄÖÜABC',
      '-42x',
      'Hello World',
      'abcABC',
      'ÄÖÜXYZ',
      'MiXeD',
      'zzAbCzz',
      'HelloWorld',
      'slot22-value',
      'あa😀',
      'Bc',
      'WORLD',
      'abc',
      'KZero',
      'KOOB',
      'Root34',
      'MZero',
      'MOOB',
      'OOB',
      'slot10-two',
    ];
    const at = (value) => {
      const index = strings.indexOf(value);
      assert.notEqual(index, -1, `missing test string ${value}`);
      return index;
    };

    const b = lane5Builder();
    let nextSlot = 0;
    const slot = () => nextSlot++;
    // Declared slot indices 0..22 are string scalars (form 20). Slot 8 drives
    // the scalar string commands, while slot 22 exercises the scalar property.
    b.declSlots(Array.from({length: 23}, () => 20));

    // Slot 8 scalar string ops: mid (2008.3), right (2008.4), cnt (2008.6).
    b.assignStr([83, 2097152008], at('AbCdEf'));
    const s8Mid = slot();
    b.execInto(
      s8Mid,
      [83, 2097152008, 3],
      [...lane4PushInt(2), ...lane4PushInt(3)],
      [10, 10],
      20,
    );
    const s8Right = slot();
    b.execInto(s8Right, [83, 2097152008, 4], lane4PushInt(3), [10], 20);
    const s8Cnt = slot();
    b.execInto(s8Cnt, [83, 2097152008, 6], [], [], 10);

    // Slot 9 scalar string ops: lower (2009.1), cnt (2009.6), toInt (2009.12).
    b.assignStr([83, 2097152009], at('ÄÖÜABC'));
    const s9Lower = slot();
    b.execInto(s9Lower, [83, 2097152009, 1], [], [], 20);
    const s9Cnt = slot();
    b.execInto(s9Cnt, [83, 2097152009, 6], [], [], 10);
    b.assignStr([83, 2097152009], at('-42x'));
    const s9ToInt = slot();
    b.execInto(s9ToInt, [83, 2097152009, 12], [], [], 10);

    // Slot 10 left (2010.2) and slot 11 lower (2011.1).
    b.assignStr([83, 2097152010], at('Hello World'));
    const s10Left = slot();
    b.execInto(s10Left, [83, 2097152010, 2], lane4PushInt(3), [10], 20);
    b.assignStr([83, 2097152011], at('AbCdEf'));
    const s11Lower = slot();
    b.execInto(s11Lower, [83, 2097152011, 1], [], [], 20);

    // Slots 0/1/2/4/6: find, left-and-lower direct declared string paths.
    b.assignStr([83, 2097152000], at('abcABC'));
    const s0Find = slot();
    b.execInto(s0Find, [83, 2097152000, 10], lane4PushStr(at('Bc')), [20], 10);
    const s0Left = slot();
    b.execInto(s0Left, [83, 2097152000, 2], lane4PushInt(4), [10], 20);
    b.assignStr([83, 2097152001], at('ÄÖÜXYZ'));
    const s1Lower = slot();
    b.execInto(s1Lower, [83, 2097152001, 1], [], [], 20);
    b.assignStr([83, 2097152002], at('MiXeD'));
    const s2Lower = slot();
    b.execInto(s2Lower, [83, 2097152002, 1], [], [], 20);
    b.assignStr([83, 2097152004], at('zzAbCzz'));
    const s4Find = slot();
    b.execInto(s4Find, [83, 2097152004, 10], lane4PushStr(at('abc')), [20], 10);
    b.assignStr([83, 2097152006], at('HelloWorld'));
    const s6Find = slot();
    b.execInto(s6Find, [83, 2097152006, 10], lane4PushStr(at('WORLD')), [20], 10);

    // prop:83.2097152022 declared scalar string default and round-trip.
    const s22Default = slot();
    b.readInto(s22Default, [83, 2097152022], 20);
    b.assignStr([83, 2097152022], at('slot22-value'));
    const s22Value = slot();
    b.readInto(s22Value, [83, 2097152022], 20);

    // cmd:83.1.-1.*.5 cur_call.K element str.len weighted display columns.
    b.assignStr([83, 1, -1, 0], at('あa😀'));
    const sKLen = slot();
    b.execInto(sKLen, [83, 1, -1, 0, 5], [], [], 10);

    // cmd:28.10 clears only the root-28 bank while roots 27 and 29 survive.
    b.assignInt([28, -1, 0], 281);
    b.assignInt([28, -1, 1], 282);
    b.assignInt([27, -1, 0], 271);
    b.assignInt([29, -1, 0], 291);
    b.execVoid([28, 10]);
    const s28a = slot();
    b.readInto(s28a, [28, -1, 0]);
    const s28b = slot();
    b.readInto(s28b, [28, -1, 1]);
    const s27 = slot();
    b.readInto(s27, [27, -1, 0]);
    const s29 = slot();
    b.readInto(s29, [29, -1, 0]);

    // prop:25.-1.* A bank element round-trip and FLAG.CNT bounds.
    b.assignInt([25, -1, 600], 111);
    const s25 = slot();
    b.readInto(s25, [25, -1, 600]);
    b.assignInt([25, -1, 1000], 555);
    const s25Oob = slot();
    b.readInto(s25Oob, [25, -1, 1000]);
    const s25Neg = slot();
    b.readInto(s25Neg, [25, -1, -1]);

    // prop:30.-1.* F bank element round-trip, OOB bound and EXCALL alias.
    b.assignInt([30, -1, 0], 222);
    const s30 = slot();
    b.readInto(s30, [30, -1, 0]);
    b.assignInt([30, -1, 1000], 666);
    const s30Oob = slot();
    b.readInto(s30Oob, [30, -1, 1000]);
    b.assignInt([65, -1, 0, 7, -1, 1], 333);
    const s30Alias = slot();
    b.readInto(s30Alias, [30, -1, 1]);
    const s30AliasRead = slot();
    b.readInto(s30AliasRead, [65, -1, 0, 7, -1, 1]);

    // prop:34.-1.* S strlist bounds, prop:35.-1.* M strlist bounds and
    // cmd:34.-1.*.2 strlist element str.left.
    b.assignStr([34, -1, 0], at('Root34'));
    const s34 = slot();
    b.readInto(s34, [34, -1, 0], 20);
    b.assignStr([34, -1, 1000], at('OOB'));
    const s34Oob = slot();
    b.readInto(s34Oob, [34, -1, 1000], 20);
    const s34Left = slot();
    b.execInto(s34Left, [34, -1, 0, 2], lane4PushInt(3), [10], 20);
    b.assignStr([35, -1, 0], at('MZero'));
    const s35 = slot();
    b.readInto(s35, [35, -1, 0], 20);
    b.assignStr([35, -1, 1000], at('MOOB'));
    const s35Oob = slot();
    b.readInto(s35Oob, [35, -1, 1000], 20);

    // prop:83.0.-1.* cur_call.L and prop:83.1.-1.* cur_call.K default bounds.
    b.assignInt([83, 0, -1, 0], 101);
    b.assignInt([83, 0, -1, 1], 202);
    const sL0 = slot();
    b.readInto(sL0, [83, 0, -1, 0]);
    const sL1 = slot();
    b.readInto(sL1, [83, 0, -1, 1]);
    b.assignInt([83, 0, -1, 50], 999);
    const sLOob = slot();
    b.readInto(sLOob, [83, 0, -1, 50]);
    b.assignStr([83, 1, -1, 1], at('KZero'));
    const sK1 = slot();
    b.readInto(sK1, [83, 1, -1, 1], 20);
    b.assignStr([83, 1, -1, 50], at('KOOB'));
    const sKOob = slot();
    b.readInto(sKOob, [83, 1, -1, 50], 20);

    // Compose VM results with player gallery/namae persistence, audio
    // playback, world allocation and display window selection.
    b.copyProp([32, -1, 0], [25, -1, s9ToInt], 10);
    b.copyProp([32, -1, 1], [25, -1, s8Cnt], 10);
    b.copyProp([106, -1, 0], [25, -1, s8Mid], 20);
    b.copyProp([106, -1, 1], [25, -1, s0Left], 20);
    lane6ArgFromProp(b, [45, 5], [25, -1, s8Mid], 20);
    b.execVoid([38, 8, 1], [], []);
    b.execVoid([8], lane4PushInt(1), [10]);
    b.code.push(0x16);

    const {vm} = lane5RunVm(player, b.code, strings);
    await vm.run('main', 0);
    const got = (index) => vm.globals.get(b.out(index));

    assert.equal(got(s8Mid), 'CdE');
    assert.equal(got(s8Right), 'dEf');
    assert.equal(got(s8Cnt), 6);
    assert.equal(got(s9Lower), 'ÄÖÜabc', 'slot9 lower folds ASCII only');
    assert.equal(got(s9Cnt), 6);
    assert.equal(got(s9ToInt), -42, 'slot9 toInt keeps the minus sign');
    assert.equal(got(s10Left), 'Hel');
    assert.equal(got(s11Lower), 'abcdef');
    assert.equal(got(s0Find), 1);
    assert.equal(got(s0Left), 'abcA');
    assert.equal(got(s1Lower), 'ÄÖÜxyz');
    assert.equal(got(s2Lower), 'mixed');
    assert.equal(got(s4Find), 2);
    assert.equal(got(s6Find), 5);
    assert.equal(got(s22Default), '');
    assert.equal(got(s22Value), 'slot22-value');
    assert.equal(got(sKLen), 7, 'K element str.len weights fullwidth 2 and astral 2+2');
    assert.equal(got(s28a), 0);
    assert.equal(got(s28b), 0);
    assert.equal(got(s27), 271);
    assert.equal(got(s29), 291);
    assert.equal(got(s25), 111);
    assert.equal(got(s25Oob), 0, 'root25 element at FLAG.CNT is out of bounds');
    assert.equal(got(s25Neg), 0);
    assert.equal(got(s30), 222);
    assert.equal(got(s30Oob), 0, 'root30 element at FLAG.CNT is out of bounds');
    assert.equal(got(s30Alias), 333, 'EXCALL f alias stores into story F bank');
    assert.equal(got(s30AliasRead), 333);
    assert.equal(got(s34), 'Root34');
    assert.equal(got(s34Oob), '', 'root34 strlist element at FLAG.CNT is empty');
    assert.equal(got(s34Left), 'Roo');
    assert.equal(got(s35), 'MZero');
    assert.equal(got(s35Oob), '', 'root35 strlist element at GLOBAL_FLAG.CNT is empty');
    assert.equal(got(sL0), 101);
    assert.equal(got(sL1), 202);
    assert.equal(got(sLOob), 0, 'L element at CALL_FLAG.CNT is out of bounds');
    assert.equal(got(sK1), 'KZero');
    assert.equal(got(sKOob), '', 'K element at CALL_FLAG.CNT is empty');

    assert.equal(player.galleryFlags.get(0), -42);
    assert.equal(player.galleryFlags.get(1), 6);
    const storedGallery = new Map(JSON.parse(store.get('w2-lane4-vm-router:gallery')));
    assert.equal(storedGallery.get(0), -42);
    assert.equal(storedGallery.get(1), 6);
    assert.equal(player.property([106, -1, 0]), 'CdE');
    assert.equal(player.property([106, -1, 1]), 'abcA');
    assert.deepEqual(effects, [['se', 'CdE']]);
    assert.equal(player.worldsByPage.get(38).length, 1);
    assert.equal(display.windowIndex, 1);

    // Real router/player commands consume the same VM-computed state.
    assert.equal(await cmd([45, 1], [got(s8Cnt)]), 0);
    assert.equal(audio.channelLevel('se'), 6);
    assert.deepEqual(await cmd([108], ['％Ａ']), [106, 0]);
    assert.deepEqual(await cmd([108], ['％Ｂ']), [106, 1]);

    // Second VM run declares slot 6/8/10 as 4-entry strlists for the declared
    // element property and element string-command paths.
    const strings2 = ['six-one', 'AbCdEf', 'OOB', 'slot10-two'];
    const at2 = (value) => {
      const index = strings2.indexOf(value);
      assert.notEqual(index, -1, `missing test string ${value}`);
      return index;
    };
    const b2 = lane5Builder();
    let nextSlot2 = 0;
    const slot2 = () => nextSlot2++;
    const forms2 = Array.from({length: 11}, (_, index) =>
      index === 6 || index === 8 || index === 10 ? 21 : 10,
    );
    b2.declSlots(forms2, {6: 4, 8: 4, 10: 4});

    // prop:83.2097152006.-1.* declared slot6 strlist element bounds.
    b2.assignStr([83, 2097152006, -1, 1], at2('six-one'));
    const s6Elem = slot2();
    b2.readInto(s6Elem, [83, 2097152006, -1, 1], 20);
    b2.assignStr([83, 2097152006, -1, 4], at2('OOB'));
    const s6Oob = slot2();
    b2.readInto(s6Oob, [83, 2097152006, -1, 4], 20);
    const s6Neg = slot2();
    b2.readInto(s6Neg, [83, 2097152006, -1, -1], 20);

    // cmd:83.2097152008.-1.*.3 declared slot8 strlist element str.mid(1,3).
    b2.assignStr([83, 2097152008, -1, 1], at2('AbCdEf'));
    const s8ElemMid = slot2();
    b2.execInto(
      s8ElemMid,
      [83, 2097152008, -1, 1, 3],
      [...lane4PushInt(1), ...lane4PushInt(3)],
      [10, 10],
      20,
    );

    // prop:83.2097152010.-1.* declared slot10 strlist element bounds.
    b2.assignStr([83, 2097152010, -1, 2], at2('slot10-two'));
    const s10Elem = slot2();
    b2.readInto(s10Elem, [83, 2097152010, -1, 2], 20);
    b2.assignStr([83, 2097152010, -1, 4], at2('OOB'));
    const s10Oob = slot2();
    b2.readInto(s10Oob, [83, 2097152010, -1, 4], 20);

    b2.copyProp([106, -1, 2], [25, -1, s8ElemMid], 20);
    lane6ArgFromProp(b2, [45, 5], [25, -1, s8ElemMid], 20);
    b2.code.push(0x16);

    const {vm: vm2} = lane5RunVm(player, b2.code, strings2);
    await vm2.run('main', 0);
    const got2 = (index) => vm2.globals.get(b2.out(index));

    assert.equal(got2(s6Elem), 'six-one');
    assert.equal(got2(s6Oob), '');
    assert.equal(got2(s6Neg), '');
    assert.equal(got2(s8ElemMid), 'bCd');
    assert.equal(got2(s10Elem), 'slot10-two');
    assert.equal(got2(s10Oob), '');
    assert.equal(player.property([106, -1, 2]), 'bCd');
    assert.deepEqual(effects, [
      ['se', 'CdE'],
      ['se', 'bCd'],
    ]);
    assert.deepEqual(await cmd([108], ['％Ｃ']), [106, 2]);
    assert.equal(new Map(JSON.parse(store.get('w2-lane4-vm-router:gallery'))).get(1), 6);
  });
});

test('cmd:103 wait_wipe key_wait_mode overrides the pending wipe skip state through real router/player/wipe-pipeline state (cmd:103)', async () => {
  const {player, cmd} = makeHarness();
  player.wipeKeyWaitMode = -1;
  player.options = new Map([['SKIP_WIPE_ANIME_ONOFF', true]]);

  // A background global.wipe(7) owned by the router tracks pendingWipe.
  for (const [mode, option, expectedSkip, expectedDuration] of [
    [0, true, false, 500],
    [1, false, true, 500],
  ]) {
    player.options.set('SKIP_WIPE_ANIME_ONOFF', option);
    let release;
    const pending = new Promise((resolve) => {
      release = resolve;
    });
    const wipeCalls = [];
    player.wipe = async (ms, spec, speedMode, range, startTime) => {
      wipeCalls.push({ms, speedMode, range, startTime});
      await pending;
    };
    assert.equal(await cmd([7], [450, 0], [1, 8]), 0);
    assert.ok(player.pendingWipe, 'background wipe is tracked as pendingWipe');
    assert.deepEqual(wipeCalls, [
      {
        ms: 450,
        speedMode: 0,
        range: {startOrder: 0, endOrder: 0, startLayer: -2147483648, endLayer: 2147483647},
        startTime: 0,
      },
    ]);

    const waiting = cmd([103], [mode], [0]);
    await Promise.resolve();
    assert.equal(player.wipeKeyWaitMode, mode);
    assert.equal(player.canSkipWipe(), expectedSkip, `wait_wipe mode ${mode}`);
    assert.equal(player.wipeDuration(500), expectedDuration);
    release();
    assert.equal(await waiting, 0);
    assert.equal(player.pendingWipe, undefined);
    assert.equal(player.wipeKeyWaitMode, -1, 'wait_wipe restores the previous mode');
  }
});
