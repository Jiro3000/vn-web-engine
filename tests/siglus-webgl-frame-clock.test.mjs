import assert from 'node:assert/strict';
import test from 'node:test';
import {
  composeSiglusRenderEffect,
  evaluateSiglusObjectFrame,
  evaluateSiglusQuakeFrame,
  evaluateSiglusSceneFrame,
  siglusFrameEasingFunction,
  siglusGanSequenceKey,
} from '../dist/engines/siglus/webgl/frame-clock.js';
import {
  siglusVecQuakeDisplacement,
  siglusZoomQuakePermille,
} from '../dist/engines/siglus/display-quake.js';
import {weatherParticle} from '../dist/engines/siglus/weather.js';

/**
 * Deterministic frame-clock tests: every evaluation uses the frozen
 * timestamp T0 (or explicit offsets from it); no wall clock is read, so
 * expectations are exact integers derived from the native tick math at
 * 0x5d3d40 (intEvent eval), 0x637ef0 (effect compose), 0x60a6c3 (zoom
 * quake), and 0x69243c (GAN tick).
 */
const T0 = 10000;

function graphic(overrides = {}) {
  return {image: {}, width: 100, height: 50, x: 0, y: 0, centerX: 0, centerY: 0, ...overrides};
}

function makeObject(overrides = {}) {
  return {
    name: 'obj',
    frames: [graphic()],
    x: 0,
    y: 0,
    visible: true,
    pattern: 0,
    ...overrides,
  };
}

function intEvent(overrides = {}) {
  return {
    mode: 0,
    from: 0,
    target: 100,
    duration: 1000,
    delay: 0,
    easing: 0,
    started: T0,
    endAt: T0 + 1000,
    ...overrides,
  };
}

function assertNear(actual, expected, tolerance, message) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${message ?? 'near'}: expected ${actual} within ${tolerance} of ${expected}`,
  );
}

test('frame-clock: one-shot intEvent linear/quadratic easings, delay hold, and finish to base', () => {
  const linear = makeObject({
    x: 1000,
    intEvents: new Map([
      ['ch:51', intEvent({from: 0, target: 1000, delay: 200, endAt: T0 + 1200})],
    ]),
  });
  assert.equal(evaluateSiglusObjectFrame(linear, T0 + 200).x, 0, 'still in delay holds from');
  assert.equal(evaluateSiglusObjectFrame(linear, T0 + 300).x, 100);
  const finished = evaluateSiglusObjectFrame(linear, T0 + 1200);
  assert.equal(finished.x, 1000, 'finished one-shot falls back to the base/target property');
  assert.equal(finished.events['ch:51'], undefined, 'finished one-shot is not live');

  const quadIn = makeObject({
    y: 255,
    intEvents: new Map([['ch:64', intEvent({from: 255, target: 0, easing: 1})]]),
  });
  // 255 + trunc(-255 * 500^2 / 1000^2) = trunc(191.25) = 191.
  assert.equal(evaluateSiglusObjectFrame(quadIn, T0 + 500).y, 191);

  const quadOut = makeObject({
    y: 255,
    intEvents: new Map([['ch:64', intEvent({from: 255, target: 0, easing: 2})]]),
  });
  // 0 - trunc(-255 * (500-1000)^2 / 1000^2) = trunc(63.75) = 63.
  assert.equal(evaluateSiglusObjectFrame(quadOut, T0 + 500).y, 63);
});

test('frame-clock: loop and turn intEvents wrap with signed remainders (0x5d3d8c/0x5d3d9b)', () => {
  const loop = makeObject({
    x: 42,
    intEvents: new Map([['ch:51', intEvent({mode: 1, from: 0, target: 100, endAt: Infinity})]]),
  });
  assert.equal(evaluateSiglusObjectFrame(loop, T0 + 1250).x, 25);
  assert.equal(evaluateSiglusObjectFrame(loop, T0 + 1250).events['ch:51'], 25);

  const turn = makeObject({
    x: 42,
    intEvents: new Map([['ch:51', intEvent({mode: 2, from: 0, target: 100, endAt: Infinity})]]),
  });
  assert.equal(evaluateSiglusObjectFrame(turn, T0 + 250).x, 25);
  assert.equal(evaluateSiglusObjectFrame(turn, T0 + 1250).x, 75, 'turn reflects past the peak');

  const zeroDuration = makeObject({
    x: 42,
    intEvents: new Map([
      ['ch:51', intEvent({mode: 1, from: 0, target: 77, duration: 0, endAt: Infinity})],
    ]),
  });
  assert.equal(
    evaluateSiglusObjectFrame(zeroDuration, T0 + 500).x,
    77,
    'zero-duration loop uses the established target fallback instead of dividing by zero',
  );
});

test('frame-clock: unknown easing leaves the base current; savedElapsed freezes staged clocks', () => {
  const unknown = makeObject({
    x: 42,
    intEvents: new Map([
      ['ch:51', intEvent({mode: 1, from: 5, target: 105, easing: 9, endAt: Infinity})],
    ]),
  });
  const quad = evaluateSiglusObjectFrame(unknown, T0 + 500);
  assert.equal(quad.x, 42, 'native unknown-easing path never stores a new current');
  assert.equal(quad.events['ch:51'], undefined);

  const staged = makeObject({
    x: 1000,
    intEvents: new Map([
      ['ch:51', intEvent({from: 0, target: 1000, started: 0, savedElapsed: 250, endAt: 1000})],
    ]),
  });
  assert.equal(
    evaluateSiglusObjectFrame(staged, T0 + 99999).x,
    250,
    'unanchored restored events keep their frozen elapsed until a wipe reanchors them',
  );
});

test('frame-clock: WAAPI positionEvents evaluate in pure JS (delay, bezier easing, steps)', () => {
  const axis = (time) => ({
    from: 0,
    started: T0,
    time: {duration: 1000, delay: 200, easing: 'linear', fill: 'backwards', ...time},
  });
  const linear = makeObject({x: 200, positionEvents: {x: axis({})}});
  assert.equal(
    evaluateSiglusObjectFrame(linear, T0 + 100).x,
    0,
    'backwards fill holds from in delay',
  );
  assert.equal(evaluateSiglusObjectFrame(linear, T0 + 700).x, 100);
  assert.equal(evaluateSiglusObjectFrame(linear, T0 + 5000).x, 200);

  const bezier = makeObject({
    x: 200,
    positionEvents: {
      x: axis({
        delay: 0,
        easing: 'cubic-bezier(0.3333333333, 0, 0.6666666667, 0.3333333333)',
      }),
    },
  });
  // The mode-1 eventEasing bezier is the quadratic ease-in: u=0.5 -> 0.25.
  assertNear(evaluateSiglusObjectFrame(bezier, T0 + 500).x, 50, 1, 'bezier ease-in midpoint');

  const steps = makeObject({
    x: 200,
    positionEvents: {x: axis({delay: 0, easing: 'steps(1, end)'})},
  });
  assert.equal(evaluateSiglusObjectFrame(steps, T0 + 999).x, 0);
  assert.equal(evaluateSiglusObjectFrame(steps, T0 + 1000).x, 200);

  const loopWins = makeObject({
    x: 200,
    positionEvents: {x: axis({delay: 0})},
    intEvents: new Map([['ch:51', intEvent({mode: 1, from: 0, target: 100, endAt: Infinity})]]),
  });
  assert.equal(
    evaluateSiglusObjectFrame(loopWins, T0 + 500).x,
    50,
    'looping ch51 intEvent takes precedence over the one-shot axis event',
  );
});

test('frame-clock: horizontalMotion and movement tuples fold as additive deltas', () => {
  const horizontal = makeObject({
    x: 300,
    horizontalMotion: {from: 100, duration: 1000, delay: 0, easing: 0, started: T0},
  });
  const mid = evaluateSiglusObjectFrame(horizontal, T0 + 500);
  assert.equal(mid.x, 200);
  assert.equal(mid.horizontalOffset, -100);
  const done = evaluateSiglusObjectFrame(horizontal, T0 + 1500);
  assert.equal(done.x, 300);
  assert.equal(done.horizontalOffset, 0);

  const movement = makeObject({
    y: 20,
    movement: [50, 1000, 0, 0, 10],
    movementStarted: T0,
  });
  const moving = evaluateSiglusObjectFrame(movement, T0 + 500);
  assert.equal(moving.movementOffset, 30);
  assert.equal(moving.y, 50);
  const settled = evaluateSiglusObjectFrame(movement, T0 + 1500);
  assert.equal(
    settled.movementOffset,
    0,
    'finished movement translate disappears like the DOM path',
  );
  assert.equal(settled.y, 20);
});

test('frame-clock: offsetEvents sum over static rep slots, loop alternation, zero-duration guard', () => {
  const set = makeObject({
    x: 1000,
    positionOffsets: {x: [10, 20]},
    offsetEvents: {
      x: new Map([
        [
          0,
          {
            from: 110,
            started: T0,
            time: {duration: 1000, delay: 0, easing: 'linear', fill: 'backwards'},
          },
        ],
      ]),
    },
  });
  const mid = evaluateSiglusObjectFrame(set, T0 + 500);
  assert.equal(mid.offsetX, 80, 'slot0 interpolates 110->10 (60) plus static slot1 (20)');
  assert.equal(mid.x, 1080);

  const loop = makeObject({
    x: 0,
    positionOffsets: {x: [999]},
    offsetEvents: {
      x: new Map([
        [
          0,
          {
            from: 0,
            to: 100,
            started: T0,
            time: {
              duration: 1000,
              delay: 0,
              easing: 'linear',
              fill: 'both',
              iterations: Infinity,
              direction: 'alternate',
            },
          },
        ],
      ]),
    },
  });
  assert.equal(evaluateSiglusObjectFrame(loop, T0 + 500).offsetX, 50);
  assert.equal(
    evaluateSiglusObjectFrame(loop, T0 + 1250).offsetX,
    75,
    'alternate iteration reverses',
  );

  const zeroLoop = makeObject({
    x: 0,
    positionOffsets: {x: [33]},
    offsetEvents: {
      x: new Map([
        [
          0,
          {
            from: 0,
            to: 100,
            started: T0,
            time: {duration: 0, delay: 0, easing: 'linear', iterations: Infinity},
          },
        ],
      ]),
    },
  });
  assert.equal(
    evaluateSiglusObjectFrame(zeroLoop, T0 + 500).offsetX,
    33,
    'zero-duration infinite offset events sit on the base like the DOM guard',
  );
});

test('frame-clock: scale, rotate, center and z channels evaluate from their intEvents', () => {
  const object = makeObject({
    x: 0,
    y: 0,
    z: 5,
    scale: [2000, 1000],
    scaleEvents: {
      x: {from: 1000, started: T0, time: {duration: 1000, delay: 0, easing: 'linear'}},
    },
    rotateZ: 0,
    positionOffsets: {z: [3, 4]},
    intEvents: new Map([
      ['ch:71', intEvent({from: 0, target: 900})],
      ['ch:77', intEvent({from: 0, target: 20})],
      ['ch:66', intEvent({from: 1000, target: 2000})],
      ['ch:65', intEvent({from: 5, target: 15})],
      ['z_rep:0', intEvent({from: 3, target: 13})],
    ]),
  });
  const quad = evaluateSiglusObjectFrame(object, T0 + 500);
  assert.deepEqual([...quad.scale], [1500, 1000], 'scaleEvents.x interpolates 1000->2000');
  assert.equal(quad.rotateZ, 450);
  assert.deepEqual([...quad.center], [10, 0]);
  assert.equal(quad.scaleZ, 1500);
  // z channel 10 plus z_rep slot0 midpoint 8 plus static slot1 4.
  assert.equal(quad.z, 22);

  const loopScale = makeObject({
    scale: [2000, 1000],
    scaleEvents: {
      x: {from: 0, started: T0, time: {duration: 1000, delay: 0, easing: 'linear'}},
    },
    intEvents: new Map([['ch:67', intEvent({mode: 1, from: 1000, target: 3000, endAt: Infinity})]]),
  });
  assert.deepEqual(
    [...evaluateSiglusObjectFrame(loopScale, T0 + 250).scale],
    [1500, 1000],
    'looping ch67 overrides scaleEvents',
  );
});

test('frame-clock: opacity tuple, tr_rep truncating chain, ch72 loop precedence, alpha byte', () => {
  const fade = makeObject({
    transparency: 0,
    opacity: [0, 1000, 0, 0, 255],
    opacityStarted: T0,
  });
  assert.equal(evaluateSiglusObjectFrame(fade, T0 + 500).transparency, 127);

  const delayed = makeObject({
    transparency: 255,
    opacity: [255, 1000, 500, 0, 0],
    opacityStarted: T0,
  });
  assert.equal(evaluateSiglusObjectFrame(delayed, T0 + 250).transparency, 0, 'delay holds start');
  assert.equal(evaluateSiglusObjectFrame(delayed, T0 + 1000).transparency, 127);

  const chain = makeObject({transparency: 200, trOffsets: [128]});
  const chained = evaluateSiglusObjectFrame(chain, T0);
  assert.equal(chained.transparency, 100, 'trunc(200*128/255) per 0x5feb3f');
  assert.equal(chained.alphaByte, 100);
  assertNear(chained.alpha, 100 / 255, 1e-12);

  const repEvent = makeObject({
    transparency: 255,
    trOffsets: [255],
    intEvents: new Map([['tr_rep:0', intEvent({from: 255, target: 0})]]),
  });
  assert.equal(evaluateSiglusObjectFrame(repEvent, T0 + 500).transparency, 127);

  const loopWins = makeObject({
    transparency: 33,
    opacity: [0, 1000, 0, 0, 255],
    opacityStarted: T0,
    intEvents: new Map([['ch:72', intEvent({mode: 1, from: 0, target: 100, endAt: Infinity})]]),
  });
  assert.equal(
    evaluateSiglusObjectFrame(loopWins, T0 + 250).transparency,
    25,
    'looping ch72 replaces the opacity tuple like the DOM precedence',
  );

  const wrap = makeObject({transparency: 255, trOffsets: [300]});
  const wrapped = evaluateSiglusObjectFrame(wrap, T0);
  assert.equal(wrapped.transparency, 300, 'native compose keeps the unclamped integer chain');
  assert.equal(wrapped.alphaByte, 44, 'sprite copy keeps the low byte (0x6388e6)');
  assertNear(wrapped.alpha, 44 / 255, 1e-12);
});

test('frame-clock: destination and source clip edges evaluate through their edge intEvents', () => {
  const object = makeObject({
    clip: [1, 10, 20, 300, 400],
    sourceClipEnabled: true,
    sourceClipBounds: [5, 6, 70, 80],
    intEvents: new Map([
      ['dstClip:2', intEvent({mode: 1, from: 300, target: 400, endAt: Infinity})],
      ['sourceClip:0', intEvent({from: 5, target: 25})],
    ]),
  });
  const quad = evaluateSiglusObjectFrame(object, T0 + 500);
  assert.deepEqual(
    [quad.clip.enabled, quad.clip.left, quad.clip.top, quad.clip.right, quad.clip.bottom],
    [true, 10, 20, 350, 400],
  );
  assert.deepEqual(
    [
      quad.sourceClip.enabled,
      quad.sourceClip.left,
      quad.sourceClip.top,
      quad.sourceClip.right,
      quad.sourceClip.bottom,
    ],
    [true, 15, 6, 70, 80],
  );

  const plain = evaluateSiglusObjectFrame(makeObject({}), T0);
  assert.equal(plain.clip.enabled, false);
  assert.equal(plain.sourceClip.enabled, false);
});

test('frame-clock: pattern channel, patternCycle boundaries, and GAN precedence', () => {
  const pat = makeObject({
    pattern: 6,
    intEvents: new Map([['ch:90', intEvent({from: 2, target: 6})]]),
  });
  assert.equal(evaluateSiglusObjectFrame(pat, T0 + 500).pattern, 4);

  const cycle = makeObject({
    pattern: 9,
    patternCycle: {count: 4, duration: 1000, started: T0},
  });
  assert.equal(evaluateSiglusObjectFrame(cycle, T0).pattern, 0);
  assert.equal(evaluateSiglusObjectFrame(cycle, T0 + 249).pattern, 0);
  assert.equal(evaluateSiglusObjectFrame(cycle, T0 + 250).pattern, 1);
  assert.equal(evaluateSiglusObjectFrame(cycle, T0 + 999).pattern, 3);
  assert.equal(evaluateSiglusObjectFrame(cycle, T0 + 1000).pattern, 0);
  assert.deepEqual(
    {...evaluateSiglusObjectFrame(cycle, T0 + 250).patternCycle},
    {count: 4, duration: 1000, elapsed: 250, index: 1},
  );

  const frozenCycle = makeObject({
    pattern: 9,
    patternCycle: {count: 4, duration: 1000, started: 0, savedElapsed: 300},
  });
  assert.equal(evaluateSiglusObjectFrame(frozenCycle, T0 + 99999).pattern, 1);
});

test('frame-clock: GAN loop phase, cumulative-end selection, non-loop clamp, empty totals', () => {
  const frames = [
    {pattern: 10, x: 1, y: 2, alpha: 200, duration: 20},
    {pattern: 11, x: 3, y: 4, alpha: 100, duration: 20},
    {pattern: 12, x: 5, y: 6, alpha: 50, duration: 20},
  ];
  const context = {
    ganSequences: new Map([[siglusGanSequenceKey('anim', 2), frames]]),
  };
  const ganObject = (loop) =>
    makeObject({pattern: 99, gan: {file: 'anim', sequence: 2, loop, started: T0}});

  const start = evaluateSiglusObjectFrame(ganObject(true), T0, context);
  assert.equal(start.gan.frameIndex, 0);
  assert.equal(start.pattern, 10, 'GAN frame pattern wins over the stored pattern');
  assert.equal(start.gan.alpha, 200);

  assert.equal(
    evaluateSiglusObjectFrame(ganObject(true), T0 + 20, context).gan.frameIndex,
    0,
    'first cumulative end >= phase (0x6924b9) keeps frame 0 at the boundary',
  );
  assert.equal(evaluateSiglusObjectFrame(ganObject(true), T0 + 21, context).gan.frameIndex, 1);
  assert.equal(
    evaluateSiglusObjectFrame(ganObject(true), T0 + 60, context).gan.frameIndex,
    0,
    'looping clock reduces modulo the total (0x6924a7)',
  );
  const atEnd = evaluateSiglusObjectFrame(ganObject(true), T0 + 41, context);
  assert.deepEqual([atEnd.gan.frameIndex, atEnd.gan.x, atEnd.gan.y], [2, 5, 6]);

  const clamped = evaluateSiglusObjectFrame(ganObject(false), T0 + 5000, context);
  assert.equal(clamped.gan.frameIndex, 2, 'non-looping clock clamps to the final frame');
  assert.equal(clamped.gan.phase, 60);

  const emptyTotals = evaluateSiglusObjectFrame(ganObject(true), T0 + 500, {
    ganSequences: new Map([
      [siglusGanSequenceKey('anim', 2), frames.map((frame) => ({...frame, duration: 0}))],
    ]),
  });
  assert.equal(emptyTotals.gan.frameIndex, 0, 'nonpositive total still selects frame 0 (0x692440)');
  assert.equal(emptyTotals.gan.duration, 0);

  const noFrames = evaluateSiglusObjectFrame(
    makeObject({
      pattern: 3,
      gan: {file: 'anim', sequence: 0, loop: true, elapsed: 500, started: T0},
    }),
    T0 + 500,
  );
  assert.equal(noFrames.gan.frameIndex, -1);
  assert.equal(noFrames.gan.elapsed, 1000);
  assert.equal(noFrames.pattern, 3);
  assert.equal(siglusGanSequenceKey('anim', 2), 'anim:2');
});

test('frame-clock: weather particles are deterministic and share the DOM seed stream', () => {
  const weather = {
    mode: 1,
    params: {0: 3, 1: 0, 2: 5, 3: 5},
    started: T0,
  };
  const object = makeObject({weather});
  const context = {width: 100, height: 80};
  const quad = evaluateSiglusObjectFrame(object, T0 + 500, context);
  assert.equal(quad.weather.mode, 1);
  assert.equal(quad.weather.elapsed, 500);
  assert.equal(quad.weather.particles.length, 3);
  for (const particle of quad.weather.particles) {
    assert.equal(particle.cut, 5);
    assert.ok(particle.opacity >= 0 && particle.opacity <= 1);
    assert.ok(particle.x >= 0 && particle.x < 100, 'type-A particles wrap inside the stage');
  }
  assert.deepEqual(
    evaluateSiglusObjectFrame(object, T0 + 500, context).weather,
    quad.weather,
    'same timestamp, same particles',
  );

  // Replicate renderWeather's seed derivation and compare particle-for-particle.
  let seed = weather.mode;
  for (const value of Object.values(weather.params)) seed = Math.imul(seed ^ value, 16777619);
  const expected = weatherParticle(weather, 100, 80, seed ^ Math.imul(1, 0x9e3779b1))(500);
  assert.deepEqual({...quad.weather.particles[0]}, expected);

  assert.equal(
    evaluateSiglusObjectFrame(makeObject({weather: {...weather, mode: 0}}), T0 + 500, context)
      .weather,
    undefined,
    'weather mode 0 mounts no layer',
  );
  const noStage = evaluateSiglusObjectFrame(object, T0 + 500);
  assert.deepEqual(noStage.weather.particles, [], 'particles need a stage size');
});

test('frame-clock: vector and zoom quakes reuse the native 0x60a3a0 waveforms', () => {
  const vecSpec = {
    started: T0,
    type: 0,
    period: 400,
    cycles: 0,
    decayCycles: 0,
    power: 10,
    direction: [1, 0],
  };
  const expectedVec = siglusVecQuakeDisplacement(400, 0, 0, 10, [1, 0], false);
  for (const elapsed of [0, 37, 100, 250, 399, 400, 1234]) {
    const quake = evaluateSiglusQuakeFrame([vecSpec], T0 + elapsed);
    assert.deepEqual([quake.dx, quake.dy], [...expectedVec(elapsed)], `vec at ${elapsed}ms`);
    assert.equal(quake.active, true, 'infinite quake stays active');
    assert.equal(quake.zoomPermille, 1000);
  }

  const zoomSpec = {
    started: T0,
    type: 2,
    period: 400,
    cycles: 1,
    decayCycles: 1,
    power: 128,
  };
  // power 128: peak = trunc(0x3e800 / 128) = 2000, mid = 1500 (0x60a6f1..0x60a705).
  const expectedZoom = siglusZoomQuakePermille(400, 1, 1, 128);
  for (const elapsed of [0, 50, 100, 200, 300, 500, 799]) {
    assert.equal(
      evaluateSiglusQuakeFrame([zoomSpec], T0 + elapsed).zoomPermille,
      expectedZoom(elapsed),
      `zoom at ${elapsed}ms`,
    );
  }
  assert.equal(evaluateSiglusQuakeFrame([zoomSpec], T0).zoomPermille, 1000);
  assert.equal(evaluateSiglusQuakeFrame([zoomSpec], T0 + 50).zoomPermille, 1125);
  assert.equal(evaluateSiglusQuakeFrame([zoomSpec], T0 + 100).zoomPermille, 1500);
  assert.equal(
    evaluateSiglusQuakeFrame([zoomSpec], T0 + 200).zoomPermille,
    2000,
    'peak at the half period',
  );
  const expired = evaluateSiglusQuakeFrame([zoomSpec], T0 + 800);
  assert.equal(expired.zoomPermille, 1000, 'decay reaches zero at the finite total');
  assert.equal(expired.active, false);

  const clamped = evaluateSiglusQuakeFrame([{...zoomSpec, power: 999}], T0 + 100);
  assert.equal(
    clamped.zoomPermille,
    128500,
    'power clamps to 255 before the peak division (0x60a6e1)',
  );
});

test('frame-clock: quake steps, ending fade, frozen clocks, and corner folding', () => {
  const steps = {
    started: T0,
    type: 'steps',
    steps: [
      [3, 4, 100],
      [-2, 1, 100],
    ],
  };
  assert.deepEqual(
    (() => {
      const q = evaluateSiglusQuakeFrame([steps], T0 + 50);
      return [q.dx, q.dy, q.active];
    })(),
    [3, 4, true],
  );
  assert.deepEqual(
    (() => {
      const q = evaluateSiglusQuakeFrame([steps], T0 + 150);
      return [q.dx, q.dy];
    })(),
    [-2, 1],
  );
  const done = evaluateSiglusQuakeFrame([steps], T0 + 200);
  assert.deepEqual([done.dx, done.dy, done.active], [0, 0, false]);

  const expectedVec = siglusVecQuakeDisplacement(400, 0, 0, 10, [1, 0], false);
  const ending = {
    started: T0,
    type: 0,
    period: 400,
    cycles: 0,
    decayCycles: 0,
    power: 10,
    direction: [1, 0],
    endDuration: 1000,
    endStarted: T0 + 1000,
    endBaseElapsed: 500,
  };
  // At +1500 the raw waveform is at 500+500=1000ms scaled by 1 - 500/1000.
  const faded = evaluateSiglusQuakeFrame([ending], T0 + 1500);
  assert.equal(faded.dx, Math.trunc(expectedVec(1000)[0] * 0.5));
  assert.equal(evaluateSiglusQuakeFrame([ending], T0 + 2000).active, false);

  const frozen = evaluateSiglusQuakeFrame(
    [{...ending, endDuration: undefined, endStarted: undefined, savedElapsed: 250, started: 0}],
    T0 + 99999,
  );
  assert.equal(frozen.dx, expectedVec(250)[0], 'savedElapsed freezes staged quakes');

  const quad = evaluateSiglusObjectFrame(makeObject({x: 10, y: 20}), T0 + 50, {
    width: 200,
    height: 100,
    quakes: [steps],
  });
  assert.deepEqual([quad.quake.dx, quad.quake.dy], [3, 4]);
  assert.deepEqual(
    [...quad.corners[0]],
    [quad.placedX + 3, quad.placedY + 4],
    'quake translation folds into the stage-space corners',
  );
});

test('frame-clock: stage-effect composition folds currents with the 0x637ef0 byte stages', () => {
  const slot = (props, events = new Map()) => ({
    props: new Map(Object.entries(props).map(([key, value]) => [Number(key), value])),
    events,
  });

  const mono = composeSiglusRenderEffect(
    [
      ['38.0', slot({3: 128})],
      ['38.1', slot({3: 128})],
    ],
    T0,
  );
  assert.equal(mono.mono, 192, '255 - trunc(127*127/255) screen blend');

  const tinted = composeSiglusRenderEffect([['38.0', slot({10: 255, 7: 200, 8: 100, 9: 50})]], T0);
  assert.deepEqual(
    [tinted.colorR, tinted.colorG, tinted.colorB, tinted.colorRate],
    [200, 100, 50, 255],
  );

  const saturated = composeSiglusRenderEffect(
    [
      ['38.0', slot({11: 200})],
      ['38.1', slot({11: 100})],
    ],
    T0,
  );
  assert.equal(saturated.addR, 255, 'adds saturate instead of wrapping');
  assert.ok(Array.isArray(saturated.colorMatrix) && saturated.colorMatrix.length === 20);

  const animated = composeSiglusRenderEffect(
    [['38.0', slot({5: 10}, new Map([[19, intEvent({from: 10, target: 110})]]))]],
    T0 + 500,
  );
  assert.equal(animated.bright, 60, 'channel 19 (prop 5) current folds in at the timestamp');

  const animatedX = composeSiglusRenderEffect(
    [['38.0', slot({}, new Map([[14, intEvent({from: 0, target: 100})]]))]],
    T0 + 500,
  );
  assert.equal(animatedX.x, 50);

  assert.equal(
    composeSiglusRenderEffect([['38.0', slot({})]], T0),
    undefined,
    'an all-zero slot composes to nothing',
  );
});

test('frame-clock: ranged quad effects, EXCALL gating, and the screen effect in scenes', () => {
  const slot = (props) => ({
    props: new Map(Object.entries(props).map(([key, value]) => [Number(key), value])),
    events: new Map(),
  });
  // Props 28/29 are begin/end order; the end order defaults to 0, so
  // the fixture spells out the full native range.
  const ranged = slot({3: 200, 28: 10, 29: 100});
  const context = {stageEffects: new Map([['38.0', ranged]])};
  assert.equal(
    evaluateSiglusObjectFrame(makeObject({order: 5}), T0, context).effect,
    undefined,
    'order 5 is before the effect begin order',
  );
  const inside = evaluateSiglusObjectFrame(makeObject({order: 10}), T0, context);
  assert.equal(inside.effect.mono, 200);
  assert.equal(inside.effect.affectAll, false);

  const affecting = evaluateSiglusObjectFrame(makeObject({order: 10}), T0, {
    ...context,
    messageOrderLayer: [10, 0],
  });
  assert.equal(affecting.effect.affectAll, true, 'range covering the message window affects all');

  const excall = {stageEffects: new Map([['65.1.0', slot({3: 128})]])};
  assert.equal(evaluateSiglusObjectFrame(makeObject({}), T0, excall).effect.mono, 128);
  assert.equal(
    evaluateSiglusObjectFrame(makeObject({}), T0, {...excall, excallAllocated: false}).effect,
    undefined,
    'explicitly unallocated EXCALL suppresses 65.1 slots',
  );

  const scene = evaluateSiglusSceneFrame(new Map([[0, makeObject({name: 'bg'})]]), T0, {
    stageEffects: new Map([
      ['70.0', slot({3: 128})],
      ['38.0', slot({3: 200})],
    ]),
  });
  assert.equal(scene.effect.mono, 128);
  assert.equal(scene.effect.affectAll, true, 'screen effects affect the whole stage');
  assert.equal(scene.quads[0].effect.mono, 200, 'front slot applies per quad');
  assert.equal(scene.stageEffects.length, 1, 'front slots are also composed individually');
  assert.equal(scene.stageEffects[0].mono, 200);
});

test('frame-clock: color channels and the parsed color matrix', () => {
  const object = makeObject({
    colorProps: {bright: 10},
    intEvents: new Map([['ch:73', intEvent({from: 0, target: 255})]]),
  });
  const quad = evaluateSiglusObjectFrame(object, T0 + 500);
  assert.equal(quad.color.mono, 127);
  assert.equal(quad.color.bright, 10);
  assert.ok(Array.isArray(quad.colorMatrix) && quad.colorMatrix.length === 20);
  // Row 0 diagonal: mono*lumR + (1-mono) = 0.498*0.2989 + 0.502 = 0.6508.
  assert.equal(quad.colorMatrix[0], 0.6508);

  const neutral = evaluateSiglusObjectFrame(makeObject({}), T0);
  assert.equal(neutral.colorMatrix, undefined);
  assert.deepEqual(
    {...neutral.color},
    {
      mono: 0,
      reverse: 0,
      bright: 0,
      dark: 0,
      colorRate: 0,
      addR: 0,
      addG: 0,
      addB: 0,
      colorR: 0,
      colorG: 0,
      colorB: 0,
    },
  );
});

test('frame-clock: quad geometry placement, scale/rotate about the pivot, clips to uvs', () => {
  const frameGraphic = graphic({x: 10, y: 20, centerX: 30, centerY: 25});
  const object = makeObject({
    frames: [frameGraphic],
    x: 100,
    y: 200,
    center: [5, 5],
    sourceClipEnabled: true,
    sourceClipBounds: [25, 10, 75, 40],
  });
  const quad = evaluateSiglusObjectFrame(object, T0);
  assert.deepEqual([quad.placedX, quad.placedY], [75, 190]);
  assert.deepEqual([...quad.pivot], [110, 220]);
  assert.deepEqual(
    quad.corners.map((corner) => [...corner]),
    [
      [75, 190],
      [175, 190],
      [175, 240],
      [75, 240],
    ],
  );
  assert.deepEqual(
    quad.uvs.map((uv) => [...uv]),
    [
      [0.25, 0.2],
      [0.75, 0.2],
      [0.75, 0.8],
      [0.25, 0.8],
    ],
  );

  const scaled = evaluateSiglusObjectFrame({...object, scale: [2000, 2000]}, T0);
  assert.deepEqual([...scaled.corners[0]], [40, 160], 'scale doubles offsets from the pivot');

  const rotated = evaluateSiglusObjectFrame({...object, rotateZ: 900}, T0);
  assertNear(rotated.corners[0][0], 140, 1e-6, 'rotated TL x');
  assertNear(rotated.corners[0][1], 185, 1e-6, 'rotated TL y');

  const group = evaluateSiglusObjectFrame(makeObject({frames: []}), T0);
  assert.equal(group.corners, undefined, 'groups without a graphic have no quad corners');
});

test('frame-clock: masks evaluate their offset events at the timestamp', () => {
  const object = makeObject({mask: 2});
  const context = {
    masks: new Map([
      [
        2,
        {
          name: 'wipe',
          x: 10,
          y: 20,
          xEvent: intEvent({mode: 1, from: 10, target: 110, endAt: Infinity}),
        },
      ],
    ]),
  };
  const quad = evaluateSiglusObjectFrame(object, T0 + 500, context);
  assert.deepEqual({...quad.mask}, {slot: 2, name: 'wipe', x: 60, y: 20});
  assert.equal(evaluateSiglusObjectFrame(object, T0, {}).mask, undefined);
});

test('frame-clock: scene ordering, hidden exclusion, children origins, shared timestamp', () => {
  const loopEvent = () =>
    new Map([['ch:51', intEvent({mode: 1, from: 0, target: 100, endAt: Infinity})]]);
  const objects = new Map([
    [5, makeObject({name: 'late-layer', layer: 10, intEvents: loopEvent()})],
    [2, makeObject({name: 'early-layer', layer: 5, intEvents: loopEvent()})],
    [1, makeObject({name: 'second-order', order: 1, intEvents: loopEvent()})],
    [9, makeObject({name: 'hidden', visible: false, intEvents: loopEvent()})],
  ]);
  const scene = evaluateSiglusSceneFrame(objects, T0 + 500, {width: 800, height: 600});
  assert.deepEqual(
    scene.quads.map((quad) => quad.slotId),
    [2, 5, 1],
    'native order: order, then layer, then slot',
  );
  assert.deepEqual(
    scene.quads.map((quad) => quad.x),
    [50, 50, 50],
    'every object evaluates at the same unified timestamp',
  );
  assert.equal(scene.now, T0 + 500);
  assert.deepEqual([scene.width, scene.height], [800, 600]);
  assert.deepEqual({...scene.quake}, {dx: 0, dy: 0, zoomPermille: 1000, active: false});

  const parent = makeObject({
    x: 10,
    y: 20,
    children: new Map([[3, makeObject({name: 'child', x: 5, y: 7})]]),
  });
  const quad = evaluateSiglusObjectFrame(parent, T0);
  assert.equal(quad.children.length, 1);
  assert.equal(quad.children[0].slotId, 3);
  assert.deepEqual([quad.children[0].x, quad.children[0].y], [15, 27]);
});

test('frame-clock: determinism, immutability, no live-object mutation, validation', () => {
  const object = makeObject({
    x: 1000,
    transparency: 0,
    opacity: [0, 1000, 0, 0, 255],
    opacityElapsed: 250,
    intEvents: new Map([['ch:51', intEvent({mode: 1, from: 0, target: 100, endAt: Infinity})]]),
  });
  const before = JSON.stringify({
    x: object.x,
    opacityStarted: object.opacityStarted,
    events: [...object.intEvents.keys()],
  });
  const first = evaluateSiglusObjectFrame(object, T0 + 500);
  const second = evaluateSiglusObjectFrame(object, T0 + 500);
  assert.equal(JSON.stringify(first), JSON.stringify(second), 'same timestamp, identical snapshot');
  assert.equal(first.x, 50);
  assert.equal(first.transparency, 191, 'opacityElapsed alone drives the frozen fade clock');

  assert.ok(Object.isFrozen(first));
  assert.ok(Object.isFrozen(first.scale));
  assert.ok(Object.isFrozen(first.color));
  assert.ok(Object.isFrozen(first.clip));
  assert.ok(Object.isFrozen(first.events));
  assert.ok(Object.isFrozen(first.children));
  assert.ok(Object.isFrozen(first.corners));
  assert.throws(() => {
    first.x = 1;
  }, TypeError);
  assert.throws(() => {
    first.scale[0] = 1;
  }, TypeError);

  const after = JSON.stringify({
    x: object.x,
    opacityStarted: object.opacityStarted,
    events: [...object.intEvents.keys()],
  });
  assert.equal(after, before, 'evaluation never rewrites the live object clocks');
  assert.equal(object.opacityStarted, undefined);

  assert.throws(() => evaluateSiglusObjectFrame(object, Number.NaN), TypeError);
  assert.throws(() => evaluateSiglusObjectFrame(object, Infinity), TypeError);
  assert.throws(() => evaluateSiglusObjectFrame(null, T0), TypeError);
  assert.throws(() => evaluateSiglusSceneFrame(null, T0), TypeError);
  assert.throws(() => evaluateSiglusSceneFrame(new Map(), Number.NaN), TypeError);
});

test('frame-clock easing helper: bezier presets and steps are pure functions', () => {
  const linear = siglusFrameEasingFunction('linear');
  assert.equal(linear(0.37), 0.37);
  const easeInQuad = siglusFrameEasingFunction(
    'cubic-bezier(0.3333333333, 0, 0.6666666667, 0.3333333333)',
  );
  assertNear(easeInQuad(0.5), 0.25, 1e-6);
  assertNear(easeInQuad(0), 0, 0);
  assertNear(easeInQuad(1), 1, 0);
  const steps = siglusFrameEasingFunction('steps(4, end)');
  assert.equal(steps(0), 0);
  assert.equal(steps(0.3), 0.25);
  assert.equal(steps(1), 1);
  assert.equal(siglusFrameEasingFunction(undefined)(0.42), 0.42);
});
