import assert from 'node:assert/strict';
import test from 'node:test';
import {decodeNwaWasm} from '../dist/formats/siglus/nwa-wasm.js';
import {decodeNwa, openNwa} from '../dist/formats/siglus/sound.js';

function fixture(channels, level, runs) {
  const blockSamples = 32;
  const blocks = 520;
  const lastSamples = 12;
  const samples = (blocks - 1) * blockSamples + lastSamples;
  const width = level <= 2 ? 5 - level : 3 + level;
  const baseShift = Math.max(2, 8 - width);
  const expected = new Int16Array(samples);
  const payloads = [];
  for (let block = 0; block < blocks; block++) {
    const payload = [];
    let position = 0;
    const write = (value, bits) => {
      for (let i = 0; i < bits; i++, position++) {
        const byte = position >>> 3;
        payload[byte] = (payload[byte] ?? 0) | (((value >>> i) & 1) << (position & 7));
      }
    };
    const predictors = Array.from({length: channels}, (_, i) => (i ? -32000 : 32000) - block);
    for (const predictor of predictors) write(predictor, 16);
    const count = block === blocks - 1 ? lastSamples : blockSamples;
    for (let i = 0; i < count;) {
      const channel = i % channels;
      let copies = 1;
      if (i === 4 && runs) {
        const repeat = [0, 1, 2, 5][block % 4];
        write(0, 3);
        write(Number(repeat > 0), 1);
        if (repeat) write(Math.min(3, repeat), 2);
        if (repeat >= 3) write(repeat, 8);
        copies += repeat;
      } else if (i === 3) {
        write(7, 3);
        write(1, 1);
        predictors[channel] = 0;
      } else {
        const code = i % 3 === 2 ? 7 : 1 + (i % 6);
        const bits = code === 7 ? Math.min(8, width + 3) : width;
        const shift = code === 7 ? 17 - bits : baseShift + code - 1;
        const magnitude = (1 << (bits - 1)) - 1;
        const negative = (i & 1) !== 0;
        write(code, 3);
        if (code === 7) write(0, 1);
        write(magnitude | (negative ? 1 << (bits - 1) : 0), bits);
        predictors[channel] += magnitude * (negative ? -1 : 1) * 2 ** shift;
      }
      for (let j = 0; j < copies; j++, i++) {
        expected[block * blockSamples + i] = predictors[i % channels];
      }
    }
    payloads.push(payload);
  }
  const lastBytes = payloads.at(-1).length;
  const start = 44 + blocks * 4;
  const bytes = new Uint8Array(start + payloads.reduce((sum, payload) => sum + payload.length, 0));
  const view = new DataView(bytes.buffer);
  view.setUint16(0, channels, true);
  view.setUint16(2, 16, true);
  view.setUint32(4, 44100, true);
  for (const [offset, value] of [
    [8, level],
    [12, Number(runs)],
    [16, blocks],
    [20, samples * 2],
    [28, samples],
    [32, blockSamples],
    [36, lastSamples],
    [40, lastBytes],
  ]) {
    view.setUint32(offset, value, true);
  }
  let offset = start;
  for (const [index, payload] of payloads.entries()) {
    view.setUint32(44 + index * 4, offset, true);
    bytes.set(payload, offset);
    offset += payload.length;
  }
  const table = new DataView(bytes.buffer, 44, blocks * 4);
  const range = {first: 0, last: blocks, sourceOffset: 0, sourceEnd: bytes.length};
  return {bytes, table, range, format: {channels, level, runs, blockSamples}, expected};
}

test('NWA 8-bit compressed streams decode as zero PCM (#38)', async () => {
  // Native validate leaf 0x734320 accepts bits=8 unconditionally; block
  // prepare (0x734298 cmp bits,0x10 / jne) skips decoders for bits != 16,
  // leaving the zero-filled output buffer untouched.
  for (const level of [0, 5]) {
    for (const channels of [1, 2]) {
      const samples = 32;
      const bytes = new Uint8Array(68);
      const view = new DataView(bytes.buffer);
      view.setUint16(0, channels, true);
      view.setUint16(2, 8, true);
      view.setUint32(4, 44100, true);
      view.setUint32(8, level, true);
      view.setUint32(16, 2, true);
      view.setUint32(20, samples, true);
      view.setUint32(28, samples, true);
      view.setUint32(32, 16, true);
      view.setUint32(36, 16, true);
      view.setUint32(40, 8, true);
      view.setUint32(44, 52, true);
      view.setUint32(48, 60, true);
      bytes.fill(0xab, 52);
      assert.deepEqual(
        decodeNwa(bytes).pcm,
        new Int16Array(samples),
        `level ${level} ch ${channels}`,
      );
      const stream = await openNwa({
        size: bytes.length,
        async read(offset, count) {
          return bytes.subarray(offset, offset + count);
        },
      });
      assert.deepEqual(await stream.read(0, samples / channels), new Int16Array(samples));
    }
  }
});

test('NWA out-of-range levels load and yield zero PCM (#70)', async () => {
  // Load leaf selects PCM vs compressed by level == -1 only (0x734157);
  // both decoders bail pre-write on unsigned level > 5 (0x7344a5 mono /
  // 0x735719 stereo) and prepare ignores the return (success 0x7342c5).
  for (const level of [6, -2]) {
    for (const channels of [1, 2]) {
      const samples = 32;
      const bytes = new Uint8Array(68);
      const view = new DataView(bytes.buffer);
      view.setUint16(0, channels, true);
      view.setUint16(2, 16, true);
      view.setUint32(4, 44100, true);
      view.setInt32(8, level, true);
      view.setUint32(16, 2, true);
      view.setUint32(20, samples * 2, true);
      view.setUint32(28, samples, true);
      view.setUint32(32, 16, true);
      view.setUint32(36, 16, true);
      view.setUint32(40, 8, true);
      view.setUint32(44, 52, true);
      view.setUint32(48, 60, true);
      bytes.fill(0xab, 52);
      assert.deepEqual(
        decodeNwa(bytes).pcm,
        new Int16Array(samples),
        `level ${level} ch ${channels}`,
      );
      const stream = await openNwa({
        size: bytes.length,
        async read(offset, count) {
          return bytes.subarray(offset, offset + count);
        },
      });
      assert.deepEqual(await stream.read(0, samples / channels), new Int16Array(samples));
    }
  }
});

test('NWA size and rate header fields are never validated (#83)', async () => {
  // Load leaf 0x734090 + validate leaf 0x734320 check only channels/bits;
  // size (file+20) and rate are copied unchecked by the wrapper (0x6f4c1f).
  const bytes = new Uint8Array(52);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 1, true);
  view.setUint16(2, 16, true);
  view.setUint32(4, 44100, true);
  view.setInt32(8, -1, true);
  view.setUint32(20, 0, true); // size field zeroed: native ignores it
  view.setUint32(28, 4, true);
  const pcmBytes = new DataView(bytes.buffer, 44, 8);
  [1000, -1000, 2000, -2000].forEach((v, i) => pcmBytes.setInt16(i * 2, v, true));
  const expected = Int16Array.of(1000, -1000, 2000, -2000);
  assert.deepEqual(decodeNwa(bytes).pcm, expected);
  const stream = await openNwa({
    size: bytes.length,
    async read(offset, count) {
      return bytes.subarray(offset, offset + count);
    },
  });
  assert.deepEqual(await stream.read(0, 4), expected);
  // Rate 0 is likewise accepted (copied unchecked).
  view.setUint32(4, 0, true);
  assert.equal(decodeNwa(bytes).rate, 0);
  assert.deepEqual(decodeNwa(bytes).pcm, expected);
});

test('NWA truncated PCM payloads trim to whole samples with zero tail (#87)', async () => {
  // Native PCM read (0x7343cc): fread result -= result % sampleBytes;
  // the output buffer tail stays zero instead of throwing.
  const header = new Uint8Array(44);
  const hv = new DataView(header.buffer);
  hv.setUint16(0, 1, true);
  hv.setUint16(2, 16, true);
  hv.setUint32(4, 44100, true);
  hv.setInt32(8, -1, true);
  hv.setUint32(28, 4, true);
  const payload = new Uint8Array(5); // 2 whole samples + 1 stray byte
  const pv = new DataView(payload.buffer);
  pv.setInt16(0, 1000, true);
  pv.setInt16(2, -1000, true);
  payload[4] = 0x7f;
  const bytes = new Uint8Array(49);
  bytes.set(header);
  bytes.set(payload, 44);
  assert.deepEqual(decodeNwa(bytes).pcm, Int16Array.of(1000, -1000, 0, 0));
  const stream = await openNwa({
    size: bytes.length,
    async read(offset, count) {
      return bytes.subarray(offset, offset + count);
    },
  });
  assert.deepEqual(await stream.read(0, 4), Int16Array.of(1000, -1000, 0, 0));
  // 8-bit short read: available frames decode, tail zero.
  const bytes8 = new Uint8Array(47);
  const hv8 = new DataView(bytes8.buffer, 0, 44);
  hv8.setUint16(0, 1, true);
  hv8.setUint16(2, 8, true);
  hv8.setUint32(4, 44100, true);
  hv8.setInt32(8, -1, true);
  hv8.setUint32(28, 4, true);
  bytes8.set([128, 255, 0], 44);
  assert.deepEqual(decodeNwa(bytes8).pcm, Int16Array.of(0, 32512, -32768, 0));
});

test('NWA WebAssembly preserves predictors, runs, and partial final blocks across batches', () => {
  for (let level = 0; level <= 5; level++)
    for (const channels of [1, 2])
      for (const runs of [false, true]) {
        const {bytes, table, range, format, expected} = fixture(channels, level, runs);
        const pcm = new Int16Array(expected.length);
        assert.equal(decodeNwaWasm(bytes, table, range, format, pcm), true);
        assert.deepEqual(pcm, expected);
        assert.deepEqual(decodeNwa(bytes).pcm, expected);
      }
});

test('seekable NWA decodes an unaligned range and keeps truncated block diagnostics', async () => {
  const {bytes, expected} = fixture(2, 5, true);
  const open = () =>
    openNwa({
      size: bytes.length,
      async read(offset, count) {
        return bytes.subarray(offset, offset + count);
      },
    });
  const stream = await open();
  const frame = 17;
  const count = stream.frames - frame;
  assert.deepEqual(await stream.read(frame, count), expected.subarray(frame * 2));
  new DataView(bytes.buffer).setUint32(40, 1, true);
  assert.throws(() => decodeNwa(bytes), /Truncated Siglus NWA predictor/);
  const truncated = await open();
  await assert.rejects(truncated.read(frame, count), /Truncated Siglus NWA predictor/);
});
