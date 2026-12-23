import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {SiglusOmvPlayback} from '../dist/video/siglus-omv-playback.js';
import {
  reanchorSiglusObjectEvents,
  serializeDrawObject,
} from '../dist/engines/siglus/object-events.js';
import {siglusDeserializeDrawObject} from '../dist/engines/siglus/save-slots.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';

/**
 * Deep save/reload equivalence: captureSave() -> JSON round trip ->
 * restoreSave() must reproduce the observable state exactly at the frozen
 * capture instant, and event clocks must advance (front/anchored) or stay
 * frozen (back/staged) exactly as the pre-save live state would have.
 *
 * Native ground truth in SiglusEngine 1.1.141.3 (anemoi, sha256 pinned
 * below): the per-object save loop 0x600ca0 calls the per-object serializer
 * 0x5f67e0 at 0x600ce8 and the load loop 0x600d10 calls 0x5f8900 at
 * 0x600d58, gated by the OBJECT.nnn.USE/SAVE bytes at +0x22420/+0x22421
 * (0x600cc9/0x600cd3). The serializer copies whole event blocks verbatim
 * (e.g. the 20-byte transparency block at object +0x1bc, copied at
 * 0x5f6936), so loop flags and clocks survive a save. The shared intEvent
 * evaluator 0x5d3d40 expires only mode 0 (latching -1 at 0x5d3d70) while
 * modes 1/2 wrap via signed idiv (0x5d3d8c/0x5d3d9b) and never expire.
 * Story frame actions save through 0x5d0130 (called at 0x665967: end_time
 * +0x128, scene +0x12c, command +0x144, args +0x15c, 20-byte clock block
 * +0x2b4..+0x2c8) and load through 0x5d0250 (called at 0x666e9f, block
 * restored verbatim, indices re-resolved by 0x5d0410); EXCALL/modal frame
 * actions live outside the saved story slot and are not captured.
 */

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exePath = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const peOptional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exePath);

const T0 = 10000;

function freezeNow(t, start = T0) {
  let now = start;
  t.mock.method(performance, 'now', () => now);
  return {
    set: (v) => {
      now = v;
    },
    now: () => now,
  };
}

function stubMovies(t) {
  const calls = [];
  t.mock.method(SiglusOmvPlayback, 'open', async () => ({
    rawTime: 0,
    playing: false,
    async restoreFrame(time) {
      await Promise.resolve();
      this.rawTime = time;
      calls.push(['restoreFrame', time]);
    },
    play() {
      this.playing = true;
      calls.push(['play']);
    },
    pause() {
      this.playing = false;
    },
    close() {},
  }));
  return calls;
}

function makeStubState(extra = {}) {
  return {
    game: {
      config: new Map(),
      files: new Map([
        ['mov/clip.omv', {}],
        ['mov/wind.omv', {}],
      ]),
    },
    display: {
      rectangle: (width, height, r, g, b, alpha, x, y) => ({
        width,
        height,
        r,
        g,
        b,
        alpha,
        x,
        y,
      }),
      numberGraphic: async (name, spec) => ({name, spec}),
      objectGraphic: async (name, pattern) => ({name, pattern}),
      capturedGraphic: async (bytes, bmp) => ({bytes, bmp}),
    },
    controller: new AbortController(),
    objectMovies: new Set(),
    ...extra,
  };
}

const baseObj = (overrides = {}) => ({
  type: 1,
  name: 'bg.bmp',
  frames: [],
  x: 1,
  y: 2,
  visible: true,
  layer: 0,
  order: 0,
  pattern: 0,
  transparency: 255,
  ...overrides,
});

/** One object with every clocked channel live at mid-animation. */
function liveObject() {
  return baseObj({
    name: 'hero',
    positionEvents: {
      x: {from: 10, started: T0 - 30, time: {duration: 100, delay: 0, iterations: Infinity}},
      y: {from: 5, started: T0 - 40, time: {duration: 1000, delay: 0}},
    },
    scaleEvents: {
      x: {from: 100, started: T0 - 25, time: {duration: 80, delay: 0, iterations: Infinity}},
    },
    offsetEvents: {
      x: new Map([
        [1, {from: 0, to: 50, started: T0 - 20, time: {duration: 100, delay: 0}}],
        [
          2,
          {
            from: 0,
            to: 9,
            started: T0 - 15,
            time: {duration: 60, delay: 0, iterations: Infinity, direction: 'alternate'},
          },
        ],
      ]),
      y: new Map([[3, {from: 1, started: T0 - 10, time: {duration: 500, delay: 0}}]]),
    },
    intEvents: new Map([
      [
        'x',
        {
          mode: 0,
          from: 0,
          target: 10,
          duration: 100,
          delay: 5,
          easing: 0,
          started: T0 - 20,
          endAt: T0 + 85,
        },
      ],
      [
        'y',
        {
          mode: 1,
          from: 0,
          target: 10,
          duration: 100,
          delay: 0,
          easing: 1,
          started: T0 - 70,
          endAt: Infinity,
        },
      ],
      [
        'z',
        {
          mode: 2,
          from: 3,
          target: 9,
          duration: 100,
          delay: 0,
          easing: 2,
          started: T0 - 130,
          endAt: Infinity,
        },
      ],
    ]),
    opacity: [100, 200, 10, 0, 0],
    opacityStarted: T0 - 50,
    movement: [500, 300, 0, 0, 0],
    movementStarted: T0 - 60,
    horizontalMotion: {from: 2, duration: 200, delay: 0, easing: 0, started: T0 - 45},
    patternCycle: {count: 4, duration: 100, started: T0 - 35},
    gan: {file: 'a.gan', sequence: 2, loop: true, elapsed: 40, started: T0 - 15},
    children: new Map([
      [
        0,
        baseObj({
          name: 'clip',
          movieMeta: {loop: false, autoFree: false, readyOnly: false},
          movie: {rawTime: 820, playing: true},
          positionEvents: {
            x: {from: 1, started: T0 - 12, time: {duration: 90, delay: 0, iterations: Infinity}},
          },
        }),
      ],
    ]),
  });
}

function diffPaths(a, b, path = '$', out = []) {
  if (out.length > 20) return out;
  if (Object.is(a, b)) return out;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') {
    out.push(`${path}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
    return out;
  }
  if (Array.isArray(a) !== Array.isArray(b)) {
    out.push(`${path}: array mismatch`);
    return out;
  }
  if (Array.isArray(a)) {
    if (a.length !== b.length) {
      out.push(`${path}: length ${a.length} !== ${b.length}`);
      return out;
    }
    a.forEach((v, i) => diffPaths(v, b[i], `${path}[${i}]`, out));
    return out;
  }
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!(k in a))
      out.push(`${path}.${k}: only in restored (${JSON.stringify(b[k])?.slice(0, 160)})`);
    else if (!(k in b))
      out.push(`${path}.${k}: lost after restore (${JSON.stringify(a[k])?.slice(0, 160)})`);
    else diffPaths(a[k], b[k], `${path}.${k}`, out);
  }
  return out;
}

const json = (v) => JSON.parse(JSON.stringify(v));

test(
  'save-equivalence: native save/load leaves and persisted gate match the PE (0x5d0130/0x5d0250/0x600ca0/0x600d10)',
  {skip: peOptional},
  () => {
    const bytes = fs.readFileSync(exePath);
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
    const callTarget = (va) => {
      const at = offset(va, 5);
      assert.equal(bytes[at], 0xe8, 'E8 call at 0x' + va.toString(16));
      return va + 5 + bytes.readInt32LE(at + 1);
    };
    // Per-action frame-action serializer (0x5d0130) and loader (0x5d0250).
    assert.equal(
      bodyHash(0x5d0130, 0x119),
      '4a6e1f5b245c1d1ce890d149b225dcf5aabd1d00828e9e03cebe0a1d1eb7f901',
    );
    assert.equal(
      bodyHash(0x5d0250, 0x110),
      '7cb24979f9064201ba64e3d023b3faf758ad8c26e86518fc26c5391f6920bd0e',
    );
    // Object save/load loops over the 0x160c-stride object array.
    assert.equal(
      bodyHash(0x600ca0, 0x67),
      '1e50207058872d166980b3aa06852d533ab4163feaa47b52068e4456f8ada5f2',
    );
    assert.equal(
      bodyHash(0x600d10, 0x67),
      'eeec94f2c0ded0bb4681268b2e58b72adcfce0f6a511fa7b0aca8a8253cdf13d',
    );
    // Save loop -> per-object serializer 0x5f67e0; load loop -> 0x5f8900.
    assert.equal(callTarget(0x600ce8), 0x5f67e0);
    assert.equal(callTarget(0x600d58), 0x5f8900);
    // Save orchestrator -> frame-action serializer; load orchestrator -> loader.
    assert.equal(callTarget(0x665967), 0x5d0130);
    assert.equal(callTarget(0x666e9f), 0x5d0250);
    // Persisted gate displacements: OBJECT.nnn.USE +0x22420, SAVE +0x22421.
    assert.equal(bytes.readUInt32LE(offset(0x600cc9 + 3, 4)), 0x22420);
    assert.equal(bytes.readUInt32LE(offset(0x600cd3 + 3, 4)), 0x22421);
  },
);

test('save-equivalence: anchored object clocks advance identically to the live object after JSON restore', async (t) => {
  const clock = freezeNow(t);
  stubMovies(t);
  for (const advance of [0, 30, 200, 5000]) {
    const state = makeStubState();
    const original = liveObject();
    const saved = json(serializeDrawObject(original, T0));
    const restored = await siglusDeserializeDrawObject(state, saved, true);
    clock.set(T0 + advance);
    const expected = json(serializeDrawObject(original, T0 + advance));
    const actual = json(serializeDrawObject(restored, T0 + advance));
    assert.deepEqual(diffPaths(expected, actual), [], `advance ${advance}ms`);
    clock.set(T0);
  }
});

test('save-equivalence: staged (back) object clocks stay frozen after JSON restore', async (t) => {
  const clock = freezeNow(t);
  stubMovies(t);
  const state = makeStubState();
  const original = liveObject();
  const saved = json(serializeDrawObject(original, T0));
  const restored = await siglusDeserializeDrawObject(state, saved, false);
  clock.set(T0 + 5000);
  const actual = json(serializeDrawObject(restored, T0 + 5000));
  // offsetEvents are the one channel whose staged restore advances by wall
  // clock (pinned by siglus-audit-invariants 'restores indexed object
  // events'); every other staged clock stays frozen at the saved elapsed.
  assert.equal(actual.offsetEvents.x.length, 1, 'finite staged offset event expired by wall clock');
  assert.equal(actual.offsetEvents.x[0][0], 2);
  assert.equal(actual.offsetEvents.x[0][1].elapsed, 5015, 'infinite staged offset event advanced');
  delete saved.offsetEvents;
  delete actual.offsetEvents;
  assert.deepEqual(diffPaths(saved, actual), [], 'staged clocks must not advance or expire');
  // Staged events restart at the next wipe (reanchor), like the axis events
  // pinned by siglus-save-slots: opacity and offsetEvents included.
  const anchors = {};
  reanchorSiglusObjectEvents(anchors, restored, T0 + 5000);
  assert.equal(restored.opacityStarted, T0 + 5000);
  assert.equal(restored.opacityElapsed, undefined);
  const offsetEv = restored.offsetEvents.x.get(1);
  assert.equal(offsetEv.started, T0 + 5000);
  const afterWipe = json(serializeDrawObject(restored, T0 + 5010));
  assert.equal(afterWipe.opacity.elapsed, 10, 'staged opacity restarted at wipe');
  assert.equal(afterWipe.offsetEvents.x[0][1].elapsed, 10, 'staged offset restarted at wipe');
});

test('save-equivalence: infinite axis iterations survive JSON losslessly (loop flag, legacy null)', async (t) => {
  freezeNow(t);
  stubMovies(t);
  const state = makeStubState();
  const saved = json(serializeDrawObject(liveObject(), T0));
  assert.equal(saved.positionEvents.x.loop, true);
  assert.equal(saved.positionEvents.x.time.iterations, undefined, 'Infinity never enters JSON');
  assert.equal(saved.scaleEvents.x.loop, true);
  const restored = await siglusDeserializeDrawObject(state, saved, true);
  assert.equal(restored.positionEvents.x.time.iterations, Infinity);
  assert.equal(restored.scaleEvents.x.time.iterations, Infinity);
  const later = json(serializeDrawObject(restored, T0 + 100000));
  assert.ok(later.positionEvents.x, 'infinite position event survives past one duration');
  assert.equal(later.positionEvents.x.elapsed, 100030);
  assert.equal(later.scaleEvents.x.elapsed, 100025);
  // Legacy slots stored JSON null for Infinity without a loop flag.
  const legacy = json(saved);
  delete legacy.positionEvents.x.loop;
  legacy.positionEvents.x.time.iterations = null;
  const legacyRestored = await siglusDeserializeDrawObject(makeStubState(), legacy, true);
  assert.equal(
    legacyRestored.positionEvents.x.time.iterations,
    Infinity,
    'legacy null decodes to Infinity',
  );
});

test('save-equivalence: anchored opacity and gan clocks are restored as running clocks', async (t) => {
  freezeNow(t);
  stubMovies(t);
  const state = makeStubState();
  const saved = json(serializeDrawObject(liveObject(), T0));
  const anchored = await siglusDeserializeDrawObject(state, saved, true);
  assert.equal(anchored.opacityStarted, T0 - 50);
  assert.equal(anchored.opacityElapsed, undefined);
  assert.equal(anchored.gan.started, T0, 'gan elapsed base resumes at restore time');
  assert.equal(json(serializeDrawObject(anchored, T0 + 30)).opacity.elapsed, 80);
  assert.equal(json(serializeDrawObject(anchored, T0 + 30)).gan.elapsed, 85);
  const staged = await siglusDeserializeDrawObject(makeStubState(), saved, false);
  assert.equal(staged.opacityStarted, undefined);
  assert.equal(staged.opacityElapsed, 50);
  assert.equal(staged.gan.started, undefined, 'staged gan clock stays frozen');
  assert.equal(json(serializeDrawObject(staged, T0 + 30)).opacity.elapsed, 50);
  assert.equal(json(serializeDrawObject(staged, T0 + 30)).gan.elapsed, 55);
});

test('save-equivalence: child and top-level movies restore frame and playback state', async (t) => {
  freezeNow(t);
  const calls = stubMovies(t);
  const state = makeStubState();
  const playing = baseObj({
    name: 'clip',
    movieMeta: {loop: false, autoFree: false, readyOnly: false},
    movie: {rawTime: 820, playing: true},
  });
  const finished = baseObj({
    name: 'wind',
    movieMeta: {loop: true, autoFree: true, readyOnly: true},
    movie: {rawTime: 3013, playing: false},
  });
  const legacyReady = baseObj({
    name: 'clip',
    movieMeta: {loop: false, autoFree: false, readyOnly: true},
  });
  const legacyPrepared = baseObj({
    name: 'clip',
    movieMeta: {loop: false, autoFree: false, readyOnly: false},
  });
  const parent = baseObj({
    children: new Map([
      [0, playing],
      [1, finished],
      [2, legacyReady],
      [3, legacyPrepared],
    ]),
  });
  const saved = json(serializeDrawObject(parent, T0));
  const restored = await siglusDeserializeDrawObject(state, saved);
  assert.deepEqual(calls, [['restoreFrame', 820], ['play'], ['restoreFrame', 3013], ['play']]);
  assert.equal(restored.children.get(0).movie.rawTime, 820);
  assert.equal(restored.children.get(0).movie.playing, true);
  assert.equal(
    restored.children.get(1).movie.rawTime,
    3013,
    'finished clip keeps clamped final frame time',
  );
  assert.equal(restored.children.get(1).movie.playing, false);
  assert.equal(restored.children.get(2).movie.playing, false, 'legacy readyOnly stays prepared');
  assert.equal(restored.children.get(3).movie.playing, true, 'legacy prepared movie plays');
  assert.equal(state.objectMovies.size, 4);
  const resaved = json(serializeDrawObject(restored, T0));
  // Legacy children gain a materialized decoder (rawTime 0) on first
  // restore; their recorded playback state matches the legacy flags.
  assert.deepEqual(resaved.children[2][1].moviePlayback, {rawTime: 0, playing: false});
  assert.deepEqual(resaved.children[3][1].moviePlayback, {rawTime: 0, playing: true});
  delete resaved.children[2][1].moviePlayback;
  delete resaved.children[3][1].moviePlayback;
  assert.deepEqual(diffPaths(saved, resaved), [], 'movie playback state round-trips');
});

/** Minimal but complete SiglusPlayer double for captureSave/restoreSave. */
function makeSavePlayer() {
  const config = new Map([
    ['MESSAGE_BACK_SAVE.CNT', '3'],
    ['MSGBK.HISTORY_CNT', '4'],
    ['SAVE.CNT', '10'],
    ['QUICK_SAVE.CNT', '3'],
    ['END_SAVE.CNT', '1'],
  ]);
  const calls = {
    loadStageEffects: undefined,
    setBackground: [],
    loadMessage: [],
    closeMessage: 0,
    restoreMessageTextColors: [],
    repPosition: [],
    setMessageSlide: [],
    pcmSeq: [],
    pcmRand: [],
    pcmCancelled: false,
    cast: [],
    maskEvents: [],
    filter: [],
    frame: [],
    levels: [],
    finishWipe: false,
  };
  const player = Object.create(SiglusPlayer.prototype);
  Object.assign(player, {
    game: {
      config,
      files: new Map([['mov/clip.omv', {}]]),
      appendDir: 'appd',
      appendName: 'appn',
      pack: {propertyNames: [], commandNames: [], commandScenes: [], sceneNames: ['main']},
      saveKey: 'test',
    },
    root: {dataset: {background: 'bg006_09'}},
    controller: new AbortController(),
    objectMovies: new Set(),
    audio: {
      bgmCheckpoint: () => ({name: 'bgm1', loop: true, position: 123}),
      pcmCheckpoint: () => [{file: 'se1', position: 10}],
      channelLevel: (c) => ({bgm: 200, voice: 210, se: 220})[c],
      resetPlayback() {},
      restoreBgm: async (music, level) => {
        calls.restoreBgm = [music, level];
      },
      setChannelLevel: (c, v) => {
        calls.levels.push([c, v]);
      },
      restorePcm: async (pcm) => {
        calls.restorePcm = pcm;
      },
      setScriptBgmFade() {},
    },
    vm: {
      checkpoint: () => ({
        frames: [{scene: 'main', line: 3, pc: 0}],
        globals: [],
        ints: [],
        system: [],
      }),
      frames: [{scene: 'main', line: 3, pc: 0}],
    },
    display: {
      stage: {style: {}},
      sceneCovered: true,
      saveMessage: () => ({
        index: 0,
        name: 'A',
        text: [{text: 'hello'}],
        face: undefined,
        position: [0, 0],
        slideTime: 0,
        textColors: [],
      }),
      saveGans: () => [{slot: 200, name: 'g1', sequence: 1, loop: true, x: 5, y: 6, elapsed: 77}],
      saveMovieEffects: () => [
        {slot: 201, name: 'mv1', layer: 3, scale: [500, 500], loop: true, elapsed: 321},
      ],
      saveRectangleEffects: () => [
        {slot: 202, layer: 1, rectangles: [[0, 0, 10, 10]], rgba: [1, 2, 3, 4]},
      ],
      saveObjectMasks: () => [[1, {name: 'mask1', x: 3, y: 4}]],
      rectangle: (width, height, r, g, b, alpha, x, y) => ({
        width,
        height,
        r,
        g,
        b,
        alpha,
        x,
        y,
      }),
      numberGraphic: async (name, spec) => ({name, spec}),
      objectGraphic: async (name, pattern) => ({name, pattern}),
      capturedGraphic: async (bytes, bmp) => ({bytes, bmp}),
      setBackground: async (name) => {
        calls.setBackground.push(name);
        player.root.dataset.background = name;
      },
      loadMessage: async (message) => {
        calls.loadMessage.push(message);
      },
      closeMessage() {
        calls.closeMessage++;
      },
      showMessageFaces: async () => {},
      restoreMessageTextColors: (colors) => {
        calls.restoreMessageTextColors.push(colors);
      },
      repPosition: (...args) => {
        calls.repPosition.push(args);
      },
      setMessageSlide: (v) => {
        calls.setMessageSlide.push(v);
      },
      offsetMessageButton() {},
      setMessageFilterFile: async (i, f) => {
        calls.filter.push([i, f]);
      },
      setMessageFrameFile: async (i, f) => {
        calls.frame.push([i, f]);
      },
      clearMessageFilterFiles() {},
      clearMessageFrameFiles() {},
      setObjectMaskEvent: (slot, axis, ev) => {
        calls.maskEvents.push([slot, axis, ev?.mode]);
      },
      restoreObjectMasks: async (masks) => {
        calls.restoreMasks = masks;
      },
      finishWipe() {
        calls.finishWipe = true;
      },
      endEffect() {},
      loadStageEffects: async (gans, movies, rectangles) => {
        calls.loadStageEffects = [gans, movies, rectangles];
      },
      setScenePaused() {},
      setMessageDisplayed() {},
      syncObjectButtonGroups() {},
      clearPreloadedMovie() {},
      clearEdits() {},
      show: async () => {},
    },
    stageProperties: new Map([
      ['$bg_name.-1.0', 'bg006_09'],
      ['$cha_dress.1', 2],
    ]),
    objects: [
      new Map([
        [1, liveObject()],
        [99, baseObj({name: 'nosave'})],
      ]),
      new Map([
        [
          2,
          baseObj({
            name: 'back1',
            positionEvents: {
              x: {from: 7, started: T0 - 9999, savedElapsed: 20, time: {duration: 100, delay: 0}},
            },
            offsetEvents: {
              y: new Map([[2, {from: 3, started: T0 - 15, time: {duration: 500, delay: 0}}]]),
            },
            opacity: [200, 200, 0, 0, 0],
            opacityElapsed: 30,
            patternCycle: {count: 2, duration: 100, started: T0 - 7777, savedElapsed: 25},
          }),
        ],
      ]),
    ],
    noSaveObjectIds: new Set([99]),
    worldsByPage: new Map([
      [
        5,
        [
          {
            values: [1, 2, 3],
            extra234: 10,
            extra238: 11,
            flags: [true, false, false, false],
            view240: 1,
            view244: 2,
            view24c: 3,
            extraBc: 4,
            extraC4: 5,
            extra114: 6,
            extra11c: 7,
            id0: 8,
            intEvents: new Map([
              [
                'a',
                {
                  mode: 0,
                  from: 0,
                  target: 10,
                  duration: 100,
                  delay: 0,
                  easing: 0,
                  started: T0 - 40,
                  endAt: T0 + 60,
                },
              ],
              [
                'b',
                {
                  mode: 1,
                  from: 0,
                  target: 10,
                  duration: 100,
                  delay: 0,
                  easing: 0,
                  started: T0 - 250,
                  endAt: Infinity,
                },
              ],
              [
                'c',
                {
                  mode: 2,
                  from: 5,
                  target: 9,
                  duration: 100,
                  delay: 0,
                  easing: 1,
                  started: T0 - 60,
                  endAt: Infinity,
                },
              ],
              [
                'done',
                {
                  mode: 0,
                  from: 0,
                  target: 1,
                  duration: 10,
                  delay: 0,
                  easing: 0,
                  started: T0 - 500,
                  endAt: T0 - 490,
                },
              ],
            ]),
          },
        ],
      ],
    ]),
    btnSelItemsByPage: new Map([
      [
        37,
        [
          {
            name: 'back-item',
            objects: new Map([
              [
                3,
                baseObj({
                  name: 'backbtn',
                  offsetEvents: {
                    x: new Map([
                      [
                        1,
                        {
                          from: 0,
                          started: T0 - 15,
                          time: {duration: 90, delay: 0},
                        },
                      ],
                    ]),
                  },
                }),
              ],
            ]),
          },
        ],
      ],
      [
        5,
        [
          {
            name: 'front-item',
            objects: new Map([
              [
                4,
                baseObj({
                  name: 'frontbtn',
                  positionEvents: {
                    x: {
                      from: 1,
                      started: T0 - 10,
                      time: {duration: 100, delay: 0, iterations: Infinity},
                    },
                  },
                }),
              ],
            ]),
          },
        ],
      ],
    ]),
    messageFaces: new Map([[0, new Map([[1, baseObj({name: 'face1'})]])]]),
    messageObjects: new Map([[0, new Map([[2, baseObj({name: 'mobj'})]])]]),
    messageOpenAnimations: new Map([[0, {type: 1, time: 100}]]),
    messageCloseAnimations: new Map([[0, {type: 2, time: 50}]]),
    currentCast: ['rk', 'sp'],
    currentCastCostumes: ['c1', null],
    stageEffects: new Map([
      [
        '37.0',
        {
          props: new Map([
            [0, 128],
            [1, 10],
          ]),
          events: new Map([
            [
              0,
              {
                mode: 0,
                from: 0,
                target: 255,
                duration: 500,
                delay: 0,
                easing: 0,
                started: T0 - 100,
                endAt: T0 + 400,
              },
            ],
            [
              1,
              {
                mode: 1,
                from: 0,
                target: 100,
                duration: 200,
                delay: 0,
                easing: 0,
                started: T0 - 50,
                endAt: Infinity,
              },
            ],
            [
              2,
              {
                mode: 0,
                from: 0,
                target: 1,
                duration: 10,
                delay: 0,
                easing: 0,
                started: T0 - 500,
                endAt: T0 - 490,
              },
            ],
          ]),
        },
      ],
    ]),
    maskEvents: new Map([
      [
        '3.x',
        {
          mode: 0,
          from: 0,
          target: 100,
          duration: 500,
          delay: 0,
          easing: 0,
          started: T0 - 120,
          endAt: T0 + 380,
        },
      ],
      [
        '3.y',
        {
          mode: 2,
          from: 10,
          target: 90,
          duration: 300,
          delay: 0,
          easing: 1,
          started: T0 - 700,
          endAt: Infinity,
        },
      ],
    ]),
    frameActions: new Map([
      [
        '37.0.0',
        {
          path: [37, 0, 0],
          scene: 'main',
          command: 'cb',
          args: [1, 'x'],
          endTime: 1000,
          realTime: false,
          started: T0 - 200,
          modalFront: false,
        },
      ],
      [
        '37.0.1',
        {
          path: [37, 0, 1],
          scene: 'main',
          command: 'cb2',
          args: [],
          endTime: -1,
          realTime: true,
          started: T0 - 80,
          modalFront: false,
        },
      ],
      [
        '65.0',
        {
          path: [65, 0],
          scene: '__sys_menu',
          command: 'exc',
          args: [],
          endTime: 10,
          realTime: true,
          started: T0 - 10,
          modalFront: false,
        },
      ],
      [
        'modal:1',
        {
          path: [38, 0],
          scene: 'main',
          command: 'm',
          args: [],
          endTime: 5,
          realTime: false,
          started: T0 - 10,
          modalFront: true,
        },
      ],
    ]),
    frameActionCounters: new Map([
      ['37.0.0', {start: T0 - 150, from: 5, range: {to: 100, duration: 1000, loop: true}}],
      ['37.0.1', {start: T0 - 300, from: 2, pausedAt: T0 - 100}],
    ]),
    excallFlags: new Map([
      [3, 1],
      [7, 0],
    ]),
    pcmEvents: new Map([
      [
        1,
        {
          cancel() {
            calls.pcmCancelled = true;
          },
          config: {
            mode: 'loop',
            pcmchNo: 2,
            entries: [{file: 'a', minTime: 1, maxTime: 2, probability: 1}],
            options: {volumeType: 3},
          },
        },
      ],
    ]),
    namaeValues: new Map([[1, 'name1']]),
    namaeIds: new Map([['k', 7]]),
    messageFilterFiles: new Map([[0, 'f.svg']]),
    messageFrameFiles: new Map([[0, 'w.png']]),
    messageButtonOffsets: new Map([
      ['0.1.54', [5, -2]],
      ['0.2.55', [3]],
    ]),
    messagePointerAction: {mode: 1},
    mwndWindowOverrides: new Map([[1, {pos: [10, 20], layer: 3}]]),
    systemMenuEnabled: false,
    messageButtonsEnabled: true,
    disabledMessageButtons: new Set([4]),
    skipAllowed: false,
    skipUnreadOverride: true,
    scriptMessageAnimationsDisabled: true,
    localExtraSwitches: new Map([[1, 1]]),
    localExtraSwitchEnable: new Map([[1, 0]]),
    localExtraSwitchExist: new Map([[1, 1]]),
    localExtraModeValues: new Map([[2, 9]]),
    localExtraModeEnable: new Map([[2, 1]]),
    localExtraModeExist: new Map([[2, 0]]),
    scriptMsgBackDisabled: true,
    scriptHistoryRecordingDisabled: false,
    scriptAutoSavePointDisabled: true,
    shortcutDisabled: true,
    syscomMenus: {SAVE: [true, true]},
    scriptHideMwndDisabled: true,
    mwndBtnTouchEnabled: false,
    endMsgByKeyDisabled: true,
    scriptMessageNowait: true,
    joypadModeOverride: 2,
    scriptFlag96: true,
    mouseCursorNo: 5,
    scriptFont: {name: 'F', size: 20},
    scriptFlag30: true,
    backButtonGroups: new Map([[5, {cancelSe: 2}]]),
    systemSkipDisabled: true,
    quakeStopped: true,
    cgTableDisabled: true,
    scriptKoeDontStopOn: true,
    scriptKoeDontStopOff: false,
    scriptBgmFade: true,
    scriptMsgBackDispOff: true,
    scriptFlag68: true,
    scriptFlag69: false,
    scriptFlag70: true,
    scriptMouseCursorHideOnoff: 1,
    scriptMouseCursorHideTime: 2500,
    scriptMouseCursorForceHidden: true,
    lastKoeNo: 12,
    lastKoeChar: 3,
    speed: 42,
    saveTitle: 'My Title',
    backlog: [],
    historyNext: true,
    historyPoints: new WeakMap(),
    msgbackCurrentPoint: undefined,
    pageVoices: [],
    pageReadFlags: [],
    readFlags: new Map(),
    sceneCounters: new Map(),
    dayStage: false,
    activeGroups: new Set([9]),
    cancelGroups: new Set([9]),
    groupCancelSe: new Map([[9, 1]]),
    decisions: new Map([[9, 1]]),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    pendingButtonCalls: [{scene: 'main', command: 'x'}],
    pendingWipe: Promise.resolve(),
    selectionSaves: [{}],
    stagedSelectionSave: undefined,
    pages: 0,
    savePoint: undefined,
    releaseSystemObjects: async () => {},
    applyScreenEffects() {},
    invalidateMainObjects() {},
    tracePage() {},
    waitAtPage: async () => {},
    renderObjects: async () => {},
    renderMessageObjects: async () => {},
    restoreCastCostumes: async () => {},
    applyMessageFont() {},
    spriteCostume: async () => undefined,
    releaseUnusedObjectMovies() {},
    cast: async (names, fade, costumes) => {
      calls.cast.push([names, fade, costumes]);
      player.currentCast = [...names];
      player.currentCastCostumes = [...(costumes ?? [])];
    },
    startPcmEventSequence(slot, pcmchNo, entries, options, loop) {
      calls.pcmSeq.push([slot, pcmchNo, entries, options, loop]);
      player.pcmEvents.set(slot, {
        cancel() {},
        config: {
          mode: loop ? 'loop' : 'oneshot',
          pcmchNo,
          entries: entries.map((e) => ({...e})),
          options: {...options},
        },
      });
    },
    startPcmEventRandom(slot, pcmchNo, entries, options) {
      calls.pcmRand.push([slot, pcmchNo, entries, options]);
      player.pcmEvents.set(slot, {
        cancel() {},
        config: {
          mode: 'random',
          pcmchNo,
          entries: entries.map((e) => ({...e})),
          options: {...options},
        },
      });
    },
  });
  const mk = (n) => ({name: 'A', text: [{text: n}], voices: []});
  const [e1, e2, e3, e4] = [mk('e1'), mk('e2'), mk('e3'), mk('e4')];
  player.backlog = [e1, e2, e3, e4];
  const pointA = {id: 'pA'};
  const pointB = {id: 'pB'};
  player.historyPoints.set(e2, pointA);
  player.historyPoints.set(e4, pointB);
  player.msgbackCurrentPoint = pointB;
  return {player, calls};
}

test('save-equivalence: captureSave -> JSON -> restoreSave -> captureSave is exact at a frozen instant', async (t) => {
  const clock = freezeNow(t);
  stubMovies(t);
  const {player, calls} = makeSavePlayer();
  const s1 = json(player.captureSave(true, true, 0));

  // Mid-animation / mid-effect / mid-movie / mid-mask / mid-frame-action /
  // mid-EXCALL / mid-backlog state is present in the capture.
  assert.deepEqual(
    s1.stageObjects[0].map(([id]) => id),
    [1],
    'no-save object 99 excluded (OBJECT.nnn.SAVE gate 0x600cc9)',
  );
  assert.deepEqual(
    s1.frameActions.map((a) => a.path.join('.')),
    ['37.0.0', '37.0.1'],
    'EXCALL (65) and modal frame actions are outside the saved story slot (0x665967)',
  );
  assert.equal(s1.frameActions[0].elapsed, 200);
  assert.equal(s1.frameActions[0].counter.start, -150, 'counter clock stored relative to capture');
  assert.equal(
    s1.frameActions[1].counter.pausedAt,
    -100,
    'paused counter stored relative to capture',
  );
  assert.deepEqual(
    s1.worlds[0][1][0].intEvents.map(([k]) => k),
    ['a', 'b', 'c'],
    'expired one-shot world event dropped at capture',
  );
  assert.deepEqual(
    s1.history.map((e) => e.text[0].text),
    ['e2', 'e3', 'e4'],
    'backlog sliced to MESSAGE_BACK_SAVE.CNT rows (0x65a905)',
  );
  assert.deepEqual(s1.historyPoints, [
    [0, {id: 'pA'}],
    [2, {id: 'pB'}],
  ]);
  assert.equal(s1.historyCurrentIndex, 2);
  assert.deepEqual(s1.excallFlags, [
    [3, 1],
    [7, 0],
  ]);

  let s2;
  player.waitAtPage = async () => {
    s2 = json(player.captureSave(true, true, 0));
  };
  await player.restoreSave(s1);

  // Load-reset state: modal groups, pending wipe and selection saves are
  // reinitialized by a load; the saved story state above survives verbatim.
  assert.deepEqual([...player.activeGroups], [], 'mid-button-group activation cleared on load');
  assert.equal(player.decisions.size, 0);
  assert.equal(player.pendingWipe, undefined, 'mid-wipe snapshot finishes the wipe on load');
  assert.equal(calls.finishWipe, true);
  assert.deepEqual(player.selectionSaves, []);
  assert.deepEqual([...player.frameActions.keys()].sort(), ['37.0.0', '37.0.1']);
  assert.equal(player.frameActions.get('37.0.0').modalFront, false);
  assert.equal(player.frameActionCounters.get('37.0.1').pausedAt, T0 - 100);

  const worldEvents = player.worldsByPage.get(5)[0].intEvents;
  assert.equal(worldEvents.get('a').endAt, T0 + 60);
  assert.equal(
    worldEvents.get('b').endAt,
    Infinity,
    'perpetual world event has no expiry deadline (0x5d3d40)',
  );
  assert.equal(worldEvents.get('c').endAt, Infinity);
  assert.equal(player.maskEvents.get('3.x').endAt, T0 + 380);
  assert.equal(player.maskEvents.get('3.y').endAt, Infinity);
  assert.deepEqual(calls.maskEvents, [
    [3, 'x', 0],
    [3, 'y', 2],
  ]);
  const stageEffect = player.stageEffects.get('37.0');
  assert.deepEqual(
    [...stageEffect.props],
    [
      [0, 128],
      [1, 10],
    ],
  );
  assert.deepEqual([...stageEffect.events.keys()], [0, 1], 'expired stage-effect event dropped');
  assert.equal(stageEffect.events.get(0).endAt, T0 + 400);
  assert.equal(stageEffect.events.get(1).endAt, Infinity);

  assert.deepEqual(
    player.backlog.map((e) => e.text[0].text),
    ['e2', 'e3', 'e4'],
  );
  assert.deepEqual(player.msgbackCurrentPoint, {id: 'pB'});
  assert.deepEqual(calls.loadStageEffects, [s1.gans, s1.movieEffects, s1.rectangleEffects]);
  assert.deepEqual(calls.restoreBgm, [s1.bgmPlayback, s1.bgmLevel]);
  assert.equal(calls.pcmCancelled, true, 'old pcm event sequences cancelled on load');
  assert.deepEqual(calls.pcmSeq, [
    [1, 2, [{file: 'a', minTime: 1, maxTime: 2, probability: 1}], {volumeType: 3}, true],
  ]);

  // Back page-37 button items stay staged (frozen offset clock); front
  // items run anchored.
  const backItem = player.btnSelItemsByPage.get(37)[0].objects.get(3);
  assert.equal(backItem.offsetEvents.x.get(1).started, T0 - 15);
  assert.equal(backItem.offsetEvents.x.get(1).anchored, undefined);
  const frontItem = player.btnSelItemsByPage.get(5)[0].objects.get(4);
  assert.equal(frontItem.positionEvents.x.time.iterations, Infinity);
  assert.equal(frontItem.positionEvents.x.anchored, true);

  assert.ok(s1.messageFaces, 'faces captured at the page wait');
  assert.deepEqual(diffPaths(s1, s2), [], 'capture/restore/capture equivalence during the wait');
  const advanced = json(player.captureSave(true, true, 0));
  assert.equal(advanced.messageFaces, undefined, 'faces consumed by the restored wait');
  assert.equal(advanced.controls.lastKoeNo, undefined, 'voice number consumed on advance');
  assert.equal(advanced.controls.lastKoeChar, undefined, 'voice character consumed on advance');
  clock.set(T0);
});

test('save-equivalence: clocks advance after restore exactly as the live state would have', async (t) => {
  const clock = freezeNow(t);
  stubMovies(t);
  const {player} = makeSavePlayer();
  const s1 = json(player.captureSave(true, true, 0));
  clock.set(T0 + 300);
  const liveAt300 = json(player.captureSave(true, true, 0));
  clock.set(T0);
  let restoredAt300;
  player.waitAtPage = async () => {
    clock.set(T0 + 300);
    restoredAt300 = json(player.captureSave(true, true, 0));
  };
  await player.restoreSave(s1);
  assert.deepEqual(
    diffPaths(liveAt300, restoredAt300),
    [],
    'restored state at +300ms must equal live state at +300ms during the wait',
  );
  // Spot-check the frozen back page and surviving infinite loops.
  const backObj = restoredAt300.stageObjects[1][0][1];
  assert.equal(
    backObj.offsetEvents.y[0][1].elapsed,
    315,
    'back offset clock advances by wall time (pinned channel exception; wipe reanchor still restarts it)',
  );
  assert.equal(backObj.opacity.elapsed, 30, 'back opacity clock frozen');
  const frontObj = restoredAt300.stageObjects[0][0][1];
  assert.equal(
    frontObj.positionEvents.x.elapsed,
    330,
    'infinite front loop survives past duration',
  );
  assert.equal(
    frontObj.opacity,
    undefined,
    'front opacity fade expired by +300ms in both timelines',
  );
  assert.equal(frontObj.patternCycle.elapsed, 335);
  assert.deepEqual(
    frontObj.intEvents.map(([k]) => k),
    ['y', 'z'],
    'one-shot intEvent expired by +300ms in both timelines; perpetual modes survive',
  );
  assert.equal(frontObj.intEvents[0][1].elapsed, 370);
  clock.set(T0);
});

test('save-equivalence: continuation snapshot (messagePause) preserves faces and page voices', async (t) => {
  freezeNow(t);
  stubMovies(t);
  const {player} = makeSavePlayer();
  player.pageVoices = [{id: 1}];
  player.pageReadFlags = [{scene: 'main', flag: 1}];
  // The shape pageInput stores for mid-box continuation pauses (player.ts
  // captureSave + messagePause attachment).
  const s1 = json({
    ...player.captureSave(true, true, 0),
    messagePause: {readFlags: [{scene: 'main', flag: 1}], voices: [{id: 1}]},
  });
  await player.restoreSave(s1);
  assert.deepEqual(player.pageVoices, [{id: 1}]);
  assert.deepEqual(player.pageReadFlags, [{scene: 'main', flag: 1}]);
  const s2 = json(player.captureSave(true, true, 0));
  assert.deepEqual(s2.messageFaces, s1.messageFaces, 'faces survive a continuation restore');
  delete s1.messagePause; // captureSave never emits it; pageInput attaches it
  assert.deepEqual(diffPaths(s1, s2), [], 'continuation restore is fully idempotent');
});

test('save-equivalence: restore clears leaked wipe/system/tick nesting from the pre-load instant', async (t) => {
  freezeNow(t);
  stubMovies(t);
  const {player} = makeSavePlayer();
  const s1 = json(player.captureSave(false, true, 0));
  // Mid-wipe (key-wait mode 1, native wait_wipe 0x6b3800), mid-EXCALL
  // (system-call depth 2) and mid-frame-action-tick state at capture time:
  // a load replaces the running frames (native reinit 0x6321f0 ->
  // 0x5bb740), and the orphaned background wipe run can no longer reset
  // wipeKeyWaitMode itself because restore cleared pendingWipe.
  player.wipeKeyWaitMode = 1;
  player.systemCallDepth = 2;
  player.tickingFrameActions = true;
  player.pendingWipe = Promise.resolve();
  player.options = new Map();
  player.pendingLoadWipe = true;
  await player.restoreSave(s1);
  assert.equal(player.wipeKeyWaitMode, -1, 'wipe key-wait mode falls back to the config byte');
  assert.equal(player.systemCallDepth, 0, 'system-call nesting cleared on load');
  assert.equal(player.tickingFrameActions, false, 'frame-action tick guard cleared on load');
  assert.equal(player.pendingWipe, undefined, 'mid-wipe pending run finished on load');
  assert.equal(player.pendingLoadWipe, false, 'load wipe consumed by the restore');
});

test('save-equivalence: waitsForInput=false restore closes the message and keeps faces', async (t) => {
  freezeNow(t);
  stubMovies(t);
  const {player, calls} = makeSavePlayer();
  const s1 = json(player.captureSave(false, true, 0));
  await player.restoreSave(s1);
  assert.ok(calls.closeMessage >= 1, 'non-waiting restore closes the message window');
  assert.deepEqual(calls.restoreMessageTextColors, [[]]);
  assert.deepEqual(calls.repPosition, [[0, 0]]);
  assert.ok(player.messageFaces.get(0)?.size, 'faces kept without a page wait');
  const s2 = json(player.captureSave(false, true, 0));
  assert.deepEqual(diffPaths(s1, s2), [], 'non-waiting capture/restore/capture equivalence');
});
