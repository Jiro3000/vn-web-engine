import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  siglusEndShake,
  siglusStartQuake,
  siglusStartShakeSteps,
  siglusStartZoomQuake,
} from '../dist/engines/siglus/display-quake.js';
import {
  SIGLUS_WEBGL_BACKGROUND_NAME,
  siglusInitWebGlCompositor,
  siglusMarkWebGlQuakesDirty,
  siglusPresentWebGlScene,
  siglusResolveWebGlLiveQuakes,
  siglusSceneNeedsContinuousFrames,
  siglusWebGlCompositorStats,
  siglusWebGlLiveQuakeUniforms,
} from '../dist/engines/siglus/display-webgl.js';
import {
  siglusQuakeProjectStagePoint,
  siglusQuakeSampleUv,
  siglusWipeQuakeUvUniforms,
} from '../dist/engines/siglus/webgl/wipes.js';

/**
 * Phase 6 live GPU quakes on the WebGL2 presenter: screen/object
 * quakes started through display-quake.ts carry frame-clock specs
 * (native calc 0x60a3a0 struct fields anchored in the presenter
 * clock domain) into `siglusPresentWebGlScene`, so the shader
 * corners and the background quad shake exactly once at 60 Hz while
 * the DOM WAAPI quake is retargeted to the DOM layers / message
 * overlay (never an ancestor of the GL canvas). Covers directional,
 * centered, diagonal, zoom and SHAKE-step quakes, stacking, ending
 * fades (end leaf 0x60a2a0), cancellation, end-of-quake settlement
 * with the dirty loop stopping, and the clean DOM fallback for
 * legacy/stub entries without GPU parameters (including the
 * `{stop() {}}` stub from the display-integration suite) and for
 * unsupported spec modes. All graphics are synthetic pixel buffers
 * behind a recording mock WebGL2 context; every timestamp comes
 * from an injected frozen clock, never the wall clock.
 *
 * Native reference (anemoi SiglusEngine.exe 1.1.141.3): quake calc
 * 0x60a3a0 (type dword [this+0xa0] at 0x60a3ab, finite-total imul
 * gate at 0x60a3f1, zoom stage `cmp edx, 2` at 0x60a6c3, power clamp
 * `cmovg` at 0x60a6e1, peak idiv of 0x3e800 at 0x60a6f1), end leaf
 * 0x60a2a0, decay stage 0x60a784.
 */
const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const optional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);

test('PE pin: quake calc 0x60a3a0 gates (imul total, zoom clamp/peak)', {skip: optional}, () => {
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
  // 0x60a3ab: mov edx, dword ptr [esi+0xa0] (quake type)
  assert.equal(at(0x60a3ab, 6), '8b 96 a0 00 00 00');
  // 0x60a3bf: test edi, edi / jle — period <= 0 reset gate
  assert.equal(at(0x60a3bf, 4), '85 ff 0f 8e');
  // 0x60a3f1: imul ecx, edi — finite (cycles+decay)*period gate
  assert.equal(at(0x60a3f1, 3), '0f af cf');
  // 0x60a6c3: cmp edx, 2 — zoom stage type test
  assert.equal(at(0x60a6c3, 3), '83 fa 02');
  // 0x60a6e1: cmovg eax, ecx — power clamped to 255
  assert.equal(at(0x60a6e1, 3), '0f 4f c1');
  // 0x60a6eb: mov eax, 0x3e800 then 0x60a6f1 idiv ecx — zoom peak
  assert.equal(at(0x60a6eb, 5), 'b8 00 e8 03 00');
  assert.equal(at(0x60a6f1, 2), 'f7 f9');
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

// --- Fake quake targets + bare presenter harness ------------------------------

class FakeAnimation {
  constructor() {
    this.playState = 'running';
    this.currentTime = 0;
    this.onfinish = null;
    this.cancelled = false;
  }
  cancel() {
    this.cancelled = true;
    this.playState = 'idle';
  }
  pause() {
    this.playState = 'paused';
  }
  play() {
    this.playState = 'running';
  }
}

class FakeTarget {
  constructor(name) {
    this.name = name;
    this.style = {};
    this.calls = [];
    this.animations = [];
  }
  animate(keyframes, options) {
    const animation = new FakeAnimation();
    this.calls.push({keyframes, options, animation});
    this.animations.push(animation);
    return animation;
  }
  getAnimations() {
    return this.animations;
  }
  querySelectorAll() {
    return [];
  }
  append() {}
}

/** The DOM layers element: a quake target that also roots marked sprites. */
class FakeLayers extends FakeTarget {
  constructor() {
    super('layers');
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

function makeHarness(t, startClock = 100000) {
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
  const layers = new FakeLayers();
  const stageContent = new FakeTarget('stageContent');
  const sceneLayers = new FakeTarget('sceneLayers');
  const message = new FakeTarget('message');
  const state = {
    width: 800,
    height: 600,
    stageContent,
    sceneLayers,
    layers,
    cast: new FakeTarget('cast'),
    effect: new FakeTarget('effect'),
    message,
    quakes: new Map(),
    shakeAnimation: undefined,
    clearStageEffects() {},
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
  // Capture every evaluated scene the presenter hands the compositor.
  const scenes = [];
  const compositor = state.webglPresenter.compositor;
  const renderScene = compositor.renderScene.bind(compositor);
  compositor.renderScene = (scene, resolvers, options) => {
    scenes.push(scene);
    return renderScene(scene, resolvers, options);
  };
  t.after(() => {
    try {
      state.webglPresenter?.dispose();
    } catch {}
  });
  const marked = new Map();
  return {
    state,
    canvas,
    gl,
    raf,
    layers,
    stageContent,
    sceneLayers,
    message,
    scenes,
    object: makeSprite('hero', makeGraphic()),
    setClock(value) {
      clock = value;
    },
    now() {
      return clock;
    },
    tick() {
      const pending = raf.pending;
      raf.pending = null;
      assert.ok(pending, 'expected a scheduled rAF tick');
      pending(clock);
    },
    lastScene() {
      return scenes.at(-1);
    },
    present(objects, options) {
      const list = objects ?? [this.object];
      assert.equal(siglusPresentWebGlScene(state, list, options), true);
      return scenes.at(-1);
    },
    markSprite(name) {
      const element = {dataset: {siglusWebglSprite: name}, style: {}, children: []};
      layers.append(element);
      marked.set(name, element);
      return element;
    },
    markedSprite(name) {
      return marked.get(name);
    },
    // Mirrors the SiglusDisplay wrapper: leaf start, then dirty present.
    startQuake(...args) {
      const duration = siglusStartQuake(state, ...args);
      siglusMarkWebGlQuakesDirty(state);
      return duration;
    },
    startZoomQuake(...args) {
      const duration = siglusStartZoomQuake(state, ...args);
      siglusMarkWebGlQuakesDirty(state);
      return duration;
    },
    startShakeSteps(...args) {
      const duration = siglusStartShakeSteps(state, ...args);
      siglusMarkWebGlQuakesDirty(state);
      return duration;
    },
  };
}

function cornerDelta(scene, settledScene, quadIndex = 0) {
  const corner = scene.quads[quadIndex].corners[0];
  const settled = settledScene.quads[quadIndex].corners[0];
  return [corner[0] - settled[0], corner[1] - settled[1]];
}

// --- Spec capture on entries --------------------------------------------------

test('quake entries carry frame specs anchored in the presenter clock', (t) => {
  const h = makeHarness(t, 5000);
  // No objects presented yet: the dirty mark is a safe no-op.
  assert.equal(siglusMarkWebGlQuakesDirty(h.state), false);
  h.present();
  assert.equal(h.startQuake(0, 100, 1, 0, 20, [1, 0], false, false), 100);
  const vec = h.state.quakes.get('screen:0');
  assert.deepEqual(vec.frameSpec, {
    started: 5000,
    type: 0,
    centered: false,
    period: 100,
    cycles: 1,
    decayCycles: 0,
    power: 20,
    direction: [1, 0],
  });
  assert.equal(siglusMarkWebGlQuakesDirty(h.state), true, 'dirty mark presents with live objects');

  h.setClock(5100);
  assert.equal(h.startZoomQuake(1, 100, 1, 0, 128, 10, -20, false), 100);
  const zoom = h.state.quakes.get('screen:1');
  assert.equal(zoom.frameSpec.type, 2);
  assert.equal(zoom.frameSpec.started, 5100);
  assert.equal(zoom.frameSpec.centerX, 10);
  assert.equal(zoom.frameSpec.centerY, -20);

  h.setClock(5200);
  assert.equal(
    h.startShakeSteps(-1, [
      [10, 0, 50],
      [-5, 5, 50],
    ]),
    100,
  );
  const steps = h.state.quakes.get('screen:-1');
  assert.equal(steps.frameSpec.type, 'steps');
  assert.equal(steps.frameSpec.started, 5200);
  assert.deepEqual(steps.frameSpec.steps, [
    [10, 0, 50],
    [-5, 5, 50],
  ]);

  // DOM mode (no presenter) keeps the legacy stageContent target.
  const plain = {
    quakes: new Map(),
    sceneLayers: new FakeTarget('sceneLayers'),
    stageContent: new FakeTarget('stageContent'),
    layers: new FakeTarget('layers'),
    width: 800,
    height: 600,
    webglNow: () => 7000,
  };
  siglusStartQuake(plain, 0, 100, 1, 0, 20, [1, 0], false, false);
  assert.equal(plain.stageContent.calls.length, 1, 'DOM mode animates stageContent as before');
  assert.equal(plain.layers.calls.length, 0);
  assert.equal(plain.quakes.get('screen:0').frameSpec.started, 7000);
});

// --- Directional / centered / diagonal GPU quakes -----------------------------

test('directional vec quake shakes GL quads in the shader, canvas stays visible', (t) => {
  const h = makeHarness(t, 10000);
  const sprite = h.markSprite('hero');
  const settled = h.present();
  assert.deepEqual(settled.quake, {dx: 0, dy: 0, zoomPermille: 1000, active: false});

  h.startQuake(0, 100, 1, 0, 20, [1, 0], false, false);
  // Start present happened at elapsed 0 (drift 0); advance to the peak.
  h.setClock(10050);
  const peak = h.present();
  assert.deepEqual(peak.quake, {dx: 20, dy: 0, zoomPermille: 1000, active: true});
  assert.deepEqual(cornerDelta(peak, settled), [20, 0], 'corner moved by exactly dx');
  assert.equal(peak.quads[0].quake.dx, 20);
  assert.equal(h.canvas.style.display, '', 'GL canvas visible during GPU quake');
  assert.equal(sprite.style.display, 'none', 'DOM sprite stays hidden (GL owns it)');

  // Upward direction [0,-1] peaks at dy=-20; centered peaks at +half then -half.
  h.state.quakes.clear();
  h.setClock(11000);
  h.startQuake(0, 100, 1, 1, 20, [0, -1], false, false);
  h.setClock(11050);
  assert.deepEqual(h.present().quake, {dx: 0, dy: -20, zoomPermille: 1000, active: true});

  h.state.quakes.clear();
  h.setClock(12000);
  h.startQuake(0, 100, 1, 0, 20, [1, 0], true, false);
  h.setClock(12025);
  assert.equal(h.present().quake.dx, 10, 'centered quarter: easeOut to half power');
  h.setClock(12075);
  assert.equal(h.present().quake.dx, -10, 'centered last quarter: negative half power');

  // Diagonal direction multiplies the amplitude per axis (imul at 0x60a6ab).
  h.state.quakes.clear();
  h.setClock(13000);
  h.startQuake(0, 100, 1, 0, 21, [1, 1], false, false);
  h.setClock(13050);
  const diag = h.present();
  assert.equal(diag.quake.dx, 21);
  assert.equal(diag.quake.dy, 21);
});

test('zoom quake scales corners about the stage centre plus centre offset', (t) => {
  const h = makeHarness(t, 20000);
  const settled = h.present();
  h.startZoomQuake(2, 100, 1, 0, 128, 10, -20, false);
  h.setClock(20050);
  const peak = h.present();
  assert.equal(peak.quake.zoomPermille, 2000, 'power 128: peak trunc(0x3e800/128)');
  assert.equal(peak.quake.active, true);
  // Every corner is the settled corner zoomed about (400+10, 300-20).
  const size = {width: 800, height: 600};
  for (let i = 0; i < 4; i++) {
    const expected = siglusQuakeProjectStagePoint(
      settled.quads[0].corners[i],
      peak.quake,
      size,
      [10, -20],
    );
    const actual = peak.quads[0].corners[i];
    assert.ok(
      Math.abs(actual[0] - expected[0]) < 1e-9 && Math.abs(actual[1] - expected[1]) < 1e-9,
      `corner ${i} zoom projection`,
    );
  }
  assert.equal(h.canvas.style.display, '', 'GL canvas visible during zoom quake');

  // Wipe uniforms are the exact inverse sampling transform of the
  // forward stage projection the corners baked.
  const uniforms = siglusWebGlLiveQuakeUniforms(h.state, 20050);
  assert.equal(uniforms.zoom, 2);
  assert.equal(uniforms.active, true);
  assert.deepEqual([...uniforms.offsetUv], [0, 0]);
  assert.ok(Math.abs(uniforms.centerUv[0] - 410 / 800) < 1e-12);
  assert.ok(Math.abs(uniforms.centerUv[1] - (1 - 280 / 600)) < 1e-12);
  const viaHelper = siglusWipeQuakeUvUniforms(peak.quake, size, [10, -20]);
  assert.deepEqual({...uniforms}, {...viaHelper});
  // Inverse check: sampling the projected uv returns the settled uv.
  const settledUv = [
    settled.quads[0].corners[0][0] / 800,
    1 - settled.quads[0].corners[0][1] / 600,
  ];
  const projectedUv = [peak.quads[0].corners[0][0] / 800, 1 - peak.quads[0].corners[0][1] / 600];
  const back = siglusQuakeSampleUv(projectedUv, uniforms);
  assert.ok(Math.abs(back[0] - settledUv[0]) < 1e-9 && Math.abs(back[1] - settledUv[1]) < 1e-9);
});

test('SHAKE step quakes follow the step table and settle at the total', (t) => {
  const h = makeHarness(t, 30000);
  h.present();
  h.startShakeSteps(-1, [
    [10, 0, 50],
    [-5, 5, 50],
  ]);
  h.setClock(30025);
  assert.deepEqual(h.present().quake, {dx: 10, dy: 0, zoomPermille: 1000, active: true});
  h.setClock(30075);
  assert.deepEqual(h.present().quake, {dx: -5, dy: 5, zoomPermille: 1000, active: true});
  h.setClock(30100);
  const done = h.present();
  assert.deepEqual(done.quake, {dx: 0, dy: 0, zoomPermille: 1000, active: false});
  assert.equal(h.canvas.style.display, '', 'canvas visible again at settlement');
});

test('stacked quakes sum translations; vec + zoom compose in one evaluation', (t) => {
  const h = makeHarness(t, 40000);
  h.present();
  h.startQuake(0, 100, 1, 0, 20, [1, 0], false, false);
  h.startQuake(1, 100, 1, 0, 10, [0, 1], false, false);
  h.setClock(40050);
  const stacked = h.present();
  assert.deepEqual(stacked.quake, {dx: 20, dy: 10, zoomPermille: 1000, active: true});

  h.state.quakes.clear();
  h.setClock(41000);
  h.startQuake(0, 100, 1, 0, 20, [1, 0], false, false);
  h.startZoomQuake(1, 100, 1, 0, 128, 0, 0, false);
  h.setClock(41050);
  const both = h.present();
  assert.equal(both.quake.dx, 20);
  assert.equal(both.quake.zoomPermille, 2000);
  assert.equal(both.quake.active, true);

  // Decay stage (0x60a784): cycles=1 decay=1 halves the peak at 150ms.
  h.state.quakes.clear();
  h.setClock(42000);
  h.startQuake(0, 100, 1, 1, 20, [1, 0], false, false);
  h.setClock(42150);
  assert.equal(h.present().quake.dx, 10, 'phase 50 amp 20 at decay factor 0.5');
});

// --- No double-shake -----------------------------------------------------------

test('no double-shake: DOM animation retargets off the canvas ancestors', (t) => {
  const h = makeHarness(t, 50000);
  h.present();
  // Stage-only quake: DOM animation lands on layers only.
  h.startQuake(0, 100, 1, 0, 20, [1, 0], false, false);
  assert.equal(h.stageContent.calls.length, 0, 'stageContent (canvas parent) never animated');
  assert.equal(h.sceneLayers.calls.length, 0, 'sceneLayers (canvas ancestor) never animated');
  assert.equal(h.layers.calls.length, 1, 'DOM stage layers mirror the shake');
  assert.equal(h.message.calls.length, 0, 'stage-only quake leaves the message window still');
  assert.equal(h.state.quakes.get('screen:0').target, h.layers);
  assert.equal(h.canvas.style.transform, undefined, 'no CSS transform on the GL canvas itself');

  // Full-screen quake: layers + message overlay mirror, ancestors stay clean.
  h.state.quakes.clear();
  const layersBefore = h.layers.calls.length;
  h.setClock(51000);
  h.startQuake(0, 100, 1, 0, 20, [1, 0], false, true);
  const entry = h.state.quakes.get('screen:0');
  assert.equal(entry.shakeAll, true);
  assert.equal(h.layers.calls.length, layersBefore + 1);
  assert.equal(h.message.calls.length, 1, 'full-screen quake shakes the message overlay');
  assert.equal(entry.overlayTargets[0], h.message);
  assert.equal(entry.overlayAnimations.length, 1);
  assert.equal(h.stageContent.calls.length, 0);
  assert.equal(h.sceneLayers.calls.length, 0);

  // Replacement cancels primary + overlay animations together.
  const primary = entry.animation;
  const overlay = entry.overlayAnimations[0];
  h.startQuake(0, 100, 1, 0, 10, [0, 1], false, true);
  assert.equal(primary.cancelled, true);
  assert.equal(overlay.cancelled, true);

  // Zoom origin is set on the retargeted DOM elements, not the canvas parent.
  h.state.quakes.clear();
  h.setClock(52000);
  h.startZoomQuake(3, 100, 1, 0, 64, 5, 6, false);
  assert.equal(h.stageContent.style.transformOrigin, undefined);
  assert.equal(h.layers.style.transformOrigin, '405px 306px');
});

// --- Dirty loop: 60 Hz while live, settlement, cancellation -------------------

test('dirty loop ticks at 60 Hz during a finite quake and stops settled', (t) => {
  const h = makeHarness(t, 60000);
  h.present();
  const stats0 = siglusWebGlCompositorStats(h.state);
  h.startQuake(0, 100, 1, 0, 20, [1, 0], false, false);
  assert.ok(h.raf.pending, 'quake start schedules the loop');
  assert.equal(
    siglusSceneNeedsContinuousFrames([], undefined, 60000, {
      quakes: [h.state.quakes.get('screen:0').frameSpec],
    }),
    true,
  );

  h.setClock(60050);
  h.tick();
  assert.equal(h.lastScene().quake.dx, 20);
  assert.ok(h.raf.pending, 'still live at the peak: next tick scheduled');

  h.setClock(60100);
  h.tick();
  const settled = h.lastScene();
  assert.deepEqual(settled.quake, {dx: 0, dy: 0, zoomPermille: 1000, active: false});
  assert.equal(h.raf.pending, null, 'loop stops at settlement');
  const stats = siglusWebGlCompositorStats(h.state);
  assert.ok(stats.idleFramesSkipped > stats0.idleFramesSkipped, 'settled present recorded idle');
  assert.equal(h.canvas.style.display, '', 'canvas visible on the settled frame');
  assert.equal(
    siglusSceneNeedsContinuousFrames([], undefined, 60100, {
      quakes: [h.state.quakes.get('screen:0').frameSpec],
    }),
    false,
    'expired spec needs no continuous frames',
  );
});

test('infinite quake keeps ticking until cancelled, then settles', (t) => {
  const h = makeHarness(t, 70000);
  h.present();
  h.startQuake(0, 100, 0, 0, 20, [1, 0], false, false);
  h.setClock(71000);
  h.tick();
  assert.ok(h.raf.pending, 'infinite quake never settles on its own');
  assert.equal(h.lastScene().quake.active, true);

  // Cancellation via endShake(0): entry gone, dirty present settles.
  h.setClock(71050);
  siglusEndShake(h.state, 0, 0);
  assert.equal(h.state.quakes.has('screen:0'), false);
  assert.equal(siglusMarkWebGlQuakesDirty(h.state), true);
  assert.deepEqual(h.lastScene().quake, {dx: 0, dy: 0, zoomPermille: 1000, active: false});
  assert.equal(h.raf.pending, null, 'pending tick cancelled on settlement');
  assert.ok(h.raf.cancelled >= 1);
});

test('ending fade scales the GPU quake to identity (end leaf 0x60a2a0)', (t) => {
  const h = makeHarness(t, 80000);
  h.present();
  h.startQuake(0, 200, 1, 0, 20, [1, 0], false, false);
  const entry = h.state.quakes.get('screen:0');
  entry.animation.currentTime = 100;
  h.setClock(80100);
  siglusEndShake(h.state, 0, 100);
  const ending = h.state.quakes.get('screen:0');
  assert.equal(ending.ending, true);
  assert.equal(ending.frameSpec.endDuration, 100);
  assert.equal(ending.frameSpec.endStarted, 80100);
  assert.equal(ending.frameSpec.endBaseElapsed, 100);
  assert.equal(ending.target, h.layers, 'ending continues on the retargeted original target');
  assert.equal(h.stageContent.calls.length, 0);

  assert.equal(h.present().quake.dx, 20, 'endElapsed 0: raw peak, factor 1');
  h.setClock(80150);
  // raw elapsed 150 (phase 150: easeOut half->0 boundary amp 10) x factor 0.5.
  assert.equal(h.present().quake.dx, 5);
  h.setClock(80200);
  const done = h.present();
  assert.deepEqual(done.quake, {dx: 0, dy: 0, zoomPermille: 1000, active: false});
});

test('zoom ending fade returns permille toward 1000 instead of snapping', (t) => {
  const h = makeHarness(t, 90000);
  h.present();
  h.startZoomQuake(1, 200, 1, 0, 128, 0, 0, false);
  h.state.quakes.get('screen:1').animation.currentTime = 100;
  h.setClock(90100);
  siglusEndShake(h.state, 1, 100);
  const ending = h.state.quakes.get('screen:1');
  assert.equal(ending.frameSpec.type, 2);
  assert.equal(ending.frameSpec.endBaseElapsed, 100);
  assert.equal(h.present().quake.zoomPermille, 2000, 'raw peak at endElapsed 0');
  h.setClock(90150);
  // Raw at 150: phase 150 -> mid 1500; factor 0.5 -> trunc(500*0.5)+1000.
  assert.equal(h.present().quake.zoomPermille, 1250);
  h.setClock(90200);
  assert.equal(h.present().quake.zoomPermille, 1000);
  assert.equal(h.present().quake.active, false);
});

// --- Background quad -------------------------------------------------------------

test('background quad shakes with the scene quake (vec and zoom)', (t) => {
  const h = makeHarness(t, 100000);
  const bg = {name: 'bg', graphic: makeGraphic(800, 600)};
  const settled = h.present([h.object], {background: bg});
  assert.equal(settled.quads[0].name, SIGLUS_WEBGL_BACKGROUND_NAME);

  h.startQuake(0, 100, 1, 0, 20, [1, 0], false, false);
  h.setClock(100050);
  const moved = h.present([h.object], {background: bg});
  const bgQuad = moved.quads[0];
  assert.deepEqual(bgQuad.quake, moved.quake);
  assert.deepEqual(cornerDelta(moved, settled), [20, 0], 'background corner translated by dx');

  h.state.quakes.clear();
  h.setClock(101000);
  h.startZoomQuake(1, 100, 1, 0, 128, 0, 0, false);
  h.setClock(101050);
  const zoomed = h.present([h.object], {background: bg});
  const expected = siglusQuakeProjectStagePoint(
    settled.quads[0].corners[2],
    zoomed.quake,
    {width: 800, height: 600},
    [0, 0],
  );
  assert.ok(
    Math.abs(zoomed.quads[0].corners[2][0] - expected[0]) < 1e-9 &&
      Math.abs(zoomed.quads[0].corners[2][1] - expected[1]) < 1e-9,
    'background corner zoomed about the stage centre',
  );
});

// --- Fallbacks ---------------------------------------------------------------------

test('stub quake entry falls back to DOM (canvas hidden), then recovers', (t) => {
  const h = makeHarness(t, 110000);
  const sprite = h.markSprite('hero');
  h.present();
  assert.equal(h.canvas.style.display, '');
  assert.equal(sprite.style.display, 'none');

  // The exact legacy stub shape from the display-integration suite.
  h.state.quakes.set(0, {stop() {}});
  const stubbed = h.present();
  assert.deepEqual(stubbed.quake, {dx: 0, dy: 0, zoomPermille: 1000, active: false});
  assert.equal(h.canvas.style.display, 'none', 'GL canvas hidden behind DOM quake');
  assert.equal(sprite.style.display, '', 'DOM sprite restored during DOM quake');
  const resolved = siglusResolveWebGlLiveQuakes(h.state, 110000);
  assert.equal(resolved.hasUnsupportedQuake, true);
  assert.equal(resolved.specs.length, 0);
  assert.deepEqual(siglusWebGlLiveQuakeUniforms(h.state, 110000), {
    centerUv: [0.5, 0.5],
    offsetUv: [0, 0],
    zoom: 1,
    active: false,
  });

  h.state.quakes.clear();
  h.present();
  assert.equal(h.canvas.style.display, '', 'GL canvas returns when the stub clears');
  assert.equal(sprite.style.display, 'none');
});

test('unsupported spec mode and legacy custom entries fall back; mixed sets fall back whole', (t) => {
  const h = makeHarness(t, 120000);
  h.present();

  // Bare spec array with an unsupported mode (type 3 is not a native quake type).
  h.state.quakes = [{started: 120000, type: 3, period: 100, cycles: 1, decayCycles: 0, power: 10}];
  h.present();
  assert.equal(h.canvas.style.display, 'none', 'unsupported mode hides the GL canvas');
  assert.equal(siglusResolveWebGlLiveQuakes(h.state, 120000).hasUnsupportedQuake, true);

  // A valid bare spec array drives the GPU directly.
  h.state.quakes = [
    {
      started: 120000,
      type: 0,
      period: 100,
      cycles: 1,
      decayCycles: 0,
      power: 20,
      direction: [1, 0],
    },
  ];
  h.setClock(120050);
  const bare = h.present();
  assert.equal(bare.quake.dx, 20);
  assert.equal(h.canvas.style.display, '', 'valid bare specs keep the canvas visible');

  // Mixed valid spec + stub: the whole stage falls back (no half-shake).
  h.state.quakes = [
    {started: 120000, type: 2, period: 100, cycles: 1, decayCycles: 0, power: 128},
    {stop() {}},
  ];
  h.present();
  assert.equal(h.canvas.style.display, 'none', 'mixed unsupported set falls back whole');

  // Legacy entry with a displacement closure but no frameSpec.
  h.state.quakes = new Map([
    [
      'screen:0',
      {
        animation: new FakeAnimation(),
        duration: 100,
        infinite: false,
        hasDisplacement: true,
        displacement: () => [7, 7],
        kind: 'vec',
      },
    ],
  ]);
  h.present();
  assert.equal(h.canvas.style.display, 'none', 'custom displacement entry has no GPU params');

  // Bare {size} shape cannot be inspected: unsupported while non-empty.
  h.state.quakes = {size: 1};
  h.present();
  assert.equal(h.canvas.style.display, 'none');
  h.state.quakes = {size: 0};
  h.present();
  assert.equal(h.canvas.style.display, '', 'empty bare shape does not block GL');
});

test('paused quake entries fall back to DOM; resuming restores the GPU quake', (t) => {
  const h = makeHarness(t, 130000);
  h.present();
  h.startQuake(0, 100, 1, 0, 20, [1, 0], false, false);
  const entry = h.state.quakes.get('screen:0');
  entry.animation.pause();
  h.setClock(130050);
  h.present();
  assert.equal(
    h.canvas.style.display,
    'none',
    'paused entry cannot be mirrored by the frame clock',
  );
  entry.animation.play();
  const resumed = h.present();
  assert.equal(h.canvas.style.display, '');
  assert.equal(resumed.quake.dx, 20, 'resumed spec evaluates at the same timestamp');
});

test('resolver handles empty/missing quakes and finished entries as settled', (t) => {
  const h = makeHarness(t, 140000);
  assert.deepEqual(siglusResolveWebGlLiveQuakes({}, 140000).specs, []);
  assert.equal(siglusResolveWebGlLiveQuakes(undefined, 140000).hasQuake, false);
  assert.equal(siglusResolveWebGlLiveQuakes({quakes: new Map()}, 140000).hasQuake, false);

  const finished = new Map([
    [
      'screen:0',
      {
        animation: {playState: 'finished'},
        frameSpec: {
          started: 140000,
          type: 0,
          period: 100,
          cycles: 0,
          decayCycles: 0,
          power: 20,
          direction: [1, 0],
        },
      },
    ],
  ]);
  const resolved = siglusResolveWebGlLiveQuakes({quakes: finished}, 140050);
  assert.equal(
    resolved.hasUnsupportedQuake,
    false,
    'finished entries are settled, not unsupported',
  );
  assert.equal(resolved.specs.length, 0);
  assert.equal(resolved.quake.active, false);

  // Direct spec-shaped entries (no frameSpec wrapper) also resolve.
  const direct = new Map([
    [
      'screen:0',
      {
        animation: {playState: 'running'},
        started: 140000,
        type: 1,
        period: 100,
        cycles: 1,
        decayCycles: 0,
        power: 20,
        direction: [0, 1],
      },
    ],
  ]);
  const directResolved = siglusResolveWebGlLiveQuakes({quakes: direct}, 140025);
  assert.equal(directResolved.quake.dy, 10, 'centered quarter at 25ms: easeOut to half power');
  assert.equal(directResolved.quake.active, true);
});
