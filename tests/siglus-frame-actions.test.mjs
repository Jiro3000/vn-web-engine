import assert from 'node:assert/strict';
import test from 'node:test';
import {
  captureSiglusFrameActions,
  clearSiglusObjectFrameActions,
  endSiglusFrameAction,
  executeSiglusCounterCommand,
  runSiglusFrameActionEnd,
  siglusFrameActionCounter,
  siglusFrameActionKey,
  siglusFrameActionState,
  siglusIsFrameActionEnding,
  startSiglusFrameAction,
  tickSiglusFrameActions,
} from '../dist/engines/siglus/frame-actions.js';
import {
  SiglusPlayer,
  siglusFrameActionKey as playerFrameActionKey,
} from '../dist/engines/siglus/player.js';

function makePack() {
  const sceneCommands = {
    main: ['cb', 'local_cb'],
    _anim: ['update'],
  };
  return {
    commandNames: ['cb', 'update'],
    commandScenes: [0, 0, 0, 0],
    sceneNames: ['main', '_anim'],
    scene: (name) => ({commandNames: sceneCommands[name] ?? []}),
  };
}

function makeState(overrides = {}) {
  const calls = [];
  const state = {
    frameActions: new Map(),
    frameActionCounters: new Map(),
    endingFrameActions: new Set(),
    systemCallDepth: 0,
    game: {pack: makePack(), config: new Map()},
    vm: {
      canSuspend: true,
      callScene: async (scene, command, params) => {
        calls.push({
          scene,
          command,
          params,
          isEnd: siglusIsFrameActionEnding(state, params[0]),
          counter: siglusFrameActionCounter(state, params[0], 1, []),
          depth: state.mainFrameActionDepth,
        });
      },
    },
    calls,
    ...overrides,
  };
  return state;
}

function addAction(
  state,
  path,
  {endTime = -1, realTime = false, command = 'cb', args = [], scene = 'main'} = {},
) {
  const key = siglusFrameActionKey(state, path);
  const action = {
    path: [...path],
    scene,
    command,
    args: [...args],
    endTime,
    realTime,
    started: performance.now(),
    modalFront: key.startsWith('modal:'),
  };
  state.frameActions.set(key, action);
  state.frameActionCounters.set(key, {start: action.started, from: 0});
  return {key, action};
}

test('frame-actions: key joins path segments and applies modal: prefix only for 38/53/79 under modal front objects', () => {
  const plain = makeState();
  assert.equal(siglusFrameActionKey(plain, [79]), '79');
  assert.equal(siglusFrameActionKey(plain, [38, 2, -1, 10, 115, -1, 0]), '38.2.-1.10.115.-1.0');
  assert.equal(siglusFrameActionKey(plain, [65, 1, 53, -1, 0]), '65.1.53.-1.0');

  const modal = makeState({modalFrontObjects: new Map()});
  assert.equal(siglusFrameActionKey(modal, [79]), 'modal:79');
  assert.equal(siglusFrameActionKey(modal, [53, -1, 2]), 'modal:53.-1.2');
  assert.equal(siglusFrameActionKey(modal, [38, 2, -1, 1]), 'modal:38.2.-1.1');
  // Back-stage (37) and EXCALL (65) roots never take the modal prefix.
  assert.equal(siglusFrameActionKey(modal, [37, 2, -1, 1]), '37.2.-1.1');
  assert.equal(siglusFrameActionKey(modal, [65, 1, 79]), '65.1.79');
});

test('frame-actions: start resolves global then scene-local commands (0x56064f lookup gate) and folds ASCII case', async () => {
  const state = makeState();
  // Global table hit: callback scene comes from commandScenes, name ASCII-folded (0x6bbaf0).
  await startSiglusFrameAction(state, [79], 'main', 500, 'CB', [7], false);
  const stored = state.frameActions.get('79');
  assert.equal(stored.command, 'cb');
  assert.equal(stored.scene, 'main');
  assert.deepEqual(stored.args, [7]);
  assert.equal(stored.endTime, 500);
  assert.equal(stored.realTime, false);
  assert.deepEqual(state.frameActionCounters.get('79').from, 0);

  // Scene-local hit: not in the global table, resolves through the passed scene.
  await startSiglusFrameAction(state, [53, -1, 0], 'main', -1, 'LOCAL_CB', [], true);
  const local = state.frameActions.get('53.-1.0');
  assert.equal(local.command, 'local_cb');
  assert.equal(local.scene, 'main');
  assert.equal(local.realTime, true);

  // Lookup miss (0x560654 jns): previous action and counter untouched, unhandled bucket recorded.
  const before = state.frameActions.get('79');
  const counterBefore = state.frameActionCounters.get('79');
  state.unhandledCommands = new Map();
  await startSiglusFrameAction(state, [79], 'main', 1000, 'no_such_cmd_xyz', [], false);
  assert.equal(state.frameActions.get('79'), before);
  assert.equal(state.frameActionCounters.get('79'), counterBefore);
  assert.equal(state.calls.length, 0, 'no end callback fires on a lookup miss');
  const recorded = [...state.unhandledCommands.entries()];
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0][1].count, 1);
});

test('frame-actions: overwriting runs the previous end_action first (0x5d0454 -> 0x5cfff0(1) -> 0x5d0090)', async () => {
  const state = makeState();
  await startSiglusFrameAction(state, [79], 'main', 500, 'cb', [1], false);
  await startSiglusFrameAction(state, [79], 'main', -1, 'cb', [2], false);
  assert.equal(state.calls.length, 1);
  assert.equal(
    state.calls[0].isEnd,
    1,
    'is_end_action byte +0x2c8 is 1 during the end callback (0x5d00eb)',
  );
  assert.equal(state.calls[0].counter, 500, 'counter pinned to endTime via 0x5c9290 (0x5d0102)');
  assert.deepEqual(state.calls[0].params, [[79], 1]);
  assert.equal(
    state.frameActions.get('79').args[0],
    2,
    'replacement action stored after the end callback',
  );
  assert.equal(
    siglusIsFrameActionEnding(state, [79]),
    0,
    'is_end_action cleared after the callback (0x5d0117)',
  );
});

test('frame-actions: end pin inverse-maps through an active frame range (0x5c9290 idiv @0x5c92d0)', async () => {
  const state = makeState();
  // Loop range from=0,to=3,duration=10 with endTime=1: native pin stores
  // elapsed = idiv(10 * 1, 3) = 3 (0x5c92cc imul / 0x5c92d0 idiv), so the
  // 0x5c91e0 loop get inside the callback is cvtt(3 * 3 / 10) = 0, not 1.
  const {key} = addAction(state, [79], {endTime: 1});
  state.frameActionCounters.set(key, {
    start: performance.now() - 5000,
    from: 0,
    range: {to: 3, duration: 10, loop: true},
  });
  await endSiglusFrameAction(state, [79]);
  assert.equal(state.calls.length, 1);
  assert.equal(state.calls[0].counter, 0, 'loop range pin observes the inverse-mapped get value');
  assert.equal(
    state.frameActionCounters.has(key),
    false,
    'counter slot cleared after the end callback (0x5cfff0 zeroes +0x2c4)',
  );

  // Non-loop range from=0,to=100,duration=1000 with endTime=33:
  // pin elapsed = idiv(1000 * 33, 100) = 330, get = cvtt(330 * 100 / 1000) = 33.
  const second = makeState();
  const {key: key2} = addAction(second, [79], {endTime: 33});
  second.frameActionCounters.set(key2, {
    start: performance.now() - 5000,
    from: 0,
    range: {to: 100, duration: 1000},
  });
  await endSiglusFrameAction(second, [79]);
  assert.equal(second.calls[0].counter, 33);
});

test('frame-actions: explicit end with endTime=-1 pins counter 0; ending an inactive action is a silent clear', async () => {
  const state = makeState();
  addAction(state, [79], {endTime: -1});
  await endSiglusFrameAction(state, [79]);
  assert.equal(state.calls.length, 1);
  assert.equal(state.calls[0].counter, 0, 'endTime -1 pins 0 (cmove at 0x5d00fc)');
  assert.equal(state.frameActions.size, 0);

  // Inactive end (scene index -1 at 0x5d0090 0x5d00f2 js path): no callback, orphan counter dropped.
  const orphan = makeState();
  orphan.frameActionCounters.set('79', {start: performance.now(), from: 42});
  await endSiglusFrameAction(orphan, [79]);
  assert.equal(orphan.calls.length, 0);
  assert.equal(orphan.frameActionCounters.has('79'), false);
});

test('frame-actions: run end honors the vm suspend gate and still clears slot + counter', async () => {
  const state = makeState({
    vm: {
      canSuspend: false,
      callScene: async () => {
        throw new Error('must not run');
      },
    },
  });
  const {key, action} = addAction(state, [79], {endTime: 10});
  await runSiglusFrameActionEnd(state, key, action);
  assert.equal(state.frameActions.has(key), false);
  assert.equal(state.frameActionCounters.has(key), false);
  assert.equal(siglusIsFrameActionEnding(state, [79]), 0);
});

test('frame-actions: capture skips modal/EXCALL/no-save objects and offsets clocks (0x5d0130)', () => {
  const state = makeState({noSaveObjectIds: new Set([12])});
  const now = performance.now();
  const keep = addAction(state, [38, 2, -1, 4, 52], {args: [1]});
  keep.action.started = now - 300;
  state.frameActionCounters.set(keep.key, {
    start: now - 250,
    from: 5,
    pausedAt: now - 100,
    range: {to: 9, duration: 90},
  });
  addAction(state, [65, 1, 79], {}); // EXCALL actions are not story-saved
  const modal = addAction(state, [79], {});
  state.frameActions.get(modal.key).modalFront = true;
  addAction(state, [38, 2, -1, 12, 52], {}); // no-save object id

  const saved = captureSiglusFrameActions(state, now);
  assert.deepEqual(
    saved.map((entry) => entry.path),
    [[38, 2, -1, 4, 52]],
  );
  assert.equal(saved[0].elapsed, 300);
  assert.equal(saved[0].counter.from, 5);
  assert.ok(Math.abs(saved[0].counter.start - -250) < 1e-6);
  assert.ok(Math.abs(saved[0].counter.pausedAt - -100) < 1e-6);
  assert.deepEqual(saved[0].counter.range, {to: 9, duration: 90});
  saved[0].counter.range.to = 999;
  assert.equal(state.frameActionCounters.get(keep.key).range.to, 9, 'saved range is a copy');

  assert.equal(captureSiglusFrameActions(makeState(), now), undefined);
});

test('frame-actions: tick expires before normal callbacks (0x6311cc/0x631210 expiry pass precedes the callback pass)', async () => {
  const state = makeState();
  // A (normal) is inserted first; B expires. Native ordering still ends B first.
  addAction(state, [53, -1, 0], {command: 'update', scene: '_anim', args: ['a']});
  const expired = addAction(state, [79], {endTime: 100, args: ['b']});
  const counter = state.frameActionCounters.get(expired.key);
  counter.start = performance.now() - 500; // counter-get 500 >= endTime 100

  await tickSiglusFrameActions(state);
  assert.deepEqual(
    state.calls.map((call) => [call.command, call.isEnd]),
    [
      ['cb', 1],
      ['update', 0],
    ],
    'end_action for the expired action lands before the surviving normal callback',
  );
  assert.equal(state.frameActions.has(expired.key), false);
  assert.equal(state.frameActions.has('53.-1.0'), true);
  assert.equal(state.tickingFrameActions, false, 'reentrancy guard released after tick');
});

test('frame-actions: tick gates on time_stop/excall allocation and sets callback depth (0x622e70/0x625c10)', async () => {
  const state = makeState({timeStopped: true, systemCallDepth: 3});
  addAction(state, [79], {args: ['frozen']});
  addAction(state, [53, -1, 1], {realTime: true, args: ['real']});
  addAction(state, [65, 1, 79], {args: ['excall']});
  await tickSiglusFrameActions(state);
  assert.deepEqual(
    state.calls.map((call) => call.params.at(-1)),
    ['real'],
    'only the real-time action ticks under time_stop while EXCALL is unallocated',
  );
  assert.equal(state.calls[0].depth, 3, 'normal callback runs at systemCallDepth (0x5c8080 page)');
  assert.equal(state.mainFrameActionDepth, undefined, 'previous depth restored after tick');

  state.excallAllocated = true;
  state.calls.length = 0;
  await tickSiglusFrameActions(state);
  assert.deepEqual(
    state.calls.map((call) => call.params.at(-1)),
    ['real', 'excall'],
  );
  assert.equal(
    state.calls.at(-1).depth,
    undefined,
    'EXCALL callbacks run with no main-stage depth',
  );

  // Reentrancy guard: a tick already in flight suppresses nested ticks.
  state.tickingFrameActions = true;
  state.calls.length = 0;
  await tickSiglusFrameActions(state);
  assert.equal(state.calls.length, 0);
});

test('frame-actions: expiry compares the counter-get value, not wall-clock (0x5c91e0 at 0x6311cc)', async () => {
  const state = makeState();
  const {key, action} = addAction(state, [79], {endTime: 500});
  const counter = state.frameActionCounters.get(key);
  counter.start = performance.now() - 600; // wall elapsed exceeds endTime...
  counter.pausedAt = counter.start; // ...but the counter is stopped at 0
  action.started -= 600;
  await tickSiglusFrameActions(state);
  assert.equal(state.frameActions.has(key), true, 'paused counter never expires on wall time');
  assert.equal(state.calls.at(-1).isEnd, 0, 'normal callback still runs');

  // Resume and set the counter past endTime: expires on the counter value.
  delete counter.pausedAt;
  counter.start = performance.now() - 6000;
  await tickSiglusFrameActions(state);
  assert.equal(state.frameActions.has(key), false);
  assert.equal(state.calls.at(-1).isEnd, 1);
  assert.equal(state.calls.at(-1).counter, 500, 'expiry pin is endTime (0x5d0090)');
});

test('frame-actions: tick passes owner refs for 52/115.-1.<ch> and bare refs for globals', async () => {
  const state = makeState();
  addAction(state, [38, 2, -1, 9, 52], {args: [41]});
  addAction(state, [38, 2, -1, 9, 115, -1, 2], {args: [42]});
  addAction(state, [79], {args: [43]});
  await tickSiglusFrameActions(state);
  const byLastArg = new Map(state.calls.map((call) => [call.params.at(-1), call.params]));
  assert.deepEqual(byLastArg.get(41), [[38, 2, -1, 9, 52], [38, 2, -1, 9], 41]);
  assert.deepEqual(byLastArg.get(42), [[38, 2, -1, 9, 115, -1, 2], [38, 2, -1, 9], 42]);
  assert.deepEqual(byLastArg.get(43), [[79], 43]);
});

test('frame-actions: unresolvable tick callbacks are skipped but the action survives', async () => {
  const state = makeState();
  addAction(state, [79], {command: 'ghost_cmd'});
  await tickSiglusFrameActions(state);
  assert.equal(state.calls.length, 0);
  assert.equal(state.frameActions.has('79'), true);
});

test('frame-actions: counter members incl. loop wrap, pause/resume, and check_active on an inactive slot (0x560090/0x5603bb)', (t) => {
  const state = makeState();
  const now = 2000;
  // A real clock can cross the next integer tick between setup and the read.
  t.mock.method(performance, 'now', () => now);
  // start_frame_loop (12): from=0,to=3,duration=10; elapsed 1096.7 truncates (0x5c9213 q, 0x5c9249 idiv wrap).
  state.frameActionCounters.set('79', {
    start: now - 1096.7,
    from: 0,
    range: {to: 3, duration: 10, loop: true},
  });
  assert.equal(siglusFrameActionCounter(state, [79], 1, []), 1);
  assert.equal(
    siglusFrameActionCounter(state, [79], 14, []),
    1,
    'loop frame counter stays check_active forever',
  );

  // check_active follows the started byte alone (0x5603bb): a counter started
  // on a slot with no running frame_action still reports active.
  assert.equal(state.frameActions.has('79'), false);
  siglusFrameActionCounter(state, [79], 3, []); // start
  assert.equal(siglusFrameActionCounter(state, [79], 14, []), 1);
  siglusFrameActionCounter(state, [79], 4, []); // stop (0x56021b clears +0xa0)
  assert.equal(siglusFrameActionCounter(state, [79], 14, []), 0);
  const stoppedValue = siglusFrameActionCounter(state, [79], 1, []);
  siglusFrameActionCounter(state, [79], 5, []); // resume retains the stopped value
  assert.equal(siglusFrameActionCounter(state, [79], 1, []), stoppedValue);

  // set on an unstarted counter stores the value but stays stopped (audit pin).
  const fresh = new Map();
  assert.equal(executeSiglusCounterCommand(fresh, 0, 0, [500]), 0);
  assert.equal(
    executeSiglusCounterCommand(fresh, 0, 14, []),
    0,
    'counter.set on unstarted counter must stay stopped',
  );
  assert.equal(executeSiglusCounterCommand(fresh, 0, 1, []), 500);

  // check_value (7) and reset (2).
  assert.equal(siglusFrameActionCounter(state, [79], 7, [0]), 1);
  assert.equal(siglusFrameActionCounter(state, [79], 2, []), 0);
  assert.equal(siglusFrameActionCounter(state, [79], 1, []), 0);
  assert.equal(siglusFrameActionCounter(state, [79], 14, []), 0);
});

test('frame-actions: clearObjectFrameActions removes the object prefix incl. orphan counters, sparing siblings', () => {
  const state = makeState();
  addAction(state, [38, 2, -1, 1, 52], {});
  addAction(state, [38, 2, -1, 1, 115, -1, 0], {});
  addAction(state, [38, 2, -1, 10, 52], {});
  state.frameActionCounters.set('38.2.-1.1.115.-1.7', {start: performance.now(), from: 3}); // orphan counter
  clearSiglusObjectFrameActions(state, [38, 2, -1, 1]);
  assert.deepEqual(
    [...state.frameActions.keys()],
    ['38.2.-1.10.52'],
    'prefix boundary spares object 10',
  );
  assert.equal(state.frameActionCounters.has('38.2.-1.1.115.-1.7'), false);
  assert.equal(state.frameActionCounters.has('38.2.-1.10.52'), true);
});

test('frame-actions: message button state gates (hidden/disabled/enabled) from raw fields', () => {
  const state = makeState({
    mwndBtnTouchEnabled: true,
    disabledMessageButtons: new Set([9]),
    autoEnabled: false,
    readSkipEnabled: false,
    lastKoeNo: -1,
    quickSaves: new Map(),
    game: {
      pack: makePack(),
      config: new Map([
        ['CONFIG_SCENE', '"main"'],
        ['QUICK_SAVE.CNT', '0'],
      ]),
    },
  });
  const btn = (over) => ({id: 1, sound: 0, ...over});
  // hidden: authored state mismatches the live toggle / global switch slot.
  assert.equal(siglusFrameActionState(state, btn({type: 'auto_mode', state: 1}), false), 'hidden');
  assert.equal(
    siglusFrameActionState(
      state,
      btn({type: 'global_switch', state: 1, slot: 3, call: 'x'}),
      false,
    ),
    'hidden',
  );
  state.game.config.set('CONFIG.GLOBAL_EXTRA_SWITCH.003.ONOFF', '1');
  assert.equal(
    siglusFrameActionState(
      state,
      btn({type: 'global_switch', state: 1, slot: 3, call: 'x'}),
      false,
    ),
    'enabled',
  );
  // disabled: touch off, per-button disable, read-skip (except read_skip itself).
  assert.equal(
    siglusFrameActionState(state, btn({type: 'none', call: 'x', id: 9}), false),
    'disabled',
  );
  assert.equal(siglusFrameActionState(state, btn({type: 'none', call: 'x'}), true), 'disabled');
  state.pageAlreadyRead = true;
  assert.equal(
    siglusFrameActionState(state, btn({type: 'read_skip', state: 0}), true),
    'enabled',
    'read_skip itself stays live while read-skipping',
  );
  state.mwndBtnTouchEnabled = false;
  assert.equal(siglusFrameActionState(state, btn({type: 'none', call: 'x'}), false), 'disabled');
  state.mwndBtnTouchEnabled = true;
  // enabled gates per type (0x602670).
  assert.equal(siglusFrameActionState(state, btn({type: 'auto_mode', state: 0}), false), 'enabled');
  state.syscomMenus = {AUTO_MODE: [true, false]};
  assert.equal(
    siglusFrameActionState(state, btn({type: 'auto_mode', state: 0}), false),
    'disabled',
  );
  delete state.syscomMenus.AUTO_MODE;
  assert.equal(siglusFrameActionState(state, btn({type: 'koe_play'}), false), 'disabled');
  state.lastKoeNo = 4;
  assert.equal(siglusFrameActionState(state, btn({type: 'koe_play'}), false), 'enabled');
  assert.equal(siglusFrameActionState(state, btn({type: 'config'}), false), 'enabled');
  state.syscomMenus = {CONFIG: [true, false]};
  assert.equal(siglusFrameActionState(state, btn({type: 'config'}), false), 'disabled');
  delete state.syscomMenus.CONFIG;
  assert.equal(siglusFrameActionState(state, btn({type: 'return_sel'}), false), 'disabled');
  state.selectionSaves = [{}];
  assert.equal(siglusFrameActionState(state, btn({type: 'return_sel'}), false), 'enabled');
  assert.equal(
    siglusFrameActionState(state, btn({type: 'msg_log'}), false),
    'disabled',
    'empty backlog blocks msg log',
  );
  state.backlog = [{}];
  assert.equal(siglusFrameActionState(state, btn({type: 'msg_log'}), false), 'enabled');
  assert.equal(
    siglusFrameActionState(state, btn({type: 'save'}), false),
    'disabled',
    'no save point yet',
  );
  state.savePoint = {};
  assert.equal(siglusFrameActionState(state, btn({type: 'save'}), false), 'enabled');
  assert.equal(
    siglusFrameActionState(state, btn({type: 'qsave'}), false),
    'disabled',
    'QUICK_SAVE.CNT=0 blocks qsave (0x602670 case 7)',
  );
  state.game.config.set('QUICK_SAVE.CNT', '2');
  assert.equal(siglusFrameActionState(state, btn({type: 'qsave'}), false), 'enabled');
  assert.equal(
    siglusFrameActionState(state, btn({type: 'qload'}), false),
    'disabled',
    'no quick save exists (0x602670 case 8)',
  );
  state.quickSaves = new Map([[1, {}]]);
  assert.equal(siglusFrameActionState(state, btn({type: 'qload'}), false), 'enabled');
  assert.equal(siglusFrameActionState(state, btn({type: 'close_mwnd'}), false), 'enabled');
  state.scriptHideMwndDisabled = true;
  assert.equal(siglusFrameActionState(state, btn({type: 'close_mwnd'}), false), 'disabled');
  assert.equal(siglusFrameActionState(state, btn({type: 'mystery_type'}), false), 'disabled');
  assert.equal(
    siglusFrameActionState(state, btn({type: 'none'}), false),
    'disabled',
    'none/global_switch without a call target stay disabled',
  );

  // Prototype-style helper overrides win over raw-field derivation.
  const stubbed = makeState({
    syscomMenuFlags: () => [true, true],
    mwndBtnTouchEnabled: true,
    disabledMessageButtons: new Set(),
    autoEnabled: false,
  });
  stubbed.syscomMenus = {AUTO_MODE: [false, false]};
  assert.equal(
    siglusFrameActionState(stubbed, btn({type: 'auto_mode', state: 0}), false),
    'enabled',
  );
});

test('frame-actions: SiglusPlayer prototype wrappers work on plain-object .call() receivers', async () => {
  const plain = {
    frameActions: new Map(),
    frameActionCounters: new Map(),
    endingFrameActions: new Set(),
    pendingButtonCalls: [],
    systemCallDepth: 0,
    game: {pack: makePack(), config: new Map()},
    vm: {
      canSuspend: true,
      callScene: async () => {},
    },
  };
  assert.equal(SiglusPlayer.prototype.frameActionKey.call(plain, [79]), '79');
  plain.modalFrontObjects = new Map();
  assert.equal(SiglusPlayer.prototype.frameActionKey.call(plain, [79]), 'modal:79');
  delete plain.modalFrontObjects;

  await SiglusPlayer.prototype.startFrameAction.call(plain, [79], 'main', 100, 'cb', [1], false);
  assert.equal(plain.frameActions.get('79').command, 'cb');
  assert.equal(SiglusPlayer.prototype.frameActionCounter.call(plain, [79], 14, []), 1);
  await SiglusPlayer.prototype.tickFrameActions.call(plain);
  assert.equal(plain.frameActions.has('79'), true, 'not yet expired at counter ~0');
  await SiglusPlayer.prototype.endFrameAction.call(plain, [79]);
  assert.equal(plain.frameActions.size, 0);
  // check_active through the prototype on the now-inactive slot follows the counter alone.
  SiglusPlayer.prototype.frameActionCounter.call(plain, [79], 3, []);
  assert.equal(SiglusPlayer.prototype.frameActionCounter.call(plain, [79], 14, []), 1);

  plain.mwndBtnTouchEnabled = true;
  plain.disabledMessageButtons = new Set();
  assert.equal(
    SiglusPlayer.prototype.frameActionState.call(
      plain,
      {id: 1, type: 'none', sound: 0, call: 'cb'},
      false,
    ),
    'enabled',
  );

  plain.frameActions.set('38.2.-1.1.52', {path: [38, 2, -1, 1, 52]});
  SiglusPlayer.prototype.clearObjectFrameActions.call(plain, [38, 2, -1, 1]);
  assert.equal(plain.frameActions.size, 0);

  // Generic counter delegate stays available on the prototype (scene/system counters).
  const counters = new Map();
  SiglusPlayer.prototype.counter.call(plain, counters, 0, 0, [500]);
  assert.equal(SiglusPlayer.prototype.counter.call(plain, counters, 0, 14, []), 0);
  assert.equal(SiglusPlayer.prototype.counter.call(plain, counters, 0, 1, []), 500);

  // player.ts re-exports the extracted helpers for backwards compatibility.
  assert.equal(playerFrameActionKey, siglusFrameActionKey);
});
