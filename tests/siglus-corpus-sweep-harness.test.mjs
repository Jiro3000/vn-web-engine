import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {SiglusScenePack} from '../dist/formats/siglus/scene-pack.js';
import {
  captureExcallBaseline,
  checkExcallLeaks,
  discoverScenes,
  evaluateWebGlSnapshot,
  findNonFiniteValues,
  loadCorpus,
  maxChoiceArity,
  parseCorpusJson,
  parseCorpusSweepArgs,
  pickChoiceIndex,
  planBranchPicks,
  resolveGameDataDir,
  resolveSceneEntry,
  runCorpusSceneUnit,
  selectCorpusGames,
  validateAssetSource,
  validateBgmTable,
} from '../tools/siglus-corpus-sweep.mjs';

/**
 * Fast deterministic harness tests for tools/siglus-corpus-sweep.mjs (the
 * zero-browser 10-game scene/asset/WebGL2-snapshot explorer). Synthetic
 * fakes cover CLI parsing, Scene.pck/Gameexe-derived scene discovery,
 * multi-branch choice planning, WebGL2 snapshot NaN/exception detection,
 * EXCALL leak detection and corrupt-asset detection; they always run.
 * Tests that touch the real corpus volumes skip cleanly when a game is
 * not mounted, and no wall-clock durations are asserted.
 */

function graphic(overrides = {}) {
  return {image: null, width: 100, height: 50, x: 0, y: 0, centerX: 0, centerY: 0, ...overrides};
}

function makeObject(overrides = {}) {
  return {
    name: 'obj',
    frames: [graphic()],
    x: 0,
    y: 0,
    visible: true,
    pattern: 0,
    ...overrides,
  };
}

function fakePlayer(objectsList) {
  return {
    objects: [new Map(objectsList.map((obj, i) => [i, obj])), new Map()],
    messageObjects: new Map(),
    messageFaces: new Map(),
    stageEffects: new Map(),
    maskEvents: new Map(),
    excallAllocated: false,
    excallFlags: new Map(),
    excallJoypadModeOverride: -1,
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupProps: new Map(),
    frameActions: new Map(),
  };
}

function fakeGame(sceneNames, configEntries) {
  return {
    pack: {sceneNames},
    config: new Map(configEntries),
  };
}

// --- CLI parsing -------------------------------------------------------------

test('corpus-sweep args: defaults run the scene sweep for all games', () => {
  const opts = parseCorpusSweepArgs([]);
  assert.equal(opts.game, 'all');
  assert.equal(opts.scenes, true);
  assert.equal(opts.runScenes, true);
  assert.equal(opts.assets, false);
  assert.equal(opts.choices, false);
  assert.equal(opts.excall, false);
  assert.equal(opts.webglSnapshots, false);
  assert.equal(opts.limit, Infinity);
  assert.equal(opts.maxBranches, 4);
  assert.deepEqual(opts.unknown, []);
});

test('corpus-sweep args: combined phases, =values and next-arg values', () => {
  const opts = parseCorpusSweepArgs([
    '--game=anemoi',
    '--choices',
    '--webgl-snapshots',
    '--json=/tmp/out.json',
    '--limit=3',
    '--max-branches=2',
    '--g00-limit=7',
    '--verbose',
  ]);
  assert.equal(opts.game, 'anemoi');
  assert.equal(opts.choices, true);
  assert.equal(opts.webglSnapshots, true);
  assert.equal(opts.runScenes, true);
  assert.equal(opts.json, '/tmp/out.json');
  assert.equal(opts.limit, 3);
  assert.equal(opts.maxBranches, 2);
  assert.equal(opts.g00Limit, 7);
  assert.equal(opts.verbose, true);

  assert.equal(parseCorpusSweepArgs(['--game', 'ssr']).game, 'ssr');
  assert.equal(parseCorpusSweepArgs(['--json', 'rel.json']).json, 'rel.json');
});

test('corpus-sweep args: --excall with --webgl-snapshots snapshots EXCALL runs only', () => {
  const opts = parseCorpusSweepArgs(['--excall', '--webgl-snapshots']);
  assert.equal(opts.excall, true);
  assert.equal(opts.webglSnapshots, true);
  assert.equal(opts.runScenes, false, 'story sweep must not piggy-back on an EXCALL-only request');
  assert.equal(parseCorpusSweepArgs(['--assets']).runScenes, false);
  assert.equal(parseCorpusSweepArgs(['--assets', '--webgl-snapshots']).runScenes, true);
});

test('corpus-sweep args: unknown flags are collected, junk limits ignored', () => {
  const opts = parseCorpusSweepArgs(['--bogus=1', '--limit=abc']);
  assert.deepEqual(opts.unknown, ['--bogus=1']);
  assert.equal(opts.limit, Infinity);
});

// --- Corpus selection --------------------------------------------------------

function synthCorpus() {
  return {
    schema: 'siglus-binary-corpus/v1',
    binaries: [
      {id: 'game-a', exePath: '/a/SiglusEngine.exe', gameDir: '/a'},
      {id: 'game-b', exePath: '/b/SiglusEngine.exe', gameDir: '/b'},
    ],
  };
}

test('corpus-sweep corpus: schema validation, selection and invalid-id error', () => {
  const corpus = parseCorpusJson(JSON.stringify(synthCorpus()));
  assert.deepEqual(
    selectCorpusGames(corpus, 'all').map((b) => b.id),
    ['game-a', 'game-b'],
  );
  assert.deepEqual(
    selectCorpusGames(corpus, 'game-b').map((b) => b.id),
    ['game-b'],
  );
  assert.throws(() => selectCorpusGames(corpus, 'nope'), /game-a.*game-b|game-b.*game-a/);
  assert.throws(() => parseCorpusJson('{"schema":"other","binaries":[]}'), /corpus/);
  const dup = synthCorpus();
  dup.binaries.push({id: 'game-a', exePath: '/c/SiglusEngine.exe', gameDir: '/c'});
  assert.throws(() => parseCorpusJson(JSON.stringify(dup)), /Duplicate/);
});

test('corpus-sweep corpus: the shipped corpus lists 10 games', () => {
  const corpus = loadCorpus();
  assert.equal(corpus.binaries.length, 10);
  for (const binary of corpus.binaries) {
    assert.ok(binary.id && binary.gameDir && binary.exePath, binary.id);
  }
});

// --- Scene discovery (Gameexe/Scene.pck derived) ------------------------------

test('corpus-sweep discovery: story/system partition and EXCALL candidates from Gameexe refs', () => {
  const game = fakeGame(
    [
      '01_story',
      '_start',
      '__sys_menu',
      '__sys_config_text',
      'a_common_01',
      '_01menu',
      '_sc_macro',
      'story2',
    ],
    [
      ['START_SCENE', '"_start", 00'],
      ['MENU_SCENE', '"__sys_menu", 00'],
      ['CONFIG_SCENE', '"__sys_config_text", 00'],
      ['SAVE_SCENE', '"_01menu", 00'],
      ['LOOSE', '"not_in_pack"'],
    ],
  );
  const found = discoverScenes(game);
  assert.equal(found.total, 8);
  assert.equal(found.startScene, '_start');
  assert.equal(found.menuScene, '__sys_menu');
  assert.deepEqual(found.story, ['01_story', 'a_common_01', 'story2']);
  assert.deepEqual(found.system, ['__sys_menu', '__sys_config_text', '_01menu', '_sc_macro']);
  // EXCALL candidates: Gameexe-quoted refs (__sys_config_text, _01menu)
  // plus _*sys* pack scenes, excluding start/menu, in pack order.
  assert.deepEqual(found.excallCandidates, ['__sys_config_text', '_01menu']);
  assert.equal(
    found.story.length + found.system.length + 1,
    found.total,
    'start partitions the rest',
  );
});

test('corpus-sweep discovery: missing Gameexe scenes degrade to null', () => {
  const game = fakeGame(
    ['s1', '_x'],
    [
      ['START_SCENE', '"missing_start"'],
      ['MENU_SCENE', '"missing_menu", 00'],
    ],
  );
  const found = discoverScenes(game);
  assert.equal(found.startScene, null);
  assert.equal(found.menuScene, null);
  assert.deepEqual(found.story, ['s1']);
  assert.deepEqual(found.system, ['_x']);
});

test('corpus-sweep discovery: nested Scene.pck directories resolve (depth 1 and 2)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'siglus-corpus-sweep-'));
  try {
    assert.equal(resolveGameDataDir(root), null);
    const deep = path.join(root, 'StartData', 'GameData');
    fs.mkdirSync(deep, {recursive: true});
    fs.writeFileSync(path.join(deep, 'Scene.pck'), 'x');
    fs.writeFileSync(path.join(deep, 'Gameexe.dat'), 'x');
    assert.equal(resolveGameDataDir(root), deep);
    const shallow = path.join(root, '1st_beat');
    fs.mkdirSync(shallow);
    fs.writeFileSync(path.join(shallow, 'Scene.pck'), 'x');
    fs.writeFileSync(path.join(shallow, 'Gameexe.dat'), 'x');
    assert.equal(resolveGameDataDir(path.join(root, 'StartData')), deep);
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
});

test('corpus-sweep discovery: MSGBK.LOAD_CALL label resolves to its numeric entry', () => {
  const game = {
    config: new Map([['MSGBK.LOAD_CALL', '"sc1", "$$load_call"']]),
    pack: {
      sceneNames: ['sc1', 'other'],
      commandNames: ['$$load_call', 'unrelated'],
      commandScenes: [0, 40, 1, 99],
      scene: () => ({entries: [0, 40, 80], commandNames: [], commands: []}),
    },
  };
  assert.equal(resolveSceneEntry(game, 'sc1'), 1);
  assert.equal(resolveSceneEntry(game, 'other'), 0);
  const noKey = {...game, config: new Map()};
  assert.equal(resolveSceneEntry(noKey, 'sc1'), 0);
});

// --- Multi-branch choice exploration ------------------------------------------

test('corpus-sweep choices: arity planning explores every branch, capped', () => {
  assert.equal(pickChoiceIndex(0, 3), 0);
  assert.equal(pickChoiceIndex(5, 3), 2);
  assert.equal(pickChoiceIndex(-1, 3), 2);
  assert.equal(pickChoiceIndex(2, 0), 0);

  const result = {
    scene: 's',
    choicesHit: [
      {scene: 's', line: 1, count: 2},
      {scene: 's', line: 9, count: 3},
    ],
    buttonChoicesHit: [{group: 0, count: 4}],
  };
  assert.equal(maxChoiceArity(result), 4);
  assert.deepEqual(planBranchPicks(result, 4), [1, 2, 3]);
  assert.deepEqual(planBranchPicks(result, 2), [1]);
  assert.deepEqual(planBranchPicks({choicesHit: [], buttonChoicesHit: []}), []);
  assert.deepEqual(planBranchPicks({choicesHit: [{count: 1}]}), []);
  // The option-0 pass plus the planned picks cover every branch index.
  const covered = new Set([0, ...planBranchPicks(result, 4)]);
  assert.deepEqual([...covered].sort(), [0, 1, 2, 3]);
});

// --- Non-finite detection ------------------------------------------------------

test('corpus-sweep nonfinite: nested NaN/Infinity flagged, endAt/opaque fields skipped, cycles safe', () => {
  const out = [];
  findNonFiniteValues(
    {a: [1, Infinity], b: {c: Number.NaN}, endAt: Infinity, image: {x: Number.NaN}},
    'root',
    out,
  );
  assert.ok(
    out.some((v) => v.startsWith('root.a[1]=Infinity')),
    out.join(';'),
  );
  assert.ok(
    out.some((v) => v.startsWith('root.b.c=NaN')),
    out.join(';'),
  );
  assert.ok(!out.some((v) => v.includes('endAt') || v.includes('image')), out.join(';'));

  assert.deepEqual(findNonFiniteValues({time: {iterations: Infinity}}, 'event'), []);
  assert.deepEqual(
    findNonFiniteValues({time: {iterations: -Infinity}, iterations: Infinity}, 'event'),
    ['event.time.iterations=-Infinity', 'event.iterations=Infinity'],
  );
  const cyclic = {x: 1};
  cyclic.self = cyclic;
  assert.deepEqual(findNonFiniteValues(cyclic, 'c'), []);

  const fromMap = findNonFiniteValues(new Map([['k', {y: -Infinity}]]), 'm');
  assert.deepEqual(fromMap, ['m.get(k).y=-Infinity']);
});

// --- WebGL2 snapshot evaluation -------------------------------------------------

test('corpus-sweep webgl: clean synthetic stage evaluates with zero violations and probes buttons', () => {
  const player = fakePlayer([
    makeObject({name: 'bg', order: 0}),
    makeObject({name: 'btn', x: 10, y: 10, order: 1, button: {id: 7, group: 0}}),
  ]);
  const snap = evaluateWebGlSnapshot(player, {now: 10000, width: 800, height: 600});
  assert.deepEqual(snap.errors, []);
  assert.deepEqual(snap.violations, []);
  assert.equal(snap.snapshots, 1);
  assert.equal(snap.quads, 2);
  assert.ok(snap.probes >= 4, `expected centre/corner/button probes, got ${snap.probes}`);
});

test('corpus-sweep webgl: NaN/Infinity quad geometry is detected', () => {
  const nanPlayer = fakePlayer([makeObject({name: 'bad-x', x: Number.NaN})]);
  const nanSnap = evaluateWebGlSnapshot(nanPlayer, {now: 10000, width: 800, height: 600});
  assert.ok(nanSnap.violations.length > 0, 'NaN x must be flagged');
  assert.ok(
    nanSnap.violations.some((v) => /objects\[0\]/.test(v)),
    nanSnap.violations.join(';'),
  );

  const infPlayer = fakePlayer([makeObject({name: 'bad-rot', rotateZ: Infinity})]);
  const infSnap = evaluateWebGlSnapshot(infPlayer, {now: 10000, width: 800, height: 600});
  assert.ok(infSnap.violations.length > 0, 'Infinity rotation must be flagged');
});

test('corpus-sweep webgl: evaluator exceptions and bad timestamps are captured, never thrown', () => {
  const boom = makeObject({name: 'boom'});
  Object.defineProperty(boom, 'x', {
    get() {
      throw new Error('synthetic getter boom');
    },
    enumerable: true,
  });
  const snap = evaluateWebGlSnapshot(fakePlayer([boom]), {now: 10000, width: 800, height: 600});
  assert.ok(
    snap.errors.some((e) => /boom/i.test(e)),
    `expected captured boom error, got ${snap.errors.join('; ')}`,
  );

  const badNow = evaluateWebGlSnapshot(fakePlayer([makeObject({})]), {
    now: Number.NaN,
    width: 800,
    height: 600,
  });
  assert.ok(badNow.errors.length > 0, 'NaN timestamp must surface as captured errors');
  assert.deepEqual(badNow.violations, []);
});

// --- EXCALL leak detection -------------------------------------------------------

test('corpus-sweep excall: clean player has no leaks; every leak class is detected', () => {
  const clean = fakePlayer([makeObject({name: 'story'})]);
  const before = captureExcallBaseline(clean);
  assert.deepEqual(checkExcallLeaks(clean, before), []);

  const cases = [
    [
      (p) => {
        p.excallAllocated = true;
      },
      /excallAllocated/,
    ],
    [
      (p) => {
        p.systemObjects = new Map([[0, makeObject({})]]);
      },
      /systemObjects=1/,
    ],
    [
      (p) => {
        p.systemBackObjects = new Map([[0, makeObject({})]]);
      },
      /systemBackObjects=1/,
    ],
    [
      (p) => {
        p.systemFrontObjects = new Map([[0, makeObject({})]]);
      },
      /systemFrontObjects=1/,
    ],
    [
      (p) => {
        p.excallFlags.set('f', 1);
      },
      /excallFlags=1/,
    ],
    [
      (p) => {
        p.excallJoypadModeOverride = 2;
      },
      /excallJoypadModeOverride=2/,
    ],
    [
      (p) => {
        p.activeGroups.add(100001);
      },
      /activeGroup=100001/,
    ],
    [
      (p) => {
        p.cancelGroups.add(100002);
      },
      /cancelGroup=100002/,
    ],
    [
      (p) => {
        p.groupProps.set('65.1.0', 1);
      },
      /groupProp=65\.1\.0/,
    ],
    [
      (p) => {
        p.frameActions.set('a', {path: [65, 1]});
      },
      /leakedFrameAction/,
    ],
    [
      (p) => {
        p.objects[0].set(9, makeObject({name: 'extra'}));
      },
      /mainObjectsMutated/,
    ],
    [
      (p) => {
        p.stageEffects.set('70.0', {});
      },
      /stageEffectsMutated/,
    ],
    [
      (p) => {
        p.maskEvents.set(0, {});
      },
      /maskEventsMutated/,
    ],
  ];
  for (const [mutate, pattern] of cases) {
    const player = fakePlayer([makeObject({name: 'story'})]);
    mutate(player);
    const leaks = checkExcallLeaks(player, before);
    assert.ok(
      leaks.some((l) => pattern.test(l)),
      `expected ${pattern} in ${leaks.join(', ')}`,
    );
  }
});

// --- Asset validation --------------------------------------------------------------

function synthSource(bytes) {
  return {
    size: bytes.length,
    read: async (offset = 0, length) =>
      bytes.slice(offset, length === undefined ? undefined : offset + length),
  };
}

test('corpus-sweep assets: corrupt headers are classified failures for every format', async () => {
  const garbage = new Uint8Array(64).fill(0xab);
  const expectations = new Map([
    ['a.dbs', 'dbs'],
    ['a.cgm', 'cgm'],
    ['a.tct', 'tct'],
    ['a.gan', 'gan'],
    ['a.ovk', 'ovk'],
    ['a.owp', 'owp'],
    ['a.omv', 'omv'],
    ['a.g00', 'g00'],
  ]);
  for (const [key, bucket] of expectations) {
    const result = await validateAssetSource(key, synthSource(garbage));
    assert.equal(result.bucket, bucket, key);
    assert.equal(result.ok, false, `${key} garbage must fail (${bucket})`);
    assert.ok(result.error, `${key} must carry an error message`);
  }
  const wmvBad = await validateAssetSource('a.wmv', synthSource(garbage));
  assert.equal(wmvBad.ok, false);
  assert.match(wmvBad.error, /WMV|ASF/);

  const skipped = await validateAssetSource('notes.txt', synthSource(garbage));
  assert.equal(skipped.bucket, null);
  assert.equal(skipped.ok, true);
});

test('corpus-sweep assets: synthetic OggS OWP head validates', async () => {
  const bytes = new Uint8Array(64);
  bytes.set([0x4f, 0x67, 0x67, 0x53]); // "OggS"
  const result = await validateAssetSource('bgm/x.owp', synthSource(bytes));
  assert.equal(result.bucket, 'owp');
  assert.equal(result.ok, true, result.error);
});

test('corpus-sweep assets: BGM table slots resolve against shipped files', () => {
  const config = new Map([
    ['BGM.000', '"bgm01", "bgm01"'],
    ['BGM.001', '"missing", "bgm99"'],
  ]);
  const files = new Map([['bgm/bgm01.ogg', synthSource(new Uint8Array(4))]]);
  const report = validateBgmTable(files, config);
  assert.equal(report.total, 2);
  assert.equal(report.ok, 1);
  assert.deepEqual(report.missing, ['missing -> bgm/bgm99.*']);
});

// --- Real corpus (skips cleanly when unmounted) ------------------------------------

const packCache = new Map();

function loadPack(gameDir) {
  if (packCache.has(gameDir)) return packCache.get(gameDir);
  const dataDir = resolveGameDataDir(gameDir);
  if (!dataDir) {
    packCache.set(gameDir, null);
    return null;
  }
  const packBytes = fs.readFileSync(path.join(dataDir, 'Scene.pck'));
  const pack = new SiglusScenePack(
    new Uint8Array(packBytes.buffer, packBytes.byteOffset, packBytes.byteLength),
  );
  const gameexeName = fs.readdirSync(dataDir).find((n) => /^gameexe\.dat$/i.test(n));
  const config = gameexeName
    ? pack.configuration(new Uint8Array(fs.readFileSync(path.join(dataDir, gameexeName))))
    : new Map();
  const loaded = {dataDir, pack, config};
  packCache.set(gameDir, loaded);
  return loaded;
}

for (const binary of loadCorpus().binaries) {
  const mounted = resolveGameDataDir(binary.gameDir) !== null;
  test(
    `corpus-sweep real corpus: ${binary.id} pack discovery partitions every scene`,
    {skip: !mounted},
    () => {
      const loaded = loadPack(binary.gameDir);
      assert.ok(loaded, `${binary.id} data dir must resolve`);
      const found = discoverScenes(loaded);
      assert.ok(found.startScene, `${binary.id} START_SCENE must name a pack scene`);
      assert.ok(found.menuScene, `${binary.id} MENU_SCENE must name a pack scene`);
      assert.equal(found.total, loaded.pack.sceneNames.length);
      assert.equal(
        found.story.length + found.system.length + 1,
        found.total,
        `${binary.id}: story + system + start must partition the pack`,
      );
      assert.ok(found.excallCandidates.length >= 1, `${binary.id} must expose EXCALL candidates`);
      for (const name of found.excallCandidates) {
        assert.ok(loaded.pack.sceneNames.includes(name), name);
        assert.notEqual(name, found.startScene);
      }
    },
  );
}

test('corpus-sweep real corpus: mounted packs total 2,903 scenes when fully mounted', () => {
  const corpus = loadCorpus();
  const loaded = corpus.binaries.map((b) => loadPack(b.gameDir));
  if (loaded.some((entry) => entry === null)) {
    // Partially mounted corpus: only the mounted fraction is checkable.
    const mountedTotal = loaded.reduce((a, e) => a + (e?.pack.sceneNames.length ?? 0), 0);
    assert.ok(mountedTotal > 0, 'expected at least one mounted corpus game in this environment');
    return;
  }
  assert.equal(
    loaded.reduce((a, e) => a + e.pack.sceneNames.length, 0),
    2903,
  );
});

test(
  'corpus-sweep real corpus: bounded anemoi START run is error-free with WebGL snapshots',
  {
    skip:
      resolveGameDataDir(loadCorpus().binaries.find((b) => b.id === 'anemoi')?.gameDir ?? '') ===
      null,
  },
  async () => {
    const binary = loadCorpus().binaries.find((b) => b.id === 'anemoi');
    const dataDir = resolveGameDataDir(binary.gameDir);
    const {loadHeadlessGame} = await import('./helpers/siglus-headless-boot.mjs');
    const {game, files, getG00Meta} = await loadHeadlessGame(dataDir);
    const shared = {
      scenesVisited: new Set(),
      observedCommands: new Set(),
      observedProperties: new Set(),
      observedGameexe: new Set(),
      unknownDisplayMethods: new Set(),
      missingGraphics: new Set(),
      missingAudio: new Set(),
      unhandledCommands: new Map(),
      unhandledProperties: new Map(),
    };
    const startScene = game.config.get('START_SCENE')?.split('"')[1] ?? '_start';
    const result = await runCorpusSceneUnit(game, files, getG00Meta, shared, {
      scene: startScene,
      maxCommands: 20000,
      maxPages: 10,
      timeoutMs: 6000,
      webglSnapshots: true,
    });
    assert.equal(result.scene, startScene);
    assert.ok(result.cmds > 0, 'bounded run must execute commands');
    assert.equal(result.runtimeError, null);
    assert.deepEqual(result.webgl.errors, []);
    assert.deepEqual(result.webgl.violations, []);
    assert.deepEqual(result.nanViolations, []);
    assert.deepEqual(result.excallLeaks, []);
  },
);
