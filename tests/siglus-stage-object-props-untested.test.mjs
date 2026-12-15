import assert from 'node:assert/strict';
import test from 'node:test';
import {
  copySiglusDrawObject,
  emptyDrawObject,
  serializeDrawObject,
} from '../dist/engines/siglus/object-events.js';
import {siglusProperty} from '../dist/engines/siglus/object-properties.js';
import {siglusDeserializeDrawObject} from '../dist/engines/siglus/save-slots.js';

// Phase 7 Option B slice "06-stage-object-props-all70".
//
// Closes all 70 implemented-but-untested `property` entries on surface
// `stage.object` (706 corpus calls across 8 games). Every path below is
// exercised through a literal siglusProperty call site, with defaults,
// int32 truncation, native clamps, bound-leaf behaviour, dirty gating,
// child/root routing, stage (49) routing, and save/load round-trips.
//
// Native 1.1.141.3 (SiglusEngine.exe, objdump -d --x86-asm-syntax=intel):
// - Object property dispatcher 0x5593a0: member index <= 0xc1 tested at
//   0x559468, `jmp [4*edx+0x55ca08]` at 0x559476. Jump-table leaves used
//   here: visible(0) +0x36c setne at 0x559528/0x559556; pattern(1) +0x374
//   setter 0x5ff2c0 storing the raw dword at 0x5ff37a; layer(2) +0x3a0 raw
//   at 0x5595fe; x(3) +0x3b0 raw at 0x559632; y(4) +0x3dc raw at 0x559666;
//   center_x(6) +0x434 at 0x55978d; center_y(7) +0x460 at 0x5597c1;
//   center_rep_x(9) +0x4b8 at 0x55988b; center_rep_y(10) +0x4e4 at
//   0x5598bf; scale_x(12) +0x53c at 0x559989; scale_y(13) +0x568 at
//   0x5599bd; rotate_x(15) +0x5c0 at 0x559a87; rotate_z(17) +0x618 at
//   0x559aef; clip_use(18) +0x640 setne at 0x559bb0; clip rect(19..22)
//   +0x648/+0x674/+0x6a0/+0x6cc raw at 0x559bbe..0x559c83;
//   color_rate(23) +0x90c via clamp setter 0x558c50 called at 0x55a039;
//   transparency(27) +0x7ac via 0x558ad0 (js->0 at 0x558ad8, cmovg 0xff
//   at 0x558aef); mono(28) +0x7d8 via 0x558b00; bright(30) +0x830 via
//   0x558b60 (leaf 0x559f05); dark(31) +0x85c via 0x558b90 (leaf 0x559f3a);
//   blend(46) +0x9d4 via 0x558d10 (dword arg at 0x558d13, cmovg 4 at
//   0x558d2f); order(55) +0x39c raw at 0x5595ca; tonecurve_no(109) +0x9bc
//   raw at 0x55a116; source-clip bound(152) +0x754 raw store at 0x559db0.
// - Rep lists x_rep(54) +0x9dc (leaf call at 0x5596e0), y_rep(63) +0xa98
//   (0x5596ff), tr_rep(141) +0xc10 (0x559e8e) all go through list leaf
//   0x55d9f0 -> element leaf 0x561710: js at 0x561743 and count jle at
//   0x56175e yield NULL out of range; 0x55d9f0 then pushes int 0 for a
//   get (0x55dab1) and stores nothing for a set; in-range set stores the
//   raw dword at [ecx+0x4] (0x55da6a).
// - Per-object intlist f(111) at +0xccc via intlist dispatcher 0x55d3d0
//   (0x55abb6); bound leaf 0x560da0 rejects idx<0 / idx>=size.
// - wipe_copy(56) +0x1b0 setne at 0x5594a8.
// - Stage-list dispatch 0x566490 -> element leaf 0x567060 -> stage
//   dispatcher 0x566580 (member 2 at 0x5665c3 -> object-list receiver
//   0x559200) -> object dispatcher 0x5593a0; JS siglusStagePath maps
//   stage index 0 to back (37) and 1 to front (38).
// - Child objects (93) recurse through the same dispatcher per level.
//
// Audit result: the JS branches in object-properties.ts already store
// exactly these fields with these clamps/defaults/bounds, so this slice
// pins the behaviour with tests instead of changing values (dirty
// invalidation is JS-internal and already pinned per property family).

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

function makeTree() {
  const great = makeObject('great');
  const grand = makeObject('grand', {children: new Map([[4, great]])});
  const child = makeObject('child', {children: new Map([[3, grand]])});
  const root = makeObject('root', {children: new Map([[2, child]])});
  return {root, child, grand, great};
}

function makeState() {
  const back = makeTree();
  const front = makeTree();
  const dirtyCalls = [];
  const state = {
    game: {config: new Map(), saveKey: 'stageobj70', pack: {propertyNames: []}},
    display: {
      setObjectMaskOffset: () => 0,
      getObjectMaskOffset: () => 0,
      setMessageButtonProperty: () => 0,
      offsetMessageButton: () => {},
    },
    // objects[0] is the front page (38), objects[1] the back page (37).
    objects: [new Map([[5, front.root]]), new Map([[5, back.root]])],
    messageObjects: new Map(),
    messageFaces: new Map(),
    messageButtonOffsets: new Map(),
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
  };
  return {state, dirtyCalls, back, front};
}

const prop = (state, path, value) => siglusProperty(state, path, value);

test('stageobj70 back child scalars: raw int32, defaults, dirty gating (3/4/7/12/13/15/17)', () => {
  const {state, dirtyCalls, back, front} = makeState();
  const child = back.child;

  // x (3, +0x3b0 raw at 0x55965b): truncation toward zero, int32 wrap, moved=object.
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 3]), 0, 'x default 0');
  assert.equal(
    prop(state, [37, 2, -1, 5, 93, -1, 2, 3], 3.9),
    3,
    'x truncates like the dword store',
  );
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 3], 0x100000005), 5, 'x wraps in int32');
  assert.equal(dirtyCalls.length, 2);
  assert.equal(dirtyCalls.at(-1).moved, child, 'x write dirties with the moved object');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 3], -3.9), -3);
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 3], -3), -3);
  assert.equal(dirtyCalls.length, 3, 'no-op x write must not dirty');
  // Root and front child x are independent receivers.
  assert.equal(prop(state, [37, 2, -1, 5, 3]), 0, 'back root x untouched by child x');
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 3]), 0, 'front child x untouched');

  // y (4, +0x3dc raw at 0x55968f).
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 4]), 0, 'y default 0');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 4], 42), 42);
  assert.equal(back.child.y, 42);
  assert.equal(prop(state, [37, 2, -1, 5, 4]), 0, 'back root y untouched');

  // center_y (7, +0x460 at 0x5597ea): preserves center_x, dirties only on change.
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 7]), 0, 'center_y default 0');
  const beforeCenter = dirtyCalls.length;
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 7], 7), 7);
  assert.deepEqual(child.center, [0, 7], 'center_y write preserves center_x');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 7], 7), 7);
  assert.equal(dirtyCalls.length, beforeCenter + 1, 'no-op center_y write must not dirty');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 6], 5), 5, 'center_x write after center_y');
  assert.deepEqual(child.center, [5, 7], 'center_x write preserves center_y');

  // scale_x/scale_y (12/13, +0x53c/+0x568): defaults 1000, per-axis preserve.
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 12]), 1000, 'scale_x default 1000');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 13]), 1000, 'scale_y default 1000');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 12], 500), 500);
  assert.equal(dirtyCalls.at(-1).moved, undefined, 'non-patchable scale_x uses full invalidation');
  assert.deepEqual(child.scale, [500, 1000], 'scale_x write preserves scale_y default');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 13], 250), 250);
  assert.deepEqual(child.scale, [500, 250]);
  const beforeScale = dirtyCalls.length;
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 12], 500), 500);
  assert.equal(dirtyCalls.length, beforeScale, 'no-op scale_x write must not dirty');

  // rotate_x (15, +0x5c0) and rotate_z (17, +0x618) are independent raw dwords.
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 15]), 0, 'rotate_x default 0');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 15], 90), 90);
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 17]), 0, 'rotate_z default 0');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 17], -45), -45);
  assert.equal(dirtyCalls.at(-1).moved, undefined, 'non-patchable rotate_z uses full invalidation');
  assert.equal(child.rotateX, 90, 'rotate_z write preserves rotate_x');
  assert.equal(front.child.rotateX, undefined, 'front child rotate untouched');
});

test('stageobj70 back child clip/blend/wipe/tonecurve/rep/tr lists (18..22/46/54/56/109/141)', () => {
  const {state, dirtyCalls, back} = makeState();
  const child = back.child;

  // clip_use (18, +0x640 setne at 0x559bb0) normalizes; rect (19..22) raw.
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 18]), 0, 'clip_use default 0');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 18], -7), 1, 'clip_use setne normalizes');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 18], 0), 0);
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 19], -7), -7, 'clip_x raw, no clamp');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 20], 20.9), 20, 'clip_y truncates');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 21], 300), 300, 'clip_w raw above 255');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 22], -2), -2, 'clip_h raw negative');
  assert.deepEqual(child.clip, [0, -7, 20, 300, -2], 'clip tuple is per-field raw');
  const beforeClip = dirtyCalls.length;
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 21], 300), 300);
  assert.equal(dirtyCalls.length, beforeClip, 'no-op clip write must not dirty');

  // blend (46, +0x9d4 via setter 0x558d10): clamp [0,4] after int32 truncation.
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 46]), 0, 'blend default 0');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 46], 99), 4, 'blend clamps to 4 (0x558d2f)');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 46], -1), 0, 'blend clamps below 0 to 0');
  assert.equal(
    prop(state, [37, 2, -1, 5, 93, -1, 2, 46], 2.9),
    2,
    'blend truncates like the dword arg',
  );
  const beforeBlend = dirtyCalls.length;
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 46], 99), 4);
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 46], 99), 4);
  assert.equal(dirtyCalls.length, beforeBlend + 1, 'clamped no-op blend write must not dirty');

  // wipe_copy (56, +0x1b0 setne at 0x5594a8): stored boolean, never dirties.
  const beforeWipe = dirtyCalls.length;
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 56]), 0, 'wipe_copy default 0');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 56], 5), 1, 'wipe_copy setne normalizes');
  assert.equal(child.wipeCopy, true);
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 56], 0), 0);
  assert.equal(dirtyCalls.length, beforeWipe, 'wipe_copy writes do not invalidate the stage');

  // tonecurve_no (109, +0x9bc raw at 0x55a13f..0x55a146): default -1, no clamp.
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 109]), -1, 'tonecurve default -1');
  const beforeToneChange = dirtyCalls.length;
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 109], 7.9), 7, 'tonecurve truncates');
  assert.equal(dirtyCalls.length, beforeToneChange + 1, 'tonecurve change dirties');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 109], 9999), 9999, 'tonecurve raw');
  const beforeTone = dirtyCalls.length;
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 109], 9999), 9999);
  assert.equal(dirtyCalls.length, beforeTone, 'no-op tonecurve write must not dirty');

  // x_rep (54, +0x9dc via 0x55d9f0): in-range store dirties with moved object.
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 54, -1, 0]), 10, 'x_rep default slot');
  const beforeRep = dirtyCalls.length;
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 54, -1, 0], 10), 10);
  assert.equal(dirtyCalls.length, beforeRep, 'no-op x_rep write must not dirty');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 54, -1, 0], 77), 77);
  assert.equal(dirtyCalls.at(-1).moved, child, 'x_rep change dirties with the moved object');
  // Bound leaf 0x561710: idx == size reads 0 and stores nothing (0x55dab1).
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 54, -1, 2], 66), 0, 'x_rep OOB write reads 0');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 54, -1, 2]), 0, 'x_rep OOB get is 0');
  assert.equal(
    prop(state, [37, 2, -1, 5, 93, -1, 2, 54, -1, -1], 66),
    0,
    'x_rep negative idx is 0',
  );
  assert.deepEqual(child.positionOffsets.x, [77, 11], 'x_rep OOB writes never expand the list');

  // tr_rep (141, +0xc10 via 0x55d9f0): same bound leaf, dirties only on change.
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 141, -1, 1]), 201, 'tr_rep slot default');
  const beforeTrChange = dirtyCalls.length;
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 141, -1, 1], 55), 55);
  assert.equal(dirtyCalls.length, beforeTrChange + 1, 'tr_rep change dirties');
  const beforeTr = dirtyCalls.length;
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 141, -1, 1], 55), 55);
  assert.equal(dirtyCalls.length, beforeTr, 'no-op tr_rep write must not dirty');
  assert.equal(
    prop(state, [37, 2, -1, 5, 93, -1, 2, 141, -1, 3], 99),
    0,
    'tr_rep OOB write reads 0',
  );
  assert.deepEqual(child.trOffsets, [200, 55, 202], 'tr_rep OOB writes never expand the list');
});

test('stageobj70 front root/child scalars: center, scale, rotate, clip_w, color_rate, order, f (38.*)', () => {
  const {state, dirtyCalls, front, back} = makeState();

  // Root front center_y (7, +0x460).
  assert.equal(prop(state, [38, 2, -1, 5, 7]), 0, 'front root center_y default 0');
  assert.equal(prop(state, [38, 2, -1, 5, 7], 17), 17);
  assert.equal(prop(state, [37, 2, -1, 5, 7]), 0, 'back root center_y untouched');

  // Child front center_x (6, +0x434) preserves center_y.
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 6]), 0, 'front child center_x default 0');
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 6], 31), 31);
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 7]), 0, 'front child center_y preserved');
  assert.equal(back.child.center, undefined, 'back child center untouched');

  // Scale (12/13) on the front child.
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 12]), 1000, 'front child scale_x default');
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 13]), 1000, 'front child scale_y default');
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 12], 750), 750);
  assert.deepEqual(front.child.scale, [750, 1000]);

  // Rotate (15/17) on the front child.
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 15], 10), 10);
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 17], 20), 20);
  assert.deepEqual([front.child.rotateX, front.child.rotateZ], [10, 20]);

  // clip_w (21, +0x6a0 raw) on the front child writes clip[3] only.
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 21], 300), 300, 'front child clip_w raw');
  assert.deepEqual(front.child.clip, [0, 0, 0, 300, 0], 'clip_w addresses index 3 (+0x6a0)');

  // color_rate (23, +0x90c via 0x558c50): clamp [0,255] after truncation.
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 23]), 0, 'color_rate default 0');
  const beforeRate = dirtyCalls.length;
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 23], 300), 255, 'color_rate clamps high');
  assert.equal(dirtyCalls.length, beforeRate + 1, 'color_rate change dirties');
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 23], -5), 0, 'color_rate clamps low');
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 23], 12.9), 12, 'color_rate truncates');

  // blend (46) and order (55) on the front child.
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 46], 99), 4, 'front child blend clamps');
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 55]), 0, 'order default 0');
  const beforeOrderChange = dirtyCalls.length;
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 55], 42), 42);
  assert.equal(dirtyCalls.length, beforeOrderChange + 1, 'order change dirties');
  const beforeOrder = dirtyCalls.length;
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 55], 42), 42);
  assert.equal(dirtyCalls.length, beforeOrder, 'no-op order write must not dirty');
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 55], -3), -3, 'order raw negative');

  // wipe_copy (56) front child: boolean, no dirty.
  const beforeWipe = dirtyCalls.length;
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 56], 3), 1);
  assert.equal(dirtyCalls.length, beforeWipe, 'front wipe_copy writes do not dirty');

  // tonecurve_no (109) front child.
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 109]), -1, 'front tonecurve default -1');
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 109], 8), 8);

  // x_rep (54) front child.
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 54, -1, 0]), 10);
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 54, -1, 0], 66), 66);
  assert.equal(back.child.positionOffsets.x[0], 10, 'back child x_rep untouched');

  // f[] (111, +0xccc via 0x55d3d0): bound leaf, never dirties, never expands.
  const beforeF = dirtyCalls.length;
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 111, -1, 1]), 22, 'f[1] slot value');
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 111, -1, 1], 99), 99);
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 111, -1, 3], 99), 0, 'f[size] is OOB');
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 111, -1, -1], 99), 0, 'f[-1] is OOB');
  assert.deepEqual(front.child.flags, [11, 99, 33], 'f OOB writes store nothing');
  assert.equal(dirtyCalls.length, beforeF, 'f writes do not dirty the stage');
  // Bit view of the same per-object flags (111,7 = bit8): byte 1 of word 0.
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 111, -1, 0], 0x1234), 0x1234);
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 111, 7, -1, 1]), 0x12, 'f bit8 high byte');
});

test('stageobj70 depth-2 children: pattern/layer/x/y/center_rep/scale/source-clip/blend/wipe/y_rep', () => {
  const {state, dirtyCalls, back, front} = makeState();

  // pattern (1, +0x374 via 0x5ff2c0 raw store at 0x5ff37a) at depth 2, both pages.
  assert.equal(
    prop(state, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 1]),
    0,
    'back grand pattern default',
  );
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 1], 4), 4, 'pattern stores raw');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 1]), 0, 'back child pattern untouched');
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 1], 2), 2, 'front grand pattern');
  assert.equal(back.grand.pattern, 4, 'front grand pattern write keeps back grand');

  // layer (2, +0x3a0 raw at 0x559627) at depth 2 front.
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 2]), 0, 'layer default 0');
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 2], 9), 9);
  assert.equal(front.grand.layer, 9);
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 2]), 0, 'front child layer untouched');

  // x/y (3/4) at depth 2 front.
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 3], 101), 101);
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 4], 102), 102);
  assert.deepEqual([front.grand.x, front.grand.y], [101, 102]);
  assert.deepEqual([front.child.x, front.child.y], [0, 0], 'depth-2 writes spare the child');

  // center_rep_x/y (9/10, +0x4b8/+0x4e4) at depth 2 front preserve each other.
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 9]), 0, 'center_rep_x default');
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 9], 111), 111);
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 10]), 0, 'center_rep_y preserved');
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 10], 222), 222);
  assert.deepEqual(front.grand.centerRep, [111, 222]);

  // scale_x/scale_y (12/13) at depth 2 front.
  assert.equal(
    prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 12]),
    1000,
    'depth2 scale_x default',
  );
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 13], 640), 640);
  assert.deepEqual(front.grand.scale, [1000, 640], 'scale_y write preserves scale_x default');

  // source-clip bound 2 (152, +0x754 raw store at 0x559db0) at depth 2 front.
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 152]), 0, 'source bound default 0');
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 152], 777), 777);
  assert.deepEqual(front.grand.sourceClipBounds, [0, 0, 777, 0], '152 addresses bounds[2]');
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 150]), 0, 'bound 150 untouched');
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 151]), 0, 'bound 151 untouched');
  const before152 = dirtyCalls.length;
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 152], 777), 777);
  assert.equal(dirtyCalls.length, before152, 'no-op source-clip write must not dirty');

  // blend (46) clamp and wipe_copy (56) at depth 2 front.
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 46], 99), 4, 'depth2 blend clamps');
  const beforeWipe = dirtyCalls.length;
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 56], 3), 1, 'depth2 wipe_copy');
  assert.equal(dirtyCalls.length, beforeWipe, 'depth2 wipe_copy writes do not dirty');

  // y_rep (63, +0xa98 via 0x55d9f0) at depth 2 front.
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 63, -1, 1]), 21, 'y_rep slot');
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 63, -1, 1], 88), 88);
  assert.equal(
    dirtyCalls.at(-1).moved,
    front.grand,
    'y_rep change dirties with the moved grandchild',
  );
  assert.equal(
    prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 63, -1, 2], 88),
    0,
    'y_rep OOB is 0',
  );
});

test('stageobj70 depth-3 children: pattern/layer/wipe on front, pattern on back', () => {
  const {state, dirtyCalls, back, front} = makeState();

  assert.equal(
    prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 1]),
    0,
    'great pattern default',
  );
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 1], 6), 6);
  assert.equal(
    prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 2], 8),
    8,
    'great layer',
  );
  assert.deepEqual([front.great.pattern, front.great.layer], [6, 8]);
  assert.equal(front.grand.pattern, 0, 'grand pattern untouched by great writes');

  const beforeWipe = dirtyCalls.length;
  assert.equal(
    prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 56], 1),
    1,
    'great wipe_copy',
  );
  assert.equal(dirtyCalls.length, beforeWipe, 'depth3 wipe_copy writes do not dirty');

  assert.equal(
    prop(state, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 1], 3),
    3,
    'back great pattern',
  );
  assert.equal(back.great.pattern, 3);
  assert.equal(front.great.pattern, 6, 'back great write keeps front great');
});

test('stageobj70 stage-list routing (49): root fields land on back/front pages only', () => {
  const {state, back, front} = makeState();

  // visible (0) via stage 0 -> back root only; via stage 1 -> front root only.
  assert.equal(prop(state, [49, -1, 0, 2, -1, 5, 0]), 1, 'stage0 visible reads back root');
  assert.equal(prop(state, [49, -1, 0, 2, -1, 5, 0], 0), 0);
  assert.equal(back.root.visible, false);
  assert.equal(prop(state, [38, 2, -1, 5, 0]), 1, 'front visible untouched by stage0 write');
  assert.equal(prop(state, [49, -1, 1, 2, -1, 5, 0], 0), 0, 'stage1 visible writes front root');
  assert.equal(front.root.visible, false);
  assert.equal(prop(state, [37, 2, -1, 5, 0]), 0, 'back visible still 0');

  // clip_use (18) via stage 0.
  assert.equal(prop(state, [49, -1, 0, 2, -1, 5, 18], -3), 1, 'stage0 clip_use setne');
  assert.equal(back.root.clip[0], 1);
  assert.equal(front.root.clip, undefined, 'front clip untouched by stage0 clip_use');

  // transparency (27) via stage 0: default 255, clamp [0,255].
  assert.equal(prop(state, [49, -1, 0, 2, -1, 5, 27]), 255, 'stage0 transparency default 255');
  assert.equal(prop(state, [49, -1, 0, 2, -1, 5, 27], 300), 255, 'transparency clamps high');
  assert.equal(prop(state, [49, -1, 0, 2, -1, 5, 27], 128), 128);
  assert.equal(prop(state, [38, 2, -1, 5, 27]), 255, 'front transparency untouched');

  // Color fields (28/30/31) via stage 0 share the [0,255] clamp setters.
  assert.equal(prop(state, [49, -1, 0, 2, -1, 5, 28], 300), 255, 'mono clamps high (0x558b00)');
  assert.equal(prop(state, [49, -1, 0, 2, -1, 5, 30], 44), 44, 'bright stores (0x558b60)');
  assert.equal(prop(state, [49, -1, 0, 2, -1, 5, 31], 257), 255, 'dark clamps high (0x558b90)');
  assert.deepEqual(back.root.colorProps, {mono: 255, bright: 44, dark: 255});
  assert.equal(prop(state, [38, 2, -1, 5, 28]), 0, 'front mono untouched');

  // y (4) via stage 1 -> front root only.
  assert.equal(prop(state, [49, -1, 1, 2, -1, 5, 4], 66), 66);
  assert.equal(prop(state, [37, 2, -1, 5, 4]), 0, 'back y untouched by stage1 write');

  // x_rep (54) via stage 1 root, y_rep (63) via stage 0 root, wipe (56) via stage 1.
  assert.equal(prop(state, [49, -1, 1, 2, -1, 5, 54, -1, 1]), 11, 'stage1 x_rep slot');
  assert.equal(prop(state, [49, -1, 1, 2, -1, 5, 54, -1, 1], 55), 55);
  assert.equal(prop(state, [37, 2, -1, 5, 54, -1, 1]), 11, 'back x_rep untouched');
  assert.equal(prop(state, [49, -1, 0, 2, -1, 5, 63, -1, 0]), 20, 'stage0 y_rep slot');
  assert.equal(prop(state, [49, -1, 0, 2, -1, 5, 63, -1, 0], 99), 99);
  assert.equal(prop(state, [38, 2, -1, 5, 63, -1, 0]), 20, 'front y_rep untouched');
  assert.equal(prop(state, [49, -1, 1, 2, -1, 5, 56], 2), 1, 'stage1 wipe_copy setne');
  assert.equal(front.root.wipeCopy, true);
  assert.equal(prop(state, [37, 2, -1, 5, 56]), 0, 'back wipe_copy untouched');

  // Root rep lists addressed directly (37 root x_rep/y_rep).
  assert.equal(prop(state, [37, 2, -1, 5, 54, -1, 0]), 10, 'back root x_rep[0]');
  assert.equal(prop(state, [37, 2, -1, 5, 63, -1, 1]), 21, 'back root y_rep[1]');
  assert.equal(prop(state, [37, 2, -1, 5, 54, -1, 0], 61), 61);
  assert.equal(prop(state, [37, 2, -1, 5, 63, -1, 1], 71), 71);
  assert.deepEqual(back.root.positionOffsets.x, [61, 11]);
});

test('stageobj70 stage-list routing (49): child and depth-2/3 fields follow the stage index', () => {
  const {state, back, front} = makeState();

  // Child x (3) via stage 0 -> back child; via stage 1 -> front child.
  assert.equal(prop(state, [49, -1, 0, 2, -1, 5, 93, -1, 2, 3], 123), 123);
  assert.equal(back.child.x, 123);
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 3]), 0, 'front child x untouched by stage0');
  assert.equal(prop(state, [49, -1, 1, 2, -1, 5, 93, -1, 2, 3], 7), 7, 'stage1 child x');
  assert.equal(front.child.x, 7);

  // Child y (4) via stage 1.
  assert.equal(prop(state, [49, -1, 1, 2, -1, 5, 93, -1, 2, 4], 44), 44);
  assert.equal(front.child.y, 44);
  assert.equal(back.child.y, 0, 'back child y untouched');

  // Child center_rep_x (9) via stage 0 preserves center_rep_y.
  assert.equal(prop(state, [49, -1, 0, 2, -1, 5, 93, -1, 2, 9], 31), 31);
  assert.deepEqual(back.child.centerRep, [31, 0]);
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 10]), 0, 'back child center_rep_y read');

  // Child blend (46) clamp via stage 0; child transparency (27) via stage 0.
  assert.equal(
    prop(state, [49, -1, 0, 2, -1, 5, 93, -1, 2, 46], 99),
    4,
    'stage0 child blend clamps',
  );
  assert.equal(
    prop(state, [49, -1, 0, 2, -1, 5, 93, -1, 2, 27]),
    255,
    'stage0 child transparency default',
  );
  assert.equal(prop(state, [49, -1, 0, 2, -1, 5, 93, -1, 2, 27], 64), 64);

  // Child x_rep (54) via stage 0; child y_rep (63) via stage 1.
  assert.equal(prop(state, [49, -1, 0, 2, -1, 5, 93, -1, 2, 54, -1, 1], 66), 66);
  assert.equal(back.child.positionOffsets.x[1], 66);
  assert.equal(prop(state, [49, -1, 1, 2, -1, 5, 93, -1, 2, 63, -1, 0], 77), 77);
  assert.equal(front.child.positionOffsets.y[0], 77);
  assert.equal(back.child.positionOffsets.y[0], 20, 'back child y_rep untouched by stage1');

  // Depth-2 visible (0) via stage 0 targets the back grandchild only.
  assert.equal(prop(state, [49, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 0], 0), 0);
  assert.equal(back.grand.visible, false);
  assert.equal(back.child.visible, true, 'child visible untouched by grandchild write');
  assert.equal(
    prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 0]),
    1,
    'front grand visible untouched',
  );

  // Depth-2 transparency (27) via stage 1 targets the front grandchild.
  assert.equal(prop(state, [49, -1, 1, 2, -1, 5, 93, -1, 2, 93, -1, 3, 27], 200), 200);
  assert.equal(front.grand.transparency, 200);

  // Depth-3 visible (0) via stage 0 targets the back great-grandchild.
  assert.equal(prop(state, [49, -1, 0, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 0], 0), 0);
  assert.equal(back.great.visible, false);
  assert.equal(back.grand.visible, false, 'grand already hidden by its own write, unchanged value');
  assert.equal(
    prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 93, -1, 4, 0]),
    1,
    'front great visible',
  );
});

test('stageobj70 missing parents, missing roots, and rep offset-event cancellation', () => {
  const {state, dirtyCalls, back} = makeState();

  // Missing root child: reads 0, writes echo the value but materialize nothing.
  assert.equal(prop(state, [37, 2, -1, 99, 93, -1, 2, 3]), 0, 'missing parent child x reads 0');
  assert.equal(
    prop(state, [37, 2, -1, 99, 93, -1, 2, 3], 5),
    5,
    'missing parent write echoes value',
  );
  assert.equal(
    state.objects[1].has(99),
    false,
    'missing root is not materialized by a child write',
  );

  // Missing intermediate child at depth 2: blend write stores nothing.
  assert.equal(
    prop(state, [38, 2, -1, 5, 93, -1, 99, 93, -1, 3, 46]),
    0,
    'missing intermediate reads 0',
  );
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 99, 93, -1, 3, 46], 99), 99);
  assert.equal(state.objects[0].get(5).children.has(99), false, 'missing intermediate not created');

  // A write to a missing ROOT object materializes it (bound create-on-write).
  assert.equal(prop(state, [38, 2, -1, 9, 46], 3), 3, 'missing root blend write');
  assert.equal(state.objects[0].get(9).blend, 3, 'missing root object was created');

  // x_rep writes cancel a live offset event even at the same value, and the
  // dirty call then carries no moved object (full invalidation).
  const child = back.child;
  const ev = {from: 0, started: 0, time: {duration: 100}};
  child.offsetEvents = {
    x: new Map([
      [0, ev],
      [1, ev],
    ]),
  };
  const before = dirtyCalls.length;
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 54, -1, 0], 10), 10, 'same-value rep write');
  assert.equal(child.offsetEvents.x.has(0), false, 'rep write cancels the slot event');
  assert.equal(dirtyCalls.length, before + 1, 'event cancellation dirties');
  assert.equal(dirtyCalls.at(-1).moved, undefined, 'event cancellation uses full invalidation');
  assert.equal(
    prop(state, [37, 2, -1, 5, 93, -1, 2, 54, -1, 1], 88),
    88,
    'changed rep write with event',
  );
  assert.equal(child.offsetEvents.x.has(1), false, 'second slot event cancelled too');
  assert.equal(dirtyCalls.at(-1).moved, undefined);
});

test('stageobj70 patchable sprite moved-object dirty semantics', () => {
  const {state, dirtyCalls} = makeState();
  const patchable = {
    ...emptyDrawObject(),
    name: 'patch',
    visible: true,
    frames: [{width: 4, height: 4, x: 0, y: 0, centerX: 0, centerY: 0}],
    pattern: 0,
  };
  state.objects[0].set(7, patchable);

  // scale_x on a patchable sprite dirties with moved=object.
  assert.equal(prop(state, [38, 2, -1, 7, 12], 500), 500);
  assert.equal(dirtyCalls.at(-1).moved, patchable, 'patchable scale_x carries the moved object');
  // rotate_z (17) likewise; rotate_x (15) uses full invalidation.
  assert.equal(prop(state, [38, 2, -1, 7, 17], 45), 45);
  assert.equal(dirtyCalls.at(-1).moved, patchable, 'patchable rotate_z carries the moved object');
  assert.equal(prop(state, [38, 2, -1, 7, 15], 45), 45);
  assert.equal(dirtyCalls.at(-1).moved, undefined, 'rotate_x uses full invalidation');
  // transparency change on a patchable sprite carries the moved object.
  assert.equal(prop(state, [38, 2, -1, 7, 27], 100), 100);
  assert.equal(dirtyCalls.at(-1).moved, patchable, 'patchable transparency carries moved object');
  // visible toggle on a patchable sprite carries the moved object.
  assert.equal(prop(state, [38, 2, -1, 7, 0], 0), 0);
  assert.equal(dirtyCalls.at(-1).moved, patchable, 'patchable visible carries moved object');
});

test('stageobj70 real markObjectsDirty integration on the front page', () => {
  const front = makeTree();
  const state = {
    game: {config: new Map(), saveKey: 'stageobj70-real', pack: {propertyNames: []}},
    display: {
      setObjectMaskOffset: () => 0,
      getObjectMaskOffset: () => 0,
      setMessageButtonProperty: () => 0,
      offsetMessageButton: () => {},
    },
    objects: [new Map([[5, front.root]]), new Map()],
    messageObjects: new Map(),
    messageFaces: new Map(),
    messageButtonOffsets: new Map(),
    excallFlags: new Map(),
    namaeValues: new Map(),
    cgFlags: new Map(),
    system: new Map(),
    galleryFlags: new Map(),
    groupProps: new Map(),
    castAnchors: new Map(),
    stageProperties: new Map(),
    unhandledProperties: new Map(),
    // No markObjectsDirty override: the shared leaf runs.
    objectsDirty: false,
    objectMoves: undefined,
  };

  // Depth-2 front x write marks the main objects dirty and tracks the move.
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 3], 55), 55);
  assert.equal(state.objectsDirty, true, 'front x write dirties main objects');
  assert.deepEqual([...state.objectMoves], [front.grand], 'move set tracks the grandchild');
  state.objectsDirty = false;
  state.objectMoves = undefined;

  // Depth-2 front blend write (no moved object) resets the move set.
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 46], 99), 4);
  assert.equal(state.objectsDirty, true, 'front blend write dirties main objects');
  assert.equal(state.objectMoves, undefined, 'non-moved write clears the move set');
});

test('stageobj70 save/load round-trip preserves child fields set through properties', async () => {
  const {state, back} = makeState();

  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 3], 123), 123, 'child x before save');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 21], 300), 300, 'child clip_w before save');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 46], 4), 4, 'child blend before save');
  assert.equal(
    prop(state, [37, 2, -1, 5, 93, -1, 2, 141, -1, 0], 77),
    77,
    'child tr_rep before save',
  );
  assert.equal(
    prop(state, [37, 2, -1, 5, 93, -1, 2, 54, -1, 1], 66),
    66,
    'child x_rep before save',
  );
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 109], 8), 8, 'child tonecurve before save');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 28], 90), 90, 'child mono before save');
  assert.equal(
    prop(state, [37, 2, -1, 5, 93, -1, 2, 111, -1, 2], 33),
    33,
    'child f[2] before save',
  );
  assert.equal(
    prop(state, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 152], 555),
    555,
    'grand bound before save',
  );
  assert.equal(
    prop(state, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 12], 500),
    500,
    'grand scale before save',
  );
  assert.equal(prop(state, [37, 2, -1, 5, 27], 100), 100, 'root transparency before save');
  assert.equal(prop(state, [37, 2, -1, 5, 56], 1), 1, 'root wipe_copy before save');

  const saved = JSON.parse(JSON.stringify(serializeDrawObject(back.root, 1000)));
  assert.equal(saved.children[0][1].clip[3], 300, 'serialized clip[3]');
  assert.equal(saved.children[0][1].blend, 4, 'serialized blend');
  assert.equal(saved.children[0][1].trOffsets[0], 77, 'serialized trOffsets');
  assert.equal(saved.children[0][1].positionOffsets.x[1], 66, 'serialized x_rep');
  assert.equal(saved.children[0][1].tonecurveNo, 8, 'serialized tonecurve');
  assert.equal(saved.children[0][1].colorProps.mono, 90, 'serialized mono');
  assert.equal(saved.children[0][1].flags[2], 33, 'serialized f flags');
  assert.equal(
    saved.children[0][1].children[0][1].sourceClipBounds[2],
    555,
    'serialized bound 152',
  );
  assert.deepEqual(saved.children[0][1].children[0][1].scale, [500, 1000], 'serialized scale');

  const restored = await siglusDeserializeDrawObject(
    {display: {objectGraphic: async () => undefined}},
    saved,
    true,
  );
  const state2 = makeState().state;
  state2.objects[1].set(5, restored);
  assert.equal(prop(state2, [37, 2, -1, 5, 93, -1, 2, 3]), 123, 'restored child x');
  assert.equal(prop(state2, [37, 2, -1, 5, 93, -1, 2, 21]), 300, 'restored child clip_w');
  assert.equal(prop(state2, [37, 2, -1, 5, 93, -1, 2, 46]), 4, 'restored child blend');
  assert.equal(prop(state2, [37, 2, -1, 5, 93, -1, 2, 141, -1, 0]), 77, 'restored child tr_rep');
  assert.equal(prop(state2, [37, 2, -1, 5, 93, -1, 2, 54, -1, 1]), 66, 'restored child x_rep');
  assert.equal(prop(state2, [37, 2, -1, 5, 93, -1, 2, 109]), 8, 'restored child tonecurve');
  assert.equal(prop(state2, [37, 2, -1, 5, 93, -1, 2, 28]), 90, 'restored child mono');
  assert.equal(prop(state2, [37, 2, -1, 5, 93, -1, 2, 111, -1, 2]), 33, 'restored child f[2]');
  assert.equal(
    prop(state2, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 152]),
    555,
    'restored grand bound',
  );
  assert.equal(prop(state2, [37, 2, -1, 5, 93, -1, 2, 93, -1, 3, 12]), 500, 'restored grand scale');
  assert.equal(prop(state2, [37, 2, -1, 5, 27]), 100, 'restored root transparency');
  assert.equal(prop(state2, [37, 2, -1, 5, 56]), 1, 'restored root wipe_copy');
});

test('stageobj70 copySiglusDrawObject deep-copies child property fields', () => {
  const {state, back} = makeState();
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 46], 2), 2, 'child blend = 2');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 21], 111), 111, 'child clip_w = 111');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 28], 70), 70, 'child mono = 70');

  const copied = copySiglusDrawObject({}, back.root);
  assert.notEqual(copied, back.root, 'copy is a new root object');
  assert.notEqual(copied.children.get(2), back.child, 'copy child is a new object');

  // Mutating the original afterwards must not leak into the copy.
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 46], 4), 4, 'original blend -> 4');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 21], 999), 999, 'original clip_w -> 999');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 28], 71), 71, 'original mono -> 71');
  const copiedChild = copied.children.get(2);
  assert.equal(copiedChild.blend, 2, 'copied blend keeps pre-copy value');
  assert.equal(copiedChild.clip[3], 111, 'copied clip keeps pre-copy value');
  assert.equal(copiedChild.colorProps.mono, 70, 'copied mono keeps pre-copy value');
});

test('stageobj70 int32 extremes on raw fields', () => {
  const {state} = makeState();
  assert.equal(
    prop(state, [37, 2, -1, 5, 93, -1, 2, 3], 2147483647),
    2147483647,
    'INT32_MAX stores',
  );
  assert.equal(
    prop(state, [37, 2, -1, 5, 93, -1, 2, 3], 2147483648),
    -2147483648,
    'wrap to INT32_MIN',
  );
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 3], -2147483649), 2147483647, 'wrap back');
  assert.equal(prop(state, [37, 2, -1, 5, 93, -1, 2, 19], 0x100000005), 5, 'clip_x wraps');
  assert.equal(
    prop(state, [37, 2, -1, 5, 93, -1, 2, 12], 500.9),
    500,
    'scale truncates toward zero',
  );
  assert.equal(prop(state, [38, 2, -1, 5, 93, -1, 2, 55], -3.9), -3, 'order truncates toward zero');
});
