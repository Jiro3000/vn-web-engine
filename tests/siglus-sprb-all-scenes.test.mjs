import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {SiglusVm} from '../dist/engines/siglus/vm.js';
import {
  classifyExcallCandidates,
  createCorpusShared,
  discoverScenes,
  makeG00MetaCache,
  resolveSceneEntry,
  runCorpusSceneUnit,
} from '../tools/siglus-corpus-sweep.mjs';
import {loadHeadlessGame} from './helpers/siglus-headless-boot.mjs';

// Phase 11 slice "01-sprb-all-517-scenes-and-10-routes-sweep" regressions.
//
// The full headless sweep (`node tools/siglus-corpus-sweep.mjs --game=sprb
// --scenes --choices --excall --webgl-snapshots`) ran all 419 story scenes
// of Summer Pockets REFLECTION BLUE (1.1.134.0, 517 pack scenes = 419 story
// + 97 underscore/system + `_start`, 98 underscore/system):
//   * 573 story runs (140 alt-branch picks), 5,601,151 commands, 66,700
//     pages, 209,954 WebGL snapshots / 245,847 quads / 629,862 hit probes;
//   * 23 EXCALL candidates, 32,730 commands, 8 snapshots;
//   * zero NaN/Infinity geometry, zero unhandled commands/properties, zero
//     unknown display calls, zero EXCALL post-free leaks, zero WebGL2
//     snapshot violations/errors.
// Targeted coverage extended the sweep to every nonzero scene-entry index
// (1,470 runs across all 517 scenes, all route/scene flags seeded: 6,539,235
// commands, 72,911 pages, 210,900 snapshots), every `99_マップ選択` entry
// index (36 entries x 3 seed sets x 2 choices), and the 10 route entries of
// `00_シナリオフロー` (entries 1, 20, 40, 60, 80, 110, 150, 170, 188, 210,
// 230) under unseeded/profile/all-route flag seeds: zero runtime errors,
// unhandled ops, NaN geometry or WebGL2 violations.
//
// The only runtime error in the sweep is `smp_capture` (choice pick 3):
//   smp_capture:119 @ f18: Missing Siglus scene smp_top
// `smp_capture` is an unreachable developer capture harness: no Gameexe.dat
// key references it, no Scene.pck string table references it, and its
// `BG001` / `cgm_ak10` images and `smp_top` scene are not shipped. Native
// scene-name lookup in the pinned 1.1.134.0 SiglusEngine.exe (`.text` and
// `.rdata` byte-identical to the 1.1.134.0 ssr executable) scans the scene
// name table at 0x6a3f00 (`cmp dword ptr [ebx+ecx],6` at 0x6a3f72, name
// compare call 0x537540 at 0x6a3f96, `test eax,eax` / `jne` at
// 0x6a3f9b..0x6a3f9d) and returns no scene for the unshipped name; the
// port's `Missing Siglus scene` fault is the documented unshipped-call
// behavior (same classification as the dead rikka trial-menu scene).
// Diagnosis only — no engine source change.
//
// Native 1.1.134.0 VAs were verified with
// `/usr/bin/objdump -d --x86-asm-syntax=intel` against `sprb`'s
// SiglusEngine.exe (SHA-256 pinned in corpus.json); nothing is selected by
// game display name.

const profile = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-profiles/sprb.json', import.meta.url)),
);
const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const sprbBinary = corpus.binaries.find((b) => b.id === 'sprb');
const gameDir = process.env.SIGLUS_SPRB_DIR ?? profile.gameDir;
const skip = !fs.existsSync(path.join(gameDir, 'Scene.pck'));

// ---------------------------------------------------------------------------
// Always-on synthetic regressions.
// ---------------------------------------------------------------------------

const i32 = (value) => [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, value >>> 24];
const vmPush = (form, value) => [0x02, ...i32(form), ...i32(value)];
const vmPushInt = (value) => vmPush(10, value);
const vmPushStr = (index) => vmPush(20, index);
const vmElm = (...segments) => [0x08, ...segments.flatMap((s) => vmPushInt(s))];
function vmEncodeArgList(forms) {
  const out = [...i32(forms.length)];
  for (let i = forms.length - 1; i >= 0; i--) {
    const f = forms[i];
    if (Array.isArray(f)) out.push(...i32(-1), ...vmEncodeArgList(f));
    else out.push(...i32(f));
  }
  return out;
}
function vmCmd(alId, forms, namedIds, retForm) {
  return [
    0x30,
    ...i32(alId),
    ...vmEncodeArgList(forms),
    ...i32(namedIds.length),
    ...namedIds.toReversed().flatMap(i32),
    ...i32(retForm),
  ];
}
function vmScene(name, code, strings = [], entries = [0]) {
  return {
    name,
    code: Uint8Array.from(code),
    strings,
    labels: {},
    entries,
    properties: [],
    commands: [],
    commandNames: [],
  };
}
function vmStoreInt(slot, value) {
  return [...vmElm(25, -1, slot), ...vmPushInt(value), 0x20, ...i32(13), ...i32(10), ...i32(1)];
}
function makeVm(scenes, sceneNames, options = {}) {
  const props = new Map();
  const commandPaths = [];
  const pack = {
    sceneNames,
    properties: [],
    propertyNames: [],
    commands: [],
    commandNames: [],
    commandScenes: [],
    scene: (name) => {
      const hit = scenes[name];
      if (!hit) throw new Error(`Missing Siglus scene ${name}`);
      return hit;
    },
    label: () => undefined,
  };
  const vm = new SiglusVm(
    pack,
    {
      command: async (command) => {
        commandPaths.push(command.path.join('.'));
        return 0;
      },
      property: (p, v) => {
        if (p[0] === 83) return undefined;
        const key = p.join('.');
        if (v !== undefined) props.set(key, v);
        return props.get(key);
      },
      message: () => {},
      trace: () => {},
      resetStageForMenu: () => {},
    },
    new AbortController().signal,
    options.menu,
  );
  return {vm, props, commandPaths};
}

test('scene entry table selects entries[label] as a byte offset (SPRB 99_map entries 10..90)', async () => {
  const block0 = [...vmStoreInt(0, 10), 0x16];
  const block10 = [...vmStoreInt(0, 1119), 0x16];
  const entries = Array(11).fill(0);
  entries[0] = 0;
  entries[10] = block0.length;
  const map = vmScene('99_map', [...block0, ...block10], [], entries);

  const run0 = makeVm({'99_map': map}, ['99_map']);
  await run0.vm.run('99_map', 0);
  assert.equal(run0.props.get('25.-1.0'), 10, 'entry 0 runs offset 0');

  const run10 = makeVm({'99_map': map}, ['99_map']);
  await run10.vm.run('99_map', 10);
  assert.equal(run10.props.get('25.-1.0'), 1119, 'entry 10 runs entries[10], not offset 10');

  const missing = makeVm({'99_map': map}, ['99_map']);
  await assert.rejects(
    missing.vm.run('99_map', 11),
    /Missing Siglus entry 99_map:11/,
    'out-of-range entry indices fault with the native-style scene:entry message',
  );
});

test('VM jump/farcall (cmd:4/5) dispatch the explicit entry index into a routed scene', async () => {
  const target = vmScene(
    '99_map',
    [...vmStoreInt(0, 1119), 0x16],
    [],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  );
  const jumpMain = vmScene(
    'flow',
    [...vmElm(4), ...vmPushStr(0), ...vmPushInt(10), ...vmCmd(0, [20, 10], [], 0), 0x16],
    ['99_map'],
  );
  const jumped = makeVm({flow: jumpMain, '99_map': target}, ['flow', '99_map']);
  await jumped.vm.run('flow', 0);
  assert.equal(jumped.props.get('25.-1.0'), 1119, 'jump reaches entry 10 of the target scene');

  const callMain = vmScene(
    'flow',
    [
      ...vmElm(5),
      ...vmPushStr(0),
      ...vmPushInt(10),
      ...vmCmd(0, [20, 10], [], 0),
      ...vmStoreInt(1, 777),
      0x16,
    ],
    ['99_map'],
  );
  const called = makeVm({flow: callMain, '99_map': target}, ['flow', '99_map']);
  await called.vm.run('flow', 0);
  assert.equal(called.props.get('25.-1.0'), 1119, 'farcall reaches entry 10 of the target scene');
  assert.equal(called.props.get('25.-1.1'), 777, 'farcall returns to the caller tail');
});

test('missing scene jump reports the script position (smp_capture:119 smp_top form)', async () => {
  const capture = vmScene(
    'smp_capture',
    [0x01, ...i32(119), ...vmElm(4), ...vmPushStr(0), ...vmCmd(0, [20], [], 0), 0x16],
    ['smp_top'],
  );
  const run = makeVm({smp_capture: capture}, ['smp_capture']);
  await assert.rejects(run.vm.run('smp_capture', 0), (error) => {
    assert.match(error.message, /smp_capture:119 @ [0-9a-f]+: Missing Siglus scene smp_top/);
    assert.ok(error.cause instanceof Error);
    return true;
  });
});

test('entry offset table is separate from bytecode: zero offset entries execute offset 0', async () => {
  const zeroEntry = vmScene('zero', [...vmStoreInt(0, 321), 0x16], [], Array(12).fill(0));
  const run = makeVm({zero: zeroEntry}, ['zero']);
  await run.vm.run('zero', 11);
  assert.equal(run.props.get('25.-1.0'), 321, 'a zero-filled entry slot resolves to byte offset 0');
});

// ---------------------------------------------------------------------------
// Mounted SPRB release / route-family verification (skip when unmounted).
// ---------------------------------------------------------------------------

test(
  'SPRB: 517 scenes, 10 route families, map entries, system scenes and EXCALL leak-free',
  {skip},
  async (t) => {
    assert.equal(
      createHash('sha256')
        .update(fs.readFileSync(path.join(gameDir, 'Scene.pck')))
        .digest('hex'),
      '01203f74f3b368876328d365810abae9b5f7d980197c15287fbca2c6d5ceec56',
    );
    assert.equal(
      createHash('sha256')
        .update(fs.readFileSync(path.join(gameDir, 'Gameexe.dat')))
        .digest('hex'),
      '4e37403fe828f215ccef40173fd168eb9fe2f3fded1d23625df5a282b6414ec7',
    );
    assert.equal(
      createHash('sha256')
        .update(fs.readFileSync(path.join(gameDir, 'SiglusEngine.exe')))
        .digest('hex'),
      sprbBinary.analyzedSha256,
    );

    const {game, files} = await loadHeadlessGame(gameDir);
    const getG00Meta = makeG00MetaCache(files);
    const discovery = discoverScenes(game);
    const shared = createCorpusShared();
    const profileSeed = {
      system: [
        ...new Map([
          ...(profile.title?.systemFlags ?? []),
          ...(profile.extras?.systemFlags ?? []),
        ]).entries(),
      ],
      gallery: profile.title?.galleryFlags ?? profile.extras?.galleryFlags ?? [],
    };
    const allSeed = {
      system: [
        ...new Map([
          ...profileSeed.system,
          ...Array.from({length: 18}, (_, i) => i)
            .filter((i) => i !== 10)
            .map((i) => [i, 1]),
          [20, 1],
          [21, 1],
          [22, 1],
          [1000, 1],
          [1306, 1],
        ]).entries(),
      ],
      gallery: profileSeed.gallery,
    };

    await t.test('pack partition and every scoped route prefix exists', () => {
      assert.equal(discovery.total, 517);
      assert.equal(discovery.story.length, 419);
      assert.equal(discovery.system.length, 97);
      assert.equal(discovery.system.length + 1, 98, '97 system + _start = 98 underscore scenes');
      assert.equal(discovery.startScene, '_start');
      assert.equal(discovery.menuScene, '_rb_titlemenu');
      const names = new Set(game.pack.sceneNames);
      const prefixes = [
        '00_シナリオフロー',
        '10_プロローグ',
        '10_日常',
        '11_バッドエンド',
        '20_しろは',
        '30_蒼',
        '40_鴎',
        '50_紬',
        '60_うみ',
        '70_終章',
        '80_幻想パート',
        '80_神社',
        '80_秘密基地',
        '80_駄菓子屋',
        '99_マップ選択',
        'rb10_美希',
        'rb20_静久',
        'rb30_識',
        'rb40_うみ',
        'rb70_エピローグ',
        'rb80_突然のコイ',
        'rb80_食堂',
        'rb99_羽依里音声',
        'smp_capture',
      ];
      for (const prefix of prefixes) {
        const matched = [...names].filter((name) =>
          name.toLowerCase().startsWith(prefix.toLowerCase()),
        );
        assert.ok(matched.length > 0, `prefix ${prefix} has at least one scene`);
      }
      assert.equal(
        [...names].filter((name) => name.startsWith('_')).length,
        98,
        '98 underscore/system scenes are present',
      );
      assert.ok(names.has('_rb_titlemenu'));
      for (const name of names) assert.ok(game.pack.scene(name).code.length > 0, name);
    });

    await t.test('dead smp_capture references only the unshipped smp_top scene', async () => {
      assert.equal(game.pack.sceneNames.includes('smp_top'), false);
      assert.equal(
        game.pack.sceneNames.some((name) => game.pack.scene(name).strings?.includes('smp_capture')),
        false,
        'no Scene.pck string table references smp_capture',
      );
      assert.equal(
        [...game.config.values()].some((value) => String(value).includes('smp_capture')),
        false,
        'Gameexe.dat never references smp_capture',
      );
      assert.ok(game.pack.scene('smp_capture').strings.includes('smp_top'));
      const result = await runCorpusSceneUnit(game, files, getG00Meta, shared, {
        scene: 'smp_capture',
        entry: 0,
        choicePick: 3,
        maxCommands: 20000,
        maxPages: 100,
        timeoutMs: 1500,
        maxPollTicks: 200,
        webglSnapshots: true,
      });
      assert.match(
        String(result.runtimeError),
        /Missing Siglus scene smp_top/,
        'the dead harness faults on the unshipped scene exactly as the sweep reported',
      );
      assert.deepEqual(result.nanViolations, []);
      assert.deepEqual(result.webgl.violations, []);
      assert.deepEqual(result.webgl.errors, []);
    });

    await t.test('99_マップ選択 exposes the 36 map entry indices', () => {
      const scene = game.pack.scene('99_マップ選択');
      const indices = scene.entries.map((offset, i) => (offset > 0 ? i : -1)).filter((i) => i >= 0);
      assert.deepEqual(
        indices,
        [
          0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25,
          26, 27, 28, 29, 50, 51, 60, 70, 80, 81, 90,
        ],
      );
    });

    await t.test(
      'all 10 route entries of 00_シナリオフロー run cleanly with seeded flags',
      async () => {
        const routeEntries = [1, 20, 40, 60, 80, 110, 150, 170, 188, 210, 230];
        let commands = 0;
        let snapshots = 0;
        for (const entry of routeEntries) {
          const r = await runCorpusSceneUnit(game, files, getG00Meta, shared, {
            scene: '00_シナリオフロー',
            entry,
            choicePick: entry === 1 ? 0 : 0,
            seedFlags: entry === 1 ? profileSeed : allSeed,
            maxCommands: 2500,
            maxPages: 60,
            maxPollTicks: 120,
            timeoutMs: 300,
            webglSnapshots: true,
          });
          assert.equal(r.runtimeError, null, `route entry ${entry} runtime error`);
          assert.deepEqual(r.nanViolations, [], `route entry ${entry} NaN`);
          assert.deepEqual(r.webgl.violations, [], `route entry ${entry} WebGL violations`);
          assert.deepEqual(r.webgl.errors, [], `route entry ${entry} WebGL errors`);
          assert.equal(r.unhandledCmds, 0, `route entry ${entry} unhandled commands`);
          assert.equal(r.unhandledProps, 0, `route entry ${entry} unhandled properties`);
          assert.ok(r.cmds > 0, `route entry ${entry} executed commands`);
          commands += r.cmds;
          snapshots += r.webgl.snapshots;
        }
        assert.ok(commands > 0);
        assert.ok(snapshots >= 0);
      },
    );

    await t.test('every map entry runs cleanly under seeded flags and choices', async () => {
      const scene = game.pack.scene('99_マップ選択');
      const indices = scene.entries.map((offset, i) => (offset > 0 ? i : -1)).filter((i) => i >= 0);
      for (const seedFlags of [profileSeed, allSeed]) {
        for (const entry of indices) {
          for (const choicePick of [0, 1]) {
            const r = await runCorpusSceneUnit(game, files, getG00Meta, shared, {
              scene: '99_マップ選択',
              entry,
              choicePick,
              seedFlags,
              maxCommands: 1500,
              maxPages: 30,
              maxPollTicks: 80,
              timeoutMs: 140,
              webglSnapshots: true,
            });
            assert.equal(r.runtimeError, null, `map entry ${entry} pick ${choicePick}`);
            assert.deepEqual(r.nanViolations, []);
            assert.deepEqual(r.webgl.violations, []);
            assert.deepEqual(r.webgl.errors, []);
            assert.equal(r.unhandledCmds, 0);
            assert.equal(r.unhandledProps, 0);
          }
        }
      }
    });

    await t.test(
      'representative route-prefix scenes run cleanly with all flags seeded',
      async () => {
        const scenes = [
          '10_プロローグ0725',
          '10_日常0729',
          '11_バッドエンド',
          '20_しろは0807',
          '30_蒼0730',
          '40_鴎0003',
          '50_紬0004',
          '60_うみ0731',
          '70_終章_0824',
          '80_幻想パート',
          '80_神社0006',
          '80_秘密基地',
          '80_駄菓子屋0729',
          'rb10_美希_0807',
          'rb20_静久0823',
          'rb30_識_0808',
          'rb40_うみ_0824',
          'rb70_エピローグ',
          'rb80_突然のコイ',
          'rb80_食堂0001',
          'rb99_羽依里音声',
          '90_卓球シナリオ',
        ];
        for (const scene of scenes) {
          const r = await runCorpusSceneUnit(game, files, getG00Meta, shared, {
            scene,
            entry: 0,
            seedFlags: allSeed,
            maxCommands: 1500,
            maxPages: 30,
            maxPollTicks: 80,
            timeoutMs: 160,
            webglSnapshots: true,
          });
          assert.equal(r.runtimeError, null, `${scene} runtime error`);
          assert.deepEqual(r.nanViolations, [], `${scene} NaN`);
          assert.deepEqual(r.webgl.violations, [], `${scene} WebGL violations`);
          assert.deepEqual(r.webgl.errors, [], `${scene} WebGL errors`);
          assert.equal(r.unhandledCmds, 0);
          assert.equal(r.unhandledProps, 0);
        }
      },
    );

    await t.test(
      'all 98 underscore/system scenes run cleanly; EXCALL candidates leave no leaks',
      async () => {
        const {storylike} = classifyExcallCandidates(game, discovery);
        const exCall = new Set(discovery.excallCandidates);
        const scenes = game.pack.sceneNames.filter((name) => name.startsWith('_'));
        assert.equal(scenes.length, 98);
        for (const scene of scenes) {
          const asExcall = exCall.has(scene) && !storylike.has(scene);
          const r = await runCorpusSceneUnit(game, files, getG00Meta, shared, {
            scene,
            entry: asExcall ? resolveSceneEntry(game, scene) : 0,
            isExcall: asExcall,
            seedFlags: profileSeed,
            maxCommands: 900,
            maxPages: 15,
            maxPollTicks: 50,
            timeoutMs: 90,
            webglSnapshots: true,
          });
          assert.equal(r.runtimeError, null, `${scene} runtime error`);
          assert.deepEqual(r.nanViolations, [], `${scene} NaN`);
          assert.deepEqual(r.webgl.violations, [], `${scene} WebGL violations`);
          assert.deepEqual(r.webgl.errors, [], `${scene} WebGL errors`);
          assert.equal(r.unhandledCmds, 0, `${scene} unhandled commands`);
          assert.equal(r.unhandledProps, 0, `${scene} unhandled properties`);
          assert.deepEqual(r.excallLeaks, [], `${scene} EXCALL leaks`);
        }
        assert.equal(shared.unknownDisplayMethods.size, 0);
        assert.equal(shared.unhandledCommands.size, 0);
        assert.equal(shared.unhandledProperties.size, 0);
      },
    );
  },
);
