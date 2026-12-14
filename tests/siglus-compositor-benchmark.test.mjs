import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  BASELINE_MODE,
  BLEND_MODES,
  EXPECTED_WORKLOAD_IDS,
  NATIVE_EVIDENCE,
  buildCompositorFixture,
  buildCompositorWorkloads,
  createSeededRandom,
  formatCompositorBenchUsage,
  pageMain,
  parseCompositorBenchOptions,
  percentile,
  summarizeLatency,
  validateCompositorBaseline,
  validateCompositorWebGl2,
} from '../tools/benchmark-siglus-compositor.mjs';

const repoRoot = path.resolve(import.meta.dirname, '..');

const flattenObjects = (objects) =>
  objects.flatMap((o) => [o, ...(o.children ? flattenObjects(o.children) : [])]);

test('compositor bench options: dom defaults, smoke defaults, and = forms', () => {
  const defaults = parseCompositorBenchOptions([]);
  assert.equal(defaults.mode, 'dom');
  assert.equal(defaults.frames, 60);
  assert.equal(defaults.warmup, 3);
  assert.equal(defaults.smoke, false);
  assert.equal(defaults.iterations, 3);

  const smoke = parseCompositorBenchOptions(['--smoke']);
  assert.equal(smoke.frames, 12);
  assert.equal(smoke.warmup, 1);
  assert.equal(smoke.iterations, 1);

  const out = parseCompositorBenchOptions([
    '--mode=dom',
    '--out=docs/siglus/benchmarks/compositor-baseline-dom.json',
    '--frames=7',
    '--warmup',
    '2',
    '--iterations=5',
  ]);
  assert.equal(out.mode, 'dom');
  assert.equal(out.frames, 7);
  assert.equal(out.warmup, 2);
  assert.equal(out.iterations, 5);
  assert.equal(out.output, 'docs/siglus/benchmarks/compositor-baseline-dom.json');

  const outputForm = parseCompositorBenchOptions(['--output', '/tmp/x.json', '--frames', '9']);
  assert.equal(outputForm.output, '/tmp/x.json');
  assert.equal(outputForm.frames, 9);

  assert.equal(parseCompositorBenchOptions(['--help']).help, true);
  assert.match(formatCompositorBenchUsage(), /--mode=dom/);
});

test('compositor bench options reject bad mode, frames, warmup, and flag conflicts', () => {
  assert.throws(() => parseCompositorBenchOptions(['--mode=metal']), /--mode must be one of/);
  assert.throws(() => parseCompositorBenchOptions(['--frames', '0']), /--frames must be/);
  assert.throws(() => parseCompositorBenchOptions(['--frames', '601']), /--frames must be/);
  assert.throws(() => parseCompositorBenchOptions(['--frames=2.5']), /--frames must be/);
  assert.throws(() => parseCompositorBenchOptions(['--warmup', '51']), /--warmup must be/);
  assert.throws(() => parseCompositorBenchOptions(['--frames']), /Missing value for --frames/);
  assert.throws(
    () => parseCompositorBenchOptions(['--out=/tmp/a.json', '--output', '/tmp/b.json']),
    /only one of --out and --output/,
  );
  assert.throws(() => parseCompositorBenchOptions(['--bogus']), /Unknown or incomplete argument/);
});

test('compositor bench options accept webgl2 mode and fixture carries it through', () => {
  const parsed = parseCompositorBenchOptions([
    '--mode=webgl2',
    '--out=docs/siglus/benchmarks/compositor-after-webgl2.json',
  ]);
  assert.equal(parsed.mode, 'webgl2');
  assert.equal(parsed.output, 'docs/siglus/benchmarks/compositor-after-webgl2.json');
  assert.equal(parsed.frames, 60);
  assert.equal(parsed.warmup, 3);
  const fixture = buildCompositorFixture({mode: parsed.mode, frames: parsed.frames});
  assert.equal(fixture.mode, 'webgl2');
  assert.deepEqual(
    fixture.workloads.map((w) => w.id),
    EXPECTED_WORKLOAD_IDS,
  );
  // dom stays the parser default, so the Slice 01 baseline command is unchanged.
  assert.equal(parseCompositorBenchOptions([]).mode, 'dom');
});

test('latency summaries use frozen samples with nearest-rank percentiles (no wall clock)', () => {
  assert.deepEqual(summarizeLatency([10, 20, 30, 40]), {
    n: 4,
    totalMs: 100,
    meanMs: 25,
    minMs: 10,
    p50Ms: 20,
    p95Ms: 40,
    p99Ms: 40,
    maxMs: 40,
    framesPerSecond: 40,
  });
  assert.deepEqual(summarizeLatency([5]), {
    n: 1,
    totalMs: 5,
    meanMs: 5,
    minMs: 5,
    p50Ms: 5,
    p95Ms: 5,
    p99Ms: 5,
    maxMs: 5,
    framesPerSecond: 200,
  });
  assert.equal(summarizeLatency([100, 100]).framesPerSecond, 10);
  const empty = summarizeLatency([]);
  assert.equal(empty.n, 0);
  assert.equal(empty.meanMs, null);
  assert.equal(empty.framesPerSecond, null);
  // Non-finite samples are dropped, never treated as exact durations.
  assert.equal(summarizeLatency([10, Number.NaN, 20]).n, 2);
  assert.equal(percentile([3, 1, 2], 0.5), 2);
  assert.throws(() => percentile([1], 0), /must be in \(0, 1\]/);
});

test('seeded random is deterministic and matches the LCG recurrence', () => {
  const first = createSeededRandom(1);
  assert.equal(first(), 1015568748);
  const a = createSeededRandom(0x516c75);
  const b = createSeededRandom(0x516c75);
  assert.deepEqual(
    Array.from({length: 8}, () => a()),
    Array.from({length: 8}, () => b()),
  );
  const c = createSeededRandom(0x516c76);
  assert.notEqual(c(), createSeededRandom(0x516c75)());
});

test('scene builders are deterministic and define all six workloads', () => {
  const one = buildCompositorWorkloads();
  const two = buildCompositorWorkloads();
  assert.deepEqual(one, two);
  assert.deepEqual(
    one.workloads.map((w) => w.id),
    EXPECTED_WORKLOAD_IDS,
  );
  assert.equal(one.sprites.length, 48);
  assert.deepEqual(
    one.sprites.map((s) => s.index),
    Array.from({length: 48}, (_, i) => i),
  );
  for (const sprite of one.sprites) {
    assert.ok(sprite.width >= 96 && sprite.height >= 72);
    assert.ok(sprite.centerX >= 0 && sprite.centerX < sprite.width);
    assert.ok(sprite.centerY >= 0 && sprite.centerY < sprite.height);
  }
  assert.deepEqual(one.stage, {width: 1280, height: 720});
});

test('workload 1: 24 transformed sprites carry scale, rotation and center pivots', () => {
  const {workloads} = buildCompositorWorkloads();
  const w = workloads[0];
  assert.equal(w.objects.length, 24);
  for (const obj of w.objects) {
    assert.equal(obj.visible, true);
    assert.ok(Array.isArray(obj.scale) && obj.scale.every((v) => v >= 650 && v <= 1450));
    assert.ok(Math.abs(obj.rotateZ) <= 450, 'rotateZ is in native tenths of a degree');
    assert.ok(Array.isArray(obj.center) && Array.isArray(obj.centerRep));
    assert.ok(obj.motion && obj.motion.periodFrames > 0);
    assert.equal(obj.framesSprites.length, 1);
  }
});

test('workload 2: stage effects cover the 0xa83fa0 channels and tonecurve', () => {
  const {workloads} = buildCompositorWorkloads();
  const w = workloads[1];
  assert.equal(w.objects.length, 8);
  const keys = new Set(w.objects.flatMap((o) => Object.keys(o.colorProps ?? {})));
  for (const key of [
    'mono',
    'reverse',
    'bright',
    'dark',
    'colorR',
    'colorG',
    'colorB',
    'colorRate',
  ])
    assert.ok(keys.has(key), `colorProps must exercise ${key}`);
  assert.ok(
    [...keys].some((k) => k.startsWith('add')),
    'must exercise the add channels',
  );
  assert.equal(w.objects.filter((o) => o.tonecurveNo === 1).length, 3);
  assert.equal(w.stageEffectPresets.length, 4);
  for (const preset of w.stageEffectPresets)
    assert.ok(['mono', 'reverse', 'bright', 'dark', 'colorRate'].some((k) => preset[k] > 0));
});

test('workload 3: all five native blend modes appear twice in order', () => {
  assert.deepEqual(
    BLEND_MODES.map(({name, value, cssMixBlendMode}) => [name, value, cssMixBlendMode]),
    [
      ['NORMAL', 0, ''],
      ['ADD', 1, 'plus-lighter'],
      ['REVSUBTRACT', 2, 'multiply'],
      ['MULTIPLY', 3, 'multiply'],
      ['SCREEN', 4, 'screen'],
    ],
  );
  const {workloads} = buildCompositorWorkloads();
  assert.deepEqual(
    workloads[2].objects.map((o) => o.blend),
    [0, 0, 1, 1, 2, 2, 3, 3, 4, 4],
  );
});

test('workload 4: nested dst/src clips, mask slot and animated clip edges', () => {
  const {workloads} = buildCompositorWorkloads();
  const w = workloads[3];
  const flat = flattenObjects(w.objects);
  assert.equal(flat.length, 5);
  const parent = w.objects[0];
  assert.deepEqual(parent.clip, [1, 190, 130, 1020, 620]);
  assert.equal(parent.children.size ?? parent.children.length, 3);
  assert.ok(flat.some((o) => o.sourceClipEnabled && o.sourceClipBounds?.length === 4));
  assert.ok(flat.filter((o) => o.mask === 7).length >= 2);
  const eventKeys = flat.flatMap((o) => (o.intEvents ?? []).map((e) => e.key));
  assert.ok(eventKeys.includes('dstClip:2'));
  assert.ok(eventKeys.includes('dstClip:3'));
  assert.ok(eventKeys.includes('sourceClip:0'));
  assert.ok(eventKeys.includes('dstClip:0'));
  // A doubly-clipped child nests a stage-space dst crop over a texture src crop.
  assert.ok(
    flat.some(
      (o) => o.clip?.[0] === 1 && o.sourceClipEnabled && (parent.children ?? []).includes(o),
    ),
  );
});

test('workload 5: 60-particle weather with a child hierarchy', () => {
  const {workloads} = buildCompositorWorkloads();
  const w = workloads[4];
  const weather = w.objects[0];
  assert.equal(weather.name, 'synthetic/weather');
  assert.equal(weather.weather.mode, 1);
  assert.equal(weather.weather.params[0], 60);
  assert.equal(weather.children.length, 3);
  assert.equal(flattenObjects(w.objects).length, 5);
  assert.ok(w.objects[1].framesSprites.length === 1);
});

test('workload 6: rapid updates cycle cuts and color presets without vsync yield', () => {
  const {workloads} = buildCompositorWorkloads();
  const w = workloads[5];
  assert.equal(w.yieldMode, 'none');
  assert.equal(w.objects.length, 4);
  for (const obj of w.objects) {
    assert.equal(obj.framesSprites.length, 3);
    assert.equal(obj.colorPresets.length, 4);
  }
  for (const other of workloads.slice(0, 5)) assert.equal(other.yieldMode, 'raf');
});

test('fixture is plain JSON with the mask, tonecurve and native-evidence contract', () => {
  const fixture = buildCompositorFixture({frames: 12, warmup: 1});
  assert.equal(fixture.mode, BASELINE_MODE);
  assert.equal(fixture.frames, 12);
  assert.equal(fixture.mask.slot, 7);
  assert.equal(fixture.mask.xEvent.mode, 1);
  assert.equal(fixture.mask.yEvent.mode, 2);
  assert.equal(fixture.toneCurve.index, 1);
  assert.deepEqual(
    JSON.parse(JSON.stringify(fixture)).workloads.map((w) => w.id),
    EXPECTED_WORKLOAD_IDS,
  );
  assert.equal(NATIVE_EVIDENCE.colorShaderStageA, '0xa83fa0');
  assert.equal(NATIVE_EVIDENCE.colorShaderStageB, '0xa840c0');
  assert.notEqual(NATIVE_EVIDENCE.colorShaderStageAPush, NATIVE_EVIDENCE.colorShaderStageBPush);
  for (const va of Object.values(NATIVE_EVIDENCE)) assert.match(va, /^0x[0-9a-f]+$/);
});

test('pageMain is a self-contained stringifiable probe function', () => {
  assert.equal(typeof pageMain, 'function');
  const source = pageMain.toString();
  assert.match(source, /^async function pageMain/);
  assert.ok(source.includes('/runtime/engines/siglus/display-compositor.js'));
  assert.ok(source.includes('siglusDrawObjects'));
  assert.ok(source.includes('computeColorMatrix') || source.includes('mwnd.js'));
  // WebGL2 mode evaluates the same specs through the frame clock into the
  // production compositor; neither path may reference module-scope builders.
  assert.ok(source.includes("fixture.mode === 'webgl2'"));
  assert.ok(source.includes('/runtime/engines/siglus/webgl/frame-clock.js'));
  assert.ok(source.includes('/runtime/engines/siglus/webgl/composer.js'));
  assert.ok(source.includes('evaluateSiglusSceneFrame'));
  assert.ok(source.includes('renderScene'));
  // The probe embeds this function text into the page; module-scope helpers
  // must not be referenced (the in-page summarizer is a local duplicate).
  assert.ok(!source.includes('buildCompositorWorkloads('));
  assert.ok(!source.includes('summarizeLatency('));
  assert.ok(!source.includes('fwndMatrix'));
});

test('bench source cites native VAs and never references game assets or screenshots', () => {
  const text = fs.readFileSync(
    path.join(repoRoot, 'tools/benchmark-siglus-compositor.mjs'),
    'utf8',
  );
  for (const va of [
    '0xa83fa0',
    '0xa840c0',
    '0x7250af',
    '0x72514f',
    '0x5fe5b0',
    '0x5fe6f8',
    '0x605930',
    '0x616060',
  ])
    assert.ok(text.includes(va), `bench must cite native VA ${va}`);
  assert.ok(!text.includes('Page.captureScreenshot'));
  assert.ok(!text.includes('/Volumes/Transcend'));
  assert.ok(text.includes("from './lib/synthetic-browser-probe.mjs'"));
  assert.ok(!text.includes("from 'node:child_process'"));
});

test('scene specs agree with the compiled placement and color-matrix leaves', async () => {
  const {computeObjectPlacement, computeColorMatrix} =
    await import('../dist/engines/siglus/mwnd.js');
  const fixture = buildCompositorFixture();
  const sprite = fixture.sprites[0];
  const first =
    fixture.workloads[0].objects.find((o) => o.spriteIndex === 0) ??
    fixture.workloads[0].objects[0];
  const frame = {x: 0, y: 0, centerX: sprite.centerX, centerY: sprite.centerY};
  const placement = computeObjectPlacement(first, frame);
  const objectCenter = first.center ?? [0, 0];
  assert.equal(placement.originX, -sprite.centerX - objectCenter[0]);
  assert.equal(placement.originY, -sprite.centerY - objectCenter[1]);
  assert.equal(placement.placedX, first.x + placement.originX);
  assert.equal(placement.pivotX, sprite.centerX + objectCenter[0] + (first.centerRep?.[0] ?? 0));

  const colored = fixture.workloads[1].objects[0];
  const matrix = computeColorMatrix(colored.colorProps);
  assert.equal(typeof matrix, 'string');
  assert.equal(matrix.trim().split(/\s+/).length, 20);
  assert.equal(computeColorMatrix({}), undefined);
});

function syntheticBaseline() {
  return {
    available: true,
    mode: 'dom',
    workloads: EXPECTED_WORKLOAD_IDS.map((id) => ({
      id,
      spriteCount: id === 'transformed-sprites-24' ? 24 : 4,
      latency: {n: 12, meanMs: 2, p50Ms: 1, p95Ms: 3, p99Ms: 4, framesPerSecond: 500},
      allocations: {elementsPerFrame: 10, canvasesPerFrame: 5},
      parity: {
        pass: true,
        blendModesObserved: ['multiply', 'plus-lighter', 'screen'],
      },
    })),
  };
}

test('baseline validator accepts a well-formed document and rejects corruptions', () => {
  assert.deepEqual(validateCompositorBaseline(syntheticBaseline()), {valid: true, errors: []});

  const mutations = [
    [(d) => (d.mode = 'webgl'), /mode must be dom/],
    [(d) => (d.available = false), /available must be true/],
    [(d) => d.workloads.pop(), /workload ids must be/],
    [
      (d) => {
        d.workloads[0].latency.p50Ms = 99;
      },
      /p50 <= p95 <= p99/,
    ],
    [(d) => (d.workloads[1].parity.pass = false), /parity\.pass must be true/],
    [(d) => (d.workloads[2].parity.blendModesObserved = ['multiply']), /must observe plus-lighter/],
    [(d) => (d.workloads[0].spriteCount = 3), /spriteCount must be at least 24/],
    [(d) => (d.workloads[3].allocations.canvasesPerFrame = 0), /allocations must report/],
  ];
  for (const [mutate, pattern] of mutations) {
    const doc = syntheticBaseline();
    mutate(doc);
    const result = validateCompositorBaseline(doc);
    assert.equal(result.valid, false);
    assert.ok(
      result.errors.some((e) => pattern.test(e)),
      `${pattern} in ${result.errors.join('; ')}`,
    );
  }
  assert.equal(validateCompositorBaseline(null).valid, false);
});

test('committed DOM baseline document exists and satisfies the validator', () => {
  const baselinePath = path.join(repoRoot, 'docs/siglus/benchmarks/compositor-baseline-dom.json');
  assert.ok(fs.existsSync(baselinePath), 'compositor baseline JSON must be committed');
  const doc = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  const result = validateCompositorBaseline(doc);
  assert.deepEqual(result.errors, []);
  assert.equal(result.valid, true);
  assert.equal(doc.mode, 'dom');
  assert.equal(doc.nativeEvidence?.colorShaderStageA, '0xa83fa0');
  assert.ok(doc.workloads.every((w) => w.latency.n >= 1 && w.samplesMs?.length === w.latency.n));
});

function syntheticWebGl2() {
  return {
    available: true,
    mode: 'webgl2',
    workloads: EXPECTED_WORKLOAD_IDS.map((id) => ({
      id,
      spriteCount: id === 'transformed-sprites-24' ? 24 : 4,
      latency: {n: 12, meanMs: 2, p50Ms: 1, p95Ms: 3, p99Ms: 4, framesPerSecond: 500},
      allocations: {
        quadsPerFrame: 8,
        batchesPerFrame: 8,
        flushesPerFrame: 8,
        textureCreatesPerFrame: 0,
        textureUpdatesPerFrame: 0,
      },
      parity: {
        pass: true,
        blendModesObserved: ['NORMAL', 'ADD', 'REVSUBTRACT', 'MULTIPLY', 'SCREEN'],
      },
    })),
  };
}

test('webgl2 validator accepts a well-formed document and rejects corruptions', () => {
  assert.deepEqual(validateCompositorWebGl2(syntheticWebGl2()), {valid: true, errors: []});
  // The DOM validator must still reject a webgl2 document (mode contract).
  assert.equal(validateCompositorBaseline(syntheticWebGl2()).valid, false);

  const mutations = [
    [(d) => (d.mode = 'dom'), /mode must be webgl2/],
    [(d) => (d.available = false), /available must be true/],
    [
      (d) => {
        d.workloads[0].allocations.quadsPerFrame = 0;
      },
      /allocations must report positive quads\/batches/,
    ],
    [
      (d) => {
        d.workloads[2].parity.blendModesObserved = ['NORMAL', 'ADD'];
      },
      /must observe REVSUBTRACT/,
    ],
    [(d) => (d.workloads[4].parity.pass = false), /parity\.pass must be true/],
  ];
  for (const [mutate, pattern] of mutations) {
    const doc = syntheticWebGl2();
    mutate(doc);
    const result = validateCompositorWebGl2(doc);
    assert.equal(result.valid, false);
    assert.ok(
      result.errors.some((e) => pattern.test(e)),
      `${pattern} in ${result.errors.join('; ')}`,
    );
  }
});

test('committed WebGL2 synthetic document exists, validates, and uploads no textures per measured frame', () => {
  const afterPath = path.join(repoRoot, 'docs/siglus/benchmarks/compositor-after-webgl2.json');
  assert.ok(fs.existsSync(afterPath), 'webgl2 synthetic JSON must be committed');
  const doc = JSON.parse(fs.readFileSync(afterPath, 'utf8'));
  const result = validateCompositorWebGl2(doc);
  assert.deepEqual(result.errors, []);
  assert.equal(result.valid, true);
  assert.equal(doc.mode, 'webgl2');
  assert.equal(doc.available, true);
  assert.equal(doc.parity?.pass, true);
  assert.ok(doc.adapter?.glVersion?.includes('WebGL 2.0'), 'adapter must record a WebGL2 context');
  for (const workload of doc.workloads) {
    assert.ok(workload.samplesMs?.length === workload.latency.n);
    // Structural, not wall-clock: static synthetic textures are created in
    // warmup and cache-hit afterwards; the tonecurve LUT must not re-upload.
    assert.equal(workload.allocations.textureUpdatesPerFrame, 0, `${workload.id} tex updates`);
    assert.ok(workload.allocations.quadsPerFrame > 0, `${workload.id} quads`);
    assert.ok(workload.gl?.compositor, `${workload.id} must carry compositor stats`);
    assert.equal(
      workload.gl.workloadStatsDelta.frames,
      doc.warmupFrames + doc.framesPerWorkload,
      `${workload.id} compositor frames must cover warmup+measured`,
    );
  }
});

// Percentile-ordering only: never assert exact real wall-clock durations.
function assertLatencyOrdered(stats, label) {
  assert.ok(stats && typeof stats === 'object', `${label} latency summary must exist`);
  assert.ok(Number.isInteger(stats.n) && stats.n >= 1, `${label} must report samples`);
  for (const key of ['mean', 'p50', 'p95', 'p99', 'max']) {
    if (key === 'mean') continue;
    assert.ok(Number.isFinite(stats[key]), `${label}.${key} must be finite`);
  }
  assert.ok(stats.p50 <= stats.p95, `${label}: p50 <= p95`);
  assert.ok(stats.p95 <= stats.p99, `${label}: p95 <= p99`);
  assert.ok(stats.p99 <= stats.max, `${label}: p99 <= max`);
}

test('committed anemoi DOM baseline is complete, exception-free, and leaves the game unchanged', () => {
  const baselinePath = path.join(repoRoot, 'docs/siglus/benchmarks/anemoi-baseline-dom.json');
  assert.ok(fs.existsSync(baselinePath), 'anemoi baseline JSON must be committed');
  const doc = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));

  // The three gates verified on the raw run output before compaction.
  assert.equal(doc.complete, true);
  assert.equal(doc.console?.exceptions, 0);
  assert.equal(doc.game?.unchanged, true);
  assert.equal(doc.gameUnchanged, true);
  assert.deepEqual(doc.verification, {
    summaryComplete: true,
    summaryConsoleExceptions: 0,
    reportGameUnchanged: true,
  });
  assert.equal(doc.game.before.sha256, doc.game.after.sha256);
  assert.equal(doc.game.before.entries, doc.game.after.entries);

  // Input schedule must stay reproducible for Stage 3 candidate runs.
  assert.equal(doc.mode, 'dom');
  assert.equal(doc.game.name, 'anemoi');
  assert.equal(doc.clickLimit.clicks, 200);
  assert.equal(doc.clickLimit.readMs, 20);
  assert.equal(doc.clickLimit.textMode, 'dom');
  assert.equal(doc.rendererWorkEnabled, true);
  assert.equal(doc.rendererWork?.passed, true);
  assert.equal(doc.rendererWork?.budgetMs, 15);
  assert.equal(doc.domSummary.clicks, doc.clickLimit.clicks);
  assert.equal(doc.counts.totalResponses, doc.counts.dialogueClicks + 1);

  // Metrics only: per-response worst lists (scene/sprite names) stay in the
  // ignored raw run directory and must not leak into the committed summary.
  assert.ok(!('worstResponses' in doc), 'compact baseline must omit worstResponses');
  assert.ok(!('worstOrdinaryRaf' in doc), 'compact baseline must omit worstOrdinaryRaf');
  assert.ok(!('decisions' in doc), 'compact baseline stores only decisionsCount');
  assert.equal(doc.decisionsCount, 0);

  for (const key of [
    'clickToCommit',
    'clickToFirstDialogueChange',
    'clickToRenderOpportunity',
    'allClicksWork',
    'rafFrames',
    'transitionGaps',
    'animationGaps',
    'wipeGaps',
  ]) {
    assertLatencyOrdered(doc[key], key);
  }
  assert.ok(doc.clickToFirstDialogueChange.n <= doc.allClicksWork.n);
  assert.ok(doc.phaseTotals.g00Decode.count >= 1);
  assert.ok(doc.g00.decodeMs && doc.audio.voiceDecodeMs);
});

test('committed anemoi WebGL2 after-document is complete, checkpoint-identical, and resolves to webgl2', () => {
  const afterPath = path.join(repoRoot, 'docs/siglus/benchmarks/anemoi-after-webgl2.json');
  assert.ok(fs.existsSync(afterPath), 'anemoi webgl2 JSON must be committed');
  const doc = JSON.parse(fs.readFileSync(afterPath, 'utf8'));

  assert.equal(doc.complete, true);
  assert.equal(doc.console?.exceptions, 0);
  assert.equal(doc.game?.unchanged, true);
  assert.equal(doc.gameUnchanged, true);
  assert.deepEqual(doc.verification, {
    summaryComplete: true,
    summaryConsoleExceptions: 0,
    reportGameUnchanged: true,
  });
  assert.equal(doc.game.before.sha256, doc.game.after.sha256);
  assert.equal(doc.game.before.entries, doc.game.after.entries);

  // Same input schedule as the DOM baseline (comparator refuses drift).
  assert.equal(doc.mode, 'webgl2');
  assert.equal(doc.clickLimit.clicks, 200);
  assert.equal(doc.clickLimit.readMs, 20);
  assert.equal(doc.clickLimit.textMode, 'dom');
  assert.equal(doc.rendererWorkEnabled, true);
  assert.equal(doc.rendererWork?.passed, true);
  assert.equal(doc.rendererWork?.budgetMs, 15);
  assert.equal(doc.domSummary.clicks, doc.clickLimit.clicks);
  assert.equal(doc.counts.totalResponses, doc.counts.dialogueClicks + 1);
  assert.equal(doc.decisionsCount, 0);
  assert.deepEqual(doc.checkpointComparison, {
    count: 200,
    identical: true,
    target: 1.5,
    meetsTarget: false,
  });

  // Production present path must have engaged: auto resolved to webgl2 with
  // presents and zero failures, and no redundant texture re-uploads.
  assert.equal(doc.compositor?.resolvedMode, 'webgl2');
  assert.equal(doc.compositor?.presented, true);
  assert.ok(doc.compositor?.presentCount > 0);
  assert.equal(doc.compositor?.presentFailures, 0);
  assert.ok(doc.compositor?.compositor?.quadsDrawn > 0);
  assert.equal(doc.compositor?.textureCache?.updates, 0);
  assert.ok(!('worstResponses' in doc), 'compact after summary must omit worstResponses');
  assert.ok(!('decisions' in doc), 'compact after summary stores only decisionsCount');

  for (const key of [
    'clickToCommit',
    'clickToFirstDialogueChange',
    'clickToRenderOpportunity',
    'allClicksWork',
    'rafFrames',
    'transitionGaps',
    'animationGaps',
    'wipeGaps',
  ]) {
    assertLatencyOrdered(doc[key], key);
  }
  assert.ok(doc.clickToFirstDialogueChange.n <= doc.allClicksWork.n);
  assert.ok(doc.phaseTotals.g00Decode.count >= 1);
  assert.ok(doc.g00.decodeMs && doc.audio.voiceDecodeMs);
});

test('compositor comparison document records both baselines for Stage 3', () => {
  const docPath = path.join(repoRoot, 'docs/siglus/compositor-benchmark-comparison.md');
  assert.ok(fs.existsSync(docPath), 'compositor benchmark comparison document must exist');
  const text = fs.readFileSync(docPath, 'utf8');
  const synthetic = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'docs/siglus/benchmarks/compositor-baseline-dom.json'), 'utf8'),
  );
  const anemoi = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'docs/siglus/benchmarks/anemoi-baseline-dom.json'), 'utf8'),
  );

  // Reproduction commands for both harnesses.
  assert.ok(text.includes('tools/benchmark-siglus-compositor.mjs'));
  assert.ok(text.includes('tools/benchmark-siglus-ssr.mjs'));
  assert.ok(text.includes('--clicks 200'));
  assert.ok(text.includes('--read-ms 20'));
  assert.ok(text.includes('tools/compare-siglus-benchmarks.mjs'));
  assert.ok(!text.includes('Page.captureScreenshot'), 'comparison doc must not instruct screenshots');

  // Native evidence VAs are cited.
  for (const va of ['0xa83fa0', '0xa840c0', '0x7250af', '0x5fe5b0', '0x5fe6f8', '0x616060', '0x605930']) {
    assert.ok(text.includes(va), `comparison doc must cite native VA ${va}`);
  }

  // Every synthetic workload and its headline latency appear in the tables.
  for (const workload of synthetic.workloads) {
    assert.ok(text.includes(workload.id), `comparison doc must list ${workload.id}`);
    assert.ok(
      text.includes(String(workload.latency.meanMs)),
      `comparison doc must record ${workload.id} mean latency`,
    );
    assert.ok(
      text.includes(String(workload.latency.p95Ms)),
      `comparison doc must record ${workload.id} p95 latency`,
    );
  }

  // Real-game headline metrics appear and match the compact JSON.
  for (const key of ['clickToFirstDialogueChange', 'clickToCommit', 'allClicksWork', 'rafFrames']) {
    assert.ok(text.includes(key), `comparison doc must record ${key}`);
  }
  assert.ok(text.includes(String(anemoi.clickToFirstDialogueChange.p95)));
  assert.ok(text.includes(String(anemoi.clickToFirstDialogueChange.p99)));
  assert.ok(text.includes('renderer-work'));
  assert.ok(text.includes(String(anemoi.rendererWork.rendererWorkP99Ms)));
});

test('comparison document records the WebGL2 after numbers next to the DOM baseline', () => {
  const docPath = path.join(repoRoot, 'docs/siglus/compositor-benchmark-comparison.md');
  const text = fs.readFileSync(docPath, 'utf8');
  const syntheticAfter = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'docs/siglus/benchmarks/compositor-after-webgl2.json'), 'utf8'),
  );
  const anemoiAfter = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'docs/siglus/benchmarks/anemoi-after-webgl2.json'), 'utf8'),
  );

  assert.ok(text.includes('--mode=webgl2'));
  assert.ok(text.includes('compositor-after-webgl2.json'));
  assert.ok(text.includes('anemoi-after-webgl2.json'));
  assert.ok(text.includes('after-webgl2'));
  for (const workload of syntheticAfter.workloads) {
    assert.ok(text.includes(workload.id), `comparison doc must list ${workload.id}`);
    assert.ok(
      text.includes(String(workload.latency.meanMs)),
      `comparison doc must record webgl2 ${workload.id} mean latency`,
    );
    assert.ok(
      text.includes(String(workload.latency.p95Ms)),
      `comparison doc must record webgl2 ${workload.id} p95 latency`,
    );
  }
  assert.ok(text.includes(String(anemoiAfter.clickToFirstDialogueChange.p95)));
  assert.ok(text.includes(String(anemoiAfter.clickToFirstDialogueChange.p99)));
  assert.ok(text.includes(String(anemoiAfter.rendererWork.rendererWorkP99Ms)));
  assert.ok(text.includes('resolvedMode'), 'comparison doc must record resolved compositor mode');
  assert.ok(text.includes('webgl2'), 'comparison doc must name the webgl2 mode');
  assert.ok(!text.includes('Page.captureScreenshot'), 'comparison doc must not instruct screenshots');
});

test('committed Phase 6 synthetic document exists, validates, and uploads no textures per measured frame', () => {
  const afterPath = path.join(repoRoot, 'docs/siglus/benchmarks/compositor-after-p6-webgl2.json');
  assert.ok(fs.existsSync(afterPath), 'p6 webgl2 synthetic JSON must be committed');
  const doc = JSON.parse(fs.readFileSync(afterPath, 'utf8'));
  const result = validateCompositorWebGl2(doc);
  assert.deepEqual(result.errors, []);
  assert.equal(result.valid, true);
  assert.equal(doc.mode, 'webgl2');
  assert.equal(doc.available, true);
  assert.equal(doc.parity?.pass, true);
  assert.ok(doc.adapter?.glVersion?.includes('WebGL 2.0'), 'adapter must record a WebGL2 context');
  for (const workload of doc.workloads) {
    assert.ok(workload.samplesMs?.length === workload.latency.n);
    assert.equal(workload.allocations.textureUpdatesPerFrame, 0, `${workload.id} tex updates`);
    assert.ok(workload.allocations.quadsPerFrame > 0, `${workload.id} quads`);
    assert.ok(workload.gl?.compositor, `${workload.id} must carry compositor stats`);
    assert.equal(
      workload.gl.workloadStatsDelta.frames,
      doc.warmupFrames + doc.framesPerWorkload,
      `${workload.id} compositor frames must cover warmup+measured`,
    );
  }
});

test('committed Phase 6 anemoi cutover document is complete, checkpoint-identical, and resolves to webgl2', () => {
  const afterPath = path.join(repoRoot, 'docs/siglus/benchmarks/anemoi-after-p6-webgl2.json');
  assert.ok(fs.existsSync(afterPath), 'anemoi p6 webgl2 JSON must be committed');
  const doc = JSON.parse(fs.readFileSync(afterPath, 'utf8'));

  assert.equal(doc.complete, true);
  assert.equal(doc.console?.exceptions, 0);
  assert.equal(doc.console?.warningsAndErrors, 0);
  assert.equal(doc.game?.unchanged, true);
  assert.equal(doc.gameUnchanged, true);
  assert.deepEqual(doc.verification, {
    summaryComplete: true,
    summaryConsoleExceptions: 0,
    reportGameUnchanged: true,
  });
  assert.equal(doc.game.before.sha256, doc.game.after.sha256);
  assert.equal(doc.game.before.entries, doc.game.after.entries);

  // Same input schedule as the DOM baseline (comparator refuses drift).
  assert.equal(doc.mode, 'webgl2');
  assert.equal(doc.clickLimit.clicks, 200);
  assert.equal(doc.clickLimit.readMs, 20);
  assert.equal(doc.clickLimit.textMode, 'dom');
  assert.equal(doc.rendererWorkEnabled, true);
  assert.equal(doc.rendererWork?.passed, true);
  assert.equal(doc.rendererWork?.budgetMs, 15);
  assert.equal(doc.domSummary.clicks, doc.clickLimit.clicks);
  assert.equal(doc.counts.totalResponses, doc.counts.dialogueClicks + 1);
  assert.equal(doc.decisionsCount, 0);
  assert.deepEqual(doc.checkpointComparison, {
    count: 200,
    identical: true,
    target: 1.5,
    meetsTarget: false,
  });

  // Full-cutover evidence: GL presents engaged with zero failures, DOM
  // sprite builds skipped for GL-owned sprites, no texture re-uploads.
  assert.equal(doc.compositor?.resolvedMode, 'webgl2');
  assert.equal(doc.compositor?.presented, true);
  assert.equal(doc.compositor?.presentCount, 15627);
  assert.equal(doc.compositor?.presentFailures, 0);
  assert.ok(doc.compositor?.compositor?.quadsDrawn > 0);
  assert.equal(doc.compositor?.textureCache?.updates, 0);
  assert.equal(doc.compositor?.textureCache?.evictions, 0);
  assert.ok(doc.compositor?.skippedDomSprites > 0, 'cutover must skip DOM sprite builds');
  assert.ok(!('worstResponses' in doc), 'compact p6 summary must omit worstResponses');
  assert.ok(!('decisions' in doc), 'compact p6 summary stores only decisionsCount');

  for (const key of [
    'clickToCommit',
    'clickToFirstDialogueChange',
    'clickToRenderOpportunity',
    'allClicksWork',
    'rafFrames',
    'transitionGaps',
    'animationGaps',
    'wipeGaps',
  ]) {
    assertLatencyOrdered(doc[key], key);
  }
  assert.ok(doc.clickToFirstDialogueChange.n <= doc.allClicksWork.n);
  assert.ok(doc.phaseTotals.g00Decode.count >= 1);
  assert.ok(doc.g00.decodeMs && doc.audio.voiceDecodeMs);
});

test('comparison document records the Phase 6 cutover numbers in the 3-way comparison', () => {
  const docPath = path.join(repoRoot, 'docs/siglus/compositor-benchmark-comparison.md');
  const text = fs.readFileSync(docPath, 'utf8');
  const syntheticP6 = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'docs/siglus/benchmarks/compositor-after-p6-webgl2.json'), 'utf8'),
  );
  const anemoiP6 = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'docs/siglus/benchmarks/anemoi-after-p6-webgl2.json'), 'utf8'),
  );

  assert.ok(text.includes('Phase 6 Full WebGL2 Cutover'), 'doc must name the Phase 6 cutover column');
  assert.ok(text.includes('3-way'), 'doc must present a 3-way comparison');
  assert.ok(text.includes('compositor-after-p6-webgl2.json'));
  assert.ok(text.includes('anemoi-after-p6-webgl2.json'));
  assert.ok(text.includes('cutover-webgl2'));
  assert.ok(text.includes('presentCount'), 'doc must record the present counter honestly');
  for (const workload of syntheticP6.workloads) {
    assert.ok(text.includes(workload.id), `comparison doc must list ${workload.id}`);
    assert.ok(
      text.includes(String(workload.latency.meanMs)),
      `comparison doc must record p6 ${workload.id} mean latency`,
    );
    assert.ok(
      text.includes(String(workload.latency.p95Ms)),
      `comparison doc must record p6 ${workload.id} p95 latency`,
    );
  }
  assert.ok(text.includes(String(anemoiP6.clickToFirstDialogueChange.p95)));
  assert.ok(text.includes(String(anemoiP6.clickToFirstDialogueChange.p99)));
  assert.ok(text.includes(String(anemoiP6.rendererWork.rendererWorkP99Ms)));
  assert.ok(text.includes(String(anemoiP6.compositor.presentCount)));
  assert.ok(!text.includes('Page.captureScreenshot'), 'comparison doc must not instruct screenshots');
});
