import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  SiglusDisplay,
  siglusFinishWebGlWipe,
  siglusPresentWebGlScene,
  siglusStartWebGlWipe,
  siglusWebGlCompositorStats,
  siglusWebGlWipeActive,
  siglusWebGlWipeSourceForStageSpec,
} from '../dist/engines/siglus/display.js';
import {siglusFinishWipe} from '../dist/engines/siglus/display-stage.js';
import {
  siglusDisposeWebGlCompositor,
  siglusInitWebGlCompositor,
} from '../dist/engines/siglus/display-webgl.js';
import {
  siglusMaskWipeSource,
  siglusWipeSourceForNativeType,
} from '../dist/engines/siglus/webgl/wipes.js';

/**
 * Phase 6 live GPU wipes: `SiglusWebGl2WipePresenter` wired into the
 * display so real transitions (`show(..., duration > 0, fan,
 * speedMode, startTime)`, `setBackground(..., duration > 0)`,
 * `finishWipe()`) composite on the GPU instead of falling back to
 * DOM/WAAPI wipes. The outgoing stage renders into the back FBO and
 * the incoming stage into the front FBO (the WebGL analogue of the
 * native front/back page swap 0x616060, entered from the transition
 * runner 0x6b3730); the dirty rAF loop evaluates progress with
 * `siglusWipeStateAt` (startTime seed `mov eax,[ecx+0x2c]` at
 * 0x630f54, duration test `cmp [ecx+0x30],0` at 0x630f6c, speed
 * dispatch 0x630f8d, finish gate 0x630ff1) and live quakes at the
 * same timestamp. Covers crossfade, directional/native procedural,
 * fan and custom-mask wipes, speedMode/startTime seeding,
 * `finishWipe()` early completion, mid-wipe refresh presents,
 * abort/dispose/context-loss cleanup, DOM fallback for legacy
 * `display.wipe` stubs and unsupported sources, and zero leaked
 * GL handles. All graphics are synthetic pixel buffers behind a
 * recording mock WebGL2; every timestamp comes from an injected
 * frozen clock — never the wall clock (no exact-ms assertions).
 *
 * Native reference (anemoi SiglusEngine.exe 1.1.141.3, sha256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * startTime seed 0x630f54, progress leaf 0x630f6c..0x630ff4,
 * transition runner 0x6b3730, stage swap 0x616060.
 */
const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const optional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);

test('PE pin: startTime seed 0x630f54 and duration test 0x630f6c', {skip: optional}, () => {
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
  // 0x630f54: mov eax,[ecx+0x2c] / mov [ecx+0x28],eax / mov [ecx+0x64],2
  assert.equal(at(0x630f54, 12), '8b 41 2c 89 41 28 c7 41 64 02 00 00');
  // 0x630f6c: cmp dword ptr [ecx+0x30], 0
  assert.equal(at(0x630f6c, 4), '83 79 30 00');
  // 0x6b3730: push ebp / mov ebp,esp (transition runner entry)
  assert.equal(at(0x6b3730, 4), '55 8b ec 83');
});

// --- Recording mock WebGL2 -----------------------------------------------------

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
  FRAMEBUFFER_COMPLETE: 0x8d40,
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
  ONE: 1,
  ZERO: 0,
  SRC_ALPHA: 0x0302,
  ONE_MINUS_SRC_ALPHA: 0x0303,
  FUNC_ADD: 0x8006,
  FUNC_SUBTRACT: 0x800a,
  FUNC_REVERSE_SUBTRACT: 0x800b,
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
    this.created = {shader: [], program: [], vao: [], buffer: [], texture: [], framebuffer: []};
    this.deleted = {shader: [], program: [], vao: [], buffer: [], texture: [], framebuffer: []};
    this.draws = [];
    this.uploads = [];
    this.readPixelsCalls = 0;
    this.clears = 0;
    this.uniformValues = new Map();
    this.locationCache = new Map();
    this.boundTextures = new Map();
    this.activeUnit = 0;
    this.framebuffer = null;
  }
  track(kind) {
    const object = {kind, id: this.nextId++};
    this.live[kind].add(object);
    this.created[kind].push(object);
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
  useProgram(program) {
    this.currentProgram = program;
  }
  getUniformLocation(program, name) {
    const key = `${program?.id}:${name}`;
    if (!this.locationCache.has(key)) this.locationCache.set(key, {name, programId: program?.id});
    return this.locationCache.get(key);
  }
  uniform1i(loc, value) {
    this.uniformValues.set(`${loc?.programId}:${loc?.name}`, value);
  }
  uniform1f(loc, value) {
    this.uniformValues.set(`${loc?.programId}:${loc?.name}`, value);
  }
  uniform2f(loc, ...values) {
    this.uniformValues.set(`${loc?.programId}:${loc?.name}`, values);
  }
  uniform3f(loc, ...values) {
    this.uniformValues.set(`${loc?.programId}:${loc?.name}`, values);
  }
  uniform4f(loc, ...values) {
    this.uniformValues.set(`${loc?.programId}:${loc?.name}`, values);
  }
  uniformMatrix4fv(loc, _transpose, values) {
    this.uniformValues.set(`${loc?.programId}:${loc?.name}`, [...values]);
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
  bindTexture(_target, texture) {
    this.boundTextures.set(this.activeUnit, texture);
  }
  texImage2D(...args) {
    if (typeof args[3] === 'number' && typeof args[4] === 'number')
      this.uploads.push({
        texture: this.boundTextures.get(this.activeUnit),
        width: args[3],
        height: args[4],
      });
  }
  texSubImage2D() {}
  texStorage2D(_target, _levels, _format, width, height) {
    this.uploads.push({texture: this.boundTextures.get(this.activeUnit), width, height});
  }
  texParameteri() {}
  pixelStorei() {}
  deleteTexture(texture) {
    this.deleteKind('texture', texture);
  }
  createFramebuffer() {
    return this.track('framebuffer');
  }
  bindFramebuffer(_target, framebuffer) {
    this.framebuffer = framebuffer;
  }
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
    const uniforms = {};
    const prefix = `${this.currentProgram?.id}:`;
    for (const [key, value] of this.uniformValues) {
      if (!key.startsWith(prefix)) continue;
      const name = key.slice(prefix.length);
      uniforms[name] = Array.isArray(value) ? [...value] : value;
    }
    this.draws.push({
      mode,
      count,
      type,
      offset,
      framebuffer: this.framebuffer,
      texture0: this.boundTextures.get(0) ?? null,
      texture1: this.boundTextures.get(1) ?? null,
      texture2: this.boundTextures.get(2) ?? null,
      uniforms,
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

/** Wipe-composite draws (the ones carrying uMode), in issue order. */
function wipeDraws(gl) {
  return gl.draws.filter((draw) => draw.uniforms.uMode !== undefined);
}

function assertZeroGlLeak(gl) {
  for (const kind of ['shader', 'program', 'vao', 'buffer', 'texture', 'framebuffer']) {
    assert.equal(gl.live[kind].size, 0, `no live ${kind} leaks`);
    assert.equal(gl.deleted[kind].length, gl.created[kind].length, `${kind} delete count`);
    assert.deepEqual(new Set(gl.deleted[kind]), new Set(gl.created[kind]), `${kind} set`);
  }
}

/** Forget mock books after a simulated driver-level context loss. */
function resetGlBooks(gl) {
  gl.live = {
    shader: new Set(),
    program: new Set(),
    vao: new Set(),
    buffer: new Set(),
    texture: new Set(),
    framebuffer: new Set(),
  };
  gl.created = {shader: [], program: [], vao: [], buffer: [], texture: [], framebuffer: []};
  gl.deleted = {shader: [], program: [], vao: [], buffer: [], texture: [], framebuffer: []};
  gl.draws.length = 0;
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

// --- Bare presenter-state harness --------------------------------------------

class FakeGlCanvas {
  constructor() {
    this.width = 0;
    this.height = 0;
    this.style = {};
    this.dataset = {};
    this._listeners = new Map();
  }
  addEventListener(type, listener) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(listener);
  }
  removeEventListener(type, listener) {
    this._listeners.get(type)?.delete(listener);
  }
  dispatch(type) {
    const event = {type, preventDefault() {}};
    for (const listener of [...(this._listeners.get(type) ?? [])]) listener(event);
  }
  getContext() {
    return null;
  }
}

class FakeTarget {
  constructor(name) {
    this.name = name;
    this.style = {};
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

function makeBareHarness(t, startClock = 100000) {
  let clock = startClock;
  const canvas = new FakeGlCanvas();
  const gl = new MockGl(canvas);
  const raf = {requests: 0, cancelled: 0, pending: null};
  const layers = new FakeTarget('layers');
  const state = {
    width: 800,
    height: 600,
    stageContent: new FakeTarget('stageContent'),
    sceneLayers: new FakeTarget('sceneLayers'),
    layers,
    cast: new FakeTarget('cast'),
    effect: new FakeTarget('effect'),
    quakes: new Map(),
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
  const scenes = [];
  const compositor = state.webglPresenter.compositor;
  const renderScene = compositor.renderScene.bind(compositor);
  compositor.renderScene = (scene, resolvers, options) => {
    scenes.push(scene);
    return renderScene(scene, resolvers, options);
  };
  t.after(() => {
    try {
      siglusDisposeWebGlCompositor(state);
    } catch {}
  });
  return {
    state,
    canvas,
    gl,
    raf,
    layers,
    scenes,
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
    present(objects, options) {
      assert.equal(siglusPresentWebGlScene(state, objects, options), true);
    },
    markSprite(name) {
      const element = {dataset: {siglusWebglSprite: name}, style: {}, children: []};
      layers.append(element);
      return element;
    },
    quadNames(scene) {
      return scene.quads.map((quad) => quad.name);
    },
  };
}

async function flushMicrotasks(rounds = 60) {
  for (let i = 0; i < rounds; i++) await Promise.resolve();
}

// --- Crossfade lifecycle -------------------------------------------------------

test('crossfade wipe: captures both pages, drives progress on rAF, resolves at finish', async (t) => {
  const h = makeBareHarness(t, 100000);
  const outgoing = makeSprite('outgoing', makeGraphic());
  const incoming = makeSprite('incoming', makeGraphic());
  const sprite = h.markSprite('incoming');
  h.present([outgoing]);
  assert.equal(
    h.state.webglPresenter.wipePresenter,
    undefined,
    'no wipe program before first wipe',
  );

  let resolved = false;
  const promise = siglusStartWebGlWipe(h.state, {
    objects: [incoming],
    duration: 400,
    source: {kind: 'crossfade'},
  });
  assert.ok(promise, 'crossfade wipe starts on GPU');
  void promise.then(() => {
    resolved = true;
  });
  const wipePresenter = h.state.webglPresenter.wipePresenter;
  assert.ok(wipePresenter, 'presenter now owns a wipe presenter');
  assert.equal(wipePresenter.stats.captures, 2, 'outgoing + incoming pages captured');
  assert.equal(wipePresenter.stats.pairsInUse, 1, 'one FBO pair held by the session');
  assert.equal(siglusWebGlWipeActive(h.state), true);
  assert.equal(siglusWebGlCompositorStats(h.state).wipeActive, true);
  assert.equal(siglusWebGlCompositorStats(h.state).wipeCount, 1);
  assert.equal(h.state.wipe, undefined, 'GPU wipe never installs a DOM wipe animation');
  assert.equal(h.canvas.style.display, '', 'GL canvas visible during GPU wipe');
  assert.equal(sprite.style.display, 'none', 'incoming DOM sprite hidden under GL composite');

  let draws = wipeDraws(h.gl);
  assert.equal(draws.length, 1, 'first wipe frame presented synchronously');
  assert.equal(draws[0].uniforms.uMode, 0, 'crossfade mode');
  assert.equal(draws[0].uniforms.uProgress, 0);
  assert.equal(draws[0].texture0, h.state.webglWipe.pair.front.ref.texture);
  assert.equal(draws[0].texture1, h.state.webglWipe.pair.back.ref.texture);
  assert.ok(h.raf.pending, 'rAF loop scheduled');
  await flushMicrotasks();
  assert.equal(resolved, false, 'promise pending mid-wipe');

  h.setClock(100200);
  h.tick();
  draws = wipeDraws(h.gl);
  assert.equal(draws.length, 2);
  assert.equal(draws[1].uniforms.uProgress, 0.5, 'half-way crossfade at the frozen midpoint');
  assert.equal(wipePresenter.stats.captures, 3, 'front page re-captured live each tick');
  assert.ok(h.raf.pending, 'loop continues while unfinished');
  await flushMicrotasks();
  assert.equal(resolved, false);

  h.setClock(100400);
  h.tick();
  draws = wipeDraws(h.gl);
  assert.equal(draws.at(-1).uniforms.uProgress, 1, 'final frame at progress 1');
  await flushMicrotasks();
  assert.equal(resolved, true, 'session promise resolved at natural finish');
  assert.equal(siglusWebGlWipeActive(h.state), false);
  assert.equal(wipePresenter.stats.pairsInUse, 0, 'FBO pair released');
  assert.equal(wipePresenter.stats.pairsReleased, 1);
  assert.equal(h.raf.pending, null, 'loop stops after settlement');
  assert.deepEqual(
    h.quadNames(h.scenes.at(-1)),
    ['incoming'],
    'settled present shows incoming page',
  );
  assert.equal(h.canvas.style.display, '', 'canvas stays visible on the settled page');
});

// --- Masked native types ---------------------------------------------------------

test('directional native wipe (type 100) composites through the mask path', async (t) => {
  const h = makeBareHarness(t, 200000);
  h.present([makeSprite('before', makeGraphic())]);
  const promise = siglusStartWebGlWipe(h.state, {
    objects: [makeSprite('after', makeGraphic())],
    duration: 400,
    source: siglusWipeSourceForNativeType(100, [0, 0]),
  });
  assert.ok(promise);
  h.setClock(200200);
  h.tick();
  const draw = wipeDraws(h.gl).at(-1);
  assert.equal(draw.uniforms.uMode, 1, 'procedural mask mode');
  assert.equal(draw.uniforms.uSlope, 255, 'sharp directional slope');
  assert.equal(draw.uniforms.uIntercept, 256 * 0.5 - 255);
  const maskTexture = draw.texture2;
  assert.ok(maskTexture, 'mask texture bound on unit 2');
  h.setClock(200400);
  h.tick();
  assert.equal(siglusWebGlWipeActive(h.state), false);
  await promise;
  assert.ok(maskTexture, 'mask texture was uploaded for the directional raster');
});

test('fan wipe and custom mask wipe ride the slope/intercept transfer', async (t) => {
  const h = makeBareHarness(t, 300000);
  h.present([makeSprite('before', makeGraphic())]);
  const fanSource = siglusWebGlWipeSourceForStageSpec({
    softness: 8,
    quadrant: 2,
    reverse: false,
  });
  assert.equal(fanSource.kind, 'fan');
  const fanPromise = siglusStartWebGlWipe(h.state, {
    objects: [makeSprite('fan-in', makeGraphic())],
    duration: 400,
    source: fanSource,
  });
  assert.ok(fanPromise);
  h.setClock(300200);
  h.tick();
  let draw = wipeDraws(h.gl).at(-1);
  assert.equal(draw.uniforms.uMode, 1, 'fan uses mask mode');
  assert.equal(draw.uniforms.uSlope, 1, 'softness band 8/8 -> slope 1 (0x61c210)');
  assert.equal(draw.uniforms.uIntercept, 0, '(slope+1)*0.5 - slope = 0 at the midpoint');
  assert.equal(siglusFinishWebGlWipe(h.state), true, 'finishWipe settles the fan wipe');
  await fanPromise;

  const maskSource = siglusMaskWipeSource({
    softness: 0.5,
    width: 2,
    height: 2,
    values: new Uint8Array([0, 85, 170, 255]),
  });
  h.setClock(301000);
  const maskPromise = siglusStartWebGlWipe(h.state, {
    objects: [makeSprite('mask-in', makeGraphic())],
    duration: 400,
    source: maskSource,
  });
  assert.ok(maskPromise);
  h.setClock(301200);
  h.tick();
  draw = wipeDraws(h.gl).at(-1);
  assert.equal(draw.uniforms.uMode, 1, 'custom mask mode');
  assert.equal(draw.uniforms.uSlope, 128, 'softness 0.5 -> slope 255-254*0.5');
  assert.equal(draw.uniforms.uIntercept, 129 * 0.5 - 128);
  h.setClock(301400);
  h.tick();
  assert.equal(siglusWebGlWipeActive(h.state), false);
  await maskPromise;
});

// --- Clock seeding ---------------------------------------------------------------

test('speedMode and startTime seed the wipe clock (0x630f54 / 0x630f8d)', async (t) => {
  const h = makeBareHarness(t, 400000);
  h.present([makeSprite('before', makeGraphic())]);
  const promise = siglusStartWebGlWipe(h.state, {
    objects: [makeSprite('after', makeGraphic())],
    duration: 400,
    speedMode: 1,
    startTime: 100,
    source: {kind: 'crossfade'},
  });
  assert.ok(promise);
  // Elapsed starts at the 100 ms seed: (100/400)^2 quadratic-in = 1/16.
  assert.equal(wipeDraws(h.gl)[0].uniforms.uProgress, 0.0625, 'seeded quadratic-in progress');
  h.setClock(400100);
  h.tick();
  // Elapsed 200: (200/400)^2 = 1/4.
  assert.equal(wipeDraws(h.gl).at(-1).uniforms.uProgress, 0.25);
  assert.equal(siglusFinishWipe(h.state), true, 'stage-level finishWipe settles the GPU wipe');
  await promise;
  assert.equal(siglusFinishWipe(h.state), false, 'second finish is a no-op');
});

test('startTime at or beyond duration and instant sources never start a session', (t) => {
  const h = makeBareHarness(t, 500000);
  const incoming = [makeSprite('after', makeGraphic())];
  assert.equal(
    siglusStartWebGlWipe(h.state, {
      objects: incoming,
      duration: 400,
      startTime: 400,
      source: {kind: 'crossfade'},
    }),
    undefined,
  );
  assert.equal(
    siglusStartWebGlWipe(h.state, {
      objects: incoming,
      duration: 400,
      source: siglusWipeSourceForNativeType(1),
    }),
    undefined,
    'instant type keeps the steady present path',
  );
  assert.equal(
    siglusStartWebGlWipe(h.state, {objects: incoming, duration: 0, source: {kind: 'crossfade'}}),
    undefined,
  );
  assert.equal(h.state.webglPresenter.wipePresenter, undefined, 'no wipe program created');
});

// --- finishWipe / refresh / abort --------------------------------------------------

test('finishWipe() completes a long wipe instantly on the incoming page', async (t) => {
  const h = makeBareHarness(t, 600000);
  h.present([makeSprite('before', makeGraphic())]);
  const promise = siglusStartWebGlWipe(h.state, {
    objects: [makeSprite('after', makeGraphic())],
    duration: 60000,
    source: {kind: 'crossfade'},
  });
  assert.ok(promise);
  h.setClock(600100);
  assert.equal(siglusFinishWebGlWipe(h.state), true);
  await promise;
  assert.equal(siglusWebGlWipeActive(h.state), false);
  assert.deepEqual(h.quadNames(h.scenes.at(-1)), ['after'], 'incoming page presented at finish');
  assert.equal(h.raf.pending, null, 'pending tick cancelled by the settled present');
  assert.equal(siglusFinishWebGlWipe(h.state), false);
});

test('mid-wipe refresh present re-captures the front page live', async (t) => {
  const h = makeBareHarness(t, 700000);
  h.present([makeSprite('before', makeGraphic())]);
  const promise = siglusStartWebGlWipe(h.state, {
    objects: [makeSprite('first', makeGraphic())],
    duration: 400,
    source: {kind: 'crossfade'},
  });
  assert.ok(promise);
  const wipePresenter = h.state.webglPresenter.wipePresenter;
  const capturesBefore = wipePresenter.stats.captures;
  h.setClock(700100);
  const refreshed = makeSprite('refreshed', makeGraphic());
  assert.equal(siglusPresentWebGlScene(h.state, [refreshed]), true);
  assert.equal(wipePresenter.stats.captures, capturesBefore + 1, 'front re-captured on refresh');
  assert.deepEqual([...h.state.webglWipe.incomingObjects], [refreshed]);
  assert.equal(wipeDraws(h.gl).at(-1).uniforms.uProgress, 0.25, 'wipe clock unaffected by refresh');
  h.setClock(700400);
  h.tick();
  assert.equal(siglusWebGlWipeActive(h.state), false, 'wipe settled at duration');
  await promise;
  assert.deepEqual(
    h.quadNames(h.scenes.at(-1)),
    ['refreshed'],
    'settled page is the refreshed one',
  );
});

test('abort signal settles onto the incoming page and releases the pair', async (t) => {
  const h = makeBareHarness(t, 800000);
  h.present([makeSprite('before', makeGraphic())]);
  const controller = new AbortController();
  const promise = siglusStartWebGlWipe(h.state, {
    objects: [makeSprite('after', makeGraphic())],
    duration: 400,
    source: {kind: 'crossfade'},
    signal: controller.signal,
  });
  assert.ok(promise);
  const wipePresenter = h.state.webglPresenter.wipePresenter;
  h.setClock(800100);
  controller.abort();
  await promise;
  assert.equal(siglusWebGlWipeActive(h.state), false);
  assert.equal(wipePresenter.stats.pairsInUse, 0, 'pair released on abort');
  assert.deepEqual(h.quadNames(h.scenes.at(-1)), ['after'], 'incoming page settled after abort');
  assert.equal(h.raf.pending, null, 'loop stopped');
});

// --- Dispose / context loss ---------------------------------------------------------

test('dispose mid-wipe resolves the promise and frees every GL handle', async (t) => {
  const h = makeBareHarness(t, 900000);
  h.present([makeSprite('before', makeGraphic())]);
  const promise = siglusStartWebGlWipe(h.state, {
    objects: [makeSprite('after', makeGraphic())],
    duration: 400,
    source: siglusWipeSourceForNativeType(100, [0, 0]),
  });
  assert.ok(promise);
  let resolved = false;
  void promise.then(() => {
    resolved = true;
  });
  siglusDisposeWebGlCompositor(h.state);
  await flushMicrotasks();
  assert.equal(resolved, true, 'dispose resolves the wipe promise');
  assert.equal(h.state.webglPresenter, null);
  assertZeroGlLeak(h.gl);
});

test('context loss mid-wipe settles to DOM and recovers after restore', async (t) => {
  const h = makeBareHarness(t, 1000000);
  const sprite = h.markSprite('after');
  h.present([makeSprite('before', makeGraphic())]);
  const promise = siglusStartWebGlWipe(h.state, {
    objects: [makeSprite('after', makeGraphic())],
    duration: 400,
    source: {kind: 'crossfade'},
  });
  assert.ok(promise);
  let resolved = false;
  void promise.then(() => {
    resolved = true;
  });
  h.gl.contextLostFlag = true;
  h.canvas.dispatch('webglcontextlost');
  await flushMicrotasks();
  assert.equal(resolved, true, 'context loss resolves the wipe promise');
  assert.equal(siglusWebGlWipeActive(h.state), false);
  assert.equal(h.state.webglFailed, true);
  assert.equal(h.canvas.style.display, 'none', 'GL canvas hidden behind DOM after loss');
  assert.equal(sprite.style.display, '', 'DOM sprite restored after loss');
  // The driver destroyed the old GL objects; restart the mock books
  // so the post-restore rebuild can be leak-checked exactly.
  resetGlBooks(h.gl);
  h.gl.contextLostFlag = false;
  h.canvas.dispatch('webglcontextrestored');
  assert.equal(siglusPresentWebGlScene(h.state, [makeSprite('after', makeGraphic())]), true);
  assert.equal(h.canvas.style.display, '', 'GL canvas back after restore present');
  siglusDisposeWebGlCompositor(h.state);
  assertZeroGlLeak(h.gl);
});

// --- DOM fallbacks --------------------------------------------------------------------

test('legacy display.wipe stub owns the transition (no GPU session, canvas hidden)', (t) => {
  const h = makeBareHarness(t, 1100000);
  const sprite = h.markSprite('hero');
  h.present([makeSprite('hero', makeGraphic())]);
  assert.equal(h.canvas.style.display, '');
  // The exact legacy stub shape from the display-integration suite.
  h.state.wipe = {playState: 'running'};
  assert.equal(
    siglusStartWebGlWipe(h.state, {
      objects: [makeSprite('hero', makeGraphic())],
      duration: 400,
      source: {kind: 'crossfade'},
    }),
    undefined,
    'injected DOM wipe stub blocks the GPU wipe',
  );
  assert.equal(h.state.webglPresenter.wipePresenter, undefined, 'no wipe program created');
  assert.equal(siglusPresentWebGlScene(h.state, [makeSprite('hero', makeGraphic())]), true);
  assert.equal(h.canvas.style.display, 'none', 'GL canvas hidden during DOM wipe (legacy rule)');
  assert.equal(sprite.style.display, '', 'DOM sprite restored during DOM wipe');
  h.state.wipe = undefined;
  assert.equal(siglusPresentWebGlScene(h.state, [makeSprite('hero', makeGraphic())]), true);
  assert.equal(h.canvas.style.display, '', 'GL canvas returns when the stub clears');
  assert.equal(sprite.style.display, 'none');
});

test('unsupported sources and quakes keep the DOM transition', (t) => {
  const h = makeBareHarness(t, 1200000);
  const incoming = [makeSprite('after', makeGraphic())];
  assert.equal(
    siglusStartWebGlWipe(h.state, {
      objects: incoming,
      duration: 400,
      source: siglusWipeSourceForNativeType(999, []),
    }),
    undefined,
    'procedural type with no raster is unsupported live',
  );
  assert.equal(
    siglusStartWebGlWipe(h.state, {
      objects: incoming,
      duration: 400,
      source: {
        kind: 'mask',
        mask: {softness: 0, width: 3, height: 3, values: new Uint8Array(4)},
      },
    }),
    undefined,
    'malformed custom mask is unsupported',
  );
  h.state.quakes.set(0, {stop() {}});
  assert.equal(
    siglusStartWebGlWipe(h.state, {
      objects: incoming,
      duration: 400,
      source: {kind: 'crossfade'},
    }),
    undefined,
    'unsupported quake entry blocks the GPU wipe',
  );
  h.state.quakes.clear();
  assert.equal(h.state.webglPresenter.wipePresenter, undefined, 'fallbacks create no session');
  assert.equal(siglusWebGlWipeActive(h.state), false);
});

// --- Full SiglusDisplay integration -------------------------------------------------
//
// Fake DOM copied from the display-integration harness pattern: the
// real SiglusDisplay constructor mounts its layer tree on FakeEl
// nodes, graphics are synthetic pixel buffers, and the GL canvas is
// served by the recording MockGl above.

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

function makeFullHarness(t, startClock, {glAvailable = true} = {}) {
  const harness = installFakeDom({glAvailable});
  t.after(() => harness.restore());
  let clock = startClock;
  let tick = null;
  const root = harness.fakeDoc.createElement('div');
  root._root = true;
  const display = new SiglusDisplay(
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
    {
      compositorMode: 'webgl2',
      now: () => clock,
      requestAnimationFrame: (callback) => {
        tick = callback;
        return 1;
      },
      cancelAnimationFrame: () => {
        tick = null;
      },
    },
  );
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  return {
    harness,
    display,
    gl: harness.glInstances[0],
    setClock(value) {
      clock = value;
    },
    hasTick() {
      return !!tick;
    },
    tickOnce() {
      const pending = tick;
      tick = null;
      assert.ok(pending, 'expected a scheduled rAF tick');
      pending(clock);
    },
  };
}

test('SiglusDisplay.show(duration>0) runs the crossfade on GPU, no DOM wipe', async (t) => {
  const h = makeFullHarness(t, 2000000);
  const {display, gl} = h;
  assert.equal(display.resolvedCompositorMode, 'webgl2');
  await display.show([makeSprite('before', makeGraphic())], 0, () => {});
  assert.equal(display.webGlWipePresenter, undefined, 'instant show creates no wipe presenter');

  let settled = false;
  const shown = display.show([makeSprite('after', makeGraphic())], 400, () => {});
  void shown.then(() => {
    settled = true;
  });
  await flushMicrotasks();
  assert.equal(display.compositorStats().wipeActive, true, 'GPU wipe session active');
  assert.ok(display.webGlWipePresenter, 'wipe presenter owned by the display presenter');
  assert.equal(display.wipe, undefined, 'no DOM wipe animation on the display');
  assert.equal(gl && wipeDraws(gl).length >= 1, true, 'wipe composite issued');
  assert.equal(wipeDraws(gl)[0].uniforms.uMode, 0, 'crossfade composite');
  assert.equal(settled, false, 'show() pending while the GPU wipe runs');

  h.setClock(2000200);
  h.tickOnce();
  assert.equal(wipeDraws(gl).at(-1).uniforms.uProgress, 0.5);
  await flushMicrotasks();
  assert.equal(settled, false);

  h.setClock(2000400);
  h.tickOnce();
  assert.equal(display.compositorStats().wipeActive, false);
  await shown;
  assert.equal(settled, true, 'show() resolved when the GPU wipe finished');
  assert.equal(display.webGlCanvas.style.display, '', 'GL canvas visible on settled page');
  const sprites = display.stage.querySelectorAll('[data-siglus-webgl-sprite]');
  assert.equal(sprites.length, 1);
  assert.equal(sprites[0].dataset.siglusWebglSprite, 'after');
  assert.equal(sprites[0].style.display, 'none', 'incoming sprite GL-owned after the wipe');
});

test('SiglusDisplay.show with fan spec runs the mask wipe; finishWipe() settles early', async (t) => {
  const h = makeFullHarness(t, 3000000);
  const {display, gl} = h;
  await display.show([makeSprite('before', makeGraphic())], 0, () => {});
  const shown = display.show([makeSprite('after', makeGraphic())], 60000, () => {}, {
    softness: 0,
    quadrant: 1,
    reverse: true,
  });
  await flushMicrotasks();
  assert.equal(display.compositorStats().wipeActive, true);
  assert.equal(wipeDraws(gl)[0].uniforms.uMode, 1, 'fan wipe uses the mask composite');
  assert.equal(display.finishWipe(), true, 'finishWipe reports the GPU wipe finished');
  await shown;
  assert.equal(display.compositorStats().wipeActive, false);
  assert.equal(display.wipe, undefined);
});

test('SiglusDisplay.show with custom mask spec runs the mask wipe', async (t) => {
  const h = makeFullHarness(t, 4000000);
  const {display, gl} = h;
  await display.show([makeSprite('before', makeGraphic())], 0, () => {});
  const values = new Uint8Array(800 * 600).fill(128);
  const shown = display.show([makeSprite('after', makeGraphic())], 400, () => {}, {
    softness: 0.25,
    width: 800,
    height: 600,
    values,
  });
  await flushMicrotasks();
  assert.equal(display.compositorStats().wipeActive, true);
  assert.equal(wipeDraws(gl)[0].uniforms.uMode, 1, 'custom mask composite');
  h.setClock(4000400);
  h.tickOnce();
  assert.equal(display.compositorStats().wipeActive, false);
  await shown;
});

test('SiglusDisplay.setBackground(duration>0) crossfades on GPU', async (t) => {
  const h = makeFullHarness(t, 5000000);
  const {display, gl} = h;
  const bgGraphic = makeGraphic(800, 600);
  display.graphic = async () => bgGraphic;
  await display.show([makeSprite('actor', makeGraphic())], 0, () => {});
  const changed = display.setBackground('bg1', 400);
  await flushMicrotasks();
  assert.equal(display.compositorStats().wipeActive, true, 'background wipe session active');
  assert.equal(wipeDraws(gl)[0].uniforms.uMode, 0, 'background crossfade composite');
  h.setClock(5000200);
  h.tickOnce();
  assert.equal(wipeDraws(gl).at(-1).uniforms.uProgress, 0.5);
  h.setClock(5000400);
  h.tickOnce();
  assert.equal(display.compositorStats().wipeActive, false);
  await changed;
  assert.equal(display.root.dataset.background, 'bg1');
});

test('legacy display.wipe stub keeps the full display on the DOM path', async (t) => {
  const h = makeFullHarness(t, 6000000);
  const {display} = h;
  await display.show([makeSprite('hero', makeGraphic())], 0, () => {});
  assert.equal(display.webGlCanvas.style.display, '');
  display.wipe = {playState: 'running'};
  assert.equal(
    siglusStartWebGlWipe(display, {
      objects: [makeSprite('hero', makeGraphic())],
      duration: 400,
      source: {kind: 'crossfade'},
    }),
    undefined,
    'stub blocks GPU wipe start',
  );
  assert.equal(display.presentWebGlScene([makeSprite('hero', makeGraphic())]), true);
  assert.equal(display.webGlCanvas.style.display, 'none', 'GL canvas hidden during DOM wipe');
  const sprites = display.stage.querySelectorAll('[data-siglus-webgl-sprite]');
  assert.equal(sprites[0].style.display, '', 'DOM sprite visible during DOM wipe');
  display.wipe = undefined;
  assert.equal(display.presentWebGlScene([makeSprite('hero', makeGraphic())]), true);
  assert.equal(display.webGlCanvas.style.display, '', 'GL canvas returns when stub clears');
});

test('DOM mode: show(duration>0) never creates a wipe presenter', async (t) => {
  const h = makeFullHarness(t, 7000000, {glAvailable: false});
  const {display} = h;
  assert.equal(display.resolvedCompositorMode, 'dom');
  await display.show([makeSprite('hero', makeGraphic())], 400, () => {});
  assert.equal(display.webGlWipePresenter, undefined);
  assert.equal(display.compositorStats().wipeCount, 0);
  assert.equal(display.compositorStats().wipeActive, false);
});

test('full display: completed GPU wipe then dispose leaves zero GL leaks', async (t) => {
  const h = makeFullHarness(t, 8000000);
  const {display, gl} = h;
  await display.show([makeSprite('before', makeGraphic())], 0, () => {});
  const shown = display.show([makeSprite('after', makeGraphic())], 400, () => {}, {
    softness: 0,
    quadrant: 0,
    reverse: false,
  });
  await flushMicrotasks();
  assert.equal(display.compositorStats().wipeActive, true);
  h.setClock(8000400);
  h.tickOnce();
  assert.equal(display.compositorStats().wipeActive, false);
  await shown;
  display.dispose();
  assertZeroGlLeak(gl);
});
