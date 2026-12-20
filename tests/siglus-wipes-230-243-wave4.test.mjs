import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  WIPE_BLIND230_STEPS,
  WIPE_BLIND231_END_SNAP,
  WIPE_BLIND231_STEPS,
  WIPE_BLIND_PRESET_SPAN,
  WIPE_BLIND_PRESET_START,
  proceduralWipeMask,
  siglusBlind230Uniform,
  siglusBlind231Uniform,
  siglusBlindDrawAlphaByte,
  siglusBlindLayerOrder,
  siglusBlindPreset,
  siglusScrollLayerOrder,
  siglusScrollRevealAxis,
  siglusScrollTranslate,
  siglusSplitCurve,
  siglusSplitCurveByte,
  siglusSplitCurveScalar,
  siglusSplitHighLevelGeometry,
  siglusWaveWipeParams,
  siglusWipeLowDeviceDowngrade,
} from '../dist/engines/siglus/wipe.js';
import {
  SIGLUS_WIPE_CONSTANTS,
  SIGLUS_WIPE_CORPUS_TYPES,
  SIGLUS_WIPE_NATIVE_CONSTANTS,
  SIGLUS_WIPE_VA,
  SiglusWebGl2WipePresenter,
  siglusMaskWipeSource,
  siglusWipeBlendPixel,
  siglusWipeMaskAlpha,
  siglusWipeResolveMask,
  siglusWipeSlopeIntercept,
  siglusWipeSourceForNativeType,
  siglusWipeStateAt,
} from '../dist/engines/siglus/webgl/wipes.js';
import {
  siglusFinishWebGlWipe,
  siglusStartWebGlWipe,
  siglusWipeNeedsContinuousFrames,
  siglusWebGlWipeActive,
  siglusWebGlWipeSourceForStageSpec,
} from '../dist/engines/siglus/display-webgl-wipes.js';

/**
 * Wave 4 lane 4 audit: native 1.1.141.3 geometry for blind types 230/231
 * (0x62d140 / 0x62d420), split/curtain/shutter/tile types 240..243
 * (0x62c540 / 0x62ca30 with the 0x6b35c0 low-device downgrade), scroll/push
 * types 200/300/301 (0x62a360 / 0x62a550, helpers 0x62b1b0/0x62b350,
 * cross-scroll loop 0x62abcd), and wave types 220/221 (0x629ce0/0x629f70
 * -> 0x62a200). All native addresses/constants were verified against
 * anemoi SiglusEngine.exe 1.1.141.3 with llvm-objdump.
 */
const EXE_SHA = '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28';
const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const optional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);
const T0 = 1_000_000;

function openAnemoi() {
  const bytes = fs.readFileSync(exe);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), EXE_SHA);
  const image = PeImage.parse(bytes);
  assert.equal(image.imageBase, 0x400000n);
  const offset = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
  const body = (va, n) => [...bytes.subarray(offset(va, n), offset(va, n) + n)];
  const u32 = (va) => bytes.readUInt32LE(offset(va, 4));
  const f32 = (va) => bytes.readFloatLE(offset(va, 4));
  const f64 = (va) => bytes.readDoubleLE(offset(va, 8));
  return {body, u32, f32, f64};
}

function close(actual, expected, epsilon = 1e-6, label = '') {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `${label}: expected ${expected}, got ${actual}`,
  );
}

// --- Native PE pins ---------------------------------------------------------------

test(
  'PE pins: 230/231 blind core, 240..243 split core and 0x6b35c0 low-device rewrite',
  {skip: optional},
  () => {
    const {body, u32, f32, f64} = openAnemoi();
    // Anchor table.
    assert.equal(SIGLUS_WIPE_VA.type230Blind, 0x62d140);
    assert.equal(SIGLUS_WIPE_VA.type230BlindCore, 0x62d420);
    assert.equal(SIGLUS_WIPE_VA.type240Split, 0x62c540);
    assert.equal(SIGLUS_WIPE_VA.type240SplitCore, 0x62ca30);
    assert.equal(SIGLUS_WIPE_VA.wipeDeviceLevelDowngrade, 0x6b35c0);
    assert.equal(SIGLUS_WIPE_VA.type200ScrollTranslate, 0x62b1b0);
    assert.equal(SIGLUS_WIPE_VA.type200ScrollSecondary, 0x62b350);
    assert.equal(SIGLUS_WIPE_VA.type301CrossScroll, 0x62abcd);

    // 0x62d140 wrapper prologue + type checks (230/231).
    assert.deepEqual(body(0x62d140, 8), [0x53, 0x8b, 0xdc, 0x83, 0xec, 0x8, 0x83, 0xe4]);
    assert.deepEqual(body(0x62d1bb, 8), [0x83, 0xe8, 0x1, 0x75, 0x9, 0x39, 0x41, 0xc]);
    assert.deepEqual(body(0x62d1c0, 8), [0x39, 0x41, 0xc, 0xf, 0x84, 0xf, 0x2, 0x0]);
    // Type 230 wrapper progress split at 0.5 (f32 at 0xa86b94): comiss/jbe
    // 0x62d3c7..0x62d3d2 and layer order 1/2 at 0x62d3d8.
    assert.deepEqual(
      body(0x62d3c7, 11),
      [0xf3, 0xf, 0x10, 0x5, 0x94, 0x6b, 0xa8, 0x0, 0xf, 0x2f, 0xc1],
    );
    assert.deepEqual(body(0x62d3cf, 8), [0xf, 0x2f, 0xc1, 0xf, 0x86, 0xf1, 0xfd, 0xff]);
    assert.deepEqual(body(0x62d3d8, 8), [0xbf, 0x1, 0x0, 0x0, 0x0, 0xc7, 0x85, 0xc4]);

    // 0x62d420 blind core prologue, option jump clamps (`cmp eax, 9; ja`),
    // quadratic half split at 0x8000, and the type-231 branch/sample steps.
    assert.deepEqual(body(0x62d420, 8), [0x55, 0x8b, 0xec, 0x6a, 0xff, 0x68, 0xc0, 0xe1]);
    assert.deepEqual(
      body(0x62d504, 12),
      [0x81, 0xfa, 0xe6, 0x0, 0x0, 0x0, 0xf, 0x85, 0xf3, 0x1, 0x0, 0x0],
    );
    assert.deepEqual(body(0x62d510, 8), [0x8b, 0x40, 0x8, 0x83, 0xf8, 0x9, 0xf, 0x87]);
    assert.deepEqual(body(0x62d5d6, 8), [0xf3, 0xf, 0x59, 0xd, 0xf8, 0x6d, 0xa8, 0x0]);
    assert.deepEqual(body(0x62d618, 7), [0x3d, 0x0, 0x80, 0x0, 0x0, 0x7d, 0x5c]);
    assert.deepEqual(body(0x62d67b, 8), [0xf3, 0xf, 0x10, 0x5, 0xcc, 0x6b, 0xa8, 0x0]);
    assert.deepEqual(body(0x62d703, 8), [0x81, 0xfa, 0xe7, 0x0, 0x0, 0x0, 0xf, 0x85]);
    assert.deepEqual(body(0x62d717, 8), [0x83, 0xf8, 0x9, 0xf, 0x87, 0xba, 0x0, 0x0]);
    assert.deepEqual(body(0x62d7e2, 8), [0xf3, 0xf, 0x59, 0x5, 0xe4, 0x6d, 0xa8, 0x0]);
    assert.deepEqual(body(0x62d803, 8), [0x83, 0xfa, 0x1, 0x75, 0x1a, 0xf, 0x28, 0xd4]);

    // 10-entry preset jump tables 0x62da54 (type 230) / 0x62da7c (type 231).
    assert.deepEqual(
      Array.from({length: 10}, (_, i) => u32(0x62da54 + i * 4)),
      [
        0x62d523, 0x62d538, 0x62d54d, 0x62d55f, 0x62d571, 0x62d57e, 0x62d590, 0x62d5a2, 0x62d5b4,
        0x62d5c6,
      ],
    );
    assert.deepEqual(
      Array.from({length: 10}, (_, i) => u32(0x62da7c + i * 4)),
      [
        0x62d727, 0x62d73c, 0x62d751, 0x62d763, 0x62d775, 0x62d782, 0x62d794, 0x62d7a6, 0x62d7b8,
        0x62d7ca,
      ],
    );
    // Preset float constants 0xa86b1c..0xa86b40 / 0xa86b48..0xa86b94 and
    // progress scales 50.0 / 25.0 / 10000.0 / 65536.0 / 1/65536 / 0.95.
    Array.from({length: 10}, (_, i) => i).forEach((i) => {
      close(f32(0xa86b1c + i * 4), WIPE_BLIND_PRESET_START[i], 1e-7, `preset start ${i}`);
    });
    const spanAddresses = [
      0xa86b48, 0xa86b50, 0xa86b54, 0xa86b58, 0xa86b5c, 0xa86b60, 0xa86b64, 0xa86b6c, 0xa86b78,
      0xa86b94,
    ];
    spanAddresses.forEach((va, i) => {
      close(f32(va), WIPE_BLIND_PRESET_SPAN[i], 1e-7, `preset span ${i}`);
    });
    assert.equal(f32(0xa86df8), 50);
    assert.equal(f32(0xa86de4), 25);
    assert.equal(f32(0xa86e2c), 10000);
    assert.equal(f32(0xa86b0c), 1 / 65536);
    close(f32(0xa86bcc), 0.95, 1e-7, 'blind end snap constant');
    assert.equal(f64(0xa86db0), 32768);
    assert.equal(f64(0xa86dc8), 65536);
    assert.equal(f64(0xa86b98), 1 / 32768);
    assert.equal(WIPE_BLIND230_STEPS, 50);
    assert.equal(WIPE_BLIND231_STEPS, 25);
    assert.equal(WIPE_BLIND231_END_SNAP, 0.95);

    // 0x62c540 wrapper + 4-entry 240..243 layer-order jump table 0x62ca20.
    assert.deepEqual(body(0x62c540, 8), [0x53, 0x8b, 0xdc, 0x83, 0xec, 0x8, 0x83, 0xe4]);
    assert.deepEqual(
      body(0x62c589, 12),
      [0x8b, 0x1, 0x3d, 0xf0, 0x0, 0x0, 0x0, 0xf, 0x84, 0x70, 0x2, 0x0],
    );
    assert.deepEqual(
      Array.from({length: 4}, (_, i) => u32(0x62ca20 + i * 4)),
      [0x62c5e1, 0x62c5c4, 0x62c5e1, 0x62c5ca],
    );
    // 0x62ca30 core option-pair dispatch (240/241 read opt2/opt3; 242/243
    // read opt0/opt1), random tile offsets (rand() % W/H) at 0x62cf8e/93.
    assert.deepEqual(body(0x62ca30, 8), [0x55, 0x8b, 0xec, 0x6a, 0xff, 0x68, 0xa0, 0xe1]);
    assert.deepEqual(
      body(0x62ca77, 12),
      [0x81, 0xfa, 0xf0, 0x0, 0x0, 0x0, 0x74, 0x10, 0x81, 0xfa, 0xf1, 0x0],
    );
    assert.deepEqual(
      body(0x62cf8e, 10),
      [0xf3, 0xf, 0x2c, 0x76, 0x10, 0xe8, 0xa9, 0x6c, 0x13, 0x0],
    );
    assert.deepEqual(body(0x62cf93, 9), [0xe8, 0xa9, 0x6c, 0x13, 0x0, 0x99, 0xf7, 0xfe, 0x66]);

    // 0x6b35c0 low-device downgrade: cmp [eax+0xa8], 2 / jge exit; 220 ->
    // 221 ([edx+0x10] = 0); 240/241 -> 214 options [11,0,old0,old1].
    assert.deepEqual(
      body(0x6b35c0, 17),
      [
        0xa1, 0x34, 0x1a, 0xae, 0x0, 0x56, 0x8b, 0xf1, 0x83, 0xb8, 0xa8, 0x0, 0x0, 0x0, 0x2, 0x7d,
        0x67,
      ],
    );
    assert.deepEqual(body(0x6b35d3, 8), [0x3d, 0xdc, 0x0, 0x0, 0x0, 0x75, 0xf, 0xc7]);
    assert.deepEqual(
      body(0x6b35e9, 12),
      [0x3d, 0xf0, 0x0, 0x0, 0x0, 0x74, 0x2a, 0x3d, 0xf1, 0x0, 0x0, 0x0],
    );
  },
);

test('PE pins: type 50/scroll/wave handlers and 0x62a200 wave uniforms', {skip: optional}, () => {
  const {body, u32} = openAnemoi();
  assert.equal(SIGLUS_WIPE_VA.type50Render, 0x6299d0);
  assert.equal(SIGLUS_WIPE_VA.type200Scroll, 0x62a360);
  assert.equal(SIGLUS_WIPE_VA.type200ScrollCore, 0x62a550);
  assert.equal(SIGLUS_WIPE_VA.type220Wave, 0x629ce0);
  assert.equal(SIGLUS_WIPE_VA.type221Wave, 0x629f70);
  assert.equal(SIGLUS_WIPE_VA.waveParams, 0x62a200);

  // 0x6297f6/0x629b90 regions: procedural shader path opt4 check
  // (0x6297fb cmp [eax+0x18],0) and type 50 option[1] axis shader select
  // (0x629b9e cmp [ecx+0xc],0; 0x629ba4/0x629bac handles 0x1930/0x1934).
  assert.deepEqual(body(0x6297f6, 10), [0xa1, 0x5c, 0x1a, 0xae, 0x0, 0x83, 0x78, 0x18, 0x0, 0x75]);
  assert.deepEqual(
    body(0x629b8a, 0x28),
    [
      0xf3, 0xf, 0x11, 0x45, 0xc8, 0xf3, 0xf, 0x11, 0x45, 0xcc, 0xf3, 0xf, 0x11, 0x45, 0xd0, 0xf3,
      0xf, 0x11, 0x4d, 0xd4, 0x83, 0x79, 0xc, 0x0, 0x75, 0x8, 0x8b, 0x86, 0x30, 0x19, 0x0, 0x0,
      0xeb, 0x6, 0x8b, 0x86, 0x34, 0x19, 0x0, 0x0,
    ],
  );

  // Scroll wrapper 0x62a360 / core 0x62a550 / mode helpers 0x62b1b0 and
  // 0x62b350 / type-301 loop 0x62abcd.
  assert.deepEqual(body(0x62a360, 8), [0x55, 0x8b, 0xec, 0x83, 0xec, 0x10, 0x53, 0x56]);
  assert.deepEqual(body(0x62a550, 8), [0x53, 0x8b, 0xdc, 0x83, 0xec, 0x8, 0x83, 0xe4]);
  assert.deepEqual(body(0x62b1b0, 8), [0x55, 0x8b, 0xec, 0x8b, 0x45, 0x10, 0x8a, 0x4d]);
  assert.deepEqual(body(0x62b350, 8), [0x55, 0x8b, 0xec, 0x8b, 0x45, 0x10, 0x8a, 0x4d]);
  assert.deepEqual(body(0x62abcd, 10), [0x3d, 0x2d, 0x1, 0x0, 0x0, 0x75, 0xd7, 0x8b, 0x73, 0x8]);
  assert.deepEqual(body(0x62a3c5, 8), [0x32, 0xdb, 0xc6, 0x45, 0xfc, 0x1, 0x51, 0x8b]);

  // Wave helper 0x62a200: prologue, opt1 clamp writes 1, 221 opt4 check
  // (`cmp [ecx+0x18], 0`), axis-span division, and 220 clamp site.
  assert.deepEqual(body(0x62a200, 8), [0x55, 0x8b, 0xec, 0x66, 0xf, 0x6e, 0x65, 0xc]);
  assert.deepEqual(body(0x62a240, 8), [0x39, 0x41, 0xc, 0x7f, 0x7, 0xc7, 0x41, 0xc]);
  assert.deepEqual(body(0x62a245, 8), [0xc7, 0x41, 0xc, 0x1, 0x0, 0x0, 0x0, 0x83]);
  assert.deepEqual(body(0x62a25e, 8), [0x83, 0x79, 0x18, 0x0, 0x74, 0x13, 0xf3, 0xf]);
  assert.deepEqual(body(0x62a2b8, 8), [0xf3, 0xf, 0x5e, 0xd0, 0x66, 0xf, 0x6e, 0xc1]);
  assert.deepEqual(body(0x62a2f4, 8), [0xc7, 0x41, 0xc, 0x1, 0x0, 0x0, 0x0, 0x83]);
  assert.equal(SIGLUS_WIPE_NATIVE_CONSTANTS.blindPresetMax, 9);
  assert.deepEqual([...SIGLUS_WIPE_NATIVE_CONSTANTS.waveHighLevelShaderPair], [0x1938, 0x193c]);
  assert.deepEqual([...SIGLUS_WIPE_NATIVE_CONSTANTS.waveType221ShaderPair], [0x1940, 0x1944]);
});

// --- Blind 230 / 231 geometry ------------------------------------------------------

test('blind 230/231 presets, progress curves, layer order and alpha bytes', () => {
  assert.deepEqual(siglusBlindPreset(0), {option: 0, start: 0.001, span: 0.025});
  assert.deepEqual(siglusBlindPreset(9), {option: 9, start: 0.01, span: 0.5});
  assert.deepEqual(siglusBlindPreset(10), {option: 10, start: 1, span: 1});
  assert.deepEqual(siglusBlindPreset(-1), {option: -1, start: 1, span: 1});
  for (let i = 0; i < 10; i++) {
    assert.equal(siglusBlindPreset(i).start, WIPE_BLIND_PRESET_START[i]);
    assert.equal(siglusBlindPreset(i).span, WIPE_BLIND_PRESET_SPAN[i]);
  }
  const samples = [0, 0.25, 0.5, 0.75, 1];
  const progress16 = samples.map((p) => Math.trunc(p * 65536));
  const u230Opt0 = [0.001, 0.0065, 0.025, 0.0074, 0.001];
  const u230Opt9 = [0.01, 0.1228, 0.5, 0.1425, 0.01];
  progress16.forEach((p16, index) => {
    close(
      siglusBlind230Uniform(p16, 0),
      u230Opt0[index],
      1e-6,
      `230 uniform opt0 t=${samples[index]}`,
    );
    close(
      siglusBlind230Uniform(p16, 9),
      u230Opt9[index],
      1e-6,
      `230 uniform opt9 t=${samples[index]}`,
    );
  });
  // Type 230 uniform is a mid-point pulse; type 231 is monotonic (opt1=0,
  // >=2) or reversed (opt1=1) in the raw shader scalar domain.
  const u231RisingOpt0 = progress16.map((p16) => siglusBlind231Uniform(p16, 0, 0));
  const u231FallingOpt0 = progress16.map((p16) => siglusBlind231Uniform(p16, 0, 1));
  const u231RisingOpt0Smooth = progress16.map((p16) => siglusBlind231Uniform(p16, 0, 2));
  close(u231RisingOpt0[0], 0.001);
  close(u231RisingOpt0[2], 0.001 + (0.025 - 0.001) * 0.48, 1e-6);
  close(u231RisingOpt0[4], 0.025);
  close(u231FallingOpt0[0], 0.025);
  close(u231FallingOpt0[4], 0.001);
  assert.deepEqual(u231RisingOpt0, u231RisingOpt0Smooth);
  assert.notDeepEqual(u231RisingOpt0, u231FallingOpt0);
  close(siglusBlind231Uniform(progress16[2], 9, 0), 0.01 + (0.5 - 0.01) * 0.48, 1e-6);

  // Wrapper 0x62d140 layer order and alpha byte [state+0x7c].
  assert.deepEqual(
    progress16.map((p16) => siglusBlindLayerOrder(230, p16).primary),
    [1, 1, 2, 2, 2],
  );
  assert.deepEqual(
    progress16.map((p16) => siglusBlindLayerOrder(231, p16, 0).primary),
    [1, 1, 1, 1, 1],
  );
  assert.deepEqual(
    progress16.map((p16) => siglusBlindLayerOrder(231, p16, 3).primary),
    [2, 2, 2, 2, 2],
  );
  assert.deepEqual(
    progress16.map((p16) => siglusBlindDrawAlphaByte(230, p16, 0)),
    [255, 255, 255, 255, 255],
  );
  assert.deepEqual(
    progress16.map((p16) => siglusBlindDrawAlphaByte(231, p16, 0)),
    [255, 191, 127, 63, 0],
  );
  assert.deepEqual(
    progress16.map((p16) => siglusBlindDrawAlphaByte(231, p16, 1)),
    [0, 63, 127, 191, 255],
  );
});

test('blind 230/231 masks: option presets, clamped strip options, polarity and progress', () => {
  const w = 12;
  const h = 12;
  const at = (type, options, x, y) => proceduralWipeMask(type, w, h, options).values[y * w + x];
  // Existing corpus polarity pins stay intact.
  assert.equal(at(230, [0, 0], 0, 6), 0);
  assert.ok(at(230, [0, 0], 6, 6) > 200);
  assert.ok(at(231, [0, 1], 6, 6) > 200);
  assert.notDeepEqual(
    [...proceduralWipeMask(231, 8, 8, [0, 0]).values],
    [...proceduralWipeMask(231, 8, 8, [0, 1]).values],
  );
  // Preset options 1..9 change the multi-strip geometry; out-of-range
  // options follow the native clamped table fallback (0..9 -> 1..9).
  const masks = new Map();
  for (let opt = 1; opt <= 9; opt++) {
    const mask = proceduralWipeMask(230, w, h, [opt, 0]);
    assert.ok(mask);
    masks.set(opt, mask.values.join(','));
    assert.equal(mask.softness >= 0 && mask.softness <= 1, true);
    const reversed = proceduralWipeMask(231, w, h, [opt, 1]);
    assert.notEqual(mask.values.join(','), reversed.values.join(','), `polarity opt=${opt}`);
  }
  assert.equal(new Set(masks.values()).size, 9, 'each preset changes blind geometry');
  assert.equal(
    proceduralWipeMask(230, w, h, [99, 0]).values.join(','),
    proceduralWipeMask(230, w, h, [9, 0]).values.join(','),
    'strip option clamps high',
  );
  assert.equal(
    proceduralWipeMask(230, w, h, [-5, 0]).values.join(','),
    proceduralWipeMask(230, w, h, [1, 0]).values.join(','),
    'strip option clamps low',
  );
  // Progress sweep through the shared mask transfer at the five checkpoints.
  const front = [200, 100, 50, 255];
  const back = [0, 0, 0, 255];
  for (const [type, options] of [
    [230, [3, 0]],
    [231, [3, 1]],
  ]) {
    const mask = proceduralWipeMask(type, w, h, options);
    const byte = mask.values[6 * w + 6];
    for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
      const {slope, intercept} = siglusWipeSlopeIntercept(mask.softness, progress);
      const a = siglusWipeMaskAlpha(byte, slope, intercept);
      assert.equal(a, Math.max(0, Math.min(1, slope * (byte / 255) + intercept)));
      const pixel = siglusWipeBlendPixel(front, back, {
        progress01: progress,
        maskByte: byte,
        softness: mask.softness,
      });
      assert.ok(pixel.every((v) => Number.isInteger(v) && v >= 0 && v <= 255));
    }
    const {slope: slope0, intercept: intercept0} = siglusWipeSlopeIntercept(mask.softness, 0);
    const {slope: slope1, intercept: intercept1} = siglusWipeSlopeIntercept(mask.softness, 1);
    assert.equal(siglusWipeMaskAlpha(byte, slope0, intercept0), 0, `${type} t=0 hidden`);
    assert.equal(siglusWipeMaskAlpha(byte, slope1, intercept1), 1, `${type} t=1 revealed`);
  }
});

// --- SPLIT 240..243 ----------------------------------------------------------------

test('split 240..243: low-device downgrade contract and high-level option geometry', () => {
  // 0x6b35c0 low-device rewrite: 240/241 -> 214([11,0,old0,old1]);
  // 242/243 -> 214([0,0]); high level leaves the type/options intact.
  assert.deepEqual(siglusWipeLowDeviceDowngrade(240, [7, 9], 1), {
    type: 214,
    options: [11, 0, 7, 9],
  });
  assert.deepEqual(siglusWipeLowDeviceDowngrade(241, [7, 9], 1), {
    type: 214,
    options: [11, 0, 7, 9],
  });
  assert.deepEqual(siglusWipeLowDeviceDowngrade(242, [7, 9], 1), {
    type: 214,
    options: [0, 0],
  });
  assert.deepEqual(siglusWipeLowDeviceDowngrade(243, [7, 9], 1), {
    type: 214,
    options: [0, 0],
  });
  assert.deepEqual(siglusWipeLowDeviceDowngrade(240, [7, 9], 2), {
    type: 240,
    options: [7, 9],
  });
  for (const type of [240, 241, 242, 243]) {
    const low = proceduralWipeMask(type, 16, 12, [7, 9]);
    const expected = proceduralWipeMask(214, 16, 12, type < 242 ? [11, 0, 7, 9] : [0, 0]);
    assert.deepEqual([...low.values], [...expected.values], `default low-device ${type}`);
    assert.equal(low.nativeDeviceLevel, 1);
    const high = proceduralWipeMask(type, 16, 12, [7, 9], 2);
    assert.equal(high.nativeType, type);
    assert.equal(high.nativeDeviceLevel, 2);
    assert.equal(high.softness, 0);
    assert.notDeepEqual([...high.values], [...low.values], `high-level geometry ${type}`);
  }
  // Four high-level shapes use distinct geometry / shader slots.
  const highMasks = [240, 241, 242, 243].map((type) =>
    proceduralWipeMask(type, 16, 12, [7, 9], 2).values.join(','),
  );
  assert.equal(new Set(highMasks).size, 4);
  assert.equal(siglusSplitHighLevelGeometry(240, 16, 12, [7, 9]).shaderSlot, 'alternate');
  assert.equal(siglusSplitHighLevelGeometry(241, 16, 12, [7, 9]).shaderSlot, 'primary');
  assert.equal(siglusSplitHighLevelGeometry(242, 16, 12, [7, 9]).shaderSlot, 'alternate');
  assert.equal(siglusSplitHighLevelGeometry(243, 16, 12, [7, 9]).shaderSlot, 'primary');
  const geom240 = siglusSplitHighLevelGeometry(240, 16, 12, [4, 6, 2, 0, 5, 1, 3]);
  assert.equal(geom240.byteCurveOption, 2);
  assert.equal(geom240.byteCurveInvert, false);
  assert.equal(geom240.revealCurveOption, 5);
  assert.equal(geom240.revealCurveInvert, true);
  const geom242 = siglusSplitHighLevelGeometry(242, 16, 12, [4, 6, 2, 3, 5, 1]);
  assert.equal(geom242.byteCurveOption, 4);
  assert.equal(geom242.byteCurveInvert, true);
  assert.equal(geom242.revealCurveOption, 2);
  assert.equal(geom242.revealCurveInvert, true);
  // Options affect each high-level type's raster.
  for (const type of [240, 241, 242, 243]) {
    assert.notDeepEqual(
      [...proceduralWipeMask(type, 16, 12, [0, 0, 2, 0, 4, 0, 0], 2).values],
      [...proceduralWipeMask(type, 16, 12, [7, 9, 8, 1, 6, 1, 3], 2).values],
      `option sensitivity ${type}`,
    );
  }
});

test('split curve F(opt,p) exact checkpoints, inversion, and progress alpha sweep', () => {
  const expected = {
    0: [1, 0.75, 0.5, 0.25, 0],
    2: [0, 0.9375, 0.625, 0.3125, 0],
    5: [0, 0.5, 1, 0.5, 0],
    9: [0, 0.2777777777777778, 0.5555555555555556, 0.8333333333333334, 0],
    10: [0, 0.25, 0.5, 0.75, 1],
  };
  const progress = [0, 0.25, 0.5, 0.75, 1];
  for (const [opt, values] of Object.entries(expected)) {
    progress.forEach((p, index) => {
      close(siglusSplitCurve(Number(opt), p), values[index], 1e-9, `split curve opt=${opt}`);
    });
  }
  // Byte inversion is `not al` on trunc(255*base); scalar inversion is 1-base.
  for (const opt of [0, 2, 5, 9, 10]) {
    for (const p of progress) {
      const base = siglusSplitCurve(opt, p);
      const byte = Math.trunc(255 * base);
      assert.equal(siglusSplitCurveByte(opt, p, false), Math.max(0, Math.min(255, byte)));
      assert.equal(siglusSplitCurveByte(opt, p, true), 255 - Math.max(0, Math.min(255, byte)));
      close(siglusSplitCurveScalar(opt, p, false), base);
      close(siglusSplitCurveScalar(opt, p, true), 1 - base);
    }
  }
  // Progress sweep on a high-level mask through the shared affine transfer.
  const mask = proceduralWipeMask(240, 16, 12, [4, 6, 2, 0, 5, 0, 0], 2);
  const front = [200, 100, 50, 255];
  const back = [0, 0, 0, 255];
  for (const p of progress) {
    const {slope, intercept} = siglusWipeSlopeIntercept(0, p);
    const alphaAtAnchor = siglusWipeMaskAlpha(mask.values[6 * 16 + 4], slope, intercept);
    assert.ok(alphaAtAnchor >= 0 && alphaAtAnchor <= 1);
    const pixel = siglusWipeBlendPixel(front, back, {
      progress01: p,
      maskByte: mask.values[6 * 16 + 4],
      softness: 0,
    });
    assert.equal(pixel[3], 255);
  }
  assert.deepEqual(siglusWipeBlendPixel(front, back, {progress01: 0}), [0, 0, 0, 255]);
  assert.deepEqual(siglusWipeBlendPixel(front, back, {progress01: 1}), [200, 100, 50, 255]);
});

// --- SCROLL 200 / 300 / 301 --------------------------------------------------------

test('scroll 200/300/301: direction options, layer flags, translation curves and masks', () => {
  assert.deepEqual(siglusScrollRevealAxis(200, 0), {axis: 'y', inverted: false});
  assert.deepEqual(siglusScrollRevealAxis(200, 1), {axis: 'y', inverted: true});
  assert.deepEqual(siglusScrollRevealAxis(200, 2), {axis: 'x', inverted: false});
  assert.deepEqual(siglusScrollRevealAxis(200, 3), {axis: 'x', inverted: true});
  assert.deepEqual(siglusScrollRevealAxis(300, 0), {axis: 'x', inverted: false});
  assert.deepEqual(siglusScrollRevealAxis(300, 2), {axis: 'y', inverted: false});
  // Type 200 native direction map (0 top/down, 1 bottom/up, 2 left/right, 3 right/left).
  const w = 8;
  const h = 8;
  const at200 = (dir, x, y) => proceduralWipeMask(200, w, h, [dir, 0]).values[y * w + x];
  assert.equal(at200(0, 4, 0), 255);
  assert.equal(at200(0, 4, 7), 0);
  assert.equal(at200(1, 4, 7), 255);
  assert.equal(at200(2, 0, 4), 255);
  assert.equal(at200(3, 7, 4), 255);
  assert.equal(proceduralWipeMask(200, w, h, [0, 0]).softness, 0);
  // Existing type-300/301 corpus polarity pins and sharp softness.
  const at = (type, opts, x, y = 4, mw = 8, mh = 8) =>
    proceduralWipeMask(type, mw, mh, opts).values[y * mw + x];
  assert.equal(at(300, [0, 0], 0), 255);
  assert.notDeepEqual(
    [...proceduralWipeMask(300, 8, 8, [0, 0]).values],
    [...proceduralWipeMask(300, 8, 8, [2, 0]).values],
  );
  assert.equal(at(301, [0, 300], 0), 255);
  assert.equal(at(301, [1, 300], 7), 255);
  assert.equal(proceduralWipeMask(300, 8, 8, [0, 0]).softness, 0);
  assert.equal(proceduralWipeMask(301, 8, 8, [0, 0]).softness, 0);

  // Wrapper 0x62a360 layer order: type 200 opt1==0 -> flag 1; type 300
  // always flag 0; type 301 flips at progress16 < 0x8000.
  assert.deepEqual(siglusScrollLayerOrder(200, 0, 0), {primary: 1, secondary: 0});
  assert.deepEqual(siglusScrollLayerOrder(200, 0, 2), {primary: 0, secondary: 1});
  assert.deepEqual(siglusScrollLayerOrder(300, 0x4000, 0), {primary: 0, secondary: 1});
  assert.deepEqual(siglusScrollLayerOrder(301, 0x7fff, 0), {primary: 1, secondary: 0});
  assert.deepEqual(siglusScrollLayerOrder(301, 0x8000, 0), {primary: 0, secondary: 1});

  // Helper 0x62b1b0 translation curves (signed 16.16 clamp [0,65536]).
  const size = {width: 16, height: 12};
  const ps = [0, 0.25, 0.5, 0.75, 1];
  const progress16 = ps.map((p) => Math.trunc(p * 65536));
  // Direction 0: incoming -H -> 0, outgoing 0 -> +H (content moves down).
  assert.deepEqual(
    progress16.map((p16) => siglusScrollTranslate(0, p16, size, true).y),
    [-12, -9, -6, -3, 0],
  );
  assert.deepEqual(
    progress16.map((p16) => siglusScrollTranslate(0, p16, size, false).y),
    [0, 3, 6, 9, 12],
  );
  // Direction 1: incoming +H -> 0, outgoing 0 -> -H (content moves up).
  assert.deepEqual(
    progress16.map((p16) => siglusScrollTranslate(1, p16, size, true).y),
    [12, 9, 6, 3, 0],
  );
  assert.deepEqual(
    progress16.map((p16) => siglusScrollTranslate(1, p16, size, false).y),
    [0, -3, -6, -9, -12],
  );
  // Directions 2/3 operate on X; out-of-range progress clamps at edges.
  assert.deepEqual(
    progress16.map((p16) => siglusScrollTranslate(2, p16, size, true).x),
    [-16, -12, -8, -4, 0],
  );
  assert.deepEqual(
    progress16.map((p16) => siglusScrollTranslate(3, p16, size, false).x),
    [0, -4, -8, -12, -16],
  );
  assert.deepEqual(siglusScrollTranslate(0, -999, size, true), {x: 0, y: -12});
  assert.deepEqual(siglusScrollTranslate(0, 0x20000, size, false), {x: 0, y: 12});
  // Progress alpha sweep for 200/300/301 masks.
  for (const [type, options] of [
    [200, [0, 0]],
    [300, [0, 0]],
    [301, [0, 300]],
  ]) {
    const mask = proceduralWipeMask(type, w, h, options);
    const byte = mask.values[3 * w + 3];
    for (const p of ps) {
      const {slope, intercept} = siglusWipeSlopeIntercept(mask.softness, p);
      const a = siglusWipeMaskAlpha(byte, slope, intercept);
      assert.ok(a >= 0 && a <= 1);
    }
  }
});

// --- WAVE 220 / 221 ----------------------------------------------------------------

test('wave 220/221 uniforms, axis/reverse options and low/high device masks', () => {
  const size = {width: 16, height: 12};
  const low220 = proceduralWipeMask(220, size.width, size.height, [0, 2, 0, 0, 99]);
  const low221 = proceduralWipeMask(221, size.width, size.height, [0, 2, 0, 0, 0]);
  assert.deepEqual([...low220.values], [...low221.values], 'low-device 220 -> 221 opt4=0');
  assert.notDeepEqual(
    [...proceduralWipeMask(220, 16, 12, [0, 2, 0, 0, 0]).values],
    [...proceduralWipeMask(220, 16, 12, [1, 2, 0, 0, 0]).values],
    'opt0 axis',
  );
  assert.deepEqual(
    [...proceduralWipeMask(221, 16, 12, [0, 0, 0, 0, 0]).values],
    [...proceduralWipeMask(221, 16, 12, [0, 1, 0, 0, 0]).values],
    'opt1 clamps to >= 1',
  );
  assert.notDeepEqual(
    [...proceduralWipeMask(221, 16, 12, [0, 2, 0, 0, 0]).values],
    [...proceduralWipeMask(221, 16, 12, [0, 2, 0, 0, 1]).values],
    '221 opt4 reverses',
  );
  // High-level device (>=2): type 220 keeps its own shader pair/geometry and
  // ignores option[4], while 221 uses the opt4 reverse clock/page flip.
  const high220 = proceduralWipeMask(220, size.width, size.height, [0, 2, 0, 0, 0], 2);
  const high221 = proceduralWipeMask(221, size.width, size.height, [0, 2, 0, 0, 0], 2);
  const high220Reverse = proceduralWipeMask(220, size.width, size.height, [0, 2, 0, 0, 1], 2);
  assert.notDeepEqual([...high220.values], [...high221.values], '220 high-level distortion');
  assert.deepEqual([...high220.values], [...high220Reverse.values], 'type 220 ignores opt4');
  assert.equal(high220.nativeDeviceLevel, 2);
  // opt2/opt3 shader constants affect the wave raster.
  assert.notDeepEqual(
    [...proceduralWipeMask(221, 16, 12, [0, 2, 0, 0, 0]).values],
    [...proceduralWipeMask(221, 16, 12, [0, 2, 4, 0, 0]).values],
  );
  assert.notDeepEqual(
    [...proceduralWipeMask(221, 16, 12, [0, 2, 0, 30, 0]).values],
    [...proceduralWipeMask(221, 16, 12, [0, 2, 0, 0, 0]).values],
  );
  // 0x62a200 uniform values (axis span / clamped opt1, opt2/opt3, p or 1-p).
  const params221 = siglusWaveWipeParams(221, 640, 360, [0, 3, 7, 9, 1]);
  assert.equal(params221.type, 221);
  assert.equal(params221.axisX, false);
  assert.equal(params221.waves, 3);
  assert.equal(params221.axisSpan, 360);
  assert.equal(params221.alongScale, 120);
  assert.equal(params221.const2, 7);
  assert.equal(params221.const3, 9);
  assert.equal(params221.reverseClock, true);
  assert.equal(params221.shaderPair, 'type221');
  assert.deepEqual([params221.layerPrimary, params221.layerSecondary], [1, 2]);
  assert.equal(params221.progress01(0.25), 0.75);
  const params220 = siglusWaveWipeParams(220, 640, 360, [1, 0, 7, 9, 1]);
  assert.equal(params220.type, 220);
  assert.equal(params220.axisX, true);
  assert.equal(params220.waves, 1);
  assert.equal(params220.axisSpan, 640);
  assert.equal(params220.alongScale, 640);
  assert.equal(params220.reverseClock, false);
  assert.equal(params220.shaderPair, 'type220');
  assert.deepEqual([params220.layerPrimary, params220.layerSecondary], [2, 1]);
  assert.equal(params220.progress01(0.25), 0.25);
  // Progress sweep through the wave mask transfer.
  const front = [200, 100, 50, 255];
  const back = [0, 0, 0, 255];
  const waveMask = proceduralWipeMask(221, 16, 12, [0, 2, 0, 0, 0]);
  for (const p of [0, 0.25, 0.5, 0.75, 1]) {
    const byte = waveMask.values[6 * 16 + 8];
    const {slope, intercept} = siglusWipeSlopeIntercept(waveMask.softness, p);
    const a = siglusWipeMaskAlpha(byte, slope, intercept);
    assert.ok(a >= 0 && a <= 1);
    const pixel = siglusWipeBlendPixel(front, back, {
      progress01: p,
      maskByte: byte,
      softness: waveMask.softness,
    });
    assert.equal(pixel[3], 255);
  }
});

// --- Live display-webgl-wipes option forwarding & lifecycle ------------------------

class MiniGl {
  constructor() {
    this.uniforms = {};
    this.draws = {};
    this.nextId = 1;
    this.boundTextures = {};
    this.activeUnit = 0;
    this.texImages = new Map();
    this.deleteCalls = 0;
  }
  createProgram() {
    return {id: this.nextId++};
  }
  createShader(type) {
    return {id: this.nextId++, type};
  }
  shaderSource(shader, source) {
    shader.source = source;
  }
  compileShader() {}
  getShaderParameter() {
    return true;
  }
  getShaderInfoLog() {
    return '';
  }
  attachShader() {}
  linkProgram() {}
  getProgramParameter() {
    return true;
  }
  getProgramInfoLog() {
    return '';
  }
  deleteProgram() {
    this.deleteCalls++;
  }
  deleteShader() {
    this.deleteCalls++;
  }
  createVertexArray() {
    return {id: this.nextId++};
  }
  bindVertexArray() {}
  deleteVertexArray() {
    this.deleteCalls++;
  }
  createBuffer() {
    return {id: this.nextId++};
  }
  bindBuffer() {}
  bufferData() {}
  enableVertexAttribArray() {}
  vertexAttribPointer() {}
  deleteBuffer() {
    this.deleteCalls++;
  }
  createTexture() {
    return {id: this.nextId++};
  }
  bindTexture(_target, texture) {
    this.boundTextures[this.activeUnit] = texture;
  }
  activeTexture(unit) {
    this.activeUnit = unit;
  }
  pixelStorei() {}
  texParameteri() {}
  texImage2D(_target, _level, _internal, _w, _h, _border, _format, _type, pixels) {
    this.texImages.set(this.boundTextures[this.activeUnit], pixels);
  }
  deleteTexture() {
    this.deleteCalls++;
  }
  createFramebuffer() {
    return {id: this.nextId++};
  }
  bindFramebuffer() {}
  framebufferTexture2D() {}
  checkFramebufferStatus() {
    return 0x8cd5;
  }
  deleteFramebuffer() {
    this.deleteCalls++;
  }
  viewport() {}
  disable() {}
  clearColor() {}
  clear() {}
  isContextLost() {
    return false;
  }
  useProgram() {}
  getUniformLocation(_program, name) {
    return {name};
  }
  uniform1i(location, value) {
    this.uniforms[location.name] = value;
  }
  uniform1f(location, value) {
    this.uniforms[location.name] = value;
  }
  uniform2f(location, x, y) {
    this.uniforms[location.name] = [x, y];
  }
  drawElements() {
    this.draws = {uniforms: {...this.uniforms}, textures: {...this.boundTextures}};
  }
}
for (const [key, value] of Object.entries({
  TEXTURE_2D: 0x0de1,
  TEXTURE0: 0x84c0,
  TEXTURE_MIN_FILTER: 0x2801,
  TEXTURE_MAG_FILTER: 0x2800,
  TEXTURE_WRAP_S: 0x2802,
  TEXTURE_WRAP_T: 0x2803,
  NEAREST: 0x2600,
  LINEAR: 0x2601,
  CLAMP_TO_EDGE: 0x812f,
  RGBA: 0x1908,
  RGBA8: 0x8058,
  UNSIGNED_BYTE: 0x1401,
  ARRAY_BUFFER: 0x8892,
  ELEMENT_ARRAY_BUFFER: 0x8893,
  STATIC_DRAW: 0x88e4,
  FLOAT: 0x1406,
  FRAMEBUFFER: 0x8d40,
  FRAMEBUFFER_COMPLETE: 0x8cd5,
  COLOR_ATTACHMENT0: 0x8ce0,
  COLOR_BUFFER_BIT: 0x4000,
  SCISSOR_TEST: 0x0c11,
  BLEND: 0x0be2,
  CULL_FACE: 0x0b44,
  DEPTH_TEST: 0x0b71,
  TRIANGLES: 0x0004,
  VERTEX_SHADER: 0x8b31,
  FRAGMENT_SHADER: 0x8b30,
  COMPILE_STATUS: 0x8b81,
  LINK_STATUS: 0x8b82,
  UNPACK_FLIP_Y_WEBGL: 0x9240,
  UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
  UNPACK_ALIGNMENT: 0x0cf5,
})) {
  MiniGl.prototype[key] = value;
}

function texRef(gl, width = 16, height = 12) {
  return {texture: gl.createTexture(), width, height};
}

test('live source forwarding keeps native mask metadata/options and resolves high-level device masks', () => {
  // A procedural mask object (as cached by command-router) retains its native
  // wipe type/options through the stage-spec bridge.
  const nativeMask = proceduralWipeMask(230, 16, 12, [3, 1]);
  assert.equal(nativeMask.nativeType, 230);
  assert.deepEqual([...nativeMask.nativeOptions], [3, 1]);
  const nativeSource = siglusWebGlWipeSourceForStageSpec(nativeMask);
  assert.equal(nativeSource.kind, 'procedural');
  assert.equal(nativeSource.wipeType, 230);
  assert.deepEqual([...nativeSource.options], [3, 1]);
  assert.deepEqual(
    [...siglusWipeResolveMask(nativeSource, 16, 12).values],
    [...nativeMask.values],
    'live native source resolves the same native raster/options',
  );
  // Hand-built/G00 custom masks still use the mask source verbatim.
  const custom = {softness: 0.25, width: 2, height: 2, values: new Uint8Array([0, 85, 170, 255])};
  const customSource = siglusWebGlWipeSourceForStageSpec(custom);
  assert.equal(customSource.kind, 'mask');
  assert.equal(siglusWebGlWipeSourceForStageSpec(null).kind, 'crossfade');
  assert.equal(
    siglusWebGlWipeSourceForStageSpec({softness: 0, quadrant: 1, reverse: true}).kind,
    'fan',
  );
  assert.equal(siglusMaskWipeSource(custom).kind, 'mask');

  // Device-level forwarding reaches the resolver and keeps cache keys apart.
  const lowSource = siglusWipeSourceForNativeType(240, [7, 9]);
  const highSource = siglusWipeSourceForNativeType(240, [7, 9], undefined, 2);
  assert.equal(lowSource.kind, 'procedural');
  assert.equal(lowSource.deviceLevel, undefined);
  assert.equal(highSource.kind, 'procedural');
  assert.equal(highSource.deviceLevel, 2);
  const lowResolved = siglusWipeResolveMask(lowSource, 16, 12);
  const highResolved = siglusWipeResolveMask(highSource, 16, 12);
  assert.notDeepEqual([...lowResolved.values], [...highResolved.values]);
  assert.deepEqual(
    [...highResolved.values],
    [...proceduralWipeMask(240, 16, 12, [7, 9], 2).values],
  );
  // Every corpus type resolves cleanly through the live preflight path.
  for (const type of SIGLUS_WIPE_CORPUS_TYPES) {
    const source = siglusWipeSourceForNativeType(type, [8, 1, 0, 0, 0]);
    if (type === 900 || type === 901) {
      assert.equal(source.kind, 'procedural');
      assert.equal(siglusWipeResolveMask(source, 32, 24), undefined);
    } else if (type === 0) {
      assert.equal(source.kind, 'crossfade');
    } else if (type === 1) {
      assert.equal(source.kind, 'instant');
    } else if (type === 60) {
      assert.equal(source.kind, 'fan');
      assert.ok(siglusWipeResolveMask(source, 32, 24));
    } else {
      assert.equal(source.kind, 'procedural');
      assert.ok(siglusWipeResolveMask(source, 32, 24)?.values.length === 32 * 24);
    }
  }
  assert.equal(SIGLUS_WIPE_CONSTANTS.progressScale16, 65536);
  assert.equal(SIGLUS_WIPE_NATIVE_CONSTANTS.splitCurveMaxOption, 10);
});

test('live presenter forwards native source/options through speedMode/startTime curves and mask cache', () => {
  const gl = new MiniGl();
  const presenter = new SiglusWebGl2WipePresenter(gl);
  const front = texRef(gl, 800, 600);
  const back = texRef(gl, 800, 600);
  const stageSpec = proceduralWipeMask(231, 16, 12, [3, 1]);
  const source = siglusWebGlWipeSourceForStageSpec(stageSpec);
  assert.equal(source.kind, 'procedural');
  // Speed mode 1 quadratic-in with startTime seed 100: elapsed=200 at T0+100
  // -> (200/400)^2 = 0.25.
  const clock = {started: T0, duration: 400, speedMode: 1, startTime: 100};
  const mid = presenter.presentFrame({
    now: T0 + 100,
    clock,
    source,
    front,
    back,
    width: 800,
    height: 600,
  });
  assert.equal(mid.mode, 'mask');
  close(mid.progress01, 0.25, 1e-12);
  assert.equal(gl.draws.uniforms.uMode, 1, 'procedural native mask uses mask mode');
  close(gl.draws.uniforms.uProgress, 0.25, 1e-12);
  assert.equal(mid.finished, false);
  // Speed mode 2 quadratic-out: elapsed 200 -> 1 - (200-400)^2/400^2 = 0.75.
  const mid2 = presenter.presentFrame({
    now: T0 + 100,
    clock: {...clock, speedMode: 2},
    source,
    front,
    back,
    width: 800,
    height: 600,
  });
  close(mid2.progress01, 0.75, 1e-12);
  close(gl.draws.uniforms.uProgress, 0.75, 1e-12);
  // Start boundary at startTime >= duration is already finished (0x630ff1).
  const startAtEnd = siglusWipeStateAt(
    {started: T0, duration: 400, speedMode: 0, startTime: 400},
    T0,
  );
  assert.equal(startAtEnd.finished, true);
  const end = presenter.presentFrame({
    now: T0 + 300,
    clock: {started: T0, duration: 400, speedMode: 1, startTime: 100},
    source,
    front,
    back,
    width: 800,
    height: 600,
  });
  close(end.progress01, 1, 1e-12);
  assert.equal(end.finished, true);
  assert.equal(siglusWipeNeedsContinuousFrames(clock, T0 + 299), true);
  assert.equal(siglusWipeNeedsContinuousFrames(clock, T0 + 300), false);
  // High-level vs low-level 240 masks upload as separate cache entries.
  const uploadsBefore = presenter.stats.maskUploads;
  const low = presenter.prepareWipeMask(siglusWipeSourceForNativeType(240, [7, 9]), 16, 12);
  const high = presenter.prepareWipeMask(
    siglusWipeSourceForNativeType(240, [7, 9], undefined, 2),
    16,
    12,
  );
  assert.ok(low && high);
  assert.notEqual(low.ref.texture, high.ref.texture);
  assert.equal(presenter.stats.maskUploads, uploadsBefore + 2);
  assert.notDeepEqual(
    [...gl.texImages.get(low.ref.texture)],
    [...gl.texImages.get(high.ref.texture)],
  );
  presenter.dispose();
});

test('live start boundaries, finish/abort settlement and cancellation cleanup', () => {
  const baseState = {
    webglPresenter: {},
    webglDisposed: false,
    webglFailed: false,
    width: 800,
    height: 600,
  };
  assert.equal(
    siglusStartWebGlWipe(baseState, {
      objects: [],
      duration: 0,
      source: {kind: 'crossfade'},
    }),
    undefined,
    'zero duration stays on steady present',
  );
  assert.equal(
    siglusStartWebGlWipe(baseState, {
      objects: [],
      duration: 400,
      startTime: 400,
      source: {kind: 'crossfade'},
    }),
    undefined,
    'startTime at duration does not open a session',
  );
  assert.equal(
    siglusStartWebGlWipe(baseState, {
      objects: [],
      duration: 400,
      startTime: 401,
      source: {kind: 'crossfade'},
    }),
    undefined,
  );
  assert.equal(
    siglusStartWebGlWipe(baseState, {
      objects: [],
      duration: 400,
      source: {kind: 'instant'},
    }),
    undefined,
    'instant source never opens a session',
  );
  assert.equal(
    siglusStartWebGlWipe(
      {...baseState, webglPresenter: undefined},
      {
        objects: [],
        duration: 400,
        source: {kind: 'crossfade'},
      },
    ),
    undefined,
  );

  let settled = 0;
  let removed = 0;
  const state = {webglWipe: undefined, webglDisposed: false};
  const session = {
    pair: {},
    source: {kind: 'procedural', wipeType: 230, options: [3, 1]},
    clock: {started: T0, duration: 400, speedMode: 1, startTime: 0},
    incomingObjects: [],
    promise: Promise.resolve(),
    resolve: () => {
      settled++;
    },
    abortSignal: {
      removeEventListener(type, listener) {
        assert.equal(type, 'abort');
        assert.equal(listener, session.onAbort);
        removed++;
      },
    },
    onAbort: () => {},
  };
  state.webglWipe = session;
  assert.equal(siglusWebGlWipeActive(state), true);
  assert.equal(siglusFinishWebGlWipe(state), true, 'finishWipe settles active session');
  assert.equal(state.webglWipe, undefined);
  assert.equal(settled, 1);
  assert.equal(removed, 1, 'abort listener detached once');
  assert.equal(siglusWebGlWipeActive(state), false);
  assert.equal(siglusFinishWebGlWipe(state), false, 'second finish is a no-op');
  assert.equal(settled, 1, 'promise resolves exactly once');
});
