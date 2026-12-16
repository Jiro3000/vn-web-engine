// Hardening coverage for the runtime atlas font builder and the in-memory
// FreeType facade: malformed metrics/outlines, font buffer validation,
// argument validation, disposal safety, and deterministic fuzz sweeps.
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildAtlasFont} from '../dist/text/atlas-font.js';
import {FreeType} from '../dist/text/freetype.js';
import {rectangleFont} from './freetype-fixtures.mjs';

const baseGlyph = (overrides = {}) => ({
  codePoint: 65,
  width: 0.25,
  height: 0.5,
  advance: 0.75,
  pixels: Uint8Array.of(255, 255, 255, 255),
  pixelWidth: 1,
  pixelHeight: 1,
  sourceX: 0,
  sourceY: 0,
  sourceWidth: 1,
  sourceHeight: 1,
  ...overrides,
});
function tables(buffer) {
  const view = new DataView(buffer),
    out = new Map();
  for (let i = 0; i < view.getUint16(4); i++) {
    const at = 12 + i * 16,
      tag = String.fromCharCode(...new Uint8Array(buffer, at, 4));
    out.set(tag, new DataView(buffer, view.getUint32(at + 8), view.getUint32(at + 12)));
  }
  return out;
}
function checksum(buffer) {
  const view = new DataView(buffer);
  let n = 0;
  for (let i = 0; i < buffer.byteLength; i += 4) n = (n + view.getUint32(i)) >>> 0;
  return n;
}
function remapCmapToLayer(bytes) {
  const view = new DataView(bytes.buffer);
  const sum = (start, length) => {
    let value = 0;
    for (let i = 0; i < length; i += 4) value = (value + view.getUint32(start + i)) >>> 0;
    return value;
  };
  let head;
  for (let i = 0; i < view.getUint16(4); i++) {
    const at = 12 + i * 16,
      tag = new TextDecoder().decode(bytes.subarray(at, at + 4)),
      offset = view.getUint32(at + 8),
      length = view.getUint32(at + 12);
    if (tag === 'cmap') {
      view.setUint32(offset + 36, 2);
      view.setUint32(at + 4, sum(offset, (length + 3) & ~3));
    }
    if (tag === 'head') head = offset;
  }
  view.setUint32(head + 8, 0);
  view.setUint32(head + 8, (0xb1b0afba - sum(0, bytes.length)) >>> 0);
  return bytes;
}
function fullCellFont() {
  return remapCmapToLayer(
    new Uint8Array(
      buildAtlasFont([
        baseGlyph({
          width: 1,
          height: 1,
          advance: 1,
          sourceWidth: 1,
          sourceHeight: 1,
          pixels: Uint8Array.of(255, 255, 255, 255),
        }),
      ]),
    ),
  );
}
function fontWithoutCmap() {
  const bytes = rectangleFont(),
    view = new DataView(bytes.buffer);
  for (let i = 0; i < view.getUint16(4); i++) {
    const at = 12 + i * 16,
      tag = new TextDecoder().decode(bytes.subarray(at, at + 4));
    if (tag === 'cmap') bytes.set([0x6e, 0x6f, 0x70, 0x65], at); // "nope"
  }
  return bytes;
}

// ------------------------------------------------------------------ atlas-font

test('atlas font validates subset size, scalar code points, ordering, and duplicates', () => {
  assert.throws(() => buildAtlasFont([]), /1–32 characters/);
  assert.throws(
    () => buildAtlasFont(Array.from({length: 33}, (_, codePoint) => baseGlyph({codePoint}))),
    /1–32 characters/,
  );
  assert.throws(
    () =>
      buildAtlasFont([
        baseGlyph({codePoint: 66}),
        baseGlyph({codePoint: 65}),
        baseGlyph({codePoint: 66}),
      ]),
    /Invalid atlas font glyph/,
  );
  for (const codePoint of [NaN, 1.5, -1, 0x110000, Infinity, 0xd800, 0xdfff]) {
    assert.throws(
      () => buildAtlasFont([baseGlyph({codePoint})]),
      /Invalid atlas font glyph/,
      String(codePoint),
    );
  }
  // Supplementary planes and unsorted valid inputs are preserved in sorted cmap order.
  const buffer = buildAtlasFont([baseGlyph({codePoint: 0x10ffff}), baseGlyph({codePoint: 0})]),
    cmap = tables(buffer).get('cmap');
  assert.equal(cmap.getUint32(24), 2);
  assert.equal(cmap.getUint32(28), 0);
  assert.equal(cmap.getUint32(40), 0x10ffff);
  assert.equal(checksum(buffer), 0xb1b0afba);
});

test('atlas font rejects NaN, negative, zero, out-of-bounds metrics and malformed pixels', () => {
  const cases = [
    {width: 0},
    {width: -0.1},
    {width: NaN},
    {width: Infinity},
    {width: 7.0001},
    {height: 0},
    {height: -0.1},
    {height: NaN},
    {height: Infinity},
    {height: 1.0001},
    {advance: 0},
    {advance: -0.1},
    {advance: NaN},
    {advance: Infinity},
    {advance: 7.0001},
    {sourceWidth: 0},
    {sourceWidth: -1},
    {sourceWidth: NaN},
    {sourceWidth: Infinity},
    {sourceHeight: 0},
    {sourceHeight: -1},
    {sourceHeight: NaN},
    {sourceHeight: Infinity},
    {sourceX: -0.1},
    {sourceX: NaN},
    {sourceX: Infinity},
    {sourceX: 1},
    {sourceY: -0.1},
    {sourceY: NaN},
    {sourceY: Infinity},
    {sourceY: 1},
    {pixelWidth: 0},
    {pixelWidth: -1},
    {pixelWidth: 1.5},
    {pixelWidth: NaN},
    {pixelHeight: 0},
    {pixelHeight: -1},
    {pixelHeight: 1.5},
    {pixelHeight: NaN},
    {pixels: new Uint8Array(3)},
    {pixels: Uint8Array.of(255, 255, 255, 255, 1, 2, 3, 4)},
    {pixels: new Uint16Array(4)},
    {pixels: [255, 255, 255, 255]},
    {pixels: {length: 4}},
    {pixelWidth: 1e20, pixelHeight: 1, pixels: new Uint8Array(4)},
  ];
  for (const override of cases)
    assert.throws(
      () => buildAtlasFont([baseGlyph(override)]),
      /Invalid atlas font glyph/,
      JSON.stringify(Object.keys(override)),
    );
  // The explicit glyph pixel budget rejects samples larger than 4 MiB before scanning.
  assert.throws(
    () =>
      buildAtlasFont([
        baseGlyph({
          pixelWidth: 4097,
          pixelHeight: 1024,
          pixels: new Uint8Array(4097 * 1024 * 4),
          sourceWidth: 1,
          sourceHeight: 1,
        }),
      ]),
    /Invalid atlas font glyph/,
  );
  // A transparent zero-coverage glyph with positive metrics stays a valid empty sample.
  const empty = buildAtlasFont([
    baseGlyph({
      pixels: new Uint8Array(16),
      pixelWidth: 2,
      pixelHeight: 2,
      sourceWidth: 2,
      sourceHeight: 2,
    }),
  ]);
  assert.ok(empty.byteLength > 0);
  assert.equal(tables(empty).get('COLR').getUint16(2), 0);
});

test('atlas font keeps transparent glyphs as empty advances and shares duplicate palette colors', () => {
  const buffer = buildAtlasFont([
    baseGlyph({codePoint: 32, pixels: new Uint8Array(16), pixelWidth: 2, pixelHeight: 2}),
    baseGlyph({
      codePoint: 65,
      width: 2,
      height: 1,
      advance: 2,
      pixels: Uint8Array.from([
        255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255,
        10, 20, 30, 128, 0, 0, 0, 0, 10, 20, 30, 128, 255, 255, 255, 255, 255, 255, 255, 255,
      ]),
      pixelWidth: 5,
      pixelHeight: 2,
      sourceWidth: 5,
      sourceHeight: 2,
    }),
    baseGlyph({
      codePoint: 66,
      pixels: Uint8Array.of(255, 255, 255, 255),
      sourceWidth: 1,
      sourceHeight: 1,
    }),
  ]);
  assert.equal(checksum(buffer), 0xb1b0afba);
  const t = tables(buffer),
    cmap = t.get('cmap'),
    colr = t.get('COLR'),
    cpal = t.get('CPAL'),
    hmtx = t.get('hmtx');
  assert.equal(cmap.getUint32(24), 3);
  // Glyph 32 has no layers; 65 has two colors; 66 reuses the white palette entry.
  assert.equal(colr.getUint16(2), 2);
  assert.equal(colr.getUint16(12), 3);
  assert.equal(cpal.getUint16(2), 2); // white and the semi-transparent dark color
  // Advances are EM fractions on every long metric: glyph 0 uses EM, space 0.75, A 2.
  assert.equal(hmtx.getUint16(0), 4096);
  assert.equal(hmtx.getUint16(4), Math.round(0.75 * 4096));
  assert.equal(hmtx.getUint16(8), Math.round(2 * 4096));
  assert.equal(hmtx.getUint16(20), Math.round(0.75 * 4096));
});

test('atlas font accepts maximum em metrics and enforces the OpenType outline limit', () => {
  const max = buildAtlasFont([
    baseGlyph({
      width: 7,
      height: 1,
      advance: 7,
      pixels: Uint8Array.of(255, 255, 255, 255),
      sourceWidth: 1,
      sourceHeight: 1,
    }),
  ]);
  assert.equal(checksum(max), 0xb1b0afba);
  const t = tables(max),
    head = t.get('head'),
    maxp = t.get('maxp'),
    colr = t.get('COLR'),
    layerId = colr.getUint16(20);
  assert.equal(head.getUint16(40), 28672); // xMax = 7 em
  assert.equal(maxp.getUint16(6), 4); // one rectangle = four points
  assert.equal(maxp.getUint16(8), 1);
  // Locate the single layer's glyf header through loca and check its bbox.
  const loca = t.get('loca'),
    glyf = t.get('glyf'),
    offset = loca.getUint32(layerId * 4);
  assert.equal(glyf.getInt16(offset), 1);
  assert.equal(glyf.getInt16(offset + 2), 0); // xMin
  assert.equal(glyf.getInt16(offset + 4), 0); // yMin
  assert.equal(glyf.getInt16(offset + 6), 28672); // xMax
  assert.equal(glyf.getInt16(offset + 8), 4096); // yMax
  assert.throws(() => buildAtlasFont([baseGlyph({width: 7.1})]), /Invalid atlas font glyph/);
  assert.throws(() => buildAtlasFont([baseGlyph({height: 1.01})]), /Invalid atlas font glyph/);

  const manyRuns = (totalRuns) => {
    const pixelWidth = 8192, // 7 em over 8192 pixels: 3.5 em units per pixel
      pixelHeight = 4,
      pixels = new Uint8Array(pixelWidth * pixelHeight * 4);
    let remaining = totalRuns;
    for (let row = 0; row < pixelHeight && remaining > 0; row++) {
      const runs = Math.min(4096, remaining);
      for (let run = 0; run < runs; run++) {
        const at = (row * pixelWidth + run * 2) * 4;
        pixels.fill(255, at, at + 4);
      }
      remaining -= runs;
    }
    return baseGlyph({
      width: 7,
      height: 1,
      advance: 7,
      pixels,
      pixelWidth,
      pixelHeight,
      sourceX: 0,
      sourceY: 0,
      sourceWidth: pixelWidth,
      sourceHeight: pixelHeight,
    });
  };
  const boundary = buildAtlasFont([manyRuns(16383)]);
  assert.equal(checksum(boundary), 0xb1b0afba);
  const bm = tables(boundary).get('maxp');
  assert.equal(bm.getUint16(6), 65532);
  assert.equal(bm.getUint16(8), 16383);
  assert.throws(() => buildAtlasFont([manyRuns(16384)]), /outline exceeds OpenType limits/);
});

test('atlas font rejects subsets that exceed total glyph, layer, or palette limits', () => {
  const glyphs = Array.from({length: 32}, (_, glyphIndex) => {
    const pixelWidth = 2048,
      pixels = new Uint8Array(pixelWidth * 4);
    for (let x = 0; x < pixelWidth; x++) {
      const id = glyphIndex * pixelWidth + x + 1;
      pixels[x * 4] = (id >>> 16) & 255;
      pixels[x * 4 + 1] = (id >>> 8) & 255;
      pixels[x * 4 + 2] = id & 255;
      pixels[x * 4 + 3] = 255;
    }
    return baseGlyph({
      codePoint: 0x100 + glyphIndex,
      width: 7,
      height: 1,
      advance: 7,
      pixels,
      pixelWidth,
      pixelHeight: 1,
      sourceWidth: pixelWidth,
      sourceHeight: 1,
    });
  });
  assert.throws(() => buildAtlasFont(glyphs), /exceeds OpenType limits/);
});

test('atlas font fuzz: random field values either throw a controlled error or build a valid font', () => {
  const fields = [
    'width',
    'height',
    'advance',
    'sourceWidth',
    'sourceHeight',
    'sourceX',
    'sourceY',
    'pixelWidth',
    'pixelHeight',
    'pixels',
    'codePoint',
  ];
  const values = [
    NaN,
    Infinity,
    -Infinity,
    -1,
    0,
    0.5,
    1.1,
    7.1,
    1e20,
    0xd800,
    0xdfff,
    0x110000,
    new Uint8Array(3),
    new Uint16Array(4),
    null,
    'x',
  ];
  let seed = 0x9e3779b9;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (let i = 0; i < 200; i++) {
    const glyph = baseGlyph();
    const count = 1 + Math.floor(random() * 3);
    for (let k = 0; k < count; k++)
      glyph[fields[Math.floor(random() * fields.length)]] =
        values[Math.floor(random() * values.length)];
    try {
      const buffer = buildAtlasFont([glyph]);
      assert.equal(checksum(buffer), 0xb1b0afba);
      assert.ok(tables(buffer).has('COLR'));
    } catch (error) {
      assert.ok(error instanceof Error);
      assert.match(error.message, /^(Invalid atlas font glyph|Atlas font|Atlas glyph outline)/);
    }
  }
});

// -------------------------------------------------------------------- freetype

test('FreeType open validates font buffer type, copies subarrays, and rejects malformed data', () => {
  const library = new FreeType({wasm: false});
  try {
    for (const bad of [
      undefined,
      null,
      new ArrayBuffer(16),
      new DataView(new ArrayBuffer(16)),
      new Uint16Array(8),
      [0, 1, 2],
      'abcd',
    ])
      assert.throws(() => library.open(bad), /Invalid FreeType font buffer/);
    assert.throws(() => library.open(new Uint8Array()), /Invalid FreeType integer/);
    assert.throws(() => library.open(Uint8Array.of(0, 1, 2)), /FreeType font error/);
    assert.throws(() => library.open(rectangleFont(), -1), /Invalid FreeType integer/);
    assert.throws(() => library.open(rectangleFont(), 1.5), /Invalid FreeType integer/);
    assert.throws(() => library.open(rectangleFont(), 1), /FreeType font error/);

    const source = rectangleFont(),
      padded = new Uint8Array(source.length + 8);
    padded.set(Uint8Array.of(1, 2, 3, 4), 0);
    padded.set(source, 4);
    padded.set(Uint8Array.of(9, 8, 7, 6), 4 + source.length);
    const face = library.open(padded.subarray(4, 4 + source.length));
    padded.fill(0);
    face.requestSize(3, 0, 32 * 64);
    const glyph = face.rasterize(65);
    assert.deepEqual([glyph.width, glyph.height, glyph.glyphIndex], [8, 16, 2]);
    assert.ok(glyph.pixels.every((value) => value === 255));
    face.close();
  } finally {
    library.close();
  }
});

test('FreeType malformed-buffer fuzz only reports controlled errors and recovers cleanly', () => {
  const seedBytes = rectangleFont();
  let seed = 0xa5a5a5a5;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const library = new FreeType({wasm: false});
  try {
    for (let iteration = 0; iteration < 400; iteration++) {
      let bytes = seedBytes.slice();
      const mode = iteration % 4;
      if (mode === 0) {
        const at = Math.floor(random() * bytes.length);
        bytes[at] ^= 1 << Math.floor(random() * 8);
      } else if (mode === 1) {
        bytes = bytes.slice(0, Math.floor(random() * bytes.length));
      } else if (mode === 2) {
        bytes[Math.floor(random() * bytes.length)] = Math.floor(random() * 256);
      } else {
        for (let k = 0; k < 4; k++)
          bytes[Math.floor(random() * bytes.length)] = Math.floor(random() * 256);
      }
      let face;
      try {
        face = library.open(bytes, Math.floor(random() * 3));
      } catch (error) {
        assert.ok(error instanceof Error);
        assert.match(error.message, /^(Invalid FreeType|FreeType )/, `open ${iteration}`);
        continue;
      }
      try {
        for (const height of [16 * 64, 64 * 64]) {
          try {
            face.requestSize(3, 0, height);
            for (const codePoint of [0, 32, 65, 0x4e00]) {
              try {
                const glyph = face.rasterize(codePoint, {bold: random() < 0.2});
                assert.equal(glyph.pixels.length, glyph.width * glyph.height);
              } catch (error) {
                assert.ok(error instanceof Error);
                assert.match(error.message, /^(Invalid FreeType|FreeType )/, `glyph ${iteration}`);
              }
            }
          } catch (error) {
            assert.ok(error instanceof Error);
            assert.match(error.message, /^(Invalid FreeType|FreeType )/, `size ${iteration}`);
          }
        }
      } finally {
        face.close();
      }
    }
    const face = library.open(rectangleFont());
    face.requestSize(3, 0, 32 * 64);
    assert.equal(face.rasterize(65).width, 8);
    face.close();
  } finally {
    library.close();
  }
});

test('FreeType rejects invalid sizes, scalars, flags, shear, bold flags, and raster options', () => {
  const library = new FreeType({wasm: false}),
    face = library.open(rectangleFont());
  try {
    face.requestSize(3, 0, 32 * 64);
    for (const args of [
      [-1, 0, 32 * 64],
      [5, 0, 32 * 64],
      [1.5, 0, 32 * 64],
      [NaN, 0, 32 * 64],
      [3, -1, 32 * 64],
      [3, NaN, 32 * 64],
      [3, Infinity, 32 * 64],
      [3, 0.5, 32 * 64],
      [3, 4096 * 64 + 1, 32 * 64],
      [3, 0, 0],
      [3, 0, -1],
      [3, 0, NaN],
      [3, 0, 1.5],
      [3, 0, 4096 * 64 + 1],
    ])
      assert.throws(() => face.requestSize(...args), /Invalid FreeType integer/, String(args));
    assert.equal(face.metrics.yPpem, 32);
    for (const codePoint of [-1, 0x110000, 1.5, NaN, Infinity])
      assert.throws(() => face.rasterize(codePoint), /Invalid FreeType integer/, String(codePoint));
    for (const codePoint of [0xd800, 0xdbff, 0xdc00, 0xdfff])
      assert.throws(() => face.rasterize(codePoint), /Invalid FreeType Unicode scalar/);
    for (const flags of [0, 2, 8, 3])
      assert.throws(() => face.rasterize(65, {flags}), /render flag/, String(flags));
    for (const flags of [7, 6 | 1, 6 | 8, 6 | 0x100])
      assert.throws(() => face.rasterize(65, {flags}), /Unsupported FreeType load flags/);
    for (const flags of [-1, NaN, 1.5])
      assert.throws(() => face.rasterize(65, {flags}), /Invalid FreeType integer/);
    for (const shear of [-0x10001, 0x10001, 0.5, NaN, Infinity])
      assert.throws(() => face.rasterize(65, {shear}), /Invalid FreeType integer/, String(shear));
    for (const bold of ['true', 1, [], {}])
      assert.throws(() => face.rasterize(65, {bold}), /Invalid FreeType bold flag/);
    for (const options of [null, 5, 'x', []])
      assert.throws(() => face.rasterize(65, options), /Invalid FreeType raster options/);
    assert.throws(() => face.rasterize(65, {size: 1}), /Invalid FreeType size request/);
    assert.throws(
      () => face.rasterize(65, {size: {type: 3, width: 0, height: 0}}),
      /Invalid FreeType integer/,
    );
    assert.throws(
      () => face.rasterize(65, {size: {type: 9, width: 0, height: 16 * 64}}),
      /Invalid FreeType integer/,
    );
  } finally {
    face.close();
    library.close();
  }
});

test('FreeType failed validation leaves the current face size unchanged', () => {
  const library = new FreeType({wasm: false}),
    face = library.open(rectangleFont());
  try {
    face.requestSize(3, 0, 32 * 64);
    const smaller = {type: 3, width: 0, height: 16 * 64};
    assert.equal(face.metrics.yPpem, 32);
    assert.throws(() => face.rasterize(0xd800, {size: smaller}), /Unicode scalar/);
    assert.equal(face.metrics.yPpem, 32);
    assert.throws(() => face.rasterize(65, {flags: 7, size: smaller}), /Unsupported/);
    assert.equal(face.metrics.yPpem, 32);
    assert.throws(() => face.rasterize(65, {bold: 'yes', size: smaller}), /bold flag/);
    assert.equal(face.metrics.yPpem, 32);
    assert.throws(() => face.rasterize(null, {size: smaller}), /Invalid FreeType integer/);
    assert.equal(face.metrics.yPpem, 32);
    assert.throws(
      () => face.rasterize(65, {size: {type: 3, width: 0, height: 0}}),
      /Invalid FreeType integer/,
    );
    assert.equal(face.metrics.yPpem, 32);
    assert.throws(() => face.requestSize(3, -1, 16 * 64), /Invalid FreeType integer/);
    assert.throws(() => face.requestSize(9, 0, 16 * 64), /Invalid FreeType integer/);
    assert.throws(() => face.requestSize(3, 0, 4097 * 64), /Invalid FreeType integer/);
    assert.equal(face.metrics.yPpem, 32);
    const small = face.rasterize(65, {size: smaller});
    assert.equal(small.width, 4);
    assert.equal(face.metrics.yPpem, 16);
  } finally {
    face.close();
    library.close();
  }
});

test('FreeType maps missing characters to glyph zero and rejects out-of-range indices', () => {
  const library = new FreeType({wasm: false}),
    face = library.open(rectangleFont());
  try {
    face.requestSize(3, 0, 32 * 64);
    assert.equal(face.metrics.glyphCount, 3);
    const missing = face.rasterize(66);
    assert.deepEqual(
      [missing.glyphIndex, missing.width, missing.height, missing.advanceX, missing.pixels.length],
      [0, 0, 0, 2048, 0],
    );
    assert.equal(face.rasterize(0).glyphIndex, 0);
    assert.equal(face.rasterize(31).advanceX, 2048);
    assert.equal(face.rasterize(0).pixels.length, 0);

    const noCmap = library.open(fontWithoutCmap());
    noCmap.requestSize(3, 0, 32 * 64);
    const direct = noCmap.rasterize(2);
    assert.deepEqual([direct.glyphIndex, direct.width, direct.height], [0, 8, 16]);
    for (const codePoint of [3, 65, 0x10ffff])
      assert.throws(() => noCmap.rasterize(codePoint), /FreeType glyph error 6/, String(codePoint));
    noCmap.close();
  } finally {
    face.close();
    library.close();
  }
});

test('FreeType enforces the glyph pixel budget without damaging later renders', () => {
  const library = new FreeType({wasm: false}),
    face = library.open(fullCellFont());
  try {
    face.requestSize(3, 0, 4096 * 64);
    assert.equal(face.metrics.yPpem, 4096);
    assert.throws(() => face.rasterize(65), /FreeType glyph pixel budget exceeded/);
    face.requestSize(3, 0, 16 * 64);
    const glyph = face.rasterize(65);
    assert.deepEqual([glyph.width, glyph.height], [16, 16]);
    assert.equal(glyph.pixels.length, 256);
    assert.ok(glyph.pixels.every((value) => value === 255));
  } finally {
    face.close();
    library.close();
  }
});

test('FreeType accepts valid raster options and returns caller-owned pixels', () => {
  const library = new FreeType({wasm: false}),
    face = library.open(rectangleFont());
  try {
    face.requestSize(3, 0, 32 * 64);
    const plain = face.rasterize(65);
    assert.deepEqual(face.rasterize(65, {flags: 6, bold: false, shear: 0}), plain);
    assert.deepEqual(face.rasterize(65, {shear: -0x10000}), plain);
    assert.deepEqual(face.rasterize(65, {shear: 0x10000}), plain);
    const bold = face.rasterize(65, {bold: true});
    assert.ok(bold.width >= plain.width && bold.advanceX >= plain.advanceX);
    const snapshot = plain.pixels.slice();
    plain.pixels.fill(0);
    assert.deepEqual(face.rasterize(65).pixels, snapshot);
    const first = face.rasterize(65).pixels,
      second = face.rasterize(65).pixels;
    first.fill(7);
    assert.deepEqual(second, snapshot);
    face.requestSize(3, 0, 32 * 64);
    const sized = face.rasterize(65, {size: {type: 3, width: 0, height: 16 * 64}});
    assert.equal(sized.width, 4);
    assert.equal(face.metrics.yPpem, 16);
    // Face options are tolerant of a missing options object as well.
    assert.deepEqual(new FreeType(null).version, [2, 4, 8]);
  } finally {
    face.close();
    library.close();
  }
});

test('FreeType disposal closes owned faces, preserves isolation, and frees the face budget', () => {
  const library = new FreeType({wasm: false}),
    other = new FreeType({wasm: false});
  try {
    const faces = [];
    for (let i = 0; i < 16; i++) faces.push(library.open(rectangleFont()));
    assert.throws(() => library.open(rectangleFont()), /face budget exceeded/);
    faces[0].requestSize(3, 0, 16 * 64);
    faces[0].close();
    faces[0].close();
    assert.throws(() => faces[0].metrics, /Face closed|face closed/);
    assert.throws(() => faces[0].rasterize(65), /face closed/);
    assert.throws(() => faces[0].requestSize(3, 0, 16 * 64), /face closed/);
    const replacement = library.open(rectangleFont());
    replacement.requestSize(3, 0, 32 * 64);
    assert.equal(replacement.rasterize(65).width, 8);
    const survivor = other.open(rectangleFont());
    survivor.requestSize(3, 0, 64 * 64);
    library.close();
    library.close();
    for (const face of [...faces.slice(1), replacement]) {
      assert.throws(() => face.metrics, /face closed/);
      assert.throws(() => face.rasterize(65), /face closed/);
      face.close();
    }
    assert.throws(() => library.open(rectangleFont()), /closed/);
    assert.throws(() => library.version, /closed/);
    assert.equal(survivor.rasterize(65).width, 16);
    other.close();
    assert.throws(() => survivor.metrics, /face closed/);
  } finally {
    library.close();
    other.close();
  }
});
