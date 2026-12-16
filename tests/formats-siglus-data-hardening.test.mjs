import assert from 'node:assert/strict';
import test from 'node:test';
import {SiglusDbs} from '../dist/formats/siglus/dbs.js';
import {parseCgTable} from '../dist/formats/siglus/cgtable.js';
import {readGan} from '../dist/formats/siglus/gan.js';
import {readSiglusToneCurves} from '../dist/formats/siglus/tonecurve.js';
import {SiglusScenePack} from '../dist/formats/siglus/scene-pack.js';
import {
  cgmXor,
  configXor,
  dbsMask,
  easySourceXor,
  imageXor,
  keySeed,
  lastSourceXor,
  maskSourceXor,
  nameSourceXor,
  sceneXor,
} from '../dist/formats/siglus/tables.js';
import {unpackSiglusLz, xorCycle} from '../dist/formats/siglus/compression.js';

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

function words(...values) {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((value, index) => view.setInt32(index * 4, value | 0, true));
  return out;
}

function literalLz(raw) {
  const body = [];
  for (let i = 0; i < raw.length; i += 8) {
    body.push(0xff);
    for (let j = 0; j < 8 && i + j < raw.length; j++) body.push(raw[i + j]);
  }
  const stream = new Uint8Array(8 + body.length);
  const view = new DataView(stream.buffer);
  view.setUint32(0, stream.length, true);
  view.setUint32(4, raw.length, true);
  stream.set(body, 8);
  return stream;
}

function utf16le(text) {
  return Uint8Array.from(Buffer.from(text, 'utf16le'));
}

// ---------------------------------------------------------------------------
// DBS
// ---------------------------------------------------------------------------

function canonicalDbsPlain() {
  const rowIdsOff = 28;
  const colHdrOff = rowIdsOff + 8;
  const dataOff = colHdrOff + 16;
  const strOff = dataOff + 16;
  const strings = Uint8Array.from([
    ...Buffer.from('Alpha\0', 'utf16le'),
    ...Buffer.from('Beta\0', 'utf16le'),
  ]);
  const plain = new Uint8Array(Math.ceil((strOff + strings.length) / 4) * 4);
  const view = new DataView(plain.buffer);
  view.setUint32(4, 2, true); // rowCount
  view.setUint32(8, 2, true); // columnCount
  view.setUint32(12, rowIdsOff, true);
  view.setUint32(16, colHdrOff, true);
  view.setUint32(20, dataOff, true);
  view.setUint32(24, strOff, true);
  view.setInt32(rowIdsOff, 100, true);
  view.setInt32(rowIdsOff + 4, 200, true);
  view.setInt32(colHdrOff, 10, true);
  view.setUint32(colHdrOff + 4, 0x53, true); // 'S'
  view.setInt32(colHdrOff + 8, 20, true);
  view.setUint32(colHdrOff + 12, 0x56, true); // 'V'
  view.setUint32(dataOff, 0, true); // row 0 string rel
  view.setInt32(dataOff + 4, 111, true);
  view.setUint32(dataOff + 8, 12, true); // row 1 string rel ("Beta")
  view.setInt32(dataOff + 12, 222, true);
  plain.set(strings, strOff);
  return plain;
}

function packDbsPlain(plain, encoding = 1) {
  const body = new Uint8Array(Math.ceil(plain.length / 4) * 4);
  body.set(plain);
  const view = new DataView(body.buffer);
  for (let i = 0; i < body.length / 4; i++) {
    const row = Math.floor(i / 16);
    const col = i % 16;
    const key = dbsMask[(row % 5) * 5 + (col % 5)] >= 0x80 ? 0x7190c70e : 0x499bf135;
    view.setUint32(i * 4, (view.getUint32(i * 4, true) ^ key) >>> 0, true);
  }
  const outer = literalLz(body);
  const outerView = new DataView(outer.buffer);
  for (let i = 0; i + 4 <= outer.length; i += 4) {
    outerView.setUint32(i, (outerView.getUint32(i, true) ^ 0x89f4622d) >>> 0, true);
  }
  const raw = new Uint8Array(4 + outer.length);
  new DataView(raw.buffer).setUint32(0, encoding, true);
  raw.set(outer, 4);
  return raw;
}

test('DBS rejects truncated outer/unpacked headers without DataView overreads', () => {
  assert.throws(() => new SiglusDbs(new Uint8Array(0)), /Truncated Siglus DBS file/);
  assert.throws(() => new SiglusDbs(new Uint8Array(7)), /Truncated Siglus DBS file/);
  assert.throws(
    () => new SiglusDbs(packDbsPlain(new Uint8Array(12))),
    /Truncated Siglus DBS header/,
  );
  assert.throws(
    () => new SiglusDbs(packDbsPlain(new Uint8Array(24))),
    /Truncated Siglus DBS header/,
  );
});

test('DBS rejects huge/negative row and column counts and truncated tables', () => {
  for (const mutate of [
    (view) => view.setInt32(4, 0x7fffffff, true),
    (view) => view.setInt32(8, 0x7fffffff, true),
    (view) => view.setUint32(12, 0xffffffff, true),
    (view) => view.setUint32(16, 0xffffffff, true),
    (view) => view.setUint32(20, 0xffffff00, true),
  ]) {
    const plain = canonicalDbsPlain();
    mutate(new DataView(plain.buffer));
    assert.throws(() => new SiglusDbs(packDbsPlain(plain)), /Truncated Siglus DBS/);
  }

  const shortData = canonicalDbsPlain().slice(0, 56);
  const shortView = new DataView(shortData.buffer);
  shortView.setUint32(24, 56, true);
  assert.throws(() => new SiglusDbs(packDbsPlain(shortData)), /Truncated Siglus DBS data table/);

  const negRows = canonicalDbsPlain();
  new DataView(negRows.buffer).setInt32(4, -1, true);
  const rowsDb = new SiglusDbs(packDbsPlain(negRows));
  assert.equal(rowsDb.hasRow(100), false);
  assert.equal(rowsDb.checkColumn(10), 2, 'columns still parse with negative rowCount');
  assert.equal(rowsDb.getNum(100, 20), 0);
  assert.equal(rowsDb.getStr(100, 10), '');
  assert.equal(rowsDb.findNum(20, 111), -1);

  const negCols = canonicalDbsPlain();
  new DataView(negCols.buffer).setInt32(8, -1, true);
  const colsDb = new SiglusDbs(packDbsPlain(negCols));
  assert.equal(colsDb.hasRow(100), true);
  assert.equal(colsDb.checkColumn(10), 0);
  assert.equal(colsDb.findStr(10, 'Alpha', true), -1);
});

test('DBS string decoding stays in bounds for malformed offsets and unterminated pools', () => {
  const badPool = canonicalDbsPlain();
  new DataView(badPool.buffer).setUint32(24, 0xffffffff, true);
  const dbBadPool = new SiglusDbs(packDbsPlain(badPool));
  assert.equal(dbBadPool.getStr(100, 10), '');
  assert.equal(dbBadPool.findStr(10, 'Alpha', true), -1);

  const badRel = canonicalDbsPlain();
  new DataView(badRel.buffer).setUint32(52, 0xffffffff, true);
  const dbBadRel = new SiglusDbs(packDbsPlain(badRel));
  assert.equal(dbBadRel.getStr(100, 10), '');

  const single = (stringBytes, encoding) => {
    const rowIdsOff = 28;
    const colHdrOff = 32;
    const dataOff = 40;
    const strOff = 44;
    const plain = new Uint8Array(Math.ceil((strOff + stringBytes.length) / 4) * 4);
    const view = new DataView(plain.buffer);
    view.setUint32(4, 1, true);
    view.setUint32(8, 1, true);
    view.setUint32(12, rowIdsOff, true);
    view.setUint32(16, colHdrOff, true);
    view.setUint32(20, dataOff, true);
    view.setUint32(24, strOff, true);
    view.setInt32(rowIdsOff, 7, true);
    view.setInt32(colHdrOff, 1, true);
    view.setUint32(colHdrOff + 4, 0x53, true);
    view.setUint32(dataOff, 0, true);
    plain.set(stringBytes, strOff);
    return new SiglusDbs(packDbsPlain(plain, encoding));
  };
  assert.equal(single(utf16le('Hi'), 1).getStr(7, 1), 'Hi', 'unterminated UTF-16 pool');
  assert.equal(single(Uint8Array.from([0x41, 0x42, 0x43, 0x44]), 0).getStr(7, 1), 'ABCD');
  // Trailing CP932 lead byte at the end of the pool decodes alone, never overreads.
  assert.equal(
    single(Uint8Array.from([0x41, 0x81, 0, 0]), 0)
      .getStr(7, 1)
      .startsWith('A'),
    true,
  );
});

test('DBS prototype methods stay safe on manually malformed instances', () => {
  const bytes = new Uint8Array(8);
  const dbs = Object.create(SiglusDbs.prototype);
  Object.assign(dbs, {
    bytes,
    view: new DataView(bytes.buffer),
    rowIds: [1],
    columns: [
      {id: 5, type: 'S', typeCode: 0x53},
      {id: 6, type: 'V', typeCode: 0x56},
    ],
    rowCount: 1000000,
    columnCount: 2,
    dataOffset: 100,
    stringOffset: 0,
    encodingType: 1,
  });
  assert.equal(dbs.getNum(1, 6), 0);
  assert.equal(dbs.getStr(1, 5), '');
  assert.equal(dbs.findNum(6, 0), -1);
  assert.equal(dbs.findStr(5, '', false), -1);
});

test('DBS deterministic mutation fuzz never escapes as a raw DataView range error', () => {
  const next = rng(0xd6b5);
  for (let iteration = 0; iteration < 80; iteration++) {
    const length = next() % 180;
    const plain = new Uint8Array(length);
    for (let i = 0; i < plain.length; i++) plain[i] = next() & 0xff;
    // Seed recognizable header fields often enough to exercise table validation.
    if (plain.length >= 28 && next() & 1) {
      const view = new DataView(plain.buffer);
      view.setInt32(4, (next() % 5) - 1, true);
      view.setInt32(8, (next() % 5) - 1, true);
      view.setUint32(12, next() % 64, true);
      view.setUint32(16, next() % 64, true);
      view.setUint32(20, next() % 64, true);
      view.setUint32(24, next() % 64, true);
    }
    let dbs;
    try {
      dbs = new SiglusDbs(packDbsPlain(plain, next() & 1));
    } catch (error) {
      assert.ok(error instanceof Error);
      assert.doesNotMatch(error.message, /Offset is outside the bounds/);
      continue;
    }
    assert.equal(typeof dbs.hasRow(next() | 0), 'boolean');
    assert.ok([0, 1, 2].includes(dbs.checkColumn(next() | 0)));
    assert.equal(typeof dbs.getNum(next() | 0, next() | 0), 'number');
    assert.equal(typeof dbs.getStr(next() | 0, next() | 0), 'string');
    assert.equal(typeof dbs.findNum(next() | 0, next() | 0), 'number');
    assert.equal(typeof dbs.findStr(next() | 0, ''), 'number');
    assert.ok(Number.isInteger(dbs.findNum(1, 0)) || dbs.findNum(1, 0) === -1);
  }
});

// ---------------------------------------------------------------------------
// CGTABLE
// ---------------------------------------------------------------------------

function cgmHeader(magic, count, flag = 0) {
  const bytes = new Uint8Array(32);
  bytes.set(Buffer.from(magic, 'latin1'));
  const view = new DataView(bytes.buffer);
  view.setInt32(16, count, true);
  view.setInt32(20, flag, true);
  return bytes;
}

function cgmRecord(name, flagNo, codes = [], stride = 60) {
  const out = new Uint8Array(stride);
  out.set(Buffer.from(name, 'latin1').subarray(0, 32));
  const view = new DataView(out.buffer);
  view.setInt32(32, flagNo, true);
  if (stride === 60) {
    codes.forEach((code, index) => view.setInt32(36 + index * 4, code, true));
    view.setInt32(56, codes.length, true);
  }
  return out;
}

test('CGTABLE rejects truncated headers, unsupported magic and invalid counts', () => {
  for (let length = 0; length < 32; length++) {
    assert.throws(() => parseCgTable(new Uint8Array(length)), /Truncated Siglus CGTABLE header/);
  }
  assert.throws(() => parseCgTable(cgmHeader('CGTABLEX', 0)), /Unsupported Siglus CGTABLE magic/);
  assert.throws(() => parseCgTable(cgmHeader('NOPE', 1)), /Unsupported Siglus CGTABLE magic/);
  assert.throws(
    () => parseCgTable(Uint8Array.from([...cgmHeader('CGTABLE', 1_000_001)])),
    /Invalid Siglus CGTABLE count/,
  );
  assert.throws(
    () => parseCgTable(Uint8Array.from([...cgmHeader('CGTABLE2', 0x7fffffff)])),
    /Invalid Siglus CGTABLE count/,
  );
  for (const magic of ['CGTABLE', 'CGTABLE2']) {
    for (const count of [0, -1, -2147483648]) {
      const parsed = parseCgTable(cgmHeader(magic, count, 1));
      assert.deepEqual(parsed.entries, []);
      assert.equal(parsed.byName.size, 0);
    }
  }
});

test('CGTABLE handles truncated payloads and clamps malformed v2 code counts', () => {
  assert.throws(
    () => parseCgTable(Uint8Array.from([...cgmHeader('CGTABLE', 1), ...new Uint8Array(35)])),
    /Truncated Siglus CGTABLE payload/,
  );
  assert.throws(
    () => parseCgTable(Uint8Array.from([...cgmHeader('CGTABLE', 1, 1), 1, 2, 3, 4])),
    /Invalid Siglus LZSS header/,
  );
  // header[20]===0 XOR+LZSS payload whose orgSize is shorter than one record
  // must unpack and fail the payload length check, not parse encrypted bytes raw.
  const shortOrg = new Uint8Array(32 + 40);
  shortOrg.set(cgmHeader('CGTABLE', 1, 0));
  const shortPayload = shortOrg.subarray(32);
  const spv = new DataView(shortOrg.buffer, 32, 40);
  spv.setUint32(0, 40, true); // packSize === payload length
  spv.setUint32(4, 10, true); // orgSize < stride (36)
  shortOrg[40] = 0xff;
  for (let i = 0; i < 10; i++) shortOrg[41 + i] = i;
  xorCycle(shortPayload, cgmXor);
  assert.throws(() => parseCgTable(shortOrg), /Truncated Siglus CGTABLE payload/);
  const negativeCount = cgmRecord('Negative', 5);
  new DataView(negativeCount.buffer).setInt32(36, 11, true);
  new DataView(negativeCount.buffer).setInt32(56, -9, true);
  const parsedNegative = parseCgTable(
    Uint8Array.from([...cgmHeader('CGTABLE2', 1), ...negativeCount]),
  );
  assert.deepEqual(parsedNegative.entries, [{name: 'Negative', flagNo: 5, codes: []}]);

  const hugeCount = cgmRecord('Huge', 7, [1, 2, 3, 4, 5]);
  new DataView(hugeCount.buffer).setInt32(56, 999, true);
  const parsedHuge = parseCgTable(Uint8Array.from([...cgmHeader('CGTABLE2', 1), ...hugeCount]));
  assert.deepEqual(parsedHuge.entries[0].codes, [1, 2, 3, 4, 5]);

  const fullName = new Uint8Array(60);
  fullName.fill(0xff, 0, 32);
  new DataView(fullName.buffer).setInt32(32, -4, true);
  const parsedName = parseCgTable(
    Uint8Array.from([...cgmHeader('CGTABLE', 1), ...fullName.subarray(0, 36)]),
  );
  assert.equal(parsedName.entries[0].name.length, 32);
  assert.equal(parsedName.entries[0].flagNo, -4);
});

test('CGTABLE deterministic mutation fuzz always returns a structured table or throws Error', () => {
  const next = rng(0xc6a7);
  const seeds = [
    Uint8Array.from([...cgmHeader('CGTABLE', 1), ...cgmRecord('ev01', 10, [], 36)]),
    Uint8Array.from([
      ...cgmHeader('CGTABLE2', 2),
      ...cgmRecord('ev02', 20, [3, 4]),
      ...cgmRecord('ev03', 30, []),
    ]),
  ];
  for (let iteration = 0; iteration < 80; iteration++) {
    const seed = seeds[iteration % seeds.length].slice();
    let bytes;
    if (next() % 4 === 0) {
      bytes = seed.subarray(0, next() % (seed.length + 1));
    } else {
      const flip = next() % seed.length;
      seed[flip] = seed[flip] ^ (1 << (next() % 8));
      bytes = seed;
    }
    try {
      const parsed = parseCgTable(bytes);
      assert.ok(parsed.version === 1 || parsed.version === 2);
      assert.ok(Array.isArray(parsed.entries));
      assert.ok(parsed.byName instanceof Map);
      for (const entry of parsed.entries) {
        assert.equal(typeof entry.name, 'string');
        assert.equal(typeof entry.flagNo, 'number');
        assert.ok(Array.isArray(entry.codes));
        assert.ok(entry.codes.length <= 5);
      }
    } catch (error) {
      assert.ok(error instanceof Error);
      assert.doesNotMatch(error.message, /Offset is outside the bounds/);
    }
  }
});

// ---------------------------------------------------------------------------
// GAN
// ---------------------------------------------------------------------------

test('GAN rejects truncated headers, chunks, frames and fields with bounded errors', () => {
  for (const bytes of [
    new Uint8Array(0),
    new Uint8Array(4),
    words(10000, 10000, 10100, 12),
    words(10000, 10000, 10100, -4),
    words(10000, 10000, 20000, 1, 30000, 1, 30100),
    words(10000, 10000, 20000, 1, 30000, 1, 30100, 7),
    words(10000, 10000, 20000, 0x7fffffff),
    words(10000, 10000, 20000, 1, 30000, 0x7fffffff),
  ]) {
    assert.throws(() => readGan(bytes), /Invalid/);
  }
  assert.throws(() => readGan(words(10000, 10000, 20001, 0)), /Invalid Siglus GAN/);
  assert.throws(() => readGan(words(10000, 10000, 20000, 1, 30001, 0)), /Invalid Siglus GAN/);
  assert.throws(
    () => readGan(words(10000, 10000, 20000, 1, 30000, 1, 30999, 1, 999999)),
    /Invalid Siglus GAN/,
  );
});

test('GAN signed counts and deterministic mutation fuzz preserve error/return contracts', () => {
  assert.deepEqual(readGan(words(10000, 10000, 20000, -3)), []);
  assert.deepEqual(readGan(words(10000, 10000, 20000, 2, 30000, -1, 30000, 1, 30100, 4, 999999)), [
    [],
    [{pattern: 4, x: 0, y: 0, alpha: 255, duration: 0}],
  ]);
  const next = rng(0x6a6f);
  for (let iteration = 0; iteration < 90; iteration++) {
    const raw = new Uint8Array((next() % 32) * 4);
    for (let i = 0; i < raw.length; i += 4) {
      new DataView(raw.buffer).setInt32(i, next() % 5 === 0 ? next() | 0 : next() % 40000, true);
    }
    if (raw.length >= 16 && iteration % 2 === 0) {
      const view = new DataView(raw.buffer);
      view.setInt32(0, 10000, true);
      view.setInt32(4, 10000, true);
      view.setInt32(8, 20000, true);
      view.setInt32(12, next() % 5 === 0 ? next() | 0 : next() % 4, true);
    }
    try {
      const sequences = readGan(raw);
      assert.ok(Array.isArray(sequences));
      for (const frames of sequences) {
        assert.ok(Array.isArray(frames));
        for (const frame of frames) {
          for (const key of ['pattern', 'x', 'y', 'alpha', 'duration'])
            assert.equal(typeof frame[key], 'number');
          assert.ok(frame.alpha >= 0 && frame.alpha <= 255);
        }
      }
    } catch (error) {
      assert.ok(error instanceof Error);
      assert.doesNotMatch(error.message, /Offset is outside the bounds/);
    }
  }
});

// ---------------------------------------------------------------------------
// Tone curves
// ---------------------------------------------------------------------------

function toneCurveWithRecord({mode = 0, adjustment = 0, count = 1, slot = 3} = {}) {
  const recordAt = 8 + 256 * 4;
  const recordSize = 0x40 + 3 * 256 + (mode === 1 ? 4 : 0);
  const bytes = new Uint8Array(recordAt + recordSize);
  const view = new DataView(bytes.buffer);
  view.setInt32(4, count, true);
  view.setUint32(8 + slot * 4, recordAt, true);
  view.setUint32(recordAt, mode, true);
  for (let i = 0; i < 256; i++) {
    bytes[recordAt + 0x40 + i] = i;
    bytes[recordAt + 0x40 + 256 + i] = 255 - i;
    bytes[recordAt + 0x40 + 512 + i] = (i * 3) & 0xff;
  }
  if (mode === 1) view.setInt32(recordAt + recordSize - 4, adjustment, true);
  return bytes;
}

test('Tone curves tolerate malformed headers, offsets, modes and truncated records', () => {
  for (let length = 0; length < 8; length++) {
    assert.equal(readSiglusToneCurves(new Uint8Array(length)).size, 0);
  }
  assert.equal(readSiglusToneCurves(toneCurveWithRecord({count: 257})).size, 0);
  assert.deepEqual(
    [...readSiglusToneCurves(toneCurveWithRecord({count: -1, slot: 255})).keys()],
    [255],
  );
  const beyond = toneCurveWithRecord({slot: 255});
  new DataView(beyond.buffer).setUint32(8 + 255 * 4, 0xffffffff, true);
  assert.equal(readSiglusToneCurves(beyond).size, 0);

  const badMode = toneCurveWithRecord();
  new DataView(badMode.buffer).setUint32(8 + 255 * 4, 12, true); // overlapping offset table
  // At offset 12 sits a zero mode dword; offset 12 also fits a mode-0 record.
  const parsed = readSiglusToneCurves(badMode);
  assert.deepEqual(
    [...parsed.keys()].sort((a, b) => a - b),
    [3, 255],
  );

  const truncatedMode1 = toneCurveWithRecord({mode: 1, adjustment: -40});
  assert.equal(readSiglusToneCurves(truncatedMode1.subarray(0, truncatedMode1.length - 1)).size, 0);
  const mode0 = toneCurveWithRecord({mode: 0, slot: 0});
  const parsedMode0 = readSiglusToneCurves(mode0);
  assert.equal(parsedMode0.get(0).monochrome, 0);
  assert.deepEqual(
    [...parsedMode0.get(0).channels[2]],
    Array.from({length: 256}, (_, i) => (i * 3) & 0xff),
  );
  // Channel slices are independent copies of the source buffer.
  const channels = parsedMode0.get(0).channels;
  mode0[8 + 256 * 4 + 0x40] ^= 0xff;
  assert.equal(channels[0][0], 0);
});

test('Tone curve deterministic fuzz always returns valid maps and channel sizes', () => {
  const next = rng(0x7c0e);
  for (let iteration = 0; iteration < 60; iteration++) {
    const length = next() % 1400;
    const bytes = new Uint8Array(length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = next() & 0xff;
    if (bytes.length >= 8) new DataView(bytes.buffer).setInt32(4, (next() % 300) - 20, true);
    const curves = readSiglusToneCurves(bytes);
    assert.ok(curves instanceof Map);
    for (const [slot, curve] of curves) {
      assert.ok(slot >= 0 && slot < 256);
      assert.equal(curve.channels.length, 3);
      for (const channel of curve.channels) assert.equal(channel.length, 256);
      assert.ok(curve.monochrome >= 0 && curve.monochrome <= 1);
    }
  }
});

// ---------------------------------------------------------------------------
// Scene.pck / configuration
// ---------------------------------------------------------------------------

function buildSceneBytes({code = [1, 2, 3], strings = ['alpha'], mutate} = {}) {
  const codeOff = 132;
  const stringsTableOff = codeOff + code.length;
  const stringDataOff = stringsTableOff + strings.length * 8;
  const encodedStrings = strings.map((text, index) => {
    const bytes = utf16le(text);
    if (index === 0) return bytes;
    const copy = bytes.slice();
    const view = new DataView(copy.buffer);
    const key = (index * 0x7087) & 0xffff;
    for (let p = 0; p < copy.length; p += 2) view.setUint16(p, view.getUint16(p, true) ^ key, true);
    return copy;
  });
  const scene = new Uint8Array(
    stringDataOff + encodedStrings.reduce((sum, bytes) => sum + bytes.length, 0),
  );
  const view = new DataView(scene.buffer);
  view.setUint32(0, 132, true);
  view.setUint32(4, codeOff, true);
  view.setUint32(8, code.length, true);
  view.setUint32(12, stringsTableOff, true);
  view.setUint32(16, strings.length, true);
  view.setUint32(20, stringDataOff, true);
  view.setUint32(28, scene.length, true); // labels offset
  view.setUint32(36, scene.length, true); // entries offset
  view.setUint32(52, scene.length, true); // props offset
  view.setUint32(76, scene.length, true); // commands offset
  view.setUint32(84, scene.length, true); // commandNames offset
  scene.set(code, codeOff);
  let rel = 0;
  encodedStrings.forEach((bytes, index) => {
    view.setUint32(stringsTableOff + index * 8, rel, true);
    view.setUint32(stringsTableOff + index * 8 + 4, bytes.length / 2, true);
    rel += bytes.length / 2;
  });
  let cursor = stringDataOff;
  for (const bytes of encodedStrings) {
    scene.set(bytes, cursor);
    cursor += bytes.length;
  }
  mutate?.(scene, view, {codeOff, stringsTableOff, stringDataOff});
  return scene;
}

function buildRawPack(
  sceneBytes,
  {word21 = 0, word22 = 0, entryOffset = 0, entrySize, tail, mutate} = {},
) {
  const headerSize = 124;
  const sceneBase = headerSize;
  const entryOff = 116;
  const total = sceneBase + sceneBytes.length;
  const pack = new Uint8Array((tail ?? total) + (tail ? 0 : 0));
  const pv = new DataView(pack.buffer);
  const header = new Array(23).fill(0);
  header[0] = 92;
  header[3] = 92;
  header[9] = 92;
  header[13] = 92;
  header[14] = 1;
  header[15] = 100;
  header[17] = entryOff;
  header[18] = 1;
  header[19] = sceneBase;
  header[21] = word21;
  header[22] = word22;
  header.forEach((value, index) => pv.setUint32(index * 4, value, true));
  pv.setUint32(92, 0, true);
  pv.setUint32(96, 4, true);
  pack.set(utf16le('main'), 100);
  pv.setUint32(entryOff, entryOffset, true);
  pv.setUint32(entryOff + 4, entrySize ?? sceneBytes.length, true);
  pack.set(sceneBytes, sceneBase);
  mutate?.(pack, pv, {headerSize, sceneBase, entryOff, total});
  return pack;
}

test('Scene.pck validates truncated headers, magic and mismatched scene/entry counts', () => {
  for (const length of [0, 4, 40, 88, 91]) {
    assert.throws(() => new SiglusScenePack(new Uint8Array(length)), /Invalid range/);
  }
  assert.throws(() => new SiglusScenePack(new Uint8Array(92)), /Invalid Siglus Scene\.pck/);
  const badMagic = buildRawPack(buildSceneBytes());
  new DataView(badMagic.buffer).setUint32(0, 91, true);
  assert.throws(() => new SiglusScenePack(badMagic), /Invalid Siglus Scene\.pck/);
  const badCount = buildRawPack(buildSceneBytes());
  new DataView(badCount.buffer).setUint32(18 * 4, 2, true);
  assert.throws(() => new SiglusScenePack(badCount), /Invalid Siglus Scene\.pck/);
});

test('Scene.pck scene lookup bounds entry sizes/offsets and scene section tables', () => {
  const sceneBytes = buildSceneBytes({strings: ['alpha', 'beta']});
  const pack = new SiglusScenePack(buildRawPack(sceneBytes));
  assert.deepEqual(pack.sceneNames, ['main']);
  const scene = pack.scene('MAIN');
  assert.deepEqual([...scene.code], [1, 2, 3]);
  assert.deepEqual(scene.strings, ['alpha', 'beta']);
  assert.equal(pack.scene('main'), scene);

  const badSize = new SiglusScenePack(buildRawPack(sceneBytes, {entrySize: 0}));
  assert.throws(() => badSize.scene('main'), /Invalid Siglus scene main/);
  const negativeSize = new SiglusScenePack(buildRawPack(sceneBytes, {entrySize: -4}));
  assert.throws(() => negativeSize.scene('main'), /Invalid Siglus scene main/);
  const badOffset = new SiglusScenePack(
    buildRawPack(sceneBytes, {entryOffset: 0xffffffff, entrySize: 4}),
  );
  assert.throws(() => badOffset.scene('main'), /Invalid range/);

  const shortScene = new SiglusScenePack(buildRawPack(new Uint8Array(128)));
  assert.throws(() => shortScene.scene('main'), /Invalid range/);
  const badMarker = new SiglusScenePack(
    buildRawPack(buildSceneBytes({mutate: (_scene, view) => view.setUint32(0, 131, true)})),
  );
  assert.throws(() => badMarker.scene('main'), /Invalid Siglus scene main/);
  const badStringTable = new SiglusScenePack(
    buildRawPack(
      buildSceneBytes({
        mutate: (_scene, view) => view.setUint32(28, 0xffffffff, true), // labels offset
      }),
    ),
  );
  assert.throws(() => badStringTable.scene('main'), /Invalid range/);
  const badStringIndex = new SiglusScenePack(
    buildRawPack(
      buildSceneBytes({
        mutate: (_scene, view, {stringsTableOff}) =>
          view.setUint32(stringsTableOff, 0x7fffffff, true),
      }),
    ),
  );
  assert.throws(() => badStringIndex.scene('main'), /Invalid range/);
});

test('Scene.pck embedded key source sections reject malformed sizes and names', () => {
  const sceneBytes = buildSceneBytes();
  const base = buildRawPack(sceneBytes, {word21: 1, word22: 1});
  // word22 = 1 means the key block header is only one byte; the 76-byte chunk
  // header must be rejected before any field read.
  assert.throws(() => new SiglusScenePack(base), /Invalid range/);

  const unsupported = buildRawPack(sceneBytes, {
    word21: 1,
    word22: 76,
    tail: 124 + sceneBytes.length + 76,
  });
  // Fill the source chunk header with zeros (XOR yields word0 != 1).
  assert.throws(() => new SiglusScenePack(unsupported), /Unsupported Siglus source chunk/);

  const plainHeader = new Uint8Array(76);
  const hv = new DataView(plainHeader.buffer);
  hv.setUint32(0, 1, true);
  hv.setUint32(72, 1, true); // odd nameSize
  xorCycle(plainHeader, lastSourceXor, 13);
  const oddName = buildRawPack(sceneBytes, {
    word21: 1,
    word22: 78,
    tail: 124 + sceneBytes.length + 78,
    mutate: (pack, _pv, {sceneBase}) => {
      pack.set(plainHeader, sceneBase + sceneBytes.length);
      pack[sceneBase + sceneBytes.length + 76] = 0;
      pack[sceneBase + sceneBytes.length + 77] = 0;
    },
  });
  assert.throws(() => new SiglusScenePack(oddName), /Invalid Siglus source name/);

  const hugeHeader = buildRawPack(sceneBytes, {word21: 1, word22: 0x7fffffff});
  assert.throws(() => new SiglusScenePack(hugeHeader), /Invalid range/);
});

test('Scene.pck configuration rejects truncated headers and malformed payloads', () => {
  const pack = new SiglusScenePack(buildRawPack(buildSceneBytes()));
  for (let length = 0; length < 8; length++) {
    assert.throws(
      () => pack.configuration(new Uint8Array(length)),
      /Truncated Siglus configuration/,
    );
  }
  assert.throws(() => pack.configuration(new Uint8Array(8)), /Invalid Siglus LZSS header/);
  const encrypted = new Uint8Array(8);
  new DataView(encrypted.buffer).setUint32(4, 1, true);
  assert.throws(() => pack.configuration(encrypted), /Missing Siglus configuration key/);

  const payload = literalLz(utf16le('#FLAG . CNT = 7\r\n#NAMAE = "a"\r\n'));
  xorCycle(payload, configXor);
  const file = new Uint8Array(8 + payload.length);
  file.set(payload, 8);
  const config = pack.configuration(file);
  assert.equal(config.get('FLAG.CNT'), '7');
  assert.deepEqual(config.nameEntries, ['"a"']);
});

test('Scene.pck deterministic mutation fuzz never throws raw DataView range errors', () => {
  const next = rng(0x5ce7);
  const base = buildRawPack(buildSceneBytes({strings: ['alpha', 'beta']}));
  for (let iteration = 0; iteration < 80; iteration++) {
    let bytes;
    if (iteration % 3 === 0) {
      const length = next() % 180;
      bytes = new Uint8Array(length);
      for (let i = 0; i < bytes.length; i++) bytes[i] = next() & 0xff;
    } else {
      bytes = base.slice(0, Math.max(1, next() % (base.length + 1)));
      if (bytes.length) {
        const flip = next() % bytes.length;
        bytes[flip] = bytes[flip] ^ (1 << (next() % 8));
      }
    }
    try {
      const pack = new SiglusScenePack(bytes);
      assert.ok(Array.isArray(pack.sceneNames));
      try {
        const scene = pack.scene(pack.sceneNames[0] ?? 'main');
        assert.ok(Array.isArray(scene.strings));
      } catch (error) {
        assert.ok(error instanceof Error);
      }
    } catch (error) {
      assert.ok(error instanceof Error);
      assert.doesNotMatch(error.message, /Offset is outside the bounds/);
    }
  }
});

test('Siglus XOR/table constants keep their documented sizes and are not mutated by parsers', () => {
  const expected = new Map([
    [dbsMask, 25],
    [cgmXor, 256],
    [sceneXor, 256],
    [configXor, 256],
    [imageXor, 256],
    [keySeed, 16],
    [lastSourceXor, 256],
    [nameSourceXor, 256],
    [maskSourceXor, 256],
    [easySourceXor, 256],
  ]);
  for (const [table, length] of expected) {
    assert.ok(table instanceof Uint8Array);
    assert.equal(table.length, length);
  }
  const snapshots = new Map([...expected.keys()].map((table) => [table, table.slice()]));
  const pack = new SiglusScenePack(buildRawPack(buildSceneBytes({strings: ['alpha', 'beta']})));
  pack.scene('main');
  parseCgTable(Uint8Array.from([...cgmHeader('CGTABLE2', 1), ...cgmRecord('ev01', 10, [1])]));
  readGan(words(10000, 10000, 20000, 1, 30000, 1, 30100, 3, 999999));
  readSiglusToneCurves(toneCurveWithRecord({mode: 1, adjustment: -50}));
  pack.configuration(
    (() => {
      const payload = literalLz(utf16le('#A=1\n'));
      xorCycle(payload, configXor);
      const file = new Uint8Array(8 + payload.length);
      file.set(payload, 8);
      return file;
    })(),
  );
  for (const [table, snapshot] of snapshots) assert.deepEqual(table, snapshot);
  assert.equal(unpackSiglusLz(literalLz(Uint8Array.of(1, 2, 3, 4))).length, 4);
});
