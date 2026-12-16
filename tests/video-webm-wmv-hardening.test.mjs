import test from 'node:test';
import assert from 'node:assert/strict';
import {WebmVideo} from '../dist/video/webm-video.js';
import {WindowsMediaDecoder} from '../dist/video/windows-media.js';

// ---------------------------------------------------------------------------
// WebM fixtures and fakes

function installGlobal(t, key, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, {configurable: true, writable: true, value});
  t.after(() => {
    if (original) Object.defineProperty(globalThis, key, original);
    else delete globalThis[key];
  });
}

function ebmlElement(id, body) {
  const size = [0x01, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 7, n = body.length; i > 0; i--, n = Math.floor(n / 256)) size[i] = n & 0xff;
  return [...id, ...size, ...body];
}

const FLOAT_100 = [0x40, 0x59, 0, 0, 0, 0, 0, 0];
const FLOAT_2_5 = [0x40, 0x04, 0, 0, 0, 0, 0, 0];
const FLOAT_NAN = [0x7f, 0xf8, 0, 0, 0, 0, 0, 0];
const FLOAT_INF = [0x7f, 0xf0, 0, 0, 0, 0, 0, 0];
const FLOAT_NEG = [0xc0, 0x14, 0, 0, 0, 0, 0, 0];
const FLOAT_ZERO = [0, 0, 0, 0, 0, 0, 0, 0];

function webmFile({
  codec = 'V_VP8',
  trackType = 1,
  duration = FLOAT_100,
  frames = [
    [0, [0x10]],
    [33, [0x01]],
    [66, [0x11]],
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
      ...(duration ? ebmlElement([0x44, 0x89], duration) : []),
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
  const block = ([time, data = []]) => ebmlElement([0xa3], [0x81, 0, time, 0x80, ...data]);
  const cluster = ebmlElement(
    [0x1f, 0x43, 0xb6, 0x75],
    [...ebmlElement([0xe7], [0]), ...frames.flatMap(block)],
  );
  return Uint8Array.from([
    ...header,
    ...ebmlElement([0x18, 0x53, 0x80, 0x67], [...info, ...tracks, ...cluster]),
  ]);
}

class FakeVideoFrame {
  constructor(timestamp, options = {}) {
    this.timestamp = timestamp;
    this.codedWidth = 4;
    this.codedHeight = 2;
    this.visibleRect = {width: 4, height: 2};
    this.format = options.format ?? 'I420';
    this.layout = options.layout ?? [
      {offset: 0, stride: 4},
      {offset: 8, stride: 2},
      {offset: 10, stride: 2},
    ];
    this.closes = 0;
  }
  allocationSize() {
    return 12;
  }
  async copyTo(bytes) {
    bytes.fill(128);
    bytes.fill(16, 0, 8);
    return this.layout;
  }
  close() {
    this.closes++;
  }
}

class FakeVideoDecoder {
  static instances = [];
  static mode = 'ok';
  static failAt = -1;
  static frameOptions = {};
  constructor(callbacks) {
    this.callbacks = callbacks;
    this.state = 'unconfigured';
    this.chunks = [];
    this.listeners = new Map();
    this.queue = 0;
    FakeVideoDecoder.instances.push(this);
  }
  get decodeQueueSize() {
    return this.queue;
  }
  addEventListener(type, listener) {
    this.listeners.set(type, listener);
  }
  configure() {
    if (FakeVideoDecoder.mode === 'configure-error') throw new Error('configure boom');
    this.state = 'configured';
  }
  decode(chunk) {
    if (this.state === 'closed') throw new Error('decode on closed decoder');
    this.chunks.push(chunk);
    const index = this.chunks.length - 1;
    if (FakeVideoDecoder.mode === 'manual') {
      this.queue++;
      return;
    }
    if (
      FakeVideoDecoder.mode === 'error' ||
      (FakeVideoDecoder.mode === 'fail-at' && index === FakeVideoDecoder.failAt)
    ) {
      this.callbacks.error(new Error('decoder boom'));
      return;
    }
    this.queue++;
    if (((chunk.data[0] ?? 0) >> 4) & 1) {
      this.callbacks.output(new FakeVideoFrame(chunk.timestamp, FakeVideoDecoder.frameOptions));
    }
    this.queue--;
    if (this.queue === 0) this.listeners.get('dequeue')?.();
  }
  async flush() {}
  close() {
    if (this.state === 'closed') throw new Error('double close');
    this.state = 'closed';
  }
}

class FakeEncodedVideoChunk {
  constructor(init) {
    Object.assign(this, init);
  }
}

function installWebCodecs(t, {mode = 'ok', failAt = -1, frameOptions = {}, chunk = true} = {}) {
  FakeVideoDecoder.instances.length = 0;
  FakeVideoDecoder.mode = mode;
  FakeVideoDecoder.failAt = failAt;
  FakeVideoDecoder.frameOptions = frameOptions;
  installGlobal(t, 'VideoDecoder', FakeVideoDecoder);
  installGlobal(t, 'EncodedVideoChunk', chunk ? FakeEncodedVideoChunk : undefined);
}

test('webm open rejects truncated and corrupt EBML without throwing', () => {
  const valid = webmFile();
  const inputs = [
    new Uint8Array(),
    Uint8Array.from([1, 2, 3, 4]),
    new Uint8Array(64),
    valid.slice(0, 4),
    valid.slice(0, 12),
    valid.slice(0, 30),
    Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x00, 0x00, 0x00, 0x00]),
  ];
  for (const input of inputs) {
    let video;
    assert.doesNotThrow(() => {
      video = WebmVideo.open(input);
    });
    assert.equal(video, null);
  }
});

test('webm duration normalizes corrupt and absent EBML floats to 0', async () => {
  for (const duration of [FLOAT_NAN, FLOAT_INF, FLOAT_NEG, FLOAT_ZERO, null]) {
    const video = WebmVideo.open(webmFile({duration}));
    assert.ok(video);
    assert.equal(video.duration, 0);
    video.close();
  }
  const fraction = WebmVideo.open(webmFile({duration: FLOAT_2_5}));
  assert.equal(fraction.duration, 2_500_000);
  fraction.close();
});

test('webm VP8 fallback skips hidden, empty and truncated packets in order', async () => {
  const video = WebmVideo.open(
    webmFile({
      frames: [
        [0, [0x10]],
        [11, [0x01]],
        [22, [0x11]],
        [33, []],
        [44, [0x00]],
        [55, [0x80]],
        [66, [0x10]],
      ],
    }),
  );
  assert.ok(video);
  const times = [];
  for (let frame = await video.read(); frame; frame = await video.read()) {
    assert.equal(frame.picture, null);
    times.push(frame.time);
  }
  assert.deepEqual(times, [0, 22_000_000, 66_000_000]);
  assert.equal(video.lastTime, 66_000_000);
  assert.equal(await video.read(), null);
  video.close();
  video.close();
  assert.equal(await video.read(), null);
});

test('webm VP9 fallback handles profile 3, show-existing and corrupt headers', async () => {
  const video = WebmVideo.open(
    webmFile({
      codec: 'V_VP9',
      frames: [
        [0, [0x82]],
        [11, [0x02]],
        [22, [0x80]],
        [33, [0x88]],
        [44, [0x84]],
        [55, [0x86]],
        [66, []],
        [77, [0xb1]],
      ],
    }),
  );
  assert.ok(video);
  const times = [];
  for (let frame = await video.read(); frame; frame = await video.read()) {
    assert.equal(frame.picture, null);
    times.push(frame.time);
  }
  assert.deepEqual(times, [0, 33_000_000, 55_000_000, 77_000_000]);
  video.close();
});

test('webm falls back when EncodedVideoChunk is missing without building a decoder', async (t) => {
  installWebCodecs(t, {chunk: false});
  const video = WebmVideo.open(webmFile());
  assert.ok(video);
  assert.equal(FakeVideoDecoder.instances.length, 0);
  const first = await video.read();
  assert.deepEqual([first.time, first.picture], [0, null]);
  const second = await video.read();
  assert.equal(second.time, 66_000_000);
  assert.equal(await video.read(), null);
  video.close();
});

test('webm closes the decoder when configure fails and uses the fallback', async (t) => {
  installWebCodecs(t, {mode: 'configure-error'});
  const video = WebmVideo.open(webmFile());
  assert.ok(video);
  assert.equal(FakeVideoDecoder.instances.length, 1);
  assert.equal(FakeVideoDecoder.instances[0].state, 'closed');
  const first = await video.read();
  assert.deepEqual([first.time, first.picture], [0, null]);
  const second = await video.read();
  assert.equal(second.time, 66_000_000);
  video.close();
});

test('webm WebCodecs drops packets before the first key frame and preserves decode order', async (t) => {
  installWebCodecs(t);
  const video = WebmVideo.open(
    webmFile({
      frames: [
        [0, [0x01]],
        [11, [0x11]],
        [22, [0x10]],
        [33, [0x00]],
        [44, [0x11]],
      ],
    }),
  );
  const first = await video.read();
  assert.equal(first.time, 22_000_000);
  assert.ok(first.picture);
  first.picture.close();
  const second = await video.read();
  assert.equal(second.time, 44_000_000);
  second.picture.close();
  assert.equal(await video.read(), null);
  const decoder = FakeVideoDecoder.instances[0];
  assert.deepEqual(
    decoder.chunks.map((chunk) => chunk.timestamp),
    [2, 3, 4],
  );
  assert.deepEqual(
    decoder.chunks.map((chunk) => chunk.type),
    ['key', 'key', 'delta'],
  );
  video.close();
});

test('webm decoder error on the key frame skips earlier non-key packets in fallback', async (t) => {
  installWebCodecs(t, {mode: 'error'});
  const video = WebmVideo.open(
    webmFile({
      frames: [
        [0, [0x11]],
        [33, [0x10]],
        [66, [0x11]],
      ],
    }),
  );
  const frame = await video.read();
  assert.deepEqual([frame.time, frame.picture], [66_000_000, null]);
  assert.equal(video.lastTime, 66_000_000);
  assert.deepEqual(
    FakeVideoDecoder.instances[0].chunks.map((chunk) => chunk.timestamp),
    [1],
  );
  assert.equal(await video.read(), null);
  video.close();
});

test('webm mid-stream decoder error falls back from the next unfed packet', async (t) => {
  installWebCodecs(t, {mode: 'fail-at', failAt: 1});
  const video = WebmVideo.open(
    webmFile({
      frames: [
        [0, [0x10]],
        [33, [0x11]],
        [66, [0x11]],
      ],
    }),
  );
  const first = await video.read();
  assert.equal(first.time, 0);
  assert.ok(first.picture);
  first.picture.close();
  const second = await video.read();
  assert.deepEqual([second.time, second.picture], [66_000_000, null]);
  assert.equal(await video.read(), null);
  video.close();
});

test('webm close during a pending read releases late output and ignores late errors', async (t) => {
  installWebCodecs(t, {mode: 'manual'});
  const video = WebmVideo.open(
    webmFile({
      frames: [
        [0, [0x10]],
        [33, [0x11]],
        [66, [0x11]],
      ],
    }),
  );
  const pending = video.read();
  const decoder = FakeVideoDecoder.instances[0];
  video.close();
  video.close();
  const late = new FakeVideoFrame(0);
  decoder.callbacks.output(late);
  decoder.callbacks.error(new Error('late boom'));
  assert.equal(late.closes, 1);
  assert.equal(decoder.state, 'closed');
  assert.equal(await pending, null);
  assert.equal(await video.read(), null);
});

test('webm discards invalid decoder output timestamps and keeps valid ones in order', async (t) => {
  installWebCodecs(t, {mode: 'manual'});
  const video = WebmVideo.open(
    webmFile({
      frames: [
        [0, [0x10]],
        [33, [0x11]],
        [66, [0x11]],
      ],
    }),
  );
  const pending = video.read();
  const decoder = FakeVideoDecoder.instances[0];
  const bad = new FakeVideoFrame(999);
  decoder.callbacks.output(bad);
  assert.equal(bad.closes, 1);
  assert.equal(decoder.chunks.length, 2);
  decoder.callbacks.output(new FakeVideoFrame(0, {format: 'I420'}));
  decoder.callbacks.output(new FakeVideoFrame(1, {format: 'I420'}));
  const first = await pending;
  assert.equal(first.time, 0);
  assert.ok(first.picture);
  first.picture.close();
  const second = await video.read();
  assert.equal(second.time, 33_000_000);
  assert.ok(second.picture);
  second.picture.close();
  video.close();
});

test('webm picture rejects reads after close', async (t) => {
  installWebCodecs(t);
  const video = WebmVideo.open(webmFile({frames: [[0, [0x10]]]}));
  const frame = await video.read();
  assert.ok(frame.picture);
  const out = new Uint8Array(4 * 2 * 4);
  const target = {out, stride: 16, width: 4, height: 2};
  assert.equal(await frame.picture.readArgb(target), true);
  frame.picture.close();
  frame.picture.close();
  assert.equal(await frame.picture.readArgb(target), false);
  video.close();
});

test('webm picture rejects reads with truncated plane layouts', async (t) => {
  installWebCodecs(t, {frameOptions: {layout: [{offset: 0, stride: 4}]}});
  const video = WebmVideo.open(webmFile({frames: [[0, [0x10]]]}));
  const frame = await video.read();
  assert.ok(frame.picture);
  const out = new Uint8Array(4 * 2 * 4);
  assert.equal(await frame.picture.readArgb({out, stride: 16, width: 4, height: 2}), false);
  frame.picture.close();
  video.close();
});

// ---------------------------------------------------------------------------
// Windows Media (WMV/WMA) fixtures

const WMV3_16 = {
  kind: 'video',
  codec: 0x33564d57,
  width: 16,
  height: 16,
  extra: Buffer.from('4ff94801', 'hex'),
};
const INTRA_16 = Buffer.from('00100bc0', 'hex');
const CORRUPT_16 = Uint8Array.of(0, 0, 1, 0x0d);

test('windows media video times wrap through signed 32-bit ABI for JS and wasm', () => {
  const cases = [
    [0xffffffff, -1],
    [0x80000000, -2147483648],
    [0x100000000, 0],
    [0x17fffffff, 2147483647],
    [0x100000005, 5],
  ];
  for (const wasm of [false, true]) {
    const decoder = new WindowsMediaDecoder(WMV3_16, {wasm});
    try {
      cases.forEach(([input, expected], index) => {
        const [frame] = decoder.decode(INTRA_16, input, true);
        assert.equal(frame.time, expected);
        assert.equal(frame.frame.index, index);
      });
    } finally {
      decoder.close();
    }
  }
});

test('windows media fresh drain yields empty output and is idempotent', () => {
  const decoder = new WindowsMediaDecoder(WMV3_16, {wasm: false});
  try {
    assert.deepEqual(decoder.decode(new Uint8Array(), 123), []);
    assert.deepEqual(decoder.decode(null, 123), []);
    assert.deepEqual(decoder.decode(null), []);
    assert.deepEqual(decoder.decode(new Uint8Array()), []);
    assert.throws(() => decoder.decode(INTRA_16), /decode error -541478725/);
  } finally {
    decoder.close();
    decoder.close();
  }
  assert.throws(() => decoder.decode(null), /closed/);
  assert.throws(() => decoder.decode(new Uint8Array()), /closed/);
  assert.throws(() => decoder.decode(INTRA_16), /closed/);
});

test('windows media corrupt packet then drain reports empty and reaches EOS', () => {
  for (const wasm of [false, true]) {
    const decoder = new WindowsMediaDecoder(WMV3_16, {wasm});
    try {
      assert.throws(() => decoder.decode(CORRUPT_16), /Windows Media decode error/);
      assert.deepEqual(decoder.decode(new Uint8Array(), 5), []);
      assert.deepEqual(decoder.decode(null), []);
      assert.deepEqual(decoder.decode(null), []);
      assert.deepEqual(decoder.decode(new Uint8Array()), []);
      assert.throws(() => decoder.decode(CORRUPT_16), /decode error -541478725/);
    } finally {
      decoder.close();
      decoder.close();
    }
    assert.throws(() => decoder.decode(null), /closed/);
  }
});

test('windows media close after partial drain rejects every input', () => {
  const decoder = new WindowsMediaDecoder(WMV3_16, {wasm: false});
  const [frame] = decoder.decode(INTRA_16, 7, true);
  assert.equal(frame.time, 7);
  decoder.decode(null);
  decoder.close();
  decoder.close();
  assert.throws(() => decoder.decode(null), /closed/);
  assert.throws(() => decoder.decode(new Uint8Array()), /closed/);
  assert.throws(() => decoder.decode(INTRA_16), /closed/);
});
