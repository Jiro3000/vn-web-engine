import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SiglusDisplay,
  siglusIsWebGlOwnedSprite,
  siglusWebGlDomSkipLive,
} from '../dist/engines/siglus/display.js';
import {siglusIsWebGlOwnedSprite as siglusIsWebGlOwnedSpriteDirect} from '../dist/engines/siglus/display-webgl.js';
import {siglusBackgroundLayer} from '../dist/engines/siglus/display-stage.js';

/**
 * Phase 6 DOM-skip contract: when a live WebGL2 presenter owns a plain
 * sprite (shared `siglusIsWebGlOwnedSprite` predicate, also gating the
 * presenter's texture draws), `siglusAppendObjects` must not create or
 * paint the sprite's 2D canvas — a lightweight marked placeholder
 * replaces it — and `siglusBackgroundLayer` must not paint the hidden
 * full-screen background canvas. Buttons, movies, text and
 * pattern-cycles stay fully DOM-owned. If the GL present fails
 * (context loss), the skipped placeholders are painted back so no
 * visual is ever lost, and later DOM builds stop skipping while the
 * presenter is in its failed state. All graphics are synthetic; the
 * 2D draw counters live on the fake DOM, never on displayed assets.
 */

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

// --- Fake DOM with 2D draw counters --------------------------------------------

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
  const harness = canvas._harness;
  return {
    canvas,
    fillStyle: '',
    drawImage() {
      harness.drawImageCalls++;
      canvas._drawImageCalls = (canvas._drawImageCalls ?? 0) + 1;
    },
    clearRect() {},
    fillRect() {},
    save() {},
    restore() {},
    translate() {},
    createImageData(width, height) {
      return {width, height, data: new Uint8ClampedArray(width * height * 4)};
    },
    putImageData(image) {
      harness.putImageDataCalls++;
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

function installFakeDom({glAvailable = true} = {}) {
  const harness = {
    glAvailable,
    glInstances: [],
    getContextTypes: [],
    drawImageCalls: 0,
    putImageDataCalls: 0,
  };
  harness.prevGlobals = {
    HTMLButtonElement: globalThis.HTMLButtonElement,
    HTMLCanvasElement: globalThis.HTMLCanvasElement,
    HTMLDivElement: globalThis.HTMLDivElement,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };
  globalThis.HTMLButtonElement = FakeButtonEl;
  globalThis.HTMLCanvasElement = FakeCanvasEl;
  globalThis.HTMLDivElement = FakeEl;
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

function makeWebGlDisplay(t, harness, now = 1000) {
  const {display} = makeDisplay(harness, {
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

// --- Predicate -------------------------------------------------------------------

test('siglusIsWebGlOwnedSprite: shared export and eligibility matrix', () => {
  assert.equal(siglusIsWebGlOwnedSprite, siglusIsWebGlOwnedSpriteDirect);
  const graphic = makeGraphic();
  const plain = () => makeSprite('hero', graphic);

  assert.equal(siglusIsWebGlOwnedSprite(plain(), graphic), true, 'plain sprite');
  assert.equal(siglusIsWebGlOwnedSprite(plain(), graphic, false), true);
  assert.equal(
    siglusIsWebGlOwnedSprite(plain(), graphic, true),
    true,
    'under a transformed parent is GL-owned (frame clock folds ancestors)',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(makeSprite('hero', graphic, {scale: [500, 500]}), graphic),
    true,
    'own transform is folded by the frame clock',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(makeSprite('btn', graphic, {button: {id: 1, group: 0}}), graphic),
    false,
    'buttons stay DOM-owned',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(makeSprite('mov', graphic, {movie: {width: 4, height: 4}}), graphic),
    false,
    'movies stay DOM-owned',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(
      makeSprite('txt', graphic, {text: {value: 'hi', size: 20, bold: false, shadow: 0}}),
      graphic,
    ),
    false,
    'text stays DOM-owned',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(
      makeSprite('cyc', graphic, {patternCycle: {count: 2, duration: 100, started: 0}}),
      graphic,
    ),
    false,
    'pattern cycles stay DOM-owned',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(
      makeSprite('step', graphic, {
        intEvents: new Map([
          [
            'ch:90',
            {
              mode: 0,
              from: 0,
              target: 1,
              duration: 100,
              delay: 0,
              easing: 0,
              started: 0,
              endAt: 100,
            },
          ],
        ]),
      }),
      graphic,
    ),
    false,
    'ch:90 step sequences stay DOM-owned',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(
      makeSprite('gan', graphic, {gan: {file: 'a.gan', loop: true}}),
      graphic,
    ),
    false,
    'GAN stays DOM-owned',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(makeSprite('msk', graphic, {mask: 1}), graphic),
    false,
    'masked sprites stay DOM-owned',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(makeSprite('hid', graphic, {visible: false}), graphic),
    false,
    'invisible sprites are not owned',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(makeSprite('', graphic), graphic),
    false,
    'unnamed sprites are not owned',
  );
  assert.equal(siglusIsWebGlOwnedSprite(plain(), undefined), false, 'missing frame');
  assert.equal(siglusIsWebGlOwnedSprite(plain(), null), false, 'null frame');
  assert.equal(siglusIsWebGlOwnedSprite(null, graphic), false, 'null object');
  assert.equal(
    siglusIsWebGlOwnedSprite(plain(), {width: 4, height: 4, x: 0, y: 0, centerX: 0, centerY: 0}),
    false,
    'frame without an image (movie-shaped) is not owned',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(plain(), makeGraphic(0, 0)),
    false,
    'zero-size frame cannot be uploaded',
  );

  const toned = () => makeSprite('tone', graphic, {tonecurveNo: 2});
  assert.equal(
    siglusIsWebGlOwnedSprite(toned(), graphic),
    false,
    'tone curve without confirmed availability stays DOM-owned',
  );
  assert.equal(siglusIsWebGlOwnedSprite(toned(), graphic, false, false), false);
  assert.equal(
    siglusIsWebGlOwnedSprite(toned(), graphic, false, true),
    true,
    'tone curve with an uploaded LUT is GL-owned',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(makeSprite('tone', graphic, {tonecurveNo: -1}), graphic),
    true,
    'tonecurveNo -1 means no curve',
  );
});

test('siglusWebGlDomSkipLive: presenter liveness gate', () => {
  assert.equal(siglusWebGlDomSkipLive({webglPresenter: {}}), true);
  assert.equal(siglusWebGlDomSkipLive({webglPresenter: {}, webglFailed: false}), true);
  assert.equal(siglusWebGlDomSkipLive({webglPresenter: {}, webglFailed: true}), false);
  assert.equal(siglusWebGlDomSkipLive({webglPresenter: {}, webglDisposed: true}), false);
  assert.equal(siglusWebGlDomSkipLive({}), false);
  assert.equal(siglusWebGlDomSkipLive({webglPresenter: null}), false);
  assert.equal(siglusWebGlDomSkipLive(null), false);
  assert.equal(siglusWebGlDomSkipLive(undefined), false);
});

// --- Sprite DOM skip ---------------------------------------------------------------

test('webgl2 show(): plain sprite builds no canvas and performs zero 2D draws', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const display = makeWebGlDisplay(t, harness, 1000);

  const object = makeSprite('hero', makeGraphic());
  const drawsBefore = harness.drawImageCalls;
  const putsBefore = harness.putImageDataCalls;
  await display.show([object], 0, () => {});

  assert.equal(harness.drawImageCalls, drawsBefore, 'no 2D drawImage for a GL-owned sprite');
  assert.equal(harness.putImageDataCalls, putsBefore, 'no 2D putImageData for a GL-owned sprite');
  assert.equal(
    findCanvases(display.objectLayer).length,
    0,
    'no canvas node is created for a GL-owned sprite',
  );
  const sprites = markedSprites(display);
  assert.equal(sprites.length, 1, 'a lightweight marked placeholder remains');
  assert.equal(sprites[0].tagName, 'DIV', 'placeholder is not a canvas');
  assert.equal(sprites[0].dataset.siglusWebglSprite, 'hero');
  assert.equal(sprites[0].style.display, 'none', 'placeholder hidden while GL draws');
  const stats = display.compositorStats();
  assert.equal(stats.presented, true);
  assert.ok(stats.skippedDomSprites >= 1, 'skip is counted in telemetry');
  assert.ok(harness.glInstances[0].draws.length >= 1, 'GL pass drew the sprite');
});

test('dom mode: plain sprite still paints its DOM canvas', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const {display} = makeDisplay(harness, {options: {compositorMode: 'dom'}});
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  const object = makeSprite('plain', makeGraphic());
  const drawsBefore = harness.drawImageCalls;
  await display.show([object], 0, () => {});
  assert.ok(harness.drawImageCalls > drawsBefore, 'DOM mode paints via drawImage');
  assert.equal(findCanvases(display.objectLayer).length, 1);
  assert.equal(markedSprites(display).length, 0);
});

test('webgl2 show(): button sprite renders via WebGL2 while keeping interactive DOM button', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const display = makeWebGlDisplay(t, harness, 2000);

  const object = makeSprite('menu_btn', makeGraphic(), {button: {id: 3, group: 0}});
  const drawsBefore = harness.drawImageCalls;
  await display.show([object], 0, () => {});

  const buttons = display.stage.querySelectorAll('[data-siglus-button]');
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].tagName, 'BUTTON');
  assert.equal(findCanvases(buttons[0]).length, 0, 'button skips redundant 2D canvas paint');
  assert.equal(harness.drawImageCalls, drawsBefore, 'no 2D button canvas paint while GL owns it');
  assert.equal(markedSprites(display).length, 1, 'button inner placeholder is GL-marked');
  assert.equal(markedSprites(display)[0].style.display, 'none', 'placeholder hidden while GL draws');
  assert.notEqual(buttons[0].style.display, 'none', 'interactive button element stays visible');
});

test('webgl2 show(): text object rasterizes onto GPU texture with lightweight DOM placeholder', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const display = makeWebGlDisplay(t, harness, 3000);

  const object = makeSprite('label', makeGraphic(), {
    text: {value: 'Hello', size: 24, bold: false, shadow: 0},
  });
  await display.show([object], 0, () => {});

  const texts = display.stage.querySelectorAll('[data-siglus-object-text]');
  assert.equal(texts.length, 1);
  assert.equal(markedSprites(display).length, 1, 'text placeholder is GL-marked');
  assert.equal(markedSprites(display)[0].style.display, 'none', 'text placeholder hidden while GL draws');
});

test('webgl2 show(): movie object still connects a DOM canvas', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const display = makeWebGlDisplay(t, harness, 4000);

  let connectedCanvas;
  const movie = {
    width: 4,
    height: 4,
    connect(canvas) {
      connectedCanvas = canvas;
    },
  };
  const object = makeSprite('film', makeGraphic(), {
    frames: [],
    movie,
    movieMeta: {loop: false, autoFree: false, readyOnly: true},
  });
  await display.show([object], 0, () => {});

  assert.ok(connectedCanvas, 'movie.connect received a canvas');
  assert.equal(findCanvases(display.objectLayer).length, 1);
  assert.equal(findCanvases(display.objectLayer)[0], connectedCanvas);
  assert.equal(markedSprites(display).length, 0, 'movies are never GL-skipped');
});

test('webgl2 mode: system-layer plain sprite still paints its DOM canvas', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const display = makeWebGlDisplay(t, harness, 4500);

  const object = makeSprite('sysmsg', makeGraphic());
  const drawsBefore = harness.drawImageCalls;
  await display.showSystemObjects([object], () => {});

  assert.ok(harness.drawImageCalls > drawsBefore, 'system-layer paint still draws in 2D');
  assert.equal(findCanvases(display.systemLayer).length, 1);
  assert.equal(
    display.systemLayer.querySelectorAll('[data-siglus-webgl-sprite]').length,
    0,
    'system layer is never GL-skipped',
  );
});

test('webgl2 show(): pattern-cycle sprite keeps its DOM canvases', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const display = makeWebGlDisplay(t, harness, 5000);

  const graphic = makeGraphic();
  const object = makeSprite('cycling', graphic, {
    frames: [graphic, graphic],
    patternCycle: {count: 2, duration: 100, started: performance.now()},
  });
  const drawsBefore = harness.drawImageCalls;
  await display.show([object], 0, () => {});

  assert.ok(harness.drawImageCalls > drawsBefore, 'pattern-cycle paint still draws in 2D');
  assert.ok(findCanvases(display.objectLayer).length >= 1, 'cycle canvases exist');
  assert.equal(markedSprites(display).length, 0, 'pattern-cycle canvases are not GL-marked');
});

test('webgl2 show(): child below a transformed parent is GL-owned with folded corners', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const display = makeWebGlDisplay(t, harness, 6000);

  const child = makeSprite('kid', makeGraphic());
  const parent = makeSprite('parent', makeGraphic(), {
    scale: [500, 1000],
    children: new Map([[0, child]]),
  });
  const drawsBefore = harness.drawImageCalls;
  await display.show([parent], 0, () => {});

  const sprites = markedSprites(display);
  assert.equal(sprites.length, 2, 'parent and child are both GL-owned');
  assert.deepEqual(
    sprites.map((sprite) => sprite.dataset.siglusWebglSprite).sort(),
    ['kid', 'parent'],
    'both hierarchy sprites carry the GL placeholder marker',
  );
  assert.ok(
    sprites.some((sprite) => sprite.dataset.siglusWebglSprite === 'parent'),
    'the transformed parent itself remains GL-owned',
  );
  assert.ok(
    sprites.some((sprite) => sprite.dataset.siglusWebglSprite === 'kid'),
    'the child below the scaled parent is GL-owned (folded, not DOM-painted)',
  );
  const canvases = findCanvases(display.objectLayer);
  assert.equal(canvases.length, 0, 'no DOM sprite canvas is painted for the folded child');
  assert.equal(harness.drawImageCalls - drawsBefore, 0, 'no 2D paint for parent or child');
});

// --- Background DOM skip (bare stage state) -----------------------------------------

function backgroundState(harness, overrides = {}) {
  let nodeCalls = 0;
  const state = {
    width: 800,
    height: 600,
    webglPresenter: {},
    webglDisposed: false,
    webglFailed: false,
    graphic: async () => makeGraphic(800, 600),
    node: () => {
      nodeCalls++;
      return harness.fakeDoc.createElement('canvas');
    },
    ...overrides,
  };
  return {state, nodeCalls: () => nodeCalls};
}

test('siglusBackgroundLayer: live presenter skips the background canvas paint', async (t) => {
  const harness = installFakeDom({glAvailable: false});
  t.after(() => harness.restore());
  const {state, nodeCalls} = backgroundState(harness);
  const layer = await siglusBackgroundLayer(state, {name: 'bg'}, 0);
  assert.equal(nodeCalls(), 0, 'no canvas is created/painted');
  assert.equal(layer.children.length, 1);
  const placeholder = layer.children[0];
  assert.equal(placeholder.tagName, 'DIV');
  assert.equal(placeholder.dataset.siglusWebglBackground, '');
  assert.equal(state.webglDomSkippedCount, 1);
});

test('siglusBackgroundLayer: wipe, pan, failed presenter and DOM mode keep the paint', async (t) => {
  const harness = installFakeDom({glAvailable: false});
  t.after(() => harness.restore());

  // A DOM wipe/fade currently owns the transition: paint the canvas.
  {
    const {state, nodeCalls} = backgroundState(harness);
    const layer = await siglusBackgroundLayer(state, {name: 'bg'}, 500);
    assert.equal(nodeCalls(), 1, 'duration > 0 paints');
    assert.equal(layer.children[0].tagName, 'CANVAS');
    assert.equal(layer.children[0].dataset.siglusWebglBackground, '');
  }
  // A pan is not modelled by the GL background quad: paint the canvas.
  {
    const {state, nodeCalls} = backgroundState(harness);
    const layer = await siglusBackgroundLayer(
      state,
      {name: 'bg', pan: {from: [0, 0], to: [40, 0], time: 100}},
      0,
    );
    assert.equal(nodeCalls(), 1, 'pan paints');
    assert.equal(layer.children[0].tagName, 'CANVAS');
  }
  // Failed-fallback presenter: never skip.
  {
    const {state, nodeCalls} = backgroundState(harness, {webglFailed: true});
    await siglusBackgroundLayer(state, {name: 'bg'}, 0);
    assert.equal(nodeCalls(), 1, 'failed presenter paints');
  }
  // Disposed presenter: never skip.
  {
    const {state, nodeCalls} = backgroundState(harness, {webglDisposed: true});
    await siglusBackgroundLayer(state, {name: 'bg'}, 0);
    assert.equal(nodeCalls(), 1, 'disposed presenter paints');
  }
  // No presenter at all (DOM mode): paint, and do not mark.
  {
    const {state, nodeCalls} = backgroundState(harness, {webglPresenter: undefined});
    const layer = await siglusBackgroundLayer(state, {name: 'bg'}, 0);
    assert.equal(nodeCalls(), 1, 'DOM mode paints');
    assert.equal(layer.children[0].dataset.siglusWebglBackground, undefined);
  }
});

// --- Context-loss / failure fallback --------------------------------------------------

test('context loss during present paints back every skipped sprite', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const display = makeWebGlDisplay(t, harness, 7000);

  const object = makeSprite('fragile', makeGraphic());
  await display.show([object], 0, () => {});
  assert.equal(findCanvases(display.objectLayer).length, 0, 'sprite paint was skipped');
  const placeholder = markedSprites(display)[0];
  assert.equal(placeholder.style.display, 'none');

  const gl = harness.glInstances[0];
  gl.contextLostFlag = true;
  const drawsBefore = harness.drawImageCalls;
  assert.equal(display.presentWebGlScene([object]), false);

  const stats = display.compositorStats();
  assert.equal(stats.presented, false);
  assert.equal(stats.failed, true);
  assert.ok(stats.presentFailures >= 1);
  assert.match(stats.fallbackReason, /webgl2 present failed/);
  assert.ok(stats.restoredDomSprites >= 1, 'restore is counted in telemetry');
  assert.equal(display.webGlCanvas.style.display, 'none', 'dead GL canvas is hidden');
  assert.equal(placeholder.style.display, '', 'placeholder is shown again');
  const restored = findCanvases(placeholder);
  assert.equal(restored.length, 1, 'a canvas was painted back into the placeholder');
  assert.ok(harness.drawImageCalls > drawsBefore, 'restore paints via 2D drawImage');
  assert.ok(findCanvases(display.objectLayer).length >= 1, 'visual is present in the DOM page');

  // While the presenter is failed, the next DOM build must not skip.
  const next = makeSprite('aftermath', makeGraphic());
  const drawsBeforeNext = harness.drawImageCalls;
  await display.show([next], 0, () => {});
  assert.ok(
    harness.drawImageCalls > drawsBeforeNext,
    'failed-state builds paint their canvases directly',
  );
  assert.equal(findCanvases(display.objectLayer).length, 1);
  assert.equal(markedSprites(display).length, 0, 'no GL placeholder while failed');
});

test('webglcontextlost event restores skipped placeholders without a present', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const display = makeWebGlDisplay(t, harness, 8000);

  const object = makeSprite('evicted', makeGraphic());
  await display.show([object], 0, () => {});
  const placeholder = markedSprites(display)[0];
  assert.equal(findCanvases(placeholder).length, 0);

  const lost = display.webGlCanvas._listeners.filter((entry) => entry.type === 'webglcontextlost');
  assert.ok(lost.length >= 1, 'a context-loss listener is registered on the GL canvas');
  // Our fallback listener registers after the cache/compositor ones
  // (presenter construction happens first); fire only that last one.
  lost.at(-1).fn({type: 'webglcontextlost'});

  assert.equal(display.compositorStats().presented, false);
  assert.equal(display.compositorStats().failed, true);
  assert.equal(placeholder.style.display, '');
  assert.equal(findCanvases(placeholder).length, 1, 'placeholder was painted on context loss');
  assert.equal(display.webGlCanvas.style.display, 'none');
});

test('active wipe restores the skipped paint; clearing the wipe re-hides it', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const display = makeWebGlDisplay(t, harness, 9000);

  const object = makeSprite('shaken', makeGraphic());
  await display.show([object], 0, () => {});
  const placeholder = markedSprites(display)[0];
  assert.equal(findCanvases(placeholder).length, 0, 'paint skipped while GL owns the sprite');

  display.wipe = {playState: 'running'};
  assert.equal(display.presentWebGlScene([object]), true);
  assert.equal(display.webGlCanvas.style.display, 'none', 'GL canvas hidden during DOM wipe');
  assert.equal(placeholder.style.display, '', 'placeholder shown during wipe');
  assert.equal(
    findCanvases(placeholder).length,
    1,
    'placeholder paint restored for the DOM wipe surface',
  );

  display.wipe = undefined;
  assert.equal(display.presentWebGlScene([object]), true);
  assert.equal(display.webGlCanvas.style.display, '');
  assert.equal(placeholder.style.display, 'none', 'placeholder hidden again once GL resumes');
});
