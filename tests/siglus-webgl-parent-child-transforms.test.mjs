import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  SIGLUS_FRAME_CLOCK_VA,
  evaluateSiglusObjectFrame,
} from '../dist/engines/siglus/webgl/frame-clock.js';
import {
  SIGLUS_TRANSFORM_VA,
  siglusComposeTransformRecord,
  siglusFoldTransformRecordChain,
  siglusFoldedTransformSpecFromChain,
  siglusMat4TransformPoint,
  siglusObjectLocalMatrix,
  siglusTransformRecordFromSpec,
} from '../dist/engines/siglus/webgl/transforms.js';
import {
  siglusHitButtonInfoForObject,
  siglusHitTestDrawObjects,
} from '../dist/engines/siglus/webgl/hit-test.js';
import {
  siglusIsWebGlOwnedSprite,
  siglusObjectIsTransformedParent,
} from '../dist/engines/siglus/display-webgl.js';

/**
 * Phase 6 slice 03: hierarchical parent-to-child transform folding
 * in the WebGL2 frame clock. Every evaluation uses the frozen
 * timestamp T0 (or explicit offsets from it); no wall clock is read
 * and no duration is asserted. Synthetic graphics only — no game
 * assets are rendered or inspected.
 *
 * Native reference: anemoi SiglusEngine.exe 1.1.141.3 verified with
 * `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - Compose tick 0x5fe5b0 snapshots channel currents (scale permille
 *   `divss` at 0x5fe6f8, rotations `divss`/`mulss` at 0x5fe745) and
 *   folds the parent record at +0x12b0 (`mov ecx,[esi+0x12b0]` at
 *   0x5feb70, transparency trunc-by-255 `sar` 7 at 0x5feb5a).
 * - Draw preparation calls the tick (`call 0x5fe5b0` at 0x5fc858)
 *   then the snapshot-record compose leaf 0x638350 (`call` at
 *   0x5fc875): child position scaled about the parent centreRep
 *   field +0x2c (`mulss` at 0x6383b0), rotated by parent Z only
 *   (cosf 0x562ed0 at 0x638405, sinf 0x562ef0 at 0x638422, `subss`
 *   at 0x63843a), parent position added (`addss` at 0x63849a),
 *   scales multiplied (0x6384bd), rotations added (0x6384ea),
 *   transparency multiplied (0x638575), clips intersected
 *   (gate at 0x638517). The draw-record twin 0x637ef0 has the same
 *   formulas with A-layout offsets.
 */

const T0 = 10000;

function graphic(overrides = {}) {
  return {image: {}, width: 100, height: 50, x: 0, y: 0, centerX: 0, centerY: 0, ...overrides};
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
    target: 100,
    duration: 1000,
    delay: 0,
    easing: 0,
    started: T0,
    endAt: T0 + 1000,
    ...overrides,
  };
}

function assertNear(actual, expected, tolerance, message) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${message ?? 'near'}: expected ${actual} within ${tolerance} of ${expected}`,
  );
}

function assertCorners(quad, expected, tolerance = 1e-6) {
  assert.equal(quad.corners.length, expected.length, 'corner count');
  quad.corners.forEach((corner, index) => {
    assertNear(corner[0], expected[index][0], tolerance, `corner ${index} x`);
    assertNear(corner[1], expected[index][1], tolerance, `corner ${index} y`);
  });
}

function childOf(quad, index = 0) {
  return quad.children[index];
}

// --- PE pins ---------------------------------------------------------------

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const exeOptional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);

test(
  'PE pin: compose tick and child-propagation leaves match anemoi 1.1.141.3',
  {skip: exeOptional},
  () => {
    const bytes = fs.readFileSync(exe);
    assert.equal(
      createHash('sha256').update(bytes).digest('hex'),
      '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
    );
    const image = PeImage.parse(bytes);
    const at = (va, n) => {
      const off = image.fileOffset(va - Number(image.imageBase), n);
      return [...bytes.subarray(off, off + n)];
    };
    const callTarget = (va) => {
      const rel = bytes.readInt32LE(image.fileOffset(va - Number(image.imageBase) + 1, 4));
      return va + 5 + rel;
    };
    // Compose tick 0x5fe5b0: scale divss (0x5fe6f8) and rotate divss/mulss (0x5fe745).
    assert.deepEqual(at(0x5fe6f8, 4), [0xf3, 0x0f, 0x5e, 0xc1], 'divss scale by [0xa86e1c]');
    assert.deepEqual(at(0x5fe745, 4), [0xf3, 0x0f, 0x5e, 0xc2], 'divss rotate by [0xa86ddc]');
    assert.deepEqual(
      at(0x5fe749, 4),
      [0xf3, 0x0f, 0x59, 0xc1],
      'mulss rotate by deg2rad [0xa86b44]',
    );
    assert.deepEqual(at(0x5feb5a, 3), [0xc1, 0xfa, 0x07], 'transparency sar 7 chain');
    assert.deepEqual(
      at(0x5feb70, 6),
      [0x8b, 0x8e, 0xb0, 0x12, 0x00, 0x00],
      'tick parent fold: mov ecx,[esi+0x12b0]',
    );
    // Draw preparation: tick call then compose-B call (child propagation).
    assert.equal(callTarget(0x5fc858), 0x5fe5b0, 'draw prep calls the compose tick at 0x5fc858');
    assert.equal(callTarget(0x5fc875), 0x638350, 'draw prep calls compose B at 0x5fc875');
    // Compose B: scale about the parent centreRep field (+0x2c).
    assert.deepEqual(at(0x6383a6, 5), [0xf3, 0x0f, 0x10, 0x4e, 0x14], 'movss child pos x');
    assert.deepEqual(at(0x6383ab, 5), [0xf3, 0x0f, 0x5c, 0x4b, 0x2c], 'subss parent centreRep x');
    assert.deepEqual(at(0x6383b0, 5), [0xf3, 0x0f, 0x59, 0x4b, 0x38], 'mulss by parent scaleX');
    assert.equal(callTarget(0x638405), 0x562ed0, 'cosf for parent Z rotation at 0x638405');
    assert.equal(callTarget(0x638422), 0x562ef0, 'sinf for parent Z rotation at 0x638422');
    assert.deepEqual(at(0x63843a, 4), [0xf3, 0x0f, 0x5c, 0xc8], 'subss cos·dx − sin·dy');
    assert.deepEqual(at(0x63849a, 5), [0xf3, 0x0f, 0x58, 0x43, 0x14], 'addss parent pos x');
    assert.deepEqual(at(0x6384bd, 5), [0xf3, 0x0f, 0x10, 0x43, 0x38], 'scale multiply head');
    assert.deepEqual(at(0x6384ea, 5), [0xf3, 0x0f, 0x10, 0x43, 0x44], 'rotation add head');
    assert.deepEqual(at(0x638517, 4), [0x83, 0x7b, 0x50, 0x00], 'clip parent-enabled gate');
    assert.deepEqual(at(0x638575, 3), [0x8b, 0x4b, 0x78], 'transparency multiply head');
    // Compose A twin uses the same cosf/sinf helpers.
    assert.equal(callTarget(0x637f80), 0x562ed0, 'compose A cosf at 0x637f80');
    assert.equal(callTarget(0x637f9d), 0x562ef0, 'compose A sinf at 0x637f9d');
    // Sprite copy: pos += centreRep, then pivot = centre + centreRep.
    assert.deepEqual(at(0x638824, 5), [0xf3, 0x0f, 0x10, 0x41, 0x14], 'sprite copy pos x');
    assert.deepEqual(at(0x638829, 5), [0xf3, 0x0f, 0x58, 0x41, 0x2c], 'sprite copy += centreRep');
    assert.deepEqual(at(0x638851, 5), [0xf3, 0x0f, 0x10, 0x41, 0x20], 'sprite copy pivot centre');
    // Module VA tables agree with the verified leaves.
    assert.equal(SIGLUS_FRAME_CLOCK_VA.composeTick, 0x5fe5b0);
    assert.equal(SIGLUS_FRAME_CLOCK_VA.tickParentFold, 0x5feb70);
    assert.equal(SIGLUS_FRAME_CLOCK_VA.drawPrepTickCall, 0x5fc858);
    assert.equal(SIGLUS_FRAME_CLOCK_VA.drawPrepComposeCall, 0x5fc875);
    assert.equal(SIGLUS_FRAME_CLOCK_VA.composeRecordB, 0x638350);
    assert.equal(SIGLUS_FRAME_CLOCK_VA.composeRecordA, 0x637ef0);
    assert.equal(SIGLUS_TRANSFORM_VA.composeTick, 0x5fe5b0);
    assert.equal(SIGLUS_TRANSFORM_VA.drawPrepComposeCall, 0x5fc875);
    assert.equal(SIGLUS_TRANSFORM_VA.spriteCopy, 0x638800);
  },
);

// --- Scaled / rotated parents ----------------------------------------------

test('parent-child: scaled parent folds child position, scale and corners (0x6383b0)', () => {
  const parent = makeObject({
    name: 'parent',
    x: 100,
    y: 100,
    scale: [2000, 500],
    children: new Map([[1, makeObject({name: 'child', x: 10, y: 20})]]),
  });
  const quad = evaluateSiglusObjectFrame(parent, T0);
  const child = childOf(quad);
  // B fold about parent centreRep (0,0): (100 + 2·10, 100 + 0.5·20).
  assert.deepEqual([child.x, child.y], [120, 110]);
  assert.deepEqual([...child.scale], [2000, 500], 'child scale inherits the parent product');
  assert.deepEqual([child.placedX, child.placedY], [120, 110]);
  assertCorners(child, [
    [120, 110],
    [320, 110],
    [320, 135],
    [120, 135],
  ]);
});

test('parent-child: rotated parent (90°) folds child position and corners (0x638405)', () => {
  const parent = makeObject({
    name: 'parent',
    x: 100,
    y: 100,
    rotateZ: 900,
    children: new Map([[1, makeObject({name: 'child', x: 10, y: 0})]]),
  });
  const quad = evaluateSiglusObjectFrame(parent, T0);
  const child = childOf(quad);
  // Rz(90°) about centreRep (0,0): child offset (10,0) -> (0,10), + parent pos.
  assert.deepEqual([child.x, child.y], [100, 110]);
  assert.equal(child.rotateZ, 900, 'child rotation inherits the parent total');
  assertCorners(child, [
    [100, 110],
    [100, 210],
    [50, 210],
    [50, 110],
  ]);
});

test('parent-child: scaled+rotated parent composes scale then Z rotation (0x63843a)', () => {
  const parent = makeObject({
    name: 'parent',
    x: 100,
    y: 100,
    scale: [2000, 1000],
    rotateZ: 900,
    children: new Map([[1, makeObject({name: 'child', x: 10, y: 10})]]),
  });
  const child = childOf(evaluateSiglusObjectFrame(parent, T0));
  // Scaled offset (20,10) rotated 90° -> (-10,20), plus parent pos (100,100).
  assert.deepEqual([child.x, child.y], [90, 120]);
  assert.deepEqual([...child.scale], [2000, 1000]);
  assertCorners(child, [
    [90, 120],
    [90, 320],
    [40, 320],
    [40, 120],
  ]);
});

// --- 3D-tilted parents -----------------------------------------------------

test('parent-child: rotateX parent pitches child corners (point helper 0x703e30)', () => {
  const parent = makeObject({
    name: 'parent',
    x: 0,
    y: 0,
    rotateX: 900,
    children: new Map([[1, makeObject({name: 'child', x: 0, y: 0})]]),
  });
  const child = childOf(evaluateSiglusObjectFrame(parent, T0));
  assert.equal(child.rotateX, 900, 'child inherits total pitch');
  // Pitch 90°: the bottom edge collapses onto the pivot row (z dropped).
  assertNear(child.corners[2][1], 0, 1e-4, 'BR y pitched to the pivot row');
  assertNear(child.corners[3][1], 0, 1e-4, 'BL y pitched to the pivot row');
  assertNear(child.corners[2][0], 100, 1e-9, 'BR x unchanged by pitch');
});

test('parent-child: rotateY parent yaws child corners (point helper 0x703e30)', () => {
  const parent = makeObject({
    name: 'parent',
    x: 0,
    y: 0,
    rotateY: 900,
    children: new Map([[1, makeObject({name: 'child', x: 0, y: 0})]]),
  });
  const child = childOf(evaluateSiglusObjectFrame(parent, T0));
  assert.equal(child.rotateY, 900, 'child inherits total yaw');
  assertNear(child.corners[1][0], 0, 1e-4, 'TR x yawed to the pivot column');
  assertNear(child.corners[2][0], 0, 1e-4, 'BR x yawed to the pivot column');
  assertNear(child.corners[2][1], 50, 1e-9, 'BR y unchanged by yaw');
});

test('parent-child: parent+child pitch adds to the total (0x6384ea)', () => {
  const parent = makeObject({
    name: 'parent',
    rotateX: 450,
    children: new Map([[1, makeObject({name: 'child', rotateX: 450})]]),
  });
  const child = childOf(evaluateSiglusObjectFrame(parent, T0));
  assert.equal(child.rotateX, 900, 'rotations add component-wise across levels');
  assertNear(child.corners[2][1], 0, 1e-4, 'combined 90° pitch collapses the bottom edge');
});

// --- Multi-level nesting ---------------------------------------------------

test('parent-child: grandparent -> parent -> child folds level by level (0x5fc875)', () => {
  const leaf = makeObject({name: 'leaf', x: 10, y: 10});
  const mid = makeObject({
    name: 'mid',
    x: 10,
    y: 10,
    scale: [1000, 2000],
    centerRep: [5, 5],
    children: new Map([[2, leaf]]),
  });
  const grand = makeObject({
    name: 'grand',
    x: 100,
    y: 0,
    scale: [2000, 1000],
    children: new Map([[1, mid]]),
  });
  const quad = evaluateSiglusObjectFrame(grand, T0);
  const midQuad = childOf(quad);
  const leafQuad = childOf(midQuad);
  // Mid folded by grandparent about centreRep (0,0): (100 + 2·10, 0 + 1·10).
  assert.deepEqual([midQuad.x, midQuad.y], [120, 10]);
  assert.deepEqual([...midQuad.scale], [2000, 2000], 'mid scale is the ancestor product');
  assert.deepEqual([...midQuad.pivot], [125, 15], 'mid stage pivot includes its centreRep');
  // Leaf folded by mid about mid centreRep (5,5) with total scale (2,2):
  // (5 + 2·(10−5) + 120, 5 + 2·(10−5) + 10) = (135, 25).
  assert.deepEqual([leafQuad.x, leafQuad.y], [135, 25]);
  assert.deepEqual([...leafQuad.scale], [2000, 2000]);
  assertCorners(leafQuad, [
    [135, 25],
    [335, 25],
    [335, 125],
    [135, 125],
  ]);
});

test('parent-child: centreRep zero gives the plain product fold (pivot field +0x2c)', () => {
  const leaf = makeObject({name: 'leaf', x: 10, y: 10});
  const mid = makeObject({
    name: 'mid',
    x: 10,
    y: 10,
    scale: [1000, 2000],
    children: new Map([[2, leaf]]),
  });
  const grand = makeObject({
    name: 'grand',
    x: 100,
    y: 0,
    scale: [2000, 1000],
    children: new Map([[1, mid]]),
  });
  const leafQuad = childOf(childOf(evaluateSiglusObjectFrame(grand, T0)));
  // Pivot (0,0): (120 + 2·10, 10 + 2·10) = (140, 30).
  assert.deepEqual([leafQuad.x, leafQuad.y], [140, 30]);
  assertCorners(leafQuad, [
    [140, 30],
    [340, 30],
    [340, 130],
    [140, 130],
  ]);
});

// --- Pivot / centre offsets ------------------------------------------------

test('parent-child: parent centre does not move the fold pivot; child centreRep shifts its stage pivot', () => {
  const withCentre = evaluateSiglusObjectFrame(
    makeObject({
      name: 'parent',
      x: 100,
      y: 100,
      scale: [2000, 1000],
      center: [50, 50],
      children: new Map([[1, makeObject({name: 'child', x: 10, y: 20})]]),
    }),
    T0,
  );
  const child = childOf(withCentre);
  // Fold pivot is the parent centreRep field (+0x2c), never centre:
  // (100 + 2·10, 100 + 1·20) regardless of the parent centre.
  assert.deepEqual([child.x, child.y], [120, 120]);

  const ownRep = evaluateSiglusObjectFrame(
    makeObject({
      name: 'parent',
      x: 100,
      y: 100,
      children: new Map([[1, makeObject({name: 'child', x: 10, y: 20, centerRep: [10, 0]})]]),
    }),
    T0,
  );
  const repChild = childOf(ownRep);
  assert.deepEqual([repChild.x, repChild.y], [110, 120], 'own centreRep never shifts folded pos');
  assert.deepEqual([repChild.placedX, repChild.placedY], [110, 120]);
  assert.deepEqual(
    [...repChild.pivot],
    [120, 120],
    'centreRep shifts only the stage pivot (0x638824)',
  );
});

// --- Transparency, clip, z -------------------------------------------------

test('parent-child: transparency multiplies trunc-by-255 per level (0x638575)', () => {
  const parent = makeObject({
    name: 'parent',
    transparency: 200,
    children: new Map([[1, makeObject({name: 'child', transparency: 200})]]),
  });
  const child = childOf(evaluateSiglusObjectFrame(parent, T0));
  assert.equal(child.transparency, 156, 'trunc(200·200/255)');
  assert.equal(child.alphaByte, 156);

  const leaf = makeObject({name: 'leaf', transparency: 128});
  const mid = makeObject({
    name: 'mid',
    transparency: 255,
    children: new Map([[2, leaf]]),
  });
  const grand = makeObject({
    name: 'grand',
    transparency: 128,
    children: new Map([[1, mid]]),
  });
  const leafQuad = childOf(childOf(evaluateSiglusObjectFrame(grand, T0)));
  assert.equal(leafQuad.transparency, 64, 'trunc(trunc(255·128/255)·128/255)');
  assert.equal(leafQuad.alphaByte, 64);
});

test('parent-child: destination clips intersect, and a clipless child inherits (0x638517)', () => {
  const parent = makeObject({
    name: 'parent',
    clip: [true, 0, 0, 150, 40],
    children: new Map([
      [1, makeObject({name: 'clipped', clip: [true, 10, 10, 200, 200]})],
      [2, makeObject({name: 'plain'})],
    ]),
  });
  const quad = evaluateSiglusObjectFrame(parent, T0);
  assert.deepEqual(
    {...childOf(quad, 0).clip},
    {enabled: true, left: 10, top: 10, right: 150, bottom: 40},
    'max of lefts/tops, min of rights/bottoms',
  );
  assert.deepEqual(
    {...childOf(quad, 1).clip},
    {enabled: true, left: 0, top: 0, right: 150, bottom: 40},
    'disabled child copies the folded parent edges',
  );
});

test('parent-child: z folds with scaleZ about the parent centreRepZ (0x6383e2)', () => {
  const parent = makeObject({
    name: 'parent',
    z: 5,
    scaleZ: 2000,
    centerRep: [0, 0],
    centerRepZ: 3,
    children: new Map([[1, makeObject({name: 'child', z: 10})]]),
  });
  const child = childOf(evaluateSiglusObjectFrame(parent, T0));
  // Scaled z: 3 + (10−3)·2 = 17, plus parent z 5.
  assert.equal(child.z, 22);
  assert.equal(child.scaleZ, 2000, 'scaleZ multiplies into the total');
});

// --- Animated ancestors ----------------------------------------------------

test('parent-child: animated parent scale folds at the frozen timestamp (ch:67)', () => {
  const parent = makeObject({
    name: 'parent',
    intEvents: new Map([
      ['ch:67', intEvent({from: 1000, target: 2000, duration: 1000, endAt: T0 + 1000})],
    ]),
    children: new Map([[1, makeObject({name: 'child', x: 10, y: 10})]]),
  });
  const mid = childOf(evaluateSiglusObjectFrame(parent, T0 + 500));
  assert.deepEqual([...mid.scale], [1500, 1000], 'mid-animation parent scale is the fold input');
  assert.deepEqual([mid.x, mid.y], [15, 10]);
  assertCorners(mid, [
    [15, 10],
    [165, 10],
    [165, 60],
    [15, 60],
  ]);
  const done = childOf(evaluateSiglusObjectFrame(parent, T0 + 5000));
  assert.deepEqual([...done.scale], [1000, 1000], 'finished one-shot returns to the base scale');
  assert.deepEqual([done.x, done.y], [10, 10]);
});

// --- Hit-test alignment ----------------------------------------------------

test('parent-child hit-test: picks land on the folded corners, not the untransformed rect', () => {
  const resolve = (object, quad) => siglusHitButtonInfoForObject(object, quad);
  const scaled = makeObject({
    name: 'parent',
    x: 100,
    y: 100,
    scale: [2000, 500],
    children: new Map([[1, makeObject({name: 'child', x: 10, y: 20, button: {id: 7, group: 0}})]]),
  });
  // Folded child spans x 120..320, y 110..135.
  assert.equal(siglusHitTestDrawObjects(300, 120, [scaled], T0, resolve)?.button.id, 7);
  assert.equal(
    siglusHitTestDrawObjects(150, 145, [scaled], T0, resolve),
    null,
    'inside the untransformed rect but below the folded quad misses',
  );
  assert.equal(
    siglusHitTestDrawObjects(119, 119, [scaled], T0, resolve),
    null,
    'one pixel left of the folded quad misses',
  );
  assert.equal(
    siglusHitTestDrawObjects(300, 120, [scaled], T0, resolve, {skipTransformedChildren: true}),
    null,
    'explicit skip restores the legacy behaviour',
  );

  const rotated = makeObject({
    name: 'parent',
    x: 100,
    y: 100,
    rotateZ: 900,
    children: new Map([[1, makeObject({name: 'child', x: 10, y: 0, button: {id: 8, group: 0}})]]),
  });
  // Folded child spans x 50..100, y 110..210 (rotated quad).
  assert.equal(siglusHitTestDrawObjects(75, 160, [rotated], T0, resolve)?.button.id, 8);
  assert.equal(
    siglusHitTestDrawObjects(150, 160, [rotated], T0, resolve),
    null,
    'right of the rotated quad misses',
  );
});

// --- transforms.ts chain helpers -------------------------------------------

test('transforms chain fold matches the frame-clock leaf (0x638350 domain)', () => {
  const specs = [
    {x: 100, y: 0, scale: [2000, 1000]},
    {x: 10, y: 10, scale: [1000, 2000], centerRep: [5, 5]},
    {x: 10, y: 10},
  ];
  const folded = siglusFoldTransformRecordChain(
    specs.map((spec) => siglusTransformRecordFromSpec(spec)),
  );
  assert.deepEqual([...folded.pos], [135, 25, 0]);
  assert.deepEqual([...folded.scale], [2, 2, 1]);

  const foldedSpec = siglusFoldedTransformSpecFromChain(specs);
  assert.deepEqual([foldedSpec.x, foldedSpec.y, foldedSpec.z], [135, 25, 0]);
  assertNear(foldedSpec.scale[0], 2000, 1e-6, 'folded scaleX permille');
  assertNear(foldedSpec.scale[1], 2000, 1e-6, 'folded scaleY permille');
  const matrix = siglusObjectLocalMatrix({...foldedSpec, width: 100, height: 50});
  const tl = siglusMat4TransformPoint(matrix, [0, 0, 0]);
  const br = siglusMat4TransformPoint(matrix, [100, 50, 0]);
  assertNear(tl[0], 135, 1e-9, 'matrix TL x matches frame-clock corners');
  assertNear(tl[1], 25, 1e-9, 'matrix TL y matches frame-clock corners');
  assertNear(br[0], 335, 1e-9, 'matrix BR x matches frame-clock corners');
  assertNear(br[1], 125, 1e-9, 'matrix BR y matches frame-clock corners');
});

test('transforms compose: transparency and clip fold alongside geometry (0x638575/0x638517)', () => {
  const parent = {
    pos: [100, 0, 0],
    pivot: [0, 0, 0],
    scale: [2, 1, 1],
    rotate: [0, 0, 0],
    transparency: 200,
    clip: {enabled: true, left: 0, top: 0, right: 150, bottom: 40},
  };
  const child = {
    pos: [10, 10, 0],
    pivot: [0, 0, 0],
    scale: [1, 1, 1],
    rotate: [0, 0, 0],
    transparency: 200,
    clip: {enabled: true, left: 10, top: 10, right: 200, bottom: 200},
  };
  const composed = siglusComposeTransformRecord(parent, child);
  assert.deepEqual([...composed.pos], [120, 10, 0]);
  assert.equal(composed.transparency, 156, 'trunc(200·200/255)');
  assert.deepEqual(composed.clip, {enabled: true, left: 10, top: 10, right: 150, bottom: 40});
  assert.equal(child.transparency, 200, 'inputs are not mutated');
  assert.deepEqual(child.pos, [10, 10, 0]);
});

// --- Ownership + determinism -----------------------------------------------

test('parent-child ownership: transformed ancestors no longer force DOM ownership', () => {
  const frame = graphic();
  const child = makeObject({name: 'kid'});
  const parent = makeObject({name: 'parent', scale: [500, 1000]});
  assert.equal(siglusIsWebGlOwnedSprite(child, frame, true), true, 'folded child is GL-owned');
  assert.equal(siglusIsWebGlOwnedSprite(child, frame, false), true);
  assert.equal(
    siglusObjectIsTransformedParent(parent),
    true,
    'the hierarchy-shape helper still reports the transformed parent',
  );
  assert.equal(siglusObjectIsTransformedParent(makeObject({name: 'plain'})), false);
});

test('parent-child: same frozen timestamp evaluates identically (no wall clock)', () => {
  const parent = makeObject({
    name: 'parent',
    x: 100,
    y: 100,
    scale: [2000, 500],
    rotateZ: 450,
    children: new Map([[1, makeObject({name: 'child', x: 10, y: 20})]]),
  });
  const first = evaluateSiglusObjectFrame(parent, T0 + 250);
  const second = evaluateSiglusObjectFrame(parent, T0 + 250);
  assert.equal(
    JSON.stringify(first),
    JSON.stringify(second),
    'identical snapshot at one timestamp',
  );
  assert.ok(Object.isFrozen(first.children[0].corners), 'folded child corners are frozen');
});
