import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  siglusSetObjectMask,
  siglusSetObjectMaskOffset,
} from '../dist/engines/siglus/display-masks.js';
import {
  siglusDisposeWebGlCompositor,
  siglusInitWebGlCompositor,
  siglusIsWebGlOwnedSprite,
  siglusObjectNeedsContinuousFrames,
  siglusPresentWebGlScene,
  siglusSceneNeedsContinuousFrames,
  siglusWebGlCompositorStats,
  siglusWebGlLiveAssetsFor,
  siglusWebGlLiveMaskSources,
  siglusWebGlMaskGraphicFor,
} from '../dist/engines/siglus/display-webgl.js';
import {
  evaluateSiglusSceneFrame,
  siglusGanSequenceKey,
} from '../dist/engines/siglus/webgl/frame-clock.js';

/**
 * Live object masks (`quad.mask`) and GAN animations (`quad.gan`) on
 * the WebGL2 presenter: `siglusPresentWebGlScene` feeds the live mask
 * sources and decoded mask graphics plus the loaded GAN frame tables
 * into the unified frame clock, draws masked sprites through the
 * shader mask stage and GAN sprites at the tick-selected pattern, and
 * keeps the dirty-driven rAF loop alive only while mask intEvents or
 * GAN clocks are live. Unresolved assets (mask graphic not decoded,
 * GAN sequence not loaded, cut graphic missing) keep the sprite
 * DOM-owned: the GPU draws nothing for it and its marked DOM canvas
 * stays visible. All graphics are synthetic pixel buffers behind a
 * recording mock WebGL2 context; every timestamp comes from an
 * injected clock, never the wall clock.
 *
 * Native reference (anemoi SiglusEngine.exe 1.1.141.3): GAN tick
 * 0x69243c (`cmp [esi+0xc],0` / signed `jle` at 0x69243c..0x692440
 * still selects frame 0 for a nonpositive total; looping reduces the
 * clock modulo the total via `idiv` at 0x6924a7; first cumulative end
 * >= phase wins at 0x6924b6..0x6924b9), mask x/y intEvent channels
 * evaluated by leaf 0x5d3d40 with `cvttsd2si` truncation at 0x5d3de4.
 */
const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const optional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);

test('PE pin: GAN tick 0x69243c head (total gate at 0x69243c..0x692440)', {skip: optional}, () => {
  const bytes = fs.readFileSync(exe);
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
  );
  const image = PeImage.parse(bytes);
  const start = image.fileOffset(0x69243c - Number(image.imageBase), 0x60);
  assert.equal(
    createHash('sha256')
      .update(bytes.subarray(start, start + 0x60))
      .digest('hex'),
    'c5226ed73d2b224191b4ca8bcac6131806f16572deadba62399bddcd34db42e3',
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
    this.uploads = [];
    this.lastVertexData = null;
    this.readPixelsCalls = 0;
    this.clears = 0;
    this.uniformValues = new Map();
    this.locationCache = new Map();
    this.boundTexture = null;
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
  bufferSubData(_target, _offset, data) {
    if (data) this.lastVertexData = Float32Array.from(data);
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
    this.boundTexture = texture;
  }
  texImage2D(...args) {
    if (typeof args[3] === 'number' && typeof args[4] === 'number')
      this.uploads.push({texture: this.boundTexture, width: args[3], height: args[4]});
  }
  texSubImage2D() {}
  texStorage2D(_target, _levels, _format, width, height) {
    this.uploads.push({texture: this.boundTexture, width, height});
  }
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

// --- Bare presenter harness ----------------------------------------------------

class FakeRoot {
  constructor() {
    this.children = [];
  }
  append(element) {
    element._parent = this;
    this.children.push(element);
    return element;
  }
  querySelectorAll(selector) {
    const match = /^\[data-([\w-]+)(?:="([^"]*)")?\]$/.exec(selector.trim());
    const found = [];
    const visit = (el) => {
      for (const child of el.children ?? []) {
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
}

function markedSprite(root, name) {
  const element = {dataset: {siglusWebglSprite: name}, style: {}, children: []};
  root.append(element);
  return element;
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

function makeHarness(t, startClock = 10000) {
  let clock = startClock;
  const canvas = {
    width: 0,
    height: 0,
    style: {},
    dataset: {},
    getContext: () => null,
  };
  const gl = new MockGl(canvas);
  const raf = {requests: 0, cancelled: 0, pending: null};
  const root = new FakeRoot();
  const state = {
    width: 800,
    height: 600,
    layers: root,
    compositorModeValue: 'webgl2',
    resolvedCompositorModeValue: 'dom',
    webglPresented: false,
    webglPresentCount: 0,
    webglPresentFailures: 0,
    webglDisposed: false,
  };
  const mode = siglusInitWebGlCompositor(state, {
    canvas,
    glFactory: () => gl,
    now: () => clock,
    requestAnimationFrame: (callback) => {
      raf.requests++;
      raf.pending = callback;
      return raf.requests;
    },
    cancelAnimationFrame: () => {
      raf.cancelled++;
      raf.pending = null;
    },
  });
  assert.equal(mode, 'webgl2');
  t.after(() => {
    try {
      siglusDisposeWebGlCompositor(state);
    } catch {}
  });
  return {
    state,
    gl,
    raf,
    root,
    presenter: state.webglPresenter,
    setClock(value) {
      clock = value;
    },
    tick() {
      const pending = raf.pending;
      raf.pending = null;
      assert.ok(pending, 'expected a scheduled rAF tick');
      pending(clock);
    },
  };
}

function approx(actual, expected, message) {
  // 1e-6 tolerances float32 vertex/uniform round-trips, nothing more.
  assert.ok(
    typeof actual === 'number' && Math.abs(actual - expected) < 1e-6,
    `${message ?? 'value'}: expected ~${expected}, got ${actual}`,
  );
}

function sceneQuad(state, objects, now, context = {}) {
  const map = new Map(objects.map((object, index) => [object.slotId ?? index, object]));
  return evaluateSiglusSceneFrame(map, now, context).quads;
}

// --- Ownership predicate + asset resolution -----------------------------------

test('ownership predicate: mask/GAN stay DOM-owned until live assets are reported', () => {
  const graphic = makeGraphic();
  const masked = makeSprite('msk', graphic, {mask: 1});
  const gan = makeSprite('gan', graphic, {gan: {file: 'a.gan', sequence: 0, loop: true}});
  assert.equal(siglusIsWebGlOwnedSprite(masked, graphic), false, 'masked without assets');
  assert.equal(siglusIsWebGlOwnedSprite(gan, graphic), false, 'GAN without assets');
  assert.equal(
    siglusIsWebGlOwnedSprite(masked, graphic, false, undefined, {maskAvailable: true}),
    true,
    'masked with decoded mask graphic',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(gan, graphic, false, undefined, {ganAvailable: true}),
    true,
    'GAN with loaded frame table',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(masked, graphic, false, undefined, {ganAvailable: true}),
    false,
    'GAN asset does not unlock a mask',
  );
  assert.equal(
    siglusIsWebGlOwnedSprite(gan, graphic, false, undefined, {maskAvailable: true}),
    false,
    'mask asset does not unlock a GAN',
  );
});

test('live assets resolve from masks/objectMasks, maskGraphics and ganSequences', () => {
  const graphic = makeGraphic();
  const masked = makeSprite('msk', graphic, {mask: 7});
  const gan = makeSprite('gan', graphic, {gan: {file: 'Anim.GAN', sequence: 2, loop: false}});
  const maskGraphic = makeGraphic(8, 8);
  // objectMasks entries feed when no explicit masks map is carried.
  const byEntries = {
    objectMasks: new Map([[7, {name: 'MaskA', x: 0, y: 0}]]),
    maskGraphics: new Map([['maska', maskGraphic]]),
  };
  assert.deepEqual(siglusWebGlLiveAssetsFor(byEntries, masked), {
    maskAvailable: true,
    ganAvailable: false,
  });
  assert.equal(siglusWebGlLiveMaskSources(byEntries), byEntries.objectMasks);
  assert.equal(siglusWebGlMaskGraphicFor(byEntries, 'MaskA'), maskGraphic, 'lowercase fallback');
  assert.equal(siglusWebGlMaskGraphicFor(byEntries, 'MASKA'), maskGraphic);
  assert.equal(siglusWebGlMaskGraphicFor(byEntries, 'missing'), undefined);
  // An explicit masks map wins over objectMasks entirely.
  const explicit = new Map([[7, {name: 'Other', x: 1, y: 2}]]);
  const both = {...byEntries, masks: explicit};
  assert.equal(siglusWebGlLiveMaskSources(both), explicit);
  assert.deepEqual(siglusWebGlLiveAssetsFor(both, masked), {
    maskAvailable: false,
    ganAvailable: false,
  });
  // No entry / no decoded graphic: unavailable.
  assert.equal(siglusWebGlLiveAssetsFor({}, masked).maskAvailable, false);
  assert.equal(
    siglusWebGlLiveAssetsFor({objectMasks: new Map([[7, {name: 'x', x: 0, y: 0}]])}, masked)
      .maskAvailable,
    false,
    'entry without decoded graphic stays DOM-owned',
  );
  // GAN availability follows the exact frame-clock sequence key.
  const frames = [{pattern: 0, x: 0, y: 0, alpha: 255, duration: 100}];
  const withGan = {ganSequences: new Map([[siglusGanSequenceKey('Anim.GAN', 2), frames]])};
  assert.equal(siglusWebGlLiveAssetsFor(withGan, gan).ganAvailable, true);
  assert.equal(siglusWebGlLiveAssetsFor({}, gan).ganAvailable, false);
  assert.equal(
    siglusWebGlLiveAssetsFor({ganSequences: new Map([['Anim.GAN:3', frames]])}, gan).ganAvailable,
    false,
    'wrong sequence does not unlock the GAN',
  );
});

// --- Static masks ---------------------------------------------------------------

test('static mask: GPU draws the sprite through the mask stage and hides the DOM canvas', (t) => {
  const {state, gl, root} = makeHarness(t);
  const object = makeSprite('hero', makeGraphic(4, 4), {mask: 1});
  state.objectMasks = new Map([[1, {name: 'MaskA', x: 2, y: 16}]]);
  state.maskGraphics = new Map([['maska', makeGraphic(8, 8)]]);
  const dom = markedSprite(root, 'hero');
  assert.equal(siglusPresentWebGlScene(state, [object]), true);
  const stats = siglusWebGlCompositorStats(state);
  assert.equal(stats.presented, true);
  assert.equal(stats.compositor.quadsDrawn, 1, 'masked sprite drawn on GPU');
  assert.equal(stats.textureCache.entries, 2, 'sprite + mask textures cached');
  assert.equal(stats.textureCache.creates, 2);
  assert.deepEqual(gl.uniformValues.get('uMaskEnabled'), [1], 'mask stage enabled');
  // placed origin (10, 20); mask offset uv = -((mask - origin) / maskSize).
  const [offsetX, offsetY] = gl.uniformValues.get('uMaskUvOffset');
  approx(offsetX, 1, 'mask uv offset x');
  approx(offsetY, 0.5, 'mask uv offset y');
  assert.equal(dom.style.display, 'none', 'DOM canvas hidden while GPU owns the sprite');
  assert.equal(
    gl.uploads.filter((u) => u.width === 8 && u.height === 8).length,
    1,
    'mask uploaded',
  );
});

test('mask cache reuse: repeated presents create no new mask texture', (t) => {
  const {state, presenter} = makeHarness(t);
  const object = makeSprite('hero', makeGraphic(4, 4), {mask: 1});
  state.objectMasks = new Map([[1, {name: 'maska', x: 2, y: 16}]]);
  state.maskGraphics = new Map([['maska', makeGraphic(8, 8)]]);
  for (let index = 0; index < 3; index++)
    assert.equal(siglusPresentWebGlScene(state, [object]), true);
  const cache = presenter.textureCache.stats;
  assert.equal(cache.entries, 2);
  assert.equal(cache.creates, 2, 'sprite and mask uploaded exactly once');
  assert.ok(cache.hits >= 4, 'later presents reuse cached handles');
});

test('mask via explicit masks map (no objectMasks) also reaches the GPU', (t) => {
  const {state, gl} = makeHarness(t);
  const object = makeSprite('hero', makeGraphic(4, 4), {mask: 3});
  state.masks = new Map([[3, {name: 'maska', x: 2, y: 16}]]);
  state.maskGraphics = new Map([['maska', makeGraphic(8, 8)]]);
  assert.equal(siglusPresentWebGlScene(state, [object]), true);
  assert.equal(siglusWebGlCompositorStats(state).compositor.quadsDrawn, 1);
  assert.deepEqual(gl.uniformValues.get('uMaskEnabled'), [1]);
});

// --- Animated masks ---------------------------------------------------------------

test('animated mask: intEvent currents drive the shader offset and keep rAF alive until settled', (t) => {
  const start = 10000;
  const harness = makeHarness(t, start);
  const {state, gl, raf} = harness;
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
  const object = makeSprite('hero', makeGraphic(4, 4), {mask: 1});
  state.objectMasks = new Map([[1, {name: 'maska', x: 2, y: 16, xEvent}]]);
  state.maskGraphics = new Map([['maska', makeGraphic(8, 8)]]);

  assert.equal(siglusPresentWebGlScene(state, [object]), true);
  assert.equal(raf.requests, 1, 'live mask intEvent keeps the loop scheduled');
  const [startX] = gl.uniformValues.get('uMaskUvOffset');
  approx(startX, 1, 'mask offset at event start');

  harness.setClock(start + 500);
  harness.tick();
  assert.equal(raf.requests, 2, 'still scheduled mid-event');
  const [midX, midY] = gl.uniformValues.get('uMaskUvOffset');
  approx(midX, 0, 'mask offset at event midpoint (current 10)');
  approx(midY, 0.5, 'static y offset unchanged');

  harness.setClock(start + 1500);
  harness.tick();
  assert.equal(raf.requests, 2, 'no new tick after the event finished');
  const stats = siglusWebGlCompositorStats(state);
  assert.ok(stats.idleFramesSkipped >= 1, 'settled present recorded');
  const [endX] = gl.uniformValues.get('uMaskUvOffset');
  approx(endX, 1, 'finished one-shot returns to the base offset');
});

test('mask setters mark the presenter dirty and re-present with the new offset', (t) => {
  const {state, gl} = makeHarness(t);
  const object = makeSprite('hero', makeGraphic(4, 4), {mask: 1});
  state.objectMasks = new Map([[1, {name: 'maska', x: 2, y: 16}]]);
  state.maskGraphics = new Map([['maska', makeGraphic(8, 8)]]);
  assert.equal(siglusPresentWebGlScene(state, [object]), true);
  const before = state.webglPresentCount;
  approx(gl.uniformValues.get('uMaskUvOffset')[0], 1, 'offset before setter');
  // The display-masks leaf writes through the same (webgl) state and
  // marks dirty -> immediate re-present with the new static offset.
  siglusSetObjectMaskOffset(state, 1, 'x', 6);
  assert.equal(state.webglPresentCount, before + 1, 'setter re-presented');
  approx(gl.uniformValues.get('uMaskUvOffset')[0], 0.5, 'offset after setter');
  // A receiver without a live presenter is a safe no-op.
  const bare = {objectMasks: new Map()};
  assert.equal(siglusSetObjectMaskOffset(bare, 1, 'x', 3), 3);
  assert.equal(bare.objectMasks.get(1).x, 3);
});

test('siglusSetObjectMask stashes the decoded graphic for the GPU mask upload', async (t) => {
  const {state, gl} = makeHarness(t);
  const object = makeSprite('hero', makeGraphic(4, 4), {mask: 2});
  state.objectMasks = new Map([[2, {x: 2, y: 16}]]);
  state.maskGraphics = new Map();
  // Present first with no mask graphic: sprite stays DOM-owned.
  assert.equal(siglusPresentWebGlScene(state, [object]), true);
  assert.equal(siglusWebGlCompositorStats(state).compositor.quadsDrawn, 0);
  const before = state.webglPresentCount;
  state.graphic = async () => makeGraphic(8, 8);
  state.node = () => ({toDataURL: () => 'data:image/png;base64,FAKE'});
  await siglusSetObjectMask(state, 2, 'MaskB');
  assert.ok(state.maskGraphics.has('maskb'), 'decoded graphic stashed by lowercase name');
  assert.equal(state.objectMasks.get(2).url, 'data:image/png;base64,FAKE');
  assert.equal(state.webglPresentCount, before + 1, 'load completion re-presented');
  assert.equal(siglusWebGlCompositorStats(state).compositor.quadsDrawn, 1, 'now GPU-drawn masked');
  assert.deepEqual(gl.uniformValues.get('uMaskEnabled'), [1]);
});

// --- Mask fallback ------------------------------------------------------------------

test('mask fallback: undecoded mask graphic or missing entry keeps the sprite DOM-owned', (t) => {
  const {state, gl, root} = makeHarness(t);
  const object = makeSprite('hero', makeGraphic(4, 4), {mask: 1});
  const dom = markedSprite(root, 'hero');
  // Entry exists but no decoded graphic.
  state.objectMasks = new Map([[1, {name: 'maska', x: 2, y: 16}]]);
  state.maskGraphics = new Map();
  assert.equal(siglusPresentWebGlScene(state, [object]), true);
  assert.equal(
    siglusWebGlCompositorStats(state).compositor.quadsDrawn,
    0,
    'not drawn unmasked on GPU',
  );
  assert.equal(dom.style.display, '', 'DOM canvas stays visible');
  assert.notDeepEqual(gl.uniformValues.get('uMaskEnabled'), [1]);
  // No entry at all.
  state.objectMasks = new Map();
  assert.equal(siglusPresentWebGlScene(state, [object]), true);
  assert.equal(siglusWebGlCompositorStats(state).compositor.quadsDrawn, 0);
  assert.equal(dom.style.display, '');
});

// --- GAN playback -----------------------------------------------------------------

const GAN_FRAMES = [
  {pattern: 0, x: 0, y: 0, alpha: 255, duration: 100},
  {pattern: 1, x: 1, y: 2, alpha: 128, duration: 100},
];

function makeGanObject(start, extra = {}) {
  return makeSprite('anim', undefined, {
    frames: [makeGraphic(4, 4), makeGraphic(5, 5)],
    pattern: 0,
    gan: {file: 'anim.gan', sequence: 0, loop: true, started: start},
    ...extra,
  });
}

test('frame clock: GAN tick selects frames, wraps looping clocks and rests on the last finite frame', () => {
  const start = 20000;
  const ganSequences = new Map([[siglusGanSequenceKey('anim.gan', 0), GAN_FRAMES]]);
  const object = makeGanObject(start);
  const at = (now) => sceneQuad(null, [object], now, {ganSequences})[0];
  assert.equal(at(start).gan.frameIndex, 0);
  assert.equal(at(start).pattern, 0);
  assert.equal(at(start).gan.duration, 200);
  const mid = at(start + 150);
  assert.equal(mid.gan.frameIndex, 1);
  assert.equal(mid.pattern, 1);
  assert.equal(mid.gan.alpha, 128);
  assert.equal(mid.placedX, 11, 'GAN frame x offsets the graphic');
  assert.equal(mid.placedY, 22, 'GAN frame y offsets the graphic');
  const wrapped = at(start + 250);
  assert.equal(wrapped.gan.frameIndex, 0, 'looping clock wraps modulo the total');
  assert.equal(wrapped.pattern, 0);
  // Finite: clamps on the last frame past the total.
  const finite = makeGanObject(start, {
    gan: {file: 'anim.gan', sequence: 0, loop: false, started: start},
  });
  const settled = sceneQuad(null, [finite], start + 500, {ganSequences})[0];
  assert.equal(settled.gan.frameIndex, 1);
  assert.equal(settled.gan.elapsed >= settled.gan.duration, true);
  // Without a table the tick cannot resolve a frame (DOM fallback signal).
  const unresolved = sceneQuad(null, [object], start, {})[0];
  assert.equal(unresolved.gan.frameIndex, -1);
  assert.equal(unresolved.gan.duration, 0);
});

test('loaded GAN: GPU playback advances patterns, caches cuts and folds frame alpha', (t) => {
  const start = 30000;
  const harness = makeHarness(t, start);
  const {state, gl, presenter, raf} = harness;
  const object = makeGanObject(start);
  state.ganSequences = new Map([[siglusGanSequenceKey('anim.gan', 0), GAN_FRAMES]]);
  const dom = markedSprite(harness.root, 'anim');

  assert.equal(siglusPresentWebGlScene(state, [object]), true);
  assert.equal(siglusWebGlCompositorStats(state).compositor.quadsDrawn, 1, 'frame 0 on GPU');
  assert.equal(presenter.textureCache.stats.creates, 1);
  assert.equal(raf.requests, 1, 'looping GAN keeps the loop scheduled');
  assert.equal(dom.style.display, 'none', 'DOM GAN canvas hidden while GPU owns it');

  harness.setClock(start + 150);
  harness.tick();
  assert.equal(presenter.textureCache.stats.creates, 2, 'frame 1 cut uploaded on advance');
  // Vertex alpha = trunc255(alphaByte 255 * frame alpha 128) / 255.
  assert.ok(gl.lastVertexData, 'vertex data recorded');
  approx(gl.lastVertexData[7], 128 / 255, 'GAN frame alpha folded into vertex alpha');

  harness.setClock(start + 250);
  harness.tick();
  assert.equal(presenter.textureCache.stats.creates, 2, 'loop wrap reuses cached frame 0 cut');
  assert.equal(siglusWebGlCompositorStats(state).compositor.quadsDrawn, 3);
});

test('finite GAN settles: loop stops after the total while the last frame stays drawn', (t) => {
  const start = 40000;
  const harness = makeHarness(t, start);
  const {state, raf} = harness;
  const object = makeGanObject(start, {
    gan: {file: 'anim.gan', sequence: 0, loop: false, started: start},
  });
  const ganSequences = new Map([[siglusGanSequenceKey('anim.gan', 0), GAN_FRAMES]]);
  state.ganSequences = ganSequences;

  assert.equal(
    siglusSceneNeedsContinuousFrames([object], undefined, start + 50, {ganSequences}),
    true,
  );
  assert.equal(
    siglusSceneNeedsContinuousFrames([object], undefined, start + 250, {ganSequences}),
    false,
    'past the total the finite GAN is settled when tables are known',
  );
  assert.equal(siglusObjectNeedsContinuousFrames(object, start + 50, ganSequences), true);
  assert.equal(siglusObjectNeedsContinuousFrames(object, start + 250, ganSequences), false);
  // Without tables the conservative legacy rule still applies.
  assert.equal(siglusObjectNeedsContinuousFrames(object, start + 250), true);

  assert.equal(siglusPresentWebGlScene(state, [object]), true);
  assert.equal(raf.requests, 1, 'in-window finite GAN schedules');
  harness.setClock(start + 250);
  harness.tick();
  assert.equal(raf.requests, 1, 'settled finite GAN schedules no further ticks');
  const stats = siglusWebGlCompositorStats(state);
  assert.ok(stats.idleFramesSkipped >= 1);
  // The settled present still drew the clamped last frame.
  assert.equal(stats.compositor.quadsDrawn, 2);
});

test('GAN fallback: no sequence table or missing cut keeps the DOM surface', (t) => {
  const start = 50000;
  const harness = makeHarness(t, start);
  const {state} = harness;
  const object = makeGanObject(start);
  const dom = markedSprite(harness.root, 'anim');
  // No ganSequences at all (the display-integration-test arrangement):
  // the presenter presents fine but draws nothing for the GAN object.
  assert.equal(siglusPresentWebGlScene(state, [object]), true);
  assert.equal(siglusWebGlCompositorStats(state).compositor.quadsDrawn, 0);
  assert.equal(dom.style.display, '', 'DOM GAN canvas remains visible');
  // Table loaded but frame 1 cut graphic missing: frame 0 draws,
  // frame 1 time falls back with nothing drawn for this object.
  state.ganSequences = new Map([[siglusGanSequenceKey('anim.gan', 0), GAN_FRAMES]]);
  object.frames = [makeGraphic(4, 4)];
  assert.equal(siglusPresentWebGlScene(state, [object]), true);
  assert.equal(siglusWebGlCompositorStats(state).compositor.quadsDrawn, 1);
  harness.setClock(start + 150);
  const before = siglusWebGlCompositorStats(state).compositor.quadsDrawn;
  assert.equal(siglusPresentWebGlScene(state, [object]), true);
  assert.equal(
    siglusWebGlCompositorStats(state).compositor.quadsDrawn,
    before,
    'missing cut draws nothing (DOM owns the frame)',
  );
});

// --- Z-order ------------------------------------------------------------------------

test('z-order: plain, GAN and plain quads upload and draw in scene order', (t) => {
  const start = 60000;
  const {state, gl} = makeHarness(t, start);
  const first = makeSprite('first', makeGraphic(4, 4), {order: 0, x: 0, y: 0});
  const gan = makeGanObject(start);
  gan.order = 1;
  gan.x = 20;
  const last = makeSprite('last', makeGraphic(7, 7), {order: 2, x: 40, y: 0});
  // Distinct cut sizes make each upload attributable in record order.
  first.frames = [makeGraphic(4, 4)];
  gan.frames = [makeGraphic(5, 5), makeGraphic(6, 6)];
  last.frames = [makeGraphic(7, 7)];
  state.ganSequences = new Map([[siglusGanSequenceKey('anim.gan', 0), GAN_FRAMES]]);
  assert.equal(siglusPresentWebGlScene(state, [last, gan, first]), true);
  assert.equal(siglusWebGlCompositorStats(state).compositor.quadsDrawn, 3);
  const sizes = gl.uploads
    .filter((upload) => !(upload.width === 1 && upload.height === 1))
    .map((upload) => upload.width);
  assert.deepEqual(sizes, [4, 5, 7], 'uploads follow native (order, layer, slot) draw order');
});
