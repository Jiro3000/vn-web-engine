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

// Wave 2 Lane 3 slice 2: stage.object / excall.stage.object property coverage
// across main front/back and EXCALL front/back paths, sublists (f[], tr_rep,
// x_rep, y_rep) and nested child/grandchild objects.
async function objectInteractionPlayer() {
  const ctx = makePlayer();
  const {player} = ctx;
  assert.equal(await cmd(player, [65, 4]), 0, 'EXCALL allocation');
  assert.equal(await cmd(player, [65, 1, 2, -1, 6, 38], ['sprite_ef', 1, 10, 20]), 0);
  assert.equal(await cmd(player, [65, 2, 2, -1, 6, 38], ['sprite_eb', 1, 10, 20]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 7, 38], ['child', 1, 30, 40]), 0);
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 93, -1, 7, 93, -1, 8, 38], ['grand', 1, 50, 60]),
    0,
  );
  return ctx;
}

async function allocateObjectSubLists(player) {
  const bases = [
    [38, 2, -1, 5],
    [37, 2, -1, 5],
    [65, 1, 2, -1, 6],
    [65, 2, 2, -1, 6],
  ];
  for (const base of bases) {
    assert.equal(await cmd(player, [...base, 111, 2], [4]), 0);
    assert.equal(await cmd(player, [...base, 141, 2], [4]), 0);
    assert.equal(await cmd(player, [...base, 54, 2], [4]), 0);
    assert.equal(await cmd(player, [...base, 63, 2], [4]), 0);
  }
}

test('stage/EXCALL object pattern/layer/x/y (prop:38.2.-1.*.1 prop:37.2.-1.*.1 prop:65.-1.*.1.2.-1.*.1 prop:38.2.-1.*.2 prop:49.-1.*.2.-1.*.2 prop:65.-1.*.0.-1.*.2.-1.*.2 prop:65.2.2.-1.*.2 prop:38.2.-1.*.3 prop:37.2.-1.*.3 prop:65.0.-1.*.2.-1.*.3 prop:65.1.2.-1.*.3 prop:65.-1.*.2.2.-1.*.3 prop:65.-1.*.1.2.-1.*.3 prop:38.2.-1.*.4 prop:49.-1.*.2.-1.*.4 prop:65.1.2.-1.*.4 prop:65.-1.*.2.2.-1.*.4 prop:65.-1.*.1.2.-1.*.4) compose front/back stage and EXCALL object state', async () => {
  const {player} = await objectInteractionPlayer();
  const mainFront = () => player.objects[0].get(5);
  const mainBack = () => player.objects[1].get(5);
  const excallFront = () => player.systemObjects.get(6);
  const excallBack = () => player.systemBackObjects.get(6);

  const patternCases = [
    {path: [38, 2, -1, 5, 1], object: mainFront, value: 11},
    {path: [37, 2, -1, 5, 1], object: mainBack, value: 22},
    {path: [65, -1, 0, 1, 2, -1, 5, 1], object: mainFront, value: 33},
    {path: [65, -1, 1, 1, 2, -1, 6, 1], object: excallFront, value: 44},
  ];
  for (const {path, object, value} of patternCases) {
    assert.equal(prop(player, path, value), value);
    const target = object();
    assert.ok(target);
    assert.equal(target.pattern, value);
    assert.equal(target.layer ?? 0, 0);
    assert.equal(prop(player, path), value);
  }

  const layerCases = [
    {path: [38, 2, -1, 5, 2], object: mainFront, value: 55},
    {path: [49, -1, 1, 2, -1, 5, 2], object: mainFront, value: 66},
    {path: [65, -1, 1, 0, -1, 1, 2, -1, 6, 2], object: excallFront, value: 77},
    {path: [65, 2, 2, -1, 6, 2], object: excallBack, value: 88},
  ];
  for (const {path, object, value} of layerCases) {
    const beforePattern = object().pattern ?? 0;
    assert.equal(prop(player, path, value), value);
    assert.equal(object().layer, value);
    assert.equal(object().pattern ?? 0, beforePattern);
    assert.equal(prop(player, path), value);
  }

  const xCases = [
    {path: [38, 2, -1, 5, 3], object: mainFront, value: 101},
    {path: [37, 2, -1, 5, 3], object: mainBack, value: 102},
    {path: [65, 0, -1, 1, 2, -1, 6, 3], object: excallFront, value: 103},
    {path: [65, 1, 2, -1, 6, 3], object: excallFront, value: 104},
    {path: [65, -1, 1, 2, 2, -1, 6, 3], object: excallBack, value: 105},
    {path: [65, -1, 0, 1, 2, -1, 5, 3], object: mainFront, value: 106},
  ];
  for (const {path, object, value} of xCases) {
    const beforeY = object().y ?? 0;
    assert.equal(prop(player, path, value), value);
    assert.equal(object().x, value);
    assert.equal(object().y ?? 0, beforeY);
    assert.equal(prop(player, path), value);
  }

  const yCases = [
    {path: [38, 2, -1, 5, 4], object: mainFront, value: 201},
    {path: [49, -1, 0, 2, -1, 5, 4], object: mainBack, value: 202},
    {path: [49, -1, 1, 2, -1, 5, 4], object: mainFront, value: 203},
    {path: [65, 1, 2, -1, 6, 4], object: excallFront, value: 204},
    {path: [65, -1, 1, 2, 2, -1, 6, 4], object: excallBack, value: 205},
    {path: [65, -1, 1, 1, 2, -1, 6, 4], object: excallFront, value: 206},
  ];
  for (const {path, object, value} of yCases) {
    const beforeX = object().x ?? 0;
    assert.equal(prop(player, path, value), value);
    assert.equal(object().y, value);
    assert.equal(object().x ?? 0, beforeX);
    assert.equal(prop(player, path), value);
  }
});

test('stage/EXCALL object wipe_copy/order/mask/rotateZ (prop:38.2.-1.*.56 prop:37.2.-1.*.56 prop:65.-1.*.0.-1.*.2.-1.*.56 prop:65.1.2.-1.*.56 prop:65.2.2.-1.*.56 prop:65.-1.*.0.-1.*.2.-1.*.55 prop:65.1.2.-1.*.55 prop:37.2.-1.*.145 prop:38.2.-1.*.145 prop:38.2.-1.*.17 prop:37.2.-1.*.17 prop:65.-1.*.1.2.-1.*.17) compose flag views and transform fields', async () => {
  const {player} = await objectInteractionPlayer();
  const mainFront = () => player.objects[0].get(5);
  const mainBack = () => player.objects[1].get(5);
  const excallFront = () => player.systemObjects.get(6);
  const excallBack = () => player.systemBackObjects.get(6);

  const wipeCases = [
    {path: [38, 2, -1, 5, 56], object: mainFront},
    {path: [37, 2, -1, 5, 56], object: mainBack},
    {path: [65, -1, 1, 0, -1, 0, 2, -1, 6, 56], object: excallBack},
    {path: [65, 1, 2, -1, 6, 56], object: excallFront},
    {path: [65, 2, 2, -1, 6, 56], object: excallBack},
  ];
  for (const {path, object} of wipeCases) {
    assert.equal(prop(player, path, 1), 1);
    assert.equal(object().wipeCopy, true);
    assert.equal(prop(player, path), 1);
    assert.equal(prop(player, path, 0), 0);
    assert.equal(object().wipeCopy, false);
    assert.equal(prop(player, path), 0);
  }

  // Organic object default mask is -1 on both stage pages, then stores raw int32.
  assert.equal(prop(player, [38, 2, -1, 5, 145]), -1);
  assert.equal(prop(player, [37, 2, -1, 5, 145]), -1);
  assert.equal(prop(player, [37, 2, -1, 5, 145], 7), 7);
  assert.equal(mainBack().mask, 7);
  assert.equal(prop(player, [37, 2, -1, 5, 145]), 7);
  assert.equal(prop(player, [38, 2, -1, 5, 145], 9), 9);
  assert.equal(mainFront().mask, 9);
  assert.equal(prop(player, [38, 2, -1, 5, 145]), 9);

  // order through both indexed EXCALL and explicit EXCALL front paths.
  assert.equal(prop(player, [65, -1, 0, 0, -1, 1, 2, -1, 5, 55], 42), 42);
  assert.equal(mainFront().order, 42);
  assert.equal(prop(player, [65, -1, 0, 0, -1, 1, 2, -1, 5, 55]), 42);
  assert.equal(prop(player, [65, 1, 2, -1, 6, 55], 43), 43);
  assert.equal(excallFront().order, 43);
  assert.equal(prop(player, [65, 1, 2, -1, 6, 55]), 43);

  const rotateCases = [
    {path: [38, 2, -1, 5, 17], object: mainFront, value: 31},
    {path: [37, 2, -1, 5, 17], object: mainBack, value: 32},
    {path: [65, -1, 1, 1, 2, -1, 6, 17], object: excallFront, value: 33},
  ];
  for (const {path, object, value} of rotateCases) {
    assert.equal(prop(player, path, value), value);
    assert.equal(object().rotateZ, value);
    assert.equal(prop(player, path), value);
  }
});

test('stage/EXCALL object scale/center/center_rep/clip/color/tonecurve/transparency (prop:38.2.-1.*.12 prop:37.2.-1.*.12 prop:38.2.-1.*.13 prop:37.2.-1.*.13 prop:38.2.-1.*.6 prop:37.2.-1.*.9 prop:38.2.-1.*.9 prop:37.2.-1.*.10 prop:38.2.-1.*.10 prop:38.2.-1.*.23 prop:37.2.-1.*.23 prop:49.-1.*.2.-1.*.28 prop:49.-1.*.2.-1.*.30 prop:49.-1.*.2.-1.*.31 prop:65.-1.*.1.2.-1.*.18 prop:49.-1.*.2.-1.*.18 prop:38.2.-1.*.19 prop:38.2.-1.*.21 prop:38.2.-1.*.109 prop:49.-1.*.2.-1.*.27) compose clamps, axes and color state', async () => {
  const {player} = await objectInteractionPlayer();
  const mainFront = () => player.objects[0].get(5);
  const mainBack = () => player.objects[1].get(5);
  const excallFront = () => player.systemObjects.get(6);

  assert.equal(prop(player, [38, 2, -1, 5, 12], 1500), 1500);
  assert.deepEqual(mainFront().scale, [1500, 1000]);
  assert.equal(prop(player, [38, 2, -1, 5, 12]), 1500);
  assert.equal(prop(player, [37, 2, -1, 5, 12], 1600), 1600);
  assert.deepEqual(mainBack().scale, [1600, 1000]);
  assert.equal(prop(player, [38, 2, -1, 5, 13], 500), 500);
  assert.deepEqual(mainFront().scale, [1500, 500]);
  assert.equal(prop(player, [37, 2, -1, 5, 13], 600), 600);
  assert.deepEqual(mainBack().scale, [1600, 600]);

  assert.equal(prop(player, [38, 2, -1, 5, 6], 123), 123);
  assert.deepEqual(mainFront().center, [123, 0]);
  assert.equal(prop(player, [38, 2, -1, 5, 6]), 123);
  assert.equal(prop(player, [38, 2, -1, 5, 7], 456), 456);
  assert.deepEqual(mainFront().center, [123, 456]);

  assert.equal(prop(player, [37, 2, -1, 5, 9], 111), 111);
  assert.deepEqual(mainBack().centerRep, [111, 0]);
  assert.equal(prop(player, [38, 2, -1, 5, 9], 222), 222);
  assert.deepEqual(mainFront().centerRep, [222, 0]);
  assert.equal(prop(player, [37, 2, -1, 5, 10], 333), 333);
  assert.deepEqual(mainBack().centerRep, [111, 333]);
  assert.equal(prop(player, [38, 2, -1, 5, 10], 444), 444);
  assert.deepEqual(mainFront().centerRep, [222, 444]);

  for (const path of [
    [38, 2, -1, 5, 23],
    [37, 2, -1, 5, 23],
  ]) {
    const page = path[0] === 38 ? mainFront : mainBack;
    assert.equal(prop(player, path), 0);
    assert.equal(prop(player, path, 400), 255);
    assert.equal(page().colorProps.colorRate, 255);
    assert.equal(prop(player, path), 255);
    assert.equal(prop(player, path, -10), 0);
    assert.equal(page().colorProps.colorRate, 0);
    assert.equal(prop(player, path), 0);
    assert.equal(prop(player, path, 123), 123);
    assert.equal(page().colorProps.colorRate, 123);
  }

  assert.equal(prop(player, [49, -1, 0, 2, -1, 5, 28], 77), 77);
  assert.equal(mainBack().colorProps.mono, 77);
  assert.equal(prop(player, [49, -1, 0, 2, -1, 5, 30], 88), 88);
  assert.equal(mainBack().colorProps.bright, 88);
  assert.equal(prop(player, [49, -1, 0, 2, -1, 5, 28]), 77);
  assert.equal(prop(player, [49, -1, 0, 2, -1, 5, 31], 99), 99);
  assert.equal(mainBack().colorProps.dark, 99);
  assert.equal(prop(player, [49, -1, 0, 2, -1, 5, 30]), 88);

  const clipCases = [
    {path: [65, -1, 0, 1, 2, -1, 5, 18], object: mainFront},
    {path: [65, -1, 1, 1, 2, -1, 6, 18], object: excallFront},
    {path: [49, -1, 0, 2, -1, 5, 18], object: mainBack},
    {path: [49, -1, 1, 2, -1, 5, 18], object: mainFront},
  ];
  for (const {path, object} of clipCases) {
    assert.equal(prop(player, path, 5), 1);
    assert.equal(object().clip[0], 1);
    assert.equal(prop(player, path), 1);
    assert.equal(prop(player, path, 0), 0);
    assert.equal(object().clip[0], 0);
    assert.equal(prop(player, path), 0);
  }
  assert.equal(prop(player, [38, 2, -1, 5, 19], 321), 321);
  assert.equal(mainFront().clip[1], 321);
  assert.equal(prop(player, [38, 2, -1, 5, 19]), 321);
  assert.equal(prop(player, [38, 2, -1, 5, 21], 654), 654);
  assert.equal(mainFront().clip[3], 654);
  assert.equal(prop(player, [38, 2, -1, 5, 21]), 654);

  assert.equal(prop(player, [38, 2, -1, 5, 109]), -1);
  assert.equal(prop(player, [38, 2, -1, 5, 109], 4567), 4567);
  assert.equal(mainFront().tonecurveNo, 4567);
  assert.equal(prop(player, [38, 2, -1, 5, 109]), 4567);

  for (const path of [
    [49, -1, 0, 2, -1, 5, 27],
    [49, -1, 1, 2, -1, 5, 27],
  ]) {
    const page = path[2] === 0 ? mainBack : mainFront;
    assert.equal(prop(player, path), 255);
    assert.equal(prop(player, path, 300), 255);
    assert.equal(page().transparency, 255);
    assert.equal(prop(player, path, -5), 0);
    assert.equal(page().transparency, 0);
    assert.equal(prop(player, path, 128), 128);
    assert.equal(page().transparency, 128);
    assert.equal(prop(player, path), 128);
  }
});

test('stage/EXCALL object f[]/tr_rep/x_rep/y_rep sublists (prop:38.2.-1.*.111.-1.* prop:65.-1.*.1.2.-1.*.111.-1.* prop:65.-1.*.2.2.-1.*.111.-1.* prop:38.2.-1.*.141.-1.* prop:38.2.-1.*.54.-1.* prop:49.-1.*.2.-1.*.54.-1.* prop:65.1.2.-1.*.54.-1.* prop:49.-1.*.2.-1.*.63.-1.* prop:38.2.-1.*.63.-1.*) compose allocation, bounds and per-axis storage', async () => {
  const {player} = await objectInteractionPlayer();
  await allocateObjectSubLists(player);
  const mainFront = () => player.objects[0].get(5);
  const mainBack = () => player.objects[1].get(5);
  const excallFront = () => player.systemObjects.get(6);
  const excallBack = () => player.systemBackObjects.get(6);

  const flagsCases = [
    {path: [38, 2, -1, 5, 111, -1, 0], object: mainFront, index: 0, value: 31},
    {path: [65, -1, 0, 1, 2, -1, 5, 111, -1, 1], object: mainFront, index: 1, value: 32},
    {path: [65, -1, 1, 1, 2, -1, 6, 111, -1, 2], object: excallFront, index: 2, value: 33},
    {path: [65, -1, 0, 2, 2, -1, 5, 111, -1, 0], object: mainBack, index: 0, value: 34},
    {path: [65, -1, 1, 2, 2, -1, 6, 111, -1, 1], object: excallBack, index: 1, value: 35},
  ];
  for (const {path, object, index, value} of flagsCases) {
    assert.equal(prop(player, path, value), value);
    assert.equal(object().flags[index], value);
    assert.equal(prop(player, path), value);
    const outOfBounds = [...path.slice(0, -1), 4];
    assert.equal(prop(player, outOfBounds, 9), 0, 'f[] bounds rejects index == length');
    assert.equal(object().flags.length, 4);
    assert.equal(prop(player, outOfBounds), 0);
  }

  assert.equal(prop(player, [38, 2, -1, 5, 141, -1, 0]), 255);
  assert.equal(prop(player, [38, 2, -1, 5, 141, -1, 0], 321), 321);
  assert.equal(mainFront().trOffsets[0], 321);
  assert.equal(prop(player, [38, 2, -1, 5, 141, -1, 0]), 321);
  assert.equal(prop(player, [38, 2, -1, 5, 141, -1, 4], 9), 0);
  assert.equal(mainFront().trOffsets.length, 4);
  assert.equal(prop(player, [38, 2, -1, 5, 141, -1, 4]), 0);

  const xCases = [
    {path: [38, 2, -1, 5, 54, -1, 0], object: mainFront, index: 0, value: 51},
    {path: [49, -1, 0, 2, -1, 5, 54, -1, 1], object: mainBack, index: 1, value: 52},
    {path: [49, -1, 1, 2, -1, 5, 54, -1, 2], object: mainFront, index: 2, value: 53},
    {path: [65, 1, 2, -1, 6, 54, -1, 0], object: excallFront, index: 0, value: 54},
  ];
  for (const {path, object, index, value} of xCases) {
    assert.equal(prop(player, path, value), value);
    assert.equal(object().positionOffsets.x[index], value);
    assert.equal(prop(player, path), value);
    const outOfBounds = [...path.slice(0, -1), 4];
    assert.equal(prop(player, outOfBounds, 9), 0);
    assert.equal(object().positionOffsets.x.length, 4);
  }

  const yCases = [
    {path: [49, -1, 0, 2, -1, 5, 63, -1, 0], object: mainBack, index: 0, value: 61},
    {path: [49, -1, 1, 2, -1, 5, 63, -1, 1], object: mainFront, index: 1, value: 62},
    {path: [38, 2, -1, 5, 63, -1, 2], object: mainFront, index: 2, value: 63},
  ];
  for (const {path, object, index, value} of yCases) {
    assert.equal(prop(player, path, value), value);
    assert.equal(object().positionOffsets.y[index], value);
    assert.equal(prop(player, path), value);
  }
});

test('nested stage child/grandchild properties (prop:38.2.-1.*.93.-1.*.23 prop:38.2.-1.*.93.-1.*.93.-1.*.9) compose restore and clamping', async () => {
  const {player} = await objectInteractionPlayer();
  const parent = player.objects[0].get(5);
  const child = parent.children.get(7);
  assert.ok(child);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 7, 23], 300), 255);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 7, 23]), 255);
  assert.equal(child.colorProps.colorRate, 255);

  const grand = child.children.get(8);
  assert.ok(grand);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 7, 93, -1, 8, 9], 777), 777);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 7, 93, -1, 8, 9]), 777);
  assert.equal(grand.centerRep[0], 777);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 7, 93, -1, 8, 10], 888), 888);
  assert.deepEqual(grand.centerRep, [777, 888]);
});

// Wave 2 Lane 3 slice 3: nested stage/EXCALL child and grandchild properties
// across all stage aliases (38/37 direct, 49 next-stage, 65 zero-alias and
// 65.-1.* alias forms) composed with object creation, sublist allocation,
// command writes, property reads/writes and save/restore.
async function nestedPropertyPlayer() {
  const ctx = await objectInteractionPlayer();
  const {player} = ctx;
  const created = [
    [[37, 2, -1, 5, 93, -1, 7, 38], ['back_child', 1, 20, 30]],
    [[65, 1, 2, -1, 6, 93, -1, 7, 38], ['ef_child', 1, 10, 10]],
    [[65, 1, 2, -1, 6, 93, -1, 7, 93, -1, 8, 38], ['ef_grand', 1, 10, 10]],
    [[65, 2, 2, -1, 6, 93, -1, 7, 38], ['eb_child', 1, 10, 10]],
    [[65, 2, 2, -1, 6, 93, -1, 7, 93, -1, 8, 38], ['eb_grand', 1, 10, 10]],
    [[37, 2, -1, 5, 93, -1, 7, 93, -1, 8, 38], ['back_grand', 1, 10, 10]],
  ];
  for (const [path, args] of created) assert.equal(await cmd(player, path, args), 0);
  const childBases = [
    [38, 2, -1, 5],
    [37, 2, -1, 5],
    [65, 1, 2, -1, 6],
    [65, 2, 2, -1, 6],
  ];
  for (const base of childBases) {
    assert.equal(await cmd(player, [...base, 93, -1, 7, 111, 2], [4]), 0);
    assert.equal(await cmd(player, [...base, 93, -1, 7, 54, 2], [4]), 0);
    assert.equal(await cmd(player, [...base, 93, -1, 7, 63, 2], [4]), 0);
  }
  return ctx;
}

test('nested stage/EXCALL child properties across all stage aliases (prop:65.1.2.-1.*.93.-1.*.1 prop:38.2.-1.*.93.-1.*.1 prop:65.0.-1.*.2.-1.*.93.-1.*.1 prop:37.2.-1.*.93.-1.*.1 prop:49.-1.*.2.-1.*.93.-1.*.1 prop:65.-1.*.2.2.-1.*.93.-1.*.1 prop:38.2.-1.*.93.-1.*.109 prop:37.2.-1.*.93.-1.*.109 prop:49.-1.*.2.-1.*.93.-1.*.12 prop:38.2.-1.*.93.-1.*.12 prop:65.-1.*.1.2.-1.*.93.-1.*.12 prop:37.2.-1.*.93.-1.*.12 prop:38.2.-1.*.93.-1.*.13 prop:37.2.-1.*.93.-1.*.13 prop:38.2.-1.*.93.-1.*.145 prop:65.-1.*.1.2.-1.*.93.-1.*.149 prop:38.2.-1.*.93.-1.*.15 prop:37.2.-1.*.93.-1.*.15 prop:65.-1.*.1.2.-1.*.93.-1.*.152 prop:65.-1.*.1.2.-1.*.93.-1.*.153 prop:37.2.-1.*.93.-1.*.17 prop:38.2.-1.*.93.-1.*.17 prop:65.0.-1.*.2.-1.*.93.-1.*.18 prop:37.2.-1.*.93.-1.*.18 prop:65.0.-1.*.2.-1.*.93.-1.*.19 prop:37.2.-1.*.93.-1.*.19 prop:65.0.-1.*.2.-1.*.93.-1.*.20 prop:37.2.-1.*.93.-1.*.20 prop:65.0.-1.*.2.-1.*.93.-1.*.21 prop:37.2.-1.*.93.-1.*.21 prop:38.2.-1.*.93.-1.*.21 prop:65.0.-1.*.2.-1.*.93.-1.*.22 prop:37.2.-1.*.93.-1.*.22 prop:65.1.2.-1.*.93.-1.*.3 prop:38.2.-1.*.93.-1.*.3 prop:65.0.-1.*.2.-1.*.93.-1.*.3 prop:65.-1.*.1.2.-1.*.93.-1.*.3 prop:49.-1.*.2.-1.*.93.-1.*.3 prop:65.2.2.-1.*.93.-1.*.3 prop:65.1.2.-1.*.93.-1.*.4 prop:38.2.-1.*.93.-1.*.4 prop:49.-1.*.2.-1.*.93.-1.*.4 prop:65.-1.*.1.2.-1.*.93.-1.*.4 prop:37.2.-1.*.93.-1.*.4 prop:65.2.2.-1.*.93.-1.*.4 prop:38.2.-1.*.93.-1.*.46 prop:65.1.2.-1.*.93.-1.*.46 prop:49.-1.*.2.-1.*.93.-1.*.46 prop:65.-1.*.1.2.-1.*.93.-1.*.54.-1.* prop:49.-1.*.2.-1.*.93.-1.*.54.-1.* prop:37.2.-1.*.93.-1.*.54.-1.* prop:65.1.2.-1.*.93.-1.*.54.-1.* prop:37.2.-1.*.93.-1.*.6 prop:38.2.-1.*.93.-1.*.6 prop:65.-1.*.2.2.-1.*.93.-1.*.63.-1.* prop:49.-1.*.2.-1.*.93.-1.*.63.-1.* prop:65.-1.*.1.2.-1.*.93.-1.*.9 prop:38.2.-1.*.93.-1.*.111.-1.* prop:37.2.-1.*.93.-1.*.56) compose creation, list allocation and clamping', async () => {
  const {player} = await nestedPropertyPlayer();
  const mainFrontChild = () => player.objects[0].get(5).children.get(7);
  const mainBackChild = () => player.objects[1].get(5).children.get(7);
  const excallFrontChild = () => player.systemObjects.get(6).children.get(7);
  const excallBackChild = () => player.systemBackObjects.get(6).children.get(7);

  const patternCases = [
    {path: [65, 1, 2, -1, 6, 93, -1, 7, 1], object: excallFrontChild, value: 101},
    {path: [38, 2, -1, 5, 93, -1, 7, 1], object: mainFrontChild, value: 102},
    {path: [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 1], object: excallFrontChild, value: 103},
    {path: [37, 2, -1, 5, 93, -1, 7, 1], object: mainBackChild, value: 104},
    {path: [49, -1, 1, 2, -1, 5, 93, -1, 7, 1], object: mainFrontChild, value: 105},
    {path: [65, -1, 1, 2, 2, -1, 6, 93, -1, 7, 1], object: excallBackChild, value: 106},
  ];
  for (const {path, object, value} of patternCases) {
    const layerBefore = object().layer ?? 0;
    assert.equal(prop(player, path, value), value);
    assert.equal(object().pattern, value);
    assert.equal(object().layer ?? 0, layerBefore);
    assert.equal(prop(player, path), value);
  }

  const toneCases = [
    {path: [38, 2, -1, 5, 93, -1, 7, 109], object: mainFrontChild, value: 4568},
    {path: [37, 2, -1, 5, 93, -1, 7, 109], object: mainBackChild, value: 4569},
  ];
  for (const {path, object, value} of toneCases) {
    assert.equal(prop(player, path), -1);
    assert.equal(prop(player, path, value), value);
    assert.equal(object().tonecurveNo, value);
    assert.equal(prop(player, path), value);
  }

  const scaleXCases = [
    {path: [49, -1, 1, 2, -1, 5, 93, -1, 7, 12], object: mainFrontChild, value: 1212},
    {path: [38, 2, -1, 5, 93, -1, 7, 12], object: mainFrontChild, value: 1213},
    {path: [65, -1, 0, 1, 2, -1, 5, 93, -1, 7, 12], object: mainFrontChild, value: 1214},
    {path: [37, 2, -1, 5, 93, -1, 7, 12], object: mainBackChild, value: 1215},
  ];
  for (const {path, object, value} of scaleXCases) {
    assert.equal(prop(player, path, value), value);
    assert.equal(object().scale?.[0], value);
    assert.equal(prop(player, path), value);
  }

  const scaleYCases = [
    {path: [38, 2, -1, 5, 93, -1, 7, 13], object: mainFrontChild, value: 1313},
    {path: [37, 2, -1, 5, 93, -1, 7, 13], object: mainBackChild, value: 1314},
  ];
  for (const {path, object, value} of scaleYCases) {
    assert.equal(prop(player, path, value), value);
    assert.equal(object().scale?.[1], value);
    assert.equal(prop(player, path), value);
  }

  const maskPath = [38, 2, -1, 5, 93, -1, 7, 145];
  assert.equal(prop(player, maskPath), -1);
  assert.equal(prop(player, maskPath, 17), 17);
  assert.equal(mainFrontChild().mask, 17);
  assert.equal(prop(player, maskPath), 17);

  const sourceClipPath = [65, -1, 0, 1, 2, -1, 5, 93, -1, 7, 149];
  assert.equal(prop(player, sourceClipPath), 0);
  assert.equal(prop(player, sourceClipPath, 1), 1);
  assert.equal(mainFrontChild().sourceClipEnabled, true);
  assert.equal(prop(player, sourceClipPath), 1);
  assert.equal(prop(player, sourceClipPath, 0), 0);
  assert.equal(mainFrontChild().sourceClipEnabled, false);

  const rotateXCases = [
    {path: [38, 2, -1, 5, 93, -1, 7, 15], object: mainFrontChild, value: 1515},
    {path: [37, 2, -1, 5, 93, -1, 7, 15], object: mainBackChild, value: 1516},
  ];
  for (const {path, object, value} of rotateXCases) {
    assert.equal(prop(player, path, value), value);
    assert.equal(object().rotateX, value);
    assert.equal(prop(player, path), value);
  }

  const boundsIdx2Path = [65, -1, 0, 1, 2, -1, 5, 93, -1, 7, 152];
  assert.equal(prop(player, boundsIdx2Path, 1522), 1522);
  assert.equal(mainFrontChild().sourceClipBounds?.[2], 1522);
  assert.equal(mainFrontChild().sourceClipBounds?.[1], 0);
  assert.equal(prop(player, boundsIdx2Path), 1522);

  const boundsIdx3Path = [65, -1, 0, 1, 2, -1, 5, 93, -1, 7, 153];
  assert.equal(prop(player, boundsIdx3Path, 1533), 1533);
  assert.equal(mainFrontChild().sourceClipBounds?.[3], 1533);
  assert.equal(mainFrontChild().sourceClipBounds?.[2], 1522);
  assert.equal(prop(player, boundsIdx3Path), 1533);

  const rotateZCases = [
    {path: [37, 2, -1, 5, 93, -1, 7, 17], object: mainBackChild, value: 1717},
    {path: [38, 2, -1, 5, 93, -1, 7, 17], object: mainFrontChild, value: 1718},
  ];
  for (const {path, object, value} of rotateZCases) {
    assert.equal(prop(player, path, value), value);
    assert.equal(object().rotateZ, value);
    assert.equal(prop(player, path), value);
  }

  const clipUseCases = [
    {path: [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 18], object: excallFrontChild},
    {path: [37, 2, -1, 5, 93, -1, 7, 18], object: mainBackChild},
  ];
  for (const {path, object} of clipUseCases) {
    assert.equal(prop(player, path, 5), 1);
    assert.equal(object().clip[0], 1);
    assert.equal(prop(player, path), 1);
    assert.equal(prop(player, path, 0), 0);
    assert.equal(object().clip[0], 0);
  }

  const clipLeftCases = [
    {path: [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 19], object: excallFrontChild, value: 1919},
    {path: [37, 2, -1, 5, 93, -1, 7, 19], object: mainBackChild, value: 1920},
  ];
  for (const {path, object, value} of clipLeftCases) {
    assert.equal(prop(player, path, value), value);
    assert.equal(object().clip[1], value);
    assert.equal(prop(player, path), value);
  }

  const clipTopCases = [
    {path: [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 20], object: excallFrontChild, value: 2020},
    {path: [37, 2, -1, 5, 93, -1, 7, 20], object: mainBackChild, value: 2021},
  ];
  for (const {path, object, value} of clipTopCases) {
    assert.equal(prop(player, path, value), value);
    assert.equal(object().clip[2], value);
    assert.equal(prop(player, path), value);
  }

  const clipRightCases = [
    {path: [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 21], object: excallFrontChild, value: 2121},
    {path: [37, 2, -1, 5, 93, -1, 7, 21], object: mainBackChild, value: 2122},
    {path: [38, 2, -1, 5, 93, -1, 7, 21], object: mainFrontChild, value: 2123},
  ];
  for (const {path, object, value} of clipRightCases) {
    assert.equal(prop(player, path, value), value);
    assert.equal(object().clip[3], value);
    assert.equal(prop(player, path), value);
  }

  const clipBottomCases = [
    {path: [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 22], object: excallFrontChild, value: 2222},
    {path: [37, 2, -1, 5, 93, -1, 7, 22], object: mainBackChild, value: 2223},
  ];
  for (const {path, object, value} of clipBottomCases) {
    assert.equal(prop(player, path, value), value);
    assert.equal(object().clip[4], value);
    assert.equal(prop(player, path), value);
  }

  const xCases = [
    {path: [65, 1, 2, -1, 6, 93, -1, 7, 3], object: excallFrontChild, value: 310},
    {path: [38, 2, -1, 5, 93, -1, 7, 3], object: mainFrontChild, value: 311},
    {path: [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 3], object: excallFrontChild, value: 312},
    {path: [65, -1, 0, 1, 2, -1, 5, 93, -1, 7, 3], object: mainFrontChild, value: 313},
    {path: [49, -1, 1, 2, -1, 5, 93, -1, 7, 3], object: mainFrontChild, value: 314},
    {path: [65, 2, 2, -1, 6, 93, -1, 7, 3], object: excallBackChild, value: 315},
  ];
  for (const {path, object, value} of xCases) {
    const yBefore = object().y;
    assert.equal(prop(player, path, value), value);
    assert.equal(object().x, value);
    assert.equal(object().y, yBefore);
    assert.equal(prop(player, path), value);
  }

  const yCases = [
    {path: [65, 1, 2, -1, 6, 93, -1, 7, 4], object: excallFrontChild, value: 401},
    {path: [38, 2, -1, 5, 93, -1, 7, 4], object: mainFrontChild, value: 402},
    {path: [49, -1, 1, 2, -1, 5, 93, -1, 7, 4], object: mainFrontChild, value: 403},
    {path: [65, -1, 0, 1, 2, -1, 5, 93, -1, 7, 4], object: mainFrontChild, value: 404},
    {path: [37, 2, -1, 5, 93, -1, 7, 4], object: mainBackChild, value: 405},
    {path: [65, 2, 2, -1, 6, 93, -1, 7, 4], object: excallBackChild, value: 406},
  ];
  for (const {path, object, value} of yCases) {
    const xBefore = object().x;
    assert.equal(prop(player, path, value), value);
    assert.equal(object().y, value);
    assert.equal(object().x, xBefore);
    assert.equal(prop(player, path), value);
  }

  const blendCases = [
    {path: [38, 2, -1, 5, 93, -1, 7, 46], object: mainFrontChild},
    {path: [65, 1, 2, -1, 6, 93, -1, 7, 46], object: excallFrontChild},
    {path: [49, -1, 1, 2, -1, 5, 93, -1, 7, 46], object: mainFrontChild},
  ];
  for (const {path, object} of blendCases) {
    assert.equal(prop(player, path, 9), 4);
    assert.equal(object().blend, 4);
    assert.equal(prop(player, path), 4);
    assert.equal(prop(player, path, -3), 0);
    assert.equal(object().blend, 0);
  }

  const xRepCases = [
    {path: [65, -1, 0, 1, 2, -1, 5, 93, -1, 7, 54, -1, 0], object: mainFrontChild, value: 5410},
    {path: [49, -1, 1, 2, -1, 5, 93, -1, 7, 54, -1, 0], object: mainFrontChild, value: 5411},
    {path: [37, 2, -1, 5, 93, -1, 7, 54, -1, 0], object: mainBackChild, value: 5412},
    {path: [65, 1, 2, -1, 6, 93, -1, 7, 54, -1, 0], object: excallFrontChild, value: 5413},
  ];
  for (const {path, object, value} of xRepCases) {
    assert.equal(prop(player, path, value), value);
    assert.equal(object().positionOffsets?.x?.[0], value);
    assert.equal(prop(player, path), value);
  }

  const centerXCases = [
    {path: [37, 2, -1, 5, 93, -1, 7, 6], object: mainBackChild, value: 601},
    {path: [38, 2, -1, 5, 93, -1, 7, 6], object: mainFrontChild, value: 602},
  ];
  for (const {path, object, value} of centerXCases) {
    assert.equal(prop(player, path, value), value);
    assert.equal(object().center?.[0], value);
    assert.equal(prop(player, path), value);
  }

  const yRepCases = [
    {path: [65, -1, 1, 2, 2, -1, 6, 93, -1, 7, 63, -1, 0], object: excallBackChild, value: 6310},
    {path: [49, -1, 1, 2, -1, 5, 93, -1, 7, 63, -1, 0], object: mainFrontChild, value: 6311},
  ];
  for (const {path, object, value} of yRepCases) {
    assert.equal(prop(player, path, value), value);
    assert.equal(object().positionOffsets?.y?.[0], value);
    assert.equal(prop(player, path), value);
  }

  const centerRepXAlias = [65, -1, 0, 1, 2, -1, 5, 93, -1, 7, 9];
  assert.equal(prop(player, centerRepXAlias, 910), 910);
  assert.equal(mainFrontChild().centerRep?.[0], 910);
  assert.equal(prop(player, centerRepXAlias), 910);

  const flagsPath = [38, 2, -1, 5, 93, -1, 7, 111, -1, 0];
  assert.equal(prop(player, flagsPath), 0);
  assert.equal(prop(player, flagsPath, 777), 777);
  assert.equal(mainFrontChild().flags[0], 777);
  assert.equal(prop(player, flagsPath), 777);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 7, 111, -1, 4], 9), 0);
  assert.equal(mainFrontChild().flags.length, 4);

  const wipePath = [37, 2, -1, 5, 93, -1, 7, 56];
  assert.equal(prop(player, wipePath, 1), 1);
  assert.equal(mainBackChild().wipeCopy, true);
  assert.equal(prop(player, wipePath), 1);
  assert.equal(prop(player, wipePath, 0), 0);
  assert.equal(mainBackChild().wipeCopy, false);
  assert.equal(prop(player, wipePath), 0);
});

test('nested stage/EXCALL grandchild properties compose save/restore (prop:49.-1.*.2.-1.*.93.-1.*.93.-1.*.0 prop:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.1 prop:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.1 prop:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.1 prop:37.2.-1.*.93.-1.*.93.-1.*.1 prop:38.2.-1.*.93.-1.*.93.-1.*.10)', async () => {
  const {player} = await nestedPropertyPlayer();
  const mainFrontGrand = () => player.objects[0].get(5).children.get(7).children.get(8);
  const mainBackGrand = () => player.objects[1].get(5).children.get(7).children.get(8);
  const excallFrontGrand = () => player.systemObjects.get(6).children.get(7).children.get(8);
  const mainFrontChild = () => player.objects[0].get(5).children.get(7);

  const visiblePath = [49, -1, 1, 2, -1, 5, 93, -1, 7, 93, -1, 8, 0];
  assert.equal(prop(player, visiblePath, 0), 0);
  assert.equal(mainFrontGrand().visible, false);
  assert.equal(prop(player, visiblePath, 7), 1);
  assert.equal(mainFrontGrand().visible, true);
  assert.equal(prop(player, visiblePath), 1);

  const grandPatternCases = [
    {path: [65, -1, 0, 1, 2, -1, 5, 93, -1, 7, 93, -1, 8, 1], object: mainFrontGrand, value: 811},
    {path: [65, -1, 0, 2, 2, -1, 5, 93, -1, 7, 93, -1, 8, 1], object: mainBackGrand, value: 812},
    {path: [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 93, -1, 8, 1], object: excallFrontGrand, value: 813},
    {path: [37, 2, -1, 5, 93, -1, 7, 93, -1, 8, 1], object: mainBackGrand, value: 814},
  ];
  for (const {path, object, value} of grandPatternCases) {
    const xBefore = object().x;
    assert.equal(prop(player, path, value), value);
    assert.equal(object().pattern, value);
    assert.equal(object().x, xBefore);
    assert.equal(prop(player, path), value);
  }

  const centerRepYPath = [38, 2, -1, 5, 93, -1, 7, 93, -1, 8, 10];
  assert.equal(prop(player, centerRepYPath, 1010), 1010);
  assert.equal(mainFrontGrand().centerRep?.[1], 1010);
  assert.equal(prop(player, centerRepYPath), 1010);

  const savedChildPattern = prop(player, [38, 2, -1, 5, 93, -1, 7, 1]);
  const savedGrandPattern = prop(player, [38, 2, -1, 5, 93, -1, 7, 93, -1, 8, 1]);
  const savedBackY = prop(player, [37, 2, -1, 5, 93, -1, 7, 4]);
  const savedGrandCenterRep = prop(player, [38, 2, -1, 5, 93, -1, 7, 93, -1, 8, 10]);
  const snap = JSON.parse(JSON.stringify(player.captureSave(false, false)));
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 7, 1], 991), 991);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 7, 93, -1, 8, 1], 992), 992);
  assert.equal(prop(player, [37, 2, -1, 5, 93, -1, 7, 4], 993), 993);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 7, 93, -1, 8, 10], 994), 994);
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 7, 1]), savedChildPattern);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 7, 93, -1, 8, 1]), savedGrandPattern);
  assert.equal(prop(player, [37, 2, -1, 5, 93, -1, 7, 4]), savedBackY);
  assert.equal(
    prop(player, [38, 2, -1, 5, 93, -1, 7, 93, -1, 8, 10]),
    savedGrandCenterRep,
  );
  assert.ok(mainFrontChild().children.get(8), 'nested grandchild survives restore');
});

// Wave 2 Lane 3 slice 4: deep nested (great-grandchild) stage/EXCALL object
// properties across direct/aliased stage paths composed with object creation,
// sublist allocation, clamping, descriptor preservation and save/restore.
async function deepNestedPropertyPlayer() {
  const ctx = await nestedPropertyPlayer();
  const {player} = ctx;
  for (const base of [
    [38, 2, -1, 5],
    [37, 2, -1, 5],
    [65, 1, 2, -1, 6],
    [65, 2, 2, -1, 6],
  ]) {
    assert.equal(
      await cmd(player, [...base, 93, -1, 7, 93, -1, 8, 93, -1, 9, 38], ['deep', 1, 70, 80]),
      0,
      'great-grandchild create',
    );
  }
  assert.equal(
    await cmd(player, [37, 2, -1, 5, 93, -1, 7, 141, 2], [4]),
    0,
    'child tr_rep resize',
  );
  return ctx;
}

test('deep stage/EXCALL grandchild properties (prop:38.2.-1.*.93.-1.*.93.-1.*.12 prop:38.2.-1.*.93.-1.*.93.-1.*.13 prop:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.2 prop:49.-1.*.2.-1.*.93.-1.*.93.-1.*.27 prop:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.3 prop:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.3 prop:38.2.-1.*.93.-1.*.93.-1.*.3 prop:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.3 prop:38.2.-1.*.93.-1.*.93.-1.*.4 prop:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.4 prop:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.4 prop:38.2.-1.*.93.-1.*.93.-1.*.46 prop:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.56 prop:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.6 prop:38.2.-1.*.93.-1.*.63.-1.* prop:38.2.-1.*.93.-1.*.93.-1.*.56) compose aliases, clamping and reads', async () => {
  const {player} = await deepNestedPropertyPlayer();
  const mainFrontChild = () => player.objects[0].get(5).children.get(7);
  const mainFrontGrand = () => mainFrontChild().children.get(8);
  const excallFrontGrand = () => player.systemObjects.get(6).children.get(7).children.get(8);
  const excallBackGrand = () => player.systemBackObjects.get(6).children.get(7).children.get(8);

  const grandScaleX = [38, 2, -1, 5, 93, -1, 7, 93, -1, 8, 12];
  assert.equal(prop(player, grandScaleX, 1234), 1234);
  assert.deepEqual(mainFrontGrand().scale, [1234, 1000]);
  assert.equal(prop(player, grandScaleX), 1234);

  const grandScaleY = [38, 2, -1, 5, 93, -1, 7, 93, -1, 8, 13];
  assert.equal(prop(player, grandScaleY, 567), 567);
  assert.deepEqual(mainFrontGrand().scale, [1234, 567]);
  assert.equal(prop(player, grandScaleY), 567);

  const grandLayer = [65, -1, 1, 2, 2, -1, 6, 93, -1, 7, 93, -1, 8, 2];
  const layerPatternBefore = excallBackGrand().pattern ?? 0;
  assert.equal(prop(player, grandLayer, 333), 333);
  assert.equal(excallBackGrand().layer, 333);
  assert.equal(excallBackGrand().pattern ?? 0, layerPatternBefore);
  assert.equal(prop(player, grandLayer), 333);

  const grandTransparency = [49, -1, 1, 2, -1, 5, 93, -1, 7, 93, -1, 8, 27];
  assert.equal(prop(player, grandTransparency, 300), 255);
  assert.equal(mainFrontGrand().transparency, 255);
  assert.equal(prop(player, grandTransparency), 255);
  assert.equal(prop(player, grandTransparency, -7), 0);
  assert.equal(mainFrontGrand().transparency, 0);
  assert.equal(prop(player, grandTransparency), 0);

  const grandXCases = [
    {
      path: [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 93, -1, 8, 3],
      get: excallFrontGrand,
      value: 310,
    },
    {
      path: [65, -1, 1, 1, 2, -1, 6, 93, -1, 7, 93, -1, 8, 3],
      get: excallFrontGrand,
      value: 311,
    },
    {
      path: [38, 2, -1, 5, 93, -1, 7, 93, -1, 8, 3],
      get: mainFrontGrand,
      value: 312,
    },
    {
      path: [65, -1, 1, 2, 2, -1, 6, 93, -1, 7, 93, -1, 8, 3],
      get: excallBackGrand,
      value: 313,
    },
  ];
  for (const {path, get, value} of grandXCases) {
    const yBefore = get().y ?? 0;
    assert.equal(prop(player, path, value), value);
    assert.equal(get().x, value);
    assert.equal(get().y ?? 0, yBefore);
    assert.equal(prop(player, path), value);
  }

  const grandYCases = [
    {
      path: [38, 2, -1, 5, 93, -1, 7, 93, -1, 8, 4],
      get: mainFrontGrand,
      value: 401,
    },
    {
      path: [65, -1, 1, 1, 2, -1, 6, 93, -1, 7, 93, -1, 8, 4],
      get: excallFrontGrand,
      value: 402,
    },
    {
      path: [65, -1, 1, 2, 2, -1, 6, 93, -1, 7, 93, -1, 8, 4],
      get: excallBackGrand,
      value: 403,
    },
  ];
  for (const {path, get, value} of grandYCases) {
    const xBefore = get().x ?? 0;
    assert.equal(prop(player, path, value), value);
    assert.equal(get().y, value);
    assert.equal(get().x ?? 0, xBefore);
    assert.equal(prop(player, path), value);
  }

  const grandBlend = [38, 2, -1, 5, 93, -1, 7, 93, -1, 8, 46];
  assert.equal(prop(player, grandBlend, 9), 4);
  assert.equal(mainFrontGrand().blend, 4);
  assert.equal(prop(player, grandBlend), 4);
  assert.equal(prop(player, grandBlend, -3), 0);
  assert.equal(mainFrontGrand().blend, 0);
  assert.equal(prop(player, grandBlend), 0);

  const grandWipeBack = [65, -1, 1, 2, 2, -1, 6, 93, -1, 7, 93, -1, 8, 56];
  assert.equal(prop(player, grandWipeBack, 1), 1);
  assert.equal(excallBackGrand().wipeCopy, true);
  assert.equal(prop(player, grandWipeBack), 1);
  assert.equal(prop(player, grandWipeBack, 0), 0);
  assert.equal(excallBackGrand().wipeCopy, false);
  assert.equal(prop(player, grandWipeBack), 0);

  const grandWipeFront = [38, 2, -1, 5, 93, -1, 7, 93, -1, 8, 56];
  assert.equal(prop(player, grandWipeFront, 1), 1);
  assert.equal(mainFrontGrand().wipeCopy, true);
  assert.equal(prop(player, grandWipeFront), 1);
  assert.equal(prop(player, grandWipeFront, 0), 0);
  assert.equal(mainFrontGrand().wipeCopy, false);
  assert.equal(prop(player, grandWipeFront), 0);

  const grandCenterX = [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 93, -1, 8, 6];
  const grandCenterYBefore = excallFrontGrand().center?.[1] ?? 0;
  assert.equal(prop(player, grandCenterX, 456), 456);
  assert.equal(excallFrontGrand().center?.[0], 456);
  assert.equal(excallFrontGrand().center?.[1] ?? 0, grandCenterYBefore);
  assert.equal(prop(player, grandCenterX), 456);

  const childYRep = [38, 2, -1, 5, 93, -1, 7, 63, -1, 0];
  const childXRepBefore = mainFrontChild().positionOffsets?.x?.[0] ?? 0;
  assert.equal(prop(player, childYRep, 631), 631);
  assert.equal(mainFrontChild().positionOffsets.y[0], 631);
  assert.equal(mainFrontChild().positionOffsets.x?.[0] ?? 0, childXRepBefore);
  assert.equal(prop(player, childYRep), 631);

  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 7, 93, -1, 8, 63, 2], [2]), 0);
  const grandYRep = [38, 2, -1, 5, 93, -1, 7, 93, -1, 8, 63, -1, 0];
  const grandXRepBefore = mainFrontGrand().positionOffsets?.x?.[0] ?? 0;
  assert.equal(prop(player, grandYRep, 632), 632);
  assert.equal(mainFrontGrand().positionOffsets.y[0], 632);
  assert.equal(mainFrontGrand().positionOffsets.x?.[0] ?? 0, grandXRepBefore);
  assert.equal(prop(player, grandYRep), 632);
});

test('deep stage/EXCALL great-grandchild properties and sublists (prop:65.0.-1.*.2.-1.*.93.-1.*.54.-1.* prop:49.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.0 prop:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.1 prop:37.2.-1.*.93.-1.*.93.-1.*.93.-1.*.1 prop:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.12 prop:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.13 prop:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.2 prop:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.93.-1.*.46 prop:49.-1.*.2.-1.*.0 prop:37.2.-1.*.93.-1.*.141.-1.* prop:38.2.-1.*.93.-1.*.93.-1.*.152) compose allocation, axes and restoration', async () => {
  const {player} = await deepNestedPropertyPlayer();
  const mainFront = () => player.objects[0].get(5);
  const mainBack = () => player.objects[1].get(5);
  const mainFrontChild = () => mainFront().children.get(7);
  const mainFrontGrand = () => mainFrontChild().children.get(8);
  const mainFrontGreat = () => mainFrontGrand().children.get(9);
  const mainBackChild = () => mainBack().children.get(7);
  const mainBackGrand = () => mainBackChild().children.get(8);
  const mainBackGreat = () => mainBackGrand().children.get(9);
  const excallFrontChild = () => player.systemObjects.get(6).children.get(7);
  const excallFrontGreat = () =>
    excallFrontChild().children.get(8).children.get(9);
  const excallBackGreat = () =>
    player.systemBackObjects.get(6).children.get(7).children.get(8).children.get(9);

  const childXRep = [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 54, -1, 0];
  assert.equal(prop(player, childXRep, 541), 541);
  assert.equal(excallFrontChild().positionOffsets.x[0], 541);
  assert.equal(prop(player, childXRep), 541);

  assert.equal(await cmd(player, [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 93, -1, 8, 54, 2], [2]), 0);
  const grandExcallXRep = [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 93, -1, 8, 54, -1, 0];
  assert.equal(prop(player, grandExcallXRep, 542), 542);
  assert.equal(excallFrontChild().children.get(8).positionOffsets.x[0], 542);
  assert.equal(prop(player, grandExcallXRep), 542);

  const greatFrontWipeCopy = [38, 2, -1, 5, 93, -1, 7, 93, -1, 8, 93, -1, 9, 56];
  assert.equal(prop(player, greatFrontWipeCopy, 1), 1);
  assert.equal(mainFrontGreat().wipeCopy, true);
  assert.equal(prop(player, greatFrontWipeCopy), 1);

  const greatVisible = [49, -1, 1, 2, -1, 5, 93, -1, 7, 93, -1, 8, 93, -1, 9, 0];
  assert.equal(prop(player, greatVisible, 0), 0);
  assert.equal(mainFrontGreat().visible, false);
  assert.equal(prop(player, greatVisible, 7), 1);
  assert.equal(mainFrontGreat().visible, true);
  assert.equal(prop(player, greatVisible), 1);

  const greatPatternCases = [
    {
      path: [38, 2, -1, 5, 93, -1, 7, 93, -1, 8, 93, -1, 9, 1],
      get: mainFrontGreat,
      value: 811,
    },
    {
      path: [37, 2, -1, 5, 93, -1, 7, 93, -1, 8, 93, -1, 9, 1],
      get: mainBackGreat,
      value: 812,
    },
  ];
  for (const {path, get, value} of greatPatternCases) {
    const layerBefore = get().layer ?? 0;
    assert.equal(prop(player, path, value), value);
    assert.equal(get().pattern, value);
    assert.equal(get().layer ?? 0, layerBefore);
    assert.equal(prop(player, path), value);
  }

  const greatScaleX = [65, -1, 0, 1, 2, -1, 5, 93, -1, 7, 93, -1, 8, 93, -1, 9, 12];
  assert.equal(prop(player, greatScaleX, 1212), 1212);
  assert.equal(mainFrontGreat().scale?.[0], 1212);
  assert.equal(prop(player, greatScaleX), 1212);

  const greatScaleY = [65, -1, 1, 1, 2, -1, 6, 93, -1, 7, 93, -1, 8, 93, -1, 9, 13];
  assert.equal(prop(player, greatScaleY, 1313), 1313);
  assert.equal(excallFrontGreat().scale?.[1], 1313);
  assert.equal(prop(player, greatScaleY), 1313);

  const greatLayer = [38, 2, -1, 5, 93, -1, 7, 93, -1, 8, 93, -1, 9, 2];
  const greatPatternBefore = mainFrontGreat().pattern ?? 0;
  assert.equal(prop(player, greatLayer, 902), 902);
  assert.equal(mainFrontGreat().layer, 902);
  assert.equal(mainFrontGreat().pattern ?? 0, greatPatternBefore);
  assert.equal(prop(player, greatLayer), 902);

  const greatBlend = [
    65, -1, 1, 2, 2, -1, 6, 93, -1, 7, 93, -1, 8, 93, -1, 9, 46,
  ];
  assert.equal(prop(player, greatBlend, 99), 4);
  assert.equal(excallBackGreat().blend, 4);
  assert.equal(prop(player, greatBlend), 4);
  assert.equal(prop(player, greatBlend, -8), 0);
  assert.equal(excallBackGreat().blend, 0);
  assert.equal(prop(player, greatBlend), 0);

  const mainFrontVisible = [49, -1, 1, 2, -1, 5, 0];
  assert.equal(prop(player, mainFrontVisible, 0), 0);
  assert.equal(mainFront().visible, false);
  assert.equal(prop(player, mainFrontVisible, 5), 1);
  assert.equal(mainFront().visible, true);
  assert.equal(prop(player, mainFrontVisible), 1);

  const mainBackVisible = [49, -1, 0, 2, -1, 5, 0];
  assert.equal(prop(player, mainBackVisible, 0), 0);
  assert.equal(mainBack().visible, false);
  assert.equal(prop(player, mainBackVisible, 3), 1);
  assert.equal(mainBack().visible, true);
  assert.equal(prop(player, mainBackVisible), 1);

  const childTrRep = [37, 2, -1, 5, 93, -1, 7, 141, -1, 0];
  assert.equal(prop(player, childTrRep), 255);
  assert.equal(prop(player, childTrRep, 7321), 7321);
  assert.equal(mainBackChild().trOffsets[0], 7321);
  assert.equal(prop(player, childTrRep), 7321);
  assert.equal(prop(player, [37, 2, -1, 5, 93, -1, 7, 141, -1, 4], 9), 0);
  assert.equal(mainBackChild().trOffsets.length, 4);
  assert.equal(prop(player, [37, 2, -1, 5, 93, -1, 7, 141, -1, 4]), 0);

  const childBounds2 = [38, 2, -1, 5, 93, -1, 7, 152];
  assert.equal(prop(player, childBounds2), 0);
  assert.equal(prop(player, childBounds2, 1522), 1522);
  assert.equal(mainFrontChild().sourceClipBounds?.[2], 1522);
  assert.equal(mainFrontChild().sourceClipBounds?.[1], 0);
  assert.equal(prop(player, childBounds2), 1522);
});

test('syscom commands 63.0/63.1/63.11/63.12/63.106/63.117/63.119/63.125/63.207/63.329 compose system scenes, toggles, message buttons and history state (cmd:63.0 cmd:63.1 cmd:63.11 cmd:63.12 cmd:63.106 cmd:63.117 cmd:63.119 cmd:63.125 cmd:63.207 cmd:63.329)', async () => {
  const {player, calls} = makePlayer({
    CANCEL_SCENE: '"sys_cancel", 5',
    SAVE_SCENE: '"sys_save", 3',
    'CONFIG.SKIP_WIPE_ANIME.ONOFF': '1',
    'CONFIG.WHEEL_NEXT_MESSAGE.ONOFF': '0',
    'CONFIG.SKIP_UNREAD_MESSAGE.ONOFF': '0',
  });
  const scenes = [];
  player.vm.callScene = async (scene, entry) => {
    scenes.push([scene, entry]);
  };
  assert.equal(await cmd(player, [63, 0]), 0);
  assert.equal(await cmd(player, [63, 1]), 0);
  assert.deepEqual(scenes, [
    ['sys_cancel', 5],
    ['sys_save', 3],
  ]);
  assert.equal(player.systemCallDepth, 0);

  // Message button global enables (11) and disables (12), plus bounded ids.
  assert.equal(await cmd(player, [63, 12]), 0);
  assert.equal(player.messageButtonsEnabled, false);
  assert.equal(await cmd(player, [63, 11]), 0);
  assert.equal(player.messageButtonsEnabled, true);
  player.disabledMessageButtons.clear();
  assert.equal(await cmd(player, [63, 12], [5]), 0);
  assert.equal(player.disabledMessageButtons.has(5), true);
  assert.equal(await cmd(player, [63, 12], [256]), 0);
  assert.equal(player.disabledMessageButtons.has(256), false);
  assert.equal(await cmd(player, [63, 11], [5]), 0);
  assert.equal(player.disabledMessageButtons.has(5), false);

  // Voice duck enabled reset (106) restores the configured default and re-applies.
  assert.equal(await cmd(player, [63, 97], [0]), 0);
  assert.equal(await cmd(player, [63, 98]), 0);
  assert.equal(player.playback.voiceDuckEnabled, false);
  player.playbackDefaults.voiceDuckEnabled = true;
  calls.voiceDuck.length = 0;
  assert.equal(await cmd(player, [63, 106]), 0);
  assert.equal(await cmd(player, [63, 98]), 1);
  assert.equal(player.playback.voiceDuckEnabled, true);
  assert.equal(calls.voiceDuck.at(-1), player.playback.voiceDuckLevel);

  // WHEEL_NEXT_MESSAGE_ONOFF (119 set / 120 reset / 121 get).
  assert.equal(await cmd(player, [63, 121]), 0);
  assert.equal(await cmd(player, [63, 119], [1]), 0);
  assert.equal(await cmd(player, [63, 121]), 1);
  const storedAfterWheel = JSON.parse(
    globalThis.localStorage.getItem(player.game.saveKey + ':options'),
  );
  assert.equal(storedAfterWheel.WHEEL_NEXT_MESSAGE_ONOFF, true);
  assert.equal(await cmd(player, [63, 120]), 0);
  assert.equal(await cmd(player, [63, 121]), 0);

  // SKIP_WIPE_ANIME_ONOFF (117 reset restores Gameexe default).
  assert.equal(await cmd(player, [63, 118]), 1);
  assert.equal(await cmd(player, [63, 116], [0]), 0);
  assert.equal(await cmd(player, [63, 118]), 0);
  assert.equal(await cmd(player, [63, 117]), 0);
  assert.equal(await cmd(player, [63, 118]), 1);

  // SKIP_UNREAD_MESSAGE_ONOFF (125 set / 126 reset / 127 get).
  assert.equal(await cmd(player, [63, 127]), 0);
  assert.equal(await cmd(player, [63, 125], [1]), 0);
  assert.equal(await cmd(player, [63, 127]), 1);
  assert.equal(await cmd(player, [63, 126]), 0);
  assert.equal(await cmd(player, [63, 127]), 0);

  // Auto-skip flag set (207) and queried (208); reset member 5 clears it.
  assert.equal(await cmd(player, [63, 207], [1]), 0);
  assert.equal(await cmd(player, [63, 208]), 1);
  assert.equal(await cmd(player, [63, 207], [0]), 0);
  assert.equal(await cmd(player, [63, 208]), 0);
  assert.equal(await cmd(player, [63, 207], [1]), 0);
  assert.equal(await cmd(player, [63, 5]), 0);
  assert.equal(await cmd(player, [63, 208]), 0);

  // History-open query (329) mirrors the live history flag.
  player.historyOpen = true;
  assert.equal(await cmd(player, [63, 329]), 1);
  player.historyOpen = false;
  assert.equal(await cmd(player, [63, 329]), 0);
  player.historyOpen = 1;
  assert.equal(await cmd(player, [63, 329]), 1);
});

// Wave 2 Lane 3 slice 5: syscom-commands / audio-dispatch stateful interaction
// and targeted semantic mutation coverage for the objprop-syscom-audio lane.
test('syscom quick-save family (cmd:63.168 cmd:63.169 cmd:63.18 cmd:63.249 cmd:63.19 cmd:63.65 cmd:63.22 cmd:63.66 cmd:63.128 cmd:63.20 cmd:63.256 cmd:63.78 cmd:63.179 cmd:63.185 cmd:63.182 cmd:63.183) composes save slots, VM intlists and host-scene loads', async () => {
  const {player} = makePlayer();
  assert.equal(await cmd(player, [63, 168]), 5, 'QUICK_SAVE.CNT=5');

  // Normal slot 2 via save (249), quick slot 0 via quick_save (18).
  player.savePoint = {
    version: 1,
    title: 'NormalPoint',
    customValues: [5, 6, 7],
    timestamp: 1000,
  };
  assert.equal(await cmd(player, [63, 249], [2, 0, 0]), 1);
  assert.equal(player.saves.get(2)?.title, 'NormalPoint');
  player.savePoint = {
    version: 1,
    title: 'QuickPoint',
    customValues: [1, 2, 3, 4],
    timestamp: 2000,
  };
  assert.equal(await cmd(player, [63, 18], [0, 0, 0]), 1);
  assert.equal(player.quickSaves.get(0)?.title, 'QuickPoint');
  // Both records are committed through the real save-store transaction.
  const stored = await player.saveStore.snapshot();
  assert.ok(stored.has('saves:2'), 'normal slot record committed');
  assert.ok(stored.has('quick-saves:0'), 'quick slot record committed');

  // Existence probes: 169 checks quick slots, 69 the unified save view.
  assert.equal(await cmd(player, [63, 169], [0]), 1, 'quick slot 0 exists');
  assert.equal(await cmd(player, [63, 169], [1]), 0, 'quick slot 1 missing');
  assert.equal(await cmd(player, [63, 69], [0]), 0, 'normal slot 0 missing');
  assert.equal(await cmd(player, [63, 69], [2]), 1, 'normal slot 2 exists');

  // Titles: 78 reads unified slots, 179 reads quick slots directly.
  assert.equal(await cmd(player, [63, 78], [2]), 'NormalPoint');
  assert.equal(await cmd(player, [63, 78], [10]), 'QuickPoint', 'slot 10 is quick slot 0');
  assert.equal(await cmd(player, [63, 78], [3]), '');
  assert.equal(await cmd(player, [63, 179], [0]), 'QuickPoint');
  assert.equal(await cmd(player, [63, 179], [1]), '');

  // quick_copy (128): quick[0] -> quick[1], then same-index/OOB rejects.
  assert.equal(await cmd(player, [63, 128], [0, 1]), 1);
  assert.equal(player.quickSaves.get(1)?.title, 'QuickPoint');
  assert.equal(await cmd(player, [63, 169], [1]), 1, 'copied quick slot exists');
  assert.equal(await cmd(player, [63, 128], [0, 0]), 0, 'same slot rejected');
  assert.equal(await cmd(player, [63, 128], [0, 99]), 0, 'OOB destination rejected');
  assert.equal(await cmd(player, [63, 128], [3, 4]), 0, 'missing source rejected');

  // Normal save at slot 0 then swap (22) across regular slots; same-index/OOB.
  player.savePoint = {version: 1, title: 'ZeroPoint', timestamp: 3000};
  assert.equal(await cmd(player, [63, 249], [0, 0, 0]), 1);
  assert.equal(await cmd(player, [63, 22], [0, 2]), 1);
  assert.equal(player.saves.get(0)?.title, 'NormalPoint');
  assert.equal(player.saves.get(2)?.title, 'ZeroPoint');
  assert.equal(await cmd(player, [63, 22], [0, 0]), 0, 'same index swap rejected');
  assert.equal(await cmd(player, [63, 22], [0, 99]), 0, 'OOB swap rejected');
  // Quick swap (66): make quick[1] distinct, then exchange quick[0]/quick[1].
  player.savePoint = {version: 1, title: 'AuxQuick', timestamp: 3500};
  assert.equal(await cmd(player, [63, 18], [1, 0, 0]), 1);
  assert.equal(await cmd(player, [63, 66], [0, 1]), 1);
  assert.equal(player.quickSaves.get(0)?.title, 'AuxQuick');
  assert.equal(player.quickSaves.get(1)?.title, 'QuickPoint');
  assert.equal(await cmd(player, [63, 66], [0, 0]), 0);
  assert.equal(await cmd(player, [63, 66], [0, 99]), 0);

  // Delete (19 regular unified / 65 quick): missing slot rejected, live slot removed.
  assert.equal(await cmd(player, [63, 19], [7]), 0, 'missing normal slot rejected');
  assert.equal(await cmd(player, [63, 19], [2]), 1);
  assert.equal(player.saves.has(2), false);
  assert.equal(await cmd(player, [63, 78], [2]), '');
  assert.equal(await cmd(player, [63, 19], [2]), 0, 'deleted normal slot rejects');
  assert.equal(await cmd(player, [63, 65], [1]), 1);
  assert.equal(player.quickSaves.has(1), false);
  assert.equal(await cmd(player, [63, 169], [1]), 0);
  assert.equal(await cmd(player, [63, 65], [1]), 0, 'deleted quick slot rejects');
  assert.equal(await cmd(player, [63, 19], [99]), 0, 'OOB normal delete rejected');
  assert.equal(await cmd(player, [63, 65], [99]), 0, 'OOB quick delete rejected');

  // Create distinct quick slot 2 and normal slot 3 for custom values and loads.
  player.savePoint = {
    version: 1,
    title: 'QuickLoadTarget',
    customValues: [1, 2, 3, 4],
    timestamp: 4000,
  };
  assert.equal(await cmd(player, [63, 18], [2, 0, 0]), 1);
  player.savePoint = {
    version: 1,
    title: 'NormalLoadTarget',
    customValues: [5, 6, 7],
    timestamp: 5000,
  };
  assert.equal(await cmd(player, [63, 249], [3, 0, 0]), 1);

  // VM intlist bridge for syscom 185 (quick) / 182 (regular) / 183 (read out).
  const lists = new Map([['ints', [10, 20, 30, 40]]]);
  player.vm.readIntList = (ref, ofs, cnt) =>
    (lists.get(ref[0]) ?? []).slice(ofs, ofs + cnt);
  player.vm.writeIntList = (ref, ofs, values) => {
    const list = [...(lists.get(ref[0]) ?? [])];
    for (let i = 0; i < values.length; i++) list[ofs + i] = values[i];
    lists.set(ref[0], list);
  };
  assert.equal(await cmd(player, [63, 185], [2, ['ints'], 0, 2]), 0);
  assert.deepEqual(player.quickSaves.get(2)?.customValues, [10, 20, 3, 4]);
  assert.equal(await cmd(player, [63, 182], [3, ['ints'], 1, 2]), 0);
  assert.deepEqual(player.saves.get(3)?.customValues, [20, 30, 7]);
  assert.equal(await cmd(player, [63, 183], [3, ['ints'], 0, 2]), 0);
  assert.deepEqual(lists.get('ints'), [20, 30, 30, 40]);

  // Host-scene load dispatch: 20 targets quick[2], 256 targets normal[3].
  player.systemCallDepth = 1;
  let hostReturns = 0;
  player.vm.returnFromHostScene = () => {
    hostReturns++;
  };
  player.pendingLoadSound = false;
  player.pendingLoadWipe = false;
  assert.equal(await cmd(player, [63, 20], [2, 0, 1, 1]), 0);
  assert.equal(player.selectedSave?.title, 'QuickLoadTarget');
  assert.equal(player.pendingLoadSound, true);
  assert.equal(player.pendingLoadWipe, true);
  assert.equal(hostReturns, 1);
  player.pendingLoadSound = false;
  player.pendingLoadWipe = false;
  assert.equal(await cmd(player, [63, 256], [3, 0, 0, 1]), 0);
  assert.equal(player.selectedSave?.title, 'NormalLoadTarget');
  assert.equal(player.pendingLoadSound, false);
  assert.equal(player.pendingLoadWipe, true);
  assert.equal(hostReturns, 2);
});

test('syscom menu flags, read-skip/auto gates and user-hidden state (cmd:63.194 cmd:63.195 cmd:63.196 cmd:63.197 cmd:63.198 cmd:63.209 cmd:63.210 cmd:63.211 cmd:63.212 cmd:63.213 cmd:63.216 cmd:63.217 cmd:63.218 cmd:63.219 cmd:63.220 cmd:63.223 cmd:63.224 cmd:63.225 cmd:63.226 cmd:63.227 cmd:63.200 cmd:63.201 cmd:63.206 cmd:63.207 cmd:63.208 cmd:63.214 cmd:63.215 cmd:63.221 cmd:63.222 cmd:63.5) compose menu availability, save/restore and display message state', async () => {
  const {player} = makePlayer();
  const messageShown = [];
  player.display.setMessageDisplayed = (shown) => messageShown.push(Boolean(shown));
  player.backlog.push({name: 'n', text: [{text: 'line'}], voices: []});

  // MSG_BACK (194..198): enable and existence flags update independently.
  assert.equal(await cmd(player, [63, 195]), 1);
  assert.equal(await cmd(player, [63, 197]), 1);
  assert.equal(await cmd(player, [63, 198]), 1);
  assert.equal(await cmd(player, [63, 194], [0]), 0);
  assert.equal(await cmd(player, [63, 195]), 0, 'enable cleared, exist preserved');
  assert.equal(await cmd(player, [63, 197]), 1);
  assert.equal(await cmd(player, [63, 198]), 0);
  assert.equal(await cmd(player, [63, 196], [0]), 0);
  assert.equal(await cmd(player, [63, 197]), 0, 'exist cleared');
  assert.equal(await cmd(player, [63, 194], [1]), 0);
  assert.equal(await cmd(player, [63, 195]), 1);
  assert.equal(await cmd(player, [63, 197]), 0, 'enable set keeps existence false');
  assert.equal(await cmd(player, [63, 198]), 0);
  assert.equal(await cmd(player, [63, 196], [1]), 0);
  assert.equal(await cmd(player, [63, 198]), 1);
  player.scriptMsgBackDisabled = true;
  assert.equal(await cmd(player, [63, 198]), 0);
  player.scriptMsgBackDisabled = false;
  assert.equal(await cmd(player, [63, 198]), 1);

  // AUTO_SKIP (209..213): check availability is exist && enable.
  assert.equal(await cmd(player, [63, 213]), 1);
  assert.equal(await cmd(player, [63, 209], [0]), 0);
  assert.equal(await cmd(player, [63, 210]), 0);
  assert.equal(await cmd(player, [63, 212]), 1);
  assert.equal(await cmd(player, [63, 213]), 0);
  assert.equal(await cmd(player, [63, 209], [1]), 0);
  assert.equal(await cmd(player, [63, 213]), 1);
  assert.equal(await cmd(player, [63, 211], [0]), 0);
  assert.equal(await cmd(player, [63, 212]), 0);
  assert.equal(await cmd(player, [63, 213]), 0);
  assert.equal(await cmd(player, [63, 211], [1]), 0);
  assert.equal(await cmd(player, [63, 213]), 1);

  // AUTO_MODE (216..220): same five-member menu shape.
  assert.equal(await cmd(player, [63, 220]), 1);
  assert.equal(await cmd(player, [63, 216], [0]), 0);
  assert.equal(await cmd(player, [63, 217]), 0);
  assert.equal(await cmd(player, [63, 220]), 0);
  assert.equal(await cmd(player, [63, 216], [1]), 0);
  assert.equal(await cmd(player, [63, 220]), 1);
  assert.equal(await cmd(player, [63, 218], [0]), 0);
  assert.equal(await cmd(player, [63, 219]), 0);
  assert.equal(await cmd(player, [63, 220]), 0);
  assert.equal(await cmd(player, [63, 218], [1]), 0);
  assert.equal(await cmd(player, [63, 220]), 1);

  // HIDE_MWND (223..227): setting a menu preserves other stored menu flags,
  // get enable reads enable (not exist), availability follows script flags.
  assert.equal(await cmd(player, [63, 194], [0]), 0);
  assert.equal(await cmd(player, [63, 195]), 0);
  assert.equal(await cmd(player, [63, 224]), 1);
  assert.equal(await cmd(player, [63, 226]), 1);
  assert.equal(await cmd(player, [63, 227]), 1);
  assert.equal(await cmd(player, [63, 223], [0]), 0);
  assert.equal(await cmd(player, [63, 224]), 0);
  assert.equal(await cmd(player, [63, 227]), 0);
  assert.equal(await cmd(player, [63, 195]), 0, 'HIDE_MWND write preserves MSG_BACK flags');
  assert.equal(await cmd(player, [63, 223], [1]), 0);
  assert.equal(await cmd(player, [63, 224]), 1);
  assert.equal(await cmd(player, [63, 227]), 1);
  player.scriptHideMwndDisabled = true;
  assert.equal(await cmd(player, [63, 227]), 0);
  player.scriptHideMwndDisabled = false;
  assert.equal(await cmd(player, [63, 227]), 1);
  assert.equal(await cmd(player, [63, 225], [0]), 0);
  assert.equal(await cmd(player, [63, 226]), 0);
  assert.equal(await cmd(player, [63, 227]), 0);
  assert.equal(await cmd(player, [63, 224]), 1, 'exist clear preserves enable');
  assert.equal(await cmd(player, [63, 225], [1]), 0);
  assert.equal(await cmd(player, [63, 227]), 1);

  // Save/restore carries menu enable/exist overrides through captureSave.
  assert.equal(await cmd(player, [63, 194], [0]), 0);
  assert.equal(await cmd(player, [63, 195]), 0);
  assert.equal(await cmd(player, [63, 223], [0]), 0);
  assert.equal(await cmd(player, [63, 224]), 0);
  const snap = JSON.parse(JSON.stringify(player.captureSave(false, false)));
  assert.equal(await cmd(player, [63, 194], [1]), 0);
  assert.equal(await cmd(player, [63, 195]), 1);
  assert.equal(await cmd(player, [63, 223], [1]), 0);
  assert.equal(await cmd(player, [63, 224]), 1);
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(await cmd(player, [63, 195]), 0, 'MSG_BACK enable restored from save');
  assert.equal(await cmd(player, [63, 224]), 0, 'HIDE_MWND enable restored from save');

  // Read-skip availability (206) gates the setter (200) and getter (201).
  assert.equal(player.pageAlreadyRead, false);
  assert.equal(await cmd(player, [63, 206]), 0);
  assert.equal(await cmd(player, [63, 200], [1]), 0);
  assert.equal(await cmd(player, [63, 201]), 0, 'unavailable read-skip stays off');
  player.pageAlreadyRead = true;
  assert.equal(await cmd(player, [63, 206]), 1);
  assert.equal(await cmd(player, [63, 200], [1]), 0);
  assert.equal(await cmd(player, [63, 201]), 1);
  assert.equal(await cmd(player, [63, 200], [0]), 0);
  assert.equal(await cmd(player, [63, 201]), 0);

  // Auto-mode setter (214) / getter (215).
  assert.equal(await cmd(player, [63, 215]), 0);
  assert.equal(await cmd(player, [63, 214], [1]), 0);
  assert.equal(await cmd(player, [63, 215]), 1);
  assert.equal(await cmd(player, [63, 214], [0]), 0);
  assert.equal(await cmd(player, [63, 215]), 0);

  // Auto-skip set (207) / get (208) and reset command 5 clearing gates.
  assert.equal(await cmd(player, [63, 207], [1]), 0);
  assert.equal(await cmd(player, [63, 208]), 1);
  assert.equal(await cmd(player, [63, 214], [1]), 0);
  assert.equal(await cmd(player, [63, 200], [1]), 0);
  assert.equal(await cmd(player, [63, 201]), 1);

  // User-hidden (221 set / 222 get) drives display visibility and is cleared by 5.
  assert.equal(await cmd(player, [63, 222]), 0);
  messageShown.length = 0;
  assert.equal(await cmd(player, [63, 221], [1]), 0);
  assert.equal(player.userMessageHidden, true);
  assert.equal(messageShown.at(-1), false, 'hidden message notified display');
  assert.equal(await cmd(player, [63, 222]), 1);
  assert.equal(await cmd(player, [63, 221], [0]), 0);
  assert.equal(messageShown.at(-1), true);
  assert.equal(await cmd(player, [63, 222]), 0);
  assert.equal(await cmd(player, [63, 221], [1]), 0);
  assert.equal(await cmd(player, [63, 222]), 1);

  // Reset command 5 clears read-skip, auto-skip, user hidden and menu overrides.
  assert.equal(await cmd(player, [63, 5]), 0);
  assert.equal(await cmd(player, [63, 201]), 0, 'read-skip cleared');
  assert.equal(await cmd(player, [63, 208]), 0, 'auto-skip cleared');
  assert.equal(await cmd(player, [63, 222]), 0, 'user hidden cleared');
  assert.equal(await cmd(player, [63, 224]), 1, 'menu overrides reset to config defaults');
  assert.equal(await cmd(player, [63, 195]), 1, 'MSG_BACK reset to config default');
});

test('syscom system options (cmd:63.110 cmd:63.111 cmd:63.112 cmd:63.113 cmd:63.114 cmd:63.115 cmd:63.122 cmd:63.123 cmd:63.124 cmd:63.125 cmd:63.126 cmd:63.127 cmd:63.206) compose Gameexe defaults, option persistence and read-skip availability', async () => {
  const {player} = makePlayer({
    'CONFIG.SLEEP.ONOFF': '0',
    'CONFIG.NO_WIPE_ANIME.ONOFF': '1',
    'CONFIG.KOE_DONT_STOP.ONOFF': '1',
    'CONFIG.SKIP_UNREAD_MESSAGE.ONOFF': '1',
  });
  const persisted = () =>
    JSON.parse(globalThis.localStorage.getItem(player.game.saveKey + ':options'));

  // SLEEP set (110) / reset (111) / get (112) with options persistence.
  assert.equal(await cmd(player, [63, 112]), 0);
  assert.equal(await cmd(player, [63, 110], [1]), 0);
  assert.equal(await cmd(player, [63, 112]), 1);
  assert.equal(persisted().SLEEP_ONOFF, true);
  assert.equal(await cmd(player, [63, 111]), 0);
  assert.equal(await cmd(player, [63, 112]), 0);
  assert.equal(persisted().SLEEP_ONOFF, undefined);

  // NO_WIPE_ANIME set (113) / reset (114) / get (115): reset restores config.
  assert.equal(await cmd(player, [63, 115]), 1);
  assert.equal(await cmd(player, [63, 113], [0]), 0);
  assert.equal(await cmd(player, [63, 115]), 0);
  assert.equal(persisted().NO_WIPE_ANIME_ONOFF, false);
  assert.equal(await cmd(player, [63, 114]), 0);
  assert.equal(await cmd(player, [63, 115]), 1);
  assert.equal(persisted().NO_WIPE_ANIME_ONOFF, undefined);

  // KOE_DONT_STOP set (122) / reset (123) / get (124).
  assert.equal(await cmd(player, [63, 124]), 1);
  assert.equal(await cmd(player, [63, 122], [0]), 0);
  assert.equal(await cmd(player, [63, 124]), 0);
  assert.equal(await cmd(player, [63, 123]), 0);
  assert.equal(await cmd(player, [63, 124]), 1);

  // SKIP_UNREAD_MESSAGE set (125) / reset (126) / get (127) gates READ_SKIP.
  assert.equal(await cmd(player, [63, 127]), 1);
  assert.equal(await cmd(player, [63, 206]), 1);
  assert.equal(await cmd(player, [63, 200], [1]), 0);
  assert.equal(await cmd(player, [63, 201]), 1);
  assert.equal(await cmd(player, [63, 125], [0]), 0);
  assert.equal(await cmd(player, [63, 127]), 0);
  assert.equal(await cmd(player, [63, 206]), 0);
  assert.equal(await cmd(player, [63, 200], [1]), 0);
  assert.equal(await cmd(player, [63, 201]), 0);
  assert.equal(await cmd(player, [63, 126]), 0);
  assert.equal(await cmd(player, [63, 127]), 1);
  assert.equal(await cmd(player, [63, 206]), 1);
  assert.equal(await cmd(player, [63, 200], [1]), 0);
  assert.equal(await cmd(player, [63, 201]), 1);
});

test('syscom extra switches, voice speed, BGM mix and chrkoe (cmd:63.14 cmd:63.15 cmd:63.17 cmd:63.152 cmd:63.153 cmd:63.154 cmd:63.155 cmd:63.156 cmd:63.157 cmd:63.158 cmd:63.159 cmd:63.160 cmd:63.161 cmd:63.162 cmd:63.163 cmd:63.21 cmd:63.24 cmd:63.25 cmd:63.143 cmd:63.144 cmd:63.145 cmd:63.186 cmd:63.187 cmd:63.188) compose option persistence, audio mixer state and voice rate/clamp transitions', async () => {
  const {player, calls, audio} = makePlayer();

  // Global extra switches 14 set / 15 reset / 17 get with bounds + persistence.
  assert.equal(await cmd(player, [63, 17], [0]), 0);
  assert.equal(await cmd(player, [63, 14], [0, 1]), 0);
  assert.equal(await cmd(player, [63, 17], [0]), 1);
  const stored = JSON.parse(globalThis.localStorage.getItem(player.game.saveKey + ':options'));
  assert.equal(stored.globalExtraSwitches['0'], true);
  assert.equal(await cmd(player, [63, 14], [4, 1]), 0, 'OOB set ignored');
  assert.equal(await cmd(player, [63, 17], [4]), 0, 'OOB get false');
  assert.equal(await cmd(player, [63, 15], [0]), 0);
  assert.equal(await cmd(player, [63, 17], [0]), 0);

  // Voice speed rate 152/162/163 with [100, 300] clamp.
  assert.equal(await cmd(player, [63, 163]), 100);
  assert.equal(await cmd(player, [63, 152], [250]), 0);
  assert.equal(await cmd(player, [63, 163]), 250);
  assert.equal(await cmd(player, [63, 152], [50]), 0);
  assert.equal(await cmd(player, [63, 163]), 100);
  assert.equal(await cmd(player, [63, 152], [400]), 0);
  assert.equal(await cmd(player, [63, 163]), 300);
  assert.equal(await cmd(player, [63, 162]), 0);
  assert.equal(await cmd(player, [63, 163]), 100);

  // Voice speed switches 153..161: set, get and reset each switch slot.
  assert.equal(await cmd(player, [63, 155]), 0);
  assert.equal(await cmd(player, [63, 158]), 0);
  assert.equal(await cmd(player, [63, 161]), 0);
  assert.equal(await cmd(player, [63, 153], [1]), 0);
  assert.equal(await cmd(player, [63, 155]), 1);
  assert.equal(await cmd(player, [63, 158]), 0);
  assert.equal(await cmd(player, [63, 156], [1]), 0);
  assert.equal(await cmd(player, [63, 158]), 1);
  assert.equal(await cmd(player, [63, 154], [0]), 0);
  assert.equal(await cmd(player, [63, 155]), 0);
  assert.equal(await cmd(player, [63, 157], [0]), 0);
  assert.equal(await cmd(player, [63, 158]), 0);
  assert.equal(await cmd(player, [63, 159], [1]), 0);
  assert.equal(await cmd(player, [63, 161]), 1);
  assert.equal(await cmd(player, [63, 159], [0]), 0);
  assert.equal(await cmd(player, [63, 161]), 0);
  assert.equal(await cmd(player, [63, 160], [0]), 0);
  assert.equal(await cmd(player, [63, 161]), 0);

  // BGM volume 21 set / 24 reset / 25 get touches only the BGM mix slot.
  assert.equal(await cmd(player, [63, 25]), 200);
  assert.equal(await cmd(player, [63, 21], [90]), 0);
  assert.equal(await cmd(player, [63, 25]), 90);
  assert.equal(audio.level('BGM'), 90);
  assert.equal(audio.level('KOE'), 180);
  assert.equal(audio.level('SE'), 160);
  assert.equal(audio.level('PCM'), 140);
  assert.ok(
    calls.mixOps.some(([op, kind, level]) => op === 'setLevel' && kind === 'BGM' && level === 90),
  );
  assert.equal(await cmd(player, [63, 24]), 0);
  assert.equal(await cmd(player, [63, 25]), 200, 'reset restores BGM default');

  // chrkoe enable get (145), set (143) and reset (144).
  assert.equal(await cmd(player, [63, 145], [2]), 1);
  assert.equal(await cmd(player, [63, 143], [2, 0]), 0);
  assert.equal(await cmd(player, [63, 145], [2]), 0);
  assert.equal(await cmd(player, [63, 144], [2]), 0);
  assert.equal(await cmd(player, [63, 145], [2]), 1);

  // chrkoe level get (188), set (186) and reset (187).
  assert.equal(await cmd(player, [63, 188], [2]), 255);
  assert.equal(await cmd(player, [63, 186], [2, 77]), 0);
  assert.equal(await cmd(player, [63, 188], [2]), 77);
  assert.equal(await cmd(player, [63, 188], [3]), 255);
  assert.equal(await cmd(player, [63, 187], [2]), 0);
  assert.equal(await cmd(player, [63, 188], [2]), 255);
});

// Wave 2 Lane 3 slice 6: syscom menu/return/end-save flows compose save slots,
// confirm prompts, selection/history stacks and host-scene transitions.
test('syscom menu/return/end-save flows (cmd:63.228 cmd:63.235 cmd:63.241 cmd:63.251 cmd:63.252 cmd:63.258 cmd:63.259 cmd:63.269 cmd:63.271 cmd:63.310) compose save slots, confirm prompts, selection/history stacks and host-scene returns', async () => {
  const {player, config} = makePlayer({'END_SAVE.CNT': '1'});
  const sounds = [];
  player.playSystemSound = async (id) => {
    sounds.push(id);
  };
  const loaded = [];
  player.loadSave = (save) => {
    loaded.push(save);
  };
  const hostReturns = [];
  player.vm.returnFromHostScene = () => {
    hostReturns.push('return');
  };

  // SAVE enable get/set (252 / 251) and LOAD enable get/set (259 / 258)
  // route through the shared five-member syscom menu table.
  assert.equal(await cmd(player, [63, 252]), 1, 'SAVE enable defaults on');
  assert.equal(await cmd(player, [63, 251], [0]), 0);
  assert.equal(await cmd(player, [63, 252]), 0, 'SAVE enable cleared');
  assert.equal(await cmd(player, [63, 259]), 1, 'LOAD enable defaults on');
  assert.equal(await cmd(player, [63, 258], [0]), 0);
  assert.equal(await cmd(player, [63, 259]), 0, 'LOAD enable cleared');
  assert.equal(await cmd(player, [63, 251], [1]), 0);
  assert.equal(await cmd(player, [63, 252]), 1);
  assert.equal(await cmd(player, [63, 258], [1]), 0);
  assert.equal(await cmd(player, [63, 259]), 1);
  // Clearing SAVE enable must not disturb the independently stored LOAD flag.
  assert.equal(await cmd(player, [63, 251], [0]), 0);
  assert.equal(await cmd(player, [63, 252]), 0);
  assert.equal(await cmd(player, [63, 259]), 1);
  assert.equal(await cmd(player, [63, 251], [1]), 0);
  assert.equal(await cmd(player, [63, 252]), 1);

  // RETURN_MENU availability check (241) requires exist && enable (237 / 239).
  assert.equal(await cmd(player, [63, 241]), 1);
  assert.equal(await cmd(player, [63, 237], [0]), 0);
  assert.equal(await cmd(player, [63, 241]), 0);
  assert.equal(await cmd(player, [63, 237], [1]), 0);
  assert.equal(await cmd(player, [63, 241]), 1);
  assert.equal(await cmd(player, [63, 239], [0]), 0);
  assert.equal(await cmd(player, [63, 241]), 0);
  assert.equal(await cmd(player, [63, 239], [1]), 0);
  assert.equal(await cmd(player, [63, 241]), 1);

  // end_save (271) writes the end slot, plays SE.004 and honors overwrite
  // confirmation before replacing the existing end save.
  player.savePoint = {
    version: 1,
    title: 'EndTarget',
    timestamp: 1000,
    customValues: [4, 5],
  };
  sounds.length = 0;
  assert.equal(await cmd(player, [63, 271], [0, 1]), 1);
  assert.equal(player.endSaves.get(0)?.title, 'EndTarget');
  assert.ok((player.endSaves.get(0)?.timestamp ?? 0) > 0);
  assert.deepEqual(sounds, [4]);
  const priorEnd = {...player.endSaves.get(0)};
  player.savePoint = {version: 1, title: 'Replacement', timestamp: 2000};
  player.saveOverwriteConfirm = async () => false;
  sounds.length = 0;
  assert.equal(await cmd(player, [63, 271], [1, 1]), 0);
  assert.equal(player.endSaves.get(0)?.title, 'EndTarget');
  assert.equal(player.endSaves.get(0)?.timestamp, priorEnd.timestamp);
  assert.deepEqual(sounds, []);
  player.saveOverwriteConfirm = async () => true;
  assert.equal(await cmd(player, [63, 271], [1, 1]), 1);
  assert.equal(player.endSaves.get(0)?.title, 'Replacement');

  // end_load (269) confirm decline preserves flags, then host load sets
  // sound/wipe from args[1]/args[2] and returns the end save to the VM.
  player.systemCallDepth = 1;
  player.pendingLoadSound = false;
  player.pendingLoadWipe = false;
  player.loadConfirm = async () => false;
  hostReturns.length = 0;
  assert.equal(await cmd(player, [63, 269], [1, 1, 1]), 0);
  assert.equal(player.pendingLoadSound, false);
  assert.equal(player.pendingLoadWipe, false);
  assert.equal(hostReturns.length, 0);
  player.loadConfirm = async () => true;
  assert.equal(await cmd(player, [63, 269], [0, 1, 0]), 0);
  assert.equal(player.pendingLoadSound, true);
  assert.equal(player.pendingLoadWipe, false);
  assert.equal(player.selectedSave?.title, 'Replacement');
  assert.equal(hostReturns.length, 1);
  // Direct (non-host-scene) load dispatches through player.loadSave.
  player.systemCallDepth = 0;
  loaded.length = 0;
  assert.equal(await cmd(player, [63, 269], [0, 0, 1]), 0);
  assert.equal(loaded.at(-1)?.title, 'Replacement');
  assert.equal(player.pendingLoadSound, false);
  assert.equal(player.pendingLoadWipe, true);
  // END_SAVE.CNT=0 disables both end_save (271) and end_load (269).
  const endCount = config.get('END_SAVE.CNT');
  config.set('END_SAVE.CNT', '0');
  hostReturns.length = 0;
  assert.equal(await cmd(player, [63, 269], [0, 1, 1]), 0);
  assert.equal(hostReturns.length, 0);
  assert.equal(await cmd(player, [63, 271], [0, 0]), 0);
  config.set('END_SAVE.CNT', endCount);

  // return_sel (228) declines without popping, then pops the newest
  // selection checkpoint, plays SE.007 and returns it to the host scene.
  const selA = {version: 1, title: 'SelA', timestamp: 10};
  const selB = {version: 1, title: 'SelB', timestamp: 20};
  player.selectionSaves = [selA, selB];
  player.systemCallDepth = 1;
  player.returnSelConfirm = async () => false;
  sounds.length = 0;
  hostReturns.length = 0;
  player.pendingLoadWipe = false;
  assert.equal(await cmd(player, [63, 228], [1, 1, 1]), 0);
  assert.deepEqual(player.selectionSaves, [selA, selB]);
  assert.deepEqual(sounds, []);
  assert.equal(hostReturns.length, 0);
  player.returnSelConfirm = async () => true;
  assert.equal(await cmd(player, [63, 228], [1, 1, 0]), 0);
  assert.deepEqual(player.selectionSaves, [selA]);
  assert.equal(player.selectedSave?.title, 'SelB');
  assert.deepEqual(sounds, [7]);
  assert.equal(player.pendingLoadWipe, false);
  assert.equal(hostReturns.length, 1);
  sounds.length = 0;
  assert.equal(await cmd(player, [63, 228], [0, 0, 1]), 0);
  assert.deepEqual(player.selectionSaves, []);
  assert.equal(player.selectedSave?.title, 'SelA');
  assert.equal(player.pendingLoadWipe, true);
  assert.deepEqual(sounds, []);
  assert.equal(hostReturns.length, 2);
  assert.equal(await cmd(player, [63, 228], [0, 1, 1]), 0, 'empty selection stack');
  assert.equal(hostReturns.length, 2);

  // msg_back_load (310): same-point no-op, confirm decline, then history
  // load updates the current point, sets load flags and selects the snapshot.
  const hist = {version: 1, title: 'HistTarget', timestamp: 30};
  const pointNext = {scene: 'main', line: 9};
  const pointNow = {scene: 'main', line: 3};
  player.historyTarget = hist;
  player.historyTargetPoint = pointNext;
  player.msgbackCurrentPoint = pointNow;
  player.systemCallDepth = 1;
  player.pendingLoadSound = false;
  player.pendingLoadWipe = false;
  player.loadConfirm = async () => false;
  hostReturns.length = 0;
  assert.equal(await cmd(player, [63, 310], [1, 1, 1]), 1);
  assert.equal(player.pendingLoadSound, false);
  assert.equal(player.pendingLoadWipe, false);
  assert.equal(player.msgbackCurrentPoint, pointNow);
  assert.equal(hostReturns.length, 0);
  player.loadConfirm = async () => true;
  assert.equal(await cmd(player, [63, 310], [0, 1, 0]), 1);
  assert.equal(player.pendingLoadSound, true);
  assert.equal(player.pendingLoadWipe, false);
  assert.equal(player.msgbackCurrentPoint, pointNext);
  assert.equal(player.selectedSave?.title, 'HistTarget');
  assert.equal(hostReturns.length, 1);
  player.pendingLoadSound = false;
  player.historyTargetPoint = pointNext;
  player.msgbackCurrentPoint = pointNext;
  assert.equal(await cmd(player, [63, 310], [0, 1, 1]), 1);
  assert.equal(player.pendingLoadSound, false);
  assert.equal(player.pendingLoadWipe, false);
  assert.equal(hostReturns.length, 1);
  player.historyTarget = undefined;
  assert.equal(await cmd(player, [63, 310], [0, 0, 0]), 0);

  // return_to_menu (235) decline preserves live state; acceptance plays
  // SE.006, clears pcm events/frame actions/button calls/menu gates, releases
  // system objects and returns the VM to the menu.
  let cancelled = 0;
  player.pcmEvents = new Map([[9, {cancel: () => cancelled++}]]);
  player.frameActions = new Map([['fa', {path: [63]}]]);
  player.frameActionCounters = new Map([['fa', 1]]);
  player.pendingButtonCalls = [{scene: 'main', command: 'btn'}];
  player.activeGroups = new Set([1]);
  player.timeStopped = true;
  player.userMessageHidden = true;
  player.readSkipEnabled = true;
  player.autoSkipEnabled = true;
  player.autoEnabled = true;
  player.pendingLoadWipe = false;
  player.savePoint = {version: 1, title: 'Point'};
  let released = 0;
  player.releaseSystemObjects = async () => {
    released++;
  };
  let menuReturns = 0;
  player.vm.returnToMenu = () => {
    menuReturns++;
  };
  player.returnMenuConfirm = async () => false;
  sounds.length = 0;
  assert.equal(await cmd(player, [63, 235], [1, 1, 1]), 0);
  assert.equal(cancelled, 0);
  assert.equal(player.pcmEvents.size, 1);
  assert.equal(released, 0);
  assert.equal(menuReturns, 0);
  assert.equal(sounds.length, 0);
  player.returnMenuConfirm = async () => true;
  await cmd(player, [63, 235], [1, 1, 0]);
  assert.equal(cancelled, 1);
  assert.equal(player.pcmEvents.size, 0);
  assert.equal(player.frameActions.size, 0);
  assert.equal(player.frameActionCounters.size, 0);
  assert.equal(player.pendingButtonCalls.length, 0);
  assert.equal(player.activeGroups.size, 0);
  assert.equal(player.readSkipEnabled, false);
  assert.equal(player.autoSkipEnabled, false);
  assert.equal(player.autoEnabled, false);
  assert.equal(player.userMessageHidden, false);
  assert.equal(player.timeStopped, false);
  assert.equal(player.savePoint, undefined);
  assert.equal(released, 1);
  assert.equal(menuReturns, 1);
  assert.deepEqual(sounds, [6]);
  assert.equal(player.pendingLoadWipe, false);
  await cmd(player, [63, 235], [0, 0, 1]);
  assert.equal(player.pendingLoadWipe, true);
  assert.equal(released, 2);
  assert.equal(menuReturns, 2);
});

// Wave 2 Lane 3 slice 6: syscom mixer/font/screen/switch/capture chain across
// audio mixer state, movie playback attenuation, option persistence and display.
test('syscom mixer/font/screen/switch/capture chain (cmd:63.28 cmd:63.29 cmd:63.30 cmd:63.31 cmd:63.32 cmd:63.33 cmd:63.263 cmd:63.4 cmd:63.52 cmd:63.284 cmd:63.298 cmd:63.299 cmd:63.300 cmd:63.301 cmd:63.316 cmd:63.112 cmd:63.115 cmd:63.123 cmd:63.127 cmd:63.243) composes sound levels, movie volume, font/screen settings, local switches, capture and option persistence', async () => {
  const {player, calls, audio} = makePlayer({
    'CONFIG.SLEEP.ONOFF': '0',
    'CONFIG.NO_WIPE_ANIME.ONOFF': '1',
    'CONFIG.KOE_DONT_STOP.ONOFF': '1',
    'CONFIG.SKIP_UNREAD_MESSAGE.ONOFF': '1',
    'SYSCOMMENU.LOCAL_EXTRA_SWITCH.000': '1, 1, 0, "off"',
    'SYSCOMMENU.LOCAL_EXTRA_SWITCH.003': '1, 1, 1, "on"',
  });
  const persisted = () =>
    JSON.parse(globalThis.localStorage.getItem(player.game.saveKey + ':options'));
  const persistedPlayback = () => persisted().playback;

  // KOE getter 28, PCM set/reset/get 29/30/31 and SE set/reset 32/33 route
  // through the shared soundLevels mixer table.
  assert.equal(await cmd(player, [63, 28]), 180);
  assert.equal(await cmd(player, [63, 26], [111]), 0);
  assert.equal(await cmd(player, [63, 28]), 111);
  assert.equal(await cmd(player, [63, 27]), 0);
  assert.equal(await cmd(player, [63, 28]), 180);

  assert.equal(await cmd(player, [63, 31]), 140);
  assert.equal(await cmd(player, [63, 29], [80]), 0);
  assert.equal(audio.level('PCM'), 80);
  assert.equal(await cmd(player, [63, 31]), 80);
  assert.equal(await cmd(player, [63, 30]), 0);
  assert.equal(audio.level('PCM'), 140);
  assert.equal(await cmd(player, [63, 31]), 140);

  assert.equal(await cmd(player, [63, 32], [120]), 0);
  assert.equal(audio.level('SE'), 120);
  assert.equal(await cmd(player, [63, 34]), 120);
  assert.equal(await cmd(player, [63, 33]), 0);
  assert.equal(audio.level('SE'), 160);
  assert.equal(await cmd(player, [63, 34]), 160);

  // MOV set 263 updates the movie mix slot and re-applies attenuation to a
  // playing movie; reset 264 restores the default level.
  const movieVolumes = [];
  player.movies.playing = true;
  player.movies.setVolume = (value) => movieVolumes.push(value);
  audio.volume = (kind) => (audio.level(kind) ?? 255) / 255;
  assert.equal(await cmd(player, [63, 263], [150]), 0);
  assert.equal(audio.level('MOV'), 150);
  assert.ok(
    calls.mixOps.some(([op, kind, level]) => op === 'setLevel' && kind === 'MOV' && level === 150),
  );
  assert.equal(movieVolumes.length, 1);
  assert.ok(movieVolumes[0] < 0 && movieVolumes[0] > -10000);
  assert.equal(await cmd(player, [63, 264]), 0);
  assert.equal(audio.level('MOV'), 120);
  assert.equal(movieVolumes.length, 2);

  // Font name getter 284, bold reset 298 and shadow reset 299 restore the
  // Gameexe defaults after 283/296/297 runtime overrides.
  player.defaultMessageFont = {
    name: 'Default Face',
    bold: true,
    shadow: 2,
    showProportional: false,
  };
  player.messageFont = {
    name: 'Initial Face',
    bold: false,
    shadow: 0,
    showProportional: false,
  };
  assert.equal(await cmd(player, [63, 283], ['Chosen Face']), 0);
  assert.equal(await cmd(player, [63, 284]), 'Chosen Face');
  assert.equal(persisted().font, 'Chosen Face');
  assert.equal(await cmd(player, [63, 296], [1]), 0);
  assert.equal(await cmd(player, [63, 307]), 1);
  assert.equal(await cmd(player, [63, 296], [0]), 0);
  assert.equal(await cmd(player, [63, 307]), 0);
  assert.equal(await cmd(player, [63, 298]), 0);
  assert.equal(await cmd(player, [63, 307]), 1, 'bold reset restores default true');
  assert.equal(persisted().fontBold, true);
  assert.equal(await cmd(player, [63, 297], [1]), 0);
  assert.equal(await cmd(player, [63, 308]), 1);
  assert.equal(await cmd(player, [63, 299]), 0);
  assert.equal(await cmd(player, [63, 308]), 2);
  assert.equal(persisted().fontShadow, 2);

  // Local extra switch set 300 / get 301 read config defaults (fields
  // exist, enable, default_onoff) and reject out-of-range indices.
  assert.equal(await cmd(player, [63, 301], [0]), 0, 'idx 0 default_onoff=0');
  assert.equal(await cmd(player, [63, 301], [3]), 1, 'idx 3 default_onoff=1');
  assert.equal(await cmd(player, [63, 300], [3, 0]), 0);
  assert.equal(await cmd(player, [63, 301], [3]), 0, 'idx 3 set off');
  assert.equal(await cmd(player, [63, 300], [3, 1]), 0);
  assert.equal(await cmd(player, [63, 301], [3]), 1);
  assert.equal(await cmd(player, [63, 300], [4, 1]), 0);
  assert.equal(await cmd(player, [63, 301], [4]), 0);
  assert.equal(await cmd(player, [63, 300], [-1, 1]), 0);
  assert.equal(await cmd(player, [63, 301], [-1]), 0);

  // Fullscreen set 4 applies/persists only for args 0/1; out-of-range args
  // are handled no-ops without touching presentation or stored options.
  const presentations = [];
  const fullscreenCalls = [];
  player.display.windowDisplay.setPresentation = (settings) => {
    presentations.push({...settings});
  };
  player.display.windowDisplay.setFullscreen = (v) => {
    player.display.windowDisplay.isExpanded = Boolean(v);
    fullscreenCalls.push(Boolean(v));
  };
  player.screenSettings.fullscreen = false;
  player.display.windowDisplay.isExpanded = false;
  assert.equal(await cmd(player, [63, 4], [1]), 0);
  assert.equal(player.screenSettings.fullscreen, true);
  assert.equal(player.display.windowDisplay.isExpanded, true);
  assert.equal(presentations.at(-1)?.fullscreen, true);
  assert.equal(persisted().fullscreen, true);
  assert.equal(await cmd(player, [63, 4], [0]), 0);
  assert.equal(player.screenSettings.fullscreen, false);
  assert.equal(presentations.at(-1)?.fullscreen, false);
  assert.equal(persisted().fullscreen, false);
  const presentationCount = presentations.length;
  const fullscreenCount = fullscreenCalls.length;
  assert.equal(await cmd(player, [63, 4], [2]), 0, 'out-of-range arg ignored');
  assert.equal(player.screenSettings.fullscreen, false);
  assert.equal(presentations.length, presentationCount);
  assert.equal(fullscreenCalls.length, fullscreenCount);
  assert.equal(persisted().fullscreen, false);
  assert.equal(await cmd(player, [63, 4], [-1]), 0);
  assert.equal(player.screenSettings.fullscreen, false);

  // Auto-character-wait reset 52 restores/clamps the configured default to
  // the 500ms limit and persists it alongside explicit 51 sets.
  player.playbackDefaults.autoCharacterWait = 900;
  player.playback.autoCharacterWait = 100;
  assert.equal(await cmd(player, [63, 52]), 0);
  assert.equal(await cmd(player, [63, 53]), 500, 'reset clamps default to 500');
  assert.equal(player.playback.autoCharacterWait, 500);
  assert.equal(persistedPlayback().autoCharacterWait, 500);
  assert.equal(await cmd(player, [63, 51], [260]), 0);
  assert.equal(await cmd(player, [63, 53]), 260);
  assert.equal(await cmd(player, [63, 52]), 0);
  assert.equal(await cmd(player, [63, 53]), 500);

  // Capture 316 renders dirty objects first, forwards the requested x/y and
  // the pre-allocated capture size from 286, and stores the returned PNG.
  let rendered = 0;
  const captures = [];
  player.objectsDirty = true;
  player.renderObjects = async () => {
    rendered++;
    player.objectsDirty = false;
  };
  player.display.capturePng = async (x, y, options) => {
    captures.push([x, y, options]);
    return new Uint8Array([137, 80, 78, 71, 1]);
  };
  assert.equal(await cmd(player, [63, 286], [640, 360]), 0);
  assert.equal(player.captureSize?.[0], 640);
  assert.equal(player.captureSize?.[1], 360);
  player.objectsDirty = true;
  assert.equal(await cmd(player, [63, 316], [12, 34]), 0);
  assert.equal(rendered, 1);
  assert.equal(captures.at(-1)?.[0], 12);
  assert.equal(captures.at(-1)?.[1], 34);
  assert.deepEqual(captures.at(-1)?.[2], {size: [640, 360]});
  assert.deepEqual([...player.captureBuffer], [137, 80, 78, 71, 1]);

  // System options: SLEEP get 112, NO_WIPE_ANIME get 115, KOE_DONT_STOP
  // reset 123, SKIP_UNREAD get 127 and PLAY_SILENT get 243 compose Gameexe
  // defaults, runtime options and persisted overrides.
  assert.equal(await cmd(player, [63, 112]), 0);
  assert.equal(await cmd(player, [63, 110], [1]), 0);
  assert.equal(await cmd(player, [63, 112]), 1);
  assert.equal(persisted().SLEEP_ONOFF, true);
  assert.equal(await cmd(player, [63, 111]), 0);
  assert.equal(await cmd(player, [63, 112]), 0);

  assert.equal(await cmd(player, [63, 115]), 1);
  assert.equal(await cmd(player, [63, 113], [0]), 0);
  assert.equal(await cmd(player, [63, 115]), 0);
  assert.equal(await cmd(player, [63, 114]), 0);
  assert.equal(await cmd(player, [63, 115]), 1);

  assert.equal(await cmd(player, [63, 124]), 1);
  assert.equal(await cmd(player, [63, 122], [0]), 0);
  assert.equal(await cmd(player, [63, 124]), 0);
  assert.equal(await cmd(player, [63, 123]), 0);
  assert.equal(await cmd(player, [63, 124]), 1);

  assert.equal(await cmd(player, [63, 127]), 1);
  assert.equal(await cmd(player, [63, 125], [0]), 0);
  assert.equal(await cmd(player, [63, 127]), 0);
  assert.equal(await cmd(player, [63, 126]), 0);
  assert.equal(await cmd(player, [63, 127]), 1);

  assert.equal(await cmd(player, [63, 243]), 0);
  assert.equal(await cmd(player, [63, 250], [1]), 0);
  assert.equal(await cmd(player, [63, 243]), 1);
  assert.equal(persisted().PLAY_SILENT_SOUND_ONOFF, true);
  assert.equal(await cmd(player, [63, 257]), 0);
  assert.equal(await cmd(player, [63, 243]), 0);
  assert.equal(persisted().PLAY_SILENT_SOUND_ONOFF, false);
});

// Wave 2 Lane 3 slice 7: mutation + interaction coverage for syscom option
// getters/resets, filter channels, voice-duck playback options, save-slot
// copy/swap/existence, g00buf slot/count dispatch, math payload transforms
// and editbox DOM set-text composition.
import {siglusEditBox, siglusClearEditBoxInputs} from '../dist/engines/siglus/display-ui.js';
import {
  siglusSetG00Buffer,
  siglusClearG00Buffers,
} from '../dist/engines/siglus/display-graphics.js';

test('syscom playback/filter/menu/duck and save-slot chain (cmd:63.53 cmd:63.55 cmd:63.6 cmd:63.7 cmd:63.66 cmd:63.67 cmd:63.69 cmd:63.83 cmd:63.85 cmd:63.86 cmd:63.88 cmd:63.89 cmd:63.94 cmd:63.95 cmd:63.96 cmd:63.97 cmd:63.98 cmd:63.99) composes options, filter channels, duck mix, screen defaults and slot state', async () => {
  const {player, calls, audio} = makePlayer();
  player.filterDefaults = [37, 58, 73, 255];
  player.filterColor = [200, 150, 222, 255];

  // Auto waits: 53 reads the live character wait, 54 sets min wait with
  // clamp, 55 resets min wait to the configured default.
  player.playback.autoCharacterWait = 321;
  player.playbackDefaults.autoCharacterWait = 70;
  assert.equal(await cmd(player, [63, 53]), 321, 'getter reads live autoCharacterWait');
  assert.equal(await cmd(player, [63, 53]), 321);
  player.playback.autoMinimumWait = 800;
  player.playbackDefaults.autoMinimumWait = 300;
  assert.equal(await cmd(player, [63, 54], [700]), 0);
  assert.equal(await cmd(player, [63, 56]), 700);
  assert.equal(await cmd(player, [63, 55]), 0);
  assert.equal(await cmd(player, [63, 56]), 300, '55 resets to configured minimum wait');

  // Filter channels: 83 reset ch0, 85 set ch1, 86 set ch2, 88 reset ch1,
  // 89 reset ch2; each setter clamps and each reset restores its own default.
  assert.equal(await cmd(player, [63, 83]), 0);
  assert.equal(await cmd(player, [63, 84]), 37, 'ch0 reset restores configured default');
  assert.equal(await cmd(player, [63, 85], [450]), 0);
  assert.equal(await cmd(player, [63, 91]), 255, 'ch1 set clamps above 255');
  assert.equal(await cmd(player, [63, 85], [150]), 0);
  assert.equal(await cmd(player, [63, 91]), 150);
  assert.equal(await cmd(player, [63, 88]), 0);
  assert.equal(await cmd(player, [63, 91]), 58, 'ch1 reset restores configured default');
  assert.equal(await cmd(player, [63, 86], [222]), 0);
  assert.equal(await cmd(player, [63, 92]), 222);
  assert.equal(await cmd(player, [63, 89]), 0);
  assert.equal(await cmd(player, [63, 92]), 73, 'ch2 reset restores configured default');
  assert.equal(await cmd(player, [63, 86], [300]), 0);
  assert.equal(await cmd(player, [63, 92]), 255);

  // Voice duck: 94 set with [0..255], 95 reset to default, 96 level get,
  // 97 enabled set, 98 enabled get; every change pushes to audio.setVoiceDuck.
  player.playback.voiceDuckLevel = 128;
  player.playbackDefaults.voiceDuckLevel = 111;
  player.playbackDefaults.voiceDuckEnabled = false;
  player.playback.voiceDuckEnabled = true;
  assert.equal(await cmd(player, [63, 96]), 128, 'level getter reads live value');
  assert.equal(await cmd(player, [63, 98]), 1, 'enabled getter reads live switch');
  assert.equal(await cmd(player, [63, 94], [100]), 0);
  assert.equal(await cmd(player, [63, 96]), 100);
  assert.equal(calls.voiceDuck.at(-1), 100, 'enabled duck applies level 100');
  assert.equal(await cmd(player, [63, 94], [999]), 0);
  assert.equal(await cmd(player, [63, 96]), 255, 'duck level clamps to 255');
  assert.equal(await cmd(player, [63, 95]), 0);
  assert.equal(await cmd(player, [63, 96]), 111, '95 resets to playback default');
  assert.equal(calls.voiceDuck.at(-1), 111);
  assert.equal(await cmd(player, [63, 97], [1]), 0);
  assert.equal(await cmd(player, [63, 98]), 1);
  assert.equal(calls.voiceDuck.at(-1), 111);
  assert.equal(await cmd(player, [63, 97], [0]), 0);
  assert.equal(await cmd(player, [63, 98]), 0);
  assert.equal(calls.voiceDuck.at(-1), 255, 'disabled duck raises voice level to 255');
  assert.equal(audio.level('BGM'), 200);

  // System menu flags: 6 enables, 7 disables.
  player.systemMenuEnabled = false;
  assert.equal(await cmd(player, [63, 6]), 0);
  assert.equal(player.systemMenuEnabled, true);
  assert.equal(await cmd(player, [63, 7]), 0);
  assert.equal(player.systemMenuEnabled, false);

  // Fullscreen reset 99 restores defaultScreenSettings.fullscreen and persists.
  player.defaultScreenSettings = {
    fullscreen: true,
    windowScale: 1,
    fullscreenLayout: 'fit',
    scaleX: 1,
    scaleY: 1,
    offsetX: 0,
    offsetY: 0,
    syncScale: true,
  };
  player.screenSettings.fullscreen = false;
  assert.equal(await cmd(player, [63, 99]), 0);
  assert.equal(player.screenSettings.fullscreen, true, '99 restores default fullscreen');
  assert.equal(player.display.windowDisplay.isExpanded, true);
  assert.equal(
    JSON.parse(globalThis.localStorage.getItem(player.game.saveKey + ':options')).fullscreen,
    true,
  );

  // Save-slot chain: save normal slot 4, probe existence with 69, copy 67
  // to slot 5, then create two quick slots and swap them with 66.
  player.savePoint = {version: 1, title: 'SlotFour', timestamp: 1000};
  assert.equal(await cmd(player, [63, 249], [4, 0, 0]), 1);
  assert.equal(await cmd(player, [63, 69], [4]), 1, '69 sees the normal slot');
  assert.equal(await cmd(player, [63, 69], [5]), 0);
  assert.equal(await cmd(player, [63, 67], [4, 5]), 1, '67 copies normal slot 4 to 5');
  assert.equal(player.saves.get(5)?.title, 'SlotFour');
  assert.equal(await cmd(player, [63, 69], [5]), 1);
  player.savePoint = {version: 1, title: 'QuickA', timestamp: 2000};
  assert.equal(await cmd(player, [63, 18], [0, 0, 0]), 1);
  player.savePoint = {version: 1, title: 'QuickB', timestamp: 3000};
  assert.equal(await cmd(player, [63, 18], [1, 0, 0]), 1);
  assert.equal(await cmd(player, [63, 66], [0, 1]), 1, '66 swaps two quick slots');
  assert.equal(player.quickSaves.get(0)?.title, 'QuickB');
  assert.equal(player.quickSaves.get(1)?.title, 'QuickA');
  assert.equal(await cmd(player, [63, 66], [0, 0]), 0, 'same-slot swap rejected');
  assert.equal(player.saves.get(5)?.title, 'SlotFour');
});

test('g00buf slots and math payload transforms (cmd:124.-1.*.1 cmd:124.0 cmd:39.1 cmd:39.11 cmd:39.12 cmd:39.15 cmd:39.4) compose real G00 buffers, padding and geometry', async () => {
  const {player} = makePlayer({'G00BUF.CNT': '2'});
  const buffers = new Map();
  player.display.g00Buffers = buffers;
  player.display.resource = async (name) => ({name, width: 1, height: 1, patterns: []});
  player.display.setG00Buffer = (slot, name) =>
    siglusSetG00Buffer(player.display, slot, name);
  player.display.clearG00Buffers = () => siglusClearG00Buffers(player.display);

  // Slot set (op 0) and clear (op 1) through the real G00 buffer map.
  assert.equal(await cmd(player, [124, -1, 0, 0], ['bg_a']), 0);
  assert.equal(buffers.get(0)?.path, 'g00/bg_a.g00');
  assert.equal(await cmd(player, [124, -1, 0, 1]), 0);
  assert.equal(buffers.has(0), false, 'op 1 clears the slot');
  assert.equal(await cmd(player, [124, -1, 1, 0], ['bg_b']), 0);
  assert.equal(buffers.get(1)?.path, 'g00/bg_b.g00');
  // Slot == configured count is out of bounds and must not write.
  assert.equal(await cmd(player, [124, -1, 2, 0], ['oob']), 0);
  assert.equal(buffers.has(2), false, 'slot == G00BUF.CNT rejected');
  assert.equal(buffers.size, 1);
  // 124.0 clears every G00 buffer slot at once.
  assert.equal(await cmd(player, [124, 0]), 0);
  assert.equal(buffers.size, 0, '124.0 clears all configured buffers');

  // Math payload transforms through the player command router.
  assert.equal(await cmd(player, [39, 1], [7.9]), '7', 'itos truncates to int32');
  assert.equal(await cmd(player, [39, 1], [12.8, 5]), '   12', '2-arg itos pads spaces');
  assert.equal(await cmd(player, [39, 11], [42, 4]), '0042', 'tostr_pad zero-pads');
  assert.equal(await cmd(player, [39, 12], [5]), '５', 'tostr_zen 1-arg zenkaku');
  assert.equal(await cmd(player, [39, 12], [5, 4]), '\u3000\u3000\u3000５', 'tostr_zen pads');
  assert.equal(await cmd(player, [39, 15], [0, 0, 3, 4]), 5, 'distance 3-4-5');
  assert.equal(
    await cmd(player, [39, 15], [0, 0, 46341, 0]),
    -0x80000000,
    'distance wraps negative squared sum to INT32_MIN',
  );
  assert.equal(await cmd(player, [39, 4], [9, -2]), -2, 'math min chooses lower');
});

test('syscom options, voice speed replay, math and real editbox DOM (cmd:63.113 cmd:63.116 cmd:63.124 cmd:63.158 cmd:63.250 cmd:39.15 cmd:39.4 cmd:97.-1.*.2) compose persistence, audio replay and input state', async (t) => {
  const {player, calls} = makePlayer({
    'CONFIG.NO_WIPE_ANIME.ONOFF': '1',
    'CONFIG.SKIP_WIPE_ANIME.ONOFF': '1',
    'CONFIG.KOE_DONT_STOP.ONOFF': '1',
    'EDITBOX.CNT': '2',
  });
  const persisted = () =>
    JSON.parse(globalThis.localStorage.getItem(player.game.saveKey + ':options'));

  // 63.113 NO_WIPE_ANIME set; reset 114 restores Gameexe default through 115.
  assert.equal(await cmd(player, [63, 115]), 1);
  assert.equal(await cmd(player, [63, 113], [0]), 0);
  assert.equal(await cmd(player, [63, 115]), 0);
  assert.equal(persisted().NO_WIPE_ANIME_ONOFF, false);
  assert.equal(await cmd(player, [63, 114]), 0);
  assert.equal(await cmd(player, [63, 115]), 1);
  assert.equal(persisted().NO_WIPE_ANIME_ONOFF, undefined);

  // 63.116 SKIP_WIPE_ANIME set; reset 117 restores Gameexe default via 118.
  assert.equal(await cmd(player, [63, 118]), 1);
  assert.equal(await cmd(player, [63, 116], [0]), 0);
  assert.equal(await cmd(player, [63, 118]), 0);
  assert.equal(persisted().SKIP_WIPE_ANIME_ONOFF, false);
  assert.equal(await cmd(player, [63, 117]), 0);
  assert.equal(await cmd(player, [63, 118]), 1);

  // 63.124 KOE_DONT_STOP getter composes set 122 and reset 123.
  assert.equal(await cmd(player, [63, 124]), 1);
  assert.equal(await cmd(player, [63, 122], [0]), 0);
  assert.equal(await cmd(player, [63, 124]), 0);
  assert.equal(await cmd(player, [63, 123]), 0);
  assert.equal(await cmd(player, [63, 124]), 1);

  // 63.250 PLAY_SILENT_SOUND set persists in options; reset 257 clears it.
  assert.equal(await cmd(player, [63, 243]), 0);
  assert.equal(await cmd(player, [63, 250], [1]), 0);
  assert.equal(await cmd(player, [63, 243]), 1);
  assert.equal(persisted().PLAY_SILENT_SOUND_ONOFF, true);
  assert.equal(await cmd(player, [63, 257]), 0);
  assert.equal(await cmd(player, [63, 243]), 0);
  assert.equal(persisted().PLAY_SILENT_SOUND_ONOFF, false);

  // 63.158 voice-speed switch slot 1 getter composes set 156, persistence
  // and the 288 replay path scaled by voiceSpeedRate (152).
  assert.equal(await cmd(player, [63, 156], [1]), 0);
  assert.equal(await cmd(player, [63, 158]), 1);
  assert.equal(persisted().voiceSpeedSwitches[1], true);
  assert.equal(await cmd(player, [63, 156], [0]), 0);
  assert.equal(await cmd(player, [63, 158]), 0);
  assert.equal(await cmd(player, [63, 156], [1]), 0);
  assert.equal(await cmd(player, [63, 159], [1]), 0, 'replay jitan switch slot 2');
  assert.equal(await cmd(player, [63, 152], [200]), 0, 'voice speed rate 200%');
  player.lastKoeNo = 12;
  player.lastKoeChar = 3;
  assert.equal(await cmd(player, [63, 288]), 0);
  assert.deepEqual(calls.voiceStart.at(-1), [12, 'voice', 3, 2]);

  // Math distance/min through the player dispatch.
  assert.equal(await cmd(player, [39, 15], [1, 2, 4, 6]), 5);
  assert.equal(await cmd(player, [39, 15], [5, 5, 5, 5]), 0);
  assert.equal(await cmd(player, [39, 4], [9, -2]), -2);
  assert.equal(await cmd(player, [39, 4], [-7, 3]), -7);

  // 97.-1.*.2 editbox set_text through the real DOM input implementation.
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const makeInput = () => ({
    style: {},
    value: '',
    listeners: new Map(),
    focusCalls: 0,
    removed: false,
    setAttribute() {},
    addEventListener(name, fn) {
      this.listeners.set(name, fn);
    },
    remove() {
      this.removed = true;
    },
    focus() {
      this.focusCalls++;
    },
    setSelectionRange(a, b) {
      this.selection = [a, b];
    },
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {createElement: makeInput},
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  const ui = {
    edits: new Map(),
    editLayer: {
      children: [],
      append(el) {
        this.children.push(el);
      },
      replaceChildren() {
        this.children = [];
      },
    },
    stage: {focus() {}},
    message: {style: {fontFamily: 'Yu Gothic'}},
  };
  player.display.editBox = (id, command, n, s) => siglusEditBox(ui, id, command, n, s);
  player.display.clearEditBoxInputs = () => siglusClearEditBoxInputs(ui);
  assert.equal(await cmd(player, [97, -1, 0, 0], [10.9, 20.8, 300.7, 40.6, 14.9]), 0);
  const input = ui.edits.get(0)?.input;
  assert.ok(input, 'editbox created');
  assert.match(input.style.cssText, /left:10px;top:20px;width:300px;height:40px;font-size:14px/);
  assert.equal(await cmd(player, [97, -1, 0, 2], ['PlayerName']), 0);
  assert.equal(input.value, 'PlayerName', '97.-1.*.2 writes text to the DOM input');
  assert.deepEqual(input.selection, [10, 10], 'caret rests at text end');
  assert.equal(await cmd(player, [97, -1, 0, 3]), 'PlayerName');
  assert.equal(await cmd(player, [97, -1, 2, 2], ['OOB']), 0, 'out-of-range box is handled');
  assert.equal(input.value, 'PlayerName');
  assert.equal(await cmd(player, [97, -1, 0, 6]), 0);
  assert.equal(input.focusCalls >= 2, true, 'focus op targets input');
  // Escape result persists until 97.1 clear_input clears every box result.
  input.listeners.get('keydown')({key: 'Escape', isComposing: false, stopPropagation() {}, preventDefault() {}});
  assert.equal(await cmd(player, [97, -1, 0, 5]), 1);
  assert.equal(await cmd(player, [97, 1]), 0);
  assert.equal(await cmd(player, [97, -1, 0, 5]), 0);
});


// Wave 2 Lane 3 slice 8: script/system/editbox multi-subsystem interaction
// tests composing display shortcut masks, BGM fade state, script font
// overrides, save/restore controls, capture store, calendar VM refs and the
// real editbox DOM implementation.
import {SiglusDisplay} from '../dist/engines/siglus/display.js';

test('script root 64 flags, font and input chain (cmd:64.1 cmd:64.2 cmd:64.5 cmd:64.12 cmd:64.13 cmd:64.19 cmd:64.28 cmd:64.32 cmd:64.33 cmd:64.37 cmd:64.40 cmd:64.41 cmd:64.54 cmd:64.55 cmd:64.67 cmd:64.76 cmd:64.87 cmd:64.89 cmd:64.90 cmd:64.91 cmd:64.93 cmd:64.94 cmd:64.96 cmd:64.97) composes display shortcuts, BGM fade, script font and save/restore', async () => {
  const {player, audio, display} = makePlayer();
  const scriptFade = [];
  audio.setScriptBgmFade = (value) => scriptFade.push(value);
  const paused = [];
  display.setScenePaused = (value) => paused.push(value);
  display.disabledShortcutKeys = new Set();
  display.setShortcutKeyDisabled = SiglusDisplay.prototype.setShortcutKeyDisabled;
  display.isShortcutKeyDisabled = SiglusDisplay.prototype.isShortcutKeyDisabled;
  const fontCalls = [];
  display.setMessageFont = (name, bold, shadow) => fontCalls.push([name, bold, shadow]);
  player.messageFont = {name: 'Default', bold: true, shadow: 2, showProportional: false};

  // 64.0/64.1 toggle script auto mode; 64.2/64.5 toggle skip disable.
  assert.equal(await cmd(player, [64, 0]), 0);
  assert.equal(player.scriptAutoMode, true);
  assert.equal(await cmd(player, [64, 1]), 0);
  assert.equal(player.scriptAutoMode, false);
  assert.equal(await cmd(player, [64, 2]), 0);
  assert.equal(player.systemSkipDisabled, true);
  assert.equal(await cmd(player, [64, 5]), 0);
  assert.equal(player.systemSkipDisabled, false);

  // 64.12/64.13 control message-backlog suppression; 64.19/64.20 disable
  // mouse-move-by-key; 64.28/64.29 set/read message nowait.
  assert.equal(await cmd(player, [64, 12]), 0);
  assert.equal(player.scriptMsgBackDisabled, true);
  assert.equal(await cmd(player, [64, 13]), 0);
  assert.equal(player.scriptMsgBackDisabled, false);
  assert.equal(await cmd(player, [64, 19]), 0);
  assert.equal(player.mouseMoveByKeyDisabled, true);
  assert.equal(await cmd(player, [64, 20]), 0);
  assert.equal(player.mouseMoveByKeyDisabled, false);
  assert.equal(await cmd(player, [64, 28], [1]), 0);
  assert.equal(await cmd(player, [64, 29]), 1);
  assert.equal(player.scriptMessageNowait, true);
  assert.equal(await cmd(player, [64, 28], [0]), 0);
  assert.equal(await cmd(player, [64, 29]), 0);

  // 64.32/64.33 control shortcut suppression; 64.40/64.41 toggle a per-vk
  // shortcut mask through the real SiglusDisplay method.
  assert.equal(await cmd(player, [64, 32]), 0);
  assert.equal(player.shortcutDisabled, true);
  assert.equal(await cmd(player, [64, 33]), 0);
  assert.equal(player.shortcutDisabled, false);
  assert.equal(await cmd(player, [64, 40], [27]), 0);
  assert.equal(display.isShortcutKeyDisabled(27), true);
  assert.equal(await cmd(player, [64, 41], [27]), 0);
  assert.equal(display.isShortcutKeyDisabled(27), false);

  // 64.36/64.37 push persistent BGM fade to the audio mixer; 64.54/64.55
  // control end-message-by-key; 64.66/64.67 pause the scene clock.
  assert.equal(await cmd(player, [64, 36]), 0);
  assert.equal(player.scriptBgmFade, true);
  assert.deepEqual(scriptFade.at(-1), true);
  assert.equal(await cmd(player, [64, 37]), 0);
  assert.equal(player.scriptBgmFade, false);
  assert.deepEqual(scriptFade.at(-1), false);
  assert.equal(await cmd(player, [64, 54]), 0);
  assert.equal(player.endMsgByKeyDisabled, true);
  assert.equal(await cmd(player, [64, 55]), 0);
  assert.equal(player.endMsgByKeyDisabled, false);
  assert.equal(await cmd(player, [64, 66], [1]), 0);
  assert.equal(player.timeStopped, true);
  assert.deepEqual(paused.at(-1), true);
  assert.equal(await cmd(player, [64, 67]), 1);
  assert.equal(await cmd(player, [64, 66], [0]), 0);
  assert.equal(await cmd(player, [64, 67]), 0);
  assert.deepEqual(paused.at(-1), false);

  // 64.76 stores the auto-mode character counter.
  assert.equal(await cmd(player, [64, 76], [33]), 0);
  assert.equal(player.autoModeMojiCnt, 33);

  // 64.87/64.88, 64.90/64.92 and 64.93/64.95 set/read script font overrides
  // and apply the resolved story font to the display. 64.89/64.91/64.94
  // reset name/bold/shadow back to the Gameexe base font.
  assert.equal(await cmd(player, [64, 87], ['Game font']), 0);
  assert.equal(await cmd(player, [64, 88]), 'Game font');
  assert.equal(await cmd(player, [64, 90], [1]), 0);
  assert.equal(await cmd(player, [64, 92]), 1);
  assert.equal(await cmd(player, [64, 93], [2]), 0);
  assert.equal(await cmd(player, [64, 95]), 2);
  assert.deepEqual(fontCalls.at(-1), ['Game font', true, 2]);
  assert.equal(await cmd(player, [64, 89]), 0);
  assert.equal(await cmd(player, [64, 88]), '');
  assert.equal(await cmd(player, [64, 91]), 0);
  assert.equal(await cmd(player, [64, 92]), -1);
  assert.equal(await cmd(player, [64, 94]), 0);
  assert.equal(await cmd(player, [64, 95]), -1);
  assert.deepEqual(fontCalls.at(-1), ['Default', true, 2]);

  // 64.96/64.97 set/read script flag 96.
  assert.equal(await cmd(player, [64, 96], [1]), 0);
  assert.equal(await cmd(player, [64, 97]), 1);

  // Compose every script flag with a save/restore round-trip. Restore
  // carries the serialized controls (including scriptFont and BGM fade),
  // while scriptFlag96 is a native save-stream gap byte that stays live.
  assert.equal(await cmd(player, [64, 87], ['Story font']), 0);
  assert.equal(await cmd(player, [64, 90], [0]), 0);
  assert.equal(await cmd(player, [64, 93], [1]), 0);
  assert.equal(await cmd(player, [64, 0]), 0);
  assert.equal(await cmd(player, [64, 2]), 0);
  assert.equal(await cmd(player, [64, 12]), 0);
  assert.equal(await cmd(player, [64, 19]), 0);
  assert.equal(await cmd(player, [64, 28], [1]), 0);
  assert.equal(await cmd(player, [64, 32]), 0);
  assert.equal(await cmd(player, [64, 36]), 0);
  assert.equal(await cmd(player, [64, 40], [27]), 0);
  assert.equal(await cmd(player, [64, 54]), 0);
  const snap = JSON.parse(JSON.stringify(player.captureSave(false, false)));

  assert.equal(await cmd(player, [64, 1]), 0);
  assert.equal(await cmd(player, [64, 5]), 0);
  assert.equal(await cmd(player, [64, 13]), 0);
  assert.equal(await cmd(player, [64, 20]), 0);
  assert.equal(await cmd(player, [64, 28], [0]), 0);
  assert.equal(await cmd(player, [64, 33]), 0);
  assert.equal(await cmd(player, [64, 37]), 0);
  assert.equal(await cmd(player, [64, 41], [27]), 0);
  assert.equal(await cmd(player, [64, 55]), 0);
  assert.equal(await cmd(player, [64, 89]), 0);
  assert.equal(await cmd(player, [64, 91]), 0);
  assert.equal(await cmd(player, [64, 94]), 0);
  assert.equal(await cmd(player, [64, 96], [0]), 0);
  await player.restoreSave({...snap, waitsForInput: false});

  assert.equal(player.scriptAutoMode, true, 'scriptAutoMode restored');
  assert.equal(player.systemSkipDisabled, true, 'systemSkipDisabled restored');
  assert.equal(player.scriptMsgBackDisabled, true, 'scriptMsgBackDisabled restored');
  assert.equal(player.mouseMoveByKeyDisabled, true, 'mouseMoveByKeyDisabled restored');
  assert.equal(player.scriptMessageNowait, true, 'scriptMessageNowait restored');
  assert.equal(player.shortcutDisabled, true, 'shortcutDisabled restored');
  assert.equal(player.scriptBgmFade, true, 'scriptBgmFade restored');
  assert.equal(scriptFade.at(-1), true, 'BGM fade pushed again on restore');
  assert.equal(player.endMsgByKeyDisabled, true, 'endMsgByKeyDisabled restored');
  assert.deepEqual(player.scriptFont, {name: 'Story font', bold: 0, shadow: 1});
  assert.deepEqual(fontCalls.at(-1), ['Story font', false, 1]);
  assert.equal(await cmd(player, [64, 97]), 0, 'scriptFlag96 gap byte stays live');
  assert.equal(await cmd(player, [64, 29]), 1);
});

test('system root 92 capture existence, debug gate and calendar refs (cmd:92.12 cmd:92.13 cmd:92.14) compose capture store, message box and property refs', async () => {
  const {player} = makePlayer({'GLOBAL_FLAG.CNT': '8'});
  await player.saveStore.update((records) => {
    records.set('capture:album/test.png', Uint8Array.from([137, 80, 78, 71]));
  });
  assert.equal(await cmd(player, [92, 12], ['ALBUM\\TEST.PNG']), 1);
  assert.equal(await cmd(player, [92, 12], ['album\\test.png']), 1);
  assert.equal(await cmd(player, [92, 12], ['missing.png']), 0);
  assert.equal(await cmd(player, [92, 12], ['../Outside.png']), 0);

  // Release debug gate returns 0 without opening the message box; real
  // yes/no prompts still route through the same message box boundary.
  const boxes = [];
  player.messageBox = {
    messageBox: async (...args) => {
      boxes.push(args);
      return 2;
    },
  };
  assert.equal(await cmd(player, [92, 13]), 0);
  assert.deepEqual(boxes, []);
  assert.equal(await cmd(player, [92, 18], ['Save?']), 1);
  assert.deepEqual(boxes, [['Save?', '', 1]]);

  // 92.14 writes SYSTEMTIME into VM element refs through the real property
  // bank, so the values round-trip through Z flags.
  player.vm.assign = (path, value) => player.property(path, value);
  const RealDate = globalThis.Date;
  const fixed = new RealDate(2024, 1, 29, 23, 58, 57, 123);
  globalThis.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length === 0 ? [fixed.getTime()] : args));
    }
    static now() {
      return fixed.getTime();
    }
  };
  try {
    const refs = Array.from({length: 8}, (_, i) => [31, -1, i]);
    assert.equal(await cmd(player, [92, 14], refs), 0);
    const expected = [2024, 2, 29, 4, 23, 58, 57, 123];
    for (let i = 0; i < expected.length; i++) {
      assert.equal(prop(player, [31, -1, i]), expected[i], `calendar slot ${i}`);
    }
    // Non-array slots are skipped; valid array refs still update.
    assert.equal(await cmd(player, [92, 14], [[31, -1, 0], 42, [31, -1, 2]]), 0);
    assert.equal(prop(player, [31, -1, 0]), 2024);
    assert.equal(prop(player, [31, -1, 2]), 29);
  } finally {
    globalThis.Date = RealDate;
  }
});

test('editbox root 97 create/destroy/focus/clear and check_enter/check_escape (cmd:97.-1.*.1 cmd:97.-1.*.4 cmd:97.-1.*.5 cmd:97.-1.*.6) compose real DOM inputs and input results', async (t) => {
  const {player} = makePlayer();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const makeInput = () => ({
    style: {},
    value: '',
    listeners: new Map(),
    focusCalls: 0,
    removed: false,
    setAttribute() {},
    addEventListener(name, fn) {
      this.listeners.set(name, fn);
    },
    remove() {
      this.removed = true;
    },
    focus() {
      this.focusCalls++;
    },
    setSelectionRange(a, b) {
      this.selection = [a, b];
    },
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {createElement: makeInput},
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  let stageFocus = 0;
  const ui = {
    edits: new Map(),
    editLayer: {
      children: [],
      append(el) {
        this.children.push(el);
      },
      replaceChildren() {
        this.children = [];
      },
    },
    stage: {
      focus() {
        stageFocus++;
      },
    },
    message: {style: {fontFamily: 'Yu Gothic'}},
  };
  player.display.editBox = (id, command, n, s) => siglusEditBox(ui, id, command, n, s);
  player.display.clearEditBoxInputs = () => siglusClearEditBoxInputs(ui);

  // Create box 0 and set/get text with the caret at the end.
  assert.equal(await cmd(player, [97, -1, 0, 0], [10, 20, 300, 40, 14]), 0);
  const input = ui.edits.get(0).input;
  assert.match(input.style.cssText, /left:10px;top:20px;width:300px;height:40px;font-size:14px/);
  assert.equal(input.style.fontFamily, 'Yu Gothic');
  assert.equal(await cmd(player, [97, -1, 0, 2], ['Player']), 0);
  assert.equal(await cmd(player, [97, -1, 0, 3]), 'Player');
  assert.deepEqual(input.selection, [6, 6]);

  // Focus (op 6) calls the real DOM focus path.
  input.focusCalls = 0;
  assert.equal(await cmd(player, [97, -1, 0, 6]), 0);
  assert.equal(input.focusCalls, 1);

  // Enter and Escape keydown handlers feed check_enter (op 4) and
  // check_escape (op 5); clear_input resets every box result.
  input.listeners.get('keydown')({
    key: 'Enter',
    isComposing: false,
    stopPropagation() {},
    preventDefault() {},
  });
  assert.equal(await cmd(player, [97, -1, 0, 4]), 1);
  assert.equal(await cmd(player, [97, -1, 0, 5]), 0);
  input.listeners.get('keydown')({
    key: 'Escape',
    isComposing: false,
    stopPropagation() {},
    preventDefault() {},
  });
  assert.equal(await cmd(player, [97, -1, 0, 4]), 0);
  assert.equal(await cmd(player, [97, -1, 0, 5]), 1);
  assert.equal(await cmd(player, [97, 1]), 0);
  assert.equal(await cmd(player, [97, -1, 0, 4]), 0);
  assert.equal(await cmd(player, [97, -1, 0, 5]), 0);

  // Destroy (op 1) removes the DOM input, clears its text and moves stage
  // focus; the entry stays in the edit vector with its text empty.
  assert.equal(await cmd(player, [97, -1, 1, 0], [0, 0, 100, 20, 12]), 0);
  const input1 = ui.edits.get(1).input;
  assert.equal(await cmd(player, [97, -1, 1, 2], ['Bye']), 0);
  assert.equal(input1.value, 'Bye');
  assert.equal(await cmd(player, [97, -1, 1, 1]), 0);
  assert.equal(input1.removed, true);
  assert.equal(input1.value, '');
  assert.ok(stageFocus >= 1);
  assert.equal(await cmd(player, [97, -1, 1, 3]), '');
  assert.equal(await cmd(player, [97, -1, 1, 4]), 0);
  // Out-of-range box is still bounded by EDITBOX.CNT (preset 4).
  assert.equal(await cmd(player, [97, -1, 4, 1]), 0);
  assert.equal(await cmd(player, [97, -1, 4, 4]), 0);
  assert.equal(await cmd(player, [97, -1, 4, 3]), '');
});
