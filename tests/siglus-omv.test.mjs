import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {OggPacketAssembler, readOggPage} from '../dist/formats/ogg/page.js';
import {SiglusOmv} from '../dist/formats/siglus/omv.js';
import {readTheoraOgg, TheoraDecoder} from '../dist/formats/theora/index.js';
import {TheoraReconstruction} from '../dist/formats/theora/wasm-reconstruction.js';
import {SiglusOmvPlayback} from '../dist/video/siglus-omv-playback.js';

function indexedOmv(payload, info) {
  const pages = [];
  const frames = [];
  const assembler = new OggPacketAssembler();
  let pendingFrom = 0;
  let keyframe = 0;
  let headers = 3;
  for (let offset = 0; offset < payload.length;) {
    const page = readOggPage(payload, offset);
    const pageNo = pages.length;
    const startPage = assembler.pending ? pendingFrom : pageNo;
    const packets = assembler.push(page);
    if (assembler.pending && (packets.length || startPage === pageNo)) pendingFrom = pageNo;
    const headerPackets = Math.min(headers, packets.length);
    headers -= headerPackets;
    const data = packets.slice(headerPackets);
    pages.push([
      pageNo,
      0,
      page.bytes.length,
      offset,
      startPage,
      packets.length,
      data.length ? frames.length : -1,
    ]);
    for (const [slot, packet] of data.entries()) {
      const frame = frames.length;
      if (packet.length && !(packet[0] & 0x40)) keyframe = frame;
      frames.push([
        frame,
        pageNo,
        slot,
        Number(keyframe === frame),
        keyframe,
        frames[keyframe]?.[1] ?? pageNo,
        0,
        0,
      ]);
    }
    offset += page.bytes.length;
  }
  const offset = 168 + pages.length * 28 + frames.length * 32;
  const bytes = new Uint8Array(offset + payload.length);
  const values = new DataView(bytes.buffer);
  for (const [at, value] of [
    [0, 168],
    [4, 257],
    [44, info.pictureWidth],
    [48, info.pictureHeight],
    [60, 33333],
    [76, pages.length],
    [80, frames.length],
  ])
    values.setUint32(at, value, true);
  let at = 168;
  for (const row of [...pages, ...frames]) {
    for (const value of row) {
      values.setUint32(at, value, true);
      at += 4;
    }
  }
  bytes.set(payload, offset);
  return {bytes, firstData: offset + pages[frames[0][1]][3]};
}

test('indexed OMV opens without reading video packets and seeks to matching pixels', async () => {
  const payload = await readFile(new URL('./fixtures/theora/testsrc2-444.ogv', import.meta.url));
  const {bytes, firstData} = indexedOmv(payload, readTheoraOgg(payload).info);
  const reads = [];
  const source = {
    size: bytes.length,
    async read(offset, length) {
      reads.push({offset, length});
      return bytes.subarray(offset, offset + length);
    },
  };
  const movie = await SiglusOmv.open(source);
  assert.ok(reads.every(({offset, length}) => offset + length <= firstData));
  const reference = new SiglusOmv(bytes);
  assert.equal(movie.frames, reference.frames);
  for (const index of [0, 8, reference.frames - 1, 11, 0])
    assert.deepEqual(await movie.readFrame(index), reference.frame(index));
  assert.ok(reads.every(({length}) => length < source.size));

  // An index with contradictory lengths still plays through the complete Ogg reader.
  bytes[168 + 8]++;
  reads.length = 0;
  const fallback = await SiglusOmv.open(source);
  assert.ok(reads.some(({length}) => length === source.size));
  assert.deepEqual(await fallback.readFrame(11), reference.frame(11));
});

test('Siglus OMV restores BGR and all three alpha segments from a 4:4:4 stream', async () => {
  const payload = await readFile(new URL('./fixtures/theora/testsrc2-444.ogv', import.meta.url));
  const {info, setup, packets} = readTheoraOgg(payload);
  const width = info.pictureWidth;
  const height = Math.floor((info.pictureHeight * 3) / 4);
  const alphaRows = Math.ceil(height / 3);
  assert.equal(info.pictureHeight, height + alphaRows);

  const offset = 168 + 28 + 32;
  const bytes = new Uint8Array(offset + payload.length);
  const header = new DataView(bytes.buffer);
  for (const [at, value] of [
    [0, 168],
    [4, 257],
    [40, 1],
    [44, width],
    [48, height],
    [60, 33333],
    [76, 1],
    [80, 1],
  ])
    header.setUint32(at, value, true);
  bytes.set(payload, offset);
  const movie = new SiglusOmv(bytes);
  assert.equal(movie.frames, packets.length);
  const rgba = movie.frame(0);

  const decoder = new TheoraDecoder(info, setup);
  decoder.decode(packets[0]);
  const planes = decoder.frame.map((plane, index) => {
    const pixels = new Uint8Array(plane.width * plane.height);
    decoder.copyPlane(index, pixels);
    return pixels;
  });
  const stride = decoder.frame[0].width;
  const top = decoder.frame[0].height - info.pictureHeight - info.pictureY;
  for (const y of [0, alphaRows, alphaRows * 2, height - 1]) {
    const x = Math.floor(width / 2);
    const color = (top + y) * stride + info.pictureX + x;
    const alpha = (top + height + (y % alphaRows)) * stride + info.pictureX + x;
    const pixel = (y * width + x) * 4;
    assert.deepEqual(
      [...rgba.subarray(pixel, pixel + 4)],
      [
        planes[2][color],
        planes[1][color],
        planes[0][color],
        planes[Math.floor(y / alphaRows)][alpha],
      ],
    );
  }
  movie.frame(packets.length - 1);
  assert.deepEqual(movie.frame(0), rgba);

  // #71: mode outside {0,1,2} loads and decodes, conversion no-ops (zeros).
  header.setUint32(40, 3, true);
  const oddMovie = new SiglusOmv(bytes);
  assert.deepEqual(oddMovie.frame(0), new Uint8ClampedArray(width * height * 4));
});

test('Siglus full-range YCbCr preserves reference clipping and half-value rounding', async () => {
  const width = 257;
  const pairs = [
    [3, 253],
    [253, 3],
    [78, 178],
    [178, 78],
    [128, 128],
    [0, 0],
    [255, 255],
  ];
  const height = pairs.length;
  const expected = new Uint8ClampedArray(width * height * 4);
  const {setup} = readTheoraOgg(
    await readFile(new URL('./fixtures/theora/testsrc2-444.ogv', import.meta.url)),
  );
  const simd = TheoraReconstruction.create(
    Math.ceil((width * height) / 64) * 3,
    setup,
    expected.length,
  );
  assert.ok(simd);
  const planes = Array.from({length: 3}, () => ({width, height, data: simd.bytes(width * height)}));
  for (const [row, [cb, cr]] of pairs.entries()) {
    for (let col = 0; col < width; col++) {
      const y = col & 255;
      const offset = (height - 1 - row) * width + col;
      planes[0].data[offset] = y;
      planes[1].data[offset] = cb;
      planes[2].data[offset] = cr;
      expected.set(
        [
          y + 1.402 * (cr - 128),
          y - 0.34414 * (cb - 128) - 0.71414 * (cr - 128),
          y + 1.772 * (cb - 128),
          255,
        ],
        (row * width + col) * 4,
      );
      // set() on a clamped array uses the same byte rounding as individual writes.
    }
  }
  const movie = Object.assign(Object.create(SiglusOmv.prototype), {
    width,
    height,
    frames: 1,
    mode: 2,
    decoded: 0,
    keyframes: Int32Array.of(0),
    stream: {info: {pictureWidth: width, pictureHeight: height, pictureX: 0, pictureY: 0}},
    decoder: {frame: planes, omvRgba() {}},
  });
  assert.deepEqual(movie.frame(0), expected);
  assert.deepEqual(simd.rgba(planes, 2, width, height, 0, height - 1), expected);
});

test('Siglus OMV seeks backward from the nearest independent frame', () => {
  const decoded = [];
  const movie = Object.assign(Object.create(SiglusOmv.prototype), {
    width: 1,
    height: 1,
    frames: 6,
    mode: 0,
    decoded: 5,
    keyframes: Int32Array.of(0, 0, 0, 3, 3, 3),
    stream: {
      info: {pictureWidth: 1, pictureHeight: 1, pictureX: 0, pictureY: 0},
      packets: [0, 1, 2, 3, 4, 5],
    },
    decoder: {
      frame: Array.from({length: 3}, () => ({width: 1, height: 1, data: Uint8Array.of(0)})),
      decode: (packet) => decoded.push(packet),
      omvRgba() {},
    },
  });
  assert.deepEqual(movie.frame(4), Uint8ClampedArray.of(0, 0, 0, 255));
  assert.deepEqual(decoded, [3, 4]);
});

test('Siglus check_movie reports prepared and paused OMVs until playback ends', async () => {
  const movie = Object.create(SiglusOmvPlayback.prototype);
  Object.assign(movie, {info: {duration: 4000}, pausedAt: 0, connections: new Set()});
  const player = Object.create(SiglusPlayer.prototype);
  player.objects = [new Map([[0, {movie}]]), new Map()];
  const check = (id) => player.objectCommand({path: [38, 2, -1, id, 127], args: [], named: []});

  assert.equal(await check(1), 0);
  assert.equal(await check(0), 1);
  assert.equal(movie.playing, false);
  movie.seek(500);
  movie.play();
  assert.equal(movie.playing, true);
  movie.pause();
  assert.equal(movie.playing, false);
  assert.equal(await check(0), 1);
  movie.seek(4000);
  assert.equal(await check(0), 0);
  // #72: seek stores the raw signed position; get_time (jt138) returns the
  // signed remainder by duration, and 0 without a movie.
  const getTime = (id) => player.objectCommand({path: [38, 2, -1, id, 138], args: [], named: []});
  const seekTo = (id, t) =>
    player.objectCommand({path: [38, 2, -1, id, 137], args: [t], named: []});
  await seekTo(0, 4500);
  assert.equal(await getTime(0), 500, '4500 % 4000 = 500');
  await seekTo(0, -500);
  assert.equal(await getTime(0), -500, 'signed remainder');
  assert.equal(movie.pausedAt, -500, 'seek stores raw');
  assert.equal(await getTime(1), 0, 'no movie -> 0');
});

test('Pillar2 #1038: negative OMV seek selects frame 0 (native 0x6f78f0 lower gate)', async () => {
  const decoded = [];
  const movie = Object.create(SiglusOmvPlayback.prototype);
  Object.assign(movie, {
    info: {duration: 4000, frameTime: 1000},
    pausedAt: 0,
    connections: new Set(),
    presented: {index: 3},
    decode: async (index) => {
      decoded.push(index);
      movie.presented = {index};
    },
  });
  await movie.restoreFrame(-500);
  assert.deepEqual(decoded, [0], 'time <= 0 selects frame 0, never index -1');
  assert.equal(movie.pausedAt, -500, 'seek still stores the raw signed time');
  await movie.restoreFrame(2500);
  assert.deepEqual(decoded, [0, 2]);
  await movie.restoreFrame(99999);
  assert.deepEqual(decoded, [0, 2, 3], 'upper clamp unchanged');
});

test('ended non-looping movies auto-free on tick, others pause (#111)', async () => {
  const player = Object.create(SiglusPlayer.prototype);
  const mkMovie = () => {
    const m = Object.create(SiglusOmvPlayback.prototype);
    Object.assign(m, {info: {duration: 4000}, pausedAt: 4000, connections: new Set()});
    return m;
  };
  player.objects = [
    new Map([
      [0, {movie: mkMovie(), movieMeta: {loop: false, autoFree: true, readyOnly: false}}],
      [1, {movie: mkMovie(), movieMeta: {loop: false, autoFree: false, readyOnly: false}}],
      [2, {movie: mkMovie(), movieMeta: {loop: true, autoFree: true, readyOnly: false}}],
    ]),
    new Map(),
  ];
  player.sweepEndedMovies();
  assert.equal(player.objects[0].has(0), false, 'auto_free freed at end of playback');
  assert.equal(player.objects[0].has(1), true, 'non-autoFree object remains');
  assert.equal(player.objects[0].has(2), true, 'looping movie never ends');
  assert.equal(await player.objectCommand({path: [38, 2, -1, 0, 62], args: [], named: []}), '');
});

test('Siglus OMV copies transparent bitmap frames and releases superseded transfers', (t) => {
  const calls = [];
  class Worker {
    terminate() {}
  }
  for (const [key, value] of Object.entries({
    Worker,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {configurable: true, value});
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }
  const movie = new SiglusOmvPlayback(new AbortController().signal, false);
  movie.info = {width: 1, height: 1, duration: 1000, frameTime: 20};
  const first = {close: () => calls.push('close first')};
  const next = {close: () => calls.push('close next')};
  const late = {close: () => calls.push('close late')};
  const context = {
    drawImage(bitmap) {
      assert.equal(this.globalCompositeOperation, 'copy');
      assert.equal(bitmap, first);
      calls.push('draw first');
    },
  };
  movie.setFrame({index: 0, bitmap: first});
  movie.connect({getContext: () => context, isConnected: true});
  movie.setFrame({index: 1, bitmap: next});
  movie.close();
  movie.setFrame({index: 2, bitmap: late});
  assert.deepEqual(calls, ['draw first', 'close first', 'close next', 'close late']);
});

test('Pillar2 #162: OMV header dword 0 is not validated, only the 257 word (1.1.141.3 0x6f67f0)', async () => {
  const payload = await readFile(new URL('./fixtures/theora/testsrc2-444.ogv', import.meta.url));
  const {bytes} = indexedOmv(payload, readTheoraOgg(payload).info);
  const source = {
    size: bytes.length,
    async read(offset, length) {
      return bytes.subarray(offset, offset + length);
    },
  };
  const reference = new SiglusOmv(bytes);
  // Zero the header-size dword: native reads 168 bytes unconditionally and
  // never compares dword 0 (6f6913/6f6926), so the file still opens.
  new DataView(bytes.buffer).setUint32(0, 0, true);
  const movie = await SiglusOmv.open(source);
  assert.deepEqual(
    await movie.readFrame(0),
    reference.frame(0),
    'dword@0 == 0 still decodes frame 0',
  );
  // The 257 version word remains the sole header gate (6f6930/6f693a).
  new DataView(bytes.buffer).setUint16(4, 256, true);
  await assert.rejects(SiglusOmv.open(source), /Unsupported Siglus OMV header/);
});

test('Pillar2 #328: Ogg assembler resyncs after a sequence gap (native 0x6f8f30)', () => {
  const page = (sequence, flags, lacing, body) => ({
    bytes: new Uint8Array([0x4f, 0x67, 0x67, 0x53, ...body]),
    offset: 0,
    flags,
    granule: 0n,
    serial: 7,
    sequence,
    checksum: 0,
    lacing: new Uint8Array(lacing),
    bodyOffset: 4,
  });
  const text = (bytes) => new TextDecoder().decode(bytes);
  const assembler = new OggPacketAssembler();
  // seq0: packet "ab" spread as [255-char bad packet start] is avoided here;
  // use a continued packet: lacing [2] with no terminator would need 255s.
  // Simpler: seq0 lacing [255, 1] completes one 256-byte packet; then a
  // partial packet [255] stays pending across the gap.
  const big = new Uint8Array(256).fill(0x61);
  assert.equal(assembler.push(page(0, 0, [255, 1], big)).length, 1);
  assembler.push(page(1, 0, [255], new Uint8Array(255).fill(0x62)));
  assert.equal(assembler.pendingSize, 255);
  // seq3 (gap): continued page whose first <255 segment ends the truncated
  // packet; that fragment is discarded, "xy" completes cleanly.
  const resumed = assembler.push(
    page(3, 1, [3, 2], new Uint8Array([0x63, 0x63, 0x63, 0x78, 0x79])),
  );
  assert.deepEqual(resumed.map(text), ['xy']);
  assert.equal(assembler.pending, false);
});

test('nested wind movie freezes its raw counter on completion and end_loop enables cleanup', async (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const player = Object.create(SiglusPlayer.prototype);
  const make = (loop, autoFree) => ({
    movie: Object.assign(Object.create(SiglusOmvPlayback.prototype), {
      info: {duration: 3000},
      loop,
      startedAt: 0,
      connections: new Set(),
    }),
    movieMeta: {loop, autoFree, readyOnly: false},
  });
  const kept = make(false, false),
    ended = make(true, true);
  const children = new Map([
    [0, kept],
    [1, ended],
  ]);
  player.objects = [new Map([[92, {children}]]), new Map()];
  const call = (id, op) =>
    player.objectCommand({path: [38, 2, -1, 92, 93, -1, id, op], args: [], named: []});
  now = 3500;
  await call(1, 171);
  assert.equal(ended.movieMeta.loop, false);
  player.sweepEndedMovies();
  const frozen = await call(0, 138);
  assert.equal(frozen, 500, 'the final tick retains its raw overshoot');
  assert.equal(kept.movie.needsEndCheck, false);
  now = 6200;
  player.sweepEndedMovies();
  assert.equal(await call(0, 138), frozen);
  assert.equal(children.get(0), kept);
  assert.equal(children.has(1), false);
  assert.ok(player.objectsDirty);
});

test('movie cleanup visits modal, system, message and selection pages and retains live references', () => {
  const player = Object.create(SiglusPlayer.prototype);
  const closed = [];
  const create = (id, ended) => ({
    movie: {duration: 100, rawTime: ended ? 100 : 50, close: () => closed.push(id)},
    movieMeta: {loop: false, autoFree: true},
  });
  const page = (id) =>
    new Map([
      [1, create(id, true)],
      [2, create(id + 'live', false)],
    ]);
  const pages = ['modal', 'system', 'message', 'face', 'item'].map(page);
  player.objects = [new Map(), new Map()];
  player.systemFrontObjects = pages[0];
  player.systemObjects = pages[1];
  player.messageObjects = new Map([[0, pages[2]]]);
  player.messageFaces = new Map([[0, pages[3]]]);
  player.btnSelItemsByPage = new Map([[38, [{objects: pages[4]}]]]);
  player.objectMovies = new Set(pages.flatMap((p) => [...p.values()].map((o) => o.movie)));
  player.releaseUnusedObjectMovies();
  assert.deepEqual(closed, []);
  player.sweepEndedMovies();
  assert.deepEqual(closed.sort(), ['face', 'item', 'message', 'modal', 'system']);
  assert.ok(
    player.systemFrontObjectsDirty && player.systemObjectsDirty && player.messageObjectsDirty,
  );
  assert.ok(pages.every((p) => p.size === 1 && p.has(2)));
});
