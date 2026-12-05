import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {BlobSource} from '../dist/core/source.js';
import {captureLayers} from '../dist/engines/siglus/capture.js';
import {SiglusDisplay} from '../dist/engines/siglus/display.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import * as wipe from '../dist/engines/siglus/wipe.js';
const {fanWipeMask, g00MaskValues} = wipe;
import {bgraLuminanceMask} from '../dist/graphics/bgra-effects-wasm.js';
import {readGan} from '../dist/formats/siglus/gan.js';
import {readSiglusToneCurves} from '../dist/formats/siglus/tonecurve.js';

function syntheticToneCurve(knownMode = 0, advertisedCount = 1) {
  const tableSize = 8 + 256 * 4;
  const recordSize = 64 + 3 * 256 + (knownMode === 1 ? 4 : 0);
  const bytes = new Uint8Array(tableSize + recordSize);
  const view = new DataView(bytes.buffer);
  view.setInt32(4, advertisedCount, true);
  view.setUint32(8 + 255 * 4, tableSize, true);
  view.setUint32(tableSize, knownMode, true);
  view.setUint32(tableSize + 4, recordSize, true);
  if (knownMode === 1) view.setInt32(tableSize + recordSize - 4, -50, true);
  return bytes;
}

test('disc-133: tone curve parsing scans all 256 slots independently of the signed count', () => {
  assert.deepEqual([...readSiglusToneCurves(syntheticToneCurve(0, 0)).keys()], [255]);
  assert.deepEqual([...readSiglusToneCurves(syntheticToneCurve(0, -1)).keys()], [255]);
  assert.throws(() => readSiglusToneCurves(syntheticToneCurve(0, 257)), /tone curve count/);
});

test('disc-137: tone curve record bounds are determined by the mode and file length', () => {
  const bytes = syntheticToneCurve(1, 1);
  const view = new DataView(bytes.buffer);
  const record = view.getUint32(8 + 255 * 4, true);
  for (const word of [0, 0x7fff_ffff]) {
    view.setUint32(record + 4, word, true);
    assert.equal(readSiglusToneCurves(bytes).get(255).monochrome, 128 / 255);
  }
  assert.throws(() => readSiglusToneCurves(bytes.subarray(0, bytes.length - 4)), /record 255/);
});

test('disc-134: unknown tone curve modes leave their slots unavailable', () => {
  const known = syntheticToneCurve(1, 2);
  const bytes = new Uint8Array(known.length + 4);
  bytes.set(known);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, known.length, true);
  view.setUint32(known.length, 2, true);
  const curves = readSiglusToneCurves(bytes);
  assert.deepEqual([...curves.keys()], [255]);
  assert.equal(curves.get(255).monochrome, 128 / 255);
  assert.throws(() => readSiglusToneCurves(known.subarray(0, known.length - 1)), /record 255/);
});


test('disc-127: signed nonpositive GAN counts skip their record loops', () => {
  const gan = (...words) => {
    const bytes = new Uint8Array(words.length * 4);
    const view = new DataView(bytes.buffer);
    words.forEach((word, index) => view.setInt32(index * 4, word, true));
    return readGan(bytes);
  };
  assert.deepEqual(gan(10000, 10000, 20000, -1), []);
  assert.deepEqual(gan(10000, 10000, 20000, 2, 30000, -1, 30000, 1,
    30100, 12, 30103, 25, 30104, -2, 999999), [
    [],
    [{pattern: 12, x: 0, y: 0, alpha: 254, duration: 25}],
  ]);
  assert.throws(() => gan(10000, 10000, 20000, 1), /Invalid range/);
  assert.throws(() => gan(10000, 10000, 20000, 1, 30000, 1), /Invalid range/);
});


test('disc-126: wipe easing truncates the native progress after applying its curve', () => {
  assert.equal(wipe.wipeProgress16(1, 3, 0), 21845);
  assert.equal(wipe.wipeProgress16(1, 3, 1), 7281);
  assert.equal(wipe.wipeProgress16(2, 3, 1), 29127);
  assert.equal(wipe.wipeProgress16(1, 3, 2), 36409);
  assert.equal(wipe.wipeProgress16(1, 3, 3), 0);
  assert.equal(wipe.wipeProgress16(-1, 3, 0), -21845);
  assert.equal(wipe.wipeProgress16(-0x80000000, 1, 1), -0x80000000);
  assert.equal(wipe.wipeProgress16(0, 0, 0), 65536);
});

test('full-screen fan wipes preserve inclusive edges and reversed odd-size masks', () => {
  for (const [width, height, quadrant, reverse, expected] of [
    [1920, 1080, 2, false, '20fe7553c6841e0811943986633b9fb25dee8c1998331c075b2568a9d6266020'],
    [1919, 1079, 3, true, '369a4476558930569c23ddad9a7ca9c9a90286caecf604552acddb2ca0fc8682'],
  ]) {
    const mask = fanWipeMask(width, height, {softness: 0.5, quadrant, reverse});
    assert.equal(createHash('sha256').update(mask).digest('hex'), expected);
  }
});

test('large G00 wipe masks preserve integer luminance, reversal, and odd band tails', () => {
  const width = 513;
  const height = 515;
  const bgra = new Uint8Array(width * height * 4);
  const expected = new Uint8Array(width * height);
  for (let i = 0; i < expected.length; i++) {
    const blue = (i >>> 3) & 255;
    const green = i % 4 === 0 ? blue : (i * 79) & 255;
    const red = i % 4 === 0 ? blue : (i * 131 + 1) & 255;
    bgra.set([blue, green, red, i & 255], i * 4);
    expected[i] = Math.floor((299 * red + 587 * green + 114 * blue) / 1000);
  }
  const accelerated = new Uint8Array(expected.length);
  assert.equal(bgraLuminanceMask(bgra, accelerated, false), true);
  assert.deepEqual(accelerated, expected);
  assert.deepEqual(g00MaskValues(bgra, width, height), expected);
  assert.deepEqual(
    g00MaskValues(bgra, width, height, true),
    expected.map((value) => 255 - value),
  );
});

function installRenderingDom(t) {
  class Element extends EventTarget {
    style = {};
    dataset = {};
    children = [];
    animations = [];
    isConnected = false;
    append(child) {
      this.children.push(child);
    }
    animate(keyframes) {
      this.animations.push(keyframes);
      return {currentTime: null};
    }
    setAttribute() {}
    querySelectorAll(selector) {
      const property =
        selector === '[data-siglus-positioned]' ? 'siglusPositioned' : 'siglusDstClip';
      return this.children.flatMap((child) => [
        ...(Object.hasOwn(child.dataset, property) ? [child] : []),
        ...child.querySelectorAll(selector),
      ]);
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    }
  }
  class Canvas extends Element {
    clips = [];
    transforms = [];
    context = {
      canvas: this,
      drawImage: (image) => {
        this.image = image;
      },
      rect: (...box) => this.clips.push(box),
      transform: (...matrix) => this.transforms.push(matrix),
      clearRect() {},
      setTransform() {},
      fillRect() {},
      save() {},
      restore() {},
      beginPath() {},
      clip() {},
    };
    getContext() {
      return this.context;
    }
  }
  class Button extends Element {}
  const document = {
    createElement(tag) {
      return tag === 'canvas' ? new Canvas() : tag === 'button' ? new Button() : new Element();
    },
  };
  for (const [name, value] of Object.entries({
    document,
    HTMLElement: Element,
    HTMLCanvasElement: Canvas,
    HTMLButtonElement: Button,
    getComputedStyle: (element) => ({
      opacity: '1',
      mixBlendMode: 'normal',
      clipPath: 'none',
      filter: 'none',
      backgroundColor: 'rgba(0, 0, 0, 0)',
      ...element.style,
    }),
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {value, configurable: true});
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
  }
  return {document, Button};
}

function renderFixture(t, config = []) {
  const {document, Button} = installRenderingDom(t);
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    width: 200,
    height: 100,
    config: new Map(config),
    hitPaths: new WeakMap(),
    objectButtonViews: new WeakMap(),
  });
  const frame = (image) => ({
    image,
    width: 20,
    height: 20,
    x: 0,
    y: 0,
    centerX: 0,
    centerY: 0,
    pixels: new Uint8ClampedArray(20 * 20 * 4).fill(255),
  });
  const base = {name: 'control', frames: [frame('normal')], visible: true, pattern: 0, x: 5, y: 10};
  return {display, stage: document.createElement('div'), frame, base, Button};
}

test('Siglus redraws reuse missing graphic cuts and can load replacement frames', async (t) => {
  const {display, base} = renderFixture(t);
  const object = {...base, frames: [], pattern: 2};
  const requests = [];
  display.objectGraphic = async (name, pattern) => {
    requests.push([name, pattern]);
    return undefined;
  };
  await display.drawObjects([object], () => {});
  await display.drawObjects([object], () => {});
  assert.deepEqual(requests, [['control', 2]]);

  object.frames = [];
  object.name = 'replacement';
  await display.drawObjects([object], () => {});
  assert.deepEqual(requests, [['control', 2], ['replacement', 2]]);
});

test('a next-line background starts its slow read before advance and the renderer joins it', async (t) => {
  const read = Promise.withResolvers();
  const voice = Promise.withResolvers();
  let reads = 0;
  const voiceRequests = [];
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    signal: new AbortController().signal,
    files: new Map([['g00/bg01a.g00', {}], ['g00/bg02a.g00', {}]]),
    graphicCache: new Map(),
    graphicCacheBytes: 0,
    inFlightGraphics: new Map(),
    media: new Map(),
    g00Buffers: new Map(),
    readG00() {
      reads++;
      return read.promise;
    },
  });
  const bitmap = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  Object.defineProperty(globalThis, 'createImageBitmap', {
    configurable: true, value: async () => ({width: 1, height: 1}),
  });
  t.after(() => {
    if (bitmap) Object.defineProperty(globalThis, 'createImageBitmap', bitmap);
    else delete globalThis.createImageBitmap;
  });
  const player = Object.assign(Object.create(SiglusPlayer.prototype), {
    display,
    audio: {
      prefetchVoice(id) {
        voiceRequests.push(id);
        return voice.promise;
      },
    },
    vm: {
      peekNextLineAssets: () => [
        {kind: 'background', name: 'bg01'},
        {kind: 'voice', id: 42},
        {kind: 'background', name: 'bg02'},
        {kind: 'voice', id: 43},
      ],
    },
  });
  const wait = new AbortController();
  const warm = player.preloadNextLine(wait.signal);
  assert.equal(reads, 1, 'the disk read is already pending at the current page');
  assert.deepEqual(voiceRequests, [42], 'voice preloading starts while the graphic read is pending');
  wait.abort();
  const foreground = display.graphic('bg01a');
  read.resolve({type: 3, count: 1, jpeg: () => new Uint8Array()});
  voice.resolve();
  const [graphic] = await Promise.all([foreground, warm]);
  assert.equal(await display.graphic('bg01a'), graphic);
  assert.equal(reads, 1, 'advancing joins the disk read and cancels the queued background');
  assert.deepEqual(voiceRequests, [42], 'advancing cancels the queued voice');
});

test('typing a line starts cast lookahead before the page is ready', async () => {
  const printing = Promise.withResolvers();
  const started = Promise.withResolvers();
  const cast = {kind: 'cast', name: 'ab22_09'};
  const player = Object.assign(Object.create(SiglusPlayer.prototype), {
    display: {messageWindow: 0},
    messageFaces: new Map(),
    expandNamae: (text) => text,
    print: () => printing.promise,
    vm: {
      peekNextLineAssets(_limit, _steps, afterPause) {
        assert.equal(afterPause, true);
        return [cast, {kind: 'voice', id: 42}];
      },
    },
    async preloadNextLine(signal, assets) {
      assert.deepEqual(assets, [cast]);
      started.resolve(signal);
    },
  });
  const written = player.printMessage('current line');
  const signal = await started.promise;
  assert.equal(signal.aborted, false);
  printing.resolve();
  await written;
  assert.equal(signal.aborted, true);
});

test('completed typewriter work clears the queue after its final message action', async () => {
  const reveal = Promise.withResolvers();
  const player = Object.create(SiglusPlayer.prototype);
  const actions = [];
  player.trackAsyncReveal(reveal.promise);
  player.queueMessageAction(() => actions.push('after reveal'));
  const pending = player.asyncReveal;
  assert.deepEqual(actions, []);
  reveal.resolve();
  await pending;
  assert.deepEqual(actions, ['after reveal']);
  assert.equal(player.asyncReveal, undefined);
});

test('an OMV requested by the next line claims the prepared decoder exactly once', async () => {
  const loaded = Promise.withResolvers();
  let opens = 0;
  let closes = 0;
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    loadMovie() {
      opens++;
      return loaded.promise;
    },
  });
  const prepare = display.preloadMovie('clip', true);
  const requested = display.openMovie('CLIP', true);
  const movie = {close: () => { closes++; }};
  loaded.resolve(movie);
  assert.equal(await requested, movie);
  await prepare;
  display.clearPreloadedMovie();
  assert.equal(closes, 0);
  assert.equal(opens, 1);
  await display.preloadMovie('other', true);
  display.clearPreloadedMovie();
  await Promise.resolve();
  assert.equal(closes, 1);
});

test('compact cast lookahead warms compressed bodies across actors without decoding unused cuts', async () => {
  const reads = [];
  const firstBody = Promise.withResolvers();
  const bytes = Uint8Array.of(3, 1, 0, 1, 0, 0);
  const file = (name) => ({
    size: 6,
    async read() {
      reads.push(name);
      if (name === 'bs2_ab2_base42') await firstBody.promise;
      return bytes;
    },
  });
  const alternate = file('bs2_ab2_base22');
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    signal: new AbortController().signal,
    media: new Map(),
    g00Buffers: new Map(),
    nextCastAtlasBytes: new Map(),
    files: new Map([
      ['g00/bs2_ab2_base42.g00', file('bs2_ab2_base42')],
      ['g00/bs2_ab2_base22.g00', alternate],
      ['g00/bs2_ab2_face4x1.g00', file('bs2_ab2_face4x1')],
      ['g00/bs2_ab2_face2x1.g00', file('bs2_ab2_face2x1')],
      ['g00/bs1_cd1_base12.g00', {size: bytes.length, read: async () => bytes}],
      ['g00/bs1_cd1_base13.g00', file('bs1_cd1_base13')],
    ]),
    objectGraphic() {
      assert.fail('preloading decoded a speculative cast graphic');
    },
  });
  await display.resource('bs1_cd1_base12');
  display.media.clear();
  const preload = display.preloadCastFaces(['ab22_09', 'cd13_01', 'none']);
  assert.deepEqual(reads, ['bs2_ab2_base42', 'bs1_cd1_base13']);
  firstBody.resolve();
  await preload;
  assert.equal((await display.readG00(alternate)).width, 1);
  assert.deepEqual(reads, [
    'bs2_ab2_base42', 'bs1_cd1_base13', 'bs2_ab2_face4x1', 'bs2_ab2_base22', 'bs2_ab2_face2x1',
  ]);
});

test('scene warming makes a pending compressed atlas available to the foreground decoder', async () => {
  const started = Promise.withResolvers();
  const input = Promise.withResolvers();
  const bytes = Uint8Array.of(3, 1, 0, 1, 0, 0);
  let reads = 0;
  const file = {
    size: bytes.length,
    read() {
      reads++;
      started.resolve();
      return input.promise;
    },
  };
  const oversized = {
    size: 25 * 1024 * 1024,
    read: () => assert.fail('scene warming exceeded its byte budget'),
  };
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    signal: new AbortController().signal,
    files: new Map([
      ['g00/bs2_ab2_base42.g00', file],
      ['g00/bs2_ab2_face001.g00', oversized],
    ]),
    media: new Map(),
    nextCastAtlasBytes: new Map(),
  });
  display.warmSceneCastAtlases(['unrelated', 'ab22_09', 'ab22_10']);
  await started.promise;
  const foreground = display.readG00(file);
  input.resolve(bytes);
  const result = await foreground;
  await display.castAtlasWarmJob;
  assert.equal(result.width, 1);
  display.castAtlasWarm = undefined;
  assert.equal((await display.readG00(file)).width, 1);
  assert.equal(reads, 1);
});

test('scene warming follows later cast literals and includes alternate sprite sizes', async () => {
  const reads = [];
  const file = (name, size = 1) => ({
    size,
    async read() {
      reads.push(name);
      return Uint8Array.of(0);
    },
  });
  const early = file('early', 24 * 1024 * 1024);
  const late = file('late', 9 * 1024 * 1024);
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    signal: new AbortController().signal,
    files: new Map([
      ['g00/bs2_ab2_base42.g00', early],
      ['g00/bs1_cd1_base43.g00', late],
    ]),
    media: new Map(),
  });
  const literals = ['ab22_09', ...Array(47).fill(''), 'cd13_01', 'cd13_02'];
  display.warmSceneCastAtlases(literals);
  await display.castAtlasWarmJob;
  assert.deepEqual(reads, ['early']);

  display.warmSceneCastAtlases(literals, 48);
  display.warmSceneCastAtlases(literals, 49);
  await display.castAtlasWarmJob;
  assert.deepEqual(reads, ['early', 'late']);
  assert.ok(display.castAtlasWarm.bytes.has(late));
  assert.equal(display.castAtlasWarm.bytes.has(early), false);
});

test('scene warming also keeps the directional body behind a neutral cast code', async () => {
  const reads = [];
  const assets = ['bs2_ab2_basex2', 'bs2_ab2_base42', 'bs2_ab2_base22', 'bs2_ab2_face001'];
  const files = new Map(assets.map((name) => [`g00/${name}.g00`, {
    size: 1,
    async read() {
      reads.push(name);
      return Uint8Array.of(0);
    },
  }]));
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    signal: new AbortController().signal, files, media: new Map(),
  });
  display.warmSceneCastAtlases(['ab22_09']);
  await display.castAtlasWarmJob;
  assert.deepEqual(reads, ['bs2_ab2_basex2', 'bs2_ab2_face001', 'bs2_ab2_base42', 'bs2_ab2_base22']);
});

test('shared cast graphics survive decoded cache eviction without a second disk read', async () => {
  let reads = 0;
  const bytes = Uint8Array.of(3, 1, 0, 1, 0, 0);
  const file = {
    size: bytes.length,
    async read() {
      reads++;
      return bytes;
    },
  };
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    signal: new AbortController().signal,
    files: new Map([['g00/shared-mask.g00', file]]),
    sharedCastGraphics: new Map(),
    media: new Map(),
    g00Buffers: new Map(),
  });
  await display.preloadSharedCastGraphics(['unused', 'Shared-Mask', 'shared-mask']);
  assert.equal((await display.resource('shared-mask')).width, 1);
  display.media.clear();
  assert.equal((await display.resource('shared-mask')).width, 1);
  assert.equal(reads, 1);
});

test('G00 worker failure rereads an owned file buffer transferred without copying', async () => {
  const g00 = new Blob([Uint8Array.of(3, 1, 0, 1, 0, 0)]);
  const file = new BlobSource(g00);
  const read = file.read.bind(file);
  const reads = [];
  file.read = async (...args) => {
    const bytes = await read(...args);
    reads.push(bytes);
    return bytes;
  };
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    signal: new AbortController().signal,
    g00Worker: {
      available: true,
      async run(input, transfer) {
        assert.equal(input.buffer, reads[0].buffer);
        structuredClone(input, {transfer});
        return undefined;
      },
    },
  });
  assert.equal((await display.readG00(file)).width, 1);
  assert.equal(reads.length, 2);
  assert.equal(reads[0].byteLength, 0);
});

test('large G00 bitmaps can be uploaded on the worker while keeping exact hit-test pixels', async () => {
  const rgba = new Uint8ClampedArray(512 * 256 * 4);
  rgba.set([17, 29, 181, 93]);
  const image = {width: 512, height: 256};
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    signal: new AbortController().signal,
    graphicCache: new Map(),
    graphicCacheBytes: 0,
    inFlightGraphics: new Map(),
    async resource() {
      return {type: 2, count: 1, rgbaFrame: () => ({
        rgba, width: 512, height: 256, x: 0, y: 0, centerX: 0, centerY: 0,
      })};
    },
    g00Worker: {
      available: true,
      async run(input, transfer) {
        const {pixels, width, height} = structuredClone(input, {transfer});
        assert.deepEqual([width, height], [512, 256]);
        return {image, pixels};
      },
    },
  });
  const graphic = await display.graphic('large-sprite');
  assert.equal(graphic.image, image);
  assert.equal(rgba.byteLength, 0);
  assert.deepEqual([...graphic.pixels.subarray(0, 4)], [17, 29, 181, 93]);
  assert.equal(await display.graphic('large-sprite'), graphic);
});

function systemLayerFixture() {
  const container = () => ({
    children: [],
    append(page) {
      this.children.push(page);
      page.remove = () => {
        this.children = this.children.filter((child) => child !== page);
      };
    },
    replaceChildren(...pages) {
      this.children = [];
      for (const page of pages) this.append(page);
    },
  });
  return Object.assign(Object.create(SiglusDisplay.prototype), {
    signal: new AbortController().signal,
    systemLayer: container(),
    systemFrontLayer: container(),
    systemLayerDraws: new WeakMap(),
    preserveStageFocus(update) {
      update();
    },
    async drawObjects([page]) {
      return page;
    },
  });
}

test('closing or replacing a system page discards its pending drawing', async () => {
  const display = systemLayerFixture();
  const slow = Promise.withResolvers();
  const newer = {childElementCount: 1};
  const pending = display.showSystemObjects([slow.promise], () => {});
  await display.showSystemObjects([newer], () => {});
  slow.resolve({childElementCount: 1});
  await pending;
  assert.deepEqual(display.systemLayer.children, [newer]);

  const closing = Promise.withResolvers();
  const pendingFront = display.showSystemObjects([closing.promise], () => {}, true);
  display.clearSystemFrontObjects();
  closing.resolve({childElementCount: 1});
  await pendingFront;
  assert.deepEqual(display.systemFrontLayer.children, []);
  assert.deepEqual(display.systemLayer.children, [newer]);
});

test('a completed system fade-out removes only the pages it started with', async () => {
  const display = systemLayerFixture();
  const fade = Promise.withResolvers();
  const outgoing = {childElementCount: 1, animate: () => ({finished: fade.promise})};
  const incoming = {childElementCount: 1};
  await display.showSystemObjects([outgoing], () => {});
  const closing = display.showSystemObjects(
    [{childElementCount: 0, animate() {}}],
    () => {},
    false,
    100,
  );
  await Promise.resolve();
  await display.showSystemObjects([incoming], () => {});
  fade.resolve();
  await closing;
  assert.deepEqual(display.systemLayer.children, [incoming]);
});

test('late object masks cannot undo a clear or a restored mask slot', async (t) => {
  const {display} = renderFixture(t);
  const old = Promise.withResolvers();
  const canvas = document.createElement('canvas');
  canvas.toDataURL = () => 'mask-url';
  Object.assign(display, {
    objectMasks: new Map(),
    maskUrlCache: new Map(),
    pendingObjectMasks: new Map(),
    objectMaskRestoreGeneration: 0,
    graphic: () => old.promise,
  });
  const pending = display.setObjectMask(4, 'old-mask');
  await display.setObjectMask(4);
  old.resolve({image: canvas});
  await pending;
  assert.deepEqual(display.saveObjectMasks(), []);

  const loading = Promise.withResolvers();
  display.graphic = () => loading.promise;
  const beforeLoad = display.setObjectMask(4, 'before-load');
  await display.restoreObjectMasks([[4, {x: 12, y: 7}]]);
  loading.resolve({image: canvas});
  await beforeLoad;
  assert.deepEqual(display.saveObjectMasks(), [[4, {name: undefined, x: 12, y: 7}]]);

  const replaced = Promise.withResolvers();
  const current = Promise.withResolvers();
  display.graphic = (name) => (name === 'current' ? current.promise : replaced.promise);
  const superseded = display.setObjectMask(4, 'replaced');
  const replacing = display.setObjectMask(4, 'current');
  display.setObjectMaskOffset(4, 'x', 40);
  current.resolve({image: canvas});
  await replacing;
  replaced.resolve({image: canvas});
  await superseded;
  assert.deepEqual(display.saveObjectMasks(), [[4, {name: 'current', x: 40, y: 7}]]);

  const restoring = Promise.withResolvers();
  display.graphic = () => restoring.promise;
  const previousLoad = display.restoreObjectMasks([
    [4, {name: 'previous-load', x: 1, y: 2}],
    [5, {x: 3, y: 4}],
  ]);
  await display.restoreObjectMasks([[6, {x: 5, y: 6}]]);
  restoring.resolve({image: canvas});
  await previousLoad;
  assert.deepEqual(display.saveObjectMasks(), [[6, {name: undefined, x: 5, y: 6}]]);
});

test('disc-135: a stage rebuild uses the current hover for the highlight and retains sound deduplication', async (t) => {
  const {display, frame, base} = renderFixture(t, [
    ['BUTTON.ACTION.000.NORMAL', '0,0,0,255,0,0'],
    ['BUTTON.ACTION.000.HIT', '1,0,0,255,0,0'],
  ]);
  const sounds = [];
  let hit;
  Object.assign(display, {
    stage: {
      getBoundingClientRect: () => ({left: 0, top: 0, width: 200, height: 100}),
      ownerDocument: {elementFromPoint: () => hit},
      contains: (element) => element.isConnected,
    },
    pointer: [5, 10],
    onButtonSound: (se, kind) => sounds.push([se, kind]),
  });
  const object = {
    ...base,
    frames: [base.frames[0], frame('highlight')],
    button: {id: 2, group: 0, actionNo: 0, seNo: 6},
  };
  const render = async () => {
    const page = document.createElement('div');
    await display.appendObjects(page, [object], () => {}, false);
    const button = page.children[0];
    button.isConnected = true;
    button.closest = (selector) =>
      selector === '[data-siglus-button]' || (selector === '[inert]' && button.inert) ? button : null;
    return button;
  };

  const previous = await render();
  hit = previous;
  previous.dispatchEvent(new Event('pointerenter'));
  assert.equal(previous.children[0].image, 'highlight');
  const replacement = await render();
  previous.isConnected = false;

  hit = undefined;
  display.syncHoverAfterDomUpdate();
  assert.equal(replacement.children[0].image, 'normal');
  assert.equal(display.buttonState(0, false), -1);

  hit = replacement;
  display.syncHoverAfterDomUpdate();
  assert.equal(replacement.children[0].image, 'highlight');
  const stationary = await render();
  replacement.isConnected = false;
  hit = stationary;
  display.syncHoverAfterDomUpdate();
  assert.equal(stationary.children[0].image, 'highlight');
  assert.deepEqual(sounds, [[6, 'hit'], [6, 'hit']]);
  stationary.inert = true;
  display.syncHoverAfterDomUpdate();
  assert.equal(stationary.children[0].image, 'normal');
  assert.equal(display.buttonState(0, false), -1);
  assert.equal(sounds.length, 2);
});

test('disc-136: the configured selected graphic takes precedence over hover', async (t) => {
  const {display, stage, frame, base} = renderFixture(t, [
    ['BUTTON.ACTION.000.NORMAL', '0,0,0,255,0,0'],
    ['BUTTON.ACTION.000.HIT', '1,0,0,255,0,0'],
    ['BUTTON.ACTION.000.SELECT', '2,0,0,255,0,0'],
  ]);
  await display.appendObjects(
    stage,
    [{
      ...base,
      frames: [base.frames[0], frame('highlight'), frame('selected')],
      button: {id: 0, group: 0, actionNo: 0},
      buttonState: 'select',
    }],
    () => {},
    false,
  );
  const button = stage.children[0];
  button.isConnected = true;
  button.closest = (selector) => selector === '[data-siglus-button]' ? button : null;
  assert.equal(button.children[0].image, 'selected');
  button.dispatchEvent(new Event('pointerenter'));
  assert.equal(display.buttonState(0, false), 0);
  assert.equal(button.children[0].image, 'selected');
  button.dispatchEvent(Object.assign(new Event('pointerdown'), {button: 0, pointerId: 1}));
  assert.equal(display.buttonState(0, true), 0);
  assert.equal(button.children[0].image, 'selected');
});

test('stage buttons render their initial disabled and selected graphics offscreen', async (t) => {
  const {display, stage, frame, base} = renderFixture(t, [
    ['BUTTON.ACTION.000.NORMAL', '0,0,0,255,0,0'],
    ['BUTTON.ACTION.000.DISABLE', '1,0,0,255,0,0'],
    ['BUTTON.ACTION.000.SELECT', '2,0,0,255,0,0'],
  ]);
  const frames = [base.frames[0], frame('disabled')];
  display.objectGraphic = async (_name, cut) => (cut === 2 ? frame('selected') : undefined);
  const button = {id: 0, group: 0, actionNo: 0};
  await display.appendObjects(
    stage,
    [
      {...base, frames, button, buttonState: 'disable', disabled: true},
      {...base, frames, button, buttonState: 'select'},
    ],
    () => {},
    false,
  );
  assert.deepEqual(
    stage.children.map(({children}) => children[0].image),
    ['disabled', 'selected'],
  );
});

test('the source crop encloses the alpha hit path and every animated image pattern', async (t) => {
  const {display, stage, frame, base, Button} = renderFixture(t);
  await display.appendObjects(
    stage,
    [
      {
        ...base,
        frames: [base.frames[0], frame('second pattern')],
        button: {id: 0, group: 0},
        alphaTest: true,
        sourceClipEnabled: true,
        sourceClipBounds: [4, 3, 18, 19],
        patternCycle: {count: 2, duration: 1000, started: performance.now()},
      },
    ],
    () => {},
    false,
  );
  const [crop] = stage.children;
  assert.equal(crop.style.clipPath, 'inset(3px 2px 1px 4px)');
  const [button] = crop.children;
  assert.ok(button instanceof Button);
  assert.match(button.style.clipPath, /^path\("/);
  assert.deepEqual(
    button.children.map(({image}) => image),
    ['normal', 'second pattern'],
  );
});

test('capture scales local pixel insets and keeps percentage edges relative to the rendered box', (t) => {
  const {document} = installRenderingDom(t);
  const sprite = document.createElement('canvas');
  sprite.offsetWidth = sprite.offsetHeight = 20;
  sprite.getBoundingClientRect = () => ({left: 120, top: 10, width: 40, height: 30});
  sprite.style.scale = '2 1.5';
  sprite.style.clipPath = 'inset(2px 10% 4px 4px)';
  const bounds = {left: 0, top: 0, width: 200, height: 100};
  const capture = captureLayers(200, 100, bounds, [sprite]);
  assert.deepEqual(capture.clips, [[4, 2, 14, 14]]);
  assert.deepEqual(capture.transforms, [
    [2, 0, 0, 1.5, 120, 10],
    [2, 0, 0, 1.5, 120, 10],
  ]);
});

test('captures keep reflected sprite pixels and their clip in the same local coordinates', (t) => {
  const {document} = installRenderingDom(t);
  const sprite = document.createElement('canvas');
  sprite.offsetWidth = sprite.offsetHeight = 20;
  sprite.getBoundingClientRect = () => ({left: 120, top: 10, width: 40, height: 30});
  sprite.style.scale = '-2 1.5';
  sprite.style.clipPath = 'inset(0px 10px 0px 0px)';
  const capture = captureLayers(200, 100, {left: 0, top: 0, width: 200, height: 100}, [sprite]);
  assert.deepEqual(capture.clips, [[0, 0, 10, 20]]);
  assert.deepEqual(capture.transforms, [
    [-2, 0, 0, 1.5, 160, 10],
    [-2, 0, 0, 1.5, 160, 10],
  ]);
});

test('plain stage movement retains the rendered canvas and respects clipping fallbacks', async (t) => {
  const {display, stage, base} = renderFixture(t);
  stage.isConnected = true;
  display.objectLayer = stage;
  const group = {
    ...base,
    name: '',
    frames: [],
    children: new Map([[0, base]]),
    clip: [1, 0, 0, 200, 100],
  };
  display.stage = stage;
  stage.ownerDocument = document;
  await display.appendObjects(stage, [group], () => {}, false);
  const [crop] = stage.children;
  const [position] = crop.children;
  const [original] = position.children;
  group.positionOffsets = {y: [15]};
  assert.equal(display.updateStageObjectPositions(new Set([group])), true);
  assert.deepEqual(position.children, [original]);
  assert.equal(position.style.top, '25px');
  assert.equal(crop.style.clipPath, 'inset(0px 0px 0px 0px)');

  const nestedCrop = document.createElement('div');
  nestedCrop.dataset.siglusDstClip = '';
  position.append(nestedCrop);
  group.y = 30;
  assert.equal(display.updateStageObjectPositions(new Set([group])), false);
  assert.equal(position.style.top, '25px');
});

test('translation animations preserve sprite rotation and combine across axes', async (t) => {
  const {display, stage, base} = renderFixture(t);
  await display.appendObjects(
    stage,
    [
      {
        ...base,
        rotateY: 600,
        positionEvents: {x: {from: base.x - 20, started: performance.now(), time: {duration: 1000}}},
        horizontalMotion: {
          from: -35,
          duration: 1000,
          delay: 0,
          easing: 0,
          started: performance.now(),
        },
        movement: [40, 1000, 0, 0, 10],
      },
    ],
    () => {},
    true,
  );
  const [sprite] = stage.children;
  assert.equal(sprite.style.transform, 'rotateY(60deg)');
  assert.equal(sprite.style.left, `${base.x}px`);
  assert.deepEqual(sprite.animations, [
    [
      {translate: '-20px 0px', composite: 'add'},
      {translate: '0px 0px', composite: 'add'},
    ],
    [
      {translate: '-40px 0px', composite: 'add'},
      {translate: '0px 0px', composite: 'add'},
    ],
    [
      {translate: '0px 10px', composite: 'add'},
      {translate: '0px 40px', composite: 'add'},
    ],
  ]);
});
