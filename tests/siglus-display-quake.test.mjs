import assert from 'node:assert/strict';
import test from 'node:test';
import {
  siglusAnimateQuake,
  siglusDizzy,
  siglusEndEffect,
  siglusEndLayerEffects,
  siglusEndShake,
  siglusIsQuakeActive,
  siglusQuakeCheck,
  siglusQuakeDecayFactor,
  siglusQuakeEaseIn,
  siglusQuakeEaseOut,
  siglusQuakeRemainingMs,
  siglusShake,
  siglusStartQuake,
  siglusStartShakeSteps,
  siglusStartZoomQuake,
  siglusVecQuakeDisplacement,
  siglusZoomQuakePermille,
} from '../dist/engines/siglus/display-quake.js';
import {
  SiglusDisplay,
  siglusEndShake as displayEndShake,
  siglusStartQuake as displayStartQuake,
  siglusStartZoomQuake as displayStartZoomQuake,
} from '../dist/engines/siglus/display.js';

class FakeAnimation {
  constructor() {
    this.playState = 'running';
    this.currentTime = 0;
    this.onfinish = null;
    this.cancelled = false;
  }
  cancel() {
    this.cancelled = true;
    this.playState = 'idle';
  }
  pause() {
    this.playState = 'paused';
  }
  play() {
    this.playState = 'running';
  }
}

class FakeTarget {
  constructor(name) {
    this.name = name;
    this.style = {};
    this.calls = [];
    this.animations = [];
  }
  animate(keyframes, options) {
    const animation = new FakeAnimation();
    this.calls.push({keyframes, options, animation});
    this.animations.push(animation);
    return animation;
  }
  getAnimations() {
    return this.animations;
  }
}

function makeState(overrides = {}) {
  const sceneLayers = new FakeTarget('sceneLayers');
  const stageContent = new FakeTarget('stageContent');
  const layers = new FakeTarget('layers');
  let cleared = 0;
  const state = {
    quakes: new Map(),
    shakeAnimation: undefined,
    sceneLayers,
    stageContent,
    layers,
    width: 1280,
    height: 720,
    clearStageEffects() {
      cleared++;
    },
    ...overrides,
  };
  return {state, sceneLayers, stageContent, layers, cleared: () => cleared};
}

function keyframeAt(call, offset) {
  return call.keyframes.find((k) => Math.abs(k.offset - offset) < 1e-9);
}

test('display-quake: ease helpers match native 0x5bf610/0x5bf6b0 incl. zero-duration target return', () => {
  // easeIn 0x5bf610: duration==0 -> target [ebp+0x10] at 0x5bf61a.
  assert.equal(siglusQuakeEaseIn(0, 10, 25, 0), 0);
  assert.equal(siglusQuakeEaseIn(0, 10, 25, 12), 2, 'trunc(12^2*10/25/25)=2');
  assert.equal(siglusQuakeEaseIn(0, 10, 25, 25), 10);
  assert.equal(siglusQuakeEaseIn(20, 10, 0, 0), 10, 'zero duration returns to');
  // easeOut 0x5bf6b0: edx==duration at 0x5bf6ba -> target; used by every
  // quake call site with the zero start offset, so duration==0 returns `to`
  // (the pre-extraction TS composition through easeIn returned `from`).
  assert.equal(siglusQuakeEaseOut(0, 10, 25, 0), 0);
  assert.equal(siglusQuakeEaseOut(0, 10, 25, 12), 7, 'trunc(10-(12-25)^2*10/25/25)=7');
  assert.equal(siglusQuakeEaseOut(0, 10, 25, 25), 10);
  assert.equal(siglusQuakeEaseOut(10, 20, 0, 0), 20, 'zero duration returns to, not from');
  // Native clamps the time into [0, duration] inside both helpers.
  assert.equal(siglusQuakeEaseIn(0, 10, 25, 999), 10);
  assert.equal(siglusQuakeEaseOut(0, 10, 25, -5), 0);
  assert.equal(siglusQuakeEaseIn(0, 7, 3, 2), 3, 'sequential double division then trunc');
});

test('display-quake: one-sided (type 0) and centered (type 1) waveforms at 0x60a3a0', () => {
  const one = siglusVecQuakeDisplacement(100, 1, 0, 20, [1, 0], false);
  // Quarters are trunc(period/4|2|3/4) = 25/50/75 (0x60a486..0x60a4a2 idiom).
  assert.deepEqual(
    [0, 12, 25, 37, 50, 62, 75, 87, 99].map((e) => one(e)[0]),
    [0, 2, 10, 17, 20, 17, 10, 2, 0],
    'type 0: easeIn 0->half, easeOut half->power, easeIn power->half, easeOut half->0',
  );
  const centered = siglusVecQuakeDisplacement(100, 1, 0, 20, [1, 0], true);
  assert.deepEqual(
    [0, 12, 25, 37, 50, 62, 75, 87, 99].map((e) => centered(e)[0]),
    [0, 7, 10, 7, 0, -7, -10, -7, 0],
    'type 1 (0x60a549): easeOut 0->half, easeIn half->0, easeOut 0->-half, easeIn -half->0',
  );
  // Direction components multiply the amplitude (imul at 0x60a6ab/0x60a6af).
  const down = siglusVecQuakeDisplacement(100, 1, 0, 20, [0, -1], false);
  assert.equal(down(50)[1], -20);
  assert.equal(down(50)[0], 0);
  const diag = siglusVecQuakeDisplacement(100, 1, 0, 21, [1, 1], false);
  assert.equal(diag(50)[0], 21, 'odd power peaks at full power in Q3 start');
  // Non-divisible period: quarter=2, half=5, lastQuarter=7 for period 10.
  const odd = siglusVecQuakeDisplacement(10, 1, 0, 20, [1, 0], false);
  assert.equal(odd(1)[0], 2);
  assert.equal(odd(2)[0], 10);
  assert.equal(odd(5)[0], 20);
  assert.equal(odd(7)[0], 10);
});

test('display-quake: tiny periods expose the native easeOut zero-quarter return (0x5bf6ba)', () => {
  // period 3 -> quarter 0, half 1, lastQuarter 2. Native easeOut with
  // duration 0 returns `to`; composing easeOut via easeIn (old TS) returned
  // `from`, shifting every zero-quarter sample by halfPower (vec) / mid.
  const tiny = siglusVecQuakeDisplacement(3, 1, 0, 20, [1, 0], false);
  assert.deepEqual([tiny(0)[0], tiny(1)[0], tiny(2)[0]], [20, 10, 0]);
  const tinyZoom = siglusZoomQuakePermille(3, 1, 0, 128);
  assert.deepEqual([tinyZoom(0), tinyZoom(1), tinyZoom(2)], [2000, 1500, 1000]);
});

test('display-quake: zoom permille peak/mid/clamp/decay (0x60a6c3..0x60a988)', () => {
  const zoom = siglusZoomQuakePermille(100, 1, 0, 128);
  // power 128 (0x60a6e4): peak = trunc(0x3e800/128) = 2000, mid = 1500.
  assert.deepEqual(
    [zoom(0), zoom(37), zoom(25), zoom(50), zoom(75), zoom(99)],
    [1000, 1864, 1500, 2000, 1500, 1000],
  );
  // Power clamp at 0x60a6d2..0x60a6e1: >255 -> 255 (peak 0x3e800/1), <0 -> 0.
  assert.equal(siglusZoomQuakePermille(100, 1, 0, 300)(50), 0x3e800);
  assert.equal(siglusZoomQuakePermille(100, 1, 0, -5)(50), 1000);
  assert.equal(siglusZoomQuakePermille(100, 1, 0, 0)(50), 1000);
  // Decay rescales (permille-1000) then adds 1000 back (0x60a961..0x60a988).
  const decayed = siglusZoomQuakePermille(100, 1, 1, 128);
  assert.equal(decayed(150), 1500, 'phase50=2000, factor 0.5 -> 1500');
  assert.equal(decayed(175), 1125, 'phase75=1500, factor 0.25 -> 1125');
});

test('display-quake: decay factor gates at 0x60a784 (infinite / before start / zero span)', () => {
  assert.equal(siglusQuakeDecayFactor(150, 1, 1, 100, true), 1, 'infinite skips decay');
  assert.equal(siglusQuakeDecayFactor(50, 1, 1, 100, false), 1, 'before cycles*period');
  assert.equal(siglusQuakeDecayFactor(100, 1, 1, 100, false), 1, 'exactly at decay start');
  assert.equal(siglusQuakeDecayFactor(150, 1, 1, 100, false), 0.5);
  assert.equal(siglusQuakeDecayFactor(200, 1, 1, 100, false), 0, 'at (cycles+decay)*period');
  assert.equal(
    siglusQuakeDecayFactor(150, 1, 0, 100, false),
    0,
    'zero span forces factor 0 (0x60a7ed)',
  );
  // Vector decay truncates after direction multiply: cycles=1, decay=1.
  const decayed = siglusVecQuakeDisplacement(100, 1, 1, 20, [1, 0], false);
  assert.deepEqual(
    [100, 150, 175, 199].map((e) => decayed(e)[0]),
    [0, 10, 2, 0],
  );
  // cycles=0, decay=2: decay runs from elapsed 0 over the whole 200ms.
  const zeroCycles = siglusVecQuakeDisplacement(100, 0, 2, 20, [1, 0], false);
  assert.equal(zeroCycles(50)[0], 15, 'amp 20 * factor 0.75');
});

test('display-quake: startQuake duration/infinite/reset gates (0x60a3bf..0x60a3f6)', () => {
  const {state, stageContent, sceneLayers} = makeState();
  assert.equal(siglusStartQuake(state, 0, 100, 2, 1, 20, [1, 0]), 300);
  assert.equal(state.quakes.get('screen:0').animation.playState, 'running');
  assert.equal(stageContent.calls.length, 1, 'shakeAll=false targets stageContent');
  assert.equal(sceneLayers.calls.length, 0);
  // Re-starting the same slot cancels the previous animation.
  const first = state.quakes.get('screen:0').animation;
  assert.equal(
    siglusStartQuake(state, 0, 100, 0, 0, 20, [1, 0]),
    0,
    'cycles=0 decay=0 is infinite',
  );
  assert.equal(first.cancelled, true);
  assert.equal(state.quakes.get('screen:0').infinite, true);
  assert.equal(siglusQuakeRemainingMs(state, 0), Infinity);
  // Negative totals reset immediately (native elapsed >= total at 0x60a3f6)
  // and invalid periods never install an entry (period <= 0 gate 0x60a3c1).
  assert.equal(siglusStartQuake(state, 0, 100, -1, 0, 20, [1, 0]), 0);
  assert.equal(state.quakes.has('screen:0'), false);
  assert.equal(siglusStartQuake(state, 0, 100, 0, -1, 20, [1, 0]), 0);
  assert.equal(state.quakes.has('screen:0'), false);
  assert.equal(siglusStartQuake(state, 0, 0, 1, 0, 20, [1, 0]), 0);
  assert.equal(siglusStartQuake(state, 1, -100, 1, 0, 20, [1, 0]), 0);
  assert.equal(state.quakes.has('screen:1'), false);
  // Containers are independent namespaces.
  siglusStartQuake(state, 0, 100, 1, 0, 20, [1, 0], false, true, 'front');
  assert.equal(sceneLayers.calls.length > 0, true, 'shakeAll=true targets sceneLayers');
  assert.equal(siglusStartQuake(state, 0, 100, 1, 0, 20, [1, 0], false, false, 'front'), 100);
  assert.equal(state.quakes.has('front:0'), true);
});

test('display-quake: startZoomQuake origin, peak keyframe and entry shape', () => {
  const {state, stageContent} = makeState();
  assert.equal(siglusStartZoomQuake(state, 2, 100, 1, 0, 128, 10, -20), 100);
  assert.equal(stageContent.style.transformOrigin, '650px 340px', 'width/2+cx, height/2+cy');
  const call = stageContent.calls.at(-1);
  assert.equal(keyframeAt(call, 0.5).transform, 'scale(2.0000)');
  assert.equal(keyframeAt(call, 0).transform, 'scale(1.0000)');
  const entry = state.quakes.get('screen:2');
  assert.equal(entry.kind, 'zoom');
  assert.equal(typeof entry.zoomPermille, 'function');
  assert.equal(siglusStartZoomQuake(state, 2, 100, 0, 0, 128, 0, 0), 0, 'infinite zoom returns 0');
  assert.equal(state.quakes.get('screen:2').infinite, true);
});

test('display-quake: startShakeSteps step pattern, zero duration and replacement', () => {
  const {state, sceneLayers} = makeState();
  const steps = [
    [10, 0, 50],
    [-5, 5, 50],
  ];
  assert.equal(siglusStartShakeSteps(state, -1, steps), 100);
  const call = sceneLayers.calls.at(-1);
  assert.deepEqual(
    call.keyframes.map((k) => [k.offset, k.translate]),
    [
      [0, '10px 0px'],
      [0.5, '-5px 5px'],
      [1, '0px 0px'],
    ],
  );
  const first = state.quakes.get('screen:-1').animation;
  assert.equal(siglusStartShakeSteps(state, -1, [[1, 1, 0]]), 0);
  assert.equal(first.cancelled, true);
  assert.equal(state.quakes.has('screen:-1'), false);
});

test('display-quake: isQuakeActive / quakeCheck / remaining honor ending flag (0x54eaed)', () => {
  const {state} = makeState();
  siglusStartQuake(state, 0, 100, 2, 0, 20, [1, 0]);
  const animation = state.quakes.get('screen:0').animation;
  animation.currentTime = 40.2;
  assert.equal(siglusIsQuakeActive(state, 0), true);
  assert.equal(siglusQuakeCheck(state, 0), 1, 'b4=0 -> 1 even for infinite-bound finite quakes');
  assert.equal(siglusQuakeRemainingMs(state, 0), 160, 'ceil(200-40.2)');
  animation.pause();
  assert.equal(siglusIsQuakeActive(state, 0), false);
  assert.equal(siglusQuakeCheck(state, 0), 0);
  assert.equal(siglusQuakeRemainingMs(state, 0), 0);
  animation.play();
  animation.currentTime = 0;
  siglusStartQuake(state, 1, 100, 0, 0, 20, [1, 0]);
  assert.equal(siglusQuakeCheck(state, 1), 1, 'infinite also checks 1 while b4=0 (#127)');
  assert.equal(siglusQuakeRemainingMs(state, 1), Infinity);
  assert.equal(siglusQuakeCheck(state, 9), 0, 'missing slot -> 0 (type -1 at 0x54eaf2)');
});

test('display-quake: endShake fades a vector quake on its ORIGINAL target (0x60a2a0/0x60a98e)', () => {
  const {state, stageContent, sceneLayers} = makeState();
  siglusStartQuake(state, 0, 100, 1, 0, 20, [1, 0], false, false);
  const original = state.quakes.get('screen:0').animation;
  original.currentTime = 50;
  const sceneCallsBefore = sceneLayers.calls.length;
  siglusEndShake(state, 0, 100);
  assert.equal(original.cancelled, true);
  assert.equal(sceneLayers.calls.length, sceneCallsBefore, 'ending must not move to sceneLayers');
  const endingCall = stageContent.calls.at(-1);
  assert.equal(state.quakes.get('screen:0').ending, true);
  assert.equal(state.quakes.get('screen:0').duration, 50, 'min(natural remaining 50, end 100)');
  assert.equal(siglusQuakeCheck(state, 0), 2, 'b4=1 -> 2');
  assert.equal(keyframeAt(endingCall, 0).translate, '20px 0px', 'raw amp at elapsed 50, factor 1');
  assert.equal(
    keyframeAt(endingCall, 0.5).translate,
    '7px 0px',
    'raw amp at 75 is 10, factor 1-25/100=0.75 -> trunc 7',
  );
  assert.equal(keyframeAt(endingCall, 1).translate, '0px 0px');
  // Zero end duration re-runs init (0x60a2c4): entry gone, no fade.
  siglusEndShake(state, 0, 0);
  assert.equal(state.quakes.has('screen:0'), false);
  assert.equal(siglusQuakeCheck(state, 0), 0);
});

test('display-quake: re-ending restarts the end clock without compounding factors (0x60a2a0)', () => {
  const {state, stageContent} = makeState();
  siglusStartQuake(state, 0, 100, 1, 0, 20, [1, 0], false, false);
  state.quakes.get('screen:0').animation.currentTime = 50;
  siglusEndShake(state, 0, 200);
  const ending = state.quakes.get('screen:0').animation;
  ending.currentTime = 25;
  siglusEndShake(state, 0, 100);
  const entry = state.quakes.get('screen:0');
  assert.equal(entry.ending, true);
  assert.equal(entry.duration, 25, 'natural remaining at raw elapsed 75');
  assert.equal(
    keyframeAt(stageContent.calls.at(-1), 0).translate,
    '10px 0px',
    'raw amp at elapsed 75 with fresh factor 1 (no compounding)',
  );
});

test('display-quake: endShake fades zoom quakes to 1000 permille (0x60ab2a) instead of snapping', () => {
  const {state, stageContent, sceneLayers} = makeState();
  siglusStartZoomQuake(state, 3, 100, 1, 0, 128, 0, 0, false);
  state.quakes.get('screen:3').animation.currentTime = 50;
  siglusEndShake(state, 3, 100);
  const call = stageContent.calls.at(-1);
  assert.equal(sceneLayers.calls.length, 0, 'zoom ending stays on the stage target');
  const entry = state.quakes.get('screen:3');
  assert.equal(entry.ending, true);
  assert.equal(entry.kind, 'zoom');
  assert.equal(siglusQuakeCheck(state, 3), 2);
  assert.equal(keyframeAt(call, 0).transform, 'scale(2.0000)', 'raw permille 2000 at elapsed 50');
  assert.equal(
    keyframeAt(call, 0.5).transform,
    'scale(1.3750)',
    'raw permille 1500 at 75: trunc(500*0.75)+1000=1375',
  );
  assert.equal(keyframeAt(call, 1).transform, 'scale(1.0000)');
  // Infinite zoom ending runs the full end duration.
  siglusStartZoomQuake(state, 4, 100, 0, 0, 128, 0, 0, false);
  state.quakes.get('screen:4').animation.currentTime = 50;
  siglusEndShake(state, 4, 100);
  assert.equal(state.quakes.get('screen:4').duration, 100);
  assert.equal(keyframeAt(stageContent.calls.at(-1), 0.25).transform, 'scale(1.3750)');
  // Zero duration snaps (init at 0x60a2c4).
  siglusEndShake(state, 4, 0);
  assert.equal(state.quakes.has('screen:4'), false);
});

test('display-quake: endShake preserves a paused animation state', () => {
  const {state} = makeState();
  siglusStartQuake(state, 0, 100, 1, 0, 20, [1, 0]);
  const animation = state.quakes.get('screen:0').animation;
  animation.currentTime = 50;
  animation.pause();
  siglusEndShake(state, 0, 100);
  assert.equal(state.quakes.get('screen:0').animation.playState, 'paused');
  assert.equal(siglusQuakeCheck(state, 0), 0, 'paused quakes do not report active');
});

test('display-quake: endShake without a quake falls back to fading shake() (and no-ops cleanly)', () => {
  const {state, layers} = makeState();
  const previous = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({transform: 'matrix(1, 0, 0, 1, -14, 0)'});
  try {
    const shakeAnimation = new FakeAnimation();
    state.shakeAnimation = shakeAnimation;
    siglusEndShake(state, 7, 200);
    assert.equal(shakeAnimation.cancelled, true);
    const call = layers.calls.at(-1);
    assert.deepEqual(call.keyframes.transform, ['matrix(1, 0, 0, 1, -14, 0)', 'none']);
    assert.equal(call.options.duration, 200);
    assert.equal(state.shakeAnimation, call.animation);
    const second = state.shakeAnimation;
    siglusEndShake(state, 7, 0);
    assert.equal(second.cancelled, true, 'zero duration cancels the shake animation');
    assert.equal(layers.calls.length, 1);
    // No quake and no shake animation: silent no-op.
    state.shakeAnimation = undefined;
    siglusEndShake(state, 7, 200);
    assert.equal(layers.calls.length, 1);
  } finally {
    if (previous === undefined) delete globalThis.getComputedStyle;
    else globalThis.getComputedStyle = previous;
  }
});

test('display-quake: steps quakes snap on end (non-native SHAKE channel has no 0xa0 struct)', () => {
  const {state, sceneLayers} = makeState();
  siglusStartShakeSteps(state, -1, [[10, 0, 100]]);
  const callsBefore = sceneLayers.calls.length;
  siglusEndShake(state, -1, 300);
  assert.equal(state.quakes.has('screen:-1'), false);
  assert.equal(sceneLayers.calls.length, callsBefore, 'no ending animation for step patterns');
});

test('display-quake: shake/dizzy/endLayerEffects/endEffect preserve the TS system-script shapes', () => {
  const {state, layers, cleared} = makeState();
  siglusShake(state, 3);
  let call = layers.calls.at(-1);
  assert.deepEqual(call.keyframes.transform, [
    'translateX(0px)',
    'translateX(-14px)',
    'translateX(14px)',
    'translateX(-7px)',
    'translateX(0px)',
  ]);
  assert.equal(call.options.duration, 350);
  assert.equal(state.shakeAnimation, call.animation);
  siglusShake(state, -2);
  call = layers.calls.at(-1);
  assert.equal(
    call.keyframes.transform[1],
    'translateX(-8px)',
    'delta floors at 8 for strength <= 0',
  );
  siglusDizzy(state, 250, 10);
  call = layers.calls.at(-1);
  assert.deepEqual(call.keyframes.filter, ['blur(0)', 'blur(10px)', 'blur(0)']);
  assert.deepEqual(call.options, {duration: 1800, delay: 250, iterations: Infinity});
  siglusDizzy(state, 0, 0);
  assert.equal(layers.calls.at(-1).keyframes.filter[1], 'blur(2px)', 'blur strength floors at 2px');
  layers.style.filter = 'blur(2px)';
  siglusEndEffect(state);
  assert.equal(cleared(), 1, 'endEffect clears stage effects via the state callback');
  assert.equal(
    layers.animations.every((a) => a.cancelled || a.playState === 'idle'),
    true,
    'endEffect cancels layer animations',
  );
  assert.equal(layers.style.filter, '');
  siglusEndLayerEffects(state);
  assert.equal(layers.style.filter, '');
});

test('display-quake: animateQuake samples a raw displacement onto sceneLayers by default', () => {
  const {state, sceneLayers} = makeState();
  siglusAnimateQuake(state, 5, 100, (elapsed) => [elapsed, -elapsed]);
  const call = sceneLayers.calls.at(-1);
  assert.equal(keyframeAt(call, 0).translate, '0px 0px');
  assert.equal(keyframeAt(call, 0.5).translate, '50px -50px');
  assert.equal(keyframeAt(call, 1).translate, '100px -100px');
  assert.equal(state.quakes.get('screen:5').hasDisplacement, true);
  // onfinish removes only its own entry.
  const animation = state.quakes.get('screen:5').animation;
  animation.onfinish();
  assert.equal(state.quakes.has('screen:5'), false);
});

test('display-quake: SiglusDisplay prototype wrappers work on plain-object .call() receivers', () => {
  const {state, cleared} = makeState();
  const plain = {...state, clearedFlag: 0};
  plain.clearStageEffects = function () {
    this.clearedFlag++;
  };
  const proto = SiglusDisplay.prototype;
  assert.equal(proto.startQuake.call(plain, 0, 100, 1, 0, 20, [1, 0], false, false), 100);
  assert.equal(proto.quakeCheck.call(plain, 0), 1);
  assert.equal(proto.startZoomQuake.call(plain, 1, 100, 1, 0, 128, 0, 0), 100);
  proto.endShake.call(plain, 1, 100);
  assert.equal(
    proto.quakeCheck.call(plain, 1),
    2,
    'zoom ending reports b4=2 through the prototype',
  );
  proto.shake.call(plain, 1);
  proto.dizzy.call(plain, 0, 4);
  proto.endEffect.call(plain);
  assert.equal(plain.clearedFlag, 1, 'own clearStageEffects stub honoured on plain receivers');
  proto.endLayerEffects.call(plain);
  assert.equal(proto.isQuakeActive.call(plain, 0), true);
  assert.equal(typeof proto.quakeRemainingMs.call(plain, 0), 'number');
  assert.equal(cleared(), 0, 'plain receiver stub replaces the display callback');
});

test('display-quake: display.ts re-exports the extracted helpers unchanged', () => {
  assert.equal(displayStartQuake, siglusStartQuake);
  assert.equal(displayStartZoomQuake, siglusStartZoomQuake);
  assert.equal(displayEndShake, siglusEndShake);
});
