import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {siglusDispatchCommand} from '../dist/engines/siglus/command-router.js';
import {readSiglusBgmTable} from '../dist/engines/siglus/audio.js';

// Phase 9 slice "04-hoshiori-pe-all-510-scenes-and-assets-sweep" regressions.
//
// The full-corpus sweep (`tools/siglus-corpus-sweep.mjs --game=hoshiori-pe
// --scenes --choices --excall --assets --webgl-snapshots`) ran all 510
// scenes and shipped assets of Hoshi Ori Yume Mirai - Perfect Edition
// (1.1.137.0) with zero hard failures: 446 story scenes (+512 alt-branch
// runs), 8 EXCALL scenes, 3,895 G00 decodes, 68,063 WebGL snapshots, no
// NaN geometry, no EXCALL leaks. The diagnosis below the sweep found four
// latent engine divergences on paths the bounded runs do not fault on:
//
//   * global 95 (31 uses in this title) aliases mwnd member 31, whose
//     native body sets the async-message byte at script+0x377
//     (0x554a19: `mov byte ptr [[0xae1a84]+0x377],1` at 0x554a1e) tested
//     by the reveal gate (cmp +0x377 at 0x65a7a7). The router treated
//     case 95 as a no-op break, so following text revealed synchronously.
//   * objbtngroup lookup 0x566dc0 rejects negative indices (js at
//     0x566df3) and overflowing EXCALL partition offsets (jle at
//     0x566e0e) to the dispatcher success tail. The router returned
//     undefined for those forms, which the VM surfaces as an unsupported
//     command throw; native leaves the zero result slot (handled).
//   * Quake start ops read the last positional argstruct's element count
//     (leaf 0x54ea00 at 0x54ec6f..0x54ec9b); a scalar/missing parameter
//     list has count 0 and takes the defaults branch (cmp eax,1/jl at
//     0x54ecb4 -> power/dir zeroed at 0x54ecc9). The router returned
//     undefined for non-array parameters instead of the defaults.
//   * CGTABLE member-0 indexed/bit setters delegate to the intlist
//     dispatcher 0x55d3d0 whose bound leaf 0x560da0 skips out-of-bounds
//     writes and reaches the success tail (zero result slot). The router
//     returned undefined for the setter forms.
//
// Plus a harness fix: EXCALL system scenes never reach pageInput and free
// their objects before the end-of-run snapshot, so WebGL snapshots for the
// EXCALL phase were vacuous (0). The corpus sweep now also snapshots at
// the live decision point.
//
// Native VAs are 1.1.141.3 (anemoi SiglusEngine.exe, SHA-256 pinned read
// with /usr/bin/objdump -d --x86-asm-syntax=intel), the reference binary
// for the shared dispatcher semantics; nothing is selected by game name.

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const anemoiBinary = corpus.binaries.find((b) => b.id === 'anemoi');
const anemoiExe = process.env.SIGLUS_ANEMOI_EXE ?? anemoiBinary.exePath;
const anemoiOptional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(anemoiExe);

const hoshBinary = corpus.binaries.find((b) => b.id === 'hoshiori-pe');
const hoshDir = hoshBinary.gameDir;
const hoshOptional = !fs.existsSync(path.join(hoshDir, 'Scene.pck'));

function openAnemoi() {
  const bytes = fs.readFileSync(anemoiExe);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), anemoiBinary.analyzedSha256);
  const image = PeImage.parse(bytes);
  assert.equal(image.imageBase, 0x400000n);
  const off = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
  const u32 = (va) => bytes.readUInt32LE(off(va, 4));
  const bytesAt = (va, n) => [...bytes.subarray(off(va, n), off(va, n) + n)];
  const callTarget = (at) => at + 5 + (u32(at + 1) | 0);
  return {bytesAt, callTarget, u32};
}

test('PE pins: global 72/93/95 mwnd-alias stubs and member bodies', {skip: anemoiOptional}, () => {
  const {bytesAt, callTarget, u32} = openAnemoi();
  // Global dispatcher 0x54fc20: cmp eax,0xbd at 0x54fceb (imm at 0x54fcec),
  // jmp [4*eax+0x551e5c] at 0x54fcf6 (disp32 at 0x54fcf9).
  assert.equal(u32(0x54fcec), 0xbd, 'global bound imm');
  assert.equal(u32(0x54fcf9), 0x551e5c, 'global jump table base');
  const globalSlot = (n) => u32(0x551e5c + n * 4);
  // Alias stubs store the mwnd member at [ebp-0x26c] then join tail 0x5513a6:
  //   c7 85 94 fd ff ff <imm32> e9 <rel32>
  const aliasMember = (stub) => {
    assert.deepEqual(
      bytesAt(stub, 6),
      [0xc7, 0x85, 0x94, 0xfd, 0xff, 0xff],
      `stub ${stub.toString(16)} shape`,
    );
    return u32(stub + 6);
  };
  assert.equal(globalSlot(72), 0x5516ca);
  assert.equal(aliasMember(0x5516ca), 0x16, 'global 72 -> mwnd 22');
  assert.equal(globalSlot(93), 0x551540);
  assert.equal(aliasMember(0x551540), 0x1d, 'global 93 -> mwnd 29');
  assert.equal(globalSlot(95), 0x551531);
  assert.equal(aliasMember(0x551531), 0x1f, 'global 95 -> mwnd 31');
  // MWND dispatcher 0x553e80: jmp [4*eax+0x555520] at 0x553f08, eax = member+5.
  const mwndSlot = (m) => u32(0x555520 + (m + 5) * 4);
  assert.equal(mwndSlot(22), 0x554fe8);
  assert.equal(callTarget(0x554fea), 0x5e9e80, 'mwnd22 leaf call at 0x554fea');
  assert.equal(mwndSlot(29), 0x554a2a);
  assert.equal(callTarget(0x554a2c), 0x5ea320, 'mwnd29 leaf call at 0x554a2c');
  assert.equal(mwndSlot(31), 0x554a19);
  // 0x554a19: mov eax,[[0xae1a84]]; mov byte ptr [eax+0x377],1 at 0x554a1e.
  assert.deepEqual(
    bytesAt(0x554a19, 12),
    [0xa1, 0x84, 0x1a, 0xae, 0x00, 0xc6, 0x80, 0x77, 0x03, 0x00, 0x00, 0x01],
    'mwnd31 async-byte store',
  );
});

test('PE pins: quake leaf defaults and objbtngroup lookup guards', {skip: anemoiOptional}, () => {
  const {bytesAt} = openAnemoi();
  // Quake start leaf 0x54ea00: last-arg element count < 1 (cmp eax,1 at
  // 0x54ecb4; jl at 0x54ecb7) zeroes power/dir (xor edx,edx at 0x54ecc9,
  // xor eax,eax at 0x54eccb) instead of erroring.
  assert.deepEqual(bytesAt(0x54ecb4, 2), [0x83, 0xf8], 'quake count cmp opcode');
  assert.equal(bytesAt(0x54ecb6, 1)[0], 0x01, 'quake count cmp imm 1');
  assert.deepEqual(bytesAt(0x54ecc9, 2), [0x33, 0xd2], 'quake default power xor');
  assert.deepEqual(bytesAt(0x54eccb, 2), [0x33, 0xc0], 'quake default dir xor');
  // Objbtngroup lookup 0x566dc0: test edx,edx at 0x566df1; js fail at
  // 0x566df3; count check cmp/jle at 0x566e0c/0x566e0e.
  assert.deepEqual(bytesAt(0x566df1, 2), [0x85, 0xd2], 'lookup test edx,edx');
  assert.equal(bytesAt(0x566df3, 1)[0], 0x78, 'lookup js on negative index');
  assert.deepEqual(bytesAt(0x566e0c, 2), [0x3b, 0xc2], 'lookup count cmp');
  assert.equal(bytesAt(0x566e0e, 1)[0], 0x7e, 'lookup jle on overflow index');
});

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
      saveKey: 'hosh-pe-sweep-test',
      title: 'Sweep Test',
      pack: {sceneNames: [], scene: () => ({commandNames: []})},
    },
    display: {
      messageWindow: 0,
      clearFace: () => calls.push(['clearFace']),
      closeMessage: () => calls.push(['closeMessage']),
      startQuake: (...a) => {
        calls.push(['startQuake', ...a]);
        return 450;
      },
      startZoomQuake: (...a) => {
        calls.push(['startZoomQuake', ...a]);
        return 0;
      },
    },
    msgAsyncMode377: false,
    skipping: false,
    quakeStopped: false,
    delay: async (t, key) => {
      calls.push(['delay', t, key]);
      return 0;
    },
    excallAllocated: true,
    activeGroups: new Set(),
    decisions: new Map(),
    cgFlags: new Map(),
    cgTable: new Map(),
    cgNameByFlag: new Map(),
    cgEntryFlags: [],
    cgTableDisabled: false,
    namaeValues: new Map(),
    loadCgTable: async () => {},
    cgFlagCount: () => 16,
    messageFaces: new Map([[0, new Map([[1, {}]])]]),
    pendingText: false,
    pageVoices: [],
    ...overrides,
  };
  return state;
}

const cmd = (state, path, args = [], named = []) =>
  siglusDispatchCommand(state, {path, args, named, scene: 'main', line: 1});

test('global 95 sets the mwnd31 async byte (0x554a19); args ignored', async () => {
  const state = makeState();
  assert.equal(state.msgAsyncMode377, false);
  assert.equal(await cmd(state, [95]), 0);
  assert.equal(state.msgAsyncMode377, true, 'async byte set like stage.mwnd[31]');
  assert.deepEqual(state.calls, [], 'no display side effect');
  assert.equal(state.messageFaces.has(0), true, 'faces untouched');
  const withArgs = makeState();
  assert.equal(await cmd(withArgs, [95], [1, 'ignored']), 0);
  assert.equal(withArgs.msgAsyncMode377, true, 'args never gate the byte store');
});

test('global 93 next_msg boundary stays a handled no-op returning 0', async () => {
  const state = makeState();
  assert.equal(await cmd(state, [93]), 0);
  assert.equal(await cmd(state, [93], ['ignored', 5]), 0);
  assert.equal(state.msgAsyncMode377, false, '93 does not set the async byte (95 does)');
  assert.deepEqual(state.calls, [], 'no display side effect at the boundary');
});

test('objbtngroup negative/overflow indices are handled success (0), never undefined', async () => {
  const groups = [];
  const state = makeState({
    selectGroup: (g) => {
      groups.push(g);
      return 0;
    },
    groupCommand: (g) => {
      groups.push(g);
      return 0;
    },
  });
  // Lookup 0x566dc0 rejects negatives (js 0x566df3) on both receivers.
  assert.equal(await cmd(state, [38, 6, -1, -1, 2]), 0, 'front negative start');
  assert.equal(await cmd(state, [37, 6, -1, -1, 3]), 0, 'back negative getter');
  assert.equal(await cmd(state, [38, 6, -1, -1, 0]), 0, 'front negative select (no poll)');
  assert.equal(await cmd(state, [65, 1, 6, -1, -1, 2]), 0, 'excall negative index');
  assert.equal(await cmd(state, [65, 2, 6, -1, -1, 3]), 0, 'excall-back negative getter');
  // Partition offset wraps int32 negative for INT32_MAX (jle 0x566e0e side).
  assert.equal(await cmd(state, [65, 1, 6, -1, 2147483647, 2]), 0, 'excall offset overflow');
  assert.deepEqual(groups, [], 'rejected lookups never reach select/group leaves');
  // Valid indices still dispatch normally.
  assert.equal(await cmd(state, [38, 6, -1, 2, 2]), 0, 'valid front start');
  assert.deepEqual(groups, [2]);
});

test('quake start with scalar/missing parameter list uses native zero defaults', async () => {
  // Screen quake op 0 (start): type/period/cycles positional, params last.
  const scalar = makeState();
  assert.equal(await cmd(scalar, [70, 25, -1, 0, 0], [0, 100, 2, 999]), 0);
  assert.deepEqual(
    scalar.calls,
    [['startQuake', 0, 100, 2, 0, 0, [0, -1], false, false, 'screen']],
    'scalar params -> power 0, dir index 0 (count<1 defaults)',
  );
  const missing = makeState();
  assert.equal(await cmd(missing, [70, 25, -1, 0, 0], [0, 100, 2]), 0);
  assert.deepEqual(missing.calls.at(-1), [
    'startQuake',
    0,
    100,
    2,
    0,
    0,
    [0, -1],
    false,
    false,
    'screen',
  ]);
  const listed = makeState();
  assert.equal(await cmd(listed, [70, 25, -1, 0, 0], [0, 100, 2, [10, 3]]), 0);
  assert.deepEqual(
    listed.calls.at(-1),
    ['startQuake', 0, 100, 2, 0, 10, [1, 1], false, false, 'screen'],
    'list params -> power 10, compass dir 3',
  );
  // Op 5 (start_all wait): scalar params still start (all-order defaults)
  // and wait out the returned duration instead of throwing.
  const waiting = makeState();
  assert.equal(await cmd(waiting, [70, 25, -1, 0, 5], [1, 100, 2, 7]), 0);
  assert.deepEqual(waiting.calls.at(-1), ['delay', 450, false], 'op5 waits the quake duration');
});

test('cgtable member-0 setters are handled success (0), OOB writes skipped', async () => {
  const state = makeState();
  assert.equal(await cmd(state, [78, 0, -1, 5], [7]), 0, 'indexed set returns handled 0');
  assert.equal(state.cgFlags.get(5), 7);
  assert.equal(await cmd(state, [78, 0, -1, 5]), 7, 'indexed get round-trips');
  assert.equal(await cmd(state, [78, 0, -1, 9999], [9]), 0, 'OOB set handled, not undefined');
  assert.equal(state.cgFlags.has(9999), false, 'OOB write skipped by bound leaf');
  assert.equal(await cmd(state, [78, 0, -1, -1], [9]), 0, 'negative set handled');
  // 1-bit view (sub 3): indexed bit set also returns handled 0.
  assert.equal(await cmd(state, [78, 0, 3, -1, 5]), 0, 'bit get of unset bit');
  assert.equal(await cmd(state, [78, 0, 3, -1, 5], [1]), 0, 'bit set returns handled 0');
  assert.equal(await cmd(state, [78, 0, 3, -1, 5]), 1, 'bit round-trips');
});

// ---------------------------------------------------------------------------
// Optional corpus checks (skip cleanly when the external volume is absent).
// ---------------------------------------------------------------------------

let headlessPromise;
function loadHoshioriHeadless() {
  headlessPromise ??= (async () => {
    const {loadHeadlessGame, resolveGameDataDir} =
      await import('./helpers/siglus-headless-boot.mjs');
    const dataDir = resolveGameDataDir(hoshDir);
    return loadHeadlessGame(dataDir);
  })();
  return headlessPromise;
}

test(
  'corpus hoshiori-pe: pack discovery partitions all 510 scenes',
  {skip: hoshOptional},
  async () => {
    const [{discoverScenes}, {game}] = await Promise.all([
      import('../tools/siglus-corpus-sweep.mjs'),
      loadHoshioriHeadless(),
    ]);
    const discovery = discoverScenes(game);
    assert.equal(discovery.total, 510);
    assert.equal(discovery.story.length, 446);
    assert.equal(discovery.system.length, 63);
    assert.equal(discovery.excallCandidates.length, 8);
    assert.equal(discovery.startScene, '_01start');
  },
);

test(
  'corpus hoshiori-pe: bounded START run is error-free under WebGL snapshots',
  {skip: hoshOptional},
  async () => {
    const [{createCorpusShared, runCorpusSceneUnit}, {game, files, getG00Meta}] = await Promise.all(
      [import('../tools/siglus-corpus-sweep.mjs'), loadHoshioriHeadless()],
    );
    const startScene = game.config.get('START_SCENE')?.split('"')[1] ?? '_01start';
    const result = await runCorpusSceneUnit(game, files, getG00Meta, createCorpusShared(), {
      scene: startScene,
      maxCommands: 20000,
      maxPages: 8,
      timeoutMs: 4000,
      preferStartButton: true,
      webglSnapshots: true,
    });
    assert.ok(result.cmds > 0, 'bounded START run executes commands');
    assert.equal(result.runtimeError, null);
    assert.deepEqual(result.webgl.errors, []);
    assert.deepEqual(result.webgl.violations, []);
    assert.deepEqual(result.nanViolations, []);
    assert.deepEqual(result.unhandledCmds, 0);
  },
);

test(
  'corpus hoshiori-pe: EXCALL candidates snapshot live stages with no leaks',
  {skip: hoshOptional},
  async () => {
    const [{createCorpusShared, discoverScenes, resolveSceneEntry, runCorpusSceneUnit}, loaded] =
      await Promise.all([import('../tools/siglus-corpus-sweep.mjs'), loadHoshioriHeadless()]);
    const {game, files, getG00Meta} = loaded;
    const discovery = discoverScenes(game);
    assert.ok(discovery.excallCandidates.length > 0);
    const shared = createCorpusShared();
    let snapshots = 0;
    for (const scene of discovery.excallCandidates) {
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
  'corpus hoshiori-pe: BGM table parses; only bgm23 lacks a shipped file',
  {skip: hoshOptional},
  async () => {
    const {game} = await loadHoshioriHeadless();
    const table = readSiglusBgmTable(game.config);
    assert.equal(table.size, 56, 'Gameexe BGM.nnn entries');
    const bgmDir = path.join(hoshDir, 'bgm');
    const shipped = new Set(
      fs
        .readdirSync(bgmDir)
        .filter((n) => !n.startsWith('._'))
        .map((n) => n.toLowerCase()),
    );
    const missing = [...table.keys()].filter(
      (name) => ![...shipped].some((file) => file.startsWith(`${name}.`)),
    );
    // bgm23 is registered in Gameexe but no scene references the name and no
    // file ships: an unused table row, not a decode failure. Every other
    // registered track must resolve to a shipped file.
    assert.deepEqual(missing, ['bgm23']);
  },
);
