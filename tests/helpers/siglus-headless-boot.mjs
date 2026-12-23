/**
 * Headless Siglus player boot harness shared by the multi-game equivalence
 * tests. Adapted from tools/siglus-anemoi-sweep.mjs (createHeadlessPlayer):
 * a real SiglusPlayer prototype object with every field the constructor
 * would initialize, a proxy-backed fake display that synthesizes G00
 * metadata from real file headers, and the real SiglusAudio state machine
 * with only its WebAudio I/O stubbed. The virtual frame clock
 * (tools/siglus-sweep-clock.mjs) keeps deadline waits (native 1.1.141.3
 * timewait 0x54ffec / timewait_key 0x550057) at their native tick cadence
 * without spending wall-clock time.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  SiglusDisplay,
  siglusMessageButtonCount,
  siglusSetMessageButtonProperty,
} from '../../dist/engines/siglus/display.js';
import {SiglusAudio} from '../../dist/engines/siglus/audio.js';
import {parseMwndLayout, parseNoSaveObjectIds} from '../../dist/engines/siglus/mwnd.js';
import {SiglusPlayer} from '../../dist/engines/siglus/player.js';
import {SiglusVm, parseSiglusFlagCounts} from '../../dist/engines/siglus/vm.js';
import {SiglusJoypad} from '../../dist/engines/siglus/joypad.js';
import {SiglusOmvPlayback} from '../../dist/video/siglus-omv-playback.js';
import {MemoryStore} from '../../dist/platform/store.js';
import {
  createSweepFrameClock,
  makeSweepDelay,
  SWEEP_FRAME_SLICE_MS,
} from '../../tools/siglus-sweep-clock.mjs';

// Deterministic headless OMV stub (same contract as the sweep driver):
// stageMovieEffect awaits restoreFrame, sweepEndedMovies reads
// duration/rawTime/needsEndCheck, save checkpoints read rawTime/playing.
SiglusOmvPlayback.open = async (_source, _signal, loop = false) => ({
  loop: Boolean(loop),
  width: 1920,
  height: 1080,
  duration: 1000,
  elapsed: 0,
  playing: false,
  _started: false,
  presentedFrame: -1,
  get ended() {
    return !this.loop && this.elapsed >= this.duration;
  },
  get rawTime() {
    return this.elapsed;
  },
  get active() {
    return this.elapsed < this.duration;
  },
  get needsEndCheck() {
    return !this.loop && this._started;
  },
  play() {
    this.playing = true;
    this._started = true;
  },
  pause() {
    this.playing = false;
  },
  close() {
    this.playing = false;
    this._started = false;
  },
  seek(ms) {
    this.elapsed = ms;
  },
  async restoreFrame(ms) {
    this.seek(ms);
  },
  endLoop() {
    this.loop = false;
    this.seek(this.elapsed);
  },
  connect() {},
  currentFrame() {
    return null;
  },
});

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(String(k)) ? map.get(String(k)) : null),
    setItem: (k, v) => map.set(String(k), String(v)),
    removeItem: (k) => map.delete(String(k)),
    clear: () => map.clear(),
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
  };
}
if (!globalThis.localStorage) globalThis.localStorage = createMemoryStorage();
if (!globalThis.document) {
  globalThis.document = {
    addEventListener() {},
    removeEventListener() {},
    visibilityState: 'visible',
    hidden: false,
  };
}
if (!globalThis.AudioContext) {
  globalThis.AudioContext = class MockAudioContext {
    constructor() {
      this.state = 'running';
      this.currentTime = 0;
      this.sampleRate = 48000;
      this.destination = {};
    }
    createGain() {
      return {
        gain: {
          value: 1,
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          cancelScheduledValues() {},
        },
        connect() {},
        disconnect() {},
      };
    }
    addEventListener() {}
    removeEventListener() {}
    async resume() {}
    async close() {}
  };
}

export class NodeByteSource {
  constructor(absPath, size) {
    this.absPath = absPath;
    this.size = size;
  }
  async read(offset = 0, length = this.size - offset) {
    const fd = fs.openSync(this.absPath, 'r');
    try {
      const len = Math.max(0, Math.min(length, this.size - offset));
      const buf = Buffer.allocUnsafe(len);
      fs.readSync(fd, buf, 0, len, offset);
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    } finally {
      fs.closeSync(fd);
    }
  }
}

function collectGameFiles(dataDir) {
  const files = new Map();
  const absPaths = new Map();
  const walk = (absDir, relPrefix) => {
    if (!fs.existsSync(absDir)) return;
    for (const entry of fs.readdirSync(absDir, {withFileTypes: true})) {
      if (entry.name.startsWith('._') || entry.name.startsWith('.')) continue;
      const abs = path.join(absDir, entry.name);
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(abs, rel);
      } else if (entry.isFile()) {
        const lower = rel.toLowerCase();
        const size = fs.statSync(abs).size;
        files.set(lower, new NodeByteSource(abs, size));
        absPaths.set(lower, abs);
      }
    }
  };
  walk(dataDir, '');
  return {files, absPaths};
}

function makeG00MetaCache(files) {
  const cache = new Map();
  const lookupSingle = async (raw) => {
    const clean = String(raw ?? '')
      .trim()
      .replace(/\([^)]*\)$/, '')
      .trim()
      .replace(/^g00\//i, '')
      .replace(/\.g00$/i, '')
      .toLowerCase();
    if (!clean) return null;
    if (cache.has(clean)) return cache.get(clean);
    const key = `g00/${clean}.g00`;
    const src = files.get(key) ?? files.get(`${clean}.g00`);
    if (!src) {
      cache.set(clean, null);
      return null;
    }
    try {
      const hdr = await src.read(0, Math.min(src.size, 64));
      const view = new DataView(hdr.buffer, hdr.byteOffset, hdr.byteLength);
      const type = view.getUint8(0);
      const width = view.getUint16(1, true);
      const height = view.getUint16(3, true);
      let cutCount = 1;
      if (type === 2 && hdr.byteLength >= 9) {
        cutCount = Math.max(0, view.getInt32(5, true));
      }
      const meta = {
        width: width || 1,
        height: height || 1,
        cutCount: Math.max(1, cutCount),
        type,
        exists: true,
      };
      cache.set(clean, meta);
      return meta;
    } catch {
      const meta = {width: 128, height: 128, cutCount: 1, type: -1, exists: true, parseError: true};
      cache.set(clean, meta);
      return meta;
    }
  };
  return async (name) => {
    const text = String(name ?? '');
    if (!text) return null;
    if (text.includes('|') || text.includes('(')) {
      const parts = text
        .split('|')
        .map((p) => p.trim())
        .filter(Boolean);
      let firstMeta = null;
      let anyMissing = false;
      for (const p of parts) {
        // Composite specs may lead with a bare size tuple such as
        // "(1024,1024)|bs_yz20_07B(512,300)|..." (see siglusObjectGraphic
        // in display-graphics.ts): it names no file and must not make the
        // whole composite count as missing.
        if (/^\(\d+(?:\.\d+)?,\d+(?:\.\d+)?(?:,\d+(?:\.\d+)?)?\)$/.test(p)) continue;
        const m = await lookupSingle(p);
        if (!m) anyMissing = true;
        else if (!firstMeta) firstMeta = m;
      }
      if (anyMissing) return null;
      return firstMeta;
    }
    return lookupSingle(text);
  };
}

function createHeadlessAudio(files, config, root, saveKey) {
  const realAudio = new SiglusAudio(files, config, root, saveKey + ':audio');
  let bgm = undefined;
  const pcm = new Map();
  const missingAudioAssets = new Set();

  const hasAsset = (dirs, stem) => {
    if (!stem) return true;
    const lower = String(stem).toLowerCase();
    for (const dir of dirs) {
      for (const ext of ['owp', 'ogg', 'nwa', 'wav']) {
        if (files.has(`${dir}/${lower}.${ext}`) || files.has(`${lower}.${ext}`)) return true;
      }
    }
    return false;
  };

  // Override ONLY the WebAudio playback I/O methods; keep ALL real SiglusAudio volume/mix/chrkoe/fade/duck state!
  realAudio.resume = async () => {};
  realAudio.dispose = () => {};
  realAudio.resetPlayback = () => {
    bgm = undefined;
    pcm.clear();
  };
  realAudio.bgmStart = (name, loop = true) => {
    if (name && !realAudio.hasBgmTrack(name) && !hasAsset(['bgm'], name)) {
      missingAudioAssets.add(`bgm:${name}`);
    }
    bgm = {name, loop: Boolean(loop), ready: false};
  };
  realAudio.readyBgm = (name, loop = true) => {
    bgm = {name, loop: Boolean(loop), ready: true};
  };
  realAudio.resumeBgm = () => {
    if (bgm) bgm.ready = false;
  };
  realAudio.pauseBgm = () => {
    if (bgm) bgm.ready = true;
  };
  realAudio.bgmCheckpoint = () => (bgm ? {...bgm} : undefined);
  realAudio.restoreBgm = async (saved, level) => {
    bgm = saved ? {...saved} : undefined;
    if (level !== undefined) realAudio.setChannelLevel('bgm', level);
  };
  realAudio.bgmName = () => bgm?.name ?? '';
  realAudio.bgmPlayPosition = () => 0;
  realAudio.isLoopingBgm = (name) =>
    Boolean(bgm && !bgm.ready && bgm.loop && bgm.name.toLowerCase() === String(name).toLowerCase());
  realAudio.pcmStart = (slot, resource, opts = {}) => {
    if (typeof resource === 'string' && !hasAsset(['wav', 'bgm'], resource)) {
      missingAudioAssets.add(`pcm:${resource}`);
    }
    pcm.set(slot, {
      channel: slot,
      level: realAudio.channelLevel(`pcm:${slot}`),
      source: {
        resource,
        loop: Boolean(opts.loop),
        volumeType: opts.volumeType,
        character: opts.character,
      },
      ready: Boolean(opts.ready),
    });
  };
  realAudio.pcm = async (slot, resource, opts = {}) => {
    realAudio.pcmStart(slot, resource, opts);
  };
  realAudio.pausePcm = (slot) => {
    const p = pcm.get(slot);
    if (p) p.ready = true;
  };
  realAudio.resumePcm = (slot) => {
    const p = pcm.get(slot);
    if (p) p.ready = false;
  };
  realAudio.stopPcmChannels = () => {
    pcm.clear();
  };
  realAudio.pcmCheckpoint = () => [...pcm.values()].map((p) => JSON.parse(JSON.stringify(p)));
  realAudio.restorePcm = async (saved) => {
    pcm.clear();
    for (const p of saved ?? []) pcm.set(p.channel ?? p.slot, JSON.parse(JSON.stringify(p)));
  };
  realAudio.voiceStart = () => {};
  realAudio.voice = async () => {};
  realAudio.effectStart = (_channel, resource) => {
    if (typeof resource === 'string' && !hasAsset(['wav'], resource)) {
      missingAudioAssets.add(`se:${resource}`);
    }
  };
  realAudio.effect = async (channel, resource) => {
    realAudio.effectStart(channel, resource);
  };
  realAudio.effectDurationMs = async () => 100;
  realAudio.stop = (channel) => {
    if (!channel || channel === 'bgm') bgm = undefined;
    if (typeof channel === 'string' && channel.startsWith('pcm:')) {
      pcm.delete(Number(channel.slice(4)));
    }
  };
  realAudio.stopEffects = () => {};
  realAudio.prefetchSound = () => {};
  realAudio.prefetchVoice = () => {};
  realAudio.waitForEnd = async () => {};
  realAudio.channelState = (ch) => {
    if (ch === 'bgm') return bgm && !bgm.ready ? 1 : 0;
    if (typeof ch === 'string' && ch.startsWith('pcm:')) {
      const p = pcm.get(Number(ch.slice(4)));
      return p && !p.ready ? 1 : 0;
    }
    return 0;
  };
  realAudio.channelRemainingMs = () => 0;
  realAudio.isPending = () => false;
  realAudio.fadeRemaining = () => 0;
  realAudio._missingAudioAssets = missingAudioAssets;
  return realAudio;
}

function createHeadlessDisplay(config, width, height, getG00Meta, files) {
  let windowIndex = 0;
  const controls = {config, windowIndex, mwndLayout: parseMwndLayout(config, windowIndex)};
  let frameIndex = controls.mwndLayout.wakuNo;
  let messageHidden = false;
  let messageOpen = false;
  let currentName = '';
  let currentText = [];
  let textSize = undefined;
  let textColor = -1;
  let sceneCovered = false;
  let screenEffects = [];
  let rangedEffects = [];
  let rangedMessage = undefined;
  const objectMasks = new Map();
  const messageFilterFiles = new Map();
  const messageFrameFiles = new Map();
  const g00Buffers = new Map();
  const mwndLayerTuples = new Map();
  const mwndPenOffsets = new Map();
  const editBoxes = new Map();
  const unknownProxyCalls = new Set();
  const missingGraphics = new Set();

  // Synthetic input script state (for minigame / pointer-polled menu driving)
  const syntheticInput = {
    pointerX: Math.floor(width / 2),
    pointerY: Math.floor(height / 2),
    wheel: 0,
    mouseStates: new Map(), // button -> state
    keyStates: new Map(), // vk -> state
    keyDownQueue: [],
  };

  const buildGraphic = async (name) => {
    const meta = await getG00Meta(name);
    if (!meta && name && typeof name === 'string') {
      missingGraphics.add(name);
    }
    const w = meta?.width ?? 128;
    const h = meta?.height ?? 128;
    return {
      image: null,
      width: w,
      height: h,
      x: 0,
      y: 0,
      centerX: Math.floor(w / 2),
      centerY: Math.floor(h / 2),
      name,
      cutCount: meta?.cutCount ?? 1,
    };
  };

  const display = {
    config,
    width,
    height,
    _input: syntheticInput,
    _unknownProxyCalls: unknownProxyCalls,
    _missingGraphics: missingGraphics,
    get _rangedEffects() {
      return rangedEffects;
    },
    get _rangedMessage() {
      return rangedMessage;
    },
    get messageWindow() {
      return windowIndex;
    },
    get sceneCovered() {
      return sceneCovered;
    },
    isMessageOpen: () => messageOpen,
    windowDisplay: {
      isExpanded: false,
      fullscreenLayout: 'fit',
      setPresentation() {},
      setFullscreen(v) {
        this.isExpanded = Boolean(v);
      },
    },
    stage: {
      style: {},
      addEventListener() {},
      removeEventListener() {},
      // Real stage is an HTMLCanvasElement: syscom dialog handlers refocus
      // it after modal dialogs (syscom-commands.ts) and pointer input
      // captures on it (display-input.ts). Missing focus() threw
      // "state.display.stage.focus is not a function" on syscom 138/140/142.
      focus() {},
      setPointerCapture() {},
      releasePointerCapture() {},
      getBoundingClientRect: () => ({left: 0, top: 0, width, height}),
    },
    async prepare() {},
    dispose() {},
    openMovie(_name, loop) {
      return SiglusOmvPlayback.open(undefined, undefined, loop);
    },
    preloadMovie() {},
    clearPreloadedMovie() {},
    preloadGraphic() {},
    preloadPortrait() {},
    preloadCastFaces() {},
    preloadSharedCastGraphics() {},
    warmSceneCastAtlases() {},
    setTextMode() {},
    setMessageFont() {},
    setScreenSettings() {},
    setMessageFilter() {},
    disabledShortcutKeys: new Set(),
    setShortcutKeyDisabled: SiglusDisplay.prototype.setShortcutKeyDisabled,
    isShortcutKeyDisabled: SiglusDisplay.prototype.isShortcutKeyDisabled,
    setScenePaused() {},
    setSystemInput() {},
    setMessageDisplayed() {},
    setScreenEffect() {},
    setScreenEffects(effects) {
      screenEffects = effects;
    },
    // Real SiglusDisplay.setRangedEffects (display.ts) receives the front
    // ranged effects plus the message-coordinate resolver from
    // siglusApplyScreenEffects (screen-effects.ts). Without this method the
    // sweep proxy recorded it as an unknown display call.
    setRangedEffects(effects, message) {
      rangedEffects = effects;
      rangedMessage = message;
    },
    selectMessageWindow(idx) {
      controls.windowIndex = windowIndex = idx | 0;
      controls.mwndLayout = parseMwndLayout(config, windowIndex);
      frameIndex = controls.mwndLayout.wakuNo;
    },
    get messageWindowLayout() {
      return controls.mwndLayout;
    },
    setMessageWakus(idx, frame, name) {
      if (idx !== windowIndex) return;
      frameIndex = frame;
      controls.mwndLayout = {...controls.mwndLayout, wakuNo: frame, nameWakuNo: name};
    },
    finishMessageClose() {
      // This display completes all visibility transitions synchronously.
    },
    setMessageFrame(idx) {
      frameIndex = idx | 0;
    },
    prepareOpenAnimation() {},
    openMessage() {
      messageOpen = true;
    },
    async openMessageWithAnimation() {
      messageOpen = true;
    },
    closeMessage() {
      messageOpen = false;
      currentName = '';
      currentText = [];
    },
    async closeMessageWithAnimation() {
      messageOpen = false;
      currentName = '';
      currentText = [];
    },
    clearText() {
      currentName = '';
      currentText = [];
    },
    clearFace() {},
    face() {},
    name(value) {
      currentName = String(value ?? '');
    },
    append(value) {
      currentText.push({text: String(value ?? '')});
    },
    appendRun(value) {
      currentText.push({text: String(value ?? '')});
    },
    annotate(value, ruby) {
      currentText.push({text: String(value ?? ''), ruby: String(ruby ?? '')});
    },
    hasPendingRuby: () => false,
    centerText() {},
    newline() {
      currentText.push({text: '\n'});
    },
    setTextSize(size) {
      textSize = size;
    },
    setMessageTextColor(color) {
      textColor = color;
    },
    restoreMessageTextColors() {},
    setMessageSlide() {},
    finishMessageSlide() {},
    repPosition() {},
    setMwndPenOffset(idx, x, y) {
      mwndPenOffsets.set(idx, [x, y]);
    },
    resetMwndPenOffset(idx) {
      mwndPenOffsets.delete(idx);
    },
    setMwndLayerTuple(idx, tuple) {
      mwndLayerTuples.set(idx, tuple);
    },
    clearMwndLayerTupleFlag(idx) {
      mwndLayerTuples.delete(idx);
    },
    hideMessage(hidden) {
      messageHidden = Boolean(hidden);
    },
    setMessageHidden(hidden) {
      messageHidden = Boolean(hidden);
    },
    autosaveNotice() {},
    pageControls() {},
    messageButtonCount: (window) => siglusMessageButtonCount(controls, window),
    messageButtonPointerState: () => 0,
    messageButtonPositionEventActive: () => false,
    buttonState: () => 0,
    setMessageButtonProperty: (...args) => siglusSetMessageButtonProperty(controls, ...args),
    offsetMessageButton() {},
    async setMessageFilterFile(idx, file) {
      if (file) messageFilterFiles.set(idx, file);
      else messageFilterFiles.delete(idx);
    },
    clearMessageFilterFiles() {
      messageFilterFiles.clear();
    },
    async setMessageFrameFile(idx, file) {
      if (file) messageFrameFiles.set(idx, file);
      else messageFrameFiles.delete(idx);
    },
    clearMessageFrameFiles() {
      messageFrameFiles.clear();
    },
    fontChoices: () => [],
    sampleInput() {},
    sampleKeyInput() {},
    sampleMouseInput() {},
    clearInput() {
      syntheticInput.mouseStates.clear();
      syntheticInput.keyStates.clear();
      syntheticInput.wheel = 0;
    },
    clearKeyInput() {
      syntheticInput.keyStates.clear();
    },
    clearMouseInput() {
      syntheticInput.mouseStates.clear();
      syntheticInput.wheel = 0;
    },
    movePointer(x, y) {
      syntheticInput.pointerX = x;
      syntheticInput.pointerY = y;
    },
    pointerPosition: (axis) => (axis === 1 ? syntheticInput.pointerY : syntheticInput.pointerX),
    inputState: (code, op) => {
      if (code === 0 || code === 1) return syntheticInput.mouseStates.get(`${code}:${op}`) ?? 0;
      return syntheticInput.keyStates.get(`${code}:${op}`) ?? 0;
    },
    virtualKeyState: (vk, op) => syntheticInput.keyStates.get(`${vk}:${op}`) ?? 0,
    consumeKeyHold: (vk) => syntheticInput.keyStates.get(`${vk}:16`) ?? 0,
    consumeMouseHold: (btn) => syntheticInput.mouseStates.get(`${btn}:16`) ?? 0,
    inputWheel: () => {
      const w = syntheticInput.wheel;
      syntheticInput.wheel = 0;
      return w;
    },
    editBox(id, member, n, s) {
      if (member === 0) {
        editBoxes.set(id, {text: '', focused: true});
        return 0;
      }
      if (member === 1) {
        editBoxes.delete(id);
        return 0;
      }
      if (member === 2) {
        const cur = editBoxes.get(id) ?? {text: '', focused: false};
        cur.text = s(0);
        editBoxes.set(id, cur);
        return 0;
      }
      if (member === 3) return editBoxes.get(id)?.text ?? '';
      if (member === 4) return editBoxes.has(id) ? 1 : 0;
      return 0;
    },
    clearEdits() {
      editBoxes.clear();
    },
    clearEditBoxInputs() {
      editBoxes.clear();
    },
    syncObjectButtonGroups() {},
    selectionInputReady: () => true,
    clearSelectionButtons() {},
    finishSelectionButtons() {},
    async show() {},
    async showCast() {},
    async showSystemObjects() {},
    clearSystemObjects() {},
    clearSystemFrontObjects() {},
    async showMessageObjects() {},
    async showMessageFaces() {},
    refreshObjects() {},
    updateStageObjectPositions() {},
    updateSystemObjectPositions() {},
    showHistory() {},
    finishWipe: () => false,
    async loadMaskWipe(name) {
      if (name && !files.has(`g00/${String(name).toLowerCase()}.g00`)) {
        missingGraphics.add(`mask:${name}`);
      }
      return undefined;
    },
    async setObjectMask(slot, name) {
      if (name) {
        if (!files.has(`g00/${String(name).toLowerCase()}.g00`))
          missingGraphics.add(`mask:${name}`);
        objectMasks.set(slot, {slot, name, x: 0, y: 0});
      } else {
        objectMasks.delete(slot);
      }
    },
    setObjectMaskOffset(slot, axis, value) {
      const m = objectMasks.get(slot);
      if (m) {
        if (axis === 0) m.x = value;
        else m.y = value;
      }
    },
    getObjectMaskOffset(slot, axis) {
      const m = objectMasks.get(slot);
      return m ? (axis === 0 ? m.x : m.y) : 0;
    },
    setObjectMaskEvent() {},
    saveObjectMasks: () => [...objectMasks.values()].map((m) => ({...m})),
    async restoreObjectMasks(masks) {
      objectMasks.clear();
      for (const m of masks ?? []) objectMasks.set(m.slot, {...m});
    },
    startQuake() {},
    startZoomQuake() {},
    startShakeSteps() {},
    shake() {},
    endShake() {},
    quakeCheck: () => 0,
    quakeRemainingMs: () => 0,
    dizzy() {},
    sepia() {},
    throb() {},
    endEffect() {},
    endLayerEffects() {},
    fadeStageEffects() {},
    retireStageEffects() {},
    hasStageEffectChanges: () => false,
    stageGan() {},
    stageMovieEffect() {},
    stageRectangleEffect() {},
    async setBackground(_bg, _ms, _fan, _wait, covered) {
      sceneCovered = Boolean(covered);
    },
    async setG00Buffer(slot, name) {
      if (name) {
        const g = await buildGraphic(name);
        g00Buffers.set(slot, g);
      } else {
        g00Buffers.delete(slot);
      }
    },
    clearG00Buffers() {
      g00Buffers.clear();
    },
    async graphic(name) {
      return buildGraphic(name);
    },
    async objectGraphic(name) {
      return buildGraphic(name);
    },
    async numberGraphic(name) {
      return buildGraphic(name);
    },
    async savedThumbnail() {
      return {
        image: null,
        width: 320,
        height: 180,
        x: 0,
        y: 0,
        centerX: 160,
        centerY: 90,
        name: 'thumb',
        cutCount: 1,
      };
    },
    async capturedGraphic() {
      return {
        image: null,
        width,
        height,
        x: 0,
        y: 0,
        centerX: width >> 1,
        centerY: height >> 1,
        name: 'capture',
        cutCount: 1,
      };
    },
    rectangle(w, h, r, g, b, a, x = 0, y = 0) {
      return {
        image: null,
        width: w,
        height: h,
        x,
        y,
        centerX: 0,
        centerY: 0,
        rgba: [r, g, b, a],
        cutCount: 1,
      };
    },
    async capturePng() {
      return new Uint8Array([137, 80, 78, 71]);
    },
    async captureBmp() {
      return new Uint8Array([66, 77, 0, 0]);
    },
    async captureThumbnail() {
      return new Uint8Array([137, 80, 78, 71]);
    },
    saveMessage() {
      return {
        index: windowIndex,
        frame: frameIndex,
        open: messageOpen,
        hidden: messageHidden,
        name: currentName,
        text: currentText.map((t) => ({...t})),
        size: textSize,
        color: textColor,
      };
    },
    async loadMessage(saved) {
      this.selectMessageWindow(saved.index ?? 0);
      frameIndex = saved.frame ?? 0;
      messageOpen = Boolean(saved.open);
      messageHidden = Boolean(saved.hidden);
      currentName = saved.name ?? '';
      currentText = (saved.text ?? []).map((t) => ({...t}));
      textSize = saved.size;
      textColor = saved.color ?? -1;
    },
    saveGans: () => [],
    saveMovieEffects: () => [],
    saveRectangleEffects: () => [],
    // Presenter-clock domain + quake lifecycle (Phase 8 slice 06):
    // the headless display has no pause freeze, so presenterNow is the
    // raw clock and quakes settle to identity across a load.
    presenterNow: () => performance.now(),
    saveQuakes: () => undefined,
    clearQuakes: () => {},
    clearExcallQuakes: () => {},
    restoreQuakes: () => {},
    async loadStageEffects() {},
    graphicPixelChannel: () => 255,
    async graphicCutCount(name) {
      const meta = await getG00Meta(name);
      return meta?.cutCount ?? 1;
    },
  };

  return new Proxy(display, {
    get(target, prop, receiver) {
      if (prop in target) return Reflect.get(target, prop, receiver);
      if (typeof prop === 'string') {
        unknownProxyCalls.add(prop);
        return () => 0;
      }
      return undefined;
    },
  });
}

export function createHeadlessPlayer(game, files, getG00Meta, shared = {}) {
  const observedCommands = shared.observedCommands ?? new Set();
  const observedProperties = shared.observedProperties ?? new Set();
  const observedGameexe = shared.observedGameexe ?? new Set();
  const [width, height] = (game.config.get('SCREEN_SIZE') ?? '1920, 1080')
    .split(',')
    .map((v) => Number(v.trim()) || 0);

  const root = {
    dataset: {},
    style: {},
    ownerDocument: {
      defaultView: {
        localStorage: globalThis.localStorage,
        navigator: {getGamepads: () => []},
      },
      hasFocus: () => true,
    },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => true,
  };

  const display = createHeadlessDisplay(
    game.config,
    width || 1920,
    height || 1080,
    getG00Meta,
    files,
  );
  const audio = createHeadlessAudio(files, game.config, root, game.saveKey);
  const controller = new AbortController();
  const player = Object.create(SiglusPlayer.prototype);

  // Match EVERY field declared on SiglusPlayer (player.ts lines 536..865)
  Object.assign(player, {
    root,
    game,
    display,
    audio,
    controller,
    objects: [new Map(), new Map()],
    messageObjects: new Map(),
    backMessageObjects: new Map(),
    messageFaces: new Map(),
    messageButtonOffsets: new Map(),
    messageCloseAnimations: new Map(),
    messageOpenAnimations: new Map(),
    messageFilterFiles: new Map(),
    messageFrameFiles: new Map(),
    mwndWindowOverrides: new Map(),
    stageEffects: new Map(),
    maskEvents: new Map(),
    messageObjectsDirty: false,
    systemObjectsDirty: false,
    excallAllocated: false,
    excallFlags: new Map(),
    groupProps: new Map(),
    selectionSaves: [],
    lastKoeNo: -1,
    lastKoeChar: -1,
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
    keyWaitDisabled: false,
    scriptFlag10: false,
    skipTriggerArmed: false,
    skipTriggerFired: false,
    msgAsyncMode: false,
    msgAsyncModeOnce: false,
    msgAsyncMode377: false,
    scriptAutoMode: false,
    scriptAutoModeMojiWait: -1,
    scriptAutoModeMinWait: -1,
    autoSkipEnabled: false,
    mouseMoveByKeyDisabled: false,
    autoModeMojiCnt: 0,
    wipeKeyWaitMode: -1,
    systemFrontObjectsDirty: false,
    messageHidden: false,
    quakeStopped: false,
    timeStopped: false,
    joypad: new SiglusJoypad(),
    joypadModeOverride: -1,
    excallJoypadModeOverride: -1,
    scriptFlag96: false,
    scriptBgmFade: false,
    scriptMsgBackDispOff: false,
    scriptFlag68: false,
    scriptFlag69: false,
    scriptFlag70: false,
    scriptMouseCursorHideOnoff: -1,
    scriptMouseCursorHideTime: -1,
    mouseCursorNo: 0,
    mouseCursorUrls: new Map(),
    systemSkipDisabled: false,
    systemCallDepth: 0,
    readSkipEnabled: false,
    playTimeBase: 0n,
    globalExtraSwitches: new Map(),
    localExtraSwitches: new Map(),
    localExtraSwitchEnable: new Map(),
    localExtraSwitchExist: new Map(),
    localExtraModeValues: new Map(),
    localExtraModeEnable: new Map(),
    localExtraModeExist: new Map(),
    pendingFrameWatchers: new Set(),
    messagePointerChanged: false,
    scriptMessageAnimationsDisabled: false,
    pageReadFlags: [],
    readFlags: new Map(),
    pageAlreadyRead: false,
    autoEnabled: false,
    pageCharacters: 0,
    voiceMode: 0,
    playbackDefaults: {
      messageSpeed: 50,
      autoCharacterWait: 50,
      autoMinimumWait: 500,
      voiceDuckLevel: 128,
      messageNowait: false,
      voiceDuckEnabled: true,
    },
    playback: {
      messageSpeed: 50,
      autoCharacterWait: 50,
      autoMinimumWait: 500,
      voiceDuckLevel: 128,
      messageNowait: false,
      voiceDuckEnabled: true,
    },
    options: new Map(),
    messageFont: {name: '', bold: false, shadow: 0, showProportional: false},
    defaultMessageFont: {name: '', bold: false, shadow: 0, showProportional: false},
    screenSettings: {
      fullscreen: false,
      windowScale: 1,
      fullscreenLayout: 'fit',
      scaleX: 1,
      scaleY: 1,
      offsetX: 0,
      offsetY: 0,
      syncScale: true,
    },
    defaultScreenSettings: {
      fullscreen: false,
      windowScale: 1,
      fullscreenLayout: 'fit',
      scaleX: 1,
      scaleY: 1,
      offsetX: 0,
      offsetY: 0,
      syncScale: true,
    },
    moviePlayer: 'wmp',
    // Real SiglusConfiguration surface (configuration.ts): syscom
    // 138/140/142 call screen/autoMode/font, movie-player and joypad
    // config call moviePlayer/joypad, shareCapture/pickCaptureBmp for
    // capture sharing. A no-op stub is a cancelled dialog (apply never
    // fires); the stale openScreen/openFont/openMovie names threw
    // "configuration.screen is not a function" on __sys_config_system.
    configuration: {
      screen: async () => undefined,
      autoMode: async () => undefined,
      font: async () => undefined,
      moviePlayer: async () => undefined,
      joypad: async () => undefined,
      shareCapture: async () => undefined,
      pickCaptureBmp: async () => undefined,
    },
    systemCounters: new Map(),
    sceneCounters: new Map(),
    waitingForPage: false,
    systemMenuEnabled: true,
    userMessageHidden: false,
    inputSampled: false,
    pointerFlicks: [undefined, undefined],
    pointerFlickPending: [false, false],
    pointerFlickActive: [false, false],
    filterDefaults: [0, 0, 0, 255],
    filterColor: [0, 0, 0, 255],
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
    backButtonGroups: new Map(),
    decisions: new Map(),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    objectsDirty: false,
    pages: 0,
    pendingText: false,
    pendingLoadSound: false,
    pendingLoadWipe: false,
    printing: false,
    revealWholePage: false,
    speed: -1,
    startScene: game.config.get('START_SCENE')?.split('"')[1] ?? '_start',
    movies: {
      playing: false,
      progress: null,
      async play() {
        return true;
      },
      stop() {},
      close() {},
    },
    objectMovies: new Set(),
    messageButtonsEnabled: true,
    disabledMessageButtons: new Set(),
    saveStore: new MemoryStore(),
    saves: new Map(),
    quickSaves: new Map(),
    endSaves: new Map(),
    innerSaves: new Map(),
    saveHistory: [],
    lastSaveHistoryTime: -Infinity,
    dayStage: false,
    lastSelectionMessage: '',
    voiceSpeedSwitches: [false, false, false],
    voiceSpeedRate: 100,
    dialogConfirmEnabled: true,
    system: new Map(),
    galleryFlags: new Map(),
    unhandledCommands: new Map(),
    unhandledProperties: new Map(),
    auditObserve: {
      commands: observedCommands,
      properties: observedProperties,
      gameexe: observedGameexe,
    },
    skip: false,
    skipAllowed: true,
    stageProperties: new Map(),
    castAnchors: new Map(),
    usesLegacyIncludes: false,
    databases: new Map(),
    bgmListened: new Set(),
    cgTable: new Map(),
    cgNameByFlag: new Map(),
    cgFlags: new Map(),
    worldsByPage: new Map(),
    btnSelItemsByPage: new Map(),
    cgFlagLimit: Number(game.config.get('CGTABLE_FLAG_CNT') ?? 10000),
    cgTableLoaded: false,
    cgTableDisabled: false,
    noSaveObjectIds: parseNoSaveObjectIds(game.config),
    namaeIds: new Map(),
    namaeValues: new Map(),
    namaeAliases: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    endingFrameActions: new Set(),
    pendingButtonCalls: [],
    flushingButtonCalls: false,
    tickingFrameActions: false,
    pcmEvents: new Map(),
    currentCast: [],
    currentCastCostumes: [],
    backlog: [],
    historyPoints: new WeakMap(),
    pageVoices: [],
  });

  // Load real namae aliases
  for (const value of game.config.nameEntries ?? []) {
    const match = /^"([^"]*)"\s*,\s*"([^"]*)"/.exec(value);
    if (match) player.namaeAliases.set(match[1].toLowerCase(), match[2]);
  }

  return player;
}

function checkForNaNs(obj, label, out) {
  if (out.length >= 10) return;
  if (typeof obj === 'number') {
    if (!Number.isFinite(obj)) out.push(`${label}=${obj}`);
    return;
  }
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) checkForNaNs(obj[i], `${label}[${i}]`, out);
    return;
  }
  if (obj instanceof Map) {
    for (const [k, v] of obj) checkForNaNs(v, `${label}.get(${k})`, out);
    return;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'endAt' && v === Infinity) continue;
    // Looping object events use Web Animations timing and serialize as loop: true.
    if (k === 'iterations' && v === Infinity && label.endsWith('.time')) continue;
    if (k === 'image' || k === 'movie' || k === 'frames') continue;
    checkForNaNs(v, `${label}.${k}`, out);
  }
}

function normalizeSnapshotForDiff(snap) {
  const clone = JSON.parse(JSON.stringify(snap));
  const scrub = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) scrub(item);
      return;
    }
    if ('elapsed' in node && typeof node.elapsed === 'number') node.elapsed = 0;
    for (const k of Object.keys(node)) scrub(node[k]);
  };
  delete clone.historyPoints;
  scrub(clone);
  return clone;
}

function deepDiff(a, b, p = '$', out = []) {
  if (out.length >= 20) return out;
  if (Object.is(a, b)) return out;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') {
    out.push(`${p}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
    return out;
  }
  if (Array.isArray(a) !== Array.isArray(b)) {
    out.push(`${p}: array mismatch`);
    return out;
  }
  if (Array.isArray(a)) {
    if (a.length !== b.length) {
      out.push(`${p}.length: ${a.length} !== ${b.length}`);
      return out;
    }
    for (let i = 0; i < a.length; i++) deepDiff(a[i], b[i], `${p}[${i}]`, out);
    return out;
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (!(k in a)) out.push(`${p}.${k}: missing before, after=${JSON.stringify(b[k])}`);
    else if (!(k in b)) out.push(`${p}.${k}: lost after, before=${JSON.stringify(a[k])}`);
    else deepDiff(a[k], b[k], `${p}.${k}`, out);
  }
  return out;
}

function findButtonsInStage(player, group) {
  const map = group >= 100_000 ? player.systemObjects : player.objects[0];
  const buttons = [];
  const scan = (m) => {
    if (!m) return;
    for (const obj of m.values()) {
      if (
        obj.button &&
        obj.button.group === group &&
        obj.visible &&
        !obj.disabled &&
        !obj.clickDisable
      ) {
        buttons.push({id: obj.button.id, name: obj.name ?? '', obj});
      }
      if (obj.children) scan(obj.children);
    }
  };
  scan(map);
  return buttons;
}

/**
 * Resolve the directory that actually holds Scene.pck/Gameexe.dat for a
 * corpus entry. Some titles wrap the data dir (FORTUNE×WORLD keeps it in
 * StartData/GameData, Angel Beats in 1st_beat); probing the filesystem is
 * data selection only and never engine behaviour selection.
 */
export function resolveGameDataDir(gameDir) {
  const hasPack = (dir) =>
    fs.existsSync(path.join(dir, 'Scene.pck')) &&
    (fs.existsSync(path.join(dir, 'Gameexe.dat')) || fs.existsSync(path.join(dir, 'gameexe.dat')));
  if (hasPack(gameDir)) return gameDir;
  if (!fs.existsSync(gameDir)) return null;
  for (const entry of fs.readdirSync(gameDir, {withFileTypes: true})) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(gameDir, entry.name);
    if (hasPack(candidate)) return candidate;
    if (!fs.existsSync(candidate)) continue;
    for (const sub of fs.readdirSync(candidate, {withFileTypes: true})) {
      if (!sub.isDirectory()) continue;
      const nested = path.join(candidate, sub.name);
      if (hasPack(nested)) return nested;
    }
  }
  return null;
}

export async function loadHeadlessGame(dataDir, indexes) {
  const files = indexes?.get(dataDir) ?? collectGameFiles(dataDir).files;
  indexes?.set(dataDir, files);
  const {openSiglusGame} = await import('../../dist/engines/siglus/player.js');
  const game = await openSiglusGame(files);
  return {game, files, getG00Meta: makeG00MetaCache(files)};
}

/**
 * Boot one headless story run from `entryScene` (default: the Gameexe
 * START_SCENE) for a bounded page budget. Dialogue page waits are answered
 * immediately; button groups pick deterministically (a button whose object
 * name contains "start" wins for title menus, otherwise `choicePick`).
 * At every page in `verifySaveAtPages` the live state must survive
 * captureSave -> JSON -> restoreSave -> captureSave at a frozen clock,
 * including messageFaces (a waitsForInput=false restore keeps them; see
 * tests/siglus-save-equivalence.test.mjs). Object geometry (front/back
 * objects, message objects and faces, stage effects) must stay free of
 * non-finite numbers.
 */
export async function bootHeadlessGame(
  game,
  files,
  getG00Meta,
  {
    entryScene = game.config.get('START_SCENE')?.split('"')[1] ?? '_start',
    entry = 0,
    maxPages = 75,
    maxCommands = 60000,
    timeoutMs = 6000,
    choicePick = 0,
    preferButton = null,
    verifySaveAtPages = new Set([10, 25, 50]),
    maxPollTicks = 600,
    onPageWait = null,
    realPageFlow = false,
    beforeAdvance = null,
    onCommand = null,
  } = {},
) {
  const shared = {
    observedCommands: new Set(),
    observedProperties: new Set(),
    observedGameexe: new Set(),
  };
  const player = createHeadlessPlayer(game, files, getG00Meta, shared);
  await player.loadCgTable();

  const origCommand = player.command.bind(player);
  const origProperty = player.property.bind(player);
  const [menu, menuEntry] = (game.config.get('MENU_SCENE') ?? '"__sys_menu", 0').split(',');

  let cmds = 0;
  let pages = 0;
  let pollTicks = 0;
  let dispCount = 0;
  const lastCommands = [];
  const lastProperties = [];
  const nanViolations = [];
  const saveDiffFailures = [];
  let runtimeError = null;
  let stoppedReason = 'completed';

  const pickButton = (buttons) => {
    // A script can add an unlocked story after persistent menu controls.
    // Only choose among live, visible buttons in the active group.
    const preferred = preferButton && buttons.find(preferButton);
    if (preferred) return preferred;
    const startish = buttons.find((b) => /start/i.test(b.name ?? ''));
    if (startish) return startish;
    return buttons[choicePick % buttons.length];
  };
  const pickActiveButton = () => {
    for (const group of player.activeGroups) {
      if (player.decisions.has(group)) continue;
      const buttons = findButtonsInStage(player, group);
      if (buttons.length > 0) {
        player.decisions.set(group, pickButton(buttons).id);
        player.decisionReady?.();
        return true;
      }
    }
    return false;
  };
  const advanceSyntheticInput = () => {
    pollTicks++;
    // Pointer-polled menus and input-wait loops (mouse.next/input.next,
    // input.next.key ops) never enter a button-group decision. Present
    // every sampled op over the cycle (1=on_down, 4=on_up, 5=on_down_up,
    // 6=is_down, 16=hold; input-state.ts readSiglusMouseButtonState /
    // readSiglusVirtualKeyState, native 0x552e20/0x553230) for the left
    // mouse button and the confirm keys (VK_RETURN=13, 'X'=88, native
    // 0xa87540), then the right button / cancel keys (27, 90), then the
    // direction keys (38/40/37/39, native 0x645bc7). The pointer rests
    // over a visible button (start-named first) during the press phases.
    const inp = player.display._input;
    if (inp) {
      inp.mouseStates.clear();
      inp.keyStates.clear();
      const phase = pollTicks % 8;
      const setMouse = (btn, ops) => {
        for (const op of ops) inp.mouseStates.set(`${btn}:${op}`, 1);
      };
      const setKeys = (vks, ops) => {
        for (const vk of vks) for (const op of ops) inp.keyStates.set(`${vk}:${op}`, 1);
      };
      if (phase === 0) {
        // Pointer-polled menus nest their hit areas: title buttons are
        // children of a world object and map spots are framed children
        // with no button group at all (script hit-tests pointer against
        // object x/y + width/height props 24/25). Scan recursively:
        // visible buttons first (start-named wins), otherwise the
        // smallest visible framed object (backgrounds stay excluded in
        // practice because spots/buttons are smaller).
        let target = null;
        let framed = null;
        const scan = (map, depth) => {
          if (!map || depth > 6) return;
          const values = map instanceof Map ? map.values() : map;
          for (const obj of values) {
            if (obj.visible && !obj.disabled) {
              if (obj.button) {
                if (/start/i.test(obj.name ?? '')) {
                  target = obj;
                  return;
                }
                target ??= obj;
              } else if (obj.frames?.[0]?.width > 0 && obj.frames[0].height > 0) {
                const area = obj.frames[0].width * obj.frames[0].height;
                if (!framed || area < framed.area) framed = {obj, area};
              }
            }
            if (obj.children) scan(obj.children, depth + 1);
            if (target && /start/i.test(target.name ?? '')) return;
          }
        };
        for (const map of [player.systemObjects, player.objects[0], player.objects[1]]) {
          scan(map, 0);
          if (target && /start/i.test(target.name ?? '')) break;
        }
        if (target) {
          inp.pointerX = (target.x ?? 0) + 20;
          inp.pointerY = (target.y ?? 0) + 20;
        } else if (framed) {
          const frame = framed.obj.frames[0];
          inp.pointerX = (framed.obj.x ?? 0) + Math.floor(frame.width / 2);
          inp.pointerY = (framed.obj.y ?? 0) + Math.floor(frame.height / 2);
        }
        setMouse(0, [1, 5, 6, 16]);
        setKeys([13, 88], [1, 5, 6, 16]);
      } else if (phase === 2) {
        setMouse(0, [4]);
        setKeys([13, 88], [4]);
      } else if (phase === 4) {
        setMouse(1, [1, 5, 6, 16]);
        setKeys([27, 90], [1, 5, 6, 16]);
      } else if (phase === 6) {
        setKeys([38, 40, 37, 39], [1, 5, 6, 16]);
        inp.wheel = 1;
      }
    }
    pickActiveButton();
  };
  const pollTickLimit = () => {
    if (pollTicks > maxPollTicks) {
      stoppedReason = 'maxPollTicks';
      player.controller.abort(new Error('SWEEP_LIMIT'));
    }
  };

  const frameClock = createSweepFrameClock(performance, realPageFlow ? {startMs: 1000} : {});
  player.delay = makeSweepDelay(frameClock, () => {
    advanceSyntheticInput();
    pollTickLimit();
  });
  player.nextInput = async () => {
    player.controller.signal.throwIfAborted();
    frameClock.advance(SWEEP_FRAME_SLICE_MS);
    advanceSyntheticInput();
    pollTickLimit();
    // pollTickLimit aborts the controller past the poll budget; without
    // re-checking, a select loop whose decision never lands spins here
    // forever because this stub returns immediately on every tick.
    player.controller.signal.throwIfAborted();
  };
  player.waitAudio = async () => 0;
  player.waitObjectMovie = async () => 0;
  player.playMovie = async () => 0;
  player.printMessage = async (text) => {
    player.display.append(text);
  };
  player.runSelbtn = async (cmd) => {
    const choices = (cmd?.args ?? []).filter((a) => typeof a === 'string' && a.length > 0);
    return choices.length > 0 ? choicePick % choices.length : 0;
  };
  player.awaitDecision = async (group) => {
    const buttons = findButtonsInStage(player, group);
    return buttons.length > 0 ? pickButton(buttons).id : 0;
  };
  const processPage = player.pageInput.bind(player);
  if (realPageFlow) {
    // Drive the real page boundary, including continuation, read flags and backlog.
    // Keep browser storage and user input outside the headless session.
    player.usesLegacyIncludes =
      game.pack.commandNames.includes('$bs_disp_in') &&
      game.pack.commandNames.includes('$check_file_exist') &&
      game.pack.commandNames.includes('$$auto_centering');
    player.waitAtPage = async () => beforeAdvance?.(player, pages + 1);
    player.scheduleReadFlagsFlush = () => {};
    player.scriptFlag30 = false;
    player.scriptMouseCursorForceHidden = false;
    player.historyNext = false;
    player.saveTitle = '';
  }
  player.pageInput = async (continuesMessage = false) => {
    const previousPoint = player.savePoint;
    if (realPageFlow) await processPage(continuesMessage);
    const pagePoint =
      realPageFlow && player.savePoint !== previousPoint ? player.savePoint : undefined;
    pages++;
    pollTicks = 0;
    checkForNaNs(player.objects[0], `objects[0]@page${pages}`, nanViolations);
    checkForNaNs(player.objects[1], `objects[1]@page${pages}`, nanViolations);
    checkForNaNs(player.stageEffects, `stageEffects@page${pages}`, nanViolations);
    checkForNaNs(player.messageObjects, `messageObjects@page${pages}`, nanViolations);
    checkForNaNs(player.backMessageObjects, `backMessageObjects@page${pages}`, nanViolations);
    checkForNaNs(player.messageFaces, `messageFaces@page${pages}`, nanViolations);
    if (onPageWait) await onPageWait(player, pages, continuesMessage, pagePoint);
    if (verifySaveAtPages.has(pages)) {
      const origWait = player.waitAtPage;
      const origNow = performance.now;
      const frozen = origNow.call(performance);
      player.waitAtPage = async () => {};
      performance.now = () => frozen;
      try {
        const s0 = JSON.parse(JSON.stringify(player.captureSave(false, true, 0)));
        await player.restoreSave({...s0, waitsForInput: false});
        const sA = JSON.parse(JSON.stringify(player.captureSave(false, true, 0)));
        await player.restoreSave({...sA, waitsForInput: false});
        const sB = JSON.parse(JSON.stringify(player.captureSave(false, true, 0)));
        const diffs = deepDiff(normalizeSnapshotForDiff(sA), normalizeSnapshotForDiff(sB));
        if (diffs.length > 0) saveDiffFailures.push({page: pages, diffs: diffs.slice(0, 6)});
      } finally {
        performance.now = origNow;
        player.waitAtPage = origWait;
      }
    }
    if (pages >= maxPages) {
      stoppedReason = `maxPages=${maxPages}`;
      player.controller.abort(new Error('SWEEP_LIMIT'));
    }
  };

  player.vm = new SiglusVm(
    game.pack,
    {
      command: async (cmd) => {
        cmds++;
        lastCommands.push(
          `${cmd.scene}:${cmd.line} ${cmd.path.join('.')} args=${JSON.stringify(cmd.args ?? []).slice(0, 80)}`,
        );
        if (lastCommands.length > 30) lastCommands.shift();
        if (onCommand) await onCommand(player, cmd, cmds);
        if (cmd.path?.length === 1 && cmd.path[0] === 6 && ++dispCount >= 2) {
          dispCount = 0;
          advanceSyntheticInput();
        }
        if (cmds >= maxCommands) {
          stoppedReason = `maxCommands=${maxCommands}`;
          player.controller.abort(new Error('SWEEP_LIMIT'));
        }
        return origCommand(cmd);
      },
      property: (p, value) => {
        const result = origProperty(p, value);
        lastProperties.push(
          `${p.join('.')} ${value === undefined ? `read=${JSON.stringify(result)?.slice(0, 60)}` : `write=${JSON.stringify(value)?.slice(0, 60)}`}`,
        );
        if (lastProperties.length > 40) lastProperties.shift();
        return result;
      },
      trace: () => {},
      resetStageForMenu: () => player.resetStageForMenu(),
      yieldDelay: () => 0,
      message: (tag) => {
        player.beginMessage();
        if (tag.tag === 'name') player.display.name(tag.value);
        else return player.printMessage(tag.value);
      },
    },
    player.controller.signal,
    {scene: menu?.split('"')[1] ?? '__sys_menu', entry: Number(menuEntry ?? 0)},
    parseSiglusFlagCounts(game.config),
  );

  checkForNaNs(player.stageEffects, 'stageEffects@boot', nanViolations);

  const timer = setTimeout(() => {
    stoppedReason = `timeout(${timeoutMs}ms)`;
    player.controller.abort(new Error('SWEEP_LIMIT'));
  }, timeoutMs);

  frameClock.install();
  try {
    await player.vm.run(entryScene, entry);
  } catch (err) {
    if (
      err?.message !== 'SWEEP_LIMIT' &&
      player.controller.signal.reason?.message !== 'SWEEP_LIMIT' &&
      !(err?.name === 'AbortError' && player.controller.signal.aborted)
    ) {
      runtimeError = String(err?.stack ?? err);
    }
  } finally {
    clearTimeout(timer);
    frameClock.restore();
  }

  checkForNaNs(player.objects[0], 'objects[0]@end', nanViolations);
  checkForNaNs(player.objects[1], 'objects[1]@end', nanViolations);
  checkForNaNs(player.stageEffects, 'stageEffects@end', nanViolations);

  return {
    entryScene,
    cmds,
    pages,
    stoppedReason,
    runtimeError,
    nanViolations,
    saveDiffFailures,
    unknownDisplayMethods: [...player.display._unknownProxyCalls],
    lastCommands,
    lastProperties,
    vmFrames: (player.vm.frames ?? []).map((f) => ({scene: f.scene, line: f.line})),
    player,
  };
}
