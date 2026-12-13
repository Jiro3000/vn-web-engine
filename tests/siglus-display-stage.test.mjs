import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {SiglusOmvPlayback} from '../dist/video/siglus-omv-playback.js';
import * as stage from '../dist/engines/siglus/display-stage.js';
import {
  SiglusDisplay,
  siglusSetBackground as displaySetBackground,
  siglusStageGan as displayStageGan,
  siglusWeatherLayer as displayWeatherLayer,
} from '../dist/engines/siglus/display.js';

const {
  siglusAnimateFanWipe,
  siglusApplyStageEffectChanges,
  siglusBackgroundLayer,
  siglusClearPreloadedMovie,
  siglusClearStageEffects,
  siglusCopyStageLayer,
  siglusFadeStageEffects,
  siglusFinishCastTransition,
  siglusFinishWipe,
  siglusGanAnimation,
  siglusLoadMovie,
  siglusLoadStageEffects,
  siglusObjectGanLayer,
  siglusOpenMovie,
  siglusPlaceStageRectangles,
  siglusPresentStage,
  siglusPreloadMovie,
  siglusRemoveStageEffect,
  siglusRenderScreenEffect,
  siglusReplaceLayer,
  siglusRetireStageEffects,
  siglusSaveGans,
  siglusSaveMovieEffects,
  siglusSaveRectangleEffects,
  siglusSetBackground,
  siglusSetScreenEffect,
  siglusShowCast,
  siglusStageGan,
  siglusStageMovieEffect,
  siglusStageRectangleEffect,
  siglusWeatherLayer,
  weatherLayer: aliasWeatherLayer,
  stageGan: aliasStageGan,
} = stage;

// Isolated display-stage suite (slice 20): stage layers, transitions,
// GAN/movie/weather mounting and screen effects extracted from
// display.ts. Leaf functions take the display state directly;
// SiglusDisplay delegates keep the original method names for
// plain-object `.call()` receivers. No game assets are rendered.

function kebabToCamel(name) {
  return name.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
}

function makeStyle() {
  const style = {
    removeProperty(key) {
      delete style[kebabToCamel(key.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase()))];
      delete style[key];
    },
  };
  return style;
}

class FakeEl {
  constructor(tag = 'div') {
    this.tagName = String(tag).toUpperCase();
    this.style = makeStyle();
    this.dataset = {};
    this._attrs = {};
    this.children = [];
    this._parent = null;
    this.ownerDocument = null;
    this.isFragment = tag === '#fragment';
    this._ctx = null;
    this.animations = [];
    this.inert = false;
    this.width = 0;
    this.height = 0;
  }
  get parentElement() {
    return this._parent;
  }
  set parentElement(value) {
    this._parent = value;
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
    for (let at = this; at; at = at._parent) {
      if (at._root) return true;
    }
    return false;
  }
  setAttribute(key, value) {
    this._attrs[key] = String(value);
    if (key.startsWith('data-')) this.dataset[kebabToCamel(key.slice(5))] = String(value);
    if (key === 'id') this.id = value;
  }
  getAttribute(key) {
    if (key in this._attrs) return this._attrs[key];
    if (key.startsWith('data-')) return this.dataset[kebabToCamel(key.slice(5))] ?? null;
    return null;
  }
  hasAttribute(key) {
    return this.getAttribute(key) !== null;
  }
  _flatten(nodes) {
    const out = [];
    for (const node of nodes) {
      if (node?.isFragment) out.push(...node.children.splice(0));
      else out.push(node);
    }
    return out;
  }
  append(...nodes) {
    for (const node of this._flatten(nodes)) {
      node.remove?.();
      node._parent = this;
      this.children.push(node);
    }
  }
  appendChild(node) {
    this.append(node);
    return node;
  }
  prepend(...nodes) {
    const flat = this._flatten(nodes);
    for (const node of flat) node.remove?.();
    for (const node of flat) node._parent = this;
    this.children.unshift(...flat);
  }
  insertBefore(node, ref) {
    const flat = this._flatten([node]);
    for (const child of flat) child.remove?.();
    for (const child of flat) child._parent = this;
    if (!ref) {
      this.children.push(...flat);
      return flat[0];
    }
    const index = this.children.indexOf(ref);
    if (index < 0) this.children.push(...flat);
    else this.children.splice(index, 0, ...flat);
    return flat[0];
  }
  after(...nodes) {
    if (!this._parent) return;
    const parent = this._parent;
    const flat = parent._flatten(nodes);
    for (const node of flat) node.remove?.();
    for (const node of flat) node._parent = parent;
    const index = parent.children.indexOf(this);
    parent.children.splice(index + 1, 0, ...flat);
  }
  replaceChildren(...nodes) {
    for (const child of [...this.children]) child.remove();
    this.append(...nodes);
  }
  remove() {
    if (this._parent) {
      const index = this._parent.children.indexOf(this);
      if (index >= 0) this._parent.children.splice(index, 1);
      this._parent = null;
    }
  }
  contains(node) {
    for (let at = node; at; at = at._parent) if (at === this) return true;
    return false;
  }
  matchesSimple(part) {
    part = part.trim();
    if (!part) return false;
    if (part.startsWith('[')) {
      const m = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(part);
      if (!m) return false;
      const key = m[1].startsWith('data-') ? kebabToCamel(m[1].slice(5)) : m[1];
      if (key in this.dataset) return m[2] === undefined || String(this.dataset[key]) === m[2];
      return (
        this.getAttribute(m[1]) !== null && (m[2] === undefined || this.getAttribute(m[1]) === m[2])
      );
    }
    return this.tagName === part.toUpperCase();
  }
  querySelectorAll(selector) {
    const trimmed = selector.trim();
    const direct = trimmed.startsWith(':scope >');
    const simple = (direct ? trimmed.slice(':scope >'.length) : trimmed).trim();
    const out = [];
    const walk = (el) => {
      for (const child of el.children) {
        if (child.matchesSimple(simple)) out.push(child);
        if (!direct) walk(child);
      }
    };
    walk(this);
    return out;
  }
  addEventListener() {}
  removeEventListener() {}
  cloneNode(deep) {
    const copy = new FakeEl(this.tagName.toLowerCase());
    copy.dataset = {...this.dataset};
    copy._attrs = {...this._attrs};
    Object.assign(copy.style, {...this.style});
    copy.width = this.width;
    copy.height = this.height;
    copy.id = this.id;
    if (deep) for (const child of this.children) copy.append(child.cloneNode(true));
    return copy;
  }
  getContext() {
    this._ctx ??= {
      draws: [],
      drawImage(...args) {
        this.draws.push(args);
      },
      putImageData() {},
      clearRect() {},
      createImageData: (w, h) => ({data: new Uint8ClampedArray(w * h * 4)}),
    };
    return this._ctx;
  }
  animate(keyframes, options) {
    if (this.animateImpl) return this.animateImpl(keyframes, options);
    const animation = {
      keyframes,
      options,
      currentTime: 0,
      playState: 'running',
      cancelled: false,
      finished: Promise.resolve(),
      effect: {getTiming: () => ({duration: options?.duration ?? 0})},
      cancel() {
        this.cancelled = true;
        this.playState = 'finished';
      },
      finish() {
        this.playState = 'finished';
      },
      pause() {},
      play() {},
    };
    this.animations.push(animation);
    return animation;
  }
  toDataURL() {
    return 'data:fake';
  }
}

function installDom(t) {
  const previous = new Map();
  const set = (name, value) => {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {value, configurable: true});
  };
  const doc = {
    activeElement: null,
    hasFocus: () => false,
    timeline: {currentTime: 1234},
    createElement: (tag) => new FakeEl(tag),
    createElementNS: (_ns, name) => new FakeEl(name),
    createDocumentFragment: () => new FakeEl('#fragment'),
  };
  set('document', doc);
  set('requestAnimationFrame', () => 1);
  set('cancelAnimationFrame', () => {});
  set('getComputedStyle', (el) => ({
    transform: el?._computedTransform ?? '',
    visibility: 'visible',
  }));
  t.after(() => {
    for (const name of [...previous.keys()].reverse()) {
      const descriptor = previous.get(name);
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  return doc;
}

function graphicStub(name, pattern = 0) {
  return {name, width: 20, height: 10, x: 1, y: 2, centerX: 3, centerY: 4, pattern, image: {}};
}

function makeState(overrides = {}) {
  const el = (tag = 'div') => new FakeEl(tag);
  const calls = [];
  const state = {
    width: 800,
    height: 600,
    files: new Map(),
    signal: new AbortController().signal,
    stage: el(),
    sceneLayers: el(),
    stageContent: el(),
    layers: el(),
    cast: el(),
    effect: el(),
    effectTint: el(),
    root: {dataset: {}},
    calls,
    preserveStageFocus(fn) {
      calls.push(['preserveFocus']);
      fn();
    },
    refreshRangedEffects() {
      calls.push(['refreshRanged']);
    },
    syncHoverAfterDomUpdate() {
      calls.push(['syncHover']);
    },
    graphic: async (name, pattern = 0) => {
      calls.push(['graphic', name, pattern]);
      return graphicStub(name, pattern);
    },
    objectGraphic: async (name, pattern) => {
      calls.push(['objectGraphic', name, pattern]);
      return graphicStub(name, pattern);
    },
    node(graphic) {
      const canvas = new FakeEl('canvas');
      canvas.width = graphic.width;
      canvas.height = graphic.height;
      canvas._graphic = graphic;
      return canvas;
    },
    ...overrides,
  };
  state.stage._root = true;
  state.sceneLayers._root = true;
  return state;
}

function fakeAnimation(currentTime = 0, duration = 0) {
  return {
    currentTime,
    cancelled: false,
    effect: {getTiming: () => ({duration})},
    cancel() {
      this.cancelled = true;
    },
  };
}

function ganBytes(...words) {
  const bytes = new Uint8Array(words.length * 4);
  const view = new DataView(bytes.buffer);
  words.forEach((word, i) => view.setInt32(i * 4, word, true));
  return bytes;
}

// Zero-total GAN: one sequence, one frame, duration word 0 (see
// tests/siglus-graphics.test.mjs for the same authored fixture shape).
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

function ganFile(bytes) {
  return {size: bytes.length, read: async () => bytes};
}

// --- PE contracts ---------------------------------------------------------

test('stage PE contracts: GAN tick, screen compares, layer defaults, color byte, wipe progress', (t) => {
  const corpus = JSON.parse(
    fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
  );
  const binary = corpus.binaries.find((b) => b.id === 'anemoi');
  const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
  if (!process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe)) {
    t.skip?.('anemoi exe not installed');
    return;
  }
  const bytes = fs.readFileSync(exe);
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
  );
  const image = PeImage.parse(bytes);
  const offset = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
  const body = (va, n) => bytes.subarray(offset(va, n), offset(va, n) + n);
  const u32 = (va) => bytes.readUInt32LE(offset(va, 4));
  // GAN tick 0x69243c: cmp dword ptr [esi+0xc],0 ; jle (signed) to frame-0 path.
  assert.deepEqual([...body(0x69243c, 6)], [0x83, 0x7e, 0x0c, 0x00, 0x7e, 0x57]);
  // First cumulative end >= clock: cmp [eax+0x18],edx at 0x6924b6, jge at 0x6924b9.
  assert.equal(u32(0x6924b6) & 0xffffff, 0x185039);
  assert.equal(body(0x6924b9, 1)[0], 0x7d);
  // Screen-effect signed comparisons 0x61fe74/84/94/a0: jl, jg, jl, jg.
  assert.deepEqual(
    [0x61fe74, 0x61fe84, 0x61fe94, 0x61fea0].map((at) => body(at, 1)[0]),
    [0x7c, 0x7f, 0x7c, 0x7f],
  );
  // Layer defaults: INT32_MIN at +0x30c (0x609968), INT32_MAX at +0x314 (0x609972).
  assert.equal(u32(0x609968 + 2), 0x30c);
  assert.equal(u32(0x609968 + 6) | 0, -2147483648);
  assert.equal(u32(0x609972 + 2), 0x314);
  assert.equal(u32(0x609972 + 6) | 0, 2147483647);
  // Animated color byte: movzx eax, byte ptr [edi+0x13c] at 0x61fd9c.
  assert.deepEqual([...body(0x61fd9c, 7)], [0x0f, 0xb6, 0x87, 0x3c, 0x01, 0x00, 0x00]);
  // Wipe progress: cmp dword ptr [ecx+0x30],0 at 0x630f6c.
  assert.deepEqual([...body(0x630f6c, 4)], [0x83, 0x79, 0x30, 0x00]);
  // Weather spawn body hash (also pinned in siglus-native-contracts).
  const spawnOff = offset(0x605930, 0x4da);
  assert.equal(
    createHash('sha256')
      .update(bytes.subarray(spawnOff, spawnOff + 0x4da))
      .digest('hex'),
    '01fcf6b1ec07159ebf9fc80ce4c93039048c950334ce2396b089b202cef79984',
  );
});

// --- Export identity ------------------------------------------------------

test('stage exports: aliases, display re-exports and prototype delegates agree', () => {
  assert.equal(aliasWeatherLayer, siglusWeatherLayer);
  assert.equal(aliasStageGan, siglusStageGan);
  assert.equal(displayWeatherLayer, siglusWeatherLayer);
  assert.equal(displayStageGan, siglusStageGan);
  assert.equal(displaySetBackground, siglusSetBackground);
  for (const name of [
    'weatherLayer',
    'objectGanLayer',
    'ganAnimation',
    'stageGan',
    'loadMovie',
    'preloadMovie',
    'clearPreloadedMovie',
    'openMovie',
    'stageMovieEffect',
    'stageRectangleEffect',
    'fadeStageEffects',
    'retireStageEffects',
    'loadStageEffects',
    'saveRectangleEffects',
    'saveMovieEffects',
    'saveGans',
    'applyStageEffectChanges',
    'removeStageEffect',
    'clearStageEffects',
    'placeStageRectangles',
    'presentStage',
    'replaceLayer',
    'animateFanWipe',
    'setBackground',
    'backgroundLayer',
    'showCast',
    'setScreenEffect',
    'renderScreenEffect',
    'finishWipe',
    'copyStageLayer',
    'finishCastTransition',
  ]) {
    assert.equal(typeof SiglusDisplay.prototype[name], 'function', `prototype.${name}`);
  }
});

// --- Weather --------------------------------------------------------------

test('siglusWeatherLayer: mode 0 / missing weather mount nothing; mode 1 mounts via host stubs', async (t) => {
  installDom(t);
  const state = makeState();
  assert.equal(await siglusWeatherLayer(state, {name: 'snow'}), undefined);
  assert.equal(
    await siglusWeatherLayer(state, {name: 'snow', weather: {mode: 0, params: {0: 3}, started: 0}}),
    undefined,
  );
  const layer = await siglusWeatherLayer(state, {
    name: 'snow',
    weather: {mode: 1, params: {0: 3, 1: 0, 2: 0}, started: performance.now()},
  });
  assert.ok(layer);
  assert.equal(layer.dataset.siglusWeather, 'snow');
  assert.equal(layer.children.length, 3);
  assert.ok(state.calls.some(([n, name]) => n === 'objectGraphic' && name === 'snow'));
});

test('SiglusDisplay.prototype.weatherLayer.call with a bare stub receiver mounts weather', async (t) => {
  installDom(t);
  const bare = makeState();
  const layer = await SiglusDisplay.prototype.weatherLayer.call(bare, {
    name: 'rain',
    weather: {mode: 1, params: {0: 2, 1: 0, 2: 1}, started: performance.now()},
  });
  assert.equal(layer.children.length, 2);
});

// --- GAN object/stage -----------------------------------------------------

test('siglusGanAnimation: zero total draws frame 0 statically (native 0x69243c jle)', async (t) => {
  installDom(t);
  const state = makeState({files: new Map([['gan/test.gan', ganFile(zeroGan)]])});
  const stageLayer = await siglusGanAnimation(state, {
    name: 'test',
    sequence: 0,
    loop: false,
    x: 5,
    y: 6,
    elapsed: 0,
  });
  assert.equal(stageLayer.layer.children.length, 1);
  assert.equal(stageLayer.layer.children[0].dataset.siglusGanPattern, '5');
  assert.equal(stageLayer.layer.children[0].style.opacity, String(200 / 255));
  assert.deepEqual(stageLayer.animations, []);
  assert.equal(stageLayer.layer.children[0]._graphic.x, 5 + 10 + 1 - 3);
});

test('siglusGanAnimation: missing file / bad sequence throw; timed GAN animates', async (t) => {
  installDom(t);
  const state = makeState({files: new Map([['gan/test.gan', ganFile(timedGan)]])});
  await assert.rejects(
    siglusGanAnimation(state, {name: 'nope', sequence: 0, loop: false, x: 0, y: 0, elapsed: 0}),
    /Missing Siglus GAN nope/,
  );
  await assert.rejects(
    siglusGanAnimation(state, {name: 'test', sequence: 3, loop: false, x: 0, y: 0, elapsed: 0}),
    /Invalid Siglus GAN sequence 3/,
  );
  const layer = await siglusGanAnimation(state, {
    name: 'test',
    sequence: 0,
    loop: true,
    x: 0,
    y: 0,
    elapsed: 0,
  });
  assert.equal(layer.animations.length, 1);
  assert.equal(layer.animations[0].options.duration, 100);
  assert.equal(layer.animations[0].options.iterations, Infinity);
});

test('siglusObjectGanLayer: zero total static, missing sequence undefined, negative pattern undefined', async (t) => {
  installDom(t);
  const state = makeState({files: new Map([['gan/test.gan', ganFile(zeroGan)]])});
  const layer = await siglusObjectGanLayer(state, {
    name: 'test',
    x: 3,
    y: 4,
    gan: {file: 'test', sequence: 0, loop: false},
  });
  assert.ok(layer);
  assert.equal(layer.children.length, 1);
  assert.equal(layer.children[0].style.opacity, String(200 / 255));
  assert.equal(
    await siglusObjectGanLayer(state, {
      name: 'test',
      x: 0,
      y: 0,
      gan: {file: 'test', sequence: 9, loop: false},
    }),
    undefined,
  );
  assert.equal(await siglusObjectGanLayer(state, {name: 'test', x: 0, y: 0}), undefined);
});

test('SiglusDisplay.prototype.objectGanLayer.call keeps working on a prototype receiver', async (t) => {
  installDom(t);
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    signal: new AbortController().signal,
    files: new Map([['gan/test.gan', ganFile(zeroGan)]]),
    objectGraphic: async (name, pattern) => graphicStub(name, pattern),
    node: (graphic) => {
      const canvas = new FakeEl('canvas');
      canvas._graphic = graphic;
      return canvas;
    },
  });
  const layer = await SiglusDisplay.prototype.objectGanLayer.call(display, {
    name: 'test',
    x: 0,
    y: 0,
    gan: {file: 'test', sequence: 0, loop: false},
  });
  assert.equal(layer.children[0].style.opacity, String(200 / 255));
});

// --- stageGan -------------------------------------------------------------

test('siglusStageGan: default slot 200, explicit slot, timeline anchoring, previous pending removed', async (t) => {
  installDom(t);
  const previousLayer = new FakeEl('div');
  const previousAnim = fakeAnimation();
  const fresh = {
    checkpoint: {slot: 200, name: 'new', sequence: 0, loop: true, x: 0, y: 0, elapsed: 0},
    layer: new FakeEl('div'),
    animations: [fakeAnimation()],
  };
  const state = makeState({
    pendingEffects: new Map([
      [200, {checkpoint: fresh.checkpoint, layer: previousLayer, animations: [previousAnim]}],
    ]),
    ganAnimation: async () => fresh,
  });
  await siglusStageGan(state, {name: 'new', sequence: 0, loop: true, x: 0, y: 0, elapsed: 42});
  assert.equal(state.pendingEffects.get(200), fresh);
  assert.equal(previousAnim.cancelled, true);
  assert.equal(previousLayer._parent, null);
  assert.equal(fresh.animations[0].startTime, 1234, 'anchored to document.timeline.currentTime');
  assert.equal(fresh.animations[0].currentTime, 42);

  await siglusStageGan(state, {
    name: 'new',
    sequence: 0,
    loop: false,
    x: 0,
    y: 0,
    elapsed: 1,
    slot: 77,
  });
  assert.ok(state.pendingEffects.has(77), 'explicit slot wins over the 200 default');
});

test('siglusStageGan via prototype .call with real GAN leaf (no ganAnimation stub)', async (t) => {
  installDom(t);
  const state = makeState({files: new Map([['gan/test.gan', ganFile(zeroGan)]])});
  await SiglusDisplay.prototype.stageGan.call(state, {
    name: 'test',
    sequence: 0,
    loop: false,
    x: 1,
    y: 2,
    elapsed: 0,
  });
  const pending = state.pendingEffects.get(200);
  assert.ok(pending);
  assert.equal(pending.layer.children.length, 1);
});

// --- Movies ---------------------------------------------------------------

test('siglusLoadMovie: only <name>.omv is resolved (native 0x61db90), open receives source/signal/loop', async (t) => {
  installDom(t);
  const omvSource = {size: 3, read: async () => new Uint8Array(3)};
  const opened = [];
  t.mock.method(SiglusOmvPlayback, 'open', async (source, signal, loop) => {
    opened.push([source, signal, loop]);
    return {fake: true};
  });
  const state = makeState({files: new Map([['mov/clip', omvSource]])});
  await assert.rejects(siglusLoadMovie(state, 'CLIP', true), /Missing Siglus OMV CLIP/);
  state.files.set('mov/clip.omv', omvSource);
  const movie = await siglusLoadMovie(state, 'CLIP', true);
  assert.deepEqual(movie, {fake: true});
  assert.equal(opened.length, 1);
  assert.equal(opened[0][0], omvSource);
  assert.equal(opened[0][1], state.signal);
  assert.equal(opened[0][2], true);
});

test('siglusPreloadMovie/OpenMovie/Clear: single speculative load, consumption, mismatch, failure cleanup', async (t) => {
  installDom(t);
  let opens = 0;
  let closes = 0;
  let pending;
  const movie = {close: () => closes++};
  const state = makeState({
    loadMovie: () => {
      opens++;
      return pending.promise;
    },
  });
  pending = Promise.withResolvers();
  const prepare = siglusPreloadMovie(state, 'clip', true);
  const duplicate = siglusPreloadMovie(state, 'other', true);
  assert.equal(opens, 1, 'second preload ignored while one is pending');
  assert.equal(state.preloadedMovie.name, 'clip');
  const requested = siglusOpenMovie(state, 'CLIP', true);
  pending.resolve(movie);
  assert.equal(await requested, movie);
  await prepare;
  await duplicate;
  assert.equal(state.preloadedMovie, undefined, 'matching open consumes the preload');
  siglusClearPreloadedMovie(state);
  assert.equal(closes, 0, 'consumed movie is not closed by clear');

  // Mismatched loop does not consume.
  pending = Promise.withResolvers();
  const prepare2 = siglusPreloadMovie(state, 'clip', false);
  const direct = siglusOpenMovie(state, 'clip', true);
  pending.resolve(movie);
  assert.equal(await direct, movie);
  await prepare2;
  assert.equal(state.preloadedMovie.name, 'clip', 'loop mismatch leaves the preload in place');
  siglusClearPreloadedMovie(state);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(closes, 1, 'clear closes the still-pending movie once resolved');

  // Failed speculative load clears its entry and rethrows.
  pending = Promise.withResolvers();
  const failing = siglusPreloadMovie(state, 'bad', true);
  pending.reject(new Error('boom'));
  await assert.rejects(failing, /boom/);
  assert.equal(state.preloadedMovie, undefined);
});

test('preload/open via prototype .call with an own loadMovie stub (existing graphics-suite shape)', async (t) => {
  installDom(t);
  let opens = 0;
  const loaded = Promise.withResolvers();
  const movie = {close() {}};
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    loadMovie() {
      opens++;
      return loaded.promise;
    },
  });
  const prepare = display.preloadMovie('clip', true);
  const requested = display.openMovie('CLIP', true);
  loaded.resolve(movie);
  assert.equal(await requested, movie);
  await prepare;
  assert.equal(opens, 1);
});

test('siglusStageMovieEffect: scaled canvas, layer clamped at 0, restore/connect/play order, failure closes', async (t) => {
  installDom(t);
  const order = [];
  const movie = {
    width: 200,
    height: 100,
    elapsed: 9,
    restoreFrame: async (elapsed) => order.push(['restore', elapsed]),
    connect: () => order.push(['connect']),
    play: () => order.push(['play']),
    close: () => order.push(['close']),
  };
  const previousLayer = new FakeEl('div');
  const state = makeState({
    openMovie: async () => movie,
    pendingEffects: new Map([
      [5, {checkpoint: {slot: 5}, layer: previousLayer, animations: [fakeAnimation()]}],
    ]),
  });
  await siglusStageMovieEffect(state, {
    slot: 5,
    name: 'op',
    layer: -3,
    scale: [500, 2000],
    loop: true,
    elapsed: 33,
  });
  const staged = state.pendingEffects.get(5);
  assert.equal(staged.movie, movie);
  assert.equal(staged.layer.style.zIndex, '0', 'negative layer clamps to 0');
  const canvas = staged.layer.children[0];
  assert.equal(canvas.width, 200);
  assert.equal(canvas.height, 100);
  assert.match(canvas.style.cssText, /width:100px;height:200px/);
  assert.deepEqual(order, [['restore', 33], ['connect'], ['play']]);
  assert.equal(previousLayer._parent, null, 'previous pending effect removed');

  const badMovie = {
    width: 10,
    height: 10,
    elapsed: 0,
    restoreFrame: async () => {
      throw new Error('decode');
    },
    connect() {},
    play() {},
    close: () => order.push(['close-bad']),
  };
  state.openMovie = async () => badMovie;
  await assert.rejects(
    siglusStageMovieEffect(state, {
      slot: 6,
      name: 'x',
      layer: 1,
      scale: [1000, 1000],
      loop: false,
      elapsed: 0,
    }),
    /decode/,
  );
  assert.ok(order.some(([n]) => n === 'close-bad'));
  assert.equal(state.pendingEffects.has(6), false);
});

// --- Rectangle / fade / retire / save -------------------------------------

function geometryEffect(slot, layer = 0) {
  return {geometry: {slot, layer, rectangles: [[1, 2, 3, 4]], rgba: [10, 20, 30, 128]}};
}

test('siglusStageRectangleEffect replaces pending; fadeStageEffects spares rectangles; retire range is end-exclusive', async (t) => {
  installDom(t);
  const endCalls = [];
  const ganAnim = fakeAnimation();
  const state = makeState({
    endLayerEffects: () => endCalls.push(1),
    activeEffects: new Map([
      [200, geometryEffect(200)],
      [201, {checkpoint: {slot: 201}, layer: new FakeEl('div'), animations: [ganAnim]}],
      [202, {checkpoint: {slot: 202}, layer: new FakeEl('div'), movie: {close() {}}}],
    ]),
  });
  siglusStageRectangleEffect(state, {slot: 300, layer: 2, rectangles: [], rgba: [0, 0, 0, 255]});
  assert.ok(state.pendingEffects.has(300));
  siglusFadeStageEffects(state);
  assert.equal(endCalls.length, 1);
  assert.equal(state.pendingEffects.get(201), null);
  assert.equal(state.pendingEffects.get(202), null);
  assert.equal(state.pendingEffects.has(200), false, 'rectangle effects are not faded');

  const retireState = makeState({
    activeEffects: new Map([
      [10, geometryEffect(10)],
      [11, geometryEffect(11)],
      [12, geometryEffect(12)],
    ]),
  });
  siglusRetireStageEffects(retireState, 10, 2);
  assert.equal(retireState.pendingEffects.get(10), null);
  assert.equal(retireState.pendingEffects.get(11), null);
  assert.equal(retireState.pendingEffects.has(12), false, 'end slot is exclusive');
});

test('siglusSaveRectangle/Movie/Gans: retire flag, movie elapsed override, looping GAN modulo', () => {
  const state = makeState({
    activeEffects: new Map([
      [200, geometryEffect(200)],
      [
        201,
        {
          checkpoint: {
            slot: 201,
            name: 'm',
            layer: 0,
            scale: [1000, 1000],
            loop: false,
            elapsed: 1,
          },
          layer: new FakeEl('div'),
          movie: {elapsed: 77, close() {}},
        },
      ],
      [
        202,
        {
          checkpoint: {slot: 202, name: 'g', sequence: 0, loop: true, x: 0, y: 0, elapsed: 0},
          layer: new FakeEl('div'),
          animations: [fakeAnimation(250, 100)],
        },
      ],
      [
        203,
        {
          checkpoint: {slot: 203, name: 'g2', sequence: 0, loop: false, x: 0, y: 0, elapsed: 0},
          layer: new FakeEl('div'),
          animations: [fakeAnimation(250, 100)],
        },
      ],
    ]),
    pendingEffects: new Map([[200, null]]),
  });
  assert.deepEqual(siglusSaveRectangleEffects(state), [
    {slot: 200, layer: 0, rectangles: [[1, 2, 3, 4]], rgba: [10, 20, 30, 128], retire: true},
  ]);
  assert.equal(siglusSaveMovieEffects(state)[0].elapsed, 77);
  const gans = siglusSaveGans(state);
  assert.equal(gans[0].elapsed, 50, 'looping GAN elapsed wraps modulo duration');
  assert.equal(gans[1].elapsed, 250, 'non-looping GAN elapsed is not wrapped');

  const empty = makeState();
  assert.equal(siglusSaveRectangleEffects(empty), undefined);
  assert.equal(siglusSaveMovieEffects(empty), undefined);
  assert.equal(siglusSaveGans(empty), undefined);
});

// --- apply / remove / clear ------------------------------------------------

test('siglusApplyStageEffectChanges: promotion, outgoing retention, removal without outgoing, pending cleared', (t) => {
  installDom(t);
  const incoming = new FakeEl('div');
  const outgoing = new FakeEl('div');
  const oldLayer = new FakeEl('div');
  outgoing.append(oldLayer);
  const oldAnim = fakeAnimation();
  const newLayer = new FakeEl('div');
  const newEffect = {checkpoint: {slot: 1}, layer: newLayer, animations: [fakeAnimation()]};
  const state = makeState({
    activeEffects: new Map([[1, {checkpoint: {slot: 1}, layer: oldLayer, animations: [oldAnim]}]]),
    pendingEffects: new Map([
      [1, newEffect],
      [2, null],
      [3, geometryEffect(3)],
    ]),
  });
  state.activeEffects.set(2, {
    checkpoint: {slot: 2},
    layer: new FakeEl('div'),
    animations: [fakeAnimation()],
  });
  siglusApplyStageEffectChanges(state, incoming, outgoing);
  assert.equal(
    oldLayer._parent,
    outgoing,
    'retired layer stays on the outgoing page during a wipe',
  );
  assert.equal(oldAnim.cancelled, false);
  assert.equal(state.activeEffects.get(1), newEffect);
  assert.equal(newLayer._parent, incoming);
  assert.equal(state.activeEffects.has(2), false, 'null pending retires the slot');
  assert.ok(state.activeEffects.has(3), 'rectangle geometry promoted without a layer append');
  assert.equal(state.pendingEffects.size, 0);

  // Without outgoing, the previous effect is removed (animations cancelled).
  const anim2 = fakeAnimation();
  const layer2 = new FakeEl('div');
  const state2 = makeState({
    activeEffects: new Map([[1, {checkpoint: {slot: 1}, layer: layer2, animations: [anim2]}]]),
    pendingEffects: new Map([[1, null]]),
  });
  siglusApplyStageEffectChanges(state2, incoming);
  assert.equal(anim2.cancelled, true);
  assert.equal(state2.activeEffects.has(1), false);
});

test('siglusRemoveStageEffect / siglusClearStageEffects: movie close, animation cancel, layer + rect group removal', (t) => {
  installDom(t);
  let closed = 0;
  const movieLayer = new FakeEl('div');
  siglusRemoveStageEffect(makeState(), {
    checkpoint: {slot: 1},
    layer: movieLayer,
    movie: {close: () => closed++},
  });
  assert.equal(closed, 1);
  assert.equal(movieLayer._parent, null);
  siglusRemoveStageEffect(makeState(), geometryEffect(9));

  const group = new FakeEl('div');
  group.dataset.siglusStageRects = '200';
  const state = makeState({
    activeEffects: new Map([[200, geometryEffect(200)]]),
    pendingEffects: new Map([
      [201, {checkpoint: {slot: 201}, layer: new FakeEl('div'), animations: [fakeAnimation()]}],
    ]),
  });
  state.layers.append(group);
  siglusClearStageEffects(state);
  assert.equal(state.activeEffects.size, 0);
  assert.equal(state.pendingEffects.size, 0);
  assert.equal(group._parent, null, 'mounted rectangle groups removed from the layers root');
});

// --- placeStageRectangles --------------------------------------------------

test('siglusPlaceStageRectangles: layer/slot sort, alpha scaling, stale removal, cover prepend vs cast insert', (t) => {
  installDom(t);
  const cast = new FakeEl('div');
  const page = new FakeEl('div');
  const stale = new FakeEl('div');
  stale.dataset.siglusStageRects = '99';
  page.append(stale, cast);
  const state = makeState({
    activeEffects: new Map([
      [201, {geometry: {slot: 201, layer: 5, rectangles: [[1, 1, 2, 2]], rgba: [1, 2, 3, 255]}}],
      [200, {geometry: {slot: 200, layer: 5, rectangles: [[3, 4, 5, 6]], rgba: [10, 20, 30, 128]}}],
      [199, {geometry: {slot: 199, layer: 1, rectangles: [], rgba: [0, 0, 0, 0]}}],
    ]),
  });
  siglusPlaceStageRectangles(state, page, cast);
  assert.equal(stale._parent, null);
  const groups = page.children.filter((c) => c.dataset.siglusStageRects !== undefined);
  assert.deepEqual(
    groups.map((g) => g.dataset.siglusStageRects),
    ['199', '200', '201'],
  );
  assert.equal(page.children.at(-1), cast, 'groups inserted before the cast on a normal page');
  const rect = groups[1].children[0];
  assert.equal(rect.style.backgroundColor, 'rgba(10, 20, 30, 0.5019607843137255)');
  assert.match(rect.style.cssText, /left:3px;top:4px;width:5px;height:6px/);

  const coverPage = new FakeEl('div');
  coverPage.dataset.siglusSceneCover = '';
  const existing = new FakeEl('div');
  coverPage.append(existing);
  siglusPlaceStageRectangles(state, coverPage);
  assert.equal(
    coverPage.children[0].dataset.siglusStageRects,
    '199',
    'scene-cover page prepends groups',
  );
});

// --- loadStageEffects ------------------------------------------------------

test('siglusLoadStageEffects: gans, movies, rectangles, apply, place, retire ordering (stubbed leaves)', async (t) => {
  installDom(t);
  const order = [];
  const state = makeState({
    background: new FakeEl('div'),
    stageGan: async () => order.push('gan'),
    stageMovieEffect: async () => order.push('movie'),
    stageRectangleEffect: () => order.push('rect'),
    applyStageEffectChanges: () => order.push('apply'),
    placeStageRectangles: () => order.push('place'),
    retireStageEffects: (slot, count) => order.push(['retire', slot, count]),
  });
  await siglusLoadStageEffects(
    state,
    [{slot: 200, name: 'g', sequence: 0, loop: false, x: 0, y: 0, elapsed: 0}],
    [{slot: 201, name: 'm', layer: 0, scale: [1000, 1000], loop: false, elapsed: 0}],
    [
      {slot: 202, layer: 0, rectangles: [], rgba: [0, 0, 0, 255], retire: true},
      {slot: 203, layer: 0, rectangles: [], rgba: [0, 0, 0, 255]},
    ],
  );
  assert.deepEqual(order, ['gan', 'movie', 'rect', 'rect', 'apply', 'place', ['retire', 202, 1]]);
});

test('siglusLoadStageEffects with real leaves: rectangles applied, placed on background, flagged retired', async (t) => {
  installDom(t);
  const state = makeState();
  const background = new FakeEl('div');
  state.background = background;
  await siglusLoadStageEffects(
    state,
    [],
    [],
    [{slot: 210, layer: 1, rectangles: [[0, 0, 5, 5]], rgba: [9, 8, 7, 255], retire: true}],
  );
  assert.ok(state.activeEffects.has(210));
  assert.equal(
    state.pendingEffects.get(210),
    null,
    'retire flag queues retirement after placement',
  );
  assert.ok(background.children.some((c) => c.dataset.siglusStageRects === '210'));
});

// --- present / replace / fan wipe -----------------------------------------

test('siglusPresentStage: styles, cast wrapper, retired removal in finally, effect re-parenting', async (t) => {
  installDom(t);
  const previous = new FakeEl('div');
  const next = new FakeEl('div');
  const character = new FakeEl('div');
  const oldAnim = fakeAnimation();
  const oldLayer = new FakeEl('div');
  const newLayer = new FakeEl('div');
  const state = makeState({
    background: previous,
    activeEffects: new Map([[1, {checkpoint: {slot: 1}, layer: oldLayer, animations: [oldAnim]}]]),
    pendingEffects: new Map([
      [1, {checkpoint: {slot: 1}, layer: newLayer, animations: [fakeAnimation()]}],
    ]),
    replaceLayer: async () => {},
  });
  state.cast.style.cssText = 'position:absolute;inset:0';
  state.stageContent.append(state.layers, state.cast, state.effect);
  await siglusPresentStage(state, next, [character], 100);
  assert.equal(next.style.backgroundColor, 'black');
  assert.equal(next.style.isolation, 'isolate');
  assert.equal(oldAnim.cancelled, true, 'retired animation cancelled after the wipe');
  assert.equal(oldLayer._parent, null, 'retired layer removed in finally');
  assert.equal(state.cast.children[0], character, 'cast restored from the wrapper');
  assert.equal(character._parent, state.cast);
  assert.equal(
    newLayer._parent,
    state.effect,
    'promoted effect layers re-parented to the effect root',
  );
  assert.equal(state.cast.inert, false);
});

test('siglusReplaceLayer duration 0: inert previous, background set, mount callback, refresh+hover, removal', async (t) => {
  installDom(t);
  const old = new FakeEl('div');
  const next = new FakeEl('div');
  const state = makeState({background: old});
  state.layers.append(old);
  let mounted = 0;
  await siglusReplaceLayer(state, next, 0, undefined, 0, 0, () => mounted++);
  assert.equal(state.layers.children[0], next);
  assert.equal(state.background, next);
  assert.equal(old._parent, null);
  assert.equal(old.inert, true);
  assert.equal(mounted, 1);
  assert.deepEqual(
    state.calls.filter(([n]) => n === 'refreshRanged' || n === 'syncHover').map(([n]) => n),
    ['refreshRanged', 'syncHover'],
  );
});

test('siglusReplaceLayer crossfade: black backdrop during fade, cleared after; fan delegates to animateFanWipe', async (t) => {
  installDom(t);
  const next = new FakeEl('div');
  let finishFade;
  const fadeAnim = {
    currentTime: 0,
    playState: 'running',
    finished: new Promise((resolve) => (finishFade = resolve)),
    cancel() {},
    finish() {},
  };
  next.animateImpl = () => fadeAnim;
  const state = makeState();
  const done = siglusReplaceLayer(state, next, 250);
  await Promise.resolve();
  assert.equal(state.wipe, fadeAnim);
  assert.equal(state.activeWipeLayer, next);
  assert.equal(next.style.backgroundColor, 'black');
  assert.equal(next.style.isolation, 'isolate');
  finishFade();
  await done;
  assert.equal(state.wipe, undefined);
  assert.equal(state.activeWipeLayer, undefined);
  assert.equal(next.style.backgroundColor, undefined, 'temporary backdrop bg removed');

  const order = [];
  const fanState = makeState({
    animateFanWipe: async () => order.push('fan'),
  });
  await siglusReplaceLayer(
    fanState,
    new FakeEl('div'),
    100,
    {softness: 5, quadrant: 1, reverse: false},
    0,
    0,
    () => order.push('mounted'),
  );
  assert.deepEqual(order, ['mounted', 'fan'], 'wipe-mount callback fires before the fan animation');
});

test('siglusAnimateFanWipe: raster cache by quadrant/reverse, slope from softness, cleanup', async (t) => {
  installDom(t);
  const state = makeState();
  const layer = new FakeEl('div');
  const fan = {softness: 5, quadrant: 2, reverse: true};
  await siglusAnimateFanWipe(state, layer, 200, fan, 0, 0);
  const svg = state.stage.children.at(-1);
  assert.equal(svg, undefined, 'temporary SVG mask removed after the wipe');
  assert.equal(state.fanMaskUrls.get(5), 'data:fake', 'cache key is quadrant*2+reverse');
  assert.equal(layer.style.maskImage, undefined);
  assert.equal(state.wipe, undefined);

  // Custom mask values take the WeakMap path instead.
  const custom = {softness: 1, width: 2, height: 2, values: new Uint8Array([0, 85, 170, 255])};
  await siglusAnimateFanWipe(state, layer, 100, custom, 0, 0);
  assert.equal(state.wipeMaskUrlCache.get(custom), 'data:fake');
});

test('siglusFinishWipe: wipeAnimations first, then the single wipe, else false', () => {
  const running = {
    playState: 'running',
    finish() {
      this.playState = 'finished';
    },
  };
  const state = makeState({
    wipeAnimations: [running],
    wipe: {
      playState: 'running',
      finish() {
        this.finished = true;
      },
    },
  });
  assert.equal(siglusFinishWipe(state), true);
  assert.equal(running.playState, 'finished');
  assert.equal(state.wipe.finished, undefined, 'single wipe untouched when the list finished');
  const state2 = makeState({
    wipeAnimations: [],
    wipe: {
      playState: 'running',
      finish() {
        this.finished = true;
      },
    },
  });
  assert.equal(siglusFinishWipe(state2), true);
  assert.equal(state2.wipe.finished, true);
  assert.equal(siglusFinishWipe(makeState({wipeAnimations: []})), false);
});

test('siglusCopyStageLayer clones canvases with drawn bitmaps and computed transform; finishCastTransition awaits', async (t) => {
  installDom(t);
  const layer = new FakeEl('div');
  const canvas = new FakeEl('canvas');
  canvas.width = 4;
  canvas.height = 3;
  canvas._computedTransform = 'translateX(9px)';
  layer.append(canvas);
  const copy = siglusCopyStageLayer(makeState(), layer);
  assert.notEqual(copy, layer);
  assert.equal(copy.children[0].tagName, 'CANVAS');
  assert.deepEqual(copy.children[0].getContext().draws[0][0], canvas);
  assert.equal(copy.children[0].style.transform, 'translateX(9px)');

  let wipeFinished = 0;
  const transitionState = makeState({
    finishWipe: () => wipeFinished++,
    castTransition: Promise.resolve(),
  });
  await siglusFinishCastTransition(transitionState);
  assert.equal(wipeFinished, 1);
  transitionState.finishWipe = () => wipeFinished++;
  transitionState.castTransition = undefined;
  await siglusFinishCastTransition(transitionState);
  assert.equal(wipeFinished, 1, 'no transition: wipe untouched');
});

// --- setBackground / backgroundLayer ---------------------------------------

test('siglusSetBackground: generation bump, cover flag, plain replace path, root datasets', async (t) => {
  installDom(t);
  const next = new FakeEl('div');
  const order = [];
  const state = makeState({
    stageGeneration: 5,
    finishCastTransition: async () => order.push('finishCast'),
    backgroundLayer: async () => {
      order.push('bg');
      return next;
    },
    placeStageRectangles: () => order.push('place'),
    replaceLayer: async () => order.push('replace'),
  });
  await siglusSetBackground(state, 'bg1', 0, undefined, false, true);
  assert.equal(state.stageGeneration, 6);
  assert.equal(next.dataset.siglusSceneCover, '');
  assert.deepEqual(order, ['finishCast', 'bg', 'place', 'replace']);
  assert.deepEqual(state.root.dataset, {background: 'bg1', phase: 'scene'});
});

test('siglusSetBackground: superseded generation aborts; pending effects take the presentStage path', async (t) => {
  installDom(t);
  const next = new FakeEl('div');
  const state = makeState({
    stageGeneration: 0,
    backgroundLayer: async () => {
      state.stageGeneration++;
      return next;
    },
    replaceLayer: async () => {
      throw new Error('must not replace');
    },
    placeStageRectangles: () => {
      throw new Error('must not place');
    },
  });
  await siglusSetBackground(state, 'bg', 0);
  assert.equal(state.root.dataset.background, undefined);

  const presented = [];
  const copied = new FakeEl('div');
  copied.append(new FakeEl('div'));
  const castChild = new FakeEl('div');
  const state2 = makeState({
    pendingEffects: new Map([[1, null]]),
    backgroundLayer: async () => next,
    copyStageLayer: () => copied,
    presentStage: async (_next, cast) => presented.push(cast),
  });
  state2.cast.append(castChild);
  await siglusSetBackground(state2, 'bg2', 0);
  assert.equal(presented.length, 1);
  assert.equal(presented[0].length, 1, 'current cast children carried onto the new page');

  // clearCast drops the carried cast.
  presented.length = 0;
  await siglusSetBackground(state2, 'bg3', 0, undefined, true);
  assert.deepEqual(presented[0], []);
});

test('siglusBackgroundLayer: sized node at origin, pan keyframes with default/explicit scale and delay', async (t) => {
  installDom(t);
  const state = makeState();
  const plain = await siglusBackgroundLayer(state, {name: 'bg'}, 0);
  const node = plain.children[0];
  assert.equal(node._graphic.name, 'bg');
  assert.equal(node.style.width, '800px');
  assert.equal(node.style.height, '600px');
  assert.equal(node.style.left, '0');

  const panned = await siglusBackgroundLayer(
    state,
    {
      name: 'bg',
      pan: {from: [0, 0], to: [100, 50], time: 900},
    },
    250,
  );
  const panNode = panned.children[0];
  assert.equal(panNode.animations.length, 1);
  assert.deepEqual(panNode.animations[0].keyframes.transform, [
    'translate(0px,0px) scale(1.5)',
    'translate(100px,50px) scale(1.5)',
  ]);
  assert.deepEqual(panNode.animations[0].options, {duration: 900, fill: 'both', delay: 250});
});

// --- showCast --------------------------------------------------------------

test('siglusShowCast: invalid name throws; default placement, medium fallback, sorting, root dataset', async (t) => {
  installDom(t);
  const faces = [];
  const state = makeState({
    files: new Map([['g00/bs2_ab01_0101.g00', {}]]),
    spriteFace: async (prefix, actor, pose, expression) => {
      faces.push([prefix, actor, pose, expression]);
      return graphicStub('face');
    },
  });
  await assert.rejects(
    siglusShowCast(state, [{name: 'bogus-name!', costume: '01'}], 0),
    /Invalid Siglus sprite/,
  );
  await siglusShowCast(
    state,
    [
      {name: 'ab0102', costume: '03', drawOrder: [5, 0]},
      {name: 'cd0203', costume: '01'},
    ],
    0,
  );
  const bodies = state.cast.children.map((c) => c.dataset.siglusCastBody);
  // Sorted by drawOrder: the default [0, index] sprite comes first.
  assert.deepEqual(bodies, ['bs2_cd010201', 'bs2_ab030101']);
  assert.ok(state.calls.some(([n, name]) => n === 'graphic'));
  // Default placement uses the sprite's own index: cd is index 1 (2/3 across).
  assert.match(state.cast.children[0].style.cssText, /left:533\.3333333333334px;top:192px/);
  assert.match(state.cast.children[1].style.cssText, /left:266\.6666666666667px;top:192px/);
  assert.equal(state.root.dataset.cast, 'ab0102,cd0203');

  // bs3_ request falls back to the bs2_ medium body when only it exists.
  const mediumState = makeState({
    files: new Map([['g00/bs2_ab030101.g00', {}]]),
    spriteFace: async (prefix) => {
      faces.push(['medium', prefix]);
      return graphicStub('face');
    },
  });
  await siglusShowCast(mediumState, [{name: 'bs3_ab0102', costume: '03'}], 0);
  assert.equal(mediumState.cast.children[0].dataset.siglusCastBody, 'bs2_ab030101');
  assert.deepEqual(faces.at(-1), ['medium', 'bs2_']);
});

test('siglusShowCast publish path requires pending effects; without them cast is replaced directly', async (t) => {
  installDom(t);
  const presented = [];
  const state = makeState({
    pendingEffects: new Map(),
    spriteFace: async () => graphicStub('face'),
    presentStage: async (...args) => presented.push(args),
    backgroundLayer: async () => new FakeEl('div'),
  });
  await siglusShowCast(state, [{name: 'ab0102', costume: '01'}], 0, true, {name: 'backdrop1'});
  assert.equal(presented.length, 0, 'publish without pending effects does not present');
  assert.equal(state.cast.children.length, 1);
  assert.equal(state.root.dataset.background, undefined);

  state.pendingEffects.set(200, null);
  await siglusShowCast(state, [{name: 'ab0102', costume: '01'}], 0, true, {name: 'backdrop1'});
  assert.equal(presented.length, 1);
  assert.equal(state.root.dataset.background, 'backdrop1');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(state.castTransition, undefined, 'cast transition cleared after completion');
});

test('siglusShowCast duration>0 crossfades outgoing cast wrappers when not publishing', async (t) => {
  installDom(t);
  const state = makeState({spriteFace: async () => graphicStub('face')});
  const existing = new FakeEl('div');
  state.cast.append(existing);
  await siglusShowCast(state, [{name: 'ab0102', costume: '01'}], 300);
  assert.equal(state.cast.children.length, 2, 'outgoing + incoming wrappers during the fade');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(state.cast.children.length, 1, 'incoming children promoted after finished');
  assert.notEqual(state.cast.children[0], existing);
});

// --- Screen effects --------------------------------------------------------

test('siglusSetScreenEffect: affectAll target routing, other-root clearing, previous stop, tint hidden', async (t) => {
  installDom(t);
  const applied = [];
  let stops = 0;
  const state = makeState({
    stopScreenEffect: () => stops++,
    renderScreenEffect: (effectState, apply) => {
      applied.push(effectState);
      apply('url(#x)', '3px 4px');
      return () => {
        stops += 10;
      };
    },
  });
  state.effectTint.style.display = 'block';
  state.sceneLayers.style.filter = 'sepia(1)';
  state.stageContent.style.translate = '9px 9px';
  siglusSetScreenEffect(state, {affectAll: true});
  assert.equal(stops, 1);
  assert.equal(state.effectTint.style.display, 'none');
  assert.equal(state.sceneLayers.style.filter, 'url(#x)');
  assert.equal(state.sceneLayers.style.translate, '3px 4px');
  assert.equal(state.stageContent.style.filter, '');
  assert.equal(state.stageContent.style.translate, '');

  siglusSetScreenEffect(state, {});
  assert.equal(stops, 11, 'previous render stop invoked');
  assert.equal(state.stageContent.style.filter, 'url(#x)', 'no affectAll targets stageContent');
  assert.equal(state.sceneLayers.style.filter, '');
});

test('siglusRenderScreenEffect static path: translation only, and prototype .call({}) bare receiver', async (t) => {
  installDom(t);
  const applied = [];
  const stop = siglusRenderScreenEffect(makeState(), {x: 7, y: -2}, (filter, translate) =>
    applied.push([filter, translate]),
  );
  assert.deepEqual(applied, [['', '7px -2px']]);
  stop();

  const bareApplied = [];
  SiglusDisplay.prototype.renderScreenEffect.call({}, {x: 5}, (_f, x) => bareApplied.push(x));
  assert.deepEqual(bareApplied, ['5px 0px']);
});

test('siglusRenderScreenEffect: delayed instantaneous move holds start until deadline (events path)', async (t) => {
  installDom(t);
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const state = makeState();
  const positions = [];
  const effect = {
    x: 20,
    events: new Map([
      [
        0,
        {mode: 0, from: 7, target: 20, duration: 0, delay: 500, easing: 0, started: 0, endAt: 500},
      ],
    ]),
  };
  siglusRenderScreenEffect(state, effect, (_f, x) => positions.push(x));
  now = 500;
  siglusRenderScreenEffect(state, effect, (_f, x) => positions.push(x));
  assert.deepEqual(positions, ['7px 0px', '20px 0px']);
});

test('siglusRenderScreenEffect: animated color bytes wrap at 0xff (native movzx at 0x61fd9c)', async (t) => {
  installDom(t);
  t.mock.method(performance, 'now', () => 0);
  const state = makeState({colorFilterCache: new Map()});
  const filters = [];
  const effect = {
    colorRate: 255,
    events: new Map([
      // Delayed mode-0 event: t<0 in the evaluator (0x5d3d40) yields `from`, so 300 wraps to 44.
      [
        7,
        {
          mode: 0,
          from: 300,
          target: 300,
          duration: 0,
          delay: 500,
          easing: 0,
          started: 0,
          endAt: 500,
        },
      ],
      [
        10,
        {
          mode: 0,
          from: 255,
          target: 255,
          duration: 0,
          delay: 500,
          easing: 0,
          started: 0,
          endAt: 500,
        },
      ],
    ]),
  };
  const stop = siglusRenderScreenEffect(state, effect, (filter) => filters.push(filter));
  assert.ok(filters[0].startsWith('url(#siglus-screen-fx-'));
  const defs = state.colorFilterSvg.firstElementChild;
  const filterEl = defs.children.at(-1);
  const matrix = filterEl.children[0].getAttribute('values');
  // colorR wraps 300 -> 44; with colorRate 255 the red bias is 44/255.
  assert.match(matrix, /\b0\.1725\b/);
  stop();
});

test('siglusRenderScreenEffect static color path uses the SVG color-matrix filter URL', async (t) => {
  installDom(t);
  const filters = [];
  siglusRenderScreenEffect(
    makeState({colorFilterCache: new Map()}),
    {addR: 40, addG: 20},
    (filter) => filters.push(filter),
  );
  assert.ok(filters[0].startsWith('url(#siglus-cm-'), `got ${filters[0]}`);
});

// --- Display getters --------------------------------------------------------

test('SiglusDisplay getters hasStageEffectChanges / sceneCovered read stage state through prototype receivers', () => {
  const withPending = Object.assign(Object.create(SiglusDisplay.prototype), {
    pendingEffects: new Map([[200, null]]),
    background: undefined,
  });
  assert.equal(withPending.hasStageEffectChanges, true);
  assert.equal(withPending.sceneCovered, false);
  const coveredPage = {hasAttribute: (name) => name === 'data-siglus-scene-cover'};
  withPending.pendingEffects = new Map();
  withPending.background = coveredPage;
  assert.equal(withPending.hasStageEffectChanges, false);
  assert.equal(withPending.sceneCovered, true);
});
