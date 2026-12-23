import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {SiglusScenePack} from '../dist/formats/siglus/scene-pack.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {clearSiglusMessageWaitState} from '../dist/engines/siglus/mwnd-flow.js';
import {siglusStageMwndCommand} from '../dist/engines/siglus/mwnd-commands.js';
import {siglusHistoryCapacity} from '../dist/engines/siglus/backlog-state.js';
import {resolveGameDataDir} from './helpers/siglus-headless-boot.mjs';
import {runCorpusEquivalence} from '../tools/siglus-save-equivalence-fuzzer.mjs';

/**
 * Phase 8 deep save/reload equivalence: ginharu (1.1.102.1, direct PE),
 * tsukikana (1.1.134.0, direct PE) and ssr (1.1.134.0, direct PE), with
 * anemoi 1.1.141.3 / hoshiori 1.1.137.0 / 1.1.80.8 as the previously
 * pinned reference revisions.
 *
 * Executed deep runs behind this file (headless, no browser; every
 * reached checkpoint matched continuous play exactly in deep state and
 * save blob): ginharu 29 checkpoints (`_01start` save-at
 * 1/2/3/5/8/10/15/20/30/40/60/80/100/120, `a共通0411_01（始業式）`
 * 1/5/10/20/40, `bベスリー_01_ep15_監修` 1/5/10/20,
 * `e瑞羽_02_学園編_190401` 1/5, `_01start` choice-picks 2 at
 * 5/20/40/80), tsukikana 37 (`__start` 1/2/3/5/8/10/15/20/30/40/60/80/
 * 100/120/160/200, `a共通&灯華01(スクール)_01_監修済み` 1/5/10/20/40,
 * `c01雨音スクール（共通）_03` 1/5/10/20, `e栞菜10_監修済み`
 * 1/5/10/20, `__start` choice-picks 1/2 at 5/20/40/80), ssr 35
 * (`01雨音スクールアフター_01` 1/2/3/5/8/10/15/20/30/40/60/80/100/120,
 * `01雨音スクールアフター_11` 1/5/10/20/40,
 * `02雨音アフターアフター_12` 1/5/10/20,
 * `04雨音スクールダイジェスト_08` 1/5/10/20, choice-picks 1/2 at
 * 5/20/40/80), plus mid-command blob-idempotency probes inside live
 * `_00effects` executions on all three titles. The subset below stays
 * always-on when the volumes are mounted.
 *
 * Native ground truth (objdump-verified): the player flag-block
 * serializer copies the same 31 fields in the same stack-slot order in
 * every revision. 1.1.102.1 serializer 0x573a60 (reads 0x573ae4 for
 * +0x334 through 0x573d0c for +0x471; first block shifted -0x18 vs
 * 1.1.141.3, tail at +0x46c..+0x471). 1.1.134.0 tsukikana serializer
 * 0x59b630 (reads 0x59b6b4 for +0x34c through 0x59b8dc for +0x493) and
 * ssr serializer 0x59c810 (reads 0x59c894 through 0x59cabc for +0x494)
 * share the 1.1.141.3 displacements for the first two blocks but place
 * the never-copied scriptFlag96 gap byte differently: after
 * scriptFlag10 at +0x494 in tsukikana (arg setter at 0x55dd30, tail
 * copies +0x48e/+0x48f/+0x490/+0x491/+0x493 by position) versus before
 * cgTableDisabled at +0x48f in ssr (arg setter at 0x55ee1b, tail copies
 * +0x48e/+0x490/+0x491/+0x492/+0x494). The setter patterns confirm the
 * position mapping is unchanged (cgTableDisabled keeps its 1/0 setter
 * pair at the copied tail displacement in each build: ginharu +0x46d
 * at 0x5332a6, tsukikana +0x48f at 0x559ae6, ssr +0x490 at 0x55ac86),
 * so the web port captures tail fields by copy position and needs no
 * version split. MWND member 31 sets the async byte unconditionally
 * (ginharu +0x35f at 0x528a55, tsukikana/ssr +0x377 at
 * 0x54f6c5/0x550825), every message clear zeroes it (ginharu cmp
 * +0x35e at 0x624a91, tsukikana/ssr cmp +0x376 at
 * 0x650351/0x651621), and the reveal gate tests it next to +0x375
 * (ginharu cmps at 0x623758/0x623761, tsukikana at
 * 0x64f149/0x64f152, ssr at 0x65024c/0x650255). Backlog slicing is
 * Gameexe-derived for all three titles: MESSAGE_BACK_SAVE.CNT loader
 * preset 0 with validator [0,10000] (ginharu key push 0x665155,
 * validator 0x66516c, preset store 0x65f7b1 over +0xcf48, recorder cmp
 * at 0x623634; tsukikana key push 0x690ff9, validator 0x691010, preset
 * 0x68ad2d over +0x10b9c, recorder cmp at 0x64f007; ssr key push
 * 0x6923df, validator 0x6923f6, preset 0x68c00d over +0x10bcc,
 * recorder cmp at 0x6502fb) and MSGBK.HISTORY_CNT preset 256 with
 * validator [0,1024] (ginharu preset 0x65fcfa, tsukikana preset
 * 0x68b974, ssr preset 0x68cc54). Their Gameexe.dat values are data,
 * never name-derived: CNT 100/150/150, SAVE.CNT 171/211/211.
 *
 * No flag-block divergence was found in these revisions: every copied
 * position already round-trips through capture/restore (pinned
 * synthetically below), and every gap byte stays live across a load.
 * Synthetic reproductions are always-on; native and real-game runs
 * skip cleanly when the external volumes are not mounted.
 */

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const ginharu = corpus.binaries.find((b) => b.id === 'ginharu');
const tsukikana = corpus.binaries.find((b) => b.id === 'tsukikana');
const ssr = corpus.binaries.find((b) => b.id === 'ssr');
const json = (v) => JSON.parse(JSON.stringify(v));

function openExe(binary, expectedSha) {
  const bytes = fs.readFileSync(binary.exePath);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expectedSha);
  const image = PeImage.parse(bytes);
  assert.equal(image.imageBase, 0x400000n);
  const offset = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
  return {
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
    'ginharu 1.1.102.1',
    ginharu,
    'da87e1ac7e7138de6ad92bad1b69036a8363ebd4974784ede7eff65a1dabd7d5',
    (x) => {
      // Flag-block serializer 0x573a60, reads at 0x573ae4..0x573d16.
      assert.equal(
        x.bodyHash(0x573a60, 0x573d1d - 0x573a60),
        '5888ea005a9173d2beef050bd2dd67156898f6392f6a47c90fb67ce5f9ba53c2',
      );
      assert.equal(x.bytesAt(0x573ae4, 6), '8a 88 34 03 00 00', 'pos1 +0x334');
      assert.equal(x.bytesAt(0x573b78, 6), '8a 88 3d 03 00 00', 'scriptAutoMode +0x33d');
      assert.equal(x.bytesAt(0x573b8c, 6), '8b 88 58 03 00 00', 'speed dword +0x358');
      assert.equal(x.bytesAt(0x573bb1, 6), '8a 88 5d 03 00 00', 'msgAsyncMode +0x35d');
      assert.equal(x.bytesAt(0x573bc5, 6), '8a 88 5f 03 00 00', 'MWND async byte +0x35f');
      assert.equal(x.bytesAt(0x573bd6, 6), '8a 88 60 03 00 00', 'skipTriggerArmed +0x360');
      assert.equal(x.bytesAt(0x573c59, 6), '8a 88 67 03 00 00', 'messageHidden +0x367');
      assert.equal(x.bytesAt(0x573cb1, 6), '8a 88 6b 03 00 00', 'mouseMoveByKeyDisabled +0x36b');
      assert.equal(x.bytesAt(0x573cc2, 6), '8a 88 6c 04 00 00', 'quakeStopped +0x46c');
      assert.equal(x.bytesAt(0x573cd3, 6), '8a 88 6d 04 00 00', 'cgTableDisabled +0x46d');
      assert.equal(x.bytesAt(0x573d0c, 6), '8a 80 71 04 00 00', 'scriptFlag10 +0x471');
      // MWND member 31 sets +0x35f=1; message clear zeroes it.
      assert.equal(x.bytesAt(0x528a50, 12), 'a1 34 3d ad 00 c6 80 5f 03 00 00 01');
      assert.equal(x.bytesAt(0x624a91, 16), '80 ba 5e 03 00 00 00 c6 82 5f 03 00 00 00 74 09');
      // Reveal gate: cmp +0x35d at 0x623758, cmp +0x35f at 0x623761.
      assert.equal(x.bytesAt(0x623758, 8), '80 bb 5d 03 00 00 00 75');
      assert.equal(x.bytesAt(0x623761, 8), '80 bb 5f 03 00 00 00 75');
      // MESSAGE_BACK_SAVE.CNT loader + recorder gate over +0xcf48.
      assert.equal(x.bytesAt(0x665155, 5), '68 f0 17 a4 00');
      assert.equal(x.bytesAt(0x66516c, 5), '68 10 27 00 00');
      assert.equal(x.bytesAt(0x65f7b1, 10), 'c7 86 48 cf 00 00 00 00 00 00');
      assert.equal(x.bytesAt(0x623634, 13), '83 b8 48 cf 00 00 00 0f 8e 03 01 00 00');
      // MSGBK.HISTORY_CNT loader: key push, validator [0,0x400], preset 256.
      assert.equal(x.bytesAt(0x6666ce, 5), '68 f4 22 a4 00');
      assert.equal(x.bytesAt(0x6666e5, 5), '68 00 04 00 00');
      assert.equal(x.bytesAt(0x65fcfa, 10), 'c7 86 28 cb 01 00 00 01 00 00');
      // Tail setter patterns: cg 1/0 pair at +0x46d, key-wait gap at +0x470.
      assert.equal(x.bytesAt(0x5332a6, 7), 'c6 80 6d 04 00 00 01');
      assert.equal(x.bytesAt(0x537428, 7), 'c6 80 70 04 00 00 01');
    },
  ],
  [
    'tsukikana 1.1.134.0',
    tsukikana,
    '2fd87b8186d768492a840987427c1db299854587fa47f00095b140128dcd70fd',
    (x) => {
      // Flag-block serializer 0x59b630, reads at 0x59b6b4..0x59b8e6.
      assert.equal(
        x.bodyHash(0x59b630, 0x59b8ed - 0x59b630),
        '326126c3999fd7fda8c0903c2ee57dd04b98e9da8920ee03b545d988bde0a75c',
      );
      assert.equal(x.bytesAt(0x59b6b4, 6), '8a 88 4c 03 00 00', 'pos1 +0x34c');
      assert.equal(x.bytesAt(0x59b748, 6), '8a 88 55 03 00 00', 'scriptAutoMode +0x355');
      assert.equal(x.bytesAt(0x59b75c, 6), '8b 88 70 03 00 00', 'speed dword +0x370');
      assert.equal(x.bytesAt(0x59b781, 6), '8a 88 75 03 00 00', 'msgAsyncMode +0x375');
      assert.equal(x.bytesAt(0x59b795, 6), '8a 88 77 03 00 00', 'MWND async byte +0x377');
      assert.equal(x.bytesAt(0x59b892, 6), '8a 88 8e 04 00 00', 'quakeStopped +0x48e');
      assert.equal(
        x.bytesAt(0x59b8a3, 6),
        '8a 88 8f 04 00 00',
        'cgTableDisabled +0x48f (tail pos28)',
      );
      assert.equal(x.bytesAt(0x59b8dc, 6), '8a 80 93 04 00 00', 'scriptFlag10 +0x493');
      // MWND member 31 sets +0x377=1; message clear zeroes it.
      assert.equal(x.bytesAt(0x54f6c0, 12), 'a1 b8 c2 ba 00 c6 80 77 03 00 00 01');
      assert.equal(x.bytesAt(0x650351, 16), '80 ba 76 03 00 00 00 c6 82 77 03 00 00 00 74 09');
      // Reveal gate: cmp +0x375 at 0x64f149, cmp +0x377 at 0x64f152.
      assert.equal(x.bytesAt(0x64f149, 8), '80 bb 75 03 00 00 00 75');
      assert.equal(x.bytesAt(0x64f152, 8), '80 bb 77 03 00 00 00 75');
      // MESSAGE_BACK_SAVE.CNT loader + recorder gate over +0x10b9c.
      assert.equal(x.bytesAt(0x690ff9, 5), '68 e0 c4 af 00');
      assert.equal(x.bytesAt(0x691010, 5), '68 10 27 00 00');
      assert.equal(x.bytesAt(0x68ad2d, 10), 'c7 86 9c 0b 01 00 00 00 00 00');
      assert.equal(x.bytesAt(0x64f007, 12), '39 82 9c 0b 01 00 0f 8e 22 01 00 00');
      // MSGBK.HISTORY_CNT loader: key push, validator [0,0x400], preset 256.
      assert.equal(x.bytesAt(0x69317d, 5), '68 44 d7 af 00');
      assert.equal(x.bytesAt(0x693194, 5), '68 00 04 00 00');
      assert.equal(x.bytesAt(0x68b974, 10), 'c7 86 48 7f a4 00 00 01 00 00');
      // Tail patterns: cg 1/0 pair at +0x48f; scriptFlag96 arg setter sits
      // AFTER scriptFlag10 at +0x494 in this build; key-wait gap at +0x492.
      assert.equal(x.bytesAt(0x559ae6, 7), 'c6 80 8f 04 00 00 01');
      assert.equal(x.bytesAt(0x55dd30, 6), '88 88 94 04 00 00');
      assert.equal(x.bytesAt(0x55dcd8, 7), 'c6 80 92 04 00 00 01');
    },
  ],
  [
    'ssr 1.1.134.0',
    ssr,
    '5b1eb99e8bc9c2f17163636132ea46efce86e83ff962c66ab251850c11a63136',
    (x) => {
      // Flag-block serializer 0x59c810, reads at 0x59c894..0x59cac6.
      assert.equal(
        x.bodyHash(0x59c810, 0x59cacd - 0x59c810),
        'b93195ef954e1a6033e6eece321f0e39bf75f62d132cbadb68130d5d26215f7f',
      );
      assert.equal(x.bytesAt(0x59c894, 6), '8a 88 4c 03 00 00', 'pos1 +0x34c');
      assert.equal(x.bytesAt(0x59c928, 6), '8a 88 55 03 00 00', 'scriptAutoMode +0x355');
      assert.equal(x.bytesAt(0x59c93c, 6), '8b 88 70 03 00 00', 'speed dword +0x370');
      assert.equal(x.bytesAt(0x59c975, 6), '8a 88 77 03 00 00', 'MWND async byte +0x377');
      assert.equal(
        x.bytesAt(0x59ca83, 6),
        '8a 88 90 04 00 00',
        'cgTableDisabled +0x490 (tail pos28; +0x48f skipped)',
      );
      assert.equal(x.bytesAt(0x59cabc, 6), '8a 80 94 04 00 00', 'scriptFlag10 +0x494');
      // MWND member 31 sets +0x377=1; message clear zeroes it.
      assert.equal(x.bytesAt(0x550820, 12), 'a1 98 e2 ba 00 c6 80 77 03 00 00 01');
      assert.equal(x.bytesAt(0x651621, 16), '80 ba 76 03 00 00 00 c6 82 77 03 00 00 00 74 09');
      // Reveal gate: cmp +0x375 at 0x65024c, cmp +0x377 at 0x650255.
      assert.equal(x.bytesAt(0x65024c, 8), '80 bf 75 03 00 00 00 75');
      assert.equal(x.bytesAt(0x650255, 8), '80 bf 77 03 00 00 00 75');
      // MESSAGE_BACK_SAVE.CNT loader + recorder gate over +0x10bcc.
      assert.equal(x.bytesAt(0x6923df, 5), '68 28 e5 af 00');
      assert.equal(x.bytesAt(0x6923f6, 5), '68 10 27 00 00');
      assert.equal(x.bytesAt(0x68c00d, 10), 'c7 86 cc 0b 01 00 00 00 00 00');
      assert.equal(x.bytesAt(0x6502fb, 13), '83 ba cc 0b 01 00 00 0f 8e 6d 01 00 00');
      // MSGBK.HISTORY_CNT loader: key push, validator [0,0x400], preset 256.
      assert.equal(x.bytesAt(0x694554, 5), '68 8c f7 af 00');
      assert.equal(x.bytesAt(0x69456b, 5), '68 00 04 00 00');
      assert.equal(x.bytesAt(0x68cc54, 10), 'c7 86 78 7f a4 00 00 01 00 00');
      // Tail patterns: cg 1/0 pair at +0x490; scriptFlag96 arg setter sits
      // BEFORE the tail at +0x48f in this build; key-wait gap at +0x493.
      assert.equal(x.bytesAt(0x55ac86, 7), 'c6 80 90 04 00 00 01');
      assert.equal(x.bytesAt(0x55ee1b, 6), '88 88 8f 04 00 00');
      assert.equal(x.bytesAt(0x55eeac, 7), 'c6 80 93 04 00 00 01');
    },
  ],
]) {
  test(
    `tsukikana-ginharu-save(native): ${label} flag serializer, MWND31, clear, CNT/HISTORY_CNT loaders`,
    {skip: !fs.existsSync(binary.exePath)},
    () => checks(openExe(binary, sha)),
  );
}

test(
  'tsukikana-ginharu-save(native): Gameexe CNT/SAVE counts are data-derived',
  {
    skip: ![ginharu, tsukikana, ssr].every((b) => fs.existsSync(b.exePath)),
  },
  () => {
    const cfg = (dir) =>
      new SiglusScenePack(new Uint8Array(fs.readFileSync(`${dir}/Scene.pck`))).configuration(
        new Uint8Array(fs.readFileSync(`${dir}/Gameexe.dat`)),
      );
    assert.equal(cfg(ginharu.gameDir).get('MESSAGE_BACK_SAVE.CNT'), '100');
    assert.equal(cfg(tsukikana.gameDir).get('MESSAGE_BACK_SAVE.CNT'), '150');
    assert.equal(cfg(ssr.gameDir).get('MESSAGE_BACK_SAVE.CNT'), '150');
    assert.equal(cfg(ginharu.gameDir).get('SAVE.CNT'), '171');
    assert.equal(cfg(tsukikana.gameDir).get('SAVE.CNT'), '211');
    assert.equal(cfg(ssr.gameDir).get('SAVE.CNT'), '211');
    assert.equal(cfg(ginharu.gameDir).get('QUICK_SAVE.CNT'), '11');
    assert.equal(cfg(tsukikana.gameDir).get('QUICK_SAVE.CNT'), '10');
    assert.equal(cfg(ssr.gameDir).get('QUICK_SAVE.CNT'), '10');
    for (const b of [ginharu, tsukikana, ssr])
      assert.equal(cfg(b.gameDir).get('LOAD_AFTER_CALL'), '"_00_load_after"');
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
      saveKey: 'tsukikana-ginharu-save-eq',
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

test('tsukikana-ginharu-save: every copied flag position round-trips into a fresh player', async () => {
  const src = makePlayer({
    scriptFlag10: true,
    scriptAutoMode: true,
    msgAsyncMode: true,
    msgAsyncMode377: true,
    skipTriggerArmed: true,
    scriptMwndOpenAnimeForce: true,
    mouseMoveByKeyDisabled: true,
    messageHidden: true,
    mouseCursorNo: 7,
    scriptFlag30: true,
    systemSkipDisabled: true,
    skipAllowed: false,
    skipUnreadOverride: true,
    scriptMessageNowait: true,
    scriptHideMwndDisabled: true,
    shortcutDisabled: true,
    endMsgByKeyDisabled: true,
    scriptHistoryRecordingDisabled: true,
    scriptMsgBackDispOff: true,
    scriptMouseCursorForceHidden: true,
    scriptMessageAnimationsDisabled: true,
    scriptMsgBackDisabled: true,
    scriptAutoSavePointDisabled: true,
    quakeStopped: true,
    cgTableDisabled: true,
    scriptKoeDontStopOn: true,
    scriptKoeDontStopOff: true,
    scriptBgmFade: true,
    speed: 42,
    joypadModeOverride: 3,
    mwndBtnTouchEnabled: false,
    lastKoeNo: 12,
    lastKoeChar: 4,
    systemMenuEnabled: false,
    messageButtonsEnabled: false,
  }).player;
  const blob = json(src.captureSave(false, true, 0));
  // Spot-pin the copy positions that differ between the 1.1.134.0 builds.
  assert.equal(blob.controls.scriptFlag10, true, 'tail pos31 (flag10)');
  assert.equal(blob.controls.quakeStopped, true, 'tail pos27 (quake)');
  assert.equal(blob.controls.cgTableDisabled, true, 'tail pos28 (cg)');
  assert.equal(blob.controls.scriptBgmFade, true, 'tail pos29 (bgm fade)');
  assert.equal(blob.controls.scriptAutoSavePointDisabled, true, 'tail pos30 (autosave)');
  assert.equal(blob.controls.msgAsyncMode377, true, 'pos13 MWND async byte');
  assert.equal(blob.controls.messageSpeedOverride, 42, 'speed dword pos10');

  const {player: dst, calls} = makePlayer();
  await dst.restoreSave(json(blob));
  for (const key of [
    'scriptFlag10',
    'scriptAutoMode',
    'msgAsyncMode',
    'msgAsyncMode377',
    'skipTriggerArmed',
    'scriptMwndOpenAnimeForce',
    'mouseMoveByKeyDisabled',
    'messageHidden',
    'scriptFlag30',
    'systemSkipDisabled',
    'skipUnreadOverride',
    'scriptMessageNowait',
    'scriptHideMwndDisabled',
    'shortcutDisabled',
    'endMsgByKeyDisabled',
    'scriptHistoryRecordingDisabled',
    'scriptMsgBackDispOff',
    'scriptMouseCursorForceHidden',
    'scriptMessageAnimationsDisabled',
    'scriptMsgBackDisabled',
    'scriptAutoSavePointDisabled',
    'quakeStopped',
    'cgTableDisabled',
    'scriptKoeDontStopOn',
    'scriptKoeDontStopOff',
    'scriptBgmFade',
  ])
    assert.equal(dst[key], true, `${key} restored`);
  assert.equal(dst.skipAllowed, false, 'ctrl-disable inverse restored');
  assert.equal(dst.mouseCursorNo, 7);
  assert.equal(dst.speed, 42);
  assert.equal(dst.joypadModeOverride, 3);
  assert.equal(dst.mwndBtnTouchEnabled, false, 'touch gate pos18 restored inverted');
  assert.equal(dst.lastKoeNo, 12);
  assert.equal(dst.lastKoeChar, 4);
  assert.equal(dst.systemMenuEnabled, false);
  assert.equal(dst.messageButtonsEnabled, false);
  assert.deepEqual(calls.displayed, [false], 'script-hidden message stays hidden on load');
  assert.deepEqual(
    json(dst.captureSave(false, true, 0)).controls,
    blob.controls,
    'flag block is idempotent across capture/restore',
  );
});

test('tsukikana-ginharu-save: gap bytes are not captured and survive a same-player load', async () => {
  const src = makePlayer({
    scriptFlag96: true,
    scriptFlag68: true,
    scriptFlag69: true,
    scriptFlag70: true,
    scriptMouseCursorHideOnoff: 1,
    scriptMouseCursorHideTime: 2500,
    keyWaitDisabled: true,
    msgAsyncModeOnce: true,
    scriptAutoModeMojiWait: 5,
    scriptAutoModeMinWait: 6,
    timeStopped: true,
  }).player;
  const blob = json(src.captureSave(false, true, 0));
  const text = JSON.stringify(blob);
  for (const key of [
    'scriptFlag96',
    'scriptFlag68',
    'scriptFlag69',
    'scriptFlag70',
    'scriptMouseCursorHideOnoff',
    'scriptMouseCursorHideTime',
    'keyWaitDisabled',
    'msgAsyncModeOnce',
    'scriptAutoModeMojiWait',
    'timeStopped',
  ])
    assert.ok(!text.includes(`"${key}"`), `${key} outside the serializer copy sequence`);

  // Fresh player: init defaults survive (native fresh-process load).
  const {player: fresh} = makePlayer();
  await fresh.restoreSave(json(blob));
  assert.equal(fresh.scriptFlag96, false);
  assert.equal(fresh.scriptFlag68, false);
  assert.equal(fresh.scriptMouseCursorHideOnoff, -1);
  assert.equal(fresh.keyWaitDisabled, false);
  assert.equal(fresh.msgAsyncModeOnce, false);
  assert.equal(fresh.scriptAutoModeMojiWait, -1);
  assert.equal(fresh.timeStopped, false);

  // Same player: live gap bytes survive the load untouched (the native
  // load never writes the gaps in any of 1.1.102.1/1.1.134.0/1.1.137.0/
  // 1.1.141.3), even though tsukikana places scriptFlag96 after
  // scriptFlag10 instead of before the tail block.
  await src.restoreSave(json(blob));
  assert.equal(src.scriptFlag96, true, 'live flag96 gap byte preserved');
  assert.equal(src.scriptFlag68, true);
  assert.equal(src.scriptMouseCursorHideOnoff, 1);
  assert.equal(src.keyWaitDisabled, true);
  assert.equal(src.msgAsyncModeOnce, true);
  assert.equal(src.scriptAutoModeMojiWait, 5);
  assert.equal(src.timeStopped, false, 'time stop is transient load state (restore clears it)');

  // Legacy web blobs carrying the fields still restore them.
  const legacy = json(blob);
  legacy.controls = {
    ...legacy.controls,
    scriptFlag96: true,
    scriptMouseCursorHideTime: 700,
  };
  const {player: legacyDst} = makePlayer();
  await legacyDst.restoreSave(legacy);
  assert.equal(legacyDst.scriptFlag96, true);
  assert.equal(legacyDst.scriptMouseCursorHideTime, 700);
});

test('tsukikana-ginharu-save: MWND member 31 sets the async byte, message clear zeroes it', async () => {
  const state = {msgAsyncMode377: false, display: {messageWindow: 0}};
  const result = await siglusStageMwndCommand(
    state,
    {path: [37, 2, -1, 0, 31], args: [], named: [], scene: 'main', line: 1},
    [37, 2, -1, 0, 31],
    [],
  );
  assert.equal(result, 0);
  assert.equal(state.msgAsyncMode377, true, 'MWND31 set (0x528a55 / 0x54f6c5 / 0x550825)');

  const clearing = {
    skipTriggerFired: true,
    msgAsyncMode: true,
    msgAsyncModeOnce: false,
    msgAsyncMode377: true,
    autoModeMojiCnt: 9,
    voiceAutoWaitBypassWindow: 0,
  };
  clearSiglusMessageWaitState(clearing, 0);
  assert.equal(
    clearing.msgAsyncMode377,
    false,
    'clear zeroes the byte (0x624a98 / ' + '0x650358 / 0x651628)',
  );
  assert.equal(clearing.msgAsyncMode, true, 'persistent async survives a clear');
  assert.equal(clearing.skipTriggerFired, false);
});

test('tsukikana-ginharu-save: print gate treats the MWND async byte as async reveal', async () => {
  const seen = [];
  const {player} = makePlayer({msgAsyncMode377: true, speed: 10});
  player.revealRun = async (_value, _chars, _speed, asyncMode) => {
    seen.push(asyncMode);
  };
  player.print('hello');
  await player.asyncReveal;
  assert.deepEqual(seen, [true], 'reveal cmps at 0x623761 / 0x64f152 / 0x650255');

  const seenSync = [];
  const {player: syncPlayer} = makePlayer({speed: 10});
  syncPlayer.revealRun = async (_value, _chars, _speed, asyncMode) => {
    seenSync.push(asyncMode);
  };
  await syncPlayer.print('hello');
  assert.deepEqual(seenSync, [false], 'no async byte: blocking reveal');
});

test('tsukikana-ginharu-save: MESSAGE_BACK_SAVE.CNT slices history (absent=0, CNT=100/150)', () => {
  const mk = (t) => ({name: '', text: [{text: t}], voices: []});
  const entries = [mk('a'), mk('b'), mk('c'), mk('d')];
  const noCnt = makePlayer({backlog: [...entries]});
  noCnt.player.game.config = new Map();
  assert.equal(
    json(noCnt.player.captureSave(false, true, 0)).history?.length ?? 0,
    0,
    'preset 0 (0x65f7b1 / 0x68ad2d / 0x68c00d): empty slice',
  );
  const cnt2 = makePlayer({backlog: [...entries]});
  cnt2.player.game.config = new Map([['MESSAGE_BACK_SAVE.CNT', '2']]);
  assert.deepEqual(
    json(cnt2.player.captureSave(false, true, 0)).history.map((e) => e.text[0].text),
    ['c', 'd'],
    'last CNT rows ride the save (recorder gates 0x623634 / 0x64f007 / 0x6502fb)',
  );
  const cnt150 = makePlayer({backlog: [...entries]});
  cnt150.player.game.config = new Map([['MESSAGE_BACK_SAVE.CNT', '150']]);
  assert.deepEqual(
    json(cnt150.player.captureSave(false, true, 0)).history.map((e) => e.text[0].text),
    ['a', 'b', 'c', 'd'],
  );
});

test('tsukikana-ginharu-save: MSGBK.HISTORY_CNT capacity defaults to 256, clamped [0,1024]', () => {
  const cfg = (...pairs) => new Map(pairs);
  assert.equal(siglusHistoryCapacity(cfg()), 256, 'preset 256 (0x65fcfa / 0x68b974 / 0x68cc54)');
  assert.equal(siglusHistoryCapacity(cfg(['MSGBK.HISTORY_CNT', '512'])), 512);
  assert.equal(siglusHistoryCapacity(cfg(['MSGBK.HISTORY_CNT', '0'])), 0);
  assert.equal(
    siglusHistoryCapacity(cfg(['MSGBK.HISTORY_CNT', '1025'])),
    256,
    'validator [0,0x400] rejects 1025 (0x6666e5 / 0x693194 / 0x69456b)',
  );
  assert.equal(siglusHistoryCapacity(cfg(['MSGBK.HISTORY_CNT', '-1'])), 256);
});

// ---------------------------------------------------------------------------
// Real checkpoints (skip cleanly when the volumes are not mounted). The
// full executed set is listed in the header; these stay always-on.

const REAL_CHECKPOINTS = [
  // ginharu (1.1.102.1)
  {binary: ginharu, saveAt: 1, advance: 3, entryScene: '_01start'},
  {binary: ginharu, saveAt: 5, advance: 3, entryScene: '_01start'},
  {binary: ginharu, saveAt: 10, advance: 3, entryScene: '_01start'},
  {binary: ginharu, saveAt: 20, advance: 3, entryScene: '_01start'},
  {binary: ginharu, saveAt: 37, advance: 13, entryScene: '_01start'},
  {binary: ginharu, saveAt: 40, advance: 3, entryScene: '_01start'},
  {binary: ginharu, saveAt: 80, advance: 3, entryScene: '_01start'},
  {binary: ginharu, saveAt: 5, advance: 3, entryScene: 'a共通0411_01（始業式）'},
  {binary: ginharu, saveAt: 20, advance: 3, entryScene: 'a共通0411_01（始業式）'},
  {binary: ginharu, saveAt: 10, advance: 3, entryScene: 'bベスリー_01_ep15_監修'},
  {binary: ginharu, saveAt: 5, advance: 3, entryScene: 'e瑞羽_02_学園編_190401'},
  {binary: ginharu, saveAt: 20, advance: 3, entryScene: '_01start', choicePick: 2},
  {binary: ginharu, saveAt: 80, advance: 3, entryScene: '_01start', choicePick: 2},
  // tsukikana (1.1.134.0)
  {binary: tsukikana, saveAt: 1, advance: 3, entryScene: '__start'},
  {binary: tsukikana, saveAt: 5, advance: 3, entryScene: '__start'},
  {binary: tsukikana, saveAt: 10, advance: 3, entryScene: '__start'},
  {binary: tsukikana, saveAt: 20, advance: 3, entryScene: '__start'},
  {binary: tsukikana, saveAt: 37, advance: 13, entryScene: '__start'},
  {binary: tsukikana, saveAt: 40, advance: 3, entryScene: '__start'},
  {binary: tsukikana, saveAt: 80, advance: 3, entryScene: '__start'},
  {binary: tsukikana, saveAt: 160, advance: 3, entryScene: '__start'},
  {binary: tsukikana, saveAt: 5, advance: 3, entryScene: 'a共通&灯華01(スクール)_01_監修済み'},
  {binary: tsukikana, saveAt: 20, advance: 3, entryScene: 'a共通&灯華01(スクール)_01_監修済み'},
  {binary: tsukikana, saveAt: 10, advance: 3, entryScene: 'c01雨音スクール（共通）_03'},
  {binary: tsukikana, saveAt: 40, advance: 3, entryScene: '__start', choicePick: 1},
  {binary: tsukikana, saveAt: 80, advance: 3, entryScene: '__start', choicePick: 2},
  // ssr (1.1.134.0)
  {binary: ssr, saveAt: 1, advance: 3, entryScene: '01雨音スクールアフター_01'},
  {binary: ssr, saveAt: 5, advance: 3, entryScene: '01雨音スクールアフター_01'},
  {binary: ssr, saveAt: 10, advance: 3, entryScene: '01雨音スクールアフター_01'},
  {binary: ssr, saveAt: 20, advance: 3, entryScene: '01雨音スクールアフター_01'},
  {binary: ssr, saveAt: 40, advance: 3, entryScene: '01雨音スクールアフター_01'},
  {binary: ssr, saveAt: 80, advance: 3, entryScene: '01雨音スクールアフター_01'},
  {binary: ssr, saveAt: 120, advance: 3, entryScene: '01雨音スクールアフター_01'},
  {binary: ssr, saveAt: 20, advance: 3, entryScene: '01雨音スクールアフター_11'},
  {binary: ssr, saveAt: 10, advance: 3, entryScene: '02雨音アフターアフター_12'},
  {binary: ssr, saveAt: 5, advance: 3, entryScene: '04雨音スクールダイジェスト_08'},
  {binary: ssr, saveAt: 40, advance: 3, entryScene: '01雨音スクールアフター_01', choicePick: 1},
  {binary: ssr, saveAt: 80, advance: 3, entryScene: '01雨音スクールアフター_01', choicePick: 2},
];

for (const cp of REAL_CHECKPOINTS) {
  const dataDir = resolveGameDataDir(cp.binary.gameDir);
  test(
    `tsukikana-ginharu-save(real): ${cp.binary.id} ${cp.entryScene} save@${cp.saveAt} advance@${cp.advance}${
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
