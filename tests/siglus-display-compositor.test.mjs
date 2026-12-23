import assert from 'node:assert/strict';
import {
  siglusDisplayShowMessageFaces,
  siglusDisplayShowMessageObjects,
} from '../dist/engines/siglus/display-message-text.js';
import test from 'node:test';
import * as compositor from '../dist/engines/siglus/display-compositor.js';
import {
  LayerRedraw,
  SiglusDisplay,
  SiglusLayerRedraw,
  appendObjects as displayAppendObjects,
  drawObjects as displayDrawObjects,
  show as displayShow,
  showSystemObjects as displayShowSystemObjects,
  siglusAppendObjects as displaySiglusAppendObjects,
  siglusDrawObjects as displaySiglusDrawObjects,
  siglusShow as displaySiglusShow,
  siglusShowSystemObjects as displaySiglusShowSystemObjects,
} from '../dist/engines/siglus/display.js';

const {
  SiglusLayerRedraw: LeafLayerRedraw,
  LayerRedraw: LeafLayerRedrawAlias,
  siglusAppendChildren,
  siglusAppendObjects,
  siglusDrawObjects,
  siglusPreloadObjectGraphics,
  siglusShow,
  siglusShowSystemObjects,
} = compositor;

// Isolated display-compositor suite (slice 10): appendObjects /
// appendChildren / drawObjects / preloadObjectGraphics / show /
// showSystemObjects / SiglusLayerRedraw.commit extracted from
// display.ts. Leaf functions take a plain display state directly;
// SiglusDisplay delegates keep the original method names for
// plain-object `.call()` receivers. No game assets are rendered:
// every graphic is a synthetic frame behind a fake DOM.

function makeStyle() {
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
    this._root = false;
    this.ownerDocument = null;
    this.animations = [];
    this._listeners = {};
    this.inert = false;
    this.hidden = false;
    this.disabled = false;
    this.width = 0;
    this.height = 0;
  }
  get parentElement() {
    return this._parent;
  }
  get childElementCount() {
    return this.children.length;
  }
  get firstElementChild() {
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
    if (key === 'aria-label') this._ariaLabel = String(value);
  }
  getAttribute(key) {
    return this._attrs[key] ?? null;
  }
  _flatten(nodes) {
    const out = [];
    for (const node of nodes) {
      if (node?.isFragment) out.push(...node.children.splice(0));
      else if (node) out.push(node);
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
  replaceWith(node) {
    if (!this._parent) return;
    const parent = this._parent;
    const index = parent.children.indexOf(this);
    node.remove?.();
    node._parent = parent;
    parent.children[index] = node;
    this._parent = null;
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
  closest() {
    return null;
  }
  focus() {}
  setPointerCapture() {}
  addEventListener(type, handler) {
    (this._listeners[type] ??= []).push(handler);
  }
  removeEventListener() {}
  _matches(selector) {
    const part = selector.trim();
    const attr = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(part);
    if (attr) {
      const [, name, value] = attr;
      if (name === 'aria-label') {
        return value === undefined ? this._ariaLabel !== undefined : this._ariaLabel === value;
      }
      if (name.startsWith('data-')) {
        const key = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        return key in this.dataset && (value === undefined || String(this.dataset[key]) === value);
      }
      return value === undefined ? name in this._attrs : this._attrs[name] === value;
    }
    return this.tagName === part.toUpperCase();
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (el) => {
      for (const child of el.children) {
        if (child._matches(selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  animate(keyframes, options) {
    const animation = {
      keyframes,
      options,
      currentTime: 0,
      playState: 'running',
      finished: Promise.resolve(),
      cancel() {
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
  getContext() {
    return {
      clearRect() {},
      drawImage() {},
      fillRect() {},
      save() {},
      restore() {},
    };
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

function installDom(t) {
  const doc = {
    activeElement: null,
    createElement(tag) {
      const el =
        tag === 'canvas' ? new FakeCanvas() : tag === 'button' ? new FakeButton() : new FakeEl(tag);
      el.ownerDocument = doc;
      return el;
    },
    createElementNS(_ns, name) {
      const el = new FakeEl(name);
      el.ownerDocument = doc;
      return el;
    },
  };
  const previous = new Map();
  const setGlobal = (name, value) => {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {value, configurable: true});
  };
  setGlobal('document', doc);
  setGlobal('HTMLElement', FakeEl);
  setGlobal('HTMLCanvasElement', FakeCanvas);
  setGlobal('HTMLButtonElement', FakeButton);
  setGlobal('CSS', {registerProperty() {}});
  setGlobal('requestAnimationFrame', () => 1);
  setGlobal('cancelAnimationFrame', () => {});
  t.after(() => {
    for (const name of [...previous.keys()].reverse()) {
      const descriptor = previous.get(name);
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  return doc;
}

function makeFrame(image = {}, overrides = {}) {
  return {
    image,
    width: 20,
    height: 20,
    x: 0,
    y: 0,
    centerX: 0,
    centerY: 0,
    pattern: 0,
    ...overrides,
  };
}

function makeSprite(overrides = {}) {
  return {
    name: 'sprite',
    frames: [makeFrame()],
    visible: true,
    pattern: 0,
    x: 5,
    y: 10,
    ...overrides,
  };
}

function makeState(doc, overrides = {}) {
  const el = (tag = 'div') => doc.createElement(tag);
  const calls = [];
  const state = {
    width: 200,
    height: 100,
    stage: el(),
    layers: el(),
    cast: el(),
    stageContent: el(),
    systemLayer: el(),
    systemFrontLayer: el(),
    root: {dataset: {}},
    signal: new AbortController().signal,
    config: new Map(),
    spaceHideIds: new Set(),
    messageDisplayed: true,
    messageShadow: 2,
    fontNames: new Map(),
    loadedFonts: [],
    stageGeneration: 0,
    pendingEffects: new Map(),
    systemLayerDraws: new WeakMap(),
    objectButtonViews: new WeakMap(),
    objectGraphicCalls: [],
    nodeCalls: 0,
    calls,
    objectGraphic: async (name, pattern) => {
      state.objectGraphicCalls.push([name, pattern]);
      return makeFrame({}, {pattern});
    },
    node(graphic) {
      state.nodeCalls++;
      const canvas = doc.createElement('canvas');
      canvas.width = graphic.width;
      canvas.height = graphic.height;
      canvas._graphic = graphic;
      return canvas;
    },
    tableColor: (index) =>
      index === 1 ? 'rgb(255,0,0)' : index === 2 ? 'rgb(0,0,255)' : undefined,
    fontFamily: () => 'sans-serif',
    weatherLayer: async () => undefined,
    objectGanLayer: async () => undefined,
    trackHoveredButton: () => {},
    preserveStageFocus(fn) {
      fn();
    },
    syncHoverAfterDomUpdate() {
      calls.push(['syncHover']);
    },
    finishCastTransition: async () => {
      calls.push(['finishCastTransition']);
    },
    clearStageEffects: () => {
      calls.push(['clearStageEffects']);
    },
    presentStage: async () => {
      calls.push(['presentStage']);
    },
    placeStageRectangles: () => {
      calls.push(['placeStageRectangles']);
    },
    replaceLayer: async (next) => {
      calls.push(['replaceLayer']);
      state.layers.append(next);
    },
    ...overrides,
  };
  return state;
}

test('display.ts re-exports the compositor leaves and aliases identically', () => {
  assert.equal(displaySiglusShow, siglusShow);
  assert.equal(displaySiglusShowSystemObjects, siglusShowSystemObjects);
  assert.equal(displaySiglusDrawObjects, siglusDrawObjects);
  assert.equal(displaySiglusAppendObjects, siglusAppendObjects);
  assert.equal(displayShow, compositor.show);
  assert.equal(displayShowSystemObjects, compositor.showSystemObjects);
  assert.equal(displayDrawObjects, compositor.drawObjects);
  assert.equal(displayAppendObjects, compositor.appendObjects);
  assert.equal(SiglusLayerRedraw, LeafLayerRedraw);
  assert.equal(LayerRedraw, LeafLayerRedrawAlias);
  assert.equal(LayerRedraw, SiglusLayerRedraw);
  for (const name of ['show', 'showSystemObjects', 'drawObjects', 'appendObjects']) {
    assert.equal(typeof SiglusDisplay.prototype[name], 'function', `${name} delegate`);
  }
});

test('WebGL owns stage sprites while faces and message sprites still paint into the window', async (t) => {
  const doc = installDom(t);
  const state = makeState(doc, {
    webglPresenter: {},
    portrait: doc.createElement('div'),
    messageObjects: doc.createElement('div'),
  });
  const stage = await siglusDrawObjects(state, [makeSprite()], () => {});
  assert.equal(stage.children[0].dataset.siglusWebglSprite, 'sprite');
  assert.equal(stage.querySelectorAll('canvas').length, 0);
  await siglusDisplayShowMessageFaces(state, [makeSprite()]);
  await siglusDisplayShowMessageObjects(state, [makeSprite()]);
  for (const layer of [state.portrait, state.messageObjects]) {
    assert.equal(layer.querySelectorAll('canvas').length, 1);
  }
});

test('siglusDrawObjects builds a positioned sprite page and tags root stage slots', async (t) => {
  const doc = installDom(t);
  const state = makeState(doc, {
    spaceHideIds: new Set([35]),
    messageDisplayed: false,
  });
  const sprite = makeSprite({slotId: 35, order: 3, layer: 1});
  const plain = makeSprite({name: 'plain', x: 40, slotId: 36});
  const page = await siglusDrawObjects(state, [sprite, plain], () => {});
  assert.match(page.style.cssText, /inset:0/);
  assert.equal(page.childElementCount, 2);
  const [first, second] = page.children;
  assert.equal(first.style.left, '5px');
  assert.equal(first.style.top, '10px');
  assert.equal(first.dataset.siglusObject, 'sprite');
  assert.equal(first.dataset.siglusDrawOrder, '3');
  assert.equal(first.dataset.siglusDrawLayer, '1');
  assert.equal(first.dataset.siglusObjectId, '35');
  assert.equal(first.dataset.siglusSpaceHide, '1');
  assert.equal(first.style.visibility, 'hidden');
  assert.equal(second.dataset.siglusSpaceHide, undefined);
  assert.equal(second.style.visibility, undefined);
  assert.equal(first.querySelectorAll('canvas').length, 1);
  // Frames were already present, so preload must not decode again.
  assert.deepEqual(state.objectGraphicCalls, []);
});

test('siglusPreloadObjectGraphics decodes visible cuts only and fans out pattern events', async (t) => {
  const doc = installDom(t);
  const state = makeState(doc);
  const now = performance.now();
  const animated = makeSprite({
    name: 'anim',
    frames: [makeFrame()],
    pattern: 0,
    intEvents: new Map([
      [
        'ch:90',
        {
          mode: 1,
          from: 0,
          target: 2,
          duration: 100,
          delay: 0,
          easing: 0,
          started: now,
          endAt: now + 10000,
        },
      ],
    ]),
  });
  const sparse = makeSprite({name: 'sparse', frames: [], pattern: 1});
  const hidden = makeSprite({name: 'hidden', frames: [], pattern: 0, visible: false});
  const text = makeSprite({name: '', frames: [], pattern: 0, text: {value: 'x'}});
  const child = makeSprite({name: 'child', frames: [], pattern: 3});
  const group = makeSprite({
    name: 'group',
    frames: [],
    pattern: -1,
    children: new Map([[1, child]]),
  });
  await siglusPreloadObjectGraphics(state, [animated, sparse, hidden, text, group]);
  assert.deepEqual(state.objectGraphicCalls, [
    ['anim', 1],
    ['anim', 2],
    ['sparse', 1],
    ['child', 3],
  ]);
  assert.ok(animated.frames[1] && animated.frames[2]);
  assert.equal(sparse.frames[1].pattern, 1);
});

test('hidden non-root sprites reserve a patchable slot; hidden root sprites draw nothing', async (t) => {
  const doc = installDom(t);
  const state = makeState(doc);
  const hidden = makeSprite({visible: false});
  const page = await siglusDrawObjects(state, [hidden], () => {});
  assert.equal(page.childElementCount, 0);

  const parent = doc.createElement('div');
  parent._root = true;
  await siglusAppendObjects(state, parent, [hidden], () => {}, false);
  assert.equal(parent.childElementCount, 1);
  const slot = parent.children[0];
  assert.equal(slot.hidden, true);
  assert.equal(slot.dataset.siglusPositioned, '');
  const target = state.positionTargets.get(slot);
  assert.ok(target?.mount);
  // The script shows the sprite before the fast-path mounter runs.
  hidden.visible = true;
  assert.equal(await target.mount(), true);
  const mounted = parent.children[0];
  assert.notEqual(mounted, slot);
  assert.equal(mounted.hidden, false);
  assert.equal(mounted.querySelectorAll('canvas').length, 1);
});

test('siglusAppendChildren groups children under one wrapper with group opacity', async (t) => {
  const doc = installDom(t);
  const state = makeState(doc);
  const child = makeSprite({transparency: 255});
  const group = makeSprite({
    name: '',
    frames: [],
    pattern: -1,
    transparency: 128,
    children: new Map([[1, child]]),
  });
  const parent = doc.createElement('div');
  await siglusAppendObjects(state, parent, [group], () => {}, false);
  const wrapper = parent.children[0];
  assert.equal(wrapper.childElementCount, 1);
  const leaf = wrapper.children[0];
  assert.match(leaf.style.opacity ?? '', /--siglus-group-opacity-0/);
  assert.equal(leaf.querySelectorAll('canvas').length, 1);
});

test('object.text shadow modes resolve through the compositor text branch', async (t) => {
  const doc = installDom(t);
  const makeTextState = (shadowMode, messageShadow) => {
    const state = makeState(doc, {messageShadow});
    return {
      state,
      object: makeSprite({
        name: '',
        frames: [],
        text: {
          value: 'Hi',
          size: 24,
          bold: false,
          shadow: false,
          shadowColor: 1,
          outlineColor: 2,
          shadowMode,
        },
      }),
    };
  };
  const parent = doc.createElement('div');

  const mode3 = makeTextState(3, 0);
  await siglusAppendObjects(mode3.state, parent, [mode3.object], () => {}, false);
  const text3 = parent.children[0];
  assert.equal(text3.dataset.siglusObjectText, '');
  assert.equal(text3.children[0].textContent, 'Hi');
  assert.match(text3.style.textShadow, /rgb\(0,0,255\)/);
  assert.match(text3.style.textShadow, /rgb\(255,0,0\)/);

  const stage2 = doc.createElement('div');
  const inherited = makeTextState(-1, 3);
  await siglusAppendObjects(inherited.state, stage2, [inherited.object], () => {}, false);
  assert.equal(stage2.children[0].style.textShadow, text3.style.textShadow);

  const stage0 = doc.createElement('div');
  const none = makeTextState(0, 3);
  await siglusAppendObjects(none.state, stage0, [none.object], () => {}, false);
  assert.equal(stage0.children[0].style.textShadow ?? '', '');
});

test('button sprites wire hit path, datasets, click and pointerdown through the receiver', async (t) => {
  const doc = installDom(t);
  const pressed = [];
  const sounds = [];
  const state = makeState(doc, {
    onButtonSound: (seNo, kind) => sounds.push([seNo, kind]),
  });
  const parent = doc.createElement('div');
  const buttonObject = makeSprite({
    name: 'menu_start',
    button: {id: 4, group: 2, seNo: 7},
  });
  let clicked = null;
  await siglusAppendObjects(
    state,
    parent,
    [buttonObject],
    (target) => (clicked = target),
    false,
    [],
    true,
  );
  const element = parent.children[0];
  const control = element;
  assert.ok(control instanceof FakeButton);
  assert.equal(control.disabled, false);
  assert.equal(control.getAttribute('aria-label'), 'New Game');
  assert.equal(control.dataset.siglusButton, '4');
  assert.equal(control.dataset.siglusGroup, '2');
  assert.equal(control.dataset.siglusHoverKey, 'obj:stage:2:4');
  assert.equal(control.style.pointerEvents, 'auto');
  assert.equal(state.objectButtonViews.get(control).seNo, 7);

  control._listeners.click[0]({stopPropagation() {}, detail: 1});
  assert.deepEqual(clicked, {id: 4, group: 2, seNo: 7});
  control._listeners.pointerdown[0]({button: 0, pointerId: 9});
  assert.deepEqual(pressed, []);
  assert.deepEqual(state.pressed, {id: 4, group: 2, seNo: 7});
  assert.deepEqual(sounds, [[7, 'push']]);
  assert.equal(state.heldButton.target.id, 4);
  assert.equal(typeof state.heldButton.release, 'function');

  const stage2 = doc.createElement('div');
  const unsupported = makeSprite({
    name: '__sys_title_btn_zzz',
    button: {id: 1, group: 0},
  });
  await siglusAppendObjects(state, stage2, [unsupported], () => {}, false, [], true);
  const disabledControl = stage2.children[0];
  assert.equal(disabledControl.disabled, true);
  assert.equal(disabledControl.style.pointerEvents, 'none');
});

test('weather and GAN branches mount their layers and apply blend modes', async (t) => {
  const doc = installDom(t);
  const weatherEl = doc.createElement('div');
  const ganEl = doc.createElement('div');
  const state = makeState(doc, {
    weatherLayer: async () => weatherEl,
    objectGanLayer: async () => ganEl,
  });
  const parent = doc.createElement('div');
  const weather = makeSprite({name: '', frames: [], weather: {mode: 1}});
  const gan = makeSprite({name: '', frames: [], gan: {sequence: 0}, blend: 1});
  await siglusAppendObjects(state, parent, [weather, gan], () => {}, false);
  assert.equal(parent.children[0], weatherEl);
  assert.equal(parent.children[1], ganEl);
  assert.equal(ganEl.style.mixBlendMode, 'plus-lighter');
});

test('SiglusLayerRedraw defers reused bitmap moves until commit and keeps duplicates separate', async (t) => {
  const doc = installDom(t);
  class FakeBitmap {
    constructor() {
      this.width = 20;
      this.height = 20;
    }
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'ImageBitmap');
  Object.defineProperty(globalThis, 'ImageBitmap', {value: FakeBitmap, configurable: true});
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'ImageBitmap', previous);
    else delete globalThis.ImageBitmap;
  });

  const state = makeState(doc);
  const bitmap = new FakeBitmap();
  const sprite = makeSprite({frames: [makeFrame(bitmap)]});
  const initial = await siglusDrawObjects(state, [sprite, {...sprite}], () => {});
  const [first, second] = initial.querySelectorAll('canvas');
  assert.ok(first && second && first !== second);
  const nodeCallsAfterInitial = state.nodeCalls;

  const redraw = new SiglusLayerRedraw(initial);
  const newParent = doc.createElement('div');
  const taken = redraw.take(bitmap, newParent);
  assert.ok(taken === first || taken === second);
  assert.equal(newParent.childElementCount, 0, 'moves stay deferred before commit');
  redraw.commit();
  assert.deepEqual(newParent.children, [taken]);

  // Integration: a redrawn page reuses the remaining static canvas
  // instead of decoding a fresh node for the same bitmap. The reused
  // canvas only enters the new page when the caller commits.
  const next = await siglusDrawObjects(state, [sprite], () => {}, true, 'stage', redraw);
  assert.equal(state.nodeCalls, nodeCallsAfterInitial);
  assert.equal(next.querySelectorAll('canvas').length, 0);
  redraw.commit();
  const reused = next.querySelectorAll('canvas')[0];
  assert.ok(reused === first || reused === second);
  assert.notEqual(reused, taken);
});

test('siglusShow publishes through placeStageRectangles/replaceLayer and sets scene phase', async (t) => {
  const doc = installDom(t);
  const page = doc.createElement('div');
  const state = makeState(doc, {
    drawObjects: async () => page,
  });
  await siglusShow(state, [makeSprite()], 0, () => {});
  assert.deepEqual(state.calls, [
    ['finishCastTransition'],
    ['placeStageRectangles'],
    ['replaceLayer'],
  ]);
  assert.equal(state.stageGeneration, 1);
  assert.equal(state.objectLayer, page);
  assert.equal(state.root.dataset.phase, 'scene');
});

test('siglusShow clears stage effects and reports title phase for a New Game page', async (t) => {
  const doc = installDom(t);
  const page = doc.createElement('div');
  const titleButton = doc.createElement('button');
  titleButton.setAttribute('aria-label', 'New Game');
  page.append(titleButton);
  const state = makeState(doc, {drawObjects: async () => page});
  await siglusShow(state, [], 0, () => {});
  assert.deepEqual(state.calls, [
    ['finishCastTransition'],
    ['clearStageEffects'],
    ['placeStageRectangles'],
    ['replaceLayer'],
  ]);
  assert.equal(state.root.dataset.phase, 'title');
});

test('siglusShow routes through presentStage when effects are pending', async (t) => {
  const doc = installDom(t);
  const page = doc.createElement('div');
  const state = makeState(doc, {
    pendingEffects: new Map([[1, {geometry: {layer: 0}}]]),
    drawObjects: async () => page,
  });
  await siglusShow(state, [], 100, () => {});
  assert.deepEqual(state.calls, [['finishCastTransition'], ['presentStage']]);
  assert.equal(state.objectLayer, page);
  assert.equal(state.pendingWipeMount, undefined);
});

test('siglusShow discards its page when a newer show superseded its generation', async (t) => {
  const doc = installDom(t);
  const page = doc.createElement('div');
  const state = makeState(doc, {
    drawObjects: async () => {
      state.stageGeneration++;
      return page;
    },
  });
  await siglusShow(state, [], 0, () => {});
  assert.deepEqual(state.calls, [['finishCastTransition']]);
  assert.equal(state.objectLayer, undefined);
  assert.equal(state.root.dataset.phase, undefined);
});

test('siglusShow releases the pending wipe mount with its mount callback', async (t) => {
  const doc = installDom(t);
  const page = doc.createElement('div');
  let mountSeen = false;
  const state = makeState(doc, {
    drawObjects: async () => page,
    replaceLayer: async (next, duration, fan, speedMode, startTime, onWipeMounted) => {
      mountSeen = state.pendingWipeMount instanceof Promise;
      onWipeMounted?.();
      state.calls.push(['replaceLayer']);
      state.layers.append(next);
    },
  });
  await siglusShow(state, [], 100, () => {});
  assert.equal(mountSeen, true);
  assert.equal(state.pendingWipeMount, undefined);
  assert.equal(state.resolvePendingWipeMount, undefined);
});

test('siglusShowSystemObjects publishes immediately and routes front pages to the front layer', async (t) => {
  const doc = installDom(t);
  const page = doc.createElement('div');
  const state = makeState(doc, {drawObjects: async () => page});
  const old = doc.createElement('div');
  state.systemLayer.append(old);
  await siglusShowSystemObjects(state, [makeSprite()], () => {});
  assert.equal(old.inert, true);
  assert.deepEqual(state.systemLayer.children, [page]);
  assert.deepEqual(state.calls, [['syncHover']]);

  const frontPage = doc.createElement('div');
  state.drawObjects = async () => frontPage;
  await siglusShowSystemObjects(state, [makeSprite()], () => {}, true);
  assert.deepEqual(state.systemFrontLayer.children, [frontPage]);
  assert.deepEqual(state.systemLayer.children, [page]);
});

test('siglusShowSystemObjects discards a superseded pending draw', async (t) => {
  const doc = installDom(t);
  const slow = Promise.withResolvers();
  const older = doc.createElement('div');
  const newer = doc.createElement('div');
  let draws = 0;
  const state = makeState(doc, {
    drawObjects: async () => (++draws === 1 ? slow.promise : newer),
  });
  const pending = siglusShowSystemObjects(state, [makeSprite()], () => {});
  await siglusShowSystemObjects(state, [makeSprite()], () => {});
  slow.resolve(older);
  await pending;
  assert.deepEqual(state.systemLayer.children, [newer]);
});

test('siglusShowSystemObjects crossfades outgoing pages over the requested duration', async (t) => {
  const doc = installDom(t);
  const incoming = doc.createElement('div');
  incoming.append(doc.createElement('div'));
  const state = makeState(doc, {drawObjects: async () => incoming});
  const outgoing = doc.createElement('div');
  state.systemLayer.append(outgoing);
  await siglusShowSystemObjects(state, [makeSprite()], () => {}, false, 100, 0, 40);
  assert.deepEqual(state.systemLayer.children, [incoming]);
  assert.equal(outgoing.parentElement, null);
  assert.equal(incoming.animations.length, 1);
  assert.deepEqual(incoming.animations[0].keyframes.opacity, [0, 1]);
  assert.equal(incoming.animations[0].options.duration, 100);
  assert.equal(incoming.animations[0].currentTime, 40);
  assert.equal(outgoing.animations.length, 1);
  assert.deepEqual(outgoing.animations[0].keyframes.opacity, [1, 0]);
  assert.equal(state.wipe, undefined);
  assert.deepEqual(state.wipeAnimations, []);
});

test('siglusShowSystemObjects throws through an aborted signal after drawing', async (t) => {
  const doc = installDom(t);
  const controller = new AbortController();
  controller.abort();
  const page = doc.createElement('div');
  const state = makeState(doc, {
    signal: controller.signal,
    drawObjects: async () => page,
  });
  await assert.rejects(siglusShowSystemObjects(state, [], () => {}));
  assert.deepEqual(state.systemLayer.children, []);
});

test('SiglusDisplay prototype delegates work on a bare plain-object receiver via .call()', async (t) => {
  const doc = installDom(t);
  const state = makeState(doc);
  delete state.drawObjects;
  const page = await SiglusDisplay.prototype.drawObjects.call(state, [makeSprite()], () => {});
  assert.equal(page.childElementCount, 1);
  assert.equal(page.children[0].querySelectorAll('canvas').length, 1);

  const parent = doc.createElement('div');
  await SiglusDisplay.prototype.appendObjects.call(
    state,
    parent,
    [makeSprite({name: 'direct'})],
    () => {},
    false,
  );
  assert.equal(parent.children[0].dataset.siglusObject, 'direct');

  const shown = doc.createElement('div');
  const showState = makeState(doc, {drawObjects: async () => shown});
  await SiglusDisplay.prototype.show.call(showState, [], 0, () => {});
  assert.equal(showState.objectLayer, shown);

  const systemPage = doc.createElement('div');
  const systemState = makeState(doc, {drawObjects: async () => systemPage});
  await SiglusDisplay.prototype.showSystemObjects.call(systemState, [], () => {});
  assert.deepEqual(systemState.systemLayer.children, [systemPage]);
});
