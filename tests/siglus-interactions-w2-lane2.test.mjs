// Wave 2 Lane 2: multi-subsystem stateful interaction tests for SiglusEngine
// button-groups / frame-actions / mwnd / mwnd-commands / Gameexe keys.
//
// Every ledger path named below is executed through the real SiglusPlayer
// prototype dispatch (command/property) over production button-groups,
// frame-actions, mwnd-commands, mwnd parsing, object-properties/object-commands,
// and the real Gameexe/Scene.pck configuration parser. Display/audio edges are
// recording stubs because no DOM/browser audio exists under node --test; all
// state decisions under test are production engine code.
import assert from 'node:assert/strict';
import test from 'node:test';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {
  captureSiglusFrameActions,
  siglusFrameActionState,
  siglusIsFrameActionEnding,
  tickSiglusFrameActions,
} from '../dist/engines/siglus/frame-actions.js';
import {loadSiglusCgTable} from '../dist/engines/siglus/namae-cgtable.js';
import {parseChrkoeNotLookName} from '../dist/engines/siglus/mwnd.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {SiglusScenePack} from '../dist/formats/siglus/scene-pack.js';
import {xorCycle} from '../dist/formats/siglus/compression.js';
import {configXor} from '../dist/formats/siglus/tables.js';

if (!globalThis.localStorage) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
}

function makePlayer(configOverrides = {}) {
  const config = new Map([
    ['SCREEN_SIZE', '1920, 1080'],
    ['OBJECT.CNT', '64'],
    ['MWND.CNT', '2'],
    ['MWND.000.WAKU_NO', '0'],
    ['MWND.000.WINDOW_POS', '10, 20'],
    ['MWND.000.WINDOW_SIZE', '800, 200'],
    ['MWND.000.MOJI_CNT', '40, 5'],
    ['MWND.000.OPEN_ANIME_TYPE', '2'],
    ['MWND.000.OPEN_ANIME_TIME', '250'],
    ['MWND.000.CLOSE_ANIME_TYPE', '3'],
    ['MWND.000.CLOSE_ANIME_TIME', '300'],
    ['WAKU.000.WAKU_FILE', '"waku_default"'],
    ['WAKU.000.FILTER_FILE', '"filter_default"'],
    ['MWND.ORDER', '200'],
    ['SAVE.CNT', '10'],
    ['QUICK_SAVE.CNT', '5'],
    ['SE.000', '"se0.wav"'],
    ['SE.001', '"se1.wav"'],
    ['SE.002', '"se2.wav"'],
    ['CONFIG.NO_WIPE_ANIME.ONOFF', '0'],
    ['CONFIG.NO_MWND_ANIME.ONOFF', '0'],
    ['CONFIG.KOE_DONT_STOP.ONOFF', '0'],
    ...Object.entries(configOverrides),
  ]);
  const live = {hit: -1, pushed: -1};
  const calls = {
    color: [],
    textSize: [],
    closeMessage: 0,
    closeAnime: [],
    openMessage: [],
    frameFiles: [],
    filterFiles: [],
    buttonOffsets: [],
    buttonProps: [],
    synced: [],
    eventActive: [],
    eventEnd: [],
    pointerCalls: [],
    scenes: [],
    effects: [],
    audioStops: [],
    rangedRefresh: 0,
  };
  const buttonProps = new Map();
  let messageOpen = true;
  const display = {
    messageWindow: 0,
    config,
    width: 1920,
    height: 1080,
    stage: {style: {}},
    sceneCovered: false,
    presenterNow: () => 1000,
    buttonState: (group, pressed) => (pressed ? live.pushed : live.hit),
    syncObjectButtonGroups: (groups) => calls.synced.push([...groups]),
    clearSystemObjects: () => {},
    clearExcallQuakes: () => {},
    isMessageOpen: () => messageOpen,
    openMessage: (anime) => {
      calls.openMessage.push(anime);
      messageOpen = true;
      return Promise.resolve();
    },
    closeMessage: () => {
      calls.closeMessage++;
      messageOpen = false;
    },
    closeMessageWithAnimation: async (anime) => {
      calls.closeAnime.push(anime);
      calls.closeMessage++;
      messageOpen = false;
    },
    clearText: () => {},
    clearFace: () => {},
    setTextSize: (size) => calls.textSize.push(size),
    setMessageTextColor: (color, win) => calls.color.push([color, win]),
    refreshRangedEffects: () => {
      calls.rangedRefresh++;
    },
    setMessageFrameFile: async (win, file) => calls.frameFiles.push([win, file]),
    setMessageFilterFile: async (win, file) => calls.filterFiles.push([win, file]),
    messageButtonCount: () => 4,
    messageButtonPointerState: (win, button) => {
      calls.pointerCalls.push([win, button]);
      return 2;
    },
    messageButtonPositionEventActive: (win, button, axis) => {
      calls.eventActive.push([win, button, axis]);
      return 1;
    },
    endMessageButtonPositionEvent: (win, button, axis) =>
      calls.eventEnd.push([win, button, axis]),
    offsetMessageButton: (win, button, axis, value, timing, kind) =>
      calls.buttonOffsets.push([win, button, axis, value, timing, kind]),
    setMessageButtonProperty: (win, button, prop, value) => {
      const key = `${win}.${button}.${prop}`;
      if (value !== undefined) {
        const next = prop === 0 ? Number(Boolean(Number(value) | 0)) : Number(value) | 0;
        buttonProps.set(key, next);
        calls.buttonProps.push([win, button, prop, value, next]);
      }
      if (buttonProps.has(key)) return buttonProps.get(key);
      return prop === 0 ? 1 : 0;
    },
    resetMwndPenOffset: () => {},
    setMwndPenOffset: () => {},
    clearMwndLayerTupleFlag: () => {},
    setMwndLayerTuple: () => {},
    objectGraphic: async (name, pat) => ({
      name,
      width: 64,
      height: 48,
      pattern: pat,
      centerX: 0,
      centerY: 0,
    }),
    graphic: async (name) => ({
      name,
      width: 64,
      height: 48,
      centerX: 0,
      centerY: 0,
      cutCount: 1,
    }),
    graphicCutCount: async () => 1,
    numberGraphic: async () => ({name: 'num', width: 16, height: 16}),
    numberedLooseGraphic: async () => null,
    openMovie: async (name, loop) => ({
      name,
      loop: Boolean(loop),
      width: 1,
      height: 1,
      play() {},
      close() {},
    }),
    saveGans: () => [],
    saveMovieEffects: () => [],
    saveRectangleEffects: () => [],
    saveObjectMasks: () => [],
    saveQuakes: () => undefined,
    saveMessage: () => ({
      index: 0,
      frame: 0,
      open: messageOpen,
      hidden: false,
      name: '',
      text: [],
    }),
    captureThumbnail: async () => new Uint8Array([0]),
    setScreenEffect: () => {},
    setScreenEffects: () => {},
    setRangedEffects: () => {},
    setObjectMaskOffset: () => 0,
    getObjectMaskOffset: () => 0,
    setObjectMaskEvent: () => {},
    finishWipe: () => false,
    endEffect: () => {},
    clearQuakes: () => {},
    restoreQuakes: () => {},
    startQuake: () => 0,
    startZoomQuake: () => 0,
    quakeCheck: () => 0,
    quakeRemainingMs: () => 0,
    loadStageEffects: async () => {},
  };
  const audio = {
    stop: (channel, fade) => calls.audioStops.push([channel, fade]),
    effectStart: (channel, name) => calls.effects.push([channel, name]),
    bgmCheckpoint: () => undefined,
    pcmCheckpoint: () => [],
    channelLevel: () => 255,
    bgmName: () => '',
    bgmStart: () => {},
    setChannelLevel: () => {},
    setVoiceDuck: () => {},
  };
  const player = Object.create(SiglusPlayer.prototype);
  Object.assign(player, {
    root: {dataset: {}},
    game: {
      config,
      saveKey: 'w2-lane2-test',
      title: 'W2 Lane 2',
      pack: {
        commandNames: ['cb', 'update'],
        commandScenes: [0, 0, 0, 0],
        sceneNames: ['main', '_anim'],
        propertyNames: [],
        scene: (name) => ({commandNames: name === 'main' ? ['cb', 'update'] : []}),
      },
    },
    display,
    audio,
    controller: new AbortController(),
    objects: [new Map(), new Map()],
    systemObjects: new Map(),
    systemBackObjects: new Map(),
    messageObjects: new Map(),
    messageFaces: new Map(),
    messageButtonOffsets: new Map(),
    messageOpenAnimations: new Map(),
    messageCloseAnimations: new Map(),
    messageFilterFiles: new Map(),
    messageFrameFiles: new Map(),
    mwndWindowOverrides: new Map(),
    stageEffects: new Map(),
    maskEvents: new Map(),
    messageObjectsDirty: false,
    systemObjectsDirty: false,
    systemFrontObjectsDirty: false,
    excallAllocated: false,
    excallFlags: new Map(),
    excallFlagSize: undefined,
    excallJoypadModeOverride: -1,
    worldsByPage: new Map(),
    btnSelItemsByPage: new Map(),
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
    pendingButtonCalls: [],
    flushingButtonCalls: false,
    waitingForPage: false,
    decisionReady: undefined,
    frameActions: new Map(),
    frameActionCounters: new Map(),
    endingFrameActions: new Set(),
    tickingFrameActions: false,
    mainFrameActionDepth: undefined,
    systemCallDepth: 0,
    timeStopped: false,
    unhandledCommands: new Map(),
    unhandledProperties: new Map(),
    pageVoices: [],
    pendingText: false,
    skip: false,
    skipAllowed: true,
    skipUnreadOverride: false,
    readSkipEnabled: false,
    historyOpen: false,
    systemSkipDisabled: false,
    skipTriggerFired: false,
    scriptMessageAnimationsDisabled: false,
    scriptMwndOpenAnimeForce: false,
    scriptKoeDontStopOn: false,
    scriptKoeDontStopOff: false,
    scriptMsgBackDisabled: false,
    scriptHideMwndDisabled: false,
    options: new Map(),
    systemMenuEnabled: true,
    mwndBtnTouchEnabled: true,
    disabledMessageButtons: new Set(),
    autoEnabled: false,
    scriptAutoMode: false,
    backlog: [],
    savePoint: undefined,
    selectionSaves: [],
    lastKoeNo: -1,
    lastKoeChar: -1,
    syscomMenus: undefined,
    sceneCounters: new Map(),
    systemCounters: new Map(),
    readFlags: new Map(),
    pageReadFlags: [],
    pageAlreadyRead: false,
    lastSelectionMessage: '',
    pendingButtonActions: undefined,
    taggedButtonCalls: undefined,
    renderObjects: async () => {},
    nextInput: async () => 0,
    delay: async () => 0,
    waitAtPage: async () => {},
    playSystemSound: async (id) => calls.effects.push(['systemSound', id]),
    vm: {
      canSuspend: true,
      checkpoint: () => ({globals: [], frames: [], declaredListSizes: []}),
      currentPosition: () => ({scene: 'main', line: 1}),
      callScene: async (scene, command, params) => {
        calls.scenes.push({
          scene,
          command,
          params,
          ending: siglusIsFrameActionEnding(player, params[0]),
          counter: player.frameActionCounter(params[0], 1, []),
        });
      },
    },
  });
  for (const [name, value] of [
    ['skipping', false],
    ['skipUnread', false],
  ]) {
    Object.defineProperty(player, name, {value, writable: true, configurable: true});
  }
  return {player, calls, config, display, live};
}

const cmd = (player, path, args = [], named = []) =>
  player.command({path, args, named, scene: 'main', line: 1});
const prop = (player, path, value) => player.property(path, value);

function gameexeContainer(text) {
  const plain = Buffer.from(text, 'utf16le');
  const stream = [];
  for (let i = 0; i < plain.length; i += 8) stream.push(0xff, ...plain.subarray(i, i + 8));
  const lz = new Uint8Array(8 + stream.length);
  const view = new DataView(lz.buffer);
  view.setUint32(0, lz.length, true);
  view.setUint32(4, plain.length, true);
  lz.set(stream, 8);
  const container = new Uint8Array(8 + lz.length);
  container.set(lz, 8);
  xorCycle(container.subarray(8), configXor);
  return container;
}

function parseGameexe(text) {
  const header = new Uint8Array(92);
  new DataView(header.buffer).setUint32(0, 92, true);
  return new SiglusScenePack(header).configuration(gameexeContainer(text));
}

function cgTableBytes(rows) {
  const bytes = new Uint8Array(32 + rows.length * 36);
  const view = new DataView(bytes.buffer);
  const encoder = new TextEncoder();
  bytes.set(encoder.encode('CGTABLE'));
  view.setInt32(16, rows.length, true);
  for (const [index, [name, flag]] of rows.entries()) {
    bytes.set(encoder.encode(name), 32 + index * 36);
    view.setInt32(64 + index * 36, flag, true);
  }
  return bytes;
}

// --- Button groups (button-groups.ts via real Player command dispatch) ------
test('w2-lane2 button groups: blocking selects and group state across stage aliases (cmd:38.6.-1.*.0 cmd:38.6.-1.*.1 cmd:38.6.-1.*.10 cmd:65.-1.*.1.6.-1.*.1 cmd:65.0.-1.*.6.-1.*.1 cmd:65.1.6.-1.*.10 cmd:37.6.-1.*.2 cmd:65.-1.*.1.6.-1.*.2 cmd:38.6.-1.*.4 cmd:65.1.6.-1.*.4 cmd:38.6.-1.*.7 cmd:65.1.6.-1.*.7 cmd:65.-1.*.1.6.-1.*.7 cmd:65.1.6.-1.*.3 cmd:65.-1.*.1.6.-1.*.3 cmd:65.1.6.-1.*.5 cmd:65.-1.*.1.6.-1.*.5)', async () => {
  const {player, calls, live} = makePlayer();
  assert.equal(await cmd(player, [65, 4]), 0, 'EXCALL alloc');
  assert.equal(player.excallAllocated, true);

  // Front select .0 (blocking): decide while polling.
  player.nextInput = async () => {
    player.choose({id: 27, group: 2});
    if (!player.decisions.has(2)) throw new Error('group 2 was not active for decide');
    return 0;
  };
  assert.equal(await cmd(player, [38, 6, -1, 2, 0]), 27, 'front select returns decided id');
  assert.equal(player.activeGroups.has(2), false, 'select finally ends group');

  // Front cancel select .1 with explicit cancel SE: sticky hit becomes action.
  let observedCancelSe = null;
  let observedCancelFlag = null;
  live.hit = 31;
  player.nextInput = async () => {
    observedCancelSe = player.groupCancelSe.get(2) ?? null;
    observedCancelFlag = player.cancelGroups.has(2);
    player.choose({id: -1, group: 2}, true);
    if (!player.decisions.has(2)) throw new Error('group 2 was not active for cancel');
    return 0;
  };
  assert.equal(await cmd(player, [38, 6, -1, 2, 1], [9]), -1, 'front cancel select');
  assert.equal(observedCancelFlag, true, 'cancel select sets cancel flag');
  assert.equal(observedCancelSe, 9, 'cancel select stores explicit SE');
  assert.equal(await cmd(player, [38, 6, -1, 2, 15]), -1, 'cancel result -1 retained');
  assert.equal(await cmd(player, [38, 6, -1, 2, 16]), 31, 'cancel action is sticky hit');

  // Alias cmd:65.-1.*.1.6.-1.*.1 (indirect index 9 -> member 1) with no SE:
  // start_cancel must keep groupCancelSe unset (native default -1).
  let aliasObservedSe = 'unset';
  live.hit = 12;
  player.nextInput = async () => {
    aliasObservedSe = player.groupCancelSe.has(100002);
    aliasObservedSe = {has: aliasObservedSe, value: player.groupCancelSe.get(100002)};
    player.choose({id: -1, group: 100002}, true);
    if (!player.decisions.has(100002)) throw new Error('excall group was not active for cancel');
    return 0;
  };
  assert.equal(await cmd(player, [65, -1, 9, 1, 6, -1, 2, 1]), -1, 'indirect cancel select');
  assert.equal(aliasObservedSe.has, false, 'no-SE start_cancel leaves cancel SE unset');
  assert.equal(aliasObservedSe.value, undefined, 'default cancel SE is -1, not 0');
  assert.equal(player.cancelGroups.has(100002), false, 'cancel flag consumed by decide');
  assert.equal(await cmd(player, [65, 1, 6, -1, 2, 15]), -1, 'indirect cancel result');
  assert.equal(await cmd(player, [65, 1, 6, -1, 2, 16]), 12, 'indirect cancel sticky action');

  // Alias cmd:65.0.-1.*.6.-1.*.1 (member 0 -> member 2 receiver).
  live.hit = 7;
  player.nextInput = async () => {
    player.choose({id: -1, group: 100002}, true);
    if (!player.decisions.has(100002)) throw new Error('member0 group was not active');
    return 0;
  };
  assert.equal(await cmd(player, [65, 0, -1, 0, 6, -1, 2, 1], [4]), -1, 'member0 cancel select');
  assert.equal(await cmd(player, [65, 2, 6, -1, 2, 16]), 7, 'member2 cancel action');

  // Direct start_cancel .10 aliases set cancel flag and store explicit SE.
  assert.equal(await cmd(player, [65, 1, 6, -1, 5, 10], [3]), 0, '65.1...10 start_cancel');
  assert.equal(player.activeGroups.has(100005), true);
  assert.equal(player.cancelGroups.has(100005), true);
  assert.equal(player.groupCancelSe.get(100005), 3);
  assert.equal(await cmd(player, [38, 6, -1, 5, 10], [8]), 0, '38...10 start_cancel');
  assert.equal(player.activeGroups.has(5), true);
  assert.equal(player.cancelGroups.has(5), true);
  assert.equal(player.groupCancelSe.get(5), 8);

  // Back-page start .2 (37 alias) touches only the pending back map/props.
  player.groupProps.set('37.6.-1.2.14', 6);
  assert.equal(await cmd(player, [37, 6, -1, 2, 2]), 0, 'back page start');
  assert.equal(player.backButtonGroups.get(2), false, 'back start stages pending false');
  assert.equal(player.groupProps.has('37.6.-1.2.14'), false, 'back start clears cancel_priority');
  // EXCALL indirect start .2 (65.-1 alias) activates the offset group.
  assert.equal(await cmd(player, [65, -1, 9, 1, 6, -1, 2, 2]), 0, 'indirect excall start');
  assert.equal(player.activeGroups.has(100002), true, 'indirect start activates group');
  assert.equal(player.cancelGroups.has(100002), false, 'start clears cancel flag');
  assert.equal(await cmd(player, [65, 1, 6, -1, 2, 3]), -2, 'undecided getter -2');

  // Init .4 aliases clear group props and last results.
  assert.equal(await cmd(player, [38, 6, -1, 2, 8], [11]), undefined, 'front order set');
  assert.equal(await cmd(player, [38, 6, -1, 2, 2]), 0, 'front start for result');
  player.choose({id: 33, group: 2});
  assert.equal(await cmd(player, [38, 6, -1, 2, 15]), 1, 'decide result +1');
  assert.equal(await cmd(player, [38, 6, -1, 2, 4]), 0, 'front init .4');
  assert.equal(await cmd(player, [38, 6, -1, 2, 8]), 0, 'init resets front order prop');
  assert.equal(await cmd(player, [38, 6, -1, 2, 15]), 0, 'init clears front result');
  assert.equal(await cmd(player, [65, 1, 6, -1, 2, 8], [21]), undefined, 'excall order set');
  assert.equal(await cmd(player, [65, 1, 6, -1, 2, 4]), 0, 'excall init .4');
  assert.equal(await cmd(player, [65, 1, 6, -1, 2, 8]), 0, 'init resets excall order prop');

  // Pushed getter .7 aliases: sticky 0 is a real value.
  assert.equal(await cmd(player, [38, 6, -1, 2, 7]), -1, 'front pushed initial -1');
  live.pushed = 0;
  assert.equal(await cmd(player, [38, 6, -1, 2, 7]), 0, 'front pushed zero recorded');
  live.pushed = -1;
  assert.equal(await cmd(player, [38, 6, -1, 2, 7]), 0, 'front pushed zero sticks');
  live.pushed = 8;
  assert.equal(await cmd(player, [65, 1, 6, -1, 2, 7]), 8, '65.1...7 pushed live');
  live.pushed = -1;
  assert.equal(await cmd(player, [65, 1, 6, -1, 2, 7]), 8, '65.1...7 pushed sticky');
  live.pushed = 0;
  assert.equal(await cmd(player, [65, -1, 9, 1, 6, -1, 2, 7]), 0, 'indirect pushed zero');
  live.pushed = -1;
  assert.equal(await cmd(player, [65, -1, 9, 1, 6, -1, 2, 7]), 0, 'indirect pushed zero sticky');

  // Decided .3 and end .5 aliases.
  assert.equal(await cmd(player, [65, 1, 6, -1, 2, 2]), 0, 'restart excall group');
  player.choose({id: 12, group: 100002});
  assert.equal(await cmd(player, [65, 1, 6, -1, 2, 3]), 12, 'direct decided id');
  assert.equal(await cmd(player, [65, -1, 9, 1, 6, -1, 2, 3]), 12, 'indirect decided id');
  assert.equal(await cmd(player, [65, 1, 6, -1, 2, 15]), 1, 'decide result before end');
  assert.equal(await cmd(player, [65, 1, 6, -1, 2, 5]), 0, 'direct end .5');
  assert.equal(await cmd(player, [65, 1, 6, -1, 2, 3]), -2, 'end clears decision');
  assert.equal(await cmd(player, [65, 1, 6, -1, 2, 15]), 1, 'end retains last result');
  assert.equal(await cmd(player, [65, 1, 6, -1, 2, 16]), 12, 'end retains last action');
  assert.equal(await cmd(player, [65, 1, 6, -1, 2, 2]), 0, 'restart for indirect end');
  player.choose({id: 13, group: 100002});
  assert.equal(await cmd(player, [65, -1, 9, 1, 6, -1, 2, 5]), 0, 'indirect end .5');
  assert.equal(await cmd(player, [65, -1, 9, 1, 6, -1, 2, 3]), -2, 'indirect end clears decision');
  assert.equal(await cmd(player, [65, 1, 6, -1, 2, 15]), 1, 'indirect end keeps result');
  assert.equal(await cmd(player, [65, 1, 6, -1, 2, 16]), 13, 'indirect end keeps action');
  assert.ok(calls.synced.length > 0, 'display button-group sync observed');
});

// --- Frame actions (frame-actions.ts via real Player command/tick) ---------
test('w2-lane2 frame actions: channel counter ops and global start/end/start_real (cmd:53.-1.*.0.0 cmd:53.-1.*.0.4 cmd:53.-1.*.0.5 cmd:79.1 cmd:79.2 cmd:79.3)', async (t) => {
  let now = 10_000;
  t.mock.method(performance, 'now', () => now);
  const {player, calls} = makePlayer();

  // Channel 2 real-time frame action; route counter ops through 53.-1.*.0.*.
  assert.equal(await cmd(player, [53, -1, 2, 3], [500, 'cb', 7]), 0, 'channel 2 start_real');
  assert.equal(player.frameActions.get('53.-1.2').realTime, true);
  assert.equal(await cmd(player, [53, -1, 2, 0, 1]), 0, 'counter starts at 0');
  assert.equal(await cmd(player, [53, -1, 2, 0, 14]), 1, 'counter active');
  now = 10_100;
  assert.equal(await cmd(player, [53, -1, 2, 0, 0], [250]), 0, 'counter set (0.0)');
  assert.equal(await cmd(player, [53, -1, 2, 0, 1]), 250, 'set rebases elapsed to 250');
  now = 10_150;
  assert.equal(await cmd(player, [53, -1, 2, 0, 1]), 300, 'counter advances after set');
  assert.equal(await cmd(player, [53, -1, 2, 0, 4]), 0, 'counter stop (0.4)');
  assert.equal(await cmd(player, [53, -1, 2, 0, 14]), 0, 'stopped counter inactive');
  now = 10_650;
  assert.equal(await cmd(player, [53, -1, 2, 0, 1]), 300, 'stopped value frozen');
  assert.equal(await cmd(player, [53, -1, 2, 0, 5]), 0, 'counter resume (0.5)');
  assert.equal(await cmd(player, [53, -1, 2, 0, 14]), 1, 'resumed counter active');
  now = 10_750;
  assert.equal(await cmd(player, [53, -1, 2, 0, 1]), 400, 'resume continues from frozen value');
  // Reach endTime and expire through the real frame-action tick.
  now = 10_850;
  assert.equal(await cmd(player, [53, -1, 2, 0, 1]), 500, 'counter reaches endTime');
  await tickSiglusFrameActions(player);
  const endCall = calls.scenes.find((c) => c.command === 'cb');
  assert.ok(endCall, 'expired channel action ran its end callback');
  assert.equal(player.frameActions.has('53.-1.2'), false, 'expired action removed');
  assert.equal(player.frameActionCounters.has('53.-1.2'), false, 'expired counter removed');
  assert.equal(captureSiglusFrameActions(player, now), undefined, 'no frame actions left to save');

  // cmd:79.1 start + overwrite end; cmd:79.2 explicit end; cmd:79.3 start_real.
  const p79 = makePlayer();
  calls.scenes.length = 0;
  // Rebind p79 VM callScene to record p79 counters.
  p79.player.vm.callScene = async (scene, command, params) => {
    calls.scenes.push({
      scene,
      command,
      params,
      ending: 0,
      counter: p79.player.frameActionCounter(params[0], 1, []),
    });
  };
  now = 20_000;
  assert.equal(await cmd(p79.player, [79, 1], [300, 'update', 42]), 0, '79.1 start');
  assert.equal(p79.player.frameActions.get('79').realTime, false);
  assert.deepEqual(p79.player.frameActions.get('79').args, [42]);
  // Overwrite with 79.1: previous action end runs first, pinned at endTime 300.
  assert.equal(await cmd(p79.player, [79, 1], [400, 'update', 43]), 0, '79.1 overwrite');
  assert.equal(calls.scenes.length, 1, 'overwrite ran previous end callback');
  assert.equal(calls.scenes[0].command, 'update');
  assert.equal(calls.scenes[0].counter, 300, 'overwrite end pinned to old endTime');
  assert.deepEqual(p79.player.frameActions.get('79').args, [43]);
  // Explicit end 79.2 pins counter to endTime 400.
  assert.equal(await cmd(p79.player, [79, 2]), 0, '79.2 end');
  assert.equal(calls.scenes.length, 2, 'explicit end ran callback once');
  assert.equal(calls.scenes[1].counter, 400, 'end pinned counter to endTime');
  assert.equal(p79.player.frameActions.has('79'), false, 'end removed action');
  assert.equal(p79.player.frameActionCounters.has('79'), false, 'end removed counter');

  // cmd:79.3 start_real ticks under time_stop while non-real 79.1 freezes.
  p79.player.timeStopped = true;
  now = 20_000;
  calls.scenes.length = 0;
  assert.equal(await cmd(p79.player, [79, 1], [300, 'update', 50]), 0, 'non-real start');
  now = 20_100;
  await tickSiglusFrameActions(p79.player);
  assert.equal(calls.scenes.length, 0, 'non-real action freezes under time_stop');
  assert.equal(p79.player.frameActions.has('79'), true, 'frozen action retained');
  assert.equal(await cmd(p79.player, [79, 3], [500, 'update', 51]), 0, '79.3 start_real');
  assert.equal(p79.player.frameActions.get('79').realTime, true);
  assert.equal(calls.scenes.length, 1, 'overwrite 79.3 ran the replaced non-real end');
  calls.scenes.length = 0;
  await tickSiglusFrameActions(p79.player);
  assert.equal(calls.scenes.length, 1, 'only real-time action ticks under time_stop');
  assert.equal(calls.scenes[0].command, 'update');
  assert.deepEqual(calls.scenes[0].params, [[79], 51]);
  now = 20_600;
  await tickSiglusFrameActions(p79.player);
  assert.equal(p79.player.frameActions.has('79'), false, 'real-time action expired');
  assert.equal(calls.scenes.at(-1).counter, 500, 'expiry pinned counter to endTime');
});

// --- stage.mwnd commands + button/object receiver state --------------------
test('w2-lane2 stage.mwnd: close/animation/waku/button/object chain (cmd:38.3.-1.*.2 cmd:38.3.-1.*.32.-1.*.51.5 cmd:38.3.-1.*.32.-1.*.51.7 cmd:38.3.-1.*.34 cmd:38.3.-1.*.35 cmd:38.3.-1.*.39 cmd:38.3.-1.*.43 cmd:38.3.-1.*.44 cmd:38.3.-1.*.78 cmd:38.3.-1.*.30.-1.*.48 cmd:38.3.-1.*.32.-1.*.113.-1.*.0 cmd:38.3.-1.*.32.-1.*.124 cmd:38.3.-1.*.32.-1.*.63.2 cmd:38.3.-1.*.32.-1.*.64.7 prop:38.3.-1.*.32.-1.*.0 prop:38.3.-1.*.32.-1.*.1 prop:38.3.-1.*.32.-1.*.3 prop:38.3.-1.*.32.-1.*.63.-1.*)', async () => {
  const {player, calls, display} = makePlayer();
  // Animation defaults/overrides/inits.
  assert.equal(await cmd(player, [38, 3, -1, 0, 39]), 300, 'default close anime time');
  assert.equal(await cmd(player, [38, 3, -1, 0, 40]), 3, 'default close anime type');
  assert.equal(await cmd(player, [38, 3, -1, 0, 34], [420]), 0, 'set open anime time .34');
  assert.equal(await cmd(player, [38, 3, -1, 0, 47]), 420, 'open active time override');
  assert.equal(player.messageOpenAnimations.get(0).time, 420);
  assert.equal(await cmd(player, [38, 3, -1, 0, 35], [99]), 0, 'set close anime time .35');
  assert.equal(await cmd(player, [38, 3, -1, 0, 46]), 99, 'close active time override');
  assert.equal(player.messageCloseAnimations.get(0).time, 99);
  assert.equal(await cmd(player, [38, 3, -1, 0, 45], [7]), 0, 'set close anime type');
  assert.equal(await cmd(player, [38, 3, -1, 0, 38]), 7, 'close active type override');
  assert.equal(await cmd(player, [38, 3, -1, 0, 44]), 0, 'init close anime time .44');
  assert.equal(await cmd(player, [38, 3, -1, 0, 46]), 300, 'init time restores Gameexe default');
  assert.equal(await cmd(player, [38, 3, -1, 0, 38]), 7, 'type override survives time init');
  assert.equal(await cmd(player, [38, 3, -1, 0, 43]), 0, 'init close anime type .43');
  assert.equal(await cmd(player, [38, 3, -1, 0, 38]), 3, 'init type restores Gameexe default');
  assert.equal(player.messageCloseAnimations.has(0), false, 'empty close animation map entry dropped');

  // Waku file set/init chain.
  assert.equal(await cmd(player, [38, 3, -1, 0, 78], ['custom_waku']), 0, 'set waku file .78');
  assert.deepEqual(calls.frameFiles.at(-1), [0, 'custom_waku']);
  assert.equal(await cmd(player, [38, 3, -1, 0, 80]), 'custom_waku', 'waku file override reads back');
  assert.equal(await cmd(player, [38, 3, -1, 0, 79]), 0, 'init waku file');
  assert.equal(await cmd(player, [38, 3, -1, 0, 80]), 'waku_default', 'init restores WAKU default');

  // Close op2 clears faces/voices/pending and animates with the active tuple.
  player.messageFaces.set(0, new Map([[1, {...emptyDrawObject(), visible: true}]]));
  player.pageVoices = [{id: 1}];
  player.pendingText = true;
  assert.equal(await cmd(player, [38, 3, -1, 0, 2]), 0, 'close current mwnd .2');
  assert.equal(calls.closeMessage, 1, 'close animated/closed the display');
  assert.deepEqual(calls.closeAnime.at(-1), {type: 3, time: 300}, 'close animation tuple');
  assert.equal(player.messageFaces.has(0), false, 'close removes window faces');
  assert.deepEqual(player.pageVoices, [], 'close clears page voices');
  assert.equal(player.pendingText, false, 'close clears pending text');

  // Button receiver properties .0/.1/.3 route to display.
  assert.equal(prop(player, [38, 3, -1, 0, 32, -1, 2, 0]), 1, 'visible default');
  assert.equal(prop(player, [38, 3, -1, 0, 32, -1, 2, 0], 0), 0, 'visible hide .0');
  assert.equal(prop(player, [38, 3, -1, 0, 32, -1, 2, 0]), 0, 'visible reads back hide');
  assert.equal(prop(player, [38, 3, -1, 0, 32, -1, 2, 0], 5), 1, 'visible setne nonzero');
  assert.equal(prop(player, [38, 3, -1, 0, 32, -1, 2, 1], 7), 7, 'pattern .1 write');
  assert.equal(prop(player, [38, 3, -1, 0, 32, -1, 2, 1]), 7, 'pattern .1 read');
  assert.equal(prop(player, [38, 3, -1, 0, 32, -1, 2, 3], 33.9), 33, 'x .3 truncates');
  assert.equal(prop(player, [38, 3, -1, 0, 32, -1, 2, 3]), 33, 'x .3 read');

  // Pointer state, position event check/set/end, rep-list resize/element.
  assert.equal(await cmd(player, [38, 3, -1, 0, 32, -1, 2, 124]), 2, 'pointer state .124');
  assert.deepEqual(calls.pointerCalls.at(-1), [0, 2]);
  assert.equal(await cmd(player, [38, 3, -1, 0, 32, -1, 2, 51, 5]), 1, 'x event active .51.5');
  assert.deepEqual(calls.eventActive.at(-1), [0, 2, 'x']);
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 32, -1, 2, 51, 7], [12.9, 250.7, -50.8, 1.9]),
    0,
    'x event set .51.7',
  );
  assert.deepEqual(calls.buttonOffsets.at(-1), [
    0,
    2,
    'x',
    12,
    {
      duration: 250,
      delay: -50,
      easing: 'cubic-bezier(0.3333333333, 0, 0.6666666667, 0.3333333333)',
      fill: 'backwards',
    },
    undefined,
  ]);
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 32, -1, 2, 64, 7], [20, 80, 5, 0]),
    0,
    'y event set .64.7',
  );
  assert.equal(calls.buttonOffsets.at(-1)[2], 'y', '64 maps to y axis');
  assert.equal(calls.buttonOffsets.at(-1)[3], 20);
  assert.equal(await cmd(player, [38, 3, -1, 0, 32, -1, 2, 64, 3]), 0, 'y event end');
  assert.deepEqual(calls.eventEnd.at(-1), [0, 2, 'y']);

  assert.equal(await cmd(player, [38, 3, -1, 0, 32, -1, 2, 63, 2], [2]), 0, 'y_rep resize .63.2');
  assert.equal(player.messageButtonOffsets.get('0.2.63').length, 2, 'y_rep list length 2');
  assert.deepEqual(calls.buttonOffsets.at(-1), [0, 2, 'y', 0, undefined, 'rep']);
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 32, -1, 2, 113, -1, 1, 0], [7.9, 100.8, 5.2, 1.9]),
    0,
    'y_rep_eve set .113.-1.*.0',
  );
  assert.equal(player.messageButtonOffsets.get('0.2.63')[1], 7, 'y_rep slot written');
  assert.deepEqual(calls.buttonOffsets.at(-1), [
    0,
    2,
    'y',
    7,
    {
      duration: 100,
      delay: 5,
      easing: 'cubic-bezier(0.3333333333, 0, 0.6666666667, 0.3333333333)',
      fill: 'backwards',
    },
    'rep',
  ]);
  // Property prop:38.3.-1.*.32.-1.*.63.-1.* reads/writes y_rep slots.
  assert.equal(prop(player, [38, 3, -1, 0, 32, -1, 2, 63, -1, 1]), 7, 'y_rep element read');
  assert.equal(prop(player, [38, 3, -1, 0, 32, -1, 2, 63, -1, 1], 21.9), 21, 'y_rep element write');
  assert.equal(prop(player, [38, 3, -1, 0, 32, -1, 2, 63, -1, 1]), 21);
  assert.deepEqual(calls.buttonOffsets.at(-1), [0, 2, 'y', 21, undefined, 'rep']);
  assert.equal(prop(player, [38, 3, -1, 0, 32, -1, 2, 63, -1, 9]), 0, 'y_rep OOB read 0');

  // Message object op30 delegation: set_pos (48) updates the message object.
  player.messageObjects.set(0, new Map([[2, emptyDrawObject()]]));
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 30, -1, 2, 48], [33.9, -4.2, 7.8]),
    0,
    'message object set_pos via op30',
  );
  const obj = player.messageObjects.get(0).get(2);
  assert.deepEqual([obj.x, obj.y, obj.z], [33, -4, 7], 'set_pos int32 stores');
  assert.equal(player.messageObjectsDirty, true, 'message object mutation dirties display');
});

// --- Gameexe keys parsed through real configuration + runtime consumers -----
test('w2-lane2 Gameexe keys drive runtime: gameexe:CGTABLE_FILE gameexe:CHRKOE.NOT_LOOK_NAME_STR gameexe:CONFIG_SCENE', async () => {
  const config = parseGameexe(
    [
      '#CGTABLE_FILE="table.cgm"',
      '#CGTABLE_FLAG_CNT=100',
      '#CHRKOE.NOT_LOOK_NAME_STR="NoLookName"',
      '#CONFIG_SCENE="sys_config", 1',
      '#SYSCOMMENU.CONFIG=1, 1, "config"',
    ].join('\r\n') + '\r\n',
  );
  assert.equal(config.get('CGTABLE_FILE'), '"table.cgm"', 'Gameexe parses CGTABLE_FILE');
  assert.equal(
    config.get('CHRKOE.NOT_LOOK_NAME_STR'),
    '"NoLookName"',
    'Gameexe parses CHRKOE.NOT_LOOK_NAME_STR',
  );
  assert.equal(config.has('CONFIG_SCENE'), true, 'Gameexe parses CONFIG_SCENE');

  // CGTABLE_FILE runtime consumer loads rows from dat/table.cgm into CG maps.
  const cgBytes = cgTableBytes([
    ['CG_A', 10],
    ['CG_B', 20],
  ]);
  const cgState = {
    game: {
      config,
      saveKey: 'w2-lane2-cg',
      files: new Map([
        [
          'dat/table.cgm',
          {
            size: cgBytes.length,
            read: async () => cgBytes,
          },
        ],
      ]),
    },
    cgTable: new Map(),
    cgNameByFlag: new Map(),
    cgFlags: new Map(),
    cgTableLoaded: false,
    cgTableDisabled: false,
    namaeValues: new Map(),
  };
  await loadSiglusCgTable(cgState);
  assert.equal(cgState.cgTable.get('cg_a'), 10, 'CGTABLE_FILE table row A loaded');
  assert.equal(cgState.cgNameByFlag.get(20), 'CG_B', 'CGTABLE_FILE flag->name loaded');

  // CHRKOE.NOT_LOOK_NAME_STR runtime parser: configured value and default.
  assert.equal(parseChrkoeNotLookName(config), 'NoLookName');
  assert.equal(parseChrkoeNotLookName(new Map()), '？？？', 'missing key defaults to ？？？');

  // CONFIG_SCENE gates the frame-action config button (menu flag enabled).
  const frameState = {
    game: {config},
    mwndBtnTouchEnabled: true,
    disabledMessageButtons: new Set(),
    readSkipEnabled: false,
    autoEnabled: false,
    lastKoeNo: -1,
    backlog: [],
    selectionSaves: [],
    quickSaves: new Map(),
    syscomMenus: undefined,
    options: new Map(),
    scriptMsgBackDisabled: false,
    scriptHideMwndDisabled: false,
    scriptMessageAnimationsDisabled: false,
  };
  const configButton = {id: 1, type: 'config'};
  assert.equal(siglusFrameActionState(frameState, configButton, false), 'enabled');
  const missingConfig = new Map([...config].filter(([key]) => key !== 'CONFIG_SCENE'));
  assert.equal(
    siglusFrameActionState({...frameState, game: {config: missingConfig}}, configButton, false),
    'disabled',
    'missing CONFIG_SCENE disables the config button',
  );
});
