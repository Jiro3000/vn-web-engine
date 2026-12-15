// Edge-case and fuzz coverage for the shared Japanese text layer:
// CP932 byte conversion, glyph slot layout, and raster-text planes.
//
// Expectation sources (no game-name selection anywhere):
// - CP932: Windows MultiByteToWideChar / WideCharToMultiByte(932) semantics as
//   documented in src/text/cp932.ts (undefined codes -> U+30FB, best fit
//   included, `?` when no code exists), and the tables in cp932-data.ts.
// - Glyph slots: the normalization documented in src/text/glyph-slots.ts
//   (finite metrics, integer rows, clip union, unrevealed glyphs as spaces).
// - Raster text: the contracts documented in src/text/raster-text.ts (valid
//   descriptors only, finite style metrics, blank-plane length ties, plane
//   retirement after a full tie-out).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeCp932,
  decodeCp932Code,
  encodeCp932,
  encodeCp932Exact,
  encodeCp932Unit,
  isCp932LeadByte,
} from '../dist/text/cp932.js';
import {slotText} from '../dist/text/glyph-slots.js';
import {
  clearRasterTextPresentation,
  cloneRasterText,
  copyRasterTextPresentation,
  decorateRasterText,
  hasRasterText,
  rasterTextArguments,
  rasterTextBitmap,
  readRasterText,
  recordRasterText,
  recordRasterTextOperation,
  releaseRasterText,
  snapshotRasterText,
  syncTextlessPixels,
  withRasterText,
} from '../dist/text/raster-text.js';

const codes = (text) => [...text].map((c) => c.codePointAt(0));

// --------------------------------------------------------------- CP932

test('cp932 lead-byte classification rejects non-integers and out-of-range bytes', () => {
  for (const byte of [0x81, 0x9f, 0xe0, 0xfc]) assert.equal(isCp932LeadByte(byte), true);
  for (const byte of [0x00, 0x7f, 0x80, 0xa0, 0xdf, 0xfd, 0xff, -1, 0x100]) {
    assert.equal(isCp932LeadByte(byte), false, `0x${byte.toString(16)}`);
  }
  // Fractional and non-finite inputs are not bytes; a bare range test would
  // accept NaN (all comparisons false) or 0x82.5.
  for (const byte of [NaN, 1.5, -0.5, Infinity, -Infinity, 130.5]) {
    assert.equal(isCp932LeadByte(byte), false, String(byte));
  }
});

test('cp932 truncated and malformed pairs decode to the undefined-code glyph', () => {
  // A lead byte at the end of the buffer decodes on its own.
  assert.equal(decodeCp932(Uint8Array.of(0x82)), '\u30fb');
  // A zero trail byte terminates the lead instead of pairing with it.
  assert.deepEqual(codes(decodeCp932(Uint8Array.of(0x82, 0x00))), [0x30fb, 0x00]);
  // An undefined pair is one undefined-code glyph, not two single bytes.
  assert.equal(decodeCp932(Uint8Array.of(0x81, 0x20)), '\u30fb');
  assert.equal(decodeCp932(Uint8Array.of(0x9f, 0xfd)), '\u30fb');
  // Two lead bytes can themselves form a valid double-byte code (0x8282).
  assert.equal(decodeCp932(Uint8Array.of(0x82, 0x82)), '\uff42');
  assert.equal(decodeCp932(Uint8Array.of(0x82, 0x82, 0x82)), '\uff42\u30fb');
  // A trailing lead byte after valid text still decodes alone.
  assert.equal(decodeCp932(Uint8Array.of(0x93, 0xfa, 0xe0)), '\u65e5\u30fb');
  // Empty input is empty text, not the undefined glyph.
  assert.equal(decodeCp932(new Uint8Array(0)), '');
});

test('cp932 single-byte boundaries keep ASCII, NUL, and half-width forms distinct', () => {
  assert.equal(decodeCp932(Uint8Array.of(0x00)), '\u0000');
  assert.equal(decodeCp932(Uint8Array.of(0x41)), 'A');
  assert.equal(decodeCp932(Uint8Array.of(0x7f)), '\u007f');
  assert.equal(decodeCp932(Uint8Array.of(0x80)), '\u0080');
  // 0xA0..0xDF is the half-width katakana block; 0xA0 and 0xFD..0xFF are the
  // Windows user-defined single bytes.
  assert.equal(decodeCp932(Uint8Array.of(0xa0)), '\uf8f0');
  assert.equal(decodeCp932(Uint8Array.of(0xa1)), '\uff61');
  assert.equal(decodeCp932(Uint8Array.of(0xdf)), '\uff9f');
  assert.equal(decodeCp932(Uint8Array.of(0xfd)), '\uf8f1');
  assert.equal(decodeCp932(Uint8Array.of(0xfe)), '\uf8f2');
  assert.equal(decodeCp932(Uint8Array.of(0xff)), '\uf8f3');
  assert.equal(decodeCp932(Uint8Array.of(0x00, 0x41, 0x00)), '\u0000A\u0000');
});

test('cp932 kanji boundaries round-trip exactly and preserve NUL bytes', () => {
  const kanji = Uint8Array.of(0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea);
  assert.equal(decodeCp932(kanji), '\u65e5\u672c\u8a9e');
  assert.deepEqual([...encodeCp932('\u65e5\u672c\u8a9e')], [...kanji]);
  assert.deepEqual(encodeCp932Exact('\u65e5\u672c\u8a9e'), kanji);
  // Lead-byte range boundaries pair with a valid trail.
  assert.equal(decodeCp932(Uint8Array.of(0x81, 0x40)), '\u3000');
  assert.equal(decodeCp932(Uint8Array.of(0xfc, 0xfc)), '\u30fb');
  // NUL is a real unit: it encodes as 0x00 and survives the exact check.
  assert.deepEqual([...encodeCp932('\u0000A')], [0x00, 0x41]);
  assert.deepEqual(encodeCp932Exact('\u0000A'), Uint8Array.of(0x00, 0x41));
});

test('cp932 best-fit encoding reports inexact conversions instead of hiding them', () => {
  // Windows best fit: yen -> backslash, cent -> full-width cent, and a
  // character with no code at all -> '?'.
  assert.deepEqual([...encodeCp932('\u00a5')], [0x5c]);
  assert.equal(decodeCp932(encodeCp932('\u00a5')), '\\');
  assert.equal(encodeCp932Exact('\u00a5'), null);
  assert.deepEqual([...encodeCp932('\u00a2')], [0x81, 0x91]);
  assert.equal(decodeCp932(encodeCp932('\u00a2')), '\uffe0');
  assert.equal(encodeCp932Exact('\u00a2'), null);
  assert.deepEqual([...encodeCp932('\u301c')], [0x3f]);
  assert.equal(decodeCp932(encodeCp932('\u301c')), '?');
  assert.equal(encodeCp932Exact('\u301c'), null);
  // The full-width tilde has its own code and stays exact.
  assert.deepEqual([...encodeCp932('\uff5e')], [0x81, 0x60]);
  assert.notEqual(encodeCp932Exact('\uff5e'), null);
  // Empty text converts both ways.
  assert.equal(encodeCp932('').length, 0);
  assert.deepEqual(encodeCp932Exact(''), new Uint8Array(0));
});

test('cp932 code lookups mask stray bits and every table entry stays a BMP unit', () => {
  // Codes are WORDs: high bits are masked, negative values wrap to 0xFFFF.
  assert.equal(decodeCp932Code(0x10082), decodeCp932Code(0x82));
  assert.equal(decodeCp932Code(0x82), 0x30fb);
  assert.equal(decodeCp932Code(-1), 0x30fb);
  assert.equal(decodeCp932Code(0x82a0), 0x3042);
  assert.equal(encodeCp932Unit(0x10041), 0x41);
  assert.equal(encodeCp932Unit(0x1ff5e), 0x8160);
  assert.equal(encodeCp932Unit(-1), 0x3f);
  // No table entry may decode to a surrogate or leave the BMP, and no encoded
  // unit may exceed a WORD.
  for (let code = 0; code <= 0xffff; code++) {
    const unit = decodeCp932Code(code);
    assert.ok(Number.isInteger(unit) && unit >= 0 && unit <= 0xffff);
    assert.ok(unit < 0xd800 || unit > 0xdfff, `decode 0x${code.toString(16)}`);
    const encoded = encodeCp932Unit(code);
    assert.ok(Number.isInteger(encoded) && encoded >= 0 && encoded <= 0xffff);
  }
});

test('cp932 fuzzed byte buffers never throw and never grow', () => {
  let seed = 0x9e3779b9;
  const nextByte = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 16) & 0xff;
  };
  for (let round = 0; round < 128; round++) {
    const length = nextByte() % 25;
    const bytes = Uint8Array.from({length}, nextByte);
    const text = decodeCp932(bytes);
    // One UTF-16 unit per consumed byte at most; truncated leads never expand.
    assert.ok(text.length <= bytes.length, `round ${round}`);
    const encoded = encodeCp932(text);
    assert.ok(encoded instanceof Uint8Array);
    const exact = encodeCp932Exact(text);
    if (exact !== null) assert.equal(decodeCp932(exact), text);
    else assert.notEqual(decodeCp932(encoded), text);
  }
});

// ---------------------------------------------------------- glyph slots

const glyph = (text, line, x, y, extra = {}) => ({
  id: 1,
  text,
  line,
  x,
  y,
  width: 20,
  height: 30,
  color: 0xffffff,
  alpha: 255,
  ...extra,
});

test('slotText rejects invalid slot shapes and drops non-finite glyphs', () => {
  for (const slot of [null, undefined, 42, 'x', {}, {glyphs: 'x'}, {glyphs: []}]) {
    assert.equal(slotText(slot), undefined);
  }
  assert.equal(slotText({id: 'a', glyphs: [null, 3, 'x', {}]}), undefined);
  // Non-finite or negative geometry makes the glyph unusable.
  for (const extra of [
    {x: NaN},
    {y: Infinity},
    {width: NaN},
    {height: -Infinity},
    {width: -1},
    {height: -0.5},
    {x: 1e308, width: 1e308},
    {line: NaN},
    {line: Infinity},
  ]) {
    assert.equal(slotText({glyphs: [glyph('A', 0, 0, 0, extra)]}), undefined, String(extra));
  }
  // One bad glyph does not poison the rest, and its geometry is excluded.
  const mixed = slotText({
    glyphs: [glyph('A', 0, 0, 0), glyph('B', 0, NaN, 0), glyph('C', 0, 40, 0)],
  });
  assert.equal(mixed.text, 'AC');
  assert.deepEqual(mixed.bounds, {x: 0, y: 0, width: 60, height: 30});
});

test('slotText normalizes fractional and negative line numbers onto integer rows', () => {
  // Rows are discrete identities: 2.7 and 2.2 share row 2.
  const collapsed = slotText({
    glyphs: [glyph('A', 0, 0, 0), glyph('B', 2.7, 20, 0), glyph('C', 2.2, 40, 0)],
  });
  assert.equal(collapsed.text, 'ABC');
  assert.equal(collapsed.visualText, 'A\n\nBC');
  assert.equal(collapsed.lines, 3);
  // Negative rows keep their sign; -1.9 truncates to -1 and -0.5 to 0.
  const negative = slotText({glyphs: [glyph('A', -1.9, 0, 0), glyph('B', -0.5, 20, 0)]});
  assert.equal(negative.text, 'AB');
  assert.equal(negative.visualText, 'A\nB');
  assert.equal(negative.lines, 2);
  // Normalization is local: the caller's glyph objects keep their raw rows.
  const raw = glyph('A', 2.7, 0, 0);
  slotText({glyphs: [raw]});
  assert.equal(raw.line, 2.7);
  // Repeated calls are independent objects with equal content.
  const first = slotText({glyphs: [glyph('A', 0, 0, 0)]});
  const second = slotText({glyphs: [glyph('A', 0, 0, 0)]});
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.notEqual(first.bounds, second.bounds);
});

test('slotText bounds zero, negative, and NaN metrics', () => {
  // Size comes from the whole buffer; a non-positive maximum cannot lay out.
  assert.equal(slotText({glyphs: [glyph('A', 0, 0, 0, {size: 0})]}), undefined);
  assert.equal(slotText({glyphs: [glyph('A', 0, 0, 0, {size: -5})]}), undefined);
  assert.equal(slotText({glyphs: [glyph('A', 0, 0, 0, {size: NaN})]}), undefined);
  assert.equal(slotText({glyphs: [glyph('A', 0, 0, 0, {height: -1})]}), undefined);
  assert.equal(
    slotText({glyphs: [glyph('A', 0, 0, 0, {size: NaN}), glyph('B', 0, 20, 0, {size: 7})]}).size,
    7,
  );
  // Alpha: NaN, negative, and Infinity are unrevealed; fractional is visible.
  assert.equal(slotText({glyphs: [glyph('A', 0, 0, 0, {alpha: NaN})]}), undefined);
  assert.equal(slotText({glyphs: [glyph('A', 0, 0, 0, {alpha: -1})]}), undefined);
  assert.equal(slotText({glyphs: [glyph('A', 0, 0, 0, {alpha: Infinity})]}), undefined);
  assert.equal(slotText({glyphs: [glyph('A', 0, 0, 0, {alpha: 0.5})]}).text, 'A');
  // Invalid colors default to black; the maximum visible alpha wins.
  const styled = slotText({
    glyphs: [glyph('A', 0, 0, 0, {color: NaN, alpha: 10}), glyph('B', 0, 20, 0, {alpha: 40})],
  });
  assert.equal(styled.color, 0);
  assert.equal(styled.alpha, 40);
  // Zero width/height alone cannot produce a positive-area bound.
  assert.equal(slotText({glyphs: [glyph('A', 0, 0, 0, {width: 0})]}), undefined);
  assert.equal(
    slotText({glyphs: [glyph('A', 0, 0, 0, {width: 0}), glyph('B', 0, 20, 0)]}).text,
    'AB',
  );
  // Empty text is a valid glyph that still contributes its cell.
  assert.equal(slotText({glyphs: [glyph('', 0, 0, 0)]}).text, '');
});

test('slotText rejects spans beyond the line limit and unsafe rows', () => {
  // 0x10000 rows is the largest accepted span.
  const boundary = slotText({
    glyphs: [glyph('A', 0, 0, 0), glyph('B', 0xffff, 20, 0, {alpha: 0})],
  });
  assert.equal(boundary.lines, 0x10000);
  assert.equal(boundary.text, 'A');
  assert.equal(boundary.visualText, 'A');
  assert.equal(slotText({glyphs: [glyph('A', 0, 0, 0), glyph('B', 0x10000, 20, 0)]}), undefined);
  // Rows beyond the safe integer range cannot index a line array.
  assert.equal(slotText({glyphs: [glyph('A', 0, 0, 0), glyph('B', 2 ** 53, 20, 0)]}), undefined);
});

test('slotText sanitizes clip rectangles and effect metrics', () => {
  const slot = (extra) => slotText({glyphs: [glyph('A', 0, 0, 0, extra)]});
  // Malformed clips are ignored instead of hiding the glyph or poisoning bounds.
  const malformed = slot({clip: {x: Infinity, y: 0, width: 20, height: 30}});
  assert.equal(malformed.clipped, false);
  assert.deepEqual(malformed.clip, {x: 0, y: 0, width: 20, height: 30});
  const nanClip = slot({clip: {x: 0, y: 0, width: NaN, height: 30}});
  assert.equal(nanClip.text, 'A');
  assert.equal(nanClip.clipped, false);
  const negativeClip = slot({clip: {x: 0, y: 0, width: -5, height: 30}});
  assert.equal(negativeClip.text, 'A');
  // A zero-area clip marks the glyph unrevealed: a space, not its text, and a
  // slot whose only glyph is fully clipped has nothing to show.
  assert.equal(slot({clip: {x: 0, y: 0, width: 0, height: 30}}), undefined);
  const emptyClip = slotText({
    glyphs: [glyph('A', 0, 0, 0, {clip: {x: 0, y: 0, width: 0, height: 30}}), glyph('B', 0, 20, 0)],
  });
  assert.equal(emptyClip.text, ' B');
  assert.equal(emptyClip.clipped, false);
  // A real clip unions into the slot clip and reports clipped.
  const clipped = slot({clip: {x: 5, y: 5, width: 20, height: 30}});
  assert.equal(clipped.clipped, true);
  assert.deepEqual(clipped.clip, {x: 5, y: 5, width: 20, height: 30});
  // NaN shadow offsets and non-positive outline radii must not dilate the clip.
  const inert = slot({
    shadows: [{x: NaN, y: NaN, color: 0, alpha: 1}],
    outline: {radiusX: -2, radiusY: NaN, color: 0, alpha: 1},
  });
  assert.deepEqual(inert.clip, {x: 0, y: 0, width: 20, height: 30});
  // Negative shadow offsets are valid directions and still dilate.
  const directional = slot({shadows: [{x: NaN, y: -3, color: 0, alpha: 1}]});
  assert.deepEqual(directional.clip, {x: 0, y: -3, width: 20, height: 33});
  // Effects keep their original objects; a non-array shadow list becomes [].
  const shadows = [{x: 1, y: 1, color: 0, alpha: 1}];
  const withEffects = slot({shadows, outline: {radiusX: 1, radiusY: 1, color: 0, alpha: 1}});
  assert.equal(withEffects.shadows, shadows);
  assert.deepEqual(slot({shadows: 'x'}).shadows, []);
  assert.equal(slot({shadows: 'x'}).outline, undefined);
});

// ---------------------------------------------------------- raster text

const storageOf = (bytes) => {
  const storage = {
    bytes: Uint8Array.from(bytes),
    cloneRange(offset, length) {
      return storageOf(this.bytes.slice(offset, offset + length));
    },
  };
  return storage;
};
const bitmapOf = (storage, width, height, extra = {}) => ({
  storage,
  offset: 0,
  stride: width,
  bytesPerPixel: 1,
  width,
  height,
  ...extra,
});
const planeOf = (width = 10, height = 10, fill = 0) =>
  bitmapOf(storageOf(new Array(width * height).fill(fill)), width, height);

test('raster text rejects invalid descriptors without throwing', () => {
  const throwing = {
    get bytes() {
      throw new Error('gone');
    },
    cloneRange: () => storageOf([0]),
  };
  const shortBlank = {
    bytes: new Uint8Array(100),
    cloneRange: () => storageOf([0, 0, 0]),
  };
  const descriptors = [
    null,
    undefined,
    {},
    bitmapOf(null, 10, 10),
    bitmapOf(storageOf(new Array(99).fill(0)), 10, 10),
    bitmapOf(storageOf(new Array(100).fill(0)), 10, 10, {stride: 0}),
    bitmapOf(storageOf(new Array(100).fill(0)), 10, 10, {stride: -10}),
    bitmapOf(storageOf(new Array(100).fill(0)), 10, 10, {stride: 10.5}),
    bitmapOf(storageOf(new Array(100).fill(0)), 10, 10, {offset: -1}),
    bitmapOf(storageOf(new Array(100).fill(0)), 10, 10, {offset: 1.5}),
    bitmapOf(storageOf(new Array(100).fill(0)), 10, 10, {bytesPerPixel: 0}),
    bitmapOf(storageOf(new Array(100).fill(0)), 0, 10),
    bitmapOf(storageOf(new Array(100).fill(0)), 10, 0),
    bitmapOf(throwing, 10, 10),
    bitmapOf(shortBlank, 10, 10),
  ];
  for (const bitmap of descriptors) {
    assert.doesNotThrow(() => recordRasterText(bitmap, 'A', {size: 10}));
    assert.deepEqual(readRasterText(bitmap), []);
    assert.equal(hasRasterText(bitmap), false);
    assert.equal(rasterTextBitmap(bitmap), bitmap);
    assert.doesNotThrow(() => clearRasterTextPresentation(bitmap));
    assert.doesNotThrow(() => decorateRasterText(bitmap, {}));
  }
});

test('recordRasterText sanitizes numeric style metrics', () => {
  const recorded = (style, text = 'A') => {
    const bitmap = planeOf();
    recordRasterText(bitmap, text, {size: 10, ...style});
    return readRasterText(bitmap)[0];
  };
  const plain = recorded({});
  assert.deepEqual(
    [plain.weight, plain.bold, plain.stretch, plain.color, plain.alpha, plain.family],
    [400, false, 1, 0xffffff, 255, 'serif'],
  );
  assert.equal(plain.vertical, false);
  assert.equal('pitch' in plain, false);
  // Non-finite alpha/color/weight fall back; a finite zero weight does not.
  assert.equal(recorded({alpha: NaN}).alpha, 255);
  assert.equal(recorded({alpha: Infinity}).alpha, 255);
  assert.equal(recorded({alpha: 0}).alpha, 0);
  assert.equal(recorded({weight: NaN}).weight, 400);
  assert.equal(recorded({weight: 0}).weight, 400);
  assert.equal(recorded({weight: -100}).weight, 400);
  assert.equal(recorded({weight: Infinity}).weight, 400);
  assert.equal(recorded({weight: 800}).bold, true);
  assert.deepEqual(
    [recorded({weight: NaN, bold: true}).weight, recorded({bold: true}).bold],
    [700, true],
  );
  assert.equal(recorded({weight: 800, bold: false}).bold, false);
  assert.equal(recorded({color: NaN}).color, 0xffffff);
  assert.equal(recorded({color: Infinity}).color, 0xffffff);
  assert.equal(recorded({color: 0}).color, 0);
  // Stretch only accepts a positive finite scale.
  for (const stretch of [0, -2, NaN, Infinity]) {
    assert.equal(recorded({stretch}).stretch, 1);
  }
  assert.equal(recorded({stretch: 2}).stretch, 2);
  // Pitch needs a non-negative finite advance; zero is a real advance.
  for (const pitch of [-1, NaN, Infinity]) {
    assert.equal('pitch' in recorded({pitch}), false, String(pitch));
  }
  assert.equal(recorded({pitch: 0}).pitch, 0);
  assert.equal(recorded({family: 42}).family, 'serif');
  assert.equal(recorded({family: ''}).family, '');
  assert.equal(recorded({vertical: 1}).vertical, false);
  assert.equal(recorded({vertical: true}).vertical, true);
});

test('recordRasterText guards non-finite geometry and clears its region', () => {
  const bitmap = bitmapOf(storageOf(new Array(400).fill(0)), 20, 20);
  recordRasterText(bitmap, '一', {x: 0, y: 0, size: 10, width: 10, height: 10});
  assert.equal(readRasterText(bitmap).length, 1);
  const invalid = [
    {x: NaN},
    {x: Infinity},
    {y: -Infinity},
    {size: 0},
    {size: -10},
    {size: NaN},
    {size: Infinity},
    {width: 0},
    {width: -10},
    {width: NaN},
    {height: -10},
    {height: NaN},
  ];
  for (const style of invalid) {
    recordRasterText(bitmap, '二', {x: 0, y: 0, size: 10, width: 10, height: 10});
    assert.equal(readRasterText(bitmap).length, 1);
    recordRasterText(bitmap, '二', {x: 0, y: 0, size: 10, width: 10, height: 10, ...style});
    // Recording replaces the descriptor region even when the draw is rejected.
    assert.deepEqual(readRasterText(bitmap), [], JSON.stringify(style));
    assert.equal(hasRasterText(bitmap), true);
  }
  // A glyph wholly outside the bitmap still clears but records nothing.
  recordRasterText(bitmap, '三', {x: -100, y: -100, size: 10, width: 10, height: 10});
  assert.deepEqual(readRasterText(bitmap), []);
  // Decorative passes and non-string text never produce a glyph.
  recordRasterText(bitmap, '四', {size: 10, decorative: true});
  assert.deepEqual(readRasterText(bitmap), []);
  recordRasterText(bitmap, null, {size: 10});
  assert.deepEqual(readRasterText(bitmap), []);
  recordRasterText(bitmap, 5, {size: 10});
  assert.deepEqual(readRasterText(bitmap), []);
  // A missing style object falls back to the descriptor height as the size.
  recordRasterText(bitmap, 'A', null);
  assert.equal(readRasterText(bitmap)[0].width, 10);
});

test('recordRasterText width heuristic counts code points and caps at the bitmap', () => {
  const bitmap = bitmapOf(storageOf(new Array(1000).fill(0)), 100, 10);
  const widthOf = (text, style = {}) => {
    recordRasterText(bitmap, text, {size: 10, ...style});
    return readRasterText(bitmap)[0]?.width;
  };
  assert.equal(widthOf(''), undefined);
  assert.equal(widthOf('A'), 5);
  assert.equal(widthOf('あ'), 10);
  // A surrogate pair is one unit (one full-width cell), not two.
  assert.equal(widthOf('\u{1f600}'), 10);
  assert.equal(widthOf('\u{1f600}A'), 15);
  // A lone surrogate is still one code point.
  assert.equal(widthOf('\ud800'), 10);
  assert.equal(widthOf('あ'.repeat(30)), 100);
  assert.equal(widthOf('あ', {width: 33, pitch: 40}), 33);
});

test('raster text tolerates reallocated storages on clear and sync', () => {
  const storage = storageOf(new Array(100).fill(0));
  const bitmap = bitmapOf(storage, 10, 10);
  recordRasterText(bitmap, '再', {x: 0, y: 0, size: 10, width: 10, height: 10});
  assert.equal(readRasterText(bitmap).length, 1);
  // A native reallocation replaces the byte array behind the plane's blank
  // clone. Row writes must not run past that clone.
  const grown = Uint8Array.from({length: 200}, (_, i) => (i % 7) + 1);
  storage.bytes = grown;
  const cropped = bitmapOf(storage, 10, 10, {offset: 100});
  assert.doesNotThrow(() => syncTextlessPixels(cropped));
  const blank = rasterTextBitmap(bitmap).storage.bytes;
  assert.equal(blank.length, 100);
  assert.ok(
    blank.every((byte) => byte === 0),
    'blank plane untouched',
  );
  // Clearing through the stale descriptor is a no-op, not a partial clear.
  assert.doesNotThrow(() => clearRasterTextPresentation(cropped));
  assert.equal(hasRasterText(bitmap), true);
  assert.equal(readRasterText(bitmap).length, 1);
  // A destination whose bytes no longer match its blank plane is refused, so
  // its own glyphs survive untouched.
  const destination = bitmapOf(storageOf(new Array(100).fill(0)), 10, 10);
  recordRasterText(destination, '残', {x: 0, y: 0, size: 10, width: 10, height: 10});
  destination.storage.bytes = new Uint8Array(150);
  assert.doesNotThrow(() => copyRasterTextPresentation(destination, bitmap));
  assert.deepEqual(
    readRasterText(destination).map((g) => g.text),
    ['残'],
  );
  // Once the descriptor matches the plane again, a full clear retires it.
  storage.bytes = Uint8Array.from(new Array(100).fill(0));
  clearRasterTextPresentation(bitmap);
  assert.equal(hasRasterText(bitmap), false);
});

test('syncTextlessPixels mirrors rows and ignores invalid or absent planes', () => {
  const storage = storageOf(new Array(100).fill(3));
  const bitmap = bitmapOf(storage, 10, 10);
  recordRasterText(bitmap, '同', {x: 0, y: 0, size: 10, width: 10, height: 10});
  const blank = rasterTextBitmap(bitmap).storage.bytes;
  storage.bytes.fill(9, 10, 20); // native changed row 1
  syncTextlessPixels(bitmapOf(storage, 10, 1, {offset: 10, stride: 10}));
  assert.equal(blank[10], 9);
  assert.equal(blank[20], 0); // row 2 still zeroed by the record
  // Invalid descriptors and storages without a plane are no-ops.
  assert.doesNotThrow(() => syncTextlessPixels(bitmapOf(storage, 10, 10, {stride: 0})));
  assert.doesNotThrow(() => syncTextlessPixels(null));
  const bare = storageOf(new Array(100).fill(3));
  assert.doesNotThrow(() => syncTextlessPixels(bitmapOf(bare, 10, 10)));
  assert.deepEqual([...bare.bytes], [...new Array(100).fill(3)]);
});

test('decorateRasterText sanitizes outlines and shadow lists', () => {
  const effectOf = (effect) => {
    const bitmap = planeOf(20, 20);
    recordRasterText(bitmap, '飾', {x: 0, y: 0, size: 10, width: 10, height: 10});
    decorateRasterText(bitmap, effect);
    const glyph = readRasterText(bitmap)[0];
    return [glyph.outline, glyph.shadows];
  };
  // Non-positive or non-finite radii drop the whole outline.
  assert.deepEqual(effectOf({outline: {radiusX: NaN, radiusY: 1, color: 0, alpha: 255}}), [
    undefined,
    undefined,
  ]);
  assert.deepEqual(effectOf({outline: {radiusX: 1, radiusY: -1, color: 0, alpha: 255}}), [
    undefined,
    undefined,
  ]);
  // Weights must be a numeric array; one NaN invalidates the outline.
  assert.deepEqual(
    effectOf({outline: {radiusX: 1, radiusY: 1, color: 0, alpha: 255, weights: [1, NaN]}}),
    [undefined, undefined],
  );
  const weighted = {radiusX: 1, radiusY: 1, color: 0, alpha: 255, weights: [0.5, 1]};
  assert.equal(effectOf({outline: weighted})[0], weighted);
  // Invalid shadow entries are filtered; a non-array becomes no effect.
  const shadows = effectOf({
    shadows: [{x: 1, y: 1, color: 0, alpha: 255}, {x: NaN, y: 0, color: 0, alpha: 1}, null],
  })[1];
  assert.deepEqual(shadows, [{x: 1, y: 1, color: 0, alpha: 255}]);
  assert.deepEqual(effectOf({shadows: 'x'})[1], undefined);
  assert.deepEqual(effectOf({shadows: []})[1], []);
  // Non-object effects and descriptors without a plane are ignored.
  assert.doesNotThrow(() => decorateRasterText(planeOf(20, 20), null));
  assert.doesNotThrow(() => decorateRasterText(planeOf(), {outline: weighted}));
  assert.doesNotThrow(() => decorateRasterText(null, {outline: weighted}));
});

test('raster text operations reject non-finite opacity, color, and maps', () => {
  const source = () => {
    const bitmap = planeOf(20, 20, 1);
    recordRasterText(bitmap, '移', {x: 0, y: 0, size: 10, width: 10, height: 10, pitch: 12});
    return bitmap;
  };
  const destination = () => planeOf(30, 30, 2);
  const run = (options) => {
    const bitmap = destination();
    withRasterText(() => {}, {source: 1, destination: 0, ...options})(bitmap, source());
    return bitmap;
  };
  // A NaN map result places nothing but keeps the plane alive.
  const unmapped = run({map: () => [NaN, 0]});
  assert.deepEqual(readRasterText(unmapped), []);
  assert.equal(hasRasterText(unmapped), true);
  assert.deepEqual(readRasterText(run({opacity: () => NaN})), []);
  assert.deepEqual(readRasterText(run({opacity: () => Infinity})), []);
  assert.deepEqual(readRasterText(run({sourceOpacity: () => NaN})), []);
  // A NaN color keeps the captured color instead of poisoning it.
  assert.equal(readRasterText(run({color: () => NaN}))[0].color, 0xffffff);
  // Bookkeeping-only operations honor the same guards: replace clears the
  // destination region and a non-finite opacity adds nothing back.
  const recorded = destination();
  recordRasterText(recorded, '旧', {size: 10, width: 10, height: 10});
  recordRasterTextOperation(
    {source: 1, destination: 0, replace: true, opacity: () => NaN},
    [recorded, source()],
    0,
  );
  assert.deepEqual(readRasterText(recorded), []);
  assert.equal(hasRasterText(recorded), true);
  // applied=false suppresses bookkeeping entirely.
  const held = destination();
  recordRasterTextOperation({source: 1, destination: 0, applied: () => false}, [held, source()], 0);
  assert.deepEqual(readRasterText(held), []);
  // rasterTextArguments swaps bitmaps for their blank planes and leaves other
  // arguments untouched.
  const original = planeOf(4, 4);
  recordRasterText(original, 'A', {size: 4});
  const [alternate, untouched] = rasterTextArguments({}, [original, 'x']);
  assert.equal(alternate.storage, rasterTextBitmap(original).storage);
  assert.notEqual(alternate.storage, original.storage);
  assert.equal(untouched, 'x');
});

test('cloneRasterText rejects invalid ranges and mismatched targets', () => {
  const source = planeOf(20, 20);
  recordRasterText(source, '刻', {x: 12, y: 12, size: 5, width: 5, height: 5});
  const targetOf = (length) => storageOf(new Array(length).fill(0));
  for (const [offset, length] of [
    [-1, 10],
    [0, -1],
    [0, 401],
    [10.5, 10],
    [0, 10.5],
  ]) {
    const target = targetOf(10);
    cloneRasterText(source.storage, target, offset, length);
    assert.equal(hasRasterText(bitmapOf(target, 10, 1)), false, `${offset},${length}`);
  }
  // The target must be exactly the cloned length.
  const short = targetOf(9);
  cloneRasterText(source.storage, short, 0, 10);
  assert.equal(hasRasterText(bitmapOf(short, 9, 1)), false);
  const mismatched = targetOf(11);
  cloneRasterText(source.storage, mismatched, 0, 10);
  assert.equal(hasRasterText(bitmapOf(mismatched, 11, 1)), false);
  // A valid range still clones.
  const valid = targetOf(10);
  cloneRasterText(source.storage, valid, 10 * 20 + 10, 10);
  assert.equal(hasRasterText(bitmapOf(valid, 10, 1)), true);
  // Primitive inputs to the plane bookkeeping are ignored.
  assert.doesNotThrow(() => releaseRasterText(null));
  assert.doesNotThrow(() => releaseRasterText(undefined));
  assert.doesNotThrow(() => snapshotRasterText(null)());
  assert.doesNotThrow(() => cloneRasterText(null, targetOf(1), 0, 1));
});
