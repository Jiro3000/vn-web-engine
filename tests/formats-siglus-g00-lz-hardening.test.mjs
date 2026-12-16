import assert from 'node:assert/strict';
import test from 'node:test';
import {unpackSiglusLz, xorByteInPlace, xorCycle} from '../dist/formats/siglus/compression.js';
import {G00Image, decodeG00} from '../dist/formats/siglus/g00.js';
import {siglusLzError, unpackSiglusLzWasm} from '../dist/formats/siglus/lz-wasm.js';

const MAX_OUTPUT = 128 * 1024 * 1024;

const literal = (...data) => ({literal: true, data});
const reference = (...data) => ({literal: false, data});

function pack(tokens, size) {
  const payload = [];
  for (let offset = 0; offset < tokens.length; offset += 8) {
    const group = tokens.slice(offset, offset + 8);
    const flags = group.reduce((bits, token, index) => bits | (Number(token.literal) << index), 0);
    payload.push(flags, ...group.flatMap((token) => token.data));
  }
  return lzHeader(size, payload);
}

function lzHeader(size, body) {
  const bytes = new Uint8Array(8 + body.length);
  const header = new DataView(bytes.buffer);
  header.setUint32(0, bytes.length, true);
  header.setUint32(4, size, true);
  bytes.set(body, 8);
  return bytes;
}

function wordBytes(word) {
  return [word & 0xff, (word >>> 8) & 0xff];
}

function byteRef(distance, count) {
  return reference(...wordBytes(((distance & 0xfff) << 4) | ((count - 2) & 15)));
}

function pixelRef(distance, pixels) {
  return reference(...wordBytes(((distance >>> 2) << 4) | ((pixels - 1) & 15)));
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

/** Independent straight-line decoder used to check both production decoders. */
function naiveDecode(payload, size, pixelMode) {
  const output = new Uint8Array(size);
  let input = 0;
  let dest = 0;
  while (dest < size) {
    const flags = payload[input++];
    for (let bit = 0; bit < 8 && dest < size; bit++) {
      if (flags & (1 << bit)) {
        if (pixelMode) {
          output[dest] = payload[input++];
          output[dest + 1] = payload[input++];
          output[dest + 2] = payload[input++];
          output[dest + 3] = 255;
          dest += 4;
        } else {
          output[dest++] = payload[input++];
        }
      } else {
        const word = payload[input] | (payload[input + 1] << 8);
        input += 2;
        const distance = pixelMode ? (word >>> 4) * 4 : word >>> 4;
        let count = pixelMode ? ((word & 15) + 1) * 4 : (word & 15) + 2;
        if (dest + count > size) count = size - dest;
        if (distance === 0) {
          dest += count;
          continue;
        }
        for (let i = 0; i < count; i++) output[dest + i] = output[dest - distance + i];
        dest += count;
      }
    }
  }
  return output;
}

function generateStream(seed, size, pixelMode) {
  const next = rng(seed);
  const tokens = [];
  let dest = 0;
  const unit = pixelMode ? 4 : 1;
  while (dest < size) {
    if ((next() & 3) === 0) {
      if (pixelMode) tokens.push(literal(next() & 255, next() & 255, next() & 255));
      else tokens.push(literal(next() & 255));
      dest += unit;
      continue;
    }
    if (pixelMode) {
      const maxDistance = Math.min(Math.floor(dest / 4) * 4, 16380);
      const roll = next() & 7;
      let distance;
      if (roll === 0 || maxDistance === 0) distance = 0;
      else if (roll === 1) distance = Math.min(4, maxDistance);
      else distance = (next() % (maxDistance / 4 + 1)) * 4;
      if (distance > dest) distance = Math.floor(dest / 4) * 4;
      const pixels = 1 + (next() % 16);
      tokens.push(pixelRef(distance, pixels));
      dest += Math.min(pixels * 4, size - dest);
    } else {
      const maxDistance = Math.min(dest, 4095);
      const roll = next() & 7;
      let distance;
      if (roll === 0 || maxDistance === 0) distance = 0;
      else if (roll === 1) distance = 1;
      else distance = next() % (maxDistance + 1);
      if (distance > dest) distance = dest;
      const count = 2 + (next() % 16);
      tokens.push(byteRef(distance, count));
      dest += Math.min(count, size - dest);
    }
  }
  return pack(tokens, size);
}

function capture(fn) {
  try {
    return {value: fn()};
  } catch (error) {
    return {error: error.message};
  }
}

function assertSameOutcome(first, second) {
  if (first.error !== undefined || second.error !== undefined) {
    assert.equal(first.error, second.error);
  } else {
    assert.deepEqual(first.value, second.value);
  }
}

function makeCutBlock({width = 1, height = 1, chips = [], truncate = Infinity}) {
  const bodySize = chips.reduce((total, chip) => total + 92 + chip.w * chip.h * 4, 0);
  const full = new Uint8Array(116 + bodySize);
  const view = new DataView(full.buffer);
  view.setUint16(2, chips.length, true);
  view.setInt32(28, width, true);
  view.setInt32(32, height, true);
  let p = 116;
  for (const chip of chips) {
    view.setUint16(p, chip.left ?? 0, true);
    view.setUint16(p + 2, chip.top ?? 0, true);
    view.setUint16(p + 6, chip.w, true);
    view.setUint16(p + 8, chip.h, true);
    p += 92;
    for (let i = 0; i < chip.w * chip.h * 4; i++) full[p + i] = (i + 1) & 255;
    p += chip.w * chip.h * 4;
  }
  return full.slice(0, Math.min(full.length, truncate));
}

function makeType2Data(cuts, tableCount = cuts.length) {
  const tableEnd = 4 + cuts.length * 8;
  const total = tableEnd + cuts.reduce((sum, cut) => sum + cut.block.length, 0);
  const data = new Uint8Array(total);
  const view = new DataView(data.buffer);
  view.setInt32(0, tableCount, true);
  let offset = tableEnd;
  cuts.forEach((cut, index) => {
    view.setUint32(4 + index * 8, cut.offset ?? offset, true);
    view.setInt32(8 + index * 8, cut.length ?? cut.block.length, true);
    data.set(cut.block, offset);
    offset += cut.block.length;
  });
  return data;
}

function type2Resource(data, count = 1, width = 4, height = 3) {
  return new G00Image({type: 2, width, height, count, data});
}

test('G00 truncated fixed headers fail cleanly for lengths 0-8', () => {
  for (let length = 0; length < 5; length++) {
    assert.throws(() => decodeG00(new Uint8Array(length)), /Truncated G00 header/, `len ${length}`);
  }
  for (let length = 5; length < 9; length++) {
    const bytes = new Uint8Array(length);
    bytes[0] = 2;
    new DataView(bytes.buffer).setUint16(1, 4, true);
    new DataView(bytes.buffer).setUint16(3, 4, true);
    assert.throws(() => decodeG00(bytes), /Truncated G00 header/, `type 2 len ${length}`);
  }
  assert.throws(
    () => decodeG00(Uint8Array.of(4, 1, 0, 1, 0)),
    /Invalid range/,
    'type >= 4 keeps its sixth-byte check',
  );
  assert.equal(decodeG00(Uint8Array.of(4, 1, 0, 1, 0, 0xaa)).count, 0);
});

test('G00 type 1 rejects a truncated palette header and expands valid palettes', () => {
  assert.throws(
    () => new G00Image({type: 1, width: 1, height: 1, count: 1, data: new Uint8Array(0)}).frame(0),
    /Truncated G00 palette header/,
  );
  assert.throws(
    () => new G00Image({type: 1, width: 1, height: 1, count: 1, data: Uint8Array.of(1)}).frame(0),
    /Truncated G00 palette header/,
  );
  const outOfRange = Uint8Array.of(0, 0, 0xff);
  assert.throws(
    () => new G00Image({type: 1, width: 1, height: 1, count: 1, data: outOfRange}).frame(0),
    /Invalid G00 palette index/,
  );
  const palette = Uint8Array.of(2, 0, 1, 2, 3, 4, 5, 6, 7, 8, 0, 1);
  const image = new G00Image({type: 1, width: 2, height: 1, count: 1, data: palette});
  assert.deepEqual(image.frame(0).bgra, Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8));
  assert.deepEqual(image.rgbaFrame(0).rgba, Uint8ClampedArray.of(3, 2, 1, 4, 7, 6, 5, 8));
});

test('G00 type 2 rejects truncated cut blocks, empty cuts stay empty', () => {
  for (const length of [1, 4, 28, 115]) {
    const block = new Uint8Array(length);
    const image = type2Resource(makeType2Data([{block}]));
    assert.throws(() => image.frame(0), /Truncated G00 cut/, `cut length ${length}`);
  }
  const empty = type2Resource(makeType2Data([{block: new Uint8Array(0)}]));
  const frame = empty.frame(0);
  assert.deepEqual([frame.width, frame.height, frame.bgra.length], [1, 1, 4]);
});

test('G00 type 2 validates every chip header and pixel span before allocating', () => {
  // A huge cut with a missing chip header must fail on the header check rather
  // than allocating a 268 MB pixel buffer first.
  const hugeBlock = makeCutBlock({
    width: 65535,
    height: 1024,
    chips: [{w: 1, h: 1}],
    truncate: 116,
  });
  assert.throws(
    () => type2Resource(makeType2Data([{block: hugeBlock}])).frame(0),
    /Invalid range/,
  );
  const truncatedChip = makeCutBlock({width: 2, height: 2, chips: [{w: 1, h: 1}], truncate: 150});
  assert.throws(
    () => type2Resource(makeType2Data([{block: truncatedChip}])).frame(0),
    /Invalid range/,
  );
  const missingPixels = makeCutBlock({width: 2, height: 2, chips: [{w: 1, h: 1}], truncate: 208});
  assert.throws(
    () => type2Resource(makeType2Data([{block: missingPixels}])).frame(0),
    /Invalid range/,
  );
  const outside = makeCutBlock({
    width: 2,
    height: 2,
    chips: [{left: 2, top: 0, w: 1, h: 1}],
  });
  assert.throws(
    () => type2Resource(makeType2Data([{block: outside}])).frame(0),
    /G00 chip outside cut/,
  );
  assert.throws(
    () => type2Resource(makeType2Data([{block: makeCutBlock({width: 0, height: 1})}])).frame(0),
    /Invalid G00 dimensions/,
  );
  assert.throws(
    () =>
      type2Resource(
        makeType2Data([{block: makeCutBlock({width: 0x7fffffff, height: 2})}]),
      ).frame(0),
    /Invalid G00 dimensions/,
  );
});

test('G00 type 2 expands multiple chips with full-row and clipped paths', () => {
  const cut = makeCutBlock({
    width: 4,
    height: 2,
    chips: [
      {left: 0, top: 0, w: 4, h: 1},
      {left: 2, top: 1, w: 2, h: 1},
    ],
  });
  const view = new DataView(cut.buffer);
  view.setInt32(4, 3, true);
  view.setInt32(8, 5, true);
  view.setInt32(12, 7, true);
  view.setInt32(16, 9, true);
  view.setInt32(20, -1, true);
  view.setInt32(24, 42, true);
  const image = type2Resource(makeType2Data([{block: cut}]));
  const {bgra, ...geometry} = image.frame(0);
  assert.deepEqual(geometry, {
    width: 4,
    height: 2,
    x: 0,
    y: 0,
    centerX: -1,
    centerY: 42,
    contentBounds: [3, 5, 10, 14],
  });
  const expected = new Uint8Array(32);
  // First chip payload starts at 208, second after chip 2's header at 316.
  expected.set(cut.subarray(208, 224), 0);
  expected.set(cut.subarray(316, 324), 24);
  assert.deepEqual(bgra, expected);
});

test('G00 rejects zero, overflowing and out-of-range type 2 tables and dimensions', () => {
  for (const [width, height] of [
    [0, 1],
    [1, 0],
    [65535, 65535],
  ]) {
    for (const type of [0, 1, 2, 3]) {
      const bytes = new Uint8Array(32);
      const view = new DataView(bytes.buffer);
      view.setUint8(0, type);
      view.setUint16(1, width, true);
      view.setUint16(3, height, true);
      assert.throws(() => decodeG00(bytes), /Invalid G00 dimensions/, `type ${type} ${width}x${height}`);
    }
  }
  const extreme = new Uint8Array(9 + 8);
  const extremeView = new DataView(extreme.buffer);
  extremeView.setUint8(0, 2);
  extremeView.setUint16(1, 4, true);
  extremeView.setUint16(3, 4, true);
  extremeView.setInt32(5, 0x7fffffff, true);
  assert.throws(() => decodeG00(extreme), /Invalid range/);

  const negative = new Uint8Array(9 + 8);
  const negativeView = new DataView(negative.buffer);
  negativeView.setUint8(0, 2);
  negativeView.setUint16(1, 4, true);
  negativeView.setUint16(3, 4, true);
  negativeView.setInt32(5, -0x80000000, true);
  negativeView.setUint32(9, 8, true);
  negativeView.setUint32(13, 0, true);
  assert.equal(decodeG00(negative).count, 0);

  const block = makeCutBlock({width: 1, height: 1});
  assert.throws(
    () => type2Resource(makeType2Data([{block, offset: 9999}])).frame(0),
    /Invalid range/,
  );
  assert.throws(
    () => type2Resource(makeType2Data([{block, length: -0x80000000}])).frame(0),
    /Invalid range/,
  );
  const missingEntry = type2Resource(makeType2Data([{block}], 0));
  assert.equal(missingEntry.frame(0).width, 1);
});

test('Siglus LZSS validates truncated and impossible headers without allocating', () => {
  for (let length = 0; length < 8; length++) {
    assert.throws(() => unpackSiglusLz(new Uint8Array(length)), /Invalid Siglus LZSS header/);
    assert.throws(() => unpackSiglusLz(new Uint8Array(length), true), /Invalid Siglus LZSS header/);
  }
  assert.throws(() => unpackSiglusLz(lzHeader(MAX_OUTPUT + 1, [])), /Invalid Siglus LZSS header/);
  assert.throws(() => unpackSiglusLz(lzHeader(2, []), true), /Invalid Siglus LZSS header/);
  assert.throws(() => unpackSiglusLz(lzHeader(4, []), true), /Truncated Siglus LZSS stream/);
  assert.deepEqual(unpackSiglusLz(lzHeader(0, [])), new Uint8Array(0));
  assert.deepEqual(unpackSiglusLz(lzHeader(0, []), true), new Uint8Array(0));
  assert.throws(() => unpackSiglusLz(lzHeader(2, [])), /Truncated Siglus LZSS stream/);
  assert.deepEqual(unpackSiglusLz(pack([literal(1), literal(2)], 2)), Uint8Array.of(1, 2));
});

test('WASM LZ entry validates direct sizes and reports oversized truncated streams', () => {
  for (const bad of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER, MAX_OUTPUT + 1]) {
    assert.throws(
      () => unpackSiglusLzWasm(new Uint8Array(0), bad, false),
      /Invalid Siglus LZSS header/,
      `bad size ${bad}`,
    );
  }
  assert.throws(
    () => unpackSiglusLzWasm(new Uint8Array(0), 65537, true),
    /Invalid Siglus LZSS header/,
  );
  assert.equal(unpackSiglusLzWasm(new Uint8Array(0), 64, false), undefined);
  assert.equal(unpackSiglusLzWasm(new Uint8Array(0), 64, true), undefined);
  assert.throws(
    () => unpackSiglusLzWasm(new Uint8Array(0), 65536, false),
    /Truncated Siglus LZSS stream/,
  );
  assert.throws(
    () => unpackSiglusLzWasm(new Uint8Array(0), MAX_OUTPUT, true),
    /Truncated Siglus LZSS stream/,
  );
});

test('oversized LZ outputs report the precise token error before any buffer allocation', () => {
  const cases = [
    [[], false, /Truncated Siglus LZSS stream/],
    [[0x01], false, /Truncated Siglus LZSS literal/],
    [[0x00], false, /Truncated Siglus LZSS reference/],
    [[0x00, 0x10, 0x00], false, /Invalid Siglus LZSS reference/],
    [[], true, /Truncated Siglus LZSS stream/],
    [[0x01, 1, 2], true, /Truncated Siglus LZSS literal/],
    [[0x00, 0x01], true, /Truncated Siglus LZSS reference/],
    [[0x00, 0x10, 0x00], true, /Invalid Siglus LZSS reference/],
  ];
  for (const [body, pixelMode, expected] of cases) {
    for (const size of [65536, MAX_OUTPUT]) {
      if (pixelMode && size % 4) continue;
      const bytes = lzHeader(size, body);
      assert.throws(() => unpackSiglusLz(bytes, pixelMode), expected);
      assert.throws(
        () => unpackSiglusLzWasm(bytes.subarray(8), size, pixelMode),
        expected,
      );
    }
  }
  assert.equal(siglusLzError(Uint8Array.of(0x01, 65), 1, false), '');
  assert.equal(siglusLzError(Uint8Array.of(0x01), 1, false), 'Truncated Siglus LZSS literal');
});

test('Siglus LZSS rejects out-of-bounds back-references in byte and pixel modes', () => {
  const byteCases = [
    // Literal 'A' then a distance-2 reference at dest 1.
    [pack([literal(65), reference(0x20, 0)], 4), /Invalid Siglus LZSS reference/],
    // Distance 1 with no history.
    [pack([reference(0x10, 0)], 4), /Invalid Siglus LZSS reference/],
  ];
  for (const [bytes, error] of byteCases) {
    assert.throws(() => unpackSiglusLz(bytes), error);
    const payload = new Uint8Array(4000);
    payload.set(bytes.subarray(8));
    assert.throws(() => unpackSiglusLz(lzHeader(65536, payload)), error);
    assert.throws(() => unpackSiglusLzWasm(payload, 65536, false), error);
  }
  const pixelCases = [
    [pack([literal(1, 2, 3), pixelRef(8, 2)], 8), /Invalid Siglus LZSS reference/],
    [pack([pixelRef(4, 1)], 4), /Invalid Siglus LZSS reference/],
  ];
  for (const [bytes, error] of pixelCases) {
    assert.throws(() => unpackSiglusLz(bytes, true), error);
    const payload = new Uint8Array(2200);
    payload.set(bytes.subarray(8));
    assert.throws(() => unpackSiglusLz(lzHeader(65536, payload), true), error);
    assert.throws(() => unpackSiglusLzWasm(payload, 65536, true), error);
  }
  // Exact distance == dest is valid and repeats from output offset zero.
  const byteValid = pack([literal(65), byteRef(1, 3)], 4);
  assert.deepEqual(unpackSiglusLz(byteValid), Uint8Array.of(65, 65, 65, 65));
  const pixelValid = pack([literal(1, 2, 3), pixelRef(4, 2)], 12);
  const expected = Uint8Array.of(1, 2, 3, 255, 1, 2, 3, 255, 1, 2, 3, 255);
  assert.deepEqual(unpackSiglusLz(pixelValid, true), expected);
});

test('deterministic byte-mode fuzz matches JS, WASM and the reference decoder', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const small = generateStream(seed, 32768, false);
    assert.deepEqual(
      unpackSiglusLz(small),
      naiveDecode(small.subarray(8), 32768, false),
      `JS byte seed ${seed}`,
    );
    const large = generateStream(seed + 100, 65536, false);
    const expected = naiveDecode(large.subarray(8), 65536, false);
    assert.deepEqual(unpackSiglusLz(large), expected, `JS/accelerated byte seed ${seed}`);
    assert.deepEqual(
      unpackSiglusLzWasm(large.subarray(8), 65536, false),
      expected,
      `WASM byte seed ${seed}`,
    );
  }
});

test('deterministic pixel-mode fuzz matches JS, WASM and the reference decoder', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const small = generateStream(seed, 32768, true);
    assert.deepEqual(
      unpackSiglusLz(small, true),
      naiveDecode(small.subarray(8), 32768, true),
      `JS pixel seed ${seed}`,
    );
    const large = generateStream(seed + 100, 65536, true);
    const expected = naiveDecode(large.subarray(8), 65536, true);
    assert.deepEqual(unpackSiglusLz(large, true), expected, `JS/accelerated pixel seed ${seed}`);
    assert.deepEqual(
      unpackSiglusLzWasm(large.subarray(8), 65536, true),
      expected,
      `WASM pixel seed ${seed}`,
    );
  }
});

test('corrupted and truncated large payloads fail identically through every LZ entry', () => {
  const next = rng(0x51a7);
  for (const pixelMode of [false, true]) {
    const base = generateStream(77, 65536, pixelMode);
    const body = base.subarray(8);
    const variants = [];
    for (const cut of [0, 1, 2, 5, 11, body.length - 1, body.length >> 1]) {
      variants.push(body.slice(0, Math.max(0, cut)));
    }
    for (let i = 0; i < 8; i++) {
      const mutated = body.slice();
      const at = next() % mutated.length;
      mutated[at] = mutated[at] ^ (1 + (next() & 255));
      variants.push(mutated);
    }
    for (const payload of variants) {
      const bytes = lzHeader(65536, payload);
      const js = capture(() => unpackSiglusLz(bytes, pixelMode));
      const wasm = capture(() => unpackSiglusLzWasm(payload, 65536, pixelMode));
      assertSameOutcome(js, wasm);
      if (!js.error) {
        assert.deepEqual(js.value, naiveDecode(bytes.subarray(8), 65536, pixelMode));
      }
    }
  }
});

test('xorCycle validates starts, normalizes negative phases and matches bytewise XOR', () => {
  for (const start of [NaN, Infinity, -Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(
      () => xorCycle(new Uint8Array(8), Uint8Array.of(1, 2, 3, 4), start),
      /Invalid Siglus XOR cycle start/,
    );
    assert.throws(
      () => xorCycle(new Uint8Array(8), Uint8Array.of(7), start),
      /Invalid Siglus XOR cycle start/,
    );
  }
  // An empty key remains a no-op.
  xorCycle(Uint8Array.of(1, 2), new Uint8Array(0), NaN);

  const next = rng(0xc0ffee);
  for (const keyLength of [1, 2, 3, 4, 5, 8, 12, 16]) {
    const key = Uint8Array.from({length: keyLength}, (_, i) => (i * 37 + 11) & 255);
    for (let iteration = 0; iteration < 10; iteration++) {
      const offset = next() & 3;
      const length = next() % 140;
      const backing = Uint8Array.from({length: offset + length + 4}, (_, i) => i & 255);
      const bytes = backing.subarray(offset, offset + length);
      const start = (next() % 2001) - 1000;
      const phase = ((start % keyLength) + keyLength) % keyLength;
      const expected = bytes.map((byte, i) => byte ^ key[(i + phase) % keyLength]);
      xorCycle(bytes, key, start);
      assert.deepEqual(bytes, expected, `key ${keyLength} start ${start} offset ${offset}`);
      assert.equal(backing[offset + length], (offset + length) & 255);
    }
  }
  for (const key of [0, 1, 0x7f, 0x80, 0xff]) {
    for (const offset of [0, 1, 2, 3]) {
      const bytes = new Uint8Array(offset + 31).fill(0x5a).subarray(offset);
      const expected = new Uint8Array(31).fill(0x5a ^ key);
      xorByteInPlace(bytes, key);
      assert.deepEqual(bytes, expected);
    }
  }
});
