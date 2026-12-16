import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  siglusCompositeGraphic,
  siglusGraphicCutCount,
  siglusGraphicPixelChannel,
  siglusObjectGraphic,
  siglusSetG00Buffer,
} from '../dist/engines/siglus/display-graphics.js';
import {MissingSiglusImageError} from '../dist/engines/siglus/display-masks.js';
import {evalSiglusConfirmCancelInput} from '../dist/engines/siglus/input-state.js';
import {
  layoutSiglusCompositeLayers,
  parseSiglusCompositeSpec,
} from '../dist/engines/siglus/text-layout.js';

// Phase 9 slice "08-angel-beats-all-183-scenes-and-assets-sweep" regressions.
//
// The full-corpus sweep (`tools/siglus-corpus-sweep.mjs --game=angel-beats
// --scenes --choices --excall --assets --webgl-snapshots`) ran all 183
// scenes and shipped assets of Angel Beats! -1st beat- (1.1.80.7,
// `1st_beat/`): 144 story scenes (270 runs incl. 116 alt-branch picks,
// 1,839,560 commands, 21,081 pages), assets DBS/CGM/TCT/GAN 1/1,
// OVK 55/55, OMV 97/97, WMV 1/1, G00 2,621/2,621 fully decoded, BGM table
// 120/120 shipped, 27,060 WebGL snapshots (59,641 quads, 81,180 probes)
// with no NaN geometry and no WebGL2 errors. Deep re-runs at 250k commands
// (every scene at entry 0) and alt-branch picks 1-3 at 150k commands
// (432 runs) confirm: zero runtime errors, zero unhandled
// commands/properties, zero unknown display calls. Two sweep-harness
// divergences were found and fixed in the sweep tool/headless boot (no
// engine-code change was needed):
//
//   * EXCALL candidate classification. The bare-EXCALL leak check flagged
//     `_sys_macro_day` (leaves the fade-to-black main-stage object 0 by
//     design), `_sys_menu_tt01` and `_sys_menu_tt00` (object 290). All
//     three are story subroutines, not Gameexe system scenes: tt01 is
//     name-referenced by the MENU_SCENE (`99_ゲームメイン`), macro_day by
//     day story scenes, and tt00 by nobody (dead legacy title whose
//     sys_tm_* assets this title does not ship). The sweep now classifies
//     candidates by their Scene.pck name-reference edge
//     (`classifyExcallCandidates`): Gameexe-referenced scenes keep strict
//     EXCALL leak checks; story-referenced/dead candidates run in story
//     mode. Sweep result after the fix: hardFailures=0.
//   * Synthetic pointer targeting. Pointer-polled menus nest hit areas
//     (title buttons are children of world 290; map spots are framed
//     children with no button group), but the synthetic input only
//     rested the pointer over top-level button objects, wedging the
//     title loop forever. The boot/sweep synthetic input now scans
//     recursively (buttons first, then the smallest visible framed
//     object); tt01 then completes in 792 commands. The map scene
//     (`99_場所選択マップ`) additionally pixel-samples frames
//     (commands 101-103), which meta-only headless frames cannot answer
//     — a harness limitation, not an engine fault (600k loop iterations
//     with zero unhandled/NaN), documented here rather than worked
//     around in engine code.
//
// Missing-graphics taxonomy (160 scene-scoped references in the bounded
// sweep; all tolerated exactly as native): bare entry-0 runs lack the
// stage setup (`_stg_macro`/day scenes) that stores each actor's costume
// segment, so `_sc_bs_com` builds short body names (`bs2_kn0101`,
// `bs2_kn0901`, prefix-less `yr0101`, `bs_0101`) and face patterns of -1
// for first-appearance actors. The costume-inserted files exist on disk
// (`bs2_kn010101.g00`, `bs2_kn010901.g00`, `bs2_yr010201.g00`); native
// loads the same short names, gets an empty album (loader leaf below),
// and blanks the layer. The port mirrors that: composite layer cuts
// clamp to [0, count-1] (negative patterns included), non-composite
// negative patterns yield no graphic, and a missing composite layer
// yields no composite.
//
// Native VAs are 1.1.141.3 (anemoi SiglusEngine.exe, SHA-256 pinned,
// read with /usr/bin/objdump -d --x86-asm-syntax=intel), the reference
// binary for the shared dispatcher/decoder semantics; nothing is
// selected by game name.

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const anemoiBinary = corpus.binaries.find((b) => b.id === 'anemoi');
const anemoiExe = process.env.SIGLUS_ANEMOI_EXE ?? anemoiBinary.exePath;
const anemoiOptional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(anemoiExe);

const abBinary = corpus.binaries.find((b) => b.id === 'angel-beats');
const abDir = abBinary.gameDir;
const abOptional = !fs.existsSync(path.join(abDir, '1st_beat', 'Scene.pck'));

function openAnemoi() {
  const bytes = fs.readFileSync(anemoiExe);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), anemoiBinary.analyzedSha256);
  const image = PeImage.parse(bytes);
  assert.equal(image.imageBase, 0x400000n);
  const off = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
  const i32 = (va) => bytes.readInt32LE(off(va, 4));
  const bytesAt = (va, n) => [...bytes.subarray(off(va, n), off(va, n) + n)];
  return {bytesAt, i32};
}

test(
  'PE pins: EXCALL dispatcher guard -> success tail when unallocated (0x54d089)',
  {
    skip: anemoiOptional,
  },
  () => {
    const {bytesAt} = openAnemoi();
    // cmp byte ptr [eax+0x868],0 at 0x54d089 (allocated flag); jne keeps
    // dispatch when allocated, cmp byte ptr [edx+0x18],0 at 0x54d092 and
    // je at 0x54d096 jumps (rel32 0x363) to the success tail 0x54d3ff when
    // the context byte is clear: unallocated EXCALL stage dispatches and
    // property touches are handled no-ops, never faults.
    assert.deepEqual(
      bytesAt(0x54d089, 7),
      [0x80, 0xb8, 0x68, 0x08, 0x00, 0x00, 0x00],
      'cmp byte ptr [eax+0x868],0 allocated flag',
    );
    assert.deepEqual(bytesAt(0x54d090, 2), [0x75, 0x29], 'jne dispatch when allocated');
    assert.deepEqual(
      bytesAt(0x54d092, 4),
      [0x80, 0x7a, 0x18, 0x00],
      'cmp context byte [edx+0x18],0',
    );
    assert.deepEqual(bytesAt(0x54d096, 2), [0x0f, 0x84], 'je rel32 when context byte clear');
    const rel = bytesAt(0x54d098, 4);
    const disp = rel[0] | (rel[1] << 8) | (rel[2] << 16) | (rel[3] << 24);
    assert.equal(0x54d09c + disp, 0x54d3ff, 'je target is the success tail');
  },
);

// ---------------------------------------------------------------------------
// Synthetic regressions (always on).
// ---------------------------------------------------------------------------

function fakeGraphic(name, pattern) {
  return {name, pattern, width: 8, height: 8, x: 0, y: 0, centerX: 0, centerY: 0};
}

test('composite layer cut -1 (first-appearance init specs) clamps to cut 0; over-range clamps to last', async () => {
  const calls = [];
  const state = {
    files: new Map(),
    resource: async () => ({count: 4}),
    graphic: async (name, pattern) => {
      calls.push([name, pattern]);
      return fakeGraphic(name, pattern);
    },
  };
  const neg = await siglusObjectGraphic(state, 'bs2_kn0101_f', -1, true);
  assert.equal(neg.pattern, 0, 'pattern -1 clamps to the first cut');
  const over = await siglusObjectGraphic(state, 'bs2_kn0101_f', 99, true);
  assert.equal(over.pattern, 3, 'pattern past the last cut clamps to count-1');
  assert.deepEqual(calls, [
    ['bs2_kn0101_f', 0],
    ['bs2_kn0101_f', 3],
  ]);
});

test('non-composite negative pattern yields no graphic and never touches the loader', async () => {
  const state = {
    files: new Map(),
    resource: async () => {
      throw new Error('loader must not be consulted for a negative pattern');
    },
    graphic: async () => {
      throw new Error('no graphic may be produced');
    },
  };
  assert.equal(await siglusObjectGraphic(state, 'yr0101_f', -1, false), undefined);
});

test('missing G00 cut count resolves 0; composite names resolve 1 without a lookup', async () => {
  const missing = {
    files: new Map(),
    resource: async () => {
      throw new MissingSiglusImageError('Missing Siglus image nope');
    },
  };
  assert.equal(await siglusGraphicCutCount(missing, 'nope'), 0);
  assert.equal(
    await siglusGraphicCutCount(missing, 'bs2_kn0101|bs2_kn0101_f(0, 0, -1)'),
    1,
    'composite specs report one composed cut (angel-beats _sc_bs_com form)',
  );
});

test('a composite with any missing layer resolves undefined (no partial composite)', async () => {
  const state = {
    objectGraphic: async (name) => (name === 'bs2_kn0101' ? fakeGraphic(name, 0) : undefined),
  };
  assert.equal(
    await siglusCompositeGraphic(state, 'bs2_kn0101|bs2_kn0101_f(0, 0, 0)'),
    undefined,
    'short bare-entry body name with no shipped file blanks the whole composite',
  );
});

test('composite spec parsing strips spaces and keeps signed patterns (angel-beats forms)', () => {
  const init = parseSiglusCompositeSpec('bs_0101|bs_0101_f(0, 0, -1)');
  assert.deepEqual(
    init.layers.map((l) => [l.name, l.dx, l.dy, l.pattern]),
    [
      ['bs_0101', 0, 0, 0],
      ['bs_0101_f', 0, 0, -1],
    ],
  );
  const spaced = parseSiglusCompositeSpec('a b(0,0,0)|c');
  assert.equal(spaced.layers[0].name, 'ab', 'native removes every U+0020 before splitting');
  const dim = parseSiglusCompositeSpec('(1280,720)|a');
  assert.deepEqual(dim.explicitDim, {width: 1280, height: 720});
});

test('composite layout keeps the base layer at its own dx/dy and offsets later layers by the base center', () => {
  const layers = [
    {frame: {width: 100, height: 50, x: 10, y: 20, centerX: 30, centerY: 40}, dx: 5, dy: 7},
    {frame: {width: 10, height: 10, x: 1, y: 2, centerX: 3, centerY: 4}, dx: 100, dy: 200},
  ];
  const layout = layoutSiglusCompositeLayers(layers);
  assert.deepEqual(layout.placements, [
    {drawX: 5, drawY: 7},
    {drawX: 128, drawY: 238},
  ]);
  assert.deepEqual([layout.width, layout.height], [138, 248]);
  const explicit = layoutSiglusCompositeLayers(layers, {width: 800, height: 600});
  assert.deepEqual(explicit.placements[0], {drawX: -15, drawY: -13});
  assert.deepEqual([explicit.width, explicit.height], [800, 600]);
});

test('split-file graphics probe the ___NNN candidate before the base atlas', async () => {
  const calls = [];
  const state = {
    files: new Map([['g00/evcm_17_base___005.g00', {size: 1}]]),
    resource: async () => {
      throw new Error('base atlas must not be consulted when the split file exists');
    },
    graphic: async (name, pattern) => {
      calls.push([name, pattern]);
      return fakeGraphic(name, pattern ?? 0);
    },
  };
  const graphic = await siglusObjectGraphic(state, 'evcm_17_base', 5);
  assert.equal(graphic.name, 'evcm_17_base___005');
  assert.deepEqual(calls, [['evcm_17_base___005', undefined]]);
});

test('graphic pixel channel reads in-bounds pixels and returns 0 outside the frame (map sampling form)', () => {
  const graphic = {
    width: 2,
    height: 2,
    pixels: new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160]),
  };
  assert.equal(siglusGraphicPixelChannel({}, graphic, 1, 1, 3), 160);
  assert.equal(siglusGraphicPixelChannel({}, graphic, 1.9, 0.9, 0), 50, 'coordinates truncate');
  assert.equal(siglusGraphicPixelChannel({}, graphic, 2, 0, 0), 0, 'x == width is outside');
  assert.equal(siglusGraphicPixelChannel({}, graphic, 0, 2, 0), 0, 'y == height is outside');
  assert.equal(siglusGraphicPixelChannel({}, graphic, -1, 0, 0), 0);
});

test('confirm is_up (op 7) requires the mouse AND every confirm key up', () => {
  const reader = (mouseUp, downKeys) => ({
    mouseState: (_b, op) => (op === 7 ? Number(mouseUp) : 0),
    consumeMouseHold: () => 0,
    virtualKeyState: (vk, op) => (op === 7 ? Number(!downKeys.has(vk)) : 0),
    consumeKeyHold: () => 0,
    isKeyDisabled: () => false,
    joypadState: () => 0,
    joypadConsumeHold: () => 0,
    joypadDirectionState: () => 0,
    joypadDirectionConsume: () => 0,
  });
  assert.equal(evalSiglusConfirmCancelInput(reader(true, new Set()), 0, 7, true), 1);
  assert.equal(
    evalSiglusConfirmCancelInput(reader(true, new Set([88])), 0, 7, true),
    0,
    'one confirm key still down defeats is_up (VK_RETURN=13, X=88)',
  );
  assert.equal(
    evalSiglusConfirmCancelInput(reader(false, new Set()), 0, 7, true),
    0,
    'mouse down defeats is_up',
  );
});

test('G00 buffer slot tolerates a missing graphic but still throws on corrupt data', async () => {
  const missing = {
    resource: async () => {
      throw new MissingSiglusImageError('Missing Siglus image bs2_kn0901');
    },
  };
  await siglusSetG00Buffer(missing, 0, 'bs2_kn0901');
  assert.equal(
    missing.g00Buffers?.get(0),
    undefined,
    'no slot is kept for a missing buffer graphic',
  );
  const corrupt = {
    resource: async () => {
      throw new Error('corrupt G00 header');
    },
  };
  await assert.rejects(siglusSetG00Buffer(corrupt, 0, 'bs2_kn0901'), /corrupt G00 header/);
});

// ---------------------------------------------------------------------------
// Optional corpus checks (skip cleanly when the external volume is absent).
// ---------------------------------------------------------------------------

let headlessPromise;
function loadAbHeadless() {
  headlessPromise ??= (async () => {
    const {loadHeadlessGame, resolveGameDataDir} =
      await import('./helpers/siglus-headless-boot.mjs');
    return loadHeadlessGame(resolveGameDataDir(abDir));
  })();
  return headlessPromise;
}

test(
  'corpus angel-beats: pack discovery partitions all 183 scenes',
  {skip: abOptional},
  async () => {
    const [{discoverScenes}, {game}] = await Promise.all([
      import('../tools/siglus-corpus-sweep.mjs'),
      loadAbHeadless(),
    ]);
    const discovery = discoverScenes(game);
    assert.equal(discovery.total, 183);
    assert.equal(discovery.story.length, 144);
    assert.equal(discovery.system.length, 38);
    assert.equal(discovery.excallCandidates.length, 17);
    assert.equal(discovery.startScene, '99_スタート');
    assert.equal(discovery.menuScene, '99_ゲームメイン');
  },
);

test(
  'corpus angel-beats: EXCALL classification separates Gameexe scenes from story subroutines',
  {skip: abOptional},
  async () => {
    const [{classifyExcallCandidates, discoverScenes}, {game}] = await Promise.all([
      import('../tools/siglus-corpus-sweep.mjs'),
      loadAbHeadless(),
    ]);
    const discovery = discoverScenes(game);
    const {refs, storylike} = classifyExcallCandidates(game, discovery);
    for (const scene of ['_sys_menu_tt01', '_sys_menu_tt00', '_sys_macro_day'])
      assert.ok(storylike.has(scene), `${scene} is a story subroutine/dead scene, not EXCALL`);
    for (const scene of ['_sys_menu_sl00', '_sys_menu_cf00', '_sys_com_sys'])
      assert.ok(refs.has(scene) && !storylike.has(scene), `${scene} stays a Gameexe EXCALL scene`);
    for (const scene of ['_sys_menu_sl01', '_sys_menu_cf01'])
      assert.ok(!storylike.has(scene), `${scene} is referenced only from system scenes`);
  },
);

test(
  'corpus angel-beats: title and day-macro story runs complete on the main stage',
  {skip: abOptional},
  async () => {
    const [{createCorpusShared, runCorpusSceneUnit}, {game, files, getG00Meta}] = await Promise.all(
      [import('../tools/siglus-corpus-sweep.mjs'), loadAbHeadless()],
    );
    const title = await runCorpusSceneUnit(game, files, getG00Meta, createCorpusShared(), {
      scene: '_sys_menu_tt01',
      entry: 0,
      maxCommands: 8000,
      maxPages: 40,
      timeoutMs: 4000,
      webglSnapshots: true,
    });
    assert.equal(title.runtimeError, null);
    assert.equal(
      title.stoppedReason,
      'completed',
      'pointer-polled title exits via the START button hit',
    );
    assert.ok(title.cmds > 0 && title.cmds < 8000, `title ran ${title.cmds} commands`);
    assert.deepEqual(title.webgl.errors, []);
    assert.deepEqual(title.webgl.violations, []);
    const macro = await runCorpusSceneUnit(game, files, getG00Meta, createCorpusShared(), {
      scene: '_sys_macro_day',
      entry: 0,
      maxCommands: 8000,
      maxPages: 40,
      timeoutMs: 4000,
    });
    assert.equal(macro.runtimeError, null);
    assert.equal(macro.stoppedReason, 'completed');
    assert.deepEqual(macro.nanViolations, []);
  },
);

test(
  'corpus angel-beats: dead tt00 title assets are genuinely unshipped; menu scene uses tt01 only',
  {skip: abOptional},
  async () => {
    const [{createCorpusShared, runCorpusSceneUnit}, {game, files, getG00Meta}] = await Promise.all(
      [import('../tools/siglus-corpus-sweep.mjs'), loadAbHeadless()],
    );
    const menu = game.pack.scene('99_ゲームメイン');
    assert.ok(menu.strings.includes('_sys_menu_tt01'));
    assert.equal(
      menu.strings.includes('_sys_menu_tt00'),
      false,
      'tt00 is not referenced by the menu scene',
    );
    const shipped = new Set(
      fs.readdirSync(path.join(abDir, '1st_beat', 'g00')).map((n) => n.toLowerCase()),
    );
    for (const name of ['sys_tm_bg01', 'sys_tm_bg02', 'sys_logo02', 'sys_tm_btn01'])
      assert.equal(shipped.has(`${name}.g00`), false, `${name}.g00 genuinely not shipped`);
    const result = await runCorpusSceneUnit(game, files, getG00Meta, createCorpusShared(), {
      scene: '_sys_menu_tt00',
      entry: 0,
      maxCommands: 8000,
      maxPages: 40,
      timeoutMs: 2000,
    });
    assert.equal(result.runtimeError, null, 'missing legacy title graphics must not fault the run');
    assert.deepEqual(result.nanViolations, []);
  },
);

test(
  'corpus angel-beats: bare-entry short body names are costume-unset artifacts; inserted forms ship',
  {skip: abOptional},
  async () => {
    const [{createCorpusShared, runCorpusSceneUnit}, {game, files, getG00Meta}] = await Promise.all(
      [import('../tools/siglus-corpus-sweep.mjs'), loadAbHeadless()],
    );
    const g00 = path.join(abDir, '1st_beat', 'g00');
    for (const present of [
      'bs2_kn010101.g00',
      'bs2_kn010901.g00',
      'bs2_yr010201.g00',
      'bs2_yr0101_f.g00',
    ])
      assert.ok(fs.existsSync(path.join(g00, present)), `${present} ships`);
    for (const absent of ['bs2_kn0101.g00', 'bs2_kn0901.g00', 'yr0101.g00', 'yr0101_f.g00'])
      assert.equal(fs.existsSync(path.join(g00, absent)), false, `${absent} genuinely not shipped`);
    for (const scene of ['01_かなで_04', '00_ab07a_day07_バスケ編']) {
      const result = await runCorpusSceneUnit(game, files, getG00Meta, createCorpusShared(), {
        scene,
        entry: 0,
        maxCommands: 20000,
        maxPages: 300,
        timeoutMs: 3000,
      });
      assert.equal(result.runtimeError, null, `${scene} runtime error`);
      assert.deepEqual(result.nanViolations, [], `${scene} NaN geometry`);
      assert.equal(result.unhandledCmds, 0, `${scene} unhandled commands`);
      assert.equal(result.unhandledProps, 0, `${scene} unhandled properties`);
    }
  },
);

test(
  'corpus angel-beats: bounded START run is error-free under WebGL snapshots',
  {skip: abOptional},
  async () => {
    const [{createCorpusShared, runCorpusSceneUnit}, {game, files, getG00Meta}] = await Promise.all(
      [import('../tools/siglus-corpus-sweep.mjs'), loadAbHeadless()],
    );
    const startScene = game.config.get('START_SCENE')?.split('"')[1] ?? '99_スタート';
    const result = await runCorpusSceneUnit(game, files, getG00Meta, createCorpusShared(), {
      scene: startScene,
      maxCommands: 50000,
      maxPages: 400,
      timeoutMs: 8000,
      preferStartButton: true,
      webglSnapshots: true,
    });
    assert.ok(result.cmds > 0, 'bounded START run executes commands');
    assert.equal(result.runtimeError, null);
    assert.deepEqual(result.webgl.errors, []);
    assert.deepEqual(result.webgl.violations, []);
    assert.deepEqual(result.nanViolations, []);
    assert.equal(result.unhandledCmds, 0);
    assert.equal(result.unhandledProps, 0);
  },
);

test(
  'corpus angel-beats: Gameexe EXCALL scenes snapshot live stages with no leaks',
  {skip: abOptional},
  async () => {
    const [{createCorpusShared, discoverScenes, resolveSceneEntry, runCorpusSceneUnit}, loaded] =
      await Promise.all([import('../tools/siglus-corpus-sweep.mjs'), loadAbHeadless()]);
    const {game, files, getG00Meta} = loaded;
    const discovery = discoverScenes(game);
    const refs = new Set(discovery.gameexeRefs);
    const scenes = discovery.excallCandidates.filter((name) => refs.has(name));
    assert.deepEqual(scenes.toSorted(), [
      '_sys_com_loaf',
      '_sys_com_sys',
      '_sys_menu_cf00',
      '_sys_menu_sl00',
      '_sys_menu_sys00',
    ]);
    const shared = createCorpusShared();
    let snapshots = 0;
    for (const scene of scenes) {
      const result = await runCorpusSceneUnit(game, files, getG00Meta, shared, {
        scene,
        entry: resolveSceneEntry(game, scene),
        isExcall: true,
        maxCommands: 8000,
        maxPages: 40,
        timeoutMs: 1200,
        webglSnapshots: true,
      });
      assert.equal(result.runtimeError, null, `${scene} runtime error`);
      assert.deepEqual(result.excallLeaks, [], `${scene} EXCALL leak`);
      assert.deepEqual(result.nanViolations, [], `${scene} NaN geometry`);
      assert.deepEqual(result.webgl.errors, [], `${scene} WebGL snapshot error`);
      snapshots += result.webgl.snapshots;
    }
    assert.ok(snapshots > 0, 'EXCALL stages are snapshotted while live, not only after free');
  },
);

test(
  'corpus angel-beats: every Gameexe BGM registration ships a file',
  {skip: abOptional},
  async () => {
    const {readSiglusBgmTable} = await import('../dist/engines/siglus/audio.js');
    const {game} = await loadAbHeadless();
    const table = readSiglusBgmTable(game.config);
    assert.equal(table.size, 120, 'Gameexe BGM.nnn entries');
    const shipped = new Set(
      fs
        .readdirSync(path.join(abDir, '1st_beat', 'bgm'))
        .filter((n) => !n.startsWith('._'))
        .map((n) => n.toLowerCase()),
    );
    const missing = [...table.keys()].filter((name) => {
      const stem = (table.get(name)[1]?.split('"')[1] ?? name).toLowerCase();
      return ![...shipped].some((file) => file.startsWith(`${stem}.`));
    });
    assert.deepEqual(missing, [], 'no unshipped BGM table entries in this title');
  },
);
