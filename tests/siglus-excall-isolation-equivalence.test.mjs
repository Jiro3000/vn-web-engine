import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {serializeDrawObject} from '../dist/engines/siglus/object-events.js';
import {
  siglusClearExcallQuakes,
  siglusQuakeCheck,
  siglusRestoreQuakes,
  siglusSaveQuakes,
  siglusStartQuake,
} from '../dist/engines/siglus/display-quake.js';
import {createHeadlessPlayer} from './helpers/siglus-headless-boot.mjs';

/**
 * Phase 8 Option C slice 07: exhaustive EXCALL (`65.*`) lifecycle
 * isolation. A real system menu (config / gallery / save screen) runs
 * the full loop — story active with sprites, effects, counters, button
 * groups and worlds -> `excall.alloc` -> mutate every EXCALL-owned
 * partition (objects, flags, counters, button groups, stage effects,
 * worlds, btnsel items, quakes, font/joypad overrides, frame actions)
 * -> `excall.free` or save/reload -> the main stage must be bit-for-bit
 * where it was, and no EXCALL resource may outlive its free.
 *
 * Native ground truth (anemoi SiglusEngine.exe 1.1.141.3, sha256 pinned
 * in the PE test below; `/usr/bin/objdump -d --x86-asm-syntax=intel`):
 * - EXCALL root dispatcher 0x54cf80: member 4 -> alloc leaf 0x5cb5f0
 *   (call at 0x54d031), member 5 -> free leaf 0x5cb710 (call at
 *   0x54d042), member 8 reads the allocated byte [recv+0x868] (cmp at
 *   0x54d070), member 7 -> flags at +0xa0 -> 0x55d3d0, member 6 ->
 *   counters at +0x158 -> 0x55ff80, members 2/1/3 -> stage dispatcher
 *   0x566580 at +0/+0x8fc/+0x11f8 of the [recv+0x6b8] stage group.
 * - Alloc leaf 0x5cb5f0: excall.f resize 0x560cd0 (call at 0x5cb62e),
 *   counter-list resize 0x5cba80 (call at 0x5cb644; the resize
 *   preserves surviving entries like every native list resize),
 *   allocated byte store at 0x5cb6e9 (`mov [esi+0x868],1`).
 * - Free leaf 0x5cb710: ends EXCALL frame actions first (call
 *   0x5cb590 at 0x5cb73d), destroys the stage group vector via
 *   0x5cbcf0 (call at 0x5cb8e1) — taking stage objects, btnsel items,
 *   effects, worlds and quake lists (+0x844) with it — then clears the
 *   allocated byte at 0x5cb942.
 * - Stage dispatcher 0x566580: member 5 btnselitem_list at +0x4cc
 *   (add at 0x5666e3) -> 0x5556e0 (call at 0x5666ed), member 6
 *   objbtngroup alloc/free leaves 0x566ce0+0x566c10, member 4 effect
 *   at +0x78c, member 7 quake at +0x844.
 * - Draw gate 0x62036b: `cmp byte [eax+0x868],0` at 0x620370 guards the
 *   whole EXCALL present pass — while unallocated the EXCALL quakes /
 *   effects must contribute nothing to the main scene.
 * - Load re-inits G_excall (0x6321f0 -> 0x5bb740): a load frees the
 *   EXCALL partition, and EXCALL frame actions already sit outside the
 *   saved story slot (disc-124 in captureSiglusFrameActions). Worlds
 *   651/652, effect slots `65.*`, btnsel pages 651/652 and EXCALL
 *   quake containers share that outside-the-slot partition (slice 07
 *   fixes); excall.f values are the one deliberate exception — they
 *   persist across saves like the story flag lists.
 *
 * Intentionally global (native): syscom configuration writes and audio
 * channel levels are engine-global state, not EXCALL stage state; the
 * roundtrips below never issue audio commands, and the persisted
 * excall.f list is asserted separately.
 *
 * All timestamps come from a frozen injected clock; no assertion reads
 * real wall-clock time.
 */
const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const optional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);

const NOW = 10000;

test(
  'PE pin: EXCALL alloc/free leaves, draw gate and stage btnsel receiver',
  {skip: optional},
  () => {
    const bytes = fs.readFileSync(exe);
    assert.equal(
      createHash('sha256').update(bytes).digest('hex'),
      '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
    );
    const image = PeImage.parse(bytes);
    assert.equal(image.imageBase, 0x400000n);
    const at = (va, length) => {
      const start = image.fileOffset(va - Number(image.imageBase), length);
      return [...bytes.subarray(start, start + length)]
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join(' ');
    };
    const u32 = (va) => bytes.readUInt32LE(image.fileOffset(va - Number(image.imageBase), 4));
    const relTarget = (dispAt) => dispAt + 4 + (u32(dispAt) | 0);
    // Dispatcher member chain: cmp ecx,4 (alloc) / cmp ecx,5 (free).
    assert.equal(at(0x54d02a, 3), '83 f9 04');
    assert.equal(at(0x54d03b, 3), '83 f9 05');
    assert.equal(relTarget(0x54d032), 0x5cb5f0, 'alloc leaf');
    assert.equal(relTarget(0x54d043), 0x5cb710, 'free leaf');
    // Alloc leaf: f resize, counter resize, allocated-byte store.
    assert.equal(relTarget(0x5cb62f), 0x560cd0, 'alloc excall.f resize');
    assert.equal(relTarget(0x5cb645), 0x5cba80, 'alloc counter resize');
    assert.equal(at(0x5cb6e9, 7), 'c6 86 68 08 00 00 01');
    // Free leaf: frame-action end first, stage-group destroy, allocated clear.
    assert.equal(relTarget(0x5cb73e), 0x5cb590, 'free ends frame actions first');
    assert.equal(relTarget(0x5cb8e2), 0x5cbcf0, 'free destroys stage group');
    assert.equal(at(0x5cb942, 7), 'c6 86 68 08 00 00 00');
    // Draw gate at 0x62036b.
    assert.equal(at(0x620370, 7), '80 b8 68 08 00 00 00');
    // Stage dispatcher member 5: btnselitem receiver +0x4cc -> 0x5556e0.
    assert.equal(u32(0x5666e5), 0x4cc);
    assert.equal(relTarget(0x5666ee), 0x5556e0);
  },
);

// --- Headless synthetic player -------------------------------------------------

function boot(t) {
  t.mock.method(performance, 'now', () => NOW);
  const game = {
    files: new Map(),
    pack: {
      sceneNames: ['_start'],
      scene: () => ({commandNames: []}),
      propertyNames: [],
    },
    config: new Map([
      ['FLAG.CNT', '100'],
      ['COUNTER.CNT', '16'],
      ['SCREEN_SIZE', '1920, 1080'],
    ]),
    title: 'EXCALL isolation probe',
    saveKey: 'siglus:excall-isolation-test',
  };
  const player = createHeadlessPlayer(game, new Map(), async () => null);
  player.vm = {
    checkpoint: () => ({frames: [], globals: []}),
    frames: [],
    currentPosition: () => ({scene: 'main', line: 1}),
    canSuspend: false,
    callScene: async () => {
      throw new Error('frame-action end must not suspend under canSuspend=false');
    },
  };
  return player;
}

const cmd = (player, path, args = []) =>
  player.command({path, args, named: [], scene: 'main', offset: 0, line: 1});
const prop = (player, path, value) =>
  value === undefined ? player.property(path) : player.property(path, value);

function seedQuake(player, container, slot) {
  const entry = {
    animation: {
      playState: 'running',
      cancelled: false,
      cancel() {
        this.cancelled = true;
        this.playState = 'idle';
      },
      pause() {},
      currentTime: 0,
    },
    duration: 1000,
    infinite: false,
    hasDisplacement: true,
    displacement: () => [1, 0],
    frameSpec: {
      started: NOW - 10,
      type: 0,
      period: 100,
      cycles: 2,
      decayCycles: 0,
      power: 5,
      direction: [1, 0],
    },
  };
  player.display.quakes.set(`${container}:${slot}`, entry);
  return entry;
}

/**
 * Wire the headless proxy display to the real EXCALL quake clearer so
 * player-level alloc/free calls exercise display-quake.ts for real.
 */
function wireQuakes(player) {
  player.display.quakes = new Map();
  player.display.clearExcallQuakes = () => siglusClearExcallQuakes(player.display);
}

/** Deterministic main-stage snapshot (EXCALL partition excluded). */
function mainSnapshot(player) {
  const objectsOf = (map) =>
    [...map.entries()]
      .sort(([a], [b]) => a - b)
      .map(([id, obj]) => [id, serializeDrawObject(obj, NOW)]);
  const worldsOf = (page) =>
    (player.worldsByPage.get(page) ?? []).map((w) => ({
      values: [...w.values],
      flags: [...w.flags],
      extra234: w.extra234,
      extra238: w.extra238,
      id0: w.id0,
    }));
  return {
    front: objectsOf(player.objects[0]),
    back: objectsOf(player.objects[1]),
    effects: [...player.stageEffects.entries()]
      .filter(([key]) => !key.startsWith('65.'))
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, slot]) => [
        key,
        [...slot.props.entries()].sort(([a], [b]) => a - b),
        [...slot.events.entries()]
          .sort(([a], [b]) => a - b)
          .map(([ch, ev]) => [
            ch,
            {
              mode: ev.mode,
              from: ev.from,
              target: ev.target,
              duration: ev.duration,
              delay: ev.delay,
              easing: ev.easing,
              elapsed: NOW - ev.started,
            },
          ]),
      ]),
    worlds37: worldsOf(37),
    worlds38: worldsOf(38),
    btnsel38: (player.btnSelItemsByPage.get(38) ?? []).map((item) => [item.name]),
    stageProps: [...player.stageProperties.entries()].sort(([a], [b]) => (a < b ? -1 : 1)),
    audioLevels: ['bgm', 'se', 'voice'].map((ch) => player.audio.channelLevel(ch)),
  };
}

/** The restorable subset: what a save/reload round trip must reproduce. */
function restorableSnapshot(player) {
  const snap = mainSnapshot(player);
  return {
    front: snap.front,
    back: snap.back,
    effects: snap.effects,
    worlds37: snap.worlds37,
    worlds38: snap.worlds38,
    btnsel38: snap.btnsel38,
    stageProps: snap.stageProps,
    audioLevels: snap.audioLevels,
  };
}

/** Story state the system menu interrupts: objects, effect, counter, group, world, btnsel, frame action. */
async function setupMain(player) {
  prop(player, [38, 2, -1, 10, 4], 111);
  prop(player, [37, 2, -1, 11, 4], 222);
  await cmd(player, [38, 4, -1, 0, 14, 0], [10, 10000, 0, 0]);
  prop(player, [38, 4, -1, 0, 5], 77);
  await cmd(player, [40, -1, 3, 0], [55]);
  await cmd(player, [38, 6, 1]);
  await cmd(player, [38, 6, -1, 7, 2]);
  await cmd(player, [38, 8, 1]);
  prop(player, [38, 8, -1, 0, 0], 999);
  await cmd(player, [38, 5, 1], [1]);
  player.stageProperties.set('38.2.-1.10.4', 111);
  player.frameActions.set('53.-1.0', {
    path: [53, -1, 0],
    scene: 'main',
    command: '$story_tick',
    args: [],
    endTime: -1,
    started: NOW - 5,
    realTime: false,
  });
  player.frameActionCounters.set('53.-1.0', {start: NOW - 5, from: 0});
}

/** Mutate every EXCALL-owned partition. Assumes EXCALL is allocated. */
async function mutateExcall(player, v = {}) {
  const flagA = v.flagA ?? 41;
  const counterVal = v.counterVal ?? 77;
  const worldVal = v.worldVal ?? 1234;
  await cmd(player, [65, 7, 1], [2, flagA, flagA + 1]);
  prop(player, [65, 7, -1, 5], 99);
  await cmd(player, [65, 7, 3, 1], [8, 1, 0, 1]);
  await cmd(player, [65, 7, 2], [50]);
  await cmd(player, [65, 6, -1, 3, 0], [counterVal]);
  await cmd(player, [65, 1, 6, 1]);
  await cmd(player, [65, 1, 6, -1, 2, 2]);
  await cmd(player, [65, 1, 6, -1, 2, 10], [4]);
  await cmd(player, [65, 1, 6, -1, 2, 8], [9]);
  await cmd(player, [65, 1, 4, -1, 0, 14, 0], [200, 10000, 0, 0]);
  prop(player, [65, 1, 4, -1, 0, 5], 99);
  await cmd(player, [65, 2, 4, -1, 1, 14, 1], [0, 100, 0, 0]);
  await cmd(player, [65, 1, 8, 1]);
  prop(player, [65, 1, 8, -1, 0, 0], worldVal);
  prop(player, [65, 1, 8, -1, 0, 28], 1);
  await cmd(player, [65, 2, 8, 1]);
  await cmd(player, [65, 1, 5, 1], [3]);
  await cmd(player, [65, 2, 5, 1], [2]);
  prop(player, [651, 5, -1, 1, 0, -1, 7, 4], 555);
  prop(player, [65, 1, 2, -1, 5, 4], 777);
  prop(player, [65, 2, 2, -1, 6, 4], 888);
  await cmd(player, [65, 13, 87], ['exfont']);
  await cmd(player, [65, 13, 90], [1]);
  await cmd(player, [65, 13, 98], [1]);
  seedQuake(player, 'excall-front', 0);
  seedQuake(player, 'excall-back', 0);
  player.frameActions.set('65.1.53.-1.0', {
    path: [65, 1, 53, -1, 0],
    scene: '__sys_menu',
    command: '$excall_tick',
    args: [],
    endTime: -1,
    started: NOW - 5,
    realTime: false,
  });
  player.frameActionCounters.set('65.1.53.-1.0', {start: NOW - 5, from: 0});
}

function assertExcallEmpty(player, {flagsCleared = true} = {}) {
  assert.equal(player.excallAllocated, false, 'allocated byte cleared (0x5cb942)');
  assert.equal(player.systemObjects, undefined);
  assert.equal(player.systemBackObjects, undefined);
  assert.equal(player.systemFrontObjects, undefined);
  // excall.f deliberately persists across save/reload (pinned story-flag
  // semantics); only a free clears it.
  if (flagsCleared) assert.equal(player.excallFlags.size, 0, 'excall.f cleared');
  assert.equal(player.excallFlagSize, undefined);
  assert.equal(player.systemCounters.size, 0, 'system counters cleared');
  assert.equal(player.systemFont, undefined, 'system font cleared');
  assert.equal(player.excallJoypadModeOverride, -1);
  assert.equal(player.worldsByPage.has(651), false, 'no 651 worlds retained');
  assert.equal(player.worldsByPage.has(652), false, 'no 652 worlds retained');
  assert.equal(player.btnSelItemsByPage.has(651), false, 'no 651 btnsel retained');
  assert.equal(player.btnSelItemsByPage.has(652), false, 'no 652 btnsel retained');
  for (const key of player.stageEffects.keys())
    assert.ok(!key.startsWith('65.'), `no EXCALL effect retained (${key})`);
  for (const group of player.activeGroups)
    assert.ok(group < 100_000, `no EXCALL group retained (${group})`);
  for (const group of player.cancelGroups)
    assert.ok(group < 100_000, `no EXCALL cancel group retained (${group})`);
  for (const key of player.groupProps.keys())
    assert.ok(!key.startsWith('65.'), `no EXCALL group prop retained (${key})`);
  for (const key of player.frameActions.keys())
    assert.ok(!key.startsWith('65.'), `no EXCALL frame action retained (${key})`);
  for (const key of player.frameActionCounters.keys())
    assert.ok(!key.startsWith('65.'), `no EXCALL FA counter retained (${key})`);
  for (const key of player.display.quakes.keys())
    assert.ok(!key.startsWith('excall-'), `no EXCALL quake retained (${key})`);
}

test('roundtrip: full EXCALL mutation leaves main stage untouched during and after free', async (t) => {
  const player = boot(t);
  wireQuakes(player);
  await setupMain(player);
  const mainQuake = seedQuake(player, 'front', 1);
  const screenQuake = seedQuake(player, 'screen', 2);
  const before = mainSnapshot(player);

  assert.equal(await cmd(player, [65, 8]), 0, 'is_excall before alloc');
  assert.equal(await cmd(player, [65, 4]), 0, 'excall.alloc (0x5cb5f0)');
  assert.equal(await cmd(player, [65, 8]), 1, 'is_excall after alloc');
  await mutateExcall(player);

  // EXCALL state is live in its own partitions...
  assert.equal(prop(player, [65, 7, -1, 2]), 41);
  assert.equal(prop(player, [65, 7, -1, 3]), 42);
  assert.equal(prop(player, [65, 7, 3, -1, 8]), 1, 'bit view stored');
  assert.equal(await cmd(player, [65, 6, -1, 3, 1]), 77, 'system counter value');
  assert.equal(player.systemCounters.get(3).from, 77);
  assert.equal(player.activeGroups.has(100002), true, 'EXCALL group started');
  assert.equal(player.cancelGroups.has(100002), true, 'EXCALL group start_cancel');
  assert.equal(player.groupProps.get('65.1.6.-1.2.8'), 9, 'EXCALL group order prop');
  assert.equal(prop(player, [65, 1, 4, -1, 0, 5]), 99, 'EXCALL effect bright');
  assert.equal(prop(player, [65, 1, 8, -1, 0, 0]), 1234, 'EXCALL world value');
  assert.equal(player.btnSelItemsByPage.get(651).length, 3, 'EXCALL btnsel page 651');
  assert.equal(player.btnSelItemsByPage.get(652).length, 2, 'EXCALL btnsel page 652');
  assert.equal(prop(player, [651, 5, -1, 1, 0, -1, 7, 4]), 555, 'EXCALL btnsel item object');
  assert.equal(await cmd(player, [65, 13, 88]), 'exfont');
  assert.equal(await cmd(player, [65, 13, 100]), 1, 'EXCALL joypad override');
  assert.equal(siglusQuakeCheck(player.display, 0, 'excall-front'), 1, 'EXCALL quake live');
  assert.ok(player.systemObjects.has(5), 'EXCALL front object created');
  assert.ok(player.systemBackObjects.has(6), 'EXCALL back object created');

  // ...while the main stage is untouched underneath it.
  assert.deepEqual(mainSnapshot(player), before, 'main stage unchanged while EXCALL active');
  assert.equal(player.sceneCounters.get(3).from, 55, 'story counter preserved');
  assert.equal(player.btnSelItemsByPage.get(38).length, 1, 'main btnsel untouched');

  assert.equal(await cmd(player, [65, 5]), 0, 'excall.free (0x5cb710)');
  assertExcallEmpty(player);
  assert.equal(await cmd(player, [65, 8]), 0, 'is_excall after free');
  assert.equal(await cmd(player, [65, 13, 88]), '', 'font name cleared by free');
  assert.equal(await cmd(player, [65, 13, 92]), -1, 'font futoku cleared by free');
  assert.equal(await cmd(player, [65, 13, 100]), -1, 'joypad override cleared by free');
  assert.equal(prop(player, [65, 7, -1, 2]), 0, 'excall.f reads 0 after free');
  assert.deepEqual(mainSnapshot(player), before, 'main stage identical after free');
  assert.equal(player.activeGroups.has(7), true, 'main group survives EXCALL free');
  assert.equal(mainQuake.animation.cancelled, false, 'main front quake untouched by free');
  assert.equal(screenQuake.animation.cancelled, false, 'screen quake untouched by free');
  assert.equal(siglusQuakeCheck(player.display, 1, 'front'), 1, 'main quake still live');
  assert.ok(player.frameActions.has('53.-1.0'), 'story frame action survives free');
  assert.ok(player.frameActionCounters.has('53.-1.0'), 'story FA counter survives free');
});

test('unallocated EXCALL guards: indexed ops are silent no-ops before alloc (0x54d089)', async (t) => {
  const player = boot(t);
  wireQuakes(player);
  await setupMain(player);
  const before = mainSnapshot(player);
  assert.equal(await cmd(player, [65, 8]), 0);
  assert.equal(await cmd(player, [65, 12]), 0, 'system-call flag off');
  // Native guard 0x54d085..0x54d096 -> success tail 0x54d3ff (al=1):
  // handled no-op with the zero result slot (0, never undefined).
  assert.equal(await cmd(player, [65, 6, -1, 3, 0], [77]), 0, 'counter set guarded');
  assert.equal(player.systemCounters.size, 0, 'no system counter created');
  assert.equal(await cmd(player, [65, 6, 1]), 16, 'counter get_size readable pre-alloc');
  assert.equal(await cmd(player, [65, 1, 6, 1]), 0, 'btngroup alloc guarded');
  assert.equal(await cmd(player, [65, 1, 6, -1, 2, 2]), 0, 'group start guarded');
  assert.equal(player.activeGroups.has(100002), false);
  // Property writes take the same guard tail: echo without storing (the
  // missing-parent convention), never undefined/unhandled.
  assert.equal(prop(player, [65, 1, 2, -1, 5, 4], 777), 777, 'object write guarded');
  assert.equal(player.systemObjects, undefined, 'no system object page created');
  assert.deepEqual(mainSnapshot(player), before, 'main stage untouched by guarded ops');
});

test('double alloc: TS alloc partition resets, native-preserved lists survive (0x5cb5f0)', async (t) => {
  const player = boot(t);
  wireQuakes(player);
  await setupMain(player);
  const before = mainSnapshot(player);
  const frontQuake = seedQuake(player, 'front', 1);
  await cmd(player, [65, 4]);
  await mutateExcall(player);
  await cmd(player, [65, 4]);
  // Partitions the web alloc resets (objects/flags/worlds/effects/btnsel/quakes):
  assert.equal(player.excallFlags.size, 0, 'flags cleared on re-alloc');
  assert.equal(player.worldsByPage.has(651), false);
  assert.equal(player.worldsByPage.has(652), false, 'world 652 cleared on re-alloc');
  assert.equal(player.btnSelItemsByPage.has(651), false, 'btnsel 651 cleared on re-alloc');
  assert.equal(player.btnSelItemsByPage.has(652), false, 'btnsel 652 cleared on re-alloc');
  assert.equal(player.systemObjects.size, 0, 'system objects replaced on re-alloc');
  for (const key of player.stageEffects.keys()) assert.ok(!key.startsWith('65.'));
  assert.equal(siglusQuakeCheck(player.display, 0, 'excall-front'), 0, 'EXCALL quake cleared');
  assert.equal(frontQuake.animation.cancelled, false, 'main quake survives re-alloc');
  assert.deepEqual(mainSnapshot(player), before, 'main stage unchanged across double alloc');
  // Native list-resize semantics (0x560cd0 / 0x5cba80 preserve, alloc leaf
  // never touches the font/joypad fields at +0x6e8/+0x74c/+0x858):
  assert.equal(player.systemCounters.get(3).from, 77, 'counter resize preserves value');
  assert.equal(await cmd(player, [65, 13, 88]), 'exfont', 'font name survives re-alloc');
  assert.equal(await cmd(player, [65, 13, 100]), 1, 'joypad override survives re-alloc');
  assert.equal(player.activeGroups.has(100002), true, 'btngroup state survives re-alloc');
  await cmd(player, [65, 5]);
  assertExcallEmpty(player);
  assert.deepEqual(mainSnapshot(player), before);
});

test('save taken inside EXCALL: checkpoint excludes the EXCALL partition, reload restores story only', async (t) => {
  const player = boot(t);
  wireQuakes(player);
  await setupMain(player);
  const before = restorableSnapshot(player);
  await cmd(player, [65, 4]);
  await mutateExcall(player);

  const blob = JSON.parse(JSON.stringify(player.captureSave(false, true, 0)));
  assert.deepEqual(
    (blob.worlds ?? []).map(([page]) => page),
    [38],
    'checkpoint carries story worlds only (no 651/652)',
  );
  assert.deepEqual(
    (blob.stageEffects ?? []).map(([key]) => key),
    ['38.0'],
    'checkpoint carries story effects only (no 65.*)',
  );
  assert.deepEqual(
    blob.stageEffectEvents ?? [],
    (blob.stageEffectEvents ?? []).filter(([k]) => !k.startsWith('65.')),
  );
  assert.ok(
    (blob.stageEffectEvents ?? []).every(([key]) => !key.startsWith('65.')),
    'checkpoint carries no EXCALL effect events',
  );
  assert.deepEqual(
    (blob.btnSelItems ?? []).map(([page]) => page),
    [38],
    'checkpoint carries story btnsel only',
  );
  assert.deepEqual(
    [...blob.excallFlags].sort((a, b) => a[0] - b[0]),
    [
      [0, 1280],
      [2, 41],
      [3, 42],
      [5, 99],
    ],
    'excall.f persists by design (bit-view word 1280)',
  );
  assert.ok(
    (blob.frameActions ?? []).every((action) => action.path[0] !== 65),
    'checkpoint carries no EXCALL frame actions (disc-124)',
  );

  // Disturb the story, then reload the checkpoint taken inside EXCALL.
  prop(player, [38, 2, -1, 10, 4], 999);
  await cmd(player, [40, -1, 3, 0], [1]);
  await player.restoreSave(blob);
  assert.equal(player.excallAllocated, false, 'load re-inits G_excall (0x6321f0)');
  assert.equal(await cmd(player, [65, 8]), 0);
  assertExcallEmpty(player, {flagsCleared: false});
  assert.deepEqual(restorableSnapshot(player), before, 'story state restored exactly');
  assert.equal(player.sceneCounters.size, 0, 'story counters restart on load (native)');
  assert.deepEqual(prop(player, [65, 7, -1, 2]), 41, 'excall.f restored from checkpoint');

  // Recapture: no EXCALL residue re-enters the checkpoint.
  const blob2 = JSON.parse(JSON.stringify(player.captureSave(false, true, 0)));
  assert.deepEqual(
    (blob2.worlds ?? []).map(([page]) => page),
    [38],
  );
  assert.deepEqual(
    (blob2.stageEffects ?? []).map(([key]) => key),
    ['38.0'],
  );
  assert.deepEqual(
    (blob2.btnSelItems ?? []).map(([page]) => page),
    [38],
  );
});

test('legacy blob carrying EXCALL worlds/effects/btnsel: restore drops the partition', async (t) => {
  const player = boot(t);
  wireQuakes(player);
  await setupMain(player);
  const before = restorableSnapshot(player);
  await cmd(player, [65, 4]);
  await mutateExcall(player);
  const blob = JSON.parse(JSON.stringify(player.captureSave(false, true, 0)));
  // Simulate a pre-fix checkpoint that serialized the live EXCALL partition.
  blob.worlds = [
    ...(blob.worlds ?? []),
    [
      651,
      [
        {
          values: [9, 9, 9, 9, 9, 9, 9, 9, 9],
          flags: [true],
          extra234: 1,
          extra238: 2,
          view240: 0,
          view244: 0,
          view24c: 0,
          extraBc: 0,
          extraC4: 0,
          extra114: 0,
          extra11c: 0,
          id0: 0,
        },
      ],
    ],
  ];
  blob.stageEffects = [...(blob.stageEffects ?? []), ['65.1.0', [[5, 200]]]];
  blob.stageEffectEvents = [
    ...(blob.stageEffectEvents ?? []),
    [
      '65.1.0',
      [[14, {mode: 1, from: 0, target: 5, duration: 100, delay: 0, easing: 0, elapsed: 3}]],
    ],
  ];
  blob.btnSelItems = [...(blob.btnSelItems ?? []), [651, [{name: 'stale'}]]];
  await cmd(player, [65, 5]);
  await player.restoreSave(blob);
  assertExcallEmpty(player, {flagsCleared: false});
  assert.deepEqual(restorableSnapshot(player), before, 'story restored, EXCALL partition dropped');
  assert.equal(prop(player, [65, 1, 8, -1, 0, 0]), 0, 'stale EXCALL world not readable');
});

function fakeAnim() {
  return {
    playState: 'running',
    currentTime: 0,
    cancelled: false,
    cancel() {
      this.cancelled = true;
      this.playState = 'idle';
    },
    pause() {
      if (this.playState === 'running') this.playState = 'paused';
    },
    play() {
      if (this.playState === 'paused') this.playState = 'running';
    },
    finish() {
      this.playState = 'finished';
    },
  };
}

function fakeTarget() {
  const target = {
    style: {},
    animations: [],
    animate() {
      const animation = fakeAnim();
      target.animations.push(animation);
      return animation;
    },
    getAnimations() {
      return target.animations;
    },
  };
  return target;
}

function makeQuakeState() {
  return {
    quakes: new Map(),
    sceneLayers: fakeTarget(),
    stageContent: fakeTarget(),
    layers: fakeTarget(),
    width: 800,
    height: 600,
    webglNow: () => NOW,
  };
}

test('EXCALL quakes: save excludes excall containers, restore never rebuilds them, clear is surgical', () => {
  const src = makeQuakeState();
  siglusStartQuake(src, 0, 100, 2, 0, 40, [1, 0], false, false, 'excall-front');
  siglusStartQuake(src, 1, 100, 2, 0, 40, [1, 0], false, false, 'excall-back');
  siglusStartQuake(src, 2, 100, 2, 0, 40, [1, 0], false, false, 'front');
  siglusStartQuake(src, 3, 100, 2, 0, 40, [1, 0]);
  const saved = siglusSaveQuakes(src, NOW);
  assert.deepEqual(
    saved.map((q) => q.container).sort(),
    ['front', 'screen'],
    'only story quakes serialize',
  );

  const excallEntry = src.quakes.get('excall-front:0');
  siglusClearExcallQuakes(src);
  assert.equal(src.quakes.has('excall-front:0'), false);
  assert.equal(src.quakes.has('excall-back:1'), false);
  assert.equal(excallEntry.animation.cancelled, true, 'EXCALL quake animation cancelled');
  assert.equal(src.quakes.has('front:2'), true, 'story quake survives EXCALL clear');
  assert.equal(src.quakes.has('screen:3'), true, 'screen quake survives EXCALL clear');

  const dst = makeQuakeState();
  siglusRestoreQuakes(
    dst,
    [
      ...saved,
      {
        slot: 0,
        container: 'excall-front',
        elapsed: 10,
        spec: {type: 0, period: 100, cycles: 2, decayCycles: 0, power: 40, direction: [1, 0]},
      },
    ],
    NOW,
  );
  assert.equal(dst.quakes.has('excall-front:0'), false, 'EXCALL checkpoint never rebuilds');
  assert.equal(dst.quakes.has('front:2'), true, 'story quake rebuilds');
  assert.equal(dst.quakes.has('screen:3'), true, 'screen quake rebuilds');
});

test('return-to-menu boundary: syscom return clears EXCALL like free (0x6321f0)', async (t) => {
  const player = boot(t);
  wireQuakes(player);
  await setupMain(player);
  const before = mainSnapshot(player);
  await cmd(player, [65, 4]);
  await mutateExcall(player);
  // Native return_to_menu re-inits G_excall through the same release path
  // (syscom-commands.ts:1809); drive it via the player release the router
  // free delegates to.
  await player.releaseSystemObjects();
  assertExcallEmpty(player);
  assert.deepEqual(mainSnapshot(player), before, 'main stage intact after menu return');
});

test('seeded fuzz: 40 EXCALL roundtrips (free / save-reload) never leak onto the story stage', async (t) => {
  const player = boot(t);
  wireQuakes(player);
  await setupMain(player);
  let seed = 0x5eed07;
  const rnd = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) | 0;
    return (seed >>> 0) / 0x100000000;
  };
  const int = (n) => Math.floor(rnd() * n);
  for (let iter = 0; iter < 40; iter++) {
    const before = mainSnapshot(player);
    const beforeRestorable = restorableSnapshot(player);
    assert.equal(await cmd(player, [65, 8]), 0, `iter ${iter}: unallocated at roundtrip start`);
    await cmd(player, [65, 4]);
    const flagStart = int(40);
    const flagVal = int(1000);
    await cmd(player, [65, 7, 1], [flagStart, flagVal, flagVal + 7]);
    prop(player, [65, 7, -1, int(90)], int(5000));
    await cmd(player, [65, 7, 2], [20 + int(80)]);
    await cmd(player, [65, 6, -1, int(16), 0], [int(10000)]);
    await cmd(player, [65, 1, 6, 1]);
    await cmd(player, [65, 1, 6, -1, int(8), 2]);
    await cmd(player, [65, 2, 6, -1, int(8), 10], [int(9)]);
    await cmd(player, [65, 1, 4, -1, int(4), 14, 0], [int(255), 10000, 0, 0]);
    prop(player, [65, 2, 4, -1, int(4), 5], int(255));
    await cmd(player, [65, 1, 8, 1]);
    prop(player, [65, 1, 8, -1, 0, int(9)], int(100000));
    await cmd(player, [65, 2, 8, 1]);
    await cmd(player, [65, 1, 5, 1], [int(4)]);
    await cmd(player, [65, 2, 5, 1], [int(4)]);
    prop(player, [65, 1, 2, -1, int(20), 4], int(5000));
    prop(player, [65, 2, 2, -1, int(20), 4], int(5000));
    await cmd(player, [65, 13, 87], [`font-${iter}`]);
    await cmd(player, [65, 13, 98], [int(2)]);
    seedQuake(player, 'excall-front', int(4));
    seedQuake(player, 'excall-back', int(4));
    player.frameActions.set('65.fuzz', {
      path: [65, 1, 53, -1, 0],
      scene: '__sys_menu',
      command: '$fuzz_tick',
      args: [],
      endTime: -1,
      started: NOW - 5,
      realTime: false,
    });
    player.frameActionCounters.set('65.fuzz', {start: NOW - 5, from: 0});

    assert.deepEqual(mainSnapshot(player), before, `iter ${iter}: main untouched during EXCALL`);

    let flagsCleared = true;
    if (iter % 3 === 2) {
      flagsCleared = false;
      const blob = JSON.parse(JSON.stringify(player.captureSave(false, true, 0)));
      assert.ok(
        (blob.worlds ?? []).every(([page]) => page !== 651 && page !== 652),
        `iter ${iter}: checkpoint has no EXCALL worlds`,
      );
      assert.ok(
        (blob.stageEffects ?? []).every(([key]) => !key.startsWith('65.')),
        `iter ${iter}: checkpoint has no EXCALL effects`,
      );
      await player.restoreSave(blob);
      assert.deepEqual(
        restorableSnapshot(player),
        beforeRestorable,
        `iter ${iter}: story restored exactly after reload`,
      );
      assert.equal(player.sceneCounters.size, 0, `iter ${iter}: counters restart on load`);
      // Rebuild the interrupted story fixtures the load legitimately reset.
      await setupMain(player);
    } else {
      assert.equal(await cmd(player, [65, 5]), 0, `iter ${iter}: free`);
      assert.deepEqual(mainSnapshot(player), before, `iter ${iter}: main untouched after free`);
    }
    assertExcallEmpty(player, {flagsCleared});
    assert.equal(player.sceneCounters.get(3)?.from, 55, `iter ${iter}: story counter preserved`);
  }
});
