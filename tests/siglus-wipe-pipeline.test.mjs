import assert from 'node:assert/strict';
import test from 'node:test';
import {
  runSiglusWipeCommand,
  siglusCanSkipWipe,
  siglusIsBackStagePath,
  siglusProceduralWipe,
  siglusPromoteWipeObjects,
  siglusWipe,
  siglusWipeDuration,
} from '../dist/engines/siglus/wipe-pipeline.js';
import {
  SiglusPlayer,
  siglusWipe as playerSiglusWipe,
  siglusCanSkipWipe as playerCanSkipWipe,
} from '../dist/engines/siglus/player.js';

const FULL_RANGE = {
  startOrder: 0,
  endOrder: 2147483647,
  startLayer: -2147483648,
  endLayer: 2147483647,
};
const ORDER0_RANGE = {
  startOrder: 0,
  endOrder: 0,
  startLayer: -2147483648,
  endLayer: 2147483647,
};

function makeDisplay() {
  const calls = {show: [], showSystemObjects: [], close: 0, sync: [], finish: 0, effects: []};
  return {
    calls,
    messageWindow: 0,
    finishWipe() {
      calls.finish++;
      return true;
    },
    async show(...args) {
      calls.show.push(args);
    },
    async showSystemObjects(...args) {
      calls.showSystemObjects.push(args);
    },
    closeMessage() {
      calls.close++;
    },
    syncObjectButtonGroups(groups) {
      calls.sync.push([...groups]);
    },
    setScreenEffect(state) {
      calls.effects.push(state);
    },
  };
}

function makeState(overrides = {}) {
  const state = {
    skipping: false,
    options: new Map(),
    game: {config: new Map([['MWND.ORDER', '200']])},
    display: makeDisplay(),
    controller: {signal: {aborted: false}},
    wipeKeyWaitMode: -1,
    excallAllocated: false,
    objects: [new Map(), new Map()],
    systemObjects: new Map(),
    systemBackObjects: new Map(),
    systemObjectsDirty: false,
    objectsDirty: false,
    activeGroups: new Set(),
    cancelGroups: new Set(),
    backButtonGroups: new Map(),
    decisions: new Map(),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    currentCast: ['bs1_aa01'],
    currentCastCostumes: ['01'],
    messageFaces: new Map(),
    pendingText: false,
    pageVoices: [],
    mwndWindowOverrides: new Map(),
    stageEffects: new Map(),
    systemOption(name) {
      return this.options.get(name) ?? false;
    },
    ...overrides,
  };
  return state;
}

const drawObject = (overrides = {}) => ({
  name: '',
  frames: [],
  x: 0,
  y: 0,
  visible: true,
  pattern: 0,
  transparency: 255,
  order: 0,
  layer: 0,
  ...overrides,
});

test('wipe-pipeline: re-exports from player.ts are the pipeline functions', () => {
  assert.equal(playerSiglusWipe, siglusWipe);
  assert.equal(playerCanSkipWipe, siglusCanSkipWipe);
});

test('wipe-pipeline: canSkipWipe matches native wait_wipe byte logic at 0x6b3800', () => {
  // 0x6b386b test eax,0 -> result 0; 0x6b3874 cmp eax,1 -> result 1;
  // otherwise config byte [+0x196] at 0x6b387e..0x6b3883 (SKIP_WIPE_ANIME_ONOFF).
  for (const [mode, option, expected] of [
    [0, true, false],
    [0, false, false],
    [1, true, true],
    [1, false, true],
    [-1, true, true],
    [-1, false, false],
    [7, true, true],
    [7, false, false],
  ]) {
    const state = makeState();
    state.wipeKeyWaitMode = mode;
    state.options.set('SKIP_WIPE_ANIME_ONOFF', option);
    assert.equal(siglusCanSkipWipe(state), expected, `mode=${mode} option=${option}`);
  }
  // Plain receivers without a systemOption method fall back to the
  // options map / Gameexe CONFIG lookup (player.systemOption semantics).
  const plain = {wipeKeyWaitMode: -1, options: new Map([['SKIP_WIPE_ANIME_ONOFF', true]])};
  assert.equal(siglusCanSkipWipe(plain), true);
  const fromConfig = {
    wipeKeyWaitMode: -1,
    game: {config: new Map([['CONFIG.SKIP_WIPE_ANIME.ONOFF', '1']])},
  };
  assert.equal(siglusCanSkipWipe(fromConfig), true);
  assert.equal(siglusCanSkipWipe({}), false);
});

test('wipe-pipeline: wipeDuration zeroes while skipping or NO_WIPE_ANIME is off', () => {
  const on = makeState();
  assert.equal(siglusWipeDuration(on, 500), 500);
  on.skipping = true;
  assert.equal(siglusWipeDuration(on, 500), 0, 'skipping collapses the animation');
  const noAnime = makeState();
  noAnime.options.set('NO_WIPE_ANIME_ONOFF', true);
  assert.equal(siglusWipeDuration(noAnime, 500), 0);
  assert.equal(siglusWipeDuration({}, 250), 250, 'plain receiver with no option state keeps ms');
});

test('wipe-pipeline: SiglusPlayer.prototype helpers work on plain-object receivers via .call()', () => {
  const plain = {
    wipeKeyWaitMode: 0,
    options: new Map([['SKIP_WIPE_ANIME_ONOFF', true]]),
  };
  assert.equal(SiglusPlayer.prototype.canSkipWipe.call(plain), false);
  assert.equal(SiglusPlayer.prototype.wipeDuration.call(plain, 300), 300);
  plain.skipping = true;
  assert.equal(SiglusPlayer.prototype.wipeDuration.call(plain, 300), 0);
  const mask = SiglusPlayer.prototype.proceduralWipe.call({}, 100, [0, 0]);
  assert.ok(mask && mask.values.length === 256 * 144, 'proceduralWipe builds the 256x144 raster');
});

test('wipe-pipeline: proceduralWipe caches by truncated options and evicts past 32 entries', () => {
  const state = makeState();
  const first = siglusProceduralWipe(state, 100, [0, 0]);
  assert.ok(first);
  assert.equal(siglusProceduralWipe(state, 100, [0, 0]), first, 'same key returns the cached mask');
  assert.equal(
    siglusProceduralWipe(state, 100, [0.9, 0.2]),
    first,
    'option floats truncate into the cache key (int32 cast)',
  );
  assert.equal(siglusProceduralWipe(state, 0, []), undefined, 'type 0 is the plain crossfade');
  assert.equal(siglusProceduralWipe(state, 1, []), undefined, 'type 1 is instant');
  for (let tile = 2; tile < 40; tile++) siglusProceduralWipe(state, 10, [0, tile, 0]);
  assert.ok(state.proceduralWipeMasks.size <= 32, 'cache stays bounded at 32 entries');
  assert.notEqual(
    siglusProceduralWipe(state, 100, [0, 0]),
    first,
    'the oldest entry was evicted and regenerated',
  );
});

test('wipe-pipeline: the display receives the full duration and initial elapsed time', async () => {
  const state = makeState();
  await runSiglusWipeCommand(state, 500, undefined, true, 2, FULL_RANGE, 0, 200);
  const [[, duration, , , speedMode, startTime]] = state.display.calls.show;
  assert.deepEqual({duration, speedMode, startTime}, {duration: 500, speedMode: 2, startTime: 200});
});

test('wipe-pipeline: runSiglusWipeCommand wait/non-wait lifecycle and own wipe override', async () => {
  // Wait path: awaits the run, then clears pendingWipe + key_wait_mode.
  const waited = makeState();
  let release;
  waited.wipe = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const waiting = runSiglusWipeCommand(waited, 250, undefined, true, 0, ORDER0_RANGE, 1, 200);
  assert.equal(waited.wipeKeyWaitMode, 1);
  assert.ok(waited.pendingWipe, 'run is tracked as pendingWipe');
  release();
  await waiting;
  assert.equal(waited.pendingWipe, undefined);
  assert.equal(waited.wipeKeyWaitMode, -1);

  // Non-wait path with an own `wipe` override (disc-125 start_time
  // passthrough: 0x630f54 copies [ecx+0x2c] start_time to the elapsed
  // clock [ecx+0x28] while keeping the authored duration).
  const seen = [];
  const background = makeState();
  background.wipe = async (ms, spec, speedMode, range, startTime) => {
    seen.push({ms, speedMode, range, startTime});
  };
  await runSiglusWipeCommand(background, 500, undefined, false, 2, FULL_RANGE, 0, 200);
  await background.pendingWipe?.catch(() => {});
  assert.deepEqual(seen, [{ms: 500, speedMode: 2, range: FULL_RANGE, startTime: 200}]);

  // Rejected background wipe: error is swallowed when aborted and the
  // pending slot still clears.
  const failing = makeState({
    controller: {signal: {aborted: true}},
    wipe: async () => {
      throw new Error('display gone');
    },
  });
  await runSiglusWipeCommand(failing, 100, undefined, false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(failing.pendingWipe, undefined);
  assert.equal(failing.wipeKeyWaitMode, -1);
});

test('wipe-pipeline: object promotion gates match native 0x616060 raw x86', () => {
  // Bare back entry (type 0/null, no children, no wipe_erase) never
  // replaces a wipe_copy front object, and the back slot is retained:
  // staged-copy gate 0x61610a/0x61612a, install gate 0x61613c..0x61616e.
  {
    const state = makeState();
    state.objects[0].set(1, drawObject({name: 'front', type: 2, wipeCopy: true}));
    state.objects[1].set(1, drawObject({x: 999}));
    const {nextFront, copiedIds} = siglusPromoteWipeObjects(state, ORDER0_RANGE);
    assert.equal(nextFront.get(1)?.name, 'front', 'wipe_copy front survives a bare back entry');
    assert.ok(copiedIds.has(1));
    assert.equal(state.objects[1].get(1)?.x, 999, 'inactive back slot is retained, not consumed');
  }
  // Back wipe_erase == 1 (cmp at 0x616167) installs the empty back slot
  // over a wipe_copy front inside the range: both slots clear.
  {
    const state = makeState();
    state.objects[0].set(1, drawObject({name: 'front', type: 2, wipeCopy: true}));
    state.objects[1].set(1, drawObject({wipeErase: true}));
    const {nextFront} = siglusPromoteWipeObjects(state, ORDER0_RANGE);
    assert.equal(nextFront.has(1), false, 'back wipe_erase=1 clears the front slot');
    assert.equal(state.objects[1].has(1), false, 'back slot consumed by the install');
  }
  // Outside the range, a bare wipe_erase back entry does not even stage
  // (0x61610a..0x61612a): the front object survives untouched.
  {
    const state = makeState();
    state.objects[0].set(1, drawObject({name: 'front', type: 2, order: 9}));
    state.objects[1].set(1, drawObject({wipeErase: true}));
    const {nextFront} = siglusPromoteWipeObjects(state, ORDER0_RANGE);
    assert.equal(
      nextFront.get(1)?.name,
      'front',
      'out-of-range front survives bare wipe_erase back',
    );
    assert.equal(state.objects[1].get(1)?.wipeErase, true, 'back slot retained with its flag');
  }
  // A typed back object installs over an out-of-range front (type gate
  // [esi + 0x1ac] != 0 at 0x61610a; init stores 0 at 0x5f5120).
  {
    const state = makeState();
    state.objects[0].set(1, drawObject({name: 'front', type: 2, order: 9}));
    state.objects[1].set(1, drawObject({name: 'backbg', type: 2, order: 9}));
    const {nextFront} = siglusPromoteWipeObjects(state, ORDER0_RANGE);
    assert.equal(nextFront.get(1)?.name, 'backbg');
    assert.equal(state.objects[1].has(1), false);
  }
  // Children-only back objects (type 0 with children, jg at 0x616165)
  // install over a wipe_copy front.
  {
    const state = makeState();
    state.objects[0].set(1, drawObject({name: 'front', type: 2, wipeCopy: true}));
    state.objects[1].set(
      1,
      drawObject({type: 0, children: new Map([[0, drawObject({name: 'kid', type: 2})]])}),
    );
    const {nextFront} = siglusPromoteWipeObjects(state, ORDER0_RANGE);
    assert.equal(nextFront.get(1)?.children?.get(0)?.name, 'kid');
  }
  // In-range front with no back entry clears unless wipe_copy; a typed
  // back entry with wipe_erase installs with the flag reset (native
  // clears [esi + 0x1b4] at 0x6161a3 during back re-init).
  {
    const state = makeState();
    state.objects[0].set(1, drawObject({name: 'gone', type: 2}));
    state.objects[0].set(2, drawObject({name: 'kept', type: 2, wipeCopy: true}));
    state.objects[1].set(3, drawObject({name: 'fresh', type: 2, wipeErase: true}));
    const {nextFront} = siglusPromoteWipeObjects(state, ORDER0_RANGE);
    assert.equal(nextFront.has(1), false);
    assert.equal(nextFront.get(2)?.name, 'kept');
    assert.equal(nextFront.get(3)?.name, 'fresh', 'back-only typed object installs');
    assert.equal(nextFront.get(3)?.wipeErase, false, 'installed wipe_erase flag is reset');
  }
});

test('wipe-pipeline: siglusWipe promotes groups/frame actions/effects and closes mwnd by range', async () => {
  const state = makeState({
    game: {config: new Map([['MWND.ORDER', '2']])},
  });
  state.objects[0].set(7, drawObject({name: 'front7', type: 2, order: 0, layer: 0}));
  state.objects[1].set(
    7,
    drawObject({name: 'back7', type: 2, order: 0, layer: 0, button: {id: 1, group: 5}}),
  );
  state.backButtonGroups.set(5, true);
  state.decisions.set(5, 9);
  const counter = {start: 0, from: 0};
  state.frameActions.set('37.2.-1.7', {
    path: [37, 2, -1, 7],
    scene: 'main',
    command: 'x',
    args: [],
    endTime: 100,
    realTime: false,
    started: 0,
    modalFront: false,
  });
  state.frameActionCounters.set('37.2.-1.7', counter);
  state.frameActions.set('38.2.-1.7', {
    path: [38, 2, -1, 7],
    scene: 'main',
    command: 'y',
    args: [],
    endTime: 100,
    realTime: false,
    started: 0,
    modalFront: false,
  });
  state.stageEffects.set('37.0', {props: new Map([[3, 180]]), events: new Map()});
  state.stageEffects.set('38.0', {props: new Map([[3, 50]]), events: new Map()});
  state.pendingText = true;
  state.pageVoices = [42];

  // Sprite-range wipe (order 0..0) leaves MWND at order 2 open
  // (0x616060 range test vs MWND.ORDER), still promotes everything else.
  await siglusWipe(state, 250, undefined, 0, ORDER0_RANGE);
  assert.equal(state.objects[0].get(7)?.name, 'back7');
  assert.equal(state.objects[1].size, 0, 'back page consumed');
  assert.ok(state.activeGroups.has(5) && state.cancelGroups.has(5), 'back group promoted');
  assert.equal(state.decisions.has(5), false, 'stale decision dropped');
  assert.equal(state.frameActions.has('38.2.-1.7'), true, 'back frame action promoted to front');
  assert.equal(state.frameActions.get('38.2.-1.7')?.command, 'x');
  assert.equal(state.frameActionCounters.get('38.2.-1.7'), counter, 'counter follows promotion');
  assert.equal(
    state.stageEffects.get('38.0')?.props.get(3),
    180,
    'back effect promoted 37. -> 38.',
  );
  assert.equal(state.stageEffects.has('37.0'), false);
  assert.equal(state.display.calls.close, 0, 'mwnd outside range stays open');
  assert.equal(state.pendingText, true);
  assert.deepEqual(state.currentCast, [], 'cast cleared by the wipe');
  assert.equal(state.display.calls.show.length, 1);
  assert.equal(state.display.calls.show[0][1], 250, 'authored duration reaches display.show');

  // Full-range wipe closes the message window and clears pending text.
  state.objects[0].set(8, drawObject({name: 'front8', type: 2}));
  state.messageFaces.set(0, new Map([[0, drawObject({name: 'face'})]]));
  await siglusWipe(state, 0, undefined, 0, FULL_RANGE);
  assert.equal(state.display.calls.close, 1, 'mwnd inside range closes');
  assert.equal(state.pendingText, false);
  assert.deepEqual(state.pageVoices, []);
  assert.equal(state.messageFaces.has(0), false);
});

test('wipe-pipeline: EXCALL wipe preserves out-of-range system objects (0x6b3757 -> 0x616060)', async () => {
  const state = makeState({excallAllocated: true});
  state.systemObjects = new Map([
    [1, drawObject({name: 'sys_in', type: 2, order: 0, layer: 0})],
    [2, drawObject({name: 'sys_out', type: 2, order: 9, layer: 0})],
  ]);
  state.systemBackObjects = new Map([[1, drawObject({name: 'sys_back', type: 2, order: 0})]]);
  state.frameActions.set('65.2.2.-1.2.7', {
    path: [65, 2, 2, -1, 2, 7],
    scene: 'main',
    command: 'z',
    args: [],
    endTime: 100,
    realTime: false,
    started: 0,
    modalFront: false,
  });
  await siglusWipe(state, 100, undefined, 0, ORDER0_RANGE);
  const shown = [...state.display.calls.showSystemObjects[0][0]].map((o) => o.name).sort();
  assert.deepEqual(shown, ['sys_back', 'sys_out'], 'in-range installs back, out-of-range survives');
  assert.equal(state.display.calls.show.length, 0, 'EXCALL wipe does not touch the main stage');
  assert.equal(state.frameActions.has('65.1.2.-1.2.7'), true, '65.2.2.-1 promotes to 65.1.2.-1');
  assert.equal(state.frameActions.has('65.2.2.-1.2.7'), false);
  assert.equal(state.systemBackObjects.size, 0);
});

test('wipe-pipeline: siglusIsBackStagePath roots', () => {
  assert.equal(siglusIsBackStagePath([37, 2, -1, 1]), true);
  assert.equal(siglusIsBackStagePath([65, 2, 4, -1, 0]), true);
  assert.equal(siglusIsBackStagePath([38, 2, -1, 1]), false);
  assert.equal(siglusIsBackStagePath([65, 1, 4, -1, 0]), false);
  assert.equal(siglusIsBackStagePath([]), false);
});

test('ranged wipes promote only the staged sprites of included message windows', async () => {
  const staged = drawObject({name: 'incoming'});
  const state = makeState({
    messageObjects: new Map([[0, new Map([[3, drawObject({name: 'old'})]])]]),
    backMessageObjects: new Map([[0, new Map([[3, staged]])]]),
    messageObjectsDirty: false,
  });
  await siglusWipe(state, 0, undefined, 0, ORDER0_RANGE);
  assert.equal(state.messageObjects.get(0).get(3).name, 'old');
  assert.equal(state.backMessageObjects.get(0).get(3), staged);
  await siglusWipe(state, 0, undefined, 0, FULL_RANGE);
  assert.equal(state.messageObjects.get(0).get(3).name, 'incoming');
  assert.notEqual(state.messageObjects.get(0).get(3), staged);
  assert.equal(state.backMessageObjects.size, 0);
  assert.equal(state.messageObjectsDirty, true);
});
