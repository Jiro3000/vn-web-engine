import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  siglusPresentWebGlScene,
  siglusRenderSceneNeedsContinuousFrames,
  siglusSceneContinuousFrameReasons,
  siglusSceneNeedsContinuousFrames,
  siglusWebGlCompositorStats,
  siglusWipeNeedsContinuousFrames,
} from '../dist/engines/siglus/display-webgl.js';
import {siglusGanSequenceKey} from '../dist/engines/siglus/webgl/frame-clock.js';
import {
  createHeadlessPlayer,
  loadHeadlessGame,
  resolveGameDataDir,
} from './helpers/siglus-headless-boot.mjs';
import {SiglusVm, parseSiglusFlagCounts} from '../dist/engines/siglus/vm.js';
import {orderedObjects} from '../dist/engines/siglus/object-events.js';
import {
  createSweepFrameClock,
  makeSweepDelay,
  SWEEP_FRAME_SLICE_MS,
} from '../tools/siglus-sweep-clock.mjs';
import {readGan} from '../dist/formats/siglus/gan.js';

/**
 * Phase 10 slice 05: continuous-frame predicate false-positive elimination
 * and diagnostic reason accounting.
 *
 * Native reference (anemoi SiglusEngine.exe 1.1.141.3, SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28,
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`):
 * - intEvent evaluation/finish latch 0x5d3d40 (mode-0 finish gate `mov
 *   dword ptr [ecx+0x20], -1` at 0x5d3d70; loop/turn idiv at
 *   0x5d3d8c/0x5d3d9b).
 * - GAN tick 0x69243c (`cmp dword ptr [esi+0xc], 0` at 0x69243c,
 *   `jle` frame-0 fallback at 0x692440; looping wrap `idiv` at 0x6924a7).
 * - Weather draw leaf 0x605f80 particle-count gate `cmp dword ptr [ebx],
 *   0` at 0x605feb + `jle` at 0x605fee (mode 1/2 tick gate at
 *   0x605e4e/0x605e53 in leaf 0x605e10).
 * - Wipe finish gate 0x630f6c (`cmp dword ptr [ecx+0x30], 0`) and
 *   0x630ff1 (`sub esi, dword ptr [ecx+0x30]` / `js` at 0x630ff7).
 * - Ranged stage-effect gate 0x61fe60..0x61fead (`cmp dword ptr
 *   [edi+0x308], eax` at 0x61fe6e / `jl` at 0x61fe74) and compose leaf
 *   0x637ef0 (call at 0x61fead); EXCALL allocation gate 0x62036b.
 * - D3D9 blend setter 0x70e010 `mov eax, dword ptr [eax+0x98]` at
 *   0x70e016; projection/transform helper 0x703e30; destination-clip
 *   intersection chain 0x6382c9 (`cmovl`) gating empty clips.
 * No screenshots, no browser/Chromium; all graphics are synthetic.
 */

const NOW = 1_000_000;
const graphic = (width = 100, height = 50) => ({
  image: {},
  width,
  height,
  x: 0,
  y: 0,
  centerX: 0,
  centerY: 0,
});

function sprite(name = 'sprite', extra = {}) {
  return {
    name,
    type: 0,
    frames: [graphic()],
    x: 10,
    y: 20,
    visible: true,
    pattern: 0,
    layer: 0,
    order: 0,
    ...extra,
  };
}

function intEvent(extra = {}) {
  return {
    mode: 0,
    from: 0,
    target: 100,
    duration: 1000,
    delay: 0,
    easing: 0,
    started: NOW,
    endAt: NOW + 1000,
    ...extra,
  };
}

function reasonsFor(objectOrObjects, now = NOW, context) {
  const objects = Array.isArray(objectOrObjects) ? objectOrObjects : [objectOrObjects];
  return siglusSceneContinuousFrameReasons(objects, undefined, now, context);
}

// --- Visibility, alpha, empty frames, clip/offstage gates ---------------------

test('hidden roots and hidden children with live channels are completely idle', () => {
  const hiddenRoot = sprite('hidden-root', {
    visible: false,
    intEvents: new Map([['ch:51', intEvent({mode: 1, duration: 100})]]),
  });
  assert.deepEqual(reasonsFor(hiddenRoot), []);
  const hiddenChild = sprite('parent', {
    children: new Map([
      [
        1,
        sprite('hidden-child', {
          visible: false,
          intEvents: new Map([['ch:51', intEvent({mode: 1, duration: 100})]]),
        }),
      ],
    ]),
  });
  assert.deepEqual(reasonsFor(hiddenChild), []);
  assert.equal(siglusSceneNeedsContinuousFrames([hiddenRoot, hiddenChild], undefined, NOW), false);
});

test('fully transparent objects only tick for alpha channels, not invisible motion', () => {
  const invisibleMover = sprite('invisible-mover', {
    transparency: 0,
    intEvents: new Map([['ch:51', intEvent({mode: 1, duration: 500})]]),
  });
  assert.deepEqual(reasonsFor(invisibleMover), []);

  const fading = sprite('fading', {
    transparency: 0,
    intEvents: new Map([['ch:72', intEvent({mode: 0, from: 0, target: 255, duration: 500})]]),
  });
  assert.deepEqual(reasonsFor(fading), ['intEvents']);

  const opacityFade = sprite('opacity-fade', {
    transparency: 0,
    opacity: [255, 500, 0, 0, 0],
    opacityStarted: NOW,
  });
  assert.deepEqual(reasonsFor(opacityFade), ['opacity']);

  // Evaluated snapshot: alphaByte 0 drops non-alpha event currents but
  // keeps transparency channels that can raise alpha again.
  const sceneAt = (events) => ({
    now: NOW,
    width: 800,
    height: 600,
    quads: [
      {
        name: 'ghost',
        visible: true,
        pattern: 0,
        alphaByte: 0,
        transparency: 0,
        corners: [
          [0, 0],
          [10, 0],
          [10, 10],
          [0, 10],
        ],
        width: 10,
        height: 10,
        clip: {enabled: false, left: 0, top: 0, right: 0, bottom: 0},
        sourceClip: {enabled: false, left: 0, top: 0, right: 0, bottom: 0},
        events,
        children: [],
      },
    ],
    stageEffects: [],
    quake: {dx: 0, dy: 0, zoomPermille: 1000, active: false},
  });
  assert.equal(siglusRenderSceneNeedsContinuousFrames(sceneAt({'ch:51': 42})), false);
  assert.equal(siglusRenderSceneNeedsContinuousFrames(sceneAt({'ch:72': 42})), true);
});

test('empty frames, missing patterns and degenerate clip geometry settle idle', () => {
  const empty = sprite('empty', {
    frames: [],
    intEvents: new Map([['ch:51', intEvent({mode: 1, duration: 500})]]),
  });
  assert.deepEqual(reasonsFor(empty), []);

  const emptyMovement = sprite('empty-move', {
    frames: [],
    movement: [100, 1000, 0, 0, 0],
    movementStarted: NOW,
  });
  assert.deepEqual(reasonsFor(emptyMovement), []);

  // Sparse frames with a future drawable pattern: a pattern-selecting
  // channel can still reveal it, so it stays live.
  const sparse = sprite('sparse', {
    frames: [undefined, graphic()],
    pattern: 0,
    patternCycle: {count: 2, duration: 100, started: NOW},
  });
  assert.deepEqual(reasonsFor(sparse), ['patternCycle']);

  const clipped = sprite('clipped', {
    clip: [1, 100, 0, 10, 0],
    intEvents: new Map([['ch:51', intEvent({mode: 1, duration: 500})]]),
  });
  assert.deepEqual(reasonsFor(clipped), []);

  const clippedChild = sprite('clip-tree', {
    clip: [1, 100, 0, 10, 0],
    children: new Map([
      [1, sprite('child', {intEvents: new Map([['ch:51', intEvent({mode: 1})]])})],
    ]),
  });
  assert.deepEqual(reasonsFor(clippedChild), []);

  const clipAnimating = sprite('clip-anim', {
    clip: [1, 100, 0, 10, 0],
    intEvents: new Map([
      ['dstClip:0', intEvent({mode: 0, from: 100, target: 0, duration: 100, started: NOW - 10})],
    ]),
  });
  assert.deepEqual(reasonsFor(clipAnimating), ['intEvents']);
});

test('off-stage records only tick for channels that can bring them on-stage', () => {
  const context = {width: 800, height: 600};
  const offstage = sprite('offstage', {
    x: -5000,
    y: -5000,
    intEvents: new Map([['ch:75', intEvent({mode: 1, duration: 500})]]),
  });
  assert.deepEqual(reasonsFor(offstage, NOW, context), []);

  const entering = sprite('entering', {
    x: -5000,
    y: -5000,
    intEvents: new Map([['ch:51', intEvent({mode: 0, from: 0, target: 1000, duration: 500})]]),
  });
  assert.deepEqual(reasonsFor(entering, NOW, context), ['intEvents']);

  const offstageSnapshot = {
    now: NOW,
    width: 800,
    height: 600,
    quads: [
      {
        name: 'far',
        visible: true,
        pattern: 0,
        alphaByte: 255,
        width: 10,
        height: 10,
        corners: [
          [-5000, -5000],
          [-4990, -5000],
          [-4990, -4990],
          [-5000, -4990],
        ],
        clip: {enabled: false, left: 0, top: 0, right: 0, bottom: 0},
        sourceClip: {enabled: false, left: 0, top: 0, right: 0, bottom: 0},
        events: {'ch:75': 42},
        children: [],
      },
    ],
    stageEffects: [],
    quake: {dx: 0, dy: 0, zoomPermille: 1000, active: false},
  };
  assert.equal(siglusRenderSceneNeedsContinuousFrames(offstageSnapshot), false);
});

// --- Finished one-shot channels and non-animating cycles ----------------------

test('finished one-shot intEvents, tuples, WAAPI events and invalid modes settle', () => {
  const finished = sprite('finished', {
    intEvents: new Map([
      ['ch:51', intEvent({started: NOW - 5000})],
      ['ch:64', intEvent({mode: -1, started: NOW - 1})],
    ]),
    horizontalMotion: {from: 0, duration: 100, delay: 0, easing: 0, started: NOW - 500},
    movement: [100, 100, 0, 0, 0],
    movementStarted: NOW - 500,
    opacity: [255, 100, 0, 0, 0],
    opacityStarted: NOW - 500,
    positionEvents: {x: {from: 0, started: NOW - 500, time: {duration: 100}}},
    scaleEvents: {y: {from: 1000, started: NOW - 500, time: {duration: 100}}},
    offsetEvents: {
      x: new Map([[0, {from: 0, to: 5, started: NOW - 500, time: {duration: 100}}]]),
    },
  });
  assert.deepEqual(reasonsFor(finished), []);

  const live = sprite('live', {
    intEvents: new Map([['ch:51', intEvent({started: NOW - 10})]]),
    positionEvents: {x: {from: 0, started: NOW - 10, time: {duration: 100}}},
  });
  const reasons = reasonsFor(live);
  assert.ok(reasons.includes('intEvents'));
  assert.ok(reasons.includes('waapiEvents'));
});

test('patternCycle with one frame or nonpositive interval/duration settles idle', () => {
  const cycle = (extra) =>
    sprite('cycle', {
      frames: [graphic(), graphic()],
      patternCycle: {count: 2, duration: 100, started: NOW, ...extra},
    });
  assert.deepEqual(reasonsFor(cycle({count: 1})), []);
  assert.deepEqual(reasonsFor(cycle({duration: 0})), []);
  assert.deepEqual(reasonsFor(cycle({duration: -5})), []);
  assert.deepEqual(reasonsFor(cycle({started: NOW, savedElapsed: 50})), []);
  assert.deepEqual(reasonsFor(cycle({})), ['patternCycle']);

  const snapshot = {
    now: NOW,
    quads: [
      {
        name: 'cycle',
        visible: true,
        pattern: 0,
        alphaByte: 255,
        events: {},
        patternCycle: {count: 1, duration: 100, elapsed: 0, index: 0},
        children: [],
      },
    ],
    stageEffects: [],
    quake: {dx: 0, dy: 0, zoomPermille: 1000, active: false},
  };
  assert.equal(siglusRenderSceneNeedsContinuousFrames(snapshot), false);
  snapshot.quads[0].patternCycle = {count: 2, duration: 100, elapsed: 0, index: 0};
  assert.equal(siglusRenderSceneNeedsContinuousFrames(snapshot), true);
});

test('weather without particles and static GAN tables settle idle', () => {
  const zeroWeather = sprite('weather0', {
    weather: {mode: 1, params: {0: 0}, started: NOW},
  });
  assert.deepEqual(reasonsFor(zeroWeather), []);
  assert.deepEqual(
    reasonsFor(sprite('weather-missing', {weather: {mode: 2, params: {}, started: NOW}})),
    [],
  );
  assert.deepEqual(
    reasonsFor(sprite('weather', {weather: {mode: 1, params: {0: 3}, started: NOW}})),
    ['weather'],
  );

  const ganFrames = [
    {pattern: 0, x: 0, y: 0, alpha: 255, duration: 100},
    {pattern: 1, x: 0, y: 0, alpha: 255, duration: 100},
  ];
  const sequences = new Map([[siglusGanSequenceKey('a.gan', 0), ganFrames]]);
  const ganObject = (gan) =>
    sprite('gan', {
      frames: [graphic(), graphic()],
      gan: {file: 'a.gan', sequence: 0, started: NOW, ...gan},
    });
  assert.deepEqual(reasonsFor(ganObject({loop: false}), NOW + 200, {ganSequences: sequences}), []);
  assert.deepEqual(reasonsFor(ganObject({loop: false}), NOW + 50, {ganSequences: sequences}), [
    'gan',
  ]);
  assert.deepEqual(reasonsFor(ganObject({loop: true}), NOW + 50, {ganSequences: sequences}), [
    'gan',
  ]);

  // Nonpositive total selects frame 0 forever (0x692440 jle); a single
  // frame table never changes frame either.
  const zeroFrames = new Map([
    [
      siglusGanSequenceKey('a.gan', 0),
      [
        {pattern: 0, x: 0, y: 0, alpha: 255, duration: 0},
        {pattern: 1, x: 0, y: 0, alpha: 255, duration: 0},
      ],
    ],
  ]);
  assert.deepEqual(reasonsFor(ganObject({loop: true}), NOW + 50, {ganSequences: zeroFrames}), []);
  const oneFrame = new Map([[siglusGanSequenceKey('a.gan', 0), [ganFrames[0]]]]);
  assert.deepEqual(reasonsFor(ganObject({loop: true}), NOW + 50, {ganSequences: oneFrame}), []);
});

test('unused/finished stage effects, masks, wipes and quakes settle idle', () => {
  const finishedEvent = intEvent({started: NOW - 5000});
  assert.equal(
    siglusSceneNeedsContinuousFrames([], undefined, NOW, {
      stageEffects: new Map([['70.0', {props: new Map(), events: new Map([[14, finishedEvent]])}]]),
    }),
    false,
  );
  // Back slots 37.* / 65.2.* never reach the front compose; 65.1.* is
  // gated by EXCALL allocation (0x62036b).
  assert.equal(
    siglusSceneNeedsContinuousFrames([], undefined, NOW, {
      stageEffects: new Map([
        ['37.0', {props: new Map(), events: new Map([[14, intEvent({mode: 1})]])}],
      ]),
    }),
    false,
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames([], undefined, NOW, {
      stageEffects: new Map([
        ['65.2.0', {props: new Map(), events: new Map([[14, intEvent({mode: 1})]])}],
      ]),
    }),
    false,
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames([], undefined, NOW, {
      excallAllocated: false,
      stageEffects: new Map([
        ['65.1.0', {props: new Map(), events: new Map([[14, intEvent({mode: 1})]])}],
      ]),
    }),
    false,
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames([], undefined, NOW, {
      stageEffects: new Map([
        ['70.0', {props: new Map(), events: new Map([[14, intEvent({mode: 1})]])}],
      ]),
    }),
    true,
  );
  // Ranged 38.* slot events outside the native (order, layer) gate
  // 0x61fe60..0x61fea0 interval do not fold any rendered quad.
  const rangedSlot = {
    props: new Map([
      [28, 5],
      [29, 5],
      [33, 0],
      [34, 0],
    ]),
    events: new Map([[14, intEvent({mode: 1})]]),
  };
  assert.equal(
    siglusSceneNeedsContinuousFrames([sprite('low', {order: 0, layer: 0})], undefined, NOW, {
      stageEffects: new Map([['38.0', rangedSlot]]),
    }),
    false,
    'out-of-range ranged stage effect',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames([sprite('hit', {order: 5, layer: 0})], undefined, NOW, {
      stageEffects: new Map([['38.0', rangedSlot]]),
    }),
    true,
    'in-range ranged stage effect',
  );

  const masked = sprite('masked', {mask: 1});
  assert.equal(
    siglusSceneNeedsContinuousFrames([masked], undefined, NOW, {
      masks: new Map([[2, {x: 0, y: 0, xEvent: intEvent({started: NOW - 5000})}]]),
    }),
    false,
    'finished mask event',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames([masked], undefined, NOW, {
      masks: new Map([[2, {x: 0, y: 0, xEvent: intEvent({started: NOW - 10})}]]),
    }),
    false,
    'mask slot not referenced by any rendered object',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames([masked], undefined, NOW, {
      masks: new Map([[1, {x: 0, y: 0, xEvent: intEvent({started: NOW - 10})}]]),
    }),
    true,
    'referenced live mask event',
  );

  assert.equal(
    siglusWipeNeedsContinuousFrames({finished: false, duration: 100, elapsed: 100}, NOW),
    false,
  );
  assert.equal(
    siglusWipeNeedsContinuousFrames({finished: false, duration: 0, elapsed: 0}, NOW),
    false,
  );
  assert.equal(siglusWipeNeedsContinuousFrames({started: NOW - 10, duration: 100}, NOW), true);
  assert.equal(
    siglusSceneNeedsContinuousFrames([], undefined, NOW, {
      quakes: [
        {
          started: NOW - 500,
          type: 0,
          period: 100,
          cycles: 1,
          decayCycles: 0,
          power: 10,
          direction: [1, 0],
        },
      ],
    }),
    false,
  );
});

// --- Scene snapshot gates ----------------------------------------------------

test('evaluated snapshot skips hidden, clipped, transparent and unrendered quads', () => {
  const base = (extra = {}) => ({
    now: NOW,
    width: 800,
    height: 600,
    quads: [
      {
        name: 'q',
        visible: true,
        pattern: 0,
        alphaByte: 255,
        width: 100,
        height: 50,
        corners: [
          [10, 20],
          [110, 20],
          [110, 70],
          [10, 70],
        ],
        clip: {enabled: false, left: 0, top: 0, right: 0, bottom: 0},
        sourceClip: {enabled: false, left: 0, top: 0, right: 0, bottom: 0},
        events: {'ch:51': 42},
        children: [],
        ...extra,
      },
    ],
    stageEffects: [],
    quake: {dx: 0, dy: 0, zoomPermille: 1000, active: false},
  });
  assert.equal(siglusRenderSceneNeedsContinuousFrames(base()), true);
  assert.equal(siglusRenderSceneNeedsContinuousFrames(base({visible: false})), false);
  assert.equal(
    siglusRenderSceneNeedsContinuousFrames(
      base({clip: {enabled: true, left: 50, top: 0, right: 50, bottom: 10}}),
    ),
    false,
  );
  assert.equal(siglusRenderSceneNeedsContinuousFrames(base({alphaByte: 0})), false);
  assert.equal(siglusRenderSceneNeedsContinuousFrames(base({width: 0, height: 0})), false);
  assert.equal(
    siglusRenderSceneNeedsContinuousFrames(
      base({
        weather: {mode: 1, elapsed: 10, particles: []},
      }),
    ),
    true,
    'events still live even though empty weather particles do not tick on their own',
  );
  assert.equal(
    siglusRenderSceneNeedsContinuousFrames(
      base({
        events: {},
        weather: {mode: 1, elapsed: 10, particles: []},
      }),
    ),
    false,
  );
  assert.equal(
    siglusRenderSceneNeedsContinuousFrames(
      base({
        events: {},
        weather: {mode: 1, elapsed: 10, particles: [{x: 0, y: 0}]},
      }),
    ),
    true,
  );
});

// --- Compositor stats reason breakdown and 0 Hz idle -------------------------

function makeBarePresenterState({width = 800, height = 600, now = NOW} = {}) {
  let clock = now;
  let rafHandle = 0;
  let rafCallback = null;
  const requests = [];
  const state = {
    width,
    height,
    compositorModeValue: 'webgl2',
    resolvedCompositorModeValue: 'webgl2',
    webglPresented: false,
    webglPresentCount: 0,
    webglPresentFailures: 0,
    webglDisposed: false,
    webglNow: () => clock,
    webglRequestAnimationFrame: (callback) => {
      requests.push(callback);
      rafCallback = callback;
      return ++rafHandle;
    },
    webglCancelAnimationFrame: () => {
      rafCallback = null;
    },
    webglCanvas: {style: {}},
    webglPresenter: {
      canvas: {style: {}},
      gl: {},
      compositor: {
        stats: {frames: 0, quadsSubmitted: 0, quadsDrawn: 0},
        renderScene() {},
        dispose() {},
      },
      textureCache: {
        stats: {entries: 0, bytes: 0},
        get: () => ({texture: {}, width: 100, height: 50}),
        upload: () => ({texture: {}, width: 100, height: 50}),
        uploadToneCurve: () => ({texture: {}, width: 1, height: 1}),
        dispose() {},
      },
      dispose() {},
    },
  };
  return {
    state,
    requests,
    setClock(value) {
      clock = value;
    },
    tick() {
      const callback = rafCallback;
      rafCallback = null;
      callback?.(clock);
    },
  };
}

test('compositorStats.continuousReasons attributes each continuous tick and idle stops at 0 rAF', () => {
  const rig = makeBarePresenterState();
  const still = sprite('still');
  assert.equal(siglusPresentWebGlScene(rig.state, [still]), true);
  let stats = siglusWebGlCompositorStats(rig.state);
  assert.equal(stats.presentCount, 1);
  assert.equal(stats.continuousFrames, 0);
  assert.equal(stats.idleFramesSkipped, 1);
  assert.deepEqual(stats.continuousReasons, {});
  assert.equal(rig.requests.length, 0, 'settled static scene schedules zero rAF ticks');

  rig.setClock(NOW);
  const animated = sprite('animated', {
    intEvents: new Map([['ch:51', intEvent({started: NOW, duration: 32})]]),
  });
  assert.equal(siglusPresentWebGlScene(rig.state, [animated]), true);
  stats = siglusWebGlCompositorStats(rig.state);
  assert.equal(stats.continuousFrames, 1);
  assert.equal(stats.continuousReasons.intEvents, 1);
  assert.equal(rig.requests.length, 1, 'live scene schedules one rAF tick');
  rig.setClock(NOW + 16);
  rig.tick();
  stats = siglusWebGlCompositorStats(rig.state);
  assert.equal(stats.continuousFrames, 2);
  assert.equal(stats.continuousReasons.intEvents, 2);
  assert.equal(rig.requests.length, 2, 'still live schedules the next tick');
  rig.setClock(NOW + 33);
  rig.tick();
  stats = siglusWebGlCompositorStats(rig.state);
  assert.equal(stats.idleFramesSkipped, 2, 'settled end frame stops the loop');
  assert.equal(rig.requests.length, 2, 'no rAF scheduled once settled');
  assert.equal(rig.state.webglFrameHandle, undefined);
  assert.ok(Object.isFrozen(stats.continuousReasons), 'stats snapshot is stable');
});

test('compositorStats.continuousReasons is an independent frozen snapshot', () => {
  const rig = makeBarePresenterState();
  const live = sprite('live', {
    weather: {mode: 1, params: {0: 3}, started: NOW},
    intEvents: new Map([['ch:51', intEvent({mode: 1, started: NOW})]]),
  });
  assert.equal(siglusPresentWebGlScene(rig.state, [live]), true);
  const stats = siglusWebGlCompositorStats(rig.state);
  assert.deepEqual(stats.continuousReasons, {intEvents: 1, weather: 1});
  assert.ok(Object.isFrozen(stats.continuousReasons));
  // Mutating the returned snapshot must not corrupt the live counters.
  try {
    stats.continuousReasons.intEvents = 99;
  } catch {}
  assert.equal(siglusWebGlCompositorStats(rig.state).continuousReasons.intEvents, 1);
});

// --- Optional anemoi headless opening replay --------------------------------

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const anemoiBinary = corpus.binaries.find((b) => b.id === 'anemoi');
const anemoiDataDir = anemoiBinary ? resolveGameDataDir(anemoiBinary.gameDir) : null;

test(
  'anemoi opening 200 pages: live pages attribute real channels; settled pages idle at 0 reasons',
  {skip: !anemoiDataDir},
  async () => {
    const {game, files, getG00Meta} = await loadHeadlessGame(anemoiDataDir);
    const player = createHeadlessPlayer(game, files, getG00Meta);
    await player.loadCgTable();
    const ganTables = new Map();
    const loadGanTables = async () => {
      const scan = async (object) => {
        const gan = object.gan;
        if (gan?.file && gan.sequence !== undefined) {
          const key = `${gan.file}:${gan.sequence}`;
          if (!ganTables.has(key)) {
            const stem = String(gan.file)
              .toLowerCase()
              .replace(/\.gan$/i, '');
            const source = files.get(`gan/${stem}.gan`);
            if (source) {
              try {
                const frames = readGan(await source.read())[gan.sequence];
                if (frames?.length) ganTables.set(key, frames);
              } catch {}
            }
          }
        }
        for (const child of object.children?.values() ?? []) await scan(child);
      };
      for (const object of player.objects[0].values()) await scan(object);
    };

    let pages = 0;
    let commands = 0;
    let settledIdle = 0;
    const startReasons = new Set();
    const settledReasons = new Set();
    const frameClock = createSweepFrameClock();
    player.delay = makeSweepDelay(frameClock, () => {});
    player.nextInput = async () => {
      frameClock.advance(SWEEP_FRAME_SLICE_MS);
    };
    player.waitAudio = async () => 0;
    player.waitObjectMovie = async () => 0;
    player.playMovie = async () => 0;
    player.printMessage = async (text) => {
      player.display.append(text);
    };
    player.runSelbtn = async () => 0;
    player.awaitDecision = async () => 0;
    const origCommand = player.command.bind(player);
    const origProperty = player.property.bind(player);
    const stageContext = () => ({
      width: 1920,
      height: 1080,
      stageEffects: player.stageEffects,
      masks: new Map(),
      ganSequences: ganTables,
      excallAllocated: player.excallAllocated,
    });
    player.pageInput = async () => {
      pages++;
      await loadGanTables();
      const objects = orderedObjects(player.objects[0], false);
      const at = performance.now();
      for (const reason of siglusSceneContinuousFrameReasons(
        objects,
        undefined,
        at,
        stageContext(),
      )) {
        startReasons.add(reason);
      }
      // 600 ms of settled dialogue reading on the virtual clock, then
      // fast-forward finite events and check the long-settled state.
      frameClock.advance(600);
      frameClock.advance(60_000);
      const settled = siglusSceneContinuousFrameReasons(
        objects,
        undefined,
        performance.now(),
        stageContext(),
      );
      for (const reason of settled) settledReasons.add(reason);
      if (settled.length === 0) settledIdle++;
      if (pages >= 200) player.controller.abort(new Error('SWEEP_LIMIT'));
    };
    player.vm = new SiglusVm(
      game.pack,
      {
        command: async (cmd) => {
          commands++;
          if (commands >= 800_000) player.controller.abort(new Error('SWEEP_LIMIT'));
          return origCommand(cmd);
        },
        property: (property, value) => origProperty(property, value),
        trace: () => {},
        resetStageForMenu: () => player.resetStageForMenu(),
        yieldDelay: () => 0,
        message: (tag) => {
          player.beginMessage();
          if (tag.tag === 'name') player.display.name(tag.value);
          else return player.printMessage(tag.value);
        },
      },
      player.controller.signal,
      {scene: '__sys_menu', entry: 0},
      parseSiglusFlagCounts(game.config),
    );
    frameClock.install();
    let runtimeError = null;
    try {
      await player.vm.run('010_プロローグ0702', 0);
    } catch (error) {
      if (error?.message !== 'SWEEP_LIMIT') runtimeError = String(error?.stack ?? error);
    } finally {
      frameClock.restore();
    }
    assert.equal(runtimeError, null, runtimeError ?? '');
    assert.equal(pages, 200, 'full opening 200 click pages replayed headlessly');
    assert.ok(commands > 10_000, 'real script commands executed');
    // Only genuine channels ever fire in the opening; no false-positive
    // categories (masks/stageEffects/patternCycle/weather/quakes/wipe...).
    for (const reason of startReasons) {
      assert.ok(
        ['intEvents', 'waapiEvents', 'gan'].includes(reason),
        `unexpected live reason in opening: ${reason}`,
      );
    }
    for (const reason of settledReasons) {
      assert.equal(reason, 'gan', `settled dialogue static state still reasons: ${reason}`);
    }
    assert.ok(settledIdle >= 195, `expected >=195/200 settled idle pages, got ${settledIdle}`);
  },
);
