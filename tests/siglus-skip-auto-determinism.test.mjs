import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  siglusBackground,
  siglusPageInput,
  siglusWaitAtPage,
} from '../dist/engines/siglus/scene-runner.js';
import {
  siglusMessageSkipping,
  siglusMessageSkipUnread,
  siglusScriptIsSkipping,
} from '../dist/engines/siglus/mwnd-flow.js';
import {executeSiglusMessageVoice} from '../dist/engines/siglus/audio-dispatch.js';
import {
  siglusScriptCommand,
  siglusTimewaitCommand,
} from '../dist/engines/siglus/system-commands.js';
import {
  siglusIsFrameActionEnding,
  startSiglusFrameAction,
  tickSiglusFrameActions,
} from '../dist/engines/siglus/frame-actions.js';
import {siglusRunSelbtn} from '../dist/engines/siglus/mwnd-commands.js';
import {
  createHeadlessPlayer,
  loadHeadlessGame,
  resolveGameDataDir,
} from './helpers/siglus-headless-boot.mjs';
import {SiglusVm, parseSiglusFlagCounts} from '../dist/engines/siglus/vm.js';
import {createSweepFrameClock} from '../tools/siglus-sweep-clock.mjs';

/**
 * Phase 8 slice 09: Normal vs Auto vs Read-Skip vs Ctrl-Skip state convergence.
 *
 * Playing an identical scene under click mode, auto-read mode, read-skip
 * mode and forced (Ctrl) skip — including toggling the mode mid-wait,
 * mid-voice and mid-wipe, with `skip_disable`, `HIDE_MWND` and choices —
 * must converge to identical end-of-scene state (VM flags, backlog, read
 * flags, page count, objects/background, frame actions, final audio
 * channel state). Native ground truth in anemoi SiglusEngine 1.1.141.3
 * (sha256 778e27f4...d28, verified with /usr/bin/objdump -d):
 *
 * - 0x62f000 (`is_skipping`, script 64.18): history-open +0x168 at 0x62f005
 *   and ctrl-disable +0x351 at 0x62f013 return 0; physical skip +0xcd at
 *   0x62f022 returns 1 (bypassing skip-disable); skip-disable +0x350 at
 *   0x62f02b returns 0 (the read-skip byte does NOT bypass it here);
 *   fired trigger +0x1a5 at 0x62f037 returns 1; otherwise the raw
 *   read-skip byte at 0x62f043.
 * - 0x62f0a0 (`tnm_is_skipping`, main-loop poll 0x67d945): physical skip
 *   +0xcd at 0x62f0c2 and the read-skip byte +0xce at 0x62f0cb both bypass
 *   skip-disable +0x350 at 0x62f0d4; the trigger at 0x62f0e0 does not.
 * - 0x62f100 auto enabled: script auto +0x355 at 0x62f105 or user auto
 *   +0x141 at 0x62f113. 0x62f130 char wait (+0x358 jns 0x62f146, else
 *   +0x144 at 0x62f14d); 0x62f160 min wait (+0x35c jns 0x62f176, else
 *   +0x148 at 0x62f17d). Page poll auto formula: imul 0x67db23 / lea
 *   0x67db26 with the count gate `jle` at 0x67db21; the voice-end branch
 *   compares against the raw configured minimum [eax+0x148] at 0x67daec.
 * - Koe leaf 0x659930: at 0x659976 the named(1)/[ebp+0x24] byte vetoes
 *   skip suppression (`cmp byte ptr [ebp+0x24],0x0`); the played flag is
 *   inverted at 0x6599bb and stored at +0x1fc (0x6599ef), while
 *   [ebp+0x1c] (named(0)) is stored unmodified at +0x1fd (0x6599f8),
 *   read back by the auto voice-wait gate at 0x67da98.
 * - Message clear 0x554276..0x5542c9: trigger reset +0x1a5 at 0x554294;
 *   voice stop (100ms fade via 0x612760 at 0x5542c9) unless
 *   koe_dont_stop_on +0x379 (0x55429b), or when koe_dont_stop_off +0x37a
 *   (0x5542a4) overrides config +0x199 (0x5542b2).
 *
 * All waits run on a virtual clock: every delay call advances virtual
 * time by its requested slice (the sweep-clock cadence), so frame-action
 * counters expire identically in every mode and no assertion depends on
 * wall-clock milliseconds.
 */

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url), 'utf8'),
);
const anemoiBinary = corpus.binaries.find((b) => b.id === 'anemoi');
const anemoiExe = process.env.SIGLUS_ANEMOI_EXE ?? anemoiBinary.exePath;
const anemoiExeOptional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(anemoiExe);
const anemoiDir = resolveGameDataDir(anemoiBinary.gameDir);
const anemoiMounted = Boolean(anemoiDir) && fs.existsSync(anemoiExe);

// ---------------------------------------------------------------------------
// Native PE pins (anemoi 1.1.141.3)
// ---------------------------------------------------------------------------

test(
  'native pins: 0x62f000/0x62f0a0 skip gates, 0x62f100 auto, 0x659976/0x6599f8 koe',
  {
    skip: anemoiExeOptional,
  },
  () => {
    const bytes = fs.readFileSync(anemoiExe);
    assert.equal(
      createHash('sha256').update(bytes).digest('hex'),
      '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
    );
    const image = PeImage.parse(bytes);
    const at = (va, length) => {
      const offset = image.fileOffset(va - Number(image.imageBase), length);
      return [...bytes.subarray(offset, offset + length)];
    };
    // 0x62f000 script is_skipping.
    assert.deepEqual(at(0x62f005, 7), [0x80, 0xb8, 0x68, 0x01, 0x00, 0x00, 0x00], 'history +0x168');
    assert.deepEqual(
      at(0x62f013, 7),
      [0x80, 0xb8, 0x51, 0x03, 0x00, 0x00, 0x00],
      'ctrl-disable +0x351',
    );
    assert.deepEqual(at(0x62f022, 7), [0x80, 0xb9, 0xcd, 0x00, 0x00, 0x00, 0x00], 'physical +0xcd');
    assert.deepEqual(
      at(0x62f02b, 7),
      [0x80, 0xb8, 0x50, 0x03, 0x00, 0x00, 0x00],
      'skip-disable +0x350',
    );
    assert.deepEqual(at(0x62f037, 7), [0x80, 0xb9, 0xa5, 0x01, 0x00, 0x00, 0x00], 'trigger +0x1a5');
    // 0x62f0a0 tnm_is_skipping: read byte +0xce bypasses skip-disable.
    assert.deepEqual(
      at(0x62f0cb, 7),
      [0x80, 0xb8, 0xce, 0x00, 0x00, 0x00, 0x00],
      'read byte +0xce',
    );
    assert.deepEqual(
      at(0x62f0d4, 7),
      [0x80, 0xb9, 0x50, 0x03, 0x00, 0x00, 0x00],
      'tnm skip-disable +0x350',
    );
    // 0x62f100 auto enabled gates.
    assert.deepEqual(
      at(0x62f105, 7),
      [0x80, 0xb8, 0x55, 0x03, 0x00, 0x00, 0x00],
      'script auto +0x355',
    );
    assert.deepEqual(
      at(0x62f113, 7),
      [0x80, 0xb8, 0x41, 0x01, 0x00, 0x00, 0x00],
      'user auto +0x141',
    );
    // 0x659976 koe named(1) bypass compare; 0x6599f8 named(0) store at +0x1fd.
    assert.deepEqual(at(0x659976, 4), [0x80, 0x7d, 0x24, 0x00], 'cmp [ebp+0x24],0');
    assert.deepEqual(at(0x6599f8, 6), [0x88, 0x81, 0xfd, 0x01, 0x00, 0x00], 'mov [ecx+0x1fd],al');
  },
);

// ---------------------------------------------------------------------------
// Synthetic harness: plain-object state + real extracted leaves
// ---------------------------------------------------------------------------

function installVirtualNow(start = 0) {
  let now = start;
  const real = performance.now.bind(performance);
  performance.now = () => now;
  return {
    advance(ms) {
      if (Number.isFinite(ms) && ms > 0) now += ms;
    },
    now: () => now,
    restore() {
      performance.now = real;
    },
  };
}

/** Player.delay replica: skip-immediate returns 1, finite slices advance the virtual clock, undefined waits for the driver click. */
function makeFakeDelay(state, clock) {
  const delay = (time, skippable = false, skipImmediately = true) => {
    state.controller.signal.throwIfAborted();
    state._delayCalls = (state._delayCalls ?? 0) + 1;
    state._onDelay?.(state._delayCalls);
    const slice = time === undefined ? 16 : Math.max(0, Number(time) || 0);
    if (skipImmediately && skippable && state.skipping) {
      clock.advance(slice);
      return Promise.resolve(1);
    }
    if (state._clickRequested && skippable) {
      state._clickRequested = false;
      clock.advance(slice);
      return Promise.resolve(1);
    }
    if (time !== undefined) {
      // Yield one macrotask per slice: resolving purely on microtasks would
      // starve the driver pump inside ticking wait loops (native frames
      // interleave input sampling between slices).
      return new Promise((resolve) => {
        const finish = (value) => {
          if (state.wait === finish) state.wait = undefined;
          clock.advance(slice);
          resolve(value);
        };
        if (skippable) state.wait = finish;
        setTimeout(() => finish(0), 0);
      });
    }
    return new Promise((resolve, reject) => {
      const signal = state.controller.signal;
      const finish = (value) => {
        if (state.wait === finish) state.wait = undefined;
        state._waitingUndefined = false;
        signal.removeEventListener('abort', abort);
        clock.advance(16);
        resolve(value);
      };
      const abort = () => {
        if (state.wait === finish) state.wait = undefined;
        state._waitingUndefined = false;
        reject(signal.reason);
      };
      signal.addEventListener('abort', abort, {once: true});
      if (skippable) {
        state.wait = finish;
        state._waitingUndefined = true;
      }
    });
  };
  return delay;
}

function makeFakeAudio(clock) {
  return {
    calls: [],
    starts: 0,
    playing: false,
    endAt: -Infinity,
    voiceStart(id, channel, character, _delay, rate) {
      this.starts++;
      this.calls.push(['voiceStart', id, character, rate]);
      this.playing = true;
      this.endAt = clock.now() + 40;
    },
    async voice(id, channel, character, _delay, rate) {
      this.voiceStart(id, channel, character, _delay, rate);
      return true;
    },
    stop(channel, fade) {
      this.calls.push(['stop', channel, fade]);
      if (channel === 'voice') {
        this.playing = false;
        this.endAt = -Infinity;
      }
    },
    channelState(channel) {
      if (channel !== 'voice' || !this.playing) return 0;
      return clock.now() < this.endAt ? 1 : 0;
    },
    channelRemainingMs(channel) {
      if (channel !== 'voice' || !this.playing) return 0;
      return Math.max(0, this.endAt - clock.now());
    },
    isPending() {
      return false;
    },
    channelLevel() {
      return 255;
    },
    effectStart(...args) {
      this.calls.push(['effectStart', ...args]);
    },
    async prefetchVoice() {},
    async prefetchSound() {},
  };
}

function makeFakeDisplay() {
  return {
    messageWindow: 0,
    stage: {
      style: {cursor: 'auto'},
      addEventListener() {},
      removeEventListener() {},
    },
    _text: '',
    currentBg: undefined,
    bgDurations: [],
    shows: [],
    displayed: true,
    _bgDeferred: null,
    clearPreloadedMovie() {},
    finishWipe() {
      return false;
    },
    clearEdits() {},
    setScenePaused() {},
    setMessageDisplayed(value) {
      this.displayed = value;
    },
    pageControls() {},
    syncObjectButtonGroups() {},
    closeMessage() {},
    fadeStageEffects() {},
    finishMessageSlide() {},
    clearText() {
      this._text = '';
    },
    saveMessage() {
      return {index: 0, text: [{text: this._text}], textColors: []};
    },
    captureThumbnail() {
      return 'thumb';
    },
    async setBackground(name, duration) {
      this.currentBg = name;
      this.bgDurations.push(duration);
      if (this._bgDeferred) await this._bgDeferred.promise;
    },
    async showCast() {},
    async show(_objects, duration) {
      this.shows.push(duration);
    },
    async showSelectionButtons(_call, choose) {
      queueMicrotask(() => choose(1));
    },
    async finishSelectionButtons() {},
    clearSelectionButtons() {},
    async showMessageObjects() {},
    async showMessageFaces() {},
    async showSystemObjects() {},
    async updateStageObjectPositions() {
      return true;
    },
    async updateSystemObjectPositions() {
      return true;
    },
    async refreshObjects() {},
  };
}

function makeFakeVm(state) {
  const vm = {
    flags: new Map(),
    calls: [],
    canSuspend: true,
    async callScene(scene, command, args = []) {
      vm.calls.push([scene, command]);
      if (command === 'fa_cb') {
        const path = args[0];
        vm.flags.set('faEnd.' + path.join('.'), siglusIsFrameActionEnding(state, path) === 1);
      }
    },
    peekNextLineAssets: () => [],
    currentPosition: () => ({scene: 'main', line: 1}),
    commandArity: () => undefined,
    returnFromHostScene() {},
  };
  return vm;
}

function makeState(clock, overrides = {}) {
  const state = {
    _flags: {},
    _delayCalls: 0,
    _clickRequested: false,
    _onDelay: undefined,
    game: {
      config: new Map(),
      saveKey: 'skfd-test',
      pack: {
        commandNames: ['fa_cb'],
        commandScenes: [0, 0],
        sceneNames: ['main'],
        propertyNames: [],
        scene: () => ({strings: [], commandNames: ['fa_cb']}),
      },
    },
    root: {dataset: {}, dispatchEvent: () => true},
    controller: new AbortController(),
    display: makeFakeDisplay(),
    audio: makeFakeAudio(clock),
    systemCallDepth: 0,
    timeStopped: false,
    messageHidden: false,
    quakeStopped: false,
    userMessageHidden: false,
    inputSampled: false,
    frameActions: new Map(),
    frameActionCounters: new Map(),
    endingFrameActions: new Set(),
    tickingFrameActions: false,
    objects: [new Map(), new Map()],
    objectsDirty: false,
    backButtonGroups: new Map(),
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
    decisions: new Map(),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    messageObjects: new Map(),
    messageFaces: new Map(),
    messageObjectsDirty: false,
    stageEffects: new Map(),
    maskEvents: new Map(),
    worldsByPage: new Map(),
    btnSelItemsByPage: new Map(),
    messageOpenAnimations: new Map(),
    messageCloseAnimations: new Map(),
    mwndWindowOverrides: new Map(),
    selectionSaves: [],
    dayStage: false,
    stageProperties: new Map(),
    castAnchors: new Map(),
    currentCast: [],
    currentCastCostumes: [],
    pendingText: false,
    skipTriggerArmed: false,
    revealWholePage: false,
    pageAlreadyRead: false,
    pageReadFlags: [],
    pageVoices: [],
    pageCharacters: 0,
    readFlags: new Map(),
    readFlagsDirty: false,
    scriptHistoryRecordingDisabled: false,
    scriptAutoSavePointDisabled: false,
    keyWaitDisabled: false,
    backlog: [],
    historyPoints: new WeakMap(),
    historyNext: false,
    saveHistory: [],
    lastSaveHistoryTime: -Infinity,
    msgbackCurrentPoint: undefined,
    messageBackSaveCounter: undefined,
    savePoint: undefined,
    pages: 0,
    pendingFrameWatchers: new Set(),
    messagePointerAction: undefined,
    messagePointerChanged: false,
    system: new Map(),
    waitingForPage: false,
    requestedFrameAction: undefined,
    pendingSystemShortcut: undefined,
    readSkipEnabled: false,
    autoEnabled: false,
    scriptAutoMode: false,
    scriptAutoModeMojiWait: -1,
    scriptAutoModeMinWait: -1,
    skipUnreadOverride: undefined,
    voiceMode: 0,
    lastKoeNo: -1,
    lastKoeChar: -1,
    voiceSpeedSwitches: [false, false, false],
    voiceSpeedRate: 100,
    autoModeMojiCnt: 0,
    voiceAutoWaitBypassWindow: undefined,
    quickSaves: new Map(),
    pendingLoadSound: false,
    replayGeneration: 0,
    objectMovies: new Set(),
    sharedCastPreloadStarted: false,
    printing: false,
    messageButtonsEnabled: true,
    skipAllowed: true,
    skip: false,
    historyOpen: false,
    systemSkipDisabled: false,
    skipTriggerFired: false,
    scriptKoeDontStopOn: false,
    scriptKoeDontStopOff: false,
    msgAsyncMode: false,
    msgAsyncModeOnce: false,
    msgAsyncMode377: undefined,
    scriptMwndOpenAnimeForce: false,
    scriptMessageAnimationsDisabled: false,
    speed: -1,
    scriptMessageNowait: false,
    options: new Map(),
    playback: {autoCharacterWait: 2, autoMinimumWait: 15, messageSpeed: 0, messageNowait: true},
    cgTable: new Map(),
    cgFlags: new Map(),
    cgTableDisabled: false,
    syscomMenus: {},
    ...overrides,
  };
  state.delay = makeFakeDelay(state, clock);
  state.tickFrameActions = async () => tickSiglusFrameActions(state);
  state.renderObjects = async () => {};
  state.captureSave = () => ({stamp: ++state._captureCount});
  state._captureCount = 0;
  state.attachHistoryToSave = (base) => base;
  state.scheduleReadFlagsFlush = () => {
    state.readFlagsDirty = true;
  };
  state.playSystemSound = async () => {};
  state.vm = makeFakeVm(state);
  Object.defineProperties(state, {
    skipping: {get: () => siglusMessageSkipping(state), configurable: true},
    skipUnread: {get: () => siglusMessageSkipUnread(state), configurable: true},
    needsFrameTick: {
      get: () => {
        if (state.tickingFrameActions) return false;
        if (state.frameActions?.size) return true;
        for (const movie of state.objectMovies ?? []) if (movie.needsEndCheck) return true;
        return false;
      },
      configurable: true,
    },
  });
  return state;
}

/** Pump a pending page wait: click (normal mode) every few frames at the native 16ms cadence. */
async function drive(promise, state, clock, {click = false, onFrame} = {}) {
  let settled = false;
  let error;
  let value;
  promise.then(
    (v) => {
      settled = true;
      value = v;
    },
    (e) => {
      settled = true;
      error = e;
    },
  );
  let frames = 0;
  let undefinedFrames = 0;
  const baseDelayCalls = state._delayCalls ?? 0;
  const failDrive = (message) => {
    // Unwind abandoned wait loops: without the abort their finite delay
    // timers keep the ticking loop (and this test process) alive forever.
    state.controller.abort(new Error(message));
    throw new Error(message);
  };
  while (!settled) {
    frames++;
    if (frames > 2000) failDrive('drive: frame budget exhausted (wait never settled)');
    onFrame?.(frames);
    if (state._waitingUndefined) {
      clock.advance(16);
      // Legit click waits settle within a few frames; an unbounded
      // undefined wait means the mode under test stopped skipping.
      if (++undefinedFrames > 100)
        failDrive('drive: undefined wait never resolved (mode stopped advancing pages)');
    }
    // Click after at least three delay slices of virtual progress (or two
    // pending-undefined frames): deterministic by slice count, never by
    // pump wall-clock pacing.
    const clickReady = (state._delayCalls ?? 0) - baseDelayCalls >= 3 || undefinedFrames >= 2;
    if (click && state.waitingForPage && clickReady) {
      if (state.wait) state.wait(1);
      else state._clickRequested = true;
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  if (error) throw error;
  return value;
}

function beginPage(state, text) {
  state.pendingText = true;
  state.display._text = text;
  state.pageCharacters = Math.max(1, text.length);
  state.pageReadFlags = [];
  state.pageVoices = [];
}

function voiceCommand(id, flag, {namedBypass = false} = {}) {
  return {
    args: namedBypass ? [id, 2, 1] : [id, 2],
    named: namedBypass ? [1] : [],
    readFlag: flag,
    scene: 'main',
  };
}

function seededReadFlags() {
  return new Map([['main', new Set([1, 2, 3, 4, 5])]]);
}

function snapshotOf(state) {
  const faEnds = [...state.vm.flags.entries()]
    .filter(([, v]) => v === true)
    .map(([k]) => k)
    .sort();
  return {
    backlog: state.backlog.map((e) => (e.text ?? []).map((t) => t.text ?? '').join('')),
    readFlags: [...state.readFlags.entries()]
      .map(([scene, flags]) => [scene, [...flags].sort((a, b) => a - b)])
      .sort((a, b) => (a[0] < b[0] ? -1 : 1)),
    pages: state.pages,
    bg: state.display.currentBg,
    bgProp: state.stageProperties.get('$bg_name.-1.0'),
    cast: [...state.currentCast],
    pendingText: state.pendingText,
    faEnds,
    longFired: state.vm.flags.get('faEnd.38.2.-1.8') === true,
    choice: state._flags.choice,
    voicePlaying: state.audio.channelState('voice') !== 0,
    lastKoe: [state.lastKoeNo, state.lastKoeChar],
    frameActionsLeft: [...state.frameActions.keys()].sort(),
  };
}

/**
 * Stress scene: voice (named-bypass and plain), skippable timewait with
 * expiring frame actions, an awaited wipe, a choice, a skip_disable
 * segment with the 64.18 query, and a final frame action expiring across
 * the last page wait with no further ticks before scene end.
 */
async function runScenario(mode) {
  const clock = installVirtualNow(1000);
  const state = makeState(clock);
  try {
    if (mode === 'auto') state.autoEnabled = true;
    if (mode === 'ctrl') state.skip = true;
    if (mode === 'read') {
      state.readSkipEnabled = true;
      state.readFlags = seededReadFlags();
    }
    const click = mode === 'normal';
    const reassertCtrl = () => {
      // siglusRunSelbtn clears the physical skip byte (native choice wait);
      // a still-held Ctrl key re-samples on the next frame.
      if (mode === 'ctrl') state.skip = true;
    };

    // P1: named(1) voice bypass, frame actions, skippable timewait.
    beginPage(state, 'P1 text');
    await executeSiglusMessageVoice(state, voiceCommand(101, 1, {namedBypass: true}), 9, 0);
    await startSiglusFrameAction(state, [38, 2, -1, 7], 'main', 100, 'fa_cb', [], false);
    await startSiglusFrameAction(state, [38, 2, -1, 8], 'main', 100000, 'fa_cb', [], false);
    state._flags.timewaitRet = await siglusTimewaitCommand(state, true, {args: [300]});
    state._flags.faEndAfterTimewait = state.vm.flags.get('faEnd.38.2.-1.7') === true;
    await drive(siglusPageInput(state), state, clock, {click});

    // P2: wipe (background) then play-and-wait voice.
    await siglusBackground(state, 'bg02', 1);
    beginPage(state, 'P2 text');
    state._flags.voiceWaitRet = await executeSiglusMessageVoice(state, voiceCommand(102, 2), 27, 0);
    await drive(siglusPageInput(state), state, clock, {click});

    // P3: choice (the driver always picks index 1).
    beginPage(state, 'P3 text');
    state.pageReadFlags = [{scene: 'main', flag: 3}];
    state._flags.choice = await siglusRunSelbtn(
      state,
      {args: [0, 'A', 1, 'B', 1], named: [], scene: 'main'},
      false,
    );
    reassertCtrl();
    await drive(siglusPageInput(state), state, clock, {click});

    // P4: skip_disable on; 64.18 script query is gated even under read-skip.
    siglusScriptCommand(state, 2, {args: []});
    beginPage(state, 'P4 text');
    await executeSiglusMessageVoice(state, voiceCommand(104, 4), 9, 0);
    state._flags.q18 = siglusScriptCommand(state, 18, {args: []});
    state._flags.scriptQ18 = Number(siglusScriptIsSkipping(state));
    state._flags.tnmP4 = siglusMessageSkipping(state);
    await drive(siglusPageInput(state), state, clock, {click});
    siglusScriptCommand(state, 5, {args: []});
    reassertCtrl();

    // P5: short frame action expiring across the last page wait; scene ends
    // immediately after the wait with no further disp/frame ticks.
    beginPage(state, 'P5 text');
    await executeSiglusMessageVoice(state, voiceCommand(105, 5), 9, 0);
    await startSiglusFrameAction(state, [38, 2, -1, 9], 'main', 10, 'fa_cb', [], false);
    await drive(siglusPageInput(state), state, clock, {click});

    return {
      snapshot: snapshotOf(state),
      pins: {
        timewaitRet: state._flags.timewaitRet,
        faEndAfterTimewait: state._flags.faEndAfterTimewait,
        voiceWaitRet: state._flags.voiceWaitRet,
        choice: state._flags.choice,
        q18: state._flags.q18,
        tnmP4: state._flags.tnmP4,
        voiceStarts: state.audio.starts,
        bgDurations: [...state.display.bgDurations],
        scriptSkippingP4: state._flags.scriptQ18,
      },
    };
  } finally {
    clock.restore();
  }
}

test('skip/auto determinism: normal/auto/read-skip/ctrl-skip converge to identical end state', async () => {
  const runs = {};
  for (const mode of ['normal', 'auto', 'read', 'ctrl']) runs[mode] = await runScenario(mode);

  const expected = {
    backlog: ['P1 text', 'P2 text', 'P3 text', 'P4 text', 'P5 text'],
    readFlags: [['main', [1, 2, 3, 4, 5]]],
    pages: 5,
    bg: 'bg02a',
    bgProp: 'bg02',
    cast: [],
    pendingText: false,
    faEnds: ['faEnd.38.2.-1.7', 'faEnd.38.2.-1.9'],
    longFired: false,
    choice: 1,
    voicePlaying: false,
    lastKoe: [-1, -1],
    frameActionsLeft: ['38.2.-1.8'],
  };
  for (const mode of ['normal', 'auto', 'read', 'ctrl']) {
    assert.deepEqual(runs[mode].snapshot, expected, `${mode} end state`);
    assert.equal(
      runs[mode].pins.faEndAfterTimewait,
      true,
      `${mode}: frame action expired during timewait`,
    );
    assert.equal(runs[mode].pins.choice, 1);
    assert.equal(runs[mode].pins.scriptSkippingP4, mode === 'ctrl' ? 1 : 0);
  }
  // Mode-observable transient pins (native semantics, not end state):
  // covered by the dedicated pin tests below; here just record the shape.
  assert.equal(runs.normal.pins.timewaitRet, 0);
  assert.equal(runs.auto.pins.timewaitRet, 0);
  assert.equal(runs.read.pins.timewaitRet, 1, 'tk: read-skip ends timewait_key early');
  assert.equal(runs.ctrl.pins.timewaitRet, 1);
});

test('skip/auto determinism: voice suppression and wipe duration pins per mode (0x659976)', async () => {
  const runs = {};
  for (const mode of ['normal', 'auto', 'read', 'ctrl']) runs[mode] = await runScenario(mode);

  // P1 voice carries named(1)=1 ([ebp+0x24] at 0x659976) and plays even while
  // skipping; P2/P4/P5 voices are suppressed under read/ctrl skip only.
  assert.equal(runs.normal.pins.voiceStarts, 4, 'normal: all four cues start');
  assert.equal(runs.auto.pins.voiceStarts, 4, 'auto: all four cues start');
  assert.equal(runs.read.pins.voiceStarts, 1, 'read-skip: only the named(1) cue starts');
  assert.equal(runs.ctrl.pins.voiceStarts, 1, 'ctrl-skip: only the named(1) cue starts');
  assert.equal(runs.normal.pins.voiceWaitRet, 0);
  assert.equal(runs.read.pins.voiceWaitRet, 0, 'suppressed cue returns without waiting');

  // siglusWipeDuration: instant (0ms) while tnm-skipping, authored 100ms otherwise.
  assert.deepEqual(runs.normal.pins.bgDurations, [100]);
  assert.deepEqual(runs.auto.pins.bgDurations, [100]);
  assert.deepEqual(runs.read.pins.bgDurations, [0]);
  assert.deepEqual(runs.ctrl.pins.bgDurations, [0]);
});

test('skip/auto determinism: skip_disable gates the script query but not the tnm poll (0x62f000 vs 0x62f0a0)', async () => {
  const runs = {};
  for (const mode of ['normal', 'auto', 'read', 'ctrl']) runs[mode] = await runScenario(mode);
  // During P4 (skip_disable on, page already read): 64.18 stays 0 under
  // read-skip (0x62f02b) while the tnm poll skips (0x62f0cb bypass); Ctrl
  // bypasses both queries (0x62f022).
  assert.equal(runs.normal.pins.q18, 0);
  assert.equal(runs.auto.pins.q18, 0);
  assert.equal(runs.read.pins.q18, 0, 'script query blocked by skip-disable');
  assert.equal(runs.ctrl.pins.q18, 1, 'physical skip bypasses skip-disable');
  assert.equal(runs.read.pins.tnmP4, true, 'tnm poll bypasses skip-disable for the read byte');
  assert.equal(runs.normal.pins.tnmP4, false);
  assert.equal(runs.ctrl.pins.tnmP4, true);
});

test('skip/auto determinism: unread page disables read-skip unless SKIP_UNREAD is on', async () => {
  const clock = installVirtualNow(0);
  const state = makeState(clock);
  try {
    state.readSkipEnabled = true;
    beginPage(state, 'unread page');
    await executeSiglusMessageVoice(state, voiceCommand(201, 77), 9, 0);
    // Native cue gate (0x65995e): unread cue + SKIP_UNREAD off clears read-skip.
    assert.equal(state.readSkipEnabled, false);
    assert.equal(siglusMessageSkipUnread(state), false);
    state.skipUnreadOverride = true;
    assert.equal(siglusMessageSkipUnread(state), true);
    beginPage(state, 'second page');
    await executeSiglusMessageVoice(state, voiceCommand(202, 78), 9, 0);
    assert.equal(
      state.readSkipEnabled,
      false,
      'override alone does not re-enable; toggle is user-side',
    );
  } finally {
    clock.restore();
  }
});

// ---------------------------------------------------------------------------
// Mid-flight mode toggles: the end state must match the pure-mode runs
// ---------------------------------------------------------------------------

async function runMini(mode, toggle) {
  const clock = installVirtualNow(5000);
  const state = makeState(clock);
  try {
    if (mode === 'auto') state.autoEnabled = true;
    if (mode === 'ctrl') state.skip = true;
    if (mode === 'read') {
      state.readSkipEnabled = true;
      state.readFlags = new Map([['main', new Set([1, 2])]]);
    }
    const click = mode === 'normal' || toggle !== undefined;
    const baseDelays = state._delayCalls;

    beginPage(state, 'M1 text');
    await executeSiglusMessageVoice(state, voiceCommand(301, 1), 9, 0);
    // endTime 25 expires inside the timewait slices (16ms cadence) in every
    // mode, including a Ctrl toggle landing on the second slice.
    await startSiglusFrameAction(state, [38, 2, -1, 7], 'main', 25, 'fa_cb', [], false);
    if (toggle === 'ctrl-mid-timewait') {
      state._onDelay = (calls) => {
        if (calls === baseDelays + 2) state.skip = true;
      };
    }
    state._flags.timewaitRet = await siglusTimewaitCommand(state, true, {args: [300]});
    state._onDelay = undefined;

    let toggled = false;
    const onFrame = () => {
      if (toggled || !state.waitingForPage) return;
      if (toggle === 'ctrl-mid-wait') {
        toggled = true;
        state.skip = true;
        state.revealWholePage = true;
        state.wait?.(1);
      } else if (toggle === 'read-mid-wait') {
        toggled = true;
        state.readSkipEnabled = true;
        state.wait?.(1);
      } else if (toggle === 'auto-mid-wait') {
        toggled = true;
        state.requestedFrameAction = {type: 'auto_mode', sound: -1};
        state.wait?.(1);
      }
    };
    await drive(siglusPageInput(state), state, clock, {click, onFrame});

    beginPage(state, 'M2 text');
    await executeSiglusMessageVoice(state, voiceCommand(302, 2), 9, 0);
    await startSiglusFrameAction(state, [38, 2, -1, 9], 'main', 10, 'fa_cb', [], false);
    await drive(siglusPageInput(state), state, clock, {click});

    return {
      snapshot: {
        backlog: snapshotOf(state).backlog,
        pages: state.pages,
        faEnds: snapshotOf(state).faEnds,
        frameActionsLeft: [...state.frameActions.keys()].sort(),
        voicePlaying: state.audio.channelState('voice') !== 0,
        starts: state.audio.starts,
      },
      autoEnabled: state.autoEnabled,
      timewaitRet: state._flags.timewaitRet,
    };
  } finally {
    clock.restore();
  }
}

test('skip/auto determinism: toggling Ctrl/read-skip/auto mid-wait converges to the pure-mode end state', async () => {
  const normal = await runMini('normal');
  const auto = await runMini('auto');
  const read = await runMini('read');
  const ctrl = await runMini('ctrl');
  const expected = {
    backlog: ['M1 text', 'M2 text'],
    pages: 2,
    faEnds: ['faEnd.38.2.-1.7', 'faEnd.38.2.-1.9'],
    frameActionsLeft: [],
    voicePlaying: false,
  };
  for (const [name, run] of Object.entries({normal, auto, read, ctrl})) {
    assert.deepEqual(
      {
        backlog: run.snapshot.backlog,
        pages: run.snapshot.pages,
        faEnds: run.snapshot.faEnds,
        frameActionsLeft: run.snapshot.frameActionsLeft,
        voicePlaying: run.snapshot.voicePlaying,
      },
      expected,
      `${name} mini end state`,
    );
  }
  // Voice cues carry no named(1) bypass here: suppressed under skip modes.
  assert.equal(normal.snapshot.starts, 2);
  assert.equal(auto.snapshot.starts, 2);
  assert.equal(read.snapshot.starts, 0);
  assert.equal(ctrl.snapshot.starts, 0);

  for (const toggle of ['ctrl-mid-timewait', 'ctrl-mid-wait', 'read-mid-wait']) {
    const run = await runMini('normal', toggle);
    assert.deepEqual(
      {
        backlog: run.snapshot.backlog,
        pages: run.snapshot.pages,
        faEnds: run.snapshot.faEnds,
        frameActionsLeft: run.snapshot.frameActionsLeft,
        voicePlaying: run.snapshot.voicePlaying,
      },
      expected,
      `${toggle} converges`,
    );
  }
  assert.equal(ctrl.timewaitRet, 1, 'pure ctrl ends timewait_key early');
  const autoToggle = await runMini('normal', 'auto-mid-wait');
  assert.deepEqual(autoToggle.snapshot.faEnds, expected.faEnds);
  assert.equal(autoToggle.autoEnabled, true, 'auto_mode button toggles user auto mid-wait');
});

test('skip/auto determinism: toggling skip mid-voice-wait cuts the wait (koe_play_wait_key)', async () => {
  const runVoiceWait = async (toggleSkip) => {
    const clock = installVirtualNow(0);
    const state = makeState(clock);
    try {
      beginPage(state, 'voice page');
      state.pageReadFlags = [{scene: 'main', flag: 1}];
      const base = state._delayCalls;
      if (toggleSkip) {
        state._onDelay = (calls) => {
          if (calls === base + 1) state.skip = true;
        };
      }
      const ret = await executeSiglusMessageVoice(state, voiceCommand(401, 1), 27, 0);
      await drive(siglusPageInput(state), state, clock, {click: !toggleSkip});
      return {
        ret,
        backlog: snapshotOf(state).backlog,
        voicePlaying: state.audio.channelState('voice') !== 0,
        stops: state.audio.calls.filter((c) => c[0] === 'stop'),
      };
    } finally {
      clock.restore();
    }
  };
  const normal = await runVoiceWait(false);
  assert.equal(normal.ret, 0, 'voice wait completes when not skipped');
  const toggled = await runVoiceWait(true);
  assert.equal(toggled.ret, 1, 'mid-wait Ctrl press ends koe_play_wait_key immediately');
  assert.deepEqual(toggled.backlog, normal.backlog);
  assert.equal(toggled.voicePlaying, false);
  assert.equal(normal.voicePlaying, false);
});

test('skip/auto determinism: HIDE_MWND pauses auto while hidden and converges after reveal', async () => {
  const runHide = async (hideEnabled) => {
    const clock = installVirtualNow(0);
    const state = makeState(clock);
    try {
      // Script auto (+0x355) survives hiding (only the user toggles clear),
      // so the userMessageHidden gate in the page wait is what pauses it.
      state.scriptAutoMode = true;
      if (!hideEnabled) state.game.config.set('SYSCOMMENU.HIDE_MWND', '1,0');
      beginPage(state, 'hidden text');
      state.pageReadFlags = [{scene: 'main', flag: 1}];
      let phase = 0;
      let hiddenFrames = 0;
      let sawHidden = false;
      let completedWhileHidden = false;
      const promise = siglusPageInput(state);
      let settled = false;
      promise.then(
        () => {
          settled = true;
        },
        () => {
          settled = true;
        },
      );
      let frames = 0;
      while (!settled) {
        frames++;
        if (frames > 2500) {
          state.controller.abort(new Error('hide drive budget exhausted'));
          throw new Error('hide drive budget exhausted');
        }
        if (phase === 0 && state.waitingForPage) {
          phase = 1;
          state.requestedFrameAction = {type: 'close_mwnd', sound: -1};
          state.wait?.(1);
        } else if (phase === 1 && state.userMessageHidden) {
          sawHidden = true;
          hiddenFrames++;
          if (hiddenFrames >= 6) {
            completedWhileHidden = settled;
            // Player reveal semantics: unhide, then the page wait resumes
            // (result 4 re-polls auto state).
            state.userMessageHidden = false;
            state.wait?.(4);
            phase = 3;
          }
        } else if (phase === 3 && frames % 3 === 0) {
          if (state.wait) state.wait(1);
          else state._clickRequested = true;
        }
        if (state._waitingUndefined) clock.advance(16);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      await promise;
      return {
        backlog: snapshotOf(state).backlog,
        pages: state.pages,
        hidden: state.userMessageHidden,
        wasHidden: hideEnabled && sawHidden && completedWhileHidden === false,
        autoAfter: state.autoEnabled,
      };
    } finally {
      clock.restore();
    }
  };
  const hidden = await runHide(true);
  assert.deepEqual(hidden.backlog, ['hidden text']);
  assert.equal(hidden.pages, 1);
  assert.equal(hidden.hidden, false, 'window restored before scene end');
  assert.equal(hidden.wasHidden, true, 'page did not complete while hidden (auto paused)');

  const unavailable = await runHide(false);
  assert.deepEqual(unavailable.backlog, ['hidden text']);
  assert.equal(unavailable.hidden, false);
});

test('skip/auto determinism: koe_dont_stop config/script gates hold in every mode (0x55429b..0x5542c9)', async () => {
  const runKoe = async (mode, {configDontStop, scriptOff}) => {
    const clock = installVirtualNow(0);
    const state = makeState(clock);
    try {
      if (configDontStop) state.game.config.set('CONFIG.KOE_DONT_STOP.ONOFF', '1');
      state.scriptKoeDontStopOff = scriptOff;
      if (mode === 'ctrl') state.skip = true;
      if (mode === 'auto') state.autoEnabled = true;
      beginPage(state, 'koe text');
      await executeSiglusMessageVoice(state, voiceCommand(501, 1, {namedBypass: true}), 9, 0);
      await drive(siglusPageInput(state), state, clock, {click: mode === 'normal'});
      return {
        backlog: snapshotOf(state).backlog,
        stops: state.audio.calls.filter((c) => c[0] === 'stop' && c[1] === 'voice'),
      };
    } finally {
      clock.restore();
    }
  };
  for (const mode of ['normal', 'auto', 'ctrl']) {
    const kept = await runKoe(mode, {configDontStop: true, scriptOff: false});
    assert.deepEqual(kept.backlog, ['koe text']);
    assert.deepEqual(kept.stops, [], `${mode}: config keeps voice across the page clear`);
    const stopped = await runKoe(mode, {configDontStop: true, scriptOff: true});
    assert.deepEqual(
      stopped.stops,
      [['stop', 'voice', 100]],
      `${mode}: script off overrides config`,
    );
    const defaultStop = await runKoe(mode, {configDontStop: false, scriptOff: false});
    assert.deepEqual(defaultStop.stops, [['stop', 'voice', 100]], `${mode}: default stops voice`);
  }
});

// ---------------------------------------------------------------------------
// Real anemoi opening (_start) under the four modes (headless boot rig)
// ---------------------------------------------------------------------------

function openingButtonObjects(player, group) {
  const out = [];
  const walk = (map) => {
    for (const obj of map?.values() ?? []) {
      if (obj.button?.group === group) out.push(obj);
      if (obj.children) walk(obj.children);
    }
  };
  walk(player.objects?.[0]);
  walk(player.objects?.[1]);
  walk(player.systemObjects);
  return out;
}

async function runAnemoiOpening(loaded, mode, seededReadFlags, entryScene) {
  const {game, files, getG00Meta} = loaded;
  const player = createHeadlessPlayer(game, files, getG00Meta, {});
  await player.loadCgTable();
  const clock = createSweepFrameClock();
  const [menu, menuEntry] = (game.config.get('MENU_SCENE') ?? '"__sys_menu", 0').split(',');
  const pickObject = (group) => {
    const buttons = openingButtonObjects(player, group);
    if (!buttons.length) return undefined;
    return buttons.find((b) => /start/i.test(b.name ?? '')) ?? buttons[0];
  };
  let cmds = 0;
  let pollTicks = 0;
  let dispCount = 0;
  const lastCommands = [];
  const abortLimit = () => player.controller.abort(new Error('SWEEP_LIMIT'));
  const advanceSyntheticInput = () => {
    pollTicks++;
    if (pollTicks > 3000) abortLimit();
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
        for (const map of [player.systemObjects, player.objects[0], player.objects[1]]) {
          let target;
          for (const obj of map?.values() ?? []) {
            if (obj.visible && obj.button && !obj.disabled && !target) target = obj;
          }
          if (target) {
            inp.pointerX = (target.x ?? 0) + 20;
            inp.pointerY = (target.y ?? 0) + 20;
            break;
          }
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
    for (const group of player.activeGroups) {
      if (player.decisions.has(group)) continue;
      const chosen = pickObject(group);
      if (chosen) {
        player.decisions.set(group, chosen.button.id);
        player.decisionReady?.();
        break;
      }
    }
  };
  const origCommand = player.command.bind(player);
  const origProperty = player.property.bind(player);

  // Mode-aware delay on the sweep virtual clock (same contract as the
  // synthetic harness): skip-immediate slices return 1, finite slices
  // advance virtual time and feed synthetic input, undefined waits for
  // the driver click (normal mode only).
  player.delay = (ms, skippable = true, skipImmediately = true) => {
    const signal = player.controller.signal;
    if (signal.aborted) return Promise.reject(signal.reason);
    if (skipImmediately && skippable && player.skipping) {
      clock.advance(ms ?? 16);
      return Promise.resolve(1);
    }
    if (skippable && player._skfdClick) {
      player._skfdClick = false;
      clock.advance(ms ?? 16);
      advanceSyntheticInput();
      return Promise.resolve(1);
    }
    if (ms !== undefined) {
      // Yield one macrotask per slice so the driver pump can interleave
      // clicks (microtask-only resolution starves it inside ticking loops).
      return new Promise((resolve) => {
        setTimeout(() => {
          clock.advance(ms);
          advanceSyntheticInput();
          resolve(0);
        }, 0);
      });
    }
    return new Promise((resolve, reject) => {
      const finish = (value) => {
        signal.removeEventListener('abort', abort);
        if (player.wait === finish) player.wait = undefined;
        resolve(value);
      };
      const abort = () => {
        if (player.wait === finish) player.wait = undefined;
        reject(signal.reason);
      };
      if (skippable) player.wait = finish;
      signal.addEventListener('abort', abort, {once: true});
    });
  };
  player.nextInput = async () => {
    clock.advance(16);
    advanceSyntheticInput();
  };
  player.waitAudio = async () => 0;
  player.waitObjectMovie = async () => 0;
  player.playMovie = async () => 0;
  player.printMessage = async (text) => {
    player.display.append(text);
  };
  player.runSelbtn = async (cmd) => {
    const choices = (cmd?.args ?? []).filter((a) => typeof a === 'string' && a.length > 0);
    return choices.length > 0 ? 1 % choices.length : 0;
  };
  player.awaitDecision = async (group) => pickObject(group)?.button?.id ?? 0;

  if (mode === 'auto') player.autoEnabled = true;
  if (mode === 'ctrl') player.skip = true;
  if (mode === 'read') {
    player.readSkipEnabled = true;
    player.readFlags = new Map(
      (seededReadFlags ?? []).map(([scene, flags]) => [scene, new Set(flags)]),
    );
  }

  player.vm = new SiglusVm(
    game.pack,
    {
      command: async (cmd) => {
        cmds++;
        lastCommands.push(`${cmd.scene}:${cmd.line} ${cmd.path.join('.')}`);
        if (lastCommands.length > 30) lastCommands.shift();
        // Deterministic stop at a command boundary: the pump alone would
        // let microtask-driven skip runs overshoot the page budget.
        if (player.pages >= 20) abortLimit();
        if (cmd.path?.length === 1 && cmd.path[0] === 6 && ++dispCount >= 2) {
          dispCount = 0;
          advanceSyntheticInput();
        }
        if (cmds >= 60000) abortLimit();
        return origCommand(cmd);
      },
      property: (p, value) => origProperty(p, value),
      trace: () => {},
      resetStageForMenu: () => player.resetStageForMenu(),
      yieldDelay: () => 0,
      message: (tag) => {
        player.beginMessage();
        if (tag.tag === 'name') player.display.name(tag.value);
        else {
          // Real SiglusPlayer.run() message callback (player.ts): text-tag
          // read flags drive pageReadFlags + the unread read-skip gate.
          if (tag.readFlag !== undefined && tag.readFlag >= 0) {
            player.pageReadFlags.push({scene: tag.scene, flag: tag.readFlag});
            if (!player.skipUnread && !player.readFlags.get(tag.scene)?.has(tag.readFlag))
              player.readSkipEnabled = false;
          }
          return player.printMessage(tag.value);
        }
      },
    },
    player.controller.signal,
    {scene: menu?.split('"')[1] ?? '__sys_menu', entry: Number(menuEntry ?? 0)},
    parseSiglusFlagCounts(game.config),
  );

  let settled = false;
  let runtimeError = null;
  const run = player.vm.run(entryScene, 0).then(
    () => {
      settled = true;
    },
    (err) => {
      settled = true;
      if (
        err?.message !== 'SWEEP_LIMIT' &&
        player.controller.signal.reason?.message !== 'SWEEP_LIMIT' &&
        !(err?.name === 'AbortError' && player.controller.signal.aborted)
      )
        runtimeError =
          String(err?.stack ?? err) + '\nCAUSE: ' + String(err?.cause?.stack ?? err?.cause ?? '');
    },
  );
  clock.install();
  try {
    let frames = 0;
    let lastPages = 0;
    while (!settled) {
      frames++;
      if (frames > 400000) {
        runtimeError = 'drive frame budget exhausted';
        abortLimit();
        break;
      }
      if (player.pages !== lastPages) {
        lastPages = player.pages;
        pollTicks = 0;
      }
      if (player.pages >= 20) abortLimit();
      if ((mode === 'normal' || mode === 'read') && player.waitingForPage && frames % 2 === 0) {
        if (player.wait) player.wait(1);
        else player._skfdClick = true;
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    await run;
  } finally {
    clock.restore();
  }

  const readFlags = [...(player.readFlags?.entries() ?? [])]
    .map(([scene, flags]) => [scene, [...flags].sort((a, b) => a - b)])
    .sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return {
    runtimeError,
    cmds,
    vmFrames: (player.vm.frames ?? []).map((f) => ({scene: f.scene, line: f.line})),
    lastCommands,
    snapshot: {
      backlog: (player.backlog ?? []).map((e) => (e.text ?? []).map((t) => t.text ?? '').join('')),
      readFlags,
      pages: player.pages,
      bg: player.stageProperties.get('$bg_name.-1.0'),
      cast: [...(player.currentCast ?? [])],
      objects0: [...player.objects[0].values()]
        .filter((o) => o.visible !== false)
        .map((o) => o.name)
        .sort(),
      frameActions: [...player.frameActions.keys()].sort(),
      globals: [...player.vm.globals.entries()]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([k, v]) => [k, typeof v === 'number' ? v : String(v)]),
    },
  };
}

test(
  'real anemoi opening converges across normal/auto/read-skip/ctrl-skip',
  // The mutation runner sets SIGLUS_MUTATION_RUN=1 with a fixed per-mutant
  // budget for the whole fast suite; the mounted-game section (seconds of
  // pack parsing per run) is skipped there — the synthetic sections above
  // still kill every slice-09 mutant. Normal gates run this in full.
  {skip: !anemoiMounted || process.env.SIGLUS_MUTATION_RUN === '1'},
  async () => {
    const loaded = await loadHeadlessGame(anemoiDir);
    // Data-derived entry search (same order as the multi-game harness):
    // START_SCENE first (title flow), then pack-order story scenes. The
    // title poll loop never reaches a dialogue page headlessly, so the
    // opening prologue scene is the first candidate that pages.
    const start = loaded.game.config.get('START_SCENE')?.split('"')[1];
    const candidates = [
      ...new Set([
        ...(start ? [start] : []),
        ...loaded.game.pack.sceneNames.filter((name) => !name.startsWith('_')),
      ]),
    ].slice(0, 12);
    const runs = {};
    let entryScene;
    for (const candidate of candidates) {
      const attempt = await runAnemoiOpening(loaded, 'normal', undefined, candidate);
      const flagCount = attempt.snapshot.readFlags.reduce((n, [, flags]) => n + flags.length, 0);
      // Require recorded read flags so read-skip genuinely engages on the
      // seeded second run (flagless pages disable it at page entry).
      if (!attempt.runtimeError && attempt.snapshot.pages >= 20 && flagCount > 0) {
        runs.normal = attempt;
        entryScene = candidate;
        break;
      }
    }
    assert.ok(entryScene, 'no entry candidate reached 20 flagged dialogue pages');
    runs.auto = await runAnemoiOpening(loaded, 'auto', undefined, entryScene);
    runs.ctrl = await runAnemoiOpening(loaded, 'ctrl', undefined, entryScene);
    runs.read = await runAnemoiOpening(loaded, 'read', runs.normal.snapshot.readFlags, entryScene);
    for (const mode of ['auto', 'ctrl', 'read']) {
      assert.equal(runs[mode].runtimeError, null, `${mode}: ${String(runs[mode].runtimeError)}`);
      assert.deepEqual(
        runs[mode].snapshot.backlog,
        runs.normal.snapshot.backlog,
        `${mode} backlog`,
      );
      assert.deepEqual(
        runs[mode].snapshot.readFlags,
        runs.normal.snapshot.readFlags,
        `${mode} readFlags`,
      );
      assert.equal(runs[mode].snapshot.pages, runs.normal.snapshot.pages, `${mode} pages`);
      assert.equal(runs[mode].snapshot.bg, runs.normal.snapshot.bg, `${mode} bg`);
      assert.deepEqual(runs[mode].snapshot.cast, runs.normal.snapshot.cast, `${mode} cast`);
      assert.deepEqual(
        runs[mode].snapshot.objects0,
        runs.normal.snapshot.objects0,
        `${mode} objects`,
      );
      assert.deepEqual(
        runs[mode].snapshot.frameActions,
        runs.normal.snapshot.frameActions,
        `${mode} frameActions`,
      );
      assert.deepEqual(
        runs[mode].snapshot.globals,
        runs.normal.snapshot.globals,
        `${mode} globals`,
      );
    }
  },
);
