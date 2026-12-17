import assert from 'node:assert/strict';
import test from 'node:test';
import {readSiglusBgmTable, SiglusAudio} from '../dist/engines/siglus/audio.js';
import {
  computeColorMatrix,
  parseButtonActionStates,
  parseButtonSe,
} from '../dist/engines/siglus/mwnd.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {SiglusJoypad} from '../dist/engines/siglus/joypad.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {MemoryStore} from '../dist/platform/store.js';

/**
 * Lane 2 slice 2: multi-subsystem interaction coverage for the remaining
 * stage.mwnd child receiver, filter-file and Gameexe button/BGM surfaces.
 * All paths are dispatched through the real SiglusPlayer property/command
 * delegates and the real mwnd/audio/object modules; display and audio IO
 * edges record observable state while save/restore, wipe promotion and
 * frame-action state transitions stay production code.
 */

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

const cmd = (player, path, args = [], named = []) =>
  player.command({path, args, named, scene: 'main', line: 1});
const prop = (player, path, value) => player.property(path, value);

async function saveRoundTrip(player) {
  const snap = JSON.parse(JSON.stringify(player.captureSave(false, false)));
  await player.restoreSave({...snap, waitsForInput: false});
  return snap;
}

// --- stage.object + wipe flags + save/load --------------------------------

// --- Lane 2 slice 2 targets ------------------------------------------------

function mockAudioConfig(t, configEntries = []) {
  const document = new EventTarget();
  class Context extends EventTarget {
    currentTime = 10;
    destination = {};
    sampleRate = 48000;
    state = 'running';
    createBuffer(channels, length, sampleRate) {
      const data = Array.from({length: channels}, () => new Float32Array(length));
      return {
        duration: length / sampleRate,
        length,
        numberOfChannels: channels,
        sampleRate,
        getChannelData: (index) => data[index],
      };
    }
    async decodeAudioData() {
      return this.createBuffer(1, 48000, 48000);
    }
    createBufferSource() {
      return {connect: (d) => d, disconnect() {}, start() {}, stop() {}};
    }
    createGain() {
      return {
        connect() {},
        disconnect() {},
        gain: {
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          cancelScheduledValues() {},
          cancelAndHoldAtTime() {},
        },
      };
    }
    async close() {}
  }
  for (const [name, value] of Object.entries({
    AudioContext: Context,
    document,
    location: {search: ''},
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
  }
  const audio = new SiglusAudio(
    new Map(),
    new Map(configEntries),
    {ownerDocument: document, dataset: {}},
    '',
  );
  t.after(() => audio.dispose());
  return audio;
}

test('stage.mwnd face properties (prop:38.3.-1.*.53.-1.*.2 prop:38.3.-1.*.53.-1.*.28 prop:38.3.-1.*.53.-1.*.31 prop:38.3.-1.*.53.-1.*.46 prop:38.3.-1.*.53.-1.*.57 prop:38.3.-1.*.53.-1.*.58 prop:38.3.-1.*.53.-1.*.59) clamp, feed the color matrix and survive save/load', async () => {
  const {player, calls} = makePlayer();
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 53, -1, 1, 49], [1, 1]),
    0,
    'face set_scale via stage.mwnd op53 delegation',
  );
  // Layer (prop 2) is a raw int32 store on the face receiver.
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 2], 9.9), 9, 'layer raw int32');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 2]), 9);
  // Color field clamps match the native [0,255] setters; blend clamps [0,4].
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 28], 300), 255, 'mono clamp');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 31], -3), 0, 'dark clamp low');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 31], 300), 255, 'dark clamp high');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 31], 40), 40, 'dark store');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 46], 99), 4, 'blend clamp');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 57], 260), 255, 'addR clamp');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 58], 2.9), 2, 'addG trunc');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 59], 70), 70, 'addB store');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 28]), 255);
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 31]), 40);
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 46]), 4);
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 57]), 255);
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 58]), 2);
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 59]), 70);
  // The clamped face color fields feed the shared compositor color matrix.
  const face = player.messageFaces.get(0).get(1);
  assert.deepEqual(
    {
      layer: face.layer,
      mono: face.colorProps.mono,
      dark: face.colorProps.dark,
      addR: face.colorProps.addR,
      addG: face.colorProps.addG,
      addB: face.colorProps.addB,
    },
    {layer: 9, mono: 255, dark: 40, addR: 255, addG: 2, addB: 70},
    'each face property lands on its exact object/colorProps field',
  );
  assert.equal(
    computeColorMatrix(face.colorProps),
    computeColorMatrix({mono: 255, dark: 40, addR: 255, addG: 2, addB: 70}),
    'face color props drive the color matrix',
  );
  // Save/restore carries the face receiver and all clamped fields through.
  assert.equal(prop(player, [38, 2, -1, 5, 2], 44), 44, 'front object layer for wipe');
  assert.equal(prop(player, [38, 2, -1, 5, 56], 1), 1, 'front wipe_copy');
  const snap = await saveRoundTrip(player);
  assert.ok(snap.messageFaces, 'message faces serialized');
  assert.equal(prop(player, [38, 2, -1, 5, 2]), 44, 'front object layer restored');
  assert.equal(prop(player, [38, 2, -1, 5, 56]), 1, 'front wipe_copy restored');
  prop(player, [38, 3, -1, 0, 53, -1, 1, 2], 3);
  prop(player, [38, 3, -1, 0, 53, -1, 1, 28], 0);
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 2]), 9, 'layer restored');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 28]), 255, 'mono restored');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 31]), 40, 'dark restored');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 46]), 4, 'blend restored');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 57]), 255, 'addR restored');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 58]), 2, 'addG restored');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 59]), 70, 'addB restored');
  // Wipe commits the stored front object through the real wipe path.
  await cmd(player, [7], [0, 0]);
  assert.equal(calls.wipeShow.length >= 1, true, 'wipe handed the committed page to the display');
});

test('stage.mwnd message object $sys_change_mark frame_action (cmd:38.3.-1.*.30.-1.*.52.1) arms patternCycle and dirties the mwnd layer', async () => {
  const {player} = makePlayer();
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 30, -1, 2, 38], ['ev.png', 1, 10, 20, 0]),
    0,
    'create message object through op30 delegation',
  );
  const obj = player.messageObjects.get(0).get(2);
  assert.ok(obj, 'message object 2 exists');
  player.messageObjectsDirty = false;
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 30, -1, 2, 52, 1], [0, '$sys_change_mark']),
    0,
    'frame_action op1 special mark form',
  );
  assert.deepEqual(
    {
      count: obj.patternCycle.count,
      duration: obj.patternCycle.duration,
      anchored: obj.patternCycle.anchored,
    },
    {count: 11, duration: 1000, anchored: true},
    'patternCycle uses the 11-step 1000ms front-stage cycle',
  );
  assert.equal(typeof obj.patternCycle.started, 'number');
  assert.equal(player.messageObjectsDirty, true, 'frame_action mark dirties message objects');
  // A save/restore round-trip preserves the underlying message object slot.
  await prop(player, [38, 3, -1, 0, 30, -1, 2, 3], 77);
  assert.equal(prop(player, [38, 3, -1, 0, 30, -1, 2, 3]), 77);
  const snap = await saveRoundTrip(player);
  assert.ok(snap.messageObjects, 'message objects serialized');
  assert.equal(prop(player, [38, 3, -1, 0, 30, -1, 2, 3]), 77, 'message object x restored');
});

test('stage.mwnd filter-file set/init chain (cmd:38.3.-1.*.81 cmd:38.3.-1.*.83 cmd:38.3.-1.*.82) restores the WAKU Gameexe default across save/load', async () => {
  const {player} = makePlayer({
    'MWND.000.WAKU_NO': '0',
    'WAKU.000.WAKU_FILE': '"waku_default"',
    'WAKU.000.FILTER_FILE': '"filter_default"',
  });
  const filterCalls = [];
  player.display.setMessageFilterFile = async (window, file) => {
    filterCalls.push([window, file]);
  };
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 83]),
    'filter_default',
    'get_filter_file Gameexe default',
  );
  assert.equal(await cmd(player, [38, 3, -1, 0, 81], ['custom_filter']), 0, 'set_filter_file');
  assert.deepEqual(filterCalls.at(-1), [0, 'custom_filter']);
  assert.equal(await cmd(player, [38, 3, -1, 0, 83]), 'custom_filter', 'set override read back');
  const snap = await saveRoundTrip(player);
  filterCalls.length = 0;
  await player.restoreSave({...snap, waitsForInput: false});
  assert.deepEqual(filterCalls.at(-1), [0, 'custom_filter'], 'restore replays the filter override');
  assert.equal(await cmd(player, [38, 3, -1, 0, 83]), 'custom_filter', 'override restored');
  assert.equal(await cmd(player, [38, 3, -1, 0, 82]), 0, 'init_filter_file drops override');
  assert.deepEqual(filterCalls.at(-1), [0, ''], 'init clears the display filter file');
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 83]),
    'filter_default',
    'get falls back to WAKU file',
  );
});

test('Gameexe BGM and fade config (gameexe:BGM.CNT gameexe:BGM.NNN gameexe:BGMFADE2.IN_START_TIME gameexe:BGMFADE2.IN_TIME_LEN gameexe:BGMFADE2.OUT_START_TIME gameexe:BGMFADE2.OUT_TIME_LEN) parse through the real audio module', (t) => {
  const table = readSiglusBgmTable(
    new Map([
      ['BGM.CNT', '71'],
      ['BGM.000', '"Bgm01A", "data/bgm01a", 0, 0, 0, "ogg"'],
    ]),
  );
  assert.equal(table.size, 1, 'BGM.CNT is not registered as a track');
  assert.equal(table.has('bgm.cnt'), false);
  assert.equal(table.get('bgm01a')?.[0], '"Bgm01A"', 'BGM.NNN keyed lower-case by quoted name');
  // Even a track-shaped BGM.CNT value is rejected: only BGM.<digits> rows register.
  const quotedCnt = readSiglusBgmTable(
    new Map([
      ['BGM.CNT', '"cnt_not_track", "data/cnt"'],
      ['BGM.000', '"Bgm01A", "data/bgm01a"'],
    ]),
  );
  assert.equal(quotedCnt.size, 1);
  assert.equal(quotedCnt.has('cnt_not_track'), false);

  const defaults = mockAudioConfig(t, []);
  assert.equal(defaults.bgmFadeInStart, 0);
  assert.equal(defaults.bgmFadeInLen, 0.5);
  assert.equal(defaults.bgmFadeOutStart, 0);
  assert.equal(defaults.bgmFadeOutLen, 0.5);

  const custom = mockAudioConfig(t, [
    ['BGMFADE2.IN_START_TIME', '125 ; start'],
    ['BGMFADE2.IN_TIME_LEN', '750'],
    ['BGMFADE2.OUT_START_TIME', '250'],
    ['BGMFADE2.OUT_TIME_LEN', '1000'],
    ['BGM.CNT', '71'],
    ['BGM.000', '"Bgm01A", "data/bgm01a", 0, 0, 0, "ogg"'],
  ]);
  assert.equal(custom.bgmFadeInStart, 0.125, 'IN_START_TIME 125ms');
  assert.equal(custom.bgmFadeInLen, 0.75, 'IN_TIME_LEN 750ms');
  assert.equal(custom.bgmFadeOutStart, 0.25, 'OUT_START_TIME 250ms');
  assert.equal(custom.bgmFadeOutLen, 1, 'OUT_TIME_LEN 1000ms');
  assert.equal(custom.hasBgmTrack('BGM01A'), true, 'BGM.NNN registered track is visible');
  assert.equal(custom.hasBgmTrack('cnt_not_track'), false, 'BGM.CNT is not a track');
});

test('Gameexe BUTTON.ACTION table (gameexe:BUTTON.ACTION.CNT gameexe:BUTTON.ACTION.NNN.NORMAL gameexe:BUTTON.ACTION.NNN.HIT gameexe:BUTTON.ACTION.NNN.PUSH gameexe:BUTTON.ACTION.NNN.DISABLE gameexe:BUTTON.ACTION.NNN.SELECT) parses distinct state records', () => {
  const config = new Map([
    ['BUTTON.ACTION.CNT', '1'],
    ['BUTTON.ACTION.005.NORMAL', '10, 1, 2, 200, 5, 6'],
    ['BUTTON.ACTION.005.HIT', '11, 3, 4, 201, 7, 8'],
    ['BUTTON.ACTION.005.PUSH', '12, 5, 6, 202, 9, 10'],
    ['BUTTON.ACTION.005.DISABLE', '15, 7, 8, 100, 11, 12'],
    ['BUTTON.ACTION.005.SELECT', '13, 9, 10, 203, 13, 14'],
  ]);
  const states = parseButtonActionStates(config, 5);
  assert.deepEqual(states.normal, {cutOffset: 10, dx: 1, dy: 2, alpha: 200, bright: 5, dark: 6});
  assert.deepEqual(states.hit, {cutOffset: 11, dx: 3, dy: 4, alpha: 201, bright: 7, dark: 8});
  assert.deepEqual(states.push, {cutOffset: 12, dx: 5, dy: 6, alpha: 202, bright: 9, dark: 10});
  assert.deepEqual(states.disable, {cutOffset: 15, dx: 7, dy: 8, alpha: 100, bright: 11, dark: 12});
  assert.deepEqual(states.select, {cutOffset: 13, dx: 9, dy: 10, alpha: 203, bright: 13, dark: 14});
  // CNT is a native capacity key and does not bound template lookup.
  assert.equal(parseButtonActionStates(config, 5).hit.cutOffset, 11);
});

test('Gameexe BUTTON.SE table (gameexe:BUTTON.SE.CNT gameexe:BUTTON.SE.NNN.HIT gameexe:BUTTON.SE.NNN.DECIDE) resolves hit/push/decide and drives Player system SE', async () => {
  const config = new Map([
    ['BUTTON.SE.CNT', '1'],
    ['BUTTON.SE.007.HIT', '10'],
    ['BUTTON.SE.007.PUSH', '20'],
    ['BUTTON.SE.007.DECIDE', '30'],
    ['SE.010', '"se10.wav"'],
    ['SE.020', '"se20.wav"'],
    ['SE.030', '"se30.wav"'],
  ]);
  assert.deepEqual(parseButtonSe(config, 7), {hit: 10, push: 20, decide: 30});
  // CNT is not an index bound: seIndex 7 resolves despite BUTTON.SE.CNT=1.
  assert.equal(parseButtonSe(config, 7).decide, 30);
  const {player} = makePlayer(Object.fromEntries(config));
  const played = [];
  player.audio.effectStart = (channel, name) => {
    played.push([channel, name]);
  };
  await SiglusPlayer.prototype.playButtonSound.call(player, 7, 'hit');
  await SiglusPlayer.prototype.playButtonSound.call(player, 7, 'push');
  await SiglusPlayer.prototype.playButtonSound.call(player, 7, 'decide');
  assert.deepEqual(played, [
    ['se', 'se10.wav'],
    ['se', 'se20.wav'],
    ['se', 'se30.wav'],
  ]);
});

// --- Lane 2 slice 1 targets ------------------------------------------------

test('stage.mwnd open animation state (cmd:38.3.-1.*.33 cmd:38.3.-1.*.42 cmd:38.3.-1.*.1) reads Gameexe defaults, init resets the time override, and op 1 joins the open wait', async () => {
  const {player} = makePlayer();
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 33]),
    222,
    'op 33 returns the default open time from MWND.000',
  );
  assert.equal(await cmd(player, [38, 3, -1, 0, 36]), 3, 'op 36 returns the default open type');
  assert.equal(await cmd(player, [38, 3, -1, 0, 34], [450]), 0, 'set open time override');
  assert.equal(await cmd(player, [38, 3, -1, 0, 37], [5]), 0, 'set open type override');
  assert.equal(await cmd(player, [38, 3, -1, 0, 47]), 450, 'active open time override');
  assert.equal(await cmd(player, [38, 3, -1, 0, 48]), 5, 'active open type override');
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 33]),
    222,
    'default getter ignores runtime overrides',
  );
  const snap = await saveRoundTrip(player);
  assert.ok(snap.messageOpenAnimations, 'open animation overrides serialized');
  assert.equal(await cmd(player, [38, 3, -1, 0, 47]), 450, 'open time override restored');
  assert.equal(await cmd(player, [38, 3, -1, 0, 48]), 5, 'open type override restored');
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 33]),
    222,
    'Gameexe default still read after restore',
  );
  assert.equal(await cmd(player, [38, 3, -1, 0, 42]), 0, 'init_open_anime_time');
  assert.deepEqual(
    player.messageOpenAnimations.get(0),
    {type: 5},
    'op 42 drops only the time override',
  );
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 47]),
    222,
    'active time falls back to Gameexe after init',
  );
  assert.equal(await cmd(player, [38, 3, -1, 0, 48]), 5, 'type override survives time init');
  await saveRoundTrip(player);
  assert.deepEqual(player.messageOpenAnimations.get(0), {type: 5});
  // op 1 (open with wait) joins the real open animation promise and passes
  // the active Gameexe+override animation tuple to the display edge.
  const openAnimations = [];
  let finishOpen;
  let settled = false;
  player.display.openMessage = (anime) => {
    openAnimations.push(anime);
    return new Promise((resolve) => {
      finishOpen = resolve;
    });
  };
  const waiting = cmd(player, [38, 3, -1, 0, 1]).then((value) => {
    settled = true;
    return value;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false, 'op 1 waits for the open animation promise');
  assert.deepEqual(
    openAnimations,
    [{type: 5, time: 222}],
    'op 1 sends the active open animation tuple',
  );
  finishOpen();
  assert.equal(await waiting, 0, 'op 1 returns 0 after the open animation completes');
  assert.equal(settled, true);
});

test('stage.mwnd button receiver state (prop:38.3.-1.*.32.-1.*.4 cmd:38.3.-1.*.32.-1.*.64.0 cmd:38.3.-1.*.32.-1.*.54.2 prop:38.3.-1.*.32.-1.*.54.-1.* cmd:38.3.-1.*.32.-1.*.112.-1.*.0) drives display offsets, events, and save/restore', async () => {
  const {player, calls} = makePlayer();
  assert.equal(
    prop(player, [38, 3, -1, 0, 32, -1, 2, 4], 77),
    77,
    'button property 4 stores through display',
  );
  assert.equal(prop(player, [38, 3, -1, 0, 32, -1, 2, 4]), 77, 'button property 4 reads back');
  // Resize the x_rep list (54.2), then write an element via 54.-1.*.
  calls.buttonOffsets.length = 0;
  assert.equal(await cmd(player, [38, 3, -1, 0, 32, -1, 2, 54, 2], [3]), 0, 'x_rep resize');
  assert.equal(player.messageButtonOffsets.get('0.2.54').length, 3, 'x_rep list length');
  assert.deepEqual(
    calls.buttonOffsets.at(-1),
    [0, 2, 'x', 0, undefined, 'rep'],
    'resize refreshes the display rep sum',
  );
  calls.buttonOffsets.length = 0;
  assert.equal(
    prop(player, [38, 3, -1, 0, 32, -1, 2, 54, -1, 1], 12.9),
    12,
    'x_rep element write truncates to int32',
  );
  assert.equal(player.messageButtonOffsets.get('0.2.54')[1], 12, 'x_rep element stored');
  assert.equal(prop(player, [38, 3, -1, 0, 32, -1, 2, 54, -1, 1]), 12, 'x_rep element reads back');
  assert.deepEqual(
    calls.buttonOffsets.at(-1),
    [0, 2, 'x', 12, undefined, 'rep'],
    'element write updates the display rep sum',
  );
  calls.buttonOffsets.length = 0;
  assert.equal(
    prop(player, [38, 3, -1, 0, 32, -1, 2, 54, -1, 3], 99),
    0,
    'out-of-range x_rep write returns 0',
  );
  assert.equal(
    player.messageButtonOffsets.get('0.2.54').length,
    3,
    'out-of-range x_rep write must not grow the list',
  );
  assert.equal(calls.buttonOffsets.length, 0, 'out-of-range x_rep write skips display update');
  // y-axis position event set (64.0), active check (64.5), and end (64.3).
  calls.buttonOffsets.length = 0;
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 32, -1, 2, 64, 0], [12.9, 250.7, -50.8, 1.9]),
    0,
    'y position event set',
  );
  assert.deepEqual(
    calls.buttonOffsets.at(-1),
    [
      0,
      2,
      'y',
      12,
      {
        duration: 250,
        delay: -50,
        easing: 'cubic-bezier(0.3333333333, 0, 0.6666666667, 0.3333333333)',
        fill: 'backwards',
      },
      undefined,
    ],
    'y event trims target/duration and keeps the signed delay',
  );
  const eventQueries = [];
  const previousActive = player.display.messageButtonPositionEventActive;
  const previousEnd = player.display.endMessageButtonPositionEvent;
  player.display.messageButtonPositionEventActive = (w, b, axis) => {
    eventQueries.push(['active', w, b, axis]);
    return 1;
  };
  player.display.endMessageButtonPositionEvent = (w, b, axis) => {
    eventQueries.push(['end', w, b, axis]);
  };
  assert.equal(await cmd(player, [38, 3, -1, 0, 32, -1, 2, 64, 5]), 1, 'y event active');
  assert.equal(await cmd(player, [38, 3, -1, 0, 32, -1, 2, 64, 3]), 0, 'y event end');
  assert.deepEqual(eventQueries, [
    ['active', 0, 2, 'y'],
    ['end', 0, 2, 'y'],
  ]);
  player.display.messageButtonPositionEventActive = previousActive;
  player.display.endMessageButtonPositionEvent = previousEnd;
  // 112.-1.*.0 x_rep_eve sets the x list slot and refreshes the display sum.
  calls.buttonOffsets.length = 0;
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 32, -1, 2, 112, -1, 1, 0], [7.9, 100.8, -50.7, 1.9]),
    0,
    'x_rep_eve slot set',
  );
  assert.equal(player.messageButtonOffsets.get('0.2.54')[1], 7, '112 writes the x list slot');
  assert.deepEqual(
    calls.buttonOffsets.at(-1),
    [
      0,
      2,
      'x',
      7,
      {
        duration: 100,
        delay: -50,
        easing: 'cubic-bezier(0.3333333333, 0, 0.6666666667, 0.3333333333)',
        fill: 'backwards',
      },
      'rep',
    ],
    '112 maps to the x list and keeps the signed delay',
  );
  const beforeNegative = calls.buttonOffsets.length;
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 32, -1, 2, 112, -1, -1, 0], [1]),
    0,
    'negative event slot is rejected',
  );
  assert.equal(
    calls.buttonOffsets.length,
    beforeNegative,
    'negative event slot skips display update',
  );
  // Save/restore round-trips messageButtonOffsets and replays display sums.
  const snap = await saveRoundTrip(player);
  assert.ok(snap.messageButtonOffsets, 'button offsets serialized');
  player.messageButtonOffsets.get('0.2.54')[1] = -5;
  calls.buttonOffsets.length = 0;
  await player.restoreSave({...snap, waitsForInput: false});
  const restoredList = player.messageButtonOffsets.get('0.2.54');
  assert.equal(restoredList.length, 3, 'x_rep list length restored');
  assert.equal(restoredList[1], 7, 'x_rep element restored');
  assert.ok(
    calls.buttonOffsets.some(
      (entry) =>
        entry[0] === 0 &&
        entry[1] === 2 &&
        entry[2] === 'x' &&
        entry[3] === 7 &&
        entry[5] === 'rep',
    ),
    'restore replays the display rep sum',
  );
});

test('stage.mwnd message object receiver (prop:38.3.-1.*.30.-1.*.1 prop:38.3.-1.*.30.-1.*.2 prop:38.3.-1.*.30.-1.*.27 cmd:38.3.-1.*.30.-1.*.174 cmd:38.3.-1.*.30.-1.*.35) creates, clamps, queries and frees through save/restore', async () => {
  const {player} = makePlayer();
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 30, -1, 2, 38], ['ev.png', 1, 10.9, 20.8, 0]),
    0,
    'create message object',
  );
  const obj = player.messageObjects.get(0).get(2);
  assert.ok(obj, 'message object slot 2 created');
  assert.deepEqual(
    {type: obj.type, name: obj.name, x: obj.x, y: obj.y, visible: obj.visible},
    {type: 2, name: 'ev.png', x: 10, y: 20, visible: true},
  );
  assert.equal(obj.frames[0].pattern, 0, 'frame decoded through display.objectGraphic');
  // pattern (property 1)
  player.messageObjectsDirty = false;
  assert.equal(
    prop(player, [38, 3, -1, 0, 30, -1, 2, 1], 5.9),
    5,
    'pattern property truncates to int32',
  );
  assert.equal(obj.pattern, 5);
  assert.equal(prop(player, [38, 3, -1, 0, 30, -1, 2, 1]), 5, 'pattern property reads back');
  assert.equal(player.messageObjectsDirty, true, 'pattern write dirties message objects');
  // layer (property 2)
  player.messageObjectsDirty = false;
  assert.equal(
    prop(player, [38, 3, -1, 0, 30, -1, 2, 2], 44.9),
    44,
    'layer property stores raw int32',
  );
  assert.equal(obj.layer, 44);
  assert.equal(prop(player, [38, 3, -1, 0, 30, -1, 2, 2]), 44, 'layer property reads back');
  assert.equal(obj.x, 10, 'layer write leaves x intact');
  assert.equal(player.messageObjectsDirty, true, 'layer write dirties message objects');
  // transparency (property 27) clamps to [0, 255]
  player.messageObjectsDirty = false;
  assert.equal(prop(player, [38, 3, -1, 0, 30, -1, 2, 27], 300), 255, 'transparency high clamp');
  assert.equal(obj.transparency, 255);
  assert.equal(prop(player, [38, 3, -1, 0, 30, -1, 2, 27], -7), 0, 'transparency low clamp');
  assert.equal(prop(player, [38, 3, -1, 0, 30, -1, 2, 27], 40), 40, 'transparency store');
  assert.equal(prop(player, [38, 3, -1, 0, 30, -1, 2, 27]), 40, 'transparency reads back');
  assert.equal(player.messageObjectsDirty, true, 'transparency write dirties message objects');
  // type query (174)
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 30, -1, 2, 174]),
    1,
    'type query reports drawable type 2',
  );
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 30, -1, 9, 174]),
    0,
    'missing message object type query is 0',
  );
  player.messageObjects.get(0).set(3, {...emptyDrawObject(), type: 0});
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 30, -1, 3, 174]),
    0,
    'typed type 0 object reports 0',
  );
  // Arm a real frame action, snapshot, then free the message object (35).
  player.game.pack.commandNames = ['cb_obj'];
  player.game.pack.commandScenes = [0];
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 30, -1, 2, 52, 1], [100, 'cb_obj']),
    0,
    'message object frame action start',
  );
  assert.ok(
    player.frameActions.has('38.3.-1.0.30.-1.2.52'),
    'frame action stored on message object path',
  );
  const snap = JSON.parse(JSON.stringify(player.captureSave(false, false)));
  assert.equal(await cmd(player, [38, 3, -1, 0, 30, -1, 2, 35]), 0, 'message object free');
  assert.equal(player.messageObjects.get(0).has(2), false, 'free removes message object slot');
  assert.equal(
    player.frameActions.has('38.3.-1.0.30.-1.2.52'),
    false,
    'free clears message object frame actions',
  );
  assert.equal(await cmd(player, [38, 3, -1, 0, 30, -1, 2, 174]), 0, 'freed slot type query is 0');
  // Restore brings back the pre-free object state.
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(prop(player, [38, 3, -1, 0, 30, -1, 2, 1]), 5, 'pattern restored');
  assert.equal(prop(player, [38, 3, -1, 0, 30, -1, 2, 2]), 44, 'layer restored');
  assert.equal(prop(player, [38, 3, -1, 0, 30, -1, 2, 27]), 40, 'transparency restored');
  assert.equal(await cmd(player, [38, 3, -1, 0, 30, -1, 2, 174]), 1, 'restored object type query');
});

test('stage.mwnd face receiver lifecycle (cmd:38.3.-1.*.53.-1.*.38 prop:38.3.-1.*.53.-1.*.0 prop:38.3.-1.*.53.-1.*.3 prop:38.3.-1.*.53.-1.*.4 prop:38.3.-1.*.53.-1.*.109 prop:38.3.-1.*.53.-1.*.145 cmd:38.3.-1.*.53.-1.*.35) creates, marks dirty and frees faces', async () => {
  const {player} = makePlayer();
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 53, -1, 2, 38], ['face.png', 1, 5.9, 6.8, 1.9]),
    0,
    'face create graphic',
  );
  const face = player.messageFaces.get(0).get(2);
  assert.ok(face, 'face slot 2 created');
  assert.deepEqual(
    {
      type: face.type,
      name: face.name,
      x: face.x,
      y: face.y,
      visible: face.visible,
      pattern: face.pattern,
    },
    {type: 2, name: 'face.png', x: 5, y: 6, visible: true, pattern: 1},
    'face create stores type/name/x/y/visible/pattern',
  );
  assert.equal(face.frames[1]?.pattern, 1, 'face frame decoded through display.objectGraphic');
  // visible property 0 toggles and marks message objects dirty
  player.messageObjectsDirty = false;
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 2, 0], 0), 0, 'face visible hide');
  assert.equal(face.visible, false);
  assert.equal(player.messageObjectsDirty, true, 'visible write dirties message objects');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 2, 0], 1), 1, 'face visible show');
  assert.equal(face.visible, true);
  // x/y raw int32 stores
  player.messageObjectsDirty = false;
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 2, 3], 12.9), 12, 'face x truncates');
  assert.equal(face.x, 12);
  assert.equal(player.messageObjectsDirty, true, 'x write dirties message objects');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 2, 4], 20.8), 20, 'face y truncates');
  assert.equal(face.y, 20);
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 2, 3]), 12, 'face x reads back');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 2, 4]), 20, 'face y reads back');
  // tonecurve_no (109) and mask (145) defaults/setters
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 2, 109]), -1, 'face tonecurve default');
  player.messageObjectsDirty = false;
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 2, 109], 3.9), 3, 'face tonecurve store');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 2, 109]), 3, 'face tonecurve reads back');
  assert.equal(player.messageObjectsDirty, true, 'tonecurve write dirties message objects');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 2, 145]), -1, 'face mask default');
  player.messageObjectsDirty = false;
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 2, 145], 17.9), 17, 'face mask store');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 2, 145]), 17, 'face mask reads back');
  assert.equal(player.messageObjectsDirty, true, 'mask write dirties message objects');
  // Save/restore preserves face properties
  const snap = JSON.parse(JSON.stringify(player.captureSave(false, false)));
  prop(player, [38, 3, -1, 0, 53, -1, 2, 3], 1);
  prop(player, [38, 3, -1, 0, 53, -1, 2, 4], 2);
  prop(player, [38, 3, -1, 0, 53, -1, 2, 109], 99);
  prop(player, [38, 3, -1, 0, 53, -1, 2, 145], 88);
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 2, 0]), 1, 'face visible restored');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 2, 3]), 12, 'face x restored');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 2, 4]), 20, 'face y restored');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 2, 109]), 3, 'face tonecurve restored');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 2, 145]), 17, 'face mask restored');
  assert.equal(await cmd(player, [38, 3, -1, 0, 53, -1, 2, 35]), 0, 'face free');
  assert.equal(player.messageFaces.get(0).has(2), false, 'face free drops the slot');
});

test('stage.mwnd face rep lists (cmd:38.3.-1.*.53.-1.*.54.2 cmd:38.3.-1.*.53.-1.*.63.2 prop:38.3.-1.*.53.-1.*.54.-1.* prop:38.3.-1.*.53.-1.*.63.-1.*) resize, store elements, clear events and survive save/load', async () => {
  const {player} = makePlayer();
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 53, -1, 1, 38], ['face_rep.png', 1, 0, 0, 0]),
    0,
    'create face for rep lists',
  );
  const face = player.messageFaces.get(0).get(1);
  assert.equal(await cmd(player, [38, 3, -1, 0, 53, -1, 1, 54, 2], [2.9]), 0, 'face x_rep resize');
  assert.equal(face.positionOffsets.x.length, 2, 'x_rep resize truncates to int32 count');
  assert.equal(face.positionOffsets.y, undefined, 'x_rep resize leaves y list untouched');
  assert.equal(await cmd(player, [38, 3, -1, 0, 53, -1, 1, 63, 2], [3.7]), 0, 'face y_rep resize');
  assert.equal(face.positionOffsets.y.length, 3, 'y_rep resize truncates to int32 count');
  assert.equal(face.positionOffsets.x.length, 2, 'y_rep resize leaves x list untouched');
  // Property 54.-1.* stores x rep elements; index === length is out of range.
  player.messageObjectsDirty = false;
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 54, -1, 1], 42.9), 42, 'x_rep element store');
  assert.equal(face.positionOffsets.x[1], 42, 'x_rep element written to x list');
  assert.equal(face.positionOffsets.y[1] ?? 0, 0, 'x_rep element does not touch y list');
  assert.equal(player.messageObjectsDirty, true, 'x_rep write dirties message objects');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 54, -1, 1]), 42, 'x_rep element reads back');
  assert.equal(
    prop(player, [38, 3, -1, 0, 53, -1, 1, 54, -1, 2], 99),
    0,
    'x_rep out-of-range write rejected',
  );
  assert.equal(face.positionOffsets.x.length, 2, 'x_rep out-of-range write does not grow list');
  // Property 63.-1.* stores y rep elements; out-of-range reads return 0.
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 63, -1, 1], 77.8), 77, 'y_rep element store');
  assert.equal(face.positionOffsets.y[1], 77, 'y_rep element written to y list');
  assert.equal(face.positionOffsets.x[1], 42, 'y_rep element leaves x list untouched');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 63, -1, 1]), 77, 'y_rep element reads back');
  assert.equal(
    prop(player, [38, 3, -1, 0, 53, -1, 1, 63, -1, 5]),
    0,
    'y_rep out-of-range read is 0',
  );
  // An active x_rep event on slot 1 is cleared by the 54.-1.* write.
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 53, -1, 1, 112, -1, 1, 0], [5, 100, 0, 0]),
    0,
    'x_rep_eve set on face',
  );
  assert.ok(face.offsetEvents?.x?.has(1), 'face x_rep event armed');
  assert.equal(
    prop(player, [38, 3, -1, 0, 53, -1, 1, 54, -1, 1], 21.9),
    21,
    'x_rep write clears slot event',
  );
  assert.equal(face.positionOffsets.x[1], 21, 'x_rep updated after event clear');
  assert.equal(face.offsetEvents.x.has(1), false, 'x_rep write deletes the slot event');
  // Save/restore round-trips both rep lists and their elements.
  const snap = await saveRoundTrip(player);
  assert.ok(snap.messageFaces, 'message faces serialized');
  const restored = player.messageFaces.get(0).get(1);
  assert.equal(restored.positionOffsets.x.length, 2, 'x_rep length restored');
  assert.equal(restored.positionOffsets.x[1], 21, 'x_rep element restored');
  assert.equal(restored.positionOffsets.y.length, 3, 'y_rep length restored');
  assert.equal(restored.positionOffsets.y[1], 77, 'y_rep element restored');
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 54, -1, 1]), 21);
  assert.equal(prop(player, [38, 3, -1, 0, 53, -1, 1, 63, -1, 1]), 77);
});
