import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {BlobSource} from '../dist/core/source.js';
import {OggPacketAssembler, readOggPage} from '../dist/formats/ogg/page.js';
import {decodeNwaWasm} from '../dist/formats/siglus/nwa-wasm.js';
import {SiglusOmv} from '../dist/formats/siglus/omv.js';
import {readOmvHeader, SiglusOmvIndex} from '../dist/formats/siglus/omv-index.js';
import {decodeNwa, decodeOwp, openNwa, ovkIndex, readOvk} from '../dist/formats/siglus/sound.js';
import {readTheoraOgg} from '../dist/formats/theora/index.js';

function memorySource(bytes, onRead) {
  return {
    size: bytes.length,
    async read(offset, length, signal) {
      signal?.throwIfAborted();
      onRead?.(offset, length);
      return bytes.slice(offset, offset + length);
    },
  };
}

function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state;
  };
}

function buildNwa({channels, level, runs, blockSamples, blocks, lastSamples, seed}) {
  if (channels === 2 && lastSamples % 2 !== 0) lastSamples += 1;
  const samples = (blocks - 1) * blockSamples + lastSamples;
  const bitsPerDelta = level <= 2 ? 5 - level : 3 + level;
  const baseShift = Math.max(2, 8 - bitsPerDelta);
  const expected = new Int16Array(samples);
  const payloads = [];
  const next = rng(seed);
  for (let block = 0; block < blocks; block++) {
    let position = 0;
    const payload = [];
    const write = (value, width) => {
      for (let i = 0; i < width; i++, position++) {
        const byte = position >>> 3;
        payload[byte] = (payload[byte] ?? 0) | (((value >>> i) & 1) << (position & 7));
      }
    };
    const signed16 = () => {
      const value = next() & 0xffff;
      return value >= 0x8000 ? value - 0x10000 : value;
    };
    const predictors = Array.from({length: channels}, signed16);
    for (const predictor of predictors) write(predictor, 16);
    const count = block === blocks - 1 ? lastSamples : blockSamples;
    for (let i = 0; i < count; ) {
      const channel = i % channels;
      const roll = next();
      if (runs && roll % 5 === 0 && i + 10 < count) {
        const repeat = roll % 10;
        write(0, 3);
        write(Number(repeat > 0), 1);
        if (repeat > 0) write(Math.min(3, repeat), 2);
        if (repeat >= 3) write(repeat, 8);
        for (let j = 0; j <= repeat; j++, i++)
          expected[block * blockSamples + i] = predictors[i % channels];
        continue;
      }
      const choice = (roll >>> 8) % 16;
      if (choice === 0) {
        write(0, 3);
        if (runs) write(0, 1);
      } else if (1 + (choice % 7) === 7) {
        write(7, 3);
        if ((roll >>> 16) & 1) {
          write(1, 1);
          predictors[channel] = 0;
        } else {
          write(0, 1);
          const width = Math.min(8, bitsPerDelta + 3);
          const shift = 17 - width;
          const sign = 1 << (width - 1);
          const magnitude = next() & (sign - 1);
          const negative = (roll >>> 17) & 1;
          write(magnitude | (negative ? sign : 0), width);
          const delta = magnitude << shift;
          predictors[channel] += negative ? -delta : delta;
        }
      } else {
        const code = 1 + (choice % 7);
        const shift = baseShift + code - 1;
        const sign = 1 << (bitsPerDelta - 1);
        const magnitude = next() & (sign - 1);
        const negative = (roll >>> 17) & 1;
        write(code, 3);
        write(magnitude | (negative ? sign : 0), bitsPerDelta);
        const delta = magnitude << shift;
        predictors[channel] += negative ? -delta : delta;
      }
      expected[block * blockSamples + i] = predictors[channel];
      i++;
    }
    payloads.push(Uint8Array.from(payload));
  }
  const lastBytes = payloads.at(-1).length;
  const start = 44 + blocks * 4;
  const bytes = new Uint8Array(start + payloads.reduce((sum, payload) => sum + payload.length, 0));
  const view = new DataView(bytes.buffer);
  view.setUint16(0, channels, true);
  view.setUint16(2, 16, true);
  view.setUint32(4, 44100, true);
  view.setInt32(8, level, true);
  view.setInt32(12, Number(runs), true);
  view.setUint32(16, blocks, true);
  view.setUint32(20, samples * 2, true);
  view.setUint32(28, samples, true);
  view.setUint32(32, blockSamples, true);
  view.setUint32(36, lastSamples, true);
  view.setUint32(40, lastBytes, true);
  let offset = start;
  for (const [index, payload] of payloads.entries()) {
    view.setUint32(44 + index * 4, offset, true);
    bytes.set(payload, offset);
    offset += payload.length;
  }
  return {
    bytes,
    expected,
    parts: {channels, level, runs, blockSamples, blocks, lastSamples},
  };
}

function rawNwa({channels = 1, bits = 16, rate = 8000, level = -1, samples, payload}) {
  const bytes = new Uint8Array(44 + payload.length);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, channels, true);
  view.setUint16(2, bits, true);
  view.setUint32(4, rate, true);
  view.setInt32(8, level, true);
  view.setUint32(28, samples, true);
  bytes.set(payload, 44);
  return bytes;
}

function indexedOmv(payload, info) {
  const pages = [];
  const frames = [];
  const assembler = new OggPacketAssembler();
  let pendingFrom = 0;
  let keyframe = 0;
  let headers = 3;
  for (let offset = 0; offset < payload.length; ) {
    const page = readOggPage(payload, offset);
    const pageNo = pages.length;
    const startPage = assembler.pending ? pendingFrom : pageNo;
    const packets = assembler.push(page);
    if (assembler.pending && (packets.length || startPage === pageNo)) pendingFrom = pageNo;
    const headerPackets = Math.min(headers, packets.length);
    headers -= headerPackets;
    const data = packets.slice(headerPackets);
    pages.push([
      pageNo,
      0,
      page.bytes.length,
      offset,
      startPage,
      packets.length,
      data.length ? frames.length : -1,
    ]);
    for (const [slot, packet] of data.entries()) {
      const frame = frames.length;
      if (packet.length && !(packet[0] & 0x40)) keyframe = frame;
      frames.push([
        frame,
        pageNo,
        slot,
        Number(keyframe === frame),
        keyframe,
        frames[keyframe]?.[1] ?? pageNo,
        0,
        0,
      ]);
    }
    offset += page.bytes.length;
  }
  const payloadOffset = 168 + pages.length * 28 + frames.length * 32;
  const bytes = new Uint8Array(payloadOffset + payload.length);
  const values = new DataView(bytes.buffer);
  for (const [at, value] of [
    [0, 168],
    [4, 257],
    [44, info.pictureWidth],
    [48, info.pictureHeight],
    [60, 33333],
    [76, pages.length],
    [80, frames.length],
  ])
    values.setUint32(at, value, true);
  let at = 168;
  for (const row of [...pages, ...frames]) {
    for (const value of row) {
      values.setUint32(at, value, true);
      at += 4;
    }
  }
  bytes.set(payload, payloadOffset);
  return {
    bytes,
    pages,
    frames,
    pageTableAt: 168,
    frameTableAt: 168 + pages.length * 28,
    payloadOffset,
  };
}

async function openIndex(bytes, prefixLength = 168) {
  const header = readOmvHeader(bytes);
  const prefix = bytes.subarray(0, Math.min(bytes.length, prefixLength));
  return SiglusOmvIndex.open(memorySource(bytes), header, prefix);
}

async function loadOmvFixture() {
  const payload = await readFile(new URL('./fixtures/theora/testsrc2-444.ogv', import.meta.url));
  const stream = readTheoraOgg(payload);
  const fixture = indexedOmv(payload, stream.info);
  return {...fixture, payload, stream};
}

test('OWP rejects truncated/malformed magic and decodes every XOR key off aligned buffers', () => {
  for (const length of [0, 1, 2, 3]) {
    assert.throws(() => decodeOwp(new Uint8Array(length)), /Invalid Siglus OWP stream/);
  }
  const plain = Uint8Array.from({length: 19}, (_, index) => (index * 29 + 3) & 0xff);
  plain.set([0x4f, 0x67, 0x67, 0x53]);
  const backing = new Uint8Array(plain.length + 8).fill(0xa5);
  for (let offset = 0; offset < 4; offset++) {
    for (const key of [0, 1, 0x39, 0x7f, 0xff]) {
      const encoded = Uint8Array.from(plain, (byte) => byte ^ key);
      const target = backing.subarray(offset, offset + encoded.length);
      target.set(encoded);
      const decoded = decodeOwp(target);
      assert.deepEqual(decoded, plain, `offset ${offset} key ${key}`);
      if (key === 0) assert.equal(decoded, target);
      assert.equal(backing[offset + encoded.length], 0xa5);
    }
  }
  const bad = plain.map((byte) => byte ^ 0x55);
  bad[3] ^= 1;
  assert.throws(() => decodeOwp(bad), /Invalid Siglus OWP stream/);
});

test('OVK index handles signed counts, partial entries, duplicates and phantom id 0', async () => {
  assert.equal((await ovkIndex(memorySource(new Uint8Array(2)))).size, 0);
  const negative = new Uint8Array(4);
  new DataView(negative.buffer).setInt32(0, -0x80000000, true);
  assert.equal((await ovkIndex(memorySource(negative))).size, 0);

  const bank = new Uint8Array(4 + 32 + 64);
  const view = new DataView(bank.buffer);
  view.setInt32(0, 2, true);
  view.setUint32(4, 10, true);
  view.setUint32(8, 100, true);
  view.setUint32(12, 7, true);
  view.setUint32(20, 20, true);
  view.setUint32(24, 200, true);
  view.setUint32(28, 7, true);
  const index = await ovkIndex(memorySource(bank));
  assert.deepEqual(index.get(7), {offset: 100, size: 10});
  assert.equal(index.size, 1);

  // Declared two entries but only one full entry is present: id 0 is phantom.
  const partial = new Uint8Array(4 + 16);
  const partialView = new DataView(partial.buffer);
  partialView.setInt32(0, 2, true);
  partialView.setUint32(4, 4, true);
  partialView.setUint32(8, 12, true);
  partialView.setUint32(12, 9, true);
  const partialIndex = await ovkIndex(memorySource(partial));
  assert.deepEqual(partialIndex.get(9), {offset: 12, size: 4});
  assert.deepEqual(partialIndex.get(0), {offset: 0, size: 0});
  assert.equal(partialIndex.size, 2);

  // Partial final entry zero-fills missing dwords, including its id.
  const trailing = new Uint8Array(24);
  const trailingView = new DataView(trailing.buffer);
  trailingView.setInt32(0, 2, true);
  trailingView.setUint32(4, 4, true);
  trailingView.setUint32(8, 20, true);
  trailingView.setUint32(12, 7, true);
  trailingView.setUint32(20, 777, true);
  const trailingIndex = await ovkIndex(memorySource(trailing));
  assert.deepEqual(trailingIndex.get(7), {offset: 20, size: 4});
  assert.deepEqual(trailingIndex.get(0), {offset: 0, size: 777});

  // A real id-0 entry keeps its fields instead of becoming a synthetic phantom.
  const zeroEntry = new Uint8Array(4 + 16);
  const zeroView = new DataView(zeroEntry.buffer);
  zeroView.setInt32(0, 1, true);
  zeroView.setUint32(4, 3, true);
  zeroView.setUint32(8, 5, true);
  zeroView.setUint32(12, 0, true);
  assert.deepEqual((await ovkIndex(memorySource(zeroEntry))).get(0), {offset: 5, size: 3});
});

test('readOvk clips declared spans to EOF consistently for BlobSource and custom sources', async () => {
  const plain = Uint8Array.of(0x4f, 0x67, 0x67, 0x53, 9, 8, 7);
  const encoded = plain.map((byte) => byte ^ 0x5a);
  const bank = new Uint8Array(20 + encoded.length);
  bank.set(encoded, 20);
  const blobSource = new BlobSource(new Blob([bank]));
  const customSource = memorySource(bank);
  for (const source of [blobSource, customSource]) {
    assert.deepEqual(await readOvk(source, {offset: 20, size: encoded.length}), plain);
    assert.deepEqual(
      await readOvk(source, {offset: 20, size: encoded.length + 100}),
      plain,
      'declared size beyond EOF is clipped',
    );
    for (const entry of [
      {offset: 20, size: 3},
      {offset: bank.length, size: 8},
      {offset: bank.length + 100, size: 8},
      {offset: -1, size: 8},
      {offset: 20, size: 0},
      {offset: 20, size: -5},
      {offset: 1.5, size: 8},
      {offset: 0xffffffff, size: 8},
    ]) {
      await assert.rejects(
        readOvk(source, entry),
        /Invalid Siglus OVK stream/,
        JSON.stringify(entry),
      );
    }
  }
  const corrupt = bank.slice();
  corrupt[21] ^= 1;
  await assert.rejects(
    readOvk(memorySource(corrupt), {offset: 20, size: encoded.length}),
    /Invalid Siglus OVK stream/,
  );
});

test('NWA malformed headers reject short buffers, bad channels/bits/samples and block metadata', () => {
  for (const length of [0, 1, 20, 43]) {
    assert.throws(() => decodeNwa(new Uint8Array(length)), /Invalid range/);
  }
  const base = rawNwa({samples: 4, payload: new Uint8Array(8)});
  for (const channels of [0, 3, 0xffff]) {
    const bytes = base.slice();
    new DataView(bytes.buffer).setUint16(0, channels, true);
    assert.throws(() => decodeNwa(bytes), /Invalid Siglus NWA header/, `channels ${channels}`);
  }
  for (const bits of [0, 4, 12, 24, 32]) {
    const bytes = base.slice();
    new DataView(bytes.buffer).setUint16(2, bits, true);
    assert.throws(() => decodeNwa(bytes), /Invalid Siglus NWA header/, `bits ${bits}`);
  }
  const stereoOdd = rawNwa({channels: 2, samples: 3, payload: new Uint8Array(6)});
  assert.throws(() => decodeNwa(stereoOdd), /Invalid Siglus NWA header/);
  const huge = base.slice();
  new DataView(huge.buffer).setUint32(28, 0x0400_0001, true);
  assert.throws(() => decodeNwa(huge), /Invalid Siglus NWA header/);
  for (const mutate of [
    (v) => v.setUint32(16, 0, true), // zero blocks
    (v) => v.setUint32(32, 0, true), // zero blockSamples
    (v) => v.setUint32(36, 0, true), // zero lastSamples
    (v) => v.setUint32(36, 8, true), // lastSamples > blockSamples
    (v) => {
      v.setUint16(0, 2, true);
      v.setUint32(32, 3, true);
    }, // blockSamples not divisible by channels
    (v) => v.setUint32(28, 8, true), // sample count mismatch
  ]) {
    const bytes = base.slice();
    const bytesView = new DataView(bytes.buffer);
    bytesView.setInt32(8, 0, true);
    bytesView.setUint32(16, 1, true);
    bytesView.setUint32(32, 4, true);
    bytesView.setUint32(36, 1, true);
    bytesView.setUint32(28, 4, true);
    mutate(bytesView);
    assert.throws(() => decodeNwa(bytes), /Invalid Siglus NWA (header|block sizes)/);
  }
  // Level -1 PCM ignores rate/size and trims short payloads to whole samples.
  const pcm = rawNwa({bits: 8, samples: 3, rate: 0, payload: Uint8Array.of(1, 2, 3)});
  assert.deepEqual(decodeNwa(pcm).rate, 0);
  assert.deepEqual(
    [...decodeNwa(pcm).pcm],
    [1, 2, 3].map((value) => (value - 128) << 8),
  );
});

test('NWA out-of-range levels with zero block metadata load as zero PCM without table crashes', async () => {
  for (const level of [-2, -3, 6, 0x7fffffff]) {
    for (const channels of [1, 2]) {
      for (const samples of [0, 32]) {
        const header = new Uint8Array(44);
        const view = new DataView(header.buffer);
        view.setUint16(0, channels, true);
        view.setUint16(2, 16, true);
        view.setUint32(4, 0, true);
        view.setInt32(8, level, true);
        view.setUint32(16, 0, true);
        view.setUint32(28, samples, true);
        view.setUint32(32, 0, true);
        view.setUint32(36, 0, true);
        view.setUint32(40, 0xffff, true);
        if (level >= 0) {
          // Levels >= 0 keep block-size header validation; supply a valid
          // zero-block-looking shape through level 6's accepted metadata only
          // when it is internally consistent.
          assert.throws(() => decodeNwa(header), /Invalid Siglus NWA block sizes/);
          continue;
        }
        const decoded = decodeNwa(header);
        assert.deepEqual(decoded.pcm, new Int16Array(samples), `level ${level} ch ${channels}`);
        const stream = await openNwa(memorySource(header));
        assert.equal(stream.frames, samples / channels);
        assert.deepEqual(
          await stream.read(0, stream.frames),
          new Int16Array(samples),
          `open level ${level} ch ${channels} samples ${samples}`,
        );
      }
    }
  }
  // A valid level-6 header still yields silence through both decode paths.
  const bytes = rawNwa({bits: 16, level: 6, samples: 64, payload: new Uint8Array(64)});
  const view = new DataView(bytes.buffer);
  view.setUint32(16, 2, true);
  view.setUint32(20, 128, true);
  view.setUint32(32, 32, true);
  view.setUint32(36, 32, true);
  view.setUint32(40, 8, true);
  view.setUint32(44, 52, true);
  view.setUint32(48, 60, true);
  bytes.fill(0xab, 52);
  assert.deepEqual(decodeNwa(bytes).pcm, new Int16Array(64));
  const stream = await openNwa(memorySource(bytes));
  assert.deepEqual(await stream.read(0, 64), new Int16Array(64));
});

test('NWA PCM and 8-bit paths trim short payloads and validate seekable reads', async () => {
  const pcm8 = rawNwa({bits: 8, samples: 5, payload: Uint8Array.of(128, 255, 0)});
  assert.deepEqual([...decodeNwa(pcm8).pcm], [0, 32512, -32768, 0, 0]);
  const pcm16 = rawNwa({
    bits: 16,
    samples: 4,
    payload: Uint8Array.of(0x10, 0x00, 0xf0, 0xff, 0x7f),
  });
  assert.deepEqual([...decodeNwa(pcm16).pcm], [16, -16, 0, 0]);

  const stream = await openNwa(memorySource(pcm16));
  assert.equal(stream.channels, 1);
  assert.equal(stream.frames, 4);
  assert.deepEqual(await stream.read(0, 4), Int16Array.of(16, -16, 0, 0));
  assert.deepEqual(await stream.read(2, 0), new Int16Array(0));
  assert.deepEqual(await stream.read(4, 0), new Int16Array(0));
  for (const [frame, count] of [
    [-1, 1],
    [0, 5],
    [5, 0],
    [1.5, 1],
    [0, -1],
    [0, 1.5],
    [NaN, 1],
    [0, Infinity],
  ]) {
    await assert.rejects(
      stream.read(frame, count),
      /Invalid range/,
      `read(${frame}, ${count})`,
    );
  }
  const controller = new AbortController();
  controller.abort(new Error('cancelled'));
  await assert.rejects(stream.read(0, 1, controller.signal), /cancelled/);

  // 8-bit compressed streams skip block decoding entirely, even with junk payloads.
  const compressed8 = new Uint8Array(68);
  const c8 = new DataView(compressed8.buffer);
  c8.setUint16(0, 2, true);
  c8.setUint16(2, 8, true);
  c8.setUint32(4, 44100, true);
  c8.setUint32(8, 5, true);
  c8.setUint32(16, 2, true);
  c8.setUint32(20, 32, true);
  c8.setUint32(28, 32, true);
  c8.setUint32(32, 16, true);
  c8.setUint32(36, 16, true);
  c8.setUint32(40, 8, true);
  c8.setUint32(44, 52, true);
  c8.setUint32(48, 60, true);
  compressed8.fill(0xab, 52);
  assert.deepEqual(decodeNwa(compressed8).pcm, new Int16Array(32));
  const compressedStream = await openNwa(memorySource(compressed8));
  assert.deepEqual(await compressedStream.read(0, 16), new Int16Array(32));
});

test('openNwa rejects malformed block tables and offsets while PCM tolerates missing payload', async () => {
  const {bytes, expected, parts} = buildNwa({
    channels: 2,
    level: 5,
    runs: true,
    blockSamples: 16,
    blocks: 8,
    lastSamples: 5,
    seed: 4,
  });
  const original = await openNwa(memorySource(bytes));
  assert.deepEqual(await original.read(0, original.frames), expected);
  // First block starts inside the offset table.
  const inside = bytes.slice();
  new DataView(inside.buffer).setUint32(44, 44 + parts.blocks * 4 - 4, true);
  await assert.rejects(openNwa(memorySource(inside)), /Invalid Siglus NWA block offsets/);
  // Non-increasing block offsets.
  const repeated = bytes.slice();
  const repeatedView = new DataView(repeated.buffer);
  repeatedView.setUint32(48, repeatedView.getUint32(44, true), true);
  await assert.rejects(openNwa(memorySource(repeated)), /Invalid Siglus NWA block offsets/);
  // Last block payload extends past EOF.
  await assert.rejects(openNwa(memorySource(bytes.subarray(0, bytes.length - 1))), /Invalid range/);
  // Truncated offset table.
  await assert.rejects(
    openNwa(memorySource(bytes.subarray(0, 44 + parts.blocks * 4 - 1))),
    /Invalid range/,
  );
  // PCM (level -1) does not require payload bytes at open or read time.
  const pcm = rawNwa({bits: 16, samples: 4, payload: Uint8Array.of(1, 0, 2, 0)}).subarray(0, 46);
  const pcmStream = await openNwa(memorySource(pcm));
  assert.deepEqual(await pcmStream.read(0, 4), Int16Array.of(1, 0, 0, 0));
});

test('NWA JS and WASM decoders match deterministic generated streams across batches', () => {
  const smallCases = [
    [1, 0, false],
    [2, 3, true],
    [1, 5, true],
    [2, 2, false],
  ];
  for (const [channels, level, runs] of smallCases) {
    const {bytes, expected, parts} = buildNwa({
      channels,
      level,
      runs,
      blockSamples: 16,
      blocks: 6,
      lastSamples: 5,
      seed: 100 + channels * 10 + level,
    });
    assert.ok(expected.length < 8192);
    assert.deepEqual(decodeNwa(bytes).pcm, expected, `JS ${channels}/${level}/${runs}`);
    const pcm = new Int16Array(expected.length).fill(7);
    const ok = decodeNwaWasm(
      bytes,
      new DataView(bytes.buffer, 44, parts.blocks * 4),
      {first: 0, last: parts.blocks, sourceOffset: 0, sourceEnd: bytes.length},
      parts,
      pcm,
    );
    assert.equal(ok, false, 'small buffers stay on the JS path');
    assert.ok(pcm.every((value) => value === 7), 'small fallback leaves pcm untouched');
  }

  const largeCases = [
    [1, 0, false],
    [2, 5, true],
    [1, 3, true],
    [2, 4, false],
  ];
  for (const [channels, level, runs] of largeCases) {
    const {bytes, expected, parts} = buildNwa({
      channels,
      level,
      runs,
      blockSamples: 32,
      blocks: 540,
      lastSamples: 7,
      seed: 500 + channels * 100 + level,
    });
    assert.ok(expected.length >= 8192);
    assert.deepEqual(decodeNwa(bytes).pcm, expected, `decode ${channels}/${level}/${runs}`);
    const pcm = new Int16Array(expected.length);
    const ok = decodeNwaWasm(
      bytes,
      new DataView(bytes.buffer, 44, parts.blocks * 4),
      {first: 0, last: parts.blocks, sourceOffset: 0, sourceEnd: bytes.length},
      parts,
      pcm,
    );
    assert.equal(ok, true);
    assert.deepEqual(pcm, expected, `WASM ${channels}/${level}/${runs}`);
  }
});

test('NWA truncated and corrupted large streams match WASM fallback diagnostics', () => {
  const fixture = buildNwa({
    channels: 2,
    level: 5,
    runs: true,
    blockSamples: 32,
    blocks: 520,
    lastSamples: 9,
    seed: 0x51a7,
  });
  const {bytes, expected, parts} = fixture;
  const tableAt = 44;
  const tableBytes = parts.blocks * 4;
  const variants = [];
  for (const cut of [bytes.length - 1, bytes.length - 7, 44 + tableBytes + 1, 44 + tableBytes]) {
    variants.push(bytes.slice(0, cut));
  }
  const next = rng(0x9e37);
  for (let i = 0; i < 6; i++) {
    const mutated = bytes.slice();
    const at = 44 + tableBytes + (next() % (mutated.length - 44 - tableBytes));
    mutated[at] ^= 1 + (next() & 63);
    variants.push(mutated);
  }
  for (const variant of variants) {
    const table = new DataView(variant.buffer, tableAt, tableBytes);
    const pcm = new Int16Array(expected.length);
    const ok = decodeNwaWasm(
      variant,
      table,
      {first: 0, last: parts.blocks, sourceOffset: 0, sourceEnd: variant.length},
      parts,
      pcm,
    );
    if (ok) {
      assert.deepEqual(decodeNwa(variant).pcm, pcm);
    } else {
      assert.throws(() => decodeNwa(variant), /Invalid range|Truncated Siglus NWA/);
    }
  }
});

test('decodeNwaWasm rejects invalid direct ranges, formats and tables with false', () => {
  const fixture = buildNwa({
    channels: 2,
    level: 2,
    runs: false,
    blockSamples: 32,
    blocks: 520,
    lastSamples: 4,
    seed: 77,
  });
  const {bytes, parts} = fixture;
  const table = new DataView(bytes.buffer, 44, parts.blocks * 4);
  const range = {first: 0, last: parts.blocks, sourceOffset: 0, sourceEnd: bytes.length};
  const format = parts;
  const pcm = () => new Int16Array(fixture.expected.length);
  const cases = [
    [bytes, table, {...range, first: -1}, format],
    [bytes, table, {...range, last: parts.blocks + 1}, format],
    [bytes, table, {...range, first: 5, last: 4}, format],
    [bytes, table, {...range, first: 0.5}, format],
    [bytes, table, {...range, last: 1.5}, format],
    [bytes, table, {...range, sourceOffset: -1}, format],
    [bytes, table, {...range, sourceEnd: -1}, format],
    [bytes, table, {...range, sourceEnd: bytes.length + 1}, format],
    [bytes, new DataView(new ArrayBuffer(0)), range, format],
    [bytes, table, range, {...format, channels: 3}],
    [bytes, table, range, {...format, channels: 0}],
    [bytes, table, range, {...format, level: -1}],
    [bytes, table, range, {...format, level: 6}],
    [bytes, table, range, {...format, blockSamples: 0}],
    [bytes, table, range, {...format, blockSamples: 31}],
    [bytes, table, range, {...format, blockSamples: NaN}],
  ];
  for (const [input, offsets, blockRange, blockFormat] of cases) {
    const output = pcm();
    assert.equal(
      decodeNwaWasm(input, offsets, blockRange, blockFormat, output),
      false,
      JSON.stringify({blockRange, blockFormat}),
    );
    assert.ok(output.every((value) => value === 0));
  }
  // Non-monotonic offsets return false instead of invoking the kernel.
  const badOffsets = new Uint32Array(table.byteLength / 4);
  for (let i = 0; i < badOffsets.length; i++) badOffsets[i] = table.getUint32(i * 4, true);
  badOffsets[2] = badOffsets[1];
  const badTable = new DataView(badOffsets.buffer);
  assert.equal(
    decodeNwaWasm(bytes, badTable, range, format, pcm()),
    false,
  );
});

test('OMV header validates truncation, 257 gate, mode-zero dims and index offsets', () => {
  const build = ({
    mode = 1,
    width = 640,
    height = 360,
    frameTime = 33,
    pages = 2,
    frames = 3,
    word = 257,
    size = 512,
  } = {}) => {
    const bytes = new Uint8Array(size);
    const view = new DataView(bytes.buffer);
    view.setUint16(4, word, true);
    view.setUint32(40, mode, true);
    view.setUint32(44, width, true);
    view.setUint32(48, height, true);
    view.setUint32(60, frameTime, true);
    view.setUint32(76, pages, true);
    view.setUint32(80, frames, true);
    return bytes;
  };
  for (const length of [0, 1, 4, 167]) {
    assert.throws(
      () => readOmvHeader(new Uint8Array(length)),
      /Unsupported Siglus OMV header/,
    );
  }
  for (const word of [0, 256, 258, 0xffff]) {
    assert.throws(
      () => readOmvHeader(build({word})),
      /Unsupported Siglus OMV header/,
    );
  }
  const header = readOmvHeader(build({frameTime: 12345}));
  assert.equal(header.frameTime, 12.345);
  assert.equal(header.offset, 168 + 2 * 28 + 3 * 32);
  for (const mode of [0, 1, 2]) {
    for (const bad of [{width: 0}, {height: 0}, {frameTime: 0}]) {
      assert.throws(
        () => readOmvHeader(build({mode, ...bad})),
        /Invalid Siglus OMV dimensions or indexes/,
      );
    }
  }
  const odd = readOmvHeader(build({mode: 9, width: 0, height: 0, frameTime: 0, pages: 0, frames: 0}));
  assert.deepEqual([odd.mode, odd.width, odd.height, odd.offset], [9, 0, 0, 168]);
  assert.throws(
    () => readOmvHeader(build({width: 4096, height: 4097})),
    /Invalid Siglus OMV dimensions or indexes/,
  );
  assert.equal(readOmvHeader(build({width: 4096, height: 4096})).height, 4096);
  assert.throws(
    () => readOmvHeader(build({pages: 10})),
    /Invalid Siglus OMV dimensions or indexes/,
  );
  assert.throws(
    () => readOmvHeader(build({frames: 100})),
    /Invalid Siglus OMV dimensions or indexes/,
  );
  assert.throws(
    () => readOmvHeader(build({pages: 0, frames: 0}), 168),
    /Invalid Siglus OMV dimensions or indexes/,
  );
});

test('SiglusOmvIndex rejects malformed page/frame tables and truncated table reads', async () => {
  const fixture = await loadOmvFixture();
  const {bytes, pages} = fixture;
  const pageAt = (page, field) => fixture.pageTableAt + page * 28 + field;
  const frameAt = (frame, field) => fixture.frameTableAt + frame * 32 + field;
  const mutations = [
    (v) => v.setUint32(pageAt(0, 8), 0, true), // zero page length
    (v) => v.setUint32(pageAt(0, 8), 0xffff_ffff, true), // page beyond EOF
    (v) => v.setUint32(pageAt(1, 12), v.getUint32(pageAt(1, 12), true) + 1, true),
    (v) => v.setUint32(pageAt(2, 16), 5, true), // startPage > page
    (v) => v.setUint32(pageAt(2, 24), 1, true), // noncontiguous firstFrame
    (v) => v.setUint32(pageAt(2, 20), 0, true), // zero frame count
    (v) => v.setUint32(pageAt(2, 24), 0xffff_ffff, true),
    (v) => v.setUint32(frameAt(0, 4), pages.length, true), // page out of range
    (v) => v.setUint32(frameAt(0, 8), 1, true), // slot >= page count
    (v) => v.setUint32(frameAt(1, 16), 1, true), // wrong keyframe index
    (v) => v.setUint32(frameAt(1, 20), 3, true), // wrong keyframe page
  ];
  for (const mutate of mutations) {
    const mutated = bytes.slice();
    mutate(new DataView(mutated.buffer));
    await assert.rejects(
      () => openIndex(mutated),
      /Invalid OMV|Incomplete OMV|Noncontiguous OMV/,
      mutate.toString(),
    );
  }
  // A truncated table read is rejected before constructing a partial index.
  const header = readOmvHeader(bytes);
  const tableLength = header.offset - 168;
  const shortSource = {
    size: bytes.length,
    async read(offset, length) {
      if (offset === 168 && length === tableLength)
        return bytes.subarray(168, 168 + tableLength - 4);
      return bytes.slice(offset, offset + length);
    },
  };
  await assert.rejects(
    () => SiglusOmvIndex.open(shortSource, header, bytes.subarray(0, 168)),
    /Invalid OMV page index/,
  );
});

test('OMV frame lookup validates indices and falls back cleanly on malformed pages', async () => {
  const fixture = await loadOmvFixture();
  const {bytes} = fixture;
  const reference = new SiglusOmv(bytes);
  const badIndices = [-1, reference.frames, 1.5, NaN, Infinity, '0'];
  const indexed = await SiglusOmv.open(memorySource(bytes));
  for (const index of badIndices) {
    await assert.rejects(() => indexed.readFrame(index), RangeError, `readFrame ${index}`);
    assert.throws(() => reference.frame(index), RangeError, `frame ${index}`);
  }
  for (const index of [0, 12, reference.frames - 1, 0]) {
    assert.deepEqual(await indexed.readFrame(index), reference.frame(index));
  }

  // Corrupting a data page flag forces the bounded index loader to fall back
  // to the full Ogg stream reader while still returning the same frame.
  const mutated = bytes.slice();
  const dataPage = fixture.pages[fixture.frames[0][1]];
  mutated[fixture.payloadOffset + dataPage[3] + 5] |= 1;
  const reads = [];
  const fallbackSource = memorySource(mutated, (offset, length) => reads.push([offset, length]));
  const fallback = await SiglusOmv.open(fallbackSource);
  reads.length = 0;
  assert.deepEqual(await fallback.readFrame(0), reference.frame(0));
  assert.ok(reads.some(([, length]) => length === mutated.length), 'fell back to full read');
  await assert.rejects(() => fallback.readFrame(-1), RangeError);

  // Mutating a page length makes index validation fail at open, also falling
  // back to the complete Ogg stream.
  const badIndex = bytes.slice();
  badIndex[fixture.pageTableAt + 8]++;
  const fallbackOpen = await SiglusOmv.open(memorySource(badIndex));
  assert.deepEqual(await fallbackOpen.readFrame(11), reference.frame(11));
});

test('SiglusOmvIndex packet/load reject out-of-range and reversed lookups', async () => {
  const fixture = await loadOmvFixture();
  const {bytes, stream} = fixture;
  const {index} = await openIndex(bytes);
  const frames = stream.packets.length;
  for (const bad of [-1, frames, 1.5, NaN, Infinity]) {
    assert.throws(() => index.packet(bad), RangeError, `packet ${bad}`);
    await assert.rejects(() => index.load(bad, bad), RangeError, `load ${bad}`);
  }
  await assert.rejects(() => index.load(0, frames), RangeError);
  await assert.rejects(() => index.load(5, 3), RangeError);
  await assert.rejects(() => index.load(0, 1.5), RangeError);
  await assert.rejects(() => index.load(-1, 0), RangeError);

  await index.load(0, 0);
  assert.deepEqual(Buffer.from(index.packet(0)), Buffer.from(stream.packets[0]));
  assert.throws(() => index.packet(1), /Missing indexed OMV frame/);

  // Every valid start/end pair loads the exact packets for the requested range.
  for (let first = 0; first < frames; first++) {
    for (let last = first; last < frames; last++) {
      await index.load(first, last);
      for (let frame = first; frame <= last; frame++) {
        assert.deepEqual(
          Buffer.from(index.packet(frame)),
          Buffer.from(stream.packets[frame]),
          `packets ${first}..${last} frame ${frame}`,
        );
      }
    }
  }
});
