/**
 * Minigame graphic lookup patterns reported by
 * `node tools/siglus-anemoi-sweep.mjs --minigames` (297 scene/graphic pairs):
 * disabled HHP/UMA scenes request `__mng_hp_*` / `__mng_ur_*` / `_mng_*`
 * assets that the retail installation does not ship, and direct entry to
 * 102_小詠play05ミニゲーム builds `bs0_1_*` portrait composites from
 * uninitialized caller variables. Native semantics (anemoi SiglusEngine.exe,
 * `/usr/bin/objdump -d --x86-asm-syntax=intel`): the album loader at
 * 0x636220 calls the lookup at 0x63633f, tests its success byte at
 * 0x636347, and on failure zeroes the album at 0x6363a0..0x6363a6 — missing
 * assets yield an empty result, never a guessed substitute. The runtime
 * seams below must reproduce that, plus the split-cut / embedded-cut /
 * loose-file / composite-layer resolutions the sweep now mirrors.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  siglusGraphicCutCount,
  siglusObjectGraphic,
  siglusResource,
  siglusSetG00Buffer,
} from '../dist/engines/siglus/display-graphics.js';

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

test('minigame graphics: retail-absent __mng_*/_mng_* names resolve to empty (native 0x636220)', async () => {
  const state = makeState();
  for (const name of [
    '__mng_hp_rewards_item_btn0',
    '__mng_hp_levelup_bg',
    '__mng_hp_pause_bg',
    '__mng_ur_barn_bg',
    '__mng_ur_library_uma_btn00',
    '_mng_df_ready_bg',
    '_mng_ur_race_bg00',
    '__mng_ur_library_scroll_mask',
    '__mng_ur_paddock_practice_mask',
    'sample_test',
    'urace_library_new_mark',
  ]) {
    assert.equal(await siglusObjectGraphic(state, name, 0), undefined, name);
    assert.equal(await siglusGraphicCutCount(state, name), 0, name);
  }
});

test('minigame graphics: bs0_ portrait composite with absent layers fails as a whole, no bs2_ guess', async () => {
  const state = makeState();
  // Exact patterns from 102_小詠play05ミニゲーム direct entry. The bs2_ky1
  // files exist in the retail install, but native object loading has no
  // size-prefix substitution, so the composite must still fail.
  state.files.set('g00/bs2_ky1_base11.g00', dummyFile);
  state.files.set('g00/bs2_ky1_face001.g00', dummyFile);
  for (const spec of [
    'bs0_1_base01(0, 0, 0) | bs0_1_face1(0, 0, 18)',
    'bs0_1_base03(0, 0, 0) | bs0_1_face1(0, 0, 14)',
    'bs0_1_base01(0, 0, 0) | bs0_1_face1(0, 0, 1)',
  ]) {
    assert.equal(await siglusObjectGraphic(state, spec, 0), undefined, spec);
  }
});

test('minigame graphics: split files, embedded cuts, and composite-layer clamping', async () => {
  const calls = [];
  const state = makeState({
    files: new Map([
      ['g00/atlas.g00', dummyFile],
      ['g00/atlas___001.g00', dummyFile],
    ]),
    resource: async (name) => ({count: name === 'face' ? 20 : 4}),
    graphic: async (name, pattern = 0) => {
      calls.push([name, pattern]);
      return {name, pattern, width: 10, height: 10, x: 0, y: 0, centerX: 0, centerY: 0, image: {}};
    },
  });
  // Embedded cut: literal atlas___002 absent, atlas atlas cut 2 exists.
  assert.deepEqual(
    (({name, pattern}) => ({name, pattern}))(await siglusObjectGraphic(state, 'atlas___002', 0)),
    {name: 'atlas', pattern: 2},
  );
  // Split file for the requested pattern short-circuits to its own graphic.
  assert.deepEqual(
    (({name, pattern}) => ({name, pattern}))(await siglusObjectGraphic(state, 'atlas', 1)),
    {name: 'atlas___001', pattern: 0},
  );
  // Composite layers clamp out-of-range cuts instead of failing
  // (face1(0,0,18)-style layers); ordinary objects reject them.
  assert.equal((await siglusObjectGraphic(state, 'face', 18, true)).pattern, 18);
  assert.equal((await siglusObjectGraphic(state, 'face', 99, true)).pattern, 19);
  assert.equal((await siglusObjectGraphic(state, 'face', -1, true)).pattern, 0);
  assert.equal(await siglusObjectGraphic(state, 'face', 99), undefined);
  assert.equal(await siglusObjectGraphic(state, 'face', -1), undefined);
  assert.ok(calls.length >= 5);
});

test('minigame graphics: loose root images resolve at pattern 0 and never shadow a g00', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  const seen = [];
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

    // An existing g00/<name>.g00 wins over the loose root file.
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

test('minigame graphics: G00BUF slot retention reuses the loaded resource and drops missing names', async () => {
  let reads = 0;
  const image = {count: 1};
  const state = makeState({
    files: new Map([['g00/bg001_01.g00', dummyFile]]),
    readG00: async () => {
      reads++;
      return image;
    },
  });
  await siglusSetG00Buffer(state, 0, 'bg001_01');
  assert.equal(state.g00Buffers.get(0).path, 'g00/bg001_01.g00');
  state.media.clear();
  assert.equal(await siglusResource(state, 'bg001_01'), image);
  assert.equal(reads, 1, 'buffered resource is reused, not re-read');

  // Missing buffer names clear the slot (native 0x5d1050 retention is
  // only for successfully loaded shared resources).
  const missing = makeState();
  await siglusSetG00Buffer(missing, 0, '__mng_ur_barn_bg');
  assert.equal(missing.g00Buffers.size, 0);
  assert.equal(await siglusObjectGraphic(missing, '__mng_ur_barn_bg', 0), undefined);
});
