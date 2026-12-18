// Wave 2 Lane 1: multi-subsystem stateful interaction tests for SiglusEngine
// object-commands.ts (stage.object front/back, EXCALL object aliases, timed
// clip/rep/frame-action channels, movies, weather, number sprites, GAN load,
// child/grandchild object trees, save/restore, audio and button queries).
import assert from 'node:assert/strict';
import test from 'node:test';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {
  siglusObjectAddress,
  siglusStagePath,
} from '../dist/engines/siglus/object-properties.js';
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

// --- center / center_rep / clip / type query --------------------------------

test('set_center/set_center_rep/set_clip and type query (cmd:37.2.-1.*.158 cmd:49.-1.*.2.-1.*.158 cmd:37.2.-1.*.159 cmd:38.2.-1.*.159 cmd:37.2.-1.*.160 cmd:49.-1.*.2.-1.*.160 cmd:38.2.-1.*.174 cmd:49.-1.*.2.-1.*.174) compose with save/restore and audio', async () => {
  const {player, calls} = makePlayer();
  const front = () => player.objects[0].get(5);
  const back = () => player.objects[1].get(5);

  // 158 set_center: story back + stage alias; 2-arg preserves centerZ.
  back().centerZ = 77;
  assert.equal(await cmd(player, [37, 2, -1, 5, 158], [512.9, 300.9]), 0);
  assert.deepEqual(back().center, [512, 300]);
  assert.equal(back().centerZ, 77);
  assert.equal(await cmd(player, [49, -1, 0, 2, -1, 5, 158], [100.9, 200.9, 9.9]), 0);
  assert.deepEqual(back().center, [100, 200]);
  assert.equal(back().centerZ, 9);
  assert.equal(prop(player, [37, 2, -1, 5, 6]), 100);
  assert.equal(prop(player, [37, 2, -1, 5, 7]), 200);
  assert.equal(prop(player, [37, 2, -1, 5, 8]), 9);
  assert.equal(front().center, undefined);

  // 159 set_center_rep: story back + front; 2-arg preserves centerRepZ.
  assert.equal(await cmd(player, [37, 2, -1, 5, 159], [777.9, 888.9, 12.9]), 0);
  assert.deepEqual(back().centerRep, [777, 888]);
  assert.equal(back().centerRepZ, 12);
  assert.equal(await cmd(player, [38, 2, -1, 5, 159], [55, 66, 44]), 0);
  assert.deepEqual(front().centerRep, [55, 66]);
  assert.equal(front().centerRepZ, 44);
  assert.equal(await cmd(player, [38, 2, -1, 5, 159], [1, 2]), 0);
  assert.deepEqual(front().centerRep, [1, 2]);
  assert.equal(front().centerRepZ, 44, '2-arg 159 preserves centerRepZ');
  assert.deepEqual(back().center, [100, 200], 'center separated from centerRep');
  assert.equal(prop(player, [38, 2, -1, 5, 9]), 1);
  assert.equal(prop(player, [38, 2, -1, 5, 10]), 2);
  assert.equal(prop(player, [38, 2, -1, 5, 11]), 44);

  // 160 set_clip normalizes the use flag with setne semantics across aliases.
  assert.equal(await cmd(player, [37, 2, -1, 5, 160], [-3, 121, 122, 123, 124]), 0);
  assert.deepEqual(back().clip, [1, 121, 122, 123, 124]);
  assert.deepEqual(
    [18, 19, 20, 21, 22].map((p) => prop(player, [37, 2, -1, 5, p])),
    [1, 121, 122, 123, 124],
  );
  assert.equal(await cmd(player, [49, -1, 0, 2, -1, 6, 160], [0, 5, 6, 7, 8]), 0);
  assert.deepEqual(player.objects[1].get(6).clip, [0, 5, 6, 7, 8]);
  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 5, 160], [7, 1, 2, 3, 4]), 0);
  assert.deepEqual(front().clip, [1, 1, 2, 3, 4]);
  assert.equal(prop(player, [38, 2, -1, 5, 18]), 1);

  // 174 require_type: typed + legacy drawable detection, missing slot no-op.
  front().type = 2;
  assert.equal(await cmd(player, [38, 2, -1, 5, 174]), 1, 'type 2 -> 1');
  front().type = 0;
  assert.equal(await cmd(player, [38, 2, -1, 5, 174]), 0, 'type 0 -> 0');
  delete front().type;
  front().frames = [];
  front().name = '';
  front().text = undefined;
  front().number = undefined;
  front().movie = undefined;
  assert.equal(await cmd(player, [38, 2, -1, 5, 174]), 0, 'empty legacy -> 0');
  front().name = 'legacy_name';
  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 5, 174]), 1, 'legacy name -> 1');
  front().name = '';
  front().frames = [{width: 1, height: 1}];
  assert.equal(await cmd(player, [38, 2, -1, 5, 174]), 1, 'legacy frames -> 1');
  front().frames = [];
  front().text = {
    value: 'x',
    font: '',
    bold: false,
    shadow: 0,
    size: 12,
    spaceX: 0,
    spaceY: 0,
    maxChars: 0,
    color: 0,
    shadowColor: 0,
    outlineColor: 0,
    shadowMode: -1,
  };
  assert.equal(await cmd(player, [38, 2, -1, 5, 174]), 1, 'legacy text -> 1');
  assert.equal(await cmd(player, [38, 2, -1, 99, 174]), 0, 'missing type -> 0');
  assert.equal(player.objects[0].has(99), false, 'missing type not materialized');
  back().type = 2;
  assert.equal(await cmd(player, [49, -1, 0, 2, -1, 5, 174]), 1, 'stage alias type 2');
  back().type = 0;
  assert.equal(await cmd(player, [49, -1, 0, 2, -1, 5, 174]), 0, 'stage alias type 0');

  // Cross-subsystem: audio checkpoint and save/restore preserve every field.
  assert.equal(await cmd(player, [42, 1], ['center_bgm']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'center_bgm');
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'center_bgm');
  back().center = [0, 0];
  back().centerZ = 0;
  back().clip = [0, 0, 0, 0, 0];
  front().centerRep = [0, 0];
  front().centerRepZ = 0;
  back().type = 2;
  await player.restoreSave({...snap, waitsForInput: false});
  assert.deepEqual(back().center, [100, 200]);
  assert.equal(back().centerZ, 9);
  assert.deepEqual(back().clip, [1, 121, 122, 123, 124]);
  assert.deepEqual(front().centerRep, [1, 2]);
  assert.equal(front().centerRepZ, 44);
  assert.equal(back().type, 0);
});

// --- width/height/cut count/auto_free/start_gan -----------------------------

test('width/height/cut_count/movie_auto_free/start_gan (cmd:37.2.-1.*.24 cmd:38.2.-1.*.24 cmd:65.-1.*.1.2.-1.*.24 cmd:37.2.-1.*.25 cmd:65.-1.*.1.2.-1.*.25 cmd:65.1.2.-1.*.169 cmd:37.2.-1.*.169 cmd:38.2.-1.*.172 cmd:37.2.-1.*.16777217 cmd:38.2.-1.*.16777217) over display graphics, audio and save/restore', async () => {
  const {player, calls, display} = makePlayer();
  const front = (id) => player.objects[0].get(id);
  const back = (id) => player.objects[1].get(id);
  const graphics = [];
  display.objectGraphic = async (name, pat = 0) => {
    graphics.push([name, pat]);
    return {
      name,
      width: 200 + pat * 10,
      height: 100 + pat * 10,
      pattern: pat,
      centerX: 0,
      centerY: 0,
    };
  };

  // 24/25 size width/height over real create frames, overloads and type gates.
  assert.equal(await cmd(player, [38, 2, -1, 5, 38], ['hero', 1, 10, 20, 2]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 5, 24]), 200, 'no-arg 24 queries pattern 0');
  assert.deepEqual(graphics.at(-1), ['hero', 0]);
  assert.equal(await cmd(player, [38, 2, -1, 5, 24], [1]), 210, '1-arg 24 queries arg0');
  assert.deepEqual(graphics.at(-1), ['hero', 1]);
  assert.equal(await cmd(player, [38, 2, -1, 5, 24], [1, 99]), 0, '2-arg 24 overload 0');
  assert.equal(await cmd(player, [38, 2, -1, 5, 24], [-1]), 0, 'negative pattern 0');
  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 5, 24], [2]), 220, 'stage alias 24');
  assert.equal(await cmd(player, [38, 2, -1, 5, 25]), 100, 'no-arg 25 queries pattern 0');
  assert.equal(await cmd(player, [38, 2, -1, 5, 25], [1]), 110, '1-arg 25 queries arg0');
  assert.equal(await cmd(player, [38, 2, -1, 5, 25], [1, 99]), 0, '2-arg 25 overload 0');

  assert.equal(await cmd(player, [37, 2, -1, 5, 38], ['backhero', 1, 30, 40, 1]), 0);
  assert.equal(await cmd(player, [37, 2, -1, 5, 24]), 200, 'back 24 pattern 0');
  assert.equal(await cmd(player, [37, 2, -1, 5, 25]), 100, 'back 25 pattern 0');
  assert.equal(await cmd(player, [37, 2, -1, 5, 25], [1]), 110, 'back 25 pattern 1');
  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 5, 25], [1]), 110, 'stage alias 25');

  // Type gate: rect (1) and billboard (7) return 0 even with a stored frame.
  assert.equal(await cmd(player, [38, 2, -1, 7, 40], [0, 0, 10, 10, 1, 2, 3, 4]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 7, 24]), 0, 'rect type-1 width 0');
  assert.equal(await cmd(player, [38, 2, -1, 7, 25]), 0, 'rect type-1 height 0');
  assert.equal(await cmd(player, [38, 2, -1, 8, 45], ['billboard', 1, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 8, 24]), 0, 'billboard type-7 width 0');
  assert.equal(await cmd(player, [38, 2, -1, 8, 25]), 0, 'billboard type-7 height 0');

  // Movie objects read their playback dimensions instead of frames.
  assert.equal(await cmd(player, [38, 2, -1, 9, 120], ['size.omv', 1, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 9, 24]), 1920, 'movie width');
  assert.equal(await cmd(player, [38, 2, -1, 9, 25]), 1080, 'movie height');

  // Missing slots read 0 without materializing.
  assert.equal(await cmd(player, [38, 2, -1, 99, 24]), 0);
  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 99, 25]), 0);
  assert.equal(player.objects[0].has(99), false, 'missing 24/25 not materialized');

  // 169 cut count uses graphicCutCount for type 2 and type 5 only.
  const cuts = [];
  const cutMap = new Map();
  display.graphicCutCount = (name) => {
    cuts.push(name);
    return cutMap.get(name) ?? 0;
  };
  assert.equal(await cmd(player, [65, 4]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 38], ['excut', 1, 0, 0, 0]), 0);
  cutMap.set('excut', 13);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 169]), 13, 'EXCALL front type-2 cuts');
  assert.deepEqual(cuts.at(-1), 'excut');
  player.systemObjects.get(5).type = 5;
  cutMap.set('excut', 14);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 169]), 14, 'EXCALL type-5 cuts');
  player.systemObjects.get(5).type = 3;
  const cutsBefore = cuts.length;
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 169]), 0, 'other types -> 0');
  assert.equal(cuts.length, cutsBefore, 'type gate skips graphicCutCount');
  assert.equal(await cmd(player, [65, 1, 2, -1, 99, 169]), 0, 'missing EXCALL cuts 0');
  assert.equal(player.systemObjects.has(99), false, '169 does not materialize');
  cutMap.set('backhero', 11);
  assert.equal(await cmd(player, [37, 2, -1, 5, 169]), 11, 'story back type-2 cuts');
  back(5).type = 5;
  cutMap.set('backhero', 12);
  assert.equal(await cmd(player, [37, 2, -1, 5, 169]), 12, 'story back type-5 cuts');
  back(5).type = 1;
  assert.equal(await cmd(player, [37, 2, -1, 5, 169]), 0, 'story back rect type cuts 0');

  // 172 set_movie_auto_free toggles wait cleanup on real movie objects.
  assert.equal(await cmd(player, [38, 2, -1, 10, 120], ['auto.omv', 1, 0, 0]), 0);
  assert.equal(front(10).movieMeta.autoFree, true, 'movie create defaults autoFree true');
  assert.equal(await cmd(player, [38, 2, -1, 10, 172], [0]), 0);
  assert.equal(front(10).movieMeta.autoFree, false);
  assert.equal(await cmd(player, [38, 2, -1, 10, 128]), 0);
  assert.deepEqual(calls.movieWaits.at(-1), ['auto.omv', false]);
  assert.equal(player.objects[0].has(10), true, 'autoFree false keeps the slot after wait');
  assert.equal(await cmd(player, [38, 2, -1, 10, 172], [1]), 0);
  assert.equal(front(10).movieMeta.autoFree, true);
  assert.equal(await cmd(player, [38, 2, -1, 10, 128]), 0);
  assert.equal(player.objects[0].has(10), false, 'autoFree true drops slot after wait');
  assert.equal(await cmd(player, [38, 2, -1, 11, 172], [1]), 0);
  assert.equal(front(11).movieMeta.autoFree, true, 'missing slot materialized by 172');

  // 16777217 start_gan across front and back pages.
  assert.equal(await cmd(player, [38, 2, -1, 12, 16777216], ['front.gan']), 0);
  assert.equal(await cmd(player, [38, 2, -1, 12, 16777217], [3.9, 1]), 0);
  let fg = front(12).gan;
  assert.equal(fg.file, 'front.gan');
  assert.deepEqual([fg.sequence, fg.loop, fg.real], [3, true, false]);
  assert.ok(Number.isFinite(fg.started));
  assert.equal(await cmd(player, [38, 2, -1, 12, 16777217], [5, 0, 1]), 0);
  fg = front(12).gan;
  assert.deepEqual([fg.sequence, fg.loop, fg.real], [5, false, true]);
  assert.equal(await cmd(player, [38, 2, -1, 12, 16777217]), 0);
  fg = front(12).gan;
  assert.deepEqual([fg.sequence, fg.loop, fg.real], [0, true, false], 'no-arg start_gan loop 1');

  assert.equal(await cmd(player, [37, 2, -1, 12, 16777216], ['back.gan']), 0);
  assert.equal(await cmd(player, [37, 2, -1, 12, 16777217], [2.9, 0]), 0);
  const bg = back(12).gan;
  assert.equal(bg.file, 'back.gan');
  assert.deepEqual([bg.sequence, bg.loop, bg.real], [2, false, false]);
  assert.deepEqual([front(12).gan.sequence, front(12).gan.loop], [0, true]);

  // Cross-subsystem: audio checkpoint + save/restore preserve GAN state.
  assert.equal(await cmd(player, [42, 1], ['size_bgm']), 0);
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'size_bgm');
  front(12).gan.sequence = 99;
  back(12).gan.sequence = 88;
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(front(12).gan.sequence, 0);
  assert.equal(front(12).gan.loop, true);
  assert.equal(back(12).gan.sequence, 2);
  assert.equal(back(12).gan.loop, false);
});

// --- create / create_rect / copy -------------------------------------------

test('create 38 rect 40 copy 41 across story front/back and EXCALL aliases (cmd:37.2.-1.*.38 cmd:65.-1.*.1.2.-1.*.38 cmd:37.2.-1.*.40 cmd:65.-1.*.1.2.-1.*.40 cmd:37.2.-1.*.41 cmd:38.2.-1.*.41 cmd:65.-1.*.2.2.-1.*.41) with display geometry and save/restore', async () => {
  const {player, display} = makePlayer();
  const front = (id) => player.objects[0].get(id);
  const back = (id) => player.objects[1].get(id);
  const exFront = (id) => player.systemObjects.get(id);
  const exBack = (id) => player.systemBackObjects.get(id);
  const graphics = [];
  display.objectGraphic = async (name, pat = 0) => {
    graphics.push([name, pat]);
    return {
      name,
      width: 300 + pat,
      height: 200 + pat,
      pattern: pat,
      centerX: 0,
      centerY: 0,
    };
  };
  const rects = [];
  const originalRect = display.rectangle.bind(display);
  display.rectangle = (w, h, r, g, b, a, x, y) => {
    rects.push([w, h, r, g, b, a, x, y]);
    return originalRect(w, h, r, g, b, a, x, y);
  };
  assert.equal(await cmd(player, [65, 4]), 0);

  // 38 create on back: pattern frame sparse, x/y truncation, frame actions cleared.
  player.frameActions.set('37.2.-1.20.52', {path: [37, 2, -1, 20, 52]});
  assert.equal(await cmd(player, [37, 2, -1, 20, 38], ['back_create', 1, 30.9, 40.9, 2]), 0);
  const bc = back(20);
  assert.equal(bc.type, 2);
  assert.equal(bc.name, 'back_create');
  assert.deepEqual([bc.x, bc.y, bc.visible, bc.pattern], [30, 40, true, 2]);
  assert.equal(bc.frames.length, 3);
  assert.equal(bc.frames[0], undefined, 'sparse frame vector before pattern');
  assert.equal(bc.frames[2]?.width, 302);
  assert.deepEqual(graphics.at(-1), ['back_create', 2]);
  assert.equal(player.frameActions.has('37.2.-1.20.52'), false, 'create clears frame actions');
  assert.equal(await cmd(player, [37, 2, -1, 21, 38], ['']), 0);
  assert.equal(player.objects[1].has(21), false, 'empty create name drops the slot');

  // 38 stage alias index0 -> story front; 1-arg form defaults visible false.
  assert.equal(
    await cmd(player, [65, -1, 0, 1, 2, -1, 23, 38], ['front_alias', 0, 5.9, 6.9, 3]),
    0,
  );
  const fa = front(23);
  assert.equal(fa.type, 2);
  assert.equal(fa.name, 'front_alias');
  assert.deepEqual([fa.x, fa.y, fa.visible, fa.pattern], [5, 6, false, 3]);
  assert.equal(fa.frames[3]?.height, 203);
  assert.deepEqual(graphics.at(-1), ['front_alias', 3]);

  // 38 stage alias index1 -> EXCALL front.
  assert.equal(await cmd(player, [65, -1, 1, 1, 2, -1, 24, 38], ['ex_create', 1, 7, 8, 4]), 0);
  const ec = exFront(24);
  assert.equal(ec.type, 2);
  assert.equal(ec.name, 'ex_create');
  assert.deepEqual([ec.x, ec.y, ec.visible, ec.pattern], [7, 8, true, 4]);
  assert.equal(ec.frames[4]?.width, 304);

  // 40 create_rect on back: byte-wrapped colors, clamped reversed size, tail x/y.
  assert.equal(
    await cmd(player, [37, 2, -1, 22, 40], [2, 3, 12, 23, 300, -1, 44, 511, 1, 30.9, 40.9]),
    0,
  );
  const br = back(22);
  assert.equal(br.type, 1);
  assert.deepEqual(br.rect, {left: 2, top: 3, right: 12, bottom: 23, r: 44, g: 255, b: 44, a: 255});
  assert.deepEqual([br.x, br.y, br.visible], [30, 40, true]);
  assert.deepEqual(rects.at(-1), [10, 20, 44, 255, 44, 255, 2, 3]);

  // 40 stage alias index0 -> story front, 8-arg defaults disp/x/y.
  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 25, 40], [5, 6, 15, 26, 1, 2, 3, 4]), 0);
  const fr = front(25);
  assert.equal(fr.type, 1);
  assert.deepEqual(fr.rect, {left: 5, top: 6, right: 15, bottom: 26, r: 1, g: 2, b: 3, a: 4});
  assert.equal(fr.visible, false);
  assert.deepEqual([fr.x, fr.y], [0, 0]);
  assert.deepEqual(rects.at(-1), [10, 20, 1, 2, 3, 4, 5, 6]);

  // 40 stage alias index1 -> EXCALL front, reversed size clamps to 0 and colors wrap.
  assert.equal(
    await cmd(player, [65, -1, 1, 1, 2, -1, 26, 40], [20, 20, 4, 4, 256, 257, 258, 259, 1, 11, 22]),
    0,
  );
  const er = exFront(26);
  assert.equal(er.type, 1);
  assert.deepEqual(er.rect, {left: 20, top: 20, right: 4, bottom: 4, r: 0, g: 1, b: 2, a: 3});
  assert.deepEqual([er.x, er.y, er.visible], [11, 22, true]);
  assert.deepEqual(rects.at(-1), [0, 0, 0, 1, 2, 3, 20, 20]);

  // 41 copy deep-copies source state and clears target frame actions.
  player.frameActions.set('37.2.-1.27.52', {path: [37, 2, -1, 27, 52]});
  assert.equal(await cmd(player, [37, 2, -1, 27, 41], [[38, 2, -1, 23]]), 0);
  const copyBack = back(27);
  assert.notEqual(copyBack, fa);
  assert.equal(copyBack.name, 'front_alias');
  assert.deepEqual([copyBack.x, copyBack.y], [5, 6]);
  assert.equal(player.frameActions.has('37.2.-1.27.52'), false, 'copy clears target actions');
  fa.x = 999;
  fa.name = 'mutated_source';
  fa.frames = [];
  assert.equal(copyBack.x, 5, 'copy is independent of source');
  assert.equal(copyBack.name, 'front_alias');

  assert.equal(await cmd(player, [38, 2, -1, 28, 41], [[37, 2, -1, 20]]), 0);
  const copyFront = front(28);
  assert.notEqual(copyFront, bc);
  assert.equal(copyFront.name, 'back_create');
  assert.equal(copyFront.frames[2]?.width, 302);
  bc.y = 777;
  assert.equal(copyFront.y, 40, 'front copy independent of back source');

  // 41 stage alias index0 -> story back; index1 -> EXCALL back.
  assert.equal(await cmd(player, [65, -1, 0, 2, 2, -1, 29, 41], [[38, 2, -1, 23]]), 0);
  const copyAliasBack = back(29);
  assert.equal(copyAliasBack.name, 'mutated_source');
  assert.equal(copyAliasBack.x, 999);
  assert.equal(await cmd(player, [65, -1, 1, 2, 2, -1, 30, 41], [[38, 2, -1, 23]]), 0);
  const copyExBack = exBack(30);
  assert.equal(copyExBack.name, 'mutated_source');
  assert.notEqual(copyExBack, fa);

  // Self-copy drops the target slot (init(1) before source resolve).
  assert.equal(await cmd(player, [38, 2, -1, 31, 38], ['self_copy', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 31, 41], [[38, 2, -1, 31]]), 0);
  assert.equal(player.objects[0].has(31), false, 'self-copy drops the target');

  // Unresolvable source drops the target slot.
  assert.equal(await cmd(player, [37, 2, -1, 32, 38], ['gone', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [37, 2, -1, 32, 41], [42]), 0);
  assert.equal(player.objects[1].has(32), false, 'unresolvable source drops target');

  // Cross-subsystem: audio checkpoint and save/restore preserve copied objects.
  assert.equal(await cmd(player, [42, 1], ['copy_bgm']), 0);
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'copy_bgm');
  assert.equal(front(28).name, 'back_create');
  front(28).name = 'changed';
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(front(28).name, 'back_create');
  assert.deepEqual(front(25).rect, {
    left: 5,
    top: 6,
    right: 15,
    bottom: 26,
    r: 1,
    g: 2,
    b: 3,
    a: 4,
  });
});

// --- init / free (35) across all alias spellings ----------------------------

test('init/free 35 across story front/back, EXCALL and nested aliases (cmd:38.2.-1.*.35 cmd:37.2.-1.*.35 cmd:65.1.2.-1.*.35 cmd:49.-1.*.2.-1.*.35 cmd:65.-1.*.2.2.-1.*.35 cmd:65.-1.*.0.-1.*.2.-1.*.35 cmd:65.2.2.-1.*.35) removes only the addressed slot and purges its frame actions', async () => {
  const {player, calls} = makePlayer();
  assert.equal(await cmd(player, [65, 4]), 0);
  const freeTargets = [
    [38, 2, -1, 21, 35],
    [37, 2, -1, 22, 35],
    [65, 1, 2, -1, 23, 35],
    [49, -1, 0, 2, -1, 24, 35],
    [49, -1, 1, 2, -1, 25, 35],
    [65, -1, 0, 2, 2, -1, 26, 35],
    [65, -1, 1, 2, 2, -1, 27, 35],
    [65, -1, 0, 0, -1, 0, 2, -1, 28, 35],
    [65, -1, 0, 0, -1, 1, 2, -1, 29, 35],
    [65, -1, 1, 0, -1, 0, 2, -1, 30, 35],
    [65, 2, 2, -1, 31, 35],
  ];
  for (const freePath of freeTargets) {
    const normalized = siglusStagePath(freePath);
    const id = normalized[normalized.length - 2];
    const prefix = normalized.slice(0, -1);
    const createPath = [...prefix, 38];
    const ownerPage =
      normalized[0] === 65
        ? normalized[1] === 1
          ? (player.systemObjects ??= new Map())
          : (player.systemBackObjects ??= new Map())
        : normalized[0] === 38
          ? player.objects[0]
          : player.objects[1];
    assert.equal(
      await cmd(player, createPath, [`free_${normalized[0]}_${normalized[1]}_${id}`, 1, 0, 0, 0]),
      0,
    );
    assert.ok(ownerPage.has(id), 'created before free');
    const faKey = `${prefix.join('.')}.52`;
    player.frameActions.set(faKey, {path: [...prefix, 52]});
    player.frameActionCounters.set(faKey, {});
    assert.equal(await cmd(player, freePath), 0);
    assert.equal(ownerPage.has(id), false, `free deleted ${freePath.join('.')}`);
    assert.equal(player.frameActions.has(faKey), false, `free cleared ${faKey}`);
    assert.equal(player.frameActionCounters.has(faKey), false, `free cleared counter ${faKey}`);
  }

  // A sibling slot and sibling frame action survive each free.
  assert.equal(await cmd(player, [38, 2, -1, 40, 38], ['survivor', 1, 0, 0, 0]), 0);
  player.frameActions.set('38.2.-1.40.52', {path: [38, 2, -1, 40, 52]});
  assert.equal(await cmd(player, [38, 2, -1, 41, 38], ['victim', 1, 0, 0, 0]), 0);
  player.frameActions.set('38.2.-1.41.52', {path: [38, 2, -1, 41, 52]});
  assert.equal(await cmd(player, [38, 2, -1, 41, 35]), 0);
  assert.equal(player.objects[0].has(40), true);
  assert.equal(player.objects[0].has(41), false);
  assert.equal(player.frameActions.has('38.2.-1.40.52'), true);
  assert.equal(player.frameActions.has('38.2.-1.41.52'), false);

  // Cross-subsystem audio and save/restore keep the freed slots absent.
  assert.equal(await cmd(player, [42, 1], ['free_bgm']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'free_bgm');
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'free_bgm');
  assert.equal(player.objects[0].has(40), true);
  player.objects[0].get(40).name = 'renamed';
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(player.objects[0].get(40)?.name, 'survivor');
  assert.equal(player.objects[0].has(41), false);
});

// --- set_pos / set_scale / change_file / x_rep.resize -----------------------

test('set_pos 48 set_scale 49 change_file 53 x_rep.resize 54.2 across stage and EXCALL aliases (cmd:37.2.-1.*.48 cmd:38.2.-1.*.48 cmd:65.-1.*.1.2.-1.*.48 cmd:65.-1.*.2.2.-1.*.48 cmd:65.-1.*.0.-1.*.2.-1.*.48 cmd:37.2.-1.*.49 cmd:49.-1.*.2.-1.*.49 cmd:37.2.-1.*.53 cmd:38.2.-1.*.53 cmd:38.2.-1.*.54.2 cmd:37.2.-1.*.54.2 cmd:65.1.2.-1.*.54.2) with display reload and save/restore', async () => {
  const {player, calls, display} = makePlayer();
  const front = (id) => player.objects[0].get(id);
  const back = (id) => player.objects[1].get(id);
  const graphics = [];
  display.objectGraphic = async (name, pat = 0) => {
    graphics.push([name, pat]);
    return {
      name,
      width: 300 + pat,
      height: 200 + pat,
      pattern: pat,
      centerX: 0,
      centerY: 0,
    };
  };
  assert.equal(await cmd(player, [65, 4]), 0);

  // 48 set_pos: truncation, optional z, and page isolation across all aliases.
  assert.equal(await cmd(player, [38, 2, -1, 5, 48], [111.9, 222.9, 33.9]), 0);
  assert.deepEqual([front(5).x, front(5).y, front(5).z], [111, 222, 33]);
  assert.equal(player.objectsDirty, true, 'set_pos marks story front dirty');
  assert.equal(await cmd(player, [38, 2, -1, 5, 48], [44.9, 55.9]), 0);
  assert.deepEqual([front(5).x, front(5).y, front(5).z], [44, 55, 33], '2-arg preserves z');
  assert.equal(await cmd(player, [37, 2, -1, 5, 48], [11.9, 22.9]), 0);
  assert.deepEqual([back(5).x, back(5).y, back(5).z], [11, 22, undefined]);
  assert.equal(await cmd(player, [37, 2, -1, 5, 48], [12.9, 23.9, 7.9]), 0);
  assert.deepEqual([back(5).x, back(5).y, back(5).z], [12, 23, 7]);

  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 6, 48], [77.9, 88.9, 99.9]), 0);
  assert.deepEqual([front(6).x, front(6).y, front(6).z], [77, 88, 99]);
  assert.equal(await cmd(player, [65, -1, 1, 1, 2, -1, 6, 48], [66.9, 77.9, 88.9]), 0);
  assert.deepEqual(
    [player.systemObjects.get(6).x, player.systemObjects.get(6).y, player.systemObjects.get(6).z],
    [66, 77, 88],
  );
  assert.deepEqual([front(6).x, front(6).y, front(6).z], [77, 88, 99], 'story front isolated');

  assert.equal(await cmd(player, [65, -1, 0, 2, 2, -1, 6, 48], [5.9, 6.9, 7.9]), 0);
  assert.deepEqual([back(6).x, back(6).y, back(6).z], [5, 6, 7]);
  assert.equal(await cmd(player, [65, -1, 1, 2, 2, -1, 6, 48], [8.9, 9.9, 10.9]), 0);
  assert.deepEqual(
    [
      player.systemBackObjects.get(6).x,
      player.systemBackObjects.get(6).y,
      player.systemBackObjects.get(6).z,
    ],
    [8, 9, 10],
  );
  assert.equal(await cmd(player, [65, -1, 0, 0, -1, 0, 2, -1, 6, 48], [13.9, 14.9]), 0);
  assert.deepEqual([back(6).x, back(6).y, back(6).z], [13, 14, 7], 'nested back preserves z');
  assert.equal(await cmd(player, [65, -1, 0, 0, -1, 1, 2, -1, 6, 48], [15.9, 16.9]), 0);
  assert.deepEqual([front(6).x, front(6).y, front(6).z], [15, 16, 99], 'nested front preserves z');
  assert.equal(await cmd(player, [65, -1, 1, 0, -1, 0, 2, -1, 6, 48], [17.9, 18.9]), 0);
  assert.deepEqual(
    [
      player.systemBackObjects.get(6).x,
      player.systemBackObjects.get(6).y,
      player.systemBackObjects.get(6).z,
    ],
    [17, 18, 10],
    'outer-1 nested EXCALL back preserves z',
  );

  // 49 set_scale: truncation, optional scaleZ and page isolation.
  assert.equal(await cmd(player, [38, 2, -1, 5, 49], [1100.9, 900.9, 700.9]), 0);
  assert.deepEqual(front(5).scale, [1100, 900]);
  assert.equal(front(5).scaleZ, 700);
  assert.equal(await cmd(player, [38, 2, -1, 5, 49], [1250.9, 750.9]), 0);
  assert.deepEqual(front(5).scale, [1250, 750]);
  assert.equal(front(5).scaleZ, 700, '2-arg set_scale preserves scaleZ');
  assert.deepEqual(
    [12, 13, 14].map((p) => prop(player, [38, 2, -1, 5, p])),
    [1250, 750, 700],
  );
  assert.equal(await cmd(player, [37, 2, -1, 5, 49], [1500.9, 250.2]), 0);
  assert.deepEqual(back(5).scale, [1500, 250]);
  assert.equal(back(5).scaleZ, undefined);
  assert.equal(await cmd(player, [37, 2, -1, 5, 49], [1600, 260, 777]), 0);
  assert.equal(back(5).scaleZ, 777);
  assert.equal(await cmd(player, [49, -1, 0, 2, -1, 6, 49], [500, 600]), 0);
  assert.deepEqual(back(6).scale, [500, 600]);
  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 6, 49], [700, 800, 900]), 0);
  assert.deepEqual(front(6).scale, [700, 800]);
  assert.equal(front(6).scaleZ, 900);
  assert.deepEqual(front(5).scale, [1250, 750], 'story front id5 untouched by alias id6');

  // 53 change_file reloads the current pattern and handles number/rect types.
  back(5).pattern = 2;
  back(5).x = 12;
  back(5).frames = [{width: 1, height: 1}];
  assert.equal(await cmd(player, [37, 2, -1, 5, 53], ['back_changed']), 0);
  assert.equal(back(5).name, 'back_changed');
  assert.equal(back(5).x, 12, 'change_file preserves transform');
  assert.equal(back(5).frames[0], undefined, 'old frame vector cleared');
  assert.equal(back(5).frames[2]?.width, 302, 'current pattern reloaded');
  assert.deepEqual(graphics.at(-1), ['back_changed', 2]);
  back(5).pattern = -3;
  assert.equal(await cmd(player, [37, 2, -1, 5, 53], ['back_neg']), 0);
  assert.equal(back(5).frames[0]?.width, 300, 'negative pattern clamps to 0');
  assert.equal(back(5).frames[-3], undefined);

  assert.equal(await cmd(player, [38, 2, -1, 7, 132], ['digits', 1, 0, 0]), 0);
  front(7).pattern = 2;
  front(7).frames = [{width: 1, height: 1}];
  assert.equal(await cmd(player, [38, 2, -1, 7, 53], ['newdigits']), 0);
  assert.equal(front(7).name, 'newdigits');
  assert.equal(front(7).pattern, 0, 'number change_file resets pattern 0');
  assert.equal(front(7).frames.length, 1);
  assert.equal(front(7).frames[0]?.name, 'newdigits');
  assert.equal(calls.numberGraphics.at(-1), 'newdigits');
  assert.equal(await cmd(player, [38, 2, -1, 8, 40], [0, 0, 10, 10, 1, 2, 3, 4]), 0);
  const graphicsBefore = graphics.length;
  assert.equal(await cmd(player, [38, 2, -1, 8, 53], ['rect_name']), 0);
  assert.equal(front(8).name, 'rect_name');
  assert.deepEqual(front(8).frames, [], 'rect change_file keeps frames cleared');
  assert.equal(graphics.length, graphicsBefore, 'rect type never reloads objectGraphic');

  // 54.2 x_rep.resize: grow, shrink prune, negative clamp and page isolation.
  const slotEvent = () => ({from: 0, started: 0, time: {duration: 10, delay: 0}});
  front(6).positionOffsets = {x: [7, 8]};
  front(6).offsetEvents = {
    x: new Map([
      [0, slotEvent()],
      [1, slotEvent()],
      [2, slotEvent()],
    ]),
  };
  assert.equal(await cmd(player, [38, 2, -1, 6, 54, 2], [4]), 0);
  assert.equal(front(6).positionOffsets.x.length, 4);
  assert.deepEqual(front(6).positionOffsets.x.slice(0, 2), [7, 8]);
  assert.equal(front(6).offsetEvents.x.size, 3, 'in-range events survive grow');
  assert.equal(await cmd(player, [38, 2, -1, 6, 54, 2], [2]), 0);
  assert.equal(front(6).positionOffsets.x.length, 2);
  assert.equal(front(6).offsetEvents.x.has(2), false, 'truncated slot event deleted');
  assert.equal(front(6).offsetEvents.x.has(1), true, 'kept slot event survives');
  assert.equal(await cmd(player, [38, 2, -1, 6, 54, 2], [-5]), 0);
  assert.equal(front(6).positionOffsets.x.length, 0, 'negative count clamps to zero');
  assert.equal(front(6).offsetEvents.x.size, 0);

  back(5).positionOffsets = {x: [30]};
  back(5).offsetEvents = {
    x: new Map([
      [0, slotEvent()],
      [1, slotEvent()],
    ]),
  };
  assert.equal(await cmd(player, [37, 2, -1, 5, 54, 2], [3]), 0);
  assert.equal(back(5).positionOffsets.x.length, 3);
  assert.equal(back(5).positionOffsets.x[0], 30);
  assert.equal(back(5).positionOffsets.x[1] ?? 0, 0);
  assert.equal(back(5).offsetEvents.x.has(1), true);
  assert.equal(await cmd(player, [37, 2, -1, 5, 54, 2], [1]), 0);
  assert.deepEqual(back(5).positionOffsets.x, [30]);
  assert.equal(back(5).offsetEvents.x.has(1), false, 'back shrink prunes slot 1');

  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 38], ['ex_rep', 1, 0, 0, 0]), 0);
  const exRep = player.systemObjects.get(5);
  exRep.positionOffsets = {x: [9, 8, 7]};
  exRep.offsetEvents = {
    x: new Map([
      [0, slotEvent()],
      [1, slotEvent()],
      [2, slotEvent()],
    ]),
  };
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 54, 2], [2]), 0);
  assert.deepEqual(exRep.positionOffsets.x, [9, 8]);
  assert.equal(exRep.offsetEvents.x.has(2), false, 'EXCALL shrink prunes slot 2');
  assert.equal(front(6).positionOffsets.x.length, 0, 'EXCALL resize isolated from story');

  // Cross-subsystem audio + save/restore preserve transforms and rep vectors.
  assert.equal(await cmd(player, [38, 2, -1, 6, 54, 2], [2]), 0);
  prop(player, [38, 2, -1, 6, 54, -1, 0], 123);
  assert.equal(prop(player, [38, 2, -1, 6, 54, -1, 0]), 123);
  assert.equal(await cmd(player, [42, 1], ['transform_bgm']), 0);
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'transform_bgm');
  front(5).scale = [0, 0];
  back(5).scaleZ = 0;
  front(6).positionOffsets.x[0] = 0;
  await player.restoreSave({...snap, waitsForInput: false});
  assert.deepEqual(front(5).scale, [1250, 750]);
  assert.equal(front(5).scaleZ, 700);
  assert.equal(back(5).scaleZ, 777);
  assert.equal(front(6).positionOffsets.x[0], 123);
  assert.equal(front(8).name, 'rect_name');
});

// --- x_eve 51 channels ------------------------------------------------------

test('x_eve 51 set/turn/end/wait/check/set_real across story and EXCALL aliases (cmd:38.2.-1.*.51.0 cmd:37.2.-1.*.51.0 cmd:37.2.-1.*.51.2 cmd:38.2.-1.*.51.2 cmd:38.2.-1.*.51.3 cmd:65.0.-1.*.2.-1.*.51.4 cmd:38.2.-1.*.51.4 cmd:65.-1.*.1.2.-1.*.51.4 cmd:38.2.-1.*.51.5 cmd:38.2.-1.*.51.7) drives delay, check, save/restore and audio', async () => {
  const {player, calls} = makePlayer();
  const front = () => player.objects[0].get(5);
  const back = () => player.objects[1].get(5);
  assert.equal(await cmd(player, [65, 4]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 38], ['ex_eve', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [65, 2, 2, -1, 5, 38], ['ex_back_eve', 1, 0, 0, 0]), 0);
  const exFront = () => player.systemObjects.get(5);
  const exBack = () => player.systemBackObjects.get(5);

  // 51.0 set on story front (4-arg) + check + wait + check.
  front().x = 5;
  assert.equal(await cmd(player, [38, 2, -1, 5, 51, 0], [120, 60000, 0, 0]), 0);
  assert.equal(front().x, 120);
  assert.equal(front().positionEvents.x.from, 5);
  assert.equal(front().intEvents.get('ch:51').mode, 0);
  assert.equal(front().intEvents.get('ch:51').anchored, true);
  assert.equal(front().intEvents.get('ch:51').target, 120);
  assert.equal(await cmd(player, [38, 2, -1, 5, 51, 5]), 1, 'active check');
  const d0 = calls.delay.length;
  assert.equal(await cmd(player, [38, 2, -1, 5, 51, 4]), 0);
  assert.ok(calls.delay.length > d0, 'wait delayed');
  assert.equal(calls.delay.at(-1)?.[1], false, 'op4 wait is non-skippable');
  assert.ok(calls.delay.at(-1)[0] > 0 && calls.delay.at(-1)[0] <= 60000);
  assert.equal(front().positionEvents?.x, undefined, 'wait clears position mirror');
  assert.equal(front().intEvents.has('ch:51'), false, 'wait clears one-shot');
  assert.equal(front().x, 120, 'settled target preserved');
  assert.equal(await cmd(player, [38, 2, -1, 5, 51, 5]), 0, 'idle check 0');

  // 51.0 set on story back with explicit 5-arg from; frozen-clock wait.
  back().x = 7;
  assert.equal(await cmd(player, [37, 2, -1, 5, 51, 0], [200, 100000, 0, 0, 9]), 0);
  assert.equal(back().x, 200);
  assert.equal(back().positionEvents.x.from, 9);
  assert.equal(back().intEvents.get('ch:51').anchored, undefined);
  assert.equal(await cmd(player, [37, 2, -1, 5, 51, 5]), 1, 'back unanchored check 1');
  assert.equal(await cmd(player, [37, 2, -1, 5, 51, 4]), 0);
  assert.deepEqual(calls.delay.at(-1), [100000, false, undefined]);
  assert.equal(back().intEvents.has('ch:51'), false);
  assert.equal(back().x, 200);

  // 51.2 turn front: mode 2 preserves base, drops mirrors, wait keeps loop alive.
  front().x = 55;
  front().positionEvents = {
    x: {from: 0, started: 0, time: {duration: 1}},
    y: {from: 3, started: 0, time: {duration: 1}},
  };
  front().horizontalMotion = {from: 0, duration: 1, delay: 0, easing: 0, started: 0};
  assert.equal(await cmd(player, [38, 2, -1, 5, 51, 2], [10, 80, 60000, 0, 0]), 0);
  assert.equal(front().x, 55, 'turn preserves base x');
  assert.equal(front().positionEvents.x, undefined, 'turn drops x mirror');
  assert.equal(front().positionEvents.y.from, 3, 'y mirror survives');
  assert.equal(front().horizontalMotion, undefined);
  assert.deepEqual(
    [
      front().intEvents.get('ch:51').mode,
      front().intEvents.get('ch:51').from,
      front().intEvents.get('ch:51').target,
      front().intEvents.get('ch:51').anchored,
    ],
    [2, 10, 80, true],
  );
  assert.equal(await cmd(player, [38, 2, -1, 5, 51, 5]), 1, 'turn check 1');
  assert.equal(await cmd(player, [38, 2, -1, 5, 51, 4]), 0);
  assert.equal(front().intEvents.get('ch:51')?.mode, 2, 'wait leaves loop event');
  assert.equal(await cmd(player, [38, 2, -1, 5, 51, 3]), 0, 'end clears loop');
  assert.equal(front().intEvents.has('ch:51'), false);
  assert.equal(front().x, 55);
  assert.equal(await cmd(player, [38, 2, -1, 5, 51, 5]), 0);

  // 51.2 turn on story back stays unanchored and preserves base x.
  back().x = 64;
  back().positionEvents = {x: {from: 0, started: 0, time: {duration: 1}}};
  assert.equal(await cmd(player, [37, 2, -1, 5, 51, 2], [20, 90, 60000, 0, 0]), 0);
  assert.equal(back().x, 64);
  assert.equal(back().positionEvents.x, undefined);
  assert.deepEqual(
    [
      back().intEvents.get('ch:51').mode,
      back().intEvents.get('ch:51').from,
      back().intEvents.get('ch:51').target,
      back().intEvents.get('ch:51').anchored,
    ],
    [2, 20, 90, undefined],
  );
  assert.equal(await cmd(player, [37, 2, -1, 5, 51, 3]), 0);
  assert.equal(back().intEvents.has('ch:51'), false);

  // 51.3 end on story front clears mirrors/events while keeping settled x.
  assert.equal(await cmd(player, [38, 2, -1, 5, 51, 0], [111, 60000, 0, 0]), 0);
  assert.equal(front().x, 111);
  assert.equal(await cmd(player, [38, 2, -1, 5, 51, 3]), 0);
  assert.equal(front().x, 111);
  assert.equal(front().positionEvents?.x, undefined);
  assert.equal(front().intEvents.has('ch:51'), false);

  // 51.7 set_real uses the same specialized mirror path.
  front().x = 9;
  assert.equal(await cmd(player, [38, 2, -1, 5, 51, 7], [210, 60000, 0, 0]), 0);
  assert.equal(front().x, 210);
  assert.equal(front().positionEvents.x.from, 9);
  assert.equal(front().intEvents.get('ch:51').mode, 0);
  assert.equal(front().intEvents.get('ch:51').anchored, true);
  assert.equal(await cmd(player, [38, 2, -1, 5, 51, 5]), 1);
  assert.equal(await cmd(player, [38, 2, -1, 5, 51, 3]), 0);
  assert.equal(front().intEvents.has('ch:51'), false);

  // 51.4 direct EXCALL front wait (horizontalMotion mirror clears).
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 51, 0], [50, 60000, 0, 0]), 0);
  assert.equal(exFront().x, 50);
  assert.equal(exFront().horizontalMotion?.from, 0);
  assert.equal(exFront().horizontalMotion?.anchored, true);
  const d1 = calls.delay.length;
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 51, 4]), 0);
  assert.ok(calls.delay.length > d1);
  assert.equal(calls.delay.at(-1)?.[1], false);
  assert.ok(calls.delay.at(-1)[0] > 0 && calls.delay.at(-1)[0] <= 60000);
  assert.equal(exFront().horizontalMotion, undefined);
  assert.equal(exFront().intEvents.has('ch:51'), false);
  assert.equal(exFront().x, 50);

  // 51.4 stage alias index0 -> story front; index1 -> EXCALL front.
  front().x = 4;
  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 5, 51, 0], [70, 60000, 0, 0]), 0);
  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 5, 51, 4]), 0);
  assert.equal(front().x, 70);
  assert.equal(front().intEvents.has('ch:51'), false);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 51, 0], [80, 60000, 0, 0]), 0);
  assert.equal(await cmd(player, [65, -1, 1, 1, 2, -1, 5, 51, 4]), 0);
  assert.equal(exFront().x, 80);
  assert.equal(exFront().intEvents.has('ch:51'), false);

  // 51.4 zero-alias EXCALL back index0 runs on the frozen stage clock;
  // index1 maps EXCALL front.
  assert.equal(await cmd(player, [65, 2, 2, -1, 5, 51, 0], [90, 100000, 0, 0]), 0);
  assert.equal(exBack().x, 90);
  assert.equal(exBack().horizontalMotion?.anchored, undefined);
  assert.equal(await cmd(player, [65, 0, -1, 0, 2, -1, 5, 51, 4]), 0);
  assert.deepEqual(calls.delay.at(-1), [100000, false, undefined]);
  assert.equal(exBack().x, 90);
  assert.equal(exBack().intEvents.has('ch:51'), false);
  assert.equal(exBack().horizontalMotion, undefined);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 51, 0], [60, 60000, 0, 0]), 0);
  const d3 = calls.delay.length;
  assert.equal(await cmd(player, [65, 0, -1, 1, 2, -1, 5, 51, 4]), 0);
  assert.ok(calls.delay.length > d3);
  assert.ok(calls.delay.at(-1)[0] > 0 && calls.delay.at(-1)[0] <= 60000);
  assert.equal(exFront().x, 60);
  assert.equal(exFront().intEvents.has('ch:51'), false);

  // Cross-subsystem: save/restore preserves the event and audio checkpoint.
  assert.equal(await cmd(player, [38, 2, -1, 5, 51, 0], [300, 60000, 0, 0]), 0);
  assert.equal(await cmd(player, [42, 1], ['event_bgm']), 0);
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'event_bgm');
  front().x = 1;
  front().intEvents.delete('ch:51');
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(front().x, 300);
  assert.equal(front().intEvents.get('ch:51')?.target, 300);
  assert.equal(await cmd(player, [38, 2, -1, 5, 51, 3]), 0);
});

// --- frame_action 52 channels ------------------------------------------------

test('frame_action 52 start/end/start_real across story and EXCALL aliases (cmd:38.2.-1.*.52.1 cmd:37.2.-1.*.52.1 cmd:38.2.-1.*.52.2 cmd:65.-1.*.1.2.-1.*.52.2 cmd:65.1.2.-1.*.52.2 cmd:37.2.-1.*.52.3 cmd:38.2.-1.*.52.3) with VM callbacks, change-mark, audio and save/restore', async () => {
  const {player, calls} = makePlayer();
  const front = () => player.objects[0].get(5);
  const back = () => player.objects[1].get(5);
  player.game.pack.commandNames.push('fa_tick', 'fa_real');
  player.game.pack.commandScenes.push(0, 0, 0, 0);

  // 52.1 start on story front (case-folded command, args/endTime/realTime).
  assert.equal(await cmd(player, [38, 2, -1, 5, 52, 1], [500, 'FA_TICK', 7, 8]), 0);
  const fa = player.frameActions.get('38.2.-1.5.52');
  assert.ok(fa, 'front action registered');
  assert.equal(fa.command, 'fa_tick');
  assert.equal(fa.endTime, 500);
  assert.deepEqual(fa.args, [7, 8]);
  assert.equal(fa.realTime, false);
  assert.equal(fa.scene, 'main');
  assert.ok(player.frameActionCounters.has('38.2.-1.5.52'));

  // 52.1 start on story back.
  assert.equal(await cmd(player, [37, 2, -1, 5, 52, 1], [1000, 'fa_tick', 9]), 0);
  const fb = player.frameActions.get('37.2.-1.5.52');
  assert.ok(fb, 'back action registered');
  assert.equal(fb.endTime, 1000);
  assert.deepEqual(fb.args, [9]);
  assert.equal(fb.realTime, false);

  // 52.1 special $sys_change_mark form on front and back.
  assert.equal(await cmd(player, [38, 2, -1, 5, 52, 1], [0, '$sys_change_mark']), 0);
  assert.equal(front().patternCycle.count, 11);
  assert.equal(front().patternCycle.duration, 1000);
  assert.equal(front().patternCycle.anchored, true);
  assert.equal(await cmd(player, [37, 2, -1, 5, 52, 1], [0, '$sys_change_mark']), 0);
  assert.equal(back().patternCycle.count, 11);
  assert.equal(back().patternCycle.anchored, undefined);

  // 52.3 start_real on back and front forwards realTime=true.
  assert.equal(await cmd(player, [37, 2, -1, 5, 52, 3], [2000, 'fa_real', 11]), 0);
  const rb = player.frameActions.get('37.2.-1.5.52');
  assert.ok(rb);
  assert.equal(rb.realTime, true);
  assert.equal(rb.endTime, 2000);
  assert.deepEqual(rb.args, [11]);
  assert.equal(await cmd(player, [38, 2, -1, 5, 52, 3], [3000, 'fa_real', 12]), 0);
  const rf = player.frameActions.get('38.2.-1.5.52');
  assert.ok(rf);
  assert.equal(rf.realTime, true);
  assert.equal(rf.endTime, 3000);
  assert.deepEqual(rf.args, [12]);

  // 52.2 end on story front triggers the VM end callback.
  assert.equal(await cmd(player, [38, 2, -1, 5, 52, 1], [450, 'fa_tick', 1, 2]), 0);
  const cb0 = calls.frameCallbacks.length;
  assert.equal(await cmd(player, [38, 2, -1, 5, 52, 2]), 0);
  assert.equal(player.frameActions.has('38.2.-1.5.52'), false);
  assert.equal(calls.frameCallbacks.length, cb0 + 1);
  assert.equal(calls.frameCallbacks.at(-1)?.[0], 'main');
  assert.equal(calls.frameCallbacks.at(-1)?.[1], 'fa_tick');
  assert.deepEqual(calls.frameCallbacks.at(-1)?.[2]?.[0], [38, 2, -1, 5, 52]);

  // 52.2 stage alias index0 -> story front end.
  assert.equal(await cmd(player, [38, 2, -1, 5, 52, 1], [460, 'fa_tick', 3]), 0);
  const cb1 = calls.frameCallbacks.length;
  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 5, 52, 2]), 0);
  assert.equal(player.frameActions.has('38.2.-1.5.52'), false);
  assert.equal(calls.frameCallbacks.length, cb1 + 1);

  // 52.2 direct EXCALL front end and stage alias index1.
  assert.equal(await cmd(player, [65, 4]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 38], ['fa_owner', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 52, 1], [470, 'fa_tick', 4]), 0);
  assert.ok(player.frameActions.has('65.1.2.-1.5.52'));
  const cb2 = calls.frameCallbacks.length;
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 52, 2]), 0);
  assert.equal(player.frameActions.has('65.1.2.-1.5.52'), false);
  assert.equal(calls.frameCallbacks.length, cb2 + 1);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 52, 1], [480, 'fa_tick', 5]), 0);
  const cb3 = calls.frameCallbacks.length;
  assert.equal(await cmd(player, [65, -1, 1, 1, 2, -1, 5, 52, 2]), 0);
  assert.equal(player.frameActions.has('65.1.2.-1.5.52'), false);
  assert.equal(calls.frameCallbacks.length, cb3 + 1);

  // 52.2 end on story back.
  assert.equal(await cmd(player, [37, 2, -1, 5, 52, 1], [510, 'fa_tick', 6]), 0);
  assert.ok(player.frameActions.has('37.2.-1.5.52'));
  assert.equal(await cmd(player, [37, 2, -1, 5, 52, 2]), 0);
  assert.equal(player.frameActions.has('37.2.-1.5.52'), false);

  // Cross-subsystem: audio checkpoint and save/restore keep pattern cycle.
  assert.equal(await cmd(player, [42, 1], ['fa_bgm']), 0);
  assert.equal(await cmd(player, [38, 2, -1, 5, 52, 1], [600, 'fa_tick', 7]), 0);
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'fa_bgm');
  front().patternCycle.count = 0;
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(front().patternCycle.count, 11);
  assert.equal(await cmd(player, [38, 2, -1, 5, 52, 2]), 0);
});

// --- child movie wait / rotate_z event / grandchild tr_rep resize -----------

test('child movie wait 128, rotate_z event 71.0 and grandchild tr_rep resize 141.2 (cmd:38.2.-1.*.93.-1.*.128 cmd:38.2.-1.*.93.-1.*.71.0 cmd:38.2.-1.*.93.-1.*.93.-1.*.141.2) compose with delay, save/restore and audio', async () => {
  const {player, calls} = makePlayer();
  const front = () => player.objects[0].get(5);
  const child = (id) => front().children.get(id);

  // 128 child movie wait: auto_free default drops the slot after waiting.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 2, 120], ['child.omv', 1, 10, 20]), 0);
  assert.equal(child(2).type, 9);
  assert.equal(child(2).movieMeta.autoFree, true);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 2, 128]), 0);
  assert.deepEqual(calls.movieWaits.at(-1), ['child.omv', false]);
  assert.equal(front().children.has(2), false, 'auto_free child movie wait drops slot');

  // 128 child movie wait with auto_free disabled keeps slot and returns waitResult.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 3, 120], ['child2.omv', 1, 0, 0]), 0);
  const secondMovie = calls.openMovies.at(-1);
  secondMovie.waitResult = 1;
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 3, 172], [0]), 0);
  assert.equal(child(3).movieMeta.autoFree, false);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 3, 128]), 1, 'wait result forwarded');
  assert.deepEqual(calls.movieWaits.at(-1), ['child2.omv', false]);
  assert.equal(front().children.has(3), true, 'non-auto_free child slot survives');
  assert.equal(secondMovie.playing, false, 'wait pauses playback');

  // 128 on a bare child without a movie returns 0 and keeps the child.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 4, 38], ['bare_child', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 4, 128]), 0);
  assert.equal(front().children.has(4), true);

  // 71.0 child rotate_z_eve.set truncates and defaults from to current rotateZ.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 6, 38], ['child_rot', 1, 0, 0, 0]), 0);
  child(6).rotateZ = 9;
  child(6).rotateY = 3;
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 6, 71, 0], [44.9, 1000, 0, 0]), 0);
  assert.equal(child(6).rotateZ, 44);
  assert.equal(child(6).rotateY, 3);
  assert.deepEqual(
    [
      child(6).intEvents.get('ch:71').mode,
      child(6).intEvents.get('ch:71').from,
      child(6).intEvents.get('ch:71').target,
      child(6).intEvents.get('ch:71').anchored,
    ],
    [0, 9, 44, true],
  );
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 6, 17]), 44);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 6, 71, 5]), 1, 'rotate event active');

  // 141.2 grandchild tr_rep.resize pads 255, truncates and purges slot events.
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 93, -1, 6, 93, -1, 7, 38], ['grand_rep', 1, 0, 0, 0]),
    0,
  );
  const grand = () => child(6).children.get(7);
  grand().trOffsets = [88];
  const eventStarted = performance.now();
  const slotEvent = {
    mode: 0,
    from: 0,
    target: 1,
    duration: 60000,
    delay: 0,
    easing: 0,
    started: eventStarted,
    endAt: eventStarted + 60000,
  };
  grand().intEvents = new Map([
    ['tr_rep:0', {...slotEvent, target: 60}],
    ['tr_rep:2', {...slotEvent}],
  ]);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 6, 93, -1, 7, 141, 2], [3]), 0);
  assert.deepEqual(grand().trOffsets, [88, 255, 255], 'grow pads with 255');
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 6, 93, -1, 7, 141, -1, 1]), 255);
  assert.equal(grand().intEvents.has('tr_rep:2'), true, 'in-range slot 2 survives grow');
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 6, 93, -1, 7, 141, 2], [1]), 0);
  assert.deepEqual(grand().trOffsets, [88], 'shrink truncates values');
  assert.equal(grand().intEvents.has('tr_rep:2'), false, 'shrink purges slot 2 event');
  assert.equal(grand().intEvents.has('tr_rep:0'), true, 'in-range event survives');
  await assert.rejects(
    cmd(player, [38, 2, -1, 5, 93, -1, 6, 93, -1, 7, 141, 2], [0x5d1745e]),
    /Siglus vector too long/,
  );
  await assert.rejects(
    cmd(player, [38, 2, -1, 5, 93, -1, 6, 93, -1, 7, 141, 2], [-1]),
    /Siglus vector too long/,
  );
  assert.deepEqual(grand().trOffsets, [88], 'failed resizes leave vector intact');

  // Cross-subsystem: audio checkpoint and save/restore preserve child events.
  assert.equal(await cmd(player, [42, 1], ['child_bgm']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'child_bgm');
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'child_bgm');
  child(6).rotateZ = 0;
  child(6).intEvents.delete('ch:71');
  grand().trOffsets[0] = 0;
  grand().intEvents.delete('tr_rep:0');
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(child(6).rotateZ, 44);
  assert.equal(child(6).intEvents.get('ch:71')?.from, 9);
  assert.equal(child(6).intEvents.get('ch:71')?.target, 44);
  assert.equal(grand().trOffsets[0], 88);
  assert.equal(grand().intEvents.get('tr_rep:0')?.target, 60);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 6, 71, 3]), 0);
  assert.equal(child(6).intEvents.has('ch:71'), false);
});

// --- button call / set_button / alpha_test ----------------------------------

test('button call 26, set_button 42 and alpha_test 175 across story and EXCALL aliases (cmd:38.2.-1.*.26 cmd:37.2.-1.*.42 cmd:65.-1.*.1.2.-1.*.42 cmd:37.2.-1.*.175) with button groups, audio and save/restore', async () => {
  const {player, calls, display} = makePlayer();
  const front = (id) => player.objects[0].get(id);
  const back = (id) => player.objects[1].get(id);
  const exFront = (id) => player.systemObjects.get(id);

  // 26 set_button_call records scene/command and clears on empty name.
  assert.equal(await cmd(player, [38, 2, -1, 5, 26], ['next_scene']), 0);
  assert.deepEqual(front(5).buttonCall, {scene: 'main', command: 'next_scene'});
  assert.equal(await cmd(player, [38, 2, -1, 5, 26], ['']), 0);
  assert.equal(front(5).buttonCall, undefined);
  assert.equal(await cmd(player, [38, 2, -1, 30, 26], ['missing_call']), 0);
  assert.deepEqual(front(30).buttonCall, {scene: 'main', command: 'missing_call'});

  // 42 set_button story back: 1/2/3/4-arg forms zero the later slots.
  assert.equal(await cmd(player, [37, 2, -1, 5, 42], [7]), 0);
  assert.deepEqual(back(5).button, {id: 7, group: 0, groupNo: 0, actionNo: 0, seNo: 0});
  assert.equal(await cmd(player, [37, 2, -1, 5, 42], [7, 9]), 0);
  assert.deepEqual(back(5).button, {id: 7, group: 9, groupNo: 9, actionNo: 0, seNo: 0});
  assert.equal(await cmd(player, [37, 2, -1, 5, 42], [7, 9, 2]), 0);
  assert.deepEqual(back(5).button, {id: 7, group: 9, groupNo: 9, actionNo: 2, seNo: 0});
  assert.equal(await cmd(player, [37, 2, -1, 5, 42], [7, 9, 2, 1]), 0);
  assert.deepEqual(back(5).button, {id: 7, group: 9, groupNo: 9, actionNo: 2, seNo: 1});
  assert.deepEqual(
    await Promise.all([188, 189, 190, 191].map((p) => cmd(player, [37, 2, -1, 5, p]))),
    [7, 9, 2, 1],
  );

  // 42 stage alias index0 -> story front (no excall group offset).
  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 6, 42], [21, 7, 2, 1]), 0);
  assert.deepEqual(front(6).button, {id: 21, group: 7, groupNo: 7, actionNo: 2, seNo: 1});

  // 42 stage alias index1 -> EXCALL front (+100000 group offset).
  assert.equal(await cmd(player, [65, 4]), 0);
  assert.equal(await cmd(player, [65, -1, 1, 1, 2, -1, 6, 42], [22, 8, 1, 2]), 0);
  assert.deepEqual(exFront(6).button, {
    id: 22,
    group: 100008,
    groupNo: 8,
    actionNo: 1,
    seNo: 2,
  });
  assert.deepEqual(
    await Promise.all([188, 189, 190, 191].map((p) => cmd(player, [65, 1, 2, -1, 6, p]))),
    [22, 8, 1, 2],
  );

  // 175 set_button_alpha_test stores the raw int; 176 reads it back.
  assert.equal(await cmd(player, [37, 2, -1, 5, 175], [5.9]), 0);
  assert.equal(back(5).alphaTest, 5);
  assert.equal(await cmd(player, [37, 2, -1, 5, 176]), 5);
  assert.equal(await cmd(player, [37, 2, -1, 5, 175], [-2]), 0);
  assert.equal(back(5).alphaTest, -2, 'negative stored raw');
  assert.equal(await cmd(player, [37, 2, -1, 5, 176]), -2);
  assert.equal(await cmd(player, [37, 2, -1, 33, 175], [7]), 0);
  assert.equal(back(33).alphaTest, 7, 'missing slot materialized by 175');

  // Cross-subsystem button group hit queries consume the stored records.
  assert.equal(prop(player, [65, 1, 2, -1, 6, 0], 1), 1, 'EXCALL button visible');
  assert.equal(prop(player, [38, 2, -1, 6, 0], 1), 1, 'story button visible');
  player.activeGroups.add(100008);
  player.activeGroups.add(7);
  let pressed = true;
  display.buttonState = (group, isPressed) => {
    if (group === 100008) return isPressed && pressed ? 22 : -1;
    if (group === 7) return isPressed && pressed ? 21 : -1;
    return -1;
  };
  assert.equal(await cmd(player, [65, 1, 2, -1, 6, 123]), 2, 'EXCALL button pressed hit');
  assert.equal(await cmd(player, [38, 2, -1, 6, 123]), 2, 'story button pressed hit');
  pressed = false;
  assert.equal(await cmd(player, [65, 1, 2, -1, 6, 123]), 0, 'released button hit 0');

  // Cross-subsystem audio checkpoint and save/restore preserve button state.
  assert.equal(await cmd(player, [37, 2, -1, 5, 175], [9]), 0);
  assert.equal(await cmd(player, [42, 1], ['button_bgm']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'button_bgm');
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'button_bgm');
  back(5).alphaTest = -1;
  front(6).button.id = 999;
  front(30).buttonCall.command = 'mutated';
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(back(5).alphaTest, 9);
  assert.equal(front(6).button.id, 21);
  assert.equal(front(6).button.group, 7);
  assert.equal(front(30).buttonCall.command, 'missing_call');
});

// --- Wave 2 lane1 slice 3: object scalar channels and file names ----------

test('get_file_name 62, y_rep.resize 63.2, y_eve 64, scale_x_eve 67 and scale_y_eve 68 across story and EXCALL aliases (cmd:38.2.-1.*.62 cmd:37.2.-1.*.62 cmd:65.-1.*.1.2.-1.*.62 cmd:37.2.-1.*.63.2 cmd:37.2.-1.*.64.0 cmd:38.2.-1.*.64.0 cmd:37.2.-1.*.64.1 cmd:38.2.-1.*.64.10 cmd:37.2.-1.*.64.2 cmd:38.2.-1.*.64.2 cmd:38.2.-1.*.64.4 cmd:37.2.-1.*.67.0 cmd:38.2.-1.*.67.5 cmd:38.2.-1.*.67.2 cmd:37.2.-1.*.68.0 cmd:65.-1.*.1.2.-1.*.68.0 cmd:38.2.-1.*.68.0) with delay, save/restore and audio', async () => {
  const {player, calls} = makePlayer();
  const front = () => player.objects[0].get(5);
  const back = () => player.objects[1].get(5);
  assert.equal(await cmd(player, [65, 4]), 0, 'EXCALL alloc');
  assert.equal(await cmd(player, [65, 1, 2, -1, 6, 38], ['ex62', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 7, 38], ['ex68', 1, 0, 0, 0]), 0);
  const ex7 = () => player.systemObjects.get(7);

  // 62 get_file_name across story front/back and the EXCALL alias.
  front().name = 'front_name';
  back().name = 'back_name';
  assert.equal(await cmd(player, [38, 2, -1, 5, 62]), 'front_name');
  assert.equal(await cmd(player, [37, 2, -1, 5, 62]), 'back_name');
  assert.equal(await cmd(player, [65, -1, 1, 1, 2, -1, 6, 62]), 'ex62');
  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 5, 62]), 'front_name');
  assert.equal(await cmd(player, [38, 2, -1, 99, 62]), '', 'missing slot reads empty');
  assert.equal(await cmd(player, [38, 2, -1, 99, 93, -1, 0, 62]), '', 'missing parent reads empty');
  assert.equal(player.objects[0].has(99), false, '62 does not materialize');

  // 63.2 y_rep.resize grows/shrinks y offsets and prunes y slot events.
  back().positionOffsets = {x: [5], y: [20, 21]};
  back().offsetEvents = {
    x: new Map([[0, {from: 0, started: 0, time: {duration: 10, delay: 0}}]]),
    y: new Map([
      [0, {from: 0, started: 0, time: {duration: 10, delay: 0}}],
      [1, {from: 0, started: 0, time: {duration: 10, delay: 0}}],
    ]),
  };
  assert.equal(await cmd(player, [37, 2, -1, 5, 63, 2], [4]), 0);
  assert.equal(back().positionOffsets.y.length, 4);
  assert.equal(back().positionOffsets.x.length, 1, '63.2 leaves x rep untouched');
  assert.equal(back().positionOffsets.y[2] ?? 0, 0);
  assert.equal(back().offsetEvents.y.has(1), true);
  assert.equal(await cmd(player, [37, 2, -1, 5, 63, 2], [1]), 0);
  assert.deepEqual(back().positionOffsets.y, [20]);
  assert.equal(back().offsetEvents.y.has(1), false, '63.2 shrink prunes y lane 1');
  assert.equal(back().offsetEvents.x.has(0), true, '63.2 leaves x lane events');
  assert.equal(prop(player, [37, 2, -1, 5, 63, -1, 0]), 20);

  // 64.0 y_eve.set front/back: target y, mirror event, from and anchoring.
  front().y = 40;
  assert.equal(await cmd(player, [38, 2, -1, 5, 64, 0], [90, 1000, 10, 2]), 0);
  assert.equal(front().y, 90);
  assert.equal(front().positionEvents.y.from, 40);
  assert.equal(front().positionEvents.y.time.duration, 1000);
  assert.equal(front().positionEvents.y.time.delay, 10);
  assert.equal(front().positionEvents.y.anchored, true);
  assert.deepEqual(
    [
      front().intEvents.get('ch:64').mode,
      front().intEvents.get('ch:64').from,
      front().intEvents.get('ch:64').target,
      front().intEvents.get('ch:64').duration,
      front().intEvents.get('ch:64').delay,
      front().intEvents.get('ch:64').easing,
    ],
    [0, 40, 90, 1000, 10, 2],
  );
  assert.equal(prop(player, [38, 2, -1, 5, 4]), 90);
  back().y = 45;
  assert.equal(await cmd(player, [37, 2, -1, 5, 64, 0], [95, 500, 0, 0]), 0);
  assert.equal(back().y, 95);
  assert.equal(back().positionEvents.y.from, 45);
  assert.equal(back().positionEvents.y.anchored, undefined, 'back y event unanchored');
  assert.equal(back().intEvents.get('ch:64').anchored, undefined);

  // 64.1 y_eve.loop on story back preserves base y and clears the y mirror.
  back().y = 44;
  back().positionEvents = {
    x: {from: 1, started: 0, time: {duration: 10}},
    y: {from: 0, started: 0, time: {duration: 10}},
  };
  assert.equal(await cmd(player, [37, 2, -1, 5, 64, 1], [10, 80, 1000, 0, 0]), 0);
  assert.equal(back().y, 44, 'loop preserves base y');
  assert.equal(back().positionEvents.y, undefined, 'loop drops y mirror');
  assert.equal(back().positionEvents.x.from, 1, 'loop keeps x mirror');
  assert.deepEqual(
    [
      back().intEvents.get('ch:64').mode,
      back().intEvents.get('ch:64').from,
      back().intEvents.get('ch:64').target,
      back().intEvents.get('ch:64').endAt,
    ],
    [1, 10, 80, Infinity],
  );
  assert.equal(await cmd(player, [37, 2, -1, 5, 64, 5]), 1, 'loop check stays active');

  // 64.2 y_eve.turn front and back: mode 2 preserves base y.
  front().y = 55;
  front().positionEvents = {
    x: {from: 1, started: 0, time: {duration: 10}},
    y: {from: 0, started: 0, time: {duration: 10}},
  };
  assert.equal(await cmd(player, [38, 2, -1, 5, 64, 2], [10, 80, 1000, 0, 0]), 0);
  assert.equal(front().y, 55, 'front turn preserves base y');
  assert.equal(front().positionEvents.y, undefined);
  assert.equal(front().positionEvents.x.from, 1);
  const frontTurn = front().intEvents.get('ch:64');
  assert.deepEqual(
    [frontTurn.mode, frontTurn.from, frontTurn.target, frontTurn.anchored],
    [2, 10, 80, true],
  );
  back().y = 44;
  assert.equal(await cmd(player, [37, 2, -1, 5, 64, 2], [11, 81, 1000, 0, 0]), 0);
  assert.equal(back().y, 44, 'back turn preserves base y');
  const backTurn = back().intEvents.get('ch:64');
  assert.deepEqual(
    [backTurn.mode, backTurn.from, backTurn.target, backTurn.anchored],
    [2, 11, 81, undefined],
  );

  // 64.4 y_eve.wait: delays non-skippably, clears channel/mirror, keeps target.
  assert.equal(await cmd(player, [38, 2, -1, 5, 64, 0], [99, 60000, 0, 0]), 0);
  const d0 = calls.delay.length;
  assert.equal(await cmd(player, [38, 2, -1, 5, 64, 4]), 0);
  assert.ok(calls.delay.length > d0, '64.4 wait delayed');
  assert.equal(calls.delay.at(-1)?.[1], false, '64.4 wait non-skippable');
  assert.ok(calls.delay.at(-1)[0] > 0 && calls.delay.at(-1)[0] <= 60000);
  assert.equal(front().intEvents.has('ch:64'), false);
  assert.equal(front().positionEvents.y, undefined);
  assert.equal(front().y, 99, '64.4 wait preserves settled y');

  // 64.10 y_eve.wait_key: skipped fast-path returns 1, normal path returns 0.
  assert.equal(await cmd(player, [38, 2, -1, 5, 64, 0], [70, 60000, 0, 0]), 0);
  player.skipping = true;
  const dSkip = calls.delay.length;
  assert.equal(await cmd(player, [38, 2, -1, 5, 64, 10]), 1, '64.10 skipped wait_key');
  assert.equal(calls.delay.length, dSkip, '64.10 skip avoids delay');
  assert.equal(front().intEvents.has('ch:64'), false);
  assert.equal(front().positionEvents.y, undefined);
  assert.equal(front().y, 70);
  player.skipping = false;
  assert.equal(await cmd(player, [38, 2, -1, 5, 64, 0], [71, 60000, 0, 0]), 0);
  const d1 = calls.delay.length;
  assert.equal(await cmd(player, [38, 2, -1, 5, 64, 10]), 0, '64.10 unskipped returns 0');
  assert.ok(calls.delay.length > d1);
  assert.equal(calls.delay.at(-1)?.[1], true, '64.10 wait_key is skippable');
  assert.equal(front().intEvents.has('ch:64'), false);
  assert.equal(front().y, 71);

  // 67.0 scale_x_eve.set on story back preserves scale_y.
  back().scale = [1000, 1000];
  assert.equal(await cmd(player, [37, 2, -1, 5, 67, 0], [2000, 1000, 0, 0]), 0);
  assert.deepEqual(back().scale, [2000, 1000]);
  assert.equal(back().scaleEvents.x.from, 1000);
  assert.equal(back().scaleEvents.x.anchored, undefined);
  assert.equal(back().intEvents.get('ch:67').target, 2000);

  // 67.5 scale_x_eve.check on story front: active -> 1, expired -> 0.
  front().scale = [1000, 1000];
  assert.equal(await cmd(player, [38, 2, -1, 5, 67, 0], [1500, 60000, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 5, 67, 5]), 1, '67.5 active check');
  front().intEvents.get('ch:67').endAt = performance.now() - 1000;
  assert.equal(await cmd(player, [38, 2, -1, 5, 67, 5]), 0, '67.5 expired check');
  assert.equal(front().intEvents.has('ch:67'), false);

  // 67.2 scale_x_eve.turn on story front: mode 2 preserves base scale.
  front().scale = [500, 800];
  front().scaleEvents = {y: {from: 1, started: 0, time: {duration: 10}}};
  assert.equal(await cmd(player, [38, 2, -1, 5, 67, 2], [10, 200, 1000, 0, 0]), 0);
  assert.deepEqual(front().scale, [500, 800], 'turn preserves base scale');
  assert.equal(front().scaleEvents.x, undefined, 'turn drops x scale mirror');
  assert.equal(front().scaleEvents.y.from, 1, 'turn keeps y scale mirror');
  const xTurn = front().intEvents.get('ch:67');
  assert.deepEqual([xTurn.mode, xTurn.from, xTurn.target, xTurn.anchored], [2, 10, 200, true]);

  // 68.0 scale_y_eve.set across story front/back and EXCALL front alias.
  front().scale = [1200, 1000];
  assert.equal(await cmd(player, [38, 2, -1, 5, 68, 0], [250, 1000, 0, 0]), 0);
  assert.deepEqual(front().scale, [1200, 250]);
  assert.equal(front().scaleEvents.y.from, 1000);
  assert.equal(front().scaleEvents.y.anchored, true);
  assert.equal(front().intEvents.get('ch:68').target, 250);
  back().scale = [1500, 1000];
  assert.equal(await cmd(player, [37, 2, -1, 5, 68, 0], [350, 1000, 0, 0]), 0);
  assert.deepEqual(back().scale, [1500, 350]);
  assert.equal(back().scaleEvents.y.anchored, undefined);
  assert.equal(back().intEvents.get('ch:68').anchored, undefined);
  ex7().scale = [700, 800];
  assert.equal(await cmd(player, [65, -1, 1, 1, 2, -1, 7, 68, 0], [900, 1000, 0, 0]), 0);
  assert.deepEqual(ex7().scale, [700, 900]);
  assert.equal(ex7().scaleEvents.y.anchored, true);
  assert.equal(ex7().intEvents.get('ch:68').anchored, true);
  assert.deepEqual(front().scale, [1200, 250], 'EXCALL alias isolated from story front');

  // Cross-subsystem: audio checkpoint + save/restore preserve events/state.
  assert.equal(await cmd(player, [42, 1], ['scalar_bgm']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'scalar_bgm');
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'scalar_bgm');
  front().y = 0;
  front().scale = [0, 0];
  back().scale = [0, 0];
  back().positionOffsets.y = [99];
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(front().y, 71, 'front y restored');
  assert.deepEqual(front().scale, [1200, 250], 'front scale restored');
  assert.deepEqual(back().scale, [1500, 350], 'back scale restored');
  assert.deepEqual(back().positionOffsets.y, [20], 'y rep offsets restored');
  assert.equal(front().intEvents.get('ch:67')?.mode, 2, 'front turn event restored');
});

// --- rotate_z_eve 71 set and EXCALL wait -----------------------------------

test('rotate_z_eve 71.0 set front/back and 71.4 EXCALL wait (cmd:38.2.-1.*.71.0 cmd:37.2.-1.*.71.0 cmd:65.-1.*.1.2.-1.*.71.4) with delay, save/restore and audio', async () => {
  const {player, calls} = makePlayer();
  const front = () => player.objects[0].get(5);
  const back = () => player.objects[1].get(5);
  assert.equal(await cmd(player, [65, 4]), 0, 'EXCALL alloc');
  assert.equal(await cmd(player, [65, 1, 2, -1, 6, 38], ['ex71', 1, 0, 0, 0]), 0);
  const ex6 = () => player.systemObjects.get(6);

  front().rotateZ = 10;
  front().rotateY = 3;
  assert.equal(await cmd(player, [38, 2, -1, 5, 71, 0], [45.9, 60000, 10, 2]), 0);
  assert.equal(front().rotateZ, 45);
  assert.equal(front().rotateY, 3, 'rotate_y untouched by rotate_z set');
  const frontEv = front().intEvents.get('ch:71');
  assert.deepEqual(
    [frontEv.mode, frontEv.from, frontEv.target, frontEv.anchored],
    [0, 10, 45, true],
  );
  assert.equal(await cmd(player, [38, 2, -1, 5, 71, 5]), 1, 'front rotate event active');

  back().rotateZ = 20;
  assert.equal(await cmd(player, [37, 2, -1, 5, 71, 0], [55, 1000, 0, 0]), 0);
  assert.equal(back().rotateZ, 55);
  const backEv = back().intEvents.get('ch:71');
  assert.deepEqual(
    [backEv.mode, backEv.from, backEv.target, backEv.anchored],
    [0, 20, 55, undefined],
  );

  ex6().rotateZ = 30;
  assert.equal(await cmd(player, [65, -1, 1, 1, 2, -1, 6, 71, 0], [65.9, 60000, 0, 0]), 0);
  assert.equal(ex6().rotateZ, 65);
  assert.equal(ex6().intEvents.get('ch:71').anchored, true);
  const d0 = calls.delay.length;
  assert.equal(await cmd(player, [65, -1, 1, 1, 2, -1, 6, 71, 4]), 0, 'EXCALL 71.4 wait');
  assert.ok(calls.delay.length > d0, '71.4 wait delayed');
  assert.equal(calls.delay.at(-1)?.[1], false, '71.4 wait non-skippable');
  assert.ok(calls.delay.at(-1)[0] > 0 && calls.delay.at(-1)[0] <= 60000);
  assert.equal(ex6().intEvents.has('ch:71'), false, '71.4 wait clears EXCALL event');
  assert.equal(ex6().rotateZ, 65, '71.4 wait preserves settled rotate_z');

  assert.equal(await cmd(player, [42, 1], ['rotate_bgm']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'rotate_bgm');
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'rotate_bgm');
  front().rotateZ = 0;
  back().rotateZ = 0;
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(front().rotateZ, 45, 'front rotate_z restored');
  assert.equal(back().rotateZ, 55, 'back rotate_z restored');
  assert.equal(front().intEvents.get('ch:71')?.target, 45, 'front rotate event restored');
});

// --- tr_eve 72 set/turn/wait/set_real/wait_key -----------------------------

test('tr_eve 72.0/72.2/72.4/72.7/72.10 across story, EXCALL and stage aliases (cmd:38.2.-1.*.72.0 cmd:37.2.-1.*.72.0 cmd:65.0.-1.*.2.-1.*.72.0 cmd:49.-1.*.2.-1.*.72.0 cmd:65.1.2.-1.*.72.10 cmd:38.2.-1.*.72.10 cmd:37.2.-1.*.72.2 cmd:38.2.-1.*.72.2 cmd:38.2.-1.*.72.4 cmd:65.1.2.-1.*.72.4 cmd:65.0.-1.*.2.-1.*.72.4 cmd:49.-1.*.2.-1.*.72.4 cmd:38.2.-1.*.72.7 cmd:37.2.-1.*.72.7) with delay, save/restore and audio', async () => {
  const {player, calls} = makePlayer();
  const front = () => player.objects[0].get(5);
  const back = () => player.objects[1].get(5);
  assert.equal(await cmd(player, [65, 4]), 0, 'EXCALL alloc');
  assert.equal(await cmd(player, [65, 1, 2, -1, 6, 38], ['ex72', 1, 0, 0, 0]), 0);
  const ex6 = () => player.systemObjects.get(6);

  // 72.0 set: fresh transparency defaults from 255 across all aliases.
  assert.equal(await cmd(player, [38, 2, -1, 5, 72, 0], [120, 1000, 10, 2]), 0);
  assert.equal(front().transparency, 120);
  assert.deepEqual(front().opacity.slice(0, 5), [120, 1000, 10, 2, 255]);
  const frontTr = front().intEvents.get('ch:72');
  assert.deepEqual(
    [frontTr.mode, frontTr.from, frontTr.target, frontTr.duration, frontTr.delay, frontTr.easing],
    [0, 255, 120, 1000, 10, 2],
  );
  assert.equal(frontTr.anchored, true);
  assert.equal(await cmd(player, [37, 2, -1, 5, 72, 0], [220, 900, 5, 1]), 0);
  assert.equal(back().transparency, 220);
  assert.deepEqual(back().opacity.slice(0, 5), [220, 900, 5, 1, 255]);
  assert.equal(back().intEvents.get('ch:72').anchored, undefined);
  ex6().transparency = 200;
  assert.equal(await cmd(player, [65, 0, -1, 1, 2, -1, 6, 72, 0], [300, 800, 0, 2]), 0);
  assert.equal(ex6().transparency, 300);
  assert.deepEqual(ex6().opacity.slice(0, 5), [300, 800, 0, 2, 200]);
  assert.equal(ex6().intEvents.get('ch:72').anchored, true);
  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 5, 72, 0], [88, 1000, 0, 0]), 0);
  assert.equal(front().transparency, 88);
  assert.deepEqual(front().opacity.slice(0, 5), [88, 1000, 0, 0, 120]);
  assert.equal(front().intEvents.get('ch:72').from, 120);
  assert.equal(front().intEvents.get('ch:72').target, 88);

  // 72.2 turn front/back: mode 2 preserves base transparency and drops opacity.
  front().transparency = 78;
  front().opacity = [1, 2, 3, 4, 5];
  assert.equal(await cmd(player, [38, 2, -1, 5, 72, 2], [10, 200, 1000, 0, 0]), 0);
  assert.equal(front().transparency, 78, 'front turn preserves base transparency');
  assert.equal(front().opacity, undefined, 'front turn drops one-shot opacity tuple');
  const frontTurn = front().intEvents.get('ch:72');
  assert.deepEqual(
    [frontTurn.mode, frontTurn.from, frontTurn.target, frontTurn.anchored],
    [2, 10, 200, true],
  );
  back().transparency = 77;
  back().opacity = [1, 2, 3, 4, 5];
  assert.equal(await cmd(player, [37, 2, -1, 5, 72, 2], [10, 201, 1000, 0, 0]), 0);
  assert.equal(back().transparency, 77, 'back turn preserves base transparency');
  assert.equal(back().opacity, undefined, 'back turn drops one-shot opacity tuple');
  const backTurn = back().intEvents.get('ch:72');
  assert.deepEqual(
    [backTurn.mode, backTurn.from, backTurn.target, backTurn.anchored],
    [2, 10, 201, undefined],
  );

  // 72.4 wait across story front, EXCALL front and stage aliases.
  assert.equal(await cmd(player, [38, 2, -1, 5, 72, 0], [111, 50000, 0, 0]), 0);
  const d0 = calls.delay.length;
  assert.equal(await cmd(player, [38, 2, -1, 5, 72, 4]), 0, 'front 72.4 wait');
  assert.ok(calls.delay.length > d0, 'front 72.4 wait delayed');
  assert.equal(calls.delay.at(-1)?.[1], false, 'front 72.4 wait non-skippable');
  assert.ok(calls.delay.at(-1)[0] > 0 && calls.delay.at(-1)[0] <= 50000);
  assert.equal(front().opacity, undefined, 'front wait clears opacity animation');
  assert.equal(front().intEvents.has('ch:72'), false, 'front wait clears ch:72');
  assert.equal(front().transparency, 111, 'front wait preserves settled transparency');

  assert.equal(await cmd(player, [65, 1, 2, -1, 6, 72, 0], [91, 60000, 0, 0]), 0);
  const d1 = calls.delay.length;
  assert.equal(await cmd(player, [65, 1, 2, -1, 6, 72, 4]), 0, 'EXCALL direct 72.4 wait');
  assert.ok(calls.delay.length > d1);
  assert.equal(ex6().opacity, undefined);
  assert.equal(ex6().intEvents.has('ch:72'), false);
  assert.equal(ex6().transparency, 91);

  assert.equal(await cmd(player, [65, 0, -1, 1, 2, -1, 6, 72, 0], [92, 60000, 0, 0]), 0);
  const d2 = calls.delay.length;
  assert.equal(await cmd(player, [65, 0, -1, 1, 2, -1, 6, 72, 4]), 0, 'EXCALL alias 72.4 wait');
  assert.ok(calls.delay.length > d2);
  assert.equal(ex6().opacity, undefined);
  assert.equal(ex6().intEvents.has('ch:72'), false);
  assert.equal(ex6().transparency, 92);

  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 5, 72, 0], [93, 60000, 0, 0]), 0);
  const d3 = calls.delay.length;
  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 5, 72, 4]), 0, 'stage alias 72.4 wait');
  assert.ok(calls.delay.length > d3);
  assert.equal(front().opacity, undefined);
  assert.equal(front().intEvents.has('ch:72'), false);
  assert.equal(front().transparency, 93);

  // 72.7 set_real front/back: raw unclamped target plus opacity tuple.
  assert.equal(await cmd(player, [38, 2, -1, 5, 72, 7], [300, 1000, 0, 2]), 0);
  assert.equal(front().transparency, 300, 'set_real stores raw target');
  assert.deepEqual(front().opacity.slice(0, 5), [300, 1000, 0, 2, 93]);
  const frontReal = front().intEvents.get('ch:72');
  assert.deepEqual(
    [frontReal.mode, frontReal.from, frontReal.target, frontReal.anchored],
    [0, 93, 300, true],
  );
  assert.equal(await cmd(player, [37, 2, -1, 5, 72, 7], [260, 60000, 0, 0]), 0);
  assert.equal(back().transparency, 260);
  assert.deepEqual(back().opacity.slice(0, 5), [260, 60000, 0, 0, 77]);
  assert.equal(back().intEvents.get('ch:72').anchored, undefined);

  // 72.10 wait_key on story front and EXCALL front: skip returns 1.
  assert.equal(await cmd(player, [38, 2, -1, 5, 72, 0], [112, 60000, 0, 0]), 0);
  player.skipping = true;
  const dSkip = calls.delay.length;
  assert.equal(await cmd(player, [38, 2, -1, 5, 72, 10]), 1, 'front skipped wait_key');
  assert.equal(calls.delay.length, dSkip, 'front skip avoids delay');
  assert.equal(front().opacity, undefined);
  assert.equal(front().intEvents.has('ch:72'), false);
  assert.equal(front().transparency, 112);
  player.skipping = false;
  assert.equal(await cmd(player, [38, 2, -1, 5, 72, 0], [113, 60000, 0, 0]), 0);
  const d4 = calls.delay.length;
  assert.equal(await cmd(player, [38, 2, -1, 5, 72, 10]), 0, 'front unskipped wait_key');
  assert.ok(calls.delay.length > d4);
  assert.equal(calls.delay.at(-1)?.[1], true, '72.10 wait_key skippable');
  assert.equal(front().opacity, undefined);
  assert.equal(front().intEvents.has('ch:72'), false);
  assert.equal(front().transparency, 113);

  assert.equal(await cmd(player, [65, 1, 2, -1, 6, 72, 0], [114, 60000, 0, 0]), 0);
  const d5 = calls.delay.length;
  assert.equal(await cmd(player, [65, 1, 2, -1, 6, 72, 10]), 0, 'EXCALL unskipped wait_key');
  assert.ok(calls.delay.length > d5);
  assert.equal(calls.delay.at(-1)?.[1], true);
  assert.equal(ex6().opacity, undefined);
  assert.equal(ex6().intEvents.has('ch:72'), false);
  assert.equal(ex6().transparency, 114);
  assert.equal(await cmd(player, [65, 1, 2, -1, 6, 72, 0], [115, 60000, 0, 0]), 0);
  player.skipping = true;
  const dSkip2 = calls.delay.length;
  assert.equal(await cmd(player, [65, 1, 2, -1, 6, 72, 10]), 1, 'EXCALL skipped wait_key');
  assert.equal(calls.delay.length, dSkip2);
  assert.equal(ex6().opacity, undefined);
  assert.equal(ex6().intEvents.has('ch:72'), false);
  assert.equal(ex6().transparency, 115);
  player.skipping = false;

  // Cross-subsystem: audio checkpoint + save/restore preserve transparency.
  assert.equal(await cmd(player, [42, 1], ['tr_bgm']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'tr_bgm');
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'tr_bgm');
  front().transparency = 0;
  back().transparency = 0;
  back().intEvents.delete('ch:72');
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(front().transparency, 113, 'front transparency restored');
  assert.equal(back().transparency, 260, 'back transparency restored');
  assert.equal(back().intEvents.get('ch:72')?.target, 260, 'back set_real event restored');
});

// --- color/mix events 75/76/83/84/85/86 ------------------------------------

test('bright/dark/color_rate/add_r/g/b intevents 75.0 75.10 75.2 75.3 76.0 83.0 83.2 84.0 85.0 86.0 across aliases (cmd:38.2.-1.*.75.0 cmd:38.2.-1.*.75.10 cmd:38.2.-1.*.75.2 cmd:37.2.-1.*.75.2 cmd:38.2.-1.*.75.3 cmd:38.2.-1.*.76.0 cmd:65.-1.*.1.2.-1.*.76.0 cmd:38.2.-1.*.83.0 cmd:38.2.-1.*.83.2 cmd:38.2.-1.*.84.0 cmd:38.2.-1.*.85.0 cmd:38.2.-1.*.86.0) with delay, save/restore and audio', async () => {
  const {player, calls} = makePlayer();
  const front = () => player.objects[0].get(5);
  const back = () => player.objects[1].get(5);

  // 75.0 bright_eve.set defaults from current bright; 75.10 wait_key clears.
  front().colorProps = {bright: 31};
  assert.equal(await cmd(player, [38, 2, -1, 5, 75, 0], [200, 60000, 0, 0]), 0);
  assert.equal(front().colorProps.bright, 200);
  assert.equal(front().colorProps.dark, undefined, 'bright set leaves dark alone');
  const brightEv = front().intEvents.get('ch:75');
  assert.deepEqual(
    [brightEv.mode, brightEv.from, brightEv.target, brightEv.anchored],
    [0, 31, 200, true],
  );
  const d0 = calls.delay.length;
  assert.equal(await cmd(player, [38, 2, -1, 5, 75, 10]), 0, '75.10 wait_key');
  assert.ok(calls.delay.length > d0, '75.10 wait_key delayed');
  assert.equal(calls.delay.at(-1)?.[1], true, '75.10 wait_key skippable');
  assert.equal(front().intEvents.has('ch:75'), false, '75.10 clears bright one-shot');
  assert.equal(front().colorProps.bright, 200, '75.10 preserves settled bright');

  // 75.2 bright_eve.turn front/back: mode 2 preserves base color block.
  front().colorProps = {bright: 33, colorRate: 44, dark: 55};
  assert.equal(await cmd(player, [38, 2, -1, 5, 75, 2], [10, 200, 1000, 0, 0]), 0);
  assert.deepEqual(front().colorProps, {bright: 33, colorRate: 44, dark: 55});
  const frontTurn = front().intEvents.get('ch:75');
  assert.deepEqual(
    [frontTurn.mode, frontTurn.from, frontTurn.target, frontTurn.anchored],
    [2, 10, 200, true],
  );
  back().colorProps = {bright: 66};
  assert.equal(await cmd(player, [37, 2, -1, 5, 75, 2], [11, 201, 1000, 0, 0]), 0);
  assert.equal(back().colorProps.bright, 66, 'back turn preserves base bright');
  const backTurn = back().intEvents.get('ch:75');
  assert.deepEqual(
    [backTurn.mode, backTurn.from, backTurn.target, backTurn.anchored],
    [2, 11, 201, undefined],
  );
  assert.equal(front().colorProps.bright, 33, 'front bright untouched by back turn');

  // 75.3 bright_eve.end keeps settled target and clears the channel.
  front().colorProps = {bright: 31};
  assert.equal(await cmd(player, [38, 2, -1, 5, 75, 0], [210, 1000, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 5, 75, 3]), 0);
  assert.equal(front().colorProps.bright, 210, 'bright end preserves settled bright');
  assert.equal(front().intEvents.has('ch:75'), false, 'bright end clears channel');

  // 76.0 dark_eve.set on story front; bright remains intact.
  assert.equal(await cmd(player, [38, 2, -1, 5, 76, 0], [300, 1000, 0, 2]), 0);
  assert.equal(front().colorProps.dark, 300);
  assert.equal(front().colorProps.bright, 210, 'dark set leaves bright alone');
  const darkEv = front().intEvents.get('ch:76');
  assert.deepEqual([darkEv.mode, darkEv.from, darkEv.target, darkEv.anchored], [0, 0, 300, true]);

  // 83.0 color_rate_eve.set; 83.2 turn preserves the whole color block.
  front().colorProps = {bright: 210, colorRate: 44};
  assert.equal(await cmd(player, [38, 2, -1, 5, 83, 0], [202, 1000, 0, 0]), 0);
  assert.equal(front().colorProps.colorRate, 202);
  assert.equal(front().colorProps.bright, 210, 'color_rate set leaves bright alone');
  assert.equal(front().intEvents.get('ch:83').from, 44);
  front().colorProps = {bright: 200, colorRate: 77, dark: 5};
  assert.equal(await cmd(player, [38, 2, -1, 5, 83, 2], [10, 200, 1000, 0, 0]), 0);
  assert.deepEqual(front().colorProps, {bright: 200, colorRate: 77, dark: 5});
  const rateTurn = front().intEvents.get('ch:83');
  assert.deepEqual([rateTurn.mode, rateTurn.from, rateTurn.target], [2, 10, 200]);

  // 84.0 add_r, 85.0 add_g, 86.0 add_b write only their own field.
  front().colorProps = {addG: 7};
  assert.equal(await cmd(player, [38, 2, -1, 5, 84, 0], [55, 1000, 0, 0]), 0);
  assert.equal(front().colorProps.addR, 55);
  assert.equal(front().colorProps.addG, 7, 'add_r set leaves add_g alone');
  assert.equal(front().intEvents.get('ch:84').from, 0);
  front().colorProps = {addR: 10, addB: 9};
  assert.equal(await cmd(player, [38, 2, -1, 5, 85, 0], [66, 1000, 0, 0]), 0);
  assert.equal(front().colorProps.addG, 66);
  assert.equal(front().colorProps.addR, 10, 'add_g set leaves add_r alone');
  assert.equal(front().colorProps.addB, 9, 'add_g set leaves add_b alone');
  assert.equal(await cmd(player, [38, 2, -1, 5, 86, 0], [77, 60000, 0, 0]), 0);
  assert.equal(front().colorProps.addB, 77);
  assert.equal(front().colorProps.addR, 10, 'add_b set leaves add_r alone');
  assert.equal(front().colorProps.addG, 66, 'add_b set leaves add_g alone');
  assert.equal(front().intEvents.get('ch:86').target, 77);

  // Cross-subsystem: audio checkpoint + save/restore preserve color fields.
  assert.equal(await cmd(player, [42, 1], ['color_bgm']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'color_bgm');
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'color_bgm');
  front().colorProps = {};
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(front().colorProps.addR, 10, 'add_r restored');
  assert.equal(front().colorProps.addG, 66, 'add_g restored');
  assert.equal(front().colorProps.addB, 77, 'add_b restored');
  assert.equal(front().intEvents.get('ch:86')?.target, 77, 'add_b event restored');
});

// --- dst/source clip edges and nested EXCALL dark event --------------------

test('dst_clip_right 107.0, EXCALL child source_clip_bottom 157.0 and dark 76.0, front grandchild source_clip_right 156.0 (cmd:38.2.-1.*.107.0 cmd:65.-1.*.1.2.-1.*.93.-1.*.157.0 cmd:65.-1.*.1.2.-1.*.93.-1.*.76.0 cmd:38.2.-1.*.93.-1.*.93.-1.*.156.0) with delay, save/restore and audio', async () => {
  const {player, calls} = makePlayer();
  const front = () => player.objects[0].get(5);

  // 107.0 dst_clip_right_eve.set writes clip[3] (right edge) only.
  front().clip = [1, 10, 20, 30, 40];
  assert.equal(await cmd(player, [38, 2, -1, 5, 107, 0], [77, 60000, 0, 0]), 0);
  assert.deepEqual(front().clip, [1, 10, 20, 77, 40]);
  assert.equal(prop(player, [38, 2, -1, 5, 21]), 77, 'clip right property sees 107 write');
  const clipEv = front().intEvents.get('dstClip:2');
  assert.deepEqual([clipEv.mode, clipEv.from, clipEv.target, clipEv.anchored], [0, 30, 77, true]);

  // EXCALL front parent/child for 157.0 and 76.0 alias paths.
  assert.equal(await cmd(player, [65, 4]), 0, 'EXCALL alloc');
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 38], ['ex_parent', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 93, -1, 2, 38], ['ex_child', 1, 0, 0, 0]), 0);
  const parent = () => player.systemObjects.get(5);
  const child = () => parent().children.get(2);

  child().sourceClipBounds = [1, 2, 3, 4];
  assert.equal(
    await cmd(player, [65, -1, 1, 1, 2, -1, 5, 93, -1, 2, 157, 0], [333, 60000, 10, 2]),
    0,
    'EXCALL 157.0 source_clip_bottom set',
  );
  assert.deepEqual(child().sourceClipBounds, [1, 2, 3, 333]);
  const sourceEv = child().intEvents.get('sourceClip:3');
  assert.deepEqual(
    [sourceEv.mode, sourceEv.from, sourceEv.target, sourceEv.anchored],
    [0, 4, 333, true],
  );
  const d0 = calls.delay.length;
  assert.equal(
    await cmd(player, [65, -1, 1, 1, 2, -1, 5, 93, -1, 2, 157, 4]),
    0,
    'EXCALL 157.4 wait',
  );
  assert.ok(calls.delay.length > d0, '157.4 wait delayed');
  assert.equal(calls.delay.at(-1)?.[1], false, '157.4 wait non-skippable');
  assert.equal(child().intEvents.has('sourceClip:3'), false, '157.4 clears one-shot');
  assert.deepEqual(child().sourceClipBounds, [1, 2, 3, 333], 'settled bound preserved');

  assert.equal(
    await cmd(player, [65, -1, 1, 1, 2, -1, 5, 93, -1, 2, 76, 0], [300, 1000, 0, 0]),
    0,
    'EXCALL child 76.0 dark_eve set',
  );
  assert.equal(child().colorProps.dark, 300);
  assert.equal(child().colorProps.bright, undefined);
  assert.equal(child().intEvents.get('ch:76').target, 300);
  assert.equal(parent().colorProps, undefined, 'parent color block untouched');

  // 156.0 front grandchild source_clip_right_eve.set writes bounds[2].
  assert.equal(await cmd(player, [38, 2, -1, 6, 38], ['f_parent', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 6, 93, -1, 2, 38], ['f_child', 1, 0, 0, 0]), 0);
  assert.equal(
    await cmd(player, [38, 2, -1, 6, 93, -1, 2, 93, -1, 3, 38], ['f_grand', 1, 0, 0, 0]),
    0,
  );
  const storyParent = () => player.objects[0].get(6);
  const grand = () => storyParent().children.get(2).children.get(3);
  grand().sourceClipBounds = [10, 20, 30, 40];
  assert.equal(
    await cmd(player, [38, 2, -1, 6, 93, -1, 2, 93, -1, 3, 156, 0], [99.9, 60000, 0, 0]),
    0,
  );
  assert.deepEqual(grand().sourceClipBounds, [10, 20, 99, 40]);
  assert.equal(prop(player, [38, 2, -1, 6, 93, -1, 2, 93, -1, 3, 152]), 99);
  const grandEv = grand().intEvents.get('sourceClip:2');
  assert.deepEqual(
    [grandEv.mode, grandEv.from, grandEv.target, grandEv.anchored],
    [0, 30, 99, true],
  );

  // Cross-subsystem: audio checkpoint + save/restore preserve story clips.
  assert.equal(await cmd(player, [42, 1], ['clipedge_bgm']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'clipedge_bgm');
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'clipedge_bgm');
  front().clip = [0, 0, 0, 0, 0];
  grand().sourceClipBounds = [0, 0, 0, 0];
  await player.restoreSave({...snap, waitsForInput: false});
  assert.deepEqual(front().clip, [1, 10, 20, 77, 40], 'story clip restored');
  assert.equal(front().intEvents.get('dstClip:2')?.target, 77, 'dst clip event restored');
  assert.deepEqual(grand().sourceClipBounds, [10, 20, 99, 40], 'grandchild clip restored');
  assert.equal(grand().intEvents.get('sourceClip:2')?.target, 99, 'source clip event restored');
});

// --- Wave 2 lane1 slice 4: pattern/all-eve channels and nested object trees --

test('pattern 90, all_eve 91 and nested child text/center/clip/type/color/width commands (cmd:38.2.-1.*.90.1 cmd:37.2.-1.*.90.1 cmd:65.1.2.-1.*.90.1 cmd:65.1.2.-1.*.90.3 cmd:38.2.-1.*.91.0 cmd:37.2.-1.*.91.0 cmd:38.2.-1.*.91.2 cmd:38.2.-1.*.68.2 cmd:38.2.-1.*.93.-1.*.104 cmd:65.1.2.-1.*.93.-1.*.104 cmd:49.-1.*.2.-1.*.93.-1.*.104 cmd:38.2.-1.*.93.-1.*.159 cmd:37.2.-1.*.93.-1.*.159 cmd:38.2.-1.*.93.-1.*.160 cmd:49.-1.*.2.-1.*.93.-1.*.160 cmd:37.2.-1.*.93.-1.*.160 cmd:38.2.-1.*.93.-1.*.161 cmd:49.-1.*.2.-1.*.93.-1.*.161 cmd:37.2.-1.*.93.-1.*.161 cmd:38.2.-1.*.93.-1.*.174 cmd:38.2.-1.*.93.-1.*.83.0 cmd:38.2.-1.*.93.-1.*.93.-1.*.24 cmd:65.-1.*.1.2.-1.*.93.-1.*.158) compose with display graphics, audio and save/restore', async () => {
  const {player, calls, display} = makePlayer();
  const front = (id) => player.objects[0].get(id);
  const back = (id) => player.objects[1].get(id);
  display.objectGraphic = async (name, pat = 0) => ({
    name,
    width: 300 + pat,
    height: 200 + pat,
    pattern: pat,
    centerX: 0,
    centerY: 0,
  });
  assert.equal(await cmd(player, [65, 4]), 0, 'EXCALL alloc');

  // 90.1 pattern loop across story front/back and EXCALL front aliases.
  const f5 = front(5);
  const b5 = back(5);
  f5.pattern = 10;
  assert.equal(await cmd(player, [38, 2, -1, 5, 90, 1], [11, 22, 500, 0, 0]), 0);
  let ev = f5.intEvents.get('ch:90');
  assert.deepEqual([ev.mode, ev.from, ev.target, ev.duration, ev.anchored], [1, 11, 22, 500, true]);
  assert.equal(f5.pattern, 10, '90.1 loop preserves base pattern');
  b5.pattern = 30;
  assert.equal(await cmd(player, [37, 2, -1, 5, 90, 1], [33, 44, 700, 0, 0]), 0);
  ev = b5.intEvents.get('ch:90');
  assert.deepEqual([ev.mode, ev.from, ev.target, ev.anchored], [1, 33, 44, undefined]);
  assert.equal(b5.pattern, 30, 'back 90.1 preserves base pattern');
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 38], ['ex_pattern', 1, 0, 0, 0]), 0);
  const ex5 = () => player.systemObjects.get(5);
  ex5().pattern = 55;
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 90, 1], [55, 66, 900, 0, 0]), 0);
  ev = ex5().intEvents.get('ch:90');
  assert.deepEqual([ev.mode, ev.from, ev.target, ev.anchored], [1, 55, 66, true]);
  assert.equal(ex5().pattern, 55, 'EXCALL 90.1 preserves base pattern');

  // 90.3 pattern loop end on EXCALL front clears only the event channel.
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 90, 3]), 0);
  assert.equal(ex5().intEvents.has('ch:90'), false, '90.3 end clears the pattern loop');
  assert.equal(ex5().pattern, 55, '90.3 preserves base pattern');

  // 91.2 check before 91.0 end on story front, then 91.0 across front/back.
  assert.equal(await cmd(player, [38, 2, -1, 5, 51, 0], [150, 60000, 5, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 5, 72, 0], [200, 60000, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 5, 91, 2]), 1, '91.2 observes active events');
  assert.equal(await cmd(player, [38, 2, -1, 5, 91, 0]), 0);
  assert.equal(f5.positionEvents, undefined, '91.0 clears position events');
  assert.equal(f5.opacity, undefined, '91.0 clears opacity animation');
  assert.equal(f5.intEvents.size, 0, '91.0 clears allevent channels');
  assert.equal(f5.x, 150, '91.0 preserves settled base x');
  assert.equal(await cmd(player, [38, 2, -1, 5, 91, 2]), 0, '91.2 idle after all_eve end');

  b5.scale = [1000, 1000];
  assert.equal(await cmd(player, [37, 2, -1, 5, 68, 0], [1500, 60000, 0, 0]), 0);
  assert.equal(await cmd(player, [37, 2, -1, 5, 72, 0], [222, 5000, 0, 0]), 0);
  assert.equal(await cmd(player, [37, 2, -1, 5, 91, 0]), 0);
  assert.equal(b5.scaleEvents, undefined, 'back 91.0 clears scale events');
  assert.equal(b5.opacity, undefined);
  assert.equal(b5.intEvents.size, 0);
  assert.deepEqual(b5.scale, [1000, 1500], 'back 91.0 preserves settled scale');

  // 68.2 scale_y_eve.turn on story front keeps base scale and stores mode 2.
  f5.scale = [1200, 1000];
  f5.scaleEvents = {
    x: {from: 1, started: 0, time: {duration: 10}},
    y: {from: 0, started: 0, time: {duration: 10}},
  };
  assert.equal(await cmd(player, [38, 2, -1, 5, 68, 2], [10, 250, 1000, 0, 0]), 0);
  assert.deepEqual(f5.scale, [1200, 1000], '68.2 turn preserves base scale');
  assert.equal(f5.scaleEvents.y, undefined, '68.2 turn drops y scale mirror');
  assert.equal(f5.scaleEvents.x.from, 1, '68.2 turn keeps x scale mirror');
  ev = f5.intEvents.get('ch:68');
  assert.deepEqual([ev.mode, ev.from, ev.target, ev.anchored], [2, 10, 250, true]);

  // Nested story front parent 20 -> child 21.
  assert.equal(await cmd(player, [38, 2, -1, 20, 38], ['parent20', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 20, 93, -1, 21, 38], ['child21', 1, 0, 0, 0]), 0);
  const child21 = () => front(20).children.get(21);

  // 104 nested text string params across story front/back and EXCALL front.
  assert.equal(await cmd(player, [38, 2, -1, 20, 93, -1, 21, 39], ['story_text', 1, 3, 4]), 0);
  assert.equal(
    await cmd(player, [38, 2, -1, 20, 93, -1, 21, 104], [22, 3, 4, 5, 111, 222, 7, 333]),
    0,
  );
  assert.deepEqual(
    [
      child21().text.size,
      child21().text.spaceX,
      child21().text.spaceY,
      child21().text.maxChars,
      child21().text.color,
      child21().text.shadowColor,
      child21().text.shadowMode,
      child21().text.outlineColor,
    ],
    [22, 3, 4, 5, 111, 222, 7, 333],
    'story front nested 104 stores all text params',
  );
  assert.equal(await cmd(player, [65, 1, 2, -1, 23, 38], ['ex_parent23', 1, 0, 0, 0]), 0);
  assert.equal(
    await cmd(player, [65, 1, 2, -1, 25, 38], ['ex_parent25_back', 1, 0, 0, 0]),
    0,
  );
  assert.equal(
    await cmd(player, [65, 1, 2, -1, 23, 93, -1, 24, 39], ['ex_text', 1, 0, 0]),
    0,
  );
  assert.equal(
    await cmd(player, [65, 1, 2, -1, 23, 93, -1, 24, 104], [24, 6, 7, 8, 444, 555, 9, 666]),
    0,
  );
  const exChild24 = () => player.systemObjects.get(23).children.get(24);
  assert.deepEqual(
    [
      exChild24().text.size,
      exChild24().text.spaceX,
      exChild24().text.spaceY,
      exChild24().text.maxChars,
      exChild24().text.color,
      exChild24().text.shadowColor,
      exChild24().text.shadowMode,
      exChild24().text.outlineColor,
    ],
    [24, 6, 7, 8, 444, 555, 9, 666],
    'EXCALL nested 104 stores all text params',
  );
  assert.equal(await cmd(player, [37, 2, -1, 25, 38], ['parent25', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [37, 2, -1, 25, 93, -1, 26, 39], ['back_text', 1, 0, 0]), 0);
  assert.equal(
    await cmd(player, [49, -1, 0, 2, -1, 25, 93, -1, 26, 104], [26, 7, 8, 9, 777, 888, 10, 999]),
    0,
  );
  const backChild26 = () => back(25).children.get(26);
  assert.deepEqual(
    [
      backChild26().text.size,
      backChild26().text.spaceX,
      backChild26().text.spaceY,
      backChild26().text.maxChars,
      backChild26().text.color,
      backChild26().text.shadowColor,
      backChild26().text.shadowMode,
      backChild26().text.outlineColor,
    ],
    [26, 7, 8, 9, 777, 888, 10, 999],
    '49 alias nested 104 stores all text params',
  );
  // Four-arg nested 104 defaults colors and shadowMode -1.
  assert.equal(await cmd(player, [38, 2, -1, 20, 93, -1, 21, 104], [12, 1, 2, 3]), 0);
  assert.equal(child21().text.size, 12);
  assert.equal(child21().text.shadowMode, -1);
  assert.equal(child21().text.maxChars, 3);

  // Nested story front child 21 -> grandchild 22 (created after text init).
  assert.equal(
    await cmd(player, [38, 2, -1, 20, 93, -1, 21, 93, -1, 22, 38], ['grand22', 1, 0, 0, 1]),
    0,
  );
  const grand22 = () => child21().children.get(22);
  assert.equal(
    await cmd(player, [38, 2, -1, 20, 93, -1, 21, 93, -1, 22, 24], [1]),
    301,
    'grandchild width 24 queries pattern frame',
  );

  // 158 nested center on EXCALL front child.
  assert.equal(
    await cmd(player, [65, -1, 1, 1, 2, -1, 23, 93, -1, 24, 158], [512, 300, 77]),
    0,
  );
  assert.deepEqual(exChild24().center, [512, 300]);
  assert.equal(exChild24().centerZ, 77);
  assert.equal(exChild24().centerRep, undefined);
  assert.equal(player.systemObjects.get(23).center, undefined);

  // 159 nested center_rep on story front/back children.
  assert.equal(await cmd(player, [38, 2, -1, 20, 93, -1, 21, 159], [700, 800, 900]), 0);
  assert.deepEqual(child21().centerRep, [700, 800]);
  assert.equal(child21().centerRepZ, 900);
  assert.equal(child21().center, undefined, '159 leaves center untouched');
  assert.equal(await cmd(player, [37, 2, -1, 25, 93, -1, 26, 159], [710, 810, 910]), 0);
  assert.deepEqual(backChild26().centerRep, [710, 810]);
  assert.equal(backChild26().centerRepZ, 910);

  // 160 nested set_clip on story front/back and the 49 alias.
  assert.equal(await cmd(player, [38, 2, -1, 20, 93, -1, 21, 160], [1, 11, 22, 33, 44]), 0);
  assert.deepEqual(child21().clip, [1, 11, 22, 33, 44]);
  assert.equal(await cmd(player, [37, 2, -1, 25, 93, -1, 26, 160], [1, 55, 66, 77, 88]), 0);
  assert.deepEqual(backChild26().clip, [1, 55, 66, 77, 88]);
  assert.equal(
    await cmd(player, [49, -1, 1, 2, -1, 20, 93, -1, 21, 160], [-2, 101, 102, 103, 104]),
    0,
  );
  assert.deepEqual(child21().clip, [1, 101, 102, 103, 104], '49 alias normalizes clip use');

  // 161 nested set_source_clip on story front/back and the 49 alias.
  assert.equal(await cmd(player, [38, 2, -1, 20, 93, -1, 21, 161], [1, 10, 20, 30, 40]), 0);
  assert.equal(child21().sourceClipEnabled, true);
  assert.deepEqual(child21().sourceClipBounds, [10, 20, 30, 40]);
  assert.equal(
    await cmd(player, [49, -1, 0, 2, -1, 25, 93, -1, 26, 161], [1, 12, 22, 32, 42]),
    0,
  );
  assert.equal(backChild26().sourceClipEnabled, true);
  assert.deepEqual(backChild26().sourceClipBounds, [12, 22, 32, 42]);
  assert.equal(await cmd(player, [37, 2, -1, 25, 93, -1, 26, 161], [0, 1, 2, 3, 4]), 0);
  assert.equal(backChild26().sourceClipEnabled, false);
  assert.deepEqual(backChild26().sourceClipBounds, [1, 2, 3, 4]);

  // 174 nested require_type on child 21 and a missing nested slot.
  assert.equal(await cmd(player, [38, 2, -1, 20, 93, -1, 21, 174]), 1);
  child21().type = 0;
  assert.equal(await cmd(player, [38, 2, -1, 20, 93, -1, 21, 174]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 20, 93, -1, 99, 174]), 0);
  assert.equal(front(20).children.has(99), false, 'missing nested 174 not materialized');
  child21().type = 3;

  // 83.0 nested color_rate_eve.set defaults event.from from the child's field.
  child21().colorProps = {colorRate: 44};
  assert.equal(await cmd(player, [38, 2, -1, 20, 93, -1, 21, 83, 0], [555, 6000, 0, 0]), 0);
  assert.equal(child21().colorProps.colorRate, 555);
  assert.equal(child21().colorProps.bright, undefined);
  ev = child21().intEvents.get('ch:83');
  assert.deepEqual([ev.mode, ev.from, ev.target, ev.anchored], [0, 44, 555, true]);

  // Cross-subsystem: audio checkpoint and save/restore preserve nested state.
  assert.equal(await cmd(player, [42, 1], ['w2s4_a']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'w2s4_a');
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'w2s4_a');
  child21().colorProps.colorRate = 0;
  child21().centerRep = [0, 0];
  grand22().frames[1] = {width: 1, height: 1};
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(child21().colorProps.colorRate, 555, 'nested colorRate restored');
  assert.deepEqual(child21().centerRep, [700, 800], 'nested centerRep restored');
  assert.equal(grand22().frames[1]?.width, 301, 'grandchild frame restored');
});

// --- Wave 2 lane1 slice 4: nested rep/event/frame-action/source-clip --------

test('nested child rep channels 112/113/140/141, frame_action_ch 115 and source_clip wait 157 across story and EXCALL aliases (cmd:38.2.-1.*.93.-1.*.112.-1.*.0 cmd:65.0.-1.*.2.-1.*.93.-1.*.112.-1.*.0 cmd:49.-1.*.2.-1.*.93.-1.*.112.-1.*.0 cmd:38.2.-1.*.93.-1.*.112.-1.*.4 cmd:65.0.-1.*.2.-1.*.93.-1.*.112.-1.*.4 cmd:65.-1.*.1.2.-1.*.93.-1.*.113.-1.*.0 cmd:38.2.-1.*.93.-1.*.113.-1.*.4 cmd:65.-1.*.1.2.-1.*.93.-1.*.113.-1.*.4 cmd:38.2.-1.*.93.-1.*.115.-1.*.1 cmd:37.2.-1.*.93.-1.*.115.-1.*.1 cmd:37.2.-1.*.93.-1.*.115.1 cmd:38.2.-1.*.93.-1.*.115.1 cmd:38.2.-1.*.93.-1.*.140.-1.*.0 cmd:37.2.-1.*.93.-1.*.140.-1.*.0 cmd:37.2.-1.*.93.-1.*.141.2 cmd:65.-1.*.1.2.-1.*.93.-1.*.157.4) with delay, VM frame actions, audio and save/restore', async () => {
  const {player, calls} = makePlayer();
  const front = (id) => player.objects[0].get(id);
  const back = (id) => player.objects[1].get(id);
  player.game.pack.commandNames.push('on_tick', 'back_tick');
  player.game.pack.commandScenes.push(0, 0, 0, 0);
  assert.equal(await cmd(player, [65, 4]), 0, 'EXCALL alloc');
  assert.equal(await cmd(player, [38, 2, -1, 40, 38], ['p40', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 40, 93, -1, 41, 38], ['c41', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [37, 2, -1, 50, 38], ['p50', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [37, 2, -1, 50, 93, -1, 51, 38], ['c51', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 60, 38], ['p60', 1, 0, 0, 0]), 0);
  assert.equal(
    await cmd(player, [65, 1, 2, -1, 60, 93, -1, 61, 38], ['c61', 1, 0, 0, 0]),
    0,
  );
  const fc41 = () => front(40).children.get(41);
  const bc51 = () => back(50).children.get(51);
  const exc61 = () => player.systemObjects.get(60).children.get(61);

  // 112.0 x_rep_eve set on nested child across 38/49/65.0 aliases.
  assert.equal(await cmd(player, [38, 2, -1, 40, 93, -1, 41, 112, -1, 0, 0], [75, 1000, 10, 2]), 0);
  let ev = fc41().offsetEvents.x.get(0);
  assert.deepEqual([ev.from, ev.time.duration, ev.time.delay, ev.anchored], [0, 1000, 10, true]);
  assert.equal(fc41().positionOffsets.x[0], 75, 'front nested 112.0 settles x offset');
  assert.equal(
    await cmd(player, [49, -1, 0, 2, -1, 50, 93, -1, 51, 112, -1, 0, 0], [66, 60000, 0, 0]),
    0,
  );
  ev = bc51().offsetEvents.x.get(0);
  assert.deepEqual([ev.from, ev.anchored], [0, undefined]);
  assert.equal(bc51().positionOffsets.x[0], 66, '49 alias nested 112.0 settles x offset');
  assert.equal(
    await cmd(
      player,
      [65, 0, -1, 1, 2, -1, 60, 93, -1, 61, 112, -1, 0, 0],
      [67, 60000, 0, 0],
    ),
    0,
  );
  ev = exc61().offsetEvents.x.get(0);
  assert.deepEqual([ev.anchored, ev.time.duration], [true, 60000]);
  assert.equal(exc61().positionOffsets.x[0], 67, 'EXCALL nested 112.0 settles x offset');

  // 112.4 wait on nested child clears events and delays non-skippably.
  const d0 = calls.delay.length;
  assert.equal(await cmd(player, [38, 2, -1, 40, 93, -1, 41, 112, -1, 0, 4]), 0);
  assert.ok(calls.delay.length > d0, 'nested front 112.4 delayed');
  assert.equal(calls.delay.at(-1)?.[1], false, '112.4 nested wait non-skippable');
  assert.equal(fc41().offsetEvents.x.has(0), false);
  assert.equal(fc41().positionOffsets.x[0], 75);
  const d1 = calls.delay.length;
  assert.equal(await cmd(player, [65, 0, -1, 1, 2, -1, 60, 93, -1, 61, 112, -1, 0, 4]), 0);
  assert.ok(calls.delay.length > d1, 'nested EXCALL 112.4 delayed');
  assert.equal(exc61().offsetEvents.x.has(0), false);
  assert.equal(exc61().positionOffsets.x[0], 67);

  // 113.0 y_rep_eve set on EXCALL front nested child targets y only.
  assert.equal(
    await cmd(player, [65, -1, 1, 1, 2, -1, 60, 93, -1, 61, 113, -1, 0, 0], [77, 60000, 0, 0]),
    0,
  );
  ev = exc61().offsetEvents.y.get(0);
  assert.deepEqual([ev.anchored, ev.time.duration], [true, 60000]);
  assert.equal(exc61().positionOffsets.y[0], 77, 'EXCALL nested 113.0 settles y offset');
  assert.equal(exc61().positionOffsets.x[0], 67, '113.0 leaves x offsets untouched');
  const d2 = calls.delay.length;
  assert.equal(
    await cmd(player, [65, -1, 1, 1, 2, -1, 60, 93, -1, 61, 113, -1, 0, 4]),
    0,
    'EXCALL nested 113.4 wait',
  );
  assert.ok(calls.delay.length > d2, 'EXCALL nested 113.4 delayed');
  assert.equal(exc61().offsetEvents.y.has(0), false);
  assert.equal(exc61().positionOffsets.y[0], 77);
  assert.equal(
    await cmd(player, [38, 2, -1, 40, 93, -1, 41, 113, -1, 0, 0], [78, 60000, 0, 0]),
    0,
  );
  const d3 = calls.delay.length;
  assert.equal(await cmd(player, [38, 2, -1, 40, 93, -1, 41, 113, -1, 0, 4]), 0);
  assert.ok(calls.delay.length > d3, 'story nested 113.4 delayed');
  assert.equal(fc41().offsetEvents.y.has(0), false);
  assert.equal(fc41().positionOffsets.y[0], 78);

  // 115.1 + 115.-1.*.1 frame_action_ch on nested front child (grow/shrink/start).
  assert.equal(await cmd(player, [38, 2, -1, 40, 93, -1, 41, 115, 1], [2]), 0);
  assert.equal(fc41().frameActionChannelCount, 2);
  assert.equal(
    await cmd(player, [38, 2, -1, 40, 93, -1, 41, 115, -1, 0, 1], [500, 'on_tick', 'extra']),
    0,
  );
  const faKey = '38.2.-1.40.93.-1.41.115.-1.0';
  const fa = player.frameActions.get(faKey);
  assert.ok(fa, 'nested front frame action registered');
  assert.equal(fa.command, 'on_tick');
  assert.equal(fa.endTime, 500);
  assert.deepEqual(fa.args, ['extra']);
  assert.equal(fa.realTime, false);
  player.frameActions.set('38.2.-1.40.93.-1.41.115.-1.1', {
    path: [38, 2, -1, 40, 93, -1, 41, 115, -1, 1],
  });
  player.frameActionCounters.set('38.2.-1.40.93.-1.41.115.-1.1', {});
  assert.equal(await cmd(player, [38, 2, -1, 40, 93, -1, 41, 115, 1], [1]), 0);
  assert.equal(fc41().frameActionChannelCount, 1);
  assert.equal(
    player.frameActions.has('38.2.-1.40.93.-1.41.115.-1.1'),
    false,
    '115.1 prunes channel == size',
  );
  assert.equal(
    player.frameActionCounters.has('38.2.-1.40.93.-1.41.115.-1.1'),
    false,
    '115.1 prunes counters at channel == size',
  );
  assert.equal(player.frameActions.has(faKey), true, 'in-range frame action survives shrink');

  // 115.1 + 115.-1.*.1 frame_action_ch on nested story back child.
  assert.equal(await cmd(player, [37, 2, -1, 50, 93, -1, 51, 115, 1], [3]), 0);
  assert.equal(bc51().frameActionChannelCount, 3);
  assert.equal(
    await cmd(player, [37, 2, -1, 50, 93, -1, 51, 115, -1, 2, 1], [700, 'back_tick', 9]),
    0,
  );
  const bfa = player.frameActions.get('37.2.-1.50.93.-1.51.115.-1.2');
  assert.ok(bfa, 'nested back frame action registered');
  assert.equal(bfa.command, 'back_tick');
  assert.equal(bfa.endTime, 700);
  assert.deepEqual(bfa.args, [9]);
  assert.equal(bfa.realTime, false);

  // 140.0 tr_rep_eve set on nested story front/back children; 141.2 shrink prune.
  assert.equal(
    await cmd(player, [38, 2, -1, 40, 93, -1, 41, 140, -1, 0, 0], [77, 5000, 0, 0]),
    0,
  );
  assert.deepEqual(fc41().trOffsets, [77]);
  ev = fc41().intEvents.get('tr_rep:0');
  assert.deepEqual([ev.mode, ev.from, ev.target, ev.anchored], [0, 255, 77, true]);
  assert.equal(
    await cmd(player, [37, 2, -1, 50, 93, -1, 51, 140, -1, 1, 0], [88, 5000, 0, 0]),
    0,
  );
  assert.deepEqual(bc51().trOffsets, [255, 88]);
  ev = bc51().intEvents.get('tr_rep:1');
  assert.deepEqual([ev.mode, ev.from, ev.target, ev.anchored], [0, 255, 88, undefined]);
  assert.equal(await cmd(player, [37, 2, -1, 50, 93, -1, 51, 141, 2], [1]), 0);
  assert.deepEqual(bc51().trOffsets, [255]);
  assert.equal(bc51().intEvents.has('tr_rep:1'), false, '141.2 prunes slot == size');

  // 157.4 source_clip_bottom wait on nested EXCALL front child.
  assert.equal(
    await cmd(player, [65, -1, 1, 1, 2, -1, 60, 93, -1, 61, 157, 0], [333, 60000, 10, 2]),
    0,
  );
  assert.deepEqual(exc61().sourceClipBounds, [0, 0, 0, 333]);
  ev = exc61().intEvents.get('sourceClip:3');
  assert.deepEqual([ev.mode, ev.from, ev.target, ev.anchored], [0, 0, 333, true]);
  const d4 = calls.delay.length;
  assert.equal(
    await cmd(player, [65, -1, 1, 1, 2, -1, 60, 93, -1, 61, 157, 4]),
    0,
    'EXCALL nested 157.4 wait',
  );
  assert.ok(calls.delay.length > d4, '157.4 nested wait delayed');
  assert.equal(exc61().intEvents.has('sourceClip:3'), false, '157.4 clears source clip event');
  assert.deepEqual(exc61().sourceClipBounds, [0, 0, 0, 333], '157.4 preserves settled bound');

  // Cross-subsystem: audio checkpoint and save/restore preserve nested state.
  assert.equal(await cmd(player, [42, 1], ['w2s4_b']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'w2s4_b');
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'w2s4_b');
  fc41().trOffsets[0] = 0;
  bc51().positionOffsets.x[0] = 0;
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(fc41().trOffsets[0], 77, 'nested tr_rep restored');
  assert.equal(bc51().positionOffsets.x[0], 66, 'nested rep offset restored');
  assert.deepEqual(bc51().trOffsets, [255], 'shrunk nested tr_rep restored');
});

// --- Wave 2 lane1 slice 4: nested media, weather, number, GAN, cut count -----

test('nested child movie 120/126, weather 129/130/131, number 132/133/134, GAN 16777216 and cut count 169 across story and EXCALL aliases (cmd:38.2.-1.*.93.-1.*.120 cmd:37.2.-1.*.93.-1.*.120 cmd:38.2.-1.*.93.-1.*.126 cmd:37.2.-1.*.93.-1.*.126 cmd:38.2.-1.*.93.-1.*.129 cmd:37.2.-1.*.93.-1.*.129 cmd:37.2.-1.*.93.-1.*.130 cmd:38.2.-1.*.93.-1.*.130 cmd:37.2.-1.*.93.-1.*.131 cmd:38.2.-1.*.93.-1.*.131 cmd:38.2.-1.*.93.-1.*.132 cmd:37.2.-1.*.93.-1.*.132 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.132 cmd:38.2.-1.*.93.-1.*.133 cmd:37.2.-1.*.93.-1.*.133 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.133 cmd:38.2.-1.*.93.-1.*.134 cmd:37.2.-1.*.93.-1.*.134 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.134 cmd:38.2.-1.*.93.-1.*.16777216 cmd:65.-1.*.1.2.-1.*.93.-1.*.16777216 cmd:65.-1.*.2.2.-1.*.93.-1.*.16777216 cmd:65.-1.*.1.2.-1.*.93.-1.*.169 cmd:65.-1.*.2.2.-1.*.93.-1.*.169) with display playback/graphics, audio and save/restore', async () => {
  const {player, calls, display} = makePlayer();
  const front = (id) => player.objects[0].get(id);
  const back = (id) => player.objects[1].get(id);
  const exFront = (id) => player.systemObjects.get(id);
  const exBack = (id) => player.systemBackObjects.get(id);
  assert.equal(await cmd(player, [65, 4]), 0, 'EXCALL alloc');
  assert.equal(await cmd(player, [38, 2, -1, 70, 38], ['p70', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [37, 2, -1, 73, 38], ['p73', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 80, 38], ['p80', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [65, 2, 2, -1, 83, 38], ['p83', 1, 0, 0, 0]), 0);
  assert.equal(
    await cmd(player, [65, 1, 2, -1, 80, 93, -1, 81, 38], ['ex_front_cut', 1, 0, 0, 0]),
    0,
  );
  assert.equal(
    await cmd(player, [65, 2, 2, -1, 83, 93, -1, 84, 38], ['ex_back_cut', 1, 0, 0, 0]),
    0,
  );

  // 120 nested movie create on story front/back children.
  assert.equal(await cmd(player, [38, 2, -1, 70, 93, -1, 71, 120], ['front_child.omv', 1, 30, 40]), 0);
  const fMovieObj = front(70).children.get(71);
  const fMovie = calls.openMovies.at(-1);
  assert.equal(fMovie.name, 'front_child.omv');
  assert.equal(fMovie.loop, false);
  assert.equal(fMovie.playing, true, 'nested 120 starts playback');
  assert.equal(fMovieObj.type, 9);
  assert.deepEqual(fMovieObj.movieMeta, {
    loop: false,
    autoFree: true,
    readyOnly: false,
    realTime: true,
  });
  assert.deepEqual([fMovieObj.x, fMovieObj.y, fMovieObj.visible], [30, 40, true]);
  assert.equal(await cmd(player, [37, 2, -1, 73, 93, -1, 74, 120], ['back_child.omv', 1, 11, 22]), 0);
  const bMovieObj = back(73).children.get(74);
  const bMovie = calls.openMovies.at(-1);
  assert.equal(bMovie.name, 'back_child.omv');
  assert.equal(bMovie.loop, false);
  assert.equal(bMovie.playing, true);
  assert.equal(bMovieObj.type, 9);
  assert.deepEqual([bMovieObj.x, bMovieObj.y, bMovieObj.visible], [11, 22, true]);

  // 126 nested movie resume on story front/back children.
  fMovie.pause();
  assert.equal(fMovie.playing, false);
  assert.equal(await cmd(player, [38, 2, -1, 70, 93, -1, 71, 126]), 0);
  assert.equal(fMovie.playing, true, 'nested front 126 resumes');
  assert.deepEqual(fMovie.calls.at(-1), ['play']);
  bMovie.pause();
  assert.equal(bMovie.playing, false);
  assert.equal(await cmd(player, [37, 2, -1, 73, 93, -1, 74, 126]), 0);
  assert.equal(bMovie.playing, true, 'nested back 126 resumes');
  assert.deepEqual(bMovie.calls.at(-1), ['play']);

  // 129 nested weather create on story front/back children.
  assert.equal(await cmd(player, [38, 2, -1, 70, 93, -1, 72, 129], ['front_rain', 1, 10, 20]), 0);
  const fW = front(70).children.get(72);
  assert.equal(fW.type, 4);
  assert.equal(fW.name, 'front_rain');
  assert.deepEqual([fW.x, fW.y, fW.visible], [10, 20, true]);
  assert.equal(fW.weather.mode, 0);
  assert.deepEqual(fW.weather.params, {});
  assert.ok(Number.isFinite(fW.weather.started));
  assert.equal(await cmd(player, [37, 2, -1, 73, 93, -1, 75, 129], ['back_snow', 0, 30, 40]), 0);
  const bW = back(73).children.get(75);
  assert.equal(bW.type, 4);
  assert.equal(bW.name, 'back_snow');
  assert.equal(bW.visible, false);
  assert.equal(bW.weather.mode, 0);
  assert.ok(Number.isFinite(bW.weather.started));

  // 130/131 weather parameter modes and named-id bounds on nested children.
  assert.equal(
    await cmd(player, [38, 2, -1, 70, 93, -1, 72, 130], [111, 222, 333, 444], [0, 5, 14, 15]),
    0,
  );
  assert.equal(fW.weather.mode, 1, '130 sets mode 1');
  assert.deepEqual(fW.weather.params, {0: 111, 5: 222, 14: 333}, '130 rejects named id 15');
  assert.equal(await cmd(player, [37, 2, -1, 73, 93, -1, 75, 130], [55, 66], [3, 14]), 0);
  assert.equal(bW.weather.mode, 1);
  assert.deepEqual(bW.weather.params, {3: 55, 14: 66});
  assert.equal(
    await cmd(player, [38, 2, -1, 70, 93, -1, 72, 131], [77, 88, 99, 101], [2, 6, 17, 20]),
    0,
  );
  assert.equal(fW.weather.mode, 2, '131 sets mode 2');
  assert.deepEqual(fW.weather.params, {2: 77, 17: 99}, '131 ignores named id 6 and 20');
  assert.equal(await cmd(player, [37, 2, -1, 73, 93, -1, 75, 131], [44, 55, 66], [4, 6, 19]), 0);
  assert.equal(bW.weather.mode, 2);
  assert.deepEqual(bW.weather.params, {4: 44, 19: 66});

  // 132/133/134 nested number creation/value/params across 38/37/65 aliases.
  assert.equal(await cmd(player, [38, 2, -1, 70, 93, -1, 76, 132], ['num_front', 1, 45, 99]), 0);
  const fN = front(70).children.get(76);
  assert.equal(fN.type, 5);
  assert.equal(fN.name, 'num_front');
  assert.equal(fN.number.value, 0);
  assert.equal(fN.frames.length, 1);
  assert.equal(calls.numberGraphics.at(-1), 'num_front');
  assert.equal(await cmd(player, [37, 2, -1, 73, 93, -1, 77, 132], ['num_back', 1, 11, 22]), 0);
  const bN = back(73).children.get(77);
  assert.equal(bN.type, 5);
  assert.equal(bN.number.value, 0);
  assert.equal(
    await cmd(player, [65, -1, 1, 0, -1, 1, 2, -1, 80, 93, -1, 82, 132], ['num_ex', 1, 33, 44]),
    0,
  );
  const exN = exFront(80).children.get(82);
  assert.equal(exN.type, 5);
  assert.equal(exN.name, 'num_ex');
  assert.equal(exN.number.value, 0);
  assert.equal(await cmd(player, [38, 2, -1, 70, 93, -1, 76, 133], [42]), 0);
  assert.equal(fN.number.value, 42);
  assert.equal(await cmd(player, [37, 2, -1, 73, 93, -1, 77, 133], [43]), 0);
  assert.equal(bN.number.value, 43);
  assert.equal(await cmd(player, [65, -1, 1, 0, -1, 1, 2, -1, 80, 93, -1, 82, 133], [44]), 0);
  assert.equal(exN.number.value, 44);
  const numCallsBefore134 = calls.numberGraphics.length;
  assert.equal(await cmd(player, [38, 2, -1, 70, 93, -1, 76, 134], [5, 1, 1, 0, 2, 3]), 0);
  assert.deepEqual(
    [
      fN.number.ketaMax,
      fN.number.dispZero,
      fN.number.dispSign,
      fN.number.tumeruSign,
      fN.number.spaceMod,
      fN.number.space,
    ],
    [5, 1, 1, 0, 2, 3],
  );
  assert.equal(calls.numberGraphics.length, numCallsBefore134 + 1, '134 rebuilds once');
  assert.equal(await cmd(player, [38, 2, -1, 70, 93, -1, 76, 134], [5, 1, 1, 0, 2, 3]), 0);
  assert.equal(calls.numberGraphics.length, numCallsBefore134 + 1, 'same 134 spec no rebuild');
  assert.equal(await cmd(player, [37, 2, -1, 73, 93, -1, 77, 134], [6, 0, 1, 1, 0, 4]), 0);
  assert.deepEqual(
    [
      bN.number.ketaMax,
      bN.number.dispZero,
      bN.number.dispSign,
      bN.number.tumeruSign,
      bN.number.spaceMod,
      bN.number.space,
    ],
    [6, 0, 1, 1, 0, 4],
  );
  assert.equal(
    await cmd(player, [65, -1, 1, 0, -1, 1, 2, -1, 80, 93, -1, 82, 134], [7, 1, 0, 0, 1, 5]),
    0,
  );
  assert.deepEqual(
    [
      exN.number.ketaMax,
      exN.number.dispZero,
      exN.number.dispSign,
      exN.number.tumeruSign,
      exN.number.spaceMod,
      exN.number.space,
    ],
    [7, 1, 0, 0, 1, 5],
  );

  // 16777216 nested load_gan across story front, EXCALL front and EXCALL back.
  assert.equal(
    await cmd(player, [38, 2, -1, 70, 93, -1, 78, 16777216], ['story_child.gan']),
    0,
  );
  assert.equal(front(70).children.get(78).gan.file, 'story_child.gan');
  assert.equal(
    await cmd(
      player,
      [65, -1, 1, 1, 2, -1, 80, 93, -1, 81, 16777216],
      ['ex_front.gan'],
    ),
    0,
  );
  assert.equal(exFront(80).children.get(81).gan.file, 'ex_front.gan');
  assert.equal(
    await cmd(player, [65, -1, 1, 2, 2, -1, 83, 93, -1, 84, 16777216], ['ex_back.gan']),
    0,
  );
  assert.equal(exBack(83).children.get(84).gan.file, 'ex_back.gan');

  // 169 nested cut count on EXCALL front/back children for type 2 and type 5.
  const cutCounts = new Map([
    ['ex_front_cut', 13],
    ['ex_back_cut', 17],
  ]);
  display.graphicCutCount = (name) => cutCounts.get(name) ?? 0;
  assert.equal(
    await cmd(player, [65, -1, 1, 1, 2, -1, 80, 93, -1, 81, 169]),
    13,
    'EXCALL front nested 169 type 2',
  );
  exFront(80).children.get(81).type = 5;
  cutCounts.set('ex_front_cut', 14);
  assert.equal(
    await cmd(player, [65, -1, 1, 1, 2, -1, 80, 93, -1, 81, 169]),
    14,
    'EXCALL front nested 169 type 5',
  );
  assert.equal(
    await cmd(player, [65, -1, 1, 2, 2, -1, 83, 93, -1, 84, 169]),
    17,
    'EXCALL back nested 169 type 2',
  );
  exBack(83).children.get(84).type = 5;
  cutCounts.set('ex_back_cut', 18);
  assert.equal(
    await cmd(player, [65, -1, 1, 2, 2, -1, 83, 93, -1, 84, 169]),
    18,
    'EXCALL back nested 169 type 5',
  );

  // Cross-subsystem: audio checkpoint and save/restore preserve nested media state.
  assert.equal(await cmd(player, [42, 1], ['w2s4_c']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'w2s4_c');
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'w2s4_c');
  fN.number.value = 0;
  fN.number.ketaMax = 0;
  fW.weather.mode = 0;
  fW.weather.params = {};
  front(70).children.get(71).movieMeta.loop = true;
  await player.restoreSave({...snap, waitsForInput: false});
  const restoredNum = front(70).children.get(76);
  const restoredWeather = front(70).children.get(72);
  assert.equal(restoredNum.number.value, 42, 'nested number value restored');
  assert.equal(restoredNum.number.ketaMax, 5, 'nested number params restored');
  assert.equal(restoredWeather.weather.mode, 2, 'nested weather mode restored');
  assert.deepEqual(
    restoredWeather.weather.params,
    {2: 77, 17: 99},
    'nested weather params restored',
  );
  assert.equal(front(70).children.get(71).movieMeta.loop, false, 'nested movie meta restored');
  assert.equal(front(70).children.get(78).gan.file, 'story_child.gan', 'nested gan restored');
});

// --- Wave 2 lane 1 slice 5: canonical obj-cmd family sweep ------------------

test('w2l1s5 create/free/query/button families across story and EXCALL child aliases (cmd:65.1.2.-1.*.93.-1.*.24 cmd:38.2.-1.*.93.-1.*.24 cmd:37.2.-1.*.93.-1.*.24 cmd:38.2.-1.*.93.-1.*.25 cmd:37.2.-1.*.93.-1.*.25 cmd:65.-1.*.1.2.-1.*.93.-1.*.25 cmd:38.2.-1.*.93.-1.*.26 cmd:37.2.-1.*.93.-1.*.26 cmd:65.-1.*.1.2.-1.*.93.-1.*.35 cmd:37.2.-1.*.93.-1.*.35 cmd:49.-1.*.2.-1.*.93.-1.*.35 cmd:65.1.2.-1.*.93.-1.*.35 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.35 cmd:38.2.-1.*.93.-1.*.36 cmd:65.1.2.-1.*.93.-1.*.36 cmd:65.1.2.-1.*.93.-1.*.38 cmd:38.2.-1.*.93.-1.*.38 cmd:37.2.-1.*.93.-1.*.38 cmd:65.-1.*.1.2.-1.*.93.-1.*.38 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.38 cmd:65.-1.*.2.2.-1.*.93.-1.*.38 cmd:49.-1.*.2.-1.*.93.-1.*.39 cmd:38.2.-1.*.93.-1.*.40 cmd:65.-1.*.1.2.-1.*.93.-1.*.40 cmd:65.0.-1.*.2.-1.*.93.-1.*.40 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.40 cmd:38.2.-1.*.93.-1.*.41 cmd:37.2.-1.*.93.-1.*.41 cmd:65.2.2.-1.*.93.-1.*.42 cmd:65.0.-1.*.2.-1.*.93.-1.*.42 cmd:65.-1.*.1.2.-1.*.93.-1.*.42 cmd:37.2.-1.*.93.-1.*.42 cmd:38.2.-1.*.93.-1.*.61 cmd:38.2.-1.*.93.-1.*.62 cmd:37.2.-1.*.93.-1.*.62) with display geometry, audio and save/restore', async () => {
  const {player, calls, display} = makePlayer();
  const front = (id) => player.objects[0].get(id);
  const back = (id) => player.objects[1].get(id);
  const exFront = (id) => player.systemObjects.get(id);
  const exBack = (id) => player.systemBackObjects.get(id);
  const f = (id) => front(10).children.get(id);
  const b = (id) => back(20).children.get(id);
  const ef = (id) => exFront(30).children.get(id);
  const eb = (id) => exBack(40).children.get(id);
  const graphics = [];
  display.objectGraphic = async (name, pat = 0) => {
    graphics.push([name, pat]);
    return {name, width: 300 + pat, height: 200 + pat, pattern: pat, centerX: 0, centerY: 0};
  };
  const rects = [];
  const originalRect = display.rectangle.bind(display);
  display.rectangle = (width, height, r, g, b, a, x, y) => {
    rects.push([width, height, r, g, b, a, x, y]);
    return originalRect(width, height, r, g, b, a, x, y);
  };
  assert.equal(await cmd(player, [65, 4]), 0);

  // Parents and child trees on all four stage pages.
  assert.equal(await cmd(player, [38, 2, -1, 10, 38], ['parent_f', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [37, 2, -1, 20, 38], ['parent_b', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 30, 38], ['parent_exf', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [65, 2, 2, -1, 40, 38], ['parent_exb', 1, 0, 0, 0]), 0);
  const frontChildren = [11, 12, 13, 14, 15, 16, 17, 18, 19, 27, 28, 29, 48];
  for (const id of frontChildren) {
    assert.equal(
      await cmd(player, [38, 2, -1, 10, 93, -1, id, 38], [`child_f_${id}`, 1, 1, 2, 2]),
      0,
    );
  }
  const backChildren = [21, 22, 23, 24, 25, 26, 29, 46];
  for (const id of backChildren) {
    assert.equal(
      await cmd(player, [37, 2, -1, 20, 93, -1, id, 38], [`child_b_${id}`, 1, 3, 4, 2]),
      0,
    );
  }
  const exFrontChildren = [31, 32, 33, 34, 35, 36, 37, 38, 39];
  for (const id of exFrontChildren) {
    assert.equal(
      await cmd(player, [65, 1, 2, -1, 30, 93, -1, id, 38], [`child_ef_${id}`, 1, 5, 6, 2]),
      0,
    );
  }
  const exBackChildren = [42, 43, 44];
  for (const id of exBackChildren) {
    assert.equal(
      await cmd(player, [65, 2, 2, -1, 40, 93, -1, id, 38], [`child_eb_${id}`, 1, 7, 8, 2]),
      0,
    );
  }

  // 24 width aliases on nested children.
  for (const [path, obj, name] of [
    [
      [65, 1, 2, -1, 30, 93, -1, 31, 24],
      () => ef(31),
      'child_ef_31',
    ],
    [
      [38, 2, -1, 10, 93, -1, 11, 24],
      () => f(11),
      'child_f_11',
    ],
    [
      [37, 2, -1, 20, 93, -1, 21, 24],
      () => b(21),
      'child_b_21',
    ],
  ]) {
    assert.equal(await cmd(player, path), 300, `24 width ${path.join('.')}`);
    assert.equal(obj().name, name);
  }
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 24], [1]), 301, '24 pattern 1');
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 24], [1, 9]), 0, '24 overload 0');
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 24], [-1]), 0, '24 negative pattern');

  // 25 height aliases on nested children, plus rect type gate.
  for (const [path, get] of [
    [
      [38, 2, -1, 10, 93, -1, 11, 25],
      () => f(11),
    ],
    [
      [37, 2, -1, 20, 93, -1, 21, 25],
      () => b(21),
    ],
    [
      [65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 25],
      () => ef(31),
    ],
  ]) {
    assert.equal(await cmd(player, path), 200, `25 height ${path.join('.')}`);
    assert.equal(get().frames[2].height, 202);
  }
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 13, 40], [0, 0, 10, 20, 1, 2, 3, 4]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 13, 25]), 0, '25 rect type-1 -> 0');
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 13, 24]), 0, '24 rect type-1 -> 0');

  // 26 button call aliases on nested children, including empty clearing.
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 14, 26], ['go_front']), 0);
  assert.deepEqual(f(14).buttonCall, {scene: 'main', command: 'go_front'});
  assert.equal(await cmd(player, [37, 2, -1, 20, 93, -1, 22, 26], ['go_back']), 0);
  assert.deepEqual(b(22).buttonCall, {scene: 'main', command: 'go_back'});
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 14, 26], ['']), 0);
  assert.equal(f(14).buttonCall, undefined, '26 empty clears');

  // 36 free-resource aliases on nested story front / EXCALL front children.
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 16, 48], [55.9, 66.9, 77.9]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 16, 93, -1, 3, 38], ['keep_child', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 16, 36]), 0);
  assert.equal(f(16).type, 0, '36 clears type on story front child');
  assert.equal(f(16).name, '', '36 clears name');
  assert.deepEqual(f(16).frames, [], '36 clears frames');
  assert.deepEqual([f(16).x, f(16).y, f(16).z], [55, 66, 77], '36 keeps transform');
  assert.equal(f(16).children?.get(3)?.name, 'keep_child', '36 keeps children');
  assert.equal(await cmd(player, [65, 1, 2, -1, 30, 93, -1, 34, 36]), 0);
  assert.equal(ef(34).type, 0, '36 clears type on EXCALL front child');
  assert.equal(ef(34).name, '');
  assert.deepEqual(ef(34).frames, []);

  // 38 create aliases on nested children across all four page spellings.
  const createAliases = [
    [[65, 1, 2, -1, 30, 93, -1, 35, 38], () => ef(35)],
    [[38, 2, -1, 10, 93, -1, 17, 38], () => f(17)],
    [[37, 2, -1, 20, 93, -1, 25, 38], () => b(25)],
    [[65, -1, 1, 1, 2, -1, 30, 93, -1, 36, 38], () => ef(36)],
    [[65, -1, 0, 0, -1, 1, 2, -1, 10, 93, -1, 18, 38], () => f(18)],
    [[65, -1, 1, 2, 2, -1, 40, 93, -1, 42, 38], () => eb(42)],
  ];
  for (let i = 0; i < createAliases.length; i++) {
    const [path, get] = createAliases[i];
    assert.equal(await cmd(player, path, [`created_${i}`, 1, 7, 8, 2]), 0);
    const created = get();
    assert.equal(created.type, 2, `38 type ${path.join('.')}`);
    assert.equal(created.name, `created_${i}`);
    assert.deepEqual([created.x, created.y, created.visible, created.pattern], [7, 8, true, 2]);
    assert.equal(created.frames[2]?.width, 302);
    assert.deepEqual(graphics.at(-1), [`created_${i}`, 2]);
  }

  // 39 create-text alias with EXCALL/root story spellings.
  assert.equal(await cmd(player, [49, -1, 0, 2, -1, 20, 93, -1, 26, 39], ['hello_text', 1, 30, 40]), 0);
  assert.equal(b(26).type, 3);
  assert.equal(b(26).name, '');
  assert.equal(b(26).text.value, 'hello_text');
  assert.equal(b(26).text.size, 12);
  assert.deepEqual([b(26).text.spaceX, b(26).text.spaceY, b(26).text.maxChars], [0, 0, 0]);
  assert.equal(b(26).text.shadowMode, -1);
  assert.deepEqual([b(26).x, b(26).y, b(26).visible], [30, 40, true]);
  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 10, 93, -1, 19, 39], ['front_text', 0, 7, 8]), 0);
  assert.equal(f(19).text.value, 'front_text');
  assert.equal(f(19).visible, false);

  // 40 create-rect aliases with byte-wrap colors and clipped geometry.
  const rectAliases = [
    [[38, 2, -1, 10, 93, -1, 27, 40], () => f(27)],
    [[65, -1, 1, 1, 2, -1, 30, 93, -1, 37, 40], () => ef(37)],
    [[65, 0, -1, 1, 2, -1, 30, 93, -1, 38, 40], () => ef(38)],
    [[65, -1, 0, 0, -1, 1, 2, -1, 10, 93, -1, 28, 40], () => f(28)],
  ];
  for (const [path, get] of rectAliases) {
    assert.equal(
      await cmd(player, path, [0, 0, 10, 20, 1, 300, 5, 259, 1, 30, 40]),
      0,
    );
    const rect = get();
    assert.equal(rect.type, 1, `40 type ${path.join('.')}`);
    assert.deepEqual(rect.rect, {left: 0, top: 0, right: 10, bottom: 20, r: 1, g: 44, b: 5, a: 3});
    assert.deepEqual([rect.x, rect.y, rect.visible], [30, 40, true]);
    assert.deepEqual(rects.at(-1), [10, 20, 1, 44, 5, 3, 0, 0]);
  }

  // 41 copy aliases deep-copy story children and drop self-copies.
  assert.equal(await cmd(player, [37, 2, -1, 20, 93, -1, 21, 48], [21.9, 22.9]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 29, 41], [[37, 2, -1, 20, 93, -1, 21]]), 0);
  const copiedFront = f(29);
  assert.notEqual(copiedFront, b(21));
  assert.equal(copiedFront.name, 'child_b_21');
  assert.deepEqual([copiedFront.x, copiedFront.y], [21, 22]);
  assert.equal(copiedFront.frames[2]?.width, 302);
  b(21).name = 'mutated_source';
  b(21).x = 999;
  assert.equal(copiedFront.name, 'child_b_21', '41 copy independent');
  assert.equal(copiedFront.x, 21, '41 copy independent position');
  assert.equal(await cmd(player, [37, 2, -1, 20, 93, -1, 29, 41], [[38, 2, -1, 10, 93, -1, 11]]), 0);
  assert.equal(b(29).name, 'child_f_11');
  assert.notEqual(b(29), f(11));
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 29, 41], [[38, 2, -1, 10, 93, -1, 29]]), 0);
  assert.equal(front(10).children.has(29), false, '41 self-copy dropped target');

  // 42 set-button aliases on children with EXCALL offset and story back.
  for (const [path, get, group] of [
    [
      [65, 2, 2, -1, 40, 93, -1, 43, 42],
      () => eb(43),
      100009,
    ],
    [
      [65, 0, -1, 0, 2, -1, 40, 93, -1, 44, 42],
      () => eb(44),
      100009,
    ],
    [
      [65, -1, 1, 1, 2, -1, 30, 93, -1, 39, 42],
      () => ef(39),
      100009,
    ],
    [
      [37, 2, -1, 20, 93, -1, 46, 42],
      () => b(46),
      9,
    ],
  ]) {
    assert.equal(await cmd(player, path, [7, 9, 2, 1]), 0);
    assert.deepEqual(
      get().button,
      {id: 7, group, groupNo: 9, actionNo: 2, seNo: 1},
      `42 button ${path.join('.')}`,
    );
  }

  // 61 reset-button alias clears the complete child button record.
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 48, 42], [5, 6, 2, 3]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 48, 26], ['call48']), 0);
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 48, 175], [9]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 48, 98], [1]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 48, 97]), 0);
  assert.equal(f(48).disabled, true);
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 48, 61]), 0);
  assert.equal(f(48).button, undefined, '61 clears button');
  assert.equal(f(48).buttonCall, undefined, '61 clears button call');
  assert.equal(f(48).pushKeep, undefined, '61 clears push keep');
  assert.equal(f(48).alphaTest, undefined, '61 clears alpha test');
  assert.equal(f(48).buttonState, undefined, '61 clears button state');
  assert.equal(f(48).disabled, undefined, '61 clears disabled');

  // 62 get-file-name aliases read nested names and missing parents safely.
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 62]), 'child_f_11');
  assert.equal(await cmd(player, [37, 2, -1, 20, 93, -1, 21, 62]), 'mutated_source');
  assert.equal(await cmd(player, [38, 2, -1, 99, 93, -1, 5, 62]), '', '62 missing parent -> empty');

  // 35 init/free aliases drop only the addressed children and clear their frame actions.
  const freeAliases = [
    {path: [65, -1, 1, 1, 2, -1, 30, 93, -1, 32, 35], parent: () => exFront(30), child: 32},
    {path: [37, 2, -1, 20, 93, -1, 23, 35], parent: () => back(20), child: 23},
    {path: [49, -1, 0, 2, -1, 20, 93, -1, 24, 35], parent: () => back(20), child: 24},
    {path: [65, 1, 2, -1, 30, 93, -1, 33, 35], parent: () => exFront(30), child: 33},
    {
      path: [65, -1, 0, 0, -1, 1, 2, -1, 10, 93, -1, 15, 35],
      parent: () => front(10),
      child: 15,
    },
  ];
  for (const {path, parent, child} of freeAliases) {
    const normalized = siglusStagePath(path);
    const objectPath = normalized.slice(0, -1);
    const key = `${objectPath.join('.')}.52`;
    player.frameActions.set(key, {path: [...objectPath, 52]});
    player.frameActionCounters.set(key, {});
    assert.equal(await cmd(player, path), 0, `35 ${path.join('.')}`);
    assert.equal(parent().children.has(child), false, `35 removes child ${child}`);
    assert.equal(player.frameActions.has(key), false, `35 clears frame action ${key}`);
    assert.equal(player.frameActionCounters.has(key), false, `35 clears counter ${key}`);
  }
  assert.equal(front(10).children.has(11), true, '35 keeps sibling child');

  // Cross-subsystem: audio checkpoint and save/restore preserve the nested trees.
  b(21).x = 21;
  assert.equal(await cmd(player, [42, 1], ['w2l1s5_create_bgm']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'w2l1s5_create_bgm');
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'w2l1s5_create_bgm');
  f(11).name = 'mutated_after_save';
  b(21).x = 999;
  f(27).rect = {left: 9, top: 9, right: 9, bottom: 9, r: 0, g: 0, b: 0, a: 0};
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(f(11).name, 'child_f_11', 'nested story front name restored');
  assert.equal(b(21).x, 21, 'nested story back position restored');
  assert.deepEqual(f(27).rect, {left: 0, top: 0, right: 10, bottom: 20, r: 1, g: 44, b: 5, a: 3});
  assert.equal(front(10).children.has(15), false, 'freed child stays absent after restore');
});

test('w2l1s5 timed scalar/transform/golden-family aliases across story and EXCALL children (cmd:65.-1.*.2.2.-1.*.93.-1.*.48 cmd:65.-1.*.1.2.-1.*.93.-1.*.48 cmd:65.1.2.-1.*.93.-1.*.48 cmd:38.2.-1.*.93.-1.*.48 cmd:65.0.-1.*.2.-1.*.93.-1.*.48 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.48 cmd:38.2.-1.*.93.-1.*.51.0 cmd:65.-1.*.1.2.-1.*.93.-1.*.51.0 cmd:65.1.2.-1.*.93.-1.*.51.0 cmd:37.2.-1.*.93.-1.*.51.0 cmd:65.-1.*.1.2.-1.*.93.-1.*.51.4 cmd:38.2.-1.*.93.-1.*.52.1 cmd:65.1.2.-1.*.93.-1.*.52.1 cmd:37.2.-1.*.93.-1.*.52.1 cmd:65.1.2.-1.*.93.-1.*.52.2 cmd:38.2.-1.*.93.-1.*.52.2 cmd:38.2.-1.*.93.-1.*.52.3 cmd:38.2.-1.*.93.-1.*.53 cmd:65.-1.*.1.2.-1.*.93.-1.*.53 cmd:65.2.2.-1.*.93.-1.*.53 cmd:37.2.-1.*.93.-1.*.53 cmd:49.-1.*.2.-1.*.93.-1.*.54.2 cmd:37.2.-1.*.93.-1.*.54.2 cmd:65.-1.*.1.2.-1.*.93.-1.*.54.2 cmd:65.0.-1.*.2.-1.*.93.-1.*.54.2 cmd:65.-1.*.1.2.-1.*.93.-1.*.63.2 cmd:65.0.-1.*.2.-1.*.93.-1.*.63.2 cmd:37.2.-1.*.93.-1.*.63.2 cmd:65.-1.*.2.2.-1.*.93.-1.*.63.2 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.63.2 cmd:49.-1.*.2.-1.*.93.-1.*.63.2 cmd:37.2.-1.*.93.-1.*.64.0 cmd:38.2.-1.*.93.-1.*.64.3 cmd:38.2.-1.*.93.-1.*.64.4 cmd:38.2.-1.*.93.-1.*.64.5 cmd:37.2.-1.*.93.-1.*.67.0 cmd:38.2.-1.*.93.-1.*.67.0 cmd:65.-1.*.1.2.-1.*.93.-1.*.67.0 cmd:49.-1.*.2.-1.*.93.-1.*.67.0 cmd:65.-1.*.1.2.-1.*.93.-1.*.67.4 cmd:49.-1.*.2.-1.*.93.-1.*.67.4 cmd:65.-1.*.1.2.-1.*.93.-1.*.68.0 cmd:38.2.-1.*.75.4 cmd:38.2.-1.*.93.-1.*.16777217 cmd:65.-1.*.1.2.-1.*.93.-1.*.16777217 cmd:65.-1.*.2.2.-1.*.93.-1.*.16777217 cmd:38.2.-1.*.93.-1.*.83.3 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.90.0) with delay, frame actions, audio and save/restore', async () => {
  const {player, calls, display} = makePlayer();
  const front = (id) => player.objects[0].get(id);
  const back = (id) => player.objects[1].get(id);
  const exFront = (id) => player.systemObjects.get(id);
  const exBack = (id) => player.systemBackObjects.get(id);
  const f = (id) => front(10).children.get(id);
  const b = (id) => back(20).children.get(id);
  const ef = (id) => exFront(30).children.get(id);
  const eb = (id) => exBack(40).children.get(id);
  const graphics = [];
  display.objectGraphic = async (name, pat = 0) => {
    graphics.push([name, pat]);
    return {name, width: 300 + pat, height: 200 + pat, pattern: pat, centerX: 0, centerY: 0};
  };
  player.game.pack.commandNames.push('fa_child', 'fa_real');
  player.game.pack.commandScenes.push(0, 0, 0, 0);
  assert.equal(await cmd(player, [65, 4]), 0);

  assert.equal(await cmd(player, [38, 2, -1, 10, 38], ['parent_f', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [37, 2, -1, 20, 38], ['parent_b', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 30, 38], ['parent_exf', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [65, 2, 2, -1, 40, 38], ['parent_exb', 1, 0, 0, 0]), 0);
  for (const [path, name] of [
    [[38, 2, -1, 10, 93, -1, 11, 38], 'cf_11'],
    [[38, 2, -1, 10, 93, -1, 12, 38], 'cf_12'],
    [[37, 2, -1, 20, 93, -1, 21, 38], 'cb_21'],
    [[37, 2, -1, 20, 93, -1, 24, 38], 'cb_24'],
    [[37, 2, -1, 20, 93, -1, 25, 38], 'cb_25'],
    [[65, 1, 2, -1, 30, 93, -1, 31, 38], 'cef_31'],
    [[65, 1, 2, -1, 30, 93, -1, 32, 38], 'cef_32'],
    [[65, 1, 2, -1, 30, 93, -1, 33, 38], 'cef_33'],
    [[65, 1, 2, -1, 30, 93, -1, 39, 38], 'cef_39'],
    [[65, 2, 2, -1, 40, 93, -1, 42, 38], 'ceb_42'],
  ]) {
    assert.equal(await cmd(player, path, [name, 1, 2, 3, 2]), 0);
  }
  assert.equal(
    await cmd(player, [65, 1, 2, -1, 30, 93, -1, 31, 93, -1, 50, 38], ['grand_50', 1, 0, 0, 0]),
    0,
  );
  assert.equal(await cmd(player, [38, 2, -1, 60, 38], ['bright_root', 1, 0, 0, 0]), 0);

  // 48 set_pos aliases on nested children (x/y/z store and 2-arg z preserve).
  const posAliases = [
    [[65, -1, 1, 2, 2, -1, 40, 93, -1, 42, 48], () => eb(42)],
    [[65, -1, 1, 1, 2, -1, 30, 93, -1, 39, 48], () => ef(39)],
    [[65, 1, 2, -1, 30, 93, -1, 31, 48], () => ef(31)],
    [[38, 2, -1, 10, 93, -1, 11, 48], () => f(11)],
    [[65, 0, -1, 1, 2, -1, 30, 93, -1, 33, 48], () => ef(33)],
    [[65, -1, 0, 0, -1, 1, 2, -1, 10, 93, -1, 12, 48], () => f(12)],
  ];
  for (let i = 0; i < posAliases.length; i++) {
    const [path, get] = posAliases[i];
    const base = 100 + i * 10;
    assert.equal(await cmd(player, path, [base + 0.9, base + 20.9, base + 30.9]), 0);
    assert.deepEqual(
      [get().x, get().y, get().z],
      [base, base + 20, base + 30],
      `48 xyz ${path.join('.')}`,
    );
    assert.equal(await cmd(player, path, [base + 1.9, base + 21.9]), 0);
    assert.deepEqual([get().x, get().y, get().z], [base + 1, base + 21, base + 30]);
  }

  // 51.0 x_eve set aliases: settle target, from value and channel state.
  const xEveAliases = [
    [[38, 2, -1, 10, 93, -1, 11, 51, 0], () => f(11)],
    [[65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 51, 0], () => ef(31)],
    [[65, 1, 2, -1, 30, 93, -1, 32, 51, 0], () => ef(32)],
    [[37, 2, -1, 20, 93, -1, 21, 51, 0], () => b(21)],
  ];
  for (let i = 0; i < xEveAliases.length; i++) {
    const [path, get] = xEveAliases[i];
    const target = 400 + i;
    const from = 70 + i;
    const obj = get();
    obj.x = from - 5;
    assert.equal(await cmd(player, path, [target, 60000, 0, 0, from]), 0);
    assert.equal(obj.x, target, `51.0 target ${path.join('.')}`);
    const ev = obj.intEvents.get('ch:51');
    assert.deepEqual([ev.mode, ev.from, ev.target, ev.duration], [0, from, target, 60000]);
    if (path[0] === 65) assert.equal(obj.horizontalMotion?.from, from, 'EXCALL from argument');
    else assert.equal(obj.positionEvents?.x?.from, from, 'story from argument');
    assert.equal(await cmd(player, [...path.slice(0, -1), 3]), 0);
    assert.equal(obj.intEvents.has('ch:51'), false, '51.0 cleanup end clears channel');
  }

  // 51.4 x_eve wait on EXCALL front child delays and clears one-shot state.
  assert.equal(await cmd(player, [65, 1, 2, -1, 30, 93, -1, 31, 51, 0], [333, 60000, 0, 0]), 0);
  assert.equal(ef(31).x, 333);
  const d51 = calls.delay.length;
  assert.equal(await cmd(player, [65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 51, 4]), 0);
  assert.equal(calls.delay.length, d51 + 1, '51.4 delayed');
  assert.equal(calls.delay.at(-1)?.[1], false, '51.4 non-skippable wait');
  assert.equal(ef(31).x, 333);
  assert.equal(ef(31).horizontalMotion, undefined);
  assert.equal(ef(31).intEvents.has('ch:51'), false);

  // 52.1 frame_action start aliases register per-child actions.
  const faAliases = [
    [[38, 2, -1, 10, 93, -1, 11, 52, 1], '38.2.-1.10.93.-1.11.52'],
    [[65, 1, 2, -1, 30, 93, -1, 31, 52, 1], '65.1.2.-1.30.93.-1.31.52'],
    [[37, 2, -1, 20, 93, -1, 21, 52, 1], '37.2.-1.20.93.-1.21.52'],
  ];
  for (const [path, key] of faAliases) {
    assert.equal(await cmd(player, path, [500, 'fa_child', 7, 8]), 0);
    const action = player.frameActions.get(key);
    assert.ok(action, `52.1 registered ${key}`);
    assert.deepEqual(
      [action.command, action.endTime, action.realTime, action.args],
      ['fa_child', 500, false, [7, 8]],
    );
  }

  // 52.2 frame_action end aliases remove actions and invoke the VM callback.
  for (const [path, key] of [
    [[65, 1, 2, -1, 30, 93, -1, 31, 52, 2], '65.1.2.-1.30.93.-1.31.52'],
    [[38, 2, -1, 10, 93, -1, 11, 52, 2], '38.2.-1.10.93.-1.11.52'],
  ]) {
    assert.equal(player.frameActions.has(key), true, `52.2 precondition ${key}`);
    const cb = calls.frameCallbacks.length;
    assert.equal(await cmd(player, path), 0);
    assert.equal(player.frameActions.has(key), false, `52.2 removed ${key}`);
    assert.equal(calls.frameCallbacks.length, cb + 1, `52.2 callback ${key}`);
  }
  assert.equal(await cmd(player, [37, 2, -1, 20, 93, -1, 21, 52, 2]), 0);
  assert.equal(player.frameActions.size, 0, '52.2 cleared remaining action');

  // 52.3 frame_action start_real alias forwards realTime=true.
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 52, 3], [700, 'fa_real', 9]), 0);
  const faReal = player.frameActions.get('38.2.-1.10.93.-1.11.52');
  assert.ok(faReal);
  assert.deepEqual(
    [faReal.realTime, faReal.endTime, faReal.command, faReal.args],
    [true, 700, 'fa_real', [9]],
  );
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 52, 2]), 0);

  // 53 change_file aliases reload the stored pattern and preserve transforms.
  const changeAliases = [
    [[38, 2, -1, 10, 93, -1, 11, 53], () => f(11)],
    [[65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 53], () => ef(31)],
    [[65, 2, 2, -1, 40, 93, -1, 42, 53], () => eb(42)],
    [[37, 2, -1, 20, 93, -1, 21, 53], () => b(21)],
  ];
  for (let i = 0; i < changeAliases.length; i++) {
    const [path, get] = changeAliases[i];
    const obj = get();
    obj.pattern = 2;
    obj.frames = [{width: 1, height: 1}];
    const x = obj.x;
    const y = obj.y;
    assert.equal(await cmd(player, path, [`changed_${i}`]), 0);
    assert.equal(obj.name, `changed_${i}`, `53 rename ${path.join('.')}`);
    assert.equal(obj.frames[0], undefined, '53 cleared old frame slot 0');
    assert.equal(obj.frames[2]?.width, 302, '53 reloaded pattern 2');
    assert.deepEqual(graphics.at(-1), [`changed_${i}`, 2]);
    assert.deepEqual([obj.x, obj.y], [x, y], '53 kept transform');
  }

  // 54.2 x_rep.resize aliases grow/shrink and clamp negative to zero.
  const xRepAliases = [
    [[49, -1, 0, 2, -1, 20, 93, -1, 24, 54, 2], () => b(24)],
    [[37, 2, -1, 20, 93, -1, 25, 54, 2], () => b(25)],
    [[65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 54, 2], () => ef(31)],
    [[65, 0, -1, 1, 2, -1, 30, 93, -1, 33, 54, 2], () => ef(33)],
  ];
  for (const [path, get] of xRepAliases) {
    const obj = get();
    const ev = () => ({from: 0, started: 0, time: {duration: 10, delay: 0}});
    obj.positionOffsets = {x: [7, 8]};
    obj.offsetEvents = {x: new Map([[0, ev()], [1, ev()], [2, ev()]])};
    assert.equal(await cmd(player, path, [4]), 0);
    assert.equal(obj.positionOffsets.x.length, 4, `54.2 grow ${path.join('.')}`);
    assert.equal(obj.offsetEvents.x.size, 3);
    assert.equal(await cmd(player, path, [0]), 0);
    assert.equal(obj.positionOffsets.x.length, 0, `54.2 zero clamp ${path.join('.')}`);
    assert.equal(obj.offsetEvents.x.size, 0, '54.2 pruned all slot events');
  }

  // 63.2 y_rep.resize aliases resize y only and prune y slot events.
  const yRepAliases = [
    [[65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 63, 2], () => ef(31)],
    [[65, 0, -1, 1, 2, -1, 30, 93, -1, 32, 63, 2], () => ef(32)],
    [[37, 2, -1, 20, 93, -1, 21, 63, 2], () => b(21)],
    [[65, -1, 1, 2, 2, -1, 40, 93, -1, 42, 63, 2], () => eb(42)],
    [[65, -1, 0, 0, -1, 1, 2, -1, 10, 93, -1, 11, 63, 2], () => f(11)],
    [[49, -1, 0, 2, -1, 20, 93, -1, 24, 63, 2], () => b(24)],
  ];
  for (const [path, get] of yRepAliases) {
    const obj = get();
    const ev = () => ({from: 0, started: 0, time: {duration: 10, delay: 0}});
    obj.positionOffsets = {x: [9], y: [1, 2]};
    obj.offsetEvents = {y: new Map([[0, ev()], [1, ev()], [2, ev()]])};
    assert.equal(await cmd(player, path, [4]), 0);
    assert.equal(obj.positionOffsets.y.length, 4, `63.2 grow ${path.join('.')}`);
    assert.deepEqual(obj.positionOffsets.x, [9], '63.2 keeps x rep');
    assert.equal(obj.offsetEvents.y.size, 3);
    assert.equal(await cmd(player, path, [1]), 0);
    assert.deepEqual(obj.positionOffsets.y, [1], `63.2 shrink ${path.join('.')}`);
    assert.equal(obj.offsetEvents.y.has(0), true);
    assert.equal(obj.offsetEvents.y.has(1), false, '63.2 pruned y slot 1');
    assert.equal(obj.offsetEvents.y.has(2), false, '63.2 pruned y slot 2');
  }

  // 64.0 y_eve set alias chooses y and defaults from the current y.
  assert.equal(prop(player, [37, 2, -1, 20, 93, -1, 21, 3], 11), 11);
  assert.equal(prop(player, [37, 2, -1, 20, 93, -1, 21, 4], 40), 40);
  assert.equal(await cmd(player, [37, 2, -1, 20, 93, -1, 21, 64, 0], [90, 60000, 10, 2]), 0);
  assert.equal(b(21).y, 90);
  assert.equal(b(21).positionEvents.y.from, 40, '64.0 y default from');
  const ev64 = b(21).intEvents.get('ch:64');
  assert.deepEqual([ev64.mode, ev64.from, ev64.target, ev64.duration], [0, 40, 90, 60000]);
  assert.equal(await cmd(player, [37, 2, -1, 20, 93, -1, 21, 64, 3]), 0);
  assert.equal(b(21).intEvents.has('ch:64'), false);

  // 64.3 y_eve end alias clears y mirror/event while preserving x mirror.
  const xBefore64 = f(11).x;
  const yBefore64 = f(11).y;
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 51, 0], [200, 60000, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 64, 0], [120, 60000, 0, 0]), 0);
  assert.equal(f(11).positionEvents?.x?.from, xBefore64);
  assert.equal(f(11).positionEvents?.y?.from, yBefore64);
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 64, 3]), 0);
  assert.equal(f(11).y, 120, '64.3 preserves settled y');
  assert.equal(f(11).positionEvents?.y, undefined, '64.3 clears y mirror');
  assert.ok(f(11).positionEvents?.x, '64.3 keeps x mirror');
  assert.equal(f(11).intEvents.has('ch:64'), false, '64.3 clears y event');
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 51, 3]), 0);

  // 64.4 y_eve wait alias delays non-skippably and clears the one-shot.
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 64, 0], [130, 60000, 0, 0]), 0);
  const d64 = calls.delay.length;
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 64, 4]), 0);
  assert.equal(calls.delay.length, d64 + 1);
  assert.equal(calls.delay.at(-1)?.[1], false, '64.4 non-skippable wait');
  assert.ok(calls.delay.at(-1)?.[0] > 0 && calls.delay.at(-1)?.[0] <= 60000);
  assert.equal(f(11).y, 130);
  assert.equal(f(11).intEvents.has('ch:64'), false);
  assert.equal(f(11).positionEvents?.y, undefined);

  // 64.5 y_eve check alias reports active events and clears expired ones.
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 64, 5]), 0, '64.5 idle check');
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 64, 0], [140, 60000, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 64, 5]), 1, '64.5 active check');
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 64, 3]), 0);

  // 67.0 scale_x_eve set aliases store scale slot 0 and preserve slot 1.
  const scaleXAliases = [
    [[37, 2, -1, 20, 93, -1, 21, 67, 0], () => b(21)],
    [[38, 2, -1, 10, 93, -1, 11, 67, 0], () => f(11)],
    [[65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 67, 0], () => ef(31)],
    [[49, -1, 0, 2, -1, 20, 93, -1, 24, 67, 0], () => b(24)],
  ];
  for (const [path, get] of scaleXAliases) {
    const obj = get();
    obj.scale = [1200, 800];
    assert.equal(await cmd(player, path, [2000, 1000, 0, 0]), 0);
    assert.deepEqual(obj.scale, [2000, 800], `67.0 scale ${path.join('.')}`);
    assert.equal(obj.scaleEvents?.x?.from, 1200);
    assert.equal(obj.intEvents.get('ch:67').target, 2000);
    assert.equal(await cmd(player, [...path.slice(0, -1), 3]), 0);
    assert.equal(obj.intEvents.has('ch:67'), false);
  }

  // 67.4 scale_x_eve wait aliases delay, clear x mirror and keep settled scale.
  const waitXAliases = [
    [[65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 67, 4], () => ef(31)],
    [[49, -1, 0, 2, -1, 20, 93, -1, 24, 67, 4], () => b(24)],
  ];
  for (const [path, get] of waitXAliases) {
    const obj = get();
    obj.scale = [1000, 1000];
    assert.equal(await cmd(player, [...path.slice(0, -1), 0], [1500, 1000, 0, 0]), 0);
    assert.equal(obj.scaleEvents?.x?.from, 1000);
    const d = calls.delay.length;
    assert.equal(await cmd(player, path), 0);
    assert.equal(calls.delay.length, d + 1, `67.4 delayed ${path.join('.')}`);
    assert.equal(calls.delay.at(-1)?.[1], false, '67.4 non-skippable wait');
    assert.deepEqual(obj.scale, [1500, 1000]);
    assert.equal(obj.scaleEvents?.x, undefined, '67.4 cleared x scale mirror');
    assert.equal(obj.intEvents.has('ch:67'), false);
  }

  // 68.0 scale_y_eve set alias stores scale slot 1 and preserves slot 0.
  assert.equal(await cmd(player, [65, 1, 2, -1, 30, 93, -1, 31, 49], [700, 800]), 0);
  assert.equal(
    await cmd(player, [65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 68, 0], [900, 1000, 0, 0]),
    0,
  );
  assert.deepEqual(ef(31).scale, [700, 900], '68.0 scale y');
  assert.equal(ef(31).scaleEvents.y.from, 800);
  assert.equal(ef(31).intEvents.get('ch:68').target, 900);
  assert.equal(ef(31).intEvents.get('ch:68').anchored, true);
  assert.equal(await cmd(player, [65, 1, 2, -1, 30, 93, -1, 31, 68, 3]), 0);
  assert.equal(ef(31).intEvents.has('ch:68'), false);

  // 75.4 bright wait alias delays and preserves the settled bright value.
  assert.equal(await cmd(player, [38, 2, -1, 60, 75, 0], [200, 60000, 0, 0]), 0);
  assert.equal(front(60).colorProps.bright, 200);
  const d75 = calls.delay.length;
  assert.equal(await cmd(player, [38, 2, -1, 60, 75, 4]), 0);
  assert.equal(calls.delay.length, d75 + 1, '75.4 delayed');
  assert.equal(calls.delay.at(-1)?.[1], false, '75.4 non-skippable wait');
  assert.equal(front(60).colorProps.bright, 200);
  assert.equal(front(60).intEvents.has('ch:75'), false);

  // 83.3 color_rate_eve end alias clears channel while preserving color block.
  f(11).colorProps = {bright: 205, colorRate: 44};
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 83, 0], [202, 60000, 0, 0]), 0);
  assert.equal(f(11).colorProps.colorRate, 202);
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 83, 3]), 0);
  assert.equal(f(11).colorProps.colorRate, 202, '83.3 preserves settled rate');
  assert.equal(f(11).colorProps.bright, 205, '83.3 preserves bright');
  assert.equal(f(11).intEvents.has('ch:83'), false, '83.3 clears channel');

  // 90.0 pattern set alias on grandchild across story page engines.
  const grand50 = exFront(30).children.get(31).children.get(50);
  grand50.pattern = 2;
  assert.equal(
    await cmd(
      player,
      [65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 50, 90, 0],
      [7, 500, 0, 0],
    ),
    0,
  );
  assert.equal(grand50.pattern, 7, '90.0 sets grandchild pattern');
  assert.deepEqual(
    [grand50.intEvents.get('ch:90').mode, grand50.intEvents.get('ch:90').target],
    [0, 7],
  );
  assert.equal(
    await cmd(player, [65, 1, 2, -1, 30, 93, -1, 31, 93, -1, 50, 90, 3]),
    0,
  );
  assert.equal(grand50.pattern, 7);
  assert.equal(grand50.intEvents.has('ch:90'), false);

  // 16777217 start_gan aliases on nested story/EXCALL children.
  for (const [path, get, file] of [
    [[38, 2, -1, 10, 93, -1, 11, 16777217], () => f(11), 'front_child.gan'],
    [[65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 16777217], () => ef(31), 'exfront_child.gan'],
    [[65, -1, 1, 2, 2, -1, 40, 93, -1, 42, 16777217], () => eb(42), 'exback_child.gan'],
  ]) {
    assert.equal(await cmd(player, [...path.slice(0, -1), 16777216], [file]), 0);
    assert.equal(await cmd(player, path, [3.9, 1, 1]), 0);
    const gan = get().gan;
    assert.equal(gan.file, file);
    assert.deepEqual([gan.sequence, gan.loop, gan.real], [3, true, true]);
    assert.ok(Number.isFinite(gan.started));
  }

  // Cross-subsystem: audio checkpoint and save/restore preserve nested state.
  assert.equal(await cmd(player, [42, 1], ['w2l1s5_timed_bgm']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'w2l1s5_timed_bgm');
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'w2l1s5_timed_bgm');
  f(11).scale = [0, 0];
  f(11).pattern = 99;
  f(11).colorProps.colorRate = 1;
  b(24).positionOffsets.y = [9];
  f(11).gan.sequence = 99;
  await player.restoreSave({...snap, waitsForInput: false});
  assert.deepEqual(f(11).scale, [2000, 800], '67 scale restored');
  assert.equal(f(11).pattern, 2, 'pattern restored');
  assert.deepEqual(f(11).colorProps, {bright: 205, colorRate: 202}, 'color props restored');
  assert.deepEqual(b(24).positionOffsets.y, [1], 'y rep restored');
  assert.equal(f(11).gan.sequence, 3, 'gan sequence restored');
  assert.equal(f(11).gan.file, 'front_child.gan');
});

// --- Wave 2 lane 1 slice 6: canonical obj-cmd family sweep ----------------

test('w2l1s6 canonical obj-cmd families across story and EXCALL child/grandchild aliases (cmd:65.-1.*.1.2.-1.*.93.-1.*.68.4 cmd:37.2.-1.*.93.-1.*.71.1 cmd:65.0.-1.*.2.-1.*.93.-1.*.72.0 cmd:65.-1.*.1.2.-1.*.93.-1.*.72.0 cmd:49.-1.*.2.-1.*.93.-1.*.72.0 cmd:37.2.-1.*.93.-1.*.72.0 cmd:65.1.2.-1.*.93.-1.*.72.10 cmd:38.2.-1.*.93.-1.*.72.10 cmd:38.2.-1.*.93.-1.*.72.2 cmd:65.1.2.-1.*.93.-1.*.72.4 cmd:49.-1.*.2.-1.*.93.-1.*.72.4 cmd:37.2.-1.*.93.-1.*.72.7 cmd:38.2.-1.*.93.-1.*.75.0 cmd:38.2.-1.*.93.-1.*.75.2 cmd:65.-1.*.1.2.-1.*.93.-1.*.76.4 cmd:38.2.-1.*.93.-1.*.83.2 cmd:38.2.-1.*.93.-1.*.83.4 cmd:38.2.-1.*.93.-1.*.90.0 cmd:37.2.-1.*.93.-1.*.90.1 cmd:38.2.-1.*.93.-1.*.90.1 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.104 cmd:38.2.-1.*.93.-1.*.93.-1.*.104 cmd:65.1.2.-1.*.93.-1.*.93.-1.*.113.-1.*.0 cmd:38.2.-1.*.93.-1.*.93.-1.*.113.-1.*.0 cmd:38.2.-1.*.93.-1.*.93.-1.*.113.-1.*.3 cmd:38.2.-1.*.93.-1.*.93.-1.*.115.-1.*.1 cmd:38.2.-1.*.93.-1.*.93.-1.*.115.-1.*.2 cmd:65.2.2.-1.*.93.-1.*.93.-1.*.132 cmd:37.2.-1.*.93.-1.*.93.-1.*.132 cmd:65.2.2.-1.*.93.-1.*.93.-1.*.133 cmd:37.2.-1.*.93.-1.*.93.-1.*.133 cmd:65.2.2.-1.*.93.-1.*.93.-1.*.134 cmd:37.2.-1.*.93.-1.*.93.-1.*.134 cmd:38.2.-1.*.93.-1.*.93.-1.*.161 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.16777216 cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.16777216 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.93.-1.*.16777216 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.16777217 cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.16777217 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.93.-1.*.16777217 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.175 cmd:38.2.-1.*.93.-1.*.93.-1.*.175 cmd:38.2.-1.*.93.-1.*.93.-1.*.25 cmd:38.2.-1.*.112.-1.*.7 cmd:65.1.2.-1.*.91.1 cmd:65.-1.*.1.2.-1.*.91.1 cmd:65.-1.*.1.2.-1.*.93.-1.*.170 cmd:38.2.-1.*.93.-1.*.91.1 cmd:38.2.-1.*.93.-1.*.93.-1.*.91.0) with delay, VM callbacks, display graphics, audio and save/restore', async () => {
  const {player, calls, display} = makePlayer();
  const front = (id) => player.objects[0].get(id);
  const back = (id) => player.objects[1].get(id);
  const exFront = (id) => player.systemObjects.get(id);
  const exBack = (id) => player.systemBackObjects.get(id);
  const f = (id) => front(10).children.get(id);
  const b = (id) => back(20).children.get(id);
  const ef = (id) => exFront(30).children.get(id);
  const eb = (id) => exBack(40).children.get(id);
  const fGrand = (childId, id) => f(childId).children.get(id);
  const bGrand = (childId, id) => b(childId).children.get(id);
  const efGrand = (childId, id) => ef(childId).children.get(id);
  const ebGrand = (childId, id) => eb(childId).children.get(id);
  const graphics = [];
  display.objectGraphic = async (name, pat = 0) => {
    graphics.push([name, pat]);
    return {name, width: 300 + pat, height: 200 + pat, pattern: pat, centerX: 0, centerY: 0};
  };
  display.numberedLooseGraphic = async (stem) => ({
    filename: `${stem}.bmp`,
    graphic: {name: stem, width: 10, height: 20, centerX: 0, centerY: 0},
  });
  player.game.pack.commandNames.push('grand_tick', 'grand_real');
  player.game.pack.commandScenes.push(0, 0, 0, 0);

  assert.equal(await cmd(player, [65, 4]), 0, 'EXCALL alloc');

  // Parent + child + grandchild trees on all four stage pages.
  assert.equal(await cmd(player, [38, 2, -1, 10, 38], ['parent10', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [37, 2, -1, 20, 38], ['parent20', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 30, 38], ['parent30', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [65, 2, 2, -1, 40, 38], ['parent40', 1, 0, 0, 0]), 0);
  for (let id = 11; id <= 18; id++) {
    assert.equal(
      await cmd(player, [38, 2, -1, 10, 93, -1, id, 38], [`cf${id}`, 1, 0, 0, 0]),
      0,
    );
  }
  for (const id of [21, 22, 23, 24]) {
    assert.equal(
      await cmd(player, [37, 2, -1, 20, 93, -1, id, 38], [`cb${id}`, 1, 0, 0, 0]),
      0,
    );
  }
  for (let id = 31; id <= 38; id++) {
    assert.equal(
      await cmd(player, [65, 1, 2, -1, 30, 93, -1, id, 38], [`cef${id}`, 1, 0, 0, 0]),
      0,
    );
  }
  assert.equal(
    await cmd(player, [65, 2, 2, -1, 40, 93, -1, 42, 38], ['ceb42', 1, 0, 0, 0]),
    0,
  );
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 50, 38], ['grand50', 1, 0, 0, 2]),
    0,
  );
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 51, 39], ['grand_text', 1, 0, 0]),
    0,
  );
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 52, 38], ['grand52', 1, 0, 0, 0]),
    0,
  );
  assert.equal(
    await cmd(
      player,
      [65, 1, 2, -1, 30, 93, -1, 31, 93, -1, 52, 39],
      ['ex_grand_text', 1, 0, 0],
    ),
    0,
  );

  // 68.4 scale_y_eve wait on an EXCALL child delays, clears the y mirror and preserves scale.
  assert.equal(await cmd(player, [65, 1, 2, -1, 30, 93, -1, 31, 49], [700, 800]), 0);
  assert.equal(
    await cmd(player, [65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 68, 0], [900, 60000, 0, 0]),
    0,
  );
  assert.deepEqual(ef(31).scale, [700, 900]);
  assert.equal(ef(31).scaleEvents?.y?.from, 800);
  assert.equal(ef(31).intEvents.get('ch:68').target, 900);
  let d = calls.delay.length;
  assert.equal(await cmd(player, [65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 68, 4]), 0);
  assert.equal(calls.delay.length, d + 1, '68.4 delayed');
  assert.equal(calls.delay.at(-1)?.[1], false, '68.4 non-skippable wait');
  assert.deepEqual(ef(31).scale, [700, 900]);
  assert.equal(ef(31).scaleEvents?.y, undefined, '68.4 clears y scale mirror');
  assert.equal(ef(31).intEvents.has('ch:68'), false);

  // 71.1 rotate_z_eve loop on a story-back child stores mode 1 and preserves base rotateZ.
  assert.equal(await cmd(player, [37, 2, -1, 20, 93, -1, 21, 71, 0], [30, 60000, 0, 0]), 0);
  assert.equal(b(21).rotateZ, 30);
  assert.equal(
    await cmd(player, [37, 2, -1, 20, 93, -1, 21, 71, 1], [10, 250, 5000, 0, 0]),
    0,
  );
  let ev = b(21).intEvents.get('ch:71');
  assert.deepEqual(
    [ev.mode, ev.from, ev.target, ev.duration, ev.anchored],
    [1, 10, 250, 5000, undefined],
  );
  assert.equal(b(21).rotateZ, 30, '71.1 loop preserves base rotateZ');
  assert.equal(await cmd(player, [37, 2, -1, 20, 93, -1, 21, 71, 3]), 0);
  assert.equal(b(21).intEvents.has('ch:71'), false);

  // 72.0 tr_eve set aliases default from=255 and store the canonical opacity tuple.
  const trEveSetAliases = [
    [[65, 0, -1, 1, 2, -1, 30, 93, -1, 35, 72, 0], () => ef(35)],
    [[65, -1, 1, 1, 2, -1, 30, 93, -1, 36, 72, 0], () => ef(36)],
    [[49, -1, 1, 2, -1, 10, 93, -1, 17, 72, 0], () => f(17)],
    [[37, 2, -1, 20, 93, -1, 22, 72, 0], () => b(22)],
  ];
  for (let i = 0; i < trEveSetAliases.length; i++) {
    const [path, get] = trEveSetAliases[i];
    const obj = get();
    const targetVal = 120 + i * 10;
    assert.equal(await cmd(player, path, [targetVal, 60000, 0, 0]), 0);
    assert.equal(obj.transparency, targetVal, `72.0 transparency ${path.join('.')}`);
    assert.deepEqual(
      obj.opacity,
      [targetVal, 60000, 0, 0, 255],
      `72.0 opacity tuple ${path.join('.')}`,
    );
    ev = obj.intEvents.get('ch:72');
    assert.deepEqual(
      [ev.mode, ev.from, ev.target, ev.duration],
      [0, 255, targetVal, 60000],
      `72.0 event ${path.join('.')}`,
    );
  }

  // 72.10 tr_eve wait_key aliases: skipped returns 1, normal wait delays skippably and clears.
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 12, 72, 0], [110, 60000, 0, 0]),
    0,
  );
  player.skipping = true;
  try {
    assert.equal(
      await cmd(player, [38, 2, -1, 10, 93, -1, 12, 72, 10]),
      1,
      '72.10 skipped wait_key returns 1',
    );
  } finally {
    player.skipping = false;
  }
  assert.equal(f(12).opacity, undefined);
  assert.equal(f(12).intEvents.has('ch:72'), false);
  assert.equal(
    await cmd(player, [65, 1, 2, -1, 30, 93, -1, 32, 72, 0], [130, 60000, 5, 0]),
    0,
  );
  d = calls.delay.length;
  assert.equal(await cmd(player, [65, 1, 2, -1, 30, 93, -1, 32, 72, 10]), 0);
  assert.equal(calls.delay.length, d + 1, '72.10 EXCALL wait_key delayed');
  assert.equal(calls.delay.at(-1)?.[1], true, '72.10 wait_key is skippable');
  assert.equal(ef(32).opacity, undefined);
  assert.equal(ef(32).intEvents.has('ch:72'), false);

  // 72.2 tr_eve turn drops the one-shot opacity tuple and stores mode 2.
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 12, 72, 0], [150, 60000, 0, 0]),
    0,
  );
  assert.ok(f(12).opacity);
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 12, 72, 2], [10, 20, 300, 0, 0]), 0);
  assert.equal(f(12).opacity, undefined, '72.2 turn drops opacity tuple');
  ev = f(12).intEvents.get('ch:72');
  assert.deepEqual([ev.mode, ev.from, ev.target], [2, 10, 20]);
  assert.equal(f(12).transparency, 150, '72.2 preserves settled transparency');

  // 72.4 tr_eve wait aliases clear ch:72 after the non-skippable delay.
  d = calls.delay.length;
  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 10, 93, -1, 17, 72, 4]), 0);
  assert.equal(calls.delay.length, d + 1, '72.4 49 alias delayed');
  assert.equal(calls.delay.at(-1)?.[1], false, '72.4 non-skippable wait');
  assert.equal(f(17).opacity, undefined);
  assert.equal(f(17).intEvents.has('ch:72'), false, '72.4 clears ch:72');
  assert.equal(f(17).transparency, 140);
  assert.equal(
    await cmd(player, [65, 1, 2, -1, 30, 93, -1, 33, 72, 0], [160, 60000, 0, 0]),
    0,
  );
  d = calls.delay.length;
  assert.equal(await cmd(player, [65, 1, 2, -1, 30, 93, -1, 33, 72, 4]), 0);
  assert.equal(calls.delay.length, d + 1, '72.4 EXCALL alias delayed');
  assert.equal(ef(33).opacity, undefined);
  assert.equal(ef(33).intEvents.has('ch:72'), false);
  assert.equal(ef(33).transparency, 160);

  // 72.7 tr_eve set_real uses the canonical opacity-tuple path.
  assert.equal(
    await cmd(player, [37, 2, -1, 20, 93, -1, 23, 72, 7], [180, 60000, 0, 0]),
    0,
  );
  assert.equal(b(23).transparency, 180);
  assert.deepEqual(b(23).opacity, [180, 60000, 0, 0, 255], '72.7 canonical opacity tuple');
  ev = b(23).intEvents.get('ch:72');
  assert.deepEqual([ev.mode, ev.from, ev.target, ev.anchored], [0, 255, 180, undefined]);

  // 75.0 bright set and 75.2 bright turn on a story-front child.
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 13, 75, 0], [200, 60000, 0, 0]),
    0,
  );
  assert.equal(f(13).colorProps.bright, 200);
  assert.equal(f(13).colorProps.dark, undefined);
  ev = f(13).intEvents.get('ch:75');
  assert.deepEqual([ev.mode, ev.from, ev.target, ev.anchored], [0, 0, 200, true]);
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 13, 75, 2], [50, 250, 5000, 0, 0]),
    0,
  );
  ev = f(13).intEvents.get('ch:75');
  assert.deepEqual(
    [ev.mode, ev.from, ev.target, ev.duration, ev.anchored],
    [2, 50, 250, 5000, true],
  );
  assert.equal(f(13).colorProps.bright, 200, '75.2 turn preserves base bright');

  // 76.4 dark wait on an EXCALL child delays non-skippably and clears ch:76.
  assert.equal(
    await cmd(player, [65, 1, 2, -1, 30, 93, -1, 34, 76, 0], [90, 60000, 0, 0]),
    0,
  );
  assert.equal(ef(34).colorProps.dark, 90);
  d = calls.delay.length;
  assert.equal(await cmd(player, [65, -1, 1, 1, 2, -1, 30, 93, -1, 34, 76, 4]), 0);
  assert.equal(calls.delay.length, d + 1, '76.4 delayed');
  assert.equal(calls.delay.at(-1)?.[1], false, '76.4 non-skippable wait');
  assert.equal(ef(34).colorProps.dark, 90);
  assert.equal(ef(34).intEvents.has('ch:76'), false, '76.4 clears ch:76');

  // 83.2 color_rate turn and 83.4 wait on a story-front child.
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 14, 83, 0], [55, 60000, 0, 0]),
    0,
  );
  assert.equal(f(14).colorProps.colorRate, 55);
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 14, 83, 2], [10, 90, 5000, 0, 0]),
    0,
  );
  ev = f(14).intEvents.get('ch:83');
  assert.deepEqual([ev.mode, ev.from, ev.target, ev.duration], [2, 10, 90, 5000]);
  assert.equal(f(14).colorProps.colorRate, 55, '83.2 turn preserves base colorRate');
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 14, 83, 0], [66, 60000, 0, 0]),
    0,
  );
  d = calls.delay.length;
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 14, 83, 4]), 0);
  assert.equal(calls.delay.length, d + 1, '83.4 delayed');
  assert.equal(calls.delay.at(-1)?.[1], false, '83.4 non-skippable wait');
  assert.equal(f(14).colorProps.colorRate, 66);
  assert.equal(f(14).intEvents.has('ch:83'), false, '83.4 clears ch:83');

  // 90.0 pattern set and 90.1 pattern loop on story-front/back children.
  f(18).pattern = 2;
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 18, 90, 0], [7, 500, 0, 0]), 0);
  assert.equal(f(18).pattern, 7, '90.0 sets pattern');
  ev = f(18).intEvents.get('ch:90');
  assert.deepEqual([ev.mode, ev.from, ev.target, ev.anchored], [0, 2, 7, true]);
  b(24).pattern = 33;
  assert.equal(
    await cmd(player, [37, 2, -1, 20, 93, -1, 24, 90, 1], [14, 28, 6000, 0, 0]),
    0,
  );
  ev = b(24).intEvents.get('ch:90');
  assert.deepEqual(
    [ev.mode, ev.from, ev.target, ev.duration, ev.anchored],
    [1, 14, 28, 6000, undefined],
  );
  assert.equal(b(24).pattern, 33, '37 90.1 preserves base pattern');
  assert.equal(await cmd(player, [37, 2, -1, 20, 93, -1, 24, 90, 3]), 0);
  assert.equal(b(24).intEvents.has('ch:90'), false);
  assert.equal(b(24).pattern, 33);
  f(18).pattern = 21;
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 18, 90, 1], [15, 35, 7000, 0, 0]),
    0,
  );
  ev = f(18).intEvents.get('ch:90');
  assert.deepEqual(
    [ev.mode, ev.from, ev.target, ev.duration, ev.anchored],
    [1, 15, 35, 7000, true],
  );
  assert.equal(f(18).pattern, 21, '38 90.1 preserves base pattern');
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 18, 90, 3]), 0);
  assert.equal(f(18).intEvents.has('ch:90'), false);

  // 104 nested set_string_param on story-front and EXCALL-front grandchildren.
  assert.equal(
    await cmd(
      player,
      [38, 2, -1, 10, 93, -1, 11, 93, -1, 51, 104],
      [22, 3, 4, 5, 111, 222, 7, 333],
    ),
    0,
  );
  assert.deepEqual(
    [
      fGrand(11, 51).text.size,
      fGrand(11, 51).text.spaceX,
      fGrand(11, 51).text.spaceY,
      fGrand(11, 51).text.maxChars,
      fGrand(11, 51).text.color,
      fGrand(11, 51).text.shadowColor,
      fGrand(11, 51).text.shadowMode,
      fGrand(11, 51).text.outlineColor,
    ],
    [22, 3, 4, 5, 111, 222, 7, 333],
    'nested 104 story front text params',
  );
  assert.equal(
    await cmd(
      player,
      [65, 0, -1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 52, 104],
      [24, 6, 7, 8, 444, 555, 9, 666],
    ),
    0,
  );
  assert.deepEqual(
    [
      efGrand(31, 52).text.size,
      efGrand(31, 52).text.spaceX,
      efGrand(31, 52).text.spaceY,
      efGrand(31, 52).text.maxChars,
      efGrand(31, 52).text.color,
      efGrand(31, 52).text.shadowColor,
      efGrand(31, 52).text.shadowMode,
      efGrand(31, 52).text.outlineColor,
    ],
    [24, 6, 7, 8, 444, 555, 9, 666],
    'nested 104 EXCALL front text params',
  );

  // 112.7 x_rep_eve set_real on the story-front object stages and settles offset slot 0.
  front(10).x = 50;
  assert.equal(await cmd(player, [38, 2, -1, 10, 112, -1, 0, 7], [75, 60000, 10, 2, 25]), 0);
  ev = front(10).offsetEvents.x.get(0);
  assert.equal(front(10).positionOffsets.x[0], 75);
  assert.deepEqual([ev.from, ev.time.duration, ev.time.delay, ev.anchored], [25, 60000, 10, true]);

  // 113.0 y_rep_eve set aliases and 113.3 end on nested grandchildren.
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 52, 113, -1, 0, 0], [77, 60000, 0, 0]),
    0,
  );
  assert.equal(fGrand(11, 52).positionOffsets.y?.[0], 77);
  assert.equal(fGrand(11, 52).positionOffsets.x, undefined);
  ev = fGrand(11, 52).offsetEvents?.y?.get(0);
  assert.deepEqual([ev?.anchored, ev?.time.duration], [true, 60000]);
  assert.equal(
    await cmd(player, [65, 1, 2, -1, 30, 93, -1, 31, 93, -1, 52, 113, -1, 0, 0], [88, 60000, 0, 0]),
    0,
  );
  assert.equal(efGrand(31, 52).positionOffsets.y?.[0], 88);
  ev = efGrand(31, 52).offsetEvents?.y?.get(0);
  assert.equal(ev?.anchored, true);
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 52, 113, -1, 0, 3]),
    0,
  );
  assert.equal(fGrand(11, 52).offsetEvents?.y?.has(0), false, '113.3 clears slot event');
  assert.equal(fGrand(11, 52).positionOffsets.y?.[0], 77, '113.3 preserves settled offset');

  // 115.1 frame_action_ch start and 115.2 end on a nested story-front grandchild.
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 52, 115, 1], [2]),
    0,
  );
  assert.equal(fGrand(11, 52).frameActionChannelCount, 2);
  assert.equal(
    await cmd(
      player,
      [38, 2, -1, 10, 93, -1, 11, 93, -1, 52, 115, -1, 0, 1],
      [500, 'grand_tick', 'extra'],
    ),
    0,
  );
  const faKey = '38.2.-1.10.93.-1.11.93.-1.52.115.-1.0';
  const fa = player.frameActions.get(faKey);
  assert.ok(fa);
  assert.deepEqual([fa.command, fa.endTime, fa.args, fa.realTime], ['grand_tick', 500, ['extra'], false]);
  const cbBefore = calls.frameCallbacks.length;
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 52, 115, -1, 0, 2]),
    0,
  );
  assert.equal(player.frameActions.has(faKey), false, '115.2 nested end removes action');
  assert.equal(calls.frameCallbacks.length, cbBefore + 1, '115.2 nested end invokes VM callback');
  assert.equal(calls.frameCallbacks.at(-1)?.[1], 'grand_tick');

  // 132/133/134 number create/value/params on story-back and EXCALL-back grandchildren.
  assert.equal(
    await cmd(player, [37, 2, -1, 20, 93, -1, 21, 93, -1, 51, 132], ['num_b', 1, 11, 22]),
    0,
  );
  const bNum = bGrand(21, 51);
  assert.equal(bNum.type, 5);
  assert.equal(bNum.name, 'num_b');
  assert.equal(bNum.number.value, 0);
  assert.equal(bNum.frames.length, 1);
  assert.equal(calls.numberGraphics.at(-1), 'num_b');
  assert.equal(await cmd(player, [37, 2, -1, 20, 93, -1, 21, 93, -1, 51, 133], [42]), 0);
  assert.equal(bNum.number.value, 42);
  assert.equal(
    await cmd(player, [37, 2, -1, 20, 93, -1, 21, 93, -1, 51, 134], [5, 1, 1, 0, 2, 3]),
    0,
  );
  assert.deepEqual(
    [
      bNum.number.ketaMax,
      bNum.number.dispZero,
      bNum.number.dispSign,
      bNum.number.tumeruSign,
      bNum.number.spaceMod,
      bNum.number.space,
    ],
    [5, 1, 1, 0, 2, 3],
  );
  assert.equal(
    await cmd(player, [65, 2, 2, -1, 40, 93, -1, 42, 93, -1, 53, 132], ['num_eb', 1, 33, 44]),
    0,
  );
  const ebNum = ebGrand(42, 53);
  assert.equal(ebNum.type, 5);
  assert.equal(ebNum.name, 'num_eb');
  assert.equal(ebNum.number.value, 0);
  assert.equal(ebNum.frames.length, 1);
  assert.equal(calls.numberGraphics.at(-1), 'num_eb');
  assert.equal(await cmd(player, [65, 2, 2, -1, 40, 93, -1, 42, 93, -1, 53, 133], [43]), 0);
  assert.equal(ebNum.number.value, 43);
  assert.equal(
    await cmd(player, [65, 2, 2, -1, 40, 93, -1, 42, 93, -1, 53, 134], [6, 0, 1, 1, 0, 4]),
    0,
  );
  assert.deepEqual(
    [
      ebNum.number.ketaMax,
      ebNum.number.dispZero,
      ebNum.number.dispSign,
      ebNum.number.tumeruSign,
      ebNum.number.spaceMod,
      ebNum.number.space,
    ],
    [6, 0, 1, 1, 0, 4],
  );

  // 161 nested set_source_clip on a story-front grandchild.
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 52, 161], [1, 10, 20, 30, 40]),
    0,
  );
  assert.equal(fGrand(11, 52).sourceClipEnabled, true);
  assert.deepEqual(fGrand(11, 52).sourceClipBounds, [10, 20, 30, 40]);

  // 16777216 load_gan and 16777217 start_gan nested aliases on EXCALL grandchildren.
  assert.equal(
    await cmd(player, [65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 52, 16777216], ['alias1.gan']),
    0,
  );
  assert.equal(efGrand(31, 52).gan.file, 'alias1.gan');
  assert.equal(
    await cmd(player, [65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 52, 16777217], [3.9, 1, 1]),
    0,
  );
  let gan = efGrand(31, 52).gan;
  assert.equal(gan.file, 'alias1.gan');
  assert.deepEqual([gan.sequence, gan.loop, gan.real], [3, true, true]);
  assert.ok(Number.isFinite(gan.started));
  assert.equal(
    await cmd(player, [65, -1, 1, 2, 2, -1, 40, 93, -1, 42, 93, -1, 53, 16777216], ['alias2.gan']),
    0,
  );
  assert.equal(ebGrand(42, 53).gan.file, 'alias2.gan');
  assert.equal(
    await cmd(player, [65, -1, 1, 2, 2, -1, 40, 93, -1, 42, 93, -1, 53, 16777217], [4, 0, 1]),
    0,
  );
  gan = ebGrand(42, 53).gan;
  assert.equal(gan.file, 'alias2.gan');
  assert.deepEqual([gan.sequence, gan.loop, gan.real], [4, false, true]);
  assert.equal(
    await cmd(
      player,
      [65, -1, 1, 0, -1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 52, 16777216],
      ['alias3.gan'],
    ),
    0,
  );
  assert.equal(efGrand(31, 52).gan.file, 'alias3.gan');
  assert.equal(
    await cmd(
      player,
      [65, -1, 1, 0, -1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 52, 16777217],
      [5, 1, 0],
    ),
    0,
  );
  gan = efGrand(31, 52).gan;
  assert.equal(gan.file, 'alias3.gan');
  assert.deepEqual([gan.sequence, gan.loop, gan.real], [5, true, false]);
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 52, 16777216], ['story52.gan']),
    0,
  );

  // 175 nested set_button_alpha_test aliases store raw int arguments.
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 52, 175], [321]), 0);
  assert.equal(fGrand(11, 52).alphaTest, 321);
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 52, 176]), 321);
  assert.equal(
    await cmd(player, [49, -1, 1, 2, -1, 10, 93, -1, 11, 93, -1, 52, 175], [654]),
    0,
  );
  assert.equal(fGrand(11, 52).alphaTest, 654);

  // 25 nested height query returns frame height and rejects the >=2 arg overload.
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 50, 25], [2]), 202);
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 50, 25]), 200);
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 50, 25], [1, 9]), 0);

  // 91.1 all_eve wait aliases and 91.0 nested all_eve end.
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 15, 51, 0], [200, 60000, 0, 0]),
    0,
  );
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 15, 72, 0], [180, 60000, 0, 0]),
    0,
  );
  d = calls.delay.length;
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 15, 91, 1]), 0);
  assert.equal(calls.delay.length, d + 1, 'nested 91.1 delayed');
  assert.equal(f(15).x, 200);
  assert.equal(f(15).horizontalMotion, undefined);
  assert.equal(f(15).positionEvents, undefined);
  assert.equal(f(15).opacity, undefined);
  assert.equal(f(15).intEvents.size, 0);
  assert.equal(
    await cmd(player, [65, 1, 2, -1, 30, 51, 0], [210, 60000, 0, 0]),
    0,
  );
  assert.equal(
    await cmd(player, [65, 1, 2, -1, 30, 72, 0], [150, 60000, 0, 0]),
    0,
  );
  d = calls.delay.length;
  assert.equal(await cmd(player, [65, 1, 2, -1, 30, 91, 1]), 0);
  assert.equal(calls.delay.length, d + 1, 'EXCALL 91.1 delayed');
  assert.equal(exFront(30).x, 210);
  assert.equal(exFront(30).horizontalMotion, undefined);
  assert.equal(exFront(30).opacity, undefined);
  assert.equal(exFront(30).intEvents.size, 0);
  assert.equal(
    await cmd(player, [65, 1, 2, -1, 30, 51, 0], [220, 60000, 0, 0]),
    0,
  );
  d = calls.delay.length;
  assert.equal(await cmd(player, [65, -1, 1, 1, 2, -1, 30, 91, 1]), 0);
  assert.equal(calls.delay.length, d + 1, 'EXCALL alias 91.1 delayed');
  assert.equal(exFront(30).x, 220);
  assert.equal(exFront(30).horizontalMotion, undefined);
  assert.equal(exFront(30).intEvents.size, 0);
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 50, 51, 0], [140, 60000, 0, 0]),
    0,
  );
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 50, 72, 0], [190, 60000, 0, 0]),
    0,
  );
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 50, 83, 0], [170, 60000, 0, 0]),
    0,
  );
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 50, 91, 0]), 0);
  assert.equal(fGrand(11, 50).x, 140);
  assert.equal(fGrand(11, 50).positionEvents, undefined);
  assert.equal(fGrand(11, 50).opacity, undefined);
  assert.equal(fGrand(11, 50).intEvents.size, 0);

  // 170 nested capture/loose-graphic object creation on an EXCALL child.
  assert.equal(
    await cmd(player, [65, -1, 1, 1, 2, -1, 30, 93, -1, 37, 170], [12, 1, 30, 40]),
    0,
  );
  const captured = ef(37);
  assert.equal(captured.type, 11);
  assert.equal(captured.name, '0000000012.bmp');
  assert.equal(captured.frames.length, 1);
  assert.equal(captured.frames[0].width, 10);
  assert.deepEqual([captured.x, captured.y, captured.visible], [30, 40, true]);

  // Cross-subsystem: audio checkpoint and save/restore preserve nested story state;
  // the load-time EXCALL partition reinit drops EXCALL objects as natively required.
  assert.equal(await cmd(player, [42, 1], ['w2l1s6_bgm']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'w2l1s6_bgm');
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'w2l1s6_bgm');
  fGrand(11, 51).text.outlineColor = 1;
  bGrand(21, 51).number.value = 999;
  bGrand(21, 51).number.ketaMax = 99;
  fGrand(11, 52).alphaTest = 1;
  fGrand(11, 52).gan.file = 'mutated.gan';
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(fGrand(11, 51).text.outlineColor, 333, 'nested 104 outline restored');
  assert.equal(bGrand(21, 51).number.value, 42, 'nested 133 value restored');
  assert.equal(bGrand(21, 51).number.ketaMax, 5, 'nested 134 keta restored');
  assert.equal(fGrand(11, 52).alphaTest, 654, 'nested 175 alphaTest restored');
  assert.equal(fGrand(11, 52).gan.file, 'story52.gan', 'nested gan restored');
});

// --- W2 lane 1 slice 7: deep nested object command families ----------------

async function makeW2L1S7Player() {
  const {player, calls, display} = makePlayer();
  const graphics = [];
  const thumbs = [];
  display.objectGraphic = async (name, pat = 0) => {
    graphics.push([name, pat]);
    return {name, width: 300 + pat, height: 200 + pat, pattern: pat, centerX: 0, centerY: 0};
  };
  display.savedThumbnail = async (url) => {
    thumbs.push(url);
    return {width: 320, height: 180, name: `thumb:${url}`};
  };
  player.game.pack.commandNames.push('w2l1s7_tick', 'w2l1s7_real');
  player.game.pack.commandScenes.push(0, 0, 0, 0);
  assert.equal(await cmd(player, [65, 4]), 0, 'EXCALL alloc');

  const create = async (path, id, name, x = 0, y = 0, pat = 0) => {
    assert.equal(await cmd(player, path, [name, 1, x, y, pat]), 0, `create ${id}`);
  };
  const trees = [
    {root: [38, 2, -1, 10], id: 10, tag: 'f', childId: 11},
    {root: [37, 2, -1, 20], id: 20, tag: 'b', childId: 21},
    {root: [65, 1, 2, -1, 30], id: 30, tag: 'ef', childId: 31},
    {root: [65, 2, 2, -1, 40], id: 40, tag: 'eb', childId: 41},
  ];
  for (const t of trees) {
    await create([...t.root, 38], t.id, `${t.tag}_root`);
    await create([...t.root, 93, -1, t.childId, 38], t.childId, `${t.tag}_child`);
    for (let id = 51; id <= 70; id++) {
      await create(
        [...t.root, 93, -1, t.childId, 93, -1, id, 38],
        id,
        `${t.tag}_c${id}`,
        id - 50,
        id - 40,
        0,
      );
    }
    for (let id = 71; id <= 74; id++) {
      await create(
        [...t.root, 93, -1, t.childId, 93, -1, 70, 93, -1, id, 38],
        id,
        `${t.tag}_d${id}`,
        id - 70,
        id - 60,
        0,
      );
    }
    for (const id of [75, 76]) {
      await create([...t.root, 93, -1, id, 38], id, `${t.tag}_child${id}`, id - 70, 0, 0);
    }
  }
  const fc = (id) => player.objects[0].get(10)?.children?.get(11)?.children?.get(id);
  const bc = (id) => player.objects[1].get(20)?.children?.get(21)?.children?.get(id);
  const efc = (id) =>
    player.systemObjects?.get(30)?.children?.get(31)?.children?.get(id);
  const ebc = (id) =>
    player.systemBackObjects?.get(40)?.children?.get(41)?.children?.get(id);
  const fd = (id) => fc(70)?.children?.get(id);
  const bd = (id) => bc(70)?.children?.get(id);
  const efd = (id) => efc(70)?.children?.get(id);
  const ebd = (id) => ebc(70)?.children?.get(id);
  const fChild2 = (id) => player.objects[0].get(10)?.children?.get(id);
  const exFrontChild2 = (id) => player.systemObjects?.get(30)?.children?.get(id);
  return {
    player,
    calls,
    display,
    graphics,
    thumbs,
    fc,
    bc,
    efc,
    ebc,
    fd,
    bd,
    efd,
    ebd,
    fChild2,
    exFrontChild2,
  };
}

test('w2l1s7 deep nested create/copy/transform/button object families (cmd:38.2.-1.*.93.-1.*.93.-1.*.26 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.35 cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.35 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.35 cmd:37.2.-1.*.93.-1.*.93.-1.*.35 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.38 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.38 cmd:37.2.-1.*.93.-1.*.93.-1.*.38 cmd:38.2.-1.*.93.-1.*.93.-1.*.40 cmd:37.2.-1.*.93.-1.*.93.-1.*.41 cmd:38.2.-1.*.93.-1.*.93.-1.*.41 cmd:38.2.-1.*.93.-1.*.93.-1.*.42 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.42 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.42 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.42 cmd:38.2.-1.*.93.-1.*.93.-1.*.48 cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.48 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.48 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.48 cmd:37.2.-1.*.93.-1.*.93.-1.*.48 cmd:37.2.-1.*.93.-1.*.93.-1.*.49 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.49 cmd:38.2.-1.*.93.-1.*.93.-1.*.49) compose with display geometry, button groups, audio and save/restore', async () => {
  const {player, calls, display, graphics, fc, bc, efc, ebc} = await makeW2L1S7Player();

  // 26 nested set_button_call.
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 68, 26], ['w2l1s7_click']),
    0,
  );
  assert.deepEqual(fc(68).buttonCall, {scene: 'main', command: 'w2l1s7_click'});
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 68, 26], ['']), 0);
  assert.equal(fc(68).buttonCall, undefined, '26 empty call name clears');

  // 35 nested init removes only the addressed depth-3 object for every alias.
  assert.ok(efc(61));
  assert.equal(
    await cmd(player, [65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 61, 35]),
    0,
  );
  assert.equal(efc(61), undefined, '35 EXCALL-front alias removes grandchild');
  assert.ok(efc(51), '35 preserves sibling grandchild');
  assert.ok(ebc(62));
  assert.equal(
    await cmd(player, [65, -1, 1, 2, 2, -1, 40, 93, -1, 41, 93, -1, 62, 35]),
    0,
  );
  assert.equal(ebc(62), undefined, '35 EXCALL-back alias removes grandchild');
  assert.ok(fc(63));
  assert.equal(
    await cmd(player, [49, -1, 1, 2, -1, 10, 93, -1, 11, 93, -1, 63, 35]),
    0,
  );
  assert.equal(fc(63), undefined, '35 stage alias removes grandchild');
  assert.ok(bc(64));
  assert.equal(await cmd(player, [37, 2, -1, 20, 93, -1, 21, 93, -1, 64, 35]), 0);
  assert.equal(bc(64), undefined, '35 story-back alias removes grandchild');

  // 38 nested create across EXCALL and story-back aliases.
  assert.equal(
    await cmd(
      player,
      [65, 0, -1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 69, 38],
      ['deep_ef', 1, 7, 8, 2],
    ),
    0,
  );
  const createdEf = efc(69);
  assert.equal(createdEf.type, 2);
  assert.equal(createdEf.name, 'deep_ef');
  assert.deepEqual([createdEf.x, createdEf.y, createdEf.visible], [7, 8, true]);
  assert.equal(createdEf.pattern, 2);
  assert.equal(createdEf.frames[2]?.width, 302);
  assert.deepEqual(graphics.at(-1), ['deep_ef', 2]);

  assert.equal(
    await cmd(
      player,
      [49, -1, 1, 2, -1, 10, 93, -1, 11, 93, -1, 65, 38],
      ['deep_f', 0, 9, 10, 1],
    ),
    0,
  );
  const createdF = fc(65);
  assert.equal(createdF.type, 2);
  assert.equal(createdF.name, 'deep_f');
  assert.deepEqual([createdF.x, createdF.y, createdF.visible], [9, 10, false]);
  assert.equal(createdF.pattern, 1);
  assert.equal(createdF.frames[1]?.width, 301);

  assert.equal(
    await cmd(
      player,
      [37, 2, -1, 20, 93, -1, 21, 93, -1, 66, 38],
      ['deep_b', 1, 11, 12, 3],
    ),
    0,
  );
  const createdB = bc(66);
  assert.equal(createdB.type, 2);
  assert.equal(createdB.name, 'deep_b');
  assert.deepEqual([createdB.x, createdB.y, createdB.visible], [11, 12, true]);
  assert.equal(createdB.pattern, 3);
  assert.equal(createdB.frames[3]?.width, 303);

  // 40 nested create_rect builds right-left / bottom-top dimensions with byte colors.
  assert.equal(
    await cmd(
      player,
      [38, 2, -1, 10, 93, -1, 11, 93, -1, 69, 40],
      [5, 6, 25, 36, 300, 1, 2, 259, 1, 7, 8],
    ),
    0,
  );
  const rectObj = fc(69);
  assert.equal(rectObj.type, 1);
  assert.deepEqual(rectObj.rect, {left: 5, top: 6, right: 25, bottom: 36, r: 44, g: 1, b: 2, a: 3});
  assert.equal(rectObj.frames[0]?.width, 20);
  assert.equal(rectObj.frames[0]?.height, 30);
  assert.deepEqual([rectObj.x, rectObj.y, rectObj.visible], [7, 8, true]);

  // 41 nested copy deep-copies from depth-3 source on front and back.
  const sourceFrontX = fc(51).x;
  assert.equal(
    await cmd(
      player,
      [38, 2, -1, 10, 93, -1, 11, 93, -1, 67, 41],
      [[38, 2, -1, 10, 93, -1, 11, 93, -1, 51]],
    ),
    0,
  );
  const copyFront = fc(67);
  assert.notEqual(copyFront, fc(51));
  assert.equal(copyFront.name, 'f_c51');
  assert.equal(copyFront.x, sourceFrontX);
  fc(51).x = 999;
  assert.equal(fc(67).x, sourceFrontX, '41 front copy is independent of source');

  assert.equal(
    await cmd(
      player,
      [37, 2, -1, 20, 93, -1, 21, 93, -1, 67, 41],
      [[37, 2, -1, 20, 93, -1, 21, 93, -1, 51]],
    ),
    0,
  );
  const copyBack = bc(67);
  assert.notEqual(copyBack, bc(51));
  assert.equal(copyBack.name, 'b_c51');
  bc(51).name = 'changed_back_source';
  assert.equal(bc(67).name, 'b_c51', '41 back copy is independent of source');

  // 42 nested set_button aliases store group/action/se and compose with button-group hit testing.
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 56, 42], [101, 7, 2, 3]),
    0,
  );
  assert.deepEqual(fc(56).button, {id: 101, group: 7, groupNo: 7, actionNo: 2, seNo: 3});
  player.activeGroups.add(7);
  display.buttonState = (group, pressed) => (group === 7 ? (pressed ? 299 : 101) : -1);
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 56, 123]),
    1,
    'set_button 42 feeds button-group hit query 123',
  );

  assert.equal(
    await cmd(
      player,
      [65, 0, -1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 57, 42],
      [102, 8, 1, 2],
    ),
    0,
  );
  assert.deepEqual(efc(57).button, {
    id: 102,
    group: 100008,
    groupNo: 8,
    actionNo: 1,
    seNo: 2,
  });
  assert.equal(
    await cmd(
      player,
      [65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 58, 42],
      [103, 9, 0, 1],
    ),
    0,
  );
  assert.deepEqual(efc(58).button, {
    id: 103,
    group: 100009,
    groupNo: 9,
    actionNo: 0,
    seNo: 1,
  });
  assert.equal(
    await cmd(
      player,
      [49, -1, 1, 2, -1, 10, 93, -1, 11, 93, -1, 59, 42],
      [104, 10, 2, 0],
    ),
    0,
  );
  assert.deepEqual(fc(59).button, {
    id: 104,
    group: 10,
    groupNo: 10,
    actionNo: 2,
    seNo: 0,
  });

  // 48 nested set_pos aliases store x/y/z and preserve z for the 2-arg form.
  const posCases = [
    [[38, 2, -1, 10, 93, -1, 11, 93, -1, 51, 48], [111, 222, 333], fc(51)],
    [[65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 52, 48], [112, 223, 334], efc(52)],
    [[65, -1, 1, 2, 2, -1, 40, 93, -1, 41, 93, -1, 53, 48], [113, 224, 335], ebc(53)],
    [[49, -1, 1, 2, -1, 10, 93, -1, 11, 93, -1, 54, 48], [114, 225, 336], fc(54)],
    [[37, 2, -1, 20, 93, -1, 21, 93, -1, 55, 48], [115, 226, 337], bc(55)],
  ];
  for (const [path, args, object] of posCases) {
    assert.equal(await cmd(player, path, args), 0);
    assert.deepEqual([object.x, object.y, object.z], args);
  }
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 51, 48], [116, 227]),
    0,
  );
  assert.deepEqual([fc(51).x, fc(51).y, fc(51).z], [116, 227, 333], '48 2-arg preserves z');

  // 49 nested set_scale aliases store x/y and optional z.
  const scaleCases = [
    [[38, 2, -1, 10, 93, -1, 11, 93, -1, 56, 49], [500, 600, 700], fc(56)],
    [[65, 0, -1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 57, 49], [510, 610, 710], efc(57)],
    [[37, 2, -1, 20, 93, -1, 21, 93, -1, 58, 49], [520, 620, 720], bc(58)],
  ];
  for (const [path, args, object] of scaleCases) {
    assert.equal(await cmd(player, path, args), 0);
    assert.deepEqual(object.scale, [args[0], args[1]]);
    assert.equal(object.scaleZ, args[2]);
  }
  assert.equal(
    await cmd(player, [37, 2, -1, 20, 93, -1, 21, 93, -1, 58, 49], [530, 630]),
    0,
  );
  assert.deepEqual(bc(58).scale, [530, 630]);
  assert.equal(bc(58).scaleZ, 720, '49 2-arg preserves scaleZ');

  // Audio + save/restore across the deep tree fields.
  assert.equal(await cmd(player, [42, 1], ['w2l1s7_family_bgm']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'w2l1s7_family_bgm');
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'w2l1s7_family_bgm');
  fc(51).x = -1;
  fc(56).scale = [1, 1];
  fc(56).scaleZ = 1;
  bc(58).scale = [2, 2];
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(fc(51).x, 116, 'deep set_pos x restored');
  assert.deepEqual(fc(56).scale, [500, 600], 'deep set_scale restored');
  assert.equal(fc(56).scaleZ, 700, 'deep set_scale z restored');
  assert.deepEqual(bc(58).scale, [530, 630], 'deep back scale restored');
  assert.deepEqual(fc(59).button, {
    id: 104,
    group: 10,
    groupNo: 10,
    actionNo: 2,
    seNo: 0,
  });
});

test('w2l1s7 deep event/frame-action/number/thumbnail families (cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.51.0 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.51.4 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.52.2 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.52.3 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.54.2 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.62 cmd:38.2.-1.*.93.-1.*.93.-1.*.62 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.63.2 cmd:37.2.-1.*.93.-1.*.93.-1.*.64.0 cmd:38.2.-1.*.93.-1.*.93.-1.*.64.0 cmd:38.2.-1.*.93.-1.*.93.-1.*.67.2 cmd:38.2.-1.*.93.-1.*.93.-1.*.68.2 cmd:38.2.-1.*.93.-1.*.93.-1.*.71.0 cmd:38.2.-1.*.93.-1.*.93.-1.*.71.1 cmd:65.1.2.-1.*.93.-1.*.93.-1.*.72.0 cmd:38.2.-1.*.93.-1.*.93.-1.*.72.0 cmd:38.2.-1.*.93.-1.*.93.-1.*.75.2 cmd:38.2.-1.*.93.-1.*.93.-1.*.75.3 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.104 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.116 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.132 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.133 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.134 cmd:65.1.2.-1.*.93.-1.*.116 cmd:38.2.-1.*.93.-1.*.175 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.116 cmd:38.2.-1.*.93.-1.*.93.-1.*.98) with delay, VM callbacks, display graphics, audio and save/restore', async () => {
  const {player, calls, display, graphics, thumbs, fc, bc, efc, ebc, fd, efd, fChild2, exFrontChild2} =
    await makeW2L1S7Player();

  // 51.0 x_eve set on EXCALL (horizontalMotion branch) and story front alias.
  assert.equal(
    await cmd(
      player,
      [65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 59, 51, 0],
      [321, 5000, 10, 2],
    ),
    0,
  );
  const exObj = efc(59);
  assert.equal(exObj.x, 321);
  assert.equal(exObj.horizontalMotion?.from, 9);
  assert.equal(exObj.horizontalMotion?.duration, 5000);
  assert.equal(exObj.horizontalMotion?.delay, 10);
  assert.equal(exObj.horizontalMotion?.easing, 2);
  assert.equal(exObj.horizontalMotion?.anchored, true);
  let ev = exObj.intEvents.get('ch:51');
  assert.deepEqual(
    [ev.mode, ev.from, ev.target, ev.duration, ev.delay, ev.easing, ev.anchored],
    [0, 9, 321, 5000, 10, 2, true],
  );

  assert.equal(
    await cmd(
      player,
      [65, -1, 0, 1, 2, -1, 10, 93, -1, 11, 93, -1, 60, 51, 0],
      [200, 4000, 5, 1],
    ),
    0,
  );
  const frontObj = fc(60);
  assert.equal(frontObj.x, 200);
  assert.equal(frontObj.positionEvents?.x?.from, 10);
  assert.equal(frontObj.positionEvents?.x?.anchored, true);
  assert.equal(frontObj.horizontalMotion, undefined);

  // 51.4 x_eve wait on EXCALL delays non-skippably and clears horizontalMotion.
  const delay0 = calls.delay.length;
  assert.equal(
    await cmd(player, [65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 59, 51, 4]),
    0,
  );
  assert.equal(calls.delay.length, delay0 + 1);
  assert.equal(calls.delay.at(-1)?.[1], false);
  assert.equal(exObj.x, 321);
  assert.equal(exObj.horizontalMotion, undefined);
  assert.equal(exObj.intEvents.has('ch:51'), false);

  // 52.3 start_real then 52.2 end on an EXCALL-front depth-3 object.
  const faKey = '65.1.2.-1.30.93.-1.31.93.-1.55.52';
  assert.equal(
    await cmd(
      player,
      [65, 0, -1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 55, 52, 3],
      [3000, 'w2l1s7_real', 11, 12],
    ),
    0,
  );
  const fa = player.frameActions.get(faKey);
  assert.ok(fa, '52.3 registers frame action');
  assert.equal(fa.realTime, true);
  assert.equal(fa.command, 'w2l1s7_real');
  assert.equal(fa.endTime, 3000);
  assert.deepEqual(fa.args, [11, 12]);
  const cb0 = calls.frameCallbacks.length;
  assert.equal(
    await cmd(player, [65, 0, -1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 55, 52, 2]),
    0,
  );
  assert.equal(player.frameActions.has(faKey), false, '52.2 removes frame action');
  assert.equal(calls.frameCallbacks.length, cb0 + 1, '52.2 fires VM end callback');
  assert.equal(calls.frameCallbacks.at(-1)?.[1], 'w2l1s7_real');

  // 54.2 x_rep resize sizes the offset vector.
  assert.equal(
    await cmd(player, [65, 0, -1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 51, 54, 2], [3]),
    0,
  );
  assert.equal(efc(51).positionOffsets?.x?.length, 3);
  assert.equal(
    await cmd(player, [65, 0, -1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 51, 54, 2], [1]),
    0,
  );
  assert.equal(efc(51).positionOffsets?.x?.length, 1);

  // 62 get_file_name across depth-3 EXCALL and story aliases.
  assert.equal(
    await cmd(player, [65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 52, 62]),
    'ef_c52',
  );
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 53, 62]),
    'f_c53',
  );

  // 63.2 y_rep resize sizes y offsets without touching x.
  assert.equal(
    await cmd(player, [65, 0, -1, 0, 2, -1, 40, 93, -1, 41, 93, -1, 52, 63, 2], [2]),
    0,
  );
  assert.equal(ebc(52).positionOffsets?.y?.length, 2);
  assert.equal(ebc(52).positionOffsets?.x, undefined);

  // 64.0 y_eve set across story front/back depth-3 aliases.
  assert.equal(
    await cmd(
      player,
      [38, 2, -1, 10, 93, -1, 11, 93, -1, 54, 64, 0],
      [200, 60000, 0, 0],
    ),
    0,
  );
  assert.equal(fc(54).y, 200);
  assert.ok(fc(54).positionEvents?.y);
  assert.equal(fc(54).positionEvents?.x, undefined);
  assert.equal(fc(54).intEvents.get('ch:64')?.target, 200);
  assert.equal(fc(54).intEvents.get('ch:64')?.anchored, true);

  assert.equal(
    await cmd(
      player,
      [37, 2, -1, 20, 93, -1, 21, 93, -1, 54, 64, 0],
      [250, 60000, 0, 0],
    ),
    0,
  );
  assert.equal(bc(54).y, 250);
  assert.ok(bc(54).positionEvents?.y);
  assert.equal(bc(54).positionEvents?.x, undefined);
  assert.equal(bc(54).intEvents.get('ch:64')?.anchored, undefined);

  // 67.2 scale_x_eve turn clears x event and preserves settled scale_x.
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 55, 67, 0], [800, 60000, 0, 0]),
    0,
  );
  assert.ok(fc(55).scaleEvents?.x);
  assert.equal(
    await cmd(
      player,
      [38, 2, -1, 10, 93, -1, 11, 93, -1, 55, 67, 2],
      [100, 900, 5000, 0, 0],
    ),
    0,
  );
  assert.equal(fc(55).scaleEvents?.x, undefined);
  assert.deepEqual(fc(55).scale, [800, 1000]);
  ev = fc(55).intEvents.get('ch:67');
  assert.deepEqual([ev.mode, ev.from, ev.target, ev.duration], [2, 100, 900, 5000]);

  // 68.2 scale_y_eve turn clears y event and preserves settled scale_y.
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 56, 68, 0], [700, 60000, 0, 0]),
    0,
  );
  assert.ok(fc(56).scaleEvents?.y);
  assert.equal(
    await cmd(
      player,
      [38, 2, -1, 10, 93, -1, 11, 93, -1, 56, 68, 2],
      [100, 900, 5000, 0, 0],
    ),
    0,
  );
  assert.equal(fc(56).scaleEvents?.y, undefined);
  assert.deepEqual(fc(56).scale, [1000, 700]);
  ev = fc(56).intEvents.get('ch:68');
  assert.deepEqual([ev.mode, ev.from, ev.target, ev.duration], [2, 100, 900, 5000]);

  // 71.0 set and 71.1 loop on rotate_z_eve.
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 57, 71, 0], [45, 60000, 0, 0]),
    0,
  );
  assert.equal(fc(57).rotateZ, 45);
  ev = fc(57).intEvents.get('ch:71');
  assert.deepEqual([ev.mode, ev.from, ev.target, ev.duration], [0, 0, 45, 60000]);
  assert.equal(
    await cmd(
      player,
      [38, 2, -1, 10, 93, -1, 11, 93, -1, 57, 71, 1],
      [10, 250, 5000, 0, 0],
    ),
    0,
  );
  assert.equal(fc(57).rotateZ, 45, '71.1 loop preserves base rotateZ');
  ev = fc(57).intEvents.get('ch:71');
  assert.deepEqual([ev.mode, ev.from, ev.target, ev.duration], [1, 10, 250, 5000]);

  // 72.0 tr_eve set across EXCALL depth-3 and story-front depth-3 aliases.
  assert.equal(
    await cmd(
      player,
      [65, 1, 2, -1, 30, 93, -1, 31, 93, -1, 58, 72, 0],
      [140, 60000, 5, 2],
    ),
    0,
  );
  assert.equal(efc(58).transparency, 140);
  assert.deepEqual(efc(58).opacity, [140, 60000, 5, 2, 255]);
  ev = efc(58).intEvents.get('ch:72');
  assert.deepEqual(
    [ev.mode, ev.from, ev.target, ev.duration, ev.delay, ev.easing, ev.anchored],
    [0, 255, 140, 60000, 5, 2, true],
  );
  assert.equal(
    await cmd(
      player,
      [38, 2, -1, 10, 93, -1, 11, 93, -1, 58, 72, 0],
      [150, 60000, 0, 0],
    ),
    0,
  );
  assert.deepEqual(fc(58).opacity, [150, 60000, 0, 0, 255]);
  assert.equal(fc(58).intEvents.get('ch:72')?.from, 255);

  // 75.2 bright turn and 75.3 bright end.
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 59, 75, 0], [200, 60000, 0, 0]),
    0,
  );
  assert.equal(fc(59).colorProps.bright, 200);
  assert.equal(
    await cmd(
      player,
      [38, 2, -1, 10, 93, -1, 11, 93, -1, 59, 75, 2],
      [50, 250, 5000, 0, 0],
    ),
    0,
  );
  assert.equal(fc(59).colorProps.bright, 200, '75.2 turn preserves base bright');
  ev = fc(59).intEvents.get('ch:75');
  assert.deepEqual([ev.mode, ev.from, ev.target, ev.duration], [2, 50, 250, 5000]);
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 59, 75, 0], [210, 60000, 0, 0]),
    0,
  );
  assert.ok(fc(59).intEvents.has('ch:75'));
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 59, 75, 3]),
    0,
  );
  assert.equal(fc(59).intEvents.has('ch:75'), false, '75.3 removes bright event');
  assert.equal(fc(59).colorProps.bright, 210, '75.3 preserves settled bright');

  // 98 nested set_button_push_keep + getter 119.
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 60, 98], [123]),
    0,
  );
  assert.equal(fc(60).pushKeep, 123);
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 60, 119]),
    123,
  );

  // 175 depth-2 set_button_alpha_test + getter 176.
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 75, 175], [321]),
    0,
  );
  assert.equal(fChild2(75).alphaTest, 321);
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 75, 176]), 321);

  // 116 depth-4, depth-3 and depth-2 save-thumbnail creates.
  player.saves.set(3, {thumbnail: 'thumb3'});
  assert.equal(
    await cmd(
      player,
      [65, 0, -1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 70, 93, -1, 73, 116],
      [3, 1, 70, 80],
    ),
    0,
  );
  const deepThumb = efd(73);
  assert.equal(deepThumb.type, 10);
  assert.equal(deepThumb.name, '');
  assert.equal(deepThumb.frames.length, 1);
  assert.equal(deepThumb.frames[0]?.width, 320);
  assert.deepEqual([deepThumb.x, deepThumb.y, deepThumb.visible], [70, 80, true]);
  assert.ok(thumbs.includes('thumb3'));

  assert.equal(
    await cmd(
      player,
      [65, 0, -1, 0, 2, -1, 40, 93, -1, 41, 93, -1, 59, 116],
      [3, 0, 50, 60],
    ),
    0,
  );
  const midThumb = ebc(59);
  assert.equal(midThumb.type, 10);
  assert.equal(midThumb.frames.length, 1);
  assert.equal(midThumb.frames[0]?.width, 320);
  assert.deepEqual([midThumb.x, midThumb.y, midThumb.visible], [50, 60, false]);

  assert.equal(
    await cmd(player, [65, 1, 2, -1, 30, 93, -1, 75, 116], [3, 1, 30, 40]),
    0,
  );
  const shallowThumb = exFrontChild2(75);
  assert.equal(shallowThumb.type, 10);
  assert.equal(shallowThumb.frames.length, 1);
  assert.equal(shallowThumb.frames[0]?.width, 320);
  assert.deepEqual([shallowThumb.x, shallowThumb.y, shallowThumb.visible], [30, 40, true]);
  assert.equal(
    await cmd(player, [65, 1, 2, -1, 30, 93, -1, 76, 116], [9, 1, 31, 41]),
    0,
  );
  assert.equal(exFrontChild2(76).type, 10);
  assert.equal(exFrontChild2(76).frames.length, 0, '116 missing save slot has no frame');

  // 104 deep depth-4 set_string_param on an EXCALL grandchild-of-grandchild.
  assert.equal(
    await cmd(
      player,
      [65, 0, -1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 70, 93, -1, 71, 39],
      ['', 1, 0, 0],
    ),
    0,
  );
  assert.equal(
    await cmd(
      player,
      [65, 0, -1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 70, 93, -1, 71, 104],
      [22, 3, 4, 5, 111, 222, 7, 333],
    ),
    0,
  );
  assert.deepEqual(
    [
      efd(71).text.size,
      efd(71).text.spaceX,
      efd(71).text.spaceY,
      efd(71).text.maxChars,
      efd(71).text.color,
      efd(71).text.shadowColor,
      efd(71).text.shadowMode,
      efd(71).text.outlineColor,
    ],
    [22, 3, 4, 5, 111, 222, 7, 333],
  );

  // 132/133/134 depth-4 number create/value/params via 49 alias.
  assert.equal(
    await cmd(
      player,
      [49, -1, 1, 2, -1, 10, 93, -1, 11, 93, -1, 70, 93, -1, 71, 132],
      ['deep_num', 1, 11, 22],
    ),
    0,
  );
  const deepNum = fd(71);
  assert.equal(deepNum.type, 5);
  assert.equal(deepNum.name, 'deep_num');
  assert.equal(deepNum.number.value, 0);
  assert.equal(deepNum.frames.length, 1);
  assert.equal(deepNum.frames[0]?.width, 32);
  assert.ok(calls.numberGraphics.includes('deep_num'));
  assert.equal(
    await cmd(
      player,
      [49, -1, 1, 2, -1, 10, 93, -1, 11, 93, -1, 70, 93, -1, 71, 133],
      [42],
    ),
    0,
  );
  assert.equal(deepNum.number.value, 42);
  assert.equal(
    await cmd(
      player,
      [49, -1, 1, 2, -1, 10, 93, -1, 11, 93, -1, 70, 93, -1, 71, 134],
      [5, 1, 1, 0, 2, 3],
    ),
    0,
  );
  assert.deepEqual(
    [
      deepNum.number.ketaMax,
      deepNum.number.dispZero,
      deepNum.number.dispSign,
      deepNum.number.tumeruSign,
      deepNum.number.spaceMod,
      deepNum.number.space,
    ],
    [5, 1, 1, 0, 2, 3],
  );

  // Cross-subsystem: delay, VM callbacks, display graphics, audio and save/restore.
  assert.equal(await cmd(player, [42, 1], ['w2l1s7_event_bgm']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'w2l1s7_event_bgm');
  const before = {
    f54y: fc(54).y,
    f55scale: [...fc(55).scale],
    f57rot: fc(57).rotateZ,
    f59bright: fc(59).colorProps.bright,
    d71val: fd(71).number.value,
    b54y: bc(54).y,
  };
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'w2l1s7_event_bgm');
  fc(54).y = -1;
  fc(55).scale = [1, 1];
  fc(57).rotateZ = -3;
  fc(59).colorProps.bright = -4;
  fd(71).number.value = -5;
  bc(54).y = -6;
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(fc(54).y, before.f54y, '64.0 y restored');
  assert.deepEqual(fc(55).scale, before.f55scale, '67.2 scale restored');
  assert.equal(fc(57).rotateZ, before.f57rot, '71 rotate restored');
  assert.equal(fc(59).colorProps.bright, before.f59bright, '75 bright restored');
  assert.equal(fd(71).number.value, before.d71val, 'deep 133 number restored');
  assert.equal(bc(54).y, before.b54y, 'back 64.0 y restored');
});

// --- W2 lane 1 slice 8: canonical deep/count/state families ----------------

function s8Address(player, path) {
  const resolved = siglusStagePath([...path]);
  return siglusObjectAddress(player, resolved);
}

function s8ObjectAt(player, path) {
  const resolved = siglusStagePath([...path]);
  const address = siglusObjectAddress(player, resolved);
  if (!address) return undefined;
  const id = resolved[address.index + 1];
  return id === undefined ? undefined : address.page.get(id);
}

async function makeW2L1S8Player() {
  const {player, calls, display} = makePlayer({'OBJECT.CNT': '72'});
  const graphics = [];
  display.objectGraphic = async (name, pat = 0) => {
    graphics.push([name, pat]);
    return {name, width: 300 + pat, height: 200 + pat, pattern: pat, centerX: 0, centerY: 0};
  };
  assert.equal(await cmd(player, [65, 4]), 0, 'EXCALL alloc');
  const createGraphic = async (path, name, x = 0, y = 0, pat = 3) => {
    assert.equal(await cmd(player, path, [name, 1, x, y, pat]), 0, `create ${name}`);
  };
  const pages = [
    {
      prefix: [38, 2, -1, 10],
      root: 10,
      child: 11,
      altChild: 12,
      extraChild: 13,
      grand: 51,
      grand2: 52,
      grand3: 53,
    },
    {
      prefix: [37, 2, -1, 20],
      root: 20,
      child: 21,
      altChild: 22,
      movieChild: 23,
      grand: 61,
      grand2: 62,
      grand3: 63,
    },
    {
      prefix: [65, 1, 2, -1, 30],
      root: 30,
      child: 31,
      altChild: 32,
      extraAltChild: 33,
      grand: 71,
      grand2: 72,
      grand3: 73,
    },
    {
      prefix: [65, 2, 2, -1, 40],
      root: 40,
      child: 41,
      altChild: 42,
      grand: 81,
      grand2: 82,
      grand3: 83,
    },
  ];
  for (const p of pages) {
    await createGraphic([...p.prefix, 38], `s8_root_${p.root}`, 0, 0, 0);
    await createGraphic([...p.prefix, 93, -1, p.child, 38], `s8_child_${p.child}`);
    await createGraphic([...p.prefix, 93, -1, p.altChild, 38], `s8_alt_${p.altChild}`);
    if (p.extraChild !== undefined) {
      await createGraphic(
        [...p.prefix, 93, -1, p.extraChild, 38],
        `s8_extra_${p.extraChild}`,
      );
    }
    if (p.extraAltChild !== undefined) {
      await createGraphic(
        [...p.prefix, 93, -1, p.extraAltChild, 38],
        `s8_alt2_${p.extraAltChild}`,
      );
    }
    if (p.movieChild !== undefined) {
      await createGraphic(
        [...p.prefix, 93, -1, p.movieChild, 38],
        `s8_moviechild_${p.movieChild}`,
      );
    }
    for (const g of [p.grand, p.grand2, p.grand3]) {
      await createGraphic(
        [...p.prefix, 93, -1, p.child, 93, -1, g, 38],
        `s8_grand_${g}`,
      );
    }
    for (let id = 91; id <= 120; id++) {
      await createGraphic(
        [...p.prefix, 93, -1, p.child, 93, -1, p.grand, 93, -1, id, 38],
        `s8_deep_${p.root}_${id}`,
        0,
        0,
        3,
      );
    }
    for (const g of [p.grand2, p.grand3]) {
      for (const id of [55, 56, 57]) {
        await createGraphic(
          [...p.prefix, 93, -1, p.child, 93, -1, g, 93, -1, id, 38],
          `s8_gchild_${g}_${id}`,
        );
      }
    }
    for (const c of [p.altChild, p.extraAltChild]) {
      if (c === undefined) continue;
      for (const id of [55, 56, 57]) {
        await createGraphic(
          [...p.prefix, 93, -1, c, 93, -1, id, 38],
          `s8_cchild_${c}_${id}`,
        );
      }
    }
  }
  // Extra deep objects on the EXCALL back page and text object on EXCALL front.
  for (const id of [121, 122, 123]) {
    await createGraphic(
      [65, 2, 2, -1, 40, 93, -1, 41, 93, -1, 81, 93, -1, id, 38],
      `s8_deep_eb_${id}`,
      0,
      0,
      3,
    );
  }
  assert.equal(
    await cmd(
      player,
      [65, 1, 2, -1, 30, 93, -1, 31, 93, -1, 71, 93, -1, 117, 39],
      ['old99', 1, 0, 0],
    ),
    0,
    'create EXCALL deep text',
  );
  // Dedicated roots with children for the root-vector resize aliases.
  const dedicatedRoots = [
    [38, 2, -1, 16],
    [38, 2, -1, 17],
    [65, 1, 2, -1, 34],
    [65, 1, 2, -1, 35],
    [65, 2, 2, -1, 44],
    [65, 2, 2, -1, 45],
  ];
  for (const prefix of dedicatedRoots) {
    const id = prefix[prefix[0] === 38 ? 3 : 4];
    await createGraphic([...prefix, 38], `s8_resize_root_${id}`, 0, 0, 0);
    for (const childId of [1, 2, 3]) {
      await createGraphic(
        [...prefix, 93, -1, childId, 38],
        `s8_resize_${id}_${childId}`,
        0,
        0,
        0,
      );
    }
  }
  return {player, calls, display, graphics};
}

test('w2l1s8 deep canonical object families across stage/EXCALL aliases (cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.93.-1.*.159 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.159 cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.93.-1.*.25 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.25 cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.26 cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.93.-1.*.35 cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.35 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.38 cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.38 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.38 cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.42 cmd:38.2.-1.*.93.-1.*.93.-1.*.93.-1.*.48 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.49 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.53 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.67.0 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.68.0 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.-1.*.72.0 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.93.-1.*.99) compose with display graphics, audio, button groups and save/restore', async () => {
  const {player, calls, display, graphics} = await makeW2L1S8Player();
  const objectAt = (path) => s8ObjectAt(player, path);

  // 159 center_rep depth-3 aliases (EXCALL back then front).
  const p159 = [
    [65, -1, 1, 2, 2, -1, 40, 93, -1, 41, 93, -1, 81, 93, -1, 121, 159],
    [65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 71, 93, -1, 111, 159],
  ];
  for (const path of p159) {
    assert.equal(await cmd(player, path, [11, 22, 33]), 0);
    const o = objectAt(path);
    assert.deepEqual(o.centerRep, [11, 22]);
    assert.equal(o.centerRepZ, 33);
    assert.equal(o.center, undefined);
    assert.equal(await cmd(player, path, [44, 55]), 0);
    assert.deepEqual(o.centerRep, [44, 55]);
    assert.equal(o.centerRepZ, 33, '159 2-arg preserves centerRepZ');
  }

  // 25 height depth-3 aliases (EXCALL back/front), pattern 3 -> 203.
  for (const path of [
    [65, -1, 1, 2, 2, -1, 40, 93, -1, 41, 93, -1, 81, 93, -1, 122, 25],
    [65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 71, 93, -1, 112, 25],
  ]) {
    assert.equal(await cmd(player, path, [3]), 203);
    const o = objectAt(path);
    assert.equal(o.frames[3].width, 303);
    assert.equal(o.frames[3].height, 203);
  }

  // 26 set_button_call depth-3 story-front alias, including empty clear.
  const p26 = [38, 2, -1, 10, 93, -1, 11, 93, -1, 51, 93, -1, 93, 26];
  assert.equal(await cmd(player, p26, ['s8_click']), 0);
  assert.deepEqual(objectAt(p26).buttonCall, {scene: 'main', command: 's8_click'});
  assert.equal(await cmd(player, p26, ['']), 0);
  assert.equal(objectAt(p26).buttonCall, undefined, '26 empty clears');
  assert.equal(await cmd(player, p26, ['s8_keep']), 0);
  assert.deepEqual(objectAt(p26).buttonCall, {scene: 'main', command: 's8_keep'});

  // 35 free depth-3 EXCALL back and story-front aliases.
  for (const path of [
    [65, -1, 1, 2, 2, -1, 40, 93, -1, 41, 93, -1, 81, 93, -1, 123, 35],
    [38, 2, -1, 10, 93, -1, 11, 93, -1, 51, 93, -1, 94, 35],
  ]) {
    assert.ok(objectAt(path), 'target exists before 35');
    assert.equal(await cmd(player, path), 0);
    assert.equal(objectAt(path), undefined, '35 removes addressed slot');
  }

  // 38 create depth-3 aliases: EXCALL front, story front, stage alias.
  const createCases = [
    [
      [65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 71, 93, -1, 113, 38],
      ['s8_ef', 1, 7, 8, 4],
    ],
    [
      [38, 2, -1, 10, 93, -1, 11, 93, -1, 51, 93, -1, 95, 38],
      ['s8_f', 0, 9, 10, 2],
    ],
    [
      [49, -1, 1, 2, -1, 10, 93, -1, 11, 93, -1, 51, 93, -1, 96, 38],
      ['s8_stage', 1, 11, 12, 1],
    ],
  ];
  for (const [path, args] of createCases) {
    assert.equal(await cmd(player, path, args), 0);
    const o = objectAt(path);
    assert.equal(o.type, 2);
    assert.equal(o.name, args[0]);
    assert.deepEqual(
      [o.x, o.y, o.visible, o.pattern],
      [args[2], args[3], Boolean(args[1]), args[4]],
    );
    assert.equal(o.frames[args[4]].width, 300 + args[4]);
    assert.deepEqual(graphics.at(-1), [args[0], args[4]]);
  }

  // 42 set_button depth-3 story-front alias feeds button-group hit query 123.
  const p42 = [38, 2, -1, 10, 93, -1, 11, 93, -1, 51, 93, -1, 98, 42];
  assert.equal(await cmd(player, p42, [7001, 9, 2, 5]), 0);
  assert.deepEqual(objectAt(p42).button, {
    id: 7001,
    group: 9,
    groupNo: 9,
    actionNo: 2,
    seNo: 5,
  });
  player.activeGroups.add(9);
  const priorButtonState = display.buttonState;
  display.buttonState = (group, pressed) =>
    group === 9 ? (pressed ? 7001 : 7000) : -1;
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 51, 93, -1, 98, 123]),
    2,
    '42 set_button feeds 123 hit query',
  );
  display.buttonState = priorButtonState;

  // 48 set_pos depth-3 story-front alias preserves z for the 2-arg form.
  const p48 = [38, 2, -1, 10, 93, -1, 11, 93, -1, 51, 93, -1, 99, 48];
  assert.equal(await cmd(player, p48, [333, 444, 555]), 0);
  assert.deepEqual([objectAt(p48).x, objectAt(p48).y, objectAt(p48).z], [333, 444, 555]);
  assert.equal(await cmd(player, p48, [111, 222]), 0);
  assert.deepEqual([objectAt(p48).x, objectAt(p48).y, objectAt(p48).z], [111, 222, 555]);

  // 49 set_scale depth-3 stage alias stores x/y and preserves z on 2-arg form.
  const p49 = [49, -1, 1, 2, -1, 10, 93, -1, 11, 93, -1, 51, 93, -1, 100, 49];
  assert.equal(await cmd(player, p49, [500, 600, 700]), 0);
  assert.deepEqual(objectAt(p49).scale, [500, 600]);
  assert.equal(objectAt(p49).scaleZ, 700);
  assert.equal(await cmd(player, p49, [510, 610]), 0);
  assert.deepEqual(objectAt(p49).scale, [510, 610]);
  assert.equal(objectAt(p49).scaleZ, 700, '49 2-arg preserves scaleZ');

  // 53 change_file depth-3 stage alias reloads the current pattern frame.
  const p53 = [49, -1, 1, 2, -1, 10, 93, -1, 11, 93, -1, 51, 93, -1, 101, 53];
  assert.equal(await cmd(player, p53, ['s8_changed']), 0);
  const o53 = objectAt(p53);
  assert.equal(o53.name, 's8_changed');
  assert.deepEqual(graphics.at(-1), ['s8_changed', 3]);
  assert.equal(o53.frames[3]?.width, 303);

  // 67.0 / 68.0 scale_x/y_eve set depth-3 EXCALL front aliases.
  const p67 = [65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 71, 93, -1, 114, 67, 0];
  const p68 = [65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 71, 93, -1, 115, 68, 0];
  assert.equal(
    await cmd(player, [65, 1, 2, -1, 30, 93, -1, 31, 93, -1, 71, 93, -1, 114, 49], [
      500, 600, 700,
    ]),
    0,
  );
  assert.equal(await cmd(player, p67, [900, 60000, 0, 0]), 0);
  const o67 = objectAt(p67);
  assert.deepEqual(o67.scale, [900, 600]);
  assert.equal(o67.scaleEvents?.x?.from, 500);
  assert.equal(o67.scaleEvents?.y, undefined);
  assert.equal(o67.intEvents?.get('ch:67')?.target, 900);
  assert.equal(
    await cmd(player, [65, 1, 2, -1, 30, 93, -1, 31, 93, -1, 71, 93, -1, 115, 49], [
      400, 700, 800,
    ]),
    0,
  );
  assert.equal(await cmd(player, p68, [950, 60000, 0, 0]), 0);
  const o68 = objectAt(p68);
  assert.deepEqual(o68.scale, [400, 950]);
  assert.equal(o68.scaleEvents?.y?.from, 700);
  assert.equal(o68.scaleEvents?.x, undefined);

  // 72.0 tr_eve set depth-3 EXCALL front alias stores transparency/opacity.
  const p72 = [65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 71, 93, -1, 116, 72, 0];
  assert.equal(await cmd(player, p72, [128, 700, 10, 2]), 0);
  const o72 = objectAt(p72);
  assert.equal(o72.transparency, 128);
  assert.deepEqual(o72.opacity, [128, 700, 10, 2, 255]);
  assert.equal(o72.intEvents?.get('ch:72')?.from, 255);
  assert.equal(o72.intEvents?.get('ch:72')?.target, 128);

  // 99 set_string depth-3 EXCALL stage alias (65.0,-1,1,2,-1,...).
  const p99 = [65, 0, -1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 71, 93, -1, 117, 99];
  const o99 = objectAt(p99);
  assert.equal(o99.type, 3);
  assert.equal(o99.text.value, 'old99');
  assert.equal(await cmd(player, p99, ['new99']), 0);
  assert.equal(o99.text.value, 'new99');
  assert.equal(
    await cmd(player, [65, 1, 2, -1, 30, 93, -1, 31, 93, -1, 71, 93, -1, 117, 135]),
    'new99',
  );

  // Cross-subsystem audio checkpoint + save/restore of deep state.
  assert.equal(await cmd(player, [42, 1], ['s8_a_bgm']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 's8_a_bgm');
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 's8_a_bgm');
  objectAt(p26).buttonCall = {scene: 'bad', command: 'bad'};
  objectAt(p48).x = -1;
  objectAt(p49).scale = [1, 1];
  objectAt(p49).scaleZ = 1;
  objectAt(p42).button = undefined;
  objectAt(p53).name = 'clobbered';
  await player.restoreSave({...snap, waitsForInput: false});
  assert.deepEqual(objectAt(p26).buttonCall, {scene: 'main', command: 's8_keep'});
  assert.equal(objectAt(p48).x, 111, '48 x restored');
  assert.deepEqual(objectAt(p49).scale, [510, 610], '49 scale restored');
  assert.equal(objectAt(p49).scaleZ, 700, '49 scaleZ restored');
  assert.deepEqual(objectAt(p42).button, {
    id: 7001,
    group: 9,
    groupNo: 9,
    actionNo: 2,
    seNo: 5,
  });
  assert.equal(objectAt(p53).name, 's8_changed', '53 name restored');
  assert.equal(objectAt(p159[1]), undefined, 'load reinit drops EXCALL partition state');
  assert.equal(objectAt(p72), undefined, 'load reinit drops EXCALL deep objects');
  assert.equal(objectAt(p99), undefined, 'load reinit drops EXCALL text object');
});

test('w2l1s8 nested array count/resize and button state families across stage/EXCALL aliases (cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.93.4 cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.93.4 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.4 cmd:38.2.-1.*.93.-1.*.93.-1.*.93.4 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.93.4 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.4 cmd:65.-1.*.2.2.-1.*.93.-1.*.93.4 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.4 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.93.4 cmd:37.2.-1.*.93.-1.*.93.4 cmd:38.2.-1.*.93.4 cmd:65.0.-1.*.2.-1.*.93.4 cmd:65.1.2.-1.*.93.4 cmd:65.-1.*.2.2.-1.*.93.4 cmd:65.-1.*.0.-1.*.2.-1.*.93.4 cmd:65.2.2.-1.*.93.4 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.93.3 cmd:38.2.-1.*.93.-1.*.93.3 cmd:65.-1.*.2.2.-1.*.93.-1.*.93.3 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.3 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.96 cmd:37.2.-1.*.93.-1.*.93.-1.*.97 cmd:49.-1.*.2.-1.*.93.-1.*.93.-1.*.97 cmd:38.2.-1.*.93.-1.*.95 cmd:65.2.2.-1.*.93.-1.*.97 cmd:37.2.-1.*.93.-1.*.97 cmd:37.2.-1.*.93.-1.*.98 cmd:38.2.-1.*.95 cmd:65.1.2.-1.*.95 cmd:65.1.2.-1.*.96 cmd:38.2.-1.*.96 cmd:65.2.2.-1.*.96 cmd:38.2.-1.*.97 cmd:37.2.-1.*.97 cmd:38.2.3) compose with display geometry, button groups, audio and save/restore', async () => {
  const {player, calls} = await makeW2L1S8Player();
  const addressOf = (path) => s8Address(player, path);
  const objectAt = (path) => s8ObjectAt(player, path);

  // 93.4a grandchild child-vector resize across five aliases.
  const resizeGrandCases = [
    [[49, -1, 1, 2, -1, 10, 93, -1, 11, 93, -1, 52, 93, 4], 'front G52'],
    [[65, -1, 1, 2, 2, -1, 40, 93, -1, 41, 93, -1, 82, 93, 4], 'EXCALL back G82'],
    [[65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 72, 93, 4], 'EXCALL front G72'],
    [[38, 2, -1, 10, 93, -1, 11, 93, -1, 53, 93, 4], 'front G53'],
    [[65, 0, -1, 0, 2, -1, 40, 93, -1, 41, 93, -1, 83, 93, 4], 'EXCALL back G83'],
  ];
  for (const [path, label] of resizeGrandCases) {
    const target = addressOf(path).parent;
    assert.ok(target, `${label} exists`);
    assert.deepEqual(
      [...target.children.keys()].sort((a, b) => a - b),
      [55, 56, 57],
      `${label} pre-resize children`,
    );
    assert.equal(await cmd(player, path, [56]), 0);
    assert.equal(target.childCount, 56, `${label} childCount`);
    assert.deepEqual([...target.children.keys()], [55], `${label} pruned keys >= 56`);
  }

  // 93.4b child child-vector resize across five aliases.
  const resizeChildCases = [
    [[65, -1, 1, 1, 2, -1, 30, 93, -1, 32, 93, 4], 'EXCALL front C32'],
    [[65, -1, 1, 2, 2, -1, 40, 93, -1, 42, 93, 4], 'EXCALL back C42'],
    [[65, 0, -1, 1, 2, -1, 30, 93, -1, 33, 93, 4], 'EXCALL front C33'],
    [[65, -1, 0, 0, -1, 1, 2, -1, 10, 93, -1, 12, 93, 4], 'front C12'],
    [[37, 2, -1, 20, 93, -1, 22, 93, 4], 'back C22'],
  ];
  for (const [path, label] of resizeChildCases) {
    const target = addressOf(path).parent;
    assert.ok(target, `${label} exists`);
    assert.deepEqual(
      [...target.children.keys()].sort((a, b) => a - b),
      [55, 56, 57],
      `${label} pre-resize children`,
    );
    assert.equal(await cmd(player, path, [56]), 0);
    assert.equal(target.childCount, 56, `${label} childCount`);
    assert.deepEqual([...target.children.keys()], [55], `${label} pruned keys >= 56`);
  }

  // 93.4c root child-vector resize across six aliases on dedicated roots.
  const resizeRootCases = [
    [[38, 2, -1, 16, 93, 4], 16],
    [[65, 0, -1, 1, 2, -1, 34, 93, 4], 34],
    [[65, 1, 2, -1, 35, 93, 4], 35],
    [[65, -1, 1, 2, 2, -1, 44, 93, 4], 44],
    [[65, -1, 0, 0, -1, 1, 2, -1, 17, 93, 4], 17],
    [[65, 2, 2, -1, 45, 93, 4], 45],
  ];
  for (const [path, rootId] of resizeRootCases) {
    const owner = addressOf(path).parent;
    assert.ok(owner, `resize root ${rootId} exists`);
    assert.deepEqual([...owner.children.keys()].sort((a, b) => a - b), [1, 2, 3]);
    assert.equal(await cmd(player, path, [2]), 0);
    assert.equal(owner.childCount, 2, `resize root ${rootId} childCount`);
    assert.deepEqual([...owner.children.keys()], [1], `resize root ${rootId} pruned`);
  }

  // 93.3a grandchild array count on EXCALL front (keys 91..120 -> 121).
  assert.equal(
    await cmd(player, [65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 93, -1, 71, 93, 3]),
    121,
  );
  // 93.3b child array counts on front, EXCALL back and EXCALL front.
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, 3]), 54);
  assert.equal(await cmd(player, [65, -1, 1, 2, 2, -1, 40, 93, -1, 41, 93, 3]), 84);
  assert.equal(await cmd(player, [65, -1, 1, 1, 2, -1, 30, 93, -1, 31, 93, 3]), 74);

  // 96a nested (grandchild) select state via stage alias.
  const p96a = [49, -1, 1, 2, -1, 10, 93, -1, 11, 93, -1, 52, 96];
  assert.equal(await cmd(player, p96a), 0);
  assert.equal(objectAt(p96a).buttonState, 'select');
  assert.equal(objectAt(p96a).disabled, false);
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 52, 118]),
    3,
    '96 select reads back as 3',
  );

  // 97a nested grandchild disable states on story back/front stage aliases.
  for (const path of [
    [37, 2, -1, 20, 93, -1, 21, 93, -1, 62, 97],
    [49, -1, 1, 2, -1, 10, 93, -1, 11, 93, -1, 53, 97],
  ]) {
    assert.equal(await cmd(player, path), 0);
    const o = objectAt(path);
    assert.equal(o.disabled, true);
    assert.equal(o.buttonState, 'disable');
  }

  // 95a child normal state on story front.
  const p95a = [38, 2, -1, 10, 93, -1, 11, 95];
  assert.equal(await cmd(player, p95a), 0);
  assert.equal(objectAt(p95a).buttonState, 'normal');
  assert.equal(objectAt(p95a).disabled, false);
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 118]), 0);

  // 97b child disable states on EXCALL back and story back.
  for (const path of [
    [65, 2, 2, -1, 40, 93, -1, 42, 97],
    [37, 2, -1, 20, 93, -1, 22, 97],
  ]) {
    assert.equal(await cmd(player, path), 0);
    const o = objectAt(path);
    assert.equal(o.disabled, true);
    assert.equal(o.buttonState, 'disable');
  }

  // 98 child push_keep on story back.
  const p98 = [37, 2, -1, 20, 93, -1, 21, 98];
  assert.equal(await cmd(player, p98, [7]), 0);
  assert.equal(objectAt(p98).pushKeep, 7);
  assert.equal(await cmd(player, [37, 2, -1, 20, 93, -1, 21, 119]), 7);

  // 95b root normal states on story front and EXCALL front.
  for (const path of [
    [38, 2, -1, 10, 95],
    [65, 1, 2, -1, 30, 95],
  ]) {
    assert.equal(await cmd(player, path), 0);
    const o = objectAt(path);
    assert.equal(o.disabled, false);
    assert.equal(o.buttonState, 'normal');
  }

  // 96b root select states on all three root aliases.
  for (const path of [
    [65, 1, 2, -1, 30, 96],
    [38, 2, -1, 10, 96],
    [65, 2, 2, -1, 40, 96],
  ]) {
    assert.equal(await cmd(player, path), 0);
    const o = objectAt(path);
    assert.equal(o.disabled, false);
    assert.equal(o.buttonState, 'select');
  }

  // 97c root disable states on story front/back.
  for (const path of [
    [38, 2, -1, 10, 97],
    [37, 2, -1, 20, 97],
  ]) {
    assert.equal(await cmd(player, path), 0);
    const o = objectAt(path);
    assert.equal(o.disabled, true);
    assert.equal(o.buttonState, 'disable');
  }

  // 38.2.3 stage object count reads OBJECT.CNT config.
  assert.equal(await cmd(player, [38, 2, 3]), 72);

  // Cross-subsystem audio checkpoint + save/restore of button state and child vectors.
  assert.equal(await cmd(player, [42, 1], ['s8_b_bgm']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 's8_b_bgm');
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 's8_b_bgm');
  objectAt(p95a).buttonState = 'select';
  objectAt(p98).pushKeep = 99;
  objectAt([38, 2, -1, 10, 97]).buttonState = 'normal';
  objectAt([38, 2, -1, 10, 97]).disabled = false;
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(objectAt(p95a).buttonState, 'normal', '95a state restored');
  assert.equal(objectAt(p98).pushKeep, 7, '98 pushKeep restored');
  assert.equal(objectAt([38, 2, -1, 10, 97]).buttonState, 'disable', '97c state restored');
  assert.equal(objectAt([38, 2, -1, 10, 97]).disabled, true, '97c disabled restored');
  const restoredRoot = addressOf([38, 2, -1, 16, 93, 4]).parent;
  assert.equal(restoredRoot.childCount, 2, '93.4c root childCount restored');
  assert.deepEqual([...restoredRoot.children.keys()], [1], '93.4c root children restored');
});

test('w2l1s8 movie/number/event/button-result/stage-string families (cmd:37.2.-1.*.93.-1.*.121 cmd:37.2.-1.*.134 cmd:38.2.-1.*.93.-1.*.51.1 cmd:38.2.-1.*.93.-1.*.93.-1.*.124 cmd:49.-1.*.2.-1.*.93.-1.*.99) compose with movie playback, button groups, events, numbers, audio and save/restore', async () => {
  const {player, calls, display} = await makeW2L1S8Player();
  const objectAt = (path) => s8ObjectAt(player, path);

  // 99b depth-1 stage alias set_string on story front child 51.
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 51, 39], ['old99b', 1, 5, 6]),
    0,
  );
  const p99b = [49, -1, 1, 2, -1, 10, 93, -1, 51, 99];
  assert.equal(objectAt(p99b).text.value, 'old99b');
  assert.equal(await cmd(player, p99b, ['new99b']), 0);
  assert.equal(objectAt(p99b).text.value, 'new99b');
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 51, 135]), 'new99b');

  // 51.1 x_eve loop on story front child 13 preserves base x.
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 13, 51, 0], [120, 1000, 0, 0]),
    0,
  );
  const p51_1 = [38, 2, -1, 10, 93, -1, 13, 51, 1];
  assert.equal(await cmd(player, p51_1, [50, 200, 400, 10, 2]), 0);
  const o51 = objectAt(p51_1);
  const ev51 = o51.intEvents?.get('ch:51');
  assert.ok(ev51);
  assert.deepEqual(
    [ev51.mode, ev51.from, ev51.target, ev51.duration, ev51.delay, ev51.easing],
    [1, 50, 200, 400, 10, 2],
  );
  assert.equal(o51.x, 120, '51.1 loop preserves base x');

  // 134 set_number_param on story back root composes with number create 132.
  assert.equal(
    await cmd(player, [37, 2, -1, 20, 132], ['s8_digits', 1, 10, 20]),
    0,
  );
  const p134 = [37, 2, -1, 20, 134];
  const o134 = objectAt(p134);
  assert.equal(o134.type, 5);
  const numberBuilds = calls.numberGraphics.length;
  assert.equal(await cmd(player, p134, [4, 1, 1, 0, 2, 3]), 0);
  assert.deepEqual(
    [
      o134.number.ketaMax,
      o134.number.dispZero,
      o134.number.dispSign,
      o134.number.tumeruSign,
      o134.number.spaceMod,
      o134.number.space,
    ],
    [4, 1, 1, 0, 2, 3],
  );
  assert.equal(calls.numberGraphics.length, numberBuilds + 1);
  assert.equal(calls.numberGraphics.at(-1), 's8_digits');

  // 121 loop movie on story back child 23 via display playback stub.
  const p121 = [37, 2, -1, 20, 93, -1, 23, 121];
  assert.equal(await cmd(player, p121, ['s8_loop.omv', 1, 33, 44]), 0);
  const m121 = objectAt(p121);
  assert.equal(m121.type, 9);
  assert.equal(m121.name, 's8_loop.omv');
  assert.equal(m121.visible, true);
  assert.deepEqual([m121.x, m121.y], [33, 44]);
  assert.equal(m121.movieMeta.loop, true);
  assert.equal(m121.movie.loop, true);
  assert.equal(m121.movie.playing, true);
  assert.equal(calls.openMovies.at(-1), m121.movie);

  // 124 button result on story front grandchild 51 with button group/state edges.
  const p124 = [38, 2, -1, 10, 93, -1, 11, 93, -1, 51, 124];
  assert.equal(
    await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 51, 42], [71, 4, 1, 9]),
    0,
  );
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 51, 96]), 0);
  assert.equal(await cmd(player, p124), 3, '124 select state wins');
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 51, 95]), 0);
  const priorButtonState = display.buttonState;
  display.buttonState = (group, pressed) =>
    group === 4 ? (pressed ? 71 : -1) : -1;
  assert.equal(await cmd(player, p124), 2, '124 pushed -> 2');
  display.buttonState = (group, pressed) =>
    group === 4 ? (pressed ? -1 : 71) : -1;
  assert.equal(await cmd(player, p124), 1, '124 hovered -> 1');
  player.decisions.set(4, 71);
  assert.equal(await cmd(player, p124), 2, '124 decided -> 2');
  player.decisions.delete(4);
  display.buttonState = priorButtonState;
  player.mwndBtnTouchEnabled = false;
  assert.equal(await cmd(player, p124), 0, '124 touch gate -> 0');
  player.mwndBtnTouchEnabled = true;
  assert.equal(await cmd(player, [38, 2, -1, 10, 93, -1, 11, 93, -1, 51, 97]), 0);
  assert.equal(await cmd(player, p124), 4, '124 disabled -> 4');

  // Cross-subsystem audio checkpoint + save/restore across all five families.
  assert.equal(await cmd(player, [42, 1], ['s8_c_bgm']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 's8_c_bgm');
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 's8_c_bgm');
  objectAt(p99b).text.value = 'lost';
  objectAt(p134).number.ketaMax = 99;
  objectAt(p51_1).x = -5;
  objectAt(p121).movie = undefined;
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(objectAt(p99b).text.value, 'new99b', '99b text restored');
  assert.equal(objectAt(p134).number.ketaMax,4, '134 keta restored');
  assert.equal(objectAt(p51_1).x, 120, '51 base x restored');
  assert.equal(objectAt(p121).type, 9, '121 movie object restored');
  assert.equal(objectAt(p121).name, 's8_loop.omv', '121 movie name restored');
});
