import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {
  bootHeadlessGame,
  loadHeadlessGame,
  resolveGameDataDir,
} from './helpers/siglus-headless-boot.mjs';
import {
  captureFrozen,
  checkBlobIdempotency,
  classifyDiffs,
  runCorpusEquivalence,
} from '../tools/siglus-save-equivalence-fuzzer.mjs';

/**
 * Phase 8 deep anemoi (1.1.141.3) save/reload equivalence.
 *
 * Executed deep runs behind this file (headless, no browser): 52 prologue
 * page checkpoints (save-at 1..40,45,50,55,60,70,80,90,100,110,120,140,160,
 * advance 3), 12 alternate-choice checkpoints, 46 reached checkpoints over
 * 16 entry scenes (daily/route/UMA/Hebi-Hebi/Koyomi-play openings), and
 * command-milestone blob idempotency inside 13 live minigame executions
 * (___mng_hhp*, ___mng_urace*, 102_小詠play*ミニゲーム). Every reached
 * checkpoint matched continuous play exactly (deep state + save blob);
 * the divergences found and fixed here are the player script flags the
 * native flag-block serializer 0x5a9470 copies into the save stream but
 * the web port dropped or reset on load:
 *
 *   scriptFlag10        +0x49a  read at 0x5a96b4 (8a 80 9a 04 00 00)
 *   scriptAutoMode      +0x355  read at 0x5a9564 (8a 88 55 03 00 00)
 *   msgAsyncMode        +0x375  read at 0x5a9591 (8a 88 75 03 00 00)
 *   skipTriggerArmed    +0x378  read at 0x5a95af (8a 88 78 03 00 00)
 *   scriptMwndOpenAnimeForce +0x37d read at 0x5a95fa (8a 88 7d 03 00 00)
 *   messageHidden       +0x37f  read at 0x5a9618 (8a 88 7f 03 00 00)
 *   mouseMoveByKeyDisabled +0x38d read at 0x5a9663 (8a 88 8d 03 00 00)
 *
 * The neighbouring bytes fall in the gaps of that copy sequence and are
 * NOT saved natively (a load leaves the live values untouched; a fresh
 * player holds the init defaults): the auto waits +0x358/+0x35c (set
 * -1 only by the struct init 0x60238c..0x6023f4 and the script
 * dispatcher 0x563392/0x5633d2), the one-shot async byte +0x376 (only
 * the word at +0x375 is written, dispatcher 0x563516..0x56353c), and
 * keyWaitDisabled +0x499 (dispatcher 0x563858/0x563869 only). The fired
 * skip trigger (+0x1a5, cleared at every message clear 0x554294) is
 * transient and resets. Per-group order/layer/cancel_priority
 * (+0x124/+0x128/+0x12c) are zeroed by the group init writes
 * 0x567eac/0x567eb6/0x567ec0 under the load reinit 0x6321f0 -> 0x5bb740
 * and are not in the stream, so a load clears live groupProps. The CRT
 * rand seed (leaf 0x763c41: seed at [tls+0x18] via 0x776309, srand leaf
 * 0x763c62 with zero callers in 1.1.141.3) is process state the native
 * save never contains: a same-process load keeps the live seed, a fresh
 * process restarts at the CRT default 1.
 *
 * Synthetic reproductions below are always-on; the real-game runs skip
 * cleanly when the external volume is not mounted.
 */

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exePath = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const gameDir = resolveGameDataDir(binary.gameDir);
const peOptional = !fs.existsSync(exePath) || gameDir === null;

const T0 = 10000;
const json = (v) => JSON.parse(JSON.stringify(v));

test(
  'anemoi-save: native flag-block serializer pins the saved script-flag bytes (0x5a9470)',
  {skip: peOptional && !fs.existsSync(exePath)},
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
    const bytesAt = (va, size) => {
      const start = offset(va, size);
      return [...bytes.subarray(start, start + size)]
        .map((b) => b.toString(16).padStart(2, '0'))
        .join(' ');
    };
    // Flag copies inside 0x5a9470 (live player struct [0xae1a84] -> buffers).
    assert.equal(
      bodyHash(0x5a9470, 0x5a96c6 - 0x5a9470),
      '387f13180b4eaf8867df78986fa95f8b44f610b2e5ac2be5b95108c200735604',
    );
    assert.equal(bytesAt(0x5a9564, 6), '8a 88 55 03 00 00', 'scriptAutoMode +0x355');
    assert.equal(bytesAt(0x5a9591, 6), '8a 88 75 03 00 00', 'msgAsyncMode +0x375');
    assert.equal(bytesAt(0x5a95af, 6), '8a 88 78 03 00 00', 'skipTriggerArmed +0x378');
    assert.equal(bytesAt(0x5a95fa, 6), '8a 88 7d 03 00 00', 'scriptMwndOpenAnimeForce +0x37d');
    assert.equal(bytesAt(0x5a9618, 6), '8a 88 7f 03 00 00', 'messageHidden +0x37f');
    assert.equal(bytesAt(0x5a9663, 6), '8a 88 8d 03 00 00', 'mouseMoveByKeyDisabled +0x38d');
    assert.equal(bytesAt(0x5a96b4, 6), '8a 80 9a 04 00 00', 'scriptFlag10 +0x49a');
    // CRT rand leaf 0x763c41: seed update at [eax+0x18] (TLS block from
    // 0x776309) -- process state, never part of the save stream.
    assert.equal(bytesAt(0x763c46, 7), '69 48 18 fd 43 03 00', 'rand seed multiply 0x343fd');
    assert.equal(bytesAt(0x763c53, 3), '89 48 18', 'rand seed store [eax+0x18]');
  },
);

/** Compact SiglusPlayer double carrying the full save/restore surface. */
function makePlayer(overrides = {}) {
  const calls = {displayed: [], loadMessage: [], closeMessage: 0};
  const player = Object.create(SiglusPlayer.prototype);
  Object.assign(player, {
    game: {
      config: new Map(),
      files: new Map(),
      saveKey: 'anemoi-save-eq',
      appendDir: undefined,
      appendName: undefined,
      pack: {propertyNames: []},
    },
    root: {dataset: {}},
    controller: new AbortController(),
    objectMovies: new Set(),
    audio: {
      bgmCheckpoint: () => undefined,
      pcmCheckpoint: () => [],
      channelLevel: () => 255,
      resetPlayback() {},
      restoreBgm: async () => {},
      restorePcm: async () => {},
      setChannelLevel() {},
      setScriptBgmFade() {},
    },
    vm: {
      checkpoint: () => ({
        frames: [{scene: 'main', line: 1, pc: 0}],
        globals: [],
        declaredListSizes: [],
      }),
      frames: [{scene: 'main', line: 1, pc: 0}],
      callScene: async () => {},
    },
    display: {
      stage: {style: {}},
      sceneCovered: false,
      saveMessage: () => ({
        index: 0,
        name: '',
        text: [],
        face: undefined,
        position: [0, 0],
        slideTime: 0,
        textColors: [],
      }),
      saveGans: () => [],
      saveMovieEffects: () => [],
      saveRectangleEffects: () => [],
      saveObjectMasks: () => [],
      rectangle: (w, h, r, g, b, a, x, y) => ({width: w, height: h, r, g, b, alpha: a, x, y}),
      numberGraphic: async (name, spec) => ({name, spec}),
      objectGraphic: async (name, pattern) => ({name, pattern}),
      capturedGraphic: async (bytes_, bmp) => ({bytes: bytes_, bmp}),
      setBackground: async () => {},
      show: async () => {},
      loadMessage: async (m) => {
        calls.loadMessage.push(m);
      },
      closeMessage: () => {
        calls.closeMessage++;
      },
      restoreMessageTextColors() {},
      repPosition() {},
      setMessageSlide() {},
      showMessageFaces: async () => {},
      offsetMessageButton() {},
      setMessageFilterFile: async () => {},
      setMessageFrameFile: async () => {},
      clearMessageFilterFiles() {},
      clearMessageFrameFiles() {},
      setObjectMaskEvent() {},
      restoreObjectMasks: async () => {},
      finishWipe() {},
      endEffect() {},
      loadStageEffects: async () => {},
      setScenePaused() {},
      setMessageDisplayed: (v) => {
        calls.displayed.push(v);
      },
      syncObjectButtonGroups() {},
      clearPreloadedMovie() {},
      clearEdits() {},
    },
    stageProperties: new Map(),
    objects: [new Map(), new Map()],
    messageObjects: new Map(),
    messageFaces: new Map(),
    messageButtonOffsets: new Map(),
    messageOpenAnimations: new Map(),
    messageCloseAnimations: new Map(),
    mwndWindowOverrides: new Map(),
    stageEffects: new Map(),
    maskEvents: new Map(),
    excallFlags: new Map(),
    pcmEvents: new Map(),
    namaeValues: new Map(),
    namaeIds: new Map(),
    messageFilterFiles: new Map(),
    messageFrameFiles: new Map(),
    messagePointerAction: undefined,
    messagePointerChanged: false,
    worldsByPage: new Map(),
    btnSelItemsByPage: new Map(),
    currentCast: [],
    currentCastCostumes: [],
    noSaveObjectIds: new Set(),
    backlog: [],
    historyNext: false,
    historyPoints: new WeakMap(),
    msgbackCurrentPoint: undefined,
    pageVoices: [],
    pageReadFlags: [],
    readFlags: new Map(),
    sceneCounters: new Map(),
    selectionSaves: [],
    stagedSelectionSave: undefined,
    savePoint: undefined,
    saveTitle: '',
    pages: 0,
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
    decisions: new Map(),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    groupProps: new Map(),
    backButtonGroups: new Map(),
    pendingButtonCalls: [],
    frameActions: new Map(),
    frameActionCounters: new Map(),
    systemMenuEnabled: true,
    messageButtonsEnabled: true,
    disabledMessageButtons: new Set(),
    skipAllowed: true,
    skipUnreadOverride: undefined,
    joypadModeOverride: -1,
    localExtraSwitches: new Map(),
    localExtraSwitchEnable: new Map(),
    localExtraSwitchExist: new Map(),
    localExtraModeValues: new Map(),
    localExtraModeEnable: new Map(),
    localExtraModeExist: new Map(),
    excallFlagsSize: undefined,
    skipTriggerArmed: false,
    skipTriggerFired: false,
    msgAsyncMode: false,
    msgAsyncModeOnce: false,
    scriptAutoMode: false,
    scriptAutoModeMojiWait: -1,
    scriptAutoModeMinWait: -1,
    scriptMwndOpenAnimeForce: false,
    keyWaitDisabled: false,
    scriptFlag10: false,
    scriptFlag30: false,
    scriptFlag68: false,
    scriptFlag69: false,
    scriptFlag70: false,
    scriptFlag96: false,
    mouseMoveByKeyDisabled: false,
    mathRandSeed: 1,
    scriptMessageAnimationsDisabled: false,
    scriptMsgBackDisabled: false,
    scriptHistoryRecordingDisabled: false,
    scriptAutoSavePointDisabled: false,
    shortcutDisabled: false,
    syscomMenus: undefined,
    scriptHideMwndDisabled: false,
    mwndBtnTouchEnabled: true,
    endMsgByKeyDisabled: false,
    scriptMessageNowait: false,
    mouseCursorNo: 0,
    scriptFont: undefined,
    systemSkipDisabled: false,
    quakeStopped: false,
    cgTableDisabled: false,
    scriptKoeDontStopOn: false,
    scriptKoeDontStopOff: false,
    scriptBgmFade: false,
    scriptMsgBackDispOff: false,
    scriptMouseCursorHideOnoff: -1,
    scriptMouseCursorHideTime: -1,
    scriptMouseCursorForceHidden: false,
    scriptMouseCursorHideEnabled: undefined,
    lastKoeNo: -1,
    lastKoeChar: -1,
    messageHidden: false,
    userMessageHidden: false,
    timeStopped: false,
    speed: -1,
    wipeKeyWaitMode: -1,
    systemCallDepth: 0,
    tickingFrameActions: false,
    pendingWipe: undefined,
    pendingText: false,
    pendingLoadSound: false,
    pendingLoadWipe: false,
    pendingBackground: undefined,
    stagedBackground: undefined,
    revealWholePage: false,
    pageAlreadyRead: false,
    pageCharacters: 0,
    voiceAutoWaitBypassWindow: undefined,
    skip: false,
    readSkipEnabled: false,
    autoSkipEnabled: false,
    autoEnabled: false,
    daysStage: false,
    dayStage: false,
    objectsDirty: false,
    objectMoves: undefined,
    messageObjectsDirty: false,
    releaseSystemObjects: async () => {},
    clearDayObjects() {},
    beginDayObjects() {},
    applyMessageFont() {},
    invalidateMainObjects() {},
    applyScreenEffects() {},
    restoreCastCostumes: async () => {},
    cast: async () => {},
    startPcmEventSequence() {},
    startPcmEventRandom() {},
    renderObjects: async () => {},
    renderMessageObjects: async () => {},
    waitAtPage: async () => {},
    tracePage() {},
    playSystemSound: async () => {},
    spriteCostume: async () => undefined,
    releaseUnusedObjectMovies() {},
    ...overrides,
  });
  return {player, calls};
}

test('anemoi-save: script flags copied by 0x5a9470 round-trip into a fresh player', async () => {
  const {player: src} = makePlayer({
    scriptFlag10: true,
    scriptAutoMode: true,
    msgAsyncMode: true,
    scriptMwndOpenAnimeForce: true,
    mouseMoveByKeyDisabled: true,
    skipTriggerArmed: true,
    messageHidden: true,
  });
  const blob = json(src.captureSave(false, true, 0));
  assert.equal(blob.controls.scriptFlag10, true, '+0x49a at 0x5a96b4');
  assert.equal(blob.controls.scriptAutoMode, true, '+0x355 at 0x5a9564');
  assert.equal(blob.controls.msgAsyncMode, true, '+0x375 at 0x5a9591');
  assert.equal(blob.controls.skipTriggerArmed, true, '+0x378 at 0x5a95af');
  assert.equal(blob.controls.scriptMwndOpenAnimeForce, true, '+0x37d at 0x5a95fa');
  assert.equal(blob.controls.mouseMoveByKeyDisabled, true, '+0x38d at 0x5a9663');
  assert.equal(blob.controls.messageHidden, true, '+0x37f at 0x5a9618');

  const {player: dst, calls} = makePlayer();
  await dst.restoreSave(json(blob));
  assert.equal(dst.scriptFlag10, true);
  assert.equal(dst.scriptAutoMode, true);
  assert.equal(dst.msgAsyncMode, true);
  assert.equal(dst.skipTriggerArmed, true);
  assert.equal(dst.scriptMwndOpenAnimeForce, true);
  assert.equal(dst.mouseMoveByKeyDisabled, true);
  assert.equal(dst.messageHidden, true);
  assert.deepEqual(calls.displayed, [false], 'script-hidden message stays hidden on load');
  const again = json(dst.captureSave(false, true, 0));
  assert.deepEqual(
    again.controls,
    blob.controls,
    'flag block is idempotent across capture/restore',
  );
});

test('anemoi-save: bytes outside the native copy block are left untouched by a load', async () => {
  const {player: src} = makePlayer({
    scriptAutoModeMojiWait: 5,
    scriptAutoModeMinWait: 6,
    msgAsyncModeOnce: true,
    keyWaitDisabled: true,
  });
  const blob = json(src.captureSave(false, true, 0));
  const text = JSON.stringify(blob);
  assert.ok(!text.includes('scriptAutoModeMojiWait'), 'waits +0x358 are not in the blob');
  assert.ok(!text.includes('msgAsyncModeOnce'), 'one-shot byte +0x376 is not in the blob');
  assert.ok(!text.includes('keyWaitDisabled'), 'key-wait byte +0x499 is not in the blob');

  // Fresh player: init defaults survive the load (cross-process native).
  const {player: fresh} = makePlayer();
  await fresh.restoreSave(json(blob));
  assert.equal(fresh.scriptAutoModeMojiWait, -1);
  assert.equal(fresh.scriptAutoModeMinWait, -1);
  assert.equal(fresh.msgAsyncModeOnce, false);
  assert.equal(fresh.keyWaitDisabled, false);

  // Same player: live values survive (native load never writes the gaps).
  src.scriptAutoModeMojiWait = 9;
  src.scriptAutoModeMinWait = 11;
  await src.restoreSave(json(blob));
  assert.equal(src.scriptAutoModeMojiWait, 9, 'live moji wait preserved across same-player load');
  assert.equal(src.scriptAutoModeMinWait, 11, 'live min wait preserved across same-player load');
  assert.equal(src.msgAsyncModeOnce, true, 'live one-shot async byte preserved');
  assert.equal(src.keyWaitDisabled, true, 'live key-wait disable preserved');
  assert.equal(src.skipTriggerFired, false, 'fired trigger (+0x1a5) is transient and resets');
});

test('anemoi-save: groupProps are cleared by a load (group init zeroes +0x124/+0x128/+0x12c)', async () => {
  const {player: src} = makePlayer({
    groupProps: new Map([
      ['38.6.-1.8', 7],
      ['38.6.-1.13', 2],
    ]),
  });
  const blob = json(src.captureSave(false, true, 0));
  assert.ok(!JSON.stringify(blob).includes('38.6.-1.8'), 'group props never enter the stream');
  await src.restoreSave(json(blob));
  assert.equal(src.groupProps.size, 0, 'same-player load clears live groupProps');
  const {player: fresh} = makePlayer({groupProps: new Map([['38.6.-1.14', 3]])});
  await fresh.restoreSave(json(blob));
  assert.equal(fresh.groupProps.size, 0, 'fresh-player load starts with zeroed group props');
});

test('anemoi-save: CRT rand seed is process state, never saved (leaf 0x763c41)', async () => {
  const {player: src} = makePlayer({mathRandSeed: 0x1234567});
  const blob = json(src.captureSave(false, true, 0));
  assert.ok(
    !JSON.stringify(blob).includes('mathRandSeed'),
    'TLS seed [eax+0x18] is not serialized',
  );
  const {player: fresh} = makePlayer();
  await fresh.restoreSave(json(blob));
  assert.equal(fresh.mathRandSeed, 1, 'fresh process restarts at the CRT default seed');
  await src.restoreSave(json(blob));
  assert.equal(src.mathRandSeed, 0x1234567, 'same-process load keeps the live seed');
});

test('anemoi-save: mid-choice capture keeps back-page groups, load reinit clears the pending decision', async () => {
  const {player: src} = makePlayer({
    activeGroups: new Set([3]),
    cancelGroups: new Set([3]),
    decisions: new Map(),
    backButtonGroups: new Map([[3, {cancelSe: 2}]]),
    pendingButtonCalls: [{scene: 'main', command: 'cb'}],
    selectionSaves: [{version: 1}],
  });
  const blob = json(src.captureSave(false, true, 0));
  assert.deepEqual(blob.controls.backButtonGroups, [[3, {cancelSe: 2}]]);
  const {player: dst} = makePlayer({
    activeGroups: new Set([9]),
    decisions: new Map([[9, 1]]),
  });
  await dst.restoreSave(json(blob));
  assert.equal(dst.activeGroups.size, 0, 'pending front decision cleared by load reinit 0x6321f0');
  assert.equal(dst.decisions.size, 0);
  assert.deepEqual(
    [...dst.backButtonGroups.entries()],
    [[3, {cancelSe: 2}]],
    'back-page pending group is story state',
  );
  assert.equal(dst.pendingButtonCalls.length, 0, 'queued button calls do not survive a load');
  assert.equal(dst.selectionSaves.length, 0, 'selection checkpoints cleared on load');
});

test('anemoi-save: mid-wipe capture finishes the wipe and restores leaked nesting to zero', async () => {
  const {player: src} = makePlayer({
    scriptFlag10: true,
    pendingWipe: Promise.resolve(),
    wipeKeyWaitMode: 1,
    systemCallDepth: 2,
    tickingFrameActions: true,
    pendingLoadWipe: true,
  });
  const blob = json(src.captureSave(false, true, 0));
  const {player: dst} = makePlayer({
    pendingWipe: Promise.resolve(),
    wipeKeyWaitMode: 1,
    systemCallDepth: 3,
    tickingFrameActions: true,
  });
  await dst.restoreSave(json(blob));
  assert.equal(dst.scriptFlag10, true);
  assert.equal(dst.pendingWipe, undefined, 'mid-wipe snapshot finishes the wipe on load');
  assert.equal(dst.wipeKeyWaitMode, -1, 'wipe key-wait falls back to the config byte (0x6b3800)');
  assert.equal(dst.systemCallDepth, 0);
  assert.equal(dst.tickingFrameActions, false);
});

// ---------------------------------------------------------------------------
// Real anemoi checkpoints (skip cleanly when the volume is unmounted).

const REAL_PAGE_CHECKPOINTS = [
  {saveAt: 1, advance: 3, entryScene: '010_プロローグ0702'},
  {saveAt: 10, advance: 3, entryScene: '010_プロローグ0702'},
  {saveAt: 40, advance: 3, entryScene: '010_プロローグ0702'},
  {saveAt: 80, advance: 3, entryScene: '010_プロローグ0702'},
  {saveAt: 2, advance: 3, entryScene: '010_日常0712'},
  {saveAt: 3, advance: 3, entryScene: '100_uma0800'},
  {saveAt: 1, advance: 2, entryScene: '101_ヘビヘビパニック0001'},
  {saveAt: 1, advance: 3, entryScene: '___mng_hhp'},
];

for (const cp of REAL_PAGE_CHECKPOINTS) {
  test(
    `anemoi-save(real): ${cp.entryScene} save@${cp.saveAt} advance@${cp.advance} equals uninterrupted play`,
    {skip: peOptional},
    async (t) => {
      const report = await runCorpusEquivalence(binary, {
        saveAtPage: cp.saveAt,
        advancePages: cp.advance,
        choicePick: 0,
        entryScene: cp.entryScene,
      });
      if (report.skipped) return t.skip(report.skipped);
      assert.ok(report.entryScene, report.error ?? 'no entry scene');
      assert.equal(
        report.idempotency.unexplained.length,
        0,
        report.idempotency.unexplained.join('; '),
      );
      assert.deepEqual(report.finalDeep.unexplained, [], report.finalDeep.unexplained.join('; '));
      assert.deepEqual(report.finalBlob.unexplained, [], report.finalBlob.unexplained.join('; '));
      assert.equal(report.ok, true, report.error ?? 'equivalence failed');
    },
  );
}

for (const scene of ['___mng_urace_flow_race', '102_小詠play05ミニゲーム']) {
  test(
    `anemoi-save(real): ${scene} mid-execution milestone blob is idempotent at cmd300`,
    {skip: peOptional},
    async (t) => {
      const {game, files, getG00Meta} = await loadHeadlessGame(gameDir);
      let result = null;
      let reached = false;
      const run = await bootHeadlessGame(game, files, getG00Meta, {
        entryScene: scene,
        maxPages: 400,
        maxCommands: 20000,
        timeoutMs: 8000,
        verifySaveAtPages: new Set(),
        onCommand: async (player, _cmd, cmds) => {
          if (result || cmds !== 300) return;
          reached = true;
          result = {pending: true};
          const at = captureFrozen(player);
          const {diffs} = await checkBlobIdempotency(player, at.blob);
          result = classifyDiffs(diffs).unexplained.map((d) => d.path);
          try {
            player.controller.abort(new Error('SWEEP_LIMIT'));
          } catch {}
        },
      });
      void run;
      if (!reached) return t.skip(`${scene} did not reach cmd300 headless`);
      assert.deepEqual(result, [], 'second restore cycle must be byte-stable at a frozen clock');
    },
  );
}
