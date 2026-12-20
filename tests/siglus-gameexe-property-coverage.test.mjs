import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {SiglusAudio} from '../dist/engines/siglus/audio.js';
import {siglusDispatchCommand} from '../dist/engines/siglus/command-router.js';
import {SiglusDisplay} from '../dist/engines/siglus/display.js';
import {siglusPrepareFrameActions} from '../dist/engines/siglus/display-message-flow.js';
import {siglusHistoryLayout, siglusShowHistory} from '../dist/engines/siglus/display-ui.js';
import {
  listConfiguredWakuIndices,
  parseButtonActionStates,
  parseButtonSe,
  parseIconConfig,
  parseLayerOrders,
  parseMwndAnimation,
  parseMwndLayout,
  parseWakuConfig,
} from '../dist/engines/siglus/mwnd.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {siglusProperty, siglusStagePath} from '../dist/engines/siglus/object-properties.js';
import {readSelbtnTemplate} from '../dist/engines/siglus/selbtn.js';
import {siglusSyscomCommand} from '../dist/engines/siglus/syscom-commands.js';
import {siglusInitDefaults} from '../dist/engines/siglus/syscom-state.js';
import {SiglusVm} from '../dist/engines/siglus/vm.js';

// Phase 4 slice 15 (gameexe/property burn-down): the highest-call
// non-boundary `gameexe_key` and `property` ledger entries that still had
// no deterministic unit evidence at slice start (ledger
// `unit_tested=false`, re-checked against every existing test file's
// evidence paths so entries consumed by the high-call batches are not
// duplicated), verified against raw x86 in anemoi SiglusEngine.exe
// 1.1.141.3 (`/usr/bin/objdump -d --x86-asm-syntax=intel`, SHA-256
// 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28 checked
// before any PE read; the binary is never executed):
//
// Properties:
//   prop:37.2.-1.*.4                       back object y (JT[4]=0x559666,
//                                           raw dword +0x3dc store at
//                                           0x55968f)
//   prop:38.2.-1.*.93.-1.*.2               front child layer (JT[2]=
//                                           0x5595fe, +0x3a0 raw at 0x559627)
//   prop:37.2.-1.*.93.-1.*.2               back child layer (same leaf)
//   prop:65.1.2.-1.*.93.-1.*.2             excall child layer (same leaf,
//                                           excall routing 0x54cf80)
//   prop:38.2.-1.*.93.-1.*.63.-1.*         front child y-offset list
//                                           (JT[63]=0x5596ed -> lea
//                                           [esi+0xa98] at 0x5596f9, leaf
//                                           0x55d9f0 at 0x5596ff)
//   prop:65.1.2.-1.*.93.-1.*.63.-1.*       excall child y-offset list
//   prop:65.-1.*.1.2.-1.*.56               excall wipe_copy (JT[56]=
//                                           0x55947d, setne at 0x5594a8,
//                                           +0x1b0 store at 0x5594ab)
//   prop:49.-1.*.2.-1.*.2                  stage-alias layer (49 -> 37
//                                           at 0x566490 routing, same JT[2])
//   prop:38.3.-1.*.32.-1.*.4 / .1          mwnd member 32 button fields
//                                           (mwnd dispatcher 0x553e80)
//   prop:83.2097152001.-1.* ..2008.-1.*    declared-local element lists
//                                           (cur_call 0x54ce20: owner mask
//                                           0xff000000 at 0x54cede, cmp
//                                           0x7d000000 at 0x54cee3, movzx
//                                           index + stride 0x16c at
//                                           0x54cf10, vector +0x144)
//   prop:83.2097152013 ..2017, 2019        declared-local scalars (same
//                                           0x54ce20 decode)
//   prop:28.-1.*                           root 28 intlist (global JT
//                                           0x551e5c[28]=0x54fd66, lea
//                                           +0x228 at 0x54fd73, bound leaf
//                                           0x55d3d0)
//   prop:35.-1.*                           string_list (global
//                                           JT[35]=0x54fe65, lea +0x730 at
//                                           0x54fe71, strlist leaf 0x55dfe0
//                                           call at 0x54fe79)
//
// Gameexe keys (loaders 0x69d250 / 0x699d00, config copy 0x619720):
//   gameexe:MWND.NNN.NOVEL_MODE, gameexe:MWND.NNN.NAME_DISP_MODE,
//   gameexe:MWND.NNN.NAME_MOJI_CNT, gameexe:MWND.NNN.NAME_WINDOW_SIZE,
//   gameexe:MWND.NNN.RUBY_SIZE, gameexe:MWND.NNN.RUBY_SPACE,
//   gameexe:MWND.NNN.OPEN_ANIME_TYPE/TIME, gameexe:MWND.NNN.CLOSE_ANIME_TYPE/TIME,
//   gameexe:MWND.FILTER_LAYER_REP, gameexe:MWND.WAKU_LAYER_REP,
//   gameexe:MWND.FACE_LAYER_REP, gameexe:MWND.SHADOW_LAYER_REP,
//   gameexe:MWND.FUCHI_LAYER_REP, gameexe:ICON.CNT, gameexe:ICON.NNN.FILE,
//   gameexe:ICON.NNN.SPEED, gameexe:ICON.NNN.CNT, gameexe:BUTTON.ACTION.CNT,
//   gameexe:BUTTON.SE.NNN.HIT/PUSH/DECIDE, gameexe:WAKU.CNT,
//   gameexe:WAKU.FACE.CNT, gameexe:MSGBK.DISP_MARGIN,
//   gameexe:MSGBK.FILTER_FILE, gameexe:MSGBK.MOJI_CNT,
//   gameexe:MSGBK.MOJI_SPACE, gameexe:MSGBK_ITEM.CLOSE_BTN.ACTION/FILE/POS/SE,
//   gameexe:MSGBK_ITEM.KOE_BTN.ACTION/FILE/POS/SE,
//   gameexe:MSGBK_ITEM.MSG_UP_BTN.ACTION/FILE/POS/SE,
//   gameexe:MSGBK_ITEM.MSG_DOWN_BTN.ACTION/FILE/POS/SE,
//   gameexe:COLOR_TABLE.CNT, gameexe:COLOR_TABLE.NNN,
//   gameexe:CONFIG.FONT.TYPE, gameexe:CONFIG.GLOBAL_EXTRA_SWITCH.NNN.ONOFF,
//   gameexe:SHAKE.NNN (screen 70.9 handler 0x54d9f7: signed `js` gate at
//   0x54da05, CNT cmp [cfg+0xa4d8fc] at 0x54da10, `jle` exit at 0x54da16),
//   gameexe:SELBTN.CNT, gameexe:CHRKOE.NNN,
//   gameexe:WAKU.NNN.BTN.NNN.ACTION, gameexe:WAKU.NNN.BTN.NNN.CALL
//
// Discrepancies fixed in this slice (both %d-family, native leaf 0x6be110
// skips only ASCII whitespace and reads a digit prefix):
//   * SHAKE.CNT / SHAKE.NNN step grammar accepted Unicode `\s` (NBSP/BOM
//     introduced a count); now ASCII whitespace only, preset 16 retained.
//   * WAKU BTN ACTION/SE used Number() ('1abc' -> NaN -> legacy template);
//     now parseNativeInt, matching display-ui's MSGBK_ITEM ACTION read.
//
// PIN boundary (documented gaps, no consumer reads the value):
// gameexe:ICON.CNT, gameexe:BUTTON.ACTION.CNT, gameexe:WAKU.CNT,
// gameexe:WAKU.FACE.CNT, gameexe:COLOR_TABLE.CNT, gameexe:SELBTN.CNT are
// native capacity/config vectors; the TS consumers index by template and
// scan keys, so these CNTs never bound a lookup. gameexe:CONFIG.FONT.TYPE
// has no TS consumer at all (only FONT.NAME/FUTOKU/SHADOW are read).

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const optional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);

function openAnemoi() {
  const bytes = fs.readFileSync(exe);
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
  );
  const image = PeImage.parse(bytes);
  assert.equal(image.imageBase, 0x400000n);
  const offset = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
  const u32 = (va) => bytes.readUInt32LE(offset(va, 4));
  const byte = (va) => bytes[offset(va, 1)];
  const callTarget = (at) => at + 5 + (u32(at + 1) | 0);
  return {u32, byte, callTarget};
}

test(
  'PE: cur_call/object/global/shake native pins (prop:37.2.-1.*.4 prop:38.2.-1.*.93.-1.*.2 prop:38.2.-1.*.93.-1.*.63.-1.* prop:83.2097152001.-1.* prop:28.-1.* prop:35.-1.* gameexe:SHAKE.NNN)',
  {skip: optional},
  () => {
    const {u32, byte, callTarget} = openAnemoi();
    // cur_call dispatcher 0x54ce20 (declared-local decode).
    assert.equal(u32(0x54cedf), 0xff000000, 'owner mask imm at 0x54cede');
    assert.equal(u32(0x54cee4), 0x7d000000, 'owner cmp imm at 0x54cee3');
    assert.equal(u32(0x54cf12), 0x16c, 'declaration stride imm at 0x54cf10');
    assert.equal(u32(0x54cf18), 0x144, 'declaration vector disp at 0x54cf16');
    assert.equal(callTarget(0x54cf1c), 0x680060, 'declared-local leaf call at 0x54cf1c');
    // Object dispatcher 0x5593a0: bound 0xc1 and jump table 0x55ca08.
    assert.equal(byte(0x55946a), 0xc1, 'object member bound imm at 0x559468');
    const jt = (m) => u32(0x55ca08 + 4 * m);
    assert.equal(jt(2), 0x5595fe, 'JT[2] layer case');
    assert.equal(jt(4), 0x559666, 'JT[4] y case');
    assert.equal(jt(56), 0x55947d, 'JT[56] wipe_copy case');
    assert.equal(jt(63), 0x5596ed, 'JT[63] y-offset list case');
    assert.equal(u32(0x559629), 0x3a0, 'layer raw store disp at 0x559627');
    assert.equal(u32(0x55965d), 0x3b0, 'x raw store disp at 0x55965b');
    assert.equal(u32(0x559691), 0x3dc, 'y raw store disp at 0x55968f');
    assert.equal(byte(0x5594a9), 0x95, 'wipe_copy setne at 0x5594a8');
    assert.equal(u32(0x5594ad), 0x1b0, 'wipe_copy store disp at 0x5594ab');
    assert.equal(u32(0x5596fb), 0xa98, 'y-offset receiver disp at 0x5596f9');
    assert.equal(callTarget(0x5596ff), 0x55d9f0, 'y-offset list leaf call at 0x5596ff');
    // Global dispatcher 0x54fc20: bound 0xbd, table 0x551e5c.
    assert.equal((u32(0x54fceb) >> 8) & 0xff, 0xbd, 'global root bound imm at 0x54fceb');
    assert.equal(u32(0x551e5c + 4 * 28), 0x54fd66, 'global JT[28] case');
    assert.equal(u32(0x551e5c + 4 * 35), 0x54fe65, 'global JT[35] case');
    assert.equal(u32(0x54fd75), 0x228, 'root 28 receiver disp at 0x54fd73');
    assert.equal(u32(0x54fe73), 0x730, 'root 35 receiver disp at 0x54fe71');
    assert.equal(callTarget(0x54fe79), 0x55dfe0, 'root 35 strlist leaf call at 0x54fe79');
    // Screen shake handler 0x54d9f7: signed gates on idx and CNT.
    assert.equal(byte(0x54da06), 0x88, 'shake negative-idx js rel32 at 0x54da05');
    assert.equal(u32(0x54da12), 0xa4d8fc, 'shake CNT cfg disp at 0x54da10');
    assert.equal(byte(0x54da17), 0x8e, 'shake CNT<=idx jle rel32 at 0x54da16');
  },
);

// --- Gameexe: MWND layout / animation / layer orders -------------------------

test('gameexe MWND.NNN.* layout fields: defaults, setne novel mode, all-or-nothing pairs', () => {
  const cfg = (o) => new Map(Object.entries(o));
  const empty = parseMwndLayout(cfg({}), 0);
  assert.equal(empty.novelMode, false, 'MWND.NNN.NOVEL_MODE absent -> false');
  assert.equal(empty.nameDispMode, 0, 'MWND.NNN.NAME_DISP_MODE absent -> 0');
  assert.equal(empty.nameMojiCnt, 0, 'MWND.NNN.NAME_MOJI_CNT absent -> 0');
  assert.deepEqual(empty.nameWindowSize, [0, 0], 'MWND.NNN.NAME_WINDOW_SIZE absent -> [0,0]');
  assert.equal(empty.rubySize, 13, 'MWND.NNN.RUBY_SIZE absent -> preset 13');
  assert.equal(empty.rubySpace, 2, 'MWND.NNN.RUBY_SPACE absent -> preset 2');

  const custom = parseMwndLayout(
    cfg({
      'MWND.000.NOVEL_MODE': '2',
      'MWND.000.NAME_DISP_MODE': '-1',
      'MWND.000.NAME_MOJI_CNT': '7',
      'MWND.000.NAME_WINDOW_SIZE': '100, 40',
      'MWND.000.RUBY_SIZE': '9',
      'MWND.000.RUBY_SPACE': '3',
    }),
    0,
  );
  assert.equal(custom.novelMode, true, 'NOVEL_MODE setne: any nonzero %d enables');
  assert.equal(custom.nameDispMode, -1, 'NAME_DISP_MODE stored raw (no clamp)');
  assert.equal(custom.nameMojiCnt, 7, 'NAME_MOJI_CNT prefix %d');
  assert.deepEqual(custom.nameWindowSize, [100, 40]);
  assert.equal(custom.rubySize, 9);
  assert.equal(custom.rubySpace, 3);

  const malformed = parseMwndLayout(
    cfg({
      'MWND.000.NOVEL_MODE': '4294967296',
      'MWND.000.NAME_WINDOW_SIZE': '100',
      'MWND.000.RUBY_SIZE': 'x',
      'MWND.000.RUBY_SPACE': '4junk',
    }),
    0,
  );
  assert.equal(malformed.novelMode, false, 'NOVEL_MODE wraps to 0 before setne');
  assert.deepEqual(malformed.nameWindowSize, [0, 0], 'single %d without comma -> all defaults');
  assert.equal(malformed.rubySize, 13, 'malformed RUBY_SIZE retains preset');
  assert.equal(malformed.rubySpace, 4, 'trailing junk after %d prefix is ignored');
});

test('gameexe MWND layer reps and open/close anime: presets and raw stores', () => {
  const cfg = (o) => new Map(Object.entries(o));
  assert.deepEqual(parseLayerOrders(cfg({})), {
    mwndOrder: 200,
    msgbkOrder: 90,
    excallOrder: 100,
    filterLayerRep: 0,
    wakuLayerRep: 10,
    faceLayerRep: 20,
    shadowLayerRep: 30,
    fuchiLayerRep: 40,
    mojiLayerRep: 50,
  });
  const reps = parseLayerOrders(
    cfg({
      'MWND.FACE_LAYER_REP': '99',
      'MWND.FILTER_LAYER_REP': '7x',
      'MWND.WAKU_LAYER_REP': '-3',
    }),
  );
  assert.equal(reps.faceLayerRep, 99, 'MWND.FACE_LAYER_REP');
  assert.equal(reps.filterLayerRep, 7, 'MWND.FILTER_LAYER_REP digit prefix');
  assert.equal(reps.wakuLayerRep, -3, 'MWND.WAKU_LAYER_REP raw, unclamped');
  assert.equal(reps.fuchiLayerRep, 40, 'absent MWND.FUCHI_LAYER_REP preset 40');
  assert.equal(reps.shadowLayerRep, 30, 'absent MWND.SHADOW_LAYER_REP preset 30');

  const anime = cfg({
    'MWND.001.OPEN_ANIME_TYPE': '2',
    'MWND.001.OPEN_ANIME_TIME': '300',
    'MWND.001.CLOSE_ANIME_TYPE': '-1',
    'MWND.001.CLOSE_ANIME_TIME': 'abc',
  });
  assert.deepEqual(
    parseMwndAnimation(anime, 1, 'open'),
    {type: 2, time: 300},
    'gameexe:MWND.NNN.OPEN_ANIME_TYPE + gameexe:MWND.NNN.OPEN_ANIME_TIME',
  );
  assert.deepEqual(
    parseMwndAnimation(anime, 1, 'close'),
    {type: -1, time: 0},
    'gameexe:MWND.NNN.CLOSE_ANIME_TYPE + gameexe:MWND.NNN.CLOSE_ANIME_TIME malformed -> 0',
  );
  assert.deepEqual(parseMwndAnimation(cfg({}), 0, 'open'), {type: 0, time: 0});
  assert.deepEqual(
    parseMwndAnimation(anime, 1, 'open', {type: 9}),
    {type: 9, time: 300},
    'explicit override type wins, config time retained',
  );
});

// --- Gameexe: ICON / BUTTON / WAKU ------------------------------------------

test('gameexe ICON.NNN.* retain-defaults and ICON.CNT capacity boundary', () => {
  const cfg = (o) => new Map(Object.entries(o));
  assert.deepEqual(
    parseIconConfig(
      cfg({
        'ICON.CNT': '0',
        'ICON.002.FILE': '"wait"',
        'ICON.002.SPEED': '0',
        'ICON.002.CNT': '0',
      }),
      2,
    ),
    {index: 2, file: 'wait', speed: 120, count: 1},
    'ICON.NNN.SPEED<=0 retains 120, ICON.NNN.CNT<=0 retains 1; ICON.CNT bounds nothing',
  );
  assert.deepEqual(parseIconConfig(cfg({'ICON.000.FILE': '""'}), 0), {
    index: 0,
    file: undefined,
    speed: 120,
    count: 1,
  });
  assert.equal(
    parseIconConfig(cfg({'ICON.003.SPEED': '-5', 'ICON.003.CNT': '68abc'}), 3).speed,
    120,
    'negative SPEED retains preset',
  );
  assert.equal(parseIconConfig(cfg({'ICON.003.CNT': '68abc'}), 3).count, 68);
});

test('gameexe BUTTON.ACTION.CNT boundary, action clamps, and BUTTON.SE.NNN.* modes', () => {
  const cfg = (o) => new Map(Object.entries(o));
  const clamped = parseButtonActionStates(
    cfg({
      'BUTTON.ACTION.CNT': '0',
      'BUTTON.ACTION.001.NORMAL': '0,0,0,255,0,0',
      'BUTTON.ACTION.001.HIT': '1,1,1,999,10,-5',
    }),
    1,
  );
  assert.deepEqual(
    clamped.hit,
    {cutOffset: 1, dx: 1, dy: 1, alpha: 255, bright: 10, dark: 0},
    'alpha/bright/dark clamp to [0,255]; BUTTON.ACTION.CNT=0 bounds nothing',
  );
  assert.equal(clamped.push.cutOffset, 2, 'absent PUSH state keeps legacy cut 2');
  assert.deepEqual(
    parseButtonActionStates(cfg({}), 0).hit,
    {cutOffset: 1, dx: 0, dy: 0, alpha: 255, bright: 0, dark: 0},
    'no NORMAL key -> legacy cuts for every state',
  );

  assert.deepEqual(
    parseButtonSe(
      cfg({'BUTTON.SE.CNT': '6', 'BUTTON.SE.005.HIT': '10', 'BUTTON.SE.005.DECIDE': '11x'}),
      5,
    ),
    {hit: 10, push: -1, decide: 11},
    'BUTTON.SE.NNN.* table mode: absent PUSH -> -1, DECIDE digit prefix',
  );
  assert.deepEqual(
    parseButtonSe(cfg({}), 5),
    {hit: -1, push: -1, decide: 5},
    'no BUTTON.SE table at all -> legacy decide=index (gameexe:BUTTON.SE.NNN.PUSH + gameexe:BUTTON.SE.NNN.DECIDE absent)',
  );
  assert.deepEqual(
    parseButtonSe(cfg({'BUTTON.SE.CNT': '0'}), 5),
    {hit: -1, push: -1, decide: -1},
    'BUTTON.SE.CNT existence alone flips table mode on (value never read)',
  );
  assert.deepEqual(parseButtonSe(cfg({'BUTTON.SE.CNT': '6'}), -1), {
    hit: -1,
    push: -1,
    decide: -1,
  });
});

test('gameexe WAKU.CNT/WAKU.FACE.CNT boundaries: key scan and fixed 16 face slots', () => {
  const cfg = (o) => new Map(Object.entries(o));
  const waku = parseWakuConfig(
    cfg({
      'WAKU.CNT': '1',
      'WAKU.FACE.CNT': '1',
      'WAKU.003.FACE.000.POS': '1,2',
      'WAKU.003.FACE.015.POS': '9,9',
    }),
    3,
  );
  assert.equal(
    waku.facePosList.length,
    16,
    'face slots are a fixed 16-loop; WAKU.FACE.CNT ignored',
  );
  assert.deepEqual(waku.facePosList[0], [1, 2]);
  assert.deepEqual(waku.facePosList[15], [9, 9]);
  assert.deepEqual(waku.facePos, [1, 2], 'primary facePos mirrors slot 0');
  assert.deepEqual(
    listConfiguredWakuIndices(
      cfg({'WAKU.CNT': '1', 'WAKU.003.WAKU_FILE': '"x"', 'WAKU.001.WAKU_FILE': '"y"'}),
    ),
    [1, 3],
    'indices scanned from keys, sorted; WAKU.CNT value bounds nothing',
  );
});

// --- Gameexe: MSGBK layout, COLOR_TABLE, SELBTN.CNT, FONT.TYPE, extra switch -

test('gameexe MSGBK.DISP_MARGIN/FILTER_FILE/MOJI_CNT/MOJI_SPACE layout defaults', () => {
  const cfg = (o) => new Map(Object.entries(o));
  const none = () => undefined;
  const empty = siglusHistoryLayout(cfg({}), none);
  assert.deepEqual(empty.dispMargin, [20, 20, 20, 20], 'MSGBK.DISP_MARGIN preset');
  assert.equal(empty.columns, 20, 'MSGBK.MOJI_CNT preset columns');
  assert.equal(empty.rows, 15, 'MSGBK.MOJI_CNT preset rows');
  assert.equal(empty.letterSpace, -1, 'MSGBK.MOJI_SPACE preset letter space');
  assert.equal(empty.lineSpace, 10, 'MSGBK.MOJI_SPACE preset line space');
  assert.equal(empty.filterFile, undefined, 'MSGBK.FILTER_FILE absent -> undefined');
  assert.equal(empty.scrollHeight, 540);
  assert.equal(empty.scrollWidth, 490);

  const custom = siglusHistoryLayout(
    cfg({
      'MSGBK.DISP_MARGIN': '1,2,3,4',
      'MSGBK.MOJI_CNT': '10,5',
      'MSGBK.MOJI_SPACE': '0,7',
      'MSGBK.FILTER_FILE': '"filt"',
    }),
    none,
  );
  assert.deepEqual(custom.dispMargin, [1, 2, 3, 4]);
  assert.deepEqual([custom.columns, custom.rows], [10, 5]);
  assert.deepEqual([custom.letterSpace, custom.lineSpace], [0, 7]);
  assert.equal(custom.filterFile, 'filt');
  assert.equal(
    custom.scrollHeight,
    574,
    'window height 580 - top 2 - bottom 4 (left,top,right,bottom)',
  );
  assert.equal(custom.scrollWidth, 270, 'textLeft 30 + 10 * (24 + 0) capped by margin width');

  assert.deepEqual(
    siglusHistoryLayout(cfg({'MSGBK.DISP_MARGIN': '1,2'}), none).dispMargin,
    [20, 20, 20, 20],
    'partial DISP_MARGIN -> all presets (all-or-nothing %d list)',
  );
});

test('gameexe COLOR_TABLE.NNN lookup order and COLOR_TABLE.CNT boundary', () => {
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    config: new Map([
      ['COLOR_TABLE.CNT', '0'],
      ['COLOR_TABLE.007', '10, 20, 30'],
      ['COLOR_TABLE.8', '1,2,3'],
      ['COLOR_TABLE.009', 'bad'],
    ]),
  });
  assert.equal(display.tableColor(7), 'rgb(10,20,30)', 'zero-padded COLOR_TABLE.NNN key first');
  assert.equal(display.tableColor(8), 'rgb(1,2,3)', 'unpadded fallback key');
  assert.equal(display.tableColor(9), undefined, 'malformed entry -> undefined');
  assert.equal(display.tableColor(10), undefined, 'absent entry -> undefined');
  assert.equal(display.tableColor(-1), undefined, 'negative index rejected before lookup');
});

test('gameexe SELBTN.CNT boundary and CONFIG.FONT.TYPE no-consumer pin', () => {
  const cfg = (o) => new Map(Object.entries(o));
  const template = readSelbtnTemplate(
    cfg({'SELBTN.CNT': '0', 'SELBTN.002.BASE_FILE': '"b"', 'SELBTN.002.MAX_Y_CNT': '3'}),
    2,
  );
  assert.equal(template.baseFile, 'b', 'SELBTN.CNT=0 bounds no template index');
  assert.equal(template.maxYCount, 3);
  const empty = readSelbtnTemplate(cfg({}), 0);
  assert.deepEqual(
    [empty.baseFile, empty.fontSize, empty.lineWidth, empty.openAnime],
    ['', 25, 100, [1, 500]],
  );
  assert.deepEqual(
    siglusInitDefaults(cfg({'CONFIG.FONT.TYPE': '1'})),
    siglusInitDefaults(cfg({})),
    'CONFIG.FONT.TYPE has no TS consumer: defaults identical with or without it',
  );
});

test('gameexe CONFIG.GLOBAL_EXTRA_SWITCH.NNN.ONOFF via syscom member 17', async () => {
  const state = {
    game: {
      config: new Map([
        ['CONFIG.GLOBAL_EXTRA_SWITCH.002.ONOFF', '01'],
        ['CONFIG.GLOBAL_EXTRA_SWITCH.003.ONOFF', '4294967296'],
      ]),
      pack: {sceneNames: [], commandNames: []},
      saveKey: 'gep-extra-switch',
    },
    options: new Map(),
    globalExtraSwitches: new Map(),
    localExtraModeExist: new Map(),
    localExtraModeEnable: new Map(),
  };
  const get = (slot) => siglusSyscomCommand(state, 17, {path: [63, 17], args: [slot], named: []});
  assert.equal(await get(2), 1, 'ONOFF setne(%d): "01" is on (loader 0x69b3c5)');
  assert.equal(await get(3), 0, 'ONOFF %d wraps to 0 before setne');
  assert.equal(await get(0), 0, 'absent slot preset off');
  assert.equal(await get(4), 0, 'slot >= fixed vector size 4 -> 0');
  assert.equal(await get(-1), 0, 'negative slot signed gate -> 0');
});

// --- Gameexe: SHAKE -----------------------------------------------------------

test('gameexe SHAKE.NNN dispatch: CNT gate, step grammar, ASCII-%d whitespace', async () => {
  const makeState = (config) => {
    const calls = [];
    return {
      calls,
      state: {
        usesLegacyIncludes: false,
        stagePath: (p) => p,
        game: {config},
        skipping: false,
        quakeStopped: false,
        display: {
          startShakeSteps: (container, steps) => {
            calls.push([container, steps]);
            return 0;
          },
        },
        delay: async () => {},
      },
    };
  };
  const run = (state, idx) =>
    siglusDispatchCommand(state, {path: [70, 9], args: [idx], named: [], scene: 't', line: 0});

  const gated = makeState(
    new Map([
      ['SHAKE.CNT', '2'],
      ['SHAKE.000', '(5,0,50) ( -3 , 2 , 10 )'],
      ['SHAKE.001', '(1,1,10)'],
      ['SHAKE.020', '(9,9,9)'],
    ]),
  );
  assert.equal(await run(gated.state, 0), 0);
  assert.deepEqual(
    gated.calls,
    [
      [
        -1,
        [
          [5, 0, 50],
          [-3, 2, 10],
        ],
      ],
    ],
    'SHAKE.000 steps parsed',
  );
  assert.equal(await run(gated.state, 2), 0);
  assert.equal(gated.calls.length, 1, 'idx >= CNT=2 is a silent no-op (0x54da10 jle)');
  assert.equal(await run(gated.state, -1), 0);
  assert.equal(gated.calls.length, 1, 'negative idx exits (signed js at 0x54da05)');

  const nbsp = makeState(
    new Map([
      ['SHAKE.CNT', '\u00a01'],
      ['SHAKE.001', '(6,0,60)'],
      ['SHAKE.015', '(7,0,70)'],
      ['SHAKE.020', '(8,0,80)'],
    ]),
  );
  assert.equal(await run(nbsp.state, 15), 0);
  assert.deepEqual(
    nbsp.calls,
    [[-1, [[7, 0, 70]]]],
    'NBSP before CNT digits: %d leaf rejects it, preset 16 retained so idx 15 plays',
  );
  assert.equal(await run(nbsp.state, 20), 0);
  assert.equal(nbsp.calls.length, 1, 'preset CNT=16 rejects idx 20');
});

// --- Gameexe: CHRKOE ----------------------------------------------------------

const mockAudioInstalled = new WeakSet();
function mockAudio(t, config) {
  const document = new EventTarget();
  document.defaultView = Object.assign(new EventTarget(), {
    localStorage: {getItem: () => null, setItem: () => {}},
  });
  let context;
  class Context extends EventTarget {
    currentTime = 10;
    destination = {};
    sampleRate = 48000;
    state = 'running';
    constructor() {
      super();
      context = this;
    }
    createBuffer(channels, length, sampleRate) {
      const data = Array.from({length: channels}, () => new Float32Array(length));
      return {
        duration: length / sampleRate,
        length,
        numberOfChannels: channels,
        sampleRate,
        getChannelData: (i) => data[i],
      };
    }
    async decodeAudioData() {
      return this.createBuffer(1, 1, 48000);
    }
    createBufferSource() {
      return {connect: (d) => d, disconnect() {}, start() {}, stop() {}};
    }
    createGain() {
      return {
        connect: (d) => d,
        gain: {setValueAtTime() {}, linearRampToValueAtTime() {}, value: 1},
      };
    }
    async close() {}
  }
  if (!mockAudioInstalled.has(t)) {
    mockAudioInstalled.add(t);
    for (const [name, value] of Object.entries({
      AudioContext: Context,
      document,
      location: {search: ''},
    })) {
      const previous = Object.getOwnPropertyDescriptor(globalThis, name);
      Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
      t.after(() => {
        if (previous) Object.defineProperty(globalThis, name, previous);
        else delete globalThis[name];
      });
    }
  }
  const audio = new SiglusAudio(
    new Map(),
    new Map(config),
    {ownerDocument: document, dataset: {}},
    '',
  );
  t.after(() => audio.dispose());
  return audio;
}

test('gameexe CHRKOE.NNN defaults, level clamp, and CHRKOE.CNT retain-64 validation', (t) => {
  const audio = mockAudio(t, [
    ['CHRKOE.CNT', '2'],
    ['CHRKOE.000', '"Zero",1,"f",-1,300,(1)'],
    ['CHRKOE.001', '"Spica",1,"f",0,128,(10,20)'],
    ['CHRKOE.005', '"Five",1,"f",1,99,(5)'],
  ]);
  assert.equal(audio.characterLevel(0), 255, 'CHRKOE.NNN level clamps to [0,255]');
  assert.equal(audio.characterEnabled(0), true, 'enabled setne: -1 is on');
  assert.equal(audio.characterLevel(1), 128);
  assert.equal(audio.characterEnabled(1), false, 'enabled 0 is off');
  assert.equal(audio.characterLevel(5), 0, 'group >= CHRKOE.CNT=2 is gated out');
  assert.equal(audio.characterEnabled(5), false);

  const retained = mockAudio(t, [
    ['CHRKOE.CNT', '999'],
    ['CHRKOE.040', '"Wide",1,"f",1,44,(3)'],
    ['CHRKOE.070', '"Out",1,"f",1,55,(7)'],
  ]);
  assert.equal(
    retained.characterLevel(40),
    44,
    'CHRKOE.CNT=999 retains preset 64, group 40 parses',
  );
  assert.equal(retained.characterLevel(70), 0, 'group 70 >= retained 64 gated out');
});

// --- Gameexe: WAKU BTN ---------------------------------------------------------

function fakeEl(tag = 'div') {
  return {
    tagName: tag.toUpperCase(),
    style: {},
    dataset: {},
    attrs: {},
    children: [],
    listeners: {},
    hidden: false,
    isConnected: true,
    parent: null,
    textContent: '',
    append(...children) {
      for (const child of children) {
        this.children.push(child);
        if (child && typeof child === 'object') child.parent = this;
      }
    },
    replaceChildren(...children) {
      this.children = [...children];
    },
    setAttribute(key, value) {
      this.attrs[key] = value;
    },
    getAttribute(key) {
      return this.attrs[key];
    },
    addEventListener(type, handler) {
      this.listeners[type] = handler;
    },
    focus() {
      this.focused = true;
    },
    closest() {
      return null;
    },
    animate() {
      return {finished: Promise.resolve(), cancel() {}};
    },
  };
}

function fakeCanvasEl() {
  const el = fakeEl('canvas');
  el.width = 400;
  el.height = 400;
  el.getContext = () => ({
    clearRect() {},
    drawImage() {},
    measureText() {
      return {width: 40, alphabeticBaseline: 0};
    },
  });
  return el;
}

test('gameexe WAKU.NNN.BTN.NNN.CALL/ACTION/SE: decorative rule, %d template and sound', async (t) => {
  const document = {
    createElement(tag) {
      return tag === 'canvas' ? fakeCanvasEl() : fakeEl(tag);
    },
    createTextNode(text) {
      return {data: text, nodeType: 3, parent: null};
    },
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    value: document,
    configurable: true,
    writable: true,
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });

  const state = {
    config: new Map([
      ['WAKU.000.BTN.000.TYPE', '"none"'],
      ['WAKU.000.BTN.000.FILE', '"frame00"'],
      ['WAKU.000.BTN.000.POS', '0,10,20'],
      ['WAKU.000.BTN.001.TYPE', '"save"'],
      ['WAKU.000.BTN.001.FILE', '"frame01"'],
      ['WAKU.000.BTN.001.POS', '1,30,40'],
      ['WAKU.000.BTN.001.SE', '7abc'],
      ['WAKU.000.BTN.001.ACTION', '1abc'],
      ['WAKU.000.BTN.002.TYPE', '"none"'],
      ['WAKU.000.BTN.002.CALL', '"__sys_menu", "$sys_returnmenu_btn"'],
      ['WAKU.000.BTN.002.FILE', '"frame02"'],
      ['WAKU.000.BTN.002.POS', '2,50,60'],
      ['BUTTON.ACTION.001.NORMAL', '0,0,0,255,0,0'],
      ['BUTTON.ACTION.001.HIT', '1,0,0,255,64,0'],
    ]),
    files: new Map([
      ['g00/frame00.g00', {size: 1}],
      ['g00/frame01.g00', {size: 1}],
      ['g00/frame02.g00', {size: 1}],
    ]),
    signal: new AbortController().signal,
    width: 800,
    height: 600,
    message: fakeEl(),
    text: fakeEl(),
    speaker: fakeEl(),
    nativeText: fakeCanvasEl(),
    stage: fakeEl(),
    root: fakeEl(),
    windowIndex: 0,
    defaultTextSize: 38,
    messageTextSize: 38,
    textMetrics: {
      x: 10,
      y: 20,
      width: 400,
      rows: 2,
      spacing: 0,
      lineSpace: 4,
      rubySize: 13,
      rubySpace: 2,
    },
    speakerMetrics: {x: 0, y: 0, align: 0, spacing: 0, size: 20},
    currentText: [],
    ruby: '',
    messageTextColors: new Map(),
    frameActionsByWaku: new Map(),
    messageButtonStates: new Map(),
    activateFrameAction: () => {},
    onButtonSound: () => {},
    enterButtonHover: () => {},
    leaveButtonHover: () => {},
    resource: async () => ({count: 2}),
    graphic: async (name, cut) => ({
      width: 10 + cut,
      height: 20,
      x: 1,
      y: 2,
      centerX: 5,
      centerY: 6,
      image: {},
      name,
      cut,
    }),
    node: () => fakeCanvasEl(),
  };
  await siglusPrepareFrameActions(state, 0);
  const entries = state.frameActionsByWaku.get(0);
  assert.deepEqual(
    entries.map((e) => e.action.id),
    [0, 1, 2],
  );
  assert.equal(entries[0].decorative, true, 'type "none" without CALL is decorative');
  assert.equal(entries[0].button, undefined);
  assert.equal(
    entries[1].actionStates.hit.bright,
    64,
    'WAKU.NNN.BTN.NNN.ACTION "1abc" parses %d prefix -> template 1 hit bright 64',
  );
  assert.equal(entries[1].action.sound, 7, 'BTN SE "7abc" parses %d prefix -> 7');
  assert.equal(entries[2].decorative, false, 'type "none" WITH a CALL stays interactive');
  assert.equal(entries[2].action.call, 'WAKU.000.BTN.002.CALL');
  assert.equal(entries[2].button.attrs['aria-label'], 'Return to title');
});

// --- Gameexe: MSGBK_ITEM -------------------------------------------------------

class FakeHistoryEl {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.style = {};
    this.dataset = {};
    this.attrs = {};
    this.children = [];
    this.listeners = new Map();
    this.removed = false;
    this.textContent = '';
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.clientHeight = 0;
  }
  append(...nodes) {
    for (const node of nodes) this.children.push(node);
  }
  remove() {
    this.removed = true;
  }
  replaceChildren(...nodes) {
    this.children = [...nodes];
  }
  setAttribute(key, value) {
    this.attrs[key] = value;
  }
  getAttribute(key) {
    return this.attrs[key];
  }
  addEventListener(name, fn) {
    this.listeners.set(name, fn);
  }
  removeEventListener(name) {
    this.listeners.delete(name);
  }
  getContext() {
    return {clearRect() {}, drawImage() {}};
  }
  querySelectorAll() {
    return [];
  }
  scrollIntoView() {}
  scrollBy() {}
  focus() {}
}

function collectButtons(el, out = []) {
  for (const child of el.children ?? []) {
    if (child.tagName === 'BUTTON') out.push(child);
    collectButtons(child, out);
  }
  return out;
}

test('gameexe MSGBK_ITEM.*_BTN.FILE/POS/ACTION/SE gates and hover sound', async (t) => {
  const previousDocument = globalThis.document;
  globalThis.document = {createElement: (tag) => new FakeHistoryEl(tag)};
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });
  const appended = [];
  const sounds = [];
  const drawn = [];
  const btnConfig = (kind, file, se) => [
    [`MSGBK_ITEM.${kind}.FILE`, `"${file}"`],
    [`MSGBK_ITEM.${kind}.POS`, '3,4'],
    [`MSGBK_ITEM.${kind}.SE`, String(se)],
  ];
  const state = {
    config: new Map([
      ['MSGBK.BACK_FILE', '"bg_hist"'],
      ...btnConfig('CLOSE_BTN', 'closebtn', 7),
      ...btnConfig('KOE_BTN', 'koebtn', 8),
      ...btnConfig('MSG_UP_BTN', 'upbtn', 9),
      ...btnConfig('MSG_DOWN_BTN', 'downbtn', 10),
      ['MSGBK_ITEM.CLOSE_BTN.ACTION', '1'],
      ['BUTTON.ACTION.001.NORMAL', '0,0,0,255,0,0'],
      ['BUTTON.ACTION.001.HIT', '3,0,0,255,0,0'],
    ]),
    files: new Map([
      ['g00/bg_hist.g00', {}],
      ['g00/closebtn.g00', {}],
      ['g00/koebtn.g00', {}],
      ['g00/upbtn.g00', {}],
      ['g00/downbtn.g00', {}],
    ]),
    width: 1920,
    height: 1080,
    signal: new AbortController().signal,
    stage: {ownerDocument: {getSelection: () => ({isCollapsed: true})}},
    systemLayer: {append: (el) => appended.push(el)},
    message: {style: {fontFamily: 'sans-serif'}},
    setSystemInput: () => {},
    preserveStageFocus: (fn) => fn(),
    tableColor: () => undefined,
    onButtonSound: (se, kind) => sounds.push([se, kind]),
    node: () => {
      const el = new FakeHistoryEl('canvas');
      el.width = 400;
      el.height = 400;
      el.getContext = () => ({
        clearRect() {},
        drawImage: (image) => drawn.push(image?.cut),
      });
      return el;
    },
    graphic: async (name, cut = 0) => ({
      image: {name, cut},
      width: 10,
      height: 10,
      x: 0,
      y: 0,
      centerX: 0,
      centerY: 0,
    }),
    resource: async () => ({count: 8}),
  };
  // Every schema expanded by the kind loop below (loadButtonSpec kind+''):
  // MSGBK_ITEM.CLOSE_BTN.FILE MSGBK_ITEM.CLOSE_BTN.POS MSGBK_ITEM.CLOSE_BTN.SE
  // MSGBK_ITEM.KOE_BTN.FILE MSGBK_ITEM.KOE_BTN.POS MSGBK_ITEM.KOE_BTN.SE
  // MSGBK_ITEM.MSG_UP_BTN.FILE MSGBK_ITEM.MSG_UP_BTN.POS MSGBK_ITEM.MSG_UP_BTN.SE
  // MSGBK_ITEM.MSG_DOWN_BTN.FILE MSGBK_ITEM.MSG_DOWN_BTN.POS MSGBK_ITEM.MSG_DOWN_BTN.SE
  // Pin every concrete key the kind loop expands (schema names in messages).
  for (const [kind, file, se] of [
    ['CLOSE_BTN', 'closebtn', '7'],
    ['KOE_BTN', 'koebtn', '8'],
    ['MSG_UP_BTN', 'upbtn', '9'],
    ['MSG_DOWN_BTN', 'downbtn', '10'],
  ]) {
    assert.equal(
      state.config.get(`MSGBK_ITEM.${kind}.FILE`),
      `"${file}"`,
      `gameexe:MSGBK_ITEM.${kind}.FILE`,
    );
    assert.equal(
      state.config.get(`MSGBK_ITEM.${kind}.POS`),
      '3,4',
      `gameexe:MSGBK_ITEM.${kind}.POS`,
    );
    assert.equal(state.config.get(`MSGBK_ITEM.${kind}.SE`), se, `gameexe:MSGBK_ITEM.${kind}.SE`);
    assert.equal(
      state.config.get(`MSGBK_ITEM.${kind}.ACTION`) !== undefined || kind !== 'CLOSE_BTN',
      true,
      `gameexe:MSGBK_ITEM.${kind}.ACTION`,
    );
  }
  const promise = siglusShowHistory(
    state,
    [{name: 'N', text: [{text: 'hi'}], voices: [{name: 'v'}]}],
    () => {},
    () => false,
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
  const overlay = appended[0];
  assert.ok(overlay, 'history overlay appended');
  const buttons = collectButtons(overlay);
  const byLabel = new Map(buttons.map((b) => [b.attrs['aria-label'], b]));
  assert.ok(byLabel.has('Close message history'), 'MSGBK_ITEM.CLOSE_BTN.* builds the close button');
  assert.ok(byLabel.has('Replay history voice'), 'MSGBK_ITEM.KOE_BTN.* builds the replay button');
  assert.ok(byLabel.has('Scroll history up'), 'MSGBK_ITEM.MSG_UP_BTN.* builds the up button');
  assert.ok(byLabel.has('Scroll history down'), 'MSGBK_ITEM.MSG_DOWN_BTN.* builds the down button');

  const close = byLabel.get('Close message history');
  close.listeners.get('pointerenter')();
  assert.deepEqual(sounds, [[7, 'hit']], 'CLOSE_BTN.SE hover sound');
  assert.ok(drawn.includes(3), 'CLOSE_BTN.ACTION=1 hit template paints cutOffset 3');
  byLabel.get('Scroll history up').listeners.get('pointerenter')();
  assert.deepEqual(sounds.at(-1), [9, 'hit'], 'MSG_UP_BTN.SE hover sound');

  overlay.onkeydown({key: 'Escape', stopPropagation() {}});
  assert.equal(await promise, undefined);
  assert.equal(overlay.removed, true);
});

// --- Properties: object members ------------------------------------------------

function objectState() {
  const backChild = {...emptyDrawObject(), layer: 8, x: 1, y: 2};
  const back = {
    ...emptyDrawObject(),
    x: 1,
    y: 2,
    pattern: 3,
    layer: 4,
    children: new Map([[0, backChild]]),
  };
  const frontChild = {
    ...emptyDrawObject(),
    pattern: 9,
    x: 1,
    y: 2,
    layer: 6,
    positionOffsets: {y: [10, 20, 30]},
  };
  const frontParent = {...emptyDrawObject(), children: new Map([[0, frontChild]])};
  const excallChild = {
    ...emptyDrawObject(),
    layer: 11,
    x: 12,
    y: 13,
    positionOffsets: {y: [5]},
  };
  const excallParent = {...emptyDrawObject(), children: new Map([[1, excallChild]])};
  const dirty = [];
  const state = {
    game: {config: new Map(), saveKey: 'gep-test', pack: {propertyNames: []}},
    display: {
      setObjectMaskOffset: () => 0,
      getObjectMaskOffset: () => 0,
      setMessageButtonProperty: (mwnd, btn, member, value) => {
        dirty.push(['mbp', mwnd, btn, member, value]);
        return value === undefined ? 42 : value;
      },
      offsetMessageButton: () => {},
    },
    objects: [new Map([[5, frontParent]]), new Map([[5, back]])],
    messageObjects: new Map(),
    messageFaces: new Map(),
    messageButtonOffsets: new Map(),
    excallFlags: new Map(),
    namaeValues: new Map(),
    cgFlags: new Map(),
    system: new Map(),
    galleryFlags: new Map(),
    groupProps: new Map(),
    castAnchors: new Map(),
    stageProperties: new Map(),
    unhandledProperties: new Map(),
    systemObjects: new Map([[5, excallParent]]),
    excallAllocated: true,
    usesLegacyIncludes: false,
    markObjectsDirty: (path, moved) => dirty.push(['dirty', path.join('.'), moved ? 'moved' : '-']),
  };
  return {state, back, backChild, frontChild, excallChild, dirty};
}

test('prop:37.2.-1.*.4 back y raw store; prop:49.-1.*.2.-1.*.2 stage-alias layer', () => {
  const {state, back} = objectState();
  assert.equal(siglusProperty(state, [37, 2, -1, 5, 4]), 2, 'back y default from seed');
  assert.equal(
    siglusProperty(state, [37, 2, -1, 5, 4], -7),
    -7,
    'y stored raw at +0x3dc, no clamp',
  );
  assert.equal(back.y, -7);
  assert.equal(siglusProperty(state, [37, 2, -1, 5, 4], 3.9), 3, 'float truncates toward zero');
  assert.equal(back.y, 3);

  assert.deepEqual(siglusStagePath([49, -1, 0, 2, -1, 5, 2]), [37, 2, -1, 5, 2]);
  assert.deepEqual(siglusStagePath([49, -1, 1, 2, -1, 5, 2]), [38, 2, -1, 5, 2]);
  assert.equal(
    siglusProperty(state, siglusStagePath([49, -1, 0, 2, -1, 5, 2])),
    4,
    'alias layer get',
  );
  assert.equal(siglusProperty(state, siglusStagePath([49, -1, 0, 2, -1, 5, 2]), 15), 15);
  assert.equal(back.layer, 15);
});

test('prop child layer (38/37/65 .93.-1.*.2) independent pages and missing-parent echo', () => {
  const {state, backChild, frontChild, excallChild} = objectState();
  assert.equal(siglusProperty(state, [38, 2, -1, 5, 93, -1, 0, 2]), 6, 'front child layer');
  assert.equal(
    siglusProperty(state, [38, 2, -1, 5, 93, -1, 0, 2], -2),
    -2,
    'layer raw, negatives kept',
  );
  assert.equal(frontChild.layer, -2);
  assert.equal(siglusProperty(state, [37, 2, -1, 5, 93, -1, 0, 2]), 8, 'back child layer seeded');
  assert.equal(siglusProperty(state, [37, 2, -1, 5, 93, -1, 0, 2], 21), 21);
  assert.equal(backChild.layer, 21);
  assert.equal(
    siglusProperty(state, [65, 1, 2, -1, 5, 93, -1, 1, 2]),
    11,
    'excall child layer via systemObjects page',
  );
  assert.equal(siglusProperty(state, [65, 1, 2, -1, 5, 93, -1, 1, 2], 31), 31);
  assert.equal(excallChild.layer, 31);

  // Missing parent object: set echoes the raw value and stores nothing.
  assert.equal(siglusProperty(state, [38, 2, -1, 99, 93, -1, 0, 2], 4), 4);
  assert.equal(siglusProperty(state, [38, 2, -1, 99, 93, -1, 0, 2]), 0, 'missing parent get -> 0');
  assert.equal(state.objects[0].has(99), false, 'missing parent never materializes');
});

test('prop:38.2.-1.*.93.-1.*.63.-1.* and excall twin: y-offset list bounds', () => {
  const {state, frontChild, excallChild} = objectState();
  assert.equal(siglusProperty(state, [38, 2, -1, 5, 93, -1, 0, 63, -1, 1]), 20);
  assert.equal(siglusProperty(state, [38, 2, -1, 5, 93, -1, 0, 63, -1, 1], 77), 77);
  assert.deepEqual(frontChild.positionOffsets.y, [10, 77, 30]);
  assert.equal(siglusProperty(state, [38, 2, -1, 5, 93, -1, 0, 63, -1, 9]), 0, 'OOB get -> 0');
  assert.equal(
    siglusProperty(state, [38, 2, -1, 5, 93, -1, 0, 63, -1, 9], 5),
    0,
    'OOB set stores nothing',
  );
  assert.deepEqual(frontChild.positionOffsets.y, [10, 77, 30]);
  assert.equal(siglusProperty(state, [65, 1, 2, -1, 5, 93, -1, 1, 63, -1, 0]), 5);
  assert.equal(siglusProperty(state, [65, 1, 2, -1, 5, 93, -1, 1, 63, -1, 0], 33), 33);
  assert.deepEqual(excallChild.positionOffsets.y, [33]);
});

test('prop:65.-1.*.1.2.-1.*.56 excall wipe_copy setne; prop:38.3.-1.*.32.-1.*.1/.4 mwnd button fields', () => {
  const {state, dirty} = objectState();
  assert.deepEqual(siglusStagePath([65, -1, 1, 1, 2, -1, 5, 56]), [65, 1, 2, -1, 5, 56]);
  assert.equal(siglusProperty(state, [65, 1, 2, -1, 5, 56]), 0, 'wipe_copy default off');
  assert.equal(siglusProperty(state, [65, 1, 2, -1, 5, 56], 2), 1, 'setne: any nonzero -> 1');
  assert.equal(siglusProperty(state, [65, 1, 2, -1, 5, 56]), 1);
  assert.equal(siglusProperty(state, [65, 1, 2, -1, 5, 56], 0), 0, 'zero -> 0');
  assert.equal(
    dirty.filter((d) => d[0] === 'dirty').length,
    0,
    'wipe_copy toggle does not mark objects dirty (native has no invalidation here)',
  );

  assert.equal(
    siglusProperty(state, [38, 3, -1, 2, 32, -1, 7, 1]),
    42,
    'mwnd32 member 1 get passthrough',
  );
  assert.equal(
    siglusProperty(state, [38, 3, -1, 2, 32, -1, 7, 4], 99),
    99,
    'mwnd32 member 4 set passthrough',
  );
  assert.deepEqual(
    dirty.filter((d) => d[0] === 'mbp'),
    [
      ['mbp', 2, 7, 1, undefined],
      ['mbp', 2, 7, 4, 99],
    ],
  );
});

// --- Properties: VM declared locals + roots 28/35 ------------------------------

function makeDirectVm() {
  const scene = {
    name: 't',
    code: new Uint8Array(4),
    strings: [],
    labels: [],
    entries: [0],
    properties: [],
    commands: [],
    commandNames: [],
  };
  const pack = {
    sceneNames: ['t'],
    properties: [],
    propertyNames: [],
    commands: [],
    commandNames: [],
    commandScenes: [],
    scene: () => scene,
  };
  const vm = new SiglusVm(
    pack,
    {property: () => undefined, command: async () => 0, message: () => {}, trace: () => {}},
    new AbortController().signal,
    undefined,
    {flag: 4, globalFlag: 7, callFlag: 50},
  );
  // Sequential declarations (native vector order): slot1 intlist(2),
  // slot2 strlist(2), slot3 intlist(3), slot4 intlist(1), slot5 intlist(4),
  // slot7 intlist(2), slot8 intlist(2); scalars elsewhere.
  const declarations = new Map([
    [0, 10],
    [1, 11],
    [2, 21],
    [3, 11],
    [4, 11],
    [5, 11],
    [6, 10],
    [7, 11],
    [8, 11],
    [9, 10],
    [10, 20],
    [11, 10],
    [12, 10],
    [13, 10],
    [14, 20],
    [15, 10],
    [16, 10],
    [17, 20],
    [18, 10],
    [19, 10],
  ]);
  const frame = {
    scene: {name: 't', properties: []},
    pc: 0,
    line: 0,
    stack: [],
    points: [],
    locals: new Map(),
    declarations,
    localListSizes: new Map([
      [1, 2],
      [2, 2],
      [3, 3],
      [4, 1],
      [5, 4],
      [7, 2],
      [8, 2],
    ]),
    localListInitialSizes: new Map(),
    references: new Map(),
  };
  vm.frames.push(frame);
  return {vm, frame};
}

test('prop:83.2097152001.-1.* prop:83.2097152002.-1.* prop:83.2097152003.-1.* prop:83.2097152004.-1.* prop:83.2097152005.-1.* prop:83.2097152007.-1.* prop:83.2097152008.-1.* declared-local elements honor per-slot sizes', () => {
  const {vm, frame} = makeDirectVm();
  const CALL = 125 << 24;
  const get = (p) => vm.property(frame, p);
  const set = (p, v) => vm.property(frame, p, v);

  // Slot 1 intlist size 2.
  assert.equal(get([83, CALL | 1, -1, 1]), 0, 'unset intlist element -> 0');
  set([83, CALL | 1, -1, 1], 44);
  assert.equal(get([83, CALL | 1, -1, 1]), 44);
  set([83, CALL | 1, -1, 2], 45);
  assert.equal(get([83, CALL | 1, -1, 1]), 44, 'OOB store at size 2 dropped');
  assert.equal(get([83, CALL | 1, -1, 2]), 0, 'OOB get -> 0');
  // Slot 2 strlist size 2.
  assert.equal(get([83, CALL | 2, -1, 0]), '', 'unset strlist element -> empty');
  set([83, CALL | 2, -1, 0], 's');
  assert.equal(get([83, CALL | 2, -1, 0]), 's');
  set([83, CALL | 2, -1, 5], 't');
  assert.equal(get([83, CALL | 2, -1, 0]), 's', 'strlist OOB store dropped');
  assert.equal(get([83, CALL | 2, -1, 5]), '', 'strlist OOB get -> empty');
  // Slot 3 intlist size 3, slot 4 size 1, slot 5 size 4: distinct bounds.
  set([83, CALL | 3, -1, 2], 303);
  assert.equal(get([83, CALL | 3, -1, 2]), 303, 'slot 3 element 2 in bounds');
  set([83, CALL | 4, -1, 1], 404);
  assert.equal(get([83, CALL | 4, -1, 1]), 0, 'slot 4 size 1 rejects element 1');
  set([83, CALL | 5, -1, 3], 505);
  assert.equal(get([83, CALL | 5, -1, 3]), 505, 'slot 5 element 3 in bounds');
  set([83, CALL | 5, -1, 4], 606);
  assert.equal(get([83, CALL | 5, -1, 4]), 0, 'slot 5 size 4 rejects element 4');
  // Slots 7 and 8 intlist size 2.
  set([83, CALL | 7, -1, 0], 707);
  set([83, CALL | 8, -1, 1], 808);
  assert.equal(get([83, CALL | 7, -1, 0]), 707);
  assert.equal(get([83, CALL | 8, -1, 1]), 808);
  set([83, CALL | 8, -1, -1], 999);
  assert.equal(get([83, CALL | 8, -1, 1]), 808, 'negative index store dropped (signed js bound)');
});

test('prop:83.2097152013 prop:83.2097152014 prop:83.2097152015 prop:83.2097152016 prop:83.2097152017 prop:83.2097152019 declared scalars by ordinal', () => {
  const {vm, frame} = makeDirectVm();
  const CALL = 125 << 24;
  const get = (p) => vm.property(frame, p);
  const set = (p, v) => vm.property(frame, p, v);
  assert.equal(get([83, CALL | 13]), 0, 'int scalar default 0');
  assert.equal(get([83, CALL | 14]), '', 'string scalar default empty');
  assert.equal(get([83, CALL | 17]), '', 'slot 17 string default empty');
  set([83, CALL | 13], 1313);
  set([83, CALL | 14], 'fourteen');
  set([83, CALL | 15], -1515);
  set([83, CALL | 16], 1616);
  set([83, CALL | 17], 'seventeen');
  set([83, CALL | 19], 1919);
  assert.equal(get([83, CALL | 13]), 1313);
  assert.equal(get([83, CALL | 14]), 'fourteen');
  assert.equal(get([83, CALL | 15]), -1515);
  assert.equal(get([83, CALL | 16]), 1616);
  assert.equal(get([83, CALL | 17]), 'seventeen');
  assert.equal(get([83, CALL | 19]), 1919);
  assert.equal(get([83, CALL | 18]), 0, 'undeclared-value filler slot stays independent');
});

test('prop:28.-1.* and prop:35.-1.* VM banks honor FLAG.CNT/GLOBAL_FLAG.CNT bounds', () => {
  const {vm, frame} = makeDirectVm();
  const get = (p) => vm.property(frame, p);
  const set = (p, v) => vm.property(frame, p, v);
  assert.equal(vm.intListSize([28]), 4, 'root 28 size = FLAG.CNT (custom 4)');
  assert.equal(get([28, -1, 3]), 0);
  set([28, -1, 3], 9);
  assert.equal(get([28, -1, 3]), 9);
  assert.equal(set([28, -1, 4], 5), 0, 'OOB int set returns 0 and stores nothing');
  assert.equal(get([28, -1, 4]), 0, 'index == FLAG.CNT is out of bounds');
  assert.equal(get([28, -1, 3]), 9);

  assert.equal(get([35, -1, 6]), '', 'string bank unset -> empty');
  set([35, -1, 6], 'x');
  assert.equal(get([35, -1, 6]), 'x', 'last in-bounds GLOBAL_FLAG element');
  assert.equal(set([35, -1, 7], 'y'), 0, 'OOB string set returns 0');
  assert.equal(get([35, -1, 7]), '', 'index == GLOBAL_FLAG.CNT -> empty');
  assert.equal(get([35, -1, 6]), 'x');
});
