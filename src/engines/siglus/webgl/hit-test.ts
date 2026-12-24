/**
 * Exact WebGL2 sprite hit-testing for the Siglus compositor.
 *
 * The DOM path hit-tests object buttons through the browser: the
 * button element carries a CSS `clip-path` (the alpha-run path from
 * `display-graphics.ts`, or an `inset()` content-bounds rectangle)
 * inside a CSS-transformed, WAAPI-animated wrapper, and hover is
 * recovered with `elementFromPoint`. That works while the DOM page is
 * what's on screen, but the WebGL2 presenter hides the DOM sprite
 * canvases it drew and keeps re-presenting evaluated frame-clock
 * snapshots from its own rAF loop — during active animations,
 * transforms and wipes the browser's hit result and the pixels the
 * compositor actually drew can disagree (or the target can be
 * `display:none`, inert, or a replaced layer), losing hovers and
 * clicks. This module picks against the same evaluated snapshot the
 * compositor drew: screen point → inverse quad mapping (the exact
 * inverse of the corners `frame-clock.ts` baked) → texture pixel →
 * the same content-bounds / alpha rule the DOM clip-path encodes.
 *
 * Only object buttons are candidates. Weather/particle quads,
 * plain sprites, GAN layers, text and movies are pass-through: they
 * never occlude a button beneath them, matching the DOM (sprite
 * canvases are `pointer-events:none`) and the native draw (button
 * hit state is a per-object geometric query, not occlusion).
 * Non-object DOM controls (SELBTN choices, MSGBK history buttons,
 * message-window waku buttons, system/title controls, edit boxes)
 * are not GL quads at all; `display-input.ts` keeps them on the DOM
 * path and only calls this module for stage object buttons.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - Button hit/push state leaf 0x689020: id -1 at the mouse manager
 *   (`cmp edx,-1` at 0x68902c) returns 0; hit state 1
 *   (`cmp dword ptr [ecx+0xc],1` at 0x689038) returns 1; push state
 *   2 (`cmp`/`cmove` at 0x689050/0x689053) returns 2. The draw-side
 *   reader at 0x6027f7 checks the script state first (`cmp eax,3`
 *   at 0x6027fd, `cmp eax,4` at 0x602804 — select/disable bypass the
 *   pointer test), then the group decided/hit/pushed fields
 *   (+0x134/+0x1cc/+0x1d0 at 0x602829..0x602866), and only then falls
 *   through to 0x689020 at 0x602874. `siglusButtonHitState` below is
 *   that read order.
 * - objbtngroup input update writes the sticky fields: hit_no
 *   (+0x1cc) stored at 0x602976, pushed_no (+0x1d0) at 0x602a00,
 *   each gated by its sampler call. Picking feeds the same live
 *   hovered/pressed pair `siglusButtonState` reads, so the sticky
 *   fields record identically under DOM and WebGL2.
 * - Button alpha_test (+0x368) is copied into the snapshot record
 *   with `setne` (0x5fe424..0x5fe42e: `cmp dword ptr [esi+0x368],0`
 *   at 0x5fe427, byte stored at +0x15e5); the setter stores the raw
 *   argument at 0x55c4d1 (dispatcher 0x55c4c5). Any non-zero alpha
 *   byte is inside when the flag is set — the threshold below.
 * - click_disable lives at +0x1b8 (property read at 0x5594f9);
 *   a click-disabled (or script-disabled, state 4) button is never
 *   hit, exactly as the DOM mounts it `disabled` with
 *   `pointer-events:none`.
 * - The forward transform being inverted is the snapshot compose
 *   tick 0x5fe5b0 (scale permille `/1000.0` at 0x5fe6f8, rotations
 *   `/10.0` then deg2rad at 0x5fe745), the sprite copy 0x638800, the
 *   record compose leaves 0x637ef0/0x638350 (child scaled about the
 *   parent centreRep pivot field +0x2c, rotated by parent Z;
 *   draw-prep caller tick at 0x5fc858 then compose at 0x5fc875),
 *   the point helper 0x703e30 (`pos + R·S·(point − pivot)`) and the
 *   world-matrix builder 0x70fd5d — all mirrored by `transforms.ts`
 *   and baked into the quad corners by `frame-clock.ts`, ancestor
 *   totals included. Clip intersection follows
 *   max-of-left/top, min-of-right/bottom (0x6382c6..0x6382fa, as
 *   recorded in `webgl/types.ts`).
 * - SELBTN items are hit-tested only for disp flag 1 (drawn for
 *   flags 1/2): see `selbtnPresentation` in `selbtn.ts`. SELBTN and
 *   MSGBK controls stay DOM buttons above the GL canvas, so this
 *   module never sees them; the flag rule is re-exported here only
 *   so callers can reason about one hit policy.
 *
 * - Native transparency-zero skip: in `C_elm_object::disp_proc`
 *   (0x5fba90), after composing parent and child transparency via
 *   0x638575 (`trunc(parent * child / 255)`), `cmp dword ptr [esi+0x1358],0`
 *   at 0x5fc8d5 jumps straight to the exit at 0x5fe55b before both
 *   draw and button hit registration (0x5fe3e0..0x5fe4ec). Thus a
 *   button whose composed transparency is 0 (such as an overlay fade
 *   curtain after `tr_eve` reaches 0) never occludes buttons beneath it.
 * - Source-clipped quads are picked through their drawn UV mapping —
 *   the same mapping the compositor used to draw them.
 */
import {evaluateSiglusObjectFrame} from './frame-clock.js';
import {
  siglusMat4TransformPoint,
  siglusObjectLocalMatrix,
  siglusObjectTransformSpecFromQuad,
} from './transforms.js';
import {selbtnPresentation} from '../selbtn.js';
import type {DrawObject, Graphic} from '../object-events.js';
import type {SiglusFrameClockContext, SiglusRenderQuad, SiglusRenderScene} from './types.js';

export {selbtnPresentation};
export type SelbtnPresentation = ReturnType<typeof selbtnPresentation>;

/** Native virtual addresses verified in anemoi SiglusEngine.exe 1.1.141.3. */
export const SIGLUS_HIT_TEST_VA = {
  /** Button hit/push state leaf: 0 normal / 1 hit / 2 push. */
  buttonHitState: 0x689020,
  /** Draw-side reader: script state 3/4, then group fields, then 0x689020. */
  buttonDrawState: 0x6027f7,
  /** objbtngroup input update: sticky hit_no (+0x1cc) store. */
  groupHitNoStore: 0x602976,
  /** objbtngroup input update: sticky pushed_no (+0x1d0) store. */
  groupPushedNoStore: 0x602a00,
  /** Snapshot compose tick: alpha_test (+0x368) `setne` copy. */
  alphaTestCopy: 0x5fe427,
  /** set_button_alpha_test dispatcher (raw store at 0x55c4d1). */
  alphaTestSetter: 0x55c4c5,
  /** click_disable property read (+0x1b8). */
  clickDisableRead: 0x5594f9,
  /** Point transform helper: `pos + R·S·(point − pivot)`. */
  transformPoint: 0x703e30,
  /** Sprite copy 0x638800 (pos/pivot += centreRep). */
  spriteCopy: 0x638800,
  /** Snapshot compose tick 0x5fe5b0. */
  composeTick: 0x5fe5b0,
  /** Composed transparency == 0 early exit before button registration (0x5fc8d5). */
  transparencyZeroSkip: 0x5fc8d5,
} as const;

/**
 * Alpha threshold for alpha-tested buttons: the DOM clip-path runs
 * include every pixel whose alpha byte is non-zero, and the native
 * `setne` copy keeps the flag boolean — so 1 is the first hitting
 * byte and 0 is outside, with no other threshold in between.
 */
export const SIGLUS_HIT_ALPHA_THRESHOLD = 1;

/** True when an alpha byte passes the button alpha test. */
export function siglusAlphaTestPasses(
  alpha: number,
  alphaTest: number | boolean | undefined,
): boolean {
  if (!alphaTest) return true;
  return alpha >= SIGLUS_HIT_ALPHA_THRESHOLD;
}

/** Native button draw state (0x6027f7 → 0x689020) for one picked button. */
export type SiglusButtonHitState = 0 | 1 | 2 | 3 | 4;

/**
 * The `get_button_state` read order: script disable (4) and select
 * (3) bypass the pointer test, then decided/pushed/hit group fields,
 * then the live hovered/pressed pair. `live` is the 0x689020 result
 * the caller computed from its hovered/pressed state.
 */
export function siglusButtonDrawState(input: {
  readonly disabled?: boolean;
  readonly buttonState?: string;
  readonly decided?: boolean;
  readonly stickyPushed?: boolean;
  readonly stickyHit?: boolean;
  readonly live: 0 | 1 | 2;
}): SiglusButtonHitState {
  if (input.disabled || input.buttonState === 'disable') return 4;
  if (input.buttonState === 'select') return 3;
  if (input.decided || input.stickyPushed) return 2;
  if (input.stickyHit) return 1;
  return input.live;
}

/** Button metadata the picker needs for one quad (resolved by the caller). */
export interface SiglusHitButtonInfo {
  readonly id: number;
  readonly group: number;
  /** Raw set_button_alpha_test value (+0x368); truthy enables per-pixel alpha. */
  readonly alphaTest?: number | boolean;
  readonly clickDisable?: boolean;
  readonly disabled?: boolean;
  readonly buttonState?: string;
  readonly pushKeep?: number;
  readonly seNo?: number;
  /** Active objbtngroup set; when present, the group must be inside it. */
  readonly activeGroups?: ReadonlySet<number>;
  /** Opaque DOM element the caller maps the hit back to (if any). */
  readonly element?: unknown;
  /** Source RGBA pixels of the evaluated cut, when retained. */
  readonly pixels?: Uint8ClampedArray | Uint8Array | null;
  /** Content bounds of the cut `[left, top, right, bottom]` in pixels. */
  readonly contentBounds?: readonly [number, number, number, number];
  readonly width?: number;
  readonly height?: number;
  /** Explicit pass-through (weather/particles, decorative layers). */
  readonly passThrough?: boolean;
}

/** One picked quad with its local geometry. */
export interface SiglusQuadHit {
  readonly quad: SiglusRenderQuad;
  readonly button: SiglusHitButtonInfo;
  /** Quad-local coordinates in [0, 1] (0 = TL corner). */
  readonly u: number;
  readonly v: number;
  /** Texture pixel sampled for the alpha test (frame space). */
  readonly pixelX: number;
  readonly pixelY: number;
  /** Alpha byte at the sampled pixel (255 when no alpha source exists). */
  readonly alpha: number;
}

/** Options shared by every picker entry point. */
export interface SiglusHitTestOptions {
  /** Alpha sampler override; receives the candidate and the frame pixel. */
  readonly alphaAt?: (
    info: SiglusHitButtonInfo,
    quad: SiglusRenderQuad,
    x: number,
    y: number,
  ) => number;
  /** Frame-clock context forwarded by the DrawObject picker. */
  readonly context?: SiglusFrameClockContext;
  /**
   * Skip candidates under a scaled/rotated ancestor. The frame
   * clock now folds ancestor transforms into child corners
   * (compose-B leaf 0x638350) and the presenter draws those
   * children, so pickers match the rendered corners by default.
   * The DrawObject picker defaults this to false; pass true only
   * to reproduce the pre-folding skip behaviour.
   */
  readonly skipTransformedChildren?: boolean;
}

function quadTransformed(quad: SiglusRenderQuad): boolean {
  return (
    quad.scale[0] !== 1000 ||
    quad.scale[1] !== 1000 ||
    quad.scaleZ !== 1000 ||
    quad.rotateX !== 0 ||
    quad.rotateY !== 0 ||
    quad.rotateZ !== 0
  );
}

type Corners = readonly (readonly [number, number])[];

function assertPoint(x: number, y: number): void {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new TypeError('Siglus hit-test point must be finite');
  }
}

/**
 * Stage-space corners of a quad: its baked `corners` when present,
 * otherwise the flat local matrix the compositor falls back to
 * (`flatCorners` in composer.ts). Returns undefined for quads with
 * no frame geometry (they cannot be drawn or picked).
 */
export function siglusQuadCorners(quad: SiglusRenderQuad): Corners | undefined {
  if (quad.corners && quad.corners.length === 4) return quad.corners;
  const width = quad.width;
  const height = quad.height;
  if (width === undefined || height === undefined || width <= 0 || height <= 0) return undefined;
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

/**
 * Inverse-map a stage point into quad-local (u, v) ∈ ℝ². Frame-clock
 * corners are affine (scale + rotateZ + quake zoom/translate), so the
 * parallelogram solve is exact; genuinely non-parallelogram quads
 * (composer items) fall back to a Newton solve of the bilinear map.
 * Returns null for degenerate (zero-area) quads.
 */
export function siglusPointToQuadUv(
  corners: Corners,
  x: number,
  y: number,
): {readonly u: number; readonly v: number} | null {
  assertPoint(x, y);
  if (!corners || corners.length !== 4) return null;
  const [tl, tr, br, bl] = corners as [
    readonly [number, number],
    readonly [number, number],
    readonly [number, number],
    readonly [number, number],
  ];
  for (const c of [tl, tr, br, bl])
    if (!Number.isFinite(c[0]) || !Number.isFinite(c[1])) return null;
  const e1x = tr[0]! - tl[0]!;
  const e1y = tr[1]! - tl[1]!;
  const e2x = bl[0]! - tl[0]!;
  const e2y = bl[1]! - tl[1]!;
  const det = e1x * e2y - e1y * e2x;
  const dx = x - tl[0]!;
  const dy = y - tl[1]!;
  // Parallelogram residual: a pure parallelogram has TL+BR == TR+BL.
  const parX = tl[0]! + br[0]! - tr[0]! - bl[0]!;
  const parY = tl[1]! + br[1]! - tr[1]! - bl[1]!;
  const parallelogram = Math.abs(parX) <= 1e-6 && Math.abs(parY) <= 1e-6;
  if (parallelogram) {
    if (det === 0 || !Number.isFinite(det)) return null;
    return {u: (dx * e2y - dy * e2x) / det, v: (e1x * dy - e1y * dx) / det};
  }
  if (det === 0 || !Number.isFinite(det)) return null;
  // Bilinear Newton iteration seeded by the affine solve.
  let u = (dx * e2y - dy * e2x) / det;
  let v = (e1x * dy - e1y * dx) / det;
  const pointAt = (uu: number, vv: number): readonly [number, number] => [
    (1 - uu) * (1 - vv) * tl[0]! +
      uu * (1 - vv) * tr[0]! +
      uu * vv * br[0]! +
      (1 - uu) * vv * bl[0]!,
    (1 - uu) * (1 - vv) * tl[1]! +
      uu * (1 - vv) * tr[1]! +
      uu * vv * br[1]! +
      (1 - uu) * vv * bl[1]!,
  ];
  for (let iter = 0; iter < 12; iter++) {
    const [px, py] = pointAt(u, v);
    const rx = x - px;
    const ry = y - py;
    if (Math.abs(rx) < 1e-9 && Math.abs(ry) < 1e-9) return {u, v};
    // Jacobian of the bilinear map at (u, v).
    const j00 = (1 - v) * (tr[0]! - tl[0]!) + v * (br[0]! - bl[0]!);
    const j01 = (1 - u) * (bl[0]! - tl[0]!) + u * (br[0]! - tr[0]!);
    const j10 = (1 - v) * (tr[1]! - tl[1]!) + v * (br[1]! - bl[1]!);
    const j11 = (1 - u) * (bl[1]! - tl[1]!) + u * (br[1]! - tr[1]!);
    const jdet = j00 * j11 - j01 * j10;
    if (jdet === 0 || !Number.isFinite(jdet)) return null;
    u += (rx * j11 - ry * j01) / jdet;
    v = (j00 * ry - j10 * rx) / jdet + v;
    if (!Number.isFinite(u) || !Number.isFinite(v)) return null;
  }
  const [px, py] = pointAt(u, v);
  return Math.abs(x - px) < 1e-6 && Math.abs(y - py) < 1e-6 ? {u, v} : null;
}

/** Texture-space UV rect for a quad (its `uvs`, else the source-clip rule). */
function quadUvRect(quad: SiglusRenderQuad): readonly [number, number, number, number] {
  const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
  if (quad.uvs && quad.uvs.length === 4) {
    const us = quad.uvs.map((p) => p[0]!);
    const vs = quad.uvs.map((p) => p[1]!);
    return [Math.min(...us), Math.min(...vs), Math.max(...us), Math.max(...vs)];
  }
  const width = quad.width ?? 0;
  const height = quad.height ?? 0;
  const clip = quad.sourceClip;
  if (!clip?.enabled || !width || !height) return [0, 0, 1, 1];
  return [
    clamp01(clip.left / width),
    clamp01(clip.top / height),
    clamp01(clip.right / width),
    clamp01(clip.bottom / height),
  ];
}

/** Alpha byte of one frame pixel from retained RGBA pixels (0 outside). */
export function siglusPixelsAlphaAt(
  pixels: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
): number {
  const ix = Math.trunc(x);
  const iy = Math.trunc(y);
  if (ix < 0 || iy < 0 || ix >= width || iy >= height) return 0;
  return pixels[(iy * width + ix) * 4 + 3] ?? 0;
}

/**
 * The DOM button hit rule for one frame pixel, factored out of the
 * clip-path builder (`display-graphics.ts` `siglusButtonHitPath`):
 * the pixel must lie in the content bounds clamped to the frame;
 * with alphaTest it must additionally have a non-zero alpha byte.
 */
export function siglusButtonHitContains(input: {
  readonly width: number;
  readonly height: number;
  readonly contentBounds?: readonly [number, number, number, number];
  readonly alphaTest?: number | boolean;
  readonly pixels?: Uint8ClampedArray | Uint8Array | null;
  readonly x: number;
  readonly y: number;
}): boolean {
  const [cutLeft, cutTop, cutRight, cutBottom] = input.contentBounds ?? [
    0,
    0,
    input.width,
    input.height,
  ];
  const left = Math.max(0, cutLeft!);
  const top = Math.max(0, cutTop!);
  const right = Math.min(input.width, cutRight!);
  const bottom = Math.min(input.height, cutBottom!);
  if (right <= left || bottom <= top) return false;
  const ix = Math.trunc(input.x);
  const iy = Math.trunc(input.y);
  if (ix < left || iy < top || ix >= right || iy >= bottom) return false;
  if (!input.alphaTest) return true;
  if (!input.pixels) return true; // no alpha source: bounds-only fallback
  return (
    siglusPixelsAlphaAt(input.pixels, input.width, input.height, ix, iy) >=
    SIGLUS_HIT_ALPHA_THRESHOLD
  );
}

interface InheritedClip {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

function intersectClip(
  inherited: InheritedClip | undefined,
  clip: SiglusRenderQuad['clip'],
): InheritedClip | undefined {
  let out = inherited;
  if (clip?.enabled) {
    out = out
      ? {
          left: Math.max(out.left, clip.left),
          top: Math.max(out.top, clip.top),
          right: Math.min(out.right, clip.right),
          bottom: Math.min(out.bottom, clip.bottom),
        }
      : {left: clip.left, top: clip.top, right: clip.right, bottom: clip.bottom};
  }
  return out;
}

function inClip(clip: InheritedClip | undefined, x: number, y: number): boolean {
  if (!clip) return true;
  // Destination clips cover whole pixels [left, right) x [top, bottom);
  // a point on the right/bottom edge samples the pixel outside.
  return x >= clip.left && x < clip.right && y >= clip.top && y < clip.bottom;
}

/**
 * Pick one button candidate at a stage point. Applies, in order:
 * visibility (with subtree pruning handled by the walkers), weather
 * and pass-through exclusion, GAN exclusion (DOM GAN layers carry no
 * button), click-disable/disabled/script-disable, objbtngroup
 * activity, destination clips (own + inherited), the exact inverse
 * quad mapping, then the content-bounds/alpha rule in texture space.
 */
export function siglusHitTestQuad(
  x: number,
  y: number,
  quad: SiglusRenderQuad,
  info: SiglusHitButtonInfo,
  options: SiglusHitTestOptions = {},
  inheritedClip?: InheritedClip,
): SiglusQuadHit | null {
  assertPoint(x, y);
  if (!quad.visible || !info) return null;
  // Native 0x5fc8d5: C_elm_object::disp_proc exits before button hit
  // registration whenever composed transparency ([esi+0x1358]) is 0.
  if (quad.transparency === 0) return null;
  if (info.passThrough || quad.weather) return null;
  if (quad.gan) return null;
  if (info.clickDisable || info.disabled || info.buttonState === 'disable') return null;
  if (info.activeGroups && !info.activeGroups.has(info.group)) return null;
  if (quad.rect) {
    // Rectangle quads have no texture; a button candidate on one hits
    // by its rect (alpha = the rect's own alpha byte).
    const rect = quad.rect;
    if (x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom) return null;
    if (!inClip(intersectClip(inheritedClip, quad.clip), x, y)) return null;
    if (info.alphaTest && rect.a < SIGLUS_HIT_ALPHA_THRESHOLD) return null;
    return {
      quad,
      button: info,
      u: rect.right > rect.left ? (x - rect.left) / (rect.right - rect.left) : 0,
      v: rect.bottom > rect.top ? (y - rect.top) / (rect.bottom - rect.top) : 0,
      pixelX: Math.trunc(x),
      pixelY: Math.trunc(y),
      alpha: rect.a,
    };
  }
  const clip = intersectClip(inheritedClip, quad.clip);
  if (!inClip(clip, x, y)) return null;
  const corners = siglusQuadCorners(quad);
  if (!corners) return null;
  const local = siglusPointToQuadUv(corners, x, y);
  if (!local) return null;
  const eps = 1e-9;
  if (local.u < -eps || local.u > 1 + eps || local.v < -eps || local.v > 1 + eps) return null;
  const u = Math.min(1, Math.max(0, local.u));
  const v = Math.min(1, Math.max(0, local.v));
  const width = info.width ?? quad.width ?? 0;
  const height = info.height ?? quad.height ?? 0;
  if (width <= 0 || height <= 0) return null;
  const [u0, v0, u1, v1] = quadUvRect(quad);
  const texU = u0 + (u1 - u0) * u;
  const texV = v0 + (v1 - v0) * v;
  const pixelX = Math.min(width - 1, Math.max(0, Math.trunc(texU * width)));
  const pixelY = Math.min(height - 1, Math.max(0, Math.trunc(texV * height)));
  let alpha = 255;
  if (options.alphaAt) alpha = options.alphaAt(info, quad, pixelX, pixelY);
  else if (info.pixels) alpha = siglusPixelsAlphaAt(info.pixels, width, height, pixelX, pixelY);
  if (
    !siglusButtonHitContains({
      width,
      height,
      contentBounds: info.contentBounds,
      alphaTest: info.alphaTest,
      pixels: null, // alpha already sampled above
      x: pixelX,
      y: pixelY,
    })
  ) {
    return null;
  }
  if (info.alphaTest && alpha < SIGLUS_HIT_ALPHA_THRESHOLD) return null;
  return {quad, button: info, u, v, pixelX, pixelY, alpha};
}

interface FlattenedQuad {
  readonly quad: SiglusRenderQuad;
  readonly object: DrawObject;
  readonly clip?: InheritedClip;
  readonly underTransformed: boolean;
}

/**
 * Topmost button hit over a quad forest in native draw order
 * (parents first, children after; later entries win). Invisible
 * quads prune their subtree; a hit on a non-button quad never
 * occludes a button beneath it. `resolve` returns the button info
 * for a quad, or null/undefined for pass-through quads.
 */
export function siglusHitTestQuads(
  x: number,
  y: number,
  quads: readonly SiglusRenderQuad[],
  resolve: (quad: SiglusRenderQuad) => SiglusHitButtonInfo | null | undefined,
  options: SiglusHitTestOptions = {},
): SiglusQuadHit | null {
  assertPoint(x, y);
  const pickFrom = (
    quad: SiglusRenderQuad,
    clip: InheritedClip | undefined,
    underTransformed: boolean,
  ): SiglusQuadHit | null => {
    if (!quad.visible) return null;
    // Native C_elm_object::disp_proc (0x5fc8d5) runs the transparency
    // zero skip before button hit registration; the composed fold makes
    // every descendant zero too, so the subtree cannot yield a hit.
    if (quad.transparency === 0) return null;
    const ownClip = intersectClip(clip, quad.clip);
    const childTransformed = underTransformed || quadTransformed(quad);
    // Children draw after the parent, so they win ties.
    for (let i = quad.children.length - 1; i >= 0; i--) {
      const hit = pickFrom(quad.children[i]!, ownClip, childTransformed);
      if (hit) return hit;
    }
    if (underTransformed && options.skipTransformedChildren) return null;
    const info = resolve(quad);
    if (!info) return null;
    return siglusHitTestQuad(x, y, quad, info, options, clip);
  };
  for (let i = quads.length - 1; i >= 0; i--) {
    const hit = pickFrom(quads[i]!, undefined, false);
    if (hit) return hit;
  }
  return null;
}

/** Topmost button hit over an evaluated scene snapshot. */
export function siglusHitTestScene(
  x: number,
  y: number,
  scene: SiglusRenderScene,
  resolve: (quad: SiglusRenderQuad) => SiglusHitButtonInfo | null | undefined,
  options: SiglusHitTestOptions = {},
): SiglusQuadHit | null {
  return siglusHitTestQuads(x, y, scene.quads, resolve, options);
}

function sortedChildEntries(object: DrawObject): [number, DrawObject][] {
  // Mirrors frame-clock `sortedEntries(..., false, childSortType)` for children.
  const childSortType = object.childSortType ?? 0;
  return [...(object.children?.entries() ?? [])].sort(
    ([a, first], [b, second]) =>
      (childSortType === 1 ? (second.z ?? 0) - (first.z ?? 0) : 0) ||
      (first.order ?? 0) - (second.order ?? 0) ||
      (first.layer ?? 0) - (second.layer ?? 0) ||
      a - b,
  );
}

function sortedRootEntries(objects: readonly DrawObject[]): [number, DrawObject][] {
  // Mirrors frame-clock `sortedEntries(..., true)` for roots, keyed by
  // slotId when present (the presenter's object map uses slotId).
  return objects
    .map((object, index): [number, DrawObject] => [object.slotId ?? index, object])
    .sort(
      ([a, first], [b, second]) =>
        (first.order ?? 0) - (second.order ?? 0) ||
        (first.layer ?? 0) - (second.layer ?? 0) ||
        a - b,
    )
    .filter(([, object]) => object.visible);
}

/**
 * Topmost button hit over live stage objects, evaluated at one frozen
 * timestamp with the same frame clock the presenter draws with — so
 * position/scale/rotate/pattern animations are picked where they are
 * drawn at `now`, not where the DOM wrappers started. `resolve`
 * receives the live object beside its evaluated quad.
 */
export function siglusHitTestDrawObjects(
  x: number,
  y: number,
  objects: Iterable<DrawObject>,
  now: number,
  resolve: (object: DrawObject, quad: SiglusRenderQuad) => SiglusHitButtonInfo | null | undefined,
  options: SiglusHitTestOptions = {},
): (SiglusQuadHit & {readonly object: DrawObject}) | null {
  assertPoint(x, y);
  if (!Number.isFinite(now)) throw new TypeError('Siglus hit-test timestamp must be finite');
  const list = Array.isArray(objects) ? objects : [...objects];
  const context = options.context ?? {};
  const evaluated: FlattenedQuad[] = [];
  const visit = (
    quad: SiglusRenderQuad,
    object: DrawObject,
    clip: InheritedClip | undefined,
    underTransformed: boolean,
  ): void => {
    if (!quad.visible) return;
    // Composed transparency zero exits disp_proc (0x5fc8d5) before the
    // subtree registers buttons; skip the whole evaluated subtree.
    if (quad.transparency === 0) return;
    const ownClip = intersectClip(clip, quad.clip);
    evaluated.push({quad, object, clip, underTransformed});
    const childTransformed = underTransformed || quadTransformed(quad);
    const children = sortedChildEntries(object);
    quad.children.forEach((childQuad, index) => {
      const entry = children[index];
      // Parallel walk: frame-clock emits children in this same order.
      if (entry) visit(childQuad, entry[1]!, ownClip, childTransformed);
    });
  };
  for (const [slotId, object] of sortedRootEntries(list)) {
    const quad = evaluateSiglusObjectFrame(object, now, {...context, slotId});
    visit(quad, object, undefined, false);
  }
  const skipTransformed = options.skipTransformedChildren ?? false;
  for (let i = evaluated.length - 1; i >= 0; i--) {
    const {quad, object, clip, underTransformed} = evaluated[i]!;
    if (underTransformed && skipTransformed) continue;
    const info = resolve(object, quad);
    if (!info) continue;
    const hit = siglusHitTestQuad(x, y, quad, info, options, clip);
    if (hit) return {...hit, object};
  }
  return null;
}

/**
 * Candidate info from a live DrawObject (the display adapter's
 * resolver core): undefined for non-buttons, otherwise the metadata
 * the picker and the live hovered/pressed state need. The graphic
 * for the evaluated pattern supplies pixels/content bounds when the
 * caller retained it on the object.
 */
export function siglusHitButtonInfoForObject(
  object: DrawObject,
  quad: SiglusRenderQuad,
  extra: Partial<SiglusHitButtonInfo> = {},
): SiglusHitButtonInfo | undefined {
  const btn = object.button;
  if (!btn) return undefined;
  const frame: Graphic | undefined = quad.pattern >= 0 ? object.frames?.[quad.pattern] : undefined;
  return {
    id: btn.id,
    group: btn.group,
    alphaTest: object.alphaTest,
    clickDisable: Boolean(object.clickDisable),
    disabled: Boolean(object.disabled),
    buttonState: object.buttonState,
    pushKeep: object.pushKeep,
    seNo: btn.seNo,
    ...extra,
    ...(extra.pixels === undefined && frame?.pixels ? {pixels: frame.pixels} : {}),
    ...(extra.contentBounds === undefined && frame?.contentBounds
      ? {contentBounds: frame.contentBounds}
      : {}),
    ...(extra.width === undefined && frame ? {width: frame.width} : {}),
    ...(extra.height === undefined && frame ? {height: frame.height} : {}),
  };
}
