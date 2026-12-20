import assert from 'node:assert/strict';
import test from 'node:test';
import {SiglusDisplay, siglusStageObjectHasVisualContent} from '../dist/engines/siglus/display.js';
import {
  partitionSiglusHybridZOrder,
  renderWebGlSceneInternal,
  siglusIsGlOwnedForHybridBarrier,
  siglusIsWebGlOwnedSprite,
  siglusNumberGlyphLayout,
  siglusNumberGlyphsAvailableFor,
  siglusWebGlLiveAssetsFor,
  siglusWebGlNumberGlyphLayout,
  siglusWebGlRectMarkerToken,
} from '../dist/engines/siglus/display-webgl.js';
import {
  SiglusWebGl2Compositor,
  siglusComposerRectGeometry,
  siglusComposerResolveColor,
} from '../dist/engines/siglus/webgl/composer.js';
import {siglusBlendGlState, siglusShaderConstants} from '../dist/engines/siglus/webgl/shaders.js';
import {siglusNumberGraphic} from '../dist/engines/siglus/display-graphics.js';

/**
 * Wave 4 lane 2: native WebGL2 rendering for `create_rect` and
 * `create_number` primitives. Synthetic graphics only; all timestamps
 * are injected and no game assets or wall clocks are read.
 *
 * Native references (anemoi SiglusEngine.exe 1.1.141.3):
 * - object.create_rect 0x556c90 / JT[40] 0x55acd6 stores bounds and
 *   byte-wrapped r/g/b/a (byte reads 0x55ace8/0x55acee/0x55acf4/
 *   0x55ad27) and builds a frame at width=max(0,right-left),
 *   height=max(0,bottom-top), x=left, y=top.
 * - Number formatting 0x603c81..0x604197 (sign cuts 12/11/10 at
 *   0x603e5b..0x603e82, tumeruSign suppressed under dispZero
 *   0x603cbf..0x603cd9, spaceMod advance 0x603fdd..0x60417e,
 *   fallback cell width 0x604148).
 * - Transform/parent fold 0x5fe5b0 / 0x638350 and blend setter
 *   0x70e010 are the same paths regular sprite quads use.
 */

const T0 = 10000;

// --- Compact recording mock WebGL2 ------------------------------------------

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
    this.vertexUploads = [];
    this.lastVertices = null;
    this.texImages = [];
    this.activeUnit = 0;
    this.boundTextures = new Map();
    this.scissorRect = null;
    this.scissorEnabled = false;
    this.blendFunc = null;
    this.blendEquation = null;
    this.uniformValues = new Map();
    this.locationCache = new Map();
    this.clears = 0;
  }
  track(kind) {
    const object = {kind, id: this.nextId++};
    this.live[kind].add(object);
    return object;
  }
  deleteKind(kind, object) {
    if (!object) return;
    if (!this.live[kind].has(object)) throw new Error(`mock GL: double delete of ${kind}`);
    this.deleted[kind].push(object);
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
  bufferSubData(_target, _offset, data) {
    this.lastVertices = Float32Array.from(data);
    this.vertexUploads.push(this.lastVertices);
  }
  deleteBuffer(buffer) {
    this.deleteKind('buffer', buffer);
  }
  enableVertexAttribArray() {}
  vertexAttribPointer() {}
  createTexture() {
    return this.track('texture');
  }
  bindTexture(_target, texture) {
    this.boundTextures.set(this.activeUnit, texture);
  }
  texImage2D(...args) {
    const bound = this.boundTextures.get(this.activeUnit);
    // texImage2D(target, level, internalFormat, width, height, border, format, type, pixels)
    const pixels = args.length >= 9 ? args[8] : undefined;
    this.texImages.push({
      texture: bound,
      width: args[3],
      height: args[4],
      pixels:
        pixels instanceof Uint8Array || pixels instanceof Uint8ClampedArray
          ? Array.from(pixels.slice(0, 16))
          : undefined,
    });
  }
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
  activeTexture(unit) {
    this.activeUnit = unit - this.TEXTURE0;
  }
  enable(cap) {
    if (cap === this.SCISSOR_TEST) this.scissorEnabled = true;
  }
  disable(cap) {
    if (cap === this.SCISSOR_TEST) this.scissorEnabled = false;
  }
  blendFuncSeparate(srcRgb, dstRgb, srcAlpha, dstAlpha) {
    this.blendFunc = [srcRgb, dstRgb, srcAlpha, dstAlpha];
  }
  blendEquationSeparate(eqRgb, eqAlpha) {
    this.blendEquation = [eqRgb, eqAlpha];
  }
  scissor(x, y, width, height) {
    this.scissorRect = [x, y, width, height];
  }
  viewport() {}
  clearColor() {}
  clear() {
    this.clears++;
  }
  drawElements(mode, count, type, offset) {
    const uniforms = {};
    for (const [name, value] of this.uniformValues)
      uniforms[name] = Array.isArray(value) ? [...value] : value;
    this.draws.push({
      mode,
      count,
      type,
      offset,
      texture0: this.boundTextures.get(0) ?? null,
      blendFunc: this.blendFunc ? [...this.blendFunc] : null,
      blendEquation: this.blendEquation ? [...this.blendEquation] : null,
      scissorEnabled: this.scissorEnabled,
      scissor: this.scissorRect ? [...this.scissorRect] : null,
      uniforms,
      vertices: this.lastVertices ? Array.from(this.lastVertices.subarray(0, 32)) : [],
    });
  }
  readPixels(x, y, width, height, _format, _type, pixels) {
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const at = (row * width + col) * 4;
        pixels[at] = 1;
        pixels[at + 1] = 2;
        pixels[at + 2] = 3;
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

// --- Fake DOM for SiglusDisplay integration ---------------------------------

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
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    filter: 'none',
    drawImage(...args) {
      harness.drawImageCalls++;
      canvas._drawImageCalls = (canvas._drawImageCalls ?? 0) + 1;
      (canvas._drawImageSources ??= []).push(args[0]);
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
      this._harness.glCanvas = this;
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
  const harness = {
    glAvailable,
    glInstances: [],
    getContextTypes: [],
    drawImageCalls: 0,
    putImageDataCalls: 0,
  };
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

function makeDisplay(harness, {options} = {}) {
  const root = harness.fakeDoc.createElement('div');
  root._root = true;
  return new SiglusDisplay(
    root,
    new Map(),
    new Map(),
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
}

function makeWebGlDisplay(t, harness, now = 1000) {
  const display = makeDisplay(harness, {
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

// --- Synthetic graphics / objects --------------------------------------------

function makeGraphic(width = 4, height = 4, overrides = {}) {
  return {
    image: {width, height},
    width,
    height,
    x: 0,
    y: 0,
    centerX: 0,
    centerY: 0,
    pixels: new Uint8ClampedArray(Math.max(0, width * height * 4)).fill(255),
    ...overrides,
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

function makeRectObject(rect, extra = {}) {
  const width = Math.max(0, rect.right - rect.left);
  const height = Math.max(0, rect.bottom - rect.top);
  const frame = makeGraphic(width, height, {
    x: rect.left,
    y: rect.top,
    centerX: 0,
    centerY: 0,
    image: {width, height},
  });
  return {
    type: 1,
    name: '',
    frames: [frame],
    rect,
    x: 0,
    y: 0,
    visible: true,
    pattern: 0,
    layer: 0,
    order: 0,
    ...extra,
  };
}

const NUMBER_WIDTHS = [10, 12, 14, 16, 18, 9, 11, 13, 15, 17, 8, 12, 13];
const NUMBER_HEIGHTS = [20, 21, 22, 23, 24, 20, 21, 22, 23, 24, 20, 21, 22];

function makeNumberCuts() {
  return NUMBER_WIDTHS.map((width, cut) => {
    const height = NUMBER_HEIGHTS[cut] ?? 20;
    return makeGraphic(width, height, {
      image: {cut, width, height},
      x: cut === 0 ? 5 : 0,
      y: cut === 0 ? 6 : 0,
      centerX: cut === 0 ? 3 : 0,
      centerY: cut === 0 ? 4 : 0,
    });
  });
}

function makeNumberSpec(overrides = {}) {
  return {
    value: 0,
    ketaMax: 0,
    dispZero: 0,
    dispSign: 0,
    tumeruSign: 0,
    spaceMod: 0,
    space: 0,
    ...overrides,
  };
}

function makeNumberFrame(layout, cuts) {
  const base = cuts[0];
  return makeGraphic(layout.width, layout.height, {
    x: base.x,
    y: base.y,
    centerX: base.centerX,
    centerY: base.centerY,
    image: {width: layout.width, height: layout.height},
  });
}

function makeNumberObject(name, spec, layout, cuts, extra = {}) {
  return {
    type: 5,
    name,
    frames: [makeNumberFrame(layout, cuts)],
    x: 100,
    y: 40,
    visible: true,
    pattern: 0,
    layer: 0,
    order: 0,
    number: spec,
    ...extra,
  };
}

function makeNumberState(cuts, name = 'digits') {
  const graphicCache = new Map();
  cuts.forEach((graphic, cut) => graphicCache.set(`${name.toLowerCase()}#${cut}`, {graphic}));
  return {
    width: 800,
    height: 600,
    compositorModeValue: 'webgl2',
    resolvedCompositorModeValue: 'webgl2',
    webglPresented: false,
    webglDisposed: false,
    webglPresentCount: 0,
    webglPresentFailures: 0,
    graphicCache,
  };
}

function makePresenterHarness() {
  const cache = new Map();
  const uploads = [];
  const pinned = new Set();
  const frames = [];
  const presenter = {
    textureCache: {
      get(key) {
        return cache.get(key);
      },
      upload(key, kind, source) {
        const handle = {key, kind, source, width: source.width, height: source.height};
        cache.set(key, handle);
        uploads.push({key, kind, width: source.width, height: source.height});
        return handle;
      },
      pin(key) {
        pinned.add(key);
      },
      unpin(key) {
        pinned.delete(key);
      },
    },
    compositor: {
      renderScene(scene, resolvers, options) {
        const resolved = scene.quads.map((quad) => ({
          quad,
          handle: resolvers.textureForQuad(quad),
        }));
        frames.push({scene, resolved, options});
      },
    },
  };
  return {presenter, cache, uploads, pinned, frames};
}

function makeRenderQuad(overrides = {}) {
  return {
    name: 'quad',
    visible: true,
    pattern: 0,
    x: 0,
    y: 0,
    z: 0,
    offsetX: 0,
    offsetY: 0,
    horizontalOffset: 0,
    movementOffset: 0,
    scale: [1000, 1000],
    scaleZ: 1000,
    rotateX: 0,
    rotateY: 0,
    rotateZ: 0,
    center: [0, 0],
    centerZ: 0,
    centerRep: [0, 0],
    centerRepZ: 0,
    transparency: 255,
    alphaByte: 255,
    alpha: 1,
    color: {
      mono: 0,
      reverse: 0,
      bright: 0,
      dark: 0,
      colorR: 0,
      colorG: 0,
      colorB: 0,
      colorRate: 0,
      addR: 0,
      addG: 0,
      addB: 0,
    },
    clip: {enabled: false, left: 0, top: 0, right: 0, bottom: 0},
    sourceClip: {enabled: false, left: 0, top: 0, right: 0, bottom: 0},
    quake: {dx: 0, dy: 0, zoomPermille: 1000, active: false},
    events: {},
    children: [],
    ...overrides,
  };
}

function corners(x, y, width, height) {
  return [
    [x, y],
    [x + width, y],
    [x + width, y + height],
    [x, y + height],
  ];
}

function approx(actual, expected, epsilon = 1e-6) {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${actual} to be within ${epsilon} of ${expected}`,
  );
}

function dispatchCanvasEvent(canvas, type) {
  const listeners = [...canvas._listeners].filter((entry) => entry.type === type);
  for (const entry of listeners) entry.fn({type, preventDefault() {}});
}

function loseContext(harness, gl) {
  gl.contextLostFlag = true;
  dispatchCanvasEvent(harness.glCanvas, 'webglcontextlost');
  // A real context loss destroys every GPU object in the mock's live sets.
  for (const kind of Object.keys(gl.live)) gl.live[kind].clear();
}

function restoreContext(harness, gl) {
  gl.contextLostFlag = false;
  dispatchCanvasEvent(harness.glCanvas, 'webglcontextrestored');
}

function installNumberCanvasProbe(t) {
  const draws = [];
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const previousCanvas = Object.getOwnPropertyDescriptor(globalThis, 'HTMLCanvasElement');
  const fakeCanvas = () => ({
    width: 0,
    height: 0,
    getContext() {
      return {
        drawImage(image, x, y) {
          draws.push([image?.cut, x, y]);
        },
      };
    },
  });
  class FakeNumberCanvas {
    constructor() {
      const canvas = fakeCanvas();
      Object.assign(this, canvas);
      this.getContext = canvas.getContext;
    }
  }
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: {createElement: () => new FakeNumberCanvas()},
  });
  Object.defineProperty(globalThis, 'HTMLCanvasElement', {
    configurable: true,
    writable: true,
    value: FakeNumberCanvas,
  });
  t.after(() => {
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else delete globalThis.document;
    if (previousCanvas) Object.defineProperty(globalThis, 'HTMLCanvasElement', previousCanvas);
    else delete globalThis.HTMLCanvasElement;
  });
  return draws;
}

// --- Rect classification, normalization, partition ---------------------------

test('rect: create_rect primitive is GL-owned, childless/validated, and never a barrier', () => {
  const rect = {left: 10, top: 20, right: 110, bottom: 80, r: 1, g: 2, b: 3, a: 255};
  const dimmer = makeRectObject(rect, {x: 30, y: 40, order: 0, layer: 0});
  assert.equal(
    siglusIsWebGlOwnedSprite(dimmer, dimmer.frames[0]),
    true,
    'named-free rect frame is GL-owned',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(dimmer, undefined),
    true,
    'rect eligibility depends on rect bounds, not its placeholder frame',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(makeRectObject(rect, {text: {value: 'x', size: 12}}), undefined),
    false,
    'text rect stays DOM-owned',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(makeRectObject(rect, {movie: {width: 4, height: 4}}), undefined),
    false,
    'movie rect stays DOM-owned',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(makeRectObject(rect, {button: {id: 1, group: 0}}), undefined),
    false,
    'button rect stays DOM-owned',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(
      makeRectObject(rect, {children: new Map([[0, makeSprite('kid', makeGraphic())]])}),
      undefined,
    ),
    false,
    'rect with children stays DOM-owned',
  );
  assert.equal(siglusIsWebGlOwnedSprite(makeRectObject(rect, {visible: false}), undefined), false);
  assert.equal(siglusIsWebGlOwnedSprite(makeRectObject(rect, {pattern: -1}), undefined), false);

  // Empty/negative rect: draws nothing and is not a barrier.
  for (const empty of [
    {left: 10, top: 20, right: 10, bottom: 40, r: 1, g: 2, b: 3, a: 255},
    {left: 10, top: 20, right: 5, bottom: 40, r: 1, g: 2, b: 3, a: 255},
    {left: 10, top: 20, right: 30, bottom: 20, r: 1, g: 2, b: 3, a: 255},
  ]) {
    const object = makeRectObject(empty);
    assert.equal(siglusIsWebGlOwnedSprite(object, object.frames[0]), false, 'empty rect');
    assert.equal(siglusStageObjectHasVisualContent(object), false, 'empty rect not visual');
    assert.equal(
      siglusIsGlOwnedForHybridBarrier({}, object, object.frames[0]),
      true,
      'empty rect classified non-barrier',
    );
  }
  const alphaZero = makeRectObject({...rect, a: 0});
  assert.equal(siglusIsWebGlOwnedSprite(alphaZero, alphaZero.frames[0]), false);
  assert.equal(siglusIsGlOwnedForHybridBarrier({}, alphaZero, alphaZero.frames[0]), true);
  assert.equal(siglusStageObjectHasVisualContent(alphaZero), false, 'transparent rect not visual');

  // Both bound shapes normalize identically.
  assert.deepEqual(
    siglusComposerRectGeometry({left: 10, top: 20, right: 30, bottom: 40, r: 1, g: 2, b: 3, a: 4}),
    {left: 10, top: 20, right: 30, bottom: 40, r: 1, g: 2, b: 3, a: 4},
  );
  assert.deepEqual(
    siglusComposerRectGeometry({x: 10, y: 20, width: 20, height: 20, r: 1, g: 2, b: 3, a: 4}),
    {left: 10, top: 20, right: 30, bottom: 40, r: 1, g: 2, b: 3, a: 4},
  );
  assert.equal(siglusComposerRectGeometry({left: 0, right: NaN, top: 0, bottom: 1}), undefined);
  assert.equal(
    siglusComposerRectGeometry({left: 0, top: 0, right: 1, bottom: 1, r: NaN}),
    undefined,
  );
});

test('rect: create_rect dimmer removes the hybrid barrier so foreground sprites stay GPU-owned', () => {
  const state = {};
  const dimmer = makeRectObject(
    {left: 0, top: 0, right: 800, bottom: 600, r: 0, g: 0, b: 0, a: 128},
    {order: 0, layer: 0},
  );
  const hero = makeSprite('hero', makeGraphic(), {order: 10, layer: 0});
  const partition = partitionSiglusHybridZOrder([hero, dimmer], (object) =>
    siglusIsGlOwnedForHybridBarrier(state, object, object.frames?.[0]),
  );
  assert.equal(partition.hasBarrier, false, 'rect dimmer is GL-owned: no DOM barrier');
  assert.deepEqual(partition.domOwned, []);
  assert.deepEqual(partition.glBelowBarrier, [dimmer, hero]);
  assert.deepEqual(partition.glAtOrAboveBarrier, []);

  // Empty rect below a hero never becomes a barrier either.
  const empty = makeRectObject(
    {left: 0, top: 0, right: 0, bottom: 0, r: 0, g: 0, b: 0, a: 255},
    {order: 0},
  );
  const partitionEmpty = partitionSiglusHybridZOrder([empty, hero], (object) =>
    siglusIsGlOwnedForHybridBarrier(state, object, object.frames?.[0]),
  );
  assert.equal(partitionEmpty.hasBarrier, false);
  assert.deepEqual(partitionEmpty.glAtOrAboveBarrier, []);

  // x/y/width/height rect shape is also GL-eligible as a childless primitive.
  const xyRect = makeRectObject(
    {x: 4, y: 5, width: 20, height: 10, r: 1, g: 2, b: 3, a: 4},
    {order: 0},
  );
  xyRect.rect = {x: 4, y: 5, width: 20, height: 10, r: 1, g: 2, b: 3, a: 4};
  assert.equal(siglusIsWebGlOwnedSprite(xyRect, undefined), true);
});

// --- Number layout parity ----------------------------------------------------

test('number: GPU glyph layout matches siglusNumberGraphic for sign, zero pad, keta, space and INT_MIN', async (t) => {
  const draws = installNumberCanvasProbe(t);
  const cuts = makeNumberCuts();
  const glyphFor = (cut) => cuts[cut];
  const cases = [
    [makeNumberSpec({value: 42}), [4, 2]],
    [makeNumberSpec({value: 7, dispSign: 1}), [11, 7]],
    [makeNumberSpec({value: 0, dispSign: 1}), [12, 0]],
    [makeNumberSpec({value: 0}), [0]],
    [makeNumberSpec({value: -5, ketaMax: 3, tumeruSign: 1}), [-1, -1, 10, 5]],
    [makeNumberSpec({value: -5, ketaMax: 3, dispZero: 1, tumeruSign: 1}), [10, 0, 0, 5]],
    [makeNumberSpec({value: 42, ketaMax: 5, dispZero: 1}), [0, 0, 0, 4, 2]],
    [makeNumberSpec({value: 42, ketaMax: 5, dispZero: 1, dispSign: 1}), [11, 0, 0, 0, 4, 2]],
    [makeNumberSpec({value: 42, spaceMod: 1, space: 5}), [4, 2]],
    [makeNumberSpec({value: 123, space: 2}), [1, 2, 3]],
    [makeNumberSpec({value: -2147483648}), [10]],
  ];
  for (const [spec, expectedSlots] of cases) {
    const layout = siglusNumberGlyphLayout(spec, glyphFor);
    assert.ok(layout, `layout exists for ${JSON.stringify(spec)}`);
    assert.deepEqual([...layout.slots], expectedSlots, `slots for ${JSON.stringify(spec)}`);
    draws.length = 0;
    const composite = await siglusNumberGraphic(
      {
        numberGraphicCache: new Map(),
        objectGraphic: async (_name, cut) => cuts[cut],
      },
      'digits',
      spec,
    );
    assert.ok(composite, 'composite number graphic built');
    assert.deepEqual(
      draws,
      layout.glyphs.map((glyph) => [glyph.cut, glyph.x, glyph.y]),
      `drawImage sequence parity for ${JSON.stringify(spec)}`,
    );
    assert.equal(composite.width, layout.width, 'composite width parity');
    assert.equal(composite.height, layout.height, 'composite height parity');
    assert.deepEqual(
      [composite.x, composite.y, composite.centerX, composite.centerY],
      [cuts[0].x, cuts[0].y, cuts[0].centerX, cuts[0].centerY],
      'composite geometry comes from the base cut',
    );
  }
  // spaceMod advances by space verbatim (0x603fdd..0x60417e): x = i*5.
  const stepped = siglusNumberGlyphLayout(
    makeNumberSpec({value: 42, spaceMod: 1, space: 5}),
    glyphFor,
  );
  assert.deepEqual(
    stepped.glyphs.map((glyph) => [glyph.cut, glyph.x, glyph.width]),
    [
      [4, 0, NUMBER_WIDTHS[4]],
      [2, 5, NUMBER_WIDTHS[2]],
    ],
  );
  // The default layout returns undefined as soon as any required cut is missing.
  assert.equal(
    siglusNumberGlyphLayout(makeNumberSpec({value: 42, ketaMax: 4, dispZero: 1}), (cut) =>
      cut === 4 ? undefined : cuts[cut],
    ),
    undefined,
  );
});

test('number: missing/invalid cuts stay conservatively DOM-owned until all required cuts decode', () => {
  const cuts = makeNumberCuts();
  const spec = makeNumberSpec({value: -42, ketaMax: 4, dispZero: 1, tumeruSign: 1});
  const layout = siglusNumberGlyphLayout(spec, (cut) => cuts[cut]);
  assert.ok(layout);
  const object = makeNumberObject('digits', spec, layout, cuts);
  const fullState = makeNumberState(cuts);
  assert.equal(siglusNumberGlyphsAvailableFor(fullState, object), true);
  assert.deepEqual(siglusWebGlLiveAssetsFor(fullState, object), {
    maskAvailable: false,
    ganAvailable: false,
    numberGlyphsAvailable: true,
  });
  assert.equal(
    siglusIsWebGlOwnedSprite(object, object.frames[0]),
    false,
    'number requires confirmed numberGlyphsAvailable assets',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(
      object,
      object.frames[0],
      false,
      true,
      siglusWebGlLiveAssetsFor(fullState, object),
    ),
    true,
  );

  // Missing a required sign cut (10) keeps DOM ownership and forms a barrier.
  const missingState = makeNumberState(cuts);
  missingState.graphicCache.delete('digits#10');
  assert.equal(siglusNumberGlyphsAvailableFor(missingState, object), false);
  assert.deepEqual(siglusWebGlLiveAssetsFor(missingState, object), {
    maskAvailable: false,
    ganAvailable: false,
    numberGlyphsAvailable: false,
  });
  assert.equal(
    siglusIsWebGlOwnedSprite(
      object,
      object.frames[0],
      false,
      true,
      siglusWebGlLiveAssetsFor(missingState, object),
    ),
    false,
  );
  assert.equal(
    siglusWebGlNumberGlyphLayout(missingState, object),
    undefined,
    'missing cut yields no glyph layout',
  );

  // Zero-size/invalid cut graphic is rejected too.
  const invalidCuts = cuts.map((graphic) => ({...graphic}));
  invalidCuts[2] = {...invalidCuts[2], width: 0, height: 0};
  const invalidState = makeNumberState(invalidCuts);
  assert.equal(siglusNumberGlyphsAvailableFor(invalidState, object), false);

  // Multi-cut frame tables work as a fallback for synthetic hosts without a cache.
  const frameTableObject = makeNumberObject('digits', spec, layout, cuts, {
    frames: [...cuts],
  });
  assert.equal(siglusNumberGlyphsAvailableFor({}, frameTableObject), true);

  // A single frames[0] is the composite DOM canvas, never mistaken for cut 0.
  const compositeOnly = makeNumberObject('digits', spec, layout, cuts);
  assert.equal(
    siglusNumberGlyphsAvailableFor({}, compositeOnly),
    false,
    'single composite frame without cuts stays DOM-owned',
  );
});

// --- Rect GPU rendering through the real composer ----------------------------

test('rect: compositor uses cached 1x1 white texture, fill RGBA, blend, alpha and colour effects', () => {
  const gl = new MockGl();
  const comp = new SiglusWebGl2Compositor(gl);
  assert.equal(gl.texImages.length, 1, 'one white texture allocated');
  assert.equal(gl.texImages[0].width, 1);
  assert.equal(gl.texImages[0].height, 1);
  assert.deepEqual(gl.texImages[0].pixels.slice(0, 4), [255, 255, 255, 255]);
  const white = gl.texImages[0].texture;

  const color = {
    mono: 64,
    reverse: 0,
    bright: 10,
    dark: 5,
    colorR: 200,
    colorG: 100,
    colorB: 50,
    colorRate: 128,
    addR: 4,
    addG: 6,
    addB: 8,
  };
  const quad = makeRenderQuad({
    name: '',
    order: 3,
    layer: 2,
    blend: 1,
    alphaByte: 200,
    color,
    rect: {x: 10, y: 12, width: 20, height: 10, r: 10, g: 20, b: 30, a: 255},
  });
  comp.renderScene(
    {
      now: 0,
      width: 100,
      height: 50,
      quads: [quad],
      stageEffects: [],
      quake: {dx: 0, dy: 0, zoomPermille: 1000, active: false},
    },
    {textureForQuad: () => undefined},
  );
  assert.equal(gl.draws.length, 1, 'rect draws one fill quad');
  const draw = gl.draws[0];
  assert.equal(draw.texture0, white, 'rect fill samples the white texture');
  assert.equal(draw.mode, gl.TRIANGLES);
  assert.equal(draw.count, 6);
  // Vertex layout: pos2, uv2, color4. Fill RGB and alpha*alphaByte.
  assert.deepEqual(draw.vertices.slice(0, 4), [10, 12, 0, 0]);
  assert.deepEqual(draw.vertices.slice(4, 8), [
    Math.fround(10 / 255),
    Math.fround(20 / 255),
    Math.fround(30 / 255),
    Math.fround(200 / 255),
  ]);
  const resolved = siglusComposerResolveColor({color, alphaByte: 200});
  const constants = siglusShaderConstants(resolved.bytes);
  assert.deepEqual(draw.uniforms.uColor0, [...constants.c0]);
  assert.deepEqual(draw.uniforms.uColor1, [...constants.c1]);
  assert.deepEqual(draw.uniforms.uColor2, [...constants.c2]);
  const blend = siglusBlendGlState(1);
  assert.deepEqual(draw.blendFunc, [blend.srcRgb, blend.dstRgb, blend.srcAlpha, blend.dstAlpha]);
  assert.deepEqual(draw.blendEquation, [blend.equationRgb, blend.equationAlpha]);
  // Repeated renders reuse the single cached white texture.
  comp.renderScene(
    {
      now: 0,
      width: 100,
      height: 50,
      quads: [quad],
      stageEffects: [],
      quake: {dx: 0, dy: 0, zoomPermille: 1000, active: false},
    },
    {textureForQuad: () => undefined},
  );
  assert.equal(gl.texImages.filter((entry) => entry.width === 1 && entry.height === 1).length, 1);
  comp.dispose();
  for (const kind of Object.keys(gl.live)) assert.equal(gl.live[kind].size, 0, `leaked ${kind}`);
  assert.ok(gl.deleted.texture.includes(white), 'white texture deleted on dispose');
});

test('rect: compositor clips bounds, supports left/top/right/bottom form, and skips empty/hidden rects', () => {
  const gl = new MockGl();
  const comp = new SiglusWebGl2Compositor(gl);
  const quad = makeRenderQuad({
    name: '',
    rect: {left: 5, top: 5, right: 25, bottom: 15, r: 255, g: 0, b: 0, a: 128},
    clip: {enabled: true, left: 5, top: 5, right: 25, bottom: 15},
    corners: corners(5, 5, 20, 10),
  });
  comp.renderScene(
    {
      now: 0,
      width: 100,
      height: 50,
      quads: [quad],
      stageEffects: [],
      quake: {dx: 0, dy: 0, zoomPermille: 1000, active: false},
    },
    {textureForQuad: () => undefined},
  );
  assert.equal(gl.draws.length, 1);
  assert.equal(gl.draws[0].scissorEnabled, true, 'destination clip uses scissor');
  assert.deepEqual(gl.draws[0].scissor, [5, 35, 20, 10], 'stage y flips into GL scissor');

  const emptyRects = [
    makeRenderQuad({
      rect: {left: 10, top: 10, right: 10, bottom: 20, r: 1, g: 2, b: 3, a: 255},
      corners: corners(10, 10, 0, 10),
    }),
    makeRenderQuad({
      rect: {left: 10, top: 10, right: 5, bottom: 20, r: 1, g: 2, b: 3, a: 255},
      corners: corners(10, 10, 0, 10),
    }),
    makeRenderQuad({
      rect: {x: 10, y: 10, width: 0, height: 10, r: 1, g: 2, b: 3, a: 255},
    }),
    makeRenderQuad({
      rect: {left: 10, top: 10, right: 20, bottom: 20, r: 1, g: 2, b: 3, a: 0},
      corners: corners(10, 10, 10, 10),
    }),
  ];
  comp.renderScene(
    {
      now: 0,
      width: 100,
      height: 50,
      quads: emptyRects,
      stageEffects: [],
      quake: {dx: 0, dy: 0, zoomPermille: 1000, active: false},
    },
    {textureForQuad: () => undefined},
  );
  assert.equal(gl.draws.length, 1, 'empty/transparent rects submit no draw');

  // Source clip crops the solid fill corners just like the DOM clipPath.
  const cropped = makeRenderQuad({
    rect: {left: 0, top: 0, right: 20, bottom: 10, r: 255, g: 255, b: 255, a: 255},
    sourceClip: {enabled: true, left: 5, top: 2, right: 15, bottom: 8},
    corners: corners(0, 0, 20, 10),
  });
  comp.renderScene(
    {
      now: 0,
      width: 100,
      height: 50,
      quads: [cropped],
      stageEffects: [],
      quake: {dx: 0, dy: 0, zoomPermille: 1000, active: false},
    },
    {textureForQuad: () => undefined},
  );
  assert.equal(gl.draws.length, 2);
  assert.deepEqual(gl.draws[1].vertices.slice(0, 2), [5, 2], 'source-clip cropped TL');
  comp.dispose();
});

// --- Presenter: rect/number quad emission ------------------------------------

test('presenter: rect keeps foreground sprites GL-owned and folds parent/own transforms', () => {
  const {presenter, frames} = makePresenterHarness();
  const state = makeState();
  const dimmer = makeRectObject(
    {left: 10, top: 20, right: 110, bottom: 80, r: 0, g: 0, b: 0, a: 128},
    {order: 0, x: 30, y: 40, scale: [500, 1000]},
  );
  const hero = makeSprite('hero', makeGraphic(20, 30), {order: 10, layer: 0});
  const rendered = renderWebGlSceneInternal(state, presenter, [dimmer, hero], undefined, T0, null);
  assert.equal(state.webglHybridBarrier, undefined, 'rect dimmer forms no barrier');
  assert.equal(state.webglHybridFallbackCount, 0);
  assert.equal(rendered.drawn.has('hero'), true, 'hero above dimmer stays GPU-owned');
  assert.equal(
    rendered.drawn.has(siglusWebGlRectMarkerToken(dimmer.frames[0], 0, 0, undefined)),
    true,
    'rect placeholder token is recorded as GL-drawn',
  );
  const scene = frames.at(-1).scene;
  assert.equal(scene.quads.length, 2);
  const rectQuad = scene.quads[0];
  assert.deepEqual(rectQuad.rect, dimmer.rect);
  assert.deepEqual(
    rectQuad.corners.map((point) => point.map((value) => Math.round(value * 1e6) / 1e6)),
    [
      [40, 60],
      [90, 60],
      [90, 120],
      [40, 120],
    ],
    'rect placed x+left/y+top then scaled like a regular sprite quad',
  );

  // Parent scale/translation folds into the child rect's corners.
  const childRect = makeRectObject(
    {left: 0, top: 0, right: 40, bottom: 30, r: 1, g: 2, b: 3, a: 255},
    {order: 0, x: 20, y: 10},
  );
  const parent = makeSprite('parent', makeGraphic(8, 8), {
    order: 0,
    x: 100,
    y: 50,
    scale: [500, 500],
    children: new Map([[0, childRect]]),
  });
  const {presenter: parentPresenter, frames: parentFrames} = makePresenterHarness();
  const parentState = makeState();
  const parentRendered = renderWebGlSceneInternal(
    parentState,
    parentPresenter,
    [parent],
    undefined,
    T0,
    null,
  );
  assert.equal(parentState.webglHybridBarrier, undefined);
  assert.equal(parentRendered.drawn.has('parent'), true);
  assert.ok(parentRendered.drawn.size >= 2, 'parent and child rect tokens are drawn');
  const parentScene = parentFrames.at(-1).scene;
  const childQuad = parentScene.quads[0].children[0];
  assert.deepEqual(
    childQuad.corners.map((point) => point.map((value) => Math.round(value * 1e6) / 1e6)),
    [
      [110, 55],
      [130, 55],
      [130, 70],
      [110, 70],
    ],
    'child rect folds parent translation and scale (0x638350)',
  );
});

test('presenter: number emits one GL quad per visible glyph cut and caches cut textures', () => {
  const cuts = makeNumberCuts();
  const spec = makeNumberSpec({value: 42, ketaMax: 4, dispZero: 1, space: 2});
  const layout = siglusNumberGlyphLayout(spec, (cut) => cuts[cut]);
  assert.ok(layout);
  const numberObject = makeNumberObject('digits', spec, layout, cuts, {
    order: 0,
    x: 100,
    y: 40,
  });
  const hero = makeSprite('hero', makeGraphic(20, 30), {order: 10, layer: 0});
  const state = makeNumberState(cuts);
  const {presenter, uploads, pinned, frames} = makePresenterHarness();
  const rendered = renderWebGlSceneInternal(
    state,
    presenter,
    [numberObject, hero],
    undefined,
    T0,
    null,
  );
  assert.equal(state.webglHybridBarrier, undefined, 'available number object forms no barrier');
  assert.equal(state.webglHybridFallbackCount, 0);
  assert.equal(rendered.drawn.has('digits'), true);
  assert.equal(rendered.drawn.has('hero'), true);
  const glyphQuads = frames.at(-1).scene.quads.filter((quad) => quad.name === 'digits');
  assert.equal(glyphQuads.length, layout.glyphs.length, 'one GL quad per visible glyph');
  assert.ok(glyphQuads.length >= 4, 'zero-padded multi-digit value emits multiple quads');
  glyphQuads.forEach((quad, index) => {
    const glyph = layout.glyphs[index];
    assert.equal(quad.pattern, glyph.cut, 'glyph quad pattern selects its cut');
    assert.equal(quad.width, glyph.width);
    assert.equal(quad.height, glyph.height);
    approx(quad.placedX, numberObject.x + cuts[0].x - cuts[0].centerX + glyph.x);
    approx(quad.placedY, numberObject.y + cuts[0].y - cuts[0].centerY);
  });
  // Resolved handles for the glyph quads all point at uploaded cut graphics.
  const resolvedGlyphs = frames.at(-1).resolved.filter((entry) => entry.quad.name === 'digits');
  assert.equal(resolvedGlyphs.length, layout.glyphs.length);
  for (const entry of resolvedGlyphs) {
    assert.ok(entry.handle, 'each glyph quad resolves to an uploaded cut texture');
    assert.equal(entry.handle.kind, 'graphic');
    assert.ok(entry.handle.key.startsWith('number:6:digits:'));
  }
  const distinctCuts = new Set(layout.glyphs.map((glyph) => glyph.cut));
  assert.ok(
    uploads.some((entry) => entry.key.startsWith('number:6:digits:')),
    'cut textures uploaded into the cache',
  );
  assert.equal(
    uploads.filter((entry) => entry.key.startsWith('number:6:digits:')).length,
    distinctCuts.size, // first presentation; repeated cut 0 reuses its cached handle
    'unique cut textures uploaded once each',
  );
  assert.equal(pinned.size, 0, 'all textures unpinned after the present');

  // Second present reuses every cached cut texture.
  const uploadCount = uploads.length;
  renderWebGlSceneInternal(state, presenter, [numberObject, hero], undefined, T0 + 10, null);
  assert.equal(uploads.length, uploadCount, 'repeated present uploads no new textures');
});

test('presenter: number with a missing cut keeps the hybrid DOM fallback barrier', () => {
  const cuts = makeNumberCuts();
  const spec = makeNumberSpec({value: 42});
  const layout = siglusNumberGlyphLayout(spec, (cut) => cuts[cut]);
  const numberObject = makeNumberObject('digits', spec, layout, cuts, {order: 0});
  const hero = makeSprite('hero', makeGraphic(20, 30), {order: 10, layer: 0});
  const state = makeNumberState(cuts);
  state.graphicCache.delete('digits#4');
  const {presenter, uploads, frames} = makePresenterHarness();
  const rendered = renderWebGlSceneInternal(
    state,
    presenter,
    [numberObject, hero],
    undefined,
    T0,
    null,
  );
  assert.deepEqual([...state.webglHybridBarrier], [0, 0], 'missing-cut number is the DOM barrier');
  assert.equal(state.webglHybridFallbackCount, 1, 'hero above the barrier falls back');
  assert.equal(rendered.drawn.has('digits'), false);
  assert.equal(rendered.drawn.has('hero'), false);
  assert.equal(
    uploads.filter((entry) => entry.key.startsWith('number:')).length,
    0,
    'no glyph textures uploaded while cuts are missing',
  );
  const resolved = frames.at(-1).resolved;
  assert.equal(resolved[0].handle, undefined, 'number composite not uploaded by GL');
  assert.equal(resolved[1].handle, undefined, 'foreground above barrier not uploaded by GL');
});

// --- Display integration: DOM-skip, restoration, context loss, disposal ------

test('display: create_rect GPU placeholder hides in GL, restores on wipe/failure, and re-hides', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const display = makeWebGlDisplay(t, harness, 1000);
  const rect = makeRectObject(
    {left: 10, top: 20, right: 110, bottom: 80, r: 0, g: 0, b: 0, a: 200},
    {order: 0, x: 30, y: 40},
  );
  const hero = makeSprite('hero', makeGraphic(20, 30), {order: 10});
  const drawsBefore = harness.drawImageCalls;
  await display.show([rect, hero], 0, () => {});

  const stats = display.compositorStats();
  assert.equal(stats.hybridBarrier, undefined, 'no barrier from rect dimmer');
  assert.equal(stats.hybridDomFallbackSprites, 0, 'foreground hero stays GL-owned');
  assert.equal(harness.drawImageCalls, drawsBefore, 'no 2D paint for rect or hero');
  const sprites = markedSprites(display);
  assert.equal(sprites.length, 2, 'rect and hero placeholders exist');
  const rectMarker = sprites.find((sprite) => sprite.dataset.siglusWebglSprite === '');
  const heroMarker = sprites.find((sprite) => sprite.dataset.siglusWebglSprite === 'hero');
  assert.ok(rectMarker && heroMarker);
  assert.equal(rectMarker.style.display, 'none', 'GPU-drawn rect placeholder hidden');
  assert.equal(heroMarker.style.display, 'none', 'foreground sprite placeholder hidden');
  const gl = harness.glInstances[0];
  assert.ok(gl.draws.length >= 2, 'GL drew the rect fill and the hero sprite');
  assert.ok(
    gl.vertexUploads.some((data) => data.includes(0)),
    'rect quad vertices uploaded to the compositor',
  );

  // DOM wipe restores the rect paint (token persists for re-hiding).
  display.wipe = {playState: 'running'};
  assert.equal(display.presentWebGlScene([rect, hero]), true);
  assert.equal(display.webGlCanvas.style.display, 'none');
  assert.equal(rectMarker.style.display, '', 'rect placeholder shown during DOM wipe');
  assert.equal(findCanvases(rectMarker).length, 1, 'rect placeholder painted back');
  assert.ok(harness.drawImageCalls > drawsBefore, 'restore painted via 2D drawImage');

  // Clearing the wipe re-hides the restored marker through its persisted token.
  display.wipe = undefined;
  assert.equal(display.presentWebGlScene([rect, hero]), true);
  assert.equal(display.webGlCanvas.style.display, '');
  assert.equal(rectMarker.style.display, 'none', 'restored rect placeholder re-hidden');

  // Context loss restores immediately without a present; dispose leaves no GL leaks.
  assert.ok(
    display.webGlCanvas._listeners.some((entry) => entry.type === 'webglcontextlost'),
    'context-loss listener exists',
  );
  loseContext(harness, gl);
  assert.equal(display.compositorStats().presented, false);
  assert.equal(rectMarker.style.display, '', 'context loss shows rect placeholder');
  assert.ok(findCanvases(rectMarker).length >= 1, 'context loss paints rect back');
  display.dispose();
  for (const kind of Object.keys(gl.live)) assert.equal(gl.live[kind].size, 0, `leaked ${kind}`);
});

test('display: number glyphs draw on GPU, missing cuts fall back to DOM, context restore recovers', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const display = makeWebGlDisplay(t, harness, 2000);
  const cuts = makeNumberCuts();
  const spec = makeNumberSpec({value: -42, ketaMax: 3, tumeruSign: 1, space: 1});
  const layout = siglusNumberGlyphLayout(spec, (cut) => cuts[cut]);
  const numberObject = makeNumberObject('digits', spec, layout, cuts, {
    order: 0,
    x: 120,
    y: 50,
  });
  const hero = makeSprite('hero', makeGraphic(20, 30), {order: 10});

  // Missing digit cuts: conservative DOM fallback with the number as barrier.
  const drawsBefore = harness.drawImageCalls;
  await display.show([numberObject, hero], 0, () => {});
  let stats = display.compositorStats();
  assert.deepEqual([...stats.hybridBarrier], [0, 0], 'missing-cut number is a barrier');
  assert.equal(stats.hybridDomFallbackSprites, 1);
  assert.equal(markedSprites(display).length, 0, 'DOM path creates no GL placeholders');
  assert.ok(findCanvases(display.objectLayer).length >= 2, 'DOM canvases painted');
  assert.ok(harness.drawImageCalls > drawsBefore, 'DOM fallback uses 2D paints');

  // Decode every required cut (the real display.graphicCache shape) and present again.
  cuts.forEach((graphic, cut) => display.graphicCache.set(`digits#${cut}`, {graphic}));
  const drawsBeforeGpu = harness.drawImageCalls;
  await display.show([numberObject, hero], 0, () => {});
  stats = display.compositorStats();
  assert.equal(stats.hybridBarrier, undefined, 'available number removes the barrier');
  assert.equal(stats.hybridDomFallbackSprites, 0);
  assert.equal(harness.drawImageCalls, drawsBeforeGpu, 'GPU path skips 2D canvas painting');
  const sprites = markedSprites(display);
  assert.equal(sprites.length, 2, 'number and hero placeholders');
  const numberMarker = sprites.find((sprite) => sprite.dataset.siglusWebglSprite === 'digits');
  const heroMarker = sprites.find((sprite) => sprite.dataset.siglusWebglSprite === 'hero');
  assert.ok(numberMarker && heroMarker);
  assert.equal(numberMarker.style.display, 'none');
  assert.equal(heroMarker.style.display, 'none');
  const gl = harness.glInstances[0];
  assert.ok(gl.draws.length >= 2, 'multi-glyph number drew per-glyph quads');
  assert.ok(
    gl.texImages.some(
      (entry) => entry.width === NUMBER_WIDTHS[10] || entry.width === NUMBER_WIDTHS[4],
    ),
    'glyph cut textures uploaded',
  );

  // Context loss restores placeholders; restored context re-presents and re-hides.
  loseContext(harness, gl);
  assert.equal(numberMarker.style.display, '', 'number placeholder restored on loss');
  assert.equal(heroMarker.style.display, '');
  assert.ok(findCanvases(numberMarker).length >= 1, 'composite number DOM fallback painted');
  const texturesBeforeRestore = gl.texImages.length;
  restoreContext(harness, gl);
  stats = display.compositorStats();
  assert.equal(stats.presented, true, 'context restored re-presented the remembered scene');
  assert.equal(numberMarker.style.display, 'none', 'number placeholder re-hidden after restore');
  assert.equal(heroMarker.style.display, 'none');
  assert.ok(gl.texImages.length > texturesBeforeRestore, 'glyph cuts re-uploaded lazily');
  assert.ok(
    gl.texImages.filter((entry) => entry.width === 1 && entry.height === 1).length >= 2,
    'context restore allocates a fresh white texture',
  );
  display.dispose();
});

test('display: context-loss recovery recreates the white texture and disposes every current GL resource', async (t) => {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const display = makeWebGlDisplay(t, harness, 3000);
  const rect = makeRectObject(
    {left: 0, top: 0, right: 200, bottom: 100, r: 5, g: 6, b: 7, a: 255},
    {order: 0},
  );
  await display.show([rect], 0, () => {});
  const gl = harness.glInstances[0];
  const initialWhite = gl.texImages.filter((entry) => entry.width === 1 && entry.height === 1);
  assert.equal(initialWhite.length, 1, 'one 1x1 white texture cached initially');
  const whiteBefore = initialWhite[0].texture;
  const imageCountBefore = gl.texImages.length;

  // Context loss drops records without GL deletes (resources vanish with the context).
  loseContext(harness, gl);
  restoreContext(harness, gl);
  assert.equal(display.compositorStats().presented, true);
  const whitesAfter = gl.texImages.filter((entry) => entry.width === 1 && entry.height === 1);
  assert.equal(whitesAfter.length, 2, 'restore recreates the cached white texture lazily');
  assert.notEqual(whitesAfter[1].texture, whiteBefore, 'restored white texture is a new handle');
  assert.ok(gl.texImages.length > imageCountBefore, 'fresh GPU texture allocated after restore');

  // Dispose deletes every current live GL object exactly once.
  display.dispose();
  for (const kind of Object.keys(gl.live)) {
    assert.equal(gl.live[kind].size, 0, `no live ${kind} leaked`);
  }
  assert.ok(gl.deleted.texture.includes(whitesAfter[1].texture), 'restored white texture deleted');
});

function makeState() {
  return {
    width: 800,
    height: 600,
    compositorModeValue: 'webgl2',
    resolvedCompositorModeValue: 'webgl2',
    webglPresented: false,
    webglDisposed: false,
    webglPresentCount: 0,
    webglPresentFailures: 0,
  };
}
