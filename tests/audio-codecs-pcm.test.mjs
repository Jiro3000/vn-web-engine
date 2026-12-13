// Vorbis / Opus / integer-PCM decoder guards and Siglus container handoffs.
//
// Native anchors (SiglusEngine.exe, SHA-256
// 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28): the libogg
// packet path at 0x6f8f30 rejects a nonzero stream-version byte (0x6f915d:
// `cmp byte [esp+0xf],0; ja fail`) and a serial mismatch (0x6f9151), which is
// the behaviour `firstPageBytes` and `VorbisPacketReader` mirror. The PCM16
// quantisation is libvorbisfile `ov_read`'s (float*32768, round half to even,
// clamp); Opus lengths follow opusfile's packetwise `op_find_initial_pcm_offset`
// / `op_pcm_total` arithmetic and RFC 6716 packet-duration rules. No timing
// assertion here reads a wall clock.

import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {
  decodeVorbisFile,
  decodeVorbisChunks,
  VorbisChunkDecoder,
  VorbisDecodeError,
} from '../dist/audio/vorbis-codec.js';
import {interleavePcm16, vorbisPcm16, openVorbisPcm16} from '../dist/audio/vorbis-pcm16.js';
import {
  OPUS_SAMPLE_RATE,
  openOpusPcm16,
  opusPacketSamples,
  readOggOpus,
} from '../dist/audio/opus-pcm16.js';
import {integerPcmClip} from '../dist/audio/integer-pcm-codec.js';
import {
  prefetchOggPcm16,
  takePrefetchedOpusPcm16,
  takePrefetchedVorbisPcm16,
} from '../dist/audio/vorbis-prefetch.js';
import {SoundPlayer} from '../dist/audio/sound-player.js';
import {HcaStream} from '../dist/formats/cri/hca/stream.js';
import {readOggPage} from '../dist/formats/ogg/page.js';
import {oggPageChecksum} from '../dist/formats/ogg/checksum.js';
import {BlobSource} from '../dist/core/source.js';
import {decodeNwa, decodeOwp, ovkIndex, readOvk} from '../dist/formats/siglus/sound.js';
import {encodeWav} from '../dist/audio/pcm.js';
import {parseWave} from '../dist/formats/riff/wave.js';

const encoded = new Uint8Array(
  await readFile(new URL('./fixtures/audio/vorbis-boundaries.ogg', import.meta.url)),
);

const tick = () => new Promise((resolve) => setImmediate(resolve));
async function settle(turns = 4) {
  for (let i = 0; i < turns; i++) await tick();
}

function saveGlobals(names) {
  const saved = new Map(names.map((name) => [name, globalThis[name]]));
  return () => {
    for (const [name, value] of saved) globalThis[name] = value;
  };
}
function installGlobals(patch) {
  const restore = saveGlobals(Object.keys(patch));
  for (const [name, value] of Object.entries(patch)) globalThis[name] = value;
  return restore;
}

function fixCrc(page) {
  new DataView(page.buffer).setUint32(22, oggPageChecksum(page), true);
  return page;
}

/** Page boundaries of a complete Ogg byte string. */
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

function concatBytes(parts) {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Replace one page with a mutated, CRC-repaired copy. */
function mutatedPage(bytes, index, mutate) {
  const spans = pageSpans(bytes);
  const span = spans[index];
  const copy = Uint8Array.from(span.page.bytes);
  mutate(copy, span.page);
  fixCrc(copy);
  return concatBytes([bytes.subarray(0, span.start), copy, bytes.subarray(span.end)]);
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
  for (const p of packets) {
    let n = p.length;
    for (; n >= 255; n -= 255) lacing.push(255);
    lacing.push(n);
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
/** CELT fullband 20 ms packet: 960 samples at 48 kHz. */
const opusAudioPacket = () => Uint8Array.of(0xf8, 0);

function opusFile({headOptions, serial = 7} = {}) {
  return concatBytes([
    packetPage(2, 0, [opusHead(headOptions)], 0, serial),
    packetPage(0, 0, [opusTags()], 1, serial),
    packetPage(0, 2880, [opusAudioPacket(), opusAudioPacket(), opusAudioPacket()], 2, serial),
    packetPage(4, 4700, [opusAudioPacket(), opusAudioPacket()], 3, serial),
  ]);
}

// ---------------------------------------------------------------- PCM16

test('interleavePcm16 quantises round-half-to-even, saturates, and interleaves channels', () => {
  const ties = [0.5, 1.5, 2.5, 3.5, 4.5, -0.5, -1.5, -2.5, -3.5].map((v) => v / 32768);
  const bytes = new Uint8Array(ties.length * 2);
  interleavePcm16(bytes, 0, [Float32Array.from(ties)], ties.length);
  assert.deepEqual([...new Int16Array(bytes.buffer)], [0, 2, 2, 4, 4, 0, -2, -2, -4]);

  const extremes = new Uint8Array(7 * 2);
  interleavePcm16(
    extremes,
    0,
    [Float32Array.of(1, 2, -1, -2, 32767 / 32768, Infinity, -Infinity)],
    7,
  );
  assert.deepEqual(
    [...new Int16Array(extremes.buffer)],
    [32767, 32767, -32768, -32768, 32767, 32767, -32768],
  );

  const nanBytes = new Uint8Array(2);
  interleavePcm16(nanBytes, 0, [Float32Array.of(NaN)], 1);
  assert.deepEqual([...new Int16Array(nanBytes.buffer)], [0]);

  // Stereo order is L R L R, a longer plane contributes only its prefix, and
  // a nonzero `at` inside the container is honoured.
  const stereo = new Uint8Array(4 + 3 * 2 * 2);
  interleavePcm16(
    stereo,
    4,
    [Float32Array.of(0.5, -0.5, 0.25, 0.75), Float32Array.of(-1, 1, 0, 0.5)],
    3,
  );
  assert.deepEqual([...stereo.subarray(0, 4)], [0, 0, 0, 0]);
  assert.deepEqual(
    [...new Int16Array(stereo.buffer, 4, 6)],
    [16384, -32768, -16384, 32767, 8192, 0],
  );

  const empty = new Uint8Array(0);
  interleavePcm16(empty, 0, [new Float32Array(0)], 0);
  assert.equal(empty.length, 0);
});

test('interleavePcm16 rejects corrupt ranges and planes instead of writing outside the span', () => {
  assert.throws(
    () => interleavePcm16(new Uint8Array(8), 0, [Float32Array.of(0.5)], 2),
    /Invalid PCM16 interleave planes/,
  );
  assert.throws(() => interleavePcm16(new Uint8Array(0), 0, [], 0), /Invalid PCM16/);
  assert.throws(
    () => interleavePcm16(new Uint8Array(8), 0, [Float32Array.of(0, 0)], 1.5),
    /Invalid PCM16/,
  );
  assert.throws(
    () => interleavePcm16(new Uint8Array(8), 0, [Float32Array.of(0)], -1),
    /Invalid PCM16/,
  );
  assert.throws(
    () => interleavePcm16(new Uint8Array(8), 7, [Float32Array.of(0)], 1),
    /Invalid PCM16 interleave range/,
  );
  assert.throws(
    () => interleavePcm16(new Uint8Array(8), 0, [Float32Array.of(0)], 5),
    /Invalid PCM16/,
  );
  assert.throws(
    () => interleavePcm16(new Uint8Array(8), 0, [Uint8Array.of(0)], 1),
    /Invalid PCM16/,
  );
  assert.throws(() => interleavePcm16([0, 0], 0, [Float32Array.of(0)], 1), /Invalid PCM16/);

  // A negative offset must not write before a subarray's own start.
  const backing = new Uint8Array(20);
  const span = backing.subarray(10);
  assert.throws(() => interleavePcm16(span, -4, [Float32Array.of(0.5)], 1), /Invalid PCM16/);
  assert.deepEqual([...backing], new Array(20).fill(0));

  // An odd container offset still works (explicit little-endian writes).
  const oddBacking = new Uint8Array(20);
  const oddSpan = oddBacking.subarray(1);
  interleavePcm16(oddSpan, 0, [Float32Array.of(0.5, -0.5)], 2);
  const view = new DataView(oddBacking.buffer);
  assert.equal(view.getInt16(1, true), 16384);
  assert.equal(view.getInt16(3, true), -16384);
  assert.equal(oddBacking[0], 0);
});

test('vorbisPcm16 validates planes, frames and sample rate; empty PCM stays empty', () => {
  const pcm = vorbisPcm16([Float32Array.of(0.5, -1), Float32Array.of(-0.5, 1)], 2, 44100);
  assert.equal(pcm.channels, 2);
  assert.equal(pcm.frames, 2);
  assert.equal(pcm.sampleRate, 44100);
  assert.deepEqual([...new Int16Array(pcm.bytes.buffer)], [16384, -16384, -32768, 32767]);

  const empty = vorbisPcm16([new Float32Array(0)], 0, 48000);
  assert.deepEqual(
    {bytes: empty.bytes.length, frames: empty.frames, channels: empty.channels},
    {
      bytes: 0,
      frames: 0,
      channels: 1,
    },
  );

  for (const rate of [0, -48000, 48000.5, NaN, Infinity, 0x100000000])
    assert.throws(
      () => vorbisPcm16([new Float32Array(0)], 0, rate),
      /Invalid Vorbis PCM sample rate/,
    );
  assert.throws(() => vorbisPcm16([], 0, 48000), /Invalid Vorbis PCM planes/);
  assert.throws(() => vorbisPcm16([], 3, 48000), /Invalid Vorbis PCM planes/);
  assert.throws(() => vorbisPcm16([Float32Array.of(0)], 2, 48000), /Invalid Vorbis PCM planes/);
  assert.throws(() => vorbisPcm16([Float32Array.of(0)], -1, 48000), /Invalid Vorbis PCM planes/);
  assert.throws(() => vorbisPcm16([Float32Array.of(0)], 0.5, 48000), /Invalid Vorbis PCM planes/);
});

// ------------------------------------------------------------- integer PCM

test('integerPcmClip deinterleaves 8 and 16-bit PCM exactly, honouring container offsets', () => {
  const data16 = new Uint8Array(12);
  new DataView(data16.buffer).setInt16(0, -32768, true);
  new DataView(data16.buffer).setInt16(2, 32767, true);
  new DataView(data16.buffer).setInt16(4, 16384, true);
  new DataView(data16.buffer).setInt16(6, -16384, true);
  new DataView(data16.buffer).setInt16(8, 0, true);
  new DataView(data16.buffer).setInt16(10, 1, true);
  const clip16 = integerPcmClip({
    format: {sampleRate: 8000, channels: 2, bitsPerSample: 16},
    bytes: data16,
  });
  assert.equal(clip16.sampleCount, 3);
  assert.deepEqual([...clip16.channels[0]], [-1, 0.5, 0]);
  assert.deepEqual([...clip16.channels[1]], [32767 / 32768, -0.5, 1 / 32768]);

  const clip8 = integerPcmClip({
    format: {sampleRate: 22050, channels: 1, bitsPerSample: 8},
    bytes: Uint8Array.of(0, 1, 128, 255),
  });
  assert.deepEqual([...clip8.channels[0]], [-1, -127 / 128, 0, 127 / 128]);
  assert.equal(clip8.sampleRate, 22050);

  // Bytes living at an odd offset in a larger allocation decode identically.
  const backing = new Uint8Array(1 + data16.length);
  backing.set(data16, 1);
  const shifted = integerPcmClip({
    format: {sampleRate: 8000, channels: 2, bitsPerSample: 16},
    bytes: backing.subarray(1),
  });
  assert.deepEqual([...shifted.channels[0]], [...clip16.channels[0]]);
  assert.deepEqual([...shifted.channels[1]], [...clip16.channels[1]]);

  const empty = integerPcmClip({
    format: {sampleRate: 8000, channels: 2, bitsPerSample: 16},
    bytes: new Uint8Array(0),
  });
  assert.equal(empty.sampleCount, 0);
  assert.deepEqual(
    empty.channels.map((p) => p.length),
    [0, 0],
  );
});

test('integerPcmClip rejects bad formats and incomplete frames', () => {
  const good = {sampleRate: 8000, channels: 1, bitsPerSample: 16};
  for (const sampleRate of [0, -1, 1.5, NaN, Infinity, 0x100000000])
    assert.throws(
      () => integerPcmClip({format: {...good, sampleRate}, bytes: new Uint8Array(2)}),
      /Unsupported integer PCM format/,
    );
  for (const channels of [0, 9, 1.5, NaN])
    assert.throws(
      () => integerPcmClip({format: {...good, channels}, bytes: new Uint8Array(8)}),
      /Unsupported integer PCM format/,
    );
  for (const bitsPerSample of [0, 24, 16.5, '16'])
    assert.throws(
      () => integerPcmClip({format: {...good, bitsPerSample}, bytes: new Uint8Array(8)}),
      /Unsupported integer PCM format/,
    );
  // The uint32 sample-rate field extremes are format-valid at this layer.
  assert.equal(
    integerPcmClip({format: {...good, sampleRate: 1}, bytes: Uint8Array.of(0, 0)}).sampleRate,
    1,
  );
  assert.equal(
    integerPcmClip({format: {...good, sampleRate: 0xffffffff}, bytes: Uint8Array.of(0, 0)})
      .sampleRate,
    0xffffffff,
  );

  assert.throws(
    () => integerPcmClip({format: {...good, channels: 2}, bytes: new Uint8Array(3)}),
    /Incomplete integer PCM frame/,
  );
  assert.throws(
    () => integerPcmClip({format: good, bytes: new Uint8Array(1)}),
    /Incomplete integer PCM frame/,
  );
  assert.throws(
    () =>
      integerPcmClip({
        format: {...good, channels: 2, bitsPerSample: 8},
        bytes: new Uint8Array(3),
      }),
    /Incomplete integer PCM frame/,
  );

  assert.throws(() => integerPcmClip(null), /Unsupported integer PCM format/);
  assert.throws(() => integerPcmClip({}), /Unsupported integer PCM format/);
  assert.throws(
    () => integerPcmClip({format: good, bytes: [0, 0]}),
    /Unsupported integer PCM format/,
  );
  assert.throws(
    () => integerPcmClip({format: good, bytes: null}),
    /Unsupported integer PCM format/,
  );
});

// ------------------------------------------------------------------ Vorbis

test('Vorbis identification sample rate is honoured and PCM is unchanged', async () => {
  const baseline = await decodeVorbisFile(encoded);
  assert.equal(baseline.sampleRate, 48000);
  assert.equal(baseline.frames, 4109);
  assert.equal(baseline.planes.length, 1);
  const retuned = mutatedPage(encoded, 0, (page, info) => {
    new DataView(page.buffer).setUint32(info.bodyOffset + 12, 44100, true);
  });
  const decoded = await decodeVorbisFile(retuned);
  assert.equal(decoded.sampleRate, 44100);
  assert.equal(decoded.frames, baseline.frames);
  assert.deepEqual(decoded.planes, baseline.planes);
});

test('Vorbis decoder rejects truncated and corrupt pages with VorbisDecodeError', async () => {
  const spans = pageSpans(encoded);
  const cases = [
    ['empty', new Uint8Array(0), /Incomplete Vorbis headers/],
    ['garbage', new Uint8Array(64), /Invalid Ogg page header/],
    ['short header', encoded.subarray(0, 10), /Incomplete or chained/],
    ['first page only', encoded.subarray(0, spans[0].end), /Incomplete Vorbis headers/],
    ['mid second page', encoded.subarray(0, 1000), /Incomplete Ogg page/],
    [
      'truncated segment table',
      (() => {
        const cut = Uint8Array.from(encoded.subarray(0, 40));
        cut[26] = 255;
        return cut;
      })(),
      /Incomplete Ogg segment table/,
    ],
  ];
  for (const [name, bytes, pattern] of cases)
    await assert.rejects(decodeVorbisFile(bytes), (error) => {
      assert.ok(error instanceof VorbisDecodeError, `${name}: ${error}`);
      assert.match(error.message, pattern, name);
      return true;
    });

  // A bad checksum on any page is rejected (no sync option on this path).
  const badSecond = Uint8Array.from(encoded);
  badSecond[spans[1].start + spans[1].page.bodyOffset + 40] ^= 1;
  await assert.rejects(decodeVorbisFile(badSecond), /Invalid Ogg page checksum/);
  const badFirst = mutatedPage(encoded, 0, (page) => {
    page[22] ^= 1;
  });
  // mutatedPage repairs the CRC, so corrupt the stored checksum afterwards.
  badFirst[22] ^= 1;
  await assert.rejects(decodeVorbisFile(badFirst), /Invalid Ogg page checksum/);

  // Chaining and trailing bytes after EOS are both refused.
  await assert.rejects(decodeVorbisFile(concatBytes([encoded, encoded])), /Incomplete or chained/);
  await assert.rejects(
    decodeVorbisFile(concatBytes([encoded, Uint8Array.of(0)])),
    /Incomplete or chained/,
  );

  // Ending cleanly on a page boundary after the headers is a complete,
  // shorter stream: libvorbis reports EOF, here zero decoded frames.
  const headersOnly = await decodeVorbisFile(encoded.subarray(0, spans[1].end));
  assert.equal(headersOnly.sampleRate, 48000);
  assert.equal(headersOnly.frames, 0);
  assert.equal(headersOnly.planes[0].length, 0);
});

test('Vorbis decoder rejects bad header packets, multiplexing, and broken continuations', async () => {
  const spans = pageSpans(encoded);
  const wrongType = mutatedPage(encoded, 0, (page, info) => {
    page[info.bodyOffset + 1] = 0x78; // 'x' for 'v'
  });
  await assert.rejects(decodeVorbisFile(wrongType), /Invalid Vorbis header sequence/);

  const identificationMutations = [
    ['channels zero', (page, info) => void (page[info.bodyOffset + 11] = 0)],
    [
      'sample rate zero',
      (page, info) => new DataView(page.buffer).setUint32(info.bodyOffset + 12, 0, true),
    ],
    ['framing bit clear', (page, info) => void (page[info.bodyOffset + 29] &= ~1)],
    ['short block exponent 5', (page, info) => void (page[info.bodyOffset + 28] = 0x65)],
    ['long block exponent 14', (page, info) => void (page[info.bodyOffset + 28] = 0xe6)],
    ['version nonzero', (page, info) => void (page[info.bodyOffset + 7] = 1)],
  ];
  for (const [name, mutate] of identificationMutations) {
    const bytes = mutatedPage(encoded, 0, mutate);
    await assert.rejects(
      decodeVorbisFile(bytes),
      (error) =>
        error instanceof VorbisDecodeError && /Invalid Vorbis identification/.test(error.message),
      name,
    );
  }

  // Multiplexed serial after the headers.
  const alien = Uint8Array.from(spans[0].page.bytes);
  alien[14] ^= 1;
  fixCrc(alien);
  const multiplexed = concatBytes([
    encoded.subarray(0, spans[1].end),
    alien,
    encoded.subarray(spans[1].end),
  ]);
  await assert.rejects(decodeVorbisFile(multiplexed), /Multiplexed Ogg streams/);

  // A continued flag with no pending packet.
  const continued = mutatedPage(encoded, 2, (page) => {
    page[5] |= 1;
  });
  await assert.rejects(decodeVorbisFile(continued), /Incomplete Ogg packet continuation/);
});

test('Vorbis decoder rejects a packet past the 128 KiB decoder allocation', async () => {
  const fullPage = (flags, sequence) =>
    oggPage({
      flags,
      granule: -1n,
      serial: 9,
      sequence,
      lacing: new Array(255).fill(255),
      body: new Uint8Array(255 * 255).fill(0x61),
    });
  const tail = oggPage({
    flags: 1,
    granule: -1n,
    serial: 9,
    sequence: 2,
    lacing: [255, 255, 255, 255, 255],
    body: new Uint8Array(255 * 5),
  });
  const bytes = concatBytes([fullPage(2, 0), fullPage(1, 1), tail]);
  await assert.rejects(decodeVorbisFile(bytes), /packet exceeds the decoder input allocation/);
});

test('Vorbis first-page sync skips versioned and bad-CRC candidates and validates its boundary', async () => {
  const baseline = await decodeVorbisFile(encoded);
  const spans = pageSpans(encoded);

  // A version-1 candidate with a valid CRC is not a page start to pageseek:
  // scanning continues to the real stream instead of failing hard.
  const versioned = Uint8Array.from(spans[0].page.bytes);
  versioned[4] = 1;
  fixCrc(versioned);
  const prefixed = concatBytes([versioned, encoded]);
  assert.deepEqual(await decodeVorbisFile(prefixed, {firstPageSearchBoundary: 65536}), baseline);
  await assert.rejects(decodeVorbisFile(prefixed), /Invalid Ogg page header/);

  // Boundary is exclusive and must be a positive safe integer.
  assert.deepEqual(await decodeVorbisFile(encoded, {firstPageSearchBoundary: 1}), baseline);
  await assert.rejects(
    decodeVorbisFile(concatBytes([Uint8Array.of(0x58), encoded]), {firstPageSearchBoundary: 1}),
    /boundary/,
  );
  for (const boundary of [0, -1, 1.5, NaN, Infinity])
    await assert.rejects(
      decodeVorbisFile(encoded, {firstPageSearchBoundary: boundary}),
      /Invalid Vorbis first-page search boundary/,
    );
});

test('VorbisChunkDecoder reassembles arbitrarily split pushes and trims at the EOS granule', async () => {
  const baseline = await decodeVorbisFile(encoded);
  const opens = [];
  const chunks = [];
  const chunked = new VorbisChunkDecoder(
    700,
    300,
    {
      onOpen: (open) => opens.push(open),
      onChunk: (planes, frames) => chunks.push({planes, frames}),
    },
    1,
  );
  try {
    for (let at = 0; at < encoded.length; at += 13) {
      const end = Math.min(encoded.length, at + 13);
      await chunked.push(encoded.subarray(at, end), end === encoded.length);
    }
    // Headers complete long before the EOS page in split pushes, so onOpen
    // cannot know the granule yet; by the end the decoder reports it.
    assert.equal(chunked.finalGranule, 4109);
    const summary = chunked.finish();
    assert.deepEqual(opens, [{sampleRate: 48000, channels: 1, finalGranule: null}]);
    assert.ok(chunks.length >= 3);
    assert.ok(chunks[0].frames >= 700);
    for (const chunk of chunks.slice(1, -1)) assert.ok(chunk.frames >= 300);
    assert.equal(summary.frames, baseline.frames);
    assert.ok(summary.samplesDecoded > summary.frames);
    const joined = new Float32Array(summary.samplesDecoded);
    let at = 0;
    for (const chunk of chunks) {
      assert.equal(chunk.planes.length, 1);
      assert.equal(chunk.planes[0].length, chunk.frames);
      joined.set(chunk.planes[0], at);
      at += chunk.frames;
    }
    assert.equal(at, summary.samplesDecoded);
    assert.deepEqual(joined.subarray(0, summary.frames), baseline.planes[0]);

    await assert.rejects(chunked.push(new Uint8Array(0), true), /already ended/);
  } finally {
    chunked.free();
    chunked.free();
  }

  // Zero frame targets are valid: every packet batch flushes immediately.
  let zeroChunks = 0;
  let zeroFrames = 0;
  const zeroSummary = await decodeVorbisChunks(
    encoded,
    0,
    0,
    {
      onChunk: (_planes, frames) => {
        zeroChunks++;
        zeroFrames += frames;
      },
    },
    1,
  );
  assert.ok(zeroChunks > 1);
  assert.equal(zeroFrames, zeroSummary.samplesDecoded);
  assert.equal(zeroSummary.frames, baseline.frames);
});

test('VorbisChunkDecoder validates its configuration instead of hanging', async () => {
  const onChunk = () => {};
  for (const packetsPerBatch of [0, -1, 1.5, NaN, Infinity])
    assert.throws(
      () => new VorbisChunkDecoder(0, 0, {onChunk}, packetsPerBatch),
      /Invalid Vorbis chunk decoder configuration/,
    );
  for (const firstFrames of [-1, NaN, Infinity, 1.5])
    assert.throws(
      () => new VorbisChunkDecoder(firstFrames, 0, {onChunk}),
      /Invalid Vorbis chunk decoder configuration/,
    );
  for (const chunkFrames of [-1, NaN, Infinity, 0.5])
    assert.throws(
      () => new VorbisChunkDecoder(0, chunkFrames, {onChunk}),
      /Invalid Vorbis chunk decoder configuration/,
    );
  assert.throws(() => new VorbisChunkDecoder(0, 0, {}), /Invalid Vorbis chunk decoder/);
  assert.throws(() => new VorbisChunkDecoder(0, 0, null), /Invalid Vorbis chunk decoder/);
  assert.throws(
    () => new VorbisChunkDecoder(0, 0, {onChunk, onOpen: 1}),
    /Invalid Vorbis chunk decoder/,
  );
  await assert.rejects(
    decodeVorbisChunks(encoded, 0, 0, {onChunk}, 0),
    /Invalid Vorbis chunk decoder configuration/,
  );

  // finish() before the input ended, and push() after free().
  const pending = new VorbisChunkDecoder(0, 0, {onChunk});
  assert.throws(() => pending.finish(), /has not ended/);
  pending.free();
  await assert.rejects(pending.push(encoded, true), /was freed/);
});

test('VorbisChunkDecoder finish after a prime failure is a header error, not a TypeError', async () => {
  const broken = mutatedPage(encoded, 0, (page, info) => {
    page[info.bodyOffset + 11] = 0;
  });
  const decoder = new VorbisChunkDecoder(10, 10, {onChunk: () => {}});
  try {
    await assert.rejects(decoder.push(broken, true), /Invalid Vorbis identification/);
    assert.throws(
      () => decoder.finish(),
      (error) => {
        assert.ok(!(error instanceof TypeError), String(error));
        assert.match(error.message, /headers have not been decoded/);
        return true;
      },
    );
  } finally {
    decoder.free();
  }
});

test('VorbisChunkDecoder stops decoding when a callback frees it or throws', async () => {
  // onOpen freeing the decoder: no packet batch may reach the freed decoder.
  let freeing;
  let chunkCalls = 0;
  freeing = new VorbisChunkDecoder(0, 0, {
    onOpen: () => freeing.free(),
    onChunk: () => chunkCalls++,
  });
  await assert.rejects(freeing.push(encoded, true), /was freed/);
  assert.equal(chunkCalls, 0);
  freeing.free();

  await assert.rejects(
    decodeVorbisChunks(encoded, 0, 0, {
      onChunk: () => {
        throw Error('callback boom');
      },
    }),
    /callback boom/,
  );
});

// ------------------------------------------------------ streamed PCM16 input

let postedWorkers = [];
class ManualWorker {
  constructor() {
    this.terminated = false;
    this.messages = [];
  }
  postMessage(message) {
    this.messages.push(message);
    postedWorkers.push(this);
  }
  terminate() {
    this.terminated = true;
  }
}

function manualWorker() {
  assert.ok(postedWorkers.length > 0, 'stream worker was posted to');
  return postedWorkers.at(-1);
}
function deliver(worker, data) {
  worker.onmessage({data});
}

test('openVorbisPcm16 serves multiple waiters in order and reports beyond-end waits as false', async () => {
  postedWorkers = [];
  const restore = installGlobals({Worker: ManualWorker});
  try {
    const opening = openVorbisPcm16(encoded);
    const worker = manualWorker();
    deliver(worker, {
      kind: 'open',
      open: {sampleRate: 48000, channels: 1, finalGranule: 4},
    });
    const pcm = await opening;
    assert.equal(pcm.frames, 4);
    assert.equal(pcm.channels, 1);
    assert.equal(pcm.bytes.length, 8);

    const early = pcm.waitForFrames(3);
    const full = pcm.waitForFrames(4);
    assert.ok(early instanceof Promise);
    assert.ok(full instanceof Promise);
    deliver(worker, {
      kind: 'chunk',
      planes: [Float32Array.of(0.5, -0.5)],
      frames: 2,
    });
    deliver(worker, {
      kind: 'chunk',
      planes: [Float32Array.of(1, -1)],
      frames: 2,
    });
    assert.equal(await early, true);
    assert.equal(await full, true);
    assert.equal(pcm.waitForFrames(4), undefined);
    assert.deepEqual([...new Int16Array(pcm.bytes.buffer)], [16384, -16384, 32767, -32768]);

    deliver(worker, {
      kind: 'done',
      summary: {sampleRate: 48000, channels: 1, samplesDecoded: 4, frames: 4},
    });
    await settle();
    assert.equal(await pcm.waitForFrames(5), false);
    pcm.close();
  } finally {
    restore();
  }
});

test('openVorbisPcm16 close and corrupt chunks release waiters instead of hanging', async () => {
  postedWorkers = [];
  const restore = installGlobals({Worker: ManualWorker});
  try {
    const opening = openVorbisPcm16(encoded);
    const worker = manualWorker();
    deliver(worker, {
      kind: 'open',
      open: {sampleRate: 48000, channels: 1, finalGranule: 4},
    });
    const pcm = await opening;
    const waiting = pcm.waitForFrames(4);
    pcm.close();
    assert.equal(worker.terminated, true);
    assert.equal(await waiting, false);
  } finally {
    restore();
  }

  postedWorkers = [];
  const restore2 = installGlobals({Worker: ManualWorker});
  try {
    const opening = openVorbisPcm16(encoded);
    const worker = manualWorker();
    deliver(worker, {
      kind: 'open',
      open: {sampleRate: 48000, channels: 1, finalGranule: 4},
    });
    const pcm = await opening;
    const waiting = pcm.waitForFrames(2);
    // Claim two frames but supply only one sample.
    deliver(worker, {kind: 'chunk', planes: [Float32Array.of(0.5)], frames: 2});
    assert.equal(await waiting, false);
    assert.equal(worker.terminated, true);
  } finally {
    restore2();
  }
});

test('openVorbisPcm16 resolves null for unusable streams and without workers', async () => {
  const restoreNone = installGlobals({Worker: undefined});
  try {
    assert.equal(await openVorbisPcm16(encoded), null);
  } finally {
    restoreNone();
  }

  postedWorkers = [];
  const restore = installGlobals({Worker: ManualWorker});
  try {
    // No EOS granule: the seekable buffer length is unknowable.
    const noGranule = openVorbisPcm16(encoded);
    const worker = manualWorker();
    deliver(worker, {
      kind: 'open',
      open: {sampleRate: 48000, channels: 1, finalGranule: null},
    });
    assert.equal(await noGranule, null);
    assert.equal(worker.terminated, true);

    // The worker errors before any header.
    postedWorkers = [];
    const failing = openVorbisPcm16(encoded);
    const failingWorker = manualWorker();
    deliver(failingWorker, {kind: 'error', error: 'decode failed', encodedDataError: true});
    assert.equal(await failing, null);
  } finally {
    restore();
  }
});

// --------------------------------------------------------------------- Opus

test('opusPacketSamples follows RFC 6716 durations and rejects overlong packets', () => {
  const toc = (config, code, extra = []) => Uint8Array.from([(config << 3) | code, ...extra]);
  assert.equal(opusPacketSamples(new Uint8Array(0)), 0);
  assert.equal(opusPacketSamples(toc(31, 0)), 960); // CELT 20 ms, one frame
  assert.equal(opusPacketSamples(toc(31, 1)), 1920); // two frames
  assert.equal(opusPacketSamples(toc(31, 2)), 1920);
  assert.equal(opusPacketSamples(toc(16, 0)), 120); // CELT 2.5 ms
  assert.equal(opusPacketSamples(toc(0, 0)), 480); // SILK NB 10 ms
  assert.equal(opusPacketSamples(toc(3, 0)), 2880); // SILK NB 60 ms
  assert.equal(opusPacketSamples(toc(12, 0)), 480); // hybrid 10 ms
  assert.equal(opusPacketSamples(toc(13, 0)), 960); // hybrid 20 ms
  assert.equal(opusPacketSamples(toc(31, 3)), 0); // code 3 needs a frame-count byte
  assert.equal(opusPacketSamples(toc(31, 3, [0])), 0); // count zero
  assert.equal(opusPacketSamples(toc(31, 3, [2])), 1920);
  assert.equal(opusPacketSamples(toc(31, 3, [0x80 | 2])), 1920); // padding/VBR bits masked
  assert.equal(opusPacketSamples(toc(3, 3, [2])), 5760); // exactly 120 ms is valid
  assert.equal(opusPacketSamples(toc(3, 3, [3])), 0); // 180 ms is not
  assert.equal(opusPacketSamples(toc(31, 3, [7])), 0); // 140 ms is not
});

test('readOggOpus computes packetwise lengths for shared pages, spanning packets and chains', () => {
  const file = opusFile();
  assert.deepEqual(readOggOpus(file), {links: 1, channels: 2, preSkip: 312, frames: 4388});
  assert.equal(OPUS_SAMPLE_RATE, 48000);

  // Garbage before the first page is scanned past.
  assert.deepEqual(readOggOpus(concatBytes([Uint8Array.of(1, 2, 3), file])), {
    links: 1,
    channels: 2,
    preSkip: 312,
    frames: 4388,
  });

  // OpusTags sharing a page with the first audio packets changes nothing.
  const sharedTags = concatBytes([
    packetPage(2, 0, [opusHead()], 0),
    packetPage(0, 2880, [opusTags(), opusAudioPacket(), opusAudioPacket(), opusAudioPacket()], 1),
    packetPage(4, 4700, [opusAudioPacket(), opusAudioPacket()], 2),
  ]);
  assert.deepEqual(readOggOpus(sharedTags), {links: 1, channels: 2, preSkip: 312, frames: 4388});

  // Head, tags and audio all on the BOS page.
  const sharedHead = concatBytes([
    packetPage(
      2,
      2880,
      [opusHead(), opusTags(), opusAudioPacket(), opusAudioPacket(), opusAudioPacket()],
      0,
    ),
    packetPage(4, 4700, [opusAudioPacket(), opusAudioPacket()], 1),
  ]);
  assert.deepEqual(readOggOpus(sharedHead), {links: 1, channels: 2, preSkip: 312, frames: 4388});

  // An audio packet spanning two pages: samples count where it completes.
  const bigPacket = new Uint8Array(300);
  bigPacket[0] = 0xf8;
  const spanning = concatBytes([
    packetPage(2, 0, [opusHead()], 0),
    packetPage(0, 0, [opusTags()], 1),
    oggPage({
      flags: 0,
      granule: -1n,
      serial: 7,
      sequence: 2,
      lacing: [255],
      body: bigPacket.subarray(0, 255),
    }),
    oggPage({
      flags: 1,
      granule: 2880,
      serial: 7,
      sequence: 3,
      lacing: [45, 2, 2],
      body: concatBytes([bigPacket.subarray(255), opusAudioPacket(), opusAudioPacket()]),
    }),
    packetPage(4, 4700, [opusAudioPacket(), opusAudioPacket()], 4),
  ]);
  assert.deepEqual(readOggOpus(spanning), {links: 1, channels: 2, preSkip: 312, frames: 4388});

  // No granule until the last page: pending samples accumulate over pages.
  const delayed = concatBytes([
    packetPage(2, 0, [opusHead()], 0),
    packetPage(0, 0, [opusTags()], 1),
    packetPage(0, -1, [opusAudioPacket(), opusAudioPacket()], 2),
    packetPage(4, 4700, [opusAudioPacket(), opusAudioPacket(), opusAudioPacket()], 3),
  ]);
  assert.deepEqual(readOggOpus(delayed), {links: 1, channels: 2, preSkip: 312, frames: 4388});

  // Chained: op_pcm_total(-1) sums each link with its own pre-skip.
  const chained = concatBytes([
    packetPage(2, 0, [opusHead({preSkip: 312})], 0, 7),
    packetPage(0, 0, [opusTags()], 1, 7),
    packetPage(4, 2880, [opusAudioPacket(), opusAudioPacket(), opusAudioPacket()], 2, 7),
    packetPage(2, 0, [opusHead({preSkip: 100})], 0, 8),
    packetPage(0, 0, [opusTags()], 1, 8),
    packetPage(4, 1920, [opusAudioPacket(), opusAudioPacket()], 2, 8),
  ]);
  assert.deepEqual(readOggOpus(chained), {links: 2, channels: 2, preSkip: 312, frames: 4388});

  // A chained link without an audio granule invalidates the total.
  const chainedInvalid = concatBytes([
    packetPage(2, 0, [opusHead()], 0, 7),
    packetPage(0, 0, [opusTags()], 1, 7),
    packetPage(4, 960, [opusAudioPacket()], 2, 7),
    packetPage(2, 0, [opusHead()], 0, 8),
    packetPage(0, 0, [opusTags()], 1, 8),
    packetPage(4, -1, [opusAudioPacket()], 2, 8),
  ]);
  const invalidInfo = readOggOpus(chainedInvalid);
  assert.equal(invalidInfo.links, 2);
  assert.equal(invalidInfo.frames, -1);

  // Headers only: no audio granule.
  const headersOnly = concatBytes([
    packetPage(2, 0, [opusHead()], 0),
    packetPage(4, 0, [opusTags()], 1),
  ]);
  assert.equal(readOggOpus(headersOnly).frames, -1);

  // Pre-skip larger than the stream yields a negative length.
  const overSkipped = concatBytes([
    packetPage(2, 0, [opusHead({preSkip: 5000})], 0),
    packetPage(0, 0, [opusTags()], 1),
    packetPage(4, 960, [opusAudioPacket()], 2),
  ]);
  assert.equal(readOggOpus(overSkipped).frames, -4040);

  // Raw info passthrough: a zero channel count is reported, not hidden.
  const silentHead = concatBytes([
    packetPage(2, 0, [opusHead({channels: 0, preSkip: 0})], 0),
    packetPage(0, 0, [opusTags()], 1),
    packetPage(4, 960, [opusAudioPacket()], 2),
  ]);
  assert.deepEqual(readOggOpus(silentHead), {links: 1, channels: 0, preSkip: 0, frames: 960});

  assert.equal(readOggOpus(encoded), null);
  assert.equal(readOggOpus(new Uint8Array(64)), null);
  assert.equal(readOggOpus(packetPage(2, 0, [Uint8Array.of(1, 2, 3)], 0)), null);
  assert.equal(readOggOpus(null), null);
});

function fakeOpusDecoderClass({outputChannels = 1, onDecode} = {}) {
  return class extends EventTarget {
    decodeQueueSize = 0;
    state = 'unconfigured';
    position = 0;
    pending = Promise.resolve();
    constructor({output, error}) {
      super();
      this.output = output;
      this.error = error;
    }
    configure(config) {
      this.configured = config;
      this.state = 'configured';
    }
    decode(chunk) {
      const at = this.position;
      this.position += 960;
      this.pending = this.pending.then(() => {
        if (onDecode?.(at, chunk) === 'error') {
          this.error(Error('decode failed'));
          return;
        }
        this.output({
          numberOfFrames: 960,
          numberOfChannels: outputChannels,
          sampleRate: OPUS_SAMPLE_RATE,
          copyTo: (plane, {planeIndex}) => {
            for (let i = 0; i < 960; i++) plane[i] = (at + i - 2000 + planeIndex * 7) / 32768;
          },
          close() {},
        });
      });
    }
    flush() {
      return this.pending;
    }
    close() {
      this.state = 'closed';
    }
  };
}

/** opus-pcm16 caches one OfflineAudioContext per module instance, so every
 * scenario installs this one class and swaps its behaviour instead. */
const wholeDecodeDefault = async () => {
  throw Error('whole-file fallback must not run');
};
let wholeDecodeImpl = wholeDecodeDefault;
class DelegatingOfflineAudioContext {
  async decodeAudioData(data) {
    return wholeDecodeImpl(data);
  }
}

test('openOpusPcm16 validates info and bounds allocation before allocating', () => {
  const restore = installGlobals({AudioDecoder: undefined, OfflineAudioContext: undefined});
  try {
    const file = opusFile();
    const info = readOggOpus(file);
    for (const bad of [
      {...info, frames: NaN},
      {...info, frames: 1.5},
      {...info, channels: -1},
      {...info, channels: 256},
      {...info, channels: 1.5},
      {...info, preSkip: -1},
      {...info, preSkip: 0.5},
      null,
    ])
      assert.throws(() => openOpusPcm16(file, bad), /Invalid Opus PCM info/);
    assert.throws(() => openOpusPcm16(null, info), /Invalid Opus PCM info/);
    assert.throws(
      () => openOpusPcm16(file, {links: 1, channels: 2, preSkip: 0, frames: 40_000_000}),
      /exceeds allocation limit/,
    );

    // Negative totals clamp to an empty silent buffer.
    const empty = openOpusPcm16(file, {...info, frames: -12});
    assert.equal(empty.frames, 0);
    assert.equal(empty.bytes.length, 0);

    // Without any browser decoder the PCM is silence at the native length.
    const silent = openOpusPcm16(file, info);
    assert.equal(silent.sampleRate, OPUS_SAMPLE_RATE);
    assert.equal(silent.frames, info.frames);
    assert.equal(silent.bytes.length, info.frames * info.channels * 2);
    assert.ok(silent.bytes.every((b) => b === 0));
    assert.equal(silent.waitForFrames, undefined);
  } finally {
    restore();
  }
});

test('openOpusPcm16 streams mono Opus at 48 kHz with the pre-skip trimmed', async () => {
  const file = concatBytes([
    packetPage(2, 0, [opusHead({channels: 1, preSkip: 312, inputRate: 8000})], 0),
    packetPage(0, 0, [opusTags()], 1),
    packetPage(0, 2880, [opusAudioPacket(), opusAudioPacket(), opusAudioPacket()], 2),
    packetPage(4, 4700, [opusAudioPacket(), opusAudioPacket()], 3),
  ]);
  const info = readOggOpus(file);
  assert.deepEqual(info, {links: 1, channels: 1, preSkip: 312, frames: 4388});
  const restore = installGlobals({
    EncodedAudioChunk: class {
      constructor(init) {
        Object.assign(this, init);
      }
    },
    AudioDecoder: fakeOpusDecoderClass({outputChannels: 1}),
    OfflineAudioContext: DelegatingOfflineAudioContext,
  });
  try {
    const pcm = openOpusPcm16(file, info);
    assert.equal(pcm.sampleRate, OPUS_SAMPLE_RATE);
    const early = pcm.waitForFrames(600);
    assert.ok(early instanceof Promise);
    assert.equal(await early, true);
    assert.equal(pcm.waitForFrames(600), undefined);
    assert.equal(await pcm.waitForFrames(4388), true);
    assert.equal(pcm.waitForFrames(4388), undefined);
    const samples = new Int16Array(pcm.bytes.buffer);
    for (let i = 0; i < pcm.frames; i++) assert.equal(samples[i], i + 312 - 2000);

    // Beyond the end is not "ready", unlike the silk of a finished buffer.
    assert.equal(await pcm.waitForFrames(4389), false);
  } finally {
    restore();
  }
});

test('openOpusPcm16 close releases a pending waiter with false', async () => {
  const file = concatBytes([
    packetPage(2, 0, [opusHead({channels: 1, preSkip: 0})], 0),
    packetPage(0, 0, [opusTags()], 1),
    packetPage(4, 960, [opusAudioPacket()], 2),
  ]);
  class StalledDecoder extends EventTarget {
    decodeQueueSize = 0;
    state = 'unconfigured';
    constructor({output, error}) {
      super();
      this.output = output;
      this.error = error;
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
    }
  }
  const restore = installGlobals({
    EncodedAudioChunk: class {
      constructor(init) {
        Object.assign(this, init);
      }
    },
    AudioDecoder: StalledDecoder,
    OfflineAudioContext: DelegatingOfflineAudioContext,
  });
  try {
    const pcm = openOpusPcm16(file, readOggOpus(file));
    let settled;
    const waiting = pcm.waitForFrames(960);
    waiting.then((value) => (settled = value));
    pcm.close();
    await settle(3);
    assert.equal(settled, false);
  } finally {
    restore();
  }
});

test('openOpusPcm16 falls back to decodeAudioData when streaming is unavailable or mismatched', async () => {
  const file = concatBytes([
    packetPage(2, 0, [opusHead({channels: 1, preSkip: 0})], 0),
    packetPage(0, 0, [opusTags()], 1),
    packetPage(4, 960, [opusAudioPacket()], 2),
  ]);
  let wholeCalls = 0;
  wholeDecodeImpl = async () => {
    wholeCalls++;
    return {
      numberOfChannels: 1,
      length: 2,
      getChannelData: () => Float32Array.of(0.5, -0.5),
    };
  };
  const restore = installGlobals({
    EncodedAudioChunk: class {
      constructor(init) {
        Object.assign(this, init);
      }
    },
    AudioDecoder: undefined,
    OfflineAudioContext: DelegatingOfflineAudioContext,
  });
  try {
    const pcm = openOpusPcm16(file, {links: 1, channels: 1, preSkip: 0, frames: 3});
    assert.equal(await pcm.waitForFrames(3), true);
    assert.equal(wholeCalls, 1);
    assert.deepEqual([...new Int16Array(pcm.bytes.buffer)], [16384, -16384, 0]);
  } finally {
    restore();
  }

  // A decoder that reports the wrong channel count settles as failure and
  // the whole-file buffer (shorter than the granule length) fills the rest.
  wholeCalls = 0;
  const restore2 = installGlobals({
    EncodedAudioChunk: class {
      constructor(init) {
        Object.assign(this, init);
      }
    },
    AudioDecoder: fakeOpusDecoderClass({outputChannels: 2}),
    OfflineAudioContext: DelegatingOfflineAudioContext,
  });
  try {
    const pcm = openOpusPcm16(file, {links: 1, channels: 1, preSkip: 0, frames: 3});
    assert.equal(await pcm.waitForFrames(3), true);
    assert.equal(wholeCalls, 1);
    assert.deepEqual([...new Int16Array(pcm.bytes.buffer)], [16384, -16384, 0]);
  } finally {
    wholeDecodeImpl = wholeDecodeDefault;
    restore2();
  }
});

// ----------------------------------------------------------------- prefetch

test('prefetch stores decodes by content and takes hand ownership exactly once', async () => {
  postedWorkers = [];
  wholeDecodeImpl = async () => ({
    numberOfChannels: 2,
    length: 4388,
    getChannelData: () => new Float32Array(4388),
  });
  const restore = installGlobals({
    Worker: ManualWorker,
    OfflineAudioContext: DelegatingOfflineAudioContext,
    AudioDecoder: undefined,
  });
  try {
    // Vorbis bytes: takes are kind-checked and do not consume on a miss.
    prefetchOggPcm16(encoded);
    prefetchOggPcm16(Uint8Array.from(encoded));
    assert.equal(postedWorkers.length, 1, 'duplicate content is not decoded twice');
    assert.equal(takePrefetchedOpusPcm16(encoded), undefined);
    const vorbis = takePrefetchedVorbisPcm16(encoded);
    assert.ok(vorbis instanceof Promise);
    assert.equal(takePrefetchedVorbisPcm16(encoded), undefined);

    // Opus bytes: the mirror image.
    const file = opusFile();
    prefetchOggPcm16(file);
    assert.equal(takePrefetchedVorbisPcm16(file), undefined);
    const opus = takePrefetchedOpusPcm16(file);
    assert.ok(opus instanceof Promise);
    const pcm = await opus;
    assert.equal(pcm.frames, 4388);
    assert.equal(pcm.channels, 2);
    assert.equal(takePrefetchedOpusPcm16(file), undefined);
    pcm.close?.();

    // Unknown contents miss cleanly.
    assert.equal(takePrefetchedVorbisPcm16(new Uint8Array(3)), undefined);
    assert.equal(takePrefetchedOpusPcm16(new Uint8Array(3)), undefined);
  } finally {
    wholeDecodeImpl = wholeDecodeDefault;
    restore();
  }
});

test('prefetch evicts the oldest unclaimed decode past the limit', () => {
  postedWorkers = [];
  const restore = installGlobals({Worker: ManualWorker});
  try {
    const fills = [];
    for (let i = 1; i <= 5; i++) {
      const bytes = new Uint8Array(64).fill(0x40 + i);
      fills.push(bytes);
      prefetchOggPcm16(bytes);
    }
    assert.equal(takePrefetchedVorbisPcm16(fills[0]), undefined, 'oldest was evicted');
    for (const bytes of fills.slice(1)) {
      const taken = takePrefetchedVorbisPcm16(bytes);
      assert.ok(taken instanceof Promise, 'newer entries survive');
    }
    assert.equal(takePrefetchedVorbisPcm16(fills[4]), undefined, 'taken entries are consumed');
  } finally {
    restore();
  }
});

test('prefetch never throws: chained, invalid and over-allocated Opus are left to the opener', async () => {
  const restore = installGlobals({
    Worker: ManualWorker,
    OfflineAudioContext: DelegatingOfflineAudioContext,
    AudioDecoder: undefined,
  });
  try {
    const chained = concatBytes([
      packetPage(2, 0, [opusHead()], 0, 7),
      packetPage(0, 0, [opusTags()], 1, 7),
      packetPage(4, 960, [opusAudioPacket()], 2, 7),
      packetPage(2, 0, [opusHead()], 0, 8),
      packetPage(0, 0, [opusTags()], 1, 8),
      packetPage(4, 960, [opusAudioPacket()], 2, 8),
    ]);
    assert.doesNotThrow(() => prefetchOggPcm16(chained));
    assert.equal(takePrefetchedOpusPcm16(chained), undefined);

    const huge = concatBytes([
      packetPage(2, 0, [opusHead()], 0),
      packetPage(0, 0, [opusTags()], 1),
      packetPage(0, 960, [opusAudioPacket()], 2),
      packetPage(4, 100_000_000, [opusAudioPacket()], 3),
    ]);
    assert.equal(readOggOpus(huge).frames, 100_000_000 - 312);
    assert.doesNotThrow(() => prefetchOggPcm16(huge));
    const taken = takePrefetchedOpusPcm16(huge);
    assert.ok(taken instanceof Promise);
    assert.equal(await taken, null);

    assert.doesNotThrow(() => prefetchOggPcm16(null));
    assert.doesNotThrow(() => prefetchOggPcm16(new Uint8Array(0)));
  } finally {
    restore();
  }

  const restoreNone = installGlobals({Worker: undefined});
  try {
    assert.doesNotThrow(() => prefetchOggPcm16(opusFile()));
    assert.equal(takePrefetchedOpusPcm16(opusFile()), undefined);
  } finally {
    restoreNone();
  }
});

// -------------------------------------------------------------- SoundPlayer

class FakeAudioContext {
  static instances = [];
  constructor() {
    this.state = 'suspended';
    this.destination = {};
    this.gains = [];
    this.nodes = [];
    this.resumeCalls = 0;
    this.resumeImpl = null;
    this.closeCalls = 0;
    FakeAudioContext.instances.push(this);
  }
  addEventListener() {}
  removeEventListener() {}
  async resume() {
    this.resumeCalls++;
    if (this.resumeImpl) return this.resumeImpl();
    this.state = 'running';
  }
  async close() {
    this.closeCalls++;
    this.state = 'closed';
  }
  createGain() {
    const gain = {gain: {value: 1}, connect() {}};
    this.gains.push(gain);
    return gain;
  }
  createBuffer(channels, length, sampleRate) {
    return {
      numberOfChannels: channels,
      length,
      sampleRate,
      copied: [],
      copyToChannel(data, channel) {
        this.copied[channel] = data;
      },
    };
  }
  createBufferSource() {
    const node = {
      buffer: null,
      onended: null,
      started: false,
      stopCalls: 0,
      disconnectCalls: 0,
      connect() {},
      disconnect() {
        this.disconnectCalls++;
      },
      start() {
        this.started = true;
      },
      stop() {
        this.stopCalls++;
        if (this.stopCalls > 1) throw new DOMException('already stopped', 'InvalidStateError');
      },
    };
    this.nodes.push(node);
    return node;
  }
}

const fakeDocument = {
  addEventListener() {},
  removeEventListener() {},
  defaultView: null,
  visibilityState: 'visible',
};

function installSoundMocks(decode) {
  const restore = saveGlobals(['AudioContext', 'document']);
  const originalOpen = HcaStream.open;
  globalThis.AudioContext = FakeAudioContext;
  globalThis.document = fakeDocument;
  HcaStream.open = async () => ({decode});
  return () => {
    HcaStream.open = originalOpen;
    restore();
  };
}

const soundClip = {
  sampleRate: 48000,
  sampleCount: 3,
  channels: [Float32Array.of(0.1, 0.2, 0.3), Float32Array.of(0.4, 0.5, 0.6)],
};

test('SoundPlayer plays, caches by id, replaces the voice, and clamps volume', async () => {
  let sourceCalls = 0;
  let decodeCalls = 0;
  const errors = [];
  const restore = installSoundMocks(async () => {
    decodeCalls++;
    return soundClip;
  });
  const player = new SoundPlayer(
    async () => {
      sourceCalls++;
      return {};
    },
    (error) => errors.push(error),
  );
  try {
    const context = FakeAudioContext.instances.at(-1);
    const gain = context.gains[0].gain;
    player.play(7, 128);
    await settle();
    assert.equal(context.nodes.length, 1);
    assert.equal(context.nodes[0].started, true);
    assert.deepEqual([...context.nodes[0].buffer.copied[0]], [...soundClip.channels[0]]);
    assert.deepEqual([...context.nodes[0].buffer.copied[1]], [...soundClip.channels[1]]);
    assert.equal(gain.value, 1);

    player.play(7, 64);
    await settle();
    assert.equal(sourceCalls, 1);
    assert.equal(decodeCalls, 1, 'second play reuses the cached buffer');
    assert.equal(context.nodes[0].stopCalls, 1);
    assert.equal(context.nodes.at(-1).started, true);
    assert.equal(gain.value, 0.5);

    for (const [volume, expected] of [
      [0, 0],
      [255, 1],
      [-10, 0],
      [NaN, 0],
      [Infinity, 1],
    ]) {
      player.play(7, volume);
      await settle();
      assert.equal(gain.value, expected, `volume ${volume}`);
    }
    assert.deepEqual(errors, []);
    assert.equal(decodeCalls, 1);
  } finally {
    player.dispose();
    restore();
  }
});

test('SoundPlayer superseded plays neither start nor report errors', async () => {
  let decodeCalls = 0;
  let rejectFirst;
  const firstDecode = new Promise((_resolve, reject) => (rejectFirst = reject));
  const errors = [];
  const restore = installSoundMocks(() => {
    decodeCalls++;
    return decodeCalls === 1 ? firstDecode : Promise.resolve(soundClip);
  });
  const player = new SoundPlayer(
    async () => ({}),
    (error) => errors.push(error),
  );
  try {
    const context = FakeAudioContext.instances.at(-1);
    player.play(1, 100);
    await settle(2);
    player.play(2, 100);
    await settle();
    assert.equal(context.nodes.length, 1);
    assert.equal(context.nodes[0].started, true);

    // The superseded decode now fails and then resolves: no start, no error.
    // (A promise settles once, so use the reject here and assert silence.)
    rejectFirst(Error('late boom'));
    await settle();
    assert.equal(context.nodes.length, 1);
    assert.deepEqual(errors, []);
  } finally {
    player.dispose();
    restore();
  }

  // Superseded success likewise never reaches a node.
  let resolveFirst;
  const firstSuccess = new Promise((resolve) => (resolveFirst = resolve));
  decodeCalls = 0;
  const restore2 = installSoundMocks(() => {
    decodeCalls++;
    return decodeCalls === 1 ? firstSuccess : Promise.resolve(soundClip);
  });
  const player2 = new SoundPlayer(
    async () => ({}),
    (error) => errors.push(error),
  );
  try {
    const context = FakeAudioContext.instances.at(-1);
    player2.play(1, 100);
    await settle(2);
    player2.play(2, 100);
    await settle();
    resolveFirst(soundClip);
    await settle();
    assert.equal(context.nodes.length, 1);
    assert.deepEqual(errors, []);
  } finally {
    player2.dispose();
    restore2();
  }
});

test('SoundPlayer reports a shared decode failure once and keeps the cache after resume failures', async () => {
  let decodeCalls = 0;
  const errors = [];
  const restore = installSoundMocks(async () => {
    decodeCalls++;
    if (decodeCalls === 1) throw Error('boom decode');
    return soundClip;
  });
  const player = new SoundPlayer(
    async () => ({}),
    (error) => errors.push(error.message),
  );
  try {
    const context = FakeAudioContext.instances.at(-1);
    player.play(3, 100);
    player.play(3, 100);
    await settle();
    assert.deepEqual(errors, ['boom decode']);
    assert.equal(decodeCalls, 1);

    player.play(3, 100);
    await settle();
    assert.equal(decodeCalls, 2, 'failed decode was evicted and retried');
    assert.equal(context.nodes.at(-1).started, true);
    assert.deepEqual(errors, ['boom decode']);

    // A resume failure reports but must not evict the decoded buffer.
    let blocked = true;
    context.resumeImpl = () => {
      if (blocked) {
        blocked = false;
        context.state = 'suspended';
        return Promise.reject(Error('still blocked'));
      }
      context.state = 'running';
      return Promise.resolve();
    };
    context.state = 'suspended';
    player.play(3, 100);
    await settle();
    assert.deepEqual(errors, ['boom decode', 'still blocked']);
    const nodesBefore = context.nodes.length;
    player.play(3, 100);
    await settle();
    assert.equal(decodeCalls, 2, 'resume failure did not force a re-decode');
    assert.equal(context.nodes.length, nodesBefore + 1);
    assert.equal(context.nodes.at(-1).started, true);
  } finally {
    player.dispose();
    restore();
  }
});

test('SoundPlayer dispose is idempotent, play-after-dispose is a no-op, and stopped nodes do not throw', async () => {
  const errors = [];
  let sourceCalls = 0;
  const restore = installSoundMocks(async () => soundClip);
  const player = new SoundPlayer(
    async () => {
      sourceCalls++;
      return {};
    },
    (error) => errors.push(error),
  );
  try {
    const context = FakeAudioContext.instances.at(-1);
    player.play(1, 100);
    await settle();
    const node = context.nodes.at(-1);
    assert.equal(node.started, true);

    // The current node was already stopped externally: replacing it must
    // not throw out of play().
    node.stop();
    assert.doesNotThrow(() => player.play(2, 100));
    await settle();
    assert.equal(context.nodes.at(-1).started, true);

    assert.doesNotThrow(() => player.dispose());
    const stopsAfterDispose = context.nodes.at(-1).stopCalls;
    assert.doesNotThrow(() => player.dispose());
    assert.equal(context.nodes.at(-1).stopCalls, stopsAfterDispose);
    assert.equal(context.closeCalls, 1);

    const sources = sourceCalls;
    assert.doesNotThrow(() => player.play(2, 100));
    await settle();
    assert.equal(sourceCalls, sources, 'play after dispose does not decode');
    assert.deepEqual(errors, []);
  } finally {
    player.dispose();
    restore();
  }

  // An error observer that throws must not escape unlock() as an
  // unhandled rejection.
  const restore2 = installSoundMocks(async () => soundClip);
  let observerCalls = 0;
  const player2 = new SoundPlayer(
    async () => ({}),
    () => {
      observerCalls++;
      throw Error('observer boom');
    },
  );
  try {
    const context = FakeAudioContext.instances.at(-1);
    context.resumeImpl = () => Promise.reject(Error('blocked'));
    player2.unlock();
    await settle();
    assert.equal(observerCalls, 1);
  } finally {
    player2.dispose();
    restore2();
  }
});

// --------------------------------------------------------- container handoff

test('Siglus owP and ovk containers hand clean Ogg bytes to the Vorbis decoder', async () => {
  const baseline = await decodeVorbisFile(encoded);

  // owP: constant-XOR Ogg. Plain Ogg passes through by identity.
  const owP = Uint8Array.from(encoded, (b) => b ^ 0x39);
  const plain = decodeOwp(owP);
  assert.notEqual(plain, owP);
  assert.deepEqual(plain, encoded);
  assert.deepEqual(await decodeVorbisFile(plain), baseline);
  assert.equal(decodeOwp(encoded), encoded);
  assert.throws(() => decodeOwp(Uint8Array.of(0x4f, 0x67)), /Invalid Siglus OWP stream/);
  assert.throws(() => decodeOwp(new Uint8Array(4)), /Invalid Siglus OWP stream/);

  // ovk: one-entry voice bank whose payload is XOR-masked Ogg.
  const bank = new Uint8Array(20 + encoded.length);
  const view = new DataView(bank.buffer);
  view.setUint32(0, 1, true);
  view.setUint32(4, encoded.length, true);
  view.setUint32(8, 20, true);
  view.setUint32(12, 42, true);
  bank.set(owP, 20);
  const source = new BlobSource(new Blob([bank]));
  const index = await ovkIndex(source);
  assert.deepEqual(index.get(42), {offset: 20, size: encoded.length});
  const voice = await readOvk(source, index.get(42));
  assert.deepEqual(voice, encoded);
  assert.deepEqual(await decodeVorbisFile(voice), baseline);

  await assert.rejects(readOvk(source, {offset: 20, size: 2}), /Invalid Siglus OVK stream/);
  await assert.rejects(readOvk(source, {offset: 9999, size: 10}), /Invalid Siglus OVK stream/);
  await assert.rejects(
    readOvk(source, {offset: 0xffffffff, size: 10}),
    /Invalid Siglus OVK stream/,
  );
  const corrupt = Uint8Array.from(owP);
  corrupt[1] ^= 1;
  const corruptBank = new Uint8Array(20 + corrupt.length);
  corruptBank.set(bank.subarray(0, 20));
  corruptBank.set(corrupt, 20);
  await assert.rejects(
    readOvk(new BlobSource(new Blob([corruptBank])), {offset: 20, size: corrupt.length}),
    /Invalid Siglus OVK stream/,
  );

  // A truncated ovk table still indexes nothing rather than throwing.
  const truncated = new BlobSource(new Blob([Uint8Array.of(1, 0)]));
  assert.equal((await ovkIndex(truncated)).size, 0);
});

test('Siglus nwa raw PCM hands off to integerPcmClip with identical scaling', () => {
  function rawNwa(channels, bits, payload) {
    const bytes = new Uint8Array(44 + payload.length);
    const view = new DataView(bytes.buffer);
    view.setUint16(0, channels, true);
    view.setUint16(2, bits, true);
    view.setUint32(4, 8000, true);
    view.setInt32(8, -1, true);
    view.setUint32(28, payload.length / (bits / 8), true);
    bytes.set(payload, 44);
    return bytes;
  }

  const payload16 = new Uint8Array(8);
  const payloadView = new DataView(payload16.buffer);
  for (const [i, value] of [-32768, 32767, 16384, -16384].entries())
    payloadView.setInt16(i * 2, value, true);
  const decoded16 = decodeNwa(rawNwa(2, 16, payload16));
  assert.equal(decoded16.channels, 2);
  assert.equal(decoded16.rate, 8000);
  assert.deepEqual([...decoded16.pcm], [-32768, 32767, 16384, -16384]);
  const clip16 = integerPcmClip({
    format: {sampleRate: decoded16.rate, channels: decoded16.channels, bitsPerSample: 16},
    bytes: payload16,
  });
  assert.deepEqual([...clip16.channels[0]], [-1, 0.5]);
  assert.deepEqual([...clip16.channels[1]], [32767 / 32768, -0.5]);
  for (let i = 0; i < decoded16.pcm.length; i++)
    assert.equal(clip16.channels[i % 2][Math.floor(i / 2)], decoded16.pcm[i] / 32768);

  const payload8 = Uint8Array.of(0, 128, 255);
  const decoded8 = decodeNwa(rawNwa(1, 8, payload8));
  assert.deepEqual([...decoded8.pcm], [-32768, 0, 32512]);
  const clip8 = integerPcmClip({
    format: {sampleRate: decoded8.rate, channels: decoded8.channels, bitsPerSample: 8},
    bytes: payload8,
  });
  assert.deepEqual([...clip8.channels[0]], [-1, 0, 127 / 128]);

  assert.throws(() => decodeNwa(new Uint8Array(20)), /Invalid range/);
});

test('WAVE data hands off to integerPcmClip through parseWave', () => {
  const wav = encodeWav({
    sampleRate: 44100,
    sampleCount: 2,
    channels: [Float32Array.of(-1, 0.5), Float32Array.of(1, -0.5)],
  });
  const wave = parseWave(wav);
  assert.equal(wave.formatTag, 1);
  const clip = integerPcmClip({
    format: {
      sampleRate: wave.sampleRate,
      channels: wave.channels,
      bitsPerSample: wave.bitsPerSample,
    },
    bytes: wave.data,
  });
  assert.equal(clip.sampleCount, 2);
  assert.deepEqual([...clip.channels[0]], [-1, 0.5]);
  assert.deepEqual([...clip.channels[1]], [32767 / 32768, -0.5]);
});
