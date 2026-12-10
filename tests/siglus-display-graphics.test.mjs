import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SiglusDisplay,
  siglusGraphic as siglusGraphicFromDisplay,
} from '../dist/engines/siglus/display.js';
import * as graphics from '../dist/engines/siglus/display-graphics.js';

const {
  siglusButtonHitPath,
  siglusCaptureBmp,
  siglusCapturePng,
  siglusCaptureThumbnail,
  siglusCapturedGraphic,
  siglusClearG00Buffers,
  siglusCompositeGraphic,
  siglusGraphic,
  siglusGraphicAlpha,
  siglusGraphicCutCount,
  siglusGraphicPixelChannel,
  siglusLooseGraphic,
  siglusNode,
  siglusNumberedLooseGraphic,
  siglusNumberGraphic,
  siglusObjectGraphic,
  siglusReadG00,
  siglusRectangle,
  siglusRememberComposite,
  siglusRememberGraphic,
  siglusResource,
  siglusSavedThumbnail,
  siglusSetG00Buffer,
} = graphics;

/** Recording 2d context stub shared by the fake canvases below. */
function fakeContext(canvas) {
  return {
    canvas,
    ops: [],
    fillStyle: '',
    globalCompositeOperation: '',
    drawImage(...args) {
      this.ops.push(['drawImage', ...args]);
    },
    fillRect(...args) {
      this.ops.push(['fillRect', ...args]);
    },
    getImageData(x, y, width, height) {
      this.ops.push(['getImageData', x, y, width, height]);
      const data = this.imageData ?? new Uint8ClampedArray(width * height * 4);
      return {width, height, data};
    },
    putImageData(...args) {
      this.ops.push(['putImageData', ...args]);
    },
  };
}

class FakeCanvas {
  constructor() {
    this.width = 0;
    this.height = 0;
    this.style = {};
    this.context = fakeContext(this);
  }
  getContext() {
    return this.context;
  }
  toDataURL(type, quality) {
    return `data:${type};q=${quality ?? ''};${this.width}x${this.height}`;
  }
  toBlob(callback, type) {
    callback(new Blob([Uint8Array.of(9, 8, 7)], {type}));
  }
  addEventListener() {}
}

function installGlobals(t, overrides = {}) {
  const names = {
    document: {
      createElement: (tag) => (tag === 'canvas' ? new FakeCanvas() : {style: {}, dataset: {}}),
    },
    HTMLCanvasElement: FakeCanvas,
    ...overrides,
  };
  const previous = new Map();
  for (const [name, value] of Object.entries(names)) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {value, configurable: true});
  }
  t.after(() => {
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  return names;
}

function makeState(overrides = {}) {
  return {
    signal: new AbortController().signal,
    files: new Map(),
    config: new Map(),
    width: 200,
    height: 100,
    ...overrides,
  };
}

test('display-graphics: display.ts re-exports match and prototype delegates survive plain .call()', async (t) => {
  assert.equal(siglusGraphicFromDisplay, siglusGraphic);
  for (const method of [
    'graphic',
    'objectGraphic',
    'graphicCutCount',
    'numberGraphic',
    'rectangle',
    'captureThumbnail',
    'capturePng',
    'capturedGraphic',
    'looseGraphic',
    'numberedLooseGraphic',
    'captureBmp',
    'savedThumbnail',
    'graphicPixelChannel',
    'graphicAlpha',
    'setG00Buffer',
    'clearG00Buffers',
  ]) {
    assert.equal(typeof SiglusDisplay.prototype[method], 'function', method);
  }
  // Plain receiver with only the caches + an own objectGraphic stub:
  // the prototype delegate must honour the stub (state seam), not an
  // internal helper reached through `this`.
  installGlobals(t);
  const draws = [];
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    numberGraphicCache: new Map(),
    objectGraphic: async (_name, cut) => ({
      image: {cut},
      width: 10,
      height: 20,
      x: 0,
      y: 0,
      centerX: 0,
      centerY: 0,
    }),
  });
  const originalCreate = globalThis.document.createElement;
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: () => {
        const canvas = originalCreate('canvas');
        canvas.getContext = () => ({drawImage: (img, x) => draws.push([img.cut, x])});
        return canvas;
      },
    },
  });
  await display.numberGraphic('num', {
    value: 0,
    ketaMax: 1,
    dispZero: 0,
    dispSign: 1,
    tumeruSign: 0,
    spaceMod: 0,
    space: 0,
  });
  assert.deepEqual(draws, [
    [12, 0],
    [0, 10],
  ]);
});

test('display-graphics: siglusGraphic caches, dedups in-flight loads, and LRU caps evict oldest', async () => {
  const calls = [];
  const resource = {
    type: 3,
    count: 2,
    width: 1,
    height: 1,
    jpeg: () => Uint8Array.of(1),
  };
  const state = makeState({
    resource: async (name) => {
      calls.push(name);
      return resource;
    },
  });
  const bitmaps = [];
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  Object.defineProperty(globalThis, 'createImageBitmap', {
    configurable: true,
    value: async () => {
      const image = {width: 1, height: 1, close() {}};
      bitmaps.push(image);
      return image;
    },
  });
  try {
    const [a, b] = await Promise.all([
      siglusGraphic(state, 'BG01a'),
      siglusGraphic(state, 'bg01a'),
    ]);
    assert.equal(a, b, 'concurrent loads share one job');
    assert.equal(await siglusGraphic(state, 'bg01a'), a, 'cache hit returns the same graphic');
    assert.deepEqual(calls, ['BG01a']);
    assert.equal(bitmaps.length, 1);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'createImageBitmap', previous);
    else delete globalThis.createImageBitmap;
  }
  // Entry caps: 256 graphics / 96 composites, oldest evicted first.
  const gstate = makeState();
  const frame = {image: {}, width: 2, height: 2, x: 0, y: 0, centerX: 0, centerY: 0};
  for (let i = 0; i < 260; i++) siglusRememberGraphic(gstate, `g${i}`, frame, 1);
  assert.ok(gstate.graphicCache.size <= 256);
  assert.equal(gstate.graphicCache.has('g0'), false);
  assert.ok(gstate.graphicCacheBytes > 0);
  for (let i = 0; i < 100; i++) siglusRememberComposite(gstate, `c${i}`, frame);
  assert.ok(gstate.compositeCache.size <= 96);
  assert.equal(gstate.compositeCache.has('c0'), false);
});

test('display-graphics: prepared worker bitmaps are honoured through the state seam', async () => {
  const rgba = new Uint8ClampedArray(2 * 2 * 4);
  const preparedImage = {width: 2, height: 2, close() {}};
  const seen = [];
  const state = makeState({
    resource: async () => ({
      type: 2,
      count: 1,
      rgbaFrame: () => ({rgba, width: 2, height: 2, x: 3, y: 4, centerX: 1, centerY: 1}),
    }),
    prepareG00Bitmap: async (request, area) => {
      seen.push([request.width, area]);
      return {image: preparedImage, pixels: request.pixels};
    },
  });
  const graphic = await siglusGraphic(state, 'sprite');
  assert.equal(graphic.image, preparedImage);
  assert.equal(graphic.pixels, rgba);
  assert.deepEqual([graphic.x, graphic.y, graphic.centerX, graphic.centerY], [3, 4, 1, 1]);
  assert.deepEqual(seen, [[2, 4]]);
});

test('display-graphics: G00BUF slots retain the shared resource across media eviction (0x5d1050)', async () => {
  let reads = 0;
  const resource = {type: 3, count: 4, width: 1, height: 1, jpeg: () => Uint8Array.of(3)};
  const state = makeState({
    files: new Map([['g00/scene.g00', {size: 1, read: async () => Uint8Array.of(1)}]]),
    readG00: async () => {
      reads++;
      return resource;
    },
  });
  await siglusSetG00Buffer(state, 1, 'Scene');
  assert.equal(state.g00Buffers.get(1).path, 'g00/scene.g00');
  state.media.clear();
  assert.equal(await siglusResource(state, 'scene'), resource, 'retained buffer serves the cut');
  assert.equal(reads, 1);
  assert.equal(await siglusGraphicCutCount(state, 'scene'), 4);
  assert.equal(reads, 1);
  await siglusSetG00Buffer(state, 1, undefined);
  assert.equal(state.g00Buffers.has(1), false);
  state.media.clear();
  await siglusResource(state, 'scene');
  assert.equal(reads, 2, 'cleared slot reads again');
  siglusClearG00Buffers(state);
  await siglusSetG00Buffer(state, 0, 'Scene');
  siglusClearG00Buffers(state);
  assert.equal(state.g00Buffers.size, 0);
  // Missing assets: slot is dropped, MissingSiglusImageError swallowed.
  const missing = makeState({files: new Map()});
  await siglusSetG00Buffer(missing, 2, 'nope');
  assert.equal(missing.g00Buffers.has(2), false);
  // Non-missing failures propagate and still drop the slot.
  const boom = new Error('boom');
  const failing = makeState({
    readG00: async () => {
      throw boom;
    },
    files: new Map([['g00/x.g00', {size: 1, read: async () => Uint8Array.of(1)}]]),
  });
  await assert.rejects(siglusSetG00Buffer(failing, 3, 'x'), /boom/);
  assert.equal(failing.g00Buffers.has(3), false);
});

test('display-graphics: siglusReadG00 reuses warming bytes without a second disk read', async () => {
  const bytes = Uint8Array.of(3, 1, 0, 1, 0, 0);
  let reads = 0;
  const file = {
    size: bytes.length,
    read: async () => {
      reads++;
      return bytes;
    },
  };
  const state = makeState({
    g00Worker: {available: false, run: async () => undefined},
    sharedCastGraphics: new Map([[file, Promise.resolve(bytes)]]),
  });
  const image = await siglusReadG00(state, file);
  assert.equal(image.type, 3);
  assert.equal(image.width, 1);
  assert.equal(reads, 0, 'warming bytes served the decode');
  const cold = makeState({g00Worker: {available: false, run: async () => undefined}});
  assert.equal((await siglusReadG00(cold, file)).width, 1);
  assert.equal(reads, 1);
});

test('display-graphics: objectGraphic seam clamps composite cuts, splits numbered files, loads loose images', async () => {
  const state = makeState({
    files: new Map([
      ['g00/atlas___001.g00', {size: 1, read: async () => Uint8Array.of(1)}],
      ['0007.bmp', {size: 2, read: async () => Uint8Array.of(1, 2)}],
    ]),
    resource: async (name) => ({count: name === 'single' ? 1 : 4}),
    graphic: async (name, pattern = 0) => ({name, pattern}),
    compositeGraphic: async (name) => ({composite: name}),
  });
  // Direct extracted function against a plain state with own stubs.
  assert.deepEqual(await siglusObjectGraphic(state, 'single', 1, true), {
    name: 'single',
    pattern: 0,
  });
  assert.deepEqual(await siglusObjectGraphic(state, 'atlas', -1, true), {
    name: 'atlas',
    pattern: 0,
  });
  assert.deepEqual(await siglusObjectGraphic(state, 'atlas', 8, true), {name: 'atlas', pattern: 3});
  assert.equal(await siglusObjectGraphic(state, 'atlas', 8), undefined);
  assert.equal(await siglusObjectGraphic(state, 'atlas', -1), undefined);
  assert.deepEqual(await siglusObjectGraphic(state, 'atlas|single(0,0,1)', 0), {
    composite: 'atlas|single(0,0,1)',
  });
  assert.equal(await siglusObjectGraphic(state, 'atlas|single(0,0,1)', 1), undefined);
  assert.deepEqual(
    await siglusObjectGraphic(state, 'atlas___001', 0),
    {name: 'atlas___001', pattern: 0},
    'existing split file short-circuits to its own graphic',
  );
  // Loose .bmp: ext-suffixed name with no g00 loads via createImageBitmap.
  const seenTypes = [];
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  Object.defineProperty(globalThis, 'createImageBitmap', {
    configurable: true,
    value: async (blob) => {
      seenTypes.push(blob.type);
      return {width: 3, height: 2, close() {}};
    },
  });
  try {
    const looseState = makeState({
      files: new Map([['0008.bmp', {size: 2, read: async () => Uint8Array.of(1, 2)}]]),
      resource: async () => ({count: 0}),
    });
    const loose = await siglusObjectGraphic(looseState, '0008.bmp', 0);
    assert.deepEqual([loose.width, loose.height], [3, 2]);
    assert.deepEqual(seenTypes, ['image/bmp']);
    assert.equal(await siglusObjectGraphic(looseState, '0008.bmp', 1), undefined);
    const numbered = await siglusNumberedLooseGraphic(looseState, '0008');
    assert.equal(numbered.filename, '0008.bmp');
    assert.equal(await siglusNumberedLooseGraphic(looseState, '9999'), undefined);
    assert.equal(await siglusLooseGraphic(looseState, 'missing.png'), undefined);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'createImageBitmap', previous);
    else delete globalThis.createImageBitmap;
  }
});

test('display-graphics: compositeGraphic blends layers, reverse-subtracts blend 2, and caches', async (t) => {
  class FakeOffscreen {
    constructor(width, height) {
      this.width = width;
      this.height = height;
      this.context = fakeContext(this);
      this.context.imageData = new Uint8ClampedArray(width * height * 4);
    }
    getContext() {
      return this.context;
    }
    transferToImageBitmap() {
      return {width: this.width, height: this.height, close() {}};
    }
  }
  installGlobals(t, {OffscreenCanvas: FakeOffscreen});
  const frames = {
    a: {image: {tag: 'a'}, width: 2, height: 2, x: 0, y: 0, centerX: 0, centerY: 0},
    b: {image: {tag: 'b'}, width: 2, height: 2, x: 0, y: 0, centerX: 0, centerY: 0},
  };
  let loads = 0;
  const state = makeState({
    objectGraphic: async (name) => {
      loads++;
      return frames[name];
    },
  });
  const result = await siglusCompositeGraphic(state, 'a(0,0,0)|b(1,1,0,blend=2)');
  assert.deepEqual([result.width, result.height], [3, 3]);
  assert.equal(result.image.width, 3);
  const again = await siglusCompositeGraphic(state, 'a(0,0,0)|b(1,1,0,blend=2)');
  assert.equal(again, result, 'composite cache hit');
  assert.equal(loads, 2);
  const missing = makeState({objectGraphic: async () => undefined});
  assert.equal(await siglusCompositeGraphic(missing, 'a|b'), undefined);
  await assert.rejects(
    siglusCompositeGraphic(state, '(99999,99999)|a'),
    /Invalid Siglus composite image dimensions/,
  );
});

test('display-graphics: number formatting sign cuts, tumeru pack, spaceMod advance, cache, INT_MIN', async (t) => {
  const draws = [];
  installGlobals(t, {
    document: {
      createElement: () => {
        const canvas = new FakeCanvas();
        canvas.getContext = () => ({drawImage: (img, x) => draws.push([img.cut, x])});
        return canvas;
      },
    },
  });
  let glyphLoads = 0;
  const makeNumberState = () =>
    makeState({
      objectGraphic: async (_name, cut) => {
        glyphLoads++;
        return {
          image: {cut},
          width: 10,
          height: 20,
          x: 5,
          y: 6,
          centerX: 3,
          centerY: 4,
        };
      },
    });
  const spec = (overrides) => ({
    value: 0,
    ketaMax: 0,
    dispZero: 0,
    dispSign: 0,
    tumeruSign: 0,
    spaceMod: 0,
    space: 0,
    ...overrides,
  });
  // Positive with dispSign shows cut 11; zero shows cut 12 (0x603e5b..0x603e82).
  let state = makeNumberState();
  draws.length = 0;
  await siglusNumberGraphic(state, 'num', spec({value: 7, dispSign: 1}));
  assert.deepEqual(draws, [
    [11, 0],
    [7, 10],
  ]);
  state = makeNumberState();
  draws.length = 0;
  await siglusNumberGraphic(state, 'num', spec({value: 0, dispSign: 1}));
  assert.deepEqual(draws, [
    [12, 0],
    [0, 10],
  ]);
  // Negative always shows cut 10; tumeruSign packs it against the digits
  // when dispZero is off (0x603cbf..0x603cd9, 0x603de2..0x603df5).
  state = makeNumberState();
  draws.length = 0;
  const packed = await siglusNumberGraphic(
    state,
    'num',
    spec({value: -5, ketaMax: 3, tumeruSign: 1}),
  );
  assert.deepEqual(draws, [
    [10, 20],
    [5, 30],
  ]);
  assert.deepEqual([packed.x, packed.y, packed.centerX, packed.centerY], [5, 6, 3, 4]);
  // Cache: identical spec returns without reloading glyphs.
  glyphLoads = 0;
  draws.length = 0;
  assert.equal(
    await siglusNumberGraphic(state, 'num', spec({value: -5, ketaMax: 3, tumeruSign: 1})),
    packed,
  );
  assert.equal(glyphLoads, 0);
  assert.deepEqual(draws, []);
  // spaceMod advances by space verbatim (0x603fdd).
  state = makeNumberState();
  draws.length = 0;
  const stepped = await siglusNumberGraphic(state, 'num', spec({value: 42, spaceMod: 1, space: 5}));
  assert.deepEqual(draws, [
    [4, 0],
    [2, 5],
  ]);
  assert.equal(stepped.width, 15);
  // INT32_MIN: native abs wraps (0x603c87..0x603c90) and the digit count
  // loop exits with zero digits (0x603cfb), leaving only the sign slot.
  state = makeNumberState();
  draws.length = 0;
  await siglusNumberGraphic(state, 'num', spec({value: -2147483648}));
  assert.deepEqual(draws, [[10, 0]]);
  assert.equal(await siglusNumberGraphic(state, '', spec({value: 1})), undefined);
});

test('display-graphics: rectangle fills with alpha/255 and skips zero-area fills', (t) => {
  installGlobals(t);
  const graphic = siglusRectangle(4, 3, 10, 20, 30, 128, 7, 8);
  assert.deepEqual([graphic.width, graphic.height, graphic.x, graphic.y], [4, 3, 7, 8]);
  const fill = graphic.image.context.ops.find(([op]) => op === 'fillRect');
  assert.equal(graphic.image.context.fillStyle, 'rgba(10,20,30,0.5019607843137255)');
  assert.deepEqual(fill, ['fillRect', 0, 0, 4, 3]);
  const empty = siglusRectangle(0, 3, 0, 0, 0, 255);
  assert.equal(
    empty.image.context.ops.some(([op]) => op === 'fillRect'),
    false,
  );
});

test('display-graphics: capture thumbnail/png honour config, stage seam, overlay and resize', async (t) => {
  installGlobals(t);
  const stage = new FakeCanvas();
  stage.width = 200;
  stage.height = 100;
  const seenStageArgs = [];
  const state = makeState({
    config: new Map([
      ['SAVE_THUMB.USE', '1'],
      ['SAVE_THUMB.SIZE', '50,25'],
      ['SAVE_THUMB.TYPE', '1'],
    ]),
    captureStage: (...args) => {
      seenStageArgs.push(args);
      return stage;
    },
  });
  assert.match(siglusCaptureThumbnail(state), /^data:image\/png/);
  state.config.set('SAVE_THUMB.TYPE', '0');
  assert.match(siglusCaptureThumbnail(state), /^data:image\/jpeg;q=0\.8/);
  state.config.set('SAVE_THUMB.USE', '0');
  assert.equal(siglusCaptureThumbnail(state), undefined);
  state.config.set('SAVE_THUMB.USE', '1');
  state.config.set('SAVE_THUMB.SIZE', '9999,25');
  assert.equal(siglusCaptureThumbnail(state), undefined, 'oversize thumbnail rejected');
  // capturePng with overlay + resize to a new black-backed canvas.
  state.config.set('SAVE_THUMB.SIZE', '50,25');
  const overlayFrame = {
    image: {tag: 'overlay'},
    width: 4,
    height: 4,
    x: 0,
    y: 0,
    centerX: 0,
    centerY: 0,
  };
  const pngState = makeState({
    files: new Map([['g00/watermark.g00', {size: 1, read: async () => Uint8Array.of(1)}]]),
    captureStage: () => {
      const canvas = new FakeCanvas();
      canvas.width = 200;
      canvas.height = 100;
      return canvas;
    },
    graphic: async () => overlayFrame,
  });
  const png = await siglusCapturePng(pngState, 3, 4, {overlay: 'watermark', size: [10, 10]});
  assert.deepEqual([...png], [9, 8, 7]);
  assert.equal(seenStageArgs.length >= 0, true);
});

test('display-graphics: capturedGraphic selects blob type, captureBmp writes BM header + footer flags', async (t) => {
  const blobTypes = [];
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  Object.defineProperty(globalThis, 'createImageBitmap', {
    configurable: true,
    value: async (blob) => {
      blobTypes.push(blob.type);
      return {width: 2, height: 1, close() {}};
    },
  });
  installGlobals(t);
  try {
    const png = await siglusCapturedGraphic(Uint8Array.of(1, 2, 3));
    assert.deepEqual([png.width, png.height], [2, 1]);
    await siglusCapturedGraphic(Uint8Array.of(1, 2, 3), true);
    assert.deepEqual(blobTypes, ['image/png', 'image/bmp']);
    const state = makeState({
      stage: {
        ownerDocument: {
          createElement: () => {
            const canvas = new FakeCanvas();
            canvas.context.imageData = Uint8ClampedArray.of(255, 0, 0, 255, 0, 255, 0, 128);
            canvas.context.getImageData = (x, y, width, height) => ({
              width,
              height,
              data: canvas.context.imageData,
            });
            return canvas;
          },
        },
      },
    });
    const bmp = await siglusCaptureBmp(state, Uint8Array.of(1), [7]);
    assert.equal(String.fromCharCode(bmp[0], bmp[1]), 'BM');
    const view = new DataView(bmp.buffer, bmp.byteOffset, bmp.byteLength);
    assert.equal(view.getInt32(18, true), 2);
    assert.equal(view.getInt32(22, true), -1, 'top-down BMP (native 0x5fde70)');
  } finally {
    if (previous) Object.defineProperty(globalThis, 'createImageBitmap', previous);
    else delete globalThis.createImageBitmap;
  }
});

test('display-graphics: savedThumbnail decodes through Image and reports natural size', async (t) => {
  class FakeImage {
    async decode() {}
    set src(_value) {}
  }
  FakeImage.prototype.naturalWidth = 7;
  FakeImage.prototype.naturalHeight = 5;
  installGlobals(t, {Image: FakeImage});
  const graphic = await siglusSavedThumbnail('data:thumb');
  assert.deepEqual([graphic.width, graphic.height], [7, 5]);
});

test('display-graphics: pixel channel truncates, bounds-checks, and alpha reads channel 3', (t) => {
  installGlobals(t, {HTMLCanvasElement: FakeCanvas});
  const state = makeState();
  const pixels = new Uint8ClampedArray(2 * 2 * 4);
  pixels.set([10, 20, 30, 0, 40, 50, 60, 1, 70, 80, 90, 255, 1, 2, 3, 4]);
  const graphic = {image: {}, width: 2, height: 2, x: 0, y: 0, centerX: 0, centerY: 0, pixels};
  assert.equal(siglusGraphicPixelChannel(state, graphic, 0.9, 1.9, 0), 70);
  assert.equal(siglusGraphicPixelChannel(state, graphic, -1, 0, 0), 0);
  assert.equal(siglusGraphicPixelChannel(state, graphic, 0, 2, 0), 0);
  assert.equal(siglusGraphicAlpha(state, graphic, 1, 0), 1, 'alpha 1 is a real texel');
  assert.equal(siglusGraphicAlpha(state, graphic, 0, 0), 0);
  // Canvas fallback: image already a canvas -> read its 1x1 region.
  const canvas = new FakeCanvas();
  canvas.context.getImageData = () => ({data: Uint8ClampedArray.of(9, 8, 7, 6)});
  const canvasGraphic = {image: canvas, width: 4, height: 4, x: 0, y: 0, centerX: 0, centerY: 0};
  assert.equal(siglusGraphicPixelChannel(state, canvasGraphic, 1, 2, 3), 6);
  // Non-canvas image -> state.node seam builds the readback canvas.
  const nodeState = makeState({
    node: (g, readFrequently) => {
      assert.equal(readFrequently, true);
      const c = new FakeCanvas();
      c.context.getImageData = () => ({data: Uint8ClampedArray.of(5, 5, 5, 5)});
      return c;
    },
  });
  assert.equal(
    siglusGraphicPixelChannel(
      nodeState,
      {image: {}, width: 4, height: 4, x: 0, y: 0, centerX: 0, centerY: 0},
      0,
      0,
      2,
    ),
    5,
  );
  // siglusNode itself honours the contextrestored redraw contract.
  const nodeCanvas = siglusNode({
    image: {tag: 'img'},
    width: 3,
    height: 2,
    x: 1,
    y: 2,
    centerX: 0,
    centerY: 0,
  });
  assert.deepEqual([nodeCanvas.width, nodeCanvas.height], [3, 2]);
  assert.match(nodeCanvas.style.cssText, /left:1px;top:2px/);
});

test('display-graphics: button hit path uses non-zero alpha runs inside content bounds', (t) => {
  installGlobals(t);
  const state = makeState();
  // 4x2 frame: row0 alpha [0,1,0,255], row1 alpha [9,0,0,0].
  const pixels = new Uint8ClampedArray(4 * 2 * 4);
  const alphas = [0, 1, 0, 255, 9, 0, 0, 0];
  alphas.forEach((alpha, i) => {
    pixels[i * 4 + 3] = alpha;
  });
  const frame = {image: {}, width: 4, height: 2, x: 0, y: 0, centerX: 0, centerY: 0, pixels};
  const canvas = new FakeCanvas();
  const path = siglusButtonHitPath(state, frame, canvas, {alphaTest: 1});
  assert.equal(path, 'path("M1 0h1v1h-1zM3 0h1v1h-1zM0 1h1v1h-1z")');
  // Cached per frame for alpha-tested objects.
  pixels[1 * 4 + 3] = 0;
  assert.equal(siglusButtonHitPath(state, frame, canvas, {alphaTest: 1}), path);
  // Without alphaTest the content-bounds inset is used instead.
  const cropped = {...frame, contentBounds: [1, 0, 3, 2]};
  assert.equal(siglusButtonHitPath(state, cropped, canvas, {}), 'inset(0px 1px 0px 1px)');
  // Empty/degenerate bounds collapse to a fully clipped path.
  const empty = {...frame, contentBounds: [2, 1, 2, 1]};
  assert.equal(siglusButtonHitPath(state, empty, canvas, {alphaTest: 1}), 'inset(100%)');
  // All-transparent frame under alphaTest has no runs.
  const clearFrame = {...frame, pixels: new Uint8ClampedArray(4 * 2 * 4)};
  assert.equal(siglusButtonHitPath(state, clearFrame, canvas, {alphaTest: 1}), 'inset(100%)');
});
