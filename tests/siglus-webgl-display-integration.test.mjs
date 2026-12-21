import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  SIGLUS_WEBGL_BACKGROUND_NAME,
  SiglusDisplay,
  resolveSiglusCompositorMode,
  siglusCompositorOverrideFromValue,
  siglusSceneNeedsContinuousFrames,
} from '../dist/engines/siglus/display.js';

/**
 * SiglusDisplay WebGL2 integration: mode resolution (option, URL /
 * global override, auto probe), transparent DOM fallback in no-GL
 * hosts, presenter-backed `show()` presents with DOM sprite hiding,
 * GL-aware captures, context-loss recovery, the injected-clock frame
 * loop, and disposal. The frame loop is dirty-driven: static scenes
 * present once and schedule no rAF ticks, animated scenes tick only
 * while a channel is live, and looping weather/pattern/GAN scenes
 * stay scheduled until disposed or replaced. All graphics are synthetic pixel buffers
 * behind a fake DOM and a recording mock WebGL2 context; timestamps
 * come from injected clocks, never the wall clock.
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

// --- Recording mock WebGL2 ---------------------------------------------------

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

// --- Fake DOM -----------------------------------------------------------------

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
    drawImage() {},
    clearRect() {},
    fillRect() {},
    save() {},
    restore() {},
    translate() {},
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
  const harness = {glAvailable, glInstances: [], getContextTypes: []};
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

// --- Mode resolution ----------------------------------------------------------

test('resolveSiglusCompositorMode: option, URL/global override precedence, junk tolerance', () => {
  assert.deepEqual(resolveSiglusCompositorMode(), {compositorMode: 'auto'});
  assert.deepEqual(resolveSiglusCompositorMode('dom'), {compositorMode: 'dom'});
  assert.deepEqual(resolveSiglusCompositorMode('webgl2'), {compositorMode: 'webgl2'});
  assert.deepEqual(resolveSiglusCompositorMode(undefined, {search: '?siglusCompositor=dom'}), {
    compositorMode: 'dom',
    override: 'dom',
  });
  // URL override beats an explicit programmatic mode (benchmarking).
  assert.deepEqual(resolveSiglusCompositorMode('webgl2', {search: '?a=1&siglusCompositor=dom'}), {
    compositorMode: 'dom',
    override: 'dom',
  });
  assert.deepEqual(resolveSiglusCompositorMode('dom', {override: ' WEBGL2 '}), {
    compositorMode: 'webgl2',
    override: 'webgl2',
  });
  // Junk overrides are ignored, never fatal.
  assert.deepEqual(resolveSiglusCompositorMode('webgl2', {search: '?siglusCompositor=banana'}), {
    compositorMode: 'webgl2',
  });
  assert.equal(siglusCompositorOverrideFromValue('auto'), undefined);
  assert.equal(siglusCompositorOverrideFromValue(null), undefined);
  assert.equal(siglusCompositorOverrideFromValue(42), undefined);
  assert.throws(() => resolveSiglusCompositorMode('vulkan'), TypeError);
});

// --- No-GL fallback -----------------------------------------------------------

test('auto mode falls back to DOM transparently when WebGL2 is unavailable', async (t) => {
  const harness = installFakeDom({glAvailable: false});
  t.after(() => harness.restore());
  const {display} = makeDisplay(harness);
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  assert.equal(display.compositorMode, 'auto');
  assert.equal(display.resolvedCompositorMode, 'dom');
  assert.equal(display.webGlCanvas, undefined);
  assert.equal(display.webGlCompositor, undefined);
  assert.equal(display.webGlTextureCache, undefined);
  const stats = display.compositorStats();
  assert.equal(stats.mode, 'auto');
  assert.equal(stats.resolvedMode, 'dom');
  assert.match(stats.fallbackReason, /no WebGL2 context available/);
  // No GL canvas was inserted: DOM structure is exactly the legacy one.
  assert.equal(display.stage.querySelectorAll('[data-siglus-webgl-compositor]').length, 0);
  assert.equal(display.stageContent.children[0], display.layers);
  // DOM text/edit overlays still exist.
  assert.ok(display.message);
  assert.ok(display.editLayer);

  const object = makeSprite('plain', makeGraphic());
  await display.show([object], 0, () => {});
  assert.equal(display.presentWebGlScene([object]), false);
  assert.equal(display.compositorStats().presentCount, 0);
  const sprites = markedSprites(display);
  assert.equal(sprites.length, 0, 'DOM mode never marks sprite canvases');
});

test('explicit webgl2 without GL falls back to DOM with a recorded reason', (t) => {
  const harness = installFakeDom({glAvailable: false});
  t.after(() => harness.restore());
  const {display} = makeDisplay(harness, {options: {compositorMode: 'webgl2'}});
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  assert.equal(display.compositorMode, 'webgl2');
  assert.equal(display.resolvedCompositorMode, 'dom');
  assert.match(display.compositorStats().fallbackReason, /webgl2 requested but no WebGL2/);
});

test('explicit dom mode never probes WebGL', (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const {display} = makeDisplay(harness, {options: {compositorMode: 'dom'}});
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  assert.equal(display.compositorMode, 'dom');
  assert.equal(display.resolvedCompositorMode, 'dom');
  assert.equal(harness.getContextTypes.includes('webgl2'), false);
  assert.equal(display.webGlCanvas, undefined);
});

test('URL override forces dom even when webgl2 was requested and available', (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const prevLocation = globalThis.location;
  globalThis.location = {search: '?siglusCompositor=dom'};
  t.after(() => {
    globalThis.location = prevLocation;
  });
  const {display} = makeDisplay(harness, {options: {compositorMode: 'webgl2'}});
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  assert.equal(display.compositorMode, 'dom');
  assert.equal(display.resolvedCompositorMode, 'dom');
  assert.equal(harness.getContextTypes.includes('webgl2'), false);
});

// --- WebGL2 present -----------------------------------------------------------

test('webgl2 mode: canvas inserted first, show() presents, DOM sprite hidden', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const {display} = makeDisplay(harness, {
    options: {compositorMode: 'webgl2', now: () => 1000},
  });
  let compositorRef;
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  assert.equal(display.compositorMode, 'webgl2');
  assert.equal(display.resolvedCompositorMode, 'webgl2');
  assert.ok(display.webGlCanvas);
  assert.equal(display.webGlCanvas.width, 800);
  assert.equal(display.webGlCanvas.height, 600);
  assert.equal(display.stageContent.children[0], display.webGlCanvas);
  assert.ok(display.webGlCompositor);
  assert.ok(display.webGlTextureCache);
  compositorRef = display.webGlCompositor;

  const object = makeSprite('hero', makeGraphic());
  await display.show([object], 0, () => {});

  const gl = harness.glInstances[0];
  assert.ok(gl.draws.length >= 1, 'compositor issued drawElements');
  const stats = display.compositorStats();
  assert.equal(stats.presented, true);
  assert.equal(stats.presentCount, 1);
  assert.equal(stats.lastNow, 1000);
  assert.ok(stats.compositor.frames >= 1);
  assert.ok(stats.compositor.quadsDrawn >= 1);
  assert.ok(stats.textureCache.entries >= 1);
  assert.equal(compositorRef.stats.quadsDrawn, stats.compositor.quadsDrawn);

  const sprites = markedSprites(display);
  assert.equal(sprites.length, 1);
  assert.equal(sprites[0].dataset.siglusWebglSprite, 'hero');
  assert.equal(sprites[0].style.display, 'none', 'GPU-drawn DOM sprite is hidden');
  // DOM overlays remain mounted above the GL canvas.
  assert.equal(display.message.parentElement, display.sceneLayers);
  assert.equal(display.editLayer.parentElement, display.sceneLayers);
});

test('presentWebGlScene with background draws the background quad and hides its canvas', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const {display} = makeDisplay(harness, {options: {compositorMode: 'auto', now: () => 2000}});
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  assert.equal(display.resolvedCompositorMode, 'webgl2');
  const bgGraphic = makeGraphic(800, 600);
  const bgCanvas = harness.fakeDoc.createElement('canvas');
  bgCanvas.dataset.siglusWebglBackground = '';
  display.layers.append(bgCanvas);
  const object = makeSprite('actor', makeGraphic());
  assert.equal(
    display.presentWebGlScene([object], {background: {name: 'bg', graphic: bgGraphic}}),
    true,
  );
  assert.equal(bgCanvas.style.display, 'none');
  const stats = display.compositorStats();
  assert.ok(stats.compositor.quadsDrawn >= 2, 'background + sprite both drawn');
});

test('button DOM stays interactive and visible in webgl2 mode', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const {display} = makeDisplay(harness, {options: {compositorMode: 'webgl2', now: () => 3000}});
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  const object = makeSprite('menu_btn', makeGraphic(), {button: {id: 3, group: 0}});
  await display.show([object], 0, () => {});
  const buttons = display.stage.querySelectorAll('[data-siglus-button]');
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].tagName, 'BUTTON');
  // Stage button stays interactive in DOM while its visual placeholder is GL-owned.
  assert.equal(markedSprites(display).length, 1);
  assert.equal(markedSprites(display)[0].style.display, 'none');
  assert.notEqual(buttons[0].style.display, 'none');
});

test('GAN objects stay DOM-owned: present leaves their marked canvas visible', (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const {display} = makeDisplay(harness, {options: {compositorMode: 'webgl2', now: () => 4000}});
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  const ganObject = makeSprite('anim', makeGraphic(), {
    gan: {file: 'anim.gan', loop: true, elapsed: 0},
  });
  const canvas = harness.fakeDoc.createElement('canvas');
  canvas.dataset.siglusWebglSprite = 'anim';
  display.layers.append(canvas);
  assert.equal(display.presentWebGlScene([ganObject]), true);
  assert.equal(canvas.style.display, '', 'GAN canvas remains DOM-visible');
  assert.equal(display.compositorStats().presented, true);
});

test('context loss during present restores DOM visibility and records failure', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const {display} = makeDisplay(harness, {options: {compositorMode: 'webgl2', now: () => 5000}});
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  const object = makeSprite('fragile', makeGraphic());
  await display.show([object], 0, () => {});
  const sprites = markedSprites(display);
  assert.equal(sprites[0].style.display, 'none');
  const gl = harness.glInstances[0];
  gl.contextLostFlag = true;
  assert.equal(display.presentWebGlScene([object]), false);
  const stats = display.compositorStats();
  assert.equal(stats.presented, false);
  assert.ok(stats.presentFailures >= 1);
  assert.match(stats.fallbackReason, /webgl2 present failed/);
  assert.equal(sprites[0].style.display, '', 'DOM sprite visible again after GL failure');
  assert.equal(display.webGlCanvas.style.display, 'none', 'GL canvas hidden after GL failure');
});

test('GL canvas hides during active wipe or quake and returns when clear', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const {display} = makeDisplay(harness, {options: {compositorMode: 'webgl2', now: () => 5500}});
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  const object = makeSprite('shaken', makeGraphic());
  await display.show([object], 0, () => {});
  const sprites = markedSprites(display);
  assert.equal(display.webGlCanvas.style.display, '', 'GL canvas visible on steady present');
  assert.equal(sprites[0].style.display, 'none', 'DOM sprite hidden on steady present');

  display.wipe = {playState: 'running'};
  assert.equal(display.presentWebGlScene([object]), true);
  assert.equal(display.webGlCanvas.style.display, 'none', 'GL canvas hidden during DOM wipe');
  assert.equal(sprites[0].style.display, '', 'DOM sprite restored during DOM wipe');

  display.wipe = undefined;
  display.quakes.set(0, {stop() {}});
  assert.equal(display.presentWebGlScene([object]), true);
  assert.equal(display.webGlCanvas.style.display, 'none', 'GL canvas hidden during DOM quake');
  assert.equal(sprites[0].style.display, '', 'DOM sprite restored during DOM quake');

  display.quakes.clear();
  assert.equal(display.presentWebGlScene([object]), true);
  assert.equal(display.webGlCanvas.style.display, '', 'GL canvas visible again after quake');
  assert.equal(sprites[0].style.display, 'none', 'DOM sprite hidden again after quake');

  display.dispose();
  assert.equal(display.webGlCanvas.style.display, 'none', 'GL canvas hidden on dispose');
});

// --- Captures -----------------------------------------------------------------

test('captureThumbnail uses the GL snapshot canvas when a frame was presented', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const config = new Map([
    ['SAVE_THUMB.USE', '1'],
    ['SAVE_THUMB.SIZE', '200,150'],
    ['SAVE_THUMB.TYPE', '1'],
  ]);
  const {display} = makeDisplay(harness, {
    config,
    options: {compositorMode: 'webgl2', now: () => 6000},
  });
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  const object = makeSprite('thumb', makeGraphic());
  await display.show([object], 0, () => {});
  const gl = harness.glInstances[0];
  const before = gl.readPixelsCalls;
  const thumb = display.captureThumbnail();
  assert.equal(typeof thumb, 'string');
  assert.ok(thumb.startsWith('data:image/png'), thumb);
  assert.ok(gl.readPixelsCalls > before, 'capture read GL pixels');
});

test('captureThumbnail stays undefined without SAVE_THUMB.USE (legacy gate intact)', (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const {display} = makeDisplay(harness, {options: {compositorMode: 'webgl2', now: () => 7000}});
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  assert.equal(display.captureThumbnail(), undefined);
});

// --- Frame loop / dispose -----------------------------------------------------

test('injected rAF loop re-presents at the injected clock until dispose', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  let tick = null;
  let cancelled = 0;
  let clock = 10000;
  const {display} = makeDisplay(harness, {
    options: {
      compositorMode: 'webgl2',
      now: () => clock,
      requestAnimationFrame: (callback) => {
        tick = callback;
        return 77;
      },
      cancelAnimationFrame: () => {
        cancelled++;
      },
    },
  });
  // Live looping intEvent on ch:51 (x): the scene genuinely needs
  // continuous frames, so the dirty-driven loop must keep ticking.
  const object = makeSprite('looped', makeGraphic(), {
    intEvents: new Map([
      [
        'ch:51',
        {
          mode: 1,
          from: 10,
          target: 110,
          duration: 2000,
          delay: 0,
          easing: 0,
          started: 10000,
          endAt: 12000,
        },
      ],
    ]),
  });
  await display.show([object], 0, () => {});
  assert.equal(display.compositorStats().presentCount, 1);
  assert.ok(tick, 'frame loop scheduled');
  clock = 10016;
  const firstTick = tick;
  tick = null;
  firstTick(10016);
  assert.equal(display.compositorStats().presentCount, 2);
  assert.equal(display.compositorStats().lastNow, 10016);
  assert.equal(display.compositorStats().continuousFrames, 2);
  assert.equal(display.compositorStats().idleFramesSkipped, 0);
  assert.equal(display.compositorStats().dirtyEpoch, 2);
  assert.equal(display.compositorStats().epoch, 2);
  const compositor = display.webGlCompositor;
  display.dispose();
  assert.equal(cancelled, 1, 'dispose cancels the loop');
  assert.equal(display.webGlCompositor, undefined);
  assert.equal(compositor.isDisposed, true);
  const gl = harness.glInstances[0];
  assert.equal(gl.deleted.program.length, 1, 'program deleted exactly once');
  assert.ok(gl.deleted.texture.length >= 2, 'white + sprite textures deleted');
});

test('dirty loop: static sprite presents once and schedules zero rAF ticks', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  let tick = null;
  let rafRequests = 0;
  const {display} = makeDisplay(harness, {
    options: {
      compositorMode: 'webgl2',
      now: () => 11000,
      requestAnimationFrame: (callback) => {
        rafRequests++;
        tick = callback;
        return 90;
      },
      cancelAnimationFrame: () => {},
    },
  });
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  const object = makeSprite('still', makeGraphic());
  assert.equal(siglusSceneNeedsContinuousFrames([object], undefined, 11000), false);
  await display.show([object], 0, () => {});
  assert.equal(display.compositorStats().presentCount, 1);
  assert.equal(rafRequests, 0, 'static scene schedules no rAF ticks');
  assert.equal(tick, null);
  const stats = display.compositorStats();
  assert.equal(stats.continuousFrames, 0);
  assert.equal(stats.idleFramesSkipped, 1);
  assert.equal(stats.dirtyEpoch, 1);
  assert.equal(stats.epoch, 1);
});

test('dirty loop: animated sprite ticks until finish, presents settled frame, then stops', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  let tick = null;
  let rafRequests = 0;
  let clock = 20000;
  const {display} = makeDisplay(harness, {
    options: {
      compositorMode: 'webgl2',
      now: () => clock,
      requestAnimationFrame: (callback) => {
        rafRequests++;
        tick = callback;
        return 91;
      },
      cancelAnimationFrame: () => {},
    },
  });
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  const object = makeSprite('animating', makeGraphic(), {
    intEvents: new Map([
      [
        'ch:51',
        {
          mode: 0,
          from: 10,
          target: 110,
          duration: 32,
          delay: 0,
          easing: 0,
          started: 20000,
          endAt: 20032,
        },
      ],
    ]),
  });
  assert.equal(siglusSceneNeedsContinuousFrames([object], undefined, 20000), true);
  assert.equal(siglusSceneNeedsContinuousFrames([object], undefined, 20016), true);
  assert.equal(siglusSceneNeedsContinuousFrames([object], undefined, 20032), false);
  await display.show([object], 0, () => {});
  assert.equal(display.compositorStats().presentCount, 1);
  assert.equal(rafRequests, 1);
  assert.ok(tick, 'live intEvent keeps the loop scheduled');
  clock = 20016;
  const firstTick = tick;
  tick = null;
  firstTick(20016);
  assert.equal(display.compositorStats().presentCount, 2);
  assert.equal(display.compositorStats().lastNow, 20016);
  assert.equal(rafRequests, 2);
  assert.ok(tick, 'still animating: next tick scheduled');
  clock = 20048;
  const secondTick = tick;
  tick = null;
  secondTick(20048);
  assert.equal(display.compositorStats().presentCount, 3, 'settled end frame presented once');
  assert.equal(display.compositorStats().lastNow, 20048);
  assert.equal(rafRequests, 2, 'no further rAF scheduled after the animation finished');
  assert.equal(tick, null);
  const stats = display.compositorStats();
  assert.equal(stats.continuousFrames, 2);
  assert.equal(stats.idleFramesSkipped, 1);
  assert.equal(stats.dirtyEpoch, 3);
});

test('dirty loop: weather sprite stays scheduled until replaced by a static scene', (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  let tick = null;
  let rafRequests = 0;
  let cancelled = 0;
  let clock = 30000;
  const {display} = makeDisplay(harness, {
    options: {
      compositorMode: 'webgl2',
      now: () => clock,
      requestAnimationFrame: (callback) => {
        rafRequests++;
        tick = callback;
        return 92;
      },
      cancelAnimationFrame: () => {
        cancelled++;
      },
    },
  });
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  const weatherSprite = makeSprite('rain', makeGraphic(), {
    weather: {mode: 1, params: {0: 3}, started: 30000},
  });
  assert.equal(siglusSceneNeedsContinuousFrames([weatherSprite], undefined, 30000), true);
  assert.equal(siglusSceneNeedsContinuousFrames([weatherSprite], undefined, 31000), true);
  assert.equal(display.presentWebGlScene([weatherSprite]), true);
  assert.equal(display.compositorStats().presentCount, 1);
  assert.equal(rafRequests, 1);
  assert.ok(tick, 'weather keeps the loop scheduled');
  clock = 30016;
  const firstTick = tick;
  tick = null;
  firstTick(30016);
  assert.equal(display.compositorStats().presentCount, 2);
  assert.equal(rafRequests, 2);
  assert.ok(tick, 'weather still scheduled after tick');
  clock = 31000;
  const secondTick = tick;
  tick = null;
  secondTick(31000);
  assert.equal(display.compositorStats().presentCount, 3);
  assert.equal(rafRequests, 3);
  assert.ok(tick, 'weather never finishes on its own');
  const still = makeSprite('still', makeGraphic());
  assert.equal(display.presentWebGlScene([still]), true);
  assert.equal(display.compositorStats().presentCount, 4, 'static replacement presents once');
  assert.equal(cancelled, 1, 'pending weather tick cancelled on static replacement');
  assert.equal(rafRequests, 3, 'static replacement schedules nothing new');
  const stats = display.compositorStats();
  assert.equal(stats.continuousFrames, 3);
  assert.equal(stats.idleFramesSkipped, 1);
});

test('dirty loop: looping patternCycle sprite stays scheduled until dispose', (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  let tick = null;
  let rafRequests = 0;
  let cancelled = 0;
  let clock = 40000;
  const {display} = makeDisplay(harness, {
    options: {
      compositorMode: 'webgl2',
      now: () => clock,
      requestAnimationFrame: (callback) => {
        rafRequests++;
        tick = callback;
        return 93;
      },
      cancelAnimationFrame: () => {
        cancelled++;
      },
    },
  });
  const graphic = makeGraphic();
  const cycling = makeSprite('cycling', graphic, {
    frames: [graphic, graphic],
    patternCycle: {count: 2, duration: 100, started: 40000},
  });
  assert.equal(siglusSceneNeedsContinuousFrames([cycling], undefined, 40000), true);
  assert.equal(siglusSceneNeedsContinuousFrames([cycling], undefined, 41000), true);
  assert.equal(display.presentWebGlScene([cycling]), true);
  assert.equal(display.compositorStats().presentCount, 1);
  assert.equal(rafRequests, 1);
  assert.ok(tick, 'looping patternCycle keeps the loop scheduled');
  clock = 40060;
  const tickOnce = tick;
  tick = null;
  tickOnce(40060);
  assert.equal(display.compositorStats().presentCount, 2);
  assert.equal(rafRequests, 2);
  assert.ok(tick, 'patternCycle still scheduled after tick');
  display.dispose();
  assert.equal(cancelled, 1, 'dispose cancels the patternCycle loop');
});

test('dirty loop: looping GAN sprite stays scheduled until dispose', (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  let tick = null;
  let rafRequests = 0;
  let cancelled = 0;
  let clock = 50000;
  const {display} = makeDisplay(harness, {
    options: {
      compositorMode: 'webgl2',
      now: () => clock,
      requestAnimationFrame: (callback) => {
        rafRequests++;
        tick = callback;
        return 94;
      },
      cancelAnimationFrame: () => {
        cancelled++;
      },
    },
  });
  const ganSprite = makeSprite('anim', makeGraphic(), {
    gan: {file: 'anim.gan', loop: true, elapsed: 0, started: 50000},
  });
  assert.equal(siglusSceneNeedsContinuousFrames([ganSprite], undefined, 50000), true);
  assert.equal(siglusSceneNeedsContinuousFrames([ganSprite], undefined, 51000), true);
  assert.equal(display.presentWebGlScene([ganSprite]), true);
  assert.equal(display.compositorStats().presentCount, 1);
  assert.equal(rafRequests, 1);
  assert.ok(tick, 'looping GAN keeps the loop scheduled');
  clock = 50016;
  const tickOnce = tick;
  tick = null;
  tickOnce(50016);
  assert.equal(display.compositorStats().presentCount, 2);
  assert.equal(rafRequests, 2);
  assert.ok(tick, 'looping GAN still scheduled after tick');
  display.dispose();
  assert.equal(cancelled, 1, 'dispose cancels the GAN loop');
});

test('siglusSceneNeedsContinuousFrames: per-channel lifetimes', () => {
  const now = 60000;
  const base = () => makeSprite('probe', makeGraphic());
  const intEvent = (extra) => ({
    mode: 0,
    from: 0,
    target: 100,
    duration: 32,
    delay: 0,
    easing: 0,
    started: now,
    endAt: now + 32,
    ...extra,
  });
  assert.equal(siglusSceneNeedsContinuousFrames([base()], undefined, now), false);
  assert.equal(
    siglusSceneNeedsContinuousFrames(
      [
        makeSprite('live', makeGraphic(), {
          intEvents: new Map([['ch:51', intEvent({started: now - 16})]]),
        }),
      ],
      undefined,
      now,
    ),
    true,
    'one-shot intEvent inside its window',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames(
      [
        makeSprite('done', makeGraphic(), {
          intEvents: new Map([['ch:51', intEvent({started: now - 100})]]),
        }),
      ],
      undefined,
      now,
    ),
    false,
    'finished one-shot intEvent',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames(
      [
        makeSprite('loop', makeGraphic(), {
          intEvents: new Map([['ch:51', intEvent({mode: 1, started: now - 5000})]]),
        }),
      ],
      undefined,
      now,
    ),
    true,
    'looping intEvent',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames(
      [
        makeSprite('motion', makeGraphic(), {
          horizontalMotion: {from: 0, duration: 100, delay: 0, easing: 0, started: now - 10},
        }),
      ],
      undefined,
      now,
    ),
    true,
    'horizontal motion inside its window',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames(
      [
        makeSprite('motiondone', makeGraphic(), {
          horizontalMotion: {from: 0, duration: 100, delay: 0, easing: 0, started: now - 200},
        }),
      ],
      undefined,
      now,
    ),
    false,
    'horizontal motion expired',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames(
      [
        makeSprite('moved', makeGraphic(), {
          movement: [50, 100, 0, 0, 0],
          movementStarted: now - 10,
        }),
      ],
      undefined,
      now,
    ),
    true,
    'movement tuple inside its window',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames(
      [
        makeSprite('moveddone', makeGraphic(), {
          movement: [50, 100, 0, 0, 0],
          movementStarted: now - 200,
        }),
      ],
      undefined,
      now,
    ),
    false,
    'movement tuple expired',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames(
      [
        makeSprite('fading', makeGraphic(), {
          opacity: [0, 100, 0, 0, 255],
          opacityStarted: now - 10,
        }),
      ],
      undefined,
      now,
    ),
    true,
    'opacity tuple inside its window',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames(
      [
        makeSprite('faded', makeGraphic(), {
          opacity: [0, 100, 0, 0, 255],
          opacityStarted: now - 200,
        }),
      ],
      undefined,
      now,
    ),
    false,
    'opacity tuple expired',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames(
      [
        makeSprite('axis', makeGraphic(), {
          positionEvents: {x: {from: 0, started: now - 10, time: {duration: 100}}},
        }),
      ],
      undefined,
      now,
    ),
    true,
    'WAAPI axis event running',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames(
      [
        makeSprite('axisdone', makeGraphic(), {
          positionEvents: {x: {from: 0, started: now - 500, time: {duration: 100}}},
        }),
      ],
      undefined,
      now,
    ),
    false,
    'WAAPI axis event finished',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames(
      [
        makeSprite('offloop', makeGraphic(), {
          offsetEvents: {
            x: new Map([
              [
                0,
                {from: 0, to: 5, started: now - 5000, time: {duration: 100, iterations: Infinity}},
              ],
            ]),
          },
        }),
      ],
      undefined,
      now,
    ),
    true,
    'infinite WAAPI offset event',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames(
      [
        makeSprite('snow', makeGraphic(), {
          weather: {mode: 2, params: {0: 3}, started: now - 5000},
        }),
      ],
      undefined,
      now,
    ),
    true,
    'weather layer',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames(
      [
        makeSprite('parent', makeGraphic(), {
          children: new Map([
            [
              0,
              makeSprite('kid', makeGraphic(), {
                intEvents: new Map([['ch:65', intEvent({mode: 2, started: now - 10})]]),
              }),
            ],
          ]),
        }),
      ],
      undefined,
      now,
    ),
    true,
    'live channel on a child object',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames(
      [
        makeSprite('hidden', makeGraphic(), {
          visible: false,
          intEvents: new Map([['ch:51', intEvent({mode: 1, started: now - 10})]]),
        }),
      ],
      undefined,
      now,
    ),
    false,
    'invisible root never reaches the presented quads',
  );
  const quakeScene = {
    now,
    quads: [],
    stageEffects: [],
    quake: {dx: 1, dy: 0, zoomPermille: 1000, active: true},
  };
  assert.equal(siglusSceneNeedsContinuousFrames([], quakeScene, now), true, 'active scene quake');
  const eventsScene = {
    now,
    quads: [{events: {'ch:51': 42}, children: []}],
    stageEffects: [],
    quake: {dx: 0, dy: 0, zoomPermille: 1000, active: false},
  };
  assert.equal(
    siglusSceneNeedsContinuousFrames([], eventsScene, now),
    true,
    'live quad intEvent current',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames([], undefined, now, {
      wipe: {started: now - 10, duration: 100},
    }),
    true,
    'active GPU wipe clock',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames([], undefined, now, {
      wipe: {started: now - 500, duration: 100},
    }),
    false,
    'finished GPU wipe clock',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames([], undefined, now, {
      quakes: [
        {
          started: now - 10,
          type: 0,
          period: 100,
          cycles: 1,
          decayCycles: 0,
          power: 10,
          direction: [1, 0],
        },
      ],
    }),
    true,
    'active quake spec',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames([], undefined, now, {
      quakes: [
        {
          started: now - 500,
          type: 0,
          period: 100,
          cycles: 1,
          decayCycles: 0,
          power: 10,
          direction: [1, 0],
        },
      ],
    }),
    false,
    'expired quake spec',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames([], undefined, now, {
      stageEffects: new Map([
        [
          '70.0',
          {props: new Map(), events: new Map([[3, intEvent({mode: 1, started: now - 10})]])},
        ],
      ]),
    }),
    true,
    'stage-effect intEvent channel',
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames([], undefined, now, {
      masks: new Map([[1, {x: 0, y: 0, xEvent: intEvent({started: now - 10})}]]),
    }),
    true,
    'mask intEvent channel',
  );
});

test('dispose is safe in dom mode and releases nothing GL-owned', (t) => {
  const harness = installFakeDom({glAvailable: false});
  t.after(() => harness.restore());
  const {display} = makeDisplay(harness, {options: {compositorMode: 'dom'}});
  display.dispose();
  assert.equal(display.webGlCompositor, undefined);
  assert.equal(display.compositorStats().resolvedMode, 'dom');
});

// --- Backwards-compatible surface ----------------------------------------------

test('all pre-existing SiglusDisplay prototype methods survive alongside the new API', (t) => {
  const harness = installFakeDom({glAvailable: false});
  t.after(() => harness.restore());
  const {display} = makeDisplay(harness);
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  const methods = [
    'show',
    'showSystemObjects',
    'showCast',
    'showMessageObjects',
    'showMessageFaces',
    'refreshObjects',
    'setBackground',
    'setScenePaused',
    'capturePng',
    'captureBmp',
    'captureThumbnail',
    'capturedGraphic',
    'graphic',
    'objectGraphic',
    'graphicPixelChannel',
    'graphicAlpha',
    'rectangle',
    'dispose',
    'finishWipe',
    'updateStageObjectPositions',
    'presentWebGlScene',
    'renderWebGlScene',
    'compositorStats',
  ];
  for (const name of methods) {
    assert.equal(typeof SiglusDisplay.prototype[name], 'function', `prototype.${name}`);
    assert.equal(typeof display[name], 'function', `instance.${name}`);
  }
  for (const name of [
    'compositorMode',
    'resolvedCompositorMode',
    'webGlCanvas',
    'webGlCompositor',
  ]) {
    const descriptor = Object.getOwnPropertyDescriptor(SiglusDisplay.prototype, name);
    assert.ok(descriptor?.get, `getter ${name}`);
    assert.equal(descriptor.set, undefined, `getter-only ${name}`);
  }
  assert.equal(typeof SiglusDisplay.prototype.captureStage, 'function');
});

test('dirty loop: a second present while a tick is pending does not double-schedule rAF', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  let tick = null;
  let rafRequests = 0;
  const clock = 30000;
  const {display} = makeDisplay(harness, {
    options: {
      compositorMode: 'webgl2',
      now: () => clock,
      requestAnimationFrame: (callback) => {
        rafRequests++;
        tick = callback;
        return 500 + rafRequests;
      },
      cancelAnimationFrame: () => {},
    },
  });
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  const object = makeSprite('looped', makeGraphic(), {
    intEvents: new Map([
      [
        'ch:51',
        {
          mode: 1,
          from: 10,
          target: 110,
          duration: 2000,
          delay: 0,
          easing: 0,
          started: clock,
          endAt: clock + 2000,
        },
      ],
    ]),
  });
  await display.show([object], 0, () => {});
  assert.equal(rafRequests, 1, 'first animated present schedules one tick');
  assert.equal(display.presentWebGlScene([object]), true);
  assert.equal(rafRequests, 1, 'pending tick is reused, never double-scheduled');
  assert.ok(tick, 'the scheduled tick is still pending');
});
