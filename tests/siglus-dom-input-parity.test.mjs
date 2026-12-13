import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {SiglusDisplay} from '../dist/engines/siglus/display.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {
  SiglusFlickSampler,
  measureSiglusFlick,
  siglusFlickScene,
} from '../dist/engines/siglus/flick.js';

// Non-visual DOM input parity for docs/siglus/anemoi-native-parity.md ("Where
// input state lives"): captured-button release after a layer rebuild, window
// blur / hidden document / real stage focus loss vs synchronous restoration,
// pointer drag/flick across a page transition, particle overlays over title
// controls, and exact decision/advance counts per physical press. A tiny
// fake DOM drives the real SiglusDisplay constructor listeners; no game
// assets are rendered and no input is trusted-browser synthetic beyond the
// plain event objects the stage handlers already consume in other suites.

class FakeStyle {
  setProperty(key, value) {
    this[key] = value;
  }
  removeProperty(key) {
    delete this[key];
  }
}

class FakeEl {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.style = new FakeStyle();
    this.dataset = {};
    const classes = new Set();
    this.classList = {
      add: (...names) => names.forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
      toggle: (name, force) => {
        const on = force === undefined ? !classes.has(name) : Boolean(force);
        if (on) classes.add(name);
        else classes.delete(name);
        return on;
      },
      contains: (name) => classes.has(name),
    };
    this.children = [];
    this.parent = null;
    this.attributes = new Map();
    this.listeners = [];
    this.ownerDocument = null;
    this.isConnected = false;
    this.hidden = false;
    this.inert = false;
    this.disabled = false;
    this.tabIndex = -1;
    this.textContent = '';
    this.width = 0;
    this.height = 0;
    this.capturedPointers = new Set();
  }
  append(...nodes) {
    for (const node of nodes) {
      node.parent = this;
      const propagate = (el) => {
        el.isConnected = this.isConnected;
        el.children.forEach(propagate);
      };
      propagate(node);
      this.children.push(node);
    }
  }
  appendChild(node) {
    this.append(node);
    return node;
  }
  remove() {
    if (this.parent) {
      const index = this.parent.children.indexOf(this);
      if (index >= 0) this.parent.children.splice(index, 1);
      this.parent = null;
    }
    const detach = (el) => {
      el.isConnected = false;
      el.children.forEach(detach);
    };
    detach(this);
  }
  replaceChildren(...nodes) {
    for (const child of [...this.children]) child.remove();
    this.append(...nodes);
  }
  contains(node) {
    for (let at = node; at; at = at.parent) if (at === this) return true;
    return false;
  }
  matchesSimple(part) {
    part = part.trim();
    if (!part) return false;
    const bracket = part.indexOf('[');
    if (bracket > 0) {
      return (
        this.tagName === part.slice(0, bracket).toUpperCase() &&
        this.matchesSimple(part.slice(bracket))
      );
    }
    const attr = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(part);
    if (attr) {
      const name = attr[1];
      if (name === 'inert') return this.inert === true;
      if (name === 'contenteditable') return this.attributes.has('contenteditable');
      const key = name.replace(/^data-/, '').replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      return (
        key in this.dataset && (attr[2] === undefined || String(this.dataset[key]) === attr[2])
      );
    }
    return this.tagName === part.toUpperCase();
  }
  closest(selector) {
    const parts = selector.split(',');
    for (let at = this; at; at = at.parent) {
      if (parts.some((part) => at.matchesSimple(part))) return at;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (el) => {
      for (const child of el.children) {
        if (child.matchesSimple(selector.trim())) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  get firstElementChild() {
    return this.children[0] ?? null;
  }
  get childElementCount() {
    return this.children.length;
  }
  addEventListener(type, fn, options) {
    if (options?.signal?.aborted) return;
    this.listeners.push({type, fn, capture: Boolean(options?.capture)});
    if (options?.signal) {
      try {
        options.signal.addEventListener(
          'abort',
          () => this.removeEventListener(type, fn, options),
          {once: true},
        );
      } catch {}
    }
  }
  removeEventListener(type, fn, options) {
    const capture = Boolean(options?.capture);
    this.listeners = this.listeners.filter(
      (entry) => !(entry.type === type && entry.fn === fn && entry.capture === capture),
    );
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }
  hasAttribute(name) {
    return this.attributes.has(name);
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }
  setPointerCapture(id) {
    this.capturedPointers.add(id);
  }
  releasePointerCapture(id) {
    this.capturedPointers.delete(id);
  }
  getBoundingClientRect() {
    return {left: 0, top: 0, width: 1280, height: 720, right: 1280, bottom: 720, x: 0, y: 0};
  }
  getAnimations() {
    return [];
  }
  animate() {
    return {
      playState: 'running',
      currentTime: 0,
      finished: Promise.resolve(),
      cancel() {
        this.playState = 'idle';
      },
      finish() {
        this.playState = 'finished';
      },
      pause() {},
      play() {},
    };
  }
  scrollIntoView() {}
  scrollBy() {}
  getContext() {
    this._context ??= {
      canvas: this,
      drawImage() {},
      clearRect() {},
      fillRect() {},
      save() {},
      restore() {},
      beginPath() {},
      clip() {},
      rect() {},
      setTransform() {},
      translate() {},
      scale() {},
      measureText: () => ({width: 0}),
      createImageData: (width, height) => ({
        data: new Uint8ClampedArray(width * height * 4),
        width,
        height,
      }),
      getImageData: (_x, _y, width, height) => ({data: new Uint8ClampedArray(width * height * 4)}),
      putImageData() {},
    };
    return this._context;
  }
  toDataURL() {
    return 'data:,';
  }
}

function plainEvent(target, fields) {
  return {
    target,
    currentTarget: null,
    defaultPrevented: false,
    _stop: false,
    _stopImmediate: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {
      this._stop = true;
    },
    stopImmediatePropagation() {
      this._stop = true;
      this._stopImmediate = true;
    },
    ...fields,
  };
}

// Capture down the ancestor chain, target phase in registration order, then
// bubble up. stopImmediatePropagation also stops the target-phase remainder
// and every later node, matching the stage click guard's contract.
function dispatch(target, fields) {
  const event = plainEvent(target, fields);
  const path = [];
  for (let at = target; at; at = at.parent) path.push(at);
  const run = (node, phase) => {
    event.currentTarget = node;
    for (const entry of [...(node.listeners ?? [])]) {
      if (entry.type !== event.type) continue;
      if (phase === 'capture' && !entry.capture) continue;
      if (phase === 'bubble' && entry.capture) continue;
      entry.fn(event);
      if (event._stopImmediate) return true;
    }
    return event._stop;
  };
  let stopped = false;
  for (let depth = path.length - 1; depth >= 1 && !stopped; depth--)
    stopped = run(path[depth], 'capture');
  if (!stopped) {
    event.currentTarget = target;
    for (const entry of [...(target.listeners ?? [])]) {
      if (entry.type !== event.type) continue;
      entry.fn(event);
      if (event._stopImmediate) {
        stopped = true;
        break;
      }
    }
  }
  for (let depth = 1; depth < path.length && !stopped; depth++)
    stopped = run(path[depth], 'bubble');
  event.currentTarget = null;
  return event;
}

function eventTarget(name) {
  return {
    name,
    listeners: [],
    addEventListener(type, fn, options) {
      if (options?.signal?.aborted) return;
      this.listeners.push({type, fn, capture: Boolean(options?.capture)});
      if (options?.signal) {
        try {
          options.signal.addEventListener(
            'abort',
            () => this.removeEventListener(type, fn, options),
            {once: true},
          );
        } catch {}
      }
    },
    removeEventListener(type, fn, options) {
      const capture = Boolean(options?.capture);
      this.listeners = this.listeners.filter(
        (entry) => !(entry.type === type && entry.fn === fn && entry.capture === capture),
      );
    },
    fire(type, fields = {}) {
      const event = plainEvent(this, {type, ...fields});
      for (const entry of [...this.listeners]) if (entry.type === type) entry.fn(event);
      return event;
    },
  };
}

function installDom(t) {
  const win = eventTarget('window');
  Object.assign(win, {
    innerWidth: 1280,
    innerHeight: 720,
    screen: {width: 1920, height: 1080},
    devicePixelRatio: 1,
    matchMedia: () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }),
    getComputedStyle: (el) => ({
      opacity: '1',
      mixBlendMode: 'normal',
      clipPath: 'none',
      filter: 'none',
      ...el.style,
    }),
  });
  const doc = eventTarget('document');
  const documentElement = new FakeEl('html');
  documentElement.isConnected = true;
  const body = new FakeEl('body');
  body.isConnected = true;
  const selection = {
    isCollapsed: true,
    anchorNode: null,
    removed: 0,
    removeAllRanges() {
      this.isCollapsed = true;
      this.removed++;
    },
  };
  Object.assign(doc, {
    defaultView: win,
    documentElement,
    body,
    head: new FakeEl('head'),
    activeElement: body,
    hidden: false,
    _hasFocus: true,
    _selection: selection,
    hasFocus() {
      return this._hasFocus;
    },
    getSelection: () => selection,
    elementFromPoint: () => null,
    createElement: (tag) => {
      const el = new FakeEl(tag);
      el.ownerDocument = doc;
      return el;
    },
    createElementNS: (_namespace, tag) => {
      const el = new FakeEl(tag);
      el.ownerDocument = doc;
      return el;
    },
    getElementById: () => null,
  });
  win.document = doc;
  doc.documentElement.ownerDocument = doc;
  body.ownerDocument = doc;
  documentElement.append(body);
  const rafQueue = [];
  const previous = new Map();
  for (const [name, value] of [
    ['document', doc],
    ['window', win],
    ['requestAnimationFrame', (callback) => (rafQueue.push(callback), rafQueue.length)],
    [
      'cancelAnimationFrame',
      (id) => {
        rafQueue.splice(id - 1, 1);
      },
    ],
  ]) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
  }
  t.after(() => {
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  return {
    win,
    doc,
    selection,
    pumpFrames(count = 1) {
      for (let frame = 0; frame < count; frame++) {
        const queued = rafQueue.splice(0, rafQueue.length);
        for (const callback of queued) callback(performance.now());
      }
    },
  };
}

function makeDisplay(t, dom, {canAdvance = true, toggleHide = false} = {}) {
  const root = dom.doc.createElement('div');
  root.isConnected = true;
  dom.doc.body.append(root);
  const state = {advance: 0, skip: [], cancels: 0, sounds: [], toggled: 0};
  const controller = new AbortController();
  t.after(() => controller.abort());
  const display = new SiglusDisplay(
    root,
    new Map(),
    new Map(),
    1280,
    720,
    controller.signal,
    () => {
      state.advance++;
    },
    {root, changed() {}, report() {}},
    (active) => state.skip.push(active),
    () => {
      state.cancels++;
      return true;
    },
    (seNo, kind) => state.sounds.push([seNo, kind]),
    () => {
      state.toggled++;
      return toggleHide;
    },
    () => canAdvance,
  );
  return {display, root, state, controller};
}

const pointerFields = (over = {}) => ({
  pointerId: 1,
  button: 0,
  clientX: 10,
  clientY: 10,
  isTrusted: true,
  isPrimary: true,
  pointerType: 'mouse',
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  shiftKey: false,
  ...over,
});
const pointerDown = (target, over) =>
  dispatch(target, {type: 'pointerdown', ...pointerFields(over)});
const pointerUp = (target, over) => dispatch(target, {type: 'pointerup', ...pointerFields(over)});
const click = (target, over) =>
  dispatch(target, {type: 'click', button: 0, detail: 1, isTrusted: true, pointerId: 1, ...over});
const keyDown = (target, key, keyCode, over = {}) =>
  dispatch(target, {type: 'keydown', key, keyCode, repeat: false, isTrusted: true, ...over});
const keyUp = (target, key, keyCode, over = {}) =>
  dispatch(target, {type: 'keyup', key, keyCode, repeat: false, isTrusted: true, ...over});

function armHeldButton(
  display,
  {pointerId = 21, pushKeep = 0, element, target = {id: 2, group: 0}, releases},
) {
  display.heldButton = {pointerId, pushKeep, element, target, release: () => releases.push(target)};
  display.pressed = target;
  display.buttonPointers.set(0, pointerId);
}

function objectButton(doc, id, group) {
  const button = doc.createElement('button');
  button.dataset.siglusButton = String(id);
  button.dataset.siglusGroup = String(group);
  return button;
}

// --- PE contracts: native evidence for the sampler the DOM tests rely on ---
const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const anemoi = corpus.binaries.find((entry) => entry.id === 'anemoi');
const exePath = process.env.SIGLUS_ANEMOI_EXE ?? anemoi.exePath;
const exeOptional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exePath);

function openAnemoi() {
  const bytes = fs.readFileSync(exePath);
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
  );
  const image = PeImage.parse(bytes);
  assert.equal(image.imageBase, 0x400000n);
  const offset = (va, length) => image.fileOffset(va - Number(image.imageBase), length);
  const u32 = (va) => bytes.readUInt32LE(offset(va, 4));
  const operand = (at, expected) => {
    const va = u32(at);
    assert.equal(va, expected, 'operand at 0x' + at.toString(16));
    return va;
  };
  const double = (at, expected) => bytes.readDoubleLE(offset(operand(at, expected), 8));
  const bodyHash = (va, size) => {
    const start = offset(va, size);
    return createHash('sha256')
      .update(bytes.subarray(start, start + size))
      .digest('hex');
  };
  return {bytes, offset, u32, operand, double, bodyHash};
}

test(
  'native sampler bodies at 0x6c0670/0x6c0710/0x6c0770 and their operands match the PE',
  {skip: exeOptional},
  () => {
    const {bytes, offset, u32, operand, double, bodyHash} = openAnemoi();
    // 0x6c0670 next-sample rotation, 0x6c0710 key-down zeroing, 0x6c0770 release
    // measurement. Sizes end at each ret (0x6c0704, 0x6c0768, 0x6c0908).
    assert.equal(
      bodyHash(0x6c0670, 0x95),
      '30afd4de7c0f123ea895a8fcb514a6be61c128ec597e8be87d09c84fe9b66a37',
    );
    assert.equal(
      bodyHash(0x6c0710, 0x59),
      'cac2fd9e0d6ee145e6ed95564491bd03416a3b23fc0c1251b7ac80c330df074c',
    );
    assert.equal(
      bodyHash(0x6c0770, 0x199),
      '2fb165cd1af168945f08212f0e9296f899de7863f8f7037ed83dc977f81f47f7',
    );
    // 0x6c069c: cmp [esi+0x30],1 expires the flick flag on the next sample.
    assert.equal(u32(0x6c069c), 0x01307e83);
    // 0x6c06de cmp ecx,10 / 0x6c06e1 jl: rotation is skipped below ten signed ticks.
    assert.deepEqual(
      [...bytes.subarray(offset(0x6c06de, 3), offset(0x6c06de, 3) + 3)],
      [0x83, 0xf9, 0x0a],
    );
    assert.equal(u32(0x6c06e1) & 0xff, 0x7c);
    // 0x6c06a9 calls the tick source through [0xa175e8].
    operand(0x6c06ab, 0xa175e8);
    // 0x6c07a5 je exits the release measurement when the previous tick is zero.
    assert.equal(0x6c07ab + (u32(0x6c07a7) | 0), 0x6c0902);
    // 0x6c081e/0x6c0832 widened inch constant, 0xa86d80 scale 1000, 0x6c08ec gate 180.
    const inch = double(0x6c081e + 4, 0xa86c00);
    assert.equal(double(0x6c0832 + 4, 0xa86c00), inch);
    assert.equal(double(0x6c082a + 4, 0xa86d80), 1000);
    assert.equal(double(0x6c0844 + 4, 0xa86d80), 1000);
    assert.equal(double(0x6c08ec + 4, 0xa86d68), 180);
    // mouse.next at 0x6c0b60 samples all three buttons through 0x6c0670.
    assert.equal(0x6c0b6b + (u32(0x6c0b67) | 0), 0x6c0670);
    assert.equal(0x6c0b73 + (u32(0x6c0b6f) | 0), 0x6c0670);
    assert.equal(0x6c0b7e + (u32(0x6c0b7a) | 0), 0x6c0670);
  },
);

test('flick sampler rotation boundaries mirror 0x6c0670 and the 0x6c08ec gate', () => {
  const sampler = new SiglusFlickSampler();
  sampler.sample(0, 0, 1000);
  sampler.sample(500, 0, 1009);
  assert.equal(sampler.release(), undefined, '9ms: no rotation, no completed pair');
  sampler.sample(500, 0, 1010);
  assert.equal(
    sampler.release().pixelsPerSecond,
    50000,
    'exactly 10ms rotates (cmp 10 / jl at 0x6c06de)',
  );
  sampler.sample(550, 0, 1015);
  assert.equal(
    sampler.release().pixelsPerSecond,
    50000,
    'release reads the last rotated pair, never new coords',
  );

  const wrapped = new SiglusFlickSampler();
  wrapped.sample(0, 0, 0xfffffffa);
  wrapped.sample(100, 0, 3);
  assert.equal(wrapped.release(), undefined, 'signed delta 9 across the tick wrap does not rotate');
  wrapped.sample(100, 0, 4);
  assert.equal(wrapped.release().pixelsPerSecond, 10000, 'signed delta 10 across the wrap rotates');

  const zeroTick = new SiglusFlickSampler();
  zeroTick.sample(0, 0, 0);
  zeroTick.sample(50, 0, 5);
  assert.equal(zeroTick.release(), undefined, 'previous tick zero exits at 0x6c07a5');
  zeroTick.sample(100, 0, 16);
  assert.equal(zeroTick.release().pixelsPerSecond, (50 * 1000) / 11);

  const config = new Map([
    ['FLICK_SCENE.CNT', '1'],
    ['FLICK_SCENE.000.ANGLE', '7'],
    ['FLICK_SCENE.000.SCENE', '"down"'],
  ]);
  assert.equal(
    siglusFlickScene(config, {angle: 0, millimetresPerSecond: 180}),
    'FLICK_SCENE.000.SCENE',
    'gate is inclusive at 0x6c08ec',
  );
  assert.equal(siglusFlickScene(config, {angle: 0, millimetresPerSecond: 179.999}), undefined);
  const quarter = Math.fround(Math.PI / 4);
  assert.equal(
    siglusFlickScene(config, {angle: quarter, millimetresPerSecond: 1000}),
    undefined,
    'down region ends before +pi/4',
  );
  assert.equal(
    siglusFlickScene(config, {angle: quarter - 1e-9, millimetresPerSecond: 1000}),
    'FLICK_SCENE.000.SCENE',
  );
  assert.equal(
    measureSiglusFlick(50, 0, 0).millimetresPerSecond,
    Infinity,
    'zero elapsed keeps the native divide',
  );
});

// --- Hazard 1: captured button release after rebuild / DOM replacement ---
test('captured button release after layer rebuild decides exactly once on the replacement', (t) => {
  const dom = installDom(t);

  {
    // pushKeep: capture retargets the release to the stage; decision fires on
    // pointerup and the trailing click is consumed exactly once.
    const {display, state} = makeDisplay(t, dom);
    const button = objectButton(dom.doc, 2, 0);
    display.stage.append(button);
    const releases = [];
    armHeldButton(display, {pointerId: 21, pushKeep: 1, element: button, releases});
    pointerUp(display.stage, {pointerId: 21});
    assert.deepEqual(releases, [{id: 2, group: 0}]);
    assert.equal(display.pressed, undefined);
    assert.equal(display.heldButton, undefined);
    click(button, {pointerId: 21});
    assert.deepEqual(releases, [{id: 2, group: 0}], 'trailing click cannot decide twice');
    assert.equal(state.advance, 0, 'consumed click cannot advance the page either');
    dispatch(display.stage, {type: 'lostpointercapture', ...pointerFields({pointerId: 21})});
    assert.deepEqual(
      releases,
      [{id: 2, group: 0}],
      'lostpointercapture after the release is inert',
    );
    click(button, {pointerId: 21});
    assert.equal(state.advance, 1, 'consumption is spent: the next physical click counts');
  }

  {
    // Non-pushKeep, original node removed by the rebuild: the release targets
    // the common ancestor layer, so hover must re-hit-test the replacement.
    const {display, state} = makeDisplay(t, dom);
    const layer = dom.doc.createElement('div');
    const original = objectButton(dom.doc, 2, 0);
    display.stage.append(layer);
    layer.append(original);
    const releases = [];
    armHeldButton(display, {pointerId: 22, pushKeep: 0, element: original, releases});
    original.remove();
    const replacement = objectButton(dom.doc, 2, 0);
    layer.append(replacement);
    dom.doc.elementFromPoint = () => replacement;
    pointerUp(layer, {pointerId: 22});
    assert.deepEqual(releases, [{id: 2, group: 0}], 'replacement under the pointer decides');
    assert.deepEqual(display.hovered, {id: 2, group: 0});
    click(replacement, {pointerId: 22});
    assert.deepEqual(releases, [{id: 2, group: 0}]);
    assert.equal(state.advance, 0);
  }

  {
    // Replacement is a different control: the held target must not decide.
    const {display} = makeDisplay(t, dom);
    const layer = dom.doc.createElement('div');
    const original = objectButton(dom.doc, 2, 0);
    display.stage.append(layer);
    layer.append(original);
    const releases = [];
    armHeldButton(display, {pointerId: 23, pushKeep: 0, element: original, releases});
    original.remove();
    const other = objectButton(dom.doc, 9, 3);
    layer.append(other);
    dom.doc.elementFromPoint = () => other;
    pointerUp(layer, {pointerId: 23});
    assert.deepEqual(releases, []);
    assert.equal(display.pointerConsumed(23), false, 'no consumption without a decision');
    assert.equal(display.heldButton, undefined);
    assert.equal(display.pressed, undefined);
  }

  {
    // Pointer released over empty stage after the rebuild: no decision.
    const {display} = makeDisplay(t, dom);
    const layer = dom.doc.createElement('div');
    const original = objectButton(dom.doc, 2, 0);
    display.stage.append(layer);
    layer.append(original);
    const releases = [];
    armHeldButton(display, {pointerId: 24, pushKeep: 0, element: original, releases});
    original.remove();
    dom.doc.elementFromPoint = () => null;
    pointerUp(layer, {pointerId: 24});
    assert.deepEqual(releases, []);
    assert.equal(display.pointerConsumed(24), false);
  }

  {
    // Connected non-pushKeep release: the stage handler must not decide; the
    // browser click on the still-connected button owns the decision.
    const {display} = makeDisplay(t, dom);
    const button = objectButton(dom.doc, 2, 0);
    display.stage.append(button);
    const releases = [];
    armHeldButton(display, {pointerId: 25, pushKeep: 0, element: button, releases});
    pointerUp(button, {pointerId: 25});
    assert.deepEqual(releases, []);
    assert.equal(display.pointerConsumed(25), false, 'click handler remains free to decide');
    assert.equal(display.heldButton, undefined);
    assert.equal(display.pressed, undefined);
  }
});

test('right-button and unrelated-pointer ends never decide a left-held button', (t) => {
  const dom = installDom(t);
  const {display} = makeDisplay(t, dom);
  const button = objectButton(dom.doc, 2, 0);
  display.stage.append(button);
  const releases = [];
  armHeldButton(display, {pointerId: 7, pushKeep: 1, element: button, releases});
  display.buttonPointers.set(2, 7);

  pointerUp(display.stage, {pointerId: 7, button: 2});
  assert.deepEqual(releases, [], 'right release shares the mouse pointerId but must not decide');
  assert.deepEqual(display.pressed, {id: 2, group: 0});
  assert.equal(display.heldButton?.pointerId, 7);
  display.keys[0].pending.push(true);

  dispatch(display.stage, {
    type: 'pointercancel',
    ...pointerFields({pointerId: 99, pointerType: 'touch'}),
  });
  assert.deepEqual(releases, []);
  assert.equal(display.heldButton?.pointerId, 7, 'unrelated touch cancel keeps the mouse press');
  assert.deepEqual(display.keys[0].pending, [true]);
  assert.equal(display.buttonPointers.get(0), 7);

  pointerUp(display.stage, {pointerId: 7});
  assert.deepEqual(releases, [{id: 2, group: 0}], 'the matching left release decides exactly once');

  // A cancel for the tracked pointer resets without deciding.
  const second = makeDisplay(t, dom);
  const button2 = objectButton(dom.doc, 3, 0);
  second.display.stage.append(button2);
  const releases2 = [];
  let resets = 0;
  second.display.onMouseReset = () => resets++;
  armHeldButton(second.display, {
    pointerId: 8,
    pushKeep: 1,
    element: button2,
    target: {id: 3, group: 0},
    releases: releases2,
  });
  dispatch(second.display.stage, {type: 'pointercancel', ...pointerFields({pointerId: 8})});
  assert.deepEqual(releases2, []);
  assert.equal(second.display.heldButton, undefined);
  assert.equal(second.display.pressed, undefined);
  assert.deepEqual(second.display.keys[0].pending, []);
  assert.equal(resets, 1);
});

// --- Hazard 5 (per-pointer ownership) ---
test('two in-flight presses keep independent trailing-click ownership', (t) => {
  const dom = installDom(t);
  const {display, state} = makeDisplay(t, dom);
  pointerDown(display.stage, {pointerId: 11});
  pointerDown(display.stage, {pointerId: 12});
  assert.equal(state.advance, 2, 'each press advances on press');
  click(display.stage, {pointerId: 11});
  assert.equal(state.advance, 2, 'first trailing click is consumed by its own press');
  click(display.stage, {pointerId: 12});
  assert.equal(state.advance, 2, 'second trailing click is consumed by its own press');
  click(display.stage, {pointerId: 11});
  assert.equal(state.advance, 3, 'consumption is spent exactly once per press');

  // A stale consumption for a reused pointerId is dropped by its next down.
  display.consumePointer(5);
  const button = objectButton(dom.doc, 4, 0);
  display.stage.append(button);
  pointerDown(button, {pointerId: 5});
  assert.equal(state.advance, 3, 'button presses do not advance on press');
  click(button, {pointerId: 5});
  assert.equal(state.advance, 4, 'stale consumption cannot swallow the reused pointer click');
});

// --- Hazard 2: blur / hidden / focus loss vs synchronous restoration ---
test('window blur resets held Ctrl, Space, mouse and flick history', (t) => {
  const dom = installDom(t);
  const {display, state} = makeDisplay(t, dom);
  const stage = display.stage;
  keyDown(stage, 'Control', 17);
  keyDown(stage, ' ', 32);
  pointerDown(stage, {pointerId: 31});
  display.recordReleaseGesture(0, measureSiglusFlick(300, 0, 10));
  assert.deepEqual(state.skip, [true]);
  assert.equal(state.advance, 2, 'Space and the stage press each advance once');

  dom.win.fire('blur');
  assert.deepEqual(state.skip, [true, false]);
  assert.equal(display.vkDown.size, 0, 'held Ctrl/Space are dropped');
  assert.deepEqual(display.keys[0].pending, []);
  display.sampleMouseInput();
  assert.equal(display.inputState(0, 10), 0, 'browser reset drops the flick flag');
  assert.equal(display.inputState(0, 14), 0, 'browser reset drops the measured velocity');

  keyUp(stage, ' ', 32);
  assert.equal(state.advance, 2, 'stray Space keyup after blur cannot advance');
  click(stage, {pointerId: 31});
  assert.equal(state.advance, 2, 'trailing click of the blurred press is consumed');
  keyDown(stage, ' ', 32);
  assert.equal(state.advance, 3, 'the next physical Space press counts once');
});

test('hidden document resets held input once; becoming visible does not clear again', (t) => {
  const dom = installDom(t);
  const {display, state} = makeDisplay(t, dom);
  keyDown(display.stage, 'Control', 17);
  dom.doc.hidden = true;
  dom.doc.fire('visibilitychange');
  assert.deepEqual(state.skip, [true, false]);
  assert.equal(display.vkDown.size, 0);
  dom.doc.hidden = false;
  dom.doc.fire('visibilitychange');
  assert.deepEqual(state.skip, [true, false], 'visible transition is not a reset');
});

test('synchronous focus restoration inside the stage preserves held input', async (t) => {
  const dom = installDom(t);
  const {display, state} = makeDisplay(t, dom);
  const stage = display.stage;
  keyDown(stage, 'Control', 17);
  keyDown(stage, ' ', 32);
  pointerDown(stage, {pointerId: 41});
  pointerUp(stage, {pointerId: 41});
  display.recordReleaseGesture(0, measureSiglusFlick(300, 0, 10));

  const focused = objectButton(dom.doc, 6, 0);
  stage.append(focused);
  focused.focus();
  display.preserveStageFocus(() => {
    focused.remove();
    dom.doc.activeElement = dom.doc.body;
    dispatch(focused, {type: 'focusout', relatedTarget: null});
  });
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(state.skip, [true], 'no deactivation after synchronous restoration');
  assert.equal(display.vkDown.has(17), true, 'Ctrl remains held');
  assert.equal(display.vkDown.has(32), true, 'Space remains held');
  assert.equal(display.keys[0].pending.length, 2, 'queued release measurement survives');
  assert.equal(display.keys[0].pending[0], true);
  assert.equal(typeof display.keys[0].pending[1], 'object');
  display.sampleMouseInput();
  display.sampleMouseInput();
  assert.equal(display.inputState(0, 10), 1, 'flick history survives the rebuild');
  keyUp(stage, ' ', 32);
  keyDown(stage, ' ', 32);
  assert.equal(state.advance, 3, 'Space, press and the fresh Space press: three counts total');
});

test('actual stage focus loss resets held input; internal focus moves do not', async (t) => {
  const dom = installDom(t);
  const {display, state} = makeDisplay(t, dom);
  const stage = display.stage;
  keyDown(stage, 'Control', 17);
  const first = objectButton(dom.doc, 1, 0);
  const second = objectButton(dom.doc, 2, 0);
  stage.append(first, second);
  first.focus();
  dom.doc.activeElement = second;
  dispatch(first, {type: 'focusout', relatedTarget: second});
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(state.skip, [true], 'focus moving inside the stage is not a loss');
  assert.equal(display.vkDown.has(17), true);

  dom.doc.activeElement = dom.doc.body;
  dispatch(stage, {type: 'focusout', relatedTarget: dom.doc.body});
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(state.skip, [true, false]);
  assert.equal(display.vkDown.size, 0, 'real focus loss drops held Ctrl');
});

// --- Hazard 5: exact counts per physical press ---
test('each physical press advances exactly once across press/click/touch/modifier routes', (t) => {
  const dom = installDom(t);
  const rows = [
    {
      name: 'mouse press-advance',
      canAdvance: true,
      down: {},
      target: 'stage',
      afterDown: 1,
      afterClick: 1,
    },
    {
      name: 'mouse click-path',
      canAdvance: false,
      down: {},
      target: 'stage',
      afterDown: 0,
      afterClick: 1,
    },
    {
      name: 'touch waits for click',
      canAdvance: true,
      down: {pointerType: 'touch'},
      target: 'stage',
      afterDown: 0,
      afterClick: 1,
    },
    {
      name: 'ctrl press waits for click',
      canAdvance: true,
      down: {ctrlKey: true},
      target: 'stage',
      afterDown: 0,
      afterClick: 1,
    },
    {
      name: 'dialogue target waits for click',
      canAdvance: true,
      down: {},
      target: 'dialogue',
      afterDown: 0,
      afterClick: 1,
    },
  ];
  for (const [index, row] of rows.entries()) {
    const {display, state} = makeDisplay(t, dom, {canAdvance: row.canAdvance});
    const target = row.target === 'dialogue' ? appendToMessage(dom, display) : display.stage;
    pointerDown(target, {pointerId: 100 + index, ...row.down});
    assert.equal(state.advance, row.afterDown, `${row.name}: after pointerdown`);
    click(target, {pointerId: 100 + index});
    assert.equal(
      state.advance,
      row.afterClick,
      `${row.name}: press plus trailing click count once`,
    );
    click(target, {pointerId: 100 + index});
    assert.equal(
      state.advance,
      row.afterClick + 1,
      `${row.name}: the next click is a new physical count`,
    );
  }
});

function appendToMessage(dom, display) {
  const target = dom.doc.createElement('div');
  display.message.append(target);
  return target;
}

test('Space and Enter advance once per physical keydown; repeats and keyups do not count', (t) => {
  const dom = installDom(t);
  const {display, state} = makeDisplay(t, dom);
  const stage = display.stage;
  keyDown(stage, ' ', 32);
  keyDown(stage, ' ', 32, {repeat: true});
  keyUp(stage, ' ', 32);
  assert.equal(state.advance, 1);
  keyDown(stage, 'Enter', 13);
  keyDown(stage, 'Enter', 13, {repeat: true});
  keyUp(stage, 'Enter', 13);
  assert.equal(state.advance, 2);
  keyDown(stage, 'Escape', 27);
  keyDown(stage, 'Escape', 27, {repeat: true});
  assert.equal(state.cancels, 1, 'Escape cancels once per physical press');
  assert.equal(state.advance, 2);
});

// --- Hazard 3: drag/flick across a page transition consumes the trailing click ---
function makeFlickRig(t, dom, {canAdvance}) {
  const made = makeDisplay(t, dom, {canAdvance});
  const calls = [];
  const config = new Map([
    ['FLICK_SCENE.CNT', '4'],
    ['FLICK_SCENE.000.ANGLE', '5'],
    ['FLICK_SCENE.000.SCENE', '"flick_up"'],
    ['FLICK_SCENE.001.ANGLE', '6'],
    ['FLICK_SCENE.001.SCENE', '"flick_right"'],
    ['FLICK_SCENE.002.ANGLE', '7'],
    ['FLICK_SCENE.002.SCENE', '"flick_down"'],
    ['FLICK_SCENE.003.ANGLE', '8'],
    ['FLICK_SCENE.003.SCENE', '"flick_left"'],
  ]);
  const player = Object.assign(Object.create(SiglusPlayer.prototype), {
    display: made.display,
    controller: new AbortController(),
    game: {config},
    waitingForPage: true,
    systemMenuEnabled: true,
    systemCallDepth: 0,
    userMessageHidden: false,
    wait: (value) => calls.push([value, player.pendingSystemShortcut]),
  });
  t.after(() => player.controller.abort());
  player.installFlickInput();
  return {...made, player, calls};
}

test('drag across a page transition counts the press once and never fires the flick scene', (t) => {
  const dom = installDom(t);
  let clock = 1000;
  t.mock.method(performance, 'now', () => clock);
  t.mock.timers.enable({apis: ['setInterval']});
  const {display, state, calls} = makeFlickRig(t, dom, {canAdvance: true});
  const stage = display.stage;
  pointerDown(stage, {pointerId: 51, clientX: 0, clientY: 0});
  assert.equal(state.advance, 1, 'press advances the page immediately');
  dispatch(stage, {
    type: 'pointermove',
    ...pointerFields({pointerId: 51, clientX: 300, clientY: 0}),
  });
  clock += 10;
  t.mock.timers.tick(10);
  pointerUp(stage, {pointerId: 51, clientX: 300, clientY: 0});
  assert.deepEqual(calls, [], 'a consumed press cannot also dispatch its flick scene');
  click(stage, {pointerId: 51});
  assert.equal(state.advance, 1, 'the trailing click is consumed exactly once');
});

test('flick release dispatches its scene exactly once when the press did not advance', (t) => {
  const dom = installDom(t);
  let clock = 1000;
  t.mock.method(performance, 'now', () => clock);
  t.mock.timers.enable({apis: ['setInterval']});
  const {display, state, calls} = makeFlickRig(t, dom, {canAdvance: false});
  const stage = display.stage;
  pointerDown(stage, {pointerId: 52, clientX: 0, clientY: 0});
  dispatch(stage, {
    type: 'pointermove',
    ...pointerFields({pointerId: 52, clientX: 300, clientY: 0}),
  });
  clock += 10;
  t.mock.timers.tick(10);
  pointerUp(stage, {pointerId: 52, clientX: 300, clientY: 0});
  assert.deepEqual(calls, [[7, 'FLICK_SCENE.001.SCENE']]);
  click(stage, {pointerId: 52});
  assert.deepEqual(calls, [[7, 'FLICK_SCENE.001.SCENE']], 'trailing click cannot dispatch twice');
  assert.equal(state.advance, 0);
});

test('window blur mid-drag cancels the flick scene and consumes the trailing click', (t) => {
  const dom = installDom(t);
  let clock = 1000;
  t.mock.method(performance, 'now', () => clock);
  t.mock.timers.enable({apis: ['setInterval']});
  const {display, state, calls} = makeFlickRig(t, dom, {canAdvance: false});
  const stage = display.stage;
  pointerDown(stage, {pointerId: 53, clientX: 0, clientY: 0});
  dispatch(stage, {
    type: 'pointermove',
    ...pointerFields({pointerId: 53, clientX: 300, clientY: 0}),
  });
  clock += 10;
  t.mock.timers.tick(10);
  dom.win.fire('blur');
  pointerUp(stage, {pointerId: 53, clientX: 300, clientY: 0});
  assert.deepEqual(calls, [], 'the reset stops gesture sampling before release');
  click(stage, {pointerId: 53});
  assert.equal(state.advance, 0, 'the blurred press trailing click is consumed');
  assert.deepEqual(calls, []);
});

// --- Hazard 4: weather/particle overlay over title controls ---
test('animated weather overlays never intercept hits or unmount title controls', async (t) => {
  const dom = installDom(t);
  const {display, state} = makeDisplay(t, dom);
  display.objectGraphic = async () => ({
    width: 8,
    height: 8,
    x: 0,
    y: 0,
    centerX: 0,
    centerY: 0,
    image: {},
  });
  display.graphicCutCount = async () => 1;

  const titleButton = objectButton(dom.doc, 1, 9);
  titleButton.style.cssText =
    'position:absolute;border:0;padding:0;background:none;pointer-events:auto';
  display.controls.hidden = false;
  display.controls.append(titleButton);
  const weather = {
    name: 'snow',
    weather: {mode: 1, params: {0: 5, 1: 0, 2: 0}, started: performance.now()},
  };
  const layer = await display.weatherLayer(weather);
  assert.ok(layer);
  display.stage.append(layer);

  assert.match(layer.style.cssText, /pointer-events:none/, 'weather layer opts out of hit testing');
  for (const particle of layer.children) {
    assert.match(particle.style.cssText, /pointer-events:none/);
    for (const canvas of particle.children) assert.equal(canvas.style.pointerEvents, 'none');
  }

  // Browser hit test honours pointer-events: the overlay is on top in tree
  // order but its whole subtree is skipped.
  const hittable = (el) => {
    // Nearest specified pointer-events wins, as in CSS: a button re-enables
    // hits inside the pointer-events:none controls container.
    for (let at = el; at; at = at.parent) {
      const cssText = typeof at.style?.cssText === 'string' ? at.style.cssText : '';
      const specified =
        at.style?.pointerEvents ??
        (cssText.includes('pointer-events:auto')
          ? 'auto'
          : cssText.includes('pointer-events:none')
            ? 'none'
            : undefined);
      if (specified) return specified !== 'none';
    }
    return true;
  };
  const topmost = (el) => {
    for (let i = el.children.length - 1; i >= 0; i--) {
      const hit = topmost(el.children[i]);
      if (hit) return hit;
    }
    return hittable(el) && el !== dom.doc.body ? el : null;
  };
  dom.doc.elementFromPoint = () => topmost(display.stage);

  dispatch(display.stage, {type: 'pointermove', ...pointerFields({pointerId: 61})});
  assert.deepEqual(
    display.hovered,
    {id: 1, group: 9},
    'hover reaches the title button under the snow',
  );

  for (let frame = 0; frame < 5; frame++) dom.pumpFrames(1);
  assert.equal(titleButton.isConnected, true, 'weather ticks never unmount controls');
  assert.equal(display.controls.children.includes(titleButton), true);
  dispatch(display.stage, {type: 'pointermove', ...pointerFields({pointerId: 61})});
  assert.deepEqual(display.hovered, {id: 1, group: 9});

  layer.remove();
  dom.pumpFrames(3);
  assert.equal(titleButton.isConnected, true, 'removing the overlay leaves controls mounted');

  const rebuilt = await display.weatherLayer(weather);
  display.stage.append(rebuilt);
  dom.pumpFrames(3);
  assert.equal(titleButton.isConnected, true, 'rebuilding the overlay leaves controls mounted');
  assert.equal(display.controls.children.includes(titleButton), true);

  pointerDown(titleButton, {pointerId: 62});
  click(titleButton, {pointerId: 62});
  assert.equal(state.advance, 1, 'the title press counts exactly once through the overlay');
});
