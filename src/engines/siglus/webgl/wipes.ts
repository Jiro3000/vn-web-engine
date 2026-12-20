/**
 * GPU stage-transition wipes and whole-stage quake projection for the
 * Siglus WebGL2 compositor: front-vs-back stage FBO crossfade, custom
 * mask wipe, every procedural wipe pattern, the type-60 fan wipe, and
 * vector/zoom quake applied to the composite in the fragment shader.
 *
 * The presenter owns a pool of stage-sized FBO pairs (front = incoming
 * page, back = outgoing page). A caller renders each page into its
 * FBO (`beginStageCapture`), then `present`/`presentFrame` composites
 * back + front with the wipe shader: crossfade (`mix` by progress),
 * mask wipe (the native slope/intercept transfer over the mask
 * texture's alpha), or — when the mask resolver returns nothing
 * (unsupported procedural type) — the DOM-path crossfade fallback.
 * Mask rasters themselves are not reimplemented here: procedural and
 * fan patterns delegate to `proceduralWipeMask`/`fanWipeMask` in
 * wipe.ts, which pins every generator leaf, so the GPU mask texels
 * are the same bytes the DOM renderer uploads, sampled NEAREST.
 *
 * Phase progression is driven by the single frame clock: callers pass
 * one timestamp `now` (the same domain the frame-clock evaluator
 * uses) plus a clock spec anchored at `started` with the authored
 * `startTime` seed; `presentFrame` evaluates the wipe progress and
 * every quake spec at that same `now`, so a wipe and a quake can
 * never disagree about the current frame.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - Wipe request build 0x56e0d0 (500 ms default duration stored at
 *   0x56e122, argument jump table 0x56e524 maps ids 0..11 to
 *   type/time/speed/options/range/wait/key_wait_mode/
 *   real_time_flag/start_time); request store 0x6b3640 keeps
 *   `start_time` at [esi+0x2c] (load at 0x6b36e2) and the authored
 *   duration at [esi+0x30]; transition runner 0x6b3730 enters the
 *   stage swap 0x616060, which loops front/back object pages before
 *   the wipe wait 0x6b3800. The FBO pair here is the WebGL analogue
 *   of those two resident pages.
 * - `startTime` seed 0x630f54: `mov eax, [ecx+0x2c]` /
 *   `mov [ecx+0x28], eax` copies start_time into the elapsed clock
 *   and sets the state dword [ecx+0x64] = 2, so elapsed starts at
 *   startTime instead of 0 (mirrored by `siglusWipeStateAt`).
 * - Progress leaf 0x630f6c..0x630ff4: `cmp dword ptr [ecx+0x30], 0`
 *   at 0x630f6c (nonpositive duration yields progress 0x10000 at
 *   0x630f86); the speed dispatch on [ecx+0x4] at 0x630f8d selects
 *   linear (`mulsd` by the f64 65536.0 at [0xa86dc8], `divsd`,
 *   `cvttsd2si` at 0x630fa0), quadratic-in (0x630fab..0x630fbf),
 *   quadratic-out (0x630fca..0x630feb), and anything else stores 0
 *   (`xor edx, edx` at 0x630fef); the signed 16.16 result lands at
 *   [ecx+0x68] (0x630ff4), and `sub esi, [ecx+0x30]` / `js` at
 *   0x630ff1/0x630ff7 gates the finish call 0x6b37b0 at 0x630ff9.
 *   `wipeProgress16` in wipe.ts is that leaf; this module only
 *   re-anchors it onto the frame clock and clamps to [0, 1].
 * - Softness band widths for option[0] come from the tables at
 *   0x61c210 / 0x61c64c (`wipeSoftness` in wipe.ts: 0, 1/2, 3/4, 7/8,
 *   15/16, 31/32, 63/64, 127/128, 1; negative maps to 0, >= 8 maps
 *   to 1). The mask transfer itself is the embedded `tex2_mask`
 *   preshader (technique name strings at 0xa8.../file 0x681238 in
 *   .rdata, also listed at 0x6e3344): the established DOM port
 *   (siglusAnimateFanWipe, display-stage.ts) derives
 *   `slope = 255 - 254 * softness` and
 *   `intercept = (slope + 1) * progress - slope`, applied to the
 *   mask alpha and clamped; the shader below evaluates the same
 *   affine transfer per fragment.
 * - Procedural generators are leaves 0x6506f0/0x650830/0x650970
 *   (types 20/21/22 128-byte tables), 0x650c50/0x650cc0/0x650d30
 *   (30/31/32 8x8 tables), 0x650da0 (shuffled ramps 40-44), 0x6517c0
 *   (sector fill behind 60-69), 0x646ab0/0x646da0 (mode-60 fan sweep),
 *   plus the directional/radial builders cited in wipe.ts. This
 *   module reuses those pinned rasters verbatim; only the upload
 *   and compositing move to the GPU.
 * - Crossfade is the no-mask path of the DOM transition
 *   (siglusReplaceLayer animates opacity 0->1 over the outgoing
 *   page): the shader's mode 0 evaluates the same mix by progress.
 * - Quake calc 0x60a3a0 writes per-struct outputs x/y/zoom permille
 *   ([this+0xd8]/[this+0xdc]/[this+0xe0], init leaf 0x60a1e0): the
 *   zoom stage at 0x60a6c3 tests type == 2 (`cmp edx, 2` at
 *   0x60a6c3), clamps power to [0, 255] (`cmovg` at 0x60a6e1), takes
 *   peak = trunc(0x3e800 / (256 - power)) (`idiv` at 0x60a6f1) and
 *   mid = trunc((peak - 1000) / 2) + 1000 (0x60a6f6..0x60a705)
 *   before the quadratic quarters (ease-in 0x5bf610, ease-out
 *   0x5bf6b0) and the decay stage at 0x60a784. Waveforms are reused
 *   through `evaluateSiglusQuakeFrame` (frame-clock.ts) exactly as
 *   the scene evaluator does; this module only converts the
 *   evaluated permille/translation into shader uniforms. The
 *   sampling inverse `uv' = c + (uv - c - d) / zoom` mirrors the
 *   forward stage-space projection in frame-clock corners
 *   (zoom about the centre, then translate by dx/dy).
 *
 * Deliberate divergences: the composite treats the FBO texels as
 * straight alpha and evaluates one float `over` chain converted to
 * bytes once (the shaders.ts oracle convention); with the opaque
 * stage FBOs the engines render this equals the DOM layer stack.
 * Mask textures sample NEAREST (as in composer.ts) so a 1:1 present
 * reproduces the CPU mask bytes texel for texel; stage FBO textures
 * sample LINEAR, matching the native surface sampling. A quake
 * during a mask wipe samples the mask at the quake-transformed uv
 * (the mask is bound to the incoming front image). Softness inputs
 * outside [0, 1] clamp instead of propagating a negative slope.
 */
import {
  fanWipeMask,
  proceduralWipeMask,
  wipeProgress16,
  wipeSoftness,
  type CustomMaskWipe,
  type FanWipe,
} from '../wipe.js';
import {
  siglusQuakeDecayFactor,
  siglusVecQuakeDisplacement,
  siglusZoomQuakePermille,
} from '../display-quake.js';
import {siglusFloatToByte, type SiglusByte4} from './shaders.js';
import type {SiglusFrameQuakeSpec, SiglusRenderQuake} from './types.js';
import type {SiglusContextEventTarget} from './texture-cache.js';

/** Native VAs this presenter is verified against (anemoi 1.1.141.3). */
export const SIGLUS_WIPE_VA = Object.freeze({
  /** Wipe request builder 0x56e0d0 (500 ms default at 0x56e122). */
  requestBuild: 0x56e0d0,
  /** Request store 0x6b3640; start_time [esi+0x2c] loaded at 0x6b36e2. */
  requestStore: 0x6b3640,
  /** Transition runner 0x6b3730 (enters the stage swap 0x616060). */
  transitionRun: 0x6b3730,
  /** Stage front/back swap loop 0x616060. */
  stageSwap: 0x616060,
  /** startTime seed: elapsed [ecx+0x28] = start_time [ecx+0x2c] at 0x630f54. */
  startTimeSeed: 0x630f54,
  /** Progress leaf duration test `cmp [ecx+0x30], 0` at 0x630f6c. */
  progressDurationTest: 0x630f6c,
  /** Speed-mode dispatch on [ecx+0x4] inside the progress leaf, 0x630f8d. */
  progressSpeedDispatch: 0x630f8d,
  /** Progress result store [ecx+0x68] at 0x630ff4. */
  progressStore: 0x630ff4,
  /** Finish gate: elapsed-duration compare at 0x630ff1, call 0x6b37b0 at 0x630ff9. */
  progressFinishGate: 0x630ff1,
  /** Softness band table (wipeSoftness domain) cited at 0x61c210. */
  softnessTable: 0x61c210,
  /** Softness band table, second site 0x61c64c. */
  softnessTableSecond: 0x61c64c,
  /** Quake calculator 0x60a3a0 (outputs x/y/zoom permille). */
  quakeCalc: 0x60a3a0,
  /** Zoom stage type test `cmp edx, 2` at 0x60a6c3. */
  quakeZoomStage: 0x60a6c3,
  /** Zoom power clamp `cmovg` bound 255 at 0x60a6e1. */
  quakeZoomPowerClamp: 0x60a6e1,
  /** Zoom peak `idiv` of 0x3e800 by (256 - power) at 0x60a6f1. */
  quakeZoomPeakDivide: 0x60a6f1,
  /** Quake decay stage 0x60a784. */
  quakeDecayStage: 0x60a784,
  /**
   * Actual anemoi 1.1.141.3 wipe renderer dispatch (0x628c40: type 0 ->
   * 0x629030, type 1 inline, type 2 inline, 5..152 -> 0x629016 ->
   * 0x6292a0 -> 0x6277c0, 50 -> 0x6299d0, 200/300/301 -> 0x62a360,
   * 210..215 -> 0x62b5f0, 220 -> 0x629ce0, 221 -> 0x629f70,
   * 230/231 -> 0x62d140, 240..243 -> 0x62c540, 900/901 -> 0x628a6e
   * -> 0x6572f0).
   */
  rendererDispatch: 0x628c40,
  type0Crossfade: 0x629030,
  type50Render: 0x6299d0,
  type200Scroll: 0x62a360,
  type200ScrollCore: 0x62a550,
  /** Type 200 mode-1 translation helper (0x62b1b0) and mode-2 helper (0x62b350). */
  type200ScrollTranslate: 0x62b1b0,
  type200ScrollSecondary: 0x62b350,
  /** Type 301 cross-scroll loop 0x62abcd (two angle tracks). */
  type301CrossScroll: 0x62abcd,
  type210Shutter: 0x62b5f0,
  /** Shutter family handler 0x62b5f0: geometry 0x62b730, 210/211 anchor
   * helper 0x62bac0 (12-way anchor jump 0x62bd78, alpha lerp 0x62dab0),
   * 212..215 vertex/UV builder 0x62bdb0 (UV mode jump 0x62c510; type 215
   * sub-rect projection 0x62bf11..0x62c0dd and option alpha 0x62be32). */
  shutterGeometry: 0x62b730,
  shutterAnchor: 0x62bac0,
  shutterAnchorJump: 0x62bd78,
  shutterAlphaLerp: 0x62dab0,
  shutterVertexBuilder: 0x62bdb0,
  shutterUvModeJump: 0x62c510,
  type220Wave: 0x629ce0,
  type221Wave: 0x629f70,
  /** Wave parameter helper 0x62a200 (opt0 axis, opt1 >= 1, opt4 reverse). */
  waveParams: 0x62a200,
  type230Blind: 0x62d140,
  type230BlindCore: 0x62d420,
  type240Split: 0x62c540,
  /** Type 240..243 high-level geometry / option-curve core 0x62ca30. */
  type240SplitCore: 0x62ca30,
  /** Low-device rewrite 0x6b35c0 (device level [0xae1a34+0xa8] < 2). */
  wipeDeviceLevelDowngrade: 0x6b35c0,
  type900Mask: 0x6572f0,
  /** Procedural mask dispatcher 0x6277c0 (type switch at 0x627840). */
  proceduralDispatch: 0x6277c0,
  proceduralTypeSwitch: 0x627840,
  /** Procedural byte-table 0x628ba4[type-5] -> jump table 0x628ab8. */
  proceduralByteTable: 0x628ba4,
  proceduralJumpTable: 0x628ab8,
  /** Fixed 4x4 dissolve tiler 0x650550 and stack rows 0x62789b/0x6278e2. */
  patternTiler: 0x650550,
  type10PatternRow: 0x62789b,
  type11PatternRow: 0x6278e2,
  /** Anemoi softness transfer 0x629540 (option table at 0xa86b94, jump table 0x6299a0). */
  softnessTransferAnemoi: 0x629540,
  softnessTableAnemoi: 0xa86b94,
  softnessJumpTableAnemoi: 0x6299a0,
  progressScaleAnemoi: 0xa86b0c,
});

/** Native scalar constants used by the wipe/quake transfer math. */
export const SIGLUS_WIPE_CONSTANTS = Object.freeze({
  /** 16.16 progress scale: the f64 65536.0 at [0xa86dc8]. */
  progressScale16: 65536,
  /** Mask transfer slope at softness 0 (`255 - 254 * softness`). */
  slopeAtSharp: 255,
  /** Slope span per unit softness. */
  slopeSpan: 254,
  /** Default wipe duration 500 ms (store at 0x56e122). */
  defaultDurationMs: 500,
  /** Zoom permille identity (init leaf stores 1000 at [this+0xe0]). */
  quakeIdentityZoomPermille: 1000,
});

/**
 * Native option/curve constants for the 220/221 wave, 230/231 blind and
 * 240..243 split families, verified against anemoi 1.1.141.3:
 * - 0x62d420 blind preset jump tables 0x62da54 / 0x62da7c: f32 A from
 *   0xa86b1c..0xa86b40 (0.001..0.01), f32 B from 0xa86b48..0xa86b94
 *   (0.025..0.5), both multiplied by 10000.0 at 0xa86e2c; progress is
 *   quantized to 50 steps (`mulss 50.0` 0xa86df8), type 231 to 25 steps
 *   (0xa86de4), with the final-snap comparison against 0.95 (0xa86bcc),
 *   quadratic halves at 32768/65536 (0xa86db0/0xa86dc8), and 1/65536
 *   progress scaling (0xa86b0c).
 * - 0x62a200 wave helper: opt0 axis (0 = height, !=0 = width), opt1
 *   clamped to >= 1, opt2/opt3 constants at [state+0x104]/[+0x108],
 *   type 221 opt4 reverses progress + page order (0x629fb8..0x629fd5).
 * - 0x6b35c0 downgrade: 220 -> 221 with opt4 = 0; 240/241 -> 214 with
 *   options [11,0,old0,old1,...]; 242/243 -> 214 with opt0 = opt1 = 0.
 */
export const SIGLUS_WIPE_NATIVE_CONSTANTS = Object.freeze({
  blindPresetMax: 9,
  blindPresetStart: Object.freeze([
    0.001, 0.002, 0.003, 0.004, 0.005, 0.006, 0.007, 0.008, 0.009, 0.01,
  ] as const),
  blindPresetSpan: Object.freeze([0.025, 0.04, 0.06, 0.08, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5] as const),
  blindSteps230: 50,
  blindSteps231: 25,
  blind231EndSnap: 0.95,
  blindProgressScale: 65536,
  blindQuadHalf: 32768,
  blindFixedScale: 10000,
  blindAlphaMax: 255,
  waveDefaultAxis: 'height',
  waveMinWaves: 1,
  waveReverseType: 221,
  waveHighLevelType: 220,
  waveHighLevelShaderPair: Object.freeze([0x1938, 0x193c] as const),
  waveType221ShaderPair: Object.freeze([0x1940, 0x1944] as const),
  splitCurveMaxOption: 10,
  splitShaderPair240: 0x1948,
  splitShaderPair241: 0x194c,
  splitPair240Options: Object.freeze([2, 3, 4, 5, 6] as const),
  splitPair242Options: Object.freeze([0, 1, 2, 3, 4] as const),
  scrollDirectionMapType200: Object.freeze(['y', 'y', 'x', 'x'] as const),
  scrollDirectionInvertType200: Object.freeze([0, 1, 0, 1] as const),
  scrollHelperProgressMidpoint: 0x8000,
});

/**
 * Every wipe type `proceduralWipeMask` generates a raster for,
 * including the device-level rewrites (220->221, 240-243->214 in
 * wipe.ts). This covers the 21 verified SSR wipe types (0/1/900 plus
 * the 18 procedural types exercised by the SSR tests) and every
 * additional native generator the CPU path supports.
 */
export const SIGLUS_WIPE_PROCEDURAL_TYPES = Object.freeze([
  5, 10, 11, 20, 21, 22, 30, 31, 32, 40, 41, 42, 43, 44, 50, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69,
  70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 90, 91, 92, 93, 100, 101, 102, 110, 111,
  120, 121, 122, 130, 131, 132, 140, 141, 142, 150, 151, 152, 200, 210, 211, 212, 213, 214, 215,
  220, 221, 230, 231, 240, 241, 242, 243, 300, 301,
] as const);

/**
 * Native wipe-type mode families from the anemoi 1.1.141.3 dispatch
 * (0x628c40 / 0x627840 / 0x628ba4). Types not present are unsupported
 * native IDs whose constructor path is a no-op (0x628a8b epilogue).
 */
export const SIGLUS_WIPE_NATIVE_MODES = Object.freeze({
  crossfade: Object.freeze([0]),
  instant: Object.freeze([1, 2]),
  direction: Object.freeze([100, 110]),
  origin: Object.freeze([
    60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79,
  ]),
  split: Object.freeze([121, 122, 141, 142, 230, 231, 240, 241, 242, 243]),
  mosaic: Object.freeze([10, 11]),
  shutter: Object.freeze([210, 211, 212, 213, 214, 215]),
  blind: Object.freeze([102, 150, 151, 152]),
  fan: Object.freeze([
    60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79,
  ]),
  mask: Object.freeze([900, 901]),
  zoom: Object.freeze([50]),
  scroll: Object.freeze([200, 300, 301]),
  wave: Object.freeze([220, 221]),
  pattern: Object.freeze([20, 21, 22, 30, 31, 32, 90, 91, 92, 93]),
  shuffle: Object.freeze([40, 41, 42, 43, 44]),
  gradient: Object.freeze([5, 101, 120, 130, 131, 132]),
  radial: Object.freeze([80, 81, 82, 83]),
} as const);

/** Required corpus wipe types observed across the 8 commercial Scene.pck files. */
export const SIGLUS_WIPE_CORPUS_TYPES = Object.freeze([
  0, 1, 10, 11, 20, 40, 41, 42, 50, 60, 70, 72, 73, 80, 81, 83, 100, 101, 102, 110, 120, 150, 200,
  214, 220, 221, 230, 231, 240, 241, 242, 301, 900, 901,
] as const);

/** Texture unit assignments for the wipe composite samplers. */
export const SIGLUS_WIPE_TEXTURE_UNITS = Object.freeze({
  front: 0,
  back: 1,
  mask: 2,
});

/** Fixed attribute location of the fullscreen quad positions (uv space). */
export const SIGLUS_WIPE_ATTRIBUTE_LOCATIONS = Object.freeze({
  position: 0,
});

/** One uniform of the wipe shader layout. */
export interface SiglusWipeShaderUniform {
  readonly name: string;
  readonly glslType: string;
  /** Texture unit for sampler uniforms, otherwise undefined. */
  readonly textureUnit?: number;
}

/**
 * Uniform layout, in declaration order. `uMode` 0 = crossfade by
 * `uProgress`, 1 = mask transfer (`clamp(uSlope * mask.a +
 * uIntercept)`). The quake uniforms carry the inverse stage
 * projection in uv space: `suv = center + (uv - center - offset) /
 * zoom`.
 */
export const SIGLUS_WIPE_UNIFORMS: readonly SiglusWipeShaderUniform[] = Object.freeze([
  {name: 'uFront', glslType: 'sampler2D', textureUnit: SIGLUS_WIPE_TEXTURE_UNITS.front},
  {name: 'uBack', glslType: 'sampler2D', textureUnit: SIGLUS_WIPE_TEXTURE_UNITS.back},
  {name: 'uMask', glslType: 'sampler2D', textureUnit: SIGLUS_WIPE_TEXTURE_UNITS.mask},
  {name: 'uMode', glslType: 'int'},
  {name: 'uProgress', glslType: 'float'},
  {name: 'uSlope', glslType: 'float'},
  {name: 'uIntercept', glslType: 'float'},
  {name: 'uQuakeCenterUv', glslType: 'vec2'},
  {name: 'uQuakeOffsetUv', glslType: 'vec2'},
  {name: 'uQuakeZoom', glslType: 'float'},
]);

/** GLSL ES 3.00 fullscreen vertex shader (positions are uv-space corners). */
export const SIGLUS_WIPE_VERTEX_SHADER_SOURCE = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
layout(location = 0) in vec2 aPosition;
out vec2 vUv;
void main() {
  vUv = aPosition;
  gl_Position = vec4(aPosition * 2.0 - 1.0, 0.0, 1.0);
}
`;

/**
 * GLSL ES 3.00 wipe composite: sample front/back (and the mask) at
 * the quake-inverse uv clamped to [0, 1] (no wrap/edge bleed), derive
 * the effective front alpha (progress for crossfade, slope/intercept
 * transfer for mask wipes), then one straight-alpha `over` step.
 * Blending is off during the present; the result replaces the target
 * texel.
 */
export const SIGLUS_WIPE_FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uFront;
uniform sampler2D uBack;
uniform sampler2D uMask;
uniform int uMode;
uniform float uProgress;
uniform float uSlope;
uniform float uIntercept;
uniform vec2 uQuakeCenterUv;
uniform vec2 uQuakeOffsetUv;
uniform float uQuakeZoom;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 suv = uQuakeCenterUv + (vUv - uQuakeCenterUv - uQuakeOffsetUv) / uQuakeZoom;
  suv = clamp(suv, 0.0, 1.0);
  vec4 front = texture(uFront, suv);
  vec4 back = texture(uBack, suv);
  float a = uProgress;
  if (uMode == 1) {
    float m = texture(uMask, suv).a;
    a = clamp(uSlope * m + uIntercept, 0.0, 1.0);
  }
  float fa = a * front.a;
  vec3 rgb = mix(back.rgb, front.rgb, fa);
  float alpha = fa + back.a * (1.0 - fa);
  outColor = vec4(rgb, alpha);
}
`;

/**
 * Which raster drives a transition. `crossfade` is native type 0 (or
 * the fallback when a procedural type has no raster), `instant` is
 * type 1 (single-pass; the router pairs it with duration 0),
 * `mask` is a custom G00 mask (`mask_wipe`/`mask_wipe_all`, values
 * at the graphic's own resolution), `fan` is type 60, and
 * `procedural` is every other generated type.
 */
export type SiglusWipeSource =
  | {readonly kind: 'crossfade'}
  | {readonly kind: 'instant'}
  | {readonly kind: 'mask'; readonly mask: CustomMaskWipe}
  | {readonly kind: 'fan'; readonly fan: FanWipe}
  | {
      readonly kind: 'procedural';
      readonly wipeType: number;
      readonly options: readonly number[];
      /** Native device level; absent/1 keeps the 0x6b35c0 downgrade contract. */
      readonly deviceLevel?: number;
    };

/**
 * Build the wipe source for a native wipe type, mirroring the
 * command-router dispatch (0x56e0d0 handler): type 0 crossfade,
 * type 1 instant, type 60 fan with `wipeSoftness(options[0])`
 * (negative softness maps to 0 at 0x61c210, quadrant clamped
 * [0, 4)), everything else procedural unless a custom mask is
 * supplied (the `mask_wipe` path).
 */
export function siglusWipeSourceForNativeType(
  wipeType: number,
  options: readonly number[] = [],
  customMask?: CustomMaskWipe,
  deviceLevel?: number,
): SiglusWipeSource {
  if (!Number.isFinite(wipeType)) throw new TypeError('Siglus wipe type must be finite');
  const type = Math.trunc(wipeType);
  if (type === 0) return Object.freeze({kind: 'crossfade' as const});
  if (type === 1 || type === 2) return Object.freeze({kind: 'instant' as const});
  if (customMask !== undefined) return Object.freeze({kind: 'mask' as const, mask: customMask});
  if (type === 60) {
    const quadrant = Number(options[1] ?? 0);
    return Object.freeze({
      kind: 'fan' as const,
      fan: Object.freeze({
        softness: wipeSoftness(Number(options[0] ?? 0)),
        quadrant: quadrant >= 0 && quadrant < 4 ? Math.trunc(quadrant) : 0,
        reverse: Boolean(options[2] ?? 0),
      }),
    });
  }
  return Object.freeze({
    kind: 'procedural' as const,
    wipeType: type,
    options: Object.freeze([...options]),
    ...(deviceLevel !== undefined && Number(deviceLevel) >= 2 ? {deviceLevel: 2} : {}),
  });
}

/** Custom-mask source for `mask_wipe` (type 900 in the SSR census). */
export function siglusMaskWipeSource(mask: CustomMaskWipe): SiglusWipeSource {
  if (!mask || !(mask.values instanceof Uint8Array)) {
    throw new TypeError('Siglus mask wipe needs a CustomMaskWipe with byte values');
  }
  return Object.freeze({kind: 'mask' as const, mask});
}

/**
 * Clock spec for one wipe, in the frame-clock timestamp domain.
 * `started` is the anchor the caller evaluated the stage at;
 * `startTime` is the authored seed copied into the elapsed clock at
 * 0x630f54. `duration` is the authored total (500 ms default,
 * 0 for the instant type).
 */
export interface SiglusWipeClockSpec {
  readonly started: number;
  readonly duration: number;
  /** Native speed mode: 0 linear, 1 quadratic-in, 2 quadratic-out, else 0. */
  readonly speedMode?: number;
  /** Authored start_time seed in ms (default 0). */
  readonly startTime?: number;
}

/** Immutable wipe phase evaluated at one timestamp. */
export interface SiglusWipeState {
  /** Elapsed ms on the wipe clock: startTime + max(0, now - started). */
  readonly elapsed: number;
  readonly duration: number;
  /** Signed 16.16 progress from the native leaf (wipeProgress16). */
  readonly progress16: number;
  /** progress16 / 65536 clamped to [0, 1]. */
  readonly progress01: number;
  /** True once elapsed reaches the duration (finish gate 0x630ff1). */
  readonly finished: boolean;
}

function clamp01(value: number): number {
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

function assertFiniteNumber(value: number, name: string): void {
  if (!Number.isFinite(value)) throw new TypeError(`Siglus wipe ${name} must be finite`);
}

/**
 * Evaluate the wipe phase at `now` — the single-clock read the
 * presenter shares with the quake evaluation. Elapsed is
 * `startTime + max(0, now - started)` (the seed copied at 0x630f54
 * plus frame-clock progression); progress16 delegates to
 * `wipeProgress16` (leaf 0x630f6c..0x630ff4, including the
 * nonpositive-duration 0x10000 case and the speed dispatch at
 * 0x630f8d). `finished` mirrors the native gate: elapsed has
 * reached the (positive) duration, or the duration is
 * nonpositive.
 */
export function siglusWipeStateAt(spec: SiglusWipeClockSpec, now: number): SiglusWipeState {
  assertFiniteNumber(now, 'timestamp');
  assertFiniteNumber(spec.started, 'started');
  assertFiniteNumber(spec.duration, 'duration');
  const startTime = spec.startTime ?? 0;
  assertFiniteNumber(startTime, 'startTime');
  const speedMode = spec.speedMode ?? 0;
  assertFiniteNumber(speedMode, 'speedMode');
  const elapsed = Math.trunc(startTime) + Math.max(0, Math.trunc(now - spec.started));
  const duration = Math.trunc(spec.duration);
  const progress16 = wipeProgress16(elapsed, duration, Math.trunc(speedMode));
  return Object.freeze({
    elapsed,
    duration,
    progress16,
    progress01: clamp01(progress16 / SIGLUS_WIPE_CONSTANTS.progressScale16),
    finished: duration <= 0 || elapsed >= duration,
  });
}

/**
 * Mask transfer slope in the DOM/native byte domain:
 * `255 - 254 * softness` (softness 0 sharp -> 255, softness 1 ->
 * 1). Softness is clamped to [0, 1] (see the header divergence
 * note); non-finite input throws.
 */
export function siglusWipeSoftnessSlope(softness: number): number {
  assertFiniteNumber(softness, 'softness');
  return SIGLUS_WIPE_CONSTANTS.slopeAtSharp - SIGLUS_WIPE_CONSTANTS.slopeSpan * clamp01(softness);
}

/**
 * Slope/intercept pair for one mask present at `progress01`:
 * `intercept = (slope + 1) * progress - slope`, the per-frame
 * feFuncA update of the DOM path. The shader applies
 * `clamp(slope * maskAlpha + intercept, 0, 1)` per fragment.
 */
export function siglusWipeSlopeIntercept(
  softness: number,
  progress01: number,
): {readonly slope: number; readonly intercept: number} {
  assertFiniteNumber(progress01, 'progress');
  const slope = siglusWipeSoftnessSlope(softness);
  return Object.freeze({slope, intercept: (slope + 1) * clamp01(progress01) - slope});
}

/**
 * Effective front alpha for one mask texel (byte value, slope and
 * intercept from `siglusWipeSlopeIntercept`): the affine transfer
 * clamped to [0, 1], mirroring the shader's `clamp(...)`.
 */
export function siglusWipeMaskAlpha(maskByte: number, slope: number, intercept: number): number {
  assertFiniteNumber(maskByte, 'mask byte');
  assertFiniteNumber(slope, 'slope');
  assertFiniteNumber(intercept, 'intercept');
  return clamp01(slope * (maskByte / 255) + intercept);
}

/** Resolved mask raster ready to upload (values at its own resolution). */
export interface SiglusWipeResolvedMask {
  readonly width: number;
  readonly height: number;
  readonly softness: number;
  readonly values: Uint8Array;
}

/**
 * Resolve a wipe source to mask bytes at the stage size. Procedural
 * and fan rasters generate at `width` x `height` through the pinned
 * wipe.ts generators; a custom mask keeps its own resolution (the
 * DOM path stretches it over the stage, and uv sampling does the
 * same). Crossfade/instant — and procedural types with no generator
 * (`proceduralWipeMask` returns undefined) — resolve to undefined,
 * which presenters treat as the crossfade fallback.
 */
export function siglusWipeResolveMask(
  source: SiglusWipeSource,
  width: number,
  height: number,
): SiglusWipeResolvedMask | undefined {
  assertFiniteNumber(width, 'stage width');
  assertFiniteNumber(height, 'stage height');
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new TypeError('Siglus wipe stage size must be positive integers');
  }
  switch (source.kind) {
    case 'crossfade':
    case 'instant':
      return undefined;
    case 'mask': {
      const {mask} = source;
      if (
        !Number.isInteger(mask.width) ||
        !Number.isInteger(mask.height) ||
        mask.width <= 0 ||
        mask.height <= 0 ||
        mask.values.length !== mask.width * mask.height
      ) {
        throw new TypeError('Siglus mask wipe values must match the mask dimensions');
      }
      assertFiniteNumber(mask.softness, 'mask softness');
      return Object.freeze({
        width: mask.width,
        height: mask.height,
        softness: clamp01(mask.softness),
        values: mask.values,
      });
    }
    case 'fan': {
      const values = fanWipeMask(width, height, source.fan);
      return Object.freeze({
        width,
        height,
        softness: clamp01(source.fan.softness),
        values,
      });
    }
    case 'procedural': {
      const mask = proceduralWipeMask(
        source.wipeType,
        width,
        height,
        source.options,
        source.deviceLevel ?? 1,
      );
      if (!mask) return undefined;
      return Object.freeze({
        width: mask.width,
        height: mask.height,
        softness: clamp01(mask.softness),
        values: mask.values,
      });
    }
  }
}

/** Expand 1-byte mask values to RGBA8 rows (alpha = value, rgb = 0). */
export function siglusWipeMaskRgbaBytes(values: Uint8Array): Uint8Array {
  if (!(values instanceof Uint8Array)) {
    throw new TypeError('Siglus wipe mask values must be a Uint8Array');
  }
  const rgba = new Uint8Array(values.length * 4);
  for (let i = 0; i < values.length; i++) rgba[i * 4 + 3] = values[i]!;
  return rgba;
}

/** Inputs of the wipe composite oracle (one texel triple). */
export interface SiglusWipeBlendInput {
  /** Native/eased progress in [0, 1] (clamped). */
  readonly progress01: number;
  /** Mask texel byte; when present the mask transfer replaces progress. */
  readonly maskByte?: number;
  /** Softness for the mask transfer (default 0, sharp). */
  readonly softness?: number;
}

/**
 * CPU oracle for the wipe fragment shader: one float chain
 * (progress or mask-transfer alpha, `fa = a * front.a`, rgb mix,
 * alpha over) converted to bytes once with the round-half-up RGBA8
 * conversion — the same conversion a WebGL2 write performs, so the
 * presenter and this oracle agree texel for texel at 1:1 sampling.
 */
export function siglusWipeBlendPixel(
  front: SiglusByte4,
  back: SiglusByte4,
  input: SiglusWipeBlendInput,
): SiglusByte4 {
  assertFiniteNumber(input.progress01, 'progress');
  let a = clamp01(input.progress01);
  if (input.maskByte !== undefined) {
    const {slope, intercept} = siglusWipeSlopeIntercept(input.softness ?? 0, a);
    a = siglusWipeMaskAlpha(input.maskByte, slope, intercept);
  }
  const fa = a * (front[3]! / 255);
  const mix = (f: number, b: number): number => {
    const bf = b / 255;
    const ff = f / 255;
    return siglusFloatToByte(bf + (ff - bf) * fa);
  };
  return [
    mix(front[0]!, back[0]!),
    mix(front[1]!, back[1]!),
    mix(front[2]!, back[2]!),
    siglusFloatToByte(fa + (back[3]! / 255) * (1 - fa)),
  ];
}

/** Quake projection uniforms in uv space (shader-ready, frozen). */
export interface SiglusWipeQuakeUniforms {
  readonly centerUv: readonly [number, number];
  readonly offsetUv: readonly [number, number];
  readonly zoom: number;
  readonly active: boolean;
}

/** Identity quake uniforms (no translation, unit zoom, stage centre). */
export const SIGLUS_WIPE_IDENTITY_QUAKE: SiglusWipeQuakeUniforms = Object.freeze({
  centerUv: Object.freeze([0.5, 0.5] as const),
  offsetUv: Object.freeze([0, 0] as const),
  zoom: 1,
  active: false,
});

/**
 * Convert an evaluated stage quake (`SiglusRenderQuake`: integer
 * dx/dy in stage pixels, zoom permille with 1000 = identity) into
 * uv-space shader uniforms. Stage y points down, GL uv y points up,
 * so the centre is `(cx/W, 1 - cy/H)` about
 * `(W/2 + offX, H/2 + offY)` and the offset is `(dx/W, -dy/H)` —
 * the same centre the frame-clock corner fold zooms about. Zoom
 * comes from the permille verbatim (`/ 1000`); a nonpositive or
 * non-finite permille throws, since the shader divides by it.
 */
export function siglusWipeQuakeUvUniforms(
  quake: SiglusRenderQuake,
  size: {readonly width: number; readonly height: number},
  zoomCenterOffset: readonly [number, number] = [0, 0],
): SiglusWipeQuakeUniforms {
  assertFiniteNumber(size.width, 'stage width');
  assertFiniteNumber(size.height, 'stage height');
  if (size.width <= 0 || size.height <= 0) {
    throw new TypeError('Siglus quake stage size must be positive');
  }
  assertFiniteNumber(quake.dx, 'quake dx');
  assertFiniteNumber(quake.dy, 'quake dy');
  assertFiniteNumber(quake.zoomPermille, 'quake zoom permille');
  if (!(quake.zoomPermille > 0)) {
    throw new RangeError('Siglus quake zoom permille must be positive');
  }
  assertFiniteNumber(zoomCenterOffset[0]!, 'quake zoom centre x');
  assertFiniteNumber(zoomCenterOffset[1]!, 'quake zoom centre y');
  const centerX = size.width / 2 + zoomCenterOffset[0]!;
  const centerY = size.height / 2 + zoomCenterOffset[1]!;
  const plusZero = (value: number): number => (value === 0 ? 0 : value);
  return Object.freeze({
    centerUv: Object.freeze([centerX / size.width, 1 - centerY / size.height] as const),
    offsetUv: Object.freeze([
      plusZero(quake.dx / size.width),
      plusZero(-quake.dy / size.height),
    ] as const),
    zoom: quake.zoomPermille / 1000,
    active: Boolean(quake.active),
  });
}

/**
 * Forward stage-space quake projection of one point, mirroring the
 * frame-clock corner fold: zoom about the stage centre (plus the
 * offset), then translate by (dx, dy). The shader evaluates the
 * inverse (`siglusQuakeSampleUv`); the two are exact inverses.
 */
export function siglusQuakeProjectStagePoint(
  point: readonly [number, number],
  quake: SiglusRenderQuake,
  size: {readonly width: number; readonly height: number},
  zoomCenterOffset: readonly [number, number] = [0, 0],
): readonly [number, number] {
  assertFiniteNumber(point[0]!, 'point x');
  assertFiniteNumber(point[1]!, 'point y');
  assertFiniteNumber(size.width, 'stage width');
  assertFiniteNumber(size.height, 'stage height');
  if (size.width <= 0 || size.height <= 0) {
    throw new TypeError('Siglus quake stage size must be positive');
  }
  assertFiniteNumber(zoomCenterOffset[0]!, 'quake zoom centre x');
  assertFiniteNumber(zoomCenterOffset[1]!, 'quake zoom centre y');
  const centerX = size.width / 2 + zoomCenterOffset[0]!;
  const centerY = size.height / 2 + zoomCenterOffset[1]!;
  const zoom = quake.zoomPermille / 1000;
  return Object.freeze([
    centerX + (point[0]! - centerX) * zoom + quake.dx,
    centerY + (point[1]! - centerY) * zoom + quake.dy,
  ] as const);
}

/**
 * Inverse sampling uv for one output uv — the exact expression the
 * fragment shader evaluates:
 * `center + (uv - center - offset) / zoom`.
 */
export function siglusQuakeSampleUv(
  uv: readonly [number, number],
  uniforms: SiglusWipeQuakeUniforms,
): readonly [number, number] {
  assertFiniteNumber(uv[0]!, 'uv x');
  assertFiniteNumber(uv[1]!, 'uv y');
  if (!(uniforms.zoom > 0)) throw new RangeError('Siglus quake zoom must be positive');
  const [cu, cv] = uniforms.centerUv;
  const [ou, ov] = uniforms.offsetUv;
  return Object.freeze([
    cu! + (uv[0]! - cu! - ou!) / uniforms.zoom,
    cv! + (uv[1]! - cv! - ov!) / uniforms.zoom,
  ] as const);
}

/**
 * Native calc 0x60a3a0 expiration guard for one frame-clock quake
 * spec. The calc leaf's finite-total gate (`sub eax, ecx` / `jns` at
 * 0x60a3f4/0x60a3f6) and the end-leaf gate (`end_elapsed -
 * end_duration` / `jns` at 0x60a9b3..0x60a9b7) both jump to the init
 * leaf 0x60a1e0, which resets outputs to (0, 0, 1000) and type -1, so
 * an expired spec contributes nothing instead of holding its last
 * waveform sample. A nonpositive period takes the reset gate at
 * 0x60a3bf (`test edi, edi` / `jle` at 0x60a3bf..0x60a3c1).
 */
export function siglusQuakeSpecExpiredAt(spec: SiglusFrameQuakeSpec, now: number): boolean {
  if (!spec || typeof spec !== 'object') return true;
  if (!Number.isFinite(now)) return false;
  const baseElapsed = spec.savedElapsed ?? Math.max(0, Math.trunc(now - spec.started));
  const endDuration = spec.endDuration ?? 0;
  const hasEnding = endDuration > 0 && spec.endStarted !== undefined;
  let rawElapsed = baseElapsed;
  if (hasEnding) {
    const endElapsed = Math.max(0, Math.trunc(now - (spec.endStarted as number)));
    if (endElapsed >= endDuration) return true;
    rawElapsed = (spec.endBaseElapsed ?? 0) + endElapsed;
  }
  if (spec.type === 'steps') {
    const total = (spec.steps ?? []).reduce((sum, [, , ms]) => sum + Math.max(0, ms), 0);
    return !(total > 0) || rawElapsed >= total;
  }
  const period = spec.period | 0;
  if (!(period > 0)) return true;
  const cycles = spec.cycles | 0;
  const decayCycles = spec.decayCycles | 0;
  const infinite = cycles === 0 && decayCycles === 0;
  if (infinite) return false;
  const total = Math.imul((cycles + decayCycles) | 0, period);
  return rawElapsed >= total;
}

/**
 * Native-accurate quake frame evaluation for the presenter/resolver
 * (0x60a3a0). Mirrors `evaluateSiglusQuakeFrame`, with the calc leaf's
 * exact rounding and end-time gates:
 * - expired finite totals / finished endings skip the spec (the init
 *   leaf 0x60a1e0 resets outputs to 0,0,1000);
 * - zoom decay at 0x60a961..0x60a988 multiplies `(permille - 1000)` by
 *   the decay factor in double, adds 1000.0, then truncates once via
 *   `cvttsd2si`;
 * - the ending stage at 0x60ab2a..0x60ab49 likewise adds 1000.0
 *   before `cvttsd2si` (not truncating the delta before the add).
 */
export function evaluateSiglusNativeQuakeFrame(
  specs: readonly SiglusFrameQuakeSpec[],
  now: number,
): SiglusRenderQuake {
  if (!Number.isFinite(now)) {
    throw new TypeError('Siglus frame clock timestamp must be a finite number');
  }
  let dx = 0;
  let dy = 0;
  let zoomPermille = 1000;
  let zoomSeen = false;
  let active = false;
  for (const spec of specs) {
    const baseElapsed = spec.savedElapsed ?? Math.max(0, Math.trunc(now - spec.started));
    const endDuration = spec.endDuration ?? 0;
    const hasEnding = endDuration > 0 && spec.endStarted !== undefined;
    let rawElapsed = baseElapsed;
    let factor = 1;
    if (hasEnding) {
      const endElapsed = Math.max(0, Math.trunc(now - (spec.endStarted as number)));
      if (endElapsed >= endDuration) continue;
      factor = 1 - Math.min(1, endElapsed / endDuration);
      rawElapsed = (spec.endBaseElapsed ?? 0) + endElapsed;
    }
    if (spec.type === 'steps') {
      const steps = spec.steps ?? [];
      const total = steps.reduce((sum, [, , ms]) => sum + Math.max(0, ms), 0);
      if (!(total > 0) || rawElapsed >= total) continue;
      let cursor = 0;
      for (const [stepX, stepY, ms] of steps) {
        if (ms <= 0) continue;
        if (rawElapsed < cursor + ms) {
          dx += Math.trunc(stepX * factor) || 0;
          dy += Math.trunc(stepY * factor) || 0;
          active = true;
          break;
        }
        cursor += ms;
      }
      continue;
    }
    const period = spec.period | 0;
    if (!(period > 0)) continue;
    const cycles = spec.cycles | 0;
    const decayCycles = spec.decayCycles | 0;
    const infinite = cycles === 0 && decayCycles === 0;
    const total = Math.imul((cycles + decayCycles) | 0, period);
    // 0x60a3f1 imul total + 0x60a3f4/f6 jns init: past a finite total the
    // native struct is reset, never left on its last waveform value.
    if (!infinite && rawElapsed >= total) continue;
    if (hasEnding) active = true;
    if (spec.type === 2) {
      const raw = siglusZoomQuakePermille(period, 0, 0, spec.power | 0)(rawElapsed);
      const decayFactor = siglusQuakeDecayFactor(rawElapsed, cycles, decayCycles, period, infinite);
      const decayed = decayFactor === 1 ? raw : Math.trunc((raw - 1000) * decayFactor + 1000);
      const adjusted = hasEnding ? Math.trunc((decayed - 1000) * factor + 1000) : decayed;
      if (!zoomSeen) {
        zoomSeen = true;
        zoomPermille = adjusted;
      }
      active = true;
      continue;
    }
    const centered = spec.type === 1 || Boolean(spec.centered);
    const displacement = siglusVecQuakeDisplacement(
      period,
      cycles,
      decayCycles,
      spec.power | 0,
      spec.direction ?? [1, 0],
      centered,
    )(rawElapsed);
    dx += hasEnding ? Math.trunc(displacement[0]! * factor) || 0 : displacement[0]!;
    dy += hasEnding ? Math.trunc(displacement[1]! * factor) || 0 : displacement[1]!;
    active = true;
  }
  return {dx, dy, zoomPermille, active};
}

/** One uploaded texture the presenter can sample. */
export interface SiglusWipeTextureRef {
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
}

/** One FBO-backed stage surface (a front or back page). */
export interface SiglusWipeStageSurface {
  readonly framebuffer: WebGLFramebuffer;
  readonly ref: SiglusWipeTextureRef;
}

/** A pooled front/back FBO pair at one stage size. */
export interface SiglusWipeStagePair {
  readonly width: number;
  readonly height: number;
  readonly front: SiglusWipeStageSurface;
  readonly back: SiglusWipeStageSurface;
}

/** Render target for `present` (null framebuffer = the canvas). */
export interface SiglusWipeRenderTarget {
  readonly framebuffer: WebGLFramebuffer | null;
  readonly width: number;
  readonly height: number;
}

export interface SiglusWipePresenterOptions {
  /** When given, `webglcontextlost`/`webglcontextrestored` drive recovery. */
  readonly contextTarget?: SiglusContextEventTarget;
  /** Maximum simultaneously acquired FBO pairs. Defaults to 2. */
  readonly fboPoolSize?: number;
  /** Maximum cached prepared masks before oldest-first eviction. Defaults to 32. */
  readonly maskCacheSize?: number;
}

export interface SiglusWipePresenterStats {
  readonly presents: number;
  readonly captures: number;
  readonly maskUploads: number;
  readonly maskCacheHits: number;
  readonly fboCreated: number;
  readonly pairsAcquired: number;
  readonly pairsReleased: number;
  readonly pairsInUse: number;
  readonly pairsPooled: number;
}

/** Inputs of one composite present. */
export interface SiglusWipePresentInput {
  readonly front: SiglusWipeTextureRef;
  readonly back: SiglusWipeTextureRef;
  /** `mask` requires `mask` ref + `softness`; `crossfade` ignores both. */
  readonly mode: 'crossfade' | 'mask';
  readonly progress01: number;
  readonly mask?: SiglusWipeTextureRef;
  readonly softness?: number;
  readonly width: number;
  readonly height: number;
  /** Evaluated quake uniforms (default identity). */
  readonly quake?: SiglusWipeQuakeUniforms;
  /** Output target (default the canvas). */
  readonly target?: SiglusWipeRenderTarget;
}

/** Inputs of the single-clock present (`presentFrame`). */
export interface SiglusWipePresentFrameInput {
  /** The one frame timestamp shared by wipe progress and quakes. */
  readonly now: number;
  readonly clock: SiglusWipeClockSpec;
  readonly source: SiglusWipeSource;
  readonly front: SiglusWipeTextureRef;
  readonly back: SiglusWipeTextureRef;
  readonly width: number;
  readonly height: number;
  /** Live quake specs evaluated at the same `now` (frame-clock domain). */
  readonly quakes?: readonly SiglusFrameQuakeSpec[];
  /** Zoom centre offset from the stage centre, in game pixels. */
  readonly zoomCenterOffset?: readonly [number, number];
  readonly target?: SiglusWipeRenderTarget;
}

/** Frozen result of `presentFrame`: the shared-clock evaluation. */
export interface SiglusWipeFrameResult {
  readonly state: SiglusWipeState;
  readonly quake: SiglusRenderQuake;
  readonly quakeUniforms: SiglusWipeQuakeUniforms;
  readonly mode: 'crossfade' | 'mask';
  readonly progress01: number;
  readonly finished: boolean;
}

/** Prepared mask held by the presenter cache. */
export interface SiglusPreparedWipeMask {
  readonly ref: SiglusWipeTextureRef;
  readonly width: number;
  readonly height: number;
  readonly softness: number;
}

const DEFAULT_FBO_POOL_SIZE = 2;
const DEFAULT_MASK_CACHE_SIZE = 32;

interface PairEntry {
  pair: SiglusWipeStagePair;
  inUse: boolean;
}

interface CacheEntry extends SiglusPreparedWipeMask {
  key: string;
  /** Custom-mask values identity for the reverse WeakMap lookup. */
  values?: Uint8Array;
}

const GL_ONE = 0x0001;
const GL_NEAREST = 0x2600;
const GL_LINEAR = 0x2601;
const GL_CLAMP_TO_EDGE = 0x812f;
const GL_TEXTURE_MIN_FILTER = 0x2801;
const GL_TEXTURE_MAG_FILTER = 0x2800;
const GL_TEXTURE_WRAP_S = 0x2802;
const GL_TEXTURE_WRAP_T = 0x2803;
const GL_RGBA8 = 0x8058;

function assertTextureRef(ref: SiglusWipeTextureRef, name: string): void {
  if (
    !ref ||
    !ref.texture ||
    !Number.isInteger(ref.width) ||
    !Number.isInteger(ref.height) ||
    ref.width <= 0 ||
    ref.height <= 0
  ) {
    throw new TypeError(`Siglus wipe ${name} needs a texture with positive integer size`);
  }
}

/**
 * WebGL2 wipe presenter: FBO front/back stage capture, mask upload
 * with a bounded cache, and the single-clock composite present.
 * All methods are synchronous; the GL context is assumed current on
 * the calling thread. Resources rebuild lazily after a context
 * restore, mirroring composer.ts.
 */
export class SiglusWebGl2WipePresenter {
  private readonly gl: WebGL2RenderingContext;
  private readonly contextTarget?: SiglusContextEventTarget;
  private readonly fboPoolSize: number;
  private readonly maskCacheSize: number;

  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private ibo: WebGLBuffer | null = null;
  private fallbackMaskTexture: WebGLTexture | null = null;
  private readonly uniformLocations = new Map<string, WebGLUniformLocation | null>();

  private readonly pairs: PairEntry[] = [];
  private capturePair: SiglusWipeStagePair | null = null;
  private readonly maskCache = new Map<string, CacheEntry>();
  private maskByValues = new WeakMap<Uint8Array, CacheEntry>();
  private readonly ownedMasks = new Set<SiglusWipeTextureRef>();

  private lost = false;
  private lostByEvent = false;
  private disposed = false;
  private presents = 0;
  private captures = 0;
  private maskUploads = 0;
  private maskCacheHits = 0;
  private fboCreated = 0;
  private pairsAcquired = 0;
  private pairsReleased = 0;

  private readonly onContextLost = (event: Event): void => {
    event.preventDefault();
    this.invalidateAll();
    // Keep the lost flag sticky until webglcontextrestored even if a
    // test/host mock reports a live flag, while manual/lazy
    // invalidation on a live context can still recover lazily.
    this.lostByEvent = true;
  };
  private readonly onContextRestored = (): void => {
    this.handleContextRestored();
  };

  constructor(gl: WebGL2RenderingContext, options: SiglusWipePresenterOptions = {}) {
    if (
      !gl ||
      typeof gl.createProgram !== 'function' ||
      typeof gl.createVertexArray !== 'function' ||
      typeof gl.createBuffer !== 'function' ||
      typeof gl.createTexture !== 'function' ||
      typeof gl.createFramebuffer !== 'function'
    ) {
      throw new TypeError('Siglus wipe presenter requires a WebGL2 context');
    }
    const poolSize = options.fboPoolSize ?? DEFAULT_FBO_POOL_SIZE;
    if (!Number.isInteger(poolSize) || poolSize < 1) {
      throw new TypeError('Siglus wipe fboPoolSize must be a positive integer');
    }
    const cacheSize = options.maskCacheSize ?? DEFAULT_MASK_CACHE_SIZE;
    if (!Number.isInteger(cacheSize) || cacheSize < 1) {
      throw new TypeError('Siglus wipe maskCacheSize must be a positive integer');
    }
    this.gl = gl;
    this.contextTarget = options.contextTarget;
    this.fboPoolSize = poolSize;
    this.maskCacheSize = cacheSize;
    if (this.contextTarget) {
      this.contextTarget.addEventListener('webglcontextlost', this.onContextLost);
      this.contextTarget.addEventListener('webglcontextrestored', this.onContextRestored);
    }
    try {
      this.setupGl();
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  /** Whether the GPU context is believed lost (presents throw while true). */
  get contextLost(): boolean {
    return this.lost;
  }

  /** Whether `dispose()` has run (terminal). */
  get isDisposed(): boolean {
    return this.disposed;
  }

  /** Frozen snapshot of counters and pool occupancy. */
  get stats(): SiglusWipePresenterStats {
    return Object.freeze({
      presents: this.presents,
      captures: this.captures,
      maskUploads: this.maskUploads,
      maskCacheHits: this.maskCacheHits,
      fboCreated: this.fboCreated,
      pairsAcquired: this.pairsAcquired,
      pairsReleased: this.pairsReleased,
      pairsInUse: this.pairs.filter((e) => e.inUse).length,
      pairsPooled: this.pairs.length,
    });
  }

  /**
   * Acquire a front/back FBO pair at the stage size (pool reuse at
   * the same size; a free entry of another size is deleted and
   * recreated). Throws when every pooled pair is in use.
   */
  acquireStagePair(width: number, height: number): SiglusWipeStagePair {
    this.assertUsable();
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
      throw new TypeError('Siglus wipe stage pair size must be positive integers');
    }
    const exact = this.pairs.find(
      (e) => !e.inUse && e.pair.width === width && e.pair.height === height,
    );
    if (exact) {
      exact.inUse = true;
      this.pairsAcquired++;
      return exact.pair;
    }
    const hasFree = this.pairs.some((e) => !e.inUse);
    if (!hasFree && this.pairs.length >= this.fboPoolSize) {
      throw new Error('Siglus wipe FBO pool exhausted; release a stage pair first');
    }
    // Allocate the new-size pair before discarding any old-size pooled
    // entry: an allocation/FBO failure leaves the existing pool valid
    // instead of stranding a record pointing at deleted GL objects.
    const pair = this.createStagePair(width, height);
    if (hasFree) {
      const retained: PairEntry[] = [];
      for (const entry of this.pairs) {
        if (entry.inUse) {
          retained.push(entry);
          continue;
        }
        // Stage resize invalidation: every free off-size pair is
        // deleted eagerly, never reused against stale dimensions.
        this.deletePairSurface(entry.pair.front);
        this.deletePairSurface(entry.pair.back);
      }
      this.pairs.length = 0;
      this.pairs.push(...retained);
    }
    const entry: PairEntry = {pair, inUse: true};
    this.pairs.push(entry);
    this.pairsAcquired++;
    return pair;
  }

  /** Return an acquired pair to the pool for reuse at its size. */
  releaseStagePair(pair: SiglusWipeStagePair): void {
    if (this.disposed) throw new Error('Siglus wipe presenter is disposed');
    const entry = this.pairs.find((e) => e.pair === pair);
    if (!entry || !entry.inUse) {
      throw new TypeError('Siglus wipe stage pair is not acquired from this presenter');
    }
    if (this.capturePair === pair) {
      throw new Error('Siglus wipe cannot release a pair during stage capture');
    }
    entry.inUse = false;
    this.pairsReleased++;
  }

  /**
   * Bind one page of an acquired pair as the render target and clear
   * it to transparent black, ready for the caller to draw that stage
   * page. `endStageCapture` unbinds. Captures do not nest.
   */
  beginStageCapture(pair: SiglusWipeStagePair, slot: 'front' | 'back'): void {
    this.assertUsable();
    if (this.capturePair) throw new Error('Siglus wipe stage capture is already open');
    const entry = this.pairs.find((e) => e.pair === pair);
    if (!entry?.inUse) {
      throw new TypeError('Siglus wipe capture needs an acquired stage pair');
    }
    const surface = slot === 'front' ? pair.front : pair.back;
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, surface.framebuffer);
    gl.viewport(0, 0, pair.width, pair.height);
    // A clipped composer flush on the shared context may have left
    // the scissor test enabled; the capture clear must cover the
    // whole stage-sized target.
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.capturePair = pair;
    this.captures++;
  }

  /** Close the open stage capture (binds the default framebuffer). */
  endStageCapture(): void {
    if (!this.capturePair) throw new Error('Siglus wipe has no open stage capture');
    this.capturePair = null;
    if (!this.lost && !this.disposed) {
      this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
    }
  }

  /**
   * Upload a resolved mask as an RGBA8 NEAREST texture owned by this
   * presenter. Release with `releaseMask` (cached entries managed by
   * `prepareWipeMask` must not be released manually).
   */
  uploadMask(resolved: SiglusWipeResolvedMask): SiglusWipeTextureRef {
    this.assertUsable();
    if (
      !resolved ||
      !Number.isInteger(resolved.width) ||
      !Number.isInteger(resolved.height) ||
      resolved.width <= 0 ||
      resolved.height <= 0 ||
      !(resolved.values instanceof Uint8Array) ||
      resolved.values.length !== resolved.width * resolved.height
    ) {
      throw new TypeError('Siglus wipe mask upload needs values matching positive dimensions');
    }
    assertFiniteNumber(resolved.softness, 'mask softness');
    const gl = this.gl;
    const texture = gl.createTexture();
    if (!texture) throw new Error('Siglus wipe mask texture allocation failed');
    try {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, GL_NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, GL_NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        GL_RGBA8,
        resolved.width,
        resolved.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        siglusWipeMaskRgbaBytes(resolved.values),
      );
    } catch (error) {
      gl.deleteTexture(texture);
      throw error;
    }
    this.maskUploads++;
    const ref = Object.freeze({texture, width: resolved.width, height: resolved.height});
    this.ownedMasks.add(ref);
    return ref;
  }

  /** Delete an owned mask texture (uncached uploads only). */
  releaseMask(ref: SiglusWipeTextureRef): void {
    this.assertUsable();
    if (!this.ownedMasks.has(ref)) {
      throw new TypeError('Siglus wipe mask is not owned by this presenter');
    }
    this.ownedMasks.delete(ref);
    for (const [key, entry] of this.maskCache) {
      if (entry.ref === ref) {
        this.maskCache.delete(key);
        if (entry.values && this.maskByValues.get(entry.values) === entry) {
          this.maskByValues.delete(entry.values);
        }
      }
    }
    if (!this.lost && !this.glLost()) this.gl.deleteTexture(ref.texture);
  }

  /**
   * Resolve and upload the mask for `source` at the stage size,
   * reusing the cached texture for an identical spec (procedural
   * key = type/options/size, fan key = quadrant/reverse/size,
   * custom mask keyed by its values identity). Returns undefined
   * for crossfade/instant and for procedural types with no raster
   * (the crossfade fallback). Cached entries keep their upload
   * across presents; the cache evicts oldest-first past its cap.
   */
  prepareWipeMask(
    source: SiglusWipeSource,
    width: number,
    height: number,
  ): SiglusPreparedWipeMask | undefined {
    this.assertUsable();
    const resolved = siglusWipeResolveMask(source, width, height);
    if (!resolved) return undefined;
    let key: string | undefined;
    let cached: CacheEntry | undefined;
    if (source.kind === 'mask') {
      cached = this.maskByValues.get(source.mask.values);
      if (cached && (!this.ownedMasks.has(cached.ref) || !this.maskCache.has(cached.key))) {
        this.maskByValues.delete(source.mask.values);
        cached = undefined;
      }
      if (cached && cached.softness !== resolved.softness) {
        this.dropCacheEntry(cached);
        cached = undefined;
      }
    } else if (source.kind === 'fan') {
      key = `fan:${source.fan.quadrant}:${source.fan.reverse ? 1 : 0}:${width}x${height}`;
    } else if (source.kind === 'procedural') {
      const device = source.deviceLevel === 2 ? 2 : 1;
      key = `proc:${source.wipeType}:${source.options
        .map((v) => Number(v ?? 0) | 0)
        .join(',')}:d${device}:${width}x${height}`;
    }
    if (key !== undefined) cached = this.maskCache.get(key);
    if (cached) {
      this.maskCacheHits++;
      // Procedural/fan cache keys exclude softness (the raster does
      // not depend on it), so the caller still gets its own slope
      // input back alongside the shared texture.
      return source.kind === 'mask'
        ? cached
        : Object.freeze({...cached, softness: resolved.softness});
    }
    const ref = this.uploadMask(resolved);
    const entry: CacheEntry = {
      key: key ?? `mask:${this.maskUploads}`,
      ref,
      width: resolved.width,
      height: resolved.height,
      softness: resolved.softness,
      ...(source.kind === 'mask' ? {values: source.mask.values} : {}),
    };
    if (source.kind === 'mask') this.maskByValues.set(source.mask.values, entry);
    this.maskCache.set(entry.key, entry);
    this.evictMaskCache();
    return entry;
  }

  /**
   * Composite back + front into the target (canvas by default) with
   * the wipe shader. Blending is disabled for the draw (the shader
   * evaluates the over step itself). Throws while a stage capture
   * is open, after dispose, or while the context is lost.
   */
  present(input: SiglusWipePresentInput): void {
    this.assertUsable();
    if (this.capturePair) throw new Error('Siglus wipe cannot present during stage capture');
    if (!input || typeof input !== 'object')
      throw new TypeError('Siglus wipe input must be an object');
    assertTextureRef(input.front, 'front texture');
    assertTextureRef(input.back, 'back texture');
    if (
      !Number.isInteger(input.width) ||
      !Number.isInteger(input.height) ||
      input.width <= 0 ||
      input.height <= 0
    ) {
      throw new TypeError('Siglus wipe present size must be positive integers');
    }
    assertFiniteNumber(input.progress01, 'progress');
    const mode = input.mode;
    if (mode !== 'crossfade' && mode !== 'mask') {
      throw new TypeError(`Siglus wipe unknown mode: ${String(mode)}`);
    }
    let maskRef: SiglusWipeTextureRef | undefined;
    let slope: number = SIGLUS_WIPE_CONSTANTS.slopeAtSharp;
    let intercept: number = -SIGLUS_WIPE_CONSTANTS.slopeAtSharp;
    if (mode === 'mask') {
      if (!input.mask) throw new TypeError('Siglus wipe mask mode needs a mask texture');
      assertTextureRef(input.mask, 'mask texture');
      maskRef = input.mask;
      intercept = 0;
      ({slope, intercept} = siglusWipeSlopeIntercept(input.softness ?? 0, input.progress01));
    }
    const quake = input.quake ?? SIGLUS_WIPE_IDENTITY_QUAKE;
    if (!(quake.zoom > 0) || !Number.isFinite(quake.zoom)) {
      throw new RangeError('Siglus wipe quake zoom must be positive and finite');
    }
    this.ensureGl();
    const gl = this.gl;
    const target = input.target;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.framebuffer ?? null);
    gl.viewport(0, 0, target?.width ?? input.width, target?.height ?? input.height);
    gl.disable(gl.BLEND);
    // The fullscreen present must not be clipped by scissor state a
    // clipped composer flush left on the shared context.
    gl.disable(gl.SCISSOR_TEST);
    gl.useProgram(this.program!);
    gl.bindVertexArray(this.vao);
    // Texture units: 0 front, 1 back, 2 mask (white fallback when unused).
    gl.activeTexture(gl.TEXTURE0 + SIGLUS_WIPE_TEXTURE_UNITS.front);
    gl.bindTexture(gl.TEXTURE_2D, input.front.texture);
    gl.activeTexture(gl.TEXTURE0 + SIGLUS_WIPE_TEXTURE_UNITS.back);
    gl.bindTexture(gl.TEXTURE_2D, input.back.texture);
    gl.activeTexture(gl.TEXTURE0 + SIGLUS_WIPE_TEXTURE_UNITS.mask);
    gl.bindTexture(gl.TEXTURE_2D, maskRef?.texture ?? this.fallbackMaskTexture);
    gl.uniform1i(this.location('uFront'), SIGLUS_WIPE_TEXTURE_UNITS.front);
    gl.uniform1i(this.location('uBack'), SIGLUS_WIPE_TEXTURE_UNITS.back);
    gl.uniform1i(this.location('uMask'), SIGLUS_WIPE_TEXTURE_UNITS.mask);
    gl.uniform1i(this.location('uMode'), mode === 'mask' ? 1 : 0);
    gl.uniform1f(this.location('uProgress'), clamp01(input.progress01));
    gl.uniform1f(this.location('uSlope'), slope);
    gl.uniform1f(this.location('uIntercept'), intercept);
    gl.uniform2f(this.location('uQuakeCenterUv'), quake.centerUv[0]!, quake.centerUv[1]!);
    gl.uniform2f(this.location('uQuakeOffsetUv'), quake.offsetUv[0]!, quake.offsetUv[1]!);
    gl.uniform1f(this.location('uQuakeZoom'), quake.zoom);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_INT, 0);
    this.presents++;
  }

  /**
   * Single-clock present: evaluate the wipe phase and every quake
   * spec at the same `now`, resolve/prepare the mask, and composite.
   * The instant source always presents the finished front page.
   */
  presentFrame(input: SiglusWipePresentFrameInput): SiglusWipeFrameResult {
    this.assertUsable();
    if (!input || typeof input !== 'object') {
      throw new TypeError('Siglus wipe frame input must be an object');
    }
    const state = siglusWipeStateAt(input.clock, input.now);
    const quake = evaluateSiglusNativeQuakeFrame(input.quakes ?? [], input.now);
    const quakeUniforms = siglusWipeQuakeUvUniforms(
      quake,
      {width: input.width, height: input.height},
      input.zoomCenterOffset ?? [0, 0],
    );
    const progress01 = input.source.kind === 'instant' ? 1 : state.progress01;
    let mode: 'crossfade' | 'mask' = 'crossfade';
    let softness: number | undefined;
    let maskRef: SiglusWipeTextureRef | undefined;
    if (input.source.kind !== 'crossfade' && input.source.kind !== 'instant') {
      const prepared = this.prepareWipeMask(input.source, input.width, input.height);
      if (prepared) {
        mode = 'mask';
        softness = prepared.softness;
        maskRef = prepared.ref;
      }
    }
    this.present({
      front: input.front,
      back: input.back,
      mode,
      progress01,
      ...(maskRef ? {mask: maskRef} : {}),
      ...(softness !== undefined ? {softness} : {}),
      width: input.width,
      height: input.height,
      quake: quakeUniforms,
      ...(input.target ? {target: input.target} : {}),
    });
    return Object.freeze({
      state,
      quake,
      quakeUniforms,
      mode,
      progress01,
      finished: input.source.kind === 'instant' ? true : state.finished,
    });
  }

  /**
   * Context-loss path: forget every GPU record without GL calls,
   * discard the capture and caches. Resources rebuild lazily on the
   * next use after restore.
   */
  invalidateAll(): void {
    if (this.disposed) return;
    this.dropGlRecords();
    this.lost = true;
    this.lostByEvent = false;
  }

  /** Mark the context usable again after loss; resources rebuild lazily. */
  handleContextRestored(): void {
    if (!this.disposed) {
      this.lost = false;
      this.lostByEvent = false;
    }
  }

  /**
   * Delete every live GL object exactly once (program, VAO, buffers,
   * fallback mask, pooled FBO pairs, owned masks) and detach context
   * listeners. Idempotent; terminal. On a lost context the records
   * are dropped without GL deletes.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.contextTarget) {
      this.contextTarget.removeEventListener('webglcontextlost', this.onContextLost);
      this.contextTarget.removeEventListener('webglcontextrestored', this.onContextRestored);
    }
    const contextGone = this.lost || this.glLost();
    if (!contextGone) {
      const gl = this.gl;
      if (this.program) gl.deleteProgram(this.program);
      if (this.vao) gl.deleteVertexArray(this.vao);
      if (this.vbo) gl.deleteBuffer(this.vbo);
      if (this.ibo) gl.deleteBuffer(this.ibo);
      if (this.fallbackMaskTexture) gl.deleteTexture(this.fallbackMaskTexture);
      for (const entry of this.pairs) {
        gl.deleteFramebuffer(entry.pair.front.framebuffer);
        gl.deleteTexture(entry.pair.front.ref.texture);
        gl.deleteFramebuffer(entry.pair.back.framebuffer);
        gl.deleteTexture(entry.pair.back.ref.texture);
      }
      for (const ref of this.ownedMasks) gl.deleteTexture(ref.texture);
    }
    this.dropGlRecords();
  }

  // --- Internals --------------------------------------------------------------

  private assertUsable(): void {
    if (this.disposed) throw new Error('Siglus wipe presenter is disposed');
    if (this.glLost()) {
      this.invalidateAll();
      throw new Error('Siglus wipe presenter context is lost');
    }
    if (this.lost && this.lostByEvent) {
      throw new Error('Siglus wipe presenter context is lost');
    }
    this.lost = false;
  }

  private glLost(): boolean {
    try {
      return typeof this.gl.isContextLost === 'function' ? this.gl.isContextLost() : false;
    } catch {
      return false;
    }
  }

  private ensureGl(): void {
    if (!this.program) this.setupGl();
  }

  private location(name: string): WebGLUniformLocation | null {
    let loc = this.uniformLocations.get(name);
    if (loc === undefined && !this.uniformLocations.has(name)) {
      loc = this.gl.getUniformLocation(this.program!, name);
      this.uniformLocations.set(name, loc);
    }
    return loc ?? null;
  }

  private dropGlRecords(): void {
    this.program = null;
    this.vao = null;
    this.vbo = null;
    this.ibo = null;
    this.fallbackMaskTexture = null;
    this.uniformLocations.clear();
    this.pairs.length = 0;
    this.capturePair = null;
    this.maskCache.clear();
    this.maskByValues = new WeakMap<Uint8Array, CacheEntry>();
    this.ownedMasks.clear();
  }

  private dropCacheEntry(entry: CacheEntry): void {
    this.maskCache.delete(entry.key);
    if (entry.values && this.maskByValues.get(entry.values) === entry) {
      this.maskByValues.delete(entry.values);
    }
    this.ownedMasks.delete(entry.ref);
    if (!this.lost && !this.disposed && !this.glLost()) {
      this.gl.deleteTexture(entry.ref.texture);
    }
  }

  private evictMaskCache(): void {
    while (this.maskCache.size > this.maskCacheSize) {
      const oldest = this.maskCache.values().next().value as CacheEntry | undefined;
      if (!oldest) break;
      this.dropCacheEntry(oldest);
    }
  }

  private deletePairSurface(surface: SiglusWipeStageSurface): void {
    if (this.lost || this.glLost()) return;
    this.gl.deleteFramebuffer(surface.framebuffer);
    this.gl.deleteTexture(surface.ref.texture);
  }

  private createStagePair(width: number, height: number): SiglusWipeStagePair {
    const makeSurface = (): SiglusWipeStageSurface => {
      const gl = this.gl;
      let framebuffer: WebGLFramebuffer | null = null;
      let texture: WebGLTexture | null = null;
      try {
        framebuffer = gl.createFramebuffer();
        texture = gl.createTexture();
        if (!framebuffer || !texture) {
          throw new Error('Siglus wipe FBO allocation failed');
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, GL_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, GL_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          GL_RGBA8,
          width,
          height,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          null,
        );
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
        const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        if (status !== gl.FRAMEBUFFER_COMPLETE) {
          throw new Error(`Siglus wipe FBO is incomplete (status 0x${status.toString(16)})`);
        }
        return Object.freeze({
          framebuffer,
          ref: Object.freeze({texture, width, height}),
        });
      } catch (error) {
        if (texture) gl.deleteTexture(texture);
        if (framebuffer) gl.deleteFramebuffer(framebuffer);
        throw error;
      }
    };
    const front = makeSurface();
    let back: SiglusWipeStageSurface;
    try {
      back = makeSurface();
    } catch (error) {
      // A failed back-page allocation must not leak the already
      // created front surface.
      this.deletePairSurface(front);
      throw error;
    }
    this.fboCreated += 2;
    return Object.freeze({width, height, front, back});
  }

  private setupGl(): void {
    const gl = this.gl;
    const compile = (type: number, source: string): WebGLShader => {
      const shader = gl.createShader(type);
      if (!shader) throw new Error('Siglus wipe shader allocation failed');
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw new Error(`Siglus wipe shader compile failed: ${log}`);
      }
      return shader;
    };
    let vertexShader: WebGLShader | null = null;
    let fragmentShader: WebGLShader | null = null;
    let program: WebGLProgram | null = null;
    let vao: WebGLVertexArrayObject | null = null;
    let vbo: WebGLBuffer | null = null;
    let ibo: WebGLBuffer | null = null;
    let fallback: WebGLTexture | null = null;
    let committed = false;
    try {
      vertexShader = compile(gl.VERTEX_SHADER, SIGLUS_WIPE_VERTEX_SHADER_SOURCE);
      fragmentShader = compile(gl.FRAGMENT_SHADER, SIGLUS_WIPE_FRAGMENT_SHADER_SOURCE);
      program = gl.createProgram();
      if (!program) throw new Error('Siglus wipe program allocation failed');
      gl.attachShader(program, vertexShader);
      gl.attachShader(program, fragmentShader);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        const log = gl.getProgramInfoLog(program);
        throw new Error(`Siglus wipe program link failed: ${log}`);
      }
      vao = gl.createVertexArray();
      vbo = gl.createBuffer();
      ibo = gl.createBuffer();
      if (!vao || !vbo || !ibo) throw new Error('Siglus wipe geometry allocation failed');
      gl.bindVertexArray(vao);
      const positions = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(SIGLUS_WIPE_ATTRIBUTE_LOCATIONS.position);
      gl.vertexAttribPointer(SIGLUS_WIPE_ATTRIBUTE_LOCATIONS.position, 2, gl.FLOAT, false, 8, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
      // 1x1 transparent fallback bound to the mask unit when unused.
      fallback = gl.createTexture();
      if (!fallback) throw new Error('Siglus wipe fallback mask allocation failed');
      gl.bindTexture(gl.TEXTURE_2D, fallback);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        GL_RGBA8,
        1,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array([0, 0, 0, 0]),
      );
      gl.bindTexture(gl.TEXTURE_2D, null);
      this.program = program;
      this.vao = vao;
      this.vbo = vbo;
      this.ibo = ibo;
      this.fallbackMaskTexture = fallback;
      committed = true;
    } finally {
      if (vertexShader) gl.deleteShader(vertexShader);
      if (fragmentShader) gl.deleteShader(fragmentShader);
      if (!committed) {
        if (fallback) gl.deleteTexture(fallback);
        if (ibo) gl.deleteBuffer(ibo);
        if (vbo) gl.deleteBuffer(vbo);
        if (vao) gl.deleteVertexArray(vao);
        if (program) gl.deleteProgram(program);
      }
    }
  }
}
