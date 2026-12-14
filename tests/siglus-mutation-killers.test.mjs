import assert from 'node:assert/strict';
import test from 'node:test';
import {ScheduledPcmRange} from '../dist/audio/scheduled-pcm-range.js';
import {
  effectiveMouseCursor,
  keyboardShortcut,
  mouseCursorHidden,
} from '../dist/engines/siglus/cursor-shortcuts.js';
import {siglusApplyObjectClip} from '../dist/engines/siglus/display-object-render.js';
import {
  siglusQuakeDecayFactor,
  siglusZoomQuakePermille,
} from '../dist/engines/siglus/display-quake.js';
import {siglusAsin, siglusTostrPad, siglusTruncateInt32} from '../dist/engines/siglus/math.js';
import {parseSiglusNamaeToken} from '../dist/engines/siglus/namae-cgtable.js';
import {
  siglusNewestSlot,
  siglusSaveHistorySlice,
  siglusSaveSlotAddress,
} from '../dist/engines/siglus/save-slots.js';
import {clampSiglusEffectValue} from '../dist/engines/siglus/screen-effects.js';
import {parseSelbtnArgs, selbtnPresentation} from '../dist/engines/siglus/selbtn.js';
import {
  configIntPrefix,
  formatNumberedStem,
  resolveSiglusKoeModeDefault,
  siglusInitDefaults,
  siglusResizeCount,
} from '../dist/engines/siglus/syscom-state.js';
import {eventEasing, timetable} from '../dist/engines/siglus/timing.js';
import {
  evalSiglusCounterValue,
  freshSiglusWorld,
  isInSiglusWipeRange,
} from '../dist/engines/siglus/world-state.js';
import {parseCgTable} from '../dist/formats/siglus/cgtable.js';
import {SiglusDbs} from '../dist/formats/siglus/dbs.js';
import {readSiglusToneCurves} from '../dist/formats/siglus/tonecurve.js';

// Slice 25 mutation killers: targeted assertions for the semantic mutants in
// tools/siglus-mutate.mjs (slice-25 batch), each citing the native VA whose
// behavior the mutant reverses (verified with objdump -d on the pinned
// anemoi SiglusEngine.exe 1.1.141.3 in slices 01-24).

test('killers: configIntPrefix skips only ASCII whitespace (leaf 0x6be110, skip 0x6bd7c0)', () => {
  assert.equal(configIntPrefix('\u00A012', 7), 7, 'NBSP is rejected, preset retained');
  assert.equal(configIntPrefix('\t\n\v\f\r 12', 7), 12, 'ASCII whitespace set skipped');
  assert.equal(configIntPrefix('  -12x', 7), -12, 'sign and digit prefix');
});

test('killers: KOE_MODE default clamps to {0,1,2} else 0 (0x56c7fd)', () => {
  assert.equal(resolveSiglusKoeModeDefault(new Map([['CONFIG.KOE_MODE', '5']])), 0);
  assert.equal(resolveSiglusKoeModeDefault(new Map([['CONFIG.KOE_MODE', '2']])), 2);
  assert.equal(resolveSiglusKoeModeDefault(new Map([['CONFIG.KOE_MODE', '-1']])), 0);
});

test('killers: BGMFADE_VOLUME validated 0..255 retaining preset 192 (validator 0x6a2b40 at 0x69afc0)', () => {
  const over = siglusInitDefaults(new Map([['CONFIG.BGMFADE_VOLUME', '300']]));
  assert.equal(over.playbackDefaults.voiceDuckLevel, 192);
  const ok = siglusInitDefaults(new Map([['CONFIG.BGMFADE_VOLUME', '200']]));
  assert.equal(ok.playbackDefaults.voiceDuckLevel, 200);
});

test('killers: formatNumberedStem sign counts toward width (0x68d160)', () => {
  assert.equal(formatNumberedStem(-5, 4), '-005');
  assert.equal(formatNumberedStem(35, 4), '0035');
});

test('killers: siglusResizeCount accepts size == max (resize callees 0x562399/0x56297b)', () => {
  assert.equal(siglusResizeCount(3, 3, 'test'), 3);
  assert.throws(() => siglusResizeCount(4, 3, 'test'), /vector too long/);
});

test('killers: siglusTruncateInt32 saturates overflow to INT32_MIN (cvttsd2si tail)', () => {
  assert.equal(siglusTruncateInt32(1e10), -2147483648);
  assert.equal(siglusTruncateInt32(2147483648), -2147483648);
  assert.equal(siglusTruncateInt32(-2147483649), -2147483648);
  assert.equal(siglusTruncateInt32(42.9), 42);
});

test('killers: math.asin clamps ratio to [-1,1] (0x55f187)', () => {
  assert.equal(siglusAsin(3, 2), 900, 'ratio > 1 clamps to asin(1) = 90.0 degrees in tenths');
  assert.equal(siglusAsin(-3, 2), -900);
});

test('killers: siglusTostrPad INT32_MIN digit count is 0 (leaf 0x6c31f0)', () => {
  assert.equal(siglusTostrPad(-2147483648, 12, '0'), '-00000000000-2147483648');
  assert.equal(siglusTostrPad(-5, 4, '0'), '-005');
});

test('killers: eventEasing modes 1 and 2 are distinct beziers', () => {
  assert.equal(eventEasing(1), 'cubic-bezier(0.3333333333, 0, 0.6666666667, 0.3333333333)');
  assert.equal(eventEasing(2), 'cubic-bezier(0.3333333333, 0.6666666667, 0.6666666667, 1)');
  assert.equal(eventEasing(0), 'linear');
});

test('killers: timetable mode 2 uses squared remaining time (0x55f431 family)', () => {
  assert.equal(timetable(25, 0, [[0, 100, 100, 2]]), 44);
});

test('killers: quake decay factor stays 1 while infinite (skip at 0x60a79b)', () => {
  assert.equal(siglusQuakeDecayFactor(9999, 2, 3, 100, true), 1);
});

test('killers: zoom quake power clamps to 255 before peak idiv (cmovg 0x60a6e1)', () => {
  assert.equal(siglusZoomQuakePermille(100, 1, 1, 300)(50), 256000);
});

test('killers: two-letter namae id is (l1+1)*26+l2 (imul 0x1a at 0x5ce29a)', () => {
  assert.deepEqual(parseSiglusNamaeToken('＊ＢＡ'), {root: 107, id: 52});
  assert.deepEqual(parseSiglusNamaeToken('％Ａ'), {root: 106, id: 0});
});

test('killers: freshSiglusWorld member2 is -1000, member7 is 1 (reset leaf 0x617ad0)', () => {
  const world = freshSiglusWorld();
  assert.equal(world.values[2], -1000);
  assert.equal(world.values[7], 1);
});

test('killers: counter loop mode wraps via q % diff (0x5c9249..0x5c9252)', () => {
  const counter = {from: 0, range: {to: 10, duration: 100, loop: true}};
  assert.equal(evalSiglusCounterValue(counter, 150), 5);
});

test('killers: wipe range start layer is inclusive (0x616060)', () => {
  const range = {startOrder: 5, startLayer: 3, endOrder: 9, endLayer: 9};
  assert.equal(isInSiglusWipeRange(5, 3, range), true);
  assert.equal(isInSiglusWipeRange(5, 2, range), false);
});

function fakeDbs() {
  const bytes = new Uint8Array(24);
  const view = new DataView(bytes.buffer);
  // Row 0 cells both rel 0 (string pool "hi" at 16); row 1 cells rel 0.
  view.setInt32(8, 0, true);
  view.setInt32(12, 0, true);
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
  return dbs;
}

test('killers: dbs getStr rejects non-S columns (guard 0x55fcb6 in 0x5b9eb0)', () => {
  const dbs = fakeDbs();
  assert.equal(dbs.getStr(1, 5), '', 'V column is not readable as string');
  assert.equal(dbs.getStr(1, 6), 'hi');
});

test('killers: dbs hasRow coerces rowId to int32 dword (0x5983a0)', () => {
  const dbs = fakeDbs();
  assert.equal(dbs.hasRow(4294967297), true, 'rowId 1 wrapped');
  assert.equal(dbs.hasRow(4294967316), true, 'rowId 20 wrapped');
  assert.equal(dbs.hasRow(2), false);
});

test('killers: selbtn dispFlag 2 presents disabled (0x58b520 draw, 0x5882db hit-test)', () => {
  assert.equal(selbtnPresentation(1), 'enabled');
  assert.equal(selbtnPresentation(2), 'disabled');
  assert.equal(selbtnPresentation(0), 'hidden');
});

test('killers: selbtn template arg truncates to int32 dword (0x54da44 argstruct)', () => {
  const call = parseSelbtnArgs([4294967297, 'entry'], []);
  assert.equal(call.templateNo, 1);
  assert.equal(call.items[0].text, 'entry');
});

test('killers: unified quick-save addressing subtracts SAVE.CNT', () => {
  const quickSaves = new Map([[2, {title: 'q'}]]);
  const state = {
    game: {config: new Map()},
    saves: new Map(),
    quickSaves,
    endSaves: new Map(),
  };
  const [slots, slot] = siglusSaveSlotAddress(state, 12);
  assert.equal(slots, quickSaves, 'slot 12 lands in quick map (SAVE.CNT preset 10)');
  assert.equal(slot, 2);
});

test('killers: newest-slot exact tie accepts the later slot (compare leaf 0x65c760)', () => {
  const state = {game: {config: new Map()}};
  const saves = new Map([
    [0, {timestamp: 5, title: 'a'}],
    [1, {timestamp: 5, title: 'a'}],
  ]);
  assert.equal(siglusNewestSlot(state, saves), 1);
});

test('killers: save history slice keeps last MESSAGE_BACK_SAVE.CNT rows (loader 0x69cd56)', () => {
  const e1 = {name: '', text: [], voices: []};
  const e2 = {name: '', text: [], voices: []};
  const e3 = {name: '', text: [], voices: []};
  const e4 = {name: '', text: [], voices: []};
  const point = {scene: 'x'};
  const historyPoints = new Map([[e3, point]]);
  const state = {
    game: {config: new Map([['MESSAGE_BACK_SAVE.CNT', '2']])},
    backlog: [e1, e2, e3, e4],
    historyPoints,
  };
  const slice = siglusSaveHistorySlice(state);
  assert.deepEqual(slice.history, [e3, e4]);
  assert.deepEqual(slice.historyPoints, [[0, point]]);
});

test('killers: mouse cursor number == CNT falls back to arrow -1 (jle at 0x68cf39)', () => {
  const state = {mouseCursorTable: {count: 3}, mouseCursorNo: 3};
  assert.equal(effectiveMouseCursor(state), -1);
  assert.equal(effectiveMouseCursor({...state, mouseCursorNo: 2}), 2);
});

test('killers: timed cursor hide triggers at exact equality (jge at 0x68cf07)', () => {
  const state = {
    systemCallActive: false,
    historyOpen: false,
    mouseCursorHideEnabled: true,
    scriptMouseCursorHideOnoff: 1,
    scriptMouseCursorHideTime: 1000,
    scriptMouseCursorForceHidden: false,
    mouseCursorLastMoveAt: 0,
  };
  assert.equal(mouseCursorHidden(state, 1000), true);
  assert.equal(mouseCursorHidden(state, 999), false);
});

test('killers: keyboard SHORTCUT scan clamps to 256 entries (0x69a64a)', () => {
  const config = new Map([
    ['SHORTCUT.CNT', '300'],
    ['SHORTCUT.256.KEY', '65'],
    ['SHORTCUT.256.COND', '0'],
    ['SHORTCUT.256.SCENE', 'late'],
  ]);
  const state = {
    game: {config},
    shortcutDisabled: false,
    systemCallActive: false,
    historyOpen: false,
    display: {
      virtualKeyState: () => 1,
      isShortcutKeyDisabled: () => false,
    },
  };
  assert.equal(keyboardShortcut(state), undefined, 'entry 256 is beyond the loader clamp');
});

test('killers: CGTABLE2 advances 60 bytes per record and clamps codeExistCnt to 5 (0x68a008..0x68a215)', () => {
  const bytes = new Uint8Array(32 + 120);
  bytes.set(Buffer.from('CGTABLE2', 'ascii'), 0);
  const view = new DataView(bytes.buffer);
  view.setInt32(16, 2, true);
  view.setInt32(20, 0, true);
  bytes.set(Buffer.from('EV_A', 'ascii'), 32);
  view.setInt32(32 + 32, 3, true);
  [10, 20, 30, 40, 50].forEach((code, i) => view.setInt32(32 + 36 + i * 4, code, true));
  view.setInt32(32 + 56, 7, true);
  bytes.set(Buffer.from('EV_B', 'ascii'), 32 + 60);
  view.setInt32(32 + 60 + 32, 4, true);
  const parsed = parseCgTable(bytes);
  assert.deepEqual(parsed.entries[0].codes, [10, 20, 30, 40, 50]);
  assert.deepEqual(parsed.entries[1], {name: 'EV_B', flagNo: 4, codes: []});
  assert.equal(parsed.byName.get('ev_b'), 4);
});

test('killers: CGTABLE byName keeps first duplicate (insert skip at 0x68a6ca)', () => {
  const bytes = new Uint8Array(32 + 72);
  bytes.set(Buffer.from('CGTABLE', 'ascii'), 0);
  const view = new DataView(bytes.buffer);
  view.setInt32(16, 2, true);
  bytes.set(Buffer.from('BG_00', 'ascii'), 32);
  view.setInt32(32 + 32, 5, true);
  bytes.set(Buffer.from('BG_00', 'ascii'), 32 + 36);
  view.setInt32(32 + 36 + 32, 9, true);
  const parsed = parseCgTable(bytes);
  assert.equal(parsed.byName.get('bg_00'), 5);
});

test('killers: tone curve adjustment clamps to [-100,0] percent (0x5c50ab)', () => {
  const tableSize = 8 + 256 * 4;
  const recordSize = 64 + 3 * 256 + 4;
  const bytes = new Uint8Array(tableSize + recordSize);
  const view = new DataView(bytes.buffer);
  view.setInt32(4, 1, true);
  view.setUint32(8 + 255 * 4, tableSize, true);
  view.setUint32(tableSize, 1, true);
  view.setUint32(tableSize + 4, recordSize, true);
  view.setInt32(tableSize + recordSize - 4, 50, true);
  assert.equal(readSiglusToneCurves(bytes).get(255).monochrome, 0);
});

test('killers: effect wipe_copy/wipe_erase store only 0|1 (setne 0x54e2c6)', () => {
  assert.equal(clampSiglusEffectValue(31, 7), 1);
  assert.equal(clampSiglusEffectValue(32, -3), 1);
  assert.equal(clampSiglusEffectValue(31, 0), 0);
});

test('killers: static object clip inset right is width-right', () => {
  const element = {style: {}};
  siglusApplyObjectClip({}, element, {}, 'dstClip', [10, 20, 110, 90], 200, 100);
  assert.equal(element.style.clipPath, 'inset(20px 90px 10px 10px)');
});

// Slice 16 mutation killers: ScheduledPcmRange node-end finish gate. The
// range may finish from a node onended only once the schedule has ended;
// while the 5s horizon refill is still pending, an emptied node set must
// not finish the range.

function killerScheduledContext() {
  const ctx = {
    currentTime: 0,
    nodes: [],
    buffers: [],
    createBuffer(channels, count, rate) {
      const planes = Array.from({length: channels}, () => new Float32Array(count));
      const buffer = {
        numberOfChannels: channels,
        length: count,
        sampleRate: rate,
        getChannelData: (channel) => planes[channel],
      };
      ctx.buffers.push(buffer);
      return buffer;
    },
    createBufferSource() {
      const node = {
        buffer: null,
        onended: null,
        starts: [],
        stops: [],
        disconnects: 0,
        connect() {},
        disconnect() {
          this.disconnects++;
        },
        start(...args) {
          this.starts.push(args);
        },
        stop(when) {
          this.stops.push(when);
        },
      };
      ctx.nodes.push(node);
      return node;
    },
  };
  return ctx;
}

async function killerUntil(condition, message) {
  for (let i = 0; i < 200 && !condition(); i++) await new Promise((r) => setImmediate(r));
  assert.ok(condition(), message);
}

test('killers: scheduled range does not finish on node end before schedule end', async () => {
  const ctx = killerScheduledContext();
  const source = {
    channels: 1,
    rate: 10,
    frames: 45,
    async read(frame, count) {
      const pcm = new Int16Array(count);
      for (let i = 0; i < count; i++) pcm[i] = (frame + i) * 100;
      return pcm;
    },
  };
  let ended = 0;
  // startsAt 4 with currentTime 0: the first 1.5s chunk lands inside the 5s
  // horizon, the next at 5.5 stops the fill, so the schedule is NOT ended
  // and a refill is pending when the only node's onended fires.
  const range = new ScheduledPcmRange(
    ctx,
    source,
    {},
    4,
    0,
    45,
    undefined,
    () => {},
    () => assert.fail('unexpected failure'),
  );
  range.addEventListener('ended', () => ended++);
  range.start();
  try {
    await killerUntil(() => ctx.nodes.length === 1, 'first chunk scheduled');
    ctx.nodes[0].onended?.();
    assert.equal(ended, 0, 'node set emptying before schedule end must not finish the range');
  } finally {
    range.disconnect();
  }
});
