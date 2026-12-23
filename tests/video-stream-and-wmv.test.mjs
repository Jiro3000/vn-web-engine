import test from 'node:test';
import assert from 'node:assert/strict';
import {StreamMovieVoice} from '../dist/video/stream-voice.js';
import {BrowserStreamMoviePlayer} from '../dist/video/browser-stream-player.js';
import {WindowsMediaDecoder} from '../dist/video/windows-media.js';
import {WebmVideo} from '../dist/video/webm-video.js';
import {createYuvRenderer, YuvRenderer} from '../dist/video/renderer.js';
import {allocateFrame} from '../dist/video/frame.js';

// ---------------------------------------------------------------------------
// Deterministic fixtures: frozen mock audio clocks, fake workers, fake
// WebCodecs and fake WebGL. No wall-clock differences are asserted exactly;
// float comparisons use tolerances.

async function flushMicrotasks(count = 30) {
  for (let i = 0; i < count; i++) await Promise.resolve();
}

function installGlobal(t, key, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, {configurable: true, writable: true, value});
  t.after(() => {
    if (original) Object.defineProperty(globalThis, key, original);
    else delete globalThis[key];
  });
}

class FakeWorker {
  static instances = [];
  static throwOnConstruct = false;
  constructor() {
    if (FakeWorker.throwOnConstruct) throw new Error('worker unavailable');
    this.requests = [];
    this.terminated = false;
    FakeWorker.instances.push(this);
  }
  postMessage(message) {
    this.requests.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  pulls() {
    return this.requests.filter((r) => r.type === 'pull').length;
  }
  send(data) {
    this.onmessage({data});
  }
  batch({info, frames, audio = [], done = false, decodeMs = 1}) {
    this.send({type: 'batch', info, frames, audio, done, decodeMs});
  }
}

function fakeAudioContext(overrides = {}) {
  const nodes = [];
  const gains = [];
  const context = {
    currentTime: 0,
    sampleRate: 48000,
    state: 'running',
    destination: {},
    nodes,
    gains,
    closeCalls: 0,
    addEventListener() {},
    removeEventListener() {},
    async resume() {},
    async close() {
      context.closeCalls++;
      context.state = 'closed';
    },
    createGain() {
      const gain = {
        gain: {value: 1},
        disconnects: 0,
        connect() {},
        disconnect() {
          gain.disconnects++;
        },
      };
      gains.push(gain);
      return gain;
    },
    createBuffer(channels, count, rate) {
      const data = Array.from({length: channels}, () => new Float32Array(count));
      return {duration: count / rate, getChannelData: (i) => data[i]};
    },
    createBufferSource() {
      const node = {
        buffer: undefined,
        onended: null,
        stopCalls: 0,
        disconnects: 0,
        at: undefined,
        offset: undefined,
        connect() {},
        disconnect() {
          node.disconnects++;
        },
        stop() {
          node.stopCalls++;
        },
        start(at, offset) {
          node.at = at;
          node.offset = offset;
        },
      };
      nodes.push(node);
      return node;
    },
    ...overrides,
  };
  return context;
}

function installWorker(t) {
  FakeWorker.instances.length = 0;
  FakeWorker.throwOnConstruct = false;
  installGlobal(t, 'Worker', FakeWorker);
}

function makeInfo(overrides = {}) {
  return {
    width: 16,
    height: 16,
    frameRate: 10,
    frameCount: 20,
    duration: 2,
    sampleRate: 48000,
    channels: 1,
    sampleCount: 96000,
    videoEndTime: 2,
    audioEndTime: 2,
    ...overrides,
  };
}

function timestampedFrames(start, count, frameRate = 10) {
  return Array.from({length: count}, (_, i) => ({
    ...allocateFrame(16, 16),
    index: start + i,
    timestamp: (start + i) / frameRate,
    duration: 1 / frameRate,
  }));
}

function fakeDocument(overrides = {}) {
  return {
    defaultView: null,
    visibilityState: 'visible',
    addEventListener() {},
    removeEventListener() {},
    ...overrides,
  };
}

async function openPlayer(
  t,
  context,
  {document = fakeDocument(), info, frames, audio = [], done = true} = {},
) {
  installGlobal(
    t,
    'AudioContext',
    class {
      constructor() {
        return context;
      }
    },
  );
  const opening = BrowserStreamMoviePlayer.open(
    {kind: 'blob', blob: new Blob()},
    document,
    new AbortController().signal,
  );
  const worker = FakeWorker.instances.at(-1);
  worker.batch({info, frames, audio, done});
  const player = await opening;
  return {player, worker};
}

// ---------------------------------------------------------------------------
// StreamMovieVoice: sync trim, stalls, EOS, pull bounds, disposal

test('stream voice trims a late-arriving chunk to the live clock position', (t) => {
  installWorker(t);
  const context = fakeAudioContext();
  const voice = new StreamMovieVoice(context, {kind: 'blob', blob: new Blob()});
  const worker = FakeWorker.instances.at(-1);
  const info = makeInfo();
  voice.pause(false);
  worker.batch({
    info,
    frames: timestampedFrames(0, 8),
    audio: [{start: 0, timestamp: 0, channels: [new Float32Array(48000)]}],
  });
  assert.equal(context.nodes.length, 1);
  assert.ok(Math.abs(context.nodes[0].offset - 0) < 1e-9);
  // Clock reaches 0.5s; the next chunk starts at 0.3s, already 0.2s stale.
  context.currentTime = 0.52;
  worker.batch({
    info,
    frames: timestampedFrames(8, 8),
    audio: [{start: 14400, timestamp: 0.3, channels: [new Float32Array(48000)]}],
  });
  assert.equal(context.nodes.length, 2);
  assert.ok(
    Math.abs(context.nodes[1].offset - 0.2) < 1e-9,
    `late chunk head trimmed to live position, got ${context.nodes[1].offset}`,
  );
  assert.ok(Math.abs(context.nodes[1].at - context.currentTime) < 1e-9);
  voice.dispose();
});

test('stream voice constructor disconnects its gain when the worker cannot start', (t) => {
  installWorker(t);
  FakeWorker.throwOnConstruct = true;
  const context = fakeAudioContext();
  assert.throws(
    () => new StreamMovieVoice(context, {kind: 'blob', blob: new Blob()}),
    /worker unavailable/,
  );
  assert.equal(context.gains.length, 1);
  assert.equal(context.gains[0].disconnects, 1);
});

test('stream voice seeking messages neither count as batches nor release the pull', (t) => {
  installWorker(t);
  const context = fakeAudioContext();
  const voice = new StreamMovieVoice(context, {kind: 'blob', blob: new Blob()});
  const worker = FakeWorker.instances.at(-1);
  worker.send({type: 'seeking', progress: 0.5});
  assert.equal(voice.decoding.batches, 0);
  assert.deepEqual(
    worker.requests.map((r) => r.type),
    ['open'],
  );
  worker.batch({info: makeInfo(), frames: timestampedFrames(0, 4), audio: []});
  assert.equal(voice.decoding.batches, 1);
  voice.dispose();
});

test('stream voice counts a video stall once and resumes on the next batch', (t) => {
  installWorker(t);
  const context = fakeAudioContext();
  const voice = new StreamMovieVoice(context, {kind: 'blob', blob: new Blob()});
  const worker = FakeWorker.instances.at(-1);
  const info = makeInfo({channels: 0, sampleRate: 0, sampleCount: 0});
  voice.pause(false);
  worker.batch({info, frames: timestampedFrames(0, 4), audio: []});
  context.currentTime = 0.62;
  assert.equal(voice.snapshot().positionMs, 400);
  assert.equal(voice.decoding.videoStalls, 1);
  assert.equal(voice.decoding.audioStalls, 0);
  voice.snapshot();
  assert.equal(voice.decoding.videoStalls, 1, 'a frozen clock does not recount the stall');
  worker.batch({info, frames: timestampedFrames(4, 4), audio: []});
  assert.equal(voice.snapshot().status, 5);
  assert.equal(voice.decoding.videoStalls, 1);
  voice.dispose();
});

test('fullscreen pictures and completion follow device output while PCM uses render time', (t) => {
  installWorker(t);
  const context = fakeAudioContext({outputLatency: 0.16});
  const voice = new StreamMovieVoice(
    context,
    {kind: 'blob', blob: new Blob()},
    {syncToOutput: true},
  );
  const worker = FakeWorker.instances.at(-1);
  voice.pause(false);
  worker.batch({
    info: makeInfo(),
    frames: timestampedFrames(0, 20),
    audio: [{start: 0, channels: [new Float32Array(96000)]}],
    done: true,
  });
  assert.equal(context.nodes[0].at, 0.02);
  context.currentTime = 0.53;
  assert.equal(voice.snapshot().frame.index, 3);
  // Device timestamps take precedence over an imprecise latency estimate.
  context.getOutputTimestamp = () => ({contextTime: 0.47, performanceTime: performance.now()});
  assert.equal(voice.snapshot().frame.index, 4);
  context.getOutputTimestamp = () => ({contextTime: 0.36, performanceTime: performance.now()});
  assert.ok(voice.snapshot().positionMs >= 449, 'timestamp jitter cannot rewind the movie');
  delete context.getOutputTimestamp;
  context.currentTime = 2.03;
  assert.equal(voice.snapshot().status, 5, 'last audio samples are still buffered');
  context.currentTime = 2.19;
  assert.equal(voice.snapshot().status, 6);
  voice.dispose();
});

test('a longer video prefetch bridges a slow batch without delaying the audio clock', (t) => {
  installWorker(t);
  const context = fakeAudioContext();
  const voice = new StreamMovieVoice(
    context,
    {kind: 'blob', blob: new Blob()},
    {videoPrefetchSeconds: 1.5},
  );
  const worker = FakeWorker.instances.at(-1);
  const info = makeInfo();
  voice.pause(false);
  worker.batch({
    info,
    frames: timestampedFrames(0, 14),
    audio: [{start: 0, channels: [new Float32Array(14 * 4800)]}],
  });
  assert.equal(worker.pulls(), 1, 'request more while 1.4 seconds of pictures remain');
  context.currentTime = 1.22;
  assert.equal(voice.snapshot().positionMs, 1200);
  worker.batch({
    info,
    frames: timestampedFrames(14, 6),
    audio: [{start: 14 * 4800, channels: [new Float32Array(6 * 4800)]}],
    done: true,
  });
  context.currentTime = 1.62;
  assert.equal(voice.snapshot().positionMs, 1600);
  assert.equal(voice.decoding.videoStalls, 0);
  assert.equal(voice.decoding.audioStalls, 0);
  voice.dispose();
});

test('stream voice pull is bounded by the frame prefetch limit', (t) => {
  installWorker(t);
  const context = fakeAudioContext();
  const voice = new StreamMovieVoice(context, {kind: 'blob', blob: new Blob()});
  const worker = FakeWorker.instances.at(-1);
  const info = makeInfo({
    frameCount: 100,
    duration: 10,
    sampleCount: 480000,
    videoEndTime: 10,
    audioEndTime: 10,
  });
  voice.pause(false);
  worker.batch({
    info,
    frames: timestampedFrames(0, 64),
    audio: [{start: 0, channels: [new Float32Array(64 * 4800)]}],
  });
  assert.equal(worker.pulls(), 0, 'sixty-four decoded frames fill the prefetch bound');
  context.currentTime = 6.02;
  assert.equal(voice.snapshot().positionMs, 6000);
  assert.equal(worker.pulls(), 1, 'dropping below eight frames pulls exactly one batch');
  voice.snapshot();
  assert.equal(worker.pulls(), 1, 'an in-flight pull is not duplicated');
  voice.dispose();
});

test('stream voice ends a zero-duration stream instead of polling forever', (t) => {
  installWorker(t);
  for (const loop of [false, true]) {
    const context = fakeAudioContext();
    const voice = new StreamMovieVoice(context, {kind: 'blob', blob: new Blob()});
    const worker = FakeWorker.instances.at(-1);
    const workersBefore = FakeWorker.instances.length;
    const info = makeInfo({
      frameCount: 0,
      duration: 0,
      channels: 0,
      sampleRate: 0,
      sampleCount: 0,
      videoEndTime: 0,
      audioEndTime: 0,
    });
    voice.loop(loop);
    voice.pause(false);
    worker.batch({info, frames: [], audio: [], done: true});
    const snapshot = voice.snapshot();
    if (loop) {
      assert.equal(FakeWorker.instances.length, workersBefore, 'zero duration never reopens');
      assert.equal(snapshot.status, 5);
    } else {
      assert.equal(snapshot.status, 6);
      assert.equal(snapshot.positionMs, 0);
    }
    voice.dispose();
  }
});

test('stream voice disposal is idempotent and ignores late batches', (t) => {
  installWorker(t);
  const context = fakeAudioContext();
  const voice = new StreamMovieVoice(context, {kind: 'blob', blob: new Blob()});
  const worker = FakeWorker.instances.at(-1);
  voice.pause(false);
  worker.batch({
    info: makeInfo(),
    frames: timestampedFrames(0, 4),
    audio: [{start: 0, timestamp: 0, channels: [new Float32Array(4800)]}],
  });
  voice.dispose();
  voice.dispose();
  assert.equal(worker.terminated, true);
  assert.equal(context.nodes[0].stopCalls, 1);
  const position = voice.snapshot().positionMs;
  assert.doesNotThrow(() =>
    worker.batch({info: makeInfo(), frames: timestampedFrames(4, 4), audio: []}),
  );
  assert.equal(voice.snapshot().positionMs, position);
});

// ---------------------------------------------------------------------------
// BrowserStreamMoviePlayer: start-once, failure surfacing, open cleanup
test('a throttled animation callback cannot block or duplicate a movie delivery', async (t) => {
  installWorker(t);
  const pending = new Map();
  let id = 0;
  const document = fakeDocument({
    defaultView: {
      requestAnimationFrame(callback) {
        pending.set(++id, callback);
        return id;
      },
      cancelAnimationFrame(token) {
        pending.delete(token);
      },
      addEventListener() {},
      removeEventListener() {},
    },
  });
  const context = fakeAudioContext();
  const {player} = await openPlayer(t, context, {
    document,
    info: makeInfo(),
    frames: timestampedFrames(0, 20),
  });
  t.mock.timers.enable({apis: ['setTimeout']});
  const frames = [];
  player.start((frame) => frames.push(frame.index));
  await Promise.resolve();
  const stale = pending.get(1);
  context.currentTime = 0.14;
  t.mock.timers.tick(100);
  await Promise.resolve();
  assert.deepEqual(frames, [0, 1]);
  context.currentTime = 0.24;
  stale();
  assert.deepEqual(frames, [0, 1]);
  assert.equal(pending.size, 1);
  await player.closeAndJoin();
  assert.equal(pending.size, 0);
});

test('browser player rejects a second start and any start after close', async (t) => {
  installWorker(t);
  const context = fakeAudioContext();
  const {player} = await openPlayer(t, context, {
    info: makeInfo(),
    frames: timestampedFrames(0, 4),
    audio: [{start: 0, timestamp: 0, channels: [new Float32Array(48000)]}],
  });
  try {
    const received = [];
    player.start((frame) => received.push(frame.index));
    assert.throws(() => player.start(() => {}), /already started/);
    await flushMicrotasks();
    assert.deepEqual(received, [0]);
    await player.closeAndJoin();
    assert.throws(() => player.start(() => {}), /closed/);
  } finally {
    await player.closeAndJoin();
  }
});

test('browser player finishEarly reports the exact duration and blocks restart', async (t) => {
  installWorker(t);
  const info = makeInfo({duration: 0.4, frameCount: 4, videoEndTime: 0.4, audioEndTime: 0});
  const {player} = await openPlayer(t, fakeAudioContext(), {
    info,
    frames: timestampedFrames(0, 4),
    audio: [],
  });
  try {
    player.start(() => {});
    player.finishEarly();
    assert.equal(player.position, 0.4);
    assert.throws(() => player.start(() => {}), /already started/);
  } finally {
    await player.closeAndJoin();
  }
});

test('browser player surfaces a receiver failure through position', async (t) => {
  installWorker(t);
  const {player} = await openPlayer(t, fakeAudioContext(), {
    info: makeInfo(),
    frames: timestampedFrames(0, 4),
    audio: [],
  });
  try {
    player.start(() => {
      throw new Error('receive boom');
    });
    await flushMicrotasks();
    assert.throws(() => player.position, /receive boom/);
  } finally {
    await player.closeAndJoin();
  }
});

test('browser player open disposes the voice when activation setup fails', async (t) => {
  installWorker(t);
  const context = fakeAudioContext();
  installGlobal(
    t,
    'AudioContext',
    class {
      constructor() {
        return context;
      }
    },
  );
  const document = fakeDocument({
    addEventListener() {
      throw new Error('document boom');
    },
  });
  await assert.rejects(
    BrowserStreamMoviePlayer.open(
      {kind: 'blob', blob: new Blob()},
      document,
      new AbortController().signal,
    ),
    /document boom/,
  );
  assert.equal(FakeWorker.instances.at(-1).terminated, true);
  assert.equal(context.closeCalls, 1);
});

test('browser player open preserves the abort reason when cleanup fails', async (t) => {
  installWorker(t);
  const context = fakeAudioContext({
    close: async () => {
      throw new Error('close boom');
    },
  });
  installGlobal(
    t,
    'AudioContext',
    class {
      constructor() {
        return context;
      }
    },
  );
  const controller = new AbortController();
  const opening = BrowserStreamMoviePlayer.open(
    {kind: 'blob', blob: new Blob()},
    fakeDocument(),
    controller.signal,
  );
  controller.abort();
  await assert.rejects(opening, (error) => error === controller.signal.reason);
});

// ---------------------------------------------------------------------------
// WindowsMediaDecoder: drain/EOS, signed time ABI, close semantics

const WMV3_16 = {
  kind: 'video',
  codec: 0x33564d57,
  width: 16,
  height: 16,
  extra: Buffer.from('4ff94801', 'hex'),
};
const INTRA_16 = Buffer.from('00100bc0', 'hex');

test('windows media video time passes through the signed 32-bit ABI', () => {
  const decoder = new WindowsMediaDecoder(WMV3_16, {wasm: false});
  try {
    const [frame] = decoder.decode(INTRA_16, 0x10000000c, true);
    assert.equal(frame.time, 12);
  } finally {
    decoder.close();
  }
});

test('windows media empty input before the drain neither decodes nor drains', () => {
  const decoder = new WindowsMediaDecoder(WMV3_16, {wasm: false});
  try {
    assert.deepEqual(decoder.decode(new Uint8Array(), 99), []);
    const [frame] = decoder.decode(INTRA_16, 5, true);
    assert.equal(frame.time, 5);
    assert.deepEqual(decoder.decode(null), []);
    assert.deepEqual(decoder.decode(new Uint8Array()), []);
    assert.throws(() => decoder.decode(INTRA_16), /decode error -541478725/);
  } finally {
    decoder.close();
  }
});

test('windows media closed decoder rejects every input including empty and drain', () => {
  const decoder = new WindowsMediaDecoder(WMV3_16, {wasm: false});
  decoder.close();
  decoder.close();
  assert.throws(() => decoder.decode(null), /closed/);
  assert.throws(() => decoder.decode(new Uint8Array()), /closed/);
  assert.throws(() => decoder.decode(INTRA_16), /closed/);
});

test('windows media rejects unsupported audio tags by number', () => {
  const audio = {
    kind: 'audio',
    codec: 0x160,
    sampleRate: 44100,
    channels: 2,
    bytesPerSecond: 8000,
    blockAlign: 2048,
    bitsPerSample: 16,
    extra: new Uint8Array(),
  };
  assert.throws(
    () => new WindowsMediaDecoder(audio),
    /Unsupported Windows Media audio codec 0x160/,
  );
  assert.throws(
    () => new WindowsMediaDecoder({...audio, codec: 0x999}),
    /Unsupported Windows Media audio codec 0x999/,
  );
});

test('windows media corrupt video reports the same codec error with and without wasm', () => {
  const messages = [];
  for (const wasm of [false, true]) {
    const decoder = new WindowsMediaDecoder(WMV3_16, {wasm});
    try {
      decoder.decode(Uint8Array.of(0, 0, 1, 0x0d));
      assert.fail('corrupt frame must throw');
    } catch (error) {
      messages.push(error.message);
    } finally {
      decoder.close();
    }
  }
  assert.match(messages[0], /Windows Media decode error -?\d+/);
  assert.equal(messages[0], messages[1]);
});

// ---------------------------------------------------------------------------
// WebmVideo: fallback timing, WebCodecs path, error recovery, close race

function ebmlElement(id, body) {
  const size = [0x01, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 7, n = body.length; i > 0; i--, n = Math.floor(n / 256)) size[i] = n & 0xff;
  return [...id, ...size, ...body];
}

function webmFile({
  codec = 'V_VP8',
  trackType = 1,
  frames = [
    [0, 0x10],
    [33, 0x01],
    [66, 0x11],
  ],
} = {}) {
  const header = ebmlElement(
    [0x1a, 0x45, 0xdf, 0xa3],
    ebmlElement([0x42, 0x82], [...Buffer.from('webm')]),
  );
  const info = ebmlElement(
    [0x15, 0x49, 0xa9, 0x66],
    [
      ...ebmlElement([0x2a, 0xd7, 0xb1], [0x0f, 0x42, 0x40]),
      ...ebmlElement([0x44, 0x89], [0x40, 0x59, 0, 0, 0, 0, 0, 0]),
    ],
  );
  const tracks = ebmlElement(
    [0x16, 0x54, 0xae, 0x6b],
    ebmlElement(
      [0xae],
      [
        ...ebmlElement([0xd7], [1]),
        ...ebmlElement([0x83], [trackType]),
        ...ebmlElement([0x86], [...Buffer.from(codec)]),
        ...ebmlElement([0xe0], [...ebmlElement([0xb0], [4]), ...ebmlElement([0xba], [2])]),
      ],
    ),
  );
  const block = ([time, tag]) => ebmlElement([0xa3], [0x81, 0, time, 0x80, tag, 0, 0]);
  const cluster = ebmlElement(
    [0x1f, 0x43, 0xb6, 0x75],
    [...ebmlElement([0xe7], [0]), ...frames.flatMap(block)],
  );
  return Uint8Array.from([
    ...header,
    ...ebmlElement([0x18, 0x53, 0x80, 0x67], [...info, ...tracks, ...cluster]),
  ]);
}

test('webm fallback reports shown VP8 frames with packet times', async () => {
  const video = WebmVideo.open(webmFile());
  assert.ok(video);
  assert.equal(video.codec, 0);
  assert.equal(video.duration, 100_000_000);
  assert.deepEqual([video.width, video.height], [4, 2]);
  const first = await video.read();
  assert.deepEqual([first.time, first.picture], [0, null]);
  assert.equal(video.lastTime, 0);
  const second = await video.read();
  assert.equal(second.time, 66_000_000);
  assert.equal(video.lastTime, 66_000_000);
  assert.equal(await video.read(), null);
  assert.equal(video.lastTime, 66_000_000);
  assert.equal(await video.read(), null);
  video.close();
  assert.equal(await video.read(), null, 'reads after close are end of stream');
});

test('webm fallback applies VP9 show-frame bits including show-existing', async () => {
  // VP9 header bits: marker 10, profile 00, show_existing, frame_type, show_frame.
  // 0x82 key+shown, 0x84 delta+hidden, 0x86 delta+shown, 0x88 show_existing.
  const video = WebmVideo.open(
    webmFile({
      codec: 'V_VP9',
      frames: [
        [0, 0x82],
        [33, 0x84],
        [66, 0x86],
        [99, 0x88],
      ],
    }),
  );
  assert.ok(video);
  assert.equal(video.codec, 2);
  const times = [];
  for (let frame = await video.read(); frame; frame = await video.read()) {
    assert.equal(frame.picture, null);
    times.push(frame.time);
  }
  assert.deepEqual(times, [0, 66_000_000, 99_000_000]);
  assert.equal(video.lastTime, 99_000_000);
  video.close();
});

test('webm open rejects non-WebM, audio-only and unsupported-codec files', () => {
  assert.equal(WebmVideo.open(Uint8Array.from([1, 2, 3, 4])), null);
  assert.equal(WebmVideo.open(webmFile({codec: 'A_OPUS', trackType: 2})), null);
  assert.equal(WebmVideo.open(webmFile({codec: 'V_AV1'})), null);
  assert.ok(WebmVideo.open(webmFile({codec: 'V_VP9'})));
});

class MockVideoFrame {
  constructor(timestamp) {
    this.timestamp = timestamp;
    this.codedWidth = 4;
    this.codedHeight = 2;
    this.visibleRect = {width: 4, height: 2};
    this.format = 'I420';
    this.closes = 0;
  }
  allocationSize() {
    return 12;
  }
  async copyTo(bytes) {
    bytes.fill(128);
    bytes.fill(16, 0, 8);
    return [
      {offset: 0, stride: 4},
      {offset: 8, stride: 2},
      {offset: 10, stride: 2},
    ];
  }
  close() {
    this.closes++;
  }
}

class MockVideoDecoder {
  static instances = [];
  static mode = 'ok';
  constructor(callbacks) {
    this.callbacks = callbacks;
    this.state = 'configured';
    this.chunks = [];
    this.frames = [];
    this.listeners = new Map();
    this.queue = 0;
    MockVideoDecoder.instances.push(this);
  }
  get decodeQueueSize() {
    return MockVideoDecoder.mode === 'stall' ? 99 : this.queue;
  }
  addEventListener(type, listener) {
    this.listeners.set(type, listener);
  }
  configure() {}
  decode(chunk) {
    this.chunks.push(chunk);
    if (MockVideoDecoder.mode === 'error') {
      this.callbacks.error(new Error('mock decoder boom'));
      return;
    }
    this.queue++;
    if (((chunk.data[0] >> 4) & 1) === 1) {
      const frame = new MockVideoFrame(chunk.timestamp);
      this.frames.push(frame);
      this.callbacks.output(frame);
      this.queue--;
      this.listeners.get('dequeue')?.();
    }
  }
  async flush() {}
  close() {
    this.state = 'closed';
  }
}

class MockEncodedVideoChunk {
  constructor(init) {
    Object.assign(this, init);
  }
}

function installWebCodecs(t, mode) {
  MockVideoDecoder.instances.length = 0;
  MockVideoDecoder.mode = mode;
  installGlobal(t, 'VideoDecoder', MockVideoDecoder);
  installGlobal(t, 'EncodedVideoChunk', MockEncodedVideoChunk);
}

test('webm WebCodecs path maps outputs back to packet times and converts pixels', async (t) => {
  installWebCodecs(t, 'ok');
  const video = WebmVideo.open(webmFile());
  const first = await video.read();
  assert.equal(first.time, 0);
  assert.ok(first.picture);
  const out = new Uint8Array(4 * 2 * 4);
  assert.equal(await first.picture.readArgb({out, stride: 16, width: 4, height: 2}), true);
  assert.deepEqual([...out.slice(0, 4)], [0, 0, 0, 255]);
  first.picture.close();
  first.picture.close();
  assert.equal(MockVideoDecoder.instances[0].frames[0].closes, 1, 'picture close is idempotent');
  const second = await video.read();
  assert.equal(second.time, 66_000_000);
  second.picture.close();
  assert.equal(await video.read(), null);
  video.close();
});

test('webm WebCodecs drops packets before the first key frame', async (t) => {
  installWebCodecs(t, 'ok');
  const video = WebmVideo.open(
    webmFile({
      frames: [
        [0, 0x01],
        [33, 0x10],
        [66, 0x11],
      ],
    }),
  );
  const first = await video.read();
  assert.equal(first.time, 33_000_000);
  first.picture.close();
  const second = await video.read();
  assert.equal(second.time, 66_000_000);
  second.picture.close();
  const decoder = MockVideoDecoder.instances[0];
  assert.deepEqual(
    decoder.chunks.map((c) => c.timestamp),
    [1, 2],
  );
  assert.deepEqual(
    decoder.chunks.map((c) => c.type),
    ['key', 'delta'],
  );
  video.close();
});

test('webm decoder error falls back to shown packets without pictures', async (t) => {
  installWebCodecs(t, 'error');
  const video = WebmVideo.open(webmFile());
  const frame = await video.read();
  assert.deepEqual([frame.time, frame.picture], [66_000_000, null]);
  assert.equal(video.lastTime, 66_000_000);
  assert.equal(MockVideoDecoder.instances[0].state, 'closed');
  assert.equal(await video.read(), null);
  video.close();
});

test('webm close during a pending read resolves null instead of throwing', async (t) => {
  installWebCodecs(t, 'stall');
  const video = WebmVideo.open(webmFile());
  const pending = video.read();
  video.close();
  assert.equal(await pending, null);
  assert.equal(await video.read(), null, 'later reads stay at end of stream');
});

// ---------------------------------------------------------------------------
// Renderer: WebGL preference, partial-construction cleanup, 2D fallback

class FakeGl {
  constructor(options = {}) {
    this.VERTEX_SHADER = 1;
    this.FRAGMENT_SHADER = 2;
    this.COMPILE_STATUS = 3;
    this.LINK_STATUS = 4;
    this.ARRAY_BUFFER = 5;
    this.STATIC_DRAW = 6;
    this.FLOAT = 7;
    this.TEXTURE0 = 8;
    this.TEXTURE_2D = 9;
    this.TEXTURE_MIN_FILTER = 10;
    this.TEXTURE_MAG_FILTER = 11;
    this.TEXTURE_WRAP_S = 12;
    this.TEXTURE_WRAP_T = 13;
    this.LINEAR = 14;
    this.CLAMP_TO_EDGE = 15;
    this.UNPACK_ALIGNMENT = 16;
    this.LUMINANCE = 17;
    this.UNSIGNED_BYTE = 18;
    this.TRIANGLE_STRIP = 19;
    this.compileOk = options.compileOk ?? true;
    this.linkOk = options.linkOk ?? true;
    this.textureFailAt = options.textureFailAt ?? -1;
    this.uniformNull = options.uniformNull ?? false;
    this.lost = false;
    this.deletedShaders = 0;
    this.deletedPrograms = 0;
    this.deletedBuffers = 0;
    this.deletedTextures = 0;
    this.loseCalls = 0;
    this.textureCalls = 0;
    this.texImages = [];
  }
  createShader() {
    return {};
  }
  shaderSource() {}
  compileShader() {}
  getShaderParameter() {
    return this.compileOk;
  }
  getShaderInfoLog() {
    return 'shader boom';
  }
  deleteShader() {
    this.deletedShaders++;
  }
  createProgram() {
    return {};
  }
  attachShader() {}
  linkProgram() {}
  getProgramParameter() {
    return this.linkOk;
  }
  deleteProgram() {
    this.deletedPrograms++;
  }
  useProgram() {}
  createBuffer() {
    return {};
  }
  bindBuffer() {}
  bufferData() {}
  deleteBuffer() {
    this.deletedBuffers++;
  }
  getAttribLocation() {
    return 0;
  }
  enableVertexAttribArray() {}
  vertexAttribPointer() {}
  getUniformLocation(_program, name) {
    return this.uniformNull && name === 'scale' ? null : {name};
  }
  createTexture() {
    this.textureCalls++;
    return this.textureCalls === this.textureFailAt ? null : {};
  }
  activeTexture() {}
  bindTexture() {}
  texParameteri() {}
  uniform1i() {}
  pixelStorei() {}
  deleteTexture() {
    this.deletedTextures++;
  }
  getExtension() {
    return {
      loseContext: () => {
        this.loseCalls++;
      },
    };
  }
  isContextLost() {
    return this.lost;
  }
  viewport() {}
  uniform2f() {}
  texImage2D(...args) {
    this.texImages.push(args);
  }
  drawArrays() {}
}

function fakeCanvas(gl, context2d = null) {
  return {
    width: 0,
    height: 0,
    contextCalls: [],
    getContext(mode) {
      this.contextCalls.push(mode);
      return mode === 'webgl' ? gl : context2d;
    },
  };
}

test('WebGL renderer uploads planes and dispose is idempotent', () => {
  const gl = new FakeGl();
  const canvas = fakeCanvas(gl);
  const renderer = createYuvRenderer(canvas);
  assert.ok(renderer instanceof YuvRenderer);
  renderer.draw({
    width: 16,
    height: 16,
    stride: 16,
    paddedHeight: 16,
    y: new Uint8Array(256),
    cb: new Uint8Array(64),
    cr: new Uint8Array(64),
  });
  assert.deepEqual([canvas.width, canvas.height], [16, 16]);
  assert.deepEqual(
    gl.texImages.map((args) => [args[3], args[4]]),
    [
      [16, 16],
      [8, 8],
      [8, 8],
    ],
  );
  renderer.dispose();
  assert.deepEqual(
    [gl.deletedTextures, gl.deletedBuffers, gl.deletedPrograms, gl.loseCalls],
    [3, 1, 1, 1],
  );
  renderer.dispose();
  assert.deepEqual(
    [gl.deletedTextures, gl.deletedBuffers, gl.deletedPrograms, gl.loseCalls],
    [3, 1, 1, 1],
  );
  assert.throws(
    () =>
      renderer.draw({
        width: 16,
        height: 16,
        stride: 16,
        paddedHeight: 16,
        y: new Uint8Array(256),
        cb: new Uint8Array(64),
        cr: new Uint8Array(64),
      }),
    /disposed/,
  );
});

test('WebGL renderer reports a lost context on draw', () => {
  const gl = new FakeGl();
  const renderer = createYuvRenderer(fakeCanvas(gl));
  gl.lost = true;
  assert.throws(
    () =>
      renderer.draw({
        width: 16,
        height: 16,
        stride: 16,
        paddedHeight: 16,
        y: new Uint8Array(256),
        cb: new Uint8Array(64),
        cr: new Uint8Array(64),
      }),
    /context was lost/,
  );
  renderer.dispose();
});

test('shader compile failure releases the shader and never tries 2D on the GL canvas', () => {
  const gl = new FakeGl({compileOk: false});
  const canvas = fakeCanvas(gl);
  assert.throws(() => createYuvRenderer(canvas), /Video shader: shader boom/);
  assert.equal(gl.deletedShaders, 1);
  assert.deepEqual(canvas.contextCalls, ['webgl']);
});

test('shader link failure releases the program', () => {
  const gl = new FakeGl({linkOk: false});
  assert.throws(() => createYuvRenderer(fakeCanvas(gl)), /Cannot link video shader/);
  assert.equal(gl.deletedPrograms, 1);
  assert.equal(gl.deletedShaders, 2);
});

test('texture allocation failure releases earlier textures, buffer and program', () => {
  const gl = new FakeGl({textureFailAt: 2});
  assert.throws(() => createYuvRenderer(fakeCanvas(gl)), /Cannot allocate video texture/);
  assert.deepEqual([gl.deletedTextures, gl.deletedBuffers, gl.deletedPrograms], [1, 1, 1]);
});

test('missing scale uniform releases buffer and program', () => {
  const gl = new FakeGl({uniformNull: true});
  assert.throws(() => createYuvRenderer(fakeCanvas(gl)), /Missing video uniform/);
  assert.deepEqual([gl.deletedBuffers, gl.deletedPrograms], [1, 1]);
});

test('canvas 2D fallback draws, resizes, tolerates truncated planes and rejects use after dispose', (t) => {
  installGlobal(
    t,
    'ImageData',
    class {
      constructor(data, width, height) {
        this.data = data;
        this.width = width;
        this.height = height;
      }
    },
  );
  const context2d = {
    puts: [],
    putImageData(image) {
      this.puts.push(image);
    },
  };
  const canvas = fakeCanvas(null, context2d);
  const renderer = createYuvRenderer(canvas);
  const frame = allocateFrame(16, 16);
  frame.y.fill(16);
  frame.cb.fill(128);
  frame.cr.fill(128);
  renderer.draw(frame);
  assert.deepEqual([canvas.width, canvas.height], [16, 16]);
  assert.equal(context2d.puts.length, 1);
  assert.deepEqual([context2d.puts[0].width, context2d.puts[0].height], [16, 16]);
  assert.deepEqual([...context2d.puts[0].data.slice(0, 4)], [0, 0, 0, 255]);
  // A truncated plane rejects in the SIMD converter and falls back to JS.
  assert.doesNotThrow(() => renderer.draw({...frame, cb: new Uint8Array(1)}));
  assert.equal(context2d.puts.length, 2);
  renderer.dispose();
  renderer.dispose();
  assert.throws(() => renderer.draw(frame), /disposed/);
});

test('renderer creation fails when neither context can be created', () => {
  assert.throws(
    () => createYuvRenderer(fakeCanvas(null, null)),
    /Cannot create a movie graphics context/,
  );
});
