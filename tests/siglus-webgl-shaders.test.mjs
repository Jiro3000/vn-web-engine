import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  SIGLUS_ATTRIBUTE_LOCATIONS,
  SIGLUS_BLEND_GL_STATES,
  SIGLUS_FRAGMENT_SHADER_SOURCE,
  SIGLUS_GL_ENUM,
  SIGLUS_MONO_WEIGHTS,
  SIGLUS_SHADER_SOURCE_VA,
  SIGLUS_SHADER_UNIFORMS,
  SIGLUS_TEXTURE_UNITS,
  SIGLUS_VERTEX_SHADER_SOURCE,
  siglusBlendGlState,
  siglusBlendPixel,
  siglusComposeShaderEffectBytes,
  siglusFloatToByte,
  siglusMaskTexelAt,
  siglusShaderConstants,
  siglusShadePixel,
  siglusToneCurveIndex,
} from '../dist/engines/siglus/webgl/shaders.js';
import {SIGLUS_COMPOSER_VA} from '../dist/engines/siglus/webgl/composer.js';
import {SIGLUS_WIPE_VA} from '../dist/engines/siglus/webgl/wipes.js';
import {
  SIGLUS_WEBGL_PROBE_CATEGORIES,
  SIGLUS_WEBGL_PROBE_VA,
  buildSiglusWebGlProbeFixture,
  createSeededRandom,
  pageMain as siglusWebGlProbePageMain,
} from '../tools/probe-siglus-webgl2.mjs';

/**
 * WebGL shader tests: PE pins for the native HLSL strings, constant
 * builders, effect composer and blend setter, plus exact-byte CPU
 * oracle expectations hand-derived from that native math. No wall
 * clock is read anywhere in this file.
 */
const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const optional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);

function openAnemoi() {
  const bytes = fs.readFileSync(exe);
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
  );
  const image = PeImage.parse(bytes);
  assert.equal(image.imageBase, 0x400000n);
  const offset = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
  const u32 = (va) => bytes.readUInt32LE(offset(va, 4));
  const f32 = (va) => bytes.readFloatLE(offset(va, 4));
  const bodyHash = (va, size) => {
    const start = offset(va, size);
    return createHash('sha256')
      .update(bytes.subarray(start, start + size))
      .digest('hex');
  };
  return {u32, f32, bodyHash};
}

test('PE pins: effect HLSL strings, compose leaf and blend setter bodies', {skip: optional}, () => {
  const {bodyHash, u32, f32} = openAnemoi();
  // Native shader-name constructors push these VAs (0x7250af stage A,
  // 0x72514f stage B); the strings themselves are the source of truth.
  assert.equal(SIGLUS_SHADER_SOURCE_VA.mrbd, 0xa83fa0);
  assert.equal(
    bodyHash(0xa83fa0, 272),
    'd34499d5019cde595c7833720ada9b320d9670e45bc81e07be0f967c0ce80a34',
  );
  assert.equal(
    bodyHash(0xa840c0, 133),
    '5291368eb1ce9184d8d630cd2b6f7be8afd7ea98a2042ba94776e206189b9a8e',
  );
  assert.equal(
    bodyHash(0xa84148, 125),
    'd3054b1bc71e48f8981b4c7ec6f6b62235469961bcb146c4f329658d9777c173',
  );
  assert.equal(
    bodyHash(0xa83f68, 40),
    'b63f944c881d4cdc703ce78d3b2f4754abf0338ed8833128ae5925e37ec55ece',
  );
  // Compose leaf 0x637ef0 (magic 0x80808081 at 0x63809d, 0xfe01 tint
  // immediate at 0x638193) and blend setter 0x70e010 (blend dword at
  // record +0x98: `mov eax, [eax+0x98]` operand at 0x70e018).
  assert.equal(
    bodyHash(0x637ef0, 0x454),
    'acfb9012751fc2a85e0d1451a99d5a244a124d59f53fed48a84a26ec1499c3aa',
  );
  assert.equal(u32(0x63809e), 0x80808081);
  assert.equal(u32(0x638193), 0xfe01);
  assert.equal(
    bodyHash(0x70e010, 0x18d),
    'fcd7f5698cbbdb9fb399f2369e38dee4dcb54e8b178c3ae96fc6a2afbaacbff6',
  );
  assert.equal(u32(0x70e018), 0x98);
  // g_C0/g_C1 builder snippet (255.0 divisor at 0x70e7c5) and the
  // device default state block (NORMAL blend + alpha test defaults).
  assert.equal(
    bodyHash(0x70e7c5, 0x50),
    '13e31caa8957f56692b04bf244c897f39cf58f7ebc35a3308b981f0bdc0aab84',
  );
  assert.equal(
    bodyHash(0x709fc0, 0x100),
    '77ec751c57f4d676a55e1e99baa3fdf3bf611709ffaf96a2f4e71508c7c0f139',
  );
  // Sprite->record copy feeding the +0x79..+0x83 effect bytes.
  assert.equal(
    bodyHash(0x638800, 0x190),
    '3bb0bb32b031a8ad6ed37d0d7a0c9d94ca5ca94c621ef7d9fd86c565cf24cd98',
  );
  // /255 constants: scalar 255.0 at 0xa86e08, float4 at 0xa876d0.
  assert.equal(f32(0xa86e08), 255);
  assert.deepEqual([0xa876d0, 0xa876d4, 0xa876d8, 0xa876dc].map(f32), [255, 255, 255, 255]);
  // g_Mono f32 bits in a compiled tonecurve blob (file 0x7e15fc).
  const weights = new Float32Array([0.2989, 0.5886, 0.1145, 0]);
  assert.deepEqual(
    [u32(0x4f527fc), u32(0x4f527fc + 4), u32(0x4f527fc + 8), u32(0x4f527fc + 12)],
    [...new Uint32Array(weights.buffer)],
  );
});

test('GLSL sources: ES 3.00 shape, attribute locations and uniform layout', () => {
  assert.ok(SIGLUS_VERTEX_SHADER_SOURCE.startsWith('#version 300 es\n'));
  assert.ok(SIGLUS_FRAGMENT_SHADER_SOURCE.startsWith('#version 300 es\n'));
  assert.equal(SIGLUS_VERTEX_SHADER_SOURCE.includes('gl_FragColor'), false);
  assert.equal(SIGLUS_FRAGMENT_SHADER_SOURCE.includes('texture2D'), false);
  assert.ok(SIGLUS_FRAGMENT_SHADER_SOURCE.includes('out vec4 outColor;'));
  // Fixed attribute locations mirror SIGLUS_ATTRIBUTE_LOCATIONS.
  for (const [name, location] of Object.entries(SIGLUS_ATTRIBUTE_LOCATIONS)) {
    const attr = {position: 'aPosition', uv: 'aUv', color: 'aColor'}[name];
    assert.ok(
      SIGLUS_VERTEX_SHADER_SOURCE.includes(`layout(location = ${location}) in vec4 ${attr}`) ||
        SIGLUS_VERTEX_SHADER_SOURCE.includes(`layout(location = ${location}) in vec2 ${attr}`),
      `vertex attribute ${attr} at location ${location}`,
    );
  }
  // Every declared uniform is in the layout table, and vice versa
  // (uMvp has no fragment declaration; the rest have no vertex one).
  const declared = (src, kind) =>
    [...src.matchAll(new RegExp(`uniform\\s+\\w+\\s+(\\w+)`, 'g'))].map((m) => m[1]);
  assert.deepEqual(declared(SIGLUS_VERTEX_SHADER_SOURCE), ['uMvp']);
  assert.deepEqual(
    declared(SIGLUS_FRAGMENT_SHADER_SOURCE),
    SIGLUS_SHADER_UNIFORMS.filter((u) => u.name !== 'uMvp').map((u) => u.name),
  );
  assert.deepEqual(SIGLUS_TEXTURE_UNITS, {texture: 0, mask: 1, toneCurve: 2});
  const unitByUniform = {uTexture: 'texture', uMask: 'mask', uToneCurve: 'toneCurve'};
  for (const u of SIGLUS_SHADER_UNIFORMS.filter((x) => x.textureUnit !== undefined)) {
    assert.equal(u.textureUnit, SIGLUS_TEXTURE_UNITS[unitByUniform[u.name]]);
  }
  assert.ok(Object.isFrozen(SIGLUS_SHADER_UNIFORMS));
});

test('GLSL fragment mirrors the native stage order and alpha reset', () => {
  const src = SIGLUS_FRAGMENT_SHADER_SOURCE;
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
    'discard',
  ];
  let at = -1;
  for (const needle of order) {
    const next = src.indexOf(needle);
    assert.ok(next > at, `stage fragment ${needle} appears in order`);
    at = next;
  }
  // Both effect stages restore the texel alpha (HLSL `color.a = org.a`).
  assert.equal(src.split('color.a = org.a').length - 1, 2);
});

test('blend descriptors match setter 0x70e010 for all five modes', () => {
  // RGB factors are the native D3D9 setter 0x70e010 values; alpha uses
  // straight-source coverage factors via blendFuncSeparate (ONE for
  // NORMAL/ADD/REVSUBTRACT) instead of squaring destination alpha.
  const expected = {
    NORMAL: [
      0,
      'SRCALPHA',
      'INVSRCALPHA',
      'ADD',
      SIGLUS_GL_ENUM.SRC_ALPHA,
      SIGLUS_GL_ENUM.ONE_MINUS_SRC_ALPHA,
      SIGLUS_GL_ENUM.FUNC_ADD,
      SIGLUS_GL_ENUM.ONE,
      SIGLUS_GL_ENUM.ONE_MINUS_SRC_ALPHA,
    ],
    ADD: [
      1,
      'SRCALPHA',
      'ONE',
      'ADD',
      SIGLUS_GL_ENUM.SRC_ALPHA,
      SIGLUS_GL_ENUM.ONE,
      SIGLUS_GL_ENUM.FUNC_ADD,
      SIGLUS_GL_ENUM.ONE,
      SIGLUS_GL_ENUM.ONE,
    ],
    REVSUBTRACT: [
      2,
      'SRCALPHA',
      'ONE',
      'REVSUBTRACT',
      SIGLUS_GL_ENUM.SRC_ALPHA,
      SIGLUS_GL_ENUM.ONE,
      SIGLUS_GL_ENUM.FUNC_REVERSE_SUBTRACT,
      SIGLUS_GL_ENUM.ONE,
      SIGLUS_GL_ENUM.ONE,
    ],
    MULTIPLY: [
      3,
      'ZERO',
      'SRCCOLOR',
      'ADD',
      SIGLUS_GL_ENUM.ZERO,
      SIGLUS_GL_ENUM.SRC_COLOR,
      SIGLUS_GL_ENUM.FUNC_ADD,
      SIGLUS_GL_ENUM.ZERO,
      SIGLUS_GL_ENUM.SRC_COLOR,
    ],
    SCREEN: [
      4,
      'ONE',
      'INVSRCCOLOR',
      'ADD',
      SIGLUS_GL_ENUM.ONE,
      SIGLUS_GL_ENUM.ONE_MINUS_SRC_COLOR,
      SIGLUS_GL_ENUM.FUNC_ADD,
      SIGLUS_GL_ENUM.ONE,
      SIGLUS_GL_ENUM.ONE_MINUS_SRC_COLOR,
    ],
  };
  for (const [
    mode,
    [native, srcName, dstName, opName, srcRgb, dstRgb, equation, srcAlpha, dstAlpha],
  ] of Object.entries(expected)) {
    const s = SIGLUS_BLEND_GL_STATES[mode];
    assert.equal(s.mode, mode);
    assert.equal(s.nativeBlend, native, `${mode} native index`);
    assert.equal(s.srcBlendName, srcName);
    assert.equal(s.dstBlendName, dstName);
    assert.equal(s.blendOpName, opName);
    assert.equal(s.srcRgb, srcRgb);
    assert.equal(s.dstRgb, dstRgb);
    assert.equal(s.srcAlpha, srcAlpha, `${mode} straight-alpha source factor`);
    assert.equal(s.dstAlpha, dstAlpha, `${mode} straight-alpha destination factor`);
    assert.equal(s.equationRgb, equation);
    assert.equal(s.equationAlpha, equation);
    assert.equal(siglusBlendGlState(native), s, 'index lookup');
    assert.equal(siglusBlendGlState(mode), s, 'name lookup');
    assert.ok(Object.isFrozen(s));
  }
  // Out-of-range native indices take the NORMAL default path (0x70e128).
  assert.equal(siglusBlendGlState(99).mode, 'NORMAL');
  assert.equal(siglusBlendGlState(-1).mode, 'NORMAL');
  assert.equal(siglusBlendGlState(0).mode, 'NORMAL');
});

test('constant packing divides bytes by 255 and wraps to the low byte', () => {
  assert.deepEqual(siglusShaderConstants({mono: 255, reverse: 128, bright: 51}), {
    c0: [1, 128 / 255, 51 / 255, 0],
    c1: [0, 0, 0, 0],
    c2: [0, 0, 0],
  });
  // Record bytes are low bytes of the int currents (0x6388e6 movzx).
  assert.deepEqual(siglusShaderConstants({mono: 300}).c0, [44 / 255, 0, 0, 0]);
  assert.deepEqual(siglusShaderConstants({colorR: 10, colorRate: 20, addG: 30}), {
    c0: [0, 0, 0, 0],
    c1: [10 / 255, 0, 0, 20 / 255],
    c2: [0, 30 / 255, 0],
  });
  assert.deepEqual([...SIGLUS_MONO_WEIGHTS], [0.2989, 0.5886, 0.1145]);
});

const ZERO_EFFECT = {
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

test('0x637ef0 fold: screen bytes, idiv tint weights, saturating adds', () => {
  // mono 100 screen-blended with 100 is 161, not 200 (0x6380b1).
  const folded = siglusComposeShaderEffectBytes(
    {...ZERO_EFFECT, mono: 100, colorRate: 128, addR: 250, transparency: 200},
    {...ZERO_EFFECT, mono: 100, colorR: 255, colorRate: 128, addR: 10, transparency: 100},
  );
  assert.equal(folded.mono, 161);
  // wSrc = trunc(128*65025 / (65025-127*127)) = 170; channel 255*170/255.
  assert.equal(folded.colorR, 170);
  assert.equal(folded.colorRate, 192);
  assert.equal(folded.addR, 255);
  assert.equal(folded.transparency, 78);
  // Both rates zero: tint bytes are kept verbatim, rate stays zero.
  const kept = siglusComposeShaderEffectBytes(
    {...ZERO_EFFECT, colorR: 77},
    {...ZERO_EFFECT, colorR: 200},
  );
  assert.equal(kept.colorR, 77);
  assert.equal(kept.colorRate, 0);
  // Full-rate source tint replaces the destination tint (wSrc = 255).
  const replaced = siglusComposeShaderEffectBytes(
    {...ZERO_EFFECT, colorR: 10},
    {...ZERO_EFFECT, colorR: 200, colorRate: 255},
  );
  assert.equal(replaced.colorR, 200);
  assert.equal(replaced.colorRate, 255);
});

function shade(texel, color = {}, extra = {}) {
  return siglusShadePixel({texel, color, ...extra});
}

test('oracle stage A: mono from the original texel, reverse, bright/dark', () => {
  // dot(g_Mono, org) for [200,100,50] = 124.365 -> byte 124.
  assert.deepEqual(shade([200, 100, 50, 255], {mono: 255}), [124, 124, 124, 255]);
  assert.deepEqual(shade([200, 100, 50, 255], {mono: 128}), [162, 112, 87, 255]);
  assert.deepEqual(shade([200, 100, 50, 255], {reverse: 255}), [55, 155, 205, 255]);
  // Reverse + mono: mono target is dotted from the ORIGINAL pixel
  // (0xa83fa0), so the result is still 124 — a sequential pipeline
  // that dotted the reversed colour would produce 131.
  assert.deepEqual(shade([200, 100, 50, 255], {reverse: 255, mono: 255}), [124, 124, 124, 255]);
  assert.deepEqual(shade([10, 20, 30, 255], {bright: 51}), [61, 71, 81, 255]);
  assert.deepEqual(shade([100, 100, 100, 255], {dark: 51}), [49, 49, 49, 255]);
  // Alpha is restored from the texel after the adds subtract (0xa83fa0).
  assert.deepEqual(shade([200, 100, 50, 77], {dark: 255}), [0, 0, 0, 77]);
});

test('oracle stage B: tint lerp and adds; vertex rate and transparency', () => {
  assert.deepEqual(
    shade([200, 100, 50, 255], {colorR: 255, colorRate: 255, addG: 51}),
    [255, 51, 0, 255],
  );
  assert.deepEqual(
    shade([200, 100, 50, 255], {mono: 255, colorR: 255, colorRate: 128}),
    [190, 62, 62, 255],
  );
  assert.deepEqual(shade([200, 100, 50, 255], {}, {vertexColorRate: 0.5}), [100, 50, 25, 255]);
  assert.deepEqual(shade([200, 100, 50, 255], {}, {vertexRgb: [0.5, 1, 1]}), [100, 100, 50, 255]);
  assert.deepEqual(shade([200, 100, 50, 255], {}, {alphaByte: 128}), [200, 100, 50, 128]);
  // Neutral colour props are the identity (the 0x70e7d0 zero skip).
  assert.deepEqual(shade([1, 2, 3, 4], {}, {alphaRefByte: 0}), [1, 2, 3, 4]);
});

function toneCurve(kind, monochrome) {
  const channel = (fn) => Uint8Array.from({length: 256}, (_, i) => fn(i));
  const lut = kind === 'identity' ? (i) => i : (i) => 255 - i;
  return {channels: [channel(lut), channel(lut), channel(lut)], monochrome};
}

test('oracle tonecurve: mono mix then 256-entry LUT, alpha retained', () => {
  assert.equal(siglusToneCurveIndex(0), 0);
  assert.equal(siglusToneCurveIndex(0.5), 128);
  assert.equal(siglusToneCurveIndex(1), 255);
  assert.equal(siglusToneCurveIndex(-3), 0);
  assert.equal(siglusToneCurveIndex(2), 255);
  // Identity LUT with no mono mix is a byte-exact pass-through.
  assert.deepEqual(
    shade([200, 100, 50, 90], {}, {toneCurve: toneCurve('identity', 0)}),
    [200, 100, 50, 90],
  );
  // Inverted LUT inverts each channel; alpha unchanged.
  assert.deepEqual(
    shade([200, 100, 50, 90], {}, {toneCurve: toneCurve('inverted', 0)}),
    [55, 155, 205, 90],
  );
  // Full monochrome mix collapses to the luminance index (124 here).
  assert.deepEqual(
    shade([200, 100, 50, 255], {}, {toneCurve: toneCurve('identity', 1)}),
    [124, 124, 124, 255],
  );
  // Colour stages run before the tonecurve (DOM filter order):
  // bright +51 then invert gives [4,104,154]; the reverse order
  // would give [106,206,255].
  assert.deepEqual(
    shade([200, 100, 50, 255], {bright: 51}, {toneCurve: toneCurve('inverted', 0)}),
    [4, 104, 154, 255],
  );
});

test('oracle mask: texel fetch with offset, luminance factor, alpha test', () => {
  const mask = {
    width: 2,
    height: 2,
    data: Uint8Array.from([255, 255, 255, 255, 128, 128, 128, 255, 0, 0, 0, 255, 255, 0, 0, 128]),
  };
  assert.deepEqual(siglusMaskTexelAt(mask, 0, 0), [255, 255, 255, 255]);
  assert.deepEqual(siglusMaskTexelAt(mask, 1, 0), [128, 128, 128, 255]);
  assert.deepEqual(siglusMaskTexelAt(mask, 2, 0), [0, 0, 0, 0]);
  assert.deepEqual(siglusMaskTexelAt(mask, -1, 0), [0, 0, 0, 0]);
  // Caller-side offset: sprite texel (1,1) samples mask texel (1,1)
  // when the mask origin is offset by (0,0) from the sprite origin.
  assert.deepEqual(siglusMaskTexelAt(mask, 1 - 0, 1 - 0), [255, 0, 0, 128]);
  // White mask is neutral; mid-gray scales alpha by lum*alpha
  // (128/255 * 1.002 for the g_Mono weights): 200 -> 101.
  assert.deepEqual(
    shade([200, 100, 50, 200], {}, {maskTexel: [255, 255, 255, 255]}),
    [200, 100, 50, 200],
  );
  assert.deepEqual(
    shade([200, 100, 50, 200], {}, {maskTexel: [128, 128, 128, 255]}),
    [200, 100, 50, 101],
  );
  assert.deepEqual(shade([200, 100, 50, 200], {}, {maskTexel: [0, 0, 0, 0]}), null);
  // Native alpha test defaults: ref byte 1, GREATEREQUAL.
  assert.equal(shade([200, 100, 50, 0], {}), null);
  assert.deepEqual(shade([200, 100, 50, 0], {}, {alphaRefByte: 0}), [200, 100, 50, 0]);
});

test('oracle overlay: 0x637ef0 fold feeds the float chain', () => {
  // Base mono 100 folded with overlay mono 100 composes to 161 first.
  assert.deepEqual(
    shade([200, 100, 50, 255], {mono: 100}, {overlay: {...ZERO_EFFECT, mono: 100}}),
    [152, 115, 97, 255],
  );
  // Overlay transparency folds truncatingly into the alpha byte:
  // 200 * 100 / 255 = 78.
  assert.deepEqual(
    shade([200, 100, 50, 255], {}, {alphaByte: 200, overlay: {...ZERO_EFFECT, transparency: 100}}),
    [200, 100, 50, 78],
  );
});

test('blend oracle: straight-alpha GL equations for all five modes', () => {
  const dst = [10, 20, 30, 255];
  const src = [200, 100, 50, 128];
  assert.deepEqual(siglusBlendPixel(dst, src, 'NORMAL'), [105, 60, 40, 255]);
  assert.deepEqual(siglusBlendPixel(dst, src, 'ADD'), [110, 70, 55, 255]);
  assert.deepEqual(siglusBlendPixel(dst, src, 'REVSUBTRACT'), [0, 0, 5, 127]);
  assert.deepEqual(siglusBlendPixel(dst, src, 'MULTIPLY'), [8, 8, 6, 128]);
  assert.deepEqual(siglusBlendPixel(dst, src, 'SCREEN'), [202, 112, 74, 255]);
  // Numeric native indices resolve identically.
  assert.deepEqual(siglusBlendPixel(dst, src, 2), siglusBlendPixel(dst, src, 'REVSUBTRACT'));
  assert.deepEqual(siglusBlendPixel(dst, src, 99), siglusBlendPixel(dst, src, 'NORMAL'));
  // Opaque source replaces the destination under NORMAL.
  assert.deepEqual(siglusBlendPixel(dst, [1, 2, 3, 255], 'NORMAL'), [1, 2, 3, 255]);
  // Round-half-up byte conversion edges.
  assert.equal(siglusFloatToByte(0), 0);
  assert.equal(siglusFloatToByte(0.5), 128);
  assert.equal(siglusFloatToByte(-1), 0);
  assert.equal(siglusFloatToByte(2), 255);
});

test('synthetic WebGL2 probe fixture: deterministic generated patterns only', () => {
  const fixture = buildSiglusWebGlProbeFixture();
  assert.deepEqual(fixture, buildSiglusWebGlProbeFixture(), 'fixture build is deterministic');
  assert.deepEqual(fixture.stage, {width: 64, height: 48});
  for (const [name, width, height] of [
    ['sprite', 32, 24],
    ['front', 32, 24],
    ['back', 32, 24],
    ['mask', 16, 12],
  ]) {
    assert.equal(fixture[name].width, width, `${name} width`);
    assert.equal(fixture[name].height, height, `${name} height`);
    assert.equal(fixture[name].data.length, width * height * 4, `${name} data length`);
    assert.ok(
      fixture[name].data.every((b) => Number.isInteger(b) && b >= 0 && b <= 255),
      `${name} bytes are all in 0..255`,
    );
  }
  // Hand-picked edge texels lead the sprite pattern (alpha 0/1/255 edges
  // and the canonical [200,100,50] oracle colours).
  assert.deepEqual(fixture.sprite.data.slice(0, 32), fixture.handpickedTexels.flat());
  assert.deepEqual(fixture.handpickedTexels[0], [200, 100, 50, 255]);
  assert.deepEqual(fixture.handpickedTexels[2], [0, 0, 0, 0]);
  assert.equal(fixture.wipeMask.values.length, 32 * 24);
  assert.ok(fixture.wipeMask.values.every((b) => b >= 0 && b <= 255));
  for (const curve of Object.values(fixture.toneCurves)) {
    assert.equal(curve.channels.length, 3);
    for (const channelTable of curve.channels) assert.equal(channelTable.length, 256);
  }
  assert.deepEqual(fixture.toneCurves.identity.channels[0].slice(0, 4), [0, 1, 2, 3]);
  assert.deepEqual(fixture.toneCurves.inverted.channels[0].slice(0, 4), [255, 254, 253, 252]);
  assert.equal(fixture.toneCurves.gamma.monochrome, 0.35);
  // The seeded generator is a pure function of its seed.
  const a = createSeededRandom(0x516c75);
  const b = createSeededRandom(0x516c75);
  assert.deepEqual([a(), a(), a()], [b(), b(), b()]);
});

test('WebGL2 probe VA pins match the dist shader/composer/wipe exports', () => {
  assert.equal(SIGLUS_WEBGL_PROBE_VA.stageA, SIGLUS_SHADER_SOURCE_VA.mrbd);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.stageA, 0xa83fa0);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.stageB, SIGLUS_SHADER_SOURCE_VA.rgb);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.stageB, 0xa840c0);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.effectCompose, SIGLUS_COMPOSER_VA.effectCompose);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.effectCompose, 0x637ef0);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.blendSetter, SIGLUS_COMPOSER_VA.blendSetter);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.blendSetter, 0x70e010);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.softnessTable, SIGLUS_WIPE_VA.softnessTable);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.softnessTable, 0x61c210);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.softnessTableSecond, SIGLUS_WIPE_VA.softnessTableSecond);
});

test('WebGL2 probe covers every required category and stays synthetic', () => {
  assert.deepEqual([...SIGLUS_WEBGL_PROBE_CATEGORIES], [
    'shader-compile-link',
    'stage-color-0xa83fa0',
    'blend-modes',
    'stage-effects-0x637ef0',
    'tonecurve-lut',
    'mask-clip',
    'transform-3d-rotate-scale-center',
    'wipe-softness-0x61c210',
    'straight-alpha-no-premultiply',
    'live-parent-child-transforms-0x638350',
    'live-stage-effects-0x61fe60',
    'live-masks-gan-0x69243c',
    'live-gpu-quakes-0x60a3a0',
    'live-gpu-wipes-0x630f6c',
  ]);
  assert.equal(typeof siglusWebGlProbePageMain, 'function');
  const source = fs.readFileSync(
    new URL('../tools/probe-siglus-webgl2.mjs', import.meta.url),
    'utf8',
  );
  assert.ok(source.includes('runSyntheticBrowserProbe'), 'probe uses the synthetic harness');
  assert.ok(source.includes('UNPACK_PREMULTIPLY_ALPHA_WEBGL'), 'probe uploads straight alpha');
  for (const forbidden of ['captureScreenshot', 'toDataURL', 'Page.capture', 'screenshot()']) {
    assert.equal(source.includes(forbidden), false, `probe must not contain ${forbidden}`);
  }
});
