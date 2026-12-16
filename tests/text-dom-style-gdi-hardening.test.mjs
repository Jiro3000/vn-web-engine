// Hardening regressions for reader DOM text style escaping/normalization,
// GDI font family name normalization and CSS escaping, and vertical glyph
// transforms at edge cases.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultDomTextStyle,
  domTextFamily,
  domTextStylesheet,
  getDomTextStyle,
  hasDomTextFont,
  hasDomTextRules,
  normalizeDomTextStyle,
  replacesDomTextFamily,
  setDomTextFont,
} from '../dist/text/dom-text-style.js';
import {
  browserDrawsFamily,
  enumerateGdiFontFamiliesA,
  enumerateGdiFontFamiliesW,
  gdiFamilyName,
  supportsGdiCharset,
} from '../dist/text/gdi-font-families.js';
import {gdiVerticalCell, rotateCellClockwise} from '../dist/text/gdi-vertical-forms.js';

const cellOf = (width, height, value) => {
  const levels = new Uint8Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) levels[y * width + x] = value(x, y);
  return {width, height, levels};
};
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

function installFakeStyleSheets() {
  const saved = new Map();
  for (const key of ['CSSStyleSheet', 'CSSStyleDeclaration', 'CSSRuleList']) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  }
  const seen = [];
  const sheets = [];
  class FakeDeclaration {
    constructor(entries = []) {
      this.values = new Map(entries);
      this.priorities = [];
    }
    get length() {
      return this.values.size;
    }
    [Symbol.iterator]() {
      return this.values.keys();
    }
    getPropertyValue(name) {
      return this.values.get(name) ?? '';
    }
    setProperty(name, value, priority) {
      this.values.set(name, value);
      this.priorities.push([name, value, priority]);
    }
  }
  class FakeRuleList extends Array {}
  class FakeCSSStyleSheet {
    constructor() {
      this.cssRules = new FakeRuleList();
      sheets.push(this);
    }
    replaceSync(css) {
      seen.push(css);
      if (css.includes('THROW_SYNC')) throw new Error('sync failure');
      if (css.includes('EMPTY_RULES')) return;
      const entries = [];
      if (css.includes('color:red')) entries.push(['color', 'red']);
      if (css.includes('letter-spacing:3px')) entries.push(['letter-spacing', '3px']);
      const style = new FakeDeclaration(entries);
      const rule = {style};
      if (css.includes('nested-rule')) {
        rule.cssRules = new FakeRuleList({
          style: new FakeDeclaration([['font-weight', 'bold']]),
        });
      }
      this.cssRules = new FakeRuleList(rule);
    }
  }
  globalThis.CSSStyleDeclaration = FakeDeclaration;
  globalThis.CSSRuleList = FakeRuleList;
  globalThis.CSSStyleSheet = FakeCSSStyleSheet;
  const restore = () => {
    for (const [key, descriptor] of saved) {
      if (descriptor === undefined) delete globalThis[key];
      else Object.defineProperty(globalThis, key, descriptor);
    }
  };
  return {seen, sheets, restore};
}

// ---------------------------------------------------------- dom-text-style

test('normalizeDomTextStyle sanitizes family lists and still bounds numbers', () => {
  assert.equal(normalizeDomTextStyle({family: '\u0000   Serif X \u0001 '}).family, 'Serif X');
  assert.equal(
    normalizeDomTextStyle({family: '"Noto; Sans" , serif'}).family,
    '"Noto; Sans" , serif',
  );
  assert.equal(normalizeDomTextStyle({family: 'Mono; color:red'}).family, 'Mono color:red');
  assert.equal(normalizeDomTextStyle({family: 'Mono}body{color:red'}).family, 'Monobodycolor:red');
  assert.equal(normalizeDomTextStyle({family: '"Unclosed'}).family, '"Unclosed"');
  assert.equal(normalizeDomTextStyle({family: 'Foo\\;bar'}).family, 'Foo\\;bar');
  assert.equal(normalizeDomTextStyle({family: 'Foo\\'}).family, 'Foo');
  assert.equal(normalizeDomTextStyle({family: 'A\\\nB'}).family, 'AB');
  assert.equal(normalizeDomTextStyle({family: '  quoted "a\nb"  '}).family, 'quoted "a b"');
  assert.equal(normalizeDomTextStyle({scale: -5}).scale, 0.25);
  assert.equal(normalizeDomTextStyle({scale: Number.NEGATIVE_INFINITY}).scale, 1);
  assert.equal(normalizeDomTextStyle({scale: Number.NaN}).scale, 1);
  assert.equal(normalizeDomTextStyle({weight: -10}).weight, 1);
  assert.equal(normalizeDomTextStyle({weight: Number.POSITIVE_INFINITY}).weight, null);
  assert.equal(normalizeDomTextStyle({weight: Number.NaN}).weight, null);
});

test('domTextFamily sanitizes reader and game families before composing the list', () => {
  const custom = {...defaultDomTextStyle, family: '  "Mono; Sans" \u0000 '};
  assert.equal(domTextFamily(custom, ' Game\u0000Font '), '"Mono; Sans", GameFont, serif');
  assert.equal(domTextFamily(custom, undefined), '"Mono; Sans", serif');
  assert.equal(domTextFamily({...defaultDomTextStyle, family: '\u0000;{}'}, 'Game'), 'Game');
  assert.equal(domTextFamily({...defaultDomTextStyle, family: ';{}'}, ' \u0000 '), 'serif');
  assert.equal(domTextFamily(defaultDomTextStyle, undefined), 'serif');
});

test('setDomTextFont keeps the active font across stale loads and failed replacements', async () => {
  const saved = new Map();
  for (const key of ['FontFace', 'document']) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  }
  const faces = [];
  class FakeFontFace {
    constructor(family, source) {
      this.family = family;
      this.source = source;
      this.promise = new Promise((resolve, reject) => {
        this.resolve = () => resolve(this);
        this.reject = reject;
      });
      faces.push(this);
    }
    load() {
      return this.promise;
    }
  }
  const fonts = {
    added: new Set(),
    add(face) {
      this.added.add(face);
    },
    delete(face) {
      return this.added.delete(face);
    },
  };
  const restore = () => {
    for (const [key, descriptor] of saved) {
      if (descriptor === undefined) delete globalThis[key];
      else Object.defineProperty(globalThis, key, descriptor);
    }
  };
  globalThis.FontFace = FakeFontFace;
  globalThis.document = {fonts};
  try {
    const firstLoad = setDomTextFont(Uint8Array.of(1, 2, 3));
    assert.equal(faces.length, 1);
    assert.equal(faces[0].family, 'VnWebEngineReaderFont');
    assert.equal(faces[0].source.byteLength, 3);
    faces[0].resolve();
    await firstLoad;
    assert.equal(hasDomTextFont(), true);
    assert.equal(fonts.added.size, 1);
    assert.ok(fonts.added.has(faces[0]));
    assert.equal(
      domTextFamily({...defaultDomTextStyle, family: 'Mono'}, 'Game'),
      '"VnWebEngineReaderFont", Mono, Game, serif',
    );
    assert.equal(replacesDomTextFamily({...defaultDomTextStyle, enabled: true}), true);
    assert.equal(replacesDomTextFamily(defaultDomTextStyle), false);

    // Removing the font invalidates an in-flight replacement load.
    const staleLoad = setDomTextFont(Uint8Array.of(4));
    assert.equal(faces.length, 2);
    await setDomTextFont(null);
    assert.equal(hasDomTextFont(), false);
    assert.equal(fonts.added.size, 0);
    faces[1].resolve();
    await staleLoad;
    assert.equal(hasDomTextFont(), false);
    assert.equal(fonts.added.size, 0);

    // The latest load wins even when an older one resolves first.
    const older = setDomTextFont(Uint8Array.of(5));
    const newer = setDomTextFont(Uint8Array.of(6));
    assert.equal(faces.length, 4);
    faces[3].resolve();
    await newer;
    assert.equal(fonts.added.size, 1);
    assert.ok(fonts.added.has(faces[3]));
    faces[2].resolve();
    await older;
    assert.equal(fonts.added.size, 1);
    assert.ok(fonts.added.has(faces[3]));

    // A rejected load keeps the previous active font.
    const failing = setDomTextFont(Uint8Array.of(7));
    assert.equal(faces.length, 5);
    faces[4].reject(new Error('bad font'));
    await assert.rejects(failing, /bad font/);
    assert.equal(hasDomTextFont(), true);
    assert.equal(fonts.added.size, 1);
    assert.ok(fonts.added.has(faces[3]));

    await setDomTextFont(null);
    assert.equal(hasDomTextFont(), false);
    assert.equal(fonts.added.size, 0);
    assert.equal(getDomTextStyle().enabled, false);
  } finally {
    await setDomTextFont(null).catch(() => {});
    restore();
  }
});

test('domTextStylesheet scopes rules, marks declarations important, and caches', () => {
  const fake = installFakeStyleSheets();
  try {
    const declarationCss = 'letter-spacing:3px;color:red';
    const sheet = domTextStylesheet(declarationCss);
    assert.ok(sheet);
    assert.equal(fake.seen.at(-1), `.game-glyph-slots{.game-text{${declarationCss}}}`);
    const style = sheet.cssRules[0].style;
    assert.deepEqual(style.priorities, [
      ['color', 'red', 'important'],
      ['letter-spacing', '3px', 'important'],
    ]);
    assert.equal(domTextStylesheet(declarationCss), sheet);
    assert.equal(fake.seen.length, 1);

    const ruleCss = '.game-text{color:red} nested-rule{letter-spacing:3px}';
    const ruleSheet = domTextStylesheet(ruleCss);
    assert.ok(ruleSheet);
    assert.equal(fake.seen.at(-1), `.game-glyph-slots{${ruleCss}}`);
    const outer = ruleSheet.cssRules[0].style;
    const nested = ruleSheet.cssRules[0].cssRules[0].style;
    assert.deepEqual(outer.priorities, [
      ['color', 'red', 'important'],
      ['letter-spacing', '3px', 'important'],
    ]);
    assert.deepEqual(nested.priorities, [['font-weight', 'bold', 'important']]);

    assert.equal(hasDomTextRules({...defaultDomTextStyle, enabled: true, css: ruleCss}), true);
    assert.equal(hasDomTextRules({...defaultDomTextStyle, enabled: false, css: ruleCss}), false);
    assert.equal(domTextStylesheet('EMPTY_RULES'), null);
  } finally {
    fake.restore();
  }
});

test('domTextStylesheet rejects CSS that escapes its scope or is malformed', () => {
  const fake = installFakeStyleSheets();
  try {
    for (const css of [
      '} body{color:red} .game-text{',
      '.game-text{color:red}}',
      '.game-text{color:red',
      '.game-text{content:"unterminated}',
      '.game-text{/* unterminated }',
      'color:red} body{',
    ]) {
      const before = fake.seen.length;
      assert.equal(domTextStylesheet(css), null, css);
      assert.equal(fake.seen.length, before, css);
    }
    // Braces inside strings and comments do not escape or unbalance the wrapper.
    const withBraces = '.game-text::after{content:"}";color:red} /* { } */';
    const sheet = domTextStylesheet(withBraces);
    assert.ok(sheet);
    assert.equal(fake.seen.at(-1), `.game-glyph-slots{${withBraces}}`);
    assert.equal(domTextStylesheet('THROW_SYNC'), null);
    assert.equal(domTextStylesheet(''), null);
  } finally {
    fake.restore();
  }
});

test('domTextStylesheet returns null when constructable stylesheets are unavailable', () => {
  assert.equal(typeof globalThis.CSSStyleSheet, 'undefined');
  assert.equal(domTextStylesheet('color:red; custom-availability'), null);
  assert.equal(domTextStylesheet(''), null);
});

// ------------------------------------------------------- gdi-font-families

test('gdiFamilyName normalizes NUL terminators and whitespace before falling back', () => {
  assert.equal(
    gdiFamilyName(meta([nameRec('  MS Mincho\0junk ', 0x409)], null), ' FB ', false),
    'MS Mincho',
  );
  assert.equal(
    gdiFamilyName(meta([nameRec(' \0 ', 0x411), nameRec('MS Mincho', 0x409)], null), 'FB', true),
    'MS Mincho',
  );
  assert.equal(
    gdiFamilyName(meta([nameRec('\0JP', 0x411), nameRec('　ＥＮ ', 0x409)], null), 'FB', true),
    'ＥＮ',
  );
  assert.equal(gdiFamilyName(meta([nameRec('ＭＳ　明朝', 0x411)], null), 'FB', true), 'ＭＳ　明朝');
  assert.equal(
    gdiFamilyName(meta([nameRec('  ', 0x411)], null), '  Fallback\0x ', true),
    'Fallback',
  );
  assert.equal(gdiFamilyName(meta([nameRec(null, 0x409)], null), 'FB', false), 'FB');
  assert.equal(gdiFamilyName(meta([nameRec('   ', 0x409)], null), '   ', false), '');
});

test('supportsGdiCharset tolerates absent code-page range data', () => {
  assert.equal(supportsGdiCharset(meta([], undefined), 128), false);
  assert.equal(supportsGdiCharset(meta([], null), 128), false);
  assert.equal(supportsGdiCharset(meta([], null), 1), true);
  assert.equal(supportsGdiCharset(meta([], [1 << 31, 0]), 2), true);
  assert.equal(supportsGdiCharset(meta([], [0, 1 << 31]), 2), false);
});

test('enumerateGdiFontFamiliesW cleans names, skips empty faces, and dedups normalized names', () => {
  const cleaned = faceOf(' raw ', [SJIS_BIT, 0], [nameRec('  MS Mincho\0tail ', 0x409)]);
  assert.deepEqual(
    enumerateGdiFontFamiliesW([cleaned], false).map((e) => e.name),
    ['MS Mincho', '@MS Mincho'],
  );
  const blank = {family: '   ', data: meta([nameRec('\0 ', 0x409)], [SJIS_BIT, 0])};
  assert.deepEqual(enumerateGdiFontFamiliesW([blank], true), []);
  const fallback = {
    family: ' FB ',
    data: meta([nameRec('   ', 0x411), nameRec(null, 0x409)], [SJIS_BIT, 0]),
  };
  assert.deepEqual(
    enumerateGdiFontFamiliesW([fallback], true).map((e) => e.name),
    ['FB', '@FB'],
  );
  const first = faceOf(' FB ', [SJIS_BIT, 0], [nameRec('Same\0 ', 0x409)], true);
  const second = faceOf('Other', [SJIS_BIT, 0], [nameRec('Same', 0x409)], false);
  const deduped = enumerateGdiFontFamiliesW([first, second], false);
  assert.deepEqual(
    deduped.map((e) => [e.name, e.charset, e.fixedPitch]),
    [
      ['Same', 128, true],
      ['@Same', 128, true],
    ],
  );
});

test('enumerateGdiFontFamiliesA cleans names before CP932 validation and dedup', () => {
  const sjis = [SJIS_BIT, 0];
  const first = faceOf(' fb ', sjis, [nameRec('  Dup\0tail ', 0x409)]);
  const second = faceOf('Dup', sjis, [nameRec('Dup', 0x409)]);
  const out = enumerateGdiFontFamiliesA([first, second], 128);
  assert.deepEqual(
    out.map((f) => f.name),
    ['Dup'],
  );
  assert.equal(out[0].face, first);
  assert.deepEqual(
    enumerateGdiFontFamiliesA([{family: '  ', data: meta([nameRec('\0', 0x411)], sjis)}], 128),
    [],
  );
  const nulTruncated = faceOf('x', sjis, [nameRec(`A\0${'B'.repeat(40)}`, 0x409)]);
  assert.equal(enumerateGdiFontFamiliesA([nulTruncated], 128)[0].name, 'A');
});

test('browserDrawsFamily rejects empty names and escapes CSS family strings', () => {
  let created = 0;
  let font = '';
  const context = {
    set font(value) {
      font = value;
    },
    get font() {
      return font;
    },
    measureText: () => ({width: 100, fontBoundingBoxAscent: 30, fontBoundingBoxDescent: 10}),
  };
  const document = {
    createElement: () => {
      created++;
      return {getContext: () => context};
    },
  };
  assert.equal(browserDrawsFamily(document, ''), false);
  assert.equal(browserDrawsFamily(document, '   \0 '), false);
  assert.equal(created, 0);

  assert.equal(browserDrawsFamily(document, 'A"B\\C\nD'), true);
  assert.equal(font, '32px "A\\"B\\\\C\\A D", serif');
  assert.equal(browserDrawsFamily(document, 'Installed\0Junk'), true);
  assert.equal(font, '32px "Installed", serif');
  assert.equal(browserDrawsFamily(document, 'A\u0001B'), true);
  assert.equal(font, '32px "A\\1 B", serif');
});

// ------------------------------------------------------ gdi-vertical-forms

test('gdiVerticalCell leaves empty characters untouched regardless of cell shape', () => {
  const half = cellOf(4, 8, (x, y) => x + y * 10);
  const square = cellOf(4, 4, (x, y) => x + y);
  assert.equal(gdiVerticalCell('', half, 'gothic'), half);
  assert.equal(gdiVerticalCell('', square, 'mincho'), square);
  const empty = {width: 0, height: 0, levels: new Uint8Array()};
  assert.equal(gdiVerticalCell('', empty, 'mincho'), empty);
});

test('gdiVerticalCell treats surrogate pairs and multi-character strings as unsubstituted', () => {
  const square = cellOf(4, 4, (x, y) => x + y);
  for (const character of ['𐮷', '𠮷', '、。', '\uD800', '\uDC00'])
    assert.equal(gdiVerticalCell(character, square, 'gothic'), square, character);
  // A non-square cell still follows the half-width rotation rule for a non-empty glyph.
  const half = cellOf(4, 8, (x, y) => x + y * 10);
  assert.deepEqual(
    [...gdiVerticalCell('𐮷', half, 'mincho').levels],
    [...rotateCellClockwise(half).levels],
  );
});

test('gdiVerticalCell rotates half-width punctuation without substituting a form', () => {
  const half = cellOf(6, 12, (x, y) => (x + 3 * y) % 251);
  const expected = rotateCellClockwise(half);
  for (const character of ['｡', '｢', '｣', '､', '･', 'ｱ', 'ﾟ', ',', '!'])
    for (const design of ['mincho', 'gothic']) {
      const out = gdiVerticalCell(character, half, design);
      assert.deepEqual([out.width, out.height], [12, 6], `${character}:${design}`);
      assert.deepEqual([...out.levels], [...expected.levels], `${character}:${design}`);
      assert.notEqual(out, half);
    }
  const square = cellOf(6, 6, (x, y) => x + y);
  assert.equal(gdiVerticalCell('｡', square, 'gothic'), square);
});

test('vertical form transforms do not mutate inputs and repeat deterministically', () => {
  const original = cellOf(24, 24, (x, y) => (x * 7 + y * 13) % 251);
  const snapshot = Uint8Array.from(original.levels);
  for (const design of ['mincho', 'gothic'])
    for (const character of ['、', 'ー', '（', 'ぁ', '╂']) {
      const first = gdiVerticalCell(character, original, design);
      const second = gdiVerticalCell(character, original, design);
      assert.deepEqual([...first.levels], [...second.levels], `${design}:${character}`);
      assert.deepEqual([...original.levels], [...snapshot]);
    }
  for (const [width, height] of [
    [1, 2],
    [2, 1],
    [3, 5],
    [5, 3],
    [0, 2],
    [2, 0],
  ]) {
    const cell = cellOf(width, height, (x, y) => ((x + 1) * 11 + (y + 1) * 7) % 251);
    let turned = cell;
    for (let i = 0; i < 4; i++) turned = rotateCellClockwise(turned);
    assert.deepEqual([turned.width, turned.height], [width, height]);
    assert.deepEqual([...turned.levels], [...cell.levels]);
  }
});

test('gdiVerticalCell handles zero-sized square cells with forms', () => {
  const empty = {width: 0, height: 0, levels: new Uint8Array()};
  for (const character of ['、', '。', 'ー'])
    for (const design of ['mincho', 'gothic']) {
      const out = gdiVerticalCell(character, empty, design);
      assert.deepEqual([out.width, out.height, out.levels.length], [0, 0, 0]);
    }
});
