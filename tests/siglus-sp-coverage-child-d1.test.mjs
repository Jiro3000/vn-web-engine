import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {siglusObjectCommand} from '../dist/engines/siglus/object-commands.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {siglusProperty} from '../dist/engines/siglus/object-properties.js';
import {eventEasing} from '../dist/engines/siglus/timing.js';

// Depth-1 nested child-object closure for Summer Pockets REFLECTION BLUE /
// Sunnyside Stories (SiglusEngine 1.1.134.0) against anemoi 1.1.141.3.
//
// Child traversal native dispatch (verified with objdump on both PEs):
//   anemoi 1.1.141.3 (SHA-256 778e27f4…): dispatcher.object 0x5593a0,
//     case 93 at 0x55c8b8 (`lea ecx,[esi+0x13a0]` -> child list) calls
//     dispatcher.objectlist 0x559200. `-1` path slots call child lookup
//     0x55ce70 at 0x5592a7 and recurse through 0x5593a0 at 0x5592bb;
//     lookup rejects negative ids (`js` 0x55cea3) and strides 0x160c-byte
//     child records (`imul 0x160c` at 0x55cec0). Resize case 4 calls
//     0x55cda0 at 0x55930e; count case 3 folds by 0xf37b312b at 0x559329.
//   SSR/SPRB 1.1.134.0 (SHA-256 5b1eb99e…): dispatcher.object 0x5553c0
//     with table 0x557db0; dispatcher.objectlist 0x5551e0 calls child
//     lookup 0x558160 at 0x5552a0 and recurses through 0x5553c0 at
//     0x5552b5; the 1.1.134.0 child record stride is 0x15fc (`imul` at
//     0x5581b9) and resize case 4 calls 0x558360 at 0x55532e.
//
// Shared rep-slot vectors: 54/63/110 (0x55d9f0) and 112/113/114 (0x55dea0)
// address the same per-axis 44-byte slot vectors (+0x9dc/+0xa98/+0xb54), and
// 140/141 both address the tr_rep vector at +0xc10. Explicit resizes keep the
// shared slot count in sync so slot gates apply after either dispatch form.
//
// Ledger ids exercised below:
// cmd:38.2.-1.*.93.-1.*.72.7 cmd:38.2.-1.*.93.-1.*.75.7
// cmd:38.2.-1.*.93.-1.*.68.7 cmd:65.1.2.-1.*.93.-1.*.120
// cmd:38.2.-1.*.93.-1.*.140.-1.*.7 cmd:38.2.-1.*.93.-1.*.141.2
// cmd:38.2.-1.*.93.-1.*.116 cmd:38.2.-1.*.93.-1.*.67.7
// cmd:65.1.2.-1.*.93.-1.*.159 cmd:65.1.2.-1.*.93.-1.*.67.0
// cmd:38.2.-1.*.93.-1.*.112.-1.*.7 cmd:38.2.-1.*.93.-1.*.75.3
// cmd:38.2.-1.*.93.-1.*.51.2 cmd:38.2.-1.*.93.-1.*.75.9
// cmd:38.2.-1.*.93.-1.*.121 cmd:38.2.-1.*.93.-1.*.97
// cmd:38.2.-1.*.93.-1.*.91.2 cmd:65.1.2.-1.*.93.-1.*.51.4
// cmd:65.1.2.-1.*.93.-1.*.132 cmd:65.1.2.-1.*.93.-1.*.134
// cmd:65.1.2.-1.*.93.-1.*.133 cmd:38.2.-1.*.93.-1.*.64.2
// cmd:37.2.-1.*.93.-1.*.51.2 cmd:38.2.-1.*.93.-1.*.70.7
// cmd:38.2.-1.*.93.-1.*.76.0 cmd:37.2.-1.*.93.-1.*.112.1
// cmd:37.2.-1.*.93.-1.*.113.1 cmd:37.2.-1.*.93.-1.*.112.-1.*.2
// cmd:37.2.-1.*.93.-1.*.113.-1.*.2 cmd:38.2.-1.*.93.-1.*.72.3
// cmd:38.2.-1.*.93.-1.*.137 cmd:38.2.-1.*.93.-1.*.142
// cmd:65.1.2.-1.*.93.-1.*.67.4 cmd:65.1.2.-1.*.93.-1.*.54.2
// cmd:65.1.2.-1.*.93.-1.*.64.0 cmd:38.2.-1.*.93.-1.*.71.7
// cmd:37.2.-1.*.93.-1.*.16777216 cmd:37.2.-1.*.93.-1.*.16777217
// cmd:38.2.-1.*.93.-1.*.135 cmd:38.2.-1.*.93.-1.*.106.7
// cmd:38.2.-1.*.93.-1.*.108.7 cmd:38.2.-1.*.93.-1.*.51.7
// prop:65.1.2.-1.*.93.-1.*.12 prop:38.2.-1.*.93.-1.*.31
// prop:38.2.-1.*.93.-1.*.139 prop:38.2.-1.*.93.-1.*.57
// prop:38.2.-1.*.93.-1.*.58 prop:38.2.-1.*.93.-1.*.59
// prop:65.1.2.-1.*.93.-1.*.139 prop:38.2.-1.*.93.-1.*.141.-1.*
// prop:37.2.-1.*.93.-1.*.10 prop:38.2.-1.*.93.-1.*.16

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
  'PE: anemoi 1.1.141.3 child-list dispatcher, lookup/resize and object table',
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
    // 1.1.141.3 child lookup: signed id check + 0x160c record stride.
    assert.equal(byte(0x55cea3), 0x78, 'lookup js negative id');
    assert.equal(u32(0x55cec2), 0x160c, 'child record stride 0x160c');
    // Stage dispatcher jump table and case 93 child-vector call.
    const table = u32(0x559479);
    assert.equal(table, 0x55ca08);
    const slots = new Map([
      [51, 0x55a2bc],
      [54, 0x5596ce],
      [64, 0x55a2e1],
      [67, 0x55a478],
      [68, 0x55a49d],
      [70, 0x55a50c],
      [71, 0x55a531],
      [72, 0x55a67e],
      [75, 0x55a712],
      [76, 0x55a737],
      [91, 0x55a85f],
      [97, 0x55c50a],
      [106, 0x55a57b],
      [108, 0x55a5c5],
      [112, 0x55a32b],
      [113, 0x55a350],
      [115, 0x55c371],
      [116, 0x55b259],
      [120, 0x55b3ec],
      [121, 0x55b3ec],
      [132, 0x55af3e],
      [133, 0x55bd36],
      [134, 0x55bd5d],
      [135, 0x55bb82],
      [137, 0x55c278],
      [140, 0x55a6a3],
      [141, 0x559e7c],
      [142, 0x55c30b],
      [158, 0x559829],
      [159, 0x559927],
      [160, 0x559c8e],
    ]);
    for (const [id, target] of slots) assert.equal(u32(table + id * 4), target, 'JT[' + id + ']');
    assert.equal(u32(0x55c8ba), 0x13a0, 'case 93 child vector +0x13a0');
    assert.equal(callTarget(0x55c8be), 0x559200, 'case 93 objectlist call');
  },
);

test(
  'PE: SSR 1.1.134.0 child-list dispatcher uses 0x15fc records and 0x558160 lookup',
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
    const slots = new Map([
      [51, 0x556173],
      [54, 0x5556b7],
      [64, 0x556194],
      [67, 0x5562ff],
      [68, 0x556320],
      [70, 0x556383],
      [71, 0x5563a4],
      [72, 0x5564cd],
      [75, 0x556551],
      [76, 0x556572],
      [91, 0x55667a],
      [97, 0x557a56],
      [106, 0x5563e6],
      [108, 0x556428],
      [112, 0x5561d6],
      [113, 0x5561f7],
      [115, 0x557930],
      [116, 0x556f16],
      [120, 0x557091],
      [121, 0x557091],
      [132, 0x556c3d],
      [133, 0x55752d],
      [134, 0x55754e],
      [135, 0x557472],
      [137, 0x557889],
      [140, 0x5564ee],
      [141, 0x555dab],
      [142, 0x5578d2],
      [158, 0x5557f4],
      [159, 0x5558da],
      [160, 0x555bed],
    ]);
    for (const [id, target] of slots) assert.equal(u32(table + id * 4), target, 'JT[' + id + ']');
  },
);

// --- Deterministic synthetic player state --------------------------------

function makeState() {
  const calls = [];
  const dirty = [];
  const delays = [];
  const clock = {now: 10_000};
  const movies = [];
  const numberCalls = [];
  const thumbCalls = [];
  const mk = (name, extra = {}) => ({...emptyDrawObject(), name, visible: true, ...extra});

  const front = new Map();
  const back = new Map();
  const system = new Map();
  const frontRoot = mk('front-root', {
    x: 10,
    y: 20,
    transparency: 200,
    colorProps: {bright: 10, dark: 5, addR: 1, addG: 2, addB: 3},
    children: new Map([
      [
        2,
        mk('front-child', {
          x: 5,
          y: 6,
          transparency: 180,
          colorProps: {bright: 20, dark: 10, addR: 10, addG: 20, addB: 30},
        }),
      ],
      [4, mk('front-child-4')],
    ]),
  });
  const backRoot = mk('back-root', {
    children: new Map([
      [
        2,
        mk('back-child', {
          x: 5,
          y: 6,
          positionOffsets: {x: [10, 20], y: [30]},
        }),
      ],
    ]),
  });
  const excallRoot = mk('excall-root', {
    children: new Map([[2, mk('excall-child', {x: 5, y: 6})]]),
  });
  front.set(5, frontRoot);
  back.set(5, backRoot);
  system.set(5, excallRoot);

  const state = {
    game: {config: new Map([['OBJECT.CNT', '64']]), saveKey: 'sp-child-d1'},
    objects: [front, back],
    messageObjects: new Map(),
    backMessageObjects: new Map(),
    messageFaces: new Map(),
    messageButtonOffsets: new Map(),
    systemObjects: system,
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
    groupProps: new Map(),
    stageProperties: new Map(),
    castAnchors: new Map(),
    namaeValues: new Map(),
    namaeAliases: new Map(),
    system: new Map(),
    galleryFlags: new Map(),
    unhandledProperties: new Map(),
    readFlags: new Map(),
    markObjectsDirty: (path) => dirty.push([...path]),
    clearObjectFrameActions: (path) => {
      calls.push(['clearObjectFrameActions', [...path]]);
      const prefix = path.join('.') + '.';
      for (const key of [...state.frameActions.keys()]) {
        if (key.startsWith(prefix)) state.frameActions.delete(key);
      }
    },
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
      objectGraphic: async (name, pattern) => ({
        image: {},
        width: 100 + pattern,
        height: 50 + pattern,
        x: 0,
        y: 0,
        centerX: 0,
        centerY: 0,
      }),
      graphicCutCount: async () => 4,
      graphicPixelChannel: () => 9,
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
        return {
          image: {},
          width: 8,
          height: 8,
          x: 0,
          y: 0,
          centerX: 0,
          centerY: 0,
        };
      },
      numberedLooseGraphic: async () => undefined,
      savedThumbnail: async (url) => {
        thumbCalls.push(url);
        return {image: {}, width: 160, height: 90, x: 0, y: 0, centerX: 0, centerY: 0};
      },
      openMovie: async (name, loop) => {
        const movie = {
          name,
          loop,
          playing: false,
          closed: 0,
          played: 0,
          seeked: undefined,
          rawTime: 0,
          duration: 0,
          active: true,
          play() {
            this.playing = true;
            this.played++;
          },
          pause() {
            this.playing = false;
          },
          close() {
            this.closed++;
            this.playing = false;
          },
          seek(value) {
            this.seeked = value;
          },
        };
        movies.push(movie);
        return movie;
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
  const frontChild = frontRoot.children.get(2);
  const backChild = backRoot.children.get(2);
  const excallChild = excallRoot.children.get(2);
  return {
    state,
    cmd,
    prop,
    calls,
    dirty,
    delays,
    clock,
    movies,
    numberCalls,
    thumbCalls,
    frontRoot,
    backRoot,
    excallRoot,
    frontChild,
    backChild,
    excallChild,
  };
}

// --- Front child intEvent .7 / .3 / turn and clip channels ---------------

test('front child intEvents: 72.7/72.3, 75.7/75.3/75.9, 67/68.7, 70/71.7, 76.0, 51/64, 106/108.7, 91.2', async () => {
  const {cmd, frontChild, frontRoot} = makeState();
  const child = frontChild;

  // 72.7 tr_eve.set_real: raw target/from/duration/delay/easing; 72.3 ends.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 72, 7], [120.9, 500, 25, 1, 200]), 0);
  assert.equal(child.transparency, 120);
  assert.deepEqual(child.opacity, [120, 500, 25, 1, 200]);
  const trEv = child.intEvents.get('ch:72');
  assert.deepEqual(
    [trEv.mode, trEv.from, trEv.target, trEv.duration, trEv.delay, trEv.easing, trEv.anchored],
    [0, 200, 120, 500, 25, 1, true],
  );
  assert.equal(trEv.endAt, 10_525);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 72, 3]), 0);
  assert.equal(child.intEvents.has('ch:72'), false);
  assert.equal(child.opacity, undefined);
  assert.equal(child.transparency, 120, 'end preserves settled transparency');

  // 75.7 bright set_real then 75.3 end; 75.9 turn_real keeps base bright.
  assert.equal(child.colorProps.bright, 20);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 75, 7], [130.9, 400, 10, 2]), 0);
  assert.equal(child.colorProps.bright, 130);
  assert.deepEqual(
    ['mode', 'from', 'target', 'duration', 'delay', 'easing', 'anchored'].map((k) => {
      const ev = child.intEvents.get('ch:75');
      return k === 'anchored' ? ev.anchored : ev[k];
    }),
    [0, 20, 130, 400, 10, 2, true],
  );
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 75, 3]), 0);
  assert.equal(child.intEvents.has('ch:75'), false);
  assert.equal(child.colorProps.bright, 130);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 75, 9], [10, 90, 300, 5, 1]), 0);
  assert.equal(child.colorProps.bright, 130, 'turn preserves base bright');
  const brightTurn = child.intEvents.get('ch:75');
  assert.deepEqual(
    [brightTurn.mode, brightTurn.from, brightTurn.target, brightTurn.duration, brightTurn.delay],
    [2, 10, 90, 300, 5],
  );
  assert.equal(brightTurn.easing, 1);
  assert.equal(brightTurn.anchored, true);
  assert.equal(brightTurn.endAt, Infinity);

  // 91.2 all_eve.check sees the running child turn but not the root/sibling.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 91, 2]), 1);
  assert.equal(await cmd([38, 2, -1, 5, 91, 2]), 0, 'root has no event');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 75, 3]), 0);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 91, 2]), 0);

  // 68.7 / 67.7 scale_y/scale_x set_real with explicit start values.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 68, 7], [750, 600, 15, 1, 900]), 0);
  assert.deepEqual(child.scale, [1000, 750]);
  assert.equal(child.scaleEvents.y.time.duration, 600);
  assert.deepEqual(
    [child.intEvents.get('ch:68').from, child.intEvents.get('ch:68').target],
    [900, 750],
  );
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 67, 7], [1250, 500, 0, 0]), 0);
  assert.deepEqual(child.scale, [1250, 750]);
  assert.equal(child.scaleEvents.x.time.duration, 500);
  assert.deepEqual(
    [child.intEvents.get('ch:67').from, child.intEvents.get('ch:67').target],
    [1000, 1250],
  );
  assert.equal(child.intEvents.get('ch:67').anchored, true);

  // 70.7 rotate_y and 71.7 rotate_z set_real.
  child.rotateY = 7;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 70, 7], [40, 200, 0, 1]), 0);
  assert.equal(child.rotateY, 40);
  assert.equal(child.intEvents.get('ch:70').from, 7);
  assert.equal(child.intEvents.get('ch:70').easing, 1);
  child.rotateZ = 11;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 71, 7], [50, 300, 5, 2, 3]), 0);
  assert.equal(child.rotateZ, 50);
  assert.deepEqual(
    [child.intEvents.get('ch:71').from, child.intEvents.get('ch:71').target],
    [3, 50],
  );
  assert.equal(child.intEvents.get('ch:71').easing, 2);

  // 76.0 dark set preserves the sibling channel and root.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 76, 0], [77, 1000, 0, 0]), 0);
  assert.equal(child.colorProps.dark, 77);
  assert.equal(child.intEvents.get('ch:76').from, 10);
  assert.equal(child.intEvents.get('ch:76').target, 77);
  assert.equal(frontRoot.colorProps.dark, 5);

  // 106.7 / 108.7 dst_clip_top/bottom set_real on clip[2]/clip[4].
  child.clip = [1, 0, 0, 0, 0];
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 106, 7], [55, 1000, 0, 0]), 0);
  assert.equal(child.clip[2], 55);
  assert.equal(child.intEvents.get('dstClip:1').from, 0);
  assert.equal(child.intEvents.get('dstClip:1').target, 55);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 108, 7], [66, 1000, 0, 0]), 0);
  assert.equal(child.clip[4], 66);
  assert.equal(child.intEvents.get('dstClip:3').from, 0);
  assert.equal(child.intEvents.get('dstClip:3').target, 66);

  // 51.7 x set_real mirrors into positionEvents; 51.2 turn preserves base x
  // and clears the one-shot mirror. 64.2 turn preserves base y and mirror.
  child.x = 50;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 51, 7], [90, 1000, 0, 0]), 0);
  assert.equal(child.x, 90);
  assert.equal(child.positionEvents.x.from, 50);
  assert.equal(child.positionEvents.x.anchored, true);
  assert.equal(child.intEvents.get('ch:51').from, 50);
  assert.equal(child.intEvents.get('ch:51').target, 90);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 51, 2], [0, 80, 1000, 0, 0]), 0);
  assert.equal(child.x, 90, 'turn preserves base x');
  assert.equal(child.positionEvents.x, undefined, 'turn clears DOM x mirror');
  const xTurn = child.intEvents.get('ch:51');
  assert.deepEqual([xTurn.mode, xTurn.from, xTurn.target], [2, 0, 80]);
  assert.equal(xTurn.anchored, true);
  child.positionEvents = {y: {from: 0, started: 0, time: {duration: 10}}};
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 64, 2], [0, 80, 1000, 0, 0]), 0);
  assert.equal(child.y, 6, 'turn preserves base y');
  assert.equal(child.positionEvents.y, undefined, 'turn clears DOM y mirror');
  const yTurn = child.intEvents.get('ch:64');
  assert.deepEqual([yTurn.mode, yTurn.from, yTurn.target], [2, 0, 80]);
  assert.equal(yTurn.anchored, true);
});

// --- Front child rep slots, movies, thumbnail, button and string ---------

test('front child 141.2/140.-1.*.7/112.-1.*.7 rep slots, 116/120/121/137/142 movie, 97/135', async () => {
  const {cmd, state, frontChild, calls, movies, thumbCalls} = makeState();
  const child = frontChild;

  // Shared tr_rep vector: 141.2 resize -> 140.-1.1.7 stores base + event;
  // shrink destroys trailing slot/event and gates slot access.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 141, 2], [2]), 0);
  assert.deepEqual(child.trOffsets, [255, 255]);
  assert.equal(child.offsetEventCounts.tr, 2);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 140, -1, 1, 7], [88, 1000, 0, 1]), 0);
  assert.equal(child.trOffsets[1], 88);
  const trEv = child.intEvents.get('tr_rep:1');
  assert.deepEqual(
    [trEv.mode, trEv.from, trEv.target, trEv.easing, trEv.anchored],
    [0, 255, 88, 1, true],
  );
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 91, 2]), 1, '140 slot event is active');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 140, -1, 5, 7], [1, 100, 0, 0]), 0);
  assert.equal(child.intEvents.has('tr_rep:5'), false, 'slot beyond resized count no-ops');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 141, 2], [1]), 0);
  assert.deepEqual(child.trOffsets, [255]);
  assert.equal(child.intEvents.has('tr_rep:1'), false, 'tr_rep shrink destroys slot event');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 91, 2]), 0);
  // An unresized child pads missing tr_rep_eve slots with the 255 default.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 4, 140, -1, 1, 7], [66, 1000, 0, 0]), 0);
  const padChild = state.objects[0].get(5).children.get(4);
  assert.deepEqual(padChild.trOffsets, [255, 66]);
  assert.equal(padChild.intEvents.get('tr_rep:1').from, 255);

  // 112.-1.*.7 x_rep_eve set_real on front child: base offset + anchored event.
  child.positionOffsets = {x: [30]};
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 112, -1, 0, 7], [88, 1000, 10, 2, 5]), 0);
  assert.equal(child.positionOffsets.x[0], 88);
  const xEv = child.offsetEvents.x.get(0);
  assert.deepEqual([xEv.from, xEv.started, xEv.anchored], [5, 10_000, true]);
  assert.equal(xEv.time.duration, 1000);
  assert.equal(xEv.time.delay, 10);
  assert.equal(xEv.time.easing, eventEasing(2));

  // 120 create_movie (setup) then 121 create_movie_loop replaces the slot
  // and releases the prior playback; 137 seek + 142 wait_key auto-frees.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 120], ['one.mpg', 1, 3, 4]), 0);
  const movieChild1 = state.objects[0].get(5).children.get(2);
  const movie1 = movieChild1.movie;
  assert.equal(movieChild1.type, 9);
  assert.equal(movie1.loop, false);
  assert.equal(movie1.played, 1);
  assert.equal(movie1.closed, 0);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 121], ['loop.mpg', 1, 7, 8]), 0);
  const movieChild2 = state.objects[0].get(5).children.get(2);
  const movie2 = movieChild2.movie;
  assert.notEqual(movie2, movie1);
  assert.equal(movie2.loop, true);
  assert.equal(movieChild2.movieMeta.loop, true);
  assert.equal(movieChild2.movieMeta.autoFree, true);
  assert.equal(movieChild2.movieMeta.realTime, true);
  assert.equal(movieChild2.movieMeta.readyOnly, false);
  assert.deepEqual([movieChild2.x, movieChild2.y, movieChild2.visible], [7, 8, true]);
  assert.equal(movie1.closed, 1, 'replaced child movie closed by release sweep');
  assert.equal(movie2.played, 1);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 137], [77]), 0);
  assert.equal(movie2.seeked, 77);
  state.waitMovieResult = 1;
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 142]), 1);
  assert.ok(
    calls.some((c) => c[0] === 'waitObjectMovie' && c[1] === 'loop.mpg' && c[2] === true),
    'movie_wait_key passes skippable=true',
  );
  assert.equal(state.objects[0].get(5).children.has(2), false, 'auto_free drops the child slot');
  assert.equal(movie2.closed, 1, 'auto_free released the playback');
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 142]), 0, 'missing child movie waits 0');

  // 116 create_thumbnail rebuilds child slot from the save-slot thumbnail.
  state.frameActions.set('38.2.-1.5.93.-1.2.52', {path: [38, 2, -1, 5, 93, -1, 2, 52]});
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 116], [3, 1, 30, 40]), 0);
  const thumb = state.objects[0].get(5).children.get(2);
  assert.equal(thumb.type, 10);
  assert.equal(thumb.frames.length, 1);
  assert.equal(thumb.frames[0].width, 160);
  assert.deepEqual([thumb.x, thumb.y, thumb.visible], [30, 40, true]);
  assert.deepEqual(thumbCalls, ['thumb-3']);
  assert.equal(state.frameActions.has('38.2.-1.5.93.-1.2.52'), false);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 116], [9, 0, 11, 12]), 0);
  const thumbMissing = state.objects[0].get(5).children.get(2);
  assert.equal(thumbMissing.type, 10);
  assert.deepEqual(thumbMissing.frames, []);
  assert.deepEqual([thumbMissing.x, thumbMissing.y, thumbMissing.visible], [11, 12, false]);

  // 97 button disable on child state.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 97]), 0);
  const disabled = state.objects[0].get(5).children.get(2);
  assert.equal(disabled.buttonState, 'disable');
  assert.equal(disabled.disabled, true);
  assert.equal(state.objects[0].get(5).disabled, undefined);

  // 39 create_string (setup) then 135 get_string reads the child text only.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 39], ['child-text', 1, 1, 2]), 0);
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 135]), 'child-text');
  assert.equal(await cmd([38, 2, -1, 5, 135]), '', 'root has no text');
});

// --- Back child resizes/turns/events and GAN commands --------------------

test('back child 51.2, 112.1/113.1 resize, 112/113.-1.*.2 turns and 16777216/16777217 GAN', async () => {
  const {cmd, backChild, backRoot, clock} = makeState();
  const child = backChild;

  // 112.-1.*.2 / 113.-1.*.2 turn events (mode 2 alternate), unanchored.
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 112, -1, 0, 2], [10, 90, 200, 5, 1]), 0);
  const xTurn = child.offsetEvents.x.get(0);
  assert.deepEqual(
    [xTurn.from, xTurn.to, xTurn.started, xTurn.anchored],
    [10, 90, 10_000, undefined],
  );
  assert.deepEqual(
    [xTurn.time.duration, xTurn.time.delay, xTurn.time.iterations, xTurn.time.direction],
    [200, 5, Infinity, 'alternate'],
  );
  assert.equal(xTurn.time.easing, eventEasing(1));
  assert.equal(child.positionOffsets.x[0], 10, 'loop/turn does not overwrite base offset');
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 113, -1, 0, 2], [20, 80, 300, 0, 2]), 0);
  const yTurn = child.offsetEvents.y.get(0);
  assert.deepEqual([yTurn.from, yTurn.to, yTurn.anchored], [20, 80, undefined]);
  assert.equal(yTurn.time.direction, 'alternate');
  assert.equal(yTurn.time.easing, eventEasing(2));
  assert.equal(child.positionOffsets.y[0], 30);

  // 112.1 / 113.1 resize gates later slot operations and purges tail events.
  child.offsetEvents.x.set(2, {from: 0, started: 0, time: {duration: 10}});
  child.offsetEvents.y.set(1, {from: 0, started: 0, time: {duration: 10}});
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 112, 1], [2]), 0);
  assert.equal(child.offsetEventCounts.x, 2);
  assert.equal(child.offsetEvents.x.has(0), true);
  assert.equal(child.offsetEvents.x.has(2), false, '112.1 shrink purges slot 2');
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 112, -1, 2, 0], [99, 100, 0, 0]), 0);
  assert.equal(child.offsetEvents.x.has(2), false, 'slot beyond resized count no-ops');
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 113, 1], [1]), 0);
  assert.equal(child.offsetEventCounts.y, 1);
  assert.equal(child.offsetEvents.y.has(0), true);
  assert.equal(child.offsetEvents.y.has(1), false, '113.1 shrink purges slot 1');
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 113, -1, 1, 0], [99, 100, 0, 0]), 0);
  assert.equal(child.offsetEvents.y.has(1), false);

  // 51.2 x turn on the back child: base x preserved, unanchored event.
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 51, 2], [0, 80, 1000, 0, 0]), 0);
  assert.equal(child.x, 5);
  const backXTurn = child.intEvents.get('ch:51');
  assert.deepEqual([backXTurn.mode, backXTurn.from, backXTurn.target], [2, 0, 80]);
  assert.equal(backXTurn.anchored, undefined);
  assert.equal(child.positionEvents, undefined);

  // 16777216 load_gan and 16777217 start_gan on back child (game clock).
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 16777216], ['child.gan']), 0);
  assert.deepEqual(child.gan, {file: 'child.gan'});
  assert.equal(backRoot.gan, undefined);
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 16777217], [3, 1]), 0);
  assert.equal(child.gan.file, 'child.gan', 'start_gan keeps the loaded file');
  assert.deepEqual(
    [child.gan.sequence, child.gan.loop, child.gan.real, child.gan.started],
    [3, true, false, clock.now],
  );
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 16777217]), 0);
  assert.deepEqual([child.gan.sequence, child.gan.loop], [0, true], 'no-arg loop preset');
  assert.equal(await cmd([37, 2, -1, 5, 93, -1, 2, 16777217], [5, 0, 1]), 0);
  assert.deepEqual([child.gan.sequence, child.gan.loop, child.gan.real], [5, false, true]);
});

// --- EXCALL front child chains -------------------------------------------

test('EXCALL child 65.1.2: 120, 159, 132/133/134, 67.0/67.4, 51.4, 64.0 and 54.2', async () => {
  const {cmd, state, excallChild, numberCalls, delays, movies} = makeState();
  let child = excallChild;
  const parent = state.systemObjects.get(5);

  // 120 create_movie on the EXCALL child.
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 120], ['ex.mpg', 1, 7, 8]), 0);
  child = parent.children.get(2);
  assert.equal(child.type, 9);
  assert.equal(child.name, 'ex.mpg');
  assert.deepEqual([child.x, child.y, child.visible], [7, 8, true]);
  assert.deepEqual(
    [
      child.movieMeta.loop,
      child.movieMeta.autoFree,
      child.movieMeta.realTime,
      child.movieMeta.readyOnly,
    ],
    [false, true, true, false],
  );
  assert.equal(movies[0].played, 1);
  assert.equal(parent.children.has(2), true);
  assert.equal(state.objects[0].get(5).children.get(2).type, undefined);

  // 159 set_center_rep on the EXCALL child (optional centerRepZ).
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 159], [30, -10]), 0);
  assert.deepEqual(child.centerRep, [30, -10]);
  assert.equal(child.centerRepZ, undefined);
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 159], [30, -10, 9]), 0);
  assert.equal(child.centerRepZ, 9);
  assert.equal(parent.centerRep, undefined);

  // 132 create_number, 133 set_number, 134 set_number_param on EXCALL child.
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 132], ['digits', 1, 5, 6]), 0);
  child = parent.children.get(2);
  assert.equal(child.type, 5);
  assert.equal(child.name, 'digits');
  assert.deepEqual([child.x, child.y, child.visible, child.frames.length], [5, 6, true, 1]);
  assert.deepEqual(child.number, {
    value: 0,
    ketaMax: 0,
    dispZero: 0,
    dispSign: 0,
    tumeruSign: 0,
    spaceMod: 0,
    space: 0,
  });
  assert.equal(numberCalls.length, 1);
  assert.equal(numberCalls[0][0], 'digits');
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 133], [42]), 0);
  assert.equal(child.number.value, 42);
  assert.equal(numberCalls.length, 2);
  assert.equal(numberCalls[1][1].value, 42);
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 133], [42]), 0);
  assert.equal(numberCalls.length, 2, 'unchanged value skips number rebuild');
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 134], [3, 1, 0, 0, 0, 1]), 0);
  assert.deepEqual([child.number.ketaMax, child.number.dispZero, child.number.space], [3, 1, 1]);
  assert.equal(numberCalls.length, 3);
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 134], [3, 1, 0, 0, 0, 1]), 0);
  assert.equal(numberCalls.length, 3, 'unchanged params skip rebuild');
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 134], [4, 1, 0, 0, 0, 1]), 0);
  assert.equal(numberCalls.length, 4);
  assert.equal(child.number.ketaMax, 4);

  // 67.0 scale_x set then 67.4 wait on EXCALL child (real-stage clock).
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 67, 0], [1500, 1000, 0, 0]), 0);
  assert.deepEqual(child.scale, [1500, 1000]);
  assert.equal(child.scaleEvents.x.from, 1000);
  assert.equal(child.intEvents.get('ch:67').anchored, true);
  const delaysBefore67 = delays.length;
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 67, 4]), 0);
  assert.deepEqual(delays.slice(delaysBefore67), [[1000, false]]);
  assert.equal(child.intEvents.has('ch:67'), false);
  assert.equal(child.scaleEvents.x, undefined);
  assert.deepEqual(child.scale, [1500, 1000]);

  // 51.0 (setup) then 51.4 wait on EXCALL child clears horizontal motion.
  child.x = 5;
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 51, 0], [200, 500, 10, 1]), 0);
  assert.equal(child.x, 200);
  assert.equal(child.horizontalMotion.from, 5);
  assert.equal(child.intEvents.get('ch:51').anchored, true);
  const delaysBefore51 = delays.length;
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 51, 4]), 0);
  assert.deepEqual(delays.slice(delaysBefore51), [[510, false]]);
  assert.equal(child.intEvents.has('ch:51'), false);
  assert.equal(child.horizontalMotion, undefined);
  assert.equal(child.x, 200);

  // 64.0 y set on EXCALL child (anchored position event).
  child.y = 6;
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 64, 0], [60, 1000, 0, 0]), 0);
  assert.equal(child.y, 60);
  assert.equal(child.positionEvents.y.from, 6);
  assert.equal(child.intEvents.get('ch:64').target, 60);
  assert.equal(child.intEvents.get('ch:64').anchored, true);
  assert.equal(state.objects[0].get(5).children.get(2).y, 6, 'story child untouched');

  // 54.2 x_rep.resize on EXCALL child syncs the shared event count and
  // gates the 112 event-list slot form against the resized vector.
  child.positionOffsets = {x: [5, 6, 7], y: [8, 9]};
  child.offsetEvents = {
    x: new Map([
      [0, {from: 0, started: 0, time: {duration: 10}}],
      [2, {from: 0, started: 0, time: {duration: 10}}],
    ]),
  };
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 54, 2], [2]), 0);
  assert.deepEqual(child.positionOffsets.x, [5, 6]);
  assert.equal(child.offsetEventCounts.x, 2);
  assert.equal(child.offsetEvents.x.has(0), true);
  assert.equal(child.offsetEvents.x.has(2), false, '54.2 shrink purges slot 2 event');
  assert.equal(await cmd([65, 1, 2, -1, 5, 93, -1, 2, 112, -1, 2, 0], [99, 100, 0, 0]), 0);
  assert.equal(child.offsetEvents.x.has(2), false, '112 slot beyond 54.2 count no-ops');
});

// --- Child object properties --------------------------------------------

test('child properties: EXCALL 12/139, front 31/57/58/59/139/141/16, back 10', async () => {
  const {prop, cmd, dirty, frontChild, backChild, excallChild, frontRoot} = makeState();
  const beforeDirty = dirty.length;

  // prop:65.1.2.-1.*.93.-1.*.12 scale_x on EXCALL child.
  assert.equal(prop([65, 1, 2, -1, 5, 93, -1, 2, 12], 1200), 1200);
  assert.deepEqual(excallChild.scale, [1200, 1000]);
  assert.equal(prop([65, 1, 2, -1, 5, 93, -1, 2, 12]), 1200);

  // prop:65.1.2.-1.*.93.-1.*.139 click_disable on EXCALL child.
  assert.equal(prop([65, 1, 2, -1, 5, 93, -1, 2, 139], 1), 1);
  assert.equal(excallChild.clickDisable, true);
  assert.equal(prop([65, 1, 2, -1, 5, 93, -1, 2, 139], 0), 0);
  assert.equal(excallChild.clickDisable, false);
  assert.equal(frontChild.clickDisable, undefined);

  // prop:38.2.-1.*.93.-1.*.31 dark clamps [0,255].
  assert.equal(prop([38, 2, -1, 5, 93, -1, 2, 31], 300), 255);
  assert.equal(frontChild.colorProps.dark, 255);
  assert.equal(prop([38, 2, -1, 5, 93, -1, 2, 31], -7), 0);
  assert.equal(frontChild.colorProps.dark, 0);
  assert.equal(prop([38, 2, -1, 5, 93, -1, 2, 31]), 0);

  // prop:38.2.-1.*.93.-1.*.57/58/59 addR/addG/addB clamp independently.
  assert.equal(prop([38, 2, -1, 5, 93, -1, 2, 57], 260), 255);
  assert.equal(prop([38, 2, -1, 5, 93, -1, 2, 57], -5), 0);
  assert.equal(prop([38, 2, -1, 5, 93, -1, 2, 58], 300), 255);
  assert.equal(prop([38, 2, -1, 5, 93, -1, 2, 59], 44), 44);
  assert.deepEqual(
    [frontChild.colorProps.addR, frontChild.colorProps.addG, frontChild.colorProps.addB],
    [0, 255, 44],
  );
  assert.equal(frontRoot.colorProps.addR, 1, 'root color props untouched');

  // prop:38.2.-1.*.93.-1.*.139 click_disable on front child.
  assert.equal(prop([38, 2, -1, 5, 93, -1, 2, 139], 1), 1);
  assert.equal(frontChild.clickDisable, true);
  assert.equal(prop([38, 2, -1, 5, 93, -1, 2, 139], 0), 0);
  assert.equal(frontChild.clickDisable, false);

  // prop:38.2.-1.*.93.-1.*.141.-1.* tr_rep element property gated by
  // shared count from 141.2 resize; out-of-range writes do not expand.
  assert.equal(await cmd([38, 2, -1, 5, 93, -1, 2, 141, 2], [2]), 0);
  assert.equal(frontChild.trOffsets.length, 2);
  const trProp = (idx, value) => prop([38, 2, -1, 5, 93, -1, 2, 141, -1, idx], value);
  assert.equal(trProp(1), 255);
  assert.equal(trProp(1, 99), 99);
  assert.deepEqual(frontChild.trOffsets, [255, 99]);
  assert.equal(trProp(3, 123), 0);
  assert.equal(frontChild.trOffsets.length, 2, 'out-of-range tr_rep write rejected');

  // prop:37.2.-1.*.93.-1.*.10 center_rep_y on back child preserves x.
  assert.equal(prop([37, 2, -1, 5, 93, -1, 2, 10], 77), 77);
  assert.deepEqual(backChild.centerRep, [0, 77]);
  assert.equal(prop([37, 2, -1, 5, 93, -1, 2, 10]), 77);
  assert.equal(prop([37, 2, -1, 5, 93, -1, 2, 10], 88), 88);
  assert.deepEqual(backChild.centerRep, [0, 88]);
  assert.equal(frontChild.centerRep, undefined);

  // prop:38.2.-1.*.93.-1.*.16 rotate_y on front child.
  assert.equal(prop([38, 2, -1, 5, 93, -1, 2, 16], 33), 33);
  assert.equal(frontChild.rotateY, 33);
  assert.equal(prop([38, 2, -1, 5, 93, -1, 2, 16], -5), -5);
  assert.equal(frontChild.rotateY, -5);
  assert.equal(frontChild.rotateX, undefined);
  assert.equal(frontChild.rotateZ, undefined);
  assert.equal(prop([38, 2, -1, 5, 93, -1, 2, 16]), -5);

  const dirtyPaths = dirty.slice(beforeDirty).map((p) => p.join('.'));
  for (const path of [
    '38.2.-1.5.93.-1.2.31',
    '38.2.-1.5.93.-1.2.57',
    '38.2.-1.5.93.-1.2.58',
    '38.2.-1.5.93.-1.2.59',
    '38.2.-1.5.93.-1.2.141.-1.1',
    '38.2.-1.5.93.-1.2.16',
    '37.2.-1.5.93.-1.2.10',
  ]) {
    assert.ok(dirtyPaths.includes(path), 'dirty path ' + path);
  }
});
