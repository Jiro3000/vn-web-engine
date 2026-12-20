import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {BlobSource} from '../dist/core/source.js';
import {SiglusScenePack} from '../dist/formats/siglus/scene-pack.js';
import {SiglusAudio, siglusVolumeGain} from '../dist/engines/siglus/audio.js';
import {
  startSiglusPcmEventRandom,
  startSiglusPcmEventSequence,
  stopSiglusPcmEvent,
} from '../dist/engines/siglus/audio-dispatch.js';
import {
  siglusMessageBackSaveInterval,
  siglusShouldCaptureHistoryPoint,
} from '../dist/engines/siglus/backlog-state.js';
import {
  siglusCloseObjectMovies,
  siglusEndObjectMovieLoop,
  siglusObjectMovieActive,
  siglusObjectMovieTime,
  siglusPauseObjectMovie,
  siglusReleaseUnusedObjectMovies,
  siglusResumeObjectMovie,
  siglusSeekObjectMovie,
  siglusSetObjectMovieAutoFree,
  siglusWaitObjectMovie,
  siglusWaitObjectMovieCommand,
} from '../dist/engines/siglus/object-media-commands.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {siglusOpenHistory} from '../dist/engines/siglus/player-bootstrap.js';
import {siglusCaptureSave, siglusRestoreSave} from '../dist/engines/siglus/save-restore.js';
import {siglusSyscomCommand} from '../dist/engines/siglus/syscom-commands.js';
import {resolveGameDataDir} from './helpers/siglus-headless-boot.mjs';

/**
 * Wave 3 Lane 5: audio/BGMFADE2 ducking, OMV/WMV object-movie lifecycle and
 * multi-title save/load/msg_back_load (SCENE BACK) hardening.
 *
 * Native anchors (anemoi SiglusEngine.exe 1.1.141.3):
 * - BGMFADE2 envelope/duck gates: script.start_bgm_fade forces duck1 only
 *   (0x682367..0x6823cc), duck2 (+0x150) follows audible voices; the MG
 *   release 0x6f28b0 zeroes live branch/fade state.
 * - PCMEVENT dispatcher 0x5652f0 / tick 0x607760 / play leaf 0x60f820:
 *   stop with wait_flag fades 100 ms, reset (0x607130) cancels the ticker
 *   without fading an unrelated SE.
 * - OMV resolver 0x61db90 ('<name>.omv' only) and wait leaf 0x6036e0;
 *   fullscreen mov.stop is 0x565100 case 1 -> 0x5daf30.
 * - Recorder interval counter [mgr+0x36c] load/store at 0x65a95f/0x65a96d
 *   gates MESSAGE_BACK_SAVE.INTERVAL; msg_back_load 0x66c750 snapshot
 *   identity early-out at 0x66c7e6 and load reinit 0x6321f0 -> 0x5bb740.
 */

const json = (value) => JSON.parse(JSON.stringify(value));
const flushMicrotasks = async (turns = 12) => {
  for (let i = 0; i < turns; i++) await Promise.resolve();
};

function installLocalStorage(t) {
  const store = new Map();
  const stub = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {value: stub, configurable: true});
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  return store;
}

function vorbisHeader(rate = 48000) {
  const ogg = new Uint8Array(44);
  ogg.set(new TextEncoder().encode('OggS'));
  ogg.set([1, 16], 26);
  new DataView(ogg.buffer).setUint32(40, rate, true);
  return ogg;
}

const source = (bytes) => new BlobSource(new Blob([bytes]));

function mockAudio(t, files = [], config = [], storage) {
  const document = new EventTarget();
  if (storage) document.defaultView = Object.assign(new EventTarget(), {localStorage: storage});
  let context;
  class Context extends EventTarget {
    currentTime = 10;
    destination = {};
    sampleRate = 48000;
    state = 'running';
    sources = [];
    gains = [];

    constructor() {
      super();
      context = this;
    }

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
      return this.createBuffer(1, magic === 'RIFF' ? 240000 : 480000, this.sampleRate);
    }

    createBufferSource() {
      const source = {
        onended: undefined,
        connect: (destination) => destination,
        disconnect() {},
        start(...args) {
          this.started = args;
        },
        stop(time = 0) {
          this.stopped = time;
        },
      };
      this.sources.push(source);
      return source;
    }

    createGain() {
      const events = [];
      const node = {
        connect() {},
        disconnect() {},
        events,
        gain: {
          value: 1,
          setValueAtTime: (...args) => events.push(['set', ...args]),
          linearRampToValueAtTime: (...args) => events.push(['ramp', ...args]),
          cancelScheduledValues: (time) => events.push(['cancel', time]),
          cancelAndHoldAtTime: (time) => events.push(['hold', time]),
        },
      };
      this.gains.push(node);
      return node;
    }

    async close() {}
  }
  for (const [name, value] of Object.entries({
    AudioContext: Context,
    document,
    location: {search: ''},
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {value, configurable: true});
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
  }
  const audio = new SiglusAudio(
    new Map(files),
    new Map(config),
    {ownerDocument: document, dataset: {}},
    'siglus-wave3-test',
  );
  t.after(() => audio.dispose());
  return {audio, context};
}

const BGM_CONFIG = [
  ['BGM.000', '"theme", "theme", 48000, 480000, 96000'],
  ['BGM.001', '"menu", "menu", 0, 480000, 0'],
  ['BGM.002', '"third", "third", 0, 480000, 0'],
];
const BGM_FILES = [
  ['bgm/theme.ogg', source(vorbisHeader())],
  ['bgm/menu.ogg', source(vorbisHeader())],
  ['bgm/third.ogg', source(vorbisHeader())],
];

/** Last scheduled gain target event on a mock GainNode. */
function lastGainTarget(gain, op = 'ramp') {
  const event = [...gain.events]
    .reverse()
    .find(([kind]) => kind === op || (op === 'any' && kind !== 'hold' && kind !== 'cancel'));
  return event?.[1];
}

/** Minimal complete plain receiver for captureSave/restoreSave. */
function makePlainState(configEntries = [], extra = {}) {
  const T0 = 10000;
  const calls = {
    audio: [],
    loadMessage: [],
    closeMessage: 0,
    restoreMessageTextColors: [],
    repPosition: [],
    setMessageSlide: [],
    penOffset: [],
    layerTuple: [],
    clearEdits: 0,
    restoreObjectMasks: 0,
    clearQuakes: 0,
    clearPreloadedMovie: 0,
    cast: [],
    renderObjects: 0,
    renderMessageObjects: 0,
    waitAtPage: 0,
    tracePage: 0,
    releaseSystemObjects: 0,
    sound: [],
    confirm: 0,
    moviesClose: 0,
  };
  const display = {
    presenterNow: () => T0,
    stage: {style: {cursor: ''}},
    saveMessage: () => ({
      index: 0,
      text: [{text: 'hello'}],
      textColors: [],
      position: [1, 2],
      slideTime: 0,
      penOffset: {x: 123, y: 456},
      layerTuple: {values: [3, 4, 5, 6], enabled: false},
    }),
    saveGans: () => [],
    saveMovieEffects: () => [],
    saveRectangleEffects: () => [],
    saveObjectMasks: () => [],
    sceneCovered: false,
    clearPreloadedMovie() {
      calls.clearPreloadedMovie++;
    },
    clearEdits() {
      calls.clearEdits++;
    },
    syncObjectButtonGroups() {},
    setScenePaused() {},
    setMessageDisplayed() {},
    clearQuakes() {
      calls.clearQuakes++;
    },
    endEffect() {},
    clearMessageFilterFiles() {},
    setMessageFilterFile: async () => {},
    clearMessageFrameFiles() {},
    setMessageFrameFile: async () => {},
    offsetMessageButton() {},
    restoreObjectMasks: async () => {
      calls.restoreObjectMasks++;
    },
    setObjectMaskEvent() {},
    finishWipe() {},
    setBackground: async () => {},
    show: async () => {},
    loadStageEffects: async () => {},
    restoreQuakes() {},
    loadMessage: async (message) => {
      calls.loadMessage.push(message);
    },
    showMessageFaces: async () => {},
    closeMessage() {
      calls.closeMessage++;
    },
    restoreMessageTextColors(colors) {
      calls.restoreMessageTextColors.push(colors);
    },
    repPosition(x, y) {
      calls.repPosition.push([x, y]);
    },
    setMessageSlide(time) {
      calls.setMessageSlide.push(time);
    },
    setMwndPenOffset(x, y) {
      calls.penOffset.push([x, y]);
    },
    setMwndLayerTuple(values) {
      calls.layerTuple.push(['set', [...values]]);
    },
    clearMwndLayerTupleFlag() {
      calls.layerTuple.push(['clear']);
    },
    setScenePausedState() {},
  };
  const audio = {
    resetPlayback() {
      calls.audio.push(['resetPlayback']);
    },
    setScriptBgmFade(active) {
      calls.audio.push(['setScriptBgmFade', active]);
    },
    restoreBgm: async (music, level) => {
      calls.audio.push(['restoreBgm', music, level]);
    },
    setChannelLevel(channel, level, fade) {
      calls.audio.push(['setChannelLevel', channel, level, fade]);
    },
    restorePcm: async (checkpoint) => {
      calls.audio.push(['restorePcm', checkpoint]);
    },
    bgmCheckpoint: () => ({name: 'theme', loop: true}),
    pcmCheckpoint: () => [],
    channelLevel: () => 255,
    pcm: async (...args) => {
      calls.audio.push(['pcm', ...args]);
    },
    effect: async (...args) => {
      calls.audio.push(['effect', ...args]);
    },
    effectDurationMs: async () => 0,
    stop: (...args) => {
      calls.audio.push(['stop', ...args]);
    },
    effectStart() {},
    voiceStart() {},
    setVoiceDuck() {},
  };
  const state = {
    game: {
      config: new Map(configEntries),
      saveKey: 'siglus-wave3-plain',
      appendDir: undefined,
      appendName: undefined,
      files: new Map(),
      pack: {propertyNames: [], sceneNames: ['main'], commandNames: []},
    },
    root: {dataset: {background: 'bg1'}},
    controller: new AbortController(),
    audio,
    vm: {
      checkpoint: (result = 0) => ({
        frames: [{scene: 'main', line: 1, pc: result}],
        globals: [],
        ints: [],
        system: [],
      }),
      callScene: async () => {},
      returnFromHostScene() {},
    },
    display,
    stageProperties: new Map(),
    objects: [new Map(), new Map()],
    noSaveObjectIds: new Set(),
    worldsByPage: new Map(),
    btnSelItemsByPage: new Map(),
    messageFaces: new Map(),
    messageObjects: new Map(),
    messageOpenAnimations: new Map(),
    messageCloseAnimations: new Map(),
    messageButtonOffsets: new Map(),
    currentCast: [],
    currentCastCostumes: [],
    stageEffects: new Map(),
    maskEvents: new Map(),
    excallFlags: new Map(),
    excallFlagSize: undefined,
    pcmEvents: new Map(),
    namaeValues: new Map(),
    namaeIds: new Map(),
    messageFilterFiles: new Map(),
    messageFrameFiles: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    messagePointerAction: undefined,
    messagePointerChanged: false,
    selectionSaves: [],
    stagedSelectionSave: undefined,
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
    decisions: new Map(),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    groupProps: new Map(),
    pendingButtonCalls: [],
    sceneCounters: new Map(),
    backlog: [],
    historyNext: false,
    historyPoints: new WeakMap(),
    msgbackCurrentPoint: undefined,
    pageVoices: [],
    pageReadFlags: [],
    readFlags: new Map(),
    readFlagsDirty: false,
    readFlagsTimer: undefined,
    pageAlreadyRead: false,
    pageCharacters: 0,
    revealWholePage: false,
    messageObjectsDirty: false,
    objectsDirty: false,
    objectMoves: undefined,
    pendingText: true,
    pendingLoadSound: false,
    pendingLoadWipe: false,
    pendingWipe: undefined,
    wipeKeyWaitMode: -1,
    systemCallDepth: 0,
    tickingFrameActions: false,
    timeStopped: false,
    userMessageHidden: false,
    messageHidden: false,
    speed: -1,
    pages: 0,
    saveTitle: '',
    savePoint: undefined,
    systemMenuEnabled: true,
    messageButtonsEnabled: true,
    disabledMessageButtons: new Set(),
    skip: false,
    skipAllowed: true,
    skipUnreadOverride: undefined,
    readSkipEnabled: false,
    autoSkipEnabled: false,
    autoEnabled: false,
    joypadModeOverride: -1,
    backButtonGroups: new Map(),
    lastKoeNo: -1,
    lastKoeChar: -1,
    quakeStopped: false,
    systemSkipDisabled: false,
    cgTableDisabled: false,
    scriptKoeDontStopOn: false,
    scriptKoeDontStopOff: false,
    scriptBgmFade: false,
    scriptMsgBackDispOff: false,
    scriptFlag96: false,
    scriptFlag10: false,
    scriptFlag30: false,
    scriptFlag68: false,
    scriptFlag69: false,
    scriptFlag70: false,
    scriptMouseCursorHideOnoff: -1,
    scriptMouseCursorHideTime: -1,
    scriptMouseCursorForceHidden: false,
    mouseCursorNo: 0,
    scriptFont: undefined,
    scriptMessageAnimationsDisabled: false,
    scriptMsgBackDisabled: false,
    scriptHistoryRecordingDisabled: false,
    scriptAutoSavePointDisabled: false,
    shortcutDisabled: false,
    scriptHideMwndDisabled: false,
    mwndBtnTouchEnabled: true,
    endMsgByKeyDisabled: false,
    scriptMessageNowait: false,
    syscomMenus: undefined,
    localExtraSwitches: new Map(),
    localExtraSwitchEnable: new Map(),
    localExtraSwitchExist: new Map(),
    localExtraModeValues: new Map(),
    localExtraModeEnable: new Map(),
    localExtraModeExist: new Map(),
    skipTriggerArmed: false,
    skipTriggerFired: false,
    msgAsyncMode: false,
    msgAsyncModeOnce: false,
    msgAsyncMode377: false,
    scriptAutoMode: false,
    scriptAutoModeMojiWait: -1,
    scriptAutoModeMinWait: -1,
    scriptMwndOpenAnimeForce: false,
    keyWaitDisabled: false,
    messageBackSaveCounter: undefined,
    historyOpen: false,
    replayGeneration: 0,
    voiceAutoWaitBypassWindow: undefined,
    source: {dataset: {}},
    message: {text: '', name: ''},
    // Player helper delegates honored by plain receivers.
    releaseSystemObjects: async () => {
      calls.releaseSystemObjects++;
    },
    applyScreenEffects() {},
    invalidateMainObjects() {},
    tracePage() {
      calls.tracePage++;
    },
    waitAtPage: async () => {
      calls.waitAtPage++;
    },
    renderObjects: async () => {
      calls.renderObjects++;
    },
    renderMessageObjects: async () => {
      calls.renderMessageObjects++;
    },
    restoreCastCostumes: async () => {},
    applyMessageFont() {},
    spriteCostume: async () => undefined,
    cast: async (names, fade, costumes) => {
      calls.cast.push([names, fade, costumes]);
      state.currentCast = [...names];
      state.currentCastCostumes = [...(costumes ?? [])];
    },
    playSystemSound: async (id) => {
      calls.sound.push(id);
    },
    ...extra,
  };
  Object.assign(display, extra.display ?? {});
  Object.assign(state, extra);
  return {state, calls};
}

function makeFakeMovie(overrides = {}) {
  const calls = [];
  const movie = {
    playing: false,
    active: true,
    duration: 1000,
    rawTime: 0,
    paused: false,
    closed: false,
    calls,
    play() {
      calls.push(['play']);
      movie.playing = true;
      movie.paused = false;
    },
    pause() {
      calls.push(['pause']);
      movie.playing = false;
      movie.paused = true;
    },
    seek(time) {
      calls.push(['seek', time]);
      movie.rawTime = time;
    },
    endLoop() {
      calls.push(['endLoop']);
    },
    close() {
      calls.push(['close']);
      movie.closed = true;
    },
    ...overrides,
  };
  return movie;
}

// ---------------------------------------------------------------------------
// Audio: BGMFADE2 ducking, fades, rapid cues and PCMEVENT timer lifecycle
// ---------------------------------------------------------------------------

test('wave3: BGMFADE2 ducking enters, exits on voice end/page clear/script fade and releases duck2 independently', async (t) => {
  const {audio, context} = mockAudio(t, BGM_FILES, [
    ...BGM_CONFIG,
    ['BGMFADE2.IN_START_TIME', '0'],
    ['BGMFADE2.IN_TIME_LEN', '500'],
    ['BGMFADE2.OUT_START_TIME', '0'],
    ['BGMFADE2.OUT_TIME_LEN', '500'],
    ['BGMFADE2.VOLUME', '64'],
  ]);
  audio.effectBuffer = async () => context.createBuffer(1, 48000, 48000);
  audio.voiceBuffer = async () => context.createBuffer(1, 48000, 48000);
  audio.setVoiceDuck(128);
  context.currentTime = 10;
  await audio.bgm('theme');
  const bgmGain = context.gains[0];
  await audio.pcm(1, {resource: 'ambience', loop: true, bgmFadeTarget: true});
  const pcmGain = context.gains[1];
  const full = siglusVolumeGain(1);
  const duck1 = siglusVolumeGain(128 / 255);
  const duck2 = siglusVolumeGain(64 / 255);
  assert.equal(lastGainTarget(bgmGain, 'set'), full, 'BGM starts at full level');

  // Voice enters -> duck1 (BGM/applyAllVolume) and duck2 (BGMFADE2 target) ramp.
  await audio.voice(1);
  assert.equal(audio.isVoiceDucking(), true);
  assert.equal(audio.playbackVolume('bgm', 'BGM'), duck1);
  assert.ok(Math.abs(lastGainTarget(bgmGain, 'ramp') - duck1) < 1e-9, 'BGM ramps to duck1');
  assert.ok(
    Math.abs(lastGainTarget(pcmGain, 'ramp') - duck2) < 1e-9,
    'duck2 target uses BGMFADE2.VOLUME',
  );

  // Voice ends naturally -> both duck stages restore (never stuck ducked).
  const voiceSource = context.sources.at(-1);
  assert.equal(typeof voiceSource.onended, 'function');
  voiceSource.onended();
  assert.equal(audio.isVoiceDucking(), false);
  assert.equal(audio.playbackVolume('bgm', 'BGM'), full);
  assert.ok(Math.abs(lastGainTarget(bgmGain, 'ramp') - full) < 1e-9, 'BGM restores on voice end');
  assert.ok(
    Math.abs(lastGainTarget(pcmGain, 'ramp') - full) < 1e-9,
    'duck2 target restores on voice end',
  );

  // Page clear stops the voice (100 ms fade) -> the BGM gain is released too.
  await audio.voice(2);
  assert.equal(audio.playbackVolume('bgm', 'BGM'), duck1);
  audio.stop('voice', 100);
  assert.equal(audio.isVoiceDucking(), false);
  assert.equal(audio.playbackVolume('bgm', 'BGM'), full);
  assert.ok(Math.abs(lastGainTarget(bgmGain, 'ramp') - full) < 1e-9, 'BGM restores on page clear');

  // Script fade forces duck1 only; duck2 must release even while script fade stays on.
  audio.setScriptBgmFade(true);
  assert.equal(audio.playbackVolume('bgm', 'BGM'), duck1, 'script fade ducks BGM');
  assert.equal(audio.playbackVolume('pcm1', 'PCM'), siglusVolumeGain(1));
  await audio.voice(3);
  assert.ok(Math.abs(lastGainTarget(pcmGain, 'ramp') - duck2) < 1e-9);
  context.sources.at(-1).onended();
  assert.equal(audio.isVoiceDucking(), true, 'script fade keeps duck1 active');
  assert.equal(audio.playbackVolume('bgm', 'BGM'), duck1);
  assert.equal(audio.playbackVolume('pcm1', 'PCM'), full, 'duck2 released after voice end');
  assert.ok(
    Math.abs(lastGainTarget(pcmGain, 'any') - full) < 1e-9,
    'BGMFADE2 target restores even while scriptBgmFade remains set',
  );
  // Return-to-menu / end_bgm_fade clears the script flag and restores BGM.
  audio.setScriptBgmFade(false);
  assert.equal(audio.isVoiceDucking(), false);
  assert.equal(audio.playbackVolume('bgm', 'BGM'), full);
  assert.ok(Math.abs(lastGainTarget(bgmGain, 'ramp') - full) < 1e-9, 'BGM never stays ducked');
});

test('wave3: rapid BGM skip/fade transitions keep the newest cue, preserve crossfade and leave no orphan state', async (t) => {
  const {audio, context} = mockAudio(t, BGM_FILES, BGM_CONFIG);
  await audio.bgm('theme');
  // Crossfade: the old source fades over the requested 5s, not at time 0.
  context.currentTime = 11;
  await audio.bgm('menu', true, 0, 5000);
  const themeSource = context.sources[0];
  const menuSource = context.sources[1];
  assert.equal(audio.bgmName(), 'menu');
  assert.equal(audio.channelState('bgm'), 1);
  assert.equal(themeSource.stopped, 16, 'crossfade old branch stops after 5000ms, not immediately');
  assert.deepEqual(menuSource.started, [11, 0]);
  themeSource.onended();
  assert.equal(audio.fading.get('bgm')?.size ?? 0, 0, 'finished crossfade source removed');

  // Skip mode fires two looping cues back-to-back; only the newest is started.
  audio.resetPlayback();
  context.currentTime = 20;
  const before = context.sources.length;
  audio.bgmStart('theme', true, 1000, 0);
  audio.bgmStart('menu', true, 0, 0);
  await flushMicrotasks();
  assert.equal(context.sources.length, before + 1, 'only the newest cue opens a source');
  assert.equal(context.sources.at(-1).started[0], 20);
  assert.equal(audio.bgmName(), 'menu');
  assert.equal(audio.playing.get('bgm')?.bgm?.name, 'menu');
  assert.equal(audio.fadeEnds.has('bgm'), false, 'no orphan stop fade from the skipped cue');
  const menuGain = context.gains.at(-1);
  assert.equal(
    lastGainTarget(menuGain, 'any'),
    siglusVolumeGain(1),
    'final BGM level is the newest cue full volume (no stuck 1s fade-in)',
  );

  // Stop fade interrupted by a new cue cancels the old fade immediately.
  context.currentTime = 30;
  await audio.bgm('theme');
  const fadingTheme = context.sources.at(-1);
  context.currentTime = 31;
  audio.stop('bgm', 5000);
  assert.equal(audio.channelState('bgm'), 2);
  await audio.bgm('third');
  assert.equal(fadingTheme.stopped, 31, 'superseded stop-fade source stops at the new cue');
  assert.equal(audio.bgmName(), 'third');
  assert.equal(audio.channelState('bgm'), 1);
  assert.equal(audio.fadeEnds.has('bgm'), false);
  assert.equal(audio.fadeRemaining('bgm'), 0);

  // Rapid pause -> delayed resume -> immediate resume: the delayed keyboard
  // countdown is replaced and no phantom second start remains pending.
  context.currentTime = 40;
  await audio.bgm('theme');
  context.currentTime = 41;
  audio.pauseBgm(0);
  audio.resumeBgm(100, 5000);
  assert.equal(audio.bgmCheckpoint().pendingResume, true);
  audio.resumeBgm(0, 0);
  assert.equal(audio.bgmCheckpoint().pendingResume, undefined);
  assert.equal(audio.playing.get('bgm')?.bgm?.name, 'theme');
  assert.equal(audio.channelState('bgm'), 1);
});

test('wave3: PCMEVENT stop/abort/restore cancels pending timers and restarts saved loops/randoms', async (t) => {
  const plays = [];
  const stops = [];
  const makeEventState = () => ({
    audio: {
      pcm: async (channel, source) => plays.push(['pcm', channel, source.resource]),
      effect: async (channel, file) => plays.push(['effect', channel, file]),
      effectDurationMs: async () => 0,
      stop: (channel, fade) => stops.push([channel, fade]),
    },
    game: {config: new Map(), saveKey: 'wave3-pcmevent'},
    controller: new AbortController(),
    pcmEvents: new Map(),
    delay: async () => 0,
  });

  // Track the timer handle that the dispatcher cancels on explicit stop.
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  let scheduled = 0;
  const cleared = [];
  globalThis.setTimeout = (fn, ms, ...args) => {
    scheduled++;
    return originalSetTimeout(fn, ms, ...args);
  };
  globalThis.clearTimeout = (id) => {
    cleared.push(id);
    return originalClearTimeout(id);
  };
  t.after(() => {
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  });

  const state = makeEventState();
  startSiglusPcmEventSequence(
    state,
    1,
    2,
    [
      {file: 'rain', minTime: 60000, maxTime: 60000},
      {file: 'wind', minTime: 60000, maxTime: 60000},
    ],
    {volumeType: 2},
    true,
  );
  await new Promise(setImmediate);
  assert.deepEqual(plays, [['pcm', 2, 'rain']]);
  assert.equal(scheduled, 1);
  stopSiglusPcmEvent(state, 1, true);
  assert.deepEqual(stops, [['pcm2', 100]], 'explicit stop fades 100ms');
  assert.equal(cleared.length, 1, 'explicit stop clears the pending event timer');
  assert.equal(state.pcmEvents.has(1), false);
  await new Promise(setImmediate);
  assert.equal(plays.length, 1, 'stopped sequence never fires again');

  // Disposal abort clears the pending timer even before cancel() is called.
  const abortState = makeEventState();
  startSiglusPcmEventRandom(
    abortState,
    0,
    3,
    [{file: 'owl', minTime: 60000, maxTime: 60000, probability: 1}],
    {},
  );
  await new Promise(setImmediate);
  assert.deepEqual(plays.at(-1), ['pcm', 3, 'owl']);
  assert.equal(scheduled, 2);
  abortState.controller.abort();
  assert.equal(cleared.length, 2, 'abort signal clears the pending event timer');
  await new Promise(setImmediate);
  assert.equal(plays.length, 2, 'aborted random event never fires again');
  for (const active of abortState.pcmEvents.values()) active.cancel(false);
  abortState.pcmEvents.clear();

  // restoreSave cancels old event records silently and restarts saved configs
  // through the audio-dispatch leaves when a plain receiver has no helper.
  const {state: capture} = makePlainState([['MESSAGE_BACK_SAVE.CNT', '10']]);
  const entries = [{file: 'rain', minTime: 5, maxTime: 5, probability: 1}];
  capture.pcmEvents = new Map([
    [
      1,
      {
        cancel() {},
        config: {mode: 'loop', pcmchNo: 2, entries, options: {volumeType: 3}},
      },
    ],
    [
      2,
      {
        cancel() {},
        config: {mode: 'oneshot', pcmchNo: 1, entries, options: {bgmFadeSource: true}},
      },
    ],
    [
      3,
      {
        cancel() {},
        config: {mode: 'random', pcmchNo: 4, entries, options: {addClipDuration: true}},
      },
    ],
  ]);
  const blob = json(siglusCaptureSave(capture, false, false));
  const {state: restored, calls} = makePlainState([['MESSAGE_BACK_SAVE.CNT', '10']]);
  const oldCancel = [];
  restored.pcmEvents = new Map([
    [
      9,
      {
        cancel: (stopSound) => oldCancel.push(stopSound),
        config: {mode: 'loop', pcmchNo: 9, entries: [], options: {}},
      },
    ],
  ]);
  await siglusRestoreSave(restored, blob);
  assert.deepEqual(oldCancel, [false], 'load reset cancels old event timers without fading');
  assert.deepEqual(
    [...restored.pcmEvents].map(([slot, ev]) => [slot, ev.config.mode, ev.config.pcmchNo]),
    [
      [1, 'loop', 2],
      [2, 'oneshot', 1],
      [3, 'random', 4],
    ],
  );
  await new Promise(setImmediate);
  const pcmCalls = calls.audio.filter(([op]) => op === 'pcm');
  assert.deepEqual(
    pcmCalls.map(([, channel, source]) => [channel, source.resource]),
    [
      [2, 'rain'],
      [1, 'rain'],
      [4, 'rain'],
    ],
    'restored loop, oneshot and random events restart cleanly',
  );
  for (const active of restored.pcmEvents.values()) active.cancel(false);
  restored.pcmEvents.clear();
});

// ---------------------------------------------------------------------------
// Object movie lifecycle
// ---------------------------------------------------------------------------

test('wave3: object movie wait/loop/autoFree/skip-abort/corrupt-decoder/release lifecycle', async () => {
  const dirtyPaths = [];
  const page = new Map();
  const live = makeFakeMovie({playing: true, rawTime: 100});
  const timed = makeFakeMovie({playing: true, rawTime: 0});
  page.set(1, {
    ...emptyDrawObject(),
    type: 9,
    name: 'loop.omv',
    movie: live,
    movieMeta: {loop: true, autoFree: false, readyOnly: false},
  });
  page.set(2, {
    ...emptyDrawObject(),
    type: 9,
    name: 'clip.omv',
    movie: timed,
    movieMeta: {loop: false, autoFree: true, readyOnly: false},
  });
  const state = {
    game: {config: new Map()},
    display: {buttonState: () => -1, numberGraphic: async () => undefined},
    objects: [page, new Map()],
    objectMovies: new Set([live, timed]),
    activeGroups: new Set(),
    decisions: new Map(),
    mwndBtnTouchEnabled: true,
    renderObjects: async () => {},
    delay: async (ms, skippable) => {
      assert.equal(ms, 16);
      return skippable ? 1 : 0;
    },
    markObjectsDirty: (path) => dirtyPaths.push(path),
  };

  // Skippable wait pauses the movie and returns 1 (wait_key/skip path).
  const skipMovie = makeFakeMovie({playing: true});
  assert.equal(await siglusWaitObjectMovie(state, skipMovie, true), 1);
  assert.deepEqual(skipMovie.calls, [['pause']], 'skipped wait pauses playback');

  // Non-skippable wait keeps polling until playback reports ended.
  let ticks = 0;
  const endMovie = makeFakeMovie({playing: true});
  endMovie.playing = true;
  Object.defineProperty(endMovie, 'playing', {
    configurable: true,
    get() {
      ticks++;
      return ticks < 3;
    },
  });
  const pollState = {...state, delay: async () => 0};
  assert.equal(await siglusWaitObjectMovie(pollState, endMovie, false), 0);
  assert.equal(ticks, 3);

  // Disposal abort resolves a waiting command without hanging or touching pause.
  const abortController = new AbortController();
  abortController.abort();
  const abortMovie = makeFakeMovie({playing: true});
  const aborted = await siglusWaitObjectMovie(
    {...state, controller: {signal: abortController.signal}, delay: async () => 0},
    abortMovie,
    false,
  );
  assert.equal(aborted, 0);
  assert.deepEqual(abortMovie.calls, []);

  // Corrupt/missing decoder getters/methods never reject or wedge the VM.
  const corruptMovie = {
    duration: 1000,
    rawTime: 50,
    get playing() {
      throw new Error('corrupt OMV');
    },
    get active() {
      throw new Error('corrupt OMV');
    },
    pause() {
      throw new Error('corrupt OMV');
    },
    play() {
      throw new Error('corrupt OMV');
    },
    seek() {
      throw new Error('corrupt OMV');
    },
    endLoop() {
      throw new Error('corrupt OMV');
    },
    close() {
      throw new Error('corrupt OMV');
    },
  };
  const corruptObject = {
    ...emptyDrawObject(),
    type: 9,
    movie: corruptMovie,
    movieMeta: {loop: true},
  };
  assert.equal(await siglusWaitObjectMovie(state, corruptMovie, false), 0);
  assert.equal(siglusObjectMovieActive(corruptObject), 0);
  assert.equal(siglusObjectMovieTime(corruptObject), 50);
  assert.doesNotThrow(() => siglusPauseObjectMovie(corruptObject));
  assert.doesNotThrow(() => siglusResumeObjectMovie(corruptObject));
  assert.doesNotThrow(() => siglusSeekObjectMovie(corruptObject, [10]));
  assert.doesNotThrow(() => siglusEndObjectMovieLoop(corruptObject));
  assert.equal(corruptObject.movieMeta.loop, false);

  // Wait command with autoFree drops the slot, marks dirty and closes only the
  // now-unreferenced decoder; a looping object keeps its live playback.
  timed.playing = false;
  assert.equal(
    await siglusWaitObjectMovieCommand(state, page.get(2), page, 2, [37, 2, -1, 2, 128], false),
    0,
  );
  assert.equal(page.has(2), false, 'autoFree drops completed clip slot');
  assert.deepEqual(dirtyPaths, [[37, 2, -1, 2, 128]]);
  assert.equal(timed.closed, true);
  assert.equal(state.objectMovies.has(timed), false);
  assert.equal(page.has(1), true, 'looping movie object remains mounted');
  assert.equal(live.closed, false, 'referenced looping movie is retained');
  assert.equal(siglusObjectMovieActive({movie: live}), 1);

  // Releasing stale handles tolerates close() failures and clears the live set.
  const stale = makeFakeMovie();
  state.objectMovies.add(stale);
  assert.doesNotThrow(() => siglusReleaseUnusedObjectMovies(state));
  assert.equal(stale.closed, true);
  assert.equal(state.objectMovies.has(stale), false);
  assert.equal(state.objectMovies.has(live), true);
  assert.doesNotThrow(() => siglusCloseObjectMovies(state));
  assert.equal(state.objectMovies.size, 0);
  assert.equal(live.closed, true, 'close-all releases even referenced playbacks');
  assert.equal(siglusSetObjectMovieAutoFree(emptyDrawObject(), [1]) === undefined, true);
});

// ---------------------------------------------------------------------------
// Save/load: full JSON round-trip, stale cleanup and SCENE BACK jumps
// ---------------------------------------------------------------------------

test('wave3: JSON save -> restore keeps counter, pcmevent, BGM/fade/koe flags, object movie state and cleans stale media', async () => {
  const {state: src, calls: srcCalls} = makePlainState([
    ['MESSAGE_BACK_SAVE.CNT', '50'],
    ['MESSAGE_BACK_SAVE.INTERVAL', '3'],
  ]);
  src.messageBackSaveCounter = 5;
  src.scriptMsgBackDisabled = true;
  src.scriptHistoryRecordingDisabled = true;
  src.scriptAutoSavePointDisabled = true;
  src.scriptKoeDontStopOn = true;
  src.scriptKoeDontStopOff = true;
  src.scriptBgmFade = true;
  src.lastKoeNo = 77;
  src.lastKoeChar = 4;
  const movie = makeFakeMovie({rawTime: 820, playing: true});
  src.objects[0].set(1, {
    ...emptyDrawObject(),
    type: 9,
    name: 'clip',
    visible: true,
    movie,
    movieMeta: {loop: true, autoFree: true, readyOnly: false, realTime: true},
  });
  assert.equal(src.audio.bgmCheckpoint().name, 'theme');
  const blob = json(siglusCaptureSave(src, false, false));

  assert.equal(blob.messageBackSaveCounter, 5);
  assert.equal(blob.controls.messageBackSaveCounter, 5);
  assert.deepEqual(blob.pcmEvents ?? [], []);
  assert.equal(blob.controls.scriptKoeDontStopOn, true);
  assert.equal(blob.controls.scriptKoeDontStopOff, true);
  assert.equal(blob.controls.scriptBgmFade, true);
  assert.equal(blob.controls.scriptMsgBackDisabled, true);
  assert.equal(blob.controls.scriptHistoryRecordingDisabled, true);
  assert.equal(blob.controls.scriptAutoSavePointDisabled, true);
  assert.equal(blob.controls.lastKoeNo, 77);
  assert.equal(blob.controls.lastKoeChar, 4);
  assert.deepEqual(blob.message.penOffset, {x: 123, y: 456});
  assert.deepEqual(blob.message.layerTuple, {values: [3, 4, 5, 6], enabled: false});
  const savedMovieObject = blob.stageObjects[0][0][1];
  assert.deepEqual(savedMovieObject.movieMeta, {
    loop: true,
    autoFree: true,
    readyOnly: false,
    realTime: true,
  });
  assert.deepEqual(savedMovieObject.moviePlayback, {rawTime: 820, playing: true});

  // Put event configs through the same JSON capture/restore path.
  const eventBlob = json(
    siglusCaptureSave(
      (() => {
        const {state} = makePlainState([['MESSAGE_BACK_SAVE.CNT', '50']]);
        state.pcmEvents = new Map([
          [
            2,
            {
              cancel() {},
              config: {
                mode: 'loop',
                pcmchNo: 3,
                entries: [{file: 'rain', minTime: 100, maxTime: 200, probability: 1}],
                options: {volumeType: 1, bgmFadeTarget: true},
              },
            },
          ],
          [
            4,
            {
              cancel() {},
              config: {
                mode: 'random',
                pcmchNo: -1,
                entries: [{file: 'chime', minTime: 10, maxTime: 30, probability: 2}],
                options: {character: 7},
              },
            },
          ],
        ]);
        return state;
      })(),
      false,
      false,
    ),
  );
  assert.equal(eventBlob.pcmEvents.length, 2);

  const {state: dst, calls} = makePlainState([
    ['MESSAGE_BACK_SAVE.CNT', '50'],
    ['MESSAGE_BACK_SAVE.INTERVAL', '3'],
  ]);
  dst.messageBackSaveCounter = 99;
  dst.deserializeDrawObject = async (saved) => {
    const restoredMovie = makeFakeMovie({
      rawTime: saved.moviePlayback?.rawTime ?? 0,
      playing: saved.moviePlayback?.playing ?? false,
    });
    return {
      ...emptyDrawObject(),
      type: saved.type,
      name: saved.name,
      movieMeta: saved.movieMeta && {...saved.movieMeta},
      moviePlayback: saved.moviePlayback && {...saved.moviePlayback},
      movie: restoredMovie,
    };
  };
  const staleMovie = makeFakeMovie();
  dst.objectMovies = new Set([staleMovie]);
  dst.objects[0].set(1, {...emptyDrawObject(), type: 9, movie: staleMovie});
  dst.movies = {
    close() {
      calls.moviesClose++;
    },
  };
  dst.root.dataset.movie = 'old.wmv';
  const oldEventCancel = [];
  dst.pcmEvents = new Map([
    [
      8,
      {
        cancel: (stopSound) => oldEventCancel.push(stopSound),
        config: {mode: 'loop', pcmchNo: 8, entries: [], options: {}},
      },
    ],
  ]);
  await siglusRestoreSave(dst, blob);
  assert.equal(staleMovie.closed, true, 'stale object movie decoder closed on load');
  assert.equal(dst.objectMovies.size, 0, 'stale object movie set cleared on load');
  assert.equal(calls.clearPreloadedMovie, 1);
  assert.equal(calls.moviesClose, 1, 'fullscreen movie player closed on load');
  assert.equal(dst.root.dataset.movie, undefined);
  assert.equal(dst.messageBackSaveCounter, 5, 'recorder counter survives JSON roundtrip');
  assert.equal(dst.scriptMsgBackDisabled, true);
  assert.equal(dst.scriptHistoryRecordingDisabled, true);
  assert.equal(dst.scriptAutoSavePointDisabled, true);
  assert.equal(dst.scriptKoeDontStopOn, true);
  assert.equal(dst.scriptKoeDontStopOff, true);
  assert.equal(dst.scriptBgmFade, true);
  assert.equal(dst.lastKoeNo, 77);
  assert.equal(dst.lastKoeChar, 4);
  const restoredObject = dst.objects[0].get(1);
  assert.deepEqual(restoredObject.movieMeta, savedMovieObject.movieMeta);
  assert.deepEqual(restoredObject.moviePlayback, savedMovieObject.moviePlayback);
  assert.equal(restoredObject.movie.rawTime, 820);
  assert.equal(restoredObject.movie.playing, true);
  // Non-waiting restore applies the saved MWND pen/layer context.
  assert.deepEqual(calls.penOffset, [[123, 456]]);
  assert.deepEqual(calls.layerTuple, [['set', [3, 4, 5, 6]], ['clear']]);
  // resetPlayback clears the audio script fade; restore re-applies it in order.
  const scriptFadeIndex = calls.audio.findIndex(([op]) => op === 'setScriptBgmFade');
  const resetIndex = calls.audio.findIndex(([op]) => op === 'resetPlayback');
  assert.ok(
    scriptFadeIndex > resetIndex,
    'scriptBgmFade re-applied after resetPlayback (0x6f28b0)',
  );
  assert.deepEqual(calls.audio[scriptFadeIndex], ['setScriptBgmFade', true]);
  assert.ok(
    calls.audio.some(([op, music]) => op === 'restoreBgm' && music.name === 'theme'),
    'BGM checkpoint restored',
  );

  // Counter phase continues at the saved INTERVAL remainder.
  const interval = siglusMessageBackSaveInterval(dst.game.config);
  assert.equal(interval, 3);
  assert.equal(
    siglusShouldCaptureHistoryPoint(dst, dst.game.config),
    5 % 3 === 0,
    'next capture uses restored counter phase',
  );
  assert.equal(dst.messageBackSaveCounter, 6);

  // Restore event configs on a second receiver: old timers cancel silently,
  // saved configurations restart through the audio-dispatch leaves.
  const {state: evDst, calls: evCalls} = makePlainState([['MESSAGE_BACK_SAVE.CNT', '50']]);
  const cancelled = [];
  evDst.pcmEvents = new Map([
    [
      9,
      {
        cancel: (stopSound) => cancelled.push(stopSound),
        config: {mode: 'oneshot', pcmchNo: 9, entries: [], options: {}},
      },
    ],
  ]);
  evDst.audioStop = null;
  await siglusRestoreSave(evDst, eventBlob);
  try {
    assert.deepEqual(cancelled, [false], 'restore cancels old event timers silently');
    assert.equal(evDst.pcmEvents.size, 2);
    await new Promise(setImmediate);
    assert.deepEqual(
      evCalls.audio
        .filter(([op]) => op === 'pcm' || op === 'effect')
        .map(([op, channel, source]) => [
          op,
          channel,
          typeof source === 'string' ? source : source.resource,
        ]),
      [
        ['pcm', 3, 'rain'],
        ['effect', 'se', 'chime'],
      ],
    );
  } finally {
    for (const active of evDst.pcmEvents.values()) active.cancel(false);
    evDst.pcmEvents.clear();
  }
  assert.equal(srcCalls.closeMessage, 0, 'capture did not mutate the source receiver');
});

test('wave3: restored scriptBgmFade ducks BGM without staying stuck after end_bgm_fade/return_to_menu', async (t) => {
  const config = [
    ...BGM_CONFIG,
    ['BGMFADE2.IN_START_TIME', '0'],
    ['BGMFADE2.IN_TIME_LEN', '0'],
    ['BGMFADE2.OUT_START_TIME', '0'],
    ['BGMFADE2.OUT_TIME_LEN', '0'],
  ];
  const first = mockAudio(t, BGM_FILES, config);
  first.audio.setVoiceDuck(128);
  const {state: src} = makePlainState(config, {audio: first.audio});
  src.scriptBgmFade = true;
  src.display.saveMessage = () => ({index: 0, text: [{text: 'page'}], textColors: []});
  first.context.currentTime = 10;
  await first.audio.bgm('theme');
  const blob = json(siglusCaptureSave(src, true, false));
  assert.equal(blob.controls.scriptBgmFade, true);

  const second = mockAudio(t, BGM_FILES, config);
  second.audio.setVoiceDuck(128);
  const {state: dst, calls} = makePlainState(config, {audio: second.audio});
  second.context.currentTime = 10;
  await siglusRestoreSave(dst, blob);
  assert.equal(second.audio.bgmName(), 'theme');
  assert.equal(second.audio.channelState('bgm'), 1);
  assert.equal(second.audio.isVoiceDucking(), true, 'restored scriptBgmFade keeps BGM ducked');
  assert.ok(
    Math.abs(second.audio.playbackVolume('bgm', 'BGM') - siglusVolumeGain(128 / 255)) < 1e-9,
    'duck1 level applies from the restored branch start',
  );
  // End of script fade / return_to_menu clears the flag and BGM volume returns.
  second.audio.setScriptBgmFade(false);
  assert.equal(second.audio.isVoiceDucking(), false);
  assert.equal(second.audio.playbackVolume('bgm', 'BGM'), siglusVolumeGain(1));
  assert.ok(
    Math.abs(lastGainTarget(second.context.gains[0], 'any') - siglusVolumeGain(1)) < 1e-9,
    'BGM volume returns to full and never sticks ducked',
  );
});

// Real game configs for the multi-title SCENE BACK/interval phase check.
function realGameConfigs() {
  const corpus = JSON.parse(
    fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
  );
  const out = [];
  for (const binary of corpus.binaries) {
    const dir = resolveGameDataDir(binary.gameDir);
    if (!dir) continue;
    const sceneName = fs.readdirSync(dir).find((name) => /^scene\.pck$/i.test(name));
    const gameexeName = fs.readdirSync(dir).find((name) => /^gameexe\.dat$/i.test(name));
    if (!sceneName || !gameexeName) continue;
    const pack = new SiglusScenePack(new Uint8Array(fs.readFileSync(path.join(dir, sceneName))));
    const config = pack.configuration(new Uint8Array(fs.readFileSync(path.join(dir, gameexeName))));
    out.push({id: binary.id, config});
  }
  return out;
}

test('wave3: msg_back_load (SCENE BACK) jump + saved counter phase round-trip across real game configs', async () => {
  const configs = realGameConfigs();
  assert.ok(configs.length > 0, 'expected at least one mounted corpus Gameexe config');
  for (const {id, config} of configs) {
    const {state} = makePlainState([], {});
    state.game.config = config;
    state.scriptMsgBackDisabled = false;
    state.readSkipEnabled = true;
    state.autoEnabled = true;
    state.timeStopped = false;
    state.historyOpen = false;
    state.replayGeneration = 0;
    state.historyPoints = new WeakMap();
    state.audio = {
      bgmCheckpoint: () => undefined,
      pcmCheckpoint: () => [],
      channelLevel: () => 255,
      stop() {},
      waitForEnd: async () => {},
    };
    state.playVoiceSafe = async () => true;
    state.loadAvailable = () => true;
    state.systemCallActive = false;
    state.pendingLoadSound = false;
    state.pendingLoadWipe = false;
    state.vm.returnFromHostScene = () => {};
    const entry = (text) => ({name: 'A', text: [{text}], voices: []});
    const rows = [entry(`b0-${id}`), entry(`b1-${id}`), entry(`b2-${id}`)];
    state.backlog = [...rows];
    const points = [];
    for (let index = 0; index < rows.length; index++) {
      state.messageBackSaveCounter = index + 1;
      const point = siglusCaptureSave(state, true, false);
      points.push(point);
      state.historyPoints.set(rows[index], point);
    }
    state.messageBackSaveCounter = 3;
    state.msgbackCurrentPoint = points[2];

    let shows = 0;
    state.display.showHistory = async (shown, _play, canJump) => {
      shows++;
      if (shows > 1) return undefined;
      assert.equal(canJump(rows[0]), true, `${id}: checkpointed row is jumpable`);
      return rows[1];
    };
    let loaded;
    state.loadSave = (save) => {
      loaded = save;
      return 0;
    };
    state.callSystemScene = async (key) => {
      assert.equal(key, 'MSGBK.LOAD_CALL');
      await siglusSyscomCommand(state, 310, {
        path: [63, 310],
        args: [0, 1, 1],
        named: [],
      });
    };
    await siglusOpenHistory(state);
    assert.ok(loaded, `${id}: SCENE BACK routes the sliced target to loadSave`);
    assert.equal(loaded.history.length, 2, `${id}: backlog sliced to jumped row`);
    assert.deepEqual(
      loaded.history.map((row) => row.text[0].text),
      [`b0-${id}`, `b1-${id}`],
    );
    assert.equal(loaded.historyCurrentIndex, 1);
    assert.equal(loaded.messageBackSaveCounter, 2, `${id}: target point keeps its phase bucket`);
    assert.equal(state.msgbackCurrentPoint, points[1], `${id}: current pin advances to target`);

    const blob = json(loaded);
    const {state: restored} = makePlainState([], {});
    restored.game.config = config;
    restored.scriptMsgBackDisabled = false;
    await siglusRestoreSave(restored, blob);
    assert.deepEqual(restored.backlog, blob.history);
    assert.deepEqual(
      restored.msgbackCurrentPoint,
      blob.historyPoints[1][1],
      `${id}: restored current history point is the jumped checkpoint`,
    );
    assert.equal(restored.messageBackSaveCounter, 2, `${id}: counter survives JSON restore`);
    const interval = siglusMessageBackSaveInterval(config);
    assert.equal(
      siglusShouldCaptureHistoryPoint(restored, config),
      2 % interval === 0,
      `${id}: INTERVAL phase continues after SCENE BACK load`,
    );
    assert.equal(restored.messageBackSaveCounter, 3);
  }
});
