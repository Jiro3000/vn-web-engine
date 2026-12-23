import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {SiglusOmvPlayback} from '../dist/video/siglus-omv-playback.js';
import {serializeDrawObject} from '../dist/engines/siglus/object-events.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {
  canonicalizeDeep,
  classifyDiffs,
  collectWeatherParam14,
  corpusRunPassed,
  diffDeep,
  normalizeSaveBlob,
  runCorpusEquivalence,
  snapshotDeepState,
} from '../tools/siglus-save-equivalence-fuzzer.mjs';
import {resolveGameDataDir} from './helpers/siglus-headless-boot.mjs';

/**
 * Save-equivalence harness: deep-state normalizer + synthetic stress scenes
 * + cross-boot reload equivalence over the real corpus.
 *
 * The synthetic half drives a full-field stress player (every DrawObject
 * channel, worlds, frame actions with counters, EXCALL/modal actions,
 * scene/system counters, quakes, weather, buttons, movies, backlog ring)
 * through captureSave -> JSON -> restoreSave into a BRAND-NEW player and
 * compares the complete deep snapshot (tools/siglus-save-equivalence-
 * fuzzer.mjs) at frozen instants, including after K clock-advancement
 * steps. The corpus half boots each mounted game, saves at page N, reloads
 * into a brand-new player through the real loadSave throw path, advances K
 * pages with deterministic clicks/scripted choices, and diffs against the
 * uninterrupted run. No browser is launched.
 *
 * Native ground truth (SiglusEngine 1.1.141.3 anemoi, sha256 pinned below;
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`): object save
 * loop 0x600ca0 (USE gate cmp [eax+8*esi+0x22420],0 at 0x600cc9, SAVE gate
 * +0x22421 at 0x600cd3) calls serializer 0x5f67e0 at 0x600ce8; load loop
 * 0x600d10 calls loader 0x5f8900 at 0x600d58 — the serializer copies whole
 * event blocks verbatim, so weather/button/mask/movie fields must survive
 * JSON. Story frame actions save via 0x5d0130 (call at 0x665967) and load
 * via 0x5d0250 (call at 0x666e9f); EXCALL (65.*) and modal actions stay
 * outside the story slot. The intEvent evaluator 0x5d3d40 expires only
 * mode 0 (latch -1 at 0x5d3d70). The backlog recorder gate is
 * `cmp [edi+0x14840],0` / `jle 0x65aa7e` at 0x65a905/0x65a90c
 * (MESSAGE_BACK_SAVE.CNT slice).
 *
 * Corpus boots are skipped under the mutation runner
 * (SIGLUS_MUTATION_RUN=1, set by tools/siglus-mutate.mjs): per-mutant
 * budgets cannot afford eight game boots, exactly as the multi-game
 * equivalence suite stays out of the fast mutation list. The synthetic
 * stress tests always run and kill the save/restore mutants.
 */

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url), 'utf8'),
);
const anemoi = corpus.binaries.find((b) => b.id === 'anemoi');
const anemoiExe = process.env.SIGLUS_ANEMOI_EXE ?? anemoi.exePath;
const MUTATION_RUN = process.env.SIGLUS_MUTATION_RUN === '1';

const T0 = 10000;

function freezeNow(t, start = T0) {
  let now = start;
  t.mock.method(performance, 'now', () => now);
  return {
    set: (v) => {
      now = v;
    },
  };
}

function stubMovies(t) {
  const calls = [];
  t.mock.method(SiglusOmvPlayback, 'open', async (_source, _signal, loop) => ({
    loop: Boolean(loop),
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

const json = (v) => JSON.parse(JSON.stringify(v));
const paths = (diffs) => diffs.map((d) => d.path);

/** One object with every serializable channel live at mid-animation. */
function stressObject(overrides = {}) {
  return {
    type: 1,
    name: 'hero',
    frames: [],
    x: 1,
    y: 2,
    z: 3,
    visible: true,
    layer: 4,
    order: 5,
    world: 2,
    transparency: 200,
    trOffsets: [1, -2],
    flags: [0, 1, 0],
    pattern: 0,
    scale: [150, 160],
    scaleZ: 170,
    scaleEvents: {
      x: {from: 100, started: T0 - 25, time: {duration: 80, delay: 0, iterations: Infinity}},
    },
    rotateX: 10,
    rotateY: 20,
    rotateZ: 30,
    center: [11, 12],
    centerZ: 13,
    centerRep: [14, 15],
    centerRepZ: 16,
    colorProps: {
      bright: 10,
      dark: 20,
      mono: 30,
      reverse: 1,
      colorR: 40,
      colorG: 50,
      colorB: 60,
      colorRate: 70,
      addR: 1,
      addG: 2,
      addB: 3,
    },
    mask: 3,
    blend: 2,
    tonecurveNo: 1,
    wipeCopy: true,
    wipeErase: true,
    clickDisable: true,
    fogUse: true,
    culling: true,
    alphaTest3d: true,
    alphaBlend3d: true,
    lightNo: 2,
    childSortType: 1,
    emoteRepX: 21,
    emoteRepY: 22,
    emote: {
      arg0: 1,
      arg1: 2,
      named0: 3,
      named1: 4,
      slots: [{name: 's1', value: 9}],
    },
    positionEvents: {
      x: {from: 10, started: T0 - 30, time: {duration: 100, delay: 0, iterations: Infinity}},
      y: {from: 5, started: T0 - 40, time: {duration: 1000, delay: 0}},
    },
    positionOffsets: {x: [1, 2], y: [3], z: [4, 5, 6]},
    offsetEventCounts: {x: 2, y: 1},
    frameActionChannelCount: 7,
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
    patternCycle: {count: 4, duration: 100, started: T0 - 35},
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
        'tr',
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
    button: {
      id: 8,
      group: 910,
      groupNo: 1,
      actionNo: 2,
      seNo: 3,
      buttonCall: {scene: 'main', command: 'cb'},
    },
    buttonCall: {scene: 'main', command: 'topcb'},
    buttonState: 'select',
    disabled: true,
    pushKeep: 1,
    alphaTest: 128,
    renderFlags: 5,
    clip: [0, 0, 10, 20, 1],
    sourceClipEnabled: true,
    sourceClipBounds: [1, 2, 30, 40],
    weather: {mode: 1, params: {0: 100, 5: -200, 14: 12345}, started: T0 - 90},
    gan: {file: 'a.gan', sequence: 2, loop: true, real: true, elapsed: 40, started: T0 - 15},
    childCount: 3,
    children: new Map([
      [
        0,
        {
          type: 1,
          name: 'clip',
          frames: [],
          x: 7,
          y: 8,
          visible: true,
          pattern: 0,
          transparency: 255,
          movieMeta: {loop: false, autoFree: false, readyOnly: false},
          movie: {rawTime: 820, playing: true},
          positionEvents: {
            x: {from: 1, started: T0 - 12, time: {duration: 90, delay: 0, iterations: Infinity}},
          },
          children: new Map([
            [
              0,
              {
                type: 1,
                name: 'grandchild',
                frames: [],
                x: 1,
                y: 1,
                visible: true,
                pattern: 0,
                transparency: 255,
              },
            ],
          ]),
        },
      ],
      [
        1,
        {
          type: 2,
          name: 'rectobj',
          frames: [],
          x: 0,
          y: 0,
          visible: true,
          pattern: 0,
          transparency: 255,
          rect: {left: 1, top: 2, right: 11, bottom: 12, r: 3, g: 4, b: 5, a: 6},
        },
      ],
      [
        2,
        {
          type: 6,
          name: 'numobj',
          frames: [],
          x: 0,
          y: 0,
          visible: true,
          pattern: 0,
          transparency: 255,
          number: {
            value: 42,
            ketaMax: 4,
            dispZero: 1,
            dispSign: 0,
            tumeruSign: 0,
            spaceMod: 0,
            space: 0,
          },
        },
      ],
    ]),
    ...overrides,
  };
}

/** Remove the documented load-reset sections for deep equivalence compares. */
function comparable(deep) {
  const c = json(deep);
  delete c.sceneCounters;
  delete c.quakes;
  delete c.historyPointsLive;
  delete c.transient;
  c.objects.excall = null;
  // Object 99 carries OBJECT.nnn.SAVE=0 and is excluded from every save
  // (native gate 0x600cc9), so the restored player legitimately lacks it.
  if (c.objects.front) c.objects.front = c.objects.front.filter(([id]) => id !== 99);
  if (c.frameActionsLive) {
    c.frameActionsLive = c.frameActionsLive.filter(
      ([k]) => !k.startsWith('65.') && !k.startsWith('modal:'),
    );
  }
  return c;
}

/** Full-field SiglusPlayer double (prototype delegates + own stubs). */
function makeStressPlayer() {
  const config = new Map([
    ['MESSAGE_BACK_SAVE.CNT', '3'],
    ['MSGBK.HISTORY_CNT', '4'],
    ['SAVE.CNT', '10'],
    ['QUICK_SAVE.CNT', '3'],
    ['END_SAVE.CNT', '1'],
  ]);
  const calls = {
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
    loadStageEffects: undefined,
    restoreBgm: undefined,
    restorePcm: undefined,
  };
  const checkpointData = {
    declaredListSizes: [['1', 100]],
    frames: [
      {
        scene: 'main',
        pc: 123,
        line: 9,
        stack: [1, 'x'],
        points: [2],
        locals: [
          ['83.0.-1.0', 7],
          ['83.1.-1.0', 'str'],
          ['127.0', 3],
        ],
        declarations: [[5, 10]],
        localListSizes: [[83, 4]],
        localListInitialSizes: [[83, 4]],
        callIntListSize: 6,
        callStrListSize: 7,
        references: [[0, [1, 2]]],
        pendingRetForm: 0,
      },
    ],
    globals: [
      ['1.0', 42],
      ['26.999', 7],
      ['31.0', 99],
      ['32.5', 1],
      ['34.0', 'hello'],
      ['106.1', 'cs'],
      ['125.2', 5],
      ['127.3', 9],
    ],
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
      pcmCheckpoint: () => [{channel: 0, file: 'se1', position: 10}],
      channelLevel: (c) => ({bgm: 200, voice: 210, se: 220, pcm: 230})[c] ?? 255,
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
      checkpoint: () => json(checkpointData),
      callScene: async () => {},
      frames: [{scene: 'main', line: 3, pc: 0}],
    },
    display: {
      stage: {style: {}},
      sceneCovered: true,
      quakes: new Map([
        ['screen', {duration: 800, infinite: false, hasDisplacement: true, kind: 'vec'}],
      ]),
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
      rectangle: (width, height, r, g, b, alpha, x, y) => ({width, height, r, g, b, alpha, x, y}),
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
      endEffect() {
        player.display.quakes.clear();
      },
      quakeCheck: () => (player.display.quakes.size ? 1 : 0),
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
        [1, stressObject()],
        [
          99,
          {
            type: 1,
            name: 'nosave',
            frames: [],
            x: 0,
            y: 0,
            visible: true,
            pattern: 0,
            transparency: 255,
          },
        ],
      ]),
      new Map([
        [
          2,
          {
            type: 1,
            name: 'back1',
            frames: [],
            x: 3,
            y: 4,
            visible: true,
            pattern: 0,
            transparency: 255,
            positionEvents: {
              x: {from: 7, started: T0 - 9999, savedElapsed: 20, time: {duration: 100, delay: 0}},
            },
            offsetEvents: {
              y: new Map([[2, {from: 3, started: T0 - 15, time: {duration: 500, delay: 0}}]]),
            },
            opacity: [200, 200, 0, 0, 0],
            opacityElapsed: 30,
            patternCycle: {count: 2, duration: 100, started: T0 - 7777, savedElapsed: 25},
          },
        ],
      ]),
    ],
    systemObjects: new Map([
      [
        7,
        {
          type: 1,
          name: 'sysbtn',
          frames: [],
          x: 0,
          y: 0,
          visible: true,
          pattern: 0,
          transparency: 255,
          button: {id: 1, group: 100001},
        },
      ],
    ]),
    excallAllocated: true,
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
                {
                  type: 1,
                  name: 'backbtn',
                  frames: [],
                  x: 0,
                  y: 0,
                  visible: true,
                  pattern: 0,
                  transparency: 255,
                },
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
                {
                  type: 1,
                  name: 'frontbtn',
                  frames: [],
                  x: 0,
                  y: 0,
                  visible: true,
                  pattern: 0,
                  transparency: 255,
                },
              ],
            ]),
          },
        ],
      ],
    ]),
    messageFaces: new Map([
      [
        0,
        new Map([
          [
            1,
            {
              type: 1,
              name: 'face1',
              frames: [],
              x: 0,
              y: 0,
              visible: true,
              pattern: 0,
              transparency: 255,
              text: {value: 'f', size: 12, bold: false, shadow: 0},
            },
          ],
        ]),
      ],
    ]),
    messageObjects: new Map([
      [
        0,
        new Map([
          [
            2,
            {
              type: 1,
              name: 'mobj',
              frames: [],
              x: 0,
              y: 0,
              visible: true,
              pattern: 0,
              transparency: 255,
            },
          ],
        ]),
      ],
    ]),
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
    sceneCounters: new Map([
      [3, {start: T0 - 500, from: 7, range: {to: 100, duration: 1000, loop: true}}],
      [4, {start: T0 - 300, from: 2, pausedAt: T0 - 100}],
    ]),
    systemCounters: new Map([[2, {start: T0 - 10, from: 0}]]),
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
    messagePointerAction: {channel: 1, scene: 'main', command: 'ptr'},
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
    options: new Map(),
    autoEnabled: false,
    sceneCovered: undefined,
    dayStage: false,
    activeGroups: new Set([9]),
    cancelGroups: new Set([9]),
    groupCancelSe: new Map([[9, 1]]),
    decisions: new Map([[9, 1]]),
    lastGroupResults: new Map([[9, 1]]),
    lastGroupActions: new Map([[9, 1]]),
    groupHitNos: new Map([[9, 1]]),
    groupPushedNos: new Map([[9, 1]]),
    pendingButtonCalls: [{scene: 'main', command: 'x'}],
    pendingWipe: Promise.resolve(),
    pendingLoadWipe: true,
    wipeKeyWaitMode: 1,
    systemCallDepth: 2,
    tickingFrameActions: true,
    selectionSaves: [{}],
    stagedSelectionSave: undefined,
    pages: 0,
    savePoint: undefined,
    releaseSystemObjects: async () => {
      player.systemObjects?.clear();
      player.systemCounters?.clear();
      player.excallAllocated = false;
    },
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
    choose() {},
  });
  const mk = (n) => ({name: 'A', text: [{text: n}], voices: []});
  const [e1, e2, e3, e4] = [mk('e1'), mk('e2'), mk('e3'), mk('e4')];
  player.backlog = [e1, e2, e3, e4];
  player.historyPoints.set(e2, {id: 'pA'});
  const pointB = {id: 'pB'};
  player.historyPoints.set(e4, pointB);
  player.msgbackCurrentPoint = pointB;
  return {player, calls};
}

test('saveeq-harness: corpus PE identities match pinned digests (all 10 binaries)', () => {
  assert.equal(corpus.binaries.length, 10);
  for (const binary of corpus.binaries) {
    if (!fs.existsSync(binary.exePath)) continue;
    const bytes = fs.readFileSync(binary.exePath);
    const analyzed =
      binary.containerKind === 'sdwrap-embedded-pe'
        ? bytes.subarray(Number(binary.embeddedPeOffset))
        : bytes;
    assert.equal(
      createHash('sha256').update(analyzed).digest('hex'),
      binary.analyzedSha256,
      `${binary.id} SiglusEngine.exe identity`,
    );
  }
});

test(
  'saveeq-harness: native save/load leaves and gates match the anemoi PE (0x600ca0/0x600d10/0x5d0130/0x5d0250)',
  {skip: !fs.existsSync(anemoiExe)},
  () => {
    const bytes = fs.readFileSync(anemoiExe);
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
    assert.equal(
      bodyHash(0x5d0130, 0x119),
      '4a6e1f5b245c1d1ce890d149b225dcf5aabd1d00828e9e03cebe0a1d1eb7f901',
    );
    assert.equal(
      bodyHash(0x5d0250, 0x110),
      '7cb24979f9064201ba64e3d023b3faf758ad8c26e86518fc26c5391f6920bd0e',
    );
    assert.equal(
      bodyHash(0x600ca0, 0x67),
      '1e50207058872d166980b3aa06852d533ab4163feaa47b52068e4456f8ada5f2',
    );
    assert.equal(
      bodyHash(0x600d10, 0x67),
      'eeec94f2c0ded0bb4681268b2e58b72adcfce0f6a511fa7b0aca8a8253cdf13d',
    );
    assert.equal(callTarget(0x600ce8), 0x5f67e0);
    assert.equal(callTarget(0x600d58), 0x5f8900);
    assert.equal(callTarget(0x665967), 0x5d0130);
    assert.equal(callTarget(0x666e9f), 0x5d0250);
    assert.equal(bytes.readUInt32LE(offset(0x600cc9 + 3, 4)), 0x22420);
    assert.equal(bytes.readUInt32LE(offset(0x600cd3 + 3, 4)), 0x22421);
    // History recorder gate: cmp [edi+0x14840],0 at 0x65a905 (83 bf disp32).
    assert.equal(bytes.readUInt32LE(offset(0x65a905 + 2, 4)), 0x14840);
  },
);

test('saveeq-harness: normalizer canonicalizes maps/sets/clocks and classifies documented diffs only', () => {
  const raw = {
    z: new Map([
      [2, {elapsed: 55, started: 9, keep: Infinity}],
      [1, {alive: true}],
    ]),
    s: new Set(['b', 'a']),
    f: 1.23456789,
    gone: undefined,
  };
  const scrubbed = canonicalizeDeep(raw);
  assert.deepEqual(scrubbed.z, {
    __map__: [
      ['1', {alive: true}],
      ['2', {elapsed: 0, keep: '__+Infinity__', started: 0}],
    ],
  });
  assert.deepEqual(scrubbed.s, ['a', 'b']);
  assert.equal(scrubbed.f, 1.234568);
  assert.ok(!('gone' in scrubbed));
  const exact = canonicalizeDeep(raw, {scrubClocks: false});
  assert.equal(exact.z.__map__[1][1].elapsed, 55, 'unscrubbed mode keeps clock readings');

  const blob = normalizeSaveBlob({
    version: 1,
    title: '',
    stage: [
      ['$b', 2],
      ['$a', 1],
    ],
    excallFlags: [
      [7, 0],
      [3, 1],
    ],
    frameActions: [{path: [37, 0, 1], elapsed: 5, counter: {start: -150, from: 1}}],
  });
  assert.deepEqual(blob.stage, [
    ['$a', 1],
    ['$b', 2],
  ]);
  assert.deepEqual(blob.excallFlags, [
    [3, 1],
    [7, 0],
  ]);
  assert.ok(!('title' in blob), 'empty title normalizes to absent');
  assert.equal(blob.frameActions[0].counter.start, 0, 'counter start scrubbed cross-boot');
  assert.equal(blob.frameActions[0].elapsed, 0);

  const diffs = diffDeep(
    {a: 1, vm: {globalsByRoot: {31: {'31.0': 1}, 1: {'1.0': 2}}}},
    {a: 1, vm: {globalsByRoot: {31: {'31.0': 9}, 1: {'1.0': 3}}}},
  );
  const cls = classifyDiffs(diffs);
  assert.deepEqual(
    paths(cls.unexplained),
    ['$.vm.globalsByRoot.1.1\\.0'].map((s) => s.replace('\\', '')),
  );
  assert.equal(cls.allowed.length, 1);
  assert.match(cls.allowed[0].reason, /root-31/);

  assert.deepEqual(
    collectWeatherParam14({stageObjects: [[1, {weather: {params: {14: 5, 3: 9}}}]]}),
    [5],
  );
  assert.deepEqual(collectWeatherParam14({a: [{weather: {params: {13: 1}}}, null]}), []);
});

test('saveeq-harness: serializeDrawObject keeps every stress channel verbatim (0x5f67e0 block copy)', async (t) => {
  freezeNow(t);
  stubMovies(t);
  const saved = json(serializeDrawObject(stressObject(), T0));
  assert.equal(saved.weather.params['14'], 12345);
  assert.equal(saved.weather.mode, 1);
  assert.equal(saved.buttonState, 'select');
  assert.deepEqual(saved.button, {
    id: 8,
    group: 910,
    groupNo: 1,
    actionNo: 2,
    seNo: 3,
    buttonCall: {scene: 'main', command: 'cb'},
  });
  assert.equal(saved.mask, 3);
  assert.equal(saved.blend, 2);
  assert.equal(saved.tonecurveNo, 1);
  assert.equal(saved.lightNo, 2);
  assert.deepEqual(saved.colorProps.bright, 10);
  assert.deepEqual(saved.emote.slots, [{name: 's1', value: 9}]);
  assert.deepEqual(saved.children[1][1].rect, {
    left: 1,
    top: 2,
    right: 11,
    bottom: 12,
    r: 3,
    g: 4,
    b: 5,
    a: 6,
  });
  assert.equal(saved.children[2][1].number.value, 42);
  assert.equal(saved.children[0][1].children[0][1].name, 'grandchild');
  assert.deepEqual(saved.children[0][1].moviePlayback, {rawTime: 820, playing: true});
  assert.deepEqual(
    saved.intEvents.map(([k, ev]) => [k, ev.mode, ev.elapsed]),
    [
      ['x', 0, 20],
      ['y', 1, 70],
      ['tr', 2, 130],
    ],
  );
  assert.equal(saved.gan.elapsed, 55);
  assert.equal(saved.opacity.elapsed, 50);
});

test('saveeq-harness: stress capture literals pin every saved section', async (t) => {
  freezeNow(t);
  stubMovies(t);
  const {player} = makeStressPlayer();
  const blob = json(player.captureSave(false, true, 0));
  // Audio channel descriptors: distinct levels must not be swapped.
  assert.equal(blob.bgmLevel, 200);
  assert.equal(blob.voiceLevel, 210);
  assert.equal(blob.seLevel, 220);
  assert.equal(blob.bgmPlayback.name, 'bgm1');
  assert.deepEqual(blob.pcmPlayback, [{channel: 0, file: 'se1', position: 10}]);
  // EXCALL flags, PCM event sequences, namae, masks, offsets.
  assert.deepEqual(blob.excallFlags, [
    [3, 1],
    [7, 0],
  ]);
  assert.deepEqual(blob.pcmEvents, [
    [
      1,
      {
        mode: 'loop',
        pcmchNo: 2,
        entries: [{file: 'a', minTime: 1, maxTime: 2, probability: 1}],
        options: {volumeType: 3},
      },
    ],
  ]);
  assert.deepEqual(blob.namaeValues, [[1, 'name1']]);
  assert.deepEqual(blob.namaeIds, [['k', 7]]);
  assert.deepEqual(blob.objectMasks, [[1, {name: 'mask1', x: 3, y: 4}]]);
  assert.deepEqual(blob.messageButtonOffsets, [
    ['0.1.54', [5, -2]],
    ['0.2.55', [3]],
  ]);
  assert.deepEqual(blob.messageFilterFiles, [[0, 'f.svg']]);
  assert.deepEqual(blob.messageFrameFiles, [[0, 'w.png']]);
  // Worlds: expired one-shot dropped, elapsed captured at the frozen instant.
  assert.deepEqual(
    blob.worlds[0][1][0].intEvents.map(([k, ev]) => [k, ev.elapsed]),
    [
      ['a', 40],
      ['b', 250],
      ['c', 60],
    ],
  );
  // Mask + stage-effect events with elapsed clocks.
  assert.deepEqual(
    blob.maskEvents.map(([k, ev]) => [k, ev.mode, ev.elapsed]),
    [
      ['3.x', 0, 120],
      ['3.y', 2, 700],
    ],
  );
  assert.deepEqual(blob.stageEffects, [
    [
      '37.0',
      [
        [0, 128],
        [1, 10],
      ],
    ],
  ]);
  assert.deepEqual(
    blob.stageEffectEvents[0][1].map(([p, ev]) => [p, ev.elapsed]),
    [
      [0, 100],
      [1, 50],
    ],
  );
  // Frame actions: story only, counter clocks relative to capture.
  assert.deepEqual(
    blob.frameActions.map((a) => a.path.join('.')),
    ['37.0.0', '37.0.1'],
  );
  assert.equal(blob.frameActions[0].elapsed, 200);
  assert.equal(blob.frameActions[0].counter.start, -150);
  assert.equal(blob.frameActions[1].counter.pausedAt, -100);
  // Backlog slice (MESSAGE_BACK_SAVE.CNT=3) and checkpoint rebasing.
  assert.deepEqual(
    blob.history.map((e) => e.text[0].text),
    ['e2', 'e3', 'e4'],
  );
  assert.deepEqual(blob.historyPoints, [
    [0, {id: 'pA'}],
    [2, {id: 'pB'}],
  ]);
  assert.equal(blob.historyCurrentIndex, 2);
  // KOE state.
  assert.equal(blob.controls.lastKoeNo, 12);
  assert.equal(blob.controls.lastKoeChar, 3);
  assert.equal(blob.title, 'My Title');
  assert.deepEqual(
    blob.stageObjects[0].map(([id]) => id),
    [1],
    'no-save object 99 excluded (0x600cc9)',
  );
  const front = blob.stageObjects[0][0][1];
  assert.equal(front.weather.params['14'], 12345);
  assert.equal(front.buttonState, 'select');
  assert.equal(front.mask, 3);
  // KOE gate: char is only persisted together with a valid voice number.
  const variant = makeStressPlayer().player;
  variant.lastKoeNo = -1;
  variant.lastKoeChar = 5;
  const vblob = json(variant.captureSave(false, true, 0));
  assert.equal(vblob.controls.lastKoeNo, undefined);
  assert.equal(vblob.controls.lastKoeChar, undefined, 'orphan KOE char must not be persisted');
});

test('saveeq-harness: brand-new player deep equivalence + blob idempotency at frozen instant', async (t) => {
  const clock = freezeNow(t);
  stubMovies(t);
  const src = makeStressPlayer();
  const blob = json(src.player.captureSave(false, true, 0));
  const dst = makeStressPlayer();
  await dst.player.restoreSave(json(blob));

  // Load-reset sections: cleared/reinitialized exactly as a native load does.
  assert.equal(
    dst.player.sceneCounters.size,
    0,
    'scene counters cleared on load, recreated on demand',
  );
  assert.equal(dst.player.display.quakes.size, 0, 'quakes ended on load');
  assert.equal(dst.player.systemObjects.size, 0, 'EXCALL stage released on load');
  assert.equal(dst.player.excallAllocated, false);
  assert.equal(dst.player.systemCallDepth, 0);
  assert.equal(dst.player.tickingFrameActions, false);
  assert.equal(dst.player.wipeKeyWaitMode, -1);
  assert.equal(dst.player.pendingWipe, undefined);
  assert.deepEqual([...dst.player.activeGroups], []);
  assert.equal(dst.player.decisions.size, 0);
  assert.equal(dst.player.selectionSaves.length, 0);
  assert.deepEqual(
    [...dst.player.frameActions.keys()].sort(),
    ['37.0.0', '37.0.1'],
    'EXCALL/modal frame actions stay outside the restored story slot',
  );
  assert.equal(dst.player.frameActions.get('37.0.0').modalFront, false);
  assert.equal(dst.player.frameActionCounters.get('37.0.1').pausedAt, T0 - 100);
  assert.equal(
    dst.player.worldsByPage.get(5)[0].intEvents.get('b').endAt,
    Infinity,
    'perpetual world event (0x5d3d40)',
  );
  assert.equal(dst.player.maskEvents.get('3.y').endAt, Infinity, 'perpetual mask event (0x5d3d40)');
  assert.equal(dst.calls.pcmCancelled, true, 'old PCM event sequences cancelled on load');
  assert.deepEqual(dst.calls.pcmSeq, [
    [1, 2, [{file: 'a', minTime: 1, maxTime: 2, probability: 1}], {volumeType: 3}, true],
  ]);

  // Deep equivalence at the same frozen instant (exact clocks, no scrub).
  // The live backlog is sliced to MESSAGE_BACK_SAVE.CNT at capture
  // (gate 0x65a905), so compare against the sliced ring the save carries.
  src.player.backlog = src.player.backlog.slice(-(blob.history?.length ?? 0));
  const snapSrc = comparable(snapshotDeepState(src.player, {now: T0, scrubClocks: false}));
  const snapDst = comparable(snapshotDeepState(dst.player, {now: T0, scrubClocks: false}));
  assert.deepEqual(
    paths(diffDeep(snapSrc, snapDst)),
    [],
    'deep state must match after load into a new player',
  );

  // Blob idempotency: capture -> restore -> capture (new player) is exact.
  const blob2 = json(dst.player.captureSave(false, true, 0));
  assert.deepEqual(
    paths(
      diffDeep(
        normalizeSaveBlob(blob, {scrubClocks: false}),
        normalizeSaveBlob(blob2, {scrubClocks: false}),
      ),
    ),
    [],
    'save -> load -> save blob equivalence',
  );

  // K-step clock advancement: restored clocks advance identically to live.
  for (const advance of [50, 300, 5000]) {
    clock.set(T0 + advance);
    const a = comparable(snapshotDeepState(src.player, {now: T0 + advance, scrubClocks: false}));
    const b = comparable(snapshotDeepState(dst.player, {now: T0 + advance, scrubClocks: false}));
    assert.deepEqual(paths(diffDeep(a, b)), [], `advance ${advance}ms deep equivalence`);
    const ba = normalizeSaveBlob(json(src.player.captureSave(false, true, 0)), {
      scrubClocks: false,
    });
    const bb = normalizeSaveBlob(json(dst.player.captureSave(false, true, 0)), {
      scrubClocks: false,
    });
    assert.deepEqual(paths(diffDeep(ba, bb)), [], `advance ${advance}ms blob equivalence`);
  }
  clock.set(T0);
});

test('saveeq-harness: staged (back) stress object stays frozen while front advances', async (t) => {
  const clock = freezeNow(t);
  stubMovies(t);
  const src = makeStressPlayer();
  const blob = json(src.player.captureSave(false, true, 0));
  const dst = makeStressPlayer();
  await dst.player.restoreSave(json(blob));
  clock.set(T0 + 5000);
  const back = comparable(snapshotDeepState(dst.player, {now: T0 + 5000, scrubClocks: false}))
    .objects.back;
  const backObj = back[0][1];
  assert.equal(backObj.opacity.elapsed, 30, 'staged opacity frozen');
  assert.equal(backObj.patternCycle.elapsed, 25, 'staged pattern cycle frozen');
  clock.set(T0);
});

test('saveeq-harness: strict runs require every selected game and a real page checkpoint', () => {
  const page = {ok: true, checkpoint: 'page'};
  const skipped = {skipped: 'unmounted'};
  const forced = {ok: true, checkpoint: 'forced'};
  const strict = {strict: true};
  assert.equal(corpusRunPassed([], strict), false);
  assert.equal(corpusRunPassed([skipped]), false);
  assert.equal(corpusRunPassed([page, skipped]), true);
  assert.equal(corpusRunPassed([page, skipped], strict), false);
  assert.equal(corpusRunPassed([page, forced], strict), false);
  assert.equal(corpusRunPassed([page, {...page, ok: false}], strict), false);
  assert.equal(corpusRunPassed([page, page], strict), true);
});

test('saveeq-harness: JSON holes and global order are immaterial, changed values are visible', () => {
  const sparse = [];
  sparse[2] = 0;
  assert.deepEqual(canonicalizeDeep(sparse), [null, null, 0]);
  const globals = [
    ['7.1', 1],
    ['4.8', 2],
    ['7.2', 3],
  ];
  const normalized = (entries) => normalizeSaveBlob({vm: {globals: entries}});
  assert.deepEqual(normalized(globals), normalized([...globals].reverse()));
  assert.notDeepEqual(normalized(globals), normalized([...globals.slice(0, 2), ['7.2', 0]]));
});

for (const binary of corpus.binaries) {
  const dataDir = resolveGameDataDir(binary.gameDir);
  test(
    `saveeq-harness: ${binary.id} save-at-page/reload-new-player/advance equivalence (${binary.fileVersion})`,
    {skip: MUTATION_RUN || dataDir === null},
    async () => {
      const report = await runCorpusEquivalence(binary, {
        saveAtPage: 5,
        advancePages: 3,
        choicePick: 0,
      });
      assert.equal(report.error, undefined, `${binary.id}: ${report.error ?? ''}`);
      assert.ok(report.entryScene, `${binary.id} entry scene`);
      assert.equal(report.restored, true, `${binary.id} loaded slot`);
      assert.deepEqual(report.slotDiffs, [], `${binary.id} stored payload`);
      assert.deepEqual(report.resumeDiffs, [], `${binary.id} resume stack`);
      assert.equal(report.control.pages, 8);
      assert.equal(report.comparedPages, 3);
      assert.deepEqual(report.progressDiffs, [], `${binary.id} page sequence`);
      assert.deepEqual(report.idempotency.unexplained, [], `${binary.id} blob idempotency`);
      assert.deepEqual(report.finalDeep.unexplained, [], `${binary.id} deep equivalence`);
      assert.deepEqual(report.finalBlob.unexplained, [], `${binary.id} blob equivalence`);
      assert.equal(report.ok, true, `${binary.id} equivalence report`);
    },
  );
}

test(
  'saveeq-harness: anemoi scripted-choice advance (choicePick=1) reload equivalence',
  {skip: MUTATION_RUN || resolveGameDataDir(anemoi.gameDir) === null},
  async () => {
    const report = await runCorpusEquivalence(anemoi, {
      saveAtPage: 5,
      advancePages: 3,
      choicePick: 1,
    });
    assert.equal(report.error, undefined, `anemoi choice=1: ${report.error ?? ''}`);
    assert.deepEqual(report.finalDeep.unexplained, [], 'anemoi choice=1 deep equivalence');
    assert.deepEqual(report.finalBlob.unexplained, [], 'anemoi choice=1 blob equivalence');
    assert.equal(report.ok, true);
  },
);
