import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {SiglusDisplay} from '../dist/engines/siglus/display.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {
  siglusCompositeGraphic,
  siglusGraphic,
  siglusNumberGraphic,
  siglusRememberComposite,
  siglusRememberGraphic,
  siglusResource,
} from '../dist/engines/siglus/display-graphics.js';
import {
  siglusAnimateFanWipe,
  siglusApplyStageEffectChanges,
  siglusClearPreloadedMovie,
  siglusClearStageEffects,
  siglusFinishWipe,
  siglusOpenMovie,
  siglusPlaceStageRectangles,
  siglusPreloadMovie,
  siglusReplaceLayer,
  siglusSetBackground,
  siglusShowCast,
  siglusStageGan,
  siglusStageMovieEffect,
  siglusStageRectangleEffect,
} from '../dist/engines/siglus/display-stage.js';
import {siglusUpdateWaitIcon} from '../dist/engines/siglus/display-mwnd.js';
import {siglusWireDisplayInput} from '../dist/engines/siglus/display-input.js';
import {siglusReleaseUnusedObjectMovies} from '../dist/engines/siglus/object-media-commands.js';
import {resetSiglusButtonGroups} from '../dist/engines/siglus/button-groups.js';
import {
  addSiglusHistory,
  clearSiglusHistory,
  executeSiglusMsgbkCommand,
  siglusHistoryCapacity,
} from '../dist/engines/siglus/backlog-state.js';
import {siglusUpdateSlots} from '../dist/engines/siglus/save-restore.js';
import {siglusNewestSlot} from '../dist/engines/siglus/save-slots.js';
import {createSiglusMouseKeyState} from '../dist/engines/siglus/input-state.js';

// Phase 4 slice 07: long-session Siglus memory/cache/listener/animation
// lifecycle stress suite. Exercises the extracted display leaves and the
// SiglusDisplay/SiglusPlayer prototype delegates on plain receivers with
// signal-aware fake DOM nodes, a manual RAF queue, a fake interval clock
// and a frozen performance.now() -- no wall-clock assertions anywhere.
//
// Native lifecycle anchors (anemoi SiglusEngine.exe 1.1.141.3, sha256
// 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28,
// verified with /usr/bin/objdump -d --x86-asm-syntax=intel and pinned by
// the first test below):
// - EXCALL free leaf 0x5cb710 ends EXCALL frame actions (0x5cb590 helpers)
//   before clearing containers; player releaseSystemObjects mirrors it.
// - GAN tick 0x69243c: cmp dword ptr [esi+0xc],0 / jle frame-0 path.
// - Wipe progress 0x630f6c: cmp dword ptr [ecx+0x30],0 duration test.
// - G00BUF slot retention 0x5d1050 keeps the shared resource per slot.
// - OMV resolver 0x61db90 tries only '<name>.omv'.
// The hygiene fixes driven by this suite (signal-scoped stage listeners,
// dispose-time animation/movie/style cleanup) change no script-visible
// semantics; they only guarantee the already-documented teardown paths
// leave nothing registered, running, or open.

const flushMicrotasks = async (turns = 8) => {
  for (let i = 0; i < turns; i++) await Promise.resolve();
};

class FakeSignal {
  constructor() {
    this.aborted = false;
    this.reason = undefined;
    this.listeners = new Set();
  }
  addEventListener(type, fn, options) {
    if (type !== 'abort') return;
    if (this.aborted) return;
    const entry = {fn, once: Boolean(options?.once)};
    this.listeners.add(entry);
    fn._fakeSignalEntry = entry;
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

class FakeBitmap {
  constructor(width = 4, height = 3) {
    this.width = width;
    this.height = height;
    this.closeCount = 0;
  }
  close() {
    this.closeCount++;
  }
}

class FakeAnimation {
  constructor(owner, keyframes, options, registry) {
    this.owner = owner;
    this.keyframes = keyframes;
    this.options = options;
    this.currentTime = 0;
    this.startTime = 0;
    this.playState = 'running';
    this.cancelled = false;
    this.finishedFlag = false;
    this.effect = {getTiming: () => ({duration: options?.duration ?? 0})};
    this.finished = new Promise((resolve, reject) => {
      this._resolve = resolve;
      this._reject = reject;
    });
    // Mirror WAAPI: cancel() rejects `finished`. Attach a sink so fire-and-
    // forget animations (GAN loops) do not surface as unhandled rejections;
    // awaiters still observe the rejection.
    this.finished.catch(() => {});
    registry.push(this);
  }
  finish() {
    if (this.playState === 'finished') return;
    this.playState = 'finished';
    this.finishedFlag = true;
    this._resolve(undefined);
  }
  cancel() {
    if (this.playState === 'finished' && this.finishedFlag) return;
    this.cancelled = true;
    this.playState = 'idle';
    this._reject(new DOMException('Animation canceled', 'AbortError'));
  }
  pause() {
    if (this.playState === 'running') this.playState = 'paused';
  }
  play() {
    if (this.playState === 'paused') this.playState = 'running';
  }
}

function kebabToCamel(name) {
  return name.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
}

function makeStyle() {
  const style = {
    removeProperty(key) {
      delete style[kebabToCamel(key)];
      delete style[key];
    },
    setProperty(key, value) {
      style[kebabToCamel(key)] = String(value);
    },
  };
  return style;
}

function fakeContext(canvas) {
  return {
    canvas,
    fillStyle: '',
    strokeStyle: '',
    globalCompositeOperation: '',
    drawImage() {},
    fillRect() {},
    clearRect() {},
    putImageData() {},
    fillText() {},
    strokeText() {},
    save() {},
    restore() {},
    beginPath() {},
    rect() {},
    clip() {},
    measureText() {
      return {width: 10, alphabeticBaseline: 8};
    },
    createImageData: (width, height) => ({
      width,
      height,
      data: new Uint8ClampedArray(width * height * 4),
    }),
    getImageData: (_x, _y, width, height) => ({
      width,
      height,
      data: new Uint8ClampedArray(Math.max(0, width) * Math.max(0, height) * 4),
    }),
  };
}

class FakeEl {
  static registry = [];
  constructor(tag = 'div') {
    this.tagName = String(tag).toUpperCase();
    this.style = makeStyle();
    this.dataset = {};
    this.children = [];
    this._parent = null;
    this._attrs = {};
    this.ownerDocument = null;
    this.isFragment = tag === '#fragment';
    this.listeners = [];
    this.animations = [];
    this.inert = false;
    this.hidden = false;
    this.disabled = false;
    this.tabIndex = -1;
    this.width = 0;
    this.height = 0;
    this.textContent = '';
    this.offsetLeft = 0;
    this.offsetTop = 0;
    this.offsetWidth = 0;
    this.offsetHeight = 0;
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.clientHeight = 0;
    this.clientWidth = 0;
    this._rect = {left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600};
    this._ctx = null;
    this.captured = new Set();
    this.classList = {
      add: () => {},
      remove: () => {},
      toggle: () => {},
      contains: () => false,
    };
  }
  get parentElement() {
    return this._parent;
  }
  set parentElement(value) {
    this._parent = value;
  }
  get firstElementChild() {
    return this.children[0] ?? null;
  }
  get childElementCount() {
    return this.children.length;
  }
  get isConnected() {
    for (let at = this; at; at = at._parent) if (at._root) return true;
    return false;
  }
  toggleAttribute(name, force) {
    this.dataset[name] = force === false ? undefined : '';
    return force !== false;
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
  removeAttribute(key) {
    delete this._attrs[key];
  }
  _flatten(nodes) {
    const out = [];
    for (const node of nodes) {
      if (node?.isFragment) out.push(...node.children.splice(0));
      else if (typeof node === 'string') {
        const textNode = new FakeEl('#text');
        textNode.textContent = node;
        out.push(textNode);
      } else out.push(node);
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
    if (!ref || !this.children.includes(ref)) {
      this.children.push(...flat);
      return flat[0];
    }
    const index = this.children.indexOf(ref);
    this.children.splice(index, 0, ...flat);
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
      const [, name, val] = m;
      if (name === 'inert') return this.inert === true;
      const key = name.replace(/^data-/, '').replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      if (key in this.dataset && this.dataset[key] !== undefined)
        return val === undefined || String(this.dataset[key]) === val;
      return false;
    }
    const bracket = part.indexOf('[');
    if (bracket > 0)
      return this.matchesSimple(part.slice(0, bracket)) && this.matchesSimple(part.slice(bracket));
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
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  closest(selector) {
    for (let at = this; at; at = at._parent)
      if (selector.split(',').some((part) => at.matchesSimple(part))) return at;
    return null;
  }
  addEventListener(type, fn, options) {
    const signal = options?.signal;
    if (signal?.aborted) return;
    const entry = {type, fn, capture: Boolean(options?.capture), signal};
    if (signal) {
      entry._abort = () => this.removeEventListener(type, fn);
      signal.addEventListener('abort', entry._abort, {once: true});
    }
    this.listeners.push(entry);
  }
  removeEventListener(type, fn) {
    const index = this.listeners.findIndex((entry) => entry.type === type && entry.fn === fn);
    if (index < 0) return;
    const [entry] = this.listeners.splice(index, 1);
    if (entry.signal && entry._abort) {
      try {
        entry.signal.removeEventListener('abort', entry._abort);
      } catch {}
    }
  }
  listenerCount(type) {
    return type === undefined
      ? this.listeners.length
      : this.listeners.filter((entry) => entry.type === type).length;
  }
  fire(type, event = {}) {
    const ev = {
      type,
      target: this,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {},
      stopImmediatePropagation() {
        this._stop = true;
      },
      ...event,
    };
    for (const entry of [...this.listeners]) {
      if (entry.type !== type) continue;
      entry.fn(ev);
      if (ev._stop) break;
    }
    return ev;
  }
  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }
  setPointerCapture(id) {
    this.captured.add(id);
  }
  hasPointerCapture(id) {
    return this.captured.has(id);
  }
  getBoundingClientRect() {
    return this._rect;
  }
  getClientRects() {
    return [];
  }
  scrollBy() {}
  getAnimations(options) {
    const out = [...this.animations];
    if (options?.subtree)
      for (const child of this.children) out.push(...child.getAnimations(options));
    return out.filter((animation) => animation.playState !== 'idle');
  }
  animate(keyframes, options) {
    const animation = new FakeAnimation(this, keyframes, options, FakeEl.registry);
    this.animations.push(animation);
    return animation;
  }
  getContext() {
    this._ctx ??= fakeContext(this);
    return this._ctx;
  }
  toDataURL() {
    return 'data:fake';
  }
  toBlob(callback, type) {
    callback(new Blob([Uint8Array.of(9, 8, 7)], {type}));
  }
  cloneNode(deep) {
    const copy = new FakeEl(this.tagName.toLowerCase());
    copy.dataset = {...this.dataset};
    copy._attrs = {...this._attrs};
    Object.assign(copy.style, {...this.style});
    copy.width = this.width;
    copy.height = this.height;
    copy.id = this.id;
    copy.ownerDocument = this.ownerDocument;
    if (deep) for (const child of this.children) copy.append(child.cloneNode(true));
    return copy;
  }
}

class FakeCanvas extends FakeEl {
  constructor() {
    super('canvas');
  }
}

class FakeOffscreenCanvas {
  constructor(width = 0, height = 0) {
    this.width = width;
    this.height = height;
    this._ctx = null;
  }
  getContext() {
    this._ctx ??= fakeContext(this);
    return this._ctx;
  }
  transferToImageBitmap() {
    return new FakeBitmap(this.width, this.height);
  }
}

function fakeMovie() {
  return {
    width: 16,
    height: 8,
    elapsed: 0,
    closes: 0,
    plays: 0,
    connect() {},
    play() {
      this.plays++;
    },
    pause() {},
    close() {
      this.closes++;
    },
    async restoreFrame() {},
  };
}

function fakeGraphic(name = 'g', extras = {}) {
  return {
    name,
    width: 10,
    height: 8,
    x: 1,
    y: 2,
    centerX: 3,
    centerY: 4,
    image: {},
    ...extras,
  };
}

// Installs fake DOM/timer/RAF/clock globals for one test and restores them.
function installFakes(t) {
  FakeEl.registry.length = 0;
  const fakes = {
    now: 0,
    rafQueue: new Map(),
    nextRafId: 1,
    intervals: new Map(),
    nextIntervalId: 1,
    bitmaps: [],
    fontsDeleted: [],
  };
  const doc = Object.assign(new FakeEl('#document'), {
    activeElement: null,
    hidden: false,
    defaultView: null,
    timeline: {currentTime: 0},
    fonts: {
      add() {},
      delete(font) {
        fakes.fontsDeleted.push(font);
        return true;
      },
    },
    createElement: (tag) => {
      const el = tag === 'canvas' ? new FakeCanvas() : new FakeEl(tag);
      el.ownerDocument = doc;
      return el;
    },
    createElementNS: (_ns, name) => {
      const el = new FakeEl(name);
      el.ownerDocument = doc;
      return el;
    },
    createDocumentFragment: () => {
      const el = new FakeEl('#fragment');
      el.ownerDocument = doc;
      return el;
    },
    hasFocus: () => true,
    getSelection: () => ({isCollapsed: true, removeAllRanges() {}}),
    elementFromPoint: () => null,
    createRange: () => ({
      selectNode() {},
      getClientRects: () => [],
      getBoundingClientRect: () => ({left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0}),
    }),
  });
  doc.defaultView = Object.assign(new FakeEl('window'), {document: doc});
  doc.defaultView.ownerDocument = doc;
  const win = doc.defaultView;
  fakes.doc = doc;
  fakes.win = win;
  fakes.pumpRaf = (frames = 1) => {
    for (let i = 0; i < frames; i++) {
      const pending = [...fakes.rafQueue.values()];
      fakes.rafQueue.clear();
      for (const cb of pending) cb(fakes.now);
      if (!fakes.rafQueue.size) break;
    }
  };
  fakes.advanceNow = (ms) => {
    fakes.now += ms;
  };
  const previous = new Map();
  const set = (name, value) => {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
  };
  set('document', doc);
  set('HTMLCanvasElement', FakeCanvas);
  set('ImageBitmap', FakeBitmap);
  set('OffscreenCanvas', FakeOffscreenCanvas);
  set('createImageBitmap', async (source) => {
    const bitmap = new FakeBitmap(source?.width ?? 6, source?.height ?? 5);
    fakes.bitmaps.push(bitmap);
    return bitmap;
  });
  set('requestAnimationFrame', (cb) => {
    const id = fakes.nextRafId++;
    fakes.rafQueue.set(id, cb);
    return id;
  });
  set('cancelAnimationFrame', (id) => {
    fakes.rafQueue.delete(id);
  });
  set('setInterval', (cb, delay) => {
    const id = fakes.nextIntervalId++;
    fakes.intervals.set(id, {cb, delay});
    return id;
  });
  set('clearInterval', (id) => {
    fakes.intervals.delete(id);
  });
  set('performance', Object.assign(globalThis.performance ?? {}, {now: () => fakes.now}));
  set('getComputedStyle', (el) => ({
    transform: el?._computedTransform ?? '',
    visibility: 'visible',
    translate: el?.style?.translate ?? '',
    fontSize: '16px',
    fontWeight: '400',
    fontFamily: 'sans-serif',
    lineHeight: '20px',
  }));
  t.after(() => {
    for (const name of [...previous.keys()].reverse()) {
      const descriptor = previous.get(name);
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  return fakes;
}

function runningAnimations() {
  return FakeEl.registry.filter((animation) => animation.playState === 'running');
}

function byteSource(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return {size: data.length, read: async () => data};
}

function ganBytes(...words) {
  const bytes = new Uint8Array(words.length * 4);
  const view = new DataView(bytes.buffer);
  words.forEach((word, i) => view.setInt32(i * 4, word, true));
  return bytes;
}

// One sequence, timed frames (same authored fixture shape as the
// display-stage suite): total 362ms across patterns 5/7/0/100/255.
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

function makeGraphicsState(overrides = {}) {
  return {
    signal: new FakeSignal(),
    files: new Map(),
    config: new Map(),
    width: 200,
    height: 100,
    ...overrides,
  };
}

function makeStageState(overrides = {}) {
  const el = (tag = 'div') => {
    const node = tag === 'canvas' ? new FakeCanvas() : new FakeEl(tag);
    return node;
  };
  const state = {
    width: 800,
    height: 600,
    files: new Map(),
    signal: new FakeSignal(),
    stage: el(),
    sceneLayers: el(),
    stageContent: el(),
    layers: el(),
    cast: el(),
    effect: el(),
    effectTint: el(),
    root: {dataset: {}},
    preserveStageFocus(fn) {
      fn();
    },
    refreshRangedEffects() {},
    syncHoverAfterDomUpdate() {},
    graphic: async (name, pattern = 0) => fakeGraphic(name, {pattern}),
    objectGraphic: async (name, pattern = 0) => fakeGraphic(name, {pattern}),
    graphicCutCount: async () => 4,
    node(graphic) {
      const canvas = new FakeCanvas();
      canvas.width = graphic.width;
      canvas.height = graphic.height;
      canvas._graphic = graphic;
      return canvas;
    },
    ...overrides,
  };
  state.stage._root = true;
  state.sceneLayers._root = true;
  state.stageContent._parent = state.sceneLayers;
  state.layers._parent = state.stageContent;
  state.cast._parent = state.stageContent;
  state.effect._parent = state.stageContent;
  state.stageContent.children = [state.layers, state.cast, state.effect];
  state.sceneLayers.children = [state.stageContent];
  state.stage.append(state.sceneLayers);
  for (const node of [
    state.stage,
    state.sceneLayers,
    state.stageContent,
    state.layers,
    state.cast,
    state.effect,
  ]) {
    node.ownerDocument = globalThis.document;
  }
  return state;
}

// ---------------------------------------------------------------------------
// Native pins
// ---------------------------------------------------------------------------

test('memory-lifecycle: native lifecycle leaves pinned (PeImage)', (t) => {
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
  // GAN tick 0x69243c: cmp dword ptr [esi+0xc],0 ; jle frame-0 path.
  assert.deepEqual([...body(0x69243c, 6)], [0x83, 0x7e, 0x0c, 0x00, 0x7e, 0x57]);
  // Wipe progress 0x630f6c: cmp dword ptr [ecx+0x30],0.
  assert.deepEqual([...body(0x630f6c, 4)], [0x83, 0x79, 0x30, 0x00]);
  // EXCALL free leaf 0x5cb710 and G00BUF slot leaf 0x5d1050 prologues.
  assert.deepEqual([...body(0x5cb710, 3)], [0x55, 0x8b, 0xec]);
  assert.deepEqual([...body(0x5d1050, 3)], [0x55, 0x8b, 0xec]);
  // OMV resolver entry 0x61db90 (push ebx; mov ebx,esp).
  assert.deepEqual([...body(0x61db90, 2)], [0x53, 0x8b]);
});

// ---------------------------------------------------------------------------
// Graphic / composite / number / media LRU bounds
// ---------------------------------------------------------------------------

test('memory-lifecycle: graphic LRU stays bounded under 1000-entry churn and byte-cap pressure', (t) => {
  installFakes(t);
  const state = makeGraphicsState();
  for (let i = 0; i < 1000; i++)
    siglusRememberGraphic(state, `bg${i}`, fakeGraphic(`bg${i}`, {width: 10, height: 10}), 1);
  assert.ok(state.graphicCache.size <= 256, `graphic entries ${state.graphicCache.size} <= 256`);
  assert.equal(state.graphicCache.size, 256);
  let bytes = 0;
  for (const entry of state.graphicCache.values()) bytes += entry.bytes;
  assert.equal(state.graphicCacheBytes, bytes, 'byte accounting matches stored entries');
  assert.ok(
    state.graphicCache.has('bg999') && !state.graphicCache.has('bg0'),
    'oldest evicted first',
  );
  // Re-remembering a live key replaces in place without double counting.
  const keyCount = state.graphicCache.size;
  siglusRememberGraphic(state, 'bg999', fakeGraphic('bg999', {width: 10, height: 10}), 1);
  assert.equal(state.graphicCache.size, keyCount);
  assert.equal(state.graphicCacheBytes, bytes);
  // Byte cap: one oversized cel evicts everything older but is itself kept.
  siglusRememberGraphic(state, 'huge', fakeGraphic('huge', {width: 8000, height: 8000}), 1);
  assert.equal(state.graphicCache.size, 1);
  assert.ok(state.graphicCache.has('huge'));
});

test('memory-lifecycle: siglusGraphic dedups in-flight loads and closes late bitmaps on abort', async (t) => {
  const fakes = installFakes(t);
  const resource = {type: 3, count: 2, width: 1, height: 1, jpeg: () => Uint8Array.of(1)};
  let resourceCalls = 0;
  const state = makeGraphicsState({
    resource: async () => {
      resourceCalls++;
      return resource;
    },
  });
  const results = await Promise.all([
    siglusGraphic(state, 'hero'),
    siglusGraphic(state, 'hero'),
    siglusGraphic(state, 'hero'),
  ]);
  assert.equal(resourceCalls, 1, 'concurrent loads share one resource read');
  assert.equal(results[0], results[1]);
  assert.equal(state.inFlightGraphics.size, 0, 'in-flight map emptied after settle');
  assert.equal(state.graphicCache.size, 1);

  // Abort landing while the bitmap decode is in flight must close the
  // late bitmap instead of caching or leaking it.
  const signal = new FakeSignal();
  let releaseBitmap;
  const bitmapGate = new Promise((resolve) => {
    releaseBitmap = resolve;
  });
  const lateBitmap = new FakeBitmap(6, 5);
  Object.defineProperty(globalThis, 'createImageBitmap', {
    configurable: true,
    writable: true,
    value: async () => {
      await bitmapGate;
      return lateBitmap;
    },
  });
  const abortedState = makeGraphicsState({
    signal,
    resource: async () => resource,
  });
  const pending = siglusGraphic(abortedState, 'late');
  await flushMicrotasks(6);
  signal.abort();
  releaseBitmap();
  await assert.rejects(pending);
  assert.equal(lateBitmap.closeCount, 1, 'late bitmap closed on abort');
  assert.equal(abortedState.inFlightGraphics.size, 0);
  assert.equal(abortedState.graphicCache.size, 0, 'aborted graphic never cached');

  // Missing-resource rejection also clears the in-flight slot.
  const failing = makeGraphicsState({
    resource: async () => {
      throw new Error('missing');
    },
  });
  await assert.rejects(siglusGraphic(failing, 'nope'), /missing/);
  assert.equal(failing.inFlightGraphics.size, 0);
});

test('memory-lifecycle: composite LRU bounded; compositeGraphic dedups and caches', async (t) => {
  installFakes(t);
  const state = makeGraphicsState();
  for (let i = 0; i < 500; i++) siglusRememberComposite(state, `spec${i}`, fakeGraphic(`spec${i}`));
  assert.ok(
    state.compositeCache.size <= 96,
    `composite entries ${state.compositeCache.size} <= 96`,
  );
  let bytes = 0;
  for (const entry of state.compositeCache.values()) bytes += entry.bytes;
  assert.equal(state.compositeCacheBytes, bytes);

  let layerCalls = 0;
  const compositeState = makeGraphicsState({
    objectGraphic: async (name, pattern = 0) => {
      layerCalls++;
      return fakeGraphic(name, {pattern});
    },
  });
  const spec = 'alpha|beta(5,5)';
  const [first, second] = await Promise.all([
    siglusCompositeGraphic(compositeState, spec),
    siglusCompositeGraphic(compositeState, spec),
  ]);
  assert.equal(layerCalls, 2, 'two concurrent composite loads fetch layers once');
  assert.equal(first, second);
  assert.equal(compositeState.inFlightComposites.size, 0);
  const cached = await siglusCompositeGraphic(compositeState, spec);
  assert.equal(cached, first, 'settled composite served from LRU');
  assert.equal(layerCalls, 2);
  for (let i = 0; i < 150; i++) await siglusCompositeGraphic(compositeState, `alpha|beta(5,${i})`);
  assert.ok(compositeState.compositeCache.size <= 96);
  assert.equal(compositeState.inFlightComposites.size, 0);
});

test('memory-lifecycle: number-graphic, media LRU, cast-direction and cast-atlas caches bounded', async (t) => {
  installFakes(t);
  const graphic = {image: {}, width: 10, height: 12, x: 0, y: 0, centerX: 0, centerY: 0};
  const state = makeGraphicsState({
    objectGraphic: async () => graphic,
    readG00: async () => ({count: 1}),
  });
  const spec = {ketaMax: 3, dispZero: 0, dispSign: 1, tumeruSign: 0, spaceMod: 0, space: 1};
  for (let value = 0; value < 400; value++)
    await siglusNumberGraphic(state, 'num', {...spec, value});
  assert.ok(state.numberGraphicCache.size <= 256, `number cache ${state.numberGraphicCache.size}`);

  for (let i = 0; i < 100; i++) state.files.set(`g00/img${i}.g00`, byteSource(Uint8Array.of(1)));
  for (let i = 0; i < 100; i++) await siglusResource(state, `img${i}`);
  assert.ok(state.media.size <= 24, `media LRU ${state.media.size} <= 24`);

  for (let i = 0; i < 100; i++) {
    const actor = `${String.fromCharCode(97 + (i % 26))}${i % 10}${Math.floor(i / 260)}`;
    const name = `bs2_${actor}_base11`;
    state.files.set(`g00/${name}.g00`, byteSource(Uint8Array.of(2)));
    await siglusResource(state, name);
  }
  assert.ok(
    state.castActorDirections.size <= 64,
    `cast directions ${state.castActorDirections.size}`,
  );

  // Next-cast atlas byte budget (20 MiB) via the display delegate.
  const receiver = Object.assign(Object.create(SiglusDisplay.prototype), {
    nextCastAtlasBytes: new Map(),
  });
  const files = Array.from({length: 10}, (_, i) => ({
    size: 5 * 1024 * 1024,
    read: async () => new Uint8Array(0),
    id: i,
  }));
  for (const file of files)
    receiver.rememberCastAtlasBytes(file, Promise.resolve(new Uint8Array(0)));
  let total = 0;
  for (const file of receiver.nextCastAtlasBytes.keys()) total += file.size;
  assert.ok(total <= 20 * 1024 * 1024, `atlas bytes ${total} <= cap`);
  assert.ok(receiver.nextCastAtlasBytes.size <= 4);
  // Re-remembering moves the entry to newest without growing the budget.
  receiver.rememberCastAtlasBytes(files[9], Promise.resolve(new Uint8Array(0)));
  total = 0;
  for (const file of receiver.nextCastAtlasBytes.keys()) total += file.size;
  assert.ok(total <= 20 * 1024 * 1024);
});

// ---------------------------------------------------------------------------
// Scene switches and wipes
// ---------------------------------------------------------------------------

test('memory-lifecycle: 300 rapid scene switches keep one live layer and no running wipes', async (t) => {
  const fakes = installFakes(t);
  const state = makeStageState();
  const generation0 = state.stageGeneration ?? 0;
  for (let i = 0; i < 300; i++) {
    await siglusSetBackground(state, `bg${i}`, 0);
    assert.equal(state.layers.children.length, 1, `one live layer after switch ${i}`);
  }
  assert.equal(state.stageGeneration, generation0 + 300);
  assert.equal(state.root.dataset.background, 'bg299');
  assert.equal(runningAnimations().length, 0);

  // Timed crossfades superseded mid-flight: each finishWipe settles the
  // previous page swap and the layers subtree never accumulates pages.
  for (let i = 0; i < 300; i++) {
    const next = new FakeEl('div');
    next.ownerDocument = fakes.doc;
    const pending = siglusReplaceLayer(state, next, 100);
    assert.equal(state.wipe.playState, 'running');
    assert.ok(state.layers.children.length <= 2);
    assert.equal(siglusFinishWipe(state), true);
    await pending;
    assert.equal(state.wipe, undefined);
    assert.equal(state.activeWipeLayer, undefined);
    assert.equal(state.layers.children.length, 1);
    assert.equal(state.layers.children[0], next);
  }
  assert.equal(runningAnimations().length, 0);
});

test('memory-lifecycle: showCast churn keeps cast subtree bounded', async (t) => {
  installFakes(t);
  const state = makeStageState();
  for (let i = 0; i < 300; i++) {
    const sprites =
      i % 2 === 0
        ? [{name: 'bs2_ab0101', costume: '00'}]
        : [
            {name: 'bs2_ab0101', costume: '00'},
            {name: 'bs2_cd0202', costume: '01'},
          ];
    await siglusShowCast(state, sprites, 0);
    assert.equal(state.cast.children.length, sprites.length, `cast children at ${i}`);
  }
  assert.equal(runningAnimations().length, 0);
});

test('memory-lifecycle: fan wipes clean SVG/RAF/signal listeners on finish and on abort', async (t) => {
  const fakes = installFakes(t);
  const state = makeStageState();
  const stageChildren0 = state.stage.children.length;
  for (let i = 0; i < 20; i++) {
    const layer = new FakeEl('div');
    const pending = siglusAnimateFanWipe(state, layer, 100, {
      quadrant: i % 4,
      reverse: i % 2 === 0,
      softness: 0.5,
    });
    assert.equal(state.stage.children.length, stageChildren0 + 1, 'wipe SVG mounted');
    assert.ok(fakes.rafQueue.size >= 1, 'fan render RAF scheduled');
    assert.equal(state.wipe.playState, 'running');
    state.wipe.finish();
    await pending;
    assert.equal(state.stage.children.length, stageChildren0, 'wipe SVG removed');
    assert.equal(state.wipe, undefined);
    assert.equal(fakes.rafQueue.size, 0, 'fan RAF loop cancelled');
    assert.equal(state.signal.listenerCount(), 0, 'fan abort listener removed');
  }
  assert.ok(state.fanMaskUrls.size <= 8, `fan mask urls ${state.fanMaskUrls.size} <= 8 combos`);

  // Abort mid-wipe: the pending wipe must settle (reject), not hang, and
  // must still tear down its SVG and RAF loop.
  const aborted = makeStageState();
  const layer = new FakeEl('div');
  const pending = siglusAnimateFanWipe(aborted, layer, 100, {
    quadrant: 1,
    reverse: false,
    softness: 0.5,
  });
  aborted.signal.abort();
  await assert.rejects(pending);
  assert.equal(fakes.rafQueue.size, 0);
  assert.equal(aborted.signal.listenerCount(), 0);
  assert.equal(aborted.wipe, undefined);

  // Non-fan crossfade aborted mid-flight settles instead of hanging.
  const crossfade = makeStageState();
  const next = new FakeEl('div');
  const crossPending = siglusReplaceLayer(crossfade, next, 100);
  assert.equal(crossfade.wipe.playState, 'running');
  crossfade.signal.abort();
  await assert.rejects(crossPending);
  assert.equal(crossfade.wipe, undefined);
  assert.equal(crossfade.signal.listenerCount(), 0, 'crossfade abort listener removed');
});

// ---------------------------------------------------------------------------
// Stage effects: GAN / movie / rectangle churn
// ---------------------------------------------------------------------------

test('memory-lifecycle: GAN stage churn cancels every superseded animation', async (t) => {
  installFakes(t);
  const state = makeStageState({
    files: new Map([['gan/fx.gan', byteSource(timedGan)]]),
  });
  const checkpoint = (elapsed) => ({
    name: 'fx',
    sequence: 0,
    loop: true,
    x: 0,
    y: 0,
    slot: 200,
    elapsed,
  });
  let superseded = [];
  for (let i = 0; i < 100; i++) {
    const previous = state.pendingEffects?.get(200);
    if (previous) superseded.push(...previous.animations);
    await siglusStageGan(state, checkpoint(i));
    assert.equal(state.pendingEffects.size, 1);
    for (const animation of superseded)
      assert.equal(animation.cancelled, true, `superseded GAN anim cancelled at ${i}`);
    superseded = [];
  }
  const live = state.pendingEffects.get(200);
  assert.ok(live.animations.length > 0);
  siglusApplyStageEffectChanges(state, state.effect);
  assert.equal(state.activeEffects.size, 1);
  assert.equal(state.pendingEffects.size, 0);
  siglusClearStageEffects(state);
  assert.equal(state.activeEffects.size, 0);
  assert.equal(state.pendingEffects.size, 0);
  for (const animation of live.animations) assert.equal(animation.cancelled, true);
  assert.equal(runningAnimations().length, 0, 'no GAN animation left running after clear');
});

test('memory-lifecycle: OMV stage effects close exactly once on replace/clear; preload ownership transfers', async (t) => {
  installFakes(t);
  const opened = [];
  const state = makeStageState({
    openMovie: async () => {
      const movie = fakeMovie();
      opened.push(movie);
      return movie;
    },
  });
  const checkpoint = {
    name: 'mv',
    loop: false,
    scale: [1000, 1000],
    layer: 0,
    slot: 210,
    elapsed: 0,
  };
  for (let i = 0; i < 50; i++) {
    await siglusStageMovieEffect(state, checkpoint);
    assert.equal(state.pendingEffects.size, 1);
  }
  assert.equal(opened.length, 50);
  assert.equal(
    opened.reduce((sum, movie) => sum + movie.closes, 0),
    49,
    'every superseded OMV playback closed at replace time',
  );
  siglusClearStageEffects(state);
  assert.equal(opened.at(-1).closes, 1, 'final OMV playback closed on clear');
  assert.equal(state.pendingEffects.size, 0);

  // Rectangle effects churn on one slot, mount, then clear removes groups.
  for (let i = 0; i < 20; i++)
    siglusStageRectangleEffect(state, {
      slot: 220,
      layer: 1,
      rgba: [255, 0, 0, 255],
      rectangles: [[0, 0, 10, 10]],
      retire: false,
    });
  assert.equal(state.pendingEffects.size, 1);
  siglusApplyStageEffectChanges(state, state.effect);
  const page = new FakeEl('div');
  state.layers.append(page);
  siglusPlaceStageRectangles(state, page);
  assert.ok(page.querySelectorAll('[data-siglus-stage-rects]').length >= 1);
  siglusClearStageEffects(state);
  assert.equal(page.querySelectorAll('[data-siglus-stage-rects]').length, 0);
  assert.equal(state.activeEffects.size, 0);

  // Preloaded movie: clear closes the speculative playback; openMovie
  // transfers ownership without closing.
  const preloadState = makeStageState({
    loadMovie: async () => fakeMovie(),
  });
  await siglusPreloadMovie(preloadState, 'mv', false);
  await siglusPreloadMovie(preloadState, 'mv', false);
  const speculative = await preloadState.preloadedMovie.pending;
  siglusClearPreloadedMovie(preloadState);
  await flushMicrotasks();
  assert.equal(speculative.closes, 1);
  assert.equal(preloadState.preloadedMovie, undefined);

  await siglusPreloadMovie(preloadState, 'mv', false);
  const expected = await preloadState.preloadedMovie.pending;
  const openedMovie = await siglusOpenMovie(preloadState, 'mv', false);
  assert.equal(openedMovie, expected);
  assert.equal(openedMovie.closes, 0, 'opened movie ownership transferred, not closed');
  assert.equal(preloadState.preloadedMovie, undefined);
  openedMovie.close();
});

// ---------------------------------------------------------------------------
// Message window, slide RAF, wait-icon timer, backlog ring
// ---------------------------------------------------------------------------

function makeMessageReceiver(fakes) {
  const message = new FakeEl('div');
  message.ownerDocument = fakes.doc;
  message.hidden = true;
  const receiver = Object.assign(Object.create(SiglusDisplay.prototype), {
    message,
    signal: new FakeSignal(),
    messageVisibilityAnimation: undefined,
    messageOpening: undefined,
    pendingOpenAnimation: undefined,
    pageControlsCalls: 0,
    clearTextCalls: 0,
    pageControls() {
      this.pageControlsCalls++;
    },
    clearText() {
      this.clearTextCalls++;
    },
  });
  return receiver;
}

test('memory-lifecycle: message open/close churn never leaves a visibility animation or abort listener', async (t) => {
  const fakes = installFakes(t);
  const receiver = makeMessageReceiver(fakes);
  for (let i = 0; i < 300; i++) {
    const opening = receiver.openMessage({type: 1, time: 100});
    assert.equal(receiver.messageVisibilityAnimation.playState, 'running');
    receiver.closeMessage();
    assert.equal(receiver.messageVisibilityAnimation, undefined);
    assert.equal(receiver.message.hidden, true);
    await opening;
  }
  assert.equal(runningAnimations().length, 0);

  // A close animation superseded by an open cancels cleanly, removes its
  // abort listener, and does not hide the reopened window.
  for (let i = 0; i < 100; i++) {
    receiver.openMessage();
    assert.equal(receiver.message.hidden, false);
    const closing = receiver.closeMessageWithAnimation({type: 1, time: 100});
    assert.equal(receiver.signal.listenerCount(), 1);
    const closeAnimation = receiver.messageVisibilityAnimation;
    receiver.openMessage({type: 1, time: 50});
    await closing;
    assert.equal(closeAnimation.cancelled, true);
    assert.equal(receiver.signal.listenerCount(), 0, 'superseded close listener removed');
    assert.equal(receiver.message.hidden, false, 'reopened window stays visible');
    receiver.closeMessage();
  }

  // Abort during a close animation settles the close and hides the window.
  for (let i = 0; i < 5; i++) {
    const aborted = makeMessageReceiver(fakes);
    aborted.openMessage();
    const closing = aborted.closeMessageWithAnimation({type: 1, time: 100});
    aborted.signal.abort();
    await closing;
    assert.equal(aborted.message.hidden, true);
    assert.equal(aborted.messageVisibilityAnimation, undefined);
    assert.equal(aborted.signal.listenerCount(), 0);
  }
});

test('memory-lifecycle: slide RAF registers at most one frame and resetSlide cancels it', (t) => {
  const fakes = installFakes(t);
  const receiver = Object.assign(Object.create(SiglusDisplay.prototype), {
    slideTime: 1000,
    slideOffset: 0,
    slideTarget: 0,
    slideOrigin: 0,
    slideStarted: 0,
    slideFrame: 0,
    paintCount: 0,
    text: new FakeEl('div'),
    paintMessageText() {
      this.paintCount++;
    },
  });
  for (let i = 0; i < 100; i++) {
    fakes.advanceNow(16);
    receiver.updateSlide(100);
    receiver.updateSlide(120);
    assert.ok(fakes.rafQueue.size <= 1, `slide RAFs queued at ${i}: ${fakes.rafQueue.size}`);
    fakes.pumpRaf(1);
  }
  receiver.resetSlide();
  assert.equal(fakes.rafQueue.size, 0);
  assert.equal(receiver.slideFrame, 0);
});

test('memory-lifecycle: wait-icon keeps a single interval across toggles and none after hide', (t) => {
  const fakes = installFakes(t);
  const frame = fakeGraphic('icon');
  const canvas = new FakeCanvas();
  const state = {
    width: 800,
    height: 600,
    config: new Map(),
    signal: new FakeSignal(),
    message: new FakeEl('div'),
    frameIndex: 0,
    textMetrics: {
      x: 10,
      y: 20,
      width: 400,
      rows: 3,
      spacing: 0,
      lineSpace: 4,
      rubySize: 13,
      rubySpace: 2,
    },
    currentText: [],
    textMode: 'dom',
    messageTextSize: 38,
    speakerMetrics: {x: 0, y: 0, align: 0, spacing: 0, size: 0},
    wakuAssets: new Map([
      [
        0,
        {
          config: {
            iconNo: 3,
            pageIconNo: -1,
            iconPos: [0, 0, 0],
            iconPosType: 0,
          },
        },
      ],
    ]),
    waitIcons: new Map([[3, {config: {speed: 50}, frames: [frame, frame]}]]),
    node: () => canvas,
  };
  state.message.hidden = false;
  for (let i = 0; i < 300; i++) {
    siglusUpdateWaitIcon(state, true);
    assert.equal(fakes.intervals.size, 1, `one wait-icon interval at ${i}`);
    siglusUpdateWaitIcon(state, true);
    assert.equal(fakes.intervals.size, 1, 're-show replaces, never stacks');
  }
  siglusUpdateWaitIcon(state, false);
  assert.equal(fakes.intervals.size, 0);
  assert.equal(state.waitIconElement, undefined);
  state.message.hidden = true;
  siglusUpdateWaitIcon(state, true);
  assert.equal(fakes.intervals.size, 0, 'hidden window starts no timer');
});

test('memory-lifecycle: backlog ring bounded under 2000 inserts; merges and clears stay exact', (t) => {
  installFakes(t);
  assert.equal(siglusHistoryCapacity(new Map()), 256);
  assert.equal(siglusHistoryCapacity(new Map([['MSGBK.HISTORY_CNT', '1024']])), 1024);
  assert.equal(siglusHistoryCapacity(new Map([['MSGBK.HISTORY_CNT', '9999']])), 256);
  const state = {
    backlog: [],
    historyNext: false,
    historyPoints: new WeakMap(),
    msgbackCurrentPoint: {},
  };
  for (let i = 0; i < 2000; i++)
    addSiglusHistory(state, {name: `n${i}`, text: [{text: `t${i}`}], voices: []}, true, 256);
  assert.equal(state.backlog.length, 256);
  assert.equal(state.backlog[0].name, 'n1744', 'oldest entries rotated out');
  assert.equal(state.backlog.at(-1).name, 'n1999');
  clearSiglusHistory(state);
  assert.equal(state.backlog.length, 0);
  assert.equal(state.msgbackCurrentPoint, undefined);

  // Same-speaker merge path: repeated fragments fold into one entry.
  for (let i = 0; i < 500; i++)
    addSiglusHistory(state, {name: 'same', text: [{text: 'x'}], voices: []}, false, 256);
  assert.equal(state.backlog.length, 1);
  assert.equal(state.backlog[0].text.length, 500);

  // Command-level churn: insert/go-next cycles then msgbk.clear (member 6).
  for (let i = 0; i < 300; i++) {
    executeSiglusMsgbkCommand(state, 1, [`m${i}`], [], ['main'], 256);
    executeSiglusMsgbkCommand(state, 2, [], [], ['main'], 256);
  }
  assert.ok(state.backlog.length <= 256);
  executeSiglusMsgbkCommand(state, 6, [], [], ['main'], 256);
  assert.equal(state.backlog.length, 0);
});

// ---------------------------------------------------------------------------
// EXCALL enter/exit and object-movie churn
// ---------------------------------------------------------------------------

test('memory-lifecycle: 300 EXCALL enter/exit cycles release objects/flags/groups/movies (0x5cb710)', async (t) => {
  installFakes(t);
  const usedMovie = fakeMovie();
  const ends = [];
  const orphans = [];
  const receiver = Object.assign(Object.create(SiglusPlayer.prototype), {
    frameActions: new Map(),
    frameActionCounters: new Map(),
    excallAllocated: false,
    systemObjects: undefined,
    systemBackObjects: undefined,
    systemFrontObjects: undefined,
    systemObjectsDirty: false,
    systemFrontObjectsDirty: false,
    systemObjectMoves: undefined,
    excallFlags: new Map(),
    excallFlagSize: undefined,
    systemCounters: new Map(),
    systemFont: undefined,
    excallJoypadModeOverride: -1,
    stageEffects: new Map([['53.1', {props: []}]]),
    worldsByPage: new Map([
      [650, []],
      [651, []],
      [652, []],
    ]),
    objects: [new Map([[1, {movie: usedMovie}]]), new Map()],
    messageObjects: new Map(),
    messageFaces: new Map(),
    objectMovies: new Set([usedMovie]),
    activeGroups: new Set([5]),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
    decisions: new Map(),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    backButtonGroups: new Map(),
    groupProps: new Map([['53.keep', 1]]),
    display: {
      clearSystemObjectsCalls: 0,
      syncCalls: 0,
      clearSystemObjects() {
        this.clearSystemObjectsCalls++;
      },
      syncObjectButtonGroups() {
        this.syncCalls++;
      },
    },
    runFrameActionEnd: async (key) => {
      ends.push(key);
    },
  });
  receiver.frameActions.set('story', {path: [53, -1, 0]});
  const readLive = () => 0;
  for (let i = 0; i < 300; i++) {
    // EXCALL enter: seed per-context objects, flags, groups, stage effects.
    const orphan = fakeMovie();
    orphans.push(orphan);
    receiver.objectMovies.add(orphan);
    receiver.excallAllocated = true;
    receiver.systemObjects = new Map([[9, {movie: orphan}]]);
    receiver.systemBackObjects = new Map();
    receiver.systemFrontObjects = new Map();
    for (let f = 0; f < 50; f++) receiver.excallFlags.set(f, f);
    receiver.excallFlagSize = 500;
    receiver.systemCounters.set(1, {});
    receiver.systemFont = {name: 'x'};
    receiver.excallJoypadModeOverride = 2;
    receiver.worldsByPage.set(651, [{}]);
    receiver.worldsByPage.set(652, [{}]);
    receiver.stageEffects.set('65.1', {props: []});
    receiver.stageEffects.set('65.2', {props: []});
    receiver.frameActions.set(`ex${i}`, {path: [65, 1, 53, -1, 0]});
    receiver.frameActionCounters.set(`ex${i}`, {});
    receiver.activeGroups.add(100000 + (i % 7));
    receiver.decisions.set(100000 + (i % 7), 1);
    receiver.groupProps.set(`65.1.6.-1.g${i}`, 3);
    resetSiglusButtonGroups(receiver, true, readLive);
    assert.equal(
      receiver.groupProps.has('65.1.6.-1.g' + i),
      false,
      'excall group props reset on enter',
    );

    const endsBefore = ends.length;
    await receiver.releaseSystemObjects();
    assert.equal(ends.length, endsBefore + 1, 'EXCALL frame-action end callback ran');
    receiver.frameActions.set(`ex${i}`, {path: [65, 1, 53, -1, 0]});
    assert.equal(receiver.excallAllocated, false);
    assert.equal(receiver.excallFlags.size, 0);
    assert.equal(receiver.excallFlagSize, undefined);
    assert.equal(receiver.systemObjects, undefined);
    assert.equal(receiver.systemCounters.size, 0);
    assert.equal(receiver.systemFont, undefined);
    assert.equal(receiver.excallJoypadModeOverride, -1);
    assert.equal(receiver.stageEffects.has('65.1'), false);
    assert.equal(
      receiver.stageEffects.has('53.1'),
      true,
      'story stage effect survives EXCALL exit',
    );
    assert.equal(receiver.worldsByPage.has(651), false);
    assert.equal(receiver.worldsByPage.has(652), false);
    assert.equal(receiver.worldsByPage.has(650), true);
    assert.equal(orphan.closes, 1, 'excall-only OMV playback closed on exit');
    assert.equal(receiver.objectMovies.has(orphan), false);
    assert.equal(usedMovie.closes, 0, 'stage-referenced OMV playback survives');
    for (const group of receiver.activeGroups)
      assert.ok(group < 100000, 'no EXCALL group survives exit');
    receiver.frameActions.delete(`ex${i}`);
  }
  assert.equal(receiver.display.clearSystemObjectsCalls, 300);
  assert.equal(
    orphans.reduce((sum, movie) => sum + movie.closes, 0),
    300,
  );
  assert.equal(receiver.objectMovies.size, 1);
  assert.equal(receiver.objectMovies.has(usedMovie), true);
  assert.equal(receiver.frameActions.has('story'), true, 'story frame action untouched');
});

test('memory-lifecycle: freed objects release OMV playbacks exactly once (children included)', (t) => {
  installFakes(t);
  const retained = fakeMovie();
  const childMovie = fakeMovie();
  const state = {
    objects: [
      new Map([[1, {movie: retained, children: new Map([[2, {movie: childMovie}]])}]]),
      new Map(),
    ],
    systemObjects: new Map(),
    systemBackObjects: new Map(),
    systemFrontObjects: new Map(),
    messageObjects: new Map(),
    messageFaces: new Map(),
    btnSelItemsByPage: new Map(),
    objectMovies: new Set([retained, childMovie]),
  };
  const freed = [];
  for (let i = 0; i < 300; i++) {
    const movie = fakeMovie();
    freed.push(movie);
    state.objectMovies.add(movie);
    state.objects[0].set(100 + i, {movie});
    siglusReleaseUnusedObjectMovies(state);
    assert.equal(movie.closes, 0, 'referenced movie survives release sweep');
    state.objects[0].delete(100 + i);
    siglusReleaseUnusedObjectMovies(state);
    assert.equal(movie.closes, 1, 'freed movie closed exactly once');
    assert.equal(state.objectMovies.has(movie), false);
    siglusReleaseUnusedObjectMovies(state);
    assert.equal(movie.closes, 1, 'repeat sweep does not re-close');
  }
  assert.equal(state.objectMovies.size, 2);
  assert.equal(retained.closes + childMovie.closes, 0);
});

// ---------------------------------------------------------------------------
// Save/load slot swaps
// ---------------------------------------------------------------------------

test('memory-lifecycle: 300 save/load slot swaps stay bounded in memory and store', async (t) => {
  installFakes(t);
  const records = new Map();
  const state = {
    saves: new Map(),
    quickSaves: new Map(),
    endSaves: new Map(),
    saveStore: {
      async update(fn) {
        fn(records);
      },
      close() {},
    },
    game: {
      config: new Map([
        ['SAVE.CNT', '10'],
        ['QUICK_SAVE.CNT', '3'],
      ]),
    },
  };
  const save = (timestamp, title) => ({
    version: 1,
    timestamp,
    title,
    vm: {frames: []},
    stage: [],
    message: {name: '', text: [], index: 0, size: 38},
    cast: [],
    speed: 0,
  });
  for (let i = 0; i < 300; i++) {
    await siglusUpdateSlots(state, [
      [state.saves, i % 10, save(i, `t${i}`)],
      [state.quickSaves, i % 3, save(i, `q${i}`)],
    ]);
    assert.ok(state.saves.size <= 10 && state.quickSaves.size <= 3);
  }
  assert.equal(siglusNewestSlot(state, state.saves), 9, 'newest timestamp wins (slot of i=299)');
  // Cross-bank swap: publish only after the store transaction commits.
  const a = save(1000, 'A');
  const b = save(1001, 'B');
  await siglusUpdateSlots(state, [
    [state.saves, 1, a],
    [state.quickSaves, 1, b],
  ]);
  await siglusUpdateSlots(state, [
    [state.saves, 1, b],
    [state.quickSaves, 1, a],
  ]);
  assert.equal(state.saves.get(1), b);
  assert.equal(state.quickSaves.get(1), a);
  // Deletes remove both the in-memory slot and the stored record.
  await siglusUpdateSlots(state, [
    [state.saves, 1, undefined],
    [state.quickSaves, 1, undefined],
  ]);
  assert.equal(state.saves.has(1), false);
  assert.equal(records.has('saves:1'), false);
  assert.equal(records.has('quick-saves:1'), false);
  for (let i = 0; i < 300; i++) {
    if (i % 2 === 0) await siglusUpdateSlots(state, [[state.saves, i % 10, undefined]]);
    else await siglusUpdateSlots(state, [[state.saves, i % 10, save(i, 'x')]]);
  }
  assert.ok(state.saves.size <= 10);
  for (const slot of [...state.saves.keys()])
    await siglusUpdateSlots(state, [[state.saves, slot, undefined]]);
  for (const slot of [...state.quickSaves.keys()])
    await siglusUpdateSlots(state, [[state.quickSaves, slot, undefined]]);
  assert.equal(state.saves.size, 0);
  assert.equal(state.quickSaves.size, 0);
  assert.equal(records.size, 0, 'store records fully deleted after swap-out');
});

// ---------------------------------------------------------------------------
// Input wiring listener hygiene
// ---------------------------------------------------------------------------

function makeWireState(fakes, overrides = {}) {
  const doc = fakes.doc;
  const stage = new FakeEl('div');
  stage.ownerDocument = doc;
  stage._root = true;
  const message = new FakeEl('div');
  message.ownerDocument = doc;
  stage.append(message);
  const state = {
    stage,
    message,
    width: 1280,
    height: 720,
    pointer: [-1, -1],
    pressed: undefined,
    hovered: undefined,
    hoveredObjectButton: undefined,
    hoveredControlKey: undefined,
    objectButtonGroups: undefined,
    objectButtonViews: new WeakMap(),
    keys: [createSiglusMouseKeyState(), createSiglusMouseKeyState()],
    vkDown: new Set(),
    vkPressed: new Set(),
    vkReleased: new Set(),
    vkSampledPressed: new Set(),
    vkSampledReleased: new Set(),
    vkDownUpPhase: new Map(),
    vkSampledDownUp: new Set(),
    vkHolds: new Map(),
    disabledShortcutKeys: new Set(),
    wheelDelta: 0,
    sampledWheel: 0,
    buttonPointers: new Map(),
    heldButton: undefined,
    consumedPointers: new Set(),
    systemInput: false,
    ...overrides,
  };
  return {state, stage, message};
}

test('memory-lifecycle: owner abort removes every wired stage/window/document listener', (t) => {
  const fakes = installFakes(t);
  // FakeSignal variant.
  {
    const {state, stage} = makeWireState(fakes);
    const signal = new FakeSignal();
    siglusWireDisplayInput(state, {
      signal,
      advance: () => {},
      skip: () => {},
      cancel: () => false,
      canAdvanceDialogueOnPress: () => true,
    });
    assert.ok(stage.listenerCount() >= 12, `wired stage listeners ${stage.listenerCount()}`);
    assert.ok(fakes.win.listenerCount() >= 3);
    assert.ok(fakes.doc.listenerCount() >= 1);
    signal.abort();
    assert.equal(stage.listenerCount(), 0, 'stage listeners all removed on abort');
    assert.equal(fakes.win.listenerCount(), 0, 'window listeners all removed on abort');
    assert.equal(fakes.doc.listenerCount(), 0, 'document listeners all removed on abort');
    assert.equal(signal.listenerCount(), 0, 'no abort listeners retained on the signal');
  }
  // Real AbortController variant (production teardown path).
  {
    fakes.win.listeners.length = 0;
    fakes.doc.listeners.length = 0;
    const {state, stage} = makeWireState(fakes);
    const controller = new AbortController();
    siglusWireDisplayInput(state, {
      signal: controller.signal,
      advance: () => {},
      skip: () => {},
      cancel: () => false,
      canAdvanceDialogueOnPress: () => true,
    });
    assert.ok(stage.listenerCount() >= 12);
    controller.abort();
    assert.equal(stage.listenerCount(), 0);
    assert.equal(fakes.win.listenerCount(), 0);
    assert.equal(fakes.doc.listenerCount(), 0);
  }
});

// ---------------------------------------------------------------------------
// dispose()
// ---------------------------------------------------------------------------

test('memory-lifecycle: display dispose releases caches/bitmaps/timers/animations/movie and is idempotent', async (t) => {
  const fakes = installFakes(t);
  const signal = new FakeSignal();
  const stage = new FakeEl('div');
  stage.ownerDocument = fakes.doc;
  stage._root = true;
  let stageRemoved = 0;
  const stageRemove = stage.remove.bind(stage);
  stage.remove = () => {
    stageRemoved++;
    stageRemove();
  };
  const fontA = {family: 'A'};
  const fontB = {family: 'B'};
  const graphicBitmap = new FakeBitmap(10, 10);
  const compositeBitmap = new FakeBitmap(10, 10);
  const wipeAnimation = new FakeAnimation(stage, [], {}, FakeEl.registry);
  const systemFade = new FakeAnimation(stage, [], {}, FakeEl.registry);
  const messageAnimation = new FakeAnimation(stage, [], {}, FakeEl.registry);
  const frameMotion = new FakeAnimation(stage, [], {}, FakeEl.registry);
  const ganAnimation = new FakeAnimation(stage, [], {}, FakeEl.registry);
  const preloaded = fakeMovie();
  const effectMovie = fakeMovie();
  let styleUnsubscribes = 0;
  const unsubscribeStyle = () => {
    styleUnsubscribes++;
  };
  signal.addEventListener('abort', unsubscribeStyle, {once: true});
  let wipeMountSettled = false;
  let releaseWipeMount;
  const pendingWipeMount = new Promise((resolve) => {
    releaseWipeMount = resolve;
  });
  pendingWipeMount.then(() => {
    wipeMountSettled = true;
  });
  const receiver = Object.assign(Object.create(SiglusDisplay.prototype), {
    signal,
    stage,
    click: () => {},
    pointerDown: () => {},
    key: () => {},
    stopScreenEffectCalls: 0,
    stopScreenEffect: () => {
      receiver.stopScreenEffectCalls++;
    },
    rangedEffects: undefined,
    refreshRangedEffects() {},
    castAtlasWarm: {literals: [], anchor: 0, bytes: new Map()},
    sharedCastGraphics: new Map([[{}, Promise.resolve(new Uint8Array(0))]]),
    nextCastAtlasBytes: new Map([[{}, Promise.resolve(new Uint8Array(0))]]),
    castActorDirections: new Map([['ab', {prefix: 'bs2_', direction: 1}]]),
    g00Worker: {
      terminateCalls: 0,
      terminate() {
        this.terminateCalls++;
      },
    },
    systemLayerDraws: new WeakMap(),
    systemLayer: new FakeEl('div'),
    systemFrontLayer: new FakeEl('div'),
    objectMaskRestoreGeneration: 0,
    pendingObjectMasks: new Map([[1, {}]]),
    message: new FakeEl('div'),
    waitIconTimer: setInterval(() => {}, 1000),
    waitIconElement: new FakeEl('canvas'),
    colorFilterSvg: new FakeEl('svg'),
    colorFilterCache: new Map([['k', 'url(#x)']]),
    graphicCache: new Map([
      ['a#0', {graphic: {image: graphicBitmap, width: 10, height: 10}, bytes: 400, cuts: 1}],
      ['b#0', {graphic: {image: {}, width: 10, height: 10}, bytes: 400, cuts: 1}],
    ]),
    graphicCacheBytes: 800,
    inFlightGraphics: new Map([['c#0', Promise.resolve({})]]),
    compositeCache: new Map([
      ['spec', {graphic: {image: compositeBitmap, width: 10, height: 10}, bytes: 400}],
    ]),
    compositeCacheBytes: 400,
    inFlightComposites: new Map([['spec2', Promise.resolve(undefined)]]),
    maskUrlCache: new Map([['m', 'url(#m)']]),
    maskWipeCache: new Map([['w', {softness: 0, width: 1, height: 1, values: new Uint8Array(1)}]]),
    fanMaskUrls: new Map([[0, 'data:fan']]),
    g00Buffers: new Map([[1, {path: 'g00/x.g00', image: Promise.resolve({})}]]),
    media: new Map([['g00/x.g00', Promise.resolve({})]]),
    numberGraphicCache: new Map([['num:1', fakeGraphic('num')]]),
    edits: new Map([[1, {input: new FakeEl('input'), result: 'x'}]]),
    editLayer: new FakeEl('div'),
    loadedFonts: [fontA, fontB],
    fontNames: new Map([['x', 'SiglusGame0']]),
    selectionLayer: new FakeEl('div'),
    activeEffects: new Map([
      [200, {animations: [ganAnimation], layer: new FakeEl('div')}],
      [210, {movie: effectMovie, layer: new FakeEl('div')}],
    ]),
    pendingEffects: new Map(),
    layers: new FakeEl('div'),
    text: new FakeEl('div'),
    wipe: wipeAnimation,
    wipeAnimations: [wipeAnimation, systemFade],
    activeWipeLayer: new FakeEl('div'),
    pendingWipeMount,
    resolvePendingWipeMount: () => releaseWipeMount(),
    messageVisibilityAnimation: messageAnimation,
    messageOpening: Promise.resolve(),
    frameActionsByWaku: new Map([[0, [{motion: frameMotion, element: new FakeEl('div')}]]]),
    preloadedMovie: {name: 'mv', loop: false, pending: Promise.resolve(preloaded)},
    slideFrame: requestAnimationFrame(() => {}),
    windowDisplay: {
      disposeCalls: 0,
      dispose() {
        this.disposeCalls++;
      },
    },
    unsubscribeDomTextStyle: unsubscribeStyle,
  });
  receiver.message.hidden = true;
  receiver.systemLayerDraws.set(receiver.systemLayer, {});
  receiver.editLayer.append(new FakeEl('input'));
  stage.addEventListener('click', receiver.click);
  stage.addEventListener('pointerdown', receiver.pointerDown);
  stage.addEventListener('keydown', receiver.key);
  stage.addEventListener('keyup', receiver.key);
  const worker = receiver.g00Worker;

  receiver.dispose();
  assert.equal(receiver.graphicCache.size, 0);
  assert.equal(receiver.graphicCacheBytes, 0);
  assert.equal(graphicBitmap.closeCount, 1, 'cached graphic bitmap closed');
  assert.equal(receiver.compositeCache.size, 0);
  assert.equal(compositeBitmap.closeCount, 1, 'cached composite bitmap closed');
  assert.equal(receiver.inFlightGraphics.size, 0);
  assert.equal(receiver.inFlightComposites.size, 0);
  assert.equal(receiver.colorFilterCache.size, 0);
  assert.equal(receiver.maskUrlCache.size, 0);
  assert.equal(receiver.maskWipeCache.size, 0);
  assert.equal(receiver.fanMaskUrls.size, 0);
  assert.equal(receiver.media.size, 0);
  assert.equal(receiver.g00Buffers.size, 0);
  assert.equal(receiver.numberGraphicCache.size, 0);
  assert.equal(receiver.edits.size, 0);
  assert.equal(receiver.editLayer.children.length, 0);
  assert.equal(worker.terminateCalls, 1);
  assert.equal(receiver.g00Worker, undefined, 'worker reference dropped after terminate');
  assert.equal(receiver.stopScreenEffectCalls, 1);
  assert.equal(receiver.stopScreenEffect, undefined, 'screen-effect stop dropped after call');
  assert.equal(receiver.waitIconTimer, undefined);
  assert.equal(fakes.intervals.size, 0, 'wait-icon interval cleared');
  assert.equal(fakes.rafQueue.size, 0, 'slide RAF cancelled');
  assert.equal(receiver.wipe, undefined);
  assert.deepEqual(receiver.wipeAnimations, []);
  assert.equal(receiver.activeWipeLayer, undefined);
  assert.equal(receiver.messageVisibilityAnimation, undefined);
  assert.equal(receiver.loadedFonts.length, 0);
  assert.deepEqual(fakes.fontsDeleted, [fontA, fontB]);
  assert.equal(receiver.fontNames.size, 0);
  assert.equal(stageRemoved, 1);
  assert.equal(stage.listenerCount('click'), 0);
  assert.equal(stage.listenerCount('pointerdown'), 0);
  assert.equal(stage.listenerCount('keydown'), 0);
  assert.equal(stage.listenerCount('keyup'), 0);
  assert.equal(styleUnsubscribes, 1, 'DOM text style subscription released on dispose');
  assert.equal(signal.listenerCount(), 0, 'style abort listener removed on dispose');
  assert.equal(receiver.unsubscribeDomTextStyle, undefined);
  assert.equal(frameMotion.cancelled, true, 'frame-action motion cancelled');
  assert.equal(ganAnimation.cancelled, true, 'stage GAN animation cancelled');
  assert.equal(effectMovie.closes, 1, 'stage movie effect closed');
  assert.equal(wipeAnimation.playState, 'finished', 'running wipe finished, not left running');
  assert.equal(systemFade.playState, 'finished');
  assert.equal(messageAnimation.cancelled, true, 'message visibility animation cancelled');
  assert.equal(runningAnimations().length, 0, 'no WAAPI animation left running after dispose');
  await flushMicrotasks();
  assert.equal(wipeMountSettled, true, 'pending wipe mount released awaiters');
  assert.equal(preloaded.closes, 1, 'preloaded OMV playback closed on dispose');

  // Idempotency: repeated dispose is a no-op for every owned resource.
  receiver.dispose();
  receiver.dispose();
  assert.doesNotThrow(() => receiver.dispose());
  assert.equal(graphicBitmap.closeCount, 1);
  assert.equal(compositeBitmap.closeCount, 1);
  assert.equal(worker.terminateCalls, 1);
  assert.equal(receiver.stopScreenEffectCalls, 1);
  assert.equal(styleUnsubscribes, 1);
  assert.equal(fakes.fontsDeleted.length, 2);
  await flushMicrotasks();
  assert.equal(preloaded.closes, 1);
});

test('memory-lifecycle: player dispose aborts once and is idempotent', async (t) => {
  installFakes(t);
  const controller = new AbortController();
  const pcmCancel = {
    calls: 0,
    cancel() {
      this.calls++;
    },
  };
  const movies = {
    closes: 0,
    close() {
      this.closes++;
    },
  };
  const saveStore = {
    closes: 0,
    close() {
      this.closes++;
    },
  };
  const display = {
    disposes: 0,
    dispose() {
      this.disposes++;
    },
  };
  const audio = {
    disposes: 0,
    async dispose() {
      this.disposes++;
    },
  };
  const receiver = Object.assign(Object.create(SiglusPlayer.prototype), {
    controller,
    flushCalls: 0,
    persistCalls: 0,
    flushReadFlags() {
      this.flushCalls++;
    },
    persistPlayTime() {
      this.persistCalls++;
    },
    pcmEvents: new Map([[0, pcmCancel]]),
    frameActions: new Map([['k', {}]]),
    frameActionCounters: new Map([['k', {}]]),
    pendingButtonCalls: [{scene: 's', command: 'c'}],
    movies,
    saveStore,
    display,
    audio,
    root: {
      dataset: {
        phase: 'scene',
        audioState: 'x',
        voice: 'v',
        background: 'bg',
        bgm: 'b',
        sprite: 's',
        page: '1',
      },
    },
  });
  await receiver.dispose();
  assert.equal(controller.signal.aborted, true);
  assert.equal(pcmCancel.calls, 1);
  assert.equal(receiver.pcmEvents.size, 0);
  assert.equal(receiver.frameActions.size, 0);
  assert.equal(receiver.pendingButtonCalls.length, 0);
  assert.equal(movies.closes, 1);
  assert.equal(saveStore.closes, 1);
  assert.equal(display.disposes, 1);
  assert.equal(audio.disposes, 1);
  assert.deepEqual(receiver.root.dataset, {});
  await receiver.dispose();
  await receiver.dispose();
  assert.equal(pcmCancel.calls, 1, 'second dispose is a no-op');
  assert.equal(movies.closes, 1);
  assert.equal(display.disposes, 1);
  assert.equal(audio.disposes, 1);
});
