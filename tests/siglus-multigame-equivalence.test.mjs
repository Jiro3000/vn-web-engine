import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {
  bootHeadlessGame,
  loadHeadlessGame,
  resolveGameDataDir,
} from './helpers/siglus-headless-boot.mjs';

/**
 * Multi-game headless start/dialogue/save/load equivalence across the
 * installed Siglus corpus (tools/siglus-inventory/corpus.json).
 *
 * Each game boots a headless SiglusPlayer (tests/helpers/siglus-headless-boot.mjs,
 * adapted from tools/siglus-anemoi-sweep.mjs) from a data-derived entry
 * scene — the Gameexe START_SCENE first, then pack-order story scenes —
 * and must reach a bounded dialogue budget with zero crashes, zero
 * non-finite object geometry, and exact captureSave -> JSON ->
 * restoreSave -> captureSave round-trips at a frozen clock. Native
 * references: the sweep frame clock keeps deadline waits at the native
 * cadence (1.1.141.3 timewait 0x54ffec / timewait_key 0x550057); the
 * synthetic input presents every sampled op (native mouse/key reads
 * 0x552e20/0x553230, confirm keys 0xa87540) because input-wait loops such
 * as tsukikana _00effects poll on_down_up (op 5); save/load equivalence
 * follows the per-object serializer 0x5f67e0 / loader 0x5f8900 pinned for
 * 1.1.141.3 in tests/siglus-save-equivalence.test.mjs.
 *
 * Games whose directories are not mounted skip cleanly.
 */

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url), 'utf8'),
);

const MAX_PAGES = 60;
const VERIFY_SAVE_AT_PAGES = new Set([10, 25, 50, 60]);

function entryCandidates(game) {
  const start = game.config.get('START_SCENE')?.split('"')[1];
  const candidates = [];
  if (start) candidates.push(start);
  // Pack-order scenes that are not library/system scenes (leading '_' in
  // Siglus packs). Purely a boot-entry search order; engine behaviour is
  // never selected by scene or game name.
  for (const name of game.pack.sceneNames) {
    if (!name.startsWith('_')) candidates.push(name);
  }
  for (const name of game.pack.sceneNames) {
    if (/story/i.test(name)) candidates.push(name);
  }
  return [...new Set(candidates)].slice(0, 6);
}

test('multigame-equivalence: corpus PE identities match the pinned digests', () => {
  for (const binary of corpus.binaries) {
    const exePath = binary.exePath;
    const skip = !fs.existsSync(exePath);
    if (skip) continue;
    const bytes = fs.readFileSync(exePath);
    // FORTUNE×WORLD ships an SdWrap stub around the real PE32 payload;
    // the corpus records the embedded payload digest and offset.
    const analyzed =
      binary.containerKind === 'sdwrap-embedded-pe'
        ? bytes.subarray(Number(binary.embeddedPeOffset))
        : bytes;
    assert.equal(
      createHash('sha256').update(analyzed).digest('hex'),
      binary.analyzedSha256,
      `${binary.id} SiglusEngine.exe identity`,
    );
  }
});

for (const binary of corpus.binaries) {
  const dataDir = resolveGameDataDir(binary.gameDir);
  test(
    `multigame-equivalence: ${binary.id} headless boot/dialogue/save-load (${binary.fileVersion})`,
    {skip: dataDir === null},
    async () => {
      const {game, files, getG00Meta} = await loadHeadlessGame(dataDir);

      // Probe data-derived entry scenes with a small page budget; the
      // first entry that reaches steady dialogue without crashing wins.
      // Some titles poll their title menu indefinitely headless (anemoi
      // _start) or need one scene of init first (anemoi 010_...0701), so
      // the probe order falls back through pack-order story scenes.
      let entryScene = null;
      const probeSummary = [];
      for (const candidate of entryCandidates(game)) {
        const probe = await bootHeadlessGame(game, files, getG00Meta, {
          entryScene: candidate,
          maxPages: 12,
          maxCommands: 9000,
          timeoutMs: 1500,
          verifySaveAtPages: new Set(),
        });
        probeSummary.push(
          `${candidate}:pages=${probe.pages},stopped=${probe.stoppedReason},err=${probe.runtimeError?.split('\n')[0] ?? 'none'}`,
        );
        if (probe.pages >= 10 && !probe.runtimeError) {
          entryScene = candidate;
          break;
        }
      }
      assert.ok(entryScene, `no entry scene reached dialogue (${probeSummary.join('; ')})`);

      const run = (maxPollTicks) =>
        bootHeadlessGame(game, files, getG00Meta, {
          entryScene,
          maxPages: MAX_PAGES,
          maxCommands: 160000,
          timeoutMs: 8000,
          maxPollTicks,
          verifySaveAtPages: VERIFY_SAVE_AT_PAGES,
        });

      let result = await run(600);
      // A long legitimate non-page stretch (e.g. angel-beats gallery-data
      // setup in _sc_sys_set_gsd) can exhaust the consecutive-poll budget
      // without any crash or state divergence; retry once with a wide
      // budget, still bounded by commands and wall-clock timeout.
      if (result.stoppedReason === 'maxPollTicks' && !result.runtimeError) {
        result = await run(20000);
      }

      assert.equal(result.runtimeError, null, `${binary.id} crashed: ${result.runtimeError}`);
      assert.ok(
        result.pages >= 50,
        `${binary.id} reached only ${result.pages} pages (stopped: ${result.stoppedReason})`,
      );
      assert.deepEqual(
        result.nanViolations,
        [],
        `${binary.id} non-finite object geometry: ${result.nanViolations.slice(0, 5).join('; ')}`,
      );
      assert.deepEqual(
        result.saveDiffFailures,
        [],
        `${binary.id} save round-trip diverged: ${JSON.stringify(result.saveDiffFailures).slice(0, 600)}`,
      );
      assert.deepEqual(
        result.unknownDisplayMethods,
        [],
        `${binary.id} unknown display methods: ${result.unknownDisplayMethods.join(', ')}`,
      );
      assert.equal(
        result.player.display._missingGraphics.size,
        0,
        `${binary.id} missing graphics: ${[...result.player.display._missingGraphics].slice(0, 5).join('; ')}`,
      );
      assert.equal(
        result.player.unhandledCommands.size,
        0,
        `${binary.id} unhandled commands: ${[...result.player.unhandledCommands.keys()].slice(0, 5).join(', ')}`,
      );
      assert.equal(
        result.player.unhandledProperties.size,
        0,
        `${binary.id} unhandled properties: ${[...result.player.unhandledProperties.keys()].slice(0, 5).join(', ')}`,
      );
    },
  );
}
