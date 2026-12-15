import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {SiglusScenePack} from '../dist/formats/siglus/scene-pack.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {siglusHistoryCapacity} from '../dist/engines/siglus/backlog-state.js';
import {resolveGameDataDir} from './helpers/siglus-headless-boot.mjs';
import {runCorpusEquivalence} from '../tools/siglus-save-equivalence-fuzzer.mjs';

/**
 * Phase 8 deep save/reload equivalence: fortune-world (1.1.137.0,
 * SdWrap-embedded PE) and angel-beats (1.1.80.7, packed PE), the
 * earliest revision in the corpus.
 *
 * Executed deep runs behind this file (headless, no browser; every
 * reached checkpoint matched continuous play exactly in deep state and
 * save blob): fortune-world 30 checkpoints (`_start` save-at
 * 1/2/3/5/8/10/15/20/30/40/60/80/100/120/160, `00シナリオフロー`
 * 1/5/20, `01_序章１青春終わるそして始まる` 1/5/20,
 * `02_序章２悲劇と喜劇の幕があけ` 1/5/20, `_start` choice-picks 1/2
 * at 20/40/80), angel-beats 23 (`00_ab01b_day01` 1/2/3/5/8/10/15/20/
 * 30/40 and choice-picks 1/2 at 20/40, `00_ab03a_day03` 1/5/20,
 * `00_ab04a_day04` 1/5/20, `00_ab05a_day05` 1/5/20; save-at 60+
 * on `00_ab01b_day01` never reaches its final page in continuous
 * play either — the scene stalls at page 53 — so those checkpoints
 * are excluded rather than counted). The subset below stays
 * always-on when the volumes are mounted.
 *
 * Native ground truth (objdump-verified): fortune-world's real
 * SiglusEngine 1.1.137.0 PE32 payload sits statically at file offset
 * 0x1c000 of the SdWrap outer file and its .text section is
 * byte-identical to the direct-PE hoshiori-pe 1.1.137.0 build (only
 * .data/.rsrc differ), so the player flag-block serializer is the
 * same function 0x59c7e0 (reads 0x59c864 for +0x34c through 0x59ca8c
 * for +0x494, MWND async byte +0x377 read at 0x59c945, gap byte
 * scriptFlag96 at +0x48f before the tail block). MWND member 31 sets
 * +0x377=1 at 0x5507f0, every message clear zeroes it (cmp +0x376 /
 * clear +0x377 at 0x651081), and the reveal gate tests +0x375/+0x377
 * at 0x64fcac/0x64fcb5. Its MSGBK.HISTORY_CNT loader key push is at
 * 0x693fe4 with validator push 0x400 ([0,1024]) at 0x693ffb, store
 * +0xa47f78 at 0x694017 and preset-256 store at 0x68c6f4; its
 * MESSAGE_BACK_SAVE.CNT loader matches hoshiori-pe (key push
 * 0x691e6f, validator 0x2710 at 0x691e86, preset 0 at 0x68baad over
 * +0x10bcc, recorder gate at 0x64fd5b). Angel-beats 1.1.80.7 is a
 * statically packed PE (unnamed first section, .detour, sitvnkto /
 * gsjibryo packer sections, entry RVA 0x51da000 inside the second
 * gsjibryo section): its engine code is not statically exposed, so
 * no per-build serializer VA exists for it and none is fabricated
 * here — the nearest unpacked revision 1.1.80.8 (serializer
 * 0x625c50, pinned in siglus-hoshiori-save-equivalence) pins the
 * same 31 copy positions, and every angel-beats behavior below is
 * derived from its Gameexe.dat / Scene.pck data (MESSAGE_BACK_SAVE
 * .CNT 500, MSGBK.HISTORY_CNT absent so preset 256 applies after
 * the [0,1024] validator, SAVE.CNT 1010), never by display name.
 * Fortune-world ships HISTORY_CNT 1000, inside the validator.
 *
 * No flag-block or history divergence was found in either title:
 * every reached checkpoint is deep-equal, and every copied position
 * round-trips synthetically (pinned below). Synthetic reproductions
 * are always-on; native and real-game runs skip cleanly when the
 * external volumes are not mounted.
 */

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const fortune = corpus.binaries.find((b) => b.id === 'fortune-world');
const angel = corpus.binaries.find((b) => b.id === 'angel-beats');
const json = (v) => JSON.parse(JSON.stringify(v));
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

test(
  'fortune-angelbeats-save(native): fortune-world embedded 1.1.137.0 PE is the hoshiori-pe code',
  {skip: !fs.existsSync(fortune.exePath)},
  () => {
    const outer = fs.readFileSync(fortune.exePath);
    assert.equal(sha256(outer), fortune.sha256, 'outer SdWrap file hash (corpus)');
    assert.equal(outer.length, 9719296);
    const embedded = outer.subarray(Number(fortune.embeddedPeOffset));
    assert.equal(sha256(embedded), fortune.analyzedSha256, 'embedded PE hash (corpus)');
    assert.equal(embedded.length, 9604608);
    const image = PeImage.parse(embedded);
    assert.equal(image.imageBase, 0x400000n);
    const offset = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
    const bytesAt = (va, size) => {
      const start = offset(va, size);
      return [...embedded.subarray(start, start + size)]
        .map((b) => b.toString(16).padStart(2, '0'))
        .join(' ');
    };
    const bodyHash = (va, size) => {
      const start = offset(va, size);
      return sha256(embedded.subarray(start, start + size));
    };
    // Flag-block serializer 0x59c7e0 (identical body to hoshiori-pe).
    assert.equal(
      bodyHash(0x59c7e0, 0x59ca9d - 0x59c7e0),
      '78f1112b5b22a3e7fdac0e08c1acabc737efb2986e14b8d1d1cd735ab2ab8a50',
    );
    assert.equal(bytesAt(0x59c864, 6), '8a 88 4c 03 00 00', 'pos1 +0x34c');
    assert.equal(bytesAt(0x59c8f8, 6), '8a 88 55 03 00 00', 'scriptAutoMode +0x355');
    assert.equal(bytesAt(0x59c90c, 6), '8b 88 70 03 00 00', 'speed dword +0x370');
    assert.equal(bytesAt(0x59c931, 6), '8a 88 75 03 00 00', 'msgAsyncMode +0x375');
    assert.equal(bytesAt(0x59c945, 6), '8a 88 77 03 00 00', 'MWND async byte +0x377');
    assert.equal(bytesAt(0x59ca42, 6), '8a 88 8e 04 00 00', 'quakeStopped +0x48e');
    assert.equal(bytesAt(0x59ca53, 6), '8a 88 90 04 00 00', 'cgTableDisabled +0x490');
    assert.equal(bytesAt(0x59ca8c, 6), '8a 80 94 04 00 00', 'scriptFlag10 +0x494');
    // MWND31 sets +0x377=1; message clear zeroes it; reveal gate cmps.
    assert.equal(bytesAt(0x5507f0, 12), 'a1 98 d2 ba 00 c6 80 77 03 00 00 01');
    assert.equal(bytesAt(0x651081, 16), '80 ba 76 03 00 00 00 c6 82 77 03 00 00 00 74 09');
    assert.equal(bytesAt(0x64fcac, 9), '80 bf 75 03 00 00 00 75 16');
    assert.equal(bytesAt(0x64fcb5, 8), '80 bf 77 03 00 00 00 75');
    // MESSAGE_BACK_SAVE.CNT loader + recorder gate over +0x10bcc.
    assert.equal(bytesAt(0x691e6f, 5), '68 20 d1 af 00');
    assert.equal(bytesAt(0x691e86, 5), '68 10 27 00 00');
    assert.equal(bytesAt(0x68baad, 10), 'c7 86 cc 0b 01 00 00 00 00 00');
    assert.equal(bytesAt(0x64fd5b, 7), '83 ba cc 0b 01 00 00');
    // MSGBK.HISTORY_CNT loader: key push, validator [0,0x400] push,
    // store +0xa47f78, preset 256 store over the same field.
    assert.equal(bytesAt(0x693fe4, 5), '68 84 e3 af 00');
    assert.equal(bytesAt(0x693ffb, 5), '68 00 04 00 00');
    assert.equal(bytesAt(0x694017, 6), '89 83 78 7f a4 00');
    assert.equal(bytesAt(0x68c6f4, 10), 'c7 86 78 7f a4 00 00 01 00 00');
    // .text (RVA 0x1000) is byte-identical to the hoshiori-pe build.
    const text = image.sections.find((s) => s.rva === 0x1000);
    assert.ok(text, 'fortune .text section present');
    const pePath =
      '/Volumes/Transcend/Torrents/1GAMES/Hoshi Ori Yume Mirai - Perfect Edition/SiglusEngine.exe';
    if (fs.existsSync(pePath)) {
      const peBytes = fs.readFileSync(pePath);
      assert.equal(
        sha256(embedded.subarray(text.offset, text.offset + text.size)),
        sha256(peBytes.subarray(0x400, 0x400 + 0x6a2c00)),
        'fortune .text equals hoshiori-pe .text',
      );
    }
  },
);

test(
  'fortune-angelbeats-save(native): angel-beats 1.1.80.7 is a packed PE with no static .text',
  {skip: !fs.existsSync(angel.exePath)},
  () => {
    const bytes = fs.readFileSync(angel.exePath);
    assert.equal(sha256(bytes), angel.sha256, 'packed file hash (corpus)');
    assert.equal(bytes.length, angel.size);
    const image = PeImage.parse(bytes);
    assert.equal(image.imageBase, 0x400000n);
    assert.deepEqual(
      image.sections.map((s) => [s.rva, s.size]),
      [
        [0x1000, 0x1a9400],
        [0x493a000, 0xc400],
        [0x4a8d000, 0x2800],
        [0x4a90000, 0x400],
        [0x4a91000, 0x200],
        [0x4e31000, 0x3a7e00],
        [0x51d9000, 0x200],
        [0x51da000, 0xc00],
        [0x51db000, 0],
      ],
      'packer section layout (unnamed / .detour / sitvnkto / gsjibryo)',
    );
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const pe = view.getUint32(60, true);
    assert.equal(view.getUint32(pe + 24 + 16, true), 0x51da000, 'entry RVA in gsjibryo stub');
    const optSize = view.getUint16(pe + 20, true);
    const table = pe + 24 + optSize;
    const names = image.sections.map((_, i) =>
      new TextDecoder()
        .decode(bytes.subarray(table + i * 40, table + i * 40 + 8))
        .replace(/\0.*$/, '')
        .trim(),
    );
    assert.deepEqual(names, [
      '',
      '.rsrc',
      '.detour',
      '.idata',
      '',
      'sitvnkto',
      'gsjibryo',
      'gsjibryo',
      '.data',
    ]);
    assert.ok(!names.includes('.text'), 'no statically exposed engine code section');
  },
);

test(
  'fortune-angelbeats-save(native): Gameexe CNT/HISTORY/SAVE counts are data-derived',
  {
    skip:
      !fs.existsSync(fortune.exePath) ||
      !fs.existsSync(angel.exePath) ||
      resolveGameDataDir(fortune.gameDir) === null ||
      resolveGameDataDir(angel.gameDir) === null,
  },
  () => {
    const cfg = (gameDir) => {
      const dir = resolveGameDataDir(gameDir);
      const gameexe = fs.existsSync(`${dir}/Gameexe.dat`)
        ? `${dir}/Gameexe.dat`
        : `${dir}/gameexe.dat`;
      return new SiglusScenePack(new Uint8Array(fs.readFileSync(`${dir}/Scene.pck`))).configuration(
        new Uint8Array(fs.readFileSync(gameexe)),
      );
    };
    const fortuneCfg = cfg(fortune.gameDir);
    assert.equal(fortuneCfg.get('MESSAGE_BACK_SAVE.CNT'), '200');
    assert.equal(fortuneCfg.get('MSGBK.HISTORY_CNT'), '1000');
    assert.equal(fortuneCfg.get('SAVE.CNT'), '1010');
    assert.equal(fortuneCfg.get('QUICK_SAVE.CNT'), '10');
    assert.equal(fortuneCfg.get('END_SAVE.CNT'), '1');
    assert.equal(fortuneCfg.get('LOAD_AFTER_CALL'), '"__sys_load_after"');
    const angelCfg = cfg(angel.gameDir);
    assert.equal(angelCfg.get('MESSAGE_BACK_SAVE.CNT'), '500');
    assert.equal(angelCfg.get('MSGBK.HISTORY_CNT'), undefined, 'absent: preset 256 applies');
    assert.equal(angelCfg.get('SAVE.CNT'), '1010');
    assert.equal(angelCfg.get('QUICK_SAVE.CNT'), '10');
    assert.equal(angelCfg.get('END_SAVE.CNT'), '1');
    assert.equal(angelCfg.get('LOAD_AFTER_CALL'), '"_sys_com_loaf"');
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
      saveKey: 'fortune-angelbeats-save-eq',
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

const histEntry = (i) => ({name: '', text: [{text: `p${i}`}], voices: []});

test('fortune-angelbeats-save: fortune HISTORY_CNT=1000 is valid, bounds are [0,1024] preset 256', () => {
  const cfg = (...pairs) => new Map(pairs);
  assert.equal(siglusHistoryCapacity(cfg(['MSGBK.HISTORY_CNT', '1000'])), 1000, 'fortune value');
  assert.equal(siglusHistoryCapacity(cfg(['MSGBK.HISTORY_CNT', '1024'])), 1024, 'validator max');
  assert.equal(siglusHistoryCapacity(cfg(['MSGBK.HISTORY_CNT', '1025'])), 256);
  assert.equal(siglusHistoryCapacity(cfg(['MSGBK.HISTORY_CNT', '-1'])), 256);
  assert.equal(siglusHistoryCapacity(cfg()), 256, 'angel-beats absent: preset 256 (0x68c6f4)');
});

test('fortune-angelbeats-save: capture slices history to MESSAGE_BACK_SAVE.CNT and rebases points', () => {
  // Fortune CNT=200 with 205 live rows: the oldest five drop out and
  // history points/current index rebase into the saved slice.
  const entries = Array.from({length: 205}, (_, i) => histEntry(i));
  const pointA = {marker: 'a'};
  const pointB = {marker: 'b'};
  const src = makePlayer({backlog: entries}).player;
  src.game.config = new Map([['MESSAGE_BACK_SAVE.CNT', '200']]);
  src.historyPoints.set(entries[10], pointA);
  src.historyPoints.set(entries[204], pointB);
  src.msgbackCurrentPoint = pointB;
  src.historyNext = true;
  const blob = json(src.captureSave(false, true, 0));
  assert.equal(blob.history.length, 200);
  assert.equal(blob.history[0].text[0].text, 'p5');
  assert.equal(blob.history.at(-1).text[0].text, 'p204');
  assert.deepEqual(
    blob.historyPoints.map(([i]) => i),
    [5, 199],
  );
  assert.equal(blob.historyCurrentIndex, 199);
  assert.equal(blob.historyNext, true);
});

test('fortune-angelbeats-save: restore slices an oversized saved history to HISTORY_CNT capacity', async () => {
  // Build a 300-row blob, then load it under angel-beats rules
  // (HISTORY_CNT absent -> 256) and fortune rules (1000 -> all kept).
  const base = json(makePlayer().player.captureSave(false, true, 0));
  const blob = {
    ...base,
    history: Array.from({length: 300}, (_, i) => histEntry(i)),
    historyPoints: [
      [10, {marker: 'dropped'}],
      [299, {marker: 'kept'}],
    ],
    historyCurrentIndex: 299,
    historyNext: true,
  };
  const {player: angelDst} = makePlayer();
  angelDst.game.config = new Map();
  await angelDst.restoreSave(json(blob));
  assert.equal(angelDst.backlog.length, 256, 'preset 256 (0x68c6f4) slices the load');
  assert.equal(angelDst.backlog[0].text[0].text, 'p44');
  assert.equal(angelDst.historyNext, true);
  assert.equal(angelDst.historyPoints.get(angelDst.backlog[255])?.marker, 'kept');
  assert.equal(
    angelDst.historyPoints.get(angelDst.backlog[0]),
    undefined,
    'out-of-slice point at index 10 is dropped',
  );
  assert.equal(angelDst.msgbackCurrentPoint?.marker, 'kept');

  const {player: fortuneDst} = makePlayer();
  fortuneDst.game.config = new Map([['MSGBK.HISTORY_CNT', '1000']]);
  await fortuneDst.restoreSave(json(blob));
  assert.equal(fortuneDst.backlog.length, 300, 'fortune HISTORY_CNT=1000 keeps every row');
  assert.equal(fortuneDst.msgbackCurrentPoint?.marker, 'kept');
});

test('fortune-angelbeats-save: legacy blob without historyCurrentIndex pins the last history point', async () => {
  const entries = [histEntry(0), histEntry(1), histEntry(2)];
  const src = makePlayer({backlog: entries}).player;
  src.game.config = new Map([['MESSAGE_BACK_SAVE.CNT', '10']]);
  const pointA = {marker: 'a'};
  const pointB = {marker: 'b'};
  src.historyPoints.set(entries[0], pointA);
  src.historyPoints.set(entries[2], pointB);
  src.msgbackCurrentPoint = pointA;
  const blob = json(src.captureSave(true, true, 0));
  delete blob.historyCurrentIndex;

  const {player: waiting} = makePlayer();
  await waiting.restoreSave(json(blob));
  assert.equal(waiting.msgbackCurrentPoint?.marker, 'b', 'page pause derives last point');

  const paused = json(blob);
  paused.waitsForInput = false;
  const {player: midPage} = makePlayer();
  await midPage.restoreSave(paused);
  assert.equal(midPage.msgbackCurrentPoint, undefined, 'not waiting: no current point');
});

test('fortune-angelbeats-save: legacy blob without controls restores engine defaults', async () => {
  const blob = json(makePlayer().player.captureSave(false, true, 0));
  delete blob.controls;
  blob.speed = 0;
  const {player: dst} = makePlayer({
    scriptFlag10: true,
    mwndBtnTouchEnabled: false,
    speed: 42,
    systemMenuEnabled: false,
  });
  await dst.restoreSave(json(blob));
  assert.equal(dst.scriptFlag10, false);
  assert.equal(dst.mwndBtnTouchEnabled, true, 'touch gate default is enabled');
  assert.equal(dst.speed, -1, 'raw speed 0 means no override (save.speed || -1)');
  assert.equal(dst.systemMenuEnabled, true);
  assert.equal(dst.mouseCursorNo, 0);
  assert.equal(dst.scriptMouseCursorForceHidden, false);
});

test('fortune-angelbeats-save: script font override round-trips and reapplies on load', async () => {
  let applies = 0;
  const src = makePlayer({scriptFont: {name: 'F', bold: 1, shadow: 1}}).player;
  const blob = json(src.captureSave(false, true, 0));
  assert.deepEqual(blob.controls.scriptFont, {name: 'F', bold: 1, shadow: 1});

  const {player: dst} = makePlayer({
    scriptFont: {name: 'Old'},
    applyMessageFont() {
      applies++;
    },
  });
  await dst.restoreSave(json(blob));
  assert.deepEqual(dst.scriptFont, {name: 'F', bold: 1, shadow: 1});
  assert.equal(applies, 1);

  delete blob.controls.scriptFont;
  await dst.restoreSave(json(blob));
  assert.equal(dst.scriptFont, undefined, 'blob without a font clears the live override');
  assert.equal(applies, 2);
});

test('fortune-angelbeats-save: legacy syscom menu fields rebuild the menu flags on load', async () => {
  const blob = json(makePlayer().player.captureSave(false, true, 0));
  delete blob.controls.syscomMenus;
  Object.assign(blob.controls, {
    hideMwndEnabled: false,
    msgBackEnabled: true,
    save: false,
    load: true,
    selectionReturnFlags: [false, true],
    returnMenu: [true, false],
  });
  const {player: dst} = makePlayer();
  await dst.restoreSave(json(blob));
  assert.deepEqual(dst.syscomMenus.HIDE_MWND, [true, false]);
  assert.deepEqual(dst.syscomMenus.MSG_BACK, [true, true]);
  assert.deepEqual(dst.syscomMenus.SAVE, [true, false]);
  assert.deepEqual(dst.syscomMenus.LOAD, [true, true]);
  assert.deepEqual(dst.syscomMenus.RETURN_SEL, [true, false], '[exists, enabled]');
  assert.deepEqual(dst.syscomMenus.RETURN_MENU, [false, true], '[visible, enabled]');
});

test('fortune-angelbeats-save: button groups, disabled buttons and local-extra maps round-trip', async () => {
  const src = makePlayer({
    backButtonGroups: new Map([
      [7, {cancelSe: 3}],
      [9, true],
    ]),
    disabledMessageButtons: new Set([4, 8]),
    localExtraSwitches: new Map([[1, 10]]),
    localExtraSwitchEnable: new Map([[2, 20]]),
    localExtraSwitchExist: new Map([[3, 30]]),
    localExtraModeValues: new Map([[4, 40]]),
    localExtraModeEnable: new Map([[5, 50]]),
    localExtraModeExist: new Map([[6, 60]]),
  }).player;
  const blob = json(src.captureSave(false, true, 0));

  const {player: dst} = makePlayer({
    backButtonGroups: new Map([[99, true]]),
    disabledMessageButtons: new Set([99]),
    localExtraSwitches: new Map([[99, 99]]),
  });
  await dst.restoreSave(json(blob));
  assert.deepEqual(dst.backButtonGroups.get(7), {cancelSe: 3});
  assert.equal(dst.backButtonGroups.get(9), true);
  assert.equal(dst.backButtonGroups.has(99), false, 'live-only groups cleared');
  assert.deepEqual(
    [...dst.disabledMessageButtons].sort((a, b) => a - b),
    [4, 8],
  );
  assert.equal(dst.localExtraSwitches.get(1), 10);
  assert.equal(dst.localExtraSwitchEnable.get(2), 20);
  assert.equal(dst.localExtraSwitchExist.get(3), 30);
  assert.equal(dst.localExtraModeValues.get(4), 40);
  assert.equal(dst.localExtraModeEnable.get(5), 50);
  assert.equal(dst.localExtraModeExist.get(6), 60);
  assert.equal(dst.localExtraSwitches.has(99), false);
});

test('fortune-angelbeats-save: transient wait state resets on load, message-pause voices restore', async () => {
  const src = makePlayer({
    mouseCursorNo: 3,
    scriptMouseCursorForceHidden: true,
    scriptFlag30: true,
  }).player;
  const blob = json(src.captureSave(false, true, 0));
  blob.messagePause = {
    readFlags: [{scene: 'main', flag: 2}],
    voices: [{no: 5}],
  };

  const {player: dst} = makePlayer({
    skipTriggerFired: true,
    wipeKeyWaitMode: 2,
    voiceAutoWaitBypassWindow: 1234,
    revealWholePage: true,
    pageVoices: [{no: 1}],
    pageReadFlags: [{scene: 'old', flag: 0}],
  });
  await dst.restoreSave(json(blob));
  assert.equal(
    dst.skipTriggerFired,
    false,
    'fired trigger is transient (cleared at message clear)',
  );
  assert.equal(dst.wipeKeyWaitMode, -1, 'orphaned wipe nesting does not leak across a load');
  assert.equal(dst.voiceAutoWaitBypassWindow, undefined);
  assert.equal(dst.revealWholePage, false);
  assert.deepEqual(dst.pageVoices, [{no: 5}]);
  assert.deepEqual(dst.pageReadFlags, [{scene: 'main', flag: 2}]);
  assert.equal(dst.mouseCursorNo, 3);
  assert.equal(dst.scriptMouseCursorForceHidden, true);
  assert.equal(dst.scriptFlag30, true);
});

test('fortune-angelbeats-save: gap bytes are not captured and survive a same-player load', async () => {
  // 1.1.137.0 places scriptFlag96 at +0x48f before the copied tail
  // (serializer 0x59c7e0 never reads it); the 1.1.80.8 nearest
  // evidence for angel-beats 1.1.80.7 has it in the +0x458 gap.
  const src = makePlayer({
    scriptFlag96: true,
    scriptFlag68: true,
    scriptMouseCursorHideOnoff: 1,
    scriptMouseCursorHideTime: 2500,
  }).player;
  const blob = json(src.captureSave(false, true, 0));
  const text = JSON.stringify(blob);
  for (const key of [
    'scriptFlag96',
    'scriptFlag68',
    'scriptMouseCursorHideOnoff',
    'scriptMouseCursorHideTime',
  ])
    assert.ok(!text.includes(`"${key}"`), `${key} outside the serializer copy sequence`);

  const {player: fresh} = makePlayer();
  await fresh.restoreSave(json(blob));
  assert.equal(fresh.scriptFlag96, false, 'fresh player keeps init defaults');
  assert.equal(fresh.scriptMouseCursorHideTime, -1);

  await src.restoreSave(json(blob));
  assert.equal(src.scriptFlag96, true, 'live gap byte survives the load');
  assert.equal(src.scriptFlag68, true);
  assert.equal(src.scriptMouseCursorHideTime, 2500);

  // Legacy web blobs carrying the fields still restore them.
  const legacy = json(blob);
  legacy.controls = {...legacy.controls, scriptFlag96: true, scriptMouseCursorHideTime: 700};
  const {player: legacyDst} = makePlayer();
  await legacyDst.restoreSave(legacy);
  assert.equal(legacyDst.scriptFlag96, true);
  assert.equal(legacyDst.scriptMouseCursorHideTime, 700);
});

// ---------------------------------------------------------------------------
// Real checkpoints (skip cleanly when the volumes are not mounted). The
// full executed set is listed in the header; these stay always-on.

const REAL_CHECKPOINTS = [
  // fortune-world (1.1.137.0 embedded)
  {binary: fortune, saveAt: 1, advance: 3, entryScene: '_start'},
  {binary: fortune, saveAt: 5, advance: 3, entryScene: '_start'},
  {binary: fortune, saveAt: 20, advance: 3, entryScene: '_start'},
  {binary: fortune, saveAt: 80, advance: 3, entryScene: '_start'},
  {binary: fortune, saveAt: 160, advance: 3, entryScene: '_start'},
  {binary: fortune, saveAt: 5, advance: 3, entryScene: '00シナリオフロー'},
  {binary: fortune, saveAt: 20, advance: 3, entryScene: '01_序章１青春終わるそして始まる'},
  {binary: fortune, saveAt: 20, advance: 3, entryScene: '02_序章２悲劇と喜劇の幕があけ'},
  {binary: fortune, saveAt: 40, advance: 3, entryScene: '_start', choicePick: 1},
  {binary: fortune, saveAt: 40, advance: 3, entryScene: '_start', choicePick: 2},
  // angel-beats (1.1.80.7 packed)
  {binary: angel, saveAt: 1, advance: 3, entryScene: '00_ab01b_day01'},
  {binary: angel, saveAt: 5, advance: 3, entryScene: '00_ab01b_day01'},
  {binary: angel, saveAt: 20, advance: 3, entryScene: '00_ab01b_day01'},
  {binary: angel, saveAt: 40, advance: 3, entryScene: '00_ab01b_day01'},
  {binary: angel, saveAt: 5, advance: 3, entryScene: '00_ab03a_day03'},
  {binary: angel, saveAt: 20, advance: 3, entryScene: '00_ab04a_day04'},
  {binary: angel, saveAt: 20, advance: 3, entryScene: '00_ab05a_day05'},
  {binary: angel, saveAt: 20, advance: 3, entryScene: '00_ab01b_day01', choicePick: 1},
  {binary: angel, saveAt: 40, advance: 3, entryScene: '00_ab01b_day01', choicePick: 2},
];

for (const cp of REAL_CHECKPOINTS) {
  const dataDir = resolveGameDataDir(cp.binary.gameDir);
  test(
    `fortune-angelbeats-save(real): ${cp.binary.id} ${cp.entryScene} save@${cp.saveAt} advance@${cp.advance}${
      cp.choicePick ? ` pick${cp.choicePick}` : ''
    } equals uninterrupted play`,
    {skip: dataDir === null || !fs.existsSync(cp.binary.exePath)},
    async (t) => {
      const report = await runCorpusEquivalence(cp.binary, {
        saveAtPage: cp.saveAt,
        advancePages: cp.advance,
        choicePick: cp.choicePick ?? 0,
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
