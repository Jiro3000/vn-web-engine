import assert from 'node:assert/strict';
import test from 'node:test';
import {
  expandSiglusNamae,
  loadSiglusCgTable,
  loadSiglusDatabase,
  parseSiglusNamaeToken,
  recordSiglusCgSeen,
  resolveSiglusNamae,
  siglusCgFlagCount,
  siglusDatabaseCnt,
  siglusMaskCnt,
  siglusNamaeKey,
} from '../dist/engines/siglus/namae-cgtable.js';
import {
  SiglusPlayer,
  expandSiglusNamae as playerExpandSiglusNamae,
  loadSiglusCgTable as playerLoadSiglusCgTable,
  siglusMaskCnt as playerSiglusMaskCnt,
} from '../dist/engines/siglus/player.js';
import {SiglusDbs} from '../dist/formats/siglus/dbs.js';
import {dbsMask} from '../dist/formats/siglus/tables.js';

function cgTableBytes(rows) {
  const bytes = new Uint8Array(32 + rows.length * 36);
  const view = new DataView(bytes.buffer);
  const encoder = new TextEncoder();
  bytes.set(encoder.encode('CGTABLE'));
  view.setInt32(16, rows.length, true);
  for (const [index, [name, flag]] of rows.entries()) {
    bytes.set(encoder.encode(name), 32 + index * 36);
    view.setInt32(64 + index * 36, flag, true);
  }
  return bytes;
}

function cgState({rows = [], cgFlagLimit, configExtra = []} = {}) {
  const bytes = cgTableBytes(rows);
  let reads = 0;
  const state = {
    game: {
      saveKey: 'test-namae-cgtable',
      config: new Map([['CGTABLE_FILE', '"table.cgm"'], ...configExtra]),
      files: new Map([
        [
          'dat/table.cgm',
          {
            size: bytes.length,
            read: async () => {
              reads++;
              return bytes;
            },
          },
        ],
      ]),
    },
    databases: new Map(),
    cgTable: new Map(),
    cgNameByFlag: new Map(),
    cgFlags: new Map(),
    cgFlagLimit,
    cgEntryFlags: undefined,
    cgTableLoaded: false,
    cgTableDisabled: false,
    namaeValues: new Map(),
  };
  return {state, readCount: () => reads};
}

function withLocalStorage(fn) {
  const saved = new Map();
  const prev = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => saved.get(k) ?? null,
    setItem: (k, v) => saved.set(k, String(v)),
    removeItem: (k) => saved.delete(k),
  };
  try {
    return fn(saved);
  } finally {
    if (prev === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prev;
  }
}

test('siglus CNT helpers follow native preset + signed validator ranges', () => {
  // CGTABLE_FLAG_CNT: preset 1000, [0,10000] via 0x6a2d80 at 0x69d7ed.
  assert.equal(siglusCgFlagCount(undefined), 1000);
  assert.equal(siglusCgFlagCount(new Map()), 1000);
  assert.equal(siglusCgFlagCount(new Map([['CGTABLE_FLAG_CNT', '0']])), 0);
  assert.equal(siglusCgFlagCount(new Map([['CGTABLE_FLAG_CNT', '10000']])), 10000);
  assert.equal(siglusCgFlagCount(new Map([['CGTABLE_FLAG_CNT', '10001']])), 1000);
  assert.equal(siglusCgFlagCount(new Map([['CGTABLE_FLAG_CNT', '-1']])), 1000);
  assert.equal(siglusCgFlagCount(new Map([['CGTABLE_FLAG_CNT', 'abc']])), 1000);
  assert.equal(siglusCgFlagCount(new Map([['CGTABLE_FLAG_CNT', '250x']])), 250, '%d prefix parse');
  // MASK.CNT: preset 16, [0,256] via 0x6a2d80 at 0x69d8dc.
  assert.equal(siglusMaskCnt(undefined), 16);
  assert.equal(siglusMaskCnt(new Map([['MASK.CNT', '0']])), 0);
  assert.equal(siglusMaskCnt(new Map([['MASK.CNT', '256']])), 256);
  assert.equal(siglusMaskCnt(new Map([['MASK.CNT', '257']])), 16);
  assert.equal(siglusMaskCnt(new Map([['MASK.CNT', '-5']])), 16);
  // DATABASE.CNT: preset 0, [0,256] via 0x6a2d80 at 0x69d578.
  assert.equal(siglusDatabaseCnt(undefined), 0);
  assert.equal(siglusDatabaseCnt(new Map([['DATABASE.CNT', '3']])), 3);
  assert.equal(siglusDatabaseCnt(new Map([['DATABASE.CNT', '256']])), 256);
  assert.equal(siglusDatabaseCnt(new Map([['DATABASE.CNT', '257']])), 0);
  assert.equal(siglusDatabaseCnt(new Map([['DATABASE.CNT', '-1']])), 0);
});

test('parseSiglusNamaeToken mirrors native leaf 0x5ce060 letter math', () => {
  assert.deepEqual(parseSiglusNamaeToken('％Ａ'), {root: 106, id: 0});
  assert.deepEqual(parseSiglusNamaeToken('％Ｂ'), {root: 106, id: 1});
  assert.deepEqual(parseSiglusNamaeToken('＊Ａ'), {root: 107, id: 0});
  assert.deepEqual(parseSiglusNamaeToken('＊ＡＡ'), {root: 107, id: 26});
  assert.deepEqual(parseSiglusNamaeToken('％ＺＢ'), {root: 106, id: 677});
  assert.deepEqual(parseSiglusNamaeToken('＊ＺＺ'), {root: 107, id: 701});
  // Length bounds: <2 fails at 0x5ce0b2, >3 fails at 0x5ce136.
  assert.equal(parseSiglusNamaeToken('％'), undefined);
  assert.equal(parseSiglusNamaeToken('％ＡＢＣ'), undefined);
  assert.equal(parseSiglusNamaeToken(''), undefined);
  // Root prefix must be fullwidth ％ (0xFF05) or ＊ (0xFF0A).
  assert.equal(parseSiglusNamaeToken('%A'), undefined);
  assert.equal(parseSiglusNamaeToken('*A'), undefined);
  assert.equal(parseSiglusNamaeToken('ＡＢ'), undefined);
  // Leaf 0x5cdf40 accepts only U+FF21..U+FF3A (unsigned <= 0x19).
  assert.equal(parseSiglusNamaeToken('＊ａ'), undefined, 'lowercase fullwidth rejected');
  assert.equal(parseSiglusNamaeToken('＊Ａa'), undefined, 'ascii second letter rejected');
  assert.equal(parseSiglusNamaeToken('＊Ａ['), undefined, 'U+FF3B is past Z');
});

test('siglusNamaeKey and resolveSiglusNamae encode the two strlist roots', () => {
  assert.equal(siglusNamaeKey(106, 0), 0);
  assert.equal(siglusNamaeKey(106, 701), 701);
  assert.equal(siglusNamaeKey(107, 0), 1000);
  assert.equal(siglusNamaeKey(107, 26), 1026);
  assert.deepEqual(resolveSiglusNamae('＊ＡＡ'), [107, 26]);
  assert.deepEqual(resolveSiglusNamae('％Ｂ'), [106, 1]);
  assert.deepEqual(resolveSiglusNamae('＊ａ'), [108, 0], 'miss falls back to root 108 id 0');
  assert.deepEqual(resolveSiglusNamae('foo'), [108, 0]);
});

test('expandSiglusNamae mirrors the native text scanner (0x659a80)', () => {
  const state = {namaeValues: new Map()};
  state.namaeValues.set(1, '雪兎'); // ％Ｂ root106[1]
  state.namaeValues.set(1026, '新見'); // ＊ＡＡ root107[26]
  state.namaeValues.set(1000, 'Y'); // ＊Ａ root107[0]
  state.namaeValues.set(1027, 'X'); // ＊ＡＢ root107[27]
  assert.equal(expandSiglusNamae(state, '＊ＡＡ ％Ｂ'), '新見 雪兎');
  assert.equal(expandSiglusNamae(state, '％Ｂと％Ｃ'), '雪兎と', 'unregistered expands empty');
  assert.equal(expandSiglusNamae(state, '％ｂ'), '％ｂ', 'lowercase fullwidth is not a token');
  assert.equal(expandSiglusNamae(state, 'abc％'), 'abc％', 'trailing prefix stays literal');
  assert.equal(expandSiglusNamae(state, '％X'), '％X', 'ascii letter is not a token');
  assert.equal(expandSiglusNamae(state, '＊ＡＢＣ'), 'XＣ', 'two-letter token consumes 3 wchars');
  assert.equal(
    expandSiglusNamae(state, '＊Ａｂ'),
    'Yｂ',
    'invalid second letter keeps 1-letter token',
  );
  assert.equal(expandSiglusNamae({namaeValues: new Map()}, '＊ＡＡ'), '', 'pre-sized empty table');
});

test('loadSiglusCgTable inserts every row into the name maps (native 0x68a4d0/0x689c90)', async () => {
  const {state, readCount} = cgState({
    cgFlagLimit: 100,
    rows: [
      ['CG_A', 10],
      ['cg_a', 99],
      ['CG_B', 20],
      ['CG_OOB', 150],
      ['CG_NEG', -3],
      ['', 5],
    ],
  });
  await loadSiglusCgTable(state);
  assert.equal(state.cgTableLoaded, true);
  assert.equal(readCount(), 1);
  // Name map: first entry wins (0x68a4d0 insert-if-absent), no flag bounds.
  assert.equal(state.cgTable.get('cg_a'), 10);
  assert.equal(state.cgTable.get('cg_b'), 20);
  assert.equal(
    state.cgTable.get('cg_oob'),
    150,
    'OOB flagNo still resolves by name (member 1, 0x55f921)',
  );
  assert.equal(state.cgTable.get('cg_neg'), -3, 'negative flagNo stored raw');
  assert.equal(state.cgTable.get(''), 5, 'empty-name row inserted');
  // Flag->name map: first entry per flagNo wins (0x689c90 loop), unfiltered.
  assert.equal(state.cgNameByFlag.get(10), 'CG_A');
  assert.equal(state.cgNameByFlag.get(99), 'cg_a');
  assert.equal(state.cgNameByFlag.get(150), 'CG_OOB');
  assert.equal(state.cgNameByFlag.get(-3), 'CG_NEG');
  assert.equal(state.cgNameByFlag.get(5), '');
  // Entry rows retained for counts; flagNo filtered only by cgFlagLimit here.
  assert.deepEqual(state.cgEntryFlags, [10, 99, 20, undefined, undefined, 5]);
  // Second load is a no-op once loaded.
  await loadSiglusCgTable(state);
  assert.equal(readCount(), 1);
});

test('loadSiglusCgTable with missing config entry or file leaves empty tables', async () => {
  const noKey = cgState({rows: [['CG_A', 10]]});
  noKey.state.game.config.delete('CGTABLE_FILE');
  await loadSiglusCgTable(noKey.state);
  assert.equal(noKey.state.cgTableLoaded, true);
  assert.equal(noKey.state.cgTable.size, 0);
  assert.equal(noKey.state.cgEntryFlags, undefined);

  const noFile = cgState({rows: [['CG_A', 10]]});
  noFile.state.game.files = new Map();
  await loadSiglusCgTable(noFile.state);
  assert.equal(noFile.state.cgTableLoaded, true);
  assert.equal(noFile.state.cgTable.size, 0);
  assert.equal(noFile.state.cgEntryFlags, undefined);
});

test('recordSiglusCgSeen stores 1 in bounds, overwriting raw flag dwords (0x63779d/0x6899fc)', () => {
  withLocalStorage((storage) => {
    const state = {
      game: {saveKey: 'test-namae-cgtable', config: new Map(), files: new Map()},
      cgTable: new Map([
        ['ev01_a', 10],
        ['ev02_b', 20],
        ['ev_oob', 5000],
      ]),
      cgNameByFlag: new Map(),
      cgFlags: new Map([[10, 42]]),
      cgTableDisabled: false,
      namaeValues: new Map(),
      databases: new Map(),
      cgTableLoaded: true,
    };
    recordSiglusCgSeen(state, 'EV01_A');
    assert.equal(
      state.cgFlags.get(10),
      1,
      'auto-record overwrites script-written 42 with viewed=1',
    );
    assert.deepEqual(JSON.parse(storage.get('test-namae-cgtable:cgtable')), [[10, 1]]);
    recordSiglusCgSeen(state, 'ev01_a');
    assert.equal(storage.size, 1, 'unchanged flag does not re-persist');
    // Composite names: segments split on |, ,suffix dropped, (parts skipped.
    recordSiglusCgSeen(state, 'EV01_A|EV02_B,9|(EV02_B');
    assert.equal(state.cgFlags.get(20), 1);
    // Bound leaf 0x560da0 skips flagNo >= CGTABLE_FLAG_CNT (default 1000).
    recordSiglusCgSeen(state, 'EV_OOB');
    assert.equal(state.cgFlags.has(5000), false);
    // Disabled gate (+0x496) suppresses recording entirely.
    state.cgTableDisabled = true;
    state.cgFlags.clear();
    recordSiglusCgSeen(state, 'EV02_B');
    assert.equal(state.cgFlags.size, 0);
    // Empty name / empty table are no-ops.
    state.cgTableDisabled = false;
    recordSiglusCgSeen(state, '');
    state.cgTable.clear();
    recordSiglusCgSeen(state, 'EV01_A');
    assert.equal(state.cgFlags.size, 0);
  });
});

function syntheticDbsBytes() {
  const str0 = Buffer.from('Alpha\0', 'utf16le');
  const rowIdsOff = 28;
  const colHdrOff = rowIdsOff + 4;
  const dataOff = colHdrOff + 16;
  const strOff = dataOff + 8;
  const rawBodyLen = strOff + str0.length;
  const bodyLen = Math.ceil(rawBodyLen / 4) * 4;
  const body = new Uint8Array(bodyLen);
  const bv = new DataView(body.buffer);
  bv.setUint32(4, 1, true);
  bv.setUint32(8, 2, true);
  bv.setUint32(12, rowIdsOff, true);
  bv.setUint32(16, colHdrOff, true);
  bv.setUint32(20, dataOff, true);
  bv.setUint32(24, strOff, true);
  bv.setInt32(rowIdsOff, 10, true);
  bv.setInt32(colHdrOff, 1, true);
  bv.setUint32(colHdrOff + 4, 'V'.charCodeAt(0), true);
  bv.setInt32(colHdrOff + 8, 2, true);
  bv.setUint32(colHdrOff + 12, 'S'.charCodeAt(0), true);
  bv.setInt32(dataOff, 111, true);
  bv.setUint32(dataOff + 4, 0, true);
  body.set(str0, strOff);
  for (let i = 0; i < bodyLen / 4; i++) {
    const r = Math.floor(i / 16);
    const c = i % 16;
    const key = dbsMask[(r % 5) * 5 + (c % 5)] >= 0x80 ? 0x7190c70e : 0x499bf135;
    bv.setUint32(i * 4, (bv.getUint32(i * 4, true) ^ key) >>> 0, true);
  }
  const lzBody = [];
  for (let p = 0; p < body.length; p += 8) {
    lzBody.push(0xff);
    for (let j = 0; j < 8 && p + j < body.length; j++) lzBody.push(body[p + j]);
  }
  const outer = new Uint8Array(8 + lzBody.length);
  const ov = new DataView(outer.buffer);
  ov.setUint32(0, outer.length, true);
  ov.setUint32(4, body.length, true);
  outer.set(lzBody, 8);
  for (let i = 0; i + 4 <= outer.length; i += 4) {
    ov.setUint32(i, (ov.getUint32(i, true) ^ 0x89f4622d) >>> 0, true);
  }
  const fileBuf = new Uint8Array(4 + outer.length);
  new DataView(fileBuf.buffer).setUint32(0, 1, true);
  fileBuf.set(outer, 4);
  return fileBuf;
}

test('loadSiglusDatabase resolves DATABASE.<nnn> files and caches the promise', async () => {
  const bytes = syntheticDbsBytes();
  let reads = 0;
  const file = {
    size: bytes.length,
    read: async () => {
      reads++;
      return bytes;
    },
  };
  const state = {
    game: {
      saveKey: 'test-namae-cgtable',
      config: new Map([
        ['DATABASE.000', '"testdb"'],
        ['DATABASE.001', '"plain"'],
      ]),
      files: new Map([
        ['dat/testdb.dbs', file],
        ['dat/plain', file],
      ]),
    },
    databases: new Map(),
    cgTable: new Map(),
    cgNameByFlag: new Map(),
    cgFlags: new Map(),
    cgTableLoaded: false,
    cgTableDisabled: false,
    namaeValues: new Map(),
  };
  const db = await loadSiglusDatabase(state, 0);
  assert.ok(db instanceof SiglusDbs);
  assert.equal(db.getNum(10, 1), 111);
  assert.equal(db.getStr(10, 2), 'Alpha');
  assert.equal(await loadSiglusDatabase(state, 0), db, 'cached promise yields same instance');
  assert.equal(reads, 1);
  const plain = await loadSiglusDatabase(state, 1);
  assert.equal(plain?.getNum(10, 1), 111, 'dat/<name> fallback lookup');
  assert.equal(await loadSiglusDatabase(state, 7), undefined, 'no DATABASE.007 entry');
  assert.equal(await loadSiglusDatabase(state, 7), undefined, 'missing slot stays cached');
});

test('player prototype delegates keep plain-object .call() compatibility', async () => {
  // Re-exported helpers are the same functions.
  assert.equal(playerLoadSiglusCgTable, loadSiglusCgTable);
  assert.equal(playerExpandSiglusNamae, expandSiglusNamae);
  assert.equal(playerSiglusMaskCnt, siglusMaskCnt);

  const namaePlayer = Object.assign(Object.create(SiglusPlayer.prototype), {
    namaeValues: new Map([[1026, '新見']]),
  });
  assert.equal(SiglusPlayer.prototype.expandNamae.call(namaePlayer, '＊ＡＡ'), '新見');
  assert.deepEqual(SiglusPlayer.prototype.parseNamaeToken.call({}, '＊ＡＡ'), {root: 107, id: 26});
  assert.equal(SiglusPlayer.prototype.namaeKey.call({}, 107, 26), 1026);
  assert.deepEqual(SiglusPlayer.prototype.resolveNamae.call({}, 'nope'), [108, 0]);
  assert.equal(
    SiglusPlayer.prototype.maskCnt.call({game: {config: new Map([['MASK.CNT', '300']])}}),
    16,
  );
  assert.equal(
    SiglusPlayer.prototype.cgFlagCount.call({game: {config: new Map([['CGTABLE_FLAG_CNT', '7']])}}),
    7,
  );

  const {state} = cgState({
    cgFlagLimit: 100,
    rows: [
      ['CG_A', 10],
      ['CG_OOB', 150],
    ],
  });
  const cgPlayer = Object.assign(Object.create(SiglusPlayer.prototype), state);
  await SiglusPlayer.prototype.loadCgTable.call(cgPlayer);
  assert.equal(cgPlayer.cgTable.get('cg_oob'), 150);
  assert.equal(cgPlayer.cgNameByFlag.get(150), 'CG_OOB');

  withLocalStorage(() => {
    SiglusPlayer.prototype.recordCgSeen.call(cgPlayer, 'cg_a');
    assert.equal(cgPlayer.cgFlags.get(10), 1);
    SiglusPlayer.prototype.recordCgSeen.call(cgPlayer, 'CG_OOB');
    assert.equal(cgPlayer.cgFlags.has(150), true, '150 < default CGTABLE_FLAG_CNT 1000');
  });
});
