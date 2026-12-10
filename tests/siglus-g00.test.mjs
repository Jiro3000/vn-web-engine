import assert from 'node:assert/strict';
import test from 'node:test';
import {unpackSiglusLz, xorCycle} from '../dist/formats/siglus/compression.js';
import {G00Image, decodeG00} from '../dist/formats/siglus/g00.js';
import {unpackSiglusLzWasm} from '../dist/formats/siglus/lz-wasm.js';

const literal = (...data) => ({literal: true, data});
const reference = (...data) => ({literal: false, data});

function pack(tokens, size) {
  const payload = [];
  for (let offset = 0; offset < tokens.length; offset += 8) {
    const group = tokens.slice(offset, offset + 8);
    const flags = group.reduce((bits, token, index) => bits | (Number(token.literal) << index), 0);
    payload.push(flags, ...group.flatMap((token) => token.data));
  }
  const bytes = new Uint8Array(8 + payload.length);
  const header = new DataView(bytes.buffer);
  header.setUint32(0, bytes.length, true);
  header.setUint32(4, size, true);
  bytes.set(payload, 8);
  return bytes;
}

test('Siglus LZSS preserves overlapping byte runs and clamps the final reference to the output', () => {
  const tokens = [literal(17), literal(29), literal(47), reference(0x3f, 0)];
  // These nonoverlapping short copies deliberately change the period before the long run.
  tokens.push(reference(0x60, 0), literal(97));
  const size = 65536;
  for (let output = 23; output < size; output += 17) tokens.push(reference(0x1f, 0));
  const bytes = pack(tokens, size);
  const expected = new Uint8Array(size).fill(97);
  expected.set(Uint8Array.from({length: 20}, (_, i) => [17, 29, 47][i % 3]));
  expected.set([47, 17], 20);
  assert.deepEqual(unpackSiglusLzWasm(bytes.subarray(8), size, false), expected);
  assert.deepEqual(unpackSiglusLz(bytes), expected);
});

test('G00 type 0 uses pixel runs and retains opaque BGRA after transferring the decoded resource', () => {
  const width = 128;
  const height = 128;
  const tokens = [literal(3, 7, 11), literal(13, 17, 19), literal(23, 29, 31)];
  for (let count = 3; count < width * height; count += 16) tokens.push(reference(0x3f, 0));
  const packed = pack(tokens, width * height * 4);
  const bytes = new Uint8Array(5 + packed.length);
  const header = new DataView(bytes.buffer);
  header.setUint16(1, width, true);
  header.setUint16(3, height, true);
  bytes.set(packed, 5);

  const resource = decodeG00(bytes);
  const transferred = structuredClone(resource, {transfer: [resource.data.buffer]});
  assert.equal(resource.data.byteLength, 0);
  const frame = new G00Image(transferred).frame(0);
  assert.deepEqual(
    [frame.width, frame.height, frame.centerX, frame.centerY],
    [width, height, 0, 0],
  );
  const period = Uint8Array.of(3, 7, 11, 255, 13, 17, 19, 255, 23, 29, 31, 255);
  const expected = Uint8Array.from(
    {length: frame.bgra.length},
    (_, i) => period[i % period.length],
  );
  assert.deepEqual(frame.bgra, expected);
  assert.deepEqual(new G00Image(bytes).frame(0).bgra, expected);
  const rgba = new G00Image(transferred).rgbaFrame(0).rgba;
  assert.deepEqual(
    rgba.subarray(0, 12),
    Uint8ClampedArray.of(11, 7, 3, 255, 19, 17, 13, 255, 31, 29, 23, 255),
  );
});

test('G00 expands clipped Type 2 chip rows directly to RGBA and zeroes the unused area', () => {
  const offset = 13;
  const cut = new Uint8Array(116 + 92 + 16);
  const header = new DataView(cut.buffer);
  header.setUint16(2, 1, true);
  header.setInt32(20, -7, true);
  header.setInt32(28, 4, true);
  header.setInt32(32, 3, true);
  header.setUint16(116, 1, true);
  header.setUint16(118, 1, true);
  header.setUint16(122, 2, true);
  header.setUint16(124, 2, true);
  cut.set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16], 208);
  const data = new Uint8Array(offset + cut.length);
  const table = new DataView(data.buffer);
  table.setUint32(0, 1, true);
  table.setUint32(4, offset, true);
  table.setInt32(8, -cut.length, true);
  data.set(cut, offset);
  const image = new G00Image({type: 2, width: 4, height: 3, count: 1, data});
  const {rgba, ...geometry} = image.rgbaFrame(0);
  const {bgra, ...nativeGeometry} = image.frame(0);
  assert.deepEqual(geometry, nativeGeometry);
  const expected = new Uint8ClampedArray(48);
  expected.set([3, 2, 1, 4, 7, 6, 5, 8], 20);
  expected.set([11, 10, 9, 12, 15, 14, 13, 16], 36);
  assert.deepEqual(rgba, expected);
  assert.deepEqual(bgra.subarray(20, 28), cut.subarray(208, 216));
});

test('wordwise cyclic XOR preserves phase at unaligned offsets and trailing bytes', () => {
  const key = Uint8Array.from({length: 12}, (_, i) => (17 * i + 3) & 255);
  for (let offset = 0; offset < 4; offset++) {
    for (let start = 0; start < key.length; start++) {
      const backing = Uint8Array.from({length: 69}, (_, i) => i);
      const bytes = backing.subarray(offset, offset + 61);
      const expected = bytes.map((byte, i) => byte ^ key[(i + start) % key.length]);
      xorCycle(bytes, key, start);
      assert.deepEqual(bytes, expected);
      assert.equal(backing[offset + bytes.length], offset + bytes.length);
    }
  }
});

test('Siglus LZSS byte mode: distance 0 self-copy and packedSize mismatch (#27)', () => {
  // Native byte leaf 0x7338b0 never reads the packedSize dword and treats
  // distance 0 as rep-movsb onto itself (bytes unchanged, dst advances).
  const tokens = [literal(65), literal(66), literal(67), reference(0, 0), literal(68)];
  while (tokens.length <= 8) tokens.push(reference(0x1f, 0));
  for (const size of [64, 65536]) {
    const expected = new Uint8Array(size).fill(68);
    expected.set([65, 66, 67, 0, 0], 0);
    // Pad to exact size with distance-1 references (count 17 each, clamped).
    const fillTokens = [...tokens];
    for (let out = 6; out < size; out += 17) fillTokens.push(reference(0x1f, 0));
    const packed = pack(fillTokens, size);
    assert.deepEqual(unpackSiglusLz(packed), expected, `distance-0 decode size ${size}`);
    if (size >= 65536)
      assert.deepEqual(
        unpackSiglusLzWasm(packed.subarray(8), size, false),
        expected,
        `wasm size ${size}`,
      );
    const mismatched = packed.slice();
    new DataView(mismatched.buffer).setUint32(0, mismatched.length + 999, true);
    assert.deepEqual(unpackSiglusLz(mismatched), expected, `packedSize ignored size ${size}`);
  }
});

test('Siglus LZSS pixel mode: distance 0 self-copy and packedSize mismatch (#29)', () => {
  // Pixel leaf 0x6f2400 (G00 type 0 via caller 0x6f1420): only orgSize at
  // [ecx+4] is read (0x6f240a); distance-0 rep movsd (0x6f2467) advances dst.
  const tokens = [literal(1, 2, 3), reference(0, 0), literal(9, 9, 9), literal(8, 8, 8)];
  const small = pack(tokens, 16);
  assert.deepEqual(
    unpackSiglusLz(small, true),
    Uint8Array.of(1, 2, 3, 255, 0, 0, 0, 0, 9, 9, 9, 255, 8, 8, 8, 255),
    'pixel distance-0 leaves zero-fill pixel unchanged',
  );
  const mismatched = small.slice();
  new DataView(mismatched.buffer).setUint32(0, mismatched.length + 999, true);
  assert.deepEqual(
    unpackSiglusLz(mismatched, true),
    unpackSiglusLz(small, true),
    'pixel packedSize ignored',
  );

  const bigTokens = [literal(1, 2, 3), reference(0, 0), literal(9, 9, 9)];
  for (let out = 12; out < 65536; out += 64) bigTokens.push(reference(0x1f, 0));
  const big = pack(bigTokens, 65536);
  const expectedBig = new Uint8Array(65536);
  expectedBig.set([1, 2, 3, 255, 0, 0, 0, 0], 0);
  for (let i = 8; i < 65536; i += 4) expectedBig.set([9, 9, 9, 255], i);
  assert.deepEqual(unpackSiglusLz(big, true), expectedBig, 'pixel distance-0 wasm path');
  assert.deepEqual(
    unpackSiglusLzWasm(big.subarray(8), 65536, true),
    expectedBig,
    'pixel distance-0 direct wasm',
  );
});

test('Siglus LZSS rejects the same malformed tokens in JavaScript and WebAssembly', () => {
  for (const [tokens, error] of [
    [[], /Truncated Siglus LZSS stream/],
    [[literal()], /Truncated Siglus LZSS literal/],
    [[reference(0x10)], /Truncated Siglus LZSS reference/],
    // Distance 0 is a native self-copy (leaf 0x7338b0 rep movsb onto itself):
    // a lone reference(0,0) advances 2 bytes, then the next flag bit's
    // reference word is missing.
    [[reference(0, 0)], /Truncated Siglus LZSS reference/],
    [[reference(0x10, 0)], /Invalid Siglus LZSS reference/],
  ]) {
    for (const size of [64, 65536]) {
      assert.throws(() => unpackSiglusLz(pack(tokens, size)), error);
    }
  }
});

test('G00 type >= 4 loads as an empty resource (#82)', () => {
  // Native file-set leaf 0x6f1150 equality chain (0/1/2/3): every other
  // type byte returns success with an untouched (zero) cut vector.
  const bytes = Uint8Array.of(4, 1, 0, 1, 0, 0xaa);
  const decoded = decodeG00(bytes);
  assert.equal(decoded.type, 4);
  assert.equal(decoded.count, 0);
  const image = new G00Image(bytes);
  assert.equal(image.count, 0);
  assert.throws(() => image.frame(0), /Invalid G00 frame 0/);
  assert.equal(decodeG00(Uint8Array.of(255, 2, 0, 2, 0, 0xaa)).count, 0, 'type 255 identical');
});

test('Wave-6 Batch 9 (#176): G00 Type 0 trailing padding and Type 2 inner cut-table count & signed outer count', () => {
  // Type 0: decompressed buffer larger than width*height*4 copies first size bytes cleanly (0x6f1476..0x6f1507)
  const padded = new Uint8Array(24); // 2x2x4 = 16 bytes + 8 bytes trailing padding
  padded.set([10, 20, 30, 255, 40, 50, 60, 255], 0);
  const img0 = new G00Image({type: 0, width: 2, height: 2, count: 1, data: padded});
  const f0 = img0.frame(0);
  assert.equal(f0.bgra.length, 16);
  assert.deepEqual([...f0.bgra.subarray(0, 8)], [10, 20, 30, 255, 40, 50, 60, 255]);
  assert.equal(img0.rgbaFrame(0).rgba.length, 16);

  // Type 2: index >= inner tableCount (dword [data+0]) returns 1x1 empty cut instead of reading garbage (0x6f11fa)
  const data2 = new Uint8Array(20);
  const dv2 = new DataView(data2.buffer);
  dv2.setInt32(0, 1, true); // only 1 cut in inner table
  dv2.setUint32(4, 0, true);
  dv2.setInt32(8, 0, true);
  dv2.setUint32(12, 999999, true); // garbage for cut 1
  dv2.setInt32(16, 999999, true);
  const img2 = new G00Image({type: 2, width: 4, height: 4, count: 2, data: data2});
  const emptyCut = img2.frame(1);
  assert.deepEqual([emptyCut.width, emptyCut.height, emptyCut.bgra.length], [1, 1, 4]);

  // Type 2: negative signed outer count clamps to 0 cuts (0x6f1186/0x6f11e7)
  const negHeader = new Uint8Array(17);
  const nhv = new DataView(negHeader.buffer);
  nhv.setUint8(0, 2);
  nhv.setUint16(1, 4, true);
  nhv.setUint16(3, 4, true);
  nhv.setInt32(5, -3, true); // negative outer cut count
  // minimal valid LZ block at offset 9: packedSize=8, orgSize=0
  nhv.setUint32(9, 8, true);
  nhv.setUint32(13, 0, true);
  assert.equal(decodeG00(negHeader).count, 0);
});
