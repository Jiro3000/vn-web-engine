import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  INVENTORY_SCHEMA,
  LEDGER_SCHEMA,
  validateInventory,
  validateMatchMap,
  validateVerificationLedger,
} from '../tools/siglus-inventory/schema.mjs';
import {
  computeReachability,
  discoverAnchors,
  matchPair,
} from '../tools/siglus-inventory/match.mjs';
import {
  checkLedger,
  evaluateStaleness,
  extractKilledMutantPaths,
  extractTestEvidencePaths,
  hashSourceRegion,
  resolveAnchorForPath,
  resolveDispatchImplemented,
  scanScenePackPaths,
  testEvidenceMatchesPath,
} from '../tools/siglus-inventory/ledger.mjs';
import {hashFunctionBody, verifyNativeEvidence} from '../tools/siglus-inventory/native-evidence.mjs';
import {MUTATION_CATALOG, runSingleMutant} from '../tools/siglus-mutate.mjs';

const H_A = 'a'.repeat(64);
const H_B = 'b'.repeat(64);
const H_C = 'c'.repeat(64);
const H_D = 'd'.repeat(64);

function makeSynthFn(overrides = {}) {
  return {
    rva: '0x1000',
    va: '0x401000',
    name: 'FUN_00401000',
    isThunk: false,
    bucket: 'engine_candidate',
    bodyRanges: [{start: '0x401000', end: '0x40103f', byteLength: 64}],
    byteLength: 64,
    insnCount: 20,
    blockCount: 5,
    rawBytesSha256: H_A,
    normalizedInsnSha256: H_B,
    cfgShapeSha256: H_C,
    semanticConstants: [10, 20, 42],
    callers: [],
    callees: [],
    indirectCallSites: [],
    stringXrefs: [],
    importXrefs: [],
    ...overrides,
  };
}

function makeSynthInventory(id, fileVersion, functions, containerKind = 'direct-pe') {
  return {
    schema: INVENTORY_SCHEMA,
    capturedAt: '2026-11-27T00:00:00Z',
    exporter: {name: 'SiglusWholeBinaryInventory', version: '1.0.0', ghidraVersion: '12.1.4'},
    binary: {
      id,
      programPath: '/SiglusEngine.exe',
      sha256: H_A,
      analyzedSha256: H_A,
      fileVersion,
      containerKind,
      embeddedPeOffset: null,
      imageBase: '0x400000',
      size: 1024 * 1024,
      languageId: 'x86:LE:32:default',
      compilerSpecId: 'windows',
      sections: [],
    },
    functions,
    summary: {
      discoveredFunctionCount: functions.length,
      exportedFunctionCount: functions.length,
      totalIndirectCallSites: functions.reduce((a, f) => a + f.indirectCallSites.length, 0),
      totalSwitchTables: functions.reduce((a, f) => a + (f.switchTableInfo?.length ?? 0), 0),
      bucketCounts: {engine_candidate: functions.length},
    },
  };
}

test('Phase 1 schema validator accepts well-formed inventory and rejects corruption', () => {
  const valid = makeSynthInventory('synth-a', '1.1.80.8', [makeSynthFn()]);
  assert.deepEqual(validateInventory(valid), {valid: true, errors: []});

  const badLen = makeSynthInventory('synth-a', '1.1.80.8', [makeSynthFn({byteLength: 999})]);
  assert.equal(validateInventory(badLen).valid, false);

  const dupRva = makeSynthInventory('synth-a', '1.1.80.8', [makeSynthFn(), makeSynthFn()]);
  assert.equal(validateInventory(dupRva).valid, false);

  const badBucket = makeSynthInventory('synth-a', '1.1.80.8', [makeSynthFn({bucket: 'magic_guess'})]);
  assert.equal(validateInventory(badBucket).valid, false);
});

test('Phase 2 matcher preserves semantic constants, distinguishes evidence tiers, and records indirect frontier', () => {
  const invA = makeSynthInventory('rev-a', '1.1.80.8', [
    makeSynthFn({
      rva: '0x1000',
      va: '0x401000',
      rawBytesSha256: '1'.repeat(64),
      normalizedInsnSha256: '2'.repeat(64),
      cfgShapeSha256: '3'.repeat(64),
      callees: ['0x402000', '0x403000', '0x404000', '0x405000'],
      stringXrefs: ['無効なコマンドが指定されました。(global)'],
      switchTableInfo: [{jumpVa: '0x401020', caseCount: 150, uniqueTargetCount: 150}],
      indirectCallSites: [{siteVa: '0x401030', mnemonic: 'CALL', kind: 'indirect-call', operand: 'EAX'}],
    }),
    // Exact identical child
    makeSynthFn({
      rva: '0x2000',
      va: '0x402000',
      rawBytesSha256: '4'.repeat(64),
      normalizedInsnSha256: '5'.repeat(64),
      cfgShapeSha256: '6'.repeat(64),
      callers: ['0x401000'],
    }),
    // Recompiled child (different raw bytes, same constant-preserving normalized hash)
    makeSynthFn({
      rva: '0x3000',
      va: '0x403000',
      rawBytesSha256: '7'.repeat(64),
      normalizedInsnSha256: '8'.repeat(64),
      cfgShapeSha256: '9'.repeat(64),
      callers: ['0x401000'],
    }),
    // Modified child (same CFG shape, DIFFERENT semantic constant -> must NOT be classified as recompiled!)
    makeSynthFn({
      rva: '0x4000',
      va: '0x404000',
      rawBytesSha256: 'a'.repeat(64),
      normalizedInsnSha256: 'b'.repeat(64),
      cfgShapeSha256: 'c'.repeat(64),
      semanticConstants: [100, 200],
      callers: ['0x401000'],
    }),
    // CRT boundary must stop transitive reachability
    makeSynthFn({
      rva: '0x5000',
      va: '0x405000',
      bucket: 'crt_stl',
      callers: ['0x401000'],
      callees: ['0x406000'],
    }),
    makeSynthFn({
      rva: '0x6000',
      va: '0x406000',
      callers: ['0x405000'],
    }),
  ]);

  const invB = makeSynthInventory('rev-b', '1.1.141.3', [
    makeSynthFn({
      rva: '0x1100',
      va: '0x401100',
      rawBytesSha256: 'd'.repeat(64),
      normalizedInsnSha256: 'e'.repeat(64),
      cfgShapeSha256: 'f'.repeat(64),
      callees: ['0x402100', '0x403100', '0x404100'],
      stringXrefs: ['無効なコマンドが指定されました。(global)'],
      switchTableInfo: [{jumpVa: '0x401120', caseCount: 155, uniqueTargetCount: 155}],
    }),
    makeSynthFn({
      rva: '0x2100',
      va: '0x402100',
      rawBytesSha256: '4'.repeat(64),
      normalizedInsnSha256: '5'.repeat(64),
      cfgShapeSha256: '6'.repeat(64),
      callers: ['0x401100'],
    }),
    makeSynthFn({
      rva: '0x3100',
      va: '0x403100',
      rawBytesSha256: '0'.repeat(64),
      normalizedInsnSha256: '8'.repeat(64),
      cfgShapeSha256: '9'.repeat(64),
      callers: ['0x401100'],
    }),
    makeSynthFn({
      rva: '0x4100',
      va: '0x404100',
      rawBytesSha256: '1'.repeat(64),
      normalizedInsnSha256: '0'.repeat(64),
      cfgShapeSha256: 'c'.repeat(64),
      semanticConstants: [100, 250], // constant changed 200 -> 250!
      callers: ['0x401100'],
    }),
  ]);

  const anchorsA = discoverAnchors(invA);
  const anchorsB = discoverAnchors(invB);
  assert.equal(anchorsA['dispatcher.global'].va, '0x401000');
  assert.equal(anchorsB['dispatcher.global'].va, '0x401100');

  const reachA = computeReachability(invA, anchorsA);
  const reachB = computeReachability(invB, anchorsB);
  assert.equal(reachA.isLowerBound, true);
  // Stops at CRT boundary 0x405000; never reaches 0x406000
  assert.equal(reachA.reachableCount, 4);
  assert.equal(reachA.boundaryStoppedCounts.crt_stl, 1);
  assert.equal(reachA.indirectCallFrontierCount, 1);
  assert.equal(reachA.indirectCallSiteCount, 1);

  const pair = matchPair(invA, anchorsA, reachA, invB, anchorsB, reachB);
  const byFrom = new Map(pair.matches.filter((m) => m.fromVa).map((m) => [m.fromVa, m]));
  assert.equal(byFrom.get('0x401000').changeClass, 'modified');
  assert.equal(byFrom.get('0x401000').evidenceTier, 'structural_correspondence');
  assert.equal(byFrom.get('0x402000').changeClass, 'identical');
  assert.equal(byFrom.get('0x402000').evidenceTier, 'exact_binary_identity');
  assert.equal(byFrom.get('0x403000').changeClass, 'recompiled');
  assert.equal(byFrom.get('0x403000').evidenceTier, 'probable_semantic_equivalence');
  // Constant change MUST produce modified + structural_correspondence, never recompiled!
  assert.equal(byFrom.get('0x404000').changeClass, 'modified');
  assert.equal(byFrom.get('0x404000').evidenceTier, 'structural_correspondence');
  assert.deepEqual(byFrom.get('0x404000').diff.addedConstants, [250]);
  assert.deepEqual(byFrom.get('0x404000').diff.removedConstants, [200]);

  assert.equal(
    validateMatchMap({
      schema: 'siglus-cross-version-map/v1',
      revisions: [invA.binary, invB.binary],
      anchors: {'rev-a': anchorsA, 'rev-b': anchorsB},
      reachability: {'rev-a': reachA, 'rev-b': reachB},
      pairs: [pair],
    }).valid,
    true,
  );
});

test('Phase 2 explicitly flags packed binaries without fabricating matches', () => {
  const packed = makeSynthInventory('packed-rev', '1.1.80.7', [makeSynthFn()], 'packed-pe');
  const unpacked = makeSynthInventory('unpacked-rev', '1.1.80.8', [makeSynthFn()], 'direct-pe');
  const aP = discoverAnchors(packed);
  const rP = computeReachability(packed, aP);
  assert.equal(aP['dispatcher.global'].status, 'packed_binary_blocker');
  assert.equal(rP.packedBlocker, true);
  assert.equal(rP.reachableCount, 0);
  const pair = matchPair(packed, aP, rP, unpacked, discoverAnchors(unpacked), computeReachability(unpacked, discoverAnchors(unpacked)));
  assert.equal(pair.blockedByPackedBinary, true);
  assert.deepEqual(pair.matches, []);
});

test('Phase 3 ledger rejects unpinned statically_verified claims and detects staleness on TS, dependency, or binary changes', () => {
  const baseStatus = {
    discovered: true,
    cross_version_matched: true,
    understood: true,
    implemented: true,
    statically_verified: true,
    unit_tested: true,
    interaction_tested: false,
    mutation_tested: false,
    browser_verified: false,
  };

  // Unpinned statically_verified MUST be rejected
  const unpinnedLedger = {
    schema: LEDGER_SCHEMA,
    generatedAt: '2026-11-27T00:00:00Z',
    binaries: {anemoi: {analyzedSha256: H_A}},
    sourcePins: {'src/engines/siglus/player.ts': H_B},
    entries: [
      {
        id: 'cmd:64.51',
        kind: 'command',
        status: {...baseStatus},
        stale: false,
        staleReasons: [],
        tsLinks: [{file: 'src/engines/siglus/player.ts'}],
        testLinks: [],
        nativeEvidence: [],
      },
    ],
    unresolvedGaps: [],
    knownDiscrepancies: [],
  };
  assert.equal(validateVerificationLedger(unpinnedLedger).valid, false);

  // Pinned entry passes validation
  const pinnedEntry = {
    id: 'cmd:64.51',
    kind: 'command',
    status: {...baseStatus},
    stale: false,
    staleReasons: [],
    tsLinks: [{file: 'src/engines/siglus/player.ts'}],
    testLinks: [],
    nativeEvidence: [{binaryId: 'anemoi', va: '0x5631d0', rawBytesSha256: H_C}],
    verifiedSnapshot: {
      sourceHashes: {'src/engines/siglus/player.ts': H_B},
      dependencyHashes: {'src/engines/siglus/vm.ts': H_D},
      binaryHashes: {anemoi: H_A},
    },
  };
  const validLedger = {...unpinnedLedger, entries: [pinnedEntry]};
  assert.equal(validateVerificationLedger(validLedger).valid, true);

  // Fresh check: not stale
  assert.deepEqual(
    evaluateStaleness(
      pinnedEntry,
      {'src/engines/siglus/player.ts': H_B, 'src/engines/siglus/vm.ts': H_D},
      {anemoi: {analyzedSha256: H_A}},
    ),
    {stale: false, staleReasons: []},
  );

  // Source TS edit -> stale!
  const srcStale = evaluateStaleness(
    pinnedEntry,
    {'src/engines/siglus/player.ts': '9'.repeat(64), 'src/engines/siglus/vm.ts': H_D},
    {anemoi: {analyzedSha256: H_A}},
  );
  assert.equal(srcStale.stale, true);
  assert.ok(srcStale.staleReasons[0].startsWith('source-changed:src/engines/siglus/player.ts'));

  // Dependency edit -> stale!
  const depStale = evaluateStaleness(
    pinnedEntry,
    {'src/engines/siglus/player.ts': H_B, 'src/engines/siglus/vm.ts': '8'.repeat(64)},
    {anemoi: {analyzedSha256: H_A}},
  );
  assert.equal(depStale.stale, true);
  assert.ok(depStale.staleReasons[0].startsWith('dependency-changed:src/engines/siglus/vm.ts'));

  // Binary identity change -> stale!
  const binStale = evaluateStaleness(
    pinnedEntry,
    {'src/engines/siglus/player.ts': H_B, 'src/engines/siglus/vm.ts': H_D},
    {anemoi: {analyzedSha256: '7'.repeat(64)}},
  );
  assert.equal(binStale.stale, true);
  assert.ok(binStale.staleReasons[0].startsWith('binary-changed:anemoi'));

  // Stale entry CANNOT remain statically_verified=true
  const illegalStale = {
    ...validLedger,
    entries: [{...pinnedEntry, stale: true, staleReasons: ['source-changed:src/engines/siglus/player.ts']}],
  };
  assert.equal(validateVerificationLedger(illegalStale).valid, false);

  // checkLedger catches dangling TS reference & stale uninvalidated file on disk
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'siglus-ledger-test-'));
  try {
    const tmpPath = path.join(tmpDir, 'ledger.json');
    fs.writeFileSync(
      tmpPath,
      JSON.stringify({
        ...validLedger,
        entries: [{...pinnedEntry, tsLinks: [{file: 'src/engines/siglus/does-not-exist.ts'}]}],
      }),
    );
    const res = checkLedger(tmpPath);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.includes('Dangling tsLink')));
  } finally {
    fs.rmSync(tmpDir, {recursive: true, force: true});
  }
});

test('Phase 4 mutation runner classifies syntax/compilation failures as invalid, never killed', () => {
  const res = runSingleMutant(
    {
      id: 'synth.compile-error',
      file: 'src/engines/siglus/wipe.ts',
      target: 'export function wipeSoftness(option: number): number {',
      replacement: 'export function wipeSoftness(option: number): number { {{{ BROKEN SYNTAX',
    },
    os.tmpdir(),
  );
  assert.equal(res.status, 'invalid');
  assert.match(res.reason, /Compilation error/);
});

test('Phase 3 region-scoped staleness invalidates only the edited handler region and validates verificationDepth/classification', () => {
  const srcV1 = '// regionA\nfunction a() { return 1; }\n// endA\n// regionB\nfunction b() { return 2; }\n// endB\n';
  const srcV2 = '// regionA\nfunction a() { return 999; }\n// endA\n// regionB\nfunction b() { return 2; }\n// endB\n';
  const shaA = hashSourceRegion(srcV1, '// regionA', '// endA');
  const shaB = hashSourceRegion(srcV1, '// regionB', '// endB');
  assert.ok(shaA && shaB && shaA !== shaB);

  const entryA = {
    verifiedSnapshot: {sourceRegions: [{file: 'mock.ts', startMarker: '// regionA', endMarker: '// endA', sha256: shaA}]},
  };
  const entryB = {
    verifiedSnapshot: {sourceRegions: [{file: 'mock.ts', startMarker: '// regionB', endMarker: '// endB', sha256: shaB}]},
  };
  assert.equal(evaluateStaleness(entryA, {}, {}, {'mock.ts': srcV1}).stale, false);
  assert.equal(evaluateStaleness(entryB, {}, {}, {'mock.ts': srcV1}).stale, false);
  // Editing regionA invalidates ONLY entryA, leaving entryB fresh!
  assert.equal(evaluateStaleness(entryA, {}, {}, {'mock.ts': srcV2}).stale, true);
  assert.equal(evaluateStaleness(entryB, {}, {}, {'mock.ts': srcV2}).stale, false);
});

test('CFG Scene.pck scanner yields exact paths for nested expressions, reference args, and CD_TEXT without phantom/truncated artifacts', () => {
  const w32 = (v) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff];
  const pushInt = (v) => [2, ...w32(10), ...w32(v)];
  const pushStr = (idx) => [2, ...w32(20), ...w32(idx)];
  // Build bytecode representing:
  //   1) CD_TEXT("hello", readFlag=0) -> must pop string so it doesn't corrupt stack
  //   2) math.linear(39.9)( front.object[0].get_size_x(38.2.-1.0.24), 0, 100, 0, 255 )
  //      Nested inner command as arg0 of outer command!
  //   3) syscom.get_save_value(63.183)( 0, ref(F = 29), 0, 3 )
  //      Reference argument (form=11) pushed with its own ELM_POINT!
  //   4) front.object[2].child[1].x (prop 38.2.-1.2.93.-1.1.3) = 42
  const code = new Uint8Array([
    // 1. CD_TEXT
    ...pushStr(0),
    49, ...w32(0),
    // 2. Outer ELM_POINT + path [39, 9]
    8, ...pushInt(39), ...pushInt(9),
    //    arg0 = inner call 38.2.-1.0.24() returning int (retForm=10)
    8, ...pushInt(38), ...pushInt(2), ...pushInt(-1), ...pushInt(0), ...pushInt(24),
    48, ...w32(0), ...w32(0), ...w32(0), ...w32(10),
    //    arg1..arg4 = 0, 100, 0, 255
    ...pushInt(0), ...pushInt(100), ...pushInt(0), ...pushInt(255),
    //    outer CD_COMMAND 39.9 with 5 scalar args, retForm=0
    48, ...w32(0), ...w32(5), ...w32(10), ...w32(10), ...w32(10), ...w32(10), ...w32(10), ...w32(0), ...w32(0),
    // 3. syscom.get_save_value(0, ref(29), 0, 3): outer ELM_POINT + [63, 183], then args
    8, ...pushInt(63), ...pushInt(183),
    ...pushInt(0),
    8, ...pushInt(29),
    ...pushInt(0), ...pushInt(3),
    //    args table is reversed on stack (top-down): scalar(10), scalar(10), ref(11), scalar(10)
    48, ...w32(0), ...w32(4), ...w32(10), ...w32(10), ...w32(11), ...w32(10), ...w32(0), ...w32(0),
    // 4. Property write 38.2.-1.2.93.-1.1.3 = 42
    8, ...pushInt(38), ...pushInt(2), ...pushInt(-1), ...pushInt(2), ...pushInt(93), ...pushInt(-1), ...pushInt(1), ...pushInt(3),
    ...pushInt(42),
    32, ...w32(10), ...w32(10), ...w32(1),
    // CD_RETURN(0)
    21, ...w32(0),
  ]);
  const syntheticPack = {
    sceneNames: ['test_scene'],
    commandScenes: [],
    scene: () => ({code, entries: [0], commands: [], labels: [0]}),
  };
  const {commandPaths, propertyPaths} = scanScenePackPaths(syntheticPack);
  assert.deepEqual([...commandPaths.keys()].sort(), [
    '38.2.-1.*.24',
    '39.9',
    '63.183',
  ]);
  assert.deepEqual([...propertyPaths.keys()].sort(), [
    '38.2.-1.*.93.-1.*.3',
  ]);
});

test('Accurate dispatch-coverage resolver distinguishes implemented non-case handlers from platform_boundary and unimplemented paths', () => {
  const sourceText = {
    'src/engines/siglus/player.ts': fs.readFileSync(path.join(import.meta.dirname, '../src/engines/siglus/player.ts'), 'utf8'),
    'src/engines/siglus/vm.ts': fs.readFileSync(path.join(import.meta.dirname, '../src/engines/siglus/vm.ts'), 'utf8'),
  };
  assert.equal(resolveDispatchImplemented('command', '39.22', sourceText).implemented, true);
  assert.equal(resolveDispatchImplemented('property', '31.6.-1.*', sourceText).implemented, true);
  assert.equal(resolveDispatchImplemented('command', '63.121', sourceText).implemented, true);
  assert.equal(resolveDispatchImplemented('command', '38.2.-1.*.93.-1.*.38', sourceText).implemented, true);
  assert.equal(resolveDispatchImplemented('command', '83.1.-1.*.2', sourceText).implemented, true);
  assert.equal(
    resolveDispatchImplemented('command', '65.13.89', sourceText).handler,
    'src/engines/siglus/command-router.ts#siglusDispatchCommand',
  );
  assert.equal(resolveDispatchImplemented('command', '65.13.96', sourceText).implemented, false);
  // OS-only platform_boundary stubs and nonexistent opcodes MUST return implemented=false
  assert.equal(resolveDispatchImplemented('command', '46.10', sourceText).implemented, false);
  assert.equal(resolveDispatchImplemented('command', '92.7', sourceText).implemented, false);
  assert.equal(resolveDispatchImplemented('command', '39.99', sourceText).implemented, false);
});

test('Ledger links nested stages and global aliases to their actual owners', () => {
  assert.equal(resolveAnchorForPath('49.-1.*.2.-1.*.38').anchor, 'dispatcher.object');
  assert.equal(resolveAnchorForPath('65.1.6.-1.*.2').anchor, 'dispatcher.group');
  assert.equal(resolveAnchorForPath('65.-1.*.1.2.-1.*.56').name, 'excall.stage.object');
  assert.equal(resolveAnchorForPath('65.13.99').anchor, 'dispatcher.excall');
  assert.equal(resolveAnchorForPath('151').name, 'pen_offset');
  assert.equal(resolveAnchorForPath('79.2').anchor, 'runtime.frame_action');
  assert.equal(resolveAnchorForPath('135.-1.*.1').anchor, 'dispatcher.mask');
});

test('Wrapper pins cannot hide unpinned handlers, dependencies or binary identities', () => {
  const entry = {
    tsLinks: [{file: 'wrapper.ts'}],
    handlerLink: 'src/owner.ts#run',
    dependencyFiles: ['shared.ts'],
    nativeEvidence: [{binaryId: 'anemoi'}],
    verifiedSnapshot: {sourceHashes: {'wrapper.ts': H_A}, binaryHashes: {}},
  };
  const pins = {'wrapper.ts': H_A, 'src/owner.ts': H_B, 'shared.ts': H_C};
  const binaries = {anemoi: {analyzedSha256: H_D}};
  const check = () => evaluateStaleness(entry, pins, binaries).staleReasons;
  assert.deepEqual(check(), [
    'unpinned-handler:src/owner.ts',
    'unpinned-dependency:shared.ts',
    'unpinned-binary:anemoi',
  ]);
  entry.verifiedSnapshot.sourceHashes['src/owner.ts'] = H_B;
  entry.verifiedSnapshot.dependencyHashes = {'shared.ts': H_C};
  entry.verifiedSnapshot.binaryHashes.anemoi = H_D;
  assert.deepEqual(check(), []);
  pins['src/owner.ts'] = H_A;
  assert.match(check()[0], /^source-changed:src\/owner\.ts/);
  delete entry.verifiedSnapshot;
  assert.deepEqual(check(), ['missing-snapshot']);
  assert.equal(evaluateStaleness({nativeEvidence: []}, {}, {}).stale, false);
});

test('Native evidence hashes only mapped function ranges and rejects incomplete bodies', () => {
  const image = {
    imageBase: 0x400000n,
    bytes: Buffer.from([0, 1, 2, 3, 4, 5]),
    fileOffset: (rva) => rva + 1,
  };
  const fn = {
    va: '0x400000',
    byteLength: 3,
    bodyRanges: [
      {start: '0x400000', end: '0x400001', byteLength: 2},
      {start: '0x400004', end: '0x400004', byteLength: 1},
    ],
  };
  const expected = createHash('sha256').update(Buffer.from([1, 2, 5])).digest('hex');
  assert.equal(hashFunctionBody(image, fn), expected);
  image.bytes[3] = 0;
  assert.equal(hashFunctionBody(image, fn), expected);
  image.bytes[5] = 0;
  assert.notEqual(hashFunctionBody(image, fn), expected);
  assert.throws(() => hashFunctionBody(image, {...fn, byteLength: 4}), /Incomplete function body/);
  const records = [
    {
      entryId: 'test',
      nativeEvidence: [{binaryId: 'anemoi'}],
      verifiedSnapshot: {binaryHashes: {anemoi: H_B}},
    },
  ];
  const corpus = {binaries: [{id: 'anemoi', analyzedSha256: H_A}]};
  assert.throws(() => verifyNativeEvidence(records, corpus, ''), /Wrong binary pin/);
});

test('Slice 22 relink: dispatch resolver credits slices 17-21 extracted owners', () => {
  const sourceText = {
    'src/engines/siglus/player.ts': fs.readFileSync(
      path.join(import.meta.dirname, '../src/engines/siglus/player.ts'),
      'utf8',
    ),
    'src/engines/siglus/vm.ts': fs.readFileSync(
      path.join(import.meta.dirname, '../src/engines/siglus/vm.ts'),
      'utf8',
    ),
  };

  // disp (6) renders through scene-runner.ts and savepoint (36) captures
  // through save-restore.ts; player.ts keeps only delegating wrappers.
  const disp = resolveDispatchImplemented('command', '6', sourceText);
  assert.equal(disp.implemented, true);
  assert.equal(disp.handler, 'src/engines/siglus/scene-runner.ts#siglusRenderObjects');
  const savepoint = resolveDispatchImplemented('command', '36', sourceText);
  assert.equal(savepoint.implemented, true);
  assert.equal(savepoint.handler, 'src/engines/siglus/save-restore.ts#siglusCaptureSave');

  const tsFiles = (p) => resolveAnchorForPath(p).ts;
  assert.ok(tsFiles('6').includes('src/engines/siglus/scene-runner.ts'));
  assert.ok(tsFiles('36').includes('src/engines/siglus/save-restore.ts'));
  assert.ok(tsFiles('84').includes('src/engines/siglus/scene-runner.ts'));
  assert.ok(tsFiles('41').includes('src/engines/siglus/display-stage.ts'));
  const objectTs = tsFiles('37.2.-1.*.38');
  assert.ok(objectTs.includes('src/engines/siglus/object-create-commands.ts'));
  assert.ok(objectTs.includes('src/engines/siglus/object-event-commands.ts'));
  assert.ok(objectTs.includes('src/engines/siglus/display-stage.ts'));
  assert.ok(tsFiles('37.4.-1.*').includes('src/engines/siglus/display-stage.ts'));
  const groupTs = tsFiles('38.6.-1.*.2');
  assert.ok(groupTs.includes('src/engines/siglus/display-input.ts'));
  assert.ok(groupTs.includes('src/engines/siglus/display-stage.ts'));
});

test('Slice 22 relink: contract-audit verify patterns match the extracted pcmch/end-game handlers', () => {
  // Native 1.1.141.3: pcmch play scan `cmp eax, 0xb` at 0x5645b9 (table
  // 0x564d94) and ready scan at 0x5648d9; syscom end_game case at 0x56a882
  // calls leaf 0x66caa0. The audit must verify the handlers as they exist
  // in audio-dispatch.ts/syscom-commands.ts, not stale pre-extraction text.
  const repoRoot = path.resolve(import.meta.dirname, '..');
  const auditText = fs.readFileSync(path.join(repoRoot, 'tools/siglus-contract-audit.mjs'), 'utf8');
  const audioText = fs.readFileSync(
    path.join(repoRoot, 'src/engines/siglus/audio-dispatch.ts'),
    'utf8',
  );
  const syscomText = fs.readFileSync(
    path.join(repoRoot, 'src/engines/siglus/syscom-commands.ts'),
    'utf8',
  );
  assert.ok(auditText.includes('0x5645b9 play'));
  assert.ok(auditText.includes('0x5648d9 ready'));
  assert.ok(audioText.includes('0x5645b9 play / 0x5648d9 ready'));
  for (const read of ['namedNumber(0)', 'namedNumber(6)', 'namedNumber(8)', 'namedNumber(11)']) {
    assert.ok(audioText.includes(read), `pcmch handler must read ${read}`);
  }
  assert.ok(audioText.includes('namedValue(10)'));
  assert.match(syscomText, /member === 242[\s\S]{0,1200}disposeOf\(state\)/);
  assert.ok(auditText.includes('disposeOf\\(state\\)'));
});

test('Slice 22 relink: committed ledger is fresh against current evidence (Stale=0)', () => {
  const res = checkLedger(undefined, {strictStale: true});
  assert.equal(res.staleCount, 0, `stale entries: ${JSON.stringify(res.staleEntries.slice(0, 3))}`);
  assert.deepEqual(res.errors, []);
  assert.equal(res.valid, true);

  // Relink preservation invariants: native binary pins still match the
  // corpus analyzed hashes, and sourceReviewedAt never predates verifiedAt.
  const repoRoot = path.resolve(import.meta.dirname, '..');
  const corpus = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'tools/siglus-inventory/corpus.json'), 'utf8'),
  );
  const analyzed = new Map(corpus.binaries.map((b) => [b.id, b.analyzedSha256]));
  const evidence = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'docs/siglus/verified-evidence.json'), 'utf8'),
  );
  assert.ok(evidence.records.length > 0);
  for (const record of evidence.records) {
    const snap = record.verifiedSnapshot;
    assert.ok(snap.verifiedAt, `${record.entryId} must keep its original verifiedAt`);
    assert.ok(
      snap.sourceReviewedAt >= snap.verifiedAt,
      `${record.entryId} sourceReviewedAt must not predate verifiedAt`,
    );
    for (const [binaryId, pin] of Object.entries(snap.binaryHashes ?? {})) {
      assert.equal(pin, analyzed.get(binaryId), `${record.entryId} binary pin for ${binaryId}`);
    }
  }
});

test('Phase 3 accurate attribution: concrete test paths credit only entries actually exercised', () => {
  const evidenceOf = (text) => extractTestEvidencePaths(text);
  const repoRoot = path.resolve(import.meta.dirname, '..');
  const readTest = (name) => fs.readFileSync(path.join(repoRoot, 'tests', name), 'utf8');

  // Bracket path with a concrete array index matches the wildcard ledger entry.
  const bracket = evidenceOf('siglusProperty(state, [37, 2, -1, 5, 145], 1);');
  assert.ok(bracket.has('37.2.-1.5.145'));
  assert.equal(testEvidenceMatchesPath('37.2.-1.5.145', '37.2.-1.*.145'), true);
  assert.equal(testEvidenceMatchesPath('37.2.-1.5.145', '37.2.-1.*.23'), false);

  // Dispatcher handler called with a literal member (chrkoe subset only).
  const chrkoe = evidenceOf(
    'executeSiglusChrkoeCommand(state, 187, [2]); executeSiglusChrkoeCommand(state, 999, []);',
  );
  assert.ok(chrkoe.has('63.187'));
  assert.equal(chrkoe.has('63.999'), false);

  // File-local helper template instantiated with a literal tail array.
  const helper = evidenceOf(
    'const FRONT = 38;\n' +
      'const cmd = (tail, ...args) => siglusObjectCommand(state, {path: [FRONT, 2, -1, 1, ...tail], args, named: []});\n' +
      'cmd([93, -1, 0, 24]);\n',
  );
  assert.ok(helper.has('38.2.-1.1.93.-1.0.24'), [...helper].join(','));

  // Loop-bound members (flat list and destructured rows) reach the handler.
  const loopList = evidenceOf(
    'const cmd = (state, member, ...args) => siglusSyscomCommand(state, member, {path: [63, member], args, named: []});\n' +
      'for (const member of [46, 51]) { await cmd(state, member, 1); }\n',
  );
  assert.ok(loopList.has('63.46') && loopList.has('63.51'), [...loopList].join(','));
  const loopRows = evidenceOf(
    'const cmd = (state, member, ...args) => siglusSyscomCommand(state, member, {path: [63, member], args, named: []});\n' +
      "for (const [kind, set, get] of [['BGM', 21, 42], ['KOE', 26, 43]]) { await cmd(state, set, 300); await cmd(state, get, 0); }\n",
  );
  for (const p of ['63.21', '63.26', '63.42', '63.43']) assert.ok(loopRows.has(p), p);

  // Dotted paths in quoted test titles and explicit cmd: ledger ids.
  const dotted = evidenceOf(
    "test('bgm 42.10 pause defaults to 100ms', () => {});\n// cmd:65.-1.*.1.2.-1.*.55 stage object order\n",
  );
  assert.ok(dotted.has('42.10'));
  assert.ok(dotted.has('65.-1.*.1.2.-1.*.55'));

  // Negative cases: unresolved variables, handler import without a call,
  // and single-int argument arrays must earn no credit.
  assert.equal(evidenceOf('siglusProperty(state, [root, 2, -1, id, property], v);').size, 0);
  assert.equal(
    [...evidenceOf("import {siglusSyscomCommand} from 'x.js'; const f = siglusSyscomCommand;")].some(
      (p) => p.startsWith('63.'),
    ),
    false,
  );
  assert.equal(evidenceOf('const a = [1]; foo([2]);').has('1'), false);

  // Real suites named in the coverage audit: the high-call file exercises
  // syscom 63.187/63.242 and the stage-object mask property; the syscom
  // contracts file exercises member 46 through its cmd() helper loops.
  const highCall = evidenceOf(readTest('siglus-high-call-coverage.test.mjs'));
  assert.ok(highCall.has('63.187'), '63.187');
  assert.ok([...highCall].some((p) => testEvidenceMatchesPath(p, '37.2.-1.*.145')));
  const syscomConfig = evidenceOf(readTest('siglus-contracts-syscom-config.test.mjs'));
  assert.ok(syscomConfig.has('63.46'), '63.46');

  // Killed mutants credit the paths in their description/killedBy text;
  // surviving mutants credit nothing, and catalog dispatch guards credit
  // their enclosing handler's root only when the mutant was killed.
  const byPath = extractKilledMutantPaths(
    [
      {
        id: 'm.killed-dotted',
        status: 'killed',
        description: 'bgm 42.10 pause defaults',
        killedBy: '✖ bgm 42.10 pause defaults (0.814792ms)',
      },
      {
        id: 'm.surviving',
        status: 'surviving',
        description: 'script 64.52 stores cursor',
        killedBy: '✖ script 64.52 stores (1ms)',
      },
      {id: 'm.killed-catalog', status: 'killed', description: 'end game', killedBy: ''},
      {id: 'm.notkilled-catalog', status: 'surviving', description: '', killedBy: ''},
    ],
    [
      {
        id: 'm.killed-catalog',
        file: 'src/engines/siglus/syscom-commands.ts',
        target: 'if (member === 242) { endGame(); }',
      },
      {
        id: 'm.notkilled-catalog',
        file: 'src/engines/siglus/syscom-commands.ts',
        target: 'if (member === 242) { endGame(); }',
      },
    ],
    {
      'src/engines/siglus/syscom-commands.ts':
        'export async function siglusSyscomCommand(state, member, command) { if (member === 242) { endGame(); } }',
    },
  );
  assert.deepEqual([...(byPath.get('42.10') ?? [])], ['m.killed-dotted']);
  assert.equal(byPath.has('64.52'), false);
  assert.deepEqual([...(byPath.get('63.242') ?? [])], ['m.killed-catalog']);
  assert.equal(byPath.has('0.814792'), false);

  // Real mutation report: dotted killedBy paths land on ledger entries.
  const report = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'docs/siglus/mutation-report.json'), 'utf8'),
  );
  const realByPath = extractKilledMutantPaths(report.results, [], {});
  assert.ok(realByPath.get('42.10')?.has('sweep.bgm-pause-default-fade'));
  assert.ok(MUTATION_CATALOG.length > 0);
});
