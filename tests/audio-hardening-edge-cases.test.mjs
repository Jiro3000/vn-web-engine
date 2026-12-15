// Deterministic boundary, fuzz and lifecycle tests for the five shared audio
// modules: vorbis-codec, opus-pcm16, mutable-pcm-core, transport and
// scheduled-pcm-range. No browser, wall clock or assets are used.

import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {
  decodeVorbisFile,
  decodeVorbisChunks,
  VorbisChunkDecoder,
  VorbisDecodeError,
} from '../dist/audio/vorbis-codec.js';
import {
  OPUS_SAMPLE_RATE,
  openOpusPcm16,
  opusPacketSamples,
  readOggOpus,
} from '../dist/audio/opus-pcm16.js';
import {PcmBufferRenderCore} from '../dist/audio/mutable-pcm-core.js';
import {BrowserAudioTransport} from '../dist/audio/transport.js';
import {ScheduledPcmRange} from '../dist/audio/scheduled-pcm-range.js';
import {readOggPage} from '../dist/formats/ogg/page.js';
import {oggPageChecksum} from '../dist/formats/ogg/checksum.js';

const encoded = new Uint8Array(
  await readFile(new URL('./fixtures/audio/vorbis-boundaries.ogg', import.meta.url)),
);

const tick = () => new Promise((resolve) => setImmediate(resolve));
async function settle(turns = 4) {
  for (let i = 0; i < turns; i++) await tick();
}

function installGlobals(patch) {
  const saved = new Map(Object.keys(patch).map((name) => [name, globalThis[name]]));
  for (const [name, value] of Object.entries(patch)) globalThis[name] = value;
  return () => {
    for (const [name, value] of saved) globalThis[name] = value;
  };
}

async function captureUnhandled(run) {
  const seen = [];
  const listener = (reason) => seen.push(reason);
  process.on('unhandledRejection', listener);
  try {
    await run();
    await settle(6);
  } finally {
    process.off('unhandledRejection', listener);
  }
  return seen;
}

function fixCrc(page) {
  new DataView(page.buffer).setUint32(22, oggPageChecksum(page), true);
  return page;
}

function concatBytes(parts) {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function pageSpans(bytes) {
  const spans = [];
  let offset = 0;
  while (offset < bytes.length) {
    const page = readOggPage(bytes, offset);
    assert.ok(page, `fixture page at ${offset}`);
    spans.push({start: offset, end: offset + page.bytes.length, page});
    offset += page.bytes.length;
  }
  return spans;
}

function oggPage({flags = 0, granule = -1n, serial = 7, sequence = 0, lacing, body}) {
  const out = new Uint8Array(27 + lacing.length + body.length);
  const view = new DataView(out.buffer);
  out.set([0x4f, 0x67, 0x67, 0x53], 0);
  out[5] = flags;
  view.setBigInt64(6, BigInt(granule), true);
  view.setUint32(14, serial >>> 0, true);
  view.setUint32(18, sequence >>> 0, true);
  out[26] = lacing.length;
  out.set(lacing, 27);
  out.set(body, 27 + lacing.length);
  return fixCrc(out);
}

function packetPage(flags, granule, packets, sequence, serial = 7) {
  const lacing = [];
  for (const packet of packets) {
    let length = packet.length;
    for (; length >= 255; length -= 255) lacing.push(255);
    lacing.push(length);
  }
  return oggPage({flags, granule, serial, sequence, lacing, body: concatBytes(packets)});
}

function opusHead({
  channels = 2,
  preSkip = 312,
  inputRate = 48000,
  version = 1,
  gain = 0,
  mapping = 0,
} = {}) {
  const head = new Uint8Array(19);
  head.set([...'OpusHead'].map((c) => c.charCodeAt(0)));
  head[8] = version;
  head[9] = channels;
  head[10] = preSkip & 255;
  head[11] = (preSkip >> 8) & 255;
  new DataView(head.buffer).setUint32(12, inputRate >>> 0, true);
  head[16] = gain & 255;
  head[17] = (gain >> 8) & 255;
  head[18] = mapping;
  return head;
}
function opusTags() {
  const tags = new Uint8Array(16);
  tags.set([...'OpusTags'].map((c) => c.charCodeAt(0)));
  return tags;
}
const opusAudioPacket = () => Uint8Array.of(0xf8, 0);
function opusFile({headOptions, serial = 7} = {}) {
  return concatBytes([
    packetPage(2, 0, [opusHead(headOptions)], 0, serial),
    packetPage(0, 0, [opusTags()], 1, serial),
    packetPage(0, 2880, [opusAudioPacket(), opusAudioPacket(), opusAudioPacket()], 2, serial),
    packetPage(4, 4700, [opusAudioPacket(), opusAudioPacket()], 3, serial),
  ]);
}

function monoOpusFile(audioPackets = 1, headOverrides = {}) {
  return concatBytes([
    packetPage(2, 0, [opusHead({channels: 1, preSkip: 0, ...headOverrides})], 0),
    packetPage(0, 0, [opusTags()], 1),
    packetPage(4, 960 * audioPackets, Array.from({length: audioPackets}, opusAudioPacket), 2),
  ]);
}

let wholeDecodeImpl = async () => {
  throw Error('whole-file fallback must not run');
};
class DelegatingOfflineAudioContext {
  async decodeAudioData() {
    return wholeDecodeImpl();
  }
}
const EncodedChunk = class {
  constructor(init) {
    Object.assign(this, init);
  }
};

// ------------------------------------------------------------------ Vorbis

test('Vorbis API rejects malformed input, non-bytes and post-free finish deterministically', async () => {
  for (const input of [null, undefined, 'bytes', [1, 2, 3], new Uint16Array(4)])
    await assert.rejects(
      decodeVorbisFile(input),
      (error) => error instanceof VorbisDecodeError && /Invalid Vorbis input/.test(error.message),
    );
  await assert.rejects(
    decodeVorbisFile(encoded, null),
    (error) => error instanceof VorbisDecodeError && /options/.test(error.message),
  );
  await assert.rejects(
    decodeVorbisFile(new Uint8Array(0)),
    (error) => error instanceof VorbisDecodeError,
  );
  await assert.rejects(
    decodeVorbisChunks(null, 0, 0, {onChunk() {}}),
    (error) => error instanceof VorbisDecodeError,
  );

  const decoder = new VorbisChunkDecoder(0, 0, {onChunk() {}});
  decoder.free();
  decoder.free();
  assert.throws(() => decoder.finish(), /was freed/);

  const finished = new VorbisChunkDecoder(0, 0, {onChunk() {}});
  await finished.push(encoded, true);
  const first = finished.finish();
  const second = finished.finish();
  assert.deepEqual(second, first);
  finished.free();
  assert.throws(() => finished.finish(), /was freed/);
});

test('VorbisChunkDecoder serializes concurrent pushes without priming twice', async () => {
  const baseline = await decodeVorbisFile(encoded);
  const spans = pageSpans(encoded);
  assert.ok(spans.length >= 3);
  const headersEnd = spans[spans.length - 2].end;
  const opens = [];
  const chunks = [];
  const decoder = new VorbisChunkDecoder(0, 0, {
    onOpen: (open) => opens.push(open),
    onChunk: (planes, frames) => chunks.push({planes, frames}),
  });
  try {
    // The second push starts while the first awaits decoder priming.
    const first = decoder.push(encoded.subarray(0, headersEnd));
    const second = decoder.push(encoded.subarray(headersEnd), true);
    await Promise.all([first, second]);
    const summary = decoder.finish();
    assert.equal(opens.length, 1);
    assert.equal(decoder.finalGranule, 4109);
    assert.equal(summary.frames, baseline.frames);
    const joined = new Float32Array(summary.samplesDecoded);
    let at = 0;
    for (const chunk of chunks) {
      joined.set(chunk.planes[0], at);
      at += chunk.frames;
    }
    assert.equal(at, summary.samplesDecoded);
    assert.deepEqual(joined.subarray(0, summary.frames), baseline.planes[0]);
  } finally {
    decoder.free();
  }
});

test('Vorbis fuzz and Opus helpers never throw non-Vorbis errors or hang', async () => {
  let seed = 0x12345678;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  for (let round = 0; round < 60; round++) {
    const kind = round % 4;
    let candidate;
    if (kind === 0) {
      candidate = encoded.slice(0, Math.floor(rnd() * encoded.length));
    } else if (kind === 1) {
      candidate = encoded.slice();
      const flips = 1 + Math.floor(rnd() * 4);
      for (let i = 0; i < flips; i++)
        candidate[Math.floor(rnd() * candidate.length)] ^= 1 << Math.floor(rnd() * 8);
    } else if (kind === 2) {
      candidate = new Uint8Array(Math.floor(rnd() * 80));
      for (let i = 0; i < candidate.length; i++) candidate[i] = Math.floor(rnd() * 256);
    } else {
      candidate = concatBytes([encoded, Uint8Array.of(Math.floor(rnd() * 256))]);
    }
    try {
      const pcm = await decodeVorbisFile(candidate);
      assert.ok(pcm.frames >= 0);
    } catch (error) {
      assert.ok(
        error instanceof VorbisDecodeError,
        `expected VorbisDecodeError, got ${error?.constructor?.name}: ${error?.message}`,
      );
    }
    const info = readOggOpus(candidate);
    if (info) assert.ok(Number.isSafeInteger(info.frames));
    const randomPacket = Uint8Array.from({length: Math.floor(rnd() * 16)}, () =>
      Math.floor(rnd() * 256),
    );
    const samples = opusPacketSamples(randomPacket);
    assert.ok(Number.isInteger(samples) && samples >= 0 && samples <= 5760);
  }
  for (const invalid of [null, undefined, 'x', [], new Uint16Array(2)])
    assert.equal(opusPacketSamples(invalid), 0);
});

// -------------------------------------------------------------------- Opus

test('Opus clip info keeps the documented silent no-decoder path', async () => {
  const restore = installGlobals({AudioDecoder: undefined, OfflineAudioContext: undefined});
  try {
    const file = opusFile();
    const info = readOggOpus(file);
    const silent = openOpusPcm16(file, info);
    assert.equal(silent.waitForFrames, undefined);
    assert.equal(silent.frames, info.frames);
    assert.ok(silent.bytes.every((byte) => byte === 0));
    for (const bad of [
      {...info, frames: Infinity},
      {...info, preSkip: NaN},
      {...info, channels: Infinity},
    ])
      assert.throws(() => openOpusPcm16(file, bad), /Invalid Opus PCM info/);
  } finally {
    restore();
  }
});

test('Opus overflow granules report -1 and invalid OpusHead versions fall back whole-file', async () => {
  const overflow = concatBytes([
    packetPage(2, 0, [opusHead({channels: 1, preSkip: 0})], 0),
    packetPage(0, 0, [opusTags()], 1),
    packetPage(0, 960, [opusAudioPacket()], 2),
    packetPage(4, 2n ** 53n, [opusAudioPacket()], 3),
  ]);
  assert.equal(readOggOpus(overflow).frames, -1);

  const invalidVersion = monoOpusFile(1, {version: 0x10});
  assert.equal(readOggOpus(invalidVersion), null);

  let wholeCalls = 0;
  let decoderConstructions = 0;
  class CountingDecoder extends EventTarget {
    constructor() {
      super();
      decoderConstructions++;
    }
    configure() {}
    decode() {}
    flush() {
      return Promise.resolve();
    }
    close() {}
  }
  wholeDecodeImpl = async () => {
    wholeCalls++;
    return {
      numberOfChannels: 1,
      length: 3,
      getChannelData: () => Float32Array.of(0.5, -0.5, 0),
    };
  };
  const restore = installGlobals({
    EncodedAudioChunk: EncodedChunk,
    AudioDecoder: CountingDecoder,
    OfflineAudioContext: DelegatingOfflineAudioContext,
  });
  try {
    const pcm = openOpusPcm16(invalidVersion, {
      links: 1,
      channels: 1,
      preSkip: 0,
      frames: 3,
    });
    assert.equal(await pcm.waitForFrames(3), true);
    assert.equal(wholeCalls, 1);
    assert.equal(decoderConstructions, 0);
    assert.deepEqual([...new Int16Array(pcm.bytes.buffer)], [16384, -16384, 0]);
    pcm.close();
  } finally {
    restore();
  }
});

test('Opus decoder constructor failure falls back without unhandled rejection or hung waiters', async () => {
  let wholeCalls = 0;
  class ThrowingDecoder {
    constructor() {
      throw Error('constructor exploded');
    }
  }
  wholeDecodeImpl = async () => {
    wholeCalls++;
    return {
      numberOfChannels: 1,
      length: 2,
      getChannelData: () => Float32Array.of(0.5, -0.5),
    };
  };
  const restore = installGlobals({
    EncodedAudioChunk: EncodedChunk,
    AudioDecoder: ThrowingDecoder,
    OfflineAudioContext: DelegatingOfflineAudioContext,
  });
  try {
    const unhandled = await captureUnhandled(async () => {
      const pcm = openOpusPcm16(monoOpusFile(1), {
        links: 1,
        channels: 1,
        preSkip: 0,
        frames: 3,
      });
      assert.equal(await pcm.waitForFrames(3), true);
      assert.deepEqual([...new Int16Array(pcm.bytes.buffer)], [16384, -16384, 0]);
      pcm.close();
      pcm.close();
    });
    assert.equal(wholeCalls, 1);
    assert.deepEqual(unhandled, []);
  } finally {
    restore();
  }
});

test('Opus close aborts a stalled decoder, closes it, and removes its dequeue listener once', async () => {
  class TrackingStalledDecoder extends EventTarget {
    static last;
    decodeQueueSize = 0;
    state = 'unconfigured';
    closed = 0;
    removed = 0;
    listeners = new Set();
    constructor(options) {
      super();
      this.options = options;
      TrackingStalledDecoder.last = this;
    }
    addEventListener(type, listener, options) {
      this.listeners.add(`${type}:${listener}`);
      super.addEventListener(type, listener, options);
    }
    removeEventListener(type, listener, options) {
      this.removed++;
      this.listeners.delete(`${type}:${listener}`);
      super.removeEventListener(type, listener, options);
    }
    configure() {
      this.state = 'configured';
    }
    decode() {
      this.decodeQueueSize++;
    }
    flush() {
      return new Promise(() => {});
    }
    close() {
      this.state = 'closed';
      this.closed++;
    }
  }
  const restore = installGlobals({
    EncodedAudioChunk: EncodedChunk,
    AudioDecoder: TrackingStalledDecoder,
    OfflineAudioContext: DelegatingOfflineAudioContext,
  });
  try {
    const unhandled = await captureUnhandled(async () => {
      const pcm = openOpusPcm16(monoOpusFile(1), {
        links: 1,
        channels: 1,
        preSkip: 0,
        frames: 960,
      });
      await settle(2);
      const waiting = pcm.waitForFrames(960);
      assert.ok(waiting instanceof Promise);
      pcm.close();
      assert.equal(await waiting, false);
      await settle(3);
      pcm.close();
      await settle(2);
      const decoder = TrackingStalledDecoder.last;
      assert.equal(decoder.closed, 1);
      assert.equal(decoder.state, 'closed');
      assert.equal(decoder.removed, 1);
      assert.equal(decoder.listeners.size, 0);
    });
    assert.deepEqual(unhandled, []);
  } finally {
    restore();
  }
});

test('Opus streaming failure clears stale PCM before whole-file fallback', async () => {
  let wholeCalls = 0;
  class PartialFailureDecoder extends EventTarget {
    decodeQueueSize = 0;
    state = 'unconfigured';
    calls = 0;
    constructor(options) {
      super();
      this.options = options;
    }
    configure() {
      this.state = 'configured';
    }
    decode() {
      this.calls++;
      if (this.calls === 1) {
        this.options.output({
          numberOfFrames: 2,
          numberOfChannels: 1,
          sampleRate: OPUS_SAMPLE_RATE,
          copyTo: (plane) => plane.fill(1),
          close() {},
        });
      } else {
        this.options.error(Error('decode failed'));
      }
    }
    flush() {
      return Promise.resolve();
    }
    close() {
      this.state = 'closed';
    }
  }
  wholeDecodeImpl = async () => {
    wholeCalls++;
    return {
      numberOfChannels: 1,
      length: 1,
      getChannelData: () => Float32Array.of(0.5),
    };
  };
  const restore = installGlobals({
    EncodedAudioChunk: EncodedChunk,
    AudioDecoder: PartialFailureDecoder,
    OfflineAudioContext: DelegatingOfflineAudioContext,
  });
  try {
    const unhandled = await captureUnhandled(async () => {
      const pcm = openOpusPcm16(monoOpusFile(2), {
        links: 1,
        channels: 1,
        preSkip: 0,
        frames: 3,
      });
      assert.equal(await pcm.waitForFrames(3), true);
      assert.equal(wholeCalls, 1);
      // The streamed prefix was discarded; frame 1 is not stale stream data.
      assert.deepEqual([...new Int16Array(pcm.bytes.buffer)], [16384, 0, 0]);
      pcm.close();
    });
    assert.deepEqual(unhandled, []);
  } finally {
    restore();
  }
});

// ----------------------------------------------------------- mutable PCM core

test('mutable PCM core rejects malformed commands and render planes without corrupting state', () => {
  const c = new PcmBufferRenderCore(
    {sampleRate: 48000, channels: 1, bits: 16, byteLength: 16},
    48000,
  );
  assert.throws(() => c.command(null), /Invalid Browser PCM audio command/);
  assert.throws(() => c.command({kind: 'unknown'}), /Unsupported Browser PCM/);
  assert.throws(() => c.command({kind: 'play'}), /loop mode/);
  assert.throws(() => c.command({kind: 'play', loop: 1}), /loop mode/);
  assert.throws(
    () =>
      c.command({
        kind: 'write',
        offset: 0,
        bytes: [0, 0],
        initialized: new Uint8Array(2),
      }),
    /ring storage/,
  );
  assert.throws(
    () =>
      c.command({
        kind: 'write',
        offset: 0,
        bytes: new Uint8Array(2),
        initialized: [1, 1],
      }),
    /ring storage/,
  );
  assert.throws(() => c.command({kind: 'notifications', offsets: null}), /array/);
  assert.throws(() => c.command({kind: 'notifications', offsets: [NaN]}), /outside buffer/);
  assert.throws(() => c.render(null), /layout mismatch/);
  assert.throws(() => c.render([new Float64Array(2), new Float32Array(2)]), /layout mismatch/);
  assert.throws(() => c.render([new Float32Array(2), null]), /layout mismatch/);
  assert.deepEqual(c.status(), {playing: false, byteCursor: 0, renderFrame: 0});

  // Invalid commands did not disturb a valid write/render path.
  c.command({
    kind: 'write',
    offset: 0,
    bytes: Uint8Array.of(0x00, 0x40, 0, 0),
    initialized: Uint8Array.of(1, 1, 1, 1),
  });
  c.command({kind: 'play', loop: false});
  const output = [new Float32Array(2), new Float32Array(2)];
  c.render(output);
  assert.equal(Math.round(output[0][0] * 32768), 16384);
  assert.equal(c.status().renderFrame, 2);
});

// ----------------------------------------------------------------- transport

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
        connect() {},
        disconnect() {},
      };
      ctx.gains.push(gain);
      return gain;
    },
    createChannelSplitter(channels) {
      const node = {
        channels,
        connect() {},
        disconnect() {},
      };
      ctx.splitters.push(node);
      return node;
    },
    createChannelMerger(channels) {
      const node = {
        channels,
        connect() {},
        disconnect() {},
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
        throwOnStop: false,
        throwOnDisconnect: false,
        connect() {},
        disconnect() {
          this.disconnects++;
          if (this.throwOnDisconnect) throw Error('disconnect failed');
        },
        stop() {
          this.stops++;
          if (this.throwOnStop) throw Error('stop failed');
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

test('transport validates loop flag, decoded clips, loop edges and pause state', async () => {
  let decodeCalls = 0;
  let clip = transportClip();
  const transport = new BrowserAudioTransport(async () => {
    decodeCalls++;
    return clip;
  }, transportContext());
  try {
    await assert.rejects(transport.prepare(0, 0, 'yes'), /loop mode/);
    await assert.rejects(transport.prepare(0, 0, 1), /loop mode/);
    assert.equal(decodeCalls, 0);

    for (const bad of [
      null,
      {...transportClip(), channels: null},
      {...transportClip(), channels: [new Float64Array(1000)]},
      {...transportClip({loop: {start: NaN, end: 100}})},
      {...transportClip({loop: {start: 0, end: Infinity}})},
      {...transportClip({loop: {start: 0.5, end: 100}})},
      {...transportClip({loop: {start: 100, end: 100}})},
      {...transportClip({loop: {start: 0, end: 1001}})},
    ]) {
      clip = bad;
      await assert.rejects(transport.prepare(0, 0, true), /Invalid/);
    }

    clip = transportClip();
    const voice = await transport.prepare(0, 0, false);
    for (const bad of [undefined, null, 0, 1, 'false'])
      assert.throws(() => voice.pause(bad), /Invalid audio pause state/);
    assert.equal(voice.position(), 0);
    voice.pause(false);
    assert.equal(voice.position(), 0);
    voice.dispose();
  } finally {
    transport.dispose();
  }
});

test('transport survives throwing source nodes and context close failures without leaks', async () => {
  const ctx = transportContext();
  const transport = new BrowserAudioTransport(async () => transportClip(), ctx);
  const voice = await transport.prepare(0, 0, false);
  voice.pause(false);
  const node = ctx.nodes[0];
  ctx.currentTime = 0.05;
  node.throwOnStop = true;
  node.throwOnDisconnect = true;
  assert.doesNotThrow(() => voice.pause(true));
  assert.equal(voice.position(), 5);
  node.throwOnStop = false;
  node.throwOnDisconnect = false;

  voice.pause(false);
  const second = ctx.nodes[1];
  second.throwOnDisconnect = true;
  assert.doesNotThrow(() => second.onended());
  assert.equal(voice.ended(), true);
  assert.equal(voice.position(), 1000);

  // A throwing gain disconnect must not stop the rest of dispose, and a
  // rejecting close must not become an unhandled rejection.
  ctx.gains[0].disconnect = () => {
    throw Error('gain disconnect failed');
  };
  ctx.close = async () => {
    ctx.closeCount++;
    throw Error('close rejected');
  };
  const unhandled = await captureUnhandled(async () => {
    assert.doesNotThrow(() => transport.dispose());
    transport.dispose();
    await settle(2);
    assert.doesNotThrow(() => voice.dispose());
  });
  assert.equal(ctx.closeCount, 1);
  assert.deepEqual(unhandled, []);

  const syncCtx = transportContext();
  syncCtx.close = () => {
    syncCtx.closeCount++;
    throw Error('close threw synchronously');
  };
  const syncTransport = new BrowserAudioTransport(async () => transportClip(), syncCtx);
  assert.doesNotThrow(() => syncTransport.dispose());
  assert.equal(syncCtx.closeCount, 1);
});

// ------------------------------------------------------- scheduled PCM range

function scheduledContext({stopThrows = false, disconnectThrows = false} = {}) {
  return {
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
      this.buffers.push(buffer);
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
          if (disconnectThrows) throw Error('disconnect failed');
        },
        start(...args) {
          this.starts.push(args);
        },
        stop(when) {
          this.stops.push(when);
          if (stopThrows) throw Error('stop failed');
        },
      };
      this.nodes.push(node);
      return node;
    },
  };
}

function rampSource({channels = 1, rate = 10, frames = 1000} = {}) {
  return {
    channels,
    rate,
    frames,
    async read(frame, count) {
      const pcm = new Int16Array(count * channels);
      for (let i = 0; i < count; i++)
        for (let channel = 0; channel < channels; channel++)
          pcm[i * channels + channel] = (frame + i) * 10 + channel;
      return pcm;
    },
  };
}

async function until(condition, message = 'condition not reached') {
  for (let i = 0; i < 300 && !condition(); i++) await tick();
  assert.ok(condition(), message);
}

test('scheduled range rejects invalid range, source, callback and stop-time parameters', () => {
  const make = (overrides = {}) => {
    const options = {
      ctx: scheduledContext(),
      source: rampSource(),
      gain: {},
      startsAt: 0,
      startFrame: 0,
      endFrame: 1000,
      loopFrame: 10,
      firstBuffer: () => {},
      failed: () => {},
      ...overrides,
    };
    return () =>
      new ScheduledPcmRange(
        options.ctx,
        options.source,
        options.gain,
        options.startsAt,
        options.startFrame,
        options.endFrame,
        options.loopFrame,
        options.firstBuffer,
        options.failed,
      );
  };
  const invalidCases = [
    {ctx: null},
    {source: null},
    {source: {channels: 1, rate: 10, frames: 1000}},
    {source: rampSource({channels: 0, frames: 1000})},
    {source: rampSource({channels: -1, frames: 1000})},
    {source: rampSource({channels: 1.5, frames: 1000})},
    {source: rampSource({channels: 33, frames: 1000})},
    {source: rampSource({rate: 0, frames: 1000})},
    {source: rampSource({rate: -10, frames: 1000})},
    {source: rampSource({rate: NaN, frames: 1000})},
    {source: rampSource({rate: Infinity, frames: 1000})},
    {source: rampSource({frames: 0})},
    {source: rampSource({frames: 1000.5})},
    {source: rampSource({frames: Infinity})},
    {startsAt: NaN},
    {startsAt: Infinity},
    {startsAt: -1},
    {gain: null},
    {firstBuffer: null},
    {failed: null},
    {startFrame: -1},
    {startFrame: 1.5},
    {startFrame: NaN},
    {startFrame: Infinity},
    {startFrame: 1000},
    {startFrame: 1001},
    {endFrame: 0},
    {endFrame: 1001},
    {endFrame: Infinity},
    {endFrame: 1000.5},
    {loopFrame: NaN},
    {loopFrame: Infinity},
    {loopFrame: -1},
    {loopFrame: 1.5},
    {loopFrame: 1000},
    {loopFrame: 1001},
  ];
  for (const overrides of invalidCases)
    assert.throws(
      make(overrides),
      (error) => error instanceof RangeError && /Invalid PCM range parameters/.test(error.message),
      JSON.stringify(overrides, (_key, value) =>
        typeof value === 'number' && !Number.isFinite(value) ? String(value) : value,
      ),
    );

  const ctx = scheduledContext();
  const range = new ScheduledPcmRange(
    ctx,
    rampSource(),
    {},
    0,
    0,
    1000,
    10,
    () => {},
    () => {},
  );
  for (const when of [NaN, Infinity, -Infinity, -0.5, -1])
    assert.throws(() => range.stop(when), /Invalid PCM range stop time/);
  range.disconnect();
});

test('scheduled range survives throwing callbacks, nodes, and invalid context time', async () => {
  // A throwing error callback still ends the range and leaves no rejection.
  {
    const ctx = scheduledContext();
    let failedCalls = 0;
    let ended = 0;
    const range = new ScheduledPcmRange(
      ctx,
      {
        channels: 1,
        rate: 10,
        frames: 100,
        read: async () => {
          throw Error('read failed');
        },
      },
      {},
      0,
      0,
      100,
      undefined,
      () => {},
      () => {
        failedCalls++;
        throw Error('failed callback threw');
      },
    );
    range.addEventListener('ended', () => ended++);
    const unhandled = await captureUnhandled(async () => {
      range.start();
      await until(() => ended === 1, 'range ended despite failing callback');
      assert.equal(failedCalls, 1);
      assert.equal(ended, 1);
      assert.equal(ctx.nodes.length, 0);
    });
    assert.deepEqual(unhandled, []);
  }

  // A throwing firstBuffer callback fails the range through the normal path.
  {
    const ctx = scheduledContext();
    let failed = null;
    let ended = 0;
    const range = new ScheduledPcmRange(
      ctx,
      rampSource({frames: 100}),
      {},
      0,
      0,
      100,
      undefined,
      () => {
        throw Error('first buffer failed');
      },
      (error) => {
        failed = error;
      },
    );
    range.addEventListener('ended', () => ended++);
    range.start();
    await until(() => ended === 1, 'firstBuffer failure ended range');
    assert.match(failed.message, /first buffer failed/);
    assert.ok(ctx.nodes.every((node) => node.disconnects >= 1));
  }

  // Throwing node stop/disconnect calls during stop/ended cleanup do not escape.
  {
    const ctx = scheduledContext({stopThrows: true, disconnectThrows: true});
    let ended = 0;
    const range = new ScheduledPcmRange(
      ctx,
      rampSource({frames: 1000}),
      {},
      0,
      0,
      1000,
      0,
      () => {},
      () => {},
    );
    range.addEventListener('ended', () => ended++);
    range.start();
    await until(() => ctx.nodes.length > 0, 'chunk scheduled');
    assert.doesNotThrow(() => range.stop(0));
    assert.equal(ended, 1);
    assert.ok(ctx.nodes.every((node) => node.disconnects >= 1));
  }
  {
    const ctx = scheduledContext({disconnectThrows: true});
    let ended = 0;
    const range = new ScheduledPcmRange(
      ctx,
      rampSource({frames: 20}),
      {},
      0,
      0,
      20,
      undefined,
      () => {},
      () => {},
    );
    range.addEventListener('ended', () => ended++);
    range.start();
    await until(() => ctx.nodes.length === 2, 'non-looping chunks scheduled');
    for (const node of ctx.nodes) assert.doesNotThrow(() => node.onended());
    assert.equal(ended, 1);
    range.disconnect();
    assert.equal(ended, 1);
  }

  // A non-finite AudioContext time fails the stream instead of spinning.
  {
    const ctx = scheduledContext();
    ctx.currentTime = NaN;
    let failed = null;
    let ended = 0;
    const range = new ScheduledPcmRange(
      ctx,
      rampSource({frames: 100}),
      {},
      0,
      0,
      100,
      0,
      () => {},
      (error) => {
        failed = error;
      },
    );
    range.addEventListener('ended', () => ended++);
    const unhandled = await captureUnhandled(async () => {
      range.start();
      await until(() => ended === 1, 'invalid context time ended range');
      assert.match(failed.message, /Invalid audio context time/);
      assert.equal(ctx.nodes.length, 0);
    });
    assert.deepEqual(unhandled, []);
  }
});

test('scheduled range disconnect before start is final and idempotent', async () => {
  const ctx = scheduledContext();
  let ended = 0;
  const range = new ScheduledPcmRange(
    ctx,
    rampSource({frames: 100}),
    {},
    0,
    0,
    100,
    0,
    () => {},
    () => {},
  );
  range.addEventListener('ended', () => ended++);
  range.disconnect();
  range.disconnect();
  assert.equal(ended, 1);
  range.start();
  range.start();
  await settle(4);
  assert.equal(ctx.nodes.length, 0);
  assert.equal(ended, 1);
});
