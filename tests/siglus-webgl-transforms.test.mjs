import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  SIGLUS_TRANSFORM_CONSTANTS,
  SIGLUS_TRANSFORM_VA,
  siglusCompareDrawOrder,
  siglusComposeTransformRecord,
  siglusHitTestSprite,
  siglusLookAtLHMatrix,
  siglusMat4Determinant,
  siglusMat4Identity,
  siglusMat4Invert,
  siglusMat4Multiply,
  siglusMat4ToWebGlColumnMajor,
  siglusMat4TransformPoint,
  siglusMat4TransformVec4,
  siglusMat4Transpose,
  siglusObjectLocalMatrix,
  siglusObjectMvpMatrix,
  siglusObjectPlacement,
  siglusObjectTransformSpecFromDrawObject,
  siglusObjectTransformSpecFromQuad,
  siglusPerspectiveFovLHMatrix,
  siglusPerspectiveOffCenterLHMatrix,
  siglusProjectToScreen,
  siglusRotateTenthsToRad,
  siglusRotationXMatrix,
  siglusRotationYMatrix,
  siglusRotationYawPitchRollMatrix,
  siglusRotationZMatrix,
  siglusScalePermilleToFloat,
  siglusScalingMatrix,
  siglusScreenToSpriteLocal,
  siglusSortDrawEntries,
  siglusSpriteScreenCorners,
  siglusTranslationMatrix,
  siglusVec3Normalize,
  siglusWorldCameraFromValues,
  siglusWorldProjectionMatrix,
  siglusWorldViewMatrix,
} from '../dist/engines/siglus/webgl/transforms.js';
import {evaluateSiglusObjectFrame} from '../dist/engines/siglus/webgl/frame-clock.js';

/**
 * WebGL transform tests: PE pins for the native matrix/camera code,
 * plus hand-derived expectations from the objdump formulas cited in
 * transforms.ts (compose tick 0x5fe5b0, sprite copy 0x638800, record
 * compose 0x637ef0/0x638350, point helper 0x703e30, world builder
 * 0x70fd5d, camera setup 0x620ee0, D3DX bodies 0x401f3d..0x403b19).
 * No wall clock is read: every DrawObject evaluation uses the frozen
 * timestamp T0 and explicit offsets.
 */
const T0 = 10000;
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
  const bodyHash = (va, size) =>
    createHash('sha256')
      .update(bytes.subarray(offset(va, size), offset(va, size) + size))
      .digest('hex');
  return {u32, f32, bodyHash};
}

function near(actual, expected, tolerance, message) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${message ?? 'value'}: expected ${actual} within ${tolerance} of ${expected}`,
  );
}

function vecNear(actual, expected, tolerance, message) {
  assert.equal(actual.length, expected.length, message);
  for (let i = 0; i < expected.length; i++) {
    near(actual[i], expected[i], tolerance, `${message ?? 'vector'}[${i}]`);
  }
}

test(
  'PE pins: transform/camera bodies and float constants in anemoi 1.1.141.3',
  {skip: optional},
  () => {
    const {bodyHash, f32} = openAnemoi();
    // Exported VA table must name the verified addresses.
    assert.equal(SIGLUS_TRANSFORM_VA.composeTick, 0x5fe5b0);
    assert.equal(SIGLUS_TRANSFORM_VA.spriteCopy, 0x638800);
    assert.equal(SIGLUS_TRANSFORM_VA.composeRecordA, 0x637ef0);
    assert.equal(SIGLUS_TRANSFORM_VA.composeRecordB, 0x638350);
    assert.equal(SIGLUS_TRANSFORM_VA.transformPoint, 0x703e30);
    assert.equal(SIGLUS_TRANSFORM_VA.worldMatrixBuild, 0x70fd5d);
    assert.equal(SIGLUS_TRANSFORM_VA.worldCameraSetup, 0x620ee0);
    assert.equal(SIGLUS_TRANSFORM_VA.lookAtLH, 0x403888);
    assert.equal(SIGLUS_TRANSFORM_VA.perspectiveFovLH, 0x4039e0);
    assert.equal(SIGLUS_TRANSFORM_VA.perspectiveOffCenterLH, 0x403a76);
    assert.equal(SIGLUS_TRANSFORM_VA.matrixScaling, 0x402ae4);
    assert.equal(SIGLUS_TRANSFORM_VA.rotationYawPitchRoll, 0x40300a);
    // Function bodies (sizes run to the next function / int3 padding).
    assert.equal(
      bodyHash(0x5fe5b0, 0x670),
      '9ce56618c7fb8cb8715baca2a0c0226d6d7b8612e562048e2a5f74903fa18fa2',
      'compose tick',
    );
    assert.equal(
      bodyHash(0x703e30, 0x1d0),
      '29a7101f5bb2574398535e961326761db6ab8ed6b9c30a39531617c7e7d65113',
      'point transform helper',
    );
    assert.equal(
      bodyHash(0x638800, 0x1f0),
      'a31c71d95f14b1629406de99bb30af4e5cb87518af2f1b05e4807d0e6b731345',
      'sprite copy',
    );
    assert.equal(
      bodyHash(0x637ef0, 0x460),
      '17bf6daa42f76831b6410b7b69392f000c223fd07f577e6af8e322e816cd0c86',
      'record compose A',
    );
    assert.equal(
      bodyHash(0x638350, 0x4b0),
      'c9d68b6d943a272da9aead478ef37f04187fd83a7f86bad34bd542db7a7e88ab',
      'record compose B',
    );
    assert.equal(
      bodyHash(0x403888, 0x158),
      'b7ea48f04e1318f943afc1af7a3f494d033018358f5c5a6325af2d43d6ac94e0',
      'LookAtLH fallback',
    );
    assert.equal(
      bodyHash(0x4039e0, 0x96),
      '9f06b8ad30e30e6fa405c69608e7490a5ea2185e19e606d52ff17a4478049f53',
      'PerspectiveFovLH fallback',
    );
    assert.equal(
      bodyHash(0x403a76, 0xa3),
      '226cca0e63d465492b9951737cf23c6d12b96c61cf0ee661e9e40e8a1101ba53',
      'PerspectiveOffCenterLH fallback',
    );
    assert.equal(
      bodyHash(0x402aea, 0x5e),
      '7e0f0c87fc0ad37f5e7cb58377ce408629d14c2da6d50c1257c9018c98c16976',
      'MatrixScaling fallback',
    );
    assert.equal(
      bodyHash(0x4021e7, 0x200),
      '4732eec841472e73ffb851b101c262f7982cb93a12da9251667020c44b6a2226',
      'MatrixMultiply fallback head',
    );
    assert.equal(
      bodyHash(0x620ee0, 0x660),
      'e9e9c0b39991c9f4ae9f74bc8cca9ab9b5d0375d8ac8171309cfba3aff2437ec',
      'world camera setup',
    );
    assert.equal(
      bodyHash(0x70fd5d, 0x160),
      'da546b1771537c6a594dd71a42a13b34aee9809308a23b71bc51556f9b97bb63',
      'world matrix builder window',
    );
    // Scalar constants the builders divide/multiply by.
    assert.equal(f32(0xa86e1c), 1000, 'scale divisor 1000.0f');
    assert.equal(f32(0xa86ddc), 10, 'tenths divisor 10.0f');
    assert.equal(f32(0xa86b44), Math.fround(Math.PI / 180), 'deg2rad f32');
    assert.equal(f32(0xa86b94), 0.5, 'half-angle factor');
    assert.equal(f32(0xa86ce0), 2, 'perspective numerator 2.0f');
    assert.equal(f32(0xa86e28), 9999, 'far-near for default branch');
    assert.equal(f32(0xa86e2c), 10000, 'far plane');
  },
);

test('float32 snapshot conversions match the compose tick divss/mulss chain', () => {
  assert.equal(SIGLUS_TRANSFORM_CONSTANTS.scaleDivisor, 1000);
  assert.equal(SIGLUS_TRANSFORM_CONSTANTS.tenthsDivisor, 10);
  assert.equal(SIGLUS_TRANSFORM_CONSTANTS.deg2RadF32, Math.fround(Math.PI / 180));
  assert.equal(SIGLUS_TRANSFORM_CONSTANTS.near, 1);
  assert.equal(SIGLUS_TRANSFORM_CONSTANTS.far, 10000);
  assert.equal(siglusScalePermilleToFloat(1000), 1);
  assert.equal(siglusScalePermilleToFloat(500), 0.5);
  assert.equal(siglusScalePermilleToFloat(250), 0.25);
  assert.equal(siglusScalePermilleToFloat(0), 0);
  assert.equal(siglusScalePermilleToFloat(1), Math.fround(1 / 1000));
  // 900 tenths = 90 degrees: divss by 10 then mulss by f32 π/180.
  const expected90 = Math.fround(Math.fround(90) * Math.fround(Math.PI / 180));
  assert.equal(siglusRotateTenthsToRad(900), expected90);
  near(siglusRotateTenthsToRad(900), Math.PI / 2, 1e-7, '90 degrees in radians');
  near(siglusRotateTenthsToRad(450), Math.PI / 4, 1e-7, '45 degrees in radians');
  near(siglusRotateTenthsToRad(-900), -Math.PI / 2, 1e-7, 'negative rotation');
  assert.equal(siglusRotateTenthsToRad(0), 0);
});

const CUSTOM_45 = {
  kind: 'custom',
  eye: [0, 0, -1000],
  target: [0, 0, 0],
  up: [0, 1, 0],
  viewAngleTenths: 450,
};

test('matrix algebra: multiply order, transpose, determinant, inverse', () => {
  // Translations compose additively in D3DX order (apply a, then b).
  const combined = siglusMat4Multiply(
    siglusTranslationMatrix(1, 2, 3),
    siglusTranslationMatrix(10, 20, 30),
  );
  vecNear(siglusMat4TransformPoint(combined, [0, 0, 0]), [11, 22, 33, 1], 0, 'T·T point');
  // Non-commutative: scale-then-translate vs translate-then-scale.
  const scaleThenMove = siglusMat4Multiply(
    siglusScalingMatrix(2, 2, 2),
    siglusTranslationMatrix(10, 0, 0),
  );
  vecNear(siglusMat4TransformPoint(scaleThenMove, [1, 0, 0]), [12, 0, 0, 1], 0, '(v·S)·T');
  const moveThenScale = siglusMat4Multiply(
    siglusTranslationMatrix(10, 0, 0),
    siglusScalingMatrix(2, 2, 2),
  );
  vecNear(siglusMat4TransformPoint(moveThenScale, [1, 0, 0]), [22, 0, 0, 1], 0, '(v·T)·S');
  // Identity and transpose involution.
  const m = siglusMat4Multiply(siglusRotationZMatrix(0.3), siglusTranslationMatrix(5, -2, 7));
  assert.deepEqual(siglusMat4Multiply(siglusMat4Identity(), m), [...m]);
  assert.deepEqual(siglusMat4Transpose(siglusMat4Transpose(m)), [...m]);
  // Determinants: pure scale, pure translation, mirrored scale.
  assert.equal(siglusMat4Determinant(siglusScalingMatrix(2, 3, 4)), 24);
  assert.equal(siglusMat4Determinant(siglusTranslationMatrix(9, 9, 9)), 1);
  near(siglusMat4Determinant(siglusScalingMatrix(-1, 1, 1)), -1, 0, 'mirror determinant');
  // Inverse round-trips and singular matrices return null.
  const inverse = siglusMat4Invert(m);
  assert.ok(inverse, 'invertible matrix has an inverse');
  vecNear(
    siglusMat4TransformPoint(inverse, siglusMat4TransformPoint(m, [3, 4, 5]).slice(0, 3)),
    [3, 4, 5, 1],
    1e-9,
    'inverse round trip',
  );
  assert.equal(siglusMat4Invert(siglusScalingMatrix(0, 1, 1)), null, 'zero scale is singular');
  // Product with own inverse is the identity.
  const product = siglusMat4Multiply(m, inverse);
  vecNear(siglusMat4TransformPoint(product, [7, -1, 2]), [7, -1, 2, 1], 1e-9, 'M·M⁻¹ point');
});

test('WebGL column-major upload evaluates the transposed row-vector matrix', () => {
  const m = siglusMat4Multiply(
    siglusMat4Multiply(siglusScalingMatrix(2, 0.5, 1), siglusRotationZMatrix(0.7)),
    siglusTranslationMatrix(10, 20, 30),
  );
  const upload = siglusMat4ToWebGlColumnMajor(m);
  assert.ok(upload instanceof Float32Array);
  assert.equal(upload.length, 16);
  // GLSL semantics: out = G·v with G[row][col] = data[col*4 + row].
  const v = [1, 2, 3, 1];
  const glsl = [0, 1, 2, 3].map(
    (row) =>
      upload[row] * v[0] +
      upload[4 + row] * v[1] +
      upload[8 + row] * v[2] +
      upload[12 + row] * v[3],
  );
  const rowVector = siglusMat4TransformVec4(m, v);
  for (let i = 0; i < 4; i++) {
    near(glsl[i], Math.fround(rowVector[i]), 1e-5, `GLSL component ${i}`);
  }
  assert.throws(() => siglusMat4ToWebGlColumnMajor([1, 2, 3]), TypeError);
});

test('single-axis rotations: D3DX signs at quarter turns', () => {
  const half = Math.PI / 2;
  // Rz: x' = cos·x − sin·y, y' = sin·x + cos·y (screen-clockwise, Y down).
  vecNear(
    siglusMat4TransformPoint(siglusRotationZMatrix(half), [1, 0, 0]),
    [0, 1, 0, 1],
    1e-12,
    'Rz90 x-axis',
  );
  vecNear(
    siglusMat4TransformPoint(siglusRotationZMatrix(half), [0, 1, 0]),
    [-1, 0, 0, 1],
    1e-12,
    'Rz90 y-axis',
  );
  // Rx: +Y rotates toward +Z.
  vecNear(
    siglusMat4TransformPoint(siglusRotationXMatrix(half), [0, 1, 0]),
    [0, 0, 1, 1],
    1e-12,
    'Rx90 y-axis',
  );
  vecNear(
    siglusMat4TransformPoint(siglusRotationXMatrix(half), [0, 0, 1]),
    [0, -1, 0, 1],
    1e-12,
    'Rx90 z-axis',
  );
  // Ry: +X rotates toward −Z.
  vecNear(
    siglusMat4TransformPoint(siglusRotationYMatrix(half), [1, 0, 0]),
    [0, 0, -1, 1],
    1e-12,
    'Ry90 x-axis',
  );
  vecNear(
    siglusMat4TransformPoint(siglusRotationYMatrix(half), [0, 0, 1]),
    [1, 0, 0, 1],
    1e-12,
    'Ry90 z-axis',
  );
});

test('YawPitchRoll applies roll, then pitch, then yaw (Rz·Rx·Ry)', () => {
  const quarter = Math.PI / 2;
  // Roll 90°: (1,0,0)→(0,1,0); pitch 90°: (0,1,0)→(0,0,1); yaw 0.
  vecNear(
    siglusMat4TransformPoint(siglusRotationYawPitchRollMatrix(0, quarter, quarter), [1, 0, 0]),
    [0, 0, 1, 1],
    1e-12,
    'roll then pitch',
  );
  // Yaw 90° alone: (1,0,0)→(0,0,−1).
  vecNear(
    siglusMat4TransformPoint(siglusRotationYawPitchRollMatrix(quarter, 0, 0), [1, 0, 0]),
    [0, 0, -1, 1],
    1e-12,
    'yaw alone',
  );
  // The product expands exactly as Rz·Rx·Ry of the single-axis builders.
  const expected = siglusMat4Multiply(
    siglusMat4Multiply(siglusRotationZMatrix(0.4), siglusRotationXMatrix(-0.2)),
    siglusRotationYMatrix(0.9),
  );
  const actual = siglusRotationYawPitchRollMatrix(0.9, -0.2, 0.4);
  for (let i = 0; i < 16; i++) near(actual[i], expected[i], 1e-15, `YPR[${i}]`);
});

test('vec3 normalize follows D3DXVec3Normalize epsilon semantics', () => {
  vecNear(siglusVec3Normalize([3, 4, 0]), [3 / 5, 4 / 5, 0], 1e-15, 'normalize 3-4-5');
  // Length ≤ 1e-6 keeps the input vector untouched.
  assert.deepEqual(siglusVec3Normalize([0, 0, 0]), [0, 0, 0]);
  assert.deepEqual(siglusVec3Normalize([1e-7, 0, 0]), [1e-7, 0, 0]);
  assert.throws(() => siglusVec3Normalize([1, 2]), TypeError);
});

test('placement: centre shifts placed+pivot, centreRep shifts pivot only (0x638800)', () => {
  const spec = {
    x: 960,
    y: 300,
    z: 100,
    center: [10, -5],
    centerZ: 10,
    centerRep: [50, 20],
    centerRepZ: 7,
    positionOffsets: {x: [-20, 5], y: [10], z: [5, -3]},
    frame: {x: 0, y: 0, centerX: 756, centerY: 240, width: 1512, height: 480},
  };
  const placed = siglusObjectPlacement(spec);
  // Same numbers as the mwnd computeObjectPlacement pin, plus Z.
  assert.deepEqual(placed.placed, [960 - 15 - 766, 300 + 10 - 235, 100 + 2 - 10]);
  assert.deepEqual(placed.pivotLocal, [756 + 10 + 50, 240 - 5 + 20, 10 + 7]);
  assert.deepEqual(placed.stagePivot, [
    placed.placed[0] + placed.pivotLocal[0],
    placed.placed[1] + placed.pivotLocal[1],
    placed.placed[2] + placed.pivotLocal[2],
  ]);
  // Without centreRep the placed top-left is identical; only the pivot moves.
  const noRep = siglusObjectPlacement({...spec, centerRep: [0, 0], centerRepZ: 0});
  assert.deepEqual(noRep.placed, placed.placed);
  assert.deepEqual(noRep.pivotLocal, [766, 235, 10]);
  // Identity transform: local (0,0,0) lands on placed; pivot maps to stage pivot.
  const identity = siglusObjectLocalMatrix(spec);
  vecNear(
    siglusMat4TransformPoint(identity, [0, 0, 0]),
    [...placed.placed, 1],
    1e-9,
    'origin → placed',
  );
  vecNear(
    siglusMat4TransformPoint(identity, placed.pivotLocal),
    [...placed.stagePivot, 1],
    1e-9,
    'pivot → stage pivot',
  );
});

test('local matrix: scale about pivot first, then rotate (0x703e30/0x70fd5d)', () => {
  // Pivot at the sprite origin, placed at stage origin.
  const scaled = siglusObjectLocalMatrix({
    scale: [2000, 1000],
    rotateZ: 900,
    width: 100,
    height: 100,
  });
  // (10,0) scaled → (20,0), rotated 90° → (0,20). Rotate-first would give (0,10).
  vecNear(siglusMat4TransformPoint(scaled, [10, 0, 0]), [0, 20, 0, 1], 1e-4, 'scale then rotate');
  // Full pivot example: frame centre (100,50), scale (2,1), roll 90°.
  const spec = {
    x: 100,
    y: 50,
    scale: [2000, 1000],
    rotateZ: 900,
    frame: {x: 0, y: 0, centerX: 100, centerY: 50, width: 200, height: 100},
  };
  const local = siglusObjectLocalMatrix(spec);
  // Corner (200,100): relative (100,50) → scaled (200,50) → rotated (−50,200)
  // → + stage pivot (100,50) = (50,250). Matches frame-clock quadGeometry.
  vecNear(siglusMat4TransformPoint(local, [200, 100, 0]), [50, 250, 0, 1], 1e-4, 'pivot corner');
  vecNear(
    siglusMat4TransformPoint(local, [100, 50, 0]),
    [100, 50, 0, 1],
    1e-9,
    'pivot fixed point',
  );
  // scaleZ participates in the 3D scaling (world builder 0x70fd93).
  const zScaled = siglusObjectLocalMatrix({scaleZ: 2000, width: 10, height: 10});
  vecNear(siglusMat4TransformPoint(zScaled, [1, 2, 3]), [1, 2, 6, 1], 1e-9, 'scaleZ triples z');
  // Pitch (rotateX) tilts the plane: corner (w,0) stays, (0,h) gains z.
  const pitched = siglusObjectLocalMatrix({rotateX: 900, width: 100, height: 100});
  const top = siglusMat4TransformPoint(pitched, [0, 100, 0]);
  near(top[1], 0, 1e-4, 'pitched corner y≈0 at 90°');
  near(top[2], 100, 1e-4, 'pitched corner z≈h at 90°');
});

test('record compose: parent scale/rotate/translate inheritance (0x637ef0)', () => {
  const parent = {
    pos: [10, 20, 30],
    pivot: [100, 100, 0],
    scale: [2, 3, 4],
    rotate: [0.1, 0.2, Math.PI / 2],
  };
  const child = {pos: [110, 100, 5], pivot: [1, 2, 3], scale: [0.5, 0.5, 0.5], rotate: [1, 2, 3]};
  const composed = siglusComposeTransformRecord(parent, child);
  // Scaled about parent pivot: (100+10·2, 100+0·3, 0+5·4) = (120,100,20);
  // rotated 90° about pivot: (100,120,20); plus parent pos: (110,140,50).
  vecNear(composed.pos, [110, 140, 50], 1e-9, 'composed position');
  vecNear(composed.scale, [1, 1.5, 2], 0, 'composed scale multiplies');
  vecNear(composed.rotate, [1.1, 2.2, 3 + Math.PI / 2], 1e-12, 'composed rotation adds');
  assert.deepEqual(composed.pivot, [1, 2, 3], 'child pivot unchanged');
  // Inputs are not mutated.
  assert.deepEqual(child.pos, [110, 100, 5]);
  assert.deepEqual(parent.pos, [10, 20, 30]);
  // Identity parent is a no-op (except fresh arrays).
  const identityParent = {pos: [0, 0, 0], pivot: [0, 0, 0], scale: [1, 1, 1], rotate: [0, 0, 0]};
  const unchanged = siglusComposeTransformRecord(identityParent, child);
  vecNear(unchanged.pos, child.pos, 0, 'identity parent position');
  vecNear(unchanged.scale, child.scale, 0, 'identity parent scale');
  vecNear(unchanged.rotate, child.rotate, 0, 'identity parent rotation');
});

test('LookAtLH: standard axes, default up (0,-1,0), and degenerate input', () => {
  const view = siglusLookAtLHMatrix([0, 0, -1000], [0, 0, 0], [0, 1, 0]);
  vecNear(view, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1000, 1], 0, 'LookAtLH identity+1000z');
  // World camera view for the custom 45° camera is the same matrix.
  vecNear(siglusWorldViewMatrix(CUSTOM_45, 1080), view, 0, 'custom world view');
  // Default-branch camera: eye (960,540,-d), at (960,540,0), up (0,-1,0)
  // gives axis flips in X and Y with translation (960, 540, d).
  const tanHalf = Math.tan(Math.PI / 8);
  const d = -540 / tanHalf;
  const defaultView = siglusWorldViewMatrix(
    {kind: 'default', anchor: [960, 540], viewAngleTenths: 450},
    1080,
  );
  vecNear(
    defaultView,
    [-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 960, 540, -d, 1],
    1e-4,
    'default view',
  );
  // Degenerate eye == target: zero axes survive (D3DX normalize keeps zero).
  const degenerate = siglusLookAtLHMatrix([5, 5, 5], [5, 5, 5], [0, 1, 0]);
  assert.deepEqual(degenerate.slice(0, 12), new Array(12).fill(0));
});

test('perspective builders: FovLH and OffCenterLH element formulas (0x4039e0/0x403a76)', () => {
  const fov = siglusPerspectiveFovLHMatrix(Math.PI / 2, 2, 1, 10000);
  // yScale = cot(45°) = 1.
  near(fov[0], 0.5, 1e-12, 'FovLH _11');
  near(fov[5], 1, 1e-12, 'FovLH _22');
  near(fov[10], 10000 / 9999, 1e-15, 'FovLH _33');
  assert.equal(fov[11], 1, 'FovLH _34');
  near(fov[14], -10000 / 9999, 1e-12, 'FovLH _43');
  const off = siglusPerspectiveOffCenterLHMatrix(-1, 3, -2, 2, 2, 12);
  near(off[0], 1, 1e-15, 'OffCenter _11 = 2·2/(3+1)');
  near(off[5], 1, 1e-15, 'OffCenter _22 = 2·2/(2+2)');
  near(off[8], (-1 + 3) / (-1 - 3), 1e-15, 'OffCenter _31');
  near(off[9], 0, 1e-15, 'OffCenter _32');
  near(off[10], 1.2, 1e-15, 'OffCenter _33');
  assert.equal(off[11], 1);
  near(off[14], -2.4, 1e-15, 'OffCenter _43');
  assert.throws(() => siglusPerspectiveOffCenterLHMatrix(1, 1, 0, 1, 1, 10), RangeError);
  assert.throws(() => siglusPerspectiveFovLHMatrix(1, 0, 1, 10), RangeError);
});

test('custom world camera: off-centre frustum equals FovLH at zn=1 (0x621271/0x6212e2)', () => {
  const proj = siglusWorldProjectionMatrix(CUSTOM_45, 1920, 1080);
  const tanHalf = Math.tan(Math.PI / 8); // view 450 tenths = 45°, half-angle 22.5°
  // Tolerances cover the float32 deg2rad/tan chain (native is f32).
  near(proj[5], 1 / tanHalf, 1e-6, 'custom _22 = 1/tan(fov/2)');
  near(proj[0] * (1920 / 1080), proj[5], 1e-6, 'custom _11 = _22/aspect');
  near(proj[10], 10000 / 9999, 1e-15, 'custom _33');
  assert.equal(proj[11], 1, 'custom _34 (perspective, not ortho)');
  near(proj[8], 0, 1e-15, 'custom _31 centred');
  near(proj[9], 0, 1e-15, 'custom _32 centred');
  // Matches the dedicated FovLH builder element for element.
  const fov = siglusPerspectiveFovLHMatrix(siglusRotateTenthsToRad(450), 1920 / 1080, 1, 10000);
  for (let i = 0; i < 16; i++) near(proj[i], fov[i], 1e-6, `custom vs FovLH [${i}]`);
  // Camera from evaluated world values: eye/target/up groups of three.
  const fromValues = siglusWorldCameraFromValues([0, 0, -1000, 0, 0, 0, 0, 1, 0], 450, true);
  assert.deepEqual(fromValues, CUSTOM_45);
  const fromValuesDefault = siglusWorldCameraFromValues(
    [0, 0, -1000, 0, 0, 0, 0, 1, 0],
    450,
    false,
    [10, 20],
  );
  assert.deepEqual(fromValuesDefault, {kind: 'default', anchor: [10, 20], viewAngleTenths: 450});
  // Zero view angle is rejected instead of emitting infinite entries.
  assert.throws(
    () => siglusWorldProjectionMatrix({...CUSTOM_45, viewAngleTenths: 0}, 1920, 1080),
    RangeError,
  );
});

test('default world camera: anchor-centred frustum with the 10000/9999 factor (0x621494)', () => {
  const camera = {kind: 'default', anchor: [960, 540], viewAngleTenths: 450};
  const proj = siglusWorldProjectionMatrix(camera, 1920, 1080);
  const tanHalf = Math.tan(Math.PI / 8);
  const k = (tanHalf * 10000) / 9999;
  const aspect = 1920 / 1080;
  // nx = ny = 1, so _11 = -1/(aspect·k), _22 = 1/k, no off-centre shift.
  near(proj[0], -1 / (aspect * k), 1e-6, 'default _11');
  near(proj[5], 1 / k, 1e-6, 'default _22');
  near(proj[8], 0, 1e-12, 'default _31 at centred anchor');
  near(proj[9], 0, 1e-12, 'default _32 at centred anchor');
  // Anchor at the origin shifts the frustum by full half-extents.
  const originProj = siglusWorldProjectionMatrix(
    {kind: 'default', anchor: [0, 0], viewAngleTenths: 450},
    1920,
    1080,
  );
  near(originProj[8], -1, 1e-12, 'origin anchor _31 = -1');
  near(originProj[9], 1, 1e-12, 'origin anchor _32 = (t+b)/(b-t) = +1');
  // End to end: a sprite placed at the anchor maps 1:1 (within the
  // native 10000/9999 = 0.01% factor) to screen pixels.
  const corners = siglusSpriteScreenCorners({x: 960, y: 540, width: 100, height: 50}, camera, {
    width: 1920,
    height: 1080,
  });
  near(corners[0].x, 960, 1e-6, 'default TL x');
  near(corners[0].y, 540, 1e-6, 'default TL y');
  near(corners[2].x, 960 + 100 * (9999 / 10000), 0.01, 'default BR x within 0.01%');
  near(corners[2].y, 540 + 50 * (9999 / 10000), 0.01, 'default BR y within 0.01%');
});

test('screen projection and exact inverse hit-testing (round trip)', () => {
  const spec = {
    x: 100,
    y: 50,
    rotateZ: 900,
    frame: {x: 0, y: 0, centerX: 100, centerY: 50, width: 200, height: 100},
  };
  const viewport = {width: 1920, height: 1080};
  const mvp = siglusObjectMvpMatrix(spec, CUSTOM_45, viewport.width, viewport.height);
  const screen = siglusProjectToScreen(siglusMat4TransformPoint(mvp, [50, 25, 0]), viewport);
  assert.ok(screen);
  const back = siglusScreenToSpriteLocal(screen.x, screen.y, spec, CUSTOM_45, viewport);
  assert.ok(back);
  near(back.x, 50, 1e-6, 'round-trip local x');
  near(back.y, 25, 1e-6, 'round-trip local y');
  near(back.z, 0, 1e-6, 'round-trip local z on plane');
  assert.equal(back.inside, true);
  assert.equal(siglusHitTestSprite(screen.x, screen.y, spec, CUSTOM_45, viewport), true);
  // A far-corner screen point is outside the rotated quad.
  const outside = siglusScreenToSpriteLocal(10, 10, spec, CUSTOM_45, viewport);
  assert.ok(outside);
  assert.equal(outside.inside, false);
  assert.equal(siglusHitTestSprite(10, 10, spec, CUSTOM_45, viewport), false);
  // Pitched quad (rotateX 45°): centre still round-trips onto the plane.
  const pitchedSpec = {x: 0, y: 0, rotateX: 450, width: 200, height: 100};
  const pitchedMvp = siglusObjectMvpMatrix(pitchedSpec, CUSTOM_45, viewport.width, viewport.height);
  const pitchedScreen = siglusProjectToScreen(
    siglusMat4TransformPoint(pitchedMvp, [100, 50, 0]),
    viewport,
  );
  const pitchedBack = siglusScreenToSpriteLocal(
    pitchedScreen.x,
    pitchedScreen.y,
    pitchedSpec,
    CUSTOM_45,
    viewport,
  );
  near(pitchedBack.x, 100, 1e-6, 'pitched centre x');
  near(pitchedBack.y, 50, 1e-6, 'pitched centre y');
  near(pitchedBack.z, 0, 1e-6, 'pitched centre z');
  // Singular local matrix (zero X scale) cannot be hit-tested.
  const singular = {width: 100, height: 100, scale: [0, 1000]};
  assert.equal(siglusScreenToSpriteLocal(960, 540, singular, CUSTOM_45, viewport), null);
  assert.equal(siglusHitTestSprite(960, 540, singular, CUSTOM_45, viewport), false);
  // Default camera round trip at the anchor.
  const defaultCamera = {kind: 'default', anchor: [960, 540], viewAngleTenths: 450};
  const defaultSpec = {x: 960, y: 540, width: 100, height: 50};
  const defaultBack = siglusScreenToSpriteLocal(1010, 565, defaultSpec, defaultCamera, viewport);
  near(defaultBack.x, 50, 0.01, 'default camera local x within 0.01%');
  near(defaultBack.y, 25, 0.01, 'default camera local y within 0.01%');
  assert.equal(defaultBack.inside, true);
});

function graphic(overrides = {}) {
  return {image: {}, width: 100, height: 50, x: 0, y: 0, centerX: 10, centerY: 5, ...overrides};
}

function makeObject(overrides = {}) {
  return {
    name: 'obj',
    frames: [graphic()],
    x: 0,
    y: 0,
    visible: true,
    pattern: 0,
    ...overrides,
  };
}

function intEvent(overrides = {}) {
  return {
    mode: 0,
    from: 0,
    target: 1000,
    duration: 1000,
    delay: 0,
    easing: 0,
    started: T0,
    endAt: T0 + 1000,
    ...overrides,
  };
}

test('spec from DrawObject: intEvent/positionEvents/offsetEvents/reps at a frozen timestamp', () => {
  // ch51 linear intEvent 0→1000 at half time = 500, plus rep offsets 10 and −4.
  const object = makeObject({
    x: 1000,
    y: 200,
    positionOffsets: {x: [10, -4], y: [7]},
    intEvents: new Map([['ch:51', intEvent({from: 0, target: 1000})]]),
  });
  const spec = siglusObjectTransformSpecFromDrawObject(object, T0 + 500);
  assert.equal(spec.x, 506, 'intEvent current plus rep sums folded by frame-clock');
  const local = siglusObjectLocalMatrix(spec);
  // frame centre (10,5): placed = (506−10, 207−5) with identity scale/rotation.
  vecNear(siglusMat4TransformPoint(local, [0, 0, 0]), [496, 202, 0, 1], 1e-9, 'placed origin');
  vecNear(
    siglusMat4TransformPoint(local, [10, 5, 0]),
    [506, 207, 0, 1],
    1e-9,
    'frame centre at object pos',
  );

  // WAAPI positionEvents (x from 0 to base 200, linear, 700ms in) = 140.
  const waapi = makeObject({
    x: 200,
    positionEvents: {x: {from: 0, started: T0, time: {duration: 1000, delay: 0, easing: 'linear'}}},
  });
  assert.equal(siglusObjectTransformSpecFromDrawObject(waapi, T0 + 700).x, 140);

  // WAAPI offsetEvents replace the slot base along the event: 0→100 at 250ms = 25.
  const offset = makeObject({
    x: 100,
    positionOffsets: {x: [10]},
    offsetEvents: {
      x: new Map([
        [0, {from: 0, to: 100, started: T0, time: {duration: 1000, delay: 0, easing: 'linear'}}],
      ]),
    },
  });
  assert.equal(siglusObjectTransformSpecFromDrawObject(offset, T0 + 250).x, 125);

  // Rotation channel ch71 one-shot 0→900 tenths at half time = 450.
  const rotated = makeObject({
    intEvents: new Map([['ch:71', intEvent({from: 0, target: 900})]]),
  });
  const rotatedSpec = siglusObjectTransformSpecFromDrawObject(rotated, T0 + 500);
  assert.equal(rotatedSpec.rotateZ, 450);
  const rotatedLocal = siglusObjectLocalMatrix(rotatedSpec);
  // Pivot-relative (10,0) rolls by 45° about the stage pivot (0,0):
  // (20,5) → (10·cos45°, 10·sin45°) = (7.071…, 7.071…).
  const pivotPoint = siglusMat4TransformPoint(rotatedLocal, [20, 5, 0]);
  near(pivotPoint[0], 10 * Math.cos(Math.PI / 4), 1e-6, 'rolled pivot-relative x');
  near(pivotPoint[1], 10 * Math.sin(Math.PI / 4), 1e-6, 'rolled pivot-relative y');
});

test('spec from quad reuses placed/pivot without double-counting reps', () => {
  const object = makeObject({
    x: 300,
    y: 40,
    positionOffsets: {x: [5], y: [-2]},
    scale: [1500, 500],
  });
  const quad = evaluateSiglusObjectFrame(object, T0);
  const spec = siglusObjectTransformSpecFromQuad(quad, {
    frame: {x: 0, y: 0, centerX: 10, centerY: 5, width: 100, height: 50},
  });
  assert.equal(spec.x, 305, 'quad x already includes reps');
  assert.equal(spec.positionOffsets, undefined, 'no second rep addition');
  const local = siglusObjectLocalMatrix(spec);
  // Placed top-left from the quad is (305−10, 38−5) = (295, 33); the
  // scaled origin is stagePivot (305,38) + S·(−10,−5) = (290, 35.5).
  vecNear(
    siglusMat4TransformPoint(local, [0, 0, 0]),
    [290, 35.5, 0, 1],
    1e-9,
    'quad scaled origin',
  );
  // Scaled corner (100,50) about pivot (10,5): (90·1.5, 45·0.5) + stage pivot.
  vecNear(
    siglusMat4TransformPoint(local, [100, 50, 0]),
    [305 + 135, 38 + 22.5, 0, 1],
    1e-9,
    'quad scaled corner',
  );
});

test('draw ordering: childSortType 1 sorts z descending, then order/layer/slot', () => {
  const entries = [
    {slotId: 9, order: 0, layer: 0, z: 5},
    {slotId: 3, order: 0, layer: 0, z: 9},
    {slotId: 5, order: 1, layer: 0, z: 9},
    {slotId: 1, order: 0, layer: 2, z: 9},
    {slotId: 7, order: 0, layer: 1, z: 1},
  ];
  // Default: order, layer, slot (z ignored).
  assert.deepEqual(
    siglusSortDrawEntries(entries, 0).map((e) => e.slotId),
    [3, 9, 7, 1, 5],
  );
  // childSortType 1: z descending first (9-group by order/layer/slot, then 5, then 1).
  assert.deepEqual(
    siglusSortDrawEntries(entries, 1).map((e) => e.slotId),
    [3, 1, 5, 9, 7],
  );
  // Comparator signs and input immutability.
  assert.ok(siglusCompareDrawOrder(entries[1], entries[0], 1) < 0, 'z 9 before z 5');
  assert.ok(
    siglusCompareDrawOrder(entries[0], entries[1], 0) > 0,
    'slot 9 after slot 3 at equal keys',
  );
  assert.deepEqual(
    entries.map((e) => e.slotId),
    [9, 3, 5, 1, 7],
    'input order untouched',
  );
  assert.notEqual(siglusSortDrawEntries(entries, 1), entries, 'returns a new array');
});

test('input validation: non-finite transform inputs throw TypeError', () => {
  assert.throws(() => siglusObjectLocalMatrix({x: Number.NaN}), TypeError);
  assert.throws(() => siglusTranslationMatrix(Infinity, 0, 0), TypeError);
  assert.throws(() => siglusMat4Multiply(siglusMat4Identity(), [1, 2, 3]), TypeError);
  assert.throws(() => siglusWorldCameraFromValues([0, 0], 450, true), TypeError);
  assert.throws(() => siglusObjectTransformSpecFromDrawObject(makeObject(), Number.NaN), TypeError);
  assert.throws(() => siglusWorldProjectionMatrix(CUSTOM_45, 0, 1080), RangeError);
});
