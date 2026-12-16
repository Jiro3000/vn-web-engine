import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  SiglusTextureCache,
  siglusToneCurveTextureKey,
} from '../dist/engines/siglus/webgl/texture-cache.js';
import {SiglusWebGl2Compositor} from '../dist/engines/siglus/webgl/composer.js';
import {
  SiglusWebGl2WipePresenter,
  siglusMaskWipeSource,
  siglusWipeSourceForNativeType,
} from '../dist/engines/siglus/webgl/wipes.js';
import {
  siglusDisposeWebGlCompositor,
  siglusEnsureWipePresenter,
  siglusFinishWebGlWipe,
  siglusInitWebGlCompositor,
  siglusPresentWebGlScene,
  siglusStartWebGlWipe,
  siglusWebGlWipeActive,
} from '../dist/engines/siglus/display.js';

/**
 * Phase 10 VRAM/resource-lifecycle stress:
 * - tight-budget LRU texture-cache churn with pinned in-flight frame
 *   references, tonecurve LUT memo invalidation and lazy context-loss
 *   recovery;
 * - multi-hundred-scene WebGL2 compositor rendering with nested
 *   dst_clip FBO groups, stage resizes, mask/tone/weather uploads and
 *   repeated lost->restored cycles;
 * - wipe-presenter stress: pooled FBO pairs, bounded custom/procedural
 *   mask cache, transactional allocation failure cleanup and context
 *   loss mid-capture;
 * - display integration recovery across repeated context losses during
 *   animation/quakes and mid-wipe, plus listener/resource teardown.
 *
 * All GL work runs against a strict deterministic mock (no browser),
 * timestamps come from a frozen injected clock, and the native PE pins
 * cite the anemoi addresses the resource contracts mirror:
 * tonecurve count guard 0x6b319e (`cmp [esi+4],0x100` / jle 0x6b31a5),
 * G00 atlas leaf 0x6f1420, blend setter 0x70e010 (record +0x98 at
 * 0x70e016), device defaults 0x709fc0, stage page swap 0x616060,
 * wipe startTime seed 0x630f54, duration test 0x630f6c, speed dispatch
 * 0x630f8d, finish gate 0x630ff1, compose fold 0x637ef0, ranged gate
 * 0x61fe60/call 0x61fead and capture writer 0x66ce20.
 */
const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const optional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);

test(
  'PE pins: lifecycle VAs (tonecurve guard 0x6b319e, page swap 0x616060, wipe clock 0x630f54)',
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
    assert.equal(at(0x6b319e, 9), '81 7e 04 00 01 00 00 7e 2f');
    assert.equal(at(0x70e016, 6), '8b 80 98 00 00 00');
    assert.equal(at(0x616060, 6), '55 8b ec 83 e4 f8');
    assert.equal(at(0x630f54, 12), '8b 41 2c 89 41 28 c7 41 64 02 00 00');
    assert.equal(at(0x630f6c, 4), '83 79 30 00');
    assert.equal(at(0x630f8d, 5), '8b 41 04 85 c0');
    assert.equal(at(0x630ff1, 8), '2b 71 30 89 51 68 78 05');
    assert.equal(at(0x61fead, 5), 'e8 3e 80 01 00');
  },
);

// --- Strict deterministic mock WebGL2 ---------------------------------------

const GL = {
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
  CULL_FACE: 0x0b44,
  DEPTH_TEST: 0x0b71,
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

class MockEventTarget {
  constructor() {
    this.listeners = new Map();
    this.prevented = 0;
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
  }
  removeEventListener(type, listener) {
    this.listeners.get(type)?.delete(listener);
  }
  dispatch(type) {
    const event = {
      type,
      preventDefault: () => {
        this.prevented++;
      },
    };
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }
  listenerCount(type) {
    return this.listeners.get(type)?.size ?? 0;
  }
}

class StressGl {
  constructor({contextTarget = null} = {}) {
    Object.assign(this, GL);
    this.contextTarget = contextTarget;
    this.contextLostFlag = false;
    this.nextId = 1;
    this.live = this.freshBooks();
    this.created = this.freshArrays();
    this.deleted = this.freshArrays();
    this.doubleDeletes = [];
    this.boundTextures = new Map();
    this.boundBuffers = new Map();
    this.activeUnit = 0;
    this.framebuffer = null;
    this.currentProgram = null;
    this.currentVao = null;
    this.texImageCalls = 0;
    this.texUploadCalls = 0;
    this.drawCalls = 0;
    this.incompleteFbo = false;
    this.failCreateTextureIn = null;
    this.failCreateBufferIn = null;
    this.throwOnTexImageIn = null;
    this.failNextLink = false;
    this.drawFailAt = null;
  }
  freshBooks() {
    return {
      shader: new Set(),
      program: new Set(),
      vao: new Set(),
      buffer: new Set(),
      texture: new Set(),
      framebuffer: new Set(),
    };
  }
  freshArrays() {
    return {shader: [], program: [], vao: [], buffer: [], texture: [], framebuffer: []};
  }
  resetBooks() {
    this.live = this.freshBooks();
    this.created = this.freshArrays();
    this.deleted = this.freshArrays();
    this.doubleDeletes = [];
    this.boundTextures = new Map();
    this.boundBuffers = new Map();
    this.framebuffer = null;
    this.currentProgram = null;
    this.currentVao = null;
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
    if (!this.live[kind].has(object)) this.doubleDeletes.push({kind, object});
    this.live[kind].delete(object);
    if (kind === 'texture') {
      for (const [unit, bound] of this.boundTextures) {
        if (bound === object) this.boundTextures.delete(unit);
      }
    } else if (kind === 'framebuffer' && this.framebuffer === object) {
      this.framebuffer = null;
    } else if (kind === 'program' && this.currentProgram === object) {
      this.currentProgram = null;
    } else if (kind === 'vao' && this.currentVao === object) {
      this.currentVao = null;
    }
  }
  assertLive(kind, object, what) {
    if (object && !this.live[kind].has(object)) {
      throw new Error(`mock GL: ${what} uses deleted ${kind}`);
    }
  }
  createTexture() {
    if (this.failCreateTextureIn !== null) {
      const n = this.failCreateTextureIn;
      this.failCreateTextureIn = null;
      if (n === 0) return null;
      this.failCreateTextureIn = n - 1;
    }
    return this.track('texture');
  }
  deleteTexture(texture) {
    this.deleteKind('texture', texture);
  }
  bindTexture(_target, texture) {
    this.assertLive('texture', texture, 'bindTexture');
    this.boundTextures.set(this.activeUnit, texture);
  }
  activeTexture(unit) {
    this.activeUnit = unit - this.TEXTURE0;
  }
  texImage2D(...args) {
    const pixels = args.slice(-1)[0];
    const record = {width: args[3], height: args[4], pixels};
    if (typeof record.width !== 'number' || typeof record.height !== 'number') return;
    this.texImageCalls++;
    this.texUploadCalls++;
    const bound = this.boundTextures.get(this.activeUnit);
    this.assertLive('texture', bound, 'texImage2D');
    if (this.throwOnTexImageIn !== null) {
      const n = this.throwOnTexImageIn;
      this.throwOnTexImageIn = null;
      if (n === 0) throw new Error('mock texImage failure');
      this.throwOnTexImageIn = n - 1;
    }
  }
  texSubImage2D() {
    this.texUploadCalls++;
    this.assertLive('texture', this.boundTextures.get(this.activeUnit), 'texSubImage2D');
  }
  texStorage2D(_target, _levels, _format, width, height) {
    if (typeof width !== 'number' || typeof height !== 'number') return;
    this.texImageCalls++;
    this.texUploadCalls++;
    this.assertLive('texture', this.boundTextures.get(this.activeUnit), 'texStorage2D');
  }
  texParameteri() {}
  pixelStorei() {}
  createFramebuffer() {
    return this.track('framebuffer');
  }
  deleteFramebuffer(framebuffer) {
    this.deleteKind('framebuffer', framebuffer);
  }
  bindFramebuffer(_target, framebuffer) {
    this.assertLive('framebuffer', framebuffer, 'bindFramebuffer');
    this.framebuffer = framebuffer;
  }
  framebufferTexture2D(_target, _attachment, _textureTarget, texture) {
    this.assertLive('texture', texture, 'framebufferTexture2D');
  }
  checkFramebufferStatus() {
    return this.incompleteFbo ? 0x8cd6 : this.FRAMEBUFFER_COMPLETE;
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
  linkProgram(program) {
    if (this.failNextLink) {
      program.linkFailed = true;
      this.failNextLink = false;
    }
  }
  getProgramParameter(program) {
    return !program?.linkFailed;
  }
  getProgramInfoLog() {
    return '';
  }
  deleteProgram(program) {
    this.deleteKind('program', program);
  }
  useProgram(program) {
    this.assertLive('program', program, 'useProgram');
    this.currentProgram = program;
  }
  getUniformLocation(program, name) {
    this.assertLive('program', program, 'getUniformLocation');
    return {name, programId: program?.id};
  }
  uniform1i() {}
  uniform1f() {}
  uniform2f() {}
  uniform3f() {}
  uniform4f() {}
  uniformMatrix4fv() {}
  createVertexArray() {
    return this.track('vao');
  }
  bindVertexArray(vao) {
    this.assertLive('vao', vao, 'bindVertexArray');
    this.currentVao = vao;
  }
  deleteVertexArray(vao) {
    this.deleteKind('vao', vao);
  }
  createBuffer() {
    if (this.failCreateBufferIn !== null) {
      const n = this.failCreateBufferIn;
      this.failCreateBufferIn = null;
      if (n === 0) return null;
      this.failCreateBufferIn = n - 1;
    }
    return this.track('buffer');
  }
  bindBuffer(target, buffer) {
    this.assertLive('buffer', buffer, 'bindBuffer');
    this.boundBuffers.set(target, buffer);
  }
  bufferData() {}
  bufferSubData() {
    this.assertLive('buffer', this.boundBuffers.get(this.ARRAY_BUFFER), 'bufferSubData');
  }
  deleteBuffer(buffer) {
    this.deleteKind('buffer', buffer);
  }
  enableVertexAttribArray() {}
  vertexAttribPointer() {}
  viewport() {}
  scissor() {}
  enable() {}
  disable() {}
  blendFuncSeparate() {}
  blendEquationSeparate() {}
  clearColor() {}
  clear() {}
  drawElements() {
    this.drawCalls++;
    this.assertLive('program', this.currentProgram, 'drawElements');
    this.assertLive('vao', this.currentVao, 'drawElements');
    this.assertLive('buffer', this.boundBuffers.get(this.ELEMENT_ARRAY_BUFFER), 'drawElements');
    for (const texture of this.boundTextures.values()) {
      if (texture) this.assertLive('texture', texture, 'drawElements');
    }
    if (this.drawFailAt !== null && this.drawCalls === this.drawFailAt) {
      this.drawFailAt = null;
      throw new Error('mock draw failure');
    }
  }
  readPixels(_x, _y, width, height, _format, _type, pixels) {
    pixels.fill(0);
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const at = (row * width + col) * 4;
        pixels[at] = col & 0xff;
        pixels[at + 1] = row & 0xff;
        pixels[at + 3] = 255;
      }
    }
  }
  getParameter(name) {
    if (name === this.MAX_TEXTURE_SIZE) return 16384;
    return null;
  }
  isContextLost() {
    return this.contextLostFlag;
  }
}

function assertZeroLeak(gl) {
  assert.deepEqual(gl.doubleDeletes, [], 'no GL object deleted twice');
  for (const kind of Object.keys(gl.live)) {
    assert.equal(gl.live[kind].size, 0, `no live ${kind} leaks`);
    assert.equal(
      gl.deleted[kind].length,
      gl.created[kind].length,
      `${kind} delete count matches create count`,
    );
    assert.deepEqual(
      new Set(gl.deleted[kind]),
      new Set(gl.created[kind]),
      `every created ${kind} deleted exactly once`,
    );
  }
}

const dataCache = new Map();
function rgba(width, height, fill = 128) {
  const key = `${width}x${height}:${fill}`;
  let data = dataCache.get(key);
  if (!data) {
    data = new Uint8Array(width * height * 4);
    for (let i = 0; i < data.length; i++) data[i] = (fill + i) & 0xff;
    dataCache.set(key, data);
  }
  return data;
}

function toneCurve(inverted = false) {
  const fn = inverted ? (i) => 255 - i : (i) => i;
  return {
    channels: [
      Uint8Array.from({length: 256}, (_, i) => fn(i)),
      Uint8Array.from({length: 256}, (_, i) => fn(i)),
      Uint8Array.from({length: 256}, (_, i) => fn(i)),
    ],
    monochrome: 0,
  };
}

function quad(name, overrides = {}) {
  return {
    name,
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
    clip: {enabled: false, left: 0, top: 0, right: 0, bottom: 0},
    sourceClip: {enabled: false, left: 0, top: 0, right: 0, bottom: 0},
    quake: {dx: 0, dy: 0, zoomPermille: 1000, active: false},
    events: {},
    children: [],
    corners: [
      [0, 0],
      [64, 0],
      [64, 64],
      [0, 64],
    ],
    ...overrides,
  };
}

// --- Texture cache: multi-hundred-operation LRU + pin stress ---------------

test('VRAM stress: 400-scene tight-budget LRU churn keeps exact budget and zero leaks', () => {
  const gl = new StressGl();
  const cache = new SiglusTextureCache(gl, {maxBytes: 2048, maxEntries: 12});
  const curves = [toneCurve(false), toneCurve(true)];
  const known = new Map();
  let state = 0x12345678;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state;
  };
  const sizes = [
    [2, 2],
    [4, 2],
    [4, 4],
    [8, 4],
    [8, 8],
  ];
  const assertConsistent = () => {
    const keys = cache.keys();
    assert.equal(new Set(keys).size, keys.length, 'cache keys are unique');
    const current = new Set(keys);
    for (const key of [...known.keys()]) {
      if (!current.has(key)) known.delete(key);
    }
    let sum = 0;
    for (const key of keys) {
      const handle = known.get(key);
      assert.ok(handle, `known handle for ${key}`);
      if (handle.kind === 'toneCurve') {
        assert.equal(key, siglusToneCurveTextureKey(Number(key.split(':')[1])));
      }
      assert.ok(gl.live.texture.has(handle.texture), `cached texture ${key} is live`);
      assert.equal(cache.get(key).texture, handle.texture, `stable identity for ${key}`);
      sum += handle.bytes;
    }
    assert.equal(cache.stats.bytes, sum, 'byte accounting matches cached handles');
    assert.ok(cache.stats.entries <= cache.stats.maxEntries, 'entry budget enforced');
    assert.ok(cache.stats.bytes <= cache.stats.maxBytes, 'byte budget enforced');
  };
  for (let scene = 0; scene < 400; scene++) {
    // Scene switching: a sliding window of keys larger than the entry
    // budget churns evictions, while dynamic frames update in place.
    for (let slot = 0; slot < 4; slot++) {
      const name = `s${(scene + slot * 7) % 24}`;
      if ((scene + slot) % 5 === 0) {
        const key = `dyn:${(scene + slot) % 9}`;
        const [w, h] = sizes[(scene + slot) % sizes.length];
        const handle = cache.updateDynamic(key, {width: w, height: h, data: rgba(w, h, slot)});
        known.set(key, handle);
      } else {
        const key = `graphic:${name}`;
        const [w, h] = sizes[(scene + slot) % sizes.length];
        const kind = slot === 0 ? 'mask' : 'graphic';
        const handle = cache.upload(`${kind}:${name}`, kind, {
          width: w,
          height: h,
          data: rgba(w, h, scene + slot),
        });
        known.set(handle.key, handle);
      }
    }
    if (scene % 7 === 0) {
      const slot = scene % 4;
      known.set(siglusToneCurveTextureKey(slot), cache.uploadToneCurve(slot, curves[slot % 2]));
    }
    // Mid-frame pin: protect two live handles while two more uploads
    // pressure the budget, then release and verify exact drain.
    const pinned = cache.keys().slice(0, 2);
    for (const key of pinned) {
      assert.equal(cache.pin(key), true, `pin ${key}`);
      known.set(key, cache.get(key));
    }
    for (let add = 0; add < 2; add++) {
      const key = `pinned-extra:${scene}:${add}`;
      const handle = cache.upload(key, 'graphic', {
        width: 4,
        height: 4,
        data: rgba(4, 4, scene + add),
      });
      known.set(key, handle);
    }
    for (const key of pinned) cache.unpin(key);
    for (const key of [...known.keys()]) {
      if (!cache.has(key)) known.delete(key);
    }
    if (scene % 3 === 0) {
      const keys = cache.keys();
      if (keys.length > 0) {
        const removed = keys[next() % keys.length];
        cache.remove(removed);
        known.delete(removed);
      }
    }
    if (scene % 11 === 0) {
      const keys = cache.keys();
      if (keys.length > 0) {
        const hit = keys[next() % keys.length];
        known.set(hit, cache.get(hit));
      }
    }
    assertConsistent();
  }
  assert.ok(cache.stats.evictions > 50, 'stress exercised real LRU evictions');
  assert.ok(cache.stats.creates > 100, 'stress exercised fresh allocations');
  cache.dispose();
  assertZeroLeak(gl);
});

// --- Texture cache: tone LUT memo, lazy context loss, failure cleanup ------

test('tonecurve LUT memo invalidates on generic update/eviction/context loss and never returns stale handles', () => {
  const target = new MockEventTarget();
  const gl = new StressGl({contextTarget: target});
  const cache = new SiglusTextureCache(gl, {maxBytes: 1024, maxEntries: 2, contextTarget: target});
  const identity = toneCurve(false);
  const inverted = toneCurve(true);
  const h5 = cache.uploadToneCurve(5, identity);
  assert.equal(gl.texUploadCalls, 1);
  assert.equal(cache.uploadToneCurve(5, identity).texture, h5.texture);
  assert.equal(gl.texUploadCalls, 1, 'byte-identical memo skips redundant upload');

  // Generic same-size toneCurve upload updates in place and must drop the
  // LUT memo so the next uploadToneCurve refreshes the GPU bytes.
  cache.upload(siglusToneCurveTextureKey(5), 'toneCurve', {
    width: 256,
    height: 1,
    data: rgba(256, 1, 0),
  });
  assert.equal(gl.texUploadCalls, 2);
  const h5b = cache.uploadToneCurve(5, identity);
  assert.equal(gl.texUploadCalls, 3, 'memo was invalidated by generic in-place update');
  assert.equal(h5b.texture, h5.texture);

  // Eviction clears the entry (and memo); re-uploading the same curve
  // allocates a fresh texture instead of resurrecting the deleted one.
  const h6 = cache.uploadToneCurve(6, inverted);
  assert.notEqual(h6.texture, h5.texture);
  assert.equal(cache.has(siglusToneCurveTextureKey(5)), false);
  assert.equal(gl.live.texture.has(h5.texture), false, 'evicted LUT texture deleted');
  const h5c = cache.uploadToneCurve(5, identity);
  assert.notEqual(h5c.texture, h5.texture);
  assert.ok(gl.live.texture.has(h5c.texture));

  // Lazy (event-less) context loss invalidates entries on lookups and
  // uploadToneCurve throws instead of returning the memoized stale handle.
  gl.contextLostFlag = true;
  const beforeDeletes = gl.deleted.texture.length;
  assert.equal(cache.get(siglusToneCurveTextureKey(5)), undefined);
  assert.equal(cache.has(siglusToneCurveTextureKey(5)), false);
  assert.deepEqual(cache.keys(), []);
  assert.equal(cache.stats.entries, 0);
  assert.equal(cache.stats.bytes, 0);
  assert.equal(gl.deleted.texture.length, beforeDeletes, 'lost context drops without GL deletes');
  assert.throws(() => cache.uploadToneCurve(5, identity), /context is lost/);
  assert.throws(
    () => cache.upload('k', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 1)}),
    /context is lost/,
  );

  gl.resetBooks();
  gl.contextLostFlag = false;
  target.dispatch('webglcontextrestored');
  const restored = cache.uploadToneCurve(5, identity);
  assert.ok(gl.live.texture.has(restored.texture));
  assert.equal(gl.created.texture.length, 1, 'post-restore LUT recreated fresh');
  cache.dispose();
  assertZeroLeak(gl);
});

test('lazy context loss invalidates cache lookups and the tonecurve memo fast path immediately', () => {
  // has() must read as empty on a lazily detected loss.
  const glHas = new StressGl();
  const cacheHas = new SiglusTextureCache(glHas);
  cacheHas.upload('a', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 0)});
  glHas.contextLostFlag = true;
  assert.equal(cacheHas.has('a'), false);
  assert.equal(cacheHas.stats.entries, 0);
  cacheHas.dispose();

  // get() likewise drops records instead of returning stale handles.
  const glGet = new StressGl();
  const cacheGet = new SiglusTextureCache(glGet);
  cacheGet.upload('a', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 0)});
  glGet.contextLostFlag = true;
  assert.equal(cacheGet.get('a'), undefined);
  assert.equal(cacheGet.stats.entries, 0);
  cacheGet.dispose();

  // uploadToneCurve's byte-identical memo fast path must still check
  // liveness, invalidate records and throw while the context is lost.
  const target = new MockEventTarget();
  const gl = new StressGl({contextTarget: target});
  const cache = new SiglusTextureCache(gl, {contextTarget: target});
  cache.upload('a', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 0)});
  const oldLut = cache.uploadToneCurve(1, toneCurve(false));
  gl.contextLostFlag = true;
  assert.throws(() => cache.uploadToneCurve(1, toneCurve(false)), /context is lost/);
  assert.equal(cache.stats.entries, 0, 'lazy loss invalidated every record');
  assert.equal(gl.deleted.texture.length, 0, 'lost context makes no GL deletes');
  gl.resetBooks();
  gl.contextLostFlag = false;
  target.dispatch('webglcontextrestored');
  const freshLut = cache.uploadToneCurve(1, toneCurve(false));
  assert.notEqual(freshLut.texture, oldLut.texture);
  assert.equal(gl.created.texture.length, 1);
  assert.ok(gl.live.texture.has(freshLut.texture));
  cache.dispose();
  assertZeroLeak(gl);
});

test('cache unpin drains a temporarily over-budget pinned working set to the exact budget', () => {
  const gl = new StressGl();
  const cache = new SiglusTextureCache(gl, {maxBytes: 32, maxEntries: 2});
  cache.upload('a', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 0)});
  cache.upload('b', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 1)});
  cache.pin('a');
  cache.pin('b');
  cache.upload('c', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 2)});
  cache.upload('d', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 3)});
  assert.ok(cache.stats.bytes > cache.stats.maxBytes, 'pins temporarily exceed budget');
  assert.equal(cache.unpin('a'), true);
  assert.ok(cache.stats.bytes > cache.stats.maxBytes, 'still pinned by b');
  assert.equal(cache.unpin('b'), true);
  assert.ok(cache.stats.bytes <= cache.stats.maxBytes, 'last unpin drains to budget');
  assert.ok(cache.stats.entries <= cache.stats.maxEntries);
  assert.equal(cache.stats.evictions, 2);
  cache.dispose();
  assertZeroLeak(gl);
});

test('texture allocation failure cleans up the new texture and preserves the existing entry', () => {
  const gl = new StressGl();
  const cache = new SiglusTextureCache(gl, {maxBytes: 256});
  const old = cache.upload('a', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 0)});
  gl.throwOnTexImageIn = 0;
  assert.throws(
    () => cache.upload('a', 'graphic', {width: 4, height: 4, data: rgba(4, 4, 1)}),
    /texImage/,
  );
  assert.equal(cache.get('a'), old, 'failed replacement keeps the old entry');
  assert.ok(gl.live.texture.has(old.texture));
  assert.equal(gl.live.texture.size, 1, 'failed allocation texture deleted');
  assert.equal(gl.deleted.texture.length, 1);
  assert.equal(cache.stats.creates, 1);
  assert.equal(cache.stats.entries, 1);
  assert.equal(cache.stats.bytes, 16);

  gl.throwOnTexImageIn = 0;
  assert.throws(
    () => cache.upload('b', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 2)}),
    /texImage/,
  );
  assert.equal(cache.has('b'), false);
  assert.equal(gl.live.texture.size, 1);
  assert.equal(cache.stats.entries, 1);
  cache.dispose();
  assertZeroLeak(gl);
});

// --- Compositor: multi-hundred-scene stress with resize/context cycles -----

test('VRAM stress: 320 rendered scenes with tight texture cache, nested FBO groups and resizes leak nothing', () => {
  const target = new MockEventTarget();
  const gl = new StressGl({contextTarget: target});
  const cache = new SiglusTextureCache(gl, {
    maxBytes: 3584,
    maxEntries: 14,
    contextTarget: target,
  });
  const comp = new SiglusWebGl2Compositor(gl, {
    textureCache: cache,
    contextTarget: target,
    fboPoolSize: 3,
    maxQuadsPerBatch: 96,
  });
  const curves = [toneCurve(false), toneCurve(true)];
  const sizes = [
    [640, 360],
    [800, 450],
    [1024, 576],
  ];
  let resizes = 0;
  let lastSize = '';
  let scenes = 0;
  for (let scene = 0; scene < 320; scene++) {
    const [width, height] = sizes[Math.floor(scene / 23) % sizes.length];
    const sizeKey = `${width}x${height}`;
    if (lastSize && lastSize !== sizeKey) resizes++;
    lastSize = sizeKey;
    const clip = {enabled: true, left: 4, top: 4, right: width - 4, bottom: height - 4};
    const nameFor = (slot) => `g${(scene * 3 + slot) % 30}`;
    const quads = [];
    const treeLeaf = quad(nameFor(0), {
      corners: [
        [8, 8],
        [96, 8],
        [96, 80],
        [8, 80],
      ],
    });
    const treeChild = quad(nameFor(1), {
      clip: {enabled: true, left: 8, top: 8, right: width - 8, bottom: height - 8},
      children: [treeLeaf],
    });
    const treeRoot = quad(nameFor(2), {clip, children: [treeChild]});
    quads.push(treeRoot);
    for (let slot = 3; slot < 9; slot++) {
      const item = quad(nameFor(slot), {
        corners: [
          [slot * 12, scene % 40],
          [slot * 12 + 48, scene % 40],
          [slot * 12 + 48, (scene % 40) + 48],
          [slot * 12, (scene % 40) + 48],
        ],
      });
      if (slot % 4 === 1) item.mask = {slot: slot % 3, name: 'mask'};
      if (slot % 5 === 2) item.tonecurveNo = slot % 2;
      quads.push(item);
    }
    if (scene % 6 === 0) {
      quads.push(
        quad(nameFor(9), {
          weather: {
            mode: scene % 12 === 0 ? 1 : 0,
            particles: [
              {cut: 0, x: 16, y: 24, scaleX: 1, scaleY: 1, opacity: 0.75},
              {cut: 1, x: width - 8, y: height - 8, scaleX: 1, scaleY: 1, opacity: 0.5},
            ],
          },
        }),
      );
    }
    const uploadGraphic = (name, fill) => {
      const idx = Number(name.replace(/\D/g, '')) || 0;
      const width = [4, 8, 16, 8][idx % 4];
      const height = [4, 8, 8, 16][idx % 4];
      return cache.upload(`graphic:${name}`, 'graphic', {
        width,
        height,
        data: rgba(width, height, fill),
      });
    };
    const resolver = {
      textureForQuad: (item) => uploadGraphic(item.name, scene % 17),
      maskForQuad: (item) => {
        const handle = cache.upload(`mask:${item.name % 3}`, 'mask', {
          width: 8,
          height: 8,
          data: rgba(8, 8, item.name.length),
        });
        return {...handle, uvScale: [1, 1], uvOffset: [0, 0]};
      },
      toneForQuad: (item) => ({
        ...cache.uploadToneCurve(item.tonecurveNo, curves[item.tonecurveNo]),
        monochrome: 0,
      }),
      weatherTextureForCut: (_item, cut) => {
        const handle = cache.upload(`weather:${cut}`, 'graphic', {
          width: 4,
          height: 4,
          data: rgba(4, 4, cut),
        });
        return {...handle, x: 0, y: 0, centerX: 0, centerY: 0, width: 4, height: 4};
      },
    };
    comp.renderScene(
      {
        now: scene * 16,
        width,
        height,
        quads,
        stageEffects: [],
        quake: {dx: 0, dy: 0, zoomPermille: 1000, active: false},
      },
      resolver,
    );
    scenes++;
    assert.ok(cache.stats.bytes <= cache.stats.maxBytes, `budget after scene ${scene}`);
    assert.ok(cache.stats.entries <= cache.stats.maxEntries, `entries after scene ${scene}`);
    assert.equal(comp.stats.fboInUse, 0, 'all dst_clip FBOs released');
    assert.ok(comp.stats.fboPooled <= 3, 'FBO pool bounded');
    for (const key of cache.keys()) {
      const handle = cache.get(key);
      assert.ok(handle && gl.live.texture.has(handle.texture), `live cached texture ${key}`);
    }
    // Periodic context loss/restore between frames while records and
    // pooled FBOs are live, exercising repeatable recovery cycles.
    if (scene > 0 && scene % 53 === 0) {
      gl.contextLostFlag = true;
      target.dispatch('webglcontextlost');
      assert.equal(comp.contextLost, true);
      assert.equal(comp.stats.fboPooled, 0);
      assert.equal(comp.stats.fboInUse, 0);
      assert.equal(cache.stats.entries, 0);
      assert.equal(cache.stats.bytes, 0);
      gl.resetBooks();
      gl.contextLostFlag = false;
      target.dispatch('webglcontextrestored');
      assert.equal(comp.contextLost, false);
    }
  }
  assert.equal(scenes, 320);
  assert.ok(resizes >= 10, `stage resizes exercised (${resizes})`);
  assert.ok(cache.stats.evictions > 0);
  assert.ok(comp.stats.fboCreated > 0);
  comp.dispose();
  cache.dispose();
  assertZeroLeak(gl);
  assert.equal(target.listenerCount('webglcontextlost'), 0);
  assert.equal(target.listenerCount('webglcontextrestored'), 0);
});

// --- Compositor: resize invalidation, group failure, lazy setup failure ----

test('compositor stage resize purges pooled FBOs and a group composite failure releases its entry', () => {
  const gl = new StressGl();
  const comp = new SiglusWebGl2Compositor(gl, {fboPoolSize: 1});
  comp.beginFrame(100, 50);
  comp.beginDstClipGroup({left: 0, top: 0, right: 50, bottom: 40});
  comp.drawRect(0, 0, 10, 10, [1, 2, 3, 255]);
  comp.endDstClipGroup();
  comp.endFrame();
  assert.equal(comp.stats.fboPooled, 1);
  const oldFbo = gl.created.framebuffer[0];
  comp.beginFrame(200, 100);
  assert.equal(comp.stats.fboPooled, 0, 'stage resize purges old-size FBOs immediately');
  assert.equal(comp.stats.fboInUse, 0);
  assert.ok(gl.deleted.framebuffer.includes(oldFbo));
  assert.equal(gl.live.framebuffer.size, 0);
  comp.endFrame();

  comp.beginFrame(200, 100);
  comp.beginDstClipGroup({left: 0, top: 0, right: 100, bottom: 80});
  comp.drawRect(0, 0, 10, 10, [1, 2, 3, 255]);
  gl.drawFailAt = gl.drawCalls + 2;
  assert.throws(() => comp.endDstClipGroup(), /mock draw failure/);
  assert.equal(comp.stats.fboInUse, 0, 'group FBO released on composite failure');
  comp.endFrame();
  // The entry is still pooled and reusable.
  comp.beginFrame(200, 100);
  comp.beginDstClipGroup({left: 0, top: 0, right: 100, bottom: 80});
  comp.drawRect(0, 0, 10, 10, [1, 2, 3, 255]);
  comp.endDstClipGroup();
  comp.endFrame();
  assert.equal(comp.stats.fboInUse, 0);
  assert.equal(comp.stats.fboPooled, 1);
  comp.dispose();
  assertZeroLeak(gl);
});

test('compositor lazy post-restore setup failure cleans up every partial GL object', () => {
  const target = new MockEventTarget();
  const gl = new StressGl({contextTarget: target});
  const comp = new SiglusWebGl2Compositor(gl, {contextTarget: target});
  gl.contextLostFlag = true;
  target.dispatch('webglcontextlost');
  gl.resetBooks();
  gl.contextLostFlag = false;
  target.dispatch('webglcontextrestored');
  gl.failNextLink = true;
  assert.throws(() => comp.beginFrame(100, 50), /link failed/);
  assert.equal(gl.live.program.size, 0);
  assert.equal(gl.live.shader.size, 0);
  assert.equal(gl.live.vao.size, 0);
  assert.equal(gl.live.buffer.size, 0);
  assert.equal(gl.live.texture.size, 0);
  assert.deepEqual(gl.doubleDeletes, []);
  // Retry succeeds from the clean slate.
  comp.beginFrame(100, 50);
  comp.drawRect(0, 0, 10, 10, [1, 2, 3, 255]);
  comp.endFrame();
  comp.dispose();
  assertZeroLeak(gl);
});

// --- Wipe presenter: mask cache bounds, failure cleanup, context cycles -----

test('wipe presenter bounds custom mask cache and cleans partial pair/mask/setup failures', () => {
  const gl = new StressGl();
  const presenter = new SiglusWebGl2WipePresenter(gl, {maskCacheSize: 2});
  for (let index = 0; index < 10; index++) {
    const values = new Uint8Array([index, index + 1, index + 2, index + 3]);
    const prepared = presenter.prepareWipeMask(
      siglusMaskWipeSource({softness: 0.5, width: 2, height: 2, values}),
      4,
      4,
    );
    assert.ok(prepared);
  }
  assert.equal(presenter.stats.maskUploads, 10);
  assert.equal(gl.live.texture.size, 3, 'fallback + bounded custom mask cache only');
  assert.equal(gl.deleted.texture.length, 8, 'oldest custom masks evicted and deleted');
  // Softness change on the same values replaces the cached entry cleanly.
  const values = new Uint8Array([9, 8, 7, 6]);
  const first = presenter.prepareWipeMask(
    siglusMaskWipeSource({softness: 0.25, width: 2, height: 2, values}),
    4,
    4,
  );
  const second = presenter.prepareWipeMask(
    siglusMaskWipeSource({softness: 1, width: 2, height: 2, values}),
    4,
    4,
  );
  assert.ok(first && second);
  assert.notEqual(second.ref, first.ref);
  assert.equal(gl.live.texture.has(first.ref.texture), false);

  // Failing allocation of the back page cleans up the front page too.
  const liveBefore = gl.live.framebuffer.size;
  gl.failCreateTextureIn = 1; // first texture (front) succeeds, second (back) fails
  assert.throws(() => presenter.acquireStagePair(32, 18), /FBO allocation failed/);
  assert.equal(gl.live.framebuffer.size, liveBefore);
  gl.failCreateTextureIn = null;
  const pair = presenter.acquireStagePair(32, 18);
  assert.equal(presenter.stats.fboCreated, 2);
  presenter.releaseStagePair(pair);

  // Mask upload GL failure deletes the just-created mask texture.
  const liveTexturesBefore = gl.live.texture.size;
  gl.throwOnTexImageIn = 0;
  assert.throws(
    () =>
      presenter.uploadMask({
        softness: 0,
        width: 2,
        height: 2,
        values: new Uint8Array([1, 2, 3, 4]),
      }),
    /texImage/,
  );
  assert.equal(gl.live.texture.size, liveTexturesBefore, 'failed mask upload leaks no texture');
  gl.throwOnTexImageIn = null;
  presenter.dispose();
  assertZeroLeak(gl);

  // Setup geometry partial failure (second buffer) cleans VAO/VBO/IBO/program/shaders.
  const gl2 = new StressGl();
  gl2.failCreateBufferIn = 1;
  assert.throws(() => new SiglusWebGl2WipePresenter(gl2), /geometry allocation failed/);
  for (const kind of Object.keys(gl2.live)) {
    assert.equal(gl2.live[kind].size, 0, `partial setup cleaned ${kind}`);
  }
  assert.deepEqual(gl2.doubleDeletes, []);
});

test('wipe presenter lazily detects context loss, drops stale records and rebuilds fresh GL objects', () => {
  const target = new MockEventTarget();
  const gl = new StressGl({contextTarget: target});
  const presenter = new SiglusWebGl2WipePresenter(gl, {contextTarget: target});
  const pair = presenter.acquireStagePair(16, 8);
  presenter.releaseStagePair(pair);
  const oldProgram = gl.created.program[0];
  gl.contextLostFlag = true;
  assert.throws(() => presenter.acquireStagePair(16, 8), /lost/);
  assert.equal(presenter.contextLost, true);
  assert.equal(presenter.stats.pairsPooled, 0);
  assert.equal(presenter.stats.pairsInUse, 0);
  assert.equal(gl.deleted.program.length, 0, 'lazy loss drops records without GL deletes');
  gl.resetBooks();
  gl.contextLostFlag = false;
  target.dispatch('webglcontextrestored');
  assert.equal(presenter.contextLost, false);
  const restoredPair = presenter.acquireStagePair(16, 8);
  assert.equal(presenter.stats.fboCreated, 4, 'old pair deleted, replacement pair allocated');
  presenter.present({
    front: restoredPair.front.ref,
    back: restoredPair.back.ref,
    mode: 'crossfade',
    progress01: 0.5,
    width: 16,
    height: 8,
  });
  assert.equal(gl.created.program.length, 1);
  assert.notEqual(gl.created.program[0], oldProgram);
  presenter.releaseStagePair(restoredPair);
  presenter.dispose();
  assertZeroLeak(gl);
});

test('VRAM stress: 320 wipe frames across resizes, bounded masks and context-loss capture cycles leak nothing', () => {
  const target = new MockEventTarget();
  const gl = new StressGl({contextTarget: target});
  const presenter = new SiglusWebGl2WipePresenter(gl, {
    contextTarget: target,
    fboPoolSize: 2,
    maskCacheSize: 4,
  });
  const sizes = [
    [160, 90],
    [200, 112],
    [128, 72],
  ];
  const customValues = Array.from({length: 8}, (_, index) => new Uint8Array([index, 1, 2, 3]));
  const sources = [
    siglusMaskWipeSource({softness: 0.5, width: 2, height: 2, values: customValues[0]}),
    siglusWipeSourceForNativeType(60, [0.5, 2, 0]),
    siglusWipeSourceForNativeType(100, [1, 2]),
    siglusMaskWipeSource({softness: 0.25, width: 2, height: 2, values: customValues[1]}),
  ];
  let contextCycles = 0;
  for (let scene = 0; scene < 320; scene++) {
    const [width, height] = sizes[Math.floor(scene / 37) % sizes.length];
    if (scene > 0 && scene % 47 === 0) {
      const pair = presenter.acquireStagePair(width, height);
      presenter.beginStageCapture(pair, 'front');
      gl.contextLostFlag = true;
      const deletedBefore = {
        program: gl.deleted.program.length,
        framebuffer: gl.deleted.framebuffer.length,
        texture: gl.deleted.texture.length,
      };
      target.dispatch('webglcontextlost');
      assert.equal(presenter.contextLost, true);
      assert.equal(presenter.stats.pairsInUse, 0);
      assert.equal(presenter.stats.pairsPooled, 0);
      assert.equal(gl.deleted.program.length, deletedBefore.program);
      assert.equal(gl.deleted.framebuffer.length, deletedBefore.framebuffer);
      assert.equal(gl.deleted.texture.length, deletedBefore.texture);
      gl.resetBooks();
      gl.contextLostFlag = false;
      target.dispatch('webglcontextrestored');
      assert.equal(presenter.contextLost, false);
      contextCycles++;
      continue;
    }
    const pair = presenter.acquireStagePair(width, height);
    presenter.beginStageCapture(pair, scene % 2 === 0 ? 'front' : 'back');
    presenter.endStageCapture();
    const source = sources[scene % sources.length];
    const frame = presenter.presentFrame({
      now: 1000 + scene * 16,
      clock: {started: 1000, duration: 2000, speedMode: scene % 3},
      source,
      front: pair.front.ref,
      back: pair.back.ref,
      width,
      height,
      quakes: [],
    });
    assert.ok(frame.progress01 >= 0 && frame.progress01 <= 1);
    if (scene % 5 === 0) {
      presenter.present({
        front: pair.front.ref,
        back: pair.back.ref,
        mode: 'mask',
        progress01: (scene % 10) / 10,
        mask: pair.back.ref,
        softness: 0.5,
        width,
        height,
      });
    }
    presenter.releaseStagePair(pair);
    assert.equal(presenter.stats.pairsInUse, 0);
    assert.ok(presenter.stats.pairsPooled <= 2);
    assert.ok(gl.live.texture.size > 0);
  }
  assert.ok(contextCycles >= 6, `context cycles exercised (${contextCycles})`);
  assert.ok(presenter.stats.fboCreated > 0);
  assert.ok(presenter.stats.maskUploads > 0);
  assert.ok(presenter.stats.maskCacheHits > 0);
  presenter.dispose();
  assertZeroLeak(gl);
  assert.equal(target.listenerCount('webglcontextlost'), 0);
  assert.equal(target.listenerCount('webglcontextrestored'), 0);
});

// --- Display integration: repeated loss/restore mid-animation/quake/wipe --

class FakeCanvas extends MockEventTarget {
  constructor() {
    super();
    this.width = 0;
    this.height = 0;
    this.style = {};
    this.dataset = {};
  }
  getContext() {
    return null;
  }
}

class FakeTarget {
  constructor() {
    this.style = {};
    this.children = [];
  }
  append(element) {
    element._parent = this;
    this.children.push(element);
    return element;
  }
  insertBefore(element, ref) {
    element._parent = this;
    const index = ref ? this.children.indexOf(ref) : -1;
    if (index < 0) this.children.push(element);
    else this.children.splice(index, 0, element);
    return element;
  }
  querySelectorAll() {
    return [];
  }
}

function makeDisplayState(t, startClock) {
  let clock = startClock;
  const canvas = new FakeCanvas();
  const gl = new StressGl({contextTarget: canvas});
  const raf = {requests: 0, cancelled: 0, pending: null};
  const state = {
    width: 800,
    height: 600,
    stageContent: new FakeTarget(),
    sceneLayers: new FakeTarget(),
    layers: new FakeTarget(),
    cast: new FakeTarget(),
    effect: new FakeTarget(),
    quakes: new Map(),
    compositorModeValue: 'webgl2',
    resolvedCompositorModeValue: 'dom',
    webglPresented: false,
    webglPresentCount: 0,
    webglPresentFailures: 0,
    webglDisposed: false,
  };
  assert.equal(
    siglusInitWebGlCompositor(state, {
      canvas,
      glFactory: () => gl,
      textureCacheMaxBytes: 1024,
      textureCacheMaxEntries: 8,
      fboPoolSize: 2,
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
    }),
    'webgl2',
  );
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
    setClock(value) {
      clock = value;
    },
    now() {
      return clock;
    },
    tick() {
      const pending = raf.pending;
      raf.pending = null;
      assert.ok(pending, 'expected a scheduled animation tick');
      pending(clock);
    },
  };
}

function animatedSprite(name, started) {
  return {
    name,
    type: 0,
    frames: [
      {
        image: {width: 4, height: 4},
        width: 4,
        height: 4,
        x: 0,
        y: 0,
        centerX: 0,
        centerY: 0,
        pixels: rgba(4, 4, started % 255),
      },
    ],
    x: 10,
    y: 20,
    visible: true,
    pattern: 0,
    layer: 0,
    order: 0,
    intEvents: new Map([
      [
        'ch:51',
        {
          mode: 1,
          from: 10,
          target: 110,
          duration: 1000,
          delay: 0,
          easing: 0,
          started,
          endAt: started + 1000,
        },
      ],
    ]),
  };
}

test('display repeated context losses mid-animation and mid-quake recover cleanly and dispose every listener', async (t) => {
  const h = makeDisplayState(t, 10000);
  const sprite = animatedSprite('hero', 10000);
  h.state.quakes.set('screen:0', {
    frameSpec: {
      started: 10000,
      type: 0,
      centered: false,
      period: 100,
      cycles: 0,
      decayCycles: 0,
      power: 20,
      direction: [1, 0],
    },
  });
  assert.equal(siglusPresentWebGlScene(h.state, [sprite]), true);
  assert.equal(h.canvas.style.display, '');
  assert.ok(h.raf.pending, 'animation+quake schedules continuous frames');
  for (let cycle = 0; cycle < 4; cycle++) {
    h.setClock(10016 + cycle * 100);
    h.tick();
    assert.equal(siglusPresentWebGlScene(h.state, [sprite]), true);
    assert.equal(h.state.webglFailed, false);
    h.gl.contextLostFlag = true;
    h.canvas.dispatch('webglcontextlost');
    assert.equal(h.state.webglFailed, true);
    assert.equal(h.canvas.style.display, 'none');
    assert.equal(h.raf.pending, null, 'loss cancels the frame loop');
    assert.equal(h.raf.cancelled, cycle + 1);
    assert.equal(h.state.webglPresenter.textureCache.stats.entries, 0);
    h.gl.resetBooks();
    h.gl.contextLostFlag = false;
    // Resize the stage across recovery cycles to force FBO-pool invalidation.
    h.state.width = 800 + cycle * 160;
    h.state.height = 600 + cycle * 90;
    h.canvas.dispatch('webglcontextrestored');
    assert.equal(h.state.webglFailed, false, 'restore re-presents and clears failed');
    assert.equal(h.canvas.style.display, '');
    assert.ok(h.raf.pending, 'restore resumes the animation/quake loop');
    assert.ok(h.state.webglPresenter.compositor.stats.frames >= cycle + 2);
  }
  assert.equal(h.state.webglPresentFailures, 4, 'context loss counted once per cycle');
  siglusDisposeWebGlCompositor(h.state);
  assert.equal(h.canvas.listenerCount('webglcontextlost'), 0);
  assert.equal(h.canvas.listenerCount('webglcontextrestored'), 0);
  assertZeroLeak(h.gl);
});

test('display mid-wipe context loss/restore reuses the same wipe presenter and leaks nothing', async (t) => {
  const h = makeDisplayState(t, 20000);
  const outgoing = animatedSprite('outgoing', 20000);
  const incoming = animatedSprite('incoming', 20000);
  assert.equal(siglusPresentWebGlScene(h.state, [outgoing]), true);
  for (let cycle = 0; cycle < 3; cycle++) {
    h.setClock(20016 + cycle * 80);
    const promise = siglusStartWebGlWipe(h.state, {
      objects: [incoming],
      duration: 400,
      source: siglusWipeSourceForNativeType(100, [0, 0]),
    });
    assert.ok(promise, `wipe ${cycle} started`);
    let resolved = false;
    void promise.then(() => {
      resolved = true;
    });
    const wipePresenter = h.state.webglPresenter.wipePresenter;
    assert.ok(wipePresenter);
    assert.equal(wipePresenter.stats.pairsInUse, 1);
    h.gl.contextLostFlag = true;
    h.canvas.dispatch('webglcontextlost');
    for (let i = 0; i < 20; i++) await Promise.resolve();
    assert.equal(resolved, true, 'context loss resolves the wipe promise');
    assert.equal(siglusWebGlWipeActive(h.state), false);
    assert.equal(h.state.webglFailed, true);
    assert.equal(wipePresenter.contextLost, true);
    const ensured = siglusEnsureWipePresenter(h.state, h.state.webglPresenter);
    assert.equal(ensured, wipePresenter);
    assert.equal(h.canvas.listenerCount('webglcontextlost'), 4);
    assert.equal(h.canvas.listenerCount('webglcontextrestored'), 4);
    h.gl.resetBooks();
    h.gl.contextLostFlag = false;
    h.state.width = 900 + cycle * 80;
    h.state.height = 650 + cycle * 40;
    h.canvas.dispatch('webglcontextrestored');
    assert.equal(h.state.webglFailed, false);
    assert.equal(wipePresenter.contextLost, false);
    assert.equal(
      h.state.webglPresenter.wipePresenter,
      wipePresenter,
      'same wipe presenter reused without leaking listeners',
    );
    assert.equal(
      h.canvas.listenerCount('webglcontextlost'),
      4,
      'cache/compositor/wipe/display listeners once each',
    );
    assert.equal(h.canvas.listenerCount('webglcontextrestored'), 4);
    const nextPromise = siglusStartWebGlWipe(h.state, {
      objects: [incoming],
      duration: 100,
      source: {kind: 'crossfade'},
      now: h.now(),
    });
    assert.ok(nextPromise);
    assert.equal(siglusFinishWebGlWipe(h.state), true);
    await nextPromise;
    assert.equal(siglusWebGlWipeActive(h.state), false);
  }
  siglusDisposeWebGlCompositor(h.state);
  assert.equal(h.canvas.listenerCount('webglcontextlost'), 0);
  assert.equal(h.canvas.listenerCount('webglcontextrestored'), 0);
  assertZeroLeak(h.gl);
});
