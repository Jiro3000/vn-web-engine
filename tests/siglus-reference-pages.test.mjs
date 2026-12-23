import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {siglusTimewaitCommand} from '../dist/engines/siglus/system-commands.js';
import {
  createSweepFrameClock,
  makeSweepDelay,
  SWEEP_FRAME_SLICE_MS,
} from '../tools/siglus-sweep-clock.mjs';

// Regression coverage for the `--reference-pages` maxPollTicks failure:
// `010_プロローグ0709` reached a 1833 ms timewait_key in `__lib_bs` while
// two looping frame actions were active. The engine wait is a deadline
// loop that ticks frame actions per 16 ms slice (native 0x54ffec /
// 0x550057); the sweep's instant-return delay stub held
// performance.now() frozen, so the loop busy-spun past the poll cap
// inside one wall-clock window. The driver fix is the virtual frame
// clock in tools/siglus-sweep-clock.mjs; the engine was not changed.

// --- Native PE pin (same optional-corpus pattern as siglus-native-contracts) ---
const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const optional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);

function openAnemoi() {
  const bytes = fs.readFileSync(exe);
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
  );
  const image = PeImage.parse(bytes);
  assert.equal(image.imageBase, 0x400000n);
  const offset = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
  const u32 = (va) => bytes.readUInt32LE(offset(va, 4));
  const u8 = (va) => bytes[offset(va, 1)];
  const bodyHash = (va, size) => {
    const start = offset(va, size);
    return createHash('sha256')
      .update(bytes.subarray(start, start + size))
      .digest('hex');
  };
  return {u32, u8, bodyHash};
}

test(
  'Anemoi timewait/timewait_key descriptors match the lifted PE (0x54ffec/0x550057)',
  {skip: optional},
  () => {
    const {u32, u8, bodyHash} = openAnemoi();
    // Both cases and their shared tail, up to the next case at 0x550072.
    assert.equal(
      bodyHash(0x54ffec, 0x86),
      '472855831141e2c27f09707eef0e62314aa11799e56940fceff3b8f0fb104d3e',
    );
    // 0x550007: wait descriptor type 0x14 (mov dword [ebp-0x268], 0x14).
    assert.equal(u32(0x55000d), 0x14);
    // 0x550014: deadline base = [0xae1a88]; 0x550019 adds it to int32 arg0,
    // 0x550022 stores the deadline. The wait is deadline-based, not a
    // tick-count loop, so a headless driver must advance the clock.
    assert.equal(u32(0x550015), 0xae1a88);
    // 0x550069 (timewait_key only): skippable byte = 1 at [ebp-0x128].
    assert.equal(u8(0x55006f), 1);
  },
);

// --- Sweep frame clock -------------------------------------------------------

test('sweep frame clock advances only by finite positive slices and restores', () => {
  let wall = 1000;
  const perf = {now: () => wall};
  const clock = createSweepFrameClock(perf);
  assert.equal(clock.now(), 1000);
  clock.advance(16);
  assert.equal(clock.now(), 1016);
  clock.advance(undefined);
  clock.advance(-5);
  clock.advance(Number.NaN);
  assert.equal(clock.now(), 1016);
  assert.equal(clock.offset, 16);
  clock.install();
  wall = 2000;
  assert.equal(perf.now(), 2016);
  clock.restore();
  assert.equal(perf.now(), 2000);
  assert.equal(SWEEP_FRAME_SLICE_MS, 16);
});

test('fixed replay clock ignores host load between frame advances', () => {
  let wall = 80;
  const perf = {now: () => wall};
  const clock = createSweepFrameClock(perf, {startMs: 1000}).install();
  wall += 500;
  assert.equal(perf.now(), 1000);
  clock.advance(16);
  wall += 500;
  assert.equal(perf.now(), 1016);
  clock.restore();
  assert.equal(perf.now(), wall);
});

const timewaitCmd = (ms) => ({path: [55], args: [ms], named: [], scene: '__lib_bs', line: 1429});
const tickingState = (delay, tickFrameActions) => ({
  needsFrameTick: true,
  skipping: false,
  objectsDirty: false,
  tickFrameActions,
  renderObjects: async () => {},
  delay,
});

test('1833ms timewait spins past the poll cap with an instant stub but ticks 115 times with the frame clock', async () => {
  // Old sweep stub: return 0 immediately, performance.now() untouched.
  // The deadline loop re-ticks frame actions until the poll cap aborts
  // it, which is exactly the reported maxPollTicks failure.
  let polls = 0;
  let oldTicks = 0;
  const oldDelay = async () => {
    if (++polls > 600) throw new Error('SWEEP_LIMIT');
    return 0;
  };
  await assert.rejects(
    siglusTimewaitCommand(
      tickingState(oldDelay, async () => {
        oldTicks++;
      }),
      true,
      timewaitCmd(1833),
    ),
    /SWEEP_LIMIT/,
  );
  assert.equal(polls, 601);
  assert.ok(oldTicks >= 600);

  // Clock-backed stub: each 16 ms slice advances performance.now(), so
  // the same wait completes after ceil(1833/16) = 115 frame ticks.
  const clock = createSweepFrameClock();
  clock.install();
  try {
    let ticks = 0;
    const start = performance.now();
    const delay = makeSweepDelay(clock, () => {});
    const result = await siglusTimewaitCommand(
      tickingState(delay, async () => {
        ticks++;
      }),
      true,
      timewaitCmd(1833),
    );
    assert.equal(result, 0);
    assert.ok(ticks >= 110 && ticks <= 115, `expected ~115 frame ticks, got ${ticks}`);
    const elapsed = performance.now() - start;
    assert.ok(
      elapsed >= 1833 && elapsed < 1900,
      `expected >=1833ms elapsed under virtual clock, got ${elapsed}`,
    );
  } finally {
    clock.restore();
  }
});

test('cumulative cinematic waits between pages stay under the consecutive-poll budget', async () => {
  // Spica reference shape (020_スピカ0009 to page 14): several legit
  // timewaits whose slices sum past 600, with page waits in between.
  // The budget counts polls since the last page, so progress resets it
  // while a genuinely stuck scene (no page reached) still aborts.
  const clock = createSweepFrameClock();
  clock.install();
  try {
    let pollsSincePage = 0;
    let maxStretch = 0;
    let total = 0;
    const delay = makeSweepDelay(clock, () => {
      pollsSincePage++;
      total++;
      maxStretch = Math.max(maxStretch, pollsSincePage);
      assert.ok(pollsSincePage <= 600, 'consecutive poll budget exceeded');
    });
    const state = tickingState(delay, async () => {});
    for (const ms of [3200, 1000, 3000, 1765, 1500]) {
      assert.equal(await siglusTimewaitCommand(state, false, timewaitCmd(ms)), 0);
      pollsSincePage = 0; // pageInput progress in the real sweep driver
    }
    assert.ok(total > 600, `expected cumulative ticks past 600, got ${total}`);
    assert.equal(maxStretch, 200);
  } finally {
    clock.restore();
  }
});

test('sweep driver wires the frame clock into delay/nextInput and resets polls on page progress', () => {
  // The sweep script runs main() on import, so the driver wiring at the
  // bug site is pinned by source instead of by importing it.
  const src = fs.readFileSync(new URL('../tools/siglus-anemoi-sweep.mjs', import.meta.url), 'utf8');
  assert.match(src, /createSweepFrameClock\(\)/);
  assert.match(src, /makeSweepDelay\(frameClock/);
  assert.match(src, /frameClock\.advance\(SWEEP_FRAME_SLICE_MS\)/);
  assert.match(src, /frameClock\.install\(\)/);
  assert.match(src, /frameClock\.restore\(\)/);
  // Poll budget is progress-aware, not raised by default: the cap
  // parameter defaults to 600 (deep minigame runs pass a larger explicit
  // budget) and the reset sits in pageInput, before the reference-page
  // check runs.
  assert.match(src, /maxPollTicks = 600/);
  assert.match(src, /pollTicks > maxPollTicks/);
  assert.match(src, /pollTicks = 0;[\s\S]{0,300}onPageWait/);
});
