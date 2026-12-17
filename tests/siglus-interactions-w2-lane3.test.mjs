// Wave 2 Lane 3 slice 1: multi-subsystem stateful interaction tests for
// SiglusEngine audio-dispatch (bgm/pcm/pcmch/pcmevent/bgmtable/koe/exkoe) and
// object-properties (Z/S/gallery bit views and EXCALL.f flags).
import assert from 'node:assert/strict';
import test from 'node:test';
import {MemoryStore} from '../dist/platform/store.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {SiglusJoypad} from '../dist/engines/siglus/joypad.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';

const storage = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  },
});

let playerCounter = 0;

function frontObject(overrides = {}) {
  return {
    ...emptyDrawObject(),
    type: 2,
    name: 'sprite_a',
    visible: true,
    children: new Map([[0, {...emptyDrawObject(), visible: true}]]),
    ...overrides,
  };
}

function makePlayer(configOverrides = {}) {
  const config = new Map([
    ['SCREEN_SIZE', '1920, 1080'],
    ['OBJECT.CNT', '64'],
    ['MWND.CNT', '2'],
    ['MWND.000.WAKU_NO', '0'],
    ['MWND.000.WINDOW_POS', '10, 20'],
    ['MWND.000.WINDOW_SIZE', '800, 200'],
    ['MWND.000.MOJI_CNT', '40, 5'],
    ['MWND.000.CLOSE_ANIME_TIME', '111'],
    ['MWND.000.CLOSE_ANIME_TYPE', '2'],
    ['MWND.000.OPEN_ANIME_TIME', '222'],
    ['MWND.000.OPEN_ANIME_TYPE', '3'],
    ['MWND.ORDER', '200'],
    ['SAVE.CNT', '10'],
    ['QUICK_SAVE.CNT', '5'],
    ['END_SAVE.CNT', '2'],
    ['SE.000', '"se0.wav"'],
    ['SE.001', '"se1.wav"'],
    ['SE.012', '"chime"'],
    ['BGM.000', '"Theme", "theme", 48000, 480000, 96000'],
    ['BGM.001', '"Rain", "rain", 48000, 480000, 96000'],
    ['BGM.002', '"Second", "second", 48000, 480000, 96000'],
    ['GLOBAL_FLAG.CNT', '4'],
    ['FLAG.CNT', '4'],
    ['CONFIG.NO_WIPE_ANIME.ONOFF', '0'],
    ['CONFIG.NO_MWND_ANIME.ONOFF', '0'],
    ['CONFIG.KOE_DONT_STOP.ONOFF', '0'],
    ...Object.entries(configOverrides),
  ]);
  const calls = {
    bgmStart: [],
    bgmLevel: [],
    bgmPause: [],
    bgmStop: [],
    readyBgm: [],
    voiceDuck: [],
    chrkoeEnabled: [],
    chrkoeLevel: [],
    color: [],
    textSize: [],
    wipeShow: [],
    closeMessage: 0,
    pageInput: [],
    maskOffsets: [],
    buttonOffsets: [],
    screenEffects: [],
    ranged: [],
    pcmStart: [],
    stops: [],
    effectStarts: [],
    effects: [],
    effectDurations: [],
    pcm: [],
    pausePcm: [],
    resumePcm: [],
    fadeQueries: [],
    voiceStart: [],
    voiceCalls: [],
    waitForEnd: [],
    mixOps: [],
    messageDisplayed: [],
  };
  const levels = new Map([
    ['bgm', 200],
    ['voice', 180],
    ['se', 160],
    ['pcm', 140],
  ]);
  const chrEnabled = new Map();
  const chrLevel = new Map();
  const buttonProps = new Map();
  let bgmName = '';
  let bgmPlaying = false;
  let voicePlaying = false;
  const bgmTracks = new Set(['theme', 'rain', 'second', 'track_a', 'track_b']);
  const loops = new Map();
  const channelStates = new Map();
  const channelRemaining = new Map();
  const fadeRemainings = new Map();
  const pcmSources = new Map();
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
  const display = {
    messageWindow: 0,
    config,
    width: 1920,
    height: 1080,
    stage: {style: {}},
    sceneCovered: false,
    presenterNow: () => 1000,
    virtualKeyState: () => 0,
    clearKeyInput() {},
    sampleKeyInput() {},
    sampleInput() {},
    clearInput() {},
    setMessageTextColor(c) {
      calls.color.push(c);
    },
    setTextSize(s) {
      calls.textSize.push(s);
    },
    clearText() {},
    prepareOpenAnimation() {},
    finishMessageSlide() {},
    openMessage() {},
    async openMessageWithAnimation() {},
    closeMessage() {
      calls.closeMessage++;
    },
    async closeMessageWithAnimation() {
      calls.closeMessage++;
    },
    clearFace() {},
    face() {},
    name() {},
    append() {},
    appendRun() {},
    newline() {},
    setScreenEffect(s) {
      calls.screenEffects.push(s);
    },
    setScreenEffects(effects) {
      calls.screenEffects.push(...(effects ?? []));
    },
    setRangedEffects(effects) {
      calls.ranged.push(effects);
    },
    refreshRangedEffects() {},
    buttonState: () => -1,
    messageButtonCount: () => 3,
    messageButtonPointerState: () => 0,
    messageButtonPositionEventActive: () => 0,
    endMessageButtonPositionEvent() {},
    setMessageButtonProperty(win, btn, p, value) {
      const key = `${win}.${btn}.${p}`;
      if (value !== undefined) buttonProps.set(key, value);
      return buttonProps.get(key) ?? 0;
    },
    offsetMessageButton(w, b, axis, val, timing, kind) {
      calls.buttonOffsets.push([w, b, axis, val, timing, kind]);
    },
    syncObjectButtonGroups() {},
    setObjectMaskOffset(slot, axis, value) {
      calls.maskOffsets.push([slot, axis, value]);
      return 0;
    },
    getObjectMaskOffset: () => 0,
    setObjectMaskEvent() {},
    saveObjectMasks: () => [],
    async restoreObjectMasks() {},
    async setObjectMask() {},
    async objectGraphic(name, pat = 0) {
      return {name, width: 640, height: 480, pattern: pat, centerX: 320, centerY: 240};
    },
    async graphic(name) {
      return {name, width: 640, height: 480, centerX: 320, centerY: 240, cutCount: 1};
    },
    async graphicCutCount() {
      return 4;
    },
    async numberGraphic(name) {
      return {name, width: 32, height: 32};
    },
    async numberedLooseGraphic() {
      return null;
    },
    async openMovie(name, loop) {
      return {name, loop: Boolean(loop), width: 1920, height: 1080, play() {}, close() {}};
    },
    preloadMovie() {},
    clearPreloadedMovie() {},
    finishWipe: () => false,
    endEffect() {},
    endLayerEffects() {},
    fadeStageEffects() {},
    retireStageEffects() {},
    hasStageEffectChanges: () => false,
    stageGan() {},
    stageMovieEffect() {},
    stageRectangleEffect() {},
    startQuake() {},
    startZoomQuake() {},
    startShakeSteps() {},
    shake() {},
    endShake() {},
    quakeCheck: () => 0,
    quakeRemainingMs: () => 0,
    dizzy() {},
    sepia() {},
    throb() {},
    saveQuakes: () => undefined,
    clearQuakes() {},
    clearExcallQuakes() {},
    restoreQuakes() {},
    async loadStageEffects() {},
    async setBackground() {},
    async show(objs, duration, _choose, spec, speedMode) {
      calls.wipeShow.push({
        count: objs?.length ?? objs?.size ?? 0,
        duration,
        spec,
        speedMode,
        objs,
      });
    },
    async showCast() {},
    async showSystemObjects(objs, _choose, _a, duration, speedMode) {
      calls.wipeShow.push({system: true, count: objs?.length ?? 0, duration, speedMode, objs});
    },
    clearSystemObjects() {},
    clearSystemFrontObjects() {},
    async showMessageObjects() {},
    async showMessageFaces() {},
    refreshObjects() {},
    updateStageObjectPositions() {},
    updateSystemObjectPositions() {},
    showHistory() {},
    setScenePaused() {},
    setMessageDisplayed() {},
    setSystemInput() {},
    setMessageFont() {},
    setTextMode() {},
    setScreenSettings() {},
    setMessageFilter() {},
    hideMessage() {},
    setMessageHidden() {},
    autosaveNotice() {},
    pageControls() {},
    async setMessageFilterFile() {},
    clearMessageFilterFiles() {},
    async setMessageFrameFile() {},
    clearMessageFrameFiles() {},
    fontChoices: () => [],
    sampleMouseInput() {},
    clearMouseInput() {},
    clearKeyInput() {},
    movePointer() {},
    pointerPosition: () => 0,
    inputState: () => 0,
    inputWheel: () => 0,
    editBox: () => 0,
    clearEdits() {},
    clearEditBoxInputs() {},
    selectionInputReady: () => true,
    clearSelectionButtons() {},
    finishSelectionButtons() {},
    async loadMaskWipe(name) {
      return {name, softness: 0, width: 4, height: 4, values: new Uint8Array(16)};
    },
    async setG00Buffer() {},
    clearG00Buffers() {},
    async capturePng() {
      return new Uint8Array([137, 80, 78, 71]);
    },
    async captureBmp() {
      return new Uint8Array([66, 77, 0, 0]);
    },
    async captureThumbnail() {
      return new Uint8Array([137, 80, 78, 71]);
    },
    async savedThumbnail() {
      return {width: 320, height: 180, name: 'thumb'};
    },
    async capturedGraphic() {
      return {width: 1920, height: 1080, name: 'capture'};
    },
    rectangle(w, h, r, g, b, a, x = 0, y = 0) {
      return {width: w, height: h, x, y, centerX: 0, centerY: 0, rgba: [r, g, b, a]};
    },
    graphicPixelChannel: () => 255,
    saveMessage() {
      return {index: 0, frame: 0, open: false, hidden: false, name: '', text: []};
    },
    async loadMessage() {},
    restoreMessageTextColors() {},
    repPosition() {},
    setMessageSlide() {},
    setMwndPenOffset() {},
    resetMwndPenOffset() {},
    setMwndLayerTuple() {},
    clearMwndLayerTupleFlag() {},
    saveGans: () => [],
    saveMovieEffects: () => [],
    saveRectangleEffects: () => [],
    selectMessageWindow() {},
    isMessageOpen: () => false,
    disabledShortcutKeys: new Set(),
    setShortcutKeyDisabled() {},
    isShortcutKeyDisabled: () => false,
    windowDisplay: {
      isExpanded: false,
      setPresentation() {},
      setFullscreen(v) {
        this.isExpanded = Boolean(v);
      },
    },
  };
  const audio = {
    setChannelLevel(ch, level, fade) {
      levels.set(ch, level);
      calls.bgmLevel.push([ch, level, fade]);
    },
    channelLevel(ch) {
      return levels.get(ch) ?? 255;
    },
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
    pauseBgm(f) {
      calls.bgmPause.push(f);
    },
    resumeBgm(fade, delay) {
      calls.bgmPause.push(['resume', fade, delay]);
      if (bgmName) {
        bgmPlaying = true;
        channelStates.set('bgm', 1);
      }
    },
    stop(ch, fade) {
      calls.stops.push([ch, fade]);
      if (ch === 'bgm') {
        calls.bgmStop.push(fade);
        loops.delete(bgmName.toLowerCase());
        bgmName = '';
        bgmPlaying = false;
      }
      if (ch === 'voice') voicePlaying = false;
      channelStates.set(ch, 0);
      levels.delete(ch);
    },
    bgmName: () => bgmName,
    channelState: (ch) => channelStates.get(ch) ?? 0,
    hasBgmTrack: (name) => bgmTracks.has(String(name).toLowerCase()),
    isLoopingBgm: (name) =>
      bgmPlaying &&
      bgmName.toLowerCase() === String(name).toLowerCase() &&
      Boolean(loops.get(bgmName.toLowerCase())),
    bgmStart(name, loop, fadeIn, fadeOut, _zero, start) {
      bgmName = name;
      bgmPlaying = true;
      loops.set(name.toLowerCase(), Boolean(loop));
      channelStates.set('bgm', 1);
      calls.bgmStart.push([name, loop, fadeIn, fadeOut, start]);
    },
    async readyBgm(name, loop, fadeOut, start) {
      calls.readyBgm.push([name, loop, fadeOut, start]);
    },
    bgmPlayPosition: () => 0,
    fadeRemaining(ch) {
      calls.fadeQueries.push(ch);
      return fadeRemainings.get(ch) ?? 0;
    },
    setVoiceDuck(level) {
      calls.voiceDuck.push(level);
    },
    characterEnabled(ch) {
      calls.chrkoeEnabled.push(ch);
      return chrEnabled.get(ch) ?? true;
    },
    setCharacterEnabled(ch, enabled) {
      chrEnabled.set(ch, enabled === undefined ? true : Boolean(enabled));
    },
    characterLevel(ch) {
      calls.chrkoeLevel.push(ch);
      return chrLevel.get(ch) ?? 255;
    },
    setCharacterLevel(ch, level) {
      chrLevel.set(ch, level === undefined ? 255 : level);
    },
    soundLevel: () => 255,
    setSoundLevel() {},
    soundEnabled: () => true,
    setSoundEnabled() {},
    volume: () => 1,
    resetPlayback() {
      bgmName = '';
      bgmPlaying = false;
      loops.clear();
      channelStates.clear();
    },
    bgmCheckpoint: () =>
      bgmName ? {name: bgmName, loop: loops.get(bgmName.toLowerCase()) ?? true} : undefined,
    async restoreBgm(saved, level) {
      bgmName = saved?.name ?? '';
      bgmPlaying = Boolean(saved?.name);
      if (saved?.name) {
        loops.set(saved.name.toLowerCase(), Boolean(saved.loop));
        channelStates.set('bgm', 1);
      }
      if (level !== undefined) levels.set('bgm', level);
    },
    pcmCheckpoint: () => [],
    async restorePcm() {},
    setScriptBgmFade() {},
    effectStart(ch, name) {
      calls.effectStarts.push([ch, name]);
      channelStates.set(ch, 1);
    },
    async effect(ch, name) {
      calls.effects.push([ch, name]);
      channelStates.set(ch, 1);
    },
    async effectDurationMs(file) {
      calls.effectDurations.push(file);
      return 0;
    },
    voiceStart(id, channel, character, _unused, rate) {
      calls.voiceStart.push([id, channel, character, rate]);
      voicePlaying = true;
      channelStates.set(channel, 1);
    },
    async voice(id, channel, character, _unused, rate) {
      calls.voiceCalls.push([id, channel, character, rate]);
      voicePlaying = true;
      channelStates.set(channel, 1);
    },
    pcmStart(channel, source, ready, fade) {
      calls.pcmStart.push([channel, source, ready, fade]);
      pcmSources.set(channel, source);
      channelStates.set('pcm' + channel, 1);
    },
    async pcm(channel, source, ready, fade) {
      calls.pcm.push([channel, source, ready, fade]);
      pcmSources.set(channel, source);
      channelStates.set('pcm' + channel, 1);
    },
    pausePcm(channel, fade) {
      calls.pausePcm.push([channel, fade]);
      channelStates.set('pcm' + channel, 2);
    },
    resumePcm(channel, fade, delay) {
      calls.resumePcm.push([channel, fade, delay]);
      channelStates.set('pcm' + channel, 1);
    },
    stopPcmChannels() {},
    stopEffects() {},
    prefetchSound() {},
    prefetchVoice() {},
    waitForEnd: async (channel) => {
      calls.waitForEnd.push(channel);
    },
    channelRemainingMs: (ch) => channelRemaining.get(ch) ?? 0,
    isPending: () => false,
  };
  const player = Object.create(SiglusPlayer.prototype);
  Object.assign(player, {
    root: {dataset: {}},
    game: {
      config,
      saveKey: 'w2l3-test-' + ++playerCounter,
      pack: {commandNames: [], commandScenes: [], sceneNames: ['main'], propertyNames: []},
    },
    display,
    audio,
    controller: new AbortController(),
    objects: [new Map([[5, frontObject()]]), new Map([[5, frontObject()]])],
    systemObjects: new Map(),
    systemBackObjects: new Map(),
    messageObjects: new Map(),
    messageFaces: new Map([[0, new Map()]]),
    messageButtonOffsets: new Map(),
    messageCloseAnimations: new Map(),
    messageOpenAnimations: new Map(),
    messageFilterFiles: new Map(),
    messageFrameFiles: new Map(),
    mwndWindowOverrides: new Map(),
    stageEffects: new Map(),
    maskEvents: new Map(),
    messageObjectsDirty: false,
    systemObjectsDirty: false,
    systemFrontObjectsDirty: false,
    excallAllocated: false,
    excallFlags: new Map(),
    groupProps: new Map(),
    selectionSaves: [],
    lastKoeNo: -1,
    lastKoeChar: -1,
    scriptMsgBackDisabled: false,
    scriptHistoryRecordingDisabled: false,
    scriptAutoSavePointDisabled: false,
    shortcutDisabled: false,
    scriptHideMwndDisabled: false,
    mwndBtnTouchEnabled: true,
    endMsgByKeyDisabled: false,
    scriptMessageNowait: false,
    scriptKoeDontStopOn: false,
    scriptKoeDontStopOff: false,
    scriptMwndOpenAnimeForce: false,
    keyWaitDisabled: false,
    scriptFlag10: false,
    skipTriggerArmed: false,
    skipTriggerFired: false,
    msgAsyncMode: false,
    msgAsyncModeOnce: false,
    msgAsyncMode377: false,
    scriptAutoMode: false,
    scriptAutoModeMojiWait: -1,
    scriptAutoModeMinWait: -1,
    autoSkipEnabled: false,
    mouseMoveByKeyDisabled: false,
    autoModeMojiCnt: 0,
    wipeKeyWaitMode: -1,
    messageHidden: false,
    quakeStopped: false,
    timeStopped: false,
    joypad: new SiglusJoypad(),
    joypadModeOverride: -1,
    excallJoypadModeOverride: -1,
    scriptFlag96: false,
    scriptBgmFade: false,
    scriptMsgBackDispOff: false,
    scriptFlag68: false,
    scriptFlag69: false,
    scriptFlag70: false,
    scriptMouseCursorHideOnoff: -1,
    scriptMouseCursorHideTime: -1,
    mouseCursorNo: 0,
    mouseCursorUrls: new Map(),
    systemSkipDisabled: false,
    systemCallDepth: 0,
    readSkipEnabled: false,
    playTimeBase: 0n,
    globalExtraSwitches: new Map(),
    localExtraSwitches: new Map(),
    localExtraSwitchEnable: new Map(),
    localExtraSwitchExist: new Map(),
    localExtraModeValues: new Map(),
    localExtraModeEnable: new Map(),
    localExtraModeExist: new Map(),
    pendingFrameWatchers: new Set(),
    messagePointerChanged: false,
    scriptMessageAnimationsDisabled: false,
    pageReadFlags: [],
    readFlags: new Map(),
    pageAlreadyRead: false,
    autoEnabled: false,
    pageCharacters: 0,
    voiceMode: 0,
    voiceSpeedSwitches: [false, false, false],
    voiceSpeedRate: 100,
    dialogConfirmEnabled: true,
    playbackDefaults: {
      messageSpeed: 50,
      autoCharacterWait: 50,
      autoMinimumWait: 500,
      voiceDuckLevel: 128,
      messageNowait: false,
      voiceDuckEnabled: true,
    },
    playback: {
      messageSpeed: 50,
      autoCharacterWait: 50,
      autoMinimumWait: 500,
      voiceDuckLevel: 128,
      messageNowait: false,
      voiceDuckEnabled: true,
    },
    options: new Map(),
    messageFont: {name: '', bold: false, shadow: 0, showProportional: false},
    defaultMessageFont: {name: '', bold: false, shadow: 0, showProportional: false},
    scriptFont: undefined,
    movies: {
      playing: false,
      progress: null,
      async play() {
        return true;
      },
      stop() {},
      close() {},
      setVolume() {},
    },
    moviePlayer: 'wmp',
    configuration: {
      openScreen: async () => undefined,
      openFont: async () => undefined,
      openMovie: async () => undefined,
    },
    screenSettings: {
      fullscreen: false,
      windowScale: 1,
      fullscreenLayout: 'fit',
      scaleX: 1,
      scaleY: 1,
      offsetX: 0,
      offsetY: 0,
      syncScale: true,
    },
    systemCounters: new Map(),
    sceneCounters: new Map(),
    waitingForPage: false,
    systemMenuEnabled: true,
    userMessageHidden: false,
    inputSampled: false,
    pointerFlicks: [undefined, undefined],
    pointerFlickPending: [false, false],
    pointerFlickActive: [false, false],
    filterDefaults: [0, 0, 0, 255],
    filterColor: [0, 0, 0, 255],
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
    backButtonGroups: new Map(),
    decisions: new Map(),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    objectsDirty: false,
    objectMovies: new Set(),
    messageButtonsEnabled: true,
    disabledMessageButtons: new Set(),
    saveStore: new MemoryStore(),
    saves: new Map(),
    quickSaves: new Map(),
    endSaves: new Map(),
    innerSaves: new Map(),
    saveHistory: [],
    lastSaveHistoryTime: -Infinity,
    dayStage: false,
    lastSelectionMessage: '',
    system: new Map(),
    galleryFlags: new Map(),
    unhandledCommands: new Map(),
    unhandledProperties: new Map(),
    stageProperties: new Map(),
    castAnchors: new Map(),
    usesLegacyIncludes: false,
    databases: new Map(),
    bgmListened: new Set(),
    cgTable: new Map(),
    cgNameByFlag: new Map(),
    cgFlags: new Map(),
    worldsByPage: new Map(),
    btnSelItemsByPage: new Map(),
    cgFlagLimit: 10000,
    cgTableLoaded: false,
    cgTableDisabled: false,
    noSaveObjectIds: new Set(),
    namaeIds: new Map(),
    namaeValues: new Map(),
    namaeAliases: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    endingFrameActions: new Set(),
    pendingButtonCalls: [],
    flushingButtonCalls: false,
    tickingFrameActions: false,
    pcmEvents: new Map(),
    currentCast: [],
    currentCastCostumes: [],
    backlog: [],
    historyPoints: new WeakMap(),
    pageVoices: [],
    speed: -1,
    pages: 0,
    pendingText: false,
    pendingLoadSound: false,
    pendingLoadWipe: false,
    printing: false,
    revealWholePage: false,
    startScene: '_start',
    skip: false,
    skipAllowed: true,
    historyNext: false,
    renderObjects: async () => {},
    delay: async () => 0,
    nextInput: async () => {},
    waitAtPage: async () => {},
    waitAudio: async () => 0,
    waitObjectMovie: async () => 0,
    playMovie: async () => 0,
    sampleInputNow() {},
    pruneDeadButtonGroups() {},
    releaseUnusedObjectMovies() {},
    pageInput: async (continues) => {
      calls.pageInput.push(continues);
    },
    printMessage: async (text) => {
      player.display.appendRun?.(text);
    },
    runSelbtn: async () => 0,
    awaitDecision: async () => 0,
    vm: {
      checkpoint: () => ({globals: [], frames: [], declaredListSizes: []}),
      currentPosition: () => ({scene: 'main', line: 1}),
      callStackCount: () => 1,
    },
  });
  for (const [name, value] of [
    ['skipping', false],
    ['skipUnread', false],
  ]) {
    Object.defineProperty(player, name, {value, writable: true, configurable: true});
  }
  return {player, calls, config, audio, display};
}

const cmd = (player, path, args = [], named = [], extra = {}) =>
  player.command({path, args, named, scene: 'main', line: 1, ...extra});
const prop = (player, path, value) => player.property(path, value);

test('bgmtable count/check/set/set_all (cmd:123.0 cmd:123.1 cmd:123.2 cmd:123.4) composes BGM playback, syscom BGM mix and save/restore', async () => {
  const {player, calls} = makePlayer();
  assert.equal(await cmd(player, [123, 0]), 3, 'three declared BGM.* tracks');
  assert.equal(await cmd(player, [123, 1], ['missing']), -1, 'undeclared track -> -1');
  assert.equal(await cmd(player, [123, 1], ['theme']), 0, 'declared unlistened track -> 0');
  // BGM oneshot play records the listened flag through audio-dispatch.
  assert.equal(await cmd(player, [42, 1], ['theme']), 0);
  assert.equal(calls.bgmStart.at(-1)[0], 'theme');
  assert.equal(calls.bgmStart.at(-1)[1], false, '42.1 oneshot default loop false');
  assert.equal(await cmd(player, [123, 1], ['theme']), 1, 'play marked theme listened');
  // set_listened toggles one track and persists.
  assert.equal(await cmd(player, [123, 2], ['rain', 1]), 0);
  assert.equal(await cmd(player, [123, 1], ['rain']), 1);
  assert.equal(await cmd(player, [123, 2], ['rain', 0]), 0);
  assert.equal(await cmd(player, [123, 1], ['rain']), 0);
  assert.equal(await cmd(player, [123, 2], ['rain', 1]), 0);
  // set_all(1) marks every declared track; set_all(0) clears every track.
  assert.equal(await cmd(player, [123, 4], [1]), 0);
  for (const track of ['theme', 'rain', 'second']) {
    assert.equal(await cmd(player, [123, 1], [track]), 1, `${track} marked by set_all(1)`);
  }
  assert.ok(
    String(globalThis.localStorage.getItem(player.game.saveKey + ':bgmtable')).includes('second'),
    'set_all persisted the bgmtable listened list',
  );
  assert.equal(await cmd(player, [123, 4], [0]), 0);
  for (const track of ['theme', 'rain', 'second']) {
    assert.equal(await cmd(player, [123, 1], [track]), 0, `${track} cleared by set_all(0)`);
  }
  // Syscom BGM mix control composes with BGM playback and a save/restore round-trip.
  assert.equal(await cmd(player, [63, 21], [90]), 0);
  assert.equal(await cmd(player, [63, 25]), 90);
  assert.equal(await cmd(player, [42, 1], ['track_a']), 0);
  assert.equal(await cmd(player, [42, 6], [77, 30]), 0);
  const snap = JSON.parse(JSON.stringify(player.captureSave(false, false)));
  assert.equal(await cmd(player, [42, 4]), 0);
  assert.equal(await cmd(player, [42, 19]), '');
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(await cmd(player, [42, 19]), 'track_a', 'BGM name restored');
  assert.equal(await cmd(player, [42, 9]), 77, 'BGM channel level restored');
  assert.equal(await cmd(player, [42, 18]), 1, 'BGM playing state restored');
});

test('bgm play/stop/resume/ready/waits (cmd:42.1 cmd:42.4 cmd:42.11 cmd:42.17 cmd:42.19 cmd:42.14 cmd:42.15 cmd:42.3) compose channel state, syscom mix and save/restore', async () => {
  const {player, calls, audio} = makePlayer();
  assert.equal(await cmd(player, [42, 1], ['theme']), 0);
  assert.equal(calls.bgmStart.at(-1)[0], 'theme');
  assert.equal(calls.bgmStart.at(-1)[1], false, '42.1 oneshot loop false');
  assert.equal(await cmd(player, [42, 19]), 'theme', 'bgm name read');
  // ready member 17 takes positional fadeOut from arg2 or 0.
  assert.equal(await cmd(player, [42, 17], ['theme', 4000, 100]), 0);
  assert.deepEqual(calls.readyBgm.at(-1), ['theme', false, 100, -1]);
  assert.equal(await cmd(player, [42, 17], ['theme', 4000]), 0);
  assert.deepEqual(calls.readyBgm.at(-1), ['theme', false, 0, -1]);
  // resume named(0) delay is last-wins with negative clamp to zero.
  assert.equal(await cmd(player, [42, 11], [50, 700], [0]), 0);
  assert.deepEqual(calls.bgmPause.at(-1), ['resume', 50, 700]);
  assert.equal(await cmd(player, [42, 11], [50, -5], [0]), 0);
  assert.deepEqual(calls.bgmPause.at(-1), ['resume', 50, 0]);
  // Wait forms route through the injected player clocks with the exact skippable flag.
  const waits = [];
  const delays = [];
  player.waitAudio = async (channel, skippable) => {
    waits.push([channel, skippable]);
    return 0;
  };
  player.delay = async (ms, skippable) => {
    delays.push([ms, skippable]);
    return 0;
  };
  assert.equal(await cmd(player, [42, 3]), 0);
  assert.equal(await cmd(player, [42, 14]), 0);
  assert.deepEqual(waits, [
    ['bgm', false],
    ['bgm', true],
  ]);
  audio.fadeRemaining = (channel) => {
    calls.fadeQueries.push(channel);
    return 123;
  };
  assert.equal(await cmd(player, [42, 5]), 0);
  assert.equal(await cmd(player, [42, 15]), 0);
  assert.deepEqual(delays, [
    [123, false],
    [123, true],
  ]);
  // Pause / stop fade defaults.
  assert.equal(await cmd(player, [42, 10]), 0);
  assert.equal(calls.bgmPause.at(-1), 100, 'pause default fade 100');
  assert.equal(await cmd(player, [42, 10], [0]), 0);
  assert.equal(calls.bgmPause.at(-1), 0);
  assert.equal(await cmd(player, [63, 21], [120]), 0);
  assert.equal(await cmd(player, [63, 25]), 120);
  assert.equal(await cmd(player, [42, 1], ['track_a']), 0);
  assert.equal(await cmd(player, [42, 6], [90, 250]), 0);
  const snap = JSON.parse(JSON.stringify(player.captureSave(false, false)));
  assert.equal(await cmd(player, [42, 4]), 0);
  assert.equal(calls.bgmStop.at(-1), 100, 'stop default fade 100');
  assert.equal(await cmd(player, [42, 4], [333]), 0);
  assert.equal(calls.bgmStop.at(-1), 333);
  assert.equal(await cmd(player, [42, 4], [0]), 0);
  assert.equal(calls.bgmStop.at(-1), 0);
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(await cmd(player, [42, 19]), 'track_a');
  assert.equal(await cmd(player, [42, 9]), 90);
  assert.equal(await cmd(player, [42, 18]), 1);
});

test('pcm/pcmch chain (cmd:43.0 cmd:44.-1.*.1 cmd:44.-1.*.10 cmd:44.-1.*.15 cmd:44.-1.*.17 cmd:44.-1.*.16 cmd:44.-1.*.6) composes effects, channel levels and syscom PCM mix', async () => {
  const {player, calls} = makePlayer();
  const waits = [];
  player.waitAudio = async (channel, skippable) => {
    waits.push([channel, skippable]);
    return 0;
  };
  assert.equal(await cmd(player, [43, 0], ['hit']), 0);
  assert.deepEqual(calls.effectStarts.at(-1), ['pcm', 'hit'], 'root 43 pcm.play');
  assert.equal(await cmd(player, [43, 1]), 0);
  assert.deepEqual(calls.stops.at(-1), ['pcm', 100], 'root 43 pcm.stop 100ms fade');
  // Syscom PCM mix control is visible alongside the channel level dispatch.
  assert.equal(await cmd(player, [63, 29], [91]), 0);
  assert.equal(await cmd(player, [63, 31]), 91);
  assert.equal(await cmd(player, [63, 30]), 0);
  assert.equal(await cmd(player, [63, 31]), 140);
  // pcmch opcode 1: oneshot play with positional fade waits non-skippably.
  assert.equal(await cmd(player, [44, -1, 2, 1], ['one.wav', 40]), 0);
  const started = calls.pcmStart.at(-1);
  assert.equal(started[0], 2);
  assert.equal(started[1].resource, 'one.wav');
  assert.equal(started[1].loop, false, 'opcode 1 loop false');
  assert.equal(started[2], false);
  assert.equal(started[3], 40);
  assert.deepEqual(waits.at(-1), ['pcm2', false]);
  // opcode 16 ready_loop goes through audio.pcm with ready=true, loop=true.
  assert.equal(await cmd(player, [44, -1, 2, 16], ['ready.wav']), 0);
  const ready = calls.pcm.at(-1);
  assert.equal(ready[0], 2);
  assert.equal(ready[1].resource, 'ready.wav');
  assert.equal(ready[1].loop, true);
  assert.equal(ready[2], true);
  // opcode 6 wait_key is skippable, opcode 3 wait is not.
  assert.equal(await cmd(player, [44, -1, 2, 6]), 0);
  assert.deepEqual(waits.at(-1), ['pcm2', true]);
  assert.equal(await cmd(player, [44, -1, 2, 3]), 0);
  assert.deepEqual(waits.at(-1), ['pcm2', false]);
  // opcode 10 pause: no positional fade -> 100ms default; negative clamps to 0.
  assert.equal(await cmd(player, [44, -1, 2, 10]), 0);
  assert.deepEqual(calls.pausePcm.at(-1), [2, 100]);
  assert.equal(await cmd(player, [44, -1, 2, 10], [0]), 0);
  assert.deepEqual(calls.pausePcm.at(-1), [2, 0]);
  assert.equal(await cmd(player, [44, -1, 2, 10], [-30]), 0);
  assert.deepEqual(calls.pausePcm.at(-1), [2, 0]);
  // opcodes 13/14/15: set level / enable at 255 / mute at 0 with positional fades.
  assert.equal(await cmd(player, [44, -1, 2, 13], [123, 75]), 0);
  assert.deepEqual(calls.bgmLevel.at(-1), ['pcm2', 123, 75]);
  assert.equal(await cmd(player, [44, -1, 2, 12]), 123);
  assert.equal(await cmd(player, [44, -1, 2, 14], [60]), 0);
  assert.deepEqual(calls.bgmLevel.at(-1), ['pcm2', 255, 60]);
  assert.equal(await cmd(player, [44, -1, 2, 15], [70]), 0);
  assert.deepEqual(calls.bgmLevel.at(-1), ['pcm2', 0, 70]);
  // opcode 17 resume_wait: clamps negative fade to zero then waits non-skippably.
  assert.equal(await cmd(player, [44, -1, 2, 17], [-30]), 0);
  assert.deepEqual(calls.resumePcm.at(-1).slice(0, 2), [2, 0]);
  assert.deepEqual(waits.at(-1), ['pcm2', false]);
  assert.equal(await cmd(player, [44, -1, 2, 17], [90]), 0);
  assert.deepEqual(calls.resumePcm.at(-1).slice(0, 2), [2, 90]);
});

test('pcmevent start/check/stop and pcmch interact with syscom PCM mix and save/restore (cmd:52.-1.*.0 cmd:52.-1.*.3 cmd:52.-1.*.5)', async (t) => {
  const {player, calls} = makePlayer();
  t.after(() => {
    for (const active of player.pcmEvents.values()) active.cancel(false);
    player.pcmEvents.clear();
  });
  const ev = (slot, op, args = []) => cmd(player, [52, -1, slot, op], args);
  assert.equal(await cmd(player, [63, 29], [88]), 0);
  assert.equal(await cmd(player, [63, 31]), 88);
  assert.equal(await ev(0, 5), 0, 'slot 0 empty before start');
  assert.equal(await ev(0, 0, [2, ['a.wav', 10, 20]]), 0);
  assert.equal(await ev(0, 5), 1, 'slot 0 active after start_oneshot');
  assert.equal(player.pcmEvents.get(0).config.mode, 'oneshot');
  assert.equal(player.pcmEvents.get(0).config.pcmchNo, 2);
  assert.deepEqual(player.pcmEvents.get(0).config.entries, [
    {file: 'a.wav', minTime: 10, maxTime: 20, probability: 1},
  ]);
  // Save while the event is live, then stop(0): reset without fading the channel.
  const snap = JSON.parse(JSON.stringify(player.captureSave(false, false)));
  assert.equal(snap.pcmEvents.length, 1);
  calls.stops.length = 0;
  assert.equal(await ev(0, 3, [0]), 0);
  assert.equal(player.pcmEvents.has(0), false);
  assert.deepEqual(calls.stops, [], 'stop(0) cancels without fading');
  assert.equal(await ev(0, 5), 0);
  // stop(1) fades the pcm channel 100ms.
  assert.equal(await ev(0, 0, [2, ['b.wav', 10, 10]]), 0);
  calls.stops.length = 0;
  assert.equal(await ev(0, 3, [1]), 0);
  assert.equal(player.pcmEvents.has(0), false);
  assert.deepEqual(calls.stops, [['pcm2', 100]]);
  // opcode 1 starts the loop variant.
  assert.equal(await ev(1, 1, [2, ['loop.wav', 10, 10]]), 0);
  assert.equal(player.pcmEvents.get(1).config.mode, 'loop');
  assert.equal(await ev(1, 3, [0]), 0);
  // Restore resurrects the saved oneshot through save-restore.
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(await ev(0, 5), 1, 'restored pcmevent slot is live');
  assert.equal(player.pcmEvents.get(0).config.mode, 'oneshot');
  assert.deepEqual(player.pcmEvents.get(0).config.entries, [
    {file: 'a.wav', minTime: 10, maxTime: 20, probability: 1},
  ]);
  assert.equal(await ev(0, 3, [0]), 0);
  assert.equal(await ev(0, 5), 0);
});

test('koe/exkoe and chrkoe chain (cmd:69 cmd:87 cmd:88 cmd:89 cmd:90 cmd:91 cmd:63.144 cmd:63.187) composes voice state, read flags, syscom character mixer and save/restore', async () => {
  const {player, calls} = makePlayer();
  const waits = [];
  player.waitAudio = async (channel, skippable) => {
    waits.push([channel, skippable]);
    return 0;
  };
  // koe_play_wait (90) records read flags/latest koe and waits non-skippably.
  assert.equal(await cmd(player, [90], [5005, 2], [], {readFlag: 7}), 0);
  assert.equal(player.lastKoeNo, 5005);
  assert.equal(player.lastKoeChar, 2);
  assert.ok(player.pageReadFlags.some((entry) => entry.scene === 'main' && entry.flag === 7));
  assert.ok(player.pageVoices.some((entry) => entry.id === 5005 && entry.character === 2));
  assert.deepEqual(calls.voiceCalls.at(-1).slice(0, 3), [5005, 'voice', 2]);
  assert.deepEqual(waits.at(-1), ['voice', false], '90 koe_play_wait non-skippable');
  // koe_check (69) observes the live voice channel state.
  assert.equal(await cmd(player, [69]), 1);
  assert.equal(await cmd(player, [68], [0]), 0);
  assert.equal(await cmd(player, [69]), 0);
  // koe_play_wait_key (91) waits skippably and updates the latest koe identity.
  player.readSkipEnabled = true;
  player.readFlags.set('main', new Set([9]));
  assert.equal(await cmd(player, [91], [5006], [], {readFlag: 9}), 0);
  assert.deepEqual(waits.at(-1), ['voice', true]);
  assert.equal(player.lastKoeNo, 5006);
  // exkoe_play (87) starts without waiting; 88/89 wait non-skippable/skippable.
  const waitsBefore87 = waits.length;
  const voiceStartsBefore = calls.voiceStart.length;
  assert.equal(await cmd(player, [87], [1001, 1]), 0);
  assert.deepEqual(calls.voiceStart.at(-1), [1001, 'voice', 1, 1]);
  assert.equal(waits.length, waitsBefore87, '87 exkoe_play does not wait');
  assert.equal(calls.voiceStart.length, voiceStartsBefore + 1);
  assert.equal(await cmd(player, [88], [1002, 3]), 0);
  assert.deepEqual(waits.at(-1), ['voice', false]);
  assert.equal(await cmd(player, [89], [1003, 4]), 0);
  assert.deepEqual(waits.at(-1), ['voice', true]);
  assert.equal(player.lastKoeNo, 5006, 'exkoe roots keep message koe identity');
  // chrkoe enable init (144) and level init (187) reset per-character mixer state.
  assert.equal(await cmd(player, [63, 145], [2]), 1);
  assert.equal(await cmd(player, [63, 143], [2, 0]), 0);
  assert.equal(await cmd(player, [63, 145], [2]), 0);
  assert.equal(await cmd(player, [63, 144], [2]), 0);
  assert.equal(await cmd(player, [63, 145], [2]), 1);
  assert.equal(await cmd(player, [63, 188], [2]), 255);
  assert.equal(await cmd(player, [63, 186], [2, 77]), 0);
  assert.equal(await cmd(player, [63, 188], [2]), 77);
  assert.equal(await cmd(player, [63, 187], [2]), 0);
  assert.equal(await cmd(player, [63, 188], [2]), 255);
  // Save/restore carries the latest koe identity across syscom clears (293).
  const snap = JSON.parse(JSON.stringify(player.captureSave(false, false)));
  assert.equal(await cmd(player, [63, 293]), 0);
  assert.equal(await cmd(player, [63, 289]), -1);
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(await cmd(player, [63, 289]), 5006);
  assert.equal(await cmd(player, [63, 291]), -1);
});

test('property flag views (prop:31.-1.* prop:32.-1.* prop:32.3.-1.* prop:65.7.-1.*) compose Z/S/excall flags with persistence, allocation and save/restore', async () => {
  const {player} = makePlayer();
  // Z flags (31.-1.*) bounded by GLOBAL_FLAG.CNT=4 and persisted.
  assert.equal(prop(player, [31, -1, 0], 77), 77);
  assert.equal(prop(player, [31, -1, 0]), 77);
  assert.equal(prop(player, [31, -1, 2], 0x1_0000_0005), 5);
  assert.equal(prop(player, [31, -1, 2]), 5);
  assert.equal(prop(player, [31, -1, 4], 9), 0, 'index at GLOBAL_FLAG.CNT is out of bounds');
  assert.equal(prop(player, [31, -1, 4]), 0);
  assert.equal(prop(player, [31, -1, -1], 9), 0, 'negative index rejected');
  assert.ok(
    String(globalThis.localStorage.getItem(player.game.saveKey + ':system')).includes('77'),
    'Z flag write persisted the system map',
  );
  // S gallery flags (32.-1.*) share the same bound and persist ':gallery'.
  assert.equal(prop(player, [32, -1, 1], 123), 123);
  assert.equal(prop(player, [32, -1, 1]), 123);
  assert.equal(prop(player, [32, -1, 4], 9), 0, 'gallery index at GLOBAL_FLAG.CNT rejected');
  assert.equal(prop(player, [32, -1, 4]), 0);
  assert.ok(
    String(globalThis.localStorage.getItem(player.game.saveKey + ':gallery')).includes('123'),
    'gallery flag write persisted',
  );
  // 32.3 bit1 view aliases galleryFlags word/bit and clears old bits.
  assert.equal(prop(player, [32, 3, -1, 0], 1), 1);
  assert.equal(prop(player, [32, 3, -1, 0]), 1);
  assert.equal(prop(player, [32, 3, -1, 0], 0), 0, 'bit1 clear overwrites old bit');
  assert.equal(prop(player, [32, -1, 0]), 0, 'plain G[0] sees the cleared bit');
  // EXCALL.f flags (65.7.-1.*) bounded by FLAG.CNT=4 while allocated.
  assert.equal(await cmd(player, [65, 4]), 0);
  assert.equal(player.excallAllocated, true);
  assert.equal(prop(player, [65, 7, -1, 3], 0x1_0000_0005), 5);
  assert.equal(prop(player, [65, 7, -1, 3]), 5);
  assert.equal(prop(player, [65, 7, -1, 4], 99), 0, 'excall.f index at FLAG.CNT rejected');
  assert.equal(prop(player, [65, 7, -1, 4]), 0);
  // Save/restore restores excall flags and frees EXCALL allocation.
  const snap = JSON.parse(JSON.stringify(player.captureSave(false, false)));
  assert.equal(prop(player, [65, 7, -1, 3], 42), 42);
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(prop(player, [65, 7, -1, 3]), 5, 'excall.f restored from snapshot');
  assert.equal(player.excallAllocated, false, 'story load frees EXCALL partition');
});
