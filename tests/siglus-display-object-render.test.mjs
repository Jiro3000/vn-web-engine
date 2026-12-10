import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SiglusDisplay,
  siglusApplyObjectOpacity as siglusApplyObjectOpacityFromDisplay,
} from '../dist/engines/siglus/display.js';
import * as render from '../dist/engines/siglus/display-object-render.js';

const {
  siglusApplyLeafOpacity,
  siglusApplyObjectClip,
  siglusApplyObjectOpacity,
  siglusApplyObjectPosition,
  siglusApplyObjectScale,
  siglusDestinationClipLayer,
  siglusRegisterAnimatedNumber,
  siglusUpdateLayerObjectPositions,
} = render;

/** Minimal element stub recording style properties and WAAPI animations. */
function fakeElement() {
  const animations = [];
  const props = {};
  return {
    dataset: {},
    animations,
    props,
    isConnected: true,
    style: {
      setProperty(name, value) {
        props[name] = value;
      },
    },
    animate(keyframes, options) {
      const animation = {keyframes, options, currentTime: null};
      animations.push(animation);
      return animation;
    },
    querySelector() {
      return null;
    },
  };
}

function installCss(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
  const registered = [];
  Object.defineProperty(globalThis, 'CSS', {
    value: {
      registerProperty(record) {
        registered.push(record);
      },
    },
    configurable: true,
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'CSS', previous);
    else delete globalThis.CSS;
  });
  return registered;
}

function renderState(overrides = {}) {
  return {
    width: 200,
    height: 100,
    stage: {
      ownerDocument: {
        createElement() {
          return {
            style: {},
            dataset: {},
            children: [],
            append(child) {
              this.children.push(child);
            },
          };
        },
      },
      children: [],
      append(...nodes) {
        this.children.push(...nodes);
      },
    },
    ...overrides,
  };
}

test('display-object-render: display.ts re-exports match and prototype delegates survive plain .call()', () => {
  for (const name of [
    'siglusApplyObjectClip',
    'siglusDestinationClipLayer',
    'siglusApplyLeafOpacity',
    'siglusApplyObjectOpacity',
    'siglusApplyObjectPosition',
    'siglusApplyObjectScale',
    'siglusUpdateLayerObjectPositions',
    'siglusRegisterAnimatedNumber',
  ]) {
    assert.equal(typeof render[name], 'function', name);
  }
  assert.equal(siglusApplyObjectOpacityFromDisplay, render.siglusApplyObjectOpacity);
  for (const method of [
    'applyObjectClip',
    'destinationClipLayer',
    'applyLeafOpacity',
    'applyObjectOpacity',
    'applyObjectPosition',
    'applyObjectScale',
    'updateLayerObjectPositions',
  ]) {
    assert.equal(typeof SiglusDisplay.prototype[method], 'function', method);
  }

  // Bare receiver: static transparency composes trunc-by-255 (0x5feb3f).
  const element = fakeElement();
  SiglusDisplay.prototype.applyObjectOpacity.call(
    {},
    element,
    {transparency: 200, trOffsets: [300]},
    false,
    'opacity',
  );
  assert.equal(element.props.opacity, String(235 / 255));

  // Bare receiver: scale/rotate need no display fields for static values.
  const scaled = fakeElement();
  SiglusDisplay.prototype.applyObjectScale.call(
    {},
    scaled,
    {rotateX: 450, scale: [2000, 1000]},
    [10, 20],
  );
  assert.equal(scaled.style.transformOrigin, '10px 20px');
  assert.equal(scaled.style.transform, 'rotateX(45deg)');
  assert.equal(scaled.style.scale, '2 1');

  // Bare receiver: position registration installs a fresh target map.
  const positionedState = {};
  const positioned = fakeElement();
  const object = {x: 30, y: 40};
  SiglusDisplay.prototype.applyObjectPosition.call(positionedState, positioned, object, 5, 7);
  assert.equal(positioned.style.left, '35px');
  assert.equal(positioned.style.top, '47px');
  assert.equal(positioned.dataset.siglusPositioned, '');
  assert.deepEqual(positionedState.positionTargets.get(positioned), {
    object,
    originX: 5,
    originY: 7,
  });
});

test('display-object-render: destination clips stay in stage space (0x638800 dst edges)', (t) => {
  installCss(t);
  const state = renderState({width: 1920, height: 1080});
  const object = {x: -640, y: -108, scale: [1500, 1500], clip: [1, 0, 225, 1920, 855]};

  assert.equal(siglusDestinationClipLayer(state, {clip: [0, 0, 10, 10, 10]}, [0, 0]), undefined);
  assert.equal(siglusDestinationClipLayer(state, {}, [0, 0]), undefined);

  const {viewport, content} = siglusDestinationClipLayer(state, object, [0, 0]);
  assert.equal(content, viewport);
  assert.equal(viewport.style.clipPath, 'inset(225px 0px 225px 0px)');
  assert.match(viewport.style.cssText, /left:0px;top:0px;width:1920px;height:1080px/);

  const nested = siglusDestinationClipLayer(state, object, [110, 22]);
  assert.equal(nested.viewport.style.clipPath, viewport.style.clipPath);
  assert.match(nested.viewport.style.cssText, /left:-110px;top:-22px/);
  assert.match(nested.content.style.cssText, /left:110px;top:22px/);
  assert.deepEqual(nested.viewport.children, [nested.content]);

  // Prototype delegate on a plain receiver honours the same seams.
  const viaPrototype = SiglusDisplay.prototype.destinationClipLayer.call(state, object, [3, 4]);
  assert.match(viaPrototype.viewport.style.cssText, /left:-3px;top:-4px/);
});

test('display-object-render: source/destination clip insets, empty rects, animated edges', (t) => {
  installCss(t);
  const state = renderState();

  const empty = fakeElement();
  siglusApplyObjectClip(state, empty, {}, 'dstClip', [50, 10, 50, 90], 200, 100);
  assert.equal(empty.style.clipPath, 'inset(100%)');

  const clamped = fakeElement();
  siglusApplyObjectClip(state, clamped, {}, 'sourceClip', [-5, -10, 500, 300], 200, 100);
  assert.equal(clamped.style.clipPath, 'inset(0px 0px 0px 0px)');

  const now = 1000;
  t.mock.method(performance, 'now', () => now);
  const animated = fakeElement();
  const object = {
    intEvents: new Map([
      [
        'dstClip:0',
        {
          mode: 0,
          from: 0,
          target: 50,
          duration: 1000,
          delay: 0,
          easing: 0,
          started: now - 100,
          endAt: now + 900,
        },
      ],
    ]),
  };
  siglusApplyObjectClip(state, animated, object, 'dstClip', [10, 20, 190, 90], 200, 100);
  assert.equal(animated.animations.length, 1);
  assert.deepEqual(animated.animations[0].keyframes, {
    '--siglus-dst-clip-0': ['0', '50'],
  });
  assert.equal(animated.animations[0].options.iterations, 1);
  assert.equal(animated.animations[0].currentTime, 100);
  assert.equal(animated.props['--siglus-dst-clip-0'], '10');
  assert.match(animated.style.clipPath, /calc\(var\(--siglus-dst-clip-0\) \* 1px\)/);
});

test('display-object-render: negative-duration clip loops tick-evaluate instead of throwing in WAAPI (0x5d3d40)', (t) => {
  installCss(t);
  t.mock.method(performance, 'now', () => 1250);
  const state = renderState();
  const element = fakeElement();
  const object = {
    intEvents: new Map([
      [
        'dstClip:1',
        {
          mode: 1,
          from: 0,
          target: 100,
          duration: -100,
          delay: 0,
          easing: 0,
          started: 1000,
          endAt: Infinity,
        },
      ],
      [
        'dstClip:2',
        {
          mode: 1,
          from: 40,
          target: 140,
          duration: 0,
          delay: 0,
          easing: 0,
          started: 1000,
          endAt: Infinity,
        },
      ],
    ]),
  };
  siglusApplyObjectClip(state, element, object, 'dstClip', [10, 20, 190, 90], 200, 100);
  assert.equal(element.animations.length, 0, 'signed/zero loop durations never reach WAAPI');
  // Eval 0x5d3d40: 250 % -100 = 50 -> trunc(100 * 50 / -100) = -50 for the top edge;
  // the zero-duration loop edge evaluates to its target (140).
  assert.equal(
    element.style.clipPath,
    'inset(max(0px, -50px) max(0px, 200px - 140px) max(0px, 100px - 90px) max(0px, 10px))',
  );
});

test('display-object-render: opacity composes trunc-by-255 stepwise with unclamped reps (0x5feb3f)', (t) => {
  installCss(t);
  const state = renderState();
  const applyStatic = (props) => {
    const element = fakeElement();
    siglusApplyObjectOpacity(state, element, {transparency: 255, ...props}, false, 'opacity');
    return element;
  };
  assert.equal(applyStatic({transparency: 200, trOffsets: [300]}).props.opacity, String(235 / 255));
  assert.equal(
    applyStatic({transparency: 200, trOffsets: [200, 200]}).props.opacity,
    String(122 / 255),
  );
  assert.equal(applyStatic({transparency: 200}).props.opacity, String(200 / 255));

  // Animated rep endpoints pass through unclamped /255 like the native
  // integer compose (only the plain transparency setter 0x558ad0 clamps).
  const now = 1000;
  t.mock.method(performance, 'now', () => now);
  const element = fakeElement();
  siglusApplyObjectOpacity(
    state,
    element,
    {
      transparency: 255,
      trOffsets: [300],
      intEvents: new Map([
        [
          'tr_rep:0',
          {
            mode: 1,
            from: 0,
            target: 300,
            duration: 1000,
            delay: 0,
            easing: 0,
            started: now,
            endAt: Infinity,
          },
        ],
      ]),
    },
    false,
    'opacity',
  );
  assert.equal(element.animations.length, 1);
  assert.deepEqual(element.animations[0].keyframes, {
    '--siglus-tr-rep-0': ['0', String(300 / 255)],
  });
  assert.equal(element.animations[0].options.iterations, Infinity);
  assert.equal(element.props['--siglus-tr-rep-0'], String(300 / 255));
  assert.equal(element.props.opacity, 'var(--siglus-tr-rep-0)');
});

test('display-object-render: negative-duration tr loops keep tick-eval saturation (#37)', (t) => {
  installCss(t);
  t.mock.method(performance, 'now', () => 1250);
  const state = renderState();
  const element = fakeElement();
  siglusApplyObjectOpacity(
    state,
    element,
    {
      transparency: 255,
      intEvents: new Map([
        [
          'ch:72',
          {
            mode: 1,
            from: 0,
            target: 100,
            duration: -100,
            delay: 0,
            easing: 0,
            started: 1000,
            endAt: Infinity,
          },
        ],
      ]),
    },
    false,
    'opacity',
  );
  // Eval gives -50 (250 % -100 = 50 -> trunc(100 * 50 / -100)); the directly
  // evaluated alpha saturates to 0 instead of going through WAAPI.
  assert.equal(element.style.opacity, '0');
  assert.equal(element.animations.length, 0);
});

test('display-object-render: leaf opacity folds parent group vars', (t) => {
  installCss(t);
  const state = renderState();

  const flat = fakeElement();
  siglusApplyLeafOpacity(state, flat, {transparency: 128}, false, []);
  assert.equal(flat.props.opacity, String(128 / 255));

  const nested = fakeElement();
  siglusApplyLeafOpacity(state, nested, {transparency: 128}, false, ['--siglus-group-opacity-0']);
  assert.equal(
    nested.style.opacity,
    'calc(var(--siglus-object-opacity) * var(--siglus-group-opacity-0))',
  );
  assert.equal(nested.props['--siglus-object-opacity'], String(128 / 255));
});

test('display-object-render: position applies offsets, events, and tick-eval loops (0x5d3d40)', (t) => {
  installCss(t);
  const state = renderState();
  const now = 1000;
  t.mock.method(performance, 'now', () => now);

  const withOffsets = fakeElement();
  siglusApplyObjectPosition(
    state,
    withOffsets,
    {x: 100, y: 50, positionOffsets: {x: [3, 4], y: [-2]}},
    10,
    20,
  );
  assert.equal(withOffsets.style.left, '117px');
  assert.equal(withOffsets.style.top, '68px');

  // Groups keep layout motion: the one-shot x event animates `left`.
  const grouped = fakeElement();
  siglusApplyObjectPosition(
    state,
    grouped,
    {
      x: 100,
      y: 50,
      children: new Map(),
      positionEvents: {x: {from: 0, started: now, time: {duration: 1000, delay: 0}}},
    },
    0,
    0,
  );
  assert.equal(grouped.animations.length, 1);
  assert.deepEqual(grouped.animations[0].keyframes, {left: ['0px', '100px']});

  // Flat sprites move on the compositor via additive translate.
  const flat = fakeElement();
  siglusApplyObjectPosition(
    state,
    flat,
    {
      x: 100,
      y: 50,
      positionEvents: {x: {from: 40, started: now, time: {duration: 1000, delay: 0}}},
    },
    0,
    0,
  );
  assert.deepEqual(flat.animations[0].keyframes, [
    {translate: '-60px 0px', composite: 'add'},
    {translate: '0px 0px', composite: 'add'},
  ]);

  // Negative-duration loop position evaluates the signed remainder.
  t.mock.method(performance, 'now', () => 1250);
  const looped = fakeElement();
  siglusApplyObjectPosition(
    state,
    looped,
    {
      x: 0,
      y: 0,
      intEvents: new Map([
        [
          'ch:51',
          {
            mode: 1,
            from: 0,
            target: 100,
            duration: -100,
            delay: 0,
            easing: 0,
            started: 1000,
            endAt: Infinity,
          },
        ],
      ]),
    },
    0,
    0,
  );
  assert.equal(looped.style.left, '-50px');
  assert.equal(looped.animations.length, 0);

  // Registration is one-shot: a second call keeps the first origin.
  const again = fakeElement();
  const object = {x: 1, y: 2};
  siglusApplyObjectPosition(state, again, object, 3, 4);
  siglusApplyObjectPosition(state, again, object, 30, 40);
  assert.deepEqual(state.positionTargets.get(again), {object, originX: 3, originY: 4});
  assert.equal(again.style.left, '31px');
});

test('display-object-render: scale/rotate use permille and tenth-degree units (0x5fe6f8/0x5fe745)', (t) => {
  installCss(t);
  const state = renderState();
  const now = 1000;
  t.mock.method(performance, 'now', () => now);

  const still = fakeElement();
  siglusApplyObjectScale(state, still, {scale: [1500, 500], rotateZ: 900, rotateY: -450}, [30, 40]);
  assert.equal(still.style.transformOrigin, '30px 40px');
  assert.equal(still.style.rotate, '90deg');
  assert.equal(still.style.transform, 'rotateY(-45deg)');
  assert.equal(still.style.scale, '1.5 0.5');

  // scale_z has no 2D projection effect on a flat quad (local z == 0).
  const zOnly = fakeElement();
  siglusApplyObjectScale(state, zOnly, {scaleZ: 2000}, [0, 0]);
  assert.equal(zOnly.style.scale, undefined);
  assert.equal(zOnly.style.transformOrigin, undefined);

  // Loop scale eve channels animate the registered scale vars.
  const looped = fakeElement();
  siglusApplyObjectScale(
    state,
    looped,
    {
      intEvents: new Map([
        [
          'ch:67',
          {
            mode: 1,
            from: 1000,
            target: 2000,
            duration: 1000,
            delay: 0,
            easing: 0,
            started: now,
            endAt: Infinity,
          },
        ],
      ]),
    },
    [0, 0],
  );
  assert.equal(looped.style.scale, 'var(--siglus-scale-x) var(--siglus-scale-y)');
  assert.equal(looped.props['--siglus-scale-x'], '1');
  assert.deepEqual(looped.animations[0].keyframes, {
    '--siglus-scale-x': ['1', '2'],
  });

  // Static color props ride the CSS filter path without a color loop.
  const mono = fakeElement();
  siglusApplyObjectScale(state, mono, {colorProps: {mono: 255}}, [0, 0]);
  assert.equal(mono.style.filter, 'grayscale(1.000)');
});

test('display-object-render: animated dark loop rides the CSS filter WAAPI path', (t) => {
  installCss(t);
  const state = renderState();
  const now = 1000;
  t.mock.method(performance, 'now', () => now);
  const element = fakeElement();
  siglusApplyObjectScale(
    state,
    element,
    {
      colorProps: {dark: 0},
      intEvents: new Map([
        [
          'ch:76',
          {
            mode: 1,
            from: 0,
            target: 255,
            duration: 1000,
            delay: 0,
            easing: 0,
            started: now,
            endAt: Infinity,
          },
        ],
      ]),
    },
    [0, 0],
  );
  assert.equal(element.style.filter, 'brightness(0.000)');
  assert.deepEqual(element.animations[0].keyframes, {
    filter: ['brightness(1.000)', 'brightness(0.000)'],
  });
  assert.equal(element.animations[0].options.iterations, Infinity);
});

test('display-object-render: layer fast path moves positions and bails on active events', (t) => {
  installCss(t);
  const now = 1000;
  t.mock.method(performance, 'now', () => now);
  const object = {
    name: 'sprite',
    x: 200,
    y: 100,
    visible: true,
    pattern: 0,
    positionOffsets: {x: [3]},
  };
  const element = fakeElement();
  element.querySelectorAll = () => [];
  const state = renderState({
    positionTargets: new WeakMap([[element, {object, originX: 5, originY: 7}]]),
  });
  const layer = {
    isConnected: true,
    querySelectorAll: () => [element],
  };

  assert.equal(siglusUpdateLayerObjectPositions(state, layer, new Set([object])), true);
  assert.equal(element.style.left, '208px');
  assert.equal(element.style.top, '107px');

  // Prototype delegate agrees on the same plain state.
  element.style.left = '0px';
  assert.equal(
    SiglusDisplay.prototype.updateLayerObjectPositions.call(state, layer, new Set([object])),
    true,
  );
  assert.equal(element.style.left, '208px');

  // An active position event forces a full re-render.
  object.positionEvents = {x: {from: 0, started: now, time: {duration: 1000, delay: 0}}};
  assert.equal(siglusUpdateLayerObjectPositions(state, layer, new Set([object])), false);
  delete object.positionEvents;

  // A visible moved object with no positioned element cannot fast-path.
  const missingLayer = {isConnected: true, querySelectorAll: () => []};
  assert.equal(siglusUpdateLayerObjectPositions(state, missingLayer, new Set([object])), false);

  // No position targets registered at all: bail without touching the DOM.
  assert.equal(siglusUpdateLayerObjectPositions(renderState(), layer, new Set([object])), false);
});

test('display-object-render: siglusRegisterAnimatedNumber registers once per name', (t) => {
  const registered = installCss(t);
  siglusRegisterAnimatedNumber('--siglus-test-prop');
  siglusRegisterAnimatedNumber('--siglus-test-prop');
  siglusRegisterAnimatedNumber('--siglus-test-other');
  assert.deepEqual(
    registered.map((record) => record.name),
    ['--siglus-test-prop', '--siglus-test-other'],
  );
  assert.equal(registered[0].syntax, '<number>');
  assert.equal(registered[0].initialValue, '1');
});
