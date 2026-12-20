import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {proceduralWipeMask, wipeSoftness, wipeSoftnessTable} from '../dist/engines/siglus/wipe.js';
import {
  SIGLUS_WIPE_CONSTANTS,
  SIGLUS_WIPE_FRAGMENT_SHADER_SOURCE,
  SIGLUS_WIPE_NATIVE_MODES,
  SIGLUS_WIPE_PROCEDURAL_TYPES,
  SIGLUS_WIPE_VA,
  evaluateSiglusNativeQuakeFrame,
  siglusMaskWipeSource,
  siglusQuakeProjectStagePoint,
  siglusQuakeSampleUv,
  siglusQuakeSpecExpiredAt,
  siglusWipeBlendPixel,
  siglusWipeMaskAlpha,
  siglusWipeMaskRgbaBytes,
  siglusWipeQuakeUvUniforms,
  siglusWipeResolveMask,
  siglusWipeSlopeIntercept,
  siglusWipeSoftnessSlope,
  siglusWipeSourceForNativeType,
} from '../dist/engines/siglus/webgl/wipes.js';
import {
  SIGLUS_BLEND_GL_STATES,
  SIGLUS_FRAGMENT_SHADER_SOURCE,
  SIGLUS_MONO_WEIGHTS,
  SIGLUS_SHADER_SOURCE_VA,
  SIGLUS_SHADER_UNIFORMS,
  SIGLUS_VERTEX_SHADER_SOURCE,
  siglusBlendCoveragePixel,
  siglusBlendPixel,
  siglusComposeShaderEffectBytes,
  siglusFloatToByte,
  siglusMaskFactorFloat,
  siglusMrbdFloat,
  siglusRgbTintFloat,
  siglusShadePixel,
  siglusShaderConstants,
  siglusToneCurveFloat,
  siglusToneCurveIndex,
  siglusUnpremultiplyPixel,
  siglusVertexColorFloat,
} from '../dist/engines/siglus/webgl/shaders.js';
import {
  siglusWebGlLiveQuakeUniforms,
  siglusResolveWebGlLiveQuakes,
} from '../dist/engines/siglus/display-webgl.js';
import {evaluateSiglusQuakeFrame} from '../dist/engines/siglus/webgl/frame-clock.js';

/**
 * Wave 3 audit: native shutter/stretch wipe geometry (210..215),
 * D3D9 shader math parity (all colour-op stages, straight-alpha edge
 * handling, blend modes, tone curve + mask), and native quake mode
 * coverage/end-time clamping. Every non-trivial expectation cites the
 * anemoi 1.1.141.3 VA verified with llvm-objdump in the comments.
 */
const EXE_SHA = '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28';
const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const optional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);

function openAnemoi() {
  const bytes = fs.readFileSync(exe);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), EXE_SHA);
  const image = PeImage.parse(bytes);
  assert.equal(image.imageBase, 0x400000n);
  const offset = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
  const body = (va, n) => [...bytes.subarray(offset(va, n), offset(va, n) + n)];
  const u32 = (va) => bytes.readUInt32LE(offset(va, 4));
  return {body, u32};
}

// --- Native PE pins ---------------------------------------------------------------

test(
  'PE pins: shutter 210..215 handlers, option jumps, wave params and quake gates',
  {skip: optional},
  () => {
    const {body, u32} = openAnemoi();
    // SIGLUS_WIPE_VA pins the disassembled native anchors.
    assert.equal(SIGLUS_WIPE_VA.rendererDispatch, 0x628c40);
    assert.equal(SIGLUS_WIPE_VA.type210Shutter, 0x62b5f0);
    assert.equal(SIGLUS_WIPE_VA.shutterGeometry, 0x62b730);
    assert.equal(SIGLUS_WIPE_VA.shutterAnchor, 0x62bac0);
    assert.equal(SIGLUS_WIPE_VA.shutterAnchorJump, 0x62bd78);
    assert.equal(SIGLUS_WIPE_VA.shutterAlphaLerp, 0x62dab0);
    assert.equal(SIGLUS_WIPE_VA.shutterVertexBuilder, 0x62bdb0);
    assert.equal(SIGLUS_WIPE_VA.shutterUvModeJump, 0x62c510);
    assert.equal(SIGLUS_WIPE_VA.waveParams, 0x62a200);
    // 0x62b5f0 prologue and the 0x62b714 type jump table for 210..215:
    // 210/213 -> 0x62b63c, 211/214 -> 0x62b611, 212 -> 0x62b61b,
    // 215 -> 0x62b6f3.
    assert.deepEqual(body(0x62b5f0, 6), [85, 139, 236, 83, 139, 217]);
    assert.deepEqual(
      [0, 1, 2, 3, 4, 5].map((i) => u32(0x62b714 + i * 4)),
      [0x62b63c, 0x62b611, 0x62b61b, 0x62b63c, 0x62b611, 0x62b6f3],
    );
    // 0x62bac0 12-mode anchor jump table (modes 0..11).
    assert.deepEqual(
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((i) => u32(0x62bd78 + i * 4)),
      [
        0x62bb73, 0x62bd07, 0x62bb9c, 0x62bbb0, 0x62bbc4, 0x62bbe7, 0x62bc29, 0x62bc15, 0x62bc5c,
        0x62bd09, 0x62bc6d, 0x62bc81,
      ],
    );
    // 0x62bdb0 12-mode UV-crop jump table (modes 0..11).
    assert.deepEqual(
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((i) => u32(0x62c510 + i * 4)),
      [
        0x62c36b, 0x62c388, 0x62c393, 0x62c3a2, 0x62c3b1, 0x62c3c0, 0x62c3f4, 0x62c38b, 0x62c3a5,
        0x62c422, 0x62c42a, 0x62c436,
      ],
    );
    // Wave helper 0x62a200 and quake calc 0x60a3a0 gates:
    // finite total `sub eax, ecx; jns 0x60ab51` at 0x60a3f4;
    // end leaf `sub eax, ebx; jns 0x60ab51` at 0x60a9b3;
    // zoom decay `mov eax,[esi+0xe0]` 0x60a961, `addsd xmm0,xmm6;
    // cvttsd2si eax,xmm0` at 0x60a980.
    assert.deepEqual(body(0x62a200, 3), [85, 139, 236]);
    assert.deepEqual(body(0x60a3f4, 8), [43, 193, 15, 137, 85, 7, 0, 0]);
    assert.deepEqual(body(0x60a9b3, 9), [139, 199, 43, 195, 15, 137, 148, 1, 0]);
    assert.deepEqual(body(0x60a961, 6), [139, 134, 224, 0, 0, 0]);
    assert.deepEqual(body(0x60a980, 8), [242, 15, 88, 198, 242, 15, 44, 192]);
  },
);

// --- Shutter masks 210..215 --------------------------------------------------------

test('shutter modes 210..215 are native procedural GPU types with sharp masks', () => {
  for (const type of [210, 211, 212, 213, 214, 215]) {
    assert.ok(SIGLUS_WIPE_PROCEDURAL_TYPES.includes(type), `type ${type} in procedural list`);
    assert.ok(SIGLUS_WIPE_NATIVE_MODES.shutter.includes(type), `type ${type} in shutter mode`);
    const source = siglusWipeSourceForNativeType(type, [0, 0, 0, 0, 0]);
    assert.equal(source.kind, 'procedural');
    assert.equal(source.wipeType, type);
    const mask = proceduralWipeMask(type, 17, 11, [0, 0, 0, 0, 0]);
    assert.ok(mask, `mask ${type}`);
    assert.equal(mask.width, 17);
    assert.equal(mask.height, 11);
    assert.equal(mask.values.length, 17 * 11);
    assert.equal(mask.softness, 0, `shutter ${type} is not routed through 0x629540 softness`);
    assert.ok(mask.values.every((v) => Number.isInteger(v) && v >= 0 && v <= 255));
    // All 12 native option[0] geometry modes resolve to a full-size raster.
    for (let mode = 0; mode < 12; mode++) {
      const modeMask = proceduralWipeMask(type, 13, 9, [mode, 0, 4, 5, 0]);
      assert.ok(modeMask, `type ${type} mode ${mode}`);
      assert.equal(modeMask.values.length, 13 * 9);
    }
  }
  assert.deepEqual([...SIGLUS_WIPE_NATIVE_MODES.shutter], [210, 211, 212, 213, 214, 215]);
});

test('shutter mask geometry: anchor modes, direction polarity and boundary monotonicity', () => {
  const maskAt = (mask, x, y) => mask.values[y * mask.width + x];
  const alphaAt = (mask, progress, x, y, softness = mask.softness) => {
    const {slope, intercept} = siglusWipeSlopeIntercept(softness, progress);
    return siglusWipeMaskAlpha(maskAt(mask, x, y), slope, intercept);
  };
  const expandTypes = [210, 212, 213];
  const contractTypes = [211, 214];
  const w = 32;
  const h = 24;
  for (const type of [...expandTypes, ...contractTypes]) {
    const expand = expandTypes.includes(type);
    // Mode 0: centre anchor, symmetric across both axes.
    const centre = proceduralWipeMask(type, w, h, [0, 0, 0, 0, 0]);
    const c = maskAt(centre, 16, 12);
    const corner = maskAt(centre, 0, 0);
    assert.ok(expand ? c > corner : c < corner, `type ${type} centre polarity`);
    assert.equal(maskAt(centre, 0, 0), maskAt(centre, w - 1, 0));
    assert.equal(maskAt(centre, 0, 0), maskAt(centre, 0, h - 1));
    // Mode 1 (top-left) vs mode 2 (top-right): directional anchor handling.
    const tl = proceduralWipeMask(type, w, h, [1, 0, 0, 0, 0]);
    const tr = proceduralWipeMask(type, w, h, [2, 0, 0, 0, 0]);
    assert.equal(
      expand ? maskAt(tl, 0, 0) > maskAt(tr, 0, 0) : maskAt(tl, 0, 0) < maskAt(tr, 0, 0),
      true,
    );
    assert.equal(maskAt(tl, 0, 0), expand ? 255 : 0);
    assert.equal(maskAt(tl, w - 1, h - 1), expand ? 0 : 255);
    // Single-axis modes: 5/7/8 vary only in Y; 6/9/10 vary only in X.
    for (const mode of [5, 7, 8]) {
      const m = proceduralWipeMask(type, w, h, [mode, 0, 0, 0, 0]);
      assert.equal(maskAt(m, 0, 0), maskAt(m, w - 1, 0), `type ${type} mode ${mode} X invariant`);
      assert.notEqual(
        maskAt(m, 0, 0),
        maskAt(m, 0, Math.floor(h / 2)),
        `type ${type} mode ${mode} Y varies`,
      );
    }
    for (const mode of [6, 9, 10]) {
      const m = proceduralWipeMask(type, w, h, [mode, 0, 0, 0, 0]);
      assert.equal(maskAt(m, 0, 0), maskAt(m, 0, h - 1), `type ${type} mode ${mode} Y invariant`);
      assert.notEqual(
        maskAt(m, 0, 0),
        maskAt(m, Math.floor(w / 2), 0),
        `type ${type} mode ${mode} X varies`,
      );
    }
    // Mode 11 uses opt2/opt3 as the clamped custom anchor (0x62bc81).
    const custom = proceduralWipeMask(type, w, h, [11, 0, 4, 20, 0]);
    const customAnchor = 4 + 20 * w;
    assert.equal(
      custom.values[customAnchor],
      expand ? 255 : 0,
      `type ${type} custom anchor at (4,20)`,
    );
    assert.notDeepEqual([...custom.values], [...centre.values]);
    // Boundary monotonicity at t=0 / 0.5 / 1 on the mode-1 diagonal: the
    // sharp threshold reveals the near-anchor sample first for expand
    // types and the far corner first for contract types.
    const diag = proceduralWipeMask(type, w, h, [1, 0, 0, 0, 0]);
    const near = [0, 0];
    const far = [w - 1, h - 1];
    assert.equal(alphaAt(diag, 0, ...near), 0, `type ${type} t=0 hidden`);
    assert.equal(alphaAt(diag, 0, ...far), 0, `type ${type} t=0 hidden`);
    assert.equal(alphaAt(diag, 1, ...near), 1, `type ${type} t=1 revealed`);
    assert.equal(alphaAt(diag, 1, ...far), 1, `type ${type} t=1 revealed`);
    const halfNear = alphaAt(diag, 0.5, ...near);
    const halfFar = alphaAt(diag, 0.5, ...far);
    assert.equal(expand ? halfNear === 1 && halfFar === 0 : halfNear === 0 && halfFar === 1, true);
    // Every mask is a monotonic ramp along the diagonal (no holes).
    for (let step = 1; step < 32; step++) {
      const x = Math.floor((step * (w - 1)) / 31);
      const y = Math.floor((step * (h - 1)) / 31);
      const prevX = Math.floor(((step - 1) * (w - 1)) / 31);
      const prevY = Math.floor(((step - 1) * (h - 1)) / 31);
      const cur = maskAt(diag, x, y);
      const prev = maskAt(diag, prevX, prevY);
      assert.ok(expand ? cur <= prev : cur >= prev, `type ${type} diagonal monotonic`);
    }
  }
  // Type 212 uses its own monotonic pulse curve (native UV factor
  // triangle 1 -> 0 -> 1 at 0x62c1fd): same boundary ordering, distinct
  // value distribution from linear 210.
  assert.notDeepEqual(
    [...proceduralWipeMask(210, w, h, [0, 0, 0, 0, 0]).values],
    [...proceduralWipeMask(212, w, h, [0, 0, 0, 0, 0]).values],
  );
  const allShutters = [210, 211, 212, 213, 214, 215].map((type) =>
    proceduralWipeMask(type, w, h, [0, 0, 0, 0, 0]).values.join(','),
  );
  assert.equal(new Set(allShutters).size, 6, 'each shutter variant has distinct mask geometry');
});

test('shutter type 215: option[1] rect expand/contract and option[2..5] sub-rect', () => {
  const w = 32;
  const h = 24;
  const maskAt = (m, x, y) => m.values[y * m.width + x];
  const expand = proceduralWipeMask(215, w, h, [0, 0, 5, 4, 20, 18]);
  assert.equal(expand.softness, 0);
  // Inside the option[2..5] rect the mask is fully revealed; outside it
  // decreases linearly to the stage edge (0x62bf99..0x62c016 expands the
  // clamped rect to the full stage as progress goes 0 -> 1).
  assert.equal(maskAt(expand, 5, 4), 255);
  assert.equal(maskAt(expand, 20, 18), 255);
  assert.equal(maskAt(expand, 12, 10), 255);
  assert.ok(maskAt(expand, 3, 10) < 255 && maskAt(expand, 3, 10) > maskAt(expand, 0, 10));
  assert.ok(maskAt(expand, 25, 10) < 255 && maskAt(expand, 25, 10) > maskAt(expand, 31, 10));
  // Contract mode (opt1=1, 0x62c040..0x62c0d8) reveals from the edges
  // inward: inside the rect stays hidden, the corner reveals first.
  const contract = proceduralWipeMask(215, w, h, [0, 1, 5, 4, 20, 18]);
  assert.equal(maskAt(contract, 12, 10), 0);
  assert.equal(maskAt(contract, 0, 0), 255);
  assert.equal(maskAt(contract, 31, 23), 255);
  assert.ok(maskAt(contract, 3, 10) < maskAt(contract, 0, 10));
  assert.ok(maskAt(contract, 25, 10) < maskAt(contract, 31, 10));
  // Degree-2+ geometry leaves the static full-stage rect (xmm4=1 path
  // 0x62c0da): uniform 255 mask.
  const full = proceduralWipeMask(215, w, h, [0, 2, 5, 4, 20, 18]);
  assert.ok(full.values.every((v) => v === 255));
  // Degenerate rect coordinates are sorted with the native 1px fallback
  // (0x62bf11..0x62bf69).
  const swapped = proceduralWipeMask(215, w, h, [0, 0, 20, 18, 5, 4]);
  assert.deepEqual([...swapped.values], [...expand.values]);
  const degenerate = proceduralWipeMask(215, w, h, [0, 0, 7, 7, 7, 7]);
  assert.equal(maskAt(degenerate, 7, 7), 255);
  assert.equal(maskAt(degenerate, 8, 8), 255);
});

test('shutter CPU and GPU masks are byte-identical across representative options', () => {
  const cases = [
    [210, [0, 0, 0, 0, 0]],
    [210, [4, 0, 0, 0, 0]],
    [211, [3, 0, 0, 0, 0]],
    [212, [2, 0, 0, 0, 0]],
    [213, [9, 0, 0, 0, 0]],
    [214, [11, 0, 7, 9, 0]],
    [214, [0, 0, 0, 0, 0]],
    [215, [0, 0, 5, 4, 20, 18]],
    [215, [0, 1, 5, 4, 20, 18]],
  ];
  for (const [type, options] of cases) {
    const source = siglusWipeSourceForNativeType(type, options);
    assert.equal(source.kind, 'procedural');
    const resolved = siglusWipeResolveMask(source, 19, 13);
    const cpu = proceduralWipeMask(type, 19, 13, options);
    assert.ok(resolved);
    assert.deepEqual([...resolved.values], [...cpu.values], `type ${type} GPU bytes`);
    assert.equal(resolved.softness, 0);
    assert.deepEqual([...siglusWipeMaskRgbaBytes(resolved.values)].slice(0, 4), [
      0,
      0,
      0,
      cpu.values[0],
    ]);
  }
  // The wipe shader evaluates the same affine mask transfer the CPU
  // oracle applies, and the CPU composite uses byte-domain slope/intercept.
  const shader = SIGLUS_WIPE_FRAGMENT_SHADER_SOURCE;
  assert.ok(shader.includes('float fa = a * front.a;'));
  assert.ok(shader.includes('clamp(uSlope * m + uIntercept, 0.0, 1.0)'));
  const front = [200, 100, 50, 255];
  const back = [0, 0, 0, 255];
  for (const type of [210, 211, 212, 213, 214, 215]) {
    const mask = proceduralWipeMask(type, 16, 12, [1, 0, 5, 4, 11, 9]);
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      assert.deepEqual(
        siglusWipeBlendPixel(front, back, {progress01: t}),
        [Math.round(200 * t), Math.round(100 * t), Math.round(50 * t), 255],
        `type ${type} crossfade boundary t=${t}`,
      );
      const byte = mask.values[5 * 16 + 7];
      const {slope, intercept} = siglusWipeSlopeIntercept(mask.softness, t);
      const shaderAlpha = Math.max(0, Math.min(1, slope * (byte / 255) + intercept));
      assert.ok(Math.abs(shaderAlpha - siglusWipeMaskAlpha(byte, slope, intercept)) < 1e-12);
    }
  }
  // CPU/GPU source builder preserves the native downgrade contracts
  // (0x6b35c410: 220->221, 240/241/242/243->214) and wave option mapping.
  assert.deepEqual(
    [...proceduralWipeMask(220, 16, 12, [0, 2, 0, 0, 99]).values],
    [...proceduralWipeMask(221, 16, 12, [0, 2, 0, 0, 0]).values],
  );
  assert.notDeepEqual(
    [...proceduralWipeMask(220, 16, 12, [0, 2, 0, 0, 0]).values],
    [...proceduralWipeMask(220, 16, 12, [1, 2, 0, 0, 0]).values],
    'wave opt0 selects the phase axis (0x62a200)',
  );
  assert.deepEqual(
    [...proceduralWipeMask(221, 16, 12, [0, 1, 0, 0, 0]).values],
    [...proceduralWipeMask(221, 16, 12, [0, 0, 0, 0, 0]).values],
    'wave opt1 clamps < 1 to 1 (0x62a2f0)',
  );
  assert.notDeepEqual(
    [...proceduralWipeMask(221, 16, 12, [0, 2, 0, 0, 0]).values],
    [...proceduralWipeMask(221, 16, 12, [0, 2, 0, 0, 1]).values],
    'type 221 opt4 reverses the progress clock (0x62a25e)',
  );
  assert.deepEqual(
    [...proceduralWipeMask(240, 16, 12, [7, 9]).values],
    [...proceduralWipeMask(214, 16, 12, [11, 0, 7, 9]).values],
  );
  assert.deepEqual(
    [...proceduralWipeMask(242, 16, 12, [7, 9]).values],
    [...proceduralWipeMask(214, 16, 12, [0, 0]).values],
  );
});

// --- D3D9 shader math parity -------------------------------------------------------

const ZERO_COLOR = {
  mono: 0,
  reverse: 0,
  bright: 0,
  dark: 0,
  colorR: 0,
  colorG: 0,
  colorB: 0,
  colorRate: 0,
  addR: 0,
  addG: 0,
  addB: 0,
};

function refToneCurve(color, curve) {
  const w = SIGLUS_MONO_WEIGHTS;
  const lum = w[0] * color[0] + w[1] * color[1] + w[2] * color[2];
  const mono = Math.max(0, Math.min(1, curve.monochrome));
  const rgb = [0, 1, 2].map((ch) => {
    const mixed = color[ch] + (lum - color[ch]) * mono;
    const index = Math.max(0, Math.min(255, Math.floor(mixed * 255 + 0.5)));
    return curve.channels[ch][index] / 255;
  });
  return [rgb[0], rgb[1], rgb[2], color[3]];
}

function refShadePixel({
  texel,
  color,
  vertexRgb = [1, 1, 1],
  vertexColorRate = 1,
  alphaByte = 255,
  toneCurve,
  maskTexel,
  alphaRefByte = 1,
}) {
  const byte = (v) => ((Math.trunc(v) % 256) + 256) % 256;
  const texelF = texel.map((v) => v / 255);
  const org = [
    texelF[0] * vertexRgb[0] * vertexColorRate,
    texelF[1] * vertexRgb[1] * vertexColorRate,
    texelF[2] * vertexRgb[2] * vertexColorRate,
    texelF[3],
  ];
  const c0 = [color.mono, color.reverse, color.bright, color.dark].map((v) => byte(v ?? 0) / 255);
  const c1 = [color.colorR, color.colorG, color.colorB, color.colorRate].map(
    (v) => byte(v ?? 0) / 255,
  );
  const c2 = [color.addR, color.addG, color.addB].map((v) => byte(v ?? 0) / 255);
  const w = SIGLUS_MONO_WEIGHTS;
  // Stage A (0xa83fa0): reverse lerp, mono dot of ORIGINAL org, +bright, -dark.
  const monoY = w[0] * org[0] + w[1] * org[1] + w[2] * org[2];
  let rgb = [0, 1, 2].map((ch) => {
    const reverse = 1 - org[ch];
    const afterReverse = org[ch] + (reverse - org[ch]) * c0[1];
    const afterMono = afterReverse + (monoY - afterReverse) * c0[0];
    return afterMono + c0[2] - c0[3];
  });
  // Stage B (0xa840c0): lerp toward g_C1 by rate, then add g_C2.
  rgb = [0, 1, 2].map((ch) => rgb[ch] + (c1[ch] - rgb[ch]) * c1[3] + c2[ch]);
  let colorF = [rgb[0], rgb[1], rgb[2], org[3]];
  if (toneCurve) colorF = refToneCurve(colorF, toneCurve);
  let alpha = colorF[3] * (byte(alphaByte) / 255);
  if (maskTexel) {
    const lum = (w[0] * maskTexel[0] + w[1] * maskTexel[1] + w[2] * maskTexel[2]) / 255;
    alpha *= lum * (maskTexel[3] / 255);
  }
  if (alphaRefByte > 0 && alpha < alphaRefByte / 255) return null;
  return [
    siglusFloatToByte(colorF[0]),
    siglusFloatToByte(colorF[1]),
    siglusFloatToByte(colorF[2]),
    siglusFloatToByte(alpha),
  ];
}

test('shader oracle parity across all colour-op combinations and stage clamps', () => {
  const texels = [
    [200, 100, 50, 255],
    [10, 20, 30, 128],
    [255, 255, 255, 255],
    [0, 0, 0, 255],
    [1, 2, 3, 4],
    [200, 100, 50, 1],
    [200, 100, 50, 0],
  ];
  const colors = [
    {},
    {mono: 255},
    {reverse: 255},
    {mono: 128, reverse: 128},
    {bright: 51, dark: 25},
    {colorR: 255, colorG: 80, colorB: 10, colorRate: 128},
    {addR: 51, addG: 0, addB: 255},
    {
      mono: 77,
      reverse: 200,
      bright: 200,
      dark: 100,
      colorR: 12,
      colorG: 240,
      colorB: 99,
      colorRate: 200,
      addR: 10,
      addG: 30,
      addB: 250,
    },
    {colorRate: 255, colorR: 255, colorG: 255, colorB: 255, addR: 255, addG: 255, addB: 255},
    {mono: 300, reverse: -1, bright: 260, dark: 1},
  ];
  const curves = [
    undefined,
    {
      monochrome: 0,
      channels: [
        Uint8Array.from({length: 256}, (_, i) => i),
        Uint8Array.from({length: 256}, (_, i) => 255 - i),
        Uint8Array.from({length: 256}, (_, i) => i),
      ],
    },
    {
      monochrome: 0.35,
      channels: [
        Uint8Array.from({length: 256}, (_, i) => i),
        Uint8Array.from({length: 256}, (_, i) => i),
        Uint8Array.from({length: 256}, (_, i) => i),
      ],
    },
  ];
  const masks = [undefined, [255, 255, 255, 255], [128, 128, 128, 255], [255, 0, 0, 128]];
  for (const texel of texels) {
    for (const color of colors) {
      for (const toneCurve of curves) {
        for (const maskTexel of masks) {
          for (const alphaByte of [255, 128, 1]) {
            const input = {
              texel,
              color,
              toneCurve,
              maskTexel,
              alphaByte,
              ...(toneCurve ? {} : {}),
            };
            const expected = refShadePixel(input);
            const actual = siglusShadePixel(input);
            assert.deepEqual(actual, expected, JSON.stringify({texel, color, alphaByte}));
          }
        }
      }
    }
  }
  // Clamp evidence: bright 255 -> 255; dark 255 -> 0; reverse 1.0-org;
  // stage A and B both restore the original alpha (0xa83fa0/0xa840c0).
  assert.deepEqual(
    siglusShadePixel({texel: [200, 100, 50, 255], color: {bright: 255}}),
    [255, 255, 255, 255],
  );
  assert.deepEqual(
    siglusShadePixel({texel: [200, 100, 50, 255], color: {dark: 255}}),
    [0, 0, 0, 255],
  );
  assert.deepEqual(
    siglusShadePixel({texel: [200, 100, 50, 77], color: {mono: 255, reverse: 255}}),
    [124, 124, 124, 77],
  );
  // Stage helpers match the HLSL formulas directly with unclamped floats.
  const org = siglusVertexColorFloat([200, 100, 50, 255], [0.5, 1, 1], 0.5);
  assert.deepEqual(org, [50 / 255, 50 / 255, 25 / 255, 1]);
  const mrbd = siglusMrbdFloat(org, [0, 255 / 255, 51 / 255, 0]);
  assert.deepEqual(
    mrbd.slice(0, 3).map((v) => Math.round(v * 1e12) / 1e12),
    org.slice(0, 3).map((v) => Math.round((1 - v + 51 / 255) * 1e12) / 1e12),
  );
  assert.equal(mrbd[3], 1);
  const tinted = siglusRgbTintFloat(siglusMrbdFloat(org, [0, 0, 0, 0]), [1, 0, 0, 0.5], [0, 1, 0]);
  assert.ok(Math.abs(tinted[0] - ((50 / 255) * 0.5 + 0.5)) < 1e-12);
  assert.ok(Math.abs(tinted[1] - ((50 / 255) * 0.5 + 1)) < 1e-12);
  assert.ok(Math.abs(tinted[2] - ((25 / 255) * 0.5 + 0)) < 1e-12);
  assert.equal(tinted[3], 1);
  assert.deepEqual(siglusToneCurveFloat([0.2, 0.4, 0.6, 0.5], curves[1]), [
    51 / 255,
    153 / 255,
    153 / 255,
    0.5,
  ]);
  assert.equal(siglusToneCurveIndex(-3), 0);
  assert.equal(siglusToneCurveIndex(2), 255);
  assert.equal(siglusToneCurveIndex(0.5), 128);
  assert.equal(siglusShaderConstants({mono: 300}).c0[0], 44 / 255);
  assert.deepEqual(SIGLUS_MONO_WEIGHTS, [0.2989, 0.5886, 0.1145]);
});

test('shader GLSL stage order, alpha test and tonecurve+mask modulation', () => {
  const src = SIGLUS_FRAGMENT_SHADER_SOURCE;
  assert.ok(src.startsWith('#version 300 es\n'));
  assert.ok(SIGLUS_VERTEX_SHADER_SOURCE.startsWith('#version 300 es\n'));
  const order = [
    'texture(uTexture, vUv)',
    'tex.rgb * vColor.rgb * uVertexColorRate',
    'mix(color, reverse, uColor0.y)',
    'dot(uMono, org)',
    'mix(color, vec4(monoY), uColor0.x)',
    'color = color + uColor0.z',
    'color = color - uColor0.w',
    'mix(color, uColor1, uColor1.w)',
    'color.rgb += uColor2',
    'texelFetch(uToneCurve',
    'alpha *= dot(uMono.rgb, mask.rgb) * mask.a',
    'if (uUnpremultiply && color.a > 0.0) color.rgb /= color.a;',
    'if (uMultiply) color.rgb = mix(vec3(1.0), color.rgb, color.a);',
    'if (uAlphaTest && color.a < uAlphaRef) discard;',
    'outColor = color;',
  ];
  let at = -1;
  for (const needle of order) {
    const next = src.indexOf(needle);
    assert.ok(next > at, `fragment order: ${needle}`);
    at = next;
  }
  assert.equal(src.split('color.a = org.a').length - 1, 2);
  assert.deepEqual(SIGLUS_SHADER_SOURCE_VA, {
    identity: 0xa83f68,
    mrbd: 0xa83fa0,
    rgb: 0xa840c0,
    vertexColor: 0xa84148,
  });
  // Oracle tonecurve + mask: tonecurve runs on the stage-B colour, then
  // mask luminance*alpha and transparency scale final alpha before the
  // GREATEREQUAL alpha test against ALPHAREF/255.
  const curve = {
    monochrome: 0,
    channels: [
      Uint8Array.from({length: 256}, (_, i) => i),
      Uint8Array.from({length: 256}, (_, i) => 255 - i),
      Uint8Array.from({length: 256}, (_, i) => i),
    ],
  };
  const input = {
    texel: [200, 100, 50, 200],
    color: {bright: 51},
    toneCurve: curve,
    maskTexel: [128, 128, 128, 255],
    alphaByte: 200,
  };
  assert.deepEqual(siglusShadePixel(input), [251, 104, 101, 79]);
  assert.deepEqual(siglusShadePixel(input), refShadePixel(input));
  // Float alpha test discards < 1/255 and passes exactly 1/255.
  assert.equal(siglusShadePixel({texel: [200, 100, 50, 1], color: {}, alphaByte: 128}), null);
  assert.deepEqual(siglusShadePixel({texel: [10, 20, 30, 1], color: {}}), [10, 20, 30, 1]);
  // Mask factor uses unclamped g_Mono weights (sum 1.002), alpha included.
  assert.equal(siglusMaskFactorFloat([255, 255, 255, 255]), 1.002);
  assert.equal(siglusMaskFactorFloat([255, 255, 255, 0]), 0);
  assert.equal(siglusMaskFactorFloat([0, 0, 0, 255]), 0);
  // Unpremultiply/multiply uniforms stay in the layout in order.
  for (const name of [
    'uUnpremultiply',
    'uMultiply',
    'uAlphaTest',
    'uAlphaRef',
    'uToneEnabled',
    'uMaskEnabled',
  ]) {
    assert.ok(
      SIGLUS_SHADER_UNIFORMS.some((u) => u.name === name),
      name,
    );
  }
});

test('straight-alpha edges, additive glow overlays and all blend modes avoid dark halos', () => {
  const opaqueDst = [10, 20, 30, 255];
  const edge = [200, 100, 50, 128];
  const transparent = [0, 0, 0, 0];
  // Straight-alpha sprite edges: NORMAL stores premultiplied RGB with
  // coverage alpha in transparent FBOs, unpremultiply restores straight
  // colour, and the second blend has no double-multiplied dark fringe.
  const fboNormal = siglusBlendPixel(transparent, edge, 'NORMAL');
  assert.deepEqual(fboNormal, [100, 50, 25, 128]);
  const straight = siglusUnpremultiplyPixel(fboNormal);
  assert.deepEqual(straight, [199, 100, 50, 128]);
  assert.deepEqual(siglusBlendPixel(opaqueDst, straight, 'NORMAL'), [105, 60, 40, 255]);
  const doubleMult = siglusBlendPixel(opaqueDst, fboNormal, 'NORMAL');
  assert.ok(doubleMult[0] < 70, 'no unpremultiply darkens the scaled edge');
  // Additive glow overlays (clouds/sunbeams/stars): ADD uses SRCALPHA/ONE
  // in RGB so source alpha scales the glow and a transparent edge is an
  // exact no-op; partial alpha adds proportionally without multiplying
  // RGB twice or changing destination alpha.
  assert.deepEqual(siglusBlendPixel(opaqueDst, edge, 'ADD'), [110, 70, 55, 255]);
  assert.deepEqual(
    siglusBlendPixel(opaqueDst, [200, 100, 50, 0], 'ADD'),
    opaqueDst,
    'zero-alpha additive glow adds nothing',
  );
  const lowGlow = siglusBlendPixel(opaqueDst, [255, 179, 153, 1], 'ADD');
  assert.deepEqual(lowGlow, [11, 21, 31, 255], 'alpha 1/255 adds about one coverage step');
  // The FBO stored additive premultiplied colour unpremultiplies back to
  // straight RGB and keeps coverage alpha (no dark halo on glow captures).
  const fboAdd = siglusBlendPixel(transparent, edge, 'ADD');
  assert.deepEqual(fboAdd, [100, 50, 25, 128]);
  const addStraight = siglusUnpremultiplyPixel(fboAdd);
  assert.deepEqual(addStraight, [199, 100, 50, 128]);
  // All five native D3D9 blend modes: RGB factors/equations match the
  // setter 0x70e010 and straight-alpha coverage prevents squared alpha.
  assert.deepEqual(SIGLUS_BLEND_GL_STATES.NORMAL, {
    mode: 'NORMAL',
    nativeBlend: 0,
    srcBlendName: 'SRCALPHA',
    dstBlendName: 'INVSRCALPHA',
    blendOpName: 'ADD',
    srcRgb: 0x0302,
    dstRgb: 0x0303,
    srcAlpha: 0x0001,
    dstAlpha: 0x0303,
    equationRgb: 0x8006,
    equationAlpha: 0x8006,
  });
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(SIGLUS_BLEND_GL_STATES).map(([k, v]) => [
        k,
        [v.nativeBlend, v.srcRgb, v.dstRgb, v.equationRgb, v.srcAlpha, v.dstAlpha],
      ]),
    ),
    {
      NORMAL: [0, 0x0302, 0x0303, 0x8006, 0x0001, 0x0303],
      ADD: [1, 0x0302, 0x0001, 0x8006, 0x0001, 0x0001],
      REVSUBTRACT: [2, 0x0302, 0x0001, 0x800b, 0x0001, 0x0001],
      MULTIPLY: [3, 0x0000, 0x0300, 0x8006, 0x0000, 0x0300],
      SCREEN: [4, 0x0001, 0x0301, 0x8006, 0x0001, 0x0301],
    },
  );
  // Semi-transparent destination: coverage alpha and reverse-subtract
  // saturate at zero on both colour and alpha.
  const semiDst = [10, 20, 30, 128];
  assert.deepEqual(siglusBlendPixel(semiDst, edge, 'NORMAL'), [105, 60, 40, 192]);
  assert.deepEqual(siglusBlendPixel(semiDst, edge, 'ADD'), [110, 70, 55, 255]);
  assert.deepEqual(siglusBlendPixel(semiDst, edge, 'REVSUBTRACT'), [0, 0, 5, 0]);
  assert.deepEqual(siglusBlendPixel([100, 100, 100, 255], edge, 'REVSUBTRACT'), [0, 50, 75, 127]);
  // MULTIPLY coverage pre-lerps straight RGB toward white by alpha; the
  // shader sets uMultiply for MULTIPLY draws and TRANSPARENT source is a
  // no-op at alpha 0.
  assert.deepEqual(siglusBlendPixel([100, 100, 100, 255], edge, 'MULTIPLY'), [78, 39, 20, 128]);
  assert.deepEqual(
    siglusBlendCoveragePixel([100, 100, 100, 255], edge, 'MULTIPLY'),
    [89, 69, 60, 128],
  );
  assert.deepEqual(
    siglusBlendCoveragePixel([10, 20, 30, 255], [200, 100, 50, 0], 'MULTIPLY').slice(0, 3),
    [10, 20, 30],
  );
  // SCREEN ignores source alpha in RGB but adds coverage alpha; fully
  // transparent black is a no-op.
  assert.deepEqual(siglusBlendPixel([100, 100, 100, 255], edge, 'SCREEN'), [222, 161, 130, 255]);
  assert.deepEqual(siglusBlendPixel([10, 20, 30, 255], [0, 0, 0, 0], 'SCREEN'), [10, 20, 30, 255]);
  // Coverage helper leaves non-MULTIPLY modes unchanged.
  for (const mode of ['NORMAL', 'ADD', 'REVSUBTRACT', 'SCREEN']) {
    assert.deepEqual(
      siglusBlendCoveragePixel(opaqueDst, edge, mode),
      siglusBlendPixel(opaqueDst, edge, mode),
    );
  }
  // Byte conversion rounds half-up and clamps; composition fold screen
  // arithmetic and saturating add stay consistent (0x637ef0).
  assert.equal(siglusFloatToByte(0.5), 128);
  assert.equal(siglusFloatToByte(-1), 0);
  assert.equal(siglusFloatToByte(2), 255);
  const folded = siglusComposeShaderEffectBytes(
    {...ZERO_COLOR, mono: 100, colorR: 77, addR: 250},
    {...ZERO_COLOR, mono: 100, colorR: 200, colorRate: 255, addR: 10},
  );
  assert.equal(folded.mono, 161);
  assert.equal(folded.colorR, 200);
  assert.equal(folded.addR, 255);
});

// --- Quake modes and native end-time evaluation ------------------------------------

function quakeEntry(frameSpec, playState = 'running') {
  return {
    animation: {playState, currentTime: 0, onfinish: null},
    frameSpec,
  };
}

test('quake resolver keeps every native mode GPU-owned and covers all compass directions', () => {
  const T0 = 200000;
  const directions = [
    [0, -1],
    [1, -1],
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
  ];
  for (let dir = 0; dir < 8; dir++) {
    const direction = directions[dir];
    const map = new Map([
      [
        `screen:${dir}`,
        quakeEntry({
          started: T0,
          type: 0,
          centered: false,
          period: 100,
          cycles: 1,
          decayCycles: 0,
          power: 20,
          direction,
        }),
      ],
    ]);
    const atPeak = siglusResolveWebGlLiveQuakes({quakes: map}, T0 + 50);
    assert.equal(atPeak.hasUnsupportedQuake, false, `compass ${dir} stays GPU-owned`);
    assert.equal(atPeak.hasQuake, true);
    assert.equal(atPeak.specs.length, 1);
    assert.equal(atPeak.quake.active, true);
    assert.deepEqual(
      [atPeak.quake.dx, atPeak.quake.dy],
      [20 * direction[0], 20 * direction[1]],
      `compass ${dir} peak direction`,
    );
    assert.ok(Math.abs(atPeak.quake.dx) <= 20 && Math.abs(atPeak.quake.dy) <= 20);
  }
  // Centered type 1 at quarter period: positive half then negative half.
  for (const [direction, tx, ty] of [
    [[1, 0], 0, 1],
    [[0, 1], 0, 2],
    [[1, 1], 1, 2],
  ]) {
    const spec = {
      started: T0,
      type: 1,
      centered: true,
      period: 400,
      cycles: 1,
      decayCycles: 0,
      power: 20,
      direction,
    };
    const map = new Map([['screen:0', quakeEntry(spec)]]);
    const first = siglusResolveWebGlLiveQuakes({quakes: map}, T0 + 100);
    const second = siglusResolveWebGlLiveQuakes({quakes: map}, T0 + 300);
    assert.equal(first.hasUnsupportedQuake, false);
    assert.equal(first.quake.active, true);
    assert.equal(first.quake.dx, 10 * direction[0]);
    assert.equal(first.quake.dy, 10 * direction[1]);
    assert.equal(second.quake.dx, -10 * direction[0] || 0);
    assert.equal(second.quake.dy, -10 * direction[1] || 0);
    assert.ok(tx + ty > 0);
  }
  // Zoom (type 2): GPU-owned, bounded permille, centre offsets applied and
  // the first live zoom spec supplies the zoom origin (0x60a6c3).
  const zoomSpec = {
    started: T0,
    type: 2,
    period: 400,
    cycles: 1,
    decayCycles: 1,
    power: 128,
    centerX: 10,
    centerY: -20,
  };
  const zoomMap = new Map([['screen:2', quakeEntry(zoomSpec)]]);
  const peak = siglusResolveWebGlLiveQuakes({quakes: zoomMap}, T0 + 200);
  assert.equal(peak.hasUnsupportedQuake, false);
  assert.equal(peak.quake.active, true);
  assert.equal(peak.quake.zoomPermille, 2000);
  assert.deepEqual([...peak.zoomCenterOffset], [10, -20]);
  assert.equal(peak.quake.dx, 0);
  assert.equal(peak.quake.dy, 0);
  const uniforms = siglusWebGlLiveQuakeUniforms(
    {width: 800, height: 600, quakes: zoomMap},
    T0 + 200,
  );
  assert.equal(uniforms.zoom, 2);
  assert.equal(uniforms.active, true);
  assert.deepEqual([...uniforms.centerUv], [(400 + 10) / 800, 1 - (300 - 20) / 600]);
  // Power clamp bounds (power 255 peak 0x3e800, power 0 identity 1000).
  for (const power of [0, 1, 128, 255, 300, -5]) {
    const spec = {started: T0, type: 2, period: 100, cycles: 1, decayCycles: 0, power};
    const resolved = siglusResolveWebGlLiveQuakes(
      {quakes: new Map([['screen:0', quakeEntry(spec)]])},
      T0 + 50,
    );
    assert.equal(resolved.hasUnsupportedQuake, false);
    const peakPermille = Math.trunc(0x3e800 / (256 - Math.max(0, Math.min(255, power | 0))));
    assert.ok(
      resolved.quake.zoomPermille >= 1000 &&
        resolved.quake.zoomPermille <= Math.max(1000, peakPermille),
      `zoom power ${power} bounded`,
    );
  }
  // Damped vs constant/infinite: both are GPU-owned; infinite stays live.
  const damped = {
    started: T0,
    type: 0,
    period: 100,
    cycles: 1,
    decayCycles: 1,
    power: 20,
    direction: [1, 0],
  };
  const infinite = {
    started: T0,
    type: 0,
    period: 100,
    cycles: 0,
    decayCycles: 0,
    power: 20,
    direction: [1, 0],
  };
  const dampedMap = new Map([['screen:0', quakeEntry(damped)]]);
  assert.equal(siglusResolveWebGlLiveQuakes({quakes: dampedMap}, T0 + 150).quake.dx, 10);
  assert.equal(siglusResolveWebGlLiveQuakes({quakes: dampedMap}, T0 + 150).quake.active, true);
  const infiniteMap = new Map([['screen:0', quakeEntry(infinite)]]);
  const far = siglusResolveWebGlLiveQuakes({quakes: infiniteMap}, T0 + 1000000);
  assert.equal(far.hasUnsupportedQuake, false);
  assert.equal(far.quake.active, true);
  assert.ok(Math.abs(far.quake.dx) <= 20 && Math.abs(far.quake.dy) <= 20);
  // SHAKE step specs are native GPU-owned too.
  const stepsMap = new Map([
    [
      'screen:0',
      quakeEntry({
        started: T0,
        type: 'steps',
        period: 0,
        cycles: 0,
        decayCycles: 0,
        power: 0,
        steps: [
          [10, 0, 50],
          [-5, 5, 50],
        ],
      }),
    ],
  ]);
  const stepsResolved = siglusResolveWebGlLiveQuakes({quakes: stepsMap}, T0 + 25);
  assert.equal(stepsResolved.hasUnsupportedQuake, false);
  assert.deepEqual([stepsResolved.quake.dx, stepsResolved.quake.dy], [10, 0]);
  assert.equal(stepsResolved.quake.active, true);
});

test('quake end-time clamping, wait/end cleanup and paused/finished resolution', () => {
  const T0 = 300000;
  // Finite total at the exact boundary: native calc 0x60a3f4/0x60a3f6 jumps
  // to init 0x60a1e0, so expired specs contribute identity and no longer
  // stay in the live spec list.
  const finite = {
    started: T0,
    type: 0,
    period: 100,
    cycles: 2,
    decayCycles: 0,
    power: 20,
    direction: [1, 0],
  };
  const finiteMap = new Map([['screen:0', quakeEntry(finite)]]);
  assert.equal(siglusQuakeSpecExpiredAt(finite, T0 + 199), false);
  const before = siglusResolveWebGlLiveQuakes({quakes: finiteMap}, T0 + 199);
  assert.equal(before.quake.active, true);
  assert.equal(siglusQuakeSpecExpiredAt(finite, T0 + 200), true);
  const atEnd = siglusResolveWebGlLiveQuakes({quakes: finiteMap}, T0 + 200);
  assert.equal(atEnd.hasUnsupportedQuake, false);
  assert.equal(atEnd.hasQuake, true);
  assert.equal(atEnd.specs.length, 0);
  assert.deepEqual({...atEnd.quake}, {dx: 0, dy: 0, zoomPermille: 1000, active: false});
  assert.equal(
    siglusWebGlLiveQuakeUniforms({width: 800, height: 600, quakes: finiteMap}, T0 + 200).active,
    false,
  );
  // Ending fade (end leaf 0x60a2a0 / stage 0x60a98e..0x60ab49):
  // raw clock continues from endBaseElapsed while output scales by
  // 1 - endElapsed/endDuration; at endElapsed >= endDuration the spec is
  // discarded by init leaf 0x60a1e0 (0x60a9b7).
  const ending = {
    started: T0,
    type: 0,
    period: 200,
    cycles: 1,
    decayCycles: 0,
    power: 20,
    direction: [1, 0],
    endDuration: 100,
    endStarted: T0 + 100,
    endBaseElapsed: 100,
  };
  const endingMap = new Map([['screen:0', quakeEntry(ending)]]);
  assert.equal(siglusResolveWebGlLiveQuakes({quakes: endingMap}, T0 + 100).quake.dx, 20);
  assert.equal(siglusResolveWebGlLiveQuakes({quakes: endingMap}, T0 + 150).quake.dx, 5);
  assert.deepEqual(siglusResolveWebGlLiveQuakes({quakes: endingMap}, T0 + 200).quake, {
    dx: 0,
    dy: 0,
    zoomPermille: 1000,
    active: false,
  });
  // Zoom ending returns to 1000 permille instead of snapping: raw at 150 =
  // 1500, factor .5 -> trunc((1500-1000)*.5 + 1000) = 1250.
  const zoomEnding = {
    started: T0,
    type: 2,
    period: 200,
    cycles: 1,
    decayCycles: 0,
    power: 128,
    endDuration: 100,
    endStarted: T0 + 100,
    endBaseElapsed: 100,
  };
  const zoomMap = new Map([['screen:1', quakeEntry(zoomEnding)]]);
  assert.equal(siglusResolveWebGlLiveQuakes({quakes: zoomMap}, T0 + 150).quake.zoomPermille, 1250);
  assert.equal(siglusResolveWebGlLiveQuakes({quakes: zoomMap}, T0 + 200).quake.zoomPermille, 1000);
  // Ending fields with endDuration<=0 are ignored (non-ending specs still
  // evaluate their raw waveform).
  const noEnd = {...finite, endDuration: 0, endStarted: T0, endBaseElapsed: 0};
  assert.equal(siglusQuakeSpecExpiredAt(noEnd, T0 + 50), false);
  // Paused entries fall back to DOM (unsupported -> identity uniforms);
  // finished/idle entries settle without blocking GL; cancelling clears.
  const pausedMap = new Map([['screen:0', quakeEntry(finite, 'paused')]]);
  const paused = siglusResolveWebGlLiveQuakes({quakes: pausedMap}, T0 + 50);
  assert.equal(paused.hasUnsupportedQuake, true);
  assert.equal(paused.specs.length, 0);
  assert.deepEqual({...paused.quake}, {dx: 0, dy: 0, zoomPermille: 1000, active: false});
  assert.equal(
    siglusWebGlLiveQuakeUniforms({width: 800, height: 600, quakes: pausedMap}, T0 + 50).active,
    false,
  );
  for (const playState of ['finished', 'idle']) {
    const settled = siglusResolveWebGlLiveQuakes(
      {quakes: new Map([['screen:0', quakeEntry(finite, playState)]])},
      T0 + 50,
    );
    assert.equal(settled.hasUnsupportedQuake, false, `${playState} is settled, not unsupported`);
    assert.equal(settled.specs.length, 0);
    assert.equal(settled.quake.active, false);
  }
  const cleared = siglusResolveWebGlLiveQuakes({quakes: new Map()}, T0 + 50);
  assert.equal(cleared.hasQuake, false);
  assert.equal(cleared.hasUnsupportedQuake, false);
  assert.deepEqual({...cleared.quake}, {dx: 0, dy: 0, zoomPermille: 1000, active: false});
});

test('native quake evaluation matches frame-clock for live waveforms and clamps expires to identity', () => {
  const T0 = 400000;
  const specs = [
    {started: T0, type: 0, period: 120, cycles: 2, decayCycles: 1, power: 21, direction: [1, -1]},
    {
      started: T0,
      type: 1,
      centered: true,
      period: 90,
      cycles: 1,
      decayCycles: 2,
      power: 15,
      direction: [-1, 0],
    },
    {started: T0, type: 2, period: 110, cycles: 1, decayCycles: 1, power: 99},
    {started: T0, type: 0, period: 100, cycles: 0, decayCycles: 0, power: 7, direction: [0, 1]},
  ];
  for (const elapsed of [0, 1, 13, 45, 90, 150, 301, 777]) {
    const native = evaluateSiglusNativeQuakeFrame(specs, T0 + elapsed);
    const clock = evaluateSiglusQuakeFrame(specs, T0 + elapsed);
    assert.deepEqual({...native}, {...clock}, `elapsed ${elapsed} waveform parity`);
  }
  // A finite spec at/past its total produces identity in the native
  // evaluator and is filtered by the resolver.
  const expired = [
    {started: T0, type: 0, period: 100, cycles: 1, decayCycles: 0, power: 20, direction: [1, 0]},
  ];
  assert.deepEqual(
    {...evaluateSiglusNativeQuakeFrame(expired, T0 + 100)},
    {
      dx: 0,
      dy: 0,
      zoomPermille: 1000,
      active: false,
    },
  );
  assert.equal(siglusQuakeSpecExpiredAt(expired[0], T0 + 100), true);
  // Zoom decay and ending each truncate once after adding 1000.0 (matches
  // 0x60a961..0x60a988 and 0x60ab2a..0x60ab49); verify at a non-trivial
  // fractional ending factor.
  const zoomEnd = [
    {
      started: T0,
      type: 2,
      period: 200,
      cycles: 1,
      decayCycles: 1,
      power: 17,
      endDuration: 7,
      endStarted: T0 + 100,
      endBaseElapsed: 100,
    },
  ];
  for (const elapsed of [100, 101, 103, 105, 106, 107]) {
    const native = evaluateSiglusNativeQuakeFrame(zoomEnd, T0 + elapsed);
    const clock = evaluateSiglusQuakeFrame(zoomEnd, T0 + elapsed);
    assert.deepEqual({...native}, {...clock}, `zoom end elapsed ${elapsed}`);
  }
  assert.throws(() => evaluateSiglusNativeQuakeFrame([], Number.NaN), TypeError);
  // Quake uniform conversion and shader sampling inverse stay exact:
  // zoom permille / 1000, y sign flip, centre inversion.
  const quake = {dx: 12, dy: -8, zoomPermille: 1250, active: true};
  const uniforms = siglusWipeQuakeUvUniforms(quake, {width: 200, height: 100});
  assert.equal(uniforms.zoom, 1.25);
  assert.deepEqual([...uniforms.offsetUv], [12 / 200, 8 / 100]);
  assert.deepEqual([...uniforms.centerUv], [0.5, 0.5]);
  const projected = siglusQuakeProjectStagePoint([40, 20], quake, {width: 200, height: 100});
  const uv = [projected[0] / 200, 1 - projected[1] / 100];
  const sampled = siglusQuakeSampleUv(uv, uniforms);
  assert.ok(Math.abs(sampled[0] - 40 / 200) < 1e-12);
  assert.ok(Math.abs(sampled[1] - (1 - 20 / 100)) < 1e-12);
});
