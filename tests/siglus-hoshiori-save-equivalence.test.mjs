import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {SiglusScenePack} from '../dist/formats/siglus/scene-pack.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {clearSiglusMessageWaitState} from '../dist/engines/siglus/mwnd-flow.js';
import {siglusStageMwndCommand} from '../dist/engines/siglus/mwnd-commands.js';
import {resolveGameDataDir} from './helpers/siglus-headless-boot.mjs';
import {runCorpusEquivalence} from '../tools/siglus-save-equivalence-fuzzer.mjs';

/**
 * Phase 8 deep hoshiori save/reload equivalence: Rikka to Anata
 * (1.1.80.8, direct PE) and Perfect Edition (1.1.137.0, direct PE), with
 * anemoi 1.1.141.3 as the pinned reference binary.
 *
 * Executed deep runs behind this file (headless, no browser):
 * `_01start` save-at 1/5/10/20/40/80/150 advance 3 on both revisions,
 * `k律佳_聖誕祭` save-at 5/20 (Rikka), `a共通_0531` save-at 5/20 and
 * `a共通_0601`/`a共通_0602` save-at 3 (Perfect Edition), choice picks
 * 1/2 on Perfect Edition `_01start`. Every reached checkpoint matched
 * continuous play exactly (deep state + save blob).
 *
 * The cross-version divergences found and fixed here come from the
 * player flag-block serializer, present in all three revisions with
 * the same 31-field copy sequence and stack slots:
 *
 *   1.1.141.3 serializer 0x5a9470 (reads 0x5a94dd..0x5a96b4)
 *   1.1.137.0 serializer 0x59c7e0 (reads 0x59c864..0x59ca8c)
 *   1.1.80.8  serializer 0x625c50 (reads 0x625cd4..0x625efc, -0x30 first
 *             block, tail at +0x454..+0x459 instead of +0x48e..+0x494)
 *
 * 1. The MWND async byte (+0x377 in 1.1.137.0/1.1.141.3, +0x347 in
 *    1.1.80.8; copy position 13, read at 0x5a95a0 / 0x59c945 / 0x625db5)
 *    was not modeled at all: MWND member 31 sets it unconditionally
 *    (1.1.141.3 0x554a19, 1.1.137.0 0x5507f5, 1.1.80.8 0x640afe), the
 *    reveal gate tests it next to +0x375 (cmp at 0x65a79e/0x65a7a7 in
 *    1.1.141.3), and every message clear zeroes it (0x55427d /
 *    0x651088 / 0x57e708). The web port now carries the field through
 *    the MWND dispatcher, the clear, the print gate and capture/restore.
 *
 * 2. Gap bytes the copy sequence skips in every revision were captured
 *    by the web port anyway: scriptFlag96 (+0x495 in 1.1.141.3, +0x48f
 *    in 1.1.137.0; the byte after quakeStopped), scriptFlag68/69/70
 *    (+0x49d..+0x49f) and the mouse-cursor-hide pair (+0x364/+0x368;
 *    +0x334/+0x338 in 1.1.80.8). A native load leaves those live bytes
 *    untouched, so they are no longer captured; legacy blobs that carry
 *    them still restore when present.
 *
 * 3. Backlog history slicing is Gameexe-derived, never name-derived:
 *    MESSAGE_BACK_SAVE.CNT has preset 0 and validator [0,10000] in both
 *    revisions (1.1.80.8 loader push 0x99b780 at 0x528885, validator
 *    push 0x2710 at 0x52889c, preset store at 0x523b36; 1.1.137.0 push
 *    0xafd120 at 0x691e6f, validator at 0x691e86, preset at 0x68baad).
 *    Rikka's Gameexe.dat omits the key, so its saves carry an empty
 *    history slice; Perfect Edition sets CNT=150. The recorder gate
 *    (cmp CNT,0 at 0x57d358 in 1.1.80.8, 0x64fd5b in 1.1.137.0) matches.
 *
 * Synthetic reproductions below are always-on; native and real-game
 * runs skip cleanly when the external volume is not mounted.
 */

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const rikka = corpus.binaries.find((b) => b.id === 'hoshiori-rikka');
const pe = corpus.binaries.find((b) => b.id === 'hoshiori-pe');
const anemoi = corpus.binaries.find((b) => b.id === 'anemoi');
const json = (v) => JSON.parse(JSON.stringify(v));

function openExe(binary, expectedSha) {
  const bytes = fs.readFileSync(binary.exePath);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expectedSha);
  const image = PeImage.parse(bytes);
  assert.equal(image.imageBase, 0x400000n);
  const offset = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
  return {
    bytes,
    bytesAt: (va, size) => {
      const start = offset(va, size);
      return [...bytes.subarray(start, start + size)]
        .map((b) => b.toString(16).padStart(2, '0'))
        .join(' ');
    },
    bodyHash: (va, size) => {
      const start = offset(va, size);
      return createHash('sha256')
        .update(bytes.subarray(start, start + size))
        .digest('hex');
    },
  };
}

for (const [label, binary, sha, checks] of [
  [
    'hoshiori-rikka 1.1.80.8',
    rikka,
    '251c57cecde9613a5da9f3e9a99c23e1a47019f9efacbbf83e215dad829fa2f9',
    (x) => {
      // Flag-block serializer 0x625c50, reads at 0x625cd4..0x625f06.
      assert.equal(
        x.bodyHash(0x625c50, 0x625f0d - 0x625c50),
        '6c6ee857afd0e74ffe37924e82d8ff8fe113cf8c97de1432f70d0982ec845f9f',
      );
      assert.equal(x.bytesAt(0x625cd4, 6), '8a 88 1c 03 00 00', 'pos1 +0x31c');
      assert.equal(x.bytesAt(0x625d68, 6), '8a 88 25 03 00 00', 'scriptAutoMode +0x325');
      assert.equal(x.bytesAt(0x625da1, 6), '8a 88 45 03 00 00', 'msgAsyncMode +0x345');
      assert.equal(x.bytesAt(0x625db5, 6), '8a 88 47 03 00 00', 'MWND async byte +0x347');
      assert.equal(x.bytesAt(0x625eb2, 6), '8a 88 54 04 00 00', 'quakeStopped +0x454');
      assert.equal(x.bytesAt(0x625ec3, 6), '8a 88 55 04 00 00', 'cgTableDisabled +0x455');
      assert.equal(x.bytesAt(0x625efc, 6), '8a 80 59 04 00 00', 'scriptFlag10 +0x459');
      // MWND member 31 sets +0x347=1 unconditionally at 0x640afe.
      assert.equal(x.bytesAt(0x640af9, 12), 'a1 28 5e a0 00 c6 80 47 03 00 00 01');
      // Message clear: cmp +0x346 (once), clear +0x347 at 0x57e708.
      assert.equal(x.bytesAt(0x57e701, 16), '80 ba 46 03 00 00 00 c6 82 47 03 00 00 00 74 09');
      // MESSAGE_BACK_SAVE.CNT loader: key push 0x528885, validator
      // [0,10000] push 0x2710 at 0x52889c, preset 0 store at 0x523b36.
      assert.equal(x.bytesAt(0x528885, 5), '68 80 b7 99 00');
      assert.equal(x.bytesAt(0x52889c, 5), '68 10 27 00 00');
      assert.equal(x.bytesAt(0x523b36, 10), 'c7 83 48 cf 00 00 00 00 00 00');
      assert.equal(x.bytesAt(0x57d358, 7), '83 b8 48 cf 00 00 00', 'recorder CNT gate');
    },
  ],
  [
    'hoshiori-pe 1.1.137.0',
    pe,
    'e34f5b020a85e2108b1b4dc6e253eebdd4148734326f4eeb5ce7f63bbf1d99dd',
    (x) => {
      assert.equal(
        x.bodyHash(0x59c7e0, 0x59ca9d - 0x59c7e0),
        '78f1112b5b22a3e7fdac0e08c1acabc737efb2986e14b8d1d1cd735ab2ab8a50',
      );
      assert.equal(x.bytesAt(0x59c864, 6), '8a 88 4c 03 00 00', 'pos1 +0x34c');
      assert.equal(x.bytesAt(0x59c8f8, 6), '8a 88 55 03 00 00', 'scriptAutoMode +0x355');
      assert.equal(x.bytesAt(0x59c931, 6), '8a 88 75 03 00 00', 'msgAsyncMode +0x375');
      assert.equal(x.bytesAt(0x59c945, 6), '8a 88 77 03 00 00', 'MWND async byte +0x377');
      assert.equal(x.bytesAt(0x59ca42, 6), '8a 88 8e 04 00 00', 'quakeStopped +0x48e');
      assert.equal(x.bytesAt(0x59ca53, 6), '8a 88 90 04 00 00', 'cgTableDisabled +0x490');
      assert.equal(x.bytesAt(0x59ca8c, 6), '8a 80 94 04 00 00', 'scriptFlag10 +0x494');
      assert.equal(x.bytesAt(0x5507f0, 12), 'a1 98 d2 ba 00 c6 80 77 03 00 00 01');
      assert.equal(x.bytesAt(0x691e6f, 5), '68 20 d1 af 00');
      assert.equal(x.bytesAt(0x691e86, 5), '68 10 27 00 00');
      assert.equal(x.bytesAt(0x68baad, 10), 'c7 86 cc 0b 01 00 00 00 00 00');
      assert.equal(x.bytesAt(0x64fd5b, 7), '83 ba cc 0b 01 00 00', 'recorder CNT gate');
    },
  ],
  [
    'anemoi 1.1.141.3 reference',
    anemoi,
    '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
    (x) => {
      // Reveal gate: cmp +0x375 at 0x65a79e, cmp +0x377 at 0x65a7a7.
      assert.equal(x.bytesAt(0x65a79e, 8), '80 b8 75 03 00 00 00 75');
      assert.equal(x.bytesAt(0x65a7a7, 8), '80 b8 77 03 00 00 00 75');
      // MWND31 set at 0x554a19 (+0x377=1 at 0x554a1e).
      assert.equal(x.bytesAt(0x554a19, 12), 'a1 84 1a ae 00 c6 80 77 03 00 00 01');
      // Message clear: cmp +0x376 at 0x554276, clear +0x377 at 0x55427d.
      assert.equal(x.bytesAt(0x554276, 16), '80 b9 76 03 00 00 00 c6 81 77 03 00 00 00 74 09');
    },
  ],
]) {
  test(
    `hoshiori-save(native): ${label} flag-block serializer, MWND31, CNT loader`,
    {
      skip: !fs.existsSync(binary.exePath),
    },
    () => checks(openExe(binary, sha)),
  );
}

test(
  'hoshiori-save(native): Gameexe CNT is data-derived (absent in 1.1.80.8, 150 in 1.1.137.0)',
  {
    skip: !fs.existsSync(rikka.exePath) || !fs.existsSync(pe.exePath),
  },
  () => {
    const cfg = (dir) =>
      new SiglusScenePack(new Uint8Array(fs.readFileSync(`${dir}/Scene.pck`))).configuration(
        new Uint8Array(fs.readFileSync(`${dir}/Gameexe.dat`)),
      );
    assert.equal(cfg(rikka.gameDir).get('MESSAGE_BACK_SAVE.CNT'), undefined);
    assert.equal(cfg(pe.gameDir).get('MESSAGE_BACK_SAVE.CNT'), '150');
    assert.equal(cfg(rikka.gameDir).get('SAVE.CNT'), '111');
    assert.equal(cfg(pe.gameDir).get('SAVE.CNT'), '111');
  },
);

/** Compact SiglusPlayer double carrying the full save/restore surface. */
function makePlayer(overrides = {}) {
  const player = Object.create(SiglusPlayer.prototype);
  Object.assign(player, {
    game: {
      config: new Map(),
      files: new Map(),
      saveKey: 'hoshiori-save-eq',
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
      loadMessage: async () => {},
      closeMessage: () => {},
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
      setMessageDisplayed() {},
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
    excallFlagSize: undefined,
    skipTriggerArmed: false,
    skipTriggerFired: false,
    msgAsyncMode: false,
    msgAsyncModeOnce: false,
    msgAsyncMode377: false,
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
    objectsDirty: false,
    objectMoves: undefined,
    messageObjectsDirty: false,
    messageHiddenState: undefined,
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
  return player;
}

test('hoshiori-save: MWND async byte +0x377 round-trips into a fresh player', async () => {
  const src = makePlayer({msgAsyncMode377: true, msgAsyncMode: true});
  const blob = json(src.captureSave(false, true, 0));
  assert.equal(blob.controls.msgAsyncMode377, true, 'copied at 0x625db5 / 0x59c945 / 0x5a95a0');
  const dst = makePlayer();
  await dst.restoreSave(json(blob));
  assert.equal(dst.msgAsyncMode377, true);
  assert.equal(dst.msgAsyncMode, true);
  assert.deepEqual(
    json(dst.captureSave(false, true, 0)).controls,
    blob.controls,
    'flag block idempotent across capture/restore',
  );
  // Absent in a legacy blob: fresh player stays at the init default.
  const legacy = json(blob);
  delete legacy.controls.msgAsyncMode377;
  delete legacy.controls.msgAsyncMode;
  const fresh = makePlayer();
  await fresh.restoreSave(legacy);
  assert.equal(fresh.msgAsyncMode377, false);
});

test('hoshiori-save: MWND member 31 sets +0x377, message clear zeroes it', async () => {
  const state = {msgAsyncMode377: false, display: {messageWindow: 0}};
  const result = await siglusStageMwndCommand(
    state,
    {path: [37, 2, -1, 0, 31], args: [], named: [], scene: 'main', line: 1},
    [37, 2, -1, 0, 31],
    [],
  );
  assert.equal(result, 0);
  assert.equal(state.msgAsyncMode377, true, '0x554a19 / 0x5507f5 / 0x640afe');

  // Message clear (0x55427d): +0x377 cleared unconditionally; the
  // persistent async byte survives unless the once flag is set.
  const clearing = {
    skipTriggerFired: true,
    msgAsyncMode: true,
    msgAsyncModeOnce: false,
    msgAsyncMode377: true,
    autoModeMojiCnt: 9,
    voiceAutoWaitBypassWindow: 0,
  };
  clearSiglusMessageWaitState(clearing, 0);
  assert.equal(clearing.msgAsyncMode377, false);
  assert.equal(clearing.msgAsyncMode, true, 'persistent async survives a clear');
  assert.equal(clearing.skipTriggerFired, false);
});

test('hoshiori-save: print gate treats +0x377 as async reveal (0x65a79e)', async () => {
  const seen = [];
  const player = makePlayer({msgAsyncMode377: true, speed: 10});
  player.revealRun = async (_value, _chars, _speed, asyncMode) => {
    seen.push(asyncMode);
  };
  player.print('hello');
  await player.asyncReveal;
  assert.deepEqual(seen, [true], 'MWND async byte makes reveal non-blocking');

  const seenSync = [];
  const syncPlayer = makePlayer({speed: 10});
  syncPlayer.revealRun = async (_value, _chars, _speed, asyncMode) => {
    seenSync.push(asyncMode);
  };
  await syncPlayer.print('hello');
  assert.deepEqual(seenSync, [false], 'no async byte: blocking reveal');
});

test('hoshiori-save: gap bytes (flag96/68/69/70, cursor-hide pair) are not captured', async () => {
  const src = makePlayer({
    scriptFlag96: true,
    scriptFlag68: true,
    scriptFlag69: true,
    scriptFlag70: true,
    scriptMouseCursorHideOnoff: 1,
    scriptMouseCursorHideTime: 2500,
  });
  const blob = json(src.captureSave(false, true, 0));
  const text = JSON.stringify(blob.controls ?? {});
  for (const key of [
    'scriptFlag96',
    'scriptFlag68',
    'scriptFlag69',
    'scriptFlag70',
    'scriptMouseCursorHideOnoff',
    'scriptMouseCursorHideTime',
  ])
    assert.ok(!text.includes(`"${key}"`), `${key} outside the serializer copy sequence`);

  // Fresh player: init defaults survive (native fresh-process load).
  const fresh = makePlayer();
  await fresh.restoreSave(json(blob));
  assert.equal(fresh.scriptFlag96, false);
  assert.equal(fresh.scriptFlag68, false);
  assert.equal(fresh.scriptFlag69, false);
  assert.equal(fresh.scriptFlag70, false);
  assert.equal(fresh.scriptMouseCursorHideOnoff, -1);
  assert.equal(fresh.scriptMouseCursorHideTime, -1);

  // Same player: live gap bytes survive the load untouched.
  await src.restoreSave(json(blob));
  assert.equal(src.scriptFlag96, true, 'live +0x495 survives a same-player load');
  assert.equal(src.scriptFlag68, true);
  assert.equal(src.scriptFlag69, true);
  assert.equal(src.scriptFlag70, true);
  assert.equal(src.scriptMouseCursorHideOnoff, 1);
  assert.equal(src.scriptMouseCursorHideTime, 2500);

  // Legacy web blobs carrying the fields still restore them.
  const legacy = json(blob);
  legacy.controls = {
    ...legacy.controls,
    scriptFlag96: true,
    scriptFlag68: true,
    scriptMouseCursorHideOnoff: 2,
    scriptMouseCursorHideTime: 700,
  };
  const legacyDst = makePlayer();
  await legacyDst.restoreSave(legacy);
  assert.equal(legacyDst.scriptFlag96, true);
  assert.equal(legacyDst.scriptFlag68, true);
  assert.equal(legacyDst.scriptMouseCursorHideOnoff, 2);
  assert.equal(legacyDst.scriptMouseCursorHideTime, 700);
});

test('hoshiori-save: serializer tail fields round-trip (quake/cg/bgmfade/autosave)', async () => {
  const src = makePlayer({
    quakeStopped: true,
    cgTableDisabled: true,
    scriptBgmFade: true,
    scriptAutoSavePointDisabled: true,
  });
  const blob = json(src.captureSave(false, true, 0));
  assert.equal(blob.controls.quakeStopped, true, 'tail pos27 (+0x454/+0x48e/+0x494)');
  assert.equal(blob.controls.cgTableDisabled, true, 'tail pos28 (+0x455/+0x490/+0x496)');
  assert.equal(blob.controls.scriptBgmFade, true, 'tail pos29 (+0x456/+0x491/+0x497)');
  assert.equal(
    blob.controls.scriptAutoSavePointDisabled,
    true,
    'tail pos30 (+0x457/+0x492/+0x498)',
  );
  const dst = makePlayer();
  await dst.restoreSave(json(blob));
  assert.equal(dst.quakeStopped, true);
  assert.equal(dst.cgTableDisabled, true);
  assert.equal(dst.scriptBgmFade, true);
  assert.equal(dst.scriptAutoSavePointDisabled, true);
});

test('hoshiori-save: MESSAGE_BACK_SAVE.CNT slices history (absent=0, PE=150)', () => {
  const mk = (t) => ({name: '', text: [{text: t}], voices: []});
  const entries = [mk('a'), mk('b'), mk('c'), mk('d')];
  const noCnt = makePlayer({backlog: [...entries]});
  noCnt.game.config = new Map();
  assert.equal(
    json(noCnt.captureSave(false, true, 0)).history?.length ?? 0,
    0,
    'preset 0 (0x523b36 / 0x68baad): empty slice',
  );
  const cnt2 = makePlayer({backlog: [...entries]});
  cnt2.game.config = new Map([['MESSAGE_BACK_SAVE.CNT', '2']]);
  assert.deepEqual(
    json(cnt2.captureSave(false, true, 0)).history.map((e) => e.text[0].text),
    ['c', 'd'],
    'last CNT rows ride the save (gate 0x65a905)',
  );
  const cnt150 = makePlayer({backlog: [...entries]});
  cnt150.game.config = new Map([['MESSAGE_BACK_SAVE.CNT', '150']]);
  assert.deepEqual(
    json(cnt150.captureSave(false, true, 0)).history.map((e) => e.text[0].text),
    ['a', 'b', 'c', 'd'],
  );
});

// ---------------------------------------------------------------------------
// Real checkpoints (skip cleanly when the volume is unmounted).

const REAL_CHECKPOINTS = [
  {binary: rikka, saveAt: 1, advance: 3, entryScene: '_01start'},
  {binary: rikka, saveAt: 5, advance: 3, entryScene: '_01start'},
  {binary: rikka, saveAt: 5, advance: 3, entryScene: 'k律佳_聖誕祭'},
  {binary: pe, saveAt: 1, advance: 3, entryScene: '_01start'},
  {binary: pe, saveAt: 5, advance: 3, entryScene: '_01start'},
  {binary: pe, saveAt: 5, advance: 3, entryScene: 'a共通_0531'},
];

for (const cp of REAL_CHECKPOINTS) {
  const dataDir = resolveGameDataDir(cp.binary.gameDir);
  test(
    `hoshiori-save(real): ${cp.binary.id} ${cp.entryScene} save@${cp.saveAt} advance@${cp.advance} equals uninterrupted play`,
    {skip: dataDir === null || !fs.existsSync(cp.binary.exePath)},
    async (t) => {
      const report = await runCorpusEquivalence(cp.binary, {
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
