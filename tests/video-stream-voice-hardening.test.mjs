import test from 'node:test';
import assert from 'node:assert/strict';
import {StreamMovieVoice} from '../dist/video/stream-voice.js';
import {BrowserStreamMoviePlayer} from '../dist/video/browser-stream-player.js';
import {allocateFrame} from '../dist/video/frame.js';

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
  static failOpenPost = false;
  static errorOnOpen = false;
  constructor() {
    if (FakeWorker.throwOnConstruct) throw new Error('worker unavailable');
    this.requests = [];
    this.terminated = false;
    this.terminateCalls = 0;
    FakeWorker.instances.push(this);
  }
  postMessage(message) {
    if (FakeWorker.failOpenPost && message.type === 'open') throw new Error('post boom');
    this.requests.push(message);
    if (FakeWorker.errorOnOpen && message.type === 'open')
      this.onmessage({data: {type: 'error', message: 'bad stream'}});
  }
  terminate() {
    this.terminated = true;
    this.terminateCalls++;
  }
  send(data) {
    this.onmessage({data});
  }
  batch({info, frames, audio = [], done = false, decodeMs = 1}) {
    this.send({type: 'batch', info, frames, audio, done, decodeMs});
  }
  pulls() {
    return this.requests.filter((r) => r.type === 'pull').length;
  }
}

function installWorker(t) {
  FakeWorker.instances.length = 0;
  FakeWorker.throwOnConstruct = false;
  FakeWorker.failOpenPost = false;
  FakeWorker.errorOnOpen = false;
  installGlobal(t, 'Worker', FakeWorker);
  t.after(() => {
    FakeWorker.throwOnConstruct = false;
    FakeWorker.failOpenPost = false;
    FakeWorker.errorOnOpen = false;
  });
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
// StreamMovieVoice hardening

test('stream voice terminates its worker and disconnects its gain when opening postMessage fails', (t) => {
  installWorker(t);
  FakeWorker.failOpenPost = true;
  const context = fakeAudioContext();
  assert.throws(() => new StreamMovieVoice(context, {kind: 'blob', blob: new Blob()}), /post boom/);
  const worker = FakeWorker.instances.at(-1);
  assert.equal(worker.terminated, true);
  assert.equal(context.gains.length, 1);
  assert.equal(context.gains[0].disconnects, 1);
});

test('stream voice worker onerror stops nodes, disconnects gain once and ignores late batches', (t) => {
  installWorker(t);
  const context = fakeAudioContext();
  const voice = new StreamMovieVoice(context, {kind: 'blob', blob: new Blob()});
  const worker = FakeWorker.instances.at(-1);
  voice.pause(false);
  worker.batch({
    info: makeInfo(),
    frames: timestampedFrames(0, 8),
    audio: [{start: 0, timestamp: 0, channels: [new Float32Array(48000)]}],
  });
  assert.equal(context.nodes.length, 1);
  let prevented = false;
  worker.onerror({preventDefault: () => (prevented = true), message: 'worker boom'});
  assert.equal(prevented, true);
  assert.equal(worker.terminated, true);
  assert.equal(context.nodes[0].stopCalls, 1);
  assert.ok(context.nodes[0].disconnects >= 1);
  assert.equal(context.nodes[0].onended, null);
  assert.equal(context.gains[0].disconnects, 1);
  assert.throws(
    () => voice.snapshot(),
    (error) =>
      /Movie decoding failed/.test(error.message) && /worker boom/.test(error.cause?.message),
  );
  worker.batch({info: makeInfo(), frames: timestampedFrames(8, 8), audio: []});
  assert.equal(context.nodes.length, 1, 'late batch after worker error schedules nothing');
  voice.dispose();
  voice.dispose();
  assert.equal(context.gains[0].disconnects, 1, 'dispose does not double disconnect gain');
});

test('stream voice worker onmessageerror teardown is idempotent and preserves the failure', (t) => {
  installWorker(t);
  const context = fakeAudioContext();
  const voice = new StreamMovieVoice(context, {kind: 'blob', blob: new Blob()});
  const worker = FakeWorker.instances.at(-1);
  voice.pause(false);
  worker.batch({
    info: makeInfo(),
    frames: timestampedFrames(0, 8),
    audio: [{start: 0, timestamp: 0, channels: [new Float32Array(48000)]}],
  });
  worker.onmessageerror();
  assert.equal(worker.terminated, true);
  assert.equal(context.nodes[0].stopCalls, 1);
  assert.equal(context.gains[0].disconnects, 1);
  assert.throws(
    () => voice.snapshot(),
    (error) => /could not be transferred/.test(error.cause?.message),
  );
  voice.dispose();
  assert.equal(context.gains[0].disconnects, 1);
});

test('stream voice disconnects a source node and gain when AudioBufferSourceNode.start throws', (t) => {
  installWorker(t);
  const context = fakeAudioContext();
  const broken = {
    buffer: undefined,
    onended: null,
    disconnects: 0,
    stops: 0,
    connect() {},
    disconnect() {
      broken.disconnects++;
    },
    stop() {
      broken.stops++;
    },
    start() {
      throw new Error('start boom');
    },
  };
  context.createBufferSource = () => {
    context.nodes.push(broken);
    return broken;
  };
  const voice = new StreamMovieVoice(context, {kind: 'blob', blob: new Blob()});
  const worker = FakeWorker.instances.at(-1);
  voice.pause(false);
  worker.batch({
    info: makeInfo(),
    frames: timestampedFrames(0, 8),
    audio: [{start: 0, timestamp: 0, channels: [new Float32Array(48000)]}],
  });
  assert.equal(worker.terminated, true);
  assert.equal(broken.onended, null);
  assert.ok(broken.disconnects >= 1);
  assert.equal(broken.stops, 0, 'a never-started node is disconnected, not stopped');
  assert.equal(context.gains[0].disconnects, 1);
  assert.throws(
    () => voice.snapshot(),
    (error) =>
      /Movie decoding failed/.test(error.message) && /start boom/.test(error.cause?.message),
  );
});

test('stream voice late duplicate frames and PCM do not rewind the clock or double schedule audio', (t) => {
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
    frames: timestampedFrames(0, 50),
    audio: [{start: 0, timestamp: 0, channels: [new Float32Array(144000)]}],
  });
  assert.equal(context.nodes.length, 1);
  context.currentTime = 2.52;
  assert.equal(voice.snapshot().positionMs, 2500);
  // A worker replay of already decoded frames and PCM (0.5s..1.5s) arrives late.
  worker.batch({
    info,
    frames: timestampedFrames(0, 6),
    audio: [{start: 24000, timestamp: 0.5, channels: [new Float32Array(48000)]}],
  });
  const snapshot = voice.snapshot();
  assert.equal(snapshot.positionMs, 2500, 'late duplicate chunks must not rewind the clock');
  assert.equal(snapshot.status, 5);
  assert.equal(snapshot.frame.index, 25);
  assert.equal(context.nodes.length, 1, 'duplicate PCM creates no second source node');
  assert.equal(voice.decoding.videoStalls, 0);
  assert.equal(voice.decoding.audioStalls, 0);
  assert.equal(voice.decoding.batches, 2);
  voice.dispose();
});

test('stream voice resumes after a stall with one decoded frame just under 0.1s of float time', (t) => {
  installWorker(t);
  const context = fakeAudioContext();
  const voice = new StreamMovieVoice(context, {kind: 'blob', blob: new Blob()});
  const worker = FakeWorker.instances.at(-1);
  const info = makeInfo({
    frameCount: 100,
    duration: 10,
    channels: 0,
    sampleRate: 0,
    sampleCount: 0,
    videoEndTime: 10,
    audioEndTime: 0,
  });
  voice.pause(false);
  worker.batch({info, frames: timestampedFrames(0, 2), audio: []});
  context.currentTime = 0.52;
  assert.equal(voice.snapshot().positionMs, 200);
  assert.equal(voice.decoding.videoStalls, 1);
  // One more 10fps frame ends at 0.3; 0.3 - 0.2 is 0.09999999999999998 in binary floats.
  worker.batch({info, frames: timestampedFrames(2, 1), audio: []});
  context.currentTime = 0.62;
  const snapshot = voice.snapshot();
  // Resumed at 0.52 with the 20ms start lead, so the clock reaches 0.2 + 0.08 = 0.28.
  assert.ok(
    snapshot.positionMs >= 279 && snapshot.positionMs <= 280,
    `resumed after the single 0.1s frame arrived, got ${snapshot.positionMs}`,
  );
  assert.equal(snapshot.frame.index, 2);
  assert.equal(voice.decoding.videoStalls, 1);
  voice.dispose();
});

test('stream voice looping resets decoded video end so the old-cycle tail does not stall', (t) => {
  installWorker(t);
  const context = fakeAudioContext();
  const voice = new StreamMovieVoice(context, {kind: 'blob', blob: new Blob()});
  const worker = FakeWorker.instances.at(-1);
  const info = makeInfo({
    duration: 2,
    frameCount: 20,
    videoEndTime: 1.5,
    channels: 0,
    sampleRate: 0,
    sampleCount: 0,
    audioEndTime: 0,
  });
  voice.loop(true);
  voice.pause(false);
  worker.batch({info, frames: timestampedFrames(0, 20), audio: [], done: true});
  context.currentTime = 1.32;
  assert.equal(voice.snapshot().positionMs, 1300);
  const nextWorker = FakeWorker.instances.at(-1);
  assert.notEqual(nextWorker, worker);
  assert.equal(worker.terminated, true);
  context.currentTime = 1.62;
  const snapshot = voice.snapshot();
  assert.equal(snapshot.positionMs, 1600);
  assert.equal(snapshot.frame.index, 16);
  assert.equal(voice.decoding.videoStalls, 0, 'old video end must not stall the new cycle');
  voice.dispose();
});

test('stream voice looping reopen failure surfaces an error and tears down gain', (t) => {
  installWorker(t);
  const context = fakeAudioContext();
  const voice = new StreamMovieVoice(context, {kind: 'blob', blob: new Blob()});
  const worker = FakeWorker.instances.at(-1);
  const info = makeInfo({duration: 2, frameCount: 20, channels: 0, sampleRate: 0, sampleCount: 0});
  voice.loop(true);
  voice.pause(false);
  FakeWorker.throwOnConstruct = true;
  worker.batch({info, frames: timestampedFrames(0, 8), audio: [], done: true});
  assert.equal(worker.terminated, true);
  assert.equal(context.gains[0].disconnects, 1);
  assert.throws(
    () => voice.snapshot(),
    (error) =>
      /Movie decoding failed/.test(error.message) &&
      /worker unavailable/.test(error.cause?.message),
  );
});

test('stream voice skips empty or channel-short PCM chunks and decodes valid ones', (t) => {
  installWorker(t);
  const context = fakeAudioContext();
  const voice = new StreamMovieVoice(context, {kind: 'blob', blob: new Blob()});
  const worker = FakeWorker.instances.at(-1);
  const info = makeInfo({channels: 2, sampleCount: 192000});
  voice.pause(false);
  assert.doesNotThrow(() =>
    worker.batch({
      info,
      frames: timestampedFrames(0, 8),
      audio: [
        {start: 0, timestamp: 0, channels: []},
        {start: 0, timestamp: 0, channels: [new Float32Array(0)]},
        {start: 0, timestamp: 0, channels: [new Float32Array(4800)]},
        {
          start: 0,
          timestamp: 0,
          channels: [new Float32Array(96000), new Float32Array(96000)],
        },
      ],
    }),
  );
  assert.equal(voice.metadata, info);
  assert.equal(voice.decoding.batches, 1);
  assert.equal(context.nodes.length, 1);
  assert.equal(context.nodes[0].offset, 0);
  voice.dispose();
});

test('stream voice clamps non-finite volume values', (t) => {
  installWorker(t);
  const context = fakeAudioContext();
  const voice = new StreamMovieVoice(context, {kind: 'blob', blob: new Blob()});
  const gain = context.gains[0].gain;
  voice.volume(NaN);
  assert.equal(gain.value, 0);
  voice.volume(Infinity);
  assert.equal(gain.value, 1);
  voice.volume(-Infinity);
  assert.equal(gain.value, 0);
  voice.volume(2);
  assert.equal(gain.value, 1);
  voice.volume(-1);
  assert.equal(gain.value, 0);
  voice.dispose();
});

// ---------------------------------------------------------------------------
// BrowserStreamMoviePlayer hardening

test('browser player closeAndJoin joins a pending frame delivery before closing its context', async (t) => {
  installWorker(t);
  const context = fakeAudioContext();
  const {player, worker} = await openPlayer(t, context, {
    info: makeInfo(),
    frames: timestampedFrames(0, 4),
    audio: [],
  });
  let release;
  const received = [];
  player.start((frame) => {
    received.push(frame.index);
    return new Promise((resolve) => {
      release = resolve;
    });
  });
  assert.deepEqual(received, [0]);
  const closing = player.closeAndJoin();
  assert.equal(worker.terminated, true);
  assert.equal(context.closeCalls, 0, 'borrowed frame still owns the device');
  release();
  await closing;
  assert.equal(context.closeCalls, 1);
  assert.deepEqual(received, [0]);
  assert.equal(player.closeAndJoin(), closing);
});

test('browser player finishEarly during a pending delivery stops scheduling further polls', async (t) => {
  installWorker(t);
  const scheduled = [];
  const document = fakeDocument({
    defaultView: {
      requestAnimationFrame(callback) {
        scheduled.push(callback);
        return scheduled.length;
      },
      cancelAnimationFrame() {},
      addEventListener() {},
      removeEventListener() {},
    },
  });
  const context = fakeAudioContext();
  const {player} = await openPlayer(t, context, {
    document,
    info: makeInfo(),
    frames: timestampedFrames(0, 4),
    audio: [],
  });
  let release;
  const received = [];
  player.start((frame) => {
    received.push(frame.index);
    return new Promise((resolve) => {
      release = resolve;
    });
  });
  player.finishEarly();
  assert.equal(player.position, 2);
  release();
  await flushMicrotasks();
  assert.deepEqual(received, [0]);
  assert.equal(scheduled.length, 0, 'finishEarly suppresses the next presentation poll');
  await player.closeAndJoin();
  assert.equal(context.closeCalls, 1);
});

test('browser player ignores a receiver rejection that arrives after finishEarly', async (t) => {
  installWorker(t);
  const context = fakeAudioContext();
  const {player} = await openPlayer(t, context, {
    info: makeInfo(),
    frames: timestampedFrames(0, 4),
    audio: [],
  });
  let reject;
  player.start(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  player.finishEarly();
  reject(new Error('late render failure'));
  await flushMicrotasks();
  assert.doesNotThrow(() => player.position);
  assert.equal(player.position, 2);
  await player.closeAndJoin();
  assert.equal(context.closeCalls, 1);
});

test('browser player ignores receiver rejection after closeAndJoin and still closes its context', async (t) => {
  installWorker(t);
  const context = fakeAudioContext();
  const {player} = await openPlayer(t, context, {
    info: makeInfo(),
    frames: timestampedFrames(0, 4),
    audio: [],
  });
  let reject;
  player.start(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  const closing = player.closeAndJoin();
  reject(new Error('late render failure'));
  await closing;
  assert.equal(context.closeCalls, 1);
  assert.doesNotThrow(() => player.position);
});

test('browser player finishEarly called from inside the receiver stops the presentation loop', async (t) => {
  installWorker(t);
  const scheduled = [];
  const document = fakeDocument({
    defaultView: {
      requestAnimationFrame(callback) {
        scheduled.push(callback);
        return scheduled.length;
      },
      cancelAnimationFrame() {},
      addEventListener() {},
      removeEventListener() {},
    },
  });
  const context = fakeAudioContext();
  const {player} = await openPlayer(t, context, {
    document,
    info: makeInfo(),
    frames: timestampedFrames(0, 4),
    audio: [],
  });
  const received = [];
  player.start((frame) => {
    received.push(frame.index);
    player.finishEarly();
  });
  await flushMicrotasks();
  assert.deepEqual(received, [0]);
  assert.equal(scheduled.length, 0);
  assert.equal(player.position, 2);
  await player.closeAndJoin();
});

test('browser player closeAndJoin called reentrantly from receive joins that same delivery', async (t) => {
  installWorker(t);
  const context = fakeAudioContext();
  const {player} = await openPlayer(t, context, {
    info: makeInfo(),
    frames: timestampedFrames(0, 4),
    audio: [],
  });
  let closing;
  let release;
  const received = [];
  player.start((frame) => {
    received.push(frame.index);
    closing = player.closeAndJoin();
    return new Promise((resolve) => {
      release = resolve;
    });
  });
  assert.deepEqual(received, [0]);
  assert.ok(closing);
  await flushMicrotasks();
  assert.equal(context.closeCalls, 0, 'the reentrant close must wait for the borrowed frame');
  release();
  await closing;
  assert.equal(context.closeCalls, 1);
  assert.deepEqual(received, [0]);
});

test('browser player open surfaces a worker error during preparation and closes its context', async (t) => {
  installWorker(t);
  FakeWorker.errorOnOpen = true;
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
  await assert.rejects(
    BrowserStreamMoviePlayer.open(
      {kind: 'blob', blob: new Blob()},
      fakeDocument(),
      new AbortController().signal,
    ),
    (error) =>
      /Movie decoding failed/.test(error.message) && /bad stream/.test(error.cause?.message),
  );
  assert.equal(FakeWorker.instances.at(-1).terminated, true);
  assert.equal(context.gains[0].disconnects, 1);
  assert.equal(context.closeCalls, 1);
});

test('browser player open closes its context when the worker cannot be constructed', async (t) => {
  installWorker(t);
  FakeWorker.throwOnConstruct = true;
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
  await assert.rejects(
    BrowserStreamMoviePlayer.open(
      {kind: 'blob', blob: new Blob()},
      fakeDocument(),
      new AbortController().signal,
    ),
    /worker unavailable/,
  );
  assert.equal(context.gains[0].disconnects, 1);
  assert.equal(context.closeCalls, 1);
});

test('browser player open removes its abort listener when preparation is aborted', async (t) => {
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
  const reason = new Error('cancelled');
  let listener = null;
  let removed = 0;
  const signal = {
    aborted: false,
    reason: undefined,
    throwIfAborted() {
      if (this.aborted) throw this.reason;
    },
    addEventListener(type, callback) {
      if (type === 'abort') listener = callback;
    },
    removeEventListener(type, callback) {
      if (type === 'abort' && listener === callback) {
        listener = null;
        removed++;
      }
    },
  };
  const opening = BrowserStreamMoviePlayer.open(
    {kind: 'blob', blob: new Blob()},
    fakeDocument(),
    signal,
  );
  assert.ok(listener);
  signal.aborted = true;
  signal.reason = reason;
  listener();
  await assert.rejects(opening, (error) => error === reason);
  assert.equal(listener, null);
  assert.equal(removed, 1);
  assert.equal(FakeWorker.instances.at(-1).terminated, true);
  assert.equal(context.closeCalls, 1);
});
