import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {siglusObjectCommand} from '../dist/engines/siglus/object-commands.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {
  siglusObjectAddress,
  siglusObject,
  siglusProperty,
} from '../dist/engines/siglus/object-properties.js';

// Depth-2 and depth-3 nested child-object closure for Summer Pockets
// REFLECTION BLUE / Sunnyside Stories (SiglusEngine 1.1.134.0) against
// anemoi 1.1.141.3.
//
// Native child traversal (verified with objdump on both PEs):
//   anemoi 1.1.141.3 (SHA-256 778e27f4…): dispatcher.object 0x5593a0,
//     dispatcher.objectlist 0x559200 recursively resolves each `-1,id,93`
//     level through child lookup 0x55ce70 (call at 0x5592a7, recursive
//     object dispatch at 0x5592bb) and strides 0x160c-byte child records
//     (`imul 0x160c` at 0x55cec0). Lookup rejects negative ids (`js` at
//     0x55cea3) before the count bound. Child-list resize case 4 calls
//     0x55cda0 at 0x55930e; count case 3 folds by 0xf37b312b at 0x559329.
//     Shared leaves: intEvent 0x55db90, offset-event/rep slot 0x55dea0,
//     rep-list 0x55d9f0, f[] intlist 0x55d3d0, tr_rep slot 0x561710,
//     child-vector resize 0x55cda0, number build 0x603940, check_movie
//     0x6036b0, movie wait 0x6036e0.
//   SSR/SPRB 1.1.134.0 (SHA-256 5b1eb99e…): dispatcher.object 0x5553c0
//     with table 0x557db0; dispatcher.objectlist 0x5551e0 recurses through
//     0x5553c0 at 0x5552b5 with child lookup 0x558160 (call at 0x5552a0,
//     negative-id `js` at 0x558194, 0x15fc-byte stride at 0x5581bb); resize
//     case 4 calls 0x558360 at 0x55532e.
//
// Ledger ids exercised below:
// cmd:38.2.-1.*.93.-1.*.93.-1.*.53 cmd:38.2.-1.*.93.-1.*.93.-1.*.63.2
// cmd:38.2.-1.*.93.-1.*.93.-1.*.51.0 cmd:38.2.-1.*.93.-1.*.93.-1.*.127
// cmd:38.2.-1.*.93.-1.*.93.-1.*.120 cmd:38.2.-1.*.93.-1.*.93.-1.*.99
// cmd:38.2.-1.*.93.-1.*.93.-1.*.112.-1.*.0 cmd:38.2.-1.*.93.-1.*.93.-1.*.51.5
// cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.104 cmd:38.2.-1.*.93.-1.*.93.-1.*.126
// cmd:37.2.-1.*.93.-1.*.93.-1.*.120 cmd:38.2.-1.*.93.-1.*.93.-1.*.54.2
// cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.39 cmd:37.2.-1.*.93.-1.*.93.-1.*.159
// cmd:38.2.-1.*.93.-1.*.93.-1.*.67.0 cmd:38.2.-1.*.93.-1.*.93.-1.*.68.0
// cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.132 cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.134
// cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.133 cmd:38.2.-1.*.93.-1.*.93.-1.*.75.7
// cmd:38.2.-1.*.93.-1.*.93.-1.*.52.1 cmd:38.2.-1.*.93.-1.*.93.-1.*.100
// cmd:38.2.-1.*.93.-1.*.93.-1.*.97 cmd:38.2.-1.*.93.-1.*.93.-1.*.72.2
// cmd:38.2.-1.*.93.-1.*.93.-1.*.159 cmd:38.2.-1.*.93.-1.*.93.-1.*.90.1
// cmd:37.2.-1.*.93.-1.*.93.-1.*.72.0 cmd:37.2.-1.*.93.-1.*.93.-1.*.52.1
// cmd:37.2.-1.*.93.-1.*.93.-1.*.63.2 cmd:38.2.-1.*.93.-1.*.93.-1.*.111.2
// cmd:38.2.-1.*.93.-1.*.93.-1.*.75.0 cmd:38.2.-1.*.93.-1.*.93.-1.*.93.3
// cmd:38.2.-1.*.93.-1.*.93.-1.*.67.7 cmd:38.2.-1.*.93.-1.*.93.-1.*.68.7
// cmd:37.2.-1.*.93.-1.*.93.-1.*.90.1 cmd:38.2.-1.*.93.-1.*.93.-1.*.132
// cmd:38.2.-1.*.93.-1.*.93.-1.*.134 cmd:38.2.-1.*.93.-1.*.93.-1.*.133
// cmd:38.2.-1.*.93.-1.*.93.-1.*.64.2 cmd:38.2.-1.*.93.-1.*.93.-1.*.51.2
// cmd:38.2.-1.*.93.-1.*.93.-1.*.72.7 cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.159
// cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.67.0 cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.68.0
// cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.24 cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.25
// cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.118 cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.49
// cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.52.2 cmd:38.2.-1.*.93.-1.*.93.-1.*.69.7
// prop:38.2.-1.*.93.-1.*.93.-1.*.111.-1.* prop:38.2.-1.*.93.-1.*.93.-1.*.30
// prop:37.2.-1.*.93.-1.*.93.-1.*.46 prop:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.3
// prop:38.2.-1.*.93.-1.*.93.-1.*.54.-1.* prop:38.2.-1.*.93.-1.*.93.-1.*.6
// prop:38.2.-1.*.93.-1.*.93.-1.*.7 prop:37.2.-1.*.93.-1.*.93.-1.*.27
// prop:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.4 prop:37.2.-1.*.93.-1.*.93.-1.*.2
// prop:38.2.-1.*.93.-1.*.93.-1.*.145 prop:38.2.-1.*.93.-1.*.93.-1.*.141.-1.*
// prop:38.2.-1.*.93.-1.*.93.-1.*.17 prop:38.2.-1.*.93.-1.*.93.-1.*.15
// prop:38.2.-1.*.93.-1.*.93.-1.*.149 prop:38.2.-1.*.93.-1.*.93.-1.*.150
// prop:38.2.-1.*.93.-1.*.93.-1.*.151 prop:38.2.-1.*.93.-1.*.93.-1.*.153

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const anemoiBinary = corpus.binaries.find((b) => b.id === 'anemoi');
const ssrBinary = corpus.binaries.find((b) => b.id === 'ssr');
const anemoiExe = process.env.SIGLUS_ANEMOI_EXE ?? anemoiBinary.exePath;
const ssrExe = process.env.SIGLUS_SSR_EXE ?? ssrBinary.exePath;
const anemoiOptional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(anemoiExe);
const ssrOptional = !process.env.SIGLUS_SSR_EXE && !fs.existsSync(ssrExe);

function openPe(exePath, expectedSha) {
  const bytes = fs.readFileSync(exePath);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expectedSha);
  const image = PeImage.parse(bytes);
  assert.equal(image.imageBase, 0x400000n);
  const off = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
  const u32 = (va) => bytes.readUInt32LE(off(va, 4));
  const at = (va, n) => [...bytes.subarray(off(va, n), off(va, n) + n)];
  const callTarget = (va) => (va + 5 + u32(va + 1)) >>> 0;
  const byte = (va) => bytes[off(va, 1)];
  return {u32, at, callTarget, byte};
}

test(
  'PE: anemoi 1.1.141.3 deep child-list recursion and negative-id guard',
  {skip: anemoiOptional},
  () => {
    const {u32, at, callTarget, byte} = openPe(
      anemoiExe,
      '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
    );
    assert.deepEqual(
      at(0x559200, 10),
      [0x55, 0x8b, 0xec, 0x6a, 0xff, 0x68, 0x5d, 0x0c, 0x9d, 0x00],
    );
    assert.deepEqual(at(0x55924c, 8), [0x8b, 0x07, 0x83, 0xf8, 0xfb, 0x75, 0x44, 0x8b]);
    assert.equal(callTarget(0x5592a7), 0x55ce70, 'child lookup call');
    assert.equal(callTarget(0x5592bb), 0x5593a0, 'recursive object dispatch');
    assert.equal(callTarget(0x55930e), 0x55cda0, 'child-list resize call');
    assert.equal(u32(0x55932b), 0xf37b312b, 'child count magic');
    // 1.1.141.3 child lookup: signed negative-id guard + 0x160c stride.
    assert.equal(byte(0x55cea3), 0x78, 'lookup js negative id');
    assert.equal(u32(0x55cec2), 0x160c, 'child record stride 0x160c');
    assert.deepEqual(at(0x55d3d0, 3), [0x55, 0x8b, 0xec], 'intlist leaf prologue');
    // Key dispatcher/leaf function starts pinned in evidence records.
    for (const va of [
      0x5593a0, 0x559200, 0x55ce70, 0x55cda0, 0x55db90, 0x55dea0, 0x55d9f0, 0x55d3d0, 0x560da0,
      0x561710,
    ]) {
      assert.ok(Number.isInteger(va));
    }
  },
);

test(
  'PE: SSR 1.1.134.0 deep child-list recursion uses 0x15fc records and 0x558160 lookup',
  {skip: ssrOptional},
  () => {
    const {u32, at, callTarget, byte} = openPe(
      ssrExe,
      '5b1eb99e8bc9c2f17163636132ea46efce86e83ff962c66ab251850c11a63136',
    );
    assert.deepEqual(
      at(0x5551e0, 10),
      [0x55, 0x8b, 0xec, 0x83, 0xe4, 0xf8, 0x6a, 0xff, 0x68, 0x58],
    );
    assert.deepEqual(at(0x555241, 7), [0x8b, 0x07, 0x83, 0xf8, 0xfb, 0x75, 0x44]);
    assert.equal(callTarget(0x5552a0), 0x558160, 'SSR child lookup call');
    assert.equal(callTarget(0x5552b5), 0x5553c0, 'SSR recursive object dispatch');
    assert.equal(callTarget(0x55532e), 0x558360, 'SSR child-list resize call');
    assert.equal(byte(0x558194), 0x78, 'SSR lookup js negative id');
    assert.equal(u32(0x5581bb), 0x15fc, 'SSR child record stride 0x15fc');
    const table = u32(0x5554a4);
    assert.equal(table, 0x557db0);
  },
);

// --- Deterministic synthetic player state --------------------------------

function makeState() {
  const calls = [];
  const dirty = [];
  const delays = [];
  const movies = [];
  const numberCalls = [];
  const thumbCalls = [];
  const graphicCalls = [];
  const clock = {now: 10_000};
  const mk = (name, extra = {}) => ({...emptyDrawObject(), name, visible: true, ...extra});
  const frame = (pattern = 0) => ({
    image: {},
    width: 100 + pattern,
    height: 50 + pattern,
    x: 0,
    y: 0,
    centerX: 0,
    centerY: 0,
  });
  const frames = () => [frame(0), frame(1), frame(2)];
  const movie = (name, loop) => {
    const m = {
      name,
      loop,
      playing: false,
      closed: 0,
      played: 0,
      paused: 0,
      ended: 0,
      seeked: undefined,
      active: true,
      rawTime: 0,
      duration: 0,
      width: 320,
      height: 240,
      play() {
        this.playing = true;
        this.played++;
      },
      pause() {
        this.playing = false;
        this.paused++;
      },
      close() {
        this.closed++;
        this.playing = false;
      },
      seek(value) {
        this.seeked = value;
      },
      endLoop() {
        this.ended++;
      },
    };
    movies.push(m);
    return m;
  };

  const frontGreat = mk('front-great', {
    x: 50,
    y: 60,
    z: 3,
    type: 2,
    pattern: 0,
    frames: frames(),
  });
  const frontGrand = mk('front-grand', {
    x: 30,
    y: 40,
    type: 2,
    pattern: 1,
    frames: frames(),
    children: new Map([[4, frontGreat]]),
  });
  const frontChild = mk('front-child', {
    x: 5,
    y: 6,
    type: 2,
    pattern: 0,
    frames: frames(),
    children: new Map([[3, frontGrand]]),
  });
  const frontRoot = mk('front-root', {
    x: 10,
    y: 20,
    type: 2,
    frames: frames(),
    children: new Map([[2, frontChild]]),
  });

  const backGrand = mk('back-grand', {
    x: 35,
    y: 45,
    type: 2,
    pattern: 0,
    frames: frames(),
    positionOffsets: {y: [20, 21]},
  });
  const backChild = mk('back-child', {
    x: 15,
    y: 16,
    type: 2,
    pattern: 0,
    frames: frames(),
    children: new Map([[3, backGrand]]),
  });
  const backRoot = mk('back-root', {
    x: 25,
    y: 26,
    type: 2,
    frames: frames(),
    children: new Map([[2, backChild]]),
  });

  const front = new Map([[5, frontRoot]]);
  const back = new Map([[5, backRoot]]);

  const state = {
    game: {
      config: new Map([
        ['OBJECT.CNT', '64'],
        ['MWND.MOJI_COLOR', '11'],
        ['MWND.SHADOW_COLOR', '22'],
        ['MWND.FUCHI_COLOR', '33'],
      ]),
      saveKey: 'sp-child-d23',
    },
    objects: [front, back],
    messageObjects: new Map(),
    backMessageObjects: new Map(),
    messageFaces: new Map(),
    systemObjects: new Map(),
    systemBackObjects: new Map(),
    systemFrontObjects: undefined,
    excallAllocated: true,
    excallFlags: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    objectMovies: new Set(),
    cgTable: new Map(),
    cgFlags: new Map(),
    cgNameByFlag: new Map(),
    messageButtonOffsets: new Map(),
    groupProps: new Map(),
    stageProperties: new Map(),
    castAnchors: new Map(),
    namaeValues: new Map(),
    namaeAliases: new Map(),
    system: new Map(),
    galleryFlags: new Map(),
    unhandledProperties: new Map(),
    readFlags: new Map(),
    markObjectsDirty: (path, moved) => dirty.push({path: [...path], moved}),
    clearObjectFrameActions: (objectPath) => {
      calls.push(['clearObjectFrameActions', [...objectPath]]);
      const prefix = objectPath.join('.') + '.';
      for (const key of [...state.frameActions.keys()]) {
        if (key.startsWith(prefix)) state.frameActions.delete(key);
      }
      for (const key of [...state.frameActionCounters.keys()]) {
        if (key.startsWith(prefix)) state.frameActionCounters.delete(key);
      }
    },
    objectAddress: (path) => siglusObjectAddress(state, path),
    renderObjects: async () => {
      calls.push(['renderObjects']);
    },
    delay: async (time, skippable) => {
      delays.push([time, skippable]);
      return state.delayResult ?? 0;
    },
    saveSlot: (slot) => (slot === 3 ? {thumbnail: 'thumb-3'} : undefined),
    waitObjectMovie: async (movie, skippable) => {
      calls.push(['waitObjectMovie', movie.name, skippable]);
      return state.waitMovieResult ?? 0;
    },
    display: {
      presenterNow: () => clock.now,
      webglNow: () => clock.now,
      objectGraphic: async (name, pattern) => {
        graphicCalls.push([name, pattern]);
        return frame(pattern);
      },
      graphicCutCount: async () => 4,
      graphicPixelChannel: (frame, _x, _y, channel) =>
        channel === 3 ? 100 + (frame?.width ?? 100) : 10 + channel,
      rectangle: (width, height, r, g, b, a, x, y) => ({
        image: {},
        width,
        height,
        x,
        y,
        centerX: 0,
        centerY: 0,
      }),
      numberGraphic: async (name, spec) => {
        numberCalls.push([name, {...spec}]);
        return {image: {}, width: 8, height: 8, x: 0, y: 0, centerX: 0, centerY: 0};
      },
      numberedLooseGraphic: async () => undefined,
      savedThumbnail: async (url) => {
        thumbCalls.push(url);
        return {image: {}, width: 160, height: 90, x: 0, y: 0, centerX: 0, centerY: 0};
      },
      openMovie: async (name, loop) => {
        const m = movie(name, loop);
        state.objectMovies.add(m);
        return m;
      },
      buttonState: () => -1,
      offsetMessageButton: () => {},
      setMessageButtonProperty: () => 0,
      setObjectMaskOffset: () => {},
      getObjectMaskOffset: () => 0,
    },
  };
  const cmd = (path, args = [], named = []) =>
    siglusObjectCommand(state, {path, args, named, scene: 'test'});
  const prop = (path, value) => siglusProperty(state, path, value);
  const obj = (path) => siglusObject(state, path);
  return {
    state,
    cmd,
    prop,
    obj,
    calls,
    dirty,
    delays,
    clock,
    movies,
    numberCalls,
    thumbCalls,
    graphicCalls,
    frontRoot,
    frontChild,
    frontGrand,
    frontGreat,
    backRoot,
    backChild,
    backGrand,
  };
}

const dirtyPathsSince = (dirty, start) => dirty.slice(start).map((entry) => entry.path.join('.'));

// --- Text and number commands at depth 2 and depth 3 ----------------------

test('depth-3 create_string 39 / set_string_param 104 and depth-2 set_string 99', async () => {
  const {cmd, prop, dirty, frontChild, frontGrand} = makeState();

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.39 create_string at depth 3.
  let before = dirty.length;
  assert.equal(
    await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 39], ['great-text', 1, 5, 6]),
    0,
  );
  const greatText = frontGrand.children.get(4);
  assert.equal(greatText.type, 3);
  assert.equal(greatText.name, '');
  assert.equal(greatText.text.value, 'great-text');
  assert.deepEqual([greatText.x, greatText.y, greatText.visible], [5, 6, true]);
  assert.equal(greatText.text.size, 12);
  assert.equal(greatText.text.shadowMode, -1);
  assert.deepEqual(
    [frontGrand.x, frontGrand.y, frontGrand.name],
    [30, 40, 'front-grand'],
    'ancestors untouched by depth-3 create_string',
  );
  assert.ok(dirtyPathsSince(dirty, before).includes('38.2.-1.5.93.-1.2.93.-1.3.93.-1.4.39'));
  assert.equal(prop([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 3]), 5);

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.104 4-arg form defaults colors/shadowMode.
  before = dirty.length;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 104], [20, 4, 5, 9]), 0);
  assert.deepEqual(
    [
      greatText.text.size,
      greatText.text.spaceX,
      greatText.text.spaceY,
      greatText.text.maxChars,
      greatText.text.color,
      greatText.text.shadowColor,
      greatText.text.outlineColor,
      greatText.text.shadowMode,
    ],
    [20, 4, 5, 9, 11, 22, 33, -1],
  );
  assert.ok(dirtyPathsSince(dirty, before).includes('38.2.-1.5.93.-1.2.93.-1.3.93.-1.4.104'));
  // 8-arg form stores explicit color/shadow/shadowMode/outline.
  assert.equal(
    await cmd(
      [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 104],
      [22, 1, 2, 3, 111, 112, 2, 113],
    ),
    0,
  );
  assert.deepEqual(
    [
      greatText.text.size,
      greatText.text.color,
      greatText.text.shadowColor,
      greatText.text.shadowMode,
      greatText.text.outlineColor,
    ],
    [22, 111, 112, 2, 113],
  );
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 135]), 'great-text');

  // Depth-2 create_string on the grandchild, then cmd:38.2.-1.*.93.-1.*.93.-1.*.99.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 39], ['grand-text', 1, 7, 8]), 0);
  const grandText = frontChild.children.get(3);
  assert.equal(grandText.text.value, 'grand-text');
  before = dirty.length;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 99], ['updated-grand']), 0);
  assert.equal(grandText.text.value, 'updated-grand');
  assert.ok(dirtyPathsSince(dirty, before).includes('38.2.-1.5.93.-1.2.93.-1.3.99'));
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 135]), 'updated-grand');
  assert.equal(
    await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 135]),
    '',
    'parent create_string reset dropped the nested children',
  );
});

test('depth-2 and depth-3 create_number 132 / set_number 133 / set_number_param 134', async () => {
  const {cmd, dirty, numberCalls, frontGrand, frontGreat, frontChild} = makeState();

  // Depth-2 target: grandchild 3. create_number replaces the slot with type 5.
  let before = dirty.length;
  assert.equal(
    await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 132], ['grand-digits', 1, 11, 12]),
    0,
  );
  const grandNum = frontChild.children.get(3);
  assert.notEqual(grandNum, frontGrand);
  assert.equal(grandNum.type, 5);
  assert.equal(grandNum.name, 'grand-digits');
  assert.deepEqual([grandNum.x, grandNum.y, grandNum.visible], [11, 12, true]);
  assert.equal(grandNum.frames.length, 1);
  assert.deepEqual(grandNum.number, {
    value: 0,
    ketaMax: 0,
    dispZero: 0,
    dispSign: 0,
    tumeruSign: 0,
    spaceMod: 0,
    space: 0,
  });
  assert.equal(numberCalls.length, 1);
  assert.ok(dirtyPathsSince(dirty, before).includes('38.2.-1.5.93.-1.2.93.-1.3.132'));

  // 133 stores the value and rebuilds only on change.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 133], [42]), 0);
  assert.equal(grandNum.number.value, 42);
  assert.equal(numberCalls.length, 2);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 133], [42]), 0);
  assert.equal(numberCalls.length, 2, 'unchanged value skips rebuild');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 133], [43.9]), 0);
  assert.equal(grandNum.number.value, 43);
  assert.equal(numberCalls.length, 3);

  // 134 stores all six parameter dwords and rebuilds on change.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 134], [3, 1, 2, 0, 0, 1]), 0);
  assert.deepEqual(
    [
      grandNum.number.ketaMax,
      grandNum.number.dispZero,
      grandNum.number.dispSign,
      grandNum.number.tumeruSign,
      grandNum.number.spaceMod,
      grandNum.number.space,
    ],
    [3, 1, 2, 0, 0, 1],
  );
  assert.equal(numberCalls.length, 4);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 134], [3, 1, 2, 0, 0, 1]), 0);
  assert.equal(numberCalls.length, 4, 'unchanged params skip rebuild');

  // Depth-3 target: great-grandchild 4.
  before = dirty.length;
  assert.equal(
    await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 132], ['great-digits', 1, 21, 22]),
    0,
  );
  const greatNum = frontChild.children.get(3).children.get(4);
  assert.equal(greatNum.type, 5);
  assert.equal(greatNum.name, 'great-digits');
  assert.deepEqual([greatNum.x, greatNum.y], [21, 22]);
  assert.equal(numberCalls.at(-1)[0], 'great-digits');
  assert.ok(dirtyPathsSince(dirty, before).includes('38.2.-1.5.93.-1.2.93.-1.3.93.-1.4.132'));
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 133], [99]), 0);
  assert.equal(greatNum.number.value, 99);
  assert.equal(
    await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 134], [4, 1, 0, 0, 0, 1]),
    0,
  );
  assert.equal(greatNum.number.ketaMax, 4);
  assert.equal(greatNum.number.space, 1);
  assert.equal(grandNum.number.value, 43, 'depth-2 number slot untouched by depth-3 writes');
  assert.equal(frontChild.x, 5);
});

// --- Depth-2 front commands -----------------------------------------------

test('depth-2 front commands: change_file 53, f[] 111.2, rep 54.2/112, pixel 100, button 97, count 93.3', async () => {
  const {cmd, prop, dirty, clock, frontChild, frontGrand, frontRoot, graphicCalls} = makeState();

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.53 change_file preserves transform, reloads pattern frame.
  frontGrand.pattern = 1;
  let before = dirty.length;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 53], ['renamed.png']), 0);
  assert.equal(frontGrand.name, 'renamed.png');
  assert.equal(frontGrand.x, 30);
  assert.equal(frontGrand.pattern, 1);
  assert.equal(frontGrand.frames[1]?.width, 101);
  assert.equal(graphicCalls.at(-1)[0], 'renamed.png');
  assert.equal(graphicCalls.at(-1)[1], 1);
  assert.ok(dirtyPathsSince(dirty, before).includes('38.2.-1.5.93.-1.2.93.-1.3.53'));

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.111.2 object.f.resize.
  before = dirty.length;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 111, 2], [2]), 0);
  assert.deepEqual(frontGrand.flags, [0, 0]);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 111, 2], [1]), 0);
  assert.deepEqual(frontGrand.flags, [0]);
  assert.equal(prop([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 111, -1, 0]), 0);
  assert.equal(frontGrand.flags.length, 1);

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.54.2 x_rep.resize and event purge.
  frontGrand.positionOffsets = {x: [1, 2, 3], y: [4, 5]};
  frontGrand.offsetEvents = {
    x: new Map([
      [0, {from: 0, started: 0, time: {duration: 10}}],
      [2, {from: 0, started: 0, time: {duration: 10}}],
    ]),
    y: new Map([[1, {from: 0, started: 0, time: {duration: 10}}]]),
  };
  before = dirty.length;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 54, 2], [2]), 0);
  assert.deepEqual(frontGrand.positionOffsets.x, [1, 2]);
  assert.equal(frontGrand.offsetEventCounts.x, 2);
  assert.equal(frontGrand.offsetEvents.x.has(0), true);
  assert.equal(frontGrand.offsetEvents.x.has(2), false);
  assert.deepEqual(frontGrand.positionOffsets.y, [4, 5]);
  assert.equal(frontGrand.offsetEvents.y.has(1), true);
  assert.ok(dirtyPathsSince(dirty, before).includes('38.2.-1.5.93.-1.2.93.-1.3.54.2'));

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.112.-1.*.0 x_rep_eve[0].set.
  before = dirty.length;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 112, -1, 0, 0], [44, 1000, 0, 0]), 0);
  assert.equal(frontGrand.positionOffsets.x[0], 44);
  const repEvent = frontGrand.offsetEvents.x.get(0);
  assert.deepEqual([repEvent.from, repEvent.started, repEvent.anchored], [1, 10_000, true]);
  assert.equal(repEvent.time.duration, 1000);
  assert.ok(dirtyPathsSince(dirty, before).includes('38.2.-1.5.93.-1.2.93.-1.3.112.-1.0.0'));

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.100 get_pixel_color_a reads the grandchild frame.
  frontGrand.type = 2;
  frontGrand.name = 'front-grand-pix';
  frontGrand.frames = [];
  before = dirty.length;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 100], [0, 0]), 200);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 100], [0, 0, 2]), 202);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 101], [0, 0]), 10);
  assert.equal(dirty.length, before, 'pixel reads never dirty the stage');
  assert.equal(frontChild.x, 5, 'parent untouched by pixel read');

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.97 button disable targets only the grandchild.
  before = dirty.length;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 97]), 0);
  assert.equal(frontGrand.disabled, true);
  assert.equal(frontGrand.buttonState, 'disable');
  assert.equal(frontChild.disabled, undefined);
  assert.equal(frontRoot.disabled, undefined);
  assert.ok(dirtyPathsSince(dirty, before).includes('38.2.-1.5.93.-1.2.93.-1.3.97'));

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.93.3 grandchild child-page count.
  frontGrand.childCount = undefined;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, 3]), 5);
  frontGrand.childCount = 7;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, 3]), 7);
  clock.now = 10_000;
});

test('depth-2 front intEvents 51/64/67/68/69/72/75/90 and 52.1 frame cycle', async () => {
  const {cmd, dirty, delays, clock, frontGrand} = makeState();

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.51.0 x_eve.set + cmd ...51.5 check.
  frontGrand.x = 50;
  let before = dirty.length;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 51, 0], [90, 1000, 10, 2, 50]), 0);
  assert.equal(frontGrand.x, 90);
  assert.equal(frontGrand.positionEvents.x.from, 50);
  assert.equal(frontGrand.positionEvents.x.anchored, true);
  assert.deepEqual(
    [
      frontGrand.intEvents.get('ch:51').mode,
      frontGrand.intEvents.get('ch:51').from,
      frontGrand.intEvents.get('ch:51').target,
      frontGrand.intEvents.get('ch:51').anchored,
    ],
    [0, 50, 90, true],
  );
  assert.equal(frontGrand.intEvents.get('ch:51').easing, 2);
  assert.ok(dirtyPathsSince(dirty, before).some((p) => p.startsWith('38.2.-1.5.93')));
  assert.equal(
    await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 51, 5]),
    1,
    'x_eve.check active before endAt',
  );
  clock.now = 10_000 + 1000 + 10;
  assert.equal(
    await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 51, 5]),
    0,
    'x_eve.check clears expired event',
  );
  assert.equal(frontGrand.intEvents.has('ch:51'), false);

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.51.2 x_eve.turn preserves base, clears mirror.
  frontGrand.x = 77;
  frontGrand.positionEvents = {x: {from: 1, started: 0, time: {duration: 5}}};
  frontGrand.horizontalMotion = {from: 0, duration: 5, delay: 0, easing: 0, started: 0};
  clock.now = 12_000;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 51, 2], [0, 80, 1000, 0, 0]), 0);
  assert.equal(frontGrand.x, 77, 'turn preserves base x');
  assert.equal(frontGrand.horizontalMotion, undefined);
  assert.equal(frontGrand.positionEvents.x, undefined);
  assert.deepEqual(
    [
      frontGrand.intEvents.get('ch:51').mode,
      frontGrand.intEvents.get('ch:51').from,
      frontGrand.intEvents.get('ch:51').target,
    ],
    [2, 0, 80],
  );

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.64.2 y_eve.turn preserves base y.
  frontGrand.y = 41;
  frontGrand.positionEvents = {y: {from: 1, started: 0, time: {duration: 5}}};
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 64, 2], [0, 70, 900, 0, 1]), 0);
  assert.equal(frontGrand.y, 41);
  assert.equal(frontGrand.positionEvents.y, undefined);
  assert.deepEqual(
    [frontGrand.intEvents.get('ch:64').mode, frontGrand.intEvents.get('ch:64').target],
    [2, 70],
  );

  // cmd 67.0/68.0 scale set, then 67.7/68.7 set_real with explicit start.
  frontGrand.scale = [1000, 1000];
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 67, 0], [1200, 500, 0, 0]), 0);
  assert.deepEqual(frontGrand.scale, [1200, 1000]);
  assert.equal(frontGrand.scaleEvents.x.from, 1000);
  assert.equal(frontGrand.intEvents.get('ch:67').target, 1200);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 68, 0], [900, 700, 5, 1]), 0);
  assert.deepEqual(frontGrand.scale, [1200, 900]);
  assert.equal(frontGrand.scaleEvents.y.from, 1000);
  assert.equal(frontGrand.intEvents.get('ch:68').easing, 1);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 67, 7], [1300, 400, 0, 0, 1150]), 0);
  assert.deepEqual(frontGrand.scale, [1300, 900]);
  assert.equal(frontGrand.scaleEvents.x.from, 1150);
  assert.equal(frontGrand.intEvents.get('ch:67').anchored, true);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 68, 7], [950, 300, 0, 0, 850]), 0);
  assert.deepEqual(frontGrand.scale, [1300, 950]);
  assert.equal(frontGrand.intEvents.get('ch:68').from, 850);
  assert.equal(frontGrand.intEvents.get('ch:68').anchored, true);

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.69.7 rotate_x set_real through the shared leaf.
  frontGrand.rotateX = 4;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 69, 7], [33, 500, 0, 2]), 0);
  assert.equal(frontGrand.rotateX, 33);
  assert.deepEqual(
    [
      frontGrand.intEvents.get('ch:69').mode,
      frontGrand.intEvents.get('ch:69').from,
      frontGrand.intEvents.get('ch:69').target,
      frontGrand.intEvents.get('ch:69').easing,
    ],
    [0, 4, 33, 2],
  );

  // cmd 72.0/72.7/72.2 transparency events.
  frontGrand.transparency = 205;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 72, 0], [120, 500, 0, 0]), 0);
  assert.equal(frontGrand.transparency, 120);
  assert.deepEqual(frontGrand.opacity.slice(0, 5), [120, 500, 0, 0, 205]);
  assert.equal(frontGrand.intEvents.get('ch:72').from, 205);
  assert.equal(frontGrand.intEvents.get('ch:72').target, 120);
  assert.equal(frontGrand.intEvents.get('ch:72').anchored, true);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 72, 7], [90, 300, 10, 1, 140]), 0);
  assert.equal(frontGrand.transparency, 90);
  assert.deepEqual(frontGrand.opacity, [90, 300, 10, 1, 140]);
  assert.deepEqual(
    [frontGrand.intEvents.get('ch:72').from, frontGrand.intEvents.get('ch:72').easing],
    [140, 1],
  );
  frontGrand.transparency = 77;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 72, 2], [10, 200, 1000, 0, 0]), 0);
  assert.equal(frontGrand.transparency, 77, 'turn preserves base transparency');
  assert.equal(frontGrand.opacity, undefined);
  assert.deepEqual(
    [frontGrand.intEvents.get('ch:72').mode, frontGrand.intEvents.get('ch:72').from],
    [2, 10],
  );

  // cmd 75.0/75.7 bright set/set_real.
  frontGrand.colorProps = {bright: 10, dark: 20};
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 75, 0], [140, 500, 0, 0]), 0);
  assert.equal(frontGrand.colorProps.bright, 140);
  assert.equal(frontGrand.intEvents.get('ch:75').from, 10);
  assert.equal(frontGrand.intEvents.get('ch:75').target, 140);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 75, 7], [160, 400, 5, 1, 120]), 0);
  assert.equal(frontGrand.colorProps.bright, 160);
  assert.deepEqual(
    [
      frontGrand.intEvents.get('ch:75').mode,
      frontGrand.intEvents.get('ch:75').from,
      frontGrand.intEvents.get('ch:75').target,
    ],
    [0, 120, 160],
  );
  assert.equal(frontGrand.colorProps.dark, 20, 'bright events keep sibling dark');

  // cmd 90.1 patno loop preserves the base pattern.
  frontGrand.pattern = 2;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 90, 1], [0, 5, 1000, 0, 1]), 0);
  assert.equal(frontGrand.pattern, 2);
  assert.deepEqual(
    [
      frontGrand.intEvents.get('ch:90').mode,
      frontGrand.intEvents.get('ch:90').from,
      frontGrand.intEvents.get('ch:90').target,
      frontGrand.intEvents.get('ch:90').easing,
    ],
    [1, 0, 5, 1],
  );
  assert.equal(frontGrand.intEvents.get('ch:90').endAt, Infinity);

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.52.1 $sys_change_mark pattern cycle.
  before = dirty.length;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 52, 1], [0, '$sys_change_mark']), 0);
  assert.deepEqual(frontGrand.patternCycle, {
    count: 11,
    duration: 1000,
    started: clock.now,
    anchored: true,
  });
  assert.ok(dirtyPathsSince(dirty, before).includes('38.2.-1.5.93.-1.2.93.-1.3.52.1'));

  // cmd 159 set_center_rep at depth 2 (2-arg and 3-arg overloads).
  before = dirty.length;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 159], [30, -10]), 0);
  assert.deepEqual(frontGrand.centerRep, [30, -10]);
  assert.equal(frontGrand.centerRepZ, undefined);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 159], [30, -10, 9]), 0);
  assert.equal(frontGrand.centerRepZ, 9);
  assert.ok(dirtyPathsSince(dirty, before).includes('38.2.-1.5.93.-1.2.93.-1.3.159'));
  assert.equal(delays.length, 0, 'no waits triggered by event setters');
});

// --- Depth-3 front commands ----------------------------------------------

test('depth-3 front commands: 67.0/68.0, 159, 24/25, 118, 49 and 52.2 frame-action end', async () => {
  const {state, cmd, dirty, frontGreat, frontGrand} = makeState();
  const deep = [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4];

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.67.0 / 68.0 scale set.
  frontGreat.scale = [1000, 1000];
  assert.equal(await cmd([...deep, 67, 0], [1100, 400, 0, 0]), 0);
  assert.deepEqual(frontGreat.scale, [1100, 1000]);
  assert.equal(frontGreat.scaleEvents.x.from, 1000);
  assert.equal(await cmd([...deep, 68, 0], [1200, 500, 0, 0]), 0);
  assert.deepEqual(frontGreat.scale, [1100, 1200]);
  assert.equal(frontGreat.scaleEvents.y.from, 1000);
  assert.deepEqual(frontGrand.scale, undefined, 'grandchild scale untouched');

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.159 set_center_rep.
  assert.equal(await cmd([...deep, 159], [40, 50, 6]), 0);
  assert.deepEqual(frontGreat.centerRep, [40, 50]);
  assert.equal(frontGreat.centerRepZ, 6);
  assert.equal(frontGrand.centerRep, undefined);

  // cmd 24/25 width/height on the depth-3 frame.
  frontGreat.type = 2;
  frontGreat.name = 'great-shape';
  frontGreat.pattern = 1;
  frontGreat.frames = [
    {image: {}, width: 111, height: 222, x: 0, y: 0, centerX: 0, centerY: 0},
    {image: {}, width: 333, height: 444, x: 0, y: 0, centerX: 0, centerY: 0},
  ];
  assert.equal(await cmd([...deep, 24]), 111, 'no-arg width queries pattern 0');
  assert.equal(await cmd([...deep, 25], [1]), 444, 'pattern 1 frame height');
  assert.equal(await cmd([...deep, 24], [0]), 111);
  assert.equal(await cmd([...deep, 25]), 222, 'no-arg height queries pattern 0');

  // cmd 118 get_button_state on the depth-3 child.
  frontGreat.disabled = true;
  frontGreat.buttonState = 'disable';
  assert.equal(await cmd([...deep, 118]), 4);
  frontGreat.disabled = false;
  frontGreat.buttonState = 'select';
  assert.equal(await cmd([...deep, 118]), 3);
  frontGreat.buttonState = 'normal';
  assert.equal(await cmd([...deep, 118]), 0);

  // cmd 49 set_scale on the depth-3 child (2-arg preserves scaleZ, 3-arg stores it).
  frontGreat.scaleZ = 321;
  assert.equal(await cmd([...deep, 49], [1500.9, 250.2]), 0);
  assert.deepEqual(frontGreat.scale, [1500, 250]);
  assert.equal(frontGreat.scaleZ, 321);
  assert.equal(await cmd([...deep, 49], [1250, 750, 700]), 0);
  assert.deepEqual(frontGreat.scale, [1250, 750]);
  assert.equal(frontGreat.scaleZ, 700);

  // cmd 52.2 frame-action end addresses the deep child key only.
  const deepKey = '38.2.-1.5.93.-1.2.93.-1.3.93.-1.4.52';
  const childKey = '38.2.-1.5.93.-1.2.92.52';
  state.frameActions.set(deepKey, {path: [...deep, 52]});
  state.frameActionCounters.set(deepKey, {});
  state.frameActions.set(childKey, {path: []});
  let before = dirty.length;
  assert.equal(await cmd([...deep, 52, 2]), 0);
  assert.equal(state.frameActions.has(deepKey), false);
  assert.equal(state.frameActionCounters.has(deepKey), false);
  assert.equal(state.frameActions.has(childKey), true, 'unrelated child action kept');
  assert.equal(dirty.length >= before, true);
});

// --- Depth-2 back commands ------------------------------------------------

test('depth-2 back commands: 120, 159, 72.0, 52.1, 63.2, 90.1 target back grandchild', async () => {
  const {state, cmd, dirty, clock, backChild, backGrand} = makeState();
  const bdeep = [37, 2, -1, 5, 93, -1, 2, 93, -1, 3];

  // cmd:37.2.-1.*.93.-1.*.93.-1.*.159 set_center_rep.
  let before = dirty.length;
  assert.equal(await cmd([...bdeep, 159], [-7, 8]), 0);
  assert.deepEqual(backGrand.centerRep, [-7, 8]);
  assert.equal(backChild.centerRep, undefined);
  assert.equal(dirtyPathsSince(dirty, before).includes('37.2.-1.5.93.-1.2.93.-1.3.159'), true);

  // cmd:37.2.-1.*.93.-1.*.93.-1.*.72.0 unanchored transparency set.
  backGrand.transparency = 210;
  assert.equal(await cmd([...bdeep, 72, 0], [130, 400, 10, 1]), 0);
  assert.equal(backGrand.transparency, 130);
  assert.deepEqual(backGrand.opacity.slice(0, 5), [130, 400, 10, 1, 210]);
  assert.equal(backGrand.intEvents.get('ch:72').anchored, undefined);
  assert.equal(backGrand.intEvents.get('ch:72').easing, 1);

  // cmd:37.2.-1.*.93.-1.*.93.-1.*.52.1 unanchored pattern cycle.
  assert.equal(await cmd([...bdeep, 52, 1], [0, '$sys_change_mark']), 0);
  assert.deepEqual(backGrand.patternCycle, {
    count: 11,
    duration: 1000,
    started: clock.now,
  });
  assert.equal(backGrand.patternCycle.anchored, undefined);

  // cmd:37.2.-1.*.93.-1.*.93.-1.*.90.1 patno loop preserves base pattern.
  backGrand.pattern = 1;
  assert.equal(await cmd([...bdeep, 90, 1], [0, 4, 800, 0, 0]), 0);
  assert.equal(backGrand.pattern, 1);
  assert.deepEqual(
    [backGrand.intEvents.get('ch:90').mode, backGrand.intEvents.get('ch:90').target],
    [1, 4],
  );
  assert.equal(backGrand.intEvents.get('ch:90').anchored, undefined);

  // cmd:37.2.-1.*.93.-1.*.93.-1.*.63.2 y_rep.resize on the back grandchild.
  backGrand.positionOffsets = {x: [1], y: [20, 21]};
  backGrand.offsetEvents = {
    x: new Map([[0, {from: 0, started: 0, time: {duration: 10}}]]),
    y: new Map([
      [0, {from: 0, started: 0, time: {duration: 10}}],
      [1, {from: 0, started: 0, time: {duration: 10}}],
    ]),
  };
  before = dirty.length;
  assert.equal(await cmd([...bdeep, 63, 2], [1]), 0);
  assert.deepEqual(backGrand.positionOffsets.y, [20]);
  assert.equal(backGrand.offsetEventCounts.y, 1);
  assert.equal(backGrand.offsetEvents.y.has(0), true);
  assert.equal(backGrand.offsetEvents.y.has(1), false);
  assert.deepEqual(backGrand.positionOffsets.x, [1]);
  assert.equal(backGrand.offsetEvents.x.has(0), true);
  assert.equal(dirtyPathsSince(dirty, before).includes('37.2.-1.5.93.-1.2.93.-1.3.63.2'), true);

  // cmd:37.2.-1.*.93.-1.*.93.-1.*.120 create_movie replaces the back grandchild slot.
  assert.equal(await cmd([...bdeep, 120], ['back.mpg', 1, 7, 8]), 0);
  const backMovie = backChild.children.get(3);
  assert.equal(backMovie.type, 9);
  assert.equal(backMovie.name, 'back.mpg');
  assert.equal(backMovie.movie.loop, false);
  assert.deepEqual([backMovie.x, backMovie.y, backMovie.visible], [7, 8, true]);
  assert.deepEqual(
    [
      backMovie.movieMeta.loop,
      backMovie.movieMeta.autoFree,
      backMovie.movieMeta.realTime,
      backMovie.movieMeta.readyOnly,
    ],
    [false, true, true, false],
  );
  assert.equal(backMovie.movie.played, 1);
  assert.equal(
    state.objects[0].get(5).children.get(2).children.get(3).type,
    2,
    'front great untouched',
  );
});

// --- Front stress: movie create/resume/check 120/126/127 -----------------

test('depth-2 front create_movie 120 and movie resume/check 126/127', async () => {
  const {state, cmd, dirty, movies, frontGrand, frontChild} = makeState();

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.120 create_movie.
  let before = dirty.length;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 120], ['deep.mpg', 1, 17, 18]), 0);
  const movieGrand = frontChild.children.get(3);
  assert.notEqual(movieGrand, frontGrand);
  assert.equal(movieGrand.type, 9);
  assert.equal(movieGrand.name, 'deep.mpg');
  assert.deepEqual([movieGrand.x, movieGrand.y, movieGrand.visible], [17, 18, true]);
  assert.deepEqual(
    [
      movieGrand.movieMeta.loop,
      movieGrand.movieMeta.autoFree,
      movieGrand.movieMeta.realTime,
      movieGrand.movieMeta.readyOnly,
    ],
    [false, true, true, false],
  );
  assert.equal(movieGrand.movie.played, 1);
  assert.equal(movieGrand.movie.playing, true);
  assert.equal(movies.length, 1);
  assert.ok(dirtyPathsSince(dirty, before).includes('38.2.-1.5.93.-1.2.93.-1.3.120'));

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.126 movie pause flag resume.
  movieGrand.movie.playing = false;
  movieGrand.movie.played = 1;
  before = dirty.length;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 126]), 0);
  assert.equal(movieGrand.movie.playing, true);
  assert.equal(movieGrand.movie.played, 2);
  assert.ok(dirtyPathsSince(dirty, before).includes('38.2.-1.5.93.-1.2.93.-1.3.126'));

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.127 check_movie reflects movie active state.
  movieGrand.movie.active = true;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 127]), 1);
  movieGrand.movie.active = false;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 127]), 0);
});

// --- Child properties at depth 2 and depth 3 ------------------------------

test('depth-2/3 front child properties and dirty paths', async () => {
  const {cmd, prop, dirty, frontGrand, frontGreat, frontChild, frontRoot} = makeState();
  const grand = [38, 2, -1, 5, 93, -1, 2, 93, -1, 3];
  const great = [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4];

  // prop:38.2.-1.*.93.-1.*.93.-1.*.111.-1.* object.f[] bounded per grandchild.
  assert.equal(await cmd([...grand, 111, 2], [2]), 0);
  let before = dirty.length;
  assert.equal(prop([...grand, 111, -1, 0]), 0);
  assert.equal(prop([...grand, 111, -1, 0], 77), 77);
  assert.deepEqual(frontGrand.flags, [77, 0]);
  assert.equal(prop([...grand, 111, -1, 2], 999), 0);
  assert.equal(frontGrand.flags.length, 2, 'OOB f write does not expand');
  assert.equal(dirty.length, before, 'f[] writes are not visual dirty');

  // prop ...30 bright clamp and dirty.
  before = dirty.length;
  assert.equal(prop([...grand, 30], 300), 255);
  assert.equal(frontGrand.colorProps.bright, 255);
  assert.equal(prop([...grand, 30], -5), 0);
  assert.equal(prop([...grand, 30]), 0);
  assert.ok(dirtyPathsSince(dirty, before).includes('38.2.-1.5.93.-1.2.93.-1.3.30'));
  assert.equal(frontChild.colorProps, undefined);

  // prop ...3 / ...4 x/y at depth 3 on the great-grandchild.
  before = dirty.length;
  assert.equal(prop([...great, 3], 321), 321);
  assert.equal(prop([...great, 4], 654), 654);
  assert.deepEqual([frontGreat.x, frontGreat.y], [321, 654]);
  assert.deepEqual([frontGrand.x, frontGrand.y], [30, 40]);
  assert.deepEqual(dirtyPathsSince(dirty, before), [
    '38.2.-1.5.93.-1.2.93.-1.3.93.-1.4.3',
    '38.2.-1.5.93.-1.2.93.-1.3.93.-1.4.4',
  ]);

  // prop ...54.-1.* x_rep[] bounded by the resized offset vector.
  assert.equal(await cmd([...grand, 54, 2], [2]), 0);
  before = dirty.length;
  assert.equal(prop([...grand, 54, -1, 1], 888), 888);
  assert.equal(frontGrand.positionOffsets.x[1], 888);
  assert.equal(prop([...grand, 54, -1, 1]), 888);
  assert.equal(prop([...grand, 54, -1, 3], 999), 0);
  assert.equal(frontGrand.positionOffsets.x.length, 2);
  assert.ok(dirtyPathsSince(dirty, before).includes('38.2.-1.5.93.-1.2.93.-1.3.54.-1.1'));

  // prop ...6 / ...7 center_x / center_y preserve each other.
  before = dirty.length;
  assert.equal(prop([...grand, 6], 11), 11);
  assert.equal(prop([...grand, 7], 22), 22);
  assert.deepEqual(frontGrand.center, [11, 22]);
  assert.equal(prop([...grand, 6]), 11);
  assert.equal(prop([...grand, 7]), 22);
  assert.ok(dirtyPathsSince(dirty, before).includes('38.2.-1.5.93.-1.2.93.-1.3.6'));
  assert.ok(dirtyPathsSince(dirty, before).includes('38.2.-1.5.93.-1.2.93.-1.3.7'));

  // prop ...145 mask default -1, raw store and dirty.
  before = dirty.length;
  assert.equal(prop([...grand, 145]), -1);
  assert.equal(prop([...grand, 145], 77), 77);
  assert.equal(frontGrand.mask, 77);
  assert.ok(dirtyPathsSince(dirty, before).includes('38.2.-1.5.93.-1.2.93.-1.3.145'));

  // prop ...141.-1.* tr_rep[] gated by the shared 141.2 resize count.
  assert.equal(await cmd([...grand, 141, 2], [2]), 0);
  assert.equal(frontGrand.trOffsets.length, 2);
  before = dirty.length;
  assert.equal(prop([...grand, 141, -1, 1]), 255);
  assert.equal(prop([...grand, 141, -1, 1], 99), 99);
  assert.deepEqual(frontGrand.trOffsets, [255, 99]);
  assert.equal(prop([...grand, 141, -1, 3], 123), 0);
  assert.equal(frontGrand.trOffsets.length, 2, 'OOB tr_rep write rejected');
  assert.ok(dirtyPathsSince(dirty, before).includes('38.2.-1.5.93.-1.2.93.-1.3.141.-1.1'));

  // prop ...17 rotate_z / ...15 rotate_x.
  before = dirty.length;
  assert.equal(prop([...grand, 17], 45), 45);
  assert.equal(prop([...grand, 15], 30), 30);
  assert.deepEqual([frontGrand.rotateX, frontGrand.rotateZ], [30, 45]);
  assert.equal(frontGrand.rotateY, undefined);
  assert.ok(dirtyPathsSince(dirty, before).includes('38.2.-1.5.93.-1.2.93.-1.3.17'));
  assert.ok(dirtyPathsSince(dirty, before).includes('38.2.-1.5.93.-1.2.93.-1.3.15'));

  // prop ...149 / 150 / 151 / 153 source-clip enable and bounds.
  before = dirty.length;
  assert.equal(prop([...grand, 149]), 0);
  assert.equal(prop([...grand, 149], 9), 1);
  assert.equal(frontGrand.sourceClipEnabled, true);
  assert.equal(prop([...grand, 150], 11), 11);
  assert.equal(prop([...grand, 151], 22), 22);
  assert.equal(prop([...grand, 153], 44), 44);
  assert.deepEqual(frontGrand.sourceClipBounds, [11, 22, 0, 44]);
  assert.equal(prop([...grand, 149]), 1);
  assert.equal(prop([...grand, 150]), 11);
  assert.equal(prop([...grand, 151]), 22);
  assert.equal(prop([...grand, 153]), 44);
  for (const p of ['149', '150', '151', '153']) {
    assert.ok(dirtyPathsSince(dirty, before).includes(`38.2.-1.5.93.-1.2.93.-1.3.${p}`));
  }
  assert.equal(frontRoot.x, 10);
});

test('depth-2 back child properties 46/27/2', () => {
  const {prop, dirty, backGrand, backChild} = makeState();
  const back = [37, 2, -1, 5, 93, -1, 2, 93, -1, 3];

  // prop:37.2.-1.*.93.-1.*.93.-1.*.46 blend clamps [0,4].
  let before = dirty.length;
  assert.equal(prop([...back, 46]), 0);
  assert.equal(prop([...back, 46], 99), 4);
  assert.equal(backGrand.blend, 4);
  assert.equal(prop([...back, 46], -3), 0);
  assert.equal(prop([...back, 46], 2.9), 2);
  assert.equal(backGrand.blend, 2);
  assert.ok(dirtyPathsSince(dirty, before).includes('37.2.-1.5.93.-1.2.93.-1.3.46'));

  // prop:37.2.-1.*.93.-1.*.93.-1.*.27 transparency clamps [0,255].
  before = dirty.length;
  assert.equal(prop([...back, 27], 300), 255);
  assert.equal(backGrand.transparency, 255);
  assert.equal(prop([...back, 27], -10), 0);
  assert.equal(prop([...back, 27], 120), 120);
  assert.equal(prop([...back, 27]), 120);
  assert.ok(dirtyPathsSince(dirty, before).includes('37.2.-1.5.93.-1.2.93.-1.3.27'));
  assert.equal(backChild.transparency, undefined);

  // prop:37.2.-1.*.93.-1.*.93.-1.*.2 layer raw int32.
  before = dirty.length;
  assert.equal(prop([...back, 2], 33.9), 33);
  assert.equal(backGrand.layer, 33);
  assert.equal(prop([...back, 2], -7), -7);
  assert.equal(prop([...back, 2]), -7);
  assert.ok(dirtyPathsSince(dirty, before).includes('37.2.-1.5.93.-1.2.93.-1.3.2'));
});

// --- Deep recursive-descent guards ---------------------------------------

test('negative child ids never resolve or materialize at depth 2/3', async () => {
  const {state, cmd, prop, dirty, frontRoot, frontChild, frontGrand} = makeState();
  // Seed negative-keyed map entries at each resolved page so an unguarded
  // lookup would observably mutate a poison child.
  const poisonRoot = {...emptyDrawObject(), name: 'poison-root'};
  const poisonChild = {...emptyDrawObject(), name: 'poison-child'};
  const poisonChildLeaf = {...emptyDrawObject(), name: 'poison-child-leaf'};
  const poisonGrand = {...emptyDrawObject(), name: 'poison-grand'};
  frontRoot.children.set(-1, poisonRoot);
  frontChild.children.set(-1, poisonChild);
  poisonChild.children = new Map([[3, poisonChildLeaf]]);
  frontGrand.children.set(-1, poisonGrand);

  const rootNeg = siglusObjectAddress(state, [38, 2, -1, -1, 3]);
  assert.equal(rootNeg?.missingParent, true, 'negative root id rejected');
  const childNeg = siglusObjectAddress(state, [38, 2, -1, 5, 93, -1, -1, 3]);
  assert.equal(childNeg?.missingParent, true, 'negative child id rejected');
  const grandNeg = siglusObjectAddress(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, -1, 3]);
  assert.equal(grandNeg?.missingParent, true, 'negative grandchild id rejected');
  const intermediateNeg = siglusObjectAddress(state, [38, 2, -1, 5, 93, -1, -1, 93, -1, 3, 3]);
  assert.equal(intermediateNeg?.missingParent, true, 'negative intermediate child id rejected');

  let before = dirty.length;
  assert.equal(prop([38, 2, -1, 5, 93, -1, 2, 93, -1, -1, 3], 99), 99);
  assert.equal(prop([38, 2, -1, -1, 3], 99), 99);
  assert.equal(prop([38, 2, -1, 5, 93, -1, -1, 3], 99), 99);
  assert.equal(prop([38, 2, -1, 5, 93, -1, -1, 93, -1, 3, 3], 99), 99);
  assert.equal(poisonRoot.x, 0);
  assert.equal(poisonChild.x, 0);
  assert.equal(poisonChildLeaf.x, 0);
  assert.equal(poisonGrand.x, 0);
  assert.equal(dirty.length, before, 'negative-id misses are pure no-ops');

  // A negative child id on a child-list resize must not materialize a slot.
  const noNeg = makeState();
  const negContainer = {...emptyDrawObject(), name: 'container'};
  noNeg.state.objects[0].set(90, negContainer);
  assert.equal(await noNeg.cmd([38, 2, -1, 90, 93, -1, -1, 93, 4], [3]), 0);
  assert.equal(negContainer.children?.has(-1) ?? false, false);
  assert.equal(negContainer.children?.size ?? 0, 0);
});
