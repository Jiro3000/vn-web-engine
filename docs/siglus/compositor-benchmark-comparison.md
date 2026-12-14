# Siglus compositor benchmark comparison (DOM baseline vs WebGL2 after)

This document records the DOM/CSS/SVG/WAAPI baseline numbers for the Siglus
compositor in two complementary harnesses, the Phase 5 WebGL2 after numbers
for the exact same workloads and the exact same real-game route, and the
Phase 6 full WebGL2 cutover numbers for the same workloads and route, so the
upgraded renderer can be compared apples-to-apples against the baseline in a
3-way comparison (Phase 5 DOM Baseline vs Phase 5 Additive WebGL2 vs
Phase 6 Full WebGL2 Cutover):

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
| `docs/siglus/benchmarks/compositor-after-webgl2.json`            | Synthetic WebGL2 after: same six workloads through frame-clock evaluation + `SiglusWebGl2Compositor`, GL allocations (quads/batches/flushes/FBO/texture cache), parity, native VAs. |
| `docs/siglus/benchmarks/anemoi-after-webgl2.json`                | Compact real-game WebGL2 after: same metric shape as the DOM baseline plus resolved compositor mode/present/FBO/texture counters and the checkpoint-comparison verdict.         |
| `docs/siglus/benchmarks/compositor-after-p6-webgl2.json`         | Synthetic Phase 6 cutover: same six workloads through the same frame-clock + compositor path, GL allocations, parity, native VAs.                                              |
| `docs/siglus/benchmarks/anemoi-after-p6-webgl2.json`              | Compact real-game Phase 6 cutover: same metric shape plus dirty-loop/skip/wipe counters and the checkpoint-comparison verdict.                                                   |
| `targetgame/siglus-bench-p5/baseline-dom/` (local, ignored)      | Raw real-game run output: `summary.json`, `browser-report.json`, `responses.json`, `frame-samples.json`. This is the input `tools/compare-siglus-benchmarks.mjs` consumes. |
| `targetgame/siglus-bench-p5/after-webgl2/` (local, ignored)      | Raw real-game WebGL2 run output in the same shape; the comparator's candidate input.                                                                                          |
| `targetgame/siglus-bench-p6/cutover-webgl2/` (local, ignored)    | Raw Phase 6 cutover real-game run output in the same shape; compared against the Phase 5 DOM baseline.                                                                            |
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

# Phase 5 after: same synthetic workloads on the WebGL2 compositor
node tools/benchmark-siglus-compositor.mjs --mode=webgl2 \
  --out=docs/siglus/benchmarks/compositor-after-webgl2.json

# Phase 5 after: same real-game route (production default auto mode resolves
# to webgl2 in headless Chromium; the summary records resolvedMode and the
# compositor/texture-cache counters)
node tools/benchmark-siglus-ssr.mjs targetgame/siglus-bench-p5/after-webgl2 \
  --title-profile tools/siglus-profiles/anemoi.json \
  --renderer-work --clicks 200 --read-ms 20 --site site

# Checkpoint parity + per-percentile speedups against the DOM baseline
node tools/compare-siglus-benchmarks.mjs \
  targetgame/siglus-bench-p5/baseline-dom \
  targetgame/siglus-bench-p5/after-webgl2

# Phase 6 cutover after: same synthetic workloads on the full WebGL2 cutover
node tools/benchmark-siglus-compositor.mjs --mode webgl2 \
  --out docs/siglus/benchmarks/compositor-after-p6-webgl2.json

# Phase 6 cutover after: same real-game route and flags as the Phase 5 runs
node tools/benchmark-siglus-ssr.mjs targetgame/siglus-bench-p6/cutover-webgl2 \
  --title-profile tools/siglus-profiles/anemoi.json \
  --renderer-work --clicks 200 --read-ms 20 --site site

# Phase 6 checkpoint parity against the Phase 5 DOM baseline
node tools/compare-siglus-benchmarks.mjs \
  targetgame/siglus-bench-p5/baseline-dom \
  targetgame/siglus-bench-p6/cutover-webgl2
```

The synthetic baseline was recorded with 60 timed frames per workload after 3
warmup frames on a 1280x720 stage (recorded browser product
`Chrome/159.0.8154.59`). The real-game baseline was recorded at revision
`4abfc9e` with the benchmark tool's default headless Chrome, a 1280x800 window
(reported viewport `[1280, 713, 1]`), muted audio, and `--renderer-work`
frame-budget tracing enabled (15 ms budget at the 99th percentile).

The WebGL2 after numbers below use the identical frame counts (60 + 3 warmup,
1280x720 synthetic stage) and the identical real-game schedule (200 clicks,
20 ms read pause, route `1`, renderer-work tracing). The synthetic WebGL2 run
reports GL version `WebGL 2.0 (OpenGL ES 3.0 Chromium)` with the generic
headless renderer string `WebKit WebGL` (ANGLE software GL in headless
Chromium; no physical GPU name is exposed, so treat absolute GL milliseconds
as a software-rasterizer data point, not a discrete-GPU claim). The DOM
harness was re-run to a scratch file for verification before the WebGL2 run:
workload means matched the committed baseline within 0.16 ms (largest drift:
`blend-modes` 1.118 ms baseline vs 1.277 ms verify) and allocations were
identical, except `weather-60-child-hierarchy` elements/frame (139.85 vs
139.75) moving with the particle wrap phase.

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

## Synthetic WebGL2 after (same six workloads)

Each timed step evaluates the same DrawObject specs and the same per-frame
motion through the frame clock (`evaluateSiglusSceneFrame` at the native
compose tick `0x5fe5b0`) and submits the scene to `SiglusWebGl2Compositor`
(`renderScene`: batch flush + `drawElements` into the 1280x720 canvas, clear
colour `[35, 35, 46, 255]`). Graphic/mask/tonecurve textures resolve through
`SiglusTextureCache` with the production `uploadGraphic` key shape
(`graphic:<name>:<pattern>:<w>x<h>`, cache lookup before upload). The cycling
stage-effect preset feeds a synthetic `70.1` screen-effect slot (props 0..13),
folded by the `0x637ef0` screen-blend path; per-object colour/tonecurve go
through the same shader uniforms as the pixel-parity probe
(`tools/probe-siglus-webgl2.mjs`). GPU completion is asynchronous, exactly as
DOM paint is asynchronous after the forced layout flush in DOM mode — compare
CPU submission cost with CPU submission cost.

| Workload                        | Sprites/objects | Mean ms | p50 ms | p95 ms | p99 ms | Max ms | Derived fps | Mean speedup vs DOM baseline |
| ------------------------------- | --------------- | ------- | ------ | ------ | ------ | ------ | ----------- | ---------------------------- |
| `transformed-sprites-24`        | 24 / 24         | 1.207   | 1.2    | 1.9    | 2      | 2      | 828.729     | 1.266x                       |
| `stage-effects-color-tonecurve` | 8 / 8           | 1.085   | 1      | 1.8    | 1.9    | 1.9    | 921.659     | 1.154x                       |
| `blend-modes`                   | 10 / 10         | 0.91    | 0.9    | 1.3    | 1.4    | 1.4    | 1098.901    | 1.229x                       |
| `nested-clips-masks`            | 4 / 5           | 0.895   | 0.9    | 1.1    | 1.2    | 1.2    | 1117.318    | 2.955x                       |
| `weather-60-child-hierarchy`    | 5 / 5           | 1.48    | 1.5    | 1.9    | 2      | 2      | 675.676     | 1.861x                       |
| `rapid-page-updates`            | 12 / 4          | 0.18    | 0.2    | 0.3    | 0.4    | 0.4    | 5555.556    | 1.511x                       |

GL allocations per measured frame (deltas of the compositor/texture-cache
counters; texture entries/bytes are cumulative cache occupancy at workload
end because one cache serves all six workloads in a single page run):

| Workload                        | Quads/frame | Batches/frame | Flushes/frame (measured by reason) | Texture creates/updates/hits per frame | FBO acquires/frame | Texture entries | Texture bytes (occupancy) | Parity (first measured frame)                         |
| ------------------------------- | ----------- | ------------- | ---------------------------------- | -------------------------------------- | ------------------ | --------------- | ------------------------- | ----------------------------------------------------- |
| `transformed-sprites-24`        | 24          | 24            | texture 1380, end 60               | 0 / 0 / 24                             | 0                  | 24              | 2213316                   | pass; 24 resolved, 24 drawn                           |
| `stage-effects-color-tonecurve` | 8           | 8             | texture 420, end 60                | 0 / 0 / 11                             | 0                  | 29              | 2704196                   | pass; 8 resolved, 3 tonecurve quads, screen effect on |
| `blend-modes`                   | 10          | 10            | texture 540, end 60                | 0 / 0 / 10                             | 0                  | 29              | 2704196                   | pass; all of NORMAL/ADD/REVSUBTRACT/MULTIPLY/SCREEN   |
| `nested-clips-masks`            | 5           | 5             | texture 120, target 120, end 60    | 0 / 0 / 6                              | 1                  | 31              | 3770276                   | pass; 4 resolved, 5 drawn, 2 masked, 1 FBO group      |
| `weather-60-child-hierarchy`    | 86.067      | 5             | texture 240, end 60                | 0 / 0 / 64                             | 0                  | 33              | 3907188                   | pass; 60 particles resolved, 82 drawn on first frame  |
| `rapid-page-updates`            | 4           | 4             | texture 180, end 60                | 0 / 0 / 4                              | 0                  | 42              | 4728676                   | pass; 4 resolved, 4 drawn                             |

Reading the GL counters:

- One batch per quad is the norm, not a pathology: every sprite is a
  distinct texture, and the compositor flushes on texture change
  (`flushByReason.texture` dominates). Weather particles share one cut
  texture, so 86.07 quads/frame collapse into 5 batches/frame (60 particles
  plus wrapped copies, positions moving between frames).
- FBO switches are minimal and pooled: only `nested-clips-masks` opens a
  dst-clip group, exactly 1 acquire/frame (2 `target` flushes: enter/exit),
  and the single pooled FBO created in warmup is reused for all 63 frames
  (`fboCreatedMeasured` 0). No excessive FBO churn was observed.
- Texture uploads are zero per measured frame in every workload: static
  synthetic textures are created during warmup and cache-hit afterwards.
  Before the fix described below, `stage-effects-color-tonecurve` issued
  3 tonecurve LUT re-uploads per measured frame (one per tonecurve quad);
  after the fix `textureUpdatesPerFrame` is 0 everywhere (see Hotspot fix).
- Blend parity is reported in native mode names (the evaluated quad blend
  index 0..4), where DOM mode reports CSS `mix-blend-mode` values. Both
  observe all five modes; the shader/blend math itself is covered
  pixel-exactly by `tools/probe-siglus-webgl2.mjs` (Slice 11), not by this
  timing harness.
- Known fidelity limit of the synthetic GL path: the frame clock does not
  fold a transformed parent's scale/rotation into child corners, and the
  production present path (`display-webgl.ts`) skips children below
  transformed parents entirely. This harness draws evaluated children at
  frame-clock positions, so `nested-clips-masks` GL timing is compositor-core
  cost for the same quad count, not a pixel-parity claim for those children.
  Likewise the screen-effect preset's x/y translation rides in the slot but
  the compositor scene path folds only colour bytes (DOM mode applied it as
  a CSS translate on the wrapper).

## Real-game WebGL2 after

Run configuration is unchanged (200 issued dialogue clicks, 20 ms read pause,
route `1`, renderer-work tracing), but the build now contains the WebGL2
integration and the page runs in production default `auto` mode. The SSR
summary records the compositor state directly (`compositor` field, captured
at export): `mode` `auto`, `resolvedMode` `webgl2`, `presented` `true`,
`presentCount` 17392, `presentFailures` 0. That is direct evidence the GL
present path drew this run — synthetic-probe context creation alone would
not prove the production presenter engaged.

Compositor/texture counters over the whole run (GL/texture-cache fields of
`docs/siglus/benchmarks/anemoi-after-webgl2.json`):

| Counter | Value |
| ------- | ----- |
| Presents (frames) | 17392 |
| Quads submitted / drawn | 579784 / 579784 |
| Batches / flushes | 305438 / 305438 (texture 267401, shader 20777, end 17260) |
| FBO created / acquired / released | 0 / 0 / 0 (no dst-clip group opened on this route segment) |
| Texture cache creates / updates / hits / misses / evictions | 96 / 0 / 578211 / 95 / 65 |
| Texture cache entries / bytes at end | 31 / 265982056 (99.1% of the 268435456-byte budget) |

### Verification

| Check                                     | Value                                                              |
| ----------------------------------------- | ------------------------------------------------------------------ |
| `summary.complete`                        | `true`                                                             |
| `summary.console.exceptions`              | `0` (warnings and errors also `0`)                                 |
| `report.game.unchanged`                   | `true` (13290 entries before and after)                            |
| Game fingerprint SHA-256 (before = after) | `674528b77984c9e32931b9b72897cefa22309180710d03d93162a751c71bf3ab` |
| DOM checkpoints                           | 200 clicks, 200 with text, 185 changed dialogue hashes             |
| Comparator checkpoints                    | 200 compared, all identical (page, scene/line, flat DOM text hash) |
| Decisions (choices)                       | 0                                                                  |
| End state                                 | 187 pages, 187 ready waits                                         |

`node tools/compare-siglus-benchmarks.mjs targetgame/siglus-bench-p5/baseline-dom targetgame/siglus-bench-p5/after-webgl2`
passes its checkpoint gate (it throws before reporting metrics on any
checkpoint, fingerprint, viewport, route, click-limit, or choice drift) and
then reports per-percentile speedups against its 1.5x target. **The 1.5x
target is not met** (comparator exit code 1; `meetsTarget: false`): every
required cadence metric sits at exactly 1.000x because both runs are pinned
to the 16.7 ms vsync grid, and click-latency percentiles move by fractions of
a millisecond around that grid. Checkpoint identity — the correctness gate —
holds exactly.

### Click latency (DOM baseline vs WebGL2 after)

| Metric                         | Run | n   | Mean ms | p50 ms | p95 ms | p99 ms | p999 ms | Max ms |
| ------------------------------ | --- | --- | ------- | ------ | ------ | ------ | ------- | ------ |
| `clickToCommit` (ordinary)     | DOM | 145 | 4.486   | 1.1    | 24.8   | 57.8   | 73.3    | 73.3   |
|                                | GL  | 145 | 4.981   | 1.8    | 23.7   | 57.1   | 64.5    | 64.5   |
| `clickToFirstDialogueChange`   | DOM | 145 | 18.291  | 16.0   | 34.3   | 65.8   | 75      | 75     |
|                                | GL  | 145 | 18.154  | 15.6   | 35.2   | 65.3   | 66.2    | 66.2   |
| `clickToRenderOpportunity`     | DOM | 145 | 18.337  | 16.0   | 34.4   | 65.9   | 75      | 75     |
|                                | GL  | 145 | 18.456  | 16.0   | 35.6   | 65.8   | 66.5    | 66.5   |
| `framesToFirstDialogueChange`  | DOM | 145 | 1.131   | 1      | 2      | 4      | 4       | 4      |
|                                | GL  | 145 | 1.138   | 1      | 2      | 4      | 4       | 4      |
| `allClicksWork` (all dialogue) | DOM | 185 | 27.163  | 1.4    | 161.0  | 313.0  | 402.4   | 402.4  |
|                                | GL  | 185 | 27.711  | 2.1    | 165.2  | 322.2  | 411.7   | 411.7  |

Response counts are identical (186 total, 185 dialogue, 145 ordinary,
40 transition). Story wall time was 122810.5 ms (1.63 clicks/s) versus
120774.1 ms (1.66 clicks/s) for DOM — within run-to-run variance for a
schedule dominated by the reading pause and intentional transition waits.
Median issued-click interval: 34.388 ms (GL) vs 34.133 ms (DOM).

### Frame cadence and renderer work

| Metric           | Run | n    | Mean ms | p50 ms | p95 ms | p99 ms | Max ms |
| ---------------- | --- | ---- | ------- | ------ | ------ | ------ | ------ |
| `rafFrames`      | DOM | 7246 | 16.668  | 16.7   | 16.7   | 16.8   | 33.4   |
|                  | GL  | 7367 | 16.671  | 16.7   | 16.7   | 16.8   | 33.3   |
| `transitionGaps` | DOM | 7006 | 16.668  | 16.7   | 16.7   | 16.8   | 33.4   |
|                  | GL  | 7116 | 16.671  | 16.7   | 16.7   | 16.8   | 33.3   |
| `animationGaps`  | DOM | 7068 | 16.668  | 16.7   | 16.7   | 16.8   | 33.4   |
|                  | GL  | 7190 | 16.671  | 16.7   | 16.7   | 16.8   | 33.3   |
| `wipeGaps`       | DOM | 4302 | 16.670  | 16.7   | 16.7   | 16.8   | 33.4   |
|                  | GL  | 4408 | 16.673  | 16.7   | 16.7   | 16.8   | 33.3   |

Frame-time percentiles convert to identical fps in both runs (59.88 at
p50/p95, 59.52 at p99). No GL rAF gap exceeded 33.33 ms (DOM had 1 of 7246);
the comparator's missed-refresh rate still doubles in relative terms
(0.138 → 0.271 per 1000 cadence samples, i.e. roughly 1 → 2 missed refreshes
in ~7300 frames) because it counts rounded 2-frame gaps the raw
`gt33_33` counter (thresholded at 33.33 ms exactly) does not. Absolute
impact: negligible; relative-to-a-near-zero-baseline: 2x. Both statements
are recorded here so neither hides the other.

Renderer-work tracing (15 ms budget, 99th-percentile gate):

| Run | Frames | p50 ms | p95 ms | p99 ms | p99.9 ms | Max ms | Frames >= budget | Gate |
| --- | ------ | ------ | ------ | ------ | ------ | ------ | ---------------- | ---- |
| DOM | 7242   | 1.254  | 4.963  | 7.672  | 18.878   | 47.709 | 15               | passed |
| GL  | 7364   | 2.014  | 5.205  | 9.797  | 17.652   | 51.523 | 17               | passed |

The median frame does ~0.76 ms more main-thread work and the p99 ~2.1 ms
more under WebGL2, while p99.9 improves slightly. The gate still passes
with headroom (9.797 ms < 15 ms budget). Loading segments are unchanged
within noise: folder ready 3085.544 ms (GL) vs 3151.561 ms (DOM);
play-to-first-page 141213.956 ms vs 141089.355 ms.

### Phase totals, G00, audio, and memory

| Phase            | DOM total ms (count) | GL total ms (count) |
| ---------------- | -------------------- | ------------------- |
| `g00Decode`      | 895.0 (289)          | 880.4 (289)         |
| `composite`      | 873.5 (25)           | 857.1 (25)          |
| `drawObjects`    | 133.0 (101)          | 132.0 (101)         |
| `refreshObjects` | 17.9 (8)             | 25.5 (8)            |
| `displayText`    | 3.8 (501)            | 4.1 (501)           |
| `audioVoice`     | 513.8 (30)           | 606.8 (30)          |
| `audioBgmSe`     | 2842.4 (26)          | 3001.9 (26)         |
| `saveCapture`    | 30.0 (186)           | 29.4 (186)          |
| `localStorage`   | 1.8 (42)             | 1.0 (45)            |

G00 handling is identical in structure (289 needed, 156 frame-cache hits
53.98%, 288 media-cache hits 99.65%); decode mean 3.046 ms (GL) vs 3.097 ms
(DOM), p95 17.5 vs 18.4 ms. Audio starts are identical (30 voice, 5 BGM,
21 SE); voice decode mean 20.227 ms (GL) vs 17.127 ms (DOM) is run-to-run
decode variance on a path WebGL2 does not touch — recorded, not attributed.
Peak sampled JS heap: 502.12 MiB (GL) vs 499.84 MiB (DOM).

## What improved, what regressed, and the hotspot fix

Improved (synthetic, compositor-core vs DOM leaves on identical workloads):

- Every synthetic workload's mean step latency improves: 1.15x–2.96x
  (largest: `nested-clips-masks` 2.955x and `weather-60-child-hierarchy`
  1.861x, the two workloads where DOM pays for SVG filters, clip viewports
  and per-particle DOM nodes). Derived throughput rises accordingly
  (e.g. nested clips 378.072 → 1117.318 fps-equivalent).
- Allocations collapse from per-frame DOM/canvas rebuilds (15–139.85
  elements, up to 73.85 canvases/frame) to counter deltas on a persistent
  canvas: zero texture creates/updates per measured frame, one pooled FBO
  reused for the only clip group, weather particles batched 86 quads → 5
  batches.
- Real-game correctness is unchanged: 200/200 dialogue checkpoints
  identical, zero console exceptions, game fingerprint unchanged, cadence
  pinned at 59.88 fps median in both runs, renderer-work gate passed in
  both runs.

Regressed or flat (recorded, not spun):

- Synthetic tail percentiles: `stage-effects-color-tonecurve` p95 goes
  1.6 → 1.8 ms and p99 1.8 → 1.9 ms vs the DOM baseline (mean still
  improves 1.252 → 1.085 ms; against the same-day DOM verify rerun
  1.12 ms mean / 1.5 ms p95 the mean speedup is only 1.032x). `blend-modes`
  p99 goes 1.3 → 1.4 ms. `transformed-sprites-24` p95 is unchanged at
  1.9 ms. At 60 samples these tails are a handful of frames; treat them as
  noise-level, but they are not improvements.
- Real-game renderer-work median/p99 regress (1.254 → 2.014 ms p50,
  7.672 → 9.797 ms p99) even though the synthetic core is faster. Cause is
  structural, not a shader hotspot: the production integration is additive
  — the DOM page is still built every page change (`drawObjects` phase
  identical at ~132 ms total) and the GL presenter additionally evaluates
  and draws the whole scene on every present (17392 presents, including
  the rAF re-present loop), hiding the DOM canvases it drew. The synthetic
  harness measures the GL core alone; the real game pays for both paths.
  Removing the duplicated DOM sprite build when GL presents is an
  integration redesign beyond this benchmark slice and is the obvious next
  optimisation target if the renderer-work median matters.
- Real-game click-latency medians shift by sub-millisecond amounts around
  the vsync grid (`clickToCommit` p50 1.1 → 1.8 ms, `allClicksWork` p50
  1.4 → 2.1 ms; p95/p99/p999 mixed within ±3%). The comparator's 1.5x
  target is unreachable on cadence metrics that are already at the vsync
  ceiling (speedup exactly 1.000x), and its exit code 1 records that miss —
  not a checkpoint failure. Do not read exit 1 as a regression by itself;
  read the per-metric table above.
- Texture cache occupancy ends at 99.1% of the 256 MiB budget with 65
  evictions over the run (96 creates). Per-lookup hit rate stays extreme
  (578211 hits vs 95 misses), so eviction churn is a capacity note for
  long sessions with many large backgrounds, not a per-frame cost on this
  route segment. No FBO switches occur at all on this segment (0 acquires).

Hotspot fix applied before the recorded runs: the first WebGL2 smoke run
showed `SiglusTextureCache.uploadToneCurve` re-uploading the 256x1 LUT via
`texSubImage2D` on every resolver call — 3 updates/frame in
`stage-effects-color-tonecurve` (one per tonecurve quad per frame), and the
production `toneForQuad` resolver calls it per quad per present. The cache
now memoises the last LUT bytes per tonecurve key and skips the upload when
the bytes are identical (a changed curve still refreshes in place; memo
entries are dropped with their texture on eviction/remove/dispose/context
loss, and generic in-place uploads invalidate the memo). After the fix:
synthetic `textureUpdatesPerFrame` 0 in all six workloads, real-game
texture-cache `updates` 0 over 17392 presents. Covered by
`uploadToneCurve skips the texSubImage upload for a byte-identical LUT` in
`tests/siglus-webgl-texture-cache.test.mjs` (plus the pre-existing
refresh-on-change test). No other hotspot justified a change: FBO acquires
are 1/frame pooled in the synthetic clip workload and 0 in the real run,
and texture flushes are the inherent one-batch-per-texture draw order.

## Phase 6 full WebGL2 cutover (3-way comparison)

The Phase 6 run repeats the exact same two harnesses after the cutover
slices: dirty-driven frame loop (settled scenes stop re-presenting), DOM
sprite/background canvas skip for GL-owned sprites, hierarchical
parent-to-child transform folding, live screen/ranged stage effects, live
masks and GAN frames, live GPU quakes, live GPU wipes, and the hybrid
DOM/GL z-order barrier. Run configuration is unchanged: synthetic 60 timed
frames + 3 warmup on the 1280x720 stage; real game 200 issued dialogue
clicks, 20 ms read pause, route `1`, renderer-work tracing, viewport
`[1280, 713, 1]`, zero screenshots (numeric telemetry + DOM text hashes
only). The Phase 6 real run is revision `72d8355`; the synthetic run
reports the same browser product (`Chrome/159.0.8154.59`) and the same GL
adapter strings as the Phase 5 runs. Committed artifacts:
`docs/siglus/benchmarks/compositor-after-p6-webgl2.json` and
`docs/siglus/benchmarks/anemoi-after-p6-webgl2.json`; raw run output in
`targetgame/siglus-bench-p6/cutover-webgl2/` (local, ignored).

### 3-way headline table (real `anemoi`, same route)

| Metric | Phase 5 DOM Baseline | Phase 5 Additive WebGL2 | Phase 6 Full WebGL2 Cutover |
| ------ | -------------------- | ----------------------- | --------------------------- |
| Dialogue checkpoints vs DOM baseline | — (reference) | 200/200 identical | 200/200 identical |
| Console exceptions / warnings+errors | 0 / 0 | 0 / 0 | 0 / 0 |
| `presentCount` | — (no GL presenter) | 17392 | 15627 (-10.1% vs Phase 5) |
| `continuousFrames` / `idleFramesSkipped` | — | — (not recorded) | 14999 / 537 |
| Quads submitted / drawn | — | 579784 / 579784 | 379761 / 379761 (-34.5%) |
| Batches / flushes | — | 305438 / 305438 | 166013 / 166013 (-45.6%) |
| Shader flushes | — | 20777 | 0 |
| Texture cache creates / evictions / end bytes | — | 96 / 65 / 265982056 (99.1% of budget) | 15 / 0 / 82623168 (30.8% of budget) |
| Texture updates | — | 0 | 0 |
| DOM sprites skipped for GL (`skippedDomSprites` / restored) | 0 / 0 | 0 / 0 (DOM built, then hidden) | 2315 / 226 |
| GPU wipes (count / wipe presents) | DOM/WAAPI wipes | DOM/WAAPI wipes | 111 / 9870 (9981 captures, FBO pairs 111 acquired/released, pooled) |
| `drawObjects` phase total (count) | 133.0 ms (101) | 132.0 ms (101) | 131.1 ms (101) |
| Renderer-work p50 / p95 / p99 / p99.9 ms | 1.254 / 4.963 / 7.672 / 18.878 | 2.014 / 5.205 / 9.797 / 17.652 | 1.444 / 4.572 / 9.974 / 16.922 |
| Renderer-work gate (15 ms at p99) | passed | passed | passed |
| `clickToFirstDialogueChange` p50 / p95 ms | 16.0 / 34.3 | 15.6 / 35.2 | 15.5 / 33.3 |
| `rafFrames` p50 / p95 / p99 ms (n) | 16.7 / 16.7 / 16.8 (7246) | 16.7 / 16.7 / 16.8 (7367) | 16.7 / 16.8 / 16.8 (7245) |
| Peak sampled JS heap | 499.84 MiB | 502.12 MiB | 502.26 MiB |

Comparator verdict (unchanged in kind from Phase 5):
`node tools/compare-siglus-benchmarks.mjs targetgame/siglus-bench-p5/baseline-dom targetgame/siglus-bench-p6/cutover-webgl2`
passes its checkpoint gate (200 compared, all identical; fingerprint,
viewport, route, click limit and choice checks pass) and records
`meetsTarget: false` against the same 1.5x target, exit code 1. As in
Phase 5, every required cadence metric sits at ~1.000x because both runs
are pinned to the 16.7 ms vsync grid, and sub-millisecond click-latency
medians move around that grid. Exit 1 records the missed 1.5x target, not
a checkpoint failure.

### Synthetic 3-way latency (same six workloads)

| Workload | DOM mean/p95/p99 ms | Phase 5 GL mean/p95/p99 ms | Phase 6 GL mean/p95/p99 ms | Phase 6 vs Phase 5 mean | Phase 6 vs DOM mean |
| -------- | ------------------- | -------------------------- | -------------------------- | ----------------------- | ------------------- |
| `transformed-sprites-24` | 1.528 / 1.9 / 3.7 | 1.207 / 1.9 / 2 | 1.012 / 1.3 / 1.9 | 1.193x faster | 1.510x faster |
| `stage-effects-color-tonecurve` | 1.252 / 1.6 / 1.8 | 1.085 / 1.8 / 1.9 | 1.073 / 1.4 / 2.5 | 1.011x faster | 1.167x faster |
| `blend-modes` | 1.118 / 1.3 / 1.3 | 0.91 / 1.3 / 1.4 | 0.75 / 0.9 / 1.2 | 1.213x faster | 1.491x faster |
| `nested-clips-masks` | 2.645 / 3 / 3.2 | 0.895 / 1.1 / 1.2 | 0.732 / 0.9 / 1 | 1.223x faster | 3.613x faster |
| `weather-60-child-hierarchy` | 2.755 / 3.1 / 4.2 | 1.48 / 1.9 / 2 | 1.135 / 1.3 / 1.8 | 1.304x faster | 2.427x faster |
| `rapid-page-updates` | 0.272 / 0.4 / 1.4 | 0.18 / 0.3 / 0.4 | 0.202 / 0.3 / 0.4 | 0.891x (slower mean) | 1.347x faster |

Derived fps for Phase 6: 988.468 (`transformed-sprites-24`), 931.677
(`stage-effects-color-tonecurve`), 1333.333 (`blend-modes`), 1366.743
(`nested-clips-masks`), 881.057 (`weather-60-child-hierarchy`), 4958.678
(`rapid-page-updates`).

GL allocations in Phase 6 are identical to Phase 5 on every workload
(counters compared field-by-field excluding heap delta): same
quads/batches/flushes per frame, same texture entries/bytes occupancy
(24 / 2213316 through 42 / 4728676), `textureCreatesPerFrame` 0 and
`textureUpdatesPerFrame` 0 everywhere, weather still 86.067 quads into 5
batches, and `nested-clips-masks` still exactly 1 pooled FBO
acquire/frame with 0 created in the measured window. The synthetic
harness measures the compositor core only, so the Phase 6 integration
changes (dirty loop, DOM skip, live wipes) do not appear here; the
small mean improvements over Phase 5 are run-to-run movement of the same
core on the same machine, recorded without attribution.

### Real-game Phase 6 detail

Verification: `summary.complete` true; console exceptions 0 (warnings
and errors also 0); game fingerprint unchanged (13290 entries,
`674528b77984c9e32931b9b72897cefa22309180710d03d93162a751c71bf3ab`
before and after); 200 clicks, 200 with text, 185 changed dialogue
hashes; 0 decisions; end state 187 pages, 187 ready waits; response
counts identical to both earlier runs (186 total, 185 dialogue, 145
ordinary, 40 transition). Story wall time 120742.8 ms (120.659 s browser
wall, 1.66 clicks/s) — inside the Phase 5 spread (DOM 120774.1 ms, GL
122810.5 ms) for a schedule dominated by the reading pause and
intentional transition waits. Loading segments: folder ready
3037.428 ms, play-to-title-start 9645.34025 ms, title-start-to-first-page
130901.099792 ms, play-to-first-page 140546.459417 ms.

Click latency (ordinary = no intentional scripted wait):

| Metric | DOM mean/p50/p95/p99/p999 ms | Phase 5 GL mean/p50/p95/p99/p999 ms | Phase 6 mean/p50/p95/p99/p999 ms |
| ------ | ---------------------------- | ----------------------------------- | ------------------------------- |
| `clickToCommit` (n=145) | 4.486 / 1.1 / 24.8 / 57.8 / 73.3 | 4.981 / 1.8 / 23.7 / 57.1 / 64.5 | 4.98 / 1.7 / 25.8 / 61.3 / 71.5 |
| `clickToFirstDialogueChange` (n=145) | 18.291 / 16.0 / 34.3 / 65.8 / 75 | 18.154 / 15.6 / 35.2 / 65.3 / 66.2 | 17.863 / 15.5 / 33.3 / 64.8 / 73.2 |
| `clickToRenderOpportunity` (n=145) | 18.337 / 16.0 / 34.4 / 65.9 / 75 | 18.456 / 16.0 / 35.6 / 65.8 / 66.5 | 18.043 / 15.7 / 33.7 / 65.5 / 73.2 |
| `framesToFirstDialogueChange` (n=145) | 1.131 / 1 / 2 / 4 / 4 | 1.138 / 1 / 2 / 4 / 4 | 1.138 / 1 / 2 / 4 / 4 |
| `allClicksWork` (n=185) | 27.163 / 1.4 / 161.0 / 313.0 / 402.4 | 27.711 / 2.1 / 165.2 / 322.2 / 411.7 | 28.571 / 1.9 / 170.7 / 326.6 / 411.6 |

Frame cadence: `rafFrames` n=7245, mean 16.666 ms, p50 16.7, p95 16.8,
p99 16.8, max 16.8, 0 gaps over 33.33 ms; `transitionGaps` n=7021,
`animationGaps` n=6916, `wipeGaps` n=4319, all p50 16.7 / p95 16.7-16.8 /
p99 16.8. Frame-time percentiles convert to 59.88 fps at p50 and 59.52
at p95/p99. Median issued-click interval 34.508 ms (DOM 34.133, Phase 5
GL 34.388).

Renderer-work tracing (15 ms budget, 99th-percentile gate, 7241 frames):
p50 1.444 ms, p95 4.572 ms, p99 9.974 ms, p99.9 16.922 ms, max 28.705 ms;
16 frames at or over budget; frame-interval p95 18.306 ms, p99 19.379 ms;
gate passed. Against Phase 5 additive (p50 2.014, p95 5.205, p99 9.797,
p99.9 17.652, max 51.523) the median frame does ~0.57 ms less work and
the max frame is halved, while p99 is ~0.18 ms worse — noise-level at
this percentile. Against the DOM baseline (p50 1.254, p95 4.963, p99
7.672, p99.9 18.878) Phase 6 is worse at p50/p99, better at p95/p99.9/max.
The recorded slow frames are dominated by `HandlePostMessage`,
`EventDispatch` and `TimerFire` events, not GL submission, and no
texture re-uploads or FBO churn appear (updates 0; main-compositor FBO
acquires 0; wipe FBO pairs pooled). No profiling hotspot justified a
code change in this slice.

Phase totals (hook invocations over the whole window): `g00Decode`
901.9 ms (289), `composite` 885.1 ms (25), `drawObjects` 131.1 ms (101),
`refreshObjects` 31.1 ms (8), `displayText` 4.8 ms (501), `audioVoice`
437.8 ms (30), `audioBgmSe` 2943.7 ms (26), `saveCapture` 30.4 ms (186),
`localStorage` 2.6 ms (42). G00 handling matches the earlier runs (289
needed, 156 frame-cache hits 53.98%, 288 media-cache hits 99.65%; decode
mean 3.121 ms, p95 18 ms, p99 22.1 ms). Audio starts identical (30 voice,
5 BGM, 21 SE; voice decode mean 14.593 ms is run-to-run variance on a
path this renderer does not touch).

Compositor counters (`compositorStats` in the raw summary;
`resolvedMode` `webgl2`, `presented` true, `presentFailures` 0):
presents 15627 (`continuousFrames` 14999, `idleFramesSkipped` 537, dirty
epoch 15627); compositor frames 15738, quads 379761 submitted/drawn,
batches/flushes 166013 (texture 157156, shader 0, end 8857), FBO
created/acquired/released 0/0/0 in the main compositor; texture cache
15 entries, 82623168 of 268435456 bytes, hits 377991, misses 14, creates
15, updates 0, evictions 0; DOM skip 2315 sprites skipped, 226 restored;
hybrid barrier `[0, 0]` with 2 DOM-fallback sprites; GPU wipe presenter
111 wipes, 9870 presents, 9981 captures, 4 mask uploads, 4819 mask-cache
hits, 2 FBOs created, pairs 111 acquired / 111 released / 1 pooled.

### Honest verdict: improved, regressed, flat, and the present-count caveat

Improved vs Phase 5 additive (the cutover's actual targets):

- Redundant work between the two paths mostly disappears: 2315 DOM
  sprite/background canvas builds are skipped for GL-owned sprites
  (226 placeholders repainted when GL handed ownership back), quads drop
  579784 -> 379761, batches/flushes 305438 -> 166013, shader flushes
  20777 -> 0, and the texture cache ends at 30.8% of budget with 0
  evictions instead of 99.1% with 65 evictions (creates 96 -> 15).
- GPU wipes are live on this route: 111 wipes presented and captured
  through the pooled FBO-pair wipe presenter (9870 presents) instead of
  hiding the GL canvas behind the DOM wipe.
- Renderer-work median and tail improve vs Phase 5 (p50 2.014 -> 1.444,
  p95 5.205 -> 4.572, p99.9 17.652 -> 16.922, max 51.523 -> 28.705);
  synthetic means improve on five of six workloads vs Phase 5.
- Correctness is unchanged: 200/200 dialogue checkpoints identical to
  the DOM baseline, 0 console exceptions/warnings, game fingerprint
  unchanged, cadence at the vsync grid, renderer-work gate passed.

Regressed or flat (recorded, not spun):

- `presentCount` did **not** drop dramatically: 17392 -> 15627 (-10.1%).
  The counters show why, and it is structural rather than idle spinning
  of a settled scene: 14999 presents kept the loop alive
  (`continuousFrames`) against only 537 settled presents that stopped
  it (`idleFramesSkipped`), and 9870 of the presents are wipe-presenter
  frames for 111 unfinished-then-finished GPU wipes. This route segment
  is wipe- and animation-dense (title presentation plus transition-heavy
  opening pages), so there is little settled-idle time for the dirty
  loop to reclaim here, unlike a static dialogue page. Whether every
  residual steady-state continuous present is a genuinely looping
  channel (looping GAN/weather/mask or pattern events in the
  title/opening scenes) or a conservative remnant of the
  snapshot predicate is not established by this numeric run and remains
  the open optimisation question; no code was changed on speculation.
- `drawObjects` did not drop either: 133.0 / 132.0 / 131.1 ms over 101
  calls in the three runs. That hook wraps the whole async
  `drawObjects` call (placement, styles, DOM-owned text/buttons/movies/
  hybrid-fallback objects, placeholder creation), and the skipped
  canvas paints were not the dominant cost inside it; the background
  canvas skip lives outside this hook entirely. The direct evidence of
  avoided canvas work is the `skippedDomSprites` counter (2315) and the
  quad/texture-cache drops above, not this phase total.
- Renderer-work p99 (9.974 ms) is still above the DOM baseline (7.672 ms)
  and a hair above Phase 5 (9.797 ms), though inside the 15 ms budget;
  p50 (1.444 ms) is still above DOM (1.254 ms).
- Click-latency medians remain a fraction of a millisecond above the DOM
  baseline around the vsync grid (`clickToCommit` p50 1.1 -> 1.7 ms,
  `allClicksWork` p50 1.4 -> 1.9 ms; p95/p99 mixed within a few percent),
  and the comparator's 1.5x target is still not met (exit 1), exactly as
  in Phase 5. Read the per-metric tables, not the exit code alone.
- Synthetic tails: `rapid-page-updates` mean regresses vs Phase 5
  (0.18 -> 0.202 ms, percentiles identical) and
  `stage-effects-color-tonecurve` p99 regresses (1.9 -> 2.5 ms, mean and
  p95 improve). At 60 samples these are noise-level, but they are not
  improvements.
- Hybrid safety is exercised, lightly: 2 sprites fell back to DOM above
  the z-order barrier on this route and 226 skipped placeholders were
  restored during wipe/quake/fallback moments. Checkpoint identity
  held regardless.

No hotspot fix was applied in this slice: texture updates are 0,
main-compositor FBO acquires are 0, wipe FBO pairs are pooled (111
acquire/release pairs, 1 pooled pair at end), texture flushes are the
inherent one-batch-per-texture draw order, and the slow renderer-work
frames are dominated by message/timer/event dispatch rather than GL
submission. The Phase 5 tonecurve-LUT memoisation fix remains in effect
(synthetic and real texture `updates` both 0).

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
   (DOM) or `validateCompositorWebGl2` (WebGL2) via
   `tests/siglus-compositor-benchmark.test.mjs`, and diff each workload's
   latency summary and allocation counts against
   `docs/siglus/benchmarks/compositor-baseline-dom.json` (DOM) or
   `docs/siglus/benchmarks/compositor-after-webgl2.json` (WebGL2).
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
- The WebGL2 synthetic core is faster on every workload mean (1.15x–2.96x)
  with far smaller allocations, but the production integration currently
  pays for DOM page building plus GL presenting, so real-game renderer-work
  medians rise (~0.8 ms/frame) while click latency and cadence stay pinned
  to the vsync grid with identical dialogue checkpoints. Judge the
  compositor core by the synthetic tables; judge the integrated player by
  the checkpoint-identical real run and its still-passing 15 ms renderer-work
  gate (p99 9.797 ms).
- Phase 6 removes most of that double payment on the GL-owned path
  (2315 skipped DOM canvas builds, quads/batches down ~35%/46% vs
  Phase 5 additive, texture cache at 30.8% of budget with 0 evictions,
  live GPU wipes), and synthetic means improve further on five of six
  workloads. But on this wipe/animation-dense route the dirty loop still
  presents 15627 times (only 537 settled stops) and the `drawObjects`
  hook total is unchanged, so present-count and drawObjects claims must
  be judged by the counters above, not assumed from the cutover design.
  The integrated player still passes the 15 ms renderer-work gate
  (p99 9.974 ms) with identical dialogue checkpoints.
