import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  SiglusDisplay,
  partitionSiglusHybridZOrder,
  siglusStageObjectHasVisualContent,
} from '../dist/engines/siglus/display.js';
import {partitionSiglusHybridZOrder as partitionDirect} from '../dist/engines/siglus/display-webgl.js';

/**
 * Phase 6 hybrid DOM/GL z-order barrier + composite capture parity.
 *
 * The GL canvas sits behind every DOM layer, so without a barrier a
 * low DOM-owned object (background movie, DOM text, DOM button,
 * unresolved GAN/mask) would paint over GL foreground sprites.
 * `partitionSiglusHybridZOrder` walks the stage in native draw
 * order (order, layer, slot — comparator 0x6143c0) and finds the
 * lowest visible DOM-owned object; GL sprites strictly below it
 * keep drawing in WebGL2, sprites at/above it fall back to DOM
 * canvases. Stage captures composite the GL snapshot beneath the
 * visible DOM layers, honoring the `[order, layer]` limit for both
 * surfaces. All graphics are synthetic pixel buffers behind a fake
 * DOM and a recording mock WebGL2 context; every timestamp comes
 * from injected clocks, never the wall clock (no exact-ms asserts).
 */
const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const optional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);

test('PE pin: blend setter 0x70e010 head (record +0x98 at 0x70e016)', {skip: optional}, () => {
  const bytes = fs.readFileSync(exe);
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
  );
  const image = PeImage.parse(bytes);
  const start = image.fileOffset(0x70e010 - Number(image.imageBase), 0x60);
  assert.equal(
    createHash('sha256')
      .update(bytes.subarray(start, start + 0x60))
      .digest('hex'),
    'bea9a6979ac61db527d044dced95bef88839665db3c9f1c56a732ff428e2394d',
  );
});

// --- Recording mock WebGL2 (trimmed copy of the integration harness) -----------

const GL_CONSTANTS = {
  VERTEX_SHADER: 0x8b31,
  FRAGMENT_SHADER: 0x8b30,
  COMPILE_STATUS: 0x8b81,
  LINK_STATUS: 0x8b82,
  ARRAY_BUFFER: 0x8892,
  ELEMENT_ARRAY_BUFFER: 0x8893,
  STATIC_DRAW: 0x88e4,
  DYNAMIC_DRAW: 0x88e8,
  FLOAT: 0x1406,
  UNSIGNED_INT: 0x1405,
  UNSIGNED_BYTE: 0x1401,
  TRIANGLES: 0x0004,
  TEXTURE0: 0x84c0,
  TEXTURE_2D: 0x0de1,
  RGBA8: 0x8058,
  RGBA: 0x1908,
  RED: 0x1903,
  TEXTURE_MIN_FILTER: 0x2801,
  TEXTURE_MAG_FILTER: 0x2800,
  TEXTURE_WRAP_S: 0x2802,
  TEXTURE_WRAP_T: 0x2803,
  NEAREST: 0x2600,
  LINEAR: 0x2601,
  CLAMP_TO_EDGE: 0x812f,
  FRAMEBUFFER: 0x8d40,
  COLOR_ATTACHMENT0: 0x8ce0,
  FRAMEBUFFER_COMPLETE: 0x8dcd,
  COLOR_BUFFER_BIT: 0x4000,
  SCISSOR_TEST: 0x0c11,
  BLEND: 0x0be2,
  MAX_TEXTURE_SIZE: 0x0d33,
  UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
  UNPACK_FLIP_Y_WEBGL: 0x9240,
  UNPACK_COLORSPACE_CONVERSION_WEBGL: 0x9243,
  UNPACK_ALIGNMENT: 0x0cf5,
  UNPACK_ROW_LENGTH: 0x0cf3,
  UNPACK_SKIP_PIXELS: 0x0cf4,
  UNPACK_SKIP_ROWS: 0x0cf6,
  PACK_ALIGNMENT: 0x0d05,
  NONE: 0,
};

class MockGl {
  constructor(canvas) {
    Object.assign(this, GL_CONSTANTS);
    this.canvas = canvas;
    this.drawingBufferWidth = canvas?.width || 800;
    this.drawingBufferHeight = canvas?.height || 600;
    this.contextLostFlag = false;
    this.nextId = 1;
    this.live = {
      shader: new Set(),
      program: new Set(),
      vao: new Set(),
      buffer: new Set(),
      texture: new Set(),
      framebuffer: new Set(),
    };
    this.deleted = {shader: [], program: [], vao: [], buffer: [], texture: [], framebuffer: []};
    this.draws = [];
    this.readPixelsCalls = 0;
    this.clears = 0;
    this.uniformValues = new Map();
    this.locationCache = new Map();
  }
  track(kind) {
    const object = {kind, id: this.nextId++};
    this.live[kind].add(object);
    return object;
  }
  deleteKind(kind, object) {
    if (!object) return;
    this.deleted[kind].push(object);
    if (!this.live[kind].has(object)) throw new Error(`mock GL: double delete of ${kind}`);
    this.live[kind].delete(object);
  }
  createShader(type) {
    return this.track('shader');
  }
  shaderSource() {}
  compileShader() {}
  getShaderParameter() {
    return true;
  }
  getShaderInfoLog() {
    return '';
  }
  deleteShader(shader) {
    this.deleteKind('shader', shader);
  }
  createProgram() {
    return this.track('program');
  }
  attachShader() {}
  linkProgram() {}
  getProgramParameter() {
    return true;
  }
  getProgramInfoLog() {
    return '';
  }
  deleteProgram(program) {
    this.deleteKind('program', program);
  }
  useProgram() {}
  getUniformLocation(_program, name) {
    if (!this.locationCache.has(name)) this.locationCache.set(name, {name});
    return this.locationCache.get(name);
  }
  uniform1i(loc, ...values) {
    this.uniformValues.set(loc?.name, values);
  }
  uniform1f(loc, ...values) {
    this.uniformValues.set(loc?.name, values);
  }
  uniform2f(loc, ...values) {
    this.uniformValues.set(loc?.name, values);
  }
  uniform3f(loc, ...values) {
    this.uniformValues.set(loc?.name, values);
  }
  uniform4f(loc, ...values) {
    this.uniformValues.set(loc?.name, values);
  }
  uniformMatrix4fv(loc, _transpose, values) {
    this.uniformValues.set(loc?.name, [...values]);
  }
  createVertexArray() {
    return this.track('vao');
  }
  bindVertexArray() {}
  deleteVertexArray(vao) {
    this.deleteKind('vao', vao);
  }
  createBuffer() {
    return this.track('buffer');
  }
  bindBuffer() {}
  bufferData() {}
  bufferSubData() {}
  deleteBuffer(buffer) {
    this.deleteKind('buffer', buffer);
  }
  enableVertexAttribArray() {}
  vertexAttribPointer() {}
  createTexture() {
    return this.track('texture');
  }
  bindTexture() {}
  texImage2D() {}
  texSubImage2D() {}
  texStorage2D() {}
  texParameteri() {}
  pixelStorei() {}
  deleteTexture(texture) {
    this.deleteKind('texture', texture);
  }
  createFramebuffer() {
    return this.track('framebuffer');
  }
  bindFramebuffer() {}
  framebufferTexture2D() {}
  checkFramebufferStatus() {
    return this.FRAMEBUFFER_COMPLETE;
  }
  deleteFramebuffer(framebuffer) {
    this.deleteKind('framebuffer', framebuffer);
  }
  activeTexture() {}
  enable() {}
  disable() {}
  blendFuncSeparate() {}
  blendEquationSeparate() {}
  scissor() {}
  viewport() {}
  clearColor() {}
  clear() {
    this.clears++;
  }
  drawElements(mode, count, type, offset) {
    this.draws.push({mode, count, type, offset});
  }
  readPixels(x, y, width, height, _format, _type, pixels) {
    this.readPixelsCalls++;
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const at = (row * width + col) * 4;
        pixels[at] = height - 1 - row;
        pixels[at + 1] = col % 256;
        pixels[at + 2] = 7;
        pixels[at + 3] = 255;
      }
    }
  }
  getParameter() {
    return 16384;
  }
  isContextLost() {
    return this.contextLostFlag;
  }
}

// --- Fake DOM with a recording 2D context (capture-order observable) ------------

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

function makeContext2d(canvas) {
  return {
    canvas,
    fillStyle: '',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    filter: 'none',
    drawImage(...args) {
      (canvas._drawImageSources ??= []).push(args[0]);
      canvas._drawImageCalls = (canvas._drawImageCalls ?? 0) + 1;
    },
    clearRect() {},
    fillRect() {},
    save() {},
    restore() {},
    translate() {},
    setTransform() {},
    transform() {},
    beginPath() {},
    rect() {},
    clip() {},
    createImageData(width, height) {
      return {width, height, data: new Uint8ClampedArray(width * height * 4)};
    },
    putImageData(image) {
      canvas._putImageData = image;
      canvas._putCalls = (canvas._putCalls ?? 0) + 1;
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

class FakeEl {
  constructor(tag = 'div', harness) {
    this.tagName = String(tag).toUpperCase();
    this._harness = harness;
    this.style = makeStyle();
    this.dataset = {};
    this.children = [];
    this._parent = null;
    this._root = false;
    this.ownerDocument = null;
    this._listeners = [];
    this.classList = {
      add: () => {},
      remove: () => {},
      toggle: () => {},
      contains: () => false,
    };
    this.width = 0;
    this.height = 0;
    this.hidden = false;
    this.inert = false;
    this.disabled = false;
    this.textContent = '';
  }
  get parentElement() {
    return this._parent;
  }
  get offsetWidth() {
    return this._offsetWidth ?? (this.tagName === 'CANVAS' ? this.width : 0);
  }
  set offsetWidth(value) {
    this._offsetWidth = value;
  }
  get offsetHeight() {
    return this._offsetHeight ?? (this.tagName === 'CANVAS' ? this.height : 0);
  }
  set offsetHeight(value) {
    this._offsetHeight = value;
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
  append(...nodes) {
    for (const node of nodes.flat()) {
      if (!node || typeof node !== 'object') continue;
      if (node.isFragment) {
        for (const child of [...node.children]) {
          child.remove?.();
          child._parent = this;
          this.children.push(child);
        }
        node.children = [];
        continue;
      }
      node.remove?.();
      node._parent = this;
      this.children.push(node);
    }
  }
  appendChild(node) {
    this.append(node);
    return node;
  }
  insertBefore(node, ref) {
    node.remove?.();
    node._parent = this;
    const index = ref ? this.children.indexOf(ref) : -1;
    if (index < 0) this.children.push(node);
    else this.children.splice(index, 0, node);
    return node;
  }
  after(...nodes) {
    if (!this._parent) return;
    for (const node of nodes.flat()) {
      node.remove?.();
      node._parent = this._parent;
      const index = this._parent.children.indexOf(this);
      this._parent.children.splice(index + 1, 0, node);
    }
  }
  replaceChildren(...nodes) {
    for (const child of [...this.children]) child._parent = null;
    this.children = [];
    this.append(...nodes);
  }
  remove() {
    if (!this._parent) return;
    const siblings = this._parent.children;
    const index = siblings.indexOf(this);
    if (index >= 0) siblings.splice(index, 1);
    this._parent = null;
  }
  setAttribute(key, value) {
    (this._attrs ??= {})[key] = String(value);
  }
  getAttribute(key) {
    return this._attrs?.[key] ?? null;
  }
  hasAttribute(key) {
    return key in (this._attrs ?? {});
  }
  toggleAttribute(key, force) {
    const present = this.hasAttribute(key);
    const next = force === undefined ? !present : Boolean(force);
    if (next) this.setAttribute(key, '');
    else delete this._attrs?.[key];
    return next;
  }
  addEventListener(type, fn, options) {
    this._listeners.push({type, fn, capture: Boolean(options?.capture)});
  }
  removeEventListener(type, fn) {
    this._listeners = this._listeners.filter((entry) => !(entry.type === type && entry.fn === fn));
  }
  focus() {}
  contains(node) {
    for (let at = node; at; at = at._parent) if (at === this) return true;
    return false;
  }
  getBoundingClientRect() {
    return {left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600};
  }
  getAnimations() {
    return [];
  }
  animate() {
    return {
      playState: 'finished',
      finished: Promise.resolve(),
      currentTime: 0,
      cancel() {},
      pause() {},
      play() {},
    };
  }
  querySelectorAll(selector) {
    const match = /^\[data-([\w-]+)(?:="([^"]*)")?\]$/.exec(selector.trim());
    const found = [];
    const visit = (el) => {
      for (const child of el.children) {
        if (match) {
          const camel = match[1].replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
          if (
            camel in child.dataset &&
            (match[2] === undefined || child.dataset[camel] === match[2])
          )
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
    this._harness.getContextTypes.push(type);
    if (type === 'webgl2') {
      if (!this._harness.glAvailable) return null;
      this._gl ??= new MockGl(this);
      this._harness.glInstances.push(this._gl);
      return this._gl;
    }
    if (type === '2d') {
      this._ctx2d ??= makeContext2d(this);
      return this._ctx2d;
    }
    return null;
  }
  toDataURL() {
    return 'data:image/png;base64,FAKE';
  }
  toBlob(callback) {
    callback(new Blob(['fake-png'], {type: 'image/png'}));
  }
}

class FakeButtonEl extends FakeEl {
  constructor(harness) {
    super('button', harness);
  }
}

class FakeCanvasEl extends FakeEl {
  constructor(harness) {
    super('canvas', harness);
  }
}

class FakeDOMMatrixReadOnly {
  constructor() {
    this.a = 1;
    this.b = 0;
    this.c = 0;
    this.d = 1;
  }
}

class FakeDOMRect {
  constructor(x = 0, y = 0, width = 0, height = 0) {
    this.x = x;
    this.y = y;
    this.width = width;
    this.height = height;
    this.left = x;
    this.top = y;
    this.right = x + width;
    this.bottom = y + height;
  }
}

function fakeComputedStyle(element) {
  const style = element.style ?? {};
  return {
    display: element.hidden ? 'none' : (style.display ?? ''),
    visibility: style.visibility ?? 'visible',
    opacity: style.opacity === undefined || style.opacity === '' ? '1' : String(style.opacity),
    mixBlendMode: style.mixBlendMode ?? 'normal',
    filter: style.filter ?? 'none',
    backgroundColor: 'rgba(0, 0, 0, 0)',
    clipPath: style.clipPath ?? 'none',
    overflow: style.overflow ?? 'visible',
    zIndex: style.zIndex ?? 'auto',
    rotate: style.rotate ?? 'none',
    scale: style.scale ?? 'none',
    transform: style.transform ?? 'none',
  };
}

function installFakeDom({glAvailable = true} = {}) {
  const harness = {glAvailable, glInstances: [], getContextTypes: []};
  harness.prevGlobals = {
    HTMLElement: globalThis.HTMLElement,
    HTMLButtonElement: globalThis.HTMLButtonElement,
    HTMLCanvasElement: globalThis.HTMLCanvasElement,
    HTMLDivElement: globalThis.HTMLDivElement,
    DOMRect: globalThis.DOMRect,
    DOMMatrixReadOnly: globalThis.DOMMatrixReadOnly,
    getComputedStyle: globalThis.getComputedStyle,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };
  globalThis.HTMLElement = FakeEl;
  globalThis.HTMLButtonElement = FakeButtonEl;
  globalThis.HTMLCanvasElement = FakeCanvasEl;
  globalThis.HTMLDivElement = FakeEl;
  globalThis.DOMRect = FakeDOMRect;
  globalThis.DOMMatrixReadOnly = FakeDOMMatrixReadOnly;
  globalThis.getComputedStyle = fakeComputedStyle;
  if (typeof globalThis.requestAnimationFrame !== 'function') {
    let nextFrameId = 1;
    globalThis.requestAnimationFrame = () => nextFrameId++;
  }
  if (typeof globalThis.cancelAnimationFrame !== 'function') {
    globalThis.cancelAnimationFrame = () => {};
  }
  const fakeWin = {
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({matches: false, addEventListener() {}, removeEventListener() {}}),
    innerWidth: 800,
    innerHeight: 600,
    devicePixelRatio: 1,
    screen: {width: 1920, height: 1080},
  };
  const fakeDoc = {
    createElement: (tag) => {
      const el =
        tag === 'button'
          ? new FakeButtonEl(harness)
          : tag === 'canvas'
            ? new FakeCanvasEl(harness)
            : new FakeEl(tag, harness);
      el.ownerDocument = fakeDoc;
      return el;
    },
    createElementNS: (_ns, tag) => {
      const el = new FakeEl(tag, harness);
      el.ownerDocument = fakeDoc;
      return el;
    },
    createDocumentFragment: () => {
      const fragment = new FakeEl('#document-fragment', harness);
      fragment.isFragment = true;
      fragment.ownerDocument = fakeDoc;
      return fragment;
    },
    head: null,
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
    defaultView: fakeWin,
    activeElement: null,
    hasFocus: () => true,
    getSelection: () => null,
    fonts: {delete() {}, add() {}},
  };
  fakeDoc.head = new FakeEl('head', harness);
  fakeDoc.head.ownerDocument = fakeDoc;
  harness.fakeDoc = fakeDoc;
  harness.fakeWin = fakeWin;
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = fakeDoc;
  globalThis.window = fakeWin;
  harness.restore = () => {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    for (const [key, value] of Object.entries(harness.prevGlobals)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  };
  return harness;
}

function makeGraphic(width = 4, height = 4, fill = 255) {
  return {
    image: {width, height},
    width,
    height,
    x: 0,
    y: 0,
    centerX: 0,
    centerY: 0,
    pixels: new Uint8ClampedArray(width * height * 4).fill(fill),
  };
}

function makeSprite(name, graphic, extra = {}) {
  return {
    name,
    type: 0,
    frames: [graphic],
    x: 10,
    y: 20,
    visible: true,
    pattern: 0,
    layer: 0,
    order: 0,
    ...extra,
  };
}

function makeDisplay(harness, {config = new Map(), files = new Map(), options} = {}) {
  const root = harness.fakeDoc.createElement('div');
  root._root = true;
  const display = new SiglusDisplay(
    root,
    files,
    config,
    800,
    600,
    new AbortController().signal,
    () => {},
    {root, changed() {}, report() {}},
    () => {},
    () => false,
    undefined,
    undefined,
    undefined,
    options,
  );
  return {display, root};
}

function makeWebGlDisplay(t, harness, now = 1000, config) {
  const {display} = makeDisplay(harness, {
    config,
    options: {compositorMode: 'webgl2', now: () => now},
  });
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  assert.equal(display.resolvedCompositorMode, 'webgl2');
  return display;
}

function markedSprites(display) {
  return display.stage.querySelectorAll('[data-siglus-webgl-sprite]');
}

function findCanvases(root) {
  const found = [];
  const visit = (el) => {
    for (const child of el?.children ?? []) {
      if (child.tagName === 'CANVAS') found.push(child);
      visit(child);
    }
  };
  visit(root);
  return found;
}

function captureStageOf(display, x = 0, y = 0, limit) {
  // `captureStage` is a TS-private method; the runtime property is
  // the seam display-graphics.ts itself calls through.
  return display.captureStage(x, y, limit);
}

const isGlOwned = (object) => !object.movie && !object.text && object.button === undefined;

// --- partitionSiglusHybridZOrder (pure classifier) ------------------------------

test('partition: same export from display.js and display-webgl.js', () => {
  assert.equal(partitionSiglusHybridZOrder, partitionDirect);
  assert.equal(typeof siglusStageObjectHasVisualContent, 'function');
});

test('partition: pure GL scene has no barrier and every sprite is GL-safe', () => {
  const a = makeSprite('a', makeGraphic(), {order: 2});
  const b = makeSprite('b', makeGraphic(), {order: 1});
  const partition = partitionSiglusHybridZOrder([a, b], isGlOwned);
  assert.equal(partition.hasBarrier, false);
  assert.equal(partition.barrier, undefined);
  assert.equal(partition.barrierIndex, -1);
  assert.deepEqual(partition.ordered, [b, a], 'native draw order, not input order');
  assert.deepEqual(partition.glBelowBarrier, [b, a]);
  assert.deepEqual(partition.glAtOrAboveBarrier, []);
  assert.deepEqual(partition.domOwned, []);
});

test('partition: DOM button above GL sprites needs no fallback', () => {
  const low = makeSprite('low', makeGraphic(), {order: 0});
  const mid = makeSprite('mid', makeGraphic(), {order: 5, layer: 1});
  const button = makeSprite('menu_btn', makeGraphic(), {
    order: 10,
    button: {id: 3, group: 0},
  });
  const partition = partitionSiglusHybridZOrder([button, mid, low], isGlOwned);
  assert.deepEqual([...partition.barrier], [10, 0]);
  assert.equal(partition.barrierIndex, 2);
  assert.deepEqual(partition.ordered, [low, mid, button]);
  assert.deepEqual(partition.glBelowBarrier, [low, mid]);
  assert.deepEqual(partition.glAtOrAboveBarrier, []);
  assert.deepEqual(partition.domOwned, [button]);
});

test('partition: DOM movie below a GL foreground sprite triggers the barrier', () => {
  const behind = makeSprite('behind', makeGraphic(), {order: 0, layer: 0});
  const movie = makeSprite('film', makeGraphic(), {
    order: 0,
    layer: 1,
    frames: [],
    movie: {width: 4, height: 4},
  });
  const hero = makeSprite('hero', makeGraphic(), {order: 0, layer: 2});
  const partition = partitionSiglusHybridZOrder([hero, movie, behind], isGlOwned);
  assert.deepEqual([...partition.barrier], [0, 1]);
  assert.deepEqual(partition.ordered, [behind, movie, hero], 'exact native z-order');
  assert.deepEqual(partition.glBelowBarrier, [behind]);
  assert.deepEqual(partition.glAtOrAboveBarrier, [hero]);
  assert.deepEqual(partition.domOwned, [movie]);
});

test('partition: DOM text below GL falls back; same-tuple GL sprite is conservative', () => {
  const text = makeSprite('label', makeGraphic(), {
    order: 1,
    layer: 1,
    text: {value: 'hi', size: 20, bold: false, shadow: 0},
  });
  // Same (order, layer) as the text object but an earlier slot: the
  // tuple arm keeps it DOM-fallback (DOM always paints above GL).
  const tie = makeSprite('tie', makeGraphic(), {order: 1, layer: 1});
  const fore = makeSprite('fore', makeGraphic(), {order: 2});
  const partition = partitionSiglusHybridZOrder([tie, text, fore], isGlOwned);
  assert.deepEqual([...partition.barrier], [1, 1]);
  assert.deepEqual(partition.glBelowBarrier, []);
  assert.deepEqual(partition.glAtOrAboveBarrier, [tie, fore]);
});

test('partition: invisible objects and empty wrappers never set the barrier', () => {
  const hiddenMovie = makeSprite('film', makeGraphic(), {
    order: 0,
    visible: false,
    frames: [],
    movie: {width: 4, height: 4},
  });
  const hero = makeSprite('hero', makeGraphic(), {order: 5});
  const hiddenSprite = makeSprite('ghost', makeGraphic(), {order: 9, visible: false});
  const wrapper = makeSprite('', undefined, {order: 1, frames: [], children: new Map()});
  const partition = partitionSiglusHybridZOrder(
    [hero, hiddenMovie, hiddenSprite, wrapper],
    isGlOwned,
  );
  assert.equal(partition.hasBarrier, false, 'no visible DOM layer, no barrier');
  assert.deepEqual(partition.ordered, [wrapper, hero]);
  assert.deepEqual(partition.glBelowBarrier, [wrapper, hero]);
  assert.equal(siglusStageObjectHasVisualContent(wrapper), false);
  assert.equal(siglusStageObjectHasVisualContent(hiddenMovie), false);
  assert.equal(siglusStageObjectHasVisualContent(hero), true);
});

test('partition: nested subtree behind a DOM root falls back as a unit', () => {
  const child = makeSprite('kid', makeGraphic(), {order: 0});
  const parent = makeSprite('parent', makeGraphic(), {
    order: 10,
    children: new Map([[0, child]]),
  });
  const movie = makeSprite('film', makeGraphic(), {
    order: 0,
    frames: [],
    movie: {width: 4, height: 4},
  });
  const partition = partitionSiglusHybridZOrder([parent, movie], isGlOwned);
  assert.deepEqual(partition.ordered, [movie, parent, child]);
  assert.deepEqual(
    partition.entries.map((entry) => entry.depth),
    [0, 0, 1],
  );
  assert.deepEqual(partition.glAtOrAboveBarrier, [parent, child]);
  assert.deepEqual(partition.glBelowBarrier, []);
});

test('partition: GL parent below its DOM child stays GL, child is the barrier', () => {
  const textChild = makeSprite('caption', makeGraphic(), {
    order: 3,
    text: {value: 'x', size: 12, bold: false, shadow: 0},
  });
  const parent = makeSprite('parent', makeGraphic(), {
    order: 0,
    children: new Map([[4, textChild]]),
  });
  const partition = partitionSiglusHybridZOrder([parent], isGlOwned);
  assert.deepEqual([...partition.barrier], [3, 0]);
  assert.deepEqual(partition.glBelowBarrier, [parent]);
  assert.deepEqual(partition.glAtOrAboveBarrier, []);
  assert.deepEqual(partition.domOwned, [textChild]);
});

test('partition: slot-keyed map input uses slot as the final tie-break', () => {
  const first = makeSprite('first', makeGraphic(), {order: 0});
  const second = makeSprite('second', makeGraphic(), {order: 0});
  const movie = makeSprite('film', makeGraphic(), {
    order: 0,
    frames: [],
    movie: {width: 4, height: 4},
  });
  const partition = partitionSiglusHybridZOrder(
    new Map([
      [7, second],
      [9, movie],
      [3, first],
    ]),
    isGlOwned,
  );
  assert.deepEqual(partition.ordered, [first, second, movie]);
  assert.deepEqual(
    partition.entries.map((entry) => entry.slotId),
    [3, 7, 9],
  );
});

test('partition: structural default classifier without a callback', () => {
  const movie = makeSprite('film', makeGraphic(), {
    order: 0,
    frames: [],
    movie: {width: 4, height: 4},
  });
  const hero = makeSprite('hero', makeGraphic(), {order: 1});
  const partition = partitionSiglusHybridZOrder([hero, movie]);
  assert.deepEqual([...partition.barrier], [0, 0]);
  assert.deepEqual(partition.glAtOrAboveBarrier, [hero]);
});

// --- Live presenter barrier -------------------------------------------------------

test('webgl2 show(): pure GL scene reports no barrier and hides the placeholder', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const display = makeWebGlDisplay(t, harness, 1000);
  const hero = makeSprite('hero', makeGraphic(), {order: 0});
  await display.show([hero], 0, () => {});
  const stats = display.compositorStats();
  assert.equal(stats.hybridBarrier, undefined);
  assert.equal(stats.hybridDomFallbackSprites, 0);
  const sprites = markedSprites(display);
  assert.equal(sprites.length, 1);
  assert.equal(sprites[0].style.display, 'none', 'GL draws the only sprite');
  assert.ok(harness.glInstances[0].draws.length >= 1);
});

test('webgl2 show(): GPU button above GL sprites renders both on GPU with zero barrier', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const display = makeWebGlDisplay(t, harness, 2000);
  const hero = makeSprite('hero', makeGraphic(), {order: 0});
  const button = makeSprite('menu_btn', makeGraphic(), {
    order: 10,
    button: {id: 3, group: 0},
  });
  await display.show([button, hero], 0, () => {});
  const stats = display.compositorStats();
  assert.equal(stats.hybridBarrier, undefined, 'GPU-owned button forms no hybrid barrier');
  assert.equal(stats.hybridDomFallbackSprites, 0, 'no fallback needed');
  const sprites = markedSprites(display);
  assert.equal(sprites.length, 2);
  assert.equal(sprites[0].style.display, 'none', 'hero GL-drawn and hidden');
  assert.equal(sprites[1].style.display, 'none', 'button visual placeholder GL-drawn and hidden');
  assert.equal(findCanvases(display.objectLayer).length, 0, 'no redundant DOM canvases painted');
  const buttons = display.stage.querySelectorAll('[data-siglus-button]');
  assert.equal(buttons.length, 1);
  assert.notEqual(buttons[0].style.display, 'none', 'interactive button element stays visible');
});

test('webgl2 show(): background movie forces the foreground character to DOM', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const display = makeWebGlDisplay(t, harness, 3000);
  let connectedCanvas;
  const movie = {
    width: 4,
    height: 4,
    connect(canvas) {
      connectedCanvas = canvas;
    },
  };
  const film = makeSprite('film', makeGraphic(), {
    order: 0,
    frames: [],
    movie,
    movieMeta: {loop: false, autoFree: false, readyOnly: true},
  });
  const hero = makeSprite('hero', makeGraphic(), {order: 10});
  await display.show([hero, film], 0, () => {});
  const stats = display.compositorStats();
  assert.deepEqual([...stats.hybridBarrier], [0, 0]);
  assert.equal(stats.hybridDomFallbackSprites, 1, 'hero fell back to DOM');
  assert.ok(connectedCanvas, 'movie canvas connected');
  // Neither the movie nor the (fallback) hero draws through GL.
  assert.equal(harness.glInstances[0].draws.length, 0, 'no GL draws above the barrier');
  const sprites = markedSprites(display);
  assert.equal(
    sprites.filter((sprite) => sprite.dataset.siglusWebglSprite === 'hero').length,
    0,
    'hero builds a real DOM canvas, not a GL placeholder',
  );
  const canvases = findCanvases(display.objectLayer);
  assert.equal(canvases.length, 2, 'movie canvas + hero DOM canvas');
  assert.ok(canvases.includes(connectedCanvas));
  const heroCanvas = canvases.find((canvas) => canvas !== connectedCanvas);
  assert.ok(heroCanvas, 'hero painted in the DOM layer above the movie');
});

test('webgl2 show(): stage text rasterizes onto GPU with zero barrier', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const display = makeWebGlDisplay(t, harness, 4000);
  const label = makeSprite('label', makeGraphic(), {
    order: 0,
    text: {value: 'Hello', size: 24, bold: false, shadow: 0},
  });
  const hero = makeSprite('hero', makeGraphic(), {order: 5});
  await display.show([hero, label], 0, () => {});
  const stats = display.compositorStats();
  assert.equal(stats.hybridBarrier, undefined, 'rasterized stage text forms no barrier');
  assert.equal(stats.hybridDomFallbackSprites, 0);
  assert.ok(harness.glInstances[0].draws.length >= 1, 'text + hero both draw in WebGL2');
  const texts = display.stage.querySelectorAll('[data-siglus-object-text]');
  assert.equal(texts.length, 1);
  assert.equal(markedSprites(display).length, 2, 'text + hero both carry GL placeholders');
  assert.equal(findCanvases(display.objectLayer).length, 0, 'zero DOM fallback canvases painted');
});

// --- Composite capture --------------------------------------------------------------

test('capture: pure GL scene returns the GL snapshot canvas directly', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const display = makeWebGlDisplay(t, harness, 5000);
  const hero = makeSprite('hero', makeGraphic(), {order: 0});
  await display.show([hero], 0, () => {});
  const gl = harness.glInstances[0];
  const before = gl.readPixelsCalls;
  const capture = captureStageOf(display);
  assert.ok(capture);
  assert.ok(gl.readPixelsCalls > before, 'snapshot read GL pixels');
  assert.ok((capture._putCalls ?? 0) >= 1, 'captureCanvas painted the snapshot');
  assert.deepEqual(capture._drawImageSources ?? [], [], 'no DOM compositing happened');
});

test('capture: GL sprite under a DOM overlay composites GL beneath the overlay', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const display = makeWebGlDisplay(t, harness, 6000);
  const hero = makeSprite('hero', makeGraphic(), {order: 0});
  let movieCanvas;
  const domMovie = makeSprite('dom_film', makeGraphic(), {
    order: 10,
    frames: [],
    movie: {
      width: 4,
      height: 4,
      connect(canvas) {
        movieCanvas = canvas;
      },
    },
  });
  await display.show([hero, domMovie], 0, () => {});
  assert.ok(movieCanvas);
  const gl = harness.glInstances[0];
  const before = gl.readPixelsCalls;
  const capture = captureStageOf(display);
  assert.ok(capture);
  assert.ok(gl.readPixelsCalls > before, 'composite read the GL snapshot as its base');
  const sources = capture._drawImageSources ?? [];
  const snapshotIndex = sources.findIndex((source) => (source._putCalls ?? 0) >= 1);
  const overlayIndex = sources.indexOf(movieCanvas);
  assert.ok(snapshotIndex >= 0, 'GL snapshot drawn into the capture');
  assert.ok(overlayIndex > snapshotIndex, 'DOM overlay drawn above the GL base');
});

test('capture: limit filters both the GL base and the DOM overlays', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const display = makeWebGlDisplay(t, harness, 7000);
  const low = makeSprite('low', makeGraphic(), {order: 0});
  let barrierCanvas;
  const domBarrier = makeSprite('dom_barrier', makeGraphic(), {
    order: 5,
    frames: [],
    movie: {
      width: 4,
      height: 4,
      connect(canvas) {
        barrierCanvas = canvas;
      },
    },
  });
  const high = makeSprite('high', makeGraphic(), {order: 10});
  await display.show([low, domBarrier, high], 0, () => {});
  const stats = display.compositorStats();
  assert.deepEqual([...stats.hybridBarrier], [5, 0]);
  assert.equal(stats.hybridDomFallbackSprites, 1, 'high fell back to DOM (barrier is the DOM overlay)');
  const highCanvas = findCanvases(display.objectLayer).find(
    (canvas) => canvas !== barrierCanvas && canvas._harness === harness,
  );
  // The DOM-fallback hero canvas is the only non-overlay canvas in the layer.
  const domCanvases = findCanvases(display.objectLayer);
  assert.equal(domCanvases.length, 2, 'DOM overlay canvas + fallback high canvas');
  const fallbackCanvas = domCanvases.find((canvas) => canvas !== barrierCanvas);
  assert.ok(fallbackCanvas);
  assert.ok(highCanvas === undefined || highCanvas === fallbackCanvas);

  const quadsDrawn = () => display.webGlCompositor.stats.quadsDrawn;

  // Limit [5, 0]: GL base renders `low` only (filtered render 1 quad +
  // live-frame restore 1 quad), DOM draws the overlay, excludes `high`.
  const beforeA = quadsDrawn();
  const captureA = captureStageOf(display, 0, 0, [5, 0]);
  assert.equal(quadsDrawn() - beforeA, 2, 'filtered GL render + restore render');
  const sourcesA = captureA._drawImageSources ?? [];
  assert.ok(
    sourcesA.some((source) => (source._putCalls ?? 0) >= 1),
    'GL base present',
  );
  assert.ok(sourcesA.includes(barrierCanvas), 'overlay at the limit is included');
  assert.ok(!sourcesA.includes(fallbackCanvas), 'sprite above the limit is excluded');

  // Limit below every object: GL base renders nothing for the capture
  // (filtered render 0 quads + restore 1 quad), no DOM overlay drawn.
  const beforeB = quadsDrawn();
  const captureB = captureStageOf(display, 0, 0, [0, -1]);
  assert.equal(quadsDrawn() - beforeB, 1, 'empty filtered render + restore render');
  const sourcesB = captureB._drawImageSources ?? [];
  assert.ok(!sourcesB.includes(barrierCanvas), 'overlay above the limit is excluded');
  assert.ok(!sourcesB.includes(fallbackCanvas), 'fallback sprite above the limit is excluded');
});

test('capture: thumbnail composites through the same hybrid path', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const config = new Map([
    ['SAVE_THUMB.USE', '1'],
    ['SAVE_THUMB.SIZE', '200,150'],
    ['SAVE_THUMB.TYPE', '1'],
  ]);
  const display = makeWebGlDisplay(t, harness, 8000, config);
  const hero = makeSprite('hero', makeGraphic(), {order: 0});
  const button = makeSprite('menu_btn', makeGraphic(), {
    order: 10,
    button: {id: 3, group: 0},
  });
  await display.show([hero, button], 0, () => {});
  const gl = harness.glInstances[0];
  const before = gl.readPixelsCalls;
  const thumb = display.captureThumbnail();
  assert.equal(typeof thumb, 'string');
  assert.ok(thumb.startsWith('data:image/png'), thumb);
  assert.ok(gl.readPixelsCalls > before, 'thumbnail captured the GL base snapshot');
});

test('capture: capturePng honors limit and captureBmp wraps the composited PNG', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const display = makeWebGlDisplay(t, harness, 9000);
  const hero = makeSprite('hero', makeGraphic(), {order: 0});
  const button = makeSprite('menu_btn', makeGraphic(), {
    order: 10,
    button: {id: 3, group: 0},
  });
  await display.show([hero, button], 0, () => {});
  const gl = harness.glInstances[0];
  const before = gl.readPixelsCalls;
  const png = await display.capturePng(0, 0, {limit: [10, 0]});
  assert.ok(png instanceof Uint8Array && png.length > 0, 'PNG bytes produced');
  assert.ok(gl.readPixelsCalls > before, 'PNG capture composited the GL base');

  const previousCreateImageBitmap = globalThis.createImageBitmap;
  globalThis.createImageBitmap = async () => ({
    width: 4,
    height: 4,
    close() {},
  });
  t.after(() => {
    if (previousCreateImageBitmap === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = previousCreateImageBitmap;
  });
  const bmp = await display.captureBmp(png, [6, 7]);
  assert.equal(bmp[0], 0x42, 'BM magic');
  assert.equal(bmp[1], 0x4d, 'BM magic');
});

test('capture: during a DOM wipe the DOM page is captured, not the stale GL frame', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const display = makeWebGlDisplay(t, harness, 10000);
  const hero = makeSprite('hero', makeGraphic(), {order: 0});
  await display.show([hero], 0, () => {});
  display.wipe = {playState: 'running'};
  assert.equal(display.presentWebGlScene([hero]), true);
  assert.equal(display.webGlCanvas.style.display, 'none', 'GL canvas hidden during DOM wipe');
  const capture = captureStageOf(display);
  assert.ok(capture);
  const sources = capture._drawImageSources ?? [];
  assert.ok(sources.length >= 1, 'DOM sprite paint captured');
  assert.ok(
    sources.every((source) => !source._putCalls),
    'no GL snapshot base composited during the DOM wipe',
  );
});

test('capture: DOM mode keeps the legacy DOM-only capture order', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const {display} = makeDisplay(harness, {options: {compositorMode: 'dom'}});
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  const hero = makeSprite('hero', makeGraphic(), {order: 0});
  const button = makeSprite('menu_btn', makeGraphic(), {
    order: 10,
    button: {id: 3, group: 0},
  });
  await display.show([hero, button], 0, () => {});
  const buttonCanvas = findCanvases(display.stage.querySelectorAll('[data-siglus-button]')[0])[0];
  const heroCanvas = findCanvases(display.objectLayer).find((canvas) => canvas !== buttonCanvas);
  assert.ok(heroCanvas && buttonCanvas);
  const capture = captureStageOf(display);
  assert.ok(capture);
  const sources = capture._drawImageSources ?? [];
  assert.ok(sources.indexOf(heroCanvas) >= 0, 'hero canvas captured');
  assert.ok(sources.indexOf(buttonCanvas) > sources.indexOf(heroCanvas), 'button above hero');
  assert.ok(
    sources.every((source) => !source._putCalls),
    'no GL snapshot exists in DOM mode',
  );
});
