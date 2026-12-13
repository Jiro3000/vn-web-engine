import assert from 'node:assert/strict';
import {test} from 'node:test';
import {PcmBufferRenderCore} from '../dist/audio/mutable-pcm-core.js';
import {PcmBufferProcessor} from '../dist/audio/mutable-pcm-processor.js';
import {ScheduledPcmRange} from '../dist/audio/scheduled-pcm-range.js';
import {BrowserAudioTransport} from '../dist/audio/transport.js';
import {PcmClipRenderer} from '../dist/audio/pcm-clip-renderer.js';
import {BrowserLoopingSoundDevice} from '../dist/audio/browser-looping-sound.js';
import {BrowserSpeakerBuffer} from '../dist/audio/browser-speaker-buffer.js';

// All timing below runs on frozen mock clocks. Float seconds are compared
// with a tolerance, never by exact equality on a measured duration.
const near = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} ~= ${expected}`);

function pcm16(values) {
  const bytes = new Uint8Array(values.length * 2),
    view = new DataView(bytes.buffer);
  values.forEach((value, index) => view.setInt16(index * 2, value, true));
  return bytes;
}

function core(
  format = {sampleRate: 48000, channels: 1, bits: 16, byteLength: 16},
  outputRate = 48000,
) {
  return new PcmBufferRenderCore(format, outputRate);
}

function filled(c, bytes, offset = 0) {
  c.command({kind: 'write', offset, bytes, initialized: new Uint8Array(bytes.length).fill(1)});
}

function render(c, frames) {
  const channels = c.outputChannels,
    output = Array.from({length: channels}, () => new Float32Array(frames));
  c.render(output);
  return output;
}

const scaled = (plane) => [...plane].map((value) => Math.round(value * 32768));

// ---------------------------------------------------------------- mutable core

test('mutable PCM core rejects unsupported formats and command ranges', () => {
  assert.throws(() => core({sampleRate: 0, channels: 1, bits: 16, byteLength: 16}), RangeError);
  assert.throws(() => core({sampleRate: 48000, channels: 0, bits: 16, byteLength: 16}), RangeError);
  assert.throws(() => core({sampleRate: 48000, channels: 9, bits: 16, byteLength: 32}), RangeError);
  assert.throws(() => core({sampleRate: 48000, channels: 1, bits: 12, byteLength: 16}), RangeError);
  assert.throws(() => core({sampleRate: 48000, channels: 1, bits: 16, byteLength: 15}), RangeError);
  assert.throws(() => core({sampleRate: 48000, channels: 1, bits: 16, byteLength: 0}), RangeError);
  const c = core();
  assert.throws(() => c.command({kind: 'volume', decibels: 1}), /DirectSound range/);
  assert.throws(() => c.command({kind: 'volume', decibels: -10001}), /DirectSound range/);
  assert.throws(() => c.command({kind: 'volume', decibels: -100.5}), /DirectSound range/);
  assert.throws(() => c.command({kind: 'pan', decibels: 10001}), /DirectSound range/);
  assert.throws(() => c.command({kind: 'pan', decibels: -10001}), /DirectSound range/);
  assert.throws(() => c.command({kind: 'frequency', hz: 99}), /DirectSound range/);
  assert.throws(() => c.command({kind: 'frequency', hz: 200001}), /DirectSound range/);
  assert.throws(() => c.command({kind: 'frequency', hz: 44100.5}), /DirectSound range/);
  assert.throws(
    () =>
      c.command({
        kind: 'write',
        offset: 16,
        bytes: new Uint8Array(2),
        initialized: new Uint8Array(2),
      }),
    /ring storage/,
  );
  assert.throws(
    () =>
      c.command({
        kind: 'write',
        offset: 0,
        bytes: new Uint8Array(18),
        initialized: new Uint8Array(18),
      }),
    /ring storage/,
  );
  assert.throws(
    () =>
      c.command({
        kind: 'write',
        offset: 0,
        bytes: new Uint8Array(2),
        initialized: new Uint8Array(1),
      }),
    /ring storage/,
  );
  assert.throws(() => c.command({kind: 'notifications', offsets: [16]}), /outside buffer/);
  assert.throws(() => c.command({kind: 'notifications', offsets: [17]}), /outside buffer/);
  c.command({kind: 'notifications', offsets: [0xffffffff]}); // stop sentinel is legal
  assert.throws(() => c.render([new Float32Array(2)]), /layout mismatch/);
  assert.throws(() => c.render([new Float32Array(2), new Float32Array(3)]), /layout mismatch/);
});

test('mutable PCM core decodes 8, 16 and 24 bit samples exactly', () => {
  const cases = [
    [8, Uint8Array.of(0, 128, 255, 64), [-1, 0, 127 / 128, -0.5]],
    [16, pcm16([-32768, 0, 32767, 16384]), [-1, 0, 32767 / 32768, 0.5]],
    [
      24,
      Uint8Array.of(0, 0, 128, 255, 255, 127, 0, 0, 0, 0, 255, 255),
      [-1, 8388607 / 8388608, 0, -256 / 8388608],
    ],
  ];
  for (const [bits, bytes, expected] of cases) {
    const c = core({sampleRate: 48000, channels: 1, bits, byteLength: bytes.length});
    filled(c, bytes);
    c.command({kind: 'play', loop: false});
    const [left] = render(c, expected.length);
    expected.forEach((value, index) => near(left[index], value));
  }
});

test('mutable PCM core splits stereo frames and duplicates mono without crossfeed', () => {
  const stereo = core({sampleRate: 48000, channels: 2, bits: 16, byteLength: 16});
  filled(stereo, pcm16([1000, -1000, 2000, -2000, 3000, -3000, 4000, -4000]));
  stereo.command({kind: 'play', loop: false});
  const [left, right] = render(stereo, 4);
  assert.deepEqual(scaled(left), [1000, 2000, 3000, 4000]);
  assert.deepEqual(scaled(right), [-1000, -2000, -3000, -4000]);

  const mono = core();
  filled(mono, pcm16([0, 1000, 2000, 3000, 4000, 5000, 6000, 7000]));
  mono.command({kind: 'play', loop: false});
  const [monoLeft, monoRight] = render(mono, 4);
  assert.deepEqual(monoLeft, monoRight);
});

test('mutable PCM core interpolates continuously across the loop boundary', () => {
  const c = core({sampleRate: 24000, channels: 1, bits: 16, byteLength: 16}, 48000);
  filled(c, pcm16([0, 1000, 2000, 3000, 4000, 5000, 6000, 7000]));
  c.command({kind: 'play', loop: true});
  const [left] = render(c, 20);
  // Halfway between frame 7 (7000) and the wrapped frame 0 (0) is 3500:
  // the resampler must not restart the interpolation phase at the wrap.
  assert.deepEqual(
    scaled(left),
    [
      0, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000, 5500, 6000, 6500, 7000, 3500, 0,
      500, 1000, 1500,
    ],
  );
  assert.equal(c.status().byteCursor, 4);
});

test('mutable PCM core holds the final frame at a non-looping end, then stops', () => {
  const c = core({sampleRate: 24000, channels: 1, bits: 16, byteLength: 8}, 48000);
  filled(c, pcm16([0, 1000, 2000, 3000]));
  c.command({kind: 'notifications', offsets: [0, 6, 0xffffffff]});
  c.command({kind: 'play', loop: false});
  const [left] = render(c, 10);
  assert.deepEqual(scaled(left), [0, 500, 1000, 1500, 2000, 2500, 3000, 3000, 0, 0]);
  assert.deepEqual(c.status(), {playing: false, byteCursor: 0, renderFrame: 10});
  assert.deepEqual(c.takeNotifications(), [
    {index: 0, offset: 0, renderFrame: 0},
    {index: 1, offset: 6, renderFrame: 6},
    {index: 2, offset: 0xffffffff, renderFrame: 8},
  ]);
  // Playing again restarts from byte 0 after a natural end.
  c.command({kind: 'play', loop: false});
  const [again] = render(c, 2);
  assert.deepEqual(scaled(again), [0, 500]);
});

test('mutable PCM core notifications fire once per pass, per registered index', () => {
  const c = core({sampleRate: 48000, channels: 1, bits: 16, byteLength: 8});
  filled(c, pcm16([0, 0, 0, 0]));
  c.command({kind: 'notifications', offsets: [4, 0, 4]});
  c.command({kind: 'play', loop: true});
  render(c, 12); // three full passes over a four-frame ring
  assert.deepEqual(
    c.takeNotifications().map(({index, offset, renderFrame}) => [index, offset, renderFrame]),
    [
      [1, 0, 0],
      [0, 4, 2],
      [2, 4, 2],
      [1, 0, 4],
      [0, 4, 6],
      [2, 4, 6],
      [1, 0, 8],
      [0, 4, 10],
      [2, 4, 10],
      [1, 0, 12],
    ],
  );
  // A stop that is not playing queues nothing.
  c.command({kind: 'stop'});
  c.command({kind: 'stop'});
  assert.deepEqual(c.takeNotifications(), []);
  // Replaying re-notifies the cursor offset; stopping queues no sentinel
  // here because none was registered.
  c.command({kind: 'play', loop: true});
  c.command({kind: 'stop'});
  assert.deepEqual(c.takeNotifications(), [{index: 1, offset: 0, renderFrame: 12}]);
});

test('mutable PCM core stop retains the cursor and seek resets interpolation phase', () => {
  const c = core({sampleRate: 24000, channels: 1, bits: 16, byteLength: 16}, 48000);
  filled(c, pcm16([0, 1000, 2000, 3000, 4000, 5000, 6000, 7000]));
  c.command({kind: 'play', loop: true});
  render(c, 1); // leaves a half-frame interpolation phase pending
  c.command({kind: 'stop'});
  assert.equal(c.status().byteCursor, 0);
  c.command({kind: 'seek', byteOffset: 6});
  const [left] = render(c, 2); // stopped renders silence and keeps the cursor
  assert.deepEqual(scaled(left), [0, 0]);
  assert.equal(c.status().byteCursor, 6);
  c.command({kind: 'play', loop: true});
  const [resumed] = render(c, 3);
  // Exact frame 3 first: the pre-seek fractional phase must not leak across.
  assert.deepEqual(scaled(resumed), [3000, 3500, 4000]);
});

test('mutable PCM core seek requires a frame-aligned in-range byte offset', () => {
  const c = core({sampleRate: 48000, channels: 2, bits: 16, byteLength: 16});
  assert.throws(() => c.command({kind: 'seek', byteOffset: 2}), /align/); // half a stereo frame
  assert.throws(() => c.command({kind: 'seek', byteOffset: 1}), /align/);
  assert.throws(() => c.command({kind: 'seek', byteOffset: 16}), /exceeds buffer/);
  assert.throws(() => c.command({kind: 'seek', byteOffset: -4}), /exceeds buffer/);
  assert.throws(() => c.command({kind: 'seek', byteOffset: 4.5}), /exceeds buffer/);
  c.command({kind: 'seek', byteOffset: 4});
  assert.equal(c.status().byteCursor, 4);
});

test('mutable PCM core write wraps at the ring end in source order', () => {
  const c = core({sampleRate: 48000, channels: 1, bits: 16, byteLength: 16});
  filled(c, Uint8Array.of(1, 0, 2, 0, 3, 0, 4, 0), 14);
  c.command({kind: 'seek', byteOffset: 14});
  c.command({kind: 'play', loop: true});
  const [left] = render(c, 4);
  assert.deepEqual(scaled(left), [1, 2, 3, 4]);
  // A wrap write can also mark only the wrapped span initialized.
  const other = core();
  other.command({
    kind: 'write',
    offset: 14,
    bytes: Uint8Array.of(9, 0, 8, 0),
    initialized: Uint8Array.of(1, 1, 0, 0),
  });
  other.command({kind: 'seek', byteOffset: 14});
  other.command({kind: 'play', loop: true});
  assert.throws(() => render(other, 2), /unwritten/);
});

test('mutable PCM core volume and pan follow the DirectSound dB law with clamping edges', () => {
  const c = core({sampleRate: 48000, channels: 2, bits: 16, byteLength: 8});
  filled(c, pcm16([10000, 10000, 10000, 10000]));
  c.command({kind: 'play', loop: true});
  c.command({kind: 'volume', decibels: -2000}); // 10^(-1)
  let [left, right] = render(c, 1);
  near(left[0], (10000 / 32768) * 0.1);
  near(right[0], (10000 / 32768) * 0.1);
  c.command({kind: 'volume', decibels: -10000}); // silence floor
  [left, right] = render(c, 1);
  near(left[0], 0);
  c.command({kind: 'volume', decibels: 0});
  c.command({kind: 'pan', decibels: 10000}); // hard right: left fully attenuated
  [left, right] = render(c, 1);
  near(left[0], 0);
  near(right[0], 10000 / 32768);
  c.command({kind: 'pan', decibels: -2000}); // right attenuated by 0.1, left untouched
  [left, right] = render(c, 1);
  near(left[0], 10000 / 32768);
  near(right[0], (10000 / 32768) * 0.1);
  c.command({kind: 'pan', decibels: 0});
  [left, right] = render(c, 1);
  near(left[0], 10000 / 32768);
  near(right[0], 10000 / 32768);
});

test('mutable PCM core frequency changes consume source frames rationally', () => {
  const c = core({sampleRate: 48000, channels: 1, bits: 16, byteLength: 32});
  filled(c, pcm16(Array.from({length: 16}, (_, i) => i * 1000)));
  c.command({kind: 'play', loop: true});
  c.command({kind: 'frequency', hz: 96000}); // every other source frame
  const [fast] = render(c, 4);
  assert.deepEqual(scaled(fast), [0, 2000, 4000, 6000]);
  c.command({kind: 'frequency', hz: 44100});
  // 44100/48000 of a source frame per output frame; after 160 outputs the
  // cursor has advanced exactly 147 source frames (modulo the 16-frame ring).
  const before = c.status().byteCursor;
  render(c, 160);
  const advanced = (c.status().byteCursor - before + 32) % 32;
  assert.equal(advanced, (147 * 2) % 32);
});

test('mutable PCM core stopped output is silence even over unwritten bytes', () => {
  const c = core();
  const [left, right] = render(c, 3); // never written, never played: no fault
  assert.deepEqual([...left], [0, 0, 0]);
  assert.deepEqual([...right], [0, 0, 0]);
  assert.deepEqual(c.status(), {playing: false, byteCursor: 0, renderFrame: 3});
});

test('mutable PCM core underrun faults on the first unwritten consumed frame', () => {
  const c = core({sampleRate: 24000, channels: 1, bits: 16, byteLength: 16}, 48000);
  const bytes = new Uint8Array(16);
  bytes.set(pcm16([1000, 2000]));
  const initialized = new Uint8Array(16);
  initialized.fill(1, 0, 4);
  c.command({kind: 'write', offset: 0, bytes, initialized});
  c.command({kind: 'play', loop: false});
  const output = [new Float32Array(6), new Float32Array(6)];
  assert.throws(() => c.render(output), /unwritten/);
  // Completed frames before the fault keep their values and counters.
  assert.deepEqual(scaled(output[0]).slice(0, 3), [1000, 1500, 2000]);
  assert.equal(c.status().renderFrame, 3);
  assert.equal(c.status().playing, true);
});

test('mutable PCM core dispose stops, queues the sentinel once, and rejects later commands', () => {
  const c = core();
  filled(c, pcm16([0, 0, 0, 0, 0, 0, 0, 0]));
  c.command({kind: 'notifications', offsets: [0xffffffff]});
  c.command({kind: 'play', loop: true});
  c.command({kind: 'dispose'});
  assert.deepEqual(c.takeNotifications(), [{index: 0, offset: 0xffffffff, renderFrame: 0}]);
  assert.equal(c.status().playing, false); // status stays observational
  assert.throws(() => c.command({kind: 'status'}), /disposed/);
  assert.throws(() => c.command({kind: 'dispose'}), /disposed/);
  assert.throws(() => render(c, 1), /disposed/);
});

test('PCM processor latches render failures and answers later commands as errors', () => {
  const responses = [];
  const processor = new PcmBufferProcessor(
    {sampleRate: 24000, channels: 1, bits: 16, byteLength: 8},
    48000,
    (response) => responses.push(response),
  );
  processor.receive({
    id: 1,
    command: {
      kind: 'write',
      offset: 0,
      bytes: pcm16([1000, 2000]),
      initialized: Uint8Array.of(1, 1, 1, 1),
    },
  });
  processor.receive({id: 2, command: {kind: 'play', loop: false}});
  assert.equal(processor.render([new Float32Array(4), new Float32Array(4)]), false);
  assert.deepEqual(responses.at(-1), {
    kind: 'failure',
    message: 'PCM audio render consumes unwritten or out-of-range PCM',
  });
  processor.receive({id: 3, command: {kind: 'status'}});
  assert.equal(responses.at(-1).kind, 'error');
  assert.match(responses.at(-1).message, /unwritten/);
  assert.equal(processor.render([new Float32Array(1), new Float32Array(1)]), false);
});

test('PCM processor reports dispose replies, then renders false without a failure', () => {
  const responses = [];
  const processor = new PcmBufferProcessor(
    {sampleRate: 48000, channels: 1, bits: 16, byteLength: 8},
    48000,
    (response) => responses.push(response),
  );
  processor.receive({id: 1, command: {kind: 'dispose'}});
  assert.deepEqual(responses, [
    {kind: 'reply', id: 1, status: {playing: false, byteCursor: 0, renderFrame: 0}},
  ]);
  assert.equal(processor.render([new Float32Array(1), new Float32Array(1)]), false);
  processor.receive({id: 2, command: {kind: 'status'}});
  assert.equal(responses.at(-1).kind, 'error');
  assert.match(responses.at(-1).message, /disposed/);
});

// ------------------------------------------------------------------- transport

function transportContext() {
  const ctx = {
    currentTime: 0,
    destination: {},
    nodes: [],
    gains: [],
    splitters: [],
    mergers: [],
    closeCount: 0,
    createBuffer(channels, count, rate) {
      const planes = Array.from({length: channels}, () => new Float32Array(count));
      return {
        numberOfChannels: channels,
        length: count,
        sampleRate: rate,
        copyToChannel(data, channel) {
          planes[channel].set(data);
        },
        getChannelData: (channel) => planes[channel],
      };
    },
    createGain() {
      const gain = {
        gain: {
          value: 0,
          setValueAtTime(value, when) {
            this.value = value;
            this.when = when;
          },
        },
        connects: 0,
        disconnects: 0,
        connect() {
          this.connects++;
        },
        disconnect() {
          this.disconnects++;
        },
      };
      ctx.gains.push(gain);
      return gain;
    },
    createChannelSplitter(channels) {
      const node = {
        channels,
        connects: [],
        disconnects: 0,
        connect(destination, output) {
          this.connects.push([destination, output]);
        },
        disconnect() {
          this.disconnects++;
        },
      };
      ctx.splitters.push(node);
      return node;
    },
    createChannelMerger(channels) {
      const node = {
        channels,
        connects: [],
        disconnects: 0,
        connect(destination, output, input) {
          this.connects.push([destination, output, input]);
        },
        disconnect() {
          this.disconnects++;
        },
      };
      ctx.mergers.push(node);
      return node;
    },
    createBufferSource() {
      const node = {
        buffer: null,
        loop: false,
        loopStart: 0,
        loopEnd: 0,
        onended: null,
        startArgs: null,
        stops: 0,
        disconnects: 0,
        connect() {},
        disconnect() {
          this.disconnects++;
        },
        stop() {
          this.stops++;
        },
        start(...args) {
          this.startArgs = args;
        },
      };
      ctx.nodes.push(node);
      return node;
    },
    async resume() {},
    async close() {
      ctx.closeCount++;
    },
  };
  return ctx;
}

const transportClip = (overrides = {}) => ({
  sampleRate: 100,
  sampleCount: 1000,
  channels: [new Float32Array(1000)],
  ...overrides,
});

test('transport pause preserves the fractional sample position across resumes', async () => {
  const ctx = transportContext(),
    transport = new BrowserAudioTransport(async () => transportClip(), ctx),
    voice = await transport.prepare(0, 0, false);
  voice.pause(false);
  ctx.currentTime = 1.005; // 100.5 samples played
  assert.equal(voice.position(), 100); // floor for reporting
  voice.pause(true);
  voice.pause(true); // repeated pause must not re-floor the retained offset
  ctx.currentTime = 5;
  assert.equal(voice.position(), 100);
  voice.pause(false);
  near(ctx.nodes[1].startArgs[1], 1.005);
  ctx.currentTime = 5.01; // one more whole sample: 101.5 cumulative
  assert.equal(voice.position(), 101);
  transport.dispose();
});

test('transport loop resume wraps the fractional offset into the loop range', async () => {
  const ctx = transportContext(),
    clip = transportClip({loop: {start: 200, end: 600}}),
    transport = new BrowserAudioTransport(async () => clip, ctx),
    voice = await transport.prepare(0, 0, true);
  voice.pause(false);
  ctx.currentTime = 7.005; // 700.5 cumulative samples
  assert.equal(voice.position(), 700);
  voice.pause(true);
  voice.pause(false);
  // 200 + ((700.5 - 200) % 400) = 300.5 samples
  near(ctx.nodes[1].startArgs[1], 3.005);
  transport.dispose();
});

test('transport resume after looping then disabling loop clamps to the buffer end', async () => {
  const ctx = transportContext(),
    clip = transportClip({loop: {start: 200, end: 600}}),
    transport = new BrowserAudioTransport(async () => clip, ctx),
    voice = await transport.prepare(0, 0, true);
  voice.pause(false);
  ctx.currentTime = 25; // 2500 cumulative samples, far past the 1000-sample buffer
  voice.pause(true);
  assert.equal(voice.position(), 2500); // loops count cumulatively
  voice.setLoop(false);
  voice.pause(false);
  near(ctx.nodes[1].startArgs[1], 10); // clamped to sampleCount / sampleRate
  assert.equal(ctx.nodes[1].loop, false);
  transport.dispose();
});

test('transport clamps gain, validates balance, and ends exactly once', async () => {
  const ctx = transportContext(),
    transport = new BrowserAudioTransport(async () => transportClip(), ctx),
    voice = await transport.prepare(0, 0, false),
    gain = ctx.gains[0];
  voice.volume(2);
  near(gain.gain.value, 1);
  voice.volume(-0.5);
  near(gain.gain.value, 0);
  voice.volume(0.25);
  near(gain.gain.value, 0.25);
  assert.throws(() => voice.volume(Number.NaN), /gain/);
  assert.throws(() => voice.volume(Infinity), /gain/);
  assert.throws(() => voice.stereoBalance(-0.1, 0.5), /attenuation/);
  assert.throws(() => voice.stereoBalance(0.5, 1.5), /attenuation/);
  assert.throws(() => voice.setLoop('yes'), /loop mode/);

  voice.pause(false);
  voice.setLoop(true);
  assert.equal(ctx.nodes[0].loop, true);
  voice.setLoop(false);
  assert.equal(ctx.nodes[0].loop, false);
  ctx.currentTime = 30; // past the ten-second buffer even though no task ran
  assert.equal(voice.position(), 1000);
  ctx.nodes[0].onended();
  assert.equal(voice.ended(), true);
  const nodeCount = ctx.nodes.length;
  voice.pause(false); // finished voices do not restart implicitly
  assert.equal(ctx.nodes.length, nodeCount);
  voice.stop();
  assert.equal(voice.ended(), false);
  assert.equal(voice.position(), 0);
  voice.pause(false);
  assert.equal(ctx.nodes.length, nodeCount + 1);
  transport.dispose();
});

test('transport stereo balance duplicates mono and dispose disconnects the whole graph', async () => {
  const ctx = transportContext(),
    transport = new BrowserAudioTransport(async () => transportClip(), ctx),
    voice = await transport.prepare(0, 0, false);
  voice.stereoBalance(0.25, 0.75);
  assert.equal(ctx.splitters.length, 1);
  assert.equal(ctx.mergers.length, 1);
  assert.equal(ctx.splitters[0].channels, 1);
  assert.deepEqual(
    ctx.splitters[0].connects.map(([, output]) => output),
    [0, 0], // mono channel 0 feeds both balances
  );
  const [, leftGain, rightGain] = ctx.gains;
  near(leftGain.gain.value, 0.25);
  near(rightGain.gain.value, 0.75);
  voice.stereoBalance(0.5, 0.5); // graph is built once, gains retargeted
  assert.equal(ctx.splitters.length, 1);
  near(leftGain.gain.value, 0.5);

  voice.pause(false);
  voice.dispose();
  voice.dispose(); // second dispose is a no-op in the transport voice
  // One disconnect rewired the gain into the balance graph, one released it.
  assert.equal(ctx.gains[0].disconnects, 2);
  assert.equal(ctx.splitters[0].disconnects, 1);
  assert.equal(ctx.mergers[0].disconnects, 1);
  assert.equal(leftGain.disconnects, 1);
  assert.equal(rightGain.disconnects, 1);
  voice.volume(0.5); // disposed voices ignore later control calls
  near(ctx.gains[0].gain.value, 0);
  transport.dispose();
  near(ctx.closeCount, 1);
  transport.dispose();
  near(ctx.closeCount, 1);
  await assert.rejects(transport.prepare(0, 0, false), /disposed/);
});

test('transport prepare validates decoded clips and loop ranges', async () => {
  const bad = async (clip) => {
    const transport = new BrowserAudioTransport(async () => clip, transportContext());
    await assert.rejects(transport.prepare(0, 0, true));
    transport.dispose();
  };
  await bad(transportClip({channels: [new Float32Array(999)]}));
  await bad(transportClip({sampleCount: 0, channels: [new Float32Array(0)]}));
  await bad(transportClip({loop: {start: 600, end: 600}}));
  await bad(transportClip({loop: {start: 0, end: 1001}}));
  await bad(transportClip({loop: {start: -1, end: 10}}));
});

// -------------------------------------------------------------- scheduled range

function scheduledContext() {
  const ctx = {
    currentTime: 0,
    nodes: [],
    buffers: [],
    createBuffer(channels, count, rate) {
      const planes = Array.from({length: channels}, () => new Float32Array(count));
      const buffer = {
        numberOfChannels: channels,
        length: count,
        sampleRate: rate,
        getChannelData: (channel) => planes[channel],
      };
      ctx.buffers.push(buffer);
      return buffer;
    },
    createBufferSource() {
      const node = {
        buffer: null,
        onended: null,
        starts: [],
        stops: [],
        disconnects: 0,
        connect() {},
        disconnect() {
          this.disconnects++;
        },
        start(...args) {
          this.starts.push(args);
        },
        stop(when) {
          this.stops.push(when);
        },
      };
      ctx.nodes.push(node);
      return node;
    },
  };
  return ctx;
}

async function until(condition, message = 'condition not reached') {
  for (let i = 0; i < 200 && !condition(); i++) await new Promise((r) => setImmediate(r));
  assert.ok(condition(), message);
}

function rampSource({channels = 1, rate = 10, frames = 30} = {}) {
  const reads = [];
  return {
    reads,
    channels,
    rate,
    frames,
    async read(frame, count) {
      reads.push([frame, count]);
      const pcm = new Int16Array(count * channels);
      for (let i = 0; i < count; i++)
        for (let channel = 0; channel < channels; channel++)
          pcm[i * channels + channel] = (frame + i) * 100 + channel;
      return pcm;
    },
  };
}

const scheduledValues = (buffer, channel = 0) =>
  [...buffer.getChannelData(channel)].map((value) => Math.round(value * 32768));

test('scheduled range queues sequential chunks on one timeline and deinterleaves', async () => {
  const ctx = scheduledContext(),
    source = rampSource({channels: 2, frames: 45}),
    gains = {},
    first = [];
  const range = new ScheduledPcmRange(
    ctx,
    source,
    gains,
    0,
    0,
    45,
    undefined,
    (b) => first.push(b),
    () => assert.fail('unexpected failure'),
  );
  range.start();
  await until(() => ctx.nodes.length === 3, 'three chunks scheduled');
  assert.deepEqual(
    ctx.nodes.map((node) => node.starts[0][0]),
    [0, 1.5, 3],
  );
  assert.deepEqual(
    scheduledValues(ctx.buffers[0], 0),
    Array.from({length: 15}, (_, i) => i * 100),
  );
  assert.deepEqual(
    scheduledValues(ctx.buffers[0], 1),
    Array.from({length: 15}, (_, i) => i * 100 + 1),
  );
  assert.deepEqual(
    scheduledValues(ctx.buffers[2], 0),
    Array.from({length: 15}, (_, i) => 3000 + i * 100),
  );
  assert.equal(first.length, 1);
  assert.equal(first[0], ctx.buffers[0]);
  range.disconnect();
});

test('scheduled range repeats the loop tail inside a chunk that crosses the end repeatedly', async () => {
  const ctx = scheduledContext(),
    source = rampSource({frames: 30});
  const range = new ScheduledPcmRange(
    ctx,
    source,
    {},
    0,
    18,
    22,
    20,
    () => {},
    () => assert.fail('unexpected failure'),
  );
  range.start();
  try {
    await until(() => ctx.nodes.length >= 2, 'crossing chunks scheduled');
    // First chunk: frames 18..29 would overrun, so it is 18,19 then 20,21 looping.
    assert.deepEqual(scheduledValues(ctx.buffers[0]), [
      1800,
      1900,
      ...Array.from({length: 13}, (_, i) => 2000 + (i % 2) * 100),
    ]);
    // Second chunk continues mid-loop at frame 21 (cursor kept modulo the loop).
    assert.deepEqual(
      scheduledValues(ctx.buffers[1]),
      Array.from({length: 15}, (_, i) => 2000 + ((1 + i) % 2) * 100),
    );
    assert.deepEqual(source.reads.slice(0, 4), [
      [18, 4],
      [20, 2],
      [21, 1],
      [20, 2],
    ]);
  } finally {
    range.disconnect();
  }
});

test('scheduled range finishes once when the last non-looping node ends', async () => {
  const ctx = scheduledContext(),
    source = rampSource({frames: 20});
  let ended = 0;
  const range = new ScheduledPcmRange(
    ctx,
    source,
    {},
    0,
    0,
    20,
    undefined,
    () => {},
    () => assert.fail('unexpected failure'),
  );
  range.addEventListener('ended', () => ended++);
  range.start();
  await until(() => ctx.nodes.length === 2, 'final chunk scheduled');
  await until(() => source.reads.length === 2, 'reads complete');
  for (const node of ctx.nodes) node.onended?.();
  await until(() => ended === 1, 'ended dispatched');
  assert.equal(ended, 1);
  range.stop(0); // after finish, stop is a no-op rather than a second dispatch
  range.disconnect();
  assert.equal(ended, 1);
});

test('scheduled range overlapping fade stops keep the earliest instant and cancel cleanly', async () => {
  const ctx = scheduledContext(),
    source = rampSource({frames: 1000});
  let ended = 0;
  const range = new ScheduledPcmRange(
    ctx,
    source,
    {},
    0,
    0,
    1000,
    0,
    () => {},
    () => assert.fail('unexpected failure'),
  );
  range.addEventListener('ended', () => ended++);
  range.start();
  await until(() => ctx.nodes.length > 0, 'chunks scheduled');
  range.stop(2);
  assert.equal(ended, 0);
  assert.ok(ctx.nodes.every((node) => node.stops.at(-1) === 2));
  range.stop(5); // a later fade must not resurrect the earlier cancellation
  assert.ok(ctx.nodes.every((node) => node.stops.at(-1) === 2));
  range.stop(0.5); // cancellation: earlier still wins, nodes also stop now-ish
  assert.ok(ctx.nodes.every((node) => node.stops.at(-1) === 0.5));
  assert.equal(ended, 0); // currentTime is still 0, fade-out has not elapsed
  ctx.currentTime = 0.5;
  range.stop(0.5);
  assert.equal(ended, 1);
  assert.ok(ctx.nodes.every((node) => node.disconnects >= 1));
  const stopsAfterFinish = ctx.nodes.map((node) => node.stops.length);
  range.stop(0);
  assert.deepEqual(
    ctx.nodes.map((node) => node.stops.length),
    stopsAfterFinish,
  );
  assert.equal(ended, 1);
});

test('scheduled range drops late chunks without shifting later content', async () => {
  const ctx = scheduledContext();
  let firstBuffer = null;
  const reads = [];
  const source = {
    channels: 1,
    rate: 10,
    frames: 1000,
    async read(frame, count) {
      reads.push(frame);
      if (reads.length === 1) ctx.currentTime = 2; // first chunk arrives two seconds late
      return Int16Array.from({length: count}, (_, i) => frame + i);
    },
  };
  const range = new ScheduledPcmRange(
    ctx,
    source,
    {},
    0,
    0,
    1000,
    undefined,
    (b) => (firstBuffer = b),
    () => assert.fail('unexpected failure'),
  );
  range.start();
  try {
    await until(() => ctx.nodes.length >= 1, 'audible chunk scheduled');
    // Chunk 1 (frames 0..14, slot 0..1.5s) is dropped whole; chunk 2 must start
    // mid-buffer at timeline 2.0s with frame 20 audible, not restart at frame 15.
    assert.equal(reads[1], 15);
    const node = ctx.nodes[0];
    near(node.starts[0][0], 2);
    near(node.starts[0][1], 0.5);
    // The first audible sample is buffer offset 5 (frames 15..19 were skipped).
    assert.equal(Math.round(node.buffer.getChannelData(0)[5] * 32768), 20);
    assert.equal(firstBuffer, node.buffer); // first audible buffer is still reported
  } finally {
    range.disconnect();
  }
});

test('scheduled range reports short reads instead of tiling silence or hanging', async () => {
  const make = (read) => {
    const ctx = scheduledContext();
    let failed = null,
      ended = 0;
    const range = new ScheduledPcmRange(
      ctx,
      {channels: 1, rate: 10, frames: 100, read},
      {},
      0,
      90,
      100,
      95,
      () => {},
      (error) => (failed = error),
    );
    range.addEventListener('ended', () => ended++);
    return {range, state: () => ({failed, ended})};
  };
  // Tail read comes back short at the loop crossing.
  {
    const {range, state} = make(async (frame, count) => new Int16Array(Math.max(0, count - 1)));
    range.start();
    await until(() => state().failed, 'short tail reported');
    assert.match(state().failed.message, /Short PCM/);
    assert.equal(state().ended, 1);
  }
  // Loop repeat comes back empty: the fill must fail, not spin forever.
  {
    const {range, state} = make(async (frame, count) =>
      frame >= 95 ? new Int16Array(0) : new Int16Array(count),
    );
    range.start();
    await until(() => state().failed, 'empty repeat reported');
    assert.match(state().failed.message, /Short PCM/);
    assert.equal(state().ended, 1);
  }
  // Non-looping short read fails through the same path.
  {
    const ctx = scheduledContext();
    let failed = null;
    const range = new ScheduledPcmRange(
      ctx,
      {channels: 1, rate: 10, frames: 100, read: async () => new Int16Array(3)},
      {},
      0,
      0,
      100,
      undefined,
      () => {},
      (error) => (failed = error),
    );
    range.start();
    await until(() => failed, 'short read reported');
    assert.match(failed.message, /Short PCM/);
  }
});

test('scheduled range abort during a pending read schedules nothing and stays silent', async () => {
  const ctx = scheduledContext();
  let releaseRead;
  const source = {
    channels: 1,
    rate: 10,
    frames: 100,
    read: () =>
      new Promise((resolve) => {
        releaseRead = () => resolve(new Int16Array(15));
      }),
  };
  let ended = 0,
    failed = null;
  const range = new ScheduledPcmRange(
    ctx,
    source,
    {},
    0,
    0,
    100,
    undefined,
    () => {},
    (e) => (failed = e),
  );
  range.addEventListener('ended', () => ended++);
  range.start();
  await until(() => releaseRead, 'read pending');
  range.disconnect();
  assert.equal(ended, 1);
  releaseRead();
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(ctx.nodes.length, 0);
  assert.equal(failed, null);
  assert.equal(ended, 1);
});

test('scheduled range start is idempotent and read failures end the range once', async () => {
  const ctx = scheduledContext(),
    source = rampSource({frames: 1000});
  const range = new ScheduledPcmRange(
    ctx,
    source,
    {},
    0,
    0,
    1000,
    0,
    () => {},
    () => assert.fail('unexpected failure'),
  );
  range.start();
  range.start(); // must not spawn a second fill loop on the shared cursor
  await until(() => ctx.nodes.length === 4, 'horizon of chunks scheduled');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(source.reads, [
    [0, 15],
    [15, 15],
    [30, 15],
    [45, 15],
  ]);
  assert.deepEqual(
    ctx.nodes.map((node) => node.starts[0][0]),
    [0, 1.5, 3, 4.5],
  );
  range.disconnect();

  const failingCtx = scheduledContext();
  let failed = null,
    ended = 0;
  const failing = new ScheduledPcmRange(
    failingCtx,
    {
      channels: 1,
      rate: 10,
      frames: 100,
      read: async () => {
        throw new Error('decode exploded');
      },
    },
    {},
    0,
    0,
    100,
    undefined,
    () => {},
    (e) => (failed = e),
  );
  failing.addEventListener('ended', () => ended++);
  failing.start();
  await until(() => failed, 'failure reported');
  assert.match(failed.message, /decode exploded/);
  assert.equal(ended, 1);
  failing.stop(0);
  assert.equal(ended, 1);
});

test('scheduled range refills after the scheduling horizon on a mock timer', async (t) => {
  t.mock.timers.enable({apis: ['setTimeout']});
  try {
    const ctx = scheduledContext(),
      source = rampSource({frames: 1000});
    const range = new ScheduledPcmRange(
      ctx,
      source,
      {},
      10,
      0,
      1000,
      undefined,
      () => {},
      () => assert.fail('unexpected failure'),
    );
    range.start();
    await new Promise((r) => setImmediate(r));
    assert.equal(ctx.nodes.length, 0); // 10s ahead is beyond the 5s horizon
    ctx.currentTime = 6; // chunk at t=10 is now inside the horizon
    t.mock.timers.tick(250);
    await until(() => ctx.nodes.length === 1, 'refill scheduled a chunk');
    near(ctx.nodes[0].starts[0][0], 10);
    range.disconnect();
  } finally {
    t.mock.timers.reset();
  }
});

// --------------------------------------------------------------- clip renderer

function clipRenderer(values, {rate = 24000, loop = undefined, channels = 1} = {}) {
  const clip = {
    sampleRate: rate,
    sampleCount: values.length,
    channels:
      channels === 1
        ? [Float32Array.from(values, (v) => v / 32768)]
        : [
            Float32Array.from(values.map(([l]) => l / 32768)),
            Float32Array.from(values.map(([, r]) => r / 32768)),
          ],
    ...(loop ? {loop} : {}),
  };
  return clip;
}

test('clip renderer validates clip, loop range and output planes', () => {
  assert.throws(() => new PcmClipRenderer(clipRenderer([0], {rate: 0}), 48000), /Invalid/);
  assert.throws(() => new PcmClipRenderer(clipRenderer([0, 0]), 0), /Invalid/);
  assert.throws(
    () =>
      new PcmClipRenderer(
        {sampleRate: 48000, sampleCount: 2, channels: [new Float32Array(3)]},
        48000,
      ),
    /Invalid/,
  );
  assert.throws(
    () => new PcmClipRenderer({...clipRenderer([0, 0, 0]), loop: {start: 2, end: 2}}, 48000),
    /loop range/,
  );
  assert.throws(
    () => new PcmClipRenderer({...clipRenderer([0, 0, 0]), loop: {start: 0, end: 4}}, 48000),
    /loop range/,
  );
});

test('clip renderer loop interpolates from the last loop frame back to the loop start', () => {
  const renderer = new PcmClipRenderer(
    clipRenderer([0, 1000, 2000, 3000, 4000, 5000, 6000, 7000], {loop: {start: 2, end: 6}}),
    48000,
  );
  renderer.setLoop(true);
  renderer.volume(1);
  renderer.pause(false);
  const out = new Float32Array(16),
    out2 = new Float32Array(16);
  renderer.render([out, out2]);
  assert.deepEqual(
    scaled(out),
    [0, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000, 3500, 2000, 2500, 3000, 3500],
  );
  assert.deepEqual(out2, out); // mono duplicated to both planes
  assert.equal(renderer.position(), 8); // cumulative, loops included
  assert.equal(renderer.ended(), false);
});

test('clip renderer pause keeps the fractional phase for a click-free resume', () => {
  const renderer = new PcmClipRenderer(clipRenderer([0, 1000, 2000, 3000]), 48000);
  renderer.volume(1);
  renderer.pause(false);
  const out = new Float32Array(4);
  renderer.render([out, new Float32Array(4)]); // phase now 2.0 (0, .5, 1, 1.5)
  renderer.pause(true);
  const held = new Float32Array(2);
  renderer.render([held, new Float32Array(2)]);
  assert.deepEqual([...held], [0, 0]);
  assert.equal(renderer.position(), 2);
  renderer.pause(false);
  renderer.render([out, new Float32Array(4)]);
  // Continues at phase 2.0 instead of restarting or losing the half frame.
  assert.deepEqual(scaled(out), [2000, 2500, 3000, 1500]);
  assert.equal(renderer.ended(), true);
  assert.equal(renderer.position(), 4);
});

test('clip renderer stop rewinds and clears the finished state', () => {
  const renderer = new PcmClipRenderer(clipRenderer([1000, 2000]), 48000);
  renderer.volume(1);
  renderer.pause(false);
  const out = new Float32Array(6);
  renderer.render([out]); // single output plane takes the (mono) channel
  assert.equal(renderer.ended(), true);
  renderer.stop();
  assert.equal(renderer.ended(), false);
  assert.equal(renderer.position(), 0);
  renderer.pause(false);
  renderer.render([out]);
  assert.deepEqual(scaled(out).slice(0, 3), [1000, 1500, 2000]);
});

test('clip renderer applies clamped gain and per-channel balance independently', () => {
  const renderer = new PcmClipRenderer(
    clipRenderer(
      [
        [10000, 20000],
        [10000, 20000],
        [10000, 20000],
        [10000, 20000],
      ],
      {channels: 2},
    ),
    48000,
  );
  renderer.volume(2); // clamps to 1
  renderer.stereoBalance(0.5, 0.25);
  renderer.pause(false);
  const left = new Float32Array(2),
    right = new Float32Array(2);
  renderer.render([left, right]);
  near(left[0], (10000 / 32768) * 0.5);
  near(right[0], (20000 / 32768) * 0.25);
  assert.throws(() => renderer.volume(Infinity), /gain/);
  assert.throws(() => renderer.stereoBalance(1.01, 0), /balance/);
  assert.throws(() => renderer.setLoop(1), /loop mode/);
  renderer.volume(-3); // clamps to silence
  renderer.render([left, right]);
  assert.deepEqual([...left], [0, 0]);
});

test('clip renderer disabling loop mid-play continues into the outro once', () => {
  const renderer = new PcmClipRenderer(
    clipRenderer([0, 1000, 2000, 3000, 4000, 5000, 6000, 7000], {loop: {start: 2, end: 4}}),
    24000,
  );
  renderer.setLoop(true);
  renderer.volume(1);
  renderer.pause(false);
  const out = new Float32Array(5);
  renderer.render([out]); // 0,1,2,3,2 at 1:1, phase now inside the second loop pass
  assert.deepEqual(scaled(out), [0, 1000, 2000, 3000, 2000]);
  renderer.setLoop(false);
  const rest = new Float32Array(8);
  renderer.render([rest]);
  assert.deepEqual(scaled(rest), [5000, 6000, 7000, 0, 0, 0, 0, 0]);
  assert.equal(renderer.ended(), true);
});

test('clip renderer dispose silences rendering and ignores later controls', () => {
  const renderer = new PcmClipRenderer(clipRenderer([1000, 2000, 3000]), 48000);
  renderer.volume(1);
  renderer.pause(false);
  renderer.dispose();
  const out = new Float32Array(3).fill(9);
  renderer.render([out]);
  assert.deepEqual([...out], [0, 0, 0]);
  renderer.pause(false); // ignored after dispose
  renderer.render([out]);
  assert.deepEqual([...out], [0, 0, 0]);
  renderer.volume(0.5); // valid but ignored
  renderer.stop(); // ignored, must not throw
});

// ------------------------------------------------------ looping sound device

test('looping sound device validates formats synchronously before tracking buffers', async (t) => {
  const {BrowserSpeakerBuffer: Speaker} = await import('../dist/audio/browser-speaker-buffer.js');
  t.mock.method(Speaker, 'create', async () => ({
    command: async () => ({playing: false, byteCursor: 0, renderFrame: 0}),
    async dispose() {},
  }));
  const device = new BrowserLoopingSoundDevice({});
  assert.throws(
    () =>
      device.createSoundBuffer({channels: 1, sampleRate: 22050, bitsPerSample: 12, byteLength: 32}),
    /Unsupported PCM width/,
  );
  assert.throws(
    () =>
      device.createSoundBuffer({channels: 0, sampleRate: 22050, bitsPerSample: 16, byteLength: 32}),
    /Unsupported PCM format/,
  );
  assert.throws(
    () =>
      device.createSoundBuffer({channels: 9, sampleRate: 22050, bitsPerSample: 16, byteLength: 36}),
    /Unsupported PCM format/,
  );
  assert.throws(
    () => device.createSoundBuffer({channels: 1, sampleRate: 0, bitsPerSample: 16, byteLength: 32}),
    /Unsupported PCM format/,
  );
  assert.throws(
    () =>
      device.createSoundBuffer({channels: 2, sampleRate: 22050, bitsPerSample: 16, byteLength: 30}),
    /Unsupported PCM format/,
  );
  assert.equal(device.buffers?.size ?? 0, 0);
  await device.dispose();
});

test('looping sound device posts the silence fill first and tracks one dispose per buffer', async (t) => {
  const {BrowserSpeakerBuffer: Speaker} = await import('../dist/audio/browser-speaker-buffer.js');
  const posted = [],
    disposed = [];
  t.mock.method(Speaker, 'create', async (_context, format) => ({
    command: async (command) => {
      posted.push({format, command});
      return {playing: false, byteCursor: 7, renderFrame: 0};
    },
    async dispose() {
      disposed.push(format.byteLength);
    },
  }));
  const device = new BrowserLoopingSoundDevice({});
  const eightBit = device.createSoundBuffer({
    channels: 1,
    sampleRate: 22050,
    bitsPerSample: 8,
    byteLength: 4,
  });
  assert.equal(posted.length, 0); // creation is async behind the speaker promise
  await new Promise((r) => setImmediate(r));
  assert.equal(posted[0].command.kind, 'write');
  assert.deepEqual([...posted[0].command.bytes], [128, 128, 128, 128]); // 8-bit PCM silence
  assert.ok(posted[0].command.initialized.every((v) => v === 1));
  eightBit.release();
  eightBit.release();
  await device.flush();
  assert.deepEqual(disposed, [4]);
  await device.dispose(); // released buffers were untracked by the flush
  assert.deepEqual(disposed, [4]);
});

test('looping sound device dispose settles every buffer and forgets failed releases', async (t) => {
  const {BrowserSpeakerBuffer: Speaker} = await import('../dist/audio/browser-speaker-buffer.js');
  let created = 0;
  t.mock.method(Speaker, 'create', async () => {
    const id = ++created;
    return {
      command: async () => ({playing: true, byteCursor: 0, renderFrame: 0}),
      async dispose() {
        if (id === 1) throw new Error('release exploded');
      },
    };
  });
  const device = new BrowserLoopingSoundDevice({}),
    format = {channels: 1, sampleRate: 22050, bitsPerSample: 16, byteLength: 32};
  device.createSoundBuffer(format);
  device.createSoundBuffer(format);
  await assert.rejects(device.dispose(), /release exploded/);
  // Both buffers were released and untracked despite the first rejection,
  // so disposing again is a clean no-op instead of replaying the failure.
  await device.dispose();
  await device.flush();
});

// ------------------------------------------------------------ speaker buffer

test('speaker buffer round-trips commands, renders, notifies and disposes idempotently', async () => {
  const names = ['AudioWorkletProcessor', 'AudioWorkletNode', 'registerProcessor', 'sampleRate'];
  const previous = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
  const processors = new Map(),
    ports = [];
  class WorkletProcessor {
    constructor() {
      const channel = new MessageChannel();
      ports.push(channel.port1, channel.port2);
      this.port = channel.port1;
      this.hostPort = channel.port2;
    }
  }
  class WorkletNode {
    constructor(context, name, options) {
      this.processor = new (processors.get(name))(options);
      this.port = this.processor.hostPort;
      this.channels = options.outputChannelCount[0];
      this.disconnects = 0;
      context.nodes.push(this);
    }
    connect() {}
    disconnect() {
      this.disconnects++;
    }
    render(frames) {
      const output = Array.from({length: this.channels}, () => new Float32Array(frames));
      this.processor.process([], [output]);
      return output.map((plane) => [...plane]);
    }
  }
  Object.assign(globalThis, {
    AudioWorkletProcessor: WorkletProcessor,
    AudioWorkletNode: WorkletNode,
    registerProcessor: (name, processor) => processors.set(name, processor),
    sampleRate: 48000,
  });
  const context = {
    nodes: [],
    sampleRate: 48000,
    audioWorklet: {addModule: (url) => import(url.href)},
  };
  context.destination = {context};
  try {
    const buffer = await BrowserSpeakerBuffer.create(context, {
      sampleRate: 48000,
      channels: 1,
      bits: 16,
      byteLength: 8,
    });
    const events = [];
    const unsubscribe = buffer.onNotification((event) => events.push(event));
    await buffer.command({
      kind: 'write',
      offset: 0,
      bytes: pcm16([1000, 2000, 3000, 4000]),
      initialized: new Uint8Array(8).fill(1),
    });
    await buffer.command({kind: 'notifications', offsets: [0xffffffff]});
    await buffer.command({kind: 'play', loop: false});
    const pcm = context.nodes[0].render(4);
    assert.deepEqual(
      pcm[0].map((v) => Math.round(v * 32768)),
      [1000, 2000, 3000, 4000],
    );
    await until(() => events.length === 1, 'stop sentinel delivered');
    assert.deepEqual(events[0], {index: 0, offset: 0xffffffff, renderFrame: 4});
    unsubscribe();
    await buffer.dispose();
    await buffer.dispose(); // idempotent: the node is disconnected exactly once
    assert.equal(context.nodes[0].disconnects, 1);
    await assert.rejects(buffer.command({kind: 'status'}), /disposed/);
  } finally {
    for (const port of ports) {
      try {
        port.close();
      } catch {
        // already closed by dispose
      }
    }
    names.forEach((name, index) => {
      if (previous[index]) Object.defineProperty(globalThis, name, previous[index]);
      else delete globalThis[name];
    });
  }
});

test('speaker buffer surfaces a processor render failure to later commands', async () => {
  const names = ['AudioWorkletProcessor', 'AudioWorkletNode', 'registerProcessor', 'sampleRate'];
  const previous = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
  const processors = new Map(),
    ports = [];
  class WorkletProcessor {
    constructor() {
      const channel = new MessageChannel();
      ports.push(channel.port1, channel.port2);
      this.port = channel.port1;
      this.hostPort = channel.port2;
    }
  }
  class WorkletNode {
    constructor(context, name, options) {
      this.processor = new (processors.get(name))(options);
      this.port = this.processor.hostPort;
      this.channels = options.outputChannelCount[0];
      context.nodes.push(this);
    }
    connect() {}
    disconnect() {}
    render(frames) {
      const output = Array.from({length: this.channels}, () => new Float32Array(frames));
      this.processor.process([], [output]);
      return output;
    }
  }
  Object.assign(globalThis, {
    AudioWorkletProcessor: WorkletProcessor,
    AudioWorkletNode: WorkletNode,
    registerProcessor: (name, processor) => processors.set(name, processor),
    sampleRate: 48000,
  });
  const context = {
    nodes: [],
    sampleRate: 48000,
    // The query suffix re-evaluates the worklet module in this test's own
    // registry; Node caches the plain URL from the previous speaker test.
    audioWorklet: {addModule: (url) => import(`${url.href}?failure-phase`)},
  };
  context.destination = {context};
  try {
    const buffer = await BrowserSpeakerBuffer.create(context, {
      sampleRate: 24000,
      channels: 1,
      bits: 16,
      byteLength: 8,
    });
    const bytes = pcm16([1000, 2000]);
    await buffer.command({
      kind: 'write',
      offset: 0,
      bytes,
      initialized: Uint8Array.of(1, 1, 1, 1),
    });
    await buffer.command({kind: 'play', loop: false});
    context.nodes[0].render(4); // consumes unwritten frames: processor fails
    await assert.rejects(buffer.command({kind: 'status'}), /unwritten/);
  } finally {
    for (const port of ports) {
      try {
        port.close();
      } catch {
        // already closed
      }
    }
    names.forEach((name, index) => {
      if (previous[index]) Object.defineProperty(globalThis, name, previous[index]);
      else delete globalThis[name];
    });
  }
});
