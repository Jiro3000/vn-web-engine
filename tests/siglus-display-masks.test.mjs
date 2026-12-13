import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SiglusDisplay,
  siglusSetObjectMask as siglusSetObjectMaskFromDisplay,
} from '../dist/engines/siglus/display.js';
import * as masks from '../dist/engines/siglus/display-masks.js';
import {computeColorMatrix} from '../dist/engines/siglus/mwnd.js';

const {
  MissingSiglusImageError,
  siglusAppendColorMatrix,
  siglusApplyObjectMask,
  siglusColorFilterUrl,
  siglusGetObjectMaskOffset,
  siglusRestoreObjectMasks,
  siglusReverseSubtractFilterUrl,
  siglusSaveObjectMasks,
  siglusSetObjectMask,
  siglusSetObjectMaskEvent,
  siglusSetObjectMaskOffset,
  siglusToneCurveFilterUrl,
} = masks;

/** Minimal SVG element stub recording the structure builders create. */
class FakeSvg {
  constructor(name) {
    this.name = name;
    this.attributes = {};
    this.children = [];
    this.style = {};
    this.id = '';
    this.firstChild = null;
  }
  get firstElementChild() {
    return this.firstChild;
  }
  remove() {
    this.removed = true;
  }
  setAttribute(key, value) {
    this.attributes[key] = value;
  }
  append(...elements) {
    for (const element of elements) this.appendChild(element);
  }
  appendChild(element) {
    this.children.push(element);
    this.firstChild ??= element;
    return element;
  }
}

class FakeCanvas extends FakeSvg {
  constructor() {
    super('canvas');
  }
  toDataURL() {
    return 'data:mask';
  }
}

function installDom(t) {
  const previous = new Map();
  const set = (name, value) => {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {value, configurable: true});
  };
  set('document', {
    createElementNS: (_namespace, name) => new FakeSvg(name),
    createElement: (tag) => (tag === 'canvas' ? new FakeCanvas() : new FakeSvg(tag)),
  });
  set('HTMLCanvasElement', FakeCanvas);
  t.after(() => {
    for (const name of [...previous.keys()].reverse()) {
      const descriptor = previous.get(name);
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
}

function maskState(overrides = {}) {
  const stage = {
    children: [],
    append(...nodes) {
      this.children.push(...nodes);
    },
  };
  return {
    objectMasks: new Map(),
    pendingObjectMasks: new Map(),
    objectMaskRestoreGeneration: 0,
    maskUrlCache: new Map(),
    colorFilterSvg: undefined,
    colorFilterCache: new Map(),
    toneCurves: undefined,
    stage,
    signal: new AbortController().signal,
    graphicCalls: [],
    async graphic(name) {
      this.graphicCalls.push(name);
      return {image: new FakeCanvas(), width: 1, height: 1, x: 0, y: 0, centerX: 0, centerY: 0};
    },
    node(graphic) {
      return graphic.image;
    },
    ...overrides,
  };
}

function fakeElement() {
  const animations = [];
  return {
    dataset: {},
    style: {},
    isConnected: true,
    animations,
    animate(keyframes, options) {
      const animation = {keyframes, options, currentTime: null};
      animations.push(animation);
      return animation;
    },
  };
}

test('display re-exports the extracted mask/filter functions unchanged', () => {
  for (const name of [
    'siglusSetObjectMask',
    'siglusSetObjectMaskOffset',
    'siglusSetObjectMaskEvent',
    'siglusApplyObjectMask',
    'siglusGetObjectMaskOffset',
    'siglusSaveObjectMasks',
    'siglusRestoreObjectMasks',
    'siglusColorFilterUrl',
    'siglusAppendColorMatrix',
    'siglusReverseSubtractFilterUrl',
    'siglusToneCurveFilterUrl',
  ]) {
    assert.equal(typeof masks[name], 'function', name);
  }
  assert.equal(siglusSetObjectMaskFromDisplay, masks.siglusSetObjectMask);
  for (const method of [
    'setObjectMask',
    'setObjectMaskOffset',
    'setObjectMaskEvent',
    'getObjectMaskOffset',
    'saveObjectMasks',
    'restoreObjectMasks',
  ]) {
    assert.equal(typeof SiglusDisplay.prototype[method], 'function', method);
  }
});

test('mask offsets truncate/saturate like native cvttsd2si (eval 0x5d3d40)', () => {
  const state = maskState();
  assert.equal(siglusGetObjectMaskOffset(state, 4, 'x'), 0);
  assert.equal(siglusSetObjectMaskOffset(state, 4, 'x', 12.9), 12);
  assert.equal(siglusSetObjectMaskOffset(state, 4, 'y', -12.9), -12);
  // cvttsd2si saturates out-of-range doubles to INT32_MIN (0x5d3de4), unlike `| 0` wrap.
  assert.equal(siglusSetObjectMaskOffset(state, 4, 'x', 3e9), -0x80000000);
  assert.equal(siglusGetObjectMaskOffset(state, 4, 'x'), -0x80000000);

  // Plain-object .call() on a bare receiver only needs the mask map.
  const bare = {objectMasks: new Map()};
  assert.equal(SiglusDisplay.prototype.setObjectMaskOffset.call(bare, 1, 'y', 7.5), 7);
  assert.equal(SiglusDisplay.prototype.getObjectMaskOffset.call(bare, 1, 'y'), 7);

  // Events: clearing a missing entry is a no-op; setting one creates it.
  siglusSetObjectMaskEvent(state, 9, 'x', undefined);
  assert.equal(state.objectMasks.has(9), false);
  const ev = {
    mode: 0,
    from: 0,
    target: 10,
    duration: 100,
    delay: 0,
    easing: 0,
    started: 0,
    endAt: 100,
  };
  siglusSetObjectMaskEvent(state, 9, 'x', ev);
  assert.equal(state.objectMasks.get(9).xEvent, ev);
  assert.equal(siglusGetObjectMaskOffset(state, 9, 'x'), 0);
});

test('setObjectMask loads, caches by name, preserves offsets, and ignores superseded loads', async (t) => {
  installDom(t);
  const state = maskState();
  siglusSetObjectMaskOffset(state, 4, 'x', 30);
  await siglusSetObjectMask(state, 4, 'Mask_A');
  assert.deepEqual(siglusSaveObjectMasks(state), [[4, {name: 'Mask_A', x: 30, y: 0}]]);
  assert.equal(state.objectMasks.get(4).url, 'data:mask');
  assert.deepEqual(state.graphicCalls, ['Mask_A']);

  // Same name with a url is a no-op; clearing then re-setting hits the url cache.
  await siglusSetObjectMask(state, 4, 'mask_a');
  await siglusSetObjectMask(state, 4);
  assert.deepEqual(siglusSaveObjectMasks(state), []);
  await siglusSetObjectMask(state, 4, 'MASK_A');
  assert.deepEqual(state.graphicCalls, ['Mask_A'], 'second load served from maskUrlCache');
  assert.equal(state.objectMasks.get(4).url, 'data:mask');

  // A load superseded by a clear must not resurrect the slot.
  let resolveLoad;
  state.graphic = () => new Promise((resolve) => (resolveLoad = resolve));
  const pending = siglusSetObjectMask(state, 5, 'late');
  await siglusSetObjectMask(state, 5);
  resolveLoad({image: new FakeCanvas()});
  await pending;
  assert.equal(state.objectMasks.has(5), false);
});

test('missing mask images keep offsets without a url; other errors propagate', async (t) => {
  installDom(t);
  const state = maskState({
    async graphic() {
      throw new MissingSiglusImageError('Missing Siglus image nope');
    },
  });
  siglusSetObjectMaskOffset(state, 2, 'y', 44);
  await siglusSetObjectMask(state, 2, 'nope');
  assert.deepEqual(siglusSaveObjectMasks(state), [[2, {name: 'nope', x: 0, y: 44}]]);
  assert.equal(state.objectMasks.get(2).url, undefined);

  const element = fakeElement();
  siglusApplyObjectMask(state, element, state.objectMasks.get(2), 0, 0);
  assert.deepEqual(element.style, {}, 'url-less mask leaves the element untouched');

  const failing = maskState({
    async graphic() {
      throw new Error('boom');
    },
  });
  await assert.rejects(siglusSetObjectMask(failing, 1, 'x'), /boom/);
});

test('restoreObjectMasks truncates offsets and a newer restore wins the generation race', async (t) => {
  installDom(t);
  const state = maskState();
  await siglusRestoreObjectMasks(state, [[4, {name: 'm', x: 12.7, y: -3.2}]]);
  assert.deepEqual(siglusSaveObjectMasks(state), [[4, {name: 'm', x: 12, y: -3}]]);

  let resolveLoad;
  state.graphic = () => new Promise((resolve) => (resolveLoad = resolve));
  const restoring = siglusRestoreObjectMasks(state, [[4, {name: 'old', x: 1, y: 2}]]);
  await siglusRestoreObjectMasks(state, [[6, {x: 5, y: 6}]]);
  resolveLoad({image: new FakeCanvas()});
  await restoring;
  assert.deepEqual(siglusSaveObjectMasks(state), [[6, {name: undefined, x: 5, y: 6}]]);
});

test('applyObjectMask positions statically relative to the element origin', () => {
  const state = maskState();
  const element = fakeElement();
  siglusApplyObjectMask(state, element, {url: 'data:mask', x: 30, y: 40}, 100, 50);
  assert.equal(element.dataset.siglusMasked, '1');
  assert.equal(element.style.maskImage, 'url("data:mask")');
  assert.equal(element.style.maskMode, 'luminance');
  assert.equal(element.style.maskRepeat, 'no-repeat');
  assert.equal(element.style.maskPosition, '-70px -10px');
  assert.equal(element.animations.length, 0);
});

function captureMaskFrames(t) {
  const rafCallbacks = [];
  const previousRaf = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    value: (callback) => rafCallbacks.push(callback),
    configurable: true,
  });
  t.after(() => {
    if (previousRaf) Object.defineProperty(globalThis, 'requestAnimationFrame', previousRaf);
    else delete globalThis.requestAnimationFrame;
  });
  return rafCallbacks;
}

test('applyObjectMask supports WAAPI without a frame clock and samples dual axes with one', (t) => {
  installDom(t);
  const realNow = performance.now;
  let fakeNow = 1000;
  performance.now = () => fakeNow;
  t.after(() => {
    performance.now = realNow;
  });

  const state = maskState();
  const xEvent = {
    mode: 0,
    from: 0,
    target: 100,
    duration: 1000,
    delay: 0,
    easing: 0,
    started: 500,
    endAt: 1500,
  };
  const single = fakeElement();
  siglusApplyObjectMask(state, single, {url: 'data:mask', x: 0, y: 40, xEvent}, 100, 50);
  assert.equal(single.animations.length, 1);
  assert.deepEqual(single.animations[0].keyframes, {maskPosition: ['-100px -10px', '0px -10px']});
  assert.equal(single.animations[0].options.iterations, 1);
  assert.equal(single.animations[0].currentTime, 500);

  const loop = fakeElement();
  siglusApplyObjectMask(
    state,
    loop,
    {url: 'data:mask', x: 0, y: 0, xEvent: {...xEvent, mode: 1, endAt: Infinity}},
    0,
    0,
  );
  assert.equal(loop.animations[0].options.iterations, Infinity);

  const rafCallbacks = captureMaskFrames(t);
  // Dual-axis events take the sampled path (native eval truncates at 0x5d3de4).
  const dual = fakeElement();
  const yEvent = {
    mode: 0,
    from: 100,
    target: 200,
    duration: 1000,
    delay: 0,
    easing: 0,
    started: 500,
    endAt: 1500,
  };
  siglusApplyObjectMask(state, dual, {url: 'data:mask', x: 0, y: 0, xEvent, yEvent}, 100, 50);
  assert.equal(dual.style.maskPosition, '-50px 100px');
  assert.equal(rafCallbacks.length, 1);
  const signed = fakeElement();
  siglusApplyObjectMask(
    state,
    signed,
    {url: 'data:mask', x: 0, y: 5, xEvent: {...xEvent, mode: 1, duration: -1000, endAt: Infinity}},
    0,
    0,
  );
  assert.equal(signed.style.maskPosition, '-50px 5px');
  assert.equal(signed.animations.length, 0);
  fakeNow = 2000; // both one-shot events finished: fall back to the static position.
  rafCallbacks[0]();
  assert.equal(dual.style.maskPosition, '-100px -50px');
});

test('Anemoi prologue mask ease-out truncates the absolute offset before viewport translation', (t) => {
  installDom(t);
  const frames = captureMaskFrames(t);
  let now = 125.9;
  t.mock.method(performance, 'now', () => now);
  const xEvent = {
    mode: 0,
    from: 585,
    target: 685,
    duration: 500,
    delay: 0,
    easing: 2,
    started: 0,
    endAt: 500,
  };
  const element = fakeElement();
  siglusApplyObjectMask(maskState(), element, {url: 'data:mask', x: 685, y: 0, xEvent}, 650, 0);
  // At 125 ms, 628.75 truncates to 628 before subtracting 650.
  assert.equal(element.style.maskPosition, '-22px 0px');
  now = 250;
  frames.shift()();
  assert.equal(element.style.maskPosition, '10px 0px');
  now = 500;
  frames.shift()();
  assert.equal(element.style.maskPosition, '35px 0px');
  assert.equal(frames.length, 0);
});

test('mask turn uses a signed dword period even when the delay starts it mid-cycle', (t) => {
  installDom(t);
  t.mock.method(performance, 'now', () => 500);
  captureMaskFrames(t);
  const xEvent = {
    mode: 2,
    from: 10,
    target: 110,
    duration: 0x7fffffff,
    delay: -0x40000000,
    easing: 0,
    started: 0,
    endAt: Infinity,
  };
  const element = fakeElement();
  siglusApplyObjectMask(maskState(), element, {url: 'data:mask', x: 77, y: 5, xEvent}, 2, 0);
  // The signed period is -2. An even elapsed time lands at the start.
  assert.equal(element.style.maskPosition, '8px 5px');
  assert.equal(element.animations.length, 0);
});

test('unknown mask easing holds the start through the delay then exposes the base offset', (t) => {
  installDom(t);
  let now = 50;
  const frames = captureMaskFrames(t);
  t.mock.method(performance, 'now', () => now);
  const yEvent = {
    mode: 1,
    from: 20,
    target: 120,
    duration: 100,
    delay: 50,
    easing: 5,
    started: 0,
    endAt: Infinity,
  };
  const element = fakeElement();
  siglusApplyObjectMask(maskState(), element, {url: 'data:mask', x: 3, y: 77, yEvent}, 0, 2);
  assert.equal(element.style.maskPosition, '3px 18px');
  now++;
  frames.shift()();
  assert.equal(element.style.maskPosition, '3px 75px');
  assert.equal(element.animations.length, 0);
});

test('object shading uses original luminance and subtractive dark in static and animated draws', (t) => {
  installDom(t);
  const frames = captureMaskFrames(t);
  let now = 500;
  t.mock.method(performance, 'now', () => now);
  const state = maskState();
  const draw = (object) => {
    const el = fakeElement();
    SiglusDisplay.prototype.applyObjectScale.call(state, el, object, [0, 0]);
    const filter = state.colorFilterSvg?.firstChild.children.find(
      (f) => el.style.filter === 'url(#' + f.id + ')',
    );
    assert.ok(filter, el.style.filter);
    return filter;
  };
  const still = draw({colorProps: {mono: 128, dark: 96}});
  assert.equal(still.firstChild.attributes.values, computeColorMatrix({mono: 128, dark: 96}));
  const loop = draw({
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
          started: 0,
          endAt: Infinity,
        },
      ],
    ]),
  });
  assert.equal(loop.firstChild.attributes.values, computeColorMatrix({dark: 127}));
  now = 1000;
  frames.shift()();
  assert.equal(loop.firstChild.attributes.values, '1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0');
  state.signal = AbortSignal.abort();
  frames.shift()();
  assert.equal(loop.removed, true);
});

test('colorFilterUrl caches by key and builds the hidden SVG defs once', (t) => {
  installDom(t);
  const state = maskState();
  const setup = (filter) =>
    siglusAppendColorMatrix(filter, '1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0');
  assert.equal(siglusColorFilterUrl(state, 'k1', setup), 'url(#siglus-cm-0)');
  assert.equal(siglusColorFilterUrl(state, 'k1', setup), 'url(#siglus-cm-0)');
  assert.equal(siglusColorFilterUrl(state, 'k2', setup), 'url(#siglus-cm-1)');
  assert.equal(state.stage.children.length, 1);
  const svg = state.colorFilterSvg;
  assert.equal(svg.name, 'svg');
  assert.equal(svg.style.cssText, 'position:absolute;width:0;height:0;pointer-events:none');
  assert.equal(svg.firstChild.name, 'defs');
  assert.equal(svg.firstChild.children.length, 2);
  const [first] = svg.firstChild.children;
  assert.equal(first.attributes['color-interpolation-filters'], 'sRGB');
  assert.equal(first.children[0].name, 'feColorMatrix');
  assert.equal(first.children[0].attributes.type, 'matrix');
});

test('reverseSubtractFilterUrl emits the exact invert-RGB matrix and caches it', (t) => {
  installDom(t);
  const state = maskState();
  const url = siglusReverseSubtractFilterUrl(state);
  assert.equal(url, 'url(#siglus-cm-0)');
  assert.equal(siglusReverseSubtractFilterUrl(state), url);
  const filter = state.colorFilterSvg.firstChild.children[0];
  assert.equal(filter.children[0].attributes.values, '-1 0 0 0 1 0 -1 0 0 1 0 0 -1 0 1 0 0 0 1 0');
  // Prototype wrapper .call() on the same plain state hits the same cache entry.
  assert.equal(SiglusDisplay.prototype.reverseSubtractFilterUrl.call(state), url);
});

test('toneCurveFilterUrl mixes luminance (clamped) before the per-channel tables', (t) => {
  installDom(t);
  const state = maskState({
    toneCurves: new Map([
      [
        2,
        {
          monochrome: 1,
          channels: [Uint8Array.of(255, 0), Uint8Array.of(64, 128), Uint8Array.of(0, 255)],
        },
      ],
      [
        3,
        {
          monochrome: 0.5,
          channels: [Uint8Array.of(0, 255), Uint8Array.of(0, 255), Uint8Array.of(0, 255)],
        },
      ],
      [4, {monochrome: 2, channels: [Uint8Array.of(0), Uint8Array.of(0), Uint8Array.of(0)]}],
      [5, {monochrome: -1, channels: [Uint8Array.of(0), Uint8Array.of(0), Uint8Array.of(0)]}],
    ]),
  });
  assert.equal(siglusToneCurveFilterUrl(state, 99), undefined);

  assert.equal(siglusToneCurveFilterUrl(state, 2), 'url(#siglus-cm-0)');
  const full = state.colorFilterSvg.firstChild.children[0];
  assert.equal(full.children[0].name, 'feColorMatrix');
  assert.deepEqual(
    full.children[0].attributes.values.split(' ').slice(0, 5).map(Number),
    [0.2989, 0.5886, 0.1145, 0, 0],
  );
  const transfer = full.children[1];
  assert.equal(transfer.name, 'feComponentTransfer');
  assert.deepEqual(
    transfer.children.map((child) => child.name),
    ['feFuncR', 'feFuncG', 'feFuncB'],
  );
  assert.equal(transfer.children[0].attributes.tableValues, '1 0');
  assert.equal(transfer.children[1].attributes.tableValues, `${64 / 255} ${128 / 255}`);

  // Half monochrome: rows are lerp(org, luminance, 0.5) with the native weights.
  siglusToneCurveFilterUrl(state, 3);
  const half = state.colorFilterSvg.firstChild.children[1];
  assert.deepEqual(
    half.children[0].attributes.values.split(' ').slice(0, 5).map(Number),
    [0.64945, 0.2943, 0.05725, 0, 0],
  );

  // Out-of-range monochrome factors clamp to [0, 1] instead of extrapolating.
  siglusToneCurveFilterUrl(state, 4);
  const clamped = state.colorFilterSvg.firstChild.children[2];
  assert.deepEqual(
    clamped.children[0].attributes.values.split(' ').slice(0, 5).map(Number),
    [0.2989, 0.5886, 0.1145, 0, 0],
  );
  siglusToneCurveFilterUrl(state, 5);
  const none = state.colorFilterSvg.firstChild.children[3];
  assert.equal(none.children.length, 1, 'zero monochrome emits only the transfer');
  assert.equal(none.children[0].name, 'feComponentTransfer');
});

test('plain-object receivers with own colorFilterUrl stubs keep working (.call)', (t) => {
  installDom(t);
  const filter = new FakeSvg('filter');
  const display = {
    toneCurves: new Map([
      [
        2,
        {
          monochrome: 1,
          channels: [Uint8Array.of(255, 0), Uint8Array.of(64, 128), Uint8Array.of(0, 255)],
        },
      ],
    ]),
    colorFilterUrl(key, setup) {
      setup(filter);
      return `url(#${key})`;
    },
    appendColorMatrix: SiglusDisplay.prototype.appendColorMatrix,
  };
  assert.equal(SiglusDisplay.prototype.toneCurveFilterUrl.call(display, 2), 'url(#tone:2)');
  assert.equal(SiglusDisplay.prototype.toneCurveFilterUrl.call(display, 3), undefined);
  const [matrix, transfer] = filter.children;
  assert.equal(matrix.name, 'feColorMatrix');
  assert.deepEqual(
    matrix.attributes.values.split(' ').slice(0, 5).map(Number),
    [0.2989, 0.5886, 0.1145, 0, 0],
  );
  assert.equal(transfer.children[0].attributes.tableValues, '1 0');
});

test('own colorFilterUrl equal to the prototype wrapper does not recurse', (t) => {
  installDom(t);
  const state = maskState();
  state.colorFilterUrl = SiglusDisplay.prototype.colorFilterUrl;
  const url = siglusColorFilterUrl(state, 'k', (filter) =>
    siglusAppendColorMatrix(filter, '1 0 0 0 0'),
  );
  assert.equal(url, 'url(#siglus-cm-0)');
  assert.equal(state.colorFilterCache.get('k'), url);
});

test('computeColorMatrix clamps adds to [0,255] like every native color setter (0x558b00..0x558d09)', () => {
  const parse = (s) => s.trim().split(/\s+/).map(Number);
  const clamped = parse(computeColorMatrix({addR: 300, addG: -20, addB: 128}));
  assert.equal(clamped[4], 1);
  assert.equal(clamped[9], 0);
  assert.equal(clamped[14], 0.502);
  assert.equal(computeColorMatrix({addR: -10}), undefined);
  assert.equal(computeColorMatrix({addR: 0, addG: 0, addB: 0}), undefined);
});

test('computeColorMatrix matches the native HLSL stage composition (0xa83fa0/0xa840c0)', () => {
  const parse = (s) => s.trim().split(/\s+/).map(Number);
  const apply = (m, [r, g, b]) => [
    m[0] * r + m[1] * g + m[2] * b + m[4],
    m[5] * r + m[6] * g + m[7] * b + m[9],
    m[10] * r + m[11] * g + m[12] * b + m[14],
  ];
  // Independent re-evaluation of the two HLSL stages for one fixed input.
  const lum = [0.2989, 0.5886, 0.1145];
  const native = (cp, [r, g, b]) => {
    const org = [r, g, b];
    const rev = org.map((v) => 1 - v);
    const stageA = org.map((v, ch) => {
      const reversed = v + (rev[ch] - v) * ((cp.reverse ?? 0) / 255);
      const monoY = org[0] * lum[0] + org[1] * lum[1] + org[2] * lum[2];
      return (
        reversed +
        (monoY - reversed) * ((cp.mono ?? 0) / 255) +
        (cp.bright ?? 0) / 255 -
        (cp.dark ?? 0) / 255
      );
    });
    const tint = [cp.colorR ?? 0, cp.colorG ?? 0, cp.colorB ?? 0].map((v) => v / 255);
    const adds = [cp.addR ?? 0, cp.addG ?? 0, cp.addB ?? 0].map((v) => v / 255);
    return stageA.map((v, ch) => v + (tint[ch] - v) * ((cp.colorRate ?? 0) / 255) + adds[ch]);
  };
  for (const cp of [
    {mono: 255, reverse: 255},
    {bright: 128, dark: 64, mono: 100, reverse: 40},
    {colorRate: 128, colorR: 255, colorG: 128, colorB: 0, addR: 10, addG: 20, addB: 30, dark: 10},
  ]) {
    const matrix = parse(computeColorMatrix(cp));
    const expected = native(cp, [0.2, 0.5, 0.9]);
    apply(matrix, [0.2, 0.5, 0.9]).forEach((value, ch) => {
      assert.ok(
        Math.abs(value - expected[ch]) < 1e-3,
        `${JSON.stringify(cp)} ch${ch}: ${value} vs ${expected[ch]}`,
      );
    });
  }
});

test('a delayed zero-duration mask move holds its start offset until the deadline', () => {
  const element = fakeElement();
  const started = performance.now();
  const xEvent = {
    mode: 0,
    from: 5,
    target: 60,
    duration: 0,
    delay: 500,
    easing: 0,
    started,
    endAt: started + 500,
  };
  siglusApplyObjectMask(maskState(), element, {url: 'mask', x: 60, y: 3, xEvent}, 0, 0);
  assert.deepEqual(element.animations[0]?.keyframes.maskPosition, ['5px 3px', '60px 3px']);
  assert.equal(element.animations[0].options.duration, 0);
  assert.equal(element.animations[0].options.delay, 500);
});
