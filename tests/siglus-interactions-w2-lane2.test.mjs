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
import {SiglusAudio} from '../dist/engines/siglus/audio.js';
import {
  joypadDirectionState,
  joypadModeActive,
  joypadShortcut,
  mouseCursorHidden,
} from '../dist/engines/siglus/cursor-shortcuts.js';
import {siglusSelectMessageWindow, siglusPrepareFrameActions} from '../dist/engines/siglus/display-message-flow.js';
import {
  siglusFinishSelectionButtons,
  siglusHistoryLayout,
  siglusShowHistory,
  siglusShowSelectionButtons,
} from '../dist/engines/siglus/display-ui.js';
import {loadSiglusCgTable, loadSiglusDatabase} from '../dist/engines/siglus/namae-cgtable.js';
import {
  parseButtonActionStates,
  computeWakuButtonOrigin,
  parseChrkoeNotLookName,
  parseDefaultMwndNo,
  parseDefaultSelMwndNo,
  parseLayerOrders,
  parseMwndAnimation,
  parseMwndColors,
  parseMwndLayout,
  parseNoSaveObjectIds,
  parseObjectFlags,
  parseSpaceHideObjectIds,
  parseWakuConfig,
  listConfiguredWakuIndices,
} from '../dist/engines/siglus/mwnd.js';
import {
  siglusOverflowSlideAllowed,
  siglusPaintMessageFilter,
  siglusUpdateWaitIcon,
} from '../dist/engines/siglus/display-mwnd.js';
import {SiglusDisplay} from '../dist/engines/siglus/display.js';
import {siglusDrawObjects} from '../dist/engines/siglus/display-compositor.js';
import {siglusCaptureThumbnail} from '../dist/engines/siglus/display-graphics.js';
import {siglusDisplayPrepareToneCurves} from '../dist/engines/siglus/display-message-text.js';
import {siglusObjectPersisted} from '../dist/engines/siglus/save-slots.js';
import {siglusPageInput} from '../dist/engines/siglus/scene-runner.js';
import {siglusRunSelbtn} from '../dist/engines/siglus/mwnd-commands.js';
import {
  siglusDisplayHasSeparateSpeaker,
  siglusDisplayName,
  siglusDisplayPrepare,
  siglusDisplayPrepareWakuLayers,
  siglusDisplayUpdateSpeakerVisibility,
} from '../dist/engines/siglus/display-message-text.js';
import {layoutSelbtnItems, readSelbtnTemplate} from '../dist/engines/siglus/selbtn.js';
import {siglusOpenHistory} from '../dist/engines/siglus/player-bootstrap.js';
import {siglusSyscomCommand} from '../dist/engines/siglus/syscom-commands.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {SiglusScenePack} from '../dist/formats/siglus/scene-pack.js';
import {xorCycle} from '../dist/formats/siglus/compression.js';
import {configXor, dbsMask} from '../dist/formats/siglus/tables.js';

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
    editBox: (idx, op) => (op === 3 ? `box-${idx}` : 1),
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

// --- Shared interaction harness helpers for extended Gameexe subsystems ----

function syntheticDbsBytes() {
  const str0 = Buffer.from('Alpha\0', 'utf16le');
  const rowIdsOff = 28;
  const colHdrOff = rowIdsOff + 4;
  const dataOff = colHdrOff + 16;
  const strOff = dataOff + 8;
  const rawBodyLen = strOff + str0.length;
  const bodyLen = Math.ceil(rawBodyLen / 4) * 4;
  const body = new Uint8Array(bodyLen);
  const bv = new DataView(body.buffer);
  bv.setUint32(4, 1, true);
  bv.setUint32(8, 2, true);
  bv.setUint32(12, rowIdsOff, true);
  bv.setUint32(16, colHdrOff, true);
  bv.setUint32(20, dataOff, true);
  bv.setUint32(24, strOff, true);
  bv.setInt32(rowIdsOff, 10, true);
  bv.setInt32(colHdrOff, 1, true);
  bv.setUint32(colHdrOff + 4, 'V'.charCodeAt(0), true);
  bv.setInt32(colHdrOff + 8, 2, true);
  bv.setUint32(colHdrOff + 12, 'S'.charCodeAt(0), true);
  bv.setInt32(dataOff, 111, true);
  bv.setUint32(dataOff + 4, 0, true);
  body.set(str0, strOff);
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
  for (let i = 0; i + 4 <= outer.length; i += 4)
    ov.setUint32(i, (ov.getUint32(i, true) ^ 0x89f4622d) >>> 0, true);
  const fileBuf = new Uint8Array(4 + outer.length);
  new DataView(fileBuf.buffer).setUint32(0, 1, true);
  fileBuf.set(outer, 4);
  return fileBuf;
}

class FakeW2El {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.style = {};
    this.dataset = {};
    this.attrs = {};
    this.children = [];
    this.listeners = new Map();
    this.removed = false;
    this.textContent = '';
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.clientHeight = 100;
    this.hidden = false;
    this.inert = false;
    this.isConnected = true;
    this.tabIndex = -1;
    this.width = 10;
    this.height = 20;
    this.disabled = false;
    this.type = '';
    this.value = '';
    this.offsetLeft = 0;
    this.offsetTop = 0;
    this.animations = [];
  }
  append(...nodes) {
    for (const node of nodes) this.children.push(node);
  }
  remove() {
    this.removed = true;
    this.isConnected = false;
  }
  replaceChildren(...nodes) {
    this.children = [...nodes];
  }
  setAttribute(key, value) {
    this.attrs[key] = value;
  }
  getAttribute(key) {
    return this.attrs[key];
  }
  addEventListener(name, fn) {
    this.listeners.set(name, fn);
  }
  removeEventListener(name) {
    this.listeners.delete(name);
  }
  getContext() {
    return {
      clearRect() {},
      drawImage() {},
      measureText(text) {
        return {width: String(text).length * 8, alphabeticBaseline: 0};
      },
      save() {},
      restore() {},
      fillRect() {},
    };
  }
  get firstElementChild() {
    return this.children[0] ?? null;
  }
  querySelectorAll(selector) {
    const out = [];
    const visit = (node) => {
      for (const child of node.children ?? []) {
        if (selector === 'button' ? child?.tagName === 'BUTTON' : true) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }
  animate(keyframes, options = {}) {
    const record = {
      keyframes,
      options,
      playState: 'running',
      cancelled: false,
    };
    record.finished = Promise.resolve();
    record.cancel = () => {
      record.cancelled = true;
      record.playState = 'idle';
    };
    this.animations.push(record);
    return record;
  }
  scrollIntoView() {}
  scrollBy() {}
  focus() {}
  closest() {
    return null;
  }
  getBoundingClientRect() {
    return {top: 0, height: 100, left: 0, width: 100};
  }
  setPointerCapture() {}
  hasPointerCapture() {
    return false;
  }
}

function fakeW2Canvas(drawn) {
  const el = new FakeW2El('canvas');
  el.getContext = () => ({
    clearRect() {},
    drawImage(image) {
      if (drawn) drawn.push(image?.cut);
    },
    measureText(text) {
      return {width: String(text).length * 8, alphabeticBaseline: 0};
    },
    save() {},
    restore() {},
  });
  return el;
}

function installFakeW2Document(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: (tag) => (tag === 'canvas' ? fakeW2Canvas() : new FakeW2El(tag)),
      createTextNode: (text) => ({data: text, nodeType: 3, parent: null}),
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
}

function collectW2Buttons(el, out = []) {
  for (const child of el.children ?? []) {
    if (child?.tagName === 'BUTTON') out.push(child);
    collectW2Buttons(child, out);
  }
  return out;
}

function makeSyscomState(config, extra = {}) {
  const calls = {scenes: [], sound: []};
  const state = {
    game: {
      config,
      saveKey: 'w2-lane2-syscom',
      pack: {sceneNames: ['main'], commandNames: []},
      files: new Map(),
    },
    options: new Map(),
    audio: {
      level: () => 255,
      setLevel: (kind, level) => calls.sound.push([kind, level]),
      enabled: () => true,
      setEnabled: () => {},
    },
    display: {stage: {style: {}, focus() {}}, setMessageFilter() {}},
    async callSystemScene(key) {
      calls.scenes.push(key);
    },
    persistOptions() {},
    ...extra,
  };
  return {state, calls};
}

function makeRealAudio(t, config) {
  const document = new EventTarget();
  let context;
  class Context extends EventTarget {
    currentTime = 0;
    destination = {};
    sampleRate = 48000;
    state = 'running';
    constructor() {
      super();
      context = this;
    }
    createBuffer(channels, length, sampleRate) {
      return {
        duration: length / sampleRate,
        length,
        numberOfChannels: channels,
        sampleRate,
        getChannelData: () => new Float32Array(length),
      };
    }
    createGain() {
      return {
        connect() {},
        disconnect() {},
        gain: {
          value: 1,
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          cancelScheduledValues() {},
          cancelAndHoldAtTime() {},
        },
      };
    }
    async close() {}
  }
  const previous = {};
  for (const [name, value] of Object.entries({AudioContext: Context, document})) {
    previous[name] = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {value, configurable: true});
  }
  t.after(() => {
    for (const [name, desc] of Object.entries(previous)) {
      if (desc) Object.defineProperty(globalThis, name, desc);
      else delete globalThis[name];
    }
  });
  const audio = new SiglusAudio(
    new Map(),
    new Map(config),
    {ownerDocument: document, dataset: {}},
    '',
  );
  t.after(() => audio.dispose());
  void context;
  return audio;
}

function bareW2MessageState(config) {
  return {
    config,
    files: new Map(),
    signal: new AbortController().signal,
    width: 1920,
    height: 1080,
    message: new FakeW2El('div'),
    text: new FakeW2El('div'),
    speaker: new FakeW2El('div'),
    nativeText: fakeW2Canvas(),
    stage: new FakeW2El('div'),
    root: new FakeW2El('div'),
    windowIndex: 0,
    defaultTextSize: 38,
    messageTextSize: 38,
    textMetrics: {
      x: 0,
      y: 0,
      width: 400,
      rows: 2,
      spacing: 0,
      lineSpace: 4,
      rubySize: 13,
      rubySpace: 2,
    },
    speakerMetrics: {x: 0, y: 0, align: 0, spacing: 0, size: 20},
    currentText: [],
    ruby: '',
    messageTextColors: new Map(),
    wakuAssets: new Map(),
    applyMessageFrame() {},
    mountNameplate() {},
    updateSpeakerVisibility() {},
    positionMessageButtons() {},
    setTextSize() {},
    paintMessageText() {},
    tableColor: () => undefined,
  };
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

// --- Wave 2 slice 2: Gameexe keys through real parser + runtime modules -----
test('w2-lane2 syscom Gameexe config: gameexe:CONFIG.GLOBAL_EXTRA_MODE.NNN.MODE gameexe:CONFIG.MOUSE_CURSOR_HIDE_ONOFF gameexe:CONFIG.OBJECT_DISP.NNN.ONOFF gameexe:CONFIG.PLAY_SILENT_SOUND.ONOFF gameexe:LOAD_SCENE', async () => {
  const config = parseGameexe(
    [
      '#CONFIG.GLOBAL_EXTRA_MODE.001.MODE=4',
      '#CONFIG.MOUSE_CURSOR_HIDE_ONOFF=1',
      '#CONFIG.OBJECT_DISP.002.ONOFF=1',
      '#CONFIG.PLAY_SILENT_SOUND.ONOFF=1',
      '#LOAD_SCENE="load_scene_script", 1',
      '#SAVE_SCENE="save_scene_script", 1',
      '#CANCEL_SCENE="cancel_scene_script", 0',
      '#CONFIG_SCENE="config_scene_script", 0',
    ].join('\r\n') + '\r\n',
  );
  assert.equal(config.get('CONFIG.GLOBAL_EXTRA_MODE.001.MODE'), '4');
  const {state, calls} = makeSyscomState(config);
  const sys = (member, ...args) =>
    siglusSyscomCommand(state, member, {path: [63, member], args, named: []});

  // GLOBAL_EXTRA_MODE: configured default, runtime override, reset, OOB.
  assert.equal(
    await sys(166, 1),
    4,
    'gameexe:CONFIG.GLOBAL_EXTRA_MODE.NNN.MODE default reaches syscom 166',
  );
  assert.equal(await sys(166, 0), 0, 'absent GLOBAL_EXTRA_MODE slot defaults to 0');
  assert.equal(await sys(166, 9), 0, 'OOB GLOBAL_EXTRA_MODE slot returns 0');
  assert.equal(await sys(164, 1, 7), 0, 'runtime GLOBAL_EXTRA_MODE set 164.1');
  assert.equal(await sys(166, 1), 7, 'runtime GLOBAL_EXTRA_MODE override wins');
  assert.equal(await sys(165, 1), 0, 'runtime GLOBAL_EXTRA_MODE reset 165.1');
  assert.equal(await sys(166, 1), 4, 'reset restores Gameexe GLOBAL_EXTRA_MODE default');

  // OBJECT_DISP: configured default, override, reset, OOB.
  assert.equal(
    await sys(191, 2),
    1,
    'gameexe:CONFIG.OBJECT_DISP.NNN.ONOFF default reaches syscom 191',
  );
  assert.equal(await sys(191, 0), 0, 'absent OBJECT_DISP slot defaults to 0');
  assert.equal(await sys(191, 9), 0, 'OOB OBJECT_DISP slot returns 0');
  assert.equal(await sys(189, 2, 0), 0, 'runtime OBJECT_DISP clear 189.2');
  assert.equal(await sys(191, 2), 0, 'runtime OBJECT_DISP override wins');
  assert.equal(await sys(190, 2), 0, 'runtime OBJECT_DISP reset 190.2');
  assert.equal(await sys(191, 2), 1, 'reset restores Gameexe OBJECT_DISP default');

  // MOUSE_CURSOR_HIDE_ONOFF: syscom override/reset + real cursor update tail.
  assert.equal(
    await sys(313),
    1,
    'gameexe:CONFIG.MOUSE_CURSOR_HIDE_ONOFF default reaches syscom 313',
  );
  assert.equal(await sys(311, 0), 0, 'runtime MOUSE_CURSOR_HIDE_ONOFF clear 311');
  assert.equal(await sys(313), 0, 'runtime MOUSE_CURSOR_HIDE_ONOFF override wins');
  assert.equal(await sys(312), 0, 'runtime MOUSE_CURSOR_HIDE_ONOFF reset 312');
  assert.equal(await sys(313), 1, 'reset restores Gameexe MOUSE_CURSOR_HIDE_ONOFF');
  const hideState = {
    game: {config},
    mouseCursorHideTime: 1000,
    mouseCursorLastMoveAt: 0,
  };
  assert.equal(
    mouseCursorHidden(hideState, 1000),
    true,
    'gameexe:CONFIG.MOUSE_CURSOR_HIDE_ONOFF=1 enables timed cursor hide',
  );
  const hideOff = parseGameexe('#CONFIG.MOUSE_CURSOR_HIDE_ONOFF=0\r\n');
  assert.equal(
    mouseCursorHidden({...hideState, game: {config: hideOff}}, 99999),
    false,
    'CONFIG.MOUSE_CURSOR_HIDE_ONOFF=0 keeps the cursor visible',
  );
  assert.equal(
    mouseCursorHidden({...hideState, systemCallActive: true}, 99999),
    false,
    'EXCALL skips cursor hiding even when MOUSE_CURSOR_HIDE_ONOFF=1',
  );

  // PLAY_SILENT_SOUND runtime byte: Gameexe byte not consumed, 250 set, 257 reset.
  assert.equal(
    await sys(243),
    0,
    'gameexe:CONFIG.PLAY_SILENT_SOUND.ONOFF is not the runtime PLAY_SILENT byte',
  );
  assert.equal(await sys(250, 5), 0, '250 sets runtime PLAY_SILENT byte');
  assert.equal(await sys(243), 1, 'runtime PLAY_SILENT byte reads back nonzero');
  assert.equal(await sys(250, 0), 0, '250 clears runtime PLAY_SILENT byte');
  assert.equal(await sys(243), 0);
  assert.equal(await sys(250, -1), 0, '250 treats negative argument as setne nonzero');
  assert.equal(await sys(243), 1);
  assert.equal(await sys(257), 0, '257 resets runtime PLAY_SILENT byte to 0');
  assert.equal(await sys(243), 0);

  // LOAD_SCENE: member 2 dispatches the configured LOAD_SCENE system scene.
  assert.equal(await sys(2), 0, 'member 2 handled');
  assert.deepEqual(calls.scenes, ['LOAD_SCENE'], 'gameexe:LOAD_SCENE drives scene dispatch');
  assert.equal(await sys(3), 0, 'member 3 handled');
  assert.deepEqual(calls.scenes, ['LOAD_SCENE', 'CONFIG_SCENE']);
});

test('w2-lane2 audio volume Gameexe keys: gameexe:CONFIG.VOLUME.ALL gameexe:CONFIG.VOLUME.BGM gameexe:CONFIG.VOLUME.KOE gameexe:CONFIG.VOLUME.PCM gameexe:CONFIG.VOLUME.SE gameexe:CONFIG.VOLUME.MOV', async (t) => {
  const config = parseGameexe(
    [
      '#CONFIG.VOLUME.ALL=210',
      '#CONFIG.VOLUME.BGM=190',
      '#CONFIG.VOLUME.KOE=180',
      '#CONFIG.VOLUME.PCM=170',
      '#CONFIG.VOLUME.SE=160',
      '#CONFIG.VOLUME.MOV=150',
    ].join('\r\n') + '\r\n',
  );
  const audio = makeRealAudio(t, config);
  assert.equal(audio.level('ALL'), 210, 'gameexe:CONFIG.VOLUME.ALL seeds audio.level');
  assert.equal(audio.level('BGM'), 190, 'gameexe:CONFIG.VOLUME.BGM seeds audio.level');
  assert.equal(audio.level('KOE'), 180, 'gameexe:CONFIG.VOLUME.KOE seeds audio.level');
  assert.equal(audio.level('PCM'), 170, 'gameexe:CONFIG.VOLUME.PCM seeds audio.level');
  assert.equal(audio.level('SE'), 160, 'gameexe:CONFIG.VOLUME.SE seeds audio.level');
  assert.equal(audio.level('MOV'), 150, 'gameexe:CONFIG.VOLUME.MOV seeds audio.level');

  const {state} = makeSyscomState(config, {audio});
  const sys = (member, ...args) =>
    siglusSyscomCommand(state, member, {path: [63, member], args, named: []});
  for (const [kind, set, reset, get, expected] of [
    ['ALL', 39, 40, 41, 210],
    ['BGM', 21, 24, 25, 190],
    ['KOE', 26, 27, 28, 180],
    ['PCM', 29, 30, 31, 170],
    ['SE', 32, 33, 34, 160],
    ['MOV', 263, 264, 265, 150],
  ]) {
    assert.equal(
      await sys(get),
      expected,
      `syscom ${get} reads gameexe:CONFIG.VOLUME.${kind}`,
    );
    assert.equal(await sys(set, 77), 0, `syscom ${set} sets ${kind}`);
    assert.equal(await sys(get), 77, `syscom ${get} reflects runtime ${kind} override`);
    assert.equal(await sys(reset), 0, `syscom ${reset} resets ${kind}`);
    assert.equal(
      await sys(get),
      expected,
      `syscom ${get} restores gameexe:CONFIG.VOLUME.${kind}`,
    );
  }
});

test('w2-lane2 editbox and database Gameexe keys: gameexe:EDITBOX.CNT gameexe:DATABASE.NNN', async () => {
  const dbBytes = syntheticDbsBytes();
  const config = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#DATABASE.CNT=1',
      '#DATABASE.000="testdb"',
      '#EDITBOX.CNT=2',
    ].join('\r\n') + '\r\n',
  );
  const dbState = {
    game: {
      saveKey: 'w2-lane2-db',
      config,
      files: new Map([
        ['dat/testdb.dbs', {size: dbBytes.length, read: async () => dbBytes}],
      ]),
    },
    databases: new Map(),
    cgTable: new Map(),
    cgNameByFlag: new Map(),
    cgFlags: new Map(),
    cgTableLoaded: false,
    cgTableDisabled: false,
    namaeValues: new Map(),
  };
  const db = await loadSiglusDatabase(dbState, 0);
  assert.ok(db, 'gameexe:DATABASE.NNN loadSiglusDatabase resolves configured slot');
  assert.equal(db.getNum(10, 1), 111, 'DATABASE.000 .dbs row numeric value');
  assert.equal(db.getStr(10, 2), 'Alpha', 'DATABASE.000 .dbs row string value');
  assert.equal(await loadSiglusDatabase(dbState, 1), undefined, 'missing DATABASE slot is empty');

  const {player} = makePlayer(Object.fromEntries(config));
  assert.equal(await cmd(player, [97, -1, 1, 3]), 'box-1', 'EDITBOX.CNT=2 allows index 1');
  assert.equal(await cmd(player, [97, -1, 2, 3]), '', 'EDITBOX.CNT=2 rejects OOB index 2');
  assert.equal(await cmd(player, [97, -1, 0, 4]), 1, 'EDITBOX.CNT=2 allows index 0');
  assert.equal(await cmd(player, [97, -1, 4, 4]), 0, 'EDITBOX.CNT=2 rejects OOB index 4');
  const invalid = parseGameexe('#EDITBOX.CNT=999\r\n');
  const invalidPlayer = makePlayer(Object.fromEntries(invalid)).player;
  assert.equal(
    await cmd(invalidPlayer, [97, -1, 3, 3]),
    'box-3',
    'out-of-range EDITBOX.CNT retains preset 4 (index 3 valid)',
  );
  assert.equal(
    await cmd(invalidPlayer, [97, -1, 4, 3]),
    '',
    'out-of-range EDITBOX.CNT retains preset 4 (index 4 OOB)',
  );
  const defaultPlayer = makePlayer(Object.fromEntries(parseGameexe('\r\n'))).player;
  assert.equal(
    await cmd(defaultPlayer, [97, -1, 3, 3]),
    'box-3',
    'absent EDITBOX.CNT defaults to 4',
  );
});

test('w2-lane2 layer orders and joypad Gameexe keys: gameexe:EXCALL.ORDER gameexe:JOYPAD.ALLOW_JOYPAD_MODE gameexe:JOYPAD.DPAD_CONTROL_MODE gameexe:JOYPAD.LEFT_STICK_CONTROL_MODE', () => {
  const config = parseGameexe(
    [
      '#EXCALL.ORDER=120',
      '#JOYPAD.ALLOW_JOYPAD_MODE=1',
      '#JOYPAD.DPAD_CONTROL_MODE=1',
      '#JOYPAD.LEFT_STICK_CONTROL_MODE=2',
      '#JOYPAD.MSGBK_DPAD_CONTROL_MODE=2',
    ].join('\r\n') + '\r\n',
  );
  assert.equal(
    parseLayerOrders(config).excallOrder,
    120,
    'gameexe:EXCALL.ORDER reaches parseLayerOrders',
  );
  assert.equal(parseLayerOrders(new Map()).excallOrder, 100, 'EXCALL.ORDER default 100');

  const dpadJoypad = {
    active: true,
    state: (index, command) => (index === 1 && command === 1 ? 1 : 0),
    consumeHold: () => 0,
    stateDirection: (code, command) => (code === 1 && command === 1 ? 1 : 0),
  };
  const allowOnly = parseGameexe('#JOYPAD.ALLOW_JOYPAD_MODE=1\r\n');
  assert.equal(
    joypadModeActive({game: {config: allowOnly}, joypad: dpadJoypad}),
    true,
    'gameexe:JOYPAD.ALLOW_JOYPAD_MODE=1 enables story joypad mode',
  );
  const denyOnly = parseGameexe('#JOYPAD.ALLOW_JOYPAD_MODE=0\r\n');
  assert.equal(
    joypadModeActive({game: {config: denyOnly}, joypad: dpadJoypad}),
    false,
    'JOYPAD.ALLOW_JOYPAD_MODE=0 disables joypad mode',
  );
  const prefixOnly = parseGameexe('#JOYPAD.ALLOW_JOYPAD_MODE=0abc\r\n');
  assert.equal(
    joypadModeActive({game: {config: prefixOnly}, joypad: dpadJoypad}),
    false,
    'JOYPAD.ALLOW_JOYPAD_MODE digit-prefix 0abc is disabled',
  );
  assert.equal(
    joypadDirectionState({game: {config}, joypad: dpadJoypad}, 1, 1),
    1,
    'gameexe:JOYPAD.DPAD_CONTROL_MODE=1 enables d-pad direction state',
  );
  assert.equal(
    joypadDirectionState(
      {game: {config}, joypad: dpadJoypad, historyOpen: true},
      1,
      1,
    ),
    0,
    'history JOYPAD.MSGBK_DPAD_CONTROL_MODE=2 disables the d-pad',
  );

  const stickConfig = parseGameexe(
    [
      '#JOYPAD.ALLOW_JOYPAD_MODE=1',
      '#JOYPAD.DPAD_CONTROL_MODE=2',
      '#JOYPAD.LEFT_STICK_CONTROL_MODE=1',
    ].join('\r\n') + '\r\n',
  );
  const stickJoypad = {
    active: true,
    state: (index, command) => (index === 16 && command === 1 ? 1 : 0),
    consumeHold: () => 0,
  };
  assert.equal(
    joypadDirectionState({game: {config: stickConfig}, joypad: stickJoypad}, 0, 1),
    1,
    'gameexe:JOYPAD.LEFT_STICK_CONTROL_MODE=1 enables left-stick direction state',
  );
});

test('w2-lane2 message layout Gameexe keys: gameexe:MWND.NNN.NAME_DISP_MODE gameexe:MWND.NNN.RUBY_SPACE', (t) => {
  installFakeW2Document(t);
  const config = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#MWND.000.WINDOW_POS=10, 20',
      '#MWND.000.WINDOW_SIZE=800, 200',
      '#MWND.000.MESSAGE_POS=10, 30',
      '#MWND.000.NAME_WINDOW_POS=0, 0',
      '#MWND.000.NAME_MESSAGE_POS=0, -50',
      '#MWND.000.NAME_DISP_MODE=2',
      '#MWND.000.RUBY_SPACE=9',
      '#MWND.000.MOJI_COLOR=2',
    ].join('\r\n') + '\r\n',
  );
  const layout = parseMwndLayout(config, 0);
  assert.equal(layout.nameDispMode, 2, 'gameexe:MWND.NNN.NAME_DISP_MODE parsed as 2');
  assert.equal(layout.rubySpace, 9, 'gameexe:MWND.NNN.RUBY_SPACE parsed as 9');
  const state = bareW2MessageState(config);
  siglusSelectMessageWindow(state, 0);
  assert.equal(state.mwndLayout.nameDispMode, 2, 'selectMessageWindow stores NAME_DISP_MODE');
  assert.equal(state.textMetrics.rubySpace, 9, 'selectMessageWindow consumes RUBY_SPACE');
  assert.equal(
    state.nativeTextTop,
    0,
    'NAME_DISP_MODE=2 clamps the name top to 0 instead of the -50 anchor',
  );

  const noMode = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#MWND.000.WINDOW_POS=10, 20',
      '#MWND.000.WINDOW_SIZE=800, 200',
      '#MWND.000.MESSAGE_POS=10, 30',
      '#MWND.000.NAME_WINDOW_POS=0, 0',
      '#MWND.000.NAME_MESSAGE_POS=0, -50',
      '#MWND.000.RUBY_SPACE=9',
    ].join('\r\n') + '\r\n',
  );
  assert.equal(parseMwndLayout(noMode, 0).nameDispMode, 0, 'absent NAME_DISP_MODE defaults 0');
  const noModeState = bareW2MessageState(noMode);
  siglusSelectMessageWindow(noModeState, 0);
  assert.equal(
    noModeState.nativeTextTop,
    -50,
    'NAME_DISP_MODE=0 uses the negative name anchor for the native canvas top',
  );

  const rubyConfig = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#MWND.000.WINDOW_POS=10, 20',
      '#MWND.000.WINDOW_SIZE=800, 200',
      '#MWND.000.MESSAGE_POS=10, 20',
      '#MWND.000.NAME_WINDOW_POS=0, 0',
      '#MWND.000.NAME_MESSAGE_POS=0, 0',
      '#MWND.000.NAME_DISP_MODE=2',
      '#MWND.000.RUBY_SIZE=13',
      '#MWND.000.RUBY_SPACE=9',
    ].join('\r\n') + '\r\n',
  );
  const rubyState = bareW2MessageState(rubyConfig);
  siglusSelectMessageWindow(rubyState, 0);
  assert.equal(rubyState.nativeTextTop, -2, 'RUBY_SPACE=9 extends the ruby band to -2');
  const rubyDefault = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#MWND.000.WINDOW_POS=10, 20',
      '#MWND.000.WINDOW_SIZE=800, 200',
      '#MWND.000.MESSAGE_POS=10, 20',
      '#MWND.000.NAME_WINDOW_POS=0, 0',
      '#MWND.000.NAME_MESSAGE_POS=0, 0',
      '#MWND.000.NAME_DISP_MODE=2',
      '#MWND.000.RUBY_SIZE=13',
    ].join('\r\n') + '\r\n',
  );
  assert.equal(parseMwndLayout(rubyDefault, 0).rubySpace, 2, 'absent RUBY_SPACE defaults 2');
  const rubyDefaultState = bareW2MessageState(rubyDefault);
  siglusSelectMessageWindow(rubyDefaultState, 0);
  assert.equal(rubyDefaultState.nativeTextTop, 0, 'RUBY_SPACE=2 keeps the ruby band inside top 0');
});

test('w2-lane2 history DOM Gameexe keys: gameexe:MSGBK.FILTER_COLOR gameexe:MSGBK_ITEM.LOAD_BTN.ACTION gameexe:MSGBK_ITEM.LOAD_BTN.FILE gameexe:MSGBK_ITEM.LOAD_BTN.POS gameexe:MSGBK_ITEM.KOE_BTN.POS gameexe:MSGBK_ITEM.KOE_BTN.SE', async (t) => {
  installFakeW2Document(t);
  const config = parseGameexe(
    [
      '#MSGBK.BACK_FILE="bg_hist"',
      '#MSGBK.FILTER_FILE="filt"',
      '#MSGBK.FILTER_MARGIN=7, 8, 0, 0',
      '#MSGBK.FILTER_COLOR=0, 0, 0, 160',
      '#MSGBK_ITEM.KOE_BTN.FILE="koebtn"',
      '#MSGBK_ITEM.KOE_BTN.POS=3, 4',
      '#MSGBK_ITEM.KOE_BTN.SE=8',
      '#MSGBK_ITEM.LOAD_BTN.FILE="loadbtn"',
      '#MSGBK_ITEM.LOAD_BTN.POS=5, 6',
      '#MSGBK_ITEM.LOAD_BTN.ACTION=1',
      '#MSGBK_ITEM.LOAD_BTN.SE=7',
      '#BUTTON.ACTION.000.NORMAL=1,0,0,255,0,0',
      '#BUTTON.ACTION.000.HIT=6,0,0,255,0,0',
      '#BUTTON.ACTION.001.NORMAL=2,0,0,255,0,0',
      '#BUTTON.ACTION.001.HIT=3,0,0,255,0,0',
    ].join('\r\n') + '\r\n',
  );
  const appended = [];
  const sounds = [];
  const drawn = [];
  const played = [];
  const controller = new AbortController();
  const state = {
    config,
    files: new Map([
      ['g00/bg_hist.g00', {}],
      ['g00/filt.g00', {}],
      ['g00/koebtn.g00', {}],
      ['g00/loadbtn.g00', {}],
    ]),
    width: 1920,
    height: 1080,
    signal: controller.signal,
    stage: {ownerDocument: {getSelection: () => ({isCollapsed: true})}},
    systemLayer: {append: (el) => appended.push(el)},
    message: {style: {fontFamily: 'sans-serif'}},
    setSystemInput() {},
    preserveStageFocus(fn) {
      fn();
    },
    tableColor: () => undefined,
    onButtonSound: (se, kind) => sounds.push([se, kind]),
    node: () => fakeW2Canvas(drawn),
    graphic: async (name, cut = 0) => ({
      image: {name, cut},
      width: 10,
      height: 20,
      x: 0,
      y: 0,
      centerX: 0,
      centerY: 0,
      name,
      cut,
    }),
    resource: async () => ({count: 8}),
  };
  const entry = {name: 'N', text: [{text: 'hi'}], voices: [{id: 3}]};
  const promise = siglusShowHistory(
    state,
    [entry],
    (selected, se) => played.push([selected, se]),
    () => true,
  );
  for (let i = 0; i < 40 && !appended[0]; i++) await new Promise((r) => setTimeout(r, 0));
  const overlay = appended[0];
  assert.ok(overlay, 'history overlay appended');
  const buttons = collectW2Buttons(overlay);
  const byLabel = new Map(buttons.map((button) => [button.attrs['aria-label'], button]));
  const replay = byLabel.get('Replay history voice');
  const load = byLabel.get('Resume from this message');
  assert.ok(
    replay,
    'gameexe:MSGBK_ITEM.KOE_BTN.FILE builds the replay history button',
  );
  assert.ok(
    load,
    'gameexe:MSGBK_ITEM.LOAD_BTN.FILE builds the jump history button',
  );
  assert.match(
    replay.style.cssText,
    /left:3px;top:4px/,
    'gameexe:MSGBK_ITEM.KOE_BTN.POS places the replay button',
  );
  assert.match(
    load.style.cssText,
    /left:5px;top:6px/,
    'gameexe:MSGBK_ITEM.LOAD_BTN.POS places the jump button',
  );
  sounds.length = 0;
  drawn.length = 0;
  replay.listeners.get('pointerenter')();
  assert.deepEqual(
    sounds,
    [[8, 'hit']],
    'gameexe:MSGBK_ITEM.KOE_BTN.SE plays the hover sound',
  );
  assert.equal(drawn.at(-1), 6, 'absent KOE_BTN.ACTION selects template 0 HIT cut 6');
  sounds.length = 0;
  drawn.length = 0;
  load.listeners.get('pointerenter')();
  assert.deepEqual(sounds, [[7, 'hit']], 'MSGBK_ITEM.LOAD_BTN.SE plays the hover sound');
  assert.equal(
    drawn.at(-1),
    3,
    'gameexe:MSGBK_ITEM.LOAD_BTN.ACTION=1 selects BUTTON.ACTION.001.HIT cut 3',
  );
  const filterCanvas = collectAllW2(overlay).find(
    (el) => el.dataset?.siglusHistoryFilter === '',
  );
  assert.ok(filterCanvas, 'MSGBK.FILTER_FILE canvas appended');
  assert.equal(
    filterCanvas.style.opacity,
    String(160 / 255),
    'gameexe:MSGBK.FILTER_COLOR alpha drives filter canvas opacity',
  );
  assert.equal(filterCanvas.style.left, '7px', 'MSGBK.FILTER_MARGIN left offset');
  assert.equal(filterCanvas.style.top, '8px', 'MSGBK.FILTER_MARGIN top offset');
  played.length = 0;
  load.onclick({stopPropagation() {}});
  assert.deepEqual(played, [[undefined, 7]], 'LOAD_BTN click replays its SE and jumps');
  assert.equal(await promise, entry, 'LOAD_BTN click resolves history with the entry');
  assert.equal(overlay.removed, true, 'history overlay closed after LOAD_BTN click');
});

function collectAllW2(el, out = []) {
  out.push(el);
  for (const child of el.children ?? []) collectAllW2(child, out);
  return out;
}

test('w2-lane2 WAKU frame action Gameexe keys: gameexe:WAKU.NNN.BTN.NNN.FILE gameexe:WAKU.NNN.BTN.NNN.CUT_NO', async (t) => {
  installFakeW2Document(t);
  const config = parseGameexe(
    [
      '#WAKU.000.BTN.000.TYPE="save"',
      '#WAKU.000.BTN.000.FILE="frame00"',
      '#WAKU.000.BTN.000.POS=2, 50, 60',
      '#WAKU.000.BTN.000.CUT_NO=2abc',
      '#WAKU.000.BTN.000.SE=7',
      '#WAKU.000.BTN.000.ACTION=1',
      '#BUTTON.ACTION.001.NORMAL=0,0,0,255,0,0',
      '#BUTTON.ACTION.001.HIT=1,0,0,255,64,0',
    ].join('\r\n') + '\r\n',
  );
  const drawn = [];
  const sounds = [];
  const hovers = [];
  const graphicNames = [];
  const state = {
    config,
    files: new Map([['g00/frame00.g00', {size: 1}]]),
    signal: new AbortController().signal,
    frameActionsByWaku: new Map(),
    messageButtonStates: new Map(),
    windowIndex: 0,
    activateFrameAction() {},
    onButtonSound: (se, kind) => sounds.push([se, kind]),
    enterButtonHover: (key, se) => hovers.push([key, se]),
    leaveButtonHover() {},
    resource: async () => ({count: 2}),
    graphic: async (name, cut) => {
      graphicNames.push(name);
      return {
        width: 10 + cut,
        height: 20,
        x: 100 + cut,
        y: 2,
        centerX: 0,
        centerY: 0,
        image: {name, cut},
        name,
        cut,
      };
    },
    node: () => fakeW2Canvas(drawn),
    stage: new FakeW2El('div'),
  };
  await siglusPrepareFrameActions(state, 0);
  const entries = state.frameActionsByWaku.get(0);
  assert.equal(entries.length, 1, 'WAKU button entry built');
  assert.deepEqual(
    graphicNames,
    ['frame00', 'frame00'],
    'gameexe:WAKU.NNN.BTN.NNN.FILE loads the configured frame graphic cuts',
  );
  const entry = entries[0];
  assert.equal(
    entry.baseCut,
    2,
    'gameexe:WAKU.NNN.BTN.NNN.CUT_NO uses native %d digit-prefix (2abc -> 2)',
  );
  assert.equal(entry.anchor, 2, 'BTN POS anchor 2');
  assert.equal(entry.posX, 50, 'BTN POS x');
  assert.equal(entry.posY, 60, 'BTN POS y');
  assert.equal(entry.action.sound, 7, 'BTN SE parsed');
  assert.equal(entry.actionStates.hit.bright, 64, 'BTN ACTION template 1 hit bright');
  assert.equal(
    entry.frameOrigin.x,
    101,
    'CUT_NO 2 clamps the primary frame to the last available cut (cut 1)',
  );
  entry.button.listeners.get('pointerenter')();
  assert.deepEqual(
    hovers,
    [['waku:0:0', 7]],
    'WAKU button hover propagates its parsed SE index',
  );
  entry.button.listeners.get('pointerdown')({button: 0});
  assert.deepEqual(sounds, [[7, 'push']], 'WAKU button press plays its parsed SE');
});

test('w2-lane2 MSGBK history layout and DOM Gameexe keys: gameexe:MSGBK.BACK_FILE gameexe:MSGBK.FILTER_FILE gameexe:MSGBK.FILTER_MARGIN gameexe:MSGBK.MESSAGE_POS gameexe:MSGBK.MOJI_SIZE gameexe:MSGBK.MSG_CLICK_ACTION gameexe:MSGBK.ACTIVE_MOJI_COLOR gameexe:MSGBK.ACTIVE_MOJI_FUCHI_COLOR gameexe:MSGBK.ACTIVE_MOJI_SHADOW_COLOR gameexe:MSGBK.MOJI_SHADOW_COLOR gameexe:MSGBK_ITEM.LOAD_BTN.SE gameexe:MSGBK_ITEM.MSG_UP_BTN.ACTION gameexe:MSGBK_ITEM.MSG_UP_BTN.FILE gameexe:MSGBK_ITEM.MSG_UP_BTN.POS gameexe:MSGBK_ITEM.MSG_UP_BTN.SE gameexe:MSGBK_ITEM.MSG_DOWN_BTN.ACTION gameexe:MSGBK_ITEM.MSG_DOWN_BTN.FILE gameexe:MSGBK_ITEM.MSG_DOWN_BTN.POS gameexe:MSGBK_ITEM.MSG_DOWN_BTN.SE gameexe:MSGBK_ITEM.SLIDER.ACTION gameexe:MSGBK_ITEM.SLIDER.FILE gameexe:MSGBK_ITEM.SLIDER.POS', async (t) => {
  installFakeW2Document(t);
  const config = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#MWND.SHADOW_COLOR=1',
      '#MSGBK.BACK_FILE="bg_hist"',
      '#MSGBK.FILTER_FILE="filt"',
      '#MSGBK.FILTER_MARGIN=7, 8, 0, 0',
      '#MSGBK.FILTER_COLOR=0, 0, 0, 160',
      '#MSGBK.MESSAGE_POS=42',
      '#MSGBK.MOJI_SIZE=28',
      '#MSGBK.MSG_CLICK_ACTION=1',
      '#MSGBK.MOJI_COLOR=2',
      '#MSGBK.ACTIVE_MOJI_COLOR=9',
      '#MSGBK.MOJI_FUCHI_COLOR=3',
      '#MSGBK.ACTIVE_MOJI_FUCHI_COLOR=11',
      '#MSGBK.MOJI_SHADOW_COLOR=4',
      '#MSGBK.ACTIVE_MOJI_SHADOW_COLOR=12',
      '#MSGBK_ITEM.KOE_BTN.FILE="koebtn"',
      '#MSGBK_ITEM.KOE_BTN.POS=3, 4',
      '#MSGBK_ITEM.KOE_BTN.SE=8',
      '#MSGBK_ITEM.LOAD_BTN.FILE="loadbtn"',
      '#MSGBK_ITEM.LOAD_BTN.POS=5, 6',
      '#MSGBK_ITEM.LOAD_BTN.ACTION=1',
      '#MSGBK_ITEM.LOAD_BTN.SE=7',
      '#MSGBK_ITEM.MSG_UP_BTN.FILE="upbtn"',
      '#MSGBK_ITEM.MSG_UP_BTN.POS=10, 20',
      '#MSGBK_ITEM.MSG_UP_BTN.ACTION=1',
      '#MSGBK_ITEM.MSG_UP_BTN.SE=9',
      '#MSGBK_ITEM.MSG_DOWN_BTN.FILE="downbtn"',
      '#MSGBK_ITEM.MSG_DOWN_BTN.POS=30, 40',
      '#MSGBK_ITEM.MSG_DOWN_BTN.ACTION=2',
      '#MSGBK_ITEM.MSG_DOWN_BTN.SE=10',
      '#MSGBK_ITEM.SLIDER.FILE="slider"',
      '#MSGBK_ITEM.SLIDER.POS=1604, 156, 1002',
      '#MSGBK_ITEM.SLIDER.ACTION=2',
      '#MSGBK_ITEM.SLIDER.SE=11',
      '#BUTTON.ACTION.000.NORMAL=0,0,0,255,0,0',
      '#BUTTON.ACTION.000.HIT=6,0,0,255,0,0',
      '#BUTTON.ACTION.000.PUSH=7,0,0,255,0,0',
      '#BUTTON.ACTION.001.NORMAL=1,0,0,255,0,0',
      '#BUTTON.ACTION.001.HIT=3,0,0,255,0,0',
      '#BUTTON.ACTION.001.PUSH=4,0,0,255,0,0',
      '#BUTTON.ACTION.002.NORMAL=2,0,0,255,0,0',
      '#BUTTON.ACTION.002.HIT=5,0,0,255,0,0',
      '#BUTTON.ACTION.002.PUSH=6,0,0,255,0,0',
    ].join('\r\n') + '\r\n',
  );
  const layout = siglusHistoryLayout(config, (index) => `c${index}`);
  assert.equal(layout.backdrop, 'bg_hist', 'gameexe:MSGBK.BACK_FILE unquotes backdrop');
  assert.equal(layout.filterFile, 'filt', 'gameexe:MSGBK.FILTER_FILE unquotes filter file');
  assert.deepEqual(layout.filterMargin, [7, 8, 0, 0], 'gameexe:MSGBK.FILTER_MARGIN parsed');
  assert.equal(layout.textLeft, 42, 'gameexe:MSGBK.MESSAGE_POS sets text inset');
  assert.equal(layout.fontSize, 28, 'gameexe:MSGBK.MOJI_SIZE sets history font size');
  assert.equal(layout.msgClickAction, 1, 'gameexe:MSGBK.MSG_CLICK_ACTION parsed');
  assert.equal(layout.textColor, 'c2', 'normal text color from MSGBK.MOJI_COLOR');
  assert.equal(
    layout.activeTextColor,
    'c9',
    'gameexe:MSGBK.ACTIVE_MOJI_COLOR resolves active text color',
  );
  assert.equal(layout.fuchiColor, 'c3', 'normal outline color from MSGBK.MOJI_FUCHI_COLOR');
  assert.equal(
    layout.activeFuchiColor,
    'c11',
    'gameexe:MSGBK.ACTIVE_MOJI_FUCHI_COLOR resolves active outline color',
  );
  assert.equal(
    layout.shadowColor,
    'c4',
    'gameexe:MSGBK.MOJI_SHADOW_COLOR resolves shadow color instead of MWND.SHADOW_COLOR',
  );
  assert.equal(
    layout.activeShadowColor,
    'c12',
    'gameexe:MSGBK.ACTIVE_MOJI_SHADOW_COLOR resolves active shadow color',
  );
  assert.match(layout.normalShadow, /2px 2px 0 c4/, 'normal shadow uses MOJI_SHADOW_COLOR');
  assert.match(layout.activeShadow, /2px 2px 0 c12/, 'active shadow uses ACTIVE_MOJI_SHADOW_COLOR');

  const appended = [];
  const sounds = [];
  const drawn = [];
  const played = [];
  const graphicCalls = [];
  const controller = new AbortController();
  const state = {
    config,
    files: new Map([
      ['g00/bg_hist.g00', {}],
      ['g00/filt.g00', {}],
      ['g00/koebtn.g00', {}],
      ['g00/loadbtn.g00', {}],
      ['g00/upbtn.g00', {}],
      ['g00/downbtn.g00', {}],
      ['g00/slider.g00', {}],
    ]),
    width: 1920,
    height: 1080,
    signal: controller.signal,
    stage: {ownerDocument: {getSelection: () => ({isCollapsed: true})}},
    systemLayer: {append: (el) => appended.push(el)},
    message: {style: {fontFamily: 'sans-serif'}},
    setSystemInput() {},
    preserveStageFocus(fn) {
      fn();
    },
    tableColor: (index) => `c${index}`,
    onButtonSound: (se, kind) => sounds.push([se, kind]),
    node: () => fakeW2Canvas(drawn),
    graphic: async (name, cut = 0) => {
      graphicCalls.push([name, cut]);
      return {
        image: {name, cut},
        width: 10,
        height: 20,
        x: 0,
        y: 0,
        centerX: 0,
        centerY: 0,
        name,
        cut,
      };
    },
    resource: async () => ({count: 8}),
  };
  const entry = {name: 'N', text: [{text: 'hi'}], voices: [{id: 3}]};
  const promise = siglusShowHistory(
    state,
    [entry],
    (selected, se) => played.push([selected, se]),
    () => true,
  );
  for (let i = 0; i < 40 && !appended[0]; i++) await new Promise((r) => setTimeout(r, 0));
  const overlay = appended[0];
  assert.ok(overlay, 'history overlay appended from MSGBK.BACK_FILE');
  assert.ok(
    graphicCalls.some(([name, cut]) => name === 'bg_hist' && cut === 0),
    'gameexe:MSGBK.BACK_FILE loads unquoted backdrop graphic',
  );

  const all = collectAllW2(overlay);
  const filterCanvas = all.find((el) => el.dataset?.siglusHistoryFilter === '');
  assert.ok(filterCanvas, 'gameexe:MSGBK.FILTER_FILE builds filter canvas');
  assert.ok(
    graphicCalls.some(([name]) => name === 'filt'),
    'gameexe:MSGBK.FILTER_FILE loads filter graphic',
  );
  assert.equal(filterCanvas.style.left, '7px', 'gameexe:MSGBK.FILTER_MARGIN left offset');
  assert.equal(filterCanvas.style.top, '8px', 'gameexe:MSGBK.FILTER_MARGIN top offset');
  assert.equal(
    filterCanvas.style.opacity,
    String(160 / 255),
    'MSGBK.FILTER_COLOR alpha drives filter canvas opacity',
  );

  const scroll = all.find((el) => String(el.style.cssText ?? '').includes('overflow:auto'));
  assert.ok(scroll, 'history scroll region built');
  assert.match(
    scroll.style.cssText,
    /font-size:28px/,
    'gameexe:MSGBK.MOJI_SIZE drives history scroll font size',
  );
  assert.match(
    scroll.style.cssText,
    /line-height:38px/,
    'gameexe:MSGBK.MOJI_SIZE plus line space drives row line height',
  );
  assert.match(scroll.style.cssText, /color:c2/, 'history scroll uses MOJI_COLOR');
  assert.match(
    scroll.style.cssText,
    /text-shadow:1px 0 0 c3/,
    'history scroll uses MOJI_FUCHI_COLOR shadow template',
  );

  const row = all.find((el) => el.dataset?.siglusHistoryEntry === '');
  assert.ok(row, 'history row built');
  assert.equal(row.style.cursor, 'pointer', 'gameexe:MSGBK.MSG_CLICK_ACTION=1 makes voiced row clickable');
  const body = all.find((el) => el.dataset?.siglusHistoryText === '');
  assert.ok(body, 'history row body built');
  assert.match(
    body.style.cssText,
    /margin-left:42px/,
    'gameexe:MSGBK.MESSAGE_POS sets row body left inset',
  );
  assert.match(
    body.style.cssText,
    /min-height:38px/,
    'gameexe:MSGBK.MOJI_SIZE sets row body minimum height',
  );
  row.listeners.get('pointerenter')();
  assert.equal(
    row.style.color,
    'c9',
    'gameexe:MSGBK.ACTIVE_MOJI_COLOR applied on row hover',
  );
  assert.match(
    row.style.textShadow,
    /2px 2px 0 c12/,
    'gameexe:MSGBK.ACTIVE_MOJI_SHADOW_COLOR applied on row hover',
  );
  assert.match(row.style.textShadow, /1px 0 0 c11/, 'gameexe:MSGBK.ACTIVE_MOJI_FUCHI_COLOR applied on row hover');
  row.listeners.get('pointerleave')();
  assert.equal(row.style.color, '', 'row hover color cleared on leave');

  const buttons = collectW2Buttons(overlay);
  const byLabel = new Map(buttons.map((button) => [button.attrs['aria-label'], button]));
  const replay = byLabel.get('Replay history voice');
  const load = byLabel.get('Resume from this message');
  const up = byLabel.get('Scroll history up');
  const down = byLabel.get('Scroll history down');
  assert.ok(replay, 'KOE_BTN history replay button built');
  assert.ok(load, 'LOAD_BTN history jump button built');
  assert.ok(up, 'gameexe:MSGBK_ITEM.MSG_UP_BTN.FILE builds scroll up button');
  assert.ok(down, 'gameexe:MSGBK_ITEM.MSG_DOWN_BTN.FILE builds scroll down button');
  assert.match(
    up.style.cssText,
    /left:10px;top:20px/,
    'gameexe:MSGBK_ITEM.MSG_UP_BTN.POS places scroll up button',
  );
  assert.match(
    down.style.cssText,
    /left:30px;top:40px/,
    'gameexe:MSGBK_ITEM.MSG_DOWN_BTN.POS places scroll down button',
  );

  sounds.length = 0;
  drawn.length = 0;
  up.listeners.get('pointerenter')();
  assert.deepEqual(
    sounds,
    [[9, 'hit']],
    'gameexe:MSGBK_ITEM.MSG_UP_BTN.SE plays hover sound',
  );
  assert.ok(
    drawn.includes(3),
    'gameexe:MSGBK_ITEM.MSG_UP_BTN.ACTION=1 selects template HIT cut',
  );

  sounds.length = 0;
  drawn.length = 0;
  down.listeners.get('pointerenter')();
  assert.ok(
    drawn.includes(5),
    'gameexe:MSGBK_ITEM.MSG_DOWN_BTN.ACTION=2 selects template HIT cut',
  );
  sounds.length = 0;
  down.listeners.get('pointerdown')({button: 0});
  assert.deepEqual(
    sounds,
    [[10, 'push']],
    'gameexe:MSGBK_ITEM.MSG_DOWN_BTN.SE plays push sound',
  );
  played.length = 0;
  down.onclick({stopPropagation() {}});
  assert.deepEqual(
    played,
    [[undefined, 10]],
    'gameexe:MSGBK_ITEM.MSG_DOWN_BTN.SE is replayed on down-button click',
  );

  const track = overlay.children.find((el) =>
    String(el.style.cssText ?? '').includes('touch-action:none'),
  );
  assert.ok(track, 'gameexe:MSGBK_ITEM.SLIDER.FILE builds slider track');
  assert.match(track.style.cssText, /left:1604px/, 'gameexe:MSGBK_ITEM.SLIDER.POS x');
  assert.match(track.style.cssText, /top:156px/, 'gameexe:MSGBK_ITEM.SLIDER.POS from');
  assert.match(track.style.cssText, /height:846px/, 'gameexe:MSGBK_ITEM.SLIDER.POS to');
  sounds.length = 0;
  drawn.length = 0;
  track.listeners.get('pointerenter')();
  assert.ok(
    drawn.includes(5),
    'gameexe:MSGBK_ITEM.SLIDER.ACTION=2 selects template HIT cut',
  );

  sounds.length = 0;
  drawn.length = 0;
  replay.listeners.get('pointerenter')();
  assert.deepEqual(sounds, [[8, 'hit']], 'KOE_BTN.SE plays hover sound');
  assert.ok(drawn.includes(6), 'absent KOE_BTN.ACTION selects template 0 HIT cut');

  sounds.length = 0;
  drawn.length = 0;
  load.listeners.get('pointerenter')();
  assert.deepEqual(
    sounds,
    [[7, 'hit']],
    'gameexe:MSGBK_ITEM.LOAD_BTN.SE plays hover sound',
  );
  assert.ok(drawn.includes(3), 'LOAD_BTN.ACTION=1 selects template HIT cut');

  played.length = 0;
  row.listeners.get('click')({stopPropagation() {}});
  assert.deepEqual(
    played,
    [[entry, 8]],
    'gameexe:MSGBK.MSG_CLICK_ACTION=1 replays voiced row with KOE_BTN.SE',
  );
  played.length = 0;
  load.onclick({stopPropagation() {}});
  assert.deepEqual(played, [[undefined, 7]], 'LOAD_BTN click replays its SE and jumps');
  assert.equal(await promise, entry, 'LOAD_BTN click resolves history with the entry');
  assert.equal(overlay.removed, true, 'history overlay closed after LOAD_BTN click');
});

test('w2-lane2 layer orders and mwnd name layout Gameexe keys: gameexe:MSGBK.ORDER gameexe:MWND.WAKU_LAYER_REP gameexe:MWND.NNN.NAME_MOJI_CNT gameexe:MWND.NNN.NAME_MOJI_SIZE gameexe:MWND.NNN.NAME_MOJI_SPACE', (t) => {
  installFakeW2Document(t);
  const config = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#MWND.CNT=1',
      '#MWND.ORDER=210',
      '#MSGBK.ORDER=95',
      '#EXCALL.ORDER=120',
      '#MWND.WAKU_LAYER_REP=17',
      '#MWND.000.WINDOW_POS=10, 20',
      '#MWND.000.WINDOW_SIZE=800, 200',
      '#MWND.000.MOJI_SIZE=30',
      '#MWND.000.MOJI_CNT=40, 5',
      '#MWND.000.NAME_MOJI_CNT=12',
      '#MWND.000.NAME_MOJI_SIZE=24',
      '#MWND.000.NAME_MOJI_SPACE=2, 4',
    ].join('\r\n') + '\r\n',
  );
  const orders = parseLayerOrders(config);
  assert.equal(orders.mwndOrder, 210, 'MWND.ORDER parsed');
  assert.equal(orders.msgbkOrder, 95, 'gameexe:MSGBK.ORDER reaches parseLayerOrders');
  assert.equal(orders.excallOrder, 120, 'EXCALL.ORDER parsed');
  assert.equal(
    orders.wakuLayerRep,
    17,
    'gameexe:MWND.WAKU_LAYER_REP reaches parseLayerOrders',
  );
  assert.equal(
    parseLayerOrders(new Map()).msgbkOrder,
    90,
    'MSGBK.ORDER defaults to 90',
  );
  assert.equal(
    parseLayerOrders(new Map()).wakuLayerRep,
    10,
    'MWND.WAKU_LAYER_REP defaults to 10',
  );

  const layout = parseMwndLayout(config, 0);
  assert.equal(
    layout.nameMojiCnt,
    12,
    'gameexe:MWND.NNN.NAME_MOJI_CNT parsed as 12',
  );
  assert.equal(layout.nameMojiSize, 24, 'gameexe:MWND.NNN.NAME_MOJI_SIZE parsed as 24');
  assert.deepEqual(layout.nameMojiSpace, [2, 4], 'gameexe:MWND.NNN.NAME_MOJI_SPACE parsed');
  assert.equal(
    parseMwndLayout(new Map(), 0).nameMojiCnt,
    0,
    'absent MWND.NNN.NAME_MOJI_CNT defaults to 0',
  );

  const state = bareW2MessageState(config);
  siglusSelectMessageWindow(state, 0);
  assert.equal(
    state.mwndLayout.nameMojiCnt,
    12,
    'message-window selection retains NAME_MOJI_CNT layout',
  );
  assert.equal(state.speakerMetrics.size, 24, 'speaker metrics consume NAME_MOJI_SIZE');
  assert.equal(state.speakerMetrics.spacing, 2, 'speaker metrics consume NAME_MOJI_SPACE');
});

// --- Wave 2 Lane 2 slice 4: interaction + semantic mutation coverage --------
test('w2-lane2-s4 history separators and window geometry: gameexe:MSGBK.SEPARATOR_FILE gameexe:MSGBK.SEPARATOR_TOP_FILE gameexe:MSGBK.SEPARATOR_BOTTOM_FILE gameexe:MSGBK.WINDOW_POS gameexe:MSGBK.WINDOW_SIZE', async (t) => {
  installFakeW2Document(t);
  const config = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#MSGBK.BACK_FILE="bg_hist"',
      '#MSGBK.WINDOW_POS=44, 55',
      '#MSGBK.WINDOW_SIZE=900, 700',
      '#MSGBK.DISP_MARGIN=10, 20, 30, 40',
      '#MSGBK.MOJI_CNT=20, 15',
      '#MSGBK.MOJI_SIZE=24',
      '#MSGBK.MOJI_SPACE=-1, 10',
      '#MSGBK.SEPARATOR_FILE="sep_mid"',
      '#MSGBK.SEPARATOR_TOP_FILE="sep_top"',
      '#MSGBK.SEPARATOR_BOTTOM_FILE="sep_bottom"',
    ].join('\r\n') + '\r\n',
  );
  const layout = siglusHistoryLayout(config, () => undefined);
  assert.deepEqual(layout.windowPos, [44, 55], 'gameexe:MSGBK.WINDOW_POS parsed');
  assert.deepEqual(layout.windowSize, [900, 700], 'gameexe:MSGBK.WINDOW_SIZE parsed');
  assert.equal(layout.scrollWidth, 490, 'MSGBK.WINDOW_SIZE/MOJI_CNT drive scroll width');
  assert.equal(layout.scrollHeight, 630, 'MSGBK.WINDOW_SIZE/DISP_MARGIN drive scroll height');
  const defaults = siglusHistoryLayout(new Map(), () => undefined);
  assert.deepEqual(defaults.windowPos, [10, 10], 'absent MSGBK.WINDOW_POS defaults [10,10]');
  assert.deepEqual(defaults.windowSize, [780, 580], 'absent MSGBK.WINDOW_SIZE defaults [780,580]');

  const appended = [];
  const drawn = [];
  const controller = new AbortController();
  const state = {
    config,
    files: new Map([
      ['g00/bg_hist.g00', {}],
      ['g00/sep_mid.g00', {}],
      ['g00/sep_top.g00', {}],
      ['g00/sep_bottom.g00', {}],
    ]),
    width: 1920,
    height: 1080,
    signal: controller.signal,
    stage: {ownerDocument: {getSelection: () => ({isCollapsed: true})}},
    systemLayer: {append: (el) => appended.push(el)},
    message: {style: {fontFamily: 'sans-serif'}},
    setSystemInput() {},
    preserveStageFocus(fn) {
      fn();
    },
    tableColor: () => undefined,
    onButtonSound() {},
    node: (graphic) => {
      const canvas = fakeW2Canvas(drawn);
      canvas.graphicName = graphic.name;
      return canvas;
    },
    graphic: async (name, cut = 0) => ({
      image: {name, cut},
      width: 10,
      height: 20,
      x: 0,
      y: 0,
      centerX: 0,
      centerY: 0,
      name,
      cut,
    }),
    resource: async () => ({count: 1}),
  };
  const entries = [
    {name: 'A', text: [{text: 'one'}], voices: []},
    {name: 'B', text: [{text: 'two'}], voices: []},
    {name: 'C', text: [{text: 'three'}], voices: []},
  ];
  const promise = siglusShowHistory(
    state,
    entries,
    () => {},
    () => true,
  );
  for (let i = 0; i < 40 && !appended[0]; i++) await new Promise((r) => setTimeout(r, 0));
  const overlay = appended[0];
  assert.ok(overlay, 'history overlay appended');
  const all = collectAllW2(overlay);
  const clip = all.find((el) => el.dataset?.siglusHistoryClip === '');
  assert.ok(clip, 'history clip rect built');
  assert.match(
    clip.style.cssText,
    /left:54px;top:85px;width:490px;height:630px/,
    'gameexe:MSGBK.WINDOW_POS/WINDOW_SIZE place and size the history clip',
  );
  const separators = all
    .map((el) => el.graphicName)
    .filter((name) => typeof name === 'string' && name.startsWith('sep_'));
  assert.deepEqual(
    separators,
    ['sep_top', 'sep_mid', 'sep_mid', 'sep_bottom'],
    'gameexe:MSGBK.SEPARATOR_TOP_FILE/SEPARATOR_FILE/SEPARATOR_BOTTOM_FILE render top, between and bottom rows',
  );
  overlay.onkeydown({key: 'Escape', preventDefault() {}, stopPropagation() {}});
  assert.equal(await promise, undefined, 'Escape closes history');
  assert.equal(overlay.removed, true, 'history overlay removed');
});

test('w2-lane2-s4 MWND layout, colors and animation keys: gameexe:MSGBTN.CNT gameexe:MWND.CNT gameexe:MWND.DEFAULT_MWND_NO gameexe:MWND.DEFAULT_SEL_MWND_NO gameexe:MWND.FUCHI_COLOR gameexe:MWND.FUCHI_LAYER_REP gameexe:MWND.MOJI_LAYER_REP gameexe:MWND.NNN.CLOSE_ANIME_TIME gameexe:MWND.NNN.CLOSE_ANIME_TYPE gameexe:MWND.NNN.EXTEND_TYPE gameexe:MWND.NNN.FACE_HIDE_NAME gameexe:MWND.NNN.FUCHI_COLOR gameexe:MWND.NNN.MESSAGE_MARGIN gameexe:MWND.NNN.MESSAGE_POS gameexe:MWND.NNN.MOJI_CNT gameexe:MWND.NNN.MOJI_COLOR gameexe:MWND.NNN.NAME_WINDOW_SIZE', async () => {
  const config = parseGameexe(
    [
      '#MWND.CNT= 2 ',
      '#MSGBTN . CNT = 0',
      '#MWND.DEFAULT_MWND_NO=1',
      '#MWND.DEFAULT_SEL_MWND_NO=2',
      '#MWND.MOJI_COLOR=4',
      '#MWND.SHADOW_COLOR=6',
      '#MWND.FUCHI_COLOR=5',
      '#MWND.FUCHI_LAYER_REP=45',
      '#MWND.MOJI_LAYER_REP=55',
      '#MWND.SHADOW_LAYER_REP=35',
      '#SCREEN_SIZE=1920, 1080',
      '#MWND.000.WINDOW_POS=10, 20',
      '#MWND.000.WINDOW_SIZE=800, 200',
      '#MWND.000.EXTEND_TYPE=0',
      '#MWND.000.MESSAGE_POS=100, 120',
      '#MWND.000.MESSAGE_MARGIN=11, 12, 13, 14',
      '#MWND.000.NAME_MESSAGE_POS=5, 6',
      '#MWND.000.NAME_MESSAGE_POS_REP=1, 2',
      '#MWND.000.NAME_WINDOW_POS=33, 44',
      '#MWND.000.NAME_WINDOW_ALIGN=1',
      '#MWND.000.NAME_WINDOW_SIZE=571, 52',
      '#MWND.000.NAME_MESSAGE_MARGIN=1, 2, 3, 4',
      '#MWND.000.NAME_WAKU_NO=0',
      '#MWND.000.NAME_MOJI_CNT=12',
      '#MWND.000.NAME_MOJI_SIZE=24',
      '#MWND.000.NAME_MOJI_SPACE=2, 4',
      '#MWND.000.MOJI_CNT=40, 5',
      '#MWND.000.MOJI_COLOR=7',
      '#MWND.000.FUCHI_COLOR=8',
      '#MWND.000.FACE_HIDE_NAME=1',
      '#MWND.000.CLOSE_ANIME_TYPE=4',
      '#MWND.000.CLOSE_ANIME_TIME=275',
      '#MWND.000.OPEN_ANIME_TYPE=2',
      '#MWND.000.OPEN_ANIME_TIME=250',
      '#MWND.001.WINDOW_POS=100, 50',
      '#MWND.001.EXTEND_TYPE=1',
      '#MWND.001.MESSAGE_MARGIN=32, 33, 34, 35',
      '#MWND.001.MESSAGE_POS=999, 888',
      '#MWND.001.MOJI_CNT=10, 4',
      '#MWND.001.MOJI_COLOR=9',
      '#MWND.001.FUCHI_COLOR=10',
      '#MWND.001.NAME_MESSAGE_MARGIN=51, 52, 53, 54',
      '#MWND.001.NAME_WINDOW_SIZE=111, 22',
    ].join('\r\n') + '\r\n',
  );
  assert.equal(config.get('MWND.CNT'), '2', 'gameexe:MWND.CNT trims declaration value');
  assert.equal(
    config.get('MSGBTN.CNT'),
    '0',
    'gameexe:MSGBTN.CNT resolves spaced-dot native declaration',
  );

  // Default window selectors.
  assert.equal(
    parseDefaultMwndNo(config),
    1,
    'gameexe:MWND.DEFAULT_MWND_NO selects default window 1',
  );
  assert.equal(
    parseDefaultSelMwndNo(config),
    2,
    'gameexe:MWND.DEFAULT_SEL_MWND_NO selects selection window 2',
  );
  assert.equal(parseDefaultMwndNo(new Map()), 0, 'MWND.DEFAULT_MWND_NO default 0');
  assert.equal(parseDefaultSelMwndNo(new Map()), 0, 'MWND.DEFAULT_SEL_MWND_NO default 0');
  assert.equal(
    parseDefaultMwndNo(parseGameexe('#MWND.DEFAULT_MWND_NO=-3\r\n')),
    0,
    'negative MWND.DEFAULT_MWND_NO clamps to 0',
  );

  // Layer order offsets.
  const orders = parseLayerOrders(config);
  assert.equal(orders.fuchiLayerRep, 45, 'gameexe:MWND.FUCHI_LAYER_REP parsed');
  assert.equal(orders.mojiLayerRep, 55, 'gameexe:MWND.MOJI_LAYER_REP parsed');
  assert.equal(orders.shadowLayerRep, 35, 'MWND.SHADOW_LAYER_REP parsed');
  const defaultOrders = parseLayerOrders(new Map());
  assert.equal(defaultOrders.fuchiLayerRep, 40, 'MWND.FUCHI_LAYER_REP default 40');
  assert.equal(defaultOrders.mojiLayerRep, 50, 'MWND.MOJI_LAYER_REP default 50');

  // Palette cascade: per-window, global fallback, name fallback.
  const palette0 = parseMwndColors(config, 0);
  assert.equal(palette0.mojiColor, 7, 'gameexe:MWND.NNN.MOJI_COLOR per-window override');
  assert.equal(palette0.fuchiColor, 8, 'gameexe:MWND.NNN.FUCHI_COLOR per-window override');
  assert.equal(palette0.shadowColor, 6, 'per-window shadow falls back to MWND.SHADOW_COLOR');
  assert.equal(palette0.nameMojiColor, 4, 'name color falls back to MWND.MOJI_COLOR');
  assert.equal(palette0.nameFuchiColor, 5, 'name outline falls back to MWND.FUCHI_COLOR');
  const palette1 = parseMwndColors(config, 1);
  assert.equal(palette1.mojiColor, 9);
  assert.equal(palette1.fuchiColor, 10);
  const globalPalette = parseMwndColors(
    parseGameexe(
      ['#MWND.MOJI_COLOR=4', '#MWND.SHADOW_COLOR=6', '#MWND.FUCHI_COLOR=5'].join('\r\n') + '\r\n',
    ),
    0,
  );
  assert.equal(globalPalette.mojiColor, 4, 'global MWND.MOJI_COLOR fallback');
  assert.equal(globalPalette.fuchiColor, 5, 'gameexe:MWND.FUCHI_COLOR global fallback');
  assert.equal(globalPalette.shadowColor, 6, 'global MWND.SHADOW_COLOR fallback');

  // Animation defaults and overrides.
  assert.deepEqual(
    parseMwndAnimation(config, 0, 'close'),
    {type: 4, time: 275},
    'gameexe:MWND.NNN.CLOSE_ANIME_TYPE/TIME parsed',
  );
  assert.deepEqual(
    parseMwndAnimation(config, 0, 'open'),
    {type: 2, time: 250},
    'OPEN animation keys stay distinct from CLOSE animation keys',
  );
  assert.deepEqual(
    parseMwndAnimation(config, 0, 'close', {type: 9}),
    {type: 9, time: 275},
    'close type override preserves configured time',
  );
  assert.deepEqual(
    parseMwndAnimation(new Map(), 0, 'close'),
    {type: 0, time: 0},
    'absent CLOSE animation keys default to 0,0',
  );

  // Layout parsing.
  const layout0 = parseMwndLayout(config, 0);
  assert.equal(layout0.extendType, 0, 'gameexe:MWND.NNN.EXTEND_TYPE 0');
  assert.equal(layout0.faceHideName, true, 'gameexe:MWND.NNN.FACE_HIDE_NAME true');
  assert.deepEqual(layout0.windowPos, [10, 20]);
  assert.deepEqual(layout0.windowSize, [800, 200]);
  assert.equal(layout0.textX, 100, 'EXTEND_TYPE=0 uses MESSAGE_POS.x');
  assert.equal(layout0.textY, 120, 'EXTEND_TYPE=0 uses MESSAGE_POS.y');
  assert.equal(layout0.columns, 40, 'gameexe:MWND.NNN.MOJI_CNT columns');
  assert.equal(layout0.rows, 5, 'gameexe:MWND.NNN.MOJI_CNT rows');
  assert.equal(layout0.textWidth, 1520, 'MOJI_CNT columns drive width');
  assert.equal(layout0.textHeight, 280, 'MOJI_CNT rows drive height');
  assert.deepEqual(
    layout0.nameWindowSize,
    [571, 52],
    'gameexe:MWND.NNN.NAME_WINDOW_SIZE parsed',
  );
  assert.equal(layout0.nameMojiCnt, 12);
  assert.equal(layout0.nameAnchorX, 34, 'NAME_WINDOW_ALIGN=1 anchors at name origin');
  assert.equal(layout0.nameAnchorY, 52, 'name Y includes NAME_WINDOW_POS and NAME_MESSAGE_POS');

  const layout1 = parseMwndLayout(config, 1);
  assert.equal(layout1.extendType, 1, 'gameexe:MWND.NNN.EXTEND_TYPE 1');
  assert.deepEqual(
    layout1.windowSize,
    [1820, 1030],
    'EXTEND_TYPE=1 fills screen from WINDOW_POS',
  );
  assert.equal(layout1.textX, 32, 'gameexe:MWND.NNN.MESSAGE_MARGIN.x used for extending window');
  assert.equal(layout1.textY, 33, 'gameexe:MWND.NNN.MESSAGE_MARGIN.y used for extending window');
  assert.equal(layout1.columns, 10);
  assert.equal(layout1.rows, 4);
  assert.equal(layout1.faceHideName, false);
  assert.deepEqual(layout1.nameWindowSize, [111, 22]);

  const defaultLayout = parseMwndLayout(new Map(), 0);
  assert.deepEqual(defaultLayout.windowPos, [7, 727]);
  assert.deepEqual(defaultLayout.windowSize, [1906, 353]);
  assert.deepEqual(defaultLayout.nameWindowSize, [0, 0]);
  assert.equal(defaultLayout.faceHideName, false);
  assert.equal(defaultLayout.columns, 32);
  assert.equal(defaultLayout.rows, 3);
  const extendDefault = parseMwndLayout(
    parseGameexe('#MWND.000.EXTEND_TYPE=1\r\n#MWND.000.WINDOW_POS=100, 50\r\n'),
    0,
  );
  assert.equal(extendDefault.textX, 32, 'index 0 default MESSAGE_MARGIN.x');
  assert.equal(extendDefault.textY, 32, 'index 0 default MESSAGE_MARGIN.y');

  // Runtime message-window selection and colors.
  const state0 = bareW2MessageState(config);
  state0.tableColor = (index) => `c${index}`;
  siglusSelectMessageWindow(state0, 0);
  assert.equal(state0.windowIndex, 0);
  assert.equal(state0.defaultTextSize, 38);
  assert.deepEqual(
    [
      state0.textMetrics.x,
      state0.textMetrics.y,
      state0.textMetrics.rows,
      state0.textMetrics.lineSpace,
    ],
    [100, 120, 5, 18],
    'selectMessageWindow consumes MESSAGE_POS/MOJI_CNT defaults',
  );
  assert.equal(state0.message.style.left, '10px');
  assert.equal(state0.message.style.top, '20px');
  assert.equal(state0.speaker.style.left, '34px');
  assert.equal(state0.speaker.style.top, '52px');
  assert.equal(state0.messageColors.text, 'c7', 'runtime text color from MWND.NNN.MOJI_COLOR');
  assert.equal(state0.messageColors.fuchi, 'c8', 'runtime outline from MWND.NNN.FUCHI_COLOR');
  assert.equal(state0.messageColors.shadow, 'c6', 'runtime shadow from global MWND.SHADOW_COLOR');
  assert.equal(state0.messageColors.nameText, 'c4', 'runtime name color falls back global');

  // FACE_HIDE_NAME hides the separate speaker while faces are shown.
  state0.currentName = 'Speaker';
  state0.hasMessageFaces = true;
  assert.equal(
    siglusDisplayHasSeparateSpeaker(state0),
    false,
    'gameexe:MWND.NNN.FACE_HIDE_NAME hides speaker with visible faces',
  );
  state0.hasMessageFaces = false;
  assert.equal(siglusDisplayHasSeparateSpeaker(state0), true);

  // NAME_WINDOW_SIZE width drives the centered nameplate placement.
  state0.hasMessageFaces = false;
  const nameFrame = {x: 0, y: 0, centerX: 0, centerY: 0};
  state0.nameplate = new FakeW2El('div');
  state0.nameplateFilter = fakeW2Canvas();
  state0.nameplateFrame = fakeW2Canvas();
  state0.wakuAssets = new Map([[0, {config: {}, filterFrame: nameFrame, wakuFrame: nameFrame}]]);
  siglusDisplayUpdateSpeakerVisibility(state0);
  assert.equal(
    state0.nameplateFilter.style.left,
    '-252px',
    'gameexe:MWND.NNN.NAME_WINDOW_SIZE width centers the nameplate (33 - 571/2)',
  );
  assert.equal(state0.nameplateFrame.style.top, '44px', 'nameplate uses NAME_WINDOW_POS.y');

  // Display prepare uses MWND.DEFAULT_MWND_NO for initial window selection.
  const prepared = {};
  const prepState = {
    ...bareW2MessageState(config),
    prepareToneCurves: async () => {},
    prepareFonts: async () => {},
    prepareWakuLayers: async () => {},
    prepareFrameActions: async (wakuIndex) => {
      prepared.waku = wakuIndex;
    },
    setMessageFont: (name) => {
      prepared.font = name;
    },
    selectMessageWindow: (index) => {
      prepared.window = index;
    },
  };
  await siglusDisplayPrepare(prepState);
  assert.equal(
    prepared.window,
    1,
    'gameexe:MWND.DEFAULT_MWND_NO drives siglusDisplayPrepare selection',
  );
  assert.equal(prepared.waku, 0);

  // Real stage.mwnd command dispatch uses configured CLOSE animation defaults.
  const {player, calls} = makePlayer(Object.fromEntries(config));
  assert.equal(await cmd(player, [38, 3, -1, 0, 39]), 275, 'default close anime time');
  assert.equal(await cmd(player, [38, 3, -1, 0, 40]), 4, 'default close anime type');
  assert.equal(await cmd(player, [38, 3, -1, 0, 46]), 275, 'active close anime time default');
  assert.equal(await cmd(player, [38, 3, -1, 0, 38]), 4, 'active close anime type default');
  assert.equal(await cmd(player, [38, 3, -1, 0, 2]), 0, 'close current mwnd');
  assert.deepEqual(
    calls.closeAnime.at(-1),
    {type: 4, time: 275},
    'mwnd close op2 animates with Gameexe CLOSE_ANIME_TYPE/TIME',
  );
  assert.equal(await cmd(player, [38, 3, -1, 0, 35], [90]), 0, 'set close anime time');
  assert.equal(await cmd(player, [38, 3, -1, 0, 46]), 90);
  assert.equal(await cmd(player, [38, 3, -1, 0, 45], [6]), 0, 'set close anime type');
  assert.equal(await cmd(player, [38, 3, -1, 0, 38]), 6);
  assert.equal(await cmd(player, [38, 3, -1, 0, 44]), 0, 'init close anime time');
  assert.equal(await cmd(player, [38, 3, -1, 0, 46]), 275, 'init restores close time from Gameexe');
  assert.equal(await cmd(player, [38, 3, -1, 0, 43]), 0, 'init close anime type');
  assert.equal(await cmd(player, [38, 3, -1, 0, 38]), 4, 'init restores close type from Gameexe');
});

test('w2-lane2-s4 runtime dispatch keys: gameexe:SELBTN.NNN.LINE_WIDTH gameexe:WAKU.NNN.BTN.NNN.POS gameexe:CONFIG.SLEEP.ONOFF gameexe:MSGBK.LOAD_CALL', async (t) => {
  installFakeW2Document(t);
  const config = parseGameexe(
    [
      '#WAKU.000.BTN.000.TYPE="save"',
      '#WAKU.000.BTN.000.FILE="frame00"',
      '#WAKU.000.BTN.000.POS=3, 25, 35',
      '#WAKU.000.BTN.000.CUT_NO=0',
      '#SELBTN.000.BASE_POS=100, 50',
      '#SELBTN.000.REP_POS=0, 20',
      '#SELBTN.000.LINE_WIDTH=150',
      '#SELBTN.000.MAX_Y_CNT=2',
      '#CONFIG.SLEEP.ONOFF=1',
      '#MSGBK.LOAD_CALL="_sys_dialog", "$msgbk_btn_load"',
    ].join('\r\n') + '\r\n',
  );

  // WAKU.NNN.BTN.NNN.POS drives frame-action placement.
  const wakuState = {
    config,
    files: new Map([['g00/frame00.g00', {size: 1}]]),
    signal: new AbortController().signal,
    frameActionsByWaku: new Map(),
    messageButtonStates: new Map(),
    windowIndex: 0,
    activateFrameAction() {},
    onButtonSound() {},
    enterButtonHover() {},
    leaveButtonHover() {},
    resource: async () => ({count: 1}),
    graphic: async (name, cut) => ({
      width: 10,
      height: 20,
      x: 2,
      y: 3,
      centerX: 0,
      centerY: 0,
      image: {name, cut},
      name,
      cut,
    }),
    node: () => fakeW2Canvas(),
    stage: new FakeW2El('div'),
  };
  await siglusPrepareFrameActions(wakuState, 0);
  const wakuEntry = wakuState.frameActionsByWaku.get(0)?.[0];
  assert.ok(wakuEntry, 'WAKU frame action built');
  assert.equal(
    wakuEntry.anchor,
    3,
    'gameexe:WAKU.NNN.BTN.NNN.POS parses anchor component',
  );
  assert.equal(wakuEntry.posX, 25, 'gameexe:WAKU.NNN.BTN.NNN.POS parses x component');
  assert.equal(wakuEntry.posY, 35, 'gameexe:WAKU.NNN.BTN.NNN.POS parses y component');
  assert.deepEqual(
    computeWakuButtonOrigin(
      wakuEntry.anchor,
      [10, 20],
      [800, 200],
      wakuEntry.posX,
      wakuEntry.posY,
      wakuEntry.frameOrigin,
    ),
    {left: 787, top: 188},
    'WAKU BTN POS anchor 3 resolves bottom-right window placement',
  );

  // SELBTN.NNN.LINE_WIDTH drives multi-column choice layout.
  const template = readSelbtnTemplate(config, 0);
  assert.equal(
    template.lineWidth,
    150,
    'gameexe:SELBTN.NNN.LINE_WIDTH parsed into template',
  );
  assert.equal(readSelbtnTemplate(new Map(), 0).lineWidth, 100, 'LINE_WIDTH default 100');
  assert.equal(
    readSelbtnTemplate(new Map([['SELBTN.000.LINE_WIDTH', '-25']]), 0).lineWidth,
    -25,
    'negative LINE_WIDTH stored raw',
  );
  const items = [
    {index: 0, text: 'A', dispFlag: 1, colorMode: 0},
    {index: 1, text: 'B', dispFlag: 1, colorMode: 0},
    {index: 2, text: 'C', dispFlag: 1, colorMode: 0},
  ];
  const placements = layoutSelbtnItems(items, template, 100, 30);
  assert.deepEqual(
    placements.map((placement) => [placement.x, placement.y]),
    [
      [100, 50],
      [100, 70],
      [250, 50],
    ],
    'SELBTN.LINE_WIDTH offsets the second column by 150px',
  );

  // CONFIG.SLEEP.ONOFF reaches Player.systemOption ('SLEEP_ONOFF').
  const sleepPlayer = makePlayer(
    Object.fromEntries(parseGameexe('#CONFIG.SLEEP.ONOFF=1\r\n')),
  ).player;
  assert.equal(
    SiglusPlayer.prototype.systemOption.call(sleepPlayer, 'SLEEP_ONOFF'),
    true,
    'gameexe:CONFIG.SLEEP.ONOFF=1 enables SLEEP_ONOFF',
  );
  sleepPlayer.game.config = parseGameexe('#CONFIG.SLEEP.ONOFF=0\r\n');
  assert.equal(
    SiglusPlayer.prototype.systemOption.call(sleepPlayer, 'SLEEP_ONOFF'),
    false,
    'gameexe:CONFIG.SLEEP.ONOFF=0 disables SLEEP_ONOFF',
  );
  sleepPlayer.game.config = parseGameexe('#CONFIG.SLEEP.ONOFF=2\r\n');
  assert.equal(
    SiglusPlayer.prototype.systemOption.call(sleepPlayer, 'SLEEP_ONOFF'),
    true,
    'CONFIG.SLEEP.ONOFF uses setne(%d) semantics',
  );
  assert.equal(
    SiglusPlayer.prototype.systemOption.call(
      makePlayer(Object.fromEntries(parseGameexe('\r\n'))).player,
      'SLEEP_ONOFF',
    ),
    false,
    'absent CONFIG.SLEEP.ONOFF defaults off',
  );

  // MSGBK.LOAD_CALL: backlog jump invokes the configured system scene call.
  assert.equal(
    config.get('MSGBK.LOAD_CALL'),
    '"_sys_dialog", "$msgbk_btn_load"',
    'gameexe:MSGBK.LOAD_CALL parsed',
  );
  const entries = [
    {name: 'A', text: [{text: 'one'}], voices: []},
    {name: 'B', text: [{text: 'two'}], voices: []},
  ];
  const points = entries.map((_, index) => ({id: `p${index}`, version: 1}));
  const events = [];
  let seenTarget;
  let seenPoint;
  let shows = 0;
  const historyState = {
    game: {config, saveKey: 'w2-lane2-history', pack: {sceneNames: [], commandNames: []}},
    backlog: [...entries],
    historyPoints: new WeakMap(entries.map((entry, index) => [entry, points[index]])),
    msgbackCurrentPoint: points[1],
    scriptMsgBackDisabled: false,
    readSkipEnabled: true,
    autoEnabled: true,
    historyOpen: false,
    replayGeneration: 0,
    controller: new AbortController(),
    display: {
      setScenePaused: (value) => events.push(`paused:${value}`),
      stage: {style: {cursor: 'wait'}},
      showHistory: async (backlog, _play, canJump, focus) => {
        shows++;
        events.push(`show:${shows}:${focus?.name ?? ''}`);
        assert.equal(canJump(backlog[0]), true);
        return shows === 1 ? backlog[0] : undefined;
      },
    },
    callSystemScene: async (key) => {
      events.push(`call:${key}`);
      seenTarget = historyState.historyTarget;
      seenPoint = historyState.historyTargetPoint;
    },
    timeStopped: false,
  };
  await siglusOpenHistory(historyState);
  assert.ok(
    events.includes('call:MSGBK.LOAD_CALL'),
    'MSGBK.LOAD_CALL history jump dispatches the load-call scene',
  );
  assert.equal(seenTarget.history.length, 1, 'history slice stops at the selected entry');
  assert.equal(seenTarget.historyCurrentIndex, 0);
  assert.equal(seenPoint.id, 'p0', 'history target point pinned during LOAD_CALL');
  assert.equal(historyState.historyTarget, undefined, 'historyTarget cleared after LOAD_CALL');
  assert.equal(historyState.readSkipEnabled, false, 'opening history disables read skip');
  assert.equal(historyState.autoEnabled, false, 'opening history disables auto mode');
  assert.equal(historyState.historyOpen, false);
});

// --- Wave 2 Lane 2 slice 5: MWND layout primitives -------------------------
test('w2-lane2-s5 MWND layout primitives: gameexe:MWND.NNN.MOJI_SIZE gameexe:MWND.NNN.MOJI_SPACE gameexe:MWND.NNN.TALK_MARGIN gameexe:MWND.NNN.WAKU_NO gameexe:MWND.NNN.WINDOW_POS gameexe:MWND.NNN.WINDOW_SIZE', async () => {
  const config = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#MWND.CNT=1',
      '#MWND.DEFAULT_MWND_NO=0',
      '#MWND.000.WINDOW_POS=45, 720',
      '#MWND.000.WINDOW_SIZE=800, 200',
      '#MWND.000.MOJI_SIZE=31',
      '#MWND.000.MOJI_SPACE=3, 12',
      '#MWND.000.MOJI_CNT=10, 4',
      '#MWND.000.MESSAGE_POS=100, 120',
      '#MWND.000.TALK_MARGIN=11, 12, 13, 14',
      '#MWND.000.WAKU_NO=0',
      '#WAKU.000.WAKU_FILE="waku_layout"',
    ].join('\r\n') + '\r\n',
  );
  const layout = parseMwndLayout(config, 0);
  assert.equal(layout.mojiSize, 31, 'gameexe:MWND.NNN.MOJI_SIZE feeds layout.mojiSize');
  assert.deepEqual(
    layout.mojiSpace,
    [3, 12],
    'gameexe:MWND.NNN.MOJI_SPACE feeds letter/line spacing',
  );
  assert.equal(layout.textWidth, 340, 'MOJI_SPACE letter spacing widens inline text width');
  assert.equal(layout.textHeight, 172, 'MOJI_SPACE line spacing scales row block height');
  assert.deepEqual(
    layout.talkMargin,
    [11, 12, 13, 14],
    'gameexe:MWND.NNN.TALK_MARGIN feeds layout.talkMargin',
  );
  assert.equal(layout.wakuNo, 0, 'gameexe:MWND.NNN.WAKU_NO feeds layout.wakuNo');
  assert.deepEqual(layout.windowPos, [45, 720], 'gameexe:MWND.NNN.WINDOW_POS feeds layout');
  assert.deepEqual(layout.windowSize, [800, 200], 'gameexe:MWND.NNN.WINDOW_SIZE feeds layout');

  // Runtime display selection consumes the parsed layout and applies styles.
  const state = bareW2MessageState(config);
  siglusSelectMessageWindow(state, 0);
  assert.equal(state.defaultTextSize, 31, 'selectMessageWindow consumes MOJI_SIZE');
  assert.equal(state.textMetrics.spacing, 3, 'text metrics consume MOJI_SPACE spacing');
  assert.equal(state.textMetrics.lineSpace, 12, 'text metrics consume MOJI_SPACE line space');
  assert.equal(state.textMetrics.width, 340, 'text metrics consume computed MOJI_SPACE width');
  assert.equal(state.textMetrics.rows, 4);
  assert.equal(state.text.style.letterSpacing, '3px', 'CSS letterSpacing follows MOJI_SPACE');
  assert.equal(state.message.style.left, '45px', 'window left follows WINDOW_POS.x');
  assert.equal(state.message.style.top, '720px', 'window top follows WINDOW_POS.y');
  assert.equal(state.message.style.width, '800px', 'window width follows WINDOW_SIZE.w');
  assert.equal(state.message.style.height, '200px', 'window height follows WINDOW_SIZE.h');

  // Absent keys retain native presets and drive the same runtime path.
  const defaults = parseMwndLayout(new Map(), 0);
  assert.equal(defaults.mojiSize, 38, 'gameexe:MWND.NNN.MOJI_SIZE absent default 38');
  assert.deepEqual(defaults.mojiSpace, [0, 18], 'gameexe:MWND.NNN.MOJI_SPACE absent default [0,18]');
  assert.deepEqual(defaults.talkMargin, [0, 0, 0, 0], 'TALK_MARGIN absent default all zero');
  assert.equal(defaults.wakuNo, -1, 'gameexe:MWND.NNN.WAKU_NO absent default -1');
  assert.deepEqual(defaults.windowPos, [7, 727], 'gameexe:MWND.NNN.WINDOW_POS absent default [7,727]');
  assert.deepEqual(
    defaults.windowSize,
    [1906, 353],
    'gameexe:MWND.NNN.WINDOW_SIZE absent default [1906,353]',
  );
  const defaultState = bareW2MessageState(new Map());
  siglusSelectMessageWindow(defaultState, 0);
  assert.equal(defaultState.defaultTextSize, 38);
  assert.equal(defaultState.textMetrics.lineSpace, 18);
  assert.equal(defaultState.message.style.left, '7px');
  assert.equal(defaultState.message.style.top, '727px');
  assert.equal(defaultState.message.style.width, '1906px');
  assert.equal(defaultState.message.style.height, '353px');

  // Real stage.mwnd commands read the same Gameexe layout/WAKU selection.
  const {player} = makePlayer(Object.fromEntries(config));
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 80]),
    'waku_layout',
    'gameexe:MWND.NNN.WAKU_NO selects WAKU config for get_waku_file',
  );
  assert.equal(await cmd(player, [38, 3, -1, 0, 70]), 45, 'window_pos.x getter');
  assert.equal(await cmd(player, [38, 3, -1, 0, 71]), 720, 'window_pos.y getter');
  assert.equal(await cmd(player, [38, 3, -1, 0, 72]), 800, 'window_size.w getter');
  assert.equal(await cmd(player, [38, 3, -1, 0, 73]), 200, 'window_size.h getter');
  assert.equal(await cmd(player, [38, 3, -1, 0, 76]), 4, 'moji_cnt rows getter');
  assert.equal(await cmd(player, [38, 3, -1, 0, 77]), 10, 'moji_cnt columns getter');
});

// --- Wave 2 Lane 2 slice 5: MWND name layout and open animation ------------
test('w2-lane2-s5 MWND name layout and animation: gameexe:MWND.NNN.NAME_BRACKET gameexe:MWND.NNN.NAME_EXTEND_TYPE gameexe:MWND.NNN.NAME_MESSAGE_MARGIN gameexe:MWND.NNN.NAME_MESSAGE_POS gameexe:MWND.NNN.NAME_MESSAGE_POS_REP gameexe:MWND.NNN.NAME_MOJI_SIZE gameexe:MWND.NNN.NAME_MOJI_SPACE gameexe:MWND.NNN.NAME_NEWLINE gameexe:MWND.NNN.OPEN_ANIME_TIME', async () => {
  // Fixed-anchor name layout: NAME_MESSAGE_POS_REP shifts the origin and
  // NAME_MESSAGE_POS applies by alignment; TALK/MESSAGE margins stay distinct.
  const fixedConfig = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#MWND.CNT=1',
      '#MWND.000.WINDOW_POS=10, 20',
      '#MWND.000.WINDOW_SIZE=800, 200',
      '#MWND.000.MESSAGE_POS=10, 30',
      '#MWND.000.MOJI_SIZE=20',
      '#MWND.000.MOJI_CNT=40, 5',
      '#MWND.000.MESSAGE_MARGIN=1, 2, 3, 4',
      '#MWND.000.NAME_WINDOW_POS=33, 44',
      '#MWND.000.NAME_WINDOW_SIZE=571, 52',
      '#MWND.000.NAME_WINDOW_ALIGN=0',
      '#MWND.000.NAME_MESSAGE_POS=10, 20',
      '#MWND.000.NAME_MESSAGE_MARGIN=11, 12, 13, 14',
      '#MWND.000.NAME_MESSAGE_POS_REP=5, 7',
      '#MWND.000.NAME_EXTEND_TYPE=0',
      '#MWND.000.NAME_MOJI_SIZE=25',
      '#MWND.000.NAME_MOJI_SPACE=3, 5',
      '#MWND.000.NAME_WAKU_NO=0',
    ].join('\r\n') + '\r\n',
  );
  const fixed = parseMwndLayout(fixedConfig, 0);
  assert.equal(fixed.nameExtendType, 0, 'gameexe:MWND.NNN.NAME_EXTEND_TYPE=0 fixed anchor');
  assert.deepEqual(
    fixed.nameMessageMargin,
    [11, 12, 13, 14],
    'gameexe:MWND.NNN.NAME_MESSAGE_MARGIN override distinct from MESSAGE_MARGIN',
  );
  assert.equal(fixed.nameAnchorX, 48, 'NAME_WINDOW_POS + NAME_MESSAGE_POS_REP + NAME_MESSAGE_POS.x');
  assert.equal(fixed.nameAnchorY, 71, 'NAME_WINDOW_POS + NAME_MESSAGE_POS_REP + NAME_MESSAGE_POS.y');
  assert.equal(fixed.nameMojiSize, 25, 'gameexe:MWND.NNN.NAME_MOJI_SIZE parsed');
  assert.deepEqual(fixed.nameMojiSpace, [3, 5], 'gameexe:MWND.NNN.NAME_MOJI_SPACE parsed');

  const fixedState = bareW2MessageState(fixedConfig);
  siglusSelectMessageWindow(fixedState, 0);
  assert.deepEqual(
    fixedState.speakerMetrics,
    {x: 48, y: 71, align: 0, spacing: 3, size: 25},
    'selectMessageWindow consumes name anchor, NAME_MOJI_SIZE and NAME_MOJI_SPACE',
  );
  assert.equal(fixedState.speaker.style.left, '48px');
  assert.equal(fixedState.speaker.style.top, '71px');
  assert.equal(fixedState.speaker.style.letterSpacing, '3px');

  // NAME_MESSAGE_POS absent and no NAME_WINDOW_POS falls back to
  // [MESSAGE_POS.x, MESSAGE_POS.y - MOJI_SIZE] relative to the window origin.
  const fallbackConfig = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#MWND.CNT=1',
      '#MWND.000.WINDOW_POS=10, 20',
      '#MWND.000.WINDOW_SIZE=800, 200',
      '#MWND.000.MESSAGE_POS=10, 30',
      '#MWND.000.MOJI_SIZE=20',
      '#MWND.000.NAME_DISP_MODE=1',
    ].join('\r\n') + '\r\n',
  );
  const fallback = parseMwndLayout(fallbackConfig, 0);
  assert.equal(fallback.nameAnchorX, 10, 'NAME_MESSAGE_POS default x follows MESSAGE_POS.x');
  assert.equal(
    fallback.nameAnchorY,
    10,
    'gameexe:MWND.NNN.NAME_MESSAGE_POS default y is MESSAGE_POS.y - MOJI_SIZE',
  );
  const fallbackState = bareW2MessageState(fallbackConfig);
  siglusSelectMessageWindow(fallbackState, 0);
  assert.equal(fallbackState.speaker.style.top, '10px');

  // Extending name layout: NAME_EXTEND_TYPE=1 uses NAME_MESSAGE_MARGIN for the
  // anchor instead of NAME_MESSAGE_POS, and speaker placement uses measured
  // name width minus the margin.
  const extendConfig = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#MWND.CNT=1',
      '#MWND.000.WINDOW_POS=10, 20',
      '#MWND.000.WINDOW_SIZE=800, 200',
      '#MWND.000.MESSAGE_POS=10, 30',
      '#MWND.000.MOJI_SIZE=20',
      '#MWND.000.MESSAGE_MARGIN=1, 2, 3, 4',
      '#MWND.000.NAME_WINDOW_POS=33, 44',
      '#MWND.000.NAME_WINDOW_SIZE=571, 52',
      '#MWND.000.NAME_WINDOW_ALIGN=0',
      '#MWND.000.NAME_MESSAGE_POS=999, 888',
      '#MWND.000.NAME_MESSAGE_MARGIN=11, 12, 13, 14',
      '#MWND.000.NAME_EXTEND_TYPE=1',
      '#MWND.000.NAME_MOJI_SIZE=24',
      '#MWND.000.NAME_WAKU_NO=0',
    ].join('\r\n') + '\r\n',
  );
  const extend = parseMwndLayout(extendConfig, 0);
  assert.equal(extend.nameExtendType, 1, 'gameexe:MWND.NNN.NAME_EXTEND_TYPE=1');
  assert.equal(extend.nameAnchorX, 44, 'extending name anchor uses NAME_MESSAGE_MARGIN.left');
  assert.equal(extend.nameAnchorY, 56, 'extending name anchor uses NAME_MESSAGE_MARGIN.top');
  assert.deepEqual(extend.nameMessageMargin, [11, 12, 13, 14]);
  const extendState = bareW2MessageState(extendConfig);
  siglusSelectMessageWindow(extendState, 0);
  extendState.currentName = 'Speaker';
  extendState.hasMessageFaces = false;
  extendState.nameplate = new FakeW2El('div');
  extendState.nameplateFilter = fakeW2Canvas();
  extendState.nameplateFrame = fakeW2Canvas();
  const frame = {x: 0, y: 0, centerX: 0, centerY: 0};
  extendState.wakuAssets = new Map([
    [0, {config: {}, filterFrame: frame, wakuFrame: frame}],
  ]);
  siglusDisplayUpdateSpeakerVisibility(extendState);
  assert.equal(
    extendState.nameplateFilter.style.left,
    '22px',
    'NAME_EXTEND_TYPE=1 places nameplate with measured width minus NAME_MESSAGE_MARGIN.left',
  );
  assert.equal(
    extendState.nameplateFrame.style.top,
    '32px',
    'NAME_EXTEND_TYPE=1 shifts nameplate top by NAME_MESSAGE_MARGIN.top',
  );

  // Inline NAME_DISP_MODE=2 name formatting: bracket wrappers and trailing newline.
  const displayConfig = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#MWND.CNT=1',
      '#MWND.000.WINDOW_POS=10, 20',
      '#MWND.000.WINDOW_SIZE=800, 200',
      '#MWND.000.MESSAGE_POS=10, 30',
      '#MWND.000.MOJI_SIZE=20',
      '#MWND.000.NAME_WINDOW_POS=0, 0',
      '#MWND.000.NAME_MESSAGE_POS=0, 0',
      '#MWND.000.NAME_DISP_MODE=2',
      '#MWND.000.NAME_BRACKET=1',
      '#MWND.000.NAME_NEWLINE=1',
    ].join('\r\n') + '\r\n',
  );
  const displayLayout = parseMwndLayout(displayConfig, 0);
  assert.equal(displayLayout.nameBracket, true, 'gameexe:MWND.NNN.NAME_BRACKET=1');
  assert.equal(displayLayout.nameNewline, true, 'gameexe:MWND.NNN.NAME_NEWLINE=1');
  const displayState = bareW2MessageState(displayConfig);
  const appended = [];
  displayState.append = (text) => appended.push(text);
  siglusSelectMessageWindow(displayState, 0);
  siglusDisplayName(displayState, 'Alice');
  assert.equal(displayState.speaker.textContent, '', 'NAME_DISP_MODE=2 emits inline name');
  assert.deepEqual(
    appended,
    ['【Alice】\n'],
    'NAME_BRACKET/NAME_NEWLINE wrap and terminate the inline speaker name',
  );
  const bareNameConfig = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#MWND.CNT=1',
      '#MWND.000.WINDOW_POS=10, 20',
      '#MWND.000.WINDOW_SIZE=800, 200',
      '#MWND.000.MESSAGE_POS=10, 30',
      '#MWND.000.MOJI_SIZE=20',
      '#MWND.000.NAME_WINDOW_POS=0, 0',
      '#MWND.000.NAME_MESSAGE_POS=0, 0',
      '#MWND.000.NAME_DISP_MODE=2',
      '#MWND.000.NAME_BRACKET=0',
      '#MWND.000.NAME_NEWLINE=0',
    ].join('\r\n') + '\r\n',
  );
  const bareNameState = bareW2MessageState(bareNameConfig);
  const bareAppended = [];
  bareNameState.append = (text) => bareAppended.push(text);
  siglusSelectMessageWindow(bareNameState, 0);
  siglusDisplayName(bareNameState, 'Alice');
  assert.deepEqual(bareAppended, ['Alice'], 'NAME_BRACKET=0/NAME_NEWLINE=0 emit plain name');

  // Name layout defaults.
  const nameDefaults = parseMwndLayout(new Map(), 0);
  assert.equal(nameDefaults.nameMojiSize, 36, 'gameexe:MWND.NNN.NAME_MOJI_SIZE absent default 36');
  assert.deepEqual(
    nameDefaults.nameMojiSpace,
    [0, 0],
    'gameexe:MWND.NNN.NAME_MOJI_SPACE absent default [0,0]',
  );
  assert.equal(nameDefaults.nameExtendType, 0, 'NAME_EXTEND_TYPE absent default 0');
  assert.equal(nameDefaults.nameBracket, false, 'NAME_BRACKET absent default false');
  assert.equal(nameDefaults.nameNewline, false, 'NAME_NEWLINE absent default false');
  assert.deepEqual(nameDefaults.nameMessageMargin, [0, 0, 0, 0]);

  // OPEN_ANIME_TIME/TYPE via parseMwndAnimation and real stage.mwnd dispatch.
  const animeConfig = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#MWND.CNT=1',
      '#MWND.000.WINDOW_POS=10, 20',
      '#MWND.000.WINDOW_SIZE=800, 200',
      '#MWND.000.MESSAGE_POS=10, 30',
      '#MWND.000.MOJI_SIZE=20',
      '#MWND.000.OPEN_ANIME_TYPE=2',
      '#MWND.000.OPEN_ANIME_TIME=420',
      '#MWND.000.CLOSE_ANIME_TYPE=3',
      '#MWND.000.CLOSE_ANIME_TIME=275',
    ].join('\r\n') + '\r\n',
  );
  assert.deepEqual(
    parseMwndAnimation(animeConfig, 0, 'open'),
    {type: 2, time: 420},
    'gameexe:MWND.NNN.OPEN_ANIME_TIME/TYPE parse into open animation',
  );
  assert.deepEqual(parseMwndAnimation(animeConfig, 0, 'close'), {type: 3, time: 275});
  assert.deepEqual(
    parseMwndAnimation(animeConfig, 0, 'open', {type: 9}),
    {type: 9, time: 420},
    'runtime open override preserves OPEN_ANIME_TIME',
  );
  assert.deepEqual(parseMwndAnimation(new Map(), 0, 'open'), {type: 0, time: 0});
  const {player, calls} = makePlayer(Object.fromEntries(animeConfig));
  assert.equal(await cmd(player, [38, 3, -1, 0, 33]), 420, 'default open anime time getter');
  assert.equal(await cmd(player, [38, 3, -1, 0, 36]), 2, 'default open anime type getter');
  assert.equal(await cmd(player, [38, 3, -1, 0, 47]), 420, 'active open anime time getter');
  assert.equal(await cmd(player, [38, 3, -1, 0, 39]), 275, 'default close anime time getter');
  assert.equal(await cmd(player, [38, 3, -1, 0, 1]), 0, 'open current mwnd');
  assert.deepEqual(
    calls.openMessage.at(-1),
    {type: 2, time: 420},
    'mwnd open command animates with OPEN_ANIME_TYPE/TIME',
  );
});

// --- Wave 2 Lane 2 slice 5: colors/layers/backlog/novel/vertical/MSGBK ----
test('w2-lane2-s5 MWND colors, layers, backlog and history: gameexe:MWND.NNN.SHADOW_COLOR gameexe:MWND.SHADOW_COLOR gameexe:MWND.SHADOW_LAYER_REP gameexe:MWND.NNN.MSG_BACK_INSERT_NL gameexe:MWND.NNN.NOVEL_MODE gameexe:TATEYOKO_MODE gameexe:MSGBK.MOJI_CNT', () => {
  const config = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#MWND.CNT=1',
      '#MWND.DEFAULT_MWND_NO=0',
      '#MWND.MOJI_COLOR=4',
      '#MWND.SHADOW_COLOR=6',
      '#MWND.FUCHI_COLOR=5',
      '#MWND.000.MOJI_COLOR=7',
      '#MWND.000.SHADOW_COLOR=8',
      '#MWND.000.FUCHI_COLOR=9',
      '#MWND.SHADOW_LAYER_REP=35',
      '#MWND.FUCHI_LAYER_REP=45',
      '#MWND.MOJI_LAYER_REP=55',
      '#MWND.WAKU_LAYER_REP=17',
      '#MWND.000.WINDOW_POS=10, 20',
      '#MWND.000.WINDOW_SIZE=800, 200',
      '#MWND.000.MESSAGE_POS=10, 30',
      '#MWND.000.MOJI_SIZE=20',
      '#MWND.000.MOJI_CNT=10, 4',
      '#MWND.000.MSG_BACK_INSERT_NL=0',
      '#MWND.000.NOVEL_MODE=1',
      '#TATEYOKO_MODE=0',
      '#MSGBK.WINDOW_POS=44, 55',
      '#MSGBK.WINDOW_SIZE=1280, 720',
      '#MSGBK.DISP_MARGIN=000, 40, 160, 40',
      '#MSGBK.MOJI_CNT=29, 18',
      '#MSGBK.MOJI_SIZE=26',
      '#MSGBK.MOJI_SPACE=0, 10',
      '#MSGBK.MESSAGE_POS=240',
    ].join('\r\n') + '\r\n',
  );
  const palette = parseMwndColors(config, 0);
  assert.equal(palette.mojiColor, 7);
  assert.equal(palette.shadowColor, 8, 'gameexe:MWND.NNN.SHADOW_COLOR overrides shadow palette');
  assert.equal(palette.fuchiColor, 9);
  assert.equal(palette.nameMojiColor, 4, 'name color falls back to global MWND.MOJI_COLOR');
  assert.equal(palette.nameShadowColor, 6, 'name shadow falls back to global MWND.SHADOW_COLOR');
  assert.equal(palette.nameFuchiColor, 5);
  const colorState = bareW2MessageState(config);
  colorState.tableColor = (index) => `c${index}`;
  siglusSelectMessageWindow(colorState, 0);
  assert.equal(colorState.messageColors.text, 'c7');
  assert.equal(
    colorState.messageColors.shadow,
    'c8',
    'selectMessageWindow consumes per-window SHADOW_COLOR',
  );
  assert.equal(colorState.messageColors.fuchi, 'c9');
  assert.equal(colorState.messageColors.nameText, 'c4');
  assert.equal(colorState.messageColors.nameShadow, 'c6');
  const globalOnly = parseGameexe(
    ['#MWND.MOJI_COLOR=4', '#MWND.SHADOW_COLOR=6', '#MWND.FUCHI_COLOR=5'].join('\r\n') + '\r\n',
  );
  assert.equal(
    parseMwndColors(globalOnly, 0).shadowColor,
    6,
    'gameexe:MWND.SHADOW_COLOR global fallback palette',
  );
  // History layout fallback also consumes global MWND.SHADOW_COLOR.
  const historyColorLayout = siglusHistoryLayout(globalOnly, (index) => `c${index}`);
  assert.equal(
    historyColorLayout.shadowColor,
    'c6',
    'gameexe:MWND.SHADOW_COLOR supplies MSGBK shadow fallback palette',
  );
  assert.match(
    historyColorLayout.normalShadow,
    /2px 2px 0 c6/,
    'global MWND.SHADOW_COLOR reaches history text-shadow',
  );

  const orders = parseLayerOrders(config);
  assert.equal(
    orders.shadowLayerRep,
    35,
    'gameexe:MWND.SHADOW_LAYER_REP resolves shadow layer offset distinct from FUCHI_LAYER_REP',
  );
  assert.equal(orders.fuchiLayerRep, 45);
  assert.equal(orders.mojiLayerRep, 55);
  assert.equal(
    parseLayerOrders(new Map()).shadowLayerRep,
    30,
    'gameexe:MWND.SHADOW_LAYER_REP absent default 30',
  );

  // MSG_BACK_INSERT_NL parser default/override + history layout + backlog merge.
  const layout = parseMwndLayout(config, 0);
  assert.equal(
    layout.msgBackInsertNl,
    false,
    'gameexe:MWND.NNN.MSG_BACK_INSERT_NL=0 disables backlog newline insertion',
  );
  assert.equal(
    parseMwndLayout(new Map(), 0).msgBackInsertNl,
    true,
    'gameexe:MWND.NNN.MSG_BACK_INSERT_NL absent default true',
  );
  assert.equal(parseMwndLayout(parseGameexe('#MWND.000.MSG_BACK_INSERT_NL=2\r\n'), 0).msgBackInsertNl, true);
  assert.equal(
    siglusHistoryLayout(config, () => undefined).msgBackInsertNl,
    false,
    'history layout consumes MWND.000.MSG_BACK_INSERT_NL via MWND.DEFAULT_MWND_NO',
  );
  const {player: mergePlayer} = makePlayer(Object.fromEntries(config));
  mergePlayer.addHistory({name: 'Alice', text: [{text: 'L1'}], voices: []});
  mergePlayer.addHistory({name: 'Alice', text: [{text: 'L2'}], voices: []});
  assert.equal(
    mergePlayer.backlog.length,
    1,
    'MSG_BACK_INSERT_NL=0 merges consecutive same-speaker backlog entries',
  );
  assert.equal(mergePlayer.backlog[0].text.length, 2);
  const {player: newlinePlayer} = makePlayer();
  newlinePlayer.addHistory({name: 'Alice', text: [{text: 'L1'}], voices: []});
  newlinePlayer.addHistory({name: 'Alice', text: [{text: 'L2'}], voices: []});
  assert.equal(
    newlinePlayer.backlog.length,
    2,
    'default MSG_BACK_INSERT_NL=true keeps separate same-speaker entries',
  );

  // NOVEL_MODE=1 preserves prior page text in beginMessage; =0 clears it.
  assert.equal(layout.novelMode, true, 'gameexe:MWND.NNN.NOVEL_MODE=1');
  assert.equal(parseMwndLayout(new Map(), 0).novelMode, false, 'NOVEL_MODE absent default false');
  const {player: novelPlayer, display: novelDisplay, calls: novelCalls} = makePlayer(
    Object.fromEntries(config),
  );
  let novelClears = 0;
  novelDisplay.clearText = () => {
    novelClears++;
  };
  novelDisplay.prepareOpenAnimation = (anime) => novelCalls.openMessage.push(anime);
  novelPlayer.beginMessage();
  assert.equal(novelClears, 0, 'NOVEL_MODE=1 preserves prior text in beginMessage');
  assert.equal(novelPlayer.pendingText, true);
  assert.equal(novelPlayer.pageCharacters, 0);
  assert.equal(novelPlayer.revealWholePage, false);
  const clearConfig = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#MWND.CNT=1',
      '#MWND.000.WINDOW_POS=10, 20',
      '#MWND.000.WINDOW_SIZE=800, 200',
      '#MWND.000.MESSAGE_POS=10, 30',
      '#MWND.000.MOJI_SIZE=20',
      '#MWND.000.NOVEL_MODE=0',
    ].join('\r\n') + '\r\n',
  );
  const {player: clearPlayer, display: clearDisplay} = makePlayer(
    Object.fromEntries(clearConfig),
  );
  let clearCalls = 0;
  clearDisplay.clearText = () => {
    clearCalls++;
  };
  clearDisplay.prepareOpenAnimation = () => {};
  clearPlayer.beginMessage();
  assert.equal(clearCalls, 1, 'NOVEL_MODE=0 clears prior text in beginMessage');

  // TATEYOKO_MODE=1 swaps text width/height and writes vertical-rl; =0/2 is horizontal.
  const verticalConfig = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#MWND.CNT=1',
      '#MWND.000.WINDOW_POS=10, 20',
      '#MWND.000.WINDOW_SIZE=800, 200',
      '#MWND.000.MESSAGE_POS=10, 30',
      '#MWND.000.MOJI_SIZE=20',
      '#MWND.000.MOJI_SPACE=2, 5',
      '#MWND.000.MOJI_CNT=10, 4',
      '#TATEYOKO_MODE=1',
    ].join('\r\n') + '\r\n',
  );
  const vertical = parseMwndLayout(verticalConfig, 0);
  assert.equal(vertical.vertical, true, 'gameexe:TATEYOKO_MODE=1 enables vertical flow');
  assert.equal(vertical.textWidth, 100, 'vertical text width is the row block (4*(20+5))');
  assert.equal(vertical.textHeight, 220, 'vertical text height is the inline column (10*(20+2))');
  const verticalState = bareW2MessageState(verticalConfig);
  siglusSelectMessageWindow(verticalState, 0);
  assert.equal(verticalState.text.style.writingMode, 'vertical-rl');
  assert.equal(verticalState.text.style.width, '100px');
  assert.equal(verticalState.text.style.height, '220px');
  const horizontalConfig = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#MWND.CNT=1',
      '#MWND.000.WINDOW_POS=10, 20',
      '#MWND.000.WINDOW_SIZE=800, 200',
      '#MWND.000.MESSAGE_POS=10, 30',
      '#MWND.000.MOJI_SIZE=20',
      '#MWND.000.MOJI_SPACE=2, 5',
      '#MWND.000.MOJI_CNT=10, 4',
      '#TATEYOKO_MODE=2',
    ].join('\r\n') + '\r\n',
  );
  const horizontal = parseMwndLayout(horizontalConfig, 0);
  assert.equal(horizontal.vertical, false, 'TATEYOKO_MODE=2 remains horizontal');
  assert.equal(horizontal.textWidth, 220);
  assert.equal(horizontal.textHeight, 100);
  const horizontalState = bareW2MessageState(horizontalConfig);
  siglusSelectMessageWindow(horizontalState, 0);
  assert.equal(horizontalState.text.style.writingMode, '');
  assert.equal(horizontalState.text.style.width, '220px');
  assert.equal(horizontalState.text.style.height, '100px');

  // MSGBK.MOJI_CNT drives history layout columns/rows and scroll extent.
  const history = siglusHistoryLayout(config, () => undefined);
  assert.equal(history.columns, 29, 'gameexe:MSGBK.MOJI_CNT columns parsed');
  assert.equal(history.rows, 18, 'gameexe:MSGBK.MOJI_CNT rows parsed');
  assert.equal(history.scrollWidth, 994, 'MSGBK.MOJI_CNT columns widen history scroll width');
  assert.equal(history.scrollHeight, 520, 'MSGBK DISP_MARGIN/height drive scroll height');
  const historyDefaults = siglusHistoryLayout(new Map(), () => undefined);
  assert.equal(historyDefaults.columns, 20, 'MSGBK.MOJI_CNT absent default columns 20');
  assert.equal(historyDefaults.rows, 15, 'MSGBK.MOJI_CNT absent default rows 15');
});

// --- Wave 2 Lane 2 slice 5: NAMAE / OBJBTNGROUP.CNT / OBJECT range / WAKU --
test('w2-lane2-s5 Gameexe containers and runtime flags: gameexe:NAMAE gameexe:OBJBTNGROUP.CNT gameexe:OBJECT.000-127.SAVE gameexe:WAKU.NNN.FILTER_COLOR', async () => {
  // NAMAE is repeatable; every NAMAE / NAMAE.nnn declaration is preserved in
  // config.nameEntries while the raw map keeps the latest exact-key value.
  const namesConfig = parseGameexe(
    [
      '#NAMAE = "？？？／甲", "？？？"',
      '#NAMAE.1 = "？？？／乙", "乙"',
      '#NAMAE = "？？？／丙", "丙"',
    ].join('\r\n') + '\r\n',
  );
  assert.deepEqual(
    namesConfig.nameEntries,
    ['"？？？／甲", "？？？"', '"？？？／乙", "乙"', '"？？？／丙", "丙"'],
    'gameexe:NAMAE preserves repeated NAMAE/NAMAE.nnn alias declarations',
  );
  assert.equal(namesConfig.get('NAMAE'), '"？？？／丙", "丙"');
  assert.equal(namesConfig.get('NAMAE.1'), '"？？？／乙", "乙"');

  // OBJBTNGROUP.CNT parses case-insensitively/spaced-dot and is a capacity
  // hint: dynamic button group state still starts and activates normally.
  const groupConfig = parseGameexe('#objbtngroup . cnt = 4\r\n');
  assert.equal(
    groupConfig.get('OBJBTNGROUP.CNT'),
    '4',
    'gameexe:OBJBTNGROUP.CNT resolves canonical upper-case key from Gameexe text',
  );
  const {player: groupPlayer} = makePlayer(Object.fromEntries(parseGameexe('#OBJBTNGROUP.CNT=0\r\n')));
  assert.equal(await cmd(groupPlayer, [38, 6, -1, 2, 2]), 0, 'objbtngroup start op handled');
  assert.equal(
    groupPlayer.activeGroups.has(2),
    true,
    'OBJBTNGROUP.CNT=0 capacity hint still allows dynamic group activation',
  );

  // OBJECT.000-127.SAVE inclusive range plus later single-key overrides, and
  // real save-slot object persistence filtering via SiglusPlayer.prototype.
  const objectConfig = parseGameexe(
    [
      '#OBJECT.CNT=128',
      '#OBJECT.000-127.SAVE=0',
      '#OBJECT.127.SAVE=1',
      '#OBJECT.005.SAVE=1',
      '#OBJECT.005.SAVE=0',
      '#OBJECT.010-012.SAVE=1',
      '#OBJECT.011.SAVE=0',
    ].join('\r\n') + '\r\n',
  );
  const noSave = parseNoSaveObjectIds(objectConfig);
  assert.equal(
    noSave.size,
    125,
    'gameexe:OBJECT.000-127.SAVE range plus single-slot overrides yield 125 no-save slots',
  );
  assert.equal(noSave.has(127), false, 'later OBJECT.127.SAVE=1 restores slot 127');
  assert.equal(noSave.has(5), true, 'later OBJECT.005.SAVE=0 re-marks slot 5 no-save');
  assert.equal(noSave.has(10), false, 'later OBJECT.010-012.SAVE=1 removes slot 10');
  assert.equal(noSave.has(11), true, 'later OBJECT.011.SAVE=0 re-marks slot 11 no-save');
  assert.equal(noSave.has(12), false, 'slots 10..12 range removal applied');
  assert.equal(noSave.has(0), true, 'range start 0 is in no-save set');
  const objectPlayer = Object.assign(Object.create(SiglusPlayer.prototype), {
    game: {config: objectConfig},
  });
  assert.equal(objectPlayer.objectPersisted(0), false, 'range no-save hides slot 0');
  assert.equal(objectPlayer.objectPersisted(5), false, 're-marked no-save slot 5 hidden');
  assert.equal(objectPlayer.objectPersisted(10), true, 'overridden slot 10 persisted');
  assert.equal(objectPlayer.objectPersisted(11), false, 're-marked no-save slot 11 hidden');
  assert.equal(objectPlayer.objectPersisted(12), true, 'slot 12 persisted');
  assert.equal(objectPlayer.objectPersisted(126), false, 'range end 126 hidden');
  assert.equal(objectPlayer.objectPersisted(127), true, 'restored slot 127 persisted');

  // WAKU.NNN.FILTER_COLOR quad preset and byte truncation.
  const wakuConfig = parseGameexe(
    [
      '#WAKU.000.FILTER_FILE="filter0"',
      '#WAKU.000.WAKU_FILE="waku0"',
      '#WAKU.000.FILTER_COLOR=300, -1, 10, 40',
      '#WAKU.001.FILTER_COLOR=1, 2',
    ].join('\r\n') + '\r\n',
  );
  assert.deepEqual(
    parseWakuConfig(new Map(), 0).filterColor,
    [0, 0, 255, 128],
    'gameexe:WAKU.NNN.FILTER_COLOR absent preset [0,0,255,128]',
  );
  const waku = parseWakuConfig(wakuConfig, 0);
  assert.deepEqual(
    waku.filterColor,
    [44, 255, 10, 40],
    'gameexe:WAKU.NNN.FILTER_COLOR byte-truncates each written quad component',
  );
  assert.equal(waku.filterFile, 'filter0');
  assert.equal(waku.wakuFile, 'waku0');
  assert.deepEqual(
    parseWakuConfig(wakuConfig, 1).filterColor,
    [0, 0, 255, 128],
    'partial FILTER_COLOR retains the full preset quad',
  );
});

// --- Wave 2 Lane 2 slice 6: OBJECT flags / capacity / SE / history / UI -----

function installW2CaptureGlobals(t) {
  const ops = [];
  class CaptureCanvas {
    constructor() {
      this.width = 0;
      this.height = 0;
      this.style = {};
      this.context = {
        clearRect() {},
        fillRect() {},
        drawImage(...args) {
          ops.push(['drawImage', ...args]);
        },
        save() {},
        restore() {},
      };
    }
    getContext() {
      return this.context;
    }
    toDataURL(type, quality) {
      return `data:${type};q=${quality ?? ''};${this.width}x${this.height}`;
    }
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: (tag) => (tag === 'canvas' ? new CaptureCanvas() : new FakeW2El(tag)),
      createTextNode: (text) => ({data: text, nodeType: 3, parent: null}),
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  return {CaptureCanvas, ops};
}

function makeW2HistoryFixture(config) {
  const appended = [];
  const sounds = [];
  const drawn = [];
  const played = [];
  const graphicCalls = [];
  const controller = new AbortController();
  const state = {
    config,
    files: new Map([
      ['g00/bg_hist.g00', {}],
      ['g00/slider.g00', {}],
    ]),
    width: 1920,
    height: 1080,
    signal: controller.signal,
    stage: {ownerDocument: {getSelection: () => ({isCollapsed: true})}},
    systemLayer: {append: (el) => appended.push(el)},
    message: {style: {fontFamily: 'sans-serif'}},
    setSystemInput() {},
    preserveStageFocus(fn) {
      fn();
    },
    tableColor: (index) => `c${index}`,
    onButtonSound: (se, kind) => sounds.push([se, kind]),
    node: () => fakeW2Canvas(drawn),
    graphic: async (name, cut = 0) => {
      graphicCalls.push([name, cut]);
      return {
        image: {name, cut},
        width: 10,
        height: 20,
        x: 0,
        y: 0,
        centerX: 0,
        centerY: 0,
        name,
        cut,
      };
    },
    resource: async () => ({count: 8}),
  };
  return {state, appended, sounds, drawn, played, graphicCalls, controller};
}

function syntheticToneCurveBytes() {
  const offset = 8 + 256 * 4;
  const plainSize = 0x40 + 3 * 256;
  const bytes = new Uint8Array(offset + plainSize);
  const view = new DataView(bytes.buffer);
  view.setInt32(4, 1, true);
  view.setUint32(8, offset, true);
  view.setUint32(offset, 0, true);
  const first = offset + 0x40;
  for (let i = 0; i < 256; i++) {
    bytes[first + i] = i;
    bytes[first + 256 + i] = 255 - i;
    bytes[first + 512 + i] = (i * 2) & 0xff;
  }
  return bytes;
}

function makeHistoryPageState(config) {
  let serial = 0;
  const state = {
    game: {config, saveKey: 'w2-lane2-history-page', files: new Map(), pack: {propertyNames: []}},
    root: {dataset: {}, dispatchEvent: () => true},
    controller: new AbortController(),
    display: {
      messageWindow: 0,
      finishMessageSlide() {},
      saveMessage: () => ({index: 0, text: [{text: 'hi'}], textColors: []}),
      captureThumbnail: () => 'thumb',
    },
    audio: {stop() {}},
    vm: {frames: []},
    objectsDirty: false,
    pendingText: false,
    pageReadFlags: [],
    pageAlreadyRead: false,
    pageVoices: [],
    readFlags: new Map(),
    readFlagsDirty: false,
    skipping: false,
    skipUnread: false,
    skipTriggerArmed: false,
    messageFaces: new Map(),
    backlog: [],
    historyPoints: new WeakMap(),
    historyNext: false,
    saveHistory: [],
    lastSaveHistoryTime: -Infinity,
    pages: 0,
    syscomMenus: {SAVE: [true, true], LOAD: [true, true]},
    scriptAutoSavePointDisabled: false,
    scriptHistoryRecordingDisabled: false,
    scriptKoeDontStopOn: false,
    scriptKoeDontStopOff: true,
    keyWaitDisabled: true,
    autoModeMojiCnt: 0,
    lastKoeNo: -1,
    lastKoeChar: -1,
    replayGeneration: 0,
    trace: () => {},
    tracePage: () => {},
    captureSave: () => ({vm: {frames: []}, marker: ++serial}),
    attachHistoryToSave: (base) => ({...base, attached: true}),
  };
  return state;
}

test('w2-lane2-s6 OBJECT use/save/space_hide Gameexe flags drive persistence and display: gameexe:OBJECT.000-127.USE gameexe:OBJECT.000-309.SAVE gameexe:OBJECT.000-309.USE gameexe:OBJECT.000-399.SAVE gameexe:OBJECT.000-399.USE gameexe:OBJECT.000-511.SAVE gameexe:OBJECT.000-511.USE gameexe:OBJECT.35-38.SPACE_HIDE gameexe:OBJECT.60-62.SPACE_HIDE gameexe:OBJECT.NNN.SAVE gameexe:OBJECT.NNN.SPACE_HIDE', async (t) => {
  // OBJECT.000-127.USE: range no-use, later single-slot USE=1 removes slot 10.
  const use127Config = parseGameexe(
    [
      '#OBJECT.CNT=128',
      '#OBJECT.000-127.USE=0',
      '#OBJECT.010.USE=1',
    ].join('\r\n') + '\r\n',
  );
  const use127 = parseObjectFlags(use127Config);
  assert.equal(use127.noUse.size, 127, 'gameexe:OBJECT.000-127.USE hides 127 slots');
  assert.equal(use127.noUse.has(0), true, 'range start 0 is no-use');
  assert.equal(use127.noUse.has(10), false, 'later OBJECT.010.USE=1 restores slot 10');
  assert.equal(use127.noUse.has(127), true, 'range end 127 is no-use');
  const use127State = {game: {config: use127Config}};
  assert.equal(siglusObjectPersisted(use127State, 0), false, 'USE=0 blocks save capture');
  assert.equal(siglusObjectPersisted(use127State, 10), true, 'USE=1 override persists');

  // OBJECT.000-309.SAVE: save-slot persistence gate for the 310-slot range.
  const save309Config = parseGameexe(
    [
      '#OBJECT.CNT=310',
      '#OBJECT.000-309.SAVE=0',
      '#OBJECT.005.SAVE=1',
    ].join('\r\n') + '\r\n',
  );
  const save309 = parseObjectFlags(save309Config);
  assert.equal(save309.noSave.size, 309, 'gameexe:OBJECT.000-309.SAVE hides 309 slots');
  assert.equal(save309.noSave.has(0), true);
  assert.equal(save309.noSave.has(5), false, 'single-slot SAVE=1 override persists');
  assert.equal(save309.noSave.has(309), true, 'range end 309 is no-save');
  assert.equal(siglusObjectPersisted({game: {config: save309Config}}, 309), false);
  assert.equal(siglusObjectPersisted({game: {config: save309Config}}, 5), true);

  // OBJECT.000-309.USE: USE=0 writes no-use, not no-save, for 310 slots.
  const use309Config = parseGameexe(
    [
      '#OBJECT.CNT=310',
      '#OBJECT.000-309.USE=0',
    ].join('\r\n') + '\r\n',
  );
  const use309 = parseObjectFlags(use309Config);
  assert.equal(use309.noUse.size, 310, 'gameexe:OBJECT.000-309.USE marks 310 slots no-use');
  assert.equal(use309.noSave.size, 0, 'USE range does not populate no-save');
  assert.equal(use309.noUse.has(309), true, 'range end 309 is no-use');
  assert.equal(siglusObjectPersisted({game: {config: use309Config}}, 123), false);

  // OBJECT.000-399.SAVE: inclusive 400-slot range includes slot 399.
  const save399Config = parseGameexe(
    [
      '#OBJECT.CNT=400',
      '#OBJECT.000-399.SAVE=0',
      '#OBJECT.005.SAVE=1',
    ].join('\r\n') + '\r\n',
  );
  const save399 = parseObjectFlags(save399Config);
  assert.equal(save399.noSave.size, 399, 'gameexe:OBJECT.000-399.SAVE yields 399 no-save slots');
  assert.equal(save399.noSave.has(0), true);
  assert.equal(save399.noSave.has(5), false);
  assert.equal(save399.noSave.has(398), true);
  assert.equal(save399.noSave.has(399), true, 'inclusive loop includes final slot 399');

  // OBJECT.000-399.USE: USE=0 range parsed into no-use for all 400 slots.
  const use399Config = parseGameexe(
    [
      '#OBJECT.CNT=400',
      '#OBJECT.000-399.USE=0',
    ].join('\r\n') + '\r\n',
  );
  const use399 = parseObjectFlags(use399Config);
  assert.equal(use399.noUse.size, 400, 'gameexe:OBJECT.000-399.USE marks 400 slots no-use');
  assert.equal(use399.noUse.has(0), true);
  assert.equal(use399.noUse.has(399), true);
  assert.equal(use399.noSave.size, 0);

  // OBJECT.000-511.SAVE: OBJECT.CNT=512 is accepted and 512 slots cached.
  const save511Config = parseGameexe(
    [
      '#OBJECT.CNT=512',
      '#OBJECT.000-511.SAVE=0',
    ].join('\r\n') + '\r\n',
  );
  const save511 = parseObjectFlags(save511Config);
  assert.equal(save511.noSave.size, 512, 'gameexe:OBJECT.000-511.SAVE yields 512 no-save slots');
  assert.equal(save511.noSave.has(0), true);
  assert.equal(save511.noSave.has(511), true, 'range end 511 is no-save');
  assert.equal(siglusObjectPersisted({game: {config: save511Config}}, 511), false);

  // OBJECT.000-511.USE: valid range covers 512 slots, while last==CNT is rejected.
  const use511Config = parseGameexe(
    [
      '#OBJECT.CNT=512',
      '#OBJECT.000-511.USE=0',
    ].join('\r\n') + '\r\n',
  );
  const use511 = parseObjectFlags(use511Config);
  assert.equal(use511.noUse.size, 512, 'gameexe:OBJECT.000-511.USE marks 512 slots no-use');
  assert.equal(use511.noUse.has(0), true);
  assert.equal(use511.noUse.has(511), true);
  const oobUse = parseObjectFlags(
    parseGameexe(
      [
        '#OBJECT.CNT=512',
        '#OBJECT.000-512.USE=0',
      ].join('\r\n') + '\r\n',
    ),
  );
  assert.equal(oobUse.noUse.size, 0, 'range ending at OBJECT.CNT (512) is rejected');
  const oobNoSave = parseNoSaveObjectIds(
    parseGameexe(
      [
        '#OBJECT.CNT=128',
        '#OBJECT.000-128.SAVE=0',
      ].join('\r\n') + '\r\n',
    ),
  );
  assert.equal(oobNoSave.size, 0, 'range ending at OBJECT.CNT (128) is rejected for SAVE');

  // OBJECT.35-38.SPACE_HIDE and OBJECT.60-62.SPACE_HIDE range parsing + overrides.
  const spaceConfig = parseGameexe(
    [
      '#OBJECT.CNT=128',
      '#OBJECT.35-38.SPACE_HIDE=1',
      '#OBJECT.036.SPACE_HIDE=0',
      '#OBJECT.60-62.SPACE_HIDE=1',
      '#OBJECT.062.SPACE_HIDE=0',
    ].join('\r\n') + '\r\n',
  );
  const spaceIds = parseSpaceHideObjectIds(spaceConfig);
  assert.deepEqual(
    [...spaceIds].sort((a, b) => a - b),
    [35, 37, 38, 60, 61],
    'gameexe:OBJECT.35-38.SPACE_HIDE and gameexe:OBJECT.60-62.SPACE_HIDE ranges with overrides',
  );

  // Real compositor consumer: space-hide slots stay hidden while message hidden
  // and become visible when message display returns; DOM tags are observable.
  installFakeW2Document(t);
  const previousButton = Object.getOwnPropertyDescriptor(globalThis, 'HTMLButtonElement');
  Object.defineProperty(globalThis, 'HTMLButtonElement', {
    configurable: true,
    value: class FakeButtonElement {},
  });
  t.after(() => {
    if (previousButton) Object.defineProperty(globalThis, 'HTMLButtonElement', previousButton);
    else delete globalThis.HTMLButtonElement;
  });
  const compositorState = {
    config: spaceConfig,
    spaceHideIds: spaceIds,
    messageDisplayed: false,
    width: 200,
    height: 100,
    root: {dataset: {}},
    signal: new AbortController().signal,
    node: () => fakeW2Canvas(),
    tableColor: () => undefined,
    fontFamily: () => 'sans-serif',
    preserveStageFocus(fn) {
      fn();
    },
    clearStageEffects() {},
    presentStage: async () => {},
    placeStageRectangles() {},
    replaceLayer: async () => {},
  };
  const frame = {image: {}, width: 20, height: 20, x: 0, y: 0, centerX: 0, centerY: 0};
  const drawSlots = [34, 35, 36, 37, 38, 59, 60, 61, 62];
  const page = await siglusDrawObjects(
    compositorState,
    drawSlots.map((slotId) => ({
      name: `sprite-${slotId}`,
      frames: [frame],
      visible: true,
      pattern: 0,
      slotId,
    })),
    () => {},
  );
  const hiddenSlots = page.children
    .filter((el) => el.style.visibility === 'hidden')
    .map((el) => Number(el.dataset.siglusObjectId));
  assert.deepEqual(
    hiddenSlots.sort((a, b) => a - b),
    [35, 37, 38, 60, 61],
    'space-hide slots hidden through real compositor while message hidden',
  );
  const slot60 = page.children.find((el) => Number(el.dataset.siglusObjectId) === 60);
  assert.equal(slot60.dataset.siglusSpaceHide, '1', 'static space-hide slot tags dataset');
  assert.equal(
    page.children.find((el) => Number(el.dataset.siglusObjectId) === 36).dataset.siglusSpaceHide,
    undefined,
    'override-disabled slot is not space-hide tagged',
  );

  // OBJECT.NNN.SAVE: single-slot key and override ordering.
  const singleSaveConfig = parseGameexe(
    [
      '#OBJECT.010.SAVE=0',
      '#OBJECT.011.SAVE=1',
      '#OBJECT.012.SAVE=0',
    ].join('\r\n') + '\r\n',
  );
  const singleSave = parseObjectFlags(singleSaveConfig);
  assert.deepEqual(
    [...singleSave.noSave].sort((a, b) => a - b),
    [10, 12],
    'gameexe:OBJECT.NNN.SAVE single-slot keys apply only to their own ids',
  );
  assert.equal(singleSave.noSave.has(0), false, 'single key slot 10 does not affect slot 0');
  assert.equal(siglusObjectPersisted({game: {config: singleSaveConfig}}, 0), true);

  // OBJECT.NNN.SPACE_HIDE: value 1 adds, value 0 removes single slot.
  const singleSpaceConfig = parseGameexe(
    [
      '#OBJECT.005.SPACE_HIDE=1',
      '#OBJECT.006.SPACE_HIDE=0',
    ].join('\r\n') + '\r\n',
  );
  assert.deepEqual(
    [...parseSpaceHideObjectIds(singleSpaceConfig)],
    [5],
    'gameexe:OBJECT.NNN.SPACE_HIDE toggles exact slots',
  );
});

test('w2-lane2-s6 capacity and history Gameexe keys drive runtime: gameexe:PCMCH.CNT gameexe:PCMEVENT.CNT gameexe:QUAKE.CNT gameexe:SAVE_HISTORY.CNT gameexe:SCREEN_SIZE', async (t) => {
  const config = parseGameexe(
    [
      '#SCREEN_SIZE=1280, 720',
      '#PCMCH.CNT=0',
      '#PCMEVENT.CNT=0',
      '#QUAKE.CNT=0',
      '#SAVE_HISTORY.CNT=2',
      '#MWND.CNT=1',
      '#MWND.000.WINDOW_POS=100, 50',
      '#MWND.000.EXTEND_TYPE=1',
    ].join('\r\n') + '\r\n',
  );

  // SCREEN_SIZE feeds extending MWND window dimensions through parseMwndLayout.
  const layout = parseMwndLayout(config, 0);
  assert.deepEqual(
    layout.windowSize,
    [1180, 670],
    'gameexe:SCREEN_SIZE supplies screen W/H for EXTEND_TYPE=1 window size',
  );
  assert.deepEqual(
    parseMwndLayout(new Map(), 0).windowSize,
    [1906, 353],
    'absent SCREEN_SIZE keeps the fixed 1920x1080-derived fallback',
  );
  const extendedSize = parseMwndLayout(
    parseGameexe(
      [
        '#SCREEN_SIZE=1600, 900',
        '#MWND.CNT=1',
        '#MWND.000.WINDOW_POS=200, 100',
        '#MWND.000.EXTEND_TYPE=1',
      ].join('\r\n') + '\r\n',
    ),
    0,
  );
  assert.deepEqual(extendedSize.windowSize, [1400, 800], 'SCREEN_SIZE override drives size');

  // PCMCH.CNT=0 does not bound pcmchannel maps/commands: root 44 pcmch.stop and
  // channel level state still address pcm99.
  const {player, calls} = makePlayer(Object.fromEntries(config));
  const levelCalls = [];
  player.audio.setChannelLevel = (...args) => levelCalls.push(args);
  assert.equal(await cmd(player, [44, -1, 99, 5]), 0, 'pcmch.stop handled on channel 99');
  assert.deepEqual(
    calls.audioStops.at(-1),
    ['pcm99', 100],
    'gameexe:PCMCH.CNT=0 leaves pcmch channel 99 and default stop fade 100ms intact',
  );
  assert.equal(await cmd(player, [44, -1, 99, 14]), 0, 'pcmch full volume opcode handled');
  assert.deepEqual(levelCalls.at(-1), ['pcm99', 255, 0], 'pcm99 level set despite PCMCH.CNT=0');

  // PCMEVENT.CNT=0 does not bound pcmevent slots: root 52 starts/stops slot 3.
  player.pcmEvents = new Map();
  player.audio.pcm = async () => {};
  player.audio.effect = async () => {};
  player.audio.effectDurationMs = async () => 0;
  assert.equal(
    await cmd(player, [52, -1, 3, 0], [3, ['amb', 10000, 10000]]),
    0,
    'pcmevent start slot 3 with PCMEVENT.CNT=0',
  );
  try {
    assert.equal(
      player.pcmEvents.get(3)?.config?.pcmchNo,
      3,
      'gameexe:PCMEVENT.CNT=0 leaves pcmevent slot 3 dynamic',
    );
    assert.equal(await cmd(player, [52, -1, 3, 5]), 1, 'pcmevent slot 3 reports active');
  } finally {
    assert.equal(await cmd(player, [52, -1, 3, 3]), 0, 'pcmevent stop slot 3');
  }
  assert.equal(await cmd(player, [52, -1, 3, 5]), 0, 'pcmevent slot 3 reports inactive after stop');

  // QUAKE.CNT=0 does not bound quake containers: root 70 screen quake slot 2
  // runs real SiglusDisplay quake state and check/end operations.
  const quakeDisplay = Object.create(SiglusDisplay.prototype);
  const quakeAnimations = [];
  const quakeTarget = {
    style: {},
    animate(_keyframes, options) {
      const animation = {
        playState: 'running',
        currentTime: 0,
        onfinish: null,
        cancel() {
          animation.playState = 'finished';
        },
        pause() {},
        play() {},
      };
      quakeAnimations.push({animation, options});
      return animation;
    },
  };
  Object.assign(quakeDisplay, {
    width: 1280,
    height: 720,
    quakes: new Map(),
    sceneLayers: quakeTarget,
    stageContent: quakeTarget,
    layers: quakeTarget,
    message: quakeTarget,
    webglNow: () => 1000,
  });
  for (const method of [
    'startQuake',
    'startZoomQuake',
    'endShake',
    'quakeCheck',
    'quakeRemainingMs',
    'clearQuakes',
  ]) {
    player.display[method] = (...args) => quakeDisplay[method](...args);
  }
  assert.equal(
    await cmd(player, [70, 25, -1, 2, 0], [0, 100, 1, [25, 2]]),
    0,
    'screen quake start on slot 2 with QUAKE.CNT=0',
  );
  assert.equal(quakeDisplay.quakeCheck(2, 'screen'), 1, 'active quake checks 1');
  assert.equal(await cmd(player, [70, 25, -1, 2, 9]), 1, 'quake check command returns 1');
  assert.equal(
    await cmd(player, [70, 25, -1, 2, 8], [300]),
    0,
    'quake end with fade duration starts ending state',
  );
  assert.equal(quakeDisplay.quakeCheck(2, 'screen'), 2, 'ending quake checks 2');
  assert.equal(
    await cmd(player, [70, 25, -1, 2, 8], [0]),
    0,
    'quake end with zero duration cancels ending state',
  );
  assert.equal(quakeDisplay.quakeCheck(2, 'screen'), 0, 'ended quake checks 0');
  assert.ok(quakeAnimations.length > 0, 'real display quake animation started');

  // SAVE_HISTORY.CNT=2 bounds the debug save-history ring recorded by pageInput.
  let now = 10_000;
  t.mock.method(performance, 'now', () => now);
  const pageState = makeHistoryPageState(config);
  await siglusPageInput(pageState);
  now += 4000;
  await siglusPageInput(pageState);
  now += 4000;
  await siglusPageInput(pageState);
  assert.equal(
    pageState.saveHistory.length,
    2,
    'gameexe:SAVE_HISTORY.CNT=2 caps recorded page save history at 2 entries',
  );
  assert.deepEqual(
    pageState.saveHistory.map((entry) => entry.marker),
    [2, 3],
    'oldest save history entry is shifted out at the configured capacity',
  );
});

test('w2-lane2-s6 thumbnail capture Gameexe keys: gameexe:SAVE_THUMB.USE gameexe:SAVE_THUMB.SIZE gameexe:SAVE_THUMB.TYPE', (t) => {
  const {CaptureCanvas, ops} = installW2CaptureGlobals(t);
  const stage = new CaptureCanvas();
  stage.width = 200;
  stage.height = 150;
  const config = parseGameexe(
    [
      '#SAVE_THUMB.USE=1',
      '#SAVE_THUMB.SIZE=120, 80',
      '#SAVE_THUMB.TYPE=1',
    ].join('\r\n') + '\r\n',
  );
  const state = {
    config,
    width: 120,
    height: 80,
    captureStage: () => stage,
  };
  const png = siglusCaptureThumbnail(state);
  assert.equal(
    png,
    'data:image/png;q=;120x80',
    'gameexe:SAVE_THUMB.SIZE matches stage width boundary and SAVE_THUMB.TYPE=1 selects PNG',
  );
  assert.deepEqual(ops.at(-1), ['drawImage', stage, 0, 0, 120, 80], 'thumbnail uses configured size');

  config.set('SAVE_THUMB.TYPE', '0');
  assert.equal(
    siglusCaptureThumbnail(state),
    'data:image/jpeg;q=0.8;120x80',
    'gameexe:SAVE_THUMB.TYPE=0 selects JPEG quality 0.8',
  );
  config.set('SAVE_THUMB.USE', '0');
  assert.equal(
    siglusCaptureThumbnail(state),
    undefined,
    'gameexe:SAVE_THUMB.USE=0 suppresses thumbnail capture',
  );
  config.set('SAVE_THUMB.USE', '1');
  config.set('SAVE_THUMB.SIZE', '121, 80');
  assert.equal(siglusCaptureThumbnail(state), undefined, 'oversize width is rejected');

  const defaults = parseGameexe('#SAVE_THUMB.USE=1\r\n');
  const defaultState = {
    config: defaults,
    width: 200,
    height: 150,
    captureStage: () => stage,
  };
  assert.equal(
    siglusCaptureThumbnail(defaultState),
    'data:image/jpeg;q=0.8;200x150',
    'absent SAVE_THUMB.SIZE defaults to 200x150 JPEG',
  );
});

test('w2-lane2-s6 SE system sounds and capacity Gameexe keys: gameexe:SE.CNT gameexe:SE.NNN', async () => {
  const config = parseGameexe(
    [
      '#SE.CNT=0',
      '#SE.001="se1.wav"',
      '#SE.002="se2.wav"',
      '#SE.005="se5.wav"',
    ].join('\r\n') + '\r\n',
  );
  // Player.playSystemSound consumes SE.NNN through real root 45 dispatch.
  const {player, calls} = makePlayer(Object.fromEntries(config));
  delete player.playSystemSound;
  assert.equal(await cmd(player, [45, 0], [5]), 0, 'root 45 se.play dispatch');
  assert.deepEqual(
    calls.effects.at(-1),
    ['se', 'se5.wav'],
    'gameexe:SE.NNN zero-padded SE.005 resolves despite SE.CNT=0',
  );
  assert.equal(await cmd(player, [45, 9], [1]), 0, 'root 45 member 9 se.play dispatch');
  assert.deepEqual(calls.effects.at(-1), ['se', 'se1.wav'], 'SE.001 resolves for member 9');

  // Selection fallback uses SE.001/SE.002 with no playSystemSound method.
  const sounds = [];
  const state = {
    game: {config, saveKey: 'w2-lane2-selbtn-se'},
    namaeValues: new Map(),
    controller: new AbortController(),
    display: {
      stage: {addEventListener() {}, removeEventListener() {}},
      showSelectionButtons: async (call, onChoose) => {
        onChoose(0);
      },
      finishSelectionButtons: async () => {},
      clearSelectionButtons() {},
      selectionInputReady: () => true,
    },
    audio: {effectStart: (channel, name) => sounds.push([channel, name])},
    readFlags: new Map(),
    options: new Map(),
    scriptMessageAnimationsDisabled: true,
    skipping: false,
    lastSelectionMessage: '',
    pageVoices: [],
    scriptKoeDontStopOn: false,
    scriptKoeDontStopOff: true,
  };
  const chosen = await siglusRunSelbtn(
    state,
    {path: [76], args: [0, 'Alpha', 1], named: [], scene: 'main', line: 1},
    false,
  );
  assert.equal(chosen, 0, 'selbtn chooses item 0');
  assert.deepEqual(
    sounds,
    [['se', 'se1.wav']],
    'gameexe:SE.CNT=0 does not bound SE.001 in selection fallback sound',
  );
});

test('w2-lane2-s6 history UI Gameexe keys: gameexe:MSGBK_ITEM.SLIDER.SE gameexe:MSGBK.MOJI_SPACE', async (t) => {
  installFakeW2Document(t);
  const config = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#MSGBK.BACK_FILE="bg_hist"',
      '#MSGBK.WINDOW_POS=10, 10',
      '#MSGBK.WINDOW_SIZE=780, 580',
      '#MSGBK.MOJI_SIZE=24',
      '#MSGBK.MOJI_CNT=20, 15',
      '#MSGBK.MOJI_SPACE=2, 14',
      '#MSGBK_ITEM.SLIDER.FILE="slider"',
      '#MSGBK_ITEM.SLIDER.POS=700, 100, 400',
      '#MSGBK_ITEM.SLIDER.SE=12',
      '#MSGBK_ITEM.SLIDER.ACTION=0',
      '#BUTTON.ACTION.000.NORMAL=0,0,0,255,0,0',
      '#BUTTON.ACTION.000.HIT=1,0,0,255,0,0',
      '#BUTTON.ACTION.000.PUSH=2,0,0,255,0,0',
    ].join('\r\n') + '\r\n',
  );
  const layout = siglusHistoryLayout(config, (index) => `c${index}`);
  assert.equal(layout.letterSpace, 2, 'gameexe:MSGBK.MOJI_SPACE letter spacing parsed');
  assert.equal(layout.lineSpace, 14, 'gameexe:MSGBK.MOJI_SPACE line spacing parsed');
  assert.equal(
    layout.scrollWidth,
    550,
    'MOJI_SPACE letter spacing widens scroll width (30 + 20*(24+2))',
  );
  assert.equal(layout.lineHeight ?? layout.fontSize + layout.lineSpace, 38);

  const {state, appended, sounds, played} = makeW2HistoryFixture(config);
  const entries = [{name: 'A', text: [{text: 'one'}], voices: []}];
  const promise = siglusShowHistory(
    state,
    entries,
    (selected, se) => played.push([selected, se]),
    () => true,
  );
  for (let i = 0; i < 40 && !appended[0]; i++) await new Promise((r) => setTimeout(r, 0));
  const overlay = appended[0];
  assert.ok(overlay, 'history overlay built for MSGBK.MOJI_SPACE/SLIDER.SE test');
  const all = collectAllW2(overlay);
  const scroll = all.find((el) => String(el.style.cssText ?? '').includes('overflow:auto'));
  assert.ok(scroll, 'history scroll built');
  assert.match(scroll.style.cssText, /line-height:38px/, 'MOJI_SPACE drives line-height');
  assert.match(scroll.style.cssText, /letter-spacing:2px/, 'MOJI_SPACE drives letter-spacing');
  const rowBody = all.find((el) => el.dataset?.siglusHistoryText === '');
  assert.match(
    rowBody.style.cssText,
    /min-height:38px/,
    'history row min-height consumes MOJI_SPACE',
  );
  const scrollSteps = [];
  scroll.scrollBy = (x, y) => scrollSteps.push([x, y]);
  overlay.onkeydown({key: 'ArrowUp', preventDefault() {}, stopPropagation() {}});
  assert.deepEqual(scrollSteps, [[0, -38]], 'ArrowUp scrolls by fontSize + lineSpace');

  const track = all.find((el) =>
    String(el.style?.cssText ?? '').includes('touch-action:none'),
  );
  assert.ok(track, 'gameexe:MSGBK_ITEM.SLIDER.FILE builds slider track');
  track.listeners.get('pointerenter')();
  assert.deepEqual(
    sounds,
    [[12, 'hit']],
    'gameexe:MSGBK_ITEM.SLIDER.SE plays hover SE 12 on slider thumb',
  );
  sounds.length = 0;
  track.onpointerdown({stopPropagation() {}, button: 0, pointerId: 1});
  assert.deepEqual(
    sounds,
    [[12, 'push']],
    'gameexe:MSGBK_ITEM.SLIDER.SE plays push SE 12 on slider pointerdown',
  );
  overlay.onkeydown({key: 'Escape', preventDefault() {}, stopPropagation() {}});
  assert.equal(await promise, undefined, 'Escape closes history overlay');
  assert.equal(overlay.removed, true, 'history overlay removed after close');
});

test('w2-lane2-s6 open animation Gameexe key drives stage.mwnd: gameexe:MWND.NNN.OPEN_ANIME_TYPE', async () => {
  const config = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#MWND.CNT=1',
      '#MWND.000.WINDOW_POS=10, 20',
      '#MWND.000.WINDOW_SIZE=800, 200',
      '#MWND.000.OPEN_ANIME_TYPE=4',
      '#MWND.000.OPEN_ANIME_TIME=650',
      '#MWND.000.CLOSE_ANIME_TYPE=2',
      '#MWND.000.CLOSE_ANIME_TIME=200',
    ].join('\r\n') + '\r\n',
  );
  assert.deepEqual(
    parseMwndAnimation(config, 0, 'open'),
    {type: 4, time: 650},
    'gameexe:MWND.NNN.OPEN_ANIME_TYPE parses into open animation type',
  );
  assert.deepEqual(
    parseMwndAnimation(config, 0, 'open', {type: 9}),
    {type: 9, time: 650},
    'runtime open type override keeps configured OPEN_ANIME_TIME',
  );
  assert.deepEqual(parseMwndAnimation(new Map(), 0, 'open'), {type: 0, time: 0});

  const {player, calls} = makePlayer(Object.fromEntries(config));
  assert.equal(await cmd(player, [38, 3, -1, 0, 36]), 4, 'default open type getter returns 4');
  assert.equal(await cmd(player, [38, 3, -1, 0, 48]), 4, 'active open type getter returns 4');
  assert.equal(await cmd(player, [38, 3, -1, 0, 47]), 650, 'active open time getter returns 650');
  assert.equal(await cmd(player, [38, 3, -1, 0, 37], [7]), 0, 'set open type override');
  assert.equal(await cmd(player, [38, 3, -1, 0, 48]), 7, 'active open type override wins');
  assert.equal(await cmd(player, [38, 3, -1, 0, 41]), 0, 'init open type override');
  assert.equal(await cmd(player, [38, 3, -1, 0, 48]), 4, 'init restores OPEN_ANIME_TYPE');
  assert.equal(await cmd(player, [38, 3, -1, 0, 1]), 0, 'open current mwnd command');
  assert.deepEqual(
    calls.openMessage.at(-1),
    {type: 4, time: 650},
    'stage.mwnd open command animates with configured OPEN_ANIME_TYPE/TIME',
  );
});

test('w2-lane2-s6 tone curve Gameexe key drives preparation: gameexe:TONECURVE_FILE', async () => {
  const config = parseGameexe('#TONECURVE_FILE="TCDATA.TCR"\r\n');
  const bytes = syntheticToneCurveBytes();
  const files = new Map([
    [
      'dat/tcdata.tcr',
      {
        size: bytes.length,
        read: async (offset = 0, length = bytes.length - offset) =>
          bytes.subarray(offset, offset + Math.max(0, length)),
      },
    ],
  ]);
  const state = {
    config,
    files,
    signal: new AbortController().signal,
  };
  await siglusDisplayPrepareToneCurves(state);
  assert.ok(state.toneCurves, 'gameexe:TONECURVE_FILE loads dat/<quoted lowercase file>');
  assert.equal(state.toneCurves.size, 1, 'one tone curve table parsed from TCR bytes');
  const curve = state.toneCurves.get(0);
  assert.equal(curve.channels[0][0], 0, 'R channel first entry');
  assert.equal(curve.channels[0][10], 10, 'R channel tenth entry');
  assert.equal(curve.channels[1][10], 245, 'G channel inverted table entry');
  assert.equal(curve.channels[2][10], 20, 'B channel doubled table entry');
  assert.equal(curve.monochrome, 0, 'mode 0 identity tone curve has zero monochrome mix');

  const missing = {config: new Map([['TONECURVE_FILE', '"missing.tcr"']]), files, signal: state.signal};
  await siglusDisplayPrepareToneCurves(missing);
  assert.equal(missing.toneCurves, undefined, 'absent dat file leaves toneCurves unset');
});

test('w2-lane2-s6 parser.gameexe.extended anchor feeds extended syscom getters: anchor parser.gameexe.extended', async () => {
  const config = parseGameexe(
    [
      '#SYSTEM.EXTRA_INT_VALUE.CNT = 3',
      '#SYSTEM . EXTRA_INT_VALUE . 000 = 12abc',
      '#SYSTEM.EXTRA_INT_VALUE.001 = abc',
      '#SYSTEM.EXTRA_STR_VALUE.000 = "hello" trailing',
      '#SYSTEM.EXTRA_STR_VALUE.001 = noquotes',
      '#SE.CNT=0',
      '#SE.005="se5.wav"',
    ].join('\r\n') + '\r\n',
  );
  assert.equal(
    config.get('SYSTEM.EXTRA_INT_VALUE.000'),
    '12abc',
    'extended parser canonicalizes spaced-dot extended keys',
  );
  const {state} = makeSyscomState(config);
  const sys = (member, ...args) =>
    siglusSyscomCommand(state, member, {path: [63, member], args, named: []});
  assert.equal(await sys(330, 0), 12, 'extended parser feeds syscom 330 int value prefix');
  assert.equal(await sys(330, 1), 0, 'non-numeric extended int row reads 0');
  assert.equal(await sys(330, 2), 0, 'missing extended int row inside CNT reads 0');
  assert.equal(await sys(330, 3), 0, 'extended int index == CNT is out of bounds');
  assert.equal(await sys(331, 0), 'hello', 'extended parser feeds syscom 331 quoted string');
  assert.equal(await sys(331, 1), '', 'unquoted extended string row reads empty');
});

// --- Wave 2 Slice 7/8: SELBTN / SEL_SAVE.CNT / SHAKE / MWND layer reps ------

function installFakeSiglusDisplayDom(t) {
  const makeEl = () => ({
    style: {},
    dataset: {},
    classList: {add() {}, remove() {}, toggle() {}},
    attributes: new Map(),
    setAttribute(key, value) {
      this.attributes.set(key, value);
    },
    append() {},
    replaceChildren() {},
    querySelectorAll: () => [],
    querySelector: () => null,
    listeners: [],
    addEventListener(type, fn, options) {
      this.listeners.push({type, fn, capture: Boolean(options?.capture)});
    },
    removeEventListener() {},
    focus() {},
    contains: () => false,
    getBoundingClientRect: () => ({left: 0, top: 0, width: 1280, height: 720}),
    getClientRects: () => [],
    getContext: () => ({
      clearRect() {},
      drawImage() {},
      measureText: () => ({width: 0, alphabeticBaseline: 0}),
      save() {},
      restore() {},
    }),
    ownerDocument: null,
  });
  const fakeWin = {
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({matches: false, addEventListener() {}, removeEventListener() {}}),
    innerWidth: 1280,
    innerHeight: 720,
    screen: {width: 1920, height: 1080},
    devicePixelRatio: 1,
  };
  const fakeDoc = {
    createElement: () => {
      const el = makeEl();
      el.ownerDocument = fakeDoc;
      return el;
    },
    head: makeEl(),
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
    defaultView: fakeWin,
    activeElement: null,
    hasFocus: () => true,
    getSelection: () => null,
    createRange: () => ({
      selectNode() {},
      getBoundingClientRect: () => ({top: 0, left: 0, right: 0, bottom: 0}),
    }),
  };
  const previousDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const previousWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'document', {configurable: true, value: fakeDoc});
  Object.defineProperty(globalThis, 'window', {configurable: true, value: fakeWin});
  t.after(() => {
    if (previousDoc) Object.defineProperty(globalThis, 'document', previousDoc);
    else delete globalThis.document;
    if (previousWin) Object.defineProperty(globalThis, 'window', previousWin);
    else delete globalThis.window;
  });
  return {fakeDoc, fakeWin, makeRoot: () => fakeDoc.createElement('div')};
}

test('w2-lane2-s7 SELBTN template parsing and layout: gameexe:SELBTN.CNT gameexe:SELBTN.NNN.BASE_FILE gameexe:SELBTN.NNN.BACK_FILE gameexe:SELBTN.NNN.BASE_POS gameexe:SELBTN.NNN.REP_POS gameexe:SELBTN.NNN.ALIGN gameexe:SELBTN.NNN.MAX_Y_CNT gameexe:SELBTN.NNN.MOJI_POS gameexe:SELBTN.NNN.MOJI_ALIGN gameexe:SELBTN.NNN.MOJI_SIZE gameexe:SELBTN.NNN.BTN_ACTION gameexe:SELBTN.NNN.OPEN_ANIME gameexe:SELBTN.NNN.CLOSE_ANIME gameexe:SELBTN.NNN.DECIDE_ANIME', () => {
  const config = parseGameexe(
    [
      '#SELBTN.CNT=2',
      '#SELBTN.000.BASE_FILE="choicebase"',
      '#SELBTN.000.BACK_FILE="backimg"',
      '#SELBTN.000.BASE_POS=100, 200',
      '#SELBTN.000.REP_POS=4, 20',
      '#SELBTN.000.ALIGN=1, 2',
      '#SELBTN.000.MAX_Y_CNT=2',
      '#SELBTN.000.MOJI_POS=5, 7',
      '#SELBTN.000.MOJI_ALIGN=1, 2',
      '#SELBTN.000.MOJI_SIZE=36, 1, 2, 3',
      '#SELBTN.000.BTN_ACTION=1',
      '#SELBTN.000.MOJI_COLOR=1',
      '#SELBTN.000.MOJI_SHADOW_COLOR=2',
      '#SELBTN.000.MOJI_FUCHI_COLOR=3',
      '#SELBTN.000.MOJI_HIT_COLOR=4',
      '#SELBTN.000.MOJI_HIT_SHADOW_COLOR=5',
      '#SELBTN.000.MOJI_HIT_FUCHI_COLOR=6',
      '#SELBTN.000.OPEN_ANIME=2, 250',
      '#SELBTN.000.CLOSE_ANIME=1, 80',
      '#SELBTN.000.DECIDE_ANIME=2, 100',
      '#SELBTN.001.BASE_FILE="second"',
      '#SELBTN.001.BACK_FILE=rawback',
      '#SELBTN.001.BASE_POS=7, 8',
    ].join('\r\n') + '\r\n',
  );
  assert.equal(config.get('SELBTN.CNT'), '2', 'Gameexe parses SELBTN.CNT container count');

  const template = readSelbtnTemplate(config, 0);
  assert.equal(template.baseFile, 'choicebase', 'SELBTN.NNN.BASE_FILE quoted name');
  assert.equal(template.backFile, 'backimg', 'SELBTN.NNN.BACK_FILE quoted name');
  assert.equal(template.baseX, 100, 'SELBTN.NNN.BASE_POS x');
  assert.equal(template.baseY, 200, 'SELBTN.NNN.BASE_POS y');
  assert.equal(template.repX, 4, 'SELBTN.NNN.REP_POS x');
  assert.equal(template.repY, 20, 'SELBTN.NNN.REP_POS y');
  assert.equal(template.alignX, 1, 'SELBTN.NNN.ALIGN x');
  assert.equal(template.alignY, 2, 'SELBTN.NNN.ALIGN y');
  assert.equal(template.maxYCount, 2, 'SELBTN.NNN.MAX_Y_CNT rows');
  assert.equal(template.textX, 5, 'SELBTN.NNN.MOJI_POS x');
  assert.equal(template.textY, 7, 'SELBTN.NNN.MOJI_POS y');
  assert.equal(template.textAlignX, 1, 'SELBTN.NNN.MOJI_ALIGN x');
  assert.equal(template.textAlignY, 2, 'SELBTN.NNN.MOJI_ALIGN y');
  assert.equal(template.fontSize, 36, 'SELBTN.NNN.MOJI_SIZE first quad value');
  assert.equal(template.btnAction, 1, 'SELBTN.NNN.BTN_ACTION template index');
  assert.equal(template.textColor, 1, 'SELBTN.NNN.MOJI_COLOR');
  assert.equal(template.textShadowColor, 2, 'SELBTN.NNN.MOJI_SHADOW_COLOR');
  assert.equal(template.textFuchiColor, 3, 'SELBTN.NNN.MOJI_FUCHI_COLOR');
  assert.equal(template.textHitColor, 4, 'SELBTN.NNN.MOJI_HIT_COLOR');
  assert.equal(template.textHitShadowColor, 5, 'SELBTN.NNN.MOJI_HIT_SHADOW_COLOR');
  assert.equal(template.textHitFuchiColor, 6, 'SELBTN.NNN.MOJI_HIT_FUCHI_COLOR');
  assert.deepEqual(template.openAnime, [2, 250], 'SELBTN.NNN.OPEN_ANIME pair');
  assert.deepEqual(template.closeAnime, [1, 80], 'SELBTN.NNN.CLOSE_ANIME pair');
  assert.deepEqual(template.decideAnime, [2, 100], 'SELBTN.NNN.DECIDE_ANIME pair');

  // SELBTN.CNT sizes the NNN template arena: slot 001 resolves its own keys.
  const second = readSelbtnTemplate(config, 1);
  assert.equal(second.baseFile, 'second', 'SELBTN.CNT slot 001 resolves SELBTN.001.BASE_FILE');
  assert.equal(second.backFile, 'rawback', 'SELBTN.NNN.BACK_FILE unquoted fallback');
  assert.deepEqual([second.baseX, second.baseY], [7, 8], 'SELBTN.001.BASE_POS');

  const defaults = readSelbtnTemplate(new Map(), 0);
  assert.equal(defaults.fontSize, 25, 'SELBTN.NNN.MOJI_SIZE malformed/absent preset 25');
  assert.deepEqual(defaults.openAnime, [1, 500], 'SELBTN.NNN.OPEN_ANIME preset');
  assert.deepEqual(defaults.closeAnime, [1, 500], 'SELBTN.NNN.CLOSE_ANIME preset');
  assert.deepEqual(defaults.decideAnime, [1, 500], 'SELBTN.NNN.DECIDE_ANIME preset');
  assert.equal(defaults.textHitColor, 5, 'SELBTN.NNN.MOJI_HIT_COLOR preset 5');
  assert.equal(defaults.textFuchiColor, -1, 'SELBTN.NNN.MOJI_FUCHI_COLOR preset -1');

  const items = [0, 1, 2].map((index) => ({
    index,
    text: `choice-${index}`,
    dispFlag: 1,
    colorMode: -1,
  }));
  const laidOut = layoutSelbtnItems(items, template, 100, 40);
  assert.deepEqual(
    laidOut.map((placement) => [placement.x, placement.y]),
    [
      [0, 140],
      [4, 160],
      [100, 140],
    ],
    'SELBTN BASE_POS/REP_POS/ALIGN/MAX_Y_CNT drive multi-column placement',
  );
});

test('w2-lane2-s7 SELBTN rendered choice DOM/hover and animations: gameexe:SELBTN.NNN.BASE_FILE gameexe:SELBTN.NNN.BACK_FILE gameexe:SELBTN.NNN.BASE_POS gameexe:SELBTN.NNN.REP_POS gameexe:SELBTN.NNN.BTN_ACTION gameexe:SELBTN.NNN.MOJI_POS gameexe:SELBTN.NNN.MOJI_ALIGN gameexe:SELBTN.NNN.MOJI_SIZE gameexe:SELBTN.NNN.MOJI_COLOR gameexe:SELBTN.NNN.MOJI_SHADOW_COLOR gameexe:SELBTN.NNN.MOJI_FUCHI_COLOR gameexe:SELBTN.NNN.MOJI_HIT_COLOR gameexe:SELBTN.NNN.MOJI_HIT_SHADOW_COLOR gameexe:SELBTN.NNN.MOJI_HIT_FUCHI_COLOR gameexe:SELBTN.NNN.OPEN_ANIME', async (t) => {
  installFakeW2Document(t);
  const config = parseGameexe(
    [
      '#SELBTN.CNT=1',
      '#SELBTN.000.BASE_FILE="choicebase"',
      '#SELBTN.000.BACK_FILE="backimg"',
      '#SELBTN.000.BASE_POS=100, 200',
      '#SELBTN.000.REP_POS=0, 20',
      '#SELBTN.000.ALIGN=0, 0',
      '#SELBTN.000.MAX_Y_CNT=0',
      '#SELBTN.000.MOJI_POS=5, 7',
      '#SELBTN.000.MOJI_ALIGN=1, 2',
      '#SELBTN.000.MOJI_SIZE=36, 0, 0, 0',
      '#SELBTN.000.BTN_ACTION=1',
      '#SELBTN.000.MOJI_COLOR=1',
      '#SELBTN.000.MOJI_SHADOW_COLOR=2',
      '#SELBTN.000.MOJI_FUCHI_COLOR=3',
      '#SELBTN.000.MOJI_HIT_COLOR=4',
      '#SELBTN.000.MOJI_HIT_SHADOW_COLOR=5',
      '#SELBTN.000.MOJI_HIT_FUCHI_COLOR=6',
      '#SELBTN.000.OPEN_ANIME=2, 250',
      '#COLOR_TABLE.001=10, 20, 30',
      '#COLOR_TABLE.002=40, 50, 60',
      '#COLOR_TABLE.003=70, 80, 90',
      '#COLOR_TABLE.004=100, 110, 120',
      '#COLOR_TABLE.005=130, 140, 150',
      '#COLOR_TABLE.006=160, 170, 180',
      '#BUTTON.ACTION.001.NORMAL=2, 0, 0, 255, 0, 0',
      '#BUTTON.ACTION.001.HIT=3, 12, -4, 128, 32, 0',
      '#BUTTON.ACTION.002.NORMAL=0, 0, 0, 255, 0, 0',
    ].join('\r\n') + '\r\n',
  );
  const template = readSelbtnTemplate(config, 0);
  assert.equal(template.btnAction, 1, 'BTN_ACTION selects BUTTON.ACTION.001');
  assert.equal(
    parseButtonActionStates(config, template.btnAction).hit.bright,
    32,
    'BTN_ACTION template drives hit brightness',
  );

  const drawn = [];
  const objectCalls = [];
  const graphicCalls = [];
  const state = {
    config,
    files: new Map([
      ['g00/choicebase.g00', {size: 1}],
      ['g00/backimg.g00', {size: 1}],
    ]),
    width: 1280,
    height: 720,
    signal: new AbortController().signal,
    stage: new FakeW2El('div'),
    message: {style: {fontFamily: 'sans-serif'}},
    objectGraphic: async (name, cut) => {
      objectCalls.push([name, cut]);
      return {
        name,
        cut,
        width: 100,
        height: 40,
        x: 0,
        y: 0,
        centerX: 10,
        centerY: 20,
        image: {name, cut},
      };
    },
    graphic: async (name) => {
      graphicCalls.push(name);
      return {
        name,
        width: 300,
        height: 200,
        x: 0,
        y: 0,
        centerX: 5,
        centerY: 6,
        image: {name},
      };
    },
    node: () => fakeW2Canvas(drawn),
  };
  const chosen = [];
  const hovers = [];
  await siglusShowSelectionButtons(
    state,
    {
      templateNo: 0,
      items: [
        {index: 0, text: 'Alpha', dispFlag: 1, colorMode: -1},
        {index: 1, text: 'Beta', dispFlag: 2, colorMode: -1},
      ],
    },
    (index) => chosen.push(index),
    () => hovers.push(1),
    true,
  );
  const layer = state.selectionLayer;
  assert.ok(layer, 'selection layer mounted');
  assert.equal(state.stage.children.at(-1), layer, 'layer appended to stage');
  assert.deepEqual(graphicCalls, ['backimg'], 'BACK_FILE loads backdrop G00');
  assert.equal(layer.children[0].tagName, 'CANVAS', 'backdrop canvas is first child');
  assert.equal(layer.children[0].style.left, '-5px', 'backdrop G00 pivot left offset');
  assert.equal(layer.children[0].style.top, '-6px', 'backdrop G00 pivot top offset');
  assert.ok(
    objectCalls.length > 0 && objectCalls.every(([name]) => name === 'choicebase'),
    'BASE_FILE drives all objectGraphic cut loads',
  );
  assert.ok(
    objectCalls.some(([, cut]) => cut === 2) && objectCalls.some(([, cut]) => cut === 3),
    'BTN_ACTION template selects normal cut 2 and hover cut 3',
  );

  const buttons = layer.querySelectorAll('button');
  assert.equal(buttons.length, 2, 'enabled and disabled items both mounted');
  assert.equal(buttons[0].disabled, false, 'flag 1 item enabled');
  assert.equal(buttons[1].disabled, true, 'flag 2 item disabled');
  assert.match(buttons[0].style.cssText, /left:90px;top:180px/, 'BASE_POS placement offsets');
  assert.match(buttons[1].style.cssText, /left:90px;top:200px/, 'REP_POS advances second row');

  const label = buttons[0].children.find((child) => child.tagName === 'SPAN');
  const disabledLabel = buttons[1].children.find((child) => child.tagName === 'SPAN');
  assert.ok(label, 'enabled label rendered');
  assert.match(label.style.cssText, /left:15px;top:27px/, 'MOJI_POS offsets label from pivot');
  assert.match(
    label.style.cssText,
    /transform:translate\(-50%,-100%\)/,
    'MOJI_ALIGN center/right maps label transform',
  );
  assert.match(label.style.cssText, /text-align:center/, 'MOJI_ALIGN x maps text-align');
  assert.match(label.style.cssText, /font-size:36px/, 'MOJI_SIZE sets label font size');
  assert.match(label.style.cssText, /color:rgb\(10,20,30\)/, 'MOJI_COLOR picks palette entry 1');
  assert.equal(
    label.style.textShadow,
    '1px 0 0 rgb(70,80,90), -1px 0 0 rgb(70,80,90), 0 1px 0 rgb(70,80,90), 0 -1px 0 rgb(70,80,90), 1px 2px 3px rgb(40,50,60)',
    'MOJI_FUCHI_COLOR and MOJI_SHADOW_COLOR compose normal text shadow',
  );
  assert.match(
    disabledLabel.style.cssText,
    /color:rgb\(10,20,30\)/,
    'disabled item uses normal text color',
  );

  // Open animation gate from OPEN_ANIME (type 2, 250ms) blocks input.
  assert.ok(state.selectionOpenUntil > 0, 'OPEN_ANIME arms the input gate');
  assert.equal(buttons[0].animations.length, 1, 'OPEN_ANIME animates each button');
  assert.equal(buttons[0].animations[0].options.duration, 250, 'OPEN_ANIME time duration');
  assert.equal(buttons[0].animations[0].options.easing, 'ease-out', 'OPEN_ANIME type 2 easing');
  buttons[0].listeners.get('click')({stopPropagation() {}});
  assert.deepEqual(chosen, [], 'click suppressed while OPEN_ANIME gate is active');

  // Once the open animation ends, hover/push repaint with HIT colors and states.
  state.selectionOpenUntil = 0;
  buttons[0].listeners.get('pointerenter')();
  assert.deepEqual(hovers, [1], 'hover callback runs after open gate');
  assert.equal(label.style.color, 'rgb(100,110,120)', 'MOJI_HIT_COLOR applied on hover');
  assert.equal(
    label.style.textShadow,
    '1px 0 0 rgb(160,170,180), -1px 0 0 rgb(160,170,180), 0 1px 0 rgb(160,170,180), 0 -1px 0 rgb(160,170,180), 1px 2px 3px rgb(130,140,150)',
    'MOJI_HIT_FUCHI_COLOR and MOJI_HIT_SHADOW_COLOR compose hover shadow',
  );
  const bgCanvas = buttons[0].children.find((child) => child.tagName === 'CANVAS');
  assert.equal(bgCanvas.style.translate, '12px -4px', 'BTN_ACTION HIT dx/dy applied');
  assert.equal(bgCanvas.style.opacity, String(128 / 255), 'BTN_ACTION HIT alpha applied');
  assert.equal(bgCanvas.style.filter, 'brightness(1.125)', 'BTN_ACTION HIT brightness applied');
  buttons[0].listeners.get('pointerdown')();
  assert.equal(label.style.color, 'rgb(100,110,120)', 'pointerdown keeps hit color');
  buttons[0].listeners.get('pointerleave')();
  assert.equal(label.style.color, 'rgb(10,20,30)', 'pointerleave restores normal color');
  assert.equal(label.style.textShadow.startsWith('1px 0 0 rgb(70,80,90)'), true);
  buttons[0].listeners.get('click')({stopPropagation() {}});
  assert.deepEqual(chosen, [0], 'enabled choice click resolves after open gate');
});

test('w2-lane2-s7 SELBTN finish decide/close animations: gameexe:SELBTN.NNN.DECIDE_ANIME gameexe:SELBTN.NNN.CLOSE_ANIME', async (t) => {
  installFakeW2Document(t);
  const config = parseGameexe(
    [
      '#SELBTN.000.DECIDE_ANIME=2, 100',
      '#SELBTN.000.CLOSE_ANIME=1, 80',
    ].join('\r\n') + '\r\n',
  );
  const template = readSelbtnTemplate(config, 0);
  assert.deepEqual(template.decideAnime, [2, 100], 'DECIDE_ANIME pair parsed');
  assert.deepEqual(template.closeAnime, [1, 80], 'CLOSE_ANIME pair parsed');

  const layer = new FakeW2El('div');
  const chosenButton = new FakeW2El('button');
  chosenButton.dataset.siglusChoice = '0';
  chosenButton.offsetLeft = 200;
  chosenButton.offsetTop = 10;
  const otherButton = new FakeW2El('button');
  otherButton.dataset.siglusChoice = '1';
  otherButton.offsetLeft = 0;
  otherButton.offsetTop = 30;
  layer.append(chosenButton, otherButton);
  const state = {
    selectionLayer: layer,
    selectionTemplate: template,
    signal: new AbortController().signal,
    stage: {focus() {}},
  };
  await siglusFinishSelectionButtons(state, 0, true);
  assert.equal(chosenButton.animations.length, 0, 'chosen item skips decide animation');
  assert.equal(otherButton.animations.length, 1, 'non-chosen item animates in decide stage');
  assert.equal(otherButton.animations[0].options.duration, 100, 'DECIDE_ANIME duration');
  assert.equal(
    otherButton.animations[0].keyframes.at(-1).transform,
    'translate(200px, -20px)',
    'DECIDE_ANIME type 2 converges non-chosen onto chosen',
  );
  assert.equal(layer.animations.length, 1, 'close stage fades the layer');
  assert.equal(layer.animations[0].options.duration, 80, 'CLOSE_ANIME duration');
  assert.equal(layer.animations[0].options.easing, 'linear', 'close leaf forces linear fade');
  assert.equal(layer.removed, true, 'selection layer cleared after close');
  assert.equal(state.selectionLayer, undefined, 'selection state reset after close');
});

test('w2-lane2-s7 SEL_SAVE.CNT bounds selection checkpoint history: gameexe:SEL_SAVE.CNT', () => {
  const {player} = makePlayer(Object.fromEntries(parseGameexe('#SEL_SAVE.CNT=2\r\n')));
  for (const marker of [1, 2, 3])
    SiglusPlayer.prototype.rememberSelection.call(player, {marker});
  assert.deepEqual(
    player.selectionSaves.map((save) => save.marker),
    [2, 3],
    'SEL_SAVE.CNT=2 keeps the two newest selection checkpoints',
  );

  const {player: invalid} = makePlayer(
    Object.fromEntries(parseGameexe('#SEL_SAVE.CNT=0\r\n')),
  );
  SiglusPlayer.prototype.rememberSelection.call(invalid, {marker: 1});
  SiglusPlayer.prototype.rememberSelection.call(invalid, {marker: 2});
  assert.deepEqual(
    invalid.selectionSaves.map((save) => save.marker),
    [2],
    'SEL_SAVE.CNT=0 fails the min=1 validator and retains preset 1',
  );
});

test('w2-lane2-s7 SHAKE.NNN step patterns drive screen quake: gameexe:SHAKE.NNN', async () => {
  const config = parseGameexe(
    [
      '#SHAKE.CNT=2',
      '#SHAKE.000=(1, 0, 10)',
      '#SHAKE.001=(5, -3, 50) (2, 4, 25)',
    ].join('\r\n') + '\r\n',
  );
  const {player} = makePlayer(Object.fromEntries(config));
  const shakes = [];
  const delays = [];
  player.display.startShakeSteps = (container, steps) => {
    shakes.push([container, steps]);
    return steps.reduce((total, step) => total + Math.max(0, step[2]), 0);
  };
  player.delay = async (ms, real) => {
    delays.push([ms, real]);
  };
  assert.equal(await cmd(player, [70, 9], [1]), 0, 'screen shake command returns 0');
  assert.deepEqual(
    shakes,
    [[-1, [[5, -3, 50], [2, 4, 25]]]],
    'SHAKE.NNN zero-padded key drives startShakeSteps step tuples',
  );
  assert.deepEqual(delays, [[75, false]], 'shake duration waits for total step time');
  assert.equal(await cmd(player, [70, 9], [2]), 0, 'idx == CNT is a silent no-op');
  assert.equal(shakes.length, 1, 'out-of-bounds SHAKE.NNN does not start a quake');
});

test('w2-lane2-s7 MWND.FACE_LAYER_REP drives display layer orders: gameexe:MWND.FACE_LAYER_REP', (t) => {
  const dom = installFakeSiglusDisplayDom(t);
  const config = parseGameexe(
    [
      '#MWND.FACE_LAYER_REP=99',
      '#MWND.WAKU_LAYER_REP=12',
      '#MWND.SHADOW_LAYER_REP=31',
    ].join('\r\n') + '\r\n',
  );
  const makeDisplay = (cfg) => {
    const root = dom.makeRoot();
    return new SiglusDisplay(
      root,
      new Map(),
      cfg,
      1280,
      720,
      new AbortController().signal,
      () => {},
      {root, changed() {}, report() {}},
      () => {},
      () => false,
    );
  };
  const display = makeDisplay(config);
  assert.equal(display.orders.faceLayerRep, 99, 'FACE_LAYER_REP parsed into display orders');
  assert.equal(display.orders.wakuLayerRep, 12, 'WAKU_LAYER_REP parsed alongside');
  assert.equal(display.orders.shadowLayerRep, 31, 'SHADOW_LAYER_REP parsed alongside');
  const defaults = makeDisplay(new Map());
  assert.equal(defaults.orders.faceLayerRep, 20, 'FACE_LAYER_REP default preset 20');
  assert.equal(defaults.orders.wakuLayerRep, 10, 'WAKU_LAYER_REP default preset 10');
});

test('w2-lane2-s7 MWND.NNN.OVERFLOW_CHECK_SIZE gates message slide: gameexe:MWND.NNN.OVERFLOW_CHECK_SIZE', () => {
  const makeConfig = (extra) =>
    parseGameexe(
      [
        '#MWND.CNT=1',
        '#MWND.000.WINDOW_POS=10, 20',
        '#MWND.000.WINDOW_SIZE=800, 200',
        '#MWND.000.MOJI_CNT=20, 1',
        '#MWND.000.MOJI_SPACE=0, 0',
        '#MWND.000.MOJI_SIZE=20',
        ...extra,
      ].join('\r\n') + '\r\n',
    );
  const lines = [{cells: [{width:10, size:20}], width:10}];
  const stateFor = (config) => {
    const state = bareW2MessageState(config);
    state.text.style = {};
    siglusSelectMessageWindow(state, 0);
    state.messageTextSize = 20;
    return state;
  };

  const blocked = stateFor(makeConfig(['#MWND.000.OVERFLOW_CHECK_SIZE=200']));
  assert.equal(blocked.mwndLayout.overflowCheckSize, 200, 'OVERFLOW_CHECK_SIZE parsed');
  assert.equal(
    siglusOverflowSlideAllowed(blocked, lines),
    false,
    'large overflow margin blocks slide beyond one row',
  );

  const allowed = stateFor(
    makeConfig(['#MWND.000.MOJI_CNT=20, 2', '#MWND.000.OVERFLOW_CHECK_SIZE=10']),
  );
  assert.equal(allowed.mwndLayout.overflowCheckSize, 10, 'small margin parsed');
  assert.equal(
    siglusOverflowSlideAllowed(allowed, lines),
    true,
    'small margin within two-row box permits slide',
  );

  const disabled = stateFor(makeConfig(['#MWND.000.OVERFLOW_CHECK_SIZE=-3']));
  assert.equal(disabled.mwndLayout.overflowCheckSize, -3, 'negative margin stored raw');
  assert.equal(
    siglusOverflowSlideAllowed(disabled, lines),
    true,
    'non-positive OVERFLOW_CHECK_SIZE disables the gate',
  );
});

test('w2-lane2-s7 WAKU.NNN.BTN.NNN.ACTION selects hover/push states: gameexe:WAKU.NNN.BTN.NNN.ACTION', async (t) => {
  installFakeW2Document(t);
  const config = parseGameexe(
    [
      '#WAKU.CNT=1',
      '#WAKU.000.BTN.000.TYPE="save"',
      '#WAKU.000.BTN.000.FILE="frame00"',
      '#WAKU.000.BTN.000.POS=2, 50, 60',
      '#WAKU.000.BTN.000.CUT_NO=0',
      '#WAKU.000.BTN.000.SE=7',
      '#WAKU.000.BTN.000.ACTION=1abc',
      '#BUTTON.ACTION.001.NORMAL=0, 0, 0, 255, 0, 0',
      '#BUTTON.ACTION.001.HIT=1, 5, -2, 200, 32, 4',
      '#BUTTON.ACTION.001.PUSH=2, 0, 0, 128, 0, 64',
      '#BUTTON.ACTION.002.NORMAL=0, 0, 0, 255, 0, 0',
    ].join('\r\n') + '\r\n',
  );
  const drawn = [];
  const sounds = [];
  const hovers = [];
  const state = {
    config,
    files: new Map([['g00/frame00.g00', {size: 1}]]),
    signal: new AbortController().signal,
    frameActionsByWaku: new Map(),
    messageButtonStates: new Map(),
    windowIndex: 0,
    activateFrameAction() {},
    onButtonSound: (se, kind) => sounds.push([se, kind]),
    enterButtonHover: (key, se) => hovers.push([key, se]),
    leaveButtonHover() {},
    resource: async () => ({count: 3}),
    graphic: async (name, cut) => ({
      width: 10 + cut,
      height: 20,
      x: 100 + cut,
      y: 2,
      centerX: 0,
      centerY: 0,
      image: {name, cut},
      name,
      cut,
    }),
    node: () => fakeW2Canvas(drawn),
    stage: new FakeW2El('div'),
  };
  await siglusPrepareFrameActions(state, 0);
  const entries = state.frameActionsByWaku.get(0);
  assert.equal(entries.length, 1, 'WAKU button entry built');
  const entry = entries[0];
  assert.equal(entry.actionStates.normal.cutOffset, 0, 'ACTION template normal cut');
  assert.equal(entry.actionStates.hit.cutOffset, 1, 'ACTION template hit cut');
  assert.equal(entry.actionStates.hit.bright, 32, 'ACTION template hit brightness');
  assert.equal(entry.actionStates.push.cutOffset, 2, 'ACTION template push cut');
  assert.equal(entry.actionStates.push.dark, 64, 'ACTION template push dark');

  entry.button.listeners.get('pointerenter')();
  assert.deepEqual(hovers, [['waku:0:0', 7]], 'hover propagates parsed SE');
  assert.equal(drawn.at(-1), 1, 'hover paints ACTION template hit cut');
  assert.equal(entry.canvas.style.translate, '5px -2px', 'hit dx/dy applied');
  assert.equal(entry.canvas.style.opacity, String(200 / 255), 'hit alpha applied');
  assert.equal(entry.canvas.style.filter, 'brightness(1.110)', 'hit bright-dark filter applied');

  entry.button.listeners.get('pointerdown')({button: 0});
  assert.deepEqual(sounds, [[7, 'push']], 'pointerdown plays parsed SE');
  assert.equal(drawn.at(-1), 2, 'pointerdown paints ACTION template push cut');
  assert.equal(entry.canvas.style.opacity, String(128 / 255), 'push alpha applied');
  assert.equal(entry.canvas.style.filter, 'brightness(0.749)', 'push dark filter applied');

  entry.button.listeners.get('pointerup')();
  assert.equal(drawn.at(-1), 1, 'pointerup restores hit cut');
});

// --- Wave 2 Lane 2 slice 8: startup/tweet/x-menu, WAKU layers/icons/buttons,
// world capacity, history viewport, layer orders and ruby layout ------------
test('w2-lane2-s8 scene and cursor Gameexe keys: gameexe:START_SCENE gameexe:TWITTER.INITIAL_TWEET_TEXT gameexe:X_MENU_SCENE', async () => {
  // START_SCENE drives the first VM scene entered by the real Player.start flow.
  const startConfig = parseGameexe('#START_SCENE="custom_start", 0\r\n');
  assert.equal(startConfig.get('START_SCENE'), '"custom_start", 0');
  const scenes = {
    custom_start: {name: 'custom_start', code: Uint8Array.from([22]), strings: [], entries: [0]},
    _start: {name: '_start', code: Uint8Array.from([22]), strings: [], entries: [0]},
  };
  const sceneCalls = [];
  const player = Object.create(SiglusPlayer.prototype);
  Object.assign(player, {
    startScene: startConfig.get('START_SCENE')?.split('"')[1] ?? '_start',
    game: {
      config: new Map([['MENU_SCENE', '"_start", 0']]),
      pack: {
        scene: (name) => {
          sceneCalls.push(name);
          const scene = scenes[name];
          if (!scene) throw new Error('missing scene ' + name);
          return scene;
        },
        commandNames: [],
      },
      saveKey: 'w2-lane2-start-scene',
    },
    controller: new AbortController(),
    audio: {resume() {}},
    display: {
      prepare() {},
      warmSceneCastAtlases() {},
      setMessageFilter() {},
      finishWipe() {},
      closeMessage() {},
      objectGraphic() {},
      show() {},
    },
    objects: [new Map(), new Map()],
    dayStage: false,
    cgTable: new Map(),
    activeGroups: new Set(),
    cancelGroups: new Set(),
    backButtonGroups: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    objectMovies: new Set(),
    options: new Map(),
    openSaveStore() {},
    applyMessageFont() {},
    applyScreenSettings() {},
    loadCgTable() {},
  });
  await player.start();
  assert.deepEqual(
    sceneCalls,
    ['custom_start'],
    'gameexe:START_SCENE runs the configured first scene instead of _start',
  );

  // TWITTER.INITIAL_TWEET_TEXT feeds syscom 327 shareCapture; missing falls back empty.
  const tweetConfig = parseGameexe('#TWITTER.INITIAL_TWEET_TEXT="Hello #Siglus"\r\n');
  assert.equal(tweetConfig.get('TWITTER.INITIAL_TWEET_TEXT'), '"Hello #Siglus"');
  const shares = [];
  const focuses = [];
  const shareDisplay = {
    stage: {
      style: {},
      focus: (options) => focuses.push(options),
    },
    setMessageFilter() {},
  };
  const {state: shareState} = makeSyscomState(tweetConfig, {
    shareCapture: 'capture-token',
    configuration: {
      shareCapture: async (...args) => {
        shares.push(args);
      },
    },
    display: shareDisplay,
  });
  assert.equal(
    await siglusSyscomCommand(shareState, 327, {path: [63, 327], args: [], named: []}),
    0,
  );
  assert.deepEqual(
    shares,
    [['capture-token', 'Hello #Siglus']],
    'gameexe:TWITTER.INITIAL_TWEET_TEXT reaches configuration.shareCapture',
  );
  assert.deepEqual(focuses, [{preventScroll: true}], 'shareCapture restores stage focus');
  const {state: emptyTweetState} = makeSyscomState(parseGameexe(''), {
    shareCapture: 'capture-token',
    configuration: {
      shareCapture: async (...args) => {
        shares.push(args);
      },
    },
    display: shareDisplay,
  });
  assert.equal(
    await siglusSyscomCommand(emptyTweetState, 327, {path: [63, 327], args: [], named: []}),
    0,
  );
  assert.deepEqual(
    shares.at(-1),
    ['capture-token', ''],
    'missing TWITTER.INITIAL_TWEET_TEXT defaults to an empty tweet',
  );

  // X_MENU_SCENE is the joypad button-6 menu shortcut gated on joypad mode.
  const xConfig = parseGameexe(
    ['#X_MENU_SCENE="x_menu_custom", 0', '#JOYPAD.ALLOW_JOYPAD_MODE=1'].join('\r\n') + '\r\n',
  );
  assert.equal(xConfig.get('X_MENU_SCENE'), '"x_menu_custom", 0');
  const pressedJoypad = {
    active: true,
    state: (index, command) => (index === 6 && command === 5 ? 1 : 0),
    consumeHold: () => 0,
  };
  const xState = {
    game: {config: xConfig},
    display: {stage: {style: {}}},
    joypad: pressedJoypad,
    joypadModeOverride: -1,
    excallJoypadModeOverride: -1,
    systemCallActive: false,
    historyOpen: false,
    shortcutDisabled: false,
  };
  assert.equal(joypadShortcut(xState), 'X_MENU_SCENE', 'gameexe:X_MENU_SCENE fires');
  assert.equal(
    joypadShortcut({
      ...xState,
      game: {
        config: parseGameexe('#JOYPAD.ALLOW_JOYPAD_MODE=1\r\n'),
      },
    }),
    undefined,
    'missing X_MENU_SCENE disables the joypad fallback',
  );
  assert.equal(
    joypadShortcut({
      ...xState,
      game: {
        config: parseGameexe(
          ['#X_MENU_SCENE="x_menu_custom", 0', '#JOYPAD.ALLOW_JOYPAD_MODE=0'].join('\r\n') +
            '\r\n',
        ),
      },
    }),
    undefined,
    'inactive joypad mode ignores X_MENU_SCENE',
  );
  assert.equal(
    joypadShortcut({
      ...xState,
      joypad: {...pressedJoypad, state: () => 0},
    }),
    undefined,
    'released button 6 does not fire X_MENU_SCENE',
  );
});

test('w2-lane2-s8 WAKU layers, faces and filter keys: gameexe:WAKU.CNT gameexe:WAKU.FACE.CNT gameexe:WAKU.OBJECT.CNT gameexe:WAKU.NNN.EXTEND_TYPE gameexe:WAKU.NNN.FACE.NNN.POS gameexe:WAKU.NNN.FILTER_CONFIG_COLOR gameexe:WAKU.NNN.FILTER_CONFIG_TR gameexe:WAKU.NNN.FILTER_FILE gameexe:WAKU.NNN.FILTER_MARGIN gameexe:WAKU.NNN.WAKU_FILE', async (t) => {
  installFakeW2Document(t);
  const config = parseGameexe(
    [
      '#WAKU.CNT=1',
      '#WAKU.FACE.CNT=1',
      '#WAKU.OBJECT.CNT=0',
      '#WAKU.000.WAKU_FILE="waku_a"',
      '#WAKU.000.FILTER_FILE="filter_a"',
      '#WAKU.000.FILTER_CONFIG_COLOR=0',
      '#WAKU.000.FILTER_CONFIG_TR=0',
      '#WAKU.000.FILTER_MARGIN=1, 2, 3, 4',
      '#WAKU.000.EXTEND_TYPE=1',
      '#WAKU.000.FACE.000.POS=24, 24',
      '#WAKU.000.FACE.001.POS=500, 80',
      '#WAKU.000.FACE.015.POS=9, 9',
      '#WAKU.001.WAKU_FILE="waku_b"',
      '#WAKU.001.FILTER_FILE="filter_b"',
      '#WAKU.001.FILTER_CONFIG_COLOR=1',
      '#WAKU.001.FILTER_CONFIG_TR=1',
    ].join('\r\n') + '\r\n',
  );
  assert.equal(config.get('WAKU.CNT'), '1');
  assert.equal(config.get('WAKU.FACE.CNT'), '1');
  assert.equal(config.get('WAKU.OBJECT.CNT'), '0');
  assert.deepEqual(
    listConfiguredWakuIndices(config),
    [0, 1],
    'gameexe:WAKU.CNT=1 does not bound the configured WAKU index scan',
  );

  const waku0 = parseWakuConfig(config, 0);
  assert.equal(waku0.wakuFile, 'waku_a', 'gameexe:WAKU.NNN.WAKU_FILE unquotes frame file');
  assert.equal(waku0.filterFile, 'filter_a', 'gameexe:WAKU.NNN.FILTER_FILE unquotes filter file');
  assert.equal(waku0.extendType, 1, 'gameexe:WAKU.NNN.EXTEND_TYPE parsed raw %d');
  assert.deepEqual(
    waku0.filterMargin,
    [1, 2, 3, 4],
    'gameexe:WAKU.NNN.FILTER_MARGIN parses the configured quad',
  );
  assert.equal(
    waku0.filterConfigColor,
    false,
    'gameexe:WAKU.NNN.FILTER_CONFIG_COLOR=0 disables RGB filter offsets',
  );
  assert.equal(
    waku0.filterConfigTr,
    false,
    'gameexe:WAKU.NNN.FILTER_CONFIG_TR=0 disables filter alpha opacity',
  );
  assert.equal(
    waku0.facePosList.length,
    16,
    'gameexe:WAKU.FACE.CNT=1 does not truncate the fixed 16 face slots',
  );
  assert.deepEqual(waku0.facePosList[0], [24, 24], 'slot 0 from FACE.000.POS');
  assert.deepEqual(waku0.facePosList[1], [500, 80], 'gameexe:WAKU.NNN.FACE.NNN.POS slot 1');
  assert.deepEqual(waku0.facePosList[15], [9, 9], 'slot 15 from FACE.015.POS');
  const waku1 = parseWakuConfig(config, 1);
  assert.equal(waku1.wakuFile, 'waku_b');
  assert.equal(waku1.filterFile, 'filter_b');
  assert.equal(waku1.filterConfigColor, true, 'FILTER_CONFIG_COLOR=1 enables RGB offsets');
  assert.equal(waku1.filterConfigTr, true, 'FILTER_CONFIG_TR=1 enables alpha opacity');

  // Runtime filter painting consumes FILTER_CONFIG_COLOR / FILTER_CONFIG_TR.
  const paintFilter = (waku) => {
    const observed = {};
    const canvas = {
      width: 1,
      height: 1,
      style: {},
      getContext: () => ({
        clearRect() {},
        drawImage() {},
        getImageData: () => ({data: new Uint8ClampedArray([10, 20, 30, 200])}),
        putImageData: (image) => {
          observed.data = [...image.data];
        },
      }),
    };
    siglusPaintMessageFilter(waku, canvas, {image: {}}, [10, 20, 30, 128]);
    return {data: observed.data, opacity: canvas.style.opacity};
  };
  assert.deepEqual(
    paintFilter(waku0),
    {data: undefined, opacity: '1'},
    'FILTER_CONFIG_COLOR=0 / FILTER_CONFIG_TR=0 leave pixels and opacity untouched',
  );
  assert.deepEqual(
    paintFilter(waku1),
    {data: [20, 40, 60, 200], opacity: String(128 / 255)},
    'FILTER_CONFIG_COLOR=1 / FILTER_CONFIG_TR=1 add RGB and apply alpha',
  );

  // WAKU layer preparation scans configured indices despite capacity hints.
  const graphicCalls = [];
  const layers = {
    config,
    files: new Map([
      ['g00/waku_a.g00', {}],
      ['g00/waku_b.g00', {}],
      ['g00/filter_a.g00', {}],
      ['g00/filter_b.g00', {}],
    ]),
    signal: new AbortController().signal,
    width: 800,
    height: 600,
    message: {hidden: false, style: {}, prepend() {}},
    frameIndex: 0,
    windowIndex: 0,
    node: () => {
      const canvas = new FakeW2El('canvas');
      canvas.dataset = {};
      return canvas;
    },
    graphic: async (name, cut = 0) => {
      graphicCalls.push([name, cut]);
      return {
        name,
        cut,
        width: 10,
        height: 8,
        x: 0,
        y: 0,
        centerX: 0,
        centerY: 0,
        image: {name, cut},
      };
    },
    resource: async () => ({count: 1}),
  };
  await siglusDisplayPrepareWakuLayers(layers);
  assert.deepEqual(
    [...layers.wakuAssets.keys()],
    [0, 1],
    'gameexe:WAKU.OBJECT.CNT=0 does not bound prepared WAKU layer objects',
  );
  assert.equal(layers.wakuAssets.get(0).config.wakuFile, 'waku_a');
  assert.equal(layers.wakuAssets.get(0).config.filterFile, 'filter_a');
  assert.equal(layers.wakuAssets.get(0).wakuLayer.dataset.siglusWakuFrame, '0');
  assert.equal(layers.wakuAssets.get(0).filterLayer.dataset.siglusWakuFilter, '0');
  assert.equal(layers.wakuAssets.get(1).wakuLayer.dataset.siglusWakuFrame, '1');
  assert.equal(layers.wakuAssets.get(1).filterLayer.dataset.siglusWakuFilter, '1');
  for (const name of ['waku_a', 'filter_a', 'waku_b', 'filter_b']) {
    assert.ok(
      graphicCalls.some(([loaded]) => loaded === name),
      `WAKU preparation loads ${name}`,
    );
  }

  // Real Player stage.mwnd file getters/setters and set_face consume the same keys.
  const {player} = makePlayer(Object.fromEntries(config));
  assert.equal(await cmd(player, [38, 3, -1, 0, 80]), 'waku_a', 'get_waku_file Gameexe');
  assert.equal(await cmd(player, [38, 3, -1, 0, 83]), 'filter_a', 'get_filter_file Gameexe');
  assert.equal(await cmd(player, [38, 3, -1, 0, 78], ['waku_override']), 0);
  assert.equal(await cmd(player, [38, 3, -1, 0, 80]), 'waku_override');
  assert.equal(await cmd(player, [38, 3, -1, 0, 79]), 0);
  assert.equal(await cmd(player, [38, 3, -1, 0, 80]), 'waku_a');
  assert.equal(await cmd(player, [38, 3, -1, 0, 81], ['filter_override']), 0);
  assert.equal(await cmd(player, [38, 3, -1, 0, 83]), 'filter_override');
  assert.equal(await cmd(player, [38, 3, -1, 0, 82]), 0);
  assert.equal(await cmd(player, [38, 3, -1, 0, 83]), 'filter_a');
  await cmd(player, [41], [0, 'face_a']);
  await cmd(player, [41], [1, 'face_b']);
  const faces = player.messageFaces.get(0);
  assert.deepEqual([faces.get(0).x, faces.get(0).y], [24, 24], 'set_face slot 0 offset');
  assert.deepEqual([faces.get(1).x, faces.get(1).y], [500, 80], 'set_face slot 1 offset');
});

test('w2-lane2-s8 WAKU wait icon keys: gameexe:WAKU.NNN.ICON_NO gameexe:WAKU.NNN.PAGE_ICON_NO gameexe:WAKU.NNN.ICON_POS gameexe:WAKU.NNN.ICON_POS_TYPE', async (t) => {
  installFakeW2Document(t);
  const iconLines = (posType) =>
    [
      '#WAKU.000.ICON_NO=3',
      '#WAKU.000.PAGE_ICON_NO=5',
      '#WAKU.000.ICON_POS=1, 20, 10',
      `#WAKU.000.ICON_POS_TYPE=${posType}`,
      '#ICON.003.FILE="wait_a"',
      '#ICON.003.SPEED=100',
      '#ICON.003.CNT=1',
      '#ICON.005.FILE="wait_b"',
      '#ICON.005.SPEED=100',
      '#ICON.005.CNT=1',
    ].join('\r\n') + '\r\n';
  const config = parseGameexe(iconLines(0));
  const graphicCalls = [];
  const makeState = (cfg) => ({
    config: cfg,
    files: new Map([
      ['g00/wait_a.g00', {}],
      ['g00/wait_b.g00', {}],
    ]),
    signal: new AbortController().signal,
    width: 800,
    height: 600,
    message: {hidden: false, style: {}, prepend() {}, append() {}},
    frameIndex: 0,
    windowIndex: 0,
    mwndLayout: {windowSize: [800, 600]},
    textMetrics: {
      x: 0,
      y: 0,
      width: 400,
      rows: 1,
      spacing: 0,
      lineSpace: 0,
      rubySize: 13,
      rubySpace: 2,
    },
    messageTextSize: 38,
    textMode: 'native',
    nativeWaitPen: {x: 456, y: 128},
    graphic: async (name, cut = 0) => {
      graphicCalls.push([name, cut]);
      return {
        name,
        cut,
        width: 10,
        height: 8,
        x: 0,
        y: 0,
        centerX: 0,
        centerY: 0,
        image: {name, cut},
      };
    },
    resource: async () => ({count: 1}),
    node: () => {
      const canvas = new FakeW2El('canvas');
      canvas.dataset = {};
      return canvas;
    },
  });
  const state = makeState(config);
  await siglusDisplayPrepareWakuLayers(state);
  const waku = state.wakuAssets.get(0).config;
  assert.equal(waku.iconNo, 3, 'gameexe:WAKU.NNN.ICON_NO parsed');
  assert.equal(waku.pageIconNo, 5, 'gameexe:WAKU.NNN.PAGE_ICON_NO parsed');
  assert.deepEqual(waku.iconPos, [1, 20, 10], 'gameexe:WAKU.NNN.ICON_POS parsed');
  assert.equal(waku.iconPosType, 0, 'gameexe:WAKU.NNN.ICON_POS_TYPE parsed');
  assert.ok(state.waitIcons.has(3), 'ICON_NO wait icon frames prepared');
  assert.ok(state.waitIcons.has(5), 'PAGE_ICON_NO wait icon frames prepared');

  siglusUpdateWaitIcon(state, true, false);
  assert.equal(
    state.waitIconElement.dataset.siglusWaitIcon,
    '3',
    'non-page wait selects ICON_NO',
  );
  assert.equal(state.waitIconElement.style.left, '780px', 'ICON_POS anchor 1 x');
  assert.equal(state.waitIconElement.style.top, '10px', 'ICON_POS anchor 1 y');
  siglusUpdateWaitIcon(state, false);
  siglusUpdateWaitIcon(state, true, true);
  assert.equal(
    state.waitIconElement.dataset.siglusWaitIcon,
    '5',
    'page wait selects PAGE_ICON_NO over ICON_NO',
  );
  assert.equal(state.waitIconElement.style.left, '780px');
  assert.equal(state.waitIconElement.style.top, '10px');
  siglusUpdateWaitIcon(state, false);

  // ICON_POS_TYPE=1 anchors the icon at the text pen instead of the window corner.
  const penState = makeState(parseGameexe(iconLines(1)));
  await siglusDisplayPrepareWakuLayers(penState);
  assert.equal(penState.wakuAssets.get(0).config.iconPosType, 1);
  siglusUpdateWaitIcon(penState, true, false);
  assert.equal(penState.waitIconElement.dataset.siglusWaitIcon, '3');
  assert.equal(penState.waitIconElement.style.left, '456px', 'ICON_POS_TYPE=1 text pen x');
  assert.equal(penState.waitIconElement.style.top, '128px', 'ICON_POS_TYPE=1 text pen y');
  siglusUpdateWaitIcon(penState, false);
  assert.ok(
    graphicCalls.some(([name]) => name === 'wait_a') &&
      graphicCalls.some(([name]) => name === 'wait_b'),
    'both configured icon files prepared',
  );
});

test('w2-lane2-s8 WAKU frame action buttons: gameexe:WAKU.BTN.CNT gameexe:WAKU.NNN.BTN.NNN.SE gameexe:WAKU.NNN.BTN.NNN.TYPE gameexe:WAKU.NNN.BTN.NNN.CALL', async (t) => {
  installFakeW2Document(t);
  const config = parseGameexe(
    [
      '#WAKU.BTN.CNT=0',
      '#WAKU.000.BTN.001.TYPE="save"',
      '#WAKU.000.BTN.001.FILE="frame01"',
      '#WAKU.000.BTN.001.POS=1, 30, 40',
      '#WAKU.000.BTN.001.SE=9',
      '#WAKU.000.BTN.000.TYPE="none"',
      '#WAKU.000.BTN.000.CALL="$sys_menu", "$sys_button"',
      '#WAKU.000.BTN.000.FILE="frame00"',
      '#WAKU.000.BTN.000.POS=0, 10, 20',
      '#WAKU.000.BTN.002.TYPE="bogus"',
      '#WAKU.000.BTN.002.FILE="frame02"',
      '#WAKU.000.BTN.002.POS=2, 50, 60',
    ].join('\r\n') + '\r\n',
  );
  assert.equal(config.get('WAKU.BTN.CNT'), '0');
  const drawn = [];
  const sounds = [];
  const hovers = [];
  const activated = [];
  const state = {
    config,
    files: new Map([
      ['g00/frame00.g00', {size: 1}],
      ['g00/frame01.g00', {size: 1}],
      ['g00/frame02.g00', {size: 1}],
    ]),
    signal: new AbortController().signal,
    frameActionsByWaku: new Map(),
    messageButtonStates: new Map(),
    windowIndex: 0,
    activateFrameAction: (action) => activated.push(action),
    onButtonSound: (se, kind) => sounds.push([se, kind]),
    enterButtonHover: (key, se) => hovers.push([key, se]),
    leaveButtonHover() {},
    resource: async () => ({count: 2}),
    graphic: async (name, cut) => ({
      width: 10 + cut,
      height: 20,
      x: 1,
      y: 2,
      centerX: 5,
      centerY: 6,
      image: {name, cut},
      name,
      cut,
    }),
    node: () => fakeW2Canvas(drawn),
    stage: new FakeW2El('div'),
  };
  await siglusPrepareFrameActions(state, 0);
  const entries = state.frameActionsByWaku.get(0);
  assert.deepEqual(
    entries.map((entry) => entry.action.id),
    [0, 1],
    'gameexe:WAKU.BTN.CNT=0 keeps all valid buttons in ascending id order; bogus TYPE skipped',
  );
  const called = entries[0];
  const save = entries[1];
  assert.equal(called.action.type, 'none', 'type none parsed');
  assert.equal(
    called.decorative,
    false,
    'gameexe:WAKU.NNN.BTN.NNN.CALL keeps a type-none button interactive',
  );
  assert.equal(called.action.call, 'WAKU.000.BTN.000.CALL', 'BTN CALL path bound');
  assert.ok(called.button, 'CALL button element built');
  called.button.listeners.get('click')({stopPropagation() {}});
  assert.equal(activated.length, 1, 'clicking CALL button activates its frame action');
  assert.equal(activated[0].type, 'none');
  assert.equal(activated[0].call, 'WAKU.000.BTN.000.CALL');
  assert.equal(save.action.type, 'save', 'gameexe:WAKU.NNN.BTN.NNN.TYPE save parsed');
  assert.equal(
    save.action.sound,
    9,
    'gameexe:WAKU.NNN.BTN.NNN.SE supplies the button sound index',
  );
  save.button.listeners.get('pointerenter')();
  assert.deepEqual(hovers, [['waku:0:1', 9]], 'hover propagates BTN SE');
  save.button.listeners.get('pointerdown')({button: 0});
  assert.deepEqual(sounds, [[9, 'push']], 'press plays BTN SE');
});

test('w2-lane2-s8 world capacity Gameexe keys: gameexe:WORLD.CNT', async () => {
  const config = parseGameexe('#WORLD.CNT=0\r\n');
  assert.equal(config.get('WORLD.CNT'), '0');
  const {player} = makePlayer(Object.fromEntries(config));
  assert.equal(await cmd(player, [38, 8, 1]), 0, 'first stage world alloc returns index 0');
  assert.equal(
    await cmd(player, [38, 8, 1]),
    1,
    'gameexe:WORLD.CNT=0 capacity hint does not block dynamic world allocation',
  );
  assert.equal(prop(player, [38, 8, -1, 0, 14]), 0, 'world 0 id index');
  assert.equal(prop(player, [38, 8, -1, 1, 14]), 1, 'world 1 id index');
  prop(player, [38, 8, -1, 1, 0], 777);
  assert.equal(prop(player, [38, 8, -1, 1, 0]), 777, 'world 1 channel write/read');
  assert.equal(await cmd(player, [38, 8, 2]), 0, 'free last world');
  assert.equal(prop(player, [38, 8, -1, 1, 0]), 0, 'freed world reads 0');
});

test('w2-lane2-s8 history viewport Gameexe keys: gameexe:MSGBK.DISP_MARGIN', async (t) => {
  installFakeW2Document(t);
  const config = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#MSGBK.BACK_FILE="bg_hist"',
      '#MSGBK.WINDOW_POS=10, 20',
      '#MSGBK.WINDOW_SIZE=800, 600',
      '#MSGBK.DISP_MARGIN=30, 20, 60, 40',
      '#MSGBK.MOJI_CNT=20, 15',
      '#MSGBK.MOJI_SPACE=-1, 10',
      '#MSGBK.MOJI_SIZE=24',
      '#MSGBK.MESSAGE_POS=30',
    ].join('\r\n') + '\r\n',
  );
  const layout = siglusHistoryLayout(config, () => undefined);
  assert.deepEqual(
    layout.dispMargin,
    [30, 20, 60, 40],
    'gameexe:MSGBK.DISP_MARGIN order left/right/top/bottom parsed',
  );
  assert.equal(layout.scrollWidth, 490, 'DISP_MARGIN left/right subtract from window width');
  assert.equal(layout.scrollHeight, 500, 'DISP_MARGIN top/bottom subtract from window height');

  const appended = [];
  const drawn = [];
  const controller = new AbortController();
  const state = {
    config,
    files: new Map([['g00/bg_hist.g00', {}]]),
    width: 1920,
    height: 1080,
    signal: controller.signal,
    stage: {ownerDocument: {getSelection: () => ({isCollapsed: true})}},
    systemLayer: {append: (el) => appended.push(el)},
    message: {style: {fontFamily: 'sans-serif'}},
    setSystemInput() {},
    preserveStageFocus(fn) {
      fn();
    },
    tableColor: () => undefined,
    onButtonSound() {},
    node: () => fakeW2Canvas(drawn),
    graphic: async (name, cut = 0) => ({
      image: {name, cut},
      width: 10,
      height: 20,
      x: 0,
      y: 0,
      centerX: 0,
      centerY: 0,
      name,
      cut,
    }),
    resource: async () => ({count: 1}),
  };
  const entry = {name: 'N', text: [{text: 'hi'}], voices: []};
  const promise = siglusShowHistory(
    state,
    [entry],
    () => {},
    () => true,
  );
  for (let i = 0; i < 40 && !appended[0]; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  const overlay = appended[0];
  assert.ok(overlay, 'history overlay built for DISP_MARGIN layout');
  const clip = collectAllW2(overlay).find(
    (el) => el.dataset?.siglusHistoryClip === '',
  );
  assert.ok(clip, 'history clip rectangle exists');
  assert.match(
    clip.style.cssText,
    /left:40px;top:80px;width:490px;height:500px/,
    'history clip uses WINDOW_POS + DISP_MARGIN left/top and reduced size',
  );
  overlay.onkeydown({key: 'Escape', stopPropagation() {}});
  assert.equal(await promise, undefined, 'Escape closes history overlay');
});

test('w2-lane2-s8 MWND layer/ruby Gameexe keys: gameexe:MWND.FILTER_LAYER_REP gameexe:MWND.NNN.RUBY_SIZE', (t) => {
  const config = parseGameexe(
    [
      '#SCREEN_SIZE=1920, 1080',
      '#MWND.FILTER_LAYER_REP=7x',
      '#MWND.WAKU_LAYER_REP=12',
      '#MWND.000.RUBY_SIZE=9',
      '#MWND.000.RUBY_SPACE=3',
      '#MWND.000.MESSAGE_POS=10, 5',
      '#MWND.000.WINDOW_POS=10, 20',
      '#MWND.000.WINDOW_SIZE=800, 200',
      '#MWND.000.MOJI_CNT=20, 2',
      '#MWND.000.MOJI_SPACE=0, 0',
      '#MWND.000.NAME_WINDOW_POS=0, 0',
      '#MWND.000.NAME_MESSAGE_POS=0, 0',
      '#MWND.000.NAME_DISP_MODE=2',
    ].join('\r\n') + '\r\n',
  );
  const orders = parseLayerOrders(config);
  assert.equal(
    orders.filterLayerRep,
    7,
    'gameexe:MWND.FILTER_LAYER_REP digit-prefix 7x -> 7',
  );
  assert.equal(orders.wakuLayerRep, 12, 'WAKU_LAYER_REP parsed alongside');
  assert.equal(parseLayerOrders(new Map()).filterLayerRep, 0, 'FILTER_LAYER_REP preset 0');
  const dom = installFakeSiglusDisplayDom(t);
  const makeDisplay = (cfg) => {
    const root = dom.makeRoot();
    return new SiglusDisplay(
      root,
      new Map(),
      cfg,
      1280,
      720,
      new AbortController().signal,
      () => {},
      {root, changed() {}, report() {}},
      () => {},
      () => false,
    );
  };
  assert.equal(
    makeDisplay(config).orders.filterLayerRep,
    7,
    'SiglusDisplay orders consume MWND.FILTER_LAYER_REP',
  );
  assert.equal(
    makeDisplay(new Map()).orders.filterLayerRep,
    0,
    'absent FILTER_LAYER_REP preset 0',
  );

  const layout = parseMwndLayout(config, 0);
  assert.equal(layout.rubySize, 9, 'gameexe:MWND.NNN.RUBY_SIZE parses the ruby font size');
  const state = bareW2MessageState(config);
  siglusSelectMessageWindow(state, 0);
  assert.equal(state.textMetrics.rubySize, 9, 'selectMessageWindow consumes RUBY_SIZE');
  assert.equal(
    state.nativeTextTop,
    -7,
    'RUBY_SIZE=9 + RUBY_SPACE=3 expands the ruby band to 5 - 9 - 3 = -7',
  );
  assert.equal(state.nativeText.style.top, '-7px', 'native canvas top follows ruby band');
});
