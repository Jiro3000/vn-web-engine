# Siglus compositor benchmark comparison (DOM baseline)

This document records the DOM/CSS/SVG/WAAPI baseline numbers for the Siglus
compositor in two complementary harnesses, so a later renderer stage can be
compared apples-to-apples against the same workloads and the same real-game
route:

1. the synthetic compositor microbenchmark (`tools/benchmark-siglus-compositor.mjs`),
   which rebuilds deterministic generated scenes through the current DOM
   display leaves, and
2. the real-game numeric browser benchmark (`tools/benchmark-siglus-ssr.mjs`)
   driven through the title profile in `tools/siglus-profiles/anemoi.json`.

Both harnesses collect purely numeric telemetry (and, for the real game, DOM
text hashes). Neither captures screenshots, and the synthetic harness draws
only generated geometric/colour test patterns. No game dialogue text is
recorded in this document or in the committed JSON summaries.

## Artifacts

| Artifact                                                         | Contents                                                                                                                                                                   |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/siglus/benchmarks/compositor-baseline-dom.json`            | Synthetic DOM baseline: six workloads, per-workload latency samples, allocations, parity checks, and native evidence VAs.                                                  |
| `docs/siglus/benchmarks/anemoi-baseline-dom.json`                | Compact real-game DOM baseline: metrics only (click latencies, cadence, renderer work, phase totals, G00/audio stats, console counts, game fingerprint).                   |
| `targetgame/siglus-bench-p5/baseline-dom/` (local, ignored)      | Raw real-game run output: `summary.json`, `browser-report.json`, `responses.json`, `frame-samples.json`. This is the input `tools/compare-siglus-benchmarks.mjs` consumes. |
| `tests/siglus-compositor-benchmark.test.mjs`                     | Unit checks for the synthetic workloads/fixtures and validators for both committed baseline documents.                                                                     |
| `docs/siglus/compositor-benchmark-comparison.md` (this document) | Human-readable baseline tables and the Stage 3 comparison protocol.                                                                                                        |

## How to reproduce the baselines

Build first so `site/` and `dist/` match the revision being measured:

```sh
npm run build

# Synthetic DOM compositor baseline (generated patterns only)
node tools/benchmark-siglus-compositor.mjs --mode=dom \
  --out=docs/siglus/benchmarks/compositor-baseline-dom.json

# Real-game DOM baseline (numeric telemetry + DOM text hashes, zero screenshots)
node tools/benchmark-siglus-ssr.mjs targetgame/siglus-bench-p5/baseline-dom \
  --title-profile tools/siglus-profiles/anemoi.json \
  --renderer-work --clicks 200 --read-ms 20 --site site
```

The synthetic baseline was recorded with 60 timed frames per workload after 3
warmup frames on a 1280x720 stage (recorded browser product
`Chrome/159.0.8154.59`). The real-game baseline was recorded at revision
`4abfc9e` with the benchmark tool's default headless Chrome, a 1280x800 window
(reported viewport `[1280, 713, 1]`), muted audio, and `--renderer-work`
frame-budget tracing enabled (15 ms budget at the 99th percentile).

## Native evidence

All VAs below are for `SiglusEngine.exe` (SHA-256
`778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28`) and were
verified with
`/usr/bin/objdump -d --x86-asm-syntax=intel <exe>`. For example, `0x7250af`
decodes as `push 0xa83fa0` (pushing the colour-shader stage A blob), `0x5fe6f8`
is the permille `divss` by `[0xa86e1c]`, `0x5fe5b0` and `0x616060` are function
prologues, and `0x605930` is the weather-init prologue.

| Evidence                      | VA(s)                                | Role in the DOM baseline                                                            |
| ----------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------- |
| Colour shader stage A / B     | `0xa83fa0` / `0xa840c0`              | Mono/reverse/bright/dark and tint/add colour math applied per object and per stage. |
| Colour shader pushes          | `0x7250af` / `0x72514f`              | Sites that push stage A/B shader blobs.                                             |
| Object compose tick           | `0x5fe5b0`                           | Snapshots position/centre channels each tick.                                       |
| Scale permille / rotate tenth | `0x5fe6f8` / `0x5fe745`              | Scale divided by 1000.0; rotation divided by 10.0 then multiplied by deg2rad.       |
| Clip snapshot / sprite copy   | `0x5fe628` / `0x638800`              | Destination (stage-space) and source (texture-space) clip edges.                    |
| Stage transition              | `0x616060`                           | Ordered object/cast/stage-effect composition before the wipe wait.                  |
| Screen-effect compose         | `0x637ef0`                           | Screen-blended mono/reverse/bright/dark/rate composition.                           |
| Weather init / tick / draw    | `0x605930` / `0x605e10` / `0x605f80` | 60-particle weather state, motion, and drawing.                                     |
| Int-event evaluation          | `0x5d3d40`                           | Animated clip/mask integer events (truncation via `cvttsd2si` at `0x5d3de4`).       |

Blend-mode mapping exercised by the synthetic benchmark: `NORMAL` (0, no
mix-blend-mode), `ADD` (1, `plus-lighter`), `REVSUBTRACT` (2, `multiply`
against inverted RGB produced by an SVG `feColorMatrix`), `MULTIPLY` (3,
`multiply`), and `SCREEN` (4, `screen`).

## Synthetic DOM baseline

Each timed step rebuilds a page through the DOM display leaves
(`siglusDrawObjects` and its object-render, mask, and stage leaves), swaps it
into a synthetic stage, and forces a layout flush. rAF yields between samples
are untimed (the rapid-update workload yields only a microtask). Throughput is
derived from mean step latency (`1000 / meanMs`), not from vsync discovery.

| Workload                        | Sprites/objects | Mean ms | p50 ms | p95 ms | p99 ms | Max ms | Derived fps |
| ------------------------------- | --------------- | ------- | ------ | ------ | ------ | ------ | ----------- |
| `transformed-sprites-24`        | 24 / 24         | 1.528   | 1.5    | 1.9    | 3.7    | 3.7    | 654.308     |
| `stage-effects-color-tonecurve` | 8 / 8           | 1.252   | 1.2    | 1.6    | 1.8    | 1.8    | 798.935     |
| `blend-modes`                   | 10 / 10         | 1.118   | 1.1    | 1.3    | 1.3    | 1.3    | 894.188     |
| `nested-clips-masks`            | 4 / 5           | 2.645   | 2.7    | 3.0    | 3.2    | 3.2    | 378.072     |
| `weather-60-child-hierarchy`    | 5 / 5           | 2.755   | 2.7    | 3.1    | 4.2    | 4.2    | 362.976     |
| `rapid-page-updates`            | 12 / 4          | 0.272   | 0.3    | 0.4    | 1.4    | 1.4    | 3680.982    |

Allocations counted on the built page after the timed flush (elements and
canvases rebuilt per frame, cumulative cached SVG filters, live WAAPI
animations):

| Workload                        | Elements/frame | Canvases/frame | Canvas bytes/frame | SVG filters | WAAPI animations/frame | Parity                                              |
| ------------------------------- | -------------- | -------------- | ------------------ | ----------- | ---------------------- | --------------------------------------------------- |
| `transformed-sprites-24`        | 48             | 24             | 2213316            | 0           | 0                      | pass                                                |
| `stage-effects-color-tonecurve` | 17             | 8              | 831996             | 13          | 0                      | pass                                                |
| `blend-modes`                   | 20             | 10             | 881028             | 14          | 0                      | pass; observed `multiply`, `plus-lighter`, `screen` |
| `nested-clips-masks`            | 15             | 4              | 379616             | 14          | 4                      | pass; 4 dst-clip viewports, 2 masked viewports      |
| `weather-60-child-hierarchy`    | 139.85         | 73.85          | 501154.4           | 14          | 0                      | pass; 60 weather particles                          |
| `rapid-page-updates`            | 8              | 4              | 336401.333         | 18          | 0                      | pass                                                |

The full per-frame samples and parity counts are committed in
`docs/siglus/benchmarks/compositor-baseline-dom.json` and are checked by
`validateCompositorBaseline` in the unit tests (mode must be `dom`, every
workload's parity must pass, blend workload must observe `plus-lighter`,
`multiply`, and `screen`, and sample counts must match each latency summary).

## Real-game DOM baseline

Run configuration: 200 issued dialogue clicks, 20 ms read pause, no injected
click interval or hold, DOM text mode, route `1`, renderer-work tracing on.
The run starts the game from its title screen via the profile's start button
and advances through the opening pages.

### Verification

| Check                                     | Value                                                              |
| ----------------------------------------- | ------------------------------------------------------------------ |
| `summary.complete`                        | `true`                                                             |
| `summary.console.exceptions`              | `0` (warnings and errors also `0`)                                 |
| `report.game.unchanged`                   | `true` (13290 entries before and after)                            |
| Game fingerprint SHA-256 (before = after) | `674528b77984c9e32931b9b72897cefa22309180710d03d93162a751c71bf3ab` |
| DOM checkpoints                           | 200 clicks, 200 with text, 185 changed dialogue hashes             |
| Decisions (choices)                       | 0                                                                  |
| End state                                 | 187 pages, 187 ready waits                                         |

### Click latency

Ordinary clicks are dialogue clicks with no intentional scripted wait
(`hadWait` false); transition clicks additionally contain wipe/animation or
scripted waits that `workMs` excludes from the work figure.

| Metric                         | n   | Mean ms | p50 ms | p95 ms | p99 ms | Max ms |
| ------------------------------ | --- | ------- | ------ | ------ | ------ | ------ |
| `clickToCommit` (ordinary)     | 145 | 4.486   | 1.1    | 24.8   | 57.8   | 73.3   |
| `clickToFirstDialogueChange`   | 145 | 18.291  | 16.0   | 34.3   | 65.8   | 75.0   |
| `clickToRenderOpportunity`     | 145 | 18.337  | 16.0   | 34.4   | 65.9   | 75.0   |
| `framesToFirstDialogueChange`  | 145 | 1.131   | 1      | 2      | 4      | 4      |
| `allClicksWork` (all dialogue) | 185 | 27.163  | 1.4    | 161.0  | 313.0  | 402.4  |

Response counts: 186 total responses, 185 dialogue clicks, 145 ordinary
clicks, 40 transition clicks. Story wall time was 120774.1 ms
(120.693 s reported wall) for the 200 issued clicks, i.e. 1.66 clicks/s; that
rate is dominated by the reading pause, page-ready polling, and intentional
transition waits, so it is not a compositor throughput figure. The median
issued-click interval was 34.133 ms (p95 2497.77 ms, max 15282.445 ms),
reflecting the same waits between page commits.

### Frame cadence and renderer work

| Metric           | n    | Mean ms | p50 ms | p95 ms | p99 ms | Max ms |
| ---------------- | ---- | ------- | ------ | ------ | ------ | ------ |
| `rafFrames`      | 7246 | 16.668  | 16.7   | 16.7   | 16.8   | 33.4   |
| `transitionGaps` | 7006 | 16.668  | 16.7   | 16.7   | 16.8   | 33.4   |
| `animationGaps`  | 7068 | 16.668  | 16.7   | 16.7   | 16.8   | 33.4   |
| `wipeGaps`       | 4302 | 16.670  | 16.7   | 16.7   | 16.8   | 33.4   |

Only 1 of 7246 rAF gaps exceeded 33.33 ms and none exceeded 50 ms. Frame-time
percentiles convert to 59.88 fps at p50/p95 and 59.52 fps at p99.
`mainThreadLongTasks` was `null` (no longtask entries recorded).

Renderer-work tracing (15 ms budget, 99th-percentile gate, 7242 frames):
p50 1.254 ms, p95 4.963 ms, p99 7.672 ms, p99.9 18.878 ms, max 47.709 ms;
15 frames at or over budget; frame-interval p95 18.628 ms, p99 20.364 ms;
gate passed.

### Phase totals, G00, audio, and memory

Phase totals accumulate the instrumented display/audio hooks over the whole
measured window (counts are hook invocations):

| Phase            | Total ms | Count |
| ---------------- | -------- | ----- |
| `g00Decode`      | 895.0    | 289   |
| `composite`      | 873.5    | 25    |
| `drawObjects`    | 133.0    | 101   |
| `refreshObjects` | 17.9     | 8     |
| `displayText`    | 3.8      | 501   |
| `audioVoice`     | 513.8    | 30    |
| `audioBgmSe`     | 2842.4   | 26    |
| `saveCapture`    | 30.0     | 186   |
| `localStorage`   | 1.8      | 42    |

G00 handling: 289 needed, 156 frame-cache hits (53.98%), 288 media-cache hits
(99.65%). Decode latency over the 289 graphic calls: mean 3.097 ms, p50 0 ms,
p95 18.4 ms, p99 22.7 ms, max 23.7 ms.

Audio: 30 voice starts, 5 BGM starts, 21 SE starts. Voice decode latency:
mean 17.127 ms, p50 11.1 ms, p95 91.4 ms, p99 98 ms, max 98 ms.

Peak sampled JS heap was 499.84 MiB. Loading timings for the run: folder ready
3151.561 ms, play-to-title-start 10197.628 ms, title-start-to-first-page
130891.719 ms, play-to-first-page 141089.355 ms. The title-start segment
includes the title presentation and the profile's automatic startup inputs, so
it must only be compared against a run using the same profile and inputs.

## Stage 3 comparison protocol

Compare like with like, within each harness. Do not compare the synthetic
absolute milliseconds against the real-game milliseconds: they time different
regions (synchronous page rebuilds versus issue-to-commit input latency
including intentional waits).

1. Rebuild, then rerun both commands above into **new** output locations
   (for example `targetgame/siglus-bench-p5/candidate-dom/` for the real run
   and a scratch JSON path for the synthetic run), keeping the baseline files
   and this document untouched.
2. Real game: run
   `node tools/compare-siglus-benchmarks.mjs targetgame/siglus-bench-p5/baseline-dom <candidate-dir>`.
   The comparator refuses mismatched click limits, viewports, routes,
   renderer-work settings, game fingerprints, or choice decisions; verifies
   that every dialogue checkpoint (page, scene/line, flat DOM text hash)
   matches; and reports per-percentile speedups against a 1.5x target for
   loading, click-latency, cadence, and renderer-work metrics (exit code 1 if
   any required metric misses the target).
3. Synthetic: validate the candidate JSON with `validateCompositorBaseline`
   (via `tests/siglus-compositor-benchmark.test.mjs`) and diff each workload's
   latency summary and allocation counts against
   `docs/siglus/benchmarks/compositor-baseline-dom.json`.
4. Record the candidate revision, browser, viewport, and both result sets in
   the stage report. A renderer change is an improvement only if the real-run
   comparator's required metrics meet the target without breaking checkpoint
   parity, and the synthetic workloads do not regress in latency or
   allocations.

## Reading the numbers

- The synthetic baseline isolates compositor cost: rebuilding up to 24
  transformed sprites costs about 1.5 ms per step, nested clips/masks and
  60-particle weather are the heaviest workloads at about 2.6-2.8 ms, and SVG
  filters are cached (13-18 per page) rather than rebuilt.
- The real-game baseline shows the DOM pipeline sustaining a 60 Hz cadence
  (median rAF gap 16.7 ms, renderer-work p99 7.672 ms against a 15 ms budget)
  while ordinary clicks change dialogue within a median of one frame
  (16.0 ms to first change, p95 34.3 ms).
- Transition clicks dominate wall time through intentional waits; `workMs`
  (`allClicksWork`) already excludes those waits, and its p95 of 161 ms marks
  the scene-transition pages a stage renderer must attack first.
