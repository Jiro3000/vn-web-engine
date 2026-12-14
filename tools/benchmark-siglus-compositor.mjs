#!/usr/bin/env node
/**
 * Synthetic Siglus compositor microbenchmark (DOM/CSS/SVG/WAAPI baseline).
 *
 * Modeled on tools/benchmark-buriko-webgl.mjs and tools/probe-d3d9-webgl2.mjs:
 * the measurement runs through tools/lib/synthetic-browser-probe.mjs in an
 * isolated headless Chromium profile and draws ONLY generated geometric /
 * colour test patterns. Zero game assets, zero screenshots, zero game URLs.
 *
 * Each frame step rebuilds a page through the current Siglus DOM display
 * implementation (dist/engines/siglus/display-compositor.js
 * `siglusDrawObjects` plus its display-object-render / display-masks /
 * display-stage leaves), swaps it into a synthetic stage element, and forces
 * a style/layout flush. The timed region is that synchronous rebuild+swap+
 * flush; summaries report p50/p95/p99/mean frame-step latency, throughput
 * derived from mean step latency, and DOM/canvas allocations of the built
 * page (elements, canvases, canvas bytes, SVG filters, WAAPI animations).
 *
 * Six repeatable workloads, all built from deterministic seeded specs
 * (see buildCompositorWorkloads, pure and unit-tested):
 *   1. transformed-sprites-24   24 sprites, translate/scale/rotate/center
 *   2. stage-effects-color      overlapping stage effects + 0xa83fa0
 *                               mono/bright/dark/reverse/color tint + tonecurve
 *   3. blend-modes              NORMAL/ADD/REVSUBTRACT/MULTIPLY/SCREEN
 *   4. nested-clips-masks       src_clip/dst_clip nesting + animated masks
 *   5. weather-child-hierarchy  60-particle weather + child hierarchy
 *   6. rapid-page-updates       back-to-back page rebuilds, no vsync yield
 *
 * Native evidence (anemoi SiglusEngine.exe 1.1.141.3, verified with
 * `/usr/bin/objdump -d --x86-asm-syntax=intel <exe>`; shader blobs are data,
 * referenced by VA pushes in .text):
 * - Color shader stage A VA 0xa83fa0 pushed at 0x7250af, stage B VA 0xa840c0
 *   pushed at 0x72514f (reverse lerp toward `1.0f - org`, mono lerp toward
 *   dot(g_Mono, org), +bright, -dark; then tint lerp, then += adds). Eleven
 *   color setters clamp [0,255] (e.g. `cmp eax,edx` at 0x558cfd).
 * - Object compose tick 0x5fe5b0 snapshots position/center channels; scale
 *   permille divided by 1000.0 (`divss` by [0xa86e1c] at 0x5fe6f8) and rotate
 *   divided by 10.0 then multiplied by deg2rad [0xa86b44] at 0x5fe745.
 *   Placement folds frame.xy/center and posRep exactly as
 *   computeObjectPlacement (mwnd.ts, native 0x6f1865..0x6f1921 / 0x62a170):
 *   placed = pos + sum(posRep) + frame.xy - frame.center - center, and the
 *   pivot additionally includes centerRep.
 * - Clips: compose tick snapshots dst edges at +0x1334.. and src edges at
 *   +0x1348.. (from 0x5fe628); sprite-parameter copy at 0x638800 keeps dst
 *   in stage space and src in texture space, matching the DOM destination
 *   viewport layer (outside the transform) vs the local source inset.
 *   Int-event tick/eval leaf 0x5d3d40 truncates via cvttsd2si at 0x5d3de4.
 * - Blend mode 2 is D3DBLENDOP_REVSUBTRACT; the web pairing inverts RGB with
 *   an SVG feColorMatrix and keeps alpha, then multiplies against the
 *   backdrop. Modes 1/3/4 map to plus-lighter/multiply/screen in the DOM
 *   leaves (display-compositor.ts).
 * - Stage transition 0x616060 loops objects, cast and stage effects in
 *   order before the wipe wait; weather particle init/tick/draw are
 *   0x605930 / 0x605e10 / 0x605f80 (0x58-byte particles, gate `imul` at
 *   0x60593f). Screen-effect composition leaf 0x637ef0 screen-blends
 *   mono/reverse/bright/dark/rate bytes (0x6380b1..) and saturating-adds
 *   add_r/g/b (0x638276..).
 * - Tonecurve: compiled ps_2_0 blobs in .rsrc (sampler
 *   my_sampler_tonecurve); luminance mixed by the (0.2989, 0.5886, 0.1145)
 *   constant (recurring at file offset 0x7e15fc) before the per-channel
 *   lookup, sprite alpha retained.
 *
 * Usage:
 *   node tools/benchmark-siglus-compositor.mjs --mode=dom \
 *     --out=docs/siglus/benchmarks/compositor-baseline-dom.json [--frames 60]
 *     [--warmup 3] [--browser path] [--smoke] [--iterations N]
 * Build dist first (`npm run build:runtime`). An existing --out file is
 * replaced only because the caller named it explicitly (the probe helper
 * itself still refuses to pre-create an existing --output).
 */
import {mkdir, unlink} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {
  parseSyntheticBrowserOptions,
  runSyntheticBrowserProbe,
} from './lib/synthetic-browser-probe.mjs';

export const COMPOSITOR_MODES = ['dom', 'canvas', 'webgl'];
export const BASELINE_MODE = 'dom';
export const STAGE = {width: 1280, height: 720};

/** Native evidence VAs (see header comment; 1.1.141.3). */
export const NATIVE_EVIDENCE = {
  colorShaderStageA: '0xa83fa0',
  colorShaderStageB: '0xa840c0',
  colorShaderStageAPush: '0x7250af',
  colorShaderStageBPush: '0x72514f',
  composeTick: '0x5fe5b0',
  scalePermilleDiv: '0x5fe6f8',
  rotateTenthDiv: '0x5fe745',
  clipSnapshot: '0x5fe628',
  clipSpriteCopy: '0x638800',
  stageTransition: '0x616060',
  screenEffectCompose: '0x637ef0',
  weatherInit: '0x605930',
  weatherTick: '0x605e10',
  weatherDraw: '0x605f80',
  intEventEval: '0x5d3d40',
};

/**
 * Blend modes as the DOM leaves map them (display-compositor.ts):
 * 0 NORMAL (no mix-blend-mode), 1 ADD (plus-lighter), 2 REVSUBTRACT
 * (multiply against the inverted-RGB SVG filter applied by
 * display-object-render.ts), 3 MULTIPLY (multiply), 4 SCREEN (screen).
 */
export const BLEND_MODES = [
  {name: 'NORMAL', value: 0, cssMixBlendMode: ''},
  {name: 'ADD', value: 1, cssMixBlendMode: 'plus-lighter'},
  {name: 'REVSUBTRACT', value: 2, cssMixBlendMode: 'multiply'},
  {name: 'MULTIPLY', value: 3, cssMixBlendMode: 'multiply'},
  {name: 'SCREEN', value: 4, cssMixBlendMode: 'screen'},
];

/** Deterministic LCG (Numerical Recipes constants), returns uint32 values. */
export function createSeededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state;
  };
}

const round3 = (value) => Number(value.toFixed(3));

/** Nearest-rank percentile, matching tools/benchmark-siglus-ssr.mjs stats(). */
export function percentile(values, q) {
  if (!values?.length) return null;
  if (!(q > 0 && q <= 1)) throw new Error('percentile q must be in (0, 1]');
  const sorted = [...values].filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  return sorted[Math.max(0, Math.ceil(sorted.length * q) - 1)];
}

/**
 * Latency summary for one workload's frame-step samples.
 * framesPerSecond is the throughput implied by the mean step latency
 * (samples are JS rebuild+swap+flush steps, not vsync cadence), or null
 * when the measured total is zero.
 */
export function summarizeLatency(samples) {
  const values = [...(samples ?? [])].filter(Number.isFinite);
  if (!values.length) {
    return {
      n: 0,
      totalMs: 0,
      meanMs: null,
      minMs: null,
      p50Ms: null,
      p95Ms: null,
      p99Ms: null,
      maxMs: null,
      framesPerSecond: null,
    };
  }
  const total = values.reduce((sum, v) => sum + v, 0);
  return {
    n: values.length,
    totalMs: round3(total),
    meanMs: round3(total / values.length),
    minMs: round3(Math.min(...values)),
    p50Ms: round3(percentile(values, 0.5)),
    p95Ms: round3(percentile(values, 0.95)),
    p99Ms: round3(percentile(values, 0.99)),
    maxMs: round3(Math.max(...values)),
    framesPerSecond: total > 0 ? round3(values.length / (total / 1000)) : null,
  };
}

export function formatCompositorBenchUsage() {
  return [
    'Usage: node tools/benchmark-siglus-compositor.mjs --mode=dom --out=docs/siglus/benchmarks/compositor-baseline-dom.json [--frames 60] [--warmup 3] [--browser path] [--output path] [--iterations N] [--smoke]',
    'Runs six synthetic Siglus compositor workloads (generated patterns only, no game assets or screenshots) through the DOM/CSS/SVG/WAAPI display leaves in headless Chromium and reports frame-step latency percentiles, throughput, and DOM/canvas allocations.',
    'Modes: dom (current implementation, baseline). canvas/webgl are reserved names for later GPU slices and currently error.',
    'Build dist first with npm run build:runtime. --smoke uses 12 measured frames and 1 warmup per workload unless --frames/--warmup are given.',
  ].join('\n');
}

/**
 * Parse compositor-benchmark CLI options. --mode/--out/--frames/--warmup are
 * consumed here; everything else is delegated to the synthetic-probe parser
 * (--browser/--output/--iterations/--smoke). `--out` is an alias for
 * `--output` with explicit-replace semantics handled by the CLI entry point.
 */
export function parseCompositorBenchOptions(args = []) {
  if (args.includes('--help') || args.includes('-h')) return {help: true};
  let mode = 'dom';
  let out;
  let frames;
  let warmup;
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const eq = arg.indexOf('=');
    const name = eq > 0 ? arg.slice(0, eq) : arg;
    const inline = eq > 0 ? arg.slice(eq + 1) : undefined;
    if (['--mode', '--out', '--frames', '--warmup'].includes(name)) {
      const value = inline !== undefined ? inline : args[i + 1];
      if (value === undefined || value.startsWith('--'))
        throw new Error(`Missing value for ${name}`);
      if (inline === undefined) i++;
      if (name === '--mode') mode = value;
      else if (name === '--out') out = value;
      else if (name === '--frames') frames = Number(value);
      else warmup = Number(value);
    } else if (inline !== undefined && ['--browser', '--output', '--iterations'].includes(name)) {
      // The synthetic-probe parser only accepts the separate-value form.
      rest.push(name, inline);
    } else {
      rest.push(arg);
      if (
        inline === undefined &&
        ['--browser', '--output', '--iterations'].includes(arg) &&
        args[i + 1] !== undefined &&
        !args[i + 1].startsWith('--')
      ) {
        rest.push(args[++i]);
      }
    }
  }
  if (!COMPOSITOR_MODES.includes(mode))
    throw new Error(`--mode must be one of ${COMPOSITOR_MODES.join(', ')} (got ${mode})`);
  const probe = parseSyntheticBrowserOptions(rest);
  const output = out ?? probe.output;
  if (out !== undefined && probe.output !== undefined && resolve(out) !== resolve(probe.output))
    throw new Error('Specify only one of --out and --output');
  const resolvedFrames = frames === undefined ? (probe.smoke ? 12 : 60) : frames;
  if (!Number.isSafeInteger(resolvedFrames) || resolvedFrames < 1 || resolvedFrames > 600)
    throw new Error('--frames must be an integer from 1 to 600');
  const resolvedWarmup = warmup === undefined ? (probe.smoke ? 1 : 3) : warmup;
  if (!Number.isSafeInteger(resolvedWarmup) || resolvedWarmup < 0 || resolvedWarmup > 50)
    throw new Error('--warmup must be an integer from 0 to 50');
  return {
    help: false,
    mode,
    output,
    browser: probe.browser,
    iterations: probe.iterations,
    smoke: probe.smoke,
    frames: resolvedFrames,
    warmup: resolvedWarmup,
  };
}

function spritePool(random, count) {
  const sprites = [];
  for (let index = 0; index < count; index++) {
    const width = 96 + (random() % 161);
    const height = 72 + (random() % 129);
    sprites.push({
      index,
      name: `synthetic/sprite-${index}`,
      width,
      height,
      seed: random(),
      centerX: width >> 1,
      centerY: height >> 1,
    });
  }
  return sprites;
}

function baseSprite(spec) {
  return {
    pattern: 0,
    visible: true,
    layer: 0,
    framesSprites: [spec.spriteIndex],
    ...spec,
  };
}

/**
 * Deterministic synthetic workload specs (plain JSON). Pure: no clocks, no
 * Math.random; two calls with the same arguments are deep-equal. Int-event
 * entries carry template fields only (`started`/`endAt` are stamped by the
 * in-page builder at workload build time).
 */
export function buildCompositorWorkloads({stage = STAGE} = {}) {
  const random = createSeededRandom(0x516c75);
  const sprites = spritePool(random, 48);
  const pick = (n) => sprites[n % sprites.length];

  const transformed = [];
  for (let i = 0; i < 24; i++) {
    const sprite = pick(i * 2);
    const col = i % 6;
    const row = Math.floor(i / 6);
    transformed.push(
      baseSprite({
        slot: i,
        name: sprite.name,
        spriteIndex: sprite.index,
        x: 70 + col * 200 + (random() % 40),
        y: 55 + row * 160 + (random() % 30),
        layer: row,
        order: i,
        scale: [650 + (random() % 800), 650 + (random() % 800)],
        rotateZ: (random() % 901) - 450,
        center: [(random() % 61) - 30, (random() % 61) - 30],
        centerRep: [(random() % 41) - 20, (random() % 41) - 20],
        transparency: 205 + (random() % 51),
        motion: {
          ampX: 14 + (i % 5) * 6,
          ampY: 10 + (i % 4) * 5,
          ampRotate: 35 + (i % 7) * 12,
          periodFrames: 48,
        },
      }),
    );
  }

  const colorPresets = [
    {mono: 120, bright: 24},
    {reverse: 90, dark: 30},
    {colorR: 220, colorG: 60, colorB: 40, colorRate: 130, addR: 12},
    {mono: 60, colorR: 40, colorG: 200, colorB: 90, colorRate: 90, addG: 18},
    {bright: 70, dark: 12, addB: 30},
    {reverse: 160, mono: 40, colorRate: 50, colorB: 230},
    {dark: 80},
    {mono: 200, bright: 10, dark: 6},
  ];
  const stageEffects = [
    {
      x: 6,
      y: -4,
      mono: 90,
      bright: 20,
      colorR: 200,
      colorG: 80,
      colorB: 60,
      colorRate: 80,
      addR: 10,
    },
    {x: -8, y: 5, reverse: 120, dark: 24, colorG: 190, colorRate: 60},
    {y: 3, mono: 40, bright: 55, dark: 10, colorB: 210, colorRate: 110, addB: 16},
    {x: 2, mono: 160, reverse: 30, colorRate: 35, addR: 8, addG: 8},
  ];
  const effectObjects = colorPresets.map((colorProps, i) => {
    const sprite = pick(24 + i * 3);
    return baseSprite({
      slot: i,
      name: sprite.name,
      spriteIndex: sprite.index,
      x: 430 + (i % 4) * 44,
      y: 220 + Math.floor(i / 4) * 60,
      layer: 1,
      order: i,
      scale: [1150, 1150],
      rotateZ: (i - 3) * 25,
      transparency: 235,
      colorProps,
      ...(i % 3 === 0 ? {tonecurveNo: 1} : {}),
      motion: {ampX: 10, ampY: 8, ampRotate: 14, periodFrames: 40},
    });
  });

  const blendObjects = [];
  for (const {value} of BLEND_MODES) {
    for (let rep = 0; rep < 2; rep++) {
      const slot = blendObjects.length;
      const sprite = pick(30 + slot * 2);
      blendObjects.push(
        baseSprite({
          slot,
          name: sprite.name,
          spriteIndex: sprite.index,
          x: 250 + value * 140 + rep * 70,
          y: 200 + rep * 150,
          layer: value,
          order: slot,
          scale: [1250, 1250],
          transparency: 220,
          blend: value,
          motion: {ampX: 16 + rep * 8, ampY: 12, ampRotate: 0, periodFrames: 44},
        }),
      );
    }
  }

  const clipChild = (slot, spriteIndex, x, y, extra = {}) =>
    baseSprite({
      slot,
      name: pick(spriteIndex).name,
      spriteIndex,
      x,
      y,
      layer: 2,
      order: slot,
      scale: [1000, 1000],
      transparency: 240,
      ...extra,
    });
  const nestedClips = [
    {
      slot: 0,
      name: '',
      spriteIndex: null,
      framesSprites: [],
      pattern: 0,
      visible: true,
      x: 150,
      y: 100,
      layer: 1,
      order: 0,
      scale: [1100, 1100],
      rotateZ: 60,
      centerRep: [18, 12],
      clip: [1, 190, 130, 1020, 620],
      intEvents: [
        {key: 'dstClip:2', mode: 1, from: 1020, target: 760, duration: 2400, delay: 0, easing: 0},
        {key: 'dstClip:3', mode: 2, from: 620, target: 480, duration: 3100, delay: 0, easing: 0},
      ],
      children: [
        clipChild(10, 36, 60, 40, {
          sourceClipEnabled: true,
          sourceClipBounds: [18, 12, 190, 140],
          intEvents: [
            {
              key: 'sourceClip:0',
              mode: 1,
              from: 18,
              target: 84,
              duration: 2000,
              delay: 0,
              easing: 0,
            },
          ],
        }),
        clipChild(11, 37, 320, 180, {mask: 7}),
        clipChild(12, 38, 120, 300, {
          clip: [1, 420, 320, 980, 640],
          sourceClipEnabled: true,
          sourceClipBounds: [8, 8, 210, 150],
          intEvents: [
            {
              key: 'dstClip:0',
              mode: 1,
              from: 420,
              target: 520,
              duration: 2700,
              delay: 0,
              easing: 0,
            },
          ],
        }),
      ],
    },
    clipChild(1, 39, 880, 90, {
      layer: 3,
      order: 1,
      mask: 7,
      sourceClipEnabled: true,
      sourceClipBounds: [30, 20, 200, 160],
    }),
  ];

  const weatherChildren = [40, 41, 42].map((spriteIndex, i) =>
    clipChild(20 + i, spriteIndex, 120 + i * 260, 520, {
      layer: 4,
      scale: [900, 900],
      motion: {ampX: 22 + i * 6, ampY: 9, ampRotate: 10, periodFrames: 52},
    }),
  );
  const weather = [
    {
      slot: 0,
      name: 'synthetic/weather',
      spriteIndex: 43,
      framesSprites: [43],
      pattern: 0,
      visible: true,
      x: 0,
      y: 0,
      layer: 0,
      order: 0,
      weather: {
        mode: 1,
        params: {
          0: 60,
          1: 0,
          2: 0,
          3: 0,
          4: 0,
          5: 8000,
          6: 5000,
          7: 3000,
          8: 20,
          9: 2400,
          10: 12,
          14: 45000,
        },
      },
      children: weatherChildren,
    },
    clipChild(1, 44, 560, 60, {layer: 5, order: 1, scale: [1050, 1050]}),
  ];

  const rapidPresets = [
    {mono: 80},
    {bright: 40, addR: 14},
    {colorR: 190, colorG: 90, colorRate: 100},
    {dark: 50, reverse: 40},
  ];
  const rapid = rapidPresets.map((_, i) => {
    const framesSprites = [45, 46, 47].map((n) => pick(n + i).index);
    const sprite = pick(framesSprites[0]);
    return baseSprite({
      slot: i,
      name: sprite.name,
      spriteIndex: sprite.index,
      x: 180 + i * 230,
      y: 200 + (i % 2) * 190,
      layer: 0,
      order: i,
      scale: [1000, 1000],
      transparency: 245,
      framesSprites,
      colorPresets: rapidPresets,
      motion: {ampX: 30, ampY: 18, ampRotate: 20, periodFrames: 36},
    });
  });

  const workloads = [
    {
      id: 'transformed-sprites-24',
      name: '24 transformed sprites (translate/scale/rotate/center)',
      description:
        '24 sprites with per-object center/centerRep pivots, permille scale and tenths-degree rotation, rebuilt and moved every frame.',
      yieldMode: 'raf',
      objects: transformed,
    },
    {
      id: 'stage-effects-color-tonecurve',
      name: 'Overlapping stage effects, 0xa83fa0 color math and tonecurve',
      description:
        '8 overlapping tinted sprites (mono/bright/dark/reverse/color tint, 2 with tonecurve) behind a cycling aggregated stage-effect filter.',
      yieldMode: 'raf',
      objects: effectObjects,
      stageEffectPresets: stageEffects,
    },
    {
      id: 'blend-modes',
      name: 'All five blend modes',
      description:
        'NORMAL/ADD/REVSUBTRACT/MULTIPLY/SCREEN, two overlapping sprites per mode (10 total).',
      yieldMode: 'raf',
      objects: blendObjects,
    },
    {
      id: 'nested-clips-masks',
      name: 'Nested src_clip/dst_clip with animated mask offsets',
      description:
        'Destination-clipped group with source-clipped, masked and doubly-clipped children; animated dst/source clip edges and looping mask x/y offsets.',
      yieldMode: 'raf',
      objects: nestedClips,
    },
    {
      id: 'weather-60-child-hierarchy',
      name: '60-particle weather with child hierarchy',
      description:
        'Mode-1 weather layer with 60 particles plus a sprite hierarchy of children moving under it.',
      yieldMode: 'raf',
      objects: weather,
    },
    {
      id: 'rapid-page-updates',
      name: 'Rapid page/frame updates',
      description:
        'Four sprites cycling pattern cut, color preset and position every step with no vsync yield between steps.',
      yieldMode: 'none',
      objects: rapid,
    },
  ];
  return {sprites, workloads, stage};
}

/** Plain-JSON fixture handed to the in-page probe through /cases. */
export function buildCompositorFixture({mode = BASELINE_MODE, frames = 60, warmup = 3} = {}) {
  const {sprites, workloads, stage} = buildCompositorWorkloads();
  return {
    mode,
    frames,
    warmup,
    stage,
    sprites,
    workloads,
    mask: {
      slot: 7,
      width: 640,
      height: 360,
      x: 24,
      y: 18,
      xEvent: {mode: 1, from: 24, target: 204, duration: 2600, delay: 0, easing: 0},
      yEvent: {mode: 2, from: 18, target: 138, duration: 3100, delay: 0, easing: 0},
    },
    toneCurve: {index: 1, monochrome: 0.35},
    nativeEvidence: NATIVE_EVIDENCE,
    blendModes: BLEND_MODES,
  };
}

export const EXPECTED_WORKLOAD_IDS = [
  'transformed-sprites-24',
  'stage-effects-color-tonecurve',
  'blend-modes',
  'nested-clips-masks',
  'weather-60-child-hierarchy',
  'rapid-page-updates',
];

/**
 * Structural validation for a saved baseline document. Pure and clock-free so
 * unit tests can assert the harness contract without a browser; timing
 * values are only required to be finite and correctly ordered, never exact
 * (real wall-clock numbers vary under load).
 */
export function validateCompositorBaseline(doc) {
  const errors = [];
  if (!doc || typeof doc !== 'object') return {valid: false, errors: ['baseline is not an object']};
  if (doc.mode !== BASELINE_MODE) errors.push(`mode must be ${BASELINE_MODE}, got ${doc.mode}`);
  if (doc.available !== true) errors.push('available must be true');
  const workloads = doc.workloads;
  if (!Array.isArray(workloads)) {
    errors.push('workloads must be an array');
    return {valid: false, errors};
  }
  const ids = workloads.map((w) => w?.id);
  if (JSON.stringify(ids) !== JSON.stringify(EXPECTED_WORKLOAD_IDS))
    errors.push(`workload ids must be ${EXPECTED_WORKLOAD_IDS.join(', ')}, got ${ids.join(', ')}`);
  for (const workload of workloads) {
    const label = workload?.id ?? '(unknown)';
    const latency = workload?.latency;
    if (!latency) {
      errors.push(`${label}: missing latency summary`);
      continue;
    }
    for (const field of ['meanMs', 'p50Ms', 'p95Ms', 'p99Ms', 'framesPerSecond']) {
      if (!Number.isFinite(latency[field]) || latency[field] < 0)
        errors.push(`${label}: latency.${field} must be a finite non-negative number`);
    }
    if (
      Number.isFinite(latency.p50Ms) &&
      Number.isFinite(latency.p95Ms) &&
      Number.isFinite(latency.p99Ms) &&
      !(latency.p50Ms <= latency.p95Ms + 1e-9 && latency.p95Ms <= latency.p99Ms + 1e-9)
    )
      errors.push(`${label}: percentiles must satisfy p50 <= p95 <= p99`);
    if (!Number.isSafeInteger(latency.n) || latency.n < 1)
      errors.push(`${label}: latency.n must be a positive integer`);
    const alloc = workload?.allocations;
    if (!alloc || !(alloc.elementsPerFrame > 0) || !(alloc.canvasesPerFrame > 0))
      errors.push(`${label}: allocations must report positive elements/canvases per frame`);
    if (!workload?.parity || workload.parity.pass !== true)
      errors.push(`${label}: parity.pass must be true`);
  }
  const byId = new Map(workloads.map((w) => [w.id, w]));
  const transformed = byId.get('transformed-sprites-24');
  if (transformed && !(transformed.spriteCount >= 24))
    errors.push('transformed-sprites-24: spriteCount must be at least 24');
  const blends = byId.get('blend-modes');
  if (blends) {
    const observed = blends.parity?.blendModesObserved ?? [];
    for (const expected of ['plus-lighter', 'multiply', 'screen'])
      if (!observed.includes(expected)) errors.push(`blend-modes: parity must observe ${expected}`);
  }
  return {valid: errors.length === 0, errors};
}

/**
 * In-page measurement. Self-contained by design: the synthetic probe embeds
 * `pageMain.toString()` into the probe page, so nothing from module scope may
 * be referenced here. The small percentile/summary helpers are duplicated
 * intentionally and must stay algorithmically identical to the Node copies
 * above (nearest-rank percentiles, throughput = n / total seconds).
 */
async function pageMain(fixture, options) {
  const compositor = await import('/runtime/engines/siglus/display-compositor.js');
  const mwnd = await import('/runtime/engines/siglus/mwnd.js');
  const masksMod = await import('/runtime/engines/siglus/display-masks.js');

  const pct = (values, q) => {
    const sorted = [...values].filter(Number.isFinite).sort((a, b) => a - b);
    return sorted[Math.max(0, Math.ceil(sorted.length * q) - 1)];
  };
  const summarize = (samples) => {
    const total = samples.reduce((sum, v) => sum + v, 0);
    const round = (v) => Number(v.toFixed(3));
    return {
      n: samples.length,
      totalMs: round(total),
      meanMs: round(total / samples.length),
      minMs: round(Math.min(...samples)),
      p50Ms: round(pct(samples, 0.5)),
      p95Ms: round(pct(samples, 0.95)),
      p99Ms: round(pct(samples, 0.99)),
      maxMs: round(Math.max(...samples)),
      framesPerSecond: total > 0 ? round(samples.length / (total / 1000)) : null,
    };
  };

  // Deterministic generated sprite patterns: solid ground, seeded rectangles,
  // circles and diagonal bands. No game assets are loaded or drawn.
  const spriteFrame = (spec) => {
    const canvas = document.createElement('canvas');
    canvas.width = spec.width;
    canvas.height = spec.height;
    const ctx = canvas.getContext('2d');
    let seed = spec.seed >>> 0;
    const rnd = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed;
    };
    const hue = rnd() % 360;
    ctx.fillStyle = `hsl(${hue} 55% 42%)`;
    ctx.fillRect(0, 0, spec.width, spec.height);
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = `hsla(${(hue + (rnd() % 140) - 70 + 360) % 360} ${45 + (rnd() % 40)}% ${30 + (rnd() % 45)}% / 0.85)`;
      const w = 6 + (rnd() % 64);
      const h = 4 + (rnd() % 40);
      const x = rnd() % Math.max(1, spec.width - w);
      const y = rnd() % Math.max(1, spec.height - h);
      if (rnd() % 3 === 0) {
        ctx.beginPath();
        ctx.arc(x + w / 2, y + h / 2, Math.max(3, Math.min(w, h) / 2), 0, Math.PI * 2);
        ctx.fill();
      } else ctx.fillRect(x, y, w, h);
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, spec.height);
    ctx.lineTo(spec.width, 0);
    ctx.stroke();
    ctx.clearRect(spec.width >> 2, spec.height >> 2, 10, 8);
    return {
      image: canvas,
      width: spec.width,
      height: spec.height,
      x: 0,
      y: 0,
      centerX: spec.centerX,
      centerY: spec.centerY,
    };
  };
  const framesBySprite = new Map(fixture.sprites.map((s) => [s.index, spriteFrame(s)]));
  const weatherFrame = framesBySprite.get(43) ?? fixture.sprites[0];

  // Synthetic luminance mask (generated bands) as a data URL, mirroring the
  // objectMasks entries the real display builds from graphic images.
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = fixture.mask.width;
  maskCanvas.height = fixture.mask.height;
  {
    const ctx = maskCanvas.getContext('2d');
    for (let x = 0; x < fixture.mask.width; x += 16) {
      const shade = 90 + ((x / 16) % 6) * 30;
      ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
      ctx.fillRect(x, 0, 16, fixture.mask.height);
    }
    ctx.fillStyle = 'rgb(240,240,240)';
    ctx.beginPath();
    ctx.arc(fixture.mask.width / 2, fixture.mask.height / 2, 90, 0, Math.PI * 2);
    ctx.fill();
  }

  const toneCurve = (index) => {
    const channels = [0, 1, 2].map((ch) => {
      const curve = new Uint8Array(256);
      for (let i = 0; i < 256; i++) {
        const t = i / 255;
        curve[i] = Math.round(255 * Math.pow(t, [1.15, 0.95, 1.3][ch]));
      }
      return curve;
    });
    return {channels, monochrome: fixture.toneCurve.monochrome, index};
  };

  const stageEl = document.createElement('div');
  stageEl.id = 'siglus-compositor-bench-stage';
  stageEl.style.cssText = `position:relative;width:${fixture.stage.width}px;height:${fixture.stage.height}px;overflow:hidden;background:#23232e`;
  document.body.append(stageEl);
  // The page layer is swapped per frame step; the persistent SVG filter defs
  // live on stageEl itself (as in SiglusDisplay), never inside the page.
  const pageEl = document.createElement('div');
  pageEl.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  stageEl.append(pageEl);
  const dummyLayer = () => {
    const el = document.createElement('div');
    el.style.cssText = 'position:absolute;inset:0;pointer-events:none';
    stageEl.append(el);
    return el;
  };
  const startedAtBuild = performance.now();
  const intEvent = (tpl) => ({
    mode: tpl.mode,
    from: tpl.from,
    target: tpl.target,
    duration: tpl.duration,
    delay: tpl.delay ?? 0,
    easing: tpl.easing ?? 0,
    started: startedAtBuild,
    endAt: tpl.mode === 0 ? startedAtBuild + tpl.duration + (tpl.delay ?? 0) : Infinity,
  });
  const state = {
    width: fixture.stage.width,
    height: fixture.stage.height,
    stage: stageEl,
    layers: dummyLayer(),
    cast: dummyLayer(),
    stageContent: pageEl,
    systemLayer: dummyLayer(),
    systemFrontLayer: dummyLayer(),
    root: {dataset: {}},
    signal: new AbortController().signal,
    config: new Map(),
    stageGeneration: 0,
    objectMasks: new Map([
      [
        fixture.mask.slot,
        {
          name: 'synthetic/mask',
          url: maskCanvas.toDataURL(),
          x: fixture.mask.x,
          y: fixture.mask.y,
          xEvent: intEvent(fixture.mask.xEvent),
          yEvent: intEvent(fixture.mask.yEvent),
        },
      ],
    ]),
    pendingObjectMasks: new Map(),
    objectMaskRestoreGeneration: 0,
    maskUrlCache: new Map(),
    colorFilterCache: new Map(),
    toneCurves: new Map([[fixture.toneCurve.index, toneCurve(fixture.toneCurve.index)]]),
    // Weather cuts resolve to the generated weather sprite; no precursor
    // objectGraphic is used because every workload sprite frame is preset.
    objectGraphic: async (name, cut) =>
      name === 'synthetic/weather' ? {...weatherFrame, width: 24, height: 24} : weatherFrame,
    graphicCutCount: async () => 1,
  };

  const toDrawObject = (spec) => {
    const obj = {
      name: spec.name ?? '',
      frames: (spec.framesSprites ?? []).map((idx) => framesBySprite.get(idx)),
      x: spec.x,
      y: spec.y,
      pattern: spec.pattern ?? 0,
      visible: spec.visible ?? true,
      layer: spec.layer ?? 0,
      order: spec.order ?? spec.slot ?? 0,
      slotId: spec.slot,
    };
    if (spec.scale) obj.scale = [...spec.scale];
    if (spec.rotateZ) obj.rotateZ = spec.rotateZ;
    if (spec.center) obj.center = [...spec.center];
    if (spec.centerRep) obj.centerRep = [...spec.centerRep];
    if (spec.transparency !== undefined) obj.transparency = spec.transparency;
    if (spec.blend !== undefined) obj.blend = spec.blend;
    if (spec.tonecurveNo !== undefined) obj.tonecurveNo = spec.tonecurveNo;
    if (spec.colorProps) obj.colorProps = {...spec.colorProps};
    if (spec.clip) obj.clip = [...spec.clip];
    if (spec.sourceClipEnabled) {
      obj.sourceClipEnabled = true;
      obj.sourceClipBounds = [...spec.sourceClipBounds];
    }
    if (spec.mask !== undefined) obj.mask = spec.mask;
    if (spec.weather)
      obj.weather = {
        mode: spec.weather.mode,
        params: {...spec.weather.params},
        started: startedAtBuild,
      };
    if (spec.intEvents?.length)
      obj.intEvents = new Map(spec.intEvents.map((e) => [e.key, intEvent(e)]));
    if (spec.children?.length)
      obj.children = new Map(spec.children.map((child) => [child.slot, toDrawObject(child)]));
    return obj;
  };

  const collectPairs = (specs, objects, out) => {
    specs.forEach((spec, i) => {
      out.push([spec, objects[i]]);
      if (spec.children?.length && objects[i].children)
        collectPairs(spec.children, [...objects[i].children.values()], out);
    });
  };

  const countSpecs = (specs) =>
    specs.reduce((sum, s) => sum + 1 + (s.children ? countSpecs(s.children) : 0), 0);
  const countSprites = (specs) =>
    specs.reduce(
      (sum, s) =>
        sum + (s.framesSprites?.length ?? 0) + (s.children ? countSprites(s.children) : 0),
      0,
    );

  const applyFrameMotion = (pairs, frameIndex, workload) => {
    for (const [spec, obj] of pairs) {
      if (spec.motion) {
        const phase = (frameIndex % spec.motion.periodFrames) / spec.motion.periodFrames;
        const angle = phase * Math.PI * 2;
        obj.x = spec.x + Math.round(Math.sin(angle) * spec.motion.ampX);
        obj.y = spec.y + Math.round(Math.cos(angle) * spec.motion.ampY);
        if (spec.rotateZ !== undefined || spec.motion.ampRotate)
          obj.rotateZ = (spec.rotateZ ?? 0) + Math.round(Math.sin(angle) * spec.motion.ampRotate);
      }
      if (spec.colorPresets?.length)
        obj.colorProps = {...spec.colorPresets[frameIndex % spec.colorPresets.length]};
      if (spec.framesSprites?.length > 1) obj.pattern = frameIndex % spec.framesSprites.length;
    }
    if (workload.stageEffectPresets?.length)
      return workload.stageEffectPresets[frameIndex % workload.stageEffectPresets.length];
    return undefined;
  };

  const inspectParity = (workload, holder) => {
    const all = [...holder.querySelectorAll('*')];
    const canvases = holder.querySelectorAll('canvas').length;
    const blendModesObserved = [
      ...new Set(all.map((el) => el.style?.mixBlendMode).filter(Boolean)),
    ].sort();
    const weatherLayer = holder.querySelector('[data-siglus-weather]');
    const checks = {
      'transformed-sprites-24': canvases >= 24,
      'stage-effects-color-tonecurve':
        (state.colorFilterSvg?.querySelectorAll('filter').length ?? 0) > 0 && canvases > 0,
      'blend-modes': ['plus-lighter', 'multiply', 'screen'].every((m) =>
        blendModesObserved.includes(m),
      ),
      'nested-clips-masks':
        holder.querySelectorAll('[data-siglus-dst-clip]').length > 0 &&
        holder.querySelectorAll('[data-siglus-masked]').length > 0 &&
        all.some((el) => (el.style?.clipPath ?? '').includes('inset')),
      'weather-60-child-hierarchy': (weatherLayer?.children.length ?? 0) === 60,
      'rapid-page-updates': canvases >= 4,
    };
    return {
      pass: checks[workload.id] ?? false,
      canvases,
      elements: all.length,
      blendModesObserved,
      dstClipViewports: holder.querySelectorAll('[data-siglus-dst-clip]').length,
      maskedViewports: holder.querySelectorAll('[data-siglus-masked]').length,
      weatherParticles: weatherLayer?.children.length ?? 0,
      svgFilters: state.colorFilterSvg?.querySelectorAll('filter').length ?? 0,
    };
  };

  const stageEffectMatrix = (effect) =>
    mwnd.computeColorMatrix({
      mono: effect.mono,
      reverse: effect.reverse,
      bright: effect.bright,
      dark: effect.dark,
      colorR: effect.colorR,
      colorG: effect.colorG,
      colorB: effect.colorB,
      colorRate: effect.colorRate,
      addR: effect.addR,
      addG: effect.addG,
      addB: effect.addB,
    });

  const results = [];
  let previousHolder = null;
  const retireHolder = () => {
    if (previousHolder) {
      for (const animation of previousHolder.getAnimations())
        try {
          animation.cancel();
        } catch {}
      previousHolder.remove();
      previousHolder = null;
    }
  };

  for (const workload of fixture.workloads) {
    const objects = workload.objects.map(toDrawObject);
    const pairs = [];
    collectPairs(workload.objects, objects, pairs);
    const samples = [];
    const allocations = [];
    let parity = null;
    const totalFrames = fixture.warmup + fixture.frames;
    for (let frame = 0; frame < totalFrames; frame++) {
      const measured = frame >= fixture.warmup;
      const heapBefore = performance.memory?.usedJSHeapSize ?? null;
      const started = performance.now();
      const stageEffect = applyFrameMotion(pairs, frame, workload);
      const next = await compositor.siglusDrawObjects(state, objects, () => {}, true);
      let holder = next;
      if (stageEffect) {
        holder = document.createElement('div');
        holder.style.cssText = 'position:absolute;inset:0;pointer-events:none';
        holder.append(next);
        const matrix = stageEffectMatrix(stageEffect);
        if (matrix) {
          const url = masksMod.siglusColorFilterUrl(state, matrix, (filter) =>
            masksMod.siglusAppendColorMatrix(filter, matrix),
          );
          holder.style.filter = url;
        }
        if (stageEffect.x || stageEffect.y)
          holder.style.translate = `${stageEffect.x ?? 0}px ${stageEffect.y ?? 0}px`;
      }
      retireHolder();
      pageEl.replaceChildren(holder);
      previousHolder = holder;
      void pageEl.offsetHeight;
      const elapsed = performance.now() - started;
      if (measured) {
        samples.push(elapsed);
        const canvases = [...holder.querySelectorAll('canvas')];
        allocations.push({
          elements: holder.querySelectorAll('*').length,
          canvases: canvases.length,
          canvasBytes: canvases.reduce((sum, c) => sum + c.width * c.height * 4, 0),
          svgFilters: state.colorFilterSvg?.querySelectorAll('filter').length ?? 0,
          animations: document
            .getAnimations()
            .filter((a) => a.effect?.target && holder.contains(a.effect.target)).length,
          heapDeltaBytes:
            heapBefore !== null && performance.memory
              ? performance.memory.usedJSHeapSize - heapBefore
              : null,
        });
        if (parity === null) parity = inspectParity(workload, holder);
      }
      if (workload.yieldMode === 'raf') await new Promise((r) => requestAnimationFrame(r));
      else await Promise.resolve();
    }
    retireHolder();
    pageEl.replaceChildren();
    await new Promise((r) => requestAnimationFrame(r));
    const meanAlloc = (key) =>
      allocations.length
        ? Number(
            (allocations.reduce((s, a) => s + (a[key] ?? 0), 0) / allocations.length).toFixed(3),
          )
        : 0;
    const result = {
      id: workload.id,
      name: workload.name,
      description: workload.description,
      mode: 'dom',
      spriteCount: countSprites(workload.objects),
      objectCount: countSpecs(workload.objects),
      yieldMode: workload.yieldMode,
      latency: summarize(samples),
      samplesMs: samples.map((v) => Number(v.toFixed(3))),
      allocations: {
        elementsPerFrame: meanAlloc('elements'),
        canvasesPerFrame: meanAlloc('canvases'),
        canvasBytesPerFrame: meanAlloc('canvasBytes'),
        svgFilters: allocations.at(-1)?.svgFilters ?? 0,
        animationsPerFrame: meanAlloc('animations'),
        heapDeltaBytesLast:
          allocations
            .map((a) => a.heapDeltaBytes)
            .filter((v) => v !== null)
            .at(-1) ?? null,
      },
      parity,
    };
    results.push(result);
    await fetch('/progress', {
      method: 'POST',
      body: JSON.stringify({...result, samplesMs: undefined}),
    });
  }

  const parityPass = results.every((r) => r.parity?.pass);
  return {
    available: true,
    adapter: {
      userAgent: navigator.userAgent,
      viewport: [innerWidth, innerHeight, devicePixelRatio],
    },
    mode: fixture.mode,
    stage: fixture.stage,
    framesPerWorkload: fixture.frames,
    warmupFrames: fixture.warmup,
    workloads: results,
    parity: {
      pass: parityPass,
      workloads: results.map((r) => r.id),
      reference:
        'dist Siglus DOM leaves (siglusDrawObjects, display-object-render, display-masks, display-stage weather) driven by deterministic synthetic DrawObject specs and generated canvas patterns',
    },
    nativeEvidence: fixture.nativeEvidence,
    notes: [
      'No assets, game URL, screenshots, or forced software renderer. Sprite and mask canvases are generated geometric/colour patterns in-page.',
      'Frame-step latency times synchronous page rebuild (siglusDrawObjects), stage swap, and a forced layout flush; rAF yields between samples are untimed (rapid-page-updates yields only a microtask).',
      'Throughput is derived from mean step latency (1/mean), not from vsync cadence discovery.',
      'Allocations are counted on the built page after the timed flush: elements, canvases and their backing bytes, cumulative cached SVG filters, live WAAPI animations, and last-step JS heap delta when performance.memory is exposed.',
      'Stage-effect workload aggregates one cycling preset through computeColorMatrix (shader 0xa83fa0/0xa840c0 math) on a wrapper, matching the static path of siglusRenderScreenEffect; per-object color/tonecurve go through the real SVG filter leaves.',
      'Weather workload uses the real renderWeather tick (rAF-driven particle transforms) inside the timed rebuild; particle motion continues between steps.',
      'This is a DOM compositor baseline only; canvas/WebGL modes are reserved names and not measured here.',
    ],
  };
}

export {pageMain};

async function replaceNamedOutput(output) {
  if (!output) return;
  const target = resolve(output);
  await mkdir(dirname(target), {recursive: true});
  await unlink(target).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
}

function isMainModule() {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(resolve(entry)).href;
}

if (isMainModule()) {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log(formatCompositorBenchUsage());
  } else {
    try {
      const options = parseCompositorBenchOptions(args);
      if (options.mode !== BASELINE_MODE)
        throw new Error(
          `--mode=${options.mode} is not implemented yet; the Phase 5 baseline mode is --mode=dom`,
        );
      const fixture = buildCompositorFixture(options);
      await replaceNamedOutput(options.output);
      const result = await runSyntheticBrowserProbe({
        options: {
          browser: options.browser,
          output: options.output,
          smoke: options.smoke,
          iterations: options.iterations,
        },
        fixture,
        pageMain,
        runtimeRoot: fileURLToPath(new URL('../dist/', import.meta.url)),
        name: 'vn-siglus-compositor',
      });
      for (const workload of result.workloads ?? []) {
        console.log(
          `${workload.id}: p50=${workload.latency?.p50Ms}ms p95=${workload.latency?.p95Ms}ms ` +
            `p99=${workload.latency?.p99Ms}ms mean=${workload.latency?.meanMs}ms ` +
            `fps=${workload.latency?.framesPerSecond} elements=${workload.allocations?.elementsPerFrame} ` +
            `canvases=${workload.allocations?.canvasesPerFrame}`,
        );
      }
      if (result.parity?.pass !== true) {
        console.error('Compositor parity checks failed; see parity in the output JSON.');
        process.exitCode = 1;
      }
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
