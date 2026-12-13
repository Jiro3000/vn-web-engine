import assert from 'node:assert/strict';
import {test} from 'node:test';
import {SiglusOmvPlayback} from '../dist/video/siglus-omv-playback.js';
import {BrowserFullscreenMoviePlayer} from '../dist/video/fullscreen-movie.js';
import {BrowserStreamMoviePlayer} from '../dist/video/browser-stream-player.js';
import {readMovieBatch} from '../dist/video/movie-batch.js';
import {I420Rgba} from '../dist/video/i420-rgba.js';
import {allocateFrame} from '../dist/video/frame.js';
import {movieRgba} from '../dist/video/rgba.js';

// Deterministic microtask flush: advances promise chains without any
// wall-clock waiting or exact performance.now() differences.
async function flush() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

function installGlobal(t, key, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, {configurable: true, writable: true, value});
  t.after(() => {
    if (original) Object.defineProperty(globalThis, key, original);
    else delete globalThis[key];
  });
}

class FakeImageData {
  constructor(data, width, height) {
    this.data = data;
    this.width = width;
    this.height = height;
  }
}

// ---------------------------------------------------------------------------
// SiglusOmvPlayback clock (native draw-object fields: raw time dword
// +0x15f8, loop byte +0x110/+0x268, ended byte +0x111). All times below use
// a frozen mock performance.now().

function clockMovie(loop, info = {duration: 4000, frameTime: 1000}) {
  const movie = Object.create(SiglusOmvPlayback.prototype);
  Object.assign(movie, {
    info,
    pausedAt: 0,
    startedAt: undefined,
    loop,
    connections: new Set(),
    disposed: false,
    presented: undefined,
  });
  movie.decoded = [];
  movie.decode = async (index) => {
    movie.decoded.push(index);
    movie.presented = {index};
  };
  return movie;
}

test('OMV clock: play advances, pause freezes the raw counter, resume continues', (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const movie = clockMovie(false);
  assert.equal(movie.playing, false);
  assert.equal(movie.active, true, 'prepared but paused movie is active (check_movie 0x6036b0)');
  movie.play();
  now = 1500;
  assert.equal(movie.elapsed, 1500);
  assert.equal(movie.playing, true);
  movie.pause();
  now = 9000;
  assert.equal(movie.rawTime, 1500, 'pause freezes the raw clock');
  assert.equal(movie.elapsed, 1500);
  assert.equal(movie.playing, false);
  assert.equal(movie.active, true, 'still active while paused before the end');
  movie.play();
  now = 9500;
  assert.equal(movie.elapsed, 2000, 'resume continues from the frozen position');
});

test('OMV clock: double play does not reset and double pause does not drift', (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const movie = clockMovie(false);
  movie.play();
  now = 1000;
  movie.play();
  now = 2000;
  assert.equal(movie.elapsed, 2000, 'second play() is a no-op while started');
  movie.pause();
  const paused = movie.rawTime;
  now = 5000;
  movie.pause();
  assert.equal(movie.rawTime, paused);
});

test('OMV clock: seek rebases a playing clock and stores the raw signed dword', (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const movie = clockMovie(false);
  movie.seek(2500.9);
  assert.equal(movie.pausedAt, 2500, 'seek truncates like the native dword store at 0x55c284');
  movie.seek(-2500.9);
  assert.equal(movie.pausedAt, -2500, 'truncation is toward zero (C int conversion)');
  movie.seek(2147483648 + 5);
  assert.equal(movie.pausedAt, -2147483643, 'values wrap as a signed 32-bit dword');
  movie.seek(1000);
  movie.play();
  now = 5000;
  assert.equal(movie.elapsed, 4000, 'raw 6000 clamps to the 4000 duration');
  movie.seek(1000);
  assert.equal(movie.elapsed, 1000, 'seek while playing takes effect immediately');
  assert.equal(movie.playing, true, 'seek does not pause a playing movie');
  now = 5500;
  assert.equal(movie.elapsed, 1500);
});

test('OMV clock: looping wraps elapsed but keeps raw overshoot; one-shot clamps elapsed only', (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const loop = clockMovie(true);
  loop.seek(4500);
  assert.equal(loop.elapsed, 500, 'loop elapsed wraps by duration');
  assert.equal(loop.rawTime, 4500, 'raw counter is unbounded (get_movie_time remainder source)');
  assert.equal((loop.rawTime | 0) % 4000, 500);
  assert.equal(loop.active, true);
  loop.play();
  now = 1500;
  assert.equal(loop.rawTime, 6000);
  assert.equal(loop.elapsed, 2000);
  assert.equal(loop.playing, true, 'looping movie never reaches its end');

  const once = clockMovie(false);
  now = 0;
  once.play();
  now = 4500;
  assert.equal(once.elapsed, 4000, 'one-shot elapsed clamps at duration');
  assert.equal(once.rawTime, 4500, 'raw overshoot survives the clamp');
  assert.equal(once.active, false);
  assert.equal(once.playing, false);
  once.pause();
  assert.equal(once.rawTime, 4500, 'pause at the end freezes the overshoot (native +0x15f8)');
  assert.equal((once.rawTime | 0) % 4000, 500, 'get_movie_time still returns the signed remainder');
});

test('OMV clock: negative seek selects frame 0 and stays active', async (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  for (const loop of [false, true]) {
    const movie = clockMovie(loop);
    movie.seek(-500);
    assert.equal(movie.elapsed, -500);
    assert.equal(movie.active, true, 'seek below zero clears the derived ended state');
    assert.equal(movie.playing, false);
    await movie.restoreFrame(-500);
    assert.deepEqual(movie.decoded, [0], 'time <= 0 gates to frame 0 (native 0x6f78fd)');
    assert.equal(movie.pausedAt, -500, 'the raw signed seek position is preserved');
  }
});

test('OMV frame selection: a time exactly on a frame boundary belongs to the earlier frame', async () => {
  // Native frame search at 0x6f78f0 returns the first frame whose end time
  // is >= the time (cmp/jle at 0x6f79a0), unlike a plain floor division.
  const movie = clockMovie(false);
  const expected = new Map([
    [0, 0],
    [999, 0],
    [1000, 0],
    [1001, 1],
    [1999, 1],
    [2000, 1],
    [2001, 2],
    [3000, 2],
    [3001, 3],
    [4000, 3],
    [99999, 3],
  ]);
  for (const [time, frame] of expected) {
    movie.presented = undefined;
    movie.decoded.length = 0;
    await movie.restoreFrame(time);
    assert.deepEqual(movie.decoded, [frame], `restoreFrame(${time})`);
  }
});

test('OMV frame selection: looping restarts at exact multiples and clamps one-shot final frame', async () => {
  const loop = clockMovie(true);
  for (const [time, frame] of [
    [4000, 0],
    [4500, 0],
    [5000, 0],
    [5001, 1],
    [7000, 2],
    [8000, 0],
    [8001, 0],
  ]) {
    loop.presented = undefined;
    loop.decoded.length = 0;
    await loop.restoreFrame(time);
    assert.deepEqual(loop.decoded, [frame], `loop restoreFrame(${time})`);
  }
  const once = clockMovie(false);
  once.presented = undefined;
  await once.restoreFrame(4000);
  assert.deepEqual(
    once.decoded,
    [3],
    'one-shot at duration shows the final frame (native 0x6f792c)',
  );
});

test('OMV frame selection: degenerate frameTime/duration never decode a non-integer index', async () => {
  for (const info of [
    {duration: 4000, frameTime: 0},
    {duration: 0, frameTime: 1000},
    {duration: 0, frameTime: 0},
  ]) {
    for (const loop of [false, true]) {
      const movie = clockMovie(loop, info);
      await movie.restoreFrame(100);
      assert.deepEqual(movie.decoded, [0], `loop=${loop} info=${JSON.stringify(info)}`);
      assert.ok(Number.isInteger(movie.decoded[0]));
    }
  }
});

test('OMV end_loop: looping movie ends after the current cycle, keeping its cycle position', (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const movie = clockMovie(true);
  movie.play();
  now = 4500;
  assert.equal(movie.needsEndCheck, false);
  movie.endLoop();
  assert.equal(movie.rawTime, 500, 'looping raw clock converts to the current cycle position');
  assert.equal(movie.elapsed, 500);
  assert.equal(movie.active, true, 'the current cycle still has to play out');
  assert.equal(movie.needsEndCheck, true, 'a final tick is now required');
  now = 5200;
  assert.equal(movie.rawTime, 1200);
  assert.equal(movie.elapsed, 1200);
  now = 8000;
  assert.equal(movie.elapsed, 4000, 'ends at the end of the converted cycle, not immediately');
  assert.equal(movie.active, false);
});

test('OMV end_loop: already one-shot movie keeps its raw overshoot for get_movie_time', () => {
  const ended = clockMovie(false);
  ended.seek(4500);
  assert.equal((ended.rawTime | 0) % 4000, 500);
  ended.endLoop();
  assert.equal(ended.rawTime, 4500, 'native jt[171] at 0x55c32b only clears the loop byte');
  assert.equal((ended.rawTime | 0) % 4000, 500, 'get_movie_time remainder is unchanged');
  assert.equal(ended.elapsed, 4000);
  assert.equal(ended.active, false);

  const mid = clockMovie(false);
  mid.seek(1500);
  mid.endLoop();
  assert.equal(mid.rawTime, 1500, 'mid-movie non-loop end_loop is a clock no-op');
  assert.equal(mid.elapsed, 1500);
  assert.equal(mid.active, true);

  const firstCycle = clockMovie(true);
  firstCycle.seek(1500);
  firstCycle.endLoop();
  assert.equal(firstCycle.rawTime, 1500, 'looping conversion inside the first cycle is identity');
  assert.equal(firstCycle.active, true);
});

test('OMV active/needsEndCheck matrix across prepare, play, end and dispose', (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const once = clockMovie(false);
  assert.deepEqual(
    [once.active, once.playing, once.needsEndCheck],
    [true, false, false],
    'prepared paused one-shot',
  );
  once.play();
  assert.deepEqual([once.active, once.playing, once.needsEndCheck], [true, true, true]);
  now = 4500;
  assert.deepEqual(
    [once.active, once.playing, once.needsEndCheck],
    [false, false, true],
    'playing past the end still needs its final tick',
  );
  once.pause();
  assert.deepEqual(
    [once.active, once.playing, once.needsEndCheck],
    [false, false, false],
    'paused at the end is settled',
  );
  once.seek(1000);
  assert.equal(once.active, true, 'seeking back from the end reactivates (native 0x55c29a setge)');

  const loop = clockMovie(true);
  loop.play();
  now = 9500;
  assert.deepEqual(
    [loop.active, loop.playing, loop.needsEndCheck],
    [true, true, false],
    'looping past a cycle boundary never needs an end check',
  );

  const disposed = clockMovie(false);
  disposed.play();
  disposed.disposed = true;
  assert.equal(disposed.active, false);
  assert.equal(disposed.playing, false);
  assert.equal(disposed.needsEndCheck, false);
});

test('OMV restoreFrame: same index skips decoding, playing state survives', async (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const movie = clockMovie(false);
  movie.presented = {index: 2};
  await movie.restoreFrame(2500);
  assert.deepEqual(movie.decoded, [], 'frame 2 already presented');
  assert.equal(movie.pausedAt, 2500);
  await movie.restoreFrame(3500);
  assert.deepEqual(movie.decoded, [3]);

  const playing = clockMovie(false);
  playing.play();
  await playing.restoreFrame(2500);
  assert.deepEqual(playing.decoded, [2]);
  assert.equal(
    playing.playing,
    true,
    'restoreFrame on a fresh movie is called before play() in save slots',
  );
  now = 100;
  assert.equal(playing.elapsed, 2600);
});

// ---------------------------------------------------------------------------
// SiglusOmvPlayback with a fake decoder worker and manual rAF registry.

class FakeWorker {
  static instances = [];
  sent = [];
  terminated = 0;
  onmessage = null;
  onerror = null;
  constructor() {
    FakeWorker.instances.push(this);
  }
  postMessage(message) {
    this.sent.push(message);
  }
  terminate() {
    this.terminated++;
  }
  reply(data) {
    this.onmessage({data});
  }
}

function installPlaybackGlobals(t) {
  FakeWorker.instances.length = 0;
  const raf = new Map();
  let nextId = 0;
  installGlobal(t, 'Worker', FakeWorker);
  installGlobal(t, 'ImageData', FakeImageData);
  installGlobal(t, 'requestAnimationFrame', (callback) => {
    const id = ++nextId;
    raf.set(id, callback);
    return id;
  });
  installGlobal(t, 'cancelAnimationFrame', (id) => raf.delete(id));
  const fireRaf = () => {
    const entry = raf.entries().next().value;
    assert.ok(entry, 'expected a scheduled animation frame');
    raf.delete(entry[0]);
    entry[1]();
  };
  return {raf, fireRaf};
}

const fakeSource = (bytes = new Uint8Array([1, 2, 3, 4])) => ({
  size: bytes.length,
  async read(offset, length) {
    return bytes.subarray(offset, offset + length);
  },
});

function fakeBitmap(label, closes) {
  return {
    label,
    close() {
      closes.push(label);
    },
  };
}

async function openPlayback(t, loop = false) {
  const closes = [];
  const signal = new AbortController().signal;
  const opening = SiglusOmvPlayback.open(fakeSource(), signal, loop);
  await flush();
  const worker = FakeWorker.instances.at(-1);
  assert.ok(worker, 'decoder worker created');
  const first = fakeBitmap('first', closes);
  worker.reply({
    width: 2,
    height: 2,
    duration: 4000,
    frameTime: 1000,
    firstFrame: {index: 0, bitmap: first},
  });
  const movie = await opening;
  return {movie, worker, closes, first, signal};
}

test('OMV playback: open installs info/first frame and requests are serialized through the queue', async (t) => {
  installPlaybackGlobals(t);
  const {movie, worker, closes} = await openPlayback(t);
  assert.equal(movie.width, 2);
  assert.equal(movie.height, 2);
  assert.equal(movie.duration, 4000);
  assert.equal(movie.presentedFrame, -1, 'nothing painted before connect');

  const first = movie.restoreFrame(2500);
  const second = movie.restoreFrame(3500);
  await flush();
  assert.equal(worker.sent.length, 2, 'open request plus the first frame request only');
  assert.deepEqual(worker.sent[1], {index: 2});
  const secondFrame = fakeBitmap('frame2', closes);
  worker.reply({index: 2, bitmap: secondFrame});
  await flush();
  assert.equal(worker.sent.length, 3, 'queued request is pumped after the reply');
  assert.deepEqual(worker.sent[2], {index: 3});
  const thirdFrame = fakeBitmap('frame3', closes);
  worker.reply({index: 3, bitmap: thirdFrame});
  await Promise.all([first, second]);
  assert.deepEqual(closes, ['first', 'frame2'], 'superseded bitmaps are closed in order');
});

test('OMV playback: close rejects pending work, terminates once, and late replies are released', async (t) => {
  installPlaybackGlobals(t);
  const {movie, worker, closes} = await openPlayback(t);
  const pending = movie.restoreFrame(2500);
  await flush();
  assert.deepEqual(worker.sent.at(-1), {index: 2});
  movie.close();
  await assert.rejects(pending, (error) => error.name === 'AbortError');
  assert.equal(worker.terminated, 1);
  assert.deepEqual(closes, ['first'], 'presented bitmap released on close');
  movie.close();
  assert.equal(worker.terminated, 1, 'close is idempotent');

  const late = fakeBitmap('late', closes);
  worker.reply({index: 2, bitmap: late});
  worker.reply({index: 2, pixels: new Uint8ClampedArray(16)});
  assert.deepEqual(
    closes,
    ['first', 'late'],
    'a late bitmap reply after close is closed, pixels need none',
  );

  await assert.rejects(movie.restoreFrame(500), (error) => error.name === 'AbortError');
  movie.play();
  assert.equal(movie.playing, false, 'play after dispose is a no-op');
});

test('OMV playback: aborting the owner signal closes the worker and releases the frame', async (t) => {
  installPlaybackGlobals(t);
  const closes = [];
  const controller = new AbortController();
  const opening = SiglusOmvPlayback.open(fakeSource(), controller.signal, false);
  await flush();
  const worker = FakeWorker.instances.at(-1);
  worker.reply({
    width: 2,
    height: 2,
    duration: 4000,
    frameTime: 1000,
    firstFrame: {index: 0, bitmap: fakeBitmap('first', closes)},
  });
  const movie = await opening;
  controller.abort();
  assert.equal(worker.terminated, 1);
  assert.deepEqual(closes, ['first']);
  assert.equal(movie.active, false);
});

test('OMV playback: pixel replies are wrapped with the movie dimensions and painted via putImageData', async (t) => {
  installPlaybackGlobals(t);
  const closes = [];
  const opening = SiglusOmvPlayback.open(fakeSource(), new AbortController().signal, false);
  await flush();
  const worker = FakeWorker.instances.at(-1);
  const firstPixels = new Uint8ClampedArray(16).fill(7);
  worker.reply({
    width: 2,
    height: 2,
    duration: 4000,
    frameTime: 1000,
    firstFrame: {index: 0, pixels: firstPixels},
  });
  const movie = await opening;
  const painted = [];
  const context = {
    putImageData(image, x, y) {
      painted.push({image, x, y});
    },
    drawImage() {
      assert.fail('pixel frames must not use drawImage');
    },
  };
  movie.connect({getContext: () => context, isConnected: true});
  assert.equal(painted.length, 1, 'connect paints the presented frame immediately');
  assert.equal(painted[0].image.data, firstPixels);
  assert.deepEqual([painted[0].image.width, painted[0].image.height], [2, 2]);

  const restoring = movie.restoreFrame(2500);
  await flush();
  const nextPixels = new Uint8ClampedArray(16).fill(9);
  worker.reply({index: 2, pixels: nextPixels});
  await restoring;
  assert.deepEqual(closes, [], 'pixel frames hold no releasable bitmap');
});

test('OMV connect: paused movie paints once, decodes seek targets, and stops when settled or detached', async (t) => {
  const {raf, fireRaf} = installPlaybackGlobals(t);
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const {movie, worker, closes} = await openPlayback(t);
  const draws = [];
  let composite = '';
  const canvas = {
    isConnected: true,
    getContext: () => ({
      set globalCompositeOperation(value) {
        composite = value;
      },
      get globalCompositeOperation() {
        return composite;
      },
      drawImage(bitmap, x, y) {
        draws.push({label: bitmap.label, composite, x, y});
      },
      putImageData() {
        assert.fail('bitmap frames must not use putImageData');
      },
    }),
  };
  movie.connect(canvas);
  assert.deepEqual(
    draws,
    [{label: 'first', composite: 'copy', x: 0, y: 0}],
    'copy composite, immediate paint',
  );
  assert.equal(movie.presentedFrame, 0);
  assert.equal(raf.size, 1, 'wake schedules one frame');

  fireRaf();
  assert.equal(raf.size, 0, 'paused and settled: no further wakeups');
  assert.equal(worker.sent.length, 1, 'no decode needed for the presented frame');

  movie.seek(2500);
  assert.equal(raf.size, 1, 'seek wakes the connection');
  fireRaf();
  assert.deepEqual(worker.sent.at(-1), {index: 2});
  assert.equal(raf.size, 1, 'a decode in flight keeps the loop waking');
  worker.reply({index: 2, bitmap: fakeBitmap('frame2', closes)});
  await flush();
  fireRaf();
  assert.equal(draws.at(-1).label, 'frame2');
  assert.equal(movie.presentedFrame, 2);
  assert.equal(raf.size, 0, 'settled again after painting the seek target');

  movie.seek(2600);
  fireRaf();
  assert.equal(worker.sent.length, 2, 'seek within the same frame does not re-decode');
  assert.equal(raf.size, 0);

  canvas.isConnected = false;
  movie.seek(3500);
  assert.equal(raf.size, 1);
  fireRaf();
  assert.equal(movie.connections.size, 0, 'detached canvas unregisters the connection');
  assert.equal(worker.sent.length, 2, 'no decode for a detached canvas');
  movie.seek(500);
  assert.equal(raf.size, 0, 'no wakeups remain after detachment');
  assert.deepEqual(
    closes,
    ['first'],
    'frame2 still presented and unreleased until replaced/closed',
  );
});

test('OMV connect: playing one-shot advances frames and clamps on the final frame', async (t) => {
  const {raf, fireRaf} = installPlaybackGlobals(t);
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const {movie, worker, closes} = await openPlayback(t);
  const labels = [];
  movie.connect({
    getContext: () => ({
      drawImage(bitmap) {
        labels.push(bitmap.label);
      },
      putImageData() {},
    }),
    isConnected: true,
  });
  movie.play();
  fireRaf();
  assert.deepEqual(worker.sent.slice(1), [], 'frame 0 already presented');
  assert.equal(raf.size, 1, 'playing keeps waking');

  now = 2500;
  fireRaf();
  assert.deepEqual(worker.sent.at(-1), {index: 2});
  worker.reply({index: 2, bitmap: fakeBitmap('frame2', closes)});
  await flush();
  fireRaf();
  assert.deepEqual(labels, ['first', 'frame2']);
  assert.equal(raf.size, 1);

  now = 4500;
  fireRaf();
  assert.deepEqual(worker.sent.at(-1), {index: 3}, 'past duration the final frame is requested');
  worker.reply({index: 3, bitmap: fakeBitmap('frame3', closes)});
  await flush();
  fireRaf();
  assert.deepEqual(labels, ['first', 'frame2', 'frame3']);
  assert.equal(movie.playing, false);
  assert.equal(movie.needsEndCheck, true, 'the sweep still owes this movie its final tick');
  assert.equal(raf.size, 0, 'no wakeups after the final frame is painted');
  assert.deepEqual(
    worker.sent.slice(1).map((request) => request.index),
    [2, 3],
  );
});

test('OMV playback: a single worker error reply rejects that decode without latching restoreFrame', async (t) => {
  installPlaybackGlobals(t);
  const {movie, worker, closes} = await openPlayback(t);
  const failing = movie.restoreFrame(2500);
  await flush();
  worker.reply({error: 'bad frame'});
  await assert.rejects(failing, /bad frame/);
  const retry = movie.restoreFrame(1500);
  await flush();
  assert.deepEqual(worker.sent.at(-1), {index: 1}, 'the next decode is still sent');
  worker.reply({index: 1, bitmap: fakeBitmap('frame1', closes)});
  await retry;
});

test('OMV connect: a decode failure latches the error for active/playing and stops wakeups', async (t) => {
  const {raf, fireRaf} = installPlaybackGlobals(t);
  const {movie, worker} = await openPlayback(t);
  movie.connect({
    getContext: () => ({drawImage() {}, putImageData() {}}),
    isConnected: true,
  });
  movie.seek(2500);
  fireRaf();
  assert.deepEqual(worker.sent.at(-1), {index: 2});
  worker.reply({error: 'decode boom'});
  await flush();
  assert.throws(() => movie.active, /decode boom/);
  assert.throws(() => movie.playing, /decode boom/);
  fireRaf();
  assert.equal(raf.size, 0, 'errored connections stop waking');
  const sent = worker.sent.length;
  await assert.rejects(movie.restoreFrame(3500), /decode boom/);
  assert.equal(worker.sent.length, sent, 'latched errors reject without new worker requests');
});

// ---------------------------------------------------------------------------
// readMovieBatch (shared software-movie intake).

const batchInfo = {
  width: 16,
  height: 16,
  frameRate: 64,
  frameCount: 640,
  duration: 10,
  sampleRate: 1000,
  channels: 2,
  sampleCount: 10000,
};
const batchFrame = (index, overrides = {}) => ({
  index,
  timestamp: index / 64,
  duration: 1 / 64,
  y: new Uint8Array(1),
  cb: new Uint8Array(1),
  cr: new Uint8Array(1),
  ...overrides,
});
const batchPcm = (start, length, index = 0, timestamp) => ({
  start,
  ...(timestamp === undefined ? {} : {timestamp}),
  channels: [new Float32Array(length).fill(index + 1), new Float32Array(length).fill(index + 1)],
});
function batchStream(batches, info = batchInfo) {
  const queue = [...batches];
  const stream = {
    info,
    async next() {
      const batch = queue.shift();
      if (!batch) return {frames: [], audio: [], done: true, ...(info ? {info} : {})};
      return {frames: [], audio: [], done: false, progress: 0, ...batch};
    },
  };
  return stream;
}

test('movie batch: seek filtering keeps the frame covering seek and drops audio ending at seek', async () => {
  const batch = await readMovieBatch(
    batchStream([
      {
        info: batchInfo,
        // frameRate 64 makes timestamps binary-exact: frame 63 ends at 1.0.
        frames: [batchFrame(63), batchFrame(64)],
        audio: [
          batchPcm(800, 200),
          batchPcm(900, 200),
          batchPcm(0, 300, 2, 0.75),
          batchPcm(0, 200, 3, 0.5),
        ],
      },
    ]),
    1,
    () => {},
  );
  assert.deepEqual(
    batch.frames.map((frame) => frame.index),
    [64],
    'a frame ending exactly at seek is already past',
  );
  assert.equal(batch.audio.length, 2);
  const [untimestamped, timestamped] = batch.audio;
  assert.equal(untimestamped.start, 1000);
  assert.equal(untimestamped.channels[0].length, 100);
  assert.equal(timestamped.start, 250);
  assert.equal(timestamped.timestamp, 1);
  assert.equal(timestamped.channels[0].length, 50);
});

test('movie batch: frames before stream info is known are held, then accepted in order', async () => {
  const batch = await readMovieBatch(
    batchStream(
      [
        {frames: [batchFrame(0), batchFrame(1)], audio: [batchPcm(0, 100)]},
        {info: batchInfo, frames: [batchFrame(2), batchFrame(3), batchFrame(4)]},
      ],
      undefined,
    ),
    0,
    () => {},
  );
  assert.deepEqual(
    batch.frames.map((frame) => frame.index),
    [0, 1, 2, 3, 4],
    'held frames precede the info batch, whose whole batch is kept like any other',
  );
  assert.equal(batch.audio.length, 1);
  assert.equal(batch.audio[0].channels[0].length, 100);
});

test('movie batch: held audio is trimmed with the late-arriving info rates', async () => {
  const batch = await readMovieBatch(
    batchStream(
      [
        {frames: [batchFrame(70)], audio: [batchPcm(900, 200)]},
        {info: batchInfo, frames: [batchFrame(71), batchFrame(72), batchFrame(73)]},
      ],
      undefined,
    ),
    1,
    () => {},
  );
  assert.deepEqual(
    batch.frames.map((frame) => frame.index),
    [70, 71, 72, 73],
  );
  assert.equal(batch.audio.length, 1);
  assert.equal(batch.audio[0].start, 1000, 'seek 1s at 1000 samples/s trims the held packet');
  assert.equal(batch.audio[0].channels[0].length, 100);
});

test('movie batch: stream-level info is used when batches omit it', async () => {
  const batch = await readMovieBatch(
    batchStream([{frames: [batchFrame(0), batchFrame(1), batchFrame(2), batchFrame(3)]}]),
    0,
    () => {},
  );
  assert.deepEqual(
    batch.frames.map((frame) => frame.index),
    [0, 1, 2, 3],
  );
});

test('movie batch: a stream ending without info returns its held frames unfiltered', async () => {
  const batch = await readMovieBatch(
    batchStream([{frames: [batchFrame(5)], audio: [batchPcm(0, 10)], done: true}], undefined),
    0,
    () => {},
  );
  assert.equal(batch.done, true);
  assert.deepEqual(
    batch.frames.map((frame) => frame.index),
    [5],
  );
  assert.equal(batch.audio[0].channels[0].length, 10);
});

test('movie batch: held audio piles count toward the interleave buffering limit', async () => {
  const batches = Array.from({length: 12}, (_, i) => ({
    frames: [],
    audio: [batchPcm(i * 44100, 44100)],
  }));
  await assert.rejects(
    readMovieBatch(batchStream(batches, undefined), 0, () => {}),
    /Movie interleave exceeds buffering limit/,
  );
});

test('movie batch: seeking progress is relative to the target, not 1 after the first frame', async (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const progress = [];
  const stream = batchStream([
    {info: batchInfo, frames: [batchFrame(0)]},
    {info: batchInfo, frames: [], audio: [batchPcm(0, 10)]},
    {info: batchInfo, frames: [batchFrame(319), batchFrame(320), batchFrame(321)]},
  ]);
  const originalNext = stream.next.bind(stream);
  stream.next = async () => {
    now += 300;
    return originalNext();
  };
  await readMovieBatch(stream, 0, (value) => progress.push(value));
  assert.equal(progress.length, 3);
  assert.equal(progress[0], 0, 'frame 0 of 640');
  assert.equal(progress[1], 0, 'an audio-only batch does not reset or jump progress');
  assert.ok(Math.abs(progress[2] - 321 / 640) < 1e-12, `expected ~0.502, got ${progress[2]}`);
  for (const value of progress) assert.ok(value >= 0 && value <= 1);
});

test('movie batch: seeking progress toward a nonzero seek uses the seek frame as target', async (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const progress = [];
  const stream = batchStream([
    {info: batchInfo, frames: [batchFrame(63)]},
    {info: batchInfo, frames: [batchFrame(64), batchFrame(65), batchFrame(66), batchFrame(67)]},
  ]);
  const originalNext = stream.next.bind(stream);
  stream.next = async () => {
    now += 300;
    return originalNext();
  };
  // seek 1s at 64fps: target frame 64. The first batch ends before seek, so
  // its frame is filtered but still advances the decoded position; the
  // second batch overshoots the target and progress clamps at 1.
  await readMovieBatch(stream, 1, (value) => progress.push(value));
  assert.equal(progress.length, 2);
  assert.ok(Math.abs(progress[0] - 63 / 64) < 1e-12);
  assert.equal(progress[1], 1);
});

// ---------------------------------------------------------------------------
// I420Rgba parity and validation.

function seededFrame(width, height, stride, paddedHeight, seed) {
  const frame = allocateFrame(width, height);
  frame.width = width;
  frame.height = height;
  frame.stride = stride;
  frame.paddedHeight = paddedHeight;
  frame.y = new Uint8Array(stride * paddedHeight);
  frame.cb = new Uint8Array((stride * paddedHeight) / 4);
  frame.cr = new Uint8Array((stride * paddedHeight) / 4);
  let state = seed >>> 0;
  const next = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state & 255;
  };
  for (const plane of [frame.y, frame.cb, frame.cr])
    for (let i = 0; i < plane.length; i++) plane[i] = next();
  return frame;
}

test('I420 conversion: kernel matches the JS movieRgba reference across shapes and strides', () => {
  const converter = I420Rgba.create();
  assert.ok(converter, 'embedded WASM kernel available under Node');
  const shapes = [
    [1, 1, 2, 2],
    [2, 2, 16, 16],
    [3, 5, 4, 6],
    [17, 17, 18, 18],
    [39, 25, 48, 32],
    [64, 64, 64, 64],
    [65, 65, 66, 66],
    [127, 3, 128, 16],
    [129, 2, 130, 2],
    [640, 360, 640, 360],
  ];
  for (const [width, height, stride, paddedHeight] of shapes) {
    const frame = seededFrame(width, height, stride, paddedHeight, 0x9e37 + width * 131 + height);
    assert.deepEqual(
      new Uint8Array(converter.convert(frame)),
      movieRgba(frame).pixels,
      `${width}x${height} stride ${stride} padded ${paddedHeight}`,
    );
    // Reconverting after the detailed sizes exercises the grow/reuse paths.
    const small = seededFrame(16, 16, 16, 16, 77);
    assert.deepEqual(new Uint8Array(converter.convert(small)), movieRgba(small).pixels);
  }
});

test('I420 conversion: BGRA swaps red and blue per pixel relative to RGBA', () => {
  const converter = I420Rgba.create();
  assert.ok(converter);
  const frame = seededFrame(31, 17, 32, 32, 4242);
  const rgba = new Uint8Array(converter.convert(frame, 'rgba'));
  const bgra = new Uint8Array(converter.convert(frame, 'bgra'));
  const swapped = new Uint8Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    swapped[i] = rgba[i + 2];
    swapped[i + 1] = rgba[i + 1];
    swapped[i + 2] = rgba[i];
    swapped[i + 3] = 255;
  }
  assert.deepEqual(bgra, swapped);
});

test('I420 conversion: limited-range black/white and opaque alpha are absolute', () => {
  const converter = I420Rgba.create();
  assert.ok(converter);
  const frame = allocateFrame(16, 16);
  frame.cb.fill(128);
  frame.cr.fill(128);
  frame.y.fill(16);
  assert.deepEqual([...converter.convert(frame).slice(0, 4)], [0, 0, 0, 255]);
  frame.y.fill(235);
  assert.deepEqual([...new Uint8Array(converter.convert(frame)).slice(0, 4)], [255, 255, 255, 255]);
});

test('I420 conversion: returned view is reused until the next call; copies stay independent', () => {
  const converter = I420Rgba.create();
  assert.ok(converter);
  const first = seededFrame(16, 16, 16, 16, 11);
  const second = seededFrame(16, 16, 16, 16, 22);
  const view = converter.convert(first);
  const snapshot = new Uint8Array(view);
  assert.deepEqual(snapshot, movieRgba(first).pixels);
  const next = converter.convert(second);
  assert.equal(next, view, 'same-dimension storage is retained');
  assert.deepEqual(
    new Uint8Array(view),
    movieRgba(second).pixels,
    'the old view now shows the new frame',
  );
  assert.deepEqual(snapshot, movieRgba(first).pixels, 'the earlier copy is unaffected');
});

test('I420 conversion: truncated planes and invalid dimensions throw RangeError without poisoning storage', () => {
  const converter = I420Rgba.create();
  assert.ok(converter);
  const good = seededFrame(16, 16, 16, 16, 99);
  converter.convert(good);
  assert.throws(
    () => converter.convert({...good, cb: new Uint8Array(3)}),
    (error) => error instanceof RangeError && /Truncated movie frame planes/.test(error.message),
  );
  assert.deepEqual(
    new Uint8Array(converter.convert(good)),
    movieRgba(good).pixels,
    'storage survives a rejected truncated frame',
  );

  const invalid = [
    {...seededFrame(16, 16, 32, 32, 5), width: 0},
    {...seededFrame(16, 16, 32, 32, 5), height: 0},
    {...seededFrame(16, 16, 32, 32, 5), width: 33},
    {...seededFrame(16, 16, 32, 32, 5), stride: 31},
    {...seededFrame(16, 16, 32, 32, 5), paddedHeight: 15},
    {...seededFrame(16, 16, 32, 32, 5), paddedHeight: 31},
    {...seededFrame(16, 16, 32, 32, 5), width: 16.5},
  ];
  for (const frame of invalid) {
    const fresh = I420Rgba.create();
    assert.throws(
      () => fresh.convert(frame),
      (error) => error instanceof RangeError,
      JSON.stringify({w: frame.width, h: frame.height, s: frame.stride, p: frame.paddedHeight}),
    );
    assert.deepEqual(new Uint8Array(fresh.convert(good)), movieRgba(good).pixels);
  }
});

test('I420 conversion: planes that are views into larger buffers convert from their own start', () => {
  const converter = I420Rgba.create();
  assert.ok(converter);
  const frame = seededFrame(18, 10, 18, 10, 1234);
  // Embed each plane at an offset in a larger backing store.
  const embed = (plane) => {
    const big = new Uint8Array(plane.length + 37).fill(0xee);
    big.set(plane, 37);
    return big.subarray(37);
  };
  const view = {...frame, y: embed(frame.y), cb: embed(frame.cb), cr: embed(frame.cr)};
  assert.deepEqual(new Uint8Array(converter.convert(view)), movieRgba(frame).pixels);
});

// ---------------------------------------------------------------------------
// BrowserFullscreenMoviePlayer (fake DOM, fake stream player).

const asfBytes = () => {
  const bytes = new Uint8Array(32);
  bytes.set([
    0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11, 0xa6, 0xd9, 0x00, 0xaa, 0x00, 0x62, 0xce, 0x6c,
  ]);
  return bytes;
};
const plainBytes = () => new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 5, 6, 7, 8]);

function fakeFullscreen(t, {sources = {}, videoPlay, openHook} = {}) {
  installGlobal(t, 'ImageData', FakeImageData);
  const unsupported = [];
  const createdUrls = [];
  const revokedUrls = [];
  const urlDescriptor = (name) => Object.getOwnPropertyDescriptor(URL, name);
  const originalCreate = urlDescriptor('createObjectURL');
  const originalRevoke = urlDescriptor('revokeObjectURL');
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: () => {
      const url = `blob:fake-${createdUrls.length}`;
      createdUrls.push(url);
      return url;
    },
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: (url) => revokedUrls.push(url),
  });
  t.after(() => {
    if (originalCreate) Object.defineProperty(URL, 'createObjectURL', originalCreate);
    else delete URL.createObjectURL;
    if (originalRevoke) Object.defineProperty(URL, 'revokeObjectURL', originalRevoke);
    else delete URL.revokeObjectURL;
  });

  const videos = [];
  const canvases = [];
  const container = {
    children: [],
    appendErrorTag: null,
    append(element) {
      if (this.appendErrorTag === element.tagName) throw new Error('append boom');
      this.children.push(element);
      element.parent = this;
    },
    removeChild(element) {
      const at = this.children.indexOf(element);
      if (at >= 0) this.children.splice(at, 1);
      element.parent = null;
    },
  };
  class FakeVideo {
    constructor() {
      this.tagName = 'VIDEO';
      this.style = {};
      this.listeners = new Map();
      this.error = null;
      this.volume = 1;
      this.src = '';
      this.pauseCalls = 0;
      this.loadCalls = 0;
      this.removed = false;
      videos.push(this);
    }
    addEventListener(type, listener) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(listener);
    }
    removeEventListener(type, listener) {
      this.listeners.get(type)?.delete(listener);
    }
    emit(type) {
      for (const listener of [...(this.listeners.get(type) ?? [])]) listener();
    }
    play() {
      return videoPlay ? videoPlay(this) : Promise.resolve();
    }
    pause() {
      this.pauseCalls++;
    }
    load() {
      this.loadCalls++;
    }
    removeAttribute(name) {
      this[name] = '';
    }
    remove() {
      this.removed = true;
      this.parent?.removeChild(this);
    }
  }
  const canvasContext = {
    draws: [],
    putImageData(image, x, y) {
      this.draws.push({image, x, y});
    },
  };
  class FakeCanvas {
    constructor() {
      this.tagName = 'CANVAS';
      this.style = {};
      this.width = 0;
      this.height = 0;
      this.removed = false;
      canvases.push(this);
    }
    getContext(type) {
      return type === 'webgl' ? null : canvasContext;
    }
    remove() {
      this.removed = true;
      this.parent?.removeChild(this);
    }
  }
  const document = {
    createElement(tag) {
      return tag === 'video' ? new FakeVideo() : new FakeCanvas();
    },
    defaultView: null,
  };
  const sourceFor = (bytes) => ({
    size: bytes.length,
    async read(offset, length) {
      return bytes.subarray(offset, offset + length);
    },
  });
  const host = new BrowserFullscreenMoviePlayer({
    document,
    container,
    async open(path) {
      if (openHook) return openHook(path);
      const bytes = sources[path];
      return bytes ? sourceFor(bytes) : null;
    },
    unsupported(path, reason) {
      unsupported.push({path, reason});
    },
  });
  return {
    host,
    videos,
    canvases,
    canvasContext,
    container,
    unsupported,
    createdUrls,
    revokedUrls,
    sourceFor,
  };
}

function fakeStreamPlayer(overrides = {}) {
  return {
    info: {
      width: 16,
      height: 16,
      frameRate: 30,
      frameCount: 60,
      duration: 2,
      sampleRate: 48000,
      channels: 1,
      sampleCount: 96000,
    },
    _position: 0,
    _positionError: null,
    get position() {
      if (this._positionError) throw this._positionError;
      return this._position;
    },
    volumeCalls: [],
    volume(value) {
      this.volumeCalls.push(value);
    },
    start(callback) {
      this.callback = callback;
      if (overrides.start) overrides.start(callback, this);
    },
    closeCalls: 0,
    async closeAndJoin() {
      this.closeCalls++;
    },
    decoding: {batches: 1},
    ...overrides.extra,
  };
}

test('fullscreen movie: a missing file returns false and is not reported as unsupported', async (t) => {
  const {host, unsupported} = fakeFullscreen(t);
  assert.equal(await host.play({path: 'missing.mp4', attenuation: 0, renderer: 0}), false);
  assert.equal(host.playing, false);
  assert.deepEqual(unsupported, []);
  host.setVolume(-2000);
  host.close();
  assert.equal(host.playing, false);
});

test('fullscreen movie: browser video plays, applies gain, and cleans up exactly once on ended', async (t) => {
  const {host, videos, container, unsupported, createdUrls, revokedUrls} = fakeFullscreen(t, {
    sources: {'movie.mp4': plainBytes()},
  });
  assert.equal(await host.play({path: 'movie.mp4', attenuation: -2000, renderer: 0}), true);
  assert.equal(host.playing, true);
  assert.equal(videos.length, 1);
  const video = videos[0];
  assert.equal(container.children.length, 1);
  assert.ok(
    Math.abs(video.volume - 0.1) < 1e-12,
    `-2000 hundredths of a dB is a 0.1 gain, got ${video.volume}`,
  );
  assert.deepEqual(createdUrls, ['blob:fake-0']);
  assert.equal(video.src, 'blob:fake-0');

  host.setVolume(0);
  assert.equal(video.volume, 1);
  host.setVolume(4000);
  assert.equal(video.volume, 1, 'positive attenuation is capped at full volume');
  host.setVolume(-10000);
  assert.ok(Math.abs(video.volume - 1e-5) < 1e-12);

  await flush();
  video.emit('ended');
  assert.equal(host.playing, false);
  assert.equal(video.removed, true);
  assert.ok(video.pauseCalls >= 1);
  assert.deepEqual(revokedUrls, ['blob:fake-0']);
  assert.deepEqual(unsupported, [], 'a natural end is not an unsupported report');
  host.close();
  assert.deepEqual(revokedUrls, ['blob:fake-0'], 'close after ended does not revoke twice');
});

test('fullscreen movie: a video error reports unsupported once despite the activation listener', async (t) => {
  const {host, videos, unsupported, revokedUrls} = fakeFullscreen(t, {
    sources: {'movie.mp4': plainBytes()},
  });
  await host.play({path: 'movie.mp4', attenuation: 0, renderer: 0});
  const video = videos[0];
  video.error = new Error('decode boom');
  video.emit('error');
  await flush();
  assert.deepEqual(unsupported, [{path: 'movie.mp4', reason: 'decode boom'}]);
  assert.equal(host.playing, false);
  assert.deepEqual(revokedUrls, ['blob:fake-0']);
});

test('fullscreen movie: closing while activation is pending suppresses the unsupported report', async (t) => {
  const {host, videos, unsupported, revokedUrls} = fakeFullscreen(t, {
    sources: {'movie.mp4': plainBytes()},
    videoPlay: () => new Promise(() => {}),
  });
  assert.equal(await host.play({path: 'movie.mp4', attenuation: 0, renderer: 0}), true);
  assert.equal(host.playing, true);
  host.close();
  await flush();
  assert.equal(host.playing, false);
  assert.ok(videos[0].pauseCalls >= 1, 'close pauses the pending element');
  assert.deepEqual(unsupported, []);
  assert.deepEqual(revokedUrls, ['blob:fake-0']);
});

test('fullscreen movie: a failed attach revokes the object URL and clears the registration', async (t) => {
  const {host, container, unsupported, createdUrls, revokedUrls} = fakeFullscreen(t, {
    sources: {'movie.mp4': plainBytes()},
  });
  container.appendErrorTag = 'VIDEO';
  await assert.rejects(host.play({path: 'movie.mp4', attenuation: 0, renderer: 0}), /append boom/);
  assert.equal(host.playing, false);
  assert.deepEqual(revokedUrls, createdUrls);
  assert.deepEqual(unsupported, []);
  host.close();
  assert.deepEqual(revokedUrls, createdUrls, 'the failed attach already revoked its URL');
});

test('fullscreen movie: a superseded play returns without clobbering the newer movie', async (t) => {
  let releaseFirst;
  const firstGate = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  let calls = 0;
  const {host, videos, container, createdUrls, revokedUrls, unsupported, sourceFor} =
    fakeFullscreen(t, {
      openHook: async (path) => {
        calls++;
        if (calls === 1) await firstGate;
        return sourceFor(path === 'second.mp4' ? plainBytes() : plainBytes());
      },
    });
  const first = host.play({path: 'first.mp4', attenuation: 0, renderer: 0});
  await flush();
  assert.equal(await host.play({path: 'second.mp4', attenuation: 0, renderer: 0}), true);
  assert.equal(host.playing, true);
  assert.equal(videos.length, 1, 'only the second play created media');
  assert.equal(container.children.length, 1);
  releaseFirst();
  assert.equal(await first, true, 'the superseded play completes as a no-op');
  await flush();
  assert.equal(host.playing, true, 'the newer movie is still playing');
  assert.equal(videos.length, 1, 'the superseded play created no element after its gate opened');
  assert.deepEqual(createdUrls, ['blob:fake-0']);
  assert.deepEqual(revokedUrls, []);
  assert.deepEqual(unsupported, []);
  host.close();
  assert.deepEqual(revokedUrls, ['blob:fake-0']);
});

test('fullscreen movie: closing during a deferred open cancels the play without creating media', async (t) => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const {host, videos, createdUrls, revokedUrls, unsupported, sourceFor} = fakeFullscreen(t, {
    openHook: async () => {
      await gate;
      return sourceFor(plainBytes());
    },
  });
  const playing = host.play({path: 'movie.mp4', attenuation: 0, renderer: 0});
  await flush();
  host.close();
  release();
  assert.equal(await playing, true, 'the cancelled play completes without starting media');
  await flush();
  assert.equal(host.playing, false);
  assert.equal(videos.length, 0);
  assert.deepEqual(createdUrls, []);
  assert.deepEqual(revokedUrls, []);
  assert.deepEqual(unsupported, []);
});

test('fullscreen movie (ASF): software path draws frames, reports progress, and closes at duration', async (t) => {
  t.mock.timers.enable({apis: ['setInterval']});
  try {
    const player = fakeStreamPlayer();
    t.mock.method(BrowserStreamMoviePlayer, 'open', async () => player);
    const {host, canvases, canvasContext, container, unsupported} = fakeFullscreen(t, {
      sources: {'movie.wmv': asfBytes()},
    });
    assert.equal(await host.play({path: 'movie.wmv', attenuation: -2000, renderer: 0}), true);
    assert.equal(host.playing, true);
    assert.equal(canvases.length, 1);
    assert.deepEqual([canvases[0].width, canvases[0].height], [16, 16]);
    assert.equal(container.children.length, 1);
    assert.ok(Math.abs(player.volumeCalls[0] - 0.1) < 1e-12);
    assert.deepEqual(host.progress.frames, 0);

    const frame = allocateFrame(16, 16);
    player.callback(frame);
    assert.equal(canvasContext.draws.length, 1);
    assert.equal(host.progress.frames, 1);
    assert.equal(host.progress.duration, 2);
    assert.equal(host.progress.position, 0);

    player._position = 2;
    t.mock.timers.tick(16);
    assert.equal(host.playing, false, 'reaching duration closes the software movie');
    assert.equal(player.closeCalls, 1);
    assert.equal(canvases[0].removed, true);
    assert.equal(container.children.length, 0);
    player.callback(frame);
    assert.equal(canvasContext.draws.length, 1, 'late frames after close are dropped');
    assert.equal(host.progress, null);
    assert.deepEqual(unsupported, []);
  } finally {
    t.mock.timers.reset();
  }
});

test('fullscreen movie (ASF): a player failure on the poll timer reports unsupported once and closes', async (t) => {
  t.mock.timers.enable({apis: ['setInterval']});
  try {
    const player = fakeStreamPlayer();
    player._positionError = new Error('voice boom');
    t.mock.method(BrowserStreamMoviePlayer, 'open', async () => player);
    const {host, unsupported} = fakeFullscreen(t, {sources: {'movie.wmv': asfBytes()}});
    assert.equal(await host.play({path: 'movie.wmv', attenuation: 0, renderer: 0}), true);
    assert.equal(host.playing, true);
    t.mock.timers.tick(16);
    assert.equal(host.playing, false);
    assert.equal(player.closeCalls, 1);
    assert.equal(unsupported.length, 1);
    assert.equal(unsupported[0].path, 'movie.wmv');
    assert.match(unsupported[0].reason, /voice boom/);
    t.mock.timers.tick(32);
    assert.equal(unsupported.length, 1, 'the cleared timer does not report again');
  } finally {
    t.mock.timers.reset();
  }
});

test('fullscreen movie (ASF): an open failure reports unsupported and completes', async (t) => {
  t.mock.method(BrowserStreamMoviePlayer, 'open', async () => {
    throw new Error('bad asf');
  });
  const {host, unsupported} = fakeFullscreen(t, {sources: {'movie.wmv': asfBytes()}});
  assert.equal(await host.play({path: 'movie.wmv', attenuation: 0, renderer: 0}), true);
  assert.equal(host.playing, false);
  assert.equal(unsupported.length, 1);
  assert.equal(unsupported[0].path, 'movie.wmv');
  assert.match(unsupported[0].reason, /bad asf/);
});

test('fullscreen movie (ASF): aborting during open suppresses the unsupported report', async (t) => {
  t.mock.method(
    BrowserStreamMoviePlayer,
    'open',
    (_source, _document, signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), {once: true});
      }),
  );
  const {host, unsupported} = fakeFullscreen(t, {sources: {'movie.wmv': asfBytes()}});
  const playing = host.play({path: 'movie.wmv', attenuation: 0, renderer: 0});
  await flush();
  host.close();
  assert.equal(await playing, true);
  assert.equal(host.playing, false);
  assert.deepEqual(unsupported, []);
});

test('fullscreen movie (ASF): a throwing start cleans up timer/canvas and joins the player', async (t) => {
  t.mock.timers.enable({apis: ['setInterval']});
  try {
    const player = fakeStreamPlayer({
      start() {
        throw new Error('player closed');
      },
    });
    t.mock.method(BrowserStreamMoviePlayer, 'open', async () => player);
    const {host, canvases, unsupported} = fakeFullscreen(t, {
      sources: {'movie.wmv': asfBytes()},
    });
    assert.equal(await host.play({path: 'movie.wmv', attenuation: 0, renderer: 0}), true);
    assert.equal(host.playing, false);
    assert.equal(player.closeCalls, 1, 'the opened player is joined after the setup failure');
    assert.equal(canvases[0].removed, true);
    assert.equal(unsupported.length, 1);
    assert.match(unsupported[0].reason, /player closed/);
    t.mock.timers.tick(48);
    assert.equal(unsupported.length, 1, 'no leaked poll timer reports later');
    assert.equal(player.closeCalls, 1);
  } finally {
    t.mock.timers.reset();
  }
});

test('fullscreen movie (ASF): a throwing canvas attach still joins the opened player', async (t) => {
  const player = fakeStreamPlayer();
  t.mock.method(BrowserStreamMoviePlayer, 'open', async () => player);
  const {host, container, unsupported} = fakeFullscreen(t, {sources: {'movie.wmv': asfBytes()}});
  container.appendErrorTag = 'CANVAS';
  assert.equal(await host.play({path: 'movie.wmv', attenuation: 0, renderer: 0}), true);
  assert.equal(host.playing, false);
  assert.equal(player.closeCalls, 1, 'a pre-stream setup failure must not leak the player');
  assert.equal(unsupported.length, 1);
  assert.match(unsupported[0].reason, /append boom/);
});
