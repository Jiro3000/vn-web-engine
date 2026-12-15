import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {siglusDispatchCommand} from '../dist/engines/siglus/command-router.js';
import {siglusStagePath} from '../dist/engines/siglus/object-properties.js';
import {
  siglusObjectIntEventCommand,
  siglusRunObjectIntEvent,
} from '../dist/engines/siglus/object-event-commands.js';
import {siglusEffectCommand} from '../dist/engines/siglus/screen-effects.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {readSiglusBgmTable} from '../dist/engines/siglus/audio.js';

// Phase 9 slice "05-ginharu-all-442-scenes-and-assets-sweep" regressions.
//
// The full-corpus sweep (`tools/siglus-corpus-sweep.mjs --game=ginharu
// --scenes --choices --excall --assets --webgl-snapshots`) ran all 442
// scenes and shipped assets of GinHaru (1.1.102.1) with zero hard
// failures: 379 story scenes (+888 alt-branch runs), 9 EXCALL scenes,
// 3,359 G00 decodes, 48,652 WebGL snapshots, no NaN geometry, no EXCALL
// leaks, BGM table 65/65. Four graphics referenced by `ny_effects`
// (`_ny_ef01_mask`, `_ny_ef01`, `_ny_ef02`, the `CG_MR18_BASE` composite
// parts) are genuinely absent from the shipped data — native blanks
// them, and so does the port (MissingSiglusImageError path).
//
// Diagnosis beyond the bounded sweep found three latent divergences,
// all verified against the native 1.1.141.3 dispatchers:
//
//   * EXCALL stage dispatches (members 1/2 -> world/mwnd/btnsel/effect/
//     object) sit behind the dispatcher guard at 0x54d085..0x54d096:
//     when the allocated flag byte [eax+0x868] is clear and context
//     byte [edx+0x18] is clear it jumps straight to the success tail
//     0x54d3ff (`mov al,1`), otherwise it sev7-logs (string 0xa50a04)
//     and reaches the same tail. The router guarded only the counter
//     and objbtngroup branches; an unallocated EXCALL object touch
//     returned undefined and the VM threw `Unsupported Siglus
//     command`. Reproduced live: direct `_01sl_common` runs reach
//     `_00grp:832` and faulted on `65.0.-1.0.2.-1.10.93.-1.30.38`
//     before the guard; they complete cleanly now.
//   * The intevent leaf 0x55db90 cmp chain (op 0/7, 1/8, 2/9, 3, 4, 10,
//     5) falls through past the op-5 cmp at 0x55de35 to a sev2 log
//     (string 0xa51234 at 0x55de4a..0x55de6a) and success tail
//     0x55de77 with the result slot untouched. Unknown ops (e.g. 6) on
//     object offset events, mask events and screen-effect channels
//     returned undefined (unsupported throw) instead of handled 0.
//   * The effect handler 0x54e240 bounds its channel dword at 0x22
//     (`cmp [esi],0x22` at 0x54e284, ja 0x54e7eb sev2 log string
//     0xa50af8, then success tail 0x54e82f); direct-prop channels in
//     command form likewise exit at that tail. Non-intevent channels
//     returned undefined instead of handled 0.
//
// Native VAs are 1.1.141.3 (anemoi SiglusEngine.exe, SHA-256 pinned,
// read with /usr/bin/objdump -d --x86-asm-syntax=intel), the reference
// binary for the shared dispatcher semantics; nothing is selected by
// game name.

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const anemoiBinary = corpus.binaries.find((b) => b.id === 'anemoi');
const anemoiExe = process.env.SIGLUS_ANEMOI_EXE ?? anemoiBinary.exePath;
const anemoiOptional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(anemoiExe);

const ginharuBinary = corpus.binaries.find((b) => b.id === 'ginharu');
const ginharuDir = ginharuBinary.gameDir;
const ginharuOptional = !fs.existsSync(path.join(ginharuDir, 'Scene.pck'));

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

test(
  'PE pins: EXCALL unallocated guard and stage routes (0x54d085)',
  {skip: anemoiOptional},
  () => {
    const {bytesAt, callTarget, u32} = openAnemoi();
    // 0x54d085: test eax,eax; je 0x54d0bb (null manager -> member-7 route).
    assert.deepEqual(bytesAt(0x54d085, 2), [0x85, 0xc0], 'guard test eax,eax');
    assert.equal(bytesAt(0x54d087, 1)[0], 0x74, 'guard je on null receiver');
    assert.equal(bytesAt(0x54d088, 1)[0], 0x32, 'guard je rel8 to 0x54d0bb');
    // 0x54d089: cmp byte ptr [eax+0x868],0 (allocated flag disp32 at
    // 0x54d08b, imm8 at 0x54d08f); jne 0x54d0bb dispatches when allocated.
    assert.deepEqual(bytesAt(0x54d089, 2), [0x80, 0xb8], 'allocated cmp opcode');
    assert.equal(u32(0x54d08b), 0x868, 'allocated flag disp at 0x54d089');
    assert.equal(bytesAt(0x54d08f, 1)[0], 0, 'allocated cmp imm 0');
    assert.equal(bytesAt(0x54d090, 1)[0], 0x75, 'allocated jne to dispatch routes');
    // 0x54d092: cmp byte ptr [edx+0x18],0 (disp8 at 0x54d094); je rel32 at
    // 0x54d096 (disp at 0x54d098) to the success tail 0x54d3ff.
    assert.deepEqual(bytesAt(0x54d092, 2), [0x80, 0x7a], 'context cmp opcode');
    assert.equal(bytesAt(0x54d094, 1)[0], 0x18, 'context byte disp at 0x54d092');
    assert.deepEqual(bytesAt(0x54d096, 2), [0x0f, 0x84], 'context je rel32 opcode');
    assert.equal(0x54d09c + (u32(0x54d098) | 0), 0x54d3ff, 'guard je target success tail');
    // Success tail 0x54d3ff: mov al,1.
    assert.deepEqual(bytesAt(0x54d3ff, 2), [0xb0, 0x01], 'EXCALL success tail mov al,1');
    // Stage routes behind the guard: cmp ecx,2 at 0x54d195 -> call
    // 0x566580 at 0x54d1ba; cmp ecx,1 at 0x54d1c7 -> call at 0x54d1f2;
    // cmp ecx,3 at 0x54d1ff -> call at 0x54d22a.
    assert.deepEqual(bytesAt(0x54d195, 3), [0x83, 0xf9, 0x02], 'member-2 route cmp');
    assert.equal(callTarget(0x54d1ba), 0x566580, 'member-2 stage dispatch call');
    assert.deepEqual(bytesAt(0x54d1c7, 3), [0x83, 0xf9, 0x01], 'member-1 route cmp');
    assert.equal(callTarget(0x54d1f2), 0x566580, 'member-1 stage dispatch call');
    assert.deepEqual(bytesAt(0x54d1ff, 3), [0x83, 0xf9, 0x03], 'member-3 route cmp');
    assert.equal(callTarget(0x54d22a), 0x566580, 'member-3 stage dispatch call');
  },
);

test('PE pins: intevent leaf op chain and log default (0x55db90)', {skip: anemoiOptional}, () => {
  const {bytesAt, callTarget, u32} = openAnemoi();
  // Op cmp chain: 7 at 0x55dc50, 1 at 0x55dcc0, 8 at 0x55dcc9, 2 at
  // 0x55dcf8, 9 at 0x55dd01, 3 at 0x55dd30, 4 at 0x55dd41, 10 at
  // 0x55dd9d, 5 at 0x55de35 — each `cmp eax,imm8` (83 f8 imm).
  const chain = new Map([
    [0x55dc50, 7],
    [0x55dcc0, 1],
    [0x55dcc9, 8],
    [0x55dcf8, 2],
    [0x55dd01, 9],
    [0x55dd30, 3],
    [0x55dd41, 4],
    [0x55dd9d, 10],
    [0x55de35, 5],
  ]);
  for (const [va, imm] of chain) {
    assert.deepEqual(bytesAt(va, 2), [0x83, 0xf8], `intevent cmp opcode at 0x${va.toString(16)}`);
    assert.equal(bytesAt(va + 2, 1)[0], imm, `intevent op imm ${imm} at 0x${va.toString(16)}`);
  }
  // Default past op 5: push string 0xa51234 at 0x55de4a (imm at
  // 0x55de4b), sev2 log call 0x68f530 at 0x55de6a, success tail
  // 0x55de77 (`mov al,1`).
  assert.equal(bytesAt(0x55de4a, 1)[0], 0x68, 'intevent default push opcode');
  assert.equal(u32(0x55de4b), 0xa51234, 'intevent default log string');
  assert.equal(callTarget(0x55de6a), 0x68f530, 'intevent default log call');
  assert.deepEqual(bytesAt(0x55de77, 2), [0xb0, 0x01], 'intevent success tail mov al,1');
});

test(
  'PE pins: effect handler channel bound and intevent cases (0x54e240)',
  {skip: anemoiOptional},
  () => {
    const {bytesAt, callTarget, u32} = openAnemoi();
    // 0x54e284: cmp dword ptr [esi],0x22 (imm byte at 0x54e286); ja rel32
    // at 0x54e287 (disp at 0x54e289) to the sev2-log default 0x54e7eb.
    assert.deepEqual(bytesAt(0x54e284, 2), [0x83, 0x3e], 'effect channel cmp opcode');
    assert.equal(bytesAt(0x54e286, 1)[0], 0x22, 'effect channel bound imm 0x22');
    assert.deepEqual(bytesAt(0x54e287, 2), [0x0f, 0x87], 'effect channel ja opcode');
    assert.equal(0x54e28d + (u32(0x54e289) | 0), 0x54e7eb, 'effect out-of-range target');
    // Jump table at 0x54e28f: jmp [4*eax+0x54e84c] (disp at 0x54e292).
    assert.deepEqual(bytesAt(0x54e28f, 3), [0xff, 0x24, 0x85], 'effect table jmp opcode');
    assert.equal(u32(0x54e292), 0x54e84c, 'effect jump table base');
    // Out-of-range default pushes log string 0xa50af8 at 0x54e7f7.
    assert.equal(bytesAt(0x54e7f7, 1)[0], 0x68, 'effect default push opcode');
    assert.equal(u32(0x54e7f8), 0xa50af8, 'effect default log string');
    // Success tail 0x54e82f: mov al,1. Intevent case at 0x54e5b7 calls
    // the shared leaf 0x55db90 at 0x54e5c6.
    assert.deepEqual(bytesAt(0x54e82f, 2), [0xb0, 0x01], 'effect success tail mov al,1');
    assert.equal(callTarget(0x54e5c6), 0x55db90, 'effect intevent case leaf call');
  },
);

// ---------------------------------------------------------------------------
// Synthetic dispatch regressions (always on).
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
  const fxState = {
    stageEffects: new Map(),
    game: {config: new Map([['MWND.ORDER', '200']])},
    display: {setScreenEffect: () => {}},
    delay: async () => 0,
    skipping: false,
    ...overrides.fxState,
  };
  const state = {
    calls,
    fxState,
    usesLegacyIncludes: false,
    stagePath: (p) => siglusStagePath([...p]),
    game: {
      config: new Map(),
      saveKey: 'ginharu-sweep-test',
      title: 'Sweep Test',
      pack: {sceneNames: [], scene: () => ({commandNames: []})},
    },
    display: {
      messageWindow: 0,
      setObjectMask: async (...a) => calls.push(['setObjectMask', ...a]),
      setObjectMaskOffset: (...a) => calls.push(['setObjectMaskOffset', ...a]),
      setObjectMaskEvent: (...a) => calls.push(['setObjectMaskEvent', ...a]),
      getObjectMaskOffset: () => 0,
    },
    excallAllocated: false,
    systemCallActive: false,
    systemObjects: undefined,
    excallFlags: new Map(),
    maskEvents: new Map(),
    maskCnt: () => 4,
    invalidateMainObjects: () => calls.push(['invalidateMainObjects']),
    objectCommand: async (command) => {
      calls.push(['objectCommand', [...command.path]]);
      return 7;
    },
    worldCommand: async (...a) => {
      calls.push(['worldCommand', ...a]);
      return 0;
    },
    effectCommand: (key, tail, args) => siglusEffectCommand(fxState, key, tail, args),
    selectGroup: (...a) => {
      calls.push(['selectGroup', ...a]);
      return 0;
    },
    groupCommand: (...a) => {
      calls.push(['groupCommand', ...a]);
      return 0;
    },
    messageFaces: new Map(),
    pendingText: false,
    pageVoices: [],
    ...overrides,
  };
  delete state.fxState;
  state.fxState = fxState;
  return state;
}

const cmd = (state, path, args = [], named = []) =>
  siglusDispatchCommand(state, {path, args, named, scene: 'main', line: 1});

test('EXCALL stage dispatches on an unallocated stage are handled success (0), never undefined', async () => {
  const state = makeState();
  assert.equal(state.excallAllocated, false);
  // The exact ginharu crash form: _00grp touches EXCALL objects before
  // allocation (canonical [65,2,2,...] after stagePath).
  assert.equal(await cmd(state, [65, 2, 2, -1, 10, 93, -1, 30, 38], ['name', 1, 0, 0, 0]), 0);
  // Zero-alias script form routes through siglusStagePath the same way.
  assert.equal(
    await cmd(state, [65, 0, -1, 0, 2, -1, 10, 93, -1, 30, 38], ['name', 1, 0, 0, 0]),
    0,
  );
  // Front object form and the other stage members share the guard.
  assert.equal(await cmd(state, [65, 1, 2, -1, 0, 38], ['name', 1, 0, 0, 0]), 0, 'front object');
  assert.equal(await cmd(state, [65, 1, 2, -1, 0, 62], []), 0, 'front object getter');
  assert.equal(await cmd(state, [65, 1, 8, -1, 0, 1], [1]), 0, 'world append form');
  assert.equal(await cmd(state, [65, 2, 3, -1, 0, 2], []), 0, 'mwnd close form');
  assert.equal(await cmd(state, [65, 1, 5], [2]), 0, 'btnsel resize form');
  assert.equal(await cmd(state, [65, 1, 4, -1, 0, 19, 0], [90, 100, 0, 0]), 0, 'effect set form');
  assert.deepEqual(state.calls, [], 'unallocated EXCALL stage dispatches reach no leaf');
});

test('EXCALL stage dispatches still run once allocated (65.4)', async () => {
  const state = makeState({excallAllocated: true});
  assert.equal(await cmd(state, [65, 2, 2, -1, 10, 93, -1, 30, 38], ['name', 1, 0, 0, 0]), 7);
  assert.deepEqual(state.calls, [['objectCommand', [65, 2, 2, -1, 10, 93, -1, 30, 38]]]);
  const world = makeState({
    excallAllocated: true,
    worldCommand: async (...a) => {
      world.calls.push(['worldCommand', ...a]);
      return 0;
    },
  });
  assert.equal(await cmd(world, [65, 1, 8, -1, 0, 1], [1]), 0);
  assert.equal(world.calls.length, 1, 'world leaf runs when allocated');
  assert.equal(world.calls[0][0], 'worldCommand');
});

test('mask intevent unknown ops are handled success (0) with no event installed', async () => {
  const state = makeState();
  // x_eve op 6: leaf 0x55db90 default (log + success tail).
  assert.equal(await cmd(state, [135, -1, 0, 2, 6], []), 0);
  assert.equal(await cmd(state, [135, -1, 1, 3, 11], [1]), 0, 'y_eve unknown op');
  assert.deepEqual(state.calls, [], 'unknown mask ops touch no display state');
  assert.equal(state.maskEvents.size, 0, 'unknown mask ops install no event');
  // Known ops still run: op 0 set installs a one-shot event.
  assert.equal(await cmd(state, [135, -1, 0, 2, 0], [10, 100, 0, 0]), 0, 'mask set op0');
  assert.equal(state.maskEvents.has('0.x'), true, 'op0 installs the mask event');
  // Out-of-range slots stay handled no-ops for every op.
  assert.equal(await cmd(state, [135, -1, 99, 2, 0], [10, 100, 0, 0]), 0, 'OOB slot set');
});

test('effect intevent unknown ops and non-intevent channels are handled success (0)', async () => {
  const state = makeState();
  // Valid intevent channel (19 -> prop 5), unknown op 6.
  assert.equal(await cmd(state, [38, 4, -1, 0, 19, 6], [1, 2, 3, 4]), 0);
  const slot = state.fxState.stageEffects.get('38.0');
  assert.equal(slot?.events.has(19) ?? false, false, 'op6 installs no effect event');
  // Known set still installs (op 0), proving the receiver is live.
  assert.equal(await cmd(state, [38, 4, -1, 0, 19, 0], [77, 100, 0, 0]), 0, 'effect set op0');
  assert.equal(state.fxState.stageEffects.get('38.0').events.get(19).target, 77);
  // Channel outside the intevent range: handler default (log + tail).
  assert.equal(await cmd(state, [38, 4, -1, 0, 28, 0], [1, 2, 3, 4]), 0, 'channel 28 command form');
  assert.equal(state.fxState.stageEffects.get('38.0').events.has(28), false);
});

test('object intevent leaf unknown ops are handled success (0) with state untouched', async () => {
  const object = {...emptyDrawObject(), transparency: 200};
  const state = {renderObjects: async () => {}, delay: async () => 0, skipping: false};
  const run = (op, args) =>
    siglusRunObjectIntEvent(
      state,
      object,
      'ch:72',
      op,
      args,
      () => object.transparency ?? 255,
      (v) => {
        object.transparency = v;
      },
    );
  assert.equal(await run(0, [300, 1000, 0, 0]), 0, 'set installs');
  assert.equal(object.transparency, 300);
  // Unknown ops (6 and beyond the chain) hit the leaf log default:
  // handled 0, existing event and base value untouched.
  assert.equal(await run(6, []), 0, 'op6 handled');
  assert.equal(await run(11, [1, 2]), 0, 'op11 handled');
  assert.equal(object.transparency, 300, 'base untouched by unknown ops');
  assert.equal(object.intEvents.get('ch:72').target, 300, 'event untouched by unknown ops');
  // Known end still clears.
  assert.equal(await run(3, []), 0, 'end op3');
  assert.equal(object.intEvents.has('ch:72'), false);
});

test('object rep-list intevent unknown ops are handled success (0) with events preserved', async () => {
  const object = {...emptyDrawObject()};
  const state = {
    game: {config: new Map()},
    renderObjects: async () => {},
    delay: async () => 0,
    skipping: false,
  };
  const repCtx = (op, args = []) => ({
    object,
    command: 112,
    index: 2,
    path: [37, 2, -1, 1, 112, -1, 0, op],
    args,
    named: [],
  });
  // Install a turn event first (op 2, leaf 0x5d2140).
  assert.equal(await siglusObjectIntEventCommand(state, repCtx(2, [0, 80, 100, 0, 0])), 0);
  assert.equal(object.offsetEvents.x.get(0).time.direction, 'alternate');
  // Unknown indexed ops hit the same leaf log default (0x55de52 ->
  // 0x55de77): handled 0, running rep event untouched.
  assert.equal(await siglusObjectIntEventCommand(state, repCtx(6)), 0, 'rep op6 handled');
  assert.equal(await siglusObjectIntEventCommand(state, repCtx(11, [1])), 0, 'rep op11 handled');
  assert.equal(object.offsetEvents.x.has(0), true, 'rep event preserved across unknown ops');
  assert.equal(object.offsetEvents.x.get(0).time.direction, 'alternate');
});

// ---------------------------------------------------------------------------
// Optional corpus checks (skip cleanly when the external volume is absent).
// ---------------------------------------------------------------------------

let headlessPromise;
function loadGinharuHeadless() {
  headlessPromise ??= (async () => {
    const {loadHeadlessGame, resolveGameDataDir} =
      await import('./helpers/siglus-headless-boot.mjs');
    const dataDir = resolveGameDataDir(ginharuDir);
    return loadHeadlessGame(dataDir);
  })();
  return headlessPromise;
}

test(
  'corpus ginharu: pack discovery partitions all 442 scenes',
  {skip: ginharuOptional},
  async () => {
    const [{discoverScenes}, {game}] = await Promise.all([
      import('../tools/siglus-corpus-sweep.mjs'),
      loadGinharuHeadless(),
    ]);
    const discovery = discoverScenes(game);
    assert.equal(discovery.total, 442);
    assert.equal(discovery.story.length, 379);
    assert.equal(discovery.system.length, 62);
    assert.equal(discovery.excallCandidates.length, 9);
    assert.equal(discovery.startScene, '_01start');
  },
);

test(
  'corpus ginharu: bounded START run is error-free under WebGL snapshots',
  {skip: ginharuOptional},
  async () => {
    const [{createCorpusShared, runCorpusSceneUnit}, {game, files, getG00Meta}] = await Promise.all(
      [import('../tools/siglus-corpus-sweep.mjs'), loadGinharuHeadless()],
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
  'corpus ginharu: EXCALL candidates snapshot live stages with no leaks',
  {skip: ginharuOptional},
  async () => {
    const [{createCorpusShared, discoverScenes, resolveSceneEntry, runCorpusSceneUnit}, loaded] =
      await Promise.all([import('../tools/siglus-corpus-sweep.mjs'), loadGinharuHeadless()]);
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
  'corpus ginharu: _01sl_common direct run no longer faults on unallocated EXCALL objects',
  {skip: ginharuOptional},
  async () => {
    const [{createCorpusShared, resolveSceneEntry, runCorpusSceneUnit}, {game, files, getG00Meta}] =
      await Promise.all([import('../tools/siglus-corpus-sweep.mjs'), loadGinharuHeadless()]);
    const result = await runCorpusSceneUnit(game, files, getG00Meta, createCorpusShared(), {
      scene: '_01sl_common',
      entry: resolveSceneEntry(game, '_01sl_common'),
      maxCommands: 8000,
      maxPages: 40,
      timeoutMs: 2000,
    });
    assert.equal(result.runtimeError, null, '_01sl_common must complete without Unsupported');
    assert.equal(result.unhandledCmds, 0, 'no unhandled EXCALL object commands');
  },
);

test(
  'corpus ginharu: BGM table parses and every registered track ships',
  {skip: ginharuOptional},
  async () => {
    const {game} = await loadGinharuHeadless();
    const table = readSiglusBgmTable(game.config);
    assert.equal(table.size, 65, 'Gameexe BGM.nnn entries');
    const bgmDir = path.join(ginharuDir, 'bgm');
    const shipped = new Set(
      fs
        .readdirSync(bgmDir)
        .filter((n) => !n.startsWith('._'))
        .map((n) => n.toLowerCase()),
    );
    const missing = [...table.keys()].filter(
      (name) => ![...shipped].some((file) => file.startsWith(`${name}.`)),
    );
    assert.deepEqual(missing, [], 'every registered BGM track resolves to a shipped file');
  },
);

test(
  'corpus ginharu: ny_effects missing graphics are unshipped files, handled gracefully',
  {skip: ginharuOptional},
  async () => {
    const [{createCorpusShared, resolveSceneEntry, runCorpusSceneUnit}, {game, files, getG00Meta}] =
      await Promise.all([import('../tools/siglus-corpus-sweep.mjs'), loadGinharuHeadless()]);
    // The scene references these graphics but no such files ship in
    // g00/ (verified on disk); native blanks missing images instead of
    // faulting, and the port must do the same (no runtime error/NaN).
    const g00Dir = path.join(ginharuDir, 'g00');
    const shipped = new Set(fs.readdirSync(g00Dir).map((n) => n.toLowerCase()));
    for (const name of ['_ny_ef01_mask.g00', '_ny_ef01.g00', '_ny_ef02.g00']) {
      assert.equal(shipped.has(name), false, `${name} genuinely not shipped`);
    }
    const scene = game.pack.scene('ny_effects');
    assert.ok(scene.strings.includes('_ny_ef01_mask'), 'scene references the missing mask');
    const result = await runCorpusSceneUnit(game, files, getG00Meta, createCorpusShared(), {
      scene: 'ny_effects',
      entry: resolveSceneEntry(game, 'ny_effects'),
      maxCommands: 8000,
      maxPages: 40,
      timeoutMs: 2000,
    });
    assert.equal(result.runtimeError, null, 'missing shipped graphics must not fault the run');
    assert.deepEqual(result.nanViolations, [], 'no NaN geometry from missing graphics');
  },
);
