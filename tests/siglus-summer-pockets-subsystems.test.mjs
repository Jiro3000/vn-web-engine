import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  SiglusFlickSampler,
  measureSiglusFlick,
  siglusFlickScene,
} from '../dist/engines/siglus/flick.js';
import {
  clearSiglusMouseKeys,
  createSiglusMouseKeyState,
  readSiglusMouseButtonState,
  sampleSiglusMouseKeys,
} from '../dist/engines/siglus/input-state.js';
import {siglusInstallFlickInput} from '../dist/engines/siglus/player-bootstrap.js';
import {parseButtonActionStates} from '../dist/engines/siglus/mwnd.js';
import {
  siglusRunSelbtn,
  siglusStageMwndCommand,
  siglusWorldCommand,
} from '../dist/engines/siglus/mwnd-commands.js';
import {siglusDispatchCommand} from '../dist/engines/siglus/command-router.js';
import {
  siglusG00bufCommand,
  siglusG00bufCount,
  siglusSystemCommand,
} from '../dist/engines/siglus/system-commands.js';
import {
  siglusPrepareFonts,
  siglusPrepareFrameActions,
} from '../dist/engines/siglus/display-message-flow.js';
import {siglusShowHistory, siglusShowSelectionButtons} from '../dist/engines/siglus/display-ui.js';
import {
  siglusDisplayShowMessageFaces,
  siglusDisplayShowMessageObjects,
  siglusDisplayUpdateSpeakerVisibility,
  siglusDisplayFontFamily,
  siglusDisplaySetMessageLayerOverride,
} from '../dist/engines/siglus/display-message-text.js';
import {siglusDisplaySetScenePaused} from '../dist/engines/siglus/display-present.js';
import {
  siglusApplyButtonVisualStateToObject,
  siglusResolveButtonVisualState,
} from '../dist/engines/siglus/display-webgl-stage-assets.js';
import {siglusDrawObjects} from '../dist/engines/siglus/display-compositor.js';
import {
  siglusClearG00Buffers as clearG00Buffers,
  siglusResource,
  siglusSetG00Buffer as setG00Buffer,
} from '../dist/engines/siglus/display-graphics.js';
import {freshSiglusWorld, resetSiglusWorld} from '../dist/engines/siglus/world-state.js';
import {readSiglusToneCurves} from '../dist/formats/siglus/tonecurve.js';
import {SiglusDbs} from '../dist/formats/siglus/dbs.js';
import {dbsMask} from '../dist/formats/siglus/tables.js';
import {loadSiglusDatabase} from '../dist/engines/siglus/namae-cgtable.js';
import {siglusSyscomCommand} from '../dist/engines/siglus/syscom-commands.js';

const MUTATION_RUN = process.env.SIGLUS_MUTATION_RUN === '1';
const SPRB_DIR =
  process.env.SIGLUS_SPRB_DIR ??
  '/Volumes/Transcend/Torrents/1GAMES/Summer Pockets REFLECTION BLUE';
const SUNNYSIDE_DIR =
  process.env.SIGLUS_SUNNYSIDE_DIR ??
  '/Volumes/Transcend/Torrents/[261218] [Key] Summer Pockets Sunnyside Stories/(一般ゲーム) [261218] [Key] Summer Pockets Sunnyside Stories/StartData/GameData';
const hasSprb = fs.existsSync(path.join(SPRB_DIR, 'Scene.pck'));

// --- Compact synthetic DOM ------------------------------------------------

class FakeAnimation {
  constructor() {
    this.playState = 'running';
    this.currentTime = 0;
    this.cancelled = false;
  }
  cancel() {
    this.cancelled = true;
    this.playState = 'idle';
  }
}

class FakeEl {
  constructor(tag = 'div') {
    this.tagName = String(tag).toUpperCase();
    const style = {
      cssText: '',
      setProperty(key, value) {
        style[key] = String(value);
      },
      removeProperty(key) {
        delete style[key];
      },
      getPropertyValue(key) {
        return style[key] ?? '';
      },
    };
    this.style = style;
    this.dataset = {};
    this.children = [];
    this.listeners = new Map();
    this.animations = [];
    this.hidden = false;
    this.disabled = false;
    this.textContent = '';
    this.value = '';
    this.width = 0;
    this.height = 0;
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.clientHeight = 0;
    this.offsetLeft = 0;
    this.offsetTop = 0;
    this._attrs = {};
    this._parent = null;
    this._removed = false;
    this.removed = false;
    this.inert = false;
  }
  get parentElement() {
    return this._parent;
  }
  get isConnected() {
    return !this.removed;
  }
  get firstElementChild() {
    return this.children[0] ?? null;
  }
  append(...nodes) {
    for (const raw of nodes.flat(Infinity)) {
      if (raw === undefined || raw === null) continue;
      const node = typeof raw === 'string' ? {nodeType: 3, textContent: raw, remove() {}} : raw;
      if (node.remove) node.remove();
      node._parent = this;
      this.children.push(node);
    }
  }
  prepend(...nodes) {
    for (const node of nodes.reverse()) {
      if (node.remove) node.remove();
      node._parent = this;
      this.children.unshift(node);
    }
  }
  appendChild(node) {
    this.append(node);
    return node;
  }
  remove() {
    this.removed = true;
    this._removed = true;
    if (this._parent) {
      const index = this._parent.children.indexOf(this);
      if (index >= 0) this._parent.children.splice(index, 1);
      this._parent = null;
    }
  }
  replaceChildren(...nodes) {
    for (const child of [...this.children]) child.remove?.();
    this.children = [];
    this.append(...nodes);
  }
  setAttribute(key, value) {
    this._attrs[key] = String(value);
    if (key === 'aria-label') this._ariaLabel = String(value);
  }
  getAttribute(key) {
    return this._attrs[key] ?? null;
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener() {}
  animate(keyframes, options) {
    const animation = new FakeAnimation();
    this.animations.push({keyframes, options, animation});
    return animation;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (el) => {
      for (const child of el.children ?? []) {
        if (selector === 'button' && child.tagName === 'BUTTON') out.push(child);
        else if (selector === 'canvas' && child.tagName === 'CANVAS') out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  closest() {
    return null;
  }
  focus() {}
  setPointerCapture() {}
  hasPointerCapture() {
    return false;
  }
  getBoundingClientRect() {
    return {left: 0, top: 0, width: 100, height: 100};
  }
  scrollBy() {}
  getContext(tag) {
    if (this._context) return this._context;
    const self = this;
    this._context = {
      clearRect() {},
      drawImage(image) {
        self._drawn = [...(self._drawn ?? []), image?.tag ?? image?.name ?? image?.cut];
      },
      measureText(text) {
        return {width: String(text).length * 8, alphabeticBaseline: 0};
      },
      save() {},
      restore() {},
    };
    return this._context;
  }
}

class FakeCanvas extends FakeEl {
  constructor() {
    super('canvas');
  }
}

class FakeButton extends FakeEl {
  constructor() {
    super('button');
  }
}

function installFakeDocument(t) {
  const created = [];
  const doc = {
    createElement(tag) {
      const el =
        tag === 'canvas' ? new FakeCanvas() : tag === 'button' ? new FakeButton() : new FakeEl(tag);
      el._ownerDocument = doc;
      created.push(el);
      return el;
    },
    createTextNode(text) {
      return {data: text, nodeType: 3, textContent: text};
    },
  };
  const previous = new Map();
  const setGlobal = (name, value) => {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
  };
  setGlobal('document', doc);
  setGlobal('HTMLElement', FakeEl);
  setGlobal('HTMLCanvasElement', FakeCanvas);
  setGlobal('HTMLButtonElement', FakeButton);
  t.after(() => {
    for (const name of [...previous.keys()].reverse()) {
      const descriptor = previous.get(name);
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  return created;
}

// --- FLICK_SCENE ----------------------------------------------------------

test('flick: outside angle regions follow ordered COMISD bounds and skip NaN (0x633e58..0x633f3b)', () => {
  const at = (angle, vel = 200) => ({angle, millimetresPerSecond: vel});
  const one = (angleNo, scene, extra = []) =>
    new Map([
      ['FLICK_SCENE.CNT', '1'],
      ['FLICK_SCENE.000.ANGLE', String(angleNo)],
      ['FLICK_SCENE.000.SCENE', JSON.stringify(scene)],
      ...extra,
    ]);
  const q = Math.fround(Math.PI / 4);
  const h = Math.fround(Math.PI / 2);
  const tq = Math.fround((3 * Math.PI) / 4);
  // Region 1 (outside [-pi/2, pi/2)) and region 5 (outside [-3pi/4, 3pi/4))
  // skip NaN; outside fires for angle < start or angle >= end.
  assert.equal(siglusFlickScene(one(1, 'r1'), at(Number.NaN)), undefined, 'NaN region 1');
  assert.equal(siglusFlickScene(one(5, 'r5'), at(Number.NaN)), undefined, 'NaN region 5');
  assert.equal(siglusFlickScene(one(1, 'r1'), at(h)), 'FLICK_SCENE.000.SCENE', 'r1 >= pi/2');
  assert.equal(siglusFlickScene(one(1, 'r1'), at(h - 1e-6)), undefined);
  assert.equal(siglusFlickScene(one(1, 'r1'), at(-h)), undefined, '-pi/2 is inside');
  assert.equal(siglusFlickScene(one(1, 'r1'), at(-h - 1e-6)), 'FLICK_SCENE.000.SCENE');
  assert.equal(siglusFlickScene(one(5, 'r5'), at(tq)), 'FLICK_SCENE.000.SCENE', 'r5 >= 3pi/4');
  assert.equal(siglusFlickScene(one(5, 'r5'), at(-tq)), undefined, 'r5 lower edge inside');
  assert.equal(siglusFlickScene(one(5, 'r5'), at(-tq - 1e-6)), 'FLICK_SCENE.000.SCENE');
  // In-range regions are [start, end).
  assert.equal(siglusFlickScene(one(2, 'r2'), at(-h)), 'FLICK_SCENE.000.SCENE');
  assert.equal(siglusFlickScene(one(2, 'r2'), at(h - 1e-6)), 'FLICK_SCENE.000.SCENE');
  assert.equal(siglusFlickScene(one(2, 'r2'), at(h)), undefined);
  assert.equal(siglusFlickScene(one(3, 'r3'), at(0)), 'FLICK_SCENE.000.SCENE');
  assert.equal(siglusFlickScene(one(3, 'r3'), at(-1e-6)), undefined);
  assert.equal(siglusFlickScene(one(4, 'r4'), at(-1e-6)), 'FLICK_SCENE.000.SCENE');
  assert.equal(siglusFlickScene(one(6, 'r6'), at(q)), 'FLICK_SCENE.000.SCENE');
  assert.equal(siglusFlickScene(one(6, 'r6'), at(tq)), undefined);
  assert.equal(siglusFlickScene(one(7, 'r7'), at(-q)), 'FLICK_SCENE.000.SCENE');
  assert.equal(siglusFlickScene(one(7, 'r7'), at(q)), undefined);
  assert.equal(siglusFlickScene(one(8, 'r8'), at(-q - 1e-6)), 'FLICK_SCENE.000.SCENE');
  assert.equal(siglusFlickScene(one(8, 'r8'), at(-tq)), 'FLICK_SCENE.000.SCENE');
  // Last matching entry wins across overlapping angle entries.
  const overlap = new Map([
    ['FLICK_SCENE.CNT', '2'],
    ['FLICK_SCENE.000.ANGLE', '7'],
    ['FLICK_SCENE.000.SCENE', '"first"'],
    ['FLICK_SCENE.001.ANGLE', '7'],
    ['FLICK_SCENE.001.SCENE', '"second"'],
  ]);
  assert.equal(siglusFlickScene(overlap, at(0)), 'FLICK_SCENE.001.SCENE');
  // CNT > 256 retains the loader preset 0; missing/overflow ANGLE skips.
  assert.equal(
    siglusFlickScene(
      new Map([
        ['FLICK_SCENE.CNT', '257'],
        ['FLICK_SCENE.000.ANGLE', '7'],
        ['FLICK_SCENE.000.SCENE', '"x"'],
      ]),
      at(0),
    ),
    undefined,
  );
  // 180 mm/s gate is inclusive and NaN velocity skips.
  assert.equal(siglusFlickScene(overlap, at(0, 180)), 'FLICK_SCENE.001.SCENE');
  assert.equal(siglusFlickScene(overlap, at(0, 179.999)), undefined);
  assert.equal(siglusFlickScene(overlap, at(0, Number.NaN)), undefined);
});

test('flick: measurement uses per-axis DPI and the sampler keeps the last completed pair', () => {
  const measured = measureSiglusFlick(280, 0, 10, 96, 96);
  assert.equal(measured.pixelsPerSecond, 28000);
  assert.ok(Math.abs(measured.angle - Math.PI / 2) < 1e-12);
  const yOnly = measureSiglusFlick(0, 280, 10, 72, 144);
  assert.ok(
    Math.abs(yOnly.millimetresPerSecond - ((280 / 144) * Math.fround(0.0254) * 1000 * 1000) / 10) <
      1e-9,
  );
  // 9 ms does not rotate; exact 10 ms does; release never reads new coordinates.
  const sampler = new SiglusFlickSampler();
  sampler.sample(0, 0, 1000);
  sampler.sample(100, 0, 1009);
  assert.equal(sampler.release(), undefined);
  sampler.sample(100, 0, 1010);
  assert.equal(sampler.release().pixelsPerSecond, 10000);
  sampler.sample(500, 0, 1030);
  assert.equal(sampler.release().pixelsPerSecond, 20000, 'last completed pair is 100..500 / 20ms');
  // Wrapped uint32 ticks compare as signed deltas; previous tick 0 exits.
  const wrapped = new SiglusFlickSampler();
  wrapped.sample(0, 0, 0xfffffff6);
  wrapped.sample(20, 0, 0);
  assert.equal(wrapped.release().pixelsPerSecond, 2000);
  const zero = new SiglusFlickSampler();
  zero.sample(0, 0, 0);
  zero.sample(20, 0, 20);
  assert.equal(zero.release(), undefined, 'previous tick zero exits at 0x6c07a5');
  // Zero elapsed keeps native divide (Infinity) and fires the threshold gate.
  assert.equal(measureSiglusFlick(50, 0, 0).millimetresPerSecond, Infinity);
});

test('flick install suppresses pending system-scene dispatch for modal/history/consumed gestures', async (t) => {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function runWith(overrides, {consumed = false, target = null} = {}) {
    const calls = [];
    const handlers = new Map();
    const stage = {
      style: {},
      ownerDocument: {
        defaultView: {devicePixelRatio: 1},
        getSelection: () => ({isCollapsed: true}),
      },
      addEventListener(type, fn) {
        if (!handlers.has(type)) handlers.set(type, []);
        handlers.get(type).push(fn);
      },
      dispatch(type, event) {
        for (const fn of handlers.get(type) ?? []) fn(event);
      },
    };
    const state = {
      controller: new AbortController(),
      game: {
        config: new Map([
          ['FLICK_SCENE.CNT', '1'],
          ['FLICK_SCENE.000.ANGLE', '6'],
          ['FLICK_SCENE.000.SCENE', '"__sys_flick"'],
        ]),
      },
      display: {
        stage,
        onMouseReset: undefined,
        recordReleaseGesture: (button) => calls.push(['record', button]),
        pointerConsumed: () => consumed,
        consumePointer: (id) => calls.push(['consume', id]),
      },
      waitingForPage: true,
      wait: (code) => calls.push(['wait', code]),
      systemMenuEnabled: true,
      systemCallActive: false,
      userMessageHidden: false,
      historyOpen: false,
      pendingSystemShortcut: undefined,
      ...overrides,
    };
    let now = 1000;
    t.mock.method(performance, 'now', () => now);
    siglusInstallFlickInput(state);
    const event = (extra) => ({
      isPrimary: true,
      button: 0,
      pointerId: 7,
      clientX: 0,
      clientY: 0,
      target: target ?? {closest: () => null},
      ...extra,
    });
    stage.dispatch('pointerdown', event());
    now = 1030;
    stage.dispatch('pointermove', event({clientX: 280}));
    await sleep(25);
    stage.dispatch('pointerup', event({clientX: 280}));
    state.controller.abort();
    return {state, calls};
  }
  for (const [label, overrides, options] of [
    ['history overlay', {historyOpen: true}, {}],
    ['system call active', {systemCallActive: true}, {}],
    ['hidden user message', {userMessageHidden: true}, {}],
    ['consumed pointer', {}, {consumed: true}],
    ['form control target', {}, {target: {closest: () => ({})}}],
  ]) {
    const {state, calls} = await runWith(overrides, options);
    assert.equal(state.pendingSystemShortcut, undefined, label);
    assert.deepEqual(calls, [['record', 0]], label);
  }
  const allowed = await runWith({});
  assert.equal(allowed.state.pendingSystemShortcut, 'FLICK_SCENE.000.SCENE');
  assert.deepEqual(allowed.calls, [
    ['record', 0],
    ['consume', 7],
    ['wait', 7],
  ]);
});

test('input-state: mouse release phase 1->2 does not require down flag; flick payload tracks 180 gate', () => {
  const keys = [createSiglusMouseKeyState()];
  keys[0].downUpPhase = 1;
  keys[0].down = false;
  keys[0].pending.push(false);
  sampleSiglusMouseKeys(keys, 100);
  assert.equal(readSiglusMouseButtonState(keys[0], 5), 1, '0x6c0770 sets phase 2 regardless +0x00');
  assert.equal(readSiglusMouseButtonState(keys[0], 4), 1, 'on_up still set');
  assert.equal(keys[0].down, false);
  // Measurement payloads (object entries) are treated as releases.
  keys[0].pending.push(true);
  sampleSiglusMouseKeys(keys, 120);
  keys[0].pending.push({angle: 1, millimetresPerSecond: 180, pixelsPerSecond: 10});
  sampleSiglusMouseKeys(keys, 140);
  assert.equal(readSiglusMouseButtonState(keys[0], 10), 1, '>=180 flickActive op10');
  assert.equal(readSiglusMouseButtonState(keys[0], 15), 180, 'op15 exposes millimetresPerSecond');
  assert.equal(readSiglusMouseButtonState(keys[0], 14), 10, 'op14 exposes pixelsPerSecond');
  keys[0].pending.push(true);
  sampleSiglusMouseKeys(keys, 160);
  keys[0].pending.push({angle: 1, millimetresPerSecond: 179.999, pixelsPerSecond: 10});
  sampleSiglusMouseKeys(keys, 180);
  assert.equal(readSiglusMouseButtonState(keys[0], 10), 0, '<180 flickActive false');
  // mouse.clear(false) drops phase 1 while preserving physical down; reset does more.
  keys[0].down = true;
  keys[0].downUpPhase = 1;
  clearSiglusMouseKeys(keys, false);
  assert.equal(keys[0].downUpPhase, 0);
  assert.equal(keys[0].down, true);
  keys[0].flickActive = true;
  clearSiglusMouseKeys(keys, true);
  assert.equal(keys[0].flickActive, false);
  assert.equal(keys[0].down, false);
});

// --- BUTTON.ACTION --------------------------------------------------------

test('button action: partial templates parse non-NORMAL lines and keep negative cut offsets', () => {
  const cfg = new Map([
    ['BUTTON.ACTION.000.HIT', '3, 1, -2, 300, 64, -7'],
    ['BUTTON.ACTION.000.DISABLE', '-1, 2, 3, 128, 8, 9'],
  ]);
  const states = parseButtonActionStates(cfg, 0);
  assert.equal(states.normal.cutOffset, 0, 'absent NORMAL keeps legacy default row');
  assert.deepEqual(states.hit, {
    cutOffset: 3,
    dx: 1,
    dy: -2,
    alpha: 255,
    bright: 64,
    dark: 0,
  });
  assert.deepEqual(states.disable, {
    cutOffset: -1,
    dx: 2,
    dy: 3,
    alpha: 128,
    bright: 8,
    dark: 9,
  });
  assert.deepEqual(states.select, states.normal, 'absent SELECT falls back to normal row');
  // No template keys at all keeps the legacy sequential cuts.
  const empty = parseButtonActionStates(new Map(), 0);
  assert.deepEqual(
    [empty.normal.cutOffset, empty.hit.cutOffset, empty.push.cutOffset, empty.disable.cutOffset],
    [0, 1, 2, 3],
  );
});

test('button action: WAKU frame action hides -1 cut and applies offset/alpha/brightness/dark fade', async (t) => {
  installFakeDocument(t);
  const config = new Map([
    ['WAKU.000.BTN.000.TYPE', '"save"'],
    ['WAKU.000.BTN.000.FILE', '"frame00"'],
    ['WAKU.000.BTN.000.POS', '2, 50, 60'],
    ['WAKU.000.BTN.000.CUT_NO', '0'],
    ['WAKU.000.BTN.000.ACTION', '1'],
    ['BUTTON.ACTION.001.NORMAL', '0, 0, 0, 255, 0, 0'],
    ['BUTTON.ACTION.001.HIT', '1, 4, -3, 200, 32, 0'],
    ['BUTTON.ACTION.001.PUSH', '-1, 0, 0, 255, 0, 0'],
    ['BUTTON.ACTION.001.DISABLE', '2, 0, 0, 128, 0, 64'],
  ]);
  const nodes = new Map();
  const state = {
    config,
    files: new Map([['g00/frame00.g00', {size: 1}]]),
    signal: new AbortController().signal,
    frameActionsByWaku: new Map(),
    messageButtonStates: new Map(),
    windowIndex: 0,
    activateFrameAction() {},
    onButtonSound() {},
    enterButtonHover() {},
    leaveButtonHover() {},
    resource: async () => ({count: 3}),
    graphic: async (name, cut) => ({
      width: 10 + cut,
      height: 20,
      x: 100 + cut,
      y: 2,
      centerX: 0,
      centerY: 0,
      image: {tag: `${name}#${cut}`},
      name,
      cut,
    }),
    node: () => {
      const canvas = new FakeEl('canvas');
      nodes.set(canvas, true);
      return canvas;
    },
    stage: new FakeEl('div'),
  };
  await siglusPrepareFrameActions(state, 0);
  const [entry] = state.frameActionsByWaku.get(0);
  const enter = entry.button.listeners.get('pointerenter')[0];
  const down = entry.button.listeners.get('pointerdown')[0];
  const leave = entry.button.listeners.get('pointerleave')[0];
  enter();
  assert.equal(entry.canvas.hidden, false);
  assert.equal(entry.canvas.style.translate, '4px -3px');
  assert.equal(entry.canvas.style.opacity, String(200 / 255));
  assert.equal(entry.canvas.style.filter, 'brightness(1.125)');
  down({button: 0});
  assert.equal(entry.canvas.hidden, true, 'negative PUSH cut hides canvas');
  assert.equal(entry.canvas.style.opacity, '0');
  leave();
  assert.equal(entry.canvas.hidden, false, 'returning to normal shows frame 0 again');
  assert.equal(entry.canvas.style.filter, '');
});

test('button action: selection buttons hide -1 background and paint hit alpha/offset/filter', async (t) => {
  installFakeDocument(t);
  const stage = new FakeEl('div');
  const state = {
    config: new Map([
      ['SELBTN.000.BASE_FILE', '"btn"'],
      ['SELBTN.000.BTN_ACTION', '7'],
      ['BUTTON.ACTION.007.NORMAL', '0, 0, 0, 255, 0, 0'],
      ['BUTTON.ACTION.007.HIT', '1, 5, -2, 128, 32, 16'],
      ['BUTTON.ACTION.007.PUSH', '-1, 0, 0, 255, 0, 0'],
    ]),
    files: new Map([['g00/btn.g00', {size: 1}]]),
    width: 800,
    height: 600,
    signal: new AbortController().signal,
    stage,
    message: {style: {fontFamily: 'sans-serif'}},
    messageColors: {shadow: 'black', fuchi: 'black'},
    tableColor: () => undefined,
    objectGraphic: async (name, pattern) => ({
      width: 100,
      height: 40,
      x: 0,
      y: 0,
      centerX: 0,
      centerY: 0,
      image: {tag: `${name}#${pattern}`},
      name,
      pattern,
    }),
    node: () => new FakeEl('canvas'),
  };
  await siglusShowSelectionButtons(
    state,
    {templateNo: 0, items: [{index: 0, text: 'A', dispFlag: 1, colorMode: -1}]},
    () => {},
    undefined,
    false,
  );
  const button = state.selectionLayer.querySelectorAll('button')[0];
  const bg = button.children[0];
  assert.equal(bg.hidden, false);
  assert.ok(bg._drawn?.includes('btn#0'));
  button.listeners.get('pointerenter')[0]();
  assert.equal(bg.hidden, false);
  assert.equal(bg.style.translate, '5px -2px');
  assert.equal(bg.style.opacity, String(128 / 255));
  assert.equal(bg.style.filter, 'brightness(1.063)');
  button.listeners.get('pointerdown')[0]({button: 0});
  assert.equal(bg.hidden, true, 'negative PUSH cut hides sprite');
  assert.equal(bg.style.opacity, '0');
});

test('button action: history buttons and slider apply opacity/brightness/dark and negative hide', async (t) => {
  installFakeDocument(t);
  const appended = [];
  const nodes = new Map();
  const state = {
    config: new Map([
      ['MSGBK.BACK_FILE', '"bg"'],
      ['MSGBK.WINDOW_POS', '0, 0'],
      ['MSGBK.WINDOW_SIZE', '800, 600'],
      ['MSGBK.DISP_MARGIN', '20, 20, 20, 20'],
      ['MSGBK_ITEM.SLIDER.FILE', '"slider"'],
      ['MSGBK_ITEM.SLIDER.POS', '760, 80, 500'],
      ['MSGBK_ITEM.SLIDER.ACTION', '2'],
      ['MSGBK_ITEM.CLOSE_BTN.FILE', '"closebtn"'],
      ['MSGBK_ITEM.CLOSE_BTN.POS', '10, 10'],
      ['MSGBK_ITEM.CLOSE_BTN.ACTION', '2'],
      ['BUTTON.ACTION.002.NORMAL', '0, 0, 0, 255, 0, 0'],
      ['BUTTON.ACTION.002.HIT', '1, 3, -2, 128, 32, 16'],
      ['BUTTON.ACTION.002.PUSH', '-1, 0, 0, 255, 0, 0'],
    ]),
    files: new Map([
      ['g00/bg.g00', {size: 1}],
      ['g00/slider.g00', {size: 1}],
      ['g00/closebtn.g00', {size: 1}],
    ]),
    width: 800,
    height: 600,
    signal: new AbortController().signal,
    stage: {ownerDocument: {getSelection: () => ({isCollapsed: true})}},
    systemLayer: {append: (el) => appended.push(el)},
    message: {style: {fontFamily: 'sans-serif'}},
    setSystemInput() {},
    preserveStageFocus: (fn) => fn(),
    tableColor: () => undefined,
    node: () => {
      const canvas = new FakeEl('canvas');
      nodes.set(canvas, true);
      return canvas;
    },
    graphic: async (name, pattern = 0) => ({
      width: name === 'slider' ? 16 : name === 'bg' ? 800 : 120,
      height: name === 'slider' ? 30 : name === 'bg' ? 600 : 90,
      x: 0,
      y: 0,
      centerX: 0,
      centerY: 0,
      image: {tag: `${name}#${pattern}`},
      name,
      pattern,
    }),
    resource: async () => ({count: 3}),
  };
  const promise = siglusShowHistory(
    state,
    [{name: 'N', text: [{text: 'hi'}], voices: []}],
    () => {},
    () => true,
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  const overlay = appended[0];
  assert.ok(overlay, 'history overlay mounted');
  const buttons = [];
  const collect = (node) => {
    for (const child of node.children ?? []) {
      if (child.tagName === 'BUTTON') buttons.push(child);
      collect(child);
    }
  };
  collect(overlay);
  assert.equal(buttons.length, 1, 'CLOSE_BTN button built');
  const closeCanvas = buttons[0].children[0];
  buttons[0].listeners.get('pointerenter')[0]();
  assert.equal(closeCanvas.style.opacity, String(128 / 255));
  assert.equal(closeCanvas.style.translate, '3px -2px');
  assert.equal(closeCanvas.style.filter, 'brightness(1.063)');
  buttons[0].listeners.get('pointerdown')[0]({button: 0});
  assert.equal(closeCanvas.hidden, true, 'negative PUSH cut hides history button');
  assert.equal(closeCanvas.style.opacity, '0');
  // Slider track painted with the same action template.
  const track = appended[0].children
    .flatMap((c) => c.children ?? [])
    .find((child) => String(child.style.cssText).includes('touch-action:none'));
  const track2 =
    track ??
    (() => {
      const walk = (el) => {
        if (el?.style && String(el.style.cssText).includes('touch-action:none')) return el;
        for (const child of el.children ?? []) {
          const found = walk(child);
          if (found) return found;
        }
        return undefined;
      };
      return walk(overlay);
    })();
  assert.ok(track2, 'history slider track mounted');
  const sliderIcon = track2.children[0];
  assert.ok(sliderIcon, 'slider thumb icon mounted');
  track2.listeners.get('pointerenter')[0]();
  assert.equal(sliderIcon.style.translate, '3px -2px');
  assert.equal(sliderIcon.style.opacity, String(128 / 255));
  assert.equal(sliderIcon.style.filter, 'brightness(1.063)');
  track2.onpointerdown({button: 0, stopPropagation() {}, pointerId: 1});
  assert.equal(sliderIcon.hidden, true, 'negative PUSH cut hides slider thumb');
  assert.equal(sliderIcon.style.opacity, '0');
  overlay.onkeydown?.({key: 'Escape', stopPropagation() {}});
  await promise;
});

test('button action: stage WebGL and DOM buttons hide negative action cuts', async (t) => {
  const config = new Map([
    ['BUTTON.ACTION.001.NORMAL', '0, 0, 0, 255, 0, 0'],
    ['BUTTON.ACTION.001.HIT', '-1, 0, 0, 255, 0, 0'],
    ['BUTTON.ACTION.001.PUSH', '2, 2, 3, 128, 32, 16'],
  ]);
  const frame = {width: 80, height: 40, x: 0, y: 0, centerX: 0, centerY: 0, image: {tag: 'f0'}};
  const button = {
    id: 5,
    group: 1,
    actionNo: 1,
    frames: [frame],
    name: 'btn',
    pattern: 0,
    x: 10,
    y: 20,
    visible: true,
    transparency: 255,
    button: {id: 5, group: 1, actionNo: 1},
  };
  const baseState = {
    config,
    objectButtonGroups: new Set([1]),
    webglPresenter: {},
  };
  const hoverState = {...baseState, hovered: {id: 5, group: 1}};
  const visual = siglusResolveButtonVisualState(hoverState, button);
  assert.equal(visual.cut, -1, 'HIT cut offset -1 stays signed');
  const hidden = siglusApplyButtonVisualStateToObject(hoverState, button);
  assert.equal(hidden.pattern, -1, 'negative cut maps to hidden pattern');
  const pushState = {...baseState, pressed: {id: 5, group: 1}};
  const pushed = siglusApplyButtonVisualStateToObject(pushState, {
    ...button,
    frames: [frame, frame, frame],
  });
  assert.equal(pushed.pattern, 2);
  assert.equal(pushed.x, 12);
  assert.equal(pushed.y, 23);
  assert.equal(pushed.transparency, 128);
  // DOM compositor button clone paints the negative HIT state as hidden.
  installFakeDocument(t);
  let requested = 0;
  const state = {
    config,
    width: 800,
    height: 600,
    stage: new FakeEl('div'),
    objectButtonViews: new WeakMap(),
    objectButtonGroups: new Set([1]),
    hovered: {id: 5, group: 1},
    objectGraphic: async () => {
      requested++;
      return frame;
    },
    node: () => new FakeEl('canvas'),
  };
  const page = await siglusDrawObjects(state, [button], () => {});
  const content = page.children[0];
  const view = state.objectButtonViews.get(content);
  assert.ok(view?.paint, 'button view registered');
  view.paint('hit');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(content.hidden, true, 'DOM stage button hidden for negative action cut');
  assert.equal(requested, 0, 'negative cut never requests a graphic');
  view.paint('rest');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(content.hidden, false, 'returning to normal restores visibility');
});

// --- WORLD / TONECURVE / G00BUF / DATABASE -------------------------------

test('world: fresh/reset defaults, WORLD.CNT capacity hint, sub 27 copy and flag bounds', async () => {
  const world = freshSiglusWorld();
  assert.deepEqual(world.values, [0, 0, -1000, 0, 0, 0, 0, 1, 0]);
  assert.equal(world.extra234, 450);
  assert.equal(world.extra114, -1000);
  assert.equal(world.extra11c, -1000);
  world.id0 = 3;
  world.view240 = 11;
  world.flags[2] = true;
  world.intEvents.set('w:0', {
    mode: 0,
    from: 0,
    target: 1,
    duration: 1,
    started: 0,
    endAt: 1,
    easing: 0,
  });
  resetSiglusWorld(world);
  assert.equal(world.id0, 3, 'reset retains id');
  assert.equal(world.view240, 11, 'reset retains view');
  assert.deepEqual(world.flags, [false, false, false, false]);
  assert.equal(world.intEvents.size, 0);
  assert.deepEqual(world.values, [0, 0, -1000, 0, 0, 0, 0, 1, 0]);
  // World command over a WORLD.CNT=4 config still allows dynamic allocation.
  const state = {
    game: {config: new Map([['WORLD.CNT', '4']])},
    worldsByPage: new Map(),
  };
  const cmd = (tail, ...args) => siglusWorldCommand(state, 38, 8, [38, 8, ...tail], args);
  assert.equal(await cmd([1]), 0);
  assert.equal(await cmd([1]), 1);
  const w0 = state.worldsByPage.get(38)[0];
  assert.equal(await cmd([-1, 0, 0], 12), 0);
  assert.equal(await cmd([-1, 0, 1], 34), 0);
  assert.equal(await cmd([-1, 0, 2], -56), 0);
  assert.equal(await cmd([-1, 0, 3], 78), 0);
  assert.equal(await cmd([-1, 0, 4], 90), 0);
  assert.equal(await cmd([-1, 0, 5], 10), 0);
  assert.equal(await cmd([-1, 0, 27], 100, 200, 1, 2, 3), 0);
  assert.equal(w0.extraBc, 12, 'sub 27 snapshots old values[0] into +0xbc');
  assert.equal(w0.extra114, -56, 'sub 27 snapshots old values[2] into +0x114');
  assert.equal(w0.values[0], 100);
  assert.equal(w0.values[2], 200);
  assert.equal(w0.extraC4, 100, 'sub 27 stores new values[0] into +0xc4');
  assert.equal(w0.extra11c, 200, 'sub 27 stores new values[2] into +0x11c');
  assert.equal(w0.view240, 1);
  assert.equal(w0.view244, 2);
  assert.equal(w0.view24c, 3);
  assert.equal(await cmd([-1, 0, 17], 999), 0);
  assert.equal(await cmd([-1, 0, 17]), 255);
  assert.equal(await cmd([-1, 0, 17], -9), 0);
  assert.equal(await cmd([-1, 0, 17]), 0);
  for (const sub of [28, 29, 30, 31]) assert.equal(await cmd([-1, 0, sub], 1), 0);
  for (const sub of [28, 29, 30, 31]) assert.equal(await cmd([-1, 0, sub]), 1);
  assert.equal(await cmd([-1, 9, 14]), 0, 'freed/OOB world reads 0');
  assert.equal(await cmd([2]), 0);
});

test('tonecurve: SPRB/Sunnyside tcdata.tcr exposes 7 curves and malformed records stay bounded', (t) => {
  // Synthetic malformed cases always run.
  const make = (count, offset, mode = 0, mode1Tail = 0) => {
    const recordAt = 8 + 256 * 4;
    const size = 0x40 + 3 * 256 + (mode === 1 ? 4 : 0);
    const bytes = new Uint8Array(recordAt + size);
    const view = new DataView(bytes.buffer);
    view.setInt32(4, count, true);
    view.setUint32(8 + 3 * 4, offset, true);
    if (offset >= 8 && offset < bytes.length) {
      view.setUint32(offset, mode, true);
      if (mode === 1) view.setInt32(offset + size - 4, mode1Tail, true);
    }
    return bytes;
  };
  assert.equal(readSiglusToneCurves(new Uint8Array(7)).size, 0);
  assert.equal(readSiglusToneCurves(make(257, 12)).size, 0, 'count > 256 rejects file');
  const negative = make(-1, 8 + 256 * 4);
  assert.deepEqual(
    [...readSiglusToneCurves(negative).keys()],
    [3],
    'negative count still scans slots',
  );
  assert.equal(readSiglusToneCurves(make(1, 0xffffffff)).size, 0, 'offset beyond buffer skipped');
  assert.equal(readSiglusToneCurves(make(1, 8 + 256 * 4, 9)).size, 0, 'unknown mode skipped');
  const mode1 = make(1, 8 + 256 * 4, 1, 50);
  assert.equal(readSiglusToneCurves(mode1).get(3).monochrome, 0, 'positive adjustment clamps to 0');
  assert.equal(
    readSiglusToneCurves(mode1.subarray(0, mode1.length - 1)).size,
    0,
    'truncated mode1 skipped',
  );
  if (hasSprb && !MUTATION_RUN) {
    const bytes = new Uint8Array(fs.readFileSync(path.join(SPRB_DIR, 'dat/tcdata.tcr')));
    const curves = readSiglusToneCurves(bytes);
    assert.deepEqual([...curves.keys()], [0, 1, 2, 3, 4, 5, 7]);
    for (const curve of curves.values()) {
      assert.equal(curve.channels.length, 3);
      assert.ok(curve.channels.every((c) => c.length === 256));
      assert.ok(curve.monochrome >= 0 && curve.monochrome <= 1);
    }
  } else {
    t.diagnostic('SPRB tcdata.tcr absent or mutation run; synthetic tonecurve checks only');
  }
});

test('g00buf: CNT prefix/range, slot bounds, clear and resource retention survive missing slots', async () => {
  const count = (raw) => siglusG00bufCount({game: {config: new Map([['G00BUF.CNT', raw]])}});
  assert.equal(count('32'), 32);
  assert.equal(count(' 0x'), 0);
  assert.equal(count('257'), 16);
  assert.equal(count('-1'), 16);
  assert.equal(count('\u00a032'), 16, 'ASCII %d leaf rejects NBSP');
  const calls = [];
  const state = {
    game: {config: new Map([['G00BUF.CNT', '2']])},
    display: {
      setG00Buffer: async (slot, name) => calls.push(['set', slot, name]),
      clearG00Buffers: () => calls.push(['clear']),
    },
  };
  const command = (p, args = []) => ({path: p, args, named: [], scene: 't', line: 1});
  assert.equal(await siglusG00bufCommand(state, 0, [124, 0], command([124, 0])), 0);
  assert.equal(await siglusG00bufCommand(state, 2, [124, 2], command([124, 2])), 2);
  assert.equal(
    await siglusG00bufCommand(state, -1, [124, -1, 1, 0], command([124, -1, 1, 0], ['a'])),
    0,
  );
  assert.equal(
    await siglusG00bufCommand(state, -1, [124, -1, 2, 0], command([124, -1, 2, 0], ['a'])),
    0,
  );
  assert.equal(
    await siglusG00bufCommand(state, -1, [124, -1, -1, 0], command([124, -1, -1, 0], ['a'])),
    0,
  );
  assert.equal(await siglusG00bufCommand(state, -1, [124, -1, 0, 1], command([124, -1, 0, 1])), 0);
  assert.deepEqual(calls, [['clear'], ['set', 1, 'a'], ['set', 0, undefined]]);
  let reads = 0;
  const image = {count: 4};
  const source = {size: 1, read: async () => Uint8Array.of(1)};
  const graphics = {
    signal: new AbortController().signal,
    files: new Map([['g00/foo.g00', source]]),
    config: new Map(),
    readG00: async () => {
      reads++;
      return image;
    },
  };
  await setG00Buffer(graphics, 0, 'FOO');
  assert.equal(graphics.g00Buffers.get(0).path, 'g00/foo.g00');
  await setG00Buffer(graphics, 0, 'foo');
  assert.equal(reads, 1, 'retained slot resource reused');
  graphics.media.clear();
  assert.equal(
    await siglusResource(graphics, 'foo'),
    image,
    'slot cache bypasses evicted media LRU',
  );
  clearG00Buffers(graphics);
  assert.equal(graphics.g00Buffers.size, 0);
  await setG00Buffer(graphics, 2, 'missing');
  assert.equal(graphics.g00Buffers.has(2), false, 'missing asset swallows and drops slot');
  const boom = new Error('decode');
  const failing = {
    signal: new AbortController().signal,
    files: new Map([['g00/bad.g00', source]]),
    config: new Map(),
    readG00: async () => {
      throw boom;
    },
  };
  await assert.rejects(setG00Buffer(failing, 1, 'bad'), /decode/);
  assert.equal(failing.g00Buffers.has(1), false);
});

function syntheticDbsBytes() {
  const mask = dbsMask;
  const strings = [Buffer.from('Alpha\0', 'utf16le'), Buffer.from('Beta\0', 'utf16le')];
  const rowIds = [5, 5, 9];
  const rowIdsOff = 28;
  const colHdrOff = rowIdsOff + rowIds.length * 4;
  const dataOff = colHdrOff + 3 * 8;
  const strOff = dataOff + rowIds.length * 3 * 4;
  const allStrings = Buffer.concat(strings);
  const bodyLen = Math.ceil((strOff + allStrings.length) / 4) * 4;
  const body = new Uint8Array(bodyLen);
  const bv = new DataView(body.buffer);
  bv.setUint32(4, rowIds.length, true);
  bv.setUint32(8, 3, true);
  bv.setUint32(12, rowIdsOff, true);
  bv.setUint32(16, colHdrOff, true);
  bv.setUint32(20, dataOff, true);
  bv.setUint32(24, strOff, true);
  rowIds.forEach((id, i) => bv.setInt32(rowIdsOff + i * 4, id, true));
  const columns = [
    [1, 0x56],
    [2, 0x53],
    [3, 0x10053],
  ];
  columns.forEach(([id, typeCode], c) => {
    bv.setInt32(colHdrOff + c * 8, id, true);
    bv.setUint32(colHdrOff + c * 8 + 4, typeCode, true);
  });
  const rows = [
    [10, 0, 0],
    [11, 0, 0],
    [12, strings[0].length, strings[0].length],
  ];
  rows.forEach((values, r) => {
    values.forEach((value, c) => {
      const off = dataOff + (r * 3 + c) * 4;
      if (c === 1) bv.setUint32(off, value, true);
      else if (c === 2) bv.setUint32(off, value, true);
      else bv.setInt32(off, value, true);
    });
  });
  body.set(allStrings, strOff);
  for (let i = 0; i < bodyLen / 4; i++) {
    const r = Math.floor(i / 16);
    const c = i % 16;
    const key = mask[(r % 5) * 5 + (c % 5)] >= 0x80 ? 0x7190c70e : 0x499bf135;
    bv.setUint32(i * 4, (bv.getUint32(i * 4, true) ^ key) >>> 0, true);
  }
  const lzBody = [];
  for (let p = 0; p < body.length; p += 8) {
    lzBody.push(0xff);
    for (let j = 0; j < 8 && p + j < body.length; j++) lzBody.push(body[p + j]);
  }
  const outer = new Uint8Array(8 + lzBody.length);
  const ov = new DataView(outer.buffer);
  ov.setUint32(0, outer.length, true);
  ov.setUint32(4, body.length, true);
  outer.set(lzBody, 8);
  for (let i = 0; i + 4 <= outer.length; i += 4)
    ov.setUint32(i, (ov.getUint32(i, true) ^ 0x89f4622d) >>> 0, true);
  const fileBuf = new Uint8Array(4 + outer.length);
  new DataView(fileBuf.buffer).setUint32(0, 1, true);
  fileBuf.set(outer, 4);
  return fileBuf;
}

test('database: 11 SPRB .dbs slots and synthetic five-query edge semantics', async (t) => {
  const dbs = new SiglusDbs(new Uint8Array(syntheticDbsBytes()));
  assert.equal(dbs.rowCount, 3);
  assert.equal(dbs.columnCount, 3);
  assert.equal(dbs.getNum(5, 1), 10, 'duplicate row id first match');
  assert.equal(dbs.getNum(9, 1), 12);
  assert.equal(dbs.getStr(5, 2), 'Alpha');
  assert.equal(dbs.getStr(9, 2), 'Beta');
  assert.equal(dbs.getStr(5, 1), '', 'V column not string');
  assert.equal(dbs.getNum(5, 2), 0, 'S column not numeric');
  assert.equal(dbs.findNum(2, 0), -1, 'find_num rejects S columns');
  assert.equal(dbs.findNum(1, 10), 5);
  assert.equal(dbs.findNum(1, 11), 5);
  assert.equal(dbs.findNum(1, 12), 9);
  assert.equal(dbs.findNum(1, 13), -1);
  assert.equal(dbs.findStr(2, 'alpha'), 5, 'ASCII fold lower');
  assert.equal(dbs.findStr(2, 'ALPHA'), 5);
  assert.equal(dbs.findStr(2, 'alpha', true), -1, 'find_str_real exact');
  assert.equal(dbs.findStr(2, 'Alpha', true), 5);
  assert.equal(dbs.findStr(2, 'beta'), 9);
  assert.equal(dbs.findStr(2, 'BETA', true), -1);
  assert.equal(dbs.hasRow(5), true);
  assert.equal(dbs.hasRow(4294967301), true, 'row id int32 wrap');
  assert.equal(dbs.hasRow(6), false);
  assert.equal(dbs.checkColumn(1), 1);
  assert.equal(dbs.checkColumn(2), 2);
  assert.equal(dbs.checkColumn(3), 0, 'full type dword guard rejects 0x00010053');
  assert.equal(dbs.checkColumn(99), 0);
  assert.equal(dbs.getNum(5, 99), 0);
  assert.equal(dbs.findStr(99, 'x'), -1);
  // Configured-but-missing/corrupt DATABASE slot is an empty table (-1 finds).
  const state = {
    game: {
      saveKey: 'db-edge',
      config: new Map([
        ['DATABASE.000', '"missing"'],
        ['DATABASE.001', '"corrupt"'],
      ]),
      files: new Map([['dat/corrupt.dbs', {size: 4, read: async () => Uint8Array.of(1, 2, 3, 4)}]]),
    },
    databases: new Map(),
  };
  const missing = await loadSiglusDatabase(state, 0);
  assert.ok(missing, 'configured missing slot materializes empty table');
  assert.equal(missing.findNum(1, 1), -1);
  assert.equal(missing.findStr(2, 'x'), -1);
  assert.equal(missing.getNum(1, 1), 0);
  assert.equal(missing.getStr(1, 1), '');
  assert.equal(await loadSiglusDatabase(state, 0), missing, 'cached');
  const corrupt = await loadSiglusDatabase(state, 1);
  assert.ok(corrupt, 'corrupt slot does not reject');
  assert.equal(corrupt.findNum(1, 1), -1);
  assert.equal(
    await loadSiglusDatabase(state, 2),
    undefined,
    'unconfigured slot remains undefined',
  );
  if (hasSprb && !MUTATION_RUN) {
    // Parse every configured .dbs file referenced by SPRB Gameexe.dat.
    const files = fs
      .readdirSync(path.join(SPRB_DIR, 'dat'))
      .filter((name) => name.endsWith('.dbs') && !name.startsWith('._'))
      .sort();
    const parsed = new Map();
    for (const file of files) {
      const db = new SiglusDbs(new Uint8Array(fs.readFileSync(path.join(SPRB_DIR, 'dat', file))));
      parsed.set(file, db);
      assert.ok(db.rowCount >= 0 && db.columnCount >= 0);
      for (let c = 0; c < Math.min(db.columnCount, 3); c++) {
        const col = db.columns[c];
        const id = col.id;
        if (db.rowIds.length > 0) assert.equal(typeof db.getNum(db.rowIds[0], id), 'number');
        assert.equal(typeof db.getStr(db.rowIds[0] ?? 0, id), 'string');
        assert.ok([0, 1, 2].includes(db.checkColumn(id)));
      }
    }
    assert.equal(parsed.size, 11, 'SPRB ships 11 .dbs files');
  } else {
    t.diagnostic('SPRB mounted .dbs sweep skipped');
  }
});

// --- MWND / FONTS / GLOBAL HELPERS --------------------------------------

test('MWND: Sunnyside app_name_window overrides, centered nameplate width and layer origins', async (t) => {
  const wakuConfig = new Map([
    ['MWND.000.WAKU_NO', '0'],
    ['MWND.000.NAME_WAKU_NO', '1'],
    ['WAKU.000.WAKU_FILE', '"frame0"'],
    ['WAKU.001.FILTER_FILE', '"filter1"'],
    ['WAKU.001.WAKU_FILE', '"name1"'],
  ]);
  const calls = [];
  const state = {
    game: {config: wakuConfig},
    mwndWindowOverrides: new Map(),
    messageObjects: new Map(),
    messageFaces: new Map(),
    display: {
      messageWindow: 0,
      setMessageWakus: (idx, frame, name) => calls.push(['waku', idx, frame, name]),
      setMessageFrameFile: async (idx, file) => calls.push(['frameFile', idx, file]),
      setMessageFilterFile: async (idx, file) => calls.push(['filterFile', idx, file]),
    },
  };
  const cmd = (args, path = [38, 3, -1, 0, 0]) =>
    siglusStageMwndCommand(state, {path, args, named: [], scene: 't', line: 1}, path, args);
  assert.equal(await cmd([]), 0);
  assert.deepEqual(state.mwndWindowOverrides.get(0).waku, [0, 1]);
  assert.equal(await cmd([-2, -2]), 0);
  assert.deepEqual(state.mwndWindowOverrides.get(0).waku, [0, 1]);
  assert.equal(await cmd([-1, -1]), 0);
  assert.deepEqual(state.mwndWindowOverrides.get(0).waku, [-1, -1]);
  assert.equal(await cmd([3, 11]), 0);
  assert.deepEqual(state.mwndWindowOverrides.get(0).waku, [3, 11]);
  assert.equal(await cmd([3, 2, 99]), 0);
  assert.deepEqual(state.mwndWindowOverrides.get(0).waku, [0, 1], 'argc>2 uses defaults');
  // Member 5 (global.sel) dispatches selection and still honors readFlag.
  const listState = {
    game: {config: new Map(), saveKey: 'global-sel'},
    display: {
      showSelectionButtons: async (call, choose) => {
        calls.push(['choices', call.items.map((item) => item.text)]);
        choose(1);
      },
      finishSelectionButtons: async () => {},
    },
    playSystemSound: () => {},
    playSystemSoundOf: () => {},
    selectionInputReady: () => true,
    lastSelectionMessage: '',
  };
  const chosen = await siglusStageMwndCommand(
    listState,
    {
      path: [38, 3, -1, 0, 5],
      args: ['Yes', 'No'],
      named: [],
      scene: 'smp_capture',
      line: 76,
      readFlag: 12,
    },
    [38, 3, -1, 0, 5],
    ['Yes', 'No'],
  );
  assert.equal(chosen, 1);
  assert.equal(listState.readFlags.get('smp_capture').has(12), true);
  assert.deepEqual(calls.at(-1), ['choices', ['Yes', 'No']]);
  // Centered nameplate follows fixed frame width and cropped origin.
  const plate = {
    currentName: '話者',
    speakerMetrics: {size: 36},
    message: {style: {}},
    textMode: 'dom',
    speaker: {hidden: false, style: {}},
    nativeText: new FakeEl('canvas'),
    nameplate: {hidden: false, style: {}, replaceChildren() {}},
    nameplateFilter: new FakeEl('canvas'),
    nameplateFrame: new FakeEl('canvas'),
    wakuAssets: new Map(),
    mwndLayout: {
      nameAlign: 1,
      nameExtendType: 0,
      faceHideName: false,
      nameDispMode: 0,
      nameWakuNo: 1,
      nameWindowPos: [618, 39],
      nameWindowSize: [556, 54],
      nameMojiSize: 36,
      nameMessageMargin: [8, 8, 8, 8],
    },
  };
  for (const [id, width, x, left] of [
    [1, 276, 0, 480],
    [18, 580, 0, 328],
    [2, 276, 8, 348],
  ]) {
    const frame = {width, height: 54, x, y: 0, centerX: 0, centerY: 0, image: {tag: `plate${id}`}};
    plate.wakuAssets.set(id, {config: {extendType: 0}, filterFrame: frame, wakuFrame: frame});
    plate.mwndLayout.nameWakuNo = id;
    siglusDisplayUpdateSpeakerVisibility(plate);
    assert.equal(plate.nameplateFrame.style.left, `${left}px`);
    assert.equal(plate.nameplateFilter.style.left, `${left}px`);
  }
  // Filter/frame file override origin uses G00 sprite offset and hides on reset.
  installFakeDocument(t);
  const overrideState = {
    windowIndex: 0,
    frameIndex: 0,
    mwndLayout: {windowSize: [800, 300]},
    signal: new AbortController().signal,
    files: new Map([['g00/day.g00', {size: 1}]]),
    message: {prepend() {}},
    graphic: async () => ({
      width: 20,
      height: 10,
      x: 4,
      y: -3,
      centerX: 1,
      centerY: 2,
      image: {tag: 'day'},
    }),
    node: () => new FakeEl('canvas'),
    applyMessageFrame() {},
  };
  const overrides = new Map();
  await siglusDisplaySetMessageLayerOverride(
    overrideState,
    overrides,
    0,
    'day',
    '-2',
    'siglusWakuFilterOverride',
  );
  const entry = overrides.get(0);
  assert.ok(entry?.layer);
  assert.equal(entry.layer.style.left, '3px', 'left = frame.x - centerX');
  assert.equal(entry.layer.style.top, '-5px', 'top = frame.y - centerY');
  assert.equal(entry.layer.style.zIndex, '-2');
});

test('fonts: FONT_FILE index order, Japanese GDI family lookup and syscom 285 exact check', async (t) => {
  const previousFontFace = Object.getOwnPropertyDescriptor(globalThis, 'FontFace');
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'FontFace', {
    configurable: true,
    value: class {
      constructor(family) {
        this.family = family;
      }
      async load() {
        return this;
      }
    },
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {fonts: {add() {}}},
  });
  t.after(() => {
    if (previousFontFace) Object.defineProperty(globalThis, 'FontFace', previousFontFace);
    else delete globalThis.FontFace;
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else delete globalThis.document;
  });
  const makeFontBytes = (family) => {
    const head = new Uint8Array(54);
    const hhea = new Uint8Array(12);
    const hv = new DataView(head.buffer);
    hv.setUint32(0, 0x00010000);
    hv.setUint32(12, 0x5f0f3cf5);
    hv.setUint16(18, 1000);
    new DataView(hhea.buffer).setUint32(0, 0x00010000);
    const nameBytes = new Uint8Array(6 + 12 + family.length * 2);
    const nv = new DataView(nameBytes.buffer);
    nv.setUint16(2, 1);
    nv.setUint16(4, 18);
    nv.setUint16(6, 3);
    nv.setUint16(8, 1);
    nv.setUint16(10, 0x0411);
    nv.setUint16(12, 1);
    nv.setUint16(14, family.length * 2);
    nv.setUint16(16, 0);
    for (let i = 0; i < family.length; i++) {
      nameBytes[18 + i * 2] = family.charCodeAt(i) >> 8;
      nameBytes[18 + i * 2 + 1] = family.charCodeAt(i) & 0xff;
    }
    const tables = [
      ['head', head],
      ['hhea', hhea],
      ['name', nameBytes],
    ];
    let offset = 12 + tables.length * 16;
    const font = new Uint8Array(offset + tables.reduce((total, [, b]) => total + b.length, 0));
    const fv = new DataView(font.buffer);
    fv.setUint32(0, 0x00010000);
    fv.setUint16(4, tables.length);
    for (const [index, [tag, bytes]] of tables.entries()) {
      const record = 12 + index * 16;
      font.set(new TextEncoder().encode(tag), record);
      fv.setUint32(record + 8, offset);
      fv.setUint32(record + 12, bytes.length);
      font.set(bytes, offset);
      offset += bytes.length;
    }
    return font;
  };
  const bytes0 = makeFontBytes('モトヤLシータ゛3等幅');
  const bytes1 = makeFontBytes('モトヤLマルベリ3等幅');
  const source = (bytes) => ({
    size: bytes.length,
    async read(o, l) {
      return bytes.subarray(o, o + l);
    },
  });
  const state = {
    config: new Map([
      ['FONT_FILE.CNT', '2'],
      ['FONT_FILE.001.NAME', '"font01.ttf"'],
      ['FONT_FILE.000.NAME', '"font02.ttf"'],
    ]),
    files: new Map([
      ['dat/font01.ttf', source(bytes1)],
      ['dat/font02.ttf', source(bytes0)],
    ]),
    loadedFonts: [],
    fontNames: new Map(),
    fontChoices: [],
    nativeText: {getContext: () => ({font: '', measureText: () => ({width: 10})})},
  };
  await siglusPrepareFonts(state);
  assert.equal(state.loadedFonts[0].family, 'SiglusGame0', 'index order wins over Map order');
  assert.equal(state.loadedFonts[1].family, 'SiglusGame1');
  assert.equal(state.fontNames.get('モトヤlシータ゛3等幅'), 'SiglusGame0');
  assert.equal(state.fontNames.get('モトヤlマルベリ3等幅'), 'SiglusGame1');
  assert.equal(siglusDisplayFontFamily(state, 'モトヤLマルベリ3等幅'), 'SiglusGame1, sans-serif');
  const display = {fontChoices: state.fontChoices};
  const syscomState = {display};
  assert.equal(
    await siglusSyscomCommand(syscomState, 285, {
      path: [63, 285],
      args: ['モトヤLマルベリ3等幅'],
      named: [],
      scene: 't',
      line: 1,
    }),
    1,
    'exact Japanese family found by check_font_name',
  );
  assert.equal(
    await siglusSyscomCommand(syscomState, 285, {
      path: [63, 285],
      args: ['モトヤL'],
      named: [],
      scene: 't',
      line: 1,
    }),
    0,
  );
});

test('global.sel (19) routes through active MWND op5 when available; get_title and shell_open_web stay pinned', async () => {
  const selCalls = [];
  const plain = {
    usesLegacyIncludes: false,
    stagePath: (p) => p,
    saveTitle: undefined,
    display: {messageWindow: 0},
    runSelbtn: async (args, named, opts) => {
      selCalls.push([args, named, opts]);
      return 3;
    },
  };
  assert.equal(await siglusDispatchCommand(plain, {path: [19], args: ['Yes'], named: []}), 3);
  assert.equal(selCalls.length, 1);
  const mwndCalls = [];
  const routed = {
    ...plain,
    display: {messageWindow: 4},
    mwndCommand: async (command) => {
      mwndCalls.push(command);
      return 2;
    },
  };
  assert.equal(
    await siglusDispatchCommand(routed, {path: [19], args: ['A', 'B'], named: [], readFlag: 7}),
    2,
  );
  assert.equal(mwndCalls.length, 1);
  assert.deepEqual(mwndCalls[0].args, ['A', 'B']);
  assert.equal(mwndCalls[0].readFlag, 7);
  assert.equal(mwndCalls[0].path[0], 19, 'MWND handler receives original command path');
  // get_title (75) returns empty string until set.
  assert.equal(await siglusDispatchCommand(plain, {path: [75], args: [], named: []}), '');
  plain.saveTitle = 'Chapter 3';
  assert.equal(await siglusDispatchCommand(plain, {path: [75], args: [], named: []}), 'Chapter 3');
  // MWND op 5 honors an own-property runSelbtn stub (headless harnesses) without
  // recursing into a prototype runSelbtn wrapper on real SiglusPlayer instances.
  const ownCalls = [];
  const ownState = {
    display: {messageWindow: 0},
    runSelbtn: async (cmd, cancelable) => {
      ownCalls.push([cmd.args, cancelable]);
      return 1;
    },
  };
  assert.equal(
    await siglusStageMwndCommand(
      ownState,
      {path: [19], args: ['X', 'Y'], named: []},
      [38, 3, -1, 0, 5],
      ['X', 'Y'],
    ),
    1,
  );
  assert.deepEqual(ownCalls, [[['X', 'Y'], false]]);
  const protoCalls = [];
  const protoState = Object.create({
    runSelbtn: async () => {
      protoCalls.push('proto');
      return 9;
    },
  });
  protoState.display = {messageWindow: 0};
  assert.equal(
    await siglusStageMwndCommand(
      protoState,
      {path: [19], args: [], named: []},
      [38, 3, -1, 0, 5],
      [],
    ),
    -1,
  );
  assert.deepEqual(protoCalls, []);
  // system.shell_open_web (92.5) forwards to host and returns 0.
  const hits = [];
  const shellState = {
    shellExecuteHost: {
      shellExecuteW: (...req) => {
        hits.push(req);
        return 42;
      },
    },
  };
  assert.equal(
    await siglusSystemCommand(shellState, 5, {
      path: [92, 5],
      args: ['https://example.invalid/'],
      named: [],
      scene: 't',
      line: 1,
    }),
    0,
  );
  assert.deepEqual(hits, [[null, 'open', 'https://example.invalid/', null, null, 1]]);
});

test('paused story clock freezes descendant message/portrait animations', () => {
  const makeAnim = (name) => ({
    name,
    playState: 'running',
    pause() {
      this.playState = 'paused';
      this.calls = [...(this.calls ?? []), 'pause'];
    },
    play() {
      this.playState = 'running';
      this.calls = [...(this.calls ?? []), 'play'];
    },
  });
  const childAnim = makeAnim('portrait');
  const grandAnim = makeAnim('msg-sprite');
  const child = {
    children: [],
    getAnimations({subtree = false} = {}) {
      const out = [childAnim];
      if (subtree) out.push(grandAnim);
      return out;
    },
  };
  const message = {
    children: [child],
    style: {},
    getAnimations({subtree = false} = {}) {
      return subtree ? [childAnim, grandAnim] : [];
    },
  };
  const state = {
    message,
    sceneLayers: null,
    stageContent: null,
    webglNow: () => 1000,
    webglObjects: [],
  };
  siglusDisplaySetScenePaused(state, true);
  assert.equal(childAnim.playState, 'paused');
  assert.equal(grandAnim.playState, 'paused', 'message descendant animations pause');
  siglusDisplaySetScenePaused(state, false);
  assert.equal(childAnim.playState, 'running');
  assert.equal(grandAnim.playState, 'running');
});

test('message objects/faces always paint with layerScope=message and animate=false', async () => {
  const calls = [];
  const layerState = {
    messageObjects: {replaceChildren() {}},
    portrait: {replaceChildren() {}},
    files: new Map(),
    drawObjects: async (objects, button, animate, layerScope) => {
      calls.push([objects.length, animate, layerScope]);
      return new FakeEl('div');
    },
  };
  const sprite = {visible: true, frames: []};
  await siglusDisplayShowMessageObjects(layerState, [sprite]);
  await siglusDisplayShowMessageFaces(layerState, [sprite]);
  assert.deepEqual(calls, [
    [1, false, 'message'],
    [1, false, 'message'],
  ]);
});
