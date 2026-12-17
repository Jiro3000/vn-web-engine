import assert from 'node:assert/strict';
import test from 'node:test';
import {MemoryStore} from '../dist/platform/store.js';
import {SiglusJoypad} from '../dist/engines/siglus/joypad.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {siglusEditBox} from '../dist/engines/siglus/display-ui.js';
import {siglusMessageRevealSpeed} from '../dist/engines/siglus/mwnd-flow.js';

/**
 * Lane 3 slice 2 multi-subsystem interaction suite for syscom / script /
 * system / math / mov / pcmch commands.
 *
 * Every test drives the real SiglusPlayer command router
 * (`SiglusPlayer.prototype.command` -> `siglusDispatchCommand` ->
 * `siglusSyscomCommand` / `siglusScriptCommand` / `siglusSystemCommand` /
 * `siglusMathCommand` / `siglusMovieCommand` / `executeSiglusPcmchCommand`)
 * over real module state (save slots, save-store, audio dispatch, window
 * display and movie player). Display/audio IO edges are recorded doubles, as
 * in the siglus-cross-subsystem-interactions idiom; every command decision,
 * slot address calculation, Gameexe parse and subsystem transition is
 * production code.
 *
 * Target ledger entries exercised here:
 *   cmd:39.5 cmd:64.39 cmd:64.8 cmd:92.15 cmd:20.3
 *   cmd:63.129 cmd:63.130 cmd:63.131 cmd:63.73 cmd:63.76 cmd:63.77
 *   cmd:63.170 cmd:63.39 cmd:63.42 cmd:63.43 cmd:63.44 cmd:63.45
 *   cmd:63.61 cmd:63.268 cmd:63.25 cmd:63.26 cmd:63.50 cmd:63.9
 *   cmd:63.256 cmd:44.-1.*.9
 */

if (!globalThis.localStorage) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
}

function makePlayer(configOverrides = {}) {
  const config = new Map([
    ['SCREEN_SIZE', '1920, 1080'],
    ['SAVE.CNT', '10'],
    ['QUICK_SAVE.CNT', '5'],
    ['END_SAVE.CNT', '2'],
    ['INNER_SAVE.CNT', '2'],
    ['SE.000', '"se0.wav"'],
    ['SE.004', '"se4.wav"'],
    ...Object.entries(configOverrides),
  ]);
  const calls = {
    messageDisplayed: [],
    mixOps: [],
    movieVolumes: [],
    resumePcm: [],
    stops: [],
    effectStarts: [],
    moviePlays: [],
    movieClose: 0,
    movieEnded: [],
    returnFromHostScene: 0,
    persistOptions: 0,
    systemSound: [],
  };
  const mixDefaults = new Map([
    ['ALL', 255],
    ['BGM', 200],
    ['KOE', 180],
    ['PCM', 140],
    ['SE', 160],
    ['MOV', 120],
  ]);
  const mixLevels = new Map(mixDefaults);
  const mixEnabled = new Map([...mixDefaults.keys()].map((kind) => [kind, true]));
  const audio = {
    level(kind) {
      return mixLevels.get(kind) ?? 255;
    },
    setLevel(kind, level) {
      calls.mixOps.push(['setLevel', kind, level]);
      if (level === undefined) mixLevels.set(kind, mixDefaults.get(kind) ?? 255);
      else mixLevels.set(kind, Math.max(0, Math.min(255, Number(level) | 0)));
    },
    enabled(kind) {
      return mixEnabled.get(kind) ?? true;
    },
    setEnabled(kind, enabled) {
      calls.mixOps.push(['setEnabled', kind, enabled]);
      mixEnabled.set(kind, enabled === undefined ? true : Boolean(enabled));
    },
    volume(kind) {
      return kind === 'MOV' ? 0.5 : 1;
    },
    stop(channel, fade) {
      calls.stops.push([channel, fade]);
    },
    effectStart(channel, name) {
      calls.effectStarts.push([channel, name]);
    },
    resumePcm(channel, fade, delay) {
      calls.resumePcm.push([channel, fade, delay]);
    },
    setVoiceDuck() {},
    voiceStart() {},
    channelLevel() {
      return 255;
    },
    channelState() {
      return 0;
    },
    isLoopingBgm() {
      return false;
    },
    hasBgmTrack() {
      return false;
    },
  };
  const windowDisplay = {
    isExpanded: false,
    fullscreenLayout: 0,
    presentation: undefined,
    setPresentation(settings) {
      this.presentation = settings;
    },
    setFullscreen(value) {
      this.isExpanded = Boolean(value);
    },
  };
  const display = {
    messageWindow: 0,
    config,
    width: 1920,
    height: 1080,
    stage: {style: {}, focus() {}},
    windowDisplay,
    setMessageDisplayed(shown) {
      calls.messageDisplayed.push(Boolean(shown));
    },
    setMessageFont() {},
    setMessageFilter() {},
    setScenePaused() {},
    syncObjectButtonGroups() {},
    clearMessageFilterFiles() {},
    clearMessageFrameFiles() {},
    closeMessage() {},
    pageControls() {},
    setShortcutKeyDisabled() {},
    setMessageTextColor() {},
    clearText() {},
    appendRun() {},
    capturePng: async () => new Uint8Array([1, 2, 3]),
    fontChoices: () => [],
    clearPreloadedMovie() {},
    stageMovieEffect() {},
    retireStageEffects() {},
    endLayerEffects() {},
    stageRectangleEffect() {},
  };
  const movies = {
    playing: false,
    progress: null,
    async play(options) {
      calls.moviePlays.push(options);
      return true;
    },
    close() {
      calls.movieClose++;
      this.playing = false;
    },
    stop() {
      this.playing = false;
    },
    setVolume(attenuation) {
      calls.movieVolumes.push(attenuation);
    },
  };
  const player = Object.create(SiglusPlayer.prototype);
  Object.assign(player, {
    root: {
      dataset: {},
      dispatchEvent(event) {
        calls.movieEnded.push(event.detail);
      },
    },
    game: {
      config,
      saveKey: 'syscom-audio-interactions',
      pack: {sceneNames: ['main'], commandNames: [], commandScenes: [], propertyNames: []},
      appendDir: 'gdir',
      appendName: 'gname',
    },
    display,
    audio,
    controller: new AbortController(),
    movies,
    moviePlayer: 'wmp',
    movieError: undefined,
    joypad: new SiglusJoypad(),
    configuration: {
      joypad: async () => {},
      screen: async () => {},
      autoMode: async () => {},
      font: async () => {},
      moviePlayer: async (current) => current,
      shareCapture: async () => {},
    },
    vm: {
      returnFromHostScene() {
        calls.returnFromHostScene++;
      },
      assign() {},
      readIntList() {
        return [];
      },
      writeIntList() {},
      requestLoad() {},
      checkpoint: () => ({globals: [], frames: [], declaredListSizes: []}),
      currentPosition: () => ({scene: 'main', line: 1}),
      callStackCount: () => 1,
    },
    playback: {
      messageSpeed: 50,
      autoCharacterWait: 50,
      autoMinimumWait: 500,
      voiceDuckLevel: 128,
      messageNowait: false,
      voiceDuckEnabled: true,
    },
    playbackDefaults: {
      messageSpeed: 33,
      autoCharacterWait: 71,
      autoMinimumWait: 301,
      voiceDuckLevel: 193,
      messageNowait: true,
      voiceDuckEnabled: false,
    },
    options: new Map(),
    screenSettings: {
      fullscreen: false,
      windowScale: 1,
      fullscreenLayout: 0,
      scaleX: 1,
      scaleY: 1,
      offsetX: 0,
      offsetY: 0,
      syncScale: true,
    },
    defaultScreenSettings: {
      fullscreen: true,
      windowScale: 1,
      fullscreenLayout: 0,
      scaleX: 1,
      scaleY: 1,
      offsetX: 0,
      offsetY: 0,
      syncScale: true,
    },
    messageFont: {name: '', bold: false, shadow: 0, showProportional: false},
    defaultMessageFont: {name: 'Default', bold: true, shadow: 2, showProportional: false},
    filterColor: [0, 0, 0, 255],
    filterDefaults: [0, 0, 0, 255],
    backlog: [],
    historyPoints: new WeakMap(),
    historyOpen: false,
    saves: new Map(),
    quickSaves: new Map(),
    endSaves: new Map(),
    innerSaves: new Map(),
    selectionSaves: [],
    savePoint: undefined,
    saveStore: new MemoryStore(),
    systemCallDepth: 0,
    selectedSave: undefined,
    pendingLoadSound: false,
    pendingLoadWipe: false,
    pages: 0,
    readSkipEnabled: false,
    autoSkipEnabled: false,
    autoEnabled: false,
    userMessageHidden: false,
    messageHidden: false,
    dialogConfirmEnabled: true,
    systemMenuEnabled: true,
    mwndBtnTouchEnabled: true,
    messageButtonsEnabled: true,
    disabledMessageButtons: new Set(),
    localExtraSwitches: new Map(),
    localExtraSwitchEnable: new Map(),
    localExtraSwitchExist: new Map(),
    localExtraModeValues: new Map(),
    localExtraModeEnable: new Map(),
    localExtraModeExist: new Map(),
    globalExtraSwitches: new Map(),
    voiceMode: 0,
    voiceSpeedRate: 100,
    voiceSpeedSwitches: [false, false, false],
    lastKoeNo: -1,
    lastKoeChar: -1,
    pendingFrameWatchers: new Set(),
    pendingText: false,
    objectsDirty: false,
    timeStopped: false,
    mouseCursorNo: 0,
    pcmEvents: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    pendingButtonCalls: [],
    lastSelectionMessage: '',
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
    backButtonGroups: new Map(),
    decisions: new Map(),
    lastGroupResults: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    lastGroupActions: new Map(),
    messageFilterFiles: new Map(),
    messageFrameFiles: new Map(),
    mwndWindowOverrides: new Map(),
    sceneCounters: new Map(),
    stageEffects: new Map(),
    maskEvents: new Map(),
    worldsByPage: new Map(),
    btnSelItemsByPage: new Map(),
    playTimeBase: 0n,
    delay: async () => 0,
    persistOptions() {
      calls.persistOptions++;
    },
    loadSave(save) {
      calls.loadedSave = save;
    },
    playSystemSound: async (id) => {
      calls.systemSound.push(id);
    },
  });
  return {player, calls, config, audio, display, movies, windowDisplay};
}

const cmd = (player, path, args = [], named = []) =>
  player.command({path, args, named, scene: 'main', line: 1});

test('math.abs (cmd:39.5) + script flags (cmd:64.39) + message hidden (cmd:64.8) + system seconds (cmd:92.15) compose across script, syscom and display state', async () => {
  const {player, calls} = makePlayer();

  assert.equal(await cmd(player, [39, 5], [-7]), 7, '39.5 negates negative int32');
  assert.equal(await cmd(player, [39, 5], [2147483647]), 2147483647);
  assert.equal(
    await cmd(player, [39, 5], [-2147483648]),
    -2147483648,
    '39.5 int32 abs wraps INT32_MIN',
  );

  // script 38 disables the automatic save point; 39 restores it (0x56321e).
  assert.equal(await cmd(player, [64, 38]), 0);
  assert.equal(player.scriptAutoSavePointDisabled, true);
  assert.equal(await cmd(player, [64, 39]), 0);
  assert.equal(
    player.scriptAutoSavePointDisabled,
    false,
    '64.39 clears the auto-save-point suppression set by 64.38',
  );

  // script 8 messageHidden composes with syscom 221 userMessageHidden on the display.
  assert.equal(await cmd(player, [63, 221], [1]), 0);
  assert.equal(await cmd(player, [64, 8], [1]), 0);
  assert.equal(player.messageHidden, true);
  assert.equal(await cmd(player, [64, 17]), 1, 'script 17 reads messageHidden');
  assert.equal(calls.messageDisplayed.at(-1), false);
  assert.equal(await cmd(player, [64, 8], [0]), 0);
  assert.equal(player.messageHidden, false);
  assert.equal(
    calls.messageDisplayed.at(-1),
    false,
    '64.8 keeps the display hidden while userMessageHidden is set',
  );
  assert.equal(await cmd(player, [63, 221], [0]), 0);
  assert.equal(calls.messageDisplayed.at(-1), true, 'clearing user hide restores display');
  await cmd(player, [64, 8], [1]);
  await cmd(player, [63, 221], [0]);
  assert.equal(calls.messageDisplayed.at(-1), false, 'messageHidden gates visibility');
  await cmd(player, [64, 8], [0]);
  assert.equal(calls.messageDisplayed.at(-1), true);

  // system 15 returns FILETIME-converted Unix seconds (leaf 0x763c74).
  const before = Math.floor(Date.now() / 1000);
  const seconds = await cmd(player, [92, 15]);
  const after = Math.floor(Date.now() / 1000);
  assert.equal(Number.isInteger(seconds), true);
  assert.equal(seconds >= before && seconds <= after, true, '92.15 current Unix seconds');
});

test('mov.play_wait_key (cmd:20.3) honors the skippable delay loop and movie lifecycle', async () => {
  const {player, calls} = makePlayer();
  const seen = [];
  player.movies.playing = true;
  player.delay = async (ms, skippable) => {
    seen.push([ms, skippable]);
    player.movies.playing = false;
    return skippable ? 1 : 0;
  };

  const result = await cmd(player, [20, 3], ['op.wmv']);
  assert.equal(result, 1, '20.3 play_wait_key is skippable');
  assert.deepEqual(seen.at(-1), [40, true]);
  assert.equal(calls.moviePlays.at(-1).path, 'op.wmv');
  assert.equal(calls.movieClose >= 1, true, 'movie closed in finally');
  assert.equal('movie' in player.root.dataset, false, 'movie dataset cleaned in finally');

  // member 2 play_wait is not skippable and runs to movie end.
  seen.length = 0;
  player.movies.playing = true;
  player.delay = async (ms, skippable) => {
    seen.push([ms, skippable]);
    player.movies.playing = false;
    return 0;
  };
  assert.equal(await cmd(player, [20, 2], ['op2.wmv']), 0);
  assert.deepEqual(seen.at(-1), [40, false]);
});

test('syscom save-slot messages/dates/comments/newest (cmd:63.129 cmd:63.130 cmd:63.131 cmd:63.73 cmd:63.76 cmd:63.77 cmd:63.170) round-trip through real save slots', async () => {
  const {player} = makePlayer();
  player.savePoint = {
    title: 'normal-title',
    message: {text: [{text: 'hello\r\nworld'}]},
    vm: {scene: 'main'},
  };
  assert.equal(await cmd(player, [63, 249], [2]), 1, 'normal save writes slot 2');
  assert.equal(player.saves.get(2).message.text[0].text, 'hello\r\nworld');

  player.savePoint = {
    title: 'quick-title',
    message: {text: [{text: 'quick\nmessage'}]},
    vm: {scene: 'main'},
  };
  assert.equal(await cmd(player, [63, 18], [1]), 1, 'quick save writes quick slot 1');
  assert.equal(player.quickSaves.get(1).title, 'quick-title');

  assert.equal(
    await cmd(player, [63, 129], [2]),
    'helloworld',
    '63.129 reads normal slot message and strips newlines',
  );
  assert.equal(
    await cmd(player, [63, 130], [1]),
    'quickmessage',
    '63.130 reads quick slot message',
  );
  assert.equal(await cmd(player, [63, 324], [2]), 'helloworld');
  assert.equal(await cmd(player, [63, 325], [1]), 'quickmessage');

  // Comments written through the real save-slot writers.
  assert.equal(await cmd(player, [63, 180], [2, 'normal-comment']), 0);
  assert.equal(player.saves.get(2).comment, 'normal-comment');
  assert.equal(await cmd(player, [63, 181], [1, 'quick-comment']), 0);
  assert.equal(player.quickSaves.get(1).comment, 'quick-comment');
  assert.equal(
    await cmd(player, [63, 131], [2]),
    'normal-comment',
    '63.131 reads normal slot comment',
  );
  assert.equal(await cmd(player, [63, 132], [1]), 'quick-comment', '132 reads quick comment');

  // Calendar getters on the stored save timestamp (local fields).
  const stamp = new Date(2024, 0, 10, 3, 4, 5, 678);
  player.saves.get(2).timestamp = stamp.getTime();
  assert.equal(await cmd(player, [63, 70], [2]), 2024);
  assert.equal(await cmd(player, [63, 73], [2]), 3, '63.73 day-of-week Wednesday');
  assert.equal(await cmd(player, [63, 76], [2]), 5, '63.76 seconds');
  assert.equal(await cmd(player, [63, 77], [2]), 678, '63.77 milliseconds');

  // Newest quick slot scans quickSaves and offsets by SAVE.CNT (10).
  player.quickSaves.get(1).timestamp = stamp.getTime() + 1000;
  player.quickSaves.set(3, {title: 'newer-quick', timestamp: stamp.getTime() + 5000});
  player.saves.set(4, {title: 'newer-normal', timestamp: stamp.getTime() + 9000});
  assert.equal(await cmd(player, [63, 79]), 4, 'normal newest');
  assert.equal(await cmd(player, [63, 170]), 3, '63.170 quick newest scans quickSaves only');
});

test('syscom audio levels/switches/nowait (cmd:63.39 cmd:63.42 cmd:63.43 cmd:63.44 cmd:63.45 cmd:63.61 cmd:63.268 cmd:63.25 cmd:63.26 cmd:63.50) drive the mixer, movie volume and options', async () => {
  const {player, calls} = makePlayer();

  // ALL volume (39) refreshes a playing movie attenuation across subsystems.
  player.movies.playing = true;
  assert.equal(await cmd(player, [63, 39], [200]), 0);
  assert.equal(player.audio.level('ALL'), 200, '63.39 sets the ALL mix level');
  assert.equal(calls.movieVolumes.length, 1, '63.39 ALL refresh reaches movie player');
  assert.equal(typeof calls.movieVolumes[0], 'number');

  // BGM/KOE level get/set/reset routing via the soundLevels table.
  assert.equal(await cmd(player, [63, 21], [77]), 0);
  assert.equal(await cmd(player, [63, 25]), 77, '63.25 reads BGM level');
  assert.equal(player.audio.level('BGM'), 77);
  assert.equal(await cmd(player, [63, 24]), 0, 'BGM reset');
  assert.equal(await cmd(player, [63, 25]), 200);

  assert.equal(await cmd(player, [63, 26], [88]), 0, '63.26 sets KOE level');
  assert.equal(player.audio.level('KOE'), 88, '63.26 writes the KOE mix slot');
  assert.equal(player.audio.level('SE'), 160, '63.26 leaves SE level untouched');
  assert.equal(await cmd(player, [63, 28]), 88, 'KOE get level');
  assert.equal(await cmd(player, [63, 27]), 0, 'KOE reset');
  assert.equal(await cmd(player, [63, 28]), 180);

  // soundSwitches table: enabled get/set/reset for each channel.
  assert.equal(await cmd(player, [63, 42]), 1, '63.42 BGM enabled default');
  assert.equal(await cmd(player, [63, 35], [0]), 0);
  assert.equal(await cmd(player, [63, 42]), 0, '63.42 BGM disabled readback');
  assert.equal(await cmd(player, [63, 102]), 0);
  assert.equal(await cmd(player, [63, 42]), 1, '63.42 BGM reset re-enables');

  assert.equal(await cmd(player, [63, 43]), 1, '63.43 KOE enabled default');
  assert.equal(await cmd(player, [63, 36], [0]), 0);
  assert.equal(await cmd(player, [63, 43]), 0, '63.43 KOE disabled readback');
  assert.equal(await cmd(player, [63, 103]), 0);
  assert.equal(await cmd(player, [63, 43]), 1, '63.43 KOE reset re-enables');

  assert.equal(await cmd(player, [63, 44]), 1, '63.44 PCM enabled default');
  assert.equal(await cmd(player, [63, 37], [0]), 0);
  assert.equal(await cmd(player, [63, 44]), 0, '63.44 PCM disabled readback');
  assert.equal(await cmd(player, [63, 104]), 0);
  assert.equal(await cmd(player, [63, 44]), 1, '63.44 PCM reset re-enables');

  assert.equal(await cmd(player, [63, 45]), 1, '63.45 SE enabled default');
  assert.equal(await cmd(player, [63, 38], [0]), 0);
  assert.equal(await cmd(player, [63, 45]), 0, '63.45 SE disabled readback');
  assert.equal(await cmd(player, [63, 105]), 0);
  assert.equal(await cmd(player, [63, 45]), 1, '63.45 SE reset re-enables');

  assert.equal(await cmd(player, [63, 61]), 1, '63.61 ALL enabled default');
  assert.equal(await cmd(player, [63, 60], [0]), 0);
  assert.equal(await cmd(player, [63, 61]), 0, '63.61 ALL disabled readback');
  assert.equal(await cmd(player, [63, 101]), 0);
  assert.equal(await cmd(player, [63, 61]), 1, '63.61 ALL reset re-enables');

  assert.equal(await cmd(player, [63, 268]), 1, '63.268 MOV enabled default');
  assert.equal(await cmd(player, [63, 266], [0]), 0);
  assert.equal(await cmd(player, [63, 268]), 0, '63.268 MOV disabled readback');
  assert.equal(await cmd(player, [63, 267]), 0);
  assert.equal(await cmd(player, [63, 268]), 1, '63.268 MOV reset re-enables');

  // messageNowait getter/setter/reset across command and playback state.
  assert.equal(await cmd(player, [63, 50]), 0, '63.50 messageNowait default false');
  assert.equal(await cmd(player, [63, 49], [1]), 0);
  assert.equal(await cmd(player, [63, 50]), 1, '63.50 messageNowait set true');
  assert.equal(await cmd(player, [63, 107]), 0);
  assert.equal(await cmd(player, [63, 50]), 1, '63.50 reset restores playbackDefaults');
  assert.equal(await cmd(player, [63, 49], [0]), 0);
  assert.equal(await cmd(player, [63, 50]), 0);
});

test('syscom fullscreen set (cmd:63.4) and window-expanded readback (cmd:63.9) compose with screen settings', async () => {
  const {player, windowDisplay} = makePlayer();
  assert.equal(await cmd(player, [63, 9]), 0, '63.9 window starts not expanded');
  assert.equal(await cmd(player, [63, 4], [1]), 0);
  assert.equal(player.screenSettings.fullscreen, true);
  assert.equal(windowDisplay.isExpanded, true);
  assert.equal(await cmd(player, [63, 9]), 1, '63.9 reports expanded window');
  assert.equal(await cmd(player, [63, 4], [2]), 0, 'out-of-range arg ignored');
  assert.equal(windowDisplay.isExpanded, true);
  assert.equal(await cmd(player, [63, 9]), 1);
  assert.equal(await cmd(player, [63, 4], [0]), 0);
  assert.equal(windowDisplay.isExpanded, false);
  assert.equal(await cmd(player, [63, 9]), 0);
});

test('syscom load (cmd:63.256) selects the normal slot and queues host-scene load without quick-slot aliasing', async () => {
  const {player, calls} = makePlayer();
  const normal = {title: 'normal', timestamp: 1000};
  const quick = {title: 'quick', timestamp: 2000};
  player.saves.set(2, normal);
  player.quickSaves.set(2, quick);
  player.systemCallDepth = 1;

  assert.equal(await cmd(player, [63, 256], [2, 0, 1, 1]), 0);
  assert.equal(player.selectedSave, normal, '63.256 loads normal slot 2, not quick slot 2');
  assert.equal(player.selectedSave.title, 'normal');
  assert.equal(calls.returnFromHostScene, 1);
  assert.equal(player.pendingLoadSound, true, 'arg2 se flag');
  assert.equal(player.pendingLoadWipe, true, 'arg3 wipe flag');

  // Quick load (63.20) still selects the quick slot.
  player.selectedSave = undefined;
  assert.equal(await cmd(player, [63, 20], [2, 0, 0, 0]), 0);
  assert.equal(player.selectedSave, quick);
  assert.equal(player.pendingLoadSound, false);
  assert.equal(player.pendingLoadWipe, false);
});

test('pcmch resume (cmd:44.-1.*.9) honors fade and last named delay across audio-dispatch and syscom PCM volume', async () => {
  const {player, calls} = makePlayer();
  assert.equal(await cmd(player, [63, 29], [100]), 0, 'syscom sets PCM mix level');
  assert.equal(player.audio.level('PCM'), 100);

  assert.equal(await cmd(player, [44, -1, 2, 9], [150, 250], [0]), 0);
  assert.deepEqual(calls.resumePcm.at(-1), [2, 150, 250], 'positional fade + named(0) delay');

  // Two named(0) entries: the last one wins (native scan overwrite).
  assert.equal(await cmd(player, [44, -1, 2, 9], [120, 10, 400], [0, 0]), 0);
  assert.deepEqual(calls.resumePcm.at(-1), [2, 120, 400]);

  // No positional fade or named delay: defaults 0/0.
  assert.equal(await cmd(player, [44, -1, 2, 9], []), 0);
  assert.deepEqual(calls.resumePcm.at(-1), [2, 0, 0]);
});

/**
 * Lane 3 slice 1 multi-subsystem interaction suite:
 *   cmd:55 cmd:54 cmd:92.0 cmd:43.1 cmd:63.290 cmd:99
 *   cmd:64.34 cmd:64.14 cmd:64.35 cmd:64.6 cmd:64.15 cmd:64.27 cmd:64.25
 *   cmd:63.333 cmd:85 cmd:97.-1.*.7 cmd:63.265 cmd:64.38
 *   cmd:63.242 cmd:63.70 cmd:63.71 cmd:63.72 cmd:63.74 cmd:63.75
 *
 * Every command path is dispatched through the real SiglusPlayer router into
 * the production syscom / script / system / audio / editbox modules, with
 * real save-slot, scene-runner page-input, joypad, display cursor and store
 * state transitions asserted across subsystem boundaries.
 */

test('timewait (cmd:54) and timewait_key (cmd:55) compose render, frame-tick and skippable delay state', async () => {
  const {player} = makePlayer();
  const events = [];
  const delayCalls = [];
  Object.defineProperty(player, 'skipping', {value: false, writable: true, configurable: true});
  Object.defineProperty(player, 'needsFrameTick', {
    value: false,
    writable: true,
    configurable: true,
  });
  player.objectsDirty = true;
  player.renderObjects = async () => {
    events.push('render');
  };
  player.delay = async (...args) => {
    delayCalls.push(args);
    events.push(['delay', ...args]);
    return 0;
  };

  assert.equal(await cmd(player, [54], [250]), 0);
  assert.deepEqual(events, ['render', ['delay', 250]], '54 renders dirty objects then delays');
  assert.deepEqual(delayCalls, [[250]], 'non-skippable timewait omits the skippable flag');

  events.length = 0;
  delayCalls.length = 0;
  player.objectsDirty = false;
  player.skipping = true;
  player.needsFrameTick = true;
  let frameTicks = 0;
  player.tickFrameActions = async () => {
    frameTicks++;
  };
  assert.equal(await cmd(player, [54], [250]), 0);
  assert.deepEqual(delayCalls, [], 'skipping state bypasses the non-skippable delay');
  assert.equal(frameTicks, 1, 'skipped non-skippable wait flushes one frame tick pass');

  player.skipping = false;
  player.needsFrameTick = false;
  player.delay = async (...args) => {
    delayCalls.push(args);
    return 1;
  };
  assert.equal(await cmd(player, [55], [4294967296 + 250]), 1);
  assert.deepEqual(delayCalls, [[250, true]], '55 wraps arg0 to int32 and passes skippable=true');
});

test('system active focus state (cmd:92.0) reads the ownerDocument visibility and focus pair', async () => {
  const {player} = makePlayer();
  let focused = true;
  player.root.ownerDocument = {
    hidden: false,
    hasFocus: () => focused,
  };
  assert.equal(await cmd(player, [92, 0]), 1, 'visible focused document reports active');
  focused = false;
  assert.equal(await cmd(player, [92, 0]), 0, 'unfocused document reports inactive');
  focused = true;
  player.root.ownerDocument.hidden = true;
  assert.equal(await cmd(player, [92, 0]), 0, 'hidden document reports inactive');
  delete player.root.ownerDocument;
  assert.equal(await cmd(player, [92, 0]), 0, 'detached root reports inactive');
});

test('koe_wait (cmd:85) and koe_wait_key (cmd:99) poll the voice channel with distinct skippability', async () => {
  const {player} = makePlayer();
  const delayCalls = [];
  let voiceState = 1;
  Object.assign(player.audio, {
    channelState: (channel) => (channel === 'voice' ? voiceState : 0),
    channelRemainingMs: () => 64,
    isPending: () => false,
  });
  player.delay = async (...args) => {
    delayCalls.push(args);
    voiceState = 0;
    return args[1] ? 1 : 0;
  };

  assert.equal(await cmd(player, [85]), 0, 'koe_wait ends when the voice channel drains');
  assert.deepEqual(delayCalls, [[64, false]], '85 waits non-skippably');

  voiceState = 1;
  delayCalls.length = 0;
  assert.equal(await cmd(player, [99]), 1, 'koe_wait_key returns the skip result');
  assert.deepEqual(delayCalls, [[64, true]], '99 waits skippably');
});

test('pcm play/stop (cmd:43.1) composes with the syscom PCM mix level and retains the 100ms fade', async () => {
  const {player, calls} = makePlayer();
  assert.equal(await cmd(player, [63, 29], [90]), 0);
  assert.equal(player.audio.level('PCM'), 90);
  assert.equal(await cmd(player, [43, 0], ['pcm_hit.wav']), 0);
  assert.deepEqual(calls.effectStarts.at(-1), ['pcm', 'pcm_hit.wav']);
  assert.equal(await cmd(player, [43, 1]), 0);
  assert.deepEqual(calls.stops.at(-1), ['pcm', 100], '43.1 stop uses the native 100ms fade');
});

test('syscom capture_to_file (cmd:63.290) stores the stage PNG in the capture folder and captureBuffer', async () => {
  const {player} = makePlayer();
  const png = Uint8Array.from([5, 4, 3, 2]);
  const captures = [];
  player.display.capturePng = async (x, y, options) => {
    captures.push([x, y, options]);
    return png;
  };
  assert.equal(await cmd(player, [63, 286], [320, 180]), 0);
  assert.equal(await cmd(player, [63, 290], [-3, 2, 'Album/Test']), 0);
  assert.deepEqual(captures, [[-3, 2, {size: [320, 180]}]]);
  assert.equal(player.captureBuffer, png, '290 retains the generated capture buffer');
  assert.deepEqual((await player.saveStore.snapshot()).get('capture:album/test.png'), png);
  assert.equal(
    await cmd(player, [92, 12], ['ALBUM\\TEST.PNG']),
    1,
    'capture existence sees the stored PNG',
  );

  assert.equal(await cmd(player, [63, 287]), 0);
  assert.equal(player.captureBuffer, undefined);
  assert.equal(player.captureSize, undefined);
  const before = captures.length;
  assert.equal(await cmd(player, [63, 290], [0, 0, '../Outside']), 0);
  assert.equal(captures.length, before, 'traversal names never capture or store');
  assert.equal(await cmd(player, [92, 12], ['../Outside.png']), 0);
});

class FakeEditEl {
  constructor() {
    this.style = {};
    this.value = '';
    this.listeners = new Map();
    this.focusCalls = 0;
    this.removed = false;
    this.attrs = new Map();
  }
  setAttribute(name, value) {
    this.attrs.set(name, value);
  }
  addEventListener(name, fn) {
    this.listeners.set(name, fn);
  }
  remove() {
    this.removed = true;
  }
  focus() {
    this.focusCalls++;
  }
  setSelectionRange(a, b) {
    this.selection = [a, b];
  }
}

function installFakeDocument(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {createElement: () => new FakeEditEl()},
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
}

test('editbox clear-result op 7 (cmd:97.-1.*.7) routes through real display-ui state to clear Enter/Escape results', async (t) => {
  installFakeDocument(t);
  const {player} = makePlayer();
  const ui = {
    edits: new Map(),
    editLayer: {
      children: [],
      append(el) {
        this.children.push(el);
      },
    },
    stage: {focus() {}},
    message: {style: {fontFamily: 'Yu Gothic'}},
  };
  const editCalls = [];
  player.display.editBox = (idx, op, n, s) => {
    editCalls.push([idx, op]);
    return siglusEditBox(ui, idx, op, n, s);
  };
  player.display.clearEditBoxInputs = () => {
    for (const edit of ui.edits.values()) edit.result = '';
  };

  assert.equal(await cmd(player, [97, -1, 0, 0], [10.9, 20.8, 300.7, 40.6, 14.9]), 0);
  const entry = ui.edits.get(0);
  const edit = entry.input;
  assert.match(edit.style.cssText, /left:10px;top:20px;width:300px;height:40px;font-size:14px/);
  const keydown = edit.listeners.get('keydown');
  keydown({
    key: 'Enter',
    isComposing: false,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(await cmd(player, [97, -1, 0, 4]), 1, 'check_enter sees the Enter result');

  assert.equal(await cmd(player, [97, -1, 0, 7]), 0);
  assert.equal(entry.result, '', 'op 7 clears the latched Enter/Escape result');
  assert.equal(await cmd(player, [97, -1, 0, 4]), 0, 'check_enter clears after op 7');

  entry.result = 'Escape';
  assert.equal(await cmd(player, [97, -1, 0, 7]), 0);
  assert.equal(await cmd(player, [97, -1, 0, 5]), 0, 'check_escape clears after op 7');

  const before = editCalls.length;
  assert.equal(await cmd(player, [97, -1, 4, 7]), 0, 'out-of-range op 7 is a handled 0');
  assert.equal(editCalls.length, before, 'out-of-range slot never reaches display.editBox');
});

test('script flags (cmd:64.34 cmd:64.35 cmd:64.38 cmd:64.6) steer page history, autosave and skip gating', async () => {
  const {player} = makePlayer();
  const calls = {captureSave: [], waitAtPage: 0};
  player.pendingText = true;
  player.pageReadFlags = [];
  player.pageVoices = [];
  player.messageFaces = new Map();
  player.readFlags = new Map();
  player.readFlagsDirty = false;
  player.skip = false;
  player.skipAllowed = true;
  Object.defineProperty(player, 'skipUnread', {value: false, writable: true, configurable: true});
  player.readSkipEnabled = false;
  Object.defineProperty(player, 'skipping', {value: false, writable: true, configurable: true});
  player.historyOpen = false;
  player.syscomMenus = {SAVE: [true, true], LOAD: [true, true]};
  player.display.messageWindow = 0;
  player.display.finishMessageSlide = () => {};
  player.display.saveMessage = () => ({name: '', text: [{text: 'page line'}]});
  player.waitAtPage = async () => {
    calls.waitAtPage++;
  };
  player.tracePage = () => {};
  player.captureSave = (...args) => {
    calls.captureSave.push(args);
    return {version: 1, title: 'autosave'};
  };
  player.attachHistoryToSave = (base) => ({...base, attached: true});

  assert.equal(await cmd(player, [64, 34]), 0);
  assert.equal(player.scriptHistoryRecordingDisabled, true, '64.34 disables history recording');
  await player.pageInput(false);
  assert.equal(player.backlog.length, 0, 'disabled history does not append the pending page');
  assert.equal(calls.captureSave.length, 1, 'autosave capture still runs while history is off');

  player.pendingText = true;
  assert.equal(await cmd(player, [64, 35]), 0);
  assert.equal(player.scriptHistoryRecordingDisabled, false, '64.35 re-enables history recording');
  await player.pageInput(false);
  assert.equal(player.backlog.length, 1, 're-enabled history records the pending page');

  calls.captureSave.length = 0;
  player.pendingText = true;
  player.savePoint = undefined;
  assert.equal(await cmd(player, [64, 38]), 0);
  assert.equal(
    player.scriptAutoSavePointDisabled,
    true,
    '64.38 disables automatic page checkpoints',
  );
  await player.pageInput(false);
  assert.equal(calls.captureSave.length, 0, '64.38 suppresses the automatic captureSave');
  assert.equal(player.savePoint, undefined);

  player.pendingText = true;
  assert.equal(await cmd(player, [64, 39]), 0);
  assert.equal(player.scriptAutoSavePointDisabled, false);
  await player.pageInput(false);
  assert.equal(calls.captureSave.length, 1, '64.39 restores automatic page checkpoints');
  assert.deepEqual(player.savePoint, {version: 1, title: 'autosave', attached: true});

  // 64.6/64.7 gate Ctrl skip and the MWND-flow is_skipping readback (64.18).
  player.skip = true;
  player.readSkipEnabled = false;
  assert.equal(await cmd(player, [64, 6]), 0);
  assert.equal(player.skipAllowed, false);
  assert.equal(await cmd(player, [64, 84]), 1, 'ctrl_disable readback reflects 64.6');
  assert.equal(
    await cmd(player, [64, 18]),
    0,
    'physical skip is blocked when skipAllowed is false',
  );
  assert.equal(await cmd(player, [64, 7]), 0);
  assert.equal(player.skipAllowed, true);
  assert.equal(await cmd(player, [64, 84]), 0);
  assert.equal(await cmd(player, [64, 18]), 1, 'physical skip resumes after 64.7');
});

test('script cursor force-hide (cmd:64.14 cmd:64.15) refreshes the display stage cursor', async () => {
  const {player} = makePlayer();
  player.display.stage.style.cursor = 'url(cursor.cur), auto';
  assert.equal(await cmd(player, [64, 14]), 0);
  assert.equal(player.scriptMouseCursorForceHidden, true);
  assert.equal(player.display.stage.style.cursor, 'none', '64.14 forces the hidden cursor');
  assert.equal(await cmd(player, [64, 15]), 0);
  assert.equal(player.scriptMouseCursorForceHidden, false);
  assert.equal(player.display.stage.style.cursor, '', '64.15 restores the arrow cursor');
});

test('script speed override (cmd:64.25 cmd:64.27) composes with MWND reveal speed and 64.26 readback', async () => {
  const {player} = makePlayer();
  assert.equal(await cmd(player, [64, 25], [77]), 0);
  assert.equal(await cmd(player, [64, 26]), 77);
  assert.equal(siglusMessageRevealSpeed(player), 77, 'script override wins over playback defaults');
  assert.equal(await cmd(player, [64, 27]), 0);
  assert.equal(await cmd(player, [64, 26]), -1, '64.27 resets the override sentinel');
  assert.equal(
    siglusMessageRevealSpeed(player),
    player.playback.messageSpeed,
    'reset falls back to configured message speed',
  );
});

test('syscom joypad_mode_active (cmd:63.333) composes config, joypad sampling and script override', async () => {
  const {player} = makePlayer({'JOYPAD.ALLOW_JOYPAD_MODE': '0'});
  assert.equal(player.joypad.active, false);
  assert.equal(await cmd(player, [63, 333]), 0, 'inactive device reports no joypad mode');
  const buttons = Array.from({length: 17}, (_, index) => ({
    pressed: index === 0,
    value: index === 0 ? 1 : 0,
  }));
  player.joypad.sample({mapping: 'standard', buttons, axes: [0, 0, 0, 0]});
  assert.equal(player.joypad.active, true, 'pressing a standard button activates the joypad');
  assert.equal(await cmd(player, [63, 333]), 0, 'ALLOW_JOYPAD_MODE=0 blocks the active joypad');

  player.game.config.set('JOYPAD.ALLOW_JOYPAD_MODE', '1');
  assert.equal(await cmd(player, [63, 333]), 1);
  assert.equal(await cmd(player, [64, 98], [0]), 0);
  assert.equal(await cmd(player, [63, 333]), 0, 'script override 0 disables joypad mode');
  assert.equal(await cmd(player, [64, 99]), 0);
  assert.equal(await cmd(player, [63, 333]), 1, 'script override reset -1 defers to config');
  player.joypad.sample(undefined);
  assert.equal(player.joypad.active, false);
  assert.equal(await cmd(player, [63, 333]), 0, 'device activity gate still applies');
});

test('syscom MOV volume (cmd:63.265) reads back set/reset levels and refreshes playing movies', async () => {
  const {player, calls} = makePlayer();
  assert.equal(await cmd(player, [63, 265]), 120, 'MOV default level is 120');
  player.movies.playing = true;
  assert.equal(await cmd(player, [63, 263], [77]), 0);
  assert.equal(player.audio.level('MOV'), 77);
  assert.equal(calls.movieVolumes.length, 1, 'setting MOV level refreshes movie attenuation');
  assert.equal(await cmd(player, [63, 265]), 77);
  assert.equal(await cmd(player, [63, 264]), 0);
  assert.equal(player.audio.level('MOV'), 120, 'MOV reset restores the default mix level');
  assert.equal(await cmd(player, [63, 265]), 120);
  assert.equal(calls.movieVolumes.length, 2, 'reset also refreshes the playing movie');
});

test('syscom end_game (cmd:63.242) gates confirm, SE.004, end-slot write and dispose across subsystems', async () => {
  const {player, calls} = makePlayer({'END_SAVE.CNT': '1'});
  player.savePoint = {
    title: 'ending-point',
    message: {text: [{text: 'bye'}]},
    vm: {scene: 'main'},
  };
  let disposed = 0;
  player.dispose = async () => {
    disposed++;
  };
  player.writeSlot = async (slots, index, save) => {
    slots.set(index, save);
  };

  player.endGameConfirm = async () => false;
  assert.equal(await cmd(player, [63, 242], [1, 0, 1]), 0);
  assert.deepEqual(calls.systemSound, [], 'declined confirm skips SE.004');
  assert.equal(player.endSaves.size, 0, 'declined confirm skips the end-slot write');
  assert.equal(disposed, 0, 'declined confirm skips dispose');

  player.endGameConfirm = async () => true;
  assert.equal(await cmd(player, [63, 242], [1, 0, 1]), 0);
  assert.deepEqual(calls.systemSound, [4], 'accepted end_game plays SE.004');
  assert.equal(player.endSaves.get(0).title, 'ending-point');
  assert.equal(typeof player.endSaves.get(0).timestamp, 'number');
  assert.equal(disposed, 1, 'accepted end_game disposes the player');
});

test('syscom save timestamp getters (cmd:63.70 cmd:63.71 cmd:63.72 cmd:63.74 cmd:63.75) read real save-slot dates', async () => {
  const {player} = makePlayer();
  player.writeSlot = async (slots, index, save) => {
    slots.set(index, save);
  };
  const stamp = new Date(2023, 10, 21, 13, 47, 29, 321);
  player.savePoint = {
    title: 'normal',
    message: {text: [{text: 'normal message'}]},
    vm: {scene: 'main'},
  };
  assert.equal(await cmd(player, [63, 249], [2]), 1);
  player.saves.get(2).timestamp = stamp.getTime();

  assert.equal(await cmd(player, [63, 70], [2]), 2023, '63.70 returns the saved year');
  assert.equal(await cmd(player, [63, 71], [2]), 11, '63.71 returns the saved 1-based month');
  assert.equal(await cmd(player, [63, 72], [2]), 21, '63.72 returns the saved day of month');
  assert.equal(await cmd(player, [63, 74], [2]), 13, '63.74 returns the saved hour');
  assert.equal(await cmd(player, [63, 75], [2]), 47, '63.75 returns the saved minute');

  player.savePoint = {
    title: 'quick',
    message: {text: [{text: 'quick message'}]},
    vm: {scene: 'main'},
  };
  assert.equal(await cmd(player, [63, 18], [1]), 1);
  player.quickSaves.get(1).timestamp = stamp.getTime();
  assert.equal(await cmd(player, [63, 172], [1]), 11, 'quick month getter matches the same date');
  assert.equal(await cmd(player, [63, 175], [1]), 13, 'quick hour getter matches the same date');
});
