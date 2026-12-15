import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {siglusHistoryCapacity} from '../dist/engines/siglus/backlog-state.js';
import {siglusSaveCount} from '../dist/engines/siglus/save-slots.js';
import {
  bootHeadlessGame,
  createHeadlessPlayer,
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
 *
 * Mid-state fuzz (page-8 hook below): at ordinary dialogue pages the
 * verify above only exercises capture/restore at a page wait. Saves taken
 * mid-choice (active button groups / decisions / selection checkpoints),
 * mid-EXCALL (system-call depth, excall flags, 65.* and modal frame
 * actions), mid-wipe (pending wipe run + key-wait mode), mid-movie
 * (playing object movies) and mid-backlog (ring past the per-title
 * MESSAGE_BACK_SAVE.CNT slice) must round-trip through JSON: the saved
 * story state survives verbatim (object serializer 0x5f67e0 / loader
 * 0x5f8900, frame-action pair 0x5d0130/0x5d0250, history gate 0x65a905),
 * EXCALL/modal actions stay outside the story slot, and the load-time
 * reinitialization (0x6321f0 -> 0x5bb740) clears group decisions,
 * selection saves, the pending wipe and the wipe key-wait mode
 * (native wait_wipe leaf 0x6b3800: mode test 0x6b386b, cmp 1 0x6b3874,
 * config byte [cfg+0x196] 0x6b3883 — the -1 sentinel falls through to
 * the config byte). Every expectation is derived from the mounted
 * title's Gameexe.dat / pack (save counts, history capacity, a real
 * mov/*.omv stem, the live frame scene), never from a display name.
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

const jsonClone = (v) => JSON.parse(JSON.stringify(v));

function normalizeSnapshotForDiff(snap) {
  const clone = jsonClone(snap);
  const scrub = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) scrub(item);
      return;
    }
    if ('elapsed' in node && typeof node.elapsed === 'number') node.elapsed = 0;
    for (const k of Object.keys(node)) scrub(node[k]);
  };
  delete clone.historyPoints;
  scrub(clone);
  return clone;
}

function deepDiffPaths(a, b, path = '$', out = []) {
  if (out.length >= 12) return out;
  if (Object.is(a, b)) return out;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') {
    out.push(`${path}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
    return out;
  }
  if (Array.isArray(a) !== Array.isArray(b)) {
    out.push(`${path}: array mismatch`);
    return out;
  }
  if (Array.isArray(a)) {
    if (a.length !== b.length) out.push(`${path}.length: ${a.length} !== ${b.length}`);
    for (let i = 0; i < Math.min(a.length, b.length); i++)
      deepDiffPaths(a[i], b[i], `${path}[${i}]`, out);
    return out;
  }
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!(k in a)) out.push(`${path}.${k}: missing before`);
    else if (!(k in b)) out.push(`${path}.${k}: lost after`);
    else deepDiffPaths(a[k], b[k], `${path}.${k}`, out);
  }
  return out;
}

// Deterministic PRNG for the seeded iteration (mulberry32); the seed is a
// constant, never derived from a title name.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const fuzzObject = (overrides = {}) => ({
  type: 1,
  name: 'bg.bmp',
  frames: [],
  x: 1,
  y: 2,
  visible: true,
  layer: 0,
  order: 0,
  pattern: 0,
  transparency: 255,
  ...overrides,
});

function snapshotTransient(player) {
  return {
    activeGroups: [...player.activeGroups].sort((a, b) => a - b),
    cancelGroups: [...player.cancelGroups].sort((a, b) => a - b),
    decisions: [...player.decisions.entries()].sort((x, y) => x[0] - y[0]),
    groupCancelSe: [...(player.groupCancelSe ?? [])].sort((x, y) => x[0] - y[0]),
    lastGroupResults: [...(player.lastGroupResults ?? [])].sort((x, y) => x[0] - y[0]),
    groupHitNos: [...(player.groupHitNos ?? [])].sort((x, y) => x[0] - y[0]),
    pendingButtonCalls: player.pendingButtonCalls.length,
    selectionSaves: player.selectionSaves.length,
    stagedSelectionSave: player.stagedSelectionSave === undefined ? 'undef' : 'SET',
    backButtonGroups: [...player.backButtonGroups.entries()],
    excallAllocated: player.excallAllocated,
    systemCallDepth: player.systemCallDepth,
    systemObjects: player.systemObjects === undefined ? 'undef' : player.systemObjects.size,
    excallFlags: [...player.excallFlags.entries()],
    frameActionKeys: [...player.frameActions.keys()].sort(),
    pendingWipe: player.pendingWipe === undefined ? 'undef' : 'SET',
    pendingLoadWipe: player.pendingLoadWipe,
    wipeKeyWaitMode: player.wipeKeyWaitMode,
    pendingBackground: player.pendingBackground === undefined ? 'undef' : 'SET',
    stagedBackground: player.stagedBackground === undefined ? 'undef' : 'SET',
    tickingFrameActions: player.tickingFrameActions,
    backlogLen: player.backlog.length,
    backlogFirstText: player.backlog[0]?.text?.[0]?.text ?? null,
    backlogLastText: player.backlog.at(-1)?.text?.[0]?.text ?? null,
    msgbackCurrentPointId: player.msgbackCurrentPoint?.id ?? null,
    historyNext: player.historyNext,
    objectMovies: player.objectMovies?.size ?? 0,
  };
}

function moviePlaybackOf(save, objectId) {
  const entry = save.stageObjects?.[0]?.find(([id]) => id === objectId);
  if (!entry) return null;
  const obj = entry[1];
  return {
    top: obj.moviePlayback ?? null,
    child: obj.children?.find(([id]) => id === 0)?.[1]?.moviePlayback ?? null,
  };
}

/**
 * Inject mid-choice / mid-EXCALL / mid-wipe / mid-movie / mid-backlog
 * state into the live player at a dialogue page, then require
 * captureSave -> JSON -> restoreSave -> captureSave idempotency (the
 * first restore absorbs the intentional load effects: closed message
 * for waitsForInput=false, LOAD_AFTER_CALL script, consumed faces) and
 * the load-reset invariants for every transient field. Returns plain
 * JSON-safe report data for the per-title assertions.
 */
async function runMidStateFuzz(player, game, files) {
  const frozen = performance.now();
  const origNow = performance.now;
  const origWait = player.waitAtPage;
  let resolveWipe;
  const wipeRun = new Promise((resolve) => {
    resolveWipe = resolve;
  });
  performance.now = () => frozen;
  player.waitAtPage = async () => {};
  try {
    const sceneName = player.vm.frames.at(-1)?.scene?.name ?? '';
    const saveCnt = siglusSaveCount({game}, 'MESSAGE_BACK_SAVE.CNT', 0, 10000);
    const injectedLen = saveCnt > 0 ? saveCnt + 3 : 5;
    const realMov = [...files.keys()].filter((k) => /^mov\/[^/]+\.omv$/.test(k)).sort()[0];
    const movName = realMov ? realMov.slice(4, -4) : null;

    // Mid-choice: two active groups (one decided, one pending), a staged
    // selection checkpoint and a pending button call.
    player.activeGroups.add(9101);
    player.activeGroups.add(9102);
    player.cancelGroups.add(9101);
    player.decisions.set(9102, 5);
    player.groupCancelSe?.set(9101, 3);
    player.lastGroupResults?.set(9102, 1);
    player.lastGroupActions?.set(9102, 5);
    player.groupHitNos?.set(9101, 2);
    player.groupPushedNos?.set(9101, 1);
    player.pendingButtonCalls.push({scene: sceneName, command: 'fuzzcb'});
    const selSave = jsonClone(player.captureSave(false, true, 0));
    player.selectionSaves.push(selSave);
    player.stagedSelectionSave = selSave;
    player.backButtonGroups.set(9103, true);
    // Mid-EXCALL: allocated system stage, depth, flags, and 65.*/modal
    // frame actions beside one story action (37.*) with a live counter.
    player.excallAllocated = true;
    player.systemCallDepth = 1;
    player.excallFlags.set(3, 1);
    player.excallFlags.set(7, 0);
    player.systemObjects = new Map([
      [1, fuzzObject({name: 'sysbtn', button: {id: 1, group: 100001}})],
    ]);
    player.frameActions.set('65.0', {
      path: [65, 0],
      scene: sceneName,
      command: 'fuzzcb_missing_xyz',
      args: [],
      endTime: 10,
      realTime: true,
      started: frozen - 10,
      modalFront: false,
    });
    player.frameActions.set('modal:1', {
      path: [38, 0],
      scene: sceneName,
      command: 'fuzzcb_missing_xyz',
      args: [],
      endTime: 5,
      realTime: false,
      started: frozen - 10,
      modalFront: true,
    });
    player.frameActions.set('37.424242.0', {
      path: [37, 424242, 0],
      scene: sceneName,
      command: 'fuzzcb_missing_xyz',
      args: [1, 'x'],
      endTime: 1000,
      realTime: false,
      started: frozen - 200,
      modalFront: false,
    });
    player.frameActionCounters.set('37.424242.0', {
      start: frozen - 150,
      from: 5,
      range: {to: 100, duration: 1000, loop: true},
    });
    player.frameActionCounters.set('65.0', {start: frozen - 5, from: 0});
    // Mid-wipe: background wipe run (key-wait mode 1), load-wipe arm and
    // staged backgrounds.
    player.pendingWipe = wipeRun;
    player.pendingLoadWipe = true;
    player.wipeKeyWaitMode = 1;
    player.pendingBackground = {name: 'pending-bg'};
    player.stagedBackground = {name: 'staged-bg'};
    player.tickingFrameActions = true;
    // Mid-movie: playing top-level clip (rawTime 820) and a prepared
    // looping child clip (rawTime 3013), on a real mov/ stem.
    if (movName) {
      player.objects[0].set(
        424242,
        fuzzObject({
          name: movName,
          movieMeta: {loop: false, autoFree: false, readyOnly: false},
          movie: {rawTime: 820, playing: true},
          positionEvents: {
            x: {
              from: 10,
              started: frozen - 30,
              time: {duration: 100, delay: 0, iterations: Infinity},
            },
          },
          children: new Map([
            [
              0,
              fuzzObject({
                name: movName,
                movieMeta: {loop: true, autoFree: true, readyOnly: true},
                movie: {rawTime: 3013, playing: false},
              }),
            ],
          ]),
        }),
      );
    }
    // Mid-backlog: ring longer than the title's MESSAGE_BACK_SAVE.CNT
    // slice, with checkpoint points pinned mid-ring and at the tail.
    const origBacklog = player.backlog;
    const origMsgbackPoint = player.msgbackCurrentPoint;
    const origHistoryNext = player.historyNext;
    const entries = [];
    for (let i = 0; i < injectedLen; i++)
      entries.push({name: 'F', text: [{text: `fuzz-${i}`}], voices: []});
    player.backlog = entries;
    const ptMid = {id: 'pt-mid'};
    const ptLast = {id: 'pt-last'};
    player.historyPoints.set(entries[Math.floor(injectedLen / 2)], ptMid);
    player.historyPoints.set(entries[injectedLen - 1], ptLast);
    player.msgbackCurrentPoint = ptMid;
    player.historyNext = true;

    const s0 = jsonClone(player.captureSave(false, true, 0));
    // Post-capture live mutations must not leak into the JSON slot.
    if (player.backlog[0]) player.backlog[0].text[0].text = 'mutated-after-capture';
    player.objects[0].delete(424242);
    player.activeGroups.add(7777);

    await player.restoreSave({...s0, waitsForInput: false});
    const live = snapshotTransient(player);
    const sA = jsonClone(player.captureSave(false, true, 0));
    await player.restoreSave({...sA, waitsForInput: false});
    const sB = jsonClone(player.captureSave(false, true, 0));
    const report = {
      live,
      diffsAB: deepDiffPaths(normalizeSnapshotForDiff(sA), normalizeSnapshotForDiff(sB)),
      s0: {
        historyLen: s0.history?.length ?? 0,
        historyFirstText: s0.history?.[0]?.text?.[0]?.text ?? null,
        frameActionPaths: (s0.frameActions ?? []).map((a) => a.path.join('.')),
        excallFlags: s0.excallFlags ?? [],
        backButtonGroups: s0.controls?.backButtonGroups ?? [],
        movie: movName ? moviePlaybackOf(s0, 424242) : null,
      },
      sA: {movie: movName ? moviePlaybackOf(sA, 424242) : null},
      injectedLen,
      saveCnt,
      historyCapacity: siglusHistoryCapacity(game.config),
      movName,
    };

    // Seeded iteration: randomized group ids, system depth, wipe mode
    // and excall flags over a second capture/restore cycle.
    const rnd = mulberry32(0x5eed);
    const group = 20000 + Math.floor(rnd() * 1000);
    player.activeGroups.add(group);
    player.cancelGroups.add(group);
    player.decisions.set(group, Math.floor(rnd() * 9));
    player.pendingButtonCalls.push({scene: sceneName, command: 'fuzzcb'});
    player.systemCallDepth = 1 + Math.floor(rnd() * 3);
    player.wipeKeyWaitMode = rnd() < 0.5 ? 0 : 1;
    player.tickingFrameActions = true;
    player.excallAllocated = true;
    player.excallFlags.set(11, Math.floor(rnd() * 100));
    const sC = jsonClone(player.captureSave(false, true, 0));
    await player.restoreSave({...sC, waitsForInput: false});
    const seededLive = snapshotTransient(player);
    const sD = jsonClone(player.captureSave(false, true, 0));
    await player.restoreSave({...sD, waitsForInput: false});
    const sE = jsonClone(player.captureSave(false, true, 0));
    report.seeded = {
      live: seededLive,
      diffs: deepDiffPaths(normalizeSnapshotForDiff(sD), normalizeSnapshotForDiff(sE)),
      excallFlags: sC.excallFlags ?? [],
    };
    // Remove the injected live artifacts so the surrounding boot (NaN
    // geometry scan, later page verifies) sees only story state; the
    // round-trip evidence is already captured in the report above.
    player.objects[0].delete(424242);
    player.frameActions.delete('37.424242.0');
    player.frameActionCounters.delete('37.424242.0');
    player.backlog = origBacklog;
    player.msgbackCurrentPoint = origMsgbackPoint;
    player.historyNext = origHistoryNext;
    return report;
  } finally {
    resolveWipe();
    performance.now = origNow;
    player.waitAtPage = origWait;
  }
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

const mountedSaveKeys = [];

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

      assert.ok(
        !mountedSaveKeys.some(([, key]) => key === game.saveKey),
        `${binary.id} save key collides with an earlier mounted title (slot/settings isolation)`,
      );
      mountedSaveKeys.push([binary.id, game.saveKey]);

      // Mid-state fuzz fires once at page 8 of the main run (the retry
      // below re-creates the hook with a fresh player and overwrites
      // the report). Page-wait save verification above stays in force.
      let midFuzz = null;
      const run = (maxPollTicks, timeoutMs = 8000) => {
        let fired = false;
        return bootHeadlessGame(game, files, getG00Meta, {
          entryScene,
          maxPages: MAX_PAGES,
          maxCommands: 160000,
          timeoutMs,
          maxPollTicks,
          verifySaveAtPages: VERIFY_SAVE_AT_PAGES,
          onPageWait: async (player, pages) => {
            if (fired || pages !== 8) return;
            fired = true;
            midFuzz = await runMidStateFuzz(player, game, files);
          },
        });
      };

      let result = await run(600);
      // A long legitimate non-page stretch (e.g. angel-beats gallery-data
      // setup in _sc_sys_set_gsd) can exhaust the consecutive-poll budget
      // without any crash or state divergence; retry once with a wide
      // budget, still bounded by commands and wall-clock timeout.
      if (result.stoppedReason === 'maxPollTicks' && !result.runtimeError) {
        result = await run(20000);
      }
      // Wall-clock form of the same budget exhaustion: under parallel-suite
      // load the 8s boot budget can expire a few pages short of MAX_PAGES
      // with no crash (angel-beats reached 48 of the required 50 pages in
      // the gate run while passing standalone). Retry once with a wider
      // timeout; still bounded by maxCommands, and a genuine hang still
      // fails the pages assertion below.
      if (result.stoppedReason?.startsWith('timeout') && !result.runtimeError) {
        result = await run(20000, 30000);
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

      // --- Mid-state save/reload fuzz (page-8 hook report) ---
      assert.ok(midFuzz, `${binary.id} mid-state fuzz hook never fired`);
      const mf = midFuzz;
      const mfLive = mf.live;
      // Mid-choice: decisions and staged selection checkpoints are
      // load-reset; the back-button group is saved in controls.
      assert.deepEqual(mfLive.activeGroups, [], `${binary.id} mid-choice activeGroups leaked`);
      assert.deepEqual(mfLive.cancelGroups, [], `${binary.id} mid-choice cancelGroups leaked`);
      assert.deepEqual(mfLive.decisions, [], `${binary.id} mid-choice decisions leaked`);
      assert.deepEqual(mfLive.groupCancelSe, [], `${binary.id} mid-choice groupCancelSe leaked`);
      assert.deepEqual(
        mfLive.lastGroupResults,
        [],
        `${binary.id} mid-choice lastGroupResults leaked`,
      );
      assert.deepEqual(mfLive.groupHitNos, [], `${binary.id} mid-choice groupHitNos leaked`);
      assert.equal(mfLive.pendingButtonCalls, 0, `${binary.id} pending button calls leaked`);
      assert.equal(mfLive.selectionSaves, 0, `${binary.id} selection saves leaked on load`);
      assert.equal(mfLive.stagedSelectionSave, 'undef', `${binary.id} staged selection leaked`);
      assert.deepEqual(
        mfLive.backButtonGroups,
        [[9103, true]],
        `${binary.id} back-button group did not round-trip`,
      );
      assert.deepEqual(
        mf.s0.backButtonGroups,
        [[9103, true]],
        `${binary.id} back-button group not captured in controls`,
      );
      // Mid-EXCALL: allocation/depth/system stage cleared, flags saved,
      // 65.*/modal actions stay outside the story slot.
      assert.equal(mfLive.excallAllocated, false, `${binary.id} EXCALL allocation leaked`);
      assert.equal(mfLive.systemObjects, 'undef', `${binary.id} system objects leaked`);
      assert.equal(mfLive.systemCallDepth, 0, `${binary.id} system-call depth leaked`);
      assert.equal(mfLive.tickingFrameActions, false, `${binary.id} tick guard leaked`);
      assert.ok(
        mfLive.excallFlags.some(([k, v]) => k === 3 && v === 1) &&
          mfLive.excallFlags.some(([k, v]) => k === 7 && v === 0),
        `${binary.id} excall flags did not round-trip: ${JSON.stringify(mfLive.excallFlags)}`,
      );
      assert.ok(
        mfLive.frameActionKeys.includes('37.424242.0'),
        `${binary.id} story frame action lost on load`,
      );
      assert.ok(
        !mfLive.frameActionKeys.includes('65.0') && !mfLive.frameActionKeys.includes('modal:1'),
        `${binary.id} EXCALL/modal frame action leaked into restored story`,
      );
      assert.ok(
        mf.s0.frameActionPaths.includes('37.424242.0') && !mf.s0.frameActionPaths.includes('65.0'),
        `${binary.id} frame-action capture wrong: ${mf.s0.frameActionPaths.join(',')}`,
      );
      // Mid-wipe: pending run finished, load-wipe consumed, key-wait
      // mode back to the config-fallback sentinel, backgrounds dropped.
      assert.equal(mfLive.pendingWipe, 'undef', `${binary.id} pending wipe leaked`);
      assert.equal(mfLive.pendingLoadWipe, false, `${binary.id} load-wipe flag leaked`);
      assert.equal(mfLive.wipeKeyWaitMode, -1, `${binary.id} wipe key-wait mode leaked`);
      assert.equal(mfLive.pendingBackground, 'undef', `${binary.id} pending background leaked`);
      assert.equal(mfLive.stagedBackground, 'undef', `${binary.id} staged background leaked`);
      // Mid-movie: playing clip and prepared child clip round-trip.
      if (mf.movName) {
        assert.deepEqual(
          mf.s0.movie,
          {top: {rawTime: 820, playing: true}, child: {rawTime: 3013, playing: false}},
          `${binary.id} movie playback not captured (${mf.movName})`,
        );
        assert.deepEqual(mf.sA.movie, mf.s0.movie, `${binary.id} movie playback diverged on load`);
        assert.ok(
          mfLive.objectMovies >= 2,
          `${binary.id} restored object movies=${mfLive.objectMovies}`,
        );
      }
      // Mid-backlog: capture slices to MESSAGE_BACK_SAVE.CNT (preset 0
      // when absent), restore slices to the MSGBK.HISTORY_CNT ring.
      const expectedSaved = Math.min(mf.injectedLen, mf.saveCnt);
      assert.equal(
        mf.s0.historyLen,
        expectedSaved,
        `${binary.id} backlog save slice (MESSAGE_BACK_SAVE.CNT=${mf.saveCnt})`,
      );
      if (expectedSaved > 0) {
        assert.equal(
          mf.s0.historyFirstText,
          `fuzz-${mf.injectedLen - expectedSaved}`,
          `${binary.id} backlog save slice head`,
        );
      }
      const expectedRestored = Math.min(expectedSaved, mf.historyCapacity);
      assert.equal(
        mfLive.backlogLen,
        expectedRestored,
        `${binary.id} backlog restore slice (MSGBK.HISTORY_CNT capacity=${mf.historyCapacity})`,
      );
      if (expectedRestored > 0) {
        assert.equal(mfLive.backlogFirstText, `fuzz-${mf.injectedLen - expectedRestored}`);
        assert.equal(mfLive.backlogLastText, `fuzz-${mf.injectedLen - 1}`);
      }
      const midSavedIdx = Math.floor(mf.injectedLen / 2) - (mf.injectedLen - expectedSaved);
      const expectedCurrentId =
        expectedSaved > 0 && midSavedIdx >= expectedSaved - expectedRestored ? 'pt-mid' : null;
      assert.equal(
        mfLive.msgbackCurrentPointId,
        expectedCurrentId,
        `${binary.id} backlog current point identity`,
      );
      assert.equal(mfLive.historyNext, true, `${binary.id} historyNext did not round-trip`);
      assert.deepEqual(
        mf.diffsAB,
        [],
        `${binary.id} mid-state capture/restore/capture diverged: ${mf.diffsAB.join('; ')}`,
      );
      // Seeded iteration: randomized nesting must reset identically.
      assert.equal(mf.seeded.live.systemCallDepth, 0, `${binary.id} seeded depth leaked`);
      assert.equal(mf.seeded.live.wipeKeyWaitMode, -1, `${binary.id} seeded wipe mode leaked`);
      assert.equal(mf.seeded.live.tickingFrameActions, false, `${binary.id} seeded tick leaked`);
      assert.deepEqual(mf.seeded.live.activeGroups, [], `${binary.id} seeded groups leaked`);
      assert.deepEqual(mf.seeded.live.decisions, [], `${binary.id} seeded decisions leaked`);
      assert.deepEqual(
        mf.seeded.diffs,
        [],
        `${binary.id} seeded capture/restore diverged: ${mf.seeded.diffs.join('; ')}`,
      );

      // State isolation: a second player for the same title starts
      // clean and does not share backlog/group state with the first.
      const other = createHeadlessPlayer(game, files, getG00Meta);
      assert.equal(other.backlog.length, 0, `${binary.id} second player backlog not clean`);
      assert.equal(other.activeGroups.size, 0, `${binary.id} second player groups not clean`);
      assert.equal(other.excallFlags.size, 0, `${binary.id} second player excall flags not clean`);
      result.player.backlog.push({name: 'X', text: [{text: 'iso-check'}], voices: []});
      assert.equal(other.backlog.length, 0, `${binary.id} backlog shared across players`);
      result.player.backlog.pop();
    },
  );
}
