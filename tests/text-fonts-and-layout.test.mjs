// CP932 conversion, GDI font-family enumeration, vertical `@` forms, glyph
// slots / DOM text layout, raster-text planes, and the clipboard text hook.
//
// Expectation sources (no game-name selection anywhere):
// - CP932: Windows MultiByteToWideChar / WideCharToMultiByte(932) semantics as
//   documented in src/text/cp932.ts (undefined codes -> U+30FB, best-fit
//   encoding, `?` when no code exists), the tables in cp932-data.ts.
// - Font enumeration: SiglusEngine.exe 1.1.141.3 — 0x6beb80 fills a LOGFONTW
//   with lfCharSet 0x80 at 0x6bebf7 and calls EnumFontFamiliesExW through the
//   import at 0x6bec23 with callback 0x6bee60 (registered at 0x6bec1c), which
//   rejects non-TrueType faces and handles `@` vertical faces.
// - Vertical forms: GDI `@` face rasterization (CreateFontIndirectW font
//   cache at 0x6db3d0), measured alternates documented in gdi-vertical-forms.ts.
// - Raster planes / slots / hook: the contracts documented in their modules.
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
import {
  browserDrawsFamily,
  enumerateGdiFontFamiliesA,
  enumerateGdiFontFamiliesW,
  gdiFamilyName,
  supportsGdiCharset,
} from '../dist/text/gdi-font-families.js';
import {
  gdiVerticalCell,
  gdiVerticalForms,
  rotateCellClockwise,
} from '../dist/text/gdi-vertical-forms.js';
import {slotText} from '../dist/text/glyph-slots.js';
import {reflowTextRows} from '../dist/text/dom-glyph-slots.js';
import {
  decorateRasterText,
  hasRasterText,
  isRasterTextPresentation,
  readRasterText,
  recordRasterText,
  recordRasterTextOperation,
  releaseRasterText,
  rasterTextBitmap,
  rasterTextGlyphKey,
  snapshotRasterText,
  syncTextlessPixels,
  visibleRasterText,
  withRasterText,
  clearRasterTextPresentation,
  copyRasterTextPresentation,
  cloneRasterText,
} from '../dist/text/raster-text.js';
import {
  defaultDomTextStyle,
  domTextFamily,
  getDomTextStyle,
  hasDomTextFont,
  hasDomTextRules,
  normalizeDomTextStyle,
  replacesDomTextFamily,
  setDomTextStyle,
  subscribeDomTextStyle,
} from '../dist/text/dom-text-style.js';
import {
  getTextHookMode,
  normalizeTextHookMode,
  publishTextHookLine,
  setTextHookMode,
} from '../dist/text/text-hook.js';

const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const units = (text) => [...text].map((c) => c.codePointAt(0));

// ---------------------------------------------------------------- CP932

test('cp932 lead bytes follow IsDBCSLeadByteEx(932) ranges', () => {
  for (const b of [0x00, 0x40, 0x7f, 0x80, 0xa0, 0xdf, 0xfd, 0xfe, 0xff])
    assert.equal(isCp932LeadByte(b), false, b.toString(16));
  for (const b of [0x81, 0x9f, 0xe0, 0xfc]) assert.equal(isCp932LeadByte(b), true, b.toString(16));
  // Every byte in the two lead ranges, and no gaps inside them.
  for (let b = 0x81; b <= 0x9f; b++) assert.equal(isCp932LeadByte(b), true);
  for (let b = 0xe0; b <= 0xfc; b++) assert.equal(isCp932LeadByte(b), true);
  assert.equal(isCp932LeadByte(0x181), false);
  assert.equal(isCp932LeadByte(-1), false);
});

test('cp932 single bytes: ASCII, yen/backslash area, and CP932 private singles', () => {
  const one = (b) => decodeCp932(Uint8Array.from([b]));
  assert.equal(one(0x41), 'A');
  assert.equal(one(0x5c), '\\'); // CP932 keeps U+005C, not U+00A5
  assert.equal(one(0x7e), '~'); // CP932 keeps U+007E, overlines are double-byte
  assert.equal(one(0x00), '\u0000');
  assert.equal(units(one(0x80))[0], 0x0080);
  assert.equal(units(one(0xa0))[0], 0xf8f0); // private-use singles FD..FF, A0
  assert.equal(units(one(0xfd))[0], 0xf8f1);
  assert.equal(units(one(0xfe))[0], 0xf8f2);
  assert.equal(units(one(0xff))[0], 0xf8f3);
  assert.equal(one(0xa1), '｡'); // half-width katakana stay single-byte (U+FF61)
  assert.equal(one(0xb1), 'ｱ');
  assert.equal(one(0xdf), 'ﾟ');
  // A lone lead byte decodes on its own to the undefined-code replacement.
  assert.equal(one(0x81), '・');
  assert.equal(one(0xe0), '・');
});

test('cp932 double-byte codes, undefined codes, and the zero-trail rule', () => {
  const dec = (bs) => decodeCp932(Uint8Array.from(bs));
  assert.equal(dec([0x81, 0x40]), '　'); // U+3000 ideographic space
  assert.equal(dec([0x81, 0x41]), '、');
  assert.equal(dec([0x81, 0x45]), '・');
  assert.equal(dec([0x82, 0xa0]), 'あ');
  assert.equal(units(dec([0x81, 0x40]))[0], 0x3000);
  assert.equal(units(dec([0xfa, 0xb1]))[0], 0xfa11); // NEC special row
  assert.equal(units(dec([0xed, 0x95]))[0], 0xfa11); // IBM extension row, same char
  assert.equal(dec([0x81, 0x60]), '～');
  assert.equal(dec([0x81, 0x5c]), '―');
  // Undefined pair inside the valid trail range decodes to U+30FB.
  assert.equal(dec([0xfc, 0xfc]), '・');
  // A lead byte followed by 0x00 decodes on its own; the zero is its own code.
  assert.deepEqual(units(dec([0x81, 0x00, 0x41])), [0x30fb, 0x0000, 0x0041]);
  assert.deepEqual(units(dec([0x81])), [0x30fb]);
  // Mixed text keeps byte alignment across pairs and singles.
  assert.equal(dec([0x82, 0xa0, 0x41, 0x81, 0x41, 0xb1]), 'あA、ｱ');
  assert.equal(dec([]), '');
});

test('cp932 decode/encode sweeps: every single byte is one unit and round-trips exactly', () => {
  for (let b = 0; b < 256; b++) {
    const text = decodeCp932(Uint8Array.from([b]));
    assert.equal(Array.from(text).length, 1, b.toString(16));
    if (!isCp932LeadByte(b)) {
      const back = encodeCp932Exact(text);
      assert.notEqual(back, null, `byte ${b.toString(16)}`);
      assert.deepEqual([...back], [b], `byte ${b.toString(16)}`);
    }
  }
});

test('cp932 encode: exact codes, best-fit codes, and ? fallbacks', () => {
  assert.equal(hex(encodeCp932('A')), '41');
  assert.equal(hex(encodeCp932('あ')), '82a0');
  assert.equal(hex(encodeCp932('Ａ')), '8260');
  assert.equal(hex(encodeCp932('ｱ')), 'b1');
  assert.equal(hex(encodeCp932('～')), '8160'); // U+FF5E exact
  assert.equal(hex(encodeCp932('￥')), '818f'); // U+FFE5 exact
  assert.equal(hex(encodeCp932('・')), '8145');
  // Best-fit only: encodes, but does not round-trip, so Exact reports null.
  assert.equal(hex(encodeCp932('¥')), '5c'); // U+00A5 best-fit to backslash
  assert.equal(encodeCp932Exact('¥'), null);
  assert.equal(hex(encodeCp932('é')), '65'); // U+00E9 best-fit to 'e'
  assert.equal(encodeCp932Exact('é'), null);
  // No code at all: U+301C (wave dash) has no CP932 code; best fit gives '?'.
  assert.equal(hex(encodeCp932('〜')), '3f');
  assert.equal(encodeCp932Exact('〜'), null);
  assert.equal(hex(encodeCp932('\uFFFD')), '3f'); // replacement char itself: no code
  assert.equal(encodeCp932Exact('\uFFFD'), null);
  // Astral characters are two UTF-16 units, each `?`; lone surrogates likewise.
  assert.equal(hex(encodeCp932('\u{10bb7}')), '3f3f');
  assert.equal(hex(encodeCp932('\uD800')), '3f');
  assert.equal(hex(encodeCp932('\uDC00')), '3f');
  assert.deepEqual([...encodeCp932('')], []);
  assert.deepEqual([...encodeCp932Exact('')], []); // empty text is exact, not null
  // NUL has an exact code.
  assert.deepEqual([...encodeCp932Exact('\u0000')], [0]);
  assert.equal(decodeCp932(Uint8Array.from([0xfc, 0xfc])), '・'); // undefined pair
  assert.notEqual(encodeCp932Exact('・'), null); // defined code for U+30FB exists
  assert.equal(hex(encodeCp932Exact('・')), '8145');
});

test('cp932 encodeCp932Exact round-trips ordinary Japanese text', () => {
  for (const text of ['イベント01', '日本語テスト', 'ABCあいうｱｲ', '、。「」～', 'MS 明朝']) {
    const bytes = encodeCp932Exact(text);
    assert.notEqual(bytes, null, text);
    assert.equal(decodeCp932(bytes), text);
  }
  assert.equal(encodeCp932Exact('日本語\u{10bb7}'), null);
});

test('cp932 unit/code accessors mask to WORD instead of returning undefined', () => {
  assert.equal(decodeCp932Code(0x8140), 0x3000);
  assert.equal(decodeCp932Code(0x18140), 0x3000);
  assert.equal(decodeCp932Code(0x81), 0x30fb); // lone lead: replacement fill
  assert.equal(typeof decodeCp932Code(-1), 'number');
  assert.equal(decodeCp932Code(-1), 0x30fb); // 0xFFFF is an undefined pair
  assert.equal(encodeCp932Unit(0x41), 0x41);
  assert.equal(encodeCp932Unit(0x10041), 0x41);
  assert.equal(encodeCp932Unit(0x3042), 0x82a0);
  assert.equal(encodeCp932Unit(0x10bb7 & 0xffff), 0x3f); // low surrogate: no code
  assert.equal(typeof encodeCp932Unit(Number.NaN), 'number');
});

// ------------------------------------------------------- GDI font families

const nameRec = (unicode, language, extra = {}) => ({
  id: 1,
  platform: 3,
  language,
  unicode,
  ...extra,
});
const meta = (names, ranges, fixedPitch = false) => ({names, codePageRanges: ranges, fixedPitch});
const faceOf = (family, ranges, names = [nameRec(family, 0x409)], fixedPitch = false) => ({
  family,
  data: meta(names, ranges, fixedPitch),
});
const SJIS_BIT = 1 << 17;

test('supportsGdiCharset maps charsets to OS/2 code-page-range bits', () => {
  const pairs = [
    [0, 0],
    [238, 1],
    [204, 2],
    [161, 3],
    [162, 4],
    [177, 5],
    [178, 6],
    [186, 7],
    [163, 8],
    [222, 16],
    [128, 17],
    [134, 18],
    [129, 19],
    [136, 20],
    [130, 21],
    [77, 29],
    [255, 30],
    [2, 31],
  ];
  for (const [charset, bit] of pairs) {
    assert.equal(supportsGdiCharset(meta([], [1 << bit, 0]), charset), true, `charset ${charset}`);
    assert.equal(supportsGdiCharset(meta([], [0, 0]), charset), false, `charset ${charset} clear`);
    // The second range dword must not satisfy a first-dword bit.
    assert.equal(
      supportsGdiCharset(meta([], [0, 1 << bit]), charset),
      false,
      `charset ${charset} high`,
    );
  }
  // DEFAULT_CHARSET lists every face, even without range data.
  assert.equal(supportsGdiCharset(meta([], null), 1), true);
  assert.equal(supportsGdiCharset(meta([], [0, 0]), 1), true);
  // Unknown charsets are never listed, whatever the ranges say.
  assert.equal(supportsGdiCharset(meta([], [0xffffffff, 0xffffffff]), 99), false);
  assert.equal(supportsGdiCharset(meta([], null), 0), false);
});

test('gdiFamilyName prefers Japanese, then US English, then first Windows name', () => {
  const jp = nameRec('ＭＳ 明朝', 0x411);
  const en = nameRec('MS Mincho', 0x409);
  const other = nameRec('Autre', 0x40c);
  assert.equal(gdiFamilyName(meta([en, jp], null), 'FB', true), 'ＭＳ 明朝');
  assert.equal(gdiFamilyName(meta([jp, en], null), 'FB', false), 'MS Mincho');
  assert.equal(gdiFamilyName(meta([other, en], null), 'FB', true), 'MS Mincho');
  assert.equal(gdiFamilyName(meta([other], null), 'FB', true), 'Autre');
  assert.equal(gdiFamilyName(meta([], null), 'FB', true), 'FB');
  // Non-Windows platforms and non-family name IDs do not count.
  const mac = {id: 1, platform: 1, language: 0, unicode: 'MacFamily'};
  const style = {id: 2, platform: 3, language: 0x409, unicode: 'Regular'};
  assert.equal(gdiFamilyName(meta([mac, style], null), 'FB', true), 'FB');
  assert.equal(gdiFamilyName(meta([mac, en], null), 'FB', true), 'MS Mincho');
});

test('gdiFamilyName treats an empty name record as absent', () => {
  const en = nameRec('MS Mincho', 0x409);
  assert.equal(gdiFamilyName(meta([nameRec('', 0x411), en], null), 'FB', true), 'MS Mincho');
  assert.equal(gdiFamilyName(meta([nameRec('', 0x409)], null), 'FB', false), 'FB');
  assert.equal(gdiFamilyName(meta([nameRec('', 0x411)], null), 'FB', true), 'FB');
});

test('enumerateGdiFontFamiliesW: per-charset entries, horizontal before vertical', () => {
  const both = (1 << 17) | (1 << 18); // SHIFTJIS + GB2312
  const out = enumerateGdiFontFamiliesW([faceOf('Fam', [both, 0], undefined, true)], false);
  assert.deepEqual(
    out.map((e) => [e.name, e.charset, e.fixedPitch, e.fontType]),
    [
      ['Fam', 128, true, 4],
      ['@Fam', 128, true, 4],
      ['Fam', 134, true, 4],
      ['@Fam', 134, true, 4],
    ],
  );
  // ANSI/OEM charsets have no `@` vertical face.
  const latin = enumerateGdiFontFamiliesW([faceOf('Lat', [1, 0])], false);
  assert.deepEqual(
    latin.map((e) => e.name),
    ['Lat'],
  );
  const oem = enumerateGdiFontFamiliesW([faceOf('Oem', [1 << 30, 0])], false);
  assert.deepEqual(
    oem.map((e) => [e.name, e.charset]),
    [['Oem', 255]],
  );
  // Face order is preserved, and a face supporting no charset adds nothing.
  const ordered = enumerateGdiFontFamiliesW(
    [faceOf('B', [SJIS_BIT, 0]), faceOf('A', [SJIS_BIT, 0]), faceOf('None', null)],
    false,
  );
  assert.deepEqual(
    ordered.filter((e) => !e.name.startsWith('@')).map((e) => e.name),
    ['B', 'A'],
  );
});

test('enumerateGdiFontFamiliesW dedups by charset+name, first face wins', () => {
  const first = faceOf('Same', [SJIS_BIT, 0]);
  const second = faceOf('Same', [SJIS_BIT | 1, 0]); // also ANSI
  const out = enumerateGdiFontFamiliesW([first, second], false);
  assert.deepEqual(
    out.map((e) => `${e.charset}:${e.name}`),
    ['128:Same', '128:@Same', '0:Same'],
  );
  // Japanese locale picks the 0x411 name for enumeration.
  const jpFace = {
    family: 'FB',
    data: meta([nameRec('MS Mincho', 0x409), nameRec('ＭＳ 明朝', 0x411)], [SJIS_BIT, 0]),
  };
  assert.equal(enumerateGdiFontFamiliesW([jpFace], true)[0].name, 'ＭＳ 明朝');
  assert.equal(enumerateGdiFontFamiliesW([jpFace], false)[0].name, 'MS Mincho');
});

test('enumerateGdiFontFamiliesW truncates names to the 31-unit LOGFONTW face name', () => {
  const out = enumerateGdiFontFamiliesW([faceOf('A'.repeat(40), [SJIS_BIT, 0])], false);
  assert.deepEqual(
    out.map((e) => e.name),
    ['A'.repeat(31), '@' + 'A'.repeat(30)],
  );
  for (const e of out) assert.ok(e.name.length <= 31);
  // A face whose name records are empty falls back to its family name; with
  // no usable name at all it contributes nothing.
  const empty = {family: 'FB', data: meta([nameRec('', 0x409)], [SJIS_BIT, 0])};
  assert.deepEqual(
    enumerateGdiFontFamiliesW([empty], true).map((e) => e.name),
    ['FB', '@FB'],
  );
  const nameless = {family: '', data: meta([nameRec('', 0x409)], [SJIS_BIT, 0])};
  assert.deepEqual(enumerateGdiFontFamiliesW([nameless], true), []);
});

test('enumerateGdiFontFamiliesA lists each CP932-encodable family once, first face kept', () => {
  const sjis = [SJIS_BIT, 0];
  const first = faceOf('Dup', sjis);
  const second = faceOf('Dup', sjis);
  const out = enumerateGdiFontFamiliesA([first, second, faceOf('Other', null)], 128);
  assert.deepEqual(
    out.map((f) => f.name),
    ['Dup'],
  );
  assert.equal(out[0].face, first);
  // DEFAULT_CHARSET lists faces even without code-page ranges.
  assert.deepEqual(
    enumerateGdiFontFamiliesA([faceOf('Any', null)], 1).map((f) => f.name),
    ['Any'],
  );
  // A non-supporting charset filters the face out.
  assert.deepEqual(enumerateGdiFontFamiliesA([faceOf('Lat', [1, 0])], 128), []);
});

test('enumerateGdiFontFamiliesA enforces the 31-byte LOGFONTA face name in CP932', () => {
  const sjis = [SJIS_BIT, 0];
  assert.equal(enumerateGdiFontFamiliesA([faceOf('B'.repeat(31), sjis)], 128).length, 1);
  assert.equal(enumerateGdiFontFamiliesA([faceOf('B'.repeat(32), sjis)], 128).length, 0);
  // Full-width characters are two CP932 bytes each: 15 fit, 16 do not.
  assert.equal(enumerateGdiFontFamiliesA([faceOf('あ'.repeat(15), sjis)], 128).length, 1);
  assert.equal(enumerateGdiFontFamiliesA([faceOf('あ'.repeat(16), sjis)], 128).length, 0);
  // Best-fit-only names (¥ encodes but never round-trips) and empty names are skipped.
  assert.equal(enumerateGdiFontFamiliesA([faceOf('A¥B', sjis)], 128).length, 0);
  assert.equal(enumerateGdiFontFamiliesA([faceOf('', sjis)], 128).length, 0);
  // Japanese family name is the enumerated one on Japanese Windows.
  const jpFace = {
    family: 'FB',
    data: meta([nameRec('MS Mincho', 0x409), nameRec('ＭＳ 明朝', 0x411)], sjis),
  };
  assert.deepEqual(
    enumerateGdiFontFamiliesA([jpFace], 128).map((f) => f.name),
    ['ＭＳ 明朝'],
  );
});

test('browserDrawsFamily probes installed faces through two generic fallbacks', () => {
  const makeDoc = (present, withContext = true) => {
    let font = '';
    const context = {
      set font(v) {
        font = v;
      },
      get font() {
        return font;
      },
      measureText: (text) => {
        const generic = font.includes('monospace') ? 'mono' : 'serif';
        return present
          ? {width: 100, fontBoundingBoxAscent: 30, fontBoundingBoxDescent: 10}
          : {
              width: generic === 'mono' ? 60 : 80,
              fontBoundingBoxAscent: generic === 'mono' ? 30 : 34,
              fontBoundingBoxDescent: 10,
            };
      },
    };
    return {
      createElement: () => ({getContext: () => (withContext ? context : null)}),
    };
  };
  assert.equal(browserDrawsFamily(makeDoc(true), 'Installed'), true);
  assert.equal(browserDrawsFamily(makeDoc(false), 'Missing'), false);
  assert.equal(browserDrawsFamily(makeDoc(true, false), 'Installed'), false);
});

// -------------------------------------------------------- vertical forms

const cellOf = (width, height, value) => {
  const levels = new Uint8Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) levels[y * width + x] = value(x, y);
  return {width, height, levels};
};
const rowsOf = (cell) =>
  Array.from({length: cell.height}, (_, y) =>
    [...cell.levels.slice(y * cell.width, (y + 1) * cell.width)].join(','),
  );

test('rotateCellClockwise turns a cell clockwise, dimensions swapped', () => {
  const wide = cellOf(3, 2, (x, y) => y * 10 + x);
  const turned = rotateCellClockwise(wide);
  assert.deepEqual([turned.width, turned.height], [2, 3]);
  assert.deepEqual(rowsOf(turned), ['10,0', '11,1', '12,2']);
  const tall = cellOf(2, 3, (x, y) => y * 10 + x);
  assert.deepEqual(rowsOf(rotateCellClockwise(tall)), ['20,10,0', '21,11,1']);
  // Four turns are the identity; a 1x1 cell is unchanged.
  let spun = cellOf(3, 2, (x, y) => y * 10 + x);
  for (let i = 0; i < 4; i++) spun = rotateCellClockwise(spun);
  assert.deepEqual(rowsOf(spun), rowsOf(wide));
  assert.deepEqual([...rotateCellClockwise(cellOf(1, 1, () => 7)).levels], [7]);
  assert.deepEqual(rotateCellClockwise({width: 0, height: 0, levels: new Uint8Array(0)}), {
    width: 0,
    height: 0,
    levels: new Uint8Array(0),
  });
});

test('gdiVerticalForms selects mincho designs by face name', () => {
  for (const f of ['MS 明朝', 'ＭＳ 明朝', 'MS Mincho', '@MS 明朝', 'Yu Mincho', 'HGMincho'])
    assert.equal(gdiVerticalForms(f), 'mincho', f);
  for (const f of ['MS ゴシック', 'ＭＳ ゴシック', 'Hiragino Sans', 'serif', ''])
    assert.equal(gdiVerticalForms(f), 'gothic', f);
});

test('gdiVerticalCell turns non-square (half-width) cells clockwise for any character', () => {
  const half = cellOf(12, 24, (x, y) => y * 10 + x);
  const vert = gdiVerticalCell('、', half, 'gothic');
  assert.deepEqual([vert.width, vert.height], [24, 12]);
  assert.deepEqual([...vert.levels], [...rotateCellClockwise(half).levels]);
  const ascii = cellOf(8, 16, (x, y) => x + y);
  assert.deepEqual(
    [...gdiVerticalCell('A', ascii, 'mincho').levels],
    [...rotateCellClockwise(ascii).levels],
  );
});

test('gdiVerticalCell keeps square cells without a form, and multi-char input, untouched', () => {
  const square = cellOf(8, 8, (x, y) => x + y);
  assert.equal(gdiVerticalCell('あ', square, 'mincho'), square); // same object
  assert.equal(gdiVerticalCell('、。', square, 'gothic'), square);
  assert.equal(gdiVerticalCell('', square, 'gothic'), square);
  assert.equal(gdiVerticalCell('𐮷', square, 'gothic'), square); // not in the tables
});

test('gdiVerticalCell rebuilds alternates: transpose, turns, and pixel shifts at 240px', () => {
  // 'ー' is T (main-diagonal transpose) in Mincho; at n=4 the shift rounds to 0.
  const t4 = cellOf(4, 4, (x, y) => y * 10 + x);
  assert.deepEqual(rowsOf(gdiVerticalCell('ー', t4, 'mincho')), [
    '0,10,20,30',
    '1,11,21,31',
    '2,12,22,32',
    '3,13,23,33',
  ]);
  // '―' is R (clockwise quarter turn) with no shift in both designs:
  // at any size it must equal rotateCellClockwise on a square cell.
  const r8 = cellOf(8, 8, (x, y) => (x * 8 + y) % 251);
  assert.deepEqual(
    [...gdiVerticalCell('―', r8, 'gothic').levels],
    [...rotateCellClockwise(r8).levels],
  );
  // '、' Mincho is N with dx=146, dy=-161 (240ths): a pixel at (10,200) of a
  // 240 cell lands at (156,39); a pixel at (120,120) shifts out of the cell.
  const big = cellOf(240, 240, (x, y) => (x === 10 && y === 200 ? 255 : 0));
  const shifted = gdiVerticalCell('、', big, 'mincho');
  const at = [...shifted.levels].indexOf(255);
  assert.deepEqual([at % 240, Math.floor(at / 240)], [156, 39]);
  assert.equal([...shifted.levels].filter((v) => v === 255).length, 1);
  const gone = cellOf(240, 240, (x, y) => (x === 120 && y === 120 ? 255 : 0));
  assert.ok(!gdiVerticalCell('、', gone, 'mincho').levels.includes(255));
  // '…' Mincho is L with dy=-1: at n=240 a pixel at (0,0) turns to (239,0)
  // in turned coordinates (forward L: (x,y) -> (y, n-1-x)), then dy=-1 drops
  // it; a pixel at (0,239) turns to (239,0) and shifts to (239,-1) — dropped.
  // Use (239,0): forward L gives (0,0), shift dy=-1 drops it too. Instead
  // (1,0) -> turned (0,238) -> shifted (0,237) survives the top clipping.
  const lCell = cellOf(240, 240, (x, y) => (x === 1 && y === 0 ? 200 : 0));
  const lVert = gdiVerticalCell('…', lCell, 'mincho');
  const lAt = [...lVert.levels].indexOf(200);
  assert.deepEqual([lAt % 240, Math.floor(lAt / 240)], [0, 237]);
  // '．' Gothic is F (half turn) with dx=2, dy=-10.
  const fCell = cellOf(240, 240, (x, y) => (x === 100 && y === 100 ? 90 : 0));
  const fVert = gdiVerticalCell('．', fCell, 'gothic');
  const fAt = [...fVert.levels].indexOf(90);
  assert.deepEqual([fAt % 240, Math.floor(fAt / 240)], [239 - 100 + 2, 239 - 100 - 10]);
  // '～' Gothic is A (anti-diagonal) with dy=-1.
  const aCell = cellOf(240, 240, (x, y) => (x === 10 && y === 20 ? 80 : 0));
  const aVert = gdiVerticalCell('～', aCell, 'gothic');
  const aAt = [...aVert.levels].indexOf(80);
  // Forward A: (x,y) -> (n-1-y, n-1-x) = (219,229), then dy=-1 -> (219,228).
  assert.deepEqual([aAt % 240, Math.floor(aAt / 240)], [219, 228]);
});

test('gdiVerticalCell shifts scale with the cell and clip at the edges', () => {
  // Mincho '、' dx=146/240: at n=120 dx rounds to 73, dy=-161/240*n=-80.5 -> -80.
  const c120 = cellOf(120, 120, (x, y) => (x === 0 && y === 100 ? 255 : 0));
  const v120 = gdiVerticalCell('、', c120, 'mincho');
  const at = [...v120.levels].indexOf(255);
  assert.deepEqual([at % 120, Math.floor(at / 120)], [73, 20]);
  // Gothic '。' is L with dy=-140: at n=4 dy rounds to -2, top rows clip away.
  const g4 = cellOf(4, 4, (x, y) => y * 10 + x);
  const gv = gdiVerticalCell('。', g4, 'gothic');
  assert.deepEqual(rowsOf(gv), ['1,11,21,31', '0,10,20,30', '0,0,0,0', '0,0,0,0']);
});

// ------------------------------------------------------------- slotText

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

test('slotText joins continuous text across blank lines with full-buffer bounds', () => {
  const glyphs = [
    glyph('日', 0, 0, 0),
    glyph('本', 0, 20, 0),
    glyph('語', 2, 0, 80),
    glyph('。', 2, 20, 80, {alpha: 0}),
  ];
  const slot = slotText({id: 'a', glyphs});
  assert.equal(slot.text, '日本語');
  assert.equal(slot.visualText, '日本\n\n語');
  assert.equal(slot.lines, 3);
  assert.deepEqual(slot.bounds, {x: 0, y: 0, width: 40, height: 110});
  assert.equal(slot.clipped, false);
  glyphs[3].alpha = 255;
  assert.equal(slotText({id: 'a', glyphs}).text, '日本語。');
  // Line numbers need not start at zero.
  assert.equal(
    slotText({id: 's', glyphs: [glyph('日', 8, 0, 80), glyph('本', 9, 0, 120)]}).text,
    '日本',
  );
});

test('slotText keeps shape of unrevealed glyphs as spaces, including fully clipped ones', () => {
  const mid = (extra) =>
    slotText({
      id: 'a',
      glyphs: [glyph('A', 0, 0, 0), glyph('B', 0, 20, 0, extra), glyph('C', 0, 40, 0)],
    }).text;
  assert.equal(mid({alpha: 0}), 'A C');
  // Fully clipped (alpha>0, zero-area clip) is unrevealed too: spaces, not text.
  assert.equal(mid({clip: {x: 20, y: 0, width: 0, height: 30}}), 'A C');
  assert.equal(mid({clip: {x: 20, y: 0, width: 20, height: 0}}), 'A C');
  // A partially revealed clip still shows the glyph's text.
  assert.equal(mid({clip: {x: 20, y: 0, width: 3, height: 30}}), 'ABC');
  // A fully clipped glyph at the end contributes nothing after the last visible.
  const tail = slotText({
    id: 'a',
    glyphs: [
      glyph('A', 0, 0, 0),
      glyph('B', 0, 20, 0, {clip: {x: 20, y: 0, width: 0, height: 30}}),
    ],
  });
  assert.equal(tail.text, 'A');
  assert.equal(tail.bounds.width, 40);
  // Leading unrevealed glyphs keep their columns.
  assert.equal(
    slotText({id: 'a', glyphs: [glyph('A', 0, 0, 0, {alpha: 0}), glyph('C', 0, 20, 0)]}).text,
    ' C',
  );
  // Unrevealed astral glyphs occupy one space (one code point), not two.
  assert.equal(
    slotText({
      id: 'a',
      glyphs: [glyph('A', 0, 0, 0), glyph('\u{10bb7}', 0, 20, 0, {alpha: 0}), glyph('C', 0, 40, 0)],
    }).text,
    'A C',
  );
  assert.equal(
    slotText({id: 'a', glyphs: [glyph('\u{10bb7}', 0, 0, 0), glyph('C', 0, 20, 0)]}).text,
    '\u{10bb7}C',
  );
});

test('slotText trailing unrevealed line stays out of visualText but counts in lines/bounds', () => {
  const slot = slotText({
    id: 'a',
    glyphs: [glyph('A', 0, 0, 0), glyph('B', 1, 0, 40, {alpha: 0})],
  });
  assert.equal(slot.text, 'A');
  assert.equal(slot.visualText, 'A');
  assert.equal(slot.lines, 2);
  assert.deepEqual(slot.bounds, {x: 0, y: 0, width: 20, height: 70});
});

test('slotText undefined cases and first-visible style', () => {
  assert.equal(slotText({id: 'a', glyphs: []}), undefined);
  assert.equal(slotText({id: 'a', glyphs: [glyph('A', 0, 0, 0, {alpha: 0})]}), undefined);
  assert.equal(
    slotText({id: 'a', glyphs: [glyph('A', 0, 0, 0, {clip: {x: 0, y: 0, width: 0, height: 30}})]}),
    undefined,
  );
  assert.equal(slotText({id: 'a', glyphs: [glyph('A', 0, 0, 0, {width: 0})]}), undefined);
  assert.equal(slotText({id: 'a', glyphs: [glyph('A', 0, 0, 0, {alpha: -5})]}), undefined);
  // Color/alpha/shadows/outline come from the first visible glyph.
  const shadow = {x: 1, y: 2, color: 0x112233, alpha: 128};
  const slot = slotText({
    id: 'a',
    glyphs: [
      glyph('A', 0, 0, 0, {alpha: 0, color: 0x000001}),
      glyph('B', 0, 20, 0, {color: 0x445566, alpha: 100, shadows: [shadow]}),
      glyph('C', 0, 40, 0, {
        color: 0x778899,
        alpha: 200,
        shadows: [{x: 9, y: 9, color: 0, alpha: 255}],
      }),
    ],
  });
  assert.equal(slot.color, 0x445566);
  assert.equal(slot.alpha, 200);
  assert.deepEqual(slot.shadows, [shadow]);
  // Size spans the whole buffer, including unrevealed glyphs.
  assert.equal(
    slotText({
      id: 'a',
      glyphs: [glyph('A', 0, 0, 0), glyph('B', 0, 20, 0, {alpha: 0, size: 999})],
    }).size,
    999,
  );
  // A visible glyph without text still occupies its line.
  assert.equal(
    slotText({id: 'a', glyphs: [glyph(undefined, 0, 0, 0), glyph('C', 0, 20, 0)]}).text,
    'C',
  );
  // Fractional alpha above zero is visible.
  assert.equal(slotText({id: 'a', glyphs: [glyph('A', 0, 0, 0, {alpha: 0.5})]}).text, 'A');
});

test('slotText clip unions glyph clips and dilates them by the outline radii', () => {
  const outline = {radiusX: 2, radiusY: 3, color: 0, alpha: 255};
  const slot = slotText({
    id: 'a',
    glyphs: [
      glyph('A', 0, 0, 0, {clip: {x: 5, y: 6, width: 20, height: 30}, outline}),
      glyph('B', 0, 20, 0, {clip: {x: 25, y: 4, width: 20, height: 30}}),
    ],
  });
  assert.equal(slot.clipped, true);
  assert.deepEqual(slot.clip, {x: 3, y: 1, width: 44, height: 38});
  assert.equal(slot.outline, outline);
  // Without clips, shadows and outline expand the drawn extent.
  const shaded = slotText({
    id: 'a',
    glyphs: [
      glyph('A', 0, 10, 10, {
        shadows: [{x: -4, y: 5, color: 0, alpha: 255}],
        outline: {radiusX: 1, radiusY: 1, color: 0, alpha: 255},
      }),
    ],
  });
  assert.deepEqual(shaded.clip, {x: 5, y: 9, width: 26, height: 37});
});

// ---------------------------------------------------------- reflowTextRows

test('reflowTextRows joins soft rows, keeps deliberate and blank breaks', () => {
  const advance = () => 10;
  assert.deepEqual(reflowTextRows(['あいうえおか', 'きくけ'], [false], advance, 40, 40), [
    'あいうえ',
    'おかきく',
    'け',
  ]);
  assert.deepEqual(
    reflowTextRows(['あい', 'うえ', '', 'お'], [true, false, true], advance, 40, 40),
    ['あい', 'うえ', '', 'お'],
  );
  assert.deepEqual(reflowTextRows(['あいう', 'えお'], [false], advance, 100, 100), ['あいうえお']);
  // Deliberate break after first row even when everything would fit.
  assert.deepEqual(reflowTextRows(['あい', 'うえ'], [true], advance, 100, 100), ['あい', 'うえ']);
  // Empty inputs and trailing empty rows are preserved structurally.
  assert.deepEqual(reflowTextRows([], [], advance, 40, 40), []);
  assert.deepEqual(reflowTextRows([''], [], advance, 40, 40), ['']);
  assert.deepEqual(reflowTextRows(['あ', ''], [false], advance, 40, 40), ['あ', '']);
  assert.deepEqual(reflowTextRows(['', ''], [false], advance, 40, 40), ['', '']);
  // Missing break flags read as soft.
  assert.deepEqual(reflowTextRows(['あい', 'う'], [], advance, 40, 40), ['あいう']);
});

test('reflowTextRows: first line uses firstWidth, later lines width', () => {
  const advance = () => 10;
  // Hanging first-row indent: first line wider.
  assert.deepEqual(reflowTextRows(['「あいう」'], [], advance, 50, 40), ['「あいう」']);
  assert.deepEqual(reflowTextRows(['あいうえお'], [], advance, 20, 40), ['あい', 'うえお']);
  assert.deepEqual(reflowTextRows(['あいうえお'], [], advance, 40, 20), ['あいうえ', 'お']);
  // An exact fit does not break.
  assert.deepEqual(reflowTextRows(['あいうえ'], [], advance, 40, 40), ['あいうえ']);
});

test('reflowTextRows hangs closing punctuation only when its group fits past the edge', () => {
  const advance = () => 10;
  assert.deepEqual(reflowTextRows(['あいうえ。'], [], advance, 40, 40), ['あいうえ。']);
  assert.deepEqual(reflowTextRows(['あいうえっ'], [], advance, 40, 40), ['あいうえっ']); // small kana hangs
  assert.deepEqual(reflowTextRows(['あいうえ、'], [], advance, 40, 40), ['あいうえ、']);
  assert.deepEqual(reflowTextRows(['あいうえ」'], [], advance, 40, 40), ['あいうえ」']);
  assert.deepEqual(reflowTextRows(['あいうえ…'], [], advance, 40, 40), ['あいうえ…']);
  // A group of two closers needs both advances past the edge: breaks before it.
  assert.deepEqual(reflowTextRows(['あいうえ。」'], [], advance, 40, 40), ['あいうえ', '。」']);
  assert.deepEqual(reflowTextRows(['あいう……、'], [], advance, 40, 40), ['あいう…', '…、']);
  // Non-closing punctuation never hangs.
  assert.deepEqual(reflowTextRows(['あいうえ（'], [], advance, 40, 40), ['あいうえ', '（']);
  assert.deepEqual(reflowTextRows(['あいうえ「'], [], advance, 40, 40), ['あいうえ', '「']);
  // Hang groups do not span soft row boundaries.
  assert.deepEqual(reflowTextRows(['あいうえ。', '」'], [false], advance, 40, 40), [
    'あいうえ。',
    '」',
  ]);
  // A closer that starts a soft row hangs onto the previous line.
  assert.deepEqual(reflowTextRows(['あいうえ', '。あ'], [false], advance, 40, 40), [
    'あいうえ。',
    'あ',
  ]);
});

test('reflowTextRows degenerate advances and code points', () => {
  assert.deepEqual(
    reflowTextRows(['あいう'], [], () => 0, 40, 40),
    ['あいう'],
  );
  assert.deepEqual(
    reflowTextRows(['あいう'], [], () => 10, 0, 0),
    ['あ', 'い', 'う'],
  );
  // Advance is queried per code point, astral characters included whole.
  const seen = [];
  const advance = (c) => (seen.push(c), 10);
  assert.deepEqual(reflowTextRows(['\u{10bb7}\u{10bb7}'], [], advance, 40, 40), [
    '\u{10bb7}\u{10bb7}',
  ]);
  assert.deepEqual(seen, ['\u{10bb7}', '\u{10bb7}']);
  // Variable advances: narrow ASCII costs less in this layout.
  const mixed = reflowTextRows(['AAああ'], [], (c) => (c === 'A' ? 5 : 10), 20, 20);
  assert.deepEqual(mixed, ['AAあ', 'あ']);
});

// ------------------------------------------------------------ raster text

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

test('recordRasterText records defaults, derives weight/bold, and zeroes the blank plane', () => {
  const storage = storageOf(new Array(200).fill(7));
  const bitmap = bitmapOf(storage, 10, 10, {stride: 20});
  recordRasterText(bitmap, 'あ', {x: 0, y: 0, size: 10});
  const glyphs = readRasterText(bitmap);
  assert.equal(glyphs.length, 1);
  const g = glyphs[0];
  assert.equal(g.text, 'あ');
  assert.equal(g.family, 'serif');
  assert.equal(g.weight, 400);
  assert.equal(g.bold, false);
  assert.equal(g.stretch, 1);
  assert.equal(g.vertical, false);
  assert.equal(g.color, 0xffffff);
  assert.equal(g.alpha, 255);
  assert.equal('pitch' in g, false);
  assert.deepEqual(g.clip, {x: 0, y: 0, width: 10, height: 10});
  assert.ok(typeof g.id === 'number' && g.id > 0);
  // Blank plane storage replaces the descriptor storage and is zeroed over
  // the recorded rows; other bytes keep the clone's contents.
  const blank = rasterTextBitmap(bitmap);
  assert.notEqual(blank.storage, storage);
  assert.equal(blank.storage.bytes[0], 0);
  assert.equal(blank.storage.bytes[15], 7); // stride padding keeps cloned bytes
  assert.equal(blank.storage.bytes[199], 7); // beyond the last row segment
  // No plane: bitmap passes through untouched.
  const plain = bitmapOf(storageOf([1, 2, 3]), 3, 1);
  assert.equal(rasterTextBitmap(plain), plain);
  assert.equal(hasRasterText(plain), false);
  assert.deepEqual(readRasterText(plain), []);
});

test('recordRasterText style derivation and width heuristic', () => {
  // Each record replaces the whole descriptor region, so derive styles on
  // separate planes.
  const derive = (style) => {
    const bitmap = bitmapOf(storageOf(new Array(1000).fill(0)), 100, 10);
    recordRasterText(bitmap, 'A', {size: 10, ...style});
    const [g] = readRasterText(bitmap);
    return [g.weight, g.bold];
  };
  assert.deepEqual(derive({bold: true}), [700, true]);
  assert.deepEqual(derive({weight: 800}), [800, true]);
  assert.deepEqual(derive({weight: 800, bold: false}), [800, false]);
  assert.deepEqual(derive({weight: 500, bold: true}), [500, true]);
  assert.deepEqual(derive({}), [400, false]);
  // Width heuristic: chars < U+0100 count half, others one, capped at bitmap width.
  const wide = storageOf(new Array(1000).fill(0));
  const wb = bitmapOf(wide, 100, 10);
  recordRasterText(wb, 'AAあ', {size: 10});
  assert.equal(readRasterText(wb)[0].width, 20);
  recordRasterText(wb, '\u{10bb7}Aあ', {size: 10, y: 0});
  const astral = readRasterText(wb).at(-1);
  assert.equal(astral.width, 25); // astral counts once, by code point
  recordRasterText(wb, 'あ'.repeat(30), {size: 10});
  assert.equal(readRasterText(wb).at(-1).width, 100); // capped
  // Explicit width wins over the heuristic.
  recordRasterText(wb, 'あ', {size: 10, width: 33, pitch: 40});
  const explicit = readRasterText(wb).at(-1);
  assert.equal(explicit.width, 33);
  assert.equal(explicit.pitch, 40);
});

test('recordRasterText replaces its region; decorative passes leave no glyph', () => {
  const storage = storageOf(new Array(400).fill(3));
  const bitmap = bitmapOf(storage, 20, 20);
  recordRasterText(bitmap, '一', {x: 0, y: 0, size: 10, width: 10, height: 10});
  const firstId = readRasterText(bitmap)[0].id;
  recordRasterText(bitmap, '二', {x: 0, y: 0, size: 10, width: 10, height: 10});
  const replaced = readRasterText(bitmap);
  assert.equal(replaced.length, 1);
  assert.equal(replaced[0].text, '二');
  assert.notEqual(replaced[0].id, firstId);
  // Recording replaces the whole descriptor region, even away from the
  // previous glyph: one glyph buffer holds one draw.
  recordRasterText(bitmap, '三', {x: 10, y: 0, size: 10, width: 10, height: 10});
  assert.deepEqual(
    readRasterText(bitmap).map((g) => g.text),
    ['三'],
  );
  // Decorative (and empty-text) records clear the region but add no glyph.
  recordRasterText(bitmap, '四', {x: 0, y: 0, size: 10, width: 10, height: 10, decorative: true});
  assert.deepEqual(readRasterText(bitmap), []);
  recordRasterText(bitmap, '', {x: 10, y: 0, size: 10, width: 10, height: 10});
  assert.deepEqual(readRasterText(bitmap), []);
  assert.equal(hasRasterText(bitmap), true); // plane remains until retirement
});

test('recordRasterText honors strided descriptors and crop origins', () => {
  const storage = storageOf(new Array(400).fill(7));
  const full = bitmapOf(storage, 20, 20, {stride: 20});
  // Strided plane: row padding in the blank keeps the cloned bytes.
  const stridedStorage = storageOf(new Array(480).fill(7));
  const strided = bitmapOf(stridedStorage, 10, 10, {stride: 24, bytesPerPixel: 2});
  recordRasterText(strided, 'Q', {size: 10});
  const blank = rasterTextBitmap(strided).storage.bytes;
  assert.deepEqual([...blank.slice(0, 4)], [0, 0, 0, 0]); // width*bpp zeroed
  assert.equal(blank[20], 7); // stride padding untouched (24 - 10*2 = 4 gap bytes)
  assert.equal(blank[24], 0); // next row zeroed
  // Record through the full descriptor, read through a crop starting at (5,5).
  recordRasterText(full, '面', {x: 5, y: 5, size: 10, width: 10, height: 10});
  const crop = bitmapOf(storage, 20, 10, {offset: 5 * 20 + 5, stride: 20});
  const seen = readRasterText(crop);
  assert.equal(seen.length, 1);
  assert.deepEqual([seen[0].x, seen[0].y], [0, 0]);
  assert.deepEqual(seen[0].clip, {x: 0, y: 0, width: 10, height: 10});
  // A glyph wholly outside a narrower crop drops out of its readback.
  const narrow = bitmapOf(storage, 10, 10, {offset: 5 * 20 + 5, stride: 20});
  assert.deepEqual(
    readRasterText(narrow).map((g) => g.text),
    ['面'],
  );
  // A glyph clipped by the full bitmap keeps its width but a narrower clip;
  // through the crop, the clip is intersected with the crop bounds.
  const edgeStorage = storageOf(new Array(400).fill(7));
  const edgeFull = bitmapOf(edgeStorage, 20, 20, {stride: 20});
  recordRasterText(edgeFull, '端', {x: 15, y: 5, size: 10, width: 10, height: 10});
  const [edgeGlyph] = readRasterText(edgeFull);
  assert.deepEqual([edgeGlyph.width, edgeGlyph.clip.width], [10, 5]);
  const edgeCrop = bitmapOf(edgeStorage, 20, 10, {offset: 5 * 20 + 5, stride: 20});
  const [edge] = readRasterText(edgeCrop);
  assert.deepEqual([edge.x, edge.clip.x, edge.clip.width], [10, 10, 5]);
  const edgeNarrow = bitmapOf(edgeStorage, 10, 10, {offset: 5 * 20 + 5, stride: 20});
  assert.deepEqual(readRasterText(edgeNarrow), []);
});

test('rasterTextGlyphKey ignores clip but honors flow and geometry', () => {
  const base = {
    id: 5,
    x: 1,
    y: 2,
    width: 10,
    height: 10,
    clip: {x: 1, y: 2, width: 10, height: 10},
  };
  assert.equal(
    rasterTextGlyphKey(base),
    rasterTextGlyphKey({...base, clip: {x: 0, y: 0, width: 3, height: 3}}),
  );
  assert.notEqual(rasterTextGlyphKey(base), rasterTextGlyphKey({...base, flow: 'menu'}));
  assert.notEqual(rasterTextGlyphKey(base), rasterTextGlyphKey({...base, x: 9}));
  assert.notEqual(rasterTextGlyphKey(base), rasterTextGlyphKey({...base, id: 6}));
});

test('clearRasterTextPresentation fragments clips and full-cover clears retire the plane', () => {
  const storage = storageOf(new Array(400).fill(0));
  const bitmap = bitmapOf(storage, 20, 20);
  recordRasterText(bitmap, '字', {x: 2, y: 2, size: 10, width: 10, height: 10});
  // Clear the right portion (x=7..12) through a cropped descriptor.
  const strip = bitmapOf(storage, 5, 10, {offset: 2 * 20 + 7, stride: 20});
  clearRasterTextPresentation(strip);
  const fragments = readRasterText(bitmap);
  assert.equal(fragments.length, 1);
  assert.deepEqual(fragments[0].clip, {x: 2, y: 2, width: 5, height: 10});
  // Full-cover clear deletes the plane outright.
  clearRasterTextPresentation(bitmap);
  assert.equal(hasRasterText(bitmap), false);
  assert.deepEqual(readRasterText(bitmap), []);
});

test('visibleRasterText compares planes and groups damage fragments by glyph identity', () => {
  const storage = storageOf(new Array(1600).fill(9));
  const bitmap = bitmapOf(storage, 40, 40);
  recordRasterText(bitmap, '字', {x: 0, y: 0, size: 20, width: 20, height: 20});
  assert.deepEqual(
    visibleRasterText(bitmap).map((g) => g.text),
    ['字'],
  );
  // Damage the middle band away: two fragments remain, both still visible
  // while either fragment's pixels differ from the blank plane.
  clearRasterTextPresentation(bitmapOf(storage, 4, 40, {offset: 8, stride: 40}));
  assert.equal(readRasterText(bitmap).length, 2);
  assert.equal(visibleRasterText(bitmap).length, 2);
  // Erase ink from only the right fragment: the whole glyph stays visible.
  for (let y = 0; y < 20; y++) storage.bytes.fill(0, y * 40 + 12, y * 40 + 20);
  // (blank in the cleared band was synced from native, so its pixels match there)
  assert.equal(visibleRasterText(bitmap).length, 2);
  // Erase the left fragment too: nothing is visible.
  for (let y = 0; y < 20; y++) storage.bytes.fill(0, y * 40, y * 40 + 8);
  assert.deepEqual(visibleRasterText(bitmap), []);
  // Whitespace-only glyphs are always visible (they carry slot shape).
  const spaces = storageOf(new Array(400).fill(9));
  const sb = bitmapOf(spaces, 20, 20);
  recordRasterText(sb, ' ', {x: 0, y: 0, size: 10, width: 10, height: 10});
  spaces.bytes.fill(0);
  assert.deepEqual(
    visibleRasterText(sb).map((g) => g.text),
    [' '],
  );
});

test('copyRasterTextPresentation transfers glyphs and blank pixels without duplicating', () => {
  const srcStorage = storageOf(Array.from({length: 400}, (_, i) => i % 251));
  const src = bitmapOf(srcStorage, 20, 20);
  recordRasterText(src, '複', {x: 2, y: 2, size: 5, width: 5, height: 5});
  const dstStorage = storageOf(new Array(400).fill(1));
  const dst = bitmapOf(dstStorage, 20, 20);
  copyRasterTextPresentation(dst, src);
  assert.deepEqual(
    readRasterText(dst).map((g) => [g.text, g.x, g.y]),
    [['複', 2, 2]],
  );
  // Blank pixels in the copied rectangle come from the source blank plane.
  const srcBlank = rasterTextBitmap(src).storage.bytes;
  const dstBlank = rasterTextBitmap(dst).storage.bytes;
  assert.deepEqual(
    [...dstBlank.slice(2 * 20, 2 * 20 + 20)],
    [...srcBlank.slice(2 * 20, 2 * 20 + 20)],
  );
  // Copying again replaces rather than duplicates.
  copyRasterTextPresentation(dst, src);
  assert.equal(readRasterText(dst).length, 1);
  // Copying into a cropped descriptor shifts plane coordinates consistently.
  const cropStorage = storageOf(new Array(400).fill(1));
  const crop = bitmapOf(cropStorage, 10, 10, {offset: 5 * 20 + 5, stride: 20});
  copyRasterTextPresentation(crop, src);
  // In the destination descriptor's own coordinates the glyph keeps (2,2);
  // in full-storage coordinates it sits at the crop origin plus (2,2).
  assert.deepEqual(
    readRasterText(crop).map((g) => [g.x, g.y]),
    [[2, 2]],
  );
  assert.deepEqual(
    readRasterText(bitmapOf(cropStorage, 20, 20)).map((g) => [g.x, g.y]),
    [[7, 7]],
  );
});

test('cloneRasterText carries glyphs into a subrange with shifted origin', () => {
  const srcStorage = storageOf(new Array(400).fill(0));
  const src = bitmapOf(srcStorage, 20, 20);
  recordRasterText(src, '刻', {x: 12, y: 12, size: 5, width: 5, height: 5});
  const target = storageOf(new Array(100).fill(0));
  cloneRasterText(srcStorage, target, 10 * 20 + 10, 100);
  assert.deepEqual(
    readRasterText(bitmapOf(target, 10, 10)).map((g) => [g.x, g.y, g.clip]),
    [[2, 2, {x: 2, y: 2, width: 5, height: 5}]],
  );
  // Cloning a storage without a plane is a no-op.
  const bare = storageOf([1, 2, 3]);
  const bareTarget = storageOf([0, 0, 0]);
  cloneRasterText(bare, bareTarget, 0, 3);
  assert.equal(hasRasterText(bitmapOf(bareTarget, 3, 1)), false);
});

test('snapshotRasterText restores glyph state; releaseRasterText forgets the plane', () => {
  const storage = storageOf(new Array(400).fill(0));
  const bitmap = bitmapOf(storage, 20, 20);
  recordRasterText(bitmap, 'A', {x: 0, y: 0, size: 10, width: 10, height: 10});
  const restore = snapshotRasterText(storage);
  recordRasterText(bitmap, 'B', {x: 10, y: 0, size: 10, width: 10, height: 10});
  // Recording replaced the whole descriptor region, so only B remains.
  assert.deepEqual(
    readRasterText(bitmap).map((g) => g.text),
    ['B'],
  );
  restore();
  assert.deepEqual(
    readRasterText(bitmap).map((g) => g.text),
    ['A'],
  );
  // Snapshot taken before any plane existed: restoring removes a later plane.
  const fresh = storageOf(new Array(100).fill(0));
  const freshBitmap = bitmapOf(fresh, 10, 10);
  const restoreFresh = snapshotRasterText(fresh);
  recordRasterText(freshBitmap, 'X', {size: 10});
  assert.equal(hasRasterText(freshBitmap), true);
  restoreFresh();
  assert.equal(hasRasterText(freshBitmap), false);
  // Restore also reinstates a plane released after the snapshot.
  const restore2 = snapshotRasterText(storage);
  releaseRasterText(storage);
  assert.equal(hasRasterText(bitmap), false);
  restore2();
  assert.deepEqual(
    readRasterText(bitmap).map((g) => g.text),
    ['A'],
  );
  releaseRasterText(storage);
  assert.equal(hasRasterText(bitmap), false);
});

test('syncTextlessPixels mirrors native bytes into the blank plane rows only', () => {
  const storage = storageOf(new Array(400).fill(7));
  const bitmap = bitmapOf(storage, 20, 20);
  recordRasterText(bitmap, '同', {x: 0, y: 0, size: 10, width: 10, height: 10});
  const blank = rasterTextBitmap(bitmap).storage;
  // Recording zeroed blank rows 0..9; rows 10..19 still hold the cloned 7s.
  storage.bytes.fill(5, 0, 20); // row 0 changed natively
  storage.bytes.fill(6, 20, 40); // row 1 changed natively
  syncTextlessPixels(bitmapOf(storage, 20, 1, {offset: 0, stride: 20}));
  assert.equal(blank.bytes[0], 5); // synced row follows native bytes
  assert.equal(blank.bytes[20], 0); // row 1 not yet synced: still record-zeroed
  syncTextlessPixels(bitmapOf(storage, 20, 1, {offset: 20, stride: 20}));
  assert.equal(blank.bytes[20], 6);
  storage.bytes.fill(8, 200, 220); // row 10
  syncTextlessPixels(bitmapOf(storage, 20, 1, {offset: 200, stride: 20}));
  assert.equal(blank.bytes[200], 8);
});

test('decorateRasterText attaches effects only to glyphs intersecting the region', () => {
  const storage = storageOf(new Array(400).fill(3));
  const bitmap = bitmapOf(storage, 20, 20);
  recordRasterText(bitmap, '飾', {x: 0, y: 0, size: 10, width: 10, height: 10});
  const outline = {radiusX: 1, radiusY: 1, color: 0x112233, alpha: 200};
  // Descriptor covering only x>=10 does not intersect the glyph at x=0 w=10.
  decorateRasterText(bitmapOf(storage, 10, 20, {offset: 10, stride: 20}), {outline});
  assert.equal(readRasterText(bitmap)[0].outline, undefined);
  decorateRasterText(bitmap, {outline, shadows: [{x: 1, y: 1, color: 0, alpha: 255}]});
  const decorated = readRasterText(bitmap)[0];
  assert.equal(decorated.outline, outline);
  assert.deepEqual(decorated.shadows, [{x: 1, y: 1, color: 0, alpha: 255}]);
});

test('withRasterText transfers glyphs through identifier, map, opacity, and color options', () => {
  const srcStorage = storageOf(new Array(400).fill(1));
  const src = bitmapOf(srcStorage, 20, 20);
  recordRasterText(src, '移', {x: 0, y: 0, size: 10, width: 10, height: 10, pitch: 12});
  const makeDst = (n) => bitmapOf(storageOf(new Array(n).fill(2)), 30, 30);
  // Plain transfer (destination = arg 0, source = arg 1).
  const dst = makeDst(900);
  let calls = 0;
  const seenReplay = [];
  const blit = withRasterText(
    (d, s) => {
      calls++;
      seenReplay.push(isRasterTextPresentation());
      d.storage.bytes.set(s.storage.bytes.subarray(0, Math.min(400, d.storage.bytes.length)), 0);
    },
    {source: 1, destination: 0},
  );
  blit(dst, src);
  assert.equal(calls, 2); // original run + presentation replay
  assert.deepEqual(seenReplay, [false, true]);
  assert.deepEqual(
    readRasterText(dst).map((g) => [g.text, g.x, g.y]),
    [['移', 0, 0]],
  );
  assert.equal(isRasterTextPresentation(), false);
  // Translation map.
  const moved = makeDst(900);
  withRasterText(() => {}, {source: 1, destination: 0, map: (x, y) => [x + 5, y + 3]})(moved, src);
  assert.deepEqual(
    readRasterText(moved).map((g) => [g.x, g.y]),
    [[5, 3]],
  );
  // Mirroring map normalizes the rect.
  const mirrored = makeDst(900);
  withRasterText(() => {}, {source: 1, destination: 0, map: (x, y) => [29 - x, y]})(mirrored, src);
  assert.deepEqual(
    readRasterText(mirrored).map((g) => [g.x, g.clip.x]),
    [[19, 19]],
  );
  // 2x scale map doubles geometry, size, and pitch.
  const big = bitmapOf(storageOf(new Array(3600).fill(2)), 60, 60);
  withRasterText(() => {}, {source: 1, destination: 0, map: (x, y) => [x * 2, y * 2]})(big, src);
  const scaled = readRasterText(big)[0];
  assert.deepEqual([scaled.width, scaled.height, scaled.size, scaled.pitch], [20, 20, 20, 24]);
  // Zero opacity (destination or source) places nothing.
  const faded = makeDst(900);
  withRasterText(() => {}, {source: 1, destination: 0, opacity: () => 0})(faded, src);
  assert.deepEqual(readRasterText(faded), []);
  const sourceFaded = makeDst(900);
  withRasterText(() => {}, {source: 1, destination: 0, sourceOpacity: () => 0})(sourceFaded, src);
  assert.deepEqual(readRasterText(sourceFaded), []);
  // Color and alpha transforms apply to placed glyphs.
  const tinted = makeDst(900);
  withRasterText(() => {}, {
    source: 1,
    destination: 0,
    color: (c) => c ^ 0xff00,
    opacity: () => 0.5,
  })(tinted, src);
  const tg = readRasterText(tinted)[0];
  assert.equal(tg.color, 0xffffff ^ 0xff00);
  assert.equal(tg.alpha, 127.5);
});

test('withRasterText replace/clear/applied/alternateArgs and plain fallback', () => {
  const srcStorage = storageOf(new Array(400).fill(1));
  const src = bitmapOf(srcStorage, 20, 20);
  recordRasterText(src, '新', {x: 0, y: 0, size: 10, width: 10, height: 10});
  // replace removes destination glyphs in the region before placing.
  const dstStorage = storageOf(new Array(900).fill(2));
  const dst = bitmapOf(dstStorage, 30, 30);
  recordRasterText(dst, '旧', {x: 0, y: 0, size: 10, width: 10, height: 10});
  recordRasterText(dst, '残', {x: 15, y: 0, size: 10, width: 10, height: 10});
  withRasterText(() => {}, {
    source: 1,
    destination: 0,
    replace: true,
    region: () => ({x: 0, y: 0, width: 12, height: 30}),
  })(dst, src);
  assert.deepEqual(
    readRasterText(dst).map((g) => g.text),
    ['残', '新'],
  );
  // clear removes the region and (full-cover) deletes the plane.
  withRasterText(() => {}, {destination: 0, clear: true})(dst, src);
  assert.equal(hasRasterText(dst), false);
  // applied=false: kernel ran once, no replay, no bookkeeping.
  const held = bitmapOf(storageOf(new Array(900).fill(2)), 30, 30);
  let runs = 0;
  const heldResult = withRasterText(
    () => {
      runs++;
      return 0;
    },
    {source: 1, destination: 0, applied: (r) => r > 0},
  )(held, src);
  assert.equal(heldResult, 0);
  assert.equal(runs, 1);
  assert.deepEqual(readRasterText(held), []);
  // No source has text: kernel runs plainly, once.
  const plainSrc = bitmapOf(storageOf(new Array(400).fill(1)), 20, 20);
  let plainRuns = 0;
  withRasterText(() => plainRuns++, {source: 1, destination: 0})(
    bitmapOf(storageOf(new Array(900).fill(2)), 30, 30),
    plainSrc,
  );
  assert.equal(plainRuns, 1);
  // alternateArgs rewrites the replay arguments.
  const altDst = bitmapOf(storageOf(new Array(900).fill(2)), 30, 30);
  const replayStorages = [];
  withRasterText(
    (d) => {
      replayStorages.push(d.storage);
    },
    {
      source: 1,
      destination: 0,
      alternateArgs: (args) => [bitmapOf(args[0].storage, 30, 30, {}), args[1]],
    },
  )(altDst, src);
  assert.equal(replayStorages.length, 2);
  assert.equal(replayStorages[0], altDst.storage);
  assert.equal(replayStorages[1], rasterTextBitmap(altDst).storage);
});

test('withRasterText propagates kernel errors and restores replay state', () => {
  const srcStorage = storageOf(new Array(400).fill(1));
  const src = bitmapOf(srcStorage, 20, 20);
  recordRasterText(src, '投', {size: 10});
  const dst = bitmapOf(storageOf(new Array(900).fill(2)), 30, 30);
  const failing = withRasterText(
    () => {
      throw new Error('kernel boom');
    },
    {source: 1, destination: 0},
  );
  assert.throws(() => failing(dst, src), /kernel boom/);
  assert.equal(isRasterTextPresentation(), false);
  // Depth was restored: plain recording works again afterwards.
  recordRasterText(dst, '後', {size: 10});
  assert.deepEqual(
    readRasterText(dst).map((g) => g.text),
    ['後'],
  );
  // A nested wrapped kernel runs plainly inside the outer kernel.
  const inner = withRasterText(() => {}, {source: 1, destination: 0});
  const outer = withRasterText(
    (d, s) => {
      inner(d, s);
    },
    {source: 1, destination: 0},
  );
  const nestedDst = bitmapOf(storageOf(new Array(900).fill(2)), 30, 30);
  outer(nestedDst, src);
  assert.deepEqual(
    readRasterText(nestedDst).map((g) => g.text),
    ['投'],
  );
});

test('recordRasterTextOperation books glyphs without replaying pixels', () => {
  const srcStorage = storageOf(new Array(400).fill(1));
  const src = bitmapOf(srcStorage, 20, 20);
  recordRasterText(src, '録', {size: 10});
  const dst = bitmapOf(storageOf(new Array(900).fill(2)), 30, 30);
  recordRasterTextOperation({source: 1, destination: 0}, [dst, src], undefined);
  assert.deepEqual(
    readRasterText(dst).map((g) => g.text),
    ['録'],
  );
  // applied=false suppresses the bookkeeping.
  const held = bitmapOf(storageOf(new Array(900).fill(2)), 30, 30);
  recordRasterTextOperation({source: 1, destination: 0, applied: () => false}, [held, src], 0);
  assert.deepEqual(readRasterText(held), []);
  // Repeated identical operations replace the same placement, not duplicate it.
  recordRasterTextOperation({source: 1, destination: 0}, [dst, src], undefined);
  assert.equal(readRasterText(dst).length, 1);
});

test('raster planes retire after full clears tie out with the blank plane', () => {
  const storage = storageOf(new Array(100).fill(0));
  const bitmap = bitmapOf(storage, 10, 10);
  recordRasterText(bitmap, '', {decorative: true}); // plane with no glyphs
  assert.equal(hasRasterText(bitmap), true);
  const clearHalf = (offset) =>
    clearRasterTextPresentation(bitmapOf(storage, 10, 5, {offset, stride: 10}));
  clearHalf(0);
  clearHalf(50);
  // First full tie-out only consumes the received-text guard.
  assert.equal(hasRasterText(bitmap), true);
  clearHalf(0);
  clearHalf(50);
  assert.equal(hasRasterText(bitmap), false);
  // Partial clears sync the blank plane from native bytes as they go; once
  // both halves have been synced (and the received-text guard consumed),
  // the planes agree byte for byte and the plane retires.
  const dirty = storageOf(new Array(100).fill(4));
  const dirtyBitmap = bitmapOf(dirty, 10, 10);
  recordRasterText(dirtyBitmap, '', {decorative: true}); // blank zeroed, native still 4s
  const clearDirty = (offset) =>
    clearRasterTextPresentation(bitmapOf(dirty, 10, 5, {offset, stride: 10}));
  assert.equal(hasRasterText(dirtyBitmap), true);
  clearDirty(0);
  clearDirty(50);
  assert.equal(hasRasterText(dirtyBitmap), true); // received-text guard consumed
  clearDirty(0);
  clearDirty(50);
  assert.equal(hasRasterText(dirtyBitmap), false);
});

test('raster recording is reentrancy-safe and tolerates degenerate bitmaps', () => {
  // A storage cloneRange that records text reentrantly must not recurse:
  // ensure() runs the clone under the depth guard.
  const inner = [];
  const sneaky = {
    bytes: new Uint8Array(100).fill(1),
    cloneRange(offset, length) {
      const copy = storageOf(this.bytes.slice(offset, offset + length));
      inner.push(readRasterText(bitmapOf(copy, 10, 10)).length); // copy has no plane yet
      recordRasterText(bitmapOf(this, 10, 10), '潜', {size: 10}); // guarded no-op during ensure
      return copy;
    },
  };
  recordRasterText(bitmapOf(sneaky, 10, 10), '表', {size: 10});
  assert.deepEqual(
    readRasterText(bitmapOf(sneaky, 10, 10)).map((g) => g.text),
    ['表'],
  );
  // Zero stride / missing storage: recording is a no-op.
  const noStride = bitmapOf(storageOf(new Array(100).fill(0)), 10, 10, {stride: 0});
  recordRasterText(noStride, 'Z', {size: 10});
  assert.equal(hasRasterText(noStride), false);
  const noStorage = {storage: null, offset: 0, stride: 10, bytesPerPixel: 1, width: 10, height: 10};
  recordRasterText(noStorage, 'Z', {size: 10});
  assert.deepEqual(readRasterText(noStorage), []);
  assert.equal(rasterTextBitmap(noStorage), noStorage);
});

// ------------------------------------------------------------ DOM text style

test('normalizeDomTextStyle bounds numeric fields and defaults junk', () => {
  const d = normalizeDomTextStyle(null);
  assert.deepEqual(d, {
    enabled: false,
    family: '',
    scale: 1,
    weight: null,
    effects: true,
    layout: 'fit',
    css: '',
  });
  assert.deepEqual(normalizeDomTextStyle('junk'), d);
  assert.deepEqual(normalizeDomTextStyle(42), d);
  assert.equal(normalizeDomTextStyle({scale: 0}).scale, 0.25);
  assert.equal(normalizeDomTextStyle({scale: 100}).scale, 3);
  assert.equal(normalizeDomTextStyle({scale: 1.5}).scale, 1.5);
  assert.equal(normalizeDomTextStyle({scale: Number.NaN}).scale, 1);
  assert.equal(normalizeDomTextStyle({scale: Infinity}).scale, 1);
  assert.equal(normalizeDomTextStyle({scale: '2'}).scale, 1);
  assert.equal(normalizeDomTextStyle({weight: 0}).weight, 1);
  assert.equal(normalizeDomTextStyle({weight: 0.4}).weight, 1);
  assert.equal(normalizeDomTextStyle({weight: 700.5}).weight, 701);
  assert.equal(normalizeDomTextStyle({weight: 1001}).weight, 1000);
  assert.equal(normalizeDomTextStyle({weight: null}).weight, null);
  assert.equal(normalizeDomTextStyle({weight: '700'}).weight, null);
  assert.equal(normalizeDomTextStyle({family: '  Serif X  '}).family, 'Serif X');
  assert.equal(normalizeDomTextStyle({family: 42}).family, '');
  assert.equal(normalizeDomTextStyle({enabled: 1}).enabled, false);
  assert.equal(normalizeDomTextStyle({enabled: true}).enabled, true);
  assert.equal(normalizeDomTextStyle({effects: false}).effects, false);
  assert.equal(normalizeDomTextStyle({layout: 'natural'}).layout, 'natural');
  assert.equal(normalizeDomTextStyle({layout: 'FIT'}).layout, 'fit');
  assert.equal(normalizeDomTextStyle({layout: 'bogus'}).layout, 'fit');
  assert.equal(normalizeDomTextStyle({css: 5}).css, '');
  assert.equal(normalizeDomTextStyle({css: 'a{color:red}'}).css, 'a{color:red}');
  assert.ok(Object.isFrozen(defaultDomTextStyle));
});

test('dom text style state merges, notifies, and isolates listener faults', () => {
  try {
    setDomTextStyle({...defaultDomTextStyle});
    const calls = [];
    const off1 = subscribeDomTextStyle(() => calls.push('a'));
    const off2 = subscribeDomTextStyle(() => {
      calls.push('b');
      throw new Error('listener fault');
    });
    const off3 = subscribeDomTextStyle(() => calls.push('c'));
    setDomTextStyle({weight: 700, scale: 2});
    // The throwing listener does not stop the others.
    assert.deepEqual(calls, ['a', 'b', 'c']);
    assert.equal(getDomTextStyle().weight, 700);
    setDomTextStyle({scale: 1.5});
    assert.equal(getDomTextStyle().weight, 700); // merge keeps prior fields
    setDomTextStyle({weight: null});
    assert.equal(getDomTextStyle().weight, null);
    off2();
    calls.length = 0;
    setDomTextStyle({scale: 1});
    assert.deepEqual(calls, ['a', 'c']);
    off1();
    off3();
    calls.length = 0;
    setDomTextStyle({scale: 1.25});
    assert.deepEqual(calls, []);
  } finally {
    setDomTextStyle({...defaultDomTextStyle});
  }
});

test('domTextFamily composes reader, game, and generic families in order', () => {
  const custom = {...defaultDomTextStyle, family: 'Custom'};
  assert.equal(domTextFamily(custom, 'GameFont'), 'Custom, GameFont, serif');
  assert.equal(domTextFamily(custom, undefined), 'Custom, serif');
  assert.equal(domTextFamily(defaultDomTextStyle, 'GameFont'), 'GameFont');
  assert.equal(domTextFamily(defaultDomTextStyle, undefined), 'serif');
  assert.equal(hasDomTextFont(), false); // Node has no FontFace loader here
  assert.equal(replacesDomTextFamily({...defaultDomTextStyle, enabled: true, family: 'X'}), true);
  assert.equal(replacesDomTextFamily({...defaultDomTextStyle, family: 'X'}), false);
  assert.equal(replacesDomTextFamily(defaultDomTextStyle), false);
  // Without CSSStyleSheet support (Node), no stylesheet rules can exist.
  assert.equal(hasDomTextRules({...defaultDomTextStyle, enabled: true, css: 'color:red'}), false);
  assert.equal(hasDomTextRules({...defaultDomTextStyle, css: 'color:red'}), false);
});

// ---------------------------------------------------------------- text hook

test('text hook modes normalize strictly and publish by mode', async () => {
  try {
    assert.equal(normalizeTextHookMode('all'), 'all');
    assert.equal(normalizeTextHookMode('unvoiced'), 'unvoiced');
    assert.equal(normalizeTextHookMode('off'), 'off');
    for (const junk of ['ALL', '', 'on', 0, 1, null, undefined, {}, []])
      assert.equal(normalizeTextHookMode(junk), 'off', String(junk));
    const written = [];
    const clipboard = {
      writeText: async (t) => {
        written.push(t);
      },
    };
    setTextHookMode('bogus');
    assert.equal(getTextHookMode(), 'off');
    assert.equal(publishTextHookLine({text: 'hi', voiced: false}, clipboard), false);
    setTextHookMode('all');
    assert.equal(publishTextHookLine({text: 'line1', voiced: true}, clipboard), true);
    assert.equal(publishTextHookLine({text: 'line2', voiced: false}, clipboard), true);
    assert.equal(publishTextHookLine({text: '', voiced: false}, clipboard), false);
    assert.equal(publishTextHookLine({text: ' ', voiced: false}, clipboard), true);
    setTextHookMode('unvoiced');
    assert.equal(publishTextHookLine({text: 'narration', voiced: false}, clipboard), true);
    assert.equal(publishTextHookLine({text: 'voiced line', voiced: true}, clipboard), true);
    await Promise.resolve();
    assert.deepEqual(written, ['line1', 'line2', ' ', 'narration', '\u2063']);
    // No clipboard available: nothing requested.
    setTextHookMode('all');
    assert.equal(publishTextHookLine({text: 'hi', voiced: false}, undefined), false);
  } finally {
    setTextHookMode('off');
  }
});

test('text hook drops refused writes without throwing, sync or async', async () => {
  try {
    setTextHookMode('all');
    const rejecting = {writeText: () => Promise.reject(new Error('denied'))};
    assert.equal(publishTextHookLine({text: 'a', voiced: false}, rejecting), true);
    const throwing = {
      writeText: () => {
        throw new Error('sync boom');
      },
    };
    assert.doesNotThrow(() => publishTextHookLine({text: 'b', voiced: false}, throwing));
    assert.equal(publishTextHookLine({text: 'b', voiced: false}, throwing), true);
    // A clipboard returning a non-promise must not crash the publisher either.
    const bare = {writeText: () => undefined};
    assert.equal(publishTextHookLine({text: 'c', voiced: false}, bare), true);
    // Let the rejected promise settle; the suite would surface unhandled errors.
    await new Promise((r) => setTimeout(r, 0));
  } finally {
    setTextHookMode('off');
  }
});

// ------------------------------------------- DomGlyphSlots retain/dispose

test('DomGlyphSlots retain hides or deletes by buffer set, and dispose cleans up', async () => {
  const originalDocument = globalThis.document;
  const originalCancel = globalThis.cancelAnimationFrame;
  const originalRaf = globalThis.requestAnimationFrame;
  class Node {
    constructor() {
      this.children = [];
      this.style = {};
      this.dataset = {};
    }
    append(...children) {
      for (const child of children) {
        child.parent = this;
        this.children.push(child);
      }
    }
    remove() {
      const i = this.parent?.children.indexOf(this) ?? -1;
      if (i >= 0) this.parent.children.splice(i, 1);
    }
    getContext() {
      return {
        measureText: (text) => ({
          width: [...text].length * 20,
          fontBoundingBoxAscent: 20,
          fontBoundingBoxDescent: 5,
        }),
      };
    }
    setAttribute() {}
  }
  const listeners = {added: [], removed: []};
  globalThis.document = {
    createElement: () => new Node(),
    createElementNS: () => new Node(),
    createTextNode: (data) => ({
      data,
      get length() {
        return this.data.length;
      },
      replaceData(start, length, text) {
        this.data = this.data.slice(0, start) + text + this.data.slice(start + length);
      },
    }),
    addEventListener: (type) => listeners.added.push(type),
    removeEventListener: (type) => listeners.removed.push(type),
    getSelection: () => null,
  };
  globalThis.cancelAnimationFrame = () => {};
  globalThis.requestAnimationFrame = () => 0;
  try {
    const {DomGlyphSlots} = await import('../dist/text/dom-glyph-slots.js');
    const parent = new Node();
    const layer = new DomGlyphSlots(parent);
    layer.show({id: 'one', glyphs: [glyph('一', 0, 0, 0)]}, 1);
    layer.show({id: 'two', glyphs: [glyph('二', 0, 0, 0)]}, 1);
    assert.equal(layer.element.children.length, 2);
    // Retaining buffers but not ids hides the box without deleting it.
    layer.retain(new Set(), new Set(['one', 'two']));
    assert.equal(layer.element.children.length, 2);
    assert.ok(layer.element.children.every((c) => c.hidden === true));
    assert.equal(layer.buffers.size, 2);
    // Dropping a buffer deletes its node and buffer.
    layer.retain(new Set(['one']), new Set(['one']));
    assert.equal(layer.element.children.length, 1);
    assert.deepEqual([...layer.buffers.keys()], ['one']);
    // Showing a slot with no visible glyphs hides its box.
    layer.show({id: 'one', glyphs: [glyph('一', 0, 0, 0, {alpha: 0})]}, 1);
    assert.equal(layer.element.children[0].hidden, true);
    assert.equal(layer.buffers.size, 1); // buffer still recorded
    layer.dispose();
    assert.equal(parent.children.length, 0);
    assert.deepEqual([...listeners.removed].sort(), ['copy', 'selectionchange']);
  } finally {
    globalThis.document = originalDocument;
    globalThis.cancelAnimationFrame = originalCancel;
    globalThis.requestAnimationFrame = originalRaf;
  }
});
