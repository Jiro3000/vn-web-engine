#!/usr/bin/env node
/**
 * Automated Multi-Game Motion & Timing Oracle for SiglusEngine.
 *
 * Boots one or more real Siglus games in headless Chromium/Brave with WebGL2
 * enabled, drives playback generically (zero game-name branching), and verifies
 * real-frame motion & timing trajectories rather than endpoints alone:
 *
 *  1. webgl2-active        — WebGL2 compositor resolved, 0 present failures, 0 page errors.
 *  2. wipe-duration        — Non-skipped authored wipes (>= 150 ms) do not snap to 0 ms.
 *  3. wipe-frames          — Authored GPU wipes render multiple monotonic intermediate frames.
 *  4. wipe-gpu-path        — Pure-GL authored wipes execute on the WebGL2 GPU wipe shader.
 *  5. anim-trajectory      — Fresh multi-frame object animations advance monotonically without
 *                            snapping on frame 0 or jumping backward.
 *  6. post-pause-no-snap   — Freezing the stage via setScenePaused(true) accumulates
 *                            webglPauseOffset and never snaps subsequent wipes/animations
 *                            whose duration <= pauseOffset.
 *  7. text-speed-monotonic — Live dialogue text reveal scales monotonically with
 *                            playback.messageSpeed (slow > fast per-char, slow has multiple
 *                            partial snapshots, instant finishes < 120 ms).
 */
import {createHash} from 'node:crypto';
import {access, mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {tmpdir} from 'node:os';
import {delimiter, dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createStaticServer} from './serve-static.mjs';
import {DevToolsConnection} from './capture-browser-trace.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '..');
const DEFAULT_CORPUS_PATH = resolve(REPO_ROOT, 'tools/siglus-inventory/corpus.json');

export const DEFAULT_MOTION_THRESHOLDS = Object.freeze({
  minAuthoredWipeDurationMs: 150,
  minWipeDurationRatio: 0.45,
  minWipeFramesBase: 3,
  wipeFramesDivisorMs: 60,
  minAnimDurationMs: 200,
  maxAnimStallMs: 150,
  maxAnimInitialProgressRatio: 0.85,
  minPostPauseOffsetRatio: 0.8,
  minSlowTextDurationMs: 150,
  minSlowToFastRatio: 1.4,
  minSlowTextSamples: 3,
  maxInstantTextDurationMs: 120,
  minTextRunChars: 6,
});

function numOr(value, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * Pure, deterministic evaluator for a single game's captured motion & timing telemetry.
 * Exported so unit tests can assert every regression class without launching a browser.
 */
export function evaluateMotionTrajectory(report, rawThresholds = {}) {
  const t = {...DEFAULT_MOTION_THRESHOLDS, ...rawThresholds};
  const violations = [];
  const addViolation = (rule, message, evidence = undefined) => {
    violations.push({
      rule,
      severity: 'error',
      message,
      ...(evidence !== undefined ? {evidence} : {}),
    });
  };

  // 1. WebGL2 active & error-free
  const comp = report?.compositor ?? {};
  const pageErrors = Array.isArray(report?.pageErrors) ? report.pageErrors : [];
  if (comp.resolvedMode !== 'webgl2') {
    addViolation(
      'webgl2-active',
      `Expected resolvedCompositorMode === 'webgl2', got '${comp.resolvedMode ?? 'unknown'}'`,
      {resolvedMode: comp.resolvedMode, fallbackReason: comp.fallbackReason},
    );
  }
  if (numOr(comp.presentFailures, 0) > 0 || comp.failed === true) {
    addViolation(
      'webgl2-active',
      `WebGL2 compositor reported present failures (${numOr(comp.presentFailures, 0)})`,
      {presentFailures: numOr(comp.presentFailures, 0), failed: Boolean(comp.failed)},
    );
  }
  if (pageErrors.length > 0) {
    addViolation('webgl2-active', `Runtime page errors occurred (${pageErrors.length})`, {
      errors: pageErrors.slice(0, 5),
    });
  }

  // 2, 3, 4. Authored wipes: duration, intermediate frames, and GPU wipe shader path
  const wipes = Array.isArray(report?.wipes) ? report.wipes : [];
  const authoredWipes = [];
  let gpuWipes = 0;
  let postPauseAuthoredWipes = 0;

  for (const w of wipes) {
    if (!w || w.skipped || w.noWipeOption) continue;
    const rawDuration = numOr(w.duration, 0);
    const startTime = Math.max(0, numOr(w.startTime, 0));
    const effectiveDuration =
      typeof w.effectiveDuration === 'number' && Number.isFinite(w.effectiveDuration)
        ? w.effectiveDuration
        : Math.max(0, rawDuration - startTime);
    if (effectiveDuration < t.minAuthoredWipeDurationMs) continue;

    authoredWipes.push(w);
    const actualMs = numOr(w.actualMs, 0);
    const wipeDelta = numOr(w.wipeDelta, 0);
    const contDelta = numOr(w.contDelta, 0);
    const hasDomSurfaceDelta = Boolean(w.hasDomSurfaceDelta);
    const hasBarrier = Boolean(w.preBarrier || w.postBarrier || w.barrier);
    const prePresented = w.prePresented !== false;

    if (wipeDelta >= 1) gpuWipes++;
    if (w.afterPause) postPauseAuthoredWipes++;

    const minExpectedMs = Math.round(effectiveDuration * t.minWipeDurationRatio);
    if (actualMs < minExpectedMs) {
      const rule = w.afterPause ? 'post-pause-no-snap' : 'wipe-duration';
      addViolation(
        rule,
        `Authored wipe snapped (${actualMs}ms < ${minExpectedMs}ms for ${effectiveDuration}ms wipe at ${w.scene ?? '?'}:${w.line ?? 0})`,
        {
          scene: w.scene,
          line: w.line,
          duration: rawDuration,
          effectiveDuration,
          actualMs,
          minExpectedMs,
          wipeDelta,
          contDelta,
          afterPause: Boolean(w.afterPause),
          pauseOffset: numOr(w.pauseOffset, 0),
        },
      );
    }

    const minFrames = Math.max(
      t.minWipeFramesBase,
      Math.floor(effectiveDuration / t.wipeFramesDivisorMs),
    );
    if (wipeDelta >= 1 && contDelta < minFrames) {
      addViolation(
        'wipe-frames',
        `GPU wipe rendered too few intermediate frames (${contDelta} < ${minFrames} for ${effectiveDuration}ms wipe at ${w.scene ?? '?'}:${w.line ?? 0})`,
        {
          scene: w.scene,
          line: w.line,
          effectiveDuration,
          actualMs,
          wipeDelta,
          contDelta,
          minFrames,
        },
      );
    }

    if (wipeDelta < 1 && !hasDomSurfaceDelta && !hasBarrier && prePresented) {
      addViolation(
        'wipe-gpu-path',
        `Pure-GL authored wipe bypassed WebGL2 GPU wipe shader (wipeDelta=${wipeDelta} at ${w.scene ?? '?'}:${w.line ?? 0})`,
        {
          scene: w.scene,
          line: w.line,
          effectiveDuration,
          actualMs,
          wipeDelta,
          contDelta,
          hasDomSurfaceDelta,
          hasBarrier,
        },
      );
    }
  }

  // 5. Multi-frame animation trajectory monotonicity & non-snap
  const animTracks = Array.isArray(report?.animTracks) ? report.animTracks : [];
  let checkedAnims = 0;
  let insufficientAnims = 0;
  let postPauseCheckedAnims = 0;

  for (const a of animTracks) {
    if (!a || a.skipped) continue;
    const duration = numOr(a.duration, 0);
    if (duration < t.minAnimDurationMs) continue;
    // Only judge tracks freshly started during the observed phase unless marked fresh
    if (a.fresh === false) continue;

    const samples = Array.isArray(a.samples) ? a.samples : [];
    const initialElapsed =
      typeof a.initialElapsed === 'number' && Number.isFinite(a.initialElapsed)
        ? a.initialElapsed
        : samples.length > 0
          ? numOr(samples[0].elapsed, 0)
          : 0;
    const initialRem =
      typeof a.initialRem === 'number' && Number.isFinite(a.initialRem)
        ? a.initialRem
        : samples.length > 0 && typeof samples[0].rem === 'number'
          ? samples[0].rem
          : undefined;

    const maxInitialElapsed = duration * t.maxAnimInitialProgressRatio;
    const snappedAtStart =
      initialElapsed >= maxInitialElapsed || (initialRem !== undefined && initialRem <= 0);

    if (snappedAtStart) {
      const rule = a.afterPause ? 'post-pause-no-snap' : 'anim-trajectory';
      addViolation(
        rule,
        `Animation '${a.name ?? '?'}.${a.channel ?? '?'}' snapped on start (initialElapsed=${Math.round(initialElapsed)}ms, rem=${initialRem ?? 'n/a'}, dur=${duration}ms)`,
        {
          name: a.name,
          channel: a.channel,
          duration,
          initialElapsed,
          initialRem,
          afterPause: Boolean(a.afterPause),
          pauseOffset: numOr(a.pauseOffset, 0),
        },
      );
    }

    // Compare against the independent observation clock. A delayed start,
    // a completed track or a modal freeze is not an animation stall.
    let anchor;
    let stallMs = numOr(a.longestStallMs);
    let progress = false;
    for (const sample of samples) {
      if (
        sample.paused ||
        !Number.isFinite(sample.t) ||
        !Number.isFinite(sample.elapsed) ||
        sample.elapsed < 0 ||
        sample.elapsed >= duration
      ) {
        anchor = undefined;
        continue;
      }
      if (!anchor || sample.elapsed !== anchor.elapsed) {
        if (anchor && sample.elapsed > anchor.elapsed && sample.t > anchor.t) progress = true;
        anchor = sample;
      } else {
        stallMs = Math.max(stallMs, sample.t - anchor.t);
      }
    }
    if (stallMs >= t.maxAnimStallMs) {
      addViolation(
        'anim-trajectory',
        `Animation '${a.name ?? '?'}.${a.channel ?? '?'}' stalled for ${stallMs}ms`,
        {duration, stallMs},
      );
    }
    if (progress || stallMs >= t.maxAnimStallMs || snappedAtStart) {
      checkedAnims++;
      if (a.afterPause) postPauseCheckedAnims++;
    } else insufficientAnims++;

    if (samples.length >= 2) {
      let backwards = false;
      for (let i = 1; i < samples.length; i++) {
        const prev = numOr(samples[i - 1].elapsed, 0);
        const cur = numOr(samples[i].elapsed, 0);
        if (cur + 1 < prev) {
          backwards = true;
          break;
        }
      }
      if (backwards) {
        addViolation(
          'anim-trajectory',
          `Animation '${a.name ?? '?'}.${a.channel ?? '?'}' elapsed time moved backward across samples`,
          {name: a.name, channel: a.channel, duration, samples: samples.slice(0, 6)},
        );
      }
    }
  }

  // 6. Modal pause clock isolation verification
  const pauseTest = report?.pauseTest;
  if (pauseTest && !pauseTest.skipped) {
    const pauseMs = numOr(pauseTest.pauseMs, 0);
    const pauseDelta =
      typeof pauseTest.pauseDelta === 'number' && Number.isFinite(pauseTest.pauseDelta)
        ? pauseTest.pauseDelta
        : numOr(pauseTest.pauseOffsetAfter, 0) - numOr(pauseTest.pauseOffsetBefore, 0);
    const minPauseOffset = Math.round(pauseMs * t.minPostPauseOffsetRatio);
    if (pauseMs > 0 && pauseDelta < minPauseOffset) {
      addViolation(
        'post-pause-no-snap',
        `Stage clock did not freeze during modal pause (pauseDelta=${pauseDelta}ms < ${minPauseOffset}ms for ${pauseMs}ms pause)`,
        {
          pauseMs,
          pauseOffsetBefore: numOr(pauseTest.pauseOffsetBefore, 0),
          pauseOffsetAfter: numOr(pauseTest.pauseOffsetAfter, 0),
          pauseDelta,
          minPauseOffset,
        },
      );
    }
  }

  // 7. Text reveal speed monotonicity
  const textTest = report?.textSpeedTest;
  let textSpeedChecked = false;
  if (textTest && !textTest.skipped) {
    const {slow, fast, instant} = textTest;
    const valid = (run) =>
      run &&
      !run.skipped &&
      !run.scriptOverride &&
      !run.ruby &&
      Number.isFinite(run.revealMs) &&
      run.revealMs >= 0 &&
      numOr(run.charCount, 0) >= t.minTextRunChars;
    const validSlow = valid(slow);
    const validFast = valid(fast);
    const validInstant = valid(instant);
    const missing = ['slow', 'fast', 'instant'].filter((name) => !valid(textTest[name]));
    textSpeedChecked = missing.length === 0;

    if (validSlow) {
      const slowMs = numOr(slow.revealMs, 0);
      const slowSamples = numOr(slow.partialSnapshots, 0);
      if (slowMs < t.minSlowTextDurationMs) {
        addViolation(
          'text-speed-monotonic',
          `Slow text reveal finished too quickly (${slowMs}ms < ${t.minSlowTextDurationMs}ms for ${slow.charCount} chars at ${slow.speedMs}ms/char)`,
          {slow},
        );
      }
      if (slowSamples < t.minSlowTextSamples) {
        addViolation(
          'text-speed-monotonic',
          `Slow text reveal produced too few intermediate snapshots (${slowSamples} < ${t.minSlowTextSamples} for ${slow.charCount} chars)`,
          {slow},
        );
      }
    }

    if (validSlow && validFast) {
      const slowMs = numOr(slow.revealMs, 0);
      const fastMs = numOr(fast.revealMs, 0);
      const slowPerChar = slowMs / Math.max(1, slow.charCount - 1);
      const fastPerChar = Math.max(0.5, fastMs / Math.max(1, fast.charCount - 1));
      const ratio = slowPerChar / fastPerChar;
      if (ratio < t.minSlowToFastRatio) {
        addViolation(
          'text-speed-monotonic',
          `Slow text reveal was not proportionally slower than fast reveal (${slowPerChar.toFixed(1)} ms/char vs ${fastPerChar.toFixed(1)} ms/char, ratio ${ratio.toFixed(2)} < ${t.minSlowToFastRatio})`,
          {slow, fast, slowPerChar, fastPerChar, ratio},
        );
      }
    }

    if (validInstant) {
      const instantMs = numOr(instant.revealMs, 0);
      if (instantMs >= t.maxInstantTextDurationMs) {
        addViolation(
          'text-speed-monotonic',
          `Instant (nowait) text reveal took too long (${instantMs}ms >= ${t.maxInstantTextDurationMs}ms)`,
          {instant},
        );
      }
    }

    if (textTest.requireMeasurements !== false && missing.length) {
      addViolation(
        'text-speed-monotonic',
        `Missing valid dialogue measurements for ${missing.join(', ')}`,
        {missing},
      );
    }
  }

  return {
    ok: violations.length === 0,
    violations,
    summary: {
      gameId: report?.gameId ?? 'unknown',
      resolvedMode: comp.resolvedMode ?? 'unknown',
      presentCount: numOr(comp.presentCount, 0),
      presentFailures: numOr(comp.presentFailures, 0),
      authoredWipes: authoredWipes.length,
      gpuWipes,
      postPauseAuthoredWipes,
      checkedAnims,
      insufficientAnims,
      postPauseCheckedAnims,
      pauseDeltaMs: pauseTest
        ? typeof pauseTest.pauseDelta === 'number'
          ? pauseTest.pauseDelta
          : numOr(pauseTest.pauseOffsetAfter, 0) - numOr(pauseTest.pauseOffsetBefore, 0)
        : 0,
      textSpeedChecked,
      pageErrors: pageErrors.length,
      violationCount: violations.length,
    },
  };
}

export function parseMotionOracleArgs(argv) {
  const options = {
    games: [],
    all: false,
    dir: null,
    pages: 32,
    pauseMs: 2500,
    browser: null,
    json: false,
    output: null,
    timeoutS: 180,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--all') options.all = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--game' && argv[i + 1]) {
      options.games.push(
        ...argv[++i]
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      );
    } else if (arg === '--dir' && argv[i + 1]) options.dir = resolve(argv[++i]);
    else if (arg === '--browser' && argv[i + 1]) options.browser = argv[++i];
    else if (arg === '--output' && argv[i + 1]) options.output = resolve(argv[++i]);
    else if (arg === '--pages' && argv[i + 1]) options.pages = Number(argv[++i]);
    else if (arg === '--pause-ms' && argv[i + 1]) options.pauseMs = Number(argv[++i]);
    else if (arg === '--timeout-s' && argv[i + 1]) options.timeoutS = Number(argv[++i]);
    else throw new Error(`Unknown or incomplete argument: ${arg}`);
  }
  if (!Number.isFinite(options.pages) || options.pages < 4 || options.pages > 300) {
    throw new Error('--pages must be a number between 4 and 300');
  }
  if (!Number.isFinite(options.pauseMs) || options.pauseMs < 200 || options.pauseMs > 20000) {
    throw new Error('--pause-ms must be a number between 200 and 20000');
  }
  if (!Number.isFinite(options.timeoutS) || options.timeoutS < 30 || options.timeoutS > 1200) {
    throw new Error('--timeout-s must be a number between 30 and 1200');
  }
  return options;
}

async function pathExists(p) {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

export async function findBrowserExecutable(explicit) {
  const requested = explicit || process.env.BROWSER || process.env.CHROME_BIN;
  const candidates = requested
    ? [requested]
    : [
        '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Chromium.app/Contents/MacOS/Chromium',
        'brave-browser',
        'google-chrome',
        'google-chrome-stable',
        'chromium',
        'chromium-browser',
      ];
  for (const candidate of candidates) {
    const paths =
      candidate.includes('/') || candidate.includes('\\')
        ? [resolve(candidate)]
        : (process.env.PATH ?? '').split(delimiter).map((dir) => resolve(dir, candidate));
    for (const p of paths) {
      if (await pathExists(p)) return p;
    }
  }
  throw new Error(
    requested
      ? `Browser not found: ${requested}`
      : 'No Chromium/Brave browser found; pass --browser /path/to/browser or set BROWSER',
  );
}

async function loadOptionalProfile(profileRelPath) {
  if (!profileRelPath) return null;
  const full = resolve(REPO_ROOT, profileRelPath);
  if (!(await pathExists(full))) return null;
  try {
    return JSON.parse(await readFile(full, 'utf8'));
  } catch {
    return null;
  }
}

export async function resolveTargetGames(options, corpusPath = DEFAULT_CORPUS_PATH) {
  if (options.dir) {
    if (!(await pathExists(options.dir))) {
      throw new Error(`Game directory not found: ${options.dir}`);
    }
    return [
      {
        id: options.dir.split('/').pop() || 'custom',
        title: options.dir,
        gameDir: options.dir,
        profile: null,
      },
    ];
  }
  const corpus = JSON.parse(await readFile(corpusPath, 'utf8'));
  const entries = corpus.binaries ?? [];
  if (options.all) {
    const mounted = [];
    for (const entry of entries) {
      if (entry.gameDir && (await pathExists(entry.gameDir))) {
        mounted.push({
          id: entry.id,
          title: entry.title,
          gameDir: entry.gameDir,
          profile: await loadOptionalProfile(entry.profile),
        });
      }
    }
    if (!mounted.length)
      throw new Error('No corpus game directories are currently mounted on disk.');
    return mounted;
  }
  const wantedIds = options.games.length > 0 ? options.games : ['anemoi'];
  const targets = [];
  for (const id of wantedIds) {
    const entry = entries.find((e) => e.id === id);
    if (!entry)
      throw new Error(
        `Unknown corpus game id '${id}'. Known: ${entries.map((e) => e.id).join(', ')}`,
      );
    if (!entry.gameDir || !(await pathExists(entry.gameDir))) {
      throw new Error(`Game directory for '${id}' is not mounted: ${entry.gameDir}`);
    }
    targets.push({
      id: entry.id,
      title: entry.title,
      gameDir: entry.gameDir,
      profile: await loadOptionalProfile(entry.profile),
    });
  }
  return targets;
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

const IN_PAGE_HOOK_SCRIPT = `
(() => {
  window.__oracle = {
    recording: false,
    afterPause: false,
    phaseStartedGameNow: 0,
    pauseResumeGameNow: 0,
    curPos: {scene: '', line: 0},
    pageErrors: [],
    wipes: [],
    animTracks: new Map(),
    textRuns: [],
    hooked: false,
  };

  window.addEventListener('error', (ev) => {
    window.__oracle.pageErrors.push(String(ev.message || ev.error || 'error'));
  });
  window.addEventListener('unhandledrejection', (ev) => {
    window.__oracle.pageErrors.push('unhandledrejection: ' + String(ev.reason || 'unknown'));
  });

  const surface = document.getElementById('siglus-surface');
  if (surface) {
    surface.addEventListener('siglus-tag', ({detail: tag}) => {
      if (tag?.scene) window.__oracle.curPos = {scene: tag.scene, line: tag.line ?? 0};
    });
  }

  const recordAnimSample = (name, channel, duration, started, elapsed, rem, pauseOffset, skipped) => {
    const o = window.__oracle;
    if (!o.recording || !(duration >= 200)) return;
    const key = name + '|' + channel + '|' + Math.round(started);
    let track = o.animTracks.get(key);
    if (!track) {
      const refStart = o.afterPause ? o.pauseResumeGameNow : o.phaseStartedGameNow;
      const fresh = started >= refStart - 250;
      track = {
        name,
        channel,
        duration: Math.round(duration),
        started: Math.round(started),
        fresh,
        afterPause: o.afterPause,
        pauseOffset: Math.round(pauseOffset),
        skipped: Boolean(skipped),
        initialElapsed: Math.round(elapsed),
        initialRem: typeof rem === 'number' ? Math.round(rem) : undefined,
        samples: [],
      };
      o.animTracks.set(key, track);
    }
    if (skipped) track.skipped = true;
    // Track stalls even after the bounded sample buffer fills. Subtract
    // completed pauses and skip observations during the current pause.
    const t = Math.round(performance.now() - pauseOffset);
    const roundedElapsed = Math.round(elapsed);
    if (track.lastElapsed !== roundedElapsed) {
      track.changedAt = t;
      track.lastElapsed = roundedElapsed;
    } else if (elapsed >= 0 && elapsed < duration) {
      track.longestStallMs = Math.max(track.longestStallMs ?? 0, t - track.changedAt);
    }
    const sample = {t, elapsed: roundedElapsed,
      ...(typeof rem === 'number' ? {rem: Math.round(rem)} : {})};
    if (track.samples.length < 16) track.samples.push(sample);
    else track.samples[15] = sample;
  };

  const sampleObjects = (p, d) => {
    const o = window.__oracle;
    if (!o.recording || d.webglPausedAt !== undefined) return;
    const list = p?.objects?.[0]?.values?.();
    if (!list) return;
    const now = d.presenterNow?.() ?? performance.now();
    const pauseOffset = d.webglPauseOffset ?? 0;
    const skipped = Boolean(p.skipping);
    const walk = (iter) => {
      for (const obj of iter) {
        if (!obj || !obj.visible) continue;
        const label = obj.name || ('slot:' + (obj.slotId ?? '?'));
        if (obj.horizontalMotion?.duration >= 200) {
          const hm = obj.horizontalMotion;
          recordAnimSample(label, 'hMotion', hm.duration, hm.started, now - hm.started, hm.started + hm.duration - now, pauseOffset, skipped);
        }
        if (obj.positionEvents) {
          for (const [ax, ev] of Object.entries(obj.positionEvents)) {
            if (ev?.time?.duration >= 200) {
              const s = (ev.started ?? now) + (ev.time.delay ?? 0);
              recordAnimSample(label, 'pos.' + ax, ev.time.duration, s, now - s, s + ev.time.duration - now, pauseOffset, skipped);
            }
          }
        }
        if (obj.scaleEvents) {
          for (const [ax, ev] of Object.entries(obj.scaleEvents)) {
            if (ev?.time?.duration >= 200) {
              const s = (ev.started ?? now) + (ev.time.delay ?? 0);
              recordAnimSample(label, 'scale.' + ax, ev.time.duration, s, now - s, s + ev.time.duration - now, pauseOffset, skipped);
            }
          }
        }
        if (obj.offsetEvents) {
          for (const [ax, mp] of Object.entries(obj.offsetEvents)) {
            if (!mp) continue;
            for (const [idx, ev] of mp.entries()) {
              if (ev?.time?.duration >= 200) {
                const s = (ev.started ?? now) + (ev.time.delay ?? 0);
                recordAnimSample(label, 'off.' + ax + '[' + idx + ']', ev.time.duration, s, now - s, s + ev.time.duration - now, pauseOffset, skipped);
              }
            }
          }
        }
        if (obj.intEvents?.size) {
          for (const [k, ev] of obj.intEvents.entries()) {
            if (ev && ev.mode === 0 && ev.duration >= 200) {
              const rem = ev.endAt - now;
              const startEst = ev.endAt - ev.duration;
              if (rem > -120) {
                recordAnimSample(label, 'int:' + k, ev.duration, startEst, now - startEst, rem, pauseOffset, skipped);
              }
            }
          }
        }
        if (obj.children?.size) walk(obj.children.values());
      }
    };
    walk(list);
  };

  window.__oracleHookLoop = () => {
    const p = window.__runtime?.currentPlayer;
    if (!p || !p.display) {
      setTimeout(window.__oracleHookLoop, 15);
      return;
    }
    if (window.__oracle.hooked) return;
    window.__oracle.hooked = true;
    const d = p.display;

    const origShow = d.show.bind(d);
    d.show = async function(objects, duration, button, fan, speedMode, startTime) {
      const o = window.__oracle;
      const t0 = performance.now();
      const list = [...objects];
      const pos = {...o.curPos};
      const pre = d.compositorStats?.();
      const skippedBefore = Boolean(p.skipping);
      const afterPauseAtStart = o.afterPause;
      const pauseOffsetAtStart = Math.round(d.webglPauseOffset ?? 0);
      const res = await origShow(list, duration, button, fan, speedMode, startTime);
      if (o.recording) {
        const dt = Math.round(performance.now() - t0);
        const post = d.compositorStats?.();
        const skippedAfter = Boolean(p.skipping);
        const st = typeof startTime === 'number' && Number.isFinite(startTime) ? startTime : 0;
        const dur = typeof duration === 'number' && Number.isFinite(duration) ? duration : 0;
        const hasDomSurfaceDelta = Boolean(
          pre?.hybridBarrier ||
          post?.hybridBarrier ||
          (pre?.hybridDomFallbackSprites ?? 0) > 0 ||
          (post?.hybridDomFallbackSprites ?? 0) > 0,
        );
        o.wipes.push({
          kind: 'show',
          scene: pos.scene,
          line: pos.line,
          duration: dur,
          startTime: st,
          effectiveDuration: Math.max(0, dur - st),
          actualMs: dt,
          wipeDelta: (post?.wipeCount ?? 0) - (pre?.wipeCount ?? 0),
          contDelta: (post?.continuousFrames ?? 0) - (pre?.continuousFrames ?? 0),
          prePresented: Boolean(pre?.presented),
          preBarrier: pre?.hybridBarrier ?? null,
          postBarrier: post?.hybridBarrier ?? null,
          hasDomSurfaceDelta,
          skipped: skippedBefore || skippedAfter,
          noWipeOption: Boolean(p.systemOption?.('NO_WIPE_ANIME_ONOFF')),
          afterPause: afterPauseAtStart,
          pauseOffset: pauseOffsetAtStart,
          fan: fan ? ('values' in fan ? 'mask:' + (fan.nativeType ?? 'custom') : 'fan') : 'fade',
          speedMode: speedMode ?? 0,
        });
      }
      return res;
    };

    if (typeof d.setBackground === 'function') {
      const origSetBg = d.setBackground.bind(d);
      d.setBackground = async function(name, duration, pan, clearCast, coversScene) {
        const o = window.__oracle;
        const t0 = performance.now();
        const pos = {...o.curPos};
        const pre = d.compositorStats?.();
        const skippedBefore = Boolean(p.skipping);
        const afterPauseAtStart = o.afterPause;
        const pauseOffsetAtStart = Math.round(d.webglPauseOffset ?? 0);
        const res = await origSetBg(name, duration, pan, clearCast, coversScene);
        if (o.recording) {
          const dt = Math.round(performance.now() - t0);
          const post = d.compositorStats?.();
          const skippedAfter = Boolean(p.skipping);
          const dur = typeof duration === 'number' && Number.isFinite(duration) ? duration : 0;
          const hasDomSurfaceDelta = Boolean(
            pan ||
            pre?.hybridBarrier ||
            post?.hybridBarrier ||
            (pre?.hybridDomFallbackSprites ?? 0) > 0 ||
            (post?.hybridDomFallbackSprites ?? 0) > 0,
          );
          o.wipes.push({
            kind: 'setBackground',
            scene: pos.scene,
            line: pos.line,
            duration: dur,
            startTime: 0,
            effectiveDuration: Math.max(0, dur),
            actualMs: dt,
            wipeDelta: (post?.wipeCount ?? 0) - (pre?.wipeCount ?? 0),
            contDelta: (post?.continuousFrames ?? 0) - (pre?.continuousFrames ?? 0),
            prePresented: Boolean(pre?.presented),
            preBarrier: pre?.hybridBarrier ?? null,
            postBarrier: post?.hybridBarrier ?? null,
            hasDomSurfaceDelta,
            skipped: skippedBefore || skippedAfter,
            noWipeOption: Boolean(p.systemOption?.('NO_WIPE_ANIME_ONOFF')),
            afterPause: afterPauseAtStart,
            pauseOffset: pauseOffsetAtStart,
            fan: pan ? 'bg-pan' : 'bg-fade',
            speedMode: 0,
          });
        }
        return res;
      };
    }

    const origAppendRun = d.appendRun.bind(d);
    d.appendRun = function(first, color) {
      const run = origAppendRun(first, color);
      const o = window.__oracle;
      if (!o.recording || !run || typeof run.reveal !== 'function') return run;
      const t0 = performance.now();
      const entry = {
        scene: o.curPos.scene,
        line: o.curPos.line,
        speedMs: p.playback?.messageSpeed ?? 0,
        nowait: Boolean(p.playback?.messageNowait),
        scriptOverride: (p.speed !== undefined && p.speed !== -1) || Boolean(p.scriptMessageNowait),
        skipped: Boolean(p.skipping),
        ruby: Boolean(run.ruby),
        charCount: [...String(first ?? '')].length,
        revealMs: 0,
        partialSnapshots: 0,
        textPreview: String(first ?? '').slice(0, 24),
        lastLen: [...String(first ?? '')].length,
      };
      o.textRuns.push(entry);
      const origReveal = run.reveal.bind(run);
      run.reveal = function(nextText) {
        const res = origReveal(nextText);
        const s = String(nextText ?? '');
        const len = [...s].length;
        const elapsed = Math.round(performance.now() - t0);
        if (p.skipping) entry.skipped = true;
        if (len > entry.lastLen) {
          entry.partialSnapshots++;
          entry.lastLen = len;
        }
        entry.charCount = Math.max(entry.charCount, len);
        entry.revealMs = elapsed;
        entry.textPreview = s.slice(0, 24);
        return res;
      };
      return run;
    };

    const tick = () => {
      try { sampleObjects(p, d); } catch {}
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  window.__oracleStartRecording = () => {
    const p = window.__runtime?.currentPlayer;
    const d = p?.display;
    const now = d?.presenterNow?.() ?? performance.now();
    window.__oracle.phaseStartedGameNow = now;
    window.__oracle.recording = true;
  };

  window.__oracleMarkAfterPause = () => {
    const p = window.__runtime?.currentPlayer;
    const d = p?.display;
    window.__oracle.pauseResumeGameNow = d?.presenterNow?.() ?? performance.now();
    window.__oracle.afterPause = true;
  };

  window.__oracleHookLoop();
})();
`;

async function findSiglusRuntimeAsset(siteDir) {
  for (const name of await readdir(join(siteDir, 'assets'))) {
    if (!name.startsWith('siglus-') || !name.endsWith('.js')) continue;
    const text = await readFile(join(siteDir, 'assets', name), 'utf8');
    if (/export\s*\{[^}]*\bcurrentPlayer\b/.test(text)) return '/assets/' + name;
  }
  throw new Error('Missing compiled siglus runtime chunk in site/assets (run npm run build first)');
}

export async function runMotionOracleForGame(target, options = {}) {
  const browserPath = await findBrowserExecutable(options.browser);
  const pages = options.pages ?? 32;
  const pauseMs = options.pauseMs ?? 2500;
  const timeoutMs = (options.timeoutS ?? 180) * 1000;
  const deadline = Date.now() + timeoutMs;

  const siteDir = resolve(REPO_ROOT, 'site');
  const runtimeAsset = await findSiglusRuntimeAsset(siteDir);
  const server = await createStaticServer({root: siteDir});
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const baseOrigin = `http://127.0.0.1:${server.address().port}`;
  const tmpProfile = await mkdtemp(join(tmpdir(), 'siglus-motion-oracle-'));

  let child;
  let cdp;
  const cdpExceptions = [];

  try {
    const wsUrlPromise = new Promise((resolveWs, rejectWs) => {
      child = spawn(
        browserPath,
        [
          '--headless=new',
          '--window-size=1280,800',
          '--incognito',
          '--mute-audio',
          '--enable-webgl',
          '--ignore-gpu-blocklist',
          '--disable-background-timer-throttling',
          '--disable-backgrounding-occluded-windows',
          '--disable-renderer-backgrounding',
          '--autoplay-policy=no-user-gesture-required',
          '--remote-debugging-port=0',
          `--user-data-dir=${tmpProfile}`,
          '--no-first-run',
          '--no-default-browser-check',
          'about:blank',
        ],
        {stdio: ['ignore', 'ignore', 'pipe']},
      );
      let stderr = '';
      const timer = setTimeout(() => rejectWs(new Error('Browser startup timed out')), 25000);
      child.stderr.on('data', (chunk) => {
        stderr = (stderr + chunk.toString('utf8')).slice(-8192);
        const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) {
          clearTimeout(timer);
          resolveWs(m[1]);
        }
      });
      child.on('exit', (code) => {
        if (!stderr.includes('DevTools listening')) {
          clearTimeout(timer);
          rejectWs(new Error(`Browser exited early (${code}): ${stderr.slice(0, 400)}`));
        }
      });
    });

    const browserWs = await wsUrlPromise;
    cdp = await DevToolsConnection.connect(browserWs);
    const {targetId} = await cdp.command('Target.createTarget', {
      url: `${baseOrigin}/siglus.html?siglus-trace`,
    });
    const {sessionId} = await cdp.command('Target.attachToTarget', {
      targetId,
      flatten: true,
    });
    const send = (method, params = {}) => cdp.command(method, params, sessionId);
    const evalJs = async (expression) => {
      const r = await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (r.exceptionDetails) {
        throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      }
      return r.result?.value;
    };

    const clickAt = async (x, y) => {
      const rx = Math.round(x);
      const ry = Math.round(y);
      await send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: rx, y: ry});
      await delay(35);
      await send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: rx,
        y: ry,
        button: 'left',
        clickCount: 1,
      });
      await delay(35);
      await send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: rx,
        y: ry,
        button: 'left',
        clickCount: 1,
      });
    };

    await send('Page.bringToFront');
    for (const domain of ['Page', 'DOM', 'Runtime', 'Log']) {
      await send(`${domain}.enable`);
    }
    await send('Emulation.setFocusEmulationEnabled', {enabled: true});

    for (let i = 0; i < 60; i++) {
      const ready = await evalJs(
        `typeof document.querySelector('#files')?.onchange === 'function'`,
      );
      if (ready) break;
      await delay(100);
    }

    await evalJs(
      `import(${JSON.stringify(baseOrigin + runtimeAsset)}).then((m) => { window.__runtime = m; })`,
    );

    const setGameFolder = async () => {
      const {root: docRoot} = await send('DOM.getDocument', {depth: -1, pierce: true});
      const {nodeId} = await send('DOM.querySelector', {
        nodeId: docRoot.nodeId,
        selector: '#files',
      });
      await send('DOM.setFileInputFiles', {nodeId, files: [target.gameDir]});
    };
    await setGameFolder();
    let playReady = false;
    for (let i = 0; i < 120; i++) {
      if (Date.now() > deadline) throw new Error(`Timed out loading game folder: ${target.id}`);
      await delay(500);
      const dis = await evalJs(`document.querySelector('#play')?.disabled`);
      if (dis === false) {
        playReady = true;
        break;
      }
      if (i > 0 && i % 30 === 0) await setGameFolder().catch(() => {});
    }
    if (!playReady) throw new Error(`#play button never became enabled for ${target.id}`);

    await evalJs(IN_PAGE_HOOK_SCRIPT);

    const profileTitleSeed = target.profile?.title ?? null;
    if (profileTitleSeed?.systemFlags?.length || profileTitleSeed?.galleryFlags?.length) {
      const entries = await readdir(target.gameDir);
      const sceneFile = entries.find((name) => name.toLowerCase() === 'scene.pck');
      if (sceneFile) {
        const sceneBytes = await readFile(join(target.gameDir, sceneFile));
        const saveKey = 'siglus:' + createHash('sha256').update(sceneBytes).digest('hex');
        await evalJs(`(() => {
          const k = ${JSON.stringify(saveKey)};
          const sys = ${JSON.stringify(profileTitleSeed.systemFlags ?? null)};
          const gal = ${JSON.stringify(profileTitleSeed.galleryFlags ?? null)};
          if (sys?.length) localStorage.setItem(k + ':system', JSON.stringify(sys));
          if (gal?.length) localStorage.setItem(k + ':gallery', JSON.stringify(gal));
        })()`);
      }
    }

    const playPt = await evalJs(`(() => {
      const btn = document.getElementById('play');
      btn.scrollIntoView({block: 'center'});
      const r = btn.getBoundingClientRect();
      return {x: r.left + r.width / 2, y: r.top + r.height / 2};
    })()`);
    await clickAt(playPt.x, playPt.y);

    const getStageState = () =>
      evalJs(`(() => {
        const p = window.__runtime?.currentPlayer;
        const d = p?.display;
        const stats = d?.compositorStats?.();
        const surface = document.getElementById('siglus-surface');
        const stageRect = surface?.getBoundingClientRect?.();
        const textLen = (d?.currentText?.map?.(f => f.text ?? '').join('') ?? '').trim().length;
        const domText = (surface?.textContent ?? '').trim();
        const buttons = [...document.querySelectorAll('#siglus-surface [data-siglus-button]')]
          .filter(el => !el.inert && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden')
          .map(el => {
            const r = el.getBoundingClientRect();
            return {
              id: Number(el.dataset.siglusButton ?? 9999),
              group: Number(el.dataset.siglusGroup ?? 0),
              objectName: el.dataset.siglusObject ?? '',
              x: r.left + r.width / 2,
              y: r.top + r.height / 2,
              w: r.width,
              h: r.height,
            };
          })
          .filter(b => b.w >= 4 && b.h >= 4)
          .sort((a, b) => a.id - b.id);
        const choices = [...document.querySelectorAll('#siglus-surface [data-siglus-choice]')]
          .filter(el => !el.inert && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden')
          .map(el => {
            const r = el.getBoundingClientRect();
            return {
              choice: String(el.dataset.siglusChoice ?? ''),
              x: r.left + r.width / 2,
              y: r.top + r.height / 2,
              w: r.width,
              h: r.height,
            };
          })
          .filter(c => c.w >= 4 && c.h >= 4);
        const sprites = [];
        if (stageRect && stageRect.width > 0 && stageRect.height > 0 && d?.width > 0 && d?.height > 0) {
          const walk = (map, ox, oy) => {
            if (!map || typeof map.values !== 'function') return;
            for (const obj of map.values()) {
              if (!obj || !obj.visible) continue;
              const x = ox + (obj.x ?? 0);
              const y = oy + (obj.y ?? 0);
              const f = obj.frames?.[obj.pattern >= 0 ? obj.pattern : 0];
              if (obj.name && f && f.width > 0 && f.height > 0 && (obj.transparency ?? 255) > 0) {
                const lx = x + (f.x ?? 0);
                const ly = y + (f.y ?? 0);
                sprites.push({
                  id: obj.button?.id ?? 9999,
                  group: obj.button?.group ?? 0,
                  objectName: obj.name,
                  x: stageRect.left + ((lx + f.width / 2) / d.width) * stageRect.width,
                  y: stageRect.top + ((ly + f.height / 2) / d.height) * stageRect.height,
                  w: (f.width / d.width) * stageRect.width,
                  h: (f.height / d.height) * stageRect.height,
                });
              }
              if (obj.children) walk(obj.children, x, y);
            }
          };
          walk(p?.systemFrontObjects, 0, 0);
          walk(p?.systemObjects, 0, 0);
          walk(p?.objects?.[0], 0, 0);
        }
        const vmFrame = p?.vm?.frames?.at?.(-1);
        const vmTop = vmFrame ? (p.vm.sceneJumps?.get?.(vmFrame) ?? vmFrame) : null;
        return {
          hooked: Boolean(window.__oracle?.hooked),
          scene: vmTop?.scene?.name ?? window.__oracle?.curPos?.scene ?? '',
          line: vmTop?.line ?? window.__oracle?.curPos?.line ?? 0,
          waitingForPage: Boolean(p?.waitingForPage),
          printing: Boolean(p?.printing),
          skipping: Boolean(p?.skipping),
          systemCallActive: Boolean(p?.systemCallActive || (p?.systemCallDepth ?? 0) > 0),
          wipeActive: Boolean(stats?.wipeActive),
          textLen,
          domTextLen: domText.length,
          buttons,
          sprites,
          choices,
          stageCenter: stageRect
            ? {x: stageRect.left + stageRect.width / 2, y: stageRect.top + stageRect.height / 2}
            : {x: 640, y: 400},
        };
      })()`);

    const matchButtonSpec = (st, spec) => {
      if (!spec) return null;
      const pool = st?.buttons?.length
        ? st.buttons
        : spec.objectName && st?.sprites?.length
          ? st.sprites
          : [];
      return (
        pool.find((b) => {
          if (spec.objectName && b.objectName !== spec.objectName) return false;
          if (spec.group !== undefined && String(b.group) !== String(spec.group)) return false;
          if (spec.id !== undefined && String(b.id) !== String(spec.id)) return false;
          return true;
        }) ?? null
      );
    };

    const profileTitle = target.profile?.title ?? null;
    const dismissDialog = profileTitle?.dismissDialog ?? null;
    const startButtonSpec = profileTitle?.startButton ?? null;
    const newGamePrompts = Array.isArray(profileTitle?.newGamePrompts)
      ? profileTitle.newGamePrompts
      : [];
    const promptScenes = new Set(newGamePrompts.map((pr) => pr.scene).filter(Boolean));
    let promptCursor = 0;

    // Generic reach-gameplay routine (data-driven via optional corpus profile,
    // zero game-name branching): fast-forward past logos, dismiss startup dialog
    // if declared, click start button (profile spec or lowest-ID active button),
    // complete any declared new-game prompts, and stop once real dialogue starts.
    let reachedDialogue = false;
    let lastSig = '';
    let stableTicks = 0;
    let titleClicks = 0;
    let ctrlDown = false;
    const setCtrl = async (down) => {
      if (down === ctrlDown) return;
      ctrlDown = down;
      await send('Input.dispatchKeyEvent', {
        type: down ? 'keyDown' : 'keyUp',
        key: 'Control',
        code: 'ControlLeft',
        windowsVirtualKeyCode: 17,
      });
    };

    await delay(1200);
    for (let tick = 0; tick < 160; tick++) {
      if (Date.now() > deadline) break;
      const st = await getStageState();

      // Handle declarative startup dialog (e.g. initial notice / mode prompt)
      if (dismissDialog && st.scene === dismissDialog.scene) {
        const confirmBtn = matchButtonSpec(st, {id: dismissDialog.confirmButtonId});
        if (confirmBtn) {
          await setCtrl(false);
          await delay(150);
          await clickAt(confirmBtn.x, confirmBtn.y);
          stableTicks = 0;
          await delay(700);
          continue;
        }
      }

      // Handle declarative new-game prompts (e.g. default protagonist name confirmation)
      if (promptCursor < newGamePrompts.length) {
        const prompt = newGamePrompts[promptCursor];
        if (!prompt.scene || st.scene === prompt.scene) {
          if (prompt.button) {
            const btn = matchButtonSpec(st, prompt.button);
            if (btn) {
              await setCtrl(false);
              await delay(150);
              await clickAt(btn.x, btn.y);
              promptCursor++;
              stableTicks = 0;
              await delay(700);
              continue;
            }
          } else if (prompt.advancePage && st.waitingForPage) {
            await setCtrl(false);
            await delay(150);
            await clickAt(st.stageCenter.x, st.stageCenter.y);
            promptCursor++;
            stableTicks = 0;
            await delay(700);
            continue;
          } else if (prompt.choice !== undefined) {
            const ch = st.choices.find((c) => c.choice === String(prompt.choice));
            if (ch) {
              await setCtrl(false);
              await delay(150);
              await clickAt(ch.x, ch.y);
              promptCursor++;
              stableTicks = 0;
              await delay(900);
              continue;
            }
          }
        }
      }

      const inPromptScene = promptCursor < newGamePrompts.length && promptScenes.has(st.scene);
      if (!inPromptScene && !st.systemCallActive && (st.waitingForPage || st.textLen >= 3)) {
        reachedDialogue = true;
        break;
      }

      const sig = `${st.scene}:${st.line}:${st.buttons.length}:${st.choices.length}`;
      if (sig === lastSig) stableTicks++;
      else {
        lastSig = sig;
        stableTicks = 0;
      }

      const readyLine = profileTitle?.readyLine;
      const titleReady = readyLine === undefined || st.line === readyLine;
      const startBtn = startButtonSpec && titleReady ? matchButtonSpec(st, startButtonSpec) : null;
      if (startBtn && stableTicks >= 2 && titleClicks < 4) {
        await setCtrl(false);
        await delay(200);
        await clickAt(startBtn.x, startBtn.y);
        titleClicks++;
        stableTicks = 0;
        await delay(1000);
        continue;
      }

      if (!startButtonSpec && st.buttons.length > 0 && stableTicks >= 2 && titleClicks < 4) {
        await setCtrl(false);
        await delay(200);
        const btn = st.buttons[0];
        await clickAt(btn.x, btn.y);
        titleClicks++;
        stableTicks = 0;
        await delay(1000);
        continue;
      }

      if (!inPromptScene && !startBtn) {
        if (!ctrlDown) await setCtrl(true);
        await delay(300);
        if (stableTicks >= 6 && st.buttons.length === 0) {
          await setCtrl(false);
          await clickAt(st.stageCenter.x, st.stageCenter.y);
          stableTicks = 0;
          await delay(400);
        }
      } else {
        await setCtrl(false);
        await delay(250);
      }
    }
    await setCtrl(false);
    await delay(900);

    const waitUntilSettled = async (maxMs = 5000) => {
      const end = Date.now() + maxMs;
      while (Date.now() < end) {
        const st = await getStageState();
        if (!st.printing && !st.wipeActive) return st;
        await delay(100);
      }
      return getStageState();
    };

    const advanceOnePage = async () => {
      const st = await waitUntilSettled(4500);
      if (st.choices.length > 0) {
        await clickAt(st.choices[0].x, st.choices[0].y);
      } else if (st.buttons.length > 0 && !st.waitingForPage) {
        await clickAt(st.buttons[0].x, st.buttons[0].y);
      } else {
        await clickAt(st.stageCenter.x, st.stageCenter.y);
      }
      await delay(250);
      return waitUntilSettled(5000);
    };

    // Start recording motion, wipes, animations, and text runs!
    await evalJs(`window.__oracleStartRecording()`);

    const prePausePages = Math.max(4, Math.floor(pages / 2));
    const postPausePages = Math.max(4, pages - prePausePages);

    // Phase A: Pre-pause natural playback
    for (let i = 0; i < prePausePages; i++) {
      if (Date.now() > deadline) break;
      await advanceOnePage();
    }

    // Phase B: Text Reveal Speed Monotonicity Benchmark on real dialogue lines
    const savedSpeed = await evalJs(`(() => {
      const p = window.__runtime?.currentPlayer;
      return {
        messageSpeed: p?.playback?.messageSpeed ?? 20,
        messageNowait: Boolean(p?.playback?.messageNowait),
      };
    })()`);

    const textSpeedTest = {slow: null, fast: null, instant: null, requireMeasurements: true};
    const profiles = [
      {name: 'slow', speed: 55, nowait: false},
      {name: 'fast', speed: 12, nowait: false},
      {name: 'instant', speed: 0, nowait: true},
    ];

    for (const profile of profiles) {
      if (Date.now() > deadline) break;
      await evalJs(`(() => {
        const p = window.__runtime?.currentPlayer;
        if (p?.playback) {
          p.playback.messageSpeed = ${profile.speed};
          p.playback.messageNowait = ${profile.nowait};
        }
      })()`);
      for (let attempt = 0; attempt < 14; attempt++) {
        const beforeCount = await evalJs(`window.__oracle.textRuns.length`);
        await advanceOnePage();
        const runs = await evalJs(`window.__oracle.textRuns.slice(${beforeCount})`);
        const candidate = (runs ?? []).find(
          (r) => !r.skipped && !r.scriptOverride && !r.ruby && r.charCount >= 6,
        );
        if (candidate) {
          textSpeedTest[profile.name] = candidate;
          break;
        }
      }
    }

    // Restore comfortable fast-ish speed for post-pause page stepping (or saved speed capped at 18ms/char)
    await evalJs(`(() => {
      const p = window.__runtime?.currentPlayer;
      if (p?.playback) {
        p.playback.messageSpeed = ${Math.min(savedSpeed.messageSpeed || 15, 18)};
        p.playback.messageNowait = ${savedSpeed.messageNowait};
      }
    })()`);

    // Phase C: Modal Pause Clock Isolation Test
    await waitUntilSettled(4000);
    const pauseOffsetBefore = await evalJs(
      `Math.round(window.__runtime?.currentPlayer?.display?.webglPauseOffset ?? 0)`,
    );
    await evalJs(`window.__runtime?.currentPlayer?.display?.setScenePaused?.(true)`);
    await delay(pauseMs);
    await evalJs(`window.__runtime?.currentPlayer?.display?.setScenePaused?.(false)`);
    const pauseOffsetAfter = await evalJs(
      `Math.round(window.__runtime?.currentPlayer?.display?.webglPauseOffset ?? 0)`,
    );
    await evalJs(`window.__oracleMarkAfterPause()`);
    const pauseTest = {
      pauseMs,
      pauseOffsetBefore,
      pauseOffsetAfter,
      pauseDelta: pauseOffsetAfter - pauseOffsetBefore,
    };

    // Phase D: Post-pause natural playback
    for (let i = 0; i < postPausePages; i++) {
      if (Date.now() > deadline) break;
      await advanceOnePage();
    }

    // Restore exact original playback speed
    await evalJs(`(() => {
      const p = window.__runtime?.currentPlayer;
      if (p?.playback) {
        p.playback.messageSpeed = ${savedSpeed.messageSpeed};
        p.playback.messageNowait = ${savedSpeed.messageNowait};
      }
    })()`);

    const collected = await evalJs(`(() => {
      const p = window.__runtime?.currentPlayer;
      const d = p?.display;
      const stats = d?.compositorStats?.() ?? {};
      return {
        compositor: {
          mode: stats.mode,
          resolvedMode: stats.resolvedMode,
          fallbackReason: stats.fallbackReason,
          presented: stats.presented,
          presentCount: stats.presentCount,
          presentFailures: stats.presentFailures,
          failed: stats.failed,
          continuousFrames: stats.continuousFrames,
          idleFramesSkipped: stats.idleFramesSkipped,
          wipeCount: stats.wipeCount,
          hybridBarrier: stats.hybridBarrier ?? null,
          hybridDomFallbackSprites: stats.hybridDomFallbackSprites ?? 0,
        },
        finalPos: window.__oracle?.curPos ?? {scene: '', line: 0},
        pageErrors: window.__oracle?.pageErrors ?? [],
        wipes: window.__oracle?.wipes ?? [],
        animTracks: [...(window.__oracle?.animTracks?.values?.() ?? [])],
        textRunCount: window.__oracle?.textRuns?.length ?? 0,
      };
    })()`);

    const report = {
      gameId: target.id,
      title: target.title,
      reachedDialogue,
      pagesRequested: pages,
      ...collected,
      pageErrors: [...collected.pageErrors, ...cdpExceptions],
      pauseTest,
      textSpeedTest,
    };
    const evaluation = evaluateMotionTrajectory(report);
    return {report, evaluation};
  } finally {
    try {
      cdp?.close?.();
    } catch {}
    if (child) child.kill('SIGKILL');
    await rm(tmpProfile, {recursive: true, force: true}).catch(() => {});
    await new Promise((r) => server.close(r));
  }
}

function formatGameSummary(result) {
  const {report, evaluation} = result;
  const s = evaluation.summary;
  const status = evaluation.ok ? 'PASS' : 'FAIL';
  const tt = report.textSpeedTest ?? {};
  const fmtRun = (r) =>
    r ? `${r.revealMs}ms/${r.charCount}ch(${r.partialSnapshots}snaps)` : 'n/a';
  const lines = [
    `[${status}] ${report.gameId} (${report.title})`,
    `  compositor: ${s.resolvedMode} presents=${s.presentCount} failures=${s.presentFailures} pageErrors=${s.pageErrors}`,
    `  wipes:      authored=${s.authoredWipes} gpu=${s.gpuWipes} postPause=${s.postPauseAuthoredWipes}`,
    `  anims:      checked=${s.checkedAnims} insufficient=${s.insufficientAnims} postPause=${s.postPauseCheckedAnims} pauseDelta=${s.pauseDeltaMs}ms/${report.pauseTest?.pauseMs ?? 0}ms`,
    `  textSpeed:  slow=${fmtRun(tt.slow)} fast=${fmtRun(tt.fast)} instant=${fmtRun(tt.instant)}`,
  ];
  for (const v of evaluation.violations) {
    lines.push(`  ! [${v.rule}] ${v.message}`);
  }
  return lines.join('\n');
}

async function main() {
  const options = parseMotionOracleArgs(process.argv.slice(2));
  if (options.help) {
    console.log(
      [
        'Usage: node tools/siglus-motion-oracle.mjs [options]',
        '',
        'Options:',
        '  --game <id[,id2]>   Corpus game id(s) to verify (default: anemoi)',
        '  --all               Verify all mounted games in tools/siglus-inventory/corpus.json',
        '  --dir <path>        Verify a specific Siglus game directory',
        '  --pages <N>         Natural playback pages to advance (default: 32)',
        '  --pause-ms <ms>     Modal pause duration for clock-isolation check (default: 2500)',
        '  --browser <path>    Chromium/Brave executable path',
        '  --timeout-s <sec>   Per-game timeout in seconds (default: 180)',
        '  --json              Print full JSON results to stdout',
        '  --output <file>     Write full JSON results to file',
      ].join('\n'),
    );
    return;
  }

  const targets = await resolveTargetGames(options);
  const results = [];
  let allPassed = true;

  for (const target of targets) {
    if (!options.json) {
      console.log(`Running Siglus motion oracle for '${target.id}' (${target.gameDir})...`);
    }
    const result = await runMotionOracleForGame(target, options);
    results.push(result);
    if (!result.evaluation.ok) allPassed = false;
    if (!options.json) {
      console.log(formatGameSummary(result));
    }
  }

  const payload = {
    ok: allPassed,
    generatedAt: new Date().toISOString(),
    results,
  };
  if (options.output) {
    await writeFile(options.output, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  }
  if (options.json) {
    console.log(JSON.stringify(payload, null, 2));
  }
  if (!allPassed) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    console.error('siglus-motion-oracle error:', err?.stack || err);
    process.exitCode = 1;
  });
}
