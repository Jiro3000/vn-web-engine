import assert from 'node:assert/strict';
import test from 'node:test';
import {readSiglusBgmTable, SiglusAudio} from '../dist/engines/siglus/audio.js';
import {
  executeSiglusMsgbkCommand,
  siglusMessageBackSaveInterval,
  siglusShouldCaptureHistoryPoint,
} from '../dist/engines/siglus/backlog-state.js';
import {
  joypadDirectionConsume,
  joypadDirectionState,
  joypadModeActive,
  joypadShortcut,
} from '../dist/engines/siglus/cursor-shortcuts.js';
import {
  computeColorMatrix,
  parseButtonActionStates,
  parseButtonSe,
  parseEmojiTable,
  parseIconConfig,
  parseNumbers,
} from '../dist/engines/siglus/mwnd.js';
import {SiglusDisplay} from '../dist/engines/siglus/display.js';
import {siglusUpdateWaitIcon} from '../dist/engines/siglus/display-mwnd.js';
import {siglusPrepareFonts} from '../dist/engines/siglus/display-message-flow.js';
import {
  siglusDisplayPrepare,
  siglusDisplayPrepareWakuLayers,
  siglusDisplayTableColor,
} from '../dist/engines/siglus/display-message-text.js';
import {siglusShowHistory} from '../dist/engines/siglus/display-ui.js';
import {
  measureSiglusFlick,
  SiglusFlickSampler,
  siglusFlickScene,
} from '../dist/engines/siglus/flick.js';
import {siglusFrameActionState} from '../dist/engines/siglus/frame-actions.js';
import {resolveSiglusJoypadControlMode} from '../dist/engines/siglus/input-state.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {SiglusJoypad} from '../dist/engines/siglus/joypad.js';
import {openSiglusGame} from '../dist/engines/siglus/player-bootstrap.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {siglusEffectProperty} from '../dist/engines/siglus/screen-effects.js';
import {siglusInitDefaults, systemOptions} from '../dist/engines/siglus/syscom-state.js';
import {xorCycle} from '../dist/formats/siglus/compression.js';
import {configXor} from '../dist/formats/siglus/tables.js';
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

// --- Lane 2 slice 3 targets ------------------------------------------------

test('Gameexe BUTTON.SE.NNN.PUSH resolves the PUSH row into Player.playButtonSound and the audio SE channel', async () => {
  const {player} = makePlayer({
    'BUTTON.SE.CNT': '1',
    'BUTTON.SE.007.HIT': '10',
    'BUTTON.SE.007.PUSH': '20',
    'BUTTON.SE.007.DECIDE': '30',
    'SE.010': '"se10.wav"',
    'SE.020': '"se20.wav"',
    'SE.030': '"se30.wav"',
  });
  assert.deepEqual(parseButtonSe(player.game.config, 7), {hit: 10, push: 20, decide: 30});
  const played = [];
  player.audio.effectStart = (channel, name) => played.push([channel, name]);
  await SiglusPlayer.prototype.playButtonSound.call(player, 7, 'push');
  await SiglusPlayer.prototype.playButtonSound.call(player, 7, 'hit');
  await SiglusPlayer.prototype.playButtonSound.call(player, 7, 'decide');
  assert.deepEqual(
    played,
    [
      ['se', 'se20.wav'],
      ['se', 'se10.wav'],
      ['se', 'se30.wav'],
    ],
    'gameexe:BUTTON.SE.NNN.PUSH selects the PUSH sound, distinct from HIT/DECIDE',
  );
});

test('Gameexe system-menu scene keys (gameexe:CANCEL_SCENE) dispatch through Player.callSystemScene into the VM stack', async () => {
  const {player} = makePlayer({
    CANCEL_SCENE: '"sys_cancel", 5',
    SAVE_SCENE: '"sys_save", 3',
    LOAD_SCENE: '"sys_load", 2',
    CONFIG_SCENE: '"sys_config", 1',
  });
  const scenes = [];
  const inputFlags = [];
  player.vm.callScene = async (scene, entry) => {
    scenes.push([scene, entry]);
  };
  player.display.setSystemInput = (value) => inputFlags.push(value);
  assert.equal(await cmd(player, [63, 0]), 0);
  assert.equal(await cmd(player, [63, 1]), 0);
  assert.equal(await cmd(player, [63, 2]), 0);
  assert.equal(await cmd(player, [63, 3]), 0);
  assert.deepEqual(scenes, [
    ['sys_cancel', 5],
    ['sys_save', 3],
    ['sys_load', 2],
    ['sys_config', 1],
  ]);
  assert.deepEqual(
    inputFlags,
    [true, false, true, false, true, false, true, false],
    'each system scene enters and leaves EXCALL input state',
  );
  assert.equal(player.systemCallDepth, 0);
  // An absent CANCEL_SCENE key is a handled no-op (never a throw or call).
  const missing = makePlayer({});
  let called = false;
  missing.player.vm.callScene = async () => {
    called = true;
  };
  assert.equal(await cmd(missing.player, [63, 0]), 0);
  assert.equal(called, false);
});

test('Gameexe CHRKOE.NNN groups (gameexe:CHRKOE.NNN) parse into SiglusAudio and drive syscom chrkoe 143..145/186..188', async (t) => {
  const entries = [
    ['CHRKOE.CNT', '4'],
    ['CHRKOE.001', '"Hero", 1, "", 1, 180, (10, 11)'],
    ['CHRKOE.002', '"Muted", 1, "", 0, 200, (10)'],
    ['CHRKOE.003', '"Clip", 1, "", 1, 999, (12)'],
  ];
  const audio = mockAudioConfig(t, entries);
  assert.equal(audio.characterGroupCount, 4);
  assert.equal(audio.characterEnabled(1), true, 'CHRKOE.NNN nonzero enabled default');
  assert.equal(audio.characterEnabled(2), false, 'CHRKOE.NNN zero enabled default');
  assert.equal(audio.characterLevel(1), 180);
  assert.equal(audio.characterLevel(3), 255, 'CHRKOE.NNN level clamps [0,255]');
  const {player} = makePlayer(Object.fromEntries(entries));
  player.audio = audio;
  assert.equal(await cmd(player, [63, 145], [1]), 1);
  assert.equal(await cmd(player, [63, 188], [1]), 180);
  assert.equal(await cmd(player, [63, 143], [1, 0]), 0);
  assert.equal(await cmd(player, [63, 145], [1]), 0);
  assert.equal(await cmd(player, [63, 144], [1]), 0, 'chrkoe init drops runtime switch override');
  assert.equal(await cmd(player, [63, 145], [1]), 1, 'init restores CHRKOE.NNN enabled default');
  assert.equal(await cmd(player, [63, 186], [1, 77]), 0);
  assert.equal(await cmd(player, [63, 188], [1]), 77);
  assert.equal(await cmd(player, [63, 187], [1]), 0, 'chrkoe init drops runtime level override');
  assert.equal(await cmd(player, [63, 188], [1]), 180, 'init restores CHRKOE.NNN level default');
});

test('Gameexe COLOR_TABLE (gameexe:COLOR_TABLE.CNT gameexe:COLOR_TABLE.NNN) resolves palette entries without CNT bounds through Display.tableColor', () => {
  const {player} = makePlayer({
    'COLOR_TABLE.CNT': '1',
    'COLOR_TABLE.007': '10, 20, 30',
    'COLOR_TABLE.8': '1, 2, 3',
    'COLOR_TABLE.009': 'bad',
  });
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {
    config: player.game.config,
  });
  assert.equal(display.tableColor(7), 'rgb(10,20,30)', 'zero-padded COLOR_TABLE.007 first');
  assert.equal(display.tableColor(8), 'rgb(1,2,3)', 'unpadded COLOR_TABLE.8 fallback');
  assert.equal(display.tableColor(9), undefined, 'malformed COLOR_TABLE.NNN entry');
  assert.equal(display.tableColor(10), undefined);
  assert.equal(display.tableColor(-1), undefined, 'negative index rejected before lookup');
  assert.equal(
    siglusDisplayTableColor({config: player.game.config}, 7),
    'rgb(10,20,30)',
    'COLOR_TABLE.CNT=1 must not bound dynamic palette lookup',
  );
});

test('Gameexe CONFIG.BGMFADE_ONOFF and CONFIG.BGMFADE_VOLUME (gameexe:CONFIG.BGMFADE_ONOFF gameexe:CONFIG.BGMFADE_VOLUME) initialize voice-duck defaults and drive syscom 94..98/106', async () => {
  const empty = siglusInitDefaults(new Map());
  assert.equal(empty.playbackDefaults.voiceDuckEnabled, true, 'BGMFADE_ONOFF preset 1');
  assert.equal(empty.playbackDefaults.voiceDuckLevel, 192, 'VOLUME preset 192');
  const onoff = (raw) =>
    siglusInitDefaults(new Map(raw === undefined ? [] : [['CONFIG.BGMFADE_ONOFF', raw]]))
      .playbackDefaults.voiceDuckEnabled;
  assert.equal(onoff(undefined), true);
  assert.equal(onoff('0'), false);
  assert.equal(onoff('2'), true, 'setne nonzero');
  const volume = (raw) =>
    siglusInitDefaults(new Map([['CONFIG.BGMFADE_VOLUME', raw]])).playbackDefaults
      .voiceDuckLevel;
  assert.equal(volume('204'), 204);
  assert.equal(volume('255'), 255);
  assert.equal(volume('256'), 192, 'out-of-range value retains preset 192');
  assert.equal(volume('-1'), 192);

  const {player, calls} = makePlayer({
    'CONFIG.BGMFADE_ONOFF': '0',
    'CONFIG.BGMFADE_VOLUME': '204',
  });
  const init = siglusInitDefaults(player.game.config);
  player.playbackDefaults = {...init.playbackDefaults};
  player.playback = {...init.playbackDefaults};
  assert.equal(await cmd(player, [63, 96]), 204);
  assert.equal(await cmd(player, [63, 98]), 0, 'BGMFADE_ONOFF=0 disables voice ducking');
  calls.voiceDuck.length = 0;
  assert.equal(await cmd(player, [63, 97], [1]), 0);
  assert.equal(calls.voiceDuck.at(-1), 204, 'enabling ducking applies configured level');
  assert.equal(await cmd(player, [63, 98]), 1);
  calls.voiceDuck.length = 0;
  assert.equal(await cmd(player, [63, 94], [300]), 0);
  assert.equal(await cmd(player, [63, 96]), 255, 'syscom 94 clamps [0..255]');
  assert.equal(calls.voiceDuck.at(-1), 255);
  assert.equal(await cmd(player, [63, 95]), 0);
  assert.equal(await cmd(player, [63, 96]), 204, 'syscom 95 restores BGMFADE_VOLUME default');
  calls.voiceDuck.length = 0;
  assert.equal(await cmd(player, [63, 106]), 0);
  assert.equal(await cmd(player, [63, 98]), 0, 'syscom 106 restores BGMFADE_ONOFF default');
  assert.equal(calls.voiceDuck.at(-1), 255, 'disabled ducking settles at 255');
  const stored = JSON.parse(globalThis.localStorage.getItem(player.game.saveKey + ':options'));
  assert.equal(stored.playback.voiceDuckEnabled, false);
  assert.equal(stored.playback.voiceDuckLevel, 204);
});

test('Gameexe CONFIG.FILTER_COLOR parses through parseNumbers and drives syscom filter set/reset 82..93 and Display.setMessageFilter', async () => {
  const {player} = makePlayer({'CONFIG.FILTER_COLOR': '056, 099, 190, 204'});
  const defaults = parseNumbers(player.game.config, 'CONFIG.FILTER_COLOR', [0, 0, 0, 128]);
  assert.deepEqual(defaults, [56, 99, 190, 204]);
  assert.deepEqual(
    parseNumbers(
      new Map([['CONFIG.FILTER_COLOR', '10, 20']]),
      'CONFIG.FILTER_COLOR',
      [0, 0, 0, 128],
    ),
    [0, 0, 0, 128],
    'partial CONFIG.FILTER_COLOR retains every preset component',
  );
  assert.deepEqual(
    parseNumbers(new Map(), 'CONFIG.FILTER_COLOR', [0, 0, 0, 128]),
    [0, 0, 0, 128],
  );
  player.filterDefaults = [...defaults];
  player.filterColor = [...defaults];
  const filters = [];
  player.display.setMessageFilter = (color) => filters.push([...color]);
  assert.equal(await cmd(player, [63, 84]), 56);
  assert.equal(await cmd(player, [63, 91]), 99);
  assert.equal(await cmd(player, [63, 92]), 190);
  assert.equal(await cmd(player, [63, 93]), 204);
  assert.equal(await cmd(player, [63, 82], [42]), 0);
  assert.deepEqual(player.filterColor, [42, 99, 190, 204]);
  assert.deepEqual(filters.at(-1), [42, 99, 190, 204]);
  assert.equal(await cmd(player, [63, 83]), 0);
  assert.equal(await cmd(player, [63, 84]), 56, 'reset restores CONFIG.FILTER_COLOR red');
  assert.deepEqual(filters.at(-1), [56, 99, 190, 204]);
  assert.equal(await cmd(player, [63, 85], [1]), 0);
  assert.equal(await cmd(player, [63, 86], [2]), 0);
  assert.equal(await cmd(player, [63, 87], [3]), 0);
  assert.equal(await cmd(player, [63, 88]), 0);
  assert.equal(await cmd(player, [63, 89]), 0);
  assert.equal(await cmd(player, [63, 90]), 0);
  assert.deepEqual(player.filterColor, [56, 99, 190, 204]);
  const stored = JSON.parse(globalThis.localStorage.getItem(player.game.saveKey + ':options'));
  assert.deepEqual(stored.filter, [56, 99, 190, 204]);
});

test('Gameexe CONFIG.FONT.NAME and CONFIG.FONT.TYPE (gameexe:CONFIG.FONT.NAME gameexe:CONFIG.FONT.TYPE) drive display prepare and keep TYPE non-runtime', async () => {
  const config = new Map([
    ['CONFIG.FONT.NAME', '"CustomFont"'],
    ['CONFIG.FONT.TYPE', '1'],
  ]);
  const prepared = {};
  const state = {
    config,
    prepareToneCurves: async () => {},
    prepareFonts: async () => {},
    prepareWakuLayers: async () => {},
    prepareFrameActions: async () => {},
    setMessageFont: (name) => {
      prepared.font = name;
    },
    selectMessageWindow: (index) => {
      prepared.window = index;
    },
  };
  await siglusDisplayPrepare(state);
  assert.equal(prepared.font, 'CustomFont', 'quoted CONFIG.FONT.NAME drives setMessageFont');
  assert.equal(prepared.window, 0, 'MWND.DEFAULT_MWND_NO default selects window 0');
  assert.deepEqual(
    siglusInitDefaults(new Map([['CONFIG.FONT.TYPE', '1']])),
    siglusInitDefaults(new Map()),
    'CONFIG.FONT.TYPE has no runtime consumer',
  );
  const withMode = siglusInitDefaults(
    new Map([
      ['CONFIG.WINDOW_MODE', '1'],
      ['CONFIG.FONT.TYPE', '1'],
    ]),
  );
  const withoutType = siglusInitDefaults(new Map([['CONFIG.WINDOW_MODE', '1']]));
  assert.equal(withMode.fullscreen, true);
  assert.deepEqual(
    withMode,
    withoutType,
    'CONFIG.FONT.TYPE must not alter fullscreen/font/playback defaults',
  );
});

test('Gameexe CONFIG.FONT.FUTOKU and CONFIG.FONT.SHADOW (gameexe:CONFIG.FONT.FUTOKU gameexe:CONFIG.FONT.SHADOW) initialize font defaults and drive syscom 296..308', async () => {
  const defaults = siglusInitDefaults(new Map());
  assert.equal(defaults.fontBold, false);
  assert.equal(defaults.fontShadow, 2);
  const bold = (raw) =>
    siglusInitDefaults(new Map(raw === undefined ? [] : [['CONFIG.FONT.FUTOKU', raw]])).fontBold;
  assert.equal(bold(undefined), false);
  assert.equal(bold('0'), false);
  assert.equal(bold('2'), true, 'setne nonzero');
  assert.equal(bold('abc'), false);
  const shadow = (raw) =>
    siglusInitDefaults(new Map([['CONFIG.FONT.SHADOW', raw]])).fontShadow;
  assert.equal(shadow('0'), 0);
  assert.equal(shadow('3'), 3);
  assert.equal(shadow('5'), 2, 'out-of-range shadow retains preset 2');
  assert.equal(shadow('-1'), 2);
  assert.equal(shadow('2abc'), 2);

  const {player} = makePlayer({
    'CONFIG.FONT.FUTOKU': '2',
    'CONFIG.FONT.SHADOW': '3',
  });
  const init = siglusInitDefaults(player.game.config);
  player.defaultMessageFont = {
    name: 'Font',
    bold: init.fontBold,
    shadow: init.fontShadow,
    showProportional: false,
  };
  player.messageFont = {...player.defaultMessageFont};
  const applied = [];
  player.display.setMessageFont = (name, boldValue, shadowValue) =>
    applied.push([name, boldValue, shadowValue]);
  assert.equal(await cmd(player, [63, 307]), 1);
  assert.equal(await cmd(player, [63, 308]), 3);
  assert.equal(await cmd(player, [63, 296], [0]), 0);
  assert.equal(await cmd(player, [63, 307]), 0);
  assert.deepEqual(applied.at(-1), ['Font', false, 3]);
  assert.equal(await cmd(player, [63, 298]), 0);
  assert.equal(await cmd(player, [63, 307]), 1, 'syscom 298 restores FUTOKU bold default');
  assert.equal(await cmd(player, [63, 297], [1]), 0);
  assert.equal(await cmd(player, [63, 308]), 1);
  assert.equal(await cmd(player, [63, 299]), 0);
  assert.equal(await cmd(player, [63, 308]), 3, 'syscom 299 restores SHADOW default');
  assert.deepEqual(applied.at(-1), ['Font', true, 3]);
});

test('Gameexe CONFIG.GLOBAL_EXTRA_SWITCH.NNN.ONOFF (gameexe:CONFIG.GLOBAL_EXTRA_SWITCH.NNN.ONOFF) setne defaults drive syscom 14/15/17 and frame-action gating', async () => {
  const {player} = makePlayer({
    'CONFIG.GLOBAL_EXTRA_SWITCH.000.ONOFF': '0',
    'CONFIG.GLOBAL_EXTRA_SWITCH.001.ONOFF': '2',
    'CONFIG.GLOBAL_EXTRA_SWITCH.003.ONOFF': '-1',
    'CONFIG.GLOBAL_EXTRA_SWITCH.004.ONOFF': '1',
  });
  assert.equal(await cmd(player, [63, 17], [0]), 0);
  assert.equal(await cmd(player, [63, 17], [1]), 1, 'setne ignores trailing value');
  assert.equal(await cmd(player, [63, 17], [3]), 1, 'negative nonzero is on');
  assert.equal(await cmd(player, [63, 17], [4]), 0, 'slot >= fixed vector size 4');
  assert.equal(await cmd(player, [63, 17], [-1]), 0);
  const action = (stateValue) => ({
    id: 1,
    sound: 0,
    type: 'global_switch',
    state: stateValue,
    slot: 1,
    call: 'x',
  });
  assert.equal(siglusFrameActionState(player, action(1), false), 'enabled');
  assert.equal(siglusFrameActionState(player, action(0), false), 'hidden');
  assert.equal(await cmd(player, [63, 14], [1, 0]), 0);
  assert.equal(await cmd(player, [63, 17], [1]), 0);
  assert.equal(siglusFrameActionState(player, action(1), false), 'hidden');
  assert.equal(siglusFrameActionState(player, action(0), false), 'enabled');
  let stored = JSON.parse(globalThis.localStorage.getItem(player.game.saveKey + ':options'));
  assert.deepEqual(stored.globalExtraSwitches, {'1': false});
  assert.equal(await cmd(player, [63, 15], [1]), 0);
  assert.equal(await cmd(player, [63, 17], [1]), 1);
  assert.equal(siglusFrameActionState(player, action(1), false), 'enabled');
  stored = JSON.parse(globalThis.localStorage.getItem(player.game.saveKey + ':options'));
  assert.deepEqual(stored.globalExtraSwitches, {});
  assert.equal(await cmd(player, [63, 14], [4, 1]), 0);
  assert.equal(player.globalExtraSwitches.has(4), false, 'out-of-range set is a no-op');
});

test('Gameexe CONFIG.MESSAGE_CHRCOLOR.ONOFF (gameexe:CONFIG.MESSAGE_CHRCOLOR.ONOFF) setne read via Player.systemOption and options persistence', async () => {
  const {player} = makePlayer({'CONFIG.MESSAGE_CHRCOLOR.ONOFF': '2'});
  const read = () =>
    SiglusPlayer.prototype.systemOption.call(player, 'MESSAGE_CHRCOLOR_ONOFF');
  assert.equal(read(), true);
  player.game.config.set('CONFIG.MESSAGE_CHRCOLOR.ONOFF', '01');
  assert.equal(read(), true);
  player.game.config.set('CONFIG.MESSAGE_CHRCOLOR.ONOFF', '0');
  assert.equal(read(), false);
  player.game.config.set('CONFIG.MESSAGE_CHRCOLOR.ONOFF', '4294967296');
  assert.equal(read(), false, '%d wraps to 0 before setne');
  player.game.config.delete('CONFIG.MESSAGE_CHRCOLOR.ONOFF');
  player.game.config.set('CONFIG.MESSAGE_CHRCOLOR_ONOFF', '1');
  assert.equal(read(), true, 'underscore fallback key');
  player.options.set('MESSAGE_CHRCOLOR_ONOFF', false);
  assert.equal(read(), false, 'runtime option wins over config');
  player.options.delete('MESSAGE_CHRCOLOR_ONOFF');
  player.game.config.set('CONFIG.MESSAGE_CHRCOLOR.ONOFF', '1');
  assert.equal(read(), true);
  SiglusPlayer.prototype.setSystemOption.call(player, 'MESSAGE_CHRCOLOR_ONOFF', false);
  assert.equal(read(), false);
  let stored = JSON.parse(globalThis.localStorage.getItem(player.game.saveKey + ':options'));
  assert.equal(stored.MESSAGE_CHRCOLOR_ONOFF, false);
  SiglusPlayer.prototype.setSystemOption.call(player, 'MESSAGE_CHRCOLOR_ONOFF', undefined);
  assert.equal(read(), true, 'clearing the override falls back to config');
  stored = JSON.parse(globalThis.localStorage.getItem(player.game.saveKey + ':options'));
  assert.equal(Object.hasOwn(stored, 'MESSAGE_CHRCOLOR_ONOFF'), false);
  assert.deepEqual(
    systemOptions.find((row) => row[0] === 'MESSAGE_CHRCOLOR_ONOFF'),
    ['MESSAGE_CHRCOLOR_ONOFF', -1, -1, -1],
    'syscom table sentinel: no script set/get member',
  );
});

test('Gameexe CONFIG.MESSAGE_SPEED and CONFIG.MESSAGE_SPEED_NOWAIT.ONOFF (gameexe:CONFIG.MESSAGE_SPEED gameexe:CONFIG.MESSAGE_SPEED_NOWAIT.ONOFF) initialize playback defaults and drive syscom 46..50/107', async () => {
  const empty = siglusInitDefaults(new Map()).playbackDefaults;
  assert.equal(empty.messageSpeed, 20);
  assert.equal(empty.messageNowait, false);
  const raw = siglusInitDefaults(
    new Map([
      ['CONFIG.MESSAGE_SPEED', '150abc'],
      ['CONFIG.MESSAGE_SPEED_NOWAIT.ONOFF', '2'],
    ]),
  ).playbackDefaults;
  assert.equal(raw.messageSpeed, 150, 'raw loader store, not clamped to 100');
  assert.equal(raw.messageNowait, true);
  assert.equal(
    siglusInitDefaults(new Map([['CONFIG.MESSAGE_SPEED_NOWAIT.ONOFF', '4294967296']]))
      .playbackDefaults.messageNowait,
    false,
    '%d wraps to 0 before setne',
  );
  const {player} = makePlayer({
    'CONFIG.MESSAGE_SPEED': '150',
    'CONFIG.MESSAGE_SPEED_NOWAIT.ONOFF': '2',
  });
  const init = siglusInitDefaults(player.game.config);
  player.playbackDefaults = {...init.playbackDefaults};
  player.playback = {...init.playbackDefaults};
  assert.equal(await cmd(player, [63, 48]), 150);
  assert.equal(await cmd(player, [63, 50]), 1);
  assert.equal(await cmd(player, [63, 46], [300]), 0);
  assert.equal(await cmd(player, [63, 48]), 100, 'syscom 46 clamps [0..100]');
  assert.equal(await cmd(player, [63, 47]), 0);
  assert.equal(
    await cmd(player, [63, 48]),
    150,
    'syscom 47 resets to raw CONFIG.MESSAGE_SPEED default',
  );
  assert.equal(await cmd(player, [63, 49], [0]), 0);
  assert.equal(await cmd(player, [63, 50]), 0);
  assert.equal(await cmd(player, [63, 49], [1]), 0);
  assert.equal(await cmd(player, [63, 50]), 1);
  assert.equal(await cmd(player, [63, 107]), 0);
  assert.equal(
    await cmd(player, [63, 50]),
    1,
    'syscom 107 resets to CONFIG.MESSAGE_SPEED_NOWAIT.ONOFF default',
  );
  const stored = JSON.parse(globalThis.localStorage.getItem(player.game.saveKey + ':options'));
  assert.equal(stored.playback.messageSpeed, 150);
  assert.equal(stored.playback.messageNowait, true);
});

test('Gameexe CONFIG.WINDOW_MODE (gameexe:CONFIG.WINDOW_MODE) sets fullscreen default and drives syscom 4/9/99 with window presentation', async () => {
  assert.equal(siglusInitDefaults(new Map()).fullscreen, false);
  assert.equal(siglusInitDefaults(new Map([['CONFIG.WINDOW_MODE', '1']])).fullscreen, true);
  assert.equal(
    siglusInitDefaults(new Map([['CONFIG.WINDOW_MODE', '2']])).fullscreen,
    false,
    'only exact 1 enters fullscreen',
  );
  assert.equal(siglusInitDefaults(new Map([['CONFIG.WINDOW_MODE', '0']])).fullscreen, false);
  const {player} = makePlayer({'CONFIG.WINDOW_MODE': '1'});
  const init = siglusInitDefaults(player.game.config);
  player.defaultScreenSettings = {...player.screenSettings, fullscreen: init.fullscreen};
  player.screenSettings = {...player.defaultScreenSettings};
  const presentations = [];
  const fulls = [];
  player.display.windowDisplay = {
    isExpanded: false,
    fullscreenLayout: 'fit',
    setPresentation(settings) {
      presentations.push(settings.fullscreen);
    },
    setFullscreen(value) {
      fulls.push(Boolean(value));
      this.isExpanded = Boolean(value);
    },
  };
  assert.equal(await cmd(player, [63, 99]), 0);
  assert.equal(await cmd(player, [63, 9]), 1, 'syscom 9 reads fullscreen after init');
  assert.deepEqual(presentations, [true]);
  assert.deepEqual(fulls, [true]);
  assert.equal(await cmd(player, [63, 4], [0]), 0);
  assert.equal(await cmd(player, [63, 9]), 0);
  assert.deepEqual(fulls, [true, false]);
  const before = presentations.length;
  assert.equal(await cmd(player, [63, 4], [2]), 0);
  assert.equal(await cmd(player, [63, 9]), 0, 'out-of-range 4(2) is a no-op');
  assert.equal(presentations.length, before);
  assert.equal(await cmd(player, [63, 4], [1]), 0);
  assert.equal(await cmd(player, [63, 9]), 1);
  const stored = JSON.parse(globalThis.localStorage.getItem(player.game.saveKey + ':options'));
  assert.equal(stored.fullscreen, true);
});

test('Gameexe EFFECT.CNT (gameexe:EFFECT.CNT) is a capacity key and does not bound stage effect slot allocation or property writes', () => {
  const {player} = makePlayer({'EFFECT.CNT': '0'});
  const notifications = [];
  const state = {
    stageEffects: new Map(),
    game: player.game,
    applyScreenEffects: () => notifications.push(state.stageEffects.size),
  };
  assert.equal(siglusEffectProperty(state, 'stage.effect[7]', 0, 5), 5);
  assert.equal(state.stageEffects.size, 1);
  const slot = state.stageEffects.get('stage.effect[7]');
  assert.equal(slot.props.get(0), 5);
  assert.equal(siglusEffectProperty(state, 'stage.effect[7]', 31, 2), 1, 'wipe_copy clamps setne');
  assert.equal(siglusEffectProperty(state, 'stage.effect[7]', 33), -2147483648);
  assert.equal(notifications.length, 2);
  assert.equal(
    siglusEffectProperty(state, 'stage.effect[8]', 0, 9),
    9,
    'EFFECT.CNT=0 bounds no second effect slot',
  );
  assert.equal(state.stageEffects.size, 2);
});

test('Gameexe EMOJI.NNN (gameexe:EMOJI.NNN) table honors CNT preset bound, complete-entry gate and Display.emojiSpec', () => {
  const {player} = makePlayer({
    'EMOJI.000': '"ef00", 26',
    'EMOJI.001': '"ef01",12abc',
    'EMOJI.015': '"ef15",9',
    'EMOJI.016': '"ef16",9',
  });
  const table = parseEmojiTable(player.game.config);
  assert.equal(table.size, 3, 'absent EMOJI.CNT retains preset 16: index 16 rejected');
  assert.equal(table.has(16), false);
  assert.deepEqual(table.get(0), {index: 0, file: 'ef00', size: 26});
  assert.deepEqual(table.get(1), {index: 1, file: 'ef01', size: 12});
  assert.deepEqual(table.get(15), {index: 15, file: 'ef15', size: 9});
  const gated = parseEmojiTable(
    new Map([
      ['EMOJI.CNT', '3'],
      ['EMOJI.000', '"nosize"'],
      ['EMOJI.001', '"badsize", abc'],
      ['EMOJI.002', '"a,b", 12'],
    ]),
  );
  assert.equal(gated.size, 1, 'missing/non-numeric size drops the whole entry');
  assert.deepEqual(gated.get(2), {index: 2, file: 'a,b', size: 12});
  assert.equal(
    parseEmojiTable(new Map([['EMOJI.CNT', '0'], ['EMOJI.000', '"f", 26']])).size,
    0,
  );
  assert.equal(
    parseEmojiTable(new Map([['EMOJI.CNT', '999'], ['EMOJI.000', '"f", 26']])).size,
    1,
    'CNT=999 retains preset 16',
  );
  const display = Object.assign(Object.create(SiglusDisplay.prototype), {emojiTable: table});
  assert.deepEqual(display.emojiSpec(15), {index: 15, file: 'ef15', size: 9});
  assert.equal(display.emojiSpec(16), undefined);
});

test('Gameexe FLICK_SCENE.CNT/ANGLE/SCENE (gameexe:FLICK_SCENE.CNT gameexe:FLICK_SCENE.NNN.ANGLE gameexe:FLICK_SCENE.NNN.SCENE) sampler gesture resolves regions with CNT validation and last-match precedence', () => {
  const {player} = makePlayer({
    'FLICK_SCENE.CNT': '4',
    'FLICK_SCENE.000.ANGLE': '5',
    'FLICK_SCENE.000.SCENE': '"up"',
    'FLICK_SCENE.001.ANGLE': '6',
    'FLICK_SCENE.001.SCENE': '"right"',
    'FLICK_SCENE.002.ANGLE': '7',
    'FLICK_SCENE.002.SCENE': '"down"',
    'FLICK_SCENE.003.ANGLE': '8',
    'FLICK_SCENE.003.SCENE': '"left"',
  });
  const config = player.game.config;
  const flick = (dx, dy) => {
    const sampler = new SiglusFlickSampler();
    sampler.sample(0, 0, 1000);
    sampler.sample(dx, dy, 1040);
    return siglusFlickScene(config, sampler.release(1));
  };
  assert.equal(flick(300, 0), 'FLICK_SCENE.001.SCENE', 'right region');
  assert.equal(flick(0, 300), 'FLICK_SCENE.002.SCENE', 'down region');
  assert.equal(flick(-300, 0), 'FLICK_SCENE.003.SCENE', 'left region');
  assert.equal(flick(0, -300), 'FLICK_SCENE.000.SCENE', 'up region');
  assert.equal(
    siglusFlickScene(config, {angle: 0, millimetresPerSecond: 100}),
    undefined,
    'velocity < 180 mm/s never fires',
  );
  const measured = measureSiglusFlick(0, 300, 40);
  assert.equal(siglusFlickScene(config, measured), 'FLICK_SCENE.002.SCENE');
  const overRange = makePlayer({
    'FLICK_SCENE.CNT': '300',
    'FLICK_SCENE.000.ANGLE': '7',
    'FLICK_SCENE.000.SCENE': '"down"',
  }).player.game.config;
  assert.equal(
    siglusFlickScene(overRange, {angle: 0, millimetresPerSecond: 200}),
    undefined,
    'CNT>256 retains preset 0 and scans nothing',
  );
  const lastWins = makePlayer({
    'FLICK_SCENE.CNT': '2',
    'FLICK_SCENE.000.ANGLE': '7',
    'FLICK_SCENE.000.SCENE': '"first"',
    'FLICK_SCENE.001.ANGLE': '7',
    'FLICK_SCENE.001.SCENE': '"second"',
  }).player.game.config;
  assert.equal(
    siglusFlickScene(lastWins, {angle: 0, millimetresPerSecond: 200}),
    'FLICK_SCENE.001.SCENE',
    'last matching entry wins',
  );
});

function minimalSfntFontBytes() {
  const head = new Uint8Array(54);
  const hhea = new Uint8Array(12);
  const nameBytes = new Uint8Array(6 + 12 + 4);
  const hv = new DataView(head.buffer);
  hv.setUint32(0, 0x00010000);
  hv.setUint32(12, 0x5f0f3cf5);
  hv.setUint16(18, 1000);
  new DataView(hhea.buffer).setUint32(0, 0x00010000);
  const nv = new DataView(nameBytes.buffer);
  nv.setUint16(2, 1);
  nv.setUint16(4, 18);
  nv.setUint16(6, 3);
  nv.setUint16(8, 1);
  nv.setUint16(12, 16);
  nv.setUint16(14, 4);
  nv.setUint8(19, 65);
  nv.setUint8(21, 98);
  const tables = [
    ['head', head],
    ['hhea', hhea],
    ['name', nameBytes],
  ];
  let offset = 12 + tables.length * 16;
  const font = new Uint8Array(offset + tables.reduce((total, [, b]) => total + b.length, 0));
  const fv = new DataView(font.buffer);
  fv.setUint32(0, 0x00010000);
  fv.setUint16(4, tables.length);
  for (const [index, [tag, bytes]] of tables.entries()) {
    const record = 12 + index * 16;
    font.set(new TextEncoder().encode(tag), record);
    fv.setUint32(record + 8, offset);
    fv.setUint32(record + 12, bytes.length);
    font.set(bytes, offset);
    offset += bytes.length;
  }
  return font;
}

test('Gameexe FONT_FILE.CNT and FONT_FILE.NNN.NAME (gameexe:FONT_FILE.CNT gameexe:FONT_FILE.NNN.NAME) bound font loads, lower-case dat lookup and register faces through siglusPrepareFonts', async (t) => {
  const added = [];
  class FakeFontFace {
    constructor(family) {
      this.family = family;
    }
    async load() {
      return this;
    }
  }
  const previousFontFace = Object.getOwnPropertyDescriptor(globalThis, 'FontFace');
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'FontFace', {value: FakeFontFace, configurable: true});
  Object.defineProperty(globalThis, 'document', {
    value: {fonts: {add: (font) => added.push(font)}},
    configurable: true,
  });
  t.after(() => {
    if (previousFontFace) Object.defineProperty(globalThis, 'FontFace', previousFontFace);
    else delete globalThis.FontFace;
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else delete globalThis.document;
  });
  const fontBytes = minimalSfntFontBytes();
  const source = {
    size: fontBytes.length,
    async read(offset, length) {
      return fontBytes.subarray(offset, offset + length);
    },
  };
  const files = new Map([
    ['dat/font0.ttf', source],
    ['dat/font1.ttf', source],
  ]);
  const run = async (entries) => {
    const state = {
      config: new Map(Object.entries(entries)),
      files,
      signal: new AbortController().signal,
      loadedFonts: [],
      fontNames: new Map(),
      fontChoices: [],
      nativeText: {
        getContext: () => ({
          font: '',
          measureText: (text) => ({width: text === 'iiii' ? 10 : 40}),
        }),
      },
    };
    await siglusPrepareFonts(state);
    return state;
  };
  const bounded = await run({
    'FONT_FILE.CNT': '1',
    'FONT_FILE.000.NAME': '"font0.ttf"',
    'FONT_FILE.001.NAME': '"font1.ttf"',
  });
  assert.equal(bounded.loadedFonts.length, 1, 'index >= FONT_FILE.CNT is dropped');
  assert.equal(bounded.loadedFonts[0].family, 'SiglusGame0');
  assert.ok(added.length >= 1);
  const upper = await run({
    'FONT_FILE.CNT': '1',
    'FONT_FILE.000.NAME': '"Font0.TTF"',
  });
  assert.equal(upper.loadedFonts.length, 1, 'quoted NAME is lower-cased for dat/ lookup');
  assert.equal(upper.loadedFonts[0].family, 'SiglusGame0');
  const legacy = await run({
    'FONT_FILE.000.NAME': '"font0.ttf"',
    'FONT_FILE.001.NAME': '"font1.ttf"',
  });
  assert.equal(legacy.loadedFonts.length, 2, 'absent CNT keeps legacy all-entry fixture mode');
  const invalid = await run({
    'FONT_FILE.CNT': '999',
    'FONT_FILE.000.NAME': '"font0.ttf"',
  });
  assert.equal(invalid.loadedFonts.length, 0, 'CNT>256 fails validator and retains preset 0');
});

// --- Lane 2 slice 4 targets ------------------------------------------------

function mwndByteSource(bytes) {
  return {
    size: bytes.byteLength,
    read: async (offset, length) => bytes.subarray(offset, offset + length),
  };
}

function mwndGameexeContainer(text) {
  const plain = Buffer.from(text, 'utf16le');
  const stream = [];
  for (let i = 0; i < plain.length; i += 8) stream.push(0xff, ...plain.subarray(i, i + 8));
  const lz = new Uint8Array(8 + stream.length);
  const lzView = new DataView(lz.buffer);
  lzView.setUint32(0, lz.length, true);
  lzView.setUint32(4, plain.length, true);
  lz.set(stream, 8);
  const container = new Uint8Array(8 + lz.length);
  container.set(lz, 8);
  xorCycle(container.subarray(8), configXor);
  return container;
}

function mwndMinimalScenePack() {
  const header = new Uint8Array(92);
  new DataView(header.buffer).setUint32(0, 92, true);
  return header;
}

test('Gameexe GAMENAME and GAMEID (gameexe:GAMENAME gameexe:GAMEID) open a real Gameexe container and feed player bootstrap defaults', async () => {
  const sceneBytes = mwndMinimalScenePack();
  const configBytes = mwndGameexeContainer(
    '#GAMENAME="Ｂｏｏｔ　Ｇａｍｅ"\r\n#GAMEID="boot-24"\r\n#SCREEN_SIZE=1280,720\r\n#CONFIG.WINDOW_MODE=1\r\n',
  );
  const files = new Map([
    ['scene.pck', mwndByteSource(sceneBytes)],
    ['gameexe.dat', mwndByteSource(configBytes)],
  ]);
  const game = await openSiglusGame(files);
  assert.equal(game.title, 'Boot Game', 'gameexe:GAMENAME quote extraction + NFKC normalization');
  assert.equal(game.gameId, 'boot-24', 'gameexe:GAMEID quote extraction');
  assert.equal(game.config.get('GAMENAME'), '"Ｂｏｏｔ　Ｇａｍｅ"');
  assert.equal(game.config.get('GAMEID'), '"boot-24"');
  assert.equal(
    siglusInitDefaults(game.config).fullscreen,
    true,
    'opened Gameexe config feeds the syscom defaults consumer',
  );
  const hash = await crypto.subtle.digest('SHA-256', sceneBytes);
  const expectedSaveKey =
    'siglus:' + Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
  assert.equal(game.saveKey, expectedSaveKey);
  const fallback = await openSiglusGame(
    new Map([
      ['scene.pck', mwndByteSource(sceneBytes)],
      ['gameexe.dat', mwndByteSource(mwndGameexeContainer('#SCREEN_SIZE=1280,720\r\n'))],
    ]),
  );
  assert.equal(fallback.title, 'SiglusEngine', 'absent gameexe:GAMENAME falls back');
  assert.equal(fallback.gameId, undefined, 'absent gameexe:GAMEID stays undefined');
});

test('Gameexe ICON.CNT and ICON.NNN.* (gameexe:ICON.CNT gameexe:ICON.NNN.FILE gameexe:ICON.NNN.SPEED gameexe:ICON.NNN.CNT) prepare wait-icon frames and drive display wait-icon cycling', async () => {
  const config = new Map([
    ['ICON.CNT', '0'],
    ['ICON.002.FILE', '"wait"'],
    ['ICON.002.SPEED', '55'],
    ['ICON.002.CNT', '2'],
    ['ICON.004.FILE', '""'],
    ['ICON.004.SPEED', '0'],
    ['ICON.004.CNT', '0'],
    ['WAKU.000.ICON_NO', '2'],
  ]);
  assert.deepEqual(
    parseIconConfig(config, 2),
    {index: 2, file: 'wait', speed: 55, count: 2},
    'gameexe:ICON.NNN.FILE strips quotes while ICON.CNT=0 bounds nothing',
  );
  assert.deepEqual(
    parseIconConfig(config, 4),
    {index: 4, file: undefined, speed: 120, count: 1},
    'gameexe:ICON.NNN.SPEED<=0 retains 120 and ICON.NNN.CNT<=0 retains 1',
  );
  assert.deepEqual(
    parseIconConfig(
      new Map([
        ['ICON.CNT', '0'],
        ['ICON.007.FILE', '"wait"'],
        ['ICON.007.SPEED', '0'],
        ['ICON.007.CNT', '0'],
      ]),
      7,
    ),
    {index: 7, file: 'wait', speed: 120, count: 1},
    'ICON.CNT=0 must not bound parseIconConfig index lookup',
  );
  const graphicCalls = [];
  const appended = [];
  const state = {
    config,
    files: new Map([['g00/wait.g00', {}]]),
    signal: new AbortController().signal,
    width: 800,
    height: 600,
    message: {hidden: false, style: {}, prepend() {}, append(node) { appended.push(node); }},
    frameIndex: 0,
    mwndLayout: {windowSize: [800, 600]},
    textMetrics: {x: 0, y: 0, width: 400, rows: 1, spacing: 0, lineSpace: 0, rubySize: 10, rubySpace: 2},
    messageTextSize: 38,
    textMode: 'dom',
    node: (frame) => ({
      style: {},
      dataset: {},
      width: frame.width,
      height: frame.height,
      isConnected: true,
      getContext: () => ({clearRect() {}, drawImage() {}}),
      append() {},
      remove() {
        this.removed = true;
      },
    }),
    graphic: async (name, cut = 0) => {
      graphicCalls.push([name, cut]);
      return {
        name,
        cut,
        width: 10,
        height: 8,
        x: 0,
        y: 0,
        centerX: 0,
        centerY: 0,
        image: {},
      };
    },
    resource: async () => ({count: 8}),
  };
  await siglusDisplayPrepareWakuLayers(state);
  const icon = state.waitIcons.get(2);
  assert.ok(icon, 'ICON.NNN.FILE loads the icon into display waitIcons');
  assert.equal(icon.config.speed, 55);
  assert.equal(icon.config.count, 2);
  assert.deepEqual(
    graphicCalls,
    [
      ['wait', 0],
      ['wait', 1],
    ],
    'ICON.NNN.CNT clamps frame decode count against the G00 resource count',
  );
  assert.equal(state.wakuAssets.get(0).config.iconNo, 2);
  siglusUpdateWaitIcon(state, true, true);
  assert.equal(state.waitIconElement?.dataset?.siglusWaitIcon, '2');
  assert.equal(appended.length, 1, 'wait icon canvas appended to the message window');
  assert.ok(state.waitIconTimer !== undefined, 'multi-frame icon speed/count arms the cycle timer');
  siglusUpdateWaitIcon(state, false);
  assert.equal(state.waitIconElement, undefined, 'hide removes the wait icon element');
  assert.equal(state.waitIconTimer, undefined, 'hide clears the cycle timer');
});

function mwndShortcutState(configEntries, overrides = {}) {
  return {
    game: {config: new Map(configEntries)},
    display: {
      stage: {style: {cursor: ''}},
      virtualKeyState: () => 0,
      isShortcutKeyDisabled: () => false,
    },
    joypad: {active: false, state: () => 0, consumeHold: () => 0},
    shortcutDisabled: false,
    joypadModeOverride: -1,
    excallJoypadModeOverride: -1,
    systemCallActive: false,
    historyOpen: false,
    ...overrides,
  };
}

test('Gameexe JOYPAD.MSGBK_ALLOW_JOYPAD_MODE and MSGBK direction modes (gameexe:JOYPAD.MSGBK_ALLOW_JOYPAD_MODE gameexe:JOYPAD.MSGBK_DPAD_CONTROL_MODE gameexe:JOYPAD.MSGBK_LEFT_STICK_CONTROL_MODE) drive joypad mode and direction dispatch', () => {
  const allow = (entries, overrides = {}) =>
    joypadModeActive(
      mwndShortcutState(entries, {
        joypad: {active: true, state: () => 0, consumeHold: () => 0},
        ...overrides,
      }),
    );
  assert.equal(
    allow(
      [
        ['JOYPAD.ALLOW_JOYPAD_MODE', '1'],
        ['JOYPAD.MSGBK_ALLOW_JOYPAD_MODE', '-1'],
      ],
      {historyOpen: true},
    ),
    true,
    'history MSGBK_ALLOW=-1 defers to JOYPAD.ALLOW_JOYPAD_MODE',
  );
  assert.equal(
    allow(
      [
        ['JOYPAD.ALLOW_JOYPAD_MODE', '1'],
        ['JOYPAD.MSGBK_ALLOW_JOYPAD_MODE', '0'],
      ],
      {historyOpen: true},
    ),
    false,
    'history MSGBK_ALLOW=0 disables',
  );
  assert.equal(
    allow(
      [
        ['JOYPAD.ALLOW_JOYPAD_MODE', '0'],
        ['JOYPAD.MSGBK_ALLOW_JOYPAD_MODE', '1'],
      ],
      {historyOpen: true},
    ),
    true,
    'history MSGBK_ALLOW=1 enables',
  );
  assert.equal(
    allow(
      [
        ['JOYPAD.ALLOW_JOYPAD_MODE', '1'],
        ['JOYPAD.MSGBK_ALLOW_JOYPAD_MODE', '0abc'],
      ],
      {historyOpen: true},
    ),
    false,
    'MSGBK_ALLOW uses %d digit-prefix grammar (0abc is disabled)',
  );
  assert.equal(
    allow(
      [
        ['JOYPAD.ALLOW_JOYPAD_MODE', '0'],
        ['JOYPAD.MSGBK_ALLOW_JOYPAD_MODE', '1'],
      ],
      {systemCallActive: true},
    ),
    false,
    'EXCALL ignores the history MSGBK_ALLOW override',
  );

  const directionConfig = new Map([
    ['JOYPAD.DPAD_CONTROL_MODE', '1'],
    ['JOYPAD.LEFT_STICK_CONTROL_MODE', '2'],
    ['JOYPAD.MSGBK_DPAD_CONTROL_MODE', '2'],
    ['JOYPAD.MSGBK_LEFT_STICK_CONTROL_MODE', '0'],
  ]);
  assert.equal(
    resolveSiglusJoypadControlMode(directionConfig, 'DPAD_CONTROL_MODE', true, false),
    2,
    'history MSGBK_DPAD_CONTROL_MODE=2 disables the d-pad',
  );
  assert.equal(
    resolveSiglusJoypadControlMode(directionConfig, 'LEFT_STICK_CONTROL_MODE', true, false),
    1,
    'history MSGBK_LEFT_STICK_CONTROL_MODE=0 is rewritten to 1',
  );
  assert.equal(
    resolveSiglusJoypadControlMode(directionConfig, 'DPAD_CONTROL_MODE', true, true),
    1,
    'EXCALL bypasses MSGBK_DPAD_CONTROL_MODE',
  );
  assert.equal(
    resolveSiglusJoypadControlMode(directionConfig, 'LEFT_STICK_CONTROL_MODE', true, true),
    2,
    'EXCALL bypasses MSGBK_LEFT_STICK_CONTROL_MODE',
  );
  assert.equal(resolveSiglusJoypadControlMode(new Map(), 'DPAD_CONTROL_MODE', true, false), 1);

  const joypad = new SiglusJoypad();
  const pad = {
    mapping: 'standard',
    axes: [0, -0.8, 0, 0],
    buttons: Array.from({length: 16}, () => ({pressed: false, value: 0})),
  };
  pad.buttons[12] = {pressed: true, value: 1};
  joypad.sample(pad);
  assert.equal(joypad.state(0, 6), 1, 'real SiglusJoypad holds d-pad up');
  assert.equal(joypad.state(16, 6), 1, 'real SiglusJoypad holds left stick up');
  const hist = mwndShortcutState(directionConfig, {historyOpen: true, joypad});
  assert.equal(
    joypadDirectionState(hist, 0, 6),
    1,
    'history stick mode 0 stays active while d-pad mode 2 is disabled',
  );
  const consumed = [];
  const consumeState = mwndShortcutState(
    [
      ['JOYPAD.DPAD_CONTROL_MODE', '1'],
      ['JOYPAD.LEFT_STICK_CONTROL_MODE', '2'],
    ],
    {
      joypad: {
        active: true,
        state: () => 0,
        consumeHold: (code) => {
          consumed.push(code);
          return code === 0 ? 1 : 0;
        },
      },
    },
  );
  assert.equal(joypadDirectionConsume(consumeState, 0), 1);
  assert.deepEqual(consumed, [0], 'disabled stick is not probed by consume');
});

function mwndFakeGamepad(pressedCodes = [], axes = [0, 0, 0, 0]) {
  const standardButtons = [12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7, 9, 8];
  const buttons = Array.from({length: 16}, () => ({pressed: false, value: 0}));
  for (const code of pressedCodes) {
    const buttonIndex = standardButtons[code];
    if (buttonIndex !== undefined) buttons[buttonIndex] = {pressed: true, value: 1};
  }
  return {mapping: 'standard', buttons, axes};
}

test('Gameexe JOYPAD.SHORTCUT.CNT/NNN.KEY/NNN.COND/NNN.SCENE (gameexe:JOYPAD.SHORTCUT.CNT gameexe:JOYPAD.SHORTCUT.NNN.KEY gameexe:JOYPAD.SHORTCUT.NNN.COND gameexe:JOYPAD.SHORTCUT.NNN.SCENE) resolve joypad shortcuts and feed Player.pollPageShortcuts', () => {
  const entries = [
    ['JOYPAD.SHORTCUT.CNT', '2'],
    ['JOYPAD.SHORTCUT.000.KEY', '4'],
    ['JOYPAD.SHORTCUT.000.COND', '0'],
    ['JOYPAD.SHORTCUT.000.SCENE', '"pad_press"'],
    ['JOYPAD.SHORTCUT.001.KEY', '6'],
    ['JOYPAD.SHORTCUT.001.COND', '1'],
    ['JOYPAD.SHORTCUT.001.SCENE', '"pad_click"'],
  ];
  const joypad = new SiglusJoypad();
  joypad.sample(mwndFakeGamepad([4]));
  assert.equal(joypad.state(4, 1), 1, 'COND=0 sees press edge');
  const state = mwndShortcutState(entries, {joypad});
  assert.equal(joypadShortcut(state), 'JOYPAD.SHORTCUT.000.SCENE');
  joypad.sample(mwndFakeGamepad([6]));
  joypad.sample(mwndFakeGamepad([]));
  assert.equal(joypad.state(6, 5), 1, 'COND=1 sees release/click edge');
  assert.equal(joypadShortcut(state), 'JOYPAD.SHORTCUT.001.SCENE');

  const skipped = mwndShortcutState(
    [
      ['JOYPAD.SHORTCUT.CNT', '1'],
      ['JOYPAD.SHORTCUT.000.KEY', '4'],
      ['JOYPAD.SHORTCUT.000.COND', '2'],
      ['JOYPAD.SHORTCUT.000.SCENE', '"skipped"'],
    ],
    {joypad: {active: true, state: () => 1, consumeHold: () => 0}},
  );
  assert.equal(joypadShortcut(skipped), undefined, 'COND other than 0/1 skipped');

  const edgeKey = mwndShortcutState(
    [
      ['JOYPAD.SHORTCUT.CNT', '1'],
      ['JOYPAD.SHORTCUT.000.KEY', '255'],
      ['JOYPAD.SHORTCUT.000.COND', '0'],
      ['JOYPAD.SHORTCUT.000.SCENE', '"edge"'],
    ],
    {
      joypad: {
        active: true,
        state: (button, op) => (button === 255 && op === 1 ? 1 : 0),
        consumeHold: () => 0,
      },
    },
  );
  assert.equal(
    joypadShortcut(edgeKey),
    'JOYPAD.SHORTCUT.000.SCENE',
    'KEY=255 is inside the unsigned <=0xff bound',
  );
  const key256 = mwndShortcutState(
    [
      ['JOYPAD.SHORTCUT.CNT', '1'],
      ['JOYPAD.SHORTCUT.000.KEY', '256'],
      ['JOYPAD.SHORTCUT.000.COND', '0'],
      ['JOYPAD.SHORTCUT.000.SCENE', '"past"'],
    ],
    {joypad: {active: true, state: () => 1, consumeHold: () => 0}},
  );
  assert.equal(joypadShortcut(key256), undefined, 'KEY>0xff is skipped');

  const overRange = mwndShortcutState(
    [
      ['JOYPAD.SHORTCUT.CNT', '300'],
      ['JOYPAD.SHORTCUT.000.KEY', '4'],
      ['JOYPAD.SHORTCUT.000.COND', '0'],
      ['JOYPAD.SHORTCUT.000.SCENE', '"never"'],
    ],
    {joypad: {active: true, state: () => 1, consumeHold: () => 0}},
  );
  assert.equal(
    joypadShortcut(overRange),
    undefined,
    'gameexe:JOYPAD.SHORTCUT.CNT>256 retains preset 0 and scans nothing',
  );
  const emptyScene = mwndShortcutState(
    [
      ['JOYPAD.SHORTCUT.CNT', '1'],
      ['JOYPAD.SHORTCUT.000.KEY', '4'],
      ['JOYPAD.SHORTCUT.000.COND', '0'],
      ['JOYPAD.SHORTCUT.000.SCENE', '""'],
    ],
    {joypad: {active: true, state: () => 1, consumeHold: () => 0}},
  );
  assert.equal(joypadShortcut(emptyScene), undefined, 'empty SCENE string never fires');

  const {player} = makePlayer(Object.fromEntries(entries));
  const playerPad = new SiglusJoypad();
  playerPad.sample(mwndFakeGamepad([4]));
  player.joypad = playerPad;
  player.waitingForPage = true;
  player.sampleJoypad = () => {};
  const waits = [];
  player.wait = (value) => waits.push(value);
  SiglusPlayer.prototype.pollPageShortcuts.call(player);
  assert.equal(player.pendingSystemShortcut, 'JOYPAD.SHORTCUT.000.SCENE');
  assert.deepEqual(waits, [7]);
});

test('Gameexe FRAME_ACTION_CH.CNT (gameexe:FRAME_ACTION_CH.CNT) leaves object frame_action_ch allocation dynamic through resize, shrink purge and save/restore', async () => {
  const {player} = makePlayer({'FRAME_ACTION_CH.CNT': '0'});
  const countPath = [38, 2, -1, 5, 115, 2];
  const resizePath = [38, 2, -1, 5, 115, 1];
  assert.equal(await cmd(player, countPath), 0, 'unresized object reports 0 channels');
  assert.equal(await cmd(player, resizePath, [2]), 0, 'resize command 115.1');
  assert.equal(
    await cmd(player, countPath),
    2,
    'FRAME_ACTION_CH.CNT=0 does not bound channel allocation',
  );
  assert.equal(player.objects[0].get(5).frameActionChannelCount, 2);
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 115, -1, 5, 1], [100, 'nope']),
    0,
    'out-of-range channel start is a no-op',
  );
  assert.equal(player.frameActions.has('38.2.-1.5.115.-1.5'), false);
  player.frameActions.set('38.2.-1.5.115.-1.0', {path: [38, 2, -1, 5, 115, -1, 0]});
  player.frameActions.set('38.2.-1.5.115.-1.1', {path: [38, 2, -1, 5, 115, -1, 1]});
  player.frameActionCounters.set('38.2.-1.5.115.-1.1', {});
  assert.equal(await cmd(player, resizePath, [1]), 0);
  assert.equal(await cmd(player, countPath), 1);
  assert.equal(
    player.frameActions.has('38.2.-1.5.115.-1.1'),
    false,
    'shrinking purges removed channel actions',
  );
  assert.equal(player.frameActions.has('38.2.-1.5.115.-1.0'), true);
  assert.equal(await cmd(player, resizePath, [2]), 0);
  const snap = await saveRoundTrip(player);
  assert.ok(snap.stage, 'stage objects serialized');
  player.objects[0].get(5).frameActionChannelCount = 0;
  await player.restoreSave({...snap, waitsForInput: false});
  assert.equal(await cmd(player, countPath), 2, 'channel count survives save/restore');
});

test('Gameexe MESSAGE_BACK_SAVE.CNT and MESSAGE_BACK_SAVE.INTERVAL (gameexe:MESSAGE_BACK_SAVE.CNT gameexe:MESSAGE_BACK_SAVE.INTERVAL) thin backlog capture and save history slicing', async () => {
  assert.equal(siglusMessageBackSaveInterval(new Map()), 1, 'preset 1');
  assert.equal(
    siglusMessageBackSaveInterval(new Map([['MESSAGE_BACK_SAVE.INTERVAL', '3']])),
    3,
  );
  assert.equal(
    siglusMessageBackSaveInterval(new Map([['MESSAGE_BACK_SAVE.INTERVAL', '0']])),
    1,
    'INTERVAL<=0 clamps to 1',
  );
  assert.equal(
    siglusMessageBackSaveInterval(new Map([['MESSAGE_BACK_SAVE.INTERVAL', '2abc']])),
    2,
    '%d digit-prefix grammar',
  );
  const captureState = {backlog: [], historyNext: false, historyPoints: new WeakMap()};
  const every3 = new Map([['MESSAGE_BACK_SAVE.INTERVAL', '3']]);
  assert.deepEqual(
    Array.from({length: 7}, () => siglusShouldCaptureHistoryPoint(captureState, every3)),
    [true, false, false, true, false, false, true],
  );
  assert.equal(captureState.messageBackSaveCounter, 7);
  const everyPage = new Map([['MESSAGE_BACK_SAVE.INTERVAL', '0']]);
  const zeroState = {backlog: [], historyNext: false, historyPoints: new WeakMap()};
  assert.deepEqual(
    Array.from({length: 4}, () => siglusShouldCaptureHistoryPoint(zeroState, everyPage)),
    [true, true, true, true],
    'INTERVAL=0 captures every page after clamping',
  );

  const {player} = makePlayer({'MESSAGE_BACK_SAVE.CNT': '2'});
  for (let i = 0; i < 4; i++) {
    executeSiglusMsgbkCommand(player, 3, [`msg${i}`], [], ['main'], 10);
    executeSiglusMsgbkCommand(player, 2, [], [], ['main'], 10);
  }
  assert.deepEqual(
    player.backlog.map((entry) => entry.text.map((fragment) => fragment.text).join('')),
    ['msg0', 'msg1', 'msg2', 'msg3'],
  );
  const point2 = {marker: 2};
  const point3 = {marker: 3};
  player.historyPoints.set(player.backlog[2], point2);
  player.historyPoints.set(player.backlog[3], point3);
  player.msgbackCurrentPoint = point3;
  const saved = player.captureSave(false, true);
  assert.equal(saved.history.length, 2, 'MESSAGE_BACK_SAVE.CNT trims saved history rows');
  assert.deepEqual(
    saved.history.map((entry) => entry.text[0].text),
    ['msg2', 'msg3'],
  );
  assert.deepEqual(saved.historyPoints, [
    [0, point2],
    [1, point3],
  ]);
  assert.equal(saved.historyCurrentIndex, 1);
  await player.restoreSave({...JSON.parse(JSON.stringify(saved)), waitsForInput: false});
  assert.deepEqual(
    player.backlog.map((entry) => entry.text[0].text),
    ['msg2', 'msg3'],
    'restored backlog keeps only the saved CNT slice',
  );
  player.game.config.set('MESSAGE_BACK_SAVE.CNT', '0');
  const empty = player.captureSave(false, true);
  assert.equal(empty.history.length, 0, 'MESSAGE_BACK_SAVE.CNT=0 omits history');
  assert.deepEqual(empty.historyPoints, []);
});

test('Gameexe LOAD_AFTER_CALL (gameexe:LOAD_AFTER_CALL) runs the configured VM scene with its entry after restore', async () => {
  const {player} = makePlayer({LOAD_AFTER_CALL: '"__sys_load_after", 7'});
  const calls = [];
  player.vm.callScene = async (scene, entry) => {
    calls.push([scene, entry]);
  };
  const snap = await saveRoundTrip(player);
  assert.deepEqual(
    calls,
    [['__sys_load_after', 7]],
    'restore calls LOAD_AFTER_CALL scene with its numeric entry label',
  );
  calls.length = 0;
  await player.restoreSave({...JSON.parse(JSON.stringify(snap)), waitsForInput: false});
  assert.deepEqual(calls, [['__sys_load_after', 7]]);
  const empty = makePlayer({LOAD_AFTER_CALL: '"", 5'});
  const emptyCalls = [];
  empty.player.vm.callScene = async (scene, entry) => {
    emptyCalls.push([scene, entry]);
  };
  await saveRoundTrip(empty.player);
  assert.deepEqual(emptyCalls, [], 'empty LOAD_AFTER_CALL scene is not called');
});

test('Gameexe MENU_SCENE (gameexe:MENU_SCENE) resolves through Player.callSystemScene into the VM stack', async () => {
  const {player} = makePlayer({MENU_SCENE: '"_menu", "_top"'});
  const calls = [];
  const inputFlags = [];
  player.vm.callScene = async (scene, entry, params) => {
    calls.push([scene, entry, params]);
  };
  player.display.setSystemInput = (value) => inputFlags.push(value);
  await SiglusPlayer.prototype.callSystemScene.call(player, 'MENU_SCENE');
  assert.deepEqual(
    calls,
    [['_menu', '_top', []]],
    'quoted MENU_SCENE label reaches the VM as a string entry',
  );
  assert.deepEqual(inputFlags, [true, false], 'system scene toggles display system input');
  assert.equal(player.systemCallDepth, 0);
  player.game.config.set('MENU_SCENE', '"_menu", 4');
  calls.length = 0;
  inputFlags.length = 0;
  await SiglusPlayer.prototype.callSystemScene.call(player, 'MENU_SCENE');
  assert.deepEqual(calls, [['_menu', 4, []]], 'numeric MENU_SCENE entry resolves as a number');
  player.game.config.delete('MENU_SCENE');
  await assert.rejects(
    () => SiglusPlayer.prototype.callSystemScene.call(player, 'MENU_SCENE'),
    /Missing Siglus MENU_SCENE/,
  );
});

class FakeMwndHistoryEl {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.style = {};
    this.dataset = {};
    this.attrs = {};
    this.children = [];
    this.listeners = new Map();
    this.removed = false;
    this.textContent = '';
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.clientHeight = 0;
    this.hidden = false;
    this.inert = false;
    this.tabIndex = -1;
  }
  append(...nodes) {
    for (const node of nodes) this.children.push(node);
  }
  remove() {
    this.removed = true;
  }
  replaceChildren(...nodes) {
    this.children = [...nodes];
  }
  setAttribute(key, value) {
    this.attrs[key] = value;
  }
  getAttribute(key) {
    return this.attrs[key];
  }
  addEventListener(name, fn) {
    this.listeners.set(name, fn);
  }
  removeEventListener(name) {
    this.listeners.delete(name);
  }
  getContext() {
    return {clearRect() {}, drawImage() {}};
  }
  querySelectorAll() {
    return [];
  }
  scrollIntoView() {}
  scrollBy() {}
  focus() {}
  getBoundingClientRect() {
    return {top: 0, height: 100};
  }
  setPointerCapture() {}
  hasPointerCapture() {
    return false;
  }
}

function collectMwndHistoryButtons(el, out = []) {
  for (const child of el.children ?? []) {
    if (child.tagName === 'BUTTON') out.push(child);
    collectMwndHistoryButtons(child, out);
  }
  return out;
}

test('Gameexe MSGBK_ITEM.CLOSE_BTN and KOE_BTN (gameexe:MSGBK_ITEM.CLOSE_BTN.ACTION gameexe:MSGBK_ITEM.CLOSE_BTN.FILE gameexe:MSGBK_ITEM.CLOSE_BTN.POS gameexe:MSGBK_ITEM.CLOSE_BTN.SE gameexe:MSGBK_ITEM.KOE_BTN.ACTION gameexe:MSGBK_ITEM.KOE_BTN.FILE) build history buttons with template states, positions and sounds', async (t) => {
  const previousDocument = globalThis.document;
  globalThis.document = {createElement: (tag) => new FakeMwndHistoryEl(tag)};
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });
  const appended = [];
  const sounds = [];
  const drawn = [];
  const played = [];
  const inputFlags = [];
  const graphicCalls = [];
  const state = {
    config: new Map([
      ['MSGBK.BACK_FILE', '"bg_hist"'],
      ['MSGBK_ITEM.CLOSE_BTN.FILE', '"closebtn"'],
      ['MSGBK_ITEM.CLOSE_BTN.POS', '12, 34'],
      ['MSGBK_ITEM.CLOSE_BTN.ACTION', '1'],
      ['MSGBK_ITEM.CLOSE_BTN.SE', '7abc'],
      ['MSGBK_ITEM.KOE_BTN.FILE', '"koebtn"'],
      ['MSGBK_ITEM.KOE_BTN.POS', '5, 6'],
      ['BUTTON.ACTION.000.NORMAL', '1,0,0,255,0,0'],
      ['BUTTON.ACTION.000.HIT', '5,0,0,255,0,0'],
      ['BUTTON.ACTION.001.NORMAL', '2,0,0,255,0,0'],
      ['BUTTON.ACTION.001.HIT', '4,0,0,255,0,0'],
    ]),
    files: new Map([
      ['g00/bg_hist.g00', {}],
      ['g00/closebtn.g00', {}],
      ['g00/koebtn.g00', {}],
    ]),
    width: 1920,
    height: 1080,
    signal: new AbortController().signal,
    stage: {ownerDocument: {getSelection: () => ({isCollapsed: true})}},
    systemLayer: {append: (el) => appended.push(el)},
    message: {style: {fontFamily: 'sans-serif'}},
    setSystemInput: (value) => inputFlags.push(value),
    preserveStageFocus: (fn) => fn(),
    tableColor: () => undefined,
    onButtonSound: (se, kind) => sounds.push([se, kind]),
    node: (frame) => {
      const el = new FakeMwndHistoryEl('canvas');
      el.width = 10;
      el.height = 10;
      el.graphicName = frame?.name;
      el.graphicCut = frame?.cut;
      el.getContext = () => ({
        clearRect() {},
        drawImage(image) {
          drawn.push(image?.cut);
        },
      });
      return el;
    },
    graphic: async (name, cut = 0) => {
      graphicCalls.push([name, cut]);
      return {
        image: {name, cut},
        width: 10,
        height: 10,
        x: 0,
        y: 0,
        centerX: 0,
        centerY: 0,
        name,
        cut,
      };
    },
    resource: async () => ({count: 8}),
  };
  const entry = {name: 'N', text: [{text: 'hi'}], voices: [{id: 3}]};
  const promise = siglusShowHistory(
    state,
    [entry],
    (selected, se) => played.push([selected, se]),
    () => true,
  );
  for (let i = 0; i < 40 && !appended[0]; i++) await new Promise((r) => setTimeout(r, 0));
  const overlay = appended[0];
  assert.ok(overlay, 'history overlay appended');
  const buttons = collectMwndHistoryButtons(overlay);
  const byLabel = new Map(buttons.map((button) => [button.attrs['aria-label'], button]));
  const close = byLabel.get('Close message history');
  assert.ok(close, 'MSGBK_ITEM.CLOSE_BTN.FILE builds the close button');
  const replay = byLabel.get('Replay history voice');
  assert.ok(replay, 'MSGBK_ITEM.KOE_BTN.FILE builds the replay button');
  assert.match(
    close.style.cssText,
    /left:12px;top:34px/,
    'MSGBK_ITEM.CLOSE_BTN.POS drives the close button placement',
  );
  assert.ok(
    graphicCalls.some(([name, cut]) => name === 'closebtn' && cut === 0),
    'MSGBK_ITEM.CLOSE_BTN.FILE uses its quoted file name',
  );
  sounds.length = 0;
  drawn.length = 0;
  close.listeners.get('pointerenter')();
  assert.deepEqual(
    sounds,
    [[7, 'hit']],
    'MSGBK_ITEM.CLOSE_BTN.SE parses the %d index and plays the hover sound',
  );
  assert.equal(
    drawn.at(-1),
    4,
    'MSGBK_ITEM.CLOSE_BTN.ACTION=1 selects BUTTON.ACTION.001.HIT cut 4',
  );
  sounds.length = 0;
  drawn.length = 0;
  replay.listeners.get('pointerenter')();
  assert.equal(
    drawn.at(-1),
    5,
    'MSGBK_ITEM.KOE_BTN.ACTION absent selects BUTTON.ACTION.000.HIT cut 5',
  );
  assert.deepEqual(sounds, [], 'absent MSGBK_ITEM.KOE_BTN.SE stays silent');
  played.length = 0;
  close.onclick({stopPropagation() {}});
  assert.deepEqual(played, [[undefined, 7]], 'CLOSE_BTN click plays its SE and closes history');
  assert.equal(await promise, undefined);
  assert.equal(overlay.removed, true);
  assert.deepEqual(inputFlags, [true, false], 'history overlay toggles system input');
});
