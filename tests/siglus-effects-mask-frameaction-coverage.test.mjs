import assert from 'node:assert/strict';
import test from 'node:test';
import {siglusDispatchCommand} from '../dist/engines/siglus/command-router.js';
import {
  siglusEffectColorByte,
  siglusEffectCommand,
  siglusEffectProperty,
  siglusPromoteStageEffectsOnWipe,
  siglusSaturatingAddEffectByte,
  siglusScreenBlendEffectByte,
  siglusComposeEffectTintChannel,
  siglusEffectTintWeights,
} from '../dist/engines/siglus/screen-effects.js';
import {
  endSiglusFrameAction,
  siglusFrameActionCounter,
  siglusFrameActionKey,
  siglusIsFrameActionEnding,
  startSiglusFrameAction,
  tickSiglusFrameActions,
} from '../dist/engines/siglus/frame-actions.js';
import {
  siglusGetObjectMaskOffset,
  siglusSetObjectMask,
  siglusSetObjectMaskEvent,
  siglusSetObjectMaskOffset,
} from '../dist/engines/siglus/display-masks.js';
import {siglusMaskCnt} from '../dist/engines/siglus/namae-cgtable.js';
import {siglusProperty} from '../dist/engines/siglus/object-properties.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';

// Coverage for the 21 previously untested implemented entries on surfaces
// stage.effectlist / screen / mask / frame_action_ch / frame_action
// (149 corpus calls), audited against anemoi SiglusEngine.exe 1.1.141.3:
//   stage.effect intevents 0x54e240 -> 0x55db90 (channels 14..27 at
//     0x54e5b7..0x54e723, props 0..13; set stores at 0x55dc06..0x55dc48,
//     wait cases 4/10 at 0x55dd41/0x55dd9d, check case 5 at 0x55de3c),
//     direct setters clamp [0,255] 0x54d750..0x54d930, init 0x609350
//     (begin_layer INT32_MIN 0x609968, end_layer INT32_MAX 0x609972),
//     wipe promotion 0x616060 (cmp 0x61654f / 0x616558), ranged gate
//     0x61fe60..0x61fea2, byte compose 0x637ef0 (blend 0x6380b1..,
//     tint weights 0x63818b..0x638232, saturating add 0x638276..).
//   screen dispatcher 0x54d970 (member 31 -> effect handler 0x54e240).
//   mask dispatcher 0x560a20 (y at +0xe8 via cmp 5 at 0x560b2f, set
//     stores raw dword at 0x560b59; eval truncation cvttsd2si 0x5d3de4).
//   frame_action/_ch dispatcher 0x560440 -> channel dispatcher 0x560590
//     (start 1 at 0x5605d7, start_real 3 at 0x5606da, end 2 at 0x5607bf,
//     counter 0 at 0x5607cf -> 0x560090, is_end 4 at 0x5607e9),
//     start leaf 0x5d0450 (end-previous 0x5cfff0(1) at 0x5d0454,
//     active/real_time bytes at 0x5d0496/0x5d04a0), end leaf 0x5cfff0,
//     counter set leaf 0x5c9290 (frame idiv 0x5c92d0), counter get leaf
//     0x5c91e0, tick expiry 0x6311cc..0x63124a (signed jl skip).
// No real discrepancy from the native leaves was found in these paths;
// the tests below pin the audited semantics at the router, property and
// leaf layers so regressions in any of them fail here.

function makePack() {
  const sceneCommands = {
    main: ['cb', 'local_cb', 't_mwnd_btn_check'],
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
  const applied = [];
  const ranged = [];
  const delays = [];
  const state = {
    calls,
    applied,
    ranged,
    delays,
    _delayResult: 0,
    usesLegacyIncludes: false,
    stagePath: (path) => path,
    game: {
      config: new Map([
        ['MASK.CNT', '4'],
        ['MWND.ORDER', '200'],
      ]),
      pack: makePack(),
      saveKey: 'fx-mask-fa-coverage',
    },
    stageEffects: new Map(),
    // display-masks leaf state (same object: SiglusDisplay passes `this`).
    objectMasks: new Map(),
    pendingObjectMasks: new Map(),
    objectMaskRestoreGeneration: 0,
    maskUrlCache: new Map(),
    maskGraphics: new Map(),
    colorFilterCache: new Map(),
    colorFilterSvg: undefined,
    toneCurves: undefined,
    stage: {
      children: [],
      append(...nodes) {
        this.children.push(...nodes);
      },
    },
    signal: undefined,
    async graphic() {
      return {image: {}, width: 1, height: 1, x: 0, y: 0, centerX: 0, centerY: 0};
    },
    node() {
      return {toDataURL: () => 'data:mask'};
    },
    display: {
      messageWindow: 0,
      setScreenEffect(agg) {
        applied.push(agg);
      },
      setRangedEffects(effects) {
        ranged.push(effects);
      },
      setObjectMask: (slot, name) => siglusSetObjectMask(state, slot, name),
      getObjectMaskOffset: (slot, axis) => siglusGetObjectMaskOffset(state, slot, axis),
      setObjectMaskOffset: (slot, axis, value) =>
        siglusSetObjectMaskOffset(state, slot, axis, value),
      setObjectMaskEvent: (slot, axis, event) => siglusSetObjectMaskEvent(state, slot, axis, event),
    },
    maskEvents: new Map(),
    maskCnt: () => siglusMaskCnt(state.game.config),
    invalidateMainObjects: () => calls.push(['invalidateMainObjects']),
    renderObjects: async () => calls.push(['renderObjects']),
    objectsDirty: false,
    skipping: false,
    delay: async (ms, skippable) => {
      delays.push([ms, skippable]);
      return state._delayResult;
    },
    frameActions: new Map(),
    frameActionCounters: new Map(),
    endingFrameActions: new Set(),
    systemCallDepth: 2,
    vm: {
      canSuspend: true,
      callScene: async (scene, command, params) => {
        calls.push([
          'callScene',
          scene,
          command,
          params,
          siglusIsFrameActionEnding(state, params[0]),
          siglusFrameActionCounter(state, params[0], 1, []),
        ]);
      },
    },
    controller: {signal: undefined},
    unhandledCommands: new Map(),
    effectCommand: (key, tail, args) => siglusEffectCommand(state, key, tail, args),
    effectProperty: (key, prop, value) => siglusEffectProperty(state, key, prop, value),
    startFrameAction: (faPath, scene, endTime, command, args, realTime) =>
      startSiglusFrameAction(state, faPath, scene, endTime, command, args, realTime),
    endFrameAction: (faPath) => endSiglusFrameAction(state, faPath),
    isFrameActionEnding: (faPath) => siglusIsFrameActionEnding(state, faPath),
    frameActionCounter: (faPath, member, args) =>
      siglusFrameActionCounter(state, faPath, member, args),
    messagePointerAction: undefined,
    messagePointerChanged: false,
    ...overrides,
  };
  return state;
}

const dispatch = (state, path, args = []) =>
  siglusDispatchCommand(state, {path, args, named: [], scene: 'main', line: 1});

function slotOf(state, key) {
  return state.stageEffects.get(key);
}

function latestRanged(state) {
  return state.ranged.at(-1) ?? [];
}

test('cmd:38.4.-1.*.18.0 cmd:38.4.-1.*.19.0 cmd:38.4.-1.*.24.0 cmd:38.4.-1.*.25.0 cmd:38.4.-1.*.26.0 cmd:38.4.-1.*.27.0 front effect set channels store raw int32 targets (0x54e5b7..0x54e723 -> 0x55db90 op0)', async (t) => {
  t.mock.method(performance, 'now', () => 4000);
  const state = makeState();
  // 18 -> prop4 reverse: intevent targets are NOT [0,255]-clamped (the
  // clamp lives only in the direct setters 0x54d750..0x54d930).
  assert.equal(await dispatch(state, [38, 4, -1, 1, 18, 0], [300, 1000, 0, 0]), 0);
  const slot = slotOf(state, '38.1');
  assert.equal(slot.props.get(4), 300, 'reverse target stored raw, unclamped');
  const rev = slot.events.get(18);
  assert.equal(rev.mode, 0);
  assert.equal(rev.target, 300);
  assert.equal(rev.from, 0, 'from defaults to the zero base prop');
  assert.equal(rev.anchored, true, 'front events are anchored');
  // Compose takes the low byte of the current (movzx at 0x61fd9c):
  // identity screen-blend of byte 44 yields 44.
  assert.equal(latestRanged(state)[0].value.reverse, 44);
  // 19 -> prop5 bright with explicit start (5th arg) and truncating
  // duration/delay: endAt = started + 250 + 10 (leaf stores at
  // [edi+0xc]/[edi+0x10], 0x55dc1e/0x55dc2b).
  assert.equal(await dispatch(state, [38, 4, -1, 1, 19, 0], [90, 250.9, 10.2, 1, 10]), 0);
  const bright = slot.events.get(19);
  assert.equal(bright.from, 10);
  assert.equal(bright.duration, 250);
  assert.equal(bright.delay, 10);
  assert.equal(bright.easing, 1);
  assert.ok(Math.abs(bright.endAt - bright.started - 260) < 1e-6, 'delay folds into endAt');
  // 24 -> prop10 color_rate.
  assert.equal(await dispatch(state, [38, 4, -1, 1, 24, 0], [128, 1000, 0, 0]), 0);
  assert.equal(slot.props.get(10), 128);
  assert.equal(slot.events.get(24).target, 128);
  // 25/26/27 -> props 11/12/13 add_r/g/b on a clean front slot.
  assert.equal(await dispatch(state, [38, 4, -1, 2, 25, 0], [10, 1000, 0, 0]), 0);
  assert.equal(await dispatch(state, [38, 4, -1, 2, 26, 0], [20, 1000, 0, 0]), 0);
  assert.equal(await dispatch(state, [38, 4, -1, 2, 27, 0], [30, 1000, 0, 0]), 0);
  const adds = slotOf(state, '38.2');
  assert.deepEqual([adds.props.get(11), adds.props.get(12), adds.props.get(13)], [10, 20, 30]);
  assert.deepEqual(
    [...adds.events.keys()],
    [25, 26, 27],
    'add channels key events by channel, not prop',
  );
  const addValue = latestRanged(state).find((e) => e.value.addR === 10)?.value;
  assert.deepEqual([addValue.addR, addValue.addG, addValue.addB], [10, 20, 30]);
  // Saturating add wraps through the byte first: target 300 -> byte 44.
  assert.equal(await dispatch(state, [38, 4, -1, 2, 25, 0], [300, 1000, 0, 0]), 0);
  assert.equal(adds.props.get(11), 300);
  assert.equal(
    latestRanged(state).find((e) => e.value.addG === 20)?.value.addR,
    44,
    'compose folds the low byte (0x637ef0 movzx), not the raw target',
  );
});

test('cmd:37.4.-1.*.17.0 cmd:37.4.-1.*.20.0 back effect set stays unanchored until wipe promotion (0x616060)', async (t) => {
  t.mock.method(performance, 'now', () => 5000);
  const state = makeState();
  assert.equal(await dispatch(state, [37, 4, -1, 0, 17, 0], [180, 300, 0, 0]), 0);
  assert.equal(await dispatch(state, [37, 4, -1, 0, 20, 0], [64, 300, 0, 0]), 0);
  const back = slotOf(state, '37.0');
  assert.equal(back.props.get(3), 180, '17 -> mono prop 3');
  assert.equal(back.props.get(6), 64, '20 -> dark prop 6');
  assert.equal(back.events.get(17).anchored, undefined, 'back events are unanchored');
  assert.equal(back.events.get(20).anchored, undefined);
  // Back slots never reach the ranged/front aggregates before a wipe.
  assert.equal(latestRanged(state).length, 0);
  assert.equal(state.applied.at(-1).mono, 0);
  siglusPromoteStageEffectsOnWipe(state, 21000);
  assert.equal(state.stageEffects.has('37.0'), false, 'promotion consumes the back slot');
  const front = slotOf(state, '38.0');
  assert.equal(front.props.get(3), 180);
  assert.equal(front.props.get(6), 64);
  for (const channel of [17, 20]) {
    const ev = front.events.get(channel);
    assert.equal(ev.started, 21000, 'unanchored back event re-anchors at the wipe');
    assert.equal(ev.endAt, 21300);
    assert.equal(ev.anchored, true);
  }
  const value = latestRanged(state)[0].value;
  assert.equal(value.mono, 180);
  assert.equal(value.dark, 64);
  // front.wipe_copy=1 (prop 31, setne at 0x54e2c9) blocks promotion when
  // back.wipe_erase is unset (cmp 1 at 0x616558): front keeps its props
  // and the back slot is retained (init runs only inside the branch).
  siglusEffectProperty(state, '38.0', 31, 1);
  siglusEffectProperty(state, '37.0', 3, 50);
  siglusPromoteStageEffectsOnWipe(state, 22000);
  assert.equal(siglusEffectProperty(state, '38.0', 3), 180, 'wipe_copy preserves the front');
  assert.equal(state.stageEffects.has('37.0'), true, 'unpromoted back slot retained');
});

test('cmd:38.4.-1.*.17.4 cmd:38.4.-1.*.19.4 cmd:38.4.-1.*.24.4 front effect wait clears one-shots only (0x55db90 cases 4/10)', async (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const state = makeState();
  // 17.4 mono wait: waits the remaining duration, then clears the event
  // but keeps the base prop at the target.
  await dispatch(state, [38, 4, -1, 0, 17, 0], [200, 60000, 0, 0]);
  assert.equal(await dispatch(state, [38, 4, -1, 0, 17, 4], []), 0);
  assert.deepEqual(state.delays, [[60000, false]]);
  assert.equal(slotOf(state, '38.0').events.has(17), false);
  assert.equal(slotOf(state, '38.0').props.get(3), 200);
  // 19.4 bright wait on an already-expired one-shot resolves with no delay.
  await dispatch(state, [38, 4, -1, 0, 19, 0], [90, 0, 0, 0]);
  assert.equal(await dispatch(state, [38, 4, -1, 0, 19, 4], []), 0);
  assert.equal(state.delays.length, 1, 'expired one-shot needs no wait');
  assert.equal(slotOf(state, '38.0').events.has(19), false);
  // 24.4 rate wait while skipping fast-paths: clears without delaying.
  await dispatch(state, [38, 4, -1, 0, 24, 0], [255, 60000, 0, 0]);
  state.skipping = true;
  assert.equal(await dispatch(state, [38, 4, -1, 0, 24, 4], []), 0);
  assert.equal(state.delays.length, 1, 'skipping wait does not call delay');
  assert.equal(slotOf(state, '38.0').events.has(24), false);
  state.skipping = false;
  // Wait on a loop event (19 op1) leaves it alive: native case 4 never
  // writes loop_type (+0x20), only the mode-0 event clears.
  await dispatch(state, [38, 4, -1, 0, 19, 1], [0, 255, 1000, 0, 0]);
  assert.equal(await dispatch(state, [38, 4, -1, 0, 19, 4], []), 0);
  assert.equal(slotOf(state, '38.0').events.get(19)?.mode, 1, 'loop event survives wait');
  assert.equal(state.delays.length, 1);
  // Wait with no event at all is an immediate no-op return.
  assert.equal(await dispatch(state, [38, 4, -1, 3, 17, 4], []), 0);
  assert.equal(state.delays.length, 1);
  now = 2000;
});

test('cmd:70.31.-1.*.24.4 cmd:70.31.-1.*.30 screen effect wait and init clear only the addressed slot (0x54d970 -> 0x54e240)', async (t) => {
  t.mock.method(performance, 'now', () => 7000);
  const state = makeState();
  // 70.31.-1.1.24.4: screen slot 1 rate wait.
  await dispatch(state, [70, 31, -1, 1, 24, 0], [255, 60000, 0, 0]);
  assert.equal(slotOf(state, '70.1').props.get(10), 255);
  assert.equal(await dispatch(state, [70, 31, -1, 1, 24, 4], []), 0);
  assert.deepEqual(state.delays, [[60000, false]]);
  assert.equal(slotOf(state, '70.1').events.has(24), false);
  // Seed neighbours, then init slot 1 via tail [30] (0x54e296 -> 0x609350).
  siglusEffectProperty(state, '70.1', 3, 180);
  siglusEffectProperty(state, '70.0', 3, 55);
  await dispatch(state, [70, 31, -1, 1, 19, 0], [90, 1000, 0, 0]);
  assert.equal(await dispatch(state, [70, 31, -1, 1, 30], []), 0);
  const cleared = slotOf(state, '70.1');
  assert.equal(cleared.props.size, 0, 'init clears properties');
  assert.equal(cleared.events.size, 0, 'init clears intevents');
  assert.equal(siglusEffectProperty(state, '70.1', 3), 0);
  assert.equal(
    siglusEffectProperty(state, '70.1', 33),
    -2147483648,
    'init restores the virtual begin_layer default',
  );
  assert.equal(slotOf(state, '70.0').props.get(3), 55, 'sibling screen slot untouched');
  assert.equal(state.applied.at(-1).mono, 55, 'screen aggregate now shows only slot 0');
});

test('prop:70.31.-1.*.33 prop:70.31.-1.*.34 screen layer defaults are INT32_MIN/INT32_MAX and store raw (0x609968/0x609972)', () => {
  const state = makeState();
  // Unset reads return the effect.init defaults without clamping.
  assert.equal(siglusProperty(state, [70, 31, -1, 2, 33]), -2147483648);
  assert.equal(siglusProperty(state, [70, 31, -1, 2, 34]), 2147483647);
  assert.equal(state.stageEffects.has('70.2'), true, 'get materialises slot 70.2');
  // Raw signed storage: layer props are outside the [0,255] setter clamp.
  assert.equal(siglusProperty(state, [70, 31, -1, 2, 33], 300), 300);
  assert.equal(siglusProperty(state, [70, 31, -1, 2, 34], -300), -300);
  assert.equal(state.stageEffects.get('70.2').props.get(33), 300);
  assert.equal(state.stageEffects.get('70.2').props.get(34), -300);
  assert.equal(siglusProperty(state, [70, 31, -1, 2, 33]), 300);
  // Slot isolation: slot 3 still reads the defaults.
  assert.equal(siglusProperty(state, [70, 31, -1, 3, 33]), -2147483648);
  assert.equal(siglusProperty(state, [70, 31, -1, 3, 34]), 2147483647);
});

test('screen layer range gate is inclusive-lexicographic at both ends (0x61fe60 jl/jg)', () => {
  const state = makeState();
  const set = (path, value) => siglusProperty(state, path, value);
  set([38, 4, -1, 3, 5], 40);
  let effects = latestRanged(state);
  assert.equal(effects.length, 1);
  const includes = effects[0].includes;
  // Default range (0,INT32_MIN)..(0,INT32_MAX): all layers at order 0.
  assert.equal(includes(0, -2147483648), true);
  assert.equal(includes(0, 0), true);
  assert.equal(includes(0, 2147483647), true);
  assert.equal(includes(1, 0), false, 'past end_order (0) is outside');
  assert.equal(includes(-1, 0), false, 'before begin_order (0) is outside');
  // Raising begin_layer excludes lower layers at the begin order only.
  set([38, 4, -1, 3, 33], 10);
  effects = latestRanged(state);
  assert.equal(effects[0].includes(0, 9), false);
  assert.equal(effects[0].includes(0, 10), true);
  // Lowering end_layer excludes higher layers at the end order.
  set([38, 4, -1, 3, 34], 20);
  effects = latestRanged(state);
  assert.equal(effects[0].includes(0, 20), true);
  assert.equal(effects[0].includes(0, 21), false);
  assert.equal(effects[0].includes(1, -2147483648), false);
});

test('prop:135.-1.*.5 mask y reads default 0, truncates toward zero, and respects MASK.CNT bounds (0x560b2f)', () => {
  const state = makeState();
  // Get on an untouched slot reads 0 and creates no entry.
  assert.equal(siglusProperty(state, [135, -1, 2, 5]), 0);
  assert.equal(state.objectMasks.has(2), false);
  // Set/read round-trip on y, independent of x.
  assert.equal(siglusProperty(state, [135, -1, 2, 5], 44), 44);
  assert.equal(siglusProperty(state, [135, -1, 2, 5]), 44);
  assert.equal(siglusProperty(state, [135, -1, 2, 4]), 0, 'y set leaves x at 0');
  // Truncation toward zero (native stores the int arg; TS |0 truncates).
  assert.equal(siglusProperty(state, [135, -1, 2, 5], -7.9), -7);
  assert.equal(siglusProperty(state, [135, -1, 2, 5], 12.9), 12);
  // Per-slot independence.
  assert.equal(siglusProperty(state, [135, -1, 3, 5], 9), 9);
  assert.equal(siglusProperty(state, [135, -1, 2, 5]), 12);
  // MASK.CNT=4 bounds: slots 4 and -1 are silent no-ops reading 0.
  assert.equal(siglusProperty(state, [135, -1, 4, 5]), 0);
  assert.equal(siglusProperty(state, [135, -1, 4, 5], 99), 0);
  assert.equal(state.objectMasks.has(4), false);
  assert.equal(siglusProperty(state, [135, -1, -1, 5], 99), 0);
  assert.equal(state.objectMasks.has(-1), false);
  // Out-of-validator MASK.CNT retains the preset 16 (namae-cgtable).
  const wide = makeState();
  wide.game.config.set('MASK.CNT', '300');
  assert.equal(wide.maskCnt(), 16);
  assert.equal(siglusProperty(wide, [135, -1, 15, 5], 5), 5);
  assert.equal(siglusProperty(wide, [135, -1, 16, 5], 5), 0);
  assert.equal(wide.objectMasks.has(16), false);
});

test('mask y saturation at the display leaf follows cvttsd2si INT32_MIN (0x5d3de4) and clear resets the slot', async () => {
  const state = makeState();
  assert.equal(siglusSetObjectMaskOffset(state, 2, 'y', 12.9), 12);
  assert.equal(siglusSetObjectMaskOffset(state, 2, 'y', -12.9), -12);
  assert.equal(siglusSetObjectMaskOffset(state, 2, 'y', 3e9), -2147483648);
  assert.equal(siglusGetObjectMaskOffset(state, 2, 'y'), -2147483648);
  assert.equal(siglusSetObjectMaskOffset(state, 2, 'y', -3e9), -2147483648);
  assert.equal(siglusProperty(state, [135, -1, 2, 5]), -2147483648);
  // Seed an x offset and a y_eve loop, then clear the whole mask slot
  // through the router (135.-1.2.1): offsets and events reset together.
  assert.equal(siglusProperty(state, [135, -1, 2, 4], 11), 11);
  assert.equal(await dispatch(state, [135, -1, 2, 3, 1], [0, 100, 1000, 0, 0]), 0);
  assert.equal(state.maskEvents.get('2.y')?.mode, 1);
  assert.ok(state.objectMasks.get(2).yEvent, 'display entry carries the y event');
  assert.equal(await dispatch(state, [135, -1, 2, 1], []), 0);
  assert.equal(state.objectMasks.has(2), false, 'clear deletes the display entry');
  assert.equal(state.maskEvents.has('2.y'), false, 'clear drops the router mask event');
  assert.equal(state.maskEvents.has('2.x'), false);
  assert.equal(siglusProperty(state, [135, -1, 2, 5]), 0, 'cleared y reads the 0 default');
  assert.equal(siglusProperty(state, [135, -1, 2, 4]), 0, 'cleared x reads the 0 default');
  // Clearing an out-of-range slot is a silent no-op.
  assert.equal(await dispatch(state, [135, -1, 9, 1], []), 0);
  assert.equal(state.objectMasks.has(9), false);
});

test('cmd:53.-1.*.0.0 cmd:53.-1.*.0.4 cmd:53.-1.*.0.5 frame_action_ch counter set/stop/resume (0x560090 via 0x5607cf)', async (t) => {
  let now = 10000;
  t.mock.method(performance, 'now', () => now);
  const state = makeState();
  // Start channel 2 real-time so its counter is running.
  assert.equal(await dispatch(state, [53, -1, 2, 3], [-1, 'cb', 7]), 0);
  assert.equal(siglusFrameActionCounter(state, [53, -1, 2], 14, []), 1);
  // 0.0 set on a running counter: value becomes the new base, counter
  // keeps running (set leaf 0x5c92ff writes the value, started untouched).
  now = 10100;
  assert.equal(await dispatch(state, [53, -1, 2, 0, 0], [500]), 0);
  assert.equal(await dispatch(state, [53, -1, 2, 0, 1], []), 500);
  assert.equal(await dispatch(state, [53, -1, 2, 0, 14], []), 1);
  // 0.4 stop (0x56021b clears the started byte): value freezes.
  now = 10200;
  assert.equal(await dispatch(state, [53, -1, 2, 0, 4], []), 0);
  assert.equal(await dispatch(state, [53, -1, 2, 0, 14], []), 0);
  assert.equal(siglusFrameActionCounter(state, [53, -1, 2], 1, []), 600);
  now = 20000;
  assert.equal(siglusFrameActionCounter(state, [53, -1, 2], 1, []), 600, 'stopped value frozen');
  // 0.5 resume (0x56022c sets the started byte): continues from 600.
  assert.equal(await dispatch(state, [53, -1, 2, 0, 5], []), 0);
  assert.equal(await dispatch(state, [53, -1, 2, 0, 14], []), 1);
  assert.equal(siglusFrameActionCounter(state, [53, -1, 2], 1, []), 600);
  now = 20300;
  assert.equal(siglusFrameActionCounter(state, [53, -1, 2], 1, []), 900);
  // check_value (member 7, adjacent) is inclusive: >= target.
  assert.equal(await dispatch(state, [53, -1, 2, 0, 7], [900]), 1);
  assert.equal(await dispatch(state, [53, -1, 2, 0, 7], [901]), 0);
  // Set on a never-started channel stores the value but stays stopped
  // (0x5c9290 writes elapsed only, never the started byte).
  assert.equal(await dispatch(state, [53, -1, 5, 0, 0], [77]), 0);
  assert.equal(siglusFrameActionCounter(state, [53, -1, 5], 1, []), 77);
  assert.equal(siglusFrameActionCounter(state, [53, -1, 5], 14, []), 0);
  // Resume on that channel starts it from the stored value.
  assert.equal(await dispatch(state, [53, -1, 5, 0, 5], []), 0);
  assert.equal(siglusFrameActionCounter(state, [53, -1, 5], 14, []), 1);
  now = 21300;
  assert.equal(siglusFrameActionCounter(state, [53, -1, 5], 1, []), 1077);
  // Stop on a never-started channel is a silent no-op.
  assert.equal(await dispatch(state, [53, -1, 6, 0, 4], []), 0);
  assert.equal(siglusFrameActionCounter(state, [53, -1, 6], 14, []), 0);
  assert.equal(siglusFrameActionCounter(state, [53, -1, 6], 1, []), 0);
  // Resume with no counter at all starts a zero-based running counter
  // (0x56022c sets the started byte on the zeroed struct).
  assert.equal(await dispatch(state, [53, -1, 8, 0, 5], []), 0);
  assert.equal(siglusFrameActionCounter(state, [53, -1, 8], 14, []), 1);
  assert.equal(siglusFrameActionCounter(state, [53, -1, 8], 1, []), 0);
  now = 22300;
  assert.equal(siglusFrameActionCounter(state, [53, -1, 8], 1, []), 1000);
});

test('cmd:53.-1.*.3 frame_action_ch start_real expiry pins the counter and honours counter pause (0x6311cc)', async (t) => {
  let now = 30000;
  t.mock.method(performance, 'now', () => now);
  const state = makeState();
  // start_real (push 1 at 0x5607b8 -> 0x5d0450): ASCII-folds the command,
  // resolves the global scene, stores real_time (+0x2b5 setne 0x5d049d).
  assert.equal(await dispatch(state, [53, -1, 3, 3], [500, 'CB', 9]), 0);
  const action = state.frameActions.get('53.-1.3');
  assert.equal(action.command, 'cb');
  assert.equal(action.scene, 'main');
  assert.equal(action.realTime, true);
  assert.equal(action.endTime, 500);
  assert.deepEqual(action.args, [9]);
  assert.equal(siglusFrameActionCounter(state, [53, -1, 3], 1, []), 0, 'counter reset at start');
  assert.equal(siglusIsFrameActionEnding(state, [53, -1, 3]), 0);
  now = 30600;
  await tickSiglusFrameActions(state);
  const endCall = state.calls.find((c) => c[0] === 'callScene' && c[4] === 1);
  assert.ok(endCall, 'expired action ran its end callback');
  assert.equal(endCall[2], 'cb');
  assert.deepEqual(endCall[3], [[53, -1, 3], 9], 'global ch callback gets (ref, ...args)');
  assert.equal(endCall[5], 500, 'counter pinned to endTime (0x5d0090 via 0x5c9290)');
  assert.equal(state.frameActions.has('53.-1.3'), false);
  assert.equal(state.frameActionCounters.has('53.-1.3'), false);

  // A paused counter never expires on wall-clock: expiry compares the
  // counter-get leaf 0x5c91e0 value (signed cmp at 0x6311d1), and the
  // normal callback still runs.
  const paused = makeState();
  now = 40000;
  assert.equal(await dispatch(paused, [53, -1, 4, 3], [500, 'cb']), 0);
  assert.equal(await dispatch(paused, [53, -1, 4, 0, 4], []), 0);
  now = 90000;
  await tickSiglusFrameActions(paused);
  assert.equal(paused.frameActions.has('53.-1.4'), true, 'paused counter blocks expiry');
  assert.equal(paused.calls.at(-1)[4], 0, 'normal (non-end) callback still fired');

  // Frame-range counter: expiry compares the interpolated get value,
  // not elapsed. from=0,to=100,duration=1000 at elapsed 600 gets 60,
  // below endTime 500, so the action survives despite elapsed > 500.
  const ranged = makeState();
  now = 100000;
  assert.equal(await dispatch(ranged, [53, -1, 5, 3], [500, 'cb']), 0);
  ranged.frameActionCounters.set('53.-1.5', {
    start: now - 600,
    from: 0,
    range: {to: 100, duration: 1000},
  });
  await tickSiglusFrameActions(ranged);
  assert.equal(ranged.frameActions.has('53.-1.5'), true, 'get value 60 < endTime 500 survives');
});

test('cmd:79.3 global frame_action start_real ticks under time_stop while non-real ch actions freeze', async (t) => {
  let now = 50000;
  t.mock.method(performance, 'now', () => now);
  const state = makeState({timeStopped: true});
  assert.equal(await dispatch(state, [79, 3], [300, 'update', 42]), 0);
  const global = state.frameActions.get('79');
  assert.equal(global.realTime, true, 'member 3 is start_real (push 1 into +0x2b5)');
  assert.equal(global.command, 'update');
  assert.deepEqual(global.args, [42]);
  // Non-real channel action for contrast (op1, endTime 300 keeps the
  // watcher intercepts out of play).
  assert.equal(await dispatch(state, [53, -1, 7, 1], [300, 'cb', 43]), 0);
  assert.equal(state.frameActions.get('53.-1.7').realTime, false);
  await tickSiglusFrameActions(state);
  const ticked = state.calls.filter((c) => c[0] === 'callScene');
  assert.deepEqual(
    ticked.map((c) => c[3].at(-1)),
    [42],
    'only the real-time global callback ticks under time_stop',
  );
  assert.deepEqual(ticked[0][3], [[79], 42]);
  assert.equal(state.frameActions.has('79'), true);

  // Overwriting 79.3 runs the previous end_action first, pinned to its
  // endTime (0x5d0454 -> 0x5cfff0(1) -> 0x5d0090).
  const over = makeState();
  now = 60000;
  assert.equal(await dispatch(over, [79, 3], [500, 'cb', 1]), 0);
  assert.equal(await dispatch(over, [79, 3], [-1, 'cb', 2]), 0);
  assert.equal(over.calls.length, 1);
  assert.equal(over.calls[0][4], 1, 'is_end_action byte +0x2c8 set during overwrite end');
  assert.equal(over.calls[0][5], 500, 'counter pinned to the replaced endTime');
  assert.deepEqual(over.frameActions.get('79').args, [2]);
  assert.equal(over.frameActions.get('79').realTime, true);
});

test('frame_action_ch modal keys route counter ops to the modal slot', async (t) => {
  t.mock.method(performance, 'now', () => 80000);
  const state = makeState();
  state.modalFrontObjects = new Map();
  assert.equal(siglusFrameActionKey(state, [53, -1, 2]), 'modal:53.-1.2');
  assert.equal(siglusFrameActionKey(state, [79]), 'modal:79');
  assert.equal(await dispatch(state, [53, -1, 2, 3], [-1, 'cb']), 0);
  assert.equal(state.frameActions.has('modal:53.-1.2'), true);
  assert.equal(state.frameActions.has('53.-1.2'), false);
  assert.equal(await dispatch(state, [53, -1, 2, 0, 0], [33]), 0);
  assert.equal(siglusFrameActionCounter(state, [53, -1, 2], 1, []), 33);
  assert.equal(state.frameActionCounters.has('53.-1.2'), false, 'plain key untouched');
  // Dropping the modal set switches the key namespace back to plain.
  delete state.modalFrontObjects;
  assert.equal(siglusFrameActionKey(state, [53, -1, 2]), '53.-1.2');
  assert.equal(siglusFrameActionCounter(state, [53, -1, 2], 1, []), 0);
});

test('compose leaves truncate like 0x637ef0 (movzx bytes, truncating /255, idiv tint weights)', () => {
  // Low-byte currents (0x61fd9c movzx): values wrap, never clamp.
  assert.equal(siglusEffectColorByte(300), 44);
  assert.equal(siglusEffectColorByte(-1), 255);
  assert.equal(siglusEffectColorByte(256), 0);
  assert.equal(siglusEffectColorByte(511), 255);
  // Screen blend 255-trunc((255-a)(255-b)/255) at 0x6380b1..: (55,55)
  // gives 255-trunc(40000/255)=99, while rounded division would give 98.
  assert.equal(siglusScreenBlendEffectByte(0, 0), 0);
  assert.equal(siglusScreenBlendEffectByte(255, 0), 255);
  assert.equal(siglusScreenBlendEffectByte(100, 200), 222);
  assert.equal(siglusScreenBlendEffectByte(55, 55), 99);
  assert.equal(siglusScreenBlendEffectByte(300, 0), 44);
  // Saturating add (cmova clamp at 0x638276..) after the byte wrap.
  assert.equal(siglusSaturatingAddEffectByte(200, 100), 255);
  assert.equal(siglusSaturatingAddEffectByte(10, 20), 30);
  assert.equal(siglusSaturatingAddEffectByte(300, 0), 44);
  // Tint idiv weights at 0x63818b..0x6381a6: trunc(64*65025/52992)=78
  // (rounded would be 79); identity cases pin both extremes.
  assert.deepEqual(siglusEffectTintWeights(100, 0), [255, 0]);
  assert.deepEqual(siglusEffectTintWeights(0, 200), [0, 255]);
  assert.deepEqual(siglusEffectTintWeights(100, 200), [115, 140]);
  assert.deepEqual(siglusEffectTintWeights(64, 192), [78, 177]);
  // Tint channel trunc((src*wSrc + dst*wDst)/255) at 0x6381af..:
  // (100*78)/255 = 30.58 truncates to 30 (rounded would be 31).
  assert.equal(siglusComposeEffectTintChannel(255, 0, 115, 140), 115);
  assert.equal(siglusComposeEffectTintChannel(0, 255, 115, 140), 140);
  assert.equal(siglusComposeEffectTintChannel(100, 0, 78, 177), 30);
});

test('SiglusPlayer prototype delegates drive the same leaves on plain receivers (effect + frame_action)', async (t) => {
  t.mock.method(performance, 'now', () => 90000);
  const applied = [];
  const plain = {
    stageEffects: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    endingFrameActions: new Set(),
    systemCallDepth: 0,
    game: {config: new Map(), pack: makePack()},
    display: {
      setScreenEffect(agg) {
        applied.push(agg);
      },
    },
    delay: async () => 0,
    vm: {canSuspend: true, callScene: async () => {}},
  };
  // cmd:38.4.-1.*.24.0 through the prototype effectCommand delegate.
  assert.equal(
    await SiglusPlayer.prototype.effectCommand.call(plain, '38.0', [24, 0], [128, 1000, 0, 0]),
    0,
  );
  assert.equal(plain.stageEffects.get('38.0').props.get(10), 128);
  // Direct prop clamp through the prototype effectProperty delegate.
  assert.equal(SiglusPlayer.prototype.effectProperty.call(plain, '70.0', 3, 300), 255);
  assert.equal(SiglusPlayer.prototype.effectProperty.call(plain, '70.0', 33), -2147483648);
  // cmd:53.-1.*.3 + cmd:53.-1.*.0.14 through prototype frame delegates.
  await SiglusPlayer.prototype.startFrameAction.call(
    plain,
    [53, -1, 2],
    'main',
    -1,
    'cb',
    [],
    true,
  );
  assert.equal(plain.frameActions.get('53.-1.2').realTime, true);
  assert.equal(SiglusPlayer.prototype.frameActionCounter.call(plain, [53, -1, 2], 14, []), 1);
  assert.equal(SiglusPlayer.prototype.isFrameActionEnding.call(plain, [53, -1, 2]), 0);
  SiglusPlayer.prototype.applyScreenEffects.call(plain);
  assert.equal(applied.at(-1).mono, 255);
});
