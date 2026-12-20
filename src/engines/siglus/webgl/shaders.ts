/**
 * GLSL ES 3.00 sprite shader, uniform layout, blend-mode GL state and a
 * pure-TypeScript pixel-exact CPU reference oracle for the Siglus WebGL2
 * compositor. The oracle mirrors the GLSL below operation for operation
 * (single float chain, one round-half-up byte conversion at the end, the
 * same conversion a WebGL2 RGBA8 write performs), so presenter output and
 * oracle output agree texel for texel when the presenter uploads the
 * constants packed here and uses nearest sampling for mask/tone textures.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - Effect HLSL lives as source strings in .rdata. Stage A (`MRBDColor`,
 *   VA 0xa83fa0, pushed at 0x7250af) is
 *   `color = lerp(color, 1.0f - org, g_C0.y)`,
 *   `mono_y = dot(g_Mono, org)`, `color = lerp(color, mono_y, g_C0.x)`,
 *   `color + g_C0.z`, `color - g_C0.w`, `color.a = org.a` — the mono
 *   target is dotted from the ORIGINAL pixel, not the reversed one.
 *   Stage B (`RGBColor`, VA 0xa840c0, pushed at 0x72514f) is
 *   `lerp(color, g_C1, g_C1.w)`, `color += g_C2`, `color.a = org.a`.
 *   The vertex stage (VA 0xa84148) is `src * vertex * g_VertexColorRate`
 *   with alpha taken from `src`. The generic VS template at 0xa83caa /
 *   0xa83ce6 / 0xa83d12 applies VertexColor, then MRBDColor, then
 *   RGBColor to the vertex colour, and the PS template at 0xa83d88
 *   multiplies by the mesh sampler; this port evaluates the same chain
 *   per fragment (identical for the constant-per-quad uniforms Siglus
 *   uploads) so the CPU oracle can be texel-exact.
 * - `g_Mono` is the float4 literal (0.2989, 0.5886, 0.1145, 0) — name
 *   string at 0xa8333c with the default following it; the same f32 bits
 *   recur in every compiled tonecurve ps_2_0 blob (e.g. file offset
 *   0x7e15fc, VA 0x4f527fc).
 * - The constant builders in the draw leaf 0x70e1a0 pack the draw-record
 *   bytes at +0x79..+0x83 (record copy at 0x6388e6: transparency, mono,
 *   reverse, bright, dark, color r/g/b, rate, adds r/g/b): g_C0 =
 *   (mono, reverse, bright, dark)/255 with `divss` by [0xa86e08] = 255.0
 *   at 0x70e829..., g_C1 = (colorR, colorG, colorB, rate)/255 with
 *   `divps` by [0xa876d0] = (255,255,255,255) at 0x70e922, g_C2 =
 *   (addR, addG, addB)/255 (w stored 0 at 0x70e992). The whole block is
 *   skipped when every byte is zero (tests at 0x70e7d0..0x70e80b).
 * - Blend setter 0x70e010 reads the record blend dword at +0x98
 *   (`mov eax, [eax+0x98]` at 0x70e016; sprite copy jump table at
 *   0x63898e maps object blend 0..4 onto it) and programs cached D3D9
 *   render states through `call [ecx+0xe4]` (SetRenderState): state
 *   0x13 = SOURCEBLEND, 0x14 = DESTBLEND, 0xab = BLENDOP. Case 0/other:
 *   SRCALPHA(5)/INVSRCALPHA(6)/ADD(1) at 0x70e142/0x70e167/0x70e18c.
 *   Case 1 (ADD): SRCALPHA/ONE(2)/ADD at 0x70e04c. Case 2
 *   (REVSUBTRACT): SRCALPHA/ONE/REVSUBTRACT(3) — DESTBLEND push 2 at
 *   0x70e05e, SRCBLEND push 5 at 0x70e079, BLENDOP push 3 at 0x70e0a7.
 *   Case 3 (MULTIPLY): ZERO(1)/SRCCOLOR(3)/ADD at 0x70e0c5/0x70e0e9.
 *   Case 4 (SCREEN): ONE/INVSRCCOLOR(4)/ADD at 0x70e104/0x70e124. The
 *   device default block 0x709fc0 confirms the NORMAL triple
 *   (BLENDOP 0xab=1 at 0x70a132, SOURCEBLEND 5 at 0x70a0ee, DESTBLEND 6
 *   at 0x70a10d) plus ALPHATESTENABLE (0x1b=27) = 1, ALPHAREF = 1,
 *   ALPHAFUNC = GREATEREQUAL(7) (0x70a07d..0x70a096).
 *   D3D9 has no separate alpha blend enabled by the setter, so the RGB
 *   factors above are kept verbatim while WebGL2 `blendFuncSeparate`
 *   uses straight-source coverage alpha factors (ONE for NORMAL/ADD/
 *   REVSUBTRACT; native for MULTIPLY/SCREEN), preventing squared
 *   destination alpha in FBO/wipe/canvas alpha channels. FBO group
 *   resolves sample their premultiplied RGB through the shader's
 *   `uUnpremultiply` divide before the normal SRC_ALPHA blend.
 * - Address audit note: 0x6fa244 is not the blend dispatch; it is the
 *   `edi - 2` jump table dispatch inside the 16-bit pixel/format routine
 *   at 0x6fa110 (table 0x6fa4b8, cases 0x6fa37a/0x6fa3ba/0x6fa3ca/
 *   0x6fa414/0x6fa3e3/0x6fa257). Native 2D blend dispatch is 0x70e010
 *   (render state) plus the 0x63898e copy jump table.
 * - Fog audit: the 2D `tec_v_p_v0` effect family (48 mrbd/rgb/mask/
 *   tonecurve x mul/screen combinations, table at 0x4e4455c) contains no
 *   fog stage. `my_sampler_fog` (0x4e44510), g_fog_param (0xa82834) and
 *   g_fog_range (0xa82828) belong to the separate 3D `tec_v_d3_fog_p_v1`
 *   technique family (0x4e4d4dc), whose compiled ps_2_0 blob at 0x4e617ac
 *   computes `saturate((distance - g_fog_range.y) * scale)` and lerps the
 *   fog sample before MRBD/RGB/tonecurve; only the 3D draw leaf 0x70f620
 *   gates/uploads it (world flag +0x18fc at 0x710001, record fog flag
 *   +0xe at 0x71000e, uniform uploads at 0x710176/0x710230). The 2D
 *   sprite shader below therefore intentionally has no fog stage.
 * - Effect compose leaf 0x637ef0 also adopts tonecurveNo (+0x84, unset
 *   sentinel -1 at 0x638308, copies +0x88 at 0x63831d) and the blend
 *   dword (+0x98, unset sentinel 0 at 0x638329, copy at 0x638332) from
 *   the overlaying effect; `siglusComposeShaderEffectBytes` mirrors that
 *   tail alongside the screen/tint/saturating-add byte fold.
 * - Oracle alpha test uses the same unquantized float compare as the
 *   GLSL shader and D3D9 ALPHAFUNC=GREATEREQUAL against ALPHAREF/255
 *   (device defaults 0x70a07d..0x70a096), not a post-RGBA8 byte compare.
 * - Overlapping stage/screen effects fold into a record by compose leaf
 *   0x637ef0: screen-blend bytes at +0x79..+0x7c and the rate byte at
 *   +0x80 (magic `mov eax, 0x80808081` at 0x63809d), rate-weighted tint
 *   via signed `idiv` by 65025-(255-src)(255-dst) (`imul …, 0xfe01` at
 *   0x638191, `idiv` at 0x6381a6), saturating adds (`cmova` at 0x63827b),
 *   then tonecurveNo/blend adopted when unset (0x638308/0x638329). The
 *   fold itself is `screen-effects.ts`; this module reuses it so the
 *   oracle's overlay step cannot drift from the frame clock.
 * - Tonecurve lookup lives in compiled ps_2_0 blobs (.rsrc, sampler
 *   `my_sampler_tonecurve`): luminance is mixed by the `mono` constant
 *   (0.2989, 0.5886, 0.1145, 0) before the per-channel 256-entry lookup
 *   and the sprite alpha is retained. The DOM renderer applies the
 *   chain color-matrix -> tonecurve -> reverse-subtract-invert
 *   (display-object-render.ts filter assembly); the oracle/GLSL order
 *   below (vertex -> stage A -> stage B -> tonecurve -> mask alpha)
 *   mirrors that established order.
 * - Wave 3 audit re-verified the full chain against the HLSL strings
 *   (0xa83fa0 / 0xa840c0 / 0xa84148): unclamped float stages with alpha
 *   reset at both stages, mono mix before the tonecurve LUT, then mask
 *   luminance*alpha, unpremultiply/coverage-multiply and alpha test.
 *   Straight-alpha uploads and the FBO unpremultiply resolve keep scaled
 *   transparent edges and additive glow overlays free of dark halos.
 */
import type {SiglusToneCurve} from '../../../formats/siglus/tonecurve.js';
import {
  siglusComposeEffectTintChannel,
  siglusEffectColorByte,
  siglusEffectTintWeights,
  siglusSaturatingAddEffectByte,
  siglusScreenBlendEffectByte,
} from '../screen-effects.js';
import type {SiglusRenderColorProps} from './types.js';

/** Native HLSL source-string VAs (.rdata) for the effect stages. */
export const SIGLUS_SHADER_SOURCE_VA = {
  /** Identity stage (`return org;`), VA 0xa83f68. */
  identity: 0xa83f68,
  /** Stage A `MRBDColor`: reverse/mono/bright/dark, VA 0xa83fa0. */
  mrbd: 0xa83fa0,
  /** Stage B `RGBColor`: tint lerp + adds, VA 0xa840c0. */
  rgb: 0xa840c0,
  /** Vertex colour stage, VA 0xa84148. */
  vertexColor: 0xa84148,
} as const;

/**
 * `g_Mono` luminance weights (f32 literals 0.2989/0.5886/0.1145 at
 * 0xa8333c). They sum to 1.002, so a white texel's mono value is 1.002
 * before clamping — both the HLSL `dot` and this oracle keep that.
 */
export const SIGLUS_MONO_WEIGHTS: readonly [number, number, number] = [0.2989, 0.5886, 0.1145];

/** One RGBA texel as bytes. */
export type SiglusByte4 = readonly [number, number, number, number];

/** One RGBA texel as unit floats (the oracle's internal chain domain). */
export type SiglusFloat4 = readonly [number, number, number, number];

/** The eleven native colour bytes of one quad (draw record +0x79..+0x83). */
export type SiglusShaderColorBytes = SiglusRenderColorProps;

/**
 * Effect bytes for one 0x637ef0 fold step: the colour bytes plus the
 * transparency byte at record +0x78 (multiplied truncatingly by every
 * overlapping effect, `imul`/`mul 0x80808081`/`shr 7` at 0x63809a),
 * and optional draw-record fields adopted by the same compose leaf:
 * tonecurveNo at +0x84 (default -1, adopted when the child is unset:
 * `cmp dword ptr [edi+0x84], -1` at 0x638308, copies at 0x638311 /
 * 0x63831d), its byte at +0x88, and the blend dword at +0x98 (default
 * 0/NORMAL, adopted when the child is 0: `cmp dword ptr [edi+0x98], 0`
 * at 0x638329, copy at 0x638332).
 */
export interface SiglusShaderEffectBytes extends SiglusShaderColorBytes {
  readonly transparency?: number;
  readonly toneCurveNo?: number;
  readonly toneCurveFlag?: number;
  readonly blend?: number;
}

/** Low byte of a channel current — the draw record stores bytes (0x6388e6). */
export function siglusShaderByte(value: number | undefined): number {
  return siglusEffectColorByte(value ?? 0);
}

/**
 * Pack colour bytes into the native shader constants (builder 0x70e1a0):
 * c0 = (mono, reverse, bright, dark)/255, c1 = (colorR, colorG, colorB,
 * colorRate)/255, c2 = (addR, addG, addB)/255. Inputs wrap to the low
 * byte first, matching the record's byte storage.
 */
export function siglusShaderConstants(color: Partial<SiglusShaderColorBytes>): {
  readonly c0: readonly [number, number, number, number];
  readonly c1: readonly [number, number, number, number];
  readonly c2: readonly [number, number, number];
} {
  const b = (v: number | undefined) => siglusShaderByte(v) / 255;
  return {
    c0: [b(color.mono), b(color.reverse), b(color.bright), b(color.dark)],
    c1: [b(color.colorR), b(color.colorG), b(color.colorB), b(color.colorRate)],
    c2: [b(color.addR), b(color.addG), b(color.addB)],
  };
}

/**
 * Fold one overlapping stage/screen effect into accumulated colour bytes
 * (compose leaf 0x637ef0): mono/reverse/bright/dark and the colour rate
 * screen-blend, colour r/g/b mix by the idiv tint weights (skipped
 * while both rates are zero, `je` at 0x638185), adds saturate, and the
 * transparency byte multiplies truncatingly (0x63809a). Delegates the
 * byte arithmetic to screen-effects.ts so the fold is defined once.
 */
export function siglusComposeShaderEffectBytes(
  base: SiglusShaderEffectBytes,
  overlay: SiglusShaderEffectBytes,
): SiglusShaderEffectBytes {
  const out: {
    mono: number;
    reverse: number;
    bright: number;
    dark: number;
    colorR: number;
    colorG: number;
    colorB: number;
    colorRate: number;
    addR: number;
    addG: number;
    addB: number;
    transparency?: number;
    toneCurveNo?: number;
    toneCurveFlag?: number;
    blend?: number;
  } = {
    mono: siglusScreenBlendEffectByte(base.mono, overlay.mono),
    reverse: siglusScreenBlendEffectByte(base.reverse, overlay.reverse),
    bright: siglusScreenBlendEffectByte(base.bright, overlay.bright),
    dark: siglusScreenBlendEffectByte(base.dark, overlay.dark),
    colorR: siglusShaderByte(base.colorR),
    colorG: siglusShaderByte(base.colorG),
    colorB: siglusShaderByte(base.colorB),
    colorRate: siglusShaderByte(base.colorRate),
    addR: siglusSaturatingAddEffectByte(base.addR, overlay.addR),
    addG: siglusSaturatingAddEffectByte(base.addG, overlay.addG),
    addB: siglusSaturatingAddEffectByte(base.addB, overlay.addB),
  };
  const srcRate = siglusShaderByte(overlay.colorRate);
  const dstRate = siglusShaderByte(base.colorRate);
  if (srcRate !== 0 || dstRate !== 0) {
    const [wSrc, wDst] = siglusEffectTintWeights(srcRate, dstRate);
    out.colorR = siglusComposeEffectTintChannel(overlay.colorR, base.colorR, wSrc, wDst);
    out.colorG = siglusComposeEffectTintChannel(overlay.colorG, base.colorG, wSrc, wDst);
    out.colorB = siglusComposeEffectTintChannel(overlay.colorB, base.colorB, wSrc, wDst);
    out.colorRate = siglusScreenBlendEffectByte(dstRate, srcRate);
  }
  if (base.transparency !== undefined || overlay.transparency !== undefined) {
    out.transparency = Math.trunc(
      (siglusShaderByte(base.transparency ?? 255) * siglusShaderByte(overlay.transparency ?? 255)) /
        255,
    );
  }
  // Native tail at 0x638308..0x63833e (record A/B adoption):
  // - child tonecurveNo == -1 (unset; absent in this representation)
  //   adopts the parent/overlay +0x84 dword and +0x88 byte;
  // - child blend == 0 (NORMAL/unset) adopts the parent/overlay +0x98
  //   dword.
  const baseTone = base.toneCurveNo;
  if ((baseTone === undefined || baseTone === -1) && overlay.toneCurveNo !== undefined) {
    out.toneCurveNo = overlay.toneCurveNo;
    if (overlay.toneCurveFlag !== undefined) out.toneCurveFlag = overlay.toneCurveFlag;
  } else if (baseTone !== undefined) {
    out.toneCurveNo = baseTone;
    if (base.toneCurveFlag !== undefined) out.toneCurveFlag = base.toneCurveFlag;
  }
  const baseBlend = base.blend;
  if ((baseBlend === undefined || baseBlend === 0) && overlay.blend !== undefined) {
    out.blend = overlay.blend;
  } else if (baseBlend !== undefined) {
    out.blend = baseBlend;
  }
  return out;
}

/** Native blend modes (record +0x98; object blend property 0..4). */
export type SiglusBlendMode = 'NORMAL' | 'ADD' | 'REVSUBTRACT' | 'MULTIPLY' | 'SCREEN';

/** WebGL blend state for one native blend mode (setter 0x70e010). */
export interface SiglusBlendGlState {
  readonly mode: SiglusBlendMode;
  /** Native object blend index (sprite copy jump table at 0x63898e). */
  readonly nativeBlend: number;
  /** D3DBLEND name of the source factor (SOURCEBLEND state 0x13). */
  readonly srcBlendName: string;
  /** D3DBLEND name of the destination factor (DESTBLEND state 0x14). */
  readonly dstBlendName: string;
  /** D3DBLENDOP name (BLENDOP state 0xab). */
  readonly blendOpName: string;
  /** GL enum for gl.blendFunc(srcRgb, dstRgb). */
  readonly srcRgb: number;
  readonly dstRgb: number;
  /** GL enum for gl.blendFuncSeparate alpha factors. */
  readonly srcAlpha: number;
  readonly dstAlpha: number;
  /** GL enum for gl.blendEquationSeparate (RGB). */
  readonly equationRgb: number;
  /** GL enum for gl.blendEquationSeparate (alpha). */
  readonly equationAlpha: number;
}

// GL enum values (WebGL2 / OpenGL ES 3.0): ONE, ZERO, SRC_COLOR,
// ONE_MINUS_SRC_COLOR, SRC_ALPHA, ONE_MINUS_SRC_ALPHA, FUNC_ADD,
// FUNC_REVERSE_SUBTRACT. The native D3D9 setter 0x70e010 programs only
// SOURCEBLEND (0x13)/DESTBLEND (0x14)/BLENDOP (0xab); D3D9 has no
// separate alpha blend in that setter, so D3D9 applies the same factors
// to alpha. That squares straight source coverage (alpha_out =
// a*a + dA*(1-a)) whenever a transparent/semi-transparent FBO or canvas
// alpha is involved. WebGL2 uses blendFuncSeparate so RGB keeps the
// exact native factors while the alpha channel accumulates straight
// source coverage: NORMAL/ADD/REVSUBTRACT use ONE for the alpha source
// factor (dst stays the native factor/equation), MULTIPLY keeps
// ZERO/SRC_COLOR (dstA*srcA) and SCREEN keeps ONE/INVSRCCOLOR
// (a + dA*(1-a), already coverage-correct). This is the blend-state
// half of nested-FBO straight-alpha compositing; the other half is the
// unpremultiply pass in the fragment shader when an FBO is composited.
const GL_ONE = 0x0001;
const GL_ZERO = 0x0000;
const GL_SRC_COLOR = 0x0300;
const GL_ONE_MINUS_SRC_COLOR = 0x0301;
const GL_SRC_ALPHA = 0x0302;
const GL_ONE_MINUS_SRC_ALPHA = 0x0303;
const GL_FUNC_ADD = 0x8006;
const GL_FUNC_REVERSE_SUBTRACT = 0x800b;

function blendState(
  mode: SiglusBlendMode,
  nativeBlend: number,
  srcBlendName: string,
  dstBlendName: string,
  blendOpName: string,
  srcRgb: number,
  dstRgb: number,
  equation: number,
  srcAlpha: number,
  dstAlpha: number,
): SiglusBlendGlState {
  return Object.freeze({
    mode,
    nativeBlend,
    srcBlendName,
    dstBlendName,
    blendOpName,
    srcRgb,
    dstRgb,
    srcAlpha,
    dstAlpha,
    equationRgb: equation,
    equationAlpha: equation,
  });
}

/**
 * GL state per native blend mode, from setter 0x70e010 (see header):
 * RGB factors/ops are the native D3D9 values:
 * NORMAL = SRCALPHA/INVSRCALPHA/ADD, ADD = SRCALPHA/ONE/ADD,
 * REVSUBTRACT = SRCALPHA/ONE/FUNC_REVERSE_SUBTRACT,
 * MULTIPLY = ZERO/SRCCOLOR/ADD (out = dst*src),
 * SCREEN = ONE/INVSRCCOLOR/ADD (out = src + dst*(1-src)).
 * The separate alpha factors preserve straight-alpha coverage:
 * NORMAL = ONE/INVSRCALPHA, ADD/REVSUBTRACT = ONE/ONE,
 * MULTIPLY = ZERO/SRCCOLOR (dstA*srcA), SCREEN = ONE/INVSRCCOLOR
 * (srcA + dstA*(1-srcA)).
 * MULTIPLY's RGB factors only multiply by the source colour, so a
 * straight-alpha source must have its RGB lerped toward white by its
 * coverage alpha (`mix(vec3(1.0), rgb, a)`) in the fragment shader
 * before these factors run; otherwise every texel with alpha > 0 would
 * paint full-strength `dst*src.rgb` instead of fading out to a no-op.
 */
export const SIGLUS_BLEND_GL_STATES: Readonly<Record<SiglusBlendMode, SiglusBlendGlState>> =
  Object.freeze({
    NORMAL: blendState(
      'NORMAL',
      0,
      'SRCALPHA',
      'INVSRCALPHA',
      'ADD',
      GL_SRC_ALPHA,
      GL_ONE_MINUS_SRC_ALPHA,
      GL_FUNC_ADD,
      GL_ONE,
      GL_ONE_MINUS_SRC_ALPHA,
    ),
    ADD: blendState(
      'ADD',
      1,
      'SRCALPHA',
      'ONE',
      'ADD',
      GL_SRC_ALPHA,
      GL_ONE,
      GL_FUNC_ADD,
      GL_ONE,
      GL_ONE,
    ),
    REVSUBTRACT: blendState(
      'REVSUBTRACT',
      2,
      'SRCALPHA',
      'ONE',
      'REVSUBTRACT',
      GL_SRC_ALPHA,
      GL_ONE,
      GL_FUNC_REVERSE_SUBTRACT,
      GL_ONE,
      GL_ONE,
    ),
    MULTIPLY: blendState(
      'MULTIPLY',
      3,
      'ZERO',
      'SRCCOLOR',
      'ADD',
      GL_ZERO,
      GL_SRC_COLOR,
      GL_FUNC_ADD,
      GL_ZERO,
      GL_SRC_COLOR,
    ),
    SCREEN: blendState(
      'SCREEN',
      4,
      'ONE',
      'INVSRCCOLOR',
      'ADD',
      GL_ONE,
      GL_ONE_MINUS_SRC_COLOR,
      GL_FUNC_ADD,
      GL_ONE,
      GL_ONE_MINUS_SRC_COLOR,
    ),
  });

const BLEND_BY_NATIVE_INDEX: readonly SiglusBlendMode[] = [
  'NORMAL',
  'ADD',
  'REVSUBTRACT',
  'MULTIPLY',
  'SCREEN',
];

/**
 * Blend descriptor for a native blend index. Any index outside 1..4
 * (including 0) takes the setter's default NORMAL path (0x70e128).
 */
export function siglusBlendGlState(mode: SiglusBlendMode | number): SiglusBlendGlState {
  if (typeof mode === 'number') {
    return SIGLUS_BLEND_GL_STATES[BLEND_BY_NATIVE_INDEX[mode] ?? 'NORMAL'];
  }
  return SIGLUS_BLEND_GL_STATES[mode];
}

/** GL enum names for the descriptors above (diagnostics/tests). */
export const SIGLUS_GL_ENUM = Object.freeze({
  ZERO: GL_ZERO,
  ONE: GL_ONE,
  SRC_COLOR: GL_SRC_COLOR,
  ONE_MINUS_SRC_COLOR: GL_ONE_MINUS_SRC_COLOR,
  SRC_ALPHA: GL_SRC_ALPHA,
  ONE_MINUS_SRC_ALPHA: GL_ONE_MINUS_SRC_ALPHA,
  FUNC_ADD: GL_FUNC_ADD,
  FUNC_REVERSE_SUBTRACT: GL_FUNC_REVERSE_SUBTRACT,
});

/** Texture unit assignments for the fragment shader samplers. */
export const SIGLUS_TEXTURE_UNITS = Object.freeze({
  texture: 0,
  mask: 1,
  toneCurve: 2,
});

/** Fixed attribute locations for the vertex shader inputs. */
export const SIGLUS_ATTRIBUTE_LOCATIONS = Object.freeze({
  position: 0,
  uv: 1,
  color: 2,
});

/** One uniform of the fragment/vertex shader layout. */
export interface SiglusShaderUniform {
  readonly name: string;
  readonly glslType: string;
  /** Texture unit for sampler uniforms, otherwise undefined. */
  readonly textureUnit?: number;
}

/**
 * Uniform layout, in declaration order. `uColor0`/`uColor1`/`uColor2`
 * are the native g_C0/g_C1/g_C2 constants; `uMono` is g_Mono (w = 0);
 * `uVertexColorRate` is g_VertexColorRate (1 = neutral). The mask is
 * sampled at `vUv * uMaskUvScale + uMaskUvOffset` with nearest
 * filtering; the tonecurve texture is a 256x1 RGBA LUT (texel i =
 * (R[i], G[i], B[i], 255)) read with texelFetch.
 */
export const SIGLUS_SHADER_UNIFORMS: readonly SiglusShaderUniform[] = Object.freeze([
  {name: 'uMvp', glslType: 'mat4'},
  {name: 'uTexture', glslType: 'sampler2D', textureUnit: SIGLUS_TEXTURE_UNITS.texture},
  {name: 'uMask', glslType: 'sampler2D', textureUnit: SIGLUS_TEXTURE_UNITS.mask},
  {name: 'uToneCurve', glslType: 'sampler2D', textureUnit: SIGLUS_TEXTURE_UNITS.toneCurve},
  {name: 'uColor0', glslType: 'vec4'},
  {name: 'uColor1', glslType: 'vec4'},
  {name: 'uColor2', glslType: 'vec3'},
  {name: 'uMono', glslType: 'vec4'},
  {name: 'uVertexColorRate', glslType: 'float'},
  {name: 'uToneEnabled', glslType: 'bool'},
  {name: 'uToneMono', glslType: 'float'},
  {name: 'uMaskEnabled', glslType: 'bool'},
  {name: 'uMaskUvScale', glslType: 'vec2'},
  {name: 'uMaskUvOffset', glslType: 'vec2'},
  {name: 'uAlphaTest', glslType: 'bool'},
  {name: 'uAlphaRef', glslType: 'float'},
  {name: 'uUnpremultiply', glslType: 'bool'},
  {name: 'uMultiply', glslType: 'bool'},
]);

/** GLSL ES 3.00 vertex shader: stage-space position + uv + diffuse colour. */
export const SIGLUS_VERTEX_SHADER_SOURCE = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
layout(location = 0) in vec2 aPosition;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec4 aColor;
uniform mat4 uMvp;
out vec2 vUv;
out vec4 vColor;
void main() {
  vUv = aUv;
  vColor = aColor;
  gl_Position = uMvp * vec4(aPosition, 0.0, 1.0);
}
`;

/**
 * GLSL ES 3.00 fragment shader mirroring the native chain per fragment:
 * VertexColor (0xa84148) -> MRBDColor stage A (0xa83fa0, mono dotted
 * from the original texel) -> RGBColor stage B (0xa840c0) ->
 * tonecurve LUT (mono mix, then per-channel 256-entry lookup, alpha
 * retained) -> mask alpha -> alpha test (native defaults: enabled,
 * ref 1/255, GREATEREQUAL — see header). Output is straight alpha;
 * blending is GL state (SIGLUS_BLEND_GL_STATES), except `uMultiply`
 * pre-lerps RGB toward white by coverage alpha so the native
 * ZERO/SRCCOLOR MULTIPLY factors fade out with source alpha.
 */
export const SIGLUS_FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uTexture;
uniform sampler2D uMask;
uniform sampler2D uToneCurve;
uniform vec4 uColor0;
uniform vec4 uColor1;
uniform vec3 uColor2;
uniform vec4 uMono;
uniform float uVertexColorRate;
uniform bool uToneEnabled;
uniform float uToneMono;
uniform bool uMaskEnabled;
uniform vec2 uMaskUvScale;
uniform vec2 uMaskUvOffset;
uniform bool uAlphaTest;
uniform float uAlphaRef;
uniform bool uUnpremultiply;
uniform bool uMultiply;
in vec2 vUv;
in vec4 vColor;
out vec4 outColor;
int toneIndex(float c) {
  return clamp(int(floor(c * 255.0 + 0.5)), 0, 255);
}
void main() {
  vec4 tex = texture(uTexture, vUv);
  vec4 org = vec4(tex.rgb * vColor.rgb * uVertexColorRate, tex.a);
  vec4 color = org;
  vec4 reverse = 1.0 - org;
  color = mix(color, reverse, uColor0.y);
  float monoY = dot(uMono, org);
  color = mix(color, vec4(monoY), uColor0.x);
  color = color + uColor0.z;
  color = color - uColor0.w;
  color.a = org.a;
  color = mix(color, uColor1, uColor1.w);
  color.rgb += uColor2;
  color.a = org.a;
  if (uToneEnabled) {
    float lum = dot(uMono.rgb, color.rgb);
    vec3 mixed = mix(color.rgb, vec3(lum), uToneMono);
    vec3 lut = vec3(
      texelFetch(uToneCurve, ivec2(toneIndex(mixed.r), 0), 0).r,
      texelFetch(uToneCurve, ivec2(toneIndex(mixed.g), 0), 0).g,
      texelFetch(uToneCurve, ivec2(toneIndex(mixed.b), 0), 0).b);
    color.rgb = lut;
  }
  float alpha = color.a * vColor.a;
  if (uMaskEnabled) {
    vec2 muv = vUv * uMaskUvScale + uMaskUvOffset;
    if (all(greaterThanEqual(muv, vec2(0.0))) && all(lessThanEqual(muv, vec2(1.0)))) {
      vec4 mask = texture(uMask, muv);
      alpha *= dot(uMono.rgb, mask.rgb) * mask.a;
    } else {
      alpha = 0.0;
    }
  }
  color.a = alpha;
  if (uUnpremultiply && color.a > 0.0) color.rgb /= color.a;
  if (uMultiply) color.rgb = mix(vec3(1.0), color.rgb, color.a);
  if (uAlphaTest && color.a < uAlphaRef) discard;
  outColor = color;
}
`;

/**
 * Round-half-up unit-float to byte conversion (the RGBA8 write
 * conversion both the GLSL output and the oracle end with).
 */
export function siglusFloatToByte(value: number): number {
  const clamped = value <= 0 ? 0 : value >= 1 ? 1 : value;
  return Math.floor(clamped * 255 + 0.5);
}

/** Tonecurve LUT index for a unit channel value (GLSL toneIndex mirror). */
export function siglusToneCurveIndex(value: number): number {
  const index = Math.floor(value * 255 + 0.5);
  return index <= 0 ? 0 : index >= 255 ? 255 : index;
}

/** Vertex colour stage (0xa84148): rgb scaled, alpha from the texel. */
export function siglusVertexColorFloat(
  texel: SiglusByte4,
  vertexRgb: readonly [number, number, number],
  vertexColorRate: number,
): SiglusFloat4 {
  return [
    (texel[0] / 255) * vertexRgb[0] * vertexColorRate,
    (texel[1] / 255) * vertexRgb[1] * vertexColorRate,
    (texel[2] / 255) * vertexRgb[2] * vertexColorRate,
    texel[3] / 255,
  ];
}

/** Stage A (0xa83fa0): reverse lerp, mono lerp from the original, +bright, -dark. */
export function siglusMrbdFloat(
  org: SiglusFloat4,
  c0: readonly [number, number, number, number],
): SiglusFloat4 {
  const monoY =
    SIGLUS_MONO_WEIGHTS[0] * org[0] +
    SIGLUS_MONO_WEIGHTS[1] * org[1] +
    SIGLUS_MONO_WEIGHTS[2] * org[2];
  const rgb = [0, 1, 2].map((ch) => {
    const reversed = 1 - org[ch]!;
    const afterReverse = org[ch]! + (reversed - org[ch]!) * c0[1];
    const afterMono = afterReverse + (monoY - afterReverse) * c0[0];
    return afterMono + c0[2] - c0[3];
  });
  return [rgb[0]!, rgb[1]!, rgb[2]!, org[3]];
}

/** Stage B (0xa840c0): tint lerp by colorRate, then adds, alpha restored. */
export function siglusRgbTintFloat(
  color: SiglusFloat4,
  c1: readonly [number, number, number, number],
  c2: readonly [number, number, number],
): SiglusFloat4 {
  const rgb = [0, 1, 2].map((ch) => color[ch]! + (c1[ch]! - color[ch]!) * c1[3] + c2[ch]!);
  return [rgb[0]!, rgb[1]!, rgb[2]!, color[3]];
}

/**
 * Tonecurve stage: mix each channel toward the g_Mono luminance by the
 * curve's monochrome factor, then look the mixed value up in that
 * channel's 256-entry table. Alpha is retained (compiled ps blobs).
 */
export function siglusToneCurveFloat(color: SiglusFloat4, curve: SiglusToneCurve): SiglusFloat4 {
  const mono = Math.max(0, Math.min(1, curve.monochrome));
  const lum =
    SIGLUS_MONO_WEIGHTS[0] * color[0] +
    SIGLUS_MONO_WEIGHTS[1] * color[1] +
    SIGLUS_MONO_WEIGHTS[2] * color[2];
  const rgb = [0, 1, 2].map((ch) => {
    const mixed = color[ch]! + (lum - color[ch]!) * mono;
    return curve.channels[ch]![siglusToneCurveIndex(mixed)]! / 255;
  });
  return [rgb[0]!, rgb[1]!, rgb[2]!, color[3]];
}

/**
 * Mask alpha factor for one mask texel: CSS-maskMode-luminance
 * equivalent used by the DOM renderer (display-masks.ts), with the
 * engine's g_Mono weights — luminance of the mask colour times its
 * alpha. Unclamped (weights sum to 1.002); the final byte conversion
 * clamps.
 */
export function siglusMaskFactorFloat(maskTexel: SiglusByte4): number {
  const lum =
    (SIGLUS_MONO_WEIGHTS[0] * maskTexel[0] +
      SIGLUS_MONO_WEIGHTS[1] * maskTexel[1] +
      SIGLUS_MONO_WEIGHTS[2] * maskTexel[2]) /
    255;
  return lum * (maskTexel[3] / 255);
}

/** Integer mask texel fetch; outside the mask image is transparent. */
export function siglusMaskTexelAt(
  mask: {
    readonly width: number;
    readonly height: number;
    readonly data: Uint8Array | Uint8ClampedArray;
  },
  x: number,
  y: number,
): SiglusByte4 {
  const xi = Math.trunc(x);
  const yi = Math.trunc(y);
  if (xi < 0 || yi < 0 || xi >= mask.width || yi >= mask.height) return [0, 0, 0, 0];
  const i = (yi * mask.width + xi) * 4;
  return [mask.data[i] ?? 0, mask.data[i + 1] ?? 0, mask.data[i + 2] ?? 0, mask.data[i + 3] ?? 0];
}

/** Inputs of the full-pipeline CPU oracle (one texel). */
export interface SiglusShadePixelInput {
  /** Sprite texel sample, bytes (the `org` of 0xa83fa0 after sampling). */
  readonly texel: SiglusByte4;
  /** Per-quad colour bytes (record +0x79..+0x83), before overlay folds. */
  readonly color: Partial<SiglusShaderColorBytes>;
  /** Already-composed overlapping effect bytes folded over `color` first. */
  readonly overlay?: SiglusShaderEffectBytes;
  /** Vertex diffuse rgb as unit floats (default white). */
  readonly vertexRgb?: readonly [number, number, number];
  /** g_VertexColorRate (default 1). */
  readonly vertexColorRate?: number;
  /** Transparency alpha byte folded into the output alpha (default 255). */
  readonly alphaByte?: number;
  /** 256-entry tonecurve for this quad, when tonecurveNo >= 0. */
  readonly toneCurve?: SiglusToneCurve;
  /** Mask texel sampled at the mask offset, when a mask is bound. */
  readonly maskTexel?: SiglusByte4;
  /** Native alpha test (default block 0x709fc0): discard below ref. */
  readonly alphaRefByte?: number;
}

/**
 * Full-pipeline CPU oracle for one texel: vertex stage -> stage A ->
 * stage B -> tonecurve -> transparency/mask alpha -> alpha test.
 * Returns the output bytes, or null when the alpha test discards.
 * Native device defaults (0x709fc0): ALPHATESTENABLE=1, ALPHAREF=1,
 * ALPHAFUNC=GREATEREQUAL. D3D9 compares the shader output float alpha
 * against ALPHAREF/255 before RGBA8 quantization (matching the GLSL
 * `color.a < uAlphaRef`), so the oracle tests the unquantized float:
 * alpha 0.5/255 is discarded even though round-half-up would store
 * byte 1; alpha exactly 1/255 passes. A ref byte 0 disables the test.
 * `overlay` is folded over `color` with the 0x637ef0 byte arithmetic
 * before the float chain; its transparency byte, when present, folds
 * into `alphaByte` truncatingly.
 */
export function siglusShadePixel(input: SiglusShadePixelInput): SiglusByte4 | null {
  const color: SiglusShaderEffectBytes = {
    mono: input.color.mono ?? 0,
    reverse: input.color.reverse ?? 0,
    bright: input.color.bright ?? 0,
    dark: input.color.dark ?? 0,
    colorR: input.color.colorR ?? 0,
    colorG: input.color.colorG ?? 0,
    colorB: input.color.colorB ?? 0,
    colorRate: input.color.colorRate ?? 0,
    addR: input.color.addR ?? 0,
    addG: input.color.addG ?? 0,
    addB: input.color.addB ?? 0,
  };
  let alphaByte = siglusShaderByte(input.alphaByte ?? 255);
  if (input.overlay) {
    const folded = siglusComposeShaderEffectBytes(
      {transparency: alphaByte, ...color},
      input.overlay,
    );
    alphaByte = folded.transparency ?? alphaByte;
    delete (folded as {transparency?: number}).transparency;
    Object.assign(color, folded);
  }
  const {c0, c1, c2} = siglusShaderConstants(color);
  const vertexRgb = input.vertexRgb ?? [1, 1, 1];
  let shaded = siglusMrbdFloat(
    siglusVertexColorFloat(input.texel, vertexRgb, input.vertexColorRate ?? 1),
    c0,
  );
  shaded = siglusRgbTintFloat(shaded, c1, c2);
  if (input.toneCurve) shaded = siglusToneCurveFloat(shaded, input.toneCurve);
  let alpha = shaded[3] * (alphaByte / 255);
  if (input.maskTexel) alpha *= siglusMaskFactorFloat(input.maskTexel);
  const refByte = input.alphaRefByte ?? 1;
  if (refByte > 0 && alpha < refByte / 255) return null;
  const out: [number, number, number, number] = [
    siglusFloatToByte(shaded[0]),
    siglusFloatToByte(shaded[1]),
    siglusFloatToByte(shaded[2]),
    siglusFloatToByte(alpha),
  ];
  return out;
}

/**
 * GL blend oracle for one texel pair: the descriptor's RGB and alpha
 * factors/equations evaluated in floats with the corrected separate
 * alpha factors (straight-alpha coverage; no squared destination
 * alpha on NORMAL/ADD/REVSUBTRACT), converted once at the end.
 * REVSUBTRACT saturates at 0 per channel.
 */
export function siglusBlendPixel(
  dst: SiglusByte4,
  src: SiglusByte4,
  mode: SiglusBlendMode | number,
): SiglusByte4 {
  return siglusBlendChannels(dst, src, siglusBlendGlState(mode), false);
}

/**
 * Full-pipeline sprite blend oracle: the fragment shader's straight-alpha
 * coverage adjustment followed by the native blend factors. MULTIPLY's
 * native ZERO/SRCCOLOR factors only read RGB, so the shader pre-lerps
 * straight RGB toward white by coverage alpha (`mix(vec3(1.0), rgb, a)`)
 * before multiplying; alpha 0 is a no-op and partial alpha scales the
 * multiply toward the destination, matching CSS mix-blend-mode multiply.
 * Other modes are identical to `siglusBlendPixel`.
 */
export function siglusBlendCoveragePixel(
  dst: SiglusByte4,
  src: SiglusByte4,
  mode: SiglusBlendMode | number,
): SiglusByte4 {
  const state = siglusBlendGlState(mode);
  return siglusBlendChannels(dst, src, state, state.mode === 'MULTIPLY');
}

function siglusBlendChannels(
  dst: SiglusByte4,
  src: SiglusByte4,
  state: SiglusBlendGlState,
  multiplyCoverage: boolean,
): SiglusByte4 {
  const factor = (glEnum: number, srcF: number, dstF: number, srcA: number): number => {
    switch (glEnum) {
      case GL_ZERO:
        return 0;
      case GL_ONE:
        return 1;
      case GL_SRC_COLOR:
        return srcF;
      case GL_ONE_MINUS_SRC_COLOR:
        return 1 - srcF;
      case GL_SRC_ALPHA:
        return srcA;
      case GL_ONE_MINUS_SRC_ALPHA:
        return 1 - srcA;
      default:
        return 0;
    }
  };
  const srcA = src[3] / 255;
  const channel = (ch: number, srcEnum: number, dstEnum: number, equation: number): number => {
    const raw = src[ch]! / 255;
    // MULTIPLY's coverage pre-lerp only applies to RGB; alpha keeps the
    // native ZERO/SRCCOLOR coverage factors.
    const s = multiplyCoverage && ch < 3 ? 1 + (raw - 1) * srcA : raw;
    const d = dst[ch]! / 255;
    const sf = factor(srcEnum, s, d, srcA);
    const df = factor(dstEnum, s, d, srcA);
    return equation === GL_FUNC_REVERSE_SUBTRACT ? d * df - s * sf : s * sf + d * df;
  };
  return [
    siglusFloatToByte(channel(0, state.srcRgb, state.dstRgb, state.equationRgb)),
    siglusFloatToByte(channel(1, state.srcRgb, state.dstRgb, state.equationRgb)),
    siglusFloatToByte(channel(2, state.srcRgb, state.dstRgb, state.equationRgb)),
    siglusFloatToByte(channel(3, state.srcAlpha, state.dstAlpha, state.equationAlpha)),
  ];
}

/**
 * Shader `uUnpremultiply` mirror for a straight RGBA8 FBO texel: premultiplied
 * RGB (`byte / 255`) divided by straight coverage alpha before the normal
 * straight-alpha composite blend. Alpha 0 leaves RGB at 0 (a transparent
 * group pixel contributes nothing); alpha 1 is a no-op. Both the FBO source
 * and destination alpha use coverage (a + dA*(1-a)), preventing the dark
 * fringe/double-multiply produced when a premultiplied FBO texel is blended
 * once more with SRC_ALPHA.
 */
export function siglusUnpremultiplyPixel(texel: SiglusByte4): SiglusByte4 {
  const a = texel[3] / 255;
  if (a <= 0) return [0, 0, 0, texel[3]];
  return [
    siglusFloatToByte(texel[0] / 255 / a),
    siglusFloatToByte(texel[1] / 255 / a),
    siglusFloatToByte(texel[2] / 255 / a),
    texel[3],
  ];
}
