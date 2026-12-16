/**
 * Native Siglus 2D/3D object transform matrices, world-camera projection
 * and inverse screen→sprite mapping for the WebGL2 compositor.
 *
 * All matrices use the native D3DX convention: row-major storage
 * (`m[row * 4 + col]`, translation in `_41/_42/_43` = elements 12/13/14)
 * with row vectors (`v' = v * M`). `siglusMat4ToWebGlColumnMajor`
 * produces the byte order `uniformMatrix4fv(..., false)` expects for
 * the column-vector GLSL in shaders.ts
 * (`gl_Position = uMvp * vec4(aPosition, 0.0, 1.0)`): copying the
 * row-major array verbatim makes GLSL evaluate the transpose, so a
 * presenter uploads `Local * View * Projection` (row-major product)
 * and gets bit-identical vertex positions.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 (SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - Compose tick 0x5fe5b0 snapshots evaluated channel currents into
 *   float fields: position currents plus every rep channel summed in
 *   float (`addss` loops at 0x5fe922..0x5fe976 for x_rep, 0x5fe9d0..
 *   for y_rep, 0x5fea90.. for z_rep), scale permille divided by 1000.0
 *   (`divss` by [0xa86e1c] at 0x5fe6f8/0x5fe70f/0x5fe726), rotations
 *   divided by 10.0 (`divss` by [0xa86ddc] at 0x5fe745/0x5fe760/
 *   0x5fe77b) then multiplied by the f32 degree→radian constant
 *   [0xa86b44] (`mulss` at 0x5fe749/0x5fe764/0x5fe77f). A parent record
 *   at +0x12b0 adds its x/y integers and transparency byte into the
 *   snapshot at 0x5feb80..0x5febbc.
 * - Sprite copy 0x638800 converts the snapshot record (base +0x12e0:
 *   pos +0x14, centre +0x20, centreRep +0x2c, scale +0x38, rotate
 *   +0x44) into the draw record: pos += centreRep (0x638824..0x63884c),
 *   pivot = centre + centreRep (0x638851..0x638879), scales/rotations
 *   copied verbatim (0x63887e..0x63889f). The draw-record pivot is
 *   therefore frame-centre + object centre + centreRep, matching
 *   `computeObjectPlacement` in mwnd.ts.
 * - Record composition (parent→child inheritance) exists twice with
 *   shifted layouts: 0x637ef0 (draw record A) and 0x638350 (snapshot
 *   record B). Both scale the child position about the parent pivot,
 *   rotate it by the parent Z rotation only (cosf 0x562ed0 at
 *   0x637f80/0x638405, sinf 0x562ef0 at 0x637f9d/0x638422:
 *   `x' = cos·dx − sin·dy`, `y' = sin·dx + cos·dy`), add the parent
 *   position, multiply all three scale components and add all three
 *   rotation components (0x63803c..0x638091 / 0x6384bd..0x638512).
 *   The child pivot itself is not transformed. The B-domain pivot
 *   field is the parent centreRep triple (+0x2c, `subss` at
 *   0x6383ab), while the A-domain pivot is centre + centreRep
 *   (+0x24, built by the sprite copy at 0x638851); the draw
 *   preparation sequences tick then compose per level (`call
 *   0x5fe5b0` at 0x5fc858, `call 0x638350` at 0x5fc875 with the
 *   child snapshot in ecx and the parent snapshot in edx), after
 *   the tick's own parent-record fold (`mov ecx,[esi+0x12b0]` at
 *   0x5feb70). Transparency multiplies trunc-by-255 (B dword at
 *   +0x78, `mov ecx,[ebx+0x78]` at 0x638575) and destination clips
 *   intersect (parent-enabled gate at 0x638517).
 * - The point helper 0x703e30 builds `Scaling(sx, sy, 1)`
 *   (MatrixScaling thunk 0x402ae4, fallback body 0x402aea storing the
 *   diagonal at +0/+0x14/+0x28/+0x3c), multiplies identity × scaling
 *   (MatrixMultiply fallback 0x4021e7, `call` at 0x703f6b), then
 *   `RotationYawPitchRoll` (thunk 0x40300a → [0xab514c]) and
 *   multiplies again (0x703fae), transforms the pivot-relative point
 *   with D3DXVec3Transform (thunk 0x401f37, fallback 0x401f3d) and
 *   finally adds the record position (0x703fbe..0x703fe0). Callers in
 *   the sprite draw leaf 0x704000 pass corners already offset by
 *   −pivot (0x704191 `subss`, 0x704264), so the observable transform
 *   is `pos + R·S·(point − pivot)` with scale applied before rotation.
 * - The device world-matrix builder window at 0x70fd5d repeats the
 *   pattern with a real Z scale: `MatrixScaling(sx, sy, sz)` from
 *   record +0x30/+0x34/+0x38 (0x70fd93..0x70fe27), identity × scaling
 *   (0x70fe35), `MatrixRotationYawPitchRoll(yaw=[+0x40],
 *   pitch=[+0x3c], roll=[+0x44])` (0x70fe3a..0x70fe64 — i.e. yaw is
 *   rotateY, pitch is rotateX, roll is rotateZ), multiply (0x70fe72),
 *   `MatrixTranslation(pos)` from record +0x18/+0x1c/+0x20 (thunk
 *   0x402b78 at 0x70fea1), multiply (0x70feaf), then
 *   `ViewProj = View × Proj` (0x70fec9) uploaded as separate effect
 *   parameters (0x70fed7/0x70feec). D3DXMatrixRotationYawPitchRoll
 *   expands to `Rz(roll) · Rx(pitch) · Ry(yaw)` in D3DX multiply
 *   order (row vectors therefore roll first, then pitch, then yaw).
 * - World camera setup 0x620ee0 iterates the used worlds; the mode
 *   dword at world+0xa4 selects the projection. Mode 1 (custom):
 *   eye/target/up are the world channel currents at
 *   +0x144/+0x170/+0x19c (eye), +0xc0/+0xec/+0x118 (target),
 *   +0x1c8/+0x1f4/+0x220 (up); the view matrix is
 *   `MatrixLookAtLH(view, eye, at, up)` (call 0x403888 at 0x621271,
 *   fallback body 0x403888..0x4039e0) and the projection is
 *   `MatrixPerspectiveOffCenterLH(l, r, b, t, 1, 10000)` (call
 *   0x403a76 at 0x6212e2, body 0x403a76..0x403b19) with
 *   half-height `tan(viewAngle/20)` computed as
 *   `tanf((viewAngleTenths/10 · [0xa86b44]) · 0.5)` (0x62112e..
 *   0x62113b, tanf call 0x562eb0 at 0x621286), left/right
 *   `∓aspect·tan`, bottom/top `∓tan`, aspect = width/height
 *   (0x62128b..0x6212dc). With zn = 1 this equals
 *   PerspectiveFovLH(viewAngle, aspect, 1, 10000).
 *   Other modes (default): eye = (anchorX, anchorY,
 *   −trunc(height/2)/tanHalf) and at = (anchorX, anchorY, 0) from the
 *   draw entry floats at +0x1c/+0x20 (0x621348..0x6213b6), up =
 *   (0, −1, 0) (immediate 0xbf800000 at 0x6213a8), then the same
 *   PerspectiveOffCenterLH (0x621494) with
 *   `nx = anchorX/trunc(width/2)`, `ny = anchorY/trunc(height/2)`,
 *   `k = tanHalf · 10000/9999` (mulss [0xa86e2c] / divss [0xa86e28]
 *   at 0x621423..0x62142b), left = `nx·aspect·k`,
 *   right = `−(2−nx)·aspect·k`, bottom = `(ny−2)·k`, top = `ny·k`
 *   (0x62141c..0x62148e), zn = 1, zf = 10000.
 * - PerspectiveFovLH itself (body 0x4039e0..0x403a76) computes
 *   `yScale = cos(fov/2)/sin(fov/2)` via `fsincos` at 0x403a09,
 *   `_11 = yScale/aspect`, `_22 = yScale`, `_33 = zf/(zf−zn)`,
 *   `_34 = 1`, `_43 = −zn·zf/(zf−zn)`; it is used by the backdrop
 *   path at 0x62ab55 with zn = 1, zf = 10000, aspect = width/height
 *   and fov = viewAngleTenths/10 degrees in radians (0x62aa3f..
 *   0x62aa76). PerspectiveOffCenterLH (0x403a76) instead stores
 *   `_11 = 2·zn/(r−l)`, `_22 = 2·zn/(t−b)`,
 *   `_31 = (l+r)/(l−r)`, `_32 = (t+b)/(b−t)` (0x403a9c..0x403ae6).
 *
 * Deliberate guard divergences: a zero tangent half-angle (view
 * angle 0) makes the native code emit infinite matrix entries; this
 * module throws a RangeError instead of propagating non-finite
 * matrices into uploads. Degenerate camera axes follow
 * D3DXVec3Normalize semantics (length ≤ 1e-6 keeps the input vector,
 * thunk 0x4014fc), which can yield zero axes; inversion then returns
 * null rather than a garbage matrix.
 */
import {computeObjectPlacement} from '../mwnd.js';
import {evaluateSiglusObjectFrame} from './frame-clock.js';
import type {DrawObject} from '../object-events.js';
import type {SiglusRenderQuad} from './types.js';

/** Native virtual addresses verified in anemoi SiglusEngine.exe 1.1.141.3. */
export const SIGLUS_TRANSFORM_VA = {
  /** Compose tick 0x5fe5b0: channel currents → float snapshot fields. */
  composeTick: 0x5fe5b0,
  /** `divss` by 1000.0 ([0xa86e1c]) for scale permille at 0x5fe6f8. */
  scaleDiv1000: 0x5fe6f8,
  /** `divss` by 10.0 then `mulss` [0xa86b44] for rotations at 0x5fe745. */
  rotateDiv10Deg2Rad: 0x5fe745,
  /** Snapshot→draw-record copy 0x638800 (pos/pivot += centreRep). */
  spriteCopy: 0x638800,
  /** Record compose A 0x637ef0 (parent record folds into child). */
  composeRecordA: 0x637ef0,
  /** Record compose B 0x638350 (same formula, shifted layout). */
  composeRecordB: 0x638350,
  /** Point transform helper 0x703e30: S·R then +record position. */
  transformPoint: 0x703e30,
  /** Sprite draw leaf 0x704000 (pivot-relative corner calls). */
  spriteDraw: 0x704000,
  /** Device world-matrix builder window 0x70fd5d (S·R·T, ViewProj). */
  worldMatrixBuild: 0x70fd5d,
  /** World camera setup 0x620ee0 (mode at world+0xa4). */
  worldCameraSetup: 0x620ee0,
  /** MatrixLookAtLH fallback body 0x403888. */
  lookAtLH: 0x403888,
  /** MatrixPerspectiveFovLH body 0x4039e0. */
  perspectiveFovLH: 0x4039e0,
  /** MatrixPerspectiveOffCenterLH body 0x403a76. */
  perspectiveOffCenterLH: 0x403a76,
  /** MatrixMultiply thunk 0x4021e1 (fallback body 0x4021e7). */
  matrixMultiply: 0x4021e1,
  /** MatrixScaling thunk 0x402ae4 (fallback body 0x402aea). */
  matrixScaling: 0x402ae4,
  /** MatrixRotationYawPitchRoll thunk 0x40300a → [0xab514c]. */
  rotationYawPitchRoll: 0x40300a,
  /** MatrixTranslation thunk 0x402b78. */
  matrixTranslation: 0x402b78,
  /** D3DXVec3Transform thunk 0x401f37 (fallback body 0x401f3d). */
  vec3Transform: 0x401f37,
  /** D3DXVec3Normalize thunk 0x4014fc. */
  vec3Normalize: 0x4014fc,
  /** Draw-prep tick call site (`call 0x5fe5b0` at 0x5fc858). */
  drawPrepTickCall: 0x5fc858,
  /** Draw-prep compose-B call site (`call 0x638350` at 0x5fc875). */
  drawPrepComposeCall: 0x5fc875,
  /** Tick parent-record fold head (`mov ecx,[esi+0x12b0]` at 0x5feb70). */
  tickParentFold: 0x5feb70,
} as const;

/** Native scalar constants used by the builders below. */
export const SIGLUS_TRANSFORM_CONSTANTS = Object.freeze({
  /** Scale permille divisor [0xa86e1c] = 1000.0f. */
  scaleDivisor: 1000,
  /** Rotate/view-angle divisor [0xa86ddc] = 10.0f (tenths of a degree). */
  tenthsDivisor: 10,
  /** f32 degree→radian [0xa86b44] = π/180 as float32. */
  deg2RadF32: Math.fround(Math.PI / 180),
  /** 0.5f [0xa86b94] applied before tanf in the camera setup. */
  half: 0.5,
  /** Camera near plane immediate 1.0f (0x6212a9 / 0x621409). */
  near: 1,
  /** Camera far plane immediate 10000.0f 0x461c4000 (0x6212a1). */
  far: 10000,
  /** far − near as the f32 immediate 9999.0 [0xa86e28] (default branch). */
  farMinusNear: 9999,
  /** 2.0f [0xa86ce0] numerator of the perspective scale terms. */
  two: 2,
  /** D3DXVec3Length epsilon for normalize (length ≤ 1e-6 keeps input). */
  normalizeEpsilon: 1e-6,
});

/** Row-major 4×4 matrix (D3DX layout, row-vector convention). */
export type SiglusMat4 = readonly number[];

/** 3-component vector in world/camera/sprite space. */
export type SiglusVec3 = readonly [number, number, number];

/** 4-component homogeneous vector. */
export type SiglusVec4 = readonly [number, number, number, number];

function assertMat4(m: SiglusMat4, name: string): void {
  if (!m || m.length !== 16 || !m.every((v) => Number.isFinite(v))) {
    throw new TypeError(`Siglus transform ${name} must be 16 finite numbers`);
  }
}

function assertVec3(v: SiglusVec3, name: string): void {
  if (!v || v.length !== 3 || !v.every((n) => Number.isFinite(n))) {
    throw new TypeError(`Siglus transform ${name} must be 3 finite numbers`);
  }
}

function assertFiniteNumber(value: number, name: string): void {
  if (!Number.isFinite(value)) throw new TypeError(`Siglus transform ${name} must be finite`);
}

/** Identity matrix (row-major). */
export function siglusMat4Identity(): SiglusMat4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

/**
 * D3DX matrix product `a × b` (MatrixMultiply fallback 0x4021e7:
 * `_11 = Σk A[0][k]·B[k][0]`, …). For row vectors the result applies
 * `a` first, then `b`: `v·(a·b) = (v·a)·b`.
 */
export function siglusMat4Multiply(a: SiglusMat4, b: SiglusMat4): SiglusMat4 {
  assertMat4(a, 'first factor');
  assertMat4(b, 'second factor');
  const out = new Array<number>(16);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[row * 4 + k]! * b[k * 4 + col]!;
      out[row * 4 + col] = sum;
    }
  }
  return out;
}

/** Transpose of a row-major matrix. */
export function siglusMat4Transpose(m: SiglusMat4): SiglusMat4 {
  assertMat4(m, 'matrix');
  const out = new Array<number>(16);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) out[col * 4 + row] = m[row * 4 + col]!;
  }
  return out;
}

/**
 * Upload layout for the GLSL column-vector shader in shaders.ts.
 * GLSL reads the uploaded floats as column-major storage of a
 * matrix G with `G[row][col] = data[col*4 + row]`; computing the
 * row-vector result `v · M` in column-vector form needs
 * `G = Mᵀ`, i.e. `data[col*4 + row] = M[col][row] = m[col*4 + row]`
 * — the row-major array copied verbatim (the classic D3D→GL
 * transpose-by-reinterpretation). Applying the uploaded matrix as
 * `G · v` (column vector) then equals `v · M` (row vector).
 */
export function siglusMat4ToWebGlColumnMajor(m: SiglusMat4): Float32Array {
  assertMat4(m, 'matrix');
  return Float32Array.from(m);
}

/** Determinant of a row-major 4×4 (cofactor expansion on row 0). */
export function siglusMat4Determinant(m: SiglusMat4): number {
  assertMat4(m, 'matrix');
  const det3 = (
    a: number,
    b: number,
    c: number,
    d: number,
    e: number,
    f: number,
    g: number,
    h: number,
    i: number,
  ) => a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return (
    m[0]! * det3(m[5]!, m[6]!, m[7]!, m[9]!, m[10]!, m[11]!, m[13]!, m[14]!, m[15]!) -
    m[1]! * det3(m[4]!, m[6]!, m[7]!, m[8]!, m[10]!, m[11]!, m[12]!, m[14]!, m[15]!) +
    m[2]! * det3(m[4]!, m[5]!, m[7]!, m[8]!, m[9]!, m[11]!, m[12]!, m[13]!, m[15]!) -
    m[3]! * det3(m[4]!, m[5]!, m[6]!, m[8]!, m[9]!, m[10]!, m[12]!, m[13]!, m[14]!)
  );
}

/**
 * General 4×4 inverse (adjugate / determinant), or null when the
 * matrix is singular (determinant 0 or non-finite). Used for the
 * exact screen→sprite inverse mapping; callers must handle null.
 */
export function siglusMat4Invert(m: SiglusMat4): SiglusMat4 | null {
  assertMat4(m, 'matrix');
  const det = siglusMat4Determinant(m);
  if (det === 0 || !Number.isFinite(det)) return null;
  const inv = new Array<number>(16);
  const minor = (r0: number, r1: number, r2: number, c0: number, c1: number, c2: number) => {
    const a = m[r0 * 4 + c0]!;
    const b = m[r0 * 4 + c1]!;
    const c = m[r0 * 4 + c2]!;
    const d = m[r1 * 4 + c0]!;
    const e = m[r1 * 4 + c1]!;
    const f = m[r1 * 4 + c2]!;
    const g = m[r2 * 4 + c0]!;
    const h = m[r2 * 4 + c1]!;
    const i = m[r2 * 4 + c2]!;
    return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  };
  // Cofactor matrix, transposed (adjugate), scaled by 1/det.
  const rows = [
    [1, 2, 3],
    [0, 2, 3],
    [0, 1, 3],
    [0, 1, 2],
  ];
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const minorRows = rows[row]!;
      const minorCols = rows[col]!;
      const value = minor(
        minorRows[0]!,
        minorRows[1]!,
        minorRows[2]!,
        minorCols[0]!,
        minorCols[1]!,
        minorCols[2]!,
      );
      const sign = (row + col) % 2 === 0 ? 1 : -1;
      inv[col * 4 + row] = (sign * value) / det;
    }
  }
  return inv;
}

/**
 * Row-vector transform `v · M` without perspective divide, matching
 * the D3DXVec3Transform fallback at 0x401f3d (w is carried through).
 */
export function siglusMat4TransformVec4(m: SiglusMat4, v: SiglusVec4): SiglusVec4 {
  assertMat4(m, 'matrix');
  if (!v || v.length !== 4 || !v.every((n) => Number.isFinite(n))) {
    throw new TypeError('Siglus transform vector must be 4 finite numbers');
  }
  return [
    v[0]! * m[0]! + v[1]! * m[4]! + v[2]! * m[8]! + v[3]! * m[12]!,
    v[0]! * m[1]! + v[1]! * m[5]! + v[2]! * m[9]! + v[3]! * m[13]!,
    v[0]! * m[2]! + v[1]! * m[6]! + v[2]! * m[10]! + v[3]! * m[14]!,
    v[0]! * m[3]! + v[1]! * m[7]! + v[2]! * m[11]! + v[3]! * m[15]!,
  ];
}

/** Row-vector point transform with w = 1 (no divide). */
export function siglusMat4TransformPoint(m: SiglusMat4, p: SiglusVec3): SiglusVec4 {
  assertVec3(p, 'point');
  return siglusMat4TransformVec4(m, [p[0], p[1], p[2], 1]);
}

/** D3DXMatrixTranslation: identity with _41/_42/_43 = (x, y, z). */
export function siglusTranslationMatrix(x: number, y: number, z: number): SiglusMat4 {
  assertFiniteNumber(x, 'translation x');
  assertFiniteNumber(y, 'translation y');
  assertFiniteNumber(z, 'translation z');
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
}

/**
 * D3DXMatrixScaling (fallback body 0x402aea): diagonal
 * (sx, sy, sz, 1) stored at +0x00/+0x14/+0x28/+0x3c.
 */
export function siglusScalingMatrix(sx: number, sy: number, sz: number): SiglusMat4 {
  assertFiniteNumber(sx, 'scale x');
  assertFiniteNumber(sy, 'scale y');
  assertFiniteNumber(sz, 'scale z');
  return [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, sz, 0, 0, 0, 0, 1];
}

/** D3DXMatrixRotationX (radians, right-handed, row-vector form). */
export function siglusRotationXMatrix(radians: number): SiglusMat4 {
  assertFiniteNumber(radians, 'rotation X');
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
}

/** D3DXMatrixRotationY (radians, right-handed, row-vector form). */
export function siglusRotationYMatrix(radians: number): SiglusMat4 {
  assertFiniteNumber(radians, 'rotation Y');
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
}

/**
 * D3DXMatrixRotationZ (radians). Row-vector application gives
 * `x' = cos·x − sin·y`, `y' = sin·x + cos·y` — the exact sign of the
 * native 2D compose at 0x637fb5 (subss) / 0x638006 (addss), which is
 * clockwise on screen because stage Y points down.
 */
export function siglusRotationZMatrix(radians: number): SiglusMat4 {
  assertFiniteNumber(radians, 'rotation Z');
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

/**
 * D3DXMatrixRotationYawPitchRoll (thunk 0x40300a): expands to
 * `Rz(roll) · Rx(pitch) · Ry(yaw)` in D3DX multiply order, so a row
 * vector is rolled first, then pitched, then yawed. The native
 * world-matrix builder passes (yaw = rotateY, pitch = rotateX,
 * roll = rotateZ) — see the header note at 0x70fe3a.
 */
export function siglusRotationYawPitchRollMatrix(
  yawRadians: number,
  pitchRadians: number,
  rollRadians: number,
): SiglusMat4 {
  const roll = siglusRotationZMatrix(rollRadians);
  const pitch = siglusRotationXMatrix(pitchRadians);
  const yaw = siglusRotationYMatrix(yawRadians);
  return siglusMat4Multiply(siglusMat4Multiply(roll, pitch), yaw);
}

/**
 * Scale permille → unit float with the native float32 chain:
 * `cvtdq2ps` then `divss` by 1000.0f (0x5fe6f8). Each step is rounded
 * to float32 so half-way cases match the snapshot fields at +0x1318.
 */
export function siglusScalePermilleToFloat(permille: number): number {
  assertFiniteNumber(permille, 'scale permille');
  return Math.fround(Math.fround(permille) / SIGLUS_TRANSFORM_CONSTANTS.scaleDivisor);
}

/**
 * Tenths-of-a-degree → radians with the native float32 chain:
 * `cvtdq2ps`, `divss` by 10.0f (0x5fe745), `mulss` by the f32
 * π/180 constant [0xa86b44] (0x5fe749). Used for rotateX/Y/Z and for
 * the world view angle (0x62112e/0x62113b, 0x62aa3f).
 */
export function siglusRotateTenthsToRad(tenths: number): number {
  assertFiniteNumber(tenths, 'rotation tenths');
  const degrees = Math.fround(Math.fround(tenths) / SIGLUS_TRANSFORM_CONSTANTS.tenthsDivisor);
  return Math.fround(degrees * SIGLUS_TRANSFORM_CONSTANTS.deg2RadF32);
}

/** D3DXVec3Normalize semantics via thunk 0x4014fc. */
export function siglusVec3Normalize(v: SiglusVec3): SiglusVec3 {
  assertVec3(v, 'vector');
  const length = Math.hypot(v[0]!, v[1]!, v[2]!);
  if (!(length > SIGLUS_TRANSFORM_CONSTANTS.normalizeEpsilon)) return [v[0], v[1], v[2]];
  const inv = 1 / length;
  return [v[0]! * inv, v[1]! * inv, v[2]! * inv];
}

function vec3Sub(a: SiglusVec3, b: SiglusVec3): SiglusVec3 {
  return [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
}

function vec3Cross(a: SiglusVec3, b: SiglusVec3): SiglusVec3 {
  return [
    a[1]! * b[2]! - a[2]! * b[1]!,
    a[2]! * b[0]! - a[0]! * b[2]!,
    a[0]! * b[1]! - a[1]! * b[0]!,
  ];
}

function vec3Dot(a: SiglusVec3, b: SiglusVec3): number {
  return a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
}

/**
 * D3DXMatrixLookAtLH (body 0x403888): zaxis = normalize(at − eye),
 * xaxis = normalize(cross(up, zaxis)), yaxis = cross(zaxis, xaxis);
 * rows are the axes transposed with translation −dot(axis, eye).
 * The world setup calls it as (view, eye, at, up) at 0x621271.
 */
export function siglusLookAtLHMatrix(eye: SiglusVec3, at: SiglusVec3, up: SiglusVec3): SiglusMat4 {
  assertVec3(eye, 'camera eye');
  assertVec3(at, 'camera target');
  assertVec3(up, 'camera up');
  const zaxis = siglusVec3Normalize(vec3Sub(at, eye));
  const xaxis = siglusVec3Normalize(vec3Cross(up, zaxis));
  const yaxis = vec3Cross(zaxis, xaxis);
  return [
    xaxis[0]!,
    yaxis[0]!,
    zaxis[0]!,
    0,
    xaxis[1]!,
    yaxis[1]!,
    zaxis[1]!,
    0,
    xaxis[2]!,
    yaxis[2]!,
    zaxis[2]!,
    0,
    -vec3Dot(xaxis, eye),
    -vec3Dot(yaxis, eye),
    -vec3Dot(zaxis, eye),
    1,
  ];
}

/**
 * D3DXMatrixPerspectiveFovLH (body 0x4039e0): yScale =
 * cos(fov/2)/sin(fov/2) via fsincos (0x403a09), _11 = yScale/aspect
 * (0x403a1d), _22 = yScale (0x403a33), _33 = zf/(zf−zn) (0x403a53),
 * _34 = 1 (0x403a58), _43 = −zn·zf/(zf−zn) (0x403a65).
 */
export function siglusPerspectiveFovLHMatrix(
  fovYRadians: number,
  aspect: number,
  zn: number,
  zf: number,
): SiglusMat4 {
  assertFiniteNumber(fovYRadians, 'field of view');
  assertFiniteNumber(aspect, 'aspect');
  assertFiniteNumber(zn, 'near plane');
  assertFiniteNumber(zf, 'far plane');
  if (aspect === 0) throw new RangeError('Siglus perspective aspect must be non-zero');
  const half = fovYRadians * SIGLUS_TRANSFORM_CONSTANTS.half;
  const yScale = Math.cos(half) / Math.sin(half);
  const zScale = zf / (zf - zn);
  return [yScale / aspect, 0, 0, 0, 0, yScale, 0, 0, 0, 0, zScale, 1, 0, 0, -zn * zScale, 0];
}

/**
 * D3DXMatrixPerspectiveOffCenterLH (body 0x403a76): _11 =
 * 2·zn/(r−l) (0x403aa3), _22 = 2·zn/(t−b) (0x403ac0),
 * _31 = (l+r)/(l−r) (0x403ad9), _32 = (t+b)/(b−t) (0x403ae6),
 * _33 = zf/(zf−zn) (0x403af6), _34 = 1 (0x403afb),
 * _43 = −zn·zf/(zf−zn) (0x403b0d). This is the world projection the
 * native camera setup builds at 0x6212e2 (custom) and 0x621494
 * (default).
 */
export function siglusPerspectiveOffCenterLHMatrix(
  left: number,
  right: number,
  bottom: number,
  top: number,
  zn: number,
  zf: number,
): SiglusMat4 {
  for (const [value, name] of [
    [left, 'left'],
    [right, 'right'],
    [bottom, 'bottom'],
    [top, 'top'],
    [zn, 'near plane'],
    [zf, 'far plane'],
  ] as const) {
    assertFiniteNumber(value, name);
  }
  if (right === left) throw new RangeError('Siglus off-center frustum needs right ≠ left');
  if (top === bottom) throw new RangeError('Siglus off-center frustum needs top ≠ bottom');
  const zScale = zf / (zf - zn);
  return [
    (SIGLUS_TRANSFORM_CONSTANTS.two * zn) / (right - left),
    0,
    0,
    0,
    0,
    (SIGLUS_TRANSFORM_CONSTANTS.two * zn) / (top - bottom),
    0,
    0,
    (left + right) / (left - right),
    (top + bottom) / (bottom - top),
    zScale,
    1,
    0,
    0,
    -zn * zScale,
    0,
  ];
}

/** Graphic frame geometry (G00 frame fields used by placement). */
export interface SiglusTransformFrame {
  readonly x?: number;
  readonly y?: number;
  readonly centerX?: number;
  readonly centerY?: number;
  readonly width?: number;
  readonly height?: number;
}

/**
 * Evaluated object transform inputs, in native domains: positions and
 * centres are integer game units (already including any rep sums the
 * caller folded in), scales are permille (1000 = identity), rotations
 * are tenths of a degree. `positionOffsets` are the raw rep channels;
 * when present their sums are added to x/y/z exactly like the float
 * `addss` loops in the compose tick (0x5fe922/0x5fe9d0/0x5fea90), and
 * `computeObjectPlacement` (mwnd.ts, sprite copy 0x638800) derives
 * the placed top-left and the local pivot.
 */
export interface SiglusObjectTransformSpec {
  readonly x?: number;
  readonly y?: number;
  readonly z?: number;
  readonly positionOffsets?: {
    readonly x?: readonly number[];
    readonly y?: readonly number[];
    readonly z?: readonly number[];
  };
  readonly scale?: readonly [number, number];
  readonly scaleZ?: number;
  readonly rotateX?: number;
  readonly rotateY?: number;
  readonly rotateZ?: number;
  readonly center?: readonly [number, number];
  readonly centerZ?: number;
  readonly centerRep?: readonly [number, number];
  readonly centerRepZ?: number;
  readonly frame?: SiglusTransformFrame;
  /** Explicit placed top-left override (e.g. frame-clock GAN offset). */
  readonly placed?: readonly [number, number, number];
  /** Explicit local pivot override (frame centre + centre + centreRep). */
  readonly pivotLocal?: SiglusVec3;
  readonly width?: number;
  readonly height?: number;
}

/** Resolved placement/pivot pair for one object (stage space). */
export interface SiglusObjectPlacement3 {
  readonly placed: SiglusVec3;
  readonly pivotLocal: SiglusVec3;
  readonly stagePivot: SiglusVec3;
  readonly width: number;
  readonly height: number;
}

function finiteOr(value: number | undefined, fallback: number, name: string): number {
  const resolved = value ?? fallback;
  assertFiniteNumber(resolved, name);
  return resolved;
}

/**
 * Resolve placed position and pivot for a spec. X/Y follow
 * `computeObjectPlacement` (mwnd.ts): placed = pos + Σrep +
 * frame.xy − frame.centre − centre, pivotLocal = frame.centre +
 * centre + centreRep (centreRep shifts only the pivot, per the
 * sprite copy at 0x638824..0x638879 where centreRep is added to both
 * pos and pivot so the stage pivot moves but the relative offset
 * does not). Z is the symmetric triple with no frame term:
 * placedZ = z + Σz_rep − centreZ, pivotZ = centreZ + centreRepZ
 * (sprite copy adds the third components at 0x638842/0x638874 in the
 * same pattern, and the compose tick sums z_rep at 0x5fea90).
 */
export function siglusObjectPlacement(spec: SiglusObjectTransformSpec): SiglusObjectPlacement3 {
  const frame = spec.frame;
  const width = finiteOr(spec.width ?? frame?.width, 0, 'width');
  const height = finiteOr(spec.height ?? frame?.height, 0, 'height');
  if (spec.placed && spec.pivotLocal) {
    assertVec3(spec.placed, 'placed position');
    assertVec3(spec.pivotLocal, 'local pivot');
    return {
      placed: spec.placed,
      pivotLocal: spec.pivotLocal,
      stagePivot: [
        spec.placed[0]! + spec.pivotLocal[0]!,
        spec.placed[1]! + spec.pivotLocal[1]!,
        spec.placed[2]! + spec.pivotLocal[2]!,
      ],
      width,
      height,
    };
  }
  const placement = computeObjectPlacement(
    {
      x: finiteOr(spec.x, 0, 'x'),
      y: finiteOr(spec.y, 0, 'y'),
      center: spec.center,
      centerRep: spec.centerRep,
      positionOffsets: {x: spec.positionOffsets?.x, y: spec.positionOffsets?.y},
    },
    frame
      ? {
          x: finiteOr(frame.x, 0, 'frame x'),
          y: finiteOr(frame.y, 0, 'frame y'),
          centerX: finiteOr(frame.centerX, 0, 'frame centerX'),
          centerY: finiteOr(frame.centerY, 0, 'frame centerY'),
        }
      : undefined,
  );
  const repZ = (spec.positionOffsets?.z ?? []).reduce((sum, v) => sum + v, 0);
  const centerZ = finiteOr(spec.centerZ, 0, 'centerZ');
  const centerRepZ = finiteOr(spec.centerRepZ, 0, 'centerRepZ');
  const placed: SiglusVec3 = [
    finiteOr(spec.placed?.[0], placement.placedX, 'placed x'),
    finiteOr(spec.placed?.[1], placement.placedY, 'placed y'),
    finiteOr(spec.placed?.[2], finiteOr(spec.z, 0, 'z') + repZ - centerZ, 'placed z'),
  ];
  const pivotLocal: SiglusVec3 = spec.pivotLocal ?? [
    finiteOr(spec.pivotLocal?.[0], placement.pivotX, 'pivot x'),
    finiteOr(spec.pivotLocal?.[1], placement.pivotY, 'pivot y'),
    centerZ + centerRepZ,
  ];
  return {
    placed,
    pivotLocal,
    stagePivot: [
      placed[0]! + pivotLocal[0]!,
      placed[1]! + pivotLocal[1]!,
      placed[2]! + pivotLocal[2]!,
    ],
    width,
    height,
  };
}

/**
 * Local (sprite → world) matrix for one object:
 * `T(−pivotLocal) · S(sx, sy, sz) · RyawPitchRoll · T(stagePivot)`.
 * Row vectors therefore scale about the pivot first, then rotate
 * (roll → pitch → yaw), then translate to the stage pivot — the
 * order of the native builder at 0x70fd5d (Scaling 0x70fe27,
 * RotationYawPitchRoll 0x70fe64, Translation 0x70fea1) applied to
 * pivot-relative points as in the helper at 0x703e30. Scales use the
 * full record triple including scaleZ (0x70fd93); the point helper
 * hardcodes sz = 1.0 (0x703ea4) because it only transforms flat
 * 2D points. Rotations are tenths converted with the float32 chain
 * of 0x5fe745 (pitch = rotateX, yaw = rotateY, roll = rotateZ).
 */
export function siglusObjectLocalMatrix(spec: SiglusObjectTransformSpec): SiglusMat4 {
  const {placed, pivotLocal, stagePivot} = siglusObjectPlacement(spec);
  const scale = spec.scale ?? [1000, 1000];
  assertFiniteNumber(scale[0]!, 'scale x');
  assertFiniteNumber(scale[1]!, 'scale y');
  const scaling = siglusScalingMatrix(
    siglusScalePermilleToFloat(scale[0]!),
    siglusScalePermilleToFloat(scale[1]!),
    siglusScalePermilleToFloat(finiteOr(spec.scaleZ, 1000, 'scaleZ')),
  );
  const rotation = siglusRotationYawPitchRollMatrix(
    siglusRotateTenthsToRad(finiteOr(spec.rotateY, 0, 'rotateY')),
    siglusRotateTenthsToRad(finiteOr(spec.rotateX, 0, 'rotateX')),
    siglusRotateTenthsToRad(finiteOr(spec.rotateZ, 0, 'rotateZ')),
  );
  const toPivot = siglusTranslationMatrix(-pivotLocal[0]!, -pivotLocal[1]!, -pivotLocal[2]!);
  const toStage = siglusTranslationMatrix(stagePivot[0]!, stagePivot[1]!, stagePivot[2]!);
  return siglusMat4Multiply(
    siglusMat4Multiply(siglusMat4Multiply(toPivot, scaling), rotation),
    toStage,
  );
}

/**
 * Transform spec from an evaluated frame-clock quad. The quad's
 * x/y/z already include position/offset events, rep sums and the
 * parent origin (frame-clock.ts), so no rep channels are re-added;
 * `placedX/placedY` (which include the GAN frame offset) are reused
 * when present. Pass the graphic `frame` for the exact pivot.
 */
export function siglusObjectTransformSpecFromQuad(
  quad: SiglusRenderQuad,
  options: {readonly frame?: SiglusTransformFrame; readonly slotId?: number} = {},
): SiglusObjectTransformSpec {
  const frame = options.frame;
  const placed =
    quad.placedX !== undefined && quad.placedY !== undefined
      ? ([quad.placedX, quad.placedY, quad.z - (quad.centerZ ?? 0)] as const)
      : undefined;
  return {
    x: quad.x,
    y: quad.y,
    z: quad.z,
    ...(placed ? {placed} : {}),
    scale: quad.scale,
    scaleZ: quad.scaleZ,
    rotateX: quad.rotateX,
    rotateY: quad.rotateY,
    rotateZ: quad.rotateZ,
    center: quad.center,
    centerZ: quad.centerZ,
    centerRep: quad.centerRep,
    centerRepZ: quad.centerRepZ,
    ...(frame ? {frame} : {}),
    width: quad.width ?? frame?.width ?? 0,
    height: quad.height ?? frame?.height ?? 0,
  };
}

/**
 * Transform spec from a live DrawObject at a frozen timestamp.
 * Delegates event evaluation (positionEvents, offsetEvents,
 * intEvents, horizontal motion, movement, pattern/GAN) to the
 * frame-clock evaluator so the matrix at `now` uses exactly the
 * same currents the DOM/WebGL snapshots carry; no wall clock is read
 * beyond the caller's timestamp.
 */
export function siglusObjectTransformSpecFromDrawObject(
  object: DrawObject,
  now: number,
  options: {readonly width?: number; readonly height?: number; readonly slotId?: number} = {},
): SiglusObjectTransformSpec {
  if (!Number.isFinite(now)) throw new TypeError('Siglus transform timestamp must be finite');
  const quad = evaluateSiglusObjectFrame(object, now, {
    ...(options.width !== undefined ? {width: options.width} : {}),
    ...(options.height !== undefined ? {height: options.height} : {}),
    ...(options.slotId !== undefined ? {slotId: options.slotId} : {}),
  });
  const frameGraphic = quad.pattern >= 0 ? object.frames[quad.pattern] : undefined;
  return siglusObjectTransformSpecFromQuad(quad, {
    ...(frameGraphic
      ? {
          frame: {
            x: frameGraphic.x,
            y: frameGraphic.y,
            centerX: frameGraphic.centerX,
            centerY: frameGraphic.centerY,
            width: frameGraphic.width,
            height: frameGraphic.height,
          },
        }
      : {}),
  });
}

/** Destination clip edges carried by a compose record (stage space). */
export interface SiglusTransformRecordClip {
  readonly enabled: boolean;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * Native record-compose values (snapshot float domain, radians).
 * `pos`/`pivot` are stage-space points, `scale` unit floats,
 * `rotate` radians about (X, Y, Z). In the B domain (compose leaf
 * 0x638350) `pivot` is the centreRep triple; in the A domain
 * (0x637ef0) it is centre + centreRep. `transparency` and `clip`
 * are optional so plain geometric records stay unchanged; when
 * both sides carry them, composition folds them trunc-by-255 and
 * by intersection respectively (0x638575 / 0x638517).
 */
export interface SiglusTransformRecordValues {
  readonly pos: SiglusVec3;
  readonly pivot: SiglusVec3;
  readonly scale: SiglusVec3;
  readonly rotate: SiglusVec3;
  readonly transparency?: number;
  readonly clip?: SiglusTransformRecordClip;
  /** Record tonecurveNo (+0x84; -1 means unset, adopts overlay at 0x638308). */
  readonly toneCurveNo?: number;
  /** Record tonecurve flag byte (+0x88, copied with toneCurveNo at 0x63831d). */
  readonly toneCurveFlag?: number;
  /** Record blend dword (+0x98; 0/NORMAL adopts overlay at 0x638329). */
  readonly blend?: number;
}

/**
 * Parent→child record inheritance (compose leaves 0x637ef0 and
 * 0x638350, identical formulas): the child position is scaled about
 * the parent pivot, rotated by the parent Z rotation, then offset
 * by the parent position; child scales multiply component-wise and
 * child rotations add component-wise; the child pivot is unchanged.
 * When both records carry transparency/clip they fold too
 * (trunc-by-255 at 0x638575, clip intersection at 0x638517 with the
 * disabled-child copies-parent-edges rule at 0x638556). Returns a
 * fresh record; inputs are not mutated.
 */
export function siglusComposeTransformRecord(
  parent: SiglusTransformRecordValues,
  child: SiglusTransformRecordValues,
): SiglusTransformRecordValues {
  assertVec3(parent.pos, 'parent position');
  assertVec3(parent.pivot, 'parent pivot');
  assertVec3(parent.scale, 'parent scale');
  assertVec3(parent.rotate, 'parent rotation');
  assertVec3(child.pos, 'child position');
  assertVec3(child.pivot, 'child pivot');
  assertVec3(child.scale, 'child scale');
  assertVec3(child.rotate, 'child rotation');
  const scaled: SiglusVec3 = [
    parent.pivot[0]! + (child.pos[0]! - parent.pivot[0]!) * parent.scale[0]!,
    parent.pivot[1]! + (child.pos[1]! - parent.pivot[1]!) * parent.scale[1]!,
    parent.pivot[2]! + (child.pos[2]! - parent.pivot[2]!) * parent.scale[2]!,
  ];
  const cos = Math.cos(parent.rotate[2]!);
  const sin = Math.sin(parent.rotate[2]!);
  const dx = scaled[0]! - parent.pivot[0]!;
  const dy = scaled[1]! - parent.pivot[1]!;
  const transparency =
    parent.transparency !== undefined && child.transparency !== undefined
      ? Math.trunc(Math.imul(child.transparency | 0, parent.transparency | 0) / 255)
      : child.transparency;
  let clip = child.clip;
  if (parent.clip?.enabled) {
    clip = child.clip?.enabled
      ? {
          enabled: true,
          left: Math.max(parent.clip.left, child.clip.left),
          top: Math.max(parent.clip.top, child.clip.top),
          right: Math.min(parent.clip.right, child.clip.right),
          bottom: Math.min(parent.clip.bottom, child.clip.bottom),
        }
      : {...parent.clip};
  }
  // Compose tail 0x638308..0x63833e (record A 0x637ef0 and B 0x638350
  // share it): the child adopts the parent's tonecurveNo (+0x84) and
  // +0x88 byte only while its own dword is -1 (unset), and adopts the
  // parent's blend dword (+0x98) only while its own is 0 (NORMAL).
  let toneCurveNo = child.toneCurveNo;
  let toneCurveFlag = child.toneCurveFlag;
  if (
    (child.toneCurveNo === undefined || child.toneCurveNo === -1) &&
    parent.toneCurveNo !== undefined
  ) {
    toneCurveNo = parent.toneCurveNo;
    if (parent.toneCurveFlag !== undefined) toneCurveFlag = parent.toneCurveFlag;
  }
  const childBlend = child.blend ?? 0;
  const blend = childBlend === 0 && parent.blend !== undefined ? parent.blend : child.blend;
  return {
    pos: [
      parent.pivot[0]! + cos * dx - sin * dy + parent.pos[0]!,
      parent.pivot[1]! + sin * dx + cos * dy + parent.pos[1]!,
      scaled[2]! + parent.pos[2]!,
    ],
    pivot: [child.pivot[0], child.pivot[1], child.pivot[2]],
    scale: [
      child.scale[0]! * parent.scale[0]!,
      child.scale[1]! * parent.scale[1]!,
      child.scale[2]! * parent.scale[2]!,
    ],
    rotate: [
      child.rotate[0]! + parent.rotate[0]!,
      child.rotate[1]! + parent.rotate[1]!,
      child.rotate[2]! + parent.rotate[2]!,
    ],
    ...(transparency !== undefined ? {transparency} : {}),
    ...(clip !== undefined ? {clip} : {}),
    ...(toneCurveNo !== undefined ? {toneCurveNo} : {}),
    ...(toneCurveFlag !== undefined ? {toneCurveFlag} : {}),
    ...(blend !== undefined ? {blend} : {}),
  };
}

/**
 * Snapshot-record B values for one transform spec, mirroring the
 * compose-tick stores at 0x5fe5b0: position floats with every rep
 * channel summed (+0x12f4, addss loops at 0x5fe922/0x5fe9d0/
 * 0x5fea90), pivot = centreRep triple (+0x130c), scale permille
 * /1000.0 (`divss` at 0x5fe6f8), rotations tenths /10.0 then
 * deg2rad (0x5fe745). An explicit `placed` override is honoured
 * for x/y/z exactly like `siglusObjectPlacement`.
 */
export function siglusTransformRecordFromSpec(
  spec: SiglusObjectTransformSpec,
  transparency?: number,
): SiglusTransformRecordValues {
  const repSum = (values: readonly number[] | undefined): number =>
    (values ?? []).reduce((sum, value) => sum + value, 0);
  const scale = spec.scale ?? [1000, 1000];
  assertFiniteNumber(scale[0]!, 'scale x');
  assertFiniteNumber(scale[1]!, 'scale y');
  if (transparency !== undefined) assertFiniteNumber(transparency, 'transparency');
  return {
    pos: [
      finiteOr(
        spec.placed?.[0],
        finiteOr(spec.x, 0, 'x') + repSum(spec.positionOffsets?.x),
        'pos x',
      ),
      finiteOr(
        spec.placed?.[1],
        finiteOr(spec.y, 0, 'y') + repSum(spec.positionOffsets?.y),
        'pos y',
      ),
      finiteOr(
        spec.placed?.[2],
        finiteOr(spec.z, 0, 'z') + repSum(spec.positionOffsets?.z),
        'pos z',
      ),
    ],
    pivot: [
      finiteOr(spec.centerRep?.[0], 0, 'centerRep x'),
      finiteOr(spec.centerRep?.[1], 0, 'centerRep y'),
      finiteOr(spec.centerRepZ, 0, 'centerRepZ'),
    ],
    scale: [
      siglusScalePermilleToFloat(scale[0]!),
      siglusScalePermilleToFloat(scale[1]!),
      siglusScalePermilleToFloat(finiteOr(spec.scaleZ, 1000, 'scaleZ')),
    ],
    rotate: [
      siglusRotateTenthsToRad(finiteOr(spec.rotateX, 0, 'rotateX')),
      siglusRotateTenthsToRad(finiteOr(spec.rotateY, 0, 'rotateY')),
      siglusRotateTenthsToRad(finiteOr(spec.rotateZ, 0, 'rotateZ')),
    ],
    ...(transparency !== undefined ? {transparency} : {}),
  };
}

/**
 * Fold a root→leaf chain of B-domain records level by level
 * (grandparent → parent → child), each step the compose-B leaf at
 * 0x638350 as called from draw preparation at 0x5fc875. The result
 * is the leaf record with every ancestor's position fold, scale
 * product, rotation sum, transparency product and clip
 * intersection applied. A single-record chain returns a fresh copy.
 */
export function siglusFoldTransformRecordChain(
  records: readonly SiglusTransformRecordValues[],
): SiglusTransformRecordValues {
  if (!records?.length) {
    throw new TypeError('Siglus transform chain needs at least one record');
  }
  const [first, ...rest] = records;
  let folded: SiglusTransformRecordValues = {
    pos: [first!.pos[0]!, first!.pos[1]!, first!.pos[2]!],
    pivot: [first!.pivot[0]!, first!.pivot[1]!, first!.pivot[2]!],
    scale: [first!.scale[0]!, first!.scale[1]!, first!.scale[2]!],
    rotate: [first!.rotate[0]!, first!.rotate[1]!, first!.rotate[2]!],
    ...(first!.transparency !== undefined ? {transparency: first!.transparency} : {}),
    ...(first!.clip !== undefined ? {clip: {...first!.clip}} : {}),
    ...(first!.toneCurveNo !== undefined ? {toneCurveNo: first!.toneCurveNo} : {}),
    ...(first!.toneCurveFlag !== undefined ? {toneCurveFlag: first!.toneCurveFlag} : {}),
    ...(first!.blend !== undefined ? {blend: first!.blend} : {}),
  };
  for (const record of rest) folded = siglusComposeTransformRecord(folded, record);
  return folded;
}

/**
 * Folded leaf spec for a root→leaf spec chain: the leaf's own
 * centre/centreRep/frame/size fields with `x/y/z` replaced by the
 * chain-folded B position, `scale`/`scaleZ` by the permille totals
 * and rotations by the tenth totals (inverse of the tick's f32
 * conversions, so values round-trip within float32 tolerance).
 * Rep offsets and placed/pivot overrides are dropped because the
 * folded position already includes them; feed the result to
 * `siglusObjectLocalMatrix` for the composed stage matrix.
 */
export function siglusFoldedTransformSpecFromChain(
  specs: readonly SiglusObjectTransformSpec[],
): SiglusObjectTransformSpec {
  if (!specs?.length) {
    throw new TypeError('Siglus transform chain needs at least one spec');
  }
  const folded = siglusFoldTransformRecordChain(
    specs.map((spec) => siglusTransformRecordFromSpec(spec)),
  );
  const leaf = specs[specs.length - 1]!;
  const toTenths = (radians: number): number =>
    (radians / SIGLUS_TRANSFORM_CONSTANTS.deg2RadF32) * SIGLUS_TRANSFORM_CONSTANTS.tenthsDivisor;
  return {
    x: folded.pos[0]!,
    y: folded.pos[1]!,
    z: folded.pos[2]!,
    scale: [folded.scale[0]! * 1000, folded.scale[1]! * 1000],
    scaleZ: folded.scale[2]! * 1000,
    rotateX: toTenths(folded.rotate[0]!),
    rotateY: toTenths(folded.rotate[1]!),
    rotateZ: toTenths(folded.rotate[2]!),
    ...(leaf.center !== undefined ? {center: leaf.center} : {}),
    ...(leaf.centerZ !== undefined ? {centerZ: leaf.centerZ} : {}),
    ...(leaf.centerRep !== undefined ? {centerRep: leaf.centerRep} : {}),
    ...(leaf.centerRepZ !== undefined ? {centerRepZ: leaf.centerRepZ} : {}),
    ...(leaf.frame !== undefined ? {frame: leaf.frame} : {}),
    ...(leaf.width !== undefined ? {width: leaf.width} : {}),
    ...(leaf.height !== undefined ? {height: leaf.height} : {}),
  };
}

/**
 * World camera description. `custom` is the native mode-1 branch
 * (eye/target/up channel currents, setup at 0x621271);
 * `default` is every other mode (anchor-derived eye at −height/2/tan
 * on Z with up (0,−1,0), setup at 0x6213b6). `viewAngleTenths` is the
 * world view-angle property (extra234, default 450).
 */
export type SiglusWorldCameraSpec =
  | {
      readonly kind: 'custom';
      readonly eye: SiglusVec3;
      readonly target: SiglusVec3;
      readonly up: SiglusVec3;
      readonly viewAngleTenths: number;
    }
  | {
      readonly kind: 'default';
      readonly anchor: readonly [number, number];
      readonly viewAngleTenths: number;
    };

/**
 * Build a camera spec from evaluated world channel values:
 * values[0..2] eye, values[3..5] target, values[6..8] up (world
 * dispatcher 0x56e560 props 0..8). `custom` is the mode flag
 * (world prop 28, stored in flags[0] by mwnd-commands.ts).
 */
export function siglusWorldCameraFromValues(
  values: readonly number[],
  viewAngleTenths: number,
  custom: boolean,
  anchor: readonly [number, number] = [0, 0],
): SiglusWorldCameraSpec {
  if (values.length < 9 || !values.slice(0, 9).every((v) => Number.isFinite(v))) {
    throw new TypeError('Siglus world camera needs 9 finite channel values');
  }
  assertFiniteNumber(viewAngleTenths, 'view angle');
  assertVec3([anchor[0]!, anchor[1]!, 0], 'camera anchor');
  if (custom) {
    return {
      kind: 'custom',
      eye: [values[0]!, values[1]!, values[2]!],
      target: [values[3]!, values[4]!, values[5]!],
      up: [values[6]!, values[7]!, values[8]!],
      viewAngleTenths,
    };
  }
  return {kind: 'default', anchor, viewAngleTenths};
}

function cameraTanHalf(viewAngleTenths: number): number {
  // Native chain (0x621276): fovRad · 0.5f (`mulss` [0xa86b94]) then tanf.
  const fovRad = siglusRotateTenthsToRad(viewAngleTenths);
  const half = Math.fround(fovRad * SIGLUS_TRANSFORM_CONSTANTS.half);
  const tanHalf = Math.tan(half);
  if (!Number.isFinite(tanHalf) || tanHalf === 0) {
    throw new RangeError('Siglus world view angle must produce a non-zero tangent half-angle');
  }
  return tanHalf;
}

function truncHalf(value: number): number {
  // Native int32 halving at 0x621338/0x6213ea: (v − sign(v)) sar 1.
  return Math.trunc(value / 2);
}

/** View matrix for a world camera (LookAtLH, 0x403888). */
export function siglusWorldViewMatrix(camera: SiglusWorldCameraSpec, height: number): SiglusMat4 {
  assertFiniteNumber(height, 'viewport height');
  if (camera.kind === 'custom') {
    return siglusLookAtLHMatrix(camera.eye, camera.target, camera.up);
  }
  const tanHalf = cameraTanHalf(camera.viewAngleTenths);
  const [anchorX, anchorY] = camera.anchor;
  assertFiniteNumber(anchorX, 'camera anchor x');
  assertFiniteNumber(anchorY, 'camera anchor y');
  const eyeZ = -truncHalf(height) / tanHalf;
  return siglusLookAtLHMatrix([anchorX, anchorY, eyeZ], [anchorX, anchorY, 0], [0, -1, 0]);
}

/**
 * Projection matrix for a world camera (PerspectiveOffCenterLH,
 * 0x403a76, zn = 1, zf = 10000). Custom branch frustum:
 * l/r = ∓aspect·tanHalf, b/t = ∓tanHalf (0x6212b4..0x6212dc).
 * Default branch: nx = anchorX/trunc(width/2),
 * ny = anchorY/trunc(height/2), k = tanHalf·10000/9999,
 * l = nx·aspect·k, r = −(2−nx)·aspect·k, b = (ny−2)·k, t = ny·k
 * (0x62141c..0x62148e). Aspect is the float32 width/height quotient
 * (cvtdq2ps + divss at 0x6212ba).
 */
export function siglusWorldProjectionMatrix(
  camera: SiglusWorldCameraSpec,
  width: number,
  height: number,
): SiglusMat4 {
  assertFiniteNumber(width, 'viewport width');
  assertFiniteNumber(height, 'viewport height');
  if (width === 0 || height === 0) {
    throw new RangeError('Siglus world projection needs a non-zero viewport');
  }
  const tanHalf = cameraTanHalf(camera.viewAngleTenths);
  const aspect = Math.fround(Math.fround(width) / Math.fround(height));
  const {near, far, farMinusNear} = SIGLUS_TRANSFORM_CONSTANTS;
  if (camera.kind === 'custom') {
    return siglusPerspectiveOffCenterLHMatrix(
      -(aspect * tanHalf),
      aspect * tanHalf,
      -tanHalf,
      tanHalf,
      near,
      far,
    );
  }
  const [anchorX, anchorY] = camera.anchor;
  assertFiniteNumber(anchorX, 'camera anchor x');
  assertFiniteNumber(anchorY, 'camera anchor y');
  const halfW = truncHalf(width);
  const halfH = truncHalf(height);
  if (halfW === 0 || halfH === 0) {
    throw new RangeError('Siglus default camera needs a viewport of at least 2×2');
  }
  const nx = Math.fround(Math.fround(anchorX) / Math.fround(halfW));
  const ny = Math.fround(Math.fround(anchorY) / Math.fround(halfH));
  // Native per-component order: ((v · 10000) / 9999) · tanHalf.
  const scaled = (v: number) => ((v * far) / farMinusNear) * tanHalf;
  return siglusPerspectiveOffCenterLHMatrix(
    scaled(nx * aspect),
    scaled(-(2 - nx) * aspect),
    scaled(ny - 2),
    scaled(ny),
    near,
    far,
  );
}

/** View × Projection for a world camera at a viewport size. */
export function siglusWorldViewProjectionMatrix(
  camera: SiglusWorldCameraSpec,
  width: number,
  height: number,
): SiglusMat4 {
  return siglusMat4Multiply(
    siglusWorldViewMatrix(camera, height),
    siglusWorldProjectionMatrix(camera, width, height),
  );
}

/**
 * Full MVP (row-major) for one object: `Local · View · Projection`,
 * matching the device upload at 0x70fec9..0x70feec where the world
 * matrix and ViewProj are set separately. Upload with
 * `siglusMat4ToWebGlColumnMajor` for the shaders.ts `uMvp`.
 */
export function siglusObjectMvpMatrix(
  spec: SiglusObjectTransformSpec,
  camera: SiglusWorldCameraSpec,
  width: number,
  height: number,
): SiglusMat4 {
  return siglusMat4Multiply(
    siglusObjectLocalMatrix(spec),
    siglusWorldViewProjectionMatrix(camera, width, height),
  );
}

/** Viewport size in pixels for screen-space mapping. */
export interface SiglusViewportSize {
  readonly width: number;
  readonly height: number;
}

function assertViewport(viewport: SiglusViewportSize): void {
  assertFiniteNumber(viewport.width, 'viewport width');
  assertFiniteNumber(viewport.height, 'viewport height');
  if (viewport.width === 0 || viewport.height === 0) {
    throw new RangeError('Siglus screen mapping needs a non-zero viewport');
  }
}

/** Project a homogeneous point to screen pixels (D3D viewport). */
export function siglusProjectToScreen(
  clip: SiglusVec4,
  viewport: SiglusViewportSize,
): {
  readonly x: number;
  readonly y: number;
  readonly ndcX: number;
  readonly ndcY: number;
  readonly ndcZ: number;
} | null {
  assertViewport(viewport);
  if (!clip.every((n) => Number.isFinite(n))) {
    throw new TypeError('Siglus clip point must be finite');
  }
  // D3D9/D3DX perspective clipping requires w > 0; w == 0 is at
  // infinity and w < 0 is behind the eye. Projecting those would mirror
  // the point onto the screen and draw 3D-tilted/near-plane quads on
  // the wrong side, so reject both (null entry).
  if (!(clip[3] > 0)) return null;
  const ndcX = clip[0]! / clip[3]!;
  const ndcY = clip[1]! / clip[3]!;
  const ndcZ = clip[2]! / clip[3]!;
  return {
    x: ((ndcX + 1) / 2) * viewport.width,
    // D3D NDC Y points up; screen pixels point down.
    y: ((1 - ndcY) / 2) * viewport.height,
    ndcX,
    ndcY,
    ndcZ,
  };
}

/** Screen-space corners (TL, TR, BR, BL) of a sprite, or null entries when behind/on the eye plane (w <= 0). */
export function siglusSpriteScreenCorners(
  spec: SiglusObjectTransformSpec,
  camera: SiglusWorldCameraSpec,
  viewport: SiglusViewportSize,
): readonly ({readonly x: number; readonly y: number} | null)[] {
  assertViewport(viewport);
  const {width, height} = siglusObjectPlacement(spec);
  const mvp = siglusObjectMvpMatrix(spec, camera, viewport.width, viewport.height);
  const local: readonly SiglusVec3[] = [
    [0, 0, 0],
    [width, 0, 0],
    [width, height, 0],
    [0, height, 0],
  ];
  return local.map((p) => {
    const projected = siglusProjectToScreen(siglusMat4TransformPoint(mvp, p), viewport);
    return projected ? {x: projected.x, y: projected.y} : null;
  });
}

/**
 * Exact inverse mapping: screen pixel → sprite-local coordinates.
 * Unprojects the pixel through the inverse ViewProj at clip z = 0
 * and z = 1 (D3D clip depth range) to a world ray, intersects the
 * sprite plane (local z = 0 under the local matrix), then maps the
 * hit point through the inverse local matrix. Returns null when the
 * ray is parallel to the plane or a matrix is singular. The result
 * is exact for both perspective and off-centre perspective cameras
 * at any depth, unlike a bounding-box approximation.
 */
export function siglusScreenToSpriteLocal(
  screenX: number,
  screenY: number,
  spec: SiglusObjectTransformSpec,
  camera: SiglusWorldCameraSpec,
  viewport: SiglusViewportSize,
): {readonly x: number; readonly y: number; readonly z: number; readonly inside: boolean} | null {
  assertFiniteNumber(screenX, 'screen x');
  assertFiniteNumber(screenY, 'screen y');
  assertViewport(viewport);
  const localMatrix = siglusObjectLocalMatrix(spec);
  const inverseLocal = siglusMat4Invert(localMatrix);
  const viewProj = siglusWorldViewProjectionMatrix(camera, viewport.width, viewport.height);
  const inverseViewProj = siglusMat4Invert(viewProj);
  if (!inverseLocal || !inverseViewProj) return null;
  const ndcX = (screenX / viewport.width) * 2 - 1;
  const ndcY = 1 - (screenY / viewport.height) * 2;
  const unproject = (ndcZ: number): SiglusVec3 | null => {
    const p = siglusMat4TransformVec4(inverseViewProj, [ndcX, ndcY, ndcZ, 1]);
    if (p[3] === 0 || !p.every((n) => Number.isFinite(n))) return null;
    return [p[0]! / p[3]!, p[1]! / p[3]!, p[2]! / p[3]!];
  };
  const rayOrigin = unproject(0);
  const rayEnd = unproject(1);
  if (!rayOrigin || !rayEnd) return null;
  const dir: SiglusVec3 = [
    rayEnd[0]! - rayOrigin[0]!,
    rayEnd[1]! - rayOrigin[1]!,
    rayEnd[2]! - rayOrigin[2]!,
  ];
  // Sprite plane: normal is the local Z axis in world space. For row
  // vectors the local basis vectors map to the ROWS of the matrix, so
  // the normal is the third row; a point on the plane is the
  // translation row (elements 12/13/14).
  const normal: SiglusVec3 = [localMatrix[8]!, localMatrix[9]!, localMatrix[10]!];
  const planePoint: SiglusVec3 = [localMatrix[12]!, localMatrix[13]!, localMatrix[14]!];
  const denominator = vec3Dot(dir, normal);
  if (denominator === 0 || !Number.isFinite(denominator)) return null;
  const t = vec3Dot(vec3Sub(planePoint, rayOrigin), normal) / denominator;
  if (!Number.isFinite(t)) return null;
  const world: SiglusVec3 = [
    rayOrigin[0]! + dir[0]! * t,
    rayOrigin[1]! + dir[1]! * t,
    rayOrigin[2]! + dir[2]! * t,
  ];
  const local = siglusMat4TransformVec4(inverseLocal, [world[0], world[1], world[2], 1]);
  if (local[3] === 0 || !local.every((n) => Number.isFinite(n))) return null;
  const x = local[0]! / local[3]!;
  const y = local[1]! / local[3]!;
  const z = local[2]! / local[3]!;
  const {width, height} = siglusObjectPlacement(spec);
  return {x, y, z, inside: x >= 0 && x <= width && y >= 0 && y <= height};
}

/** True when a screen pixel lands inside the sprite quad (exact inverse test). */
export function siglusHitTestSprite(
  screenX: number,
  screenY: number,
  spec: SiglusObjectTransformSpec,
  camera: SiglusWorldCameraSpec,
  viewport: SiglusViewportSize,
): boolean {
  const local = siglusScreenToSpriteLocal(screenX, screenY, spec, camera, viewport);
  return local?.inside ?? false;
}

/** One stage/child draw-order entry (slot, order, layer, z). */
export interface SiglusDrawOrderEntry {
  readonly slotId: number;
  readonly order?: number;
  readonly layer?: number;
  readonly z?: number;
}

/**
 * Native draw-order comparator (stage comparator 0x6143c0 as recorded
 * in webgl/types.ts, and `orderedObjects` in object-events.ts):
 * with childSortType 1, z descending first; then order ascending,
 * layer ascending, slot id ascending.
 */
export function siglusCompareDrawOrder(
  a: SiglusDrawOrderEntry,
  b: SiglusDrawOrderEntry,
  childSortType = 0,
): number {
  return (
    (childSortType === 1 ? (b.z ?? 0) - (a.z ?? 0) : 0) ||
    (a.order ?? 0) - (b.order ?? 0) ||
    (a.layer ?? 0) - (b.layer ?? 0) ||
    a.slotId - b.slotId
  );
}

/** Sorted copy of draw entries (input array is not mutated). */
export function siglusSortDrawEntries(
  entries: readonly SiglusDrawOrderEntry[],
  childSortType = 0,
): SiglusDrawOrderEntry[] {
  return [...entries].sort((a, b) => siglusCompareDrawOrder(a, b, childSortType));
}
