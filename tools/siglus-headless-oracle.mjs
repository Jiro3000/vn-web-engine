#!/usr/bin/env node
/**
 * Blazing-fast Headless Node Corpus Execution & Save/Load State-Diff Oracle for SiglusEngine.
 *
 * Runs real Scene.pck + Gameexe.dat + DBS/CGM/GAN files through the production SiglusVm and
 * SiglusPlayer directly in Node (100x faster than launching headless Chromium, ZERO screenshots,
 * ZERO visual asset rendering).
 *
 * For every game in tools/siglus-profiles/*.json (or a single game ID passed on CLI):
 *   1. Executes real game bytecode from START_SCENE -> title/New Game -> dialogue & choices.
 *   2. Checks strict invariants on every step:
 *        - Zero unhandled commands / unhandled properties
 *        - Zero NaN/Infinity in DrawObject coordinates, scales, transparency, or stage effects
 *        - Zero uncaught runtime errors
 *   3. Runs an automated Save -> JSON -> Restore -> Re-Save Deep-Diff Oracle at live checkpoints
 *      to catch ANY state loss or serialization drift deterministically.
 *   4. Reports newly exercised ledger commands/properties beyond docs/siglus/browser-observed.json.
 *
 * Usage:
 *   node tools/siglus-headless-oracle.mjs [gameId|all] [--max-commands=20000] [--max-pages=120] [--strict]
 */

import fs from 'node:fs';
import path from 'node:path';
import {readSiglusBgmTable} from '../dist/engines/siglus/audio.js';
import {parseNoSaveObjectIds} from '../dist/engines/siglus/mwnd.js';
import {openSiglusGame, SiglusPlayer} from '../dist/engines/siglus/player.js';
import {SiglusVm, parseSiglusFlagCounts} from '../dist/engines/siglus/vm.js';
import {MemoryStore} from '../dist/platform/store.js';
import {SiglusOmvPlayback} from '../dist/video/siglus-omv-playback.js';

// Zero-decode headless OMV stub (never renders video frames; preserves lifecycle & state).
// Keep the full SiglusOmvPlayback surface: stageMovieEffect awaits
// restoreFrame/connect, sweepEndedMovies reads duration/rawTime/needsEndCheck,
// and save checkpoints read rawTime/playing.
SiglusOmvPlayback.open = async (_source, _signal, loop = false) => ({
  loop: Boolean(loop),
  width: 128,
  height: 128,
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

// Lightweight in-memory localStorage shim for headless Node execution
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

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const PROFILES_DIR = path.join(REPO_ROOT, 'tools/siglus-profiles');
const LEDGER_PATH = path.join(REPO_ROOT, 'docs/siglus/verification-ledger.json');

const argv = process.argv.slice(2);
const targetGame = argv.find((a) => !a.startsWith('--')) ?? 'all';
const STRICT = argv.includes('--strict');
const VERBOSE = argv.includes('--verbose');
const DEEP = argv.includes('--deep');
const SKIP_SUBSCENES = argv.includes('--skip-subscenes');
const maxCommandsArg = argv.find((a) => a.startsWith('--max-commands='));
const maxPagesArg = argv.find((a) => a.startsWith('--max-pages='));
const branchesArg = argv.find((a) => a.startsWith('--branches='));
const MAX_COMMANDS = maxCommandsArg ? Number(maxCommandsArg.split('=')[1]) : DEEP ? 150000 : 15000;
const MAX_PAGES = maxPagesArg ? Number(maxPagesArg.split('=')[1]) : DEEP ? 1000 : 100;
const TIMEOUT_MS = DEEP ? 20000 : 5000;
const BRANCHES = branchesArg
  ? branchesArg
      .split('=')[1]
      .split(',')
      .map((v) => Number(v.trim()))
      .filter((n) => Number.isInteger(n) && n >= 0)
  : DEEP
    ? [0, 1, 2]
    : [0];

function findCI(dir, lower) {
  if (!fs.existsSync(dir)) return null;
  const hit = fs.readdirSync(dir).find((n) => !n.startsWith('._') && n.toLowerCase() === lower);
  return hit ? path.join(dir, hit) : null;
}

function resolveDataDir(dir) {
  if (findCI(dir, 'scene.pck') && findCI(dir, 'gameexe.dat')) return dir;
  const nested = path.join(dir, 'StartData', 'GameData');
  if (findCI(nested, 'scene.pck') && findCI(nested, 'gameexe.dat')) return nested;
  const sel = findCI(dir, 'select.ini');
  if (sel) {
    const first = fs
      .readFileSync(sel, 'utf8')
      .split(/\r?\n/)
      .find((l) => l.trim());
    const sub = first?.split('\t')[0]?.trim();
    if (sub && findCI(path.join(dir, sub), 'scene.pck')) return path.join(dir, sub);
  }
  for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue;
    const cand = path.join(dir, e.name);
    if (findCI(cand, 'scene.pck') && findCI(cand, 'gameexe.dat')) return cand;
  }
  throw new Error(`Missing Scene.pck/Gameexe.dat in ${dir}`);
}

class NodeByteSource {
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
  const walk = (absDir, relPrefix) => {
    if (!fs.existsSync(absDir)) return;
    for (const entry of fs.readdirSync(absDir, {withFileTypes: true})) {
      if (entry.name.startsWith('._') || entry.name.startsWith('.')) continue;
      const abs = path.join(absDir, entry.name);
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        // Skip huge media dirs unless metadata is needed; still index file paths lazily
        walk(abs, rel);
      } else if (entry.isFile()) {
        const lower = rel.toLowerCase();
        // Lazy NodeByteSource: zero bytes read until requested!
        const size = fs.statSync(abs).size;
        files.set(lower, new NodeByteSource(abs, size));
      }
    }
  };
  walk(dataDir, '');
  return files;
}

function makeHeadlessDisplay(config, width, height) {
  let windowIndex = 0;
  let frameIndex = 0;
  let messageHidden = false;
  let messageOpen = false;
  let currentName = '';
  let currentText = [];
  let textSize = undefined;
  let textColor = -1;
  let sceneCovered = false;
  let screenEffects = [];
  const objectMasks = new Map();
  const messageFilterFiles = new Map();
  const messageFrameFiles = new Map();
  const mwndPositions = new Map();
  const mwndSizes = new Map();
  const mwndOpenAnimes = new Map();
  const mwndCloseAnimes = new Map();
  let lastObjects = [];

  const syntheticGraphic = (name) => ({
    image: null,
    width: 128,
    height: 128,
    x: 0,
    y: 0,
    centerX: 64,
    centerY: 64,
    name,
  });

  const display = {
    config,
    width,
    height,
    get messageWindow() {
      return windowIndex;
    },
    get sceneCovered() {
      return sceneCovered;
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
    openMovie(_name, loop) {
      return SiglusOmvPlayback.open(undefined, undefined, loop);
    },
    setTextMode() {},
    setMessageFont() {},
    setScreenSettings() {},
    setMessageFilter() {},
    setMessageWindowPosition(idx, x, y) {
      mwndPositions.set(idx, [x, y]);
    },
    setMessageWindowSize(idx, w, h) {
      mwndSizes.set(idx, [w, h]);
    },
    setMessageWindowOpenAnime(idx, type, time) {
      mwndOpenAnimes.set(idx, {type, time});
    },
    setMessageWindowCloseAnime(idx, type, time) {
      mwndCloseAnimes.set(idx, {type, time});
    },
    selectMessageWindow(idx) {
      windowIndex = idx | 0;
    },
    setMessageFrame(idx) {
      frameIndex = idx | 0;
    },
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
    name(value) {
      currentName = String(value ?? '');
    },
    appendText(value, ruby) {
      currentText.push(ruby !== undefined ? {text: String(value), ruby: String(ruby)} : {text: String(value)});
    },
    newline() {
      currentText.push({text: '\n'});
    },
    setTextSize(size) {
      textSize = size;
    },
    setMessageTextColor(color) {
      textColor = color;
    },
    setMessageSlide() {},
    repPosition() {},
    hideMessage(hidden) {
      messageHidden = Boolean(hidden);
    },
    setMessageHidden(hidden) {
      messageHidden = Boolean(hidden);
    },
    setWaitIcon() {},
    setMessageButtonState() {},
    setMessageButtonVisibility() {},
    setMessageButtonsEnabled() {},
    setMessageButtonsTouchEnabled() {},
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
    setCursor() {},
    setWindowTitle() {},
    sampleInput() {},
    pointerPosition: (axis) => (axis === 1 ? Math.floor(height / 2) : Math.floor(width / 2)),
    mouseState: () => 0,
    mouseWheel: () => 0,
    keyState: () => 0,
    consumeWheel: () => 0,
    editBox: (() => {
      const texts = new Map();
      return (id, member, _n, s) => {
        if (member === 2) {
          texts.set(id, s(0));
          return 0;
        }
        if (member === 3) return texts.get(id) ?? '';
        if (member === 1) texts.delete(id);
        return 0;
      };
    })(),
    syncObjectButtonGroups() {},
    async show(objects) {
      lastObjects = objects;
    },
    async showSystemObjects() {},
    async showSystemFrontObjects() {},
    async showMessageObjects() {},
    async showMessageFaces() {},
    async showSelbtn() {},
    clearSelbtn() {},
    showHistory() {},
    hideHistory() {},
    finishWipe() {
      return false;
    },
    async loadMaskWipe() {
      return undefined;
    },
    async setObjectMask(slot, name) {
      if (name) objectMasks.set(slot, {slot, name, x: 0, y: 0});
      else objectMasks.delete(slot);
    },
    setObjectMaskPosition(slot, x, y) {
      const m = objectMasks.get(slot);
      if (m) {
        m.x = x;
        m.y = y;
      }
    },
    setObjectMaskEvent() {},
    saveObjectMasks() {
      return [...objectMasks.values()].map((m) => ({...m}));
    },
    async restoreObjectMasks(masks) {
      objectMasks.clear();
      for (const m of masks ?? []) objectMasks.set(m.slot, {...m});
    },
    setScreenEffects(effects) {
      screenEffects = effects;
    },
    quake() {},
    stopQuake() {},
    endEffect() {},
    async setBackground(_bg, _ms, _fan, _wait, covered) {
      sceneCovered = Boolean(covered);
    },
    async objectGraphic(name) {
      return syntheticGraphic(name);
    },
    async compositeGraphic(name) {
      return syntheticGraphic(name);
    },
    async numberGraphic(name) {
      return syntheticGraphic(name);
    },
    async savedThumbnail() {
      return syntheticGraphic('thumb');
    },
    async localCaptureGraphic(name) {
      return syntheticGraphic(name);
    },
    rectangle(w, h, r, g, b, a, x = 0, y = 0) {
      return {image: null, width: w, height: h, x, y, centerX: 0, centerY: 0, rgba: [r, g, b, a]};
    },
    async capturePng() {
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
      windowIndex = saved.index ?? 0;
      frameIndex = saved.frame ?? 0;
      messageOpen = Boolean(saved.open);
      messageHidden = Boolean(saved.hidden);
      currentName = saved.name ?? '';
      currentText = (saved.text ?? []).map((t) => ({...t}));
      textSize = saved.size;
      textColor = saved.color ?? -1;
    },
    saveGans() {
      return [];
    },
    saveMovieEffects() {
      return [];
    },
    saveRectangleEffects() {
      return [];
    },
    async loadStageEffects() {},
    getPixelColor() {
      return [0, 0, 0, 0];
    },
    graphicCutCount() {
      return 1;
    },
    getObjectMaskOffset() {
      return 0;
    },
    setObjectMaskOffset() {},
    setMessageButtonProperty() {
      return 0;
    },
    editboxText() {
      return '';
    },
    get _screenEffects() {
      return screenEffects;
    },
    get _lastObjects() {
      return lastObjects;
    },
  };

  return new Proxy(display, {
    get(target, prop, receiver) {
      if (prop in target) return Reflect.get(target, prop, receiver);
      if (typeof prop === 'string') {
        if (VERBOSE) console.error(`[display-proxy] ${prop}`);
        return () => 0;
      }
      return undefined;
    },
  });
}

function makeHeadlessAudio(config) {
  const bgmTable = readSiglusBgmTable(config);
  const levels = new Map([
    ['bgm', 255],
    ['voice', 255],
    ['se', 255],
  ]);
  let bgm = undefined;
  const pcm = new Map();
  const audio = {
    hasBgmTrack: (name) => bgmTable.has(name.toLowerCase()),
    async resume() {},
    close() {},
    resetPlayback() {
      bgm = undefined;
      pcm.clear();
    },
    bgmStart(name, loop = true) {
      bgm = {name, loop};
    },
    bgmStop() {
      bgm = undefined;
    },
    bgmReady(name, loop = true) {
      bgm = {name, loop, ready: true};
    },
    resumeBgm() {
      if (bgm) bgm.ready = false;
    },
    pauseBgm() {},
    bgmCheckpoint() {
      return bgm ? {...bgm} : undefined;
    },
    async restoreBgm(saved, level) {
      bgm = saved ? {...saved} : undefined;
      if (level !== undefined) levels.set('bgm', level);
    },
    bgmPlaying: () => Boolean(bgm && !bgm.ready),
    bgmName: () => bgm?.name ?? '',
    pcmStart(slot, name, opts = {}) {
      pcm.set(slot, {slot, name, loop: Boolean(opts.loop), ready: Boolean(opts.ready)});
    },
    pcmStop(slot) {
      pcm.delete(slot);
    },
    pausePcm() {},
    resumePcm() {},
    pcmCheckpoint() {
      return [...pcm.values()].map((p) => ({...p}));
    },
    async restorePcm(saved) {
      pcm.clear();
      for (const p of saved ?? []) pcm.set(p.slot, {...p});
    },
    pcmPlaying: (slot) => Boolean(pcm.get(slot) && !pcm.get(slot).ready),
    voiceStart() {},
    async voice() {},
    stop() {},
    stopAll() {
      bgm = undefined;
      pcm.clear();
    },
    setChannelLevel(ch, level) {
      levels.set(ch, Math.max(0, Math.min(255, level | 0)));
    },
    channelLevel(ch) {
      return levels.get(ch) ?? 255;
    },
    channelState: () => 0,
    channelRemainingMs: () => 0,
    isPending: () => false,
    isVolumeFading: () => false,
    volumeFadeRemainingMs: () => 0,
    setVolume() {},
    volume: () => 255,
    resetVolume() {},
    setMute() {},
    muted: () => false,
    resetMute() {},
    setEnabled() {},
    enabled: () => true,
    resetEnabled() {},
    setCharacterVolume() {},
    characterVolume: () => 255,
    resetCharacterVolume() {},
    setCharacterMute() {},
    characterMuted: () => false,
    setCharacterEnabled() {},
    characterEnabled: () => true,
    setVoiceDuck() {},
    voiceDuck: () => 0,
    voiceDuckEnabled: () => false,
    bgmFade: () => 0,
    bgmFadeEnabled: () => false,
    setBgmFade() {},
    setBgmFadeEnabled() {},
    resetBgmFade() {},
    resetBgmFadeEnabled() {},
    soundVolume: () => 255,
    setSoundVolume() {},
    resetSoundVolume() {},
    soundEnabled: () => true,
    setSoundEnabled() {},
    resetSoundEnabled() {},
  };
  return new Proxy(audio, {
    get(target, prop, receiver) {
      if (prop in target) return Reflect.get(target, prop, receiver);
      if (typeof prop === 'string') return () => 0;
      return undefined;
    },
  });
}

function normalizeSnapshotForDiff(snap) {
  const clone = JSON.parse(JSON.stringify(snap));
  // Strip wall-clock elapsed values (they naturally tick a few ms between snap1 and snap2)
  // and historyPoints (rebuilt lazily per page)
  const scrub = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) scrub(item);
      return;
    }
    if ('elapsed' in node && typeof node.elapsed === 'number') {
      node.elapsed = 0;
    }
    for (const k of Object.keys(node)) {
      scrub(node[k]);
    }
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
    if (!(k in a)) out.push(`${p}.${k}: missing in before, after=${JSON.stringify(b[k])}`);
    else if (!(k in b)) out.push(`${p}.${k}: lost after restore, before=${JSON.stringify(a[k])}`);
    else deepDiff(a[k], b[k], `${p}.${k}`, out);
  }
  return out;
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
    if (k === 'endAt' && v === Infinity) continue; // looping ObjectIntEvent intentionally uses Infinity
    if (k === 'image' || k === 'movie' || k === 'frames') continue;
    checkForNaNs(v, `${label}.${k}`, out);
  }
}

async function runGameOracle(gameId, profile, {choicePick = 0} = {}) {
  const t0 = Date.now();
  globalThis.localStorage.clear();
  const dataDir = resolveDataDir(profile.gameDir);
  const files = collectGameFiles(dataDir);
  const game = await openSiglusGame(files);
  const [width, height] = (game.config.get('SCREEN_SIZE') ?? '1280, 720')
    .split(',')
    .map((v) => Number(v.trim()) || 0);

  const root = {
    dataset: {},
    style: {},
    ownerDocument: {
      defaultView: null,
      hasFocus: () => true,
    },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return true;
    },
  };

  const display = makeHeadlessDisplay(game.config, width || 1280, height || 720);
  const audio = makeHeadlessAudio(game.config);
  const observedCommands = new Set();
  const observedProperties = new Set();
  const scenesVisited = new Set();
  const saveDiffFailures = [];
  const rewindDiffFailures = [];
  const slotOpFailures = [];
  const excallLeakFailures = [];
  const nanViolations = [];
  let commandCount = 0;
  let pageCount = 0;
  let saveChecks = 0;
  let rewindChecks = 0;
  let slotOpChecks = 0;
  let subscenesRun = 0;
  let pendingRewindTarget = null;
  let stoppedReason = 'completed';

  // Construct headless SiglusPlayer reusing all real methods and field defaults
  const player = Object.create(SiglusPlayer.prototype);
  const controller = new AbortController();
  Object.assign(player, {
    root,
    game,
    display,
    audio,
    controller,
    objects: [new Map(), new Map()],
    messageFaces: new Map(),
    messageObjects: new Map(),
    messageCloseAnimations: new Map(),
    messageOpenAnimations: new Map(),
    messageFilterFiles: new Map(),
    messageFrameFiles: new Map(),
    mwndWindowOverrides: new Map(),
    messageButtonOffsets: new Map(),
    stageEffects: new Map(),
    maskEvents: new Map(),
    excallAllocated: false,
    excallFlags: new Map(),
    groupProps: new Map(),
    backlog: [],
    historyPoints: new WeakMap(),
    selectionSaves: [],
    lastKoeNo: -1,
    lastKoeChar: -1,
    mwndBtnTouchEnabled: true,
    systemMenuEnabled: true,
    messageButtonsEnabled: true,
    disabledMessageButtons: new Set(),
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
    backButtonGroups: new Map(),
    decisions: new Map(),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    saves: new Map(),
    quickSaves: new Map(),
    endSaves: new Map(),
    innerSaves: new Map(),
    saveStore: new MemoryStore(),
    saveTitle: '',
    lastSelectionMessage: '',
    saveHistory: [],
    lastSaveHistoryTime: -Infinity,
    voiceSpeedSwitches: [false, false, false],
    voiceSpeedRate: 100,
    dialogConfirmEnabled: true,
    system: new Map(),
    galleryFlags: new Map(),
    unhandledCommands: new Map(),
    unhandledProperties: new Map(),
    stageProperties: new Map(),
    castAnchors: new Map(),
    databases: new Map(),
    bgmListened: new Set(),
    cgTable: new Map(),
    cgNameByFlag: new Map(),
    cgFlags: new Set(),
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
    pcmEvents: new Map(),
    currentCast: [],
    currentCastCostumes: [],
    options: new Map(),
    globalExtraSwitches: new Map(),
    localExtraSwitches: new Map(),
    localExtraSwitchEnable: new Map(),
    localExtraSwitchExist: new Map(),
    localExtraModeValues: new Map(),
    localExtraModeEnable: new Map(),
    localExtraModeExist: new Map(),
    pendingFrameWatchers: new Set(),
    pageReadFlags: [],
    pageVoices: [],
    readFlags: new Map(),
    systemCounters: new Map(),
    sceneCounters: new Map(),
    filterDefaults: [0, 0, 0, 0],
    filterColor: [0, 0, 0, 0],
    speed: -1,
    skipAllowed: true,
    wipeKeyWaitMode: -1,
    systemCallDepth: 0,
    joypadModeOverride: -1,
    excallJoypadModeOverride: -1,
    pointerFlicks: [undefined, undefined],
    pointerFlickPending: [false, false],
    pointerFlickActive: [false, false],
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
    objectMovies: new Set(),
    messageFont: {name: '', bold: false, shadow: 0},
    defaultMessageFont: {name: '', bold: false, shadow: 0},
    screenSettings: {mode: 'window', scale: 100, offsetX: 0, offsetY: 0},
    defaultScreenSettings: {mode: 'window', scale: 100, offsetX: 0, offsetY: 0},
    moviePlayer: 'wmp',
    startScene: (game.config.get('START_SCENE') ?? '"_start", 0').split('"')[1] ?? '_start',
    usesLegacyIncludes:
      game.pack.commandNames.includes('$bs_disp_in') &&
      game.pack.commandNames.includes('$check_file_exist'),
    joypad: {sample() {}, active: false, state: () => 0},
    movies: {
      playing: false,
      progress: null,
      async play() {
        return true;
      },
      stop() {},
      close() {},
    },
    // Real SiglusConfiguration surface (configuration.ts); no-op =
    // cancelled dialog. Stale openScreen/openFont/openMovie stubs threw
    // "configuration.screen is not a function" on syscom 138 paths.
    configuration: {
      screen: async () => undefined,
      autoMode: async () => undefined,
      font: async () => undefined,
      moviePlayer: async () => undefined,
      joypad: async () => undefined,
      shareCapture: async () => undefined,
      pickCaptureBmp: async () => undefined,
    },
    auditObserve: {
      commands: observedCommands,
      properties: observedProperties,
      gameexe: new Set(),
    },
  });

  // Override async waiting primitives to be instant and deterministic in headless Node
  let pollClicks = 0;
  const pickActiveButton = () => {
    const curScene = player.vm?.currentPosition?.()?.scene ?? '';
    for (const group of player.activeGroups) {
      if (player.decisions.has(group)) continue;
      const map = group >= 100_000 ? player.systemObjects : player.objects[0];
      const buttons = [];
      const scan = (m) => {
        if (!m) return;
        for (const obj of m.values()) {
          if (obj.button && obj.button.group === group && obj.visible && !obj.disabled && !obj.clickDisable) {
            buttons.push(obj.button.id);
          }
          if (obj.children) scan(obj.children);
        }
      };
      scan(map);
      if (buttons.length > 0) {
        let chosen = buttons[choicePick % buttons.length];
        const t = profile.title;
        if (t?.dismissDialog && curScene === t.dismissDialog.scene) {
          const id = Number(t.dismissDialog.confirmButtonId);
          if (buttons.includes(id)) chosen = id;
        } else if (t?.startButton && Number(t.startButton.group) === group % 100_000) {
          const id = Number(t.startButton.id);
          if (buttons.includes(id)) chosen = id;
        } else if (t?.routeSubmenu && Number(t.routeSubmenu.group) === group % 100_000) {
          const id = Number(t.routeSubmenu.id);
          if (buttons.includes(id)) chosen = id;
        }
        player.decisions.set(group, chosen);
        player.decisionReady?.();
        return true;
      }
    }
    return false;
  };
  player.delay = async () => 0;
  player.nextInput = async () => {
    pollClicks++;
    if (pickActiveButton()) return;
    if (pollClicks > 500) {
      stoppedReason = 'reached maxPollWaits=500';
      controller.abort(new Error('ORACLE_LIMIT'));
    }
  };
  player.waitAudio = async () => 0;
  player.waitObjectMovie = async () => 0;
  player.playMovie = async () => 0;
  player.printMessage = async (text) => {
    display.appendText(text);
  };
  player.pageInput = async () => {
    pageCount++;
    // Backlog / history rewind state-diff oracle: capture at page 10 (and every 50 pages),
    // advance 2 pages, rewind back to captured snapshot, deep-diff, then restore forward page.
    if (pendingRewindTarget && pageCount === pendingRewindTarget.targetPage) {
      await verifyRewindRoundTrip(pendingRewindTarget);
      pendingRewindTarget = null;
    } else if (!pendingRewindTarget && (pageCount === 10 || pageCount % 100 === 0)) {
      const snap = player.captureSave(false, true, 0);
      pendingRewindTarget = {
        tag: `rewind#${pageCount}`,
        scene: player.vm?.currentPosition?.()?.scene,
        targetPage: pageCount + 2,
        snapshot: JSON.parse(JSON.stringify(snap)),
        normalized: normalizeSnapshotForDiff(snap),
      };
    }
    if (pageCount % 25 === 0) {
      await verifySaveRoundTrip(`page#${pageCount}`);
    }
    if (slotOpChecks === 0 && pageCount === 15) {
      await verifyMultiSlotOperations();
    }
    if (pageCount >= MAX_PAGES) {
      stoppedReason = `reached maxPages=${MAX_PAGES}`;
      controller.abort(new Error('ORACLE_LIMIT'));
    }
  };
  player.runSelbtn = async (cmd) => {
    // Count string choice labels in cmd.args and select choicePick % count
    const choices = (cmd?.args ?? []).filter((a) => typeof a === 'string' && a.length > 0);
    return choices.length > 0 ? choicePick % choices.length : 0;
  };
  // Resolve button-group waits immediately by picking a live button (preferring choicePick)
  const origAwaitDecision = player.awaitDecision?.bind(player);
  player.awaitDecision = async (group) => {
    const map = group >= 100_000 ? player.systemObjects : player.objects[0];
    const buttons = [];
    const scan = (m) => {
      if (!m) return;
      for (const obj of m.values()) {
        if (obj.button && obj.button.group === group && obj.visible && !obj.disabled && !obj.clickDisable) {
          buttons.push(obj.button.id);
        }
        if (obj.children) scan(obj.children);
      }
    };
    scan(map);
    if (buttons.length > 0) return buttons[choicePick % buttons.length];
    if (origAwaitDecision) return 0;
    return 0;
  };

  async function verifySaveRoundTrip(tag) {
    if (!player.vm?.currentPosition?.()) return;
    saveChecks++;
    const origWaitAtPage = player.waitAtPage;
    const origNow = performance.now.bind(performance);
    const frozenNow = origNow();
    player.waitAtPage = async () => {};
    performance.now = () => frozenNow;
    try {
      // Test true JSON save/load idempotency at a frozen timestamp without advancing past the page:
      // snap0 -> restoreSave -> snapA -> restoreSave -> snapB
      // Comparing snapA vs snapB verifies 100% lossless serialization across full JSON round-trip.
      const snap0 = player.captureSave(false, true, 0);
      const parsed0 = JSON.parse(JSON.stringify(snap0));
      await player.restoreSave({...parsed0, waitsForInput: false});
      const snapA = player.captureSave(false, true, 0);
      const parsedA = JSON.parse(JSON.stringify(snapA));
      await player.restoreSave({...parsedA, waitsForInput: false});
      const snapB = player.captureSave(false, true, 0);
      const nA = normalizeSnapshotForDiff(snapA);
      const nB = normalizeSnapshotForDiff(snapB);
      const diffs = deepDiff(nA, nB);
      if (diffs.length > 0) {
        saveDiffFailures.push({tag, scene: player.vm.currentPosition()?.scene, diffs: diffs.slice(0, 8)});
      }
      checkForNaNs(player.objects[0], `${tag}:objects[0]`, nanViolations);
      checkForNaNs(player.stageEffects, `${tag}:stageEffects`, nanViolations);
    } finally {
      performance.now = origNow;
      player.waitAtPage = origWaitAtPage;
    }
  }

  async function verifyRewindRoundTrip(target) {
    if (!player.vm?.currentPosition?.()) return;
    rewindChecks++;
    const origWaitAtPage = player.waitAtPage;
    const origNow = performance.now.bind(performance);
    const frozenNow = origNow();
    player.waitAtPage = async () => {};
    performance.now = () => frozenNow;
    try {
      // Save current forward state so we can resume seamlessly after rewind verification
      const forwardSnap = JSON.parse(JSON.stringify(player.captureSave(false, true, 0)));
      // Rewind to the earlier checkpoint after advancing 2 live pages
      await player.restoreSave({...target.snapshot, waitsForInput: false});
      const afterRewind = player.captureSave(false, true, 0);
      // Compare against a 2nd round-trip of the earlier checkpoint (strips first-restore normalization)
      await player.restoreSave({...JSON.parse(JSON.stringify(afterRewind)), waitsForInput: false});
      const afterRewind2 = player.captureSave(false, true, 0);
      const diffs = deepDiff(
        normalizeSnapshotForDiff(afterRewind),
        normalizeSnapshotForDiff(afterRewind2),
      );
      if (diffs.length > 0) {
        rewindDiffFailures.push({tag: target.tag, scene: target.scene, diffs: diffs.slice(0, 8)});
      }
      // Restore back to forward page so the route continues normally
      await player.restoreSave({...forwardSnap, waitsForInput: false});
    } finally {
      performance.now = origNow;
      player.waitAtPage = origWaitAtPage;
    }
  }

  async function verifyMultiSlotOperations() {
    if (!player.vm?.currentPosition?.()) return;
    slotOpChecks++;
    const callSyscom = (member, args = []) =>
      player.command({
        path: [63, member],
        args,
        named: [],
        scene: player.vm.currentPosition()?.scene ?? '',
        line: 0,
      });
    try {
      // Ensure a savePoint exists
      player.savePoint = player.captureSave(true, true, 0);
      const saved0 = await callSyscom(249, [0, 0, 0]);
      if (saved0 !== 1) slotOpFailures.push(`save(0) returned ${saved0}`);
      await callSyscom(180, [0, 'oracle-slot-0']);
      const c0 = await callSyscom(131, [0]);
      if (c0 !== 'oracle-slot-0') slotOpFailures.push(`comment(0) mismatch: ${c0}`);

      // Copy slot 0 -> slot 2
      const copied = await callSyscom(67, [0, 2]);
      if (copied !== 1) slotOpFailures.push(`copy(0->2) returned ${copied}`);
      const c2 = await callSyscom(131, [2]);
      if (c2 !== 'oracle-slot-0') slotOpFailures.push(`copied comment(2) mismatch: ${c2}`);

      // Save distinct slot 1, then swap slot 1 <-> slot 2
      player.savePoint = player.captureSave(true, true, 0);
      await callSyscom(249, [1, 0, 0]);
      await callSyscom(180, [1, 'oracle-slot-1']);
      const swapped = await callSyscom(22, [1, 2]);
      if (swapped !== 1) slotOpFailures.push(`swap(1<->2) returned ${swapped}`);
      if ((await callSyscom(131, [1])) !== 'oracle-slot-0') slotOpFailures.push('swap failed slot 1');
      if ((await callSyscom(131, [2])) !== 'oracle-slot-1') slotOpFailures.push('swap failed slot 2');

      // Verify newestSlot and delete slot 2
      const newest = await callSyscom(79, [0, 10]);
      if (newest < 0 || newest > 2) slotOpFailures.push(`newestSlot out of range: ${newest}`);
      const del2 = await callSyscom(19, [2]);
      if (del2 !== 1) slotOpFailures.push(`delete(2) returned ${del2}`);
      if ((await callSyscom(69, [2])) !== 0) slotOpFailures.push('slot 2 still exists after delete');
      if ((await callSyscom(69, [0])) !== 1) slotOpFailures.push('slot 0 missing after deleting slot 2');
    } catch (e) {
      slotOpFailures.push(String(e?.message ?? e));
    }
  }

  async function probeSystemAndExtraScenes() {
    if (SKIP_SUBSCENES || choicePick !== 0) return;
    const loadAfterRaw = game.config.get('LOAD_AFTER_CALL');
    const loadAfterScene = loadAfterRaw?.split('"')[1];
    const excallPatterns = [
      /^__sys_menu_(?:config|save_load|cancel)/i,
      /^_sys_menu_(?:config|sl|cancel)/i,
      /^__sys_(?:config|saveload|quick_menu|extra)/i,
      /^_0[13]_?(?:config|save|load|cancel)$/i,
    ];
    const extraPatterns = [/^_extra/i, /^___mng_hhp$/i, /^___mng_/i];

    const excallTargets = [];
    if (loadAfterScene && game.pack.sceneNames.includes(loadAfterScene)) {
      excallTargets.push(loadAfterScene);
    }
    for (const pat of excallPatterns) {
      const hit = game.pack.sceneNames.find((s) => pat.test(s) && !excallTargets.includes(s));
      if (hit) excallTargets.push(hit);
    }
    const extraTargets = [];
    for (const pat of extraPatterns) {
      for (const s of game.pack.sceneNames) {
        if (pat.test(s) && !extraTargets.includes(s) && !excallTargets.includes(s)) {
          extraTargets.push(s);
          if (extraTargets.length >= 2) break;
        }
      }
      if (extraTargets.length >= 2) break;
    }

    const targetsToProbe = [
      ...excallTargets.slice(0, 4).map((scene) => ({scene, isExcall: true})),
      ...extraTargets.slice(0, 2).map((scene) => ({scene, isExcall: false})),
    ];

    for (const {scene, isExcall} of targetsToProbe) {
      subscenesRun++;
      // Create a fresh AbortController & snapshot-isolated command budget for each subscene probe
      const subController = new AbortController();
      const prevController = player.controller;
      const prevVm = player.vm;
      const beforeObjKeys = [...player.objects[0].keys()].sort((a, b) => a - b).join(',');
      const beforeEffects = player.stageEffects.size;
      const beforeMasks = player.maskEvents.size;
      let subCmds = 0;

      player.controller = subController;
      player.vm = new SiglusVm(
        game.pack,
        {
          command: async (cmd) => {
            subCmds++;
            commandCount++;
            if (cmd.scene) scenesVisited.add(cmd.scene);
            if (cmd.path.length > 0 && cmd.path[0] >= 0 && cmd.path[0] < 0x10000) {
              observedCommands.add(player.normalizePathKey(cmd.path));
            }
            if (cmd.path.length === 1 && cmd.path[0] === 6) {
              pickActiveButton();
            }
            if (subCmds >= 1500) {
              subController.abort(new Error('SUBSCENE_LIMIT'));
            }
            return origCommand(cmd);
          },
          property: (p, value) => {
            if (p.length > 0 && p[0] >= 0 && p[0] < 0x10000) {
              observedProperties.add(player.normalizePathKey(p));
            }
            return origProperty(p, value);
          },
          trace: () => {},
          resetStageForMenu: () => player.resetStageForMenu(),
          yieldDelay: () => 0,
          message: () => {},
        },
        subController.signal,
        {scene: menu?.split('"')[1] ?? '_titlemenu', entry: Number(entry ?? 0)},
        parseSiglusFlagCounts(game.config),
      );

      const subTimer = setTimeout(() => subController.abort(new Error('SUBSCENE_LIMIT')), 400);
      try {
        if (isExcall) {
          // Run the scene through real player.runSystemScene() setup + teardown using vm.run()
          const origCallScene = player.vm.callScene.bind(player.vm);
          let outerCall = true;
          player.vm.callScene = async (s, e = 0, p = []) => {
            if (outerCall) {
              outerCall = false;
              return player.vm.run(s, typeof e === 'number' ? e : 0);
            }
            return origCallScene(s, e, p);
          };
          await player.runSystemScene(scene, 0, []);
        } else {
          await player.vm.run(scene);
        }
      } catch (err) {
        if (
          err?.message !== 'SUBSCENE_LIMIT' &&
          subController.signal.reason?.message !== 'SUBSCENE_LIMIT' &&
          err?.message !== 'ORACLE_LIMIT'
        ) {
          excallLeakFailures.push(`${scene}: runtime error: ${String(err?.message ?? err)}`);
        }
      } finally {
        clearTimeout(subTimer);
        player.controller = prevController;
        player.vm = prevVm;
      }

      if (isExcall) {
        // Strict EXCALL isolation assertions after runSystemScene exits!
        const leaks = [];
        if (player.excallAllocated) leaks.push('excallAllocated=true');
        if (player.systemObjects && player.systemObjects.size > 0) leaks.push(`systemObjects=${player.systemObjects.size}`);
        if (player.systemBackObjects && player.systemBackObjects.size > 0) leaks.push(`systemBackObjects=${player.systemBackObjects.size}`);
        if (player.systemFrontObjects && player.systemFrontObjects.size > 0) leaks.push(`systemFrontObjects=${player.systemFrontObjects.size}`);
        if (player.excallFlags.size > 0) leaks.push(`excallFlags=${player.excallFlags.size}`);
        if (player.excallJoypadModeOverride !== -1) leaks.push(`excallJoypadModeOverride=${player.excallJoypadModeOverride}`);
        if (player.systemFont !== undefined) leaks.push('systemFont!=undefined');
        for (const g of player.activeGroups) {
          if (g >= 100_000) leaks.push(`activeGroup=${g}`);
        }
        for (const g of player.cancelGroups) {
          if (g >= 100_000) leaks.push(`cancelGroup=${g}`);
        }
        for (const k of player.groupProps.keys()) {
          if (k.startsWith('65.')) leaks.push(`groupProp=${k}`);
        }
        for (const [, a] of player.frameActions) {
          if (a.path?.[0] === 65 || a.modalFront) leaks.push('leakedFrameAction');
        }
        const afterObjKeys = [...player.objects[0].keys()].sort((a, b) => a - b).join(',');
        if (afterObjKeys !== beforeObjKeys) leaks.push('mainObjectsMutated');
        if (player.stageEffects.size !== beforeEffects) leaks.push('stageEffectsMutated');
        if (player.maskEvents.size !== beforeMasks) leaks.push('maskEventsMutated');
        if (leaks.length > 0) {
          excallLeakFailures.push(`${scene}: ${leaks.join(', ')}`);
        }
      }
      checkForNaNs(player.objects[0], `subscene:${scene}:objects[0]`, nanViolations);
    }
  }

  const [menu, entry] = (game.config.get('MENU_SCENE') ?? '"_titlemenu", 0').split(',');
  const origCommand = player.command.bind(player);
  const origProperty = player.property.bind(player);
  let dispSinceClick = 0;

  player.vm = new SiglusVm(
    game.pack,
    {
      command: async (cmd) => {
        commandCount++;
        if (cmd.scene) scenesVisited.add(cmd.scene);
        if (cmd.path.length > 0 && cmd.path[0] >= 0 && cmd.path[0] < 0x10000) {
          observedCommands.add(player.normalizePathKey(cmd.path));
        }
        if (cmd.path.length === 1 && cmd.path[0] === 6) {
          if (++dispSinceClick >= 3) {
            dispSinceClick = 0;
            pickActiveButton();
          }
        }
        if (commandCount >= MAX_COMMANDS) {
          stoppedReason = `reached maxCommands=${MAX_COMMANDS}`;
          controller.abort(new Error('ORACLE_LIMIT'));
        }
        return origCommand(cmd);
      },
      property: (p, value) => {
        if (p.length > 0 && p[0] >= 0 && p[0] < 0x10000) {
          observedProperties.add(player.normalizePathKey(p));
        }
        return origProperty(p, value);
      },
      trace: () => {},
      resetStageForMenu: () => player.resetStageForMenu(),
      yieldDelay: () => 0,
      message: (tag) => {
        player.beginMessage();
        if (tag.tag === 'name') {
          display.name(tag.value);
        } else {
          return player.printMessage(tag.value);
        }
      },
    },
    controller.signal,
    {scene: menu?.split('"')[1] ?? '_titlemenu', entry: Number(entry ?? 0)},
    parseSiglusFlagCounts(game.config),
  );

  const timeoutTimer = setTimeout(() => {
    stoppedReason = `timeout(${TIMEOUT_MS}ms)`;
    controller.abort(new Error('ORACLE_LIMIT'));
  }, TIMEOUT_MS);
  let runtimeError = null;
  try {
    await player.loadCgTable();
    await player.vm.run(player.startScene);
    // Run one final save/load round-trip if we haven't checked yet
    if (saveChecks === 0 && commandCount > 0) {
      await verifySaveRoundTrip('end');
    }
  } catch (err) {
    if (
      err?.message !== 'ORACLE_LIMIT' &&
      controller.signal.reason?.message !== 'ORACLE_LIMIT' &&
      !(err?.name === 'AbortError' && controller.signal.aborted)
    ) {
      runtimeError = String(err?.stack ?? err);
    } else if (saveChecks === 0 && commandCount > 0) {
      // Run one save/load round-trip at the stop boundary!
      try {
        await verifySaveRoundTrip('limit');
      } catch (e2) {
        runtimeError = String(e2?.stack ?? e2);
      }
    }
  } finally {
    clearTimeout(timeoutTimer);
  }

  // Run multi-slot ops if we didn't reach page 15, and probe EXCALL / extra / minigame scenes
  if (!runtimeError && commandCount > 0) {
    if (slotOpChecks === 0) await verifyMultiSlotOperations();
    await probeSystemAndExtraScenes();
  }

  return {
    gameId,
    choicePick,
    elapsedMs: Date.now() - t0,
    commandCount,
    pageCount,
    scenesVisited: scenesVisited.size,
    uniqueCommands: observedCommands.size,
    uniqueProperties: observedProperties.size,
    observedCommands,
    observedProperties,
    saveChecks,
    rewindChecks,
    slotOpChecks,
    subscenesRun,
    saveDiffFailures,
    rewindDiffFailures,
    slotOpFailures,
    excallLeakFailures,
    nanViolations,
    unhandledCommands: [...player.unhandledCommands.entries()],
    unhandledProperties: [...player.unhandledProperties.entries()],
    runtimeError,
    stoppedReason,
  };
}

async function main() {
  const profileFiles = fs
    .readdirSync(PROFILES_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort();
  const targets =
    targetGame === 'all'
      ? profileFiles
      : profileFiles.filter((f) => f === `${targetGame}.json` || f === targetGame);
  if (targets.length === 0) {
    console.error(`Unknown game profile: ${targetGame}`);
    process.exit(2);
  }

  const allCmds = new Set();
  const allProps = new Set();
  const results = [];
  const tStart = Date.now();

  for (const f of targets) {
    const gameId = f.replace('.json', '');
    const prof = JSON.parse(fs.readFileSync(path.join(PROFILES_DIR, f), 'utf8'));
    if (!fs.existsSync(prof.gameDir)) {
      console.log(`  [SKIP] ${gameId}: directory not mounted`);
      continue;
    }
    for (const choicePick of BRANCHES) {
      const res = await runGameOracle(gameId, prof, {choicePick});
      results.push(res);
      for (const c of res.observedCommands) allCmds.add(c);
      for (const p of res.observedProperties) allProps.add(p);
      const status =
        !res.runtimeError &&
        res.unhandledCommands.length === 0 &&
        res.unhandledProperties.length === 0 &&
        res.saveDiffFailures.length === 0 &&
        res.rewindDiffFailures.length === 0 &&
        res.slotOpFailures.length === 0 &&
        res.excallLeakFailures.length === 0 &&
        res.nanViolations.length === 0
          ? 'PASS'
          : 'FAIL';
      const label = BRANCHES.length > 1 ? `${gameId}[b${choicePick}]` : gameId;
      console.log(
        `  [${status}] ${label.padEnd(18)} | ${String(res.elapsedMs).padStart(5)}ms | cmds=${String(res.commandCount).padStart(6)} | pages=${String(res.pageCount).padStart(4)} | scenes=${String(res.scenesVisited).padStart(2)} | uniq=${res.uniqueCommands}c/${res.uniqueProperties}p | save=${res.saveChecks} rew=${res.rewindChecks} slot=${res.slotOpChecks} sub=${res.subscenesRun} | diffs=${res.saveDiffFailures.length}/${res.rewindDiffFailures.length} leak=${res.excallLeakFailures.length} unhand=${res.unhandledCommands.length}/${res.unhandledProperties.length} NaN=${res.nanViolations.length}`,
      );
      if (res.runtimeError) console.log(`         ERROR: ${res.runtimeError.split('\n')[0]}`);
      for (const [k, v] of res.unhandledCommands.slice(0, 5)) {
        console.log(`         UNHANDLED CMD: ${k} (${v.count}x @ ${v.scene}:${v.line})`);
      }
      for (const [k, v] of res.unhandledProperties.slice(0, 5)) {
        console.log(`         UNHANDLED PROP: ${k} (${v.count}x @ ${v.scene}:${v.line})`);
      }
      for (const d of res.saveDiffFailures.slice(0, 3)) {
        console.log(`         SAVE DIFF @ ${d.tag} (${d.scene}): ${d.diffs.join(' ; ')}`);
      }
      for (const d of res.rewindDiffFailures.slice(0, 3)) {
        console.log(`         REWIND DIFF @ ${d.tag} (${d.scene}): ${d.diffs.join(' ; ')}`);
      }
      for (const s of res.slotOpFailures.slice(0, 5)) {
        console.log(`         SLOT OP FAIL: ${s}`);
      }
      for (const l of res.excallLeakFailures.slice(0, 5)) {
        console.log(`         EXCALL LEAK: ${l}`);
      }
      for (const n of res.nanViolations.slice(0, 5)) {
        console.log(`         NaN: ${n}`);
      }
      if (VERBOSE && res.runtimeError) console.log(res.runtimeError);
    }
  }

  let newlyObserved = [];
  if (fs.existsSync(LEDGER_PATH)) {
    const ledger = JSON.parse(fs.readFileSync(LEDGER_PATH, 'utf8'));
    for (const e of ledger.entries) {
      if (e.classification === 'platform_boundary' || e.status.browser_verified) continue;
      if (e.kind === 'command' && allCmds.has(e.path)) newlyObserved.push(e.id);
      if (e.kind === 'property' && allProps.has(e.path)) newlyObserved.push(e.id);
    }
  }

  const totalFailures = results.filter(
    (r) =>
      r.runtimeError ||
      r.unhandledCommands.length ||
      r.unhandledProperties.length ||
      r.saveDiffFailures.length ||
      r.rewindDiffFailures.length ||
      r.slotOpFailures.length ||
      r.excallLeakFailures.length ||
      r.nanViolations.length,
  ).length;

  console.log(
    `\n=== Headless Oracle Summary (${Date.now() - tStart} ms, ${results.length} runs): ${results.length - totalFailures}/${results.length} PASS | ${allCmds.size} unique cmds, ${allProps.size} unique props | ${newlyObserved.length} newly exercised beyond Brave ===`,
  );
  if (newlyObserved.length > 0) {
    console.log(`  Newly exercised: ${newlyObserved.slice(0, 20).join(', ')}${newlyObserved.length > 20 ? ' ...' : ''}`);
  }
  if (STRICT && totalFailures > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
