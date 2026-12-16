import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {siglusDispatchCommand} from '../dist/engines/siglus/command-router.js';
import {parseMwndLayout} from '../dist/engines/siglus/mwnd.js';
import {parseSiglusCompositeSpec} from '../dist/engines/siglus/text-layout.js';

// Phase 9 slice "09-hoshiori-rikka-and-fortune-world-all-102-scenes-sweep"
// regressions.
//
// Full-corpus sweeps (`tools/siglus-corpus-sweep.mjs --game=<id> --scenes
// --choices --excall --assets --webgl-snapshots`) ran both titles with zero
// hard failures:
//   * hoshiori-rikka (1.1.80.8, 53 scenes): story runs 61,123 commands /
//     1,108 pages, EXCALL 24,516 commands, assets DBS 3/3 TCT 1/1 GAN 2/2
//     OMV 10/10 WMV 1/1 G00 264/264 decoded (type 0: 48, type 2: 216),
//     2,052 + 105 WebGL snapshots, no NaN, no leaks, no unhandled.
//   * fortune-world (1.1.137.0, `StartData/GameData/`, 49 scenes): story
//     runs 115,791 commands / 2,056 pages, EXCALL 8,769 commands, assets
//     CGM 1/1 TCT 1/1 GAN 6/6 OVK 9/9 OMV 28/28 WMV 5/5 G00 1,064/1,064,
//     5,130 + 3 WebGL snapshots, no NaN, no leaks, no unhandled.
// Deep re-runs (every pack scene bare at entry 0: rikka 207,191 commands,
// fortune 107,027 commands; alt-branch picks 1-3 on every story/start
// scene) found exactly one bare-entry runtime error and no unhandled
// commands/properties, unknown display calls, or NaN geometry anywhere:
//
//   * rikka `_01menu_start` is a dead legacy trial-menu scene: no pack
//     scene string-references it, Gameexe.dat does not reference it, and
//     neither its `_tr_*` button graphics nor the six `k*_体験版…シーン`
//     trial scenes it calls are shipped in this title. Entering it bare
//     faults on the missing trial scene exactly as a native call into an
//     unshipped scene would; it is unreachable in normal play (the live
//     menu is `_01menu`). Diagnosis only — no engine change.
//   * BGM tables name tracks this title does not ship, referenced only by
//     non-story scenes: fortune bgm20/22/24/26/27/28/29/30/31/32 appear
//     solely in the `_extra`/`_extra_music` gallery lists (bgm27/bgm29
//     also in `_stuffroll`), and rikka bgm70 only in `_000_test_uta` and
//     bgm132 only in `ny_effects`. Every BGM name referenced by a fortune
//     story scene, and every rikka name except those two, ships a file;
//     native audio load of the gallery-only rows simply finds nothing.
//   * Bare-entry missing graphics (56 distinct in rikka gallery/test/dead
//     scenes such as `_01scn_select`, `_03_chr`, `_01menu_start`;
//     21 in fortune `_extra`, `_map`, `_stuffroll`) are genuinely
//     unshipped files: the rikka fandisk ships only 264 G00s and the
//     fortune extra/map art is not in its 1,064. Native blanks those
//     layers; the port's missing-image tolerance mirrors that.
//   * Pointer-poll loops (`_03_chr`, `_extra`, `_map`, `ny_effects`,
//     `_05_btn_test`) stop on command/poll/time budgets, never on errors:
//     a harness input limitation, not a stuck engine wait.
//
// No engine or format bug was found in either title, so the engine code
// is unchanged; the synthetic pins below lock the shared dispatcher
// semantics these titles exercise (global savepoint/selpoint queries,
// scene-name query, day-change savepoint hook, mwnd pen offset global
// 151 used by fortune, EXCALL font/joypad overrides used by fortune's
// config scenes, SE-stop named-arg overload, `+0` composite patterns
// from rikka `ny_effects`, and fortune's EXTEND_TYPE=1 MWND layout).
//
// Native VAs are 1.1.141.3 (anemoi SiglusEngine.exe, SHA-256 pinned, read
// with /usr/bin/objdump -d --x86-asm-syntax=intel), the reference binary
// for the shared dispatcher semantics; nothing is selected by game name.

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const anemoiBinary = corpus.binaries.find((b) => b.id === 'anemoi');
const anemoiExe = process.env.SIGLUS_ANEMOI_EXE ?? anemoiBinary.exePath;
const anemoiOptional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(anemoiExe);

const rikkaBinary = corpus.binaries.find((b) => b.id === 'hoshiori-rikka');
const fortuneBinary = corpus.binaries.find((b) => b.id === 'fortune-world');
const rikkaOptional = !fs.existsSync(path.join(rikkaBinary.gameDir, 'Scene.pck'));
const fortuneOptional = !fs.existsSync(
  path.join(fortuneBinary.gameDir, 'StartData', 'GameData', 'Scene.pck'),
);

function openAnemoi() {
  const bytes = fs.readFileSync(anemoiExe);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), anemoiBinary.analyzedSha256);
  const image = PeImage.parse(bytes);
  assert.equal(image.imageBase, 0x400000n);
  const off = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
  const u32 = (va) => bytes.readUInt32LE(off(va, 4));
  const bytesAt = (va, n) => [...bytes.subarray(off(va, n), off(va, n) + n)];
  return {bytesAt, u32};
}

test(
  'PE pins: global dispatcher slots for savepoint/selpoint/scene/pen ops',
  {
    skip: anemoiOptional,
  },
  () => {
    const {bytesAt, u32} = openAnemoi();
    // Global dispatcher 0x54fc20: cmp eax,0xbd at 0x54fceb (imm at 0x54fcec),
    // jmp [4*eax+0x551e5c] at 0x54fcf6 (disp32 at 0x54fcf9).
    assert.equal(u32(0x54fcec), 0xbd, 'global bound imm');
    assert.equal(u32(0x54fcf9), 0x551e5c, 'global jump table base');
    const globalSlot = (n) => u32(0x551e5c + n * 4);
    assert.equal(globalSlot(36), 0x550df6, 'global 36 savepoint leaf');
    assert.equal(globalSlot(110), 0x550ea2, 'global 110 check_selpoint leaf');
    assert.equal(globalSlot(111), 0x550e5d, 'global 111 clear_selpoint leaf');
    assert.equal(globalSlot(112), 0x550e29, 'global 112 savepoint-exists leaf');
    assert.equal(globalSlot(113), 0x550e1f, 'global 113 clear-savepoint leaf');
    assert.equal(globalSlot(116), 0x551305, 'global 116 message-window leaf');
    assert.equal(globalSlot(118), 0x5516e8, 'global 118 clear-history leaf');
    assert.equal(globalSlot(131), 0x550d5a, 'global 131 scene-name leaf');
    assert.equal(globalSlot(151), 0x551504, 'global 151 pen-offset alias stub');
    assert.equal(globalSlot(162), 0x551acb, 'global 162 last-selection leaf');
    // Alias stub 0x551504 stores mwnd member 0x54 (=84) at [ebp-0x26c] then
    // joins the shared tail: c7 85 94 fd ff ff <imm32> e9 <rel32>.
    assert.deepEqual(
      bytesAt(0x551504, 6),
      [0xc7, 0x85, 0x94, 0xfd, 0xff, 0xff],
      'pen-offset stub shape',
    );
    assert.equal(u32(0x55150a), 84, 'global 151 -> mwnd 84');
    // MWND dispatcher 0x553e80: jmp [4*eax+0x555520] at 0x553f08, eax = member+5.
    assert.equal(u32(0x555520 + (84 + 5) * 4), 0x554c3c, 'mwnd 84 pen-offset leaf');
  },
);

// ---------------------------------------------------------------------------
// Synthetic regressions (always on).
// ---------------------------------------------------------------------------

if (!globalThis.localStorage) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
}

function makeState(overrides = {}) {
  const calls = [];
  const state = {
    calls,
    usesLegacyIncludes: false,
    stagePath: (p) => p,
    game: {
      config: new Map(),
      saveKey: 'rikka-fortune-sweep-test',
      title: 'Sweep Test',
      pack: {sceneNames: [], scene: () => ({commandNames: []})},
    },
    display: {
      messageWindow: 3,
      clearFace: () => calls.push(['clearFace']),
      closeMessage: () => calls.push(['closeMessage']),
      setMessageSlide: () => {},
      setMwndPenOffset: (x, y) => calls.push(['setMwndPenOffset', x, y]),
      resetMwndPenOffset: () => calls.push(['resetMwndPenOffset']),
    },
    audio: {
      stop: (channel, fade) => calls.push(['audioStop', channel, fade]),
    },
    savePoint: undefined,
    stagedSelectionSave: undefined,
    selectionSaves: [],
    lastSelectionMessage: 'sel-msg',
    captureSave: (...a) => {
      calls.push(['captureSave', ...a]);
      return {checkpoint: 1};
    },
    beginDayObjects: () => calls.push(['beginDayObjects']),
    clearHistory: () => calls.push(['clearHistory']),
    recordUnhandled: () => calls.push(['recordUnhandled']),
    systemOption: () => false,
    ...overrides,
  };
  return state;
}

const cmd = (state, path, args = [], named = [], scene = 'main') =>
  siglusDispatchCommand(state, {path, args, named, scene, line: 1});

test('global 151 pen offset: 0 args resets, 2 args sets, other arities do neither', async () => {
  const state = makeState();
  assert.equal(await cmd(state, [151], []), 0);
  assert.deepEqual(state.calls, [['resetMwndPenOffset']]);
  state.calls.length = 0;
  assert.equal(await cmd(state, [151], [12, -7]), 0);
  assert.deepEqual(state.calls, [['setMwndPenOffset', 12, -7]]);
  state.calls.length = 0;
  assert.equal(await cmd(state, [151], [5]), 0, 'one-arg form is a handled no-op');
  assert.equal(await cmd(state, [151], [1, 2, 3]), 0, 'three-arg form is a handled no-op');
  assert.deepEqual(state.calls, [], 'non-0/2 arities never touch the pen offset');
});

test('global 112/113 savepoint existence check and clear round-trip', async () => {
  const state = makeState();
  assert.equal(await cmd(state, [112]), 0, 'no savepoint stored');
  state.savePoint = {checkpoint: 1};
  assert.equal(await cmd(state, [112]), 1, 'savepoint present');
  assert.equal(await cmd(state, [113]), 0);
  assert.equal(state.savePoint, undefined, 'global 113 clears the savepoint');
  assert.equal(await cmd(state, [112]), 0);
});

test('global 110/111 selection-save check and clear', async () => {
  const state = makeState();
  assert.equal(await cmd(state, [110]), 0, 'selection history empty');
  state.selectionSaves.push({checkpoint: 1});
  state.stagedSelectionSave = {checkpoint: 2};
  assert.equal(await cmd(state, [110]), 1, 'one selection save remembered');
  assert.equal(await cmd(state, [111]), 0);
  assert.deepEqual(state.selectionSaves, [], 'global 111 empties selection saves');
  assert.equal(state.stagedSelectionSave, undefined, 'global 111 drops the staged save');
  assert.equal(await cmd(state, [110]), 0);
});

test('global 116 returns the current message window; 131 returns the scene name', async () => {
  const state = makeState();
  assert.equal(await cmd(state, [116]), 3, 'display messageWindow verbatim');
  assert.equal(
    await cmd(state, [131], [], [], '_extra_music'),
    '_extra_music',
    'the executing scene name, as fortune gallery scenes query it',
  );
});

test('global 36 stores a savepoint; the day-change scene begins day objects first', async () => {
  const ordinary = makeState();
  assert.equal(await cmd(ordinary, [36], [], [], '01_序章１'), 0);
  assert.equal(ordinary.savePoint.checkpoint, 1);
  assert.deepEqual(
    ordinary.calls,
    [['captureSave', false, true, 1]],
    'ordinary scenes capture without the day-objects hook',
  );
  const day = makeState();
  assert.equal(await cmd(day, [36], [], [], '__sys_day_change'), 0);
  assert.deepEqual(
    day.calls,
    [['beginDayObjects'], ['captureSave', false, true, 1]],
    'the day-change scene resets day objects before capturing its savepoint',
  );
});

test('global 162 returns the last selection message; 118 clears history', async () => {
  const state = makeState();
  assert.equal(await cmd(state, [162]), 'sel-msg');
  assert.equal(await cmd(state, [118]), 0);
  assert.deepEqual(state.calls, [['clearHistory']]);
});

test('SE stop (root 45 member 7): positional fade verbatim, named-only uses the 100 ms default', async () => {
  const state = makeState();
  assert.equal(await cmd(state, [45, 7], [250]), 0);
  assert.deepEqual(state.calls.at(-1), ['audioStop', 'se', 250]);
  const namedOnly = makeState();
  // args[0] is a named argument (al0), not positional: native 0x564f98
  // overload applies its 100 ms fade instead of the named value.
  assert.equal(await cmd(namedOnly, [45, 7], [999], [0]), 0);
  assert.deepEqual(namedOnly.calls.at(-1), ['audioStop', 'se', 100]);
  const negative = makeState();
  assert.equal(await cmd(negative, [45, 7], [-5]), 0);
  assert.deepEqual(negative.calls.at(-1), ['audioStop', 'se', 0], 'fade clamps at zero');
});

test('EXCALL font overrides (65.13.87-95): set/get/init round-trip with native defaults', async () => {
  const state = makeState();
  assert.equal(await cmd(state, [65, 13, 88]), '', 'font name defaults to empty');
  assert.equal(await cmd(state, [65, 13, 92]), -1, 'futoku defaults to -1');
  assert.equal(await cmd(state, [65, 13, 95]), -1, 'shadow defaults to -1');
  assert.equal(await cmd(state, [65, 13, 87], ['font-a']), 0);
  assert.equal(await cmd(state, [65, 13, 88]), 'font-a');
  assert.equal(await cmd(state, [65, 13, 90], [1]), 0);
  assert.equal(await cmd(state, [65, 13, 92]), 1);
  assert.equal(await cmd(state, [65, 13, 93], [1]), 0);
  assert.equal(await cmd(state, [65, 13, 95]), 1);
  // Fortune config scenes init the overrides back to unset (65.13.89/91/94).
  assert.equal(await cmd(state, [65, 13, 89]), 0);
  assert.equal(await cmd(state, [65, 13, 88]), '', 'init_font_name unsets the name');
  assert.equal(await cmd(state, [65, 13, 91]), 0);
  assert.equal(await cmd(state, [65, 13, 92]), -1, 'init_font_futoku unsets futoku');
  assert.equal(await cmd(state, [65, 13, 94]), 0);
  assert.equal(await cmd(state, [65, 13, 95]), -1, 'init_font_shadow unsets shadow');
});

test('EXCALL joypad-mode override (65.13.98/99/100): set, get, reset to -1', async () => {
  const state = makeState();
  assert.equal(await cmd(state, [65, 13, 100]), -1, 'override unset defaults to -1');
  assert.equal(await cmd(state, [65, 13, 98], [2]), 0);
  assert.equal(await cmd(state, [65, 13, 100]), 2);
  assert.equal(await cmd(state, [65, 13, 99]), 0);
  assert.equal(await cmd(state, [65, 13, 100]), -1, 'op 99 resets the override');
});

test('composite spec with explicit +0 pattern (rikka ny_effects form) parses signed fields', () => {
  const spec = parseSiglusCompositeSpec('CG_MR18_BASE|cg_mr18_face(0,0,0)|cg_mr18_face2(0,0,+0)');
  assert.deepEqual(
    spec.layers.map((l) => [l.name, l.dx, l.dy, l.pattern]),
    [
      ['CG_MR18_BASE', 0, 0, 0],
      ['cg_mr18_face', 0, 0, 0],
      ['cg_mr18_face2', 0, 0, 0],
    ],
    'a leading + on any field is accepted and yields its numeric value',
  );
  const signed = parseSiglusCompositeSpec('a(+3,-4,-1)');
  assert.deepEqual(
    signed.layers.map((l) => [l.dx, l.dy, l.pattern]),
    [[3, -4, -1]],
  );
});

test('MWND EXTEND_TYPE=1 layout: window fills the screen from WINDOW_POS; text uses margins', () => {
  const cfg = new Map([
    ['SCREEN_SIZE', '1920, 1080'],
    ['MWND.001.EXTEND_TYPE', '1'],
    ['MWND.001.WINDOW_POS', '16, 16'],
    ['MWND.001.MESSAGE_MARGIN', '32, 32, 32, 32'],
    ['MWND.001.MOJI_SIZE', '20'],
    ['MWND.001.MOJI_SPACE', '0, 8'],
  ]);
  const layout = parseMwndLayout(cfg, 1);
  assert.equal(layout.extendType, 1);
  assert.deepEqual(layout.windowSize, [1904, 1064], 'screen minus window pos on both axes');
  assert.equal(layout.textX, 32, 'extend type 1 reads textX from MESSAGE_MARGIN.left');
  assert.equal(layout.textY, 32);
  const fixed = parseMwndLayout(
    new Map([
      ['SCREEN_SIZE', '1920, 1080'],
      ['MWND.001.EXTEND_TYPE', '0'],
      ['MWND.001.WINDOW_POS', '16, 16'],
      ['MWND.001.MESSAGE_MARGIN', '32, 32, 32, 32'],
    ]),
    1,
  );
  assert.deepEqual(fixed.windowSize, [1906, 353], 'fixed-type default window size');
});

// ---------------------------------------------------------------------------
// Optional corpus checks (skip cleanly when the external volume is absent).
// ---------------------------------------------------------------------------

let rikkaHeadlessPromise;
let fortuneHeadlessPromise;
let rikkaLightPromise;
let fortuneLightPromise;

// Lightweight pack+config load for discovery/BGM assertions: reads only
// Scene.pck/Gameexe.dat (plus bgm/ key names) instead of walking every
// shipped file on the external corpus volume.
async function loadLightGame(gameDir) {
  const {resolveGameDataDir} = await import('./helpers/siglus-headless-boot.mjs');
  const {openSiglusGame} = await import('../dist/engines/siglus/player.js');
  const dataDir = resolveGameDataDir(gameDir);
  const source = (bytes) => ({
    size: bytes.length,
    read: async (offset, length) => bytes.subarray(offset, offset + length),
  });
  const files = new Map();
  files.set('scene.pck', source(new Uint8Array(fs.readFileSync(path.join(dataDir, 'Scene.pck')))));
  files.set(
    'gameexe.dat',
    source(new Uint8Array(fs.readFileSync(path.join(dataDir, 'Gameexe.dat')))),
  );
  for (const name of fs.readdirSync(path.join(dataDir, 'bgm')))
    if (!name.startsWith('.')) files.set(`bgm/${name.toLowerCase()}`, source(new Uint8Array(0)));
  const game = await openSiglusGame(files);
  return {game, files};
}

function loadGameHeadless(gameDir, cache) {
  cache ??= (async () => {
    const {loadHeadlessGame, resolveGameDataDir} =
      await import('./helpers/siglus-headless-boot.mjs');
    return loadHeadlessGame(resolveGameDataDir(gameDir));
  })();
  return cache;
}
function loadRikkaHeadless() {
  rikkaHeadlessPromise ??= loadGameHeadless(rikkaBinary.gameDir);
  return rikkaHeadlessPromise;
}
function loadFortuneHeadless() {
  fortuneHeadlessPromise ??= loadGameHeadless(fortuneBinary.gameDir);
  return fortuneHeadlessPromise;
}
function loadRikkaLight() {
  rikkaLightPromise ??= loadLightGame(rikkaBinary.gameDir);
  return rikkaLightPromise;
}
function loadFortuneLight() {
  fortuneLightPromise ??= loadLightGame(fortuneBinary.gameDir);
  return fortuneLightPromise;
}

test('corpus rikka: pack discovery partitions all 53 scenes', {skip: rikkaOptional}, async () => {
  const [{discoverScenes}, {game}] = await Promise.all([
    import('../tools/siglus-corpus-sweep.mjs'),
    loadRikkaLight(),
  ]);
  const discovery = discoverScenes(game);
  assert.equal(discovery.total, 53);
  assert.deepEqual(discovery.story, ['k律佳_聖誕祭', 'ny_effects']);
  assert.equal(discovery.system.length, 50);
  assert.deepEqual(discovery.excallCandidates, [
    '_00_load_after',
    '_01cancel',
    '_01config',
    '_01load',
    '_01mwbtn',
    '_01save',
    '_04mwbtn_hide',
  ]);
  assert.equal(discovery.startScene, '_01start');
  assert.equal(discovery.menuScene, '_01menu');
});

test(
  'corpus fortune: pack discovery partitions all 49 scenes',
  {skip: fortuneOptional},
  async () => {
    const [{discoverScenes}, {game}] = await Promise.all([
      import('../tools/siglus-corpus-sweep.mjs'),
      loadFortuneLight(),
    ]);
    const discovery = discoverScenes(game);
    assert.equal(discovery.total, 49);
    assert.equal(discovery.story.length, 10);
    assert.equal(discovery.system.length, 38);
    assert.equal(discovery.excallCandidates.length, 12);
    assert.equal(discovery.startScene, '_start');
    assert.equal(discovery.menuScene, '_titlemenu');
  },
);

test(
  'corpus rikka: _01menu_start is a dead trial-menu scene referencing unshipped scenes',
  {skip: rikkaOptional},
  async () => {
    const [{createCorpusShared, discoverScenes, runCorpusSceneUnit}, loaded] = await Promise.all([
      import('../tools/siglus-corpus-sweep.mjs'),
      loadRikkaHeadless(),
    ]);
    const {game, files, getG00Meta} = loaded;
    const discovery = discoverScenes(game);
    assert.equal(
      discovery.gameexeRefs.includes('_01menu_start'),
      false,
      'Gameexe.dat never references the dead trial menu',
    );
    const referrers = game.pack.sceneNames.filter((name) =>
      (game.pack.scene(name).strings ?? []).includes('_01menu_start'),
    );
    assert.deepEqual(referrers, [], 'no scene name-references _01menu_start');
    const script = game.pack.scene('_01menu_start');
    for (const trial of [
      'kそら_体験版Ｈシーン',
      'k真里花_体験版エッチシーン',
      'k夏希_体験版Ｈシーン',
      'k美砂_体験版エッチシーン',
      'k律佳_体験版エッチシーン',
      'k透子_体験版エッチシーン',
    ]) {
      assert.ok(script.strings.includes(trial), `${trial} is a called name in the dead scene`);
      assert.equal(game.pack.sceneNames.includes(trial), false, `${trial} is not shipped`);
    }
    const g00Dir = path.join(rikkaBinary.gameDir, 'g00');
    for (const name of ['_tr_menu_base', '_tr_menu_sr', '_tr_title'])
      assert.equal(
        fs.existsSync(path.join(g00Dir, `${name}.g00`)),
        false,
        `${name}.g00 genuinely not shipped`,
      );
    const result = await runCorpusSceneUnit(game, files, getG00Meta, createCorpusShared(), {
      scene: '_01menu_start',
      entry: 0,
      maxCommands: 8000,
      maxPages: 40,
      timeoutMs: 3000,
    });
    assert.match(
      String(result.runtimeError),
      /Missing Siglus scene kそら_体験版Ｈシーン/,
      'bare entry faults only on the unshipped trial-scene call',
    );
    assert.deepEqual(result.nanViolations, []);
  },
);

test(
  'corpus fortune: story-referenced BGM all ships; unshipped names are gallery/staffroll only',
  {skip: fortuneOptional},
  async () => {
    const [{discoverScenes, validateBgmTable}, {game, files}] = await Promise.all([
      import('../tools/siglus-corpus-sweep.mjs'),
      loadFortuneLight(),
    ]);
    const discovery = discoverScenes(game);
    const table = validateBgmTable(files, game.config);
    assert.equal(table.total, 32);
    assert.equal(table.ok, 22);
    const missing = new Set(table.missing.map((m) => m.split(' ->')[0].toLowerCase()));
    assert.deepEqual([...missing].sort(), [
      'bgm20',
      'bgm22',
      'bgm24',
      'bgm26',
      'bgm27',
      'bgm28',
      'bgm29',
      'bgm30',
      'bgm31',
      'bgm32',
    ]);
    const bgmRef = (scene) =>
      (game.pack.scene(scene).strings ?? []).filter(
        (v) => typeof v === 'string' && /^bgm\d+$/i.test(v),
      );
    const storyUnshipped = new Set(discovery.story.flatMap(bgmRef).map((v) => v.toLowerCase()));
    for (const scene of ['_start', '_titlemenu'])
      for (const v of bgmRef(scene)) storyUnshipped.add(v.toLowerCase());
    assert.deepEqual(
      [...storyUnshipped].filter((name) => missing.has(name)),
      [],
      'no story/start/menu-referenced track is unshipped',
    );
    const referrersOf = new Map();
    for (const scene of game.pack.sceneNames)
      for (const v of bgmRef(scene)) {
        const key = v.toLowerCase();
        if (!missing.has(key)) continue;
        if (!referrersOf.has(key)) referrersOf.set(key, new Set());
        referrersOf.get(key).add(scene);
      }
    for (const [name, refs] of referrersOf)
      for (const ref of refs)
        assert.ok(
          ['_extra', '_extra_music', '_stuffroll'].includes(ref),
          `${name} is referenced only by gallery/staffroll scenes, not ${ref}`,
        );
  },
);

test(
  'corpus rikka: referenced-but-unshipped BGM is exactly bgm70 (test scene) and bgm132 (ny_effects)',
  {skip: rikkaOptional},
  async () => {
    const [{validateBgmTable}, {game, files}] = await Promise.all([
      import('../tools/siglus-corpus-sweep.mjs'),
      loadRikkaLight(),
    ]);
    const table = validateBgmTable(files, game.config);
    assert.equal(table.total, 55);
    assert.equal(table.ok, 11, 'only 11 BGM files ship in this fandisk');
    const missing = new Set(table.missing.map((m) => m.split(' ->')[0].toLowerCase()));
    const referrersOf = new Map();
    for (const scene of game.pack.sceneNames)
      for (const v of game.pack.scene(scene).strings ?? []) {
        if (typeof v !== 'string' || !/^bgm\d+$/i.test(v)) continue;
        const key = v.toLowerCase();
        if (!missing.has(key)) continue;
        if (!referrersOf.has(key)) referrersOf.set(key, new Set());
        referrersOf.get(key).add(scene);
      }
    assert.deepEqual([...referrersOf.keys()].sort(), ['bgm132', 'bgm70']);
    assert.deepEqual([...referrersOf.get('bgm70')], ['_000_test_uta']);
    assert.deepEqual([...referrersOf.get('bgm132')], ['ny_effects']);
  },
);

test(
  'corpus both: bounded START runs are error-free; EXCALL scenes leak nothing',
  {skip: rikkaOptional || fortuneOptional},
  async () => {
    const sweep = await import('../tools/siglus-corpus-sweep.mjs');
    let totalSnapshots = 0;
    for (const load of [loadRikkaHeadless, loadFortuneHeadless]) {
      const {game, files, getG00Meta} = await load();
      const discovery = sweep.discoverScenes(game);
      const start = await sweep.runCorpusSceneUnit(
        game,
        files,
        getG00Meta,
        sweep.createCorpusShared(),
        {
          scene: discovery.startScene,
          maxCommands: 20000,
          maxPages: 8,
          timeoutMs: 3000,
          preferStartButton: true,
          webglSnapshots: true,
        },
      );
      assert.equal(start.runtimeError, null, `${discovery.startScene} runtime error`);
      assert.deepEqual(start.nanViolations, []);
      assert.equal(start.unhandledCmds, 0);
      assert.equal(start.unhandledProps, 0);
      assert.deepEqual(start.webgl.errors, []);
      totalSnapshots += start.webgl.snapshots;

      const {refs, storylike} = sweep.classifyExcallCandidates(game, discovery);
      const shared = sweep.createCorpusShared();
      for (const scene of discovery.excallCandidates) {
        const strict = refs.has(scene) && !storylike.has(scene);
        const result = await sweep.runCorpusSceneUnit(game, files, getG00Meta, shared, {
          scene,
          entry: sweep.resolveSceneEntry(game, scene),
          isExcall: strict,
          maxCommands: 4000,
          maxPages: 40,
          timeoutMs: 800,
          webglSnapshots: strict,
        });
        assert.equal(result.runtimeError, null, `${scene} runtime error`);
        assert.deepEqual(result.nanViolations, [], `${scene} NaN geometry`);
        if (strict) {
          assert.deepEqual(result.excallLeaks, [], `${scene} EXCALL leak`);
          assert.deepEqual(result.webgl.errors, [], `${scene} WebGL snapshot error`);
          totalSnapshots += result.webgl.snapshots;
        }
      }
    }
    assert.ok(totalSnapshots > 0, 'live stages are snapshotted during the runs');
  },
);
