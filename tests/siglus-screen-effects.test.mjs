import {SiglusDisplay} from '../dist/engines/siglus/display.js';
import {siglusProperty} from '../dist/engines/siglus/object-properties.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampSiglusEffectValue,
  siglusApplyScreenEffects,
  siglusEffectCommand,
  siglusEffectProperty,
  siglusEffectPropertyDefault,
  siglusEffectSlot,
  siglusPromoteStageEffectsOnWipe,
} from '../dist/engines/siglus/screen-effects.js';
import {
  SiglusPlayer,
  siglusEffectProperty as playerEffectProperty,
  siglusApplyScreenEffects as playerApplyScreenEffects,
} from '../dist/engines/siglus/player.js';

function makeState(overrides = {}) {
  const applied = [];
  const state = {
    stageEffects: new Map(),
    game: {config: new Map([['MWND.ORDER', '200']])},
    display: {
      setScreenEffect(agg) {
        applied.push(agg);
      },
    },
    delay: async () => 0,
    ...overrides,
  };
  return {state, applied};
}

test('screen-effects: direct property clamps match native setters 0x54d750..0x54d930 (props 3..13 -> [0,255])', () => {
  // mono (0x54d750), reverse (0x54d780), bright (0x54d7b0), dark (0x54d7e0),
  // color_r/g/b/rate (0x54d810/0x54d840/0x54d870/0x54d8a0), add_r/g/b
  // (0x54d8d0/0x54d900/0x54d930): negative -> 0, >255 -> 255.
  for (let prop = 3; prop <= 13; prop++) {
    assert.equal(clampSiglusEffectValue(prop, -20), 0, `prop ${prop} clamps below 0`);
    assert.equal(clampSiglusEffectValue(prop, 400), 255, `prop ${prop} clamps above 255`);
    assert.equal(clampSiglusEffectValue(prop, 128), 128, `prop ${prop} passes through`);
  }
  // x/y/z (0x54e331/0x54e361/0x54e391) and begin/end_order+layer store raw int32.
  assert.equal(clampSiglusEffectValue(0, -45), -45, 'x stores raw negative');
  assert.equal(clampSiglusEffectValue(2, 300), 300, 'z stores raw >255');
  assert.equal(clampSiglusEffectValue(28, 9999), 9999, 'begin_order stores raw');
  assert.equal(clampSiglusEffectValue(33, -2147483648), -2147483648, 'begin_layer stores raw');
  // wipe_copy/wipe_erase (31/32) normalize via setne at 0x54e2c9/0x54e2fe.
  assert.equal(clampSiglusEffectValue(31, 5), 1, 'wipe_copy true -> 1');
  assert.equal(clampSiglusEffectValue(32, -3), 1, 'wipe_erase nonzero -> 1');
  assert.equal(clampSiglusEffectValue(31, 0), 0, 'wipe_copy 0 -> 0');
});

test('screen-effects: effect.init defaults (0x609350) - begin_layer INT32_MIN at 0x609968, end_layer INT32_MAX at 0x609972', () => {
  assert.equal(siglusEffectPropertyDefault(33), -2147483648);
  assert.equal(siglusEffectPropertyDefault(34), 2147483647);
  for (const prop of [0, 1, 2, 3, 5, 7, 10, 13, 28, 29, 31, 32]) {
    assert.equal(siglusEffectPropertyDefault(prop), 0, `prop ${prop} defaults to 0`);
  }
  const {state} = makeState();
  assert.equal(siglusEffectProperty(state, '38.0', 33), -2147483648);
  assert.equal(siglusEffectProperty(state, '38.0', 34), 2147483647);
  assert.equal(siglusEffectProperty(state, '38.0', 5), 0);
  // Set/get roundtrip through the clamped setter.
  assert.equal(siglusEffectProperty(state, '38.0', 3, 300), 255, 'mono set clamps to 255');
  assert.equal(siglusEffectProperty(state, '38.0', 3), 255);
});

test('screen-effects: prop 30 is effect.init (0x54e296 -> 0x609350) and clears props+events', async () => {
  const {state, applied} = makeState();
  siglusEffectProperty(state, '38.0', 3, 180);
  await siglusEffectCommand(state, '38.0', [19, 0], [90, 1000, 0, 0]);
  assert.equal(state.stageEffects.get('38.0').props.get(3), 180);
  assert.equal(siglusEffectProperty(state, '38.0', 30), 0);
  const slot = state.stageEffects.get('38.0');
  assert.equal(slot.props.size, 0, 'init clears properties');
  assert.equal(slot.events.size, 0, 'init clears intevents');
  assert.equal(applied.at(-1).mono, 0, 'cleared slot applies neutral effect');
  // Set form clears as well (native case 30 is unconditional).
  siglusEffectProperty(state, '38.0', 3, 180);
  assert.equal(siglusEffectProperty(state, '38.0', 30, 1), 0);
  assert.equal(siglusEffectProperty(state, '38.0', 3), 0);
});

test('screen-effects: intevent set (0x55db90 op0/7) truncates duration/delay to int32, stores target unclamped, always installs', async () => {
  const {state} = makeState();
  siglusEffectProperty(state, '38.0', 5, 77); // bright base
  await siglusEffectCommand(state, '38.0', [19, 0], [300, 500.9, -10.6, 0]);
  const slot = state.stageEffects.get('38.0');
  // Leaf stores target to base (+0x04) at 0x55dc48 with no [0,255] clamp,
  // and duration/delay as raw int32 dwords ([edi+0xc]/[edi+0x10]).
  assert.equal(slot.props.get(5), 300, 'intevent target is not property-clamped');
  const ev = slot.events.get(19);
  assert.equal(ev.mode, 0);
  assert.equal(ev.from, 77, 'from defaults to previous base prop');
  assert.equal(ev.target, 300);
  assert.equal(ev.duration, 500, 'duration truncated via |0');
  assert.equal(ev.delay, -10, 'signed delay truncated via |0');
  // Explicit start arg (5th) wins over the previous base.
  await siglusEffectCommand(state, '38.0', [19, 7], [10, 100, 0, 0, 42]);
  assert.equal(slot.events.get(19).from, 42);
  // Zero-duration set still installs the mode-0 event (leaf 0x55dc06 is
  // unconditional); it evaluates straight back to the base target.
  await siglusEffectCommand(state, '38.0', [19, 0], [120, 0, 0, 0]);
  assert.equal(slot.props.get(5), 120);
  assert.equal(slot.events.get(19).mode, 0, 'zero-duration set installs event');
  assert.equal(slot.events.get(19).duration, 0);
});

test('screen-effects: loop/turn (0x5d2100/0x5d2140) preserve base prop and install even at duration 0', async () => {
  const {state} = makeState();
  siglusEffectProperty(state, '38.0', 5, 77);
  await siglusEffectCommand(state, '38.0', [19, 1], [10, 20, 0, 0, 0]);
  const slot = state.stageEffects.get('38.0');
  assert.equal(slot.props.get(5), 77, 'loop preserves base prop (+0x04), unlike set');
  assert.equal(slot.events.get(19).mode, 1, 'loop mode=1 (0x5d212e)');
  assert.equal(slot.events.get(19).duration, 0, 'duration-0 loop still installs (no cmp in leaf)');
  assert.equal(
    await siglusEffectCommand(state, '38.0', [19, 5], []),
    1,
    'check reports active loop',
  );
  await siglusEffectCommand(state, '38.0', [19, 9], [10, 20, 100, 0, 0]);
  assert.equal(slot.events.get(19).mode, 2, 'turn_real mode=2 (0x5d216e)');
  // end (op3, 0x55dd35) clears the event and restores the base prop.
  assert.equal(await siglusEffectCommand(state, '38.0', [19, 3], []), 0);
  assert.equal(slot.events.has(19), false);
  assert.equal(slot.props.get(5), 77);
  // Channels outside 14..27 are not intevents: handler 0x54e240 logs
  // sev2 (string 0xa50af8 at 0x54e7eb..0x54e822 for channel > 0x22) and
  // reaches success tail 0x54e82f (`mov al,1`); direct-prop channels in
  // command form exit at the same tail (form neither 0 nor 1). Handled
  // (0) with props/events untouched, never an unsupported throw.
  assert.equal(await siglusEffectCommand(state, '38.0', [28, 0], [1, 2, 3, 4]), 0);
  assert.equal(slot.events.has(28), false, 'non-intevent channel installs no event');
});

test('screen-effects: wait/wait_key (0x55db90 cases 4/10) only clear one-shot events; skipping wait_key returns 1', async () => {
  const delays = [];
  const {state} = makeState({
    delay: async (ms, skippable) => {
      delays.push([ms, skippable]);
      return 1;
    },
  });
  await siglusEffectCommand(state, '38.0', [19, 0], [200, 60_000, 0, 0]);
  const slot = state.stageEffects.get('38.0');
  // Loop events survive wait untouched (native wait never writes loop_type).
  await siglusEffectCommand(state, '38.0', [20, 1], [0, 10, 1000, 0, 0]);
  assert.equal(await siglusEffectCommand(state, '38.0', [20, 4], []), 0);
  assert.equal(slot.events.has(20), true, 'loop event survives wait');
  assert.equal(delays.length, 0, 'no wait for loop events');
  // wait_key on a one-shot waits via delay(remaining, true) and returns its result.
  assert.equal(await siglusEffectCommand(state, '38.0', [19, 10], []), 1);
  assert.equal(delays.length, 1);
  assert.ok(delays[0][0] > 0 && delays[0][1] === true, 'delay receives remaining + skippable');
  assert.equal(slot.events.has(19), false, 'one-shot cleared after wait');
  // Already-skipping: wait_key returns 1 immediately without calling delay
  // (mirrors generic intevent handler; native case 10 at 0x55dd9d).
  await siglusEffectCommand(state, '38.0', [19, 0], [200, 60_000, 0, 0]);
  state.skipping = true;
  const before = delays.length;
  assert.equal(
    await siglusEffectCommand(state, '38.0', [19, 10], []),
    1,
    'skipping wait_key returns 1',
  );
  assert.equal(delays.length, before, 'delay not called while skipping');
  assert.equal(slot.events.has(19), false);
  assert.equal(await siglusEffectCommand(state, '38.0', [19, 4], []), 0, 'plain wait returns 0');
});

test('screen-effects: check (op5, 0x55de3c) - loop_type != -1 semantics for anchored and back-stage slots', async () => {
  const {state} = makeState();
  assert.equal(await siglusEffectCommand(state, '38.0', [19, 5], []), 0, 'no event -> 0');
  // Anchored front one-shot in the future is active; expired anchored clears.
  await siglusEffectCommand(state, '38.0', [19, 0], [100, 1000, 0, 0]);
  assert.equal(await siglusEffectCommand(state, '38.0', [19, 5], []), 1);
  const front = state.stageEffects.get('38.0').events.get(19);
  front.endAt = performance.now() - 1;
  assert.equal(await siglusEffectCommand(state, '38.0', [19, 5], []), 0, 'expired anchored -> 0');
  assert.equal(
    state.stageEffects.get('38.0').events.has(19),
    false,
    'expired event pruned on check',
  );
  // Unanchored back-stage events do not expire on the wall clock before wipe.
  await siglusEffectCommand(state, '37.0', [19, 0], [100, 1000, 0, 0]);
  const back = state.stageEffects.get('37.0').events.get(19);
  back.endAt = performance.now() - 1;
  assert.equal(
    await siglusEffectCommand(state, '37.0', [19, 5], []),
    1,
    'back event stays active pre-wipe',
  );
  await siglusEffectCommand(state, '37.0', [19, 0], [100, 0, 0, 0]);
  assert.equal(
    await siglusEffectCommand(state, '37.0', [19, 5], []),
    0,
    'zero-length back event -> 0',
  );
});

test('screen-effects: apply aggregates front+screen slots (sum xyz, native 0x637ef0 screen-blend/weighted-tint fold) and ignores back', async () => {
  const {state, applied} = makeState();
  siglusEffectProperty(state, '37.0', 3, 255); // back mono must not leak in
  siglusEffectProperty(state, '38.0', 0, 10); // x
  siglusEffectProperty(state, '38.0', 3, 100); // mono
  siglusEffectProperty(state, '38.0', 7, 255); // color_r
  siglusEffectProperty(state, '38.0', 10, 100); // color_rate
  siglusEffectProperty(state, '38.1', 1, 5); // y in a second front slot
  siglusEffectProperty(state, '38.1', 5, 50); // bright
  siglusEffectProperty(state, '38.1', 8, 10); // color_g
  siglusEffectProperty(state, '38.1', 9, 20); // color_b
  siglusEffectProperty(state, '38.1', 10, 200); // higher rate wins the color group
  siglusEffectProperty(state, '70.0', 6, 30); // screen dark
  siglusApplyScreenEffects(state);
  const agg = applied.at(-1);
  assert.equal(agg.x, 10);
  assert.equal(agg.y, 5);
  assert.equal(agg.mono, 100, 'back-stage mono (37.*) is ignored');
  assert.equal(agg.bright, 50);
  assert.equal(agg.dark, 30);
  // Native 0x637ef0: rates screen-blend (100,200) -> 255-floor(155*55/255)=222;
  // tint folds with idiv weights wSrc=230/wDst=25 for the second slot.
  assert.equal(agg.colorRate, 222);
  assert.deepEqual(
    [agg.colorR, agg.colorG, agg.colorB],
    [25, 9, 18],
    'color group folds rate-weighted (0x63818b..0x638232)',
  );
  assert.equal(agg.affectAll, true, 'screen (70.*) effect covers message window');
  // end_order (29) >= MWND.ORDER also raises affectAll for front effects.
  const second = makeState();
  siglusEffectProperty(second.state, '38.0', 5, 40);
  siglusEffectProperty(second.state, '38.0', 29, 199);
  siglusApplyScreenEffects(second.state);
  assert.equal(
    second.applied.at(-1).affectAll,
    false,
    'end_order below MWND.ORDER stays stage-local',
  );
  siglusEffectProperty(second.state, '38.0', 29, 200);
  siglusApplyScreenEffects(second.state);
  assert.equal(second.applied.at(-1).affectAll, true, 'end_order >= MWND.ORDER covers all');
  // Active intevents are forwarded keyed by prop (channel-14).
  await siglusEffectCommand(second.state, '38.0', [19, 0], [90, 60_000, 0, 0]);
  assert.ok(second.applied.at(-1).events.get(5), 'bright_eve forwarded as prop 5 event');
});

test('screen-effects: wipe promotion (0x616060) copies back->front unless wipe_copy, honoring wipe_erase==1 cmp at 0x616558', async () => {
  const {state} = makeState();
  siglusEffectProperty(state, '37.0', 3, 180);
  siglusEffectProperty(state, '37.0', 6, 64);
  await siglusEffectCommand(state, '37.0', [19, 0], [90, 300, 0, 0]);
  siglusPromoteStageEffectsOnWipe(state, 21_000);
  assert.equal(siglusEffectProperty(state, '38.0', 3), 180, 'back mono promoted to front');
  assert.equal(siglusEffectProperty(state, '38.0', 6), 64);
  const ev = state.stageEffects.get('38.0').events.get(19);
  assert.equal(ev.started, 21_000, 'unanchored back event re-anchors at wipe time');
  assert.equal(ev.endAt, 21_300);
  assert.equal(ev.anchored, true);
  assert.equal(state.stageEffects.has('37.0'), false, 'back slot consumed by promotion');
  // front.wipe_copy=1 preserves front and RETAINS the back slot (native
  // inits back only inside the promotion branch at 0x616576).
  siglusEffectProperty(state, '38.0', 31, 1);
  siglusEffectProperty(state, '37.0', 3, 50);
  siglusPromoteStageEffectsOnWipe(state, 22_000);
  assert.equal(siglusEffectProperty(state, '38.0', 3), 180, 'wipe_copy preserves front');
  assert.equal(state.stageEffects.has('37.0'), true, 'unpromoted back slot retained');
  // back.wipe_erase==1 (exact cmp) overrides wipe_copy.
  siglusEffectProperty(state, '37.0', 32, 1);
  siglusPromoteStageEffectsOnWipe(state, 23_000);
  assert.equal(siglusEffectProperty(state, '38.0', 3), 50, 'wipe_erase=1 promotes back over front');
  // Expired anchored one-shot events are not replayed across promotion
  // (eval marks loop_type=-1 at 0x5d3d6e; copy-adjust skips it at 0x6099a3).
  const slot = siglusEffectSlot(state, '37.1');
  slot.events.set(19, {
    mode: 0,
    from: 0,
    target: 99,
    duration: 100,
    delay: 0,
    easing: 0,
    started: 0,
    endAt: 100,
    anchored: true,
  });
  siglusPromoteStageEffectsOnWipe(state, 24_000);
  assert.equal(
    state.stageEffects.get('38.1').events.has(19),
    false,
    'expired anchored event pruned',
  );
  // EXCALL prefixes promote 65.2.* -> 65.1.* with the same condition.
  siglusEffectProperty(state, '65.2.0', 5, 128);
  siglusPromoteStageEffectsOnWipe(state, 25_000, '65.2.', '65.1.');
  assert.equal(state.stageEffects.get('65.1.0').props.get(5), 128);
  assert.equal(state.stageEffects.has('65.2.0'), false);
});

test('screen-effects: SiglusPlayer prototype wrappers work on plain-object .call() receivers', async () => {
  const seen = [];
  const plain = {
    stageEffects: new Map(),
    game: {config: new Map()},
    display: {
      setScreenEffect(agg) {
        seen.push(agg);
      },
    },
    delay: async () => 0,
  };
  assert.equal(SiglusPlayer.prototype.effectProperty.call(plain, '38.0', 3, 180), 180);
  assert.equal(plain.stageEffects.get('38.0').props.get(3), 180);
  assert.equal(seen.at(-1).mono, 180, 'computed apply reached the display stub');
  assert.equal(
    await SiglusPlayer.prototype.effectCommand.call(plain, '38.0', [19, 0], [120, 0, 0, 0]),
    0,
  );
  assert.equal(plain.stageEffects.get('38.0').props.get(5), 120);
  SiglusPlayer.prototype.applyScreenEffects.call(plain);
  assert.equal(seen.at(-1).bright, 120);
  SiglusPlayer.prototype.promoteStageEffectsOnWipe.call(plain, performance.now());
  // player.ts re-exports the extracted helpers for backwards compatibility.
  assert.equal(playerEffectProperty, siglusEffectProperty);
  assert.equal(playerApplyScreenEffects, siglusApplyScreenEffects);
});

test('screen-effects: plain receivers may stub applyScreenEffects as an own property (no display needed)', () => {
  let calls = 0;
  const plain = {
    stageEffects: new Map(),
    applyScreenEffects() {
      calls++;
    },
  };
  assert.equal(SiglusPlayer.prototype.effectProperty.call(plain, '70.0', 3, 90), 90);
  assert.equal(calls, 1, 'own applyScreenEffects stub honoured instead of display');
  assert.equal(plain.stageEffects.get('70.0').props.get(3), 90);
});

test('front effects select signed draw pairs inclusively, including after back promotion', () => {
  let effects;
  const state = {
    stageEffects: new Map(),
    display: {
      setScreenEffect() {},
      setRangedEffects(next) {
        effects = next;
      },
    },
  };
  const set = (prop, value) => siglusProperty(state, [37, 4, -1, 3, prop], value);
  set(0, 8);
  set(28, -2);
  set(29, 1);
  set(33, 4);
  set(34, -5);
  assert.equal(effects.length, 0);
  siglusPromoteStageEffectsOnWipe(state);
  const inside = effects[0].includes;
  assert.equal(inside(-3, 2147483647), false);
  assert.equal(inside(-2, 3), false);
  assert.equal(inside(-2, 4), true);
  assert.equal(inside(-1, -2147483648), true);
  assert.equal(inside(0, 2147483647), true);
  assert.equal(inside(1, -5), true);
  assert.equal(inside(1, -4), false);
  assert.equal(inside(2, -2147483648), false);
  siglusEffectProperty(state, '38.3', 28, 1);
  for (const layer of [-5, 0, 4]) assert.equal(effects[0].includes(1, layer), false);
  siglusEffectProperty(state, '38.3', 30);
  assert.equal(effects.length, 0);
});

test('display binds independent additive front effects and rechecks window overrides and replacement sprites', async () => {
  const {SiglusDisplay} = await import('../dist/engines/siglus/display.js');
  const {siglusStageMwndCommand} = await import('../dist/engines/siglus/mwnd-commands.js');
  function sprite(order, layer) {
    const active = new Set();
    return {
      dataset: {siglusDrawOrder: String(order), siglusDrawLayer: String(layer)},
      style: {translate: '1px 2px', filter: 'blur(1px)'},
      active,
      animate([frame], options) {
        assert.equal(options.composite, 'add');
        active.add(frame);
        return {cancel: () => active.delete(frame)};
      },
    };
  }
  const first = sprite(200, 1),
    second = sprite(200, 2),
    outside = sprite(199, 1);
  let roots = [first, second, outside];
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    windowIndex: 3,
    layers: {querySelectorAll: () => roots},
    message: sprite(),
    controls: sprite(),
    effectTint: {style: {}},
    stageContent: {style: {}},
    sceneLayers: {style: {}},
    colorFilterUrl: () => 'url(#fixture)',
  });
  const state = {display, stageEffects: new Map()};
  for (const [slot, layer] of [
    [0, 1],
    [1, 2],
  ]) {
    for (const [prop, v] of [
      [28, 200],
      [29, 200],
      [33, layer],
      [34, layer],
      [0, 10 * layer],
    ])
      siglusProperty(state, [38, 4, -1, slot, prop], v);
  }
  siglusEffectProperty(state, '38.0', 3, 125);
  siglusEffectProperty(state, '70.0', 1, -8);
  assert.equal(display.sceneLayers.style.translate, '0px -8px');
  assert.equal(display.stageContent.style.translate, '');
  assert.deepEqual([...first.active], [{translate: '10px 0px', filter: 'url(#fixture)'}]);
  assert.deepEqual([...second.active], [{translate: '20px 0px'}]);
  assert.equal(outside.active.size, 0);
  assert.equal(display.message.active.size, 0);
  await siglusStageMwndCommand(state, {}, [38, 3, -1, 3, 10], [2]);
  assert.deepEqual([...display.message.active], [{translate: '20px 0px'}]);
  assert.equal(display.controls.active.size, 1);
  await siglusStageMwndCommand(state, {}, [38, 3, -1, 3, 11], [201]);
  assert.equal(display.message.active.size, 0);
  roots = [sprite(200, 1)];
  display.refreshRangedEffects();
  assert.equal(first.active.size + second.active.size, 0);
  assert.equal(roots[0].active.size, 1);
  siglusEffectProperty(state, '38.0', 30);
  assert.equal(roots[0].active.size, 0);
  assert.deepEqual(first.style, {translate: '1px 2px', filter: 'blur(1px)'});
});

test('screen tint retains RGB while the rate fades to zero and while looping from a neutral base', async (t) => {
  t.mock.method(performance, 'now', () => 0);
  const {state, applied} = makeState();
  for (const [prop, value] of [
    [7, 224],
    [8, 90],
    [9, 50],
    [10, 255],
  ])
    siglusEffectProperty(state, '70.0', prop, value);
  await siglusEffectCommand(state, '70.0', [24, 0], [0, 500, 0, 0]);
  for (const op of [0, 1]) {
    if (op) await siglusEffectCommand(state, '70.0', [24, 1], [255, 0, 500, 0, 0]);
    const effect = applied.at(-1);
    assert.deepEqual([effect.colorR, effect.colorG, effect.colorB], [224, 90, 50]);
    assert.equal(effect.colorRate, 0);
  }
});

test('a delayed instantaneous screen move holds the starting coordinate until its deadline', async (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const {state, applied} = makeState();
  await siglusEffectCommand(state, '70.0', [14, 0], [20, 0, 500, 0, 7]);
  const positions = [];
  const draw = () =>
    SiglusDisplay.prototype.renderScreenEffect.call({}, applied.at(-1), (_, x) =>
      positions.push(x),
    );
  draw();
  now = 500;
  draw();
  assert.deepEqual(positions, ['7px 0px', '20px 0px']);
});
