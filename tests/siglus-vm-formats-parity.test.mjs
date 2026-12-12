import assert from 'node:assert/strict';
import {test} from 'node:test';
import {SiglusVm} from '../dist/engines/siglus/vm.js';
import {timetable} from '../dist/engines/siglus/timing.js';
import {
  layoutSelbtnItems,
  parseSelbtnArgs,
  readSelbtnTemplate,
} from '../dist/engines/siglus/selbtn.js';
import {
  listConfiguredWakuIndices,
  parseEmojiTable,
  parseNoSaveObjectIds,
  parseSpaceHideObjectIds,
} from '../dist/engines/siglus/mwnd.js';
import {SiglusDbs} from '../dist/formats/siglus/dbs.js';

// Bytecode helpers mirroring tests/siglus-label-call.test.mjs.
const word = (value) => [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, value >>> 24];
const push = (form, value) => [2, ...word(form), ...word(value)];
const int = (value) => push(10, value);
const local = (list, index) => [8, ...int(83), ...int(list), ...int(-1), ...int(index), 5];
const args = (...forms) => [...word(forms.length), ...forms.toReversed().flatMap(word)];
const call = (...forms) => [48, ...word(0), ...args(...forms), ...word(0), ...word(10)];
const discard = [3, ...word(10)];

function makeVm(code, labels, onCommand) {
  const scene = {
    name: 'main',
    code: Uint8Array.from(code),
    strings: [],
    labels,
    entries: [0],
    properties: [],
    commands: [],
    commandNames: [],
  };
  const pack = {scene: () => scene, commandNames: [], commandScenes: [], sceneNames: ['main']};
  return new SiglusVm(
    pack,
    {
      command: onCommand,
      property() {},
      message() {},
      trace() {},
    },
    new AbortController().signal,
  );
}

test('VM binary ops: int32 div/mod overflow wraps and shift counts mask to 5 bits (0x67f83a idiv, 0x67f7ce shl)', async () => {
  const bin = (op) => [34, ...word(10), ...word(10), op];
  const capture = [];
  const body = [
    8,
    ...int(60),
    ...int(-2147483648),
    ...int(-1),
    ...bin(4), // INT32_MIN / -1: native idiv faults (#DE, 0x67f839); web port wraps
    ...int(-2147483648),
    ...int(-1),
    ...bin(5), // INT32_MIN % -1 == 0 here; native faults on the same idiv
    ...int(1),
    ...int(32),
    ...bin(52), // shl edx,cl at 0x67f7ce: count 32 & 31 == 0
    ...int(-8),
    ...int(33),
    ...bin(53), // sar edx,cl at 0x67f7de: count 33 & 31 == 1
    ...int(-2147483648),
    ...int(4),
    ...bin(54), // shr edx,cl at 0x67f7ee (logical)
    ...call(10, 10, 10, 10, 10),
    ...discard,
    22,
  ];
  const vm = makeVm(body, [0], ({args}) => {
    capture.push(args);
    return 0;
  });
  await vm.run('main');
  assert.deepEqual(capture, [[-2147483648, 0, 1, -4, 134217728]]);
});

test('VM unary identity coerces host doubles to int32 (0x67f335 dword re-push)', async () => {
  const capture = [];
  // Nested points: path element 63 sits below the produced value so the
  // form-10 arg pop takes the unary result, then path() takes [63].
  const body = [
    8,
    ...int(63),
    8,
    ...int(62),
    ...call(), // host returns 1.5 with retForm 10
    33,
    ...word(10),
    1, // unary op 1 (identity)
    ...call(10),
    ...discard,
    22,
  ];
  const vm = makeVm(body, [0], ({path, args}) => {
    if (path[0] === 62) return 1.5;
    capture.push(args);
    return 0;
  });
  await vm.run('main');
  assert.deepEqual(capture, [[1]]);
});

test('VM gosub skips reference-form args without consuming L slots (0x67fd50)', async () => {
  const capture = [];
  const caller = [
    8,
    ...int(83),
    ...int(0),
    ...int(-1),
    ...int(3), // reference-form arg (path), pushed first
    ...int(77), // scalar arg on top
    19,
    ...word(0),
    ...args(40, 10),
    ...discard,
    22,
  ];
  // Callee reads cur_call.L[0]: reference skipped, so 77 lands in slot 0.
  const target = [8, ...int(61), ...local(0, 0), ...call(10), ...discard, 22];
  const vm = makeVm([...caller, ...target], [caller.length], ({args}) => {
    capture.push(args);
    return 0;
  });
  await vm.run('main');
  assert.deepEqual(capture, [[77]]);
});

test('VM RETURN type mismatch pushes typed zero instead of throwing (0x67fea0)', async () => {
  const capture = [];
  // Path elements are pushed before each gosub so its result lands on top
  // as the form-10 capture argument.
  const caller = [
    8,
    ...int(62),
    19,
    ...word(0),
    ...args(), // int-form gosub -> returns 0 for the reference arg below
    ...call(10),
    ...discard,
    8,
    ...int(63),
    20,
    ...word(1),
    ...args(), // str-form gosub -> returns '' for the int arg below
    ...call(10),
    ...discard,
    22,
  ];
  const offA = caller.length;
  const bodyA = [
    8,
    ...int(83),
    ...int(0),
    ...int(-1),
    ...int(0),
    21,
    ...word(1),
    ...word(40), // reference-form return arg, expected int -> 0 (cmp at 0x67ffc8)
  ];
  const offB = offA + bodyA.length;
  const bodyB = [...int(5), 21, ...word(1), ...word(10)]; // expected str -> ''
  const vm = makeVm([...caller, ...bodyA, ...bodyB], [offA, offB], ({args}) => {
    capture.push(args);
    return 0;
  });
  await vm.run('main');
  assert.deepEqual(capture, [[0], ['']]);
});

test('VM string width commands iterate UTF-16 code units (0x55e284/0x55e358)', () => {
  const stringCommand = SiglusVm.prototype.stringCommand;
  const astral = '\u{1f600}'; // surrogate pair: two code units, width 2 each natively
  assert.equal(stringCommand(astral, 5, []), 4, 'str.len counts both surrogates');
  assert.equal(stringCommand('a' + astral, 5, []), 5);
  assert.equal(stringCommand(astral, 7, [2]), '\ud83d', 'left-by-width may split the pair');
  assert.equal(stringCommand(astral, 7, [4]), astral);
  assert.equal(stringCommand(astral, 9, [2]), '\ude00', 'right-by-width scans units from the end');
  assert.equal(stringCommand(astral, 8, [1, 2]), '', 'mid_len skips past the high surrogate');
  assert.equal(stringCommand(astral, 8, [2, 2]), '\ude00');
});

test('VM string find/search_last treat missing or non-string needle as empty (0x55e6fc)', () => {
  const stringCommand = SiglusVm.prototype.stringCommand;
  assert.equal(stringCommand('abc', 10, []), 0, 'find("") == 0');
  assert.equal(stringCommand('abc', 11, []), 3, 'search_last("") == length');
  assert.equal(stringCommand('abc', 10, [42]), 0, 'int needle reads the empty argstruct slot');
  assert.equal(stringCommand('a42c', 10, ['42']), 1);
  assert.equal(stringCommand('a42c', 11, ['42']), 1);
});

test('timetable rounds the held value on gap and unknown-mode exits (0x55f4a8)', () => {
  assert.equal(timetable(-5, 10.6, [[0, 100, 20]]), 11, 'before first segment rounds initial');
  assert.equal(timetable(500, 0, [[0, 100, 30.4]]), 30, 'after last segment rounds target');
  assert.equal(
    timetable(50, 7.5, [[0, 100, 20, 3]]),
    8,
    'unknown mode keeps previous, still rounded',
  );
  assert.equal(timetable(-1, -2.5, [[0, 100, 20]]), -3, 'negative halves round away from zero');
  assert.equal(timetable(-1, 3e9, [[0, 100, 20]]), -2147483648, 'cvttsd2si saturation');
  assert.equal(timetable(500, 0, [[0, 100, 30]]), 30, 'integer endpoints unchanged');
});

test('selbtn template pairs are all-or-nothing and MOJI_SIZE is quad-gated (0x69ed4d, 0xa7767c)', () => {
  const tpl = (entries) => readSelbtnTemplate(new Map(entries), 0);
  assert.deepEqual(
    [tpl([['SELBTN.000.BASE_POS', '120']]).baseX, tpl([['SELBTN.000.BASE_POS', '120']]).baseY],
    [0, 0],
  );
  const bad = tpl([['SELBTN.000.BASE_POS', '120, abc']]);
  assert.deepEqual([bad.baseX, bad.baseY], [0, 0], 'failed second %d retains both defaults');
  const good = tpl([['SELBTN.000.BASE_POS', '120, 340']]);
  assert.deepEqual([good.baseX, good.baseY], [120, 340]);
  assert.equal(tpl([['SELBTN.000.MOJI_SIZE', '36']]).fontSize, 25, 'short quad fails to preset');
  assert.equal(tpl([['SELBTN.000.MOJI_SIZE', '36, 0, 0']]).fontSize, 25);
  assert.equal(tpl([['SELBTN.000.MOJI_SIZE', '36, 0, 0, 0']]).fontSize, 36);
  const anime = tpl([['SELBTN.000.OPEN_ANIME', '2']]);
  assert.deepEqual(anime.openAnime, [1, 500]);
});

test('selbtn %d grammar skips ASCII whitespace only (0x6bd7c0 charset)', () => {
  const tpl = (value) => readSelbtnTemplate(new Map([['SELBTN.000.LINE_WIDTH', value]]), 0);
  assert.equal(tpl('\t480').lineWidth, 480);
  assert.equal(tpl('\u00a0480').lineWidth, 100, 'U+00A0 is not in the native charset');
  assert.equal(tpl('480px').lineWidth, 480, 'trailing junk ignored after digit prefix');
});

test('selbtn layout stride is LINE_WIDTH; X_REP is never parsed natively', () => {
  const template = readSelbtnTemplate(
    new Map([
      ['SELBTN.000.BASE_POS', '0, 0'],
      ['SELBTN.000.REP_POS', '0, 10'],
      ['SELBTN.000.ALIGN', '0, 0'],
      ['SELBTN.000.MAX_Y_CNT', '2'],
      ['SELBTN.000.LINE_WIDTH', '300'],
      ['SELBTN.000.X_REP', '500'],
    ]),
    0,
  );
  assert.equal(template.xRep, 0);
  const items = [0, 1, 2].map((index) => ({index, text: 'x', dispFlag: 1, colorMode: -1}));
  const laid = layoutSelbtnItems(items, template, 10, 10);
  assert.deepEqual(
    laid.map((p) => [p.x, p.y]),
    [
      [0, 0],
      [0, 10],
      [300, 0],
    ],
  );
});

test('selbtn args truncate template/disp/color to int32 (argstruct dword slots)', () => {
  const parsed = parseSelbtnArgs([4294967297.5, 'A', 1.9, 2147483648.9, 'B'], []);
  assert.equal(parsed.templateNo, 1);
  assert.deepEqual(parsed.items[0], {index: 0, text: 'A', dispFlag: 1, colorMode: -2147483648});
  assert.deepEqual(parsed.items[1], {index: 1, text: 'B', dispFlag: 1, colorMode: -1});
});

test('mwnd config index digit runs wrap int32 and reject negatives (0x6be262, 0x6a300e)', () => {
  const spaceHide = parseSpaceHideObjectIds(
    new Map([
      ['OBJECT.4294967297.SPACE_HIDE', '1'], // wraps to 1
      ['OBJECT.2147483648.SPACE_HIDE', '1'], // wraps negative -> rejected
      ['OBJECT.3.SPACE_HIDE', '1'],
    ]),
  );
  assert.deepEqual(
    [...spaceHide].sort((a, b) => a - b),
    [1, 3],
  );
  // The wrapped slot 1000 must also be below OBJECT.CNT (default 256).
  const noSave = parseNoSaveObjectIds(
    new Map([
      ['OBJECT.CNT', '1024'],
      ['OBJECT.4294968296.SAVE', '0'],
    ]),
  );
  assert.deepEqual([...noSave], [1000]);
  assert.deepEqual(
    listConfiguredWakuIndices(
      new Map([
        ['WAKU.4294967298.WAKU_FILE', '"a"'], // wraps to 2
        ['WAKU.002.ICON_NO', '0'],
        ['WAKU.2147483648.WAKU_FILE', '"b"'], // negative -> rejected
      ]),
    ),
    [2],
  );
  const emoji = parseEmojiTable(
    new Map([
      ['EMOJI.CNT', '4'],
      ['EMOJI.4294967297', '"face", 9'], // wraps to 1 (< CNT)
      ['EMOJI.2147500000', '"bad", 9'], // wraps negative -> rejected
    ]),
  );
  assert.deepEqual([...emoji.keys()], [1]);
  assert.equal(emoji.get(1).size, 9);
});

test('dbs id lookups coerce ids to int32 dwords (0x5b9e00/0x5b9eb0 scans)', () => {
  const bytes = new Uint8Array(24);
  const view = new DataView(bytes.buffer);
  // Cells (row-major, 2 cols): r0 = [111, rel 0], r1 = [222, rel 0].
  view.setInt32(0, 111, true);
  view.setInt32(4, 0, true);
  view.setInt32(8, 222, true);
  view.setInt32(12, 0, true);
  // String pool at offset 16: UTF-16LE "hi".
  bytes.set([104, 0, 105, 0, 0, 0], 16);
  const dbs = Object.create(SiglusDbs.prototype);
  Object.assign(dbs, {
    bytes,
    view,
    rowIds: [1, 20],
    columns: [
      {id: 5, type: 'V', typeCode: 0x56},
      {id: 6, type: 'S', typeCode: 0x53},
    ],
    rowCount: 2,
    columnCount: 2,
    dataOffset: 0,
    stringOffset: 16,
    encodingType: 1,
  });
  assert.equal(dbs.hasRow(4294967316), true, 'rowId 20 wrapped');
  assert.equal(dbs.checkColumn(4294967301), 1, 'colId 5 wrapped -> V');
  assert.equal(dbs.getNum(4294967297, 5), 111, 'rowId 1 (row 0) + colId 5 wrapped');
  assert.equal(dbs.getNum(4294967316, 5), 222, 'rowId 20 (row 1) wrapped');
  assert.equal(dbs.getStr(20, 4294967302), 'hi', 'colId 6 wrapped -> S cell');
  assert.equal(dbs.findNum(4294967301, 111), 1);
  assert.equal(dbs.findStr(4294967302, 'HI'), 1, 'case-insensitive fold still applies');
});
