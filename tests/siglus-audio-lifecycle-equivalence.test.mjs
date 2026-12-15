import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {test} from 'node:test';
import {BlobSource} from '../dist/core/source.js';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  executeSiglusMessageVoice,
  siglusVoicePlaybackRate,
  startSiglusPcmEventRandom,
  startSiglusPcmEventSequence,
  stopSiglusPcmEvent,
} from '../dist/engines/siglus/audio-dispatch.js';
import {SiglusAudio, siglusVolumeGain} from '../dist/engines/siglus/audio.js';
import {shouldStopSiglusVoiceOnClear} from '../dist/engines/siglus/mwnd-flow.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {siglusCaptureSave} from '../dist/engines/siglus/save-restore.js';

/**
 * Phase 8 Option C slice "10-audio-lifecycle-bgm-se-koe-pcmch-save-reload":
 * the complete Siglus audio state machine (BGM 42.*, SE via voice/effect
 * channels, PCMCH 44.*, PCMEVENT 57.* dispatch root 52, KOE koe_play* /
 * KOE_DONT_STOP / CHRKOE per-character volume+onoff, voice speed/jitan,
 * and the global ALL/BGM/KOE/PCM/SE/MOV volume+mute groups) must survive
 * save -> reload, EXCALL override/return, skip/auto suppression, fades,
 * and volume/mute config changes without desync or leaks.
 *
 * Native ground truth (anemoi SiglusEngine.exe 1.1.141.3, sha256 pinned
 * in the PE test below; `/usr/bin/objdump -d --x86-asm-syntax=intel`):
 * - BGM dispatcher 0x563ce0: member jump via [ebp+0xc] vs ecx, named-arg
 *   scan bounded at id 5 (cmp eax,5 at 0x563db5, ja skip), play leaf
 *   pushes literal 0 delay/start flags at 0x563e33/0x563e35 before the
 *   0x60dba0 play call; same-track both-loop no-op lives in that leaf.
 * - KOE leaf 0x659930: latest-koe stores [mgr+0x340/+0x344] at
 *   0x65994f/0x659958, skip-mode test via 0x62f190 with named(1) bypass
 *   `cmp byte [ebp+0x24],0` at 0x659976, auto-mode byte [esi+0x355] gate
 *   at 0x659982 selecting the jitan switch (+0x154/+0x155) and rate
 *   [eax+0x158] at 0x6599ae (else 100), then play leaf 0x60e7a0; the
 *   per-window auto-wait bypass byte is stored to [ecx+0x1fd] at
 *   0x6599f8 (the 0x659976/0x6599f8 pair).
 * - Message-clear voice stop 0x55429b..0x5542c9: script koe_dont_stop_on
 *   (+0x379) keeps the voice, script koe_dont_stop_off (+0x37a) overrides
 *   config KOE_DONT_STOP_ONOFF (+0x199); the stop itself is the 0x612760
 *   leaf with a 100ms fade.
 * - EXCALL free leaf 0x5cb710 ends EXCALL frame actions (0x5cb590) and
 *   destroys the EXCALL stage group (0x5cbcf0) only — the sound player
 *   is a single global manager, so EXCALL alloc/free never snapshot or
 *   restore the story BGM branch (slice 07 pins the alloc/free calls).
 * - Load reinit 0x6321f0 -> 0x5bb740 releases the sound player
 *   (0x6f28b0 zeroes play/pause/fade branch state) before the saved
 *   BGM/PCM branches are reopened at their saved cursors.
 *
 * All clocks are the injected mock AudioContext time; no assertion reads
 * real wall-clock time. Fade assertions use frozen-clock ranges only.
 */

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exePath = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const exeOptional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exePath);

test('PE pin: bgm dispatcher 0x563ce0 and koe leaf 0x659930 anchors', {skip: exeOptional}, () => {
  const bytes = fs.readFileSync(exePath);
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
  );
  const image = PeImage.parse(bytes);
  const at = (va, length) => {
    const start = image.fileOffset(va - Number(image.imageBase), length);
    return [...bytes.subarray(start, start + length)]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join(' ');
  };
  // 0x563ce0 prologue: push ebp; mov ebp,esp; push -1; push 0x9d157d.
  assert.equal(at(0x563ce0, 9), '55 8b ec 6a ff 68 7d 15 9d');
  // Named-arg bound: cmp eax,5 at 0x563db5 (ids > 5 skipped).
  assert.equal(at(0x563db5, 3), '83 f8 05');
  // Play-leaf literal delay/start pushes at 0x563e33/0x563e35.
  assert.equal(at(0x563e33, 2), '6a 00');
  assert.equal(at(0x563e35, 2), '6a 00');
  // 0x659976: cmp byte ptr [ebp+0x24],0 — named(1) skip bypass.
  assert.equal(at(0x659976, 4), '80 7d 24 00');
  // 0x6599ae: mov ecx,[eax+0x158] — jitan rate slot.
  assert.equal(at(0x6599ae, 6), '8b 88 58 01 00 00');
  // 0x6599ef/0x6599f8: mov [ecx+0x1fc],al / mov [ecx+0x1fd],al.
  assert.equal(at(0x6599ef, 6), '88 81 fc 01 00 00');
  assert.equal(at(0x6599f8, 6), '88 81 fd 01 00 00');
});

// --- Mock host (condensed from siglus-audio-checkpoint.test.mjs) ----------

function mockAudio(t, files = [], config = [], localStorage) {
  const document = new EventTarget();
  if (localStorage) document.defaultView = Object.assign(new EventTarget(), {localStorage});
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
    'siglus-audio-lifecycle-test',
  );
  t.after(() => audio.dispose());
  return {audio, context};
}

function source(bytes) {
  return new BlobSource(new Blob([bytes]));
}

function vorbisHeader(rate) {
  const ogg = new Uint8Array(44);
  ogg.set(new TextEncoder().encode('OggS'));
  ogg.set([1, 16], 26);
  new DataView(ogg.buffer).setUint32(40, rate, true);
  return ogg;
}

const BGM_CONFIG = [
  ['BGM.000', '"theme", "theme", 48000, 480000, 96000'],
  ['BGM.001', '"menu", "menu", 0, 480000, 0'],
];
const BGM_FILES = [
  ['bgm/theme.ogg', source(vorbisHeader(48000))],
  ['bgm/menu.ogg', source(vorbisHeader(48000))],
];

/** Minimal siglusCaptureSave state around a real SiglusAudio (see save-restore-module harness). */
function captureState(audio, extra = {}) {
  const state = {
    game: {
      config: new Map(BGM_CONFIG),
      saveKey: 'siglus-audio-lifecycle-test',
      appendDir: undefined,
      appendName: undefined,
      files: new Map(),
      pack: {propertyNames: []},
    },
    root: {dataset: {}},
    controller: new AbortController(),
    audio,
    vm: {
      checkpoint: () => ({frames: [], globals: []}),
    },
    display: {
      saveMessage: () => ({index: 0, text: [{text: 'hi'}], textColors: []}),
      saveGans: () => [],
      saveMovieEffects: () => [],
      saveRectangleEffects: () => [],
      saveObjectMasks: () => [],
      sceneCovered: false,
    },
    presenterNow: () => 10000,
    stageProperties: new Map(),
    objects: [new Map(), new Map()],
    noSaveObjectIds: new Set(),
    worldsByPage: new Map(),
    btnSelItemsByPage: new Map(),
    messageFaces: new Map(),
    messageObjects: new Map(),
    messageOpenAnimations: new Map(),
    messageCloseAnimations: new Map(),
    currentCast: [],
    currentCastCostumes: [],
    stageEffects: new Map(),
    maskEvents: new Map(),
    excallFlags: new Map(),
    pcmEvents: new Map(),
    namaeValues: new Map(),
    namaeIds: new Map(),
    messageFilterFiles: new Map(),
    messageFrameFiles: new Map(),
    messageButtonOffsets: new Map(),
    speed: -1,
    saveTitle: '',
    disabledMessageButtons: new Set(),
    localExtraSwitches: new Map(),
    localExtraSwitchEnable: new Map(),
    localExtraSwitchExist: new Map(),
    localExtraModeValues: new Map(),
    localExtraModeEnable: new Map(),
    localExtraModeExist: new Map(),
    backButtonGroups: new Set(),
    frameActions: new Map(),
    ...extra,
  };
  return state;
}

function jsonRoundTrip(save) {
  return JSON.parse(JSON.stringify(save));
}

// --- BGM fades across save/reload ------------------------------------------

test('lifecycle: save mid-BGM-fade-in reloads at the folded cursor', async (t) => {
  const {audio, context} = mockAudio(t, BGM_FILES, BGM_CONFIG);
  context.currentTime = 10;
  await audio.bgm('theme', true, 5000); // looping, 5s fade-in, track start 1s
  context.currentTime = 12; // mid-fade: gain still ramping, cursor at 3s
  assert.ok(audio.fadeRemaining('bgm') > 2000 && audio.fadeRemaining('bgm') <= 3000);
  const cp = audio.bgmCheckpoint();
  assert.equal(cp.name, 'theme');
  assert.equal(cp.loop, true);
  assert.equal(cp.startSec, 3, 'fade-in checkpoint folds the advancing cursor');
  audio.resetPlayback();
  context.currentTime = 20;
  await audio.restoreBgm(jsonRoundTrip(cp) ? cp : cp);
  assert.deepEqual(context.sources.at(-1).started, [20, 3], 'loader reopens at saved cursor');
  assert.equal(audio.bgmName(), 'theme');
  assert.equal(audio.channelState('bgm'), 1);
});

test('lifecycle: save mid-BGM-fade-out keeps the retained branch resumable inside the fade window', async (t) => {
  const {audio, context} = mockAudio(t, BGM_FILES, BGM_CONFIG);
  context.currentTime = 10;
  await audio.bgm('theme');
  context.currentTime = 12;
  audio.stop('bgm', 5000); // fade-out: branch retained until t=17
  assert.equal(audio.channelState('bgm'), 2, 'fading branch still checks 2');
  context.currentTime = 13;
  audio.resumeBgm(0, 0); // resume inside the stop fade restarts from the folded cursor
  assert.equal(audio.channelState('bgm'), 1);
  assert.deepEqual(
    context.sources.at(-1).started,
    [13, 4],
    'cursor folded at resume (1s start + 3s)',
  );
  // After a stop fade fully completes the branch is gone: no checkpoint,
  // no cursor, no phantom resume (native stop-complete 0x6f28b0).
  audio.stop('bgm', 1000);
  context.currentTime = 30;
  assert.equal(audio.bgmCheckpoint(), undefined);
  assert.equal(audio.bgmPlayPosition(), 0);
  audio.resumeBgm(0, 0);
  assert.equal(audio.playing.get('bgm'), undefined);
});

test('lifecycle: crossfade save captures the incoming track, not the fading-out one', async (t) => {
  const {audio, context} = mockAudio(t, BGM_FILES, BGM_CONFIG);
  context.currentTime = 10;
  await audio.bgm('theme');
  context.currentTime = 11;
  await audio.bgm('menu', true, 0, 5000); // crossfade 5s: theme fades out, menu plays
  assert.equal(audio.channelState('bgm'), 1);
  const cp = audio.bgmCheckpoint();
  assert.equal(cp.name, 'menu', 'incoming branch is the checkpointed one');
  audio.resetPlayback();
  context.currentTime = 20;
  await audio.restoreBgm(cp);
  assert.equal(audio.bgmName(), 'menu');
  assert.deepEqual(context.sources.at(-1).started, [20, 0]);
});

test('lifecycle: paused BGM cursor survives checkpoint; fresh ready shape stays legacy', async (t) => {
  const {audio, context} = mockAudio(t, BGM_FILES, BGM_CONFIG);
  context.currentTime = 10;
  await audio.readyBgm('theme', true);
  assert.deepEqual(
    audio.bgmCheckpoint(),
    {name: 'theme', loop: true, level: 255, ready: true},
    'merely-ready branch keeps the legacy checkpoint shape',
  );
  audio.resumeBgm();
  context.currentTime = 12;
  audio.pauseBgm(0);
  assert.equal(audio.bgmPlayPosition(), 144000, 'paused cursor frozen at 3s x 48000');
  const cp = audio.bgmCheckpoint();
  assert.equal(cp.ready, true);
  assert.equal(cp.startSec, 3, 'paused cursor folded into the checkpoint');
  audio.resetPlayback();
  context.currentTime = 20;
  const sourceCount = context.sources.length;
  await audio.restoreBgm(cp);
  assert.equal(context.sources.length, sourceCount, 'ready restore does not start playback');
  audio.resumeBgm();
  assert.deepEqual(context.sources.at(-1).started, [20, 3], 'resume continues at the saved cursor');
});

// --- Delayed resume cancellation paths --------------------------------------

test('lifecycle: stop, pause, ready and re-play each cancel a pending delayed BGM resume', async (t) => {
  const {audio, context} = mockAudio(t, BGM_FILES, BGM_CONFIG);
  const armDelayedResume = async () => {
    context.currentTime = 10;
    await audio.bgm('theme');
    context.currentTime = 11;
    audio.pauseBgm(0);
    audio.resumeBgm(0, 5000);
    assert.equal(audio.bgmCheckpoint().pendingResume, true);
  };

  await armDelayedResume();
  audio.stop('bgm', 0);
  context.currentTime = 20;
  audio.processPendingBgmResume();
  assert.equal(audio.playing.get('bgm'), undefined, 'stop cancels the countdown');
  assert.equal(audio.channelState('bgm'), 0);

  await armDelayedResume();
  audio.pauseBgm(0);
  assert.equal(audio.bgmCheckpoint().pendingResume, undefined, 'pause cancels the countdown');
  assert.equal(audio.bgmCheckpoint().ready, true, 'pause freezes the branch as prepared');
  context.currentTime = 30;
  audio.processPendingBgmResume();
  assert.equal(audio.playing.get('bgm'), undefined, 'cancelled countdown never fires');

  await armDelayedResume();
  await audio.readyBgm('menu', false);
  context.currentTime = 40;
  audio.processPendingBgmResume();
  assert.equal(audio.bgmName(), 'menu');
  assert.equal(audio.playing.get('bgm'), undefined, 'ready supersedes the pending resume');

  // The countdown must die at ready-call time, not merely when the load
  // completes (the internal stop would mask a late clear): while the
  // prepare is still decoding, the due countdown must not fire.
  await armDelayedResume();
  let finishReady;
  const realLoad = audio.loadBgm.bind(audio);
  audio.loadBgm = () => new Promise((resolve) => (finishReady = resolve));
  const preparing = audio.readyBgm('menu', true);
  context.currentTime = 60;
  audio.processPendingBgmResume();
  assert.equal(audio.playing.get('bgm'), undefined, 'countdown dead while prepare is in flight');
  audio.loadBgm = realLoad;
  finishReady({
    name: 'menu',
    buffer: context.createBuffer(1, 48000, 48000),
    loop: true,
    start: 0,
    loopStart: 0,
    loopEnd: 1,
    sourceRate: 48000,
  });
  await preparing;

  await armDelayedResume();
  await audio.bgm('menu');
  context.currentTime = 50;
  audio.processPendingBgmResume();
  assert.equal(audio.bgmName(), 'menu', 'new play supersedes the pending resume');
  assert.equal(audio.bgmCheckpoint().name, 'menu');

  // Same in-flight isolation for a fresh play: the countdown dies at
  // bgm() entry, before the new track finishes decoding.
  await armDelayedResume();
  let finishPlay;
  const realLoadBgm = audio.loadBgm.bind(audio);
  audio.loadBgm = () => new Promise((resolve) => (finishPlay = resolve));
  const playingNew = audio.bgm('menu');
  context.currentTime = 70;
  audio.processPendingBgmResume();
  assert.equal(audio.playing.get('bgm'), undefined, 'countdown dead while play is in flight');
  audio.loadBgm = realLoadBgm;
  finishPlay({
    name: 'menu',
    buffer: context.createBuffer(1, 48000, 48000),
    loop: true,
    start: 0,
    loopStart: 0,
    loopEnd: 1,
    sourceRate: 48000,
  });
  await playingNew;
  assert.equal(audio.bgmName(), 'menu');
});

test('lifecycle: delayed-resume checkpoint round-trips through JSON and reopens at the saved cursor', async (t) => {
  const {audio, context} = mockAudio(t, BGM_FILES, BGM_CONFIG);
  context.currentTime = 10;
  await audio.bgm('theme');
  context.currentTime = 12;
  audio.pauseBgm(0);
  audio.resumeBgm(250, 4000);
  const cp = jsonRoundTrip(audio.bgmCheckpoint());
  assert.equal(cp.pendingResume, true);
  assert.equal(cp.resumeStartSec, 3);
  assert.ok(cp.resumeDelayMs > 3000 && cp.resumeDelayMs <= 4000);
  audio.resetPlayback();
  context.currentTime = 20;
  await audio.restoreBgm(cp);
  assert.deepEqual(
    context.sources.at(-1).started,
    [20, 3],
    'loader ignores the saved countdown and opens at the saved cursor',
  );
});

// --- PCMCH across save/reload ------------------------------------------------

test('lifecycle: playing looping PCMCH folds its cursor (incl. loop wrap) across reload', async (t) => {
  const {audio, context} = mockAudio(t, [], BGM_CONFIG);
  audio.effectBuffer = async () => ({duration: 10, sampleRate: 48000, length: 480000});
  context.currentTime = 10;
  await audio.pcm(1, {resource: 'rain', loop: true});
  context.currentTime = 25; // 15s elapsed on a 10s loop -> cursor wrapped to 5s
  const cp = audio.pcmCheckpoint();
  assert.equal(cp.length, 1);
  assert.equal(cp[0].channel, 1);
  assert.equal(cp[0].level, 255);
  assert.deepEqual(cp[0].source, {resource: 'rain', loop: true});
  assert.equal(cp[0].startSec, 5, 'wrapped cursor folded into the checkpoint');
  audio.resetPlayback();
  context.currentTime = 40;
  await audio.restorePcm(jsonRoundTrip(cp));
  assert.deepEqual(
    context.sources.at(-1).started,
    [40, 5],
    'looping PCMCH resumes at wrapped cursor',
  );
  assert.equal(context.sources.at(-1).loop, true);
});

test('lifecycle: paused PCMCH cursor and channel level survive reload', async (t) => {
  const {audio, context} = mockAudio(t, [], BGM_CONFIG);
  audio.effectBuffer = async () => ({duration: 10, sampleRate: 48000, length: 480000});
  context.currentTime = 10;
  await audio.pcm(2, {resource: 'wind', loop: true});
  audio.setChannelLevel('pcm2', 128, 0);
  context.currentTime = 12;
  audio.pausePcm(2, 0);
  const cp = audio.pcmCheckpoint();
  assert.deepEqual(cp, [
    {channel: 2, level: 128, source: {resource: 'wind', loop: true}, ready: true, startSec: 2},
  ]);
  audio.resetPlayback();
  context.currentTime = 20;
  await audio.restorePcm(jsonRoundTrip(cp));
  assert.equal(audio.playing.get('pcm2'), undefined, 'ready restore stays prepared');
  assert.equal(audio.channelLevel('pcm2'), 128);
  audio.resumePcm(2, 0);
  assert.deepEqual(context.sources.at(-1).started, [20, 2], 'resume at the paused cursor');
});

test('lifecycle: BGM-sourced PCMCH pause cursor reloads inside its configured loop window', async (t) => {
  const {audio, context} = mockAudio(t, BGM_FILES, BGM_CONFIG);
  context.currentTime = 10;
  await audio.pcm(3, {resource: 'theme', bgmName: 'theme', loop: true});
  assert.deepEqual(context.sources.at(-1).started, [10, 1], 'configured start 1s');
  context.currentTime = 13; // cursor 4s (loop window 2s..10s)
  audio.pausePcm(3, 0);
  const cp = audio.pcmCheckpoint();
  assert.equal(cp[0].startSec, 4);
  assert.equal(cp[0].source.bgmName, 'theme');
  audio.resetPlayback();
  context.currentTime = 20;
  await audio.restorePcm(jsonRoundTrip(cp));
  audio.resumePcm(3, 0);
  assert.deepEqual(
    context.sources.at(-1).started,
    [20, 4],
    'bgm-sourced PCMCH resumes at folded cursor',
  );
  assert.equal(context.sources.at(-1).loopStart, 2);
  assert.equal(context.sources.at(-1).loopEnd, 10);
});

// --- PCMEVENT across save/reload ---------------------------------------------

function pcmEventState(audio) {
  const stops = [];
  const plays = [];
  const state = {
    audio: {
      ...audio,
      pcm: async (ch, src) => plays.push(['pcm', ch, src.resource]),
      effect: async (ch, file) => plays.push(['effect', ch, file]),
      effectDurationMs: async () => 0,
      stop: (ch, fade) => stops.push([ch, fade]),
    },
    controller: new AbortController(),
    pcmEvents: new Map(),
    delay: async () => 0,
  };
  return {state, stops, plays};
}

test('lifecycle: PCMEVENT sequence config round-trips a save and restarts cleanly', async (t) => {
  const {audio} = mockAudio(t, [], BGM_CONFIG);
  const {state, stops, plays} = pcmEventState(audio);
  t.after(() => {
    for (const ev of state.pcmEvents.values()) ev.cancel(false);
    state.pcmEvents.clear();
  });
  const entries = [
    {file: 'rain', minTime: 60000, maxTime: 60000},
    {file: 'wind', minTime: 60000, maxTime: 60000},
  ];
  startSiglusPcmEventSequence(state, 1, 2, entries, {volumeType: 2}, false);
  await new Promise(setImmediate);
  assert.deepEqual(plays, [['pcm', 2, 'rain']]);
  // Story save captures the event config (save-restore.ts pcmEvents).
  const captureAudio = {
    bgmCheckpoint: () => undefined,
    pcmCheckpoint: () => [],
    channelLevel: () => 255,
  };
  const blob = jsonRoundTrip(
    siglusCaptureSave(captureState(captureAudio, {pcmEvents: state.pcmEvents}), true, false),
  );
  assert.deepEqual(blob.pcmEvents, [
    [
      1,
      {
        mode: 'oneshot',
        pcmchNo: 2,
        entries: entries.map((e) => ({...e, probability: 1})),
        options: {volumeType: 2},
      },
    ],
  ]);
  // Reload: old tickers die silent (no fade), saved config restarts from entry 0.
  for (const ev of state.pcmEvents.values()) ev.cancel(false);
  state.pcmEvents.clear();
  assert.deepEqual(stops, [], 'reload cancel does not fade the channel');
  plays.length = 0;
  for (const [slot, ev] of blob.pcmEvents)
    startSiglusPcmEventSequence(
      state,
      slot,
      ev.pcmchNo,
      ev.entries,
      ev.options,
      ev.mode === 'loop',
    );
  await new Promise(setImmediate);
  assert.deepEqual(plays, [['pcm', 2, 'rain']], 'sequence restarts at entry 0 after reload');
  assert.equal(state.pcmEvents.has(1), true);
  stopSiglusPcmEvent(state, 1, true);
  assert.deepEqual(stops, [['pcm2', 100]], 'explicit stop fades the channel 100ms');
  assert.equal(state.pcmEvents.has(1), false);
});

test('lifecycle: PCMEVENT random restart after reload cancels the prior ticker without leaks', async (t) => {
  const {audio} = mockAudio(t, [], BGM_CONFIG);
  const {state, stops, plays} = pcmEventState(audio);
  t.after(() => {
    for (const ev of state.pcmEvents.values()) ev.cancel(false);
    state.pcmEvents.clear();
  });
  const entries = [{file: 'owl', minTime: 60000, maxTime: 60000, probability: 1}];
  startSiglusPcmEventRandom(state, 0, 3, entries, {});
  await new Promise(setImmediate);
  assert.deepEqual(plays, [['pcm', 3, 'owl']]);
  // Re-starting the same slot (native 0x607130 reset) must not fade or double-tick.
  startSiglusPcmEventRandom(state, 0, 3, entries, {});
  await new Promise(setImmediate);
  assert.deepEqual(plays, [
    ['pcm', 3, 'owl'],
    ['pcm', 3, 'owl'],
  ]);
  assert.deepEqual(stops, []);
  assert.equal(state.pcmEvents.size, 1, 'single live record per slot');
  stopSiglusPcmEvent(state, 0, false);
  assert.deepEqual(stops, [], 'silent stop (reload path) leaves the channel alone');
});

// --- KOE lifecycle: mid-voice save, KOE_DONT_STOP, skip/auto, jitan --------

test('lifecycle: mid-KOE save drops the voice branch but keeps last-koe and voice level', async (t) => {
  const wave = new Uint8Array(44);
  const wav = new DataView(wave.buffer);
  const encoder = new TextEncoder();
  for (const [offset, tag] of [
    [0, 'RIFF'],
    [8, 'WAVEfmt '],
    [36, 'data'],
  ])
    wave.set(encoder.encode(tag), offset);
  wav.setUint32(4, 36, true);
  wav.setUint32(16, 16, true);
  wav.setUint16(20, 1, true);
  wav.setUint16(22, 1, true);
  wav.setUint32(24, 22050, true);
  wav.setUint32(28, 44100, true);
  wav.setUint16(32, 2, true);
  wav.setUint16(34, 16, true);
  const {audio, context} = mockAudio(
    t,
    [
      ['koe/0001/z000100007.wav', source(wave)],
      ['koe/0001/z000100007.vol.csv', source(new TextEncoder().encode('0.1,0.5'))],
    ],
    [...BGM_CONFIG, ['CHRKOE.CNT', '3'], ['CHRKOE.002', '"Heroine", 1, "", 255, 255, (17)']],
  );
  context.currentTime = 10;
  await audio.voice(100007, 'voice', 17);
  assert.equal(audio.channelState('voice'), 1);
  assert.deepEqual([...audio.currentVoiceLipCurve()], [Math.fround(0.1), Math.fround(0.5)]);
  audio.setChannelLevel('voice', 210, 0);
  const blob = jsonRoundTrip(
    siglusCaptureSave(captureState(audio, {lastKoeNo: 100007, lastKoeChar: 17}), true, false),
  );
  assert.equal(blob.voiceLevel, 210);
  assert.equal(blob.controls.lastKoeNo, 100007);
  assert.equal(blob.controls.lastKoeChar, 17);
  // Reload release: voice branch and lip curve die; level re-applies silent.
  audio.resetPlayback();
  assert.equal(audio.channelState('voice'), 0);
  assert.deepEqual([...audio.currentVoiceLipCurve()], [], 'load release clears the lip curve');
  assert.equal(audio.root.dataset.voice, undefined);
  audio.setChannelLevel('voice', blob.voiceLevel ?? 255, 0);
  assert.equal(audio.channelLevel('voice'), 210);
  assert.equal(audio.channelState('voice'), 0, 'no phantom voice after reload');
});

test('lifecycle: KOE_DONT_STOP matrix (script on/off vs config, 0x55429b..0x5542c9)', () => {
  const cfgOn = new Map([['CONFIG.KOE_DONT_STOP.ONOFF', '1']]);
  const cfgOff = new Map([['CONFIG.KOE_DONT_STOP.ONOFF', '0']]);
  // Config on, no script override: voice survives the message clear.
  assert.equal(shouldStopSiglusVoiceOnClear({game: {config: cfgOn}}), false);
  // Config off: voice stops.
  assert.equal(shouldStopSiglusVoiceOnClear({game: {config: cfgOff}}), true);
  // script_koe_dont_stop_off (+0x37a) overrides config on.
  assert.equal(
    shouldStopSiglusVoiceOnClear({game: {config: cfgOn}, scriptKoeDontStopOff: true}),
    true,
  );
  // script_koe_dont_stop_on (+0x379) wins over everything.
  assert.equal(
    shouldStopSiglusVoiceOnClear({
      game: {config: cfgOff},
      scriptKoeDontStopOn: true,
      scriptKoeDontStopOff: true,
    }),
    false,
  );
  // Any nonzero %d config value is on (loader setne semantics).
  assert.equal(
    shouldStopSiglusVoiceOnClear({game: {config: new Map([['CONFIG.KOE_DONT_STOP.ONOFF', '7']])}}),
    false,
  );
});

test('lifecycle: skip suppresses KOE without touching BGM; named(1) bypasses; jitan follows auto mode', async (t) => {
  const {audio, context} = mockAudio(t, BGM_FILES, BGM_CONFIG);
  context.currentTime = 10;
  await audio.bgm('theme');
  const startedVoices = [];
  audio.voiceStart = (id) => startedVoices.push(id);
  const state = {
    audio,
    game: {config: new Map(), saveKey: 'siglus-audio-lifecycle-test'},
    bgmListened: new Set(),
    pcmEvents: new Map(),
    controller: new AbortController(),
    delay: async () => 0,
    readFlags: new Map(),
    pageReadFlags: [],
    pageVoices: [],
    readSkipEnabled: true,
    voiceMode: 0,
    voiceSpeedSwitches: [true, true, false],
    voiceSpeedRate: 150,
    autoEnabled: false,
    scriptAutoMode: false,
    lastKoeNo: -1,
    lastKoeChar: -1,
    skipping: true,
    skipUnread: false,
  };
  const cmd = (args, named = []) => ({path: [18], args, named, scene: 'main', line: 1, offset: 0});
  await executeSiglusMessageVoice(state, cmd([5001]), 9, 4);
  assert.deepEqual(startedVoices, [], 'skipping cue stays silent (0x659976)');
  assert.equal(state.lastKoeNo, 5001, 'latest koe still recorded while skipped');
  assert.equal(audio.channelState('bgm'), 1, 'BGM branch untouched by the skipped cue');
  assert.equal(audio.bgmName(), 'theme');
  await executeSiglusMessageVoice(state, cmd([5002, 1], [1]), 9, 4);
  assert.deepEqual(startedVoices, [5002], 'named(1) bypasses skip suppression');
  // Jitan: normal mode reads switch[0], auto/script-auto reads switch[1].
  assert.equal(siglusVoicePlaybackRate(state), 1.5);
  state.voiceSpeedSwitches = [true, false, false];
  assert.equal(siglusVoicePlaybackRate(state), 1.5, 'normal mode uses switch[0]');
  state.autoEnabled = true;
  assert.equal(siglusVoicePlaybackRate(state), 1, 'auto mode switch[1] off -> 1.0x');
  state.scriptAutoMode = true;
  state.autoEnabled = false;
  state.voiceSpeedSwitches = [false, true, false];
  assert.equal(siglusVoicePlaybackRate(state), 1.5, 'script auto counts as auto (0x659982)');
});

// --- EXCALL BGM override & return ---------------------------------------------

test('lifecycle: EXCALL BGM override is global; releaseSystemObjects leaves audio branches alone', async (t) => {
  const {audio, context} = mockAudio(t, BGM_FILES, BGM_CONFIG);
  context.currentTime = 10;
  await audio.bgm('theme'); // story BGM
  context.currentTime = 11;
  await audio.bgm('menu'); // EXCALL system-menu BGM replaces the branch (single manager)
  assert.equal(audio.bgmName(), 'menu');
  const receiver = {
    frameActions: new Map(),
    frameActionCounters: new Map(),
    excallFlags: new Map([[7, 1]]),
    systemCounters: new Map([[1, 1]]),
    worldsByPage: new Map([
      [651, [{}]],
      [37, [{}]],
    ]),
    btnSelItemsByPage: new Map([
      [652, [{}]],
      [38, [{}]],
    ]),
    stageEffects: new Map([
      ['65.1.0', {props: new Map()}],
      ['38.0', {props: new Map()}],
    ]),
    activeGroups: new Set(),
    display: {
      clearExcallQuakes() {},
      clearSystemObjects() {},
      syncObjectButtonGroups() {},
    },
    releaseUnusedObjectMovies() {},
  };
  await SiglusPlayer.prototype.releaseSystemObjects.call(receiver);
  assert.equal(receiver.excallFlags.size, 0, 'EXCALL flags die with the free');
  assert.equal(receiver.worldsByPage.has(651), false);
  assert.equal(receiver.worldsByPage.has(37), true, 'story worlds survive');
  assert.equal(receiver.stageEffects.has('65.1.0'), false);
  assert.equal(receiver.stageEffects.has('38.0'), true);
  assert.equal(audio.channelState('bgm'), 1, 'EXCALL free never stops the sound branch');
  assert.equal(audio.bgmName(), 'menu', 'menu BGM keeps playing after EXCALL return');
  // A story save taken afterwards captures the live branch as-is.
  assert.equal(audio.bgmCheckpoint().name, 'menu');
});

// --- Volume / mute groups across reload ---------------------------------------

test('lifecycle: mix, character and extended sound volumes persist across boots', async (t) => {
  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  const config = [
    ...BGM_CONFIG,
    ['CHRKOE.CNT', '3'],
    ['CHRKOE.002', '"Heroine", 1, "", 255, 255, (17)'],
  ];
  const first = mockAudio(t, [], config, storage);
  first.audio.setLevel('BGM', 100);
  first.audio.setEnabled('SE', false);
  first.audio.setCharacterLevel(2, 77);
  first.audio.setCharacterEnabled(2, false);
  first.audio.setSoundLevel(7, 100);
  first.audio.setSoundEnabled(7, false);
  first.audio.setSoundLevel(31, 0);
  const raw = JSON.parse(store.get('siglus-audio-lifecycle-test'));
  assert.deepEqual(raw.soundLevels, [
    [7, 100],
    [31, 0],
  ]);
  assert.deepEqual(raw.soundDisabled, [7]);
  await first.audio.dispose();

  const second = mockAudio(t, [], config, storage);
  assert.equal(second.audio.level('BGM'), 100);
  assert.equal(second.audio.enabled('SE'), false);
  assert.equal(second.audio.characterLevel(2), 77);
  assert.equal(second.audio.characterEnabled(2), false);
  assert.equal(second.audio.soundLevel(7), 100, 'extended sound_volume slot persists');
  assert.equal(second.audio.soundEnabled(7), false, 'extended sound_onoff slot persists');
  assert.equal(second.audio.soundLevel(31), 0);
  // Resetting a slot returns it to the installation default and persists that.
  second.audio.setSoundLevel(7, undefined);
  second.audio.setSoundEnabled(7, undefined);
  const third = mockAudio(t, [], config, storage);
  assert.equal(third.audio.soundLevel(7), 255);
  assert.equal(third.audio.soundEnabled(7), true);

  // Corrupt / out-of-range persisted slots are ignored, aliases stay mix-owned.
  store.set(
    'siglus-audio-lifecycle-test',
    JSON.stringify({
      soundLevels: [
        [3, 50],
        [99, 1],
        ['x', 2],
        [8, 999],
      ],
      soundDisabled: [2, 40],
    }),
  );
  const fourth = mockAudio(t, [], config, storage);
  assert.equal(fourth.audio.soundLevel(3), 255, 'type 3 is the SE mix alias, slot ignored');
  assert.equal(fourth.audio.soundLevel(8), 255, 'level clamps into [0,255] storage load');
  assert.equal(fourth.audio.soundEnabled(8), true);
});

test('lifecycle: save blob carries bgm/voice/se/root-pcm channel levels and pcmch levels', async (t) => {
  const {audio, context} = mockAudio(t, BGM_FILES, BGM_CONFIG);
  audio.effectBuffer = async () => ({duration: 10, sampleRate: 48000, length: 480000});
  context.currentTime = 10;
  await audio.bgm('theme');
  await audio.pcm(3, {resource: 'rain', loop: true});
  audio.setChannelLevel('bgm', 180, 0);
  audio.setChannelLevel('voice', 210, 0);
  audio.setChannelLevel('se', 220, 0);
  audio.setChannelLevel('pcm', 230, 0);
  audio.setChannelLevel('pcm3', 90, 0);
  const blob = jsonRoundTrip(siglusCaptureSave(captureState(audio), true, false));
  assert.equal(blob.bgmLevel, 180);
  assert.equal(blob.voiceLevel, 210);
  assert.equal(blob.seLevel, 220);
  assert.equal(blob.pcmLevel, 230, 'root-43 pcm channel level is captured');
  assert.deepEqual(blob.pcmPlayback, [
    {channel: 3, level: 90, source: {resource: 'rain', loop: true}},
  ]);
  // Reload path (save-restore.ts order): release, bgm, voice/se/pcm, pcmch.
  audio.resetPlayback();
  context.currentTime = 20;
  await audio.restoreBgm(blob.bgmPlayback, blob.bgmLevel);
  audio.setChannelLevel('voice', blob.voiceLevel ?? 255, 0);
  audio.setChannelLevel('se', blob.seLevel ?? 255, 0);
  if (blob.pcmLevel !== undefined) audio.setChannelLevel('pcm', blob.pcmLevel, 0);
  await audio.restorePcm(blob.pcmPlayback ?? []);
  assert.equal(audio.channelLevel('bgm'), 180);
  assert.equal(audio.channelLevel('voice'), 210);
  assert.equal(audio.channelLevel('se'), 220);
  assert.equal(audio.channelLevel('pcm'), 230);
  assert.equal(audio.channelLevel('pcm3'), 90);
  assert.equal(audio.bgmName(), 'theme');
});

test('lifecycle: per-character mute/level retunes a playing voice gain live and survives reload', async (t) => {
  const config = [
    ...BGM_CONFIG,
    ['CHRKOE.CNT', '4'],
    ['CHRKOE.002', '"Heroine", 1, "", 255, 255, (17)'],
    ['CHRKOE.003', '"Heroine alt", 1, "", 255, 128, (17)'],
  ];
  const {audio, context} = mockAudio(t, [], config);
  audio.voiceBuffer = async () => context.createBuffer(1, 48000, 48000);
  context.currentTime = 10;
  await audio.voice(100007, 'voice', 17); // belongs to groups 2 and 3
  const gain = context.gains.at(-1);
  // Multi-group factor: trunc255(255*255/255)=255 then trunc255(255*128/255)=128.
  assert.equal(audio.playbackVolume('voice', 'KOE', [2, 3]), siglusVolumeGain(128 / 255));
  // Muting one of the groups silences the voice live (0x62f200 any-off rule).
  audio.setCharacterEnabled(3, false);
  assert.equal(audio.playbackVolume('voice', 'KOE', [2, 3]), 0);
  assert.ok(
    gain.events.some(([op, value]) => op === 'set' && value === 0),
    'live voice gain retuned to silence',
  );
  audio.setCharacterEnabled(3, true);
  assert.equal(audio.playbackVolume('voice', 'KOE', [2, 3]), siglusVolumeGain(128 / 255));
  // Level change on a group retunes through the trunc-by-255 pipeline.
  audio.setCharacterLevel(3, 255);
  assert.equal(audio.playbackVolume('voice', 'KOE', [2, 3]), siglusVolumeGain(1));
  audio.resetPlayback();
  assert.equal(audio.characterLevel(3), 255, 'character levels are config, not save-slot state');
});

test('lifecycle: global mute toggles silence and restore live branches, then persist in the save blob levels', async (t) => {
  const {audio, context} = mockAudio(t, BGM_FILES, BGM_CONFIG);
  context.currentTime = 10;
  await audio.bgm('theme');
  const gain = context.gains.at(-1);
  audio.setEnabled('BGM', false);
  assert.equal(audio.playbackVolume('bgm', 'BGM'), 0);
  assert.ok(gain.events.some(([op, value]) => op === 'set' && value === 0));
  audio.setEnabled('BGM', true);
  assert.equal(audio.playbackVolume('bgm', 'BGM'), siglusVolumeGain(1));
  audio.setLevel('ALL', 0);
  assert.equal(audio.playbackVolume('bgm', 'BGM'), 0, 'ALL=0 silences every mix slot');
  audio.setLevel('ALL', undefined);
  assert.equal(
    audio.playbackVolume('bgm', 'BGM'),
    siglusVolumeGain(1),
    'reset restores config default',
  );
  // Volume fade bookkeeping uses the frozen mock clock (ranges only).
  audio.setChannelLevel('bgm', 128, 500);
  const remaining = audio.fadeRemaining('bgm');
  assert.ok(remaining > 400 && remaining <= 500, `volume fade ${remaining}ms`);
  context.currentTime = 11;
  assert.equal(audio.fadeRemaining('bgm'), 0);
});

// --- Full release sweep ---------------------------------------------------------

test('lifecycle: resetPlayback releases every audio branch with no leaked state', async (t) => {
  const wave = new Uint8Array(44);
  const wav = new DataView(wave.buffer);
  const encoder = new TextEncoder();
  for (const [offset, tag] of [
    [0, 'RIFF'],
    [8, 'WAVEfmt '],
    [36, 'data'],
  ])
    wave.set(encoder.encode(tag), offset);
  wav.setUint32(4, 36, true);
  wav.setUint32(16, 16, true);
  wav.setUint16(20, 1, true);
  wav.setUint16(22, 1, true);
  wav.setUint32(24, 22050, true);
  wav.setUint32(28, 44100, true);
  wav.setUint16(32, 2, true);
  wav.setUint16(34, 16, true);
  const {audio, context} = mockAudio(
    t,
    [
      ...BGM_FILES,
      ['koe/0001/z000100007.wav', source(wave)],
      ['koe/0001/z000100007.vol.csv', source(new TextEncoder().encode('0.25'))],
    ],
    BGM_CONFIG,
  );
  audio.effectBuffer = async () => context.createBuffer(1, 48000, 48000);
  context.currentTime = 10;
  await audio.bgm('theme');
  await audio.pcm(1, {resource: 'rain', loop: true});
  await audio.effect('se', 'click');
  await audio.voice(100007);
  audio.pauseBgm(0);
  audio.resumeBgm(0, 60000); // pending delayed resume must also die
  audio.setScriptBgmFade(true);
  assert.equal(audio.isVoiceDucking(), true);
  audio.resetPlayback();
  assert.equal(audio.channelState('bgm'), 0);
  assert.equal(audio.channelState('voice'), 0);
  assert.equal(audio.channelState('se'), 0);
  assert.equal(audio.channelState('pcm1'), 0);
  assert.equal(audio.bgmCheckpoint(), undefined);
  assert.deepEqual(audio.pcmCheckpoint(), []);
  assert.equal(audio.bgmPlayPosition(), 0);
  assert.equal(audio.isVoiceDucking(), false, 'script fade flag released');
  assert.deepEqual([...audio.currentVoiceLipCurve()], [], 'voice lip curve released');
  assert.equal(audio.root.dataset.bgm, undefined);
  assert.equal(audio.root.dataset.voice, undefined);
  context.currentTime = 200;
  audio.processPendingBgmResume();
  assert.equal(audio.playing.get('bgm'), undefined, 'no delayed resume fires after release');
  audio.resumeBgm();
  audio.resumePcm(1);
  assert.equal(audio.playing.get('bgm'), undefined);
  assert.equal(audio.playing.get('pcm1'), undefined);
});
