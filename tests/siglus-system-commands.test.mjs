import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  siglusApplyMovieVolume,
  siglusEditboxCommand,
  siglusEditboxCount,
  siglusG00bufCommand,
  siglusG00bufCount,
  siglusIncludeCommand,
  siglusMathCommand,
  siglusMovieAttenuation,
  siglusMovieCommand,
  siglusPlayMovie,
  siglusScriptCommand,
  siglusStartMovie,
  siglusStopMovie,
  siglusSystemCommand,
  siglusTimewaitCommand,
} from '../dist/engines/siglus/system-commands.js';
import {
  SiglusPlayer,
  siglusApplyMovieVolume as playerSiglusApplyMovieVolume,
  siglusEditboxCommand as playerSiglusEditboxCommand,
  siglusEditboxCount as playerSiglusEditboxCount,
  siglusG00bufCommand as playerSiglusG00bufCommand,
  siglusG00bufCount as playerSiglusG00bufCount,
  siglusIncludeCommand as playerSiglusIncludeCommand,
  siglusMathCommand as playerSiglusMathCommand,
  siglusMovieAttenuation as playerSiglusMovieAttenuation,
  siglusMovieCommand as playerSiglusMovieCommand,
  siglusPlayMovie as playerSiglusPlayMovie,
  siglusScriptCommand as playerSiglusScriptCommand,
  siglusStartMovie as playerSiglusStartMovie,
  siglusStopMovie as playerSiglusStopMovie,
  siglusSystemCommand as playerSiglusSystemCommand,
  siglusTimewaitCommand as playerSiglusTimewaitCommand,
} from '../dist/engines/siglus/player.js';
import {timetable} from '../dist/engines/siglus/timing.js';

function makeState(overrides = {}) {
  const calls = [];
  const config = new Map();
  const display = {
    width: 1920,
    height: 1080,
    hasStageEffectChanges: false,
    stage: {style: {}},
    pageControls: () => calls.push(['pageControls']),
    setScenePaused: (v) => calls.push(['setScenePaused', v]),
    setMessageDisplayed: (v) => calls.push(['setMessageDisplayed', v]),
    setShortcutKeyDisabled: (vk, disabled) => calls.push(['setShortcutKeyDisabled', vk, disabled]),
    clearEditBoxInputs: () => calls.push(['clearEditBoxInputs']),
    editBox: (idx, op) => {
      calls.push(['editBox', idx, op]);
      return op === 3 ? `box-${idx}` : 1;
    },
    clearG00Buffers: () => calls.push(['clearG00Buffers']),
    setG00Buffer: async (slot, name) => calls.push(['setG00Buffer', slot, name]),
    autosaveNotice: async () => calls.push(['autosaveNotice']),
    throb: (v) => calls.push(['throb', v]),
    face: async (name, costume) => calls.push(['face', name, costume]),
    clearText: () => calls.push(['clearText']),
    stageMovieEffect: async (cp) => calls.push(['stageMovieEffect', cp]),
    retireStageEffects: (a, b) => calls.push(['retireStageEffects', a, b]),
    endLayerEffects: () => calls.push(['endLayerEffects']),
    sepia: (v) => calls.push(['sepia', v]),
    stageRectangleEffect: (cp) => calls.push(['stageRectangleEffect', cp]),
    shake: (v) => calls.push(['shake', v]),
    stageGan: async (cp) => calls.push(['stageGan', cp]),
    dizzy: (a, b) => calls.push(['dizzy', a, b]),
    centerText: (v) => calls.push(['centerText', v]),
  };
  const movies = {
    playing: false,
    progress: null,
    play: async (req) => {
      calls.push(['movies.play', req]);
      movies.playing = true;
      return true;
    },
    close: () => {
      calls.push(['movies.close']);
      movies.playing = false;
    },
    setVolume: (att) => calls.push(['movies.setVolume', att]),
  };
  const rootEvents = [];
  const root = {
    dataset: {},
    ownerDocument: {hidden: false, hasFocus: () => true},
    dispatchEvent: (event) => {
      rootEvents.push(event);
      return true;
    },
  };
  const state = {
    game: {
      config,
      files: new Map([
        ['album/test.png', {}],
        ['g00/scene.g00', {}],
      ]),
      pack: {commandNames: ['$msg_btn_watch01', '$msg_btn_watch02']},
      title: 'Test Title',
      saveKey: 'test-system-commands',
    },
    display,
    audio: {
      volume: () => 1,
      stop: (...a) => calls.push(['audio.stop', ...a]),
      stopEffects: () => calls.push(['audio.stopEffects']),
      stopPcmChannels: () => calls.push(['audio.stopPcmChannels']),
      pcm: async (...a) => calls.push(['audio.pcm', ...a]),
      setScriptBgmFade: (v) => calls.push(['setScriptBgmFade', v]),
      setVoiceDuck: (v) => calls.push(['setVoiceDuck', v]),
    },
    movies,
    moviePlayer: 'wmp',
    root,
    vm: {assign: (path, value) => calls.push(['vm.assign', [...path], value])},
    messageBox: {
      messageBox: async (text, title, flags) => {
        calls.push(['messageBox', text, title, flags]);
        return 1;
      },
    },
    saveStore: {
      snapshot: async () => new Map([['capture:album/test.png', new Uint8Array()]]),
    },
    captureFileKey: (name) =>
      name ? `capture:${name.replaceAll('\\', '/').toLowerCase()}` : undefined,
    property: (path, value) => {
      calls.push(['property', [...path], value]);
      if (path[0] === 31 && path[1] === -1) state.system?.set(path[2], Number(value));
      return value;
    },
    runOriginalCommand: async (name, params) => calls.push(['runOriginalCommand', name, params]),
    background: async (...a) => calls.push(['background', ...a]),
    cast: async (...a) => calls.push(['cast', ...a]),
    fade: async (...a) => calls.push(['fade', ...a]),
    wipe: async (...a) => calls.push(['wipe', ...a]),
    spriteCostume: async (name) => `costume-${name}`,
    backgroundName: (name) => `resolved-${name}`,
    addHistory: (entry) => calls.push(['addHistory', entry]),
    delay: async (...a) => {
      calls.push(['delay', ...a]);
      return 0;
    },
    renderObjects: async () => calls.push(['renderObjects']),
    applyMessageFont: () => calls.push(['applyMessageFont']),
    system: new Map(),
    stageProperties: new Map(),
    currentCast: ['bs1_alice', 'bob'],
    pendingText: false,
    pageCharacters: 7,
    revealWholePage: true,
    skipping: false,
    skip: false,
    readSkipEnabled: false,
    objectsDirty: false,
    globalExtraSwitches: new Map(),
    pendingFrameWatchers: new Set(),
    skipAllowed: true,
    speed: -1,
    userMessageHidden: false,
    ...overrides,
  };
  return {state, calls, config, movies, root, rootEvents, display};
}

const cmd = (path, ...args) => ({path, args, named: [], scene: 'main', line: 1});
const math = (state, member, ...args) =>
  siglusMathCommand(state, member, cmd([39, member], ...args));
const script = (state, member, ...args) =>
  siglusScriptCommand(state, member, cmd([64, member], ...args));

test('system-commands leaves are re-exported from player.js', () => {
  assert.equal(playerSiglusMathCommand, siglusMathCommand);
  assert.equal(playerSiglusScriptCommand, siglusScriptCommand);
  assert.equal(playerSiglusSystemCommand, siglusSystemCommand);
  assert.equal(playerSiglusMovieCommand, siglusMovieCommand);
  assert.equal(playerSiglusStartMovie, siglusStartMovie);
  assert.equal(playerSiglusStopMovie, siglusStopMovie);
  assert.equal(playerSiglusPlayMovie, siglusPlayMovie);
  assert.equal(playerSiglusMovieAttenuation, siglusMovieAttenuation);
  assert.equal(playerSiglusApplyMovieVolume, siglusApplyMovieVolume);
  assert.equal(playerSiglusG00bufCommand, siglusG00bufCommand);
  assert.equal(playerSiglusG00bufCount, siglusG00bufCount);
  assert.equal(playerSiglusEditboxCommand, siglusEditboxCommand);
  assert.equal(playerSiglusEditboxCount, siglusEditboxCount);
  assert.equal(playerSiglusTimewaitCommand, siglusTimewaitCommand);
  assert.equal(playerSiglusIncludeCommand, siglusIncludeCommand);
});

test('math.rand (39.0) uses the native CRT rand sequence and int32 span wrap (0x55efb6/0x763c41)', () => {
  const {state} = makeState({mathRandSeed: 1});
  // MSVC rand() default-seed-1 sequence: 41, 18467, 6334, ...
  assert.equal(math(state, 0, 0, 100), 41);
  assert.equal(math(state, 0, 0, 100), 85); // 18467 % 101
  assert.equal(math(state, 0, 10, 5), 9); // swapped bounds, span 6: 5 + 6334%6=4
  for (let i = 0; i < 20; i++) {
    const r = math(state, 0, 10, 5);
    assert.ok(r >= 5 && r <= 10);
  }
  // Full range: (hi-lo+1)|0 wraps to 0; native idiv would fault, web returns lo
  // and does not advance the CRT seed.
  const full = makeState({mathRandSeed: 1}).state;
  assert.equal(math(full, 0, -2147483648, 2147483647), -2147483648);
  assert.equal(full.mathRandSeed, 1);
  // Span wraps negative: rand() % -1 == 0 (idiv remainder sign at 0x55efdd).
  const neg = makeState({mathRandSeed: 1}).state;
  assert.equal(math(neg, 0, -2147483648, 2147483646), -2147483648);
});

test('math abs/limit/sqrt/distance keep int32 semantics (0x55ef9f/0x55ef5b/0x55efec/0x55f26a)', () => {
  const {state} = makeState();
  assert.equal(math(state, 5, -2147483648), -2147483648, 'abs(INT32_MIN) stays INT32_MIN');
  assert.equal(math(state, 5, -5), 5);
  assert.equal(math(state, 5, 5.9), 5, 'arg is the int32 dword, truncated');
  assert.equal(math(state, 10, 100, 50, 10), 50);
  assert.equal(math(state, 10, 100, 5, 10), 10);
  assert.equal(math(state, 10, 100, 200, 10), 100);
  assert.equal(math(state, 14, -9), 0);
  assert.equal(math(state, 14, 2, -100000), -141421);
  assert.equal(math(state, 14, 2147483647, 100000), -2147483648);
  assert.equal(math(state, 1, -3.9), '-3', '1-arg tostr is the int32 itos at 0x55f4ea');
  assert.equal(math(state, 15, 0, 0, 3, 4), 5);
  assert.equal(math(state, 15, 0, 0, 65536, 0), 0, 'imul square wraps to 0');
  assert.equal(math(state, 15, 0, 0, 46341, 0), -2147483648, 'wrapped negative sum -> INT32_MIN');
  assert.equal(math(state, 99, 1), undefined, 'unknown member falls through');
});

test('math.timetable (39.2) routes through timing.ts and saturates cvttsd2si overflow (0x55f4ba)', () => {
  const {state} = makeState();
  assert.equal(math(state, 2, 250, 0, 1678, [0, 500, 1628, 2]), 1641);
  assert.equal(math(state, 2, 250, 0, 1678, 'nope'), undefined, 'non-array segment falls through');
  assert.equal(timetable(5, 0, [[0, 10, 4294967295]]), -2147483648);
  assert.equal(timetable(50, -15, [[0, 100, -8]]), -12);
});

test('script flag30 (64.30/31) stores the +0x352 byte instead of swallowing it (0x5632ed)', () => {
  const {state} = makeState({scriptFlag30: false});
  assert.equal(script(state, 30), 0);
  assert.equal(state.scriptFlag30, true);
  assert.equal(script(state, 31), 0);
  assert.equal(state.scriptFlag30, false);
});

test('script auto waits, speed, time_stop and skip-disable round-trips (0x5631d0 table)', () => {
  const {state, calls} = makeState();
  assert.equal(script(state, 60, 123), 0);
  assert.equal(script(state, 64), 123);
  assert.equal(script(state, 62), 0);
  assert.equal(script(state, 64), -1);
  assert.equal(script(state, 61, 456), 0);
  assert.equal(script(state, 65), 456);
  assert.equal(script(state, 25, 250), 0);
  assert.equal(script(state, 26), 250);
  assert.equal(script(state, 27), 0);
  assert.equal(script(state, 26), -1);
  assert.equal(script(state, 66, 1), 0);
  assert.deepEqual(calls.at(-1), ['setScenePaused', true]);
  assert.equal(script(state, 67), 1);
  assert.equal(script(state, 85, 1), 0);
  assert.equal(script(state, 83), 1);
  assert.equal(script(state, 85, 0), 0);
  assert.equal(script(state, 83), 0);
  assert.equal(script(state, 86, 1), 0);
  assert.equal(state.skipAllowed, false);
  assert.equal(script(state, 84), 1);
  assert.equal(script(state, 58), undefined, 'members 58/59 stay unhandled');
  assert.equal(script(state, 59), undefined);
});

test('script is_skipping chain, async-once, font setters and key-disable mask (0x5632db/0x563524/0x563616)', () => {
  const {state, calls} = makeState({skipAllowed: true, readSkipEnabled: true});
  assert.equal(script(state, 18), 1);
  state.historyOpen = true;
  assert.equal(script(state, 18), 0);
  state.historyOpen = false;
  state.skipAllowed = false;
  assert.equal(script(state, 18), 0);
  state.skipAllowed = true;
  state.skip = true;
  assert.equal(script(state, 18), 1);
  state.skip = false;
  state.systemSkipDisabled = true;
  assert.equal(script(state, 18), 0);
  state.systemSkipDisabled = false;
  state.skipTriggerFired = true;
  assert.equal(script(state, 18), 1);

  assert.equal(script(state, 51), 0);
  assert.deepEqual([state.msgAsyncMode, state.msgAsyncModeOnce], [true, true]);
  assert.equal(script(state, 21), 0);
  assert.deepEqual([state.msgAsyncMode, state.msgAsyncModeOnce], [true, false]);

  const fontCalls = calls.filter(([name]) => name === 'applyMessageFont').length;
  assert.equal(script(state, 87, 'Serif'), 0);
  assert.equal(script(state, 88), 'Serif');
  assert.equal(script(state, 90, 1), 0);
  assert.equal(script(state, 92), 1);
  assert.equal(script(state, 91), 0);
  assert.equal(script(state, 92), -1);
  assert.equal(script(state, 93, 2), 0);
  assert.equal(script(state, 95), 2);
  assert.equal(script(state, 89), 0);
  assert.equal(script(state, 88), '');
  assert.equal(
    calls.filter(([name]) => name === 'applyMessageFont').length,
    fontCalls + 5,
    'font setters apply the font, getters do not',
  );

  assert.equal(script(state, 40, 65), 0);
  assert.deepEqual(calls.at(-1), ['setShortcutKeyDisabled', 65, true]);
  assert.equal(script(state, 41, 65), 0);
  assert.deepEqual(calls.at(-1), ['setShortcutKeyDisabled', 65, false]);
});

test('system members 7..11 are release debug no-ops (0x56995e gate); 17..20 normalize msgbox results', async () => {
  const {state, calls} = makeState();
  for (const member of [2, 7, 8, 9, 10, 11, 13]) {
    assert.equal(
      await siglusSystemCommand(state, member, cmd([92, member], 'x')),
      0,
      `member ${member}`,
    );
  }
  assert.equal(calls.filter(([name]) => name === 'messageBox').length, 0, 'no dialog in release');
  assert.equal(await siglusSystemCommand(state, 1, cmd([92, 1], 'x')), undefined);
  assert.equal(await siglusSystemCommand(state, 99, cmd([92, 99])), undefined);

  const raws = [2, 7, 2, 6, 2];
  state.messageBox = {
    messageBox: async (text, title, flags) => {
      calls.push(['messageBox', text, title, flags]);
      return raws.shift();
    },
  };
  assert.equal(
    await siglusSystemCommand(state, 18, cmd([92, 18], 'hi')),
    1,
    'IDCANCEL on okcancel -> 1',
  );
  assert.equal(
    await siglusSystemCommand(state, 19, cmd([92, 19], 42.9)),
    1,
    'IDNO on yesno -> 1, int text via %d',
  );
  assert.equal(
    await siglusSystemCommand(state, 19, cmd([92, 19], 'yn')),
    2,
    'IDCANCEL on yesno -> 2',
  );
  assert.equal(await siglusSystemCommand(state, 20, cmd([92, 20], 'ync')), 0, 'IDYES -> 0');
  assert.equal(await siglusSystemCommand(state, 17, cmd([92, 17], 'ok')), 1, 'raw 2 on MB_OK -> 1');
  assert.deepEqual(
    calls.filter(([name]) => name === 'messageBox').map((c) => c[3]),
    [1, 4, 4, 3, 0],
  );
  assert.equal(calls.find(([name]) => name === 'messageBox')[1], 'hi');

  const bare = makeState({messageBox: undefined}).state;
  assert.equal(
    await siglusSystemCommand(bare, 17, cmd([92, 17], 'ok')),
    0,
    'headless msgbox returns OK',
  );
});

test('system calendar/existence/language/time members (0x569322/0x569763/0x5697bd)', async () => {
  const {state, calls} = makeState();
  const refs = Array.from({length: 8}, () => []);
  assert.equal(await siglusSystemCommand(state, 14, cmd([92, 14], ...refs)), 0);
  const assigned = calls.filter(([name]) => name === 'vm.assign');
  assert.equal(assigned.length, 8);
  assert.ok(assigned[0][2] >= 2020 && assigned[1][2] >= 1 && assigned[1][2] <= 12);
  assert.equal(
    await siglusSystemCommand(state, 14, cmd([92, 14], [])),
    0,
    'fewer than 8 refs still resolves: missing slots are zeroed defaults probed at 0x569333',
  );

  assert.equal(await siglusSystemCommand(state, 16, cmd([92, 16])), 'ja');
  assert.equal(await siglusSystemCommand(state, 21, cmd([92, 21])), 0);
  const before = Math.floor(Date.now() / 1000);
  const stamp = await siglusSystemCommand(state, 15, cmd([92, 15]));
  assert.ok(Math.abs(stamp - before) <= 2);
  assert.equal(await siglusSystemCommand(state, 6, cmd([92, 6], 'Album\\Test.PNG')), 1);
  assert.equal(await siglusSystemCommand(state, 6, cmd([92, 6], 'nope.png')), 0);
  assert.equal(await siglusSystemCommand(state, 12, cmd([92, 12], 'Album/Test.png')), 1);
  assert.equal(await siglusSystemCommand(state, 12, cmd([92, 12], '../secret.png')), 0);
  assert.equal(await siglusSystemCommand(state, 0, cmd([92, 0])), 1);
  state.root.ownerDocument.hidden = true;
  assert.equal(await siglusSystemCommand(state, 0, cmd([92, 0])), 0);
});

test('mov.play/stop and blocking play_wait share the attenuation leaf (0x565100/0x5db3f0)', async () => {
  const {state, calls, movies, root, rootEvents} = makeState();
  state.audio.volume = () => 128 / 255;
  const expected = 2000 * Math.log10(0.5);
  assert.ok(Math.abs(siglusMovieAttenuation(state) - expected) < 1e-9);
  state.moviePlayer = 'mci';
  state.audio.volume = () => 0;
  assert.equal(siglusMovieAttenuation(state), -10000);
  state.moviePlayer = 'wmp';
  state.audio.volume = () => 1;
  assert.equal(siglusMovieAttenuation(state), 0);

  assert.equal(await siglusMovieCommand(state, 0, cmd([20, 0], 'intro')), 0);
  assert.equal(root.dataset.movie, 'intro');
  assert.deepEqual(calls.find(([name]) => name === 'movies.play')[1], {
    path: 'intro',
    attenuation: 0,
    renderer: 0,
  });
  siglusApplyMovieVolume(state);
  assert.deepEqual(calls.at(-1), ['movies.setVolume', 0]);

  assert.equal(await siglusMovieCommand(state, 1, cmd([20, 1])), 0);
  assert.equal('movie' in root.dataset, false);
  assert.equal(calls.filter(([name]) => name === 'movies.close').length, 1);

  // Blocking play_wait: delay flips playing off by returning 0 on the 2nd tick.
  let ticks = 0;
  state.delay = async () => {
    if (++ticks > 1) movies.playing = false;
    return 0;
  };
  state.movies.play = async () => {
    movies.playing = true;
    return true;
  };
  assert.equal(await siglusMovieCommand(state, 2, cmd([20, 2], 'clip')), 0);
  assert.equal(rootEvents.length, 1);
  assert.equal(rootEvents[0].detail.name, 'clip');
  assert.equal(state.skip, false);

  // Skippable play_wait_key returns 1 as soon as delay reports the skip.
  state.delay = async () => 1;
  assert.equal(await siglusPlayMovie(state, 'clip2', true), 1);
  assert.equal('movie' in root.dataset, false, 'finally cleanup removes the dataset marker');

  // Missing movie surfaces the same error the native play leaf would.
  state.movies.play = async () => false;
  await assert.rejects(
    siglusMovieCommand(state, 0, cmd([20, 0], 'gone')),
    /Missing Siglus movie gone/,
  );
  assert.equal('movie' in root.dataset, false);
  assert.equal(await siglusMovieCommand(state, 9, cmd([20, 9])), undefined);
});

test('g00buf count parses %d-prefix config (0x69d862) and slot ops are bounds-checked (0x561bb2)', async () => {
  const {state, calls, config} = makeState();
  assert.equal(siglusG00bufCount(state), 16);
  config.set('G00BUF.CNT', '2 ; custom');
  assert.equal(siglusG00bufCount(state), 2, 'prefix parse, like the loader');
  config.set('G00BUF.CNT', '999');
  assert.equal(siglusG00bufCount(state), 16, 'OOB retains preset 16');
  config.set('G00BUF.CNT', '-1');
  assert.equal(siglusG00bufCount(state), 16);
  config.set('G00BUF.CNT', '2');

  assert.equal(await siglusG00bufCommand(state, 0, [124, 0], cmd([124, 0])), 0);
  assert.deepEqual(calls.at(-1), ['clearG00Buffers']);
  assert.equal(await siglusG00bufCommand(state, 2, [124, 2], cmd([124, 2])), 2);
  assert.equal(
    await siglusG00bufCommand(state, -1, [124, -1, 1, 0], cmd([124, -1, 1, 0], 'Scene')),
    0,
  );
  assert.deepEqual(calls.at(-1), ['setG00Buffer', 1, 'Scene']);
  assert.equal(await siglusG00bufCommand(state, -1, [124, -1, 1, 1], cmd([124, -1, 1, 1])), 0);
  assert.deepEqual(calls.at(-1), ['setG00Buffer', 1, undefined]);
  const before = calls.length;
  assert.equal(
    await siglusG00bufCommand(state, -1, [124, -1, 2, 0], cmd([124, -1, 2, 0], 'Scene')),
    0,
  );
  assert.equal(
    await siglusG00bufCommand(state, -1, [124, -1, -1, 0], cmd([124, -1, -1, 0], 'Scene')),
    0,
  );
  assert.equal(calls.length, before, 'OOB slots never reach the display');
  assert.equal(await siglusG00bufCommand(state, 5, [124, 5], cmd([124, 5])), undefined);
});

test('editbox count and indexed access follow EDITBOX.CNT (0x5503b4/0x6a1035)', async () => {
  const {state, calls, config} = makeState();
  assert.equal(siglusEditboxCount(state), 4);
  assert.equal(siglusEditboxCommand(state, 1, [97, 1], cmd([97, 1])), 0);
  assert.deepEqual(calls.at(-1), ['clearEditBoxInputs']);
  assert.equal(siglusEditboxCommand(state, -1, [97, -1, 3, 3], cmd([97, -1, 3, 3])), 'box-3');
  assert.equal(siglusEditboxCommand(state, -1, [97, -1, 4, 3], cmd([97, -1, 4, 3])), '');
  assert.equal(siglusEditboxCommand(state, -1, [97, -1, 4, 4], cmd([97, -1, 4, 4])), 0);
  assert.equal(siglusEditboxCommand(state, -1, [97, -1, -1, 3], cmd([97, -1, -1, 3])), '');
  config.set('EDITBOX.CNT', '2 ; custom');
  assert.equal(siglusEditboxCommand(state, -1, [97, -1, 1, 3], cmd([97, -1, 1, 3])), 'box-1');
  assert.equal(siglusEditboxCommand(state, -1, [97, -1, 2, 3], cmd([97, -1, 2, 3])), '');
  config.set('EDITBOX.CNT', '999');
  assert.equal(siglusEditboxCount(state), 4);
  assert.equal(siglusEditboxCommand(state, 2, [97, 2], cmd([97, 2])), undefined);
});

test('timewait/timewait_key render first, wrap arg0 to int32, and honor skipping (0x54ffec/0x550057)', async () => {
  const {state, calls} = makeState({objectsDirty: true});
  assert.equal(await siglusTimewaitCommand(state, false, cmd([54], 250)), 0);
  assert.deepEqual(calls, [['renderObjects'], ['delay', 250]]);
  calls.length = 0;
  state.skipping = true;
  assert.equal(await siglusTimewaitCommand(state, false, cmd([54], 250)), 0);
  assert.deepEqual(calls, [['renderObjects']], 'non-skippable wait is skipped while skipping');
  state.skipping = false;
  state.delay = async (...a) => {
    calls.push(['delay', ...a]);
    return 1;
  };
  assert.equal(await siglusTimewaitCommand(state, true, cmd([55], 4294967296 + 250)), 1);
  assert.deepEqual(calls.at(-1), ['delay', 250, true], 'deadline arg wraps through int32');
});

test('legacy include $sys_set_gsd initializes flags and queues zeroed watchers', async () => {
  const {state, calls} = makeState();
  state.system.set(1010, 0);
  state.system.set(1011, 1);
  const result = await siglusIncludeCommand(state, {
    name: '$sys_set_gsd',
    args: [],
    named: [],
    scene: 'm',
    line: 1,
  });
  assert.equal(result, 0);
  assert.deepEqual(
    calls.find(([name]) => name === 'runOriginalCommand'),
    ['runOriginalCommand', '$sys_set_gsd', undefined],
  );
  assert.deepEqual(
    calls.filter(([name]) => name === 'property').map((c) => c[1]),
    [[31, -1, 1330]],
    'only the missing 1330 flag is initialized',
  );
  assert.equal(state.globalExtraSwitches.get(2), false);
  assert.equal(state.globalExtraSwitches.get(3), true);
  assert.deepEqual(
    [...state.pendingFrameWatchers].map((w) => w.flag),
    [1010],
  );
});

test('legacy includes for background, fade, wipe, pcm and shake', async () => {
  const {state, calls} = makeState();
  const inc = (name, ...args) =>
    siglusIncludeCommand(state, {name, args, named: [], scene: 'm', line: 1});

  assert.equal(await inc('$bg_set', 'bg1', 0, 10, 20, 0, 0, 2), 0);
  assert.equal(state.stageProperties.get('$bg_set_ready'), 1);
  assert.equal(await inc('$bg_disp_set'), 0);
  assert.deepEqual(
    calls.find(([name]) => name === 'background'),
    ['background', 'bg1', 0, {from: [10, 20], to: [10, 20], time: 0, scale: [2, 2]}],
  );
  assert.equal(state.pendingBackground, undefined);

  assert.equal(await inc('$bg_set', 'b_none', 0, 0, 0), 0);
  const bgCalls = calls.filter(([name]) => name === 'background').length;
  assert.equal(await inc('$bg_disp_set'), 0);
  assert.equal(
    calls.filter(([name]) => name === 'background').length,
    bgCalls,
    '"b_none" stays empty',
  );

  assert.equal(await inc('$check_file_exist', 'Scene'), 0);
  assert.deepEqual(
    [state.stageProperties.get('$bg_file_exist'), state.stageProperties.get('$bg_type')],
    [1, 1],
  );
  assert.equal(await inc('$check_file_exist', 'missing'), 0);
  assert.deepEqual(
    [state.stageProperties.get('$bg_file_exist'), state.stageProperties.get('$bg_type')],
    [0, 2],
  );

  assert.equal(await inc('$fade', 3, 'fade_name'), 0);
  assert.deepEqual(calls.at(-1), ['fade', 'fade_name', 3]);
  assert.equal(await inc('$wipe', 2), 0);
  assert.deepEqual(calls.at(-1), ['wipe', 500]);
  assert.equal(await inc('$wipe', 121, 'x'), 0);
  assert.deepEqual(calls.at(-1), ['runOriginalCommand', '$wipe', [121, 'x']]);

  assert.equal(await inc('$pcmch_play', 2, 'se1', 40), 0);
  assert.deepEqual(calls.at(-1), ['audio.pcm', 2, {resource: 'se1', loop: false}, false, 40]);
  assert.equal(await inc('$bgm_stop', 120), 0);
  assert.deepEqual(calls.at(-1), ['audio.stop', 'bgm', 120]);
  assert.equal(await inc('$scene_fade', 300, 0, 50, 100), 0);
  assert.deepEqual(calls.slice(-3), [
    ['audio.stopEffects'],
    ['fade', 'bg_kuro', 300],
    ['delay', 50, true],
  ]);

  assert.equal(
    await inc('$screen_shake', 0, 0, 0),
    undefined,
    'scene-selected quake params fall through',
  );
  assert.equal(await inc('$screen_shake', 2, 0, 0), 0);
  assert.deepEqual(calls.at(-1), ['shake', 2]);

  assert.equal(await inc('$unknown_include'), undefined);
});

test('legacy include $set_face and $$add_msgback drive display/history state', async () => {
  const {state, calls} = makeState();
  const inc = (name, ...args) =>
    siglusIncludeCommand(state, {name, args, named: [], scene: 'm', line: 1});
  assert.equal(await inc('$set_face', 'alice'), 0);
  assert.deepEqual(calls.at(-2), ['clearText']);
  assert.deepEqual(calls.at(-1), ['face', 'alice', 'costume-alice']);
  assert.equal(state.pendingText, true);
  assert.equal(state.pageCharacters, 0);

  assert.equal(await inc('$$add_msgback', -1, 0, 'bob', 'hello'), 0);
  assert.deepEqual(calls.at(-1), [
    'addHistory',
    {name: 'bob', text: [{text: 'hello'}], voices: []},
  ]);
  assert.equal(await inc('$$add_msgback', 5, 2, 'bob', 'hi'), 0);
  assert.deepEqual(calls.at(-1)[1].voices, [{id: 5, character: 2}]);
});

test('plain-object .call() receivers work through SiglusPlayer prototype methods', async () => {
  const plain = {
    game: {
      config: new Map([['EDITBOX.CNT', '2 ; custom']]),
      files: new Map(),
      pack: {commandNames: []},
    },
    audio: {volume: () => 0.5},
    moviePlayer: 'wmp',
    fadeCalls: [],
    fade: async (...a) => plain.fadeCalls.push(a),
    delay: async () => 0,
    usesLegacyIncludes: true,
  };
  assert.equal(SiglusPlayer.prototype.editboxCount.call(plain), 2);
  assert.ok(
    Math.abs(SiglusPlayer.prototype.movieAttenuation.call(plain) - 2000 * Math.log10(0.5)) < 1e-9,
  );
  assert.equal(
    await SiglusPlayer.prototype.include.call(plain, {
      name: '$fade',
      args: [7, 'nm'],
      named: [],
      scene: 'm',
      line: 1,
    }),
    0,
  );
  assert.deepEqual(plain.fadeCalls, [['nm', 7]]);

  // Object.create(prototype) receiver: command() itself stays .call()-compatible.
  const receiver = Object.assign(Object.create(SiglusPlayer.prototype), {
    game: plain.game,
    scriptFlag30: false,
    mathRandSeed: 1,
  });
  assert.equal(
    await receiver.command({path: [39, 14], args: [2, 1000], named: [], scene: 'm', line: 1}),
    1414,
  );
  assert.equal(
    await receiver.command({path: [64, 30], args: [], named: [], scene: 'm', line: 1}),
    0,
  );
  assert.equal(receiver.scriptFlag30, true);
  assert.equal(
    await receiver.command({path: [39, 0], args: [10, 5], named: [], scene: 'm', line: 1}),
    10,
  );
});

test('math inverse angles use the widened float at 0xa86d50 on both sides of zero', () => {
  const {state} = makeState({});
  assert.equal(math(state, 16, 170, 299), 346);
  assert.equal(math(state, 17, 118, 309), 675);
  assert.equal(math(state, 18, 612, 847), 358);
  assert.equal(math(state, 18, -612, 847), -358);
  assert.equal(math(state, 22, 0, 0, 847, -612), 3242);
});

test('timewait runs frame callbacks during the wait without extending its deadline or eating key skips', async (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const ticks = [],
    renders = [];
  const {state} = makeState({
    needsFrameTick: true,
    tickFrameActions: async () => {
      ticks.push(now);
      now += 3;
    },
    renderObjects: async () => renders.push(now),
    delay: async (ms, key) => {
      now += ms;
      return key && now >= 20 ? 1 : 0;
    },
  });
  assert.equal(await siglusTimewaitCommand(state, false, cmd([54], 100)), 0);
  assert.ok(ticks.length >= 5);
  assert.equal(ticks[0], 0);
  assert.equal(renders.length, ticks.length);
  assert.equal(now, 100);
  now = 0;
  assert.equal(await siglusTimewaitCommand(state, true, cmd([55], 500)), 1);
  assert.ok(now < 50);
  state.needsFrameTick = false;
  const count = ticks.length;
  await siglusTimewaitCommand(state, false, cmd([54], 50));
  assert.equal(ticks.length, count);
});
