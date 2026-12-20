import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateSiglusObjectFrame,
  siglusEvaluatePatternState,
  siglusPatternCutGraphic,
  siglusPatternCycleIndex,
} from '../dist/engines/siglus/webgl/frame-clock.js';
import {
  partitionSiglusHybridZOrder,
  renderWebGlSceneInternal,
  siglusIsGlOwnedForHybridBarrier,
  siglusIsWebGlOwnedSprite,
  siglusPatternFramesAvailableFor,
  siglusRenderSceneNeedsContinuousFrames,
  siglusSceneContinuousFrameReasons,
  siglusSetWebGlScenePaused,
  siglusWebGlAdjustedNow,
  siglusWebGlLiveAssetsFor,
} from '../dist/engines/siglus/display-webgl.js';

/**
 * Wave 3 lane 2: native GPU frame selection for `patternCycle` and
 * `ch:90` (patno int_event). Every expectation is evaluated at a frozen
 * timestamp from synthetic pixel buffers; no wall clock is read.
 *
 * Native semantics pinned by the frame-clock implementation:
 * - IntEvent eval leaf 0x5d3d40: signed `cur_time - delay`
 *   (0x5d3d53..0x5d3d56), mode-0 finish latch `mov dword ptr
 *   [ecx+0x20], -1` at 0x5d3d70 leaving base_value, mode-1 `idiv` at
 *   0x5d3d8c, mode-2 period doubling/reflection at 0x5d3d97..0x5d3da7,
 *   easing selector field +0x24 at 0x5d3da9 and `cvttsd2si`
 *   truncations at 0x5d3de4/0x5d3e29/0x5d3e6b.
 * - Patno/pattern field +0x374 setter 0x5ff2c0; `$sys_change_mark`
 *   arms the 11-step 1000 ms pattern cycle.
 * - Per-cut geometry comes from the selected Graphic's
 *   x/y/width/height/centerX/centerY; negative/out-of-range/missing
 *   cuts contribute no quad geometry.
 */

const T0 = 10000;

function makeGraphic(width = 8, height = 6, overrides = {}) {
  return {
    image: {width, height},
    width,
    height,
    x: 0,
    y: 0,
    centerX: 0,
    centerY: 0,
    pixels: new Uint8ClampedArray(width * height * 4).fill(255),
    ...overrides,
  };
}

function makeSprite(name, frames, overrides = {}) {
  return {
    name,
    type: 0,
    frames,
    x: 100,
    y: 200,
    visible: true,
    pattern: 0,
    layer: 0,
    order: 0,
    ...overrides,
  };
}

function intEvent(overrides = {}) {
  return {
    mode: 0,
    from: 0,
    target: 1,
    duration: 1000,
    delay: 0,
    easing: 0,
    started: T0,
    endAt: T0 + 1000,
    ...overrides,
  };
}

const CUTS = [
  makeGraphic(10, 8, {x: 0, y: 0, centerX: 0, centerY: 0}),
  makeGraphic(12, 10, {x: 4, y: 6, centerX: 2, centerY: 3}),
  makeGraphic(14, 12, {x: -2, y: 8, centerX: 1, centerY: 4}),
  makeGraphic(16, 14, {x: 6, y: -4, centerX: 3, centerY: 2}),
];

// --- patternCycle frame selection -------------------------------------------

test('patternCycle selects cuts by elapsed time, clamps the index, and freezes staged clocks', () => {
  const cycle = {count: 4, duration: 400, started: T0};
  const object = makeSprite('cloud', CUTS, {
    pattern: 99,
    center: [5, 7],
    patternCycle: cycle,
  });

  assert.equal(evaluateSiglusObjectFrame(object, T0).pattern, 0);
  assert.equal(evaluateSiglusObjectFrame(object, T0 + 99).pattern, 0);
  assert.equal(evaluateSiglusObjectFrame(object, T0 + 100).pattern, 1);
  assert.equal(evaluateSiglusObjectFrame(object, T0 + 399).pattern, 3);
  assert.equal(evaluateSiglusObjectFrame(object, T0 + 400).pattern, 0);
  assert.equal(evaluateSiglusObjectFrame(object, T0 + 1599).pattern, 3, 'clamped at count-1');
  assert.deepEqual(
    {...evaluateSiglusObjectFrame(object, T0 + 250).patternCycle},
    {count: 4, duration: 400, elapsed: 250, index: 2},
  );
  assert.deepEqual(siglusPatternCycleIndex(cycle, 99, T0 + 100), {index: 1, elapsed: 100});
  assert.deepEqual(siglusPatternCycleIndex(cycle, 7, T0 + 10), {index: 0, elapsed: 10});

  // One-frame / zero-duration cycles fall back to the base pattern.
  const degenerate = makeSprite('static', CUTS, {
    pattern: 2,
    patternCycle: {count: 0, duration: 100, started: T0},
  });
  assert.equal(evaluateSiglusObjectFrame(degenerate, T0 + 250).pattern, 2);
  const zeroDuration = makeSprite('static-dur', CUTS, {
    pattern: 1,
    patternCycle: {count: 4, duration: 0, started: T0},
  });
  assert.equal(evaluateSiglusObjectFrame(zeroDuration, T0 + 250).pattern, 1);

  // Staged (savedElapsed) cycles stay frozen at the saved offset.
  const frozen = makeSprite('frozen', CUTS, {
    patternCycle: {count: 4, duration: 400, started: 0, savedElapsed: 150},
  });
  assert.equal(evaluateSiglusObjectFrame(frozen, T0).pattern, 1);
  assert.equal(evaluateSiglusObjectFrame(frozen, T0 + 999999).pattern, 1);
});

test('patternCycle resolves per-cut geometry and hides missing/out-of-range cuts', () => {
  const object = makeSprite('cloud', CUTS, {
    pattern: 0,
    order: 1,
    center: [5, 7],
    patternCycle: {count: 4, duration: 400, started: T0},
  });
  const cut0 = evaluateSiglusObjectFrame(object, T0);
  assert.equal(cut0.pattern, 0);
  assert.deepEqual([cut0.width, cut0.height], [10, 8]);
  assert.deepEqual([cut0.placedX, cut0.placedY], [95, 193]);
  assert.deepEqual([...cut0.pivot], [100, 200]);

  const cut1 = evaluateSiglusObjectFrame(object, T0 + 100);
  assert.equal(cut1.pattern, 1);
  assert.deepEqual([cut1.width, cut1.height], [12, 10]);
  assert.deepEqual([cut1.placedX, cut1.placedY], [97, 196]);
  assert.deepEqual([...cut1.pivot], [104, 206]);
  assert.deepEqual(
    cut1.corners.map((corner) => [...corner]),
    [
      [97, 196],
      [109, 196],
      [109, 206],
      [97, 206],
    ],
  );

  const cut2 = evaluateSiglusObjectFrame(object, T0 + 200);
  assert.deepEqual([cut2.width, cut2.height], [14, 12]);
  assert.deepEqual([cut2.placedX, cut2.placedY], [92, 197]);

  const cut3 = evaluateSiglusObjectFrame(object, T0 + 300);
  assert.deepEqual([cut3.width, cut3.height], [16, 14]);
  assert.deepEqual([cut3.placedX, cut3.placedY], [98, 187]);

  // Count beyond the decoded cuts: selected pattern is still reported,
  // but the missing cut yields no geometry (hidden quad).
  const missing = makeSprite('partial', CUTS.slice(0, 2), {
    patternCycle: {count: 4, duration: 400, started: T0},
  });
  const hidden = evaluateSiglusObjectFrame(missing, T0 + 200);
  assert.equal(hidden.pattern, 2);
  assert.equal(hidden.width, undefined);
  assert.equal(hidden.corners, undefined);
  assert.equal(siglusPatternCutGraphic(missing, 2), undefined);
  assert.equal(siglusPatternCutGraphic(missing, -1), undefined);
  assert.equal(siglusPatternCutGraphic(missing, 1), CUTS[1]);
});

test('scene-pause clock freezes patternCycle and ch:90 selection together', () => {
  let raw = T0;
  const state = {webglNow: () => raw};
  const cycle = makeSprite('cloud', CUTS, {
    patternCycle: {count: 4, duration: 400, started: T0},
  });
  const pat = makeSprite('sparkle', CUTS, {
    pattern: 0,
    intEvents: new Map([['ch:90', intEvent({from: 0, target: 3, started: T0})]]),
  });
  siglusSetWebGlScenePaused(state, true);
  raw = T0 + 5000;
  const pausedNow = siglusWebGlAdjustedNow(state);
  assert.equal(pausedNow, T0);
  assert.equal(evaluateSiglusObjectFrame(cycle, pausedNow).pattern, 0);
  assert.equal(evaluateSiglusObjectFrame(pat, pausedNow).pattern, 0);

  siglusSetWebGlScenePaused(state, false);
  raw = T0 + 5100;
  const resumedNow = siglusWebGlAdjustedNow(state);
  assert.equal(resumedNow, T0 + 100);
  assert.equal(evaluateSiglusObjectFrame(cycle, resumedNow).pattern, 1);
  assert.equal(evaluateSiglusObjectFrame(pat, resumedNow).pattern, 0);
});

// --- ch:90 pat_no_eve intEvent evaluation -----------------------------------

test('ch:90 evaluates oneshot/loop/turn modes, delay, easing, and patno base', () => {
  const make = (event, overrides = {}) =>
    makeSprite('sparkle', CUTS, {
      pattern: 6,
      intEvents: new Map([['ch:90', event]]),
      ...overrides,
    });

  // One-shot: delay holds `from`, linear progresses, finish returns base.
  const oneshot = make(
    intEvent({mode: 0, from: 2, target: 6, duration: 1000, delay: 200, easing: 0}),
  );
  assert.equal(evaluateSiglusObjectFrame(oneshot, T0).pattern, 2);
  assert.equal(evaluateSiglusObjectFrame(oneshot, T0 + 200).pattern, 2);
  assert.equal(evaluateSiglusObjectFrame(oneshot, T0 + 500).pattern, 3);
  assert.equal(evaluateSiglusObjectFrame(oneshot, T0 + 1100).pattern, 5);
  const finished = evaluateSiglusObjectFrame(oneshot, T0 + 1200);
  assert.equal(finished.pattern, 6, 'finished one-shot leaves the patno base');
  assert.equal(finished.events['ch:90'], undefined);

  // Loop wraps via signed remainder (0x5d3d8c).
  const loop = make(intEvent({mode: 1, from: 2, target: 6, easing: 0, endAt: Infinity}));
  assert.equal(evaluateSiglusObjectFrame(loop, T0).pattern, 2);
  assert.equal(evaluateSiglusObjectFrame(loop, T0 + 250).pattern, 3);
  assert.equal(evaluateSiglusObjectFrame(loop, T0 + 500).pattern, 4);
  assert.equal(evaluateSiglusObjectFrame(loop, T0 + 1500).pattern, 4);

  // Turn reflects past the peak (0x5d3d97..0x5d3da7).
  const turn = make(intEvent({mode: 2, from: 0, target: 4, easing: 0, endAt: Infinity}));
  assert.equal(evaluateSiglusObjectFrame(turn, T0 + 250).pattern, 1);
  assert.equal(evaluateSiglusObjectFrame(turn, T0 + 750).pattern, 3);
  assert.equal(evaluateSiglusObjectFrame(turn, T0 + 1250).pattern, 3);
  assert.equal(evaluateSiglusObjectFrame(turn, T0 + 1750).pattern, 1);

  // Easing 0 linear, 1 quadratic-in, 2 quadratic-out, unknown holds base.
  const easeIn = make(intEvent({mode: 0, from: 0, target: 8, duration: 1000, easing: 1}));
  assert.equal(evaluateSiglusObjectFrame(easeIn, T0 + 500).pattern, 2);
  const easeOut = make(intEvent({mode: 0, from: 0, target: 8, duration: 1000, easing: 2}));
  assert.equal(evaluateSiglusObjectFrame(easeOut, T0 + 500).pattern, 6);
  const unknown = make(
    intEvent({mode: 1, from: 0, target: 8, duration: 1000, easing: 3, endAt: Infinity}),
  );
  assert.equal(evaluateSiglusObjectFrame(unknown, T0 + 500).pattern, 6);

  // Negative delay pre-advances the clock.
  const advanced = make(intEvent({mode: 0, from: 0, target: 4, duration: 1000, delay: -500}));
  assert.equal(evaluateSiglusObjectFrame(advanced, T0).pattern, 2);
});

test('ch:90 hides negative and out-of-range cuts and reports the selected cut geometry', () => {
  const loop = makeSprite('sparkle', CUTS, {
    pattern: 0,
    center: [5, 7],
    intEvents: new Map([
      ['ch:90', intEvent({mode: 1, from: -2, target: 2, duration: 1000, endAt: Infinity})],
    ]),
  });
  const negative = evaluateSiglusObjectFrame(loop, T0);
  assert.equal(negative.pattern, -2);
  assert.equal(negative.width, undefined);
  assert.equal(negative.corners, undefined);

  const visible = evaluateSiglusObjectFrame(loop, T0 + 500);
  assert.equal(visible.pattern, 0);
  assert.deepEqual([visible.width, visible.height], [10, 8]);
  assert.deepEqual([visible.placedX, visible.placedY], [95, 193]);

  const cut1 = evaluateSiglusObjectFrame(loop, T0 + 750);
  assert.equal(cut1.pattern, 1);
  assert.deepEqual([cut1.width, cut1.height], [12, 10]);
  assert.deepEqual([cut1.placedX, cut1.placedY], [97, 196]);
  assert.deepEqual([...cut1.pivot], [104, 206]);

  const partial = makeSprite('partial', CUTS.slice(0, 3), {
    pattern: 0,
    intEvents: new Map([
      ['ch:90', intEvent({mode: 1, from: 2, target: 5, duration: 1000, endAt: Infinity})],
    ]),
  });
  const outOfRange = evaluateSiglusObjectFrame(partial, T0 + 500);
  assert.equal(outOfRange.pattern, 3);
  assert.equal(outOfRange.width, undefined);
  assert.equal(outOfRange.corners, undefined);
});

test('siglusEvaluatePatternState exposes the resolved cut exactly as the frame clock does', () => {
  const cycle = makeSprite('cloud', CUTS, {
    patternCycle: {count: 4, duration: 400, started: T0},
  });
  assert.deepEqual(siglusEvaluatePatternState(cycle, T0 + 250), {
    pattern: 2,
    patternCycle: {count: 4, duration: 400, elapsed: 250, index: 2},
  });
  const pat = makeSprite('sparkle', CUTS, {
    pattern: 1,
    intEvents: new Map([['ch:90', intEvent({mode: 1, from: 1, target: 3, endAt: Infinity})]]),
  });
  assert.deepEqual(siglusEvaluatePatternState(pat, T0 + 500), {pattern: 2});
});

// --- Ownership predicate + asset availability -------------------------------

test('ownership predicate unlocks patternCycle/ch:90 only with patternFramesAvailable', () => {
  const cycling = makeSprite('cloud', CUTS, {
    patternCycle: {count: 4, duration: 400, started: T0},
  });
  const stepping = makeSprite('sparkle', CUTS, {
    pattern: 0,
    intEvents: new Map([['ch:90', intEvent({mode: 1, from: 0, target: 3, endAt: Infinity})]]),
  });
  const frame = CUTS[0];

  assert.equal(siglusIsWebGlOwnedSprite(cycling, frame), false, 'no assets stays DOM-owned');
  assert.equal(siglusIsWebGlOwnedSprite(stepping, frame), false, 'no assets stays DOM-owned');
  assert.equal(
    siglusIsWebGlOwnedSprite(cycling, frame, false, true, {patternFramesAvailable: true}),
    true,
    'patternCycle owned when cut frames are available',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(stepping, frame, false, true, {patternFramesAvailable: true}),
    true,
    'ch:90 owned when cut frames are available',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(cycling, frame, false, true, {maskAvailable: true}),
    false,
    'mask availability does not unlock a pattern cycle',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(makeSprite('masked', CUTS, {mask: 1}), frame, false, true, {
      patternFramesAvailable: true,
    }),
    false,
    'pattern availability does not unlock a masked sprite',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(
      makeSprite('toned-cycle', CUTS, {
        tonecurveNo: 2,
        patternCycle: {count: 4, duration: 400, started: T0},
      }),
      frame,
      false,
      undefined,
      {patternFramesAvailable: true},
    ),
    false,
    'tone curve availability still gates a pattern sprite',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(
      makeSprite('parent-cycle', CUTS, {
        children: new Map([[0, makeSprite('kid', CUTS)]]),
        patternCycle: {count: 4, duration: 400, started: T0},
      }),
      frame,
      false,
      true,
      {patternFramesAvailable: true},
    ),
    false,
    'pattern-animated parents keep the full DOM subtree path',
  );
});

test('pattern frame availability requires every distinct decoded cut and the live wrapper preserves base shape', () => {
  const cycling = makeSprite('cloud', CUTS, {
    patternCycle: {count: 4, duration: 400, started: T0},
  });
  const stepping = makeSprite('sparkle', CUTS, {
    pattern: 0,
    intEvents: new Map([['ch:90', intEvent({mode: 1, from: 0, target: 3, endAt: Infinity})]]),
  });
  const plain = makeSprite('plain', [CUTS[0]]);
  assert.equal(siglusPatternFramesAvailableFor(cycling), true);
  assert.equal(siglusPatternFramesAvailableFor(stepping), true);
  assert.equal(siglusPatternFramesAvailableFor(plain), false);
  assert.equal(
    siglusPatternFramesAvailableFor(
      makeSprite('missing', CUTS.slice(0, 3), {
        patternCycle: {count: 4, duration: 400, started: T0},
      }),
    ),
    false,
  );
  assert.equal(
    siglusPatternFramesAvailableFor(
      makeSprite('alias', [CUTS[0], CUTS[0]], {
        patternCycle: {count: 2, duration: 400, started: T0},
      }),
    ),
    false,
    'aliased cuts stay on the DOM fallback',
  );
  assert.equal(
    siglusPatternFramesAvailableFor(
      makeSprite('zero', [makeGraphic(0, 0), CUTS[1]], {
        patternCycle: {count: 2, duration: 400, started: T0},
      }),
    ),
    false,
  );
  assert.equal(
    siglusPatternFramesAvailableFor(
      makeSprite('noImage', [{width: 8, height: 6, x: 0, y: 0, centerX: 0, centerY: 0}, CUTS[1]], {
        patternCycle: {count: 2, duration: 400, started: T0},
      }),
    ),
    false,
  );

  assert.deepEqual(siglusWebGlLiveAssetsFor({}, plain), {
    maskAvailable: false,
    ganAvailable: false,
  });
  assert.deepEqual(siglusWebGlLiveAssetsFor({}, cycling), {
    maskAvailable: false,
    ganAvailable: false,
    patternFramesAvailable: true,
  });
  assert.deepEqual(
    siglusWebGlLiveAssetsFor(
      {},
      makeSprite('sparse', CUTS.slice(0, 2), {
        patternCycle: {count: 4, duration: 400, started: T0},
      }),
    ),
    {maskAvailable: false, ganAvailable: false, patternFramesAvailable: false},
  );
});

// --- Hybrid z-order partition + DOM skip ------------------------------------

test('hybrid z-order: available patternCycle/ch:90 sprites stay GL-owned with zero DOM barrier', () => {
  const state = {};
  const cycling = makeSprite('cloud', CUTS, {
    order: 0,
    layer: 0,
    patternCycle: {count: 4, duration: 400, started: T0},
  });
  const stepping = makeSprite('sparkle', CUTS, {
    order: 1,
    layer: 0,
    pattern: 0,
    intEvents: new Map([['ch:90', intEvent({mode: 1, from: 0, target: 3, endAt: Infinity})]]),
  });
  const hero = makeSprite('hero', [CUTS[0]], {order: 10, layer: 0});
  const objects = [cycling, stepping, hero];
  const frames = new Map([
    [cycling, CUTS[0]],
    [stepping, CUTS[0]],
    [hero, CUTS[0]],
  ]);
  const partition = partitionSiglusHybridZOrder(objects, (object) =>
    siglusIsGlOwnedForHybridBarrier(state, object, frames.get(object)),
  );
  assert.equal(partition.hasBarrier, false, 'no DOM barrier');
  assert.deepEqual(partition.domOwned, []);
  assert.deepEqual(partition.glOwned, objects);
  assert.deepEqual(
    partition.glBelowBarrier,
    objects,
    'foreground hero stays GL-owned above cyclers',
  );
  assert.deepEqual(partition.glAtOrAboveBarrier, []);

  // The DOM-skip predicate agrees with the partition for every sprite.
  for (const object of objects) {
    assert.equal(
      siglusIsWebGlOwnedSprite(
        object,
        frames.get(object),
        false,
        true,
        siglusWebGlLiveAssetsFor(state, object),
      ),
      true,
    );
  }
});

test('hybrid z-order: missing or aliased pattern cuts gracefully fall back to DOM barrier', () => {
  const state = {};
  const missing = makeSprite('missing-bg', CUTS.slice(0, 2), {
    order: 0,
    layer: 0,
    patternCycle: {count: 4, duration: 400, started: T0},
  });
  const hero = makeSprite('hero', [CUTS[0]], {order: 10, layer: 0});
  const partition = partitionSiglusHybridZOrder([missing, hero], (object) =>
    siglusIsGlOwnedForHybridBarrier(state, object, object.frames?.[0]),
  );
  assert.equal(partition.hasBarrier, true, 'missing cut frames form a DOM barrier');
  assert.deepEqual(partition.barrier, [0, 0]);
  assert.deepEqual(partition.domOwned, [missing]);
  assert.deepEqual(partition.glOwned, [hero]);
  assert.deepEqual(partition.glAtOrAboveBarrier, [hero], 'foreground falls back above the barrier');
  assert.equal(
    siglusIsWebGlOwnedSprite(
      missing,
      CUTS[0],
      false,
      true,
      siglusWebGlLiveAssetsFor(state, missing),
    ),
    false,
  );

  const alias = makeSprite('alias-bg', [CUTS[0], CUTS[0]], {
    order: 0,
    layer: 0,
    patternCycle: {count: 2, duration: 400, started: T0},
  });
  const aliasPartition = partitionSiglusHybridZOrder([alias, hero], (object) =>
    siglusIsGlOwnedForHybridBarrier(state, object, object.frames?.[0]),
  );
  assert.equal(aliasPartition.hasBarrier, true);
  assert.deepEqual(aliasPartition.domOwned, [alias]);
});

// --- Presenter: cut texture selection + hidden-cut visibility ---------------

function makePresenterHarness() {
  const cache = new Map();
  const uploads = [];
  const pinned = new Set();
  const frames = [];
  const presenter = {
    textureCache: {
      get(key) {
        return cache.get(key);
      },
      upload(key, kind, source) {
        const handle = {key, kind, source, width: source.width, height: source.height};
        cache.set(key, handle);
        uploads.push({key, kind, width: source.width, height: source.height});
        return handle;
      },
      pin(key) {
        pinned.add(key);
      },
      unpin(key) {
        pinned.delete(key);
      },
    },
    compositor: {
      renderScene(scene, resolvers, options) {
        const resolved = scene.quads.map((quad) => ({
          quad,
          handle: resolvers.textureForQuad(quad),
        }));
        frames.push({scene, resolved, options});
      },
    },
  };
  return {presenter, cache, uploads, pinned, frames};
}

function makeState() {
  return {
    width: 800,
    height: 600,
    compositorModeValue: 'webgl2',
    resolvedCompositorModeValue: 'webgl2',
    webglPresented: false,
    webglDisposed: false,
    webglPresentCount: 0,
    webglPresentFailures: 0,
  };
}

test('presenter uploads the selected patternCycle cut texture and keeps foreground GL-owned', () => {
  const {presenter, uploads, pinned, frames} = makePresenterHarness();
  const state = makeState();
  const cycling = makeSprite('cloud', CUTS, {
    order: 0,
    layer: 0,
    center: [5, 7],
    patternCycle: {count: 4, duration: 400, started: T0},
  });
  const hero = makeSprite('hero', [makeGraphic(20, 30)], {order: 10, layer: 0});

  const first = renderWebGlSceneInternal(state, presenter, [cycling, hero], undefined, T0, null);
  assert.equal(first.drawn.has('cloud'), true);
  assert.equal(first.drawn.has('hero'), true, 'foreground remains GL-drawn above cycler');
  assert.equal(state.webglHybridBarrier, undefined, 'no hybrid barrier from patternCycle');
  assert.equal(state.webglHybridFallbackCount, 0);
  assert.equal(uploads.length, 2);
  assert.equal(uploads[0].key, 'graphic:5:cloud:0:10x8');
  assert.equal(uploads[0].width, 10);
  assert.equal(uploads[0].key !== uploads[1].key, true);
  assert.equal(pinned.size, 0, 'frame textures unpinned after present');

  let entry = frames.at(-1).resolved[0];
  assert.equal(entry.quad.pattern, 0);
  assert.deepEqual([entry.quad.width, entry.quad.height], [10, 8]);
  assert.deepEqual([entry.quad.placedX, entry.quad.placedY], [95, 193]);
  assert.equal(entry.handle.key, 'graphic:5:cloud:0:10x8');

  const second = renderWebGlSceneInternal(
    state,
    presenter,
    [cycling, hero],
    undefined,
    T0 + 100,
    null,
  );
  assert.equal(second.drawn.has('cloud'), true);
  entry = frames.at(-1).resolved[0];
  assert.equal(entry.quad.pattern, 1);
  assert.deepEqual([entry.quad.width, entry.quad.height], [12, 10]);
  assert.deepEqual([entry.quad.placedX, entry.quad.placedY], [97, 196]);
  assert.equal(entry.handle.key, 'graphic:5:cloud:1:12x10');
  assert.deepEqual([entry.handle.width, entry.handle.height], [12, 10]);
  assert.equal(entry.handle.source.data, CUTS[1].pixels);
  assert.equal(uploads.length, 3, 'each cut uploads under its own cut-index key');
  // A repeat present at the same cut reuses the cached texture.
  renderWebGlSceneInternal(state, presenter, [cycling, hero], undefined, T0 + 100, null);
  assert.equal(uploads.length, 3, 'same cut reuses the cached GPU texture');
  assert.equal(pinned.size, 0);
});

test('presenter uploads ch:90 cut textures and marks hidden negative cuts as drawn', () => {
  const {presenter, uploads, pinned, frames} = makePresenterHarness();
  const state = makeState();
  const stepping = makeSprite('sparkle', CUTS, {
    order: 0,
    layer: 0,
    center: [5, 7],
    pattern: 0,
    intEvents: new Map([
      ['ch:90', intEvent({mode: 1, from: 0, target: 3, duration: 1000, endAt: Infinity})],
    ]),
  });
  const hero = makeSprite('hero', [makeGraphic(20, 30)], {order: 10, layer: 0});

  const mid = renderWebGlSceneInternal(
    state,
    presenter,
    [stepping, hero],
    undefined,
    T0 + 500,
    null,
  );
  assert.equal(mid.drawn.has('sparkle'), true);
  assert.equal(mid.drawn.has('hero'), true);
  assert.equal(state.webglHybridBarrier, undefined);
  let entry = frames.at(-1).resolved[0];
  assert.equal(entry.quad.pattern, 1);
  assert.deepEqual([entry.quad.width, entry.quad.height], [12, 10]);
  assert.deepEqual([entry.quad.placedX, entry.quad.placedY], [97, 196]);
  assert.equal(entry.handle.key, 'graphic:7:sparkle:1:12x10');
  assert.equal(uploads.length, 2);

  const late = renderWebGlSceneInternal(
    state,
    presenter,
    [stepping, hero],
    undefined,
    T0 + 900,
    null,
  );
  assert.equal(late.drawn.has('sparkle'), true);
  entry = frames.at(-1).resolved[0];
  assert.equal(entry.quad.pattern, 2);
  assert.equal(entry.handle.key, 'graphic:7:sparkle:2:14x12');
  assert.equal(uploads.length, 3);

  // Negative cut: quad hidden but still GL-owned, so drawn keeps the
  // DOM placeholder hidden instead of restoring a stale base frame.
  const negative = makeSprite('sparkle-neg', CUTS, {
    order: 0,
    layer: 0,
    pattern: 0,
    intEvents: new Map([
      ['ch:90', intEvent({mode: 1, from: -2, target: 2, duration: 1000, endAt: Infinity})],
    ]),
  });
  const hiddenState = makeState();
  const hidden = renderWebGlSceneInternal(
    hiddenState,
    presenter,
    [negative, hero],
    undefined,
    T0,
    null,
  );
  assert.equal(hiddenState.webglHybridBarrier, undefined, 'hidden cut stays barrier-free');
  assert.equal(
    hidden.drawn.has('sparkle-neg'),
    true,
    'hidden negative cut suppresses DOM fallback',
  );
  const hiddenQuad = frames.at(-1).resolved[0];
  assert.equal(hiddenQuad.quad.pattern, -2);
  assert.equal(hiddenQuad.quad.width, undefined);
  assert.equal(hiddenQuad.quad.corners, undefined);
  assert.equal(hiddenQuad.handle, undefined);
  assert.equal(pinned.size, 0);
});

// --- Continuous-frame activity ----------------------------------------------

test('frame clock reports patternCycle/ch:90 as active while running and settles on completion', () => {
  const cycling = makeSprite('cloud', CUTS, {
    patternCycle: {count: 4, duration: 400, started: T0},
  });
  assert.ok(siglusSceneContinuousFrameReasons([cycling], undefined, T0).includes('patternCycle'));
  assert.ok(
    siglusSceneContinuousFrameReasons([cycling], undefined, T0 + 150).includes('patternCycle'),
  );
  const frozenCycle = makeSprite('frozen', CUTS, {
    patternCycle: {count: 4, duration: 400, started: 0, savedElapsed: 150},
  });
  assert.deepEqual(siglusSceneContinuousFrameReasons([frozenCycle], undefined, T0), []);

  const stepping = makeSprite('sparkle', CUTS, {
    pattern: 0,
    intEvents: new Map([['ch:90', intEvent({mode: 0, from: 1, target: 3, duration: 500})]]),
  });
  assert.ok(
    siglusSceneContinuousFrameReasons([stepping], undefined, T0 + 100).includes('intEvents'),
  );
  assert.deepEqual(siglusSceneContinuousFrameReasons([stepping], undefined, T0 + 500), []);

  // Pattern cuts with their own geometry can move an off-stage quad
  // on-stage, so the dirty loop keeps ticking while the cycle runs.
  const offstage = makeSprite(
    'moving-cut',
    [makeGraphic(10, 10, {x: 0, y: 0}), makeGraphic(10, 10, {x: 5000, y: 5000})],
    {
      x: -5000,
      y: -5000,
      patternCycle: {count: 2, duration: 200, started: T0},
    },
  );
  assert.ok(
    siglusSceneContinuousFrameReasons([offstage], undefined, T0, {
      width: 800,
      height: 600,
    }).includes('patternCycle'),
  );

  // Snapshot-level gating mirrors evaluated patternCycle activity.
  const scene = {
    now: T0,
    width: 800,
    height: 600,
    quads: [
      {
        name: 'cloud',
        visible: true,
        pattern: 0,
        alphaByte: 255,
        width: 10,
        height: 10,
        corners: [
          [0, 0],
          [10, 0],
          [10, 10],
          [0, 10],
        ],
        clip: {enabled: false, left: 0, top: 0, right: 0, bottom: 0},
        sourceClip: {enabled: false, left: 0, top: 0, right: 0, bottom: 0},
        patternCycle: {count: 4, duration: 400, elapsed: 0, index: 0},
        events: {},
        children: [],
      },
    ],
    stageEffects: [],
    quake: {dx: 0, dy: 0, zoomPermille: 1000, active: false},
  };
  assert.equal(siglusRenderSceneNeedsContinuousFrames(scene), true);
  scene.quads[0].patternCycle = {count: 1, duration: 400, elapsed: 0, index: 0};
  assert.equal(siglusRenderSceneNeedsContinuousFrames(scene), false);
});
