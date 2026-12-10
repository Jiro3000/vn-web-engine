import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  siglusEndAllObjectEvents,
  siglusFreeObjectResource,
  siglusInitObjectParam,
  siglusObjectCommand,
  siglusRunObjectIntEvent,
  siglusWaitObjectMovie,
} from '../dist/engines/siglus/object-commands.js';
import {
  SiglusPlayer,
  siglusObjectCommand as playerSiglusObjectCommand,
} from '../dist/engines/siglus/player.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';

function makeState(overrides = {}) {
  const page = new Map();
  const dirty = [];
  const displayCalls = [];
  const state = {
    game: {config: new Map([['OBJECT.CNT', '64']])},
    display: {
      objectGraphic: async (name, pattern) => {
        displayCalls.push(['objectGraphic', name, pattern]);
        return {width: 32, height: 16, x: 0, y: 0, centerX: 0, centerY: 0};
      },
      graphicCutCount: async () => 4,
      graphicPixelChannel: () => 7,
      rectangle: (width, height, r, g, b, a, x, y) => {
        displayCalls.push(['rectangle', width, height, r, g, b, a, x, y]);
        return {width, height, x, y, centerX: 0, centerY: 0};
      },
      numberGraphic: async (name, spec) => {
        displayCalls.push(['numberGraphic', name, spec.value]);
        return {width: 8, height: 8, x: 0, y: 0, centerX: 0, centerY: 0};
      },
      numberedLooseGraphic: async () => undefined,
      savedThumbnail: async () => ({width: 1, height: 1, x: 0, y: 0, centerX: 0, centerY: 0}),
      openMovie: async (name, loop) => {
        displayCalls.push(['openMovie', name, loop]);
        return {playing: false, play() {}, pause() {}, close() {}};
      },
      buttonState: () => -1,
    },
    frameActions: new Map(),
    frameActionCounters: new Map(),
    messageFont: {name: 'TestFont', bold: false, shadow: 0, showProportional: false},
    renderObjects: async () => {},
    delay: async () => 0,
    objectAddress: () => ({page, index: 2}),
    markObjectsDirty: (path, moved) => dirty.push({path, moved}),
    ...overrides,
  };
  return {state, page, dirty, displayCalls};
}

const cmd = (state, tail, ...args) =>
  siglusObjectCommand(state, {path: [37, 2, -1, 1, ...tail], args, named: [], scene: 't'});

test('object-commands leaves are re-exported from player.js', () => {
  assert.equal(playerSiglusObjectCommand, siglusObjectCommand);
});

test('siglusInitObjectParam resets transform/color/clip/button but preserves resource fields', () => {
  const frame = {width: 4, height: 4, x: 0, y: 0, centerX: 0, centerY: 0};
  const movie = {playing: false};
  const object = {
    ...emptyDrawObject(),
    type: 2,
    name: 'spr',
    frames: [frame],
    x: 10,
    y: 20,
    z: 30,
    visible: true,
    pattern: 3,
    scale: [500, 2000],
    scaleZ: 42,
    transparency: 12,
    colorProps: {mono: 9},
    clip: [1, 1, 2, 3, 4],
    mask: 5,
    tonecurveNo: 2,
    blend: 3,
    button: {id: 1, group: 2},
    flags: [1, 2, 3],
    gan: {file: 'a.gan'},
    frameActionChannelCount: 4,
    renderFlags: 1,
    wipeErase: true,
    wipeCopy: true,
    movie,
    text: {value: 'hi', size: 20, bold: false, shadow: 0},
    intEvents: new Map([['ch:51', {mode: 0}]]),
    opacity: [1, 2, 3, 0, 0],
  };
  siglusInitObjectParam(object);
  // Native 0x5f5730: transform block zeroed, scale defaults 1000, tr 255 (0x5f61ef/0x5f61e5).
  assert.equal(object.visible, false);
  assert.equal(object.pattern, 0);
  assert.equal(object.x + object.y + (object.z ?? 0), 0);
  assert.equal(object.scale, undefined, 'scale getter default is 1000 after init');
  assert.equal(object.transparency, 255);
  assert.equal(object.colorProps, undefined);
  assert.equal(object.clip, undefined);
  assert.equal(object.mask, -1);
  assert.equal(object.tonecurveNo, -1);
  assert.equal(object.blend, 0);
  assert.equal(object.button, undefined);
  assert.deepEqual(object.flags, [0, 0, 0], 'f[] zero-filled by 0x560c70, size preserved');
  assert.equal(object.gan, undefined);
  assert.equal(object.frameActionChannelCount, undefined);
  assert.equal(object.renderFlags, undefined);
  assert.equal(object.intEvents.size, 0);
  assert.equal(object.opacity, undefined);
  // Preserved: graphic/type/name/text/movie/wipe flags.
  assert.equal(object.type, 2);
  assert.equal(object.name, 'spr');
  assert.equal(object.frames[0], frame);
  assert.equal(object.text.value, 'hi');
  assert.equal(object.movie, movie);
  assert.equal(object.wipeErase, true);
  assert.equal(object.wipeCopy, true);
});

test('command 36 (free) resets only the resource block and preserves transform (0x5f5100)', async () => {
  const {state, page} = makeState();
  const child = {...emptyDrawObject(), name: 'kid'};
  const object = {
    ...emptyDrawObject(),
    type: 3,
    name: 'spr',
    frames: [{width: 1, height: 1, x: 0, y: 0}],
    x: 40,
    y: 50,
    visible: true,
    pattern: 2,
    wipeErase: true,
    emoteRepX: 9,
    emoteRepY: 8,
    children: new Map([[0, child]]),
    text: {
      value: 'hello',
      font: 'F',
      bold: true,
      shadow: 2,
      size: 30,
      spaceX: 4,
      spaceY: 5,
      maxChars: 9,
      color: 1,
      shadowColor: 2,
      outlineColor: 3,
      shadowMode: 4,
    },
    number: {value: 42, ketaMax: 3, dispZero: 1, dispSign: 0, tumeruSign: 0, spaceMod: 0, space: 1},
  };
  page.set(1, object);
  state.frameActions.set('37.2.-1.1.114', {path: [37, 2, -1, 1, 114]});
  assert.equal(await cmd(state, [36]), 0);
  assert.equal(page.get(1), object, 'free keeps the slot (no delete)');
  assert.equal(object.type, 0, 'type +0x1ac cleared at 0x5f5120');
  assert.equal(object.name, '');
  assert.deepEqual(object.frames, []);
  assert.equal(object.x, 40, 'transform preserved');
  assert.equal(object.y, 50);
  assert.equal(object.visible, true);
  assert.equal(object.pattern, 2);
  assert.equal(object.children.get(0), child, 'children preserved');
  assert.equal(object.text.value, '');
  assert.equal(object.text.size, 12, 'moji_size reset at 0x5f5131');
  assert.equal(object.text.shadowMode, -1);
  assert.equal(object.text.font, 'F', 'font fields preserved');
  assert.deepEqual(object.number, {
    value: 0,
    ketaMax: 0,
    dispZero: 0,
    dispSign: 0,
    tumeruSign: 0,
    spaceMod: 0,
    space: 0,
  });
  assert.equal(object.emoteRepX, undefined, 'emote_rep_x default -1 (+0x294 at 0x5f53de)');
  assert.equal(object.emoteRepY, undefined);
  assert.ok(state.frameActions.has('37.2.-1.1.114'), '0x5f5100 never touches frame-action storage');
});

test('command 35 (init) drops the slot and clears frame actions', async () => {
  const {state, page} = makeState();
  page.set(1, {...emptyDrawObject(), name: 'spr'});
  state.frameActions.set('37.2.-1.1.114', {path: [37, 2, -1, 1, 114]});
  assert.equal(await cmd(state, [35]), 0);
  assert.equal(page.has(1), false);
  assert.equal(state.frameActions.has('37.2.-1.1.114'), false);
});

test('siglusFreeObjectResource pure helper mirrors the 0x5f5100 block reset', () => {
  const object = {
    ...emptyDrawObject(),
    type: 5,
    name: 'digits',
    frames: [{width: 1, height: 1, x: 0, y: 0}],
    x: 7,
    number: {value: 9, ketaMax: 2, dispZero: 1, dispSign: 1, tumeruSign: 1, spaceMod: 1, space: 3},
    weather: {mode: 1, params: {}, started: 0},
    rect: {left: 0, top: 0, right: 5, bottom: 5, r: 1, g: 2, b: 3, a: 4},
  };
  siglusFreeObjectResource(object, {mojiColor: 10, shadowColor: 20, fuchiColor: 30});
  assert.equal(object.type, 0);
  assert.equal(object.weather, undefined);
  assert.equal(object.rect, undefined);
  assert.equal(object.number.value, 0);
  assert.equal(object.x, 7);
});

test('create_rect wraps color args to bytes and truncates coords (JT[40] byte reads)', async () => {
  const {state, page, displayCalls} = makeState();
  assert.equal(await cmd(state, [40], 10.9, 20, 110, 80, 256, -1, 300, 511), 0);
  const object = page.get(1);
  assert.equal(object.type, 1);
  assert.deepEqual(object.rect, {
    left: 10,
    top: 20,
    right: 110,
    bottom: 80,
    r: 0,
    g: 255,
    b: 44,
    a: 255,
  });
  assert.deepEqual(displayCalls.at(-1), ['rectangle', 100, 60, 0, 255, 44, 255, 10, 20]);
  assert.equal(object.visible, false, '8-arg form leaves disp at the init default');
  assert.equal(await cmd(state, [40], 0, 0, 5, 5, 1, 2, 3, 4, 1, 30, 40), 0);
  assert.equal(page.get(1).visible, true);
  assert.deepEqual([page.get(1).x, page.get(1).y], [30, 40]);
});

test('empty-filename creates leave the slot empty without touching the display (native sev10 paths)', async () => {
  const {state, page, displayCalls} = makeState();
  page.set(1, {...emptyDrawObject(), name: 'old'});
  assert.equal(await cmd(state, [38], ''), 0);
  assert.equal(page.has(1), false, 'create("") clears the slot');
  assert.equal(await cmd(state, [132], ''), 0);
  assert.equal(page.has(1), false, 'create_number("") leaves the init-empty slot');
  assert.equal(await cmd(state, [129], '', 1, 10, 20), 0);
  assert.equal(page.has(1), false, 'create_weather("") ignores the tail x/y/disp args');
  assert.equal(await cmd(state, [120], ''), 0);
  assert.equal(page.has(1), false);
  assert.deepEqual(displayCalls, [], 'no graphic/movie load is attempted for empty names');
  // Non-empty weather/number/movie creates still work.
  assert.equal(await cmd(state, [129], 'snow', 1, 10, 20), 0);
  assert.equal(page.get(1).type, 4);
  assert.equal(await cmd(state, [132], 'digits', 1, 45, 99), 0);
  assert.equal(page.get(1).type, 5);
  assert.deepEqual([page.get(1).x, page.get(1).y], [45, 99]);
  assert.equal(await cmd(state, [120], 'op.mpg', 1, 3, 4), 0);
  assert.equal(page.get(1).type, 9);
  assert.deepEqual(displayCalls.at(-1), ['openMovie', 'op.mpg', false]);
});

test('create_string applies moji defaults and int32 x/y (0x5f5131..0x5f5195)', async () => {
  const {state, page} = makeState();
  assert.equal(await cmd(state, [39], 'hello', 1, 10.9, 20.7), 0);
  const object = page.get(1);
  assert.equal(object.type, 3);
  assert.equal(object.text.value, 'hello');
  assert.equal(object.text.size, 12);
  assert.equal(object.text.shadowMode, -1);
  assert.equal(object.text.font, 'TestFont');
  assert.deepEqual([object.x, object.y], [10, 20]);
  assert.equal(
    await cmd(state, [39]),
    0,
    'missing string arg defaults to empty, not \"undefined\"',
  );
  assert.equal(page.get(1).text.value, '');
});

test('set_pos truncates to int32 and a z-only change still marks dirty (0x559782)', async () => {
  const {state, page, dirty} = makeState();
  const object = {...emptyDrawObject(), x: 10, y: 20, z: 5};
  page.set(1, object);
  assert.equal(await cmd(state, [48], 10.9, 20.9), 0);
  assert.deepEqual([object.x, object.y], [10, 20]);
  assert.equal(dirty.length, 0, 'same-coords set_pos is a no-op for repaint');
  assert.equal(await cmd(state, [48], 10, 20, 99), 0);
  assert.equal(object.z, 99);
  assert.equal(dirty.length, 1, 'z-only change must repaint');
  assert.equal(dirty[0].moved, object);
  assert.equal(await cmd(state, [48], 10, 20, 99), 0);
  assert.equal(dirty.length, 1, 'identical z does not repaint again');
});

test('set_scale truncates int32 (0x559a25 dword stores)', async () => {
  const {state, page} = makeState();
  page.set(1, {...emptyDrawObject()});
  assert.equal(await cmd(state, [49], 1500.9, 250.2), 0);
  assert.deepEqual(page.get(1).scale, [1500, 250]);
  assert.equal(await cmd(state, [49], 1500, 250, 700), 0);
  assert.equal(page.get(1).scaleZ, 700);
});

test('copy with an unresolvable source reference clears the target instead of throwing (0x55ba62)', async () => {
  const {state, page} = makeState();
  page.set(1, {...emptyDrawObject(), name: 'old'});
  assert.equal(await cmd(state, [41], 42), 0);
  assert.equal(page.has(1), false);
});

test('center/center_rep 2-arg forms leave z untouched, 3-arg sets it (0x559829/0x559927)', async () => {
  const {state, page} = makeState();
  page.set(1, {...emptyDrawObject(), centerZ: 77, centerRepZ: 88});
  assert.equal(await cmd(state, [158], 512, 300), 0);
  assert.deepEqual(page.get(1).center, [512, 300]);
  assert.equal(page.get(1).centerZ, 77);
  assert.equal(await cmd(state, [158], 1, 2, 3), 0);
  assert.equal(page.get(1).centerZ, 3);
  assert.equal(await cmd(state, [159], 30, -10), 0);
  assert.deepEqual(page.get(1).centerRep, [30, -10]);
  assert.equal(page.get(1).centerRepZ, 88);
  assert.equal(await cmd(state, [159], 30, -10, 9), 0);
  assert.equal(page.get(1).centerRepZ, 9);
});

test('set_clip normalizes the use flag with setne semantics (0x559c9c)', async () => {
  const {state, page} = makeState();
  page.set(1, {...emptyDrawObject()});
  assert.equal(await cmd(state, [160], -3, 10, 20, 100, 200), 0);
  assert.deepEqual(page.get(1).clip, [1, 10, 20, 100, 200]);
  assert.equal(await cmd(state, [160], 0, 10, 20, 100, 200), 0);
  assert.equal(page.get(1).clip[0], 0);
  assert.equal(await cmd(state, [161], 5, 1, 2, 3, 4), 0);
  assert.equal(page.get(1).sourceClipEnabled, true);
  assert.deepEqual(page.get(1).sourceClipBounds, [1, 2, 3, 4]);
});

test('child-count resize truncates the count to int32', async () => {
  const {state, page} = makeState();
  const parent = {...emptyDrawObject(), children: page};
  page.set(0, {...emptyDrawObject()});
  page.set(1, {...emptyDrawObject()});
  page.set(2, {...emptyDrawObject()});
  state.objectAddress = () => ({page, index: 2, parent});
  const resize = (n) =>
    siglusObjectCommand(state, {path: [37, 2, 4], args: [n], named: [], scene: 't'});
  assert.equal(await resize(2.7), 0);
  assert.equal(parent.childCount, 2);
  assert.deepEqual([...page.keys()], [0, 1], 'removed children are destroyed (dtor 0x556bb0)');
});

test('intEvent set stores the raw target (leaf 0x55db90 never clamps) and check/end round-trip', async () => {
  const {state, page} = makeState();
  const object = {...emptyDrawObject(), transparency: 200};
  page.set(1, object);
  // tr_eve.set with target 300: the property setter would clamp to 255, the
  // event leaf stores the dword raw (0x55dc48).
  assert.equal(await cmd(state, [72, 0], 300, 1000, 0, 0), 0);
  assert.equal(object.transparency, 300);
  assert.equal(object.intEvents.get('ch:72').from, 200);
  assert.equal(await cmd(state, [72, 5]), 1, 'check reports the running event');
  assert.equal(await cmd(state, [72, 3]), 0, 'end (loop_type=-1 at 0x55dd35)');
  assert.equal(object.transparency, 300, 'end preserves the base value');
  assert.equal(await cmd(state, [72, 5]), 0);
  // x_eve loop preserves the base x until end.
  object.x = 25;
  assert.equal(await cmd(state, [51, 1], 10, 90, 200, 0, 0), 0);
  assert.equal(object.x, 25);
  assert.equal(object.intEvents.get('ch:51').mode, 1);
  assert.equal(await cmd(state, [51, 3]), 0);
  assert.equal(object.x, 25);
  assert.equal(object.intEvents.has('ch:51'), false);
});

test('all_eve.end clears every event channel but preserves base values (0x5fff20)', async () => {
  const {state, page} = makeState();
  const object = {
    ...emptyDrawObject(),
    x: 42,
    positionEvents: {x: {from: 0, started: 0, time: {}}},
    scaleEvents: {x: {from: 0, started: 0, time: {}}},
    opacity: [10, 100, 0, 0, 0],
    intEvents: new Map([['ch:51', {mode: 0}]]),
  };
  page.set(1, object);
  assert.equal(await cmd(state, [91, 0]), 0);
  assert.equal(object.positionEvents, undefined);
  assert.equal(object.scaleEvents, undefined);
  assert.equal(object.opacity, undefined);
  assert.equal(object.intEvents.size, 0);
  assert.equal(object.x, 42);
  // Pure helper parity.
  const other = {...emptyDrawObject(), x: 1, intEvents: new Map([['k', {}]])};
  siglusEndAllObjectEvents(other);
  assert.equal(other.intEvents.size, 0);
  assert.equal(other.x, 1);
});

test('siglusRunObjectIntEvent wait clears the DOM animation mirror (disc-113)', async () => {
  const object = {...emptyDrawObject(), x: 5};
  let rendered = 0;
  const state = {
    renderObjects: async () => {
      rendered++;
    },
    delay: async () => 0,
    skipping: false,
  };
  const set = await siglusRunObjectIntEvent(
    state,
    object,
    'ch:51',
    0,
    [100, 10, 0, 0],
    () => object.x,
    (v) => {
      object.x = v;
    },
  );
  assert.equal(set, 0);
  assert.equal(object.x, 100);
  object.positionEvents = {x: {from: 5, started: 0, time: {duration: 10}}};
  const waited = await siglusRunObjectIntEvent(
    state,
    object,
    'ch:51',
    4,
    [],
    () => object.x,
    (v) => {
      object.x = v;
    },
  );
  assert.equal(waited, 0);
  assert.equal(rendered, 1);
  assert.equal(object.intEvents.size, 0);
  assert.equal(object.positionEvents.x, undefined, 'wait clears positionEvents.x mirror');
});

test('siglusWaitObjectMovie pauses and reports 1 when the delay is skipped', async () => {
  const movie = {
    playing: true,
    pauses: 0,
    pause() {
      this.playing = false;
      this.pauses++;
    },
  };
  const state = {renderObjects: async () => {}, delay: async () => 1};
  assert.equal(await siglusWaitObjectMovie(state, movie, true), 1);
  assert.equal(movie.pauses, 1);
  movie.playing = false;
  assert.equal(await siglusWaitObjectMovie(state, movie, true), 0);
});

test('missing-parent child access returns empty/0 without throwing (0x641df0)', async () => {
  const {state} = makeState({
    objectAddress: () => ({page: new Map(), index: 2, missingParent: true}),
  });
  const getName = () =>
    siglusObjectCommand(state, {
      path: [37, 2, -1, 99, 93, -1, 0, 62],
      args: [],
      named: [],
      scene: 't',
    });
  assert.equal(await getName(), '');
  const setPos = () =>
    siglusObjectCommand(state, {
      path: [37, 2, -1, 99, 93, -1, 0, 48],
      args: [1, 2],
      named: [],
      scene: 't',
    });
  assert.equal(await setPos(), 0);
});

test('SiglusPlayer.prototype.objectCommand.call(plainObject) still drives the extracted dispatcher', async () => {
  const objects = new Map();
  const player = {
    objectAddress: () => ({page: objects, index: 2}),
    markObjectsDirty: () => {},
  };
  const command = (id, ...args) =>
    SiglusPlayer.prototype.objectCommand.call(player, {path: [37, 2, -1, 1, id], args, named: []});
  assert.equal(await command(158, 512, 300), 0);
  assert.deepEqual(objects.get(1).center, [512, 300]);
  assert.equal(await command(49, 1500, 250), 0);
  assert.deepEqual(objects.get(1).scale, [1500, 250]);
});
