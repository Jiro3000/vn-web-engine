import assert from 'node:assert/strict';
import test from 'node:test';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {copySiglusDrawObject, emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {siglusProperty} from '../dist/engines/siglus/object-properties.js';

// Phase 7 Option B slice "10-excall-stage-object-props-all56".
//
// Closes all 56 implemented-but-untested `property` entries on surface
// `excall.stage.object` (822 corpus calls across 8 games). Every path below
// is exercised through a literal siglusProperty call site (or the player
// prototype property wrapper for the alloc/free lifecycle test), with
// defaults, int32 truncation, native clamps, bound-leaf behaviour, dirty
// gating, child nesting, back/front isolation, the allocation guard, and
// the modal-front alias.
//
// Native 1.1.141.3 (SiglusEngine.exe, objdump -d --x86-asm-syntax=intel):
// - EXCALL root resolver 0x54cf80: a leading -1 recurses on the next
//   element (idx 0 -> ecx=0 at 0x54cfd2, idx 1 -> story receiver
//   [0xae1a54] at 0x54cfef, other idx -> type-7 error at 0x54d00b).
//   Members of the resolved receiver: 0 -> stage-list dispatcher 0x566490
//   (receiver +0x614 at 0x54d16f, call at 0x54d188; idx-0 fallback
//   [0xae1a40] at 0x54d179), 1 -> stage dispatcher 0x566580 with the
//   stage receiver +0x8fc (0x54d1ec/0x54d1f2, front page), 2 -> stage
//   dispatcher 0x566580 with the stage receiver at [receiver+0x6b8]
//   (0x54d19e/0x54d1ba, back page), 3 -> +0x11f8 (0x54d224).
// - Allocation guard 0x54d089..0x54d096: when the receiver exists and its
//   allocated byte at +0x868 is clear, members outside {4,5,8,12} exit
//   silently (jump to the success return at 0x54d3ff) when the context
//   byte at [ctx+0x18] is clear, else raise the type-7 error at
//   0x54d09c. The same +0x868 allocated byte gates the EXCALL object
//   update/render pass at 0x62036b (`mov eax,[0xae1a54]` at 0x62036b,
//   `cmp byte ptr [eax+0x868],0` at 0x620370). JS mirrors the silent
//   no-op: siglusObjectAddress returns undefined for unallocated EXCALL
//   pages, siglusProperty records the path as unhandled and stores
//   nothing (the VM then falls through to its generic 0/no-op tails).
// - Object property dispatcher 0x5593a0: member index <= 0xc1 checked at
//   0x559468, `jmp [4*edx+0x55ca08]` at 0x559476. Leaves used here:
//   visible +0x36c setne (0x559528/0x559556, not in this slice's corpus
//   paths), pattern(1) +0x374 via setter 0x5ff2c0 raw store at 0x5ff37a,
//   layer(2) +0x3a0 raw at 0x559627, x(3) +0x3b0 raw at 0x55965b,
//   y(4) +0x3dc raw at 0x55968f, center_x(6) +0x434 (0x55978d),
//   center_rep_x(9) +0x4b8 (0x55988b), center_rep_y(10) +0x4e4
//   (0x5598bf), scale_x(12) +0x53c (0x559989), scale_y(13) +0x568
//   (0x5599bd), rotate_z(17) +0x618 (0x559aef), clip_use(18) +0x640 setne
//   at 0x559bb0, clip rect(19..22) +0x648/+0x674/+0x6a0/+0x6cc raw,
//   blend(46) +0x9d4 via setter 0x558d10 clamp [0,4] (cmovg at
//   0x558d2f), source_clip(149) +0x6f4 setne (0x559ce6/0x559d11) and
//   bounds(150..153) +0x6fc/+0x728/+0x754/+0x780 raw (0x559d1f..),
//   order(55) +0x39c raw at 0x5595ca, wipe_copy(56) +0x1b0 setne at
//   0x5594a8.
// - Rep lists x_rep(54) +0x9dc, y_rep(63) +0xa98 via list leaf 0x55d9f0
//   -> element leaf 0x561710: out-of-range reads push 0 (0x55dab1) and
//   sets store nothing; in-range sets store the raw dword (0x55da6a).
// - Per-object intlist f(111) at +0xccc via intlist dispatcher 0x55d3d0
//   (0x55ab9e); bound leaf 0x560da0 rejects idx<0 / idx>=size.
// - Child objects (93) recurse through the same dispatcher per level
//   (object-list receiver 0x559200, called at 0x55943c for member -5).
//
// Audit result: the JS routing in object-properties.ts (siglusStagePath
// index-0/indexed/zero-alias forms, siglusObjectAddress allocation guard
// and page split, siglusMarkObjectsDirty front-only EXCALL flag) already
// matches the native receivers above, so this slice pins the behaviour
// with tests instead of changing values.
//
// All fixtures are authored in-memory doubles; no game assets are read.

function makeObject(name, extra = {}) {
  return {
    ...emptyDrawObject(),
    name,
    visible: true,
    flags: [11, 22, 33],
    trOffsets: [200, 201, 202],
    positionOffsets: {x: [10, 11], y: [20, 21], z: [30]},
    ...extra,
  };
}

// root(5) -> child(2) -> grand(3) -> great(4), mirroring the 93 nesting.
function makeTree(prefix) {
  const great = makeObject(`${prefix}-great`);
  const grand = makeObject(`${prefix}-grand`, {children: new Map([[4, great]])});
  const child = makeObject(`${prefix}-child`, {children: new Map([[3, grand]])});
  const root = makeObject(`${prefix}-root`, {children: new Map([[2, child]])});
  return {root, child, grand, great};
}

function makeState(overrides = {}) {
  const ef = makeTree('ef'); // excall front  [65,1,2,...]  -> systemObjects
  const eb = makeTree('eb'); // excall back   [65,2,2,...]  -> systemBackObjects
  const mf = makeTree('mf'); // main front    [38,2,...]     -> objects[0]
  const mb = makeTree('mb'); // main back     [37,2,...]     -> objects[1]
  const dirtyCalls = [];
  const state = {
    game: {config: new Map(), saveKey: 'excallobj56', pack: {propertyNames: []}},
    display: {
      setObjectMaskOffset: () => 0,
      getObjectMaskOffset: () => 0,
      setMessageButtonProperty: () => 0,
      offsetMessageButton: () => {},
    },
    objects: [new Map([[5, mf.root]]), new Map([[5, mb.root]])],
    messageObjects: new Map(),
    messageFaces: new Map(),
    messageButtonOffsets: new Map(),
    systemObjects: new Map([[5, ef.root]]),
    systemBackObjects: new Map([[5, eb.root]]),
    excallAllocated: true,
    excallFlags: new Map(),
    namaeValues: new Map(),
    cgFlags: new Map(),
    system: new Map(),
    galleryFlags: new Map(),
    groupProps: new Map(),
    castAnchors: new Map(),
    stageProperties: new Map(),
    unhandledProperties: new Map(),
    markObjectsDirty: (path, moved) => dirtyCalls.push({path: [...path], moved}),
    ...overrides,
  };
  return {state, dirtyCalls, ef, eb, mf, mb};
}

const prop = (state, path, value) => siglusProperty(state, path, value);

test('excallobj56 direct front root scalars land on systemObjects only (2/4/54/111)', () => {
  const {state, dirtyCalls, ef, eb, mf, mb} = makeState();

  // layer (2, +0x3a0 raw at 0x559627) on the excall front root.
  assert.equal(prop(state, [65, 1, 2, -1, 5, 2]), 0, 'front layer default 0');
  assert.equal(prop(state, [65, 1, 2, -1, 5, 2], 9101), 9101);
  assert.equal(ef.root.layer, 9101);
  assert.equal(dirtyCalls.at(-1).moved, undefined, 'layer write uses full invalidation');
  assert.equal(prop(state, [65, 2, 2, -1, 5, 2]), 0, 'excall back layer untouched');
  assert.equal(prop(state, [38, 2, -1, 5, 2]), 0, 'main front layer untouched');
  assert.equal(prop(state, [37, 2, -1, 5, 2]), 0, 'main back layer untouched');
  assert.equal(eb.root.layer ?? 0, 0);
  assert.equal(mf.root.layer ?? 0, 0);
  assert.equal(mb.root.layer ?? 0, 0);

  // y (4, +0x3dc raw at 0x55968f) truncates and dirties with the moved object.
  assert.equal(prop(state, [65, 1, 2, -1, 5, 4]), 0, 'front y default 0');
  assert.equal(prop(state, [65, 1, 2, -1, 5, 4], 47.9), 47, 'front y truncates');
  assert.equal(dirtyCalls.at(-1).moved, ef.root, 'y write dirties with the moved object');
  const beforeY = dirtyCalls.length;
  assert.equal(prop(state, [65, 1, 2, -1, 5, 4], 47), 47);
  assert.equal(dirtyCalls.length, beforeY, 'no-op y write must not dirty');
  assert.equal(prop(state, [65, 2, 2, -1, 5, 4]), 0, 'excall back y untouched');

  // x_rep (54, +0x9dc via 0x55d9f0) root slot 1; bound leaf rejects OOB.
  assert.equal(prop(state, [65, 1, 2, -1, 5, 54, -1, 1]), 11, 'front root x_rep[1] default');
  assert.equal(prop(state, [65, 1, 2, -1, 5, 54, -1, 1], 3501), 3501);
  assert.equal(dirtyCalls.at(-1).moved, ef.root, 'x_rep change dirties with the moved object');
  assert.equal(prop(state, [65, 1, 2, -1, 5, 54, -1, 2], 66), 0, 'x_rep[size] reads 0');
  assert.equal(prop(state, [65, 1, 2, -1, 5, 54, -1, -1], 66), 0, 'x_rep[-1] reads 0');
  assert.deepEqual(ef.root.positionOffsets.x, [10, 3501], 'x_rep OOB writes never expand');
  assert.deepEqual(eb.root.positionOffsets.x, [10, 11], 'excall back x_rep untouched');

  // f (111, +0xccc via 0x55d3d0) root slot 1; bound leaf 0x560da0.
  const beforeF = dirtyCalls.length;
  assert.equal(prop(state, [65, 1, 2, -1, 5, 111, -1, 1]), 22, 'front f[1] slot value');
  assert.equal(prop(state, [65, 1, 2, -1, 5, 111, -1, 1], 99), 99);
  assert.equal(prop(state, [65, 1, 2, -1, 5, 111, -1, 3], 99), 0, 'f[size] is OOB');
  assert.equal(prop(state, [65, 1, 2, -1, 5, 111, -1, -1], 99), 0, 'f[-1] is OOB');
  assert.deepEqual(ef.root.flags, [11, 99, 33], 'f OOB writes store nothing');
  assert.equal(dirtyCalls.length, beforeF, 'f writes do not dirty the stage');
});

test('excallobj56 direct front child clip/blend and depth-2 y_rep (18/19/20/22/46/63)', () => {
  const {state, dirtyCalls, ef, eb} = makeState();
  const child = ef.child;

  // clip_use (18, +0x640 setne at 0x559bb0) normalizes; rect fields raw.
  assert.equal(prop(state, [65, 1, 2, -1, 5, 93, -1, 2, 18]), 0, 'clip_use default 0');
  assert.equal(prop(state, [65, 1, 2, -1, 5, 93, -1, 2, 18], -7), 1, 'clip_use setne normalizes');
  assert.equal(prop(state, [65, 1, 2, -1, 5, 93, -1, 2, 19], -7), -7, 'clip_x raw, no clamp');
  assert.equal(prop(state, [65, 1, 2, -1, 5, 93, -1, 2, 20], 20.9), 20, 'clip_y truncates');
  assert.equal(prop(state, [65, 1, 2, -1, 5, 93, -1, 2, 22], -2), -2, 'clip_h raw negative');
  assert.deepEqual(child.clip, [1, -7, 20, 0, -2], 'clip tuple is per-field raw, clip_w untouched');
  const beforeClip = dirtyCalls.length;
  assert.equal(prop(state, [65, 1, 2, -1, 5, 93, -1, 2, 22], -2), -2);
  assert.equal(dirtyCalls.length, beforeClip, 'no-op clip write must not dirty');
  assert.equal(eb.child.clip, undefined, 'excall back child clip untouched');

  // blend (46, +0x9d4 via setter 0x558d10): clamp [0,4] after truncation.
  assert.equal(prop(state, [65, 1, 2, -1, 5, 93, -1, 2, 46]), 0, 'blend default 0');
  assert.equal(
    prop(state, [65, 1, 2, -1, 5, 93, -1, 2, 46], 99),
    4,
    'blend clamps to 4 (0x558d2f)',
  );
  assert.equal(prop(state, [65, 1, 2, -1, 5, 93, -1, 2, 46], -1), 0, 'blend clamps below 0 to 0');
  assert.equal(prop(state, [65, 1, 2, -1, 5, 93, -1, 2, 46], 2.9), 2, 'blend truncates');

  // y_rep (63, +0xa98 via 0x55d9f0) at depth 2 (grandchild) of the front root.
  assert.equal(prop(state, [65, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 63, -1, 1]), 21, 'y_rep slot');
  assert.equal(prop(state, [65, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 63, -1, 1], 8801), 8801);
  assert.equal(
    dirtyCalls.at(-1).moved,
    ef.grand,
    'depth-2 y_rep change dirties with the moved grandchild',
  );
  assert.equal(
    prop(state, [65, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 63, -1, 2]),
    0,
    'y_rep OOB is 0',
  );
  assert.deepEqual(ef.grand.positionOffsets.y, [20, 8801], 'y_rep OOB writes never expand');
  assert.deepEqual(ef.child.positionOffsets.y, [20, 21], 'depth-2 write spares the child');
  assert.deepEqual(eb.grand.positionOffsets.y, [20, 21], 'excall back grand y_rep untouched');
});

test('excallobj56 direct back root/child scalars land on systemBackObjects only (2/56/3/4)', () => {
  const {state, dirtyCalls, ef, eb, mf} = makeState();

  // layer (2) on the excall back root.
  assert.equal(prop(state, [65, 2, 2, -1, 5, 2]), 0, 'back layer default 0');
  assert.equal(prop(state, [65, 2, 2, -1, 5, 2], 9202), 9202);
  assert.equal(eb.root.layer, 9202);
  assert.equal(prop(state, [65, 1, 2, -1, 5, 2]), 0, 'excall front layer untouched');
  assert.equal(prop(state, [37, 2, -1, 5, 2]), 0, 'main back layer untouched');

  // wipe_copy (56, +0x1b0 setne at 0x5594a8): stored boolean, never dirties.
  const beforeWipe = dirtyCalls.length;
  assert.equal(prop(state, [65, 2, 2, -1, 5, 56]), 0, 'wipe_copy default 0');
  assert.equal(prop(state, [65, 2, 2, -1, 5, 56], 5), 1, 'wipe_copy setne normalizes');
  assert.equal(eb.root.wipeCopy, true);
  assert.equal(prop(state, [65, 2, 2, -1, 5, 56], 0), 0);
  assert.equal(dirtyCalls.length, beforeWipe, 'wipe_copy writes do not invalidate the stage');
  assert.equal(prop(state, [65, 1, 2, -1, 5, 56]), 0, 'excall front wipe_copy untouched');
  assert.equal(mf.root.wipeCopy ?? false, false, 'main front wipe_copy untouched');

  // Child x (3) and y (4) on the excall back page only.
  assert.equal(prop(state, [65, 2, 2, -1, 5, 93, -1, 2, 3]), 0, 'back child x default 0');
  assert.equal(prop(state, [65, 2, 2, -1, 5, 93, -1, 2, 3], 5503), 5503);
  assert.equal(dirtyCalls.at(-1).moved, eb.child, 'back child x dirties with the moved object');
  assert.equal(prop(state, [65, 2, 2, -1, 5, 93, -1, 2, 4], 5604), 5604);
  assert.deepEqual([eb.child.x, eb.child.y], [5503, 5604]);
  assert.deepEqual([ef.child.x ?? 0, ef.child.y ?? 0], [0, 0], 'excall front child untouched');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 3]), 0, 'main back child x untouched');
});

test('excallobj56 indexed front root scalars (idx 7): pattern/layer/y/center_rep_y/rotate_z/clip_use/f', () => {
  const {state, dirtyCalls, ef, eb} = makeState();

  // pattern (1, +0x374 via 0x5ff2c0 raw store at 0x5ff37a).
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 1]), 0, 'pattern default 0');
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 1], 3901.9), 3901, 'pattern truncates raw');
  assert.equal(ef.root.pattern, 3901);
  assert.equal(prop(state, [65, 1, 2, -1, 5, 1]), 3901, 'direct and indexed forms share the page');
  assert.equal(prop(state, [65, -1, 7, 2, 2, -1, 5, 1]), 0, 'indexed back pattern untouched slot');
  assert.equal(eb.root.pattern ?? 0, 0, 'excall back pattern untouched');

  // layer (2) and y (4) through the indexed front form.
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 2], 4002), 4002);
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 4], 5204), 5204);
  assert.deepEqual([ef.root.layer, ef.root.y], [4002, 5204]);

  // center_rep_y (10, +0x4e4) preserves center_rep_x.
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 10]), 0, 'center_rep_y default 0');
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 10], 1010), 1010);
  assert.deepEqual(ef.root.centerRep, [0, 1010], 'center_rep_y write preserves center_rep_x');
  assert.equal(prop(state, [65, 1, 2, -1, 5, 9], 909), 909, 'center_rep_x direct write');
  assert.deepEqual(ef.root.centerRep, [909, 1010], 'center_rep_x write preserves center_rep_y');

  // rotate_z (17, +0x618 raw).
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 17]), 0, 'rotate_z default 0');
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 17], -45), -45, 'rotate_z raw negative');
  assert.equal(ef.root.rotateZ, -45);
  assert.equal(ef.root.rotateX ?? 0, 0, 'rotate_x untouched by rotate_z write');

  // clip_use (18, setne) on the front root through the indexed form.
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 18], -3), 1, 'indexed clip_use setne');
  assert.equal(ef.root.clip[0], 1);
  assert.equal(eb.root.clip, undefined, 'excall back root clip untouched');

  // f (111) slot 1 through the indexed form; OOB stores nothing.
  const beforeF = dirtyCalls.length;
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 111, -1, 1]), 22, 'indexed f[1] slot');
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 111, -1, 1], 2401), 2401);
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 111, -1, 3], 1), 0, 'indexed f OOB is 0');
  assert.deepEqual(ef.root.flags, [11, 2401, 33]);
  assert.equal(dirtyCalls.length, beforeF, 'indexed f writes do not dirty');
});

test('excallobj56 indexed front excall child/depth-2/depth-3 fields', () => {
  const {state, dirtyCalls, ef} = makeState();
  const child = ef.child;

  // Child y_rep (63) slot 1 and x_rep (54) slot 0 through the indexed form.
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 63, -1, 1]), 21, 'child y_rep[1]');
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 63, -1, 1], 2002), 2002);
  assert.equal(dirtyCalls.at(-1).moved, child, 'child y_rep dirties with the moved object');
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 54, -1, 0]), 10, 'child x_rep[0]');
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 54, -1, 0], 1701), 1701);
  assert.deepEqual(child.positionOffsets, {x: [1701, 11], y: [20, 2002], z: [30]});

  // Child pattern (1) raw, child x (3) raw.
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 1]), 0, 'child pattern default');
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 1], 3001), 3001);
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 3], 1903), 1903);
  assert.deepEqual([child.pattern, child.x], [3001, 1903]);

  // Child center_rep_x (9, +0x4b8) preserves center_rep_y.
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 9]), 0, 'center_rep_x default');
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 9], 2509), 2509);
  assert.deepEqual(child.centerRep, [2509, 0], 'center_rep_x write preserves center_rep_y');

  // Child scale_x (12, +0x53c): default 1000, preserves scale_y.
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 12]), 1000, 'scale_x default 1000');
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 12], 3601), 3601);
  assert.deepEqual(child.scale, [3601, 1000], 'scale_x write preserves scale_y default');

  // Child source_clip (149, +0x6f4 setne) and bounds 152/153 raw.
  const beforeSrc = dirtyCalls.length;
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 149]), 0, 'source_clip default 0');
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 149], 9), 1, 'source_clip setne');
  assert.equal(child.sourceClipEnabled, true);
  assert.equal(dirtyCalls.length, beforeSrc + 1, 'source_clip change dirties');
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 152]), 0, 'bound 152 default 0');
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 152], 4902), 4902);
  assert.deepEqual(child.sourceClipBounds, [0, 0, 4902, 0], '152 addresses bounds[2] (+0x754)');
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 153], 4803), 4803);
  assert.deepEqual(child.sourceClipBounds, [0, 0, 4902, 4803], '153 addresses bounds[3] (+0x780)');
  const beforeBound = dirtyCalls.length;
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 152], 4902), 4902);
  assert.equal(dirtyCalls.length, beforeBound, 'no-op bound write must not dirty');

  // Depth-2 grandchild x (3) / y (4) through the indexed form.
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 3], 1603), 1603);
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 4], 4304), 4304);
  assert.deepEqual([ef.grand.x, ef.grand.y], [1603, 4304]);
  assert.deepEqual([child.x, child.y ?? 0], [1903, 0], 'depth-2 writes spare the child');

  // Depth-3 scale_x (12) / scale_y (13) default 1000 and preserve per axis.
  assert.equal(
    prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 12]),
    1000,
    'depth-3 scale_x default',
  );
  assert.equal(
    prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 12], 2801),
    2801,
  );
  assert.equal(
    prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 13], 2902),
    2902,
  );
  assert.deepEqual(ef.great.scale, [2801, 2902], 'depth-3 scale axes are independent');
});

test('excallobj56 indexed back excall fields across depths (56/55/2/4/111/1/63 + grand/great)', () => {
  const {state, dirtyCalls, eb, ef} = makeState();

  // Root wipe_copy (56) setne, no dirty; order (55) raw; layer (2); y (4); f (111).
  const beforeWipe = dirtyCalls.length;
  assert.equal(prop(state, [65, -1, 7, 2, 2, -1, 5, 56]), 0, 'back wipe_copy default 0');
  assert.equal(prop(state, [65, -1, 7, 2, 2, -1, 5, 56], 4), 1, 'back wipe_copy setne');
  assert.equal(eb.root.wipeCopy, true);
  assert.equal(dirtyCalls.length, beforeWipe, 'wipe_copy writes do not dirty');
  assert.equal(prop(state, [65, -1, 7, 2, 2, -1, 5, 55]), 0, 'order default 0');
  assert.equal(prop(state, [65, -1, 7, 2, 2, -1, 5, 55], 1305), 1305);
  assert.equal(prop(state, [65, -1, 7, 2, 2, -1, 5, 55], -3), -3, 'order raw negative');
  assert.equal(prop(state, [65, -1, 7, 2, 2, -1, 5, 2], 1402), 1402);
  assert.equal(prop(state, [65, -1, 7, 2, 2, -1, 5, 4], 5104), 5104);
  assert.equal(prop(state, [65, -1, 7, 2, 2, -1, 5, 111, -1, 1]), 22, 'back f[1] slot');
  assert.equal(prop(state, [65, -1, 7, 2, 2, -1, 5, 111, -1, 1], 4001), 4001);
  assert.deepEqual(
    [eb.root.wipeCopy, eb.root.order, eb.root.layer, eb.root.y, eb.root.flags[1]],
    [true, -3, 1402, 5104, 4001],
    'indexed back root fields land together',
  );
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 55]), 0, 'indexed front order untouched');
  assert.equal(ef.root.flags[1], 22, 'excall front f untouched by back write');

  // Child pattern (1) and y_rep (63) slot 0 on the back page.
  assert.equal(prop(state, [65, -1, 7, 2, 2, -1, 5, 93, -1, 2, 1], 2201), 2201);
  assert.equal(
    prop(state, [65, -1, 7, 2, 2, -1, 5, 93, -1, 2, 63, -1, 0]),
    20,
    'back child y_rep[0]',
  );
  assert.equal(prop(state, [65, -1, 7, 2, 2, -1, 5, 93, -1, 2, 63, -1, 0], 2701), 2701);
  assert.deepEqual([eb.child.pattern, eb.child.positionOffsets.y[0]], [2201, 2701]);
  assert.equal(prop(state, [65, 1, 2, -1, 5, 93, -1, 2, 1]), 0, 'front child pattern untouched');

  // Grandchild layer (2), wipe_copy (56), x (3), y (4) on the back page.
  assert.equal(prop(state, [65, -1, 7, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 2], 4102), 4102);
  const beforeGrandWipe = dirtyCalls.length;
  assert.equal(prop(state, [65, -1, 7, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 56], 2), 1);
  assert.equal(dirtyCalls.length, beforeGrandWipe, 'grand wipe_copy writes do not dirty');
  assert.equal(prop(state, [65, -1, 7, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 3], 4503), 4503);
  assert.equal(prop(state, [65, -1, 7, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 4], 4604), 4604);
  assert.deepEqual(
    [eb.grand.layer, eb.grand.wipeCopy, eb.grand.x, eb.grand.y],
    [4102, true, 4503, 4604],
    'back grandchild fields',
  );

  // Depth-3 great blend (46) clamp on the back page.
  assert.equal(
    prop(state, [65, -1, 7, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 46], 99),
    4,
    'depth-3 back blend clamps to 4',
  );
  assert.equal(eb.great.blend, 4);
  assert.equal(
    prop(state, [65, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 46]),
    0,
    'front great blend untouched',
  );
});

test('excallobj56 zero-alias form [65,0,-1,sel,2,...] routes sel 0 to excall back, sel 1 to front', () => {
  const {state, dirtyCalls, ef, eb} = makeState();

  // Child clip fields (18..22) through sel 0 -> excall back child.
  assert.equal(prop(state, [65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 18]), 0, 'clip_use default (sel 0)');
  assert.equal(
    prop(state, [65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 18], -9),
    1,
    'clip_use setne (sel 0)',
  );
  assert.equal(prop(state, [65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 19], 3101), 3101, 'clip_x (sel 0)');
  assert.equal(prop(state, [65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 20], 3202), 3202, 'clip_y (sel 0)');
  assert.equal(prop(state, [65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 21], 3303), 3303, 'clip_w (sel 0)');
  assert.equal(prop(state, [65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 22], 3404), 3404, 'clip_h (sel 0)');
  assert.deepEqual(
    eb.child.clip,
    [1, 3101, 3202, 3303, 3404],
    'zero-alias clip tuple on back child',
  );
  assert.equal(ef.child.clip, undefined, 'excall front child clip untouched by sel 0');
  assert.equal(prop(state, [65, 1, 2, -1, 5, 93, -1, 2, 18]), 0, 'front clip_use still default');

  // sel 1 -> excall front child only.
  assert.equal(
    prop(state, [65, 0, -1, 1, 2, -1, 5, 93, -1, 2, 18], 7),
    1,
    'clip_use setne (sel 1)',
  );
  assert.deepEqual(ef.child.clip, [1, 0, 0, 0, 0], 'zero-alias sel 1 writes front child clip_use');
  assert.deepEqual(eb.child.clip, [1, 3101, 3202, 3303, 3404], 'back child clip kept');
  assert.equal(prop(state, [65, 0, -1, 1, 2, -1, 5, 93, -1, 2, 19], 3105), 3105, 'clip_x (sel 1)');
  assert.deepEqual(ef.child.clip, [1, 3105, 0, 0, 0]);

  // Depth-2 pattern (1) through sel 0 -> back grandchild only.
  assert.equal(
    prop(state, [65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 1]),
    0,
    'depth-2 pattern default',
  );
  assert.equal(prop(state, [65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 1], 1501), 1501);
  assert.equal(eb.grand.pattern, 1501);
  assert.equal(
    prop(state, [65, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 1]),
    0,
    'front grand pattern untouched',
  );
  assert.equal(
    prop(state, [65, 0, -1, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 1], 1502),
    1502,
    'depth-2 pattern (sel 1)',
  );
  assert.equal(ef.grand.pattern, 1502);
  assert.equal(eb.grand.pattern, 1501, 'back grand pattern kept after sel 1 write');

  // Depth-2 center_x (6) through sel 0 preserves center_y.
  assert.equal(
    prop(state, [65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 6]),
    0,
    'center_x default',
  );
  assert.equal(prop(state, [65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 6], 5006), 5006);
  assert.deepEqual(eb.grand.center, [5006, 0], 'center_x write preserves center_y');
  assert.equal(dirtyCalls.at(-1).moved, undefined, 'center_x uses full invalidation');
});

test('excallobj56 indexed-zero form [65,-1,0,0,-1,sel,2,...] routes to the main stages', () => {
  const {state, ef, eb, mf, mb} = makeState();

  // sel 0 -> main back (37) root: layer (2), order (55), wipe_copy (56).
  assert.equal(prop(state, [65, -1, 0, 0, -1, 0, 2, -1, 5, 2]), 0, 'main back layer default');
  assert.equal(prop(state, [65, -1, 0, 0, -1, 0, 2, -1, 5, 2], 2002), 2002);
  assert.equal(mb.root.layer, 2002, 'indexed-zero sel 0 writes the main back root');
  assert.equal(
    prop(state, [65, 2, 2, -1, 5, 2]),
    0,
    'excall back layer untouched (no allocation alias)',
  );
  assert.equal(prop(state, [65, -1, 0, 0, -1, 0, 2, -1, 5, 55], 2105), 2105, 'main back order');
  assert.equal(mb.root.order, 2105);
  assert.equal(prop(state, [65, -1, 0, 0, -1, 0, 2, -1, 5, 56], 3), 1, 'main back wipe_copy setne');
  assert.equal(mb.root.wipeCopy, true);
  assert.equal(eb.root.wipeCopy ?? false, false, 'excall back wipe_copy untouched');

  // sel 1 -> main front (38) root only.
  assert.equal(
    prop(state, [65, -1, 0, 0, -1, 1, 2, -1, 5, 2], 2003),
    2003,
    'main front layer (sel 1)',
  );
  assert.equal(mf.root.layer, 2003);
  assert.equal(mb.root.layer, 2002, 'main back layer kept after sel 1 write');
  assert.equal(
    prop(state, [65, -1, 0, 0, -1, 1, 2, -1, 5, 55], 2106),
    2106,
    'main front order (sel 1)',
  );
  assert.equal(mf.root.order, 2106);
  assert.equal(
    prop(state, [65, -1, 0, 0, -1, 1, 2, -1, 5, 56], 1),
    1,
    'main front wipe_copy (sel 1)',
  );
  assert.equal(mf.root.wipeCopy, true);
  assert.equal(ef.root.layer ?? 0, 0, 'excall front layer untouched by indexed-zero forms');
  assert.equal(ef.root.wipeCopy ?? false, false, 'excall front wipe_copy untouched');

  // The [65,-1,0,1|2,2,...] spellings alias the same main pages (0x54d0cc).
  assert.equal(prop(state, [65, -1, 0, 1, 2, -1, 5, 1], 5101), 5101, 'idx0 front-member pattern');
  assert.equal(mf.root.pattern, 5101, 'idx0 member 1 writes the main front root');
  assert.equal(prop(state, [65, 1, 2, -1, 5, 1]), 0, 'excall front pattern untouched');
  assert.equal(prop(state, [65, -1, 0, 2, 2, -1, 5, 1], 5102), 5102, 'idx0 back-member pattern');
  assert.equal(mb.root.pattern, 5102, 'idx0 member 2 writes the main back root');

  // Index-0 routing bypasses the EXCALL allocation guard (native ecx=0
  // recurse at 0x54cfd2, guard skipped at 0x54d087): with EXCALL freed the
  // main-stage spellings still land, the excall spellings do not.
  const freed = makeState({
    excallAllocated: false,
    systemObjects: undefined,
    systemBackObjects: undefined,
  });
  assert.equal(
    prop(freed.state, [65, -1, 0, 0, -1, 0, 2, -1, 5, 2], 6002),
    6002,
    'idx0 sel 0 still writes main back while excall is freed',
  );
  assert.equal(freed.mb.root.layer, 6002);
  assert.equal(
    prop(freed.state, [65, -1, 0, 1, 2, -1, 5, 2], 6003),
    6003,
    'idx0 member 1 still writes main front while excall is freed',
  );
  assert.equal(freed.mf.root.layer, 6003);
  // Freed EXCALL reads take the native guard success tail (0x54d3ff):
  // zero result slot, handled — never undefined/unhandled.
  assert.equal(prop(freed.state, [65, 1, 2, -1, 5, 2]), 0, 'excall front guarded while freed');
  assert.equal(freed.state.systemObjects, undefined, 'guarded read materializes no page');
});

test('excallobj56 allocation guard: unallocated excall forms store nothing and create no pages', () => {
  const {state, ef} = makeState({
    excallAllocated: false,
    systemObjects: undefined,
    systemBackObjects: undefined,
    systemCallActive: false,
  });

  // Direct, indexed and zero-alias spellings are all guarded (0x54d089):
  // the native dispatcher jumps to the success tail 0x54d3ff, so reads
  // yield the zero result slot and writes echo without storing — handled
  // forms, never undefined and never unhandled telemetry.
  assert.equal(prop(state, [65, 1, 2, -1, 5, 2]), 0, 'unallocated front layer get');
  assert.equal(prop(state, [65, 1, 2, -1, 5, 2], 9), 9, 'unallocated front layer set');
  assert.equal(prop(state, [65, 2, 2, -1, 5, 56], 1), 1, 'unallocated back wipe set');
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 2], 9), 9, 'unallocated indexed set');
  assert.equal(prop(state, [65, -1, 7, 2, 2, -1, 5, 93, -1, 2, 3], 9), 9, 'unallocated child x set');
  assert.equal(prop(state, [65, 0, -1, 0, 2, -1, 5, 2], 9), 9, 'unallocated zero-alias set');
  assert.equal(state.systemObjects, undefined, 'guarded writes create no front page');
  assert.equal(state.systemBackObjects, undefined, 'guarded writes create no back page');
  assert.equal(ef.root.layer ?? 0, 0, 'detached front tree untouched');
  assert.equal(state.unhandledProperties.size, 0, 'guarded forms are handled, not unhandled');
  assert.equal(
    state.unhandledProperties.has('65.1.2.-1.*.2'),
    false,
    'guarded front layer is not recorded as unhandled',
  );

  // A live system call bypasses the guard and materializes the pages on
  // demand (siglusObjectAddress ??= page creation), per the JS contract
  // exercised by the syscom paths.
  state.systemCallActive = true;
  assert.equal(prop(state, [65, 1, 2, -1, 5, 2], 9), 9, 'system-call front layer set');
  assert.ok(state.systemObjects instanceof Map, 'front page materialized');
  assert.equal(state.systemObjects.get(5).layer, 9);
  assert.equal(prop(state, [65, 2, 2, -1, 5, 2], 3), 3, 'system-call back layer set');
  assert.ok(state.systemBackObjects instanceof Map, 'back page materialized');
  assert.equal(state.systemBackObjects.get(5).layer, 3);
  assert.equal(state.systemObjects.get(5).layer, 9, 'front page kept its own layer');

  // Once allocated, the same writes land without the system-call flag.
  state.systemCallActive = false;
  state.excallAllocated = true;
  assert.equal(prop(state, [65, 1, 2, -1, 5, 2], 10), 10, 'allocated front layer set');
  assert.equal(prop(state, [65, 1, 2, -1, 5, 2]), 10);
});

test('excallobj56 player alloc/free lifecycle gates excall object properties', async () => {
  const player = Object.assign(Object.create(SiglusPlayer.prototype), {
    game: {config: new Map([['FLAG.CNT', '4']]), saveKey: 'excallobj56', pack: {propertyNames: []}},
    display: {
      clearSystemObjects: () => {},
      syncObjectButtonGroups: () => {},
      showSystemObjects: async () => {},
      updateSystemObjectPositions: async () => false,
      setObjectMaskOffset: () => 0,
      getObjectMaskOffset: () => 0,
      setMessageButtonProperty: () => 0,
      offsetMessageButton: () => {},
    },
    excallAllocated: false,
    systemObjects: undefined,
    systemBackObjects: undefined,
    systemFrontObjects: undefined,
    systemFrontObjectsDirty: false,
    systemObjectsDirty: false,
    systemObjectMoves: undefined,
    excallFlags: new Map(),
    excallFlagSize: undefined,
    excallJoypadModeOverride: -1,
    worldsByPage: new Map(),
    stageEffects: new Map(),
    systemCounters: new Map(),
    sceneCounters: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
    backButtonGroups: new Map(),
    decisions: new Map(),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    groupProps: new Map(),
    pendingButtonCalls: [],
    waitingForPage: false,
    objects: [new Map(), new Map()],
    messageObjects: new Map(),
    messageFaces: new Map(),
    messageButtonOffsets: new Map(),
    namaeValues: new Map(),
    cgFlags: new Map(),
    system: new Map(),
    galleryFlags: new Map(),
    castAnchors: new Map(),
    stageProperties: new Map(),
    unhandledProperties: new Map(),
    systemFont: undefined,
    renderObjects: async () => {},
    nextInput: async () => 0,
    releaseUnusedObjectMovies: () => {},
  });
  const pprop = (path, value) => SiglusPlayer.prototype.property.call(player, path, value);
  const cmd = (path, ...args) => player.command({path, args, named: []});

  // Before alloc ([65,4]): excall object properties are guarded no-ops.
  assert.equal(pprop([65, 1, 2, -1, 5, 2], 9), 9, 'pre-alloc front layer guarded (echo, no store)');
  assert.equal(player.systemObjects, undefined, 'pre-alloc creates no page');

  // alloc: fresh front/back pages, writes land and stay page-isolated.
  assert.equal(await cmd([65, 4]), 0, 'excall alloc command');
  assert.equal(player.excallAllocated, true);
  assert.ok(player.systemObjects instanceof Map, 'alloc creates the front page');
  assert.ok(player.systemBackObjects instanceof Map, 'alloc creates the back page');
  assert.equal(pprop([65, 1, 2, -1, 5, 2], 9), 9, 'front layer after alloc');
  assert.equal(pprop([65, 2, 2, -1, 5, 2], 3), 3, 'back layer after alloc');
  assert.equal(player.systemObjects.get(5).layer, 9, 'front page holds its layer');
  assert.equal(player.systemBackObjects.get(5).layer, 3, 'back page holds its layer');
  assert.equal(pprop([65, -1, 3, 1, 2, -1, 5, 3], 44), 44, 'indexed front x after alloc');
  assert.equal(pprop([65, 1, 2, -1, 5, 3]), 44, 'direct front x reads the indexed write');

  // free ([65,5]): pages dropped, guard closes again.
  assert.equal(await cmd([65, 5]), 0, 'excall free command');
  assert.equal(player.excallAllocated, false);
  assert.equal(player.systemObjects, undefined, 'free drops the front page');
  assert.equal(player.systemBackObjects, undefined, 'free drops the back page');
  assert.equal(pprop([65, 1, 2, -1, 5, 2], 7), 7, 'post-free front layer guarded (echo, no store)');
  assert.equal(player.systemObjects, undefined, 'post-free write materializes nothing');

  // Re-alloc starts from empty pages: previous objects are gone.
  assert.equal(await cmd([65, 4]), 0, 'excall re-alloc command');
  assert.equal(pprop([65, 1, 2, -1, 5, 2]), 0, 're-alloc front layer back to default');
  assert.equal(player.systemObjects.get(5), undefined, 're-alloc page starts empty');
});

test('excallobj56 modal front isolation: indexed-zero front writes land on the modal page', () => {
  const modal = makeTree('modal');
  const {state, mf} = makeState({
    excallAllocated: false,
    systemObjects: undefined,
    systemBackObjects: undefined,
    systemFrontObjects: new Map([[5, modal.root]]),
    mainFrameActionDepth: 1,
    systemCallDepth: 0,
  });

  // While the frame-action depth differs (modal/system context), the
  // main-front receiver is the modal page (siglusModalFrontObjects).
  assert.equal(prop(state, [65, -1, 0, 0, -1, 1, 2, -1, 5, 2], 7201), 7201, 'idx0 sel1 layer');
  assert.equal(modal.root.layer, 7201, 'indexed-zero front write lands on the modal root');
  assert.equal(mf.root.layer ?? 0, 0, 'main front root untouched while modal is live');
  assert.equal(prop(state, [38, 2, -1, 5, 2], 7202), 7202, 'direct main-front layer');
  assert.equal(modal.root.layer, 7202, 'direct [38,2] also resolves to the modal page');
  assert.equal(mf.root.layer ?? 0, 0, 'main front root still untouched');

  // The excall front page stays guarded in modal context (no systemObjects).
  assert.equal(prop(state, [65, 1, 2, -1, 5, 2], 7203), 7203, 'excall front guarded (echo, no store)');
  assert.equal(state.systemObjects, undefined, 'modal context creates no excall page');
  assert.equal(modal.root.layer, 7202, 'guarded excall write spares the modal root');

  // Equal depths retire the modal alias: [38,2] writes the main front page.
  state.mainFrameActionDepth = 0;
  assert.equal(prop(state, [38, 2, -1, 5, 2], 7204), 7204, 'main-front layer after modal ends');
  assert.equal(mf.root.layer, 7204, 'main front root now receives the write');
  assert.equal(modal.root.layer, 7202, 'modal root kept its last value');
});

test('excallobj56 missing roots and intermediates in excall pages', () => {
  const {state, eb} = makeState();

  // Missing root child: reads 0, writes echo the value, nothing materializes.
  assert.equal(prop(state, [65, 1, 2, -1, 99, 93, -1, 2, 3]), 0, 'missing parent child x reads 0');
  assert.equal(prop(state, [65, 1, 2, -1, 99, 93, -1, 2, 3], 5), 5, 'missing parent write echoes');
  assert.equal(state.systemObjects.has(99), false, 'missing root is not materialized');
  assert.equal(
    prop(state, [65, 2, 2, -1, 99, 93, -1, 2, 56]),
    0,
    'missing back parent wipe reads 0',
  );
  assert.equal(prop(state, [65, 2, 2, -1, 99, 93, -1, 2, 56], 1), 1, 'missing back parent echoes');
  assert.equal(state.systemBackObjects.has(99), false, 'missing back root not materialized');

  // Missing intermediate child at depth 2: blend write stores nothing.
  assert.equal(
    prop(state, [65, 2, 2, -1, 5, 93, -1, 99, 93, -1, 3, 46]),
    0,
    'missing intermediate reads 0',
  );
  assert.equal(prop(state, [65, 2, 2, -1, 5, 93, -1, 99, 93, -1, 3, 46], 99), 99);
  assert.equal(eb.child.children.has(99), false, 'missing intermediate not created');

  // A write to a missing ROOT object materializes it in that page only.
  assert.equal(prop(state, [65, 1, 2, -1, 9, 2], 8009), 8009, 'missing root layer write');
  assert.equal(state.systemObjects.get(9).layer, 8009, 'front root object was created');
  assert.equal(state.systemBackObjects.has(9), false, 'back page gained no root');
  // The created object has an empty flag list: f[0] is out of bounds.
  assert.equal(prop(state, [65, 1, 2, -1, 9, 111, -1, 0], 5), 0, 'created root f[0] is OOB');
  assert.equal(prop(state, [65, 1, 2, -1, 9, 111, -1, 0]), 0, 'created root f[0] reads 0');
});

test('excallobj56 rep offset-event cancellation and dirty gating on excall children', () => {
  const {state, dirtyCalls, ef, eb} = makeState();
  const ev = {from: 0, started: 0, time: {duration: 100}};

  // x_rep (54) indexed front child: a same-value write still cancels a
  // live offset event and dirties with full invalidation (moved undefined).
  ef.child.offsetEvents = {x: new Map([[0, ev]])};
  const before = dirtyCalls.length;
  assert.equal(
    prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 54, -1, 0], 10),
    10,
    'same-value rep write',
  );
  assert.equal(ef.child.offsetEvents.x.has(0), false, 'rep write cancels the slot event');
  assert.equal(dirtyCalls.length, before + 1, 'event cancellation dirties');
  assert.equal(dirtyCalls.at(-1).moved, undefined, 'event cancellation uses full invalidation');

  // y_rep (63) indexed back child: changed write cancels its event too and
  // dirties with full invalidation.
  eb.child.offsetEvents = {y: new Map([[0, ev]])};
  assert.equal(prop(state, [65, -1, 7, 2, 2, -1, 5, 93, -1, 2, 63, -1, 0], 2702), 2702);
  assert.equal(eb.child.offsetEvents.y.has(0), false, 'back y_rep write cancels the slot event');
  assert.equal(dirtyCalls.at(-1).moved, undefined);

  // Without an event, a same-value rep write is a clean no-op.
  const beforeNoop = dirtyCalls.length;
  assert.equal(prop(state, [65, -1, 7, 2, 2, -1, 5, 93, -1, 2, 63, -1, 0], 2702), 2702);
  assert.equal(dirtyCalls.length, beforeNoop, 'same-value rep write without event must not dirty');

  // OOB rep writes on excall children never dirty and never expand.
  assert.equal(
    prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 54, -1, 2], 66),
    0,
    'x_rep OOB is 0',
  );
  assert.equal(dirtyCalls.length, beforeNoop, 'OOB rep write must not dirty');
  assert.deepEqual(ef.child.positionOffsets.x, [10, 11]);
});

test('excallobj56 real markObjectsDirty leaf: front excall/main-front set flags, back pages do not', () => {
  const {state, ef, eb, mf} = makeState();
  delete state.markObjectsDirty; // the shared leaf runs
  state.systemObjectsDirty = false;
  state.systemObjectMoves = undefined;
  state.objectsDirty = false;
  state.objectMoves = undefined;

  // Front excall x write: system dirty flag + move set with the root object.
  assert.equal(prop(state, [65, 1, 2, -1, 5, 3], 9003), 9003);
  assert.equal(state.systemObjectsDirty, true, 'front excall x dirties the system page');
  assert.deepEqual([...state.systemObjectMoves], [ef.root], 'move set tracks the front root');
  assert.equal(state.objectsDirty, false, 'main pages untouched by front excall write');
  state.systemObjectsDirty = false;
  state.systemObjectMoves = undefined;

  // Back excall x write: neither the system-front nor the main dirty flags
  // move (the back page is snapshot-only until a wipe copies it, cf. the
  // wipe pipeline); the field still stores.
  assert.equal(prop(state, [65, 2, 2, -1, 5, 3], 9004), 9004);
  assert.equal(eb.root.x, 9004, 'back excall x stored');
  assert.equal(state.systemObjectsDirty, false, 'back excall write leaves system dirty alone');
  assert.equal(state.objectsDirty, false, 'back excall write leaves main dirty alone');

  // Indexed-zero front x write aliases the main front page: main dirty set.
  assert.equal(prop(state, [65, -1, 0, 1, 2, -1, 5, 3], 9005), 9005);
  assert.equal(mf.root.x, 9005, 'idx0 front x lands on the main front root');
  assert.equal(state.objectsDirty, true, 'idx0 front write dirties the main page');
  assert.deepEqual([...state.objectMoves], [mf.root], 'main move set tracks the front root');
  assert.equal(state.systemObjectsDirty, false, 'system page untouched by idx0 write');
});

test('excallobj56 int32 extremes, truncation and clamp edges on excall fields', () => {
  const {state, eb} = makeState();

  // Raw x (3) on the excall back child wraps in int32 like the dword store.
  assert.equal(
    prop(state, [65, 2, 2, -1, 5, 93, -1, 2, 3], 2147483647),
    2147483647,
    'INT32_MAX stores',
  );
  assert.equal(
    prop(state, [65, 2, 2, -1, 5, 93, -1, 2, 3], 2147483648),
    -2147483648,
    'wraps to INT32_MIN',
  );
  assert.equal(prop(state, [65, 2, 2, -1, 5, 93, -1, 2, 3], -2147483649), 2147483647, 'wraps back');
  assert.equal(prop(state, [65, 2, 2, -1, 5, 93, -1, 2, 3], 0x100000005), 5, 'x wraps modulo 2^32');

  // Blend (46) at depth 3 on the indexed back page: clamp after truncation.
  const deepBlend = [65, -1, 7, 2, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 46];
  assert.equal(prop(state, deepBlend, 99), 4, 'deep blend clamps high');
  assert.equal(prop(state, deepBlend, -5), 0, 'deep blend clamps low');
  assert.equal(prop(state, deepBlend, 3.9), 3, 'deep blend truncates');
  assert.equal(eb.great.blend, 3);

  // clip_h (22) through the zero-alias form truncates toward zero.
  assert.equal(prop(state, [65, 0, -1, 0, 2, -1, 5, 93, -1, 2, 22], -2.9), -2, 'clip_h truncates');

  // scale_x (12) indexed front child truncates toward zero.
  assert.equal(prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 12], 500.9), 500, 'scale truncates');
});

test('excallobj56 copy isolation: copied excall front tree ignores later property writes', () => {
  const {state, ef} = makeState();
  assert.equal(prop(state, [65, 1, 2, -1, 5, 93, -1, 2, 46], 2), 2, 'child blend = 2');
  assert.equal(prop(state, [65, 1, 2, -1, 5, 93, -1, 2, 19], 111), 111, 'child clip_x = 111');
  assert.equal(
    prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 152], 555),
    555,
    'child bound = 555',
  );

  const copied = copySiglusDrawObject({}, ef.root);
  assert.notEqual(copied, ef.root, 'copy is a new root object');
  assert.notEqual(copied.children.get(2), ef.child, 'copy child is a new object');

  // Mutating the original through properties must not leak into the copy.
  assert.equal(prop(state, [65, 1, 2, -1, 5, 93, -1, 2, 46], 4), 4, 'original blend -> 4');
  assert.equal(prop(state, [65, 1, 2, -1, 5, 93, -1, 2, 19], 999), 999, 'original clip_x -> 999');
  assert.equal(
    prop(state, [65, -1, 7, 1, 2, -1, 5, 93, -1, 2, 152], 556),
    556,
    'original bound -> 556',
  );
  const copiedChild = copied.children.get(2);
  assert.equal(copiedChild.blend, 2, 'copied blend keeps pre-copy value');
  assert.equal(copiedChild.clip[1], 111, 'copied clip_x keeps pre-copy value');
  assert.equal(copiedChild.sourceClipBounds[2], 555, 'copied bound keeps pre-copy value');
});
