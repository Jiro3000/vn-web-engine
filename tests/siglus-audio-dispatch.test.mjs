import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  executeSiglusBgmCommand,
  executeSiglusBgmtableCommand,
  executeSiglusChrkoeCommand,
  executeSiglusKoeCommand,
  executeSiglusMessageVoice,
  executeSiglusPcmchCommand,
  executeSiglusPcmCommand,
  executeSiglusPcmeventCommand,
  playSiglusVoiceSafe,
  recordSiglusBgmListened,
  siglusVoicePlaybackRate,
  startSiglusPcmEventRandom,
  startSiglusPcmEventSequence,
  stopSiglusPcmEvent,
  waitSiglusAudio,
} from '../dist/engines/siglus/audio-dispatch.js';
import {
  SiglusPlayer,
  executeSiglusBgmCommand as playerBgmCommand,
  executeSiglusPcmeventCommand as playerPcmeventCommand,
  siglusVoicePlaybackRate as playerVoicePlaybackRate,
} from '../dist/engines/siglus/player.js';

// Node can expose a localStorage getter without a configured storage file.
if (!globalThis.localStorage) {
  const store = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, String(value)),
    },
  });
}

function makeState(overrides = {}) {
  const log = [];
  const tracks = new Set(['theme', 'rain', 'bgm01', 'track']);
  const audio = {
    stop: (...args) => log.push(['stop', ...args]),
    pauseBgm: (...args) => log.push(['pauseBgm', ...args]),
    resumeBgm: (...args) => log.push(['resumeBgm', ...args]),
    bgmName: () => 'theme',
    bgmStart: (...args) => log.push(['bgmStart', ...args]),
    readyBgm: async (...args) => log.push(['readyBgm', ...args]),
    isLoopingBgm: () => false,
    hasBgmTrack: (name) => tracks.has(String(name).toLowerCase()),
    channelLevel: (channel) => {
      log.push(['channelLevel', channel]);
      return 42;
    },
    setChannelLevel: (...args) => log.push(['setChannelLevel', ...args]),
    channelState: () => 0,
    bgmPlayPosition: () => 1234,
    fadeRemaining: () => 0,
    channelRemainingMs: () => 0,
    isPending: () => false,
    pcm: async (...args) => log.push(['pcm', ...args]),
    pcmStart: (...args) => log.push(['pcmStart', ...args]),
    pausePcm: (...args) => log.push(['pausePcm', ...args]),
    resumePcm: (...args) => log.push(['resumePcm', ...args]),
    effect: async (...args) => log.push(['effect', ...args]),
    effectDurationMs: async () => 0,
    effectStart: (...args) => log.push(['effectStart', ...args]),
    voice: async (...args) => log.push(['voice', ...args]),
    voiceStart: (...args) => log.push(['voiceStart', ...args]),
    characterEnabled: (group) => group === 2,
    characterLevel: (group) => 90 + group,
    setCharacterEnabled: (...args) => log.push(['setCharacterEnabled', ...args]),
    setCharacterLevel: (...args) => log.push(['setCharacterLevel', ...args]),
  };
  const state = {
    audio,
    game: {
      config: new Map([
        ['BGM.000', '"Theme", "theme", 48000, 480000, 96000'],
        ['BGM.001', '"Rain", "rain", 48000, 480000, 96000'],
        ['SE.007', '"click"'],
      ]),
      saveKey: 'siglus-test-audio-dispatch',
    },
    bgmListened: new Set(),
    pcmEvents: new Map(),
    controller: new AbortController(),
    delay: async () => 0,
    readFlags: new Map(),
    pageReadFlags: [],
    pageVoices: [],
    readSkipEnabled: true,
    voiceMode: 0,
    voiceSpeedSwitches: [false, false, false],
    voiceSpeedRate: 100,
    autoEnabled: false,
    scriptAutoMode: false,
    lastKoeNo: -1,
    lastKoeChar: -1,
    skipping: false,
    skipUnread: false,
    ...overrides,
  };
  return {state, log, audio};
}

const cmd = (args, named = [], extra = {}) => ({
  path: [42, 0],
  args,
  named,
  scene: 'main',
  line: 1,
  offset: 0,
  ...extra,
});

test('audio-dispatch: player.ts re-exports the extracted helpers (identity)', () => {
  assert.equal(playerBgmCommand, executeSiglusBgmCommand);
  assert.equal(playerPcmeventCommand, executeSiglusPcmeventCommand);
  assert.equal(playerVoicePlaybackRate, siglusVoicePlaybackRate);
});

test('audio-dispatch bgm: stop/pause default to 100ms, explicit zero preserved (0x563ce0)', async () => {
  const {state, log} = makeState();
  assert.equal(await executeSiglusBgmCommand(state, 4, cmd([])), 0);
  assert.equal(await executeSiglusBgmCommand(state, 10, cmd([])), 0);
  assert.equal(await executeSiglusBgmCommand(state, 4, cmd([0])), 0);
  assert.equal(await executeSiglusBgmCommand(state, 4, cmd([250])), 0);
  assert.deepEqual(log, [
    ['stop', 'bgm', 100],
    ['pauseBgm', 100],
    ['stop', 'bgm', 0],
    ['stop', 'bgm', 250],
  ]);
});

test('audio-dispatch bgm: play wait_flag (named2) forces loop=false and waits (0x563ce0/0x60dba0)', async () => {
  const {state, log} = makeState({
    waitAudio: async (channel, skippable) => {
      log.push(['waitAudio', channel, skippable]);
      return 7;
    },
  });
  state.recordBgmListened = (name) => log.push(['recordBgmListened', name]);
  const result = await executeSiglusBgmCommand(state, 0, cmd(['track', 1], [2]));
  assert.equal(result, 7);
  assert.deepEqual(log[0], ['recordBgmListened', 'track']);
  assert.deepEqual(log[1], ['bgmStart', 'track', false, 0, 0, 0, -1]);
  assert.deepEqual(log[2], ['waitAudio', 'bgm', false]);
});

test('audio-dispatch bgm: duplicate named args are last-wins (native scan 0x563db1)', async () => {
  const {state, log} = makeState();
  // named(1) loop twice: 0 then 1 -> loop=true (last occurrence wins).
  await executeSiglusBgmCommand(state, 0, cmd(['track', 0, 1], [1, 1]));
  assert.equal(log[0][2], true, 'last named(1) enables loop');
  // named(5) fade slot twice: 111 then 222 -> fadeOut is the last.
  log.length = 0;
  await executeSiglusBgmCommand(state, 1, cmd(['track', 111, 222], [5, 5]));
  assert.equal(log[0][4], 222, 'last named(5) is the old-track fade');
});

test('audio-dispatch bgm: same looping track re-play is a no-op (0x60dba0 disc-066)', async () => {
  const {state, log} = makeState();
  state.audio.isLoopingBgm = (name) => name.toLowerCase() === 'theme';
  assert.equal(await executeSiglusBgmCommand(state, 0, cmd(['THEME', 300])), 0);
  assert.deepEqual(log, []);
});

test('audio-dispatch bgm: ready member16 default fade 100 / member17 arg2 (0x563fee/0x564103)', async () => {
  const {state, log} = makeState();
  await executeSiglusBgmCommand(state, 16, cmd(['theme']));
  await executeSiglusBgmCommand(state, 16, cmd(['theme', 250]));
  await executeSiglusBgmCommand(state, 17, cmd(['theme', 4000, 100]));
  await executeSiglusBgmCommand(state, 17, cmd(['theme', 4000]));
  assert.deepEqual(log, [
    ['readyBgm', 'theme', true, 100, -1],
    ['readyBgm', 'theme', true, 250, -1],
    ['readyBgm', 'theme', false, 100, -1],
    ['readyBgm', 'theme', false, 0, -1],
  ]);
});

test('audio-dispatch bgm: resume named0 delay is last-wins with negative clamp (0x5641a0/0x5641c1)', async () => {
  const {state, log} = makeState();
  await executeSiglusBgmCommand(state, 11, cmd([50, 300, -5], [0, 0]));
  await executeSiglusBgmCommand(state, 11, cmd([50, -5], [0]));
  assert.deepEqual(log, [
    ['resumeBgm', 50, 0],
    ['resumeBgm', 50, 0],
  ]);
  log.length = 0;
  await executeSiglusBgmCommand(state, 11, cmd([50, 700], [0]));
  assert.deepEqual(log, [['resumeBgm', 50, 700]]);
});

test('audio-dispatch bgm: queries and volume forms (positional fade rules)', async () => {
  const {state, log} = makeState();
  assert.equal(await executeSiglusBgmCommand(state, 13, cmd([])), 1234);
  assert.equal(await executeSiglusBgmCommand(state, 19, cmd([])), 'theme');
  assert.equal(await executeSiglusBgmCommand(state, 9, cmd([])), 42);
  await executeSiglusBgmCommand(state, 7, cmd([500], [0]));
  assert.deepEqual(
    log.at(-1),
    ['setChannelLevel', 'bgm', 255, 0],
    'named-only volume fade is instant',
  );
});

test('audio-dispatch pcmch: stop default fade with named-only arg (0x564ab2)', async () => {
  const {state, log} = makeState();
  await executeSiglusPcmchCommand(state, 3, 5, cmd([], []));
  await executeSiglusPcmchCommand(state, 3, 5, cmd([0], [0]));
  await executeSiglusPcmchCommand(state, 3, 5, cmd([250], []));
  assert.deepEqual(log, [
    ['stop', 'pcm3', 100],
    ['stop', 'pcm3', 100],
    ['stop', 'pcm3', 250],
  ]);
});

test('audio-dispatch pcmch: volumeType clamp is sequential retain-prev (0x5645e5)', async () => {
  const {state, log} = makeState();
  const play = (args, named) => executeSiglusPcmchCommand(state, 1, 0, cmd(args, named));
  await play(['wind', 99], [3]);
  assert.equal(log.at(-1)[2].volumeType, 2, 'out-of-range only -> default 2');
  await play(['wind', 5, 99], [3, 3]);
  assert.equal(log.at(-1)[2].volumeType, 5, 'valid then invalid retains valid');
  await play(['wind', 99, 7], [3, 3]);
  assert.equal(log.at(-1)[2].volumeType, 7, 'invalid then valid takes valid');
  await play(['wind', -1], [3]);
  assert.equal(log.at(-1)[2].volumeType, -1, 'lower bound -1 accepted');
  await play(['wind', 31], [3]);
  assert.equal(log.at(-1)[2].volumeType, 31, 'upper bound 31 accepted');
});

test('audio-dispatch pcmch: resource precedence file > bgm > koe > se and ready leaf (0x56465e)', async () => {
  const {state, log} = makeState();
  state.recordBgmListened = (name) => log.push(['recordBgmListened', name]);
  await executeSiglusPcmchCommand(state, 1, 0, cmd(['alias'], [10]));
  assert.equal(log.at(-1)[2].resource, 'alias');
  assert.equal(log.at(-1)[2].bgmName, 'alias');
  await executeSiglusPcmchCommand(state, 1, 0, cmd(['file.wav', 'alias'], [10]));
  assert.equal(log.at(-1)[2].resource, 'file.wav', 'positional file beats named bgm');
  await executeSiglusPcmchCommand(state, 1, 0, cmd([42, 7], [8, 9]));
  assert.equal(log.at(-1)[2].resource, 42, 'koe_no beats se_no');
  await executeSiglusPcmchCommand(state, 1, 0, cmd([7], [9]));
  assert.equal(log.at(-1)[2].resource, 'click', 'se_no resolves through Gameexe SE.007');
  log.length = 0;
  await executeSiglusPcmchCommand(state, 2, 16, cmd(['theme'], []));
  assert.deepEqual(
    log,
    [['pcm', 2, log[0][2], true, 0]].map(([a, b, c, d, e]) => [a, b, c, d, e]),
  );
  assert.equal(log[0][2].loop, true, 'ready_loop opcode16 loops');
  assert.equal(log[0][2].resource, 'theme');
});

test('audio-dispatch pcmch: named wait_flag waits after pcmStart (0x5644d0)', async () => {
  const {state, log} = makeState({
    waitAudio: async (channel, skippable) => {
      log.push(['waitAudio', channel, skippable]);
      return 0;
    },
  });
  await executeSiglusPcmchCommand(state, 2, 0, cmd(['wind', 1, 1], [1, 5]));
  const start = log.find(([op]) => op === 'pcmStart');
  assert.equal(start[1], 2);
  assert.equal(start[2].bgmFadeTarget, true, 'named(5) is the fade-target byte (+0xee)');
  assert.deepEqual(log.at(-1), ['waitAudio', 'pcm2', false]);
});

test('audio-dispatch pcmevent: named mapping, check, and stop fade rules (0x5652f0)', async () => {
  const {state} = makeState();
  const started = await executeSiglusPcmeventCommand(
    state,
    0,
    0,
    cmd([1, ['rain', 10, 20], 99, 1, 1], [3, 4, 11]),
  );
  assert.equal(started, 0);
  const config = state.pcmEvents.get(0)?.config;
  assert.equal(config.mode, 'oneshot');
  assert.equal(config.pcmchNo, 1);
  assert.equal(config.options.volumeType, 2, 'named(3)=99 out of range -> 2 (0x5655af)');
  assert.equal(config.options.bgmFadeTarget, true, 'named(4) sets fade target');
  assert.equal(config.options.bgmFadeSource, false, 'named(11) is not fade source');
  assert.equal(config.options.addClipDuration, true, 'named(11) gates clip duration (+0xb4)');
  assert.deepEqual(config.entries, [{file: 'rain', minTime: 10, maxTime: 20, probability: 1}]);
  assert.equal(await executeSiglusPcmeventCommand(state, 0, 5, cmd([])), 1);
  stopSiglusPcmEvent(state, 0, false);
  assert.equal(await executeSiglusPcmeventCommand(state, 0, 5, cmd([])), 0);

  await executeSiglusPcmeventCommand(state, 0, 0, cmd([1, ['rain'], 1, 1], [4, 12]));
  const config12 = state.pcmEvents.get(0)?.config;
  assert.equal(config12.options.bgmFadeSource, true, 'named(12) is fade source (+0xb2)');
  assert.equal(config12.options.addClipDuration, false);
  // op3 stop: arg0=0 resets without fading the channel.
  const stops = [];
  state.audio.stop = (...args) => stops.push(args);
  assert.equal(await executeSiglusPcmeventCommand(state, 0, 3, cmd([0])), 0);
  assert.deepEqual(stops, []);
  assert.equal(state.pcmEvents.has(0), false);
});

test('audio-dispatch pcmevent: random entry layout [file, prob, min, max] (opens 0x5652f0)', async () => {
  const {state} = makeState();
  await executeSiglusPcmeventCommand(state, 2, 2, cmd([3, ['a', 100, 30, 30]], []));
  const config = state.pcmEvents.get(2)?.config;
  stopSiglusPcmEvent(state, 2, false);
  assert.equal(config.mode, 'random');
  assert.deepEqual(config.entries, [{file: 'a', minTime: 30, maxTime: 30, probability: 100}]);
});

test('audio-dispatch pcmevent: start helpers reset prior slot without fade, cancel fades 100ms', async () => {
  const {state, log} = makeState();
  startSiglusPcmEventSequence(state, 1, 2, [{file: 'x', minTime: 0, maxTime: 0}], {}, false);
  assert.equal(state.pcmEvents.has(1), true);
  // Re-starting the same slot cancels the prior event silently (0x607130 reset).
  startSiglusPcmEventRandom(state, 1, 2, [{file: 'y', minTime: 0, maxTime: 0, probability: 1}], {});
  assert.deepEqual(
    log.filter(([op]) => op === 'stop'),
    [],
  );
  stopSiglusPcmEvent(state, 1, true);
  assert.deepEqual(
    log.filter(([op]) => op === 'stop'),
    [['stop', 'pcm2', 100]],
  );
});

test('audio-dispatch bgmtable: count/check/set/set_all persist listened state (0x5501e6 family)', async (t) => {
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
  const {state} = makeState();
  assert.equal(executeSiglusBgmtableCommand(state, 0, cmd([])), 2, 'two BGM.* config keys');
  assert.equal(
    executeSiglusBgmtableCommand(state, 1, cmd(['missing'])),
    -1,
    'unknown track -> -1 (0x550247)',
  );
  assert.equal(executeSiglusBgmtableCommand(state, 1, cmd(['THEME'])), 0);
  assert.equal(executeSiglusBgmtableCommand(state, 2, cmd(['missing', 1])), 0);
  assert.equal(state.bgmListened.has('missing'), false, 'set guards on track lookup (0x5501b2)');
  assert.equal(executeSiglusBgmtableCommand(state, 2, cmd(['THEME', 1])), 0);
  assert.equal(executeSiglusBgmtableCommand(state, 1, cmd(['theme'])), 1);
  assert.ok(JSON.parse(saved.get('siglus-test-audio-dispatch:bgmtable')).includes('theme'));
  executeSiglusBgmtableCommand(state, 4, cmd([0]));
  assert.equal(state.bgmListened.size, 0, 'set_all(0) clears every declared track');
  executeSiglusBgmtableCommand(state, 4, cmd([1]));
  assert.deepEqual(
    [...state.bgmListened].sort(),
    ['rain', 'theme'],
    'set_all(1) marks all declared tracks',
  );
});

test('audio-dispatch koe: messageVoice records read flags/latest koe even when muted (0x659930)', async () => {
  const {state, log} = makeState({voiceMode: 1});
  const result = await executeSiglusMessageVoice(state, cmd([5005], [], {readFlag: 8}), 9, 3);
  assert.equal(result, 0);
  assert.deepEqual(log, [], 'koe_mode=1 suppresses playback (0x659976/0x62f190)');
  assert.equal(state.lastKoeNo, 5005);
  assert.equal(state.lastKoeChar, -1);
  assert.deepEqual(state.pageVoices, [{id: 5005, character: undefined}]);
  assert.deepEqual(state.pageReadFlags, [{scene: 'main', flag: 8}]);
  assert.equal(state.readSkipEnabled, false, 'unread cue disables read-skip (0x65995e)');

  // Native 0x659a3e: scriptHistoryRecordingDisabled (64.34) skips recording into pageVoices.
  state.pageVoices = [];
  state.scriptHistoryRecordingDisabled = true;
  await executeSiglusMessageVoice(state, cmd([5006, 2], [], {readFlag: 9}), 9, 3);
  assert.deepEqual(state.pageVoices, [], 'history-recording-off skips pageVoices capture');
  assert.equal(state.lastKoeNo, 5006, 'latest voice id still updates for replay');
});

test('audio-dispatch koe: named(1) bypasses skip suppression, named(0) arms auto bypass (0x659976/0x6599f8)', async () => {
  const {state, log} = makeState({skipping: true});
  await executeSiglusMessageVoice(state, cmd([5001, 2, 1, 1], [1, 0]), 9, 4);
  assert.deepEqual(log, [['voiceStart', 5001, 'voice', 2, undefined, 1]]);
  assert.equal(state.voiceAutoWaitBypassWindow, 4);
  log.length = 0;
  await executeSiglusMessageVoice(state, cmd([5002], []), 9, 4);
  assert.deepEqual(log, [], 'without named(1) a skipping cue stays silent');
});

test('audio-dispatch koe: voicePlaybackRate switches and exkoe named speed (0x6599ae/0x60e7a0)', async () => {
  const {state, log} = makeState();
  assert.equal(siglusVoicePlaybackRate(state), 1);
  state.voiceSpeedSwitches = [true, false, false];
  state.voiceSpeedRate = 150;
  assert.equal(siglusVoicePlaybackRate(state), 1.5, 'normal mode uses switch[0]');
  state.autoEnabled = true;
  state.voiceSpeedSwitches = [true, true, false];
  assert.equal(siglusVoicePlaybackRate(state), 1.5, 'auto mode uses switch[1]');
  state.voiceSpeedSwitches = [true, false, false];
  assert.equal(siglusVoicePlaybackRate(state), 1, 'auto mode switch[1] off -> 1.0x');
  state.autoEnabled = false;
  await executeSiglusKoeCommand(state, 87, cmd([1005, 1], [4]), 0);
  assert.deepEqual(log.at(-1), ['voiceStart', 1005, 'voice', undefined, undefined, 1.5]);
});

test('audio-dispatch koe: koe_stop default fade, check, and volume cases (0x54fc20)', async () => {
  const {state, log} = makeState();
  assert.equal(await executeSiglusKoeCommand(state, 68, cmd([]), 0), 0);
  assert.equal(await executeSiglusKoeCommand(state, 68, cmd([0]), 0), 0);
  assert.equal(await executeSiglusKoeCommand(state, 69, cmd([]), 0), 0);
  assert.equal(await executeSiglusKoeCommand(state, 155, cmd([]), 0), 42);
  await executeSiglusKoeCommand(state, 152, cmd([128, 500]), 0);
  await executeSiglusKoeCommand(state, 153, cmd([500]), 0);
  assert.deepEqual(log, [
    ['stop', 'voice', 100],
    ['stop', 'voice', 0],
    ['channelLevel', 'voice'],
    ['setChannelLevel', 'voice', 128, 500],
    ['setChannelLevel', 'voice', 255, 500],
  ]);
});

test('audio-dispatch chrkoe: syscom character controls delegate to the mixer', async () => {
  const {state, log} = makeState();
  assert.equal(executeSiglusChrkoeCommand(state, 145, [2]), 1);
  assert.equal(executeSiglusChrkoeCommand(state, 145, [1]), 0);
  assert.equal(executeSiglusChrkoeCommand(state, 188, [3]), 93);
  assert.equal(executeSiglusChrkoeCommand(state, 143, [2, 0]), 0);
  assert.equal(executeSiglusChrkoeCommand(state, 144, [2]), 0);
  assert.equal(executeSiglusChrkoeCommand(state, 186, [2, 120]), 0);
  assert.equal(executeSiglusChrkoeCommand(state, 187, [2]), 0);
  assert.equal(executeSiglusChrkoeCommand(state, 999, []), undefined);
  assert.deepEqual(log, [
    ['setCharacterEnabled', 2, false],
    ['setCharacterEnabled', 2, undefined],
    ['setCharacterLevel', 2, 120],
    ['setCharacterLevel', 2, undefined],
  ]);
});

test('audio-dispatch pcm root43: play starts effect, stop fades 100ms', async () => {
  const {state, log} = makeState();
  assert.equal(executeSiglusPcmCommand(state, 0, cmd(['hit'])), 0);
  assert.equal(executeSiglusPcmCommand(state, 1, cmd([])), 0);
  assert.equal(executeSiglusPcmCommand(state, 9, cmd([])), undefined);
  assert.deepEqual(log, [
    ['effectStart', 'pcm', 'hit'],
    ['stop', 'pcm', 100],
  ]);
});

test('audio-dispatch wait: core wait polls channel state through delay', async () => {
  let states = 0;
  const delays = [];
  const {state} = makeState({
    delay: async (ms, skippable) => {
      delays.push([ms, skippable]);
      return 0;
    },
  });
  state.audio.channelState = () => (++states <= 2 ? 1 : 0);
  state.audio.channelRemainingMs = () => 50;
  assert.equal(await waitSiglusAudio(state, 'voice', true), 0);
  assert.deepEqual(delays, [
    [50, true],
    [50, true],
  ]);
});

test('audio-dispatch voice safe: missing-voice tolerance and koe_mode gate', async () => {
  const {state} = makeState();
  state.audio.voice = async () => {
    throw new Error('decode');
  };
  await assert.rejects(playSiglusVoiceSafe(state, 1, 'voice'), /decode/);
  state.audio.voice = async () => {};
  assert.equal(await playSiglusVoiceSafe(state, 1, 'voice'), true);
  state.voiceMode = 1;
  assert.equal(await playSiglusVoiceSafe(state, 1, 'voice'), false);
});

test('audio-dispatch record: only declared tracks persist (bgmtable guard)', async (t) => {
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
  const {state} = makeState();
  recordSiglusBgmListened(state, 'unlisted_file');
  assert.equal(saved.size, 0);
  recordSiglusBgmListened(state, 'RAIN');
  assert.deepEqual([...state.bgmListened], ['rain']);
  assert.ok(JSON.parse(saved.get('siglus-test-audio-dispatch:bgmtable')).includes('rain'));
  recordSiglusBgmListened(state, 'rain');
  assert.equal(saved.size, 1, 'already-listened tracks are not re-persisted on record');
});

test('audio-dispatch plain-object .call(): SiglusPlayer wrappers work on literal receivers', async () => {
  const {state, log} = makeState({voiceSpeedSwitches: [true, false, false], voiceSpeedRate: 200});
  const plain = {
    stagePath: (path) => path,
    audio: state.audio,
    voiceMode: 0,
    voiceSpeedSwitches: [true, false, false],
    voiceSpeedRate: 200,
    autoEnabled: false,
    scriptAutoMode: false,
    pcmEvents: new Map(),
    controller: state.controller,
  };
  assert.equal(SiglusPlayer.prototype.voicePlaybackRate.call(plain), 2);
  assert.equal(await SiglusPlayer.prototype.playVoiceSafe.call(plain, 77, 'voice', 1, 1.5), true);
  plain.voiceMode = 1;
  assert.equal(await SiglusPlayer.prototype.playVoiceSafe.call(plain, 77, 'voice'), false);
  plain.voiceMode = 0;
  SiglusPlayer.prototype.stopPcmEvent.call(plain, 0, false);
  // command() borrowed onto a plain literal: bgm stop needs only stagePath + audio.
  const stops = [];
  const literal = {
    stagePath: (path) => path,
    audio: {
      stop: (...args) => stops.push(args),
      pauseBgm: (...args) => stops.push(['pause', ...args]),
    },
  };
  assert.equal(
    await SiglusPlayer.prototype.command.call(literal, {path: [42, 4], args: [], named: []}),
    0,
  );
  assert.deepEqual(stops, [['bgm', 100]]);
  assert.deepEqual(
    log.filter(([op]) => op === 'voice'),
    [['voice', 77, 'voice', 1, undefined, 1.5]],
  );
});
