import assert from 'node:assert/strict';
import test from 'node:test';
import {
  siglusDrawObjects,
  siglusPreloadObjectGraphics,
} from '../dist/engines/siglus/display-compositor.js';
import {siglusUpdateLayerObjectPositions} from '../dist/engines/siglus/display-object-render.js';
import {
  siglusHasWebGlSkippedGraphic,
  siglusRestoreSkippedWebGlDom,
  syncWebGlDomVisibility,
} from '../dist/engines/siglus/display-webgl.js';

/**
 * Phase 10 slice 06: residual placeholder DOM churn & redundant style/layout
 * work in drawObjects when WebGL2 owns sprites.
 *
 * Measured baseline (headless Node fake DOM, 60 synthetic sprites, one
 * siglusDrawObjects page rebuild) vs after this slice:
 * - plain sprites: 121 -> 61 elements, 421 -> 1 style write;
 * - transformed sprites: 121 -> 61 elements, 598 -> 1 style write;
 * - clipped/masked sprites: 133 -> 61 elements, 475 -> 1 style write;
 * - colored/filtered sprites: 121 elements + 22 SVG NS nodes -> 61
 *   elements and 0 SVG nodes, 512 -> 1 style write;
 * - animated sprites (horizontal motion + movement + opacity): 121 -> 61
 *   elements, 421 -> 1 style write, 180 -> 0 WAAPI animations;
 * - mixed 60-sprite scene: 141 elements + 8 SVG NS nodes -> 61 elements,
 *   617 -> 1 style write, 30 -> 0 WAAPI animations.
 * Real anemoi opening pages profiled headlessly (200 pages, 541 stage
 * objects; the hybrid barrier keeps DOM-owned HUD text/canvases on DOM as
 * before): 28 GL-owned sprites rendered through the marker-only path; e.g.
 * page 10 (1 GL-owned sprite) drops 1 element, 6 style writes and 1
 * animation per rebuild while DOM-owned fallback objects remain untouched.
 *
 * Native semantics unchanged: the DOM compositor still mirrors the native
 * compose tick 0x5fe5b0 snapshot and string-sprite builder
 * 0x604e89..0x60514a (shadowMode -1 system shadow, drop shadow at
 * 0x604ea5, outline at 0x605120), stage transition 0x616060, button
 * selected-before-hit check 0x6027f7, and draw-order comparator 0x6143c0;
 * this slice only defers the browser CSS/WAAPI work for GL-owned sprites
 * and replays the exact same DOM writes when GL stops owning them.
 */

const NOW = 1_000_000;
const realPerformanceNow = performance.now;

function makeStyle(counter) {
  const target = {cssText: ''};
  return new Proxy(target, {
    set(object, property, value) {
      counter.styleWrites++;
      if (property === 'cssText' && typeof value === 'string') {
        for (const key of Object.keys(object)) {
          if (key !== 'cssText') delete object[key];
        }
        for (const declaration of value.split(';')) {
          const at = declaration.indexOf(':');
          if (at < 0) continue;
          const key = declaration.slice(0, at).trim();
          const val = declaration.slice(at + 1).trim();
          if (key) object[key] = val;
        }
      }
      object[property] = value;
      return true;
    },
    get(object, property) {
      if (property === 'setProperty') {
        return (key, value) => {
          counter.styleWrites++;
          object[key] = String(value);
        };
      }
      if (property === 'removeProperty') {
        return (key) => {
          counter.styleWrites++;
          delete object[key];
        };
      }
      if (property === 'getPropertyValue') return (key) => object[key] ?? '';
      return object[property];
    },
  });
}

function makeDataset(counter) {
  const target = {};
  return new Proxy(target, {
    set(object, property, value) {
      counter.datasetWrites++;
      object[property] = String(value);
      return true;
    },
    deleteProperty(object, property) {
      counter.datasetWrites++;
      delete object[property];
      return true;
    },
  });
}

class FakeEl {
  constructor(tag, harness) {
    this.tagName = String(tag).toUpperCase();
    this._harness = harness;
    this.style = makeStyle(harness.counter);
    this.dataset = makeDataset(harness.counter);
    this.attributes = {};
    this.children = [];
    this._parent = null;
    this._root = false;
    this.ownerDocument = null;
    this.hidden = false;
    this.inert = false;
    this.disabled = false;
    this.width = 0;
    this.height = 0;
    this.textContent = '';
    this.animations = [];
    this.classList = {add() {}, remove() {}, toggle() {}, contains: () => false};
  }
  get parentElement() {
    return this._parent;
  }
  get firstChild() {
    return this.children[0] ?? null;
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
  _attach(node) {
    node._parent = this;
    this.children.push(node);
  }
  append(...nodes) {
    this._harness.counter.appends++;
    for (const node of nodes.flat()) {
      if (!node || typeof node !== 'object') continue;
      if (node.isFragment) {
        for (const child of [...node.children]) {
          child._parent = this;
          this.children.push(child);
        }
        node.children = [];
        continue;
      }
      node.remove?.();
      this._attach(node);
    }
  }
  appendChild(node) {
    this._harness.counter.appends++;
    node.remove?.();
    this._attach(node);
    return node;
  }
  insertBefore(node, reference) {
    this._harness.counter.appends++;
    node.remove?.();
    const index = reference ? this.children.indexOf(reference) : -1;
    node._parent = this;
    if (index < 0) this.children.push(node);
    else this.children.splice(index, 0, node);
    return node;
  }
  after(...nodes) {
    this._harness.counter.appends++;
    if (!this._parent) return;
    for (const node of nodes.flat()) {
      node.remove?.();
      node._parent = this._parent;
      const index = this._parent.children.indexOf(this);
      this._parent.children.splice(index + 1, 0, node);
    }
  }
  replaceChildren(...nodes) {
    this._harness.counter.appends++;
    for (const child of [...this.children]) child._parent = null;
    this.children = [];
    this.append(...nodes);
  }
  replaceWith(node) {
    this._harness.counter.appends++;
    if (!this._parent) return;
    const parent = this._parent;
    const index = parent.children.indexOf(this);
    node.remove?.();
    node._parent = parent;
    parent.children[index] = node;
    this._parent = null;
  }
  remove() {
    if (!this._parent) return;
    this._harness.counter.removes++;
    const siblings = this._parent.children;
    const index = siblings.indexOf(this);
    if (index >= 0) siblings.splice(index, 1);
    this._parent = null;
  }
  setAttribute(key, value) {
    this._harness.counter.setAttributeWrites++;
    this.attributes[key] = String(value);
  }
  getAttribute(key) {
    return this.attributes[key] ?? null;
  }
  hasAttribute(key) {
    return key in this.attributes;
  }
  toggleAttribute(key, force) {
    const next = force === undefined ? !this.hasAttribute(key) : Boolean(force);
    if (next) this.setAttribute(key, '');
    else delete this.attributes[key];
    return next;
  }
  addEventListener() {
    this._harness.counter.listeners++;
  }
  removeEventListener() {}
  focus() {}
  setPointerCapture() {}
  releasePointerCapture() {}
  contains(node) {
    for (let at = node; at; at = at._parent) if (at === this) return true;
    return false;
  }
  closest() {
    return null;
  }
  getBoundingClientRect() {
    return {left: 0, top: 0, width: 1920, height: 1080, right: 1920, bottom: 1080};
  }
  animate(keyframes, options) {
    const harness = this._harness;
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
    harness.animations.push({target: this, animation});
    harness.counter.animations++;
    return animation;
  }
  querySelectorAll(selector) {
    const trimmed = selector.trim();
    const attr = /^\[data-([\w-]+)(?:="([^"]*)")?\]$/.exec(trimmed);
    const tag = attr ? null : trimmed.toUpperCase();
    const found = [];
    const visit = (element) => {
      for (const child of element.children) {
        if (attr) {
          const camel = attr[1].replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
          if (
            camel in child.dataset &&
            (attr[2] === undefined || String(child.dataset[camel]) === attr[2])
          )
            found.push(child);
        } else if (tag && child.tagName === tag) {
          found.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return found;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  getContext(type) {
    if (this.tagName !== 'CANVAS') return null;
    const harness = this._harness;
    return {
      canvas: this,
      clearRect() {},
      drawImage() {
        harness.drawImageCalls++;
      },
      fillRect() {},
      save() {},
      restore() {},
      createImageData(width, height) {
        return {width, height, data: new Uint8ClampedArray(width * height * 4)};
      },
      putImageData() {
        harness.putImageDataCalls++;
      },
      getImageData(_x, _y, width, height) {
        return {width, height, data: new Uint8ClampedArray(width * height * 4)};
      },
      measureText(text) {
        return {width: String(text).length * 10};
      },
      fillText() {},
    };
  }
  toDataURL() {
    return 'data:image/png;base64,FAKE';
  }
  toBlob(callback) {
    callback(new Blob(['fake-png'], {type: 'image/png'}));
  }
}

class FakeCanvas extends FakeEl {}
class FakeButton extends FakeEl {}

function installDom(t) {
  const harness = {
    counter: {
      elements: 0,
      byTag: {},
      createNS: 0,
      styleWrites: 0,
      datasetWrites: 0,
      appends: 0,
      removes: 0,
      setAttributeWrites: 0,
      animations: 0,
      listeners: 0,
    },
    animations: [],
    drawImageCalls: 0,
    putImageDataCalls: 0,
    nodeCalls: 0,
  };
  const previous = {
    document: globalThis.document,
    window: globalThis.window,
    HTMLCanvasElement: globalThis.HTMLCanvasElement,
    HTMLButtonElement: globalThis.HTMLButtonElement,
    HTMLDivElement: globalThis.HTMLDivElement,
    CSS: globalThis.CSS,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };
  const doc = {
    addEventListener() {},
    removeEventListener() {},
    visibilityState: 'visible',
    hidden: false,
    activeElement: null,
    head: null,
    defaultView: {
      innerWidth: 1920,
      innerHeight: 1080,
      devicePixelRatio: 1,
      addEventListener() {},
      removeEventListener() {},
      matchMedia: () => ({matches: false, addEventListener() {}, removeEventListener() {}}),
    },
    createElement(tag) {
      harness.counter.elements++;
      harness.counter.byTag[tag] = (harness.counter.byTag[tag] ?? 0) + 1;
      const element =
        tag === 'canvas'
          ? new FakeCanvas(tag, harness)
          : tag === 'button'
            ? new FakeButton(tag, harness)
            : new FakeEl(tag, harness);
      element.ownerDocument = doc;
      return element;
    },
    createElementNS(_ns, tag) {
      harness.counter.createNS++;
      harness.counter.byTag[tag] = (harness.counter.byTag[tag] ?? 0) + 1;
      const element = new FakeEl(tag, harness);
      element.ownerDocument = doc;
      return element;
    },
    createDocumentFragment() {
      const fragment = new FakeEl('#document-fragment', harness);
      fragment.isFragment = true;
      fragment.ownerDocument = doc;
      return fragment;
    },
    getElementById: () => null,
    hasFocus: () => true,
    getSelection: () => null,
    fonts: {delete() {}, add() {}},
  };
  harness.doc = doc;
  globalThis.document = doc;
  globalThis.window = doc.defaultView;
  globalThis.HTMLCanvasElement = FakeCanvas;
  globalThis.HTMLButtonElement = FakeButton;
  globalThis.HTMLDivElement = FakeEl;
  globalThis.CSS = globalThis.CSS ?? {registerProperty() {}};
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  performance.now = () => NOW;
  harness.reset = () => {
    for (const key of Object.keys(harness.counter)) {
      harness.counter[key] = key === 'byTag' ? {} : 0;
    }
    harness.animations = [];
    harness.drawImageCalls = 0;
    harness.putImageDataCalls = 0;
    harness.nodeCalls = 0;
  };
  harness.snapshotCounts = () => ({
    ...harness.counter,
    byTag: {...harness.counter.byTag},
  });
  t.after(() => {
    performance.now = realPerformanceNow;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  });
  return harness;
}

function makeGraphic(width = 32, height = 48, index = 0) {
  return {
    image: {width, height},
    width,
    height,
    x: (index % 3) - 1,
    y: (index % 5) - 2,
    centerX: Math.floor(width / 2),
    centerY: Math.floor(height / 2),
    pixels: new Uint8ClampedArray(width * height * 4).fill(255),
  };
}

function makeSprite(name, index, extra = {}) {
  return {
    name,
    type: 0,
    frames: [makeGraphic(24 + (index % 4) * 8, 32 + (index % 3) * 8, index)],
    x: 10 + ((index * 23) % 700),
    y: 20 + ((index * 17) % 500),
    visible: true,
    pattern: 0,
    layer: index % 3,
    order: index,
    ...extra,
  };
}

function cloneScene(objects) {
  const cloneObject = (object) => {
    const clone = {
      ...object,
      frames: [...object.frames],
    };
    if (object.intEvents) clone.intEvents = new Map(object.intEvents);
    if (object.positionEvents) clone.positionEvents = {...object.positionEvents};
    if (object.offsetEvents) {
      clone.offsetEvents = {
        ...(object.offsetEvents.x ? {x: new Map(object.offsetEvents.x)} : {}),
        ...(object.offsetEvents.y ? {y: new Map(object.offsetEvents.y)} : {}),
      };
    }
    if (object.children) {
      clone.children = new Map(
        [...object.children].map(([key, child]) => [key, cloneObject(child)]),
      );
    }
    return clone;
  };
  return objects.map(cloneObject);
}

function makeState(harness, {webgl = false, width = 1280, height = 720, extra = {}} = {}) {
  const doc = harness.doc;
  const root = doc.createElement('div');
  root._root = true;
  const stage = doc.createElement('div');
  stage._root = true;
  const layers = doc.createElement('div');
  layers._root = true;
  const state = {
    width,
    height,
    stage,
    layers,
    cast: doc.createElement('div'),
    stageContent: doc.createElement('div'),
    systemLayer: doc.createElement('div'),
    systemFrontLayer: doc.createElement('div'),
    root: {dataset: {}},
    signal: new AbortController().signal,
    config: new Map(),
    spaceHideIds: new Set(),
    messageDisplayed: true,
    messageShadow: 0,
    fontNames: new Map(),
    loadedFonts: [],
    stageGeneration: 0,
    webglPresenter: webgl ? {} : undefined,
    webglDisposed: false,
    webglFailed: false,
    webglPresented: false,
    webglCanvas: {style: {}},
    objectMasks: new Map(),
    maskGraphics: new Map(),
    ganSequences: new Map(),
    toneCurves: new Map(),
    node(graphic) {
      harness.nodeCalls++;
      const canvas = doc.createElement('canvas');
      canvas.width = graphic.width;
      canvas.height = graphic.height;
      canvas.style.cssText = `position:absolute;left:${graphic.x}px;top:${graphic.y}px`;
      return canvas;
    },
    objectGraphic: async (name, pattern) => makeGraphic(32, 48, pattern),
    tableColor: () => undefined,
    fontFamily: () => 'sans-serif',
    weatherLayer: async () => undefined,
    objectGanLayer: async () => undefined,
    trackHoveredButton() {},
    preserveStageFocus(mutate) {
      mutate();
    },
    syncHoverAfterDomUpdate() {},
    ...extra,
  };
  harness.root = root;
  return state;
}

function sceneKinds() {
  return {
    plain: () => Array.from({length: 60}, (_, index) => makeSprite(`plain_${index}`, index)),
    transformed: () =>
      Array.from({length: 60}, (_, index) => {
        const frames = [makeGraphic(40, 48, index)];
        const frame = frames[0];
        const object = makeSprite(`xf_${index}`, index, {
          frames,
          x: 40 + (index % 10) * 30,
          y: 30 + Math.floor(index / 10) * 25,
          center: [4, -3],
          centerRep: [2, 1],
          scale: [1000 + (index % 4) * 150, 1000 + (index % 3) * 125],
          rotateZ: (index % 5) * 90,
          rotateX: index % 7 === 0 ? 150 : undefined,
        });
        object.frames[0] = frame;
        return object;
      }),
    clipped: () =>
      Array.from({length: 60}, (_, index) => {
        const extra = {};
        if (index % 10 === 0) extra.clip = [1, 12, 8, 150, 180];
        if (index % 10 === 1) {
          extra.sourceClipEnabled = true;
          extra.sourceClipBounds = [2, 3, 18, 22];
        }
        if (index % 10 === 2) {
          extra.mask = 7;
          extra.clip = [1, 5, 4, 160, 190];
        }
        return makeSprite(`clip_${index}`, index, extra);
      }),
    colored: () =>
      Array.from({length: 60}, (_, index) =>
        makeSprite(`color_${index}`, index, {
          colorProps: {
            mono: index % 3 === 0 ? 60 : 0,
            bright: index % 4 === 0 ? 30 : 0,
            dark: index % 5 === 0 ? 20 : 0,
            colorRate: index % 6 === 0 ? 128 : 0,
            colorR: index % 2 ? 200 : 0,
          },
          blend: index % 5,
          tonecurveNo: -1,
        }),
      ),
    animated: () =>
      Array.from({length: 60}, (_, index) =>
        makeSprite(`anim_${index}`, index, {
          horizontalMotion: {
            from: 20,
            duration: 1000,
            delay: 0,
            easing: 0,
            started: NOW - 250,
          },
          movement: [80, 900, 0, 0, 0],
          movementStarted: NOW - 300,
          opacity: [64, 1000, 0, 0, 255],
          opacityStarted: NOW - 200,
        }),
      ),
    mixed: () =>
      Array.from({length: 60}, (_, index) => {
        const frames = [makeGraphic(32 + (index % 3) * 8, 40, index)];
        const frame = frames[0];
        const extra = {frames, x: 32 + (index % 12) * 24, y: 24 + Math.floor(index / 12) * 32};
        const kind = index % 6;
        if (kind === 0) {
          extra.center = [5, -4];
          extra.centerRep = [3, 2];
          extra.scale = [1000 + (index % 3) * 200, 1000 + (index % 2) * 250];
          extra.rotateZ = (index % 4) * 120;
        } else if (kind === 1) {
          extra.clip = [1, 8 + (index % 5), 6, 200 + (index % 7) * 10, 180];
          extra.sourceClipEnabled = true;
          extra.sourceClipBounds = [1, 2, 30, 36];
        } else if (kind === 2) {
          extra.mask = 7;
          extra.clip = [1, 4, 3, 210, 190];
          extra.sourceClipEnabled = true;
          extra.sourceClipBounds = [0, 0, 28, 34];
        } else if (kind === 3) {
          extra.colorProps = {bright: 25, dark: 10, mono: 40};
          extra.blend = (index % 4) + 1;
        } else if (kind === 4) {
          extra.horizontalMotion = {
            from: 30,
            duration: 1200,
            delay: 0,
            easing: 0,
            started: NOW - 300,
          };
          extra.movement = [72, 1000, 0, 0, 0];
          extra.movementStarted = NOW - 250;
          extra.opacity = [96, 900, 0, 0, 255];
          extra.opacityStarted = NOW - 100;
        } else {
          extra.scale = [1250, 750];
          extra.rotateZ = 450;
          extra.blend = 2;
          extra.colorProps = {dark: 35};
        }
        extra.frames[0] = frame;
        return makeSprite(`mix_${index}`, index, extra);
      }),
  };
}

function prepareState(harness, state) {
  state.objectMasks.set(7, {name: 'MaskA', x: 2, y: 16, url: 'maskA.g00'});
  state.maskGraphics.set('maska', makeGraphic(8, 8));
  return state;
}

function styleSnapshot(style, tag) {
  const out = {};
  for (const key of Object.keys(style).sort()) {
    const value = style[key];
    if (typeof value === 'string') out[key] = value;
  }
  // Empty display is the browser default (style.display = '' clears the
  // declaration); snapshots compare computed-equivalent style state.
  if (out.display === '') delete out.display;
  if (tag === 'CANVAS') {
    // Canvas cssText is written by siglusNode (DOM) vs paintSkippedGraphic
    // (fallback); the explicit left/top/pointer-events properties below
    // are the layout contract and match exactly.
    delete out.cssText;
  }
  return out;
}

function datasetSnapshot(dataset) {
  const out = {};
  for (const key of Object.keys(dataset).sort()) {
    if (key.startsWith('siglusWebgl')) continue;
    out[key] = dataset[key];
  }
  return out;
}

function snapshotElement(element) {
  return {
    tag: element.tagName,
    dataset: datasetSnapshot(element.dataset),
    attributes: {...element.attributes},
    style: styleSnapshot(element.style, element.tagName),
    width: element.width,
    height: element.height,
    text: element.textContent,
    animations: element.animations.map((animation) => ({
      keyframes: animation.keyframes,
      options: animation.options,
      currentTime: animation.currentTime,
    })),
    children: element.children.map(snapshotElement),
  };
}

function chooseState(harness, webgl, extra) {
  return prepareState(
    harness,
    makeState(harness, {
      webgl,
      extra: {
        ...extra,
        // Phase 6/10 DOM fallback tests run on agent frames spanning the full stage.
      },
    }),
  );
}

async function buildPage(harness, objects, webgl, extra = {}) {
  const state = chooseState(harness, webgl, extra);
  harness.reset();
  const page = await siglusDrawObjects(state, cloneScene(objects), () => {});
  const counts = harness.snapshotCounts();
  state.layers.append(page);
  return {state, page, counts};
}

test('slice06 profiler: WebGL2 60-sprite page rebuilds drop DOM nodes, style writes and WAAPI to zero', async (t) => {
  const harness = installDom(t);
  const scenes = sceneKinds();
  const expectedDom = {
    plain: {
      elements: 121,
      byTag: {div: 61, canvas: 60},
      createNS: 0,
      styleWrites: 421,
      datasetWrites: 240,
      appends: 120,
      animations: 0,
      setAttributeWrites: 0,
    },
    transformed: {
      elements: 121,
      byTag: {div: 61, canvas: 60},
      createNS: 0,
      styleWrites: 598,
      datasetWrites: 240,
      appends: 120,
      animations: 0,
      setAttributeWrites: 0,
    },
    clipped: {
      elements: 133,
      byTag: {div: 73, canvas: 60},
      createNS: 0,
      styleWrites: 475,
      datasetWrites: 258,
      appends: 132,
      animations: 0,
      setAttributeWrites: 0,
    },
    colored: {
      elements: 121,
      byTag: {div: 61, canvas: 60, svg: 1, defs: 1, filter: 10, feColorMatrix: 10},
      createNS: 22,
      styleWrites: 512,
      datasetWrites: 240,
      appends: 142,
      animations: 0,
      setAttributeWrites: 30,
    },
    animated: {
      elements: 121,
      byTag: {div: 61, canvas: 60},
      createNS: 0,
      styleWrites: 421,
      datasetWrites: 240,
      appends: 120,
      animations: 180,
      setAttributeWrites: 0,
    },
    mixed: {
      elements: 141,
      byTag: {div: 81, canvas: 60, svg: 1, defs: 1, filter: 3, feColorMatrix: 3},
      createNS: 8,
      styleWrites: 617,
      datasetWrites: 270,
      appends: 148,
      animations: 30,
      setAttributeWrites: 9,
    },
  };
  for (const [kind, makeObjects] of Object.entries(scenes)) {
    const objects = makeObjects();
    const dom = await buildPage(harness, objects, false);
    // DOM mode is the reference renderer: the optimization must not change
    // its allocation/style/WAAPI contract at all.
    assert.equal(dom.counts.elements, expectedDom[kind].elements, `${kind} DOM elements`);
    assert.deepEqual(dom.counts.byTag, expectedDom[kind].byTag, `${kind} DOM element tags`);
    assert.equal(dom.counts.styleWrites, expectedDom[kind].styleWrites, `${kind} DOM style writes`);
    assert.equal(
      dom.counts.datasetWrites,
      expectedDom[kind].datasetWrites,
      `${kind} DOM dataset writes`,
    );
    assert.equal(dom.counts.appends, expectedDom[kind].appends, `${kind} DOM appends`);
    assert.equal(dom.counts.animations, expectedDom[kind].animations, `${kind} DOM animations`);
    assert.equal(dom.counts.createNS, expectedDom[kind].createNS, `${kind} DOM SVG NS nodes`);
    assert.equal(
      dom.counts.setAttributeWrites,
      expectedDom[kind].setAttributeWrites,
      `${kind} DOM SVG attrs`,
    );
    assert.equal(dom.counts.byTag.canvas ?? 0, 60, `${kind} DOM canvases every sprite`);
    assert.equal(dom.state.webglDomSkippedCount ?? 0, 0, `${kind} DOM skips nothing`);

    const webgl = await buildPage(harness, objects, true, {
      objectMasks: new Map([[7, {name: 'MaskA', x: 2, y: 16, url: 'maskA.g00'}]]),
      maskGraphics: new Map([['maska', makeGraphic(8, 8)]]),
    });
    // 1 page div + 60 minimal marker divs: no wrapper+placeholder pair,
    // no canvases, no clip viewport, no SVG filter, no WAAPI.
    assert.equal(webgl.counts.elements, 61, `${kind} WebGL2 elements`);
    assert.equal(webgl.counts.byTag.div, 61, `${kind} WebGL2 divs`);
    assert.equal(webgl.counts.byTag.canvas ?? 0, 0, `${kind} WebGL2 canvases`);
    assert.equal(webgl.counts.createNS, 0, `${kind} WebGL2 SVG nodes`);
    assert.equal(webgl.counts.styleWrites, 1, `${kind} WebGL2 style writes (page only)`);
    assert.equal(webgl.counts.animations, 0, `${kind} WebGL2 WAAPI animations`);
    assert.equal(webgl.counts.appends, 60, `${kind} WebGL2 appends (marker only)`);
    assert.equal(webgl.counts.setAttributeWrites, 0, `${kind} WebGL2 attrs`);
    assert.equal(webgl.counts.listeners, 0, `${kind} WebGL2 listeners`);
    assert.equal(harness.nodeCalls, 0, `${kind} WebGL2 never allocates a canvas node`);
    assert.equal(webgl.state.webglDomSkippedCount, 60, `${kind} skip telemetry`);
    assert.equal(webgl.state.webglDomSkipped, true);
    const markers = webgl.page.querySelectorAll('[data-siglus-webgl-sprite]');
    assert.equal(markers.length, 60, `${kind} 60 markers`);
    for (const marker of markers) {
      assert.equal(marker.tagName, 'DIV');
      assert.equal(marker.children.length, 0);
      assert.equal(siglusHasWebGlSkippedGraphic(marker), true, 'fallback descriptor registered');
      assert.equal(marker.style.cssText, '', 'deferred: no marker cssText before fallback');
      assert.equal(
        Object.keys(marker.style).filter((key) => key !== 'cssText').length,
        0,
        'deferred: no marker styles before fallback',
      );
    }
    // Drastic reduction against DOM reference.
    assert.ok(
      webgl.counts.elements <= Math.ceil(dom.counts.elements / 2),
      `${kind} node count halved`,
    );
    assert.ok(
      webgl.counts.styleWrites < dom.counts.styleWrites / 100,
      `${kind} style writes collapsed`,
    );
  }
});

test('slice06 fallback: context-loss restore rebuilds the exact DOM-mode tree, styles, clips and animations', async (t) => {
  const harness = installDom(t);
  const scenes = sceneKinds();
  for (const [kind, makeObjects] of Object.entries(scenes)) {
    const objects = makeObjects();
    const dom = await buildPage(harness, objects, false);
    const domSnapshots = dom.page.children.map(snapshotElement);

    const webgl = await buildPage(harness, objects, true);
    const initialMarkers = webgl.page.querySelectorAll('[data-siglus-webgl-sprite]');
    assert.equal(initialMarkers.length, 60, `${kind} markers before fallback`);
    assert.ok(webgl.counts.styleWrites <= 1, `${kind} build defers every style write`);

    // Context-loss/failure presentation path: the visibility sync restores
    // every skipped marker synchronously before any paint is lost.
    webgl.state.webglPresented = true;
    webgl.state.webglFailed = true;
    harness.reset();
    syncWebGlDomVisibility(webgl.state, new Set());
    assert.equal(webgl.state.webglDomRestoredCount, 60, `${kind} restored count`);
    assert.equal(harness.drawImageCalls, 60, `${kind} fallback paint drawImage calls`);
    assert.equal(harness.putImageDataCalls, 0, `${kind} image-path graphics use drawImage`);
    for (const marker of initialMarkers) {
      assert.equal(siglusHasWebGlSkippedGraphic(marker), false, `${kind} descriptor consumed`);
      assert.equal(marker.dataset.siglusWebglRestored, '1');
      assert.equal(marker.style.display, '');
      const canvases = marker.querySelectorAll('canvas');
      assert.equal(canvases.length, 1, `${kind} marker painted a canvas`);
      assert.equal(canvases[0].width > 0 && canvases[0].height > 0, true);
    }
    const restoredSnapshots = webgl.page.children.map(snapshotElement);
    assert.deepEqual(restoredSnapshots, domSnapshots, `${kind} fallback DOM identical to DOM mode`);

    // Restoring twice is a no-op: descriptor/registration were consumed.
    const restoredAgain = siglusRestoreSkippedWebGlDom(webgl.state);
    assert.equal(restoredAgain, 0, `${kind} second restore no-op`);
  }
});

test('slice06 fallback descriptors: partial restore paints back with exact DOM styles for one sprite', async (t) => {
  const harness = installDom(t);
  const picture = makeGraphic(40, 48, 2);
  const object = makeSprite('solo', 0, {
    frames: [picture],
    x: 77,
    y: 88,
    center: [6, -4],
    centerRep: [2, 3],
    scale: [1250, 750],
    rotateZ: 450,
    colorProps: {bright: 30, dark: 12},
    blend: 2,
    clip: [1, 9, 7, 120, 140],
    sourceClipEnabled: true,
    sourceClipBounds: [1, 2, 30, 36],
  });
  const dom = await buildPage(harness, [object], false);
  const domSnapshot = snapshotElement(dom.page.children[0]);

  const webgl = await buildPage(harness, [object], true);
  const marker = webgl.page.querySelector('[data-siglus-webgl-sprite]');
  assert.ok(marker);
  assert.equal(marker.style.cssText, '');
  assert.equal(Object.keys(marker.style).filter((key) => key !== 'cssText').length, 0);
  assert.equal(siglusHasWebGlSkippedGraphic(marker), true);
  // Marker stays in place until GL stops owning it.
  assert.deepEqual(
    webgl.page.children.map((child) => child.tagName),
    ['DIV'],
  );
  webgl.state.webglFailed = true;
  const restored = siglusRestoreSkippedWebGlDom(webgl.state);
  assert.equal(restored, 1);
  const restoredSnapshot = snapshotElement(webgl.page.children[0]);
  assert.deepEqual(restoredSnapshot, domSnapshot);
  assert.equal(webgl.page.children[0].dataset.siglusMasked, undefined);
  // Clip viewport was materialised lazily with the native stage-space clip.
  const viewport = webgl.page.children[0];
  assert.equal(viewport.dataset.siglusDstClip, '');
  assert.match(viewport.style.clipPath, /^inset\(/);
  assert.equal(viewport.querySelectorAll('[data-siglus-positioned]').length, 1);
});

test('slice06 position patch: GL markers keep the in-place move fast path and deferred update', async (t) => {
  const harness = installDom(t);
  const object = makeSprite('moving', 0, {
    frames: [makeGraphic(40, 48, 1)],
    x: 10,
    y: 20,
    center: [0, 0],
  });
  object.frames[0].x = 5;
  object.frames[0].centerX = 20;
  const webgl = await buildPage(harness, [object], true);
  const marker = webgl.page.querySelector('[data-siglus-webgl-sprite]');
  assert.ok(marker);
  assert.equal(marker.dataset.siglusPositioned, '');
  const target = webgl.state.positionTargets.get(marker);
  assert.ok(target, 'marker registered for in-place position patching');
  assert.equal(target.originX, -15, 'placement origin tracked for move updates');
  // Move the sprite via the real fast path (no page rebuild).
  const moving = target.object;
  moving.x = 50;
  const beforeElements = harness.counter.elements;
  const patched = siglusUpdateLayerObjectPositions(webgl.state, webgl.page, new Set([moving]));
  assert.equal(patched, true, 'GL marker is position-patchable in place');
  assert.equal(harness.counter.elements, beforeElements, 'no DOM rebuild on move');
  assert.equal(marker.style.left, '35px', 'left = x + placement.originX');
  // Fallback restores the moved position and the same wrapper contract.
  webgl.state.webglFailed = true;
  assert.equal(siglusRestoreSkippedWebGlDom(webgl.state), 1);
  const dom = await buildPage(harness, [moving], false);
  assert.deepEqual(snapshotElement(webgl.page.children[0]), snapshotElement(dom.page.children[0]));
});

test('slice06 markers: root slot tags and space-hide visibility defer cleanly and restore', async (t) => {
  const harness = installDom(t);
  const object = makeSprite('hidden_by_space', 0, {slotId: 12});
  const dom = await buildPage(harness, [object], false, {
    spaceHideIds: new Set([12]),
    messageDisplayed: false,
  });
  assert.equal(dom.page.children[0].style.visibility, 'hidden');
  const webgl = await buildPage(harness, [object], true, {
    spaceHideIds: new Set([12]),
    messageDisplayed: false,
  });
  const marker = webgl.page.querySelector('[data-siglus-webgl-sprite]');
  assert.equal(marker.dataset.siglusDrawOrder, '0');
  assert.equal(marker.dataset.siglusDrawLayer, '0');
  assert.equal(marker.dataset.siglusObjectId, '12');
  assert.equal(marker.dataset.siglusSpaceHide, '1');
  assert.equal(marker.style.visibility, undefined, 'visibility deferred while GL owns the sprite');
  webgl.state.webglFailed = true;
  assert.equal(siglusRestoreSkippedWebGlDom(webgl.state), 1);
  assert.equal(marker.style.visibility, 'hidden');
  assert.deepEqual(snapshotElement(webgl.page.children[0]), snapshotElement(dom.page.children[0]));
});

test('slice06 non-pure paths stay DOM-owned: system layer, failed presenter, buttons/text/movies', async (t) => {
  const harness = installDom(t);
  const objects = [
    makeSprite('hero', 0, {order: 0}),
    makeSprite('menu_btn', 1, {order: 1, button: {id: 3, group: 0}}),
    makeSprite('label', 2, {order: 2, text: {value: 'Hi', size: 20, bold: false, shadow: 0}}),
    makeSprite('film', 3, {
      order: 3,
      frames: [],
      movie: {width: 8, height: 8, connect() {}},
    }),
  ];
  const mixed = await buildPage(harness, objects, true);
  assert.equal(mixed.page.querySelectorAll('[data-siglus-webgl-sprite]').length, 3);
  assert.equal(mixed.page.querySelectorAll('[data-siglus-webgl-sprite="hero"]').length, 1);
  assert.equal(mixed.page.querySelectorAll('[data-siglus-webgl-sprite="menu_btn"]').length, 1);
  assert.equal(
    mixed.page.querySelectorAll('canvas').length,
    1,
    'only the non-GPU mock movie paints a DOM canvas',
  );
  assert.equal(mixed.page.querySelectorAll('button').length, 1);
  assert.equal(mixed.page.querySelectorAll('[data-siglus-object-text]').length, 1);

  // Failed presenter (context-loss window): no GL skip occurs; every sprite
  // paints its canvas directly, exactly like DOM mode.
  const failed = await buildPage(harness, [makeSprite('after_loss', 0)], true, {
    webglFailed: true,
  });
  assert.equal(failed.page.querySelectorAll('[data-siglus-webgl-sprite]').length, 0);
  assert.equal(failed.page.querySelectorAll('canvas').length, 1);
  assert.equal(failed.state.webglDomSkippedCount ?? 0, 0);

  // System layer is never GL-skipped even with a live presenter.
  const systemState = chooseState(harness, true, {});
  harness.reset();
  const systemPage = await siglusDrawObjects(
    systemState,
    [makeSprite('sysmsg', 0)],
    () => {},
    true,
    'system',
  );
  assert.equal(systemPage.querySelectorAll('[data-siglus-webgl-sprite]').length, 0);
  assert.equal(systemPage.querySelectorAll('canvas').length, 1);
  assert.equal(systemState.webglDomSkippedCount ?? 0, 0);
});

test('slice06 preload + drawObjects still decode missing frames once and cache them', async (t) => {
  const harness = installDom(t);
  const calls = [];
  const state = chooseState(harness, true, {
    objectGraphic: async (name, pattern) => {
      calls.push([name, pattern]);
      return makeGraphic(16, 16, pattern);
    },
  });
  const object = makeSprite('lazy', 0, {frames: [], pattern: 2});
  await siglusPreloadObjectGraphics(state, [object]);
  assert.deepEqual(calls, [['lazy', 2]]);
  assert.ok(object.frames[2]);
  harness.reset();
  const page = await siglusDrawObjects(state, [object], () => {});
  assert.deepEqual(calls, [['lazy', 2]], 'preloaded frame is reused');
  assert.equal(page.querySelectorAll('[data-siglus-webgl-sprite="lazy"]').length, 1);
  assert.equal(page.querySelectorAll('canvas').length, 0);
  assert.equal(harness.counter.styleWrites, 1);
});
