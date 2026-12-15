import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  SIGLUS_OBJECT_EVENT_UNHANDLED,
  siglusEndAllObjectEvents,
  siglusObjectAllEveCommand,
  siglusObjectFrameActionCommand,
  siglusObjectIntEventCommand,
  siglusRunObjectIntEvent,
} from '../dist/engines/siglus/object-event-commands.js';
import {
  SIGLUS_OBJECT_CREATE_UNHANDLED,
  siglusFreeObjectResource,
  siglusInitObjectParam,
  siglusObjectCenterCommand,
  siglusObjectCreateCommand,
  siglusObjectTransformCommand,
} from '../dist/engines/siglus/object-create-commands.js';
import {
  siglusEndAllObjectEvents as routerEndAllObjectEvents,
  siglusObjectCommand,
  siglusRunObjectIntEvent as routerRunObjectIntEvent,
} from '../dist/engines/siglus/object-commands.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';

// Slice 21 split: object-event-commands.ts owns intEvent/offsetEvent/
// all_eve/frame-action timed events (leaf 0x55db90, all_eve 0x55a85f ->
// end 0x5fff20 / check 0x600170); object-create-commands.ts owns
// create/init/free/copy/transform setters. object-commands.ts remains
// the router and re-exports every prior symbol.

function makeState(overrides = {}) {
  const page = new Map();
  const dirty = [];
  const delayCalls = [];
  const state = {
    game: {config: new Map([['OBJECT.CNT', '64']])},
    display: {
      objectGraphic: async () => ({width: 32, height: 16, x: 0, y: 0, centerX: 0, centerY: 0}),
      graphicCutCount: async () => 4,
      graphicPixelChannel: () => 7,
      rectangle: (width, height) => ({width, height, x: 0, y: 0, centerX: 0, centerY: 0}),
      numberGraphic: async () => ({width: 8, height: 8, x: 0, y: 0, centerX: 0, centerY: 0}),
      numberedLooseGraphic: async () => undefined,
      savedThumbnail: async () => ({width: 1, height: 1, x: 0, y: 0, centerX: 0, centerY: 0}),
      openMovie: async () => ({playing: false, play() {}, pause() {}, close() {}}),
      buttonState: () => -1,
    },
    frameActions: new Map(),
    frameActionCounters: new Map(),
    messageFont: {name: 'TestFont', bold: false, shadow: 0, showProportional: false},
    renderObjects: async () => {},
    delay: async (ms, skippable) => {
      delayCalls.push([ms, skippable]);
      return 0;
    },
    skipping: false,
    objectAddress: () => ({page, index: 2}),
    markObjectsDirty: (path, moved) => dirty.push({path, moved}),
    ...overrides,
  };
  return {state, page, dirty, delayCalls};
}

const cmd = (state, tail, ...args) =>
  siglusObjectCommand(state, {path: [37, 2, -1, 1, ...tail], args, named: [], scene: 't'});

const eveCtx = (object, command, args = [], named = [], op) => ({
  object,
  command,
  index: 2,
  path: op === undefined ? [37, 2, -1, 1, command] : [37, 2, -1, 1, command, op],
  args,
  named,
});

test('split leaves are re-exported identically from the router and player', () => {
  assert.equal(routerRunObjectIntEvent, siglusRunObjectIntEvent);
  assert.equal(routerEndAllObjectEvents, siglusEndAllObjectEvents);
  assert.equal(typeof siglusInitObjectParam, 'function');
  assert.equal(typeof siglusFreeObjectResource, 'function');
  assert.equal(typeof siglusObjectCreateCommand, 'function');
});

test('siglusRunObjectIntEvent set/loop/turn preserve base and never clamp (0x55db90)', async () => {
  const object = {...emptyDrawObject(), transparency: 200};
  const state = {renderObjects: async () => {}, delay: async () => 0, skipping: false};
  const run = (key, op, args) =>
    siglusRunObjectIntEvent(
      state,
      object,
      key,
      op,
      args,
      () => object.transparency ?? 255,
      (v) => {
        object.transparency = v;
      },
    );
  // set (op 0): raw dword target 300 stored unclamped; from = current base.
  assert.equal(await run('ch:72', 0, [300, 1000, 0, 0]), 0);
  assert.equal(object.transparency, 300);
  assert.equal(object.intEvents.get('ch:72').from, 200);
  assert.equal(object.intEvents.get('ch:72').mode, 0);
  // loop (op 1 -> 0x5d2100 mode 1) and turn (op 2 -> 0x5d2140 mode 2)
  // preserve the base value instead of overwriting it with the target.
  assert.equal(await run('ch:72', 1, [0, 999, 100, 0, 0]), 0);
  assert.equal(object.transparency, 300);
  assert.equal(object.intEvents.get('ch:72').mode, 1);
  assert.equal(await run('ch:72', 2, [0, 999, 100, 0, 0]), 0);
  assert.equal(object.intEvents.get('ch:72').mode, 2);
  // end (op 3) drops the event without touching the base.
  assert.equal(await run('ch:72', 3, []), 0);
  assert.equal(object.intEvents.has('ch:72'), false);
  assert.equal(object.transparency, 300);
  // Explicit from-value (arg5) wins over the base.
  assert.equal(await run('ch:72', 0, [10, 100, 0, 0, 42]), 0);
  assert.equal(object.intEvents.get('ch:72').from, 42);
  // Unknown op hits the intevent leaf 0x55db90 default past the op-5
  // cmp at 0x55de35: sev2 log (string 0xa51234 at 0x55de4a..0x55de6a)
  // then success tail 0x55de77 (`mov al,1`) with the result slot at its
  // zero default — handled (0), never an unsupported throw.
  assert.equal(await run('ch:72', 6, []), 0);
});

test('siglusRunObjectIntEvent wait only waits on one-shot events (0x67dd50)', async () => {
  const object = {...emptyDrawObject(), x: 5};
  const delayCalls = [];
  let rendered = 0;
  const state = {
    renderObjects: async () => {
      rendered++;
    },
    delay: async (ms, skippable) => {
      delayCalls.push([ms, skippable]);
      return 0;
    },
    skipping: false,
  };
  const run = (op, args = []) =>
    siglusRunObjectIntEvent(
      state,
      object,
      'ch:51',
      op,
      args,
      () => object.x,
      (v) => {
        object.x = v;
      },
    );
  await run(0, [100, 60000, 0, 0]);
  object.positionEvents = {x: {from: 5, started: 0, time: {duration: 10}}};
  assert.equal(await run(4), 0);
  assert.equal(rendered, 1);
  assert.ok(delayCalls[0][0] > 0, 'wait delays by the remaining time');
  assert.equal(object.intEvents.size, 0);
  assert.equal(object.positionEvents.x, undefined, 'wait clears the DOM mirror (0x677bc0)');
  // A loop event is left running by wait.
  await run(1, [0, 50, 1000, 0, 0]);
  const callsBefore = delayCalls.length;
  assert.equal(await run(4), 0);
  assert.equal(object.intEvents.get('ch:51').mode, 1, 'loop event survives wait');
  assert.equal(delayCalls.length, callsBefore);
});

test('siglusObjectIntEventCommand channels, rep lists and sentinel fallthrough', async () => {
  const {state} = makeState();
  const object = {...emptyDrawObject(), x: 7, pattern: 3};
  pageSet(state, object);
  // x_eve set with the specialized DOM mirror keeps mode-0 bookkeeping.
  assert.equal(
    await siglusObjectIntEventCommand(state, eveCtx(object, 51, [70, 1000, 0, 0], [], 0)),
    0,
  );
  assert.equal(object.x, 70);
  assert.equal(object.positionEvents.x.from, 7);
  assert.equal(object.intEvents.get('ch:51').target, 70);
  // scale_x defaults its from-value to the 1000 init scale.
  object.scale = undefined;
  assert.equal(
    await siglusObjectIntEventCommand(state, eveCtx(object, 67, [500, 1000, 0, 0], [], 0)),
    0,
  );
  assert.equal(object.intEvents.get('ch:67').from, 1000);
  assert.deepEqual(object.scale, [500, 1000]);
  // patno eve reads the current pattern as its from-value (0x55a297).
  assert.equal(
    await siglusObjectIntEventCommand(state, eveCtx(object, 90, [9, 100, 0, 0], [], 0)),
    0,
  );
  assert.equal(object.intEvents.get('ch:90').from, 3);
  assert.equal(object.pattern, 9);
  // dst_clip eve 105 writes clip[edge+1] (lea +0x644..+0x6c8).
  assert.equal(
    await siglusObjectIntEventCommand(state, eveCtx(object, 105, [33, 100, 0, 0], [], 0)),
    0,
  );
  assert.equal(object.clip[1], 33);
  // source_clip eve 154 writes the source bounds.
  assert.equal(
    await siglusObjectIntEventCommand(state, eveCtx(object, 154, [44, 100, 0, 0], [], 0)),
    0,
  );
  assert.deepEqual(object.sourceClipBounds, [44, 0, 0, 0]);
  // x_rep_eve loop uses alternate direction only for turn ops (0x55db90).
  const repCtx = {
    object,
    command: 112,
    index: 2,
    path: [37, 2, -1, 1, 112, -1, 0, 2],
    args: [0, 80, 100, 0, 0],
    named: [],
  };
  assert.equal(await siglusObjectIntEventCommand(state, repCtx), 0);
  assert.equal(
    object.offsetEvents.x.get(0).time.direction,
    'alternate',
    'turn (op 2) alternates (0x5d2140)',
  );
  // Non-event commands fall through via the sentinel.
  assert.equal(
    await siglusObjectIntEventCommand(state, eveCtx(object, 53, ['x.jpg'], [], 0)),
    SIGLUS_OBJECT_EVENT_UNHANDLED,
  );
  // 112 with a non-(1|-1) member is terminally unhandled (undefined,
  // NOT the sentinel), matching the pre-split dispatcher return.
  const badMember = {...repCtx, path: [37, 2, -1, 1, 112, 5, 0]};
  assert.equal(await siglusObjectIntEventCommand(state, badMember), undefined);
});

function pageSet(state, object) {
  // Direct helpers take the object in ctx; the page map only matters
  // for router calls. Keep a slot in sync for later router checks.
  state._pageObject = object;
}

test('siglusObjectAllEveCommand end/check/wait (0x5fff20/0x600170/0x67de60)', async () => {
  const {state, delayCalls} = makeState();
  const object = {...emptyDrawObject(), x: 42};
  const alleve = (op) => siglusObjectAllEveCommand(state, eveCtx(object, 91, [], [], op));
  // check with nothing running -> 0.
  assert.equal(await alleve(2), 0);
  // check with a running one-shot event -> 1.
  const now = performance.now();
  object.intEvents = new Map([
    [
      'ch:51',
      {
        mode: 0,
        from: 0,
        target: 9,
        duration: 100000,
        delay: 0,
        easing: 0,
        started: now,
        endAt: now + 100000,
        anchored: true,
      },
    ],
  ]);
  assert.equal(await alleve(2), 1);
  // check with a loop event -> 1 without waiting.
  object.intEvents.set('ch:64', {...object.intEvents.get('ch:51'), mode: 1, endAt: Infinity});
  assert.equal(await alleve(2), 1);
  object.intEvents.delete('ch:64');
  // wait (op 1) delays by the remaining time, then clears one-shot events.
  object.opacity = [10, 100, 0, 0, 0];
  object.opacityStarted = performance.now();
  assert.equal(await alleve(1), 0);
  assert.ok(delayCalls.length >= 1, 'all_eve.wait delays while not skipping');
  assert.equal(object.intEvents.size, 0);
  assert.equal(object.opacity, undefined);
  assert.equal(object.x, 42, 'base values survive all_eve wait');
  // end (op 0) is terminal and preserves bases.
  object.intEvents.set('ch:51', {mode: 0});
  assert.equal(await alleve(0), 0);
  assert.equal(object.intEvents.size, 0);
  assert.equal(object.x, 42);
  // A non-91 command falls through via the sentinel.
  assert.equal(
    await siglusObjectAllEveCommand(state, eveCtx(object, 99, [], [], 0)),
    SIGLUS_OBJECT_EVENT_UNHANDLED,
  );
});

test('all_eve.wait does not delay while skipping', async () => {
  const {state, delayCalls} = makeState({skipping: true});
  const now = performance.now();
  const object = {...emptyDrawObject()};
  object.intEvents = new Map([
    [
      'ch:51',
      {
        mode: 0,
        from: 0,
        target: 9,
        duration: 100000,
        delay: 0,
        easing: 0,
        started: now,
        endAt: now + 100000,
        anchored: true,
      },
    ],
  ]);
  assert.equal(await siglusObjectAllEveCommand(state, eveCtx(object, 91, [], [], 1)), 0);
  assert.deepEqual(delayCalls, [], 'skipping all_eve.wait never calls delay');
  assert.equal(object.intEvents.size, 0);
});

test('siglusEndAllObjectEvents preserves bases and clears every channel (0x5fff20)', () => {
  const object = {
    ...emptyDrawObject(),
    x: 11,
    transparency: 77,
    positionEvents: {x: {from: 0, started: 0, time: {}}},
    scaleEvents: {y: {from: 0, started: 0, time: {}}},
    offsetEvents: {x: new Map([[0, {started: 0, time: {}}]])},
    horizontalMotion: {from: 0, duration: 1, delay: 0, easing: 0, started: 0},
    movement: [1, 2, 3, 0, 0],
    opacity: [1, 2, 3, 0, 0],
    intEvents: new Map([['ch:51', {mode: 0}]]),
  };
  siglusEndAllObjectEvents(object);
  assert.equal(object.intEvents.size, 0);
  assert.equal(object.positionEvents, undefined);
  assert.equal(object.scaleEvents, undefined);
  assert.equal(object.offsetEvents, undefined);
  assert.equal(object.horizontalMotion, undefined);
  assert.equal(object.movement, undefined);
  assert.equal(object.opacity, undefined);
  assert.equal(object.x, 11);
  assert.equal(object.transparency, 77);
});

test('frame-action helper reports the allocated channel count (0x56051f)', async () => {
  const {state} = makeState();
  const object = {...emptyDrawObject(), frameActionChannelCount: 3};
  const result = await siglusObjectFrameActionCommand(state, {
    object,
    command: 115,
    index: 2,
    path: [37, 2, -1, 1, 115, 2],
    args: [],
    scene: 't',
  });
  assert.equal(result, 3);
  const sentinel = await siglusObjectFrameActionCommand(state, {
    object,
    command: 48,
    index: 2,
    path: [37, 2, -1, 1, 48],
    args: [1, 2],
    scene: 't',
  });
  assert.equal(sentinel, SIGLUS_OBJECT_EVENT_UNHANDLED);
});

test('create helpers: direct create_string, center and transform sentinels', async () => {
  const {state, page} = makeState();
  const created = await siglusObjectCreateCommand(state, {
    page,
    id: 1,
    parent: undefined,
    index: 2,
    command: 39,
    path: [37, 2, -1, 1, 39],
    args: ['hello', 1, 10, 20],
    named: [],
    objectPath: [37, 2, -1, 1],
  });
  assert.equal(created, 0);
  assert.equal(page.get(1).type, 3);
  assert.equal(page.get(1).text.size, 12, 'moji defaults at 0x5f5131');
  assert.equal(page.get(1).text.font, 'TestFont');
  // Non-create commands fall through via the create sentinel.
  assert.equal(
    await siglusObjectCreateCommand(state, {
      page,
      id: 1,
      parent: undefined,
      index: 2,
      command: 48,
      path: [37, 2, -1, 1, 48],
      args: [1, 2],
      named: [],
      objectPath: [37, 2, -1, 1],
    }),
    SIGLUS_OBJECT_CREATE_UNHANDLED,
  );
  // Center helper: 2-arg form leaves z untouched (0x559829).
  const centered = {...emptyDrawObject(), centerZ: 77};
  assert.equal(siglusObjectCenterCommand(centered, 158, [512, 300]), 0);
  assert.deepEqual(centered.center, [512, 300]);
  assert.equal(centered.centerZ, 77);
  assert.equal(siglusObjectCenterCommand(centered, 48, [1, 2]), SIGLUS_OBJECT_CREATE_UNHANDLED);
  // Transform helper: set_pos via the extracted setter, sentinel otherwise.
  const dirty = [];
  const tState = {markObjectsDirty: (path, moved) => dirty.push([path, moved])};
  const movedObj = {...emptyDrawObject(), x: 0, y: 0, z: 5};
  assert.equal(
    siglusObjectTransformCommand(tState, {
      object: movedObj,
      parent: undefined,
      command: 48,
      path: [37, 2, -1, 1, 48],
      args: [10, 20, 99],
      named: [],
    }),
    0,
  );
  assert.deepEqual([movedObj.x, movedObj.y, movedObj.z], [10, 20, 99]);
  assert.equal(
    siglusObjectTransformCommand(tState, {
      object: movedObj,
      parent: undefined,
      command: 60,
      path: [37, 2, -1, 1, 60],
      args: [],
      named: [],
    }),
    SIGLUS_OBJECT_CREATE_UNHANDLED,
  );
});

test('router keeps event/create branch order after the split', async () => {
  const {state, page} = makeState();
  const object = {...emptyDrawObject(), x: 1, transparency: 200};
  page.set(1, object);
  // tr_eve.set through the router (event helper, ch:72).
  assert.equal(await cmd(state, [72, 0], 300, 1000, 0, 0), 0);
  assert.equal(object.transparency, 300);
  assert.equal(await cmd(state, [72, 5]), 1);
  // all_eve.end through the router clears the channel, keeps the base.
  assert.equal(await cmd(state, [91, 0]), 0);
  assert.equal(object.intEvents.size, 0);
  assert.equal(object.transparency, 300);
  // create/transform delegations still run in place.
  assert.equal(await cmd(state, [39], 'hi', 1, 3, 4), 0);
  assert.equal(page.get(1).type, 3);
  assert.equal(await cmd(state, [160], -3, 10, 20, 100, 200), 0);
  assert.deepEqual(
    page.get(1).clip,
    [1, 10, 20, 100, 200],
    'set_clip 0x559c9c via transform helper',
  );
  // 112 with an invalid member is terminally undefined and must not
  // fall into the trailing opacity/movement catch-all.
  const target = page.get(1);
  const result = await cmd(state, [112, 5, 0], 1, 2, 3, 4, 5);
  assert.equal(result, undefined);
  assert.equal(target.movement, undefined);
  assert.equal(target.opacity, undefined);
});

test('SiglusPlayer.prototype.objectCommand.call(plainObject) drives the event split', async () => {
  const objects = new Map([[1, {...emptyDrawObject(), x: 5}]]);
  const player = {
    game: {config: new Map()},
    display: {
      objectGraphic: async () => ({width: 1, height: 1, x: 0, y: 0, centerX: 0, centerY: 0}),
      graphicCutCount: async () => 0,
      graphicPixelChannel: () => 0,
      rectangle: (w, h) => ({width: w, height: h, x: 0, y: 0, centerX: 0, centerY: 0}),
      numberGraphic: async () => undefined,
      numberedLooseGraphic: async () => undefined,
      savedThumbnail: async () => ({width: 1, height: 1, x: 0, y: 0, centerX: 0, centerY: 0}),
      openMovie: async () => ({play() {}}),
      buttonState: () => -1,
    },
    frameActions: new Map(),
    frameActionCounters: new Map(),
    renderObjects: async () => {},
    delay: async () => 0,
    objectAddress: () => ({page: objects, index: 2}),
    markObjectsDirty: () => {},
  };
  const viaPlayer = (tail, ...args) =>
    SiglusPlayer.prototype.objectCommand.call(player, {
      path: [37, 2, -1, 1, ...tail],
      args,
      named: [],
    });
  assert.equal(await viaPlayer([51, 0], 80, 1000, 0, 0), 0);
  assert.equal(objects.get(1).x, 80, 'x_eve.set routed through the event helper');
  assert.equal(objects.get(1).intEvents.get('ch:51').from, 5);
  assert.equal(await viaPlayer([91, 0]), 0);
  assert.equal(objects.get(1).intEvents.size, 0);
  assert.equal(objects.get(1).x, 80);
});
