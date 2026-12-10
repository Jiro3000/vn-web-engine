import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SiglusPlayer,
  siglusProperty as playerSiglusProperty,
} from '../dist/engines/siglus/player.js';
import {
  siglusIsBuiltinPropertyRoot,
  siglusMarkObjectsDirty,
  siglusMessageButtonList,
  siglusObjectAddress,
  siglusProperty,
  siglusSetGalleryFlag,
  siglusStagePath,
  siglusUpdateMessageButton,
} from '../dist/engines/siglus/object-properties.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {freshSiglusWorld} from '../dist/engines/siglus/world-state.js';

function withLocalStorage(fn) {
  const prev = globalThis.localStorage;
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  try {
    return fn(store);
  } finally {
    if (prev === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prev;
  }
}

function makeState(overrides = {}) {
  const maskOffsets = new Map();
  const buttonProps = new Map();
  const state = {
    game: {config: new Map(), saveKey: 'test-save', pack: {propertyNames: []}},
    display: {
      setObjectMaskOffset(slot, axis, value) {
        const key = `${slot}.${axis}`;
        maskOffsets.set(key, value | 0);
        return value | 0;
      },
      getObjectMaskOffset(slot, axis) {
        return maskOffsets.get(`${slot}.${axis}`) ?? 0;
      },
      setMessageButtonProperty(win, id, prop, value) {
        const key = `${win}.${id}.${prop}`;
        if (value !== undefined) buttonProps.set(key, value | 0);
        if (buttonProps.has(key)) return buttonProps.get(key);
        return prop === 0 ? 1 : 0;
      },
      offsetMessageButton(win, id, axis, value, timing, kind) {
        state.displayCalls.push([win, id, axis, value, timing, kind]);
      },
      setScreenEffect() {},
    },
    displayCalls: [],
    objects: [new Map(), new Map()],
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
    stageEffects: new Map(),
    unhandledProperties: new Map(),
    usesLegacyIncludes: false,
    objectsDirty: false,
    systemObjectsDirty: false,
    systemFrontObjectsDirty: false,
    messageObjectsDirty: false,
    ...overrides,
  };
  return state;
}

function makeObjectState(object, overrides = {}) {
  const dirtyCalls = [];
  const page = new Map([[5, object]]);
  const state = makeState({
    objects: [page, new Map()],
    markObjectsDirty: (path, moved) => dirtyCalls.push({path: [...path], moved}),
    ...overrides,
  });
  return {state, dirtyCalls, page};
}

test('stagePath routes excall/stage aliases like native 0x54d0cc/0x54d102', () => {
  assert.deepEqual(siglusStagePath([49, -1, 0, 2, -1, 5, 3]), [37, 2, -1, 5, 3]);
  assert.deepEqual(siglusStagePath([49, -1, 1, 2, -1, 5, 3]), [38, 2, -1, 5, 3]);
  assert.deepEqual(siglusStagePath([49, -1, 2, 2, -1, 5, 3]), [49, -1, 2, 2, -1, 5, 3]);
  assert.deepEqual(siglusStagePath([65, -1, 0, 0, -1, 0, 3]), [37, 3]);
  assert.deepEqual(siglusStagePath([65, -1, 0, 0, -1, 1, 3]), [38, 3]);
  assert.deepEqual(siglusStagePath([65, -1, 0, 1, 2, -1, 7, 3]), [38, 2, -1, 7, 3]);
  assert.deepEqual(siglusStagePath([65, -1, 0, 2, 2, -1, 7, 3]), [37, 2, -1, 7, 3]);
  // excall[0].counter (6) -> root 40, excall[0].f (7) -> story bank F root 30.
  assert.deepEqual(siglusStagePath([65, -1, 0, 6, -1, 2, 1]), [40, -1, 2, 1]);
  assert.deepEqual(siglusStagePath([65, -1, 0, 7, -1, 5]), [30, -1, 5]);
  assert.deepEqual(siglusStagePath([65, -1, 2, 1, 2, -1, 7, 3]), [65, 1, 2, -1, 7, 3]);
  assert.deepEqual(siglusStagePath([65, 0, -1, 0, 2, -1, 7, 3]), [65, 2, 2, -1, 7, 3]);
  assert.deepEqual(siglusStagePath([65, 0, -1, 1, 2, -1, 7, 3]), [65, 1, 2, -1, 7, 3]);
  assert.deepEqual(siglusStagePath([38, 2, -1, 5, 3]), [38, 2, -1, 5, 3]);
  // Prototype wrapper works on a plain-object receiver.
  assert.deepEqual(SiglusPlayer.prototype.stagePath.call({}, [49, -1, 1, 9]), [38, 9]);
});

test('isBuiltinPropertyRoot excludes VM-owned and strlist roots', () => {
  assert.equal(siglusIsBuiltinPropertyRoot(undefined), false);
  assert.equal(siglusIsBuiltinPropertyRoot(-1), false);
  assert.equal(siglusIsBuiltinPropertyRoot(0), true);
  assert.equal(siglusIsBuiltinPropertyRoot(22), true);
  assert.equal(siglusIsBuiltinPropertyRoot(23), false);
  assert.equal(siglusIsBuiltinPropertyRoot(35), false);
  assert.equal(siglusIsBuiltinPropertyRoot(36), true);
  assert.equal(siglusIsBuiltinPropertyRoot(82), true);
  assert.equal(siglusIsBuiltinPropertyRoot(83), false);
  assert.equal(siglusIsBuiltinPropertyRoot(105), true);
  assert.equal(siglusIsBuiltinPropertyRoot(106), false);
  assert.equal(siglusIsBuiltinPropertyRoot(107), false);
  assert.equal(siglusIsBuiltinPropertyRoot(108), false);
  assert.equal(siglusIsBuiltinPropertyRoot(109), true);
  assert.equal(siglusIsBuiltinPropertyRoot(0xffff), true);
  assert.equal(siglusIsBuiltinPropertyRoot(0x10000), false);
});

test('objectAddress resolves front/back/modal/message/excall pages and children', () => {
  const state = makeState();
  const child = {...emptyDrawObject(), name: 'child'};
  const parent = {...emptyDrawObject(), children: new Map([[2, child]])};
  state.objects[0].set(5, parent);

  const front = siglusObjectAddress(state, [38, 2, -1, 5]);
  assert.equal(front.page, state.objects[0]);
  assert.equal(front.index, 2);
  const back = siglusObjectAddress(state, [37, 2, -1, 5]);
  assert.equal(back.page, state.objects[1]);

  const nested = siglusObjectAddress(state, [38, 2, -1, 5, 93, -1, 2, 3]);
  assert.equal(nested.page, parent.children);
  assert.equal(nested.index, 5);
  assert.equal(nested.parent, parent);

  const missing = siglusObjectAddress(state, [38, 2, -1, 99, 93, -1, 0, 3]);
  assert.equal(missing.missingParent, true);
  // The child-count create form (93,4) materializes the missing parent.
  const created = siglusObjectAddress(state, [38, 2, -1, 99, 93, 4]);
  assert.equal(created.missingParent, undefined);
  assert.ok(state.objects[0].has(99));

  // Message-window object pages (members 30/53) are created on demand.
  const mwnd = siglusObjectAddress(state, [38, 3, -1, 2, 30]);
  assert.equal(mwnd.page, state.messageObjects.get(2));
  assert.equal(mwnd.index, 5);
  const face = siglusObjectAddress(state, [38, 3, -1, 2, 53]);
  assert.equal(face.page, state.messageFaces.get(2));

  // EXCALL pages require allocation (or an existing system page).
  assert.equal(siglusObjectAddress(state, [65, 1, 2, -1, 7, 3]), undefined);
  state.excallAllocated = true;
  const excall = siglusObjectAddress(state, [65, 1, 2, -1, 7, 3]);
  assert.equal(excall.page, state.systemObjects);
  assert.equal(excall.index, 3);
  const excallBack = siglusObjectAddress(state, [65, 2, 2, -1, 7, 3]);
  assert.equal(excallBack.page, state.systemBackObjects);

  // Modal front objects win on the front page while frame-action depth differs.
  const modal = makeState({
    systemFrontObjects: new Map([[1, parent]]),
    mainFrameActionDepth: 1,
    systemCallDepth: 0,
  });
  assert.equal(siglusObjectAddress(modal, [38, 2, -1, 1]).page, modal.systemFrontObjects);

  // Prototype wrapper on a plain-object receiver.
  const viaProto = SiglusPlayer.prototype.objectAddress.call(state, [38, 2, -1, 5]);
  assert.equal(viaProto.page, state.objects[0]);
});

test('markObjectsDirty tracks moves per page without touching other pages', () => {
  const state = makeState();
  const moved = emptyDrawObject();
  siglusMarkObjectsDirty(state, [38, 2, -1, 5]);
  assert.equal(state.objectsDirty, true);
  assert.equal(state.objectMoves, undefined);
  assert.equal(state.systemObjectsDirty, false);

  const state2 = makeState();
  siglusMarkObjectsDirty(state2, [38, 2, -1, 5], moved);
  assert.deepEqual([...state2.objectMoves], [moved]);
  const moved2 = emptyDrawObject();
  siglusMarkObjectsDirty(state2, [38, 2, -1, 6], moved2);
  assert.deepEqual([...state2.objectMoves], [moved, moved2]);

  const state3 = makeState();
  siglusMarkObjectsDirty(state3, [38, 3, -1, 0, 32, -1, 1, 0]);
  assert.equal(state3.messageObjectsDirty, true);
  assert.equal(state3.objectsDirty, false);

  const state4 = makeState();
  siglusMarkObjectsDirty(state4, [65, 1, 2, -1, 7, 3], moved);
  assert.equal(state4.systemObjectsDirty, true);
  assert.deepEqual([...state4.systemObjectMoves], [moved]);
  assert.equal(state4.objectsDirty, false);

  // Prototype wrapper passes the receiver state through.
  const state5 = makeState();
  SiglusPlayer.prototype.markObjectsDirty.call(state5, [38, 2, -1, 5], moved);
  assert.equal(state5.objectsDirty, true);
  assert.deepEqual([...state5.objectMoves], [moved]);
});

test('messageButtonList creates per-axis offset lists and update sums them', () => {
  const state = makeState();
  const pathX = [38, 3, -1, 2, 32, -1, 4, 54];
  const list = siglusMessageButtonList(state, pathX);
  assert.deepEqual(list, []);
  assert.equal(siglusMessageButtonList(state, pathX), list);
  list.push(10, 5);
  siglusUpdateMessageButton(state, pathX, list);
  assert.deepEqual(state.displayCalls.at(-1), [2, 4, 'x', 15, undefined, 'rep']);
  const pathY = [38, 3, -1, 2, 32, -1, 4, 63];
  assert.notEqual(siglusMessageButtonList(state, pathY), list);
  siglusUpdateMessageButton(state, pathY, [3]);
  assert.deepEqual(state.displayCalls.at(-1), [2, 4, 'y', 3, undefined, 'rep']);
  assert.equal(siglusMessageButtonList(state, [37, 3, -1, 2, 32, -1, 4, 54]), undefined);
  assert.equal(siglusMessageButtonList(state, [38, 3, -1, 2, 32, -1, 4, 55]), undefined);
});

test('Z/G intlist bit views alias the flag words at widths 1/2/4/8/16 (0x55d587)', () =>
  withLocalStorage(() => {
    const state = makeState();
    const prop = (path, value) => siglusProperty(state, path, value);
    // bit16 (member 6, edx=0x10 at 0x55d61f) packs little-endian dwords.
    assert.equal(prop([31, 6, -1, 0], 0x1234), 0x1234);
    assert.equal(prop([31, 6, -1, 1], 0xabcd), 0xabcd);
    assert.equal(prop([31, -1, 0]) | 0, 0xabcd1234 | 0);
    // bit8 (member 7, edx=8 at 0x55d5fd) reads back the same bytes.
    assert.equal(prop([31, 7, -1, 0]), 0x34);
    assert.equal(prop([31, 7, -1, 1]), 0x12);
    assert.equal(prop([31, 7, -1, 2]), 0xcd);
    assert.equal(prop([31, 7, -1, 3]), 0xab);
    // bit (width 1): idx 37 -> word 1, shift 5.
    const bit1 = makeState();
    assert.equal(siglusProperty(bit1, [31, 3, -1, 37], 1), 1);
    assert.equal(bit1.system.get(1), 1 << 5);
    assert.equal(siglusProperty(bit1, [31, 3, -1, 37], 0), 0);
    assert.equal(bit1.system.get(1), 0);
    // bit2 (width 2): idx 3 -> word 0, shift 6; idx 16 -> word 1, shift 0.
    const bit2 = makeState();
    assert.equal(siglusProperty(bit2, [31, 4, -1, 3], 2), 2);
    assert.equal(bit2.system.get(0), 2 << 6);
    assert.equal(siglusProperty(bit2, [31, 4, -1, 16], 3), 3);
    assert.equal(bit2.system.get(1), 3);
    // bit4 (width 4): idx 2 -> word 0, shift 8.
    const bit4 = makeState();
    assert.equal(siglusProperty(bit4, [31, 5, -1, 2], 0xf), 0xf);
    assert.equal(bit4.system.get(0), 0xf << 8);
    // Set leaves mask the value shift (0x5d28ca/0x5d28d4 for width 4):
    // writing 0x1ff through bit8[0] stores only the low byte.
    const masked = makeState();
    masked.system.set(0, 0x12345678);
    assert.equal(siglusProperty(masked, [31, 7, -1, 0], 0x1ff), 0xff);
    assert.equal(masked.system.get(0), 0x123456ff);
    assert.equal(siglusProperty(masked, [31, 7, -1, 1]), 0x56, 'neighbour byte untouched');
    // Signed bitPos test (`js` at 0x5d2893): negative products read 0.
    assert.equal(prop([31, 6, -1, -1], 7), 0);
    assert.equal(state.system.get(0) | 0, 0xabcd1234 | 0, 'negative bitPos stores nothing');
    // int32 wrap: idx 0x40000000 at width 4 forms bitPos 0 (imul wraps).
    assert.equal(prop([31, 5, -1, 0x40000000], 0x5), 0x5);
    assert.equal(prop([31, 5, -1, 0]), 0x5);
    assert.equal(state.system.get(0) | 0, 0xabcd1235 | 0);
    // Plain Z bounds (leaf 0x560da0): [0, GLOBAL_FLAG.CNT) at every length.
    assert.equal(prop([31, -1, 999], 5), 5);
    assert.equal(prop([31, -1, 1000], 7), 0);
    assert.equal(state.system.has(1000), false);
    assert.equal(prop([31, -1, 1000, 99], 7), 0, 'OOB plain Z with a tail stores nothing');
    assert.equal(state.system.has(1000), false);
    assert.equal(prop([31, -1, -1], 7), 0);
    assert.equal(state.system.has(-1), false);
    // G views alias galleryFlags the same way.
    assert.equal(prop([32, 6, -1, 1], 0x5678), 0x5678);
    assert.equal(prop([32, -1, 0]) | 0, 0x56780000 | 0);
    assert.equal(prop([32, 7, -1, 2]), 0x78);
    assert.equal(prop([32, 7, -1, 3]), 0x56);
    assert.equal(prop([32, -1, 999], 5), 5);
    assert.equal(prop([32, -1, 1000], 7), 0);
    assert.equal(prop([32, 3, -1, 32000], 1), 0, 'bit word 1000 is out of bounds');
  }));

test('excall.f and cgtable intlists bound plain and bit accesses', () =>
  withLocalStorage(() => {
    const state = makeState({
      game: {config: new Map([['FLAG.CNT', '4']]), saveKey: 's', pack: {propertyNames: []}},
    });
    const prop = (path, value) => siglusProperty(state, path, value);
    assert.equal(prop([65, 7, -1, 3], 0x1_0000_0005), 5, 'int32 wrap on plain store');
    assert.equal(prop([65, 7, -1, 4], 99), 0, 'idx == FLAG.CNT is out of bounds');
    assert.equal(state.excallFlags.has(4), false);
    assert.equal(prop([65, 7, 7, -1, 1], 0xab), 0xab);
    assert.equal(prop([65, 7, -1, 0]), 0xab00);
    // bit16 reads are unsigned (movzx eax,ax at 0x5d364e), never negative.
    assert.equal(prop([65, 7, 6, -1, 0], 0xffff), 0xffff);
    assert.equal(prop([65, 7, 6, -1, 0]), 0xffff);

    const cg = makeState({
      game: {config: new Map([['CGTABLE_FLAG_CNT', '7']]), saveKey: 's', pack: {propertyNames: []}},
    });
    const cgProp = (path, value) => siglusProperty(cg, path, value);
    assert.equal(cgProp([78, 0, -1, 6], 123), 123);
    assert.equal(cgProp([78, 0, -1, 7], 5), 0, 'idx == CGTABLE_FLAG_CNT is out of bounds');
    assert.equal(cg.cgFlags.has(7), false);
  }));

test('cgtable flag intlist bit views pack into the flag words', () =>
  withLocalStorage(() => {
    const state = makeState();
    const prop = (path, value) => siglusProperty(state, path, value);
    assert.equal(prop([78, 0, -1, 20], 5), 5);
    assert.equal(prop([78, 0, -1, 9999]), 0, 'OOB get is 0');
    assert.equal(prop([78, 0, -1, 9999], 9), 0, 'OOB write is skipped');
    assert.equal(state.cgFlags.has(9999), false);
    // bit (member 3): idx 322 -> word 10, shift 2 (get leaf 0x5d2ea0).
    assert.equal(prop([78, 0, 3, -1, 322], 1), 1);
    assert.equal(prop([78, 0, -1, 10]), 4);
    // bit16: idx 1 -> bitPos 16 -> word 0, shift 16.
    assert.equal(prop([78, 0, 6, -1, 1], 0xbeef), 0xbeef);
    assert.equal(state.cgFlags.get(0) >>> 0, 0xbeef0000);
    assert.equal(prop([78, 0, 7, -1, 2]), 0xef);
    assert.equal(prop([78, 0, 7, -1, 3]), 0xbe);
  }));

test('object.f intlist bit views pack into per-object flag words', () => {
  const object = {...emptyDrawObject(), flags: [0, 0]};
  const {state, dirtyCalls} = makeObjectState(object);
  const prop = (path, value) => siglusProperty(state, path, value);
  const base = [38, 2, -1, 5, 111];
  assert.equal(prop([...base, 6, -1, 1], 0xbeef), 0xbeef);
  assert.equal(prop([...base, -1, 0]) | 0, 0xbeef0000 | 0);
  assert.equal(prop([...base, 7, -1, 2]), 0xef);
  assert.equal(prop([...base, 7, -1, 3]), 0xbe);
  assert.equal(prop([...base, 3, -1, 5], 1), 1);
  assert.equal(object.flags[0] & (1 << 5), 1 << 5);
  // Plain and bit accesses never expand the resized vector (leaf 0x560da0).
  assert.equal(prop([...base, -1, 2], 9), 0);
  assert.equal(prop([...base, 3, -1, 64], 1), 0, 'bit word 2 is out of bounds');
  assert.equal(object.flags[0] | 0, 0xbeef0000 | (1 << 5) | 0);
  assert.equal(object.flags[1], 0);
  assert.equal(object.flags.length, 2);
  assert.equal(dirtyCalls.length, 0, 'per-object flag writes do not dirty the stage');
});

test('strlists 106/107 resolve element and strref forms with 702 bounds (0x5610b0)', () => {
  const state = makeState();
  const prop = (path, value) => siglusProperty(state, path, value);
  assert.equal(prop([107, -1, 26], 'Alice'), 'Alice');
  assert.equal(prop([107, -1, 26]), 'Alice');
  assert.equal(prop([106, -1, 1], 'Bob'), 'Bob');
  // Strref deref form [root, idx] shares the same storage.
  assert.equal(prop([107, 26]), 'Alice');
  assert.equal(prop([107, 26], 'Alicia'), 'Alicia');
  assert.equal(prop([107, -1, 26]), 'Alicia');
  // Bound leaf 0x5610b0: idx outside [0, 702) reads '' and stores nothing.
  assert.equal(prop([107, -1, 702], 'x'), '');
  assert.equal(prop([107, -1, -1], 'x'), '');
  assert.equal(prop([107, 702], 'x'), '', 'strref form is bounded too (js 0x5610f5, jle 0x561112)');
  assert.equal(prop([107, -1], 'x'), '');
  assert.equal(state.namaeValues.has(1702), false);
  assert.equal(state.namaeValues.has(999), false);
  // Root 108 is the JS-side miss sentinel slot.
  assert.equal(prop([108, 0], 'sentinel'), 'sentinel');
  assert.equal(state.namaeValues.get(2000), 'sentinel');
});

test('stage object properties store raw/clamped values with exact dirty gating', () => {
  const object = {
    ...emptyDrawObject(),
    visible: true,
    x: 10,
    y: 20,
    pattern: 1,
    layer: 2,
    flags: [0, 0],
    trOffsets: [255],
    positionOffsets: {x: [50], y: [50], z: [0]},
  };
  const {state, dirtyCalls} = makeObjectState(object);
  const prop = (id, value) => siglusProperty(state, [38, 2, -1, 5, id], value);

  // visible (0, +0x36c setne at 0x559556): dirty only on change.
  assert.equal(prop(0), 1);
  assert.equal(prop(0, 1), 1);
  assert.equal(dirtyCalls.length, 0, 'no-op visible write must not dirty');
  assert.equal(prop(0, 0), 0);
  assert.equal(dirtyCalls.length, 1);

  // x (3, +0x3b0 raw dword at 0x55965b): dirty with the moved object.
  assert.equal(prop(3), 10);
  assert.equal(prop(3, 10), 10);
  assert.equal(dirtyCalls.length, 1, 'no-op x write must not dirty');
  assert.equal(prop(3, 99), 99);
  assert.equal(dirtyCalls.length, 2);
  assert.equal(dirtyCalls.at(-1).moved, object);

  // scale_x (12, +0x53c) defaults to 1000.
  assert.equal(prop(12), 1000);
  assert.equal(prop(12, 1000), 1000);
  assert.equal(dirtyCalls.length, 2, 'no-op scale write must not dirty');
  assert.equal(prop(12, 500), 500);
  assert.equal(dirtyCalls.length, 3);

  // y_rep[0] (63, list at +0xa98 via 0x5596ed) no-op vs change.
  const yRep = (v) => siglusProperty(state, [38, 2, -1, 5, 63, -1, 0], v);
  assert.equal(yRep(50), 50);
  assert.equal(dirtyCalls.length, 3, 'no-op y_rep write must not dirty');
  assert.equal(yRep(80), 80);
  assert.equal(dirtyCalls.length, 4);
  assert.equal(dirtyCalls.at(-1).moved, object);

  // z (5, +0x408) is a 3D field: stored raw without dirty invalidation.
  assert.equal(prop(5, 9), 9);
  assert.equal(dirtyCalls.length, 4);

  // transparency (27) clamps [0,255] via setter 0x558ad0; blend (46) clamps
  // [0,4] via setter 0x558d10 and truncates to int32 like the dword arg.
  assert.equal(prop(27, 300), 255);
  assert.equal(prop(27, -5), 0);
  assert.equal(prop(46, 99), 4);
  assert.equal(prop(46, 2.9), 2, 'blend stores the int32 dword (0x558d13)');
  assert.equal(prop(46, -1), 0);

  // color_rate (23) and mono (28) clamp [0,255] (0x558c50 / 0x558b00).
  assert.equal(prop(23, 300), 255);
  assert.equal(prop(28, -3), 0);

  // clip_use (18, +0x640 setne at 0x559bb0) normalizes; clip_x (19) is raw.
  assert.equal(prop(18, -7), 1);
  assert.equal(prop(19, -7), -7);

  // click_disable (139, +0x1b8 setne at 0x55951d): dirty only on toggle.
  const before = dirtyCalls.length;
  assert.equal(prop(139, 1), 1);
  assert.equal(prop(139, 1), 1);
  assert.equal(dirtyCalls.length, before + 1);
  assert.equal(prop(139, 0), 0);
  assert.equal(dirtyCalls.length, before + 2);

  // mask (145, +0x9b8 raw at 0x55a10b) truncates like the dword store.
  assert.equal(prop(145, 3.9), 3);

  // world (44, +0x3a4) defaults to -1 and dirties on change.
  assert.equal(prop(44), -1);
  assert.equal(prop(44, 2), 2);

  // Unknown property: undefined result recorded in the unhandled bucket.
  assert.equal(prop(199), undefined);
  assert.ok(state.unhandledProperties.has('38.2.-1.*.199'));
});

test('missing-parent object property reads 0 and writes nothing', () => {
  const {state, page} = makeObjectState({...emptyDrawObject(), visible: true});
  assert.equal(siglusProperty(state, [38, 2, -1, 99, 93, -1, 0, 3]), 0);
  assert.equal(siglusProperty(state, [38, 2, -1, 99, 93, -1, 0, 3], 5), 5);
  assert.equal(page.has(99), false, 'missing parent must not be materialized by a plain write');
});

test('world, mask, group and screen-effect property branches', () => {
  const state = makeState();
  state.worldsByPage = new Map([[38, [freshSiglusWorld()]]]);
  const prop = (path, value) => siglusProperty(state, path, value);
  assert.equal(prop([38, 8, -1, 0, 0], -12345), -12345, 'raw dword round-trips');
  assert.equal(prop([38, 8, -1, 0, 13], 777), 777);
  assert.equal(prop([38, 8, -1, 0, 17], 300), 255, 'member 17 clamps [0,255]');
  assert.equal(prop([38, 8, -1, 0, 17], -5), 0);
  assert.equal(prop([38, 8, -1, 0, 28], 999), 1, 'bool fields normalize via setne');
  assert.equal(prop([38, 8, -1, 5, 0]), 0, 'freed world reads 0');

  // global.mask[].x (135): in-range writes invalidate main objects.
  assert.equal(prop([135, -1, 2, 4], 123), 123);
  assert.equal(state.objectsDirty, true);
  state.objectsDirty = false;
  assert.equal(prop([135, -1, 16, 4], 7), 0, 'slot == MASK.CNT default 16 is OOB');
  assert.equal(state.objectsDirty, false);

  // objbtngroup order/layer store.
  assert.equal(prop([38, 6, -1, 2, 8], 42), 42);
  assert.equal(prop([38, 6, -1, 2, 8]), 42);

  // screen.mono aliases screen.effect[0].mono.
  assert.equal(prop([70, 0], 180), 180);
  assert.equal(prop([70, 31, -1, 0, 3]), 180);
});

test('legacy include $pos/$bg properties resolve through pack property names', () => {
  const names = [];
  names[3] = '$pos_m';
  names[4] = '$bg_name';
  const state = makeState({
    usesLegacyIncludes: true,
    game: {config: new Map(), saveKey: 's', pack: {propertyNames: names}},
  });
  const prop = (path, value) => siglusProperty(state, path, value);
  assert.equal(prop([(127 << 24) | 3], 42), 42);
  assert.equal(prop([(127 << 24) | 3]), 42);
  assert.equal(prop([(127 << 24) | 4]), '');
  assert.equal(prop([(127 << 24) | 4], 'bg'), 'bg');
});

test('setGalleryFlag toggles single bits and reports changes only', () => {
  const state = makeState();
  assert.equal(siglusSetGalleryFlag(state, -1, 1), false);
  assert.equal(siglusSetGalleryFlag(state, 0, 1), true);
  assert.equal(state.galleryFlags.get(0), 1);
  assert.equal(siglusSetGalleryFlag(state, 0, 1), false, 'unchanged write reports no change');
  assert.equal(siglusSetGalleryFlag(state, 33, 1), true);
  assert.equal(state.galleryFlags.get(1), 2);
  assert.equal(siglusSetGalleryFlag(state, 33, 0), true);
  assert.equal(state.galleryFlags.get(1), 0);
  // Prototype wrapper on a plain-object receiver.
  const plain = {galleryFlags: new Map()};
  assert.equal(SiglusPlayer.prototype.setGalleryFlag.call(plain, 5, 1), true);
  assert.equal(plain.galleryFlags.get(0), 1 << 5);
});

test('plain-object .call() receivers keep stagePath/objectAddress/markObjectsDirty overrides', () => {
  // Message-button property through a literal receiver (own stagePath stub).
  const playerState = {visible: true};
  const display = {
    setMessageButtonProperty(win, id, prop, value) {
      if (value !== undefined) playerState.visible = Boolean(value);
      return Number(playerState.visible);
    },
  };
  const literal = {stagePath: (path) => path, display};
  const visible = (v) =>
    SiglusPlayer.prototype.property.call(literal, [38, 3, -1, 0, 32, -1, 3, 0], v);
  assert.equal(visible(), 1);
  assert.equal(visible(0), 0);
  assert.equal(visible(1), 1);

  // Object property through an Object.create(prototype) receiver with own
  // objectAddress/markObjectsDirty stubs: no-op writes stay clean, a real
  // y_rep change dirties with the moved object.
  const obj = {
    ...emptyDrawObject(),
    visible: true,
    positionOffsets: {x: [50], y: [50]},
    trOffsets: [255],
    scale: [1000, 1000],
  };
  const page = new Map([[5, obj]]);
  const dirtyCalls = [];
  const receiver = Object.assign(Object.create(SiglusPlayer.prototype), {
    objectAddress: () => ({page, index: 2}),
    markObjectsDirty: (path, moved) => dirtyCalls.push({path, moved}),
  });
  const call = (path, v) => SiglusPlayer.prototype.property.call(receiver, path, v);
  assert.equal(call([65, 1, -1, 5, 63, -1, 0], 50), 50);
  assert.equal(call([65, 1, -1, 5, 141, -1, 0], 255), 255);
  assert.equal(call([65, 1, -1, 5, 12], 1000), 1000);
  assert.equal(dirtyCalls.length, 0, 'no-op property writes must not mark objects dirty');
  assert.equal(call([65, 1, -1, 5, 63, -1, 0], 80), 80);
  assert.equal(dirtyCalls.length, 1);
  assert.equal(dirtyCalls[0].moved, obj);
});

test('extracted helpers are re-exported from player.ts for compatibility', () => {
  assert.equal(typeof playerSiglusProperty, 'function');
  const state = makeState();
  assert.equal(playerSiglusProperty(state, [38, 6, -1, 2, 8], 7), 7);
  assert.equal(siglusProperty(state, [38, 6, -1, 2, 8]), 7);
});
