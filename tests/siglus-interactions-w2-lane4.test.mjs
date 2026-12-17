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
import {SiglusVm} from '../dist/engines/siglus/vm.js';
import {SiglusScenePack} from '../dist/formats/siglus/scene-pack.js';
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
