import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {SiglusDisplay} from '../dist/engines/siglus/display.js';
import {
  partitionSiglusHybridZOrder,
  siglusIntEventNeedsContinuousFrames,
  siglusIsGlOwnedForHybridBarrier,
  siglusObjectNeedsContinuousFrames,
  siglusStageObjectHasVisualContent,
  siglusStartWebGlWipe,
  siglusWebGlLiveQuakeUniforms,
  siglusWebGlWipeActive,
} from '../dist/engines/siglus/display-webgl.js';
import {
  evaluateSiglusSceneFrame,
  siglusGanSequenceKey,
} from '../dist/engines/siglus/webgl/frame-clock.js';
import {
  siglusHitButtonInfoForObject,
  siglusHitTestDrawObjects,
} from '../dist/engines/siglus/webgl/hit-test.js';
import {readGan} from '../dist/formats/siglus/gan.js';
import {discoverScenes} from '../tools/siglus-corpus-sweep.mjs';

/**
 * Phase 9 slice 11: replay real captured multi-layer stage scenes (plus
 * synthetic reproductions of the heaviest real stage compositions mined
 * from all 8 corpus games) through the full WebGL2 presenter
 * (`SiglusDisplay`, `compositorMode: 'webgl2'`) behind a recording
 * mock-GL context in pure headless Node — zero Chromium.
 *
 * Native references (anemoi SiglusEngine.exe 1.1.141.3, objdump-verified
 * in the display-webgl.ts header): draw-order comparator 0x6143c0,
 * ranged-effect gate 0x61fe60, intEvent eval 0x5d3d40, GAN tick
 * 0x69243c, quake calc 0x60a3a0, wipe clock 0x630f54..0x630ff1,
 * capture writer 0x66ce20, blend setter 0x70e010.
 *
 * Every replay asserts: 0 exceptions, 0 NaN/Infinity vertex attributes
 * or uniforms (the mock records every buffer upload and uniform call),
 * exact hybrid z-order barrier invariants vs `partitionSiglusHybridZOrder`,
 * exact `captureStage` + `webglHitAt` consistency vs the direct hit-test
 * on the same evaluated scene, and 0 leaked GL handles after `dispose()`.
 * Synthetic scenes always run; real-corpus scenes skip cleanly when a
 * game volume is unmounted. No wall-clock durations are asserted.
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
// Records every vertex-buffer upload and uniform call so replays can
// assert 0 NaN/Infinity attributes/uniforms, and tracks live handles so
// double-deletes throw and leaks are observable after dispose().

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
    this.bufferUploads = [];
    this.uniformLog = [];
    this.events = [];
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
  createShader() {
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
  recordUniform(name, values) {
    const copied = [...values];
    this.uniformValues.set(name, copied);
    this.uniformLog.push({name, values: copied});
    this.events.push({kind: 'uniform', name, values: copied});
  }
  uniform1i(loc, ...values) {
    this.recordUniform(loc?.name, values);
  }
  uniform1f(loc, ...values) {
    this.recordUniform(loc?.name, values);
  }
  uniform2f(loc, ...values) {
    this.recordUniform(loc?.name, values);
  }
  uniform3f(loc, ...values) {
    this.recordUniform(loc?.name, values);
  }
  uniform4f(loc, ...values) {
    this.recordUniform(loc?.name, values);
  }
  uniformMatrix4fv(loc, _transpose, values) {
    this.recordUniform(loc?.name, [...values]);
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
  recordBufferData(data) {
    if (ArrayBuffer.isView(data)) this.bufferUploads.push(Array.from(data));
    else if (data instanceof ArrayBuffer)
      this.bufferUploads.push(Array.from(new Float32Array(data)));
  }
  bufferData(_target, data) {
    this.recordBufferData(data);
  }
  bufferSubData(_target, _offset, data) {
    this.recordBufferData(data);
  }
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
  blendFuncSeparate(...args) {
    this.events.push({kind: 'blendFuncSeparate', values: [...args]});
  }
  blendEquationSeparate() {}
  scissor(...args) {
    this.events.push({kind: 'scissor', values: [...args]});
  }
  viewport(...args) {
    this.events.push({kind: 'viewport', values: [...args]});
  }
  clearColor(...args) {
    this.events.push({kind: 'clearColor', values: [...args]});
  }
  clear() {
    this.clears++;
  }
  drawElements(mode, count, type, offset) {
    this.draws.push({mode, count, type, offset});
    this.events.push({kind: 'draw', count});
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
  liveCounts() {
    const counts = {};
    for (const [kind, set] of Object.entries(this.live)) counts[kind] = set.size;
    return counts;
  }
  fireContextLost() {
    this.contextLostFlag = true;
    const event = {type: 'webglcontextlost', preventDefault() {}};
    for (const entry of this.canvas?._listeners ?? []) {
      if (entry.type === 'webglcontextlost') entry.fn(event);
    }
  }
}

function glMark(gl) {
  return {
    uploads: gl.bufferUploads.length,
    uniforms: gl.uniformLog.length,
    events: gl.events.length,
  };
}

function assertFiniteSince(gl, mark, label) {
  for (let i = mark.uploads; i < gl.bufferUploads.length; i++) {
    const upload = gl.bufferUploads[i];
    for (let j = 0; j < upload.length; j++) {
      assert.ok(
        Number.isFinite(upload[j]),
        `${label}: non-finite vertex attribute upload#${i}[${j}]=${upload[j]}`,
      );
    }
  }
  for (let i = mark.uniforms; i < gl.uniformLog.length; i++) {
    const {name, values} = gl.uniformLog[i];
    for (const value of values) {
      assert.ok(Number.isFinite(value), `${label}: non-finite uniform ${name}=${value}`);
    }
  }
  for (let i = mark.events; i < gl.events.length; i++) {
    const event = gl.events[i];
    if (!event.values) continue;
    for (const value of event.values) {
      assert.ok(Number.isFinite(value), `${label}: non-finite ${event.kind} value ${value}`);
    }
  }
}

function assertNoLeakedHandles(gl, label) {
  const counts = gl.liveCounts();
  for (const [kind, count] of Object.entries(counts)) {
    assert.equal(count, 0, `${label}: leaked ${kind} handles after dispose: ${count}`);
  }
}

// --- Fake DOM with a recording 2D context -------------------------------------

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
      return {width, height, data: new Uint8ClampedArray(width * height * 4).fill(255)};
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
    return {
      left: 0,
      top: 0,
      width: this._rectWidth ?? 800,
      height: this._rectHeight ?? 600,
      right: 800,
      bottom: 600,
    };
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

// --- Factories and replay invariants ------------------------------------------

function makeGraphic(width = 8, height = 8, {pixels = true, alphaEdge = false} = {}) {
  const graphic = {
    image: {width, height},
    width,
    height,
    x: 0,
    y: 0,
    centerX: 0,
    centerY: 0,
  };
  if (pixels) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const at = (y * width + x) * 4;
        data[at] = 200;
        data[at + 1] = 120;
        data[at + 2] = 40;
        data[at + 3] = alphaEdge && x < 2 ? 0 : 255;
      }
    }
    graphic.pixels = data;
  }
  return graphic;
}

function makeSprite(name, graphic, extra = {}) {
  return {
    name,
    type: 0,
    frames: graphic ? [graphic] : [],
    x: 10,
    y: 20,
    visible: true,
    pattern: 0,
    layer: 0,
    order: 0,
    ...extra,
  };
}

function makeWebGlDisplay(t, harness, {width = 800, height = 600, now = 100000, config} = {}) {
  let clock = now;
  let tick = null;
  let rafRequests = 0;
  let cancelled = 0;
  const root = harness.fakeDoc.createElement('div');
  root._root = true;
  const display = new SiglusDisplay(
    root,
    new Map(),
    config ?? new Map(),
    width,
    height,
    new AbortController().signal,
    () => {},
    {root, changed() {}, report() {}},
    () => {},
    () => false,
    undefined,
    undefined,
    undefined,
    {
      compositorMode: 'webgl2',
      now: () => clock,
      requestAnimationFrame: (callback) => {
        rafRequests++;
        tick = callback;
        return 5000 + rafRequests;
      },
      cancelAnimationFrame: () => {
        cancelled++;
      },
    },
  );
  const rig = {
    display,
    root,
    setClock(value) {
      clock = value;
    },
    getClock: () => clock,
    pendingTick: () => tick,
    rafRequests: () => rafRequests,
    cancelled: () => cancelled,
    driveTick(at) {
      clock = at;
      const callback = tick;
      tick = null;
      if (callback) callback(at);
      return callback !== null;
    },
  };
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  assert.equal(display.resolvedCompositorMode, 'webgl2');
  return rig;
}

function glOf(harness) {
  const gl = harness.glInstances[0];
  assert.ok(gl, 'mock GL instance exists');
  return gl;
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
  return display.captureStage(x, y, limit);
}

/**
 * Present `objects` once at the rig clock and assert the presentation
 * invariants shared by every replay: no throw, finite GL traffic, no
 * new present failures, and an exact hybrid-barrier match.
 */
function replayPresent(rig, gl, objects, {background, label = 'replay'} = {}) {
  const {display} = rig;
  const failuresBefore = display.compositorStats().presentFailures;
  const mark = glMark(gl);
  let presented;
  try {
    presented = display.presentWebGlScene(objects, background ? {background} : {});
  } catch (error) {
    assert.fail(`${label}: present threw: ${error?.stack ?? error}`);
  }
  assert.equal(presented, true, `${label}: presentWebGlScene must succeed`);
  assertFiniteSince(gl, mark, label);
  const stats = display.compositorStats();
  assert.equal(stats.presented, true, `${label}: presented`);
  assert.equal(stats.presentFailures, failuresBefore, `${label}: no present failures`);
  // Replicate the presenter's first-contributor graphic index exactly
  // (`buildGraphicIndex` in display-webgl.ts) for the classifier frame.
  const indexByKey = new Map();
  const visitIndex = (object) => {
    if (object.name && !object.text && !object.movie) {
      object.frames?.forEach((graphic, pattern) => {
        const key = `${object.name}\u0000${pattern}`;
        if (graphic && 'image' in graphic && !indexByKey.has(key)) {
          indexByKey.set(key, graphic);
        }
      });
    }
    for (const child of object.children?.values() ?? []) visitIndex(child);
  };
  for (const object of objects) visitIndex(object);
  const partition = partitionSiglusHybridZOrder(objects, (object) =>
    siglusIsGlOwnedForHybridBarrier(
      display,
      object,
      object.frames?.[object.pattern] ?? indexByKey.get(`${object.name}\u0000${object.pattern}`),
    ),
  );
  if (partition.barrier) {
    assert.deepEqual(
      stats.hybridBarrier ? [...stats.hybridBarrier] : undefined,
      [...partition.barrier],
      `${label}: exact hybrid barrier (order, layer)`,
    );
  } else {
    assert.equal(stats.hybridBarrier, undefined, `${label}: no hybrid barrier`);
  }
  const expectedFallback = partition.glAtOrAboveBarrier.filter((object) =>
    siglusStageObjectHasVisualContent(object),
  ).length;
  assert.equal(
    stats.hybridDomFallbackSprites,
    expectedFallback,
    `${label}: exact hybrid DOM fallback count`,
  );
  return {stats, partition};
}

function assertHitConsistency(display, objects, now, points, label) {
  const groups = display.objectButtonGroups;
  for (const [x, y] of points) {
    let viaDisplay;
    try {
      viaDisplay = display.webglHitAt(x, y, now);
    } catch (error) {
      assert.fail(`${label}: webglHitAt(${x},${y}) threw: ${error?.stack ?? error}`);
    }
    const viaDirect = siglusHitTestDrawObjects(
      x,
      y,
      objects,
      now,
      (object, quad) =>
        siglusHitButtonInfoForObject(object, quad, groups ? {activeGroups: groups} : {}),
      {context: {width: display.width, height: display.height}},
    );
    const a = viaDisplay
      ? {
          id: viaDisplay.button.id,
          group: viaDisplay.button.group,
          pixelX: viaDisplay.pixelX,
          pixelY: viaDisplay.pixelY,
        }
      : null;
    const b = viaDirect
      ? {
          id: viaDirect.button.id,
          group: viaDirect.button.group,
          pixelX: viaDirect.pixelX,
          pixelY: viaDirect.pixelY,
        }
      : null;
    assert.deepEqual(a, b, `${label}: hit consistency at (${x},${y})`);
  }
}

function assertCapture(rig, gl, {limit, label = 'capture'} = {}) {
  const {display} = rig;
  const readBefore = gl.readPixelsCalls;
  const capture = captureStageOf(display, 0, 0, limit);
  assert.ok(capture, `${label}: captureStage returns a canvas`);
  return {capture, readDelta: gl.readPixelsCalls - readBefore};
}

function disposeAndAssertNoLeaks(rig, gl, label) {
  rig.display.dispose();
  assertNoLeakedHandles(gl, label);
  // Double dispose must stay a no-op (no double-delete throws either).
  rig.display.dispose();
  assertNoLeakedHandles(gl, `${label} (double dispose)`);
}

// Uniform windows preceding each draw: lets effect/quake tests assert
// exact shader constants per presented quad batch.
function drawUniformWindows(gl, fromEvent = 0) {
  const windows = [];
  let current = [];
  for (let i = fromEvent; i < gl.events.length; i++) {
    const event = gl.events[i];
    if (event.kind === 'uniform') current.push(event);
    else if (event.kind === 'draw') {
      windows.push(current);
      current = [];
    }
  }
  return windows;
}

function windowHasUniformValue(windows, name, predicate) {
  return windows.some((window) =>
    window.some((entry) => entry.name === name && entry.values.some(predicate)),
  );
}

// --- Synthetic heavy compositions (always-on) ---------------------------------
// Shapes mirror the heaviest compositions mined from the real corpus:
// fortune-world 264-object flat stages, tsukikana 76-object stages with
// 49 nested children, ssr/ginharu weather subtrees (27 weather
// children), hoshiori-rikka ny_effects (18 masked objects), tsukikana
// movie-child stages, and anemoi text-child stages.

function flattenQuads(quads, out = []) {
  for (const quad of quads ?? []) {
    out.push(quad);
    flattenQuads(quad.children, out);
  }
  return out;
}

function effectSlot(props, events = new Map()) {
  return {props: new Map(Object.entries(props).map(([k, v]) => [Number(k), v])), events};
}

test('replay nested transforms: 3-deep scaled/rotated hierarchy presents, hits and captures exactly', async (t) => {
  const harness = installFakeDom();
  t.after(() => harness.restore());
  const now = 100000;
  const rig = makeWebGlDisplay(t, harness, {now});
  const {display} = rig;
  const gl = glOf(harness);

  const leafGraphic = makeGraphic(40, 30, {alphaEdge: true});
  const leaf = makeSprite('leaf_btn', leafGraphic, {
    x: 30,
    y: 40,
    order: 5,
    button: {id: 7, group: 2},
    alphaTest: 1,
  });
  const mid = makeSprite('mid', makeGraphic(80, 80, {pixels: false}), {
    x: 100,
    y: 100,
    scale: [500, 2000],
    rotateZ: -450,
    children: new Map([[3, leaf]]),
  });
  const root = makeSprite('root', makeGraphic(120, 90, {pixels: false}), {
    x: 200,
    y: 150,
    scale: [1500, 750],
    rotateZ: 450,
    childSortType: 1,
    children: new Map([[9, mid]]),
  });
  const sibling = makeSprite('sib', makeGraphic(20, 20), {x: 500, y: 400, order: 4});
  const objects = [sibling, root];

  await display.show(objects, 0, () => {});
  assertFiniteSince(gl, glMark(gl), 'nested show (cumulative scan from now)');
  const stats = display.compositorStats();
  assert.equal(stats.presented, true);
  // The DOM button is the barrier, at the top: every GL sprite below
  // it (root/mid/sibling) still draws in the GL canvas.
  assert.deepEqual([...stats.hybridBarrier], [5, 0], 'button barrier at the top of the hierarchy');
  // Depth-first flattening places the order-4 sibling after the
  // button subtree, so the sequence arm (not just the tuple arm)
  // conservatively falls it back to DOM; root+mid stay on GPU.
  assert.equal(stats.hybridDomFallbackSprites, 1, 'sibling falls back by sequence position');
  assert.ok(stats.compositor.quadsDrawn >= 2, 'root+mid textures drawn (button stays DOM)');
  const byName = new Map(markedSprites(display).map((el) => [el.dataset.siglusWebglSprite, el]));
  assert.equal(byName.get('root')?.style.display, 'none', 'root GL-drawn and hidden');
  assert.equal(byName.get('mid')?.style.display, 'none', 'mid GL-drawn and hidden');
  if (byName.has('sibling') || byName.has('sib')) {
    const sib = byName.get('sibling') ?? byName.get('sib');
    assert.notEqual(sib.style.display, 'none', 'fallback sibling stays DOM-visible');
  }
  const buttons = display.stage.querySelectorAll('[data-siglus-button]');
  assert.equal(buttons.length, 1);
  assert.equal(Number(buttons[0].dataset.siglusButton), 7);

  // Exact hit consistency at the evaluated leaf centroid + corners.
  const scene = evaluateSiglusSceneFrame(new Map(objects.map((o, i) => [i, o])), now, {
    width: 800,
    height: 600,
  });
  const leafQuad = flattenQuads(scene.quads).find((q) => q.name === 'leaf_btn');
  assert.ok(leafQuad, 'leaf quad evaluated');
  const cx = leafQuad.corners.reduce((s, p) => s + p[0], 0) / 4;
  const cy = leafQuad.corners.reduce((s, p) => s + p[1], 0) / 4;
  assertHitConsistency(
    display,
    objects,
    now,
    [
      [cx, cy],
      [2, 2],
      [798, 598],
    ],
    'nested',
  );
  const hit = display.webglHitAt(cx, cy, now);
  assert.equal(hit?.button.id, 7, 'centroid of transformed leaf hits its button');
  assert.equal(hit?.button.group, 2);

  const {readDelta} = assertCapture(rig, gl, {label: 'nested capture'});
  assert.ok(readDelta >= 1, 'captureStage reads the GL framebuffer');
  disposeAndAssertNoLeaks(rig, gl, 'nested transforms');
});

test('replay ranged/screen effects: 70.* screen, 38.* ranged gate and 65.1.* EXCALL slot fold exactly once', (t) => {
  const harness = installFakeDom();
  t.after(() => harness.restore());
  const now = 200000;
  const rig = makeWebGlDisplay(t, harness, {now});
  const {display} = rig;
  const gl = glOf(harness);

  const low = makeSprite('low', makeGraphic(16, 16), {order: 10, layer: 6, x: 0, y: 0});
  const high = makeSprite('high', makeGraphic(16, 16), {order: 500, layer: 6, x: 100, y: 0});
  const objects = [high, low];
  display.stageEffects = new Map([
    // Screen slot: bright 51 for every quad (prop 5).
    ['70.0', effectSlot({5: 51})],
    // Ranged slot: mono 200 only for order 10..100, layer 5..7 (props 3/28/29/33/34).
    ['38.0', effectSlot({3: 200, 28: 10, 29: 100, 33: 5, 34: 7})],
    // EXCALL front slot behind the allocation gate: addR 128 (prop 11),
    // ranged over the whole stage (props 28/29 order, 33/34 layer).
    ['65.1.0', effectSlot({11: 128, 28: -1000000, 29: 1000000, 33: -1000000, 34: 1000000})],
  ]);
  display.excallAllocated = true;

  const eventMark = gl.events.length;
  replayPresent(rig, gl, objects, {label: 'effects present'});
  const windows = drawUniformWindows(gl, eventMark);
  assert.ok(windows.length >= 2, `expected per-quad draw windows, got ${windows.length}`);
  // c0 = [mono/255, reverse, bright/255, dark]; c2[0] = addR/255.
  assert.ok(
    windowHasUniformValue(windows, 'uColor0', (v, i) => i === 0 && Math.abs(v - 200 / 255) < 1e-9),
    'in-range quad carries ranged mono 200',
  );
  assert.ok(
    windowHasUniformValue(
      windows,
      'uColor0',
      (_v, i, arr) => i === 2 && Math.abs(arr[2] - 51 / 255) < 1e-9,
    ),
    'screen bright 51 reaches a quad',
  );
  assert.ok(
    windowHasUniformValue(windows, 'uColor2', (v, i) => i === 0 && Math.abs(v - 128 / 255) < 1e-9),
    'allocated EXCALL slot folds addR 128',
  );

  // Unallocated EXCALL: the 65.1.* slot must not fold (gate 0x62036b).
  display.excallAllocated = false;
  const gatedMark = gl.events.length;
  replayPresent(rig, gl, objects, {label: 'effects gated'});
  const gatedWindows = drawUniformWindows(gl, gatedMark);
  assert.equal(
    windowHasUniformValue(
      gatedWindows,
      'uColor2',
      (v, i) => i === 0 && Math.abs(v - 128 / 255) < 1e-9,
    ),
    false,
    'unallocated EXCALL addR must not reach any quad uniform',
  );

  // Synthesized slots: with no live slot map, setRangedEffects
  // aggregates become a 38.* slot whose range props (28/33 begin)
  // gate per quad (slotFromScreenEffect, gate 0x61fe60).
  display.stageEffects = undefined;
  display.setRangedEffects(
    [
      {
        value: {
          x: 0,
          y: 0,
          z: 0,
          mono: 200,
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
          events: new Map(),
        },
        includes: () => true,
        range: {startOrder: 10, startLayer: 5, endOrder: 100, endLayer: 7},
      },
    ],
    () => [200, 0],
  );
  const synthMark = gl.events.length;
  replayPresent(rig, gl, objects, {label: 'effects synthesized ranged slot'});
  const synthWindows = drawUniformWindows(gl, synthMark);
  assert.ok(
    windowHasUniformValue(
      synthWindows,
      'uColor0',
      (v, i) => i === 0 && Math.abs(v - 200 / 255) < 1e-9,
    ),
    'synthesized 38.* slot folds mono 200 for the in-range quad',
  );
  disposeAndAssertNoLeaks(rig, gl, 'ranged/screen effects');
});

test('replay masks: decoded mask graphic draws on GPU with animated offset; missing graphic stays DOM', async (t) => {
  const harness = installFakeDom();
  t.after(() => harness.restore());
  const start = 300000;
  const rig = makeWebGlDisplay(t, harness, {now: start});
  const {display} = rig;
  const gl = glOf(harness);

  const hero = makeSprite('hero', makeGraphic(16, 16), {mask: 1, x: 10, y: 20});
  const orphan = makeSprite('orphan', makeGraphic(16, 16), {mask: 9, x: 100, y: 20, order: 2});
  const xEvent = {
    mode: 0,
    from: 2,
    target: 18,
    duration: 1000,
    delay: 0,
    easing: 0,
    started: start,
    endAt: start + 1000,
  };
  const objectMasks = display.objectMasks;
  objectMasks.set(1, {name: 'MaskA', x: 2, y: 16, xEvent});
  objectMasks.set(9, {name: 'missingmask', x: 0, y: 0});
  display.maskGraphics.set('maska', makeGraphic(8, 8));

  await display.show([orphan, hero], 0, () => {});
  const stats = display.compositorStats();
  assert.equal(stats.presented, true);
  assert.equal(stats.textureCache.entries, 2, 'hero + mask textures cached (orphan unresolved)');
  assert.ok(stats.compositor.quadsDrawn >= 1);
  const heroMarked = markedSprites(display).find((el) => el.dataset.siglusWebglSprite === 'hero');
  const orphanMarked = markedSprites(display).find(
    (el) => el.dataset.siglusWebglSprite === 'orphan',
  );
  if (heroMarked) assert.equal(heroMarked.style.display, 'none', 'masked hero GPU-drawn');
  if (orphanMarked) {
    assert.notEqual(orphanMarked.style.display, 'none', 'unresolved mask stays DOM-visible');
  }
  assert.ok(rig.pendingTick(), 'live mask intEvent keeps the loop scheduled');
  const mark = glMark(gl);
  rig.driveTick(start + 500);
  assertFiniteSince(gl, mark, 'animated mask tick');
  assert.ok(display.compositorStats().compositor.quadsDrawn >= 2, 're-present drew again');
  disposeAndAssertNoLeaks(rig, gl, 'masks');
});

test('replay GANs: looping wraps on the unified clock, finite settles at its total, unresolved stays DOM', (t) => {
  const harness = installFakeDom();
  t.after(() => harness.restore());
  const start = 400000;
  const rig = makeWebGlDisplay(t, harness, {now: start});
  const {display} = rig;
  const gl = glOf(harness);
  const ganFrames = [
    {pattern: 0, x: 0, y: 0, alpha: 255, duration: 100},
    {pattern: 1, x: 1, y: 2, alpha: 128, duration: 100},
  ];
  const loopObj = makeSprite('anim', undefined, {
    frames: [makeGraphic(8, 8), makeGraphic(9, 9)],
    gan: {file: 'anim.gan', sequence: 0, loop: true, started: start},
    x: 10,
    y: 20,
  });
  const finiteObj = makeSprite('finite', undefined, {
    frames: [makeGraphic(8, 8), makeGraphic(9, 9)],
    gan: {file: 'anim.gan', sequence: 1, loop: false, started: start},
    x: 100,
    y: 20,
    order: 1,
  });
  const lostObj = makeSprite('lost', undefined, {
    frames: [makeGraphic(8, 8)],
    gan: {file: 'missing.gan', sequence: 0, loop: true, started: start},
    x: 200,
    y: 20,
    order: 2,
  });
  display.ganSequences.set(siglusGanSequenceKey('anim.gan', 0), ganFrames);
  display.ganSequences.set(siglusGanSequenceKey('anim.gan', 1), ganFrames);
  const objects = [lostObj, finiteObj, loopObj];

  // Finite GAN settles exactly at its total (0x69243c rests on the last
  // frame); the unresolved GAN never schedules on its own.
  const finiteSequences = new Map([[siglusGanSequenceKey('anim.gan', 1), ganFrames]]);
  assert.equal(
    siglusObjectNeedsContinuousFrames(finiteObj, start + 199, finiteSequences),
    true,
    'finite GAN live one ms before its total',
  );
  assert.equal(
    siglusObjectNeedsContinuousFrames(finiteObj, start + 200, finiteSequences),
    false,
    'finite GAN settled exactly at its total',
  );
  assert.equal(
    siglusIntEventNeedsContinuousFrames(
      {
        mode: 0,
        from: 0,
        target: 1,
        duration: 100,
        delay: 0,
        easing: 0,
        started: start,
        endAt: start + 100,
      },
      start + 100,
    ),
    false,
    'one-shot intEvent settled at its duration boundary',
  );

  const quadsBefore = display.compositorStats().compositor.quadsDrawn;
  replayPresent(rig, gl, objects, {label: 'gan t0'});
  assert.equal(
    display.compositorStats().compositor.quadsDrawn - quadsBefore,
    2,
    'looping + finite frame-0 quads draw; unresolved GAN stays DOM-owned',
  );
  assert.deepEqual(
    [...display.compositorStats().hybridBarrier],
    [2, 0],
    'the unresolved GAN itself is the hybrid barrier at its tuple',
  );
  const creates0 = display.compositorStats().textureCache.creates;
  assert.ok(rig.pendingTick(), 'looping GAN keeps ticking');
  let mark = glMark(gl);
  rig.driveTick(start + 150);
  assertFiniteSince(gl, mark, 'gan advance');
  assert.ok(
    display.compositorStats().textureCache.creates > creates0,
    'frame-1 cuts uploaded on advance (tick 0x69243c)',
  );
  mark = glMark(gl);
  rig.driveTick(start + 250);
  assertFiniteSince(gl, mark, 'gan wrap/settle');
  // Finite GAN (total 200) has settled by start+250; looping wraps forever.
  assert.ok(rig.pendingTick(), 'looping GAN still scheduled after wrap');
  disposeAndAssertNoLeaks(rig, gl, 'gans');
});

test('replay weather: emitter subtree particles draw finite vertices and keep the loop alive', (t) => {
  const harness = installFakeDom();
  t.after(() => harness.restore());
  const start = 500000;
  const rig = makeWebGlDisplay(t, harness, {now: start});
  const {display} = rig;
  const gl = glOf(harness);
  const children = new Map();
  for (let i = 0; i < 6; i++) {
    children.set(
      i,
      makeSprite(`rain${i}`, makeGraphic(6, 6, {pixels: false}), {
        x: i * 30,
        y: i * 10,
        weather: {mode: 1, params: {0: 5, 1: i}, started: start},
      }),
    );
  }
  const emitter = makeSprite('weather_root', makeGraphic(8, 8, {pixels: false}), {
    children,
  });
  const hero = makeSprite('hero', makeGraphic(16, 16), {order: 5, x: 300, y: 300});
  const objects = [hero, emitter];
  const drawsBefore = gl.draws.length;
  replayPresent(rig, gl, objects, {label: 'weather present'});
  assert.ok(gl.draws.length > drawsBefore, 'weather particles issued drawElements');
  assert.ok(rig.pendingTick(), 'weather keeps the dirty loop scheduled');
  const mark = glMark(gl);
  rig.driveTick(start + 100);
  assertFiniteSince(gl, mark, 'weather tick');
  assert.ok(rig.pendingTick(), 'weather never settles on its own');
  disposeAndAssertNoLeaks(rig, gl, 'weather');
});

test('replay GPU quakes: spec quake shakes in shader, zoom centre is exact, stub quake falls back to DOM', async (t) => {
  const harness = installFakeDom();
  t.after(() => harness.restore());
  const start = 600000;
  const rig = makeWebGlDisplay(t, harness, {now: start});
  const {display} = rig;
  const gl = glOf(harness);
  const hero = makeSprite('hero', makeGraphic(16, 16), {x: 100, y: 100});
  const bg = {name: 'bg', graphic: makeGraphic(800, 600, {pixels: false})};
  await display.show([hero], 0, () => {});
  assert.equal(display.webGlCanvas.style.display, '', 'GL canvas live before quake');

  display.startQuake(0, 100, 2, 1, 20, [1, 0], false, false);
  // The fake WAAPI animation reports 'finished' immediately; a real
  // browser quake animation runs, so mark the entry running (the
  // resolver keys GPU eligibility off the entry playState).
  for (const entry of display.quakes.values()) entry.animation.playState = 'running';
  assert.equal(display.presentWebGlScene([hero]), true);
  assert.equal(display.webGlCanvas.style.display, '', 'GPU quake keeps the GL canvas visible');
  assert.ok(rig.pendingTick(), 'active quake keeps the loop scheduled');
  let mark = glMark(gl);
  rig.setClock(start + 50);
  assert.equal(display.presentWebGlScene([hero], {background: bg}), true);
  assertFiniteSince(gl, mark, 'quake present + background');

  // Zoom quake centre reaches the wipe-composite uniforms verbatim.
  display.clearQuakes();
  display.startZoomQuake(1, 100, 2, 0, 30, 120, -40, false, 'screen');
  for (const entry of display.quakes.values()) entry.animation.playState = 'running';
  const uniforms = siglusWebGlLiveQuakeUniforms(display, start + 10, {width: 800, height: 600});
  assert.equal(uniforms.active, true, 'zoom quake active');
  // Centre-based UV with Y flip (wipes.ts): [(W/2+cx)/W, 1-(H/2+cy)/H].
  assert.deepEqual(
    [...uniforms.centerUv],
    [(400 + 120) / 800, 1 - (300 - 40) / 600],
    'zoom centre uv exact',
  );
  mark = glMark(gl);
  assert.equal(display.presentWebGlScene([hero], {background: bg}), true);
  assertFiniteSince(gl, mark, 'zoom quake present');

  // Mixed valid spec + legacy stub: the unsupported entry withholds
  // the whole GPU quake (identity uniforms, DOM surface).
  display.clearQuakes();
  display.startQuake(0, 100, 2, 0, 20, [1, 0], false, false);
  for (const entry of display.quakes.values()) entry.animation.playState = 'running';
  display.quakes.set('legacy', {stop() {}});
  const mixedUniforms = siglusWebGlLiveQuakeUniforms(display, start + 10, {
    width: 800,
    height: 600,
  });
  assert.equal(mixedUniforms.active, false, 'any unsupported entry forces identity quake uniforms');
  assert.equal(mixedUniforms.zoom, 1);
  assert.deepEqual([...mixedUniforms.offsetUv], [0, 0]);

  // Unsupported spec mode (type 7): normalize rejects it, DOM owns it.
  display.clearQuakes();
  display.quakes.set('screen:7', {
    frameSpec: {
      started: start,
      type: 7,
      period: 100,
      cycles: 1,
      decayCycles: 0,
      power: 10,
      direction: [1, 0],
    },
  });
  assert.equal(display.presentWebGlScene([hero]), true);
  assert.equal(display.webGlCanvas.style.display, 'none', 'type-7 spec quake falls back to DOM');

  // Unsupported stub entry: DOM owns the surface, capture reads DOM only.
  display.clearQuakes();
  display.quakes.set('legacy', {stop() {}});
  assert.equal(display.presentWebGlScene([hero]), true);
  assert.equal(display.webGlCanvas.style.display, 'none', 'GL canvas hidden behind DOM quake');
  const readBefore = gl.readPixelsCalls;
  const capture = captureStageOf(display);
  assert.ok(capture);
  assert.equal(gl.readPixelsCalls, readBefore, 'no GL snapshot readback during DOM quake');
  display.quakes.clear();
  assert.equal(display.presentWebGlScene([hero]), true);
  assert.equal(display.webGlCanvas.style.display, '', 'GL canvas restored after quake clears');
  disposeAndAssertNoLeaks(rig, gl, 'quakes');
});

test('replay GPU wipes: crossfade and fan run to finish through the rAF loop and release their FBOs', async (t) => {
  const harness = installFakeDom();
  t.after(() => harness.restore());
  const start = 700000;
  const rig = makeWebGlDisplay(t, harness, {now: start});
  const {display} = rig;
  const gl = glOf(harness);
  const outgoing = [makeSprite('out', makeGraphic(16, 16), {x: 0, y: 0})];
  const incoming = [makeSprite('in', makeGraphic(16, 16), {x: 100, y: 100, order: 1})];
  await display.show(outgoing, 0, () => {});
  const fbosBefore = gl.liveCounts().framebuffer;

  const promise = siglusStartWebGlWipe(display, {
    objects: incoming,
    duration: 1000,
    source: {kind: 'crossfade'},
    now: start,
  });
  assert.ok(promise, 'crossfade wipe starts');
  assert.equal(siglusWebGlWipeActive(display), true);
  assert.equal(display.compositorStats().wipeActive, true);
  let mark = glMark(gl);
  assertFiniteSince(gl, mark, 'wipe first frame');
  assert.ok(rig.pendingTick(), 'wipe drives the rAF loop');

  rig.driveTick(start + 500);
  assertFiniteSince(gl, mark, 'wipe mid frame');
  assert.equal(display.webglWipe?.progress01, 0.5, 'mid-wipe progress exact');

  // Zero-duration and instant sources never start a session.
  assert.equal(
    siglusStartWebGlWipe(display, {
      objects: incoming,
      duration: 0,
      source: {kind: 'crossfade'},
      now: start + 500,
    }),
    undefined,
    'zero-duration wipe refused (DOM path untouched)',
  );
  // Isolate the duration arm from the startTime arm: with a negative
  // seed the startTime test passes, so only duration <= 0 refuses.
  assert.equal(
    siglusStartWebGlWipe(display, {
      objects: incoming,
      duration: 0,
      startTime: -100,
      source: {kind: 'crossfade'},
      now: start + 500,
    }),
    undefined,
    'zero duration refused even with a negative startTime seed',
  );

  mark = glMark(gl);
  rig.driveTick(start + 1000);
  assertFiniteSince(gl, mark, 'wipe finish frame');
  await promise;
  assert.equal(siglusWebGlWipeActive(display), false, 'session settled at finish');
  // Released pairs return to the wipe presenter's pool (deleted only
  // on dispose): exactly one pooled pair, none in use.
  const wipeStats = display.compositorStats().wipe;
  assert.equal(wipeStats.pairsInUse, 0, 'no wipe pair in use after settle');
  assert.equal(wipeStats.pairsPooled, 1, 'settled pair pooled for reuse');
  assert.equal(wipeStats.pairsReleased, wipeStats.pairsAcquired, 'every acquire released');
  assert.equal(gl.liveCounts().framebuffer, fbosBefore + 2, 'one pooled FBO pair retained');

  // Fan wipe (native type 60) restarts cleanly from the incoming page.
  const fanPromise = siglusStartWebGlWipe(display, {
    objects: outgoing,
    duration: 800,
    source: {kind: 'fan', fan: {softness: 0.5, quadrant: 3, reverse: true}},
    now: start + 1000,
  });
  assert.ok(fanPromise, 'fan wipe starts');
  mark = glMark(gl);
  assertFiniteSince(gl, mark, 'fan first frame');
  const presentsBeforeFinish = display.compositorStats().presentCount;
  display.finishWipe();
  assert.ok(
    display.compositorStats().presentCount > presentsBeforeFinish,
    'finishWipe presents the incoming page directly',
  );
  await fanPromise;
  assert.equal(siglusWebGlWipeActive(display), false, 'finishWipe settles the fan session');
  const fanStats = display.compositorStats().wipe;
  assert.equal(fanStats.pairsInUse, 0, 'fan pair released');
  assert.equal(fanStats.pairsPooled, 1, 'fan reuses the pooled pair (no new FBOs retained)');
  assert.equal(gl.liveCounts().framebuffer, fbosBefore + 2, 'still exactly one pooled pair');
  disposeAndAssertNoLeaks(rig, gl, 'wipes');
});

test('replay hybrid barrier: low movie + text force GL foreground to DOM; capture limit and hit stay exact', async (t) => {
  const harness = installFakeDom();
  t.after(() => harness.restore());
  const now = 800000;
  const rig = makeWebGlDisplay(t, harness, {now});
  const {display} = rig;
  const gl = glOf(harness);

  const low = makeSprite('low', makeGraphic(16, 16), {order: 0, layer: 0, x: 0, y: 0});
  let connectedCanvas;
  const film = makeSprite('film', undefined, {
    order: 0,
    layer: 1,
    frames: [],
    movie: {
      width: 16,
      height: 16,
      connect(canvas) {
        connectedCanvas = canvas;
      },
    },
    movieMeta: {loop: false, autoFree: false, readyOnly: true},
    x: 50,
    y: 50,
  });
  const label = makeSprite('label', makeGraphic(16, 16), {
    order: 2,
    layer: 0,
    text: {value: 'hi', size: 20, bold: false, shadow: 0},
    x: 100,
    y: 100,
  });
  const hero = makeSprite('hero', makeGraphic(16, 16), {order: 5, layer: 0, x: 200, y: 200});
  const menu = makeSprite('menu_btn', makeGraphic(40, 24, {alphaEdge: true}), {
    order: 9,
    layer: 0,
    x: 600,
    y: 500,
    button: {id: 3, group: 0},
    alphaTest: 1,
  });
  const objects = [menu, hero, label, film, low];

  await display.show(objects, 0, () => {});
  const stats = display.compositorStats();
  assert.deepEqual([...stats.hybridBarrier], [0, 1], 'movie at (0,1) is the barrier');
  assert.equal(
    stats.hybridDomFallbackSprites,
    1,
    'only the GL hero falls back (label/button are DOM-owned)',
  );
  assert.ok(connectedCanvas, 'movie canvas connected');
  const lowMarked = markedSprites(display).find((el) => el.dataset.siglusWebglSprite === 'low');
  assert.ok(lowMarked, 'below-barrier sprite has a GL placeholder');
  assert.equal(lowMarked.style.display, 'none', 'below-barrier sprite drawn by GL');
  const heroCanvases = findCanvases(display.objectLayer);
  assert.ok(heroCanvases.includes(connectedCanvas), 'movie canvas in DOM layer');
  assert.ok(heroCanvases.length >= 2, 'foreground hero painted in DOM above the barrier');

  assertHitConsistency(
    display,
    objects,
    now,
    [
      [610, 510],
      [601, 505],
      [5, 5],
      [205, 205],
    ],
    'barrier',
  );
  assert.equal(display.webglHitAt(610, 510, now)?.button.id, 3, 'top button hits');

  // Capture with limit exactly at the barrier tuple: GL base renders
  // only `low` (filtered) + restore; DOM overlays stop at the limit.
  const readBefore = gl.readPixelsCalls;
  const capture = captureStageOf(display, 0, 0, [0, 1]);
  assert.ok(capture);
  assert.ok(gl.readPixelsCalls > readBefore, 'limit capture read the GL base');
  const sources = capture._drawImageSources ?? [];
  assert.ok(sources.includes(connectedCanvas), 'movie at the limit is captured');
  assert.ok(
    sources.every((source) => source !== heroCanvases.find((c) => c !== connectedCanvas)),
    'fallback hero above the limit is excluded from the capture',
  );
  disposeAndAssertNoLeaks(rig, gl, 'hybrid barrier');
});

test('replay extremes: degenerate transforms, wrapped alpha and zero-duration channels present finite or fall back cleanly', (t) => {
  const harness = installFakeDom();
  t.after(() => harness.restore());
  const now = 900000;
  const rig = makeWebGlDisplay(t, harness, {now});
  const {display} = rig;
  const gl = glOf(harness);
  const objects = [
    makeSprite('zero-scale', makeGraphic(16, 16), {x: 0, y: 10, scale: [0, 1000]}),
    makeSprite('huge-rot', makeGraphic(16, 16), {
      x: 100,
      y: 10,
      scale: [4000, 4000],
      rotateZ: 1800,
      rotateX: 900,
    }),
    makeSprite('wrapped-alpha', makeGraphic(16, 16), {x: 200, y: 10, transparency: 300}),
    makeSprite('zero-dur', makeGraphic(16, 16), {
      x: 300,
      y: 10,
      intEvents: new Map([
        [
          'ch:51',
          {
            mode: 0,
            from: 300,
            target: 350,
            duration: 0,
            delay: 0,
            easing: 99,
            started: now,
            endAt: now,
          },
        ],
      ]),
    }),
    makeSprite('empty-clip', makeGraphic(16, 16), {
      x: 400,
      y: 10,
      clip: [1, 50, 0, 10, 50],
    }),
    // DOM-owned degenerates sit above the drawable sprites so they
    // cannot barrier the whole stage (hybrid rule under test above).
    makeSprite('bad-pattern', makeGraphic(16, 16), {x: 500, y: 10, pattern: 7, order: 98}),
    makeSprite('zero-size', undefined, {
      x: 600,
      y: 10,
      order: 99,
      frames: [
        {image: {width: 0, height: 0}, width: 0, height: 0, x: 0, y: 0, centerX: 0, centerY: 0},
      ],
    }),
  ];
  const failuresBefore = display.compositorStats().presentFailures;
  const mark = glMark(gl);
  let presented;
  try {
    presented = display.presentWebGlScene(objects);
  } catch (error) {
    assert.fail(`extremes: present threw: ${error?.stack ?? error}`);
  }
  assertFiniteSince(gl, mark, 'extremes');
  const stats = display.compositorStats();
  if (presented) {
    assert.equal(stats.presentFailures, failuresBefore, 'no failures when present succeeds');
    assert.ok(stats.compositor.quadsDrawn >= 1, 'well-formed extreme sprites still draw');
  } else {
    // Graceful DOM fallback is acceptable only with finite GL traffic
    // and a recorded failure (never a throw, never partial NaN draws).
    assert.ok(stats.presentFailures > failuresBefore, 'failed present is recorded');
    assert.equal(display.webGlCanvas.style.display, 'none', 'GL canvas hidden on fallback');
  }
  disposeAndAssertNoLeaks(rig, gl, 'extremes');
});

test('capture limit prunes nested children above the limit from the GL base (DOM parity)', async (t) => {
  const harness = installFakeDom();
  t.after(() => harness.restore());
  const now = 1100000;
  const rig = makeWebGlDisplay(t, harness, {now});
  const {display} = rig;
  const gl = glOf(harness);
  const hiChild = makeSprite('hi_child', makeGraphic(16, 16), {
    order: 99,
    layer: 0,
    x: 100,
    y: 100,
  });
  const loChild = makeSprite('lo_child', makeGraphic(16, 16), {order: 0, layer: 0, x: 50, y: 50});
  const parent = makeSprite('parent', makeGraphic(16, 16), {
    order: 0,
    layer: 0,
    x: 10,
    y: 10,
    children: new Map([
      [1, hiChild],
      [2, loChild],
    ]),
  });
  const objects = [parent];
  replayPresent(rig, gl, objects, {label: 'limit-prune present'});
  assert.equal(
    display.compositorStats().compositor.quadsDrawn,
    3,
    'parent + both children drawn live',
  );

  const quadsDrawn = () => display.webGlCompositor.stats.quadsDrawn;
  const before = quadsDrawn();
  const capture = captureStageOf(display, 0, 0, [0, 0]);
  assert.ok(capture);
  // Filtered GL render (parent + lo_child = 2 quads; hi_child pruned
  // exactly like the DOM capture include) + live-frame restore (3).
  assert.equal(
    quadsDrawn() - before,
    5,
    'hi_child above the capture limit is excluded from the GL base render',
  );
  // The live objects were not mutated by the pruned capture render.
  assert.equal(parent.children.size, 2, 'live subtree untouched by capture pruning');
  assert.equal(parent.children.get(1), hiChild);
  disposeAndAssertNoLeaks(rig, gl, 'capture limit prune');
});

test('barrier tuple arm withholds a same-tuple duplicate-name sprite from GL', (t) => {
  const harness = installFakeDom();
  t.after(() => harness.restore());
  const rig = makeWebGlDisplay(t, harness, {now: 1200000});
  const {display} = rig;
  const gl = glOf(harness);
  const shared = makeGraphic(16, 16);
  // First contributor for (dup, 0): below the barrier, GL-owned.
  const below = makeSprite('dup', shared, {order: 0, layer: 0, x: 0, y: 0});
  const barrierText = makeSprite('label', makeGraphic(16, 16), {
    order: 5,
    layer: 1,
    text: {value: 'x', size: 12, bold: false, shadow: 0},
    x: 50,
    y: 50,
  });
  // Same name+pattern as `below` but exactly at the barrier tuple:
  // texture resolution reuses the below-barrier entry, so only the
  // tuple arm (`layer >= barrier layer`) withholds this instance.
  const atBarrier = makeSprite('dup', shared, {order: 5, layer: 1, x: 100, y: 100});
  // List order makes `below` the first (dup, 0) contributor, exactly
  // like slot-ordered player stage maps reaching the presenter.
  const objects = [below, atBarrier, barrierText];
  const quadsBefore = display.compositorStats().compositor.quadsDrawn;
  replayPresent(rig, gl, objects, {label: 'dup tuple present'});
  assert.equal(
    display.compositorStats().compositor.quadsDrawn - quadsBefore,
    1,
    'only the below-barrier dup draws in GL; the at-barrier tuple twin is withheld',
  );
  disposeAndAssertNoLeaks(rig, gl, 'dup barrier tuple');
});

test('replay context loss during a wipe settles the session and restores DOM without throwing', async (t) => {
  const harness = installFakeDom();
  t.after(() => harness.restore());
  const start = 1000000;
  const rig = makeWebGlDisplay(t, harness, {now: start});
  const {display} = rig;
  const gl = glOf(harness);
  const outgoing = [makeSprite('out', makeGraphic(16, 16), {})];
  const incoming = [makeSprite('in', makeGraphic(16, 16), {order: 1})];
  await display.show(outgoing, 0, () => {});
  const promise = siglusStartWebGlWipe(display, {
    objects: incoming,
    duration: 1000,
    source: {kind: 'crossfade'},
    now: start,
  });
  assert.ok(promise, 'wipe started');
  gl.fireContextLost();
  assert.equal(siglusWebGlWipeActive(display), false, 'context loss settles the wipe session');
  await promise;
  const stats = display.compositorStats();
  assert.equal(stats.presented, false, 'GL surface marked not presented after loss');
  assert.ok(stats.presentFailures >= 1, 'loss recorded as a present failure');
  // A fresh present against the dead context fails cleanly (false, no throw).
  assert.equal(display.presentWebGlScene(incoming), false);
  // Dispose on a lost context must not throw or double-delete.
  display.dispose();
  display.dispose();
});

// --- Real corpus replay (skips cleanly when a volume is unmounted) ------------
// For each mounted game, boot two pack-order story scenes headlessly and
// capture the richest live stage (objects[0] + stage effects + masks) at
// per-command granularity, then replay that exact captured composition
// through the WebGL2 presenter above. Scene picks are pack-order
// fractions (data-derived); no behaviour is selected by game name.

const {bootHeadlessGame, loadHeadlessGame, resolveGameDataDir} =
  await import('./helpers/siglus-headless-boot.mjs');

const CLONE_SKIP_KEYS = new Set(['pixels', 'element', 'canvas', 'imageData']);

/**
 * Deep-clone a live player stage value for replay: Maps/Sets/arrays and
 * plain data survive; functions, retained pixels and DOM/media handles
 * are dropped (graphics keep width/height geometry with an image stub,
 * movies keep their size so ownership/barrier classification is exact).
 */
function cloneStageValue(value, seen = new WeakMap()) {
  if (value === null || typeof value !== 'object') {
    return typeof value === 'function' ? undefined : value;
  }
  if (value instanceof Uint8Array || value instanceof Uint8ClampedArray) return undefined;
  if (seen.has(value)) return seen.get(value);
  if (Array.isArray(value)) {
    const out = [];
    seen.set(value, out);
    for (const item of value) out.push(cloneStageValue(item, seen));
    return out;
  }
  if (value instanceof Map) {
    const out = new Map();
    seen.set(value, out);
    for (const [k, v] of value) out.set(k, cloneStageValue(v, seen));
    return out;
  }
  if (value instanceof Set) {
    const out = new Set();
    seen.set(value, out);
    for (const item of value) out.add(cloneStageValue(item, seen));
    return out;
  }
  const out = {};
  seen.set(value, out);
  for (const [key, item] of Object.entries(value)) {
    if (CLONE_SKIP_KEYS.has(key) || typeof item === 'function') continue;
    if (key === 'image') {
      out.image =
        typeof value.width === 'number' && value.width > 0 && value.height > 0
          ? {width: value.width, height: value.height}
          : null;
      continue;
    }
    if (key === 'movie' && item && typeof item === 'object') {
      out.movie = {
        width: item.width ?? value.width ?? 4,
        height: item.height ?? value.height ?? 4,
      };
      continue;
    }
    out[key] = cloneStageValue(item, seen);
  }
  return out;
}

function stageRichness(player) {
  let score = 0;
  const walk = (object, depth) => {
    if (!object || typeof object !== 'object') return;
    score += 1 + depth;
    if (object.button !== undefined) score += 3;
    if (object.movie) score += 2;
    if (object.gan?.file) score += 5;
    if (object.mask !== undefined) score += 5;
    if ((object.weather?.mode ?? 0) > 0) score += 2;
    if (object.children) for (const child of object.children.values()) walk(child, depth + 1);
  };
  for (const object of player.objects?.[0]?.values() ?? []) walk(object, 0);
  score += (player.stageEffects?.size ?? 0) * 4;
  return score;
}

function captureStageSnapshot(player) {
  return {
    objects: cloneStageValue([...(player.objects?.[0]?.values() ?? [])]),
    stageEffects: cloneStageValue(player.stageEffects),
    excallAllocated: player.excallAllocated,
    masks: cloneStageValue(player.display?.saveObjectMasks?.() ?? []),
  };
}

async function captureRichestRealStage(game, files, getG00Meta) {
  const discovered = discoverScenes(game);
  const picks = [0.35, 0.65]
    .map((fraction) => discovered.story[Math.floor(discovered.story.length * fraction)])
    .filter(Boolean)
    .filter((scene, index, all) => all.indexOf(scene) === index);
  let best = null;
  for (const entryScene of picks) {
    let playerRef = null;
    const consider = (player) => {
      const score = stageRichness(player);
      if (!best || score > best.score) best = {...captureStageSnapshot(player), score, entryScene};
    };
    const result = await bootHeadlessGame(game, files, getG00Meta, {
      entryScene,
      maxPages: 2,
      maxCommands: 4500,
      timeoutMs: 3000,
      verifySaveAtPages: new Set(),
      onCommand: (player) => {
        playerRef = player;
        consider(player);
      },
    });
    if (playerRef) consider(playerRef);
    assert.ok(result.cmds > 0, `${entryScene}: bounded headless run executed commands`);
  }
  return best;
}

function flattenObjects(objects, out = []) {
  for (const object of objects ?? []) {
    out.push(object);
    if (object?.children) flattenObjects([...object.children.values()], out);
  }
  return out;
}

for (const gameBinary of corpus.binaries) {
  const dataDir = resolveGameDataDir(gameBinary.gameDir);
  test(
    `corpus replay: ${gameBinary.id} richest captured stage replays through the WebGL2 presenter`,
    {skip: !dataDir},
    async (t) => {
      const harness = installFakeDom();
      t.after(() => harness.restore());
      const {files, game, getG00Meta} = await loadHeadlessGame(dataDir);
      const [configWidth, configHeight] = (game.config.get('SCREEN_SIZE') ?? '1920, 1080')
        .split(',')
        .map((v) => Number(v.trim()) || 0);
      const width = configWidth || 1920;
      const height = configHeight || 1080;

      const captured = await captureRichestRealStage(game, files, getG00Meta);
      assert.ok(captured, `${gameBinary.id}: a stage snapshot was captured`);
      assert.ok(
        captured.objects.length > 0,
        `${gameBinary.id}: captured stage is non-empty (scene ${captured.entryScene})`,
      );

      const now = 1000000;
      const rig = makeWebGlDisplay(t, harness, {width, height, now});
      const {display} = rig;
      const gl = glOf(harness);

      if (captured.stageEffects?.size) display.stageEffects = captured.stageEffects;
      if (captured.excallAllocated !== undefined)
        display.excallAllocated = captured.excallAllocated;
      for (const entry of captured.masks ?? []) {
        if (!entry?.name) continue;
        display.objectMasks.set(entry.slot, {
          name: entry.name,
          x: entry.x ?? 0,
          y: entry.y ?? 0,
          ...(entry.xEvent ? {xEvent: entry.xEvent} : {}),
          ...(entry.yEvent ? {yEvent: entry.yEvent} : {}),
        });
        const meta = await getG00Meta(entry.name);
        const maskWidth = meta?.width ?? 64;
        const maskHeight = meta?.height ?? 64;
        display.maskGraphics.set(entry.name.toLowerCase(), {
          image: {width: maskWidth, height: maskHeight},
          width: maskWidth,
          height: maskHeight,
          x: 0,
          y: 0,
          centerX: 0,
          centerY: 0,
        });
      }
      // Best-effort GAN tables from shipped files: unresolved GANs stay
      // DOM-owned, which is itself an exact, asserted outcome below.
      for (const object of flattenObjects(captured.objects)) {
        const gan = object.gan;
        if (!gan?.file || gan.sequence === undefined) continue;
        const key = siglusGanSequenceKey(gan.file, gan.sequence);
        if (display.ganSequences.has(key)) continue;
        const stem = String(gan.file)
          .toLowerCase()
          .replace(/\.gan$/i, '');
        const source = files.get(`gan/${stem}.gan`) ?? files.get(`${stem}.gan`);
        if (!source) continue;
        try {
          const sequences = readGan(await source.read());
          const frames = sequences[gan.sequence] ?? sequences[0];
          if (frames?.length) display.ganSequences.set(key, frames);
        } catch {
          // Corrupt/unreadable GAN asset: object stays DOM-owned.
        }
      }

      replayPresent(rig, gl, captured.objects, {label: `${gameBinary.id} real replay`});
      const {readDelta} = assertCapture(rig, gl, {label: `${gameBinary.id} capture`});
      assert.ok(readDelta >= 1, `${gameBinary.id}: captureStage read the GL framebuffer`);

      // Hit consistency: evaluated button centroids plus stage probes.
      const scene = evaluateSiglusSceneFrame(
        new Map(captured.objects.map((o, i) => [o.slotId ?? i, o])),
        now,
        {width, height},
      );
      const buttonNames = new Set(
        flattenObjects(captured.objects)
          .filter((o) => o.button !== undefined && o.visible !== false)
          .map((o) => o.name),
      );
      const points = [
        [0, 0],
        [Math.floor(width / 2), Math.floor(height / 2)],
        [width - 1, height - 1],
      ];
      for (const quad of flattenQuads(scene.quads)) {
        if (points.length >= 12) break;
        if (!buttonNames.has(quad.name)) continue;
        const cx = Math.floor(quad.corners.reduce((s, p) => s + p[0], 0) / 4);
        const cy = Math.floor(quad.corners.reduce((s, p) => s + p[1], 0) / 4);
        if (Number.isFinite(cx) && Number.isFinite(cy)) points.push([cx, cy]);
      }
      assertHitConsistency(display, captured.objects, now, points, `${gameBinary.id} real hit`);

      // A second present at a later timestamp replays animation
      // channels (intEvents/GAN/weather) with the same invariants.
      rig.setClock(now + 500);
      replayPresent(rig, gl, captured.objects, {label: `${gameBinary.id} real replay +500ms`});
      disposeAndAssertNoLeaks(rig, gl, `${gameBinary.id} real replay`);
    },
  );
}
