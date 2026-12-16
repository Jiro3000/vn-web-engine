import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  SIGLUS_COMPOSER_VA,
  SiglusWebGl2Compositor,
  siglusComposerClipEmpty,
  siglusComposerEffectInRange,
  siglusComposerEffectBytes,
  siglusComposerIntersectClip,
  siglusComposerResolveColor,
} from '../dist/engines/siglus/webgl/composer.js';
import {SIGLUS_BLEND_GL_STATES} from '../dist/engines/siglus/webgl/shaders.js';
import {SiglusTextureCache} from '../dist/engines/siglus/webgl/texture-cache.js';

/**
 * Mock-WebGL2 compositor tests: program/VAO/VBO setup, batch flush
 * reasons, blend GL state, ranged-effect scoping, mask/tone uniforms,
 * FBO pool nesting/exhaustion, weather batching, scene rendering,
 * readPixels/captureCanvas and context-loss/dispose lifecycles. The
 * mock records every GL interaction and asserts call shapes, so
 * expectations are exact draw/uniform/vertex sequences. No wall
 * clock is read anywhere in this file.
 */
const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const optional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);

function openAnemoi() {
  const bytes = fs.readFileSync(exe);
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
  );
  const image = PeImage.parse(bytes);
  assert.equal(image.imageBase, 0x400000n);
  const offset = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
  const bodyHash = (va, size) => {
    const start = offset(va, size);
    return createHash('sha256')
      .update(bytes.subarray(start, start + size))
      .digest('hex');
  };
  return {bodyHash};
}

test(
  'PE pins: stage-effect gate 0x61fe60, clip fold 0x6382c9, blend setter 0x70e010',
  {skip: optional},
  () => {
    const {bodyHash} = openAnemoi();
    assert.equal(SIGLUS_COMPOSER_VA.stageEffectGate, 0x61fe60);
    assert.equal(SIGLUS_COMPOSER_VA.stageEffectApply, 0x61fead);
    assert.equal(SIGLUS_COMPOSER_VA.clipIntersect, 0x6382c9);
    assert.equal(SIGLUS_COMPOSER_VA.blendSetter, 0x70e010);
    // Gate tail: endOrder `cmp`/`jl` at 0x61fe8e..0x61fe94 through the
    // compose call at 0x61fead and the loop back-edge at 0x61feb8.
    assert.equal(
      bodyHash(0x61fe52, 0x6e),
      '3b4dceb13bb6ada0fd3ddc888d2a29733071f1c7ccac4bd09193118ad2d09d7d',
    );
    // Clip intersection: cmovl max/min chain at 0x6382c9..0x6382f7.
    assert.equal(
      bodyHash(0x6382c9, 0x31),
      '0c119bafb8c65079ba786b7c696af2fe3c025bb483e23fe008889617d46b6fff',
    );
    // Blend setter head: record +0x98 dword load and cached-state pushes.
    assert.equal(
      bodyHash(0x70e010, 0x60),
      'bea9a6979ac61db527d044dced95bef88839665db3c9f1c56a732ff428e2394d',
    );
  },
);

// --- Strict mock WebGL2 ------------------------------------------------------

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
  NONE: 0,
};

class MockGl {
  constructor({
    maxTextureSize = 16384,
    drawingBufferWidth = 100,
    drawingBufferHeight = 50,
    canvas,
  } = {}) {
    Object.assign(this, GL_CONSTANTS);
    this.maxTextureSize = maxTextureSize;
    this.drawingBufferWidth = drawingBufferWidth;
    this.drawingBufferHeight = drawingBufferHeight;
    this.canvas = canvas;
    this.contextLostFlag = false;
    this.failCompileType = null;
    this.failLink = false;
    this.incompleteFbo = false;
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
    this.doubleDeletes = [];
    this.log = [];
    this.draws = [];
    this.bufferSubDatas = [];
    this.bufferDatas = [];
    this.readPixelsCalls = [];
    this.clears = [];
    // Bound state.
    this.program = null;
    this.vao = null;
    this.arrayBuffer = null;
    this.elementBuffer = null;
    this.elementBufferCapacity = 0;
    this.activeUnit = 0;
    this.boundTextures = new Map();
    this.framebuffer = null;
    this.viewportRect = null;
    this.scissorEnabled = false;
    this.scissorRect = null;
    this.blendEnabled = false;
    this.blendFunc = null;
    this.blendEquation = null;
    this.uniforms = new Map();
    this.attribs = new Map();
    this.pixelFill = null;
  }

  track(kind, object) {
    this.live[kind].add(object);
    this.created[kind].push(object);
    return object;
  }

  deleteKind(kind, object) {
    this.deleted[kind].push(object);
    if (!this.live[kind].has(object)) {
      this.doubleDeletes.push(object);
      throw new Error(`strict mock: double delete of ${kind}`);
    }
    this.live[kind].delete(object);
  }

  assertLive(kind, object, what) {
    if (object !== null && object !== undefined && !this.live[kind].has(object)) {
      throw new Error(`strict mock: ${what} is not a live ${kind}`);
    }
  }

  createShader(type) {
    assert.ok(type === this.VERTEX_SHADER || type === this.FRAGMENT_SHADER);
    return this.track('shader', {
      kind: 'shader',
      id: this.nextId++,
      type,
      source: null,
      compiled: false,
    });
  }
  shaderSource(shader, source) {
    this.assertLive('shader', shader, 'shaderSource');
    shader.source = source;
  }
  compileShader(shader) {
    this.assertLive('shader', shader, 'compileShader');
    shader.compiled = this.failCompileType !== shader.type;
  }
  getShaderParameter(shader, name) {
    this.assertLive('shader', shader, 'getShaderParameter');
    assert.equal(name, this.COMPILE_STATUS);
    return shader.compiled;
  }
  getShaderInfoLog() {
    return 'mock shader log';
  }
  deleteShader(shader) {
    this.deleteKind('shader', shader);
  }

  createProgram() {
    return this.track('program', {kind: 'program', id: this.nextId++});
  }
  attachShader(program, shader) {
    this.assertLive('program', program, 'attachShader(program)');
    this.assertLive('shader', shader, 'attachShader(shader)');
  }
  linkProgram(program) {
    this.assertLive('program', program, 'linkProgram');
  }
  getProgramParameter(program, name) {
    this.assertLive('program', program, 'getProgramParameter');
    assert.equal(name, this.LINK_STATUS);
    return !this.failLink;
  }
  getProgramInfoLog() {
    return 'mock link log';
  }
  deleteProgram(program) {
    this.deleteKind('program', program);
    if (this.program === program) this.program = null;
  }
  useProgram(program) {
    this.assertLive('program', program, 'useProgram');
    this.program = program;
    this.log.push({method: 'useProgram', program});
  }
  getUniformLocation(program, name) {
    this.assertLive('program', program, 'getUniformLocation');
    return {program, name};
  }
  recordUniform(location, value) {
    if (this.program === null) throw new Error('strict mock: uniform set without a program');
    if (!location || location.program !== this.program)
      throw new Error('strict mock: uniform location for another program');
    this.uniforms.set(location.name, value);
  }
  uniform1i(loc, v) {
    this.recordUniform(loc, v);
  }
  uniform1f(loc, v) {
    this.recordUniform(loc, v);
  }
  uniform2f(loc, x, y) {
    this.recordUniform(loc, [x, y]);
  }
  uniform3f(loc, x, y, z) {
    this.recordUniform(loc, [x, y, z]);
  }
  uniform4f(loc, x, y, z, w) {
    this.recordUniform(loc, [x, y, z, w]);
  }
  uniformMatrix4fv(loc, transpose, data) {
    assert.equal(transpose, false);
    this.recordUniform(loc, Array.from(data));
  }

  createVertexArray() {
    return this.track('vao', {kind: 'vao', id: this.nextId++});
  }
  bindVertexArray(vao) {
    this.assertLive('vao', vao, 'bindVertexArray');
    this.vao = vao;
  }
  deleteVertexArray(vao) {
    this.deleteKind('vao', vao);
    if (this.vao === vao) this.vao = null;
  }

  createBuffer() {
    return this.track('buffer', {kind: 'buffer', id: this.nextId++});
  }
  bindBuffer(target, buffer) {
    assert.ok(
      target === this.ARRAY_BUFFER || target === this.ELEMENT_ARRAY_BUFFER,
      `bindBuffer target ${target}`,
    );
    this.assertLive('buffer', buffer, 'bindBuffer');
    if (target === this.ARRAY_BUFFER) this.arrayBuffer = buffer;
    else this.elementBuffer = buffer;
  }
  deleteBuffer(buffer) {
    this.deleteKind('buffer', buffer);
  }
  bufferData(target, dataOrSize, usage) {
    assert.ok(target === this.ARRAY_BUFFER || target === this.ELEMENT_ARRAY_BUFFER);
    const bound = target === this.ARRAY_BUFFER ? this.arrayBuffer : this.elementBuffer;
    assert.ok(bound, 'bufferData without a bound buffer');
    const bytes = typeof dataOrSize === 'number' ? dataOrSize : dataOrSize.byteLength;
    this.bufferDatas.push({target, buffer: bound, bytes, usage});
    if (target === this.ELEMENT_ARRAY_BUFFER) this.elementBufferCapacity = bytes / 4;
    this.log.push({method: 'bufferData', target, bytes});
  }
  bufferSubData(target, offset, data) {
    assert.equal(target, this.ARRAY_BUFFER);
    assert.ok(this.arrayBuffer, 'bufferSubData without VBO bound');
    assert.ok(data instanceof Float32Array, 'vertex uploads are Float32Array');
    this.bufferSubDatas.push({buffer: this.arrayBuffer, offset, floats: Float32Array.from(data)});
  }
  enableVertexAttribArray(index) {
    assert.ok(this.vao, 'enableVertexAttribArray without VAO');
    this.attribs.set(index, this.attribs.get(index) ?? {});
  }
  vertexAttribPointer(index, size, type, normalized, stride, offset) {
    assert.ok(this.vao && this.arrayBuffer, 'vertexAttribPointer needs VAO+VBO');
    const record = this.attribs.get(index) ?? {};
    Object.assign(record, {size, type, normalized, stride, offset, buffer: this.arrayBuffer});
    this.attribs.set(index, record);
  }

  createTexture() {
    return this.track('texture', {kind: 'texture', id: this.nextId++});
  }
  deleteTexture(texture) {
    this.deleteKind('texture', texture);
  }
  bindTexture(target, texture) {
    assert.equal(target, this.TEXTURE_2D);
    this.assertLive('texture', texture, 'bindTexture');
    this.boundTextures.set(this.activeUnit, texture);
  }
  activeTexture(unit) {
    this.activeUnit = unit - this.TEXTURE0;
    assert.ok(this.activeUnit >= 0);
  }
  texImage2D(target, level, internalFormat, width, height, border, format, type, pixels) {
    assert.equal(target, this.TEXTURE_2D);
    assert.ok(width > 0 && height > 0);
    this.log.push({method: 'texImage2D', width, height, format, type});
  }
  texSubImage2D(target, level, x, y, width, height, format, type, pixels) {
    assert.equal(target, this.TEXTURE_2D);
    this.log.push({method: 'texSubImage2D', width, height});
  }
  texStorage2D(target, levels, internalFormat, width, height) {
    assert.equal(target, this.TEXTURE_2D);
    assert.ok(width > 0 && height > 0);
    assert.equal(internalFormat, this.RGBA8);
    this.log.push({method: 'texStorage2D', width, height});
  }
  texParameteri(target, name, value) {
    assert.equal(target, this.TEXTURE_2D);
  }
  pixelStorei(name, value) {
    this.log.push({method: 'pixelStorei', name, value});
  }

  createFramebuffer() {
    return this.track('framebuffer', {kind: 'framebuffer', id: this.nextId++});
  }
  bindFramebuffer(target, framebuffer) {
    assert.equal(target, this.FRAMEBUFFER);
    this.assertLive('framebuffer', framebuffer, 'bindFramebuffer');
    this.framebuffer = framebuffer;
  }
  framebufferTexture2D(target, attachment, textTarget, texture, level) {
    assert.equal(target, this.FRAMEBUFFER);
    assert.equal(attachment, this.COLOR_ATTACHMENT0);
    assert.ok(this.framebuffer, 'framebufferTexture2D without bound FBO');
    this.assertLive('texture', texture, 'framebufferTexture2D');
  }
  checkFramebufferStatus(target) {
    assert.equal(target, this.FRAMEBUFFER);
    assert.ok(this.framebuffer, 'checkFramebufferStatus without FBO');
    return this.incompleteFbo ? 0x8cd7 : this.FRAMEBUFFER_COMPLETE;
  }
  deleteFramebuffer(framebuffer) {
    this.deleteKind('framebuffer', framebuffer);
  }

  viewport(x, y, width, height) {
    this.viewportRect = [x, y, width, height];
  }
  scissor(x, y, width, height) {
    this.scissorRect = [x, y, width, height];
  }
  enable(cap) {
    if (cap === this.SCISSOR_TEST) this.scissorEnabled = true;
    else if (cap === this.BLEND) this.blendEnabled = true;
    else throw new Error(`strict mock: unexpected enable ${cap}`);
  }
  disable(cap) {
    if (cap === this.SCISSOR_TEST) this.scissorEnabled = false;
    else if (cap === this.BLEND) this.blendEnabled = false;
    else throw new Error(`strict mock: unexpected disable ${cap}`);
  }
  blendFuncSeparate(srcRgb, dstRgb, srcAlpha, dstAlpha) {
    this.blendFunc = [srcRgb, dstRgb, srcAlpha, dstAlpha];
  }
  blendEquationSeparate(eqRgb, eqAlpha) {
    this.blendEquation = [eqRgb, eqAlpha];
  }
  clearColor(r, g, b, a) {
    this.clearColorValue = [r, g, b, a];
  }
  clear(mask) {
    assert.equal(mask, this.COLOR_BUFFER_BIT);
    this.clears.push({color: this.clearColorValue, target: this.framebuffer});
  }

  drawElements(mode, count, type, offset) {
    assert.equal(mode, this.TRIANGLES);
    assert.equal(type, this.UNSIGNED_INT);
    assert.equal(offset, 0);
    assert.equal(count % 6, 0, 'index count is whole quads');
    assert.ok(count > 0);
    assert.ok(count <= this.elementBufferCapacity, 'indices within IBO capacity');
    assert.ok(this.program, 'drawElements needs a program');
    assert.ok(this.vao, 'drawElements needs a VAO');
    assert.ok(this.elementBuffer, 'drawElements needs an IBO');
    assert.ok(this.blendEnabled, 'drawElements expects blending enabled');
    const uniforms = {};
    for (const [name, value] of this.uniforms)
      uniforms[name] = Array.isArray(value) ? [...value] : value;
    this.draws.push({
      count,
      target: this.framebuffer,
      texture0: this.boundTextures.get(0) ?? null,
      texture1: this.boundTextures.get(1) ?? null,
      texture2: this.boundTextures.get(2) ?? null,
      blendFunc: this.blendFunc ? [...this.blendFunc] : null,
      blendEquation: this.blendEquation ? [...this.blendEquation] : null,
      scissorEnabled: this.scissorEnabled,
      scissor: this.scissorRect ? [...this.scissorRect] : null,
      viewport: this.viewportRect ? [...this.viewportRect] : null,
      uniforms,
    });
  }

  readPixels(x, y, width, height, format, type, pixels) {
    assert.equal(format, this.RGBA);
    assert.equal(type, this.UNSIGNED_BYTE);
    assert.equal(pixels.length, width * height * 4);
    this.readPixelsCalls.push({x, y, width, height, target: this.framebuffer});
    if (this.pixelFill) {
      this.pixelFill(x, y, width, height, pixels);
      return;
    }
    // Default pattern: [column, GL row (bottom-up), column+row, 255].
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const at = (row * width + col) * 4;
        pixels[at] = (x + col) & 0xff;
        pixels[at + 1] = (y + row) & 0xff;
        pixels[at + 2] = (x + col + y + row) & 0xff;
        pixels[at + 3] = 255;
      }
    }
  }

  getParameter(name) {
    if (name === this.MAX_TEXTURE_SIZE) return this.maxTextureSize;
    return null;
  }
  isContextLost() {
    return this.contextLostFlag;
  }
}

class MockContextTarget {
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

function corners(x, y, w, h) {
  return [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ];
}

function texRef(gl, width = 4, height = 4) {
  return {texture: gl.createTexture(), width, height};
}

function makeComposer(options = {}, glOptions = {}) {
  const gl = new MockGl(glOptions);
  const comp = new SiglusWebGl2Compositor(gl, options);
  return {gl, comp};
}

function deleteCallerTextures(gl, ...refs) {
  for (const ref of refs)
    if (ref?.texture && gl.live.texture.has(ref.texture)) gl.deleteTexture(ref.texture);
}

function assertNoDoubleDeletes(gl) {
  assert.deepEqual(gl.doubleDeletes, [], 'no GL object deleted twice');
}

function assertComposerZeroLeak(gl, callerRefs = []) {
  deleteCallerTextures(gl, ...callerRefs);
  assertNoDoubleDeletes(gl);
  for (const kind of ['shader', 'program', 'vao', 'buffer', 'texture', 'framebuffer']) {
    assert.equal(gl.live[kind].size, 0, `no live ${kind} leaks`);
    assert.deepEqual(
      new Set(gl.deleted[kind]),
      new Set(gl.created[kind]),
      `every created ${kind} deleted exactly once`,
    );
    assert.equal(gl.deleted[kind].length, gl.created[kind].length, `${kind} delete count`);
  }
}

const ZERO_COLOR = {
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
};

function makeQuad(overrides = {}) {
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
    color: {...ZERO_COLOR},
    clip: {enabled: false, left: 0, top: 0, right: 0, bottom: 0},
    sourceClip: {enabled: false, left: 0, top: 0, right: 0, bottom: 0},
    quake: {dx: 0, dy: 0, zoomPermille: 1000, active: false},
    events: {},
    children: [],
    ...overrides,
  };
}

// --- Setup -------------------------------------------------------------------

test('setup compiles/links once, fixes attribs, sampler units and native alpha-test defaults', () => {
  const {gl, comp} = makeComposer();
  assert.equal(gl.created.program.length, 1);
  assert.equal(gl.created.vao.length, 1);
  assert.equal(gl.created.buffer.length, 2, 'VBO + IBO');
  assert.equal(gl.created.texture.length, 1, 'white texture only');
  assert.equal(gl.created.shader.length, 2);
  assert.equal(gl.deleted.shader.length, 2, 'shader objects deleted after link');
  const vertex = gl.created.shader.find((s) => s.type === gl.VERTEX_SHADER);
  const fragment = gl.created.shader.find((s) => s.type === gl.FRAGMENT_SHADER);
  assert.ok(vertex.source.startsWith('#version 300 es'));
  assert.ok(fragment.source.includes('out vec4 outColor;'));
  // Interleaved layout: pos2 @0, uv2 @8, color4 @16, stride 32.
  assert.deepEqual(gl.attribs.get(0), {
    size: 2,
    type: gl.FLOAT,
    normalized: false,
    stride: 32,
    offset: 0,
    buffer: gl.created.buffer[0],
  });
  assert.equal(gl.attribs.get(1).offset, 8);
  assert.equal(gl.attribs.get(1).size, 2);
  assert.equal(gl.attribs.get(2).offset, 16);
  assert.equal(gl.attribs.get(2).size, 4);
  // IBO sized for the default 2048 quads * 6 indices.
  const iboData = gl.bufferDatas.find((b) => b.target === gl.ELEMENT_ARRAY_BUFFER);
  assert.equal(iboData.bytes, 2048 * 6 * 4);
  assert.equal(iboData.usage, gl.STATIC_DRAW);
  const vboData = gl.bufferDatas.find((b) => b.target === gl.ARRAY_BUFFER);
  assert.equal(vboData.bytes, 2048 * 4 * 8 * 4);
  assert.equal(vboData.usage, gl.DYNAMIC_DRAW);
  // One-time uniforms: samplers, g_Mono, alpha test (device defaults 0x709fc0).
  assert.equal(gl.uniforms.get('uTexture'), 0);
  assert.equal(gl.uniforms.get('uMask'), 1);
  assert.equal(gl.uniforms.get('uToneCurve'), 2);
  assert.deepEqual(gl.uniforms.get('uMono'), [0.2989, 0.5886, 0.1145, 0]);
  assert.equal(gl.uniforms.get('uVertexColorRate'), 1);
  assert.equal(gl.uniforms.get('uAlphaTest'), 1);
  assert.equal(gl.uniforms.get('uAlphaRef'), 1 / 255);
  // White texture is a 1x1 straight-alpha RGBA8 texel.
  assert.ok(gl.log.some((e) => e.method === 'texImage2D' && e.width === 1 && e.height === 1));
  assert.ok(
    gl.log.some(
      (e) =>
        e.method === 'pixelStorei' &&
        e.name === gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL &&
        e.value === false,
    ),
  );
  assert.deepEqual(
    {...comp.stats.flushByReason},
    {texture: 0, blend: 0, clip: 0, shader: 0, target: 0, mvp: 0, capacity: 0, manual: 0, end: 0},
  );
  comp.dispose();
  assertComposerZeroLeak(gl);
});

test('constructor rejects a non-GL context and bad options without allocating', () => {
  assert.throws(() => new SiglusWebGl2Compositor(null), TypeError);
  assert.throws(() => new SiglusWebGl2Compositor({}), TypeError);
  const gl = new MockGl();
  assert.throws(() => new SiglusWebGl2Compositor(gl, {maxQuadsPerBatch: 0}), TypeError);
  assert.throws(() => new SiglusWebGl2Compositor(gl, {maxQuadsPerBatch: 1.5}), TypeError);
  assert.throws(() => new SiglusWebGl2Compositor(gl, {fboPoolSize: 0}), TypeError);
  assert.equal(gl.created.program.length, 0);
});

test('shader compile failure deletes created shaders and allocates no program', () => {
  const gl = new MockGl();
  gl.failCompileType = gl.FRAGMENT_SHADER;
  assert.throws(() => new SiglusWebGl2Compositor(gl), /compile failed/);
  assert.equal(gl.created.shader.length, 2);
  assert.equal(gl.deleted.shader.length, 2, 'vertex shader cleaned up, failed fragment deleted');
  assert.equal(gl.created.program.length, 0);
  assertNoDoubleDeletes(gl);
});

test('link failure deletes the program and both shaders', () => {
  const gl = new MockGl();
  gl.failLink = true;
  assert.throws(() => new SiglusWebGl2Compositor(gl), /link failed/);
  assert.equal(gl.created.program.length, 1);
  assert.equal(gl.deleted.program.length, 1);
  assert.equal(gl.deleted.shader.length, 2);
  assert.equal(gl.created.vao.length, 0);
  assertNoDoubleDeletes(gl);
});

// --- Batching ------------------------------------------------------------------

test('same-state quads batch into one drawElements with exact interleaved vertices', () => {
  const {gl, comp} = makeComposer();
  const tex = texRef(gl);
  comp.beginFrame(100, 50);
  comp.drawQuad({texture: tex, corners: corners(0, 0, 10, 20), alphaByte: 128});
  comp.drawQuad({texture: tex, corners: corners(10, 0, 10, 20)});
  comp.drawQuad({texture: tex, corners: corners(20, 5, 5, 5)});
  assert.equal(comp.stats.batches, 0, 'nothing drawn before flush');
  comp.endFrame();
  assert.equal(gl.draws.length, 1);
  assert.equal(gl.draws[0].count, 18, '3 quads * 6 indices');
  assert.equal(gl.bufferSubDatas.length, 1);
  const floats = gl.bufferSubDatas[0].floats;
  assert.equal(floats.length, 3 * 4 * 8);
  // Quad 1 TL vertex: pos (0,0), uv (0,0), colour (1,1,1,128/255) as float32.
  assert.deepEqual([...floats.subarray(0, 8)], [0, 0, 0, 0, 1, 1, 1, Math.fround(128 / 255)]);
  // Quad 1 BR vertex: pos (10,20), uv (1,1).
  assert.deepEqual([...floats.subarray(16, 24)].slice(0, 4), [10, 20, 1, 1]);
  // Quad 2 alpha is opaque (alpha-only change never flushes).
  assert.equal(floats[4 * 8 + 7], 1);
  // Frame ortho uploaded verbatim: x scales by 2/W, y flips by -2/H.
  const expectedOrtho = new Float32Array([
    2 / 100,
    0,
    0,
    0,
    0,
    -2 / 50,
    0,
    0,
    0,
    0,
    1,
    0,
    -1,
    1,
    0,
    1,
  ]);
  assert.deepEqual(gl.draws[0].uniforms.uMvp, [...expectedOrtho]);
  assert.equal(gl.draws[0].target, null, 'canvas framebuffer');
  assert.equal(gl.draws[0].scissorEnabled, false);
  assert.deepEqual(
    {...comp.stats},
    {
      frames: 1,
      quadsSubmitted: 3,
      quadsDrawn: 3,
      batches: 1,
      flushes: 1,
      flushByReason: {
        texture: 0,
        blend: 0,
        clip: 0,
        shader: 0,
        target: 0,
        mvp: 0,
        capacity: 0,
        manual: 0,
        end: 1,
      },
      fboCreated: 0,
      fboAcquired: 0,
      fboReleased: 0,
      fboInUse: 0,
      fboPooled: 0,
    },
  );
  assert.ok(Object.isFrozen(comp.stats));
  comp.dispose();
  deleteCallerTextures(gl, tex);
  assertComposerZeroLeak(gl);
});

test('flush reasons: texture, blend, shader and clip each split the batch exactly once', () => {
  // Texture.
  {
    const {gl, comp} = makeComposer();
    const a = texRef(gl);
    const b = texRef(gl);
    comp.beginFrame(100, 50);
    comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10)});
    comp.drawQuad({texture: b, corners: corners(0, 0, 10, 10)});
    comp.endFrame();
    assert.equal(comp.stats.flushByReason.texture, 1);
    assert.equal(comp.stats.batches, 2);
    assert.equal(gl.draws[0].texture0, a.texture);
    assert.equal(gl.draws[1].texture0, b.texture);
    comp.dispose();
    deleteCallerTextures(gl, a, b);
  }
  // Blend (shader constants identical, only blend state differs).
  {
    const {gl, comp} = makeComposer();
    const a = texRef(gl);
    comp.beginFrame(100, 50);
    comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10), blend: 'NORMAL'});
    comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10), blend: 'ADD'});
    comp.endFrame();
    assert.equal(comp.stats.flushByReason.blend, 1);
    assert.equal(comp.stats.flushByReason.shader, 0);
    comp.dispose();
    deleteCallerTextures(gl, a);
  }
  // Shader constants (mono), but not for alphaByte-only changes.
  {
    const {gl, comp} = makeComposer();
    const a = texRef(gl);
    comp.beginFrame(100, 50);
    comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10), color: {mono: 255}});
    comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10), color: {mono: 0}, alphaByte: 128});
    comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10), color: {mono: 0}, alphaByte: 64});
    comp.endFrame();
    assert.equal(comp.stats.flushByReason.shader, 1, 'only the mono change flushes');
    assert.equal(comp.stats.batches, 2, 'alphaByte-only change stays in the batch');
    assert.equal(gl.bufferSubDatas.at(-1).floats[4 * 8 + 7], Math.fround(64 / 255));
    comp.dispose();
    deleteCallerTextures(gl, a);
  }
  // Clip: scissor rect is GL bottom-left origin.
  {
    const {gl, comp} = makeComposer();
    const a = texRef(gl);
    comp.beginFrame(100, 50);
    comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10)});
    comp.drawQuad({
      texture: a,
      corners: corners(0, 0, 10, 10),
      dstClip: {left: 10, top: 10, right: 60, bottom: 40},
    });
    comp.endFrame();
    assert.equal(comp.stats.flushByReason.clip, 1);
    assert.equal(gl.draws[0].scissorEnabled, false);
    assert.equal(gl.draws[1].scissorEnabled, true);
    assert.deepEqual(gl.draws[1].scissor, [10, 50 - 40, 50, 30]);
    comp.dispose();
    deleteCallerTextures(gl, a);
  }
});

test('frame clear is not clipped by leftover scissor state from a clipped flush', () => {
  const {gl, comp} = makeComposer();
  const a = texRef(gl);
  comp.beginFrame(100, 50);
  comp.drawQuad({
    texture: a,
    corners: corners(0, 0, 10, 10),
    dstClip: {left: 10, top: 10, right: 60, bottom: 40},
  });
  comp.endFrame();
  assert.equal(gl.scissorEnabled, true, 'clipped flush leaves scissor enabled');
  comp.beginFrame(100, 50);
  assert.equal(gl.scissorEnabled, false, 'beginFrame disables leftover scissor before clear');
  comp.endFrame();
  comp.dispose();
  deleteCallerTextures(gl, a);
  assertComposerZeroLeak(gl);
});

test('capacity flush splits at maxQuadsPerBatch', () => {
  const {gl, comp} = makeComposer({maxQuadsPerBatch: 2});
  const a = texRef(gl);
  comp.beginFrame(100, 50);
  for (let i = 0; i < 3; i++) comp.drawQuad({texture: a, corners: corners(i * 10, 0, 10, 10)});
  comp.endFrame();
  assert.equal(comp.stats.flushByReason.capacity, 1);
  assert.equal(comp.stats.batches, 2);
  assert.deepEqual(
    gl.draws.map((d) => d.count),
    [12, 6],
  );
  comp.dispose();
  deleteCallerTextures(gl, a);
});

test('manual flush() draws pending quads mid-frame and counts reason manual', () => {
  const {gl, comp} = makeComposer();
  const a = texRef(gl);
  comp.beginFrame(100, 50);
  comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10)});
  comp.flush();
  assert.equal(gl.draws.length, 1);
  comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10)});
  comp.endFrame();
  assert.equal(comp.stats.flushByReason.manual, 1);
  assert.equal(comp.stats.flushByReason.end, 1);
  assert.equal(comp.stats.batches, 2);
  comp.dispose();
  deleteCallerTextures(gl, a);
});

test('per-quad MVP override forces an mvp flush and uploads the matrix verbatim', () => {
  const {gl, comp} = makeComposer();
  const a = texRef(gl);
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 0, 1];
  comp.beginFrame(100, 50);
  comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10)});
  comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10), mvp: identity});
  comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10), mvp: [...identity]});
  comp.endFrame();
  assert.equal(comp.stats.flushByReason.mvp, 1, 'equal-valued MVP array does not flush again');
  assert.equal(comp.stats.batches, 2);
  assert.deepEqual(gl.draws[1].uniforms.uMvp, [...new Float32Array(identity)]);
  assert.notDeepEqual(gl.draws[0].uniforms.uMvp, [...new Float32Array(identity)]);
  comp.dispose();
  deleteCallerTextures(gl, a);
});

test('all five straight-alpha blend modes program the setter 0x70e010 GL state', () => {
  const {gl, comp} = makeComposer();
  const a = texRef(gl);
  const modes = ['NORMAL', 'ADD', 'REVSUBTRACT', 'MULTIPLY', 'SCREEN'];
  modes.forEach((mode, index) => {
    comp.beginFrame(100, 50);
    comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10), blend: index === 0 ? mode : index});
    comp.endFrame();
    const state = SIGLUS_BLEND_GL_STATES[mode];
    const draw = gl.draws.at(-1);
    assert.deepEqual(
      draw.blendFunc,
      [state.srcRgb, state.dstRgb, state.srcAlpha, state.dstAlpha],
      `${mode} factors`,
    );
    assert.deepEqual(
      draw.blendEquation,
      [state.equationRgb, state.equationAlpha],
      `${mode} equations`,
    );
    assert.ok(
      state.srcAlpha === state.srcRgb ||
        (state.srcAlpha === 0x0001 && (mode === 'NORMAL' || mode === 'ADD' || mode === 'REVSUBTRACT')),
      `${mode} straight-alpha coverage source factor`,
    );
  });
  assert.equal(gl.draws.length, 5);
  assert.equal(comp.stats.batches, 5);
  comp.dispose();
  deleteCallerTextures(gl, a);
});

test('mask and tonecurve bind units 1/2 with uniforms; absence falls back to white/disabled', () => {
  const {gl, comp} = makeComposer();
  const a = texRef(gl);
  const mask = texRef(gl, 8, 8);
  const tone = texRef(gl, 256, 1);
  comp.beginFrame(100, 50);
  comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10)});
  comp.drawQuad({
    texture: a,
    corners: corners(0, 0, 10, 10),
    mask: {texture: mask.texture, width: 8, height: 8, uvScale: [2, 3], uvOffset: [0.25, -0.5]},
    tone: {texture: tone.texture, width: 256, height: 1, monochrome: 0.25},
  });
  comp.endFrame();
  assert.equal(comp.stats.flushByReason.shader, 1, 'mask/tone change is a shader-state flush');
  const [plain, dressed] = gl.draws;
  assert.equal(plain.uniforms.uMaskEnabled, 0);
  assert.equal(plain.uniforms.uToneEnabled, 0);
  assert.equal(plain.texture1, gl.created.texture[0], 'mask unit falls back to the white texture');
  assert.equal(plain.texture2, gl.created.texture[0], 'tone unit falls back to the white texture');
  assert.equal(dressed.uniforms.uMaskEnabled, 1);
  assert.deepEqual(dressed.uniforms.uMaskUvScale, [2, 3]);
  assert.deepEqual(dressed.uniforms.uMaskUvOffset, [0.25, -0.5]);
  assert.equal(dressed.texture1, mask.texture);
  assert.equal(dressed.uniforms.uToneEnabled, 1);
  assert.equal(dressed.uniforms.uToneMono, 0.25);
  assert.equal(dressed.texture2, tone.texture);
  comp.dispose();
  deleteCallerTextures(gl, a, mask, tone);
});

test('rect fill draws through the white texture with byte colour in the vertex colour', () => {
  const {gl, comp} = makeComposer();
  const white = gl.created.texture[0];
  comp.beginFrame(100, 50);
  comp.drawRect(5, 6, 20, 10, [255, 128, 0, 128]);
  comp.endFrame();
  assert.equal(gl.draws[0].texture0, white);
  const floats = gl.bufferSubDatas[0].floats;
  assert.deepEqual([...floats.subarray(0, 4)], [5, 6, 0, 0]);
  assert.deepEqual(
    [...floats.subarray(4, 8)],
    [1, Math.fround(128 / 255), 0, Math.fround(128 / 255)],
  );
  assert.deepEqual(gl.draws[0].uniforms.uColor0, [0, 0, 0, 0]);
  comp.dispose();
  assertComposerZeroLeak(gl);
});

// --- Ranged stage effects --------------------------------------------------------

test('effect range gate 0x61fe60 is inclusive lexicographic at both ends', () => {
  const range = {startOrder: 2, startLayer: -5, endOrder: 3, endLayer: 5};
  const cases = [
    [2, -5, true],
    [2, 5, true],
    [2, 6, true], // start order < record order: layer bound no longer applies
    [3, 5, true],
    [3, 6, false],
    [2, -6, false],
    [1, 0, false],
    [4, -100, false],
    [3, -100, true],
  ];
  for (const [order, layer, expected] of cases) {
    assert.equal(siglusComposerEffectInRange(range, order, layer), expected, `(${order},${layer})`);
  }
});

test('resolveColor folds effect then in-range ranged effects with 0x637ef0 arithmetic', () => {
  const range = {startOrder: 0, startLayer: 0, endOrder: 10, endLayer: 10};
  const resolved = siglusComposerResolveColor({
    color: {...ZERO_COLOR, mono: 100, colorRate: 128, addR: 250},
    alphaByte: 200,
    effect: {...ZERO_COLOR, mono: 100},
    rangedEffects: [
      {range, bytes: {...ZERO_COLOR, colorR: 255, colorRate: 128, addR: 10, transparency: 100}},
      {
        range: {startOrder: 50, startLayer: 0, endOrder: 60, endLayer: 0},
        bytes: {...ZERO_COLOR, mono: 255},
      },
    ],
    order: 5,
    layer: 5,
  });
  // mono: screen(100,100) = 161 (effect); ranged mono 0 keeps it.
  assert.equal(resolved.bytes.mono, 161);
  // tint: wSrc=170 for 128/128 rates -> 255*170/255 = 170; rate screen(128,128)=192.
  assert.equal(resolved.bytes.colorR, 170);
  assert.equal(resolved.bytes.colorRate, 192);
  assert.equal(resolved.bytes.addR, 255);
  // transparency: 200 * 100 / 255 truncating = 78.
  assert.equal(resolved.alphaByte, 78);
  // Out of range: the 50..60 effect must not contribute its mono=255.
  assert.notEqual(resolved.bytes.mono, 255);
  // No overlays: bytes pass through, alpha defaults opaque.
  const plain = siglusComposerResolveColor({color: {...ZERO_COLOR, mono: 7}});
  assert.equal(plain.bytes.mono, 7);
  assert.equal(plain.alphaByte, 255);
});

test('drawQuad applies ranged effects by (order, layer) into uColor0', () => {
  const {gl, comp} = makeComposer();
  const a = texRef(gl);
  const range = {startOrder: 2, startLayer: 0, endOrder: 2, endLayer: 9};
  comp.beginFrame(100, 50);
  comp.drawQuad({
    texture: a,
    corners: corners(0, 0, 10, 10),
    order: 2,
    layer: 9,
    rangedEffects: [{range, bytes: {...ZERO_COLOR, mono: 255}}],
  });
  comp.endFrame();
  assert.deepEqual(
    gl.draws[0].uniforms.uColor0,
    [1, 0, 0, 0],
    'in-range at the inclusive end layer',
  );
  comp.beginFrame(100, 50);
  comp.drawQuad({
    texture: a,
    corners: corners(0, 0, 10, 10),
    order: 2,
    layer: 10,
    rangedEffects: [{range, bytes: {...ZERO_COLOR, mono: 255}}],
  });
  comp.endFrame();
  assert.deepEqual(gl.draws.at(-1).uniforms.uColor0, [0, 0, 0, 0], 'past the end layer: no fold');
  comp.dispose();
  deleteCallerTextures(gl, a);
});

test('clip intersection combines edges like 0x6382c9 and detects emptiness', () => {
  assert.deepEqual(
    siglusComposerIntersectClip(
      {left: 0, top: 0, right: 100, bottom: 80},
      {left: 10, top: 20, right: 50, bottom: 200},
    ),
    {left: 10, top: 20, right: 50, bottom: 80},
  );
  assert.equal(siglusComposerIntersectClip(null, null), null);
  assert.deepEqual(siglusComposerIntersectClip({left: 1, top: 2, right: 3, bottom: 4}, null), {
    left: 1,
    top: 2,
    right: 3,
    bottom: 4,
  });
  assert.equal(siglusComposerClipEmpty({left: 10, top: 0, right: 10, bottom: 5}), true);
  assert.equal(siglusComposerClipEmpty({left: 10, top: 0, right: 11, bottom: 5}), false);
  const bytes = siglusComposerEffectBytes({
    x: 1,
    y: 2,
    z: 3,
    mono: 4,
    reverse: 5,
    bright: 6,
    dark: 7,
    colorR: 8,
    colorG: 9,
    colorB: 10,
    colorRate: 11,
    addR: 12,
    addG: 13,
    addB: 14,
    affectAll: false,
  });
  assert.deepEqual(
    {...bytes},
    {
      mono: 4,
      reverse: 5,
      bright: 6,
      dark: 7,
      colorR: 8,
      colorG: 9,
      colorB: 10,
      colorRate: 11,
      addR: 12,
      addG: 13,
      addB: 14,
    },
  );
});

// --- FBO groups ------------------------------------------------------------------

test('dst_clip group renders into a pooled FBO, composites fullscreen, and reuses the entry', () => {
  const {gl, comp} = makeComposer();
  const a = texRef(gl);
  const b = texRef(gl);
  const clip = {left: 10, top: 5, right: 90, bottom: 45};
  comp.beginFrame(100, 50);
  comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10)});
  comp.beginDstClipGroup(clip);
  assert.ok(
    gl.clears.some((c) => c.target !== null && c.color[3] === 0),
    'group cleared to transparent',
  );
  comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10)});
  comp.drawQuad({texture: a, corners: corners(20, 0, 10, 10)});
  comp.endDstClipGroup();
  comp.drawQuad({texture: b, corners: corners(0, 0, 10, 10)});
  comp.endFrame();

  assert.equal(comp.stats.fboCreated, 1);
  assert.equal(comp.stats.fboAcquired, 1);
  assert.equal(comp.stats.fboReleased, 1);
  assert.equal(comp.stats.fboInUse, 0);
  assert.equal(comp.stats.fboPooled, 1);
  assert.equal(comp.stats.flushByReason.clip, 1, 'group entry flushes the canvas batch');
  assert.equal(comp.stats.flushByReason.target, 2, 'group contents + composite flushes');
  assert.equal(comp.stats.batches, 4);
  assert.equal(gl.draws[0].target, null);
  const fbo = gl.created.framebuffer[0];
  assert.equal(gl.draws[1].target, fbo, 'group quads draw into the FBO');
  assert.deepEqual(
    gl.draws[1].scissor,
    [10, 50 - 45, 80, 40],
    'group scissor is the clip in GL coords',
  );
  const fboTexture = gl.draws[2].texture0;
  assert.ok(
    fboTexture && fboTexture !== a.texture && fboTexture !== b.texture,
    'composite samples the FBO texture',
  );
  assert.equal(gl.draws[2].target, null, 'composite draws to the canvas');
  const normal = SIGLUS_BLEND_GL_STATES.NORMAL;
  assert.deepEqual(
    gl.draws[2].blendFunc,
    [normal.srcRgb, normal.dstRgb, normal.srcAlpha, normal.dstAlpha],
    'composite is NORMAL',
  );
  assert.equal(gl.draws[3].texture0, b.texture);

  // Second group at the same size reuses the pooled entry.
  comp.beginFrame(100, 50);
  comp.beginDstClipGroup(clip);
  comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10)});
  comp.endDstClipGroup();
  comp.endFrame();
  assert.equal(comp.stats.fboCreated, 1, 'no new FBO allocated');
  assert.equal(comp.stats.fboAcquired, 2);
  assert.equal(comp.stats.fboReleased, 2);
  comp.dispose();
  deleteCallerTextures(gl, a, b);
  assertComposerZeroLeak(gl);
});

test('nested dst_clip groups hold two FBOs at once and unwind LIFO', () => {
  const {gl, comp} = makeComposer();
  const a = texRef(gl);
  comp.beginFrame(100, 50);
  comp.beginDstClipGroup({left: 0, top: 0, right: 80, bottom: 40});
  comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10)});
  comp.beginDstClipGroup({left: 10, top: 10, right: 50, bottom: 30});
  comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10)});
  comp.endDstClipGroup();
  comp.endDstClipGroup();
  comp.endFrame();
  assert.equal(comp.stats.fboCreated, 2);
  assert.equal(comp.stats.fboPooled, 2);
  assert.equal(comp.stats.fboInUse, 0);
  const [outerFbo, innerFbo] = gl.created.framebuffer;
  assert.equal(gl.draws[0].target, outerFbo);
  assert.equal(gl.draws[1].target, innerFbo);
  assert.deepEqual(
    gl.draws[1].scissor,
    [10, 50 - 30, 40, 20],
    'inner clip intersects outer context',
  );
  assert.equal(gl.draws[2].target, outerFbo, 'inner composite lands in the outer FBO');
  assert.equal(gl.draws[3].target, null, 'outer composite lands on the canvas');
  comp.dispose();
  deleteCallerTextures(gl, a);
  assertComposerZeroLeak(gl);
});

test('incomplete FBO throws, cleans its allocations, and the frame still ends', () => {
  const {gl, comp} = makeComposer();
  gl.incompleteFbo = true;
  const a = texRef(gl);
  comp.beginFrame(100, 50);
  assert.throws(
    () => comp.beginDstClipGroup({left: 0, top: 0, right: 50, bottom: 40}),
    /incomplete/,
  );
  assert.equal(gl.created.framebuffer.length, gl.deleted.framebuffer.length, 'failed FBO deleted');
  assert.equal(comp.stats.fboInUse, 0);
  assert.equal(comp.stats.fboCreated, 0);
  gl.incompleteFbo = false;
  comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10)});
  comp.endFrame();
  assert.equal(gl.draws.length, 1);
  comp.dispose();
  deleteCallerTextures(gl, a);
  assertComposerZeroLeak(gl);
});

test('endFrame refuses while a group is open; group can then be closed normally', () => {
  const {gl, comp} = makeComposer();
  const a = texRef(gl);
  comp.beginFrame(100, 50);
  comp.beginDstClipGroup({left: 0, top: 0, right: 50, bottom: 40});
  assert.throws(() => comp.endFrame(), /dst_clip group/);
  comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10)});
  comp.endDstClipGroup();
  comp.endFrame();
  assert.equal(gl.draws.length, 2, 'group quad + composite');
  assert.throws(() => comp.endDstClipGroup(), /no open dst_clip group/);
  comp.dispose();
  deleteCallerTextures(gl, a);
});

// --- Weather ---------------------------------------------------------------------

test('weather particles batch per cut, bake translate/scale, and encode opacity as vertex alpha', () => {
  const {gl, comp} = makeComposer();
  const cut0 = {...texRef(gl, 20, 10), x: 5, y: 5, centerX: 0, centerY: 0};
  const cut1 = {...texRef(gl, 20, 10), x: 5, y: 5, centerX: 0, centerY: 0};
  const byCut = {0: cut0, 1: cut1};
  comp.beginFrame(100, 50);
  comp.drawWeatherParticles({
    weather: {
      mode: 0,
      elapsed: 100,
      particles: [
        {x: -10, y: 5, scaleX: 1, scaleY: 2, opacity: 0.5, cut: 0},
        {x: 30, y: 5, scaleX: 1, scaleY: 1, opacity: 1, cut: 0},
        {x: 60, y: 5, scaleX: 1, scaleY: 1, opacity: 0, cut: 1},
        {x: 60, y: 5, scaleX: 1, scaleY: 1, opacity: 1, cut: 1},
      ],
    },
    stageWidth: 100,
    stageHeight: 50,
    textureForCut: (cut) => byCut[cut],
  });
  comp.endFrame();
  // cut0 batch (2 quads) then texture flush to cut1 (1 quad); opacity-0 particle skipped.
  assert.equal(comp.stats.quadsSubmitted, 3);
  assert.equal(comp.stats.flushByReason.texture, 1);
  assert.deepEqual(
    gl.draws.map((d) => d.count),
    [12, 6],
  );
  assert.equal(gl.draws[0].texture0, cut0.texture);
  assert.equal(gl.draws[1].texture0, cut1.texture);
  const floats = gl.bufferSubDatas[0].floats;
  // Particle 1: TL = (-10 + 5*1, 5 + 5*2) = (-5, 15); BR = (-5+20, 15+20) = (15, 35).
  assert.deepEqual([...floats.subarray(0, 2)], [-5, 15]);
  assert.deepEqual([...floats.subarray(16, 18)], [15, 35]);
  assert.equal(floats[7], 0.5, 'vertex alpha carries particle opacity');
  comp.dispose();
  deleteCallerTextures(gl, cut0, cut1);
});

test('mode-1 weather wraps straddling particles with shifted copies', () => {
  const {gl, comp} = makeComposer();
  const cut0 = {...texRef(gl, 20, 10), x: 0, y: 0, centerX: 0, centerY: 0};
  comp.beginFrame(100, 50);
  comp.drawWeatherParticles({
    weather: {
      mode: 1,
      elapsed: 0,
      particles: [
        {x: -5, y: 10, scaleX: 1, scaleY: 1, opacity: 1, cut: 0}, // crosses left edge
        {x: 90, y: 45, scaleX: 1, scaleY: 1, opacity: 1, cut: 0}, // crosses right + bottom
      ],
    },
    stageWidth: 100,
    stageHeight: 50,
    textureForCut: () => cut0,
  });
  comp.endFrame();
  // 2 + 4 (both axes wrap) = 6 quads, one batch.
  assert.equal(comp.stats.quadsSubmitted, 6);
  assert.equal(gl.draws.length, 1);
  assert.equal(gl.draws[0].count, 36);
  const floats = gl.bufferSubDatas[0].floats;
  // Second copy of particle 1 is shifted +stageWidth: TL x = 95.
  assert.equal(floats[4 * 8], 95);
  comp.dispose();
  deleteCallerTextures(gl, cut0);
});

// --- Scene rendering -------------------------------------------------------------

test('renderScene walks the tree: FBO group, folded effects, rect, missing texture, invisible skip', () => {
  const {gl, comp} = makeComposer();
  const texA = texRef(gl);
  const texB = texRef(gl);
  const texC = texRef(gl);
  const texD = texRef(gl);
  const white = gl.created.texture[0];
  const childB = makeQuad({name: 'child', corners: corners(0, 0, 10, 10)});
  const parent = makeQuad({
    name: 'parent',
    corners: corners(0, 0, 10, 10),
    blend: 1,
    clip: {enabled: true, left: 0, top: 0, right: 80, bottom: 40},
    effect: {
      x: 0,
      y: 0,
      z: 0,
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
      affectAll: false,
    },
    children: [childB],
  });
  const rectQuad = makeQuad({
    name: 'rect',
    corners: corners(5, 5, 20, 10),
    rect: {left: 5, top: 5, right: 25, bottom: 15, r: 10, g: 20, b: 30, a: 255},
  });
  const invisible = makeQuad({
    name: 'hidden',
    visible: false,
    corners: corners(0, 0, 10, 10),
    children: [makeQuad({name: 'hidden-child', corners: corners(0, 0, 10, 10)})],
  });
  const missingParent = makeQuad({
    name: 'missing',
    corners: corners(0, 0, 10, 10),
    children: [makeQuad({name: 'orphan', corners: corners(30, 0, 10, 10)})],
  });
  const scene = {
    now: 0,
    width: 100,
    height: 50,
    quads: [parent, rectQuad, invisible, missingParent],
    effect: {
      x: 0,
      y: 0,
      z: 0,
      mono: 0,
      reverse: 0,
      bright: 51,
      dark: 0,
      colorR: 0,
      colorG: 0,
      colorB: 0,
      colorRate: 0,
      addR: 0,
      addG: 0,
      addB: 0,
      affectAll: true,
    },
    stageEffects: [],
    quake: {dx: 0, dy: 0, zoomPermille: 1000, active: false},
  };
  const byName = {parent: texA, child: texB, hidden: texC, 'hidden-child': texC, orphan: texD};
  comp.renderScene(scene, {textureForQuad: (quad) => byName[quad.name]});
  // Draws: parent (ADD, in FBO), child (NORMAL, in FBO), composite, rect (white), orphan.
  assert.equal(gl.draws.length, 5, `expected 5 draws, got ${gl.draws.length}`);
  assert.equal(gl.draws[0].texture0, texA.texture);
  assert.equal(gl.draws[1].texture0, texB.texture);
  assert.equal(gl.draws[0].target, gl.created.framebuffer[0]);
  assert.equal(gl.draws[1].target, gl.created.framebuffer[0]);
  assert.equal(gl.draws[2].target, null);
  assert.notEqual(gl.draws[2].texture0, texA.texture);
  assert.equal(gl.draws[3].texture0, white, 'rect quad uses the white texture');
  assert.equal(gl.draws[4].texture0, texD.texture, 'child of a missing texture still draws');
  // Effect fold: parent mono 128 from its effect, bright 51/255 from the screen effect.
  assert.deepEqual(gl.draws[0].uniforms.uColor0, [128 / 255, 0, 51 / 255, 0]);
  // Child: screen effect only.
  assert.deepEqual(gl.draws[1].uniforms.uColor0, [0, 0, 51 / 255, 0]);
  // Parent blend ADD inside the group.
  const add = SIGLUS_BLEND_GL_STATES.ADD;
  assert.deepEqual(gl.draws[0].blendFunc, [add.srcRgb, add.dstRgb, add.srcAlpha, add.dstAlpha]);
  // The invisible subtree drew nothing (texC never bound).
  assert.ok(gl.draws.every((d) => d.texture0 !== texC.texture));
  assert.equal(comp.stats.frames, 1);
  // Screen effect can be suppressed.
  gl.draws.length = 0;
  comp.renderScene(scene, {textureForQuad: (quad) => byName[quad.name]}, {screenEffect: false});
  assert.deepEqual(gl.draws[1].uniforms.uColor0, [0, 0, 0, 0]);
  comp.dispose();
  deleteCallerTextures(gl, texA, texB, texC, texD);
  assertComposerZeroLeak(gl);
});

test('renderScene resolves masks and tonecurves and computes flat corners when absent', () => {
  const {gl, comp} = makeComposer();
  const texA = texRef(gl);
  const maskTex = texRef(gl, 60, 80);
  const toneTex = texRef(gl, 256, 1);
  const quad = makeQuad({
    name: 'masked',
    placedX: 0,
    placedY: 0,
    width: 30,
    height: 40,
    tonecurveNo: 2,
    mask: {slot: 1, x: 0, y: 0},
  });
  const scene = {
    now: 0,
    width: 100,
    height: 50,
    quads: [quad],
    stageEffects: [],
    quake: {dx: 0, dy: 0, zoomPermille: 1000, active: false},
  };
  comp.renderScene(scene, {
    textureForQuad: () => texA,
    maskForQuad: () => maskTex,
    toneForQuad: () => ({...toneTex, monochrome: 0.5}),
  });
  assert.equal(gl.draws.length, 1);
  assert.equal(gl.draws[0].texture1, maskTex.texture);
  assert.deepEqual(gl.draws[0].uniforms.uMaskUvScale, [30 / 60, 40 / 80]);
  // Normalized so a -0 from the negated zero offset compares equal to 0.
  assert.deepEqual(
    gl.draws[0].uniforms.uMaskUvOffset.map((v) => (v === 0 ? 0 : v)),
    [0, 0],
  );
  assert.equal(gl.draws[0].uniforms.uToneEnabled, 1);
  assert.equal(gl.draws[0].uniforms.uToneMono, 0.5);
  assert.equal(gl.draws[0].texture2, toneTex.texture);
  // Flat corners from placed/width/height: (0,0)-(30,40).
  const floats = gl.bufferSubDatas[0].floats;
  const plusZero = (values) => values.map((v) => (v === 0 ? 0 : v));
  assert.deepEqual(plusZero([...floats.subarray(0, 2)]), [0, 0]);
  assert.deepEqual(plusZero([...floats.subarray(16, 18)]), [30, 40]);
  comp.dispose();
  deleteCallerTextures(gl, texA, maskTex, toneTex);
});

test('renderScene FBO exhaustion unwinds cleanly and the next frame works', () => {
  const {gl, comp} = makeComposer({fboPoolSize: 1});
  const texA = texRef(gl);
  const inner = makeQuad({
    name: 'inner',
    corners: corners(0, 0, 10, 10),
    clip: {enabled: true, left: 0, top: 0, right: 50, bottom: 40},
    children: [makeQuad({name: 'leaf', corners: corners(0, 0, 5, 5)})],
  });
  const outer = makeQuad({
    name: 'outer',
    corners: corners(0, 0, 10, 10),
    clip: {enabled: true, left: 0, top: 0, right: 90, bottom: 45},
    children: [inner],
  });
  const scene = {
    now: 0,
    width: 100,
    height: 50,
    quads: [outer],
    stageEffects: [],
    quake: {dx: 0, dy: 0, zoomPermille: 1000, active: false},
  };
  assert.throws(() => comp.renderScene(scene, {textureForQuad: () => texA}), /FBO pool exhausted/);
  assert.equal(comp.stats.fboInUse, 0, 'pool entries released during unwind');
  // A subsequent ordinary frame renders fine.
  comp.beginFrame(100, 50);
  comp.drawQuad({texture: texA, corners: corners(0, 0, 10, 10)});
  comp.endFrame();
  assert.ok(gl.draws.length >= 1);
  comp.dispose();
  deleteCallerTextures(gl, texA);
  assertComposerZeroLeak(gl);
});

test('renderScene validates snapshot, resolvers and size; refuses nesting', () => {
  const {gl, comp} = makeComposer();
  const texA = texRef(gl);
  assert.throws(() => comp.renderScene(null, {textureForQuad: () => texA}), TypeError);
  assert.throws(() => comp.renderScene({quads: []}, null), TypeError);
  assert.throws(() => comp.renderScene({quads: []}, {textureForQuad: () => texA}), /stage size/);
  comp.beginFrame(100, 50);
  assert.throws(
    () => comp.renderScene({width: 100, height: 50, quads: []}, {textureForQuad: () => texA}),
    /cannot nest/,
  );
  comp.endFrame();
  comp.dispose();
  deleteCallerTextures(gl, texA);
});

// --- Lifecycle -------------------------------------------------------------------

test('frame lifecycle errors: draw outside frame, double begin, end without begin', () => {
  const {gl, comp} = makeComposer();
  const a = texRef(gl);
  const item = {texture: a, corners: corners(0, 0, 10, 10)};
  assert.throws(() => comp.drawQuad(item), /open frame/);
  assert.throws(() => comp.flush(), /open frame/);
  assert.throws(() => comp.endFrame(), /not open/);
  assert.throws(() => comp.beginFrame(0, 50), TypeError);
  assert.throws(() => comp.beginFrame(100.5, 50), TypeError);
  comp.beginFrame(100, 50);
  assert.throws(() => comp.beginFrame(100, 50), /already open/);
  // Item validation happens inside the frame.
  assert.throws(
    () => comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10).slice(0, 3)}),
    /4 corners/,
  );
  assert.throws(() => comp.drawQuad({corners: corners(0, 0, 10, 10)}), /texture or a fill/);
  assert.throws(
    () => comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10), blend: 'BOGUS'}),
    /unknown blend/,
  );
  assert.throws(
    () =>
      comp.drawQuad({
        texture: {texture: null, width: 1, height: 1},
        corners: corners(0, 0, 10, 10),
      }),
    TypeError,
  );
  assert.throws(
    () =>
      comp.drawQuad({
        texture: a,
        corners: [
          [0, 0],
          [1, Number.NaN],
          [1, 1],
          [0, 1],
        ],
      }),
    TypeError,
  );
  comp.endFrame();
  assert.throws(() => comp.drawQuad(item), /open frame/);
  comp.dispose();
  deleteCallerTextures(gl, a);
});

test('a fully clipped quad is submitted but never drawn; empty clip rects skip subtrees', () => {
  const {gl, comp} = makeComposer();
  const a = texRef(gl);
  comp.beginFrame(100, 50);
  comp.drawQuad({
    texture: a,
    corners: corners(0, 0, 10, 10),
    dstClip: {left: 0, top: 0, right: 0, bottom: 10},
  });
  comp.drawQuad({
    texture: a,
    corners: corners(0, 0, 10, 10),
    dstClip: {left: 200, top: 0, right: 300, bottom: 10},
  });
  comp.endFrame();
  assert.equal(comp.stats.quadsSubmitted, 2);
  assert.equal(comp.stats.quadsDrawn, 0);
  assert.equal(gl.draws.length, 0);
  comp.dispose();
  deleteCallerTextures(gl, a);
});

// --- Capture ---------------------------------------------------------------------

test('readPixels is GL bottom-up; snapshotPixels flips to top-down like the capture writer', () => {
  const {gl, comp} = makeComposer({}, {drawingBufferWidth: 4, drawingBufferHeight: 3});
  comp.beginFrame(4, 3);
  const raw = comp.readPixels();
  assert.equal(raw.length, 4 * 3 * 4);
  // GL row 0 is the bottom stage row: encoded G byte 0 there.
  assert.equal(raw[1], 0);
  assert.equal(raw[4 * 4 + 1], 1);
  const snapshot = comp.snapshotPixels();
  // Top-down first row is the GL top row (G = 2).
  assert.equal(snapshot[1], 2);
  assert.equal(snapshot[(3 - 1) * 4 * 4 + 1], 0);
  // Sub-rectangle reads honour the rectangle.
  const sub = comp.readPixels(1, 1, 2, 1);
  assert.deepEqual([...sub], [1, 1, 2, 255, 2, 1, 3, 255]);
  assert.throws(() => comp.readPixels(3, 0, 2, 1), TypeError);
  assert.throws(() => comp.readPixels(0, 0, 0, 1), TypeError);
  comp.endFrame();
  comp.dispose();
});

function makeMockCanvas(width = 0, height = 0) {
  const calls = [];
  const context2d = {
    createImageData(w, h) {
      return {width: w, height: h, data: new Uint8ClampedArray(w * h * 4)};
    },
    putImageData(imageData, x, y) {
      calls.push({imageData, x, y});
    },
  };
  const canvas = {
    width,
    height,
    getContext(type) {
      assert.equal(type, '2d');
      return context2d;
    },
  };
  return {canvas, calls, context2d};
}

test('captureCanvas copies the top-down snapshot into a 2D canvas (explicit and default)', () => {
  const {canvas, calls} = makeMockCanvas();
  const {gl, comp} = makeComposer({}, {drawingBufferWidth: 4, drawingBufferHeight: 3, canvas});
  comp.beginFrame(4, 3);
  const out = comp.captureCanvas();
  assert.equal(out, canvas, 'defaults to the GL canvas');
  assert.equal(canvas.width, 4);
  assert.equal(canvas.height, 3);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].x, 0);
  assert.equal(calls[0].y, 0);
  const data = calls[0].imageData.data;
  assert.equal(data[1], 2, 'top row first');
  assert.equal(data[(3 - 1) * 16 + 1], 0, 'bottom row last');

  const other = makeMockCanvas();
  comp.captureCanvas(other.canvas);
  assert.equal(other.calls.length, 1);
  assert.deepEqual([...other.calls[0].imageData.data], [...data]);
  comp.endFrame();
  comp.dispose();
});

test('captureCanvas without any canvas throws a TypeError', () => {
  const {comp} = makeComposer();
  assert.throws(() => comp.captureCanvas(), TypeError);
  assert.throws(() => comp.captureCanvas({width: 1, height: 1, getContext: () => null}), TypeError);
  comp.dispose();
});

// --- Dispose / context loss --------------------------------------------------------

test('dispose deletes every owned object exactly once, is idempotent and terminal', () => {
  const {gl, comp} = makeComposer();
  const a = texRef(gl);
  comp.beginFrame(100, 50);
  comp.beginDstClipGroup({left: 0, top: 0, right: 50, bottom: 40});
  comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10)});
  comp.endDstClipGroup();
  comp.endFrame();
  comp.dispose();
  assert.equal(gl.created.program.length, gl.deleted.program.length);
  assert.equal(gl.created.vao.length, gl.deleted.vao.length);
  assert.equal(gl.created.buffer.length, gl.deleted.buffer.length);
  assert.equal(gl.created.framebuffer.length, gl.deleted.framebuffer.length);
  // Caller texture untouched by composer dispose.
  assert.ok(gl.live.texture.has(a.texture));
  const snapshot = {...gl.deleted, program: [...gl.deleted.program]};
  comp.dispose();
  comp.dispose();
  assert.equal(
    gl.deleted.program.length,
    snapshot.program.length,
    'repeat dispose deletes nothing',
  );
  assertNoDoubleDeletes(gl);
  assert.equal(comp.isDisposed, true);
  assert.ok(comp.stats.frames >= 1, 'stats remain readable after dispose');
  assert.throws(() => comp.beginFrame(100, 50), /disposed/);
  assert.throws(() => comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10)}), /disposed/);
  assert.throws(() => comp.flush(), /disposed/);
  assert.throws(() => comp.readPixels(), /disposed/);
  deleteCallerTextures(gl, a);
  assertComposerZeroLeak(gl);
});

test('webglcontextlost prevents default, drops records without deletes, restored rebuilds lazily', () => {
  const target = new MockContextTarget();
  const gl = new MockGl();
  const comp = new SiglusWebGl2Compositor(gl, {contextTarget: target});
  assert.equal(target.listenerCount('webglcontextlost'), 1);
  assert.equal(target.listenerCount('webglcontextrestored'), 1);
  const a = texRef(gl);
  comp.beginFrame(100, 50);
  comp.beginDstClipGroup({left: 0, top: 0, right: 50, bottom: 40});
  comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10)});
  const createdBefore = {
    program: gl.created.program.length,
    vao: gl.created.vao.length,
    buffer: gl.created.buffer.length,
    texture: gl.created.texture.length,
    framebuffer: gl.created.framebuffer.length,
  };
  gl.contextLostFlag = true;
  target.dispatch('webglcontextlost');
  assert.equal(target.prevented, 1, 'lost event prevented so restore can happen');
  assert.equal(comp.contextLost, true);
  // Zero GL deletes during invalidation: GPU objects are already gone.
  assert.equal(gl.deleted.program.length, 0);
  assert.equal(gl.deleted.vao.length, 0);
  assert.equal(gl.deleted.buffer.length, 0);
  assert.equal(gl.deleted.framebuffer.length, 0);
  assert.equal(comp.stats.fboInUse, 0);
  assert.equal(comp.stats.fboPooled, 0);
  assert.throws(() => comp.beginFrame(100, 50), /context is lost/);
  assert.throws(
    () => comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10)}),
    /context is lost|open frame/,
  );

  gl.contextLostFlag = false;
  target.dispatch('webglcontextrestored');
  assert.equal(comp.contextLost, false);
  comp.beginFrame(100, 50);
  comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10)});
  comp.endFrame();
  assert.equal(gl.draws.length, 1, 'frame renders after restore');
  assert.equal(gl.created.program.length, createdBefore.program + 1, 'program rebuilt');
  assert.equal(gl.created.vao.length, createdBefore.vao + 1, 'VAO rebuilt');

  comp.dispose();
  assert.equal(target.listenerCount('webglcontextlost'), 0, 'dispose detaches listeners');
  assert.equal(target.listenerCount('webglcontextrestored'), 0);
  // Only the rebuilt program was ever deleted; the lost generation was not.
  assert.equal(gl.deleted.program.length, 1);
  assert.deepEqual(gl.deleted.program, [gl.created.program[1]]);
  target.dispatch('webglcontextlost');
  assert.equal(target.prevented, 1, 'no listener remains after dispose');
  deleteCallerTextures(gl, a);
  assertNoDoubleDeletes(gl);
});

test('lazy isContextLost detection invalidates an external texture cache', () => {
  const gl = new MockGl();
  const cache = new SiglusTextureCache(gl);
  cache.upload('sprite', 'graphic', {width: 2, height: 2, data: new Uint8Array(16)});
  const comp = new SiglusWebGl2Compositor(gl, {textureCache: cache});
  const handle = cache.get('sprite');
  assert.ok(handle);
  gl.contextLostFlag = true;
  assert.throws(() => comp.beginFrame(100, 50), /context is lost/);
  assert.equal(cache.stats.entries, 0, 'cache records dropped without GL deletes');
  assert.ok(!gl.deleted.texture.includes(handle.texture));
  gl.contextLostFlag = false;
  comp.handleContextRestored();
  comp.beginFrame(100, 50);
  comp.endFrame();
  // The cache lazily recovers on its next upload; the pre-loss handle is
  // already forgotten, so only the post-restore texture is deleted later.
  const handle2 = cache.upload('sprite2', 'graphic', {
    width: 2,
    height: 2,
    data: new Uint8Array(16),
  });
  comp.dispose();
  // Composer dispose does not dispose the external cache.
  assert.ok(gl.live.texture.has(handle2.texture), 'cache texture survives composer dispose');
  cache.dispose();
  assert.ok(gl.deleted.texture.includes(handle2.texture), 'cache dispose deletes its live texture');
  assert.ok(
    !gl.deleted.texture.includes(handle.texture),
    'pre-loss texture was dropped, not deleted',
  );
  assertNoDoubleDeletes(gl);
});

test('dispose on a lost context drops records without GL deletes', () => {
  const target = new MockContextTarget();
  const gl = new MockGl();
  const comp = new SiglusWebGl2Compositor(gl, {contextTarget: target});
  comp.beginFrame(100, 50);
  gl.contextLostFlag = true;
  target.dispatch('webglcontextlost');
  comp.dispose();
  assert.equal(gl.deleted.program.length, 0);
  assert.equal(gl.deleted.vao.length, 0);
  assert.equal(gl.deleted.buffer.length, 0);
  comp.dispose();
  assert.equal(gl.deleted.program.length, 0);
});

test('manual invalidateAll with a live context recovers lazily on the next frame', () => {
  const {gl, comp} = makeComposer();
  const a = texRef(gl);
  comp.invalidateAll();
  assert.equal(comp.contextLost, true);
  assert.equal(gl.deleted.program.length, 0);
  comp.beginFrame(100, 50);
  assert.equal(comp.contextLost, false, 'stale lost flag cleared by the live-context check');
  comp.drawQuad({texture: a, corners: corners(0, 0, 10, 10)});
  comp.endFrame();
  assert.equal(gl.draws.length, 1);
  assert.equal(gl.created.program.length, 2, 'resources rebuilt after manual invalidation');
  comp.dispose();
  deleteCallerTextures(gl, a);
  assertNoDoubleDeletes(gl);
});

test('texture-cache handles drive quads directly (cache/composer integration)', () => {
  const gl = new MockGl();
  const cache = new SiglusTextureCache(gl);
  const comp = new SiglusWebGl2Compositor(gl, {textureCache: cache});
  const handle = cache.upload('bg', 'graphic', {
    width: 8,
    height: 8,
    data: new Uint8Array(8 * 8 * 4).fill(200),
  });
  comp.beginFrame(100, 50);
  comp.drawQuad({texture: handle, corners: corners(0, 0, 40, 40)});
  comp.endFrame();
  assert.equal(gl.draws[0].texture0, handle.texture);
  comp.dispose();
  cache.dispose();
  assertComposerZeroLeak(gl);
});
