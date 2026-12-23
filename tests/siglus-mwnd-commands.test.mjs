import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  siglusBtnSelCommand,
  siglusRunSelbtn,
  siglusStageMwndCommand,
  siglusWorldCommand,
} from '../dist/engines/siglus/mwnd-commands.js';
import {
  SiglusPlayer,
  siglusBtnSelCommand as playerSiglusBtnSelCommand,
  siglusRunSelbtn as playerSiglusRunSelbtn,
  siglusStageMwndCommand as playerSiglusStageMwndCommand,
  siglusWorldCommand as playerSiglusWorldCommand,
} from '../dist/engines/siglus/player.js';
import {freshSiglusWorld} from '../dist/engines/siglus/world-state.js';

function makeDisplay(calls, overrides = {}) {
  const stageHandlers = new Map();
  return {
    messageWindow: 0,
    stage: {
      addEventListener: (type, listener) => stageHandlers.set(type, listener),
      removeEventListener: (type) => stageHandlers.delete(type),
    },
    stageHandlers,
    openMessage: (anime) => {
      calls.push(['openMessage', anime]);
      return Promise.resolve();
    },
    closeMessage: () => calls.push(['closeMessage']),
    closeMessageWithAnimation: async (anime) => calls.push(['closeMessageWithAnimation', anime]),
    isMessageOpen: () => true,
    clearText: () => calls.push(['clearText']),
    setTextSize: (size) => calls.push(['setTextSize', size]),
    setMessageTextColor: (color, window) => calls.push(['setMessageTextColor', color, window]),
    resetMwndPenOffset: () => calls.push(['resetMwndPenOffset']),
    setMwndPenOffset: (x, y) => calls.push(['setMwndPenOffset', x, y]),
    clearMwndLayerTupleFlag: () => calls.push(['clearMwndLayerTupleFlag']),
    setMwndLayerTuple: (values) => calls.push(['setMwndLayerTuple', values]),
    setMessageFrameFile: async (window, file) => calls.push(['setMessageFrameFile', window, file]),
    setMessageFilterFile: async (window, file) =>
      calls.push(['setMessageFilterFile', window, file]),
    messageButtonCount: (window) => {
      calls.push(['messageButtonCount', window]);
      return 3;
    },
    messageButtonPointerState: (window, id) => {
      calls.push(['messageButtonPointerState', window, id]);
      return 2;
    },
    messageButtonPositionEventActive: (window, id, axis) => {
      calls.push(['messageButtonPositionEventActive', window, id, axis]);
      return true;
    },
    endMessageButtonPositionEvent: (window, id, axis) =>
      calls.push(['endMessageButtonPositionEvent', window, id, axis]),
    offsetMessageButton: (...args) => calls.push(['offsetMessageButton', ...args]),
    showSelectionButtons: async () => {},
    finishSelectionButtons: async (...args) => calls.push(['finishSelectionButtons', ...args]),
    clearSelectionButtons: () => calls.push(['clearSelectionButtons']),
    selectionInputReady: () => true,
    ...overrides,
  };
}

function makeState(overrides = {}) {
  const calls = [];
  const config = new Map([
    ['MWND.000.OPEN_ANIME_TYPE', '2'],
    ['MWND.000.OPEN_ANIME_TIME', '250'],
    ['MWND.000.CLOSE_ANIME_TYPE', '3'],
    ['MWND.000.CLOSE_ANIME_TIME', '300'],
    ['MWND.000.MOJI_CNT', '28, 4'],
    ['MWND.000.WAKU_NO', '0'],
    ['MWND.ORDER', '200'],
    ['WAKU.000.WAKU_FILE', '"waku_default"'],
    ['WAKU.000.FILTER_FILE', '"filter_default"'],
  ]);
  const state = {
    game: {config, saveKey: 'test-mwnd-commands'},
    display: makeDisplay(calls),
    messageFaces: new Map(),
    pageVoices: [{id: 1}],
    pendingText: true,
    mwndWindowOverrides: new Map(),
    messageOpenAnimations: new Map(),
    messageCloseAnimations: new Map(),
    messageFrameFiles: new Map(),
    messageFilterFiles: new Map(),
    worldsByPage: new Map(),
    btnSelItemsByPage: new Map(),
    controller: new AbortController(),
    skip: true,
    skipping: false,
    scriptMessageAnimationsDisabled: false,
    readFlags: new Map(),
    lastSelectionMessage: '',
    audio: {stop: (...args) => calls.push(['audioStop', ...args])},
    options: new Map(),
    namaeValues: new Map(),
    systemOption: () => false,
    releaseUnusedObjectMovies: () => calls.push(['releaseUnusedObjectMovies']),
    ...overrides,
  };
  return {state, calls, config};
}

const mwnd = (state, op, idx = 0, ...args) =>
  siglusStageMwndCommand(
    state,
    {path: [38, 3, -1, idx, op], args, named: [], scene: 'main', line: 1},
    [38, 3, -1, idx, op],
    args,
  );

test('mwnd-commands leaves are re-exported from player.js', () => {
  assert.equal(playerSiglusStageMwndCommand, siglusStageMwndCommand);
  assert.equal(playerSiglusBtnSelCommand, siglusBtnSelCommand);
  assert.equal(playerSiglusWorldCommand, siglusWorldCommand);
  assert.equal(playerSiglusRunSelbtn, siglusRunSelbtn);
});

test('stage.mwnd anime defaults, overrides, setters and inits (0x555427..0x55549e)', async () => {
  const {state} = makeState();
  assert.equal(await mwnd(state, 36), 2, 'get_default_open_anime_type');
  assert.equal(await mwnd(state, 33), 250, 'get_default_open_anime_time');
  assert.equal(await mwnd(state, 40), 3, 'get_default_close_anime_type');
  assert.equal(await mwnd(state, 39), 300, 'get_default_close_anime_time');
  assert.equal(await mwnd(state, 48), 2, 'get_open_anime_type active falls back to config');
  assert.equal(await mwnd(state, 47), 250);
  assert.equal(await mwnd(state, 38), 3);
  assert.equal(await mwnd(state, 46), 300);
  await mwnd(state, 37, 0, 5);
  await mwnd(state, 34, 0, 420);
  assert.equal(await mwnd(state, 48), 5, 'active getter returns the override (0x5553e7)');
  assert.equal(await mwnd(state, 47), 420);
  assert.equal(await mwnd(state, 33), 250, 'default getter ignores the override');
  await mwnd(state, 41);
  assert.equal(await mwnd(state, 48), 2, 'init_open_anime_type restores the default');
  assert.equal(state.messageOpenAnimations.get(0).time, 420, 'time override survives type init');
  await mwnd(state, 42);
  assert.equal(state.messageOpenAnimations.has(0), false, 'empty settings leave the map');
  await mwnd(state, 45, 0, 7);
  await mwnd(state, 35, 0, 99);
  assert.equal(await mwnd(state, 38), 7);
  assert.equal(await mwnd(state, 46), 99);
  await mwnd(state, 43);
  await mwnd(state, 44);
  assert.equal(state.messageCloseAnimations.has(0), false);
});

test('stage.mwnd window_pos/size/moji_cnt and resets (0x55518e..0x555315)', async () => {
  const {state, config} = makeState();
  config.set('MWND.000.WINDOW_POS', '10, 20');
  config.set('MWND.000.WINDOW_SIZE', '800, 600');
  assert.equal(await mwnd(state, 70), 10);
  assert.equal(await mwnd(state, 71), 20);
  assert.equal(await mwnd(state, 72), 800);
  assert.equal(await mwnd(state, 73), 600);
  // Native 76 reads [esi+0x164] cnt_y (rows=4); 77 reads [esi+0x160] cnt_x (cols=28).
  assert.equal(await mwnd(state, 76), 4, 'case 76 is cnt_y');
  assert.equal(await mwnd(state, 77), 28, 'case 77 is cnt_x');
  await mwnd(state, 68, 0, 100, 200);
  await mwnd(state, 69, 0, 640, 480);
  await mwnd(state, 75, 0, 40, 5);
  assert.deepEqual(
    [await mwnd(state, 70), await mwnd(state, 71), await mwnd(state, 72), await mwnd(state, 73)],
    [100, 200, 640, 480],
  );
  assert.equal(await mwnd(state, 76), 5, 'mojiCnt_y override wins');
  assert.equal(await mwnd(state, 77), 40, 'mojiCnt_x override wins');
  await mwnd(state, 66);
  await mwnd(state, 67);
  await mwnd(state, 74);
  assert.deepEqual(
    [await mwnd(state, 70), await mwnd(state, 76), await mwnd(state, 77)],
    [10, 4, 28],
    'resets restore the Gameexe layout',
  );
});

test('stage.mwnd layer/order and check_open (0x5550c6, 0x5550f4, 0x5540bc)', async () => {
  const {state} = makeState();
  assert.equal(await mwnd(state, 10), 0, 'layer defaults to 0');
  assert.equal(await mwnd(state, 11), 200, 'order defaults to MWND.ORDER');
  await mwnd(state, 10, 0, 5);
  await mwnd(state, 11, 0, 250);
  assert.equal(await mwnd(state, 10), 5);
  assert.equal(await mwnd(state, 11), 250);
  assert.equal(await mwnd(state, 65), 1, 'active window reports open (0x5540bc)');
  assert.equal(await mwnd(state, 65, 1), 0, 'non-active window reports closed in the web model');
  state.display.isMessageOpen = () => false;
  assert.equal(await mwnd(state, 65), 0);
});

test('stage.mwnd open_wait joins the animation, open_nowait does not await (0x554036/0x554095/0x5540b0)', async () => {
  const {state, calls} = makeState();
  const resolvers = [];
  state.display.openMessage = (anime) => {
    calls.push(['openMessage', anime]);
    return new Promise((resolve) => resolvers.push(resolve));
  };
  assert.equal(await mwnd(state, 16), 0, 'open_nowait returns while the animation runs');
  assert.deepEqual(calls.at(-1), ['openMessage', {type: 2, time: 250}]);
  let settled = false;
  const waiting = mwnd(state, 15).then(() => (settled = true));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(settled, false, 'open_wait (15) awaits the joined animation');
  resolvers.at(-1)();
  await waiting;
  assert.equal(settled, true);
  const opening = mwnd(state, 1);
  await Promise.resolve();
  resolvers.at(-1)();
  assert.equal(await opening, 0, 'open (1) also waits');
  // Non-active windows never touch the single web display window.
  const before = calls.length;
  assert.equal(await mwnd(state, 16, 1), 0);
  assert.equal(calls.length, before);
});

test('stage.mwnd close_wait animates, close_nowait closes immediately (0x5540d1/0x554fe8)', async () => {
  const {state, calls} = makeState();
  state.messageFaces.set(0, new Map([[1, {name: 'face'}]]));
  assert.equal(await mwnd(state, 2), 0);
  assert.deepEqual(calls.at(-1), ['closeMessageWithAnimation', {type: 3, time: 300}]);
  assert.deepEqual(state.pageVoices, []);
  assert.equal(state.pendingText, false);
  assert.equal(state.messageFaces.has(0), false);
  state.pageVoices = [{id: 2}];
  calls.length = 0;
  assert.equal(await mwnd(state, 22), 0);
  assert.deepEqual(calls, [['closeMessage']], 'close_nowait skips the animation');
  assert.deepEqual(state.pageVoices, []);
  // Non-active close only drops that window's faces.
  state.messageFaces.set(1, new Map([[0, {name: 'x'}]]));
  state.pageVoices = [{id: 3}];
  calls.length = 0;
  assert.equal(await mwnd(state, 2, 1), 0);
  assert.deepEqual(calls, []);
  assert.equal(state.messageFaces.has(1), false);
  assert.deepEqual(state.pageVoices, [{id: 3}], 'page voices belong to the active window');
});

test('stage.mwnd end_close on a closed window preserves faces (0x5540df)', async () => {
  const {state, calls} = makeState();
  state.display.isMessageOpen = () => false;
  state.messageFaces.set(0, new Map([[1, {name: 'face'}]]));
  assert.equal(await mwnd(state, 14), 0);
  assert.equal(state.messageFaces.has(0), true, 'native exits before any clear at 0x5540e6');
  assert.deepEqual(state.pageVoices, [{id: 1}]);
  assert.deepEqual(calls, []);
  state.display.isMessageOpen = () => true;
  assert.equal(await mwnd(state, 14), 0);
  assert.equal(state.messageFaces.has(0), false);
  assert.deepEqual(calls, [['closeMessage']]);
});

test('stage.mwnd clear resets wait state and stops voice (0x55424e)', async () => {
  const {state, calls} = makeState({
    skipTriggerFired: true,
    msgAsyncMode: true,
    msgAsyncModeOnce: true,
    autoModeMojiCnt: 9,
    lastKoeNo: 44,
    lastKoeChar: 2,
  });
  state.messageFaces.set(0, new Map([[0, {name: 'f'}]]));
  assert.equal(await mwnd(state, 3), 0);
  assert.equal(state.messageFaces.has(0), false);
  assert.equal(state.skipTriggerFired, false);
  assert.equal(state.msgAsyncMode, false);
  assert.equal(state.msgAsyncModeOnce, false);
  assert.equal(state.autoModeMojiCnt, 0);
  assert.equal(state.lastKoeNo, -1);
  assert.equal(state.lastKoeChar, -1);
  assert.ok(calls.some((c) => c[0] === 'clearText'));
  assert.ok(calls.some((c) => c[0] === 'audioStop' && c[1] === 'voice' && c[2] === 100));
  // Non-active clear must not touch the active text.
  calls.length = 0;
  state.messageFaces.set(1, new Map([[0, {name: 'g'}]]));
  state.pageVoices = [{id: 9}];
  assert.equal(await mwnd(state, 3, 1), 0);
  assert.equal(state.messageFaces.has(1), false);
  assert.deepEqual(state.pageVoices, [{id: 9}]);
  assert.equal(
    calls.some((c) => c[0] === 'clearText'),
    false,
  );
});

test('stage.mwnd size and color queue behind a pending reveal (0x554cae/0x554d43)', async () => {
  const queued = [];
  const {state, calls} = makeState({queueMessageAction: (action) => queued.push(action)});
  await mwnd(state, 7, 0, 42);
  await mwnd(state, 8, 1, 7);
  assert.equal(queued.length, 2, 'size and color are queued, not applied immediately');
  assert.deepEqual(calls, []);
  for (const action of queued) action();
  assert.deepEqual(calls, [
    ['setTextSize', 42],
    ['setMessageTextColor', 7, 1],
  ]);
  queued.length = 0;
  calls.length = 0;
  await mwnd(state, 8);
  queued[0]();
  assert.deepEqual(calls, [['setMessageTextColor', -1, 0]], 'color() resets to -1 (0x554d7a)');
});

test('stage.mwnd pen offset and layer tuple forms (0x554c3c/0x554dd8)', async () => {
  const {state, calls} = makeState();
  await mwnd(state, 84);
  await mwnd(state, 84, 0, 10, 20);
  await mwnd(state, 84, 0, 10);
  assert.deepEqual(calls, [['resetMwndPenOffset'], ['setMwndPenOffset', 10, 20]]);
  calls.length = 0;
  await mwnd(state, 86);
  await mwnd(state, 86, 0, 1, 2, 3);
  await mwnd(state, 86, 0, 1, 2, 3, 4, 5);
  assert.deepEqual(calls, [['clearMwndLayerTupleFlag'], ['setMwndLayerTuple', [1, 2, 3, 0]]]);
});

test('stage.mwnd waku/filter file accessors (0x553f7c..0x554013)', async () => {
  const {state, calls} = makeState();
  assert.equal(await mwnd(state, 80), 'waku_default');
  assert.equal(await mwnd(state, 83), 'filter_default');
  await mwnd(state, 78, 0, 'waku_custom');
  await mwnd(state, 81, 0, 'filter_custom');
  assert.equal(await mwnd(state, 80), 'waku_custom');
  assert.equal(await mwnd(state, 83), 'filter_custom');
  assert.deepEqual(calls, [
    ['setMessageFrameFile', 0, 'waku_custom'],
    ['setMessageFilterFile', 0, 'filter_custom'],
  ]);
  await mwnd(state, 79);
  await mwnd(state, 82);
  assert.equal(await mwnd(state, 80), 'waku_default', 'init_waku_file restores Gameexe');
  assert.equal(await mwnd(state, 83), 'filter_default');
  assert.deepEqual(calls.at(-2), ['setMessageFrameFile', 0, '']);
  assert.deepEqual(calls.at(-1), ['setMessageFilterFile', 0, '']);
});

test('stage.mwnd button count, pointer state and position events (0x555122)', async () => {
  const {state, calls} = makeState();
  const cmd = (path, ...args) =>
    siglusStageMwndCommand(state, {path, args, named: [], scene: 'main', line: 1}, path, args);
  assert.equal(await cmd([38, 3, -1, 0, 32, 3]), 3);
  assert.equal(await cmd([38, 3, -1, 0, 32, -1, 2, 124]), 2);
  assert.equal(await cmd([38, 3, -1, 0, 32, -1, 2, 51, 5]), 1);
  assert.equal(await cmd([38, 3, -1, 0, 32, -1, 2, 64, 3]), 0);
  assert.equal(await cmd([38, 3, -1, 0, 32, -1, 2, 51, 7], 12.9, 250.7, -50.8, 1.9), 0);
  assert.deepEqual(calls, [
    ['messageButtonCount', 0],
    ['messageButtonPointerState', 0, 2],
    ['messageButtonPositionEventActive', 0, 2, 'x'],
    ['endMessageButtonPositionEvent', 0, 2, 'y'],
    [
      'offsetMessageButton',
      0,
      2,
      'x',
      12,
      {
        duration: 250,
        delay: -50,
        easing: 'cubic-bezier(0.3333333333, 0, 0.6666666667, 0.3333333333)',
        fill: 'backwards',
      },
    ],
  ]);
});

test('stage.mwnd button rep-list resize and offsets delegate through helpers', async () => {
  const lists = new Map();
  const updates = [];
  const {state} = makeState({
    messageButtonList: (path) =>
      lists.get(path.join('.')) ?? lists.set(path.join('.'), []).get(path.join('.')),
    updateMessageButton: (path, list, timing) => updates.push([[...path], [...list], timing]),
  });
  const resize = [38, 3, -1, 0, 32, -1, 2, 54, 2];
  assert.equal(
    await siglusStageMwndCommand(
      state,
      {path: resize, args: [2], named: [], scene: 'main'},
      resize,
      [2],
    ),
    0,
  );
  const repPath = [38, 3, -1, 0, 32, -1, 2, 112, -1, 1, 0];
  assert.equal(
    await siglusStageMwndCommand(
      state,
      {path: repPath, args: [7, 100, 5, 0], named: [], scene: 'main'},
      repPath,
      [7, 100, 5, 0],
    ),
    0,
  );
  assert.equal(updates.length, 2);
  assert.deepEqual(updates[1][1], [undefined, 7]);
  assert.equal(updates[1][2].duration, 100);
});

test('stage.mwnd object delegation ops and unhandled fallthrough', async () => {
  const seen = [];
  const {state} = makeState({
    objectCommand: async (command) => {
      seen.push(command.path);
      return 9;
    },
  });
  const command = {path: [38, 3, -1, 0, 30], args: [], named: [], scene: 'main', line: 1};
  assert.equal(await siglusStageMwndCommand(state, command, command.path, []), 9);
  assert.deepEqual(seen, [[38, 3, -1, 0, 30]]);
  assert.equal(await mwnd(state, 23), undefined, 'native error-logger ops stay unhandled');
});

test('btnselitem_list alloc/free and item delegation (0x5556e0)', async () => {
  const seen = [];
  const {state, calls} = makeState({
    objectCommand: async (command) => {
      seen.push(command.path);
      return 5;
    },
  });
  const cmdFor = (path) => ({path, args: [], named: [], scene: 'main', line: 1});
  assert.equal(siglusBtnSelCommand(state, 38, [38, 5, 1], [2], cmdFor([38, 5, 1])), 0);
  assert.equal(state.btnSelItemsByPage.get(38).length, 2);
  assert.ok(calls.some((c) => c[0] === 'releaseUnusedObjectMovies'));
  assert.equal(siglusBtnSelCommand(state, 38, [38, 5, 1], [-3], cmdFor([38, 5, 1])), 0);
  assert.equal(
    state.btnSelItemsByPage.get(38).length,
    0,
    'negative resize leaves the cleared list empty',
  );
  siglusBtnSelCommand(state, 38, [38, 5, 1], [2], cmdFor([38, 5, 1]));
  assert.equal(
    await siglusBtnSelCommand(state, 38, [38, 5, -1, 1, 0], [], cmdFor([38, 5, -1, 1, 0])),
    5,
  );
  assert.deepEqual(seen.at(-1), [38, 5, -1, 1, 0]);
  assert.equal(
    siglusBtnSelCommand(state, 38, [38, 5, -1, 1, 4], [], cmdFor([38, 5, -1, 1, 4])),
    undefined,
  );
  assert.equal(
    await siglusBtnSelCommand(state, 38, [38, 5, -1, 9, 0], [], cmdFor([38, 5, -1, 9, 0])),
    5,
    'missing item still delegates object form',
  );
  assert.equal(
    siglusBtnSelCommand(state, 38, [38, 5, -1, 9, 4], [], cmdFor([38, 5, -1, 9, 4])),
    0,
    'missing item reads 0 for non-object forms',
  );
  assert.equal(siglusBtnSelCommand(state, 38, [38, 5, 9], [], cmdFor([38, 5, 9])), undefined);
  assert.equal(siglusBtnSelCommand(state, 38, [38, 5, 2], [], cmdFor([38, 5, 2])), 0);
  assert.equal(state.btnSelItemsByPage.get(38).length, 0);
  // Pages are independent (member 5 on front vs back stage).
  siglusBtnSelCommand(state, 37, [37, 5, 1], [1], cmdFor([37, 5, 1]));
  assert.equal(state.btnSelItemsByPage.get(37).length, 1);
  assert.equal(state.btnSelItemsByPage.get(38).length, 0);
});

test('world_list alloc/free and channel accessors (0x56675d/0x56678c/0x56e560)', () => {
  const {state} = makeState();
  const wcmd = (tail, ...args) => siglusWorldCommand(state, 38, 8, [38, 8, ...tail], args);
  assert.equal(wcmd([1]), 0, 'alloc pushes the old count (0x566771)');
  assert.equal(wcmd([1]), 1);
  assert.equal(state.worldsByPage.get(38).length, 2);
  const world = state.worldsByPage.get(38)[0];
  assert.deepEqual(world.values, [0, 0, -1000, 0, 0, 0, 0, 1, 0], 'fresh world defaults');
  assert.equal(wcmd([-1, 0, 2]), -1000, 'channel 2 default is -1000');
  assert.equal(wcmd([-1, 0, 2], 42), 0);
  assert.equal(wcmd([-1, 0, 2]), 42);
  assert.equal(wcmd([-1, 0, 9], 0), 0, 'missing world reads 0 through the list receiver');
  assert.equal(wcmd([2]), 0);
  assert.equal(state.worldsByPage.get(38).length, 1);
  assert.equal(wcmd([2]), 0);
  assert.equal(wcmd([2]), 0, 'free on an empty list is a silent 0');
  assert.equal(
    siglusWorldCommand(state, 38, 2, [38, 8, 1], []),
    undefined,
    'non-world member unhandled',
  );
  wcmd([1]);
  assert.equal(wcmd([-1, 0, 99]), undefined, 'unknown world sub unhandled');
});

test('world spherical subs, triples, scalars and flags (0x56e92c/0x56ea47)', () => {
  const {state} = makeState();
  const wcmd = (tail, ...args) => siglusWorldCommand(state, 38, 8, [38, 8, ...tail], args);
  wcmd([1]);
  const world = state.worldsByPage.get(38)[0];
  assert.equal(wcmd([-1, 0, 11], 100, 200, 300), 0, 'sub 11 sets values[3..5]');
  assert.deepEqual(world.values.slice(3, 6), [100, 200, 300]);
  // Zero angles: sub 9 keeps x/y at the center and pulls z toward the
  // viewer by dist (values[2] = center_z - dist at a1=a2=0).
  assert.equal(wcmd([-1, 0, 9], 50, 0, 0), 0);
  assert.deepEqual(world.values.slice(0, 3), [100, 200, 250]);
  // Sub 16 is the inverse spherical recompute.
  world.values[0] = 0;
  assert.equal(wcmd([-1, 0, 16], 50, 0, 0), 0);
  assert.deepEqual(world.values.slice(3, 6), [0, 200, 300]);
  assert.equal(wcmd([-1, 0, 12], 1, 2, 3), 0);
  assert.deepEqual(world.values.slice(6, 9), [1, 2, 3]);
  assert.equal(wcmd([-1, 0, 13]), 450, 'fresh +0x234 is 450 from reset leaf 0x617ad0 (0x617eb8)');
  assert.equal(wcmd([-1, 0, 13], 77), 0);
  assert.equal(wcmd([-1, 0, 13]), 77);
  assert.equal(wcmd([-1, 0, 14]), 0, 'sub 14 reads id0 (+0xa0)');
  assert.equal(wcmd([-1, 0, 17], 300), 0);
  assert.equal(wcmd([-1, 0, 17]), 255, 'sub 17 clamps to 255');
  assert.equal(wcmd([-1, 0, 17], -5), 0);
  assert.equal(wcmd([-1, 0, 17]), 0, 'sub 17 clamps below at 0');
  assert.equal(wcmd([-1, 0, 28], 1), 0);
  assert.equal(wcmd([-1, 0, 28]), 1);
  assert.equal(wcmd([-1, 0, 31]), 0);
  assert.equal(wcmd([-1, 0, 27], 10, 20, 30, 40, 50), 0);
  assert.equal(world.values[0], 10);
  assert.equal(world.extraC4, 10);
  assert.equal(world.values[2], 20);
  assert.equal(world.extra11c, 20);
  assert.equal(world.view240, 30);
  assert.equal(world.view244, 40);
  assert.equal(world.view24c, 50);
  assert.equal(world.extraBc, 0, 'extraBc captured the pre-set position x');
  assert.equal(wcmd([-1, 0, 15]), 0, 'sub 15 resets (0x617ad0)');
  assert.deepEqual(world.values, [0, 0, -1000, 0, 0, 0, 0, 1, 0]);
  assert.deepEqual(world.flags, [false, false, false, false]);
  assert.equal(wcmd([-1, 0, 17]), 0);
});

test('world channel int-event subs delegate with w:<chan> keys (0x56e560 subs 18..26)', async () => {
  const seen = [];
  const {state} = makeState({
    runObjectIntEvent: (object, key, op, args, getVal, setVal) => {
      seen.push([key, op, args, getVal()]);
      setVal(123);
      return 0;
    },
  });
  const wcmd = (path, ...args) => siglusWorldCommand(state, 38, 8, path, args);
  wcmd([38, 8, 1]);
  assert.equal(await wcmd([38, 8, -1, 0, 18, 0], 500, 100, 0, 0), 0);
  assert.deepEqual(seen, [['w:0', 0, [500, 100, 0, 0], 0]]);
  assert.equal(state.worldsByPage.get(38)[0].values[0], 123);
  wcmd([38, 8, -1, 0, 8], 7);
  assert.equal(await wcmd([38, 8, -1, 0, 26]), 7, 'path-length-5 form evaluates channel 8');
});

test('runSelbtn early -1 for hidden-only and disabled non-cancelable calls', async () => {
  const {state} = makeState();
  const hidden = {path: [76], args: ['A', 0, 'B', 3], named: [], scene: 'main', line: 1};
  assert.equal(await siglusRunSelbtn(state, hidden, true), -1);
  const disabled = {path: [76], args: ['A', 2, 'B', 3], named: [], scene: 'main', line: 1};
  assert.equal(await siglusRunSelbtn(state, disabled, false), -1);
  // Prototype wrapper on an Object.create receiver (audit-invariant shape).
  const proto = Object.assign(Object.create(SiglusPlayer.prototype), {
    renderObjects: async () => {},
    controller: new AbortController(),
    game: {saveKey: 't', config: new Map()},
    namaeValues: new Map(),
  });
  assert.equal(
    await proto.runSelbtn(
      {scene: 'test', offset: 0, line: 1, path: [76], args: [['Only disabled', 2, -1]], named: []},
      false,
    ),
    -1,
  );
});

test('runSelbtn choice plays SE1, records read flag and expands namae', async () => {
  const sounds = [];
  const {state, calls} = makeState({
    playSystemSound: (id) => sounds.push(id),
    expandNamae: (text) => text.replace('％Ａ', 'Hero'),
  });
  state.namaeValues = new Map([[0, 'unused']]);
  let shownCall;
  state.display.showSelectionButtons = async (call, onChoose, onHover) => {
    shownCall = call;
    onHover();
    onChoose(1);
  };
  const storage = [];
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = {setItem: (k, v) => storage.push([k, v])};
  try {
    const chosen = await siglusRunSelbtn(
      state,
      {path: [76], args: [0, '％Ａ', 1, 'No', 2], named: [], scene: 'main', line: 1, readFlag: 7},
      false,
    );
    assert.equal(chosen, 1);
    assert.equal(shownCall.items[0].text, 'Hero');
    assert.deepEqual(sounds, [0, 1], 'hover SE0 then decide SE1 (0x5c1ae2)');
    assert.deepEqual(calls.at(-1), ['finishSelectionButtons', 1, true]);
    assert.equal(state.lastSelectionMessage, 'No');
    assert.equal(state.readFlags.get('main').has(7), true);
    assert.deepEqual(storage, [['test-mwnd-commands:read', JSON.stringify([['main', [7]]])]]);
    assert.equal(state.skip, false);
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  }
});

test('runSelbtn namae fallback runs on plain-object receivers without expandNamae', async () => {
  const {state} = makeState();
  delete state.expandNamae;
  state.namaeValues = new Map([[0, 'FallbackHero']]);
  delete state.playSystemSound;
  let shownCall;
  state.display.showSelectionButtons = async (call, onChoose) => {
    shownCall = call;
    onChoose(0);
  };
  state.audio.effectStart = () => {};
  state.game.config.set('SE.001', '"decide"');
  const chosen = await siglusRunSelbtn(
    state,
    {path: [76], args: [0, '％Ａ', 1], named: [], scene: 'main', line: 1},
    false,
  );
  assert.equal(chosen, 0);
  assert.equal(shownCall.items[0].text, 'FallbackHero');
  assert.equal(state.lastSelectionMessage, 'FallbackHero');
});

test('runSelbtn cancelable Escape and context-menu play SE2; gated input ignored', async (t) => {
  const prevWindow = globalThis.window;
  let keyHandler;
  let contextHandler;
  globalThis.window = {
    addEventListener: (type, listener) => {
      if (type === 'keydown') keyHandler = listener;
    },
    removeEventListener: () => {},
  };
  t.after(() => {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  });
  const sounds = [];
  const {state} = makeState({playSystemSound: (id) => sounds.push(id)});
  state.display.stage = {
    addEventListener: (type, listener) => {
      if (type === 'contextmenu') contextHandler = listener;
    },
    removeEventListener: () => {},
  };
  state.display.showSelectionButtons = async () => {};
  const pending = siglusRunSelbtn(
    state,
    {path: [77], args: [0, 'Yes', 1], named: [], scene: 'main', line: 1},
    true,
  );
  await Promise.resolve();
  await Promise.resolve();
  keyHandler({key: 'Escape', preventDefault() {}});
  assert.equal(await pending, -1);
  assert.deepEqual(sounds, [2], 'cancel plays SE2 (decision tick 0x5c1ae2)');
  assert.equal(state.lastSelectionMessage, '');

  // Context-menu cancel on a second call.
  sounds.length = 0;
  const pending2 = siglusRunSelbtn(
    state,
    {path: [77], args: [0, 'Yes', 1], named: [], scene: 'main', line: 2},
    true,
  );
  await Promise.resolve();
  await Promise.resolve();
  let stopped = false;
  contextHandler({
    preventDefault() {},
    stopImmediatePropagation() {
      stopped = true;
    },
  });
  assert.equal(await pending2, -1);
  assert.equal(stopped, true);
  assert.deepEqual(sounds, [2]);

  // While the open-anime gate is closed, Escape is ignored.
  sounds.length = 0;
  state.display.selectionInputReady = () => false;
  const gated = siglusRunSelbtn(
    state,
    {path: [77], args: [0, 'Yes', 1], named: [], scene: 'main', line: 3},
    true,
  );
  await Promise.resolve();
  await Promise.resolve();
  keyHandler({key: 'Escape', preventDefault() {}});
  assert.equal(
    await Promise.race([gated.then(() => 'resolved'), Promise.resolve('pending')]),
    'pending',
  );
  state.display.selectionInputReady = () => true;
  keyHandler({key: 'Backspace', preventDefault() {}});
  assert.equal(await gated, -1);
  assert.deepEqual(sounds, [2]);
});

test('runSelbtn native confirm keys choose the pointer-hovered item and respect open/repeat gates', async (t) => {
  const prevWindow = globalThis.window;
  let keyHandler;
  globalThis.window = {
    addEventListener: (type, listener) => {
      if (type === 'keydown') keyHandler = listener;
    },
    removeEventListener: () => {},
  };
  t.after(() => {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  });
  const {state} = makeState();
  let hit = 1;
  state.display.showSelectionButtons = async () => {};
  state.display.selectionHitAtPointer = () => hit;
  const pending = siglusRunSelbtn(
    state,
    {path: [76], args: ['これでいい', '書き違えた'], named: [], scene: 'main', line: 28},
    false,
  );
  await Promise.resolve();
  await Promise.resolve();
  // Enter at the stationary pointer selects item 1 (0x5b4e60 hover+decide).
  let prevented = false;
  keyHandler({
    key: 'Enter',
    keyCode: 13,
    repeat: false,
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(await pending, 1);
  assert.equal(prevented, true);

  // Repeat/opening/no-hit confirm events never decide the choice.
  const gated = siglusRunSelbtn(
    state,
    {path: [76], args: ['A', 'B'], named: [], scene: 'main', line: 29},
    false,
  );
  await Promise.resolve();
  await Promise.resolve();
  state.display.selectionInputReady = () => false;
  keyHandler({key: 'Enter', keyCode: 13, repeat: false, preventDefault() {}});
  state.display.selectionInputReady = () => true;
  keyHandler({key: 'Enter', keyCode: 13, repeat: true, preventDefault() {}});
  hit = undefined;
  keyHandler({key: 'x', keyCode: 88, repeat: false, preventDefault() {}});
  assert.equal(
    await Promise.race([gated.then(() => 'resolved'), Promise.resolve('pending')]),
    'pending',
  );
  hit = 0;
  keyHandler({key: 'x', keyCode: 88, repeat: false, preventDefault() {}});
  assert.equal(await gated, 0);
});

test('runSelbtn abort rejects and clears the selection layer', async () => {
  const {state, calls} = makeState();
  state.display.showSelectionButtons = async () => {};
  const pending = siglusRunSelbtn(
    state,
    {path: [76], args: [0, 'Yes', 1], named: [], scene: 'main', line: 1},
    false,
  );
  await Promise.resolve();
  await Promise.resolve();
  state.controller.abort(new Error('stop'));
  await assert.rejects(pending, /stop/);
  assert.ok(calls.some((c) => c[0] === 'clearSelectionButtons'));
});

test('plain-object SiglusPlayer.prototype.command.call drives stage.mwnd timing ops', async () => {
  const player = {
    stagePath: (path) => path,
    game: {
      config: new Map([
        ['MWND.003.OPEN_ANIME_TIME', '240'],
        ['MWND.003.CLOSE_ANIME_TIME', '180'],
      ]),
    },
    messageOpenAnimations: new Map(),
    messageCloseAnimations: new Map(),
  };
  const command = (member, ...args) =>
    SiglusPlayer.prototype.command.call(player, {
      path: [38, 3, -1, 3, member],
      args,
      named: [],
      scene: 'main',
      line: 1,
    });
  await command(34, 120);
  await command(35, 90);
  assert.equal(await command(33), 240, 'default open time ignores overrides');
  assert.equal(await command(39), 180, 'default close time ignores overrides');
  assert.equal(player.messageOpenAnimations.get(3).time, 120);
  assert.equal(player.messageCloseAnimations.get(3).time, 90);
  assert.equal(await command(47), 120, 'active open time returns the override');
});

test('excall.stage.mwnd and btnsel route through player.command (0x54d195/0x54d1c7)', async () => {
  const calls = [];
  const player = Object.assign(Object.create(SiglusPlayer.prototype), {
    game: {
      config: new Map([
        ['MWND.000.OPEN_ANIME_TYPE', '2'],
        ['MWND.000.OPEN_ANIME_TIME', '250'],
      ]),
      saveKey: 'test-excall-mwnd',
      pack: {commandNames: [], commandScenes: [], sceneNames: ['main']},
    },
    display: makeDisplay(calls),
    messageFaces: new Map(),
    messageOpenAnimations: new Map(),
    messageCloseAnimations: new Map(),
    messageFrameFiles: new Map(),
    messageFilterFiles: new Map(),
    mwndWindowOverrides: new Map(),
    worldsByPage: new Map(),
    btnSelItemsByPage: new Map(),
    audio: {stop() {}},
    options: new Map(),
    excallAllocated: true,
    systemCallDepth: 0,
    controller: new AbortController(),
  });
  const call = (path, ...args) => player.command({path, args, named: [], scene: 'main', line: 1});
  assert.equal(await call([65, 1, 3, -1, 0, 65]), 1, 'excall front check_open (0x54d1ec)');
  assert.equal(
    await call([65, 2, 3, -1, 0, 65]),
    1,
    'excall back check_open shares the front receiver',
  );
  await call([65, 1, 3, -1, 0, 37], 6);
  assert.equal(await call([65, 2, 3, -1, 0, 48]), 6, 'excall set/get open anime type');
  assert.equal(await call([65, 1, 5, 1], 2), 0, 'excall btnsel alloc (0x5666da)');
  // EXCALL btnsel items live on the EXCALL stage pages (651/652, like
  // EXCALL worlds), never on the main front page 38 (0x54d1ec -> 0x566580
  // member 5 at stage+0x4cc).
  assert.equal(player.btnSelItemsByPage.get(651).length, 2);
  assert.equal(player.btnSelItemsByPage.has(38), false);
});

test('fresh world state round-trips through siglusWorldCommand pages', () => {
  const {state} = makeState();
  assert.equal(siglusWorldCommand(state, 651, 8, [651, 8, 1], []), 0);
  assert.equal(siglusWorldCommand(state, 651, 8, [651, 8, -1, 0, 7], []), 1);
  assert.equal(state.worldsByPage.get(651)[0].values[7], 1);
  assert.deepEqual(
    freshSiglusWorld().values,
    [0, 0, -1000, 0, 0, 0, 0, 1, 0],
    'leaf defaults match the world alloc used above',
  );
});

test('MWND rebuild selects independent base and name frames and keeps back queries isolated', async () => {
  const {state, calls, config} = makeState();
  config.set('MWND.000.NAME_WAKU_NO', '1');
  config.set('WAKU.002.FILTER_FILE', '"alternate"');
  state.display.setMessageWakus = (...args) => calls.push(['select', ...args]);
  state.messageObjects = new Map([
    [0, new Map()],
    [1, new Map()],
  ]);
  state.messageFaces.set(0, new Map());
  state.messageFilterFiles.set(0, 'custom');
  const back = [37, 3, -1, 0, 83];
  assert.equal(await mwnd(state, 83), 'custom');
  assert.equal(await siglusStageMwndCommand(state, {path: back}, back, []), 'filter_default');
  await mwnd(state, 0, 0, 2, 11);
  assert.equal(await mwnd(state, 83), 'alternate');
  assert.deepEqual(state.mwndWindowOverrides.get(0).waku, [2, 11]);
  assert.deepEqual([...state.messageObjects.keys()], [1]);
  assert.equal(state.messageFaces.size, 0);
  assert.equal(state.messageObjectsDirty, true);
  await mwnd(state, 0, 0, -1, -2);
  assert.equal(await mwnd(state, 83), '');
  await mwnd(state, 0, 0, -2, -1);
  assert.deepEqual(
    calls.filter(([op]) => op === 'select'),
    [
      ['select', 0, 2, 11],
      ['select', 0, -1, 1],
      ['select', 0, 0, -1],
    ],
  );
});

test('MWND begin, name, glyph wait and close completion preserve an active page', async () => {
  const {state, calls} = makeState({
    pendingText: false,
    namaeAliases: new Map([['alias', 'Speaker']]),
  });
  state.beginMessage = () => {
    calls.push('begin');
    state.pendingText = true;
  };
  state.display.name = (value) => calls.push(value);
  state.display.finishMessageClose = () => calls.push('finish');
  await mwnd(state, 49);
  await mwnd(state, 85, 0, 'ALIAS');
  let release;
  state.asyncReveal = new Promise((resolve) => {
    release = resolve;
  });
  const wait = mwnd(state, 18).then(() => calls.push('waited'));
  await Promise.resolve();
  assert.deepEqual(calls, ['begin', 'Speaker']);
  release();
  await wait;
  await mwnd(state, 64, 1);
  await mwnd(state, 64);
  assert.deepEqual(calls, ['begin', 'Speaker', 'waited', 'finish']);
  assert.equal(state.pendingText, true);
  assert.deepEqual(state.pageVoices, [{id: 1}]);
});

test('message buttons round-trip through a temporary child during a speaker frame change', async () => {
  const {state} = makeState({objects: [new Map(), new Map()]});
  const props = [1, 5, 0, -17, 23];
  state.display.setMessageButtonProperty = (window, id, prop, value) => {
    assert.equal(window, 0);
    assert.equal(id, 4);
    if (value !== undefined) props[prop] = value;
    return props[prop];
  };
  const button = [38, 3, -1, 0, 32, -1, 4];
  const source = [38, 2, -1, 512, 93, -1, 3];
  const child = SiglusPlayer.prototype.object.call(state, button);
  state.objects[0].set(512, {children: new Map([[3, child]])});
  props.fill(0);
  const path = [...button, 41];
  await siglusStageMwndCommand(state, {path, args: [source]}, path, [source]);
  assert.deepEqual(props, [1, 5, 0, -17, 23]);
});
