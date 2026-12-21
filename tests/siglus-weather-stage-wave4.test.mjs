import assert from 'node:assert/strict';
import test from 'node:test';
import {SiglusOmvPlayback} from '../dist/video/siglus-omv-playback.js';
import {siglusSetObjectWeatherParams} from '../dist/engines/siglus/object-media-commands.js';
import {siglusFreeObjectResource} from '../dist/engines/siglus/object-create-commands.js';
import {siglusSetWebGlScenePaused} from '../dist/engines/siglus/display-webgl.js';
import {
  siglusClearStageEffects,
  siglusDisposeObjectLayers,
  siglusGanAnimation,
  siglusObjectGanLayer,
  siglusReplaceLayer,
  siglusStageGan,
  siglusStageMovieEffect,
  siglusWeatherLayer,
} from '../dist/engines/siglus/display-stage.js';
import {
  siglusAppendObjects,
  siglusDrawObjects,
  siglusShow,
  siglusShowSystemObjects,
} from '../dist/engines/siglus/display-compositor.js';
import {renderWeather, weatherParticle, weatherRealTime} from '../dist/engines/siglus/weather.js';

/**
 * Wave 4 Lane 3: native weather particle semantics (anemoi 1.1.141.3
 * 0x605930 spawn, 0x605e10 tick, 0x605f80 draw), plus stage/GAN/movie
 * DOM compositing/lifecycle hardening.
 *
 * Native anchors:
 * - Type A real-time flag: parameter 11 -> object +0x260 byte, `cmp dword
 *   [ebp-0x2b4],0` at 0x55bf2a and shared `setne al` at 0x55bfc5.
 *   Type B real-time flag: parameter 17 -> `cmp [ebp-0x26c],0` at
 *   0x55c1ae. Tick 0x605e10 chooses [ebp+8] (game delta) or [ebp+0xc]
 *   (real delta) at 0x605e7d..0x605e84 by the particle's +0x54 byte.
 * - Type B radial draw 0x606d56..0x606df9 calls cos (0x9cc150) at
 *   0x606d9e and sin (0x9cd3d0) at 0x606dad: x = centerX + trunc(cos*r -
 *   sin*sx), y = centerY + trunc(sin*r + cos*sx), then adds p[11]/p[12]
 *   (+0x23c/+0x240 at 0x606de6/0x606df3).
 * - Type B growth: progress = trunc(motionClock*1000/total) at
 *   0x606dfc..0x606e39; zoom = from + trunc((to-from)*progress/1000) at
 *   0x606dc2..0x606e57; nonpositive speed reverses the growth clock at
 *   0x606c29..0x606c3f.
 * - Type A fade phases: 1000 ms fade-in (0x606128), hold, 1000 ms
 *   fade-out (0x6060cf); tick carries excess time across phase
 *   boundaries (0x605ef3..0x605f76).
 * - Cut selector 0x605ff4..0x60608f: mode 0 fixed lo, mode 1 range over
 *   pat_time with unsigned div and zero/negative period -> 0, mode 2
 *   random range.
 * - Object GAN tick 0x69243c: nonpositive total still selects frame 0
 *   (`cmp [esi+0xc],0` / signed `jle` at 0x692440); non-loop holds the
 *   final frame at the total clock (0x692460..0x692496).
 * - Object-free leaf 0x5f5460 releases movie/frame resources; DOM page
 *   replacement must likewise stop weather RAFs and object-GAN WAAPI
 *   fills.
 */

// --- Fake DOM / RAF / clock -------------------------------------------------

class FakeAnimation {
  constructor(element, keyframes, options) {
    this.element = element;
    this.keyframes = keyframes;
    this.options = options;
    this.currentTime = 0;
    this.startTime = null;
    this.playState = 'running';
    this.cancelled = false;
    this.effect = {getTiming: () => ({duration: options?.duration ?? 0})};
    this._settled = Promise.withResolvers();
    this.finished = this._settled.promise;
    this.finished.catch(() => {});
  }
  cancel() {
    if (this.cancelled) return;
    this.cancelled = true;
    this.playState = 'idle';
    this._settled.reject(new DOMException('Aborted', 'AbortError'));
  }
  finish() {
    if (this.playState === 'finished') return;
    this.playState = 'finished';
    this._settled.resolve();
  }
  pause() {
    if (this.playState === 'running') this.playState = 'paused';
  }
  play() {
    if (this.playState === 'paused') this.playState = 'running';
  }
}

class FakeEl {
  constructor(tag = 'div') {
    this.tagName = String(tag).toUpperCase();
    this.style = {
      cssText: '',
      setProperty: (key, value) => {
        this.style[key] = String(value);
      },
      removeProperty: (key) => {
        delete this.style[key];
      },
      getPropertyValue: (key) => this.style[key] ?? '',
    };
    this.dataset = {};
    this._attrs = {};
    this.children = [];
    this.parent = null;
    this._root = false;
    this.ownerDocument = null;
    this.animations = [];
    this.hidden = false;
    this.disabled = false;
    this.inert = false;
    this.width = 0;
    this.height = 0;
    this._listeners = new Map();
    this._context = {
      fillStyle: '',
      globalCompositeOperation: 'source-over',
      fillRect() {},
      clearRect() {},
      drawImage() {},
      putImageData() {},
      save() {},
      restore() {},
      setTransform() {},
      transform() {},
      beginPath() {},
      clip() {},
    };
  }
  get parentElement() {
    return this.parent;
  }
  get childElementCount() {
    return this.children.length;
  }
  get firstElementChild() {
    return this.children[0] ?? null;
  }
  get firstChild() {
    return this.children[0] ?? null;
  }
  get isConnected() {
    for (let node = this; node; node = node.parent) if (node._root) return true;
    return false;
  }
  setAttribute(key, value) {
    this._attrs[key] = String(value);
    if (key.startsWith('data-')) {
      const camel = key.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this.dataset[camel] = String(value);
    }
    if (key === 'id') this.id = String(value);
  }
  getAttribute(key) {
    if (key in this._attrs) return this._attrs[key];
    if (key.startsWith('data-')) {
      const camel = key.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      return this.dataset[camel] ?? null;
    }
    return null;
  }
  hasAttribute(key) {
    return this.getAttribute(key) !== null;
  }
  addEventListener(type, handler) {
    const list = this._listeners.get(type) ?? [];
    list.push(handler);
    this._listeners.set(type, list);
  }
  removeEventListener(type, handler) {
    const list = this._listeners.get(type);
    if (!list) return;
    const index = list.indexOf(handler);
    if (index >= 0) list.splice(index, 1);
  }
  append(...nodes) {
    for (const node of nodes) {
      if (!node) continue;
      node.remove?.();
      node.parent = this;
      node.ownerDocument = this.ownerDocument;
      this.children.push(node);
    }
  }
  appendChild(node) {
    this.append(node);
    return node;
  }
  prepend(...nodes) {
    for (const node of [...nodes].reverse()) {
      node.remove?.();
      node.parent = this;
      this.children.unshift(node);
    }
  }
  insertBefore(node, reference) {
    node.remove?.();
    node.parent = this;
    const index = reference ? this.children.indexOf(reference) : -1;
    if (index < 0) this.children.push(node);
    else this.children.splice(index, 0, node);
    return node;
  }
  after(...nodes) {
    if (!this.parent) return;
    const parent = this.parent;
    const index = parent.children.indexOf(this);
    for (const node of nodes) {
      node.remove?.();
      node.parent = parent;
      parent.children.splice(++index, 0, node);
    }
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parent = null;
    this.children.length = 0;
    this.append(...nodes);
  }
  remove() {
    if (!this.parent) return;
    const index = this.parent.children.indexOf(this);
    if (index >= 0) this.parent.children.splice(index, 1);
    this.parent = null;
  }
  replaceWith(node) {
    if (!this.parent) return;
    const parent = this.parent;
    const index = parent.children.indexOf(this);
    node.remove?.();
    node.parent = parent;
    parent.children[index] = node;
    this.parent = null;
  }
  contains(node) {
    for (let at = node; at; at = at.parent) if (at === this) return true;
    return false;
  }
  closest() {
    return null;
  }
  focus() {}
  setPointerCapture() {}
  getAnimations({subtree = false} = {}) {
    const out = [...this.animations];
    if (subtree) for (const child of this.children) out.push(...child.getAnimations({subtree}));
    return out;
  }
  _matches(selector) {
    const part = selector.trim();
    if (!part) return false;
    const attr = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(part);
    if (attr) {
      const [, raw, value] = attr;
      const name = raw.startsWith('data-')
        ? raw.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())
        : raw;
      if (raw.startsWith('data-')) {
        return (
          name in this.dataset && (value === undefined || String(this.dataset[name]) === value)
        );
      }
      const actual = this.getAttribute(raw);
      return actual !== null && (value === undefined || actual === value);
    }
    return this.tagName === part.toUpperCase();
  }
  querySelectorAll(selector) {
    const trimmed = selector.trim();
    const direct = trimmed.startsWith(':scope >');
    const simple = direct ? trimmed.slice(':scope >'.length).trim() : trimmed;
    if (simple === 'canvas') {
      const out = [];
      const walk = (el) => {
        for (const child of el.children) {
          if (child.tagName === 'CANVAS') out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }
    const out = [];
    if (direct) {
      for (const child of this.children) if (child._matches(simple)) out.push(child);
      return out;
    }
    const walk = (el) => {
      for (const child of el.children) {
        if (child._matches(simple)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  getContext() {
    return this._context;
  }
  animate(keyframes, options) {
    const animation = new FakeAnimation(this, keyframes, options);
    this.animations.push(animation);
    return animation;
  }
  toDataURL() {
    return 'data:fake';
  }
  cloneNode(deep) {
    const copy = new FakeEl(this.tagName.toLowerCase());
    copy.dataset = {...this.dataset};
    Object.assign(copy.style, {...this.style});
    copy.width = this.width;
    copy.height = this.height;
    if (deep) for (const child of this.children) copy.append(child.cloneNode(true));
    return copy;
  }
}
class FakeButton extends FakeEl {}

class FakeSignal {
  constructor() {
    this.aborted = false;
    this.reason = undefined;
    this.listeners = new Set();
  }
  addEventListener(type, fn, options) {
    if (type !== 'abort' || this.aborted) return;
    const entry = {fn, once: Boolean(options?.once)};
    this.listeners.add(entry);
    fn._entry = entry;
  }
  removeEventListener(type, fn) {
    if (type !== 'abort') return;
    for (const entry of [...this.listeners]) if (entry.fn === fn) this.listeners.delete(entry);
  }
  abort() {
    if (this.aborted) return;
    this.aborted = true;
    this.reason = new DOMException('Aborted', 'AbortError');
    for (const entry of [...this.listeners]) {
      if (entry.once) this.listeners.delete(entry);
      entry.fn();
    }
  }
  throwIfAborted() {
    if (this.aborted) throw this.reason ?? new DOMException('Aborted', 'AbortError');
  }
  listenerCount() {
    return this.listeners.size;
  }
}

function installFakes(t) {
  const fakes = {
    now: 0,
    rafQueue: new Map(),
    nextRafId: 1,
    cancelled: [],
  };
  const doc = {
    activeElement: null,
    hasFocus: () => true,
    timeline: {currentTime: 1000},
    createElement(tag) {
      const el = tag === 'button' ? new FakeButton(tag) : new FakeEl(tag);
      el.ownerDocument = doc;
      return el;
    },
    createElementNS(_ns, tag) {
      const el = new FakeEl(tag);
      el.ownerDocument = doc;
      return el;
    },
    createDocumentFragment() {
      const fragment = new FakeEl('#fragment');
      fragment.isFragment = true;
      return fragment;
    },
  };
  const previous = new Map();
  const set = (name, value) => {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
  };
  set('document', doc);
  set('HTMLElement', FakeEl);
  set('HTMLCanvasElement', FakeEl);
  set('HTMLButtonElement', FakeButton);
  set('CSS', {registerProperty() {}});
  set('performance', {now: () => fakes.now});
  set('getComputedStyle', (el) => ({
    transform: '',
    visibility: 'visible',
    ...el?.style,
  }));
  set('requestAnimationFrame', (callback) => {
    const id = fakes.nextRafId++;
    fakes.rafQueue.set(id, callback);
    return id;
  });
  set('cancelAnimationFrame', (id) => {
    fakes.cancelled.push(id);
    fakes.rafQueue.delete(id);
  });
  fakes.doc = doc;
  fakes.pump = (frames = 1) => {
    for (let frame = 0; frame < frames; frame++) {
      const pending = [...fakes.rafQueue.values()];
      fakes.rafQueue.clear();
      for (const callback of pending) callback(fakes.now);
      if (!fakes.rafQueue.size) break;
    }
  };
  t.after(() => {
    for (const name of [...previous.keys()].reverse()) {
      const descriptor = previous.get(name);
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  return fakes;
}

function makeFrame(name = 'sprite', pattern = 0, overrides = {}) {
  return {
    name,
    pattern,
    width: 20,
    height: 20,
    x: 0,
    y: 0,
    centerX: 0,
    centerY: 0,
    image: {},
    ...overrides,
  };
}

function makeState(overrides = {}) {
  const el = (tag = 'div') => document.createElement(tag);
  const state = {
    width: 800,
    height: 600,
    files: new Map(),
    signal: new FakeSignal(),
    config: new Map(),
    spaceHideIds: new Set(),
    messageDisplayed: true,
    fontNames: new Map(),
    loadedFonts: [],
    stage: el('div'),
    sceneLayers: el('div'),
    stageContent: el('div'),
    layers: el('div'),
    cast: el('div'),
    effect: el('div'),
    effectTint: el('div'),
    systemLayer: el('div'),
    systemFrontLayer: el('div'),
    root: {dataset: {}},
    stageGeneration: 0,
    activeEffects: new Map(),
    pendingEffects: new Map(),
    objectButtonViews: new WeakMap(),
    objectGraphicCalls: [],
    preserveStageFocus(fn) {
      fn();
    },
    refreshRangedEffects() {},
    syncHoverAfterDomUpdate() {},
    trackHoveredButton() {},
    tableColor: () => undefined,
    fontFamily: () => 'sans-serif',
    finishCastTransition: async () => {},
    clearStageEffects() {
      siglusClearStageEffects(state);
    },
    placeStageRectangles() {},
    objectGraphic: async (name, pattern) => {
      state.objectGraphicCalls.push([name, pattern]);
      return makeFrame(name, pattern);
    },
    graphicCutCount: async () => 8,
    node(graphic) {
      const canvas = el('canvas');
      canvas.width = graphic.width;
      canvas.height = graphic.height;
      canvas._graphic = graphic;
      return canvas;
    },
    ...overrides,
  };
  state.stage._root = true;
  state.sceneLayers._root = true;
  state.stage.append(state.sceneLayers);
  state.sceneLayers.append(state.stageContent);
  state.stageContent.append(state.layers, state.cast, state.effect);
  return state;
}

function source(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return {size: data.length, read: async () => data};
}

function ganBytes(...words) {
  const bytes = new Uint8Array(words.length * 4);
  const view = new DataView(bytes.buffer);
  words.forEach((word, index) => view.setInt32(index * 4, word, true));
  return bytes;
}

// One sequence, one 100 ms frame at pattern 7, alpha 255.
const timedGan = ganBytes(
  10000,
  10000,
  20000,
  1,
  30000,
  1,
  30100,
  7,
  30101,
  0,
  30102,
  0,
  30103,
  100,
  30104,
  255,
  999999,
);
// Two frames: pattern 7 (100 ms, alpha 255), pattern 8 (100 ms, alpha 128).
const twoFrameGan = ganBytes(
  10000,
  10000,
  20000,
  1,
  30000,
  2,
  30100,
  7,
  30103,
  100,
  30104,
  255,
  999999,
  30100,
  8,
  30103,
  100,
  30104,
  128,
  999999,
);
const zeroGan = ganBytes(
  10000,
  10000,
  20000,
  1,
  30000,
  1,
  30100,
  5,
  30101,
  10,
  30102,
  20,
  30103,
  0,
  30104,
  200,
  999999,
);

// --- Native weather math reference ------------------------------------------

function particleRandom(seed) {
  let state = seed | 0;
  return () => {
    state = (Math.imul(state, 214013) + 2531011) | 0;
    return (state >>> 16) & 32767;
  };
}

/** Independent native spawn-parameter reference for the radial (Type B) case. */
function radialSpawnReference(weather, width, height, seed) {
  const p = weather.params;
  const rnd = particleRandom(seed);
  const cx = p[11] ?? 0;
  const cy = p[12] ?? 0;
  const distance = Math.max(
    1,
    Math.trunc(Math.hypot(Math.max(cx, width - cx), Math.max(cy, height - cy))),
  );
  const speed = Math.abs(p[5] ?? 1000);
  const travel = Math.trunc(Math.imul(speed, distance) / 1000);
  const vary = (value, spread = 10) =>
    Math.trunc(Math.imul(value, 100 - spread + (rnd() % (spread * 2))) / 100);
  const radius = Math.trunc(((p[13] ?? 100) * (rnd() % distance)) / 100);
  const angle = Math.trunc((rnd() / 32767) * 3600);
  const dx = vary(speed, 20);
  const dy = vary(speed, 20);
  vary(p[7] ?? 0);
  vary(p[9] ?? 0);
  const amplitudeX = vary(p[8] ?? 0);
  const amplitudeY = vary(p[10] ?? 0);
  const phase = rnd();
  const twist = vary(p[16] ?? 0);
  const hold = travel - 1000;
  const start = rnd() % (travel + 1000);
  return {
    distance,
    travel,
    radius,
    angle,
    dx,
    dy,
    amplitudeX,
    amplitudeY,
    phase,
    twist,
    hold,
    start,
  };
}

/** Independent native spawn-parameter reference for the Cartesian (Type A) case. */
function cartesianSpawnReference(weather, width, height, seed) {
  const p = weather.params;
  const rnd = particleRandom(seed);
  const vary = (value, spread = 10) =>
    Math.trunc(Math.imul(value, 100 - spread + (rnd() % (spread * 2))) / 100);
  const x = rnd() % width;
  const y = rnd() % height;
  const dx = vary(p[5] ?? 0);
  const dy = vary(p[6] ?? 0);
  rnd();
  vary(p[7] ?? 0);
  vary(p[9] ?? 0);
  vary(p[8] ?? 0);
  vary(p[10] ?? 0);
  const phase = rnd();
  const hold = Math.max(-1000, vary(p[14] ?? 45000, 20));
  const start = rnd() % 3000;
  return {x, y, dx, dy, phase, hold, start};
}

function radialWeather(params) {
  return {mode: 2, params, started: 0};
}

// --- Weather tests ----------------------------------------------------------

test('weather Type B radial draw uses native cos/sin orientation and center origin (0x606d56..0x606df9)', () => {
  const params = {
    0: 1,
    1: 0,
    2: 2,
    5: 6000,
    8: 0,
    10: 0,
    11: 260,
    12: 140,
    13: 60,
    14: 350,
    15: 650,
    16: 0,
  };
  const weather = radialWeather(params);
  const width = 800;
  const height = 600;
  for (const seed of [7, 41, 9001]) {
    const expected = radialSpawnReference(weather, width, height, seed);
    const sample = weatherParticle(weather, width, height, seed);
    const atZero = sample(0);
    const sx = 0;
    const sy = 0;
    const radius = expected.radius + sx + sy;
    const theta = (expected.angle / 10) * Math.fround(Math.PI / 180);
    const x = params[11] + Math.trunc(Math.cos(theta) * radius - Math.sin(theta) * sx);
    const y = params[12] + Math.trunc(Math.cos(theta) * sx + Math.sin(theta) * radius);
    assert.deepEqual([atZero.x, atZero.y], [x, y], `seed ${seed} radial orientation`);
    assert.deepEqual(sample(0), weatherParticle(weather, width, height, seed)(0), 'deterministic');
  }
});

test('weather Type A/B spawn bounds, drift wrap, alpha ramps, zoom scaling and cycle wrap are deterministic', () => {
  // Type A: hold 1000 ms, one 1000 divisor drift so x advances with local t.
  const snow = {
    mode: 1,
    params: {0: 1, 1: 0, 2: 0, 5: 1000, 6: 0, 8: 0, 10: 0, 12: 750, 13: 500, 14: 1000},
    started: 0,
  };
  const sample = weatherParticle(snow, 800, 600, 42);
  assert.deepEqual(sample(0), weatherParticle(snow, 800, 600, 42)(0), 'redraw deterministic');
  let firstVisible = 0;
  while (firstVisible < 6000 && sample(firstVisible).opacity === 0) firstVisible++;
  assert.ok(firstVisible < 4000, 'fade-in begins inside the randomized initial delay');
  const snowRef = cartesianSpawnReference(snow, 800, 600, 42);
  const start = snowRef.start;
  const hold = snowRef.hold;
  assert.equal(firstVisible, start + 4, 'first visible alpha trunc(4*255/1000)=1');
  assert.equal(sample(start).opacity, 0, 't=0 boundary hidden');
  assert.equal(sample(start + 500).opacity, 127 / 255, '500 ms fade-in trunc(127.5)=127');
  assert.equal(sample(start + 1000).opacity, 1, '1000 ms fully visible');
  assert.equal(sample(start + hold + 1000).opacity, 1, 'steady at hold boundary');
  assert.equal(
    sample(start + hold + 1250).opacity,
    (255 - 63) / 255,
    'fade-out half-way trunc(63.75)=63',
  );
  assert.equal(sample(start + hold + 2000).opacity, 0, 'fade-out completes before cycle wrap');
  assert.equal(sample(start + hold + 2001).opacity, 0, 'new cycle starts at zero alpha');
  assert.deepEqual([sample(start + 10).scaleX, sample(start + 10).scaleY], [0.75, 0.5]);
  assert.ok(sample(start + 500).x >= 0 && sample(start + 500).x <= 800, 'x wraps inside stage');
  assert.ok(sample(start + 500).y >= 0 && sample(start + 500).y <= 600, 'y wraps inside stage');
  // Negative signed divisor wraps without leaving the stage (native 0x6062dd).
  const negative = {
    mode: 1,
    params: {0: 1, 1: 0, 2: 0, 5: -1000, 6: 0, 8: 0, 10: 0, 14: 45000},
    started: 0,
  };
  for (const elapsed of [500, 5000, 30000]) {
    const point = weatherParticle(negative, 800, 600, 7)(elapsed);
    assert.ok(point.x > 0 && point.x <= 800, `negative drift x in bounds at ${elapsed}`);
    assert.ok(point.y >= 0 && point.y <= 600, `y in bounds at ${elapsed}`);
  }

  // Type B: alpha phase boundaries and zoom growth interpolation.
  const rainParams = {
    0: 1,
    1: 0,
    2: 3,
    5: 6000,
    8: 0,
    10: 0,
    11: 400,
    12: 300,
    13: 50,
    14: 350,
    15: 650,
    16: 0,
  };
  const rain = radialWeather(rainParams);
  const ref = radialSpawnReference(rain, 800, 600, 123);
  const rainSample = weatherParticle(rain, 800, 600, 123);
  const duration = ref.travel + 1000;
  assert.equal(rainSample(0).scaleX, 0.35, 'progress 0 selects zoom min');
  assert.equal(rainSample(0).opacity, 0, 'initial delay hidden');
  assert.equal(rainSample(ref.start + 500).opacity, 127 / 255);
  assert.equal(rainSample(ref.start + 1000).opacity, 1);
  const progress = (t) => Math.trunc((t * 1000) / duration);
  for (const t of [0, 1, Math.trunc(duration / 2), duration - 1, duration]) {
    const at = ref.start + t;
    const expected = (350 + Math.trunc(Math.imul(300, progress(t)) / 1000)) / 1000;
    assert.equal(rainSample(at).scaleX, expected, `zoom at cycle t=${t}`);
    assert.equal(rainSample(at).scaleY, expected, 'uniform radial zoom');
  }
  assert.equal(rainSample(ref.start + duration).scaleX, 0.65, 'cycle end holds zoom max');
  assert.equal(rainSample(ref.start + ref.travel).opacity, 1, 'steady through hold end');
  assert.equal(
    rainSample(ref.start + ref.travel + 500).opacity,
    (255 - 127) / 255,
    'radial fade-out boundary',
  );
  assert.equal(rainSample(ref.start + duration).opacity, 0, 'radial fade-out completes');

  // Descending zoom ranges are not clamped; zero speed reverses growth clock
  // per native 0x606c29..0x606c3f.
  const descending = radialWeather({...rainParams, 5: 0, 14: 650, 15: 350, 13: 0});
  const descendingRef = radialSpawnReference(descending, 800, 600, 5);
  const descendingSample = weatherParticle(descending, 800, 600, 5);
  assert.equal(descendingSample(0).scaleX, 0.35, 'zero-speed reversed clock starts at zoom to');
  const reverseAt = descendingSample(descendingRef.start + 500);
  assert.ok(reverseAt.scaleX >= 0.35 && reverseAt.scaleX <= 0.65, 'reversed zoom stays in range');
});

test('weather pattern modes and cut-range loading match native selector (0x605ff4..0x60608f)', async (t) => {
  installFakes(t);
  const cutWeather = (patMode, extra = {}) => ({
    mode: 1,
    params: {
      0: 2,
      1: patMode,
      2: 3,
      3: 5,
      4: 100,
      5: 0,
      6: 0,
      8: 0,
      10: 0,
      14: 45000,
      ...extra,
    },
    started: 0,
  });
  // mode 0 selects the first cut verbatim (0x605ff4..0x60600c).
  assert.equal(weatherParticle(cutWeather(0, {2: 4, 3: 9}), 800, 600, 3)(100).cut, 4);
  // mode 1 cycles lo..hi inclusively over pat_time.
  const cycle = cutWeather(1);
  const cycleStart = cartesianSpawnReference(cycle, 800, 600, 3).start;
  assert.deepEqual(
    [0, 1, 33, 34, 66, 67, 99, 100, 133].map(
      (t) => weatherParticle(cycle, 800, 600, 3)(cycleStart + t).cut,
    ),
    [3, 3, 3, 4, 4, 5, 5, 3, 3],
  );
  // period <= 0 yields cut 0, not the range low.
  assert.equal(weatherParticle(cutWeather(1, {4: 0}), 800, 600, 3)(100).cut, 0);
  // mode 2 samples the inclusive range deterministically per time/seed.
  const randomRange = cutWeather(2);
  const sampleRandom = weatherParticle(randomRange, 800, 600, 9);
  for (const time of [0, 10, 123, 999]) {
    const cut = sampleRandom(time).cut;
    assert.ok(cut >= 3 && cut <= 5, `random cut ${cut} in range`);
    assert.equal(sampleRandom(time).cut, cut, 'deterministic random cut');
  }
  // renderWeather decodes only the cuts the selector can reach (reversed range).
  const requested = [];
  const host = {
    width: 200,
    height: 120,
    objectGraphic: async (name, cut) => {
      requested.push(cut);
      return makeFrame(name, cut, {width: 8, height: 8});
    },
    graphicCutCount: async () => 10,
  };
  const layer = await renderWeather(host, 'snow', {
    mode: 1,
    params: {0: 2, 1: 1, 2: 5, 3: 3, 4: 100},
    started: 0,
  });
  assert.ok(layer);
  assert.deepEqual(requested, [3, 4, 5], 'reversed range min..max decoded in order');
  // Fixed mode 0 decodes only its selected cut.
  requested.length = 0;
  await renderWeather(host, 'snow', {mode: 1, params: {0: 1, 1: 0, 2: 4}, started: 0});
  assert.deepEqual(requested, [4]);
  // Invalid mode / zero count / aborted signal mount nothing.
  assert.equal(await renderWeather(host, 'snow', {mode: 0, params: {0: 1}, started: 0}), undefined);
  assert.equal(await renderWeather(host, 'snow', {mode: 3, params: {0: 1}, started: 0}), undefined);
  assert.equal(await renderWeather(host, 'snow', {mode: 1, params: {0: 0}, started: 0}), undefined);
  const controller = new AbortController();
  controller.abort();
  assert.equal(
    await renderWeather(
      host,
      'snow',
      {mode: 1, params: {0: 1, 1: 0, 2: 0}, started: 0},
      controller.signal,
    ),
    undefined,
  );
});

test('weather weatherRealTime maps native Type A id11 / Type B id17 flags', () => {
  assert.equal(weatherRealTime({mode: 1, params: {11: 0}}), false);
  assert.equal(weatherRealTime({mode: 1, params: {11: 7}}), true);
  assert.equal(weatherRealTime({mode: 2, params: {11: 7, 17: 0}}), false);
  assert.equal(weatherRealTime({mode: 2, params: {17: -1}}), true);
  assert.equal(weatherRealTime({mode: 0, params: {11: 1, 17: 1}}), false);
});

test('DOM weather freezes on game-time pause, advances real-time emitters, and tears down RAF/listeners/canvases', async (t) => {
  const fakes = installFakes(t);
  fakes.now = 0;
  const signal = new FakeSignal();
  const state = makeState({
    width: 50000,
    height: 600,
    signal,
    objectGraphic: async (name, cut) =>
      makeFrame(name, cut, {width: 8, height: 8, centerX: 0, centerY: 0}),
    graphicCutCount: async () => 2,
  });
  const root = document.createElement('div');
  root._root = true;
  const gameWeather = {
    name: 'snow',
    weather: {
      mode: 1,
      // Type A id 11 = 0: game clock; p5=1000 means x drift equals elapsed ms.
      params: {0: 1, 1: 0, 2: 0, 5: 1000, 6: 0, 8: 0, 10: 0, 14: 45000},
      started: 0,
    },
  };
  const realWeather = {
    name: 'snow',
    weather: {
      mode: 1,
      params: {0: 1, 1: 0, 2: 0, 5: 1000, 6: 0, 8: 0, 10: 0, 11: 1, 14: 45000},
      started: 0,
    },
  };
  const parseX = (layer) =>
    Number(/translate\(([^,]+)px/.exec(layer.children[0].style.transform)[1]);
  const seedOf = (weather) => {
    let seed = weather.mode;
    for (const value of Object.values(weather.params)) seed = Math.imul(seed ^ value, 16777619);
    return seed ^ Math.imul(1, 0x9e3779b1);
  };
  const expectedX = (object, elapsed) =>
    weatherParticle(
      {mode: object.weather.mode, params: object.weather.params, started: 0},
      50000,
      600,
      seedOf(object.weather),
    )(elapsed).x;
  const gameLayer = await siglusWeatherLayer(state, gameWeather);
  const realLayer = await siglusWeatherLayer(state, realWeather);
  assert.ok(gameLayer && realLayer);
  root.append(gameLayer, realLayer);
  assert.equal(signal.listenerCount(), 2, 'each layer registers one abort listener');
  fakes.now = 100;
  fakes.pump(1);
  assert.equal(parseX(gameLayer), expectedX(gameWeather, 100));
  assert.equal(parseX(realLayer), expectedX(realWeather, 100));
  // Pause at raw t=100 using the shared display pause clock state.
  siglusSetWebGlScenePaused(state, true);
  fakes.now = 500;
  fakes.pump(1);
  assert.equal(
    parseX(gameLayer),
    expectedX(gameWeather, 100),
    'game-time weather frozen while paused',
  );
  assert.equal(
    parseX(realLayer),
    expectedX(realWeather, 500),
    'real-time weather advances while paused',
  );
  // Resume: paused span (400 ms) is excluded from game time; real time continues.
  siglusSetWebGlScenePaused(state, false);
  fakes.now = 700;
  fakes.pump(1);
  assert.equal(
    parseX(gameLayer),
    expectedX(gameWeather, 300),
    'game-time weather excludes paused span',
  );
  assert.equal(
    parseX(realLayer),
    expectedX(realWeather, 700),
    'real-time weather uses raw wall clock',
  );

  // Aborting cancels the shared master RAF immediately, drops canvases and listener.
  const beforeCancel = fakes.cancelled.length;
  signal.abort();
  assert.ok(fakes.cancelled.length >= beforeCancel + 1, 'pending weather RAF cancelled on abort');
  assert.equal(state.frameLoop?.activeCount ?? 0, 0, 'all weather subscribers unsubscribed on abort');
  assert.equal(fakes.rafQueue.size, 0, 'no RAF left queued after abort');
  assert.equal(gameLayer.children.length, 0, 'particle canvases released on abort');
  assert.equal(realLayer.children.length, 0, 'particle canvases released on abort');
  assert.equal(signal.listenerCount(), 0, 'weather abort listeners removed');

  // Detaching a live layer releases its canvases and stops its loop on the next tick.
  const detachSignal = new FakeSignal();
  const detachState = makeState({signal: detachSignal});
  const detachLayer = await siglusWeatherLayer(detachState, gameWeather);
  const detachRoot = document.createElement('div');
  detachRoot._root = true;
  detachRoot.append(detachLayer);
  fakes.pump(2);
  detachLayer.remove();
  fakes.pump(1);
  assert.equal(fakes.rafQueue.size, 0, 'detached weather loop stops scheduling');
  assert.equal(detachLayer.children.length, 0, 'detached weather layer drops particle canvases');
  assert.equal(detachSignal.listenerCount(), 0, 'detached weather abort listener removed');

  // Stage clear releases a mounted weather layer in state.layers.
  const clearSignal = new FakeSignal();
  const clearState = makeState({signal: clearSignal});
  const clearLayer = await siglusWeatherLayer(clearState, gameWeather);
  clearState.layers.append(clearLayer);
  assert.ok(fakes.rafQueue.size >= 1);
  siglusClearStageEffects(clearState);
  assert.equal(fakes.rafQueue.size, 0, 'clearStageEffects cancels weather RAF');
  assert.equal(clearLayer.children.length, 0);
  assert.equal(clearSignal.listenerCount(), 0);
});

test('weather seam copies wrap at both edges up to native 4-slot limit (0x6064a9..0x606b0e)', async (t) => {
  installFakes(t);
  const state = makeState({
    width: 40,
    height: 40,
    objectGraphic: async (name, cut) =>
      makeFrame(name, cut, {width: 50, height: 50, x: 0, y: 0, centerX: 0, centerY: 0}),
  });
  const layer = await siglusWeatherLayer(state, {
    name: 'snow',
    weather: {
      mode: 1,
      params: {0: 8, 1: 0, 2: 0, 5: 0, 6: 0, 8: 0, 10: 0, 14: 45000},
      started: 0,
    },
  });
  assert.ok(layer);
  for (const particle of layer.children) {
    assert.ok(particle.children.length >= 1 && particle.children.length <= 4);
    const visible = particle.children.filter((child) => child.style.display !== 'none');
    assert.ok(visible.length >= 1 && visible.length <= 4);
    for (const copy of visible) {
      const x = Number(/translate\((-?[\d.]+)px/.exec(copy.style.transform)?.[1] ?? 0);
      const y = Number(/translate\((-?[\d.]+)px/.exec(copy.style.transform)?.[1] ?? 0);
      assert.ok(Number.isFinite(x) && Number.isFinite(y));
    }
  }
});

// --- Stage GAN / movie / weather lifecycle tests ----------------------------

test('object GAN layer loop vs non-loop final-frame hold and cleanup on disposal', async (t) => {
  installFakes(t);
  const state = makeState({
    files: new Map([
      ['gan/two.gan', source(twoFrameGan)],
      ['gan/zero.gan', source(zeroGan)],
    ]),
  });
  const looped = await siglusObjectGanLayer(state, {
    name: 'two',
    x: 0,
    y: 0,
    gan: {file: 'two', sequence: 0, loop: true},
  });
  assert.ok(looped);
  assert.equal(looped.children.length, 2);
  const loopAnims = looped.children.flatMap((node) => node.animations);
  assert.equal(loopAnims.length, 2);
  assert.ok(loopAnims.every((anim) => anim.options.iterations === Infinity));
  const oneShot = await siglusObjectGanLayer(state, {
    name: 'two',
    x: 0,
    y: 0,
    gan: {file: 'two', sequence: 0, loop: false},
  });
  assert.ok(oneShot);
  const firstNode = oneShot.children[0];
  const lastNode = oneShot.children[1];
  assert.equal(firstNode.animations[0].options.iterations, 1);
  const firstKeys = firstNode.animations[0].keyframes;
  const lastKeys = lastNode.animations[0].keyframes;
  assert.equal(firstKeys.at(-1).opacity, 0, 'non-last frame fades out at sequence end');
  assert.equal(lastKeys.at(-1).offset, 1);
  assert.equal(lastKeys.at(-1).opacity, 128 / 255, 'non-loop final frame holds its alpha');
  // Zero-total GAN still mounts frame 0 statically (native 0x69243c jle).
  const zero = await siglusObjectGanLayer(state, {
    name: 'zero',
    x: 0,
    y: 0,
    gan: {file: 'zero', sequence: 0, loop: true},
  });
  assert.ok(zero);
  assert.equal(zero.children.length, 1);
  assert.equal(zero.children[0].style.opacity, String(200 / 255));
  assert.equal(zero.children[0].animations.length, 0);
  // Dispose cancels every loop animation in the abandoned subtree.
  const page = document.createElement('div');
  page.append(looped, oneShot, zero);
  siglusDisposeObjectLayers(page);
  for (const animation of loopAnims) assert.equal(animation.cancelled, true);
  assert.equal(page.children.length, 3, 'disposal only stops clocks; the caller removes the page');
});

test('stage GAN/movie abort and replacement clean partial layers, animations, and decoders', async (t) => {
  installFakes(t);
  const controller = new FakeSignal();
  let releaseGraphic;
  const state = makeState({
    signal: controller,
    files: new Map([['gan/two.gan', source(twoFrameGan)]]),
    objectGraphic: () =>
      new Promise((resolve) => {
        releaseGraphic = () => resolve(makeFrame('gan', 7));
      }),
  });
  const pending = siglusStageGan(state, {
    name: 'two',
    sequence: 0,
    loop: true,
    x: 0,
    y: 0,
    elapsed: 0,
  });
  await Promise.resolve();
  controller.abort();
  releaseGraphic?.();
  await assert.rejects(pending);
  assert.equal(state.pendingEffects.size, 0, 'aborted stage GAN leaves no pending effect');
  assert.equal(state.effect.children.length, 0, 'aborted layer removed');

  // Object-GAN graphics rejection cancels animations already created.
  const partialState = makeState({
    files: new Map([['gan/two.gan', source(twoFrameGan)]]),
    objectGraphic: async (name, cut) => {
      if (cut === 7) return makeFrame(name, 7);
      throw new Error('decode failed');
    },
  });
  await assert.rejects(
    siglusObjectGanLayer(partialState, {
      name: 'two',
      x: 0,
      y: 0,
      gan: {file: 'two', sequence: 0, loop: true},
    }),
    /decode failed/,
  );

  // Stage movie abort after open closes the decoder exactly once.
  let closes = 0;
  let releaseRestore;
  const movie = {
    width: 64,
    height: 32,
    elapsed: 0,
    restoreFrame: () =>
      new Promise((_resolve, reject) => {
        releaseRestore = () => reject(new DOMException('Aborted', 'AbortError'));
      }),
    connect() {
      assert.fail('aborted movie must not connect');
    },
    play() {},
    close() {
      closes++;
    },
  };
  const movieSignal = new FakeSignal();
  const movieState = makeState({
    signal: movieSignal,
    openMovie: async () => movie,
  });
  const moviePending = siglusStageMovieEffect(movieState, {
    slot: 10,
    name: 'clip',
    layer: 0,
    scale: [1000, 1000],
    loop: false,
    elapsed: 0,
  });
  await Promise.resolve();
  await Promise.resolve();
  movieSignal.abort();
  releaseRestore?.();
  await assert.rejects(moviePending);
  assert.equal(closes, 1, 'aborted movie effect closes decoder once');
  assert.equal(movieState.pendingEffects.size, 0);
  assert.equal(movieState.effect.children.length, 0);
});

test('stage movie effect mounts scaled canvas with clamped z-index and replaces pending close', async (t) => {
  installFakes(t);
  const opened = [];
  const makeMovie = (width, height) => {
    const movie = {
      width,
      height,
      elapsed: 5,
      closed: 0,
      restoreFrame: async () => {},
      connect(canvas) {
        this.canvas = canvas;
      },
      play() {
        this.played = true;
      },
      close() {
        this.closed++;
      },
    };
    opened.push(movie);
    return movie;
  };
  const state = makeState({
    openMovie: async () => makeMovie(100, 50),
  });
  const checkpoint = {
    slot: 4,
    name: 'clip',
    layer: -2,
    scale: [500, 2000],
    loop: false,
    elapsed: 12,
  };
  await siglusStageMovieEffect(state, checkpoint);
  const first = state.pendingEffects.get(4);
  assert.ok(first);
  assert.equal(first.layer.style.zIndex, '0');
  const canvas = first.layer.children[0];
  assert.equal(canvas.width, 100);
  assert.equal(canvas.height, 50);
  assert.match(canvas.style.cssText, /width:50px;height:100px;display:block/);
  assert.equal(first.movie.canvas, canvas);
  assert.equal(first.movie.played, true);
  // Replacing the slot closes the previous decoder and mounts a fresh one.
  await siglusStageMovieEffect(state, checkpoint);
  assert.equal(opened.length, 2);
  assert.equal(opened[0].closed, 1, 'previous pending movie closed exactly once');
  assert.equal(state.pendingEffects.size, 1);
  assert.equal(state.pendingEffects.get(4).movie, opened[1]);
  // Clear closes the live pending decoder and removes its layer.
  const layer = state.pendingEffects.get(4).layer;
  state.effect.append(layer);
  siglusClearStageEffects(state);
  assert.equal(opened[1].closed, 1);
  assert.equal(state.pendingEffects.size, 0);
  assert.equal(layer.parent, null);
});

test('siglusShow replaces weather/GAN with static or invisible objects without leaking RAF/animations', async (t) => {
  const fakes = installFakes(t);
  const state = makeState({
    files: new Map([['gan/two.gan', source(twoFrameGan)]]),
    objectGraphic: async (name, cut) =>
      makeFrame(name, cut, {width: 8, height: 8, centerX: 0, centerY: 0}),
    graphicCutCount: async () => 1,
  });
  const weatherObject = {
    name: 'snow',
    x: 0,
    y: 0,
    visible: true,
    pattern: 0,
    frames: [],
    weather: {
      mode: 1,
      params: {0: 2, 1: 0, 2: 0, 5: 1000, 6: 0, 8: 0, 10: 0, 14: 45000},
      started: 0,
    },
  };
  await siglusShow(state, [weatherObject], 0, () => {});
  assert.ok(state.layers.children[0].children.some((node) => node.dataset.siglusWeather));
  assert.ok(fakes.rafQueue.size >= 1, 'weather layer running after show');
  // Kind transition weather -> GAN cancels the old weather RAF on replace.
  const beforeCancelled = fakes.cancelled.length;
  const ganObject = {
    name: 'two',
    x: 0,
    y: 0,
    visible: true,
    pattern: 0,
    frames: [],
    gan: {file: 'two', sequence: 0, loop: true},
    sourceClipEnabled: true,
    sourceClipBounds: [1, 2, 3, 4],
  };
  await siglusShow(state, [ganObject], 0, () => {});
  assert.ok(fakes.cancelled.length >= beforeCancelled + 1, 'weather RAF cancelled on replace');
  assert.equal(fakes.rafQueue.size, 0, 'no old weather RAF left');
  const ganLayer = state.layers.children[0].children[0];
  const ganAnims = ganLayer.getAnimations({subtree: true});
  assert.ok(ganAnims.length > 0);
  assert.equal(ganLayer.children[0].style.clipPath, 'inset(2px 5px 4px 1px)');
  // Kind transition GAN -> static text cancels old object-GAN animations.
  const textObject = {
    name: '',
    x: 10,
    y: 20,
    visible: true,
    pattern: 0,
    frames: [],
    text: {value: 'Hi', size: 16},
  };
  await siglusShow(state, [textObject], 0, () => {});
  for (const animation of ganAnims) assert.equal(animation.cancelled, true);
  assert.ok(state.layers.children[0].children.some((node) => 'siglusObjectText' in node.dataset));
  // Object becomes invisible: stale page removed entirely.
  await siglusShow(state, [{...weatherObject, visible: false}], 0, () => {});
  assert.equal(
    state.layers.children[0].childElementCount,
    0,
    'invisible object leaves no stale DOM',
  );
  assert.equal(fakes.rafQueue.size, 0, 'cleared weather schedules no RAF');
});

test('superseded shows and system-object draws dispose discarded weather pages', async (t) => {
  const fakes = installFakes(t);
  const weatherObject = {
    name: 'snow',
    x: 0,
    y: 0,
    visible: true,
    pattern: 0,
    frames: [],
    weather: {
      mode: 1,
      params: {0: 2, 1: 0, 2: 0, 5: 1000, 6: 0, 8: 0, 10: 0, 14: 45000},
      started: 0,
    },
  };
  let bumpOnLoad = false;
  const state = makeState({
    objectGraphic: async (name, cut) => {
      if (bumpOnLoad) state.stageGeneration++;
      return makeFrame(name, cut, {width: 8, height: 8});
    },
    graphicCutCount: async () => 1,
  });
  // Supersede the show while drawObjects is still decoding the weather cut.
  bumpOnLoad = true;
  await siglusShow(state, [weatherObject], 0, () => {});
  bumpOnLoad = false;
  assert.equal(fakes.rafQueue.size, 0, 'discarded superseded page cancels its weather RAF');
  // System layer superseded draw also disposes its discarded page.
  const firstGraphic = Promise.withResolvers();
  const firstState = makeState({
    objectGraphic: () => firstGraphic.promise,
    graphicCutCount: async () => 1,
  });
  const firstDraw = siglusShowSystemObjects(firstState, [weatherObject], () => {});
  for (let i = 0; i < 12; i++) await Promise.resolve();
  // Resolve the first draw only after a newer draw supersedes its generation.
  // Use a fresh state with a stub drawObjects to supersede quickly.
  const newer = document.createElement('div');
  newer._root = true;
  firstState.drawObjects = async () => newer;
  await siglusShowSystemObjects(firstState, [], () => {});
  firstGraphic.resolve(makeFrame('snow', 0, {width: 8, height: 8}));
  await firstDraw;
  // The superseded first page had never mounted; its pending weather layer
  // must not keep a RAF alive.
  assert.equal(fakes.rafQueue.size, 0, 'stale system draw page cancelled');
});

test('siglusReplaceLayer abort rolls back the incoming page and restores previous layer focus', async (t) => {
  installFakes(t);
  const controller = new FakeSignal();
  const state = makeState({signal: controller});
  const previous = document.createElement('div');
  previous._root = true;
  state.layers.append(previous);
  state.background = previous;
  const next = document.createElement('div');
  const pending = siglusReplaceLayer(state, next, 100);
  await Promise.resolve();
  assert.equal(state.activeWipeLayer, next);
  controller.abort();
  await assert.rejects(pending);
  assert.equal(state.wipe, undefined);
  assert.equal(state.activeWipeLayer, undefined);
  assert.deepEqual(state.layers.children, [previous], 'rollback restores previous page');
  assert.equal(previous.inert, false, 'previous page remains interactive after rollback');
  assert.equal(state.background, previous);
  assert.equal(next.parent, null, 'discarded incoming page detached');
});

// --- Compositor tests -------------------------------------------------------

test('compositor parent-child opacity, visibility, clip layering and space-hide propagation', async (t) => {
  installFakes(t);
  const state = makeState({spaceHideIds: new Set([9]), messageDisplayed: false});
  const leaf = {
    name: 'leaf',
    type: 2,
    x: 3,
    y: 4,
    visible: true,
    pattern: 0,
    frames: [makeFrame('leaf')],
    transparency: 128,
  };
  const group = {
    name: '',
    x: 10,
    y: 20,
    z: 0,
    visible: true,
    pattern: -1,
    frames: [],
    slotId: 9,
    transparency: 128,
    centerRep: [5, 7],
    scale: [2000, 1500],
    rotateZ: 450,
    clip: [1, 0, 0, 200, 100],
    children: new Map([[1, leaf]]),
  };
  const root = await siglusDrawObjects(state, [group], () => {});
  const viewport = root.children[0];
  assert.equal(viewport.dataset.siglusDstClip, '');
  assert.equal(viewport.style.visibility, 'hidden', 'space-hide marks clip viewport');
  const wrapper = viewport.children[0];
  assert.equal(wrapper.style.visibility, 'hidden', 'parent space-hide propagates to child wrapper');
  assert.equal(wrapper.style.left, '10px');
  assert.equal(wrapper.style.top, '20px');
  assert.equal(wrapper.style.scale, '2 1.5');
  assert.equal(wrapper.style.rotate, '45deg');
  assert.equal(wrapper.style.transformOrigin, '5px 7px');
  assert.equal(wrapper.style['--siglus-group-opacity-0'], String(128 / 255));
  const leafEl = wrapper.children[0];
  assert.equal(leafEl.style.left, '3px');
  assert.equal(leafEl.style.top, '4px');
  assert.match(leafEl.style.opacity, /--siglus-object-opacity/);
  assert.match(leafEl.style.opacity, /--siglus-group-opacity-0/);
  assert.equal(leafEl.style['--siglus-object-opacity'], String(128 / 255));

  // Invisible parent drops both itself and all descendants.
  const hiddenRoot = await siglusDrawObjects(state, [{...group, visible: false}], () => {});
  assert.equal(hiddenRoot.children.length, 0);

  // Nested destination clips keep stage-space origins aligned.
  const nestedState = makeState();
  const innerClip = {
    name: 'inner',
    type: 2,
    x: 5,
    y: 6,
    visible: true,
    pattern: 0,
    frames: [makeFrame('inner')],
    clip: [1, 10, 20, 100, 90],
  };
  const outer = {
    name: '',
    x: 30,
    y: 40,
    visible: true,
    pattern: -1,
    frames: [],
    clip: [1, 0, 0, 300, 200],
    children: new Map([[1, innerClip]]),
  };
  const page = document.createElement('div');
  page._root = true;
  await siglusAppendObjects(nestedState, page, [outer], () => {}, false, [], false, [10, -45]);
  const outerViewport = page.children[0];
  assert.match(outerViewport.style.cssText, /left:-10px;top:45px/);
  const outerContent = outerViewport.firstElementChild;
  assert.match(outerContent.style.cssText, /left:10px;top:-45px/);
  const innerViewport = outerContent.querySelector('[data-siglus-dst-clip]');
  assert.ok(innerViewport);
  // child stage origin = parentOrigin + group pos = (40, -5).
  assert.match(innerViewport.style.cssText, /left:-40px;top:5px/);
});

test('compositor object movie mount, property updates, clips/blends and teardown', async (t) => {
  installFakes(t);
  const state = makeState();
  const connected = [];
  const movie = {
    width: 100,
    height: 50,
    rawTime: 0,
    playing: true,
    connect(canvas) {
      connected.push(canvas);
    },
    play() {},
    pause() {},
    seek() {},
    close() {},
  };
  const object = {
    name: 'clip.omv',
    type: 9,
    x: 10,
    y: 20,
    center: [2, 3],
    visible: true,
    pattern: 0,
    frames: [],
    movie,
    transparency: 200,
    blend: 2,
    scale: [1500, 1000],
    clip: [1, 0, 0, 300, 200],
    sourceClipEnabled: true,
    sourceClipBounds: [1, 2, 5, 6],
  };
  const page = document.createElement('div');
  page._root = true;
  await siglusAppendObjects(state, page, [object], () => {}, false);
  assert.equal(connected.length, 1);
  assert.equal(connected[0].width, 100);
  assert.equal(connected[0].height, 50);
  const viewport = page.children[0];
  assert.equal(viewport.dataset.siglusDstClip, '');
  assert.equal(viewport.style.mixBlendMode, 'multiply');
  const element = viewport.firstElementChild;
  assert.equal(element.style.left, '8px', 'object.x + frame origin - center.x');
  assert.equal(element.style.top, '17px', 'object.y + frame origin - center.y');
  assert.match(element.style.cssText, /width:100px;height:50px/);
  assert.equal(element.style.scale, '1.5 1');
  assert.equal(element.style.transformOrigin, '2px 3px');
  assert.equal(element.style.clipPath, 'inset(2px 95px 44px 1px)');
  assert.ok(element.style.filter.includes('url('), 'reverse-subtract filter applied');
  assert.ok(Math.abs(Number(element.style.opacity) - 200 / 255) < 1e-6);

  // Mid-playback property change: fresh page reflects new position/blend/clip/alpha.
  const updated = {
    ...object,
    x: 40,
    y: 60,
    transparency: 255,
    blend: 1,
    sourceClipEnabled: false,
    clip: [1, 10, 10, 120, 80],
  };
  const page2 = document.createElement('div');
  page2._root = true;
  await siglusAppendObjects(state, page2, [updated], () => {}, false);
  assert.equal(connected.length, 2, 'movie reconnected to new canvas');
  const viewport2 = page2.children[0];
  assert.equal(viewport2.style.mixBlendMode, 'plus-lighter');
  const element2 = viewport2.firstElementChild;
  assert.equal(element2.style.left, '38px');
  assert.equal(element2.style.top, '57px');
  assert.equal(element2.style.clipPath, undefined, 'source clip cleared');
  assert.equal(element2.style.opacity, '1', 'full transparency resolves to opacity 1');

  // Free clears rect/movie/weather resources; a freed record draws no movie.
  siglusFreeObjectResource(object, {mojiColor: 0, shadowColor: 0, fuchiColor: 0});
  const page3 = document.createElement('div');
  page3._root = true;
  await siglusAppendObjects(state, page3, [object], () => {}, false);
  assert.equal(connected.length, 2, 'freed movie object does not reconnect');
  assert.equal(page3.children.length, 0, 'freed object renders no stale element');
});

test('compositor rect/number/text bounds, blend/clip, zero-size records and kind transitions', async (t) => {
  installFakes(t);
  const state = makeState({
    objectGraphic: async (name, cut) => makeFrame(name, cut, {width: 24, height: 12}),
  });
  const page = document.createElement('div');
  page._root = true;
  // Rect-only record (frames cleared by change_file, native JT[53] 0x55baa5)
  // still draws its solid fill with bounds.
  const rectOnly = {
    name: '',
    type: 1,
    x: 5,
    y: 6,
    visible: true,
    pattern: 0,
    frames: [],
    rect: {left: 10, top: 20, right: 110, bottom: 80, r: 255, g: 128, b: 0, a: 200},
  };
  const numberObject = {
    name: 'digits',
    type: 5,
    x: 7,
    y: 8,
    visible: true,
    pattern: 0,
    frames: [makeFrame('digits', 0, {width: 24, height: 12, centerX: 4, centerY: 2})],
    number: {value: 42, ketaMax: 3, dispZero: 0, dispSign: 0, tumeruSign: 0, spaceMod: 0, space: 0},
  };
  const textObject = {
    name: '',
    type: 3,
    x: 11,
    y: 12,
    visible: true,
    pattern: 0,
    frames: [],
    blend: 1,
    sourceClipEnabled: true,
    sourceClipBounds: [2, 3, 30, 20],
    text: {
      value: 'Hi',
      size: 20,
      bold: true,
      shadow: false,
      spaceX: 2,
      maxChars: 4,
      color: 1,
      shadowColor: 2,
      outlineColor: 2,
      shadowMode: 0,
    },
  };
  const zeroSprite = {
    name: 'zero',
    type: 2,
    x: 1,
    y: 2,
    visible: true,
    pattern: 0,
    frames: [makeFrame('zero', 0, {width: 0, height: 0})],
    sourceClipEnabled: true,
    sourceClipBounds: [0, 0, 0, 0],
  };
  await siglusAppendObjects(
    state,
    page,
    [rectOnly, numberObject, textObject, zeroSprite],
    () => {},
    false,
  );
  assert.equal(page.children.length, 4);
  const rectEl = page.children[0];
  assert.equal(rectEl.style.left, '15px', 'rect left + object.x');
  assert.equal(rectEl.style.top, '26px', 'rect top + object.y');
  assert.match(rectEl.style.cssText, /width:100px;height:60px/);
  const rectCanvas = rectEl.querySelector('canvas');
  assert.ok(rectCanvas);
  assert.equal(rectCanvas.width, 100);
  assert.equal(rectCanvas.height, 60);

  const numberEl = page.children[1];
  assert.equal(numberEl.style.left, '3px', 'number x - frame centerX');
  assert.equal(numberEl.style.top, '6px', 'number y - frame centerY');
  assert.match(numberEl.style.cssText, /width:24px;height:12px/);

  const textEl = page.children[2];
  assert.equal(textEl.dataset.siglusObjectText, '');
  assert.equal(textEl.style.left, '11px');
  assert.equal(textEl.style.top, '12px');
  assert.match(
    textEl.style.cssText,
    new RegExp(`width:${4 * (20 + 2)}px;height:600px`),
    'maxChars bounds respect size + spacing',
  );
  assert.equal(textEl.style.mixBlendMode, 'plus-lighter', 'text applies object blend mode');
  assert.equal(textEl.style.clipPath, 'inset(3px 58px 580px 2px)');
  assert.equal(textEl.style.fontWeight, 'bold');
  assert.equal(textEl.style.letterSpacing, '2px');
  assert.equal(textEl.children[0].textContent, 'Hi');

  const zeroEl = page.children[3];
  assert.match(zeroEl.style.cssText, /width:0px;height:0px/);
  assert.equal(zeroEl.style.clipPath, 'inset(100%)', 'empty source clip hides zero-size sprite');

  // The same slot changing kind/isolation rebuilds a fresh page with no stale
  // nodes from the prior kind once the old page is discarded.
  const kindState = makeState({
    files: new Map([['gan/two.gan', source(twoFrameGan)]]),
  });
  const systemPage = document.createElement('div');
  kindState.systemLayer.append(systemPage);
  kindState.drawObjects = async () => {
    const next = document.createElement('div');
    await siglusAppendObjects(kindState, next, [numberObject], () => {}, false);
    return next;
  };
  await siglusShowSystemObjects(kindState, [numberObject], () => {});
  kindState.drawObjects = async () => {
    const next = document.createElement('div');
    await siglusAppendObjects(kindState, next, [textObject], () => {}, false);
    return next;
  };
  await siglusShowSystemObjects(kindState, [textObject], () => {});
  assert.equal(kindState.systemLayer.children.length, 1);
  assert.equal(
    kindState.systemLayer.children[0].querySelectorAll('[data-siglus-object-text]').length,
    1,
  );
  assert.equal(kindState.systemLayer.children[0].querySelectorAll('canvas').length, 0);
  // Number records with no generated digit frame never fall back to a plain
  // object-graphic cut decode.
  const numberState = makeState();
  const numberPage = document.createElement('div');
  numberPage._root = true;
  await siglusAppendObjects(
    numberState,
    numberPage,
    [{...numberObject, frames: []}],
    () => {},
    false,
  );
  assert.equal(numberPage.childElementCount, 0);
  assert.deepEqual(numberState.objectGraphicCalls, []);
});
