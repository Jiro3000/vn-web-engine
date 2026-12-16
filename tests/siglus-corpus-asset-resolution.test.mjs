import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {SiglusVm} from '../dist/engines/siglus/vm.js';
import {
  siglusGraphicCutCount,
  siglusObjectGraphic,
  siglusResource,
  siglusSetG00Buffer,
} from '../dist/engines/siglus/display-graphics.js';
import {readSiglusBgmTable} from '../dist/engines/siglus/audio.js';
import {decodeG00} from '../dist/formats/siglus/g00.js';
import {isCompositeGraphic} from '../dist/engines/siglus/text-layout.js';
import {resolveGameDataDir} from '../tools/siglus-corpus-sweep.mjs';

// Phase 9 slice "10-cross-corpus-missing-assets-and-anomalies-audit".
//
// The unified sweep (`tools/siglus-corpus-sweep.mjs --game=all --scenes
// --choices --excall --assets --webgl-snapshots`, 8 games / 2,270 scenes,
// 22,858 G00 files fully decoded, zero asset-decoder failures) reported
// exactly two hard failures, both the same anemoi gallery fault, plus
// bounded missing-asset references that classify as retail-absent (see
// docs/siglus/corpus-sweep-report.md for the per-game audit):
//
//   * REAL BUG (fixed in vm.ts): anemoi `__sys_extra_character` ->
//     `__ui_thumbnail_list:320` threw `Unsupported Siglus command
//     83.2097152006.6`. Script line 319 stores int 0 into a form-20
//     (string) call-local, line 320 calls member 6 (str.cnt) on it. The
//     port dispatched string commands by the stored JS scalar type, so
//     the int-stored receiver fell through to the command router.
//     Native slot dispatcher 0x680060 reads the slot form dword
//     ([ecx+4] at 0x68008d) and routes form 0x14 to the string
//     dispatcher 0x55e150 (cmp at 0x6800dd, call at 0x6800ec) regardless
//     of the last stored scalar. The VM now mirrors that.
//   * Asset resolution: a static literal audit of every Scene.pck string
//     in all 8 games found zero names that resolve under backslash /
//     `g00/`-prefix / `.g00`-suffix normalization but not under the
//     engine rules, and zero runtime missing-audio references. Every
//     remaining missing graphic is a bare-entry runtime-built short
//     costume name (angel-beats), the shared-table `ny_effects` dev
//     graphics, direct-entry `bs*_1_` composites, or a sample-scene
//     name — all genuinely unshipped, all blanked by native through
//     the empty-album path below. No directory-prefix, case-folding,
//     composite-layer, or decoder bug exists in the corpus data.
//
// Native VAs are 1.1.141.3 (anemoi SiglusEngine.exe, SHA-256 pinned,
// read with /usr/bin/objdump -d --x86-asm-syntax=intel); nothing is
// selected by game name.

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const anemoiBinary = corpus.binaries.find((b) => b.id === 'anemoi');
const anemoiExe = process.env.SIGLUS_ANEMOI_EXE ?? anemoiBinary.exePath;
const anemoiOptional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(anemoiExe);

function openAnemoi() {
  const bytes = fs.readFileSync(anemoiExe);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), anemoiBinary.analyzedSha256);
  const image = PeImage.parse(bytes);
  assert.equal(image.imageBase, 0x400000n);
  const off = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
  const u32 = (va) => bytes.readUInt32LE(off(va, 4));
  const bytesAt = (va, n) => [...bytes.subarray(off(va, n), off(va, n) + n)];
  const callTarget = (at) => at + 5 + (u32(at + 1) | 0);
  const wideStringAt = (va) => {
    const start = off(va, 2);
    let end = start;
    while (bytes.readUInt16LE(end) !== 0) end += 2;
    return bytes.toString('utf16le', start, end);
  };
  return {bytesAt, callTarget, u32, wideStringAt};
}

test(
  'PE pins: album loader 0x636220, g00 prefix push, slot form dispatch 0x680060',
  {skip: anemoiOptional},
  () => {
    const {bytesAt, callTarget, wideStringAt} = openAnemoi();
    // Album loader 0x636220: lookup call 0x635b60 at 0x63633f, success-byte
    // test at 0x636347, empty-album store `mov [esi],0` at 0x6363a0.
    assert.equal(callTarget(0x63633f), 0x635b60, 'album lookup call');
    assert.deepEqual(bytesAt(0x636347, 2), [0x84, 0xc0], 'test al,al');
    assert.deepEqual(bytesAt(0x6363a0, 6), [0xc7, 0x06, 0, 0, 0, 0], 'empty album');
    // Lookup leaf parses the composite spec via 0x6bc150 at 0x635bd0.
    assert.equal(callTarget(0x635bd0), 0x6bc150, 'composite spec parse');
    // Shared resource loader 0x637c00 pushes the 'g00' wide string
    // (0xa6ddcc) at 0x637c56 and calls the album loader at 0x637c99.
    assert.deepEqual(bytesAt(0x637c56, 5), [0x68, 0xcc, 0xdd, 0xa6, 0x00], 'push "g00"');
    assert.equal(wideStringAt(0xa6ddcc), 'g00', 'g00 wide string');
    assert.equal(callTarget(0x637c99), 0x636220, 'shared resource -> album loader');
    // Slot dispatcher 0x680060: form dword [ecx+4] at 0x68008d, string
    // form cmp 0x14 at 0x6800dd, string dispatcher call at 0x6800ec.
    assert.deepEqual(bytesAt(0x68008d, 3), [0x8b, 0x41, 0x04], 'mov eax,[ecx+4]');
    assert.deepEqual(bytesAt(0x6800dd, 3), [0x83, 0xf8, 0x14], 'cmp eax,0x14');
    assert.equal(callTarget(0x6800ec), 0x55e150, 'string slot dispatcher');
    // String dispatcher member 6 (cnt) cmp at 0x55e249.
    assert.deepEqual(bytesAt(0x55e249, 3), [0x83, 0xf8, 0x06], 'member 6 cmp');
    // G00 file-set leaf stores header u16 dims unchecked.
    assert.deepEqual(bytesAt(0x6f13a3, 3), [0x0f, 0xb7, 0x0f], 'movzx width');
    assert.deepEqual(bytesAt(0x6f13a9, 4), [0x0f, 0xb7, 0x47, 0x02], 'movzx height');
  },
);

// ---------------------------------------------------------------------------
// VM form-20 receiver dispatch regression (the anemoi gallery fault).
// Bytecode helpers mirror tests/siglus-label-call.test.mjs.
// ---------------------------------------------------------------------------

const word = (value) => [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, value >>> 24];
const push = (form, value) => [2, ...word(form), ...word(value)];
const int = (value) => push(10, value);
const str = (index) => push(20, index);
const args = (...forms) => [...word(forms.length), ...forms.toReversed().flatMap(word)];
const slot0 = (125 << 24) | 0;

function form20Scene(assign, member, resultForm) {
  const code = [
    7,
    ...word(20),
    ...word(0), // declare form-20 (string) call-local #0
    // store the assigned scalar into [83, slot0] (opcode 32)
    8,
    ...int(83),
    ...int(slot0),
    ...assign.pushBytes,
    32,
    ...word(0),
    ...word(assign.form),
    ...word(0),
    // LHS path [25,-1,0] for the capture store; the member command
    // [83, slot0, member] then leaves its result on the stack above it
    // for the opcode-32 store into the global (observed via property).
    8,
    ...int(25),
    ...int(-1),
    ...int(0),
    8,
    ...int(83),
    ...int(slot0),
    ...int(member),
    48,
    ...word(0),
    ...word(0),
    ...word(0),
    ...word(10),
    32,
    ...word(0),
    ...word(resultForm),
    ...word(0),
    22,
  ];
  return {
    name: 'main',
    code: Uint8Array.from(code),
    strings: ['abc'],
    entries: [0],
    properties: [],
    commands: [],
    commandNames: [],
  };
}

async function runForm20Scene(assign, member, resultForm = 10) {
  const scene = form20Scene(assign, member, resultForm);
  const pack = {scene: () => scene, commandNames: [], commandScenes: [], sceneNames: ['main']};
  const captured = [];
  const vm = new SiglusVm(
    pack,
    {
      command(cmd) {
        if (cmd.path?.[0] === 83) return undefined; // router rejects root 83 like production
        return 0;
      },
      property(p, value) {
        if (value !== undefined && p[0] === 25) captured.push(value);
      },
      message() {},
      trace() {},
    },
    new AbortController().signal,
  );
  await vm.run('main');
  return captured;
}

test('VM: form-20 string local holding int 0 still dispatches str.cnt (native 0x680060)', async () => {
  const captured = await runForm20Scene({pushBytes: int(0), form: 10}, 6);
  assert.deepEqual(captured, [1], 'cnt of decimal-coerced "0"');
});

test('VM: form-20 string local holding a string dispatches string members', async () => {
  assert.deepEqual(await runForm20Scene({pushBytes: str(0), form: 20}, 6), [3], 'cnt("abc")');
  assert.deepEqual(
    await runForm20Scene({pushBytes: str(0), form: 20}, 0, 20),
    ['ABC'],
    'upper("abc")',
  );
});

// ---------------------------------------------------------------------------
// Asset-resolution synthetics (always on).
// ---------------------------------------------------------------------------

function makeState(overrides = {}) {
  return {
    signal: new AbortController().signal,
    files: new Map(),
    config: new Map(),
    width: 1920,
    height: 1080,
    ...overrides,
  };
}

const dummyFile = {size: 1, read: async () => Uint8Array.of(1)};

test('asset resolution: siglusResource case-folds names to g00/<lower>.g00', async () => {
  const state = makeState({
    files: new Map([['g00/bs2_kn0101.g00', dummyFile]]),
    readG00: async () => ({count: 4}),
  });
  assert.equal((await siglusResource(state, 'BS2_KN0101')).count, 4);
  assert.equal((await siglusResource(state, 'Bs2_Kn0101')).count, 4);
});

test('asset resolution: split ___NNN files use zero-padded pattern names', async () => {
  const calls = [];
  const state = makeState({
    files: new Map([
      ['g00/atlas.g00', dummyFile],
      ['g00/atlas___001.g00', dummyFile],
    ]),
    resource: async () => ({count: 4}),
    graphic: async (name, pattern = 0) => {
      calls.push([name, pattern]);
      return {name, pattern, width: 10, height: 10, x: 0, y: 0, centerX: 0, centerY: 0, image: {}};
    },
  });
  const got = await siglusObjectGraphic(state, 'atlas', 1);
  assert.deepEqual([got.name, got.pattern], ['atlas___001', 0]);
});

test('asset resolution: literal ___NNN file shadows embedded atlas cut', async () => {
  const calls = [];
  const state = makeState({
    files: new Map([
      ['g00/atlas.g00', dummyFile],
      ['g00/atlas___002.g00', dummyFile],
    ]),
    resource: async (name) => ({count: name === 'atlas' ? 8 : 1, name}),
    graphic: async (name, pattern = 0) => {
      calls.push([name, pattern]);
      return {name, pattern, width: 10, height: 10, x: 0, y: 0, centerX: 0, centerY: 0, image: {}};
    },
  });
  const got = await siglusObjectGraphic(state, 'atlas___002', 0);
  assert.deepEqual([got.name, got.pattern], ['atlas___002', 0]);
  assert.deepEqual(calls, [['atlas___002', 0]]);
});

test('asset resolution: composite layers clamp cuts, plain objects reject them', async () => {
  const state = makeState({
    resource: async () => ({count: 20}),
    graphic: async (name, pattern = 0) => ({
      name,
      pattern,
      width: 10,
      height: 10,
      x: 0,
      y: 0,
      centerX: 0,
      centerY: 0,
      image: {},
    }),
  });
  assert.equal((await siglusObjectGraphic(state, 'face', 99, true)).pattern, 19);
  assert.equal((await siglusObjectGraphic(state, 'face', -1, true)).pattern, 0);
  assert.equal(await siglusObjectGraphic(state, 'face', 99), undefined);
  assert.equal(await siglusObjectGraphic(state, 'face', -1), undefined);
});

test('asset resolution: missing graphics yield empty album results, never throws', async () => {
  const state = makeState();
  assert.equal(await siglusObjectGraphic(state, '_ny_ef01', 0), undefined);
  assert.equal(await siglusGraphicCutCount(state, '_ny_ef01'), 0);
  assert.equal(await siglusGraphicCutCount(state, ''), 0);
});

test('asset resolution: loose bmp/png at pattern 0 only, never shadow a g00', async () => {
  const seen = [];
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  Object.defineProperty(globalThis, 'createImageBitmap', {
    configurable: true,
    value: async (blob) => {
      seen.push(blob.type);
      return {width: 3, height: 2, close() {}};
    },
  });
  try {
    const looseState = makeState({
      files: new Map([['0008.bmp', {size: 2, read: async () => Uint8Array.of(1, 2)}]]),
    });
    const loose = await siglusObjectGraphic(looseState, '0008.bmp', 0);
    assert.deepEqual([loose.width, loose.height], [3, 2]);
    assert.deepEqual(seen, ['image/bmp']);
    assert.equal(await siglusObjectGraphic(looseState, '0008.bmp', 1), undefined);

    const shadowedCalls = [];
    const shadowed = makeState({
      files: new Map([
        ['0008.bmp', {size: 2, read: async () => Uint8Array.of(1, 2)}],
        ['g00/0008.bmp.g00', dummyFile],
      ]),
      resource: async (name) => ({count: 1, name}),
      graphic: async (name, pattern = 0) => {
        shadowedCalls.push([name, pattern]);
        return {name, pattern, width: 1, height: 1, x: 0, y: 0, centerX: 0, centerY: 0, image: {}};
      },
    });
    await siglusObjectGraphic(shadowed, '0008.bmp', 0);
    assert.deepEqual(shadowedCalls, [['0008.bmp', 0]]);
    assert.deepEqual(seen, ['image/bmp'], 'loose loader not consulted when g00 exists');
  } finally {
    if (previous) Object.defineProperty(globalThis, 'createImageBitmap', previous);
    else delete globalThis.createImageBitmap;
  }
});

test('asset resolution: G00BUF slot path is case-folded', async () => {
  const state = makeState({
    files: new Map([['g00/bg001_01.g00', dummyFile]]),
    readG00: async () => ({count: 1}),
  });
  await siglusSetG00Buffer(state, 0, 'BG001_01');
  assert.equal(state.g00Buffers.get(0).path, 'g00/bg001_01.g00');
});

test('asset resolution: composite detection by pipe or parenthesized spec', () => {
  assert.equal(isCompositeGraphic('a|b'), true);
  assert.equal(isCompositeGraphic('a(0,0)'), true);
  assert.equal(isCompositeGraphic('a(0, 0, +0)'), true);
  assert.equal(isCompositeGraphic('abc'), false);
});

test('asset resolution: BGM table keys are case-folded', () => {
  const table = readSiglusBgmTable(
    new Map([
      ['BGM.1', '"BGM01", 0'],
      ['BGM.2', '"Bgm02", 0'],
    ]),
  );
  assert.ok(table.has('bgm01'));
  assert.ok(table.has('bgm02'));
});

test('G00 decoder: type >= 4 loads as empty resource, type-2 negative count clamps to 0', () => {
  const type4 = decodeG00(Uint8Array.from([4, 16, 0, 16, 0, 0]));
  assert.equal(type4.count, 0);
  const negHeader = [2, 16, 0, 16, 0, 0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0, 0, 0, 0, 0];
  assert.equal(decodeG00(Uint8Array.from(negHeader)).count, 0);
});

// ---------------------------------------------------------------------------
// Optional corpus check: directory-prefix resolution (skips cleanly when
// the external volumes are unmounted).
// ---------------------------------------------------------------------------

const mountedDirs = corpus.binaries
  .map((b) => ({id: b.id, dir: resolveGameDataDir(b.gameDir)}))
  .filter((e) => e.dir !== null);

test(
  'corpus: every mounted game resolves a data dir with Scene.pck + Gameexe.dat',
  {skip: mountedDirs.length === 0},
  () => {
    assert.ok(mountedDirs.length >= 1);
    for (const {id, dir} of mountedDirs) {
      assert.ok(fs.existsSync(path.join(dir, 'Scene.pck')), `${id}: Scene.pck`);
      assert.ok(
        fs.existsSync(path.join(dir, 'Gameexe.dat')) ||
          fs.existsSync(path.join(dir, 'gameexe.dat')),
        `${id}: Gameexe.dat`,
      );
    }
  },
);
