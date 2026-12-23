import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {
  siglusReadLocalFlags,
  siglusOpenSaveStore,
  siglusWriteSlot,
  siglusFlushReadFlags,
  siglusScheduleReadFlagsFlush,
  siglusRestoreCastCostumes,
} from '../dist/engines/siglus/save-restore.js';
import {IndexedDbStore, MemoryStore} from '../dist/platform/store.js';
import {siglusRevealRun} from '../dist/engines/siglus/player-bootstrap.js';
import {
  siglusTimewaitCommand,
  siglusScriptCommand,
} from '../dist/engines/siglus/system-commands.js';
import {tickSiglusFrameActions} from '../dist/engines/siglus/frame-actions.js';
import {
  siglusSetClockPaused,
  siglusGameNow,
  siglusScheduleClockDeadline,
} from '../dist/engines/siglus/clock.js';

function storage(t, mock) {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {configurable: true, value: mock});
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'localStorage', old);
    else delete globalThis.localStorage;
  });
  return t.mock.method(console, 'warn', () => {});
}

function playerState() {
  return {
    controller: new AbortController(),
    game: {saveKey: 'synthetic'},
    saves: new Map(),
    quickSaves: new Map(),
    endSaves: new Map(),
    readFlags: new Map([['scene', new Set([3])]]),
    readFlagsDirty: true,
  };
}

test('quota failure leaves read flags retryable and cannot prevent player disposal', async (t) => {
  const warn = storage(t, {
    setItem() {
      throw new DOMException('Simulated quota', 'QuotaExceededError');
    },
  });
  const closed = [];
  const state = {
    ...playerState(),
    flushReadFlags: SiglusPlayer.prototype.flushReadFlags,
    persistPlayTime: SiglusPlayer.prototype.persistPlayTime,
    playTimeStartedAt: 0,
    playTimeBase: 0n,
    pcmEvents: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    pendingButtonCalls: [],
    root: {dataset: {}},
    movies: {close: () => closed.push('movie')},
    saveStore: {close: () => closed.push('db')},
    display: {dispose: () => closed.push('display')},
    audio: {dispose: () => closed.push('audio')},
  };
  await SiglusPlayer.prototype.dispose.call(state);
  await SiglusPlayer.prototype.dispose.call(state);
  assert.equal(state.controller.signal.aborted, true);
  assert.equal(state.readFlagsDirty, true);
  assert.deepEqual(closed, ['movie', 'db', 'display', 'audio']);
  assert.equal(warn.mock.callCount(), 2);
  for (const call of warn.mock.calls) assert.equal(call.arguments[1].name, 'QuotaExceededError');
});

test('a failed background flush does not loop and the next flush persists the full set', (t) => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const state = playerState();
  const warn = storage(t, {
    setItem() {
      throw new Error('offline');
    },
  });
  siglusScheduleReadFlagsFlush(state);
  t.mock.timers.tick(5000);
  assert.equal(state.readFlagsDirty, true);
  assert.equal(warn.mock.callCount(), 1);
  const writes = [];
  localStorage.setItem = (key, value) => writes.push([key, JSON.parse(value)]);
  state.readFlags.get('scene').add(4);
  siglusFlushReadFlags(state);
  assert.deepEqual(writes, [['synthetic:read', [['scene', [3, 4]]]]]);
  assert.equal(state.readFlagsDirty, false);
});

const bytes = (text) => new TextEncoder().encode(text);
const slot = {
  version: 1,
  title: 'probe',
  vm: {frames: [], globals: []},
  stage: [],
  message: {text: []},
  cast: [],
};
test('invalid UTF-8, JSON, schema and future slots are isolated and recoverable on reuse', async (t) => {
  const warn = storage(t, {getItem: () => null});
  const store = new MemoryStore();
  await store.update((records) => {
    records.set('saves:0', bytes('{'));
    records.set('saves:1', bytes(JSON.stringify(slot)));
    records.set('quick-saves:0', new Uint8Array([255]));
    records.set('quick-saves:1', bytes('null'));
    records.set('end-saves:0', bytes('{"version":2}'));
    records.set('saves:2', bytes('{"version":1}'));
    records.set('recovery:saves:0:0', bytes('original'));
  });
  t.mock.method(IndexedDbStore, 'open', async () => store);
  const state = playerState();
  await siglusOpenSaveStore(state);
  assert.deepEqual([...state.saves], [[1, slot]]);
  assert.equal(state.quickSaves.size + state.endSaves.size, 0);
  assert.equal(warn.mock.callCount(), 5);
  assert.deepEqual((await store.snapshot()).get('saves:0'), bytes('{'));
  await siglusWriteSlot(state, state.saves, 0, slot);
  const saved = await store.snapshot();
  assert.deepEqual(saved.get('recovery:saves:0:0'), bytes('original'));
  assert.deepEqual(saved.get('recovery:saves:0:1'), bytes('{'));
  assert.deepEqual(state.saves.get(0), slot);
});

test('malformed legacy data survives migration and cannot clobber a newer slot', async (t) => {
  const store = new MemoryStore();
  const old = new Map([
    ['synthetic:saves', '{'],
    [
      'synthetic:quick-saves',
      JSON.stringify([
        [1, slot],
        [2, slot],
      ]),
    ],
  ]);
  storage(t, {getItem: (k) => old.get(k) ?? null, removeItem: (k) => old.delete(k)});
  t.mock.method(IndexedDbStore, 'open', async () => store);
  await store.update((records) => {
    records.set('quick-saves:2', bytes(JSON.stringify({...slot, title: 'newer'})));
  });
  const state = playerState();
  await siglusOpenSaveStore(state);
  assert.equal(old.get('synthetic:saves'), '{');
  assert.equal(state.quickSaves.get(1).title, 'probe');
  assert.equal(state.quickSaves.get(2).title, 'newer');
});

test('aborting migration keeps the only legacy copy and a second boot can retry', async (t) => {
  const store = new MemoryStore();
  const old = new Map([['synthetic:slot', JSON.stringify(slot)]]);
  storage(t, {getItem: (k) => old.get(k) ?? null, removeItem: (k) => old.delete(k)});
  t.mock.method(IndexedDbStore, 'open', async () => store);
  const update = store.update.bind(store);
  const fault = t.mock.method(store, 'update', (change) =>
    update((rows) => {
      change(rows);
      throw new DOMException('Simulated quota', 'QuotaExceededError');
    }),
  );
  const first = playerState();
  await siglusOpenSaveStore(first);
  assert.equal(first.saves.size, 0);
  assert.equal((await store.snapshot()).size, 0);
  assert.equal(old.get('synthetic:slot'), JSON.stringify(slot));
  fault.mock.restore();
  const second = playerState();
  await siglusOpenSaveStore(second);
  assert.deepEqual(second.saves.get(0), slot);
  assert.equal(old.size, 0);
});

test('a current save with an empty costume map does not trigger legacy stage initialization', async () => {
  let calls = 0;
  const state = {
    game: {pack: {propertyNames: ['$cha_dress']}},
    stageProperties: new Map(),
    runOriginalCommand: async () => calls++,
  };
  await siglusRestoreCastCostumes(state, {...slot, stageCostumesStored: true});
  assert.equal(calls, 0);
  await siglusRestoreCastCostumes(state, slot);
  assert.equal(calls, 1);
});

function timeline() {
  let raw = 1000;
  const display = {
    webglNow: () => raw,
    setScenePaused(v) {
      siglusSetClockPaused(this, v);
    },
  };
  return {
    display,
    advance(ms) {
      raw += ms;
    },
  };
}

for (const asyncMode of [false, true])
  test('text reveal freezes and resumes at the next glyph, async=' + asyncMode, async (t) => {
    t.mock.timers.enable({apis: ['setTimeout']});
    const {display, advance} = timeline();
    const shown = [];
    display.appendRun = (first) => {
      shown.push(first);
      return {reveal: (text) => shown.push(text)};
    };
    const state = {
      controller: new AbortController(),
      skipping: false,
      showMessageControls() {},
      display,
      delay: SiglusPlayer.prototype.delay,
    };
    const task = siglusRevealRun(state, 'ABC', [...'ABC'], 20, asyncMode);
    display.setScenePaused(true);
    advance(5000);
    t.mock.timers.tick(5000);
    await Promise.resolve();
    assert.deepEqual(shown, ['A']);
    assert.equal(siglusGameNow(display), 1000);
    display.setScenePaused(false);
    advance(20);
    t.mock.timers.tick(20);
    await Promise.resolve();
    assert.deepEqual(shown, ['A', 'AB']);
    advance(20);
    t.mock.timers.tick(20);
    await task;
    assert.deepEqual(shown, ['A', 'AB', 'ABC']);
    assert.equal(state.wait, undefined);
    assert.equal(state.finishAsyncReveal, undefined);
  });

test('already due game deadlines defer on pause; real-time deadlines do not', (t) => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {display} = timeline();
  display.setScenePaused(true);
  const calls = [];
  siglusScheduleClockDeadline(display, 0, () => calls.push('game'));
  siglusScheduleClockDeadline(display, 0, () => calls.push('real'), true);
  t.mock.timers.tick(20);
  assert.deepEqual(calls, ['real']);
  display.setScenePaused(false);
  t.mock.timers.tick(20);
  assert.deepEqual(calls, ['real', 'game']);
});

test('script time_stop permits a timed wait with a frozen stage action to reach resume', async () => {
  const {display, advance} = timeline();
  let ticks = 0,
    elapsed = 0;
  const state = {
    display,
    skipping: false,
    get needsFrameTick() {
      return this.frameActions.size > 0 && !this.tickingFrameActions;
    },
    frameActions: new Map([['79', {path: [79], realTime: false, endTime: -1}]]),
    frameActionCounters: new Map(),
    async tickFrameActions() {
      ticks++;
      await tickSiglusFrameActions(this);
    },
    async delay(ms) {
      advance(ms);
      elapsed += ms;
      assert.ok(ticks < 20, 'VM failed to reach resume');
      return 0;
    },
  };
  const cmd = (path, n) => ({path, args: [n], named: []});
  siglusScriptCommand(state, 66, cmd([64, 66], 1));
  await siglusTimewaitCommand(state, false, cmd([54], 50));
  assert.equal(elapsed, 50);
  assert.equal(siglusGameNow(display), 1000);
  assert.equal(state.frameActions.size, 1);
  siglusScriptCommand(state, 66, cmd([64, 66], 0));
  advance(10);
  assert.equal(siglusGameNow(display), 1010);
});

test('a broken flag table cannot hide valid rows in another table', (t) => {
  const records = {
    'game:read': '[["scene",[2]],null,["bad",7]]',
    'game:system': '{',
    'game:gallery': '[[1,9]]',
  };
  const warn = storage(t, {getItem: (key) => records[key]});
  const read = new Map(),
    system = new Map(),
    gallery = new Map();
  siglusReadLocalFlags('game', read, system, gallery);
  assert.deepEqual([...read], [['scene', new Set([2])]]);
  assert.deepEqual([...gallery], [[1, 9]]);
  assert.equal(system.size, 0);
  assert.equal(warn.mock.callCount(), 1);
});
