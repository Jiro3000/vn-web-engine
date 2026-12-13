import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  layoutObjectText,
  siglusButtonActionCount,
  siglusClearEmoteSlots,
  siglusClearObjectButtonCall,
  siglusClearObjectGan,
  siglusCreateEmoteObject,
  siglusEmoteRepX,
  siglusEmoteRepY,
  siglusEndObjectMovieLoop,
  siglusGetObjectButtonActionNo,
  siglusGetObjectButtonAlphaTest,
  siglusGetObjectButtonGroupNo,
  siglusGetObjectButtonNo,
  siglusGetObjectButtonPushKeep,
  siglusGetObjectButtonSeNo,
  siglusGetObjectButtonState,
  siglusGetObjectNumber,
  siglusGetObjectString,
  siglusLoadObjectGan,
  siglusObjectButtonHit,
  siglusObjectButtonResult,
  siglusObjectMovieActive,
  siglusObjectMovieTime,
  siglusPauseObjectMovie,
  siglusReleaseUnusedObjectMovies,
  siglusResetObjectButton,
  siglusResumeObjectMovie,
  siglusSeekObjectMovie,
  siglusSetEmoteSlot,
  siglusSetObjectButton,
  siglusSetObjectButtonAlphaTest,
  siglusSetObjectButtonCall,
  siglusSetObjectButtonPushKeep,
  siglusSetObjectButtonState,
  siglusSetObjectMovieAutoFree,
  siglusSetObjectNumber,
  siglusSetObjectString,
  siglusSetObjectStringParam,
  siglusSetObjectWeatherParams,
  siglusStartObjectGan,
  siglusWaitObjectMovie,
  siglusWaitObjectMovieCommand,
} from '../dist/engines/siglus/object-media-commands.js';
import {
  siglusButtonActionCount as commandsButtonActionCount,
  siglusObjectCommand,
  siglusReleaseUnusedObjectMovies as commandsReleaseUnused,
  siglusWaitObjectMovie as commandsWaitObjectMovie,
} from '../dist/engines/siglus/object-commands.js';
import {
  SiglusPlayer,
  siglusButtonActionCount as playerButtonActionCount,
  siglusObjectButtonHit as playerButtonHit,
  siglusWaitObjectMovie as playerWaitObjectMovie,
} from '../dist/engines/siglus/player.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';

function makeMovie(overrides = {}) {
  const calls = [];
  return {
    playing: false,
    active: true,
    duration: 1000,
    rawTime: 0,
    closed: false,
    calls,
    play() {
      calls.push(['play']);
      this.playing = true;
    },
    pause() {
      calls.push(['pause']);
      this.playing = false;
    },
    seek(t) {
      calls.push(['seek', t]);
      this.rawTime = t;
    },
    endLoop() {
      calls.push(['endLoop']);
    },
    close() {
      this.closed = true;
    },
    ...overrides,
  };
}

function makeState(overrides = {}) {
  const page = new Map();
  const dirty = [];
  const numberGraphics = [];
  const state = {
    game: {
      config: new Map([
        ['BUTTON_ACTION.000', '"a"'],
        ['MWND.MOJI_COLOR', '11'],
        ['MWND.SHADOW_COLOR', '12'],
        ['MWND.FUCHI_COLOR', '13'],
      ]),
    },
    display: {
      buttonState: () => -1,
      numberGraphic: async (name, spec) => {
        numberGraphics.push([name, spec.value, spec.ketaMax]);
        return {width: 8, height: 8, x: 0, y: 0, centerX: 0, centerY: 0};
      },
    },
    objects: [page, new Map()],
    objectMovies: new Set(),
    activeGroups: new Set([2]),
    decisions: new Map(),
    mwndBtnTouchEnabled: true,
    frameActions: new Map(),
    frameActionCounters: new Map(),
    renderObjects: async () => {},
    delay: async () => 0,
    objectAddress: () => ({page, index: 2}),
    markObjectsDirty: (path, moved) => dirty.push({path, moved}),
    ...overrides,
  };
  return {state, page, dirty, numberGraphics};
}

const cmd = (state, tail, ...args) =>
  siglusObjectCommand(state, {path: [37, 2, -1, 1, ...tail], args, named: [], scene: 't'});

test('media leaves are re-exported from player.js and object-commands.js', () => {
  assert.equal(playerButtonHit, siglusObjectButtonHit);
  assert.equal(playerWaitObjectMovie, siglusWaitObjectMovie);
  assert.equal(playerButtonActionCount, siglusButtonActionCount);
  assert.equal(commandsWaitObjectMovie, siglusWaitObjectMovie);
  assert.equal(commandsButtonActionCount, siglusButtonActionCount);
  assert.equal(commandsReleaseUnused, siglusReleaseUnusedObjectMovies);
});

test('set_button forms truncate dword args and short forms zero later slots (0x55c39c)', () => {
  const object = emptyDrawObject();
  siglusSetObjectButton(object, [7.9, 2.9, 4.9, 9.9], [], false);
  assert.deepEqual(object.button, {id: 7, group: 2, groupNo: 2, actionNo: 4, seNo: 9});
  assert.equal(siglusGetObjectButtonNo(object), 7);
  assert.equal(siglusGetObjectButtonGroupNo(object), 2);
  assert.equal(siglusGetObjectButtonActionNo(object), 4);
  assert.equal(siglusGetObjectButtonSeNo(object), 9);
  // 2-arg form: action_no/se_no overwrite with 0, not the -1 reset defaults.
  siglusSetObjectButton(object, [7, 2], [], false);
  assert.equal(siglusGetObjectButtonActionNo(object), 0);
  assert.equal(siglusGetObjectButtonSeNo(object), 0);
  // 1-arg form: group_no is the missing-arg 0.
  siglusSetObjectButton(object, [3], [], false);
  assert.deepEqual(object.button, {id: 3, group: 0, groupNo: 0, actionNo: 0, seNo: 0});
  // Negative group clears the count in 0x6024d0, so group_no reads -1.
  siglusSetObjectButton(object, [7, -5, 4, 9], [], false);
  assert.equal(siglusGetObjectButtonGroupNo(object), -1);
  assert.equal(siglusGetObjectButtonGroupNo(emptyDrawObject()), -1);
  // EXCALL stage buttons carry the +100000 group offset.
  siglusSetObjectButton(object, [1, 3], [], true);
  assert.equal(object.button.group, 100_003);
  assert.equal(siglusGetObjectButtonGroupNo(object), 3);
});

test('button call set/clear and full button reset (26/60/61)', () => {
  const object = emptyDrawObject();
  siglusSetObjectButtonCall(object, 'scene1', ['on_btn']);
  assert.deepEqual(object.buttonCall, {scene: 'scene1', command: 'on_btn'});
  siglusSetObjectButtonCall(object, 'scene1', ['']);
  assert.equal(object.buttonCall, undefined);
  siglusSetObjectButtonCall(object, 'scene1', ['on_btn']);
  siglusClearObjectButtonCall(object);
  assert.equal(object.buttonCall, undefined, 'clear_button_call at 0x55c5d9');
  siglusSetObjectButton(object, [7, 2, 1, 9], [], false);
  siglusSetObjectButtonCall(object, 's', ['go']);
  siglusSetObjectButtonState(object, 97);
  siglusSetObjectButtonPushKeep(object, [1]);
  siglusSetObjectButtonAlphaTest(object, [1]);
  siglusResetObjectButton(object);
  assert.equal(object.button, undefined);
  assert.equal(siglusGetObjectButtonNo(object), 0);
  assert.equal(siglusGetObjectButtonGroupNo(object), -1);
  assert.equal(siglusGetObjectButtonActionNo(object), -1);
  assert.equal(siglusGetObjectButtonSeNo(object), -1);
  assert.equal(siglusGetObjectButtonState(object), 0, 'reset state +0x34c = 0/0x602380');
  assert.equal(siglusGetObjectButtonPushKeep(object), 0);
  assert.equal(siglusGetObjectButtonAlphaTest(object), 0);
});

test('button state/push_keep/alpha_test setters store raw ints (95-98/118/119/175/176)', () => {
  const object = emptyDrawObject();
  siglusSetObjectButtonState(object, 96);
  assert.equal(siglusGetObjectButtonState(object), 3, 'select stores 3 at +0x34c (0x55c4fb)');
  siglusSetObjectButtonState(object, 97);
  assert.equal(siglusGetObjectButtonState(object), 4, 'disable stores 4 (0x55c50a)');
  assert.equal(object.disabled, true);
  siglusSetObjectButtonState(object, 95);
  assert.equal(siglusGetObjectButtonState(object), 0, 'normal stores 0 (0x55c4ec)');
  assert.equal(object.disabled, false);
  siglusSetObjectButtonPushKeep(object, [-3.7]);
  assert.equal(siglusGetObjectButtonPushKeep(object), -3, 'raw dword at +0x348, no clamp');
  siglusSetObjectButtonAlphaTest(object, [2]);
  assert.equal(siglusGetObjectButtonAlphaTest(object), 2, 'raw dword at +0x368');
  assert.equal(siglusGetObjectButtonState(undefined), 0);
});

test('button hit query bounds-checks action_no before hover (123, 0x55c529)', () => {
  const {state} = makeState();
  const object = {...emptyDrawObject(), visible: true, button: {id: 7, group: 2, actionNo: 0}};
  state.display.buttonState = (group, pressed) => (pressed ? 7 : -1);
  assert.equal(siglusObjectButtonHit(state, object), 2, 'pressed -> 2');
  state.display.buttonState = (group, pressed) => (pressed ? -1 : 7);
  assert.equal(siglusObjectButtonHit(state, object), 1, 'hovered (not pressed) -> 1');
  // Parity fix: native `js` at 0x55c531 / count `jle` at 0x55c548 return 0
  // before the 0x689020 hover test, even when the display reports a hit.
  object.button.actionNo = -1;
  assert.equal(siglusObjectButtonHit(state, object), 0);
  object.button.actionNo = 5;
  assert.equal(siglusObjectButtonHit(state, object), 0, 'action_no >= BUTTON_ACTION count');
  object.button.actionNo = 0;
  state.activeGroups = new Set();
  assert.equal(siglusObjectButtonHit(state, object), 0, 'inactive group');
  state.activeGroups = new Set([2]);
  object.disabled = true;
  assert.equal(siglusObjectButtonHit(state, object), 0);
  object.disabled = false;
  object.button = {id: 7, group: 2};
  assert.equal(
    siglusObjectButtonHit(state, object),
    1,
    'legacy record without actionNo skips the bounds check',
  );
  assert.equal(siglusObjectButtonHit(state, undefined), 0);
});

test('own buttonActionCount override is honored by media leaves (.call plain objects)', () => {
  const {state} = makeState({buttonActionCount: () => 99});
  const object = {...emptyDrawObject(), visible: true, button: {id: 3, group: 2, actionNo: 42}};
  state.display.buttonState = (group, pressed) => (pressed ? -1 : 3);
  assert.equal(siglusObjectButtonHit(state, object), 1);
});

test('button result query order: bounds, state, touch gate, decided, hit, pushed (124)', () => {
  const {state} = makeState();
  const object = {...emptyDrawObject(), visible: true, button: {id: 7, group: 2, actionNo: 0}};
  state.display.buttonState = () => 7;
  assert.equal(siglusObjectButtonResult(state, object), 1);
  siglusSetObjectButtonState(object, 96);
  assert.equal(siglusObjectButtonResult(state, object), 3, 'select -> 3 (0x6027fd)');
  object.button.actionNo = -1;
  assert.equal(siglusObjectButtonResult(state, object), 0, 'bounds precede state (0x60267b js)');
  object.button.actionNo = 0;
  siglusSetObjectButtonState(object, 97);
  assert.equal(siglusObjectButtonResult(state, object), 4, 'disable -> 4');
  siglusSetObjectButtonState(object, 95);
  state.mwndBtnTouchEnabled = false;
  assert.equal(siglusObjectButtonResult(state, object), 0, 'touch gate (0x602810)');
  state.mwndBtnTouchEnabled = true;
  state.decisions.set(2, 7);
  assert.equal(siglusObjectButtonResult(state, object), 2, 'decided -> 2 even before hover');
  state.decisions.clear();
  object.visible = false;
  assert.equal(siglusObjectButtonResult(state, object), 0);
});

test('GAN load/start/stop: sequence truncates to int32 (0x6923b0)', () => {
  const object = {...emptyDrawObject(), name: 'base'};
  siglusLoadObjectGan(object, ['anim']);
  assert.deepEqual(object.gan, {file: 'anim'}, 'load stores only the file (sequence unset)');
  siglusStartObjectGan(object, [2.9, 1]);
  assert.equal(object.gan.file, 'anim');
  assert.equal(object.gan.sequence, 2, 'sequence dword store at 0x6923b6');
  assert.equal(object.gan.loop, true);
  assert.equal(typeof object.gan.started, 'number');
  siglusLoadObjectGan(object, ['']);
  assert.equal(object.gan.file, '');
  assert.equal(object.gan.sequence, undefined, 'empty load stops playback (0x6922d9)');
  siglusStartObjectGan(object, [0]);
  assert.equal(object.gan.file, 'base', 'start falls back to the object name');
  assert.equal(object.gan.loop, false);
  siglusClearObjectGan(object);
  assert.equal(object.gan, undefined);
});

test('create_emote short forms reset disp/x/y to init defaults (177)', () => {
  const object = {...emptyDrawObject(), visible: true, x: 50, y: 60, emote: {slots: []}};
  const named = [0, 1];
  assert.equal(siglusCreateEmoteObject(object, [10, 20, 'act', 0, 0, 5, 6], named), true);
  assert.equal(object.type, 12);
  assert.equal(object.name, 'act');
  assert.equal(object.emote.arg0, 10);
  assert.equal(object.emote.named0, 5, 'named(0) is the first arg after positionals');
  assert.equal(object.emote.named1, 6);
  assert.equal(object.emote.slots.length, 8);
  // Re-create with only (arg0, arg1, name): init(1) at 0x55b652 clears
  // disp/x/y before the overload tails run, so they must not leak.
  assert.equal(siglusCreateEmoteObject(object, [0, 0, 'act2'], []), true);
  assert.equal(object.visible, false);
  assert.equal(object.x, 0);
  assert.equal(object.y, 0);
  assert.equal(siglusCreateEmoteObject(object, [0, 0, ''], []), false, 'empty name');
});

test('create_emote with empty name drops the slot and clears frame actions (177)', async () => {
  const {state, page} = makeState();
  page.set(1, {...emptyDrawObject(), name: 'spr', visible: true});
  state.frameActions.set('37.2.-1.1.114', {path: [37, 2, -1, 1, 114]});
  assert.equal(await cmd(state, [177], 0, 0, ''), 0);
  assert.equal(page.has(1), false, 'init(1) at 0x55b652 runs before the empty check');
  assert.equal(state.frameActions.has('37.2.-1.1.114'), false);
  assert.equal(await cmd(state, [177], 10, 20, 'act', 1, 100, 200), 0);
  const object = page.get(1);
  assert.equal(object.type, 12);
  assert.equal(object.visible, true);
  assert.deepEqual([object.x, object.y], [100, 200]);
});

test('emote slot set/clear honors positional-count value and unsigned bounds (178/179)', () => {
  const object = emptyDrawObject();
  siglusSetEmoteSlot(object, [3, 'smile', 42.9], []);
  assert.deepEqual(object.emote.slots[3], {name: 'smile', value: 42});
  siglusSetEmoteSlot(object, [4, 'wave', 99], [2]);
  assert.deepEqual(
    object.emote.slots[4],
    {name: 'wave', value: 0},
    'named value does not count as third positional',
  );
  siglusSetEmoteSlot(object, [8, 'nope', 1], []);
  siglusSetEmoteSlot(object, [-1, 'nope', 1], []);
  assert.deepEqual(object.emote.slots[3], {name: 'smile', value: 42}, 'OOB index no-op');
  siglusClearEmoteSlots(object, [3]);
  assert.deepEqual(object.emote.slots[3], {name: '', value: 0});
  siglusClearEmoteSlots(object, []);
  assert.ok(object.emote.slots.every((s) => s.name === '' && s.value === 0));
});

test('emote rep x/y property helpers keep native defaults (-1/0)', () => {
  const object = emptyDrawObject();
  assert.equal(siglusEmoteRepX(object), -1, 'default -1 at +0x294 (0x5f53de)');
  assert.equal(siglusEmoteRepY(object), 0, 'default 0 at +0x298');
  assert.equal(siglusEmoteRepX(object, 12.9), 12);
  assert.equal(siglusEmoteRepY(object, -4), -4);
  assert.equal(siglusEmoteRepX(object), 12, 'get form leaves the stored value');
});

test('set_string/get_string and no-text no-op (99/135)', () => {
  const object = {
    ...emptyDrawObject(),
    type: 3,
    text: {value: 'hi', size: 12, bold: false, shadow: 0},
  };
  siglusSetObjectString(object, ['hello']);
  assert.equal(siglusGetObjectString(object), 'hello');
  const bare = emptyDrawObject();
  siglusSetObjectString(bare, ['ignored']);
  assert.equal(bare.text, undefined, 'text-less objects are untouched');
  assert.equal(siglusGetObjectString(bare), '');
  assert.equal(siglusGetObjectString(undefined), '');
});

test('set_string_param truncates dwords and defaults MWND colors (104, 0x55bbad)', () => {
  const {state} = makeState();
  const object = {...emptyDrawObject(), text: {value: 'x', size: 1, bold: false, shadow: 0}};
  siglusSetObjectStringParam(state, object, [24.9, 1, 2, 10]);
  assert.equal(object.text.size, 24, 'dword store at 0x55bcd8 truncates');
  assert.equal(object.text.color, 11, '4-arg form defaults to MWND colors');
  assert.equal(object.text.shadowColor, 12);
  assert.equal(object.text.outlineColor, 13);
  assert.equal(object.text.shadowMode, -1);
  siglusSetObjectStringParam(state, object, [28, 2, 3, 20, 4, 5, 2, 6]);
  assert.equal(object.text.color, 4);
  assert.equal(object.text.shadowMode, 2, 'arg6 is shadowMode');
  assert.equal(object.text.outlineColor, 6, 'arg7 is outlineColor');
  siglusSetObjectStringParam(state, emptyDrawObject(), [1, 2, 3, 4]);
});

test('inline #S/#C codes reset to set_string_param defaults in layout (0x5efd60)', () => {
  const {state} = makeState();
  const object = {
    ...emptyDrawObject(),
    type: 3,
    text: {value: '', size: 12, bold: false, shadow: 0},
  };
  siglusSetObjectStringParam(state, object, [20, 0, 0, 0, 7, 0, -1, 0]);
  siglusSetObjectString(object, ['#5SA#SB']);
  const runs = layoutObjectText(siglusGetObjectString(object), object.text);
  assert.equal(runs.length, 2);
  assert.equal(runs[0].size, 5);
  assert.equal(runs[1].size, 20, 'bare #S resets to the param size (0x5effec)');
  siglusSetObjectString(object, ['#3CA#CB']);
  const colored = layoutObjectText(siglusGetObjectString(object), object.text);
  assert.equal(colored[0].color, 3);
  assert.equal(colored[1].color, 7, 'bare #C resets to the param color (0x5f0012)');
});

test('set_number/set_number_param rebuild only on change (133/134)', async () => {
  const {state, numberGraphics} = makeState();
  const object = {...emptyDrawObject(), type: 5, name: 'digits'};
  const path = [37, 2, -1, 1, 133];
  await siglusSetObjectNumber(state, object, 133, [42.9], path);
  assert.equal(siglusGetObjectNumber(object), 42);
  assert.equal(numberGraphics.length, 1);
  await siglusSetObjectNumber(state, object, 133, [42], path);
  assert.equal(numberGraphics.length, 1, 'unchanged value does not rebuild');
  await siglusSetObjectNumber(state, object, 134, [3, 1, 0, 1, 2, 4], path);
  assert.deepEqual(
    [
      object.number.ketaMax,
      object.number.dispZero,
      object.number.dispSign,
      object.number.tumeruSign,
      object.number.spaceMod,
      object.number.space,
    ],
    [3, 1, 0, 1, 2, 4],
  );
  assert.equal(numberGraphics.length, 2);
  assert.equal(siglusGetObjectNumber(undefined), 0);
});

test('weather params gate on type 4, cap named ids, and restart the clock (130/131)', () => {
  const sprite = {...emptyDrawObject(), type: 2};
  siglusSetObjectWeatherParams(sprite, 130, [100], [0]);
  assert.equal(sprite.weather, undefined, 'type != 4 is a no-op (0x55bf0b)');
  const object = {...emptyDrawObject(), type: 4, weather: {mode: 0, params: {}, started: 1}};
  siglusSetObjectWeatherParams(object, 130, [40, 7, 99], [0, 1, 15]);
  assert.equal(object.weather.mode, 1);
  assert.equal(object.weather.params[0], 40);
  assert.equal(object.weather.params[1], 7);
  assert.equal(object.weather.params[15], undefined, 'type_a ignores named ids > 0xe (0x55be42)');
  assert.ok(object.weather.started > 1, 'respawn via 0x6055c0 restarts the clock');
  siglusSetObjectWeatherParams(object, 131, [15, 20, 123], [15, 20, 6]);
  assert.equal(
    object.weather.params[0],
    undefined,
    'omitted count resets on a new parameter block',
  );
  assert.equal(object.weather.params[6], undefined, 'type B has no second drift divisor');
  assert.equal(object.weather.mode, 2);
  assert.equal(object.weather.params[15], 15, 'type_b accepts named ids up to 0x13');
  assert.equal(object.weather.params[20], undefined);
});

test('movie pause/resume/seek/end-loop/auto-free leaves (125/126/137/171/172)', () => {
  const movie = makeMovie();
  const object = {...emptyDrawObject(), type: 9, movie};
  siglusPauseObjectMovie(object);
  siglusResumeObjectMovie(object);
  siglusSeekObjectMovie(object, [250.9]);
  siglusEndObjectMovieLoop(object);
  siglusSetObjectMovieAutoFree(object, [1]);
  assert.deepEqual(movie.calls.at(-1), ['endLoop']);
  assert.deepEqual(movie.calls[2], ['seek', 250], 'seek dword store at 0x55c284');
  assert.equal(object.movieMeta.autoFree, true);
  siglusSetObjectMovieAutoFree(object, [0]);
  assert.equal(object.movieMeta.autoFree, false, 'setne normalization at 0x55c344');
  const bare = emptyDrawObject();
  siglusPauseObjectMovie(bare);
  siglusSeekObjectMovie(bare, [1]);
  assert.equal(bare.movie, undefined, 'movie-less objects are safe no-ops');
});

test('movie active/time queries mirror check_movie and the idiv remainder (127/138)', () => {
  const movie = makeMovie({duration: 1000, rawTime: 2500});
  const object = {...emptyDrawObject(), movie};
  assert.equal(siglusObjectMovieActive(object), 1);
  assert.equal(siglusObjectMovieTime(object), 500);
  movie.rawTime = -250;
  assert.equal(siglusObjectMovieTime(object), -250, 'idiv remainder keeps the dividend sign');
  movie.duration = 0;
  assert.equal(siglusObjectMovieTime(object), 0);
  assert.equal(siglusObjectMovieTime(emptyDrawObject()), 0);
  assert.equal(siglusObjectMovieActive(emptyDrawObject()), 0);
});

test('movie wait command honors own waitObjectMovie override and auto-free cleanup (128/142)', async () => {
  const movie = makeMovie({playing: true});
  const {state, page} = makeState();
  const object = {
    ...emptyDrawObject(),
    type: 9,
    movie,
    movieMeta: {loop: false, autoFree: true, readyOnly: false},
  };
  page.set(1, object);
  state.objectMovies.add(movie);
  let waited = 0;
  state.waitObjectMovie = async (m, skippable) => {
    waited++;
    assert.equal(m, movie);
    assert.equal(skippable, true);
    return 1;
  };
  const result = await siglusWaitObjectMovieCommand(
    state,
    object,
    page,
    1,
    [37, 2, -1, 1, 142],
    true,
  );
  assert.equal(result, 1);
  assert.equal(waited, 1, 'own-property override runs instead of the leaf loop');
  assert.equal(page.has(1), false, 'auto_free drops the slot after the wait');
  assert.equal(movie.closed, true, 'unused playback handle is released');
  assert.equal(state.objectMovies.has(movie), false);
});

test('dispatcher integration: button/text/number/weather/movie commands route to media leaves', async () => {
  const {state, page} = makeState();
  page.set(1, {...emptyDrawObject(), visible: true});
  assert.equal(await cmd(state, [42], 7, 2, 0, 9), 0);
  assert.equal(await cmd(state, [188]), 7);
  assert.equal(await cmd(state, [189]), 2);
  assert.equal(await cmd(state, [190]), 0);
  assert.equal(await cmd(state, [191]), 9);
  assert.equal(await cmd(state, [26], 'on_btn'), 0);
  assert.deepEqual(page.get(1).buttonCall, {scene: 't', command: 'on_btn'});
  assert.equal(await cmd(state, [60]), 0);
  assert.equal(page.get(1).buttonCall, undefined);
  const movie = makeMovie();
  page.get(1).movie = movie;
  page.get(1).type = 9;
  assert.equal(await cmd(state, [125]), 0);
  assert.equal(await cmd(state, [126]), 0);
  assert.equal(await cmd(state, [137], 300), 0);
  assert.deepEqual(movie.calls, [['pause'], ['play'], ['seek', 300]]);
  assert.equal(await cmd(state, [172], 1), 0);
  assert.equal(page.get(1).movieMeta.autoFree, true);
  const weather = page.get(1);
  weather.type = 4;
  assert.equal(
    await siglusObjectCommand(state, {
      path: [37, 2, -1, 1, 130],
      args: [40],
      named: [0],
      scene: 't',
    }),
    0,
  );
  assert.equal(weather.weather.mode, 1);
  assert.equal(weather.weather.params[0], 40);
});

test('SiglusPlayer.prototype.objectCommand.call(plainObject) still drives media leaves', async () => {
  const objects = new Map();
  const player = {
    game: {config: new Map([['BUTTON_ACTION.000', '"a"']])},
    display: {
      buttonState: () => -1,
      numberGraphic: async () => ({width: 1, height: 1, x: 0, y: 0, centerX: 0, centerY: 0}),
    },
    objects: [objects, new Map()],
    frameActions: new Map(),
    frameActionCounters: new Map(),
    renderObjects: async () => {},
    delay: async () => 0,
    objectAddress: () => ({page: objects, index: 2}),
    markObjectsDirty: () => {},
  };
  const command = (id, ...args) =>
    SiglusPlayer.prototype.objectCommand.call(player, {path: [37, 2, -1, 1, id], args, named: []});
  assert.equal(await command(42, 7, 2, 0, 9), 0);
  assert.equal(await command(190), 0);
  assert.equal(await command(0x1000001, 3, 1), 0);
  assert.equal(objects.get(1).gan.sequence, 3);
  assert.equal(objects.get(1).gan.loop, true);
});
