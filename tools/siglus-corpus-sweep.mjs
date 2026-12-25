#!/usr/bin/env node
/**
 * Fast, zero-browser multi-game scene, asset & WebGL2-snapshot explorer for
 * the whole Siglus corpus in `tools/siglus-inventory/corpus.json` (9 games,
 * 2,386 scenes at the time of writing), including games whose data lives in
 * a nested directory (`angel-beats` under `1st_beat/`, `fortune-world` under
 * `StartData/GameData/`).
 *
 * The explorer reuses the proven headless patterns from
 * `tools/siglus-anemoi-sweep.mjs` and `tests/helpers/siglus-headless-boot.mjs`:
 * a real `SiglusPlayer` prototype with only WebAudio/OMV I/O stubbed, the
 * virtual sweep frame clock (`tools/siglus-sweep-clock.mjs`, keeping native
 * 1.1.141.3 `timewait` 0x54ffec / `timewait_key` 0x550057 deadline waits at
 * their native tick cadence), synthetic pointer/key input cycling every
 * sampled op (native mouse/key reads 0x552e20 / 0x553230), and a
 * pattern-aware G00 metadata cache mirroring `siglusObjectGraphic` in
 * `display-graphics.ts`. All native addresses were verified on the anemoi
 * reference binary (SiglusEngine.exe 1.1.141.3) with
 * `/usr/bin/objdump -d --x86-asm-syntax=intel`.
 *
 * Nothing is ever selected by game display name: the game list, data
 * directories (Gameexe.dat + Scene.pck probing), start/menu scenes and the
 * EXCALL candidate set are all derived from `corpus.json`, `Gameexe.dat`
 * and `Scene.pck` itself. Per-title flag seeds, when used, come from the
 * per-game profile JSON files the corpus points at.
 *
 * Strictly structural/numeric: no screenshot is captured and no rendered
 * image is ever inspected; no browser or Chromium is launched.
 *
 * Phases (combinable; with no phase flag only `--scenes` runs):
 *   --game=<id|all>       Corpus game id, or `all` (default: all).
 *   --scenes              Direct bounded run of every story scene (every
 *                         non-underscore pack scene) plus natural entry
 *                         runs from the Gameexe START_SCENE.
 *   --choices             Multi-branch choice exploration: after the
 *                         option-0 pass, every choice point (selbtn menus
 *                         and button groups) is re-run with each alternative
 *                         pick, capped by --max-branches.
 *   --excall              Run Gameexe-referenced system/UI scenes (plus
 *                         `_*sys*` pack scenes) under EXCALL with strict
 *                         post-free leak checks.
 *   --assets              Validate DBS/CGM/TCT/GAN/OVK/OWP/OMV/WMV headers
 *                         and decoders plus the Gameexe BGM table; G00 files
 *                         are header-checked and fully decoded up to
 *                         --g00-limit.
 *   --webgl-snapshots     At every page wait (and at the end of each run),
 *                         evaluate each live stage map through
 *                         `evaluateSiglusSceneFrame` (intEvent eval leaf
 *                         0x5d3d40, effect compose 0x637ef0), partition it
 *                         with `partitionSiglusHybridZOrder` (draw-order
 *                         comparator 0x6143c0) and probe it with
 *                         `siglusHitTestDrawObjects`; any NaN/Infinity
 *                         coordinate/color/scale/rotation or any exception
 *                         is reported.
 *   --json=<path>         Write the full JSON summary to <path>.
 *   --limit=N             Cap scenes per phase per game (smoke runs).
 *   --max-branches=N      Cap alternative picks per choice point (default 4).
 *   --g00-limit=N         Cap fully-decoded G00 files in --assets.
 *   --verbose             Print per-scene lines.
 *
 * Detected and reported: runtime throws, unhandled commands/properties,
 * unknown display proxy calls, stuck loops (maxCommands / maxPages /
 * maxPollTicks / timeout budgets), NaN/Infinity object, effect and quad
 * values, missing audio/graphics references, asset header/decode errors
 * and WebGL2 snapshot errors. The process exits 1 when runtime throws,
 * non-finite values, WebGL2 snapshot failures, EXCALL leaks or asset
 * failures were found; unmounted games are reported as skipped.
 *
 * Usage:
 *   node tools/siglus-corpus-sweep.mjs [--game=<id|all>] [--scenes]
 *     [--assets] [--choices] [--excall] [--webgl-snapshots]
 *     [--limit=N] [--json=<path>]
 */

import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {evaluateSiglusSceneFrame} from '../dist/engines/siglus/webgl/frame-clock.js';
import {
  partitionSiglusHybridZOrder,
  siglusHitButtonInfoForObject,
  siglusHitTestDrawObjects,
} from '../dist/engines/siglus/display.js';
import {SiglusVm, parseSiglusFlagCounts} from '../dist/engines/siglus/vm.js';
import {readSiglusBgmTable} from '../dist/engines/siglus/audio.js';
import {SiglusDbs} from '../dist/formats/siglus/dbs.js';
import {parseCgTable} from '../dist/formats/siglus/cgtable.js';
import {readSiglusToneCurves} from '../dist/formats/siglus/tonecurve.js';
import {readGan} from '../dist/formats/siglus/gan.js';
import {decodeOwp, ovkIndex} from '../dist/formats/siglus/sound.js';
import {readOmvHeader, SiglusOmvIndex} from '../dist/formats/siglus/omv-index.js';
import {G00Image, decodeG00} from '../dist/formats/siglus/g00.js';
import {
  createSweepFrameClock,
  makeSweepDelay,
  SWEEP_FRAME_SLICE_MS,
} from './siglus-sweep-clock.mjs';
import {
  createHeadlessPlayer,
  loadHeadlessGame,
  resolveGameDataDir,
} from '../tests/helpers/siglus-headless-boot.mjs';

export {resolveGameDataDir};

export const REPO_ROOT = path.resolve(import.meta.dirname, '..');
export const CORPUS_PATH = path.join(REPO_ROOT, 'tools/siglus-inventory/corpus.json');

// Native leaves (anemoi SiglusEngine.exe 1.1.141.3) the headless patterns
// above mirror; verified with objdump (see file header).
export const CORPUS_SWEEP_VA = Object.freeze({
  timewait: 0x54ffec,
  timewaitKey: 0x550057,
  mouseRead: 0x552e20,
  keyRead: 0x553230,
  intEventEval: 0x5d3d40,
  drawOrderComparator: 0x6143c0,
  effectCompose: 0x637ef0,
});

// ---------------------------------------------------------------------------
// CLI parsing
// ---------------------------------------------------------------------------

const PHASE_FLAGS = ['--scenes', '--assets', '--choices', '--excall', '--webgl-snapshots'];

export function parseCorpusSweepArgs(argv) {
  const out = {
    game: 'all',
    scenes: false,
    assets: false,
    choices: false,
    excall: false,
    webglSnapshots: false,
    json: null,
    limit: Infinity,
    maxBranches: 4,
    g00Limit: Infinity,
    verbose: false,
    help: false,
    unknown: [],
  };
  const args = [...argv];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const eq = arg.indexOf('=');
    const flag = eq >= 0 ? arg.slice(0, eq) : arg;
    const value = eq >= 0 ? arg.slice(eq + 1) : undefined;
    const nextValue = () => {
      if (value !== undefined) return value;
      if (i + 1 < args.length && !args[i + 1].startsWith('--')) return args[++i];
      return undefined;
    };
    switch (flag) {
      case '--game': {
        const v = nextValue();
        if (v) out.game = v;
        break;
      }
      case '--scenes':
        out.scenes = true;
        break;
      case '--assets':
        out.assets = true;
        break;
      case '--choices':
        out.choices = true;
        break;
      case '--excall':
        out.excall = true;
        break;
      case '--webgl-snapshots':
        out.webglSnapshots = true;
        break;
      case '--json':
        out.json = nextValue() ?? null;
        break;
      case '--limit': {
        const n = Number(nextValue());
        if (Number.isFinite(n) && n >= 0) out.limit = Math.trunc(n);
        break;
      }
      case '--max-branches': {
        const n = Number(nextValue());
        if (Number.isFinite(n) && n >= 1) out.maxBranches = Math.trunc(n);
        break;
      }
      case '--g00-limit': {
        const n = Number(nextValue());
        if (Number.isFinite(n) && n >= 0) out.g00Limit = Math.trunc(n);
        break;
      }
      case '--verbose':
        out.verbose = true;
        break;
      case '--help':
      case '-h':
        out.help = true;
        break;
      default:
        if (flag.startsWith('--')) out.unknown.push(arg);
        else out.unknown.push(arg);
    }
  }
  // With no phase flag at all, run the plain scene sweep.
  if (!PHASE_FLAGS.some((f) => argv.includes(f)) && !out.scenes && !out.help) {
    out.scenes = true;
  }
  // --webgl-snapshots needs scene runs to snapshot; when --excall is also
  // requested the EXCALL runs carry the snapshots instead.
  out.runScenes = out.scenes || out.choices || (out.webglSnapshots && !out.excall);
  return out;
}

export const USAGE = `Usage:
  node tools/siglus-corpus-sweep.mjs [--game=<id|all>] [--scenes] [--assets]
    [--choices] [--excall] [--webgl-snapshots] [--limit=N]
    [--max-branches=N] [--g00-limit=N] [--json=<path>] [--verbose]

Phases: --scenes (default) --assets --choices --excall --webgl-snapshots.
--game defaults to all corpus games in tools/siglus-inventory/corpus.json.`;

// ---------------------------------------------------------------------------
// Corpus loading & scene discovery (Gameexe/Scene.pck derived; never by name)
// ---------------------------------------------------------------------------

export function parseCorpusJson(text) {
  const corpus = JSON.parse(text);
  if (corpus?.schema !== 'siglus-binary-corpus/v1' || !Array.isArray(corpus.binaries)) {
    throw new Error('Invalid Siglus corpus file (schema siglus-binary-corpus/v1 expected)');
  }
  const ids = new Set();
  for (const binary of corpus.binaries) {
    if (!binary?.id || !binary?.gameDir || !binary?.exePath) {
      throw new Error('Corpus entry missing id/gameDir/exePath');
    }
    if (ids.has(binary.id)) throw new Error(`Duplicate corpus game id: ${binary.id}`);
    ids.add(binary.id);
  }
  return corpus;
}

export function loadCorpus(repoRoot = REPO_ROOT) {
  return parseCorpusJson(
    fs.readFileSync(path.join(repoRoot, 'tools/siglus-inventory/corpus.json'), 'utf8'),
  );
}

export function selectCorpusGames(corpus, gameFlag) {
  const flag = String(gameFlag ?? 'all');
  if (flag === 'all') return [...corpus.binaries];
  const hit = corpus.binaries.filter((b) => b.id === flag);
  if (hit.length === 0) {
    throw new Error(
      `Unknown corpus game "${flag}". Valid ids: ${corpus.binaries.map((b) => b.id).join(', ')}, all`,
    );
  }
  return hit;
}

function configSceneName(config, key, sceneNames) {
  const raw = config?.get?.(key);
  if (!raw) return null;
  const name = raw.split('"')[1];
  if (!name) return null;
  const lower = name.toLowerCase();
  return sceneNames.find((s) => s.toLowerCase() === lower) ?? null;
}

/** Every pack scene quoted in any Gameexe.dat value, in pack order. */
export function gameexeSceneRefs(game) {
  const byLower = new Map(game.pack.sceneNames.map((name) => [name.toLowerCase(), name]));
  const refs = new Set();
  for (const value of game.config.values()) {
    const m = /"([^"]+)"/.exec(String(value ?? ''));
    const hit = m ? byLower.get(m[1].toLowerCase()) : undefined;
    if (hit) refs.add(hit);
  }
  return game.pack.sceneNames.filter((name) => refs.has(name));
}

/**
 * Partition a pack into story/system scenes and the EXCALL candidate set.
 * Rules are structural, derived from the pack + Gameexe.dat of the mounted
 * title itself: underscore-prefixed pack scenes are the library/system/
 * macro scenes in every Siglus pack; EXCALL candidates are the scenes
 * Gameexe.dat itself references (menus, config, save/load, dialogs, ...)
 * plus `_*sys*` pack scenes, excluding the START_SCENE entry.
 */
export function discoverScenes(game) {
  const sceneNames = game.pack.sceneNames;
  const startScene = configSceneName(game.config, 'START_SCENE', sceneNames);
  const menuScene = configSceneName(game.config, 'MENU_SCENE', sceneNames);
  const story = sceneNames.filter((name) => name !== startScene && !name.startsWith('_'));
  const system = sceneNames.filter((name) => name.startsWith('_') && name !== startScene);
  const refs = new Set(gameexeSceneRefs(game));
  const excallCandidates = sceneNames.filter(
    (name) =>
      name !== startScene && name !== menuScene && (refs.has(name) || /^_+sys(?:_|$)/i.test(name)),
  );
  // The menu scene itself is a system scene but is entered directly (it is
  // the VM menu callback), not through runSystemScene; keep it first in the
  // EXCALL list only when the pack has no other candidates.
  return {
    total: sceneNames.length,
    startScene,
    menuScene,
    story,
    system,
    excallCandidates,
    gameexeRefs: sceneNames.filter((name) => refs.has(name)),
  };
}

/**
 * Map every pack scene name to the scenes that reference it by exact
 * string (the `callScene`-by-name edge in the bytecode). Derived purely
 * from Scene.pck string tables; used only to classify sweep runs.
 */
export function sweepSceneReferrers(game) {
  const referrers = new Map(game.pack.sceneNames.map((name) => [name, new Set()]));
  for (const name of game.pack.sceneNames) {
    let strings = [];
    try {
      strings = game.pack.scene(name).strings ?? [];
    } catch {
      continue;
    }
    for (const value of strings) {
      if (typeof value === 'string' && referrers.has(value)) referrers.get(value).add(name);
    }
  }
  return referrers;
}

/**
 * Classify EXCALL candidates by their real entry edge. Gameexe-referenced
 * scenes (SAVE/LOAD/CONFIG_SCENE, LOAD_AFTER_CALL, MSGBK.LOAD_CALL, ...)
 * are entered through `runSystemScene` and keep strict post-free leak
 * checks. Candidates instead name-referenced from story/start/menu scenes
 * are story subroutines (angel-beats: the `_sys_menu_tt01` title called by
 * the MENU_SCENE world, `_sys_macro_day` called by day scenes to fade to
 * the day card): running them bare under EXCALL would report the main
 * stage they legitimately draw on as a leak. Candidates no other scene
 * references are dead legacy scenes (angel-beats `_sys_menu_tt00`, whose
 * title assets are not shipped): run them directly without leak checks.
 * Everything else (referenced only from system scenes) keeps the bare
 * EXCALL approximation.
 */
export function classifyExcallCandidates(game, discovery) {
  const refs = new Set(discovery.gameexeRefs);
  const referrers = sweepSceneReferrers(game);
  const storylike = new Set();
  for (const scene of discovery.excallCandidates) {
    if (refs.has(scene)) continue;
    const from = [...(referrers.get(scene) ?? [])].filter((name) => name !== scene);
    const storyEntry = from.some(
      (name) =>
        !name.startsWith('_') || name === discovery.startScene || name === discovery.menuScene,
    );
    if (storyEntry || from.length === 0) storylike.add(scene);
  }
  return {refs, storylike, referrers};
}

/**
 * Resolve a Gameexe label call (e.g. MSGBK.LOAD_CALL "$$call_backlog_jump_dialog")
 * to the numeric entry index `vm.run` needs (the anemoi sweep's resolution):
 * exported command name -> command offset -> entry index in the scene.
 * When the label offset is a scene-local command offset rather than a
 * numeric entry point (anemoi __sys_dialog $$call_backlog_jump_dialog at
 * offset 9285), returns the label string itself, which vm.callScene
 * resolves through commandOffset exactly like siglusCallSystemScene.
 * Returns 0 when the label/calling key does not apply to this scene.
 */
export function resolveSceneEntry(game, sceneName, configKey = 'MSGBK.LOAD_CALL') {
  const raw = String(game.config.get(configKey) ?? '');
  const [calledScene, label] = raw.split(',').map((part) => part.trim().split('"')[1] ?? '');
  if (calledScene !== sceneName || !label) return 0;
  const script = game.pack.scene(sceneName);
  const exported = game.pack.commandNames.findIndex(
    (name, i) =>
      name === label && game.pack.sceneNames[game.pack.commandScenes[i * 2]] === sceneName,
  );
  const offset =
    exported >= 0
      ? game.pack.commandScenes[exported * 2 + 1]
      : script.commandNames
        ? script.commands[script.commandNames.indexOf(label)]
        : undefined;
  if (offset === undefined) return 0;
  const idx = script.entries.indexOf(offset);
  return idx >= 0 ? idx : label;
}

// ---------------------------------------------------------------------------
// Choice exploration planning
// ---------------------------------------------------------------------------

export function pickChoiceIndex(choicePick, count) {
  if (!count || count <= 0) return 0;
  return (((Math.trunc(choicePick) || 0) % count) + count) % count;
}

/** Highest arity seen at any choice point of a run (selbtn or button group). */
export function maxChoiceArity(runResult) {
  let max = 0;
  for (const hit of runResult?.choicesHit ?? []) max = Math.max(max, hit.count ?? 0);
  for (const hit of runResult?.buttonChoicesHit ?? []) max = Math.max(max, hit.count ?? 0);
  return max;
}

/**
 * Alternative picks to re-run after an option-0 pass: 1..arity-1, capped so
 * the total number of branches per choice point never exceeds maxBranches.
 */
export function planBranchPicks(runResult, maxBranches = 4) {
  const arity = maxChoiceArity(runResult);
  const cap = Math.max(1, Math.trunc(maxBranches) || 1);
  const picks = [];
  for (let pick = 1; pick < arity && pick < cap; pick++) picks.push(pick);
  return picks;
}

// ---------------------------------------------------------------------------
// Non-finite detection (live objects and evaluated WebGL2 quads)
// ---------------------------------------------------------------------------

const NONFINITE_SKIP_KEYS = new Set(['image', 'movie', 'frames', 'pixels', 'historyPoints']);

/**
 * Recursively collect non-finite numbers under `value`. `endAt: Infinity`
 * (a looping intEvent's open end, eval leaf 0x5d3d40) is legitimate and
 * skipped, as are opaque payload fields (decoded images/movies/pixels).
 */
export function findNonFiniteValues(value, label, out = [], {max = 25, seen = new Set()} = {}) {
  if (out.length >= max) return out;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) out.push(`${label}=${value}`);
    return out;
  }
  if (!value || typeof value !== 'object') return out;
  if (seen.has(value)) return out;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++)
      findNonFiniteValues(value[i], `${label}[${i}]`, out, {max, seen});
    return out;
  }
  if (value instanceof Map) {
    for (const [k, v] of value) findNonFiniteValues(v, `${label}.get(${k})`, out, {max, seen});
    return out;
  }
  if (value instanceof Set) {
    let i = 0;
    for (const v of value) findNonFiniteValues(v, `${label}[${i++}]`, out, {max, seen});
    return out;
  }
  for (const [k, v] of Object.entries(value)) {
    if (NONFINITE_SKIP_KEYS.has(k)) continue;
    if (k === 'endAt' && v === Infinity) continue;
    // Looping object events use Web Animations timing and serialize as loop: true.
    if (k === 'iterations' && v === Infinity && label.endsWith('.time')) continue;
    findNonFiniteValues(v, `${label}.${k}`, out, {max, seen});
  }
  return out;
}

// ---------------------------------------------------------------------------
// EXCALL post-free leak checks
// ---------------------------------------------------------------------------

export function captureExcallBaseline(player) {
  return {
    objKeys: [...(player.objects?.[0]?.keys() ?? [])].sort((a, b) => a - b).join(','),
    effects: player.stageEffects?.size ?? 0,
    masks: player.maskEvents?.size ?? 0,
  };
}

/**
 * After an EXCALL system scene returns, the EXCALL allocation must be fully
 * freed: no system object maps, no excall flags, no leaked >=100000 button
 * groups or 65.* group props/frame actions, and the story stage untouched.
 * (The anemoi sweep's checkExcallLeaks, hardened for partially-shaped
 * players so unit tests can drive it with plain fakes.)
 */
export function checkExcallLeaks(player, before) {
  const leaks = [];
  if (player.excallAllocated) leaks.push('excallAllocated=true');
  if (player.systemObjects?.size > 0) leaks.push(`systemObjects=${player.systemObjects.size}`);
  if (player.systemBackObjects?.size > 0)
    leaks.push(`systemBackObjects=${player.systemBackObjects.size}`);
  if (player.systemFrontObjects?.size > 0)
    leaks.push(`systemFrontObjects=${player.systemFrontObjects.size}`);
  if (player.excallFlags?.size > 0) leaks.push(`excallFlags=${player.excallFlags.size}`);
  if (player.excallJoypadModeOverride !== undefined && player.excallJoypadModeOverride !== -1) {
    leaks.push(`excallJoypadModeOverride=${player.excallJoypadModeOverride}`);
  }
  if (player.systemFont !== undefined) leaks.push('systemFont!=undefined');
  for (const g of player.activeGroups ?? []) if (g >= 100_000) leaks.push(`activeGroup=${g}`);
  for (const g of player.cancelGroups ?? []) if (g >= 100_000) leaks.push(`cancelGroup=${g}`);
  for (const k of player.groupProps?.keys() ?? [])
    if (String(k).startsWith('65.')) leaks.push(`groupProp=${k}`);
  for (const [, a] of player.frameActions ?? []) {
    if (a?.path?.[0] === 65 || a?.modalFront) leaks.push('leakedFrameAction');
  }
  if (before) {
    const afterObjKeys = [...(player.objects?.[0]?.keys() ?? [])].sort((a, b) => a - b).join(',');
    if (afterObjKeys !== before.objKeys)
      leaks.push(`mainObjectsMutated(before=[${before.objKeys}] after=[${afterObjKeys}])`);
    if ((player.stageEffects?.size ?? 0) !== before.effects) leaks.push('stageEffectsMutated');
    if ((player.maskEvents?.size ?? 0) !== before.masks) leaks.push('maskEventsMutated');
  }
  return leaks;
}

// ---------------------------------------------------------------------------
// WebGL2 snapshot evaluation (structural only; nothing is rendered)
// ---------------------------------------------------------------------------

const SNAPSHOT_MAPS = [
  ['objects[0]', (p) => p.objects?.[0]],
  ['objects[1]', (p) => p.objects?.[1]],
  ['messageObjects', (p) => p.messageObjects],
  ['backMessageObjects', (p) => p.backMessageObjects],
  ['messageFaces', (p) => p.messageFaces],
  ['systemObjects', (p) => p.systemObjects],
  ['systemBackObjects', (p) => p.systemBackObjects],
  ['systemFrontObjects', (p) => p.systemFrontObjects],
];

/**
 * Evaluate every live stage map of `player` at one frozen timestamp through
 * `evaluateSiglusSceneFrame`, partition each map with
 * `partitionSiglusHybridZOrder`, and probe each map with
 * `siglusHitTestDrawObjects` (stage centre/corners plus a point inside
 * every visible button). Returns {violations, errors, snapshots, quads,
 * probes}; never throws — evaluator exceptions are reported in `errors`.
 */
export function evaluateWebGlSnapshot(
  player,
  {now = 1000000, width = 1920, height = 1080, label = 'snapshot'} = {},
) {
  const violations = [];
  const errors = [];
  let snapshots = 0;
  let quads = 0;
  let probes = 0;
  const context = {
    width,
    height,
    ...(player.stageEffects ? {stageEffects: player.stageEffects} : {}),
    ...(player.excallAllocated !== undefined ? {excallAllocated: player.excallAllocated} : {}),
  };
  for (const [mapLabel, pick] of SNAPSHOT_MAPS) {
    let map;
    try {
      map = pick(player);
    } catch (err) {
      errors.push(`${label}:${mapLabel}: ${err?.message ?? err}`);
      continue;
    }
    if (!map || typeof map !== 'object' || map.size === 0) continue;
    snapshots++;
    const mapPath = `${label}:${mapLabel}`;
    let scene;
    try {
      scene = evaluateSiglusSceneFrame(map, now, context);
    } catch (err) {
      errors.push(`${mapPath}: evaluateSiglusSceneFrame: ${err?.message ?? err}`);
      continue;
    }
    quads += scene.quads.length;
    findNonFiniteValues(scene, mapPath, violations);
    const objects = [...map.values()];
    try {
      const partition = partitionSiglusHybridZOrder(objects);
      for (const entry of partition.entries) {
        if (!Number.isFinite(entry.order) || !Number.isFinite(entry.layer)) {
          violations.push(
            `${mapPath}: partition slot=${entry.slotId} order=${entry.order} layer=${entry.layer}`,
          );
        }
      }
    } catch (err) {
      errors.push(`${mapPath}: partitionSiglusHybridZOrder: ${err?.message ?? err}`);
    }
    const points = [
      [0, 0],
      [Math.floor(width / 2), Math.floor(height / 2)],
      [width - 1, height - 1],
    ];
    for (const obj of objects) {
      if (
        obj?.button &&
        obj.visible !== false &&
        Number.isFinite(obj.x) &&
        Number.isFinite(obj.y)
      ) {
        points.push([obj.x + 20, obj.y + 20]);
      }
      if (points.length > 24) break;
    }
    for (const [x, y] of points) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        violations.push(`${mapPath}: hit-probe non-finite point (${x},${y})`);
        continue;
      }
      probes++;
      try {
        siglusHitTestDrawObjects(
          x,
          y,
          objects,
          now,
          (object, quad) => siglusHitButtonInfoForObject(object, quad),
          {context: {width, height}},
        );
      } catch (err) {
        errors.push(`${mapPath}: siglusHitTestDrawObjects(${x},${y}): ${err?.message ?? err}`);
      }
    }
  }
  return {
    violations: violations.slice(0, 25),
    errors: errors.slice(0, 25),
    snapshots,
    quads,
    probes,
  };
}

// ---------------------------------------------------------------------------
// Asset validation (headers + decoders; G00 full decode is limit-capped)
// ---------------------------------------------------------------------------

function assetBucket(key) {
  if (key.endsWith('.dbs')) return 'dbs';
  if (key.endsWith('.cgm')) return 'cgm';
  // anemoi ships tone curves as dat/tcdata.tcr (Gameexe TONECURVE_FILE);
  // native loader 0x6b30f0 reads the same format under either extension.
  if (key.endsWith('.tct') || key.endsWith('.tcr')) return 'tct';
  if (key.endsWith('.gan')) return 'gan';
  if (key.endsWith('.ovk')) return 'ovk';
  if (key.endsWith('.owp')) return 'owp';
  if (key.endsWith('.omv')) return 'omv';
  if (key.endsWith('.wmv')) return 'wmv';
  if (key.endsWith('.g00')) return 'g00';
  return null;
}

/**
 * Validate one asset source (`{size, read(offset?, length?)}`, the
 * NodeByteSource shape). Returns {bucket, ok, error?, detail?} and never
 * throws for malformed content.
 */
export async function validateAssetSource(key, src, {decodeG00Full = false} = {}) {
  const bucket = assetBucket(String(key).toLowerCase());
  if (!bucket) return {bucket: null, ok: true, detail: 'skipped'};
  try {
    if (bucket === 'dbs') {
      const dbs = new SiglusDbs(await src.read());
      if (dbs.rowCount < 0 || dbs.columnCount < 0) throw new Error('negative dimensions');
      // Deep lookup validation (native 0x5b9e00/0x5b9eb0/0x55fd89 scans):
      // checkColumn must match each full type dword and every numeric
      // cell must read back finite through getNum.
      for (const col of dbs.columns) {
        const expect = col.typeCode === 0x56 ? 1 : col.typeCode === 0x53 ? 2 : 0;
        if (dbs.checkColumn(col.id) !== expect) throw new Error(`checkColumn(${col.id}) mismatch`);
      }
      for (let r = 0; r < dbs.rowCount; r++) {
        if (!dbs.hasRow(dbs.rowIds[r])) throw new Error(`hasRow(${dbs.rowIds[r]}) false`);
        for (const col of dbs.columns) {
          if (col.typeCode === 0x56 && !Number.isFinite(dbs.getNum(dbs.rowIds[r], col.id)))
            throw new Error(`getNum(${dbs.rowIds[r]},${col.id}) non-finite`);
          if (col.typeCode === 0x53) dbs.getStr(dbs.rowIds[r], col.id);
        }
      }
      return {bucket, ok: true, detail: {rows: dbs.rowCount, cols: dbs.columnCount}};
    }
    if (bucket === 'cgm') {
      const tbl = parseCgTable(await src.read());
      return {bucket, ok: true, detail: {entries: tbl.entries.length}};
    }
    if (bucket === 'tct') {
      const curves = readSiglusToneCurves(await src.read());
      if (curves.size === 0) throw new Error('no tone curves parsed');
      return {bucket, ok: true, detail: {slots: curves.size}};
    }
    if (bucket === 'gan') {
      const seqs = readGan(await src.read());
      if (seqs.length === 0) throw new Error('0 GAN sequences');
      let frames = 0;
      for (const seq of seqs) {
        if (seq.length === 0) throw new Error('empty GAN sequence');
        for (const frame of seq) {
          frames++;
          if (
            ![frame.pattern, frame.x, frame.y, frame.alpha, frame.duration].every(
              Number.isFinite,
            ) ||
            frame.pattern < 0 ||
            frame.duration < 0 ||
            frame.alpha < 0 ||
            frame.alpha > 255
          )
            throw new Error('GAN frame field out of range');
        }
      }
      return {bucket, ok: true, detail: {sequences: seqs.length, frames}};
    }
    if (bucket === 'ovk') {
      const idx = await ovkIndex(src);
      if (idx.size === 0) throw new Error('empty OVK index');
      // Every entry header must decode to OggS under its XOR key
      // (sound.ts readOvk; native voice-bank load 0x611370 -> 0x6c73b0).
      const bank = await src.read();
      for (const [id, entry] of idx) {
        if (entry.offset < 0 || entry.size < 0 || entry.offset + entry.size > src.size) {
          throw new Error(
            `OVK entry ${id} out of bounds (${entry.offset}+${entry.size} > ${src.size})`,
          );
        }
        if (entry.size < 4) throw new Error(`OVK entry ${id} size ${entry.size} < OggS header`);
        const keyByte = bank[entry.offset] ^ 0x4f;
        if (
          (bank[entry.offset] ^ keyByte) !== 0x4f ||
          (bank[entry.offset + 1] ^ keyByte) !== 0x67 ||
          (bank[entry.offset + 2] ^ keyByte) !== 0x67 ||
          (bank[entry.offset + 3] ^ keyByte) !== 0x53
        )
          throw new Error(`OVK entry ${id} bad OggS magic`);
      }
      return {bucket, ok: true, detail: {entries: idx.size}};
    }
    if (bucket === 'owp') {
      const decoded = decodeOwp(await src.read());
      const magic = String.fromCharCode(decoded[0], decoded[1], decoded[2], decoded[3]);
      if (magic !== 'OggS') throw new Error(`unexpected OWP magic: ${JSON.stringify(magic)}`);
      return {bucket, ok: true};
    }
    if (bucket === 'omv') {
      const prefix = await src.read(0, Math.min(src.size, 65536));
      const hdr = readOmvHeader(prefix, src.size);
      if (hdr.width <= 0 || hdr.height <= 0)
        throw new Error(`invalid OMV dims ${hdr.width}x${hdr.height}`);
      const {index, stream} = await SiglusOmvIndex.open(src, hdr, prefix);
      if (!index || !stream || hdr.frames <= 0) throw new Error('0 OMV frames');
      await index.load(0, 0);
      if (!index.packet(0)?.length) throw new Error('OMV packet 0 empty');
      for (let i = 0; i < hdr.frames; i++) {
        const kf = index.keyframes[i];
        if (!Number.isInteger(kf) || kf < 0 || kf > i)
          throw new Error(`OMV keyframe[${i}]=${kf} out of bounds`);
      }
      return {bucket, ok: true, detail: {width: hdr.width, height: hdr.height, frames: hdr.frames}};
    }
    if (bucket === 'wmv') {
      const head = await src.read(0, 16);
      if (head[0] !== 0x30 || head[1] !== 0x26 || head[2] !== 0xb2 || head[3] !== 0x75) {
        throw new Error('unexpected WMV/ASF header');
      }
      return {bucket, ok: true};
    }
    // g00: header structure always; full decode only when requested.
    // Native file-set leaf 0x6f1150 is an equality chain 0/1/2/3: type
    // >= 4 loads as an empty resource (0 cuts), it is not an error.
    const head = await src.read(0, Math.min(src.size, 64));
    if (head.byteLength < 5) throw new Error('truncated G00 header');
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const type = view.getUint8(0);
    const width = view.getUint16(1, true);
    const height = view.getUint16(3, true);
    // Native 1.1.141.3 file-set leaf 0x6f1150 / cut loader 0x6f1270 store the
    // header u16 dims unchecked (movzx word [edi] / word [edi+2] at
    // 0x6f13a3/0x6f13a9); there is no per-axis cap. A type-2 atlas stacks its
    // cuts vertically, so heights past 16384 are legal shipped data (e.g.
    // tsukikana ef_sr_tk_roll02.g00: 1920x17280 = 16 cuts of 1920x1080). The
    // only bound is the decoder pixel cap (g00.ts pixelBytes: 67,108,864 px).
    if (width <= 0 || height <= 0 || width * height > 67_108_864)
      throw new Error(`invalid G00 dims ${width}x${height}`);
    const count =
      type === 2 && head.byteLength >= 9 ? Math.max(0, view.getInt32(5, true)) : type >= 4 ? 0 : 1;
    if (type <= 3 && count <= 0) throw new Error('0 G00 cuts');
    if (!decodeG00Full)
      return {bucket, ok: true, detail: {type, width, height, count, decoded: false}};
    const bytes = await src.read();
    const res = decodeG00(bytes);
    if (res.width <= 0 || res.height <= 0) throw new Error(`bad dims ${res.width}x${res.height}`);
    const img = new G00Image(res);
    if (type === 3) {
      const jpg = img.jpeg();
      if (jpg.length < 2 || jpg[0] !== 0xff || jpg[1] !== 0xd8)
        throw new Error('Type 3 G00 has no JPEG SOI');
      return {bucket, ok: true, detail: {type, width, height, count: res.count, decoded: true}};
    }
    if (type >= 4) {
      if (res.count !== 0) throw new Error(`type >= 4 count ${res.count} != 0`);
      return {bucket, ok: true, detail: {type, width, height, count: 0, decoded: true}};
    }
    if (res.count <= 0) throw new Error('0 cuts');
    // Every cut expands (not just cut 0): lengths and geometry finite.
    for (let cut = 0; cut < res.count; cut++) {
      const frame = img.frame(cut);
      if (frame.width < 0 || frame.height < 0) throw new Error('negative frame dims');
      if (frame.bgra.length !== frame.width * frame.height * 4)
        throw new Error('bgra len mismatch');
      if (![frame.x, frame.y, frame.centerX, frame.centerY].every(Number.isFinite))
        throw new Error('non-finite frame geometry');
      if (frame.contentBounds && !frame.contentBounds.every(Number.isFinite))
        throw new Error('non-finite content bounds');
    }
    return {bucket, ok: true, detail: {type, width, height, count: res.count, decoded: true}};
  } catch (err) {
    return {bucket, ok: false, error: err?.message ?? String(err)};
  }
}

export function validateBgmTable(files, config) {
  const report = {total: 0, ok: 0, missing: []};
  for (const [name, fields] of readSiglusBgmTable(config)) {
    report.total++;
    const fileStem = (fields[1]?.split('"')[1] ?? name).toLowerCase();
    const found = ['owp', 'ogg', 'nwa', 'wav'].some((ext) => files.has(`bgm/${fileStem}.${ext}`));
    if (found) report.ok++;
    else report.missing.push(`${name} -> bgm/${fileStem}.*`);
  }
  return report;
}

export async function runAssetPhase(files, game, {g00Limit = Infinity} = {}) {
  const report = {
    dbs: {total: 0, ok: 0, failures: []},
    cgm: {total: 0, ok: 0, entries: 0, failures: []},
    tct: {total: 0, ok: 0, slots: 0, failures: []},
    gan: {total: 0, ok: 0, sequences: 0, failures: []},
    ovk: {total: 0, ok: 0, entries: 0, failures: []},
    owp: {total: 0, ok: 0, failures: []},
    omv: {total: 0, ok: 0, failures: []},
    wmv: {total: 0, ok: 0, failures: []},
    g00: {total: 0, checked: 0, decoded: 0, ok: 0, types: {}, failures: []},
    bgmTable: validateBgmTable(files, game.config),
  };
  const keys = [...files.keys()].sort();
  let g00Decoded = 0;
  for (const key of keys) {
    const bucket = assetBucket(key);
    if (!bucket) continue;
    const decodeFull = bucket === 'g00' && g00Decoded < g00Limit;
    const result = await validateAssetSource(key, files.get(key), {decodeG00Full: decodeFull});
    const target = report[bucket];
    target.total++;
    if (bucket === 'g00') {
      target.checked++;
      if (result.detail?.type !== undefined)
        target.types[result.detail.type] = (target.types[result.detail.type] ?? 0) + 1;
      if (decodeFull) g00Decoded++;
      if (result.detail?.decoded) target.decoded++;
    }
    if (result.ok) {
      target.ok++;
      if (bucket === 'cgm') target.entries += result.detail?.entries ?? 0;
      if (bucket === 'tct') target.slots += result.detail?.slots ?? 0;
      if (bucket === 'gan') target.sequences += result.detail?.sequences ?? 0;
      if (bucket === 'ovk') target.entries += result.detail?.entries ?? 0;
    } else {
      target.failures.push(`${key}: ${result.error}`);
    }
  }
  return report;
}

// ---------------------------------------------------------------------------
// Pattern-aware G00 metadata (anemoi sweep cache; mirrors siglusObjectGraphic)
// ---------------------------------------------------------------------------

export function makeG00MetaCache(files) {
  const cache = new Map();
  const readMeta = async (target) => {
    if (cache.has(target)) return cache.get(target);
    const key = `g00/${target}.g00`;
    const src = files.get(key) ?? files.get(`${target}.g00`);
    if (!src) {
      cache.set(target, null);
      return null;
    }
    try {
      const hdr = await src.read(0, Math.min(src.size, 64));
      const view = new DataView(hdr.buffer, hdr.byteOffset, hdr.byteLength);
      const type = view.getUint8(0);
      const width = view.getUint16(1, true);
      const height = view.getUint16(3, true);
      let cutCount = 1;
      if (type === 2 && hdr.byteLength >= 9) {
        cutCount = Math.max(0, view.getInt32(5, true));
      }
      const meta = {
        width: width || 1,
        height: height || 1,
        cutCount: Math.max(1, cutCount),
        type,
        exists: true,
      };
      cache.set(target, meta);
      return meta;
    } catch {
      const meta = {width: 128, height: 128, cutCount: 1, type: -1, exists: true, parseError: true};
      cache.set(target, meta);
      return meta;
    }
  };
  const lookupSingle = async (raw, pattern = 0, compositeLayer = false) => {
    let clean = String(raw ?? '')
      .trim()
      .replace(/\([^)]*\)$/, '')
      .trim()
      .replace(/^g00\//i, '')
      .replace(/\.g00$/i, '')
      .toLowerCase();
    if (!clean) return null;
    pattern = Math.trunc(pattern) || 0;
    if (pattern < 0 && !compositeLayer) return null;
    let target = clean;
    let effectivePattern = pattern;
    const split = `${clean}___${String(pattern).padStart(3, '0')}`;
    if (pattern >= 0 && files.has(`g00/${split}.g00`)) {
      target = split;
      effectivePattern = 0;
    } else if (!files.has(`g00/${clean}.g00`)) {
      const cut = /^(.*?)___(\d+)$/.exec(clean);
      if (cut) {
        target = cut[1];
        effectivePattern = Number(cut[2]);
      }
    }
    if (
      effectivePattern === 0 &&
      /\.(bmp|png)$/i.test(target) &&
      !files.has(`g00/${target}.g00`) &&
      files.has(target)
    ) {
      return {width: 1, height: 1, cutCount: 1, type: -1, exists: true, loose: true};
    }
    const meta = await readMeta(target);
    if (!meta) return null;
    if (!compositeLayer && (effectivePattern < 0 || effectivePattern >= meta.cutCount)) return null;
    return meta;
  };
  const compositeLayerPattern = (part) => {
    const match = /\(([^)]*)\)\s*$/.exec(part.trim());
    if (!match) return 0;
    const nums = match[1].split(',').map((v) => Number(v.trim()));
    return nums.length >= 3 && Number.isFinite(nums[2]) ? Math.trunc(nums[2]) : 0;
  };
  return async (name, pattern = 0, compositeLayer = false) => {
    const text = String(name ?? '');
    if (!text) return null;
    if (text.includes('|') || text.includes('(')) {
      const parts = text
        .split('|')
        .map((p) => p.trim())
        .filter(Boolean);
      let firstMeta = null;
      let anyMissing = false;
      for (const p of parts) {
        if (/^\(\d+(?:\.\d+)?,\d+(?:\.\d+)?(?:,\d+(?:\.\d+)?)?\)$/.test(p)) continue;
        const m = await lookupSingle(p, compositeLayerPattern(p), true);
        if (!m) anyMissing = true;
        else if (!firstMeta) firstMeta = m;
      }
      if (anyMissing) return null;
      return firstMeta;
    }
    return lookupSingle(text, pattern, compositeLayer);
  };
}

// ---------------------------------------------------------------------------
// Headless scene runner (adapted runSceneUnit from the anemoi sweep)
// ---------------------------------------------------------------------------

export function createCorpusShared() {
  return {
    scenesVisited: new Set(),
    observedCommands: new Set(),
    observedProperties: new Set(),
    observedGameexe: new Set(),
    unknownDisplayMethods: new Set(),
    missingGraphics: new Set(),
    missingAudio: new Set(),
    unhandledCommands: new Map(),
    unhandledProperties: new Map(),
  };
}

function findButtonsInStage(player, group) {
  const map = group >= 100_000 ? player.systemObjects : player.objects?.[0];
  const buttons = [];
  const scan = (m) => {
    if (!m) return;
    for (const obj of m.values()) {
      if (
        obj.button &&
        obj.button.group === group &&
        obj.visible &&
        !obj.disabled &&
        !obj.clickDisable
      ) {
        buttons.push({id: obj.button.id, name: obj.name ?? '', obj});
      }
      if (obj.children) scan(obj.children);
    }
  };
  scan(map);
  return buttons;
}

/**
 * Run one scene (or one EXCALL system scene) on a fresh headless player with
 * bounded commands/pages/polls/wall-time. Dialogue waits are answered
 * immediately; selbtn menus and button groups pick `choicePick` (modulo the
 * arity), so callers re-run with alternative picks to explore every branch.
 */
export async function runCorpusSceneUnit(
  game,
  files,
  getG00Meta,
  shared,
  {
    scene,
    entry = 0,
    isExcall = false,
    choicePick = 0,
    maxCommands = 20000,
    maxPages = 300,
    timeoutMs = 1500,
    maxPollTicks = 600,
    preferStartButton = false,
    seedFlags = null,
    webglSnapshots = false,
  } = {},
) {
  const player = createHeadlessPlayer(game, files, getG00Meta, shared);
  await player.loadCgTable();
  if (seedFlags) {
    for (const [k, v] of seedFlags.system ?? []) player.system.set(k, v);
    for (const [k, v] of seedFlags.gallery ?? []) player.galleryFlags.set(k, v);
  }

  const origCommand = player.command.bind(player);
  const origProperty = player.property.bind(player);
  const [menu, menuEntry] = (game.config.get('MENU_SCENE') ?? '"__sys_menu", 0').split(',');

  let cmds = 0;
  let pages = 0;
  let pollTicks = 0;
  let dispCount = 0;
  const choicesHit = [];
  const buttonChoicesHit = [];
  const buttonChoiceSeen = new Set();
  const nanViolations = [];
  const webgl = {snapshots: 0, quads: 0, probes: 0, violations: [], errors: []};
  let runtimeError = null;
  let stoppedReason = 'completed';

  const recordButtonChoice = (group, buttons) => {
    const key = `${group}:${buttons.length}`;
    if (!buttonChoiceSeen.has(key)) {
      buttonChoiceSeen.add(key);
      buttonChoicesHit.push({group, count: buttons.length});
    }
  };
  const pickFrom = (buttons) => {
    if (preferStartButton) {
      const startish = buttons.find((b) => /start/i.test(b.name ?? ''));
      if (startish) return startish;
    }
    return buttons[pickChoiceIndex(choicePick, buttons.length)];
  };
  const pickActiveButton = () => {
    for (const group of player.activeGroups) {
      if (player.decisions.has(group)) continue;
      const buttons = findButtonsInStage(player, group);
      if (buttons.length > 0) {
        recordButtonChoice(group, buttons);
        // Live EXCALL stage snapshot at the decision point (see the
        // awaitDecision note: system scenes skip pageInput entirely).
        if (isExcall) takeWebGlSnapshot(`${scene}@decision${group}`);
        player.decisions.set(group, pickFrom(buttons).id);
        player.decisionReady?.();
        return true;
      }
    }
    return false;
  };

  // Synthetic input: present every sampled mouse/key op over an 8-phase
  // cycle (on_down/on_up/on_down_up/is_down/hold for the left button and
  // confirm keys, then right/cancel, then directions/wheel), resting the
  // pointer over a visible button on press phases. Same contract as
  // tests/helpers/siglus-headless-boot.mjs advanceSyntheticInput.
  const advanceSyntheticInput = () => {
    pollTicks++;
    const inp = player.display._input;
    if (inp) {
      inp.mouseStates.clear();
      inp.keyStates.clear();
      const phase = pollTicks % 8;
      const setMouse = (btn, ops) => {
        for (const op of ops) inp.mouseStates.set(`${btn}:${op}`, 1);
      };
      const setKeys = (vks, ops) => {
        for (const vk of vks) for (const op of ops) inp.keyStates.set(`${vk}:${op}`, 1);
      };
      if (phase === 0) {
        // Pointer-polled menus nest their hit areas: title buttons are
        // children of a world object and map spots are framed children
        // with no button group at all (script hit-tests pointer against
        // object x/y + width/height props 24/25). Scan recursively:
        // visible buttons first (start-named wins), otherwise the
        // smallest visible framed object. Mirrors the headless boot
        // helper (angel-beats _sys_menu_tt01 title world 290).
        let target = null;
        let framed = null;
        const scan = (map, depth) => {
          if (!map || depth > 6) return;
          const values = map instanceof Map ? map.values() : map;
          for (const obj of values) {
            if (obj.visible && !obj.disabled) {
              if (obj.button) {
                if (/start/i.test(obj.name ?? '')) {
                  target = obj;
                  return;
                }
                target ??= obj;
              } else if (obj.frames?.[0]?.width > 0 && obj.frames[0].height > 0) {
                const area = obj.frames[0].width * obj.frames[0].height;
                if (!framed || area < framed.area) framed = {obj, area};
              }
            }
            if (obj.children) scan(obj.children, depth + 1);
            if (target && /start/i.test(target.name ?? '')) return;
          }
        };
        for (const map of [player.systemObjects, player.objects?.[0], player.objects?.[1]]) {
          scan(map, 0);
          if (target && /start/i.test(target.name ?? '')) break;
        }
        if (target) {
          inp.pointerX = (target.x ?? 0) + 20;
          inp.pointerY = (target.y ?? 0) + 20;
        } else if (framed) {
          const frame = framed.obj.frames[0];
          inp.pointerX = (framed.obj.x ?? 0) + Math.floor(frame.width / 2);
          inp.pointerY = (framed.obj.y ?? 0) + Math.floor(frame.height / 2);
        }
        setMouse(0, [1, 5, 6, 16]);
        setKeys([13, 88], [1, 5, 6, 16]);
      } else if (phase === 2) {
        setMouse(0, [4]);
        setKeys([13, 88], [4]);
      } else if (phase === 4) {
        setMouse(1, [1, 5, 6, 16]);
        setKeys([27, 90], [1, 5, 6, 16]);
      } else if (phase === 6) {
        setKeys([38, 40, 37, 39], [1, 5, 6, 16]);
        inp.wheel = 1;
      }
    }
    pickActiveButton();
  };
  const pollTickLimit = () => {
    if (pollTicks > maxPollTicks) {
      stoppedReason = 'maxPollTicks';
      player.controller.abort(new Error('SWEEP_LIMIT'));
    }
  };

  const frameClock = createSweepFrameClock();
  player.delay = makeSweepDelay(frameClock, () => {
    advanceSyntheticInput();
    pollTickLimit();
  });
  player.nextInput = async () => {
    player.controller.signal.throwIfAborted();
    frameClock.advance(SWEEP_FRAME_SLICE_MS);
    advanceSyntheticInput();
    pollTickLimit();
    // pollTickLimit aborts the controller past the poll budget; without
    // re-checking, a select loop whose decision never lands (no buttons
    // found for the pending group) spins here forever because this stub
    // returns immediately on every tick.
    player.controller.signal.throwIfAborted();
  };
  player.waitAudio = async () => 0;
  player.waitObjectMovie = async () => 0;
  player.playMovie = async () => 0;
  player.printMessage = async (text) => {
    player.display.append(text);
  };
  player.runSelbtn = async (cmd) => {
    const choices = (cmd?.args ?? []).filter((a) => typeof a === 'string' && a.length > 0);
    if (choices.length > 0) {
      choicesHit.push({scene: cmd.scene, line: cmd.line, count: choices.length});
      return pickChoiceIndex(choicePick, choices.length);
    }
    return 0;
  };
  const origMwndCommand = player.mwndCommand?.bind(player);
  player.mwndCommand = async (command) => {
    // Global 19 delegates to the active MWND op5 selection handler
    // (0x55173c -> 0x554ae1 -> siglusRunSelbtn); intercept it with the same
    // synthetic picker as roots 76/77 instead of awaiting real user input.
    if (command?.path?.length === 1 && command.path[0] === 19) {
      return player.runSelbtn(command, false);
    }
    return origMwndCommand?.(command);
  };
  const takeWebGlSnapshot = (label) => {
    if (!webglSnapshots) return;
    const snap = evaluateWebGlSnapshot(player, {
      now: performance.now(),
      width: player.display?.width ?? 1920,
      height: player.display?.height ?? 1080,
      label,
    });
    webgl.snapshots += snap.snapshots;
    webgl.quads += snap.quads;
    webgl.probes += snap.probes;
    webgl.violations.push(...snap.violations);
    webgl.errors.push(...snap.errors);
  };
  player.awaitDecision = async (group) => {
    const buttons = findButtonsInStage(player, group);
    if (buttons.length > 0) {
      recordButtonChoice(group, buttons);
      return pickFrom(buttons).id;
    }
    return 0;
  };
  player.pageInput = async () => {
    pages++;
    pollTicks = 0;
    findNonFiniteValues(player.objects?.[0], `${scene}:objects[0]@page${pages}`, nanViolations);
    findNonFiniteValues(player.objects?.[1], `${scene}:objects[1]@page${pages}`, nanViolations);
    findNonFiniteValues(player.stageEffects, `${scene}:stageEffects@page${pages}`, nanViolations);
    findNonFiniteValues(
      player.backMessageObjects,
      `${scene}:backMessageObjects@page${pages}`,
      nanViolations,
    );
    findNonFiniteValues(
      player.messageObjects,
      `${scene}:messageObjects@page${pages}`,
      nanViolations,
    );
    findNonFiniteValues(player.messageFaces, `${scene}:messageFaces@page${pages}`, nanViolations);
    takeWebGlSnapshot(`${scene}@page${pages}`);
    if (pages >= maxPages) {
      stoppedReason = `maxPages=${maxPages}`;
      player.controller.abort(new Error('SWEEP_LIMIT'));
    }
  };

  player.vm = new SiglusVm(
    game.pack,
    {
      command: async (cmd) => {
        cmds++;
        if (cmd.scene) shared.scenesVisited.add(cmd.scene);
        if (cmd.path.length > 0 && cmd.path[0] >= 0 && cmd.path[0] < 0x10000) {
          shared.observedCommands.add(player.normalizePathKey(cmd.path));
        }
        if (cmd.path.length === 1 && cmd.path[0] === 6 && ++dispCount >= 2) {
          dispCount = 0;
          advanceSyntheticInput();
        }
        if (cmds >= maxCommands) {
          stoppedReason = `maxCommands=${maxCommands}`;
          player.controller.abort(new Error('SWEEP_LIMIT'));
        }
        return origCommand(cmd);
      },
      property: (p, value) => {
        if (p.length > 0 && p[0] >= 0 && p[0] < 0x10000) {
          shared.observedProperties.add(player.normalizePathKey(p));
        }
        return origProperty(p, value);
      },
      trace: () => {},
      resetStageForMenu: () => player.resetStageForMenu(),
      yieldDelay: () => 0,
      message: (tag) => {
        player.beginMessage();
        if (tag.tag === 'name') player.display.name(tag.value);
        else return player.printMessage(tag.value);
      },
    },
    player.controller.signal,
    {scene: menu?.split('"')[1] ?? '__sys_menu', entry: Number(menuEntry ?? 0)},
    parseSiglusFlagCounts(game.config),
  );

  const beforeExcall = captureExcallBaseline(player);
  let excallLeaks = [];

  const timer = setTimeout(() => {
    stoppedReason = `timeout(${timeoutMs}ms)`;
    player.controller.abort(new Error('SWEEP_LIMIT'));
  }, timeoutMs);

  // MSGBK.LOAD_CALL backlog-jump dialog (string label entry): the only
  // real caller is siglusOpenHistory, which pins historyTarget +
  // historyTargetPoint before callSystemScene('MSGBK.LOAD_CALL'); the
  // YES path routes through syscom 310 -> selectedSave -> loadSave,
  // replacing the stage. Emulate that caller contract (target = the
  // empty pre-dialog snapshot; captureSave needs a running frame, so
  // push the entry frame just for the snapshot) instead of entering
  // the dialog bare and reporting its overlay objects as an EXCALL leak.
  const backlogJumpDialog =
    typeof entry === 'string' && (game.config.get('MSGBK.LOAD_CALL') ?? '').includes(`"${scene}"`);
  if (backlogJumpDialog) {
    const frame = player.vm.entry(scene, 0);
    player.vm.frames.push(frame);
    try {
      player.historyTarget = player.captureSave(false, true, 0);
      player.historyTargetPoint = player.captureSave(false, false, 0);
    } finally {
      player.vm.frames.pop();
    }
  }

  frameClock.install();
  try {
    if (isExcall) {
      const origCallScene = player.vm.callScene.bind(player.vm);
      let first = true;
      player.vm.callScene = async (s, e = 0, p = []) => {
        if (first) {
          first = false;
          // vm.run only takes numeric entries; a string label must go
          // through callScene's commandOffset resolution (with a dummy
          // suspended frame, as in the real story stack underneath).
          if (typeof e === 'string') {
            const dummy = player.vm.entry(s, 0);
            player.vm.frames.push(dummy);
            return origCallScene(s, e, p).finally(() => player.vm.frames.pop());
          }
          return player.vm.run(s, e);
        }
        return origCallScene(s, e, p);
      };
      await player.runSystemScene(scene, entry, []);
    } else {
      await player.vm.run(scene, entry);
    }
  } catch (err) {
    if (backlogJumpDialog && err === player.vm.pendingLoad?.checkpoint) {
      // YES path loaded the pinned historyTarget via vm.requestLoad;
      // run its beforeResume (restoreSave) directly (it host-calls
      // callScene, so push a suspended frame for it).
      const pending = player.vm.pendingLoad;
      player.vm.pendingLoad = undefined;
      const frame = player.vm.entry(scene, 0);
      player.vm.frames.push(frame);
      try {
        await pending.beforeResume();
      } finally {
        player.vm.frames.pop();
      }
    } else if (
      err?.message !== 'SWEEP_LIMIT' &&
      player.controller.signal.reason?.message !== 'SWEEP_LIMIT' &&
      !(err?.name === 'AbortError' && player.controller.signal.aborted)
    ) {
      runtimeError = String(err?.stack ?? err);
    }
  } finally {
    clearTimeout(timer);
    frameClock.restore();
  }

  if (backlogJumpDialog) {
    player.historyTarget = undefined;
    player.historyTargetPoint = undefined;
  }

  if (isExcall) excallLeaks = checkExcallLeaks(player, beforeExcall);
  findNonFiniteValues(player.objects?.[0], `${scene}:end:objects[0]`, nanViolations);
  findNonFiniteValues(player.stageEffects, `${scene}:end:stageEffects`, nanViolations);
  takeWebGlSnapshot(`${scene}@end`);

  for (const m of player.display._unknownProxyCalls ?? []) shared.unknownDisplayMethods.add(m);
  for (const m of player.display._missingGraphics ?? [])
    shared.missingGraphics.add(`${scene}:${m}`);
  for (const m of player.audio._missingAudioAssets ?? []) shared.missingAudio.add(`${scene}:${m}`);
  for (const [k, v] of player.unhandledCommands ?? []) shared.unhandledCommands.set(k, v);
  for (const [k, v] of player.unhandledProperties ?? []) shared.unhandledProperties.set(k, v);

  return {
    scene,
    entry,
    choicePick,
    isExcall,
    cmds,
    pages,
    choicesHit,
    buttonChoicesHit,
    stoppedReason,
    runtimeError,
    nanViolations: nanViolations.slice(0, 25),
    webgl: {
      snapshots: webgl.snapshots,
      quads: webgl.quads,
      probes: webgl.probes,
      violations: webgl.violations.slice(0, 25),
      errors: webgl.errors.slice(0, 25),
    },
    excallLeaks,
    unhandledCmds: player.unhandledCommands?.size ?? 0,
    unhandledProps: player.unhandledProperties?.size ?? 0,
  };
}

// ---------------------------------------------------------------------------
// Per-game sweep driver
// ---------------------------------------------------------------------------

function profileSeedFlags(binary) {
  try {
    const profilePath = path.join(REPO_ROOT, binary.profile ?? '');
    if (!binary.profile || !fs.existsSync(profilePath)) return null;
    const profile = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
    const system = new Map();
    for (const pair of profile.title?.systemFlags ?? []) system.set(pair[0], pair[1]);
    for (const pair of profile.extras?.systemFlags ?? []) system.set(pair[0], pair[1]);
    const gallery = profile.title?.galleryFlags ?? profile.extras?.galleryFlags ?? [];
    if (system.size === 0 && gallery.length === 0) return null;
    return {system: [...system.entries()], gallery};
  } catch {
    return null;
  }
}

function assetFailureCount(assets) {
  if (!assets) return 0;
  let count = 0;
  for (const bucket of ['dbs', 'cgm', 'tct', 'gan', 'ovk', 'owp', 'omv', 'wmv', 'g00']) {
    count += assets[bucket]?.failures?.length ?? 0;
  }
  // BGM table slots with no shipped file are reported as warnings, not
  // failures: shipped Gameexe.dat tables routinely carry slots for tracks
  // the title never ships (e.g. fortune-world lists 32 BGM entries but
  // ships 22 files).
  return count;
}

export async function runGameSweep(binary, options) {
  const t0 = Date.now();
  const dataDir = resolveGameDataDir(binary.gameDir);
  if (!dataDir) {
    return {
      game: binary.id,
      skipped: true,
      reason: `Scene.pck/Gameexe.dat not found under ${binary.gameDir} (volume unmounted?)`,
      elapsedMs: Date.now() - t0,
    };
  }
  const {game, files} = await loadHeadlessGame(dataDir);
  const getG00Meta = makeG00MetaCache(files);
  const discovery = discoverScenes(game);
  const shared = createCorpusShared();
  const webglSnapshots = Boolean(options.webglSnapshots);
  const limitList = (list) =>
    Number.isFinite(options.limit) ? list.slice(0, options.limit) : list;

  const summary = {
    game: binary.id,
    fileVersion: binary.fileVersion,
    dataDir: path.relative(REPO_ROOT, dataDir),
    totalScenes: discovery.total,
    discovery: {
      startScene: discovery.startScene,
      menuScene: discovery.menuScene,
      story: discovery.story.length,
      system: discovery.system.length,
      excallCandidates: discovery.excallCandidates.length,
    },
    phases: {},
  };

  if (options.assets) {
    summary.phases.assets = await runAssetPhase(files, game, {g00Limit: options.g00Limit});
  }

  const sceneRuns = [];
  const collect = (result) => {
    sceneRuns.push(result);
    if (options.verbose) {
      console.log(
        `  [${binary.id}] ${result.scene}${result.isExcall ? ' (excall)' : ''} pick=${result.choicePick} cmds=${result.cmds} pages=${result.pages} stopped=${result.stoppedReason}${result.runtimeError ? ' ERROR: ' + result.runtimeError.split('\n')[0] : ''}`,
      );
    }
  };

  if (options.runScenes && discovery.startScene) {
    const naturalPicks = options.choices
      ? [0, 1, 2].slice(0, Math.max(1, options.maxBranches))
      : [0];
    for (const pick of naturalPicks) {
      collect(
        await runCorpusSceneUnit(game, files, getG00Meta, shared, {
          scene: discovery.startScene,
          choicePick: pick,
          maxCommands: 50000,
          maxPages: 400,
          timeoutMs: 3000,
          preferStartButton: true,
          webglSnapshots,
        }),
      );
    }
  }

  if (options.runScenes) {
    for (const sc of limitList(discovery.story)) {
      const first = await runCorpusSceneUnit(game, files, getG00Meta, shared, {
        scene: sc,
        choicePick: 0,
        maxCommands: 20000,
        maxPages: 300,
        timeoutMs: 1200,
        webglSnapshots,
      });
      collect(first);
      if (options.choices) {
        for (const alt of planBranchPicks(first, options.maxBranches)) {
          collect(
            await runCorpusSceneUnit(game, files, getG00Meta, shared, {
              scene: sc,
              choicePick: alt,
              maxCommands: 20000,
              maxPages: 300,
              timeoutMs: 1000,
              webglSnapshots,
            }),
          );
        }
      }
    }
  }

  let excallRuns = [];
  if (options.excall) {
    const seedFlags = profileSeedFlags(binary);
    const {storylike} = classifyExcallCandidates(game, discovery);
    summary.phases.excallStorylike = [...storylike];
    for (const sc of limitList(discovery.excallCandidates)) {
      // Story subroutines/dead scenes (see classifyExcallCandidates) run
      // in story mode: post-free EXCALL leak checks do not apply to a
      // scene that never allocated the EXCALL stage.
      const asExcall = !storylike.has(sc);
      const result = await runCorpusSceneUnit(game, files, getG00Meta, shared, {
        scene: sc,
        entry: asExcall ? resolveSceneEntry(game, sc) : 0,
        isExcall: asExcall,
        maxCommands: 8000,
        maxPages: 40,
        timeoutMs: 800,
        seedFlags,
        webglSnapshots,
      });
      collect(result);
      excallRuns.push(result);
    }
  }

  const storyRuns = sceneRuns.filter((r) => !r.isExcall);
  const stoppedReasons = {};
  for (const r of sceneRuns) {
    const key = r.stoppedReason.startsWith('completed')
      ? 'completed'
      : r.stoppedReason.split('=')[0];
    stoppedReasons[key] = (stoppedReasons[key] ?? 0) + 1;
  }
  const webglAgg = {snapshots: 0, quads: 0, probes: 0, violations: [], errors: []};
  for (const r of sceneRuns) {
    webglAgg.snapshots += r.webgl.snapshots;
    webglAgg.quads += r.webgl.quads;
    webglAgg.probes += r.webgl.probes;
    webglAgg.violations.push(
      ...r.webgl.violations.map((v) => `${r.scene}[b${r.choicePick}]: ${v}`),
    );
    webglAgg.errors.push(...r.webgl.errors.map((v) => `${r.scene}[b${r.choicePick}]: ${v}`));
  }

  if (options.runScenes) {
    summary.phases.scenes = {
      targetScenes: limitList(discovery.story).length,
      runs: storyRuns.length,
      multiBranchRuns: storyRuns.filter((r) => r.choicePick > 0).length,
      totalCmds: storyRuns.reduce((a, r) => a + r.cmds, 0),
      totalPages: storyRuns.reduce((a, r) => a + r.pages, 0),
      runtimeErrors: sceneRuns
        .filter((r) => r.runtimeError)
        .map((r) => ({
          scene: r.scene,
          pick: r.choicePick,
          isExcall: r.isExcall,
          err: r.runtimeError.split('\n')[0],
        })),
      nanErrors: sceneRuns.flatMap((r) => r.nanViolations),
      stoppedReasons,
      webgl: {
        snapshots: webglAgg.snapshots,
        quads: webglAgg.quads,
        probes: webglAgg.probes,
        violations: webglAgg.violations.slice(0, 50),
        errors: webglAgg.errors.slice(0, 50),
      },
    };
  }
  if (options.excall) {
    summary.phases.excall = {
      targetScenes: limitList(discovery.excallCandidates).length,
      runs: excallRuns.length,
      totalCmds: excallRuns.reduce((a, r) => a + r.cmds, 0),
      webgl: {
        snapshots: excallRuns.reduce((a, r) => a + r.webgl.snapshots, 0),
        quads: excallRuns.reduce((a, r) => a + r.webgl.quads, 0),
        probes: excallRuns.reduce((a, r) => a + r.webgl.probes, 0),
        violations: excallRuns.flatMap((r) => r.webgl.violations),
        errors: excallRuns.flatMap((r) => r.webgl.errors),
      },
      runtimeErrors: excallRuns
        .filter((r) => r.runtimeError)
        .map((r) => ({scene: r.scene, err: r.runtimeError.split('\n')[0]})),
      excallLeaks: excallRuns
        .filter((r) => r.excallLeaks.length > 0)
        .map((r) => ({scene: r.scene, leaks: r.excallLeaks, stoppedReason: r.stoppedReason})),
      nanErrors: excallRuns.flatMap((r) => r.nanViolations),
    };
  }

  summary.coverage = {
    scenesVisited: shared.scenesVisited.size,
    uniqueCommands: shared.observedCommands.size,
    uniqueProperties: shared.observedProperties.size,
    unhandledCommands: [...shared.unhandledCommands.entries()],
    unhandledProperties: [...shared.unhandledProperties.entries()],
    unknownDisplayMethods: [...shared.unknownDisplayMethods],
    missingGraphicsCount: shared.missingGraphics.size,
    missingGraphicsSample: [...shared.missingGraphics].slice(0, 25),
    missingAudioCount: shared.missingAudio.size,
    missingAudioSample: [...shared.missingAudio].slice(0, 25),
  };
  summary.elapsedMs = Date.now() - t0;
  summary.hardFailures =
    (summary.phases.scenes?.runtimeErrors.length ?? 0) +
    (summary.phases.scenes?.nanErrors.length ?? 0) +
    webglAgg.violations.length +
    webglAgg.errors.length +
    (summary.phases.excall?.runtimeErrors.length ?? 0) +
    (summary.phases.excall?.excallLeaks.length ?? 0) +
    assetFailureCount(summary.phases.assets);
  return summary;
}

function printGameSummary(summary, options) {
  if (summary.skipped) {
    console.log(`\n=== ${summary.game}: SKIPPED (${summary.reason}) ===`);
    return;
  }
  console.log(
    `\n=== ${summary.game} (${summary.fileVersion ?? ''}) — ${summary.totalScenes} scenes ===`,
  );
  console.log(
    `  discovery: story=${summary.discovery.story} system=${summary.discovery.system} excall=${summary.discovery.excallCandidates} start=${summary.discovery.startScene} menu=${summary.discovery.menuScene}`,
  );
  const a = summary.phases.assets;
  if (a) {
    console.log(
      `  assets: DBS=${a.dbs.ok}/${a.dbs.total} CGM=${a.cgm.ok}/${a.cgm.total} TCT=${a.tct.ok}/${a.tct.total} GAN=${a.gan.ok}/${a.gan.total} OVK=${a.ovk.ok}/${a.ovk.total} OWP=${a.owp.ok}/${a.owp.total} OMV=${a.omv.ok}/${a.omv.total} WMV=${a.wmv.ok}/${a.wmv.total} G00=${a.g00.ok}/${a.g00.checked} (decoded ${a.g00.decoded}/${a.g00.total}) BGM=${a.bgmTable.ok}/${a.bgmTable.total}`,
    );
    for (const [k, bucket] of Object.entries(a)) {
      if (bucket?.failures?.length)
        console.log(
          `  [FAIL] assets.${k} (${bucket.failures.length}): ${bucket.failures.slice(0, 5).join('; ')}`,
        );
      if (bucket?.missing?.length)
        console.log(
          `  [WARN] assets.${k} missing (${bucket.missing.length}): ${bucket.missing.slice(0, 5).join('; ')}`,
        );
    }
  }
  const s = summary.phases.scenes;
  if (s) {
    console.log(
      `  scenes: ${s.targetScenes} scenes, ${s.runs} runs (+${s.multiBranchRuns} alt-branch) cmds=${s.totalCmds} pages=${s.totalPages} errs=${s.runtimeErrors.length} NaNs=${s.nanErrors.length} stopped=${JSON.stringify(s.stoppedReasons)}`,
    );
    for (const e of s.runtimeErrors.slice(0, 10))
      console.log(`  [ERR] ${e.scene}[b${e.pick}]: ${e.err}`);
    for (const n of s.nanErrors.slice(0, 10)) console.log(`  [NaN] ${n}`);
    if (options.webglSnapshots) {
      console.log(
        `  webgl: snapshots=${s.webgl.snapshots} quads=${s.webgl.quads} probes=${s.webgl.probes} violations=${s.webgl.violations.length} errors=${s.webgl.errors.length}`,
      );
      for (const v of s.webgl.violations.slice(0, 10)) console.log(`  [WEBGL] ${v}`);
      for (const v of s.webgl.errors.slice(0, 10)) console.log(`  [WEBGL-ERR] ${v}`);
    }
  }
  const x = summary.phases.excall;
  if (x) {
    console.log(
      `  excall: ${x.targetScenes} scenes cmds=${x.totalCmds} errs=${x.runtimeErrors.length} leaks=${x.excallLeaks.length} NaNs=${x.nanErrors.length}`,
    );
    for (const e of x.runtimeErrors.slice(0, 10)) console.log(`  [ERR] ${e.scene}: ${e.err}`);
    for (const l of x.excallLeaks.slice(0, 10))
      console.log(`  [LEAK] ${l.scene}: ${l.leaks.join(', ')}`);
    if (options.webglSnapshots) {
      console.log(
        `  webgl(excall): snapshots=${x.webgl.snapshots} quads=${x.webgl.quads} probes=${x.webgl.probes} violations=${x.webgl.violations.length} errors=${x.webgl.errors.length}`,
      );
      for (const v of x.webgl.violations.slice(0, 10)) console.log(`  [WEBGL] ${v}`);
      for (const v of x.webgl.errors.slice(0, 10)) console.log(`  [WEBGL-ERR] ${v}`);
    }
  }
  const c = summary.coverage;
  console.log(
    `  coverage: visited=${c.scenesVisited}/${summary.totalScenes} ops=${c.uniqueCommands}c/${c.uniqueProperties}p unhandled=${c.unhandledCommands.length}c/${c.unhandledProperties.length}p unknownDisplay=${c.unknownDisplayMethods.length} missingGfx=${c.missingGraphicsCount} missingAudio=${c.missingAudioCount} | ${summary.elapsedMs}ms`,
  );
  if (c.unknownDisplayMethods.length)
    console.log(`  [WARN] unknown display proxy calls: ${c.unknownDisplayMethods.join(', ')}`);
  if (c.unhandledCommands.length)
    console.log(
      `  [WARN] unhandled commands: ${c.unhandledCommands
        .slice(0, 10)
        .map(([k]) => k)
        .join(', ')}`,
    );
  if (c.unhandledProperties.length)
    console.log(
      `  [WARN] unhandled properties: ${c.unhandledProperties
        .slice(0, 10)
        .map(([k]) => k)
        .join(', ')}`,
    );
  if (c.missingGraphicsSample.length)
    console.log(
      `  [WARN] missing graphics sample: ${c.missingGraphicsSample.slice(0, 5).join('; ')}`,
    );
  if (c.missingAudioSample.length)
    console.log(`  [WARN] missing audio sample: ${c.missingAudioSample.slice(0, 5).join('; ')}`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

export async function main(argv = process.argv.slice(2)) {
  const options = parseCorpusSweepArgs(argv);
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  if (options.unknown.length > 0) {
    console.error(`Unknown argument(s): ${options.unknown.join(' ')}`);
    console.error(USAGE);
    return 2;
  }
  const corpus = loadCorpus();
  let binaries;
  try {
    binaries = selectCorpusGames(corpus, options.game);
  } catch (err) {
    console.error(err.message);
    return 2;
  }
  const t0 = Date.now();
  const games = [];
  let hardFailures = 0;
  for (const binary of binaries) {
    const summary = await runGameSweep(binary, options);
    games.push(summary);
    hardFailures += summary.hardFailures ?? 0;
    printGameSummary(summary, options);
  }
  const mounted = games.filter((g) => !g.skipped);
  const report = {
    game: options.game,
    phases: {
      scenes: options.runScenes,
      assets: options.assets,
      choices: options.choices,
      excall: options.excall,
      webglSnapshots: options.webglSnapshots,
    },
    totalScenes: mounted.reduce((a, g) => a + g.totalScenes, 0),
    hardFailures,
    elapsedMs: Date.now() - t0,
    games,
  };
  console.log(
    `\n=== CORPUS SWEEP SUMMARY: ${mounted.length}/${games.length} games mounted, ` +
      `${report.totalScenes} scenes, hardFailures=${hardFailures}, ${report.elapsedMs}ms ===`,
  );
  if (options.json) {
    const out = path.resolve(options.json);
    fs.mkdirSync(path.dirname(out), {recursive: true});
    fs.writeFileSync(out, JSON.stringify(report, null, 2));
    console.log(`  Wrote JSON report to ${out}`);
  }
  return hardFailures > 0 ? 1 : 0;
}

const isMainModule = (() => {
  try {
    return (
      process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href
    );
  } catch {
    return false;
  }
})();

if (isMainModule) {
  main()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
