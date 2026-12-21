import test from 'node:test';
import assert from 'node:assert/strict';

import {
  siglusApplyButtonVisualStateToObject,
  siglusButtonSpriteAvailableFor,
  siglusIsWebGlOwnedSprite,
  siglusMovieFrameAvailableFor,
  siglusResolveButtonVisualState,
  siglusStartWebGlWipe,
  siglusUploadWebGlMovieFrame,
  siglusWebGlTextGraphic,
  siglusSceneContinuousFrameReasons,
  partitionSiglusHybridZOrder,
  siglusIsGlOwnedForHybridBarrier,
  siglusNumberGlyphsAvailableFor,
  siglusWeatherCutsAvailableFor,
  siglusWebGlWeatherCutGraphic,
} from '../dist/engines/siglus/display-webgl.js';
import {
  siglusCacheNumberCut,
  siglusCacheWeatherCut,
  siglusNumberRequiredCuts,
} from '../dist/engines/siglus/display-graphics.js';
import {siglusWeatherRequiredCuts} from '../dist/engines/siglus/weather.js';
import {siglusDisplaySetScenePaused} from '../dist/engines/siglus/display-present.js';

function makeGraphic(width = 64, height = 32) {
  return {
    image: {width, height},
    pixels: new Uint8ClampedArray(width * height * 4).fill(255),
    width,
    height,
    x: 0,
    y: 0,
    centerX: 0,
    centerY: 0,
  };
}

function makeSprite(overrides = {}) {
  const frame = makeGraphic();
  return {
    id: 0,
    slotId: 0,
    name: 'sprite',
    visible: true,
    pattern: 0,
    x: 0,
    y: 0,
    z: 0,
    order: 0,
    layer: 0,
    scale: [1000, 1000],
    scaleZ: 1000,
    rotateX: 0,
    rotateY: 0,
    rotateZ: 0,
    center: [0, 0],
    centerZ: 0,
    centerRep: [0, 0],
    centerRepZ: 0,
    transparency: 255,
    frames: [frame],
    ...overrides,
  };
}

test('GPU-native OMV movie: sampleFrame() unlocks WebGL2 ownership, dynamic texSubImage2D reuse, continuous tick, and pause sync', () => {
  let frameIndex = 0;
  let playing = true;
  let pauseCalls = 0;
  let playCalls = 0;
  const movie = {
    width: 128,
    height: 72,
    get playing() {
      return playing;
    },
    get active() {
      return true;
    },
    get needsEndCheck() {
      return false;
    },
    pause() {
      playing = false;
      pauseCalls++;
    },
    play() {
      playing = true;
      playCalls++;
    },
    sampleFrame() {
      return {
        index: frameIndex,
        source: {
          width: 128,
          height: 72,
          data: new Uint8ClampedArray(128 * 72 * 4).fill(frameIndex + 1),
        },
      };
    },
  };
  const movieObj = makeSprite({
    name: 'ef_aurora_slow',
    order: 0,
    layer: 1200,
    frames: [],
    movie,
  });

  // Live sampleFrame() movie is GPU-owned and forms NO hybrid barrier.
  assert.equal(siglusMovieFrameAvailableFor(movieObj), true);
  assert.equal(
    siglusIsWebGlOwnedSprite(movieObj, undefined, false, true, {movieFrameAvailable: true}),
    true,
  );
  // Mock movie without sampleFrame stays DOM-owned conservatively.
  const domMockMovie = makeSprite({
    name: 'dom_only',
    frames: [],
    movie: {width: 64, height: 64, connect() {}},
  });
  assert.equal(siglusMovieFrameAvailableFor(domMockMovie), false);
  assert.equal(siglusIsWebGlOwnedSprite(domMockMovie, undefined, false, true, {}), false);

  // Dynamic texture upload reuses cached handle when index is unchanged, and uploads via 'dynamic' when index advances.
  const uploads = [];
  const cacheMap = new Map();
  const fakePresenter = {
    textureCache: {
      get: (key) => cacheMap.get(key),
      upload: (key, kind, source) => {
        uploads.push({key, kind, width: source.width, height: source.height});
        const handle = {
          key,
          kind,
          texture: {},
          width: source.width,
          height: source.height,
          bytes: 0,
        };
        cacheMap.set(key, handle);
        return handle;
      },
    },
  };
  const h0 = siglusUploadWebGlMovieFrame(fakePresenter, movie);
  const h0Repeat = siglusUploadWebGlMovieFrame(fakePresenter, movie);
  assert.equal(h0, h0Repeat, 'unchanged movie frame index hits cache with 0 uploads');
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].kind, 'dynamic');

  frameIndex = 1;
  const h1 = siglusUploadWebGlMovieFrame(fakePresenter, movie);
  assert.ok(h1);
  assert.equal(uploads.length, 2, 'advancing frameIndex triggers in-place dynamic upload');
  assert.equal(uploads[1].key, uploads[0].key, 'same cache key reused for texSubImage2D');

  // Continuous-frame predicate reports 'movie' while playing, idle when paused.
  assert.ok(siglusSceneContinuousFrameReasons([movieObj], undefined, 1000).includes('movie'));

  // Scene pause freezes stage movie playback and restores it on unpause.
  const presentState = {webglObjects: [movieObj]};
  siglusDisplaySetScenePaused(presentState, true);
  assert.equal(playing, false);
  assert.equal(pauseCalls, 1);
  assert.equal(
    siglusSceneContinuousFrameReasons([movieObj], undefined, 1000).includes('movie'),
    false,
  );

  siglusDisplaySetScenePaused(presentState, false);
  assert.equal(playing, true);
  assert.equal(playCalls, 1);
});

test('GPU-native stage text: Canvas2D rasterization caches Graphic with shadow/outline padding and unlocks GPU ownership', (t) => {
  const prevDoc = globalThis.document;
  let fillTextCalls = 0;
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      return {
        width: 0,
        height: 0,
        getContext(type) {
          if (type !== '2d') return null;
          return {
            font: '',
            fillStyle: '',
            textBaseline: '',
            textAlign: '',
            shadowColor: '',
            shadowOffsetX: 0,
            shadowOffsetY: 0,
            shadowBlur: 0,
            save() {},
            restore() {},
            measureText(str) {
              return {width: str.length * 16};
            },
            fillText() {
              fillTextCalls++;
            },
          };
        },
      };
    },
  };
  t.after(() => {
    globalThis.document = prevDoc;
  });

  const state = {
    width: 1280,
    height: 720,
    webglPresenter: {},
    messageShadow: 3,
    config: new Map([
      ['COLOR_TABLE.001', '255, 200, 100'],
      ['COLOR_TABLE.002', '10, 20, 30'],
    ]),
  };
  const textObj = makeSprite({
    name: '',
    order: 4,
    text: {
      value: 'Hello',
      size: 24,
      bold: true,
      shadow: 1,
      color: 1,
      outlineColor: 2,
      shadowMode: 3,
    },
  });

  const g1 = siglusWebGlTextGraphic(state, textObj);
  assert.ok(g1, 'rasterized text Graphic returned');
  assert.ok(g1.width > 0 && g1.height > 0);
  assert.equal(g1.x, -4, 'shadow/outline padding offset preserves pixel-exact DOM placement');
  assert.equal(g1.y, -4);
  const callsAfterFirst = fillTextCalls;
  assert.ok(callsAfterFirst >= 6, 'shadow + 4 outline offsets + main fill drawn');

  // Identical text hits bounded LRU cache with zero re-rasterization.
  const g2 = siglusWebGlTextGraphic(state, textObj);
  assert.equal(g2, g1);
  assert.equal(fillTextCalls, callsAfterFirst);

  assert.equal(
    siglusIsWebGlOwnedSprite(textObj, g1, false, true, {textGraphicAvailable: true}),
    true,
  );
  assert.equal(siglusIsGlOwnedForHybridBarrier(state, textObj, undefined), true);
});

test('GPU-native stage buttons: live normal/hit/push/select/disable ButtonActionStates fold into GPU evaluation with zero barrier', () => {
  const cut0 = makeGraphic(80, 40);
  const cut1 = makeGraphic(80, 40);
  const cut2 = makeGraphic(80, 40);
  const config = new Map([
    ['BUTTON.ACTION.000.NORMAL', '0, 0, 0, 255, 0, 0'],
    ['BUTTON.ACTION.000.HIT', '1, 2, -3, 220, 40, 0'],
    ['BUTTON.ACTION.000.PUSH', '2, 0, 4, 255, 0, 30'],
    ['BUTTON.ACTION.000.SELECT', '1, 0, 0, 255, 15, 0'],
    ['BUTTON.ACTION.000.DISABLE', '0, 0, 0, 128, 0, 0'],
  ]);
  const btn = makeSprite({
    name: '_sidebar_save_mode_btn',
    order: 3,
    x: 100,
    y: 200,
    frames: [cut0, cut1, cut2],
    button: {id: 5, group: 1, actionNo: 0},
  });

  const baseState = {
    webglPresenter: {},
    config,
    objectButtonGroups: new Set([1]),
  };

  assert.equal(siglusButtonSpriteAvailableFor(baseState, btn, cut0), true);
  assert.equal(siglusIsGlOwnedForHybridBarrier(baseState, btn, cut0), true);

  // Normal state -> identity (no override needed).
  assert.equal(siglusResolveButtonVisualState(baseState, btn), undefined);

  // Hover -> hit cut 1, dx=2, dy=-3, alpha=220, bright=40.
  const hoverState = {...baseState, hovered: {id: 5, group: 1}};
  const hoverObj = siglusApplyButtonVisualStateToObject(hoverState, btn);
  assert.equal(hoverObj.pattern, 1);
  assert.equal(hoverObj.x, 102);
  assert.equal(hoverObj.y, 197);
  assert.equal(hoverObj.transparency, 220);
  assert.equal(hoverObj.colorProps.bright, 40);

  // Push -> cut 2, dy=+4, dark=30.
  const pushState = {...hoverState, pressed: {id: 5, group: 1}};
  const pushObj = siglusApplyButtonVisualStateToObject(pushState, btn);
  assert.equal(pushObj.pattern, 2);
  assert.equal(pushObj.y, 204);
  assert.equal(pushObj.colorProps.dark, 30);

  // Native 0x6027f7: select overrides hover/push.
  const selectedBtn = {...btn, buttonState: 'select'};
  const selObj = siglusApplyButtonVisualStateToObject(pushState, selectedBtn);
  assert.equal(selObj.pattern, 1);
  assert.equal(selObj.colorProps.bright, 15);

  // Disabled overrides everything.
  const disabledBtn = {...btn, disabled: true};
  const disObj = siglusApplyButtonVisualStateToObject(pushState, disabledBtn);
  assert.equal(disObj.transparency, 128);
});

test('full WebGL2 stage (bg + sprite + GPU movie + GPU button): zero hybrid barrier and GPU wipe proceeds', () => {
  const bg = makeSprite({name: 'bg008_07', order: 0, layer: 0});
  const char = makeSprite({name: 'bs2_rk1', order: 0, layer: 302});
  const gpuMovie = makeSprite({
    name: 'ef_aurora_slow',
    order: 0,
    layer: 1200,
    frames: [],
    movie: {
      width: 1280,
      height: 720,
      playing: true,
      sampleFrame: () => ({
        index: 0,
        source: {width: 4, height: 4, data: new Uint8ClampedArray(64)},
      }),
    },
  });
  const sidebarBtn = makeSprite({
    name: '_sidebar_save_mode_btn',
    order: 3,
    layer: 0,
    button: {id: 1, group: 0},
  });
  const state = {webglPresenter: {}};
  const partition = partitionSiglusHybridZOrder([bg, char, gpuMovie, sidebarBtn], (obj) =>
    siglusIsGlOwnedForHybridBarrier(state, obj, obj.frames?.[obj.pattern]),
  );
  assert.equal(partition.hasBarrier, false, 'full WebGL2 stage has ZERO hybrid barrier');
  assert.equal(partition.barrier, undefined);
  assert.equal(partition.glAtOrAboveBarrier.length, 0);

  // GPU wipe proceeds even when GPU movie + GPU button enter on incoming page!
  let acquireCalls = 0;
  const wipeState = {
    width: 1280,
    height: 720,
    webglObjects: [bg],
    webglPresenter: {
      wipePresenter: {
        acquireStagePair() {
          acquireCalls++;
          throw new Error('stop-after-gate');
        },
      },
    },
  };
  siglusStartWebGlWipe(wipeState, {
    objects: [bg, char, gpuMovie, sidebarBtn],
    duration: 1000,
    source: {kind: 'crossfade'},
  });
  assert.equal(acquireCalls, 1, 'GPU movie + GPU button entering never fall back to DOM wipe');
});

test('GPU-native number objects: numberCutCache retains digit cuts after graphicCache eviction with zero barrier', () => {
  const state = {
    webglPresenter: {},
    graphicCache: new Map(), // simulates evicted 1920x1080 BG graphicCache
  };
  const digit0 = makeGraphic(20, 34);
  const digit1 = makeGraphic(20, 34);
  const digit5 = makeGraphic(20, 34);
  siglusCacheNumberCut(state, '_sidebar_page_number', 0, digit0);
  siglusCacheNumberCut(state, '_sidebar_page_number', 1, digit1);
  siglusCacheNumberCut(state, '_sidebar_page_number', 5, digit5);

  const numObj = makeSprite({
    name: '_sidebar_page_number',
    order: 3,
    layer: 0,
    number: {
      value: 15,
      ketaMax: 3,
      dispZero: 1,
      dispSign: 0,
      tumeruSign: 0,
      spaceMod: 0,
      space: 4,
    },
  });
  const bg = makeSprite({name: 'bg01', order: 0, layer: 0});
  const btn = makeSprite({
    name: '_sidebar_save_mode_btn',
    order: 3,
    layer: 0,
    button: {id: 2, group: 3},
  });

  assert.deepEqual(
    siglusNumberRequiredCuts(numObj.number).sort((a, b) => a - b),
    [0, 1, 5],
  );
  assert.equal(siglusNumberGlyphsAvailableFor(state, numObj), true);
  assert.equal(siglusIsGlOwnedForHybridBarrier(state, numObj, numObj.frames[0]), true);

  const partition = partitionSiglusHybridZOrder([bg, numObj, btn], (obj) =>
    siglusIsGlOwnedForHybridBarrier(state, obj, obj.frames?.[obj.pattern]),
  );
  assert.equal(
    partition.hasBarrier,
    false,
    'number object with retained digit cuts never creates a barrier',
  );
  assert.equal(partition.glAtOrAboveBarrier.length, 0);
});

test('GPU-native weather objects: weatherCutCache resolves cuts for mode 1/2 emitters with empty frames and zero barrier', () => {
  const cut15 = makeGraphic(32, 32);
  const cut16 = makeGraphic(32, 32);
  const state = {
    webglPresenter: {},
    graphicCache: new Map(),
    weatherCutCounts: new Map([['ef_snow01', 21]]),
  };
  siglusCacheWeatherCut(state, 'ef_snow01', 15, cut15);
  siglusCacheWeatherCut(state, 'ef_snow01', 16, cut16);

  const fixedWeather = makeSprite({
    name: 'ef_snow01',
    order: 0,
    layer: 10,
    frames: [],
    weather: {mode: 1, params: {0: 5, 1: 0, 2: 15, 6: 11000}, started: 100},
  });
  const rangeWeather = makeSprite({
    name: 'ef_snow01',
    order: 0,
    layer: 230,
    frames: [],
    weather: {mode: 2, params: {0: 8, 1: 2, 2: 15, 3: 16}, started: 100},
  });
  const missingCutWeather = makeSprite({
    name: 'ef_snow01',
    order: 0,
    layer: 230,
    frames: [],
    weather: {mode: 1, params: {0: 5, 1: 0, 2: 19}, started: 100},
  });
  const bg = makeSprite({name: 'bg01', order: 0, layer: 0});
  const fg = makeSprite({name: 'chr01', order: 0, layer: 300});

  assert.deepEqual(siglusWeatherRequiredCuts(fixedWeather.weather, 21), [15]);
  assert.deepEqual(siglusWeatherRequiredCuts(rangeWeather.weather, 21), [15, 16]);
  assert.equal(siglusWebGlWeatherCutGraphic(state, 'ef_snow01', 15), cut15);
  assert.equal(siglusWeatherCutsAvailableFor(state, fixedWeather), true);
  assert.equal(siglusWeatherCutsAvailableFor(state, rangeWeather), true);
  assert.equal(siglusWeatherCutsAvailableFor(state, missingCutWeather), false);
  // Without a live WebGL presenter, weather stays conservatively DOM-owned.
  assert.equal(
    siglusWeatherCutsAvailableFor({weatherCutCache: state.weatherCutCache}, fixedWeather),
    false,
  );

  const partition = partitionSiglusHybridZOrder([bg, fixedWeather, rangeWeather, fg], (obj) =>
    siglusIsGlOwnedForHybridBarrier(state, obj, obj.frames?.[obj.pattern]),
  );
  assert.equal(
    partition.hasBarrier,
    false,
    'GPU-owned weather emitters never create a hybrid barrier',
  );
  assert.equal(partition.barrier, undefined);
  assert.equal(partition.glAtOrAboveBarrier.length, 0);
});
