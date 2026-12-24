/**
 * Batched WebGL2 compositor core for the Siglus stage: program/VAO/VBO
 * setup, dynamic quad batching, an offscreen FBO pool for nested
 * destination-clip groups, masks, order/layer-scoped stage effects,
 * weather particle batching, straight-alpha D3D9 blend modes,
 * `readPixels`/`captureCanvas()` snapshots, and idempotent disposal
 * with `webglcontextlost` recovery.
 *
 * Batching contract: quads accumulate in one interleaved
 * position/uv/colour vertex buffer and are drawn with a single indexed
 * `drawElements` per flush. A flush happens only when the texture,
 * blend state, clip (scissor + render target), shader constants
 * (colour bytes, mask, tonecurve), per-quad MVP override, or batch
 * capacity changes — per-quad alpha and vertex colour are vertex
 * attributes and never flush. The fragment shader is the one from
 * `shaders.ts` (native HLSL stages 0xa83fa0/0xa840c0 evaluated per
 * fragment), so the CPU oracle there stays texel-exact against this
 * presenter when the same packed constants are uploaded.
 *
 * Destination clips: a lone clipped quad uses the GL scissor only.
 * A clipped quad with children (a nested `dst_clip` subtree) renders
 * into a pooled stage-sized FBO — mirroring the DOM renderer's
 * isolated destination-clip viewport in display-object-render.ts —
 * scissored to the clip, then composites the FBO as one fullscreen
 * quad into the enclosing target and releases the entry for reuse.
 * Group isolation is deliberate and documented: blend modes inside a
 * group evaluate against the group's transparent black, not the
 * enclosing destination, exactly as CSS blend modes inside an
 * isolated DOM group do. Groups nest up to `fboPoolSize`; deeper
 * nesting throws and unwinds cleanly.
 *
 * Frame snapshots (`SiglusRenderScene` from frame-clock.ts) already
 * carry per-quad corners/uvs, the scoped front-slot effect, and the
 * screen (70.*) effect; `renderScene` folds those with the native
 * 0x637ef0 byte arithmetic. The raw item API additionally accepts
 * ranged effects with explicit (order, layer) so callers that carry
 * unscoped slots get the native gate applied here.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - Ranged stage-effect gate 0x61fcf0 (loop at 0x61fe60..0x61feb8):
 *   `cmp dword ptr [edi+0x308], eax` at 0x61fe6e tests the effect
 *   begin_order (+0x308) against the draw-record order at record
 *   +0x120 (`mov eax, [ecx+0x120]` at 0x61fe68), `cmp ebx,
 *   [ecx+0x124]` at 0x61fe78 the begin_layer (+0x30c) against record
 *   layer +0x124, and the end pair (+0x310/+0x314) at 0x61fe8e..
 *   0x61fea0; both branches are signed (`jl` 0x61fe88/`jg`
 *   0x61feb5) and inclusive of both endpoints, matching
 *   `isInSiglusWipeRange`. Only in-range records reach the compose
 *   call `0x637ef0` at 0x61fead.
 * - Effect compose leaf 0x637ef0 folds screen-blend bytes
 *   (0x6380b1..), the rate-weighted tint via signed `idiv` (0x6381a6),
 *   saturating adds (`cmova` at 0x63827b), then intersects destination
 *   clip edges (max of lefts at 0x6382c9 `cmovl`, max of tops at
 *   0x6382d9, min of rights at 0x6382e6, min of bottoms at 0x6382f3).
 *   The fold itself lives in screen-effects.ts / shaders.ts and is
 *   reused verbatim here.
 * - Blend setter 0x70e010 reads the record blend dword at +0x98
 *   (`mov eax, [eax+0x98]` at 0x70e016) and programs D3D9 render
 *   states 0x13/0x14/0xab: NORMAL SRCALPHA/INVSRCALPHA/ADD
 *   (0x70e142/0x70e131), ADD SRCALPHA/ONE/ADD (0x70e040..), REVSUBTRACT
 *   SRCALPHA/ONE with BLENDOP 3 (pushes at 0x70e05e/0x70e079/
 *   0x70e0a7), MULTIPLY ZERO/SRCCOLOR (0x70e0c5/0x70e0e9), SCREEN
 *   ONE/INVSRCCOLOR (0x70e104/0x70e124). `shaders.ts` carries the GL
 *   descriptors; this presenter only applies their RGB fields verbatim
 *   and applies coverage-preserving alpha factors through
 *   `gl.blendFuncSeparate` (NORMAL/ADD/REVSUBTRACT alpha source ONE,
 *   MULTIPLY ZERO/SRCCOLOR, SCREEN ONE/INVSRCCOLOR) so straight-alpha
 *   destinations get destination alpha = a + dA*(1-a), never a^2. The
 *   effect stages restore `color.a = org.a` (0xa83fa0), so texture
 *   uploads stay straight-alpha; dst_clip groups clear their FBO to
 *   transparent `[0,0,0,0]`, store premultiplied RGB with coverage
 *   alpha, and their fullscreen resolve quad sets `uUnpremultiply` so
 *   RGB is divided by coverage alpha before the normal SRC_ALPHA blend
 *   (no dark halo / double-multiplied alpha, including nested groups
 *   and offscreen wipe targets). The stage is painter-ordered and
 *   culling/depth-test are explicitly disabled so mirrored negative-
 *   scale or 3D-tilted quads are never dropped by winding/depth state.
 * - Device defaults (block 0x709fc0): alpha test enabled, ref 1,
 *   GREATEREQUAL — uploaded here as uAlphaTest/uAlphaRef = 1/255.
 * - Weather draw leaf 0x605f80 (weather.ts): particles are positioned
 *   by translate(x, y) then scale(scaleX, scaleY) about the cut's
 *   frame origin (`frame.x - frame.centerX`); mode-1 particles wrap
 *   at the stage edges. `drawWeatherParticles` bakes the same
 *   transform into corner positions.
 * - Capture writer 0x66ce20 writes a top-down 32-bit BMP
 *   (capture.ts); `snapshotPixels` therefore flips GL bottom-up
 *   rows into top-down order, and `captureCanvas` presents that
 *   top-down image.
 */
import {isInSiglusWipeRange} from '../world-state.js';
import type {WipeRange} from '../syscom-state.js';
import {
  SIGLUS_FRAGMENT_SHADER_SOURCE,
  SIGLUS_MONO_WEIGHTS,
  SIGLUS_TEXTURE_UNITS,
  SIGLUS_VERTEX_SHADER_SOURCE,
  siglusBlendGlState,
  siglusComposeShaderEffectBytes,
  siglusShaderByte,
  siglusShaderConstants,
  type SiglusBlendGlState,
  type SiglusBlendMode,
  type SiglusShaderColorBytes,
  type SiglusShaderEffectBytes,
} from './shaders.js';
import {
  siglusMat4ToWebGlColumnMajor,
  siglusMat4TransformPoint,
  siglusObjectLocalMatrix,
  siglusObjectTransformSpecFromQuad,
  type SiglusMat4,
} from './transforms.js';
import type {SiglusTextureCache} from './texture-cache.js';
import type {SiglusContextEventTarget} from './texture-cache.js';
import type {
  SiglusRenderEffect,
  SiglusRenderQuad,
  SiglusRenderScene,
  SiglusRenderWeather,
} from './types.js';

/** Native VAs this presenter is verified against (anemoi 1.1.141.3). */
export const SIGLUS_COMPOSER_VA = Object.freeze({
  /** Ranged stage-effect gate loop head 0x61fe60. */
  stageEffectGate: 0x61fe60,
  /** Compose-leaf call site inside the gate, 0x61fead. */
  stageEffectApply: 0x61fead,
  /** Effect/screen compose leaf 0x637ef0. */
  effectCompose: 0x637ef0,
  /** Destination-clip intersection `cmovl` chain, 0x6382c9. */
  clipIntersect: 0x6382c9,
  /** D3D9 blend setter 0x70e010 (record blend dword at +0x98). */
  blendSetter: 0x70e010,
  /** Device default state block 0x709fc0 (alpha test ref 1). */
  deviceDefaults: 0x709fc0,
  /** Weather particle draw leaf 0x605f80. */
  weatherDraw: 0x605f80,
});

/** One uploaded texture the compositor can sample (a texture-cache handle fits). */
export interface SiglusComposerTextureRef {
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
}

/** Mask texture plus its placement. Explicit uv transform wins over x/y. */
export interface SiglusComposerMaskRef extends SiglusComposerTextureRef {
  /** Mask pixel offset of the mask origin from the quad's graphic origin. */
  readonly x?: number;
  readonly y?: number;
  readonly uvScale?: readonly [number, number];
  readonly uvOffset?: readonly [number, number];
}

/** Tonecurve LUT texture (256x1) plus the curve's monochrome factor. */
export interface SiglusComposerToneRef extends SiglusComposerTextureRef {
  readonly monochrome?: number;
}

/** Stage-space clip edges (left/top/right/bottom in pixels). */
export interface SiglusComposerClip {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * One order/layer-ranged stage effect folded over a quad (gate 0x61fe60).
 * `range` is the numeric native range (+0x308/+0x30c/+0x310/+0x314);
 * `includes`, when present, replaces the numeric test (resolved
 * display-level effects that carry only a predicate). `offset` is the
 * effect x/y translation the compose leaf 0x637ef0 adds to the record
 * position (identity scale/rotation temps), applied to quad corners.
 */
export interface SiglusComposerRangedEffect {
  readonly range: WipeRange;
  readonly bytes: SiglusShaderEffectBytes;
  readonly includes?: (order: number, layer: number) => boolean;
  readonly offset?: readonly [number, number];
}

export type SiglusComposerPoint = readonly [number, number];

/**
 * One quad to draw, in stage pixels. `corners` are TL, TR, BR, BL
 * stage-space positions (baked transforms); `uvs` match them.
 * `effect` folds over `color` first, then every `rangedEffects` entry
 * whose range contains (`order`, `layer`) in slot order — the native
 * per-record application at 0x61fead into compose leaf 0x637ef0.
 * `fill` (bytes) draws an untextured rectangle through the 1x1 white
 * texture instead of `texture`.
 */
export interface SiglusComposerItem {
  readonly texture?: SiglusComposerTextureRef;
  readonly fill?: readonly [number, number, number, number];
  readonly corners: readonly SiglusComposerPoint[];
  readonly uvs?: readonly SiglusComposerPoint[];
  readonly color?: Partial<SiglusShaderColorBytes>;
  readonly alphaByte?: number;
  readonly vertexRgb?: readonly [number, number, number];
  readonly vertexAlpha?: number;
  readonly blend?: SiglusBlendMode | number;
  readonly effect?: Partial<SiglusShaderEffectBytes>;
  readonly rangedEffects?: readonly SiglusComposerRangedEffect[];
  readonly order?: number;
  readonly layer?: number;
  readonly mask?: SiglusComposerMaskRef;
  readonly tone?: SiglusComposerToneRef;
  readonly dstClip?: SiglusComposerClip | null;
  /** Row-major per-quad MVP override; forces a flush (frame otherwise uses the stage ortho). */
  readonly mvp?: SiglusMat4;
  /**
   * Sample a premultiplied-color FBO texture on this quad and divide RGB
   * by alpha in the fragment shader before blending (`uUnpremultiply`).
   * Used by `endDstClipGroup` for the fullscreen group resolve so the
   * stored premultiplied group color is not multiplied by SRC_ALPHA a
   * second time (dark halo / double-multiplied alpha).
   */
  readonly unpremultiply?: boolean;
}

/** G00 frame geometry of one weather cut (weather draw leaf 0x605f80). */
export interface SiglusWeatherFrameGeometry {
  readonly width: number;
  readonly height: number;
  readonly x?: number;
  readonly y?: number;
  readonly centerX?: number;
  readonly centerY?: number;
}

/** Input of `drawWeatherParticles`. */
export interface SiglusWeatherDrawInput {
  readonly weather: SiglusRenderWeather;
  readonly stageWidth: number;
  readonly stageHeight: number;
  readonly textureForCut: (
    cut: number,
  ) => (SiglusComposerTextureRef & SiglusWeatherFrameGeometry) | undefined;
  readonly color?: Partial<SiglusShaderColorBytes>;
  readonly alphaByte?: number;
  readonly blend?: SiglusBlendMode | number;
  readonly effect?: Partial<SiglusShaderEffectBytes>;
  readonly rangedEffects?: readonly SiglusComposerRangedEffect[];
  readonly order?: number;
  readonly layer?: number;
  readonly dstClip?: SiglusComposerClip | null;
}

/** Texture/mask/tone resolution for `renderScene`. */
export interface SiglusComposerSceneResolvers {
  readonly textureForQuad: (quad: SiglusRenderQuad) => SiglusComposerTextureRef | undefined;
  readonly maskForQuad?: (quad: SiglusRenderQuad) => SiglusComposerMaskRef | undefined;
  readonly toneForQuad?: (quad: SiglusRenderQuad) => SiglusComposerToneRef | undefined;
  /** Per-cut weather texture; falls back to `textureForQuad` for every particle. */
  readonly weatherTextureForCut?: (
    quad: SiglusRenderQuad,
    cut: number,
  ) => (SiglusComposerTextureRef & SiglusWeatherFrameGeometry) | undefined;
}

export interface SiglusWebGl2CompositorOptions {
  /** When given, `webglcontextlost`/`webglcontextrestored` drive recovery. */
  readonly contextTarget?: SiglusContextEventTarget;
  /** External texture cache invalidated on context loss (never disposed here). */
  readonly textureCache?: SiglusTextureCache;
  /** Vertex capacity of one batch. Defaults to 2048 quads. */
  readonly maxQuadsPerBatch?: number;
  /** Maximum simultaneously open FBO groups (nesting depth). Defaults to 4. */
  readonly fboPoolSize?: number;
}

export type SiglusComposerFlushReason =
  'texture' | 'blend' | 'clip' | 'shader' | 'target' | 'mvp' | 'capacity' | 'manual' | 'end';

export interface SiglusComposerStats {
  readonly frames: number;
  readonly quadsSubmitted: number;
  readonly quadsDrawn: number;
  readonly batches: number;
  readonly flushes: number;
  readonly flushByReason: Readonly<Record<SiglusComposerFlushReason, number>>;
  readonly fboCreated: number;
  readonly fboAcquired: number;
  readonly fboReleased: number;
  readonly fboInUse: number;
  readonly fboPooled: number;
}

const FLOATS_PER_VERTEX = 8;
const VERTICES_PER_QUAD = 4;
const INDICES_PER_QUAD = 6;
const DEFAULT_MAX_QUADS = 2048;
const DEFAULT_FBO_POOL_SIZE = 4;
const DEFAULT_UVS: readonly SiglusComposerPoint[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

const ZERO_COLOR: SiglusShaderColorBytes = {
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

/** Colour bytes of a composed render effect (x/y/z/affectAll are not shader bytes). */
export function siglusComposerEffectBytes(effect: SiglusRenderEffect): SiglusShaderEffectBytes {
  return {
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
  };
}

/**
 * Native gate 0x61fe60..0x61fea0: is (order, layer) inside the effect's
 * inclusive lexicographic range? Delegates to the verified
 * `isInSiglusWipeRange` (signed jl/jg at 0x61fe74/0x61fe84/0x61fe94/
 * 0x61fea0).
 */
export function siglusComposerEffectInRange(
  range: WipeRange,
  order: number,
  layer: number,
  includes?: (order: number, layer: number) => boolean,
): boolean {
  if (includes) return includes(order, layer);
  return isInSiglusWipeRange(order, layer, range);
}

/** Sum of the x/y offsets of every ranged effect covering (order, layer). */
export function siglusComposerRangedOffset(
  rangedEffects: readonly SiglusComposerRangedEffect[] | undefined,
  order: number,
  layer: number,
): readonly [number, number] {
  let x = 0;
  let y = 0;
  for (const ranged of rangedEffects ?? []) {
    if (!ranged.offset) continue;
    if (siglusComposerEffectInRange(ranged.range, order, layer, ranged.includes)) {
      x += ranged.offset[0];
      y += ranged.offset[1];
    }
  }
  return [x, y];
}

/** Intersect two stage clips (0x6382c9..0x6382f7: max left/top, min right/bottom); null = unbounded. */
export function siglusComposerIntersectClip(
  a: SiglusComposerClip | null | undefined,
  b: SiglusComposerClip | null | undefined,
): SiglusComposerClip | null {
  if (!a) return b ?? null;
  if (!b) return {...a};
  return {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  };
}

/** True when a clip rectangle covers no pixels (right <= left or bottom <= top). */
export function siglusComposerClipEmpty(clip: SiglusComposerClip): boolean {
  return !(clip.right > clip.left) || !(clip.bottom > clip.top);
}

/** Axis-aligned corners (TL, TR, BR, BL) of a stage rectangle. */
export function siglusComposerCornersFromRect(
  x: number,
  y: number,
  width: number,
  height: number,
): readonly SiglusComposerPoint[] {
  return [
    [x, y],
    [x + width, y],
    [x + width, y + height],
    [x, y + height],
  ];
}

/** Corners from clip-style edges. */
export function siglusComposerCornersFromEdges(
  clip: SiglusComposerClip,
): readonly SiglusComposerPoint[] {
  return siglusComposerCornersFromRect(
    clip.left,
    clip.top,
    clip.right - clip.left,
    clip.bottom - clip.top,
  );
}

/**
 * Normalized solid-rectangle geometry for an `object.rect` primitive.
 * Native `object.create_rect` (0x556c90 / JT[40] 0x55acd6) stores the
 * four bounds plus byte-wrapped r/g/b/a (byte reads at 0x55ace8,
 * 0x55acee, 0x55acf4, 0x55ad27) and builds its sprite frame with
 * width=max(0,right-left), height=max(0,bottom-top) at (left,top).
 * The DOM compositor paints that frame canvas; the WebGL2 compositor
 * instead fills the same quad through its cached 1x1 opaque white
 * texture (`siglusComposerCornersFromRect` / fill byte colour). Both
 * `{left,top,right,bottom}` and the equivalent
 * `{x,y,width,height}` shape are accepted here so a synthetic rect
 * quad with either bound form normalizes identically. Missing color
 * channels default to opaque white/black-free values; explicitly
 * non-finite bounds or channels reject the rect (nothing draws).
 */
export interface SiglusComposerRectGeometry {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

export function siglusComposerRectGeometry(rect: unknown): SiglusComposerRectGeometry | undefined {
  if (!rect || typeof rect !== 'object') return undefined;
  const source = rect as Record<string, unknown>;
  const finite = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value);
  let left: number;
  let top: number;
  let right: number;
  let bottom: number;
  if (finite(source.left) && finite(source.top) && finite(source.right) && finite(source.bottom)) {
    left = source.left;
    top = source.top;
    right = source.right;
    bottom = source.bottom;
  } else if (
    finite(source.x) &&
    finite(source.y) &&
    finite(source.width) &&
    finite(source.height)
  ) {
    left = source.x;
    top = source.y;
    right = source.x + source.width;
    bottom = source.y + source.height;
  } else {
    return undefined;
  }
  const channel = (key: 'r' | 'g' | 'b' | 'a', fallback: number): number | undefined => {
    const value = source[key];
    if (value === undefined) return fallback;
    return finite(value) ? value : undefined;
  };
  const r = channel('r', 0);
  const g = channel('g', 0);
  const b = channel('b', 0);
  const a = channel('a', 255);
  if (r === undefined || g === undefined || b === undefined || a === undefined) return undefined;
  return {left, top, right, bottom, r, g, b, a};
}

/** Bilinear sub-rectangle crop for affine stage corners (TL, TR, BR, BL). */
function cropSiglusComposerCorners(
  corners: readonly SiglusComposerPoint[],
  u0: number,
  v0: number,
  u1: number,
  v1: number,
): readonly SiglusComposerPoint[] {
  const [tl, tr, br, bl] = corners;
  if (!tl || !tr || !br || !bl) return corners;
  const at = (u: number, v: number): SiglusComposerPoint => [
    (1 - u) * (1 - v) * tl[0] + u * (1 - v) * tr[0] + u * v * br[0] + (1 - u) * v * bl[0],
    (1 - u) * (1 - v) * tl[1] + u * (1 - v) * tr[1] + u * v * br[1] + (1 - u) * v * bl[1],
  ];
  return [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)];
}

export interface SiglusComposerResolvedColor {
  readonly bytes: SiglusShaderColorBytes;
  readonly alphaByte: number;
  /** Adopted record tonecurveNo (+0x84) when base unset (-1). */
  readonly toneCurveNo?: number;
  /** Adopted record tonecurve byte (+0x88). */
  readonly toneCurveFlag?: number;
  /** Adopted record blend dword (+0x98) when base is 0/NORMAL. */
  readonly blend?: number;
}

/**
 * Fold a quad's colour bytes with its overlays: `effect` first, then
 * each ranged effect whose (order, layer) range matches, in order —
 * the per-record sequence at 0x61fead into leaf 0x637ef0. Pure; the
 * fold arithmetic is `siglusComposeShaderEffectBytes` (shaders.ts).
 */
export function siglusComposerResolveColor(input: {
  readonly color?: Partial<SiglusShaderColorBytes>;
  readonly alphaByte?: number;
  readonly effect?: Partial<SiglusShaderEffectBytes>;
  readonly rangedEffects?: readonly SiglusComposerRangedEffect[];
  readonly order?: number;
  readonly layer?: number;
  readonly toneCurveNo?: number;
  readonly toneCurveFlag?: number;
  readonly blend?: number;
}): SiglusComposerResolvedColor {
  let bytes: SiglusShaderEffectBytes = {
    ...ZERO_COLOR,
    ...input.color,
    transparency: siglusShaderByte(input.alphaByte ?? 255),
    ...(input.toneCurveNo !== undefined ? {toneCurveNo: input.toneCurveNo} : {}),
    ...(input.toneCurveFlag !== undefined ? {toneCurveFlag: input.toneCurveFlag} : {}),
    ...(input.blend !== undefined ? {blend: input.blend} : {}),
  };
  const overlays: Partial<SiglusShaderEffectBytes>[] = [];
  if (input.effect) overlays.push(input.effect);
  const order = input.order ?? 0;
  const layer = input.layer ?? 0;
  for (const ranged of input.rangedEffects ?? []) {
    if (siglusComposerEffectInRange(ranged.range, order, layer, ranged.includes))
      overlays.push(ranged.bytes);
  }
  for (const overlay of overlays) {
    // Zero-filled bytes are the fold identity (screen-blend and
    // saturating-add with 0, tint weights 0/255), and an absent
    // transparency preserves the accumulated alpha byte. The optional
    // tonecurveNo (+0x84/+0x88) and blend (+0x98) fields ride through
    // the same 0x637ef0 fold, adopting on unset base values.
    bytes = siglusComposeShaderEffectBytes(bytes, {...ZERO_COLOR, ...overlay});
  }
  const alphaByte = bytes.transparency ?? 255;
  const {transparency: _drop, toneCurveNo, toneCurveFlag, blend, ...color} = bytes;
  return {
    bytes: color,
    alphaByte,
    ...(toneCurveNo !== undefined ? {toneCurveNo} : {}),
    ...(toneCurveFlag !== undefined ? {toneCurveFlag} : {}),
    ...(blend !== undefined ? {blend} : {}),
  };
}

interface BatchState {
  readonly texture: WebGLTexture;
  readonly blend: SiglusBlendGlState;
  readonly c0: readonly [number, number, number, number];
  readonly c1: readonly [number, number, number, number];
  readonly c2: readonly [number, number, number];
  readonly toneTexture: WebGLTexture | null;
  readonly toneMono: number;
  readonly maskTexture: WebGLTexture | null;
  readonly maskScale: readonly [number, number];
  readonly maskOffset: readonly [number, number];
  /** GL scissor [x, y, width, height], or null when scissor test is off. */
  readonly scissor: readonly [number, number, number, number] | null;
  readonly target: WebGLFramebuffer | null;
  readonly mvp: SiglusMat4 | null;
  readonly unpremultiply: boolean;
}

interface FboEntry {
  readonly framebuffer: WebGLFramebuffer;
  readonly ref: SiglusComposerTextureRef;
  inUse: boolean;
}

interface OpenGroup {
  readonly entry: FboEntry;
  readonly enclosingClip: SiglusComposerClip | null;
}

interface FrameState {
  readonly width: number;
  readonly height: number;
  readonly ortho: Float32Array;
  /** Enclosing render target (null = the canvas default framebuffer). */
  readonly framebuffer: WebGLFramebuffer | null;
}

function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) throw new TypeError(`Siglus compositor ${name} must be finite`);
}

function assertPoint(point: SiglusComposerPoint, name: string): void {
  if (!point || point.length !== 2 || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) {
    throw new TypeError(`Siglus compositor ${name} must be a finite [x, y] pair`);
  }
}

function assertTextureRef(ref: SiglusComposerTextureRef, name: string): void {
  if (
    !ref ||
    !ref.texture ||
    !Number.isInteger(ref.width) ||
    !Number.isInteger(ref.height) ||
    ref.width <= 0 ||
    ref.height <= 0
  ) {
    throw new TypeError(`Siglus compositor ${name} needs a texture with positive integer size`);
  }
}

function sameNumbers(a: readonly number[] | null, b: readonly number[] | null): boolean {
  if (a === b) return true;
  if (a === null || b === null || a.length !== b.length) return false;
  return a.every((value, index) => value === b[index]);
}

function flushReasonFor(prev: BatchState, next: BatchState): SiglusComposerFlushReason | null {
  if (prev.texture !== next.texture) return 'texture';
  if (prev.target !== next.target) return 'target';
  if (!sameNumbers(prev.scissor, next.scissor)) return 'clip';
  if (prev.blend !== next.blend) return 'blend';
  if (
    !sameNumbers(prev.c0, next.c0) ||
    !sameNumbers(prev.c1, next.c1) ||
    !sameNumbers(prev.c2, next.c2) ||
    prev.toneTexture !== next.toneTexture ||
    prev.toneMono !== next.toneMono ||
    prev.maskTexture !== next.maskTexture ||
    !sameNumbers(prev.maskScale, next.maskScale) ||
    !sameNumbers(prev.maskOffset, next.maskOffset)
  ) {
    return 'shader';
  }
  if (!sameNumbers(prev.mvp, next.mvp)) return 'mvp';
  if (prev.unpremultiply !== next.unpremultiply) return 'shader';
  return null;
}

/** Minimal 2D context surface `captureCanvas` needs (real CanvasRenderingContext2D fits). */
export interface SiglusComposerCanvasLike {
  width: number;
  height: number;
  getContext(type: '2d'): SiglusComposerContext2dLike | null;
}

export interface SiglusComposerContext2dLike {
  createImageData?(
    width: number,
    height: number,
  ): {
    width: number;
    height: number;
    data: Uint8ClampedArray;
  };
  putImageData(imageData: unknown, x: number, y: number): void;
}

/**
 * Batched WebGL2 stage compositor. See the module header for the
 * batching, group and recovery contracts. All methods are
 * synchronous; the GL context is assumed current on the calling
 * thread.
 */
export class SiglusWebGl2Compositor {
  private readonly gl: WebGL2RenderingContext;
  private readonly contextTarget?: SiglusContextEventTarget;
  private readonly textureCache?: SiglusTextureCache;
  private readonly maxQuadsPerBatch: number;
  private readonly fboPoolSize: number;

  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private ibo: WebGLBuffer | null = null;
  private whiteTexture: WebGLTexture | null = null;
  private readonly uniformLocations = new Map<string, WebGLUniformLocation | null>();
  private readonly vertices: Float32Array;
  private vertexCount = 0;
  private pendingQuads = 0;
  private batchState: BatchState | null = null;

  private frame: FrameState | null = null;
  private lastFrameSize: {width: number; height: number} | null = null;
  private readonly fboPool: FboEntry[] = [];
  private readonly groups: OpenGroup[] = [];
  private currentClip: SiglusComposerClip | null = null;

  private lost = false;
  private disposed = false;
  private frames = 0;
  private quadsSubmitted = 0;
  private quadsDrawn = 0;
  private batches = 0;
  private readonly flushByReason: Record<SiglusComposerFlushReason, number> = {
    texture: 0,
    blend: 0,
    clip: 0,
    shader: 0,
    target: 0,
    mvp: 0,
    capacity: 0,
    manual: 0,
    end: 0,
  };
  private fboCreated = 0;
  private fboAcquired = 0;
  private fboReleased = 0;
  private fboInUse = 0;
  private fboPeakInUse = 0;

  private readonly onContextLost = (event: Event): void => {
    event.preventDefault();
    this.invalidateAll();
  };
  private readonly onContextRestored = (): void => {
    this.handleContextRestored();
  };

  constructor(gl: WebGL2RenderingContext, options: SiglusWebGl2CompositorOptions = {}) {
    if (
      !gl ||
      typeof gl.createProgram !== 'function' ||
      typeof gl.createVertexArray !== 'function' ||
      typeof gl.createBuffer !== 'function' ||
      typeof gl.createTexture !== 'function' ||
      typeof gl.createFramebuffer !== 'function'
    ) {
      throw new TypeError('Siglus compositor requires a WebGL2 context');
    }
    const maxQuads = options.maxQuadsPerBatch ?? DEFAULT_MAX_QUADS;
    if (!Number.isInteger(maxQuads) || maxQuads < 1) {
      throw new TypeError('Siglus compositor maxQuadsPerBatch must be a positive integer');
    }
    const poolSize = options.fboPoolSize ?? DEFAULT_FBO_POOL_SIZE;
    if (!Number.isInteger(poolSize) || poolSize < 1) {
      throw new TypeError('Siglus compositor fboPoolSize must be a positive integer');
    }
    this.gl = gl;
    this.contextTarget = options.contextTarget;
    this.textureCache = options.textureCache;
    this.maxQuadsPerBatch = maxQuads;
    this.fboPoolSize = poolSize;
    this.vertices = new Float32Array(maxQuads * VERTICES_PER_QUAD * FLOATS_PER_VERTEX);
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

  /** Whether the GPU context is believed lost (draws throw while true). */
  get contextLost(): boolean {
    return this.lost;
  }

  /** Whether `dispose()` has run (terminal). */
  get isDisposed(): boolean {
    return this.disposed;
  }

  /** Frozen snapshot of counters and pool occupancy. */
  get stats(): SiglusComposerStats {
    return Object.freeze({
      frames: this.frames,
      quadsSubmitted: this.quadsSubmitted,
      quadsDrawn: this.quadsDrawn,
      batches: this.batches,
      flushes: Object.values(this.flushByReason).reduce((sum, n) => sum + n, 0),
      flushByReason: Object.freeze({...this.flushByReason}),
      fboCreated: this.fboCreated,
      fboAcquired: this.fboAcquired,
      fboReleased: this.fboReleased,
      fboInUse: this.fboInUse,
      fboPooled: this.fboPool.length,
    });
  }

  /**
   * Open a frame over a `width`×`height` stage. Binds the default
   * framebuffer, sets the viewport and clears (black opaque unless
   * `clearColor` bytes are given). Throws while a frame or group is
   * open, after dispose, or while the context is lost.
   */
  beginFrame(
    width: number,
    height: number,
    options: {
      readonly clearColor?: readonly [number, number, number, number];
      readonly clear?: boolean;
      /**
       * Enclosing render target (default null = canvas). Live GPU
       * wipes render each stage page into a wipe-presenter FBO here
       * (front/back pages of the native stage swap 0x616060).
       */
      readonly framebuffer?: WebGLFramebuffer | null;
    } = {},
  ): void {
    this.assertUsable();
    if (this.frame) throw new Error('Siglus compositor frame is already open');
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
      throw new TypeError('Siglus compositor frame size must be positive integers');
    }
    // Stage resize invalidation: pooled FBOs are allocated at the old
    // stage size. Discard them eagerly so a resize never leaves
    // off-size render targets cached and their memory is released
    // before the new frame allocates replacements.
    if (
      this.lastFrameSize &&
      (this.lastFrameSize.width !== width || this.lastFrameSize.height !== height)
    ) {
      this.invalidateFboPool();
    }
    this.lastFrameSize = {width, height};
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, options.framebuffer ?? null);
    gl.viewport(0, 0, width, height);
    // Sprites may be mirrored by negative scale or tilted through a 3D
    // matrix; flipping screen-space winding must never cull them, and
    // the stage is painter-ordered (no depth test). Disable both caps
    // explicitly so state left by another consumer of the shared GL
    // context cannot drop flipped/3D-tilted quads. Guarded for minimal
    // recording mocks that omit the capability constants.
    if (gl.CULL_FACE !== undefined) gl.disable(gl.CULL_FACE);
    if (gl.DEPTH_TEST !== undefined) gl.disable(gl.DEPTH_TEST);
    if (options.clear !== false) {
      // A clipped flush from the previous frame may have left the
      // scissor test enabled; the frame clear must cover the whole
      // framebuffer regardless of leftover clip state.
      gl.disable(gl.SCISSOR_TEST);
      const [r, g, b, a] = options.clearColor ?? [0, 0, 0, 255];
      gl.clearColor(r / 255, g / 255, b / 255, a / 255);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    // Row-major stage→clip ortho (row-vector convention); uploaded
    // verbatim, which reinterprets it as the column-major GLSL matrix.
    const ortho = siglusMat4ToWebGlColumnMajor([
      2 / width,
      0,
      0,
      0,
      0,
      -2 / height,
      0,
      0,
      0,
      0,
      1,
      0,
      -1,
      1,
      0,
      1,
    ]);
    this.frame = {width, height, ortho, framebuffer: options.framebuffer ?? null};
    this.groups.length = 0;
    this.currentClip = null;
    this.frames++;
  }

  /**
   * Flush the pending batch and close the frame. Throws while a
   * destination-clip group is still open (close groups first).
   */
  endFrame(): void {
    if (this.disposed) throw new Error('Siglus compositor is disposed');
    if (!this.frame) throw new Error('Siglus compositor frame is not open');
    if (this.groups.length > 0) {
      throw new Error('Siglus compositor has an open dst_clip group; call endDstClipGroup first');
    }
    if (!this.lost) this.flushBatch('end');
    this.discardPending();
    this.frame = null;
    this.currentClip = null;
  }

  /** Flush the pending batch now (reason `manual`). No-op when empty. */
  flush(): void {
    this.assertUsable();
    if (!this.frame && this.groups.length === 0) {
      throw new Error('Siglus compositor flush requires an open frame');
    }
    this.flushBatch('manual');
  }

  /**
   * Queue one quad. Flushes the pending batch first only when the
   * texture, blend, clip/target, shader constants, MVP override or
   * capacity changes. A quad fully outside the effective clip is
   * dropped after submission accounting.
   */
  drawQuad(item: SiglusComposerItem): void {
    this.assertUsable();
    if (!this.frame) throw new Error('Siglus compositor drawQuad requires an open frame');
    if (!item || typeof item !== 'object') {
      throw new TypeError('Siglus compositor item must be an object');
    }
    const corners = item.corners;
    if (!corners || corners.length !== VERTICES_PER_QUAD) {
      throw new TypeError('Siglus compositor quad needs exactly 4 corners (TL, TR, BR, BL)');
    }
    corners.forEach((point, index) => assertPoint(point, `corner ${index}`));
    const uvs = item.uvs ?? DEFAULT_UVS;
    if (uvs.length !== VERTICES_PER_QUAD) {
      throw new TypeError('Siglus compositor quad needs exactly 4 uvs');
    }
    uvs.forEach((point, index) => assertPoint(point, `uv ${index}`));

    const texture = this.itemTexture(item);
    const initialBlend = siglusBlendGlState(item.blend ?? 0);
    if (!initialBlend) {
      throw new TypeError(`Siglus compositor unknown blend mode: ${String(item.blend)}`);
    }
    const resolved = siglusComposerResolveColor({
      ...(item.color ? {color: item.color} : {}),
      ...(item.alphaByte !== undefined ? {alphaByte: item.alphaByte} : {}),
      ...(item.effect ? {effect: item.effect} : {}),
      ...(item.rangedEffects ? {rangedEffects: item.rangedEffects} : {}),
      ...(item.order !== undefined ? {order: item.order} : {}),
      ...(item.layer !== undefined ? {layer: item.layer} : {}),
      ...(item.blend !== undefined
        ? {blend: typeof item.blend === 'number' ? item.blend : initialBlend.nativeBlend}
        : {}),
    });
    // 0x637ef0 tail (0x638329..0x638338): an unset/NORMAL blend dword
    // adopts the overlay effect's blend. Explicit item.blend otherwise
    // wins through resolveColor, matching the child-record semantics.
    const blend = siglusBlendGlState(resolved.blend ?? 0);
    if (!blend) {
      throw new TypeError(`Siglus compositor unknown blend mode: ${String(item.blend)}`);
    }
    const constants = siglusShaderConstants(resolved.bytes);
    // Native compose 0x637ef0 also translates the record by the effect
    // x/y currents; ranged offsets fold into the corners here.
    const rangedOffset = siglusComposerRangedOffset(
      item.rangedEffects,
      item.order ?? 0,
      item.layer ?? 0,
    );
    const shiftedCorners: readonly SiglusComposerPoint[] =
      rangedOffset[0] || rangedOffset[1]
        ? corners.map(
            (point) => [point[0] + rangedOffset[0]!, point[1] + rangedOffset[1]!] as const,
          )
        : corners;

    let maskTexture: WebGLTexture | null = null;
    let maskScale: readonly [number, number] = [1, 1];
    let maskOffset: readonly [number, number] = [0, 0];
    if (item.mask) {
      assertTextureRef(item.mask, 'mask');
      maskTexture = item.mask.texture;
      if (item.mask.uvScale && item.mask.uvOffset) {
        maskScale = item.mask.uvScale;
        maskOffset = item.mask.uvOffset;
      } else {
        const graphicWidth = texture.width;
        const graphicHeight = texture.height;
        maskScale = [graphicWidth / item.mask.width, graphicHeight / item.mask.height];
        maskOffset = [
          -((item.mask.x ?? 0) / item.mask.width),
          -((item.mask.y ?? 0) / item.mask.height),
        ];
      }
      assertFinite(maskScale[0]!, 'mask uv scale x');
      assertFinite(maskScale[1]!, 'mask uv scale y');
      assertFinite(maskOffset[0]!, 'mask uv offset x');
      assertFinite(maskOffset[1]!, 'mask uv offset y');
    }
    let toneTexture: WebGLTexture | null = null;
    let toneMono = 0;
    if (item.tone) {
      assertTextureRef(item.tone, 'tone curve');
      toneTexture = item.tone.texture;
      toneMono = Math.max(0, Math.min(1, item.tone.monochrome ?? 0));
    }

    const clip = siglusComposerIntersectClip(item.dstClip ?? null, this.currentClip);
    const scissor = clip ? this.clipToScissor(clip) : null;
    this.quadsSubmitted++;
    if (clip && scissor === null) return; // fully clipped away

    const vertexRgb = item.fill
      ? ([item.fill[0]! / 255, item.fill[1]! / 255, item.fill[2]! / 255] as const)
      : (item.vertexRgb ?? ([1, 1, 1] as const));
    vertexRgb.forEach((value, index) => assertFinite(value, `vertex colour ${index}`));
    const fillAlpha =
      item.fill !== undefined ? (item.fill[3]! / 255) * (resolved.alphaByte / 255) : undefined;
    const vertexAlpha = Math.max(
      0,
      Math.min(1, fillAlpha ?? (item.vertexAlpha ?? 1) * (resolved.alphaByte / 255)),
    );
    assertFinite(vertexAlpha, 'vertex alpha');

    const state: BatchState = {
      texture: texture.texture,
      blend,
      c0: constants.c0,
      c1: constants.c1,
      c2: constants.c2,
      toneTexture,
      toneMono,
      maskTexture,
      maskScale,
      maskOffset,
      scissor,
      target: this.currentTarget(),
      mvp: item.mvp ?? null,
      unpremultiply: item.unpremultiply === true,
    };
    if (this.pendingQuads >= this.maxQuadsPerBatch) this.flushBatch('capacity');
    if (this.batchState && this.pendingQuads > 0) {
      const reason = flushReasonFor(this.batchState, state);
      if (reason) this.flushBatch(reason);
    }
    this.batchState = state;
    let at = this.vertexCount;
    for (let corner = 0; corner < VERTICES_PER_QUAD; corner++) {
      const point = shiftedCorners[corner]!;
      const uv = uvs[corner]!;
      this.vertices[at++] = point[0];
      this.vertices[at++] = point[1];
      this.vertices[at++] = uv[0];
      this.vertices[at++] = uv[1];
      this.vertices[at++] = vertexRgb[0]!;
      this.vertices[at++] = vertexRgb[1]!;
      this.vertices[at++] = vertexRgb[2]!;
      this.vertices[at++] = vertexAlpha;
    }
    this.vertexCount = at;
    this.pendingQuads++;
  }

  /** Queue an untextured stage rectangle (`fill` RGBA bytes). */
  drawRect(
    x: number,
    y: number,
    width: number,
    height: number,
    fill: readonly [number, number, number, number],
    options: Partial<Omit<SiglusComposerItem, 'corners' | 'texture' | 'fill'>> = {},
  ): void {
    assertFinite(x, 'rect x');
    assertFinite(y, 'rect y');
    assertFinite(width, 'rect width');
    assertFinite(height, 'rect height');
    if (!fill || fill.length !== 4 || !fill.every((v) => Number.isFinite(v))) {
      throw new TypeError('Siglus compositor rect fill must be 4 finite bytes');
    }
    this.drawQuad({
      ...options,
      fill,
      corners: siglusComposerCornersFromRect(x, y, width, height),
    });
  }

  /**
   * Batch weather particles (draw leaf 0x605f80): each particle is a
   * quad translated to (x, y) and scaled about its cut's frame origin.
   * Mode-1 particles straddling a stage edge emit the wrapped copies
   * the DOM layer draws. Particle opacity rides the vertex alpha, so
   * changing cuts flushes (texture) but particles of one cut batch.
   */
  drawWeatherParticles(input: SiglusWeatherDrawInput): void {
    this.assertUsable();
    if (!this.frame) throw new Error('Siglus compositor weather requires an open frame');
    const {weather} = input;
    if (!weather || !Array.isArray(weather.particles)) {
      throw new TypeError('Siglus compositor weather needs evaluated particles');
    }
    assertFinite(input.stageWidth, 'weather stage width');
    assertFinite(input.stageHeight, 'weather stage height');
    for (const particle of weather.particles) {
      const ref = input.textureForCut(particle.cut);
      if (!ref || particle.opacity <= 0) continue;
      assertTextureRef(ref, 'weather texture');
      const frameWidth = ref.width;
      const frameHeight = ref.height;
      const originX = (ref.x ?? 0) - (ref.centerX ?? 0);
      const originY = (ref.y ?? 0) - (ref.centerY ?? 0);
      const x0 = particle.x + originX * particle.scaleX;
      const y0 = particle.y + originY * particle.scaleY;
      const x1 = x0 + frameWidth * particle.scaleX;
      const y1 = y0 + frameHeight * particle.scaleY;
      const shiftsX = [0];
      const shiftsY = [0];
      if (weather.mode === 1) {
        if (x0 < 0) shiftsX.push(input.stageWidth);
        else if (x1 >= input.stageWidth) shiftsX.push(-input.stageWidth);
        if (y0 < 0) shiftsY.push(input.stageHeight);
        else if (y1 >= input.stageHeight) shiftsY.push(-input.stageHeight);
      }
      for (const shiftY of shiftsY) {
        for (const shiftX of shiftsX) {
          this.drawQuad({
            texture: ref,
            corners: [
              [x0 + shiftX, y0 + shiftY],
              [x1 + shiftX, y0 + shiftY],
              [x1 + shiftX, y1 + shiftY],
              [x0 + shiftX, y1 + shiftY],
            ],
            vertexAlpha: particle.opacity,
            ...(input.color ? {color: input.color} : {}),
            ...(input.alphaByte !== undefined ? {alphaByte: input.alphaByte} : {}),
            ...(input.blend !== undefined ? {blend: input.blend} : {}),
            ...(input.effect ? {effect: input.effect} : {}),
            ...(input.rangedEffects ? {rangedEffects: input.rangedEffects} : {}),
            ...(input.order !== undefined ? {order: input.order} : {}),
            ...(input.layer !== undefined ? {layer: input.layer} : {}),
            ...(input.dstClip ? {dstClip: input.dstClip} : {}),
          });
        }
      }
    }
  }

  /**
   * Open a destination-clip group: subsequent quads render into a
   * pooled stage-sized FBO scissored to `clip` (intersected with any
   * enclosing clip per 0x6382c9). `endDstClipGroup` composites it.
   */
  beginDstClipGroup(clip: SiglusComposerClip): void {
    this.assertUsable();
    if (!this.frame) throw new Error('Siglus compositor dst_clip group requires an open frame');
    if (!clip || ![clip.left, clip.top, clip.right, clip.bottom].every(Number.isFinite)) {
      throw new TypeError('Siglus compositor dst_clip edges must be finite');
    }
    this.flushBatch('clip');
    const entry = this.acquireFbo(this.frame.width, this.frame.height);
    this.groups.push({entry, enclosingClip: this.currentClip});
    this.currentClip = siglusComposerIntersectClip(clip, this.currentClip);
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, entry.framebuffer);
    gl.viewport(0, 0, this.frame.width, this.frame.height);
    if (gl.CULL_FACE !== undefined) gl.disable(gl.CULL_FACE);
    if (gl.DEPTH_TEST !== undefined) gl.disable(gl.DEPTH_TEST);
    // The just-flushed batch may have left its scissor enabled; the
    // group FBO clear must cover the whole stage-sized target.
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  /**
   * Composite the innermost open group into its enclosing target
   * (fullscreen quad, NORMAL blend, identity colour) and release the
   * FBO entry back to the pool for reuse at the same size.
   *
   * Groups render over transparent black with the native RGB factors
   * and coverage-preserving separate alpha factors, so their RGB is
   * premultiplied by coverage. The composite quad sets `unpremultiply`
   * (fragment shader divides RGB by alpha before the normal SRC_ALPHA
   * blend), preventing the group's color from being multiplied once
   * more (dark halo / double-multiplied alpha) on transparent or
   * semi-transparent destinations.
   */
  endDstClipGroup(): void {
    if (this.disposed) throw new Error('Siglus compositor is disposed');
    const group = this.groups[this.groups.length - 1];
    if (!group) throw new Error('Siglus compositor has no open dst_clip group');
    if (!this.frame) throw new Error('Siglus compositor dst_clip group has no open frame');
    this.groups.pop();
    this.currentClip = group.enclosingClip;
    const gl = this.gl;
    try {
      // The pending batch already carries the group FBO as its target,
      // so it flushes into the group before the composite binds the
      // enclosing target.
      this.flushBatch('target');
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.currentTarget());
      gl.viewport(0, 0, this.frame.width, this.frame.height);
      this.drawQuad({
        texture: group.entry.ref,
        corners: siglusComposerCornersFromRect(0, 0, this.frame.width, this.frame.height),
        blend: 'NORMAL',
        unpremultiply: true,
      });
      this.flushBatch('target');
    } catch (error) {
      // A GL failure while compositing the group must not strand its
      // pooled FBO entry as permanently in-use.
      this.discardPending();
      throw error;
    } finally {
      this.releaseFbo(group.entry);
    }
  }

  /**
   * Render a whole evaluated scene snapshot (frame-clock.ts):
   * begin, draw every visible quad tree in order, end. Per-quad
   * effects and the screen (70.*) effect fold with 0x637ef0
   * arithmetic; a clipped quad with children becomes an FBO group.
   * On any error the frame and groups are unwound without leaking
   * pool entries.
   *
   * `options.rangedEffects` carries resolved order/layer-ranged stage
   * effects (gate 0x61fe60) that gate per quad on the quad's
   * `order`/`layer` (record +0x120/+0x124) after the per-quad and
   * screen folds. Callers whose frame-clock snapshot already folded
   * the front slots into `quad.effect` must not also pass those slots
   * here (that would apply them twice); the live presenter passes only
   * predicate-resolved entries the frame clock could not range-gate.
   */
  renderScene(
    scene: SiglusRenderScene,
    resolvers: SiglusComposerSceneResolvers,
    options: {
      readonly width?: number;
      readonly height?: number;
      readonly screenEffect?: boolean;
      readonly rangedEffects?: readonly SiglusComposerRangedEffect[];
      readonly clearColor?: readonly [number, number, number, number];
      /** Enclosing render target (default null = canvas); see beginFrame. */
      readonly framebuffer?: WebGLFramebuffer | null;
    } = {},
  ): void {
    this.assertUsable();
    if (this.frame) throw new Error('Siglus compositor renderScene cannot nest inside a frame');
    if (!scene || !Array.isArray(scene.quads)) {
      throw new TypeError('Siglus compositor renderScene needs a scene snapshot');
    }
    if (!resolvers || typeof resolvers.textureForQuad !== 'function') {
      throw new TypeError('Siglus compositor renderScene needs a textureForQuad resolver');
    }
    const width = options.width ?? scene.width;
    const height = options.height ?? scene.height;
    if (width === undefined || height === undefined) {
      throw new TypeError('Siglus compositor renderScene needs a stage size (scene or options)');
    }
    const screenBytes =
      options.screenEffect === false || !scene.effect
        ? undefined
        : siglusComposerEffectBytes(scene.effect);
    const screenOffset: readonly [number, number] =
      options.screenEffect === false || !scene.effect ? [0, 0] : [scene.effect.x, scene.effect.y];
    try {
      this.beginFrame(width, height, {
        ...(options.clearColor ? {clearColor: options.clearColor} : {}),
        ...(options.framebuffer !== undefined ? {framebuffer: options.framebuffer} : {}),
      });
      for (const quad of scene.quads)
        this.drawSceneQuad(quad, resolvers, screenBytes, screenOffset, options.rangedEffects);
      this.endFrame();
    } catch (error) {
      this.forceCloseFrame();
      throw error;
    }
  }

  /**
   * Read RGBA bytes from the current target in GL order (bottom-up
   * rows), flushing any pending batch first. Defaults to the whole
   * framebuffer of the last frame.
   */
  readPixels(x = 0, y = 0, width?: number, height?: number): Uint8Array {
    this.assertUsable();
    if (this.frame && this.pendingQuads > 0) this.flushBatch('manual');
    const frameWidth = this.frame?.width ?? this.lastFrameWidth();
    const frameHeight = this.frame?.height ?? this.lastFrameHeight();
    const w = width ?? frameWidth - x;
    const h = height ?? frameHeight - y;
    if (
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      !Number.isInteger(w) ||
      !Number.isInteger(h) ||
      x < 0 ||
      y < 0 ||
      w <= 0 ||
      h <= 0 ||
      x + w > frameWidth ||
      y + h > frameHeight
    ) {
      throw new TypeError(
        `Siglus compositor readPixels rectangle ${x},${y} ${w}x${h} is outside ${frameWidth}x${frameHeight}`,
      );
    }
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.currentTarget());
    gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
    const pixels = new Uint8Array(w * h * 4);
    gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return pixels;
  }

  /** Top-down RGBA snapshot of the whole framebuffer (capture writer 0x66ce20 order). */
  snapshotPixels(): Uint8Array {
    const width = this.frame?.width ?? this.lastFrameWidth();
    const height = this.frame?.height ?? this.lastFrameHeight();
    const bottomUp = this.readPixels(0, 0, width, height);
    const topDown = new Uint8Array(bottomUp.length);
    const rowBytes = width * 4;
    for (let row = 0; row < height; row++) {
      const source = (height - 1 - row) * rowBytes;
      topDown.set(bottomUp.subarray(source, source + rowBytes), row * rowBytes);
    }
    return topDown;
  }

  /**
   * Copy the top-down snapshot into a 2D canvas (the context's own
   * canvas by default) and return it. Requires a canvas with a 2D
   * context; throws a TypeError otherwise.
   */
  captureCanvas(canvas?: SiglusComposerCanvasLike): SiglusComposerCanvasLike {
    this.assertUsable();
    const target = canvas ?? (this.gl.canvas as unknown as SiglusComposerCanvasLike | undefined);
    if (!target || typeof target.getContext !== 'function') {
      throw new TypeError('Siglus compositor captureCanvas requires a canvas with getContext');
    }
    const context = target.getContext('2d');
    if (!context) throw new TypeError('Siglus compositor captureCanvas requires a 2D context');
    const width = this.frame?.width ?? this.lastFrameWidth();
    const height = this.frame?.height ?? this.lastFrameHeight();
    const pixels = this.snapshotPixels();
    if (target.width !== width) target.width = width;
    if (target.height !== height) target.height = height;
    const imageData =
      typeof ImageData !== 'undefined'
        ? new ImageData(new Uint8ClampedArray(pixels), width, height)
        : context.createImageData?.(width, height);
    if (!imageData) {
      throw new TypeError('Siglus compositor captureCanvas requires createImageData or ImageData');
    }
    if (!('data' in imageData)) throw new TypeError('captureCanvas image data has no pixels');
    (imageData.data as Uint8ClampedArray).set(pixels);
    context.putImageData(imageData, 0, 0);
    return target;
  }

  /**
   * Context-loss path: forget every GPU record without GL calls (the
   * objects no longer exist), discard the pending batch and any open
   * frame/groups, and invalidate the texture cache. Resources are
   * rebuilt lazily on the next draw after restore.
   */
  invalidateAll(): void {
    if (this.disposed) return;
    this.textureCache?.invalidateAll();
    this.dropGlRecords();
    this.lost = true;
  }

  /** Mark the context usable again after loss; SIGLUS resources rebuild lazily. */
  handleContextRestored(): void {
    if (!this.disposed) this.lost = false;
  }

  /**
   * Delete every live GL object exactly once (program, VAO, buffers,
   * white texture, pooled FBOs) and detach context listeners.
   * Idempotent; terminal. On a lost context the records are dropped
   * without GL deletes. An external texture cache is not disposed.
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
      if (this.whiteTexture) gl.deleteTexture(this.whiteTexture);
      for (const entry of this.fboPool) {
        gl.deleteFramebuffer(entry.framebuffer);
        gl.deleteTexture(entry.ref.texture);
      }
    }
    this.dropGlRecords();
  }

  // --- Scene walking --------------------------------------------------------

  private drawSceneQuad(
    quad: SiglusRenderQuad,
    resolvers: SiglusComposerSceneResolvers,
    screenBytes: SiglusShaderEffectBytes | undefined,
    screenOffset: readonly [number, number] = [0, 0],
    sceneRangedEffects?: readonly SiglusComposerRangedEffect[],
  ): void {
    if (!quad.visible) return;
    // Native C_elm_object::disp_proc (0x5fc8d5) exits before drawing and
    // before processing the subtree whenever the composed transparency
    // dword is zero; descendants are composed to zero by the same fold
    // (0x638575), so skipping the subtree matches native order.
    if (quad.transparency === 0) return;
    const clip: SiglusComposerClip | null = quad.clip?.enabled
      ? {
          left: quad.clip.left,
          top: quad.clip.top,
          right: quad.clip.right,
          bottom: quad.clip.bottom,
        }
      : null;
    if (clip && siglusComposerClipEmpty(clip)) return;
    const grouped = clip !== null && quad.children.length > 0;
    if (grouped) this.beginDstClipGroup(clip);
    try {
      this.drawSceneSprite(
        quad,
        resolvers,
        screenBytes,
        grouped ? null : clip,
        screenOffset,
        sceneRangedEffects,
      );
      for (const child of quad.children) {
        this.drawSceneQuad(child, resolvers, screenBytes, screenOffset, sceneRangedEffects);
      }
    } finally {
      if (grouped) this.endDstClipGroup();
    }
  }

  private drawSceneSprite(
    quad: SiglusRenderQuad,
    resolvers: SiglusComposerSceneResolvers,
    screenBytes: SiglusShaderEffectBytes | undefined,
    dstClip: SiglusComposerClip | null,
    screenOffset: readonly [number, number] = [0, 0],
    sceneRangedEffects?: readonly SiglusComposerRangedEffect[],
  ): void {
    const effectBytes = quad.effect ? siglusComposerEffectBytes(quad.effect) : undefined;
    // Fold overlays through the same resolver the raw API uses, by
    // chaining them as ranged effects covering every (order, layer).
    // Their x/y currents ride along as offsets (compose 0x637ef0
    // position fold); scene ranged effects gate on this quad's
    // order/layer afterwards, in slot order.
    const rangedEffects: SiglusComposerRangedEffect[] = [];
    if (effectBytes && quad.effect)
      rangedEffects.push({
        range: FULL_RANGE,
        bytes: effectBytes,
        offset: [quad.effect.x, quad.effect.y],
      });
    if (screenBytes)
      rangedEffects.push({range: FULL_RANGE, bytes: screenBytes, offset: screenOffset});
    if (sceneRangedEffects) rangedEffects.push(...sceneRangedEffects);
    // GAN frame alpha: the tick (0x69243c) selects the frame and the
    // DOM layer multiplies node opacity by frame.alpha/255 over the
    // object opacity, so fold the resolved frame's alpha into the
    // sprite alpha byte with the native trunc-by-255 chain. An
    // unresolved GAN (frameIndex -1) never draws here — its texture
    // resolver returned undefined and the DOM layer owns it.
    const ganAlphaByte =
      quad.gan && quad.gan.frameIndex >= 0
        ? Math.trunc((((quad.alphaByte ?? 255) | 0) * ((quad.gan.alpha ?? 255) | 0)) / 255)
        : quad.alphaByte;
    const base = {
      color: quad.color ? {...quad.color} : undefined,
      alphaByte: ganAlphaByte,
      ...(rangedEffects.length ? {rangedEffects} : {}),
    };
    const shared = {
      ...(quad.blend !== undefined ? {blend: quad.blend} : {}),
      ...(dstClip ? {dstClip} : {}),
      order: quad.order ?? 0,
      layer: quad.layer ?? 0,
    };
    const mask = quad.mask ? resolvers.maskForQuad?.(quad) : undefined;
    const tone =
      quad.tonecurveNo !== undefined && quad.tonecurveNo >= 0
        ? resolvers.toneForQuad?.(quad)
        : undefined;

    if (quad.weather && quad.weather.particles.length > 0 && this.frame) {
      this.drawWeatherParticles({
        weather: quad.weather,
        stageWidth: this.frame.width,
        stageHeight: this.frame.height,
        textureForCut: (cut) =>
          resolvers.weatherTextureForCut?.(quad, cut) ??
          this.weatherFallbackRef(quad, resolvers, cut),
        ...(base.color ? {color: base.color} : {}),
        alphaByte: base.alphaByte,
        ...shared,
        ...(rangedEffects.length
          ? {rangedEffects: rangedEffects as SiglusComposerRangedEffect[]}
          : {}),
      });
      return;
    }
    if (quad.rect) {
      const geometry = siglusComposerRectGeometry(quad.rect);
      // Empty or fully transparent rects draw nothing (zero/negative
      // extents, degenerate x/y/width/height, or alpha byte 0).
      if (
        !geometry ||
        !(geometry.right > geometry.left) ||
        !(geometry.bottom > geometry.top) ||
        geometry.a <= 0
      )
        return;
      let corners =
        quad.corners ??
        siglusComposerCornersFromRect(
          geometry.left,
          geometry.top,
          geometry.right - geometry.left,
          geometry.bottom - geometry.top,
        );
      const sourceClip = quad.sourceClip;
      if (sourceClip?.enabled) {
        if (!(sourceClip.right > sourceClip.left) || !(sourceClip.bottom > sourceClip.top)) return;
        const frameWidth = quad.width ?? geometry.right - geometry.left;
        const frameHeight = quad.height ?? geometry.bottom - geometry.top;
        if (frameWidth > 0 && frameHeight > 0) {
          const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
          const u0 = clamp01(sourceClip.left / frameWidth);
          const v0 = clamp01(sourceClip.top / frameHeight);
          const u1 = clamp01(sourceClip.right / frameWidth);
          const v1 = clamp01(sourceClip.bottom / frameHeight);
          if (!(u1 > u0) || !(v1 > v0)) return;
          if (u0 > 0 || v0 > 0 || u1 < 1 || v1 < 1)
            corners = cropSiglusComposerCorners(corners, u0, v0, u1, v1);
        }
      }
      this.drawQuad({
        ...shared,
        fill: [geometry.r, geometry.g, geometry.b, geometry.a],
        corners,
        ...(base.color ? {color: base.color} : {}),
        alphaByte: base.alphaByte,
        ...(rangedEffects.length
          ? {rangedEffects: rangedEffects as SiglusComposerRangedEffect[]}
          : {}),
        ...(mask ? {mask: this.sceneMask(quad, mask)} : {}),
        ...(tone ? {tone} : {}),
      });
      return;
    }
    const texture = resolvers.textureForQuad(quad);
    if (!texture) return; // missing graphic: children still draw (DOM behaviour)
    assertTextureRef(texture, 'scene texture');
    const corners = quad.corners ?? this.flatCorners(quad);
    if (!corners) return;
    const uvs = quad.uvs ?? this.sourceClipUvs(quad);
    this.drawQuad({
      ...shared,
      texture,
      corners,
      uvs,
      ...(base.color ? {color: base.color} : {}),
      alphaByte: base.alphaByte,
      ...(rangedEffects.length
        ? {rangedEffects: rangedEffects as SiglusComposerRangedEffect[]}
        : {}),
      ...(mask ? {mask: this.sceneMask(quad, mask)} : {}),
      ...(tone ? {tone} : {}),
    });
  }

  private weatherFallbackRef(
    quad: SiglusRenderQuad,
    resolvers: SiglusComposerSceneResolvers,
    cut: number,
  ): (SiglusComposerTextureRef & SiglusWeatherFrameGeometry) | undefined {
    void cut;
    const texture = resolvers.textureForQuad(quad);
    if (!texture) return undefined;
    return {
      ...texture,
      width: quad.width ?? texture.width,
      height: quad.height ?? texture.height,
    };
  }

  private sceneMask(quad: SiglusRenderQuad, mask: SiglusComposerMaskRef): SiglusComposerMaskRef {
    if (mask.uvScale && mask.uvOffset) return mask;
    const frameWidth = quad.width ?? mask.width;
    const frameHeight = quad.height ?? mask.height;
    const originX = quad.placedX ?? 0;
    const originY = quad.placedY ?? 0;
    return {
      ...mask,
      uvScale: [frameWidth / mask.width, frameHeight / mask.height],
      uvOffset: [
        -(((quad.mask?.x ?? mask.x ?? 0) - originX) / mask.width),
        -(((quad.mask?.y ?? mask.y ?? 0) - originY) / mask.height),
      ],
    };
  }

  private flatCorners(quad: SiglusRenderQuad): readonly SiglusComposerPoint[] | undefined {
    const width = quad.width;
    const height = quad.height;
    if (width === undefined || height === undefined || width <= 0 || height <= 0) {
      return undefined;
    }
    const matrix = siglusObjectLocalMatrix(siglusObjectTransformSpecFromQuad(quad));
    const local: readonly (readonly [number, number, number])[] = [
      [0, 0, 0],
      [width, 0, 0],
      [width, height, 0],
      [0, height, 0],
    ];
    return local.map((point) => {
      const transformed = siglusMat4TransformPoint(matrix, point);
      return [transformed[0]!, transformed[1]!] as const;
    });
  }

  private sourceClipUvs(quad: SiglusRenderQuad): readonly SiglusComposerPoint[] {
    const width = quad.width;
    const height = quad.height;
    const clip = quad.sourceClip;
    if (!clip?.enabled || !width || !height) return DEFAULT_UVS;
    const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
    const u0 = clamp01(clip.left / width);
    const v0 = clamp01(clip.top / height);
    const u1 = clamp01(clip.right / width);
    const v1 = clamp01(clip.bottom / height);
    return [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ];
  }

  // --- Batch core -----------------------------------------------------------

  private itemTexture(item: SiglusComposerItem): SiglusComposerTextureRef {
    if (item.texture) {
      assertTextureRef(item.texture, 'quad texture');
      return item.texture;
    }
    if (item.fill) {
      if (!this.whiteTexture) throw new Error('Siglus compositor white texture is unavailable');
      if (item.fill.length !== 4 || !item.fill.every((v) => Number.isFinite(v))) {
        throw new TypeError('Siglus compositor fill must be 4 finite bytes');
      }
      return {texture: this.whiteTexture, width: 1, height: 1};
    }
    throw new TypeError('Siglus compositor quad needs a texture or a fill colour');
  }

  private flushBatch(reason: SiglusComposerFlushReason): boolean {
    if (this.pendingQuads === 0 || !this.batchState) return false;
    if (this.lost || !this.program || !this.vao || !this.vbo) {
      this.discardPending();
      return false;
    }
    const gl = this.gl;
    const state = this.batchState;
    const frame = this.frame;
    if (!frame) {
      this.discardPending();
      return false;
    }
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    // Texture units: 0 sprite, 1 mask, 2 tonecurve; white is the neutral fallback.
    const white = this.whiteTexture!;
    gl.activeTexture(gl.TEXTURE0 + SIGLUS_TEXTURE_UNITS.texture);
    gl.bindTexture(gl.TEXTURE_2D, state.texture);
    gl.activeTexture(gl.TEXTURE0 + SIGLUS_TEXTURE_UNITS.mask);
    gl.bindTexture(gl.TEXTURE_2D, state.maskTexture ?? white);
    gl.activeTexture(gl.TEXTURE0 + SIGLUS_TEXTURE_UNITS.toneCurve);
    gl.bindTexture(gl.TEXTURE_2D, state.toneTexture ?? white);
    gl.uniform4f(this.loc('uColor0'), ...state.c0);
    gl.uniform4f(this.loc('uColor1'), ...state.c1);
    gl.uniform3f(this.loc('uColor2'), ...state.c2);
    gl.uniform1i(this.loc('uToneEnabled'), state.toneTexture ? 1 : 0);
    gl.uniform1f(this.loc('uToneMono'), state.toneMono);
    gl.uniform1i(this.loc('uMaskEnabled'), state.maskTexture ? 1 : 0);
    gl.uniform1i(this.loc('uUnpremultiply'), state.unpremultiply ? 1 : 0);
    gl.uniform1i(this.loc('uMultiply'), state.blend.mode === 'MULTIPLY' ? 1 : 0);
    gl.uniform2f(this.loc('uMaskUvScale'), state.maskScale[0]!, state.maskScale[1]!);
    gl.uniform2f(this.loc('uMaskUvOffset'), state.maskOffset[0]!, state.maskOffset[1]!);
    gl.uniformMatrix4fv(
      this.loc('uMvp'),
      false,
      state.mvp ? siglusMat4ToWebGlColumnMajor(state.mvp) : frame.ortho,
    );
    gl.bindFramebuffer(gl.FRAMEBUFFER, state.target);
    gl.viewport(0, 0, frame.width, frame.height);
    if (state.scissor) {
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(...state.scissor);
    } else {
      gl.disable(gl.SCISSOR_TEST);
    }
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(
      state.blend.srcRgb,
      state.blend.dstRgb,
      state.blend.srcAlpha,
      state.blend.dstAlpha,
    );
    gl.blendEquationSeparate(state.blend.equationRgb, state.blend.equationAlpha);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.vertices.subarray(0, this.vertexCount));
    gl.drawElements(gl.TRIANGLES, this.pendingQuads * INDICES_PER_QUAD, gl.UNSIGNED_INT, 0);
    this.batches++;
    this.quadsDrawn += this.pendingQuads;
    this.flushByReason[reason]++;
    this.discardPending();
    return true;
  }

  private discardPending(): void {
    this.vertexCount = 0;
    this.pendingQuads = 0;
    this.batchState = null;
  }

  private clipToScissor(
    clip: SiglusComposerClip,
  ): readonly [number, number, number, number] | null {
    if (!this.frame) return null;
    const {width, height} = this.frame;
    const left = Math.max(0, Math.trunc(clip.left));
    const top = Math.max(0, Math.trunc(clip.top));
    const right = Math.min(width, Math.trunc(clip.right));
    const bottom = Math.min(height, Math.trunc(clip.bottom));
    if (right <= left || bottom <= top) return null;
    // GL scissor origin is bottom-left; stage y grows downward.
    return [left, height - bottom, right - left, bottom - top];
  }

  private currentTarget(): WebGLFramebuffer | null {
    const group = this.groups[this.groups.length - 1];
    return group ? group.entry.framebuffer : (this.frame?.framebuffer ?? null);
  }

  private lastFrameWidth(): number {
    const value = Number((this.gl as {drawingBufferWidth?: number}).drawingBufferWidth);
    return Number.isInteger(value) && value > 0 ? value : 0;
  }

  private lastFrameHeight(): number {
    const value = Number((this.gl as {drawingBufferHeight?: number}).drawingBufferHeight);
    return Number.isInteger(value) && value > 0 ? value : 0;
  }

  private forceCloseFrame(): void {
    // Error unwinding: release groups without compositing, drop the
    // pending batch, and leave the canvas bound. Safe on a lost context.
    this.discardPending();
    while (this.groups.length > 0) {
      const group = this.groups.pop()!;
      this.currentClip = group.enclosingClip;
      this.releaseFbo(group.entry);
    }
    if (!this.lost && !this.glLost()) {
      try {
        this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
      } catch {
        // Context died mid-unwind; records are dropped by invalidation.
      }
    }
    this.frame = null;
    this.currentClip = null;
  }

  // --- FBO pool -------------------------------------------------------------

  private acquireFbo(width: number, height: number): FboEntry {
    for (const entry of this.fboPool) {
      if (!entry.inUse && entry.ref.width === width && entry.ref.height === height) {
        entry.inUse = true;
        this.fboInUse++;
        this.fboPeakInUse = Math.max(this.fboPeakInUse, this.fboInUse);
        this.fboAcquired++;
        return entry;
      }
    }
    if (this.fboInUse >= this.fboPoolSize) {
      throw new Error(`Siglus compositor FBO pool exhausted (${this.fboPoolSize} groups open)`);
    }
    const staleIndex = this.fboPool.findIndex((entry) => !entry.inUse);
    if (staleIndex >= 0) {
      // Allocate the replacement before deleting the old-size entry so
      // a failed allocation leaves the pool untouched instead of
      // leaving a dangling/deleted record behind.
      const entry = this.createFbo(width, height);
      const [stale] = this.fboPool.splice(staleIndex, 1);
      this.gl.deleteFramebuffer(stale!.framebuffer);
      this.gl.deleteTexture(stale!.ref.texture);
      entry.inUse = true;
      this.fboPool.push(entry);
      this.fboInUse++;
      this.fboPeakInUse = Math.max(this.fboPeakInUse, this.fboInUse);
      this.fboAcquired++;
      this.fboCreated++;
      return entry;
    }
    const entry = this.createFbo(width, height);
    entry.inUse = true;
    this.fboPool.push(entry);
    this.fboInUse++;
    this.fboPeakInUse = Math.max(this.fboPeakInUse, this.fboInUse);
    this.fboAcquired++;
    this.fboCreated++;
    return entry;
  }

  private releaseFbo(entry: FboEntry): void {
    if (!entry.inUse) return;
    entry.inUse = false;
    this.fboInUse--;
    this.fboReleased++;
  }

  private createFbo(width: number, height: number): FboEntry {
    const gl = this.gl;
    const texture = gl.createTexture();
    if (!texture) throw new Error('Siglus compositor FBO texture allocation failed');
    const framebuffer = gl.createFramebuffer();
    if (!framebuffer) {
      gl.deleteTexture(texture);
      throw new Error('Siglus compositor FBO allocation failed');
    }
    try {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.currentTarget());
      if (status !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error(`Siglus compositor FBO is incomplete (status 0x${status.toString(16)})`);
      }
    } catch (error) {
      gl.deleteFramebuffer(framebuffer);
      gl.deleteTexture(texture);
      throw error;
    }
    return {framebuffer, ref: {texture, width, height}, inUse: false};
  }

  /** Delete every pooled FBO; called on stage resize (no frame open). */
  private invalidateFboPool(): void {
    if (this.lost || this.disposed || this.glLost()) {
      this.fboPool.length = 0;
      this.fboInUse = 0;
      return;
    }
    const gl = this.gl;
    for (const entry of this.fboPool) {
      gl.deleteFramebuffer(entry.framebuffer);
      gl.deleteTexture(entry.ref.texture);
    }
    this.fboPool.length = 0;
    this.fboInUse = 0;
  }

  // --- GL setup / lifecycle ---------------------------------------------------

  private loc(name: string): WebGLUniformLocation | null {
    if (!this.uniformLocations.has(name)) {
      this.uniformLocations.set(name, this.gl.getUniformLocation(this.program!, name));
    }
    return this.uniformLocations.get(name) ?? null;
  }

  private setupGl(): void {
    const gl = this.gl;
    if (this.glLost()) {
      this.lost = true;
      throw new Error('Siglus compositor context is lost');
    }
    const vertexShader = this.compileShader(gl.VERTEX_SHADER, SIGLUS_VERTEX_SHADER_SOURCE);
    let fragmentShader: WebGLShader | null = null;
    try {
      fragmentShader = this.compileShader(gl.FRAGMENT_SHADER, SIGLUS_FRAGMENT_SHADER_SOURCE);
    } catch (error) {
      gl.deleteShader(vertexShader);
      throw error;
    }
    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vertexShader);
      gl.deleteShader(fragmentShader);
      throw new Error('Siglus compositor program allocation failed');
    }
    this.program = program;
    try {
      gl.attachShader(program, vertexShader);
      gl.attachShader(program, fragmentShader);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        const log = gl.getProgramInfoLog(program) ?? '';
        throw new Error(`Siglus compositor link failed: ${log}`);
      }
    } finally {
      gl.deleteShader(vertexShader);
      gl.deleteShader(fragmentShader);
    }
    gl.useProgram(program);
    gl.uniform1i(this.loc('uTexture'), SIGLUS_TEXTURE_UNITS.texture);
    gl.uniform1i(this.loc('uMask'), SIGLUS_TEXTURE_UNITS.mask);
    gl.uniform1i(this.loc('uToneCurve'), SIGLUS_TEXTURE_UNITS.toneCurve);
    gl.uniform4f(
      this.loc('uMono'),
      SIGLUS_MONO_WEIGHTS[0]!,
      SIGLUS_MONO_WEIGHTS[1]!,
      SIGLUS_MONO_WEIGHTS[2]!,
      0,
    );
    gl.uniform1f(this.loc('uVertexColorRate'), 1);
    // Device defaults (0x709fc0): alpha test on, ref byte 1, GREATEREQUAL.
    gl.uniform1i(this.loc('uAlphaTest'), 1);
    gl.uniform1f(this.loc('uAlphaRef'), 1 / 255);
    gl.uniform1i(this.loc('uUnpremultiply'), 0);
    gl.uniform1i(this.loc('uMultiply'), 0);

    const vao = gl.createVertexArray();
    if (!vao) throw new Error('Siglus compositor VAO allocation failed');
    this.vao = vao;
    const vbo = gl.createBuffer();
    if (!vbo) throw new Error('Siglus compositor VBO allocation failed');
    this.vbo = vbo;
    const ibo = gl.createBuffer();
    if (!ibo) throw new Error('Siglus compositor IBO allocation failed');
    this.ibo = ibo;

    const indices = new Uint32Array(this.maxQuadsPerBatch * INDICES_PER_QUAD);
    for (let quad = 0; quad < this.maxQuadsPerBatch; quad++) {
      const base = quad * VERTICES_PER_QUAD;
      const at = quad * INDICES_PER_QUAD;
      indices[at] = base;
      indices[at + 1] = base + 1;
      indices[at + 2] = base + 2;
      indices[at + 3] = base;
      indices[at + 4] = base + 2;
      indices[at + 5] = base + 3;
    }
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.vertices.byteLength, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    const stride = FLOATS_PER_VERTEX * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 16);

    const white = gl.createTexture();
    if (!white) throw new Error('Siglus compositor white texture allocation failed');
    this.whiteTexture = white;
    gl.bindTexture(gl.TEXTURE_2D, white);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([255, 255, 255, 255]),
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.lost = false;
  }

  private compileShader(type: number, source: string): WebGLShader {
    const gl = this.gl;
    const shader = gl.createShader(type);
    if (!shader) throw new Error('Siglus compositor shader allocation failed');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader) ?? '';
      gl.deleteShader(shader);
      throw new Error(`Siglus compositor shader compile failed: ${log}`);
    }
    return shader;
  }

  private dropGlRecords(): void {
    this.program = null;
    this.vao = null;
    this.vbo = null;
    this.ibo = null;
    this.whiteTexture = null;
    this.uniformLocations.clear();
    this.fboPool.length = 0;
    this.fboInUse = 0;
    this.groups.length = 0;
    this.currentClip = null;
    this.frame = null;
    this.discardPending();
  }

  private ensureGl(): void {
    if (this.disposed) throw new Error('Siglus compositor is disposed');
    if (this.glLost()) {
      if (!this.lost) this.invalidateAll();
      throw new Error('Siglus compositor context is lost');
    }
    this.lost = false;
    if (!this.program) {
      try {
        this.setupGl();
      } catch (error) {
        // Lazy post-restore setup is not covered by the constructor's
        // dispose path; clean up any partial GL objects so the next
        // attempt starts from a clean slate and leaks nothing.
        this.cleanupSetupResources();
        throw error;
      }
    }
  }

  private cleanupSetupResources(): void {
    const gl = this.gl;
    if (!this.lost && !this.glLost()) {
      if (this.program) gl.deleteProgram(this.program);
      if (this.vao) gl.deleteVertexArray(this.vao);
      if (this.vbo) gl.deleteBuffer(this.vbo);
      if (this.ibo) gl.deleteBuffer(this.ibo);
      if (this.whiteTexture) gl.deleteTexture(this.whiteTexture);
    }
    this.program = null;
    this.vao = null;
    this.vbo = null;
    this.ibo = null;
    this.whiteTexture = null;
    this.uniformLocations.clear();
  }

  private assertUsable(): void {
    if (this.disposed) throw new Error('Siglus compositor is disposed');
    this.ensureGl();
  }

  private glLost(): boolean {
    return typeof this.gl.isContextLost === 'function' ? this.gl.isContextLost() : false;
  }
}

// Attribute locations are fixed by the layout() qualifiers in shaders.ts.
export const SIGLUS_COMPOSER_ATTRIBUTE_LOCATIONS = Object.freeze({
  position: 0,
  uv: 1,
  color: 2,
});

/** Inclusive range covering every (order, layer); used for scene/screen overlays. */
const FULL_RANGE: WipeRange = {
  startOrder: -2147483648,
  startLayer: -2147483648,
  endOrder: 2147483647,
  endLayer: 2147483647,
};
