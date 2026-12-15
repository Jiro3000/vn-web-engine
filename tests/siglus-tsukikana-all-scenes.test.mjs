import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {siglusProperty} from '../dist/engines/siglus/object-properties.js';
import {readSiglusBgmTable} from '../dist/engines/siglus/audio.js';
import {G00Image, decodeG00} from '../dist/formats/siglus/g00.js';
import {validateAssetSource} from '../tools/siglus-corpus-sweep.mjs';

// Phase 9 slice "06-tsukikana-all-326-scenes-and-assets-sweep" regressions.
//
// The full-corpus sweep (`tools/siglus-corpus-sweep.mjs --game=tsukikana
// --scenes --choices --excall --assets --webgl-snapshots`) ran all 326
// scenes and shipped assets of Tsuki no Kanata de Aimashou (1.1.134.0):
// 270 story scenes (+15 alt-branch runs, 2,171,287 commands), 8 EXCALL
// scenes with no leaks, 62,053 WebGL snapshots with no NaN geometry, and
// 4,509 G00 files. It reported exactly one hard failure — the shipped
// `g00/ef_sr_tk_roll02.g00` rejected as "invalid G00 dims 1920x17280" —
// plus direct-run diagnosis found one unhandled property. Both are real
// divergences from the native 1.1.141.3 semantics:
//
//   * The sweep asset validator capped each G00 axis at 16384. The native
//     file-set leaf 0x6f1150 / cut loader 0x6f1270 store the header u16
//     width/height unchecked (`movzx ecx, word [edi]` at 0x6f13a3,
//     `movzx eax, word [edi+2]` at 0x6f13a9) — there is no per-axis cap
//     anywhere in 0x6f1150..0x6f1420. A type-2 atlas stacks its cuts
//     vertically, so ef_sr_tk_roll02 (1920x17280 = 16 cuts of 1920x1080)
//     is legal shipped data the decoder already expands cut by cut. The
//     validator now applies only the decoder pixel cap (67,108,864 px).
//   * EXCALL stage-object *properties* on an unallocated stage recorded
//     unhandled-property telemetry and returned undefined. The native
//     EXCALL dispatcher guard at 0x54d085..0x54d096 (allocated byte
//     [eax+0x868] clear + context byte [edx+0x18] clear -> je success
//     tail 0x54d3ff) precedes every stage route, property access
//     included: reads yield the zero result slot, writes store nothing.
//     The command side already had this guard (ginharu slice); the
//     property side now mirrors it. Reproduced live: direct
//     `_03_sl_common` runs reach `_00grp:814` and touched
//     `65.2.2.-1.*.93.-1.*.27` (child transparency) 27 times before
//     allocation; they are handled cleanly now.
//
// Diagnosis notes (not engine bugs, deliberately not coded around):
//   * Direct entry-0 runs of `_00bup`/`_00bupsub` recurse to the call
//     stack limit: `_00bupsub:35` re-dispatches on the shared user
//     property set by its caller (`_00bup` lines 501/625/648/684), which
//     a bare entry-0 run never sets — native recurses identically.
//   * `_00com` is entered through the Gameexe MSGBK.LOAD_CALL label via
//     vm.callScene (commandOffset), not vm.run(entryIndex); the sweep's
//     EXCALL phase already runs it cleanly that way.
//   * Gameexe BGM entries bgm101/bgm106 and the four `ny_effects`
//     graphics (_ny_ef01_mask, _ny_ef01, _ny_ef02, the CG_MR18_BASE
//     composite) are genuinely absent from the shipped data — verified
//     on disk; native blanks/skips them and so does the port.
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

const tsukikanaBinary = corpus.binaries.find((b) => b.id === 'tsukikana');
const tsukikanaDir = tsukikanaBinary.gameDir;
const tsukikanaOptional = !fs.existsSync(path.join(tsukikanaDir, 'Scene.pck'));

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

test('PE pins: EXCALL guard precedes stage routes (0x54d085)', {skip: anemoiOptional}, () => {
  const {bytesAt, u32} = openAnemoi();
  // 0x54d085: test eax,eax; je 0x54d0bb (null manager -> member-7 route).
  assert.deepEqual(bytesAt(0x54d085, 2), [0x85, 0xc0], 'guard test eax,eax');
  assert.equal(bytesAt(0x54d087, 1)[0], 0x74, 'guard je on null receiver');
  assert.equal(bytesAt(0x54d088, 1)[0], 0x32, 'guard je rel8 to 0x54d0bb');
  // 0x54d089: cmp byte ptr [eax+0x868],0; jne 0x54d0bb dispatches when allocated.
  assert.deepEqual(bytesAt(0x54d089, 2), [0x80, 0xb8], 'allocated cmp opcode');
  assert.equal(u32(0x54d08b), 0x868, 'allocated flag disp at 0x54d089');
  assert.equal(bytesAt(0x54d08f, 1)[0], 0, 'allocated cmp imm 0');
  assert.equal(bytesAt(0x54d090, 1)[0], 0x75, 'allocated jne to dispatch routes');
  // 0x54d092: cmp byte ptr [edx+0x18],0; je rel32 at 0x54d096 to 0x54d3ff.
  assert.deepEqual(bytesAt(0x54d092, 2), [0x80, 0x7a], 'context cmp opcode');
  assert.equal(bytesAt(0x54d094, 1)[0], 0x18, 'context byte disp at 0x54d092');
  assert.deepEqual(bytesAt(0x54d096, 2), [0x0f, 0x84], 'context je rel32 opcode');
  assert.equal(0x54d09c + (u32(0x54d098) | 0), 0x54d3ff, 'guard je target success tail');
  // Success tail 0x54d3ff: mov al,1 (result slot stays at its zero default).
  assert.deepEqual(bytesAt(0x54d3ff, 2), [0xb0, 0x01], 'EXCALL success tail mov al,1');
});

test(
  'PE pins: G00 loader stores u16 dims with no per-axis cap (0x6f1150)',
  {skip: anemoiOptional},
  () => {
    const {bytesAt} = openAnemoi();
    // File-set leaf 0x6f1150 type chain: test bl,bl at 0x6f116c (type 0),
    // cmp bl,1 at 0x6f1174, cmp bl,2 at 0x6f117d — equality chain only.
    assert.deepEqual(bytesAt(0x6f116c, 2), [0x84, 0xdb], 'type-0 test bl,bl');
    assert.deepEqual(bytesAt(0x6f1174, 3), [0x80, 0xfb, 0x01], 'type cmp 1');
    assert.deepEqual(bytesAt(0x6f117d, 3), [0x80, 0xfb, 0x02], 'type cmp 2');
    // Cut loader 0x6f1270 single-cut path: width/height are loaded straight
    // from the header words with no comparison against any bound.
    assert.deepEqual(bytesAt(0x6f13a3, 3), [0x0f, 0xb7, 0x0f], 'movzx ecx, word [edi] (width)');
    assert.deepEqual(
      bytesAt(0x6f13a9, 4),
      [0x0f, 0xb7, 0x47, 0x02],
      'movzx eax, word [edi+2] (height)',
    );
    // Type-2 success path rejoins at the shared `mov al,1` tail 0x6f1233.
    assert.deepEqual(bytesAt(0x6f1233, 2), [0xb0, 0x01], 'type-2 success tail mov al,1');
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

function makePropertyState(overrides = {}) {
  return {
    game: {config: new Map(), saveKey: 'tsukikana-sweep-test', pack: {propertyNames: []}},
    display: {
      setObjectMaskOffset: () => 0,
      getObjectMaskOffset: () => 0,
      setScreenEffect: () => {},
    },
    objects: [new Map(), new Map()],
    messageObjects: new Map(),
    messageFaces: new Map(),
    messageButtonOffsets: new Map(),
    excallFlags: new Map(),
    namaeValues: new Map(),
    cgFlags: new Map(),
    system: new Map(),
    galleryFlags: new Map(),
    groupProps: new Map(),
    stageEffects: new Map(),
    unhandledProperties: new Map(),
    usesLegacyIncludes: false,
    excallAllocated: false,
    systemCallActive: false,
    systemObjects: undefined,
    systemBackObjects: undefined,
    ...overrides,
  };
}

test('EXCALL unallocated object properties are handled guard answers, never unhandled', () => {
  const state = makePropertyState();
  // Reads yield the zero result slot (success tail 0x54d3ff) on both pages,
  // root objects and 93-children alike (the _00grp:814 form).
  assert.equal(siglusProperty(state, [65, 1, 2, -1, 5, 2]), 0, 'front layer read');
  assert.equal(siglusProperty(state, [65, 2, 2, -1, 5, 27]), 0, 'back transparency read');
  assert.equal(
    siglusProperty(state, [65, 2, 2, -1, 9, 93, -1, 3, 27]),
    0,
    'back child transparency read',
  );
  assert.equal(siglusProperty(state, [65, 1, 2, -1, 9, 93, -1, 3, 3]), 0, 'front child x read');
  // Writes echo without storing and materialize no page.
  assert.equal(
    siglusProperty(state, [65, 2, 2, -1, 9, 93, -1, 3, 27], 128),
    128,
    'child write echoes',
  );
  assert.equal(siglusProperty(state, [65, 1, 2, -1, 5, 2], 7), 7, 'front layer write echoes');
  assert.equal(state.systemObjects, undefined, 'guarded writes create no front page');
  assert.equal(state.systemBackObjects, undefined, 'guarded writes create no back page');
  assert.equal(state.unhandledProperties.size, 0, 'guarded forms are not unhandled telemetry');
});

test('EXCALL allocated object properties still land and read back', () => {
  const state = makePropertyState({
    excallAllocated: true,
    systemObjects: new Map(),
    systemBackObjects: new Map(),
  });
  assert.equal(siglusProperty(state, [65, 1, 2, -1, 5, 2], 9), 9, 'front layer set');
  assert.equal(state.systemObjects.get(5).layer, 9, 'front page holds the layer');
  assert.equal(siglusProperty(state, [65, 1, 2, -1, 5, 2]), 9, 'front layer reads back');
  assert.equal(siglusProperty(state, [65, 2, 2, -1, 5, 27], 200), 200, 'back transparency set');
  assert.equal(state.systemBackObjects.get(5).transparency, 200);
  assert.equal(state.unhandledProperties.size, 0);
});

test('EXCALL system-call bypass materializes pages despite no allocation', () => {
  const state = makePropertyState({systemCallActive: true});
  assert.equal(siglusProperty(state, [65, 1, 2, -1, 5, 2], 4), 4, 'syscom front layer set');
  assert.ok(state.systemObjects instanceof Map, 'front page materialized');
  assert.equal(state.systemObjects.get(5).layer, 4);
  assert.equal(state.unhandledProperties.size, 0);
});

// Synthetic G00 builders (mirrors the anemoi assets regression builders).
function packLiteralOnly(data, orgSize = data.length) {
  const payload = [];
  for (let offset = 0; offset < data.length; offset += 8) {
    const group = data.subarray(offset, offset + 8);
    payload.push((1 << group.length) - 1, ...group);
  }
  const bytes = new Uint8Array(8 + payload.length);
  const header = new DataView(bytes.buffer);
  header.setUint32(0, bytes.length, true);
  header.setUint32(4, orgSize, true);
  bytes.set(payload, 8);
  return bytes;
}

function type2Cut({w, h, chips}) {
  const pixelBytes = chips.reduce((n, c) => n + c.pixels.length, 0);
  const cut = new Uint8Array(116 + chips.length * 92 + pixelBytes);
  const dv = new DataView(cut.buffer);
  dv.setUint16(2, chips.length, true);
  dv.setInt32(4, 0, true);
  dv.setInt32(8, 0, true);
  dv.setInt32(12, w, true);
  dv.setInt32(16, h, true);
  dv.setInt32(28, w, true);
  dv.setInt32(32, h, true);
  let p = 116;
  for (const chip of chips) {
    dv.setUint16(p, chip.left, true);
    dv.setUint16(p + 2, chip.top, true);
    dv.setUint16(p + 6, chip.cw, true);
    dv.setUint16(p + 8, chip.ch, true);
    p += 92;
    cut.set(chip.pixels, p);
    p += chip.pixels.length;
  }
  return cut;
}

function type2File(cuts, {width, height}) {
  const offset = 4 + cuts.length * 8;
  const total = offset + cuts.reduce((n, c) => n + c.length, 0);
  const data = new Uint8Array(total);
  const dv = new DataView(data.buffer);
  dv.setUint32(0, cuts.length, true);
  let at = offset;
  cuts.forEach((cut, i) => {
    dv.setUint32(4 + i * 8, at, true);
    dv.setInt32(8 + i * 8, cut.length, true);
    data.set(cut, at);
    at += cut.length;
  });
  const packed = packLiteralOnly(data);
  const file = new Uint8Array(9 + cuts.length * 24 + packed.length);
  const fdv = new DataView(file.buffer);
  file[0] = 2;
  fdv.setUint16(1, width, true);
  fdv.setUint16(3, height, true);
  fdv.setInt32(5, cuts.length, true);
  file.set(packed, 9 + cuts.length * 24);
  return file;
}

function fakeSource(bytes) {
  return {
    size: bytes.length,
    read: async (offset = 0, length = bytes.length - offset) =>
      bytes.subarray(offset, offset + Math.max(0, length)),
  };
}

const goodCut = () =>
  type2Cut({w: 2, h: 2, chips: [{left: 0, top: 0, cw: 2, ch: 2, pixels: new Uint8Array(16)}]});

test('G00 tall type-2 atlas (height past 16384) validates header-only and fully decoded', async () => {
  // 1920x17280 mirrors the shipped ef_sr_tk_roll02 atlas proportions:
  // 16 stacked 1920x1080 cuts under one header. Native loads the u16
  // dims unchecked (0x6f13a3/0x6f13a9); only the pixel cap applies.
  const cuts = Array.from({length: 16}, goodCut);
  const file = type2File(cuts, {width: 1920, height: 17280});
  const headerOnly = await validateAssetSource('g00/tall.g00', fakeSource(file));
  assert.equal(headerOnly.ok, true, headerOnly.error);
  assert.deepEqual(
    [headerOnly.detail.width, headerOnly.detail.height, headerOnly.detail.count],
    [1920, 17280, 16],
  );
  const full = await validateAssetSource('g00/tall.g00', fakeSource(file), {decodeG00Full: true});
  assert.equal(full.ok, true, full.error);
  assert.equal(full.detail.decoded, true);
  assert.equal(full.detail.count, 16);
});

test('G00 validator still rejects zero dims and pixel-cap overflow', async () => {
  const zeroWidth = type2File([goodCut()], {width: 0, height: 4});
  const zw = await validateAssetSource('g00/zero.g00', fakeSource(zeroWidth));
  assert.equal(zw.ok, false, 'zero width must reject');
  assert.match(zw.error, /invalid G00 dims/);
  const zeroHeight = type2File([goodCut()], {width: 4, height: 0});
  const zh = await validateAssetSource('g00/zero2.g00', fakeSource(zeroHeight));
  assert.equal(zh.ok, false, 'zero height must reject');
  // Exactly at the 67,108,864px decoder cap passes; one row past it rejects.
  const atCap = type2File([goodCut()], {width: 8192, height: 8192});
  const cap = await validateAssetSource('g00/cap.g00', fakeSource(atCap));
  assert.equal(cap.ok, true, cap.error);
  const overCap = type2File([goodCut()], {width: 8192, height: 8193});
  const over = await validateAssetSource('g00/over.g00', fakeSource(overCap));
  assert.equal(over.ok, false, 'one row past the pixel cap must reject');
  // No per-axis width cap either: a wide, short atlas under the pixel cap
  // is legal header data (native stores the u16 width unchecked).
  const wide = type2File([goodCut()], {width: 20000, height: 2});
  const wideResult = await validateAssetSource('g00/wide.g00', fakeSource(wide));
  assert.equal(wideResult.ok, true, wideResult.error);
  assert.equal(wideResult.detail.width, 20000);
  // Decoder agrees: a type-2 resource with a tall atlas expands its cuts.
  const img = new G00Image({
    type: 2,
    width: 1920,
    height: 17280,
    count: 1,
    data: decodeG00(type2File([goodCut()], {width: 1920, height: 17280})).data,
  });
  assert.equal(img.frame(0).width, 2);
  assert.equal(img.height, 17280);
});

// ---------------------------------------------------------------------------
// Optional corpus checks (skip cleanly when the external volume is absent).
// ---------------------------------------------------------------------------

let headlessPromise;
function loadTsukikanaHeadless() {
  headlessPromise ??= (async () => {
    const {loadHeadlessGame, resolveGameDataDir} =
      await import('./helpers/siglus-headless-boot.mjs');
    const dataDir = resolveGameDataDir(tsukikanaDir);
    return loadHeadlessGame(dataDir);
  })();
  return headlessPromise;
}

test(
  'corpus tsukikana: pack discovery partitions all 326 scenes',
  {skip: tsukikanaOptional},
  async () => {
    const [{discoverScenes}, {game}] = await Promise.all([
      import('../tools/siglus-corpus-sweep.mjs'),
      loadTsukikanaHeadless(),
    ]);
    const discovery = discoverScenes(game);
    assert.equal(discovery.total, 326);
    assert.equal(discovery.story.length, 270);
    assert.equal(discovery.system.length, 55);
    assert.equal(discovery.excallCandidates.length, 8);
    assert.equal(discovery.startScene, '__start');
    assert.equal(discovery.menuScene, '_01menu');
  },
);

test(
  'corpus tsukikana: bounded START run is error-free under WebGL snapshots',
  {skip: tsukikanaOptional},
  async () => {
    const [{createCorpusShared, runCorpusSceneUnit}, {game, files, getG00Meta}] = await Promise.all(
      [import('../tools/siglus-corpus-sweep.mjs'), loadTsukikanaHeadless()],
    );
    const startScene = game.config.get('START_SCENE')?.split('"')[1] ?? '__start';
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
  'corpus tsukikana: EXCALL candidates snapshot live stages with no leaks',
  {skip: tsukikanaOptional},
  async () => {
    const [{createCorpusShared, discoverScenes, resolveSceneEntry, runCorpusSceneUnit}, loaded] =
      await Promise.all([import('../tools/siglus-corpus-sweep.mjs'), loadTsukikanaHeadless()]);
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
  'corpus tsukikana: _03_sl_common direct run has no unhandled EXCALL properties',
  {skip: tsukikanaOptional},
  async () => {
    const [{createCorpusShared, resolveSceneEntry, runCorpusSceneUnit}, {game, files, getG00Meta}] =
      await Promise.all([import('../tools/siglus-corpus-sweep.mjs'), loadTsukikanaHeadless()]);
    const result = await runCorpusSceneUnit(game, files, getG00Meta, createCorpusShared(), {
      scene: '_03_sl_common',
      entry: resolveSceneEntry(game, '_03_sl_common'),
      maxCommands: 8000,
      maxPages: 40,
      timeoutMs: 2000,
    });
    assert.equal(result.runtimeError, null, '_03_sl_common must complete without errors');
    assert.equal(result.unhandledCmds, 0, 'no unhandled commands');
    assert.equal(result.unhandledProps, 0, 'no unhandled EXCALL object properties');
    assert.deepEqual(result.nanViolations, []);
  },
);

test(
  'corpus tsukikana: ef_sr_tk_roll02 tall atlas ships and fully decodes',
  {skip: tsukikanaOptional},
  async () => {
    const g00Path = path.join(tsukikanaDir, 'g00', 'ef_sr_tk_roll02.g00');
    assert.ok(fs.existsSync(g00Path), 'roll02 atlas is shipped');
    const bytes = new Uint8Array(fs.readFileSync(g00Path));
    const resource = decodeG00(bytes);
    assert.equal(resource.type, 2);
    assert.equal(resource.width, 1920);
    assert.equal(resource.height, 17280, 'atlas stacks 16 cuts of 1080 rows');
    assert.equal(resource.count, 16);
    const img = new G00Image(resource);
    for (let i = 0; i < resource.count; i++) {
      const frame = img.frame(i);
      assert.deepEqual([frame.width, frame.height], [1920, 1080], `cut ${i} geometry`);
      assert.equal(frame.bgra.length, 1920 * 1080 * 4, `cut ${i} pixels`);
    }
    const validated = await validateAssetSource('g00/ef_sr_tk_roll02.g00', fakeSource(bytes), {
      decodeG00Full: true,
    });
    assert.equal(validated.ok, true, validated.error);
    assert.equal(validated.detail.decoded, true);
  },
);

test(
  'corpus tsukikana: BGM table parses; exactly bgm101/bgm106 are unshipped',
  {skip: tsukikanaOptional},
  async () => {
    const {game} = await loadTsukikanaHeadless();
    const table = readSiglusBgmTable(game.config);
    assert.equal(table.size, 51, 'Gameexe BGM.nnn entries');
    const bgmDir = path.join(tsukikanaDir, 'bgm');
    const shipped = new Set(
      fs
        .readdirSync(bgmDir)
        .filter((n) => !n.startsWith('._'))
        .map((n) => n.toLowerCase()),
    );
    const missing = [...table.keys()]
      .filter((name) => {
        const fields = table.get(name);
        const stem = (fields[1]?.split('"')[1] ?? name).toLowerCase();
        return ![...shipped].some((file) => file.startsWith(`${stem}.`));
      })
      .sort();
    // bgm101/bgm106 have no shipped files at all (the bgm/ listing jumps
    // BGM100-free 102..105,107): genuinely absent data, like the
    // ny_effects graphics — native skips the missing track instead of
    // faulting, and the port must do the same. Every other registered
    // track resolves to a shipped file.
    assert.deepEqual(missing, ['bgm101', 'bgm106']);
    assert.equal(shipped.has('bgm101.owp'), false, 'bgm101 genuinely not shipped');
    assert.equal(shipped.has('bgm106.owp'), false, 'bgm106 genuinely not shipped');
  },
);

test(
  'corpus tsukikana: ny_effects missing graphics are unshipped files, handled gracefully',
  {skip: tsukikanaOptional},
  async () => {
    const [{createCorpusShared, resolveSceneEntry, runCorpusSceneUnit}, {game, files, getG00Meta}] =
      await Promise.all([import('../tools/siglus-corpus-sweep.mjs'), loadTsukikanaHeadless()]);
    const g00Dir = path.join(tsukikanaDir, 'g00');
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
