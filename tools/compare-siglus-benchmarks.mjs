import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';

const [baselinePath, candidatePath] = process.argv.slice(2);
if (!baselinePath || !candidatePath) {
  throw new Error('Usage: node tools/compare-siglus-benchmarks.mjs BASELINE CANDIDATE');
}

async function readRun(directory) {
  const read = async (file) => JSON.parse(await readFile(join(directory, `${file}.json`), 'utf8'));
  const [summary, report, frames, responses] = await Promise.all([
    read('summary'),
    read('browser-report'),
    read('frame-samples'),
    read('responses'),
  ]);
  if (!summary.complete || summary.console.exceptions || !report.game.unchanged) {
    throw new Error(`Incomplete benchmark in ${directory}`);
  }
  // A dialogue click can resolve at a choice, where the runner records it as
  // to-choice. The pre-click page checkpoints count every issued dialogue click.
  if (report.domText.length !== summary.clickLimit.clicks ||
      (summary.inputIntervals?.n ?? -1) + 1 < summary.clickLimit.clicks) {
    throw new Error(`Missing dialogue checkpoints in ${directory}`);
  }
  return {summary, report, frames, responses};
}

const [baseline, candidate] = await Promise.all([readRun(baselinePath), readRun(candidatePath)]);
const checkpoints = ({report}) => report.domText.map(({page, where, flat}) => [page, where, flat]);
const baselineCheckpoints = checkpoints(baseline);
const candidateCheckpoints = checkpoints(candidate);
const changedCheckpoint = baselineCheckpoints.findIndex(
  (expected, index) => !isDeepStrictEqual(expected, candidateCheckpoints[index]),
);
if (
  !isDeepStrictEqual(baseline.summary.clickLimit, candidate.summary.clickLimit) ||
  !isDeepStrictEqual(baseline.summary.viewport, candidate.summary.viewport) ||
  baseline.summary.route !== candidate.summary.route ||
  Boolean(baseline.summary.rendererWork) !== Boolean(candidate.summary.rendererWork) ||
  baseline.report.game.before.sha256 !== candidate.report.game.before.sha256 ||
  !isDeepStrictEqual(baseline.report.decisions, candidate.report.decisions)
) {
  throw new Error('Runs must use the same input schedule, viewport, installation, and choices');
}
if (changedCheckpoint !== -1) {
  throw new Error(`Dialogue checkpoint differs at click ${changedCheckpoint + 1}`);
}

const target = 1.5;
const quantiles = {p50: 0.5, p95: 0.95, p99: 0.99, p999: 0.999};
const percentiles = Object.keys(quantiles);
const metrics = [];

function lowerIsBetter(name, before, after, unit, required = true) {
  const measured = Number.isFinite(before) && Number.isFinite(after);
  const ratio = measured && after > 0 ? before / after : null;
  metrics.push({
    name,
    baseline: before ?? null,
    candidate: after ?? null,
    unit,
    speedup: ratio === null ? null : Number(ratio.toFixed(3)),
    meetsTarget: measured ? (after > 0 ? ratio >= target : before > 0) : null,
    required,
  });
}

for (const name of ['folderReadyMs', 'playToTitleStartMs', 'titleStartToFirstPageMs', 'playToFirstPageMs']) {
  lowerIsBetter(`loading.${name}`, baseline.summary.loading[name], candidate.summary.loading[name], 'ms');
}
for (const name of ['clickToFirstDialogueChange', 'clickToCommit', 'allClicksWork', 'rafFrames', 'animationGaps', 'wipeGaps']) {
  for (const percentile of percentiles) {
    lowerIsBetter(`${name}.${percentile}`, baseline.summary[name]?.[percentile], candidate.summary[name]?.[percentile], 'ms');
  }
}

if (baseline.summary.rendererWork && candidate.summary.rendererWork) {
  for (const p of percentiles) {
    const field = `rendererWork${p.toUpperCase()}Ms`;
    lowerIsBetter(`rendererWork.${p}`, baseline.summary.rendererWork[field], candidate.summary.rendererWork[field], 'ms');
  }
}

function firstChanges({responses, summary}) {
  const dialogue = responses.filter(({kind}) => kind === 'dialogue');
  const samples = dialogue.map(({firstChangeMs}) => firstChangeMs)
    .filter(Number.isFinite).sort((a, b) => a - b);
  return {
    dialogueResponses: dialogue.length,
    observed: samples.length,
    ordinaryObserved: summary.clickToFirstDialogueChange?.n ?? 0,
    includingScriptedWaits: Object.fromEntries(percentiles.map((p) => [
      p, samples[Math.ceil(samples.length * quantiles[p]) - 1] ?? null,
    ])),
  };
}
const baselineFirstChanges = firstChanges(baseline);
const candidateFirstChanges = firstChanges(candidate);
for (const p of percentiles) {
  lowerIsBetter(`clickToFirstDialogueChangeIncludingScriptedWaits.${p}`,
    baselineFirstChanges.includingScriptedWaits[p],
    candidateFirstChanges.includingScriptedWaits[p], 'ms', false);
}

// Browser cadence and missed refreshes answer different questions. Convert excess gaps
// into missed refreshes per thousand samples using one refresh estimate for both runs.
const refreshMs = baseline.summary.rafFrames?.p50;
function missedRefreshRate(frames) {
  if (!refreshMs || !frames?.length) return null;
  const missed = frames.reduce((total, gap) => total + Math.max(0, Math.round(gap / refreshMs) - 1), 0);
  return Number((missed * 1000 / frames.length).toFixed(3));
}
for (const name of ['cadence', 'animation', 'transition']) {
  lowerIsBetter(`${name}.missedRefreshRate`, missedRefreshRate(baseline.frames[name]),
    missedRefreshRate(candidate.frames[name]), 'per 1000 samples', false);
}

const fps = ({summary}) => Object.fromEntries(percentiles.map((p) => {
  const interval = summary.rafFrames?.[p];
  return [p, interval > 0 ? Number((1000 / interval).toFixed(2)) : null];
}));
const meetsTarget = metrics.every((m) => !m.required || m.meetsTarget === true);
const firstChange = candidate.summary.clickToFirstDialogueChange;
console.log(JSON.stringify({
  target,
  meetsTarget,
  checkpoints: baselineCheckpoints.length,
  intervalMs: baseline.summary.clickLimit.intervalMs,
  inputIntervals: {baseline: baseline.summary.inputIntervals, candidate: candidate.summary.inputIntervals},
  sampleCounts: {baseline: baseline.summary.counts, candidate: candidate.summary.counts},
  firstChangeSampleCounts: {baseline: baselineFirstChanges, candidate: candidateFirstChanges},
  fpsAtFrameTimePercentiles: {baseline: fps(baseline), candidate: fps(candidate)},
  candidateFirstChangeUnder800Ms: Number.isFinite(firstChange?.p95) &&
    Number.isFinite(firstChange?.p99) && firstChange.p95 < 800 && firstChange.p99 < 800,
  estimatedRefreshMs: refreshMs,
  metrics,
}, null, 2));
if (!meetsTarget) process.exitCode = 1;
