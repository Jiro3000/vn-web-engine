import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  SIGLUS_TEXTURE_CACHE_DEFAULT_MAX_BYTES,
  SiglusTextureCache,
  siglusToneCurveLutBytes,
  siglusToneCurveTextureKey,
} from '../dist/engines/siglus/webgl/texture-cache.js';

/**
 * Mock-WebGL2 texture-cache tests: LRU byte-budget eviction, in-place
 * dynamic updates, 256x1 tonecurve LUT packing, context-lost recovery
 * and zero-leak dispose. No wall clock is read anywhere in this file;
 * the mock records every GL call so expectations are exact call
 * sequences, texture identities and byte accounting.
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
  const u32 = (va) => bytes.readUInt32LE(offset(va, 4));
  const bodyHash = (va, size) => {
    const start = offset(va, size);
    return createHash('sha256')
      .update(bytes.subarray(start, start + size))
      .digest('hex');
  };
  return {u32, bodyHash};
}

test(
  'PE pins: tonecurve loader guard 0x6b319e and G00 atlas leaf 0x6f1420',
  {skip: optional},
  () => {
    const {bodyHash, u32} = openAnemoi();
    // Loader 0x6b30f0 prologue window; the count guard immediate `0x100`
    // (256 curves) sits in `cmp dword ptr [esi+4], 0x100` at 0x6b319e,
    // its imm32 at 0x6b31a1, followed by the signed `jle` at 0x6b31a5.
    assert.equal(
      bodyHash(0x6b30f0, 0x100),
      'fc0abf95d32ffbc48ee0ac39d48c35411d456d8738f05fcb540db1f7896e33aa',
    );
    assert.equal(u32(0x6b31a1), 0x100);
    // G00 atlas leaf feeding RGBA8 graphic textures.
    assert.equal(
      bodyHash(0x6f1420, 0x100),
      '2d23f7b6d1dcf40943c2aa7f61627199853c04a6679daa8dc5e4f7fbaa4ae3b1',
    );
  },
);

// --- Mock WebGL2 -----------------------------------------------------------

const GL_CONSTANTS = {
  TEXTURE_2D: 0x0de1,
  RGBA8: 0x8058,
  RGBA: 0x1908,
  UNSIGNED_BYTE: 0x1401,
  TEXTURE_MIN_FILTER: 0x2801,
  TEXTURE_MAG_FILTER: 0x2800,
  TEXTURE_WRAP_S: 0x2802,
  TEXTURE_WRAP_T: 0x2803,
  NEAREST: 0x2600,
  LINEAR: 0x2601,
  CLAMP_TO_EDGE: 0x812f,
  REPEAT: 0x2901,
  MAX_TEXTURE_SIZE: 0x0d33,
  UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
  UNPACK_FLIP_Y_WEBGL: 0x9240,
  UNPACK_COLORSPACE_CONVERSION_WEBGL: 0x9243,
  UNPACK_ALIGNMENT: 0x0cf5,
  UNPACK_ROW_LENGTH: 0x0cf3,
  UNPACK_SKIP_PIXELS: 0x0cf4,
  UNPACK_SKIP_ROWS: 0x0cf6,
  NONE: 0,
};

class MockGl {
  constructor({maxTextureSize = 16384} = {}) {
    Object.assign(this, GL_CONSTANTS);
    this.maxTextureSize = maxTextureSize;
    this.contextLostFlag = false;
    this.failCreate = false;
    this.nextId = 1;
    this.bound = null;
    this.activeUnit = null;
    this.live = new Set();
    this.created = [];
    this.deleted = [];
    this.doubleDeletes = [];
    // Combined call log: pixelStore / texImage / texSub entries in order.
    this.log = [];
    this.uploads = [];
    this.paramsByTexture = new Map();
  }

  createTexture() {
    if (this.failCreate) return null;
    const texture = {id: this.nextId++};
    this.live.add(texture);
    this.created.push(texture);
    return texture;
  }

  deleteTexture(texture) {
    this.deleted.push(texture);
    if (!this.live.has(texture)) this.doubleDeletes.push(texture);
    this.live.delete(texture);
    if (this.bound === texture) this.bound = null;
  }

  bindTexture(target, texture) {
    assert.equal(target, this.TEXTURE_2D);
    this.bound = texture;
  }

  activeTexture(unit) {
    this.activeUnit = unit;
  }

  pixelStorei(name, value) {
    this.log.push({type: 'pixelStore', name, value});
  }

  texImage2D(target, level, internalFormat, width, height, border, format, type, pixels) {
    assert.equal(target, this.TEXTURE_2D);
    const record = {
      type: 'texImage',
      texture: this.bound,
      level,
      internalFormat,
      width,
      height,
      border,
      format,
      dataType: type,
      pixels,
    };
    this.log.push(record);
    this.uploads.push(record);
  }

  texSubImage2D(target, level, x, y, width, height, format, type, pixels) {
    assert.equal(target, this.TEXTURE_2D);
    const record = {
      type: 'texSub',
      texture: this.bound,
      level,
      x,
      y,
      width,
      height,
      format,
      dataType: type,
      pixels,
    };
    this.log.push(record);
    this.uploads.push(record);
  }

  texParameteri(target, name, value) {
    assert.equal(target, this.TEXTURE_2D);
    if (!this.paramsByTexture.has(this.bound)) this.paramsByTexture.set(this.bound, new Map());
    this.paramsByTexture.get(this.bound).set(name, value);
  }

  getParameter(name) {
    if (name === this.MAX_TEXTURE_SIZE) return this.maxTextureSize;
    return null;
  }

  isContextLost() {
    return this.contextLostFlag;
  }

  paramsFor(texture) {
    return this.paramsByTexture.get(texture);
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

function rgba(width, height, fill) {
  return new Uint8Array(width * height * 4).fill(fill);
}

function makeCache(options = {}, glOptions = {}) {
  const gl = new MockGl(glOptions);
  const cache = new SiglusTextureCache(gl, options);
  return {gl, cache};
}

/** Every upload must be preceded (since the previous upload) by premultiply=false. */
function assertStraightAlphaUploads(gl) {
  let premultiply = undefined;
  let flipY = undefined;
  let colorspace = undefined;
  for (const entry of gl.log) {
    if (entry.type === 'pixelStore') {
      if (entry.name === gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL) premultiply = entry.value;
      if (entry.name === gl.UNPACK_FLIP_Y_WEBGL) flipY = entry.value;
      if (entry.name === gl.UNPACK_COLORSPACE_CONVERSION_WEBGL) colorspace = entry.value;
    } else {
      assert.equal(premultiply, false, 'UNPACK_PREMULTIPLY_ALPHA_WEBGL=false before upload');
      assert.equal(flipY, false, 'UNPACK_FLIP_Y_WEBGL=false before upload');
      assert.equal(colorspace, gl.NONE, 'no colorspace conversion before upload');
      premultiply = undefined;
      flipY = undefined;
      colorspace = undefined;
    }
  }
}

function assertZeroLeak(gl) {
  assert.deepEqual(gl.doubleDeletes, [], 'no texture deleted twice');
  assert.equal(gl.live.size, 0, 'no live textures leak');
  assert.deepEqual(
    new Set(gl.deleted),
    new Set(gl.created),
    'every created texture deleted exactly once',
  );
  assert.equal(gl.deleted.length, gl.created.length);
}

function toneCurve(kind, monochrome = 0) {
  const channel = (fn) => Uint8Array.from({length: 256}, (_, i) => fn(i));
  const lut = kind === 'identity' ? (i) => i : (i) => 255 - i;
  return {channels: [channel(lut), channel(lut), channel(lut)], monochrome};
}

// --- Upload / lookup basics --------------------------------------------------

test('upload creates one RGBA8 texture with LINEAR/CLAMP and stable identity on get', () => {
  const {gl, cache} = makeCache();
  assert.equal(SIGLUS_TEXTURE_CACHE_DEFAULT_MAX_BYTES, 256 * 1024 * 1024);
  const data = rgba(4, 2, 0x7f);
  const handle = cache.upload('bg', 'graphic', {width: 4, height: 2, data});
  assert.equal(handle.key, 'bg');
  assert.equal(handle.kind, 'graphic');
  assert.equal(handle.width, 4);
  assert.equal(handle.height, 2);
  assert.equal(handle.bytes, 4 * 2 * 4);
  assert.ok(Object.isFrozen(handle));
  assert.equal(gl.created.length, 1);
  assert.equal(gl.uploads.length, 1);
  const up = gl.uploads[0];
  assert.equal(up.type, 'texImage');
  assert.equal(up.texture, handle.texture);
  assert.equal(up.internalFormat, gl.RGBA8);
  assert.equal(up.format, gl.RGBA);
  assert.equal(up.dataType, gl.UNSIGNED_BYTE);
  assert.equal(up.width, 4);
  assert.equal(up.height, 2);
  assert.equal(up.pixels, data, 'byte source passed through verbatim');
  const params = gl.paramsFor(handle.texture);
  assert.equal(params.get(gl.TEXTURE_MIN_FILTER), gl.LINEAR);
  assert.equal(params.get(gl.TEXTURE_MAG_FILTER), gl.LINEAR);
  assert.equal(params.get(gl.TEXTURE_WRAP_S), gl.CLAMP_TO_EDGE);
  assert.equal(params.get(gl.TEXTURE_WRAP_T), gl.CLAMP_TO_EDGE);
  assertStraightAlphaUploads(gl);
  assert.deepEqual(
    {...cache.stats},
    {
      entries: 1,
      bytes: 32,
      maxBytes: SIGLUS_TEXTURE_CACHE_DEFAULT_MAX_BYTES,
      maxEntries: Infinity,
      hits: 0,
      misses: 0,
      creates: 1,
      updates: 0,
      evictions: 0,
    },
  );
  // Lookup hits return the identical handle/texture without new GL work.
  assert.equal(cache.get('bg'), handle);
  assert.equal(cache.get('bg').texture, handle.texture);
  assert.equal(gl.created.length, 1);
  assert.equal(gl.uploads.length, 1);
  assert.equal(cache.stats.hits, 2);
  assert.equal(cache.get('missing'), undefined);
  assert.equal(cache.stats.misses, 1);
  assert.equal(cache.has('bg'), true);
  assert.equal(cache.has('missing'), false);
  // has() touches neither order nor counters.
  cache.has('bg');
  assert.equal(cache.stats.hits, 2);
  assert.deepEqual(cache.keys(), ['bg']);
  // stats snapshots are frozen copies.
  const snapshot = cache.stats;
  assert.ok(Object.isFrozen(snapshot));
  assert.notEqual(cache.stats, snapshot);
  cache.dispose();
});

test('mask and dynamic kinds: NEAREST masks, LINEAR dynamics, TexImageSource passthrough', () => {
  const {gl, cache} = makeCache();
  const mask = cache.upload('wipe', 'mask', {width: 2, height: 2, data: rgba(2, 2, 9)});
  const maskParams = gl.paramsFor(mask.texture);
  assert.equal(maskParams.get(gl.TEXTURE_MIN_FILTER), gl.NEAREST);
  assert.equal(maskParams.get(gl.TEXTURE_MAG_FILTER), gl.NEAREST);

  // A canvas-like TexImageSource (OMV/GAN frame) passes through by identity.
  const frame = {width: 3, height: 1, fakeCanvas: true};
  const dyn = cache.updateDynamic('omv', frame);
  assert.equal(dyn.kind, 'dynamic');
  assert.equal(dyn.width, 3);
  assert.equal(dyn.height, 1);
  assert.equal(dyn.bytes, 12);
  assert.equal(gl.uploads.at(-1).type, 'texImage');
  assert.equal(gl.uploads.at(-1).pixels, frame);
  const dynParams = gl.paramsFor(dyn.texture);
  assert.equal(dynParams.get(gl.TEXTURE_MIN_FILTER), gl.LINEAR);
  assertStraightAlphaUploads(gl);
  cache.dispose();
});

// --- LRU + budget ------------------------------------------------------------

test('byte-budget LRU: touching promotes, overflow evicts the LRU entry once', () => {
  // Each 2x2 RGBA texture accounts 16 bytes; the budget holds exactly two.
  const {gl, cache} = makeCache({maxBytes: 32});
  const a = cache.upload('a', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 1)});
  const b = cache.upload('b', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 2)});
  assert.deepEqual(cache.keys(), ['a', 'b']);
  assert.equal(cache.get('a'), a, 'touch promotes a to MRU');
  assert.deepEqual(cache.keys(), ['b', 'a']);
  const c = cache.upload('c', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 3)});
  assert.deepEqual(cache.keys(), ['a', 'c'], 'LRU entry b evicted, touched a survives');
  assert.deepEqual(gl.deleted, [b.texture]);
  assert.equal(cache.stats.bytes, 32);
  assert.equal(cache.stats.entries, 2);
  assert.equal(cache.stats.evictions, 1);
  assert.equal(cache.has('b'), false);
  assert.equal(cache.get('a').texture, a.texture);
  assert.equal(cache.get('c').texture, c.texture);
  cache.dispose();
  assertZeroLeak(gl);
});

test('entry-count budget evicts LRU beyond maxEntries', () => {
  const {gl, cache} = makeCache({maxEntries: 2});
  cache.upload('a', 'layer', {width: 1, height: 1, data: rgba(1, 1, 1)});
  const b = cache.upload('b', 'layer', {width: 1, height: 1, data: rgba(1, 1, 2)});
  const c = cache.upload('c', 'layer', {width: 1, height: 1, data: rgba(1, 1, 3)});
  assert.deepEqual(cache.keys(), ['b', 'c']);
  assert.deepEqual(gl.deleted, [gl.created[0]]);
  assert.equal(cache.stats.evictions, 1);
  assert.equal(cache.stats.maxEntries, 2);
  assert.equal(b.kind, 'layer');
  assert.equal(c.kind, 'layer');
  cache.dispose();
  assertZeroLeak(gl);
});

test('pinned entries survive budget eviction until unpinned', () => {
  const {gl, cache} = makeCache({maxBytes: 32});
  const a = cache.upload('a', 'layer', {width: 2, height: 2, data: rgba(2, 2, 1)});
  const b = cache.upload('b', 'layer', {width: 2, height: 2, data: rgba(2, 2, 2)});
  assert.equal(cache.pin('a'), true);
  assert.equal(cache.pin('missing'), false);
  cache.upload('c', 'layer', {width: 2, height: 2, data: rgba(2, 2, 3)});
  assert.deepEqual(cache.keys(), ['a', 'c'], 'pinned a survives; b is the victim');
  assert.deepEqual(gl.deleted, [b.texture]);
  assert.equal(cache.stats.bytes, 32);
  assert.equal(cache.unpin('a'), true);
  cache.upload('d', 'layer', {width: 2, height: 2, data: rgba(2, 2, 4)});
  assert.deepEqual(cache.keys(), ['c', 'd'], 'unpinned a becomes evictable (LRU)');
  assert.deepEqual(gl.deleted, [b.texture, a.texture]);
  cache.dispose();
  assertZeroLeak(gl);
});

test('all-pinned overflow is tolerated temporarily, then drains on unpin+upload', () => {
  const {gl, cache} = makeCache({maxBytes: 32});
  cache.upload('a', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 1)});
  cache.upload('b', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 2)});
  cache.pin('a');
  cache.pin('b');
  const c = cache.upload('c', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 3)});
  assert.equal(cache.stats.bytes, 48, 'over budget while every older entry is pinned');
  assert.equal(cache.stats.entries, 3);
  assert.equal(cache.stats.evictions, 0);
  cache.unpin('a');
  cache.unpin('b');
  cache.upload('d', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 4)});
  // 64 -> evict a (48) -> evict b (32): exactly at budget, c survives.
  assert.deepEqual(cache.keys(), ['c', 'd']);
  assert.equal(cache.stats.bytes, 32);
  assert.equal(cache.stats.evictions, 2);
  assert.equal(c.kind, 'graphic');
  cache.dispose();
  assertZeroLeak(gl);
});

test('a single texture larger than the budget is kept and evicts everything else', () => {
  const {gl, cache} = makeCache({maxBytes: 16});
  const a = cache.upload('a', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 1)});
  const big = cache.upload('big', 'graphic', {width: 4, height: 4, data: rgba(4, 4, 2)});
  assert.deepEqual(cache.keys(), ['big']);
  assert.equal(cache.stats.bytes, 64);
  assert.deepEqual(gl.deleted, [a.texture]);
  // The next small upload evicts the oversize entry.
  cache.upload('c', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 3)});
  assert.deepEqual(cache.keys(), ['c']);
  assert.equal(cache.stats.bytes, 16);
  assert.equal(big.bytes, 64);
  cache.dispose();
  assertZeroLeak(gl);
});

// --- In-place updates / replacement -----------------------------------------

test('same-size re-upload reuses the texture via texSubImage2D (graphic and dynamic)', () => {
  const {gl, cache} = makeCache();
  const first = rgba(2, 2, 1);
  const second = rgba(2, 2, 2);
  const g = cache.upload('sprite', 'graphic', {width: 2, height: 2, data: first});
  const g2 = cache.upload('sprite', 'graphic', {width: 2, height: 2, data: second});
  assert.equal(g2, g);
  assert.equal(g2.texture, g.texture);
  assert.equal(gl.created.length, 1, 'no new texture');
  assert.equal(gl.deleted.length, 0, 'no delete');
  assert.equal(gl.uploads.length, 2);
  assert.equal(gl.uploads[1].type, 'texSub');
  assert.equal(gl.uploads[1].pixels, second);
  assert.equal(gl.uploads[1].x, 0);
  assert.equal(gl.uploads[1].y, 0);
  assert.equal(cache.stats.updates, 1);
  assert.equal(cache.stats.creates, 1);
  assert.equal(cache.stats.hits, 1, 'reuse counts as a hit');

  const frame1 = {width: 2, height: 2, frame: 1};
  const frame2 = {width: 2, height: 2, frame: 2};
  const d = cache.updateDynamic('gan', frame1);
  const d2 = cache.updateDynamic('gan', frame2);
  assert.equal(d2.texture, d.texture);
  assert.equal(gl.uploads.at(-1).type, 'texSub');
  assert.equal(gl.uploads.at(-1).pixels, frame2);
  assert.equal(cache.stats.updates, 2);
  assertStraightAlphaUploads(gl);
  cache.dispose();
  assertZeroLeak(gl);
});

test('size or kind change replaces the entry: old texture deleted exactly once', () => {
  const {gl, cache} = makeCache();
  const a = cache.upload('k', 'dynamic', {width: 2, height: 2, data: rgba(2, 2, 1)});
  const b = cache.updateDynamic('k', {width: 4, height: 1, data: rgba(4, 1, 2)});
  assert.notEqual(b.texture, a.texture);
  assert.deepEqual(gl.deleted, [a.texture]);
  assert.equal(b.width, 4);
  assert.equal(b.height, 1);
  assert.equal(b.bytes, 16);
  assert.equal(cache.stats.bytes, 16);
  assert.equal(cache.stats.creates, 2);
  assert.equal(cache.stats.updates, 0);
  assert.equal(cache.stats.evictions, 0, 'replacement is not a budget eviction');
  // Kind change at the same size also replaces.
  const c = cache.upload('k', 'graphic', {width: 4, height: 1, data: rgba(4, 1, 3)});
  assert.equal(c.kind, 'graphic');
  assert.notEqual(c.texture, b.texture);
  assert.deepEqual(gl.deleted, [a.texture, b.texture]);
  assertStraightAlphaUploads(gl);
  cache.dispose();
  assertZeroLeak(gl);
});

// --- Tonecurve LUT -----------------------------------------------------------

test('tonecurve LUT bytes pack (R[i], G[i], B[i], 255) per texel', () => {
  const identity = toneCurve('identity');
  const bytes = siglusToneCurveLutBytes(identity);
  assert.equal(bytes.length, 256 * 4);
  assert.deepEqual([...bytes.subarray(0, 8)], [0, 0, 0, 255, 1, 1, 1, 255]);
  assert.deepEqual([...bytes.subarray(255 * 4)], [255, 255, 255, 255]);
  const inverted = siglusToneCurveLutBytes(toneCurve('inverted'));
  assert.deepEqual([...inverted.subarray(0, 4)], [255, 255, 255, 255]);
  assert.deepEqual([...inverted.subarray(200 * 4, 200 * 4 + 4)], [55, 55, 55, 255]);
  // Distinct channels stay in their lanes.
  const split = {
    channels: [
      Uint8Array.from({length: 256}, (_, i) => i),
      Uint8Array.from({length: 256}, () => 7),
      Uint8Array.from({length: 256}, (_, i) => 255 - i),
    ],
    monochrome: 0,
  };
  const packed = siglusToneCurveLutBytes(split);
  assert.deepEqual([...packed.subarray(10 * 4, 10 * 4 + 4)], [10, 7, 245, 255]);
  assert.throws(
    () => siglusToneCurveLutBytes({channels: [new Uint8Array(255)], monochrome: 0}),
    TypeError,
  );
  assert.throws(() => siglusToneCurveLutBytes(null), TypeError);
  assert.equal(siglusToneCurveTextureKey(3), 'tone-curve:3');
  assert.equal(siglusToneCurveTextureKey(0), 'tone-curve:0');
});

test('uploadToneCurve creates a 256x1 NEAREST LUT and refreshes it in place', () => {
  const {gl, cache} = makeCache();
  const handle = cache.uploadToneCurve(5, toneCurve('identity'));
  assert.equal(handle.key, 'tone-curve:5');
  assert.equal(handle.kind, 'toneCurve');
  assert.equal(handle.width, 256);
  assert.equal(handle.height, 1);
  assert.equal(handle.bytes, 1024);
  const up = gl.uploads[0];
  assert.equal(up.type, 'texImage');
  assert.equal(up.width, 256);
  assert.equal(up.height, 1);
  assert.ok(up.pixels instanceof Uint8Array);
  assert.deepEqual([...up.pixels.subarray(3 * 4, 3 * 4 + 4)], [3, 3, 3, 255]);
  const params = gl.paramsFor(handle.texture);
  assert.equal(params.get(gl.TEXTURE_MIN_FILTER), gl.NEAREST);
  assert.equal(params.get(gl.TEXTURE_MAG_FILTER), gl.NEAREST);
  assert.equal(params.get(gl.TEXTURE_WRAP_S), gl.CLAMP_TO_EDGE);
  // Changed curve for the same slot updates in place.
  const again = cache.uploadToneCurve(5, toneCurve('inverted'));
  assert.equal(again.texture, handle.texture);
  assert.equal(gl.uploads.at(-1).type, 'texSub');
  assert.deepEqual([...gl.uploads.at(-1).pixels.subarray(0, 4)], [255, 255, 255, 255]);
  assert.equal(cache.stats.creates, 1);
  assert.equal(cache.stats.updates, 1);
  assertStraightAlphaUploads(gl);
  cache.dispose();
  assertZeroLeak(gl);
});

test('uploadToneCurve skips the texSubImage upload for a byte-identical LUT', () => {
  const {gl, cache} = makeCache();
  const handle = cache.uploadToneCurve(7, toneCurve('identity'));
  const uploadsAfterCreate = gl.uploads.length;
  const hitsAfterCreate = cache.stats.hits;
  // Presenters resolve the curve per quad per frame: same bytes must not
  // re-upload, but must still count as a cache hit on the same texture.
  const again = cache.uploadToneCurve(7, toneCurve('identity'));
  assert.equal(again.texture, handle.texture);
  assert.equal(gl.uploads.length, uploadsAfterCreate);
  assert.equal(cache.stats.updates, 0);
  assert.equal(cache.stats.hits, hitsAfterCreate + 1);
  // A changed curve for the same slot still refreshes in place.
  const changed = cache.uploadToneCurve(7, toneCurve('inverted'));
  assert.equal(changed.texture, handle.texture);
  assert.equal(gl.uploads.at(-1).type, 'texSub');
  assert.equal(cache.stats.updates, 1);
  cache.dispose();
  assertZeroLeak(gl);
});

// --- Validation --------------------------------------------------------------

test('validation rejects bad options, keys, sizes and short data without GL allocation', () => {
  const gl = new MockGl();
  assert.throws(() => new SiglusTextureCache(gl, {maxBytes: 0}), TypeError);
  assert.throws(() => new SiglusTextureCache(gl, {maxBytes: -1}), TypeError);
  assert.throws(() => new SiglusTextureCache(gl, {maxBytes: Infinity}), TypeError);
  assert.throws(() => new SiglusTextureCache(gl, {maxBytes: Number.NaN}), TypeError);
  assert.throws(() => new SiglusTextureCache(gl, {maxEntries: 0}), TypeError);
  assert.throws(() => new SiglusTextureCache(gl, {maxEntries: 1.5}), TypeError);
  assert.throws(() => new SiglusTextureCache(null), TypeError);
  assert.equal(gl.created.length, 0);

  const {gl: gl2, cache} = makeCache({}, {maxTextureSize: 8});
  const good = {width: 2, height: 2, data: rgba(2, 2, 1)};
  assert.throws(() => cache.upload('', 'graphic', good), TypeError);
  assert.throws(() => cache.upload('k', 'bogus', good), TypeError);
  assert.throws(
    () => cache.upload('k', 'graphic', {width: 0, height: 2, data: rgba(2, 2, 1)}),
    TypeError,
  );
  assert.throws(
    () => cache.upload('k', 'graphic', {width: -1, height: 2, data: rgba(2, 2, 1)}),
    TypeError,
  );
  assert.throws(
    () => cache.upload('k', 'graphic', {width: 1.5, height: 2, data: rgba(2, 2, 1)}),
    TypeError,
  );
  assert.throws(
    () => cache.upload('k', 'graphic', {width: 9, height: 1, data: rgba(9, 1, 1)}),
    TypeError,
    'exceeds MAX_TEXTURE_SIZE',
  );
  assert.throws(
    () => cache.upload('k', 'graphic', {width: 2, height: 2, data: new Uint8Array(15)}),
    TypeError,
    'short data',
  );
  assert.throws(
    () => cache.upload('k', 'graphic', {width: 2, height: 2, data: [1, 2, 3]}),
    TypeError,
    'non-view data',
  );
  assert.throws(() => cache.upload('k', 'graphic', null), TypeError);
  assert.throws(() => cache.uploadToneCurve(-1, toneCurve('identity')), TypeError);
  assert.throws(() => cache.uploadToneCurve(1.5, toneCurve('identity')), TypeError);
  assert.equal(gl2.created.length, 0, 'no allocation on validation failure');
  assert.equal(cache.stats.entries, 0);
  cache.dispose();
});

test('createTexture failure throws and leaves existing entries untouched', () => {
  const {gl, cache} = makeCache();
  const a = cache.upload('a', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 1)});
  gl.failCreate = true;
  assert.throws(
    () => cache.upload('b', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 2)}),
    /allocation failed/,
  );
  assert.equal(cache.has('b'), false);
  assert.equal(cache.get('a').texture, a.texture);
  assert.equal(cache.stats.bytes, 16);
  assert.equal(cache.stats.creates, 1);
  assert.equal(gl.deleted.length, 0);
  gl.failCreate = false;
  cache.dispose();
  assertZeroLeak(gl);
});

// --- remove / dispose --------------------------------------------------------

test('remove deletes exactly once and reports absence afterwards', () => {
  const {gl, cache} = makeCache();
  const a = cache.upload('a', 'graphic', {width: 1, height: 1, data: rgba(1, 1, 1)});
  assert.equal(cache.remove('a'), true);
  assert.deepEqual(gl.deleted, [a.texture]);
  assert.equal(cache.remove('a'), false);
  assert.equal(gl.deleted.length, 1, 'second remove does not delete again');
  assert.equal(cache.stats.entries, 0);
  assert.equal(cache.stats.bytes, 0);
  assert.equal(cache.stats.evictions, 0, 'explicit remove is not an eviction');
  assert.equal(cache.get('a'), undefined);
  // Pinned entries are still removable explicitly.
  const p = cache.upload('p', 'layer', {width: 1, height: 1, data: rgba(1, 1, 2)});
  cache.pin('p');
  assert.equal(cache.remove('p'), true);
  assert.deepEqual(gl.deleted, [a.texture, p.texture]);
  cache.dispose();
  assertZeroLeak(gl);
});

test('dispose deletes every live texture exactly once, is idempotent, and is terminal', () => {
  const {gl, cache} = makeCache();
  cache.upload('a', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 1)});
  cache.upload('b', 'mask', {width: 2, height: 2, data: rgba(2, 2, 2)});
  cache.pin('a');
  cache.dispose();
  assert.equal(gl.deleted.length, 2);
  assertZeroLeak(gl);
  cache.dispose();
  cache.dispose();
  assert.equal(gl.deleted.length, 2, 'repeat dispose deletes nothing more');
  assert.deepEqual(gl.doubleDeletes, []);
  assert.equal(cache.stats.entries, 0);
  assert.equal(cache.stats.bytes, 0);
  assert.equal(cache.get('a'), undefined);
  assert.equal(cache.has('a'), false);
  assert.equal(cache.remove('a'), false);
  assert.equal(cache.pin('a'), false);
  assert.throws(
    () => cache.upload('c', 'graphic', {width: 1, height: 1, data: rgba(1, 1, 1)}),
    /disposed/,
  );
  assert.throws(
    () => cache.updateDynamic('c', {width: 1, height: 1, data: rgba(1, 1, 1)}),
    /disposed/,
  );
  assert.throws(() => cache.uploadToneCurve(0, toneCurve('identity')), /disposed/);
});

test('dispose on a lost context drops records without GL deletes', () => {
  const {gl, cache} = makeCache();
  cache.upload('a', 'graphic', {width: 1, height: 1, data: rgba(1, 1, 1)});
  gl.contextLostFlag = true;
  cache.dispose();
  assert.equal(gl.deleted.length, 0, 'GPU objects are already gone');
  assert.equal(cache.stats.entries, 0);
  assert.equal(gl.live.size, 1, 'mock texture remains only as lost-context residue');
  cache.dispose();
  assert.equal(gl.deleted.length, 0);
});

// --- Context loss / recovery ---------------------------------------------------

test('invalidateAll forgets records without deletes; uploads throw until restored', () => {
  const {gl, cache} = makeCache();
  cache.upload('a', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 1)});
  cache.upload('b', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 2)});
  const createdBefore = gl.created.length;
  cache.invalidateAll();
  assert.equal(gl.deleted.length, 0, 'invalidateAll makes no GL deletes');
  assert.equal(cache.stats.entries, 0);
  assert.equal(cache.stats.bytes, 0);
  assert.equal(cache.stats.creates, createdBefore, 'counters survive invalidation');
  assert.equal(cache.contextLost, true);
  assert.equal(cache.has('a'), false);
  assert.deepEqual(cache.keys(), []);

  gl.contextLostFlag = true;
  assert.throws(
    () => cache.upload('c', 'graphic', {width: 1, height: 1, data: rgba(1, 1, 1)}),
    /context is lost/,
  );
  assert.equal(gl.created.length, createdBefore, 'no allocation while lost');

  gl.contextLostFlag = false;
  cache.handleContextRestored();
  assert.equal(cache.contextLost, false);
  const c = cache.upload('c', 'graphic', {width: 1, height: 1, data: rgba(1, 1, 1)});
  assert.ok(c.texture);
  assert.equal(cache.stats.creates, createdBefore + 1);
  assert.equal(cache.stats.bytes, 4);
  assertStraightAlphaUploads(gl);
  cache.dispose();
});

test('manual invalidateAll with a live context recovers lazily on the next upload', () => {
  const {gl, cache} = makeCache();
  cache.upload('a', 'graphic', {width: 1, height: 1, data: rgba(1, 1, 1)});
  cache.invalidateAll();
  assert.equal(cache.contextLost, true);
  // No restored call: the live-context check clears the stale flag.
  const b = cache.upload('b', 'graphic', {width: 1, height: 1, data: rgba(1, 1, 2)});
  assert.ok(b.texture);
  assert.equal(cache.contextLost, false);
  assert.equal(gl.deleted.length, 0);
  cache.dispose();
});

test('canvas webglcontextlost/restored events drive invalidation and recovery', () => {
  const target = new MockContextTarget();
  const gl = new MockGl();
  const cache = new SiglusTextureCache(gl, {contextTarget: target});
  assert.equal(target.listenerCount('webglcontextlost'), 1);
  assert.equal(target.listenerCount('webglcontextrestored'), 1);
  cache.upload('a', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 1)});

  gl.contextLostFlag = true;
  target.dispatch('webglcontextlost');
  assert.equal(target.prevented, 1, 'lost event is prevented so restore can happen');
  assert.equal(cache.stats.entries, 0);
  assert.equal(gl.deleted.length, 0);
  assert.equal(cache.contextLost, true);
  assert.throws(
    () => cache.upload('b', 'graphic', {width: 1, height: 1, data: rgba(1, 1, 1)}),
    /context is lost/,
  );

  gl.contextLostFlag = false;
  target.dispatch('webglcontextrestored');
  assert.equal(cache.contextLost, false);
  cache.upload('b', 'graphic', {width: 1, height: 1, data: rgba(1, 1, 1)});
  assert.equal(cache.has('b'), true);

  cache.dispose();
  assert.equal(target.listenerCount('webglcontextlost'), 0, 'dispose detaches listeners');
  assert.equal(target.listenerCount('webglcontextrestored'), 0);
  target.dispatch('webglcontextlost');
  assert.equal(target.prevented, 1, 'no listener remains to preventDefault');
});

// --- Mixed zero-leak scenario --------------------------------------------------

test('mixed scenario (evict + remove + replace + update + dispose) leaks nothing', () => {
  const {gl, cache} = makeCache({maxBytes: 48});
  cache.upload('g1', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 1)}); // 16
  cache.upload('g2', 'graphic', {width: 2, height: 2, data: rgba(2, 2, 2)}); // 16
  cache.uploadToneCurve(1, toneCurve('identity')); // 1024 bytes: evicts g1, g2, keeps LUT
  assert.deepEqual(cache.keys(), [siglusToneCurveTextureKey(1)]);
  cache.upload('dyn', 'dynamic', {width: 2, height: 2, data: rgba(2, 2, 3)});
  cache.updateDynamic('dyn', {width: 2, height: 2, data: rgba(2, 2, 4)}); // subimage
  cache.updateDynamic('dyn', {width: 4, height: 1, data: rgba(4, 1, 5)}); // replace
  cache.upload('mask', 'mask', {width: 1, height: 1, data: rgba(1, 1, 6)});
  assert.equal(cache.remove('mask'), true);
  cache.get('dyn');
  cache.dispose();
  assertZeroLeak(gl);
  assertStraightAlphaUploads(gl);
});
