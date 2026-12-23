import assert from 'node:assert/strict';
import {test} from 'node:test';
import {BlobSource} from '../dist/core/source.js';
import {SiglusAudio, siglusVolumeGain} from '../dist/engines/siglus/audio.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {SiglusVm} from '../dist/engines/siglus/vm.js';
import {ovkIndex} from '../dist/formats/siglus/sound.js';

test('a save sound can finish decoding while a button sound starts on another voice', async () => {
  const started = [];
  let finishSave;
  const save = new Promise((resolve) => {
    finishSave = resolve;
  });
  const audio = Object.assign(Object.create(SiglusAudio.prototype), {
    nextSeVoice: 0,
    playing: new Map(),
    fadeEnds: new Map(),
    pendingPlayback: new Map(),
    pendingPromises: new Map(),
    context: {currentTime: 0},
    effectBuffer: (name) => (name === 'save' ? save : Promise.resolve({duration: 0.25})),
    start: (voice, _buffer, kind, {resource}) => started.push([voice, kind, resource]),
  });
  const pendingSave = audio.effect('se', 'save');
  await audio.effect('se', 'button');
  assert.equal(audio.channelState('se'), 1);
  finishSave({duration: 0.4});
  await pendingSave;
  assert.deepEqual(started, [
    ['se:1', 'SE', 'button'],
    ['se:0', 'SE', 'save'],
  ]);
  assert.equal(audio.channelState('se'), 0);
});

function mockAudio(t, files, config = [], localStorage) {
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
    '',
  );
  t.after(() => audio.dispose());
  return {audio, context};
}

test('disc-128: channel volume getters retain the script value and gain uses the clamped value', async (t) => {
  const {audio} = mockAudio(t, []);
  audio.setLevel('ALL', 128);
  const player = Object.assign(Object.create(SiglusPlayer.prototype), {
    game: {config: new Map()},
    audio,
  });
  const call = (path, ...args) => player.command({path, args, named: []});
  for (const [channel, kind, set, get] of [
    ['bgm', 'BGM', [42, 6], [42, 9]],
    ['pcm3', 'PCM', [44, -1, 3, 13], [44, -1, 3, 12]],
    ['se', 'SE', [45, 1], [45, 4]],
    ['voice', 'KOE', [152], [155]],
  ]) {
    await call(set, 400);
    assert.equal(await call(get), 400, channel);
    const mix = audio.volume(kind);
    assert.equal(audio.playbackVolume(channel, kind), siglusVolumeGain(mix), channel);
    await call(set, -10);
    assert.equal(await call(get), -10, channel);
    assert.equal(audio.playbackVolume(channel, kind), 0, channel);
  }
  // #52: stepwise trunc-by-255 integer pipeline (0x681d30): ALL=255, BGM=200,
  // channel=200 -> trunc255(200*200) = 156, not the float product.
  audio.setLevel('ALL', 255);
  audio.setLevel('BGM', 200);
  audio.setChannelLevel('bgm', 200, 0);
  assert.equal(audio.playbackVolume('bgm', 'BGM'), siglusVolumeGain(156 / 255));
  const saved = audio.pcmCheckpoint();
  assert.deepEqual(saved, [{channel: 3, level: -10}]);
  await audio.restorePcm(saved);
  assert.equal(await call([44, -1, 3, 12]), -10);
  // #117: fades follow the positional form (al_id), not raw args[].
  const callN = (path, args, named = []) => player.command({path, args, named});
  await callN([44, -1, 3, 13], [128, 500], [0]);
  assert.equal(await call([44, -1, 3, 12]), 128, 'level from arg0');
  assert.equal(audio.fadeRemaining('pcm3'), 0, 'named(0)=500 is not the fade (al0 instant)');
  await callN([42, 7], [500], [0]);
  assert.equal(audio.fadeRemaining('bgm'), 0, 'BGM 255 named-only is instant');
  await callN([45, 3], [500], [0]);
  assert.equal(audio.fadeRemaining('se'), 0, 'SE mute named-only is instant');
});

test('pcmch stop with named-only arg uses the default 100ms fade (#117)', async (t) => {
  const {audio} = mockAudio(t, [['wav/chime.nwa', source(rawNwa(16, [0, 100]))]]);
  const player = Object.assign(Object.create(SiglusPlayer.prototype), {
    game: {config: new Map()},
    audio,
  });
  await audio.pcm(3, {resource: 'chime'}, false);
  await player.command({path: [44, -1, 3, 5], args: [0], named: [0]});
  const remaining = audio.fadeRemaining('pcm3');
  assert.ok(remaining > 90 && remaining <= 100, `default fade 100ms, got ${remaining}`);
});

test('BGM resume retains the fading branch and honors delayed resume (#118)', async (t) => {
  const {audio, context} = mockAudio(
    t,
    [['bgm/theme.ogg', source(vorbisHeader(48000))]],
    [['BGM.000', '"theme", "theme", 48000, 480000, 96000']],
  );
  context.currentTime = 20;
  await audio.bgm('theme');
  context.currentTime = 22;
  audio.stop('bgm', 5000);
  assert.equal(audio.channelState('bgm'), 2, 'fading');
  audio.resumeBgm(1000, 0);
  assert.equal(audio.channelState('bgm'), 1, 'resume during fade restarts playback');
  assert.equal(audio.bgmPlayPosition(), 144000, 'cursor at (1+2)s at resume');
  audio.pauseBgm(100);
  audio.resumeBgm(200, 5000);
  assert.equal(audio.playing.get('bgm'), undefined, 'delayed resume not started yet');
  const cp = audio.bgmCheckpoint();
  assert.equal(cp.pendingResume, true);
  assert.equal(cp.resumeFadeMs, 200);
  assert.ok(cp.resumeDelayMs > 4900 && cp.resumeDelayMs <= 5000, `delay ${cp.resumeDelayMs}`);
  context.currentTime = 27.5;
  audio.processPendingBgmResume();
  assert.ok(audio.playing.get('bgm'), 'delayed resume fired at due time');
});

test('character volume and enable controls use Gameexe defaults and group bounds', async (t) => {
  const storage = new Map([
    [
      '',
      JSON.stringify({
        characters: [
          [2, 30],
          [12, 100],
        ],
        mutedCharacters: [2, 12],
      }),
    ],
  ]);
  const {audio} = mockAudio(
    t,
    [],
    [
      ['CHRKOE.CNT', '3'],
      ['CHRKOE.001', '"Muted, by default", 1, "", 0, 95, (17)'],
      ['CHRKOE.002', '"Legacy group", 1, "", (21)'],
    ],
    {
      getItem: (key) => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
    },
  );
  const player = Object.assign(Object.create(SiglusPlayer.prototype), {
    game: {config: new Map()},
    audio,
    saves: new Map(),
    quickSaves: new Map(),
  });
  const call = (member, ...args) => player.command({path: [63, member], args, named: []});

  assert.equal(await call(145, 1), 0);
  assert.equal(await call(188, 1), 95);
  assert.equal(await call(145, 2), 0);
  assert.equal(await call(188, 2), 30);
  await call(143, 1, 1);
  await call(186, 1, 120);
  assert.equal(audio.characterEnabled(1), true);
  assert.equal(audio.characterLevel(1), 120);
  assert.deepEqual(JSON.parse(storage.get('')).characterSwitches, [
    [2, false],
    [1, true],
  ]);
  await call(144, 1);
  await call(187, 1);
  await call(144, 2);
  await call(187, 2);
  assert.equal(audio.characterEnabled(1), false);
  assert.equal(audio.characterLevel(1), 95);
  assert.equal(audio.characterEnabled(2), true);
  assert.equal(audio.characterLevel(2), 255);
  const saved = storage.get('');
  await call(143, 12, 1);
  await call(186, -1, 120);
  assert.equal(await call(145, 12), 0);
  assert.equal(await call(188, -1), 0);
  assert.equal(storage.get(''), saved);
});

test('voice and PCM playback use only explicitly assigned character groups', async (t) => {
  const {audio} = mockAudio(
    t,
    [],
    [
      ['CHRKOE.CNT', '3'],
      ['CHRKOE.002', '"Group 2", 1, "", (17)'],
    ],
  );
  const started = [];
  audio.voiceBuffer = async () => ({duration: 1});
  audio.start = (_channel, _buffer, _kind, options) => started.push(options.character);

  await audio.voice(900, 'voice', 2);
  await audio.voice(901, 'voice', 17);
  audio.preparedPcm.set('pcm1', {source: {resource: 902, character: 2}, buffer: {}});
  audio.resumePcm(1);
  audio.preparedPcm.set('pcm1', {source: {resource: 903, character: 17}, buffer: {}});
  audio.resumePcm(1);
  assert.deepEqual(started, [undefined, 2, undefined, 2]);
});

test('pcm pause/resume preserves absolute position across segments (#23)', async (t) => {
  const {audio, context} = mockAudio(t, []);
  audio.effectBuffer = async () => ({duration: 10, sampleRate: 48000, length: 480000});
  await audio.pcm(1, {resource: 'x.wav', loop: false});
  assert.deepEqual(context.sources.at(-1).started, [10, 0]);
  context.currentTime = 12;
  audio.pausePcm(1, 0);
  assert.equal(audio.preparedPcm.get('pcm1').start, 2, 'first pause folds elapsed into start');
  audio.resumePcm(1, 0);
  assert.deepEqual(
    context.sources.at(-1).started,
    [12, 2],
    'resume continues at absolute position 2s',
  );
  context.currentTime = 13;
  audio.pausePcm(1, 0);
  assert.equal(
    audio.preparedPcm.get('pcm1').start,
    3,
    'second pause accumulates (native branch cursor is retained, 0x6f3120)',
  );
  audio.resumePcm(1, 0);
  assert.deepEqual(context.sources.at(-1).started, [13, 3]);

  // Bgm-sourced pcmch: configured track start (2s) and loopEnd survive pause/resume.
  audio.loadBgm = async () => ({
    name: 'theme',
    buffer: {duration: 20, sampleRate: 48000, length: 960000},
    loop: false,
    loopStart: 0,
    loopEnd: 10,
    start: 2,
    sourceRate: 48000,
  });
  context.currentTime = 20;
  await audio.pcm(2, {resource: 'theme', bgmName: 'theme', loop: false});
  assert.deepEqual(
    context.sources.at(-1).started,
    [20, 2, 8],
    'bgm-sourced play starts at track start (loopEnd-start=8)',
  );
  context.currentTime = 21;
  audio.pausePcm(2, 0);
  const prepared = audio.preparedPcm.get('pcm2');
  assert.equal(prepared.start, 3, 'bgm offset folded into absolute pause position');
  assert.equal(prepared.bgm.loopEnd, 10, 'bgm loopEnd retained');
  audio.resumePcm(2, 0);
  assert.deepEqual(
    context.sources.at(-1).started,
    [21, 3, 7],
    'resume continues at 3s for remaining 7s',
  );
  context.currentTime = 22;
  audio.pausePcm(2, 0);
  assert.equal(audio.preparedPcm.get('pcm2').start, 4, 'bgm-sourced second pause accumulates');
});

function source(bytes) {
  return new BlobSource(new Blob([bytes]));
}

function rawNwa(bits, samples, channels = 1) {
  const size = samples.length * (bits / 8);
  const nwa = new Uint8Array(44 + size);
  const head = new DataView(nwa.buffer);
  head.setUint16(0, channels, true);
  head.setUint16(2, bits, true);
  head.setUint32(4, 48000, true);
  head.setInt32(8, -1, true);
  head.setUint32(20, size, true);
  head.setUint32(28, samples.length, true);
  if (bits === 8) nwa.set(samples, 44);
  else samples.forEach((sample, index) => head.setInt16(44 + 2 * index, sample, true));
  return nwa;
}

function vorbisHeader(rate) {
  const ogg = new Uint8Array(44);
  ogg.set(new TextEncoder().encode('OggS'));
  ogg.set([1, 16], 26);
  new DataView(ogg.buffer).setUint32(40, rate, true);
  return ogg;
}

test('a failed BGM replacement leaves the playing track available and can be retried', async (t) => {
  const {audio} = mockAudio(t, [['bgm/theme.ogg', source(vorbisHeader(48000))]]);
  await audio.bgm('theme');
  await assert.rejects(audio.bgm('missing'));
  assert.equal(audio.bgmName(), 'theme');
  assert.equal(audio.root.dataset.bgm, 'theme');
  audio.files.set('bgm/missing.ogg', source(vorbisHeader(48000)));
  await audio.bgm('missing');
  assert.equal(audio.bgmName(), 'missing');
});

test('a BGM prepare supersedes an in-flight play and is cancelled by reset', async (t) => {
  const {audio, context} = mockAudio(t, []);
  const track = {
    name: 'theme',
    buffer: context.createBuffer(1, 48000, 48000),
    loop: true,
    start: 0,
    loopStart: 0,
    loopEnd: 1,
    sourceRate: 48000,
  };
  const pending = new Map();
  audio.loadBgm = (name) => new Promise((resolve) => pending.set(name, resolve));
  const playing = audio.bgm('old');
  const preparing = audio.readyBgm('theme', true);
  pending.get('old')({...track, name: 'old'});
  await playing;
  assert.equal(context.sources.length, 0);

  audio.resetPlayback();
  pending.get('theme')(track);
  await preparing;
  assert.equal(audio.bgmCheckpoint(), undefined);
  audio.resumeBgm();
  assert.equal(context.sources.length, 0);
});

test('non-looping PCM using a BGM alias stops at its configured end sample', async (t) => {
  const {audio, context} = mockAudio(
    t,
    [['bgm/shared.ogg', source(vorbisHeader(48000))]],
    [['BGM.000', '"excerpt", "shared", 48000, 144000, 96000']],
  );
  await audio.pcm(2, {resource: 'excerpt', bgmName: 'excerpt', loop: false});
  assert.deepEqual(context.sources.at(-1).started, [10, 1, 2]);
  assert.equal(audio.channelRemainingMs('pcm2'), 2000);
});

test('a checkpoint preserves a looping PCM request before its audio is decoded', async (t) => {
  const {audio, context} = mockAudio(t, []);
  const ambient = {resource: 'rain', loop: true};
  let finishDecode;
  audio.effectBuffer = () =>
    new Promise((resolve) => {
      finishDecode = resolve;
    });
  const starting = audio.pcm(2, ambient);
  const checkpoint = audio.pcmCheckpoint();
  audio.resetPlayback();
  const buffer = context.createBuffer(1, 48000, 48000);
  finishDecode(buffer);
  await starting;
  assert.deepEqual(checkpoint, [{channel: 2, level: 255, source: ambient}]);
  assert.equal(context.sources.length, 0);
  audio.effectBuffer = async () => buffer;
  await audio.restorePcm(checkpoint);
  assert.equal(context.sources.at(-1).loop, true);
});

test('starting and stopping voice leaves unrelated PCM gain ramps intact', async (t) => {
  const {audio, context} = mockAudio(t, [['bgm/theme.ogg', source(vorbisHeader(48000))]]);
  const buffer = context.createBuffer(1, 48000, 48000);
  audio.effectBuffer = async () => buffer;
  audio.voiceBuffer = async () => buffer;
  await audio.bgm('theme');
  await audio.pcm(2, {resource: 'rain', loop: true}, false, 1000);
  const ambient = context.gains[1];
  const originalRamp = [...ambient.events];
  await audio.voice(1);
  audio.stop('voice');
  assert.deepEqual(ambient.events, originalRamp);

  audio.setVoiceDuck(128);
  await audio.voice(2);
  assert.deepEqual(ambient.events, originalRamp);
  assert.ok(context.gains[0].events.some(([op, value]) => op === 'ramp' && value > 0 && value < 1));
});

test('Siglus restores scheduled tracks immediately and preserves their prepared state and levels', async (t) => {
  const ogg = vorbisHeader(48000);
  const {audio, context} = mockAudio(
    t,
    [
      ['bgm/theme.ogg', source(ogg)],
      ['bgm/legacy.owp', source(ogg.map((byte) => byte ^ 0x39))],
      ['wav/chime.nwa', source(rawNwa(16, [0]))],
    ],
    [['BGM.000', '"theme", "theme", 48000, 480000, 96000']],
  );
  const chime = {resource: 'chime', loop: false};
  await audio.pcm(3, chime, true);
  audio.setChannelLevel('pcm3', 128, 0);
  await audio.readyBgm('theme', false);
  assert.equal(context.sources.length, 0);
  assert.equal(audio.pcmCheckpoint()[0].ready, true);
  assert.equal(audio.bgmCheckpoint().ready, true);
  assert.equal(audio.channelState('bgm'), 0, 'prepared-not-started check is 0 (#85)');

  audio.resumePcm(3, 0, 500);
  audio.resumeBgm(0, 750);
  const pcm = audio.pcmCheckpoint();
  const bgm = audio.bgmCheckpoint();
  assert.deepEqual(pcm, [{channel: 3, level: 128, source: chime, pendingResume: true}]);
  assert.equal(bgm.pendingResume, true);
  context.currentTime = 10.75;
  audio.processPendingBgmResume(); // #118 delayed resume fires on tick
  assert.deepEqual(
    context.sources.map(({started}) => started),
    [
      [10.5, 0],
      [10.75, 1],
    ],
  );

  audio.resetPlayback();
  context.currentTime = 20;
  await audio.restoreBgm(bgm);
  await audio.restorePcm(pcm);
  assert.deepEqual(
    context.sources.slice(-2).map(({started}) => started),
    [
      [20, 1],
      [20, 0],
    ],
  );
  assert.deepEqual(audio.pcmCheckpoint(), [{channel: 3, level: 128}]);
  assert.equal(audio.bgmCheckpoint(), undefined);

  await audio.bgm('theme');
  context.currentTime = 22;
  audio.pauseBgm(0);
  assert.equal(audio.bgmPlayPosition(), 144000, 'paused cursor frozen at (1+2)s x 48000 (#85)');
  assert.equal(audio.channelState('bgm'), 1, 'paused branch retained (#85)');
  assert.equal(audio.bgmCheckpoint().ready, true);
  audio.resumeBgm();
  assert.deepEqual(context.sources.at(-1).started, [22, 3]);
  const fading = context.sources.at(-1);
  audio.stop('bgm', 500);
  assert.equal(fading.stopped, 22.5);
  assert.equal(audio.bgmCheckpoint(), undefined);
  assert.equal(audio.channelState('bgm'), 2);
  context.currentTime = 22.25;
  assert.equal(audio.bgmPlayPosition(), 156000, 'cursor advances during stop fade (#85)');
  context.currentTime = 22.5;
  assert.equal(audio.channelState('bgm'), 0);
  assert.equal(audio.bgmPlayPosition(), 0, 'stop-complete clears cursor (#85)');
  await audio.bgm('legacy');
  assert.equal(audio.bgmName(), 'legacy');
  assert.equal(audio.channelState('bgm'), 1);
});

test('Siglus BGM aliases share decoded audio and keep distinct source-rate sample ranges', async (t) => {
  const {audio, context} = mockAudio(
    t,
    [['bgm/shared.ogg', source(vorbisHeader(44100))]],
    [
      ['BGM.000', '"intro", "shared", 44100, 176400, 88200'],
      ['BGM.001', '"alt", "shared", 88200, 220500, 132300\t/alternate mix'],
    ],
  );
  await audio.bgm('intro');
  const intro = context.sources.at(-1);
  assert.deepEqual(intro.started, [10, 1]);
  assert.equal(intro.loopStart, 2);
  assert.equal(intro.loopEnd, 4);
  context.currentTime = 11;
  assert.equal(audio.bgmPlayPosition(), 88200);
  context.currentTime = 14;
  assert.equal(audio.bgmPlayPosition(), 132300);

  await audio.bgm('alt', false);
  const alt = context.sources.at(-1);
  assert.equal(alt.buffer, intro.buffer);
  assert.deepEqual(alt.started, [14, 2, 3]);
  assert.equal(alt.loopStart, 3);
  assert.equal(alt.loopEnd, 5);
  assert.equal(audio.channelRemainingMs('bgm'), 3000);

  await audio.bgm('intro', true, 0, 0, 0, 220500);
  assert.deepEqual(context.sources.at(-1).started, [14, 2]);
});

test('large NWA BGM schedules a bounded PCM window with a sample-exact loop', async (t) => {
  const frames = 6_000_000;
  const header = rawNwa(16, []);
  const view = new DataView(header.buffer);
  view.setUint32(20, frames * 2, true);
  view.setUint32(28, frames, true);
  const reads = [];
  const file = {
    size: 44 + frames * 2,
    async read(offset, length) {
      reads.push([offset, length]);
      if (offset === 0 && length === header.length) return header;
      const bytes = new Uint8Array(length);
      const pcm = new DataView(bytes.buffer);
      const start = (offset - 44) / 2;
      for (let i = 0; i < bytes.length / 2; i++) pcm.setInt16(i * 2, (start + i) % 16384, true);
      return bytes;
    },
  };
  const {audio, context} = mockAudio(
    t,
    [['bgm/shared.nwa', file]],
    [['BGM.000', '"intro", "shared", 90000, 96000, 95998']],
  );
  await audio.bgm('intro');
  await new Promise(setImmediate);
  const playback = context.sources[0];
  assert.deepEqual(playback.started, [10.075, 0]);
  const samples = playback.buffer.getChannelData(0);
  assert.equal(samples[0], (90000 % 16384) / 32768);
  assert.equal(samples[5999], (95999 % 16384) / 32768);
  assert.equal(samples[6000], (95998 % 16384) / 32768);
  assert.equal(samples[6001], samples[5999]);
  assert.equal(samples[6002], samples[6000]);
  assert.deepEqual(reads, [
    [0, 44],
    [180044, 12000],
    [192040, 4],
  ]);
  assert.ok(context.sources.length > 1 && context.sources.length <= 4);
  audio.stop('bgm');
  assert.equal(audio.channelState('bgm'), 0);
});

test('Siglus resolves loose audio before lower-priority BGM and voice formats', async (t) => {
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
  const ogg = vorbisHeader(44100);
  const ovk = new Uint8Array(20 + ogg.length);
  const index = new DataView(ovk.buffer);
  [1, ogg.length, 20, 7].forEach((value, field) => index.setUint32(field * 4, value, true));
  ovk.set(ogg, 20);
  const bank = source(ovk);
  let failRead = true;
  const retryingBank = {
    size: bank.size,
    async read(...args) {
      if (!failRead) return bank.read(...args);
      failRead = false;
      throw new Error('Temporarily unavailable');
    },
  };
  const nwa = rawNwa(8, [0, 255, 128, 64], 2);
  const {audio, context} = mockAudio(
    t,
    [
      ['bgm/theme.wav', source(wave)],
      ['bgm/theme.nwa', source(nwa)],
      ['bgm/theme.ogg', source(ogg)],
      ['bgm/short.nwa', source(nwa)],
      ['bgm/short.ogg', source(ogg)],
      ['koe/0001/z000100007.wav', source(wave)],
      ['koe/0001/z000100007.nwa', source(nwa)],
      ['koe/0001/z000100008.nwa', source(nwa)],
      ['koe/z0001.ovk', source(ovk)],
      ['koe/z0002.ovk', retryingBank],
    ],
    [['BGM.000', '"theme", "theme", 22050, -1, 0']],
  );
  await audio.bgm('theme');
  assert.equal(context.sources.at(-1).buffer.duration, 5);
  assert.deepEqual(context.sources.at(-1).started, [10, 1]);

  await audio.bgm('short');
  assert.equal(context.sources.at(-1).buffer.length, 2);

  await audio.voice(100007);
  assert.equal(context.sources.at(-1).buffer.duration, 5);
  await audio.voice(100008);
  const stereo = context.sources.at(-1).buffer;
  assert.deepEqual([...stereo.getChannelData(0)], [-1, 0]);
  assert.deepEqual([...stereo.getChannelData(1)], [127 / 128, -0.5]);
  await assert.rejects(audio.voice(200007), /Temporarily unavailable/);
  await audio.voice(200007);
  assert.equal(context.sources.at(-1).buffer.duration, 10);
});

test('ovkIndex reads <= 1023-entry tables in one read and > 1023-entry tables in two bounded reads', async () => {
  const buildOvk = (count) => {
    const headerSize = 4 + count * 16;
    const payloadOffset = headerSize + 32;
    const total = payloadOffset + 64;
    const reads = [];
    const bytes = new Uint8Array(headerSize);
    const dv = new DataView(bytes.buffer);
    dv.setUint32(0, count, true);
    for (let i = 0; i < count; i++) {
      dv.setUint32(4 + i * 16, 64, true);
      dv.setUint32(4 + i * 16 + 4, payloadOffset, true);
      dv.setUint32(4 + i * 16 + 8, i + 1, true);
    }
    const backing = new Uint8Array(total);
    backing.set(bytes);
    return {
      reads,
      source: {
        size: total,
        async read(offset, length) {
          reads.push([offset, length]);
          return backing.slice(offset, offset + length);
        },
      },
    };
  };

  const small = buildOvk(100);
  const idxSmall = await ovkIndex(small.source);
  assert.equal(idxSmall.size, 100);
  assert.deepEqual(idxSmall.get(100), {offset: 4 + 100 * 16 + 32, size: 64});
  assert.deepEqual(small.reads, [[0, small.source.size]]);

  const large = buildOvk(1025);
  const idxLarge = await ovkIndex(large.source);
  assert.equal(idxLarge.size, 1025);
  assert.deepEqual(idxLarge.get(1025), {offset: 4 + 1025 * 16 + 32, size: 64});
  assert.deepEqual(large.reads, [
    [0, 16384],
    [16384, 4 + 1025 * 16 - 16384],
  ]);
});

test('ovkIndex is first-match and tolerant of corrupt or truncated tables (#98)', async () => {
  const source = (bytes) => ({
    size: bytes.length,
    async read(offset, length) {
      return bytes.slice(offset, offset + length);
    },
  });
  const bank = (entries, declaredCount) => {
    const b = new Uint8Array(4 + entries.length * 16 + 64);
    const dv = new DataView(b.buffer);
    dv.setUint32(0, declaredCount, true);
    entries.forEach((e, i) => {
      dv.setUint32(4 + i * 16, e.size, true);
      dv.setUint32(8 + i * 16, e.offset, true);
      dv.setUint32(12 + i * 16, e.id, true);
    });
    return b;
  };
  // Duplicate id: first match wins (native search stops at 0x611a89).
  let idx = await ovkIndex(
    source(
      bank(
        [
          {size: 10, offset: 100, id: 7},
          {size: 20, offset: 200, id: 7},
        ],
        2,
      ),
    ),
  );
  assert.deepEqual(idx.get(7), {offset: 100, size: 10});
  // Offset -1 sentinel on the first match blocks the later duplicate.
  idx = await ovkIndex(
    source(
      bank(
        [
          {size: 10, offset: 0xffffffff, id: 7},
          {size: 20, offset: 200, id: 7},
        ],
        2,
      ),
    ),
  );
  assert.equal(idx.get(7).offset, 0xffffffff);
  // An out-of-range unrelated entry does not poison the whole bank.
  idx = await ovkIndex(
    source(
      bank(
        [
          {size: 10, offset: 99999, id: 1},
          {size: 20, offset: 200, id: 7},
        ],
        2,
      ),
    ),
  );
  assert.deepEqual(idx.get(7), {offset: 200, size: 20});
  // Truncated table (declared 2, bytes for ~1.5): present entry still resolves.
  const trunc = bank([{size: 10, offset: 100, id: 7}], 2).subarray(0, 28);
  idx = await ovkIndex(source(trunc));
  assert.deepEqual(idx.get(7), {offset: 100, size: 10});
});

test('SiglusAudio reads large OVK banks with zero read-ahead and prefetchVoice warms voiceCache', async (t) => {
  const ogg = vorbisHeader(44100);
  const voiceOffset = 9 << 20;
  const totalSize = voiceOffset + ogg.length + 1024;
  const sliceCalls = [];
  const fakeFile = Object.setPrototypeOf(
    {
      size: totalSize,
      slice(start, end) {
        sliceCalls.push([start, end]);
        return {
          async arrayBuffer() {
            const out = new Uint8Array(end - start);
            if (start === 0) {
              const dv = new DataView(out.buffer);
              dv.setUint32(0, 1, true);
              dv.setUint32(4, ogg.length, true);
              dv.setUint32(8, voiceOffset, true);
              dv.setUint32(12, 42, true);
            } else if (start === voiceOffset) {
              out.set(ogg);
            }
            return out.buffer;
          },
        };
      },
    },
    File.prototype,
  );

  const {audio, context} = mockAudio(t, [['koe/z0001.ovk', new BlobSource(fakeFile)]]);
  let decodeCount = 0;
  const origDecode = context.decodeAudioData.bind(context);
  context.decodeAudioData = async (data) => {
    decodeCount++;
    return origDecode(data);
  };

  audio.prefetchVoice(100042);
  await audio.voice(100042);

  assert.deepEqual(sliceCalls, [
    [0, 16384],
    [voiceOffset, voiceOffset + ogg.length],
  ]);
  assert.equal(decodeCount, 1);
  assert.equal(context.sources.at(-1).buffer.duration, 10);

  // Calling voice() again reuses decoded buffer cleanly with zero additional reads or decodes
  await audio.voice(100042);
  assert.equal(sliceCalls.length, 2);
  assert.equal(decodeCount, 1);
});

test('Siglus next-line scan resolves literal branches without mutating VM state', () => {
  const bytes = [];
  const u8 = (v) => bytes.push(v & 255);
  const i32 = (v) => {
    const b = new ArrayBuffer(4);
    new DataView(b).setInt32(0, v | 0, true);
    bytes.push(...new Uint8Array(b));
  };
  const pushInt = (v) => {
    u8(2);
    i32(10);
    i32(v);
  };
  const cmdKoe = (id, ch = 5) => {
    u8(8); // CD_ELM_POINT
    pushInt(18); // global.koe
    pushInt(id);
    pushInt(ch);
    u8(48); // CD_COMMAND
    i32(0); // overload
    i32(2);
    i32(10);
    i32(10); // args: (int, int)
    i32(0); // named count
    i32(0); // retForm = void
    i32(0); // trailing readFlag (0x12 is in readFlagGlobalRoots)
  };

  cmdKoe(110100067);
  u8(16);
  i32(0); // unconditional jump to label 0 (later in stream -> exercises label follow cleanly)
  const label0 = bytes.length;
  pushInt(2);
  pushInt(2);
  u8(34);
  i32(10);
  i32(10);
  u8(16); // 2 == 2
  u8(17);
  i32(1);
  cmdKoe(110100998);
  const label1 = bytes.length;
  cmdKoe(110100072);
  u8(5); // a runtime property cannot be resolved by the read-only scan
  u8(17);
  i32(0);
  cmdKoe(110100999);
  u8(0);

  const vm = Object.create(SiglusVm.prototype);
  const fakeFrame = {
    scene: {name: 'test_scene', labels: [label0, label1], strings: []},
    pc: 0,
    line: 1,
    stack: ['keep'],
    points: [0],
    code: new DataView(Uint8Array.from(bytes).buffer),
  };
  Object.assign(vm, {
    frames: [fakeFrame],
    sceneJumps: new Map(),
  });

  assert.deepEqual(vm.peekNextLineAssets(), [
    {kind: 'voice', id: 110100067},
    {kind: 'voice', id: 110100072},
  ]);
  assert.equal(fakeFrame.pc, 0);
  assert.deepEqual(fakeFrame.stack, ['keep']);
  assert.deepEqual(fakeFrame.points, [0]);
});

test('Siglus next-line scan stops at text and never reads through a choice', () => {
  const bytes = [];
  const push = (form, value) => wordOp(2, form, value);
  function wordOp(op, ...words) {
    bytes.push(op);
    for (const word of words)
      bytes.push(word & 255, (word >>> 8) & 255, (word >>> 16) & 255, (word >>> 24) & 255);
  }
  function command(path, form, arg, readFlag) {
    wordOp(8);
    for (const element of path) push(10, element);
    if (form !== undefined) push(form, arg);
    wordOp(
      48,
      0,
      ...(form === undefined ? [0] : [1, form]),
      0,
      0,
      ...(readFlag === undefined ? [] : [readFlag]),
    );
  }
  const frame = {
    pc: 0,
    points: [],
    stack: [],
    scene: {
      strings: [
        'bg01',
        'clip',
        'next line',
        'ab22_09',
        'cd13_01',
        'ab22_09_act_',
        'ef11_02',
        'filter',
      ],
    },
  };
  const vm = Object.assign(Object.create(SiglusVm.prototype), {
    frames: [frame],
    sceneJumps: new Map(),
    pack: {
      commandNames: [
        '$bg_set',
        '$$change_bs_face',
        '$$init_bs_async_change_time',
        '$$create_bs_object',
        '$$create_face',
      ],
    },
  });
  command([0x7e000002]);
  command([0x7e000000], 20, 0);
  wordOp(8);
  push(10, 0x7e000003);
  push(20, 3);
  push(20, 4);
  wordOp(48, 0, 2, 20, 20, 0, 0);
  command([0x7e000001], 20, 5);
  command([0x7e000004], 20, 6);
  command([37, 2, -1, 8, 121], 20, 1);
  command([37, 3, -1, 0, 30, -1, 2, 38], 20, 7);
  command([18], 10, 100042, 0);
  push(20, 2);
  wordOp(49, 0);
  const pastText = bytes.length;
  command([76]);
  command([18], 10, 200042, 0);
  frame.code = new DataView(Uint8Array.from(bytes).buffer);
  assert.deepEqual(vm.peekNextLineAssets(), [
    {kind: 'background', name: 'bg01'},
    {kind: 'cast', name: 'ab22_09'},
    {kind: 'cast', name: 'cd13_01'},
    {kind: 'cast', name: 'ef11_02'},
    {kind: 'movie', name: 'clip', loop: true},
    {kind: 'graphic', name: 'filter', pattern: 0},
    {kind: 'voice', id: 100042},
  ]);
  frame.pc = pastText;
  assert.deepEqual(vm.peekNextLineAssets(), []);
});

test('Siglus reveal lookahead crosses one page pause and leaves the next pause intact', () => {
  const bytes = [];
  const op = (tag, ...words) => {
    bytes.push(tag);
    for (const word of words)
      bytes.push(word & 255, (word >>> 8) & 255, (word >>> 16) & 255, (word >>> 24) & 255);
  };
  const page = () => {
    op(8);
    op(2, 10, 14);
    op(48, 0, 0, 0, 0);
  };
  const cast = (index) => {
    op(8);
    op(2, 10, 0x7e000000);
    op(2, 20, index);
    op(48, 0, 1, 20, 0, 0);
  };
  cast(0);
  page();
  cast(1);
  page();
  cast(2);
  const frame = {
    pc: 0,
    points: [],
    stack: [],
    scene: {strings: ['ab22_09', 'cd13_01', 'ef11_02']},
    code: new DataView(Uint8Array.from(bytes).buffer),
  };
  const vm = Object.assign(Object.create(SiglusVm.prototype), {
    frames: [frame],
    sceneJumps: new Map(),
    pack: {commandNames: ['$$create_bs_object']},
  });
  assert.deepEqual(vm.peekNextLineAssets(), [{kind: 'cast', name: 'ab22_09'}]);
  assert.deepEqual(vm.peekNextLineAssets(8, 384, true), [{kind: 'cast', name: 'cd13_01'}]);
  assert.equal(frame.pc, 0);
});

test('SiglusAudio.resetPlayback clears paused, retained, pending-resume, and script-fade state (#152)', async (t) => {
  const {audio, context} = mockAudio(
    t,
    [
      ['bgm/theme.ogg', source(vorbisHeader(48000))],
      ['bgm/theme2.ogg', source(vorbisHeader(48000))],
    ],
    [
      ['BGM.000', '"theme", "theme", 48000, 480000, 96000'],
      ['BGM.001', '"theme2", "theme2", 0, 480000, 0'],
    ],
  );
  audio.effectBuffer = async () => ({duration: 10, sampleRate: 48000, length: 480000});
  context.currentTime = 10;
  await audio.bgm('theme');
  await audio.pcm(1, {resource: 'x.wav', loop: true});
  context.currentTime = 12;
  audio.pauseBgm(0);
  audio.resumeBgm(200, 5000);
  audio.pausePcm(1, 0);
  audio.setScriptBgmFade(true);
  assert.equal(audio.channelState('bgm'), 1);
  assert.equal(audio.channelState('pcm1'), 1);
  assert.equal(audio.isVoiceDucking(), true);

  audio.resetPlayback();
  assert.equal(audio.channelState('bgm'), 0);
  assert.equal(audio.channelState('pcm1'), 0);
  assert.equal(audio.bgmCheckpoint(), undefined);
  assert.equal(audio.bgmPlayPosition(), 0);
  assert.equal(audio.isVoiceDucking(), false);

  context.currentTime = 20;
  audio.processPendingBgmResume();
  assert.equal(audio.playing.get('bgm'), undefined);
  assert.equal(audio.channelState('bgm'), 0);

  // Also ensure retained fading BGM is cleared by resetPlayback.
  await audio.bgm('theme2');
  context.currentTime = 21;
  audio.stop('bgm', 5000);
  assert.equal(audio.channelState('bgm'), 2);
  audio.resetPlayback();
  assert.equal(audio.channelState('bgm'), 0);
  audio.resumeBgm(0, 0);
  assert.equal(audio.playing.get('bgm'), undefined);
});

test('SiglusAudio.level parses CONFIG.VOLUME.* with %d prefix grammar and [0,255] validation (#159)', (t) => {
  const {audio} = mockAudio(
    t,
    [],
    [
      ['CONFIG.VOLUME.ALL', '200 ; trailing comment'],
      ['CONFIG.VOLUME.BGM', '128'],
      ['CONFIG.VOLUME.KOE', '300'], // > 255 -> preset 255
      ['CONFIG.VOLUME.PCM', '-10'], // < 0 -> preset 255
      ['CONFIG.VOLUME.SE', 'abc'], // non-numeric -> preset 255
      ['CONFIG.VOLUME.MOV', '0'], // boundary 0 accepted
    ],
  );
  assert.equal(audio.level('ALL'), 200);
  assert.equal(audio.level('BGM'), 128);
  assert.equal(audio.level('KOE'), 255);
  assert.equal(audio.level('PCM'), 255);
  assert.equal(audio.level('SE'), 255);
  assert.equal(audio.level('MOV'), 0);
});

test('Wave-6 Batch 6 (#166-#167): ovkIndex signed/bounded count, playBgmStream volumeFadeEnds, duck1 vs duck2 separation', async (t) => {
  // #166a: negative int32 count (0xffffffff) -> empty map (native 0x6119e3 jle)
  const negBuf = new Uint8Array(20);
  new DataView(negBuf.buffer).setInt32(0, -1, true);
  const negEntries = await ovkIndex(new BlobSource(new Blob([negBuf])));
  assert.equal(negEntries.size, 0);

  // #166b: truncated huge positive count completes instantaneously with zero-filled entry 0
  const hugeBuf = new Uint8Array(20);
  const hv = new DataView(hugeBuf.buffer);
  hv.setInt32(0, 0x0800_0000, true); // 134M entries declared, only 1 present
  hv.setUint32(4, 128, true); // size
  hv.setUint32(8, 256, true); // offset
  hv.setUint32(12, 7, true); // id = 7
  const hugeEntries = await ovkIndex(new BlobSource(new Blob([hugeBuf])));
  assert.deepEqual(hugeEntries.get(7), {offset: 256, size: 128});
  assert.deepEqual(hugeEntries.get(0), {offset: 0, size: 0});
  assert.equal(hugeEntries.size, 2);

  // #167a: playBgmStream sets volumeFadeEnds so fadeRemaining('bgm') > 0 during fade-in
  const {audio, context} = mockAudio(t, [], []);
  const fakeStream = {
    channels: 2,
    rate: 48000,
    frames: 480000,
    read: async () => new Int16Array(0),
  };
  context.currentTime = 5;
  audio.playBgmStream(
    {
      name: 'stream_bgm',
      stream: fakeStream,
      sourceRate: 48000,
      start: 0,
      loop: true,
      loopStart: 0,
      loopEnd: 10,
    },
    1000,
    0,
  );
  assert.ok(
    audio.fadeRemaining('bgm') >= 1000,
    `expected stream fadeRemaining >= 1000, got ${audio.fadeRemaining('bgm')}`,
  );
  audio.stop('bgm');

  // #167b: script.start_bgm_fade ducks duck1 (BGM / applyAllVolume) ONLY, NOT duck2 (bgmFadeTarget / BGMFADE2) (0x682367..0x6823cc)
  audio.setVoiceDuck(128);
  audio.setScriptBgmFade(true);
  assert.equal(audio.volumeLevel255('BGM'), 128, 'BGM (duck1) is ducked by script.start_bgm_fade');
  assert.equal(
    audio.volumeLevel255('PCM', undefined, 2, true, false),
    255,
    'PCM with bgmFadeTarget (duck2) is NOT ducked by script.start_bgm_fade',
  );
  assert.equal(
    audio.volumeLevel255('PCM', undefined, 2, false, true),
    128,
    'PCM with applyAllVolume (duck1) IS ducked by script.start_bgm_fade',
  );
});

test('Wave-6 Batch 9 (#175): BGMFADE2 defaults (500ms), CHRKOE.CNT [0,256] %d validation, and VOLUME_*_ONOFF %d parse', (t) => {
  // Default config: BGMFADE2 IN_TIME_LEN/OUT_TIME_LEN default to 500ms (0.5s), IN_START/OUT_START to 0 (0x697e5a..0x697e82)
  const {audio: defAudio} = mockAudio(t, [], []);
  assert.equal(defAudio.bgmFadeInStart, 0);
  assert.equal(defAudio.bgmFadeInLen, 0.5);
  assert.equal(defAudio.bgmFadeOutStart, 0);
  assert.equal(defAudio.bgmFadeOutLen, 0.5);
  assert.equal(defAudio.characterGroupCount, 64);

  // Explicit 0, %d comments, out-of-range CHRKOE.CNT (>256 or <0 retains 64), and ONOFF %d
  const {audio: cfgAudio} = mockAudio(
    t,
    [],
    [
      ['BGMFADE2.IN_START_TIME', '100 ; start'],
      ['BGMFADE2.IN_TIME_LEN', '0 ; instant'],
      ['BGMFADE2.OUT_TIME_LEN', '250 ; fade'],
      ['CHRKOE.CNT', '300'], // > 256 -> retains preset 64
      ['CONFIG.VOLUME.SE_ONOFF', '0 ; muted'],
      ['CONFIG.VOLUME.BGM_ONOFF', '00'],
    ],
  );
  assert.equal(cfgAudio.bgmFadeInStart, 0.1);
  assert.equal(cfgAudio.bgmFadeInLen, 0);
  assert.equal(cfgAudio.bgmFadeOutLen, 0.25);
  assert.equal(cfgAudio.characterGroupCount, 64);
  assert.equal(cfgAudio.enabled('SE'), false);
  assert.equal(cfgAudio.enabled('BGM'), false);
  assert.equal(cfgAudio.enabled('KOE'), true);

  const {audio: validCnt} = mockAudio(t, [], [['CHRKOE.CNT', '12 ; custom']]);
  assert.equal(validCnt.characterGroupCount, 12);
});

test('Pillar2 #143: voice .vol.csv lip curve side-loads with stof semantics (1.1.141.3 0x611370)', async (t) => {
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
  const csv = (s) => source(new TextEncoder().encode(s));
  const {audio} = mockAudio(t, [
    ['koe/0001/z000100007.wav', source(wave)],
    ['koe/0001/z000100007.vol.csv', csv('0.1,0.5,1')],
    ['koe/0001/z000100008.wav', source(wave)],
    ['koe/0001/z000100009.wav', source(wave)],
    ['koe/0001/z000100009.vol.csv', csv('')],
    ['koe/0001/z000100010.wav', source(wave)],
    ['koe/0001/z000100010.vol.csv', csv('0.5x, 2')],
    ['koe/0001/z000100011.wav', source(wave)],
    ['koe/0001/z000100011.vol.csv', csv('x')],
    ['koe/0001/z000100012.wav', source(wave)],
    ['koe/0001/z000100012.vol.csv', csv('1e999')],
  ]);

  await audio.voice(100007);
  assert.deepEqual(
    [...audio.currentVoiceLipCurve()],
    [Math.fround(0.1), Math.fround(0.5), Math.fround(1)],
    'csv tokens stored as float32 curve',
  );
  // se.play_by_koe_no uses SE channels and must not clobber the active voice lip curve.
  await audio.voice(100008, 'se');
  assert.deepEqual(
    [...audio.currentVoiceLipCurve()],
    [Math.fround(0.1), Math.fround(0.5), Math.fround(1)],
    'SE channel play_by_koe_no preserves active voice lip curve',
  );
  audio.stop('voice');
  assert.deepEqual([...audio.currentVoiceLipCurve()], [], 'voice stop clears the curve (0x610ac0)');

  await audio.voice(100008);
  assert.deepEqual([...audio.currentVoiceLipCurve()], [], 'missing csv leaves an empty curve');

  await audio.voice(100009);
  assert.deepEqual(
    [...audio.currentVoiceLipCurve()],
    [],
    'empty csv leaves an empty curve without throwing',
  );

  // stof is a prefix conversion: trailing junk after a valid prefix is
  // accepted (endptr moved), only no-conversion throws (0x612355).
  await audio.voice(100010);
  assert.deepEqual([...audio.currentVoiceLipCurve()], [Math.fround(0.5), Math.fround(2)]);

  await assert.rejects(audio.voice(100011), /invalid stof argument/);
  await assert.rejects(audio.voice(100012), /stof argument out of range/);
});
