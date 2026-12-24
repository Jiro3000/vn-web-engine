import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {siglusSetClockPaused, siglusGameNow} from '../dist/engines/siglus/clock.js';
import {SiglusDisplay} from '../dist/engines/siglus/display.js';
import {executeSiglusCounterCommand} from '../dist/engines/siglus/frame-actions.js';
import {parseNoSaveObjectIds} from '../dist/engines/siglus/mwnd.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {siglusRevealRun} from '../dist/engines/siglus/player-bootstrap.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {SiglusGameConfig} from '../dist/formats/siglus/scene-pack.js';
import {
  bootHeadlessGame,
  createHeadlessPlayer,
  loadHeadlessGame,
  resolveGameDataDir,
} from './helpers/siglus-headless-boot.mjs';
import {
  checkBlobIdempotency,
  runCorpusEquivalence,
  snapshotDeepState,
} from '../tools/siglus-save-equivalence-fuzzer.mjs';

/**
 * Phase 11 slice 03: Summer Pockets REFLECTION BLUE (1.1.134.0) and Summer
 * Pockets Sunnyside Stories (1.1.142.1) deep save/load, EXCALL and
 * mid-transition equivalence.
 *
 * The always-on synthetic half drives real SiglusPlayer save/restore leaves
 * over synthetic state (active voice triple, no-save slot 512 isolation,
 * app_name_window -2/-1/custom WAKU swaps, front/back message object pages,
 * mid-text continuation pause state, legacy blobs without newer fields and
 * EXCALL counters running on the real clock while the story clock is paused).
 * The mounted half runs the corpus fuzzer across SPRB route checkpoints /
 * 80_神社 object-slot churn and Sunnyside chapters 01..16, plus targeted
 * chapter 17, slot 512, app_name_window, story 11 movie seek and EXCALL menu
 * round-trip checks. Mounted checks skip when the game directory is absent
 * and under the mutation runner (the synthetic half always runs fast).
 *
 * Native semantics verified with `/usr/bin/objdump -d
 * --x86-asm-syntax=intel`:
 * - SPRB 1.1.134.0 (file 1.1.134.0, `.text` byte-identical to SSR):
 *   C_elm_koe active triple and global 159/160/161 originate from
 *   `koe_play` (1.1.141.3 C_elm_koe::play 0x60e7c7 records +0xac/+0xb0/
 *   +0xb8); the save blob must carry it across reload.
 * - Sunnyside 1.1.142.1 MWND op0 handler 0x554f4c resolves -2 via WAKU
 *   selection leaf 0x5e91a0 (cmp eax,-2 at 0x5e91bd, cmp edi,-2 at
 *   0x5e91cb) and passes -1 through to disable the layer; the Gameexe
 *   declares OBJECT.512.SAVE=0 (no-save scratch slot), so capture excludes
 *   slot 512 while restore clears stale live scratch objects.
 */

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url), 'utf8'),
);
const sprb = corpus.binaries.find((b) => b.id === 'sprb');
const sunnyside = corpus.binaries.find((b) => b.id === 'sunnyside');
const json = (value) => JSON.parse(JSON.stringify(value));
const MUTATION_RUN = process.env.SIGLUS_MUTATION_RUN === '1';
const T0 = 10000;

const BASE_CONFIG_ENTRIES = [
  ['SCREEN_SIZE', '1920, 1080'],
  ['OBJECT.CNT', '513'],
  ['OBJECT.000-511.USE', '1'],
  ['OBJECT.000-511.SAVE', '1'],
  ['OBJECT.512.USE', '1'],
  ['OBJECT.512.SAVE', '0'],
  ['MWND.CNT', '2'],
  ['MWND.000.WAKU_NO', '0'],
  ['MWND.000.NAME_WAKU_NO', '1'],
  ['MWND.000.WINDOW_POS', '10, 20'],
  ['MWND.000.WINDOW_SIZE', '800, 200'],
  ['MWND.000.MOJI_CNT', '40, 5'],
  ['MWND.000.CLOSE_ANIME_TIME', '0'],
  ['MWND.000.CLOSE_ANIME_TYPE', '0'],
  ['MWND.000.OPEN_ANIME_TIME', '0'],
  ['MWND.000.OPEN_ANIME_TYPE', '0'],
  ['MWND.001.WAKU_NO', '0'],
  ['MWND.001.NAME_WAKU_NO', '1'],
  ['MWND.ORDER', '200'],
  ['SAVE.CNT', '10'],
  ['QUICK_SAVE.CNT', '5'],
  ['END_SAVE.CNT', '2'],
  ['CONFIG.NO_WIPE_ANIME.ONOFF', '0'],
  ['CONFIG.NO_MWND_ANIME.ONOFF', '0'],
  ['CONFIG.KOE_DONT_STOP.ONOFF', '0'],
  ['WAKU.000.WAKU_FILE', '"waku_default"'],
  ['WAKU.000.FILTER_FILE', '"filter_default"'],
  ['WAKU.001.WAKU_FILE', '"name_default"'],
  ['WAKU.001.FILTER_FILE', '"name_filter"'],
  ['WAKU.003.WAKU_FILE', '"waku3"'],
  ['WAKU.003.FILTER_FILE', '"filter3"'],
];

function synthGame(configEntries) {
  const entries = [...BASE_CONFIG_ENTRIES, ...configEntries];
  const config = new SiglusGameConfig([], entries);
  for (const [key, value] of entries) config.set(key, value);
  return {
    config,
    saveKey: 'synthetic-summer-pockets-save',
    appendDir: '',
    appendName: '',
    files: new Map(),
    title: 'synthetic',
    pack: {
      propertyNames: [],
      sceneNames: [],
      scene(name) {
        throw new Error(`Missing Siglus scene ${name}`);
      },
    },
  };
}

function makeSynthPlayer(configEntries = []) {
  const game = synthGame(configEntries);
  const player = createHeadlessPlayer(game, game.files, () => null, {});
  player.vm = {
    checkpoint: () => ({
      frames: [{scene: 'test', line: 1, pc: 0}],
      globals: [],
      ints: [],
      system: [],
    }),
    callScene: async () => 0,
  };
  player.waitAtPage = async () => {};
  player.display.saveMessage = () => ({
    index: player.display.messageWindow ?? 0,
    name: '',
    text: [{text: 'abc'}],
    textColors: [],
    position: [0, 0],
    slideTime: 0,
  });
  player.display.loadMessage = async (message) => {
    player.loadedMessage = message;
  };
  player.readFlags ??= new Map();
  return player;
}

function makeHeadlessGamePlayer(game, files, getG00Meta) {
  const player = createHeadlessPlayer(game, files, getG00Meta, {});
  player.vm = {
    checkpoint: () => ({
      frames: [{scene: 'test', line: 1, pc: 0}],
      globals: [],
      ints: [],
      system: [],
    }),
    callScene: async () => 0,
  };
  player.waitAtPage = async () => {};
  return player;
}

function freezeNow(t) {
  let now = T0;
  t.mock.method(performance, 'now', () => now);
  return {
    set: (value) => {
      now = value;
    },
  };
}

function synthDrawObject(name, extra = {}) {
  return {...emptyDrawObject(), type: 2, name, visible: true, ...extra};
}

function assertReportOk(report, label) {
  assert.equal(report.error, undefined, `${label}: ${report.error ?? ''}`);
  assert.ok(report.entryScene, `${label}: entry scene`);
  assert.equal(report.restored, true, `${label}: restored slot`);
  assert.deepEqual(report.slotDiffs, [], `${label}: stored payload`);
  assert.deepEqual(report.resumeDiffs, [], `${label}: resume stack`);
  assert.deepEqual(report.progressDiffs, [], `${label}: page sequence`);
  assert.deepEqual(report.idempotency?.unexplained, [], `${label}: blob idempotency`);
  assert.deepEqual(report.finalDeep?.unexplained, [], `${label}: deep equivalence`);
  assert.deepEqual(report.finalBlob?.unexplained, [], `${label}: blob equivalence`);
  assert.equal(report.ok, true, `${label}: equivalence report`);
}

// ---------------------------------------------------------------------------
// Fast always-on synthetic save/restore and EXCALL equivalence tests.
// ---------------------------------------------------------------------------

test('save-restore: active voice triple survives save/reload, getters and koe_stop', async () => {
  const player = makeSynthPlayer();
  player.activeKoeNo = 513200014;
  player.activeKoeCharaNo = 12;
  player.activeKoeJitanFlag = 1;
  player.lastKoeNo = 513200014;
  player.lastKoeChar = 12;
  const blob = json(player.captureSave(true, true, 0));
  assert.equal(blob.controls?.activeKoeNo, 513200014);
  assert.equal(blob.controls?.activeKoeCharaNo, 12);
  assert.equal(blob.controls?.activeKoeJitanFlag, 1);

  const restored = makeSynthPlayer();
  restored.activeKoeNo = 1;
  restored.activeKoeCharaNo = 2;
  restored.activeKoeJitanFlag = 1;
  await restored.restoreSave(json(blob));
  assert.deepEqual(
    [restored.activeKoeNo, restored.activeKoeCharaNo, restored.activeKoeJitanFlag],
    [513200014, 12, 1],
  );
  const call = (p, args = []) =>
    restored.command({path: p, args, named: [], scene: 'test', line: 1});
  assert.equal(await call([159]), 513200014);
  assert.equal(await call([160]), 12);
  assert.equal(await call([161]), 1);
  assert.equal(await call([68], [100]), 0, 'koe_stop');
  assert.deepEqual(
    [restored.activeKoeNo, restored.activeKoeCharaNo, restored.activeKoeJitanFlag],
    [513200014, 12, 1],
    'koe_stop preserves the active triple',
  );

  // Legacy blobs lack the triple fields and restore the init defaults.
  const legacy = json(blob);
  delete legacy.controls.activeKoeNo;
  delete legacy.controls.activeKoeCharaNo;
  delete legacy.controls.activeKoeJitanFlag;
  const legacyRestored = makeSynthPlayer();
  legacyRestored.activeKoeNo = 7;
  legacyRestored.activeKoeCharaNo = 8;
  legacyRestored.activeKoeJitanFlag = 1;
  await legacyRestored.restoreSave(legacy);
  assert.deepEqual(
    [
      legacyRestored.activeKoeNo,
      legacyRestored.activeKoeCharaNo,
      legacyRestored.activeKoeJitanFlag,
    ],
    [-1, -1, 0],
  );
});

test('save-restore: no-save slot 512 objects are excluded from capture and cleared on restore', async () => {
  const player = makeSynthPlayer();
  const child = synthDrawObject('saved-child', {x: 9, y: 10});
  const scratchChild = synthDrawObject('scratch-child', {x: 90, y: 100});
  const scratch = synthDrawObject('scratch', {
    children: new Map([[0, scratchChild]]),
  });
  player.objects[0].set(20, synthDrawObject('twenty', {children: new Map([[0, child]])}));
  player.objects[0].set(5, synthDrawObject('five'));
  player.objects[0].set(512, scratch);
  player.objects[1].set(7, synthDrawObject('back-seven'));
  player.objects[1].set(512, synthDrawObject('back-scratch'));

  const blob = json(player.captureSave(false, true, 0));
  assert.deepEqual(
    blob.stageObjects[0].map(([id]) => id),
    [5, 20],
    'front capture filters no-save 512 and sorts numeric ids',
  );
  assert.deepEqual(
    blob.stageObjects[1].map(([id]) => id),
    [7],
  );
  assert.equal(JSON.stringify(blob.stageObjects).includes('512'), false);
  const live = snapshotDeepState(player, {now: T0});
  assert.deepEqual(
    live.objects.front.map(([id]) => id),
    [5, 20],
    'deep snapshot excludes no-save objects like the save blob',
  );
  assert.deepEqual(
    live.objects.back.map(([id]) => id),
    [7],
  );

  const restored = makeSynthPlayer();
  restored.objects[0].set(512, synthDrawObject('stale'));
  restored.objects[1].set(512, synthDrawObject('stale-back'));
  await restored.restoreSave(json(blob));
  assert.equal(restored.objects[0].has(512), false, 'stale live 512 is cleared on load');
  assert.equal(restored.objects[1].has(512), false, 'stale live back 512 is cleared');
  assert.equal(restored.objects[0].get(20)?.children?.get(0)?.name, 'saved-child');
  assert.equal(JSON.stringify(blob).includes('scratch-child'), false);
  assert.deepEqual(
    [...restored.objects[0].keys()].sort((a, b) => a - b),
    [5, 20],
  );
  assert.deepEqual([...restored.objects[1].keys()], [7]);
});

test('save-restore: app_name_window WAKU swaps resolve -2 defaults, -1 disables, custom frames round-trip', async () => {
  const player = makeSynthPlayer();
  const op0 = (args) =>
    player.command({path: [38, 3, -1, 0, 0], args, named: [], scene: 'test', line: 1});
  const layout = () => player.display.messageWindowLayout;

  assert.equal(await op0([]), 0);
  assert.deepEqual(player.mwndWindowOverrides.get(0).waku, [0, 1]);
  assert.deepEqual([layout().wakuNo, layout().nameWakuNo], [0, 1]);
  await op0([-2, -2]);
  assert.deepEqual(player.mwndWindowOverrides.get(0).waku, [0, 1]);
  await op0([3, 2, 99]);
  assert.deepEqual(
    player.mwndWindowOverrides.get(0).waku,
    [0, 1],
    'native argc > 2 ignores both arguments and uses defaults',
  );
  await op0([-2, 2]);
  assert.deepEqual(player.mwndWindowOverrides.get(0).waku, [0, 2]);
  assert.deepEqual([layout().wakuNo, layout().nameWakuNo], [0, 2]);
  await op0([-1, -1]);
  assert.deepEqual(player.mwndWindowOverrides.get(0).waku, [-1, -1]);
  assert.deepEqual([layout().wakuNo, layout().nameWakuNo], [-1, -1]);
  await op0([3, 2]);
  assert.deepEqual(player.mwndWindowOverrides.get(0).waku, [3, 2]);
  assert.deepEqual([layout().wakuNo, layout().nameWakuNo], [3, 2]);
  const displayCalls = [];
  const mockDisplay = {
    windowIndex: 0,
    frameIndex: 0,
    mwndLayout: {wakuNo: 0, nameWakuNo: 1},
    applyMessageFrame(index) {
      this.frameIndex = index;
      displayCalls.push(['frame', index]);
    },
    mountNameplate(index) {
      displayCalls.push(['name', index]);
    },
    updateSpeakerVisibility() {
      displayCalls.push('update');
    },
  };
  SiglusDisplay.prototype.setMessageWakus.call(mockDisplay, 0, 3, 2);
  SiglusDisplay.prototype.setMessageWakus.call(mockDisplay, 0, 3, 11);
  assert.deepEqual(
    displayCalls,
    [['frame', 3], ['name', 2], 'update', ['name', 11], 'update'],
    'frame apply and nameplate mount follow the swapped indices',
  );

  await op0([-1, 2]);
  const blob = json(player.captureSave(false, true, 0));
  assert.deepEqual(blob.mwndWindowOverrides, [[0, {waku: [-1, 2]}]]);

  const restored = makeSynthPlayer();
  restored.display.selectMessageWindow(1);
  await restored.restoreSave({...json(blob), waitsForInput: false});
  assert.equal(restored.display.messageWindow, 0, 'non-waiting restore selects the saved window');
  assert.deepEqual(restored.mwndWindowOverrides.get(0).waku, [-1, 2]);
  assert.deepEqual(
    [restored.display.messageWindowLayout.wakuNo, restored.display.messageWindowLayout.nameWakuNo],
    [-1, 2],
  );
});

test('save-restore: front and back message object pages round-trip with anchored/frozen clocks', async (t) => {
  const {set} = freezeNow(t);
  set(T0);
  const player = makeSynthPlayer();
  const frontChild = synthDrawObject('front-child', {x: 7, y: 8});
  const front = synthDrawObject('front-page', {
    x: 11,
    y: 12,
    children: new Map([[0, frontChild]]),
    positionEvents: {
      x: {
        from: 0,
        started: T0 - 30,
        time: {duration: 100, delay: 0},
      },
    },
  });
  const backChild = synthDrawObject('back-child', {x: 17, y: 18});
  const back = synthDrawObject('back-page', {
    x: 31,
    y: 32,
    children: new Map([[1, backChild]]),
    positionEvents: {
      x: {
        from: 0,
        started: T0 - 25,
        time: {duration: 100, delay: 0},
      },
    },
  });
  player.messageObjects.set(0, new Map([[5, front]]));
  player.backMessageObjects.set(0, new Map([[6, back]]));
  const blob = json(player.captureSave(false, true, 0));
  assert.deepEqual(
    blob.messageObjects.map(([window, entries]) => [window, entries.map(([id]) => id)]),
    [[0, [5]]],
  );
  assert.deepEqual(
    blob.backMessageObjects.map(([window, entries]) => [window, entries.map(([id]) => id)]),
    [[0, [6]]],
  );

  const restored = makeSynthPlayer();
  restored.messageObjects.set(0, new Map([[99, synthDrawObject('stale')]]));
  restored.backMessageObjects.set(0, new Map([[98, synthDrawObject('stale-back')]]));
  await restored.restoreSave({...json(blob), waitsForInput: false});
  const frontOut = restored.messageObjects.get(0)?.get(5);
  const backOut = restored.backMessageObjects.get(0)?.get(6);
  assert.equal(restored.messageObjects.get(0)?.has(99), false, 'stale front page cleared');
  assert.equal(restored.backMessageObjects.get(0)?.has(98), false, 'stale back page cleared');
  assert.equal(frontOut?.name, 'front-page');
  assert.equal(frontOut?.children?.get(0)?.name, 'front-child');
  assert.equal(backOut?.name, 'back-page');
  assert.equal(backOut?.children?.get(1)?.name, 'back-child');
  assert.equal(frontOut?.positionEvents?.x?.anchored, true, 'front clock is anchored');
  assert.equal(frontOut?.positionEvents?.x?.savedElapsed, undefined);
  assert.equal(backOut?.positionEvents?.x?.anchored, undefined, 'back clock stays staged');
  assert.equal(backOut?.positionEvents?.x?.savedElapsed, 25);

  // Legacy blobs without the newer message object fields clear stale pages.
  const legacy = json(blob);
  delete legacy.messageObjects;
  delete legacy.backMessageObjects;
  const legacyRestored = makeSynthPlayer();
  legacyRestored.messageObjects.set(0, new Map([[99, synthDrawObject('stale')]]));
  legacyRestored.backMessageObjects.set(0, new Map([[98, synthDrawObject('stale-back')]]));
  await legacyRestored.restoreSave({...legacy, waitsForInput: false});
  assert.equal(legacyRestored.messageObjects.size, 0);
  assert.equal(legacyRestored.backMessageObjects.size, 0);
});

test('save-restore: legacy blobs clear newer fields, keep defaults and select the saved window', async () => {
  const player = makeSynthPlayer();
  const blob = json(player.captureSave(false, true, 0));
  for (const field of [
    'messageObjects',
    'backMessageObjects',
    'messageFaces',
    'messageFilterFiles',
    'messageFrameFiles',
    'mwndWindowOverrides',
    'messageOpenAnimations',
    'messageCloseAnimations',
    'namaeIds',
    'namaeValues',
    'excallFlags',
    'messageButtonOffsets',
    'objectMasks',
    'messagePointerAction',
    'stageCostumesStored',
  ])
    delete blob[field];
  if (blob.controls) {
    delete blob.controls.activeKoeNo;
    delete blob.controls.activeKoeCharaNo;
    delete blob.controls.activeKoeJitanFlag;
  }

  const stale = makeSynthPlayer();
  stale.display.selectMessageWindow(1);
  stale.mwndWindowOverrides.set(1, {waku: [3, 2]});
  stale.messageObjects.set(0, new Map([[9, synthDrawObject('stale-front')]]));
  stale.backMessageObjects.set(0, new Map([[8, synthDrawObject('stale-back')]]));
  stale.messageFaces.set(0, new Map([[7, synthDrawObject('stale-face')]]));
  stale.messageFilterFiles.set(0, 'stale-filter');
  stale.messageFrameFiles.set(0, 'stale-frame');
  stale.messageOpenAnimations.set(0, {type: 1, time: 50});
  stale.messageCloseAnimations.set(0, {type: 1, time: 50});
  stale.namaeIds.set('stale', 5);
  stale.namaeValues.set(2000, 'stale');
  stale.excallFlags.set(4, 1);
  stale.messageButtonOffsets.set('0.1.54', [3]);
  stale.activeKoeNo = 123;
  stale.activeKoeCharaNo = 4;
  stale.activeKoeJitanFlag = 1;

  await stale.restoreSave({...json(blob), waitsForInput: false});
  assert.equal(stale.display.messageWindow, blob.message.index, 'saved window selected');
  assert.deepEqual(
    [stale.display.messageWindowLayout.wakuNo, stale.display.messageWindowLayout.nameWakuNo],
    [0, 1],
    'legacy load restores configured WAKU defaults',
  );
  assert.equal(stale.mwndWindowOverrides.size, 0);
  assert.equal(stale.messageObjects.size, 0);
  assert.equal(stale.backMessageObjects.size, 0);
  assert.equal(stale.messageFaces.size, 0);
  assert.equal(stale.messageFilterFiles.size, 0);
  assert.equal(stale.messageFrameFiles.size, 0);
  assert.equal(stale.messageOpenAnimations.size, 0);
  assert.equal(stale.messageCloseAnimations.size, 0);
  assert.equal(stale.namaeIds.size, 0, 'namaeIds clears when the blob has none');
  assert.equal(stale.namaeValues.size, 0);
  assert.equal(stale.excallFlags.size, 0);
  assert.equal(stale.messageButtonOffsets.size, 0);
  assert.deepEqual(
    [stale.activeKoeNo, stale.activeKoeCharaNo, stale.activeKoeJitanFlag],
    [-1, -1, 0],
  );
});

test('save-restore: continuation messagePause preserves partial text metrics, voices, flags and pause semantics', async () => {
  const player = makeSynthPlayer();
  player.display.saveMessage = () => ({
    index: 0,
    name: 'speaker',
    text: [{text: 'Ａ'}, {text: '＃Ａ０', emoji: {index: 1, flag: 0}}, {text: 'い\nう'}],
    textColors: [],
    position: [0, 0],
    slideTime: 0,
  });
  player.readFlags.set('scene', new Set([7]));
  const blob = json(player.captureSave(true, true, 0));
  blob.messagePause = {readFlags: [], voices: [{id: 5, character: 2}]};

  const restored = makeSynthPlayer();
  restored.display.loadMessage = async (message) => {
    restored.loadedMessage = message;
  };
  await restored.restoreSave(json(blob));
  assert.equal(restored.loadedMessage?.text.length, 3);
  assert.equal(
    restored.pageCharacters,
    4,
    'emoji token counts as one glyph and newlines are ignored',
  );
  assert.equal(restored.pageAlreadyRead, false, 'empty page read flags is not already-read');
  assert.equal(restored.pendingText, true);
  assert.deepEqual(restored.pageVoices, [{id: 5, character: 2}]);
  assert.equal(restored.revealWholePage, false);

  const flagged = json(blob);
  flagged.messagePause = {readFlags: [{scene: 'scene', flag: 7}], voices: []};
  const flaggedRestored = makeSynthPlayer();
  flaggedRestored.readFlags.set('scene', new Set([7]));
  await flaggedRestored.restoreSave(flagged);
  assert.equal(flaggedRestored.pageAlreadyRead, true);
  assert.equal(flaggedRestored.pendingText, true);

  const regular = json(blob);
  delete regular.messagePause;
  const regularRestored = makeSynthPlayer();
  await regularRestored.restoreSave(regular);
  assert.equal(regularRestored.pageAlreadyRead, true);
  assert.equal(regularRestored.pendingText, false);
});

test('Sunnyside mid-text-reveal pause freezes glyph progress and resumes at the saved clock phase', async (t) => {
  t.mock.timers.enable({apis: ['setTimeout']});
  let raw = 1000;
  const display = {
    webglNow: () => raw,
    setScenePaused(paused) {
      siglusSetClockPaused(this, paused);
    },
  };
  const shown = [];
  display.appendRun = (first) => {
    shown.push(first);
    return {reveal: (text) => shown.push(text)};
  };
  const state = {
    controller: new AbortController(),
    skipping: false,
    showMessageControls() {},
    display,
    delay: SiglusPlayer.prototype.delay,
  };
  const task = siglusRevealRun(state, 'ABC', [...'ABC'], 20, false);
  display.setScenePaused(true);
  raw += 5000;
  t.mock.timers.tick(5000);
  await Promise.resolve();
  assert.deepEqual(shown, ['A'], 'no glyph advances while the modal pause holds');
  assert.equal(siglusGameNow(display), 1000);
  display.setScenePaused(false);
  raw += 20;
  t.mock.timers.tick(20);
  await Promise.resolve();
  assert.deepEqual(shown, ['A', 'AB']);
  raw += 20;
  t.mock.timers.tick(20);
  await task;
  assert.deepEqual(shown, ['A', 'AB', 'ABC']);
});

test('EXCALL system counters stay on the real clock while the story clock is paused', () => {
  let raw = 1000;
  const clockHost = {webglNow: () => raw};
  clockHost.webglPausedAt = raw;
  const system = new Map();
  const systemCounters = system;
  const story = new Map();
  assert.equal(executeSiglusCounterCommand(systemCounters, 0, 3, [], clockHost, true), 0);
  assert.equal(executeSiglusCounterCommand(story, 0, 3, [], clockHost, false), 0);
  raw += 250;
  assert.equal(executeSiglusCounterCommand(systemCounters, 0, 1, [], clockHost, true), 250);
  assert.equal(executeSiglusCounterCommand(story, 0, 1, [], clockHost, false), 0);
  assert.equal(executeSiglusCounterCommand(systemCounters, 0, 4, [], clockHost, true), 0, 'pause');
  raw += 500;
  assert.equal(executeSiglusCounterCommand(systemCounters, 0, 1, [], clockHost, true), 250);
  assert.equal(executeSiglusCounterCommand(systemCounters, 0, 14, [], clockHost, true), 0);
  assert.equal(executeSiglusCounterCommand(systemCounters, 0, 5, [], clockHost, true), 0, 'resume');
  assert.equal(executeSiglusCounterCommand(systemCounters, 0, 14, [], clockHost, true), 1);
  raw += 100;
  assert.equal(executeSiglusCounterCommand(systemCounters, 0, 1, [], clockHost, true), 350);
  assert.equal(executeSiglusCounterCommand(story, 0, 1, [], clockHost, false), 0);
  assert.equal(executeSiglusCounterCommand(story, 1, 9, [], clockHost, false), 0);
  raw += 100;
  assert.equal(executeSiglusCounterCommand(story, 1, 1, [], clockHost, false), 100);
});

// ---------------------------------------------------------------------------
// Mounted SPRB and Sunnyside checkpoint suites.
// ---------------------------------------------------------------------------

const sprbDir = process.env.SIGLUS_SPRB_DIR ?? sprb.gameDir;
const sunnysideDir = process.env.SIGLUS_SUNNYSIDE_DIR ?? sunnyside.gameDir;
const sprbDataDir = resolveGameDataDir(sprbDir);
const sunnysideDataDir = resolveGameDataDir(sunnysideDir);
const sprbSkip = MUTATION_RUN || sprbDataDir === null;
const sunnysideSkip = MUTATION_RUN || sunnysideDataDir === null;

let sprbCache;
let sunnysideCache;
async function loadSprb() {
  sprbCache ??= await loadHeadlessGame(sprbDataDir);
  return sprbCache;
}
async function loadSunnyside() {
  sunnysideCache ??= await loadHeadlessGame(sunnysideDataDir);
  return sunnysideCache;
}

async function checkCommandBoundaryRoundTrip(
  game,
  files,
  getG00Meta,
  {scene, entry = 0, trigger = 50, maxCommands = 250000, maxPollTicks = 5000, timeoutMs = 20000},
) {
  let done = false;
  let diffs = null;
  let error = null;
  let blob = null;
  const result = await bootHeadlessGame(game, files, getG00Meta, {
    entryScene: scene,
    entry,
    maxPages: 2,
    maxCommands,
    maxPollTicks,
    timeoutMs,
    realPageFlow: true,
    verifySaveAtPages: new Set(),
    onCommand: async (player, cmd, cmds) => {
      if (done || cmds < trigger) return;
      done = true;
      try {
        const frozen = performance.now();
        const origNow = performance.now;
        performance.now = () => frozen;
        try {
          blob = JSON.parse(JSON.stringify(player.captureSave(true, true, 0)));
          diffs = (await checkBlobIdempotency(player, blob)).diffs;
        } finally {
          performance.now = origNow;
        }
      } catch (caught) {
        error = caught;
      }
      player.controller.abort(new Error('SWEEP_LIMIT'));
      throw player.controller.signal.reason;
    },
  });
  return {result, done, diffs, error, blob};
}

const SPRB_ROUTE_CHECKPOINTS = [
  ['Prologue', '10_プロローグ0726', 4, 2],
  ['Shiroha', '20_しろは0729am', 4, 2],
  ['Ao', '30_蒼0729', 4, 2],
  ['Kamome', '40_鴎0001', 4, 2],
  ['Tsumugi', '50_紬0001', 4, 2],
  ['Umi', '60_うみ0725', 4, 2],
  ['Miki', 'rb10_美希_0729', 4, 2],
  ['Shizuku', 'rb20_静久0000', 4, 2],
  ['Shiki', 'rb30_識_0726', 4, 2],
];

test(
  'SPRB mounted save equivalence across route checkpoints and 80_神社 slot churn',
  {skip: sprbSkip},
  async (t) => {
    for (const [label, entryScene, saveAtPage, advancePages] of SPRB_ROUTE_CHECKPOINTS) {
      await t.test(`route ${label} (${entryScene})`, async () => {
        const report = await runCorpusEquivalence(sprb, {
          entryScene,
          saveAtPage,
          advancePages,
          choicePick: 0,
        });
        assertReportOk(report, `sprb ${label}`);
      });
    }
    for (let index = 1; index <= 10; index++) {
      const entryScene = `80_神社${String(index).padStart(4, '0')}`;
      await t.test(`object slot churn ${entryScene}`, async () => {
        const report = await runCorpusEquivalence(sprb, {
          entryScene,
          saveAtPage: 3,
          advancePages: 1,
          choicePick: 0,
        });
        assertReportOk(report, `sprb ${entryScene}`);
      });
    }
  },
);

test(
  'SPRB mounted 90_卓球シナリオ save/reload preserves the active voice triple across koe_stop',
  {skip: sprbSkip},
  async () => {
    const {game, files, getG00Meta} = await loadSprb();
    let source = null;
    let blob = null;
    const run = await bootHeadlessGame(game, files, getG00Meta, {
      entryScene: '90_卓球シナリオ',
      maxPages: 7,
      maxCommands: 500000,
      maxPollTicks: 5000,
      timeoutMs: 30000,
      realPageFlow: true,
      verifySaveAtPages: new Set(),
      onPageWait(player, pages) {
        if (pages !== 7) return;
        source = player;
        const frozen = performance.now();
        const origNow = performance.now;
        performance.now = () => frozen;
        try {
          blob = json(player.captureSave(true, true, 0));
        } finally {
          performance.now = origNow;
        }
      },
    });
    assert.equal(run.runtimeError, null);
    assert.deepEqual(run.nanViolations, []);
    assert.ok(source, 'page 7 reached');
    assert.ok(source.activeKoeNo >= 0, 'table tennis voice played');
    assert.equal(blob.controls?.activeKoeNo, source.activeKoeNo);
    assert.equal(blob.controls?.activeKoeCharaNo, source.activeKoeCharaNo);
    assert.equal(blob.controls?.activeKoeJitanFlag, source.activeKoeJitanFlag);

    const restored = makeHeadlessGamePlayer(game, files, getG00Meta);
    await restored.restoreSave(blob);
    assert.deepEqual(
      [restored.activeKoeNo, restored.activeKoeCharaNo, restored.activeKoeJitanFlag],
      [source.activeKoeNo, source.activeKoeCharaNo, source.activeKoeJitanFlag],
    );
    const call = (p) => restored.command({path: p, args: [], named: [], scene: 'test', line: 1});
    assert.equal(await call([159]), source.activeKoeNo);
    assert.equal(await call([160]), source.activeKoeCharaNo);
    assert.equal(await call([161]), source.activeKoeJitanFlag);
    await restored.command({path: [68], args: [100], named: [], scene: 'test', line: 1});
    assert.deepEqual(
      [restored.activeKoeNo, restored.activeKoeCharaNo, restored.activeKoeJitanFlag],
      [source.activeKoeNo, source.activeKoeCharaNo, source.activeKoeJitanFlag],
      'koe_stop keeps the triple',
    );
  },
);

test(
  'SPRB mounted island map, day change, minigame and EXCALL menu round-trips',
  {skip: sprbSkip},
  async (t) => {
    const {game, files, getG00Meta} = await loadSprb();
    for (const [scene, trigger] of [
      ['__sys_menu_cancel00', 50],
      ['__sys_menu_save_load01', 50],
      ['__sys_menu_config01', 50],
      ['__sys_map', 200],
      ['__sys_day_change', 50],
      ['_rb_mng_table_tennis_free_match', 100],
      ['_rb_mng_table_tennis_result', 100],
      ['_mng_table_tennis_grp_result', 50],
      ['_mng_shimaking', 100],
    ]) {
      await t.test(scene, async () => {
        const out = await checkCommandBoundaryRoundTrip(game, files, getG00Meta, {scene, trigger});
        assert.equal(out.done, true, `${scene} reached checkpoint`);
        assert.equal(out.error, null, `${scene}: ${out.error?.stack ?? ''}`);
        assert.equal(out.result.runtimeError, null, `${scene}: runtime error`);
        assert.deepEqual(out.diffs, [], `${scene}: save round-trip diffs`);
        assert.equal(out.blob?.version, 1);
        assert.ok(Array.isArray(out.blob?.stage) && Array.isArray(out.blob?.cast));
      });
    }
  },
);

const SUNNYSIDE_CHAPTERS = [
  '01.贈る言葉＜鳴瀬しろは＞',
  '02.夢のまにまに＜空門蒼＞',
  '03.いつかきた道＜久島鴎＞',
  '04.大切な人、大切にしてくれる人＜紬ヴェンダース＞',
  '05.バランスは常に一定ではなく＜野村美希＞',
  '06.胸に抱いた柔らかなもの＜水織静久＞',
  '07.俺たちは、あの日の続きを…＜三谷良一＞',
  '08.卓球道、その始まり＜加納天善＞',
  '09.相変わらずの俺たち＜鳴瀬小鳩＞',
  '10.小さな体の、大きな記憶＜イナリ＞',
  '11.瞳＜岬鏡子＞',
  '12.夏の足跡＜加藤うみ＞',
  '13.ことりの結婚式＜紬ヴェンダース＞',
  '14.おむすびの導き＜神山識＞',
  '15.アゲイン＜鳴瀬しろは＞',
  '16.リゲイン＜鷹原羽依里＞',
  '17.エピローグ',
];

test(
  'Sunnyside mounted chapter 01..17 save/reload convergence',
  {skip: sunnysideSkip},
  async (t) => {
    for (const entryScene of SUNNYSIDE_CHAPTERS) {
      const isEpilogue = entryScene === SUNNYSIDE_CHAPTERS.at(-1);
      await t.test(entryScene, async () => {
        if (!isEpilogue) {
          const isFirst = entryScene.startsWith('01.');
          const report = await runCorpusEquivalence(sunnyside, {
            entryScene,
            saveAtPage: isFirst ? 2 : 3,
            advancePages: 1,
            choicePick: 0,
            maxPollTicks: isFirst ? 2500 : 600,
            maxCommands: isFirst ? 1000000 : 160000,
            timeoutMs: isFirst ? 120000 : 20000,
          });
          assertReportOk(report, `sunnyside ${entryScene}`);
          return;
        }
        const out = await checkCommandBoundaryRoundTrip(
          (await loadSunnyside()).game,
          (await loadSunnyside()).files,
          (await loadSunnyside()).getG00Meta,
          {
            scene: entryScene,
            trigger: 500,
            maxCommands: 5000,
            maxPollTicks: 5000,
            timeoutMs: 20000,
          },
        );
        assert.equal(out.done, true, 'epilogue reached checkpoint');
        assert.equal(out.error, null, `epilogue: ${out.error?.stack ?? ''}`);
        assert.equal(out.result.runtimeError, null);
        assert.deepEqual(out.diffs, [], 'epilogue save round-trip diffs');
      });
    }
  },
);

test(
  'Sunnyside mounted app_name_window WAKU swaps, slot 512 isolation and front/back message object pages',
  {skip: sunnysideSkip},
  async (t) => {
    const {game, files, getG00Meta} = await loadSunnyside();

    await t.test('app_name_window -2/-1/custom frame swaps survive JSON reload', async () => {
      const player = makeHeadlessGamePlayer(game, files, getG00Meta);
      const op0 = (args) =>
        player.command({path: [38, 3, -1, 0, 0], args, named: [], scene: 'test', line: 1});
      await op0([-2, -2]);
      assert.deepEqual(player.mwndWindowOverrides.get(0).waku, [0, 1]);
      await op0([-1, -1]);
      assert.deepEqual(player.mwndWindowOverrides.get(0).waku, [-1, -1]);
      await op0([3, 11]);
      assert.deepEqual(player.mwndWindowOverrides.get(0).waku, [3, 11]);
      assert.equal(player.display.messageWindowLayout.nameWakuNo, 11);
      await op0([-1, 11]);
      const blob = json(player.captureSave(false, true, 0));
      assert.deepEqual(blob.mwndWindowOverrides, [[0, {waku: [-1, 11]}]]);
      const restored = makeHeadlessGamePlayer(game, files, getG00Meta);
      restored.display.selectMessageWindow(2);
      await restored.restoreSave({...json(blob), waitsForInput: false});
      assert.equal(restored.display.messageWindow, 0);
      assert.deepEqual(restored.mwndWindowOverrides.get(0).waku, [-1, 11]);
      assert.deepEqual(
        [
          restored.display.messageWindowLayout.wakuNo,
          restored.display.messageWindowLayout.nameWakuNo,
        ],
        [-1, 11],
      );
    });

    await t.test('slot 512 is excluded from saves and cleared on load', async () => {
      assert.equal(game.config.get('OBJECT.512.SAVE'), '0');
      assert.ok(parseNoSaveObjectIds(game.config).has(512));
      let captured = null;
      const run = await bootHeadlessGame(game, files, getG00Meta, {
        entryScene: '06.胸に抱いた柔らかなもの＜水織静久＞',
        maxPages: 8,
        maxCommands: 900000,
        maxPollTicks: 50000,
        timeoutMs: 60000,
        realPageFlow: true,
        verifySaveAtPages: new Set(),
        onPageWait(player, pages) {
          if (pages !== 8) return;
          captured = {
            live: player.objects[0].has(512),
            blob: json(player.captureSave(true, true, 0)),
          };
        },
      });
      assert.equal(run.runtimeError, null);
      assert.equal(captured?.live, true, 'chapter 06 stages scratch objects in slot 512');
      assert.equal(
        captured.blob.stageObjects?.[0]?.some(([id]) => id === 512) ?? false,
        false,
        'slot 512 is not serialized',
      );
      assert.equal(
        captured.blob.stageObjects?.[1]?.some(([id]) => id === 512) ?? false,
        false,
        'back slot 512 is not serialized',
      );
      const restored = makeHeadlessGamePlayer(game, files, getG00Meta);
      restored.objects[0].set(512, synthDrawObject('stale-scratch'));
      await restored.restoreSave({...json(captured.blob), waitsForInput: false});
      assert.equal(restored.objects[0].has(512), false, 'fresh load clears slot 512 scratch state');
    });

    await t.test(
      'front and back message object pages save/reload and clear on legacy loads',
      async () => {
        const player = makeHeadlessGamePlayer(game, files, getG00Meta);
        const cmd = (p, args = []) =>
          player.command({path: p, args, named: [], scene: 'test', line: 1});
        assert.equal(
          await cmd([38, 3, -1, 0, 30, -1, 5, 38], ['front.png', 1, 10, 20, 0]),
          0,
          'front message object',
        );
        assert.equal(
          await cmd([37, 3, -1, 0, 30, -1, 6, 38], ['back.png', 1, 30, 40, 0]),
          0,
          'back message object',
        );
        const blob = json(player.captureSave(false, true, 0));
        assert.deepEqual(
          blob.messageObjects?.map(([window, entries]) => [window, entries.map(([id]) => id)]),
          [[0, [5]]],
        );
        assert.deepEqual(
          blob.backMessageObjects?.map(([window, entries]) => [window, entries.map(([id]) => id)]),
          [[0, [6]]],
        );
        const restored = makeHeadlessGamePlayer(game, files, getG00Meta);
        restored.messageObjects.set(0, new Map([[99, synthDrawObject('stale')]]));
        restored.backMessageObjects.set(0, new Map([[98, synthDrawObject('stale')]]));
        await restored.restoreSave({...json(blob), waitsForInput: false});
        assert.equal(restored.messageObjects.get(0)?.get(5)?.name, 'front.png');
        assert.equal(restored.backMessageObjects.get(0)?.get(6)?.name, 'back.png');
        assert.equal(restored.messageObjects.get(0)?.has(99), false);
        assert.equal(restored.backMessageObjects.get(0)?.has(98), false);
        assert.equal(restored.property([37, 3, -1, 0, 30, -1, 6, 3]), 30);
        const legacy = json(blob);
        delete legacy.messageObjects;
        delete legacy.backMessageObjects;
        const legacyRestored = makeHeadlessGamePlayer(game, files, getG00Meta);
        legacyRestored.messageObjects.set(0, new Map([[99, synthDrawObject('stale')]]));
        legacyRestored.backMessageObjects.set(0, new Map([[98, synthDrawObject('stale')]]));
        await legacyRestored.restoreSave({...legacy, waitsForInput: false});
        assert.equal(legacyRestored.messageObjects.size, 0);
        assert.equal(legacyRestored.backMessageObjects.size, 0);
      },
    );
  },
);

test(
  'Sunnyside mounted story 11 _ef_app_macro unused-child movie seek checkpoint',
  {skip: sunnysideSkip},
  async () => {
    const report = await runCorpusEquivalence(sunnyside, {
      entryScene: '11.瞳＜岬鏡子＞',
      saveAtPage: 164,
      advancePages: 13,
      choicePick: 0,
    });
    assertReportOk(report, 'sunnyside story 11 movie seek');
  },
);

test(
  'Sunnyside mounted EXCALL save menu command-boundary round-trip',
  {skip: sunnysideSkip},
  async () => {
    const {game, files, getG00Meta} = await loadSunnyside();
    const out = await checkCommandBoundaryRoundTrip(game, files, getG00Meta, {
      scene: '__sys_saveload',
      trigger: 100,
      maxCommands: 250000,
      maxPollTicks: 5000,
      timeoutMs: 20000,
    });
    assert.equal(out.done, true, 'save menu reached checkpoint');
    assert.equal(out.error, null, String(out.error?.stack ?? ''));
    assert.equal(out.result.runtimeError, null);
    assert.deepEqual(out.diffs, []);
    assert.equal(out.blob?.version, 1);
  },
);
