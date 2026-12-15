import assert from 'node:assert/strict';
import test from 'node:test';
import {SiglusOmvPlayback} from '../dist/video/siglus-omv-playback.js';
import {MemoryStore} from '../dist/platform/store.js';
import {addSiglusHistory} from '../dist/engines/siglus/backlog-state.js';
import {
  siglusAttachHistoryToSave,
  siglusCaptureFileKey,
  siglusDeserializeDrawObject,
  siglusLocalCaptureGraphic,
  siglusNewestSlot,
  siglusObjectPersisted,
  siglusParseConfigInt32,
  siglusQuickSlotAt,
  siglusQuickUnifiedSlot,
  siglusSaveCount,
  siglusSaveHistorySlice,
  siglusSaveSlot,
  siglusSaveSlotAddress,
  siglusUnifiedSlot,
} from '../dist/engines/siglus/save-slots.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {serializeDrawObject} from '../dist/engines/siglus/object-events.js';

function makeState(configEntries = [], extra = {}) {
  return {
    game: {
      config: new Map(configEntries),
      files: new Map(),
      appendDir: 'app_dir',
      appendName: 'app_name',
    },
    saves: new Map(),
    quickSaves: new Map(),
    endSaves: new Map(),
    innerSaves: new Map(),
    backlog: [],
    historyNext: false,
    historyPoints: new WeakMap(),
    display: {
      rectangle: (width, height, r, g, b, alpha, x, y) => ({width, height, r, g, b, alpha, x, y}),
      numberGraphic: async (name, spec) => ({name, spec}),
      objectGraphic: async (name, pattern) => ({name, pattern}),
      capturedGraphic: async (bytes, bmp) => ({bytes, bmp}),
    },
    controller: new AbortController(),
    objectMovies: new Set(),
    ...extra,
  };
}

const baseSaved = () =>
  serializeDrawObject({
    type: 1,
    name: 'bg.bmp',
    frames: [],
    x: 1,
    y: 2,
    z: 0,
    visible: true,
    layer: 0,
    order: 0,
    pattern: 0,
    transparency: 255,
  });

test('save-slots: %d parse (0x6be110) and saveCount validation (0x6a2d80) over loader presets (0x696318/0x69cc29)', () => {
  assert.equal(siglusParseConfigInt32(undefined), undefined);
  assert.equal(siglusParseConfigInt32('10abc'), 10);
  assert.equal(siglusParseConfigInt32(' +7'), 7);
  assert.equal(siglusParseConfigInt32(' -3x'), -3);
  assert.equal(siglusParseConfigInt32('abc'), undefined);
  assert.equal(siglusParseConfigInt32(''), undefined);
  assert.equal(siglusParseConfigInt32('4294967306'), 10, 'int32 wrap');
  assert.equal(siglusParseConfigInt32('4294967296'), 0, 'wraps to zero');
  assert.equal(siglusParseConfigInt32('-4294967296'), 0);

  const save = (entries, key, preset, max, min) =>
    siglusSaveCount(makeState(entries), key, preset, max, min);
  assert.equal(save([], 'SAVE.CNT', 10, 10000), 10, 'SAVE preset 10');
  assert.equal(save([['SAVE.CNT', '7']], 'SAVE.CNT', 10, 10000), 7);
  assert.equal(
    save([['SAVE.CNT', '10001']], 'SAVE.CNT', 10, 10000),
    10,
    'above max retains preset',
  );
  assert.equal(save([['SAVE.CNT', '-1']], 'SAVE.CNT', 10, 10000), 10, 'below min retains preset');
  assert.equal(save([['SAVE.CNT', '0']], 'SAVE.CNT', 10, 10000), 0);
  assert.equal(save([['SAVE.CNT', '4294967306']], 'SAVE.CNT', 10, 10000), 10, 'wrap then validate');
  assert.equal(
    save([['QUICK_SAVE.CNT', '0']], 'QUICK_SAVE.CNT', 3, 10000),
    0,
    'QUICK 0 passes [0,10000]',
  );
  assert.equal(
    save([['END_SAVE.CNT', '2']], 'END_SAVE.CNT', 0, 1),
    0,
    'END max 1 retains preset 0',
  );
  assert.equal(save([['END_SAVE.CNT', '1']], 'END_SAVE.CNT', 0, 1), 1);
  assert.equal(save([['INNER_SAVE.CNT', '101']], 'INNER_SAVE.CNT', 0, 100), 0, 'INNER max 100');
  assert.equal(save([['INNER_SAVE.CNT', '100']], 'INNER_SAVE.CNT', 0, 100), 100);
  assert.equal(save([['SEL_SAVE.CNT', '0']], 'SEL_SAVE.CNT', 1, 100, 1), 1, 'SEL min 1');
  assert.equal(
    save([['MESSAGE_BACK_SAVE.CNT', 'abc']], 'MESSAGE_BACK_SAVE.CNT', 0, 10000),
    0,
    'no digits retains preset',
  );
});

test('save-slots: OBJECT.nnn.USE/SAVE persisted gate (preset bytes 0x696b20, loader 0x69e49b/0x69e4db, loops 0x600cc9)', () => {
  const persisted = (entries, id) => siglusObjectPersisted(makeState(entries), id);
  assert.equal(persisted([], 5), true, 'unconfigured objects persist');
  assert.equal(persisted([['OBJECT.005.USE', '0']], 5), false);
  assert.equal(
    persisted(
      [
        ['OBJECT.005.USE', '1'],
        ['OBJECT.005.SAVE', '0'],
      ],
      5,
    ),
    false,
  );
  assert.equal(persisted([['OBJECT.005.SAVE', '2']], 5), true);
  // Failed %d scan retains the preset byte 1 (store skipped at 0x69e497).
  assert.equal(persisted([['OBJECT.005.USE', 'abc']], 5), true, 'non-numeric USE retains preset');
  assert.equal(persisted([['OBJECT.005.SAVE', '']], 5), true, 'empty SAVE retains preset');
  // int32-wrapped zero stores byte 0 (setne on the 0x6be110 result).
  assert.equal(persisted([['OBJECT.005.SAVE', '4294967296']], 5), false, 'wrapped 0 excludes');
  assert.equal(siglusObjectPersisted({}, 5), true, 'no config persists');
});

test('save-slots: unified addressing bounds SAVE/QUICK/END (getter 0x6b2360, save leaf 0x660cf0)', () => {
  const state = makeState([
    ['SAVE.CNT', '10'],
    ['QUICK_SAVE.CNT', '3'],
    ['END_SAVE.CNT', '1'],
  ]);
  state.saves.set(9, {title: 's9'});
  state.quickSaves.set(0, {title: 'q0'});
  state.endSaves.set(0, {title: 'e0'});

  assert.deepEqual(siglusSaveSlotAddress(state, 0), [state.saves, 0]);
  assert.deepEqual(siglusSaveSlotAddress(state, 10), [state.quickSaves, 0]);
  assert.deepEqual(siglusSaveSlotAddress(state, 12), [state.quickSaves, 2]);
  assert.deepEqual(siglusSaveSlotAddress(state, 13), [state.endSaves, 0]);
  assert.deepEqual(
    siglusSaveSlotAddress(state, 14),
    [state.saves, 14],
    'address fallback stays ordinary',
  );

  assert.deepEqual(siglusUnifiedSlot(state, 13), [state.endSaves, 0]);
  assert.equal(siglusUnifiedSlot(state, 14), undefined, 'abs >= total (0x660d76 jle) fails');
  assert.equal(siglusUnifiedSlot(state, -1), undefined, 'negative abs fails (0x660d57 js)');

  assert.deepEqual(
    siglusQuickUnifiedSlot(state, 0),
    [state.quickSaves, 0],
    'quick adds SAVE.CNT (0x66bf7f)',
  );
  assert.deepEqual(
    siglusQuickUnifiedSlot(state, 3),
    [state.endSaves, 0],
    'quick rel 3 is the end slot',
  );
  assert.equal(siglusQuickUnifiedSlot(state, 4), undefined);
  assert.equal(siglusQuickSlotAt(state, 0).title, 'q0');
  assert.equal(siglusQuickSlotAt(state, 3).title, 'e0', 'quick getter crosses into end range');
  assert.equal(siglusQuickSlotAt(state, 4), undefined);

  assert.equal(siglusSaveSlot(state, 13).title, 'e0');
  assert.equal(siglusSaveSlot(state, 14), undefined, 'saveSlot bounds-checks total first');
  assert.equal(siglusSaveSlot(state, -1), undefined);
  assert.equal(siglusSaveSlot(state, 10.9).title, 'q0', 'index truncates to int32');

  // Invalid END_SAVE.CNT retains preset 0: no end slot in the unified space.
  const noEnd = makeState([
    ['SAVE.CNT', '10'],
    ['QUICK_SAVE.CNT', '3'],
    ['END_SAVE.CNT', '2'],
  ]);
  assert.deepEqual(siglusSaveSlotAddress(noEnd, 13), [noEnd.saves, 13]);
  assert.equal(siglusUnifiedSlot(noEnd, 13), undefined);

  // Large configured counts (171/11): absolute 174 is quick slot 3.
  const big = makeState([
    ['SAVE.CNT', '171'],
    ['QUICK_SAVE.CNT', '11'],
  ]);
  assert.deepEqual(siglusUnifiedSlot(big, 174), [big.quickSaves, 3]);
});

test('save-slots: newest scans bound by category and tie-break by title (0x6b2630/0x6b26e0/0x65d040, compare 0x65c760)', () => {
  const state = makeState([]); // presets SAVE 10, QUICK 3
  const saves = new Map([
    [5, {timestamp: 100, title: 'a'}],
    [12, {timestamp: 200, title: 'b'}],
  ]);
  assert.equal(siglusNewestSlot(state, saves, 5, Infinity), 5, 'slot 12 >= SAVE.CNT skipped');
  assert.equal(siglusNewestSlot(state, saves, 0, 0), -1, 'count <= 0 returns -1 (0x65d07e)');
  assert.equal(siglusNewestSlot(state, saves, 0, 3), -1, 'ranged steps count slots from start');

  const ties = new Map([
    [0, {timestamp: 100, title: 'B'}],
    [1, {timestamp: 100, title: 'A'}],
    [2, {timestamp: 100, title: 'B'}],
  ]);
  assert.equal(
    siglusNewestSlot(state, ties, 0, Infinity),
    2,
    'equal timestamp+title accepts later slot',
  );
  ties.set(3, {timestamp: 100, title: 'C'});
  assert.equal(siglusNewestSlot(state, ties, 0, Infinity), 3, 'greater title wins the tie');
  ties.set(4, {timestamp: 99, title: 'Z'});
  assert.equal(siglusNewestSlot(state, ties, 0, Infinity), 3, 'older timestamp never wins');

  // Overall quick bounds by QUICK_SAVE.CNT only (0x6b2716): a stray entry at
  // the end-slot index in the quick map is not scanned.
  const quick = new Map([
    [0, {timestamp: 100, title: 'q0'}],
    [1, {timestamp: 200, title: 'q1'}],
    [3, {timestamp: 300, title: 'stray'}],
  ]);
  assert.equal(
    siglusNewestSlot(state, quick, 0, Infinity, 10),
    1,
    'overall quick stops at QUICK_SAVE.CNT',
  );

  // Ranged quick finite form (native 0x65d130): found slots are skipped
  // (0x65d1d8 jne) and missing slots accept, returning the last missing.
  const qstate = makeState([]);
  qstate.quickSaves.set(0, {timestamp: 100});
  qstate.quickSaves.set(1, {timestamp: 200});
  assert.equal(
    siglusNewestSlot(qstate, qstate.quickSaves, 0, 2, 10),
    -1,
    'no missing quick slot in range',
  );
  assert.equal(
    siglusNewestSlot(qstate, qstate.quickSaves, 0, 3, 10),
    2,
    'missing slot past filled quick range',
  );
  assert.equal(
    siglusNewestSlot(makeState([]), new Map(), 0, 3, 10),
    2,
    'empty range returns last slot',
  );
  assert.equal(siglusQuickSlotAt(state, 0), undefined);
});

test('save-slots: history attachment slices MESSAGE_BACK_SAVE.CNT rows (0x65a905)', () => {
  const entry = (name) => ({name, text: [{text: name}], voices: []});
  const [e1, e2, e3] = [entry('e1'), entry('e2'), entry('e3')];
  const p2 = {id: 'p2'};
  const p3 = {id: 'p3'};
  const state = makeState([['MESSAGE_BACK_SAVE.CNT', '2']], {
    backlog: [e1, e2, e3],
    historyNext: true,
  });
  state.historyPoints.set(e2, p2);
  state.historyPoints.set(e3, p3);

  const base = {version: 1, timestamp: 1};
  const attached = siglusAttachHistoryToSave(state, base);
  assert.deepEqual(attached.history, [e2, e3]);
  assert.deepEqual(attached.historyPoints, [
    [0, p2],
    [1, p3],
  ]);
  assert.equal(attached.historyNext, true);
  assert.equal('history' in base, false, 'base snapshot is not mutated');

  const none = makeState([['MESSAGE_BACK_SAVE.CNT', '0']], {backlog: [e1, e2, e3]});
  none.historyPoints.set(e3, p3);
  const empty = siglusAttachHistoryToSave(none, base);
  assert.deepEqual(empty.history, [], 'count 0 attaches no history');
  assert.deepEqual(empty.historyPoints, []);
  assert.equal(empty.historyNext, undefined, 'historyNext false serializes as undefined');

  assert.deepEqual(siglusSaveHistorySlice(state).history, [e2, e3]);
});

test('save-slots: deserialize rebuilds frames, events and anchored children (EXCALL isolation)', async () => {
  const state = makeState();
  state.excallAllocated = true; // EXCALL/page state must not affect slot or object restore below

  const plain = await siglusDeserializeDrawObject(state, baseSaved());
  assert.equal(plain.name, 'bg.bmp');
  assert.equal(plain.frames[0].name, 'bg.bmp');

  const rectSaved = {
    ...baseSaved(),
    name: undefined,
    rect: {left: 2, top: 3, right: 12, bottom: 23, r: 10, g: 20, b: 30, a: 40},
  };
  const rect = await siglusDeserializeDrawObject(state, rectSaved);
  assert.deepEqual(rect.frames[0], {
    width: 10,
    height: 20,
    r: 10,
    g: 20,
    b: 30,
    alpha: 40,
    x: 2,
    y: 3,
  });

  const numbered = await siglusDeserializeDrawObject(state, {
    ...baseSaved(),
    name: 'digits',
    number: {value: 42},
  });
  assert.equal(numbered.frames[0].name, 'digits');
  assert.equal(numbered.frames[0].spec.value, 42);

  const eventsSaved = {
    ...baseSaved(),
    opacity: {values: [200, 255, 1000], elapsed: 5},
    movement: {values: [9, 8, 100, 0, 0], elapsed: 3},
    intEvents: [
      ['x', {mode: 0, from: 0, target: 10, duration: 100, delay: 5, easing: 0, elapsed: 20}],
      ['y', {mode: 1, from: 0, target: 10, duration: 100, delay: 5, easing: 0, elapsed: 0}],
    ],
    patternCycle: {count: 4, duration: 80, elapsed: 10},
    sourceClip: [1, 2, 3, 4],
    children: [
      [7, {...baseSaved(), name: 'child.bmp', opacity: {values: [1, 2, 300], elapsed: 1}}],
    ],
  };
  const restored = await siglusDeserializeDrawObject(state, eventsSaved, true);
  assert.deepEqual([...restored.opacity], [200, 255, 1000]);
  assert.equal(state.anchoredOpacities.has(restored.opacity), true, 'anchored opacity tracked');
  assert.equal(state.anchoredMovements.has(restored.movement), true, 'anchored movement tracked');
  assert.equal(restored.intEvents.get('x').endAt, restored.intEvents.get('x').started + 105);
  assert.equal(restored.intEvents.get('y').endAt, Infinity);
  assert.equal(restored.patternCycle.anchored, true);
  assert.equal(restored.sourceClipEnabled, true, 'legacy sourceClip enables clipping');
  assert.deepEqual(restored.sourceClipBounds, [1, 2, 3, 4]);
  const child = restored.children.get(7);
  assert.equal(child.name, 'child.bmp');
  assert.equal(state.anchoredOpacities.has(child.opacity), true, 'anchored propagates to children');

  const unanchoredState = makeState();
  const unanchored = await siglusDeserializeDrawObject(unanchoredState, eventsSaved, false);
  assert.equal(unanchoredState.anchoredOpacities, undefined, 'unanchored restore tracks nothing');
  assert.equal(unanchored.patternCycle.anchored, undefined);
  assert.equal(
    unanchored.children.get(7).name,
    'child.bmp',
    'children recurse without a receiver method',
  );
});

test('save-slots: capture graphics resolve through saveStore and own stubs (type 11)', async () => {
  assert.equal(siglusCaptureFileKey('a/b.PNG'), 'capture:a/b.png');
  assert.equal(siglusCaptureFileKey('a\\b.bmp'), 'capture:a/b.bmp');
  assert.equal(siglusCaptureFileKey('../x.bmp'), undefined);
  assert.equal(siglusCaptureFileKey(''), undefined);

  const state = makeState([], {
    saveStore: {snapshot: async () => new Map([['capture:cap.bmp', new Uint8Array([1, 2])]])},
  });
  const restored = await siglusDeserializeDrawObject(state, {
    ...baseSaved(),
    type: 11,
    name: 'cap.bmp',
  });
  assert.equal(restored.frames[0].bmp, true, 'bmp extension selects the BMP decode');

  const stubbed = makeState();
  stubbed.localCaptureGraphic = async () => ({stub: true});
  const stubRestored = await siglusDeserializeDrawObject(stubbed, {
    ...baseSaved(),
    type: 11,
    name: 'anything.bmp',
  });
  assert.deepEqual(stubRestored.frames[0], {stub: true}, 'own localCaptureGraphic stub honored');
  assert.deepEqual(await siglusLocalCaptureGraphic(stubbed, 'x.bmp'), {stub: true});
});

test('save-slots: player prototype wrappers keep plain-object .call() compatibility', async () => {
  const player = Object.assign(
    Object.create(SiglusPlayer.prototype),
    makeState([
      ['SAVE.CNT', '10'],
      ['QUICK_SAVE.CNT', '3'],
      ['END_SAVE.CNT', '1'],
      ['MESSAGE_BACK_SAVE.CNT', '1'],
    ]),
  );
  player.saves.set(0, {version: 1, timestamp: 5, title: 'S'});
  player.quickSaves.set(0, {version: 1, timestamp: 6, title: 'Q', appendDir: 'qdir'});
  const entry = {name: 'n', text: [{text: 't'}], voices: []};
  player.backlog = [entry];
  player.historyNext = true;

  assert.equal(player.saveCount('SAVE.CNT', 10, 10000), 10);
  assert.equal(player.saveSlotAddress(10)[0], player.quickSaves);
  assert.equal(player.saveSlot(0).title, 'S');
  assert.equal(player.newestSlot(player.saves, 0, Infinity), 0);
  assert.equal(player.objectPersisted(5), true);
  const attached = player.attachHistoryToSave({version: 1});
  assert.deepEqual(attached.history, [entry]);
  assert.equal(attached.historyNext, true);
  const restored = await player.deserializeDrawObject(baseSaved());
  assert.equal(restored.name, 'bg.bmp');

  // The same wrappers work when invoked on a bare prototype-free object
  // carrying only the state fields, via .call().
  const bare = makeState([['SAVE.CNT', '10']]);
  bare.saves.set(2, {version: 1, title: 'bare'});
  assert.equal(SiglusPlayer.prototype.saveCount.call(bare, 'SAVE.CNT', 10, 10000), 10);
  assert.equal(SiglusPlayer.prototype.saveSlot.call(bare, 2).title, 'bare');
  assert.equal(SiglusPlayer.prototype.newestSlot.call(bare, bare.saves, 0, Infinity), 2);
  const bareRestored = await SiglusPlayer.prototype.deserializeDrawObject.call(bare, baseSaved());
  assert.equal(bareRestored.frames[0].name, 'bg.bmp');
});

test('save-slots: syscom 271 end_save overwrite-confirm gate (leaf 0x66c370, prompt 0x61ab30) and append getters (0x56b721/0x56bd71)', async () => {
  const player = Object.assign(
    Object.create(SiglusPlayer.prototype),
    makeState([
      ['SAVE.CNT', '10'],
      ['QUICK_SAVE.CNT', '3'],
      ['END_SAVE.CNT', '1'],
    ]),
  );
  player.savePoint = {version: 1, title: 'SP'};
  player.endSaves.set(0, {version: 1, title: 'OLD', appendDir: 'edir', appendName: 'ename'});
  player.saves.set(0, {version: 1, title: 'S0'});
  player.syscomMenuFlags = () => [true, true];
  player.writeSlot = async (slots, index, save) => slots.set(index, save);
  player.stagePath = (path) => path;
  player.dialogConfirmEnabled = true;
  let asked = 0;
  player.saveOverwriteConfirm = async () => {
    asked++;
    return false;
  };
  const sys = (member, ...args) =>
    SiglusPlayer.prototype.command.call(player, {path: [63, member], args, named: []});

  assert.equal(await sys(271, 1, 0), 0, 'declined end-save overwrite returns 0');
  assert.equal(asked, 1);
  assert.equal(player.endSaves.get(0).title, 'OLD', 'decline leaves the end save intact');

  assert.equal(await sys(271, 0, 0), 1, 'arg0=0 skips the prompt');
  assert.equal(asked, 1);
  assert.equal(player.endSaves.get(0).title, 'SP');

  // append_dir/name: present field wins; missing save returns empty (0x65cf60 zeroed buffer).
  assert.equal(await sys(321, 0), 'app_name', 'field-less save falls back to game append_name');
  player.quickSaves.set(0, {version: 1, appendDir: 'qdir', appendName: 'qname'});
  assert.equal(await sys(322, 0), 'qdir');
  assert.equal(await sys(323, 0), 'qname');
  assert.equal(await sys(322, 9), '', 'missing quick save returns empty append_dir');
});

test('slot swap commits both banks together or leaves both saves intact on failure', async () => {
  const store = new MemoryStore();
  const player = Object.assign(
    Object.create(SiglusPlayer.prototype),
    makeState([
      ['SAVE.CNT', '1'],
      ['QUICK_SAVE.CNT', '1'],
      ['END_SAVE.CNT', '1'],
    ]),
    {saveStore: store},
  );
  const a = {version: 1, title: 'A'};
  const b = {version: 1, title: 'B'};
  await player.writeSlot(player.saves, 0, a);
  await player.writeSlot(player.quickSaves, 0, b);
  const swap = (member, ...args) => player.command({path: [63, member], args, named: []});
  const original = await store.snapshot();
  // Simulate an IndexedDB abort as soon as the second record is changed.
  player.saveStore = {
    update: (change) =>
      store.update((records) => {
        change(records);
        if (new TextDecoder().decode(records.get('quick-saves:0')) !== JSON.stringify(b))
          throw new Error('transaction aborted');
      }),
  };
  await assert.rejects(swap(22, 0, 1), /transaction aborted/);
  assert.deepEqual(await store.snapshot(), original);
  assert.equal(player.saves.get(0), a);
  assert.equal(player.quickSaves.get(0), b);
  player.saveStore = store;
  assert.equal(await swap(22, 0, 1), 1);
  assert.equal(await swap(66, 0, 1), 1);
  assert.equal(player.saves.get(0), b);
  assert.equal(player.quickSaves.size, 0);
  assert.equal(player.endSaves.get(0), a);
  const final = await store.snapshot();
  assert.equal(final.size, 2);
  assert.deepEqual(final.get('end-saves:0'), original.get('saves:0'));
  assert.deepEqual(final.get('saves:0'), original.get('quick-saves:0'));
});

test('slot reload preserves repeating and alternating motion after multiple cycles', async (t) => {
  t.mock.method(performance, 'now', () => 1000);
  const state = makeState();
  for (const direction of ['normal', 'alternate']) {
    const time = {duration: 100, delay: 5, direction, iterations: Infinity};
    const event = {from: -10, to: 30, started: 0, time};
    const object = {...baseSaved(), offsetEvents: {x: new Map([[2, event]])}};
    const saved = JSON.parse(JSON.stringify(serializeDrawObject(object, 350)));
    const legacy = {
      ...saved,
      offsetEvents: {x: [[2, {...event, elapsed: 350, time: {...time, iterations: null}}]]},
    };
    for (const slot of [saved, legacy]) {
      const restored = await siglusDeserializeDrawObject(state, slot, true);
      const current = restored.offsetEvents.x.get(2);
      assert.equal(current.time.iterations, Infinity);
      assert.equal(current.time.direction, direction);
      assert.equal(current.to, 30);
      const next = serializeDrawObject(restored, current.started + 700);
      assert.equal(next.offsetEvents.x[0][1].elapsed, 700);
    }
  }
});

test('front-stage animations advance after load and expired motion stays out of the next save', async () => {
  const state = makeState();
  const axis = {from: 10, elapsed: 20, time: {duration: 100, delay: 0}};
  const child = {
    ...baseSaved(),
    positionEvents: {x: axis},
    scaleEvents: {y: axis},
    intEvents: [
      ['ch:69', {mode: 0, from: 1, target: 5, duration: 100, delay: 0, easing: 0, elapsed: 20}],
    ],
    horizontalMotion: {from: 2, duration: 100, delay: 0, easing: 0, elapsed: 20},
    movement: {values: [7, 100, 0, 0, 1], elapsed: 20},
    patternCycle: {count: 4, duration: 100, elapsed: 20},
  };
  const restored = await siglusDeserializeDrawObject(
    state,
    {...baseSaved(), children: [[1, child]]},
    true,
  );
  const started = restored.children.get(1).positionEvents.x.started;
  const at = (elapsed) => serializeDrawObject(restored, started + elapsed).children[0][1];
  const mid = at(60);
  for (const event of [
    mid.positionEvents.x,
    mid.scaleEvents.y,
    mid.intEvents[0][1],
    mid.horizontalMotion,
    mid.movement,
    mid.patternCycle,
  ])
    assert.ok(Math.abs(event.elapsed - 60) < 1e-6, 'elapsed must include time since restore');
  const done = at(200);
  for (const field of [
    'positionEvents',
    'scaleEvents',
    'intEvents',
    'horizontalMotion',
    'movement',
  ])
    assert.equal(done[field], undefined, field);
  assert.ok(Math.abs(done.patternCycle.elapsed - 200) < 1e-6);
  const staged = await siglusDeserializeDrawObject(state, child, false);
  assert.equal(
    serializeDrawObject(staged, staged.positionEvents.x.started + 200).positionEvents.x.elapsed,
    20,
  );
});

test('merged dialogue and voice replay cannot change a previously captured backlog', () => {
  const row = (text) => ({name: 'A', text: [{text}], voices: [{id: text.length}]});
  const first = row('first');
  const point = {id: 2};
  const state = makeState([['MESSAGE_BACK_SAVE.CNT', '2']], {backlog: [first]});
  state.historyPoints.set(first, point);
  const slot = siglusAttachHistoryToSave(state, {version: 1});
  addSiglusHistory(state, row('second'), false, 2);
  assert.deepEqual(slot.history, [row('first')]);
  assert.deepEqual(
    state.backlog[0].text.map((f) => f.text),
    ['first', 'second'],
  );
  assert.deepEqual(state.backlog[0].voices, [{id: 5}, {id: 6}]);
  assert.equal(state.historyPoints.get(state.backlog[0]), point);
});

test('save-slots: nested movies restore their frame before resuming and retain a finished wind effect', async (t) => {
  const state = makeState();
  state.game.files.set('mov/ef_wind04.omv', {});
  const calls = [];
  t.mock.method(SiglusOmvPlayback, 'open', async () => ({
    restoreFrame: async (time) => {
      await Promise.resolve();
      calls.push(time);
    },
    play: () => calls.push('play'),
  }));
  for (const [rawTime, playing, readyOnly] of [
    [3013, false, false],
    [1350, false, false],
    [820, true, true],
  ]) {
    calls.length = 0;
    const child = {
      ...baseSaved(),
      name: 'ef_wind04',
      movieMeta: {loop: false, autoFree: false, readyOnly},
      movie: {rawTime, playing},
    };
    const saved = JSON.parse(
      JSON.stringify(serializeDrawObject({...baseSaved(), children: new Map([[0, child]])})),
    );
    const restored = await siglusDeserializeDrawObject(state, saved);
    assert.ok(state.objectMovies.has(restored.children.get(0).movie));
    assert.deepEqual(calls, playing ? [rawTime, 'play'] : [rawTime]);
    calls.length = 0;
    await siglusDeserializeDrawObject(state, {
      ...baseSaved(),
      name: child.name,
      movieMeta: child.movieMeta,
    });
    assert.deepEqual(calls, readyOnly ? [] : ['play']);
  }
});

test('anchor:runtime.save_file (0x65dd70) platform_boundary: browser slots replace desktop .sav paths', async () => {
  // Native 1.1.141.3 runtime.save_file at 0x65dd70 is a Win32 local-filesystem
  // .sav path builder: it formats a path string (leaf 0x531e70) and appends it
  // to the global base at [0xae1aa8]+0x48 (0x536130/0x536410 appends ending at
  // 0x65de12). The browser runtime never builds desktop paths: slot identity
  // is the in-memory unified SAVE/QUICK/END addressing (getter 0x6b2360,
  // bounds leaf 0x660cf0), and capture bytes come from the IndexedDB-backed
  // saveStore snapshot instead of a .sav file on disk.
  const state = makeState([
    ['SAVE.CNT', '2'],
    ['QUICK_SAVE.CNT', '1'],
    ['END_SAVE.CNT', '1'],
  ]);
  state.saves.set(1, {title: 'save-1'});
  state.quickSaves.set(0, {title: 'quick-0'});
  state.endSaves.set(0, {title: 'end-0'});
  assert.deepEqual(siglusUnifiedSlot(state, 0), [state.saves, 0]);
  assert.deepEqual(siglusUnifiedSlot(state, 1), [state.saves, 1]);
  assert.deepEqual(siglusUnifiedSlot(state, 2), [state.quickSaves, 0], 'quick range follows SAVE.CNT');
  assert.deepEqual(siglusUnifiedSlot(state, 3), [state.endSaves, 0], 'end range follows quick range');
  assert.equal(siglusUnifiedSlot(state, 4), undefined, 'no desktop .sav slot exists past the unified total');
  assert.equal(siglusSaveSlot(state, 1).title, 'save-1');
  assert.equal(siglusSaveSlot(state, 2).title, 'quick-0');

  // Capture-file keys are store keys, not filesystem paths: traversal and
  // illegal characters are rejected instead of being opened as files.
  assert.equal(siglusCaptureFileKey('CAP.BMP'), 'capture:cap.bmp');
  assert.equal(siglusCaptureFileKey('sub\\dir\\Cap.PNG'), 'capture:sub/dir/cap.png');
  assert.equal(siglusCaptureFileKey('../evil.sav'), undefined, 'parent traversal is not a store key');
  assert.equal(siglusCaptureFileKey('a/../../evil.sav'), undefined);
  assert.equal(siglusCaptureFileKey('bad:name.sav'), undefined, 'illegal path characters are rejected');
  assert.equal(siglusCaptureFileKey('/absolute.sav'), undefined, 'empty leading segment is rejected');

  // Bytes resolve only through saveStore.snapshot(); a missing store or a
  // missing key yields no graphic rather than a filesystem read.
  const stored = makeState([], {
    saveStore: {
      snapshot: async () =>
        new Map([
          ['capture:cap.bmp', new Uint8Array([0x42, 0x4d])],
          ['capture:shot.png', new Uint8Array([0x89, 0x50])],
        ]),
    },
  });
  assert.deepEqual(await siglusLocalCaptureGraphic(stored, 'cap.bmp'), {
    bytes: new Uint8Array([0x42, 0x4d]),
    bmp: true,
  });
  assert.deepEqual(await siglusLocalCaptureGraphic(stored, 'SHOT.PNG'), {
    bytes: new Uint8Array([0x89, 0x50]),
    bmp: false,
  });
  assert.equal(await siglusLocalCaptureGraphic(stored, 'missing.bmp'), undefined);
  assert.equal(await siglusLocalCaptureGraphic(makeState(), 'cap.bmp'), undefined);
});

test('save-slots: a failed movie frame restore releases the decoder', async (t) => {
  const state = makeState();
  state.game.files.set('mov/wind.omv', {});
  let closed = false;
  t.mock.method(SiglusOmvPlayback, 'open', async () => ({
    restoreFrame: async () => {
      throw new Error('decode failed');
    },
    close: () => {
      closed = true;
    },
  }));
  await assert.rejects(
    siglusDeserializeDrawObject(state, {
      ...baseSaved(),
      name: 'wind',
      movieMeta: {loop: false, readyOnly: true},
      moviePlayback: {rawTime: 42, playing: false},
    }),
    /decode failed/,
  );
  assert.ok(closed);
  assert.equal(state.objectMovies.size, 0);
});
