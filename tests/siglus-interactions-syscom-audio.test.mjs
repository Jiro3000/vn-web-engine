import assert from 'node:assert/strict';
import test from 'node:test';
import {MemoryStore} from '../dist/platform/store.js';
import {SiglusJoypad} from '../dist/engines/siglus/joypad.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {siglusEditBox} from '../dist/engines/siglus/display-ui.js';
import {siglusMessageRevealSpeed} from '../dist/engines/siglus/mwnd-flow.js';
import {siglusMovieAttenuation} from '../dist/engines/siglus/system-commands.js';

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

/**
 * Lane 3 slice 3 multi-subsystem interaction suite:
 *   cmd:63.87 cmd:64.11 cmd:39.3 cmd:63.17 cmd:63.41 cmd:63.34 cmd:63.84
 *   cmd:64.31 cmd:64.66 cmd:64.99 cmd:44.-1.*.14 cmd:63.236 cmd:63.49
 *   cmd:63.24 cmd:63.264 cmd:63.27 cmd:63.35 cmd:63.40 cmd:64.23 cmd:20.2
 *   cmd:63.102 cmd:63.104 cmd:63.105 cmd:63.180
 */

test('math.max (cmd:39.3) feeds syscom filter alpha (cmd:63.87) and filter readback (cmd:63.84) across math, syscom and display', async () => {
  const {player, calls} = makePlayer();
  const filterCalls = [];
  player.filterDefaults = [1, 2, 3, 77];
  player.filterColor = [1, 2, 3, 77];
  player.display.setMessageFilter = (color) => {
    filterCalls.push([...color]);
  };

  // math.max (39.3) resolves the alpha value from two signed int32 arguments.
  assert.equal(await cmd(player, [39, 3], [-7, 64]), 64, '39.3 max picks the larger int32');
  assert.equal(await cmd(player, [39, 3], [9, -2]), 9, '39.3 max keeps the first when larger');
  assert.equal(await cmd(player, [39, 3], [-10, -20]), -10, '39.3 max handles negative pairs');
  const alpha = await cmd(player, [39, 3], [-7, 64]);

  // The computed alpha drives the syscom filter setter (63.87) into display state.
  assert.equal(await cmd(player, [63, 87], [alpha]), 0);
  assert.deepEqual(player.filterColor, [1, 2, 3, 64]);
  assert.deepEqual(filterCalls.at(-1), [1, 2, 3, 64]);
  assert.equal(await cmd(player, [63, 93]), 64, 'filter alpha getter reads the 63.87 value');

  // Set R and read it back through 63.84 while alpha differs from R.
  assert.equal(await cmd(player, [63, 82], [123]), 0);
  assert.equal(await cmd(player, [63, 84]), 123, '63.84 filter red getter sees 63.82');
  assert.equal(await cmd(player, [63, 84]), 123, '63.84 does not alias filter alpha');

  // Clamp through 63.87 [0..255] and observe the display callback and persistence.
  const persisted = calls.persistOptions;
  assert.equal(await cmd(player, [63, 87], [999]), 0);
  assert.equal(player.filterColor[3], 255, '63.87 clamps high alpha to 255');
  assert.deepEqual(filterCalls.at(-1), [123, 2, 3, 255]);
  assert.equal(calls.persistOptions > persisted, true);

  // Reset alpha (63.90) restores filterDefaults; reset R (63.83) restores its default.
  assert.equal(await cmd(player, [63, 90]), 0);
  assert.equal(await cmd(player, [63, 93]), 77, '63.90 restores alpha default');
  assert.deepEqual(filterCalls.at(-1), [123, 2, 3, 77]);
  assert.equal(await cmd(player, [63, 83]), 0);
  assert.equal(await cmd(player, [63, 84]), 1, '63.83 restores filter red default');
});

test('syscom mix level matrix (cmd:63.41 cmd:63.34 cmd:63.24 cmd:63.27 cmd:63.264 cmd:63.40) drives audio levels and playing movie attenuation', async () => {
  const {player, calls} = makePlayer();
  player.audio.volume = (kind) => (kind === 'MOV' ? player.audio.level('MOV') / 255 : 1);
  player.movies.playing = true;

  // ALL volume setter 63.39 refreshes the playing movie, getter 63.41 reads it back.
  assert.equal(await cmd(player, [63, 41]), 255, '63.41 ALL default level');
  assert.equal(await cmd(player, [63, 39], [200]), 0);
  assert.equal(await cmd(player, [63, 41]), 200, '63.41 reads the 63.39 ALL level');
  assert.equal(calls.movieVolumes.length, 1);
  assert.equal(calls.movieVolumes.at(-1), siglusMovieAttenuation(player));
  assert.equal(await cmd(player, [63, 40]), 0);
  assert.equal(await cmd(player, [63, 41]), 255, '63.40 resets ALL to 255');
  assert.equal(calls.movieVolumes.length, 2, '63.40 reset also refreshes the movie');
  assert.equal(calls.movieVolumes.at(-1), siglusMovieAttenuation(player));

  // BGM level set/reset/get (21/24/25).
  assert.equal(await cmd(player, [63, 21], [77]), 0);
  assert.equal(await cmd(player, [63, 25]), 77);
  assert.equal(await cmd(player, [63, 24]), 0);
  assert.equal(await cmd(player, [63, 25]), 200, '63.24 restores the BGM default');

  // KOE level set/reset/get (26/27/28).
  assert.equal(await cmd(player, [63, 26], [88]), 0);
  assert.equal(await cmd(player, [63, 28]), 88);
  assert.equal(await cmd(player, [63, 27]), 0);
  assert.equal(await cmd(player, [63, 28]), 180, '63.27 restores the KOE default');

  // PCM level set/reset/get (29/30/31).
  assert.equal(await cmd(player, [63, 29], [91]), 0);
  assert.equal(await cmd(player, [63, 31]), 91);
  assert.equal(await cmd(player, [63, 30]), 0);
  assert.equal(await cmd(player, [63, 31]), 140);

  // SE level set/reset/get (32/33/34), distinct from KOE (180) and PCM (140).
  assert.equal(await cmd(player, [63, 32], [66]), 0);
  assert.equal(await cmd(player, [63, 34]), 66, '63.34 reads the SE mix slot');
  assert.equal(player.audio.level('KOE'), 180, '63.34 does not read KOE');
  assert.equal(await cmd(player, [63, 33]), 0);
  assert.equal(await cmd(player, [63, 34]), 160, '63.33 restores the SE default');

  // MOV level set/reset/get (263/264/265) refreshes the playing movie.
  assert.equal(await cmd(player, [63, 263], [77]), 0);
  assert.equal(await cmd(player, [63, 265]), 77);
  assert.equal(calls.movieVolumes.length, 3);
  assert.equal(await cmd(player, [63, 264]), 0);
  assert.equal(await cmd(player, [63, 265]), 120, '63.264 restores the MOV default');
  assert.equal(calls.movieVolumes.length, 4);
  assert.equal(calls.movieVolumes.at(-1), siglusMovieAttenuation(player));
});

test('syscom sound switches (cmd:63.35 cmd:63.102 cmd:63.104 cmd:63.105) gate BGM/PCM/SE channels and reset to defaults', async () => {
  const {player} = makePlayer();

  assert.equal(await cmd(player, [63, 42]), 1, 'BGM enabled default');
  assert.equal(await cmd(player, [63, 35], [0]), 0);
  assert.equal(await cmd(player, [63, 42]), 0, '63.35 disables BGM');
  assert.equal(player.audio.enabled('BGM'), false);
  assert.equal(await cmd(player, [63, 102]), 0);
  assert.equal(await cmd(player, [63, 42]), 1, '63.102 resets BGM to enabled');
  assert.equal(player.audio.enabled('BGM'), true);

  assert.equal(await cmd(player, [63, 44]), 1, 'PCM enabled default');
  assert.equal(await cmd(player, [63, 37], [0]), 0);
  assert.equal(await cmd(player, [63, 44]), 0, 'PCM switch setter disables PCM');
  assert.equal(await cmd(player, [63, 104]), 0);
  assert.equal(await cmd(player, [63, 44]), 1, '63.104 resets PCM to enabled');
  assert.equal(player.audio.enabled('PCM'), true);

  assert.equal(await cmd(player, [63, 45]), 1, 'SE enabled default');
  assert.equal(await cmd(player, [63, 38], [0]), 0);
  assert.equal(await cmd(player, [63, 45]), 0, 'SE switch setter disables SE');
  assert.equal(await cmd(player, [63, 105]), 0);
  assert.equal(await cmd(player, [63, 45]), 1, '63.105 resets SE to enabled');
  assert.equal(player.audio.enabled('SE'), true);
});

test('syscom global extra switch getter (cmd:63.17) composes Gameexe defaults, set/reset writes and message-frame watcher queue', async () => {
  const {player, calls} = makePlayer({
    'CONFIG.GLOBAL_EXTRA_SWITCH.002.ONOFF': '1',
    'CONFIG.GLOBAL_EXTRA_SWITCH.003.ONOFF': '0',
    'CONFIG.GLOBAL_EXTRA_SWITCH.004.ONOFF': '1',
  });
  player.game.pack.commandNames = ['$msg_btn_watch01', '$msg_btn_watch02'];

  assert.equal(await cmd(player, [63, 17], [2]), 1, '63.17 reads Gameexe default for slot 2');
  assert.equal(await cmd(player, [63, 17], [3]), 0, '63.17 reads Gameexe default for slot 3');
  assert.equal(await cmd(player, [63, 17], [4]), 0, '63.17 rejects out-of-range slot 4');
  assert.equal(await cmd(player, [63, 17], [-1]), 0, '63.17 rejects negative slots');

  const persisted = calls.persistOptions;
  assert.equal(await cmd(player, [63, 14], [2, 0]), 0);
  assert.equal(await cmd(player, [63, 17], [2]), 0, '63.14 set overrides the Gameexe default');
  assert.equal(player.globalExtraSwitches.get(2), false);
  assert.equal(calls.persistOptions > persisted, true);
  assert.deepEqual(
    [...player.pendingFrameWatchers],
    [{flag: 1010, slot: 2, command: '$msg_btn_watch01'}],
    'setting slot 2 queues its message-frame watcher when the script defines it',
  );

  assert.equal(await cmd(player, [63, 15], [2]), 0);
  assert.equal(player.globalExtraSwitches.has(2), false);
  assert.equal(await cmd(player, [63, 17], [2]), 1, '63.15 reset falls back to Gameexe');

  player.pendingFrameWatchers.clear();
  assert.equal(await cmd(player, [63, 14], [3, 1]), 0);
  assert.equal(await cmd(player, [63, 17], [3]), 1);
  assert.deepEqual(
    [...player.pendingFrameWatchers],
    [{flag: 1011, slot: 3, command: '$msg_btn_watch02'}],
  );

  // A slot whose watcher command is absent from the pack does not queue.
  player.game.pack.commandNames = ['$msg_btn_watch01'];
  player.pendingFrameWatchers.clear();
  assert.equal(await cmd(player, [63, 14], [3, 0]), 0);
  assert.equal(player.pendingFrameWatchers.size, 0, 'unknown watcher command stays unqueued');
});

test('script quake and pause flags (cmd:64.11 cmd:64.23 cmd:64.66) steer quake command execution and display scene pause', async () => {
  const {player} = makePlayer({
    'SHAKE.CNT': '1',
    'SHAKE.000': '(20, 10, 5)',
  });
  player.quakeStopped = false;
  const shakeCalls = [];
  const pauseCalls = [];
  player.display.startShakeSteps = (slot, steps) => {
    shakeCalls.push([slot, steps]);
    return 0;
  };
  player.display.setScenePaused = (paused) => {
    pauseCalls.push(Boolean(paused));
  };

  assert.equal(await cmd(player, [64, 23]), 0, '64.23 starts with quakeStopped false');
  assert.equal(await cmd(player, [64, 11], [1]), 0);
  assert.equal(player.quakeStopped, true);
  assert.equal(await cmd(player, [64, 23]), 1, '64.23 reads quakeStopped set by 64.11');

  // Command router 70.9 suppresses screen shake while script 64.11 is active.
  assert.equal(await cmd(player, [70, 9], [0]), 0);
  assert.equal(shakeCalls.length, 0, 'quakeStopped suppresses startShakeSteps');

  assert.equal(await cmd(player, [64, 11], [0]), 0);
  assert.equal(await cmd(player, [64, 23]), 0);
  assert.equal(await cmd(player, [70, 9], [0]), 0);
  assert.deepEqual(shakeCalls, [[-1, [[20, 10, 5]]]], 'cleared quake flag lets shake run');

  // Script 64.66 synchronizes timeStopped with display.setScenePaused and 64.67 reads it.
  assert.equal(await cmd(player, [64, 67]), 0);
  assert.equal(await cmd(player, [64, 66], [1]), 0);
  assert.equal(player.timeStopped, true);
  assert.equal(await cmd(player, [64, 67]), 1);
  assert.deepEqual(pauseCalls, [true]);
  assert.equal(await cmd(player, [64, 66], [0]), 0);
  assert.equal(player.timeStopped, false);
  assert.equal(await cmd(player, [64, 67]), 0);
  assert.deepEqual(pauseCalls, [true, false], '64.66 pauses and resumes the display');
});

test('script flag 30/31 (cmd:64.31) round-trips through real save controls capture', async () => {
  const {player} = makePlayer();
  // Complete the minimal host edges the real save-restore module reads.
  Object.assign(player, {
    objects: [new Map(), new Map()],
    noSaveObjectIds: new Set(),
    excallFlags: new Map(),
    namaeValues: new Map(),
    namaeIds: new Map(),
    messageButtonOffsets: new Map(),
    stageProperties: new Map(),
    currentCast: [],
    currentCastCostumes: [],
  });
  player.display.saveMessage = () => ({
    index: 0,
    frame: 0,
    open: false,
    hidden: false,
    name: '',
    text: [],
  });
  player.display.saveGans = () => [];
  player.display.saveMovieEffects = () => [];
  player.display.saveRectangleEffects = () => [];
  player.display.saveObjectMasks = () => [];
  player.audio.bgmCheckpoint = () => undefined;
  player.audio.pcmCheckpoint = () => [];

  assert.equal(await cmd(player, [64, 30]), 0);
  assert.equal(player.scriptFlag30, true, '64.30 arms the save-state-only flag');
  const armed = player.captureSave(false, false);
  assert.equal(armed.controls.scriptFlag30, true, 'captureSave serializes scriptFlag30');

  assert.equal(await cmd(player, [64, 31]), 0);
  assert.equal(player.scriptFlag30, false, '64.31 clears the save-state-only flag');
  const cleared = player.captureSave(false, false);
  assert.equal(
    cleared.controls.scriptFlag30,
    undefined,
    'cleared flag is omitted from save controls',
  );
});

test('syscom message_nowait (cmd:63.49) and script reveal override compose through MWND reveal speed', async () => {
  const {player} = makePlayer();

  assert.equal(await cmd(player, [63, 50]), 0, 'messageNowait default false');
  assert.equal(await cmd(player, [63, 49], [1]), 0);
  assert.equal(await cmd(player, [63, 50]), 1, '63.49 sets messageNowait');
  assert.equal(siglusMessageRevealSpeed(player), 0, 'nowait forces instant reveal speed');

  // Script speed override 64.25 takes precedence over messageNowait until reset.
  assert.equal(await cmd(player, [64, 25], [30]), 0);
  assert.equal(siglusMessageRevealSpeed(player), 30);
  assert.equal(await cmd(player, [64, 27]), 0);
  assert.equal(siglusMessageRevealSpeed(player), 0, 'nowait resumes after override reset');

  assert.equal(await cmd(player, [63, 49], [0]), 0);
  assert.equal(await cmd(player, [63, 50]), 0);
  assert.equal(
    siglusMessageRevealSpeed(player),
    player.playback.messageSpeed,
    'clearing 63.49 restores configured message speed',
  );
  assert.equal(await cmd(player, [63, 107]), 0);
  assert.equal(await cmd(player, [63, 50]), 1, '63.107 resets to playbackDefaults');
  assert.equal(siglusMessageRevealSpeed(player), 0);
});

test('syscom run_system_scene (cmd:63.236) resolves scene names and filters host parameters', async () => {
  const {player} = makePlayer();
  player.game.pack.sceneNames = ['main', 'SysConfig'];
  const callsSeen = [];
  player.runSystemScene = async (scene, entry, parameters) => {
    callsSeen.push([scene, entry, parameters]);
    return 99;
  };

  assert.equal(
    await cmd(player, [63, 236], ['sysconfig', 3, ['name', 7, true, null, {a: 1}, 'x']]),
    1,
    '63.236 resolves case-insensitively and reports success',
  );
  assert.deepEqual(callsSeen.at(-1), ['SysConfig', 3, ['name', 7, 'x']]);
  assert.equal(await cmd(player, [63, 236], ['MISSING', 0, []]), 0);
  assert.equal(callsSeen.length, 1, 'unknown scene never reaches runSystemScene');
  assert.equal(await cmd(player, [63, 236], ['SYSCONFIG', 0, 'not-an-array']), 1);
  assert.deepEqual(callsSeen.at(-1), ['SysConfig', 0, []]);
});

test('script joypad override reset (cmd:64.99) composes Gameexe joypad gating and readback (cmd:64.100)', async () => {
  const {player} = makePlayer({'JOYPAD.ALLOW_JOYPAD_MODE': '0'});
  const buttons = Array.from({length: 17}, (_, index) => ({
    pressed: index === 0,
    value: index === 0 ? 1 : 0,
  }));
  player.joypad.sample({mapping: 'standard', buttons, axes: [0, 0, 0, 0]});
  assert.equal(player.joypad.active, true);

  assert.equal(await cmd(player, [64, 98], [1]), 0);
  assert.equal(await cmd(player, [64, 100]), 1, '64.98 stores the override');
  assert.equal(await cmd(player, [63, 333]), 1, 'override enables joypad mode despite config 0');

  assert.equal(await cmd(player, [64, 99]), 0);
  assert.equal(await cmd(player, [64, 100]), -1, '64.99 resets the override sentinel');
  assert.equal(await cmd(player, [63, 333]), 0, 'config 0 blocks mode after 64.99');
  player.game.config.set('JOYPAD.ALLOW_JOYPAD_MODE', '1');
  assert.equal(await cmd(player, [63, 333]), 1, 'config 1 re-enables mode after 64.99');
});

test('mov.play_wait (cmd:20.2) runs non-skippably with syscom MOV volume and movie attenuation lifecycle', async () => {
  const {player, calls} = makePlayer();
  player.audio.volume = (kind) => (kind === 'MOV' ? player.audio.level('MOV') / 255 : 1);
  assert.equal(await cmd(player, [63, 263], [51]), 0);

  const delayCalls = [];
  player.movies.playing = true;
  player.delay = async (ms, skippable) => {
    delayCalls.push([ms, skippable]);
    player.movies.playing = false;
    return 0;
  };

  assert.equal(await cmd(player, [20, 2], ['op2.wmv']), 0);
  assert.deepEqual(delayCalls, [[40, false]], '20.2 play_wait is non-skippable');
  assert.equal(calls.moviePlays.at(-1).path, 'op2.wmv');
  assert.equal(calls.moviePlays.at(-1).attenuation, siglusMovieAttenuation(player));
  assert.equal(calls.movieClose >= 1, true, 'movie closed in finally');
  assert.equal('movie' in player.root.dataset, false, 'movie dataset cleaned in finally');
});

test('pcmch channel on/off/set (cmd:44.-1.*.14) composes channel level state with syscom PCM mix control', async () => {
  const {player} = makePlayer();
  const channelLevels = new Map([['pcm2', 0]]);
  const levelCalls = [];
  player.audio.setChannelLevel = (channel, level, fade) => {
    levelCalls.push([channel, level, fade]);
    channelLevels.set(channel, level);
  };
  player.audio.channelLevel = (channel) => channelLevels.get(channel) ?? 0;

  assert.equal(await cmd(player, [63, 29], [91]), 0);
  assert.equal(player.audio.level('PCM'), 91, 'syscom PCM mix level set before pcmch commands');

  assert.equal(await cmd(player, [44, -1, 2, 14], [50]), 0);
  assert.deepEqual(levelCalls.at(-1), ['pcm2', 255, 50], '44.-1.*.14 enables at 255 with fade');
  assert.equal(await cmd(player, [44, -1, 2, 12]), 255, 'pcmch level getter sees the enable');

  assert.equal(await cmd(player, [44, -1, 2, 15], [25]), 0);
  assert.deepEqual(levelCalls.at(-1), ['pcm2', 0, 25], 'opcode 15 mutes with positional fade');
  assert.equal(await cmd(player, [44, -1, 2, 12]), 0);

  assert.equal(await cmd(player, [44, -1, 2, 13], [123, 75]), 0);
  assert.deepEqual(levelCalls.at(-1), ['pcm2', 123, 75], 'opcode 13 sets level and fade');
  assert.equal(await cmd(player, [44, -1, 2, 12]), 123);
});

test('syscom save slot comment write (cmd:63.180) round-trips through real save slots and quick-slot 63.181', async () => {
  const {player} = makePlayer();
  player.savePoint = {
    title: 'normal-title',
    message: {text: [{text: 'normal message'}]},
    vm: {scene: 'main'},
  };
  assert.equal(await cmd(player, [63, 249], [2]), 1, 'normal save writes slot 2');
  assert.equal(await cmd(player, [63, 180], [2, 'normal-comment']), 0);
  assert.equal(player.saves.get(2).comment, 'normal-comment');
  assert.equal(await cmd(player, [63, 131], [2]), 'normal-comment');
  assert.equal(player.saves.get(2).title, 'normal-title', '63.180 preserves slot metadata');
  assert.equal(player.saves.get(2).message.text[0].text, 'normal message');

  player.savePoint = {
    title: 'quick-title',
    message: {text: [{text: 'quick message'}]},
    vm: {scene: 'main'},
  };
  assert.equal(await cmd(player, [63, 18], [1]), 1, 'quick save writes quick slot 1');
  assert.equal(await cmd(player, [63, 181], [1, 'quick-comment']), 0);
  assert.equal(player.quickSaves.get(1).comment, 'quick-comment');
  assert.equal(await cmd(player, [63, 132], [1]), 'quick-comment');
  assert.equal(await cmd(player, [63, 131], [1]), '', 'quick comment does not alias normal slot');
});

/**
 * Lane 3 slice 4 multi-subsystem interaction suite:
 *   cmd:63.36 cmd:63.37 cmd:63.38 cmd:63.60 cmd:63.266 cmd:63.267
 *   cmd:63.47 cmd:63.107 cmd:63.90 cmd:63.283 cmd:63.182 cmd:63.286 cmd:63.287
 *   cmd:63.8 cmd:64.17 cmd:92.6
 *   cmd:42.2 cmd:42.12 cmd:42.7 cmd:42.8 cmd:42.13 cmd:154
 *   cmd:44.-1.*.4 cmd:44.-1.*.8
 */

test('syscom channel switches (cmd:63.36 cmd:63.37 cmd:63.38 cmd:63.60 cmd:63.266 cmd:63.267) gate KOE/PCM/SE/ALL/MOV and restore MOV defaults', async () => {
  const {player} = makePlayer();

  assert.equal(await cmd(player, [63, 43]), 1, 'KOE enabled default');
  assert.equal(await cmd(player, [63, 36], [0]), 0);
  assert.equal(player.audio.enabled('KOE'), false, '63.36 disables KOE');
  assert.equal(await cmd(player, [63, 43]), 0, '63.43 reads KOE disabled');
  assert.equal(player.audio.enabled('BGM'), true, '63.36 leaves BGM enabled');

  assert.equal(await cmd(player, [63, 37], [0]), 0);
  assert.equal(player.audio.enabled('PCM'), false, '63.37 disables PCM');
  assert.equal(await cmd(player, [63, 44]), 0, '63.44 reads PCM disabled');

  assert.equal(await cmd(player, [63, 38], [0]), 0);
  assert.equal(player.audio.enabled('SE'), false, '63.38 disables SE');
  assert.equal(await cmd(player, [63, 45]), 0, '63.45 reads SE disabled');

  assert.equal(await cmd(player, [63, 60], [0]), 0);
  assert.equal(player.audio.enabled('ALL'), false, '63.60 disables ALL');
  assert.equal(await cmd(player, [63, 61]), 0, '63.61 reads ALL disabled');
  assert.equal(player.audio.enabled('KOE'), false, 'ALL switch leaves per-kind bytes alone');

  assert.equal(await cmd(player, [63, 266], [0]), 0);
  assert.equal(player.audio.enabled('MOV'), false, '63.266 disables MOV');
  assert.equal(await cmd(player, [63, 268]), 0, '63.268 reads MOV disabled');
  assert.equal(await cmd(player, [63, 267]), 0);
  assert.equal(player.audio.enabled('MOV'), true, '63.267 resets MOV to enabled default');
  assert.equal(await cmd(player, [63, 268]), 1, '63.268 reads MOV re-enabled');
});

test('syscom message speed reset (cmd:63.47) and nowait reset (cmd:63.107) restore playback defaults across MWND reveal and option persistence', async () => {
  const {player, calls} = makePlayer();
  assert.equal(player.playbackDefaults.messageSpeed, 33);
  assert.equal(player.playbackDefaults.messageNowait, true);

  assert.equal(await cmd(player, [63, 46], [200]), 0);
  assert.equal(await cmd(player, [63, 48]), 100, '63.46 clamps to playbackLimits.messageSpeed');
  assert.equal(siglusMessageRevealSpeed(player), 100);

  player.playbackDefaults.messageSpeed = 80;
  const persisted = calls.persistOptions;
  assert.equal(await cmd(player, [63, 47]), 0);
  assert.equal(await cmd(player, [63, 48]), 80, '63.47 copies playbackDefaults.messageSpeed');
  assert.equal(siglusMessageRevealSpeed(player), 80, '63.47 reaches MWND reveal speed');
  assert.equal(calls.persistOptions > persisted, true, '63.47 persists the restored option');

  player.playbackDefaults.messageSpeed = 150;
  assert.equal(await cmd(player, [63, 47]), 0);
  assert.equal(await cmd(player, [63, 48]), 150, '63.47 is a raw default copy');

  assert.equal(await cmd(player, [63, 50]), 0, 'messageNowait starts false');
  assert.equal(await cmd(player, [63, 49], [0]), 0);
  assert.equal(await cmd(player, [63, 107]), 0);
  assert.equal(await cmd(player, [63, 50]), 1, '63.107 restores playbackDefaults.messageNowait');
  assert.equal(siglusMessageRevealSpeed(player), 0, 'restored nowait forces instant reveal');

  player.playbackDefaults.messageNowait = false;
  assert.equal(await cmd(player, [63, 49], [1]), 0);
  assert.equal(await cmd(player, [63, 50]), 1);
  assert.equal(await cmd(player, [63, 107]), 0);
  assert.equal(await cmd(player, [63, 50]), 0, '63.107 follows the current defaultValue');
  assert.equal(siglusMessageRevealSpeed(player), player.playback.messageSpeed);
});

test('syscom filter alpha reset (cmd:63.90) and font name (cmd:63.283) propagate through display callbacks and persisted options', async () => {
  const {player, calls} = makePlayer();
  player.filterDefaults = [1, 2, 3, 77];
  player.filterColor = [1, 2, 3, 77];
  const filterCalls = [];
  player.display.setMessageFilter = (color) => filterCalls.push([...color]);

  assert.equal(await cmd(player, [63, 87], [42]), 0);
  assert.deepEqual(player.filterColor, [1, 2, 3, 42]);
  assert.deepEqual(filterCalls.at(-1), [1, 2, 3, 42]);
  assert.equal(await cmd(player, [63, 93]), 42);

  const persistedFilter = calls.persistOptions;
  assert.equal(await cmd(player, [63, 90]), 0);
  assert.equal(await cmd(player, [63, 93]), 77, '63.90 restores filterDefaults alpha');
  assert.deepEqual(player.filterColor, [1, 2, 3, 77]);
  assert.deepEqual(filterCalls.at(-1), [1, 2, 3, 77]);
  assert.equal(calls.persistOptions > persistedFilter, true);

  const fontCalls = [];
  player.display.fontChoices = [{name: 'Yu Gothic'}, {name: 'Serif'}];
  player.display.setMessageFont = (name, bold, shadow) => fontCalls.push([name, bold, shadow]);
  const persistedFont = calls.persistOptions;
  assert.equal(await cmd(player, [63, 283], ['Yu Gothic']), 0);
  assert.equal(player.messageFont.name, 'Yu Gothic');
  assert.deepEqual(fontCalls.at(-1), ['Yu Gothic', false, 0], '63.283 applies the font');
  assert.equal(await cmd(player, [63, 284]), 'Yu Gothic');
  assert.equal(await cmd(player, [63, 285], ['Yu Gothic']), 1, '63.285 finds the registered font');
  assert.equal(await cmd(player, [63, 285], ['yu gothic']), 0, '63.285 search is exact');
  assert.equal(calls.persistOptions > persistedFont, true);

  assert.equal(await cmd(player, [63, 326]), 0);
  assert.equal(await cmd(player, [63, 284]), 'Default', '63.326 restores default font name');
  assert.deepEqual(fontCalls.at(-1), ['Default', false, 0]);
});

test('syscom custom-values writer (cmd:63.182) round-trips save slots through the VM intlist reader and writer (63.183)', async () => {
  const {player} = makePlayer();
  player.saves.set(2, {title: 'slot-two', customValues: [1, 2, 3]});
  const writes = [];
  player.writeSlot = async (slots, index, save) => {
    slots.set(index, save);
    writes.push([slots, index, save]);
  };
  const listData = [10, 20, 30];
  const readCalls = [];
  player.vm.readIntList = (ref, ofs, cnt) => {
    readCalls.push([ref, ofs, cnt]);
    return listData.slice(ofs, ofs + cnt);
  };
  const intWrites = [];
  player.vm.writeIntList = (ref, ofs, values) => {
    intWrites.push([ref, ofs, values]);
  };

  assert.equal(await cmd(player, [63, 182], [2, ['intlist'], 0, 2]), 0);
  assert.equal(readCalls.length, 1);
  assert.equal(readCalls[0][1], 0, '63.182 passes the raw offset');
  assert.equal(readCalls[0][2], 2, '63.182 passes the clamped count');
  assert.deepEqual(
    player.saves.get(2).customValues,
    [10, 20, 3],
    '63.182 overwrites the prefix and keeps the tail',
  );
  assert.equal(player.saves.get(2).title, 'slot-two', '63.182 preserves slot metadata');
  assert.equal(writes.length, 1, '63.182 writes through the real slot writer');

  assert.equal(await cmd(player, [63, 183], [2, ['folder'], 1, 2]), 0);
  assert.deepEqual(
    intWrites,
    [[['folder'], 1, [10, 20]]],
    '63.183 reads the values written by 63.182 through the VM list',
  );
});

test('syscom capture sizing (cmd:63.286) and reset (cmd:63.287) compose with capture_to_file storage and existence checks', async () => {
  const {player} = makePlayer();
  const png = Uint8Array.from([9, 8, 7, 6]);
  const captures = [];
  player.display.capturePng = async (x, y, options) => {
    captures.push([x, y, options]);
    return png;
  };

  assert.equal(await cmd(player, [63, 286], [0, 100]), 0);
  assert.equal(player.captureSize, undefined, '63.286 rejects zero width');
  assert.equal(await cmd(player, [63, 286], [-10, 20]), 0);
  assert.equal(player.captureSize, undefined, '63.286 rejects negative height');
  assert.equal(await cmd(player, [63, 286], [5000, 5000]), 0);
  assert.equal(player.captureSize, undefined, '63.286 rejects >16M pixel targets');

  assert.equal(await cmd(player, [63, 286], [640, 360]), 0);
  assert.deepEqual(player.captureSize, [640, 360]);
  assert.equal(await cmd(player, [63, 290], [-3, 2, 'Album/Test']), 0);
  assert.deepEqual(
    captures.at(-1),
    [-3, 2, {size: [640, 360]}],
    '63.286 size feeds 63.290 capture options',
  );
  assert.equal(player.captureBuffer, png);
  assert.equal(
    await cmd(player, [92, 12], ['ALBUM\\TEST.PNG']),
    1,
    'capture exists in capture store',
  );

  assert.equal(await cmd(player, [63, 287]), 0);
  assert.equal(player.captureSize, undefined, '63.287 clears captureSize');
  assert.equal(player.captureBuffer, undefined, '63.287 clears captureBuffer');

  assert.equal(await cmd(player, [63, 290], [0, 0, 'Album/Test']), 0);
  assert.deepEqual(captures.at(-1), [0, 0, undefined], '63.287 cleared the target size');
  assert.equal(player.captureBuffer, png, '63.290 repopulates captureBuffer');
});

test('syscom NO_MWND_ANIME option (cmd:63.8) feeds system option reset (63.109) and readback (63.81) over Gameexe defaults', async () => {
  const {player} = makePlayer({'CONFIG.NO_MWND_ANIME.ONOFF': '1'});
  assert.equal(await cmd(player, [63, 81]), 1, 'Gameexe default enables NO_MWND_ANIME');

  assert.equal(await cmd(player, [63, 8], [0]), 0);
  assert.equal(player.options.get('NO_MWND_ANIME_ONOFF'), false, '63.8 stores the set flag');
  assert.equal(await cmd(player, [63, 81]), 0, '63.81 reads the value stored by 63.8');

  assert.equal(await cmd(player, [63, 109]), 0);
  assert.equal(player.options.has('NO_MWND_ANIME_ONOFF'), false, '63.109 clears the override');
  assert.equal(await cmd(player, [63, 81]), 1, '63.109 falls back to the Gameexe default');

  assert.equal(await cmd(player, [63, 8], [7]), 0);
  assert.equal(await cmd(player, [63, 81]), 1, '63.8 setne maps nonzero args to true');
});

test('system file existence (cmd:92.6) normalizes separators and case across game files and capture store namespaces', async () => {
  const {player} = makePlayer();
  player.game.files = new Map([
    ['album/mixed.sub/test.png', {}],
    ['wav/se.wav', {}],
  ]);
  assert.equal(
    await cmd(player, [92, 6], ['ALBUM\\MIXED.SUB/TEST.PNG']),
    1,
    '92.6 normalizes backslashes and case',
  );
  assert.equal(
    await cmd(player, [92, 6], ['wav//se.wav']),
    1,
    '92.6 collapses repeated separators',
  );
  assert.equal(await cmd(player, [92, 6], ['wav\\missing.wav']), 0, '92.6 reports missing files');
  assert.equal(
    await cmd(player, [92, 6], ['Album/Mixed.Sub/Test.PNG']),
    1,
    '92.6 is case-insensitive',
  );

  player.display.capturePng = async () => Uint8Array.from([1]);
  assert.equal(await cmd(player, [63, 286], [320, 180]), 0);
  assert.equal(await cmd(player, [63, 290], [0, 0, 'Album/Test']), 0);
  assert.equal(
    await cmd(player, [92, 12], ['ALBUM\\TEST.PNG']),
    1,
    'capture store sees 63.290 output',
  );
  assert.equal(
    await cmd(player, [92, 6], ['Album/Test.png']),
    0,
    '92.6 checks game files, not the capture store',
  );
});

test('script messageHidden getter (cmd:64.17) round-trips script setter and syscom user hide across display visibility', async () => {
  const {player, calls} = makePlayer();
  const shown = [];
  player.display.setMessageDisplayed = (value) => {
    shown.push(Boolean(value));
    calls.messageDisplayed.push(Boolean(value));
  };
  assert.equal(await cmd(player, [64, 17]), 0, '64.17 initially false');

  assert.equal(await cmd(player, [64, 8], [1]), 0);
  assert.equal(player.messageHidden, true);
  assert.equal(await cmd(player, [64, 17]), 1, '64.17 reads messageHidden set by 64.8');
  assert.equal(shown.at(-1), false, '64.8 hides the message display');

  assert.equal(await cmd(player, [63, 221], [1]), 0);
  assert.equal(player.userMessageHidden, true);
  assert.equal(await cmd(player, [64, 8], [0]), 0);
  assert.equal(player.messageHidden, false);
  assert.equal(await cmd(player, [64, 17]), 0, '64.17 tracks the script flag after 64.8 clear');
  assert.equal(shown.at(-1), false, 'syscom 63.221 keeps the display hidden');

  assert.equal(await cmd(player, [64, 8], [1]), 0);
  assert.equal(await cmd(player, [64, 17]), 1, '64.17 still reads true while user hide is set');
  assert.equal(await cmd(player, [63, 221], [0]), 0);
  assert.equal(await cmd(player, [64, 17]), 1);
  assert.equal(shown.at(-1), false, '64.8 messageHidden blocks visibility after 63.221 clears');

  assert.equal(await cmd(player, [64, 8], [0]), 0);
  assert.equal(await cmd(player, [64, 17]), 0);
  assert.equal(shown.at(-1), true, 'clearing both flags restores display');
});

test('bgm play (cmd:42.2) and resume (cmd:42.12) waits compose with fade args, listened-track persistence and syscom BGM mix', async () => {
  const {player} = makePlayer();
  const ops = [];
  const delayCalls = [];
  const trackStates = new Map();
  player.bgmListened = new Set();
  player.game.config.set('BGM.000', '"Theme", "theme", 48000, 480000, 96000');
  Object.assign(player.audio, {
    hasBgmTrack: (name) => ['theme', 'rain'].includes(String(name).toLowerCase()),
    isLoopingBgm: () => false,
    bgmName: () => 'theme',
    bgmStart: (...args) => ops.push(['bgmStart', ...args]),
    resumeBgm: (...args) => ops.push(['resumeBgm', ...args]),
    channelState: (channel) => trackStates.get(channel) ?? 0,
    channelRemainingMs: () => 75,
    isPending: () => false,
  });
  player.delay = async (ms, skippable) => {
    delayCalls.push([ms, skippable]);
    trackStates.set('bgm', 0);
    return 0;
  };

  assert.equal(await cmd(player, [63, 21], [77]), 0);
  assert.equal(player.audio.level('BGM'), 77, 'syscom 63.21 sets the BGM mix level');

  trackStates.set('bgm', 1);
  assert.equal(await cmd(player, [42, 2], ['theme', 250, 500]), 0);
  assert.deepEqual(
    ops.at(-1),
    ['bgmStart', 'theme', false, 250, 500],
    '42.2 forwards fade-in/fade-out without loop',
  );
  assert.deepEqual(delayCalls, [[75, false]], '42.2 waits non-skippably for the bgm channel');
  assert.equal(player.bgmListened.has('theme'), true, '42.2 records the listened track');

  const saved = JSON.parse(globalThis.localStorage.getItem(player.game.saveKey + ':bgmtable'));
  assert.deepEqual(saved, ['theme'], 'listened track persisted to game storage');

  delayCalls.length = 0;
  trackStates.set('bgm', 1);
  assert.equal(await cmd(player, [42, 12], [120]), 0);
  assert.deepEqual(ops.at(-1), ['resumeBgm', 120], '42.12 forwards the positional fade');
  assert.deepEqual(delayCalls, [[75, false]], '42.12 waits non-skippably on the bgm channel');

  ops.length = 0;
  assert.equal(await cmd(player, [42, 12], []), 0);
  assert.deepEqual(ops.at(-1), ['resumeBgm', 0], '42.12 defaults the fade to 0');
});

test('bgm channel volume (cmd:42.7 cmd:42.8), position (cmd:42.13) and koe voice mute (cmd:154) drive shared mixer channel state', async () => {
  const {player} = makePlayer();
  const ops = [];
  const levels = new Map([
    ['bgm', 100],
    ['voice', 200],
  ]);
  Object.assign(player.audio, {
    setChannelLevel: (channel, level, fade) => {
      ops.push(['setChannelLevel', channel, level, fade]);
      levels.set(channel, level);
    },
    channelLevel: (channel) => levels.get(channel) ?? 0,
    bgmPlayPosition: () => 4321,
    channelState: () => 0,
  });

  assert.equal(await cmd(player, [63, 21], [77]), 0);
  assert.equal(player.audio.level('BGM'), 77);

  assert.equal(await cmd(player, [42, 7], [500]), 0);
  assert.deepEqual(
    ops.at(-1),
    ['setChannelLevel', 'bgm', 255, 500],
    '42.7 enables bgm at 255 with fade',
  );
  assert.equal(await cmd(player, [42, 9]), 255, '42.9 reads back the enabled bgm channel');

  assert.equal(await cmd(player, [42, 8], [250]), 0);
  assert.deepEqual(ops.at(-1), ['setChannelLevel', 'bgm', 0, 250], '42.8 mutes bgm at 0 with fade');
  assert.equal(await cmd(player, [42, 9]), 0, '42.9 reads back the muted bgm channel');

  assert.equal(await cmd(player, [42, 7], [], [0]), 0);
  assert.deepEqual(ops.at(-1), ['setChannelLevel', 'bgm', 255, 0], '42.7 named-only fade is 0');
  assert.equal(await cmd(player, [42, 8], [], [0]), 0);
  assert.deepEqual(ops.at(-1), ['setChannelLevel', 'bgm', 0, 0], '42.8 named-only fade is 0');

  assert.equal(
    await cmd(player, [42, 13]),
    4321,
    '42.13 returns bgmPlayPosition, not channel level',
  );

  // cmd:154 mutes the voice channel shared with koe_set_volume 152/153 and readback 155.
  levels.set('voice', 200);
  assert.equal(
    await player.command({path: [154], args: [80], named: [], scene: 'main', line: 1}),
    0,
  );
  assert.deepEqual(ops.at(-1), ['setChannelLevel', 'voice', 0, 80], '154 mutes the voice channel');
  assert.equal(await cmd(player, [155]), 0, '155 reads the voice channel muted by 154');
  assert.equal(await cmd(player, [152], [180, 25]), 0);
  assert.deepEqual(ops.at(-1), ['setChannelLevel', 'voice', 180, 25]);
  assert.equal(await cmd(player, [155]), 180);
  assert.equal(await cmd(player, [153], [0]), 0);
  assert.deepEqual(ops.at(-1), ['setChannelLevel', 'voice', 255, 0]);
  assert.equal(await cmd(player, [155]), 255);
});

test('pcmch channel state (cmd:44.-1.*.4) and fade wait (cmd:44.-1.*.8) compose pcm channel state with syscom PCM mix and delay scheduling', async () => {
  const {player} = makePlayer();
  const delayCalls = [];
  const fadeChannels = [];
  const channelStates = new Map([['pcm2', 1]]);
  const channelLevels = new Map([['pcm2', 77]]);
  Object.assign(player.audio, {
    channelState: (channel) => channelStates.get(channel) ?? 0,
    channelLevel: (channel) => channelLevels.get(channel) ?? 0,
    fadeRemaining: (channel) => {
      fadeChannels.push(channel);
      return 90;
    },
  });
  player.delay = async (ms, skippable) => {
    delayCalls.push([ms, skippable]);
    return 0;
  };

  assert.equal(await cmd(player, [63, 29], [91]), 0);
  assert.equal(player.audio.level('PCM'), 91, 'syscom 63.29 sets the PCM mix level');

  assert.equal(
    await cmd(player, [44, -1, 2, 4]),
    1,
    '44.-1.*.4 returns the pcm channel play state, not its level',
  );
  assert.equal(channelLevels.get('pcm2'), 77, 'channel level stays distinct from play state');
  assert.equal(await cmd(player, [44, -1, 2, 12]), 77, 'pcmch 12 reads the same channel level');

  assert.equal(await cmd(player, [44, -1, 2, 8]), 0);
  assert.deepEqual(
    fadeChannels,
    ['pcm2'],
    '44.-1.*.8 queries fadeRemaining for the indexed pcm channel',
  );
  assert.deepEqual(delayCalls, [[90, false]], '44.-1.*.8 waits on the fade non-skippably');

  delayCalls.length = 0;
  assert.equal(await cmd(player, [44, -1, 2, 7]), 0);
  assert.deepEqual(delayCalls, [[90, true]], 'pcmch 7 is the skippable fade wait counterpart');
});
