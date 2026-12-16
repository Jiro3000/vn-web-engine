import test from 'node:test';
import assert from 'node:assert/strict';
import {BrowserFullscreenMoviePlayer} from '../dist/video/fullscreen-movie.js';
import {BrowserStreamMoviePlayer} from '../dist/video/browser-stream-player.js';
import {createYuvRenderer, YuvRenderer} from '../dist/video/renderer.js';
import {allocateFrame} from '../dist/video/frame.js';

// ---------------------------------------------------------------------------
// Deterministic fixtures: fake DOM, fake object URLs, fake software player and
// fake WebGL. No browser is involved and no wall-clock ordering is asserted.

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function installGlobal(t, key, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, {configurable: true, writable: true, value});
  t.after(() => {
    if (original) Object.defineProperty(globalThis, key, original);
    else delete globalThis[key];
  });
}

function stubObjectUrls(t) {
  const created = [];
  const revoked = [];
  const originals = ['createObjectURL', 'revokeObjectURL'].map((key) => [
    key,
    Object.getOwnPropertyDescriptor(URL, key),
  ]);
  let next = 0;
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: (blob) => {
      const url = `blob:movie/${++next}`;
      created.push({url, blob});
      return url;
    },
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: (url) => revoked.push(url),
  });
  t.after(() => {
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(URL, key, descriptor);
      else delete URL[key];
    }
  });
  return {created, revoked};
}

function stubImageData(t) {
  installGlobal(
    t,
    'ImageData',
    class {
      constructor(data, width, height) {
        this.data = data;
        this.width = width;
        this.height = height;
      }
    },
  );
}

function fakeVideo() {
  const listeners = new Map();
  const video = {
    style: {},
    volume: 1,
    playsInline: false,
    src: '',
    error: null,
    paused: 0,
    loads: 0,
    removed: 0,
    addEventListener(type, listener) {
      const list = listeners.get(type) ?? [];
      list.push(listener);
      listeners.set(type, list);
    },
    removeEventListener(type, listener) {
      const list = listeners.get(type) ?? [];
      const index = list.indexOf(listener);
      if (index >= 0) list.splice(index, 1);
    },
    dispatch(type) {
      for (const listener of [...(listeners.get(type) ?? [])]) listener();
    },
    async play() {},
    pause() {
      video.paused++;
    },
    load() {
      video.loads++;
    },
    removeAttribute() {},
    remove() {
      video.removed++;
    },
  };
  return video;
}

function fakeCanvas2d() {
  const context = {
    puts: [],
    putImageData(image) {
      context.puts.push(image);
    },
  };
  return fakeCanvas({'2d': context});
}

function fakeCanvas(contexts = {}) {
  const canvas = {
    width: 0,
    height: 0,
    style: {},
    removed: 0,
    contextCalls: [],
    getContext(mode) {
      canvas.contextCalls.push(mode);
      return contexts[mode] ?? null;
    },
    remove() {
      canvas.removed++;
    },
  };
  canvas.contexts = contexts;
  return canvas;
}

function fakeDocument(canvasFactory = () => fakeCanvas2d()) {
  const document = {
    defaultView: null,
    visibilityState: 'visible',
    videos: [],
    canvases: [],
    addEventListener() {},
    removeEventListener() {},
    createElement(tag) {
      if (tag === 'canvas') {
        const canvas = canvasFactory();
        document.canvases.push(canvas);
        return canvas;
      }
      const video = fakeVideo();
      document.videos.push(video);
      return video;
    },
  };
  return document;
}

function fakeContainer() {
  const container = {
    children: [],
    append(element) {
      container.children.push(element);
    },
  };
  return container;
}

/** Byte source with no borrowed storage, so both the ASF worker path and the
 * object-URL path copy the bytes. */
function source(bytes) {
  return {
    size: bytes.length,
    async read(offset, length) {
      return bytes.slice(offset, offset + length);
    },
  };
}

const ASF = Uint8Array.from([
  0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11, 0xa6, 0xd9, 0x00, 0xaa, 0x00, 0x62, 0xce, 0x6c,
  0x40, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
]);
const NOT_ASF = Uint8Array.from([
  0x1a, 0x45, 0xdf, 0xa3, 0x93, 0x42, 0x82, 0x88, 0x6d, 0x61, 0x74, 0x72, 0x6f, 0x73, 0x6b, 0x61,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
]);

const request = (path = 'movie.wmv', attenuation = 0) => ({path, attenuation, renderer: 0});

/** Stands in for the shared software decoder owner. `position` and `start` are
 * properties so a test can install a throwing clock or a throwing start. */
function fakeStreamPlayer({width = 16, height = 16, duration = 2} = {}) {
  const player = {
    info: {width, height, duration},
    position: 0,
    decoding: {batches: 0, videoStalls: 0},
    volumes: [],
    closed: 0,
    receive: null,
    async closeAndJoin() {
      player.closed++;
    },
    volume(value) {
      player.volumes.push(value);
    },
    start(receive) {
      if (player.failStart) throw new Error('start boom');
      player.receive = receive;
    },
    frame() {
      player.receive(allocateFrame(width, height));
    },
  };
  return player;
}

function stubStreamOpen(t, impl) {
  const original = BrowserStreamMoviePlayer.open;
  BrowserStreamMoviePlayer.open = impl;
  t.after(() => {
    BrowserStreamMoviePlayer.open = original;
  });
}

function moviePlayer(t, overrides = {}) {
  const container = fakeContainer();
  const document = fakeDocument(overrides.canvasFactory);
  const unsupported = [];
  const player = new BrowserFullscreenMoviePlayer({
    document,
    container,
    open: overrides.open ?? (async () => source(NOT_ASF)),
    unsupported: (path, reason) => unsupported.push([path, reason]),
  });
  t.after(() => player.close());
  return {player, container, document, unsupported};
}

// ---------------------------------------------------------------------------
// Fullscreen movie: HTMLVideoElement path, object URLs, completion, supersede

test('movie video path covers the container and close revokes its one object URL', async (t) => {
  const urls = stubObjectUrls(t);
  const {player, container, document, unsupported} = moviePlayer(t);
  assert.equal(await player.play(request('open.ogv', -600)), true);
  assert.equal(player.playing, true);
  assert.equal(container.children.length, 1);
  const video = document.videos[0];
  assert.equal(video, container.children[0]);
  assert.equal(urls.created.length, 1);
  assert.equal(video.src, urls.created[0].url);
  assert.equal(video.playsInline, true);
  assert.ok(
    Math.abs(video.volume - 10 ** (-600 / 2000)) < 1e-12,
    `attenuation gain ${video.volume}`,
  );
  assert.equal(video.style.objectFit, 'contain');
  player.setVolume(-10000);
  assert.ok(video.volume <= 1e-4, `attenuation -10000 is inaudible, got ${video.volume}`);
  assert.deepEqual(unsupported, []);
  player.close();
  assert.equal(player.playing, false);
  assert.deepEqual(urls.revoked, [urls.created[0].url]);
  assert.equal(video.removed, 1);
  assert.equal(video.loads, 1);
  assert.ok(video.paused >= 1);
  player.close();
  assert.equal(urls.revoked.length, 1, 'a second close has nothing left to revoke');
});

test('movie video path ends at ended and releases the element and URL', async (t) => {
  const urls = stubObjectUrls(t);
  const {player, document, unsupported} = moviePlayer(t);
  await player.play(request());
  document.videos[0].dispatch('ended');
  assert.equal(player.playing, false);
  assert.deepEqual(urls.revoked, [urls.created[0].url]);
  assert.deepEqual(unsupported, []);
});

test('movie video error reports the media error once and completes', async (t) => {
  const urls = stubObjectUrls(t);
  const {player, document, unsupported} = moviePlayer(t);
  await player.play(request());
  const video = document.videos[0];
  video.error = {message: 'decode boom'};
  video.dispatch('error');
  video.dispatch('error');
  assert.deepEqual(unsupported, [['movie.wmv', 'decode boom']]);
  assert.equal(player.playing, false);
  assert.deepEqual(urls.revoked, [urls.created[0].url]);
});

test('movie absent or unreadable file is a false return with no element and no URL', async (t) => {
  const urls = stubObjectUrls(t);
  const missing = moviePlayer(t, {open: async () => null});
  assert.equal(await missing.player.play(request('absent.wmv')), false);
  assert.equal(missing.player.playing, false);
  assert.equal(missing.container.children.length, 0);
  assert.deepEqual(missing.unsupported, []);
  const failing = moviePlayer(t, {
    open: async () => {
      throw new Error('drive unavailable');
    },
  });
  assert.equal(await failing.player.play(request('gone.wmv')), false);
  assert.equal(failing.player.playing, false);
  assert.deepEqual(failing.unsupported, []);
  const truncated = moviePlayer(t, {
    open: async () => ({
      size: 32,
      async read() {
        throw new Error('read fault');
      },
    }),
  });
  assert.equal(await truncated.player.play(request('broken.wmv')), false);
  assert.deepEqual(urls.created, []);
});

test('movie open superseded by close never creates an element or object URL', async (t) => {
  const urls = stubObjectUrls(t);
  let resolveOpen;
  const {player, container} = moviePlayer(t, {
    open: () =>
      new Promise((resolve) => {
        resolveOpen = resolve;
      }),
  });
  const playing = player.play(request());
  player.close();
  resolveOpen(source(NOT_ASF));
  assert.equal(await playing, true);
  assert.equal(container.children.length, 0);
  assert.deepEqual(urls.created, []);
  assert.equal(player.playing, false);
});

// ---------------------------------------------------------------------------
// Fullscreen movie: software ASF path

test('software movie draws frames on the audio clock and completes at its duration', async (t) => {
  stubImageData(t);
  stubObjectUrls(t);
  const streamPlayer = fakeStreamPlayer({duration: 2});
  stubStreamOpen(t, async () => streamPlayer);
  const {player, document, container, unsupported} = moviePlayer(t, {
    open: async () => source(ASF),
  });
  assert.equal(await player.play(request()), true);
  assert.equal(player.playing, true);
  assert.deepEqual(streamPlayer.volumes, [1], 'attenuation 0 is unity gain');
  const canvas = document.canvases[0];
  assert.equal(canvas, container.children[0]);
  assert.deepEqual([canvas.width, canvas.height], [16, 16]);
  streamPlayer.frame();
  streamPlayer.frame();
  const progress = player.progress;
  assert.equal(progress.frames, 2);
  assert.equal(progress.position, 0);
  assert.equal(progress.duration, 2);
  assert.deepEqual(progress.decoding, {batches: 0, videoStalls: 0});
  player.setVolume(-600);
  assert.ok(Math.abs(streamPlayer.volumes[1] - 10 ** (-600 / 2000)) < 1e-12);
  streamPlayer.position = 2;
  await delay(50);
  assert.equal(player.playing, false);
  assert.equal(streamPlayer.closed, 1);
  assert.equal(canvas.removed, 1);
  assert.deepEqual(unsupported, []);
  assert.equal(player.progress, null);
});

test('software movie decoder failure reports through progress as null and closes', async (t) => {
  stubImageData(t);
  const streamPlayer = fakeStreamPlayer();
  Object.defineProperty(streamPlayer, 'position', {
    get() {
      throw new Error('decoder boom');
    },
  });
  stubStreamOpen(t, async () => streamPlayer);
  const {player, unsupported} = moviePlayer(t, {open: async () => source(ASF)});
  await player.play(request());
  assert.doesNotThrow(() => player.progress);
  assert.equal(player.progress, null);
  assert.equal(player.playing, true, 'the poll owns completion, not the diagnostic');
  await delay(50);
  assert.deepEqual(unsupported, [['movie.wmv', 'Error: decoder boom']]);
  assert.equal(player.playing, false);
  assert.equal(streamPlayer.closed, 1);
});

test('software movie renderer failure reports once and stops drawing', async (t) => {
  stubImageData(t);
  const streamPlayer = fakeStreamPlayer();
  stubStreamOpen(t, async () => streamPlayer);
  const {player, document, unsupported} = moviePlayer(t, {
    open: async () => source(ASF),
    canvasFactory: () => fakeCanvas(),
  });
  assert.equal(await player.play(request()), true);
  streamPlayer.frame();
  assert.deepEqual(unsupported, [['movie.wmv', 'Error: Cannot create a movie graphics context']]);
  assert.equal(player.playing, false);
  assert.equal(streamPlayer.closed, 1);
  streamPlayer.frame();
  streamPlayer.frame();
  assert.equal(unsupported.length, 1, 'a released movie is not reported again');
  assert.equal(document.canvases[0].removed, 1);
});

test('software movie open failure is reported and leaves nothing playing', async (t) => {
  stubStreamOpen(t, async () => {
    throw new Error('open boom');
  });
  const {player, unsupported} = moviePlayer(t, {open: async () => source(ASF)});
  assert.equal(await player.play(request()), true, 'a movie that cannot start still completes');
  assert.equal(player.playing, false);
  assert.deepEqual(unsupported, [['movie.wmv', 'Error: open boom']]);
});

test('software movie start failure joins the opened player and releases the canvas', async (t) => {
  stubImageData(t);
  const streamPlayer = fakeStreamPlayer();
  streamPlayer.failStart = true;
  stubStreamOpen(t, async () => streamPlayer);
  const {player, document, unsupported} = moviePlayer(t, {open: async () => source(ASF)});
  assert.equal(await player.play(request()), true);
  assert.deepEqual(unsupported, [['movie.wmv', 'Error: start boom']]);
  assert.equal(player.playing, false);
  assert.equal(streamPlayer.closed, 1);
  assert.equal(document.canvases[0].removed, 1);
});

test('software movie open superseded by close joins the player once and reports nothing', async (t) => {
  const streamPlayer = fakeStreamPlayer();
  let resolveOpen;
  stubStreamOpen(
    t,
    () =>
      new Promise((resolve) => {
        resolveOpen = resolve;
      }),
  );
  const {player, container, unsupported} = moviePlayer(t, {open: async () => source(ASF)});
  const playing = player.play(request());
  await delay(0);
  assert.equal(typeof resolveOpen, 'function', 'play reached the software decoder open');
  player.close();
  resolveOpen(streamPlayer);
  assert.equal(await playing, true);
  await delay(10);
  assert.equal(streamPlayer.closed, 1);
  assert.equal(player.playing, false);
  assert.equal(container.children.length, 0);
  assert.deepEqual(unsupported, []);
});

test('software movie cleanup failure is not an unhandled rejection', async (t) => {
  stubImageData(t);
  const streamPlayer = fakeStreamPlayer();
  streamPlayer.closeAndJoin = async () => {
    throw new Error('close boom');
  };
  stubStreamOpen(t, async () => streamPlayer);
  const rejections = [];
  const onRejection = (reason) => rejections.push(reason);
  process.on('unhandledRejection', onRejection);
  t.after(() => process.removeListener('unhandledRejection', onRejection));
  const {player} = moviePlayer(t, {open: async () => source(ASF)});
  await player.play(request());
  player.close();
  await delay(20);
  assert.deepEqual(rejections, []);
  assert.equal(player.playing, false);
});

// ---------------------------------------------------------------------------
// Renderer: geometry checks, WebGL texture upload, resize, context loss

class FakeGl {
  constructor(options = {}) {
    this.VERTEX_SHADER = 1;
    this.FRAGMENT_SHADER = 2;
    this.COMPILE_STATUS = 3;
    this.LINK_STATUS = 4;
    this.ARRAY_BUFFER = 5;
    this.STATIC_DRAW = 6;
    this.FLOAT = 7;
    this.TEXTURE0 = 8;
    this.TEXTURE_2D = 9;
    this.TEXTURE_MIN_FILTER = 10;
    this.TEXTURE_MAG_FILTER = 11;
    this.TEXTURE_WRAP_S = 12;
    this.TEXTURE_WRAP_T = 13;
    this.LINEAR = 14;
    this.CLAMP_TO_EDGE = 15;
    this.UNPACK_ALIGNMENT = 16;
    this.LUMINANCE = 17;
    this.UNSIGNED_BYTE = 18;
    this.TRIANGLE_STRIP = 19;
    this.compileOk = options.compileOk ?? true;
    this.linkOk = options.linkOk ?? true;
    this.lost = options.lost ?? false;
    this.deletedShaders = 0;
    this.deletedPrograms = 0;
    this.deletedBuffers = 0;
    this.deletedTextures = 0;
    this.loseCalls = 0;
    this.texImages = [];
    this.viewports = [];
    this.scales = [];
    this.draws = 0;
  }
  createShader() {
    return {};
  }
  shaderSource() {}
  compileShader() {}
  getShaderParameter() {
    return this.compileOk;
  }
  getShaderInfoLog() {
    return 'shader boom';
  }
  deleteShader() {
    this.deletedShaders++;
  }
  createProgram() {
    return {};
  }
  attachShader() {}
  linkProgram() {}
  getProgramParameter() {
    return this.linkOk;
  }
  deleteProgram() {
    this.deletedPrograms++;
  }
  useProgram() {}
  createBuffer() {
    return {};
  }
  bindBuffer() {}
  bufferData() {}
  deleteBuffer() {
    this.deletedBuffers++;
  }
  getAttribLocation() {
    return 0;
  }
  enableVertexAttribArray() {}
  vertexAttribPointer() {}
  getUniformLocation(_program, name) {
    return {name};
  }
  createTexture() {
    return {};
  }
  activeTexture() {}
  bindTexture() {}
  texParameteri() {}
  uniform1i() {}
  uniform2f(_location, x, y) {
    this.scales.push([x, y]);
  }
  pixelStorei() {}
  deleteTexture() {
    this.deletedTextures++;
  }
  getExtension() {
    return {
      loseContext: () => {
        this.loseCalls++;
      },
    };
  }
  isContextLost() {
    return this.lost;
  }
  viewport(...args) {
    this.viewports.push(args);
  }
  texImage2D(...args) {
    this.texImages.push(args);
  }
  drawArrays() {
    this.draws++;
  }
}

test('WebGL renderer rejects a truncated plane before uploading anything', () => {
  const gl = new FakeGl();
  const renderer = createYuvRenderer(fakeCanvas({webgl: gl}));
  assert.ok(renderer instanceof YuvRenderer);
  const frame = allocateFrame(16, 16);
  assert.throws(
    () => renderer.draw({...frame, y: new Uint8Array(16)}),
    /Truncated movie frame planes/,
  );
  assert.throws(
    () => renderer.draw({...frame, cr: new Uint8Array(0)}),
    /Truncated movie frame planes/,
  );
  assert.deepEqual(gl.texImages, []);
  assert.equal(gl.draws, 0);
  renderer.dispose();
});

test('both renderers reject unusable frame geometry before touching the canvas', () => {
  const gl = new FakeGl();
  const glRenderer = createYuvRenderer(fakeCanvas({webgl: gl}));
  const canvas2d = fakeCanvas2d();
  const renderer2d = createYuvRenderer(canvas2d);
  const frame = allocateFrame(16, 16);
  for (const bad of [
    {...frame, stride: 15},
    {...frame, paddedHeight: 15},
    {...frame, width: 0},
    {...frame, width: 32},
    {...frame, height: 24},
    {...frame, stride: 16.5},
    {...frame, paddedHeight: Number.NaN},
  ])
    assert.throws(() => glRenderer.draw(bad), /Invalid movie frame geometry/);
  assert.deepEqual(gl.texImages, []);
  assert.throws(() => renderer2d.draw({...frame, stride: 15}), /Invalid movie frame geometry/);
  assert.deepEqual([canvas2d.width, canvas2d.height], [0, 0], 'the canvas keeps its size');
  assert.equal(canvas2d.contexts['2d'].puts.length, 0);
  glRenderer.dispose();
  renderer2d.dispose();
});

test('WebGL draw resizes the canvas and uploads whole padded planes', () => {
  const gl = new FakeGl();
  const canvas = fakeCanvas({webgl: gl});
  const renderer = createYuvRenderer(canvas);
  renderer.draw(allocateFrame(32, 20));
  assert.deepEqual([canvas.width, canvas.height], [32, 20]);
  assert.deepEqual(gl.viewports, [[0, 0, 32, 20]]);
  assert.deepEqual(
    gl.texImages.map((args) => [args[3], args[4]]),
    [
      [32, 32],
      [16, 16],
      [16, 16],
    ],
  );
  assert.ok(Math.abs(gl.scales[0][0] - 1) < 1e-9, 'a full stride has no horizontal scale');
  assert.ok(Math.abs(gl.scales[0][1] - 20 / 32) < 1e-9);
  renderer.draw(allocateFrame(16, 16));
  assert.deepEqual([canvas.width, canvas.height], [16, 16]);
  assert.deepEqual(gl.viewports.at(-1), [0, 0, 16, 16]);
  assert.equal(gl.draws, 2);
  renderer.dispose();
});

test('WebGL renderer refuses an already lost context without allocating shaders', () => {
  const gl = new FakeGl({lost: true});
  const canvas = fakeCanvas({webgl: gl});
  assert.throws(() => createYuvRenderer(canvas), /graphics context is already lost/);
  assert.deepEqual([gl.deletedShaders, gl.deletedPrograms, gl.deletedBuffers], [0, 0, 0]);
  assert.equal(gl.loseCalls, 0);
  assert.deepEqual(canvas.contextCalls, ['webgl'], 'a lost GL canvas never falls back to 2D');
});

test('WebGL renderer dispose after context loss releases each object once', () => {
  const gl = new FakeGl();
  const renderer = createYuvRenderer(fakeCanvas({webgl: gl}));
  renderer.draw(allocateFrame(16, 16));
  gl.lost = true;
  assert.throws(() => renderer.draw(allocateFrame(16, 16)), /context was lost/);
  assert.doesNotThrow(() => renderer.dispose());
  assert.deepEqual(
    [gl.deletedTextures, gl.deletedBuffers, gl.deletedPrograms, gl.loseCalls],
    [3, 1, 1, 1],
  );
  assert.doesNotThrow(() => renderer.dispose());
  assert.deepEqual([gl.deletedTextures, gl.deletedPrograms], [3, 1]);
});

test('canvas 2D fallback resizes for a padded frame and draws limited-range black', (t) => {
  stubImageData(t);
  const canvas = fakeCanvas2d();
  const renderer = createYuvRenderer(canvas);
  const frame = allocateFrame(32, 20);
  frame.y.fill(16);
  frame.cb.fill(128);
  frame.cr.fill(128);
  renderer.draw(frame);
  assert.deepEqual([canvas.width, canvas.height], [32, 20]);
  const [image] = canvas.contexts['2d'].puts;
  assert.deepEqual([image.width, image.height], [32, 20]);
  assert.deepEqual([...image.data.slice(0, 4)], [0, 0, 0, 255]);
  renderer.draw(frame);
  assert.equal(canvas.contexts['2d'].puts.length, 2);
  renderer.dispose();
  assert.throws(() => renderer.draw(frame), /disposed/);
});
