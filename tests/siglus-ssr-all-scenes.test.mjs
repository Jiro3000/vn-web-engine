import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {BlobSource} from '../dist/core/source.js';
import {
  MissingSiglusSoundError,
  SiglusAudio,
  readSiglusBgmTable,
} from '../dist/engines/siglus/audio.js';
import {
  executeSiglusBgmCommand,
  recordSiglusBgmListened,
} from '../dist/engines/siglus/audio-dispatch.js';
import {
  siglusGraphicCutCount,
  siglusObjectGraphic,
} from '../dist/engines/siglus/display-graphics.js';
import {
  MissingSiglusImageError,
  siglusSetObjectMask,
} from '../dist/engines/siglus/display-masks.js';
import {parseSiglusCompositeSpec} from '../dist/engines/siglus/text-layout.js';
import {SiglusDbs} from '../dist/formats/siglus/dbs.js';

// Phase 9 slice "07-ssr-all-169-scenes-and-assets-sweep" regressions.
//
// The full-corpus sweep (`tools/siglus-corpus-sweep.mjs --game=ssr
// --scenes --choices --excall --assets --webgl-snapshots`) ran all 169
// scenes and shipped assets of Tsuki no Kanata de Aimashou
// SweetSummerRainbow (1.1.134.0): 117 story scenes (+16 alt-branch runs,
// 1,288,105 commands, 21,313 pages), 8 EXCALL scenes with no leaks,
// 24,125 WebGL snapshots (42,446 quads, 72,378 probes) with no NaN
// geometry, and 3,657 G00 files fully decoded. Deep re-runs at 250k
// commands, alt-branch picks 1-3, direct entry-0 runs of every scene and
// deep EXCALL runs confirm: zero runtime errors, zero unhandled
// commands/properties, zero stuck waits beyond input menus. The only
// warnings are shipped-data absences, diagnosed below — plus one real
// engine divergence the sweep data exposed:
//
//   * Awaited BGM ready/restore paths threw `Missing Siglus sound` for
//     tracks that are registered in Gameexe.dat but not shipped (SSR:
//     bgm101/103/104/105/106/108/111/113/114/115/118/134 — dead
//     `loop -1` entries inherited from the shared 1.1.134.0 template;
//     only bgm134 is referenced by any scene, solely the dev scene
//     `_000_test_kdm`, while live scenes play the shipped BGM134_SR).
//     Fire-and-forget `bgmStart` already swallowed the failure, but the
//     $bgm.ready dispatch form (member 16/17) and save-restore faults:
//     the native BGM branch-open leaf 0x611200 (1.1.141.3) reports a
//     missing file by returning false, and the play leaf 0x60dba0 tests
//     the result at 0x60dcab and jumps (`je`) to its cleanup tail
//     0x60dcf9 — no branch installed, no fault. readyBgm / restoreBgm /
//     prefetchSound now mirror that silence for missing sound files
//     (a dedicated MissingSiglusSoundError), and restore paths never
//     replay a stale prepared branch under a missing track's name.
//     The awaited `bgm()` rejection contract is unchanged.
//
// Diagnosis notes (not engine bugs, deliberately not coded around):
//   * `dat/BGM_LIST.dbs` is a shared template: rows 20/21/27-30 name
//     BGM37/BGM38/BGM53/BGM55/BGM91/BGM92 and row 41 names BGM100, none
//     of which are Gameexe BGM entries or shipped files. The music
//     room reaches them through the same tolerant play path; untabled
//     names are never recorded as listened (hasBgmTrack).
//   * The four `ny_effects` graphics (_ny_ef01_mask, _ny_ef01,
//     _ny_ef02, the CG_MR18_BASE|cg_mr18_face composite) are genuinely
//     absent from the shipped data — verified on disk in both this
//     title and the parent; native blanks/skips them and so does the
//     port (missing G00 -> undefined graphic, missing layer -> no
//     composite, missing mask -> slot retained without a graphic).
//   * Direct entry-0 runs of `_00bup`/`_00bupsub` recurse to the call
//     stack limit at `_00bupsub:35`: it re-dispatches on the shared
//     user property its caller (`_00bup`) sets, which a bare entry-0
//     run never sets — native recurses identically.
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

const ssrBinary = corpus.binaries.find((b) => b.id === 'ssr');
const ssrDir = ssrBinary.gameDir;
const ssrOptional = !fs.existsSync(path.join(ssrDir, 'Scene.pck'));

function openAnemoi() {
  const bytes = fs.readFileSync(anemoiExe);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), anemoiBinary.analyzedSha256);
  const image = PeImage.parse(bytes);
  assert.equal(image.imageBase, 0x400000n);
  const off = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
  const u32 = (va) => bytes.readUInt32LE(off(va, 4));
  const i32 = (va) => bytes.readInt32LE(off(va, 4));
  const bytesAt = (va, n) => [...bytes.subarray(off(va, n), off(va, n) + n)];
  return {bytesAt, i32, u32};
}

test(
  'PE pins: BGM branch-open false -> cleanup tail, no fault (0x60dba0)',
  {skip: anemoiOptional},
  () => {
    const {bytesAt, i32} = openAnemoi();
    // Pre-open branch stop: slot index js-skip at 0x60dc2e (js +0x14 ->
    // 0x60dc44), branch-stop call 0x612760 at 0x60dc3f (call rel32).
    assert.deepEqual(bytesAt(0x60dc2e, 2), [0x78, 0x14], 'js over branch-stop when no old branch');
    assert.equal(bytesAt(0x60dc3f, 1)[0], 0xe8, 'branch-stop call opcode');
    assert.equal(0x60dc44 + i32(0x60dc40), 0x612760, 'branch-stop leaf 0x612760');
    // Branch-open call 0x611200 at 0x60dca6; result tested at 0x60dcab and
    // false jumps (je rel8 +0x4a) to the cleanup tail 0x60dcf9: the temp
    // string is destroyed and the leaf returns normally — a missing BGM
    // file installs no branch and raises no error.
    assert.equal(bytesAt(0x60dca6, 1)[0], 0xe8, 'branch-open call opcode');
    assert.equal(0x60dcab + i32(0x60dca7), 0x611200, 'branch-open leaf 0x611200');
    assert.deepEqual(bytesAt(0x60dcab, 2), [0x84, 0xc0], 'test al,al on open result');
    assert.deepEqual(bytesAt(0x60dcad, 2), [0x74, 0x4a], 'je rel8 to cleanup tail on false');
    assert.equal(0x60dcaf + 0x4a, 0x60dcf9, 'je target is the cleanup tail');
    assert.deepEqual(bytesAt(0x60dcf9, 3), [0x8d, 0x4d, 0x24], 'cleanup: lea ecx,[ebp+0x24]');
    assert.equal(bytesAt(0x60dcfc, 1)[0], 0xe8, 'cleanup destroy call opcode');
    assert.equal(0x60dd01 + i32(0x60dcfd), 0x532030, 'temp string destroy leaf 0x532030');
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

function source(bytes) {
  return new BlobSource(new Blob([bytes]));
}

function vorbisHeader(rate) {
  const ogg = new Uint8Array(44);
  ogg.set(new TextEncoder().encode('OggS'));
  ogg.set([1, 16], 26);
  new DataView(ogg.buffer).setUint32(40, rate, true);
  return ogg;
}

function mockAudio(t, files, config = []) {
  const document = new EventTarget();
  let context;
  class Context extends EventTarget {
    currentTime = 10;
    destination = {};
    sampleRate = 48000;
    state = 'running';
    sources = [];
    gains = [];

    constructor() {
      super();
      context = this;
    }

    createBuffer(channels, length, sampleRate) {
      const data = Array.from({length: channels}, () => new Float32Array(length));
      return {
        duration: length / sampleRate,
        length,
        numberOfChannels: channels,
        sampleRate,
        getChannelData: (index) => data[index],
      };
    }

    async decodeAudioData(data) {
      const magic = new TextDecoder().decode(new Uint8Array(data, 0, 4));
      assert.ok(magic === 'OggS' || magic === 'RIFF');
      return this.createBuffer(1, magic === 'RIFF' ? 240000 : 480000, this.sampleRate);
    }

    createBufferSource() {
      const src = {
        connect: (destination) => destination,
        disconnect() {},
        start(...args) {
          this.started = args;
        },
        stop(time = 0) {
          this.stopped = time;
        },
      };
      this.sources.push(src);
      return src;
    }

    createGain() {
      const events = [];
      const node = {
        connect() {},
        disconnect() {},
        events,
        gain: {
          setValueAtTime: (...args) => events.push(['set', ...args]),
          linearRampToValueAtTime: (...args) => events.push(['ramp', ...args]),
          cancelScheduledValues: (time) => events.push(['cancel', time]),
          cancelAndHoldAtTime: (time) => events.push(['hold', time]),
        },
      };
      this.gains.push(node);
      return node;
    }

    async close() {}
  }
  for (const [name, value] of Object.entries({
    AudioContext: Context,
    document,
    location: {search: ''},
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {value, configurable: true});
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
  }
  const audio = new SiglusAudio(
    new Map(files),
    new Map(config),
    {ownerDocument: document, dataset: {}},
    '',
  );
  t.after(() => audio.dispose());
  return {audio, context};
}

const THEME_CONFIG = [['BGM.000', '"theme", "theme", 0, -1, 0']];

test('readyBgm on an unshipped track is silent; awaited bgm() still rejects missing', async (t) => {
  const {audio} = mockAudio(t, [['bgm/theme.ogg', source(vorbisHeader(48000))]], THEME_CONFIG);
  await audio.bgm('theme');
  assert.equal(audio.bgmName(), 'theme');
  // The fire-and-forget play promise keeps its rejection contract...
  await assert.rejects(audio.bgm('bgm134'), MissingSiglusSoundError);
  assert.equal(audio.bgmName(), 'theme', 'failed replacement leaves the playing track');
  // ...but the awaited ready form (dispatch member 16/17) mirrors the
  // native open-false -> cleanup-tail silence instead of faulting.
  await audio.readyBgm('bgm134', true);
  assert.equal(audio.bgmName(), 'theme', 'silent ready leaves playback untouched');
  assert.equal(audio.bgmCheckpoint() === undefined || audio.bgmCheckpoint().name === 'theme', true);
});

test('readyBgm drops a same-named stale prepared branch when the file is missing', async (t) => {
  const {audio, context} = mockAudio(
    t,
    [['bgm/theme.ogg', source(vorbisHeader(48000))]],
    THEME_CONFIG,
  );
  await audio.readyBgm('theme', true);
  assert.equal(audio.bgmCheckpoint()?.ready, true, 'theme prepared');
  audio.loadBgm = async () => {
    throw new MissingSiglusSoundError('Missing Siglus sound bgm/theme');
  };
  await audio.readyBgm('theme', true);
  assert.equal(audio.bgmCheckpoint(), undefined, 'stale prepared branch dropped, not resumable');
  assert.equal(context.sources.length, 0, 'nothing started');
});

test('restoreBgm tolerates every checkpoint shape naming an unshipped track', async (t) => {
  const {audio, context} = mockAudio(t, [], THEME_CONFIG);
  const shapes = [
    {name: 'bgm134', loop: true, level: 200},
    {name: 'bgm134', loop: true, level: 200, ready: true, startSec: 1.25},
    {name: 'bgm134', loop: false, level: 200, startSec: 1.25},
    {
      name: 'bgm134',
      loop: true,
      level: 200,
      pendingResume: true,
      resumeDelayMs: 250,
      resumeFadeMs: 10,
      resumeStartSec: 0.5,
    },
  ];
  for (const checkpoint of shapes) {
    await audio.restoreBgm(checkpoint);
    assert.equal(context.sources.length, 0, `no source started for ${JSON.stringify(checkpoint)}`);
    assert.equal(audio.bgmCheckpoint(), undefined, 'missing track leaves no checkpoint behind');
  }
});

test('restoreBgm resume-delay never replays a stale prepared branch of another track', async (t) => {
  const {audio, context} = mockAudio(
    t,
    [['bgm/theme.ogg', source(vorbisHeader(48000))]],
    THEME_CONFIG,
  );
  await audio.readyBgm('theme', true);
  const before = context.sources.length;
  await audio.restoreBgm({
    name: 'bgm134',
    loop: true,
    level: 255,
    pendingResume: true,
    resumeDelayMs: 100,
    resumeStartSec: 2,
  });
  assert.equal(context.sources.length, before, 'stale theme branch not started under bgm134');
  assert.equal(audio.bgmCheckpoint()?.name, 'theme', 'theme stays prepared for its own resume');
});

test('prefetchSound of unshipped music and sound assets resolves silently', async (t) => {
  const {audio} = mockAudio(t, [], THEME_CONFIG);
  await audio.prefetchSound('bgm134', true);
  await audio.prefetchSound('no_such_se', false);
});

test('bgm.ready dispatch (member 16/17) with an unshipped track returns 0, no fault', async (t) => {
  const {audio} = mockAudio(t, [], THEME_CONFIG);
  const state = {
    audio,
    game: {config: new Map(), saveKey: 'ssr-suite-dispatch'},
    bgmListened: new Set(),
  };
  const cmd = (args) => ({path: [42, 0], args, named: [], scene: 'main', line: 1, offset: 0});
  assert.equal(await executeSiglusBgmCommand(state, 16, cmd(['bgm134'])), 0);
  assert.equal(await executeSiglusBgmCommand(state, 17, cmd(['bgm134', 0, 0])), 0);
});

test('readSiglusBgmTable: numeric BGM.nnn keys only, name from field 0 quoted text', () => {
  const table = readSiglusBgmTable(
    new Map([
      ['BGM.000', '"Theme", "theme_file", 0, -1, 0'],
      ['BGM.001', '"BGM91", "BGM91", 0, -1, 0'],
      ['BGM.005', '"BGM12_B", "BGM12_B", 0, 4581506, 51014'],
      ['BGMX.002', '"junk", "junk", 0, -1, 0'],
      ['bgm.003', '"lower", "lower", 0, -1, 0'],
      ['BGM.004', 'noquotes-at-all'],
      ['SE.000', '"click", "click"'],
    ]),
  );
  assert.deepEqual([...table.keys()].sort(), ['bgm12_b', 'bgm91', 'theme']);
  assert.match(table.get('theme')[1], /theme_file/, 'file stem stays in field 1');
});

test('hasBgmTrack gates listened-recording to Gameexe-table tracks only', async (t) => {
  const {audio} = mockAudio(t, [], THEME_CONFIG);
  assert.equal(audio.hasBgmTrack('THEME'), true, 'table lookup is case-insensitive');
  assert.equal(audio.hasBgmTrack('bgm37'), false, 'BGM_LIST template rows are untabled');
  assert.equal(audio.hasBgmTrack('bgm134'), false, 'unregistered names are untabled');
  const state = {audio, bgmListened: new Set(), game: {saveKey: 'ssr-suite-listened'}};
  recordSiglusBgmListened(state, 'bgm91');
  assert.equal(state.bgmListened.has('bgm91'), false, 'untabled track never recorded');
  recordSiglusBgmListened(state, 'theme');
  assert.equal(state.bgmListened.has('theme'), true, 'tabled track recorded');
});

test('bgmRange: Gameexe loop end -1 means the whole decoded track', async (t) => {
  const {audio, context} = mockAudio(
    t,
    [['bgm/theme.ogg', source(vorbisHeader(48000))]],
    [['BGM.000', '"theme", "theme", 0, -1, 0']],
  );
  await audio.bgm('theme');
  const src = context.sources.at(-1);
  assert.equal(src.loopEnd, 10, 'mock decode is 480000/48000 = 10s; -1 loops to duration');
  assert.equal(src.loopStart, 0);
});

test('composite spec: signed offsets and explicit +0 layer pattern (ny_effects form)', () => {
  const spec = parseSiglusCompositeSpec('CG_MR18_BASE|cg_mr18_face(0,0,0)|cg_mr18_face2(0,0,+0)');
  assert.deepEqual(
    spec.layers.map((l) => [l.name, l.dx, l.dy, l.pattern]),
    [
      ['CG_MR18_BASE', 0, 0, 0],
      ['cg_mr18_face', 0, 0, 0],
      ['cg_mr18_face2', 0, 0, 0],
    ],
  );
  const signed = parseSiglusCompositeSpec('a|b(-3,+4)');
  assert.deepEqual(
    [signed.layers[1].dx, signed.layers[1].dy, signed.layers[1].pattern],
    [-3, 4, 0],
  );
  const dim = parseSiglusCompositeSpec('(800,600)|a');
  assert.deepEqual(dim.explicitDim, {width: 800, height: 600});
});

test('missing G00 graphic resolves undefined; cut count resolves 0', async () => {
  const missing = async () => {
    throw new MissingSiglusImageError('Missing Siglus image _ny_ef01');
  };
  const state = {files: new Map(), resource: missing, graphic: missing};
  assert.equal(await siglusObjectGraphic(state, '_ny_ef01', 0), undefined);
  assert.equal(await siglusGraphicCutCount(state, '_ny_ef01'), 0);
});

test('missing mask graphic retains the slot geometry without a url', async () => {
  const state = {
    objectMasks: new Map([[3, {name: '_ef_mask00', x: 5, y: 7}]]),
    graphic: async () => {
      throw new MissingSiglusImageError('Missing Siglus image _ny_ef01_mask');
    },
    stage: {append() {}},
  };
  await siglusSetObjectMask(state, 3, '_ny_ef01_mask');
  const entry = state.objectMasks.get(3);
  assert.equal(entry.name, '_ny_ef01_mask');
  assert.deepEqual([entry.x, entry.y], [5, 7], 'previous slot position retained');
  assert.equal(entry.url, undefined, 'no graphic url for a missing mask');
});

// ---------------------------------------------------------------------------
// Optional corpus checks (skip cleanly when the external volume is absent).
// ---------------------------------------------------------------------------

let headlessPromise;
function loadSsrHeadless() {
  headlessPromise ??= (async () => {
    const {loadHeadlessGame, resolveGameDataDir} =
      await import('./helpers/siglus-headless-boot.mjs');
    const dataDir = resolveGameDataDir(ssrDir);
    return loadHeadlessGame(dataDir);
  })();
  return headlessPromise;
}

test('corpus ssr: pack discovery partitions all 169 scenes', {skip: ssrOptional}, async () => {
  const [{discoverScenes}, {game}] = await Promise.all([
    import('../tools/siglus-corpus-sweep.mjs'),
    loadSsrHeadless(),
  ]);
  const discovery = discoverScenes(game);
  assert.equal(discovery.total, 169);
  assert.equal(discovery.story.length, 117);
  assert.equal(discovery.system.length, 51);
  assert.equal(discovery.excallCandidates.length, 8);
  assert.equal(discovery.startScene, '__start');
  assert.equal(discovery.menuScene, '_01menu');
});

test(
  'corpus ssr: bounded START run is error-free under WebGL snapshots',
  {skip: ssrOptional},
  async () => {
    const [{createCorpusShared, runCorpusSceneUnit}, {game, files, getG00Meta}] = await Promise.all(
      [import('../tools/siglus-corpus-sweep.mjs'), loadSsrHeadless()],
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
    assert.equal(result.unhandledCmds, 0);
  },
);

test(
  'corpus ssr: EXCALL candidates snapshot live stages with no leaks',
  {skip: ssrOptional},
  async () => {
    const [{createCorpusShared, discoverScenes, resolveSceneEntry, runCorpusSceneUnit}, loaded] =
      await Promise.all([import('../tools/siglus-corpus-sweep.mjs'), loadSsrHeadless()]);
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
  'corpus ssr: ny_effects missing graphics are unshipped files, handled gracefully',
  {skip: ssrOptional},
  async () => {
    const [{createCorpusShared, resolveSceneEntry, runCorpusSceneUnit}, {game, files, getG00Meta}] =
      await Promise.all([import('../tools/siglus-corpus-sweep.mjs'), loadSsrHeadless()]);
    const shipped = new Set(fs.readdirSync(path.join(ssrDir, 'G00')).map((n) => n.toLowerCase()));
    for (const name of ['_ny_ef01_mask.g00', '_ny_ef01.g00', '_ny_ef02.g00', 'cg_mr18_base.g00']) {
      assert.equal(shipped.has(name), false, `${name} genuinely not shipped`);
    }
    const scene = game.pack.scene('ny_effects');
    assert.ok(scene.strings.includes('_ny_ef01_mask'), 'scene references the missing mask');
    assert.ok(
      scene.strings.some((s) => String(s).startsWith('CG_MR18_BASE|')),
      'scene references the missing composite',
    );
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

test(
  'corpus ssr: BGM table parses; exactly the 12 template entries are unshipped',
  {skip: ssrOptional},
  async () => {
    const {game} = await loadSsrHeadless();
    const table = readSiglusBgmTable(game.config);
    assert.equal(table.size, 61, 'Gameexe BGM.nnn entries');
    const shipped = new Set(
      fs
        .readdirSync(path.join(ssrDir, 'bgm'))
        .filter((n) => !n.startsWith('._'))
        .map((n) => n.toLowerCase()),
    );
    const missing = [...table.keys()]
      .filter((name) => {
        const stem = (table.get(name)[1]?.split('"')[1] ?? name).toLowerCase();
        return ![...shipped].some((file) => file.startsWith(`${stem}.`));
      })
      .sort();
    // The 12 unshipped entries carry loop fields -1/0 (whole-track, no
    // loop points) and are inherited template registrations: no live
    // scene names them (bgm134 appears only in the dev scene
    // _000_test_kdm; the wedding scene plays the shipped BGM134_SR).
    // Native skips the missing track instead of faulting, and the port
    // must do the same on every awaited path (see synthetic pins).
    assert.deepEqual(missing, [
      'bgm101',
      'bgm103',
      'bgm104',
      'bgm105',
      'bgm106',
      'bgm108',
      'bgm111',
      'bgm113',
      'bgm114',
      'bgm115',
      'bgm118',
      'bgm134',
    ]);
    assert.equal(shipped.has('bgm134_sr.owp'), true, 'the SR arrangement is shipped');
    assert.equal(shipped.has('bgm134.owp'), false, 'plain bgm134 genuinely not shipped');
    const wedding = game.pack.scene('02雨音アフターアフター_35');
    assert.ok(wedding.strings.includes('BGM134_SR'), 'live scene plays the shipped SR track');
    assert.equal(wedding.strings.includes('BGM134'), false, 'live scene never names plain BGM134');
  },
);

test(
  'corpus ssr: BGM_LIST.dbs template rows name no Gameexe tracks',
  {skip: ssrOptional},
  async () => {
    const {game} = await loadSsrHeadless();
    const table = readSiglusBgmTable(game.config);
    const dbs = new SiglusDbs(fs.readFileSync(path.join(ssrDir, 'dat', 'BGM_LIST.dbs')));
    const stemCol = dbs.columns.find((c) => c.id === 1);
    assert.ok(stemCol, 'BGM_LIST column 1 exists');
    const listed = new Set();
    for (let r = 0; r < dbs.rowCount; r++) {
      const stem = dbs.getStr(dbs.rowIds[r], 1).trim().toLowerCase();
      if (stem) listed.add(stem);
    }
    for (const name of ['bgm37', 'bgm38', 'bgm53', 'bgm55', 'bgm91', 'bgm92', 'bgm100']) {
      assert.ok(listed.has(name), `${name} is a BGM_LIST template row`);
      assert.equal(table.has(name), false, `${name} has no Gameexe registration`);
    }
  },
);

test(
  'corpus ssr: bare _00bupsub entry recurses on its caller-set property (native-identical)',
  {skip: ssrOptional},
  async () => {
    const [{createCorpusShared, runCorpusSceneUnit}, {game, files, getG00Meta}] = await Promise.all(
      [import('../tools/siglus-corpus-sweep.mjs'), loadSsrHeadless()],
    );
    const result = await runCorpusSceneUnit(game, files, getG00Meta, createCorpusShared(), {
      scene: '_00bupsub',
      entry: 0,
      maxCommands: 4000,
      maxPages: 40,
      timeoutMs: 3000,
    });
    assert.ok(
      String(result.runtimeError).includes('_00bupsub:35'),
      'bare entry re-dispatches at _00bupsub:35 until the call-stack limit, as native does',
    );
  },
);
