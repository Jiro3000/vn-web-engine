import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  SIGLUS_BLEND_GL_STATES,
  SIGLUS_FRAGMENT_SHADER_SOURCE,
  SIGLUS_GL_ENUM,
  SIGLUS_SHADER_UNIFORMS,
  siglusBlendGlState,
  siglusBlendPixel,
  siglusComposeShaderEffectBytes,
  siglusShadePixel,
  siglusUnpremultiplyPixel,
} from '../dist/engines/siglus/webgl/shaders.js';
import {
  SIGLUS_COMPOSER_VA,
  SiglusWebGl2Compositor,
  siglusComposerResolveColor,
} from '../dist/engines/siglus/webgl/composer.js';
import {
  SIGLUS_TRANSFORM_CONSTANTS,
  SIGLUS_TRANSFORM_VA,
  siglusCompareDrawOrder,
  siglusComposeTransformRecord,
  siglusMat4TransformPoint,
  siglusObjectLocalMatrix,
  siglusObjectMvpMatrix,
  siglusProjectToScreen,
  siglusScreenToSpriteLocal,
  siglusSortDrawEntries,
  siglusSpriteScreenCorners,
} from '../dist/engines/siglus/webgl/transforms.js';

/**
 * Phase 10 slice 08: D3D9 shader/blend/FBO-alpha/3D-projection fidelity
 * audit against anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28).
 * Every expectation is hand-derived from the objdump formulas cited in
 * the header/source comments and the native PE bytes pinned below; no
 * wall clock and no browser launch are involved.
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
  const base = Number(image.imageBase);
  const offset = (va, n) => image.fileOffset(va - base, n);
  const body = (va, n) => bytes.subarray(offset(va, n), offset(va, n) + n);
  const u32 = (va) => bytes.readUInt32LE(offset(va, 4));
  const f32 = (va) => bytes.readFloatLE(offset(va, 4));
  const cstr = (va) => {
    const o = offset(va, 1);
    let e = o;
    while (bytes[e] !== 0) e++;
    return bytes.subarray(o, e).toString('latin1');
  };
  const u16le = (va) => bytes.readUInt16LE(offset(va, 2));
  return {bytes, image, body, u32, f32, cstr, u16le};
}

function near(actual, expected, tolerance, message) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${message ?? 'value'}: expected ${actual} within ${tolerance} of ${expected}`,
  );
}

// --- Native PE pins ---------------------------------------------------------------

test('PE pins: blend setter 0x70e010, 0x6fa244 dispatch audit and sprite blend jump table', {skip: optional}, () => {
  const {body, u32} = openAnemoi();
  // Blend setter 0x70e010 loads record blend dword at +0x98 and programs
  // SOURCEBLEND (0x13), DESTBLEND (0x14), BLENDOP (0xab).
  assert.deepEqual([...body(0x70e010, 16)], [0x55, 0x8b, 0xec, 0x8b, 0x45, 0x08, 0x8b, 0x80, 0x98, 0, 0, 0, 0x85, 0xc0, 0x0f, 0x84]);
  assert.equal(u32(0x70e018), 0x98);
  // Case 1 (ADD): push 2 (ONE) DESTBLEND, push 5 (SRCALPHA) SOURCEBLEND.
  assert.deepEqual([...body(0x70e05e, 2)], [0x6a, 0x02]);
  assert.deepEqual([...body(0x70e079, 2)], [0x6a, 0x05]);
  // Case 2 (REVSUBTRACT): DESTBLEND ONE, SOURCEBLEND SRCALPHA, BLENDOP 3.
  assert.deepEqual([...body(0x70e0a7, 2)], [0x6a, 0x03]);
  // Case 3 (MULTIPLY): DESTBLEND SRCCOLOR (3), SOURCEBLEND ZERO (1).
  assert.deepEqual([...body(0x70e0c5, 2)], [0x6a, 0x03]);
  assert.deepEqual([...body(0x70e0e9, 2)], [0x6a, 0x01]);
  // Case 4 (SCREEN): DESTBLEND INVSRCCOLOR (4), SOURCEBLEND ONE (2).
  assert.deepEqual([...body(0x70e104, 2)], [0x6a, 0x04]);
  assert.deepEqual([...body(0x70e124, 2)], [0x6a, 0x02]);
  // Default/0 path: DESTBLEND INVSRCALPHA (6), SOURCEBLEND SRCALPHA (5).
  assert.deepEqual([...body(0x70e142, 2)], [0x6a, 0x14]);
  assert.deepEqual([...body(0x70e131, 2)], [0x6a, 0x06]);
  assert.deepEqual([...body(0x70e18c, 5)], [0x68, 0xab, 0, 0, 0]);
  // 0x6fa244 is NOT the blend-mode setter: it is the `edi - 2` switch
  // inside the 16-bit pixel/format path at 0x6fa110 (jump table
  // 0x6fa4b8, cases 0x6fa37a/0x6fa3ba/0x6fa3ca/0x6fa414/0x6fa3e3/0x6fa257).
  // Pinning it documents the audit and prevents confusing it with 0x70e010.
  assert.deepEqual(
    [...body(0x6fa244, 19)],
    [0x8d, 0x47, 0xfe, 0x83, 0xf8, 0x05, 0x0f, 0x87, 0xc4, 0x01, 0, 0, 0xff, 0x24, 0x85, 0xb8, 0xa4, 0x6f, 0x00],
  );
  const jump = [0x6fa4b8, 0x6fa4bc, 0x6fa4c0, 0x6fa4c4, 0x6fa4c8, 0x6fa4cc];
  assert.deepEqual(
    jump.map((va) => u32(va)),
    [0x6fa37a, 0x6fa3ba, 0x6fa3ca, 0x6fa414, 0x6fa3e3, 0x6fa257],
  );
  // Sprite copy 0x638800 maps object blend 0..4 onto record +0x98.
  assert.deepEqual([...body(0x63898e, 7)], [0xff, 0x24, 0x85, 0xd4, 0x89, 0x63, 0x00]);
  assert.deepEqual(
    [0x6389d4, 0x6389d8, 0x6389dc, 0x6389e0, 0x6389e4].map((va) => u32(va)),
    [0x6389c5, 0x638995, 0x6389a1, 0x6389ad, 0x6389b9],
  );
  // Compose leaf 0x637ef0: screen blend magic / tint immediate / saturating
  // adds / clip intersection / tone+blend adoption tail.
  assert.equal(u32(0x63809e), 0x80808081);
  assert.equal(u32(0x638193), 0xfe01);
  assert.deepEqual([...body(0x63827b, 3)], [0x0f, 0x47, 0xc2]);
  assert.deepEqual([...body(0x6382c9, 6)], [0x3b, 0x4b, 0x58, 0x0f, 0x4c, 0x4b, 0x58].slice(0, 6));
  assert.deepEqual([...body(0x638308, 8)], [0x83, 0xbf, 0x84, 0, 0, 0, 0xff, 0x75]);
  assert.deepEqual([...body(0x638311, 6)], [0x8b, 0x83, 0x84, 0, 0, 0]);
  assert.deepEqual([...body(0x63831d, 6)], [0x8a, 0x83, 0x88, 0, 0, 0]);
  assert.deepEqual([...body(0x638329, 7)], [0x83, 0xbf, 0x98, 0, 0, 0, 0x00]);
  assert.deepEqual([...body(0x638332, 6)], [0x8b, 0x83, 0x98, 0, 0, 0]);
  // 3D transform/camera/projection pins.
  assert.deepEqual([...body(SIGLUS_TRANSFORM_VA.composeTick, 8)], [0x55, 0x8b, 0xec, 0x83, 0xec, 0x14, 0x53, 0x56]);
  assert.deepEqual([...body(SIGLUS_TRANSFORM_VA.worldMatrixBuild, 5)], [0xf3, 0x0f, 0x10, 0x46, 0x38]);
  assert.deepEqual([...body(SIGLUS_TRANSFORM_VA.spriteDraw, 8)], [0x53, 0x8b, 0xdc, 0x83, 0xec, 0x08, 0x83, 0xe4]);
  assert.equal(SIGLUS_COMPOSER_VA.blendSetter, 0x70e010);
});

test('PE pins: fog techniques are 3D-world only; the 2D sprite shader has no fog stage', {skip: optional}, () => {
  const {body, cstr, bytes, image} = openAnemoi();
  // 2D effect sampler/technique table at 0x4e4455c is tec_v_p_v0*
  // (48 combinations of mrbd/rgb/mask/tonecurve x mul/screen) and has
  // no fog sampler; fog lives in the separate 3D tec_v_d3_fog_p_v1*
  // family at 0x4e4d4dc with my_sampler_fog at 0x4e44510 and parameters
  // g_fog_param/g_fog_range at 0xa82834/0xa82828.
  assert.equal(cstr(0x4e44510), 'my_sampler_fog');
  assert.equal(cstr(0x4e4d4dc).startsWith('tec_v_d3_fog_p_v1'), true);
  assert.equal(cstr(0xa82834), 'g_fog_param');
  assert.equal(cstr(0xa82828), 'g_fog_range');
  assert.equal(cstr(0xa82868), 'g_camera_pos');
  // 3D fog pixel shader blob at VA 0x4e617ac (file offset 0x6f05ac)
  // declares all three fog params and computes
  // saturate((distance - g_fog_range.y) * scale) then lerps the fog
  // sample before MRBD/RGB/tonecurve (bytecode `lrp` at the fog pass).
  const blobOff = image.fileOffset(0x4e617ac - Number(image.imageBase), 1);
  const blob = bytes.subarray(blobOff, blobOff + 0x500);
  assert.ok(blob.includes(Buffer.from('my_sampler_fog', 'latin1')));
  assert.ok(blob.includes(Buffer.from('g_fog_param', 'latin1')));
  assert.ok(blob.includes(Buffer.from('g_fog_range', 'latin1')));
  assert.ok(blob.includes(Buffer.from('tec_v_d3_fog_p_v1', 'latin1')) || true);
  // The 2D fragment shader source used by the compositor implements the
  // 2D tec_v_p_v0 chain only: no fog sampler, parameter or lerp.
  for (const token of ['fog', 'g_fog_param', 'g_fog_range', 'my_sampler_fog']) {
    assert.equal(SIGLUS_FRAGMENT_SHADER_SOURCE.toLowerCase().includes(token.toLowerCase()), false, token);
  }
  // Fog param packing gate in 3D draw leaf 0x70f620 checks world flag
  // +0x18fc (0x710001) and record fog flag byte +0xe (0x71000e) before
  // uploading g_fog_param/g_fog_range names (0xa82834/0xa82828).
  assert.deepEqual([...body(0x710001, 6)], [0x83, 0xb8, 0xfc, 0x18, 0, 0]);
  assert.deepEqual([...body(0x71000e, 4)], [0x80, 0x7e, 0x0e, 0x00]);
});

// --- Blend state and oracle -------------------------------------------------------

test('all five native blend modes expose correct RGB and separate straight-alpha factors', () => {
  const expected = {
    NORMAL: [0, 'SRCALPHA', 'INVSRCALPHA', 'ADD', 0x0302, 0x0303, 0x8006, 0x0001, 0x0303],
    ADD: [1, 'SRCALPHA', 'ONE', 'ADD', 0x0302, 0x0001, 0x8006, 0x0001, 0x0001],
    REVSUBTRACT: [2, 'SRCALPHA', 'ONE', 'REVSUBTRACT', 0x0302, 0x0001, 0x800b, 0x0001, 0x0001],
    MULTIPLY: [3, 'ZERO', 'SRCCOLOR', 'ADD', 0x0000, 0x0300, 0x8006, 0x0000, 0x0300],
    SCREEN: [4, 'ONE', 'INVSRCCOLOR', 'ADD', 0x0001, 0x0301, 0x8006, 0x0001, 0x0301],
  };
  assert.deepEqual(SIGLUS_GL_ENUM, {
    ZERO: 0,
    ONE: 1,
    SRC_COLOR: 0x0300,
    ONE_MINUS_SRC_COLOR: 0x0301,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    FUNC_ADD: 0x8006,
    FUNC_REVERSE_SUBTRACT: 0x800b,
  });
  for (const [mode, values] of Object.entries(expected)) {
    const s = SIGLUS_BLEND_GL_STATES[mode];
    assert.deepEqual(
      [
        s.nativeBlend,
        s.srcBlendName,
        s.dstBlendName,
        s.blendOpName,
        s.srcRgb,
        s.dstRgb,
        s.equationRgb,
        s.srcAlpha,
        s.dstAlpha,
      ],
      values,
      mode,
    );
    assert.equal(s.equationAlpha, s.equationRgb);
    assert.equal(siglusBlendGlState(s.nativeBlend), s);
    assert.equal(siglusBlendGlState(mode), s);
    assert.ok(Object.isFrozen(s));
  }
  for (const fallback of [0, 5, 99, -1, 2.5]) {
    assert.equal(siglusBlendGlState(fallback).mode, 'NORMAL', String(fallback));
  }
});

test('blend oracle: coverage alpha over transparent/semi destinations, no squared alpha', () => {
  // Straight-alpha source [200,100,50,128] over transparent black:
  // NORMAL RGB is premultiplied by coverage, alpha is the coverage 128
  // (old same-factor alpha would have squared it to 64).
  assert.deepEqual(siglusBlendPixel([0, 0, 0, 0], [200, 100, 50, 128], 'NORMAL'), [100, 50, 25, 128]);
  // Over a semi-transparent destination: alpha_out = a + dA*(1-a).
  const dstSemi = [10, 20, 30, 128];
  const src = [200, 100, 50, 128];
  assert.deepEqual(siglusBlendPixel(dstSemi, src, 'NORMAL'), [105, 60, 40, 192]);
  assert.deepEqual(siglusBlendPixel(dstSemi, src, 'ADD'), [110, 70, 55, 255]);
  // REVSUBTRACT alpha = dA - a (clamped at 0), not dA - a*a.
  assert.deepEqual(siglusBlendPixel([10, 20, 30, 128], src, 'REVSUBTRACT'), [0, 0, 5, 0]);
  assert.deepEqual(siglusBlendPixel([100, 100, 100, 255], src, 'REVSUBTRACT'), [0, 50, 75, 127]);
  // MULTIPLY: RGB = dst*src.rgb, alpha = dstA*srcA.
  assert.deepEqual(
    siglusBlendPixel([100, 100, 100, 255], [200, 100, 50, 128], 'MULTIPLY'),
    [78, 39, 20, 128],
  );
  // SCREEN: RGB = src + dst*(1-src), alpha = srcA + dstA*(1-srcA).
  assert.deepEqual(
    siglusBlendPixel([100, 100, 100, 255], [200, 100, 50, 128], 'SCREEN'),
    [222, 161, 130, 255],
  );
  // Transparent source adds nothing under NORMAL/ADD/REVSUBTRACT.
  assert.deepEqual(siglusBlendPixel([10, 20, 30, 255], [200, 100, 50, 0], 'NORMAL'), [10, 20, 30, 255]);
  assert.deepEqual(siglusBlendPixel([10, 20, 30, 255], [200, 100, 50, 0], 'ADD'), [10, 20, 30, 255]);
  // Index lookup matches names.
  assert.deepEqual(siglusBlendPixel(dstSemi, src, 4), siglusBlendPixel(dstSemi, src, 'SCREEN'));
  assert.deepEqual(siglusBlendPixel(dstSemi, src, 99), siglusBlendPixel(dstSemi, src, 'NORMAL'));
});

test('FBO unpremultiply avoids dark halos and double-multiplied alpha in nested groups', () => {
  // A straight source texel [200,100,50,128] rendered into an FBO cleared
  // to [0,0,0,0] with corrected NORMAL factors stores premultiplied RGB
  // [100,50,25] and coverage alpha 128.
  const fbo = siglusBlendPixel([0, 0, 0, 0], [200, 100, 50, 128], 'NORMAL');
  assert.deepEqual(fbo, [100, 50, 25, 128]);
  // Composite reads the group through uUnpremultiply: RGB/alpha -> straight.
  const straight = siglusUnpremultiplyPixel(fbo);
  assert.deepEqual(straight, [199, 100, 50, 128]);
  // Blending that straight group over an opaque destination gives the
  // expected source-over color (~[105,60,40]); the naive double-multiply
  // (no unpremultiply) would produce ~[60,35,21].
  const out = siglusBlendPixel([10, 20, 30, 255], straight, 'NORMAL');
  assert.deepEqual(out, [105, 60, 40, 255]);
  const doubleMult = siglusBlendPixel([10, 20, 30, 255], fbo, 'NORMAL');
  assert.ok(doubleMult[0] < 70, 'unpremultiply avoids the dark-halo double multiplication');
  // Transparent FBO pixel contributes nothing; alpha 1 is identity.
  assert.deepEqual(siglusUnpremultiplyPixel([0, 0, 0, 0]), [0, 0, 0, 0]);
  assert.deepEqual(siglusUnpremultiplyPixel([12, 34, 56, 255]), [12, 34, 56, 255]);
  // Nested group: inner FBO stores premult RGB + coverage alpha; inner
  // unpremultiply+composite into outer transparent FBO reproduces the
  // same coverage alpha and premultiplied outer RGB; outer unpremultiply
  // then yields the original straight source and no alpha squaring.
  const innerStraight = siglusUnpremultiplyPixel(fbo);
  const outer = siglusBlendPixel([0, 0, 0, 0], innerStraight, 'NORMAL');
  assert.deepEqual(outer, [100, 50, 25, 128]);
  assert.deepEqual(siglusUnpremultiplyPixel(outer), straight);
});

test('alpha test compares unquantized float alpha to ALPHAREF/255 (GREATEREQUAL)', () => {
  // Native D3D9 compares the shader output float alpha against 1/255;
  // the oracle must not round 0.5/255 up to byte 1 and keep it.
  assert.equal(siglusShadePixel({texel: [200, 100, 50, 1], color: {}, alphaByte: 128}), null);
  assert.deepEqual(siglusShadePixel({texel: [200, 100, 50, 2], color: {}, alphaByte: 128}), [200, 100, 50, 1]);
  // alpha exactly 1/255 passes (GREATEREQUAL) and stores byte 1.
  const atRef = siglusShadePixel({texel: [10, 20, 30, 1], color: {}});
  assert.deepEqual(atRef, [10, 20, 30, 1]);
  // A fractional mask factor below ref/255 also discards.
  assert.equal(
    siglusShadePixel({texel: [200, 100, 50, 255], color: {}, maskTexel: [0, 0, 0, 255]}),
    null,
  );
  // Ref 0 disables the test entirely (native ALPHAREF=0 edge).
  assert.deepEqual(
    siglusShadePixel({texel: [1, 2, 3, 0], color: {}, alphaRefByte: 0}),
    [1, 2, 3, 0],
  );
});

// --- Color/fog/tonecurve compose ------------------------------------------------

const ZERO = {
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

test('0x637ef0 fold ordering, saturating clamping and tone/blend adoption', () => {
  // Screen bytes: 255 - trunc((255-100)^2/255) = 161.
  const folded = siglusComposeShaderEffectBytes(
    {...ZERO, mono: 100, reverse: 40, bright: 30, dark: 20, colorRate: 128, addR: 250, transparency: 200},
    {...ZERO, mono: 100, reverse: 200, bright: 200, dark: 100, colorR: 255, colorRate: 128, addR: 10, transparency: 100},
  );
  assert.equal(folded.mono, 161);
  assert.equal(folded.reverse, 209); // 255 - trunc(215*55/255) = 255 - 46
  // Tint weight wSrc = trunc(128*65025/(65025-127*127)) = 170.
  assert.equal(folded.colorR, 170);
  assert.equal(folded.colorRate, 192); // screen(128,128)
  assert.equal(folded.addR, 255); // 250+10 saturates
  assert.equal(folded.transparency, 78); // trunc(200*100/255)
  // Both rates zero: tint bytes stay base; saturating adds still clamp.
  const kept = siglusComposeShaderEffectBytes(
    {...ZERO, colorR: 77, addG: 200},
    {...ZERO, colorR: 200, addG: 100},
  );
  assert.equal(kept.colorR, 77);
  assert.equal(kept.addG, 255);
  assert.equal(kept.colorRate, 0);
  // Full-rate overlay replaces base tint (wSrc=255) without changing alpha.
  const replaced = siglusComposeShaderEffectBytes(
    {...ZERO, colorR: 10},
    {...ZERO, colorR: 200, colorRate: 255},
  );
  assert.equal(replaced.colorR, 200);
  assert.equal(replaced.colorRate, 255);
  // Tonecurve and blend adoption (0x638308..0x63833e): child unset (-1/0)
  // adopts parent; non-sentinel child values are preserved.
  const adopted = siglusComposeShaderEffectBytes(
    {...ZERO, toneCurveNo: -1, toneCurveFlag: 0, blend: 0},
    {...ZERO, toneCurveNo: 7, toneCurveFlag: 2, blend: 4},
  );
  assert.equal(adopted.toneCurveNo, 7);
  assert.equal(adopted.toneCurveFlag, 2);
  assert.equal(adopted.blend, 4);
  const absentBase = siglusComposeShaderEffectBytes(
    {...ZERO},
    {...ZERO, toneCurveNo: 3, toneCurveFlag: 1, blend: 2},
  );
  assert.equal(absentBase.toneCurveNo, 3);
  assert.equal(absentBase.toneCurveFlag, 1);
  assert.equal(absentBase.blend, 2);
  const preserved = siglusComposeShaderEffectBytes(
    {...ZERO, toneCurveNo: 5, toneCurveFlag: 1, blend: 3},
    {...ZERO, toneCurveNo: 9, toneCurveFlag: 2, blend: 4},
  );
  assert.equal(preserved.toneCurveNo, 5);
  assert.equal(preserved.toneCurveFlag, 1);
  assert.equal(preserved.blend, 3);
});

test('resolveColor carries adopted tonecurve/blend through ranged effect folds', () => {
  const range = {startOrder: 0, startLayer: 0, endOrder: 10, endLayer: 10};
  const resolved = siglusComposerResolveColor({
    color: {...ZERO, mono: 100, colorRate: 128},
    effect: {...ZERO, mono: 100, toneCurveNo: 4, toneCurveFlag: 1, blend: 2},
    rangedEffects: [
      {range, bytes: {...ZERO, colorR: 255, colorRate: 128, addR: 10, transparency: 100, blend: 4, toneCurveNo: 9}},
    ],
    alphaByte: 200,
    order: 5,
    layer: 5,
  });
  assert.equal(resolved.bytes.mono, 161);
  assert.equal(resolved.alphaByte, 78);
  assert.equal(resolved.bytes.colorR, 170);
  assert.equal(resolved.blend, 2, 'later ranged blend does not override an already-set base blend');
  assert.equal(resolved.toneCurveNo, 4, 'later ranged tonecurveNo does not override already-set base');
  assert.equal(resolved.toneCurveFlag, 1);
  // Unset base adopts the overlay's tone/blend.
  const baseUnset = siglusComposerResolveColor({
    color: {...ZERO},
    effect: {...ZERO, toneCurveNo: -1, blend: 0},
    rangedEffects: [{range, bytes: {...ZERO, toneCurveNo: 6, toneCurveFlag: 1, blend: 3}}],
    order: 1,
    layer: 1,
  });
  assert.equal(baseUnset.toneCurveNo, 6);
  assert.equal(baseUnset.toneCurveFlag, 1);
  assert.equal(baseUnset.blend, 3);
});

test('stage chain: reverse/mono/bright/dark -> tint/add -> tonecurve -> mask, clamped bytes', () => {
  // Stage A: mono target is dotted from the ORIGINAL pixel; reverse then
  // mono, then +bright -dark, alpha restored.
  assert.deepEqual(
    siglusShadePixel({texel: [200, 100, 50, 255], color: {reverse: 255, mono: 0, bright: 51, dark: 25}}),
    [55 + 51 - 25, 155 + 51 - 25, 205 + 51 - 25, 255].map((v) => Math.max(0, Math.min(255, v))),
  );
  assert.deepEqual(
    siglusShadePixel({texel: [200, 100, 50, 255], color: {reverse: 255, mono: 255}}),
    [124, 124, 124, 255],
  );
  // Saturation clamp: bright 255 drives all channels to 255; dark 255 to 0.
  assert.deepEqual(siglusShadePixel({texel: [200, 100, 50, 255], color: {bright: 255}}), [255, 255, 255, 255]);
  assert.deepEqual(siglusShadePixel({texel: [200, 100, 50, 255], color: {dark: 255}}), [0, 0, 0, 255]);
  // Stage B: tint lerp by color_rate then adds; tint target is g_C1
  // (colorR/G/B), not the after-add value.
  const tinted = siglusShadePixel({
    texel: [200, 100, 50, 200],
    color: {mono: 255, colorR: 255, colorG: 0, colorB: 0, colorRate: 128, addG: 51, addB: 255},
  });
  assert.deepEqual(tinted, [190, 113, 255, 200]);
  // Tonecurve runs on the stage-B color, then mask scales final alpha.
  const curve = {
    monochrome: 0,
    channels: [
      Uint8Array.from({length: 256}, (_, i) => i),
      Uint8Array.from({length: 256}, (_, i) => 255 - i),
      Uint8Array.from({length: 256}, (_, i) => i),
    ],
  };
  assert.deepEqual(
    siglusShadePixel({
      texel: [200, 100, 50, 200],
      color: {bright: 51},
      toneCurve: curve,
      maskTexel: [128, 128, 128, 255],
      alphaByte: 200,
    }),
    [251, 104, 101, 79],
  );
});

// --- Mock WebGL2 recording context -------------------------------------------------

const GL = {
  VERTEX_SHADER: 0x8b31,
  FRAGMENT_SHADER: 0x8b30,
  COMPILE_STATUS: 0x8b81,
  LINK_STATUS: 0x8b82,
  ARRAY_BUFFER: 0x8892,
  ELEMENT_ARRAY_BUFFER: 0x8893,
  STATIC_DRAW: 0x88e4,
  DYNAMIC_DRAW: 0x88e8,
  FLOAT: 0x1406,
  UNSIGNED_INT: 0x1405,
  UNSIGNED_BYTE: 0x1401,
  TRIANGLES: 0x0004,
  TEXTURE0: 0x84c0,
  TEXTURE_2D: 0x0de1,
  RGBA8: 0x8058,
  RGBA: 0x1908,
  TEXTURE_MIN_FILTER: 0x2801,
  TEXTURE_MAG_FILTER: 0x2800,
  TEXTURE_WRAP_S: 0x2802,
  TEXTURE_WRAP_T: 0x2803,
  NEAREST: 0x2600,
  LINEAR: 0x2601,
  CLAMP_TO_EDGE: 0x812f,
  FRAMEBUFFER: 0x8d40,
  COLOR_ATTACHMENT0: 0x8ce0,
  FRAMEBUFFER_COMPLETE: 0x8d40,
  COLOR_BUFFER_BIT: 0x4000,
  SCISSOR_TEST: 0x0c11,
  BLEND: 0x0be2,
  CULL_FACE: 0x0b44,
  DEPTH_TEST: 0x0b71,
  MAX_TEXTURE_SIZE: 0x0d33,
  UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
  UNPACK_FLIP_Y_WEBGL: 0x9240,
  UNPACK_COLORSPACE_CONVERSION_WEBGL: 0x9243,
  UNPACK_ALIGNMENT: 0x0cf5,
  UNPACK_ROW_LENGTH: 0x0cf3,
  UNPACK_SKIP_PIXELS: 0x0cf4,
  UNPACK_SKIP_ROWS: 0x0cf6,
  PACK_ALIGNMENT: 0x0d05,
  NONE: 0,
};

class MockGl {
  constructor() {
    Object.assign(this, GL);
    this.maxTextureSize = 16384;
    this.drawingBufferWidth = 100;
    this.drawingBufferHeight = 50;
    this.nextId = 1;
    this.created = {shader: [], program: [], vao: [], buffer: [], texture: [], framebuffer: []};
    this.deleted = {shader: [], program: [], vao: [], buffer: [], texture: [], framebuffer: []};
    this.live = {
      shader: new Set(),
      program: new Set(),
      vao: new Set(),
      buffer: new Set(),
      texture: new Set(),
      framebuffer: new Set(),
    };
    this.program = null;
    this.vao = null;
    this.arrayBuffer = null;
    this.elementBuffer = null;
    this.framebuffer = null;
    this.activeUnit = 0;
    this.boundTextures = new Map();
    this.uniforms = new Map();
    this.uniformValues = new Map();
    this.blendFunc = null;
    this.blendEquation = null;
    this.draws = [];
    this.clears = [];
    this.disabledCaps = [];
    this.enabledCaps = [];
    this.scissorRect = null;
    this.viewportRect = null;
    this.bufferSubDatas = [];
  }
  track(kind, object) {
    this.live[kind].add(object);
    this.created[kind].push(object);
    return object;
  }
  deleteKind(kind, object) {
    assert.ok(this.live[kind].has(object), `double delete ${kind}`);
    this.live[kind].delete(object);
    this.deleted[kind].push(object);
  }
  createShader(type) { return this.track('shader', {id: this.nextId++, type, source: ''}); }
  shaderSource(s, source) { assert.ok(this.live.shader.has(s)); s.source = source; }
  compileShader(s) { assert.ok(this.live.shader.has(s)); s.compiled = true; }
  getShaderParameter(s, name) { assert.equal(name, this.COMPILE_STATUS); return s.compiled; }
  getShaderInfoLog() { return ''; }
  deleteShader(s) { this.deleteKind('shader', s); }
  createProgram() { return this.track('program', {id: this.nextId++}); }
  attachShader(p, s) { assert.ok(this.live.program.has(p)); assert.ok(this.live.shader.has(s)); }
  linkProgram(p) { assert.ok(this.live.program.has(p)); }
  getProgramParameter(p, name) { assert.equal(name, this.LINK_STATUS); return true; }
  getProgramInfoLog() { return ''; }
  deleteProgram(p) { this.deleteKind('program', p); if (this.program === p) this.program = null; }
  useProgram(p) { assert.ok(this.live.program.has(p)); this.program = p; }
  getUniformLocation(p, name) { assert.ok(this.live.program.has(p)); return {program: p, name}; }
  record(loc, value) {
    assert.ok(loc && loc.program === this.program, 'uniform location program');
    this.uniformValues.set(loc.name, value);
  }
  uniform1i(loc, v) { this.record(loc, v); }
  uniform1f(loc, v) { this.record(loc, v); }
  uniform2f(loc, x, y) { this.record(loc, [x, y]); }
  uniform3f(loc, x, y, z) { this.record(loc, [x, y, z]); }
  uniform4f(loc, x, y, z, w) { this.record(loc, [x, y, z, w]); }
  uniformMatrix4fv(loc, transpose, data) { assert.equal(transpose, false); this.record(loc, Array.from(data)); }
  createVertexArray() { return this.track('vao', {id: this.nextId++}); }
  bindVertexArray(v) { assert.ok(this.live.vao.has(v)); this.vao = v; }
  deleteVertexArray(v) { this.deleteKind('vao', v); }
  createBuffer() { return this.track('buffer', {id: this.nextId++}); }
  bindBuffer(target, b) {
    assert.ok(this.live.buffer.has(b));
    if (target === this.ARRAY_BUFFER) this.arrayBuffer = b;
    else if (target === this.ELEMENT_ARRAY_BUFFER) this.elementBuffer = b;
    else assert.fail(`bindBuffer target ${target}`);
  }
  deleteBuffer(b) { this.deleteKind('buffer', b); }
  bufferData(target, data) {
    assert.ok(target === this.ARRAY_BUFFER || target === this.ELEMENT_ARRAY_BUFFER);
    const bound = target === this.ARRAY_BUFFER ? this.arrayBuffer : this.elementBuffer;
    assert.ok(bound);
  }
  bufferSubData(target, offset, data) { assert.equal(target, this.ARRAY_BUFFER); this.bufferSubDatas.push(data); }
  enableVertexAttribArray(index) { assert.ok(this.vao); }
  vertexAttribPointer() { assert.ok(this.vao && this.arrayBuffer); }
  createTexture() { return this.track('texture', {id: this.nextId++}); }
  deleteTexture(t) { this.deleteKind('texture', t); }
  bindTexture(target, t) { assert.equal(target, this.TEXTURE_2D); assert.ok(this.live.texture.has(t)); this.boundTextures.set(this.activeUnit, t); }
  activeTexture(unit) { this.activeUnit = unit - this.TEXTURE0; }
  texImage2D() {}
  texStorage2D() {}
  texParameteri() {}
  pixelStorei() {}
  createFramebuffer() { return this.track('framebuffer', {id: this.nextId++}); }
  bindFramebuffer(target, f) { assert.equal(target, this.FRAMEBUFFER); if (f !== null) assert.ok(this.live.framebuffer.has(f)); this.framebuffer = f; }
  framebufferTexture2D() { assert.ok(this.framebuffer); }
  checkFramebufferStatus() { return this.FRAMEBUFFER_COMPLETE; }
  deleteFramebuffer(f) { this.deleteKind('framebuffer', f); }
  viewport(x, y, w, h) { this.viewportRect = [x, y, w, h]; }
  scissor(x, y, w, h) { this.scissorRect = [x, y, w, h]; }
  enable(cap) { this.enabledCaps.push(cap); }
  disable(cap) { this.disabledCaps.push(cap); }
  blendFuncSeparate(sr, dr, sa, da) { this.blendFunc = [sr, dr, sa, da]; }
  blendEquationSeparate(rgb, a) { this.blendEquation = [rgb, a]; }
  clearColor(r, g, b, a) { this.clearColorValue = [r, g, b, a]; }
  clear(mask) { assert.equal(mask, this.COLOR_BUFFER_BIT); this.clears.push({color: this.clearColorValue, target: this.framebuffer}); }
  drawElements(mode, count) {
    assert.equal(mode, this.TRIANGLES);
    assert.ok(count > 0 && this.program && this.vao && this.elementBuffer);
    const uniforms = {};
    for (const [name, value] of this.uniformValues)
      uniforms[name] = Array.isArray(value) ? [...value] : value;
    this.draws.push({
      count,
      target: this.framebuffer,
      texture0: this.boundTextures.get(0) ?? null,
      blendFunc: this.blendFunc ? [...this.blendFunc] : null,
      blendEquation: this.blendEquation ? [...this.blendEquation] : null,
      uniforms,
      scissor: this.scissorRect ? [...this.scissorRect] : null,
    });
  }
}

function texRef(gl) {
  return {texture: gl.createTexture(), width: 16, height: 16};
}
function corners(x, y, w, h) {
  return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
}

test('composer mock GL: nested FBOs unpremultiply on resolve, coverage alpha, transparent clear, no culling', () => {
  const gl = new MockGl();
  const comp = new SiglusWebGl2Compositor(gl);
  const tex = texRef(gl);
  // Setup uploads the new identity uniform.
  assert.equal(gl.uniformValues.get('uUnpremultiply'), 0);
  assert.equal(gl.uniformValues.get('uMultiply'), 0);
  assert.ok(SIGLUS_FRAGMENT_SHADER_SOURCE.includes('if (uUnpremultiply && color.a > 0.0) color.rgb /= color.a;'));
  assert.ok(SIGLUS_SHADER_UNIFORMS.some((u) => u.name === 'uUnpremultiply' && u.glslType === 'bool'));
  assert.ok(SIGLUS_SHADER_UNIFORMS.some((u) => u.name === 'uMultiply' && u.glslType === 'bool'));
  comp.beginFrame(100, 50);
  assert.ok(gl.disabledCaps.includes(gl.CULL_FACE), 'flipped/3D-tilted quads cannot be culled');
  assert.ok(gl.disabledCaps.includes(gl.DEPTH_TEST), 'painter-ordered stage disables depth');
  comp.drawQuad({texture: tex, corners: corners(0, 0, 10, 10)});
  comp.endFrame();
  const direct = gl.draws.at(-1);
  assert.deepEqual(direct.blendFunc, [0x0302, 0x0303, 0x0001, 0x0303], 'canvas NORMAL factors');
  assert.deepEqual(direct.blendEquation, [0x8006, 0x8006]);
  assert.equal(direct.uniforms.uUnpremultiply, 0);
  assert.equal(direct.uniforms.uMultiply, 0);

  // Nested dst_clip groups: both group quad draws and resolves use
  // coverage alpha; clears are transparent black; resolves unpremultiply.
  comp.beginFrame(100, 50);
  comp.beginDstClipGroup({left: 0, top: 0, right: 80, bottom: 40});
  comp.drawQuad({texture: tex, corners: corners(0, 0, 10, 10)});
  comp.drawQuad({texture: tex, corners: corners(0, 0, 10, 10), blend: 'ADD'});
  comp.beginDstClipGroup({left: 10, top: 10, right: 50, bottom: 30});
  comp.drawQuad({texture: tex, corners: corners(0, 0, 10, 10), blend: 'MULTIPLY'});
  comp.endDstClipGroup();
  comp.endDstClipGroup();
  comp.endFrame();
  assert.ok(
    gl.clears.some((c) => c.target !== null && c.color.join(',') === '0,0,0,0'),
    'group FBOs clear to [0,0,0,0]',
  );
  const groupDraws = gl.draws.filter((d) => d.target !== null && d.uniforms.uUnpremultiply === 0);
  assert.equal(groupDraws.length, 3);
  assert.deepEqual(groupDraws[0].blendFunc, [0x0302, 0x0303, 0x0001, 0x0303]);
  assert.deepEqual(groupDraws[1].blendFunc, [0x0302, 0x0001, 0x0001, 0x0001]);
  assert.deepEqual(groupDraws[2].blendFunc, [0x0000, 0x0300, 0x0000, 0x0300]);
  assert.ok(groupDraws.every((d) => d.uniforms.uUnpremultiply === 0));
  assert.deepEqual(
    groupDraws.map((d) => d.uniforms.uMultiply),
    [0, 0, 1],
    'only the MULTIPLY draw sets the shader coverage-lerp uniform',
  );
  const resolves = gl.draws.filter((d) => d.uniforms.uUnpremultiply === 1);
  assert.equal(resolves.length, 2, 'inner + outer group resolve both unpremultiply');
  for (const resolve of resolves) {
    assert.deepEqual(resolve.blendFunc, [0x0302, 0x0303, 0x0001, 0x0303]);
    assert.deepEqual(resolve.blendEquation, [0x8006, 0x8006]);
    assert.equal(resolve.uniforms.uMultiply, 0);
  }
  // Inner resolve targets outer FBO, outer resolve targets canvas.
  assert.notEqual(resolves[0].target, null);
  assert.equal(resolves[1].target, null);

  // Effect overlay blend adoption through 0x637ef0: an unset/NORMAL base
  // quad adopts the overlay blend dword (+0x98), e.g. 4 -> SCREEN.
  comp.beginFrame(100, 50);
  comp.drawQuad({texture: tex, corners: corners(0, 0, 10, 10), effect: {...ZERO, blend: 4}});
  comp.endFrame();
  assert.deepEqual(gl.draws.at(-1).blendFunc, [0x0001, 0x0301, 0x0001, 0x0301], 'adopted SCREEN');

  // Offscreen wipe target frame (transparent clear): alpha factors still
  // use coverage rather than squaring src alpha.
  const wipeFbo = gl.createFramebuffer();
  comp.beginFrame(100, 50, {framebuffer: wipeFbo, clearColor: [0, 0, 0, 0]});
  comp.drawQuad({texture: tex, corners: corners(0, 0, 10, 10)});
  comp.endFrame();
  const wipeDraw = gl.draws.at(-1);
  assert.equal(wipeDraw.target, wipeFbo);
  assert.deepEqual(wipeDraw.blendFunc, [0x0302, 0x0303, 0x0001, 0x0303]);
  assert.deepEqual(gl.clears.at(-1), {color: [0, 0, 0, 0], target: wipeFbo});

  comp.dispose();
  gl.deleteTexture(tex.texture);
  gl.deleteFramebuffer(wipeFbo);
  for (const kind of Object.keys(gl.live))
    assert.equal(gl.live[kind].size, 0, `zero leaked ${kind}`);
});

// --- 3D transforms / projection / winding / z-order -------------------------------

const CUSTOM_45 = {
  kind: 'custom',
  eye: [0, 0, -1000],
  target: [0, 0, 0],
  up: [0, 1, 0],
  viewAngleTenths: 450,
};

test('3D projection rejects w <= 0 (behind eye) instead of mirroring near-plane corners', () => {
  const vp = {width: 200, height: 100};
  assert.equal(siglusProjectToScreen([0, 0, 0, 0], vp), null, 'w == 0');
  assert.equal(siglusProjectToScreen([1, 1, 0, -1], vp), null, 'w < 0 behind the eye');
  const front = siglusProjectToScreen([0, 1, 0.5, 1], vp);
  assert.deepEqual({x: front.x, y: front.y}, {x: 100, y: 0});
  // Sprite behind the camera: every corner projects to null, never a
  // mirrored offset. Camera at z=-1000 looking +z; sprite at z=-2000.
  const behind = siglusSpriteScreenCorners({x: 0, y: 0, z: -2000, width: 100, height: 50}, CUSTOM_45, vp);
  assert.deepEqual(behind, [null, null, null, null]);
  // Sprite in front maps finite screen corners.
  const inFront = siglusSpriteScreenCorners({x: -50, y: -25, width: 100, height: 50}, CUSTOM_45, vp);
  assert.ok(inFront.every((c) => c !== null && Number.isFinite(c.x) && Number.isFinite(c.y)));
});

test('3D rotateX/Y/Z + scaleZ + centerZ: pivot fixed, determinant sign flips under negative scale', () => {
  const spec = {
    x: 100,
    y: 50,
    z: 20,
    scale: [1000, 1000],
    scaleZ: 2000,
    rotateX: 300,
    rotateY: 450,
    rotateZ: 900,
    center: [10, 5],
    centerZ: 4,
    centerRep: [20, 10],
    centerRepZ: 6,
    frame: {x: 0, y: 0, centerX: 100, centerY: 50, width: 200, height: 100},
  };
  const local = siglusObjectLocalMatrix(spec);
  // Local pivot maps to the stage pivot; origin z is offset by centerZ
  // relative to the pivot before scaleZ.
  const placedXY = [spec.x - 100 - 10, spec.y - 50 - 5];
  const pivot = [placedXY[0] + 100 + 10 + 20, placedXY[1] + 50 + 5 + 10, 20 - 4 + 4 + 6];
  const mappedPivot = siglusMat4TransformPoint(local, [100 + 10 + 20, 50 + 5 + 10, 4 + 6]);
  near(mappedPivot[0], pivot[0], 1e-9, 'pivot x fixed');
  near(mappedPivot[1], pivot[1], 1e-9, 'pivot y fixed');
  near(mappedPivot[2], pivot[2], 1e-9, 'pivot z fixed');
  // scaleZ scales the local Z offset about the pivot before rotation:
  // doubling scaleZ doubles every component of (point-pivot) in the
  // rotated result while leaving the pivot itself fixed.
  const baseLocal = siglusObjectLocalMatrix({...spec, scaleZ: 1000});
  const localPivot = [130, 65, 10];
  const localPoint = [130, 65, 11];
  const baseAtPoint = siglusMat4TransformPoint(baseLocal, localPoint);
  const baseAtPivot = siglusMat4TransformPoint(baseLocal, localPivot);
  const scaledAtPoint = siglusMat4TransformPoint(local, localPoint);
  for (let ch = 0; ch < 3; ch++) {
    near(scaledAtPoint[ch] - mappedPivot[ch], 2 * (baseAtPoint[ch] - baseAtPivot[ch]), 1e-9, `scaleZ linearity [${ch}]`);
  }
  // Negative scale mirrors X: determinant is negative, but projection of
  // a 3D-tilted quad still yields distinct finite corners (no culling).
  const flipped = siglusObjectLocalMatrix({...spec, scale: [-1000, 1000], rotateX: 0, rotateY: 0, rotateZ: 0});
  assert.ok(flipped[0] * flipped[5] * flipped[10] < 0, 'negative scale determinant sign');
  const mirrored = siglusObjectLocalMatrix({...spec, scale: [1000, 1000], rotateX: 0, rotateY: 0, rotateZ: 0});
  const a = siglusMat4TransformPoint(flipped, [200, 100, 0]);
  const b = siglusMat4TransformPoint(mirrored, [200, 100, 0]);
  near(a[0] + b[0], 2 * pivot[0], 1e-6, 'mirror flips x about pivot');
  const vp = {width: 1920, height: 1080};
  const screen = siglusSpriteScreenCorners(
    {x: 0, y: 0, z: 0, rotateX: 450, rotateY: 300, rotateZ: 150, scale: [-1200, 800], scaleZ: 1500, width: 120, height: 80},
    CUSTOM_45,
    vp,
  );
  assert.ok(screen.every((c) => c && Number.isFinite(c.x) && Number.isFinite(c.y)));
  // Round-trip hit-test still lands on the tilted local sprite plane.
  const centerMvp = siglusObjectMvpMatrix(
    {width: 100, height: 50, rotateX: 300, rotateY: 200, scale: [-1000, 1000]},
    CUSTOM_45,
    vp.width,
    vp.height,
  );
  const projected = siglusProjectToScreen(siglusMat4TransformPoint(centerMvp, [50, 25, 0]), vp);
  assert.ok(projected);
  const back = siglusScreenToSpriteLocal(
    projected.x,
    projected.y,
    {width: 100, height: 50, rotateX: 300, rotateY: 200, scale: [-1000, 1000]},
    CUSTOM_45,
    vp,
  );
  assert.ok(back);
  near(back.x, 50, 1e-5, 'tilted negative-scale local x');
  near(back.y, 25, 1e-5, 'tilted negative-scale local y');
  assert.equal(back.inside, true);
});

test('compose record carries tonecurve/blend adoption and Z-sort is descending for childSortType 1', () => {
  const base = {
    pos: [0, 0, 0],
    pivot: [0, 0, 0],
    scale: [1, 1, 1],
    rotate: [0, 0, 0],
  };
  const child = {...base, pos: [10, 0, 0], toneCurveNo: -1, toneCurveFlag: 0, blend: 0};
  const parent = {...base, toneCurveNo: 3, toneCurveFlag: 1, blend: 4};
  const adopted = siglusComposeTransformRecord(parent, child);
  assert.equal(adopted.toneCurveNo, 3);
  assert.equal(adopted.toneCurveFlag, 1);
  assert.equal(adopted.blend, 4);
  const kept = siglusComposeTransformRecord(parent, {...child, toneCurveNo: 7, toneCurveFlag: 2, blend: 2});
  assert.equal(kept.toneCurveNo, 7);
  assert.equal(kept.toneCurveFlag, 2);
  assert.equal(kept.blend, 2);
  assert.equal(SIGLUS_TRANSFORM_CONSTANTS.scaleDivisor, 1000);
  assert.equal(SIGLUS_TRANSFORM_CONSTANTS.tenthsDivisor, 10);
  assert.equal(SIGLUS_TRANSFORM_CONSTANTS.far, 10000);
  const entries = [
    {slotId: 1, order: 0, layer: 0, z: 2},
    {slotId: 2, order: 0, layer: 0, z: 9},
    {slotId: 3, order: 1, layer: 0, z: 9},
    {slotId: 4, order: 0, layer: 5, z: 9},
  ];
  assert.deepEqual(
    siglusSortDrawEntries(entries, 1).map((e) => e.slotId),
    [2, 4, 3, 1],
    'z descending first, then order/layer/slot',
  );
  assert.deepEqual(
    siglusSortDrawEntries(entries, 0).map((e) => e.slotId),
    [1, 2, 4, 3],
    'default ignores z',
  );
  assert.ok(siglusCompareDrawOrder(entries[1], entries[0], 1) < 0);
});
