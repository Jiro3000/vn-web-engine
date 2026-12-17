// Wave 2 Lane 1: multi-subsystem stateful interaction tests for SiglusEngine
// object-commands.ts (stage.object front/back, EXCALL object aliases, timed
// clip/rep/frame-action channels, movies, weather, number sprites, GAN load,
// child/grandchild object trees, save/restore, audio and button queries).
import assert from 'node:assert/strict';
import test from 'node:test';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {MemoryStore} from '../dist/platform/store.js';
import {SiglusJoypad} from '../dist/engines/siglus/joypad.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';

// --- Mock player host ------------------------------------------------------
// Real SiglusPlayer prototype dispatch over synthetic display/audio edges,
// following the siglus-anemoi-scene-sweep / siglus-stateful-interactions
// idiom. Display/graphics and audio playback IO are recorded stubs; every
// command/property decision under test is the production dispatch.

if (!globalThis.localStorage) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
}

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
    ['CONFIG.NO_WIPE_ANIME.ONOFF', '0'],
    ['CONFIG.NO_MWND_ANIME.ONOFF', '0'],
    ['CONFIG.KOE_DONT_STOP.ONOFF', '0'],
    ['BUTTON_ACTION.0', 'btn0'],
    ['BUTTON_ACTION.1', 'btn1'],
    ['BUTTON_ACTION.2', 'btn2'],
    ...Object.entries(configOverrides),
  ]);
  const calls = {
    bgmStart: [],
    bgmLevel: [],
    bgmPause: [],
    bgmStop: [],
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
    numberGraphics: [],
    openMovies: [],
    movieWaits: [],
    delay: [],
    frameCallbacks: [],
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
      calls.numberGraphics.push(name);
      return {name, width: 32, height: 32};
    },
    async numberedLooseGraphic() {
      return null;
    },
    async openMovie(name, loop) {
      const movie = {
        name,
        loop: Boolean(loop),
        width: 1920,
        height: 1080,
        playing: false,
        active: true,
        duration: 4000,
        rawTime: 0,
        pausedAt: 0,
        closed: false,
        calls: [],
        play() {
          this.playing = true;
          this.calls.push(['play']);
        },
        pause() {
          this.playing = false;
          this.calls.push(['pause']);
        },
        seek(time) {
          this.rawTime = time | 0;
          this.pausedAt = time | 0;
          this.calls.push(['seek', time | 0]);
        },
        endLoop() {
          this.loop = false;
          this.calls.push(['endLoop']);
        },
        close() {
          this.closed = true;
          this.calls.push(['close']);
        },
        setVolume() {},
        frame() {
          return new Uint8ClampedArray(4);
        },
      };
      calls.openMovies.push(movie);
      return movie;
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
    pauseBgm(f) {
      calls.bgmPause.push(f);
    },
    resumeBgm(fade, delay) {
      calls.bgmPause.push(['resume', fade, delay]);
    },
    stop(ch, fade) {
      calls.stops.push([ch, fade]);
      if (ch === 'bgm') {
        calls.bgmStop.push(fade);
        bgmName = '';
      }
      levels.delete(ch);
    },
    bgmName: () => bgmName,
    channelState: () => (bgmName ? 1 : 0),
    hasBgmTrack: () => false,
    isLoopingBgm: () => false,
    bgmStart(name, loop, fadeIn, fadeOut, _zero, start) {
      bgmName = name;
      calls.bgmStart.push([name, loop, fadeIn, fadeOut, start]);
    },
    async readyBgm(name, loop, fadeOut, start) {
      calls.bgmStart.push(['ready', name, loop, fadeOut, start]);
    },
    bgmPlayPosition: () => 0,
    fadeRemaining: () => 0,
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
    },
    bgmCheckpoint: () => (bgmName ? {name: bgmName, loop: true} : undefined),
    async restoreBgm(saved, level) {
      bgmName = saved?.name ?? '';
      if (level !== undefined) levels.set('bgm', level);
    },
    pcmCheckpoint: () => [],
    async restorePcm() {},
    setScriptBgmFade() {},
    effectStart(ch, name) {
      calls.effectStarts.push([ch, name]);
    },
    async effect() {},
    voiceStart() {},
    async voice() {},
    pcmStart(channel, source, ready, fade) {
      calls.pcmStart.push([channel, source, ready, fade]);
    },
    async pcm() {},
    pausePcm() {},
    resumePcm() {},
    stopPcmChannels() {},
    stopEffects() {},
    prefetchSound() {},
    prefetchVoice() {},
    waitForEnd: async () => {},
    channelRemainingMs: () => 0,
    isPending: () => false,
  };
  const player = Object.create(SiglusPlayer.prototype);
  Object.assign(player, {
    root: {dataset: {}},
    game: {
      config,
      saveKey: 'cross-subsystem-test',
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
    delay: async (time, skippable, skipImmediately) => {
      calls.delay.push([time, skippable, skipImmediately]);
      return 0;
    },
    nextInput: async () => {},
    waitAtPage: async () => {},
    waitAudio: async () => 0,
    waitObjectMovie: async (movie, skippable) => {
      calls.movieWaits.push([movie?.name, skippable]);
      if (movie) movie.playing = false;
      return movie?.waitResult ?? 0;
    },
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
      canSuspend: true,
      callScene: async (scene, command, args) => {
        calls.frameCallbacks.push([scene, command, args]);
        return 0;
      },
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

const cmd = (player, path, args = [], named = []) =>
  player.command({path, args, named, scene: 'main', line: 1});
const prop = (player, path, value) => player.property(path, value);

async function saveRoundTrip(player) {
  const snap = JSON.parse(JSON.stringify(player.captureSave(false, false)));
  await player.restoreSave({...snap, waitsForInput: false});
  return snap;
}

// --- dst_clip eve channels (105/106/108) with save/restore + audio ---------

test('dst_clip_eve 105/106/108 (cmd:38.2.-1.*.105.0 cmd:38.2.-1.*.106.0 cmd:38.2.-1.*.108.0) compose with clip props, wait, save/restore and audio', async () => {
  const {player, calls} = makePlayer();
  const front = () => player.objects[0].get(5);

  assert.equal(prop(player, [38, 2, -1, 5, 18], 1), 1, 'clip_use enabled');
  assert.equal(await cmd(player, [38, 2, -1, 5, 105, 0], [111, 5000, 0, 0]), 0);
  assert.equal(prop(player, [38, 2, -1, 5, 19]), 111, '105 sets clip left');
  assert.equal(await cmd(player, [38, 2, -1, 5, 106, 0], [222, 5000, 0, 0]), 0);
  assert.equal(prop(player, [38, 2, -1, 5, 20]), 222, '106 sets clip top');
  assert.equal(await cmd(player, [38, 2, -1, 5, 108, 0], [444, 5000, 0, 0]), 0);
  assert.equal(prop(player, [38, 2, -1, 5, 22]), 444, '108 sets clip bottom');

  assert.equal(front().intEvents.get('dstClip:0')?.mode, 0);
  assert.equal(front().intEvents.get('dstClip:0')?.anchored, true);
  assert.deepEqual(
    [front().intEvents.get('dstClip:1')?.target, front().intEvents.get('dstClip:3')?.target],
    [222, 444],
  );

  // Cross-subsystem: audio and save/restore carry the live clip events.
  assert.equal(await cmd(player, [42, 1], ['clip_bgm']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'clip_bgm');
  const snap = await saveRoundTrip(player);
  assert.ok(snap.stageObjects, 'stage objects serialized');
  assert.equal(snap.bgm, 'clip_bgm', 'audio checkpoint serialized');

  // Mutate the live clips/events, then prove restore brought the saved state back.
  prop(player, [38, 2, -1, 5, 19], 1);
  front().intEvents.delete('dstClip:1');
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(prop(player, [38, 2, -1, 5, 19]), 111, 'clip left restored');
  assert.equal(prop(player, [38, 2, -1, 5, 20]), 222, 'clip top restored');
  assert.equal(prop(player, [38, 2, -1, 5, 22]), 444, 'clip bottom restored');
  assert.equal(front().intEvents.get('dstClip:1')?.target, 222, 'event channel restored');

  // wait (op 4) clears the 105 event and preserves the settled clip bound.
  const beforeDelay = calls.delay.length;
  assert.equal(await cmd(player, [38, 2, -1, 5, 105, 4]), 0);
  assert.ok(calls.delay.length > beforeDelay, 'wait delayed for the clip event');
  assert.equal(front().intEvents.has('dstClip:0'), false, '105 wait cleared its event');
  assert.equal(prop(player, [38, 2, -1, 5, 19]), 111, 'wait preserved settled clip left');
});

// --- object.f resized intlist across story front and EXCALL front ----------

test('object.f resize/set/get_size (cmd:38.2.-1.*.111.2 cmd:65.1.2.-1.*.111.2 cmd:38.2.-1.*.111.9 cmd:65.1.2.-1.*.111.9 cmd:65.-1.*.1.2.-1.*.111.9 cmd:65.2.2.-1.*.111.9) across story + EXCALL', async () => {
  const {player} = makePlayer();
  const front = () => player.objects[0].get(5);

  assert.equal(await cmd(player, [38, 2, -1, 5, 111, 2], [3]), 0, 'front f.resize grow');
  assert.equal(await cmd(player, [38, 2, -1, 5, 111, 9]), 3, 'front f.get_size');
  assert.equal(await cmd(player, [38, 2, -1, 5, 111, 1], [0, 7, 8, 9]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 5, 111, 2], [5]), 0, 'front f.resize grow again');
  assert.equal(await cmd(player, [38, 2, -1, 5, 111, 9]), 5);
  assert.equal(await cmd(player, [38, 2, -1, 5, 111, 2], [2]), 0, 'front f.resize shrink');
  assert.equal(await cmd(player, [38, 2, -1, 5, 111, 9]), 2, 'front f.get_size after shrink');
  assert.equal(prop(player, [38, 2, -1, 5, 111, -1, 0]), 7);
  assert.equal(prop(player, [38, 2, -1, 5, 111, -1, 1]), 8);
  assert.equal(prop(player, [38, 2, -1, 5, 111, -1, 2]), 0, 'shrunk slot rejected');
  assert.equal(prop(player, [38, 2, -1, 5, 111, -1, 1], 88), 88);
  assert.equal(await cmd(player, [38, 2, -1, 5, 111, 9]), 2);
  await assert.rejects(
    cmd(player, [38, 2, -1, 5, 111, 2], [0x40000000]),
    /Siglus vector too long/,
    'front f.resize over native 0x3fffffff cap throws',
  );

  // Save/restore keeps the story flag vector intact.
  const snap = await saveRoundTrip(player);
  front().flags.length = 0;
  await player.restoreSave({...snap, waitsForInput: false});
  assert.deepEqual(front().flags, [7, 88]);
  assert.equal(await cmd(player, [38, 2, -1, 5, 111, 9]), 2);

  // EXCALL front/back pages are independent object receivers.
  assert.equal(await cmd(player, [65, 4]), 0, 'excall alloc');
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 111, 2], [4]), 0, 'excall front f.resize');
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 111, 1], [0, 1, 2, 3, 4]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 111, 9]), 4, 'excall front f.get_size');
  assert.equal(
    await cmd(player, [65, -1, 1, 1, 2, -1, 5, 111, 9]),
    4,
    'indexed EXCALL alias routes to the system front page',
  );
  assert.deepEqual(player.systemObjects.get(5).flags, [1, 2, 3, 4]);
  assert.deepEqual(front().flags, [7, 88], 'story front untouched by EXCALL writes');

  assert.equal(await cmd(player, [65, 2, 2, -1, 5, 111, 9]), 0, 'unresized EXCALL back size');
  assert.equal(await cmd(player, [65, 2, 2, -1, 5, 111, 2], [2]), 0, 'EXCALL back f.resize');
  assert.equal(await cmd(player, [65, 2, 2, -1, 5, 111, 1], [0, 21, 22]), 0);
  assert.equal(await cmd(player, [65, 2, 2, -1, 5, 111, 9]), 2, 'EXCALL back f.get_size');
  assert.deepEqual(player.systemBackObjects.get(5).flags, [21, 22]);
});

// --- x_rep_eve 112 set / wait / resize across all aliases ------------------

test('x_rep_eve 112 set/wait/resize (cmd:38.2.-1.*.112.-1.*.0 cmd:37.2.-1.*.112.-1.*.0 cmd:65.1.2.-1.*.112.-1.*.0 cmd:38.2.-1.*.112.-1.*.4 cmd:37.2.-1.*.112.-1.*.4 cmd:65.1.2.-1.*.112.-1.*.4 cmd:38.2.-1.*.112.1) across story front/back/EXCALL', async () => {
  const {player, calls} = makePlayer();
  const front = () => player.objects[0].get(5);
  const back = () => player.objects[1].get(5);

  assert.equal(await cmd(player, [38, 2, -1, 5, 112, 1], [2]), 0, 'front x_rep_eve resize');
  assert.equal(front().offsetEventCounts.x, 2);
  assert.equal(await cmd(player, [38, 2, -1, 5, 112, -1, 0, 0], [75, 500, 0, 0]), 0);
  assert.equal(prop(player, [38, 2, -1, 5, 54, -1, 0]), 75, 'front x_rep set target');
  assert.equal(await cmd(player, [38, 2, -1, 5, 112, -1, 1, 0], [85, 500, 0, 0]), 0);
  assert.equal(prop(player, [38, 2, -1, 5, 54, -1, 1]), 85);
  const frontEv = front().offsetEvents.x.get(0);
  assert.equal(frontEv.from, 0, 'event from defaults to prior offset');
  assert.equal(frontEv.time.duration, 500);
  assert.equal(frontEv.anchored, true, 'front event anchors');

  const frontDelayBefore = calls.delay.length;
  assert.equal(await cmd(player, [38, 2, -1, 5, 112, -1, 0, 4]), 0, 'front x_rep wait');
  assert.ok(calls.delay.length > frontDelayBefore, 'front x_rep wait delayed');
  assert.equal(front().offsetEvents.x.has(0), false, 'front wait cleared slot 0');
  assert.equal(front().offsetEvents.x.has(1), true, 'front wait left slot 1');
  assert.equal(prop(player, [38, 2, -1, 5, 54, -1, 0]), 75, 'wait preserved settled offset');

  // Back-stage events run on the frozen stage clock (full duration+delay).
  assert.equal(await cmd(player, [37, 2, -1, 5, 112, -1, 0, 0], [66, 100000, 0, 0]), 0);
  assert.equal(prop(player, [37, 2, -1, 5, 54, -1, 0]), 66);
  const backEv = back().offsetEvents.x.get(0);
  assert.equal(backEv.anchored, undefined, 'back event unanchored');
  backEv.started = performance.now() - 999999;
  const backDelayBefore = calls.delay.length;
  assert.equal(await cmd(player, [37, 2, -1, 5, 112, -1, 0, 4]), 0, 'back x_rep wait');
  assert.ok(calls.delay.length > backDelayBefore, 'back x_rep wait delayed full span');
  assert.deepEqual(calls.delay.at(-1), [100000, false, undefined]);
  assert.equal(back().offsetEvents.x.has(0), false, 'back wait cleared event');
  assert.equal(prop(player, [37, 2, -1, 5, 54, -1, 0]), 66);

  // EXCALL front alias.
  assert.equal(await cmd(player, [65, 4]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 112, 1], [1]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 112, -1, 0, 0], [88, 1000, 10, 2]), 0);
  assert.equal(prop(player, [65, 1, 2, -1, 5, 54, -1, 0]), 88);
  const excallEv = player.systemObjects.get(5).offsetEvents.x.get(0);
  assert.equal(excallEv.anchored, true, 'EXCALL front event anchors');
  const excallDelayBefore = calls.delay.length;
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 112, -1, 0, 4]), 0, 'EXCALL wait');
  assert.ok(calls.delay.length > excallDelayBefore);
  assert.equal(calls.delay.at(-1)?.[1], false, 'EXCALL op4 wait is non-skippable');
  assert.equal(player.systemObjects.get(5).offsetEvents.x.has(0), false);
  assert.equal(prop(player, [65, 1, 2, -1, 5, 54, -1, 0]), 88);

  // 112.1 shrink prunes out-of-range slot events.
  assert.equal(await cmd(player, [38, 2, -1, 5, 112, 1], [1]), 0);
  assert.equal(front().offsetEventCounts.x, 1);
  assert.equal(front().offsetEvents.x.has(1), false, 'resize pruned slot 1');
});

// --- y_rep_eve 113 set/wait_key/set_real/resize across front/back -----------

test('y_rep_eve 113 set/wait/set_real/resize (cmd:38.2.-1.*.113.-1.*.0 cmd:37.2.-1.*.113.-1.*.0 cmd:38.2.-1.*.113.-1.*.4 cmd:37.2.-1.*.113.-1.*.4 cmd:38.2.-1.*.113.-1.*.7 cmd:37.2.-1.*.113.-1.*.7 cmd:38.2.-1.*.113.1) across stage pages', async () => {
  const {player, calls} = makePlayer();
  const front = () => player.objects[0].get(5);
  const back = () => player.objects[1].get(5);

  assert.equal(await cmd(player, [38, 2, -1, 5, 113, 1], [2]), 0, 'front y_rep_eve resize');
  assert.equal(await cmd(player, [38, 2, -1, 5, 113, -1, 0, 0], [88, 1000, 0, 0]), 0);
  assert.equal(prop(player, [38, 2, -1, 5, 63, -1, 0]), 88, 'front y_rep set target');
  assert.equal(await cmd(player, [38, 2, -1, 5, 113, -1, 1, 7], [91, 1000, 0, 0]), 0);
  assert.equal(prop(player, [38, 2, -1, 5, 63, -1, 1]), 91, 'set_real target stored');
  assert.equal(front().offsetEvents.y.get(1)?.mode, undefined);
  assert.equal(front().offsetEvents.y.get(1)?.time.duration, 1000);
  assert.equal(front().offsetEvents.y.get(1)?.anchored, true);

  assert.equal(await cmd(player, [38, 2, -1, 5, 113, -1, 0, 4]), 0, 'front y_rep wait');
  assert.equal(front().offsetEvents.y.has(0), false, 'front y wait cleared slot 0');
  assert.equal(prop(player, [38, 2, -1, 5, 63, -1, 0]), 88);
  assert.equal(await cmd(player, [38, 2, -1, 5, 113, -1, 1, 4]), 0);
  assert.equal(front().offsetEvents.y.has(1), false, 'front y wait cleared slot 1');
  assert.equal(prop(player, [38, 2, -1, 5, 63, -1, 1]), 91);

  // Back-stage set/set_real and frozen-clock wait.
  assert.equal(await cmd(player, [37, 2, -1, 5, 113, -1, 0, 0], [77, 100000, 0, 0]), 0);
  assert.equal(prop(player, [37, 2, -1, 5, 63, -1, 0]), 77);
  assert.equal(await cmd(player, [37, 2, -1, 5, 113, -1, 1, 7], [78, 100000, 0, 0]), 0);
  assert.equal(prop(player, [37, 2, -1, 5, 63, -1, 1]), 78);
  const backEv = back().offsetEvents.y.get(0);
  assert.equal(backEv.anchored, undefined, 'back y event unanchored');
  backEv.started = performance.now() - 999999;
  const beforeBackDelay = calls.delay.length;
  assert.equal(await cmd(player, [37, 2, -1, 5, 113, -1, 0, 4]), 0, 'back y_rep wait');
  assert.ok(calls.delay.length > beforeBackDelay);
  assert.deepEqual(calls.delay.at(-1), [100000, false, undefined]);
  assert.equal(back().offsetEvents.y.has(0), false);
  assert.equal(prop(player, [37, 2, -1, 5, 63, -1, 0]), 77);
  assert.equal(await cmd(player, [37, 2, -1, 5, 113, -1, 1, 4]), 0);
  assert.equal(back().offsetEvents.y.has(1), false);

  // 113.1 resize to 0 prunes every slot event and count clamps to zero.
  assert.equal(await cmd(player, [38, 2, -1, 5, 113, -1, 0, 0], [60, 500, 0, 0]), 0);
  assert.equal(front().offsetEvents.y.has(0), true);
  assert.equal(await cmd(player, [38, 2, -1, 5, 113, 1], [0]), 0);
  assert.equal(front().offsetEventCounts.y, 0, '113.1 count clamp at zero');
  assert.equal(front().offsetEvents.y.has(0), false, '113.1 resize to 0 purged slot 0');
  assert.equal(await cmd(player, [38, 2, -1, 5, 113, -1, 0, 0], [61, 500, 0, 0]), 0);
  assert.equal(prop(player, [38, 2, -1, 5, 63, -1, 0]), 60, 'out-of-range slot set no-ops');
});

// --- frame_action_ch 115 resize/start/end/count across all aliases ---------

test('frame_action_ch 115 resize/start/end/count (cmd:38.2.-1.*.115.-1.*.1 cmd:37.2.-1.*.115.-1.*.1 cmd:38.2.-1.*.115.-1.*.2 cmd:65.1.2.-1.*.115.-1.*.2 cmd:37.2.-1.*.115.1 cmd:38.2.-1.*.115.2 cmd:65.1.2.-1.*.115.2) drives real frame actions', async () => {
  const {player, calls} = makePlayer();
  const front = () => player.objects[0].get(5);
  const back = () => player.objects[1].get(5);
  player.game.pack.commandNames.push('on_tick');
  player.game.pack.commandScenes.push(0, 0);

  assert.equal(await cmd(player, [38, 2, -1, 5, 115, 1], [2]), 0, 'front channel resize');
  assert.equal(await cmd(player, [38, 2, -1, 5, 115, 2]), 2, 'front channel count');
  assert.equal(front().frameActionChannelCount, 2);
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 115, -1, 0, 1], [500, 'on_tick', 'extra']),
    0,
    'front channel start',
  );
  const frontAction = player.frameActions.get('38.2.-1.5.115.-1.0');
  assert.ok(frontAction, 'front frame action registered');
  assert.equal(frontAction.command, 'on_tick');
  assert.equal(frontAction.endTime, 500);
  assert.deepEqual(frontAction.args, ['extra']);
  assert.equal(frontAction.realTime, false);
  const callbacksBefore = calls.frameCallbacks.length;
  assert.equal(await cmd(player, [38, 2, -1, 5, 115, -1, 0, 2]), 0, 'front channel end');
  assert.equal(player.frameActions.has('38.2.-1.5.115.-1.0'), false);
  assert.equal(calls.frameCallbacks.length, callbacksBefore + 1);
  assert.equal(calls.frameCallbacks.at(-1)?.[0], 'main');
  assert.equal(calls.frameCallbacks.at(-1)?.[1], 'on_tick');
  assert.equal(calls.frameCallbacks.at(-1)?.[2]?.[0]?.[4], 115);
  assert.equal(calls.frameCallbacks.at(-1)?.[2]?.[1]?.[3], 5);
  assert.equal(calls.frameCallbacks.at(-1)?.[2]?.[2], 'extra');

  // Out-of-range channel index (== resized count) is a handled no-op.
  assert.equal(await cmd(player, [38, 2, -1, 5, 115, -1, 2, 1], [500, 'on_tick']), 0);
  assert.equal(player.frameActions.has('38.2.-1.5.115.-1.2'), false);

  // Back stage resize shrinks and purges removed channel actions/counters.
  assert.equal(await cmd(player, [37, 2, -1, 5, 115, 1], [3]), 0, 'back channel resize');
  assert.equal(await cmd(player, [37, 2, -1, 5, 115, 2]), 3);
  for (let ch = 0; ch < 3; ch++) {
    player.frameActions.set(`37.2.-1.5.115.-1.${ch}`, {
      path: [37, 2, -1, 5, 115, -1, ch],
    });
    player.frameActionCounters.set(`37.2.-1.5.115.-1.${ch}`, {});
  }
  assert.equal(await cmd(player, [37, 2, -1, 5, 115, 1], [1]), 0, 'back channel shrink');
  assert.equal(await cmd(player, [37, 2, -1, 5, 115, 2]), 1, 'back channel count after shrink');
  assert.equal(back().frameActionChannelCount, 1);
  assert.equal(player.frameActions.has('37.2.-1.5.115.-1.0'), true);
  assert.equal(player.frameActions.has('37.2.-1.5.115.-1.1'), false);
  assert.equal(player.frameActions.has('37.2.-1.5.115.-1.2'), false);
  assert.equal(player.frameActionCounters.has('37.2.-1.5.115.-1.1'), false);
  assert.equal(await cmd(player, [37, 2, -1, 5, 115, -1, 0, 1], [1000, 'on_tick']), 0);
  assert.equal(player.frameActions.has('37.2.-1.5.115.-1.0'), true);
  assert.equal(await cmd(player, [37, 2, -1, 5, 115, -1, 0, 2]), 0);
  assert.equal(player.frameActions.has('37.2.-1.5.115.-1.0'), false);

  // EXCALL front aliases for end and count.
  assert.equal(await cmd(player, [65, 4]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 38], ['ex_fa', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 115, 1], [2]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 115, 2]), 2, 'EXCALL channel count');
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 115, -1, 0, 1], [700, 'on_tick']), 0);
  assert.equal(player.frameActions.has('65.1.2.-1.5.115.-1.0'), true);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 115, -1, 0, 2]), 0, 'EXCALL channel end');
  assert.equal(player.frameActions.has('65.1.2.-1.5.115.-1.0'), false);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 115, 1], [1]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 115, 2]), 1, 'EXCALL count after shrink');
});

// --- movie commands 120/121/126/127/128/137 --------------------------------

test('movie create/resume/active/wait/seek (cmd:38.2.-1.*.120 cmd:65.1.2.-1.*.120 cmd:37.2.-1.*.121 cmd:38.2.-1.*.121 cmd:37.2.-1.*.126 cmd:65.1.2.-1.*.126 cmd:38.2.-1.*.127 cmd:38.2.-1.*.128 cmd:38.2.-1.*.137) over display playback', async () => {
  const {player, calls} = makePlayer();
  const front = () => player.objects[0].get(5);
  const back = () => player.objects[1].get(5);

  assert.equal(await cmd(player, [38, 2, -1, 5, 120], ['once.omv', 1, 30, 40]), 0);
  const once = calls.openMovies.at(-1);
  assert.equal(once.name, 'once.omv');
  assert.equal(once.loop, false, '120 opens non-looping');
  assert.equal(front().type, 9);
  assert.deepEqual(front().movieMeta, {
    loop: false,
    autoFree: true,
    readyOnly: false,
    realTime: true,
  });
  assert.equal(front().x, 30);
  assert.equal(front().y, 40);
  assert.equal(front().visible, true);
  assert.equal(once.playing, true, 'create starts playback');
  assert.equal(await cmd(player, [38, 2, -1, 5, 127]), 1, '127 active');
  once.active = false;
  assert.equal(await cmd(player, [38, 2, -1, 5, 127]), 0, '127 reads active flag, not playing');
  once.active = true;
  once.pause();
  assert.equal(await cmd(player, [38, 2, -1, 5, 127]), 1, '127 active while paused');
  assert.equal(await cmd(player, [38, 2, -1, 5, 126]), 0, '126 resume');
  assert.equal(once.playing, true);
  assert.deepEqual(once.calls.at(-1), ['play']);
  assert.equal(await cmd(player, [38, 2, -1, 5, 137], [4500]), 0, '137 seek');
  assert.equal(once.rawTime, 4500);
  assert.equal(once.pausedAt, 4500);
  assert.equal(await cmd(player, [38, 2, -1, 5, 128]), 0, '128 movie wait');
  assert.deepEqual(calls.movieWaits.at(-1), ['once.omv', false], '128 is non-skippable');
  assert.equal(player.objects[0].has(5), false, 'autoFree movie dropped after wait');

  // EXCALL front movie aliases.
  assert.equal(await cmd(player, [65, 4]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 120], ['ex_once.omv', 1, 10, 20]), 0);
  const exMovie = calls.openMovies.at(-1);
  assert.equal(exMovie.name, 'ex_once.omv');
  assert.equal(exMovie.loop, false);
  assert.equal(player.systemObjects.get(5).type, 9);
  assert.equal(player.systemObjects.get(5).movieMeta.loop, false);
  exMovie.pause();
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 126]), 0, 'EXCALL 126 resume');
  assert.equal(exMovie.playing, true);
  assert.deepEqual(exMovie.calls.at(-1), ['play']);

  // Back story looping movie + resume.
  assert.equal(await cmd(player, [37, 2, -1, 5, 121], ['loop.omv', 1, 11, 22]), 0);
  const loopBack = calls.openMovies.at(-1);
  assert.equal(loopBack.name, 'loop.omv');
  assert.equal(loopBack.loop, true, '121 opens looping');
  assert.equal(back().movieMeta.loop, true);
  assert.equal(back().x, 11);
  assert.equal(back().y, 22);
  loopBack.pause();
  assert.equal(await cmd(player, [37, 2, -1, 5, 126]), 0, 'back 126 resume');
  assert.equal(loopBack.playing, true);
  assert.deepEqual(loopBack.calls.at(-1), ['play']);

  // Front story looping movie alias.
  assert.equal(await cmd(player, [38, 2, -1, 5, 121], ['loop_front.omv', 1, 33, 44]), 0);
  const loopFront = calls.openMovies.at(-1);
  assert.equal(loopFront.name, 'loop_front.omv');
  assert.equal(loopFront.loop, true);
  assert.equal(front().movieMeta.loop, true);
  assert.equal(front().x, 33);
  assert.equal(front().y, 44);

  // Cross-subsystem audio composition beside the object media state.
  assert.equal(await cmd(player, [42, 1], ['movie_bgm']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'movie_bgm');
});

// --- weather 129/131 and number 132/133 ------------------------------------

test('weather 129/131 and number 132/133 (cmd:38.2.-1.*.129 cmd:37.2.-1.*.129 cmd:38.2.-1.*.131 cmd:37.2.-1.*.131 cmd:37.2.-1.*.132 cmd:37.2.-1.*.133) with display graphics and save/restore', async () => {
  const {player, calls} = makePlayer();
  const front = () => player.objects[0].get(5);
  const back = () => player.objects[1].get(5);

  assert.equal(await cmd(player, [38, 2, -1, 5, 129], ['rain', 1, 10, 20]), 0);
  assert.equal(front().type, 4);
  assert.equal(front().name, 'rain');
  assert.equal(front().x, 10);
  assert.equal(front().y, 20);
  assert.equal(front().weather.mode, 0);
  assert.ok(Number.isFinite(front().weather.started));
  assert.equal(await cmd(player, [38, 2, -1, 5, 131], [111, 222, 333, 444], [2, 5, 6, 20]), 0);
  assert.equal(front().weather.mode, 2, 'type B sets mode 2');
  assert.deepEqual(front().weather.params, {2: 111, 5: 222}, 'id 6 and id 20 rejected');

  assert.equal(await cmd(player, [37, 2, -1, 5, 129], ['snow', 1, 30, 40]), 0);
  assert.equal(back().type, 4);
  assert.equal(back().name, 'snow');
  assert.equal(back().weather.mode, 0);
  assert.equal(await cmd(player, [37, 2, -1, 5, 131], [55, 66, 77], [17, 19, 6]), 0);
  assert.equal(back().weather.mode, 2);
  assert.deepEqual(back().weather.params, {17: 55, 19: 66});

  // Weather parameter writes no-op on a non-weather object.
  assert.equal(await cmd(player, [38, 2, -1, 6, 38], ['sprite_child', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 6, 131], [9], [0]), 0);
  assert.equal(player.objects[0].get(6).weather, undefined);

  const numberCallsBefore = calls.numberGraphics.length;
  const numberObj = () => player.objects[1].get(7);
  assert.equal(await cmd(player, [37, 2, -1, 7, 132], ['digits', 1, 45, 99]), 0);
  assert.equal(numberObj().type, 5);
  assert.equal(numberObj().name, 'digits');
  assert.equal(numberObj().x, 45);
  assert.equal(numberObj().y, 99);
  assert.equal(numberObj().visible, true);
  assert.equal(numberObj().number.value, 0);
  assert.equal(numberObj().frames.length, 1);
  assert.equal(calls.numberGraphics.length, numberCallsBefore + 1);
  assert.equal(calls.numberGraphics.at(-1), 'digits');

  assert.equal(await cmd(player, [37, 2, -1, 7, 133], [42]), 0, 'set_number value');
  assert.equal(numberObj().number.value, 42);
  assert.equal(await cmd(player, [37, 2, -1, 7, 136]), 42);
  assert.equal(calls.numberGraphics.length, numberCallsBefore + 2, 'value change rebuilds');
  assert.equal(await cmd(player, [37, 2, -1, 7, 133], [42.9]), 0);
  assert.equal(numberObj().number.value, 42);
  assert.equal(calls.numberGraphics.length, numberCallsBefore + 2, 'same int value no rebuild');
  assert.equal(await cmd(player, [37, 2, -1, 7, 133], [43.9]), 0);
  assert.equal(numberObj().number.value, 43);
  assert.equal(await cmd(player, [37, 2, -1, 7, 136]), 43);
  assert.equal(calls.numberGraphics.length, numberCallsBefore + 3);

  const snap = await saveRoundTrip(player);
  assert.ok(snap.stageObjects, 'stage objects serialized');
  front().weather.params = {};
  numberObj().number.value = 0;
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(front().weather.mode, 2);
  assert.deepEqual(front().weather.params, {2: 111, 5: 222});
  assert.deepEqual(back().weather.params, {17: 55, 19: 66});
  assert.equal(numberObj().number.value, 43);
});

// --- tr_rep_eve 140, tr_rep.resize 141.2, GAN load, child 124/69, grandchild 140

test('tr_rep_eve/tr_rep resize, GAN load and child button/rotate (cmd:38.2.-1.*.140.-1.*.0 cmd:38.2.-1.*.141.2 cmd:37.2.-1.*.16777216 cmd:38.2.-1.*.16777216 cmd:38.2.-1.*.93.-1.*.124 cmd:38.2.-1.*.93.-1.*.69.0 cmd:38.2.-1.*.93.-1.*.93.-1.*.140.-1.*.0) with save/restore', async () => {
  const {player, calls} = makePlayer();
  const front = () => player.objects[0].get(5);

  // tr_rep.resize grows with the native 255 default.
  assert.equal(await cmd(player, [38, 2, -1, 5, 141, 2], [3]), 0);
  assert.deepEqual(front().trOffsets, [255, 255, 255]);
  assert.equal(prop(player, [38, 2, -1, 5, 141, -1, 1]), 255);
  assert.equal(await cmd(player, [38, 2, -1, 5, 140, -1, 1, 0], [88, 5000, 0, 0]), 0);
  assert.equal(prop(player, [38, 2, -1, 5, 141, -1, 1]), 88, '140 stores tr_rep slot');
  const trEv = front().intEvents.get('tr_rep:1');
  assert.equal(trEv.mode, 0);
  assert.equal(trEv.from, 255, 'tr_rep_eve from defaults to 255');
  assert.equal(trEv.target, 88);
  assert.equal(trEv.anchored, true);
  assert.equal(await cmd(player, [38, 2, -1, 5, 140, -1, 1, 4]), 0, 'tr_rep_eve wait');
  assert.equal(front().intEvents.has('tr_rep:1'), false);
  assert.equal(prop(player, [38, 2, -1, 5, 141, -1, 1]), 88);

  // Unallocated tr_rep vector pads missing slots with the native 255 default.
  assert.equal(await cmd(player, [38, 2, -1, 6, 140, -1, 2, 0], [66, 500, 0, 0]), 0);
  assert.deepEqual(player.objects[0].get(6).trOffsets, [255, 255, 66]);
  assert.equal(player.objects[0].get(6).intEvents.get('tr_rep:2').from, 255);

  // Shrink destroys truncated tr_rep events; oversize count throws.
  assert.equal(await cmd(player, [38, 2, -1, 5, 140, -1, 1, 0], [44, 500, 0, 0]), 0);
  assert.equal(front().intEvents.has('tr_rep:1'), true);
  assert.equal(await cmd(player, [38, 2, -1, 5, 141, 2], [1]), 0);
  assert.deepEqual(front().trOffsets, [255]);
  assert.equal(front().intEvents.has('tr_rep:1'), false, 'tr_rep shrink pruned slot event');
  await assert.rejects(cmd(player, [38, 2, -1, 5, 141, 2], [0x5d1745e]), /Siglus vector too long/);

  // load_gan on front and back stage pages materializes/updates slots.
  assert.equal(await cmd(player, [38, 2, -1, 12, 16777216], ['front.gan']), 0);
  assert.equal(player.objects[0].get(12).gan.file, 'front.gan');
  assert.equal(await cmd(player, [37, 2, -1, 12, 16777216], ['back.gan']), 0);
  assert.equal(player.objects[1].get(12).gan.file, 'back.gan');
  assert.equal(await cmd(player, [38, 2, -1, 12, 16777216], ['front2.gan']), 0);
  assert.equal(player.objects[0].get(12).gan.file, 'front2.gan');
  assert.equal(player.objects[1].get(12).gan.file, 'back.gan');

  // Child creation, button result precedence, rotateX event and save/restore.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 2, 38], ['btn_child', 1, 0, 0, 0]), 0);
  const child = () => front().children.get(2);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 2, 42], [7, 2, 1, 9]), 0);
  assert.deepEqual(child().button, {id: 7, group: 2, groupNo: 2, actionNo: 1, seNo: 9});
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 2, 96]), 0, 'child select state');
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 2, 124]), 3, 'select wins');
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 2, 95]), 0, 'child normal state');
  player.display.buttonState = (group, pressed) => (pressed ? -1 : 7);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 2, 124]), 1, 'hovered -> 1');
  player.display.buttonState = (group, pressed) => (pressed ? 7 : -1);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 2, 124]), 2, 'pushed -> 2');
  player.decisions.set(2, 7);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 2, 124]), 2, 'decided -> 2');
  player.decisions.clear();
  player.display.buttonState = () => -1;
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 2, 97]), 0, 'child disable state');
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 2, 124]), 4, 'disabled -> 4');
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 2, 95]), 0);
  player.mwndBtnTouchEnabled = false;
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 2, 124]), 0, 'touch gate -> 0');
  player.mwndBtnTouchEnabled = true;

  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 2, 15], 9), 9);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 2, 69, 0], [33.9, 5000, 5, 1]), 0);
  assert.equal(child().rotateX, 33);
  const rotateEv = child().intEvents.get('ch:69');
  assert.deepEqual([rotateEv.mode, rotateEv.from, rotateEv.target, rotateEv.easing], [0, 9, 33, 1]);
  assert.equal(rotateEv.anchored, true);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 2, 69, 5]), 1, '69 check active');

  // Grandchild tr_rep_eve set + wait.
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 38], ['grand_btn', 1, 0, 0, 0]),
    0,
  );
  const grand = () => child().children.get(3);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 141, 2], [2]), 0);
  assert.deepEqual(grand().trOffsets, [255, 255]);
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 140, -1, 0, 0], [77, 5000, 0, 0]),
    0,
  );
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 141, -1, 0]), 77);
  const grandEv = grand().intEvents.get('tr_rep:0');
  assert.deepEqual([grandEv.mode, grandEv.from, grandEv.target], [0, 255, 77]);
  assert.equal(grandEv.anchored, true);

  const snap = await saveRoundTrip(player);
  assert.ok(snap.stageObjects, 'stage objects serialized');
  child().rotateX = 0;
  grand().trOffsets[0] = 0;
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(child().rotateX, 33, 'child rotateX restored');
  assert.equal(child().intEvents.get('ch:69')?.from, 9, 'child 69 event restored');
  assert.equal(grand().trOffsets[0], 77, 'grandchild tr_rep restored');
  assert.equal(grand().intEvents.get('tr_rep:0')?.target, 77, 'grandchild event restored');
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 2, 93, -1, 3, 140, -1, 0, 4]), 0);
  assert.equal(grand().intEvents.has('tr_rep:0'), false);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 2, 69, 4]), 0);
  assert.equal(child().intEvents.has('ch:69'), false);

  assert.equal(await cmd(player, [42, 1], ['tr_bgm']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'tr_bgm');
});
