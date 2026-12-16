import assert from 'node:assert/strict';
import {test} from 'node:test';
import {yuvToArgb} from '../dist/video/libyuv.js';
import {SiglusOmvPlayback} from '../dist/video/siglus-omv-playback.js';

// ---------------------------------------------------------------------------
// libyuv (libyuv.ts): odd dimensions, strides, offsets/views, 16-bit planes,
// bounds validation.

const plane = (data, stride, offset = 0) => ({data, offset, stride});

// Reference YuvPixel for limited-range BT.601 (8-bit input maps to 16-bit luma).
function referenceArgb(y, u, v) {
  const y16 = y * 0x0101;
  const y1 = Math.floor((y16 * 18997) / 65536) - 1160;
  const clamp = (value) => (value < 0 ? 0 : value > 255 ? 255 : value);
  return [
    clamp((y1 + 128 * (u - 128)) >> 6),
    clamp((y1 - 25 * (u - 128) - 52 * (v - 128)) >> 6),
    clamp((y1 + 102 * (v - 128)) >> 6),
    255,
  ];
}

function rgbaOf(y, u, v, width, height, stride) {
  const out = new Uint8Array(stride * height);
  yuvToArgb('i444', plane(y, width), plane(u, width), plane(v, width), {
    out,
    stride,
    width,
    height,
  });
  return out;
}

test('libyuv: odd-dimension I420, I444 and NV12 agree with the BT.601 reference', () => {
  const width = 5;
  const height = 3;
  const chromaWidth = (width + 1) >> 1;
  const chromaHeight = (height + 1) >> 1;
  // Padded strides: luma 8, chroma 4.
  const y = new Uint8Array(8 * height);
  for (let r = 0; r < height; r++)
    for (let x = 0; x < width; x++) y[r * 8 + x] = (r * 53 + x * 31 + 17) & 255;
  const u = new Uint8Array(4 * chromaHeight);
  const v = new Uint8Array(4 * chromaHeight);
  for (let r = 0; r < chromaHeight; r++)
    for (let x = 0; x < chromaWidth; x++) {
      u[r * 4 + x] = 40 + r * 70 + x * 23;
      v[r * 4 + x] = 200 - r * 60 - x * 19;
    }
  const stride = width * 4 + 4;
  const out = new Uint8Array(stride * height).fill(0xaa);
  yuvToArgb('i420', plane(y, 8), plane(u, 4), plane(v, 4), {
    out,
    stride,
    width,
    height,
  });
  // Explicit expected pixels using ceil(width/2) x ceil(height/2) chroma coverage.
  for (let r = 0; r < height; r++) {
    for (let x = 0; x < width; x++) {
      const expected = referenceArgb(
        y[r * 8 + x],
        u[(r >> 1) * 4 + (x >> 1)],
        v[(r >> 1) * 4 + (x >> 1)],
      );
      const o = r * stride + x * 4;
      assert.deepEqual([...out.subarray(o, o + 4)], expected, `i420 pixel ${x},${r}`);
    }
    for (let p = width * 4; p < stride; p++) assert.equal(out[r * stride + p], 0xaa);
  }

  // I444 with chroma upsampled by replication must match the I420 fast path.
  const y444 = new Uint8Array(width * height);
  const u444 = new Uint8Array(width * height);
  const v444 = new Uint8Array(width * height);
  for (let r = 0; r < height; r++) {
    for (let x = 0; x < width; x++) {
      y444[r * width + x] = y[r * 8 + x];
      u444[r * width + x] = u[(r >> 1) * 4 + (x >> 1)];
      v444[r * width + x] = v[(r >> 1) * 4 + (x >> 1)];
    }
  }
  const i444 = new Uint8Array(stride * height).fill(0xaa);
  yuvToArgb('i444', plane(y444, width), plane(u444, width), plane(v444, width), {
    out: i444,
    stride,
    width,
    height,
  });
  assert.deepEqual(i444, out, 'i420 and equivalent i444 match on odd dimensions');

  // NV12 interleaves U/V in one plane with a 2-byte chroma sample.
  const uvStride = chromaWidth * 2;
  const uv = new Uint8Array(uvStride * chromaHeight);
  for (let r = 0; r < chromaHeight; r++)
    for (let x = 0; x < chromaWidth; x++) {
      uv[r * uvStride + x * 2] = u[r * 4 + x];
      uv[r * uvStride + x * 2 + 1] = v[r * 4 + x];
    }
  const nv12 = new Uint8Array(stride * height).fill(0xaa);
  yuvToArgb('nv12', plane(y, 8), plane(uv, uvStride), null, {
    out: nv12,
    stride,
    width,
    height,
  });
  assert.deepEqual(nv12, out, 'nv12 matches i420 on odd dimensions');
});

test('libyuv: plane offsets, padded strides and subarray views are respected', () => {
  const width = 4;
  const height = 2;
  const cleanY = Uint8Array.from([16, 60, 120, 235, 30, 90, 150, 200]);
  const cleanU = Uint8Array.from([128, 60, 180, 100]);
  const cleanV = Uint8Array.from([128, 220, 50, 140]);
  const expected = new Uint8Array(16);
  yuvToArgb('i420', plane(cleanY, 4), plane(cleanU, 2), plane(cleanV, 2), {
    out: expected,
    stride: 16,
    width,
    height,
  });

  // Each plane is a view starting at a byte offset inside a larger buffer, and
  // holds its rows with an explicit offset/stride separate from the view start.
  const makePadded = (values, rowSamples, rows, stride, offset, byteOffset) => {
    const backing = new Uint8Array(byteOffset + offset + stride * rows + 11).fill(0xee);
    for (let r = 0; r < rows; r++)
      for (let x = 0; x < rowSamples; x++)
        backing[byteOffset + offset + r * stride + x] = values[r * rowSamples + x];
    return plane(backing.subarray(byteOffset), stride, offset);
  };
  const out = new Uint8Array(16).fill(0);
  yuvToArgb(
    'i420',
    makePadded(cleanY, 4, 2, 7, 2, 5),
    makePadded(cleanU, 2, 1, 5, 1, 3),
    makePadded(cleanV, 2, 1, 6, 3, 9),
    {out, stride: 16, width, height},
  );
  assert.deepEqual(out, expected);
});

test('libyuv: 16-bit (I010) planes use the 10-bit YuvPixel expansion and view offsets', () => {
  const width = 3;
  const height = 3;
  const y = new Uint16Array([64, 200, 400, 512, 900, 60, 300, 700, 1000]);
  const u = new Uint16Array([256, 512, 768, 900]);
  const v = new Uint16Array([512, 128, 1023, 384]);
  // Back each plane with a view at a non-zero sample offset in a larger buffer.
  const wrap = (values, stride) => {
    const backing = new Uint16Array(values.length + 4).fill(0xdead);
    backing.set(values, 2);
    return plane(backing, stride, 2);
  };
  const stride = width * 4;
  const out = new Uint8Array(stride * height);
  yuvToArgb('i420', wrap(y, 3), wrap(u, 2), wrap(v, 2), {
    out,
    stride,
    width,
    height,
  });
  for (let r = 0; r < height; r++) {
    for (let x = 0; x < width; x++) {
      const expand = (sample) => (sample << 6) | (sample >> 4);
      const y16 = expand(y[r * 3 + x]);
      const cu = Math.min(255, u[(r >> 1) * 2 + (x >> 1)] >> 2);
      const cv = Math.min(255, v[(r >> 1) * 2 + (x >> 1)] >> 2);
      const y1 = Math.floor((y16 * 18997) / 65536) - 1160;
      const clamp = (value) => (value < 0 ? 0 : value > 255 ? 255 : value);
      const expected = [
        clamp((y1 + 128 * (cu - 128)) >> 6),
        clamp((y1 - 25 * (cu - 128) - 52 * (cv - 128)) >> 6),
        clamp((y1 + 102 * (cv - 128)) >> 6),
        255,
      ];
      const o = r * stride + x * 4;
      assert.deepEqual([...out.subarray(o, o + 4)], expected, `i010 pixel ${x},${r}`);
    }
  }
});

test('libyuv: short ARGB target writes only complete fitting rows and leaves the rest untouched', () => {
  const width = 3;
  const height = 4;
  const y = Uint8Array.from(Array.from({length: width * height}, (_, i) => 16 + i * 17));
  const u = new Uint8Array(4).fill(128);
  const v = new Uint8Array(4).fill(128);
  const stride = 16;
  const full = new Uint8Array(stride * height);
  yuvToArgb('i420', plane(y, width), plane(u, 2), plane(v, 2), {
    out: full,
    stride,
    width,
    height,
  });
  // Two rows fit in 32 bytes (row 3 starts at offset 48 > 32).
  const short = new Uint8Array(34).fill(0xcc);
  yuvToArgb('i420', plane(y, width), plane(u, 2), plane(v, 2), {
    out: short,
    stride,
    width,
    height,
  });
  const expectedShort = new Uint8Array(34).fill(0xcc);
  for (let row = 0; row < 2; row++)
    expectedShort.set(full.subarray(row * stride, row * stride + width * 4), row * stride);
  assert.deepEqual([...short], [...expectedShort], 'only fitting pixel rows are written');
  assert.deepEqual([...short.subarray(32)], [0xcc, 0xcc], 'bytes past written rows untouched');

  // Zero-sized targets are valid no-ops.
  const untouched = new Uint8Array(8).fill(0x5a);
  yuvToArgb('i444', plane(y, width), plane(u, 2), plane(v, 2), {
    out: untouched,
    stride: 8,
    width: 0,
    height: 2,
  });
  assert.deepEqual([...untouched], Array(8).fill(0x5a));
});

test('libyuv: truncated planes throw RangeError for every layout', () => {
  const target = {out: new Uint8Array(4 * 4 * 2), stride: 16, width: 4, height: 2};
  // Y requires 4x2; U/V for 4:2:0 require 2x1; NV12 UV requires 4x1 bytes.
  const y = plane(new Uint8Array(8), 4);
  const u = plane(new Uint8Array(2), 2);
  const v = plane(new Uint8Array(2), 2);
  yuvToArgb('i420', y, u, v, target);
  assert.throws(
    () => yuvToArgb('i420', plane(new Uint8Array(7), 4), u, v, target),
    (error) => error instanceof RangeError && /Truncated Y plane/.test(error.message),
  );
  assert.throws(
    () => yuvToArgb('i420', y, plane(new Uint8Array(1), 2), v, target),
    (error) => error instanceof RangeError && /Truncated U plane/.test(error.message),
  );
  assert.throws(
    () => yuvToArgb('i420', y, u, plane(new Uint8Array(1), 2), target),
    (error) => error instanceof RangeError && /Truncated V plane/.test(error.message),
  );
  // I444 needs full 4-wide chroma rows.
  assert.throws(
    () => yuvToArgb('i444', y, plane(new Uint8Array(4), 4), plane(new Uint8Array(8), 4), target),
    (error) => error instanceof RangeError && /Truncated U plane/.test(error.message),
  );
  // NV12 4x2 chroma needs ceil(4/2)*2 = 4 bytes in one row.
  assert.throws(
    () => yuvToArgb('nv12', y, plane(new Uint8Array(3), 4), null, target),
    (error) => error instanceof RangeError && /Truncated UV plane/.test(error.message),
  );
  // Odd width needs 2 bytes for the last chroma sample: 3 -> ceil(3/2)*2 = 4.
  assert.throws(
    () =>
      yuvToArgb('nv12', plane(new Uint8Array(6), 3), plane(new Uint8Array(3), 4), null, {
        out: new Uint8Array(12 * 2),
        stride: 12,
        width: 3,
        height: 2,
      }),
    (error) => error instanceof RangeError && /Truncated UV plane/.test(error.message),
  );
});

test('libyuv: invalid geometry, layout, plane width and target throw RangeError', () => {
  const y = plane(new Uint8Array(8), 4);
  const u = plane(new Uint8Array(2), 2);
  const v = plane(new Uint8Array(2), 2);
  const target = {out: new Uint8Array(32), stride: 16, width: 4, height: 2};
  assert.throws(
    () => yuvToArgb('i420', y, u, null, target),
    (error) => error instanceof RangeError && /requires a V plane/.test(error.message),
  );
  assert.throws(
    () => yuvToArgb('yvyu', y, u, v, target),
    (error) => error instanceof RangeError && /Unsupported YUV layout/.test(error.message),
  );
  assert.throws(
    () => yuvToArgb('i444', y, plane(new Uint8Array(16), 4), plane(new Uint8Array(4), 4), target),
    (error) => error instanceof RangeError && /Truncated V plane/.test(error.message),
  );
  // Mismatched 16-bit luma with 8-bit chroma would silently corrupt colors.
  assert.throws(
    () => yuvToArgb('i420', plane(new Uint16Array(8), 4), u, v, target),
    (error) => error instanceof RangeError && /Mismatched U plane sample width/.test(error.message),
  );
  const badPlanes = [
    [plane(new Uint8Array(8), 4, -1), 'offset'],
    [plane(new Uint8Array(8), 4, 1.5), 'offset'],
    [plane(new Uint8Array(8), -4), 'stride'],
    [plane(new Uint8Array(8), 1), 'stride'],
  ];
  for (const [badY, label] of badPlanes) {
    assert.throws(
      () => yuvToArgb('i420', badY, u, v, target),
      (error) => error instanceof RangeError,
      `bad Y ${label}`,
    );
  }
  const badTargets = [
    {out: new Uint8Array(32), stride: 16, width: -1, height: 2},
    {out: new Uint8Array(32), stride: 16, width: 1.5, height: 2},
    {out: new Uint8Array(32), stride: 16, width: 4, height: 2.5},
    {out: new Uint8Array(32), stride: 4, width: 4, height: 2},
    {out: new Uint8Array(32), stride: -16, width: 4, height: 2},
    {out: [0, 0, 0, 0], stride: 4, width: 1, height: 1},
  ];
  for (const badTarget of badTargets) {
    assert.throws(
      () => yuvToArgb('i420', y, u, v, badTarget),
      (error) => error instanceof RangeError,
      JSON.stringify(badTarget),
    );
  }
});

// ---------------------------------------------------------------------------
// SiglusOmvPlayback: decoding lifecycle with a fake worker and manual rAF.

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
  fail(message) {
    this.onerror({message});
  }
}

function installPlaybackGlobals(t) {
  FakeWorker.instances.length = 0;
  const raf = new Map();
  let nextId = 0;
  installGlobal(t, 'Worker', FakeWorker);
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

const fakeSource = () => ({
  size: 4,
  async read(offset, length) {
    return new Uint8Array([1, 2, 3, 4]).subarray(offset, offset + length);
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
  const opening = SiglusOmvPlayback.open(fakeSource(), new AbortController().signal, loop);
  await flush();
  const worker = FakeWorker.instances.at(-1);
  assert.ok(worker, 'decoder worker created');
  worker.reply({
    width: 2,
    height: 2,
    duration: 4000,
    frameTime: 1000,
    firstFrame: {index: 0, bitmap: fakeBitmap('first', closes)},
  });
  const movie = await opening;
  return {movie, worker, closes};
}

function connectCanvas(movie) {
  const draws = [];
  movie.connect({
    isConnected: true,
    getContext: () => ({
      drawImage(bitmap) {
        draws.push(bitmap.label);
      },
      putImageData() {},
    }),
  });
  return draws;
}

test('OMV hardening: restoreFrame paints a settled connected movie without extra seek/play', async (t) => {
  const {raf, fireRaf} = installPlaybackGlobals(t);
  const {movie, worker, closes} = await openPlayback(t);
  const draws = connectCanvas(movie);
  assert.deepEqual(draws, ['first']);
  fireRaf();
  assert.equal(raf.size, 0, 'paused movie settles');
  assert.equal(worker.sent.length, 1, 'only the open request was sent');

  const restoring = movie.restoreFrame(2500);
  await flush();
  assert.deepEqual(worker.sent.at(-1), {index: 2});
  worker.reply({index: 2, bitmap: fakeBitmap('frame2', closes)});
  await restoring;
  fireRaf();
  assert.deepEqual(draws, ['first', 'frame2']);
  assert.equal(movie.presentedFrame, 2);
  assert.equal(raf.size, 0, 'settled again after painting');
  assert.equal(movie.rawTime, 2500);
  movie.close();
});

test('OMV hardening: a latched decode error rejects the in-flight and queued restoreFrame requests', async (t) => {
  const {raf, fireRaf} = installPlaybackGlobals(t);
  const {movie, worker} = await openPlayback(t);
  connectCanvas(movie);
  movie.seek(2500);
  fireRaf();
  assert.deepEqual(worker.sent.at(-1), {index: 2});
  // Queue two more restoreFrame decodes behind the in-flight connect decode.
  const inFlight = movie.restoreFrame(3500);
  const queued = movie.restoreFrame(1500);
  await flush();
  assert.equal(worker.sent.at(-1)?.index, 2, 'requests stay queued behind the pending decode');
  const rejectsInFlight = assert.rejects(inFlight, /decode boom/);
  const rejectsQueued = assert.rejects(queued, /decode boom/);
  worker.reply({error: 'decode boom'});
  await Promise.all([rejectsInFlight, rejectsQueued]);
  assert.equal(
    worker.sent.some((request) => request.index === 1),
    false,
    'queued work behind the latched error is never posted to the worker',
  );
  assert.equal(
    worker.sent.at(-1)?.index,
    3,
    'at most the already-pumped request reached the worker',
  );
  const sentCount = worker.sent.length;
  await assert.rejects(movie.restoreFrame(2500), /decode boom/);
  assert.equal(worker.sent.length, sentCount, 'latched error rejects without new worker requests');
  assert.throws(() => movie.active, /decode boom/);
  assert.equal(movie.pending, undefined);
  assert.equal(movie.queue.length, 0, 'no request remains stuck in the queue');
  fireRaf();
  assert.equal(raf.size, 0);
  movie.close();
  assert.equal(movie.active, false, 'disposed movie reports inactive even after a latched error');
});

test('OMV hardening: worker errors reject pending and queued requests once, and are ignored after close', async (t) => {
  installPlaybackGlobals(t);
  const {movie, worker, closes} = await openPlayback(t);
  const pending = movie.restoreFrame(2500);
  const queued = movie.restoreFrame(3500);
  await flush();
  assert.deepEqual(worker.sent.at(-1), {index: 2});
  const rejectsPending = assert.rejects(pending, /worker died/);
  const rejectsQueued = assert.rejects(queued, /worker died/);
  worker.fail('worker died');
  await Promise.all([rejectsPending, rejectsQueued]);
  assert.throws(() => movie.active, /worker died/);
  await assert.rejects(movie.restoreFrame(2500), /worker died/);
  assert.equal(worker.sent.length, 2, 'no request is posted after the worker error');
  assert.deepEqual(closes, [], 'presented bitmap is released by close, not by the error latch');
  movie.close();
  assert.deepEqual(closes, ['first']);

  const second = await openPlayback(t);
  second.movie.close();
  second.worker.fail('late worker error');
  assert.equal(second.movie.active, false, 'worker error after close does not latch');
  assert.deepEqual(second.closes, ['first']);
});

test('OMV hardening: open rejects cleanly on abort, worker error and already-aborted signals', async (t) => {
  installPlaybackGlobals(t);
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(
    SiglusOmvPlayback.open(fakeSource(), aborted.signal, false),
    (error) => error.name === 'AbortError',
  );
  assert.equal(FakeWorker.instances.length, 0, 'no worker is created for an already-aborted open');

  // Abort while the open request is in flight.
  const controller = new AbortController();
  const opening = SiglusOmvPlayback.open(fakeSource(), controller.signal, false);
  await flush();
  const abortWorker = FakeWorker.instances.at(-1);
  controller.abort();
  await assert.rejects(opening, (error) => error.name === 'AbortError');
  assert.equal(abortWorker.terminated, 1, 'worker terminated once on abort');
  const closes = [];
  abortWorker.reply({
    width: 2,
    height: 2,
    duration: 4000,
    frameTime: 1000,
    firstFrame: {index: 0, bitmap: fakeBitmap('late-open', closes)},
  });
  assert.deepEqual(closes, ['late-open'], 'late open frame bitmap is closed');

  // Worker-side decode failure while opening.
  const failing = SiglusOmvPlayback.open(fakeSource(), new AbortController().signal, false);
  await flush();
  const errorWorker = FakeWorker.instances.at(-1);
  errorWorker.reply({error: 'bad omv header'});
  await assert.rejects(failing, /bad omv header/);
  assert.equal(errorWorker.terminated, 1, 'failed open terminates its worker once');
});

test('OMV hardening: negative and past-duration seeks keep raw dropped time while clamping frame indices', async (t) => {
  installPlaybackGlobals(t);
  const {movie, worker, closes} = await openPlayback(t);
  // Negative seek maps to frame 0; the presented frame is already 0 so no decode.
  await movie.restoreFrame(-500);
  assert.equal(movie.pausedAt, -500);
  assert.equal(worker.sent.length, 1);

  const toFrame2 = movie.restoreFrame(2500);
  await flush();
  assert.deepEqual(worker.sent.at(-1), {index: 2});
  worker.reply({index: 2, bitmap: fakeBitmap('frame2', closes)});
  await toFrame2;

  const pastEnd = movie.restoreFrame(99999);
  await flush();
  assert.deepEqual(worker.sent.at(-1), {index: 3}, 'past-duration time clamps to the final frame');
  worker.reply({index: 3, bitmap: fakeBitmap('frame3', closes)});
  await pastEnd;
  assert.equal(movie.pausedAt, 99999, 'raw signed seek position is preserved');
  assert.equal(movie.elapsed, 4000, 'reported elapsed clamps to duration');

  const backToStart = movie.restoreFrame(-500);
  await flush();
  assert.deepEqual(worker.sent.at(-1), {index: 0}, 'negative time returns to frame 0');
  worker.reply({index: 0, bitmap: fakeBitmap('frame0', closes)});
  await backToStart;
  assert.equal(movie.pausedAt, -500);
  assert.deepEqual(closes, ['first', 'frame2', 'frame3']);
  movie.close();
  movie.close();
  assert.equal(worker.terminated, 1, 'double close terminates the worker once');
  assert.deepEqual(closes, ['first', 'frame2', 'frame3', 'frame0']);
});

test('OMV hardening: connect after close is a no-op and close releases a decoded frame', async (t) => {
  const {raf} = installPlaybackGlobals(t);
  const {movie, worker, closes} = await openPlayback(t);
  const restoring = movie.restoreFrame(2500);
  await flush();
  worker.reply({index: 2, bitmap: fakeBitmap('frame2', closes)});
  await restoring;
  movie.close();
  assert.deepEqual(closes, ['first', 'frame2'], 'presented frame released on close');
  assert.equal(worker.terminated, 1);
  let contextCalls = 0;
  movie.connect({
    isConnected: true,
    getContext() {
      contextCalls++;
      return {drawImage() {}, putImageData() {}};
    },
  });
  assert.equal(contextCalls, 0, 'closed playback does not acquire a canvas context');
  assert.equal(raf.size, 0, 'closed playback schedules no animation frame');
  await assert.rejects(movie.restoreFrame(500), (error) => error.name === 'AbortError');
  assert.equal(movie.presentedFrame, -1, 'nothing was ever painted');
});
