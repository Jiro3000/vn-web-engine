import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  SiglusDisplay,
  siglusResolveWebGlLiveStageEffects,
  siglusSceneNeedsContinuousFrames,
} from '../dist/engines/siglus/display.js';
import {
  siglusComposerEffectInRange,
  siglusComposerRangedOffset,
  siglusComposerResolveColor,
} from '../dist/engines/siglus/webgl/composer.js';
import {siglusApplyScreenEffects} from '../dist/engines/siglus/screen-effects.js';

/**
 * Phase 6 live stage/screen effects on the WebGL2 presenter: the
 * `70.*` screen slots and the `38.*` front / `65.1.*` EXCALL ranged
 * slots (plus display-level `setRangedEffects` aggregates) must fold
 * into the GPU frame through the frame clock (gate 0x61fe60, compose
 * leaf 0x637ef0) and the compositor's ranged-effects path — never by
 * filtering the GL canvas with CSS/SVG a second time. Covers the
 * signed order/layer range boundaries (inclusive endpoints, layer
 * only on an endpoint order), stacked screen-blend/saturating-add/
 * tint composition, EXCALL allocation gating, effect x/y offsets,
 * dirty re-presents from every effect setter (including continuous
 * rAF while an effect intEvent is live), clearing, and the
 * affectAll true/false DOM-routing split. Graphics are synthetic
 * pixel buffers behind a fake DOM and a recording mock WebGL2
 * context; every timestamp comes from an injected clock.
 */
const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const optional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);

test(
  'PE pin: ranged gate 0x61fe60 and compose leaf 0x637ef0 instruction bytes',
  {skip: optional},
  () => {
    const bytes = fs.readFileSync(exe);
    assert.equal(
      createHash('sha256').update(bytes).digest('hex'),
      '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
    );
    const image = PeImage.parse(bytes);
    const at = (va, length) => {
      const start = image.fileOffset(va - Number(image.imageBase), length);
      return [...bytes.subarray(start, start + length)]
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join(' ');
    };
    // 0x61fe6e: cmp dword ptr [edi+0x308], eax (begin_order vs record order)
    assert.equal(at(0x61fe6e, 6), '39 87 08 03 00 00');
    // 0x61fe74: signed jl past the begin_layer compare
    assert.equal(at(0x61fe74, 2), '7c 12');
    // 0x61fe78: cmp ebx, dword ptr [ecx+0x124] (begin_layer vs record layer)
    assert.equal(at(0x61fe78, 6), '3b 99 24 01 00 00');
    // 0x61fe8e: cmp eax, dword ptr [edi+0x310] (end_order)
    assert.equal(at(0x61fe8e, 6), '3b 87 10 03 00 00');
    // 0x61fead: call 0x637ef0 (only in-range records reach the compose)
    assert.equal(at(0x61fead, 5), 'e8 3e 80 01 00');
    // 0x63809d: mov eax, 0x80808081 (truncating /255 magic, screen blend)
    assert.equal(at(0x63809d, 5), 'b8 81 80 80 80');
    // 0x638185: je skip tint idiv when both rates are zero
    assert.equal(at(0x638185, 6), '0f 84 aa 00 00 00');
    // 0x6381a6: idiv (rate-weighted tint denominator)
    assert.equal(at(0x6381a6, 2), 'f7 f9');
    // 0x638276/0x63827b: cmp eax,0xff / cmova eax,edx (saturating add)
    assert.equal(at(0x638276, 5), '3d ff 00 00 00');
    assert.equal(at(0x63827b, 3), '0f 47 c2');
  },
);

test('composer ranged gate: signed inclusive lexicographic boundaries and stacked offsets', () => {
  const range = {startOrder: 10, startLayer: 5, endOrder: 20, endLayer: 7};
  assert.equal(siglusComposerEffectInRange(range, 9, 99), false, 'before begin order');
  assert.equal(siglusComposerEffectInRange(range, 10, 4), false, 'begin order, layer below');
  assert.equal(siglusComposerEffectInRange(range, 10, 5), true, 'begin corner inclusive');
  assert.equal(siglusComposerEffectInRange(range, 15, 999), true, 'interior order: any layer');
  assert.equal(siglusComposerEffectInRange(range, 20, 7), true, 'end corner inclusive');
  assert.equal(siglusComposerEffectInRange(range, 20, 8), false, 'end order, layer above');
  assert.equal(siglusComposerEffectInRange(range, 21, -999), false, 'after end order');
  const negative = {
    startOrder: -5,
    startLayer: -2147483648,
    endOrder: -1,
    endLayer: 2147483647,
  };
  assert.equal(siglusComposerEffectInRange(negative, -5, 12345), true, 'signed negative orders');
  assert.equal(siglusComposerEffectInRange(negative, 0, 0), false, 'negative range excludes zero');
  // Predicate entries replace the numeric test entirely.
  assert.equal(
    siglusComposerEffectInRange(range, 0, 0, (order, layer) => order >= 3 && layer === 0),
    false,
  );
  assert.equal(
    siglusComposerEffectInRange(range, 3, 0, (order, layer) => order >= 3 && layer === 0),
    true,
  );
  const stacked = [
    {range, bytes: {}, offset: [3, -2]},
    {range: negative, bytes: {}, offset: [100, 100]},
    {range, bytes: {}, offset: [4, 5], includes: () => false},
  ];
  assert.deepEqual([...siglusComposerRangedOffset(stacked, 10, 5)], [3, -2]);
  assert.deepEqual([...siglusComposerRangedOffset(stacked, -3, 0)], [100, 100]);
  assert.deepEqual([...siglusComposerRangedOffset(undefined, 0, 0)], [0, 0]);
  // Colour folding through the same resolver drawQuad uses: in-range
  // mono screen-blends over the base, out-of-range entries are identity.
  const resolved = siglusComposerResolveColor({
    color: {mono: 0},
    alphaByte: 255,
    rangedEffects: [
      {
        range,
        bytes: {
          mono: 128,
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
      },
      {
        range: negative,
        bytes: {
          mono: 255,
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
      },
    ],
    order: 10,
    layer: 5,
  });
  assert.equal(resolved.bytes.mono, 128, 'only the in-range ranged entry folds');
});

test('siglusApplyScreenEffects: ranges reach the display and live slots sync by reference', () => {
  const slot = (props) => ({
    props: new Map(Object.entries(props).map(([key, value]) => [Number(key), value])),
    events: new Map(),
  });
  const calls = {ranged: [], screen: []};
  const display = {
    messageWindow: 0,
    setRangedEffects(effects, message) {
      calls.ranged.push({effects, coords: message(0)});
    },
    setScreenEffect(state) {
      calls.screen.push(state);
    },
  };
  const state = {
    stageEffects: new Map([
      ['38.0', slot({3: 200, 28: 10, 29: 100, 33: 5, 34: 7})],
      ['65.1.0', slot({3: 128})],
      ['70.0', slot({3: 128, 5: 51})],
    ]),
    excallAllocated: false,
    game: {config: new Map()},
    display,
  };
  siglusApplyScreenEffects(state);
  assert.equal(calls.ranged.length, 1);
  assert.equal(calls.ranged[0].effects.length, 1, 'unallocated EXCALL slot is suppressed');
  assert.deepEqual(calls.ranged[0].effects[0].range, {
    startOrder: 10,
    startLayer: 5,
    endOrder: 100,
    endLayer: 7,
  });
  assert.equal(calls.ranged[0].effects[0].value.mono, 200);
  assert.deepEqual(calls.ranged[0].coords, [200, 0], 'default MWND.ORDER is 200, layer 0');
  assert.equal(calls.screen[0].mono, 128);
  assert.equal(calls.screen[0].bright, 51);
  assert.equal(calls.screen[0].affectAll, true, 'screen effects affect all');
  assert.equal(display.stageEffects, state.stageEffects, 'live slot map synced by reference');
  assert.equal(display.excallAllocated, false);
  assert.deepEqual(display.messageOrderLayer, [200, 0]);
  // Allocating EXCALL admits the 65.1.* slot on the next apply.
  state.excallAllocated = true;
  siglusApplyScreenEffects(state);
  assert.equal(calls.ranged.length, 2);
  assert.equal(
    calls.ranged[1].effects.length,
    2,
    'allocated EXCALL front slot joins the ranged set',
  );
  assert.equal(display.excallAllocated, true);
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
    this.uniformSnapshots = [];
    this.subDatas = [];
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
  bufferSubData(target, offset, data) {
    this.subDatas.push({target, offset, floats: [...data]});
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
    this.uniformSnapshots.push({
      uColor0: this.uniformValues.get('uColor0') ? [...this.uniformValues.get('uColor0')] : null,
      uColor1: this.uniformValues.get('uColor1') ? [...this.uniformValues.get('uColor1')] : null,
      uColor2: this.uniformValues.get('uColor2') ? [...this.uniformValues.get('uColor2')] : null,
    });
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
// --- Live-effect helpers -------------------------------------------------------

function resetGl(gl) {
  gl.draws.length = 0;
  gl.uniformSnapshots.length = 0;
  gl.subDatas.length = 0;
}

function lastBytes(gl) {
  const snapshot = gl.uniformSnapshots.at(-1);
  assert.ok(snapshot?.uColor0, 'a draw issued shader constants');
  const bytes = (values) => values.map((value) => Math.round(value * 255));
  return {c0: bytes(snapshot.uColor0), c1: bytes(snapshot.uColor1), c2: bytes(snapshot.uColor2)};
}

function lastTopLeft(gl) {
  const sub = gl.subDatas.at(-1);
  assert.ok(sub, 'a vertex buffer upload happened');
  return [sub.floats[0], sub.floats[1]];
}

function slot(props = {}, events = new Map()) {
  return {
    props: new Map(Object.entries(props).map(([key, value]) => [Number(key), value])),
    events,
  };
}

function effectState(overrides = {}) {
  return {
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
    ...overrides,
  };
}

function makeWebGlDisplay(t, now = () => 100000) {
  const harness = installFakeDom({glAvailable: true});
  t.after(() => harness.restore());
  const raf = {requests: 0, tick: null, cancelled: 0};
  const {display} = makeDisplay(harness, {
    options: {
      compositorMode: 'webgl2',
      now,
      requestAnimationFrame: (callback) => {
        raf.requests++;
        raf.tick = callback;
        return 500 + raf.requests;
      },
      cancelAnimationFrame: () => {
        raf.cancelled++;
      },
    },
  });
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  return {harness, display, raf, gl: harness.glInstances[0]};
}

// --- Raw live slots through the frame clock ------------------------------------

test('live 38.* slot: order/layer range boundaries are signed and inclusive', async (t) => {
  const {display, gl} = makeWebGlDisplay(t);
  display.stageEffects = new Map([['38.0', slot({3: 200, 28: 10, 33: 5, 29: 20, 34: 7})]]);
  const cases = [
    [9, 5, 0, 'before begin order'],
    [10, 4, 0, 'begin order, layer below begin_layer'],
    [10, 5, 200, 'begin corner inclusive'],
    [15, 999, 200, 'interior order carries any layer'],
    [20, 7, 200, 'end corner inclusive'],
    [20, 8, 0, 'end order, layer above end_layer'],
    [21, 0, 0, 'after end order'],
  ];
  for (const [order, layer, mono, label] of cases) {
    resetGl(gl);
    const sprite = makeSprite('bounded', makeGraphic(), {order, layer});
    assert.equal(display.presentWebGlScene([sprite]), true, label);
    assert.equal(lastBytes(gl).c0[0], mono, label);
  }
});

test('live stacked 38.* slots: screen-blend mono, saturating adds, rate-weighted tint', async (t) => {
  const {display, gl} = makeWebGlDisplay(t);
  display.stageEffects = new Map([
    ['38.0', slot({3: 128, 10: 255, 7: 200, 8: 100, 9: 50, 11: 200})],
    ['38.1', slot({3: 128, 11: 100})],
  ]);
  const sprite = makeSprite('stacked', makeGraphic());
  assert.equal(display.presentWebGlScene([sprite]), true);
  const bytes = lastBytes(gl);
  // 255 - trunc(127*127/255) = 192 (compose 0x637ef0 screen blend).
  assert.deepEqual(bytes.c0, [192, 0, 0, 0]);
  assert.deepEqual(bytes.c1, [200, 100, 50, 255], 'single full-rate tint is identity');
  assert.deepEqual(bytes.c2, [255, 0, 0], 'adds saturate at 255 (cmova 0x63827b)');
});

test('live EXCALL slots: 65.1.* needs allocation, 65.2.* and 37.* never reach GL', async (t) => {
  const {display, gl} = makeWebGlDisplay(t);
  display.stageEffects = new Map([
    ['65.1.0', slot({3: 128})],
    ['65.2.0', slot({3: 255})],
    ['37.0', slot({3: 255})],
  ]);
  const sprite = makeSprite('excall', makeGraphic());
  display.excallAllocated = false;
  assert.equal(display.presentWebGlScene([sprite]), true);
  assert.equal(lastBytes(gl).c0[0], 0, 'unallocated EXCALL suppresses 65.1.* (gate 0x62036b)');
  display.excallAllocated = true;
  resetGl(gl);
  assert.equal(display.presentWebGlScene([sprite]), true);
  assert.equal(lastBytes(gl).c0[0], 128, 'allocated EXCALL front slot folds exactly once');
});

test('live effect x/y offsets fold into GL corners (front slot plus screen slot)', async (t) => {
  const {display, gl} = makeWebGlDisplay(t);
  display.stageEffects = new Map([
    ['38.0', slot({0: 15, 1: -7})],
    ['70.0', slot({0: 3, 1: 4, 3: 10})],
  ]);
  const sprite = makeSprite('offset', makeGraphic(), {x: 10, y: 20});
  assert.equal(display.presentWebGlScene([sprite]), true);
  assert.deepEqual(lastTopLeft(gl), [28, 17], 'placed (10,20) + front (15,-7) + screen (3,4)');
  assert.equal(lastBytes(gl).c0[0], 10, 'screen mono rides the same present');
});

// --- Resolved aggregates through setScreenEffect / setRangedEffects ------------

test('setScreenEffect: 70.* bytes render in-shader and re-present once, no rAF when settled', async (t) => {
  const {display, gl, raf} = makeWebGlDisplay(t);
  const sprite = makeSprite('hero', makeGraphic());
  await display.show([sprite], 0, () => {});
  assert.equal(display.compositorStats().presentCount, 1);
  assert.equal(raf.requests, 0);
  resetGl(gl);
  display.setScreenEffect(
    effectState({
      mono: 128,
      reverse: 64,
      bright: 51,
      dark: 32,
      colorR: 200,
      colorG: 100,
      colorB: 50,
      colorRate: 255,
      addR: 10,
      addG: 20,
      addB: 30,
    }),
  );
  assert.equal(display.compositorStats().presentCount, 2, 'setter re-presents the live scene');
  assert.equal(raf.requests, 0, 'settled screen effect schedules no continuous frames');
  const bytes = lastBytes(gl);
  assert.deepEqual(bytes.c0, [128, 64, 51, 32]);
  assert.deepEqual(bytes.c1, [200, 100, 50, 255]);
  assert.deepEqual(bytes.c2, [10, 20, 30]);
  assert.equal(display.compositorStats().idleFramesSkipped, 2);
});

test('setRangedEffects with a numeric range: synthesized slot gates per quad', async (t) => {
  const {display, gl} = makeWebGlDisplay(t);
  const inside = makeSprite('inside', makeGraphic(), {order: 10, layer: 0});
  await display.show([inside], 0, () => {});
  const message = () => [200, 0];
  resetGl(gl);
  display.setRangedEffects(
    [
      {
        value: effectState({mono: 200}),
        includes: (order) => order >= 10 && order <= 100,
        range: {startOrder: 10, startLayer: -2147483648, endOrder: 100, endLayer: 2147483647},
      },
    ],
    message,
  );
  assert.equal(lastBytes(gl).c0[0], 200, 'in-range sprite folds the ranged mono');
  resetGl(gl);
  const outside = makeSprite('outside', makeGraphic(), {order: 5, layer: 0});
  assert.equal(display.presentWebGlScene([outside]), true);
  assert.equal(lastBytes(gl).c0[0], 0, 'stored ranged effect does not leak out of range');
});

test('setRangedEffects predicate-only: resolved entry rides into renderScene and gates + offsets', async (t) => {
  const {display, gl} = makeWebGlDisplay(t);
  const inside = makeSprite('inside', makeGraphic(), {order: 10, layer: 0, x: 10, y: 20});
  await display.show([inside], 0, () => {});
  const message = () => [200, 0];
  resetGl(gl);
  display.setRangedEffects(
    [{value: effectState({mono: 200, x: 6, y: -3}), includes: (order) => order >= 10}],
    message,
  );
  assert.equal(lastBytes(gl).c0[0], 200, 'predicate ranged mono reaches the shader constants');
  assert.deepEqual(lastTopLeft(gl), [16, 17], 'predicate ranged x/y offsets the corners');
  resetGl(gl);
  const outside = makeSprite('outside', makeGraphic(), {order: 5, layer: 0, x: 10, y: 20});
  assert.equal(display.presentWebGlScene([outside]), true);
  assert.equal(lastBytes(gl).c0[0], 0, 'predicate excludes the order-5 sprite');
  assert.deepEqual(lastTopLeft(gl), [10, 20]);
});

test('animated ranged intEvent: dirty ticks keep rAF alive until the event settles', async (t) => {
  let clock = 100000;
  const {display, gl, raf} = makeWebGlDisplay(t, () => clock);
  const sprite = makeSprite('hero', makeGraphic());
  await display.show([sprite], 0, () => {});
  assert.equal(display.compositorStats().presentCount, 1);
  assert.equal(raf.requests, 0);
  const message = () => [200, 0];
  display.setRangedEffects(
    [
      {
        value: effectState({
          mono: 255,
          events: new Map([
            [
              3,
              {
                mode: 0,
                from: 0,
                target: 255,
                duration: 1000,
                delay: 0,
                easing: 0,
                started: 100000,
                endAt: 101000,
              },
            ],
          ]),
        }),
        includes: () => true,
        range: {startOrder: 0, startLayer: -2147483648, endOrder: 0, endLayer: 2147483647},
      },
    ],
    message,
  );
  // The setter present already evaluated the event at t=0 (from=0) and
  // scheduled continuous frames because the channel is still live.
  assert.equal(display.compositorStats().presentCount, 2, 'setter re-presented');
  assert.equal(raf.requests, 1, 'live effect intEvent schedules rAF ticks');
  assert.ok(raf.tick, 'a tick is pending');
  assert.equal(lastBytes(gl).c0[0], 0, 'event holds its start value at t=0');
  assert.equal(
    siglusSceneNeedsContinuousFrames([], undefined, clock, {
      effectEvents: [...display.webglRangedEffects[0].value.events.values()],
    }),
    true,
  );
  clock = 100500;
  resetGl(gl);
  const midTick = raf.tick;
  raf.tick = null;
  midTick(100500);
  assert.equal(lastBytes(gl).c0[0], 127, 'trunc(255*500/1000) mid-flight current');
  assert.equal(raf.requests, 2, 'still live: next tick scheduled');
  clock = 101000;
  resetGl(gl);
  const endTick = raf.tick;
  raf.tick = null;
  endTick(101000);
  assert.equal(lastBytes(gl).c0[0], 255, 'finished one-shot falls back to the base/target byte');
  assert.equal(raf.requests, 2, 'settled effect schedules no further ticks');
  assert.equal(raf.tick, null);
});

test('refreshRangedEffects standalone re-presents; clearing effects removes the fold', async (t) => {
  const {display, gl} = makeWebGlDisplay(t);
  const sprite = makeSprite('hero', makeGraphic());
  await display.show([sprite], 0, () => {});
  const message = () => [200, 0];
  display.setScreenEffect(effectState({mono: 128}));
  assert.equal(lastBytes(gl).c0[0], 128);
  display.setRangedEffects(
    [
      {
        value: effectState({mono: 200}),
        includes: () => true,
        range: {startOrder: 0, startLayer: -2147483648, endOrder: 0, endLayer: 2147483647},
      },
    ],
    message,
  );
  // Screen mono 128 screen-blended with ranged mono 200:
  // 255 - trunc(127*55/255) = 255 - 27 = 228.
  assert.equal(lastBytes(gl).c0[0], 228, 'screen and ranged folds stack in slot order');
  const before = display.compositorStats().presentCount;
  display.refreshRangedEffects();
  assert.equal(display.compositorStats().presentCount, before + 1, 'refresh re-presents once');
  assert.equal(lastBytes(gl).c0[0], 228);
  display.setRangedEffects([], message);
  assert.equal(lastBytes(gl).c0[0], 128, 'clearing ranged effects drops only their fold');
  display.setScreenEffect(effectState());
  assert.equal(lastBytes(gl).c0[0], 0, 'clearing the screen effect drops the last fold');
});

// --- No double application: DOM routing split by affectAll ---------------------

test('screen filter routing with GL live: DOM layers/message only, never the GL canvas', async (t) => {
  const {display, gl} = makeWebGlDisplay(t);
  const sprite = makeSprite('hero', makeGraphic());
  await display.show([sprite], 0, () => {});

  display.setScreenEffect(effectState({mono: 128}));
  assert.equal(display.stageContent.style.filter, '', 'stageContent container stays unfiltered');
  assert.equal(display.webGlCanvas.style.filter, '', 'GL canvas carries no CSS filter');
  assert.equal(display.webGlCanvas.style.translate, '', 'GL canvas carries no CSS translate');
  assert.ok(
    display.layers.style.filter.startsWith('url(#'),
    'DOM stage layers keep the screen filter',
  );
  assert.equal(
    display.message.style.filter,
    '',
    'message window untouched when affectAll is false',
  );
  assert.equal(lastBytes(gl).c0[0], 128, 'GL pixels get the effect once, from the shader');

  display.setScreenEffect(effectState({mono: 128, affectAll: true}));
  assert.equal(display.sceneLayers.style.filter, '', 'sceneLayers container stays unfiltered');
  assert.equal(display.stageContent.style.filter, '');
  assert.ok(display.layers.style.filter.startsWith('url(#'), 'DOM stage still filtered');
  assert.ok(
    display.message.style.filter.startsWith('url(#'),
    'message window filtered only when affectAll is true',
  );
  assert.ok(
    display.controls.style.filter.startsWith('url(#'),
    'controls follow the message window',
  );
  assert.equal(display.webGlCanvas.style.filter, '');
  assert.equal(lastBytes(gl).c0[0], 128, 'still a single in-shader fold at affectAll');

  display.setScreenEffect(effectState({mono: 64}));
  assert.equal(
    display.message.style.filter,
    '',
    'flipping affectAll off clears the message filter',
  );
  assert.equal(display.controls.style.filter, '');
  assert.ok(display.layers.style.filter.startsWith('url(#'), 'DOM stage filter re-applied');
  assert.equal(lastBytes(gl).c0[0], 64);
});

// --- Resolver unit surface -------------------------------------------------------

test('siglusResolveWebGlLiveStageEffects: raw passthrough, synthesis, predicate entries', () => {
  const now = 5000;
  const rawSlot = slot({3: 10});
  const raw = siglusResolveWebGlLiveStageEffects(
    {stageEffects: new Map([['38.0', rawSlot]]), webglScreenEffect: effectState({mono: 1})},
    now,
  );
  assert.equal(raw.slots.get('38.0'), rawSlot, 'live slot map passes through by reference');
  assert.equal(raw.rangedEffects, undefined, 'raw slots fold in the frame clock, not the composer');

  const synthesized = siglusResolveWebGlLiveStageEffects(
    {
      webglScreenEffect: effectState({mono: 9, x: 2}),
      webglRangedEffects: [
        {
          value: effectState({mono: 200}),
          includes: () => true,
          range: {startOrder: 10, startLayer: 5, endOrder: 100, endLayer: 7},
        },
        {value: effectState({mono: 77, y: -1}), includes: (order) => order >= 3},
      ],
      messageWindow: 0,
      webglMessageOrderLayerOf: () => [42, 3],
    },
    now,
  );
  assert.equal(
    synthesized.slots.get('70.0').props.get(3),
    9,
    'screen aggregate becomes a 70.* slot',
  );
  assert.equal(synthesized.slots.get('70.0').props.get(0), 2);
  assert.equal(synthesized.slots.get('38.0').props.get(3), 200);
  assert.equal(
    synthesized.slots.get('38.0').props.get(28),
    10,
    'range rides as native props 28/29/33/34',
  );
  assert.equal(synthesized.slots.get('38.0').props.get(34), 7);
  assert.equal(synthesized.rangedEffects.length, 1, 'predicate-only entry defers to the composer');
  assert.equal(synthesized.rangedEffects[0].bytes.mono, 77);
  assert.deepEqual([...synthesized.rangedEffects[0].offset], [0, -1]);
  assert.equal(synthesized.rangedEffects[0].includes(3, 0), true);
  assert.equal(synthesized.rangedEffects[0].includes(2, 0), false);
  assert.deepEqual(
    [...synthesized.messageOrderLayer],
    [42, 3],
    'message coords resolve via the stored closure',
  );
  assert.deepEqual([...synthesized.events], [], 'static aggregates carry no live events');
});
