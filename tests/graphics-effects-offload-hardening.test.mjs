import test from 'node:test';
import assert from 'node:assert/strict';
import {AlphaMaskTarget} from '../dist/graphics/alpha-mask.js';
import {
  bgraLuminanceMask,
  allocateBgraTarget,
  bgraDisplayFrame,
  cloneBgraTarget,
  transitionBgra,
  blendBgra,
  tableBlendBgra,
  bilinearBgra,
  lanczosBgra,
  rebindBgraSource,
} from '../dist/graphics/bgra-effects-wasm.js';
import {LinearRgbWasm} from '../dist/graphics/linear-rgb-wasm.js';
import {
  CanvasFramePresenter,
  invalidateCanvasFrame,
} from '../dist/graphics/canvas-frame-presenter.js';

function withGlobal(t, key, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, {configurable: true, writable: true, value});
  t.after(() => {
    if (original) Object.defineProperty(globalThis, key, original);
    else delete globalThis[key];
  });
}

const pattern = (length, seed = 1) =>
  Uint8Array.from({length}, (_, i) => (Math.imul(i + seed, 131) ^ (i >>> 3)) & 255);

function assertBytesEqual(actual, expected, message = 'byte buffers differ') {
  assert.equal(actual.length, expected.length, `${message}: length`);
  for (let i = 0; i < actual.length; i++)
    if (actual[i] !== expected[i])
      assert.fail(`${message}: byte ${i} is ${actual[i]}, expected ${expected[i]}`);
}

// ---------------------------------------------------------------------------
// Alpha mask target: fake DOM + WebGL, no browser involved.

function installMaskDocument(t, maxTexture = 32) {
  const states = [];
  const canvases = [];
  const constant = (state, name) => {
    if (!state.constants.has(name)) state.constants.set(name, 0x9000 + state.constants.size);
    return state.constants.get(name);
  };
  const createGl = (state) => {
    let gl;
    const tex = (name) => constant(state, name);
    gl = new Proxy(
      {},
      {
        get(_, key) {
          if (typeof key !== 'string') return undefined;
          if (/^[A-Z0-9_]+$/.test(key)) return tex(key);
          switch (key) {
            case 'getParameter':
              return (parameter) => {
                if (parameter === tex('MAX_TEXTURE_SIZE')) return maxTexture;
                if (parameter === tex('MAX_VIEWPORT_DIMS'))
                  return new Int32Array([maxTexture, maxTexture]);
                return 0;
              };
            case 'getShaderParameter':
            case 'getProgramParameter':
              return () => true;
            case 'getShaderInfoLog':
            case 'getProgramInfoLog':
              return () => null;
            case 'createShader':
              return () => ({id: ++state.objects});
            case 'createProgram':
              return () => ({id: ++state.objects});
            case 'createBuffer':
              return () => ({id: ++state.objects});
            case 'createTexture':
              return () => ({id: ++state.objects});
            case 'getAttribLocation':
              return () => 0;
            case 'getUniformLocation':
              return (_program, name) => ({name});
            case 'getError':
              return () => {
                const error = state.glError || tex('NO_ERROR');
                state.glError = 0;
                return error;
              };
            case 'texImage2D':
              return (...args) => {
                state.uploads.push({
                  width: args[3],
                  height: args[4],
                  pixels: args[8],
                  length: args[8]?.length,
                });
              };
            case 'uniform1i':
            case 'uniform4f':
            case 'uniform2f':
            case 'uniform1f':
            case 'uniform3f':
              return (location, ...values) => {
                state.uniforms[location.name] = values;
              };
            case 'drawArrays':
              return () => {
                state.draws++;
              };
            case 'clear':
              return () => {
                state.clears++;
              };
            case 'deleteTexture':
              return () => {
                state.deletedTextures++;
              };
            case 'deleteBuffer':
              return () => {
                state.deletedBuffers++;
              };
            case 'deleteProgram':
              return () => {
                state.deletedPrograms++;
              };
            case 'getExtension':
              return (name) =>
                name === 'WEBGL_lose_context'
                  ? {
                      loseContext() {
                        state.lost++;
                      },
                    }
                  : null;
            default:
              return () => {};
          }
        },
      },
    );
    return gl;
  };
  const document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      const state = {
        width: 0,
        height: 0,
        constants: new Map(),
        objects: 0,
        uploads: [],
        draws: 0,
        clears: 0,
        uniforms: {},
        glError: 0,
        deletedTextures: 0,
        deletedBuffers: 0,
        deletedPrograms: 0,
        lost: 0,
        pageCopies: 0,
        gl: null,
      };
      const canvas = {
        width: 0,
        height: 0,
        getContext(mode) {
          if (mode === 'webgl') return (state.gl ??= createGl(state));
          if (mode === '2d')
            return (state.ctx ??= {
              globalCompositeOperation: '',
              drawImage() {
                state.pageCopies++;
              },
            });
          return null;
        },
      };
      Object.defineProperty(canvas, 'width', {
        get: () => state.width,
        set: (value) => {
          state.width = value;
        },
      });
      Object.defineProperty(canvas, 'height', {
        get: () => state.height,
        set: (value) => {
          state.height = value;
        },
      });
      state.canvas = canvas;
      states.push(state);
      canvases.push(canvas);
      return canvas;
    },
  };
  withGlobal(t, 'document', document);
  return {states, canvases};
}

const pixelImage = (width, height, extra = 0, seed = 1) => ({
  width,
  height,
  pixels: pattern(width * height * 4 + extra, seed),
});
const maskSettings = (source = {x: 0, y: 0, width: 1, height: 1}, extra = {}) => ({
  texture: 0,
  source,
  scale: 1,
  bias: 0,
  ...extra,
});

test('alpha-mask rejects invalid dimensions, buffers, rectangles and threshold parameters before touching WebGL', (t) => {
  const {states} = installMaskDocument(t, 32);
  const target = new AlphaMaskTarget();
  const main = states[0];
  const image = pixelImage(4, 4),
    maskImage = pixelImage(2, 2);
  const source = {x: 0, y: 0, width: 4, height: 4},
    maskSource = {x: 0, y: 0, width: 2, height: 2},
    mask = maskSettings(maskSource);

  for (const [width, height] of [
    [0, 1],
    [-1, 2],
    [NaN, 2],
    [2, Infinity],
    [1.5, 0.5],
    [33, 2],
  ])
    assert.throws(
      () => target.render(image, source, maskImage, mask, width, height, 0x112233),
      /Invalid alpha-mask output dimensions/,
    );

  for (const badImage of [
    {width: 0, height: 4, pixels: new Uint8Array(0)},
    {width: -2, height: 2, pixels: new Uint8Array(16)},
    {width: NaN, height: 2, pixels: new Uint8Array(16)},
    {width: 2.5, height: 2, pixels: new Uint8Array(20)},
    {width: 4, height: 4, pixels: new Uint8Array(4 * 4 * 4 - 1)},
    {width: 33, height: 1, pixels: new Uint8Array(33 * 4)},
  ]) {
    assert.throws(
      () => target.render(badImage, source, maskImage, mask, 2, 2, 0x112233),
      /alpha-mask|Alpha-mask|Mask atlas/,
    );
    assert.throws(
      () =>
        target.render(image, source, badImage, maskSettings({x: 0, y: 0, width: 1, height: 1}), 2, 2, 0),
      /alpha-mask|Alpha-mask|Mask atlas/,
    );
  }

  for (const badSource of [
    {x: -1, y: 0, width: 2, height: 2},
    {x: 0, y: -1, width: 2, height: 2},
    {x: 0, y: 0, width: 0, height: 2},
    {x: 0, y: 0, width: 2, height: -1},
    {x: 3, y: 0, width: 2, height: 2},
    {x: 0, y: 3, width: 2, height: 2},
    {x: NaN, y: 0, width: 2, height: 2},
    {x: 0, y: Infinity, width: 2, height: 2},
  ])
    assert.throws(
      () => target.render(image, badSource, maskImage, mask, 4, 4, 0),
      /alpha-mask source rectangle|Alpha-mask source rectangle/,
    );

  for (const badMask of [
    maskSettings(maskSource, {scale: NaN}),
    maskSettings(maskSource, {scale: Infinity}),
    maskSettings(maskSource, {bias: NaN}),
    maskSettings(maskSource, {bias: -Infinity}),
  ])
    assert.throws(
      () => target.render(image, source, maskImage, badMask, 4, 4, 0),
      /Invalid alpha-mask threshold/,
    );

  for (const color of [NaN, Infinity, -Infinity])
    assert.throws(
      () => target.render(image, source, maskImage, mask, 4, 4, color),
      /Invalid alpha-mask tint/,
    );

  assert.equal(main.draws, 0);
  assert.equal(main.uploads.length, 0);
  assert.equal(target.canvas.width, 0);
  assert.equal(target.canvas.height, 0);

  const oversized = pixelImage(4, 4, 8);
  target.render(oversized, source, maskImage, mask, 2.2, 1.2, 0x336699);
  assert.equal(target.canvas.width, 3);
  assert.equal(target.canvas.height, 2);
  assert.equal(main.draws, 1);
  assert.equal(main.uploads.length, 2);
  assert.equal(main.uploads[0].length, 4 * 4 * 4);
  assert.deepEqual(main.uniforms.threshold, [1, 0]);
  assert.deepEqual(main.uniforms.colorRect, [0, 0, 1, 1]);
});

test('alpha-mask batches validate every request before painting and canBatch agrees with tile limits', (t) => {
  const {states} = installMaskDocument(t, 32);
  const target = new AlphaMaskTarget();
  const main = states[0];
  const request = (width, height, seed = 1, extra = {}) => ({
    image: pixelImage(width, height, 0, seed),
    source: {x: 0, y: 0, width, height},
    maskImage: pixelImage(1, 1, 0, seed + 1),
    mask: maskSettings({x: 0, y: 0, width: 1, height: 1}, extra),
    width,
    height,
    color: 0xabcdef,
  });

  assert.equal(
    target.canBatch([
      request(4, 4),
      request(4, 4),
    ]),
    true,
  );
  for (const width of [0, -1, 0.5, NaN, Infinity, 31, 40]) {
    const second = request(4, 4);
    second.width = width;
    assert.equal(target.canBatch([request(4, 4), second]), false);
  }
  assert.equal(target.canBatch([request(4, 4)]), false);

  const results = target.renderBatch([request(30, 10, 1), request(30, 20, 2)]);
  assert.equal(results.length, 2);
  assert.deepEqual(results[0].source, {x: 1, y: 1, width: 30, height: 10});
  assert.deepEqual(results[1].source, {x: 1, y: 1, width: 30, height: 20});
  assert.notEqual(results[0].canvas, results[1].canvas);
  assert.equal(results[0].canvas.width, 32);
  assert.equal(results[0].canvas.height, 12);
  assert.equal(results[1].canvas.width, 32);
  assert.equal(results[1].canvas.height, 22);
  assert.equal(main.draws, 2);
  assert.equal(states.length, 3);

  const draws = main.draws,
    uploads = main.uploads.length;
  assert.throws(
    () => target.renderBatch([request(4, 4, 3), request(4, 4, 4, {scale: NaN})]),
    /Invalid alpha-mask threshold/,
  );
  assert.throws(
    () => target.renderBatch([request(4, 4, 3), {...request(4, 4, 4), width: 0}]),
    /Invalid alpha-mask output dimensions/,
  );
  assert.equal(main.draws, draws);
  assert.equal(main.uploads.length, uploads);
  assert.deepEqual(target.renderBatch([]), []);
});

test('alpha-mask dispose is idempotent and rejects later rendering', (t) => {
  const {states} = installMaskDocument(t, 32);
  const target = new AlphaMaskTarget();
  const main = states[0];
  const image = pixelImage(4, 4),
    source = {x: 0, y: 0, width: 4, height: 4};
  target.render(image, source, pixelImage(1, 1), maskSettings(), 4, 4, 0);
  assert.equal(main.uploads.length, 2);
  target.dispose();
  target.dispose();
  assert.equal(main.deletedTextures, 2);
  assert.equal(main.deletedBuffers, 1);
  assert.equal(main.deletedPrograms, 1);
  assert.equal(main.lost, 1);
  assert.equal(target.canvas.width, 0);
  assert.equal(target.canvas.height, 0);
  assert.throws(() => target.render(image, source, pixelImage(1, 1), maskSettings(), 4, 4, 0), /disposed/);
  target.invalidate(image);
});

// ---------------------------------------------------------------------------
// BGRA effects WASM wrappers.

test('bgra luminance mask rejects mismatched buffers and matches integer luminance with reversal', () => {
  const size = 65537;
  const bgra = pattern(size * 4, 5);
  const output = new Uint8Array(size);
  assert.equal(bgraLuminanceMask(bgra, output, false), true);
  const expected = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    const b = bgra[i * 4],
      g = bgra[i * 4 + 1],
      r = bgra[i * 4 + 2];
    expected[i] = Math.floor((299 * r + 587 * g + 114 * b) / 1000);
  }
  assertBytesEqual(output, expected, 'luminance');

  const reversed = new Uint8Array(size);
  assert.equal(bgraLuminanceMask(bgra, reversed, true), true);
  assertBytesEqual(
    reversed,
    expected.map((value) => 255 - value),
    'reversed luminance',
  );
  assert.equal(bgraLuminanceMask(bgra.subarray(0, size * 4 - 1), new Uint8Array(size), false), false);
  assert.equal(bgraLuminanceMask(bgra, new Uint8Array(size - 2), false), false);
  const shared = new Uint8Array(size * 5);
  assert.equal(bgraLuminanceMask(shared, shared.subarray(0, size), false), false);
});

test('bgra resident targets reject invalid dimensions and update reconstructs damaged rows', () => {
  const width = 256,
    height = 256,
    length = width * height * 4;
  for (const invalid of [-1, 0, 1, length - 1, 16 * 1024 * 1024 + 1, NaN, Infinity, 1.5])
    assert.equal(allocateBgraTarget(invalid), null);
  const target = allocateBgraTarget(length);
  assert.ok(target);
  assert.equal(bgraDisplayFrame(target, -width, -height), null);
  assert.equal(bgraDisplayFrame(target, 0, height), null);
  assert.equal(bgraDisplayFrame(target, width, 0), null);
  assert.equal(bgraDisplayFrame(target, 1.5, height), null);
  assert.equal(bgraDisplayFrame(target, width, NaN), null);
  assert.equal(bgraDisplayFrame(target, width, 65536), null);
  assert.equal(bgraDisplayFrame(new Uint8Array(length), width, height), null);

  const display = bgraDisplayFrame(target, width, height);
  assert.ok(display);
  const setPixel = (x, y, b, g, r, a) =>
    target.set([b, g, r, a], (y * width + x) * 4);
  setPixel(1, 1, 10, 20, 30, 40);
  setPixel(2, 1, 50, 60, 70, 80);
  for (const bad of [
    [0, 0, 0, 1],
    [0, 0, 1, 0],
    [-1, 0, 1, 1],
    [0, -1, 1, 1],
    [0, 0, width + 1, 1],
    [0, 0, 1, height + 1],
    [width, 0, 1, 1],
    [NaN, 0, 1, 1],
    [0, NaN, 1, 1],
    [0, 0, 1.5, 1],
    [0, 0, 1, Infinity],
  ])
    assert.equal(display.update(...bad), 0);
  assert.ok(display.pixels.every((value) => value === 0));

  assert.equal(display.update(1, 1, 2, 1), 1 | (1 << 16));
  const offset = (1 * width + 1) * 4;
  assert.deepEqual(
    [...display.pixels.subarray(offset, offset + 8)],
    [30, 20, 10, 255, 70, 60, 50, 255],
  );
  assert.equal(display.update(1, 1, 2, 1), 0);
  target[(1 * width + 2) * 4] = 99;
  assert.equal(display.update(1, 1, 2, 1), 1 | (1 << 16));
  assert.equal(display.pixels[offset + 4 + 2], 99);
});

test('cloneBgraTarget preserves in-bounds resident copies and mirrors slice semantics out of bounds', () => {
  const width = 256,
    height = 256,
    length = width * height * 4;
  const target = allocateBgraTarget(length);
  assert.ok(target);
  target.set(pattern(length, 11));
  const full = cloneBgraTarget(target, 0, length);
  assert.deepEqual(full, target.slice(0, length));
  assert.ok(bgraDisplayFrame(full, width, height));
  const shifted = cloneBgraTarget(target, 16, length - 32);
  assert.deepEqual(shifted, target.slice(16, length - 16));
  const small = cloneBgraTarget(target, 32, 64);
  assert.deepEqual(small, target.slice(32, 96));
  for (const [offset, size] of [
    [-16, 64],
    [0, 0],
    [0, -4],
    [length - 8, 64],
    [1.5, 64],
    [0, 1.5],
    [length + 1, 4],
  ])
    assert.deepEqual(cloneBgraTarget(target, offset, size), target.slice(offset, offset + size));
  const plain = pattern(16);
  assert.deepEqual(cloneBgraTarget(plain, 4, 8), plain.slice(4, 12));
});

test('transitionBgra validates dimensions, weights, strides and aliasing', () => {
  const width = 256,
    height = 256,
    stride = (width + 1) * 4,
    length = stride * height;
  const first = new Uint8Array(length),
    second = new Uint8Array(length),
    target = new Uint8Array(length);
  const region = (bytes) => ({bytes, offset: 4, stride});
  assert.equal(
    transitionBgra(region(first), region(second), region(target), width, height, 128, true),
    true,
  );
  for (const [w, h] of [
    [0, 1],
    [-1, 1],
    [NaN, 1],
    [1, 0],
    [1, -1],
    [1, NaN],
    [1.5, 1],
    [128, 128],
  ])
    assert.equal(
      transitionBgra(region(first), region(second), region(target), w, h, 128, true),
      false,
    );
  for (const weight of [NaN, Infinity, 0, 257, 1.5, -1])
    assert.equal(
      transitionBgra(region(first), region(second), region(target), width, height, weight, true),
      false,
    );
  assert.equal(
    transitionBgra(
      region(first),
      region(second),
      {bytes: first, offset: 4, stride},
      width,
      height,
      128,
      true,
    ),
    false,
  );
  for (const bad of [
    {bytes: first, offset: -4, stride},
    {bytes: first, offset: 4, stride: width * 4 - 4},
    {bytes: first, offset: 4, stride: stride + 4},
    {bytes: first, offset: 4, stride: 1.5},
    {bytes: first.subarray(0, length - 4), offset: 4, stride},
  ])
    assert.equal(
      transitionBgra(bad, region(second), region(target), width, height, 128, true),
      false,
    );
});

function transitionExpected(first, second, output, width, height, stride, offset, weight, sse) {
  const expected = output.slice();
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width * 4; x++) {
      const i = y * stride + offset + x;
      const a = first[i],
        b = second[i];
      expected[i] =
        weight !== 128 || x >= (width - 1) * 4
          ? a + (((b - a) * weight) >> 8)
          : sse
            ? (a + b + 1) >> 1
            : (a >> 1) + (b >> 1);
    }
  return expected;
}

test('transitionBgra matches scalar interpolation and refreshes staged inputs by revision', () => {
  const width = 257,
    height = 256,
    stride = width * 4 + 16,
    offset = 4,
    length = stride * height;
  const first = pattern(length, 3),
    second = pattern(length, 7);
  const region = (bytes) => ({bytes, offset, stride});
  for (const [weight, sse] of [
    [1, false],
    [37, true],
    [128, false],
    [128, true],
    [177, false],
    [256, true],
  ]) {
    const output = new Uint8Array(length).fill(0x5a);
    const expected = transitionExpected(
      first,
      second,
      output,
      width,
      height,
      stride,
      offset,
      weight,
      sse,
    );
    assert.equal(
      transitionBgra(region(first), region(second), region(output), width, height, weight, sse),
      true,
    );
    assertBytesEqual(output, expected, 'transition');
  }
  const output = new Uint8Array(length).fill(0x33);
  for (const [weight, sse] of [
    [37, true],
    [200, false],
  ]) {
    const expected = transitionExpected(
      first,
      second,
      output,
      width,
      height,
      stride,
      offset,
      weight,
      sse,
    );
    assert.equal(
      transitionBgra(
        region(first),
        region(second),
        region(output),
        width,
        height,
        weight,
        sse,
        [1, 1],
      ),
      true,
    );
    assertBytesEqual(output, expected, 'staged transition');
  }
  first.fill(19, 0, stride * 4);
  const expected = transitionExpected(
    first,
    second,
    output,
    width,
    height,
    stride,
    offset,
    128,
    true,
  );
  assert.equal(
    transitionBgra(
      region(first),
      region(second),
      region(output),
      width,
      height,
      128,
      true,
      [2, 1],
    ),
    true,
  );
  assertBytesEqual(output, expected, 'revised transition');
});

function normalBlendExpected(
  source,
  si,
  sourceWidth,
  target,
  di,
  targetWidth,
  width,
  height,
  opacity,
  masked,
) {
  const expected = target.slice();
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const s = (si + y * sourceWidth + x) * 4,
        d = (di + y * targetWidth + x) * 4;
      const k = masked ? (((source[s + 3] * opacity) >> 8) + 1) : opacity;
      for (let c = 0; c < (masked ? 3 : 4); c++)
        expected[d + c] = expected[d + c] + (((source[s + c] - expected[d + c]) * k) >> 8);
    }
  return expected;
}

test('blendBgra validates regions, opacity and rules', () => {
  const width = 256,
    height = 256,
    length = width * height * 4;
  const source = new Uint8Array(length),
    target = new Uint8Array(length);
  assert.equal(blendBgra(source, 0, width, target, 0, width, width, height, 128, false), true);
  for (const [w, h] of [
    [0, 1],
    [-1, 1],
    [NaN, 1],
    [1, 0],
    [1, -1],
    [1, NaN],
    [1.5, 1],
  ])
    assert.equal(blendBgra(source, 0, width, target, 0, width, w, h, 128, false), false);
  for (const opacity of [NaN, Infinity, -1, 257, 127.5])
    assert.equal(blendBgra(source, 0, width, target, 0, width, width, height, opacity, false), false);
  assert.equal(blendBgra(source, -1, width, target, 0, width, width, height, 128, false), false);
  assert.equal(blendBgra(source, 0, width - 1, target, 0, width, width, height, 128, false), false);
  assert.equal(blendBgra(source, 0, width, target, 5, width, width, height, 128, false), false);
  assert.equal(blendBgra(source, 0, width, target.subarray(0, length - 4), 0, width, width, height, 128, false), false);
  const weights = new Int32Array(256).fill(0);
  assert.equal(
    blendBgra(source, 0, width, target, 0, width, width, height, 128, false, {
      pixels: source,
      weights: weights.subarray(0, 255),
    }),
    false,
  );
  const badWeights = weights.slice();
  badWeights[5] = 0x10000;
  assert.equal(
    blendBgra(source, 0, width, target, 0, width, width, height, 128, false, {
      pixels: source,
      weights: badWeights,
    }),
    false,
  );
  assert.equal(
    blendBgra(source, 0, width, target, 0, width, width, height, 128, false, {
      pixels: source.subarray(0, length - 4),
      weights,
    }),
    false,
  );
});

test('blendBgra matches scalar normal blending for shifted regions, rules and resident targets', () => {
  const width = 257,
    height = 256,
    sourceWidth = 260,
    sourceHeight = 258,
    targetWidth = 262,
    targetHeight = 257;
  const source = pattern(sourceWidth * sourceHeight * 4, 13);
  const base = pattern(targetWidth * targetHeight * 4, 17);
  const si = (1 * sourceWidth + 2),
    di = (1 * targetWidth + 1);
  const weights = new Int32Array(256).fill(256);
  for (const [opacity, masked, rule] of [
    [157, false, false],
    [157, true, false],
    [256, true, false],
    [97, false, true],
    [256, true, true],
  ]) {
    const target = base.slice();
    let expected;
    if (rule) {
      expected = target.slice();
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const s = (si + y * sourceWidth + x) * 4,
            d = (di + y * targetWidth + x) * 4,
            alpha = source[s + 3];
          for (let c = 0; c < 3; c++) {
            const to = expected[d + c],
              from = source[s + c];
            expected[d + c] = masked ? to + (((from - to) * alpha) >> 8) : from;
          }
        }
    } else {
      expected = normalBlendExpected(
        source,
        si,
        sourceWidth,
        target,
        di,
        targetWidth,
        width,
        height,
        opacity,
        masked,
      );
    }
    assert.equal(
      blendBgra(
        source,
        si,
        sourceWidth,
        target,
        di,
        targetWidth,
        width,
        height,
        opacity,
        masked,
        rule ? {pixels: source, weights} : undefined,
      ),
      true,
    );
    assertBytesEqual(target, expected, 'blend');
  }

  const residentLength = targetWidth * targetHeight * 4;
  const resident = allocateBgraTarget(residentLength);
  assert.ok(resident);
  resident.set(base);
  const smallWidth = 64,
    smallHeight = 32,
    sourceSmallWidth = 70;
  const sourceSmall = pattern(sourceSmallWidth * 40 * 4, 23);
  const smallSi = 2 * sourceSmallWidth + 3,
    smallDi = 5 * targetWidth + 7;
  const expectedResident = normalBlendExpected(
    sourceSmall,
    smallSi,
    sourceSmallWidth,
    resident,
    smallDi,
    targetWidth,
    smallWidth,
    smallHeight,
    157,
    true,
  );
  assert.equal(
    blendBgra(
      sourceSmall,
      smallSi,
      sourceSmallWidth,
      resident,
      smallDi,
      targetWidth,
      smallWidth,
      smallHeight,
      157,
      true,
    ),
    true,
  );
  assertBytesEqual(resident, expectedResident, 'resident blend');
});

function tableBlendExpected(
  source,
  si,
  sourceWidth,
  target,
  di,
  targetWidth,
  width,
  height,
  opacity,
  masked,
  mode,
  table,
) {
  const expected = target.slice();
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const sBase = (si + y * sourceWidth + x) * 4,
        dBase = (di + y * targetWidth + x) * 4;
      if (!masked) {
        for (let c = 0; c < 4; c++) {
          const from = source[sBase + c],
            to = expected[dBase + c],
            value = table[from * 256 + to];
          if (opacity >= 256) expected[dBase + c] = value;
          else if (mode === 1)
            expected[dBase + c] = Math.min(255, to + ((from * opacity) >> 8));
          else if (mode === 8)
            expected[dBase + c] = to + Math.trunc((opacity * (value - to)) / 256);
          else expected[dBase + c] = to + (((value - to) * opacity) >> 8);
        }
      } else if (mode === 1 && opacity < 256) {
        const k = (source[sBase + 3] * opacity) >> 8;
        for (let c = 0; c < 3; c++)
          expected[dBase + c] = Math.min(
            255,
            expected[dBase + c] + ((source[sBase + c] * k) >> 8),
          );
      } else {
        const sa = source[sBase + 3],
          k =
            opacity >= 256
              ? sa + 1
              : mode === 0
                ? ((sa * opacity) >> 8) + 1
                : (sa * opacity + opacity) >> 8;
        for (let c = 0; c < 3; c++) {
          const to = expected[dBase + c],
            from = source[sBase + c],
            diff = table[from * 256 + to] - to;
          expected[dBase + c] = to + ((diff * k) >> 8);
        }
      }
    }
  return expected;
}

test('tableBlendBgra validates dimensions, opacity, mode, table and regions', () => {
  const width = 256,
    height = 256,
    length = width * height * 4;
  const source = new Uint8Array(length),
    target = new Uint8Array(length),
    table = new Uint8Array(0x10000);
  assert.equal(
    tableBlendBgra(source, 0, width, target, 0, width, width, height, 128, false, 0, table),
    true,
  );
  for (const [w, h] of [
    [0, 1],
    [-1, 1],
    [NaN, 1],
    [1, 0],
    [1, -1],
    [1, NaN],
    [1.5, 1],
  ])
    assert.equal(
      tableBlendBgra(source, 0, width, target, 0, width, w, h, 128, false, 0, table),
      false,
    );
  for (const opacity of [NaN, Infinity, -1, 257, 127.5])
    assert.equal(
      tableBlendBgra(source, 0, width, target, 0, width, width, height, opacity, false, 0, table),
      false,
    );
  for (const mode of [-1, 19, NaN, Infinity, 1.5])
    assert.equal(
      tableBlendBgra(source, 0, width, target, 0, width, width, height, 128, false, mode, table),
      false,
    );
  assert.equal(
    tableBlendBgra(source, 0, width, target, 0, width, width, height, 128, false, 0, table.subarray(1)),
    false,
  );
  assert.equal(
    tableBlendBgra(source, 0, width - 1, target, 0, width, width, height, 128, false, 0, table),
    false,
  );
  assert.equal(
    tableBlendBgra(source, 0, width, target, 4, width, width, height, 128, false, 0, table),
    false,
  );
});

test('tableBlendBgra matches scalar table formulas and resident target blending', () => {
  const width = 256,
    height = 256,
    sourceWidth = 258,
    sourceHeight = 258,
    targetWidth = 260,
    targetHeight = 258;
  const source = pattern(sourceWidth * sourceHeight * 4, 31);
  const base = pattern(targetWidth * targetHeight * 4, 37);
  const table = Uint8Array.from(
    {length: 0x10000},
    (_, i) => (Math.imul(i, 17) ^ (i >>> 5)) & 255,
  );
  const si = sourceWidth + 1,
    di = targetWidth + 2;
  for (const [opacity, masked, mode] of [
    [97, false, 0],
    [97, false, 1],
    [97, false, 8],
    [256, false, 3],
    [97, true, 0],
    [97, true, 1],
    [97, true, 8],
    [256, true, 3],
  ]) {
    const target = base.slice();
    const expected = tableBlendExpected(
      source,
      si,
      sourceWidth,
      target,
      di,
      targetWidth,
      width,
      height,
      opacity,
      masked,
      mode,
      table,
    );
    assert.equal(
      tableBlendBgra(
        source,
        si,
        sourceWidth,
        target,
        di,
        targetWidth,
        width,
        height,
        opacity,
        masked,
        mode,
        table,
      ),
      true,
    );
    assertBytesEqual(target, expected, 'table blend');
  }
  const resident = allocateBgraTarget(targetWidth * targetHeight * 4);
  assert.ok(resident);
  resident.set(base);
  const smallWidth = 40,
    smallHeight = 30,
    smallSourceWidth = 44;
  const smallSource = pattern(smallSourceWidth * 34 * 4, 41);
  const smallSi = 2 * smallSourceWidth + 3,
    smallDi = 4 * targetWidth + 5;
  const expected = tableBlendExpected(
    smallSource,
    smallSi,
    smallSourceWidth,
    resident,
    smallDi,
    targetWidth,
    smallWidth,
    smallHeight,
    159,
    true,
    1,
    table,
  );
  assert.equal(
    tableBlendBgra(
      smallSource,
      smallSi,
      smallSourceWidth,
      resident,
      smallDi,
      targetWidth,
      smallWidth,
      smallHeight,
      159,
      true,
      1,
      table,
    ),
    true,
  );
  assertBytesEqual(resident, expected, 'resident table blend');
});

function bilinearExpected(
  source,
  stride,
  sourceRows,
  target,
  targetWidth,
  left,
  top,
  right,
  bottom,
  originX,
  originY,
  columns,
  weights,
  rowPositions,
  sse,
  destination,
) {
  const expected = target.slice();
  const outputStride = destination?.stride ?? targetWidth;
  const outputX = destination?.x ?? left;
  const outputY = destination?.y ?? top;
  const width = right - left;
  for (let y = top; y < bottom; y++) {
    const position = rowPositions[y];
    const row = (position >> 8) + originY,
      wy = position & 255;
    for (let x = left; x < right; x++) {
      const column = columns[x] + originX,
        wx = weights[x],
        restX = 256 - wx;
      const o = ((outputY + y - top) * outputStride + outputX + x - left) * 4;
      for (let c = 0; c < 4; c++) {
        const topA = source[(row * stride + column) * 4 + c] ?? 0,
          topB = source[(row * stride + column + 1) * 4 + c] ?? 0,
          bottomA = source[((row + 1) * stride + column) * 4 + c] ?? 0,
          bottomB = source[((row + 1) * stride + column + 1) * 4 + c] ?? 0;
        const hTop = topA * restX + topB * wx,
          hBottom = bottomA * restX + bottomB * wx;
        let value;
        if (wy === 0) value = hTop >> 8;
        else if (sse)
          value = Math.min(
            ((hTop * (256 - wy)) >>> 16) + ((hBottom * wy) >>> 16),
            0xff,
          );
        else value = (((hTop >> 8) * (256 - wy) + (hBottom >> 8) * wy) >> 8) & 0xff;
        expected[o + c] = value;
      }
    }
  }
  return expected;
}

test('bilinearBgra validates geometry, arrays, coordinates and destination bounds', () => {
  const width = 256,
    height = 256,
    stride = 260,
    sourceRows = 260,
    length = width * height * 4;
  const source = new Uint8Array(stride * sourceRows * 4),
    target = new Uint8Array(length);
  const columns = new Int32Array(width),
    weights = new Uint8Array(width),
    rowPositions = new Int32Array(height);
  const call = (extra = {}) =>
    bilinearBgra(
      source,
      stride,
      sourceRows,
      target,
      width,
      extra.left ?? 0,
      extra.top ?? 0,
      extra.right ?? width,
      extra.bottom ?? height,
      extra.originX ?? 0,
      extra.originY ?? 0,
      extra.columns ?? columns,
      extra.weights ?? weights,
      extra.rowPositions ?? rowPositions,
      extra.sse ?? false,
      extra.sourceRevision,
      extra.axis,
      extra.destination,
    );
  assert.equal(call(), true);
  assert.equal(call({left: 1, right: 1}), false);
  assert.equal(call({right: -1}), false);
  assert.equal(call({right: 10.5}), false);
  assert.equal(call({right: NaN}), false);
  assert.equal(call({top: 2, bottom: 1}), false);
  assert.equal(call({bottom: 10.5}), false);
  assert.equal(call({bottom: NaN}), false);
  for (const bad of [
    {stride: 0},
    {stride: -1},
    {stride: 1.5},
    {sourceRows: 0},
    {sourceRows: -1},
    {targetWidth: 0},
    {targetWidth: -1},
    {originX: NaN},
    {originX: 1.5},
    {originY: Infinity},
    {columns: new Int32Array(width - 1)},
    {weights: new Uint8Array(width - 1)},
    {rowPositions: new Int32Array(height - 1)},
  ]) {
    const args = {...bad};
    if ('stride' in args || 'sourceRows' in args || 'targetWidth' in args)
      assert.equal(
        bilinearBgra(
          source,
          args.stride ?? stride,
          args.sourceRows ?? sourceRows,
          target,
          args.targetWidth ?? width,
          0,
          0,
          width,
          height,
          args.originX ?? 0,
          args.originY ?? 0,
          args.columns ?? columns,
          args.weights ?? weights,
          args.rowPositions ?? rowPositions,
          false,
        ),
        false,
      );
    else assert.equal(call(args), false);
  }
  columns[5] = stride;
  assert.equal(call(), false);
  columns[5] = -1;
  assert.equal(call(), false);
  columns.fill(0);
  rowPositions[7] = sourceRows << 8;
  assert.equal(call(), false);
  rowPositions.fill(0);
  assert.equal(call({destination: {stride: 0, x: 0, y: 0}}), false);
  assert.equal(call({destination: {stride: width, x: -1, y: 0}}), false);
  assert.equal(call({destination: {stride: width, x: 0, y: -1}}), false);
  assert.equal(call({destination: {stride: width, x: 1, y: 0}}), false);
  assert.equal(
    bilinearBgra(
      source,
      stride,
      sourceRows,
      target.subarray(0, length - 4),
      width,
      0,
      0,
      width,
      height,
      0,
      0,
      columns,
      weights,
      rowPositions,
      false,
    ),
    false,
  );
});

test('bilinearBgra matches MMX and SSE scalar blend formulas with clipped destinations', () => {
  const width = 256,
    height = 256,
    stride = 260,
    sourceRows = 260,
    originX = -2,
    originY = -1;
  const source = pattern(stride * sourceRows * 4, 43);
  const columns = Int32Array.from({length: width}, (_, x) => 3 + (x % (stride - 4)));
  const weights = Uint8Array.from({length: width}, (_, x) => (x * 37 + 11) & 255);
  const rowPositions = Int32Array.from(
    {length: height},
    (_, y) => ((2 + (y % (sourceRows - 4))) << 8) | ((y * 13) & 255),
  );
  for (const sse of [false, true]) {
    const target = new Uint8Array(width * height * 4).fill(0x5a);
    const expected = bilinearExpected(
      source,
      stride,
      sourceRows,
      target,
      width,
      0,
      0,
      width,
      height,
      originX,
      originY,
      columns,
      weights,
      rowPositions,
      sse,
    );
    assert.equal(
      bilinearBgra(
        source,
        stride,
        sourceRows,
        target,
        width,
        0,
        0,
        width,
        height,
        originX,
        originY,
        columns,
        weights,
        rowPositions,
        sse,
      ),
      true,
    );
    assertBytesEqual(target, expected, 'bilinear');
  }
  const destination = {stride: width + 7, x: 3, y: 2};
  const direct = new Uint8Array(destination.stride * (height + 4) * 4).fill(0x6b);
  const expectedDirect = bilinearExpected(
    source,
    stride,
    sourceRows,
    direct,
    width,
    0,
    0,
    width,
    height,
    originX,
    originY,
    columns,
    weights,
    rowPositions,
    true,
    destination,
  );
  assert.equal(
    bilinearBgra(
      source,
      stride,
      sourceRows,
      direct,
      width,
      0,
      0,
      width,
      height,
      originX,
      originY,
      columns,
      weights,
      rowPositions,
      true,
      undefined,
      undefined,
      destination,
    ),
    true,
  );
  assertBytesEqual(direct, expectedDirect, 'bilinear destination');
});

test('bilinearBgra caches staged rows by revision and follows rebound copies', () => {
  const width = 256,
    height = 256,
    stride = 260,
    sourceRows = 260,
    originX = -1,
    originY = -1;
  const source = pattern(stride * sourceRows * 4, 47);
  const columns = Int32Array.from({length: width}, (_, x) => 2 + (x % (stride - 4)));
  const weights = Uint8Array.from({length: width}, (_, x) => (x * 29 + 5) & 255);
  const rowPositions = Int32Array.from(
    {length: height},
    (_, y) => ((1 + (y % (sourceRows - 3))) << 8) | ((y * 7) & 255),
  );
  const axis = [0, 0, width * 100];
  const target = new Uint8Array(width * height * 4);
  const expected = bilinearExpected(
    source,
    stride,
    sourceRows,
    target,
    width,
    0,
    0,
    width,
    height,
    originX,
    originY,
    columns,
    weights,
    rowPositions,
    true,
  );
  assert.equal(
    bilinearBgra(
      source,
      stride,
      sourceRows,
      target,
      width,
      0,
      0,
      width,
      height,
      originX,
      originY,
      columns,
      weights,
      rowPositions,
      true,
      1,
      axis,
    ),
    true,
  );
  assertBytesEqual(target, expected, 'staged bilinear');

  const copy = source.slice();
  rebindBgraSource(source, 1, copy);
  source.fill(0);
  const reboundTarget = new Uint8Array(width * height * 4);
  assert.equal(
    bilinearBgra(
      copy,
      stride,
      sourceRows,
      reboundTarget,
      width,
      0,
      0,
      width,
      height,
      originX,
      originY,
      columns,
      weights,
      rowPositions,
      true,
      1,
      axis,
    ),
    true,
  );
  assertBytesEqual(reboundTarget, expected, 'rebound bilinear');

  const changed = pattern(stride * sourceRows * 4, 53);
  const changedTarget = new Uint8Array(width * height * 4);
  const expectedChanged = bilinearExpected(
    changed,
    stride,
    sourceRows,
    changedTarget,
    width,
    0,
    0,
    width,
    height,
    originX,
    originY,
    columns,
    weights,
    rowPositions,
    false,
  );
  assert.equal(
    bilinearBgra(
      changed,
      stride,
      sourceRows,
      changedTarget,
      width,
      0,
      0,
      width,
      height,
      originX,
      originY,
      columns,
      weights,
      rowPositions,
      false,
      2,
      axis,
    ),
    true,
  );
  assertBytesEqual(changedTarget, expectedChanged, 'revised bilinear');

  const clipped = new Uint8Array(width * height * 4).fill(0x7c);
  const left = 10,
    top = 12,
    right = 42,
    bottom = 44;
  const clippedExpected = bilinearExpected(
    changed,
    stride,
    sourceRows,
    clipped,
    width,
    left,
    top,
    right,
    bottom,
    originX,
    originY,
    columns,
    weights,
    rowPositions,
    true,
  );
  assert.equal(
    bilinearBgra(
      changed,
      stride,
      sourceRows,
      clipped,
      width,
      left,
      top,
      right,
      bottom,
      originX,
      originY,
      columns,
      weights,
      rowPositions,
      true,
      2,
      axis,
    ),
    true,
  );
  assertBytesEqual(clipped, clippedExpected, 'clipped bilinear');
});

function lanczosTaps(outputs, lineSamples, firstWeight, secondWeight) {
  const starts = new Uint32Array(outputs + 1);
  const samples = new Uint32Array(outputs * 2);
  const weights = new Int32Array(outputs * 2);
  const totals = new Int32Array(outputs);
  const total = 1 + firstWeight + secondWeight;
  for (let i = 0; i < outputs; i++) {
    starts[i] = i * 2;
    samples[i * 2] = (i * 3) % lineSamples;
    samples[i * 2 + 1] = (i * 3 + 1) % lineSamples;
    weights[i * 2] = firstWeight;
    weights[i * 2 + 1] = secondWeight;
    totals[i] = total;
  }
  starts[outputs] = outputs * 2;
  return {starts, samples, weights, totals};
}

function lanczosExpected(target, width, height, source, stride, rows, horizontal, vertical) {
  const expected = target.slice();
  const pass = (from, to, lines, count, lineIn, tapIn, lineOut, stepOut, taps, outputsOuter) => {
    const run = (line, i) => {
      const sum = [0, 0, 0, 0];
      const start = taps.starts[i],
        end = taps.starts[i + 1],
        total = taps.totals[i];
      for (let t = start; t < end; t++) {
        const offset = line * lineIn + taps.samples[t] * tapIn;
        for (let c = 0; c < 4; c++) sum[c] = (sum[c] + from[offset + c] * taps.weights[t]) | 0;
      }
      const quotient = (value) => (total === 0 ? 0 : Math.trunc(value / total));
      let alpha = quotient(sum[3]);
      if (alpha > 0xfc) alpha = 0xff;
      const out = line * lineOut + i * stepOut;
      to[out] = Math.max(0, Math.min(255, quotient(sum[0])));
      to[out + 1] = Math.max(0, Math.min(255, quotient(sum[1])));
      to[out + 2] = Math.max(0, Math.min(255, quotient(sum[2])));
      to[out + 3] = Math.max(0, Math.min(255, alpha));
    };
    if (outputsOuter) for (let i = 0; i < count; i++) for (let line = 0; line < lines; line++) run(line, i);
    else for (let line = 0; line < lines; line++) for (let i = 0; i < count; i++) run(line, i);
  };
  const middle = new Uint8Array(rows * width * 4);
  pass(
    source,
    middle,
    rows,
    width,
    stride * 4,
    4,
    width * 4,
    4,
    horizontal,
    false,
  );
  pass(middle, expected, width, height, 4, width * 4, 4, width * 4, vertical, true);
  return expected;
}

test('lanczosBgra validates taps and matches the two-pass fixed-point reference', () => {
  const width = 11,
    height = 9,
    stride = 13,
    rows = 8,
    outputLength = width * height * 4,
    inputLength = stride * rows * 4;
  const horizontal = lanczosTaps(width, stride, -1, 2);
  const vertical = lanczosTaps(height, rows, 2, -1);
  const source = pattern(inputLength, 59);
  const target = new Uint8Array(outputLength + 12).fill(0x4d);
  const expected = lanczosExpected(
    target,
    width,
    height,
    source,
    stride,
    rows,
    horizontal,
    vertical,
  );
  assert.equal(lanczosBgra(target, width, height, source, stride, rows, horizontal, vertical), true);
  assertBytesEqual(target, expected, 'lanczos');
  assert.ok(target.subarray(outputLength).every((value) => value === 0x4d));

  for (const args of [
    [0, height, stride, rows],
    [-1, height, stride, rows],
    [NaN, height, stride, rows],
    [1.5, height, stride, rows],
    [width, 0, stride, rows],
    [width, height, stride, 0],
    [width, height, -1, rows],
    [width, height, stride, -1],
    [width, height, 1.5, rows],
  ])
    assert.equal(
      lanczosBgra(
        new Uint8Array(outputLength),
        args[0],
        args[1],
        source,
        args[2],
        args[3],
        horizontal,
        vertical,
      ),
      false,
    );
  assert.equal(
    lanczosBgra(target, width, height, source.subarray(0, inputLength - 1), stride, rows, horizontal, vertical),
    false,
  );
  assert.equal(
    lanczosBgra(new Uint8Array(outputLength - 4), width, height, source, stride, rows, horizontal, vertical),
    false,
  );
  for (const badHorizontal of [
    {...horizontal, starts: horizontal.starts.subarray(0, width)},
    {...horizontal, totals: horizontal.totals.subarray(0, width - 1)},
    {...horizontal, samples: horizontal.samples.subarray(0, horizontal.samples.length - 1)},
    {...horizontal, weights: horizontal.weights.subarray(0, horizontal.weights.length - 1)},
    (() => {
      const samples = horizontal.samples.slice();
      samples[0] = stride;
      return {...horizontal, samples};
    })(),
    (() => {
      const starts = horizontal.starts.slice();
      starts[1] = 6;
      starts[2] = 4;
      return {...horizontal, starts};
    })(),
  ])
    assert.equal(
      lanczosBgra(
        new Uint8Array(outputLength),
        width,
        height,
        source,
        stride,
        rows,
        badHorizontal,
        vertical,
      ),
      false,
    );
  for (const badVertical of [
    {...vertical, starts: vertical.starts.subarray(0, height)},
    {...vertical, totals: vertical.totals.subarray(0, height - 1)},
    {...vertical, samples: vertical.samples.subarray(0, vertical.samples.length - 1)},
    {...vertical, weights: vertical.weights.subarray(0, vertical.weights.length - 1)},
    (() => {
      const samples = vertical.samples.slice();
      samples[0] = rows;
      return {...vertical, samples};
    })(),
  ])
    assert.equal(
      lanczosBgra(
        new Uint8Array(outputLength),
        width,
        height,
        source,
        stride,
        rows,
        horizontal,
        badVertical,
      ),
      false,
    );
});

// ---------------------------------------------------------------------------
// Linear RGB WASM.

const fround = Math.fround;
const normalizedTable = Array.from({length: 256}, (_, i) => fround(i / 255));
function roundEven(value) {
  const floor = Math.floor(value),
    rest = value - floor;
  if (rest > 0.5) return floor + 1;
  if (rest < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}
function linearRgbExpected(
  source,
  width,
  height,
  pitch,
  sourceX,
  fractionX,
  sourceY,
  fractionY,
  output,
  outputOffset,
  outputPitch,
) {
  const expected = output.slice();
  const horizontal = (y) => {
    const row = [];
    if (y < 0 || y >= height) {
      for (let col = 0; col < sourceX.length; col++) row.push([0, 0, 0]);
      return row;
    }
    const texel = (x) => {
      if (x < 0 || x >= width) return [0, 0, 0];
      const offset = y * pitch + x * 4;
      return [
        normalizedTable[source[offset + 2]],
        normalizedTable[source[offset + 1]],
        normalizedTable[source[offset]],
      ];
    };
    for (let col = 0; col < sourceX.length; col++) {
      const x = sourceX[col],
        fraction = fractionX[col],
        a = texel(x);
      if (fraction === 0) {
        row.push(a);
        continue;
      }
      const b = texel(x + 1),
        rest = fround(1 - fraction);
      row.push([
        fround(fround(b[0] * fraction) + fround(a[0] * rest)),
        fround(fround(b[1] * fraction) + fround(a[1] * rest)),
        fround(fround(b[2] * fraction) + fround(a[2] * rest)),
      ]);
    }
    return row;
  };
  for (let r = 0; r < sourceY.length; r++) {
    const y = sourceY[r],
      fraction = fractionY[r],
      top = horizontal(y),
      bottom = horizontal(y + 1),
      rest = fround(1 - fraction),
      offset = outputOffset + r * outputPitch;
    for (let col = 0; col < sourceX.length; col++) {
      for (let c = 0; c < 3; c++) {
        const color =
          fraction === 0
            ? top[col][c]
            : fround(fround(bottom[col][c] * fraction) + fround(top[col][c] * rest));
        const byte = Math.max(0, Math.min(255, roundEven(fround(color * 255))));
        expected[offset + col * 4 + c] = byte;
      }
      expected[offset + col * 4 + 3] = 255;
    }
  }
  return expected;
}

test('LinearRgbWasm rejects invalid buffers, coordinates, fractions and aliasing without writes', () => {
  const linear = LinearRgbWasm.create();
  assert.ok(linear);
  const source = pattern(6 * 5 * 4, 61);
  const output = new Uint8ClampedArray(64).fill(0x2a);
  const sourceX = Float64Array.of(0, 2.5, 4),
    fractionX = Float32Array.of(0.25, 0.5, 1),
    sourceY = Float64Array.of(1.5, 3),
    fractionY = Float32Array.of(0.5, 0.75);
  const snapshot = output.slice();
  const call = (extra = {}) =>
    linear.render(
      extra.source ?? source,
      extra.width ?? 6,
      extra.height ?? 5,
      extra.pitch ?? 24,
      extra.sourceX ?? sourceX,
      extra.fractionX ?? fractionX,
      extra.sourceY ?? sourceY,
      extra.fractionY ?? fractionY,
      extra.output ?? output,
      extra.outputOffset ?? 0,
      extra.outputPitch ?? 12,
    );
  for (const extra of [
    {width: 0},
    {width: -1},
    {width: NaN},
    {width: 1.5},
    {height: 0},
    {height: -1},
    {height: Infinity},
    {height: 2.5},
    {pitch: 20},
    {pitch: -24},
    {pitch: NaN},
    {pitch: 24.5},
    {source: source.subarray(0, source.length - 1)},
    {sourceX: Float64Array.of(0, 1.5), fractionX: Float32Array.of(0, 0)},
    {sourceX: Float64Array.of(0, NaN), fractionX: Float32Array.of(0, 0)},
    {sourceX: Float64Array.of(0, Infinity), fractionX: Float32Array.of(0, 0)},
    {fractionX: Float32Array.of(0, NaN, 0)},
    {fractionX: Float32Array.of(0, -0.1, 0)},
    {fractionX: Float32Array.of(0, 1.1, 0)},
    {fractionX: Float32Array.of(0, Infinity, 0)},
    {fractionX: Float32Array.of(0, 0.5)},
    {sourceY: Float64Array.of(1, 2, 3), fractionY: Float32Array.of(0, 0, 0)},
    {sourceY: Float64Array.of(1.5, 2), fractionY: Float32Array.of(0, 0)},
    {sourceY: Float64Array.of(NaN, 2), fractionY: Float32Array.of(0, 0)},
    {fractionY: Float32Array.of(NaN, 0)},
    {fractionY: Float32Array.of(-0.5, 0)},
    {fractionY: Float32Array.of(0.5)},
    {sourceX: new Float64Array(0), fractionX: new Float32Array(0)},
    {sourceY: new Float64Array(0), fractionY: new Float32Array(0)},
    {outputOffset: -1},
    {outputOffset: NaN},
    {outputOffset: 1.5},
    {outputPitch: 11},
    {outputPitch: -12},
    {outputPitch: NaN},
    {outputPitch: 12.5},
    {outputPitch: 1000},
    {output: new Uint8ClampedArray(40)},
  ]) {
    assert.equal(call(extra), false);
    assert.deepEqual(output, snapshot);
  }
  const sharedBuffer = new ArrayBuffer(source.length + output.length);
  const sharedSource = new Uint8Array(sharedBuffer, 0, source.length);
  sharedSource.set(source);
  const sharedOutput = new Uint8ClampedArray(sharedBuffer, source.length, output.length);
  assert.equal(call({source: sharedSource, output: sharedOutput}), false);
});

test('LinearRgbWasm matches unfused binary32 filtering, offsets, compact spans and memory growth', () => {
  const linear = LinearRgbWasm.create();
  assert.ok(linear);
  const width = 7,
    height = 6,
    pitch = 32;
  const sourceRaw = pattern(pitch * height + 3, 67).fill(9);
  const source = sourceRaw.subarray(1, 1 + pitch * height);
  source.set(pattern(pitch * height, 67));
  const sourceX = Float64Array.of(-2, -1, 0, 1, 3, 5, 6),
    fractionX = Float32Array.of(0.25, 0, 0.5, 0.75, 1, 0.25, 0.5);
  const sourceY = Float64Array.of(-2, -1, 0, 2, 4, 5),
    fractionY = Float32Array.of(0.5, 0, 0.25, 0.5, 0.75, 0);
  const columns = sourceX.length,
    rows = sourceY.length,
    rowBytes = columns * 4;
  for (const [outputOffset, outputPitch] of [
    [0, rowBytes],
    [3, rowBytes + 8],
  ]) {
    const length = outputOffset + rows * outputPitch + 5;
    const raw = new Uint8ClampedArray(length + 4).fill(0x7e);
    const output = raw.subarray(2, 2 + length);
    const expected = linearRgbExpected(
      source,
      width,
      height,
      pitch,
      sourceX,
      fractionX,
      sourceY,
      fractionY,
      output,
      outputOffset,
      outputPitch,
    );
    assert.equal(
      linear.render(
        source,
        width,
        height,
        pitch,
        sourceX,
        fractionX,
        sourceY,
        fractionY,
        output,
        outputOffset,
        outputPitch,
      ),
      true,
    );
    assertBytesEqual(output, expected, 'linear rgb');
    assert.equal(raw[0], 0x7e);
    assert.equal(raw.at(-1), 0x7e);
  }

  // A compact sampled span followed by a larger call exercises staged offsets, row padding
  // and memory growth while preserving the normalized byte table.
  const compact = source,
    compactX = Float64Array.of(2, 3),
    compactFX = Float32Array.of(0.5, 0.25),
    compactY = Float64Array.of(2, 3),
    compactFY = Float32Array.of(0.5, 0.75),
    compactOut = new Uint8ClampedArray(2 * 2 * 4).fill(0);
  const compactExpected = linearRgbExpected(
    compact,
    width,
    height,
    pitch,
    compactX,
    compactFX,
    compactY,
    compactFY,
    compactOut,
    0,
    8,
  );
  assert.equal(
    linear.render(
      compact,
      width,
      height,
      pitch,
      compactX,
      compactFX,
      compactY,
      compactFY,
      compactOut,
      0,
      8,
    ),
    true,
  );
  assertBytesEqual(compactOut, compactExpected, 'compact linear rgb');

  const big = 40,
    bigPitch = big * 4,
    bigSource = pattern(bigPitch * big, 71);
  const bigX = Float64Array.from({length: big}, (_, i) => i - 1),
    bigFX = new Float32Array(big).fill(0.5),
    bigY = Float64Array.from({length: big}, (_, i) => i - 1),
    bigFY = new Float32Array(big).fill(0.5),
    bigOut = new Uint8ClampedArray(big * big * 4).fill(0);
  const bigExpected = linearRgbExpected(
    bigSource,
    big,
    big,
    bigPitch,
    bigX,
    bigFX,
    bigY,
    bigFY,
    bigOut,
    0,
    big * 4,
  );
  assert.equal(
    linear.render(
      bigSource,
      big,
      big,
      bigPitch,
      bigX,
      bigFX,
      bigY,
      bigFY,
      bigOut,
      0,
      big * 4,
    ),
    true,
  );
  assertBytesEqual(bigOut, bigExpected, 'large linear rgb');
});

// ---------------------------------------------------------------------------
// Canvas frame presenter.

function fakePresenter(width, height) {
  const calls = [];
  let depth = 0;
  const context = {
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    imageSmoothingEnabled: true,
    save() {
      depth++;
      calls.push(['save']);
    },
    restore() {
      depth--;
      assert.ok(depth >= 0, 'unbalanced restore');
      calls.push(['restore']);
    },
    resetTransform() {
      calls.push(['resetTransform']);
    },
    drawImage(...args) {
      calls.push(['drawImage', ...args]);
      if (context.throwDraw) throw new Error('draw failed');
    },
    putImageData(...args) {
      calls.push(['putImageData', ...args]);
      if (context.throwPut) throw new Error('put failed');
    },
  };
  const canvas = {width, height};
  return {
    canvas,
    context,
    calls,
    get depth() {
      return depth;
    },
  };
}

test('CanvasFramePresenter validates damage, falls back to full uploads and handles resizes and invalidations', (t) => {
  const fake = fakePresenter(8, 4);
  const presenter = new CanvasFramePresenter(fake.canvas, fake.context);
  const frame = {width: 8, height: 4, data: new Uint8ClampedArray(8 * 4 * 4)};
  for (const [width, height] of [
    [0, 4],
    [-1, 4],
    [NaN, 4],
    [8, 0],
    [8, 1.5],
  ])
    assert.throws(
      () => presenter.present({...frame, width, height}, {}),
      /Invalid canvas frame dimensions/,
    );
  assert.equal(fake.calls.length, 0);

  const revision = {};
  presenter.present(frame, revision);
  assert.deepEqual(fake.calls.at(-1), ['putImageData', frame, 0, 0]);
  const count = fake.calls.length;
  presenter.present(frame, revision);
  assert.equal(fake.calls.length, count);

  presenter.present(frame, {}, {x: 1, y: 1, width: 2, height: 1});
  assert.deepEqual(fake.calls.at(-1), ['putImageData', frame, 0, 0, 1, 1, 2, 1]);

  for (const damage of [
    {x: -1, y: 0, width: 2, height: 1},
    {x: 0, y: -1, width: 2, height: 1},
    {x: 0, y: 0, width: 0, height: 1},
    {x: 0, y: 0, width: 2, height: 0},
    {x: 0, y: 0, width: -2, height: 1},
    {x: 0.5, y: 0, width: 2, height: 1},
    {x: 0, y: 0, width: NaN, height: 1},
    {x: 7, y: 0, width: 2, height: 1},
    {x: 0, y: 3, width: 2, height: 2},
    {x: 0, y: 0, width: Infinity, height: 1},
  ]) {
    presenter.present(frame, {}, damage);
    assert.deepEqual(fake.calls.at(-1), ['putImageData', frame, 0, 0]);
  }

  const lastRevision = {};
  presenter.present(frame, lastRevision);
  const beforeResize = fake.calls.length;
  fake.canvas.width = 10;
  fake.canvas.height = 6;
  presenter.present(frame, lastRevision);
  assert.deepEqual(fake.calls.at(-1), ['putImageData', frame, 0, 0]);
  assert.equal(fake.calls.length, beforeResize + 1);
  presenter.present(frame, lastRevision);
  assert.equal(fake.calls.length, beforeResize + 1);

  invalidateCanvasFrame(fake.canvas);
  presenter.present(frame, lastRevision);
  assert.deepEqual(fake.calls.at(-1), ['putImageData', frame, 0, 0]);
  assert.equal(fake.calls.length, beforeResize + 2);

  frame.width = 6;
  frame.height = 3;
  presenter.present(frame, lastRevision);
  assert.deepEqual(fake.calls.at(-1), ['putImageData', frame, 0, 0]);
  assert.equal(fake.calls.length, beforeResize + 3);
});

test('CanvasFramePresenter restores context on image copy errors and dispose resets cached frames', () => {
  const fake = fakePresenter(16, 8);
  const presenter = new CanvasFramePresenter(fake.canvas, fake.context);
  const image = {width: 16, height: 8};
  const revision = {};
  presenter.presentImage(image, revision);
  assert.equal(fake.context.globalAlpha, 1);
  assert.equal(fake.context.globalCompositeOperation, 'copy');
  assert.equal(fake.context.imageSmoothingEnabled, false);
  assert.equal(fake.depth, 0);
  const saveCount = fake.calls.filter((call) => call[0] === 'save').length,
    restoreCount = fake.calls.filter((call) => call[0] === 'restore').length;
  assert.equal(saveCount, 1);
  assert.equal(restoreCount, 1);
  const drawCount = fake.calls.filter((call) => call[0] === 'drawImage').length;
  assert.equal(drawCount, 1);
  presenter.presentImage(image, revision);
  assert.equal(fake.calls.filter((call) => call[0] === 'drawImage').length, drawCount);

  const nextRevision = {};
  fake.context.throwDraw = true;
  assert.throws(() => presenter.presentImage(image, nextRevision), /draw failed/);
  assert.equal(fake.depth, 0);
  assert.equal(
    fake.calls.filter((call) => call[0] === 'save').length,
    fake.calls.filter((call) => call[0] === 'restore').length,
  );
  fake.context.throwDraw = false;
  presenter.presentImage(image, nextRevision);
  assert.equal(fake.calls.filter((call) => call[0] === 'drawImage').length, drawCount + 2);

  const beforeResize = fake.calls.filter((call) => call[0] === 'drawImage').length;
  fake.canvas.width = 32;
  fake.canvas.height = 16;
  presenter.presentImage(image, nextRevision);
  assert.equal(fake.calls.filter((call) => call[0] === 'drawImage').length, beforeResize + 1);

  const beforeDispose = fake.calls.filter((call) => call[0] === 'drawImage').length;
  presenter.dispose();
  presenter.dispose();
  presenter.presentImage(image, nextRevision);
  assert.equal(fake.calls.filter((call) => call[0] === 'drawImage').length, beforeDispose + 1);
  assert.equal(fake.depth, 0);

  const frame = {width: 16, height: 8, data: new Uint8ClampedArray(16 * 8 * 4)};
  const beforePresent = fake.calls.length;
  presenter.present(frame, {});
  assert.deepEqual(fake.calls.at(-1), ['putImageData', frame, 0, 0]);
  assert.equal(fake.calls.length, beforePresent + 1);
});

// ---------------------------------------------------------------------------
// Image decode offload worker races (fake Worker, isolated module instances).

function manualWorkerClass(instances) {
  return class FakeWorker {
    constructor(url) {
      this.url = url;
      this.posted = [];
      this.terminated = 0;
      this.onmessage = null;
      this.onerror = null;
      this.onmessageerror = null;
      instances.push(this);
    }
    postMessage(message, transfer) {
      this.posted.push({message, transfer});
    }
    terminate() {
      this.terminated++;
    }
    respond(index, response, failed = false) {
      const id = this.posted[index].message.id;
      this.onmessage?.({
        data: failed ? {id, failed: true} : {id, response},
      });
    }
    error() {
      let prevented = 0;
      this.onerror?.({
        preventDefault() {
          prevented++;
        },
      });
      return prevented;
    }
    messageError() {
      this.onmessageerror?.({});
    }
  };
}

test('image decode offload returns null without workers and picks up a later installed Worker', async (t) => {
  withGlobal(t, 'navigator', {hardwareConcurrency: 2});
  withGlobal(t, 'Worker', undefined);
  const mod = await import('../dist/graphics/image-decode-offload.js?case=late-worker');
  const bytes = Uint8Array.of(1, 2, 3, 4, 5);
  const original = bytes.slice();
  assert.equal(await mod.decodeImageOffThread(bytes, 'png', {strict: true}, 'bgra'), null);
  assert.equal(await mod.decodeImageStripOffThread(bytes, 'qoi'), null);
  assert.equal(await mod.decodeYdgOffThread(bytes), null);
  assert.deepEqual(bytes, original);

  const instances = [];
  const posted = [];
  globalThis.Worker = class {
    constructor() {
      this.posted = [];
      this.terminated = 0;
      instances.push(this);
    }
    postMessage(message, transfer) {
      this.posted.push({message, transfer});
      posted.push(message);
      const request = message.request;
      queueMicrotask(() =>
        this.onmessage?.({
          data: {
            id: message.id,
            response: {
              width: 1,
              height: 1,
              pixels: new Uint8Array([request.format === 'png' ? 7 : 8, 9, 10, 11]),
            },
          },
        }),
      );
    }
    terminate() {
      this.terminated++;
    }
  };
  const result = await mod.decodeImageOffThread(bytes, 'png', {strict: true}, 'bgra');
  assert.deepEqual([...result.pixels], [7, 9, 10, 11]);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].request.format, 'png');
  assert.equal(posted[0].request.order, 'bgra');
  assert.deepEqual(posted[0].request.png, {strict: true});
  assert.equal(instances.length, 1);
  assert.deepEqual(bytes, original);
  assert.ok(posted[0].request.bytes instanceof Uint8Array);
  assert.notEqual(posted[0].request.bytes.buffer, bytes.buffer);

  const stripped = await mod.decodeImageStripOffThread(bytes, 'webp');
  assert.deepEqual([...stripped.pixels], [8, 9, 10, 11]);
  const ydg = await mod.decodeYdgOffThread(bytes);
  assert.deepEqual([...ydg.pixels], [8, 9, 10, 11]);
});

test('image decode offload snapshots buffers and honors lane promotion ordering', async (t) => {
  const instances = [];
  const FakeWorker = manualWorkerClass(instances);
  withGlobal(t, 'navigator', {hardwareConcurrency: 2});
  withGlobal(t, 'Worker', FakeWorker);
  const mod = await import('../dist/graphics/image-decode-offload.js?case=lane-race');
  const buffer = Buffer.from([10, 20, 30, 40]);
  const original = Uint8Array.from(buffer);
  const first = mod.decodeImageOffThread(buffer, 'png', {strict: true}, 'bgra');
  assert.equal(instances.length, 1);
  const worker = instances[0];
  assert.equal(worker.posted.length, 1);
  const request = worker.posted[0].message.request;
  assert.equal(request.format, 'png');
  assert.equal(request.order, 'bgra');
  assert.deepEqual(request.png, {strict: true});
  assert.equal(request.bytes.constructor, Uint8Array);
  assert.notEqual(request.bytes.buffer, buffer.buffer);
  assert.equal(worker.posted[0].transfer.length, 1);
  assert.equal(worker.posted[0].transfer[0], request.bytes.buffer);
  assert.deepEqual([...buffer], [...original]);
  buffer[0] = 99;
  assert.equal(request.bytes[0], 10);

  const lane = mod.backgroundImageDecodes();
  const background = mod.decodeImageOffThread(
    Uint8Array.of(1, 2, 3),
    'png',
    undefined,
    undefined,
    lane,
  );
  assert.equal(worker.posted.length, 1);
  lane.promote();
  assert.equal(worker.posted.length, 2);
  const responseA = {width: 1, height: 1, pixels: new Uint8Array([1, 1, 1, 255])};
  const responseB = {width: 2, height: 1, pixels: new Uint8Array([2, 2, 2, 255])};
  worker.respond(1, responseB);
  worker.respond(0, responseA);
  const [a, b] = await Promise.all([first, background]);
  assert.deepEqual(a, responseA);
  assert.deepEqual(b, responseB);
});

test('image decode offload resolves worker postMessage failures, failed jobs and detached snapshots to null', async (t) => {
  const instances = [];
  class ThrowingWorker {
    constructor() {
      this.posted = [];
      this.terminated = 0;
      this.onmessage = null;
      this.onerror = null;
      this.onmessageerror = null;
      this.throwNext = true;
      instances.push(this);
    }
    postMessage(message, transfer) {
      this.posted.push({message, transfer});
      if (this.throwNext) {
        this.throwNext = false;
        throw new Error('post failed');
      }
    }
    terminate() {
      this.terminated++;
    }
  }
  withGlobal(t, 'navigator', {hardwareConcurrency: 2});
  withGlobal(t, 'Worker', ThrowingWorker);
  const mod = await import('../dist/graphics/image-decode-offload.js?case=post-failure');
  const bytes = Uint8Array.of(9, 8, 7);
  assert.equal(await mod.decodeImageOffThread(bytes, 'opaque-jpeg'), null);
  const worker = instances[0];
  assert.equal(worker.posted.length, 1);
  const second = mod.decodeImageOffThread(bytes, 'opaque-jpeg');
  assert.equal(worker.posted.length, 2);
  const response = {width: 1, height: 1, pixels: new Uint8Array([5, 6, 7, 8])};
  worker.onmessage?.({data: {id: worker.posted[1].message.id, response}});
  assert.deepEqual(await second, response);
  const failed = mod.decodeImageOffThread(bytes, 'qoi');
  assert.equal(worker.posted.length, 3);
  worker.onmessage?.({data: {id: worker.posted[2].message.id, failed: true}});
  assert.equal(await failed, null);
  assert.deepEqual(bytes, Uint8Array.of(9, 8, 7));

  const buffer = new ArrayBuffer(8);
  const detached = new Uint8Array(buffer);
  structuredClone(buffer, {transfer: [buffer]});
  assert.equal(await mod.decodeImageOffThread(detached, 'png'), null);
});

test('image decode offload rejects pending jobs on worker error or messageerror and disables the pool', async (t) => {
  withGlobal(t, 'navigator', {hardwareConcurrency: 2});
  withGlobal(t, 'Worker', undefined);
  for (const kind of ['error', 'messageerror']) {
    const instances = [];
    const FakeWorker = manualWorkerClass(instances);
    globalThis.Worker = FakeWorker;
    const mod = await import(`../dist/graphics/image-decode-offload.js?case=worker-${kind}`);
    const bytes = Uint8Array.of(4, 5, 6);
    const first = mod.decodeImageOffThread(bytes, 'png');
    const second = mod.decodeImageOffThread(bytes, 'webp');
    assert.equal(instances.length, 1);
    const worker = instances[0];
    assert.equal(worker.posted.length, 2);
    if (kind === 'error') {
      assert.equal(worker.error(), 1);
    } else {
      worker.messageError();
    }
    assert.deepEqual(await Promise.all([first, second]), [null, null]);
    assert.equal(worker.terminated, 1);
    assert.equal(await mod.decodeImageOffThread(bytes, 'png'), null);
    assert.equal(worker.posted.length, 2);
    assert.equal(instances.length, 1);
  }
});

test('image decode offload rejects queued background jobs when its worker dies', async (t) => {
  const instances = [];
  const FakeWorker = manualWorkerClass(instances);
  withGlobal(t, 'navigator', {hardwareConcurrency: 2});
  withGlobal(t, 'Worker', FakeWorker);
  const mod = await import('../dist/graphics/image-decode-offload.js?case=queued-death');
  const foreground = mod.decodeImageOffThread(Uint8Array.of(1), 'png');
  const lane = mod.backgroundImageDecodes(true);
  const background = mod.decodeImageOffThread(Uint8Array.of(2), 'png', undefined, undefined, lane);
  const worker = instances[0];
  assert.equal(worker.posted.length, 1);
  assert.equal(worker.error(), 1);
  assert.deepEqual(await Promise.all([foreground, background]), [null, null]);
  assert.equal(worker.posted.length, 1);
  assert.equal(worker.terminated, 1);
});
