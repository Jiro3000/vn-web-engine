import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {BlobSource} from '../dist/core/source.js';
import {captureLayers} from '../dist/engines/siglus/capture.js';
import {SiglusDisplay} from '../dist/engines/siglus/display.js';
import {parseSpaceHideObjectIds} from '../dist/engines/siglus/mwnd.js';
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
  // #56: 1.1.141.3 signed count guard (0x6b319e) logs and returns no curves.
  assert.equal(readSiglusToneCurves(syntheticToneCurve(0, 257)).size, 0);
});

test('disc-137: tone curve record bounds are determined by the mode and file length', () => {
  const bytes = syntheticToneCurve(1, 1);
  const view = new DataView(bytes.buffer);
  const record = view.getUint32(8 + 255 * 4, true);
  for (const word of [0, 0x7fff_ffff]) {
    view.setUint32(record + 4, word, true);
    assert.equal(readSiglusToneCurves(bytes).get(255).monochrome, 128 / 255);
  }
  // #56: truncated record slot is skipped (safe in-buffer bound), not thrown.
  assert.equal(readSiglusToneCurves(bytes.subarray(0, bytes.length - 4)).get(255), undefined);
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
  assert.equal(readSiglusToneCurves(known.subarray(0, known.length - 1)).has(255), false);
});

test('tone curve offsets inside the table parse without a lower bound (#56)', () => {
  const bytes = new Uint8Array(1864);
  const view = new DataView(bytes.buffer);
  view.setUint32(4, 1, true); // count = 1
  view.setUint32(8, 12, true); // offset[0] overlaps the offsets table
  view.setUint32(12, 0, true); // mode dword at begin+12 = offset[1] = 0
  const curves = readSiglusToneCurves(bytes);
  assert.deepEqual([...curves.keys()], [0]);
  assert.equal(curves.get(0).monochrome, 0);
  assert.ok(curves.get(0).channels.every((c) => c.every((v) => v === 0)));
  assert.equal(readSiglusToneCurves(new Uint8Array(4)).size, 0, 'sub-count buffer safely empty');
});

test('GAN sequences with total duration <= 0 draw frame 0 statically (#57)', async (t) => {
  installRenderingDom(t);
  const ganBytes = (...words) => {
    const bytes = new Uint8Array(words.length * 4);
    const view = new DataView(bytes.buffer);
    words.forEach((word, i) => view.setInt32(i * 4, word, true));
    return bytes;
  };
  const zeroDuration = ganBytes(
    10000,
    10000,
    20000,
    1,
    30000,
    1,
    30100,
    5,
    30101,
    10,
    30102,
    20,
    30103,
    0,
    30104,
    200,
    999999,
  );
  const negativeTotal = ganBytes(
    10000,
    10000,
    20000,
    1,
    30000,
    2,
    30100,
    7,
    30103,
    100,
    999999,
    30100,
    8,
    30103,
    -200,
    999999,
  );
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    signal: new AbortController().signal,
    files: new Map([
      ['gan/test.gan', {size: zeroDuration.length, read: async () => zeroDuration}],
      ['gan/neg.gan', {size: negativeTotal.length, read: async () => negativeTotal}],
    ]),
    objectGraphic: async (name, pattern) => ({
      image: {},
      width: 20,
      height: 20,
      x: 0,
      y: 0,
      centerX: 0,
      centerY: 0,
      pattern,
    }),
  });
  const stage = await display.ganAnimation({
    name: 'test',
    sequence: 0,
    loop: false,
    x: 0,
    y: 0,
    elapsed: 0,
  });
  assert.equal(stage.layer.children.length, 1);
  assert.equal(stage.layer.children[0].dataset.siglusGanPattern, '5');
  assert.equal(stage.layer.children[0].style.opacity, String(200 / 255));
  assert.deepEqual(stage.animations, []);
  const neg = await display.ganAnimation({
    name: 'neg',
    sequence: 0,
    loop: true,
    x: 0,
    y: 0,
    elapsed: 0,
  });
  assert.equal(
    neg.layer.children[0].dataset.siglusGanPattern,
    '7',
    'negative total still draws frame 0',
  );
  await assert.rejects(
    display.ganAnimation({name: 'test', sequence: 3, loop: false, x: 0, y: 0, elapsed: 0}),
    /Invalid Siglus GAN sequence 3/,
    'missing sequence still throws',
  );
  const objLayer = await display.objectGanLayer({
    name: 'test',
    x: 3,
    y: 4,
    gan: {file: 'test', sequence: 0, loop: false},
  });
  assert.ok(objLayer);
  assert.equal(objLayer.children.length, 1);
  assert.equal(objLayer.children[0].style.opacity, String(200 / 255));
  assert.equal(
    await display.objectGanLayer({
      name: 'test',
      x: 0,
      y: 0,
      gan: {file: 'test', sequence: 9, loop: false},
    }),
    undefined,
  );
});

test('disc-127: signed nonpositive GAN counts skip their record loops', () => {
  const gan = (...words) => {
    const bytes = new Uint8Array(words.length * 4);
    const view = new DataView(bytes.buffer);
    words.forEach((word, index) => view.setInt32(index * 4, word, true));
    return readGan(bytes);
  };
  assert.deepEqual(gan(10000, 10000, 20000, -1), []);
  assert.deepEqual(
    gan(10000, 10000, 20000, 2, 30000, -1, 30000, 1, 30100, 12, 30103, 25, 30104, -2, 999999),
    [[], [{pattern: 12, x: 0, y: 0, alpha: 254, duration: 25}]],
  );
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
    style = {
      setProperty(key, value) {
        this[key] = value;
      },
    };
    dataset = {};
    children = [];
    animations = [];
    isConnected = false;
    append(child) {
      child.parent = this;
      child.isConnected = this.isConnected;
      this.children.push(child);
    }
    get firstElementChild() {
      return this.children[0];
    }
    replaceWith(child) {
      this.parent.children[this.parent.children.indexOf(this)] = child;
      child.parent = this.parent;
      child.isConnected = this.isConnected;
      this.isConnected = false;
    }
    animate(keyframes) {
      this.animations.push(keyframes);
      return {currentTime: null};
    }
    setAttribute() {}
    querySelectorAll(selector) {
      if (selector === 'canvas')
        return this.children.flatMap((child) =>
          child instanceof Canvas ? [child] : child.querySelectorAll(selector),
        );
      const property =
        selector === '[data-siglus-space-hide="1"]'
          ? 'siglusSpaceHide'
          : selector === '[data-siglus-positioned]'
            ? 'siglusPositioned'
            : 'siglusDstClip';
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
    CSS: {registerProperty() {}},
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

test('OBJECT.SPACE_HIDE ranges follow the message window across draw, show and hide', async (t) => {
  const {display, base} = renderFixture(t, [
    ['OBJECT.35-38.SPACE_HIDE', '1'],
    ['OBJECT.60-62.SPACE_HIDE', '1'],
  ]);
  Object.assign(display, {
    spaceHideIds: parseSpaceHideObjectIds(display.config),
    messageDisplayed: false,
    message: {style: {}},
    controls: {style: {}},
  });
  const slots = [34, 35, 36, 37, 38, 39, 59, 60, 61, 62, 63];
  display.layers = await display.drawObjects(
    slots.map((slotId) => ({...base, slotId})),
    () => {},
  );
  const hidden = () =>
    display.layers.children
      .filter((el) => el.style.visibility === 'hidden')
      .map((el) => Number(el.dataset.siglusObjectId));
  assert.deepEqual(hidden(), [35, 36, 37, 38, 60, 61, 62]);
  display.setMessageDisplayed(true);
  assert.deepEqual(hidden(), []);
  display.setMessageDisplayed(false);
  assert.deepEqual(hidden(), [35, 36, 37, 38, 60, 61, 62]);
});

test('stage refresh moves static bitmaps only on commit and keeps duplicate sprites separate', async (t) => {
  const {display, base, frame} = renderFixture(t);
  class Bitmap {
    width = 20;
    height = 20;
  }
  const original = globalThis.ImageBitmap;
  globalThis.ImageBitmap = Bitmap;
  t.after(() => {
    if (original) globalThis.ImageBitmap = original;
    else delete globalThis.ImageBitmap;
  });
  const sprite = {...base, frames: [frame(new Bitmap())]};
  const group = {...base, name: '', frames: [], children: new Map([[1, sprite]])};
  const button = {...sprite, button: {id: 4, group: 2}};
  const objects = [sprite, group, button];
  const initial = await display.drawObjects(objects, () => {});
  initial.isConnected = true;
  const [first, second, control] = initial.querySelectorAll('canvas');
  Object.assign(display, {
    objectLayer: initial,
    stageGeneration: 0,
    signal: new AbortController().signal,
    async replaceLayer(layer) {
      layer.isConnected = true;
    },
  });
  const draw = display.drawObjects.bind(display);
  const pending = Promise.withResolvers();
  const started = Promise.withResolvers();
  display.drawObjects = async (...args) => {
    const result = await draw(...args);
    started.resolve(result);
    await pending.promise;
    return result;
  };
  const stale = display.refreshObjects(objects, () => {});
  const discarded = await started.promise;
  assert.deepEqual(
    discarded.querySelectorAll('canvas').filter((c) => c === first || c === second),
    [],
  );
  display.drawObjects = draw;
  sprite.x = 42;
  await display.refreshObjects(objects, () => {});
  const next = display.objectLayer;
  const [a, b, c] = next.querySelectorAll('canvas');
  assert.ok((a === first && b === second) || (a === second && b === first));
  assert.notEqual(a, b);
  assert.notEqual(c, control);
  assert.equal(next.children[0].style.left, '42px');
  pending.resolve();
  await stale;
  assert.equal(display.objectLayer, next);
  assert.equal(discarded.querySelectorAll('canvas').length, 1);
  const changed = frame(new Bitmap());
  await display.refreshObjects([{...sprite, frames: [changed]}], () => {});
  assert.equal(display.objectLayer.querySelector('canvas').image, changed.image);
});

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
  assert.deepEqual(requests, [
    ['control', 2],
    ['replacement', 2],
  ]);
});

test('a next-line background starts its slow read before advance and the renderer joins it', async (t) => {
  const read = Promise.withResolvers();
  const voice = Promise.withResolvers();
  let reads = 0;
  const voiceRequests = [];
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    signal: new AbortController().signal,
    files: new Map([
      ['g00/bg01a.g00', {}],
      ['g00/bg02a.g00', {}],
    ]),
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
    configurable: true,
    value: async () => ({width: 1, height: 1}),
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
  assert.deepEqual(
    voiceRequests,
    [42],
    'voice preloading starts while the graphic read is pending',
  );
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
  const movie = {
    close: () => {
      closes++;
    },
  };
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
    'bs2_ab2_base42',
    'bs1_cd1_base13',
    'bs2_ab2_face4x1',
    'bs2_ab2_base22',
    'bs2_ab2_face2x1',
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
  const files = new Map(
    assets.map((name) => [
      `g00/${name}.g00`,
      {
        size: 1,
        async read() {
          reads.push(name);
          return Uint8Array.of(0);
        },
      },
    ]),
  );
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    signal: new AbortController().signal,
    files,
    media: new Map(),
  });
  display.warmSceneCastAtlases(['ab22_09']);
  await display.castAtlasWarmJob;
  assert.deepEqual(reads, [
    'bs2_ab2_basex2',
    'bs2_ab2_face001',
    'bs2_ab2_base42',
    'bs2_ab2_base22',
  ]);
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
      return {
        type: 2,
        count: 1,
        rgbaFrame: () => ({
          rgba,
          width: 512,
          height: 256,
          x: 0,
          y: 0,
          centerX: 0,
          centerY: 0,
        }),
      };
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

function stagePlayer(display, objects) {
  return Object.assign(Object.create(SiglusPlayer.prototype), {
    game: {config: new Map()},
    display,
    objects: [new Map(objects.entries()), new Map()],
    releaseUnusedObjectMovies() {},
  });
}

test('particle ticks preserve menu controls, lazy-load in draw order and compose group opacity', async (t) => {
  const {display, stage, frame, base} = renderFixture(t);
  const sprite = {...base, type: 2, visible: false, frames: [], center: [4, 5]};
  const group = {
    ...base,
    pattern: -1,
    transparency: 180,
    children: new Map([
      [1, base],
      [0, sprite],
    ]),
  };
  const button = {...base, button: {id: 2, group: 0}};
  const player = stagePlayer(display, [group, button]);
  let loads = 0;
  display.objectGraphic = async () => {
    loads++;
    return frame('particle');
  };
  display.refreshObjects = () => assert.fail('particle tick rebuilt the stage');
  display.syncHoverAfterDomUpdate = () => assert.fail('particles forced a hit test');
  display.objectLayer = stage;
  stage.isConnected = true;
  await display.appendObjects(stage, [group, button], () => {}, false);
  const [container, control] = stage.children;
  const [slot, other] = container.children;
  assert.equal(loads, 0);
  assert.equal(slot.hidden, true);
  const set = (prop, value) => player.property([38, 2, -1, 0, 93, -1, 0, prop], value);
  set(0, 1);
  await player.renderObjects();
  const node = container.children[0];
  const bitmap = node.children[0];
  assert.equal(bitmap.image, 'particle');
  assert.equal(container.children[1], other);
  set(3, 36);
  set(4, 78);
  set(12, 2000);
  set(13, 500);
  set(17, 450);
  set(27, 100);
  await player.renderObjects();
  assert.equal(node.style.left, '32px');
  assert.equal(node.style.top, '73px');
  assert.equal(node.style.scale, '2 0.5');
  assert.equal(node.style.rotate, '45deg');
  assert.equal(node.style.transformOrigin, '4px 5px');
  assert.match(node.style.opacity, /var\(--siglus-group-opacity-0\)/);
  assert.equal(node.style['--siglus-object-opacity'], String(100 / 255));
  set(0, 0);
  await player.renderObjects();
  assert.equal(node.style.display, 'none');
  set(0, 1);
  set(17, 0);
  await player.renderObjects();
  assert.equal(node.style.display, '');
  assert.equal(node.style.rotate, '');
  assert.equal(container.children[0].children[0], bitmap);
  assert.equal(stage.children[1], control);
  assert.equal(loads, 1);
  sprite.opacity = [0, 1000, 0, 0, 255];
  set(27, 0);
  assert.equal(player.objectMoves, undefined, 'an active fade requires a full draw');
});

test('overwriting a live offset cancels the old animation even at its target value', (t) => {
  const {display, base} = renderFixture(t);
  const object = {
    ...base,
    positionOffsets: {x: [10]},
    offsetEvents: {
      x: new Map([[0, {from: 0, to: 10, started: performance.now(), time: {duration: 1000}}]]),
    },
  };
  const player = stagePlayer(display, [object]);
  player.property([38, 2, -1, 0, 54, -1, 0], 10);
  assert.equal(object.offsetEvents.x.size, 0);
  assert.equal(player.objectsDirty, true);
  assert.equal(player.objectMoves, undefined);
});

test('moving a button or its parent updates hover under a stationary pointer', async (t) => {
  const {display, stage, base} = renderFixture(t);
  const button = {...base, button: {id: 2, group: 0, seNo: 6}};
  const group = {...base, pattern: -1, children: new Map([[0, button]])};
  await display.appendObjects(stage, [group], () => {}, false);
  const control = stage.children[0].children[0];
  control.closest = (selector) => (selector === '[data-siglus-button]' ? control : null);
  control.isConnected = stage.isConnected = true;
  stage.contains = (target) => target === control;
  stage.getBoundingClientRect = () => ({left: 0, top: 0, width: 200, height: 100});
  stage.ownerDocument = {elementFromPoint: (x) => (x === group.x + button.x ? control : null)};
  const sounds = [];
  Object.assign(display, {
    stage,
    objectLayer: stage,
    pointer: [10, 20],
    onButtonSound: (...args) => sounds.push(args),
  });
  display.syncHoverAfterDomUpdate();
  assert.equal(display.buttonState(0, false), 2);
  button.x++;
  assert.equal(display.updateStageObjectPositions(new Set([button])), true);
  assert.equal(display.buttonState(0, false), -1);
  group.x--;
  assert.equal(display.updateStageObjectPositions(new Set([group])), true);
  assert.equal(display.buttonState(0, false), 2);
  assert.deepEqual(sounds, [
    [6, 'hit'],
    [6, 'hit'],
  ]);
});

test('changing alpha testing updates a mounted button hit mask even when the stage is idle', async (t) => {
  const {display, stage, base} = renderFixture(t);
  const button = {...base, button: {id: 2, group: 0}};
  button.frames[0].pixels.fill(0);
  const player = stagePlayer(display, [button]);
  display.refreshObjects = async (objects) => {
    stage.children.length = 0;
    await display.appendObjects(stage, objects, () => {}, false);
  };
  const setAlpha = (value) =>
    player.objectCommand({path: [38, 2, -1, 0, 175], args: [value], named: []});
  await display.refreshObjects([button]);
  const original = stage.children[0].style.clipPath;
  await setAlpha(1);
  await player.renderObjects();
  assert.equal(stage.children[0].style.clipPath, 'inset(100%)');
  await setAlpha(7);
  assert.equal(button.alphaTest, 7);
  assert.equal(player.objectsDirty, false);
  await setAlpha(0);
  await player.renderObjects();
  assert.equal(stage.children[0].style.clipPath, original);
});

test('z-sorted children reorder on both z writes and three-argument set_pos', async (t) => {
  const {display, stage, base} = renderFixture(t);
  const first = {...base, z: 1},
    second = {...base, z: 2};
  const group = {
    ...base,
    pattern: -1,
    childSortType: 1,
    children: new Map([
      [0, first],
      [1, second],
    ]),
  };
  const player = stagePlayer(display, [group]);
  stage.isConnected = true;
  display.objectLayer = stage;
  display.refreshObjects = async (objects) => {
    stage.children.length = 0;
    await display.appendObjects(stage, objects, () => {}, false);
  };
  const back = () => display.positionTargets.get(stage.children[0].children[0]).object;
  await display.refreshObjects([group]);
  assert.equal(back(), second);
  player.property([38, 2, -1, 0, 93, -1, 0, 5], 3);
  await player.renderObjects();
  assert.equal(back(), first);
  await player.objectCommand({path: [38, 2, -1, 0, 93, -1, 1, 48], args: [5, 10, 4], named: []});
  await player.renderObjects();
  assert.equal(back(), second);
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
      selector === '[data-siglus-button]' || (selector === '[inert]' && button.inert)
        ? button
        : null;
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
  assert.deepEqual(sounds, [
    [6, 'hit'],
    [6, 'hit'],
  ]);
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
    [
      {
        ...base,
        frames: [base.frames[0], frame('highlight'), frame('selected')],
        button: {id: 0, group: 0, actionNo: 0},
        buttonState: 'select',
      },
    ],
    () => {},
    false,
  );
  const button = stage.children[0];
  button.isConnected = true;
  button.closest = (selector) => (selector === '[data-siglus-button]' ? button : null);
  assert.equal(button.children[0].image, 'selected');
  button.dispatchEvent(new Event('pointerenter'));
  assert.equal(display.buttonState(0, false), 0);
  assert.equal(button.children[0].image, 'selected');
  button.dispatchEvent(Object.assign(new Event('pointerdown'), {button: 0, pointerId: 1}));
  assert.equal(display.buttonState(0, true), 0);
  assert.equal(button.children[0].image, 'selected');
});

test('negative-duration loop events render via tick eval, not WAAPI (#37)', async (t) => {
  t.mock.method(performance, 'now', () => 1250);
  const {display, stage, base} = renderFixture(t);
  const started = 1000;
  await display.appendObjects(
    stage,
    [
      {
        ...base,
        x: 0,
        intEvents: new Map([
          [
            'ch:51',
            {
              mode: 1,
              from: 0,
              target: 100,
              duration: -100,
              delay: 0,
              easing: 0,
              started,
              endAt: Infinity,
            },
          ],
        ]),
      },
    ],
    () => {},
    false,
  );
  // Eval leaf 0x5d3d40: 250 % -100 = 50 -> trunc(100*50/-100) = -50.
  assert.equal(
    stage.children[0].style.left,
    '-50px',
    'loop x with negative duration evaluates signed remainder',
  );

  const trStarted = 1000;
  await display.appendObjects(
    stage,
    [
      {
        ...base,
        intEvents: new Map([
          [
            'ch:72',
            {
              mode: 1,
              from: 0,
              target: 100,
              duration: -100,
              delay: 0,
              easing: 0,
              started: trStarted,
              endAt: Infinity,
            },
          ],
        ]),
      },
    ],
    () => {},
    false,
  );
  const opacityElement = stage.children.at(-1);
  assert.equal(
    opacityElement.style.opacity,
    '0',
    'loop transparency with negative duration evaluates to clamped 0',
  );
});

test('wipe types 20/21/22 use native pattern tables; 5/101 use signed-idiv gradient (#49/#50)', () => {
  assert.deepEqual(
    [...wipe.proceduralWipeMask(21, 4, 4, [0, 0, 0, 0, 0]).values],
    [255, 238, 221, 204, 187, 170, 153, 136, 119, 102, 85, 68, 51, 34, 17, 0],
    'type21 row0 descending pattern',
  );
  assert.deepEqual(
    [...wipe.proceduralWipeMask(20, 4, 4, [0, 0, 0, 0, 0]).values],
    [255, 238, 221, 204, 68, 51, 34, 187, 85, 0, 17, 170, 102, 119, 136, 153],
    'type20 row0 pattern',
  );
  assert.deepEqual(
    [...wipe.proceduralWipeMask(22, 4, 4, [0, 0, 0, 0, 0]).values],
    [255, 238, 221, 204, 136, 153, 170, 187, 119, 102, 85, 68, 0, 17, 34, 51],
    'type22 row0 pattern',
  );
  // Selector opt3 outside 0..7 falls back to row 0; opt4 reverses values.
  assert.equal(wipe.proceduralWipeMask(21, 4, 4, [0, 0, 0, 8, 0]).values[0], 255);
  assert.equal(wipe.proceduralWipeMask(21, 4, 4, [0, 0, 0, -1, 0]).values[0], 255);
  assert.equal(
    wipe.proceduralWipeMask(21, 4, 4, [0, 0, 0, 0, 1]).values[0],
    0,
    'reverse flips 255->0',
  );
  // Tile size opt1/opt2 select cells: tile 2x2 over 4x4 -> cell (1,1) at (2,2) = row0[5].
  assert.equal(wipe.proceduralWipeMask(21, 4, 4, [0, 2, 2, 0, 0]).values[2 * 4 + 2], 170);

  assert.deepEqual(
    [...wipe.proceduralWipeMask(101, 4, 4, [0, 0, 0]).values],
    [255, 255, 255, 255, 127, 127, 127, 127, 128, 128, 128, 128, 0, 0, 0, 0],
    'type101 vertical gradient strip',
  );
  assert.deepEqual(
    [...wipe.proceduralWipeMask(5, 4, 4, [0, 0, 0]).values],
    [...wipe.proceduralWipeMask(101, 4, 4, [0, 0, 0]).values],
    'type 5 shares the 101 gradient builder',
  );
  assert.deepEqual(
    [...wipe.proceduralWipeMask(101, 4, 4, [0, 1, 0]).values],
    [0, 0, 0, 0, 128, 128, 128, 128, 127, 127, 127, 127, 255, 255, 255, 255],
    'opt1=1 reverses the column',
  );
});

test('Pillar2 #473/#457: wipe types 42 and 44 build diagonal shuffled-ramp masks (0x651230/0x651520)', () => {
  const originalRandom = Math.random;
  // Identity shuffle: Fisher-Yates j=floor(rand*(i+1))==i keeps the ramp order.
  Math.random = () => 0.999999;
  try {
    // Type 42 (dispatch 0x627bb4): opt1 direction, opt2 tile [1,128];
    // strip = shuffled ramp over w+h-1=6 diagonals at tile 1: trunc(i*255/5).
    const ramp = [0, 51, 102, 153, 204, 255];
    const forward = wipe.proceduralWipeMask(42, 4, 3, [0, 0, 1]);
    assert.ok(forward, 'type 42 mask exists (was undefined)');
    for (let y = 0; y < 3; y++)
      for (let x = 0; x < 4; x++)
        assert.equal(forward.values[y * 4 + x], ramp[x + y], `42 fwd (${x},${y}) = strip[x+y]`);
    const reverse = wipe.proceduralWipeMask(42, 4, 3, [0, 1, 1]);
    for (let y = 0; y < 3; y++)
      for (let x = 0; x < 4; x++)
        assert.equal(
          reverse.values[y * 4 + x],
          ramp[x + 2 - y],
          `42 rev (${x},${y}) = strip[x+h-1-y]`,
        );
    // Type 44 (dispatch 0x627cef): tile = opt1; dest = max(forward A, reverse B).
    const pair = wipe.proceduralWipeMask(44, 4, 3, [0, 1]);
    assert.ok(pair, 'type 44 mask exists (was undefined)');
    assert.equal(pair.values[0], 102, '44 (0,0) = max(stripA[0]=0, stripB[2]=102)');
    assert.equal(pair.values[2 * 4 + 3], 255, '44 (3,2) = max(stripA[5]=255, stripB[3]=153)');
    assert.equal(pair.values[1 * 4 + 1], 102, '44 (1,1) = max(stripA[2], stripB[2])');
  } finally {
    Math.random = originalRandom;
  }
});

test('kinsoku keeps prohibited chars on the line and discards wrapped spaces (#53)', () => {
  const drawn = [];
  const context = {
    fillText(text, x, y) {
      drawn.push([text, x, y]);
    },
    strokeText(text, x, y) {
      drawn.push([text, x, y]);
    },
    clearRect() {},
    save() {},
    restore() {},
    beginPath() {},
    rect() {},
    clip() {},
  };
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    message: {style: {}},
    text: {style: {textAlign: ''}},
    nativeText: {width: 400, height: 400, getContext: () => context},
    nativeTextTop: 0,
    messageShadow: 0,
    messageColors: {
      text: '#fff',
      fuchi: '#000',
      shadow: '#000',
      nameText: '#fff',
      nameFuchi: '#000',
      nameShadow: '#000',
    },
    currentName: '',
    speakerMetrics: {size: 20},
    hasSeparateSpeaker: () => false,
    tableColor: () => undefined,
    currentText: [],
    messageTextSize: 38,
    mwndLayout: {vertical: false, overflowCheckSize: 0},
    textMetrics: {
      x: 0,
      y: 0,
      width: 152,
      rows: 2,
      spacing: 0,
      lineSpace: 0,
      rubySize: 0,
      rubySpace: 0,
    },
  });
  const layoutRows = (text) => {
    drawn.length = 0;
    display.currentText = [{text}];
    display.drawNativeMessage(display.nativeText);
    return drawn;
  };
  const rowOf = (cells, ch) => cells.find(([t]) => t === ch)?.[2];
  // 4 fullwidth cells exactly fill width 152; 、(0x3002) would wrap but is
  // kinsoku-prohibited and overhangs within width+pitch (190 <= 190).
  let cells = layoutRows('あいうえ、x');
  assert.equal(rowOf(cells, '、'), rowOf(cells, 'あ'), 'prohibited char overhangs on line 1');
  assert.ok(rowOf(cells, 'x') > rowOf(cells, 'あ'), 'x wraps to line 2');
  cells = layoutRows('あいうえ x');
  assert.equal(
    cells.some(([t]) => t === ' '),
    false,
    'wrapped ASCII space discarded',
  );
  assert.ok(rowOf(cells, 'x') > rowOf(cells, 'あ'));
  cells = layoutRows('あいうえ　x');
  assert.equal(
    cells.some(([t]) => t === '\u3000'),
    false,
    'wrapped U+3000 discarded',
  );
  // Second prohibited char exceeds width+pitch (228 > 190) and wraps.
  cells = layoutRows('あいうえ、、x');
  assert.equal(rowOf(cells, '、'), rowOf(cells, 'あ'), 'first prohibited char still overhangs');
  assert.ok(rowOf(cells, 'x') > rowOf(cells, 'あ'));
});

test('emoji tokens become image glyphs in appendRun and native layout (#54)', (t) => {
  const {document} = installRenderingDom(t);
  document.createTextNode = (text) => ({data: text});
  const drawn = [];
  const context = {
    fillText(text, x, y) {
      drawn.push([text, x, y]);
    },
    strokeText() {},
    drawImage(...args) {
      drawn.push(['img', ...args.slice(1)]);
    },
    clearRect() {},
    save() {},
    restore() {},
    beginPath() {},
    rect() {},
    clip() {},
  };
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    message: {hidden: false, style: {}},
    text: {
      style: {textAlign: ''},
      children: [],
      append(child) {
        this.children.push(child);
      },
    },
    nativeText: {width: 400, height: 400, getContext: () => context},
    nativeTextTop: 0,
    messageShadow: 0,
    messageColors: {
      text: '#fff',
      fuchi: '#000',
      shadow: '#000',
      nameText: '#fff',
      nameFuchi: '#000',
      nameShadow: '#000',
    },
    currentName: '',
    speakerMetrics: {size: 20},
    hasSeparateSpeaker: () => false,
    tableColor: () => undefined,
    currentText: [],
    ruby: '',
    messageTextColors: new Map(),
    windowIndex: 0,
    emojiTable: new Map([[0, {index: 0, file: 'ef_kn_moji00', size: 26}]]),
    objectGraphic: async () => undefined,
    paintMessageText() {},
    messageTextSize: 38,
    mwndLayout: {vertical: false, overflowCheckSize: 0},
    textMetrics: {
      x: 0,
      y: 0,
      width: 152,
      rows: 2,
      spacing: 0,
      lineSpace: 0,
      rubySize: 0,
      rubySpace: 0,
    },
  });
  const run = display.appendRun('あ＃Ａ０です');
  assert.equal(display.currentText.length, 3);
  assert.deepEqual(display.currentText[1].emoji, {index: 0, flag: 1, size: 26});
  assert.equal(display.currentText[1].text, '＃Ａ０');
  const spans = display.text.children.filter((c) => c.dataset?.siglusEmoji === '0');
  assert.equal(spans.length, 1);
  assert.equal(spans[0].dataset.emojiFlag, '1');
  const textNodes = display.text.children
    .flatMap((c) => [c, ...(c.children ?? [])])
    .filter((c) => typeof c.data === 'string');
  assert.ok(!textNodes.some((n) => n.data.includes('＃')), 'no literal token text node');
  run.reveal('あ');
  assert.equal(spans[0].style.display, 'none', 'emoji hidden before its reveal step');
  run.reveal('あ＃Ａ０');
  assert.equal(spans[0].style.display, '', 'emoji appears as one reveal step');
  // Native layout: emoji occupies exactly one cell advance.
  drawn.length = 0;
  display.currentText = [
    {text: 'あ'},
    {text: '＃Ａ０', emoji: {index: 0, flag: 1, size: 26}},
    {text: 'x'},
  ];
  display.drawNativeMessage(display.nativeText);
  const xCell = drawn.find(([text]) => text === 'x');
  assert.equal(xCell[1], 76, 'x follows one emoji cell (2 * 38)');
});

test('emoji tokens tokenize inside ruby runs (#84)', (t) => {
  const {document} = installRenderingDom(t);
  document.createTextNode = (text) => ({data: text});
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    message: {hidden: false, style: {}},
    text: {
      style: {textAlign: ''},
      children: [],
      append(child) {
        this.children.push(child);
      },
    },
    nativeText: {width: 400, height: 400, getContext: () => ({})},
    nativeTextTop: 0,
    messageShadow: 0,
    messageColors: {
      text: '#fff',
      fuchi: '#000',
      shadow: '#000',
      nameText: '#fff',
      nameFuchi: '#000',
      nameShadow: '#000',
    },
    currentName: '',
    speakerMetrics: {size: 20},
    hasSeparateSpeaker: () => false,
    tableColor: () => undefined,
    currentText: [],
    ruby: '',
    messageTextColors: new Map(),
    windowIndex: 0,
    emojiTable: new Map([[0, {index: 0, file: 'ef_kn_moji00', size: 26}]]),
    objectGraphic: async () => undefined,
    paintMessageText() {},
    messageTextSize: 38,
    mwndLayout: {vertical: false, overflowCheckSize: 0},
    textMetrics: {
      x: 0,
      y: 0,
      width: 152,
      rows: 2,
      spacing: 0,
      lineSpace: 0,
      rubySize: 0,
      rubySpace: 0,
    },
  });
  display.annotate('reading');
  const run = display.appendRun('あ＃Ａ０です');
  assert.equal(run.ruby, true, 'ruby run keeps ruby reveal semantics');
  assert.equal(display.currentText.length, 3);
  assert.equal(display.currentText[0].ruby, 'reading', 'reading attaches to first base segment');
  assert.deepEqual(
    display.currentText[1].emoji,
    {index: 0, flag: 1, size: 26},
    'emoji tokenized inside ruby base',
  );
  assert.equal(display.currentText[2].text, 'です');
  assert.equal(display.ruby, '', 'pending ruby consumed');
});

test('MWND size op affects subsequent glyphs only (#92)', (t) => {
  const {document} = installRenderingDom(t);
  document.createTextNode = (text) => ({data: text});
  const drawn = [];
  const context = {
    fillText(text, x, y) {
      drawn.push([text, x, y, context.font]);
    },
    strokeText() {},
    clearRect() {},
    save() {},
    restore() {},
    beginPath() {},
    rect() {},
    clip() {},
  };
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    message: {hidden: false, style: {}},
    text: {
      style: {textAlign: ''},
      children: [],
      append(child) {
        this.children.push(child);
      },
    },
    nativeText: {width: 800, height: 400, getContext: () => context},
    nativeTextTop: 0,
    messageShadow: 0,
    messageColors: {
      text: '#fff',
      fuchi: '#000',
      shadow: '#000',
      nameText: '#fff',
      nameFuchi: '#000',
      nameShadow: '#000',
    },
    currentName: '',
    speakerMetrics: {size: 20},
    hasSeparateSpeaker: () => false,
    tableColor: () => undefined,
    currentText: [],
    ruby: '',
    messageTextColors: new Map(),
    windowIndex: 0,
    emojiTable: new Map(),
    objectGraphic: async () => undefined,
    paintMessageText() {},
    messageTextSize: 20,
    defaultTextSize: 20,
    mwndLayout: {vertical: false, overflowCheckSize: 0},
    textMetrics: {
      x: 0,
      y: 0,
      width: 760,
      rows: 2,
      spacing: 0,
      lineSpace: 0,
      rubySize: 0,
      rubySpace: 0,
    },
  });
  const xOf = (ch) => drawn.find(([t]) => t === ch)?.[1];
  const draw = () => {
    drawn.length = 0;
    display.drawNativeMessage(display.nativeText);
  };
  display.appendRun('AB');
  draw();
  assert.equal(xOf('B'), 10, 'B at halfwidth advance of size 20');
  display.setTextSize(40);
  draw();
  assert.equal(xOf('B'), 10, 'existing glyphs keep recorded size (no restyle)');
  assert.match(drawn.find(([t]) => t === 'B')[3], /20px/);
  display.appendRun('C');
  draw();
  assert.equal(xOf('C'), 20, 'C follows AB at their recorded advances');
  assert.match(drawn.find(([t]) => t === 'C')[3], /40px/, 'C drawn at new layer size 40');
});

test('MWND op84 pen offset shifts subsequent glyphs only (#107)', (t) => {
  const {document} = installRenderingDom(t);
  document.createTextNode = (text) => ({data: text});
  const drawn = [];
  const context = {
    fillText(text, x, y) {
      drawn.push([text, x, y]);
    },
    strokeText() {},
    clearRect() {},
    save() {},
    restore() {},
    beginPath() {},
    rect() {},
    clip() {},
  };
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    message: {hidden: false, style: {}},
    text: {
      style: {textAlign: ''},
      children: [],
      append(child) {
        this.children.push(child);
      },
    },
    nativeText: {width: 800, height: 400, getContext: () => context},
    nativeTextTop: 0,
    messageShadow: 0,
    messageColors: {
      text: '#fff',
      fuchi: '#000',
      shadow: '#000',
      nameText: '#fff',
      nameFuchi: '#000',
      nameShadow: '#000',
    },
    currentName: '',
    speakerMetrics: {size: 20},
    hasSeparateSpeaker: () => false,
    tableColor: () => undefined,
    currentText: [],
    ruby: '',
    messageTextColors: new Map(),
    windowIndex: 0,
    emojiTable: new Map(),
    objectGraphic: async () => undefined,
    paintMessageText() {},
    messageTextSize: 20,
    defaultTextSize: 20,
    mwndLayout: {vertical: false, overflowCheckSize: 0},
    textMetrics: {
      x: 0,
      y: 0,
      width: 760,
      rows: 2,
      spacing: 0,
      lineSpace: 0,
      rubySize: 0,
      rubySpace: 0,
    },
  });
  const posOf = (ch) => drawn.find(([t]) => t === ch);
  const draw = () => {
    drawn.length = 0;
    display.drawNativeMessage(display.nativeText);
  };
  display.appendRun('AB');
  draw();
  assert.deepEqual(posOf('B'), ['B', 10, 0]);
  display.setMwndPenOffset(100, 50);
  display.appendRun('C');
  draw();
  assert.deepEqual(posOf('B'), ['B', 10, 0], 'existing glyph unshifted');
  assert.deepEqual(posOf('C'), ['C', 120, 50], 'subsequent glyph shifted by pen offset');
  display.resetMwndPenOffset();
  display.appendRun('D');
  draw();
  assert.deepEqual(posOf('D'), ['D', 30, 0], 'reset restores layer default base');
  // #109: DOM spans carry the same pen shift as relative offsets.
  const cSpan = display.text.children.find((c) => c.style?.left === '100px');
  assert.ok(cSpan, 'DOM span created for shifted run');
  assert.equal(cSpan.style.top, '50px');
  assert.equal(cSpan.style.position, 'relative');
  // Op86 tuple storage: set + flag clear retains values.
  display.setMwndLayerTuple([3, 100, 200, 300]);
  assert.deepEqual(display.mwndLayerTuple, {values: [3, 100, 200, 300], enabled: true});
  display.clearMwndLayerTupleFlag();
  assert.deepEqual(display.mwndLayerTuple, {values: [3, 100, 200, 300], enabled: false});
});

test('color matrix follows native shader composition (#58)', async () => {
  const {computeColorMatrix} = await import('../dist/engines/siglus/mwnd.js');
  const parse = (s) => s.trim().split(/\s+/).map(Number);
  const apply = (m, [r, g, b]) => [
    m[0] * r + m[1] * g + m[2] * b + m[4],
    m[5] * r + m[6] * g + m[7] * b + m[9],
    m[10] * r + m[11] * g + m[12] * b + m[14],
  ];
  // Bright is additive (diag 1, bias +128/255), dark subtractive (bias -128/255).
  const bright = parse(computeColorMatrix({bright: 128}));
  assert.deepEqual([bright[0], bright[6], bright[12]], [1, 1, 1]);
  assert.equal(bright[4], 0.502);
  const dark = parse(computeColorMatrix({dark: 128}));
  assert.deepEqual([dark[0], dark[6], dark[12]], [1, 1, 1]);
  assert.equal(dark[4], -0.502);
  // Mono from the ORIGINAL color with exact g_Mono weights (0.2989/0.5886/0.1145):
  // mono=255 + reverse=255 on (1,0,0) -> mono_y = 0.2989 everywhere.
  const monoRev = parse(computeColorMatrix({mono: 255, reverse: 255}));
  assert.deepEqual(
    apply(monoRev, [1, 0, 0]).map((v) => Number(v.toFixed(4))),
    [0.2989, 0.2989, 0.2989],
  );
  const mono = parse(computeColorMatrix({mono: 255}));
  assert.deepEqual([mono[0], mono[1], mono[2]], [0.2989, 0.5886, 0.1145]);
});

test('tr_rep composition truncates by 255 stepwise with unclamped reps (#59)', (t) => {
  const {display} = renderFixture(t);
  const applyOpacity = (props) => {
    const values = {};
    const element = {
      style: {
        setProperty(k, v) {
          values[k] = v;
        },
      },
      animate() {
        throw new Error('WAAPI not expected for static reps');
      },
    };
    display.applyObjectOpacity(element, {transparency: 255, ...props}, false, 'opacity');
    return values;
  };
  assert.equal(applyOpacity({transparency: 200, trOffsets: [300]}).opacity, String(235 / 255));
  assert.equal(applyOpacity({transparency: 200, trOffsets: [200, 200]}).opacity, String(122 / 255));
  assert.equal(applyOpacity({transparency: 200}).opacity, String(200 / 255));
});

test('wipe types 30/31/32 use 8x8 static pattern tables (#63)', () => {
  const at = (type, w, h, opts, x, y) =>
    wipe.proceduralWipeMask(type, w, h, opts).values[y * w + x];
  assert.equal(at(30, 32, 32, [0, 2, 2, 0, 0], 0, 0), 255);
  assert.equal(at(30, 32, 32, [0, 2, 2, 0, 0], 2, 0), 251, 'cell (1,0) of row 0');
  assert.equal(at(30, 32, 32, [0, 2, 2, 0, 0], 0, 2), 146, 'cell (0,1) of row 0');
  assert.equal(at(30, 32, 32, [0, 2, 2, 8, 0], 0, 0), 255, 'selector 8 falls back to row 0');
  assert.equal(
    at(30, 32, 32, [0, 2, 2, -1, 0], 0, 0),
    255,
    'negative selector falls back to row 0',
  );
  assert.equal(at(30, 32, 32, [0, 2, 2, 0, 1], 0, 0), 0, 'opt4 reverse flips 255->0');
  assert.equal(at(31, 32, 32, [0, 1, 1, 0, 0], 0, 1), 223, 'type31 row0[8]');
  assert.equal(at(32, 32, 32, [0, 1, 1, 0, 0], 0, 1), 195, 'type32 row0[8]');
  // Tile clamp is [1,64] for the 8x8 tiler (not [1,128] as in types 20-22).
  assert.equal(at(30, 128, 8, [0, 200, 8, 0, 0], 64, 0), 251, 'cell boundary at clamped tile 64');
  assert.notDeepEqual(
    [...wipe.proceduralWipeMask(31, 32, 32, [0, 2, 2, 0, 0]).values],
    [...wipe.proceduralWipeMask(32, 32, 32, [0, 2, 2, 0, 0]).values],
    'types 31 and 32 tables differ',
  );
});

test('wipe type 11 is the stack-pattern dissolve (#123)', () => {
  const at = (t, w, h, opts, x, y) => wipe.proceduralWipeMask(t, w, h, opts)?.values[y * w + x];
  assert.equal(at(11, 8, 8, [0, 1, 1], 0, 0), 255);
  assert.equal(at(11, 8, 8, [0, 1, 1], 1, 0), 43);
  assert.equal(at(11, 8, 8, [0, 1, 1], 0, 1), 85);
  assert.equal(at(11, 8, 8, [0, 1, 1], 3, 3), 170);
  assert.equal(at(11, 8, 8, [0, 1, 1], 4, 0), 255, 'pattern repeats every 4 tiles');
  assert.equal(
    wipe.proceduralWipeMask(2, 8, 8, [0, 1, 1]),
    undefined,
    'type 2 never enters the byte table',
  );
  assert.equal(
    wipe.proceduralWipeMask(3, 8, 8, [0, 1, 1]),
    undefined,
    'type 3 is not JT[3] (that is type 20)',
  );
  assert.equal(
    wipe.proceduralWipeMask(4, 8, 8, [0, 1, 1]),
    undefined,
    'type 4 is not JT[4] (that is type 21)',
  );
});

test('Pillar2 #853: wipe type 140 quadrant ramps (0x6550d0)', () => {
  const at = (w, h, opts, x, y) => wipe.proceduralWipeMask(140, w, h, opts)?.values[y * w + x];
  // 4x4: halves 2/2. invert=opt1=0: TL/TR are 255-ramp (cmovnel strips
  // take ramp only when invert!=0), BL/BR are ramp (cmovel strips).
  assert.deepEqual(
    [...wipe.proceduralWipeMask(140, 4, 4, [0, 0]).values],
    [255, 0, 255, 255, 255, 0, 0, 0, 0, 0, 0, 255, 255, 255, 0, 255],
    '140 invert=0 quadrant senses',
  );
  assert.deepEqual(
    [...wipe.proceduralWipeMask(140, 4, 4, [0, 1]).values],
    [0, 255, 0, 0, 0, 255, 255, 255, 255, 255, 255, 0, 0, 0, 255, 0],
    '140 invert=1 flips every quadrant sense',
  );
  // Odd 5x3: wLeft2/wRight3/hTop1/hBottom2; count<=1 ramp is 255.
  assert.equal(at(5, 3, [0, 0], 0, 0), 255, 'TL x=0');
  assert.equal(at(5, 3, [0, 0], 2, 0), 0, 'TR count=1 ramp 255 -> senseB? no: 255-255');
  assert.equal(at(5, 3, [0, 0], 3, 1), 127, 'BR ramp(1,3)=trunc(255/2)');
  assert.equal(at(5, 3, [0, 0], 4, 2), 255, 'BR ramp(2,3)');
  assert.equal(at(5, 3, [0, 0], 0, 2), 255, 'BL ramp(1,2)');
  assert.equal(
    wipe.proceduralWipeMask(140, 0, 4, [0, 0]),
    undefined,
    'non-positive dims return undefined',
  );
});

test('wipe types 40-41 shuffled ramp tiles (#124-#125)', () => {
  // 40: 2x2 tiles of 2px on 4x4 -> ramp bytes {0,85,170,255} shuffled.
  const m40 = wipe.proceduralWipeMask(40, 4, 4, [0, 2, 2]);
  assert.deepEqual(
    [...new Set(m40.values)].sort((a, b) => a - b),
    [0, 85, 170, 255],
  );
  assert.equal(m40.values[0], m40.values[1], 'tile uniform horizontally');
  assert.equal(m40.values[0], m40.values[4], 'tile uniform vertically');
  // 41 horizontal strip (opt1=0): constant down each column.
  const m41 = wipe.proceduralWipeMask(41, 8, 4, [0, 0, 2]);
  assert.equal(m41.values[0], m41.values[8], 'strip repeats per row');
  assert.deepEqual(
    [...new Set(m41.values)].sort((a, b) => a - b),
    [0, 85, 170, 255],
  );
  // 41 vertical strip (opt1!=0): constant across each row.
  const m41v = wipe.proceduralWipeMask(41, 4, 8, [0, 1, 2]);
  assert.equal(m41v.values[0], m41v.values[1], 'vertical strip constant across row');
});

test('wipe type 43 is the max of two shuffled strips (#129)', () => {
  const m = wipe.proceduralWipeMask(43, 8, 8, [0, 2, 2]);
  assert.ok(m, 'type 43 produces a mask');
  for (const v of m.values) assert.ok([0, 85, 170, 255].includes(v), 'max of ramp values');
  for (let by = 0; by < 4; by++)
    for (let bx = 0; bx < 4; bx++) {
      const v = m.values[by * 16 + bx * 2];
      assert.equal(m.values[by * 16 + bx * 2 + 1], v, 'block uniform x');
      assert.equal(m.values[(by * 2 + 1) * 8 + bx * 2], v, 'block uniform y');
    }
});

test('wipe type 61 alternating level halves (#133)', () => {
  const m1 = wipe.proceduralWipeMask(61, 32, 32, [0, 1, 0]);
  assert.ok(m1.values[15 * 32 + 0] < 200, 'opt1=1 west hi-fill angleA byte ~127');
  assert.ok(m1.values[0 * 32 + 16] > 200, 'opt1=1 north lo-fill angleA byte ~255');
  const m0 = wipe.proceduralWipeMask(61, 32, 32, [0, 0, 0]);
  assert.ok(m0.values[15 * 32 + 0] > 200, 'opt1=0 west lo-fill angleA byte ~255');
  assert.ok(m0.values[0 * 32 + 16] < 200, 'opt1=0 north hi-fill angleA byte ~127');
});

test('wipe types 62/63 four-quadrant fans (#115/#116)', () => {
  const at = (t, opts, x, y) => wipe.proceduralWipeMask(t, 32, 32, opts)?.values[y * 32 + x];
  // 63: alternating reverse — W/E direct (byte 255-t), N/S inverted (byte t).
  assert.ok(at(63, [0, 0], 0, 15) > 250, 'west angleA edge first wedge');
  assert.ok(at(63, [0, 0], 16, 0) < 5, 'north inverted angleA edge');
  assert.ok(at(63, [0, 0], 31, 16) > 250, 'east angleA edge');
  assert.ok(at(63, [0, 0], 15, 31) < 5, 'south inverted angleA edge');
  assert.ok(at(63, [0, 1], 0, 15) < 5, 'opt1=1 swaps west');
  assert.ok(at(63, [0, 1], 16, 0) > 250, 'opt1=1 swaps north');
  // 62: bands=1 no inversion; bands=2 repeats two 45deg sub-wedges per quadrant.
  assert.ok(at(62, [0, 0, 0], 16, 0) > 250, 'north direct at bands=1');
  assert.ok(at(62, [0, 1, 0], 8, 0) > 0, 'second 45deg sub-wedge paints diagonal (rel - aA)');
  assert.ok(at(62, [0, 1, 0], 30, 2) > 200, 'second sub-wedge restarts gradient past 45deg');
  assert.deepEqual(
    [...wipe.proceduralWipeMask(62, 32, 32, [0, 9, 0]).values],
    [...wipe.proceduralWipeMask(62, 32, 32, [0, 4, 0]).values],
    'quadrant clamp >4 signed',
  );
  assert.deepEqual(
    [...wipe.proceduralWipeMask(62, 32, 32, [0, -1, 0]).values],
    [...wipe.proceduralWipeMask(62, 32, 32, [0, 0, 0]).values],
    'negative quadrant -> 0',
  );
});

test('wipe types 64-69 sector fans paint radial wedges (#93)', () => {
  const at = (type, w, h, opts, x, y) =>
    wipe.proceduralWipeMask(type, w, h, opts).values[y * w + x];
  // Generator A quad0: origin (0,0), sweep 0..90deg, byte 255-t per wedge.
  // Mid-angle pixel (16,16) sits in the wedge at t=128 -> byte 255-128=127.
  assert.equal(at(64, 32, 32, [0, 0, 0], 16, 16), 127, 'mid-sector wedge byte');
  assert.equal(at(64, 32, 32, [0, 0, 1], 16, 16), 128, 'reverse byte (opt2 setne) inverts');
  assert.equal(at(64, 32, 32, [0, 0, 0], 31, 0), 254, 'angleA edge is first wedge t=1');
  assert.equal(at(64, 32, 32, [0, 0, 0], 0, 31), 0, 'angleB edge is last wedge t=255');
  // opt1 is the quadrant (0..3 validated), not reverse: quad1 origin (31,0).
  assert.equal(at(64, 32, 32, [0, 1, 0], 16, 16), 132, 'quad1 wedge t=123 (origin at (31,0))');
  assert.equal(
    at(64, 32, 32, [0, 1, 0], 31, 31),
    253,
    'quad1 angleA edge is first non-degenerate wedge t=2 (t=1 skipped at 0x651a67)',
  );
  assert.equal(at(64, 32, 32, [0, 1, 0], 0, 0), 0, 'quad1 angleB edge is last wedge t=255');
  assert.equal(at(64, 32, 32, [0, 9, 0], 16, 16), 127, 'quad >=4 falls back to case 0');
  // Type 67 (angle-leaf literal): geometry differs from 64.
  const m64 = wipe.proceduralWipeMask(64, 32, 32, [0, 0, 0]);
  const m67 = wipe.proceduralWipeMask(67, 32, 32, [0, 0, 0]);
  assert.ok(
    m67.values.some((v, i) => v !== m64.values[i]),
    'type 67 differs from 64',
  );
  // Generator B: two fills; lit2 schemes and lit1 doubling differ measurably.
  for (const type of [65, 66, 68, 69]) {
    const m = wipe.proceduralWipeMask(type, 32, 32, [0, 0, 0]);
    assert.ok(m && new Set(m.values).size > 4, `type ${type} non-uniform defined mask`);
  }
  const m65 = wipe.proceduralWipeMask(65, 32, 32, [0, 0, 0]);
  const m66 = wipe.proceduralWipeMask(66, 32, 32, [0, 0, 0]);
  assert.ok(
    m66.values.some((v, i) => v !== m65.values[i]),
    'lit2 level scheme differs',
  );
  const m68 = wipe.proceduralWipeMask(68, 32, 32, [0, 0, 0]);
  assert.ok(
    m68.values.some((v, i) => v !== m65.values[i]),
    'lit1 doubled dims differ',
  );
});

test('overflow gate uses OVERFLOW_CHECK_SIZE margin against layer pen (#48/#121)', () => {
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    mwndLayout: {overflowCheckSize: 200},
    currentText: [{text: 'abc'}],
    messageTextSize: 20,
    text: {style: {textAlign: ''}},
    textMetrics: {
      x: 0,
      y: 0,
      width: 760,
      rows: 1,
      spacing: 0,
      lineSpace: 0,
      rubySize: 0,
      rubySpace: 0,
    },
  });
  const lines = [{cells: [{width: 10, size: 20}], width: 10}];
  assert.equal(display.overflowSlideAllowed(lines), false, 'margin 200 swallows whole text height');
  display.mwndLayout = {overflowCheckSize: 0};
  assert.equal(
    display.overflowSlideAllowed(lines),
    true,
    'margin<=0 skips gate at callers (0x55414d)',
  );
  display.mwndLayout = {overflowCheckSize: -1};
  assert.equal(display.overflowSlideAllowed(lines), true, 'negative margin also skips gate');
  display.mwndLayout = {overflowCheckSize: 10};
  display.textMetrics = {...display.textMetrics, rows: 2};
  assert.equal(display.overflowSlideAllowed(lines), true, 'penY 0+20 < bottom 40-10');
});

test('overflow margin blocks canvas slide past the text bottom (#121)', () => {
  const drawn = [];
  const context = {
    fillText(text, x, y) {
      drawn.push([text, x, y]);
    },
    strokeText() {},
    clearRect() {},
    save() {},
    restore() {},
    beginPath() {},
    rect() {},
    clip() {},
  };
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    message: {style: {}},
    text: {style: {textAlign: ''}},
    nativeText: {width: 400, height: 400, getContext: () => context},
    nativeTextTop: 0,
    messageShadow: 0,
    messageColors: {
      text: '#fff',
      fuchi: '#000',
      shadow: '#000',
      nameText: '#fff',
      nameFuchi: '#000',
      nameShadow: '#000',
    },
    currentName: '',
    speakerMetrics: {size: 20},
    hasSeparateSpeaker: () => false,
    tableColor: () => undefined,
    currentText: [{text: 'ABCD', size: 20}],
    messageTextSize: 20,
    defaultTextSize: 20,
    slideTime: 0,
    slideOffset: 0,
    slideOrigin: 0,
    slideTarget: 0,
    slideStarted: 0,
    slideFrame: 0,
    mwndLayout: {vertical: false, overflowCheckSize: 10},
    textMetrics: {
      x: 0,
      y: 0,
      width: 25,
      rows: 1,
      spacing: 0,
      lineSpace: 0,
      rubySize: 0,
      rubySpace: 0,
    },
  });
  const yOf = (ch) => drawn.find(([t]) => t === ch)?.[2];
  display.drawNativeMessage(display.nativeText);
  assert.equal(yOf('C'), 20, 'margin 10 blocks slide (penY 20+20 !< bottom 20-10)');
  display.mwndLayout = {vertical: false, overflowCheckSize: 0};
  display.slideOffset = 0;
  display.slideTarget = 0;
  drawn.length = 0;
  display.drawNativeMessage(display.nativeText);
  assert.equal(yOf('C'), 0, 'margin 0 skips gate: slide brings row 1 to top');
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
        positionEvents: {
          x: {from: base.x - 20, started: performance.now(), time: {duration: 1000}},
        },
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

test('object.text honors shadowMode 3 (outline+shadow), -1 (system inherit), and 0 (none) (#153)', async (t) => {
  const {display, stage, base} = renderFixture(t);
  display.fontFamily = () => 'sans-serif';
  display.tableColor = (idx) =>
    idx === 1 ? 'rgb(255,0,0)' : idx === 2 ? 'rgb(0,0,255)' : undefined;
  const makeTextObj = (id, shadowMode) => ({
    ...base,
    id,
    name: '',
    frames: [],
    text: {
      value: 'Hi',
      size: 24,
      bold: false,
      shadow: false,
      shadowColor: 1,
      outlineColor: 2,
      shadowMode,
    },
  });

  // shadowMode 3: outline + shadow (0x604ea5 + 0x605120)
  await display.appendObjects(stage, [makeTextObj(1, 3)], () => {}, false);
  const mode3Shadow = stage.children[0].style.textShadow;
  assert.ok(mode3Shadow.includes('rgb(0,0,255)'), `expected outline color in ${mode3Shadow}`);
  assert.ok(mode3Shadow.includes('rgb(255,0,0)'), `expected shadow color in ${mode3Shadow}`);

  // shadowMode -1 inherits this.messageShadow (0x604e97 -> [config+0x194])
  stage.children.length = 0;
  display.messageShadow = 3;
  await display.appendObjects(stage, [makeTextObj(2, -1)], () => {}, false);
  assert.equal(stage.children[0].style.textShadow, mode3Shadow);

  stage.children.length = 0;
  display.messageShadow = 0;
  await display.appendObjects(stage, [makeTextObj(3, -1)], () => {}, false);
  assert.equal(stage.children[0].style.textShadow ?? '', '');

  // Explicit shadowMode 0 produces no shadow even when shadow flag or messageShadow is set
  stage.children.length = 0;
  display.messageShadow = 3;
  await display.appendObjects(stage, [makeTextObj(4, 0)], () => {}, false);
  assert.equal(stage.children[0].style.textShadow ?? '', '');
});

test('Pillar2 #195: wipe type 82 square-ring generator (1.1.141.3 0x652ed0)', () => {
  const mask = wipe.proceduralWipeMask(82, 256, 144, [0, 0]);
  assert.ok(mask, 'type 82 must be defined (was default-undefined)');
  const at = (x, y) => mask.values[y * 256 + x];
  // Center (trunc(256/2)-1, trunc(144/2)-1) = (127,71), R = max(127,129,71,73) = 129.
  assert.equal(at(127, 71), 0, 'ring center is 0');
  assert.equal(at(0, 0), Math.trunc((127 * 255) / 129), 'corner step 127 trunc ramp');
  assert.equal(at(255, 143), Math.trunc((128 * 255) / 129), 'far corner step 128');
  const inverted = wipe.proceduralWipeMask(82, 256, 144, [0, 1]);
  assert.equal(inverted.values[71 * 256 + 127], 255, 'invert flips center');
  assert.equal(inverted.values[0], 255 - Math.trunc((127 * 255) / 129));
  assert.equal(
    wipe.proceduralWipeMask(82, 0, 10, [0, 0]),
    undefined,
    'non-positive dims return undefined (native return 0)',
  );
});

test('Pillar2 #189: wipe type 120 mode/invert mapping and half-strip ramps (1.1.141.3 0x653f50)', () => {
  const at = (m, x, y, w) => m.values[y * w + x];
  // mode 0 (options[1]==0): vertical strip, two half ramps of trunc(i*255/(count-1)).
  const strip = wipe.proceduralWipeMask(120, 8, 6, [0, 0, 0]);
  assert.deepEqual(
    [...Array(6).keys()].map((y) => at(strip, 0, y, 8)),
    [255, 128, 0, 255, 128, 0],
  );
  assert.equal(at(strip, 7, 1, 8), 128, 'strip constant across x');
  const stripInv = wipe.proceduralWipeMask(120, 8, 6, [0, 0, 1]);
  assert.deepEqual(
    [...Array(6).keys()].map((y) => at(stripInv, 3, y, 8)),
    [0, 127, 255, 0, 127, 255],
  );
  // mode !=0: horizontal strip along x (options[1] is mode, NOT reverse).
  const horiz = wipe.proceduralWipeMask(120, 8, 6, [0, 1, 0]);
  assert.deepEqual(
    [...Array(8).keys()].map((x) => at(horiz, x, 0, 8)),
    [255, 170, 85, 0, 255, 170, 85, 0],
  );
  assert.equal(at(horiz, 0, 5, 8), 255, 'horizontal strip constant across y');
  assert.notDeepEqual(
    [...wipe.proceduralWipeMask(120, 8, 6, [0, 1, 0]).values],
    [...wipe.proceduralWipeMask(120, 8, 6, [0, 0, 1]).values],
    'mode (opt1) and invert (opt2) are distinct options',
  );
});

test('Pillar2 #108: wipe downgrade transform 240-243->214 and 220->221 (1.1.141.3 0x6b35c0)', () => {
  const eq = (a, b) => assert.deepEqual([...a.values], [...b.values]);
  eq(
    wipe.proceduralWipeMask(240, 16, 16, [7, 9]),
    wipe.proceduralWipeMask(214, 16, 16, [11, 0, 7, 9]),
    '240 downgrades to 214 with options [11,0,old0,old1]',
  );
  eq(
    wipe.proceduralWipeMask(241, 16, 16, [7, 9]),
    wipe.proceduralWipeMask(214, 16, 16, [11, 0, 7, 9]),
  );
  eq(
    wipe.proceduralWipeMask(242, 16, 16, [7, 9]),
    wipe.proceduralWipeMask(214, 16, 16, [0, 0]),
    '242 downgrades to 214 with options[0]=options[1]=0',
  );
  eq(
    wipe.proceduralWipeMask(243, 16, 16, [7, 9, 1]),
    wipe.proceduralWipeMask(214, 16, 16, [0, 0, 1]),
  );
  const m220 = wipe.proceduralWipeMask(220, 16, 16, [0, 2, 0, 0, 99]);
  assert.ok(m220, '220 remains defined through the 221 transform');
  eq(m220, wipe.proceduralWipeMask(221, 16, 16, [0, 2, 0, 0, 0]));
});

test('Pillar2 #170: ruby distributes per-character on canvas, suppresses on newline/empty base (1.1.141.3 0x5ef2b0)', () => {
  const drawn = [];
  const context = {
    fillText(text, x, y) {
      drawn.push([text, x, y]);
    },
    strokeText() {},
    clearRect() {},
    save() {},
    restore() {},
    beginPath() {},
    rect() {},
    clip() {},
  };
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    message: {style: {}},
    text: {style: {textAlign: ''}},
    nativeText: {width: 400, height: 400, getContext: () => context},
    nativeTextTop: 0,
    messageShadow: 0,
    messageColors: {
      text: '#fff',
      fuchi: '#000',
      shadow: '#000',
      nameText: '#fff',
      nameFuchi: '#000',
      nameShadow: '#000',
    },
    currentName: '',
    speakerMetrics: {size: 20},
    hasSeparateSpeaker: () => false,
    tableColor: () => undefined,
    currentText: [{text: 'あいう', ruby: 'かきく'}],
    messageTextSize: 38,
    mwndLayout: {vertical: false, overflowCheckSize: 0},
    textMetrics: {
      x: 0,
      y: 0,
      width: 400,
      rows: 1,
      spacing: 0,
      lineSpace: 0,
      rubySize: 10,
      rubySpace: 2,
    },
  });
  display.drawNativeMessage(display.nativeText);
  const rubyDraws = drawn.filter(([text]) => 'かきく'.includes(text) && text.length === 1);
  // cell.width=114, rubyAdvance=30, spacing=trunc((114-30)/4)=21 -> x 21, 52, 83.
  assert.deepEqual(
    rubyDraws.map(([, x]) => x),
    [21, 52, 83],
    'ruby glyphs distributed with trunc spacing',
  );
  // Wider ruby than base (native 0x5ef446/0x5ef703): spacing clamps to 0 (no
  // overlapping characters) and centers over base (clamped to base start when <0).
  drawn.length = 0;
  display.currentText = [{text: 'あ'}, {text: 'い', ruby: 'かきくけこ'}];
  display.drawNativeMessage(display.nativeText);
  const wideRuby = drawn.filter(([text]) => 'かきくけこ'.includes(text) && text.length === 1);
  // inline=38, base=38, rubyAdvance=50 -> centered=-6, inline+centered=32>=0 -> x 32,42,52,62,72.
  assert.deepEqual(
    wideRuby.map(([, x]) => x),
    [32, 42, 52, 62, 72],
    'wide ruby centers with spacing=0 and no overlap',
  );
  // At line start (inline=0), negative centered offset clamps to base start 0 (cmovsl).
  drawn.length = 0;
  display.currentText = [{text: 'い', ruby: 'かきくけこ'}];
  display.drawNativeMessage(display.nativeText);
  const clampedRuby = drawn.filter(([text]) => 'かきくけこ'.includes(text) && text.length === 1);
  assert.deepEqual(
    clampedRuby.map(([, x]) => x),
    [0, 10, 20, 30, 40],
    'wide ruby at line start clamps to base start',
  );
  // Empty base run: ruby suppressed (native empty-target gate).
  drawn.length = 0;
  display.currentText = [{text: '', ruby: 'か'}];
  display.drawNativeMessage(display.nativeText);
  assert.equal(
    drawn.some(([text]) => text === 'か'),
    false,
    'ruby over empty base is not drawn',
  );

  // Newline drops the pending reading (native newline gate).
  const host = Object.assign(Object.create(SiglusDisplay.prototype), {
    ruby: 'reading',
    text: {append() {}},
    currentText: [],
    paintMessageText() {},
  });
  host.newline();
  assert.equal(host.ruby, '', 'pending ruby cleared by newline');
});

test('Pillar2 #186: OMV resolver tries only <name>.omv, never extensionless (1.1.141.3 0x61db90)', async () => {
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    files: new Map([['mov/foo', {size: 4, read: async () => new ArrayBuffer(4)}]]),
    signal: {throwIfAborted() {}},
  });
  await assert.rejects(display.loadMovie('foo', false), /Missing Siglus OMV foo/);
});

test('Pillar2 #322: weather count is unclamped and mode-1 spawns in-screen (native 0x605930)', async (t) => {
  installRenderingDom(t);
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    width: 800,
    height: 600,
    objectGraphic: async () => ({
      name: 'snow',
      width: 8,
      height: 8,
      x: 0,
      y: 0,
      centerX: 0,
      centerY: 0,
    }),
  });
  const layer = await display.weatherLayer({
    name: 'snow',
    weather: {mode: 1, params: {0: 100, 1: 0, 2: 120}, started: performance.now()},
  });
  assert.equal(layer.children.length, 100, 'count=100 renders 100 particles (no 48 cap)');
  for (const node of layer.children) {
    const top = Number(/translate\([^,]+, (-?[\d.]+)px/.exec(node.style.transform)[1]);
    assert.ok(top >= 0 && top <= 600, `mode-1 spawn top ${top} inside the screen`);
  }
});

test('weather carries time across fades, wraps signed drift, and cycles reversed cut ranges', async () => {
  const {weatherParticle} = await import('../dist/engines/siglus/weather.js');
  const weather = {mode: 1, params: {1: 1, 2: 4, 3: 2, 4: 300, 5: 1000, 6: -1000, 14: 1000}};
  const sample = weatherParticle(weather, 800, 600, 42);
  const first = sample(0);
  assert.equal(first.opacity, 0);
  // Find the first visible tick independently of the random wait.
  let start = 0;
  while (start < 3000 && sample(start + 4).opacity === 0) start++;
  assert.ok(start < 3000);
  const near = sample(start + 50);
  assert.ok(near.x > first.x && near.y < first.y);
  assert.equal(near.cut, 2);
  assert.equal(sample(start + 150).cut, 3);
  assert.equal(sample(start + 250).cut, 4);
  assert.equal(sample(start + 300).cut, 2);
  assert.equal(sample(start + 500).opacity, 127 / 255);
  const steady = sample(start + 1000);
  assert.equal(steady.opacity, 1);
  assert.ok(steady.x >= 0 && steady.x <= 800 && steady.y >= 0 && steady.y <= 600);
  const late = sample(30000);
  assert.deepEqual(
    late,
    weatherParticle(weather, 800, 600, 42)(30000),
    'redraw reproduces the current particle generation',
  );
});

test('Spica snow selects the requested cut and uses independent drift scales and radial growth', async (t) => {
  installRenderingDom(t);
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const cuts = [];
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    width: 1920,
    height: 1080,
    objectGraphic: async (name, cut) => {
      cuts.push(cut);
      return {width: 48, height: 48, x: 0, y: 0, centerX: 0, centerY: 0};
    },
  });
  const layer = (mode, params) =>
    display.weatherLayer({name: 'ef_snow', weather: {mode, params, started: 0}});
  now = 4000;
  const snow = await layer(1, {
    0: 5,
    1: 0,
    2: 1,
    5: 2500,
    6: 5334,
    7: 3000,
    8: 15,
    12: 750,
    13: 750,
  });
  assert.deepEqual(cuts, [1]);
  assert.equal(snow.children.length, 5);
  for (const particle of snow.children) {
    assert.match(particle.style.transform, /scale\(0.75, 0.75\)/);
    assert.equal(particle.style.opacity, '1');
  }
  const radial = await layer(2, {
    0: 6,
    1: 0,
    2: 2,
    5: 6000,
    7: 4000,
    8: 10,
    11: 960,
    12: 540,
    13: 60,
    14: 350,
    15: 650,
    16: 10,
  });
  assert.deepEqual(cuts, [1, 2]);
  assert.ok(radial.children.some((p) => Number(p.style.opacity) > 0));
  for (const particle of radial.children) {
    const scale = Number(/scale\(([^,]+)/.exec(particle.style.transform)[1]);
    assert.ok(scale >= 0.35 && scale <= 0.65);
  }
});

test('Pillar2 #348: system font merge keeps SHIFTJIS non-@ faces, bundled wins (native 0x6beb80)', async () => {
  const {mergeSiglusSystemFontChoices} = await import('../dist/engines/siglus/display.js');
  const choices = [{name: 'Bundled', family: 'SiglusGame0', proportional: true}];
  mergeSiglusSystemFontChoices(choices, [
    {name: '@MS Gothic', charset: 128, fixedPitch: true, fontType: 4},
    {name: 'MS Gothic', charset: 128, fixedPitch: true, fontType: 4},
    {name: 'Bundled', charset: 128, fixedPitch: false, fontType: 4},
    {name: 'Latin Only', charset: 0, fixedPitch: false, fontType: 4},
    {name: 'Meiryo', charset: 128, fixedPitch: false, fontType: 4},
  ]);
  assert.deepEqual(
    choices.map((c) => c.name),
    ['Bundled', 'MS Gothic', 'Meiryo'],
    '@-faces and non-SHIFTJIS excluded, bundled deduped, system names sorted',
  );
  assert.equal(choices[1].family, 'MS Gothic');
  assert.equal(choices[1].proportional, false);
});

test('Pillar2 #1004: numbered loose .bmp/.png loads via the 0x68d160 stem probe', async (t) => {
  const types = [];
  const source = () => ({size: 3, read: async () => Uint8Array.of(1, 2, 3)});
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    signal: new AbortController().signal,
    files: new Map([
      ['0007.png', source()],
      ['0008.bmp', source()],
    ]),
    graphicCache: new Map(),
    graphicCacheBytes: 0,
    media: new Map(),
    g00Buffers: new Map(),
  });
  const bitmap = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  Object.defineProperty(globalThis, 'createImageBitmap', {
    configurable: true,
    value: async (blob) => {
      types.push(blob.type);
      return {width: 3, height: 2, close() {}};
    },
  });
  t.after(() => {
    if (bitmap) Object.defineProperty(globalThis, 'createImageBitmap', bitmap);
    else delete globalThis.createImageBitmap;
  });
  const png = await display.numberedLooseGraphic('0007');
  assert.equal(png.filename, '0007.png', 'bmp miss falls through to png (TYPE=1 set)');
  assert.equal(png.graphic.width, 3);
  const bmp = await display.objectGraphic('0008.bmp', 0);
  assert.equal(bmp.width, 3, 'ext-suffixed names load loose in objectGraphic');
  assert.deepEqual(types, ['image/png', 'image/bmp']);
  assert.equal(
    await display.objectGraphic('0008.bmp', 1),
    undefined,
    'single loose image has one cut',
  );
  assert.equal(
    await display.numberedLooseGraphic('9999'),
    undefined,
    'missing numbered file -> no frame',
  );
});

test('a stage mask contains the moving row, its number and text, but not adjacent controls', async (t) => {
  const {display, stage, base} = renderFixture(t);
  display.stage = {ownerDocument: document};
  display.fontFamily = () => 'sans-serif';
  display.objectMasks = new Map([[2, {url: 'row-mask', x: 0, y: 12}]]);
  const label = {...base, name: '', frames: [], text: {value: 'Record', size: 16}};
  const row = {
    ...base,
    mask: 2,
    children: new Map([
      [0, base],
      [1, label],
    ]),
  };
  await display.appendObjects(stage, [row, base], () => {}, false, [], false, [10, -45]);
  const [viewport, sibling] = stage.children;
  assert.equal(viewport.style.maskImage, 'url("row-mask")');
  assert.equal(viewport.style.maskPosition, '0px 12px');
  assert.match(viewport.style.cssText, /left:-10px;top:45px/);
  const [background, children] = viewport.firstElementChild.children;
  assert.equal(background.dataset.siglusObject, 'control');
  assert.equal(children.children[0].dataset.siglusObject, 'control');
  assert.equal(children.children[1].dataset.siglusObjectText, '');
  assert.equal(sibling.style.maskImage, undefined);
});

test('text sprites honor their own source crop independently of destination masks', async (t) => {
  const {display, stage, base} = renderFixture(t);
  display.fontFamily = () => 'sans-serif';
  const text = {
    ...base,
    text: {value: 'ABC', size: 16},
    sourceClipEnabled: true,
    sourceClipBounds: [2, 3, 16, 18],
  };
  await display.appendObjects(stage, [text, {...text, sourceClipEnabled: false}], () => {}, false);
  assert.equal(stage.children[0].style.clipPath, 'inset(3px 184px 82px 2px)');
  assert.equal(stage.children[1].style.clipPath, undefined);
});
