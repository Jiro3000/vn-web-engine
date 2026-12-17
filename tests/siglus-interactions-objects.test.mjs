import assert from 'node:assert/strict';
import test from 'node:test';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {MemoryStore} from '../dist/platform/store.js';
import {SiglusJoypad} from '../dist/engines/siglus/joypad.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {SiglusVm} from '../dist/engines/siglus/vm.js';

/**
 * Lane 1 objects (object-commands.ts + object-properties.ts) multi-subsystem
 * stateful interaction suite: stage/back/front child object chains, EXCALL
 * system-page routing and allocation/free, alias (49.-1.z / 65.-1.z) routing,
 * display property/command dispatch, save/restore round-trips and wipe
 * promotion all run through the production SiglusPlayer dispatch over the
 * synthetic display/audio host below. Every concrete integer path array is
 * exercised end-to-end, not through direct leaf mocks.
 *
 * Native 1.1.141.3 ground truth: object dispatcher jump table 0x55ca08
 * (index <= 0xc1), set_pos JT[48]=0x55972b, set_scale JT[49]=0x559a25,
 * set_string 99 0x55bae7, weather type_a/b 130 0x55bdc8 / 131 0x55bfda,
 * button state 95/96/97 0x55c4ec.., bright intevent 75 0x55db90, opacity
 * event 72 0x55a67e, clip setters 0x559c8e.., blend clamp 0x558d10,
 * transparency clamp 0x558ad0, color_rate clamp 0x558c50, wipe_copy 0x55947d.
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
      calls.wipeShow.push({count: objs?.length ?? objs?.size ?? 0, duration, spec, speedMode, objs});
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

test('stage child chains and object props (cmd:37.2.-1.*.93.-1.*.48 cmd:38.2.-1.*.93.-1.*.49 cmd:38.2.-1.*.93.-1.*.99 prop:37.2.-1.*.93.-1.*.46 prop:38.2.-1.*.93.-1.*.93.-1.*.1 prop:38.2.-1.*.93.-1.*.56 prop:37.2.-1.*.23 prop:49.-1.*.2.-1.*.93.-1.*.27) survive save/restore and feed wipe promotion', async () => {
  const {player, calls} = makePlayer();
  const back = player.objects[1];
  const front = player.objects[0];

  // cmd:37.2.-1.*.93.-1.*.48: missing back child 9 materializes and takes set_pos.
  assert.equal(await cmd(player, [37, 2, -1, 5, 93, -1, 9, 48], [111, 222, 333]), 0);
  const backChild9 = back.get(5).children.get(9);
  assert.ok(backChild9, 'command 48 materialized the missing child slot');
  assert.deepEqual([backChild9.x, backChild9.y, backChild9.z], [111, 222, 333]);
  assert.equal(back.get(5).x, 0, 'back parent x untouched by child set_pos');

  // cmd:38.2.-1.*.93.-1.*.49: missing front child 2 materializes and scales.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 2, 49], [700, 800, 900]), 0);
  const frontChild2 = front.get(5).children.get(2);
  assert.ok(frontChild2, 'command 49 materialized the missing child slot');
  assert.deepEqual(
    [frontChild2.scale[0], frontChild2.scale[1], frontChild2.scaleZ],
    [700, 800, 900],
    'child scale x/y/z from set_scale',
  );
  assert.equal(prop(player, [38, 2, -1, 5, 12]), 1000, 'front parent scale_x untouched');

  // cmd:38.2.-1.*.93.-1.*.99: text child create_string(39) then set_string(99).
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 1, 39], ['before', 1, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 1, 99], ['after']), 0);
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 93, -1, 1, 135]),
    'after',
    'set_string updated the child text value',
  );
  assert.equal(front.get(5).children.get(1).text.value, 'after');

  // prop:38.2.-1.*.93.-1.*.93.-1.*.1: grandchild create + pattern property 1.
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 93, -1, 0, 93, -1, 2, 38], ['grand', 1, 31, 32, 4]),
    0,
  );
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 93, -1, 2, 1], 7), 7);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 93, -1, 2, 1]), 7);
  const frontChild0 = front.get(5).children.get(0);
  const grand2 = frontChild0.children.get(2);
  assert.equal(grand2.pattern, 7, 'grandchild pattern field stored');
  assert.equal(grand2.x, 31, 'pattern write left grandchild create x intact');
  assert.equal(frontChild0.pattern, 0, 'child pattern untouched by grandchild write');
  assert.equal(front.get(5).pattern, 0, 'parent pattern untouched by grandchild write');

  // prop:37.2.-1.*.93.-1.*.46: blend clamps [0,4] and truncates to int32.
  assert.equal(prop(player, [37, 2, -1, 5, 93, -1, 3, 46]), 0, 'blend default');
  assert.equal(prop(player, [37, 2, -1, 5, 93, -1, 3, 46], 99), 4, 'blend high clamp');
  assert.equal(prop(player, [37, 2, -1, 5, 93, -1, 3, 46], -1), 0, 'blend low clamp');
  assert.equal(prop(player, [37, 2, -1, 5, 93, -1, 3, 46], 2.9), 2, 'blend int truncation');

  // prop:38.2.-1.*.93.-1.*.56: child wipe_copy normalizes non-zero to 1.
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 56]), 0, 'wipe_copy default');
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 56], 5), 1, 'wipe_copy setne');
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 56]), 1);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 56], 0), 0, 'wipe_copy clear');
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 56], -3), 1, 'negative normalizes to 1');

  // prop:37.2.-1.*.23: color_rate clamps [0,255] on back object 5.
  assert.equal(prop(player, [37, 2, -1, 5, 23]), 0, 'color_rate default');
  assert.equal(prop(player, [37, 2, -1, 5, 23], 300), 255, 'color_rate high clamp');
  assert.equal(prop(player, [37, 2, -1, 5, 23], -12), 0, 'color_rate low clamp');
  assert.equal(prop(player, [37, 2, -1, 5, 23], 42.9), 42, 'color_rate int truncation');

  // prop:49.-1.*.2.-1.*.93.-1.*.27: child transparency via next-stage alias.
  assert.equal(
    prop(player, [49, -1, 1, 2, -1, 5, 93, -1, 0, 27]),
    255,
    'child transparency default 255',
  );
  assert.equal(
    prop(player, [49, -1, 1, 2, -1, 5, 93, -1, 0, 27], 300),
    255,
    'transparency high clamp',
  );
  assert.equal(
    prop(player, [49, -1, 1, 2, -1, 5, 93, -1, 0, 27], -9),
    0,
    'transparency low clamp',
  );
  assert.equal(prop(player, [49, -1, 1, 2, -1, 5, 93, -1, 0, 27], 88), 88);
  assert.equal(front.get(5).transparency ?? 255, 255, 'parent transparency untouched');
  // Leave the child at the non-empty text value so the round-trip asserts it.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 1, 99], ['persisted']), 0);

  const snap = await saveRoundTrip(player);
  assert.ok(snap.stageObjects, 'stage objects serialized');
  const front2 = player.objects[0];
  const back2 = player.objects[1];
  assert.equal(back2.get(5).children.get(9).z, 333, 'back child set_pos restored');
  assert.equal(front2.get(5).children.get(2).scale[1], 800, 'front child scale restored');
  assert.equal(front2.get(5).children.get(1).text.value, 'persisted', 'child text restored');
  assert.equal(
    front2.get(5).children.get(0).children.get(2).pattern,
    7,
    'grandchild pattern restored',
  );
  assert.equal(
    front2.get(5).children.get(0).children.get(2).x,
    31,
    'grandchild create x restored',
  );
  assert.equal(back2.get(5).children.get(3).blend, 2, 'child blend restored');
  assert.equal(front2.get(5).children.get(0).wipeCopy, true, 'child wipe_copy restored');
  assert.equal(back2.get(5).colorProps.colorRate, 42, 'color_rate restored');
  assert.equal(front2.get(5).children.get(0).transparency, 88, 'child transparency restored');
  assert.equal(front2.get(5).children.get(0).order ?? 0, 0, 'child order untouched');

  // Wipe promotion: typed back object installs over a wipe_copy front slot.
  assert.equal(await cmd(player, [37, 2, -1, 11, 38], ['wipe_back', 1, 50, 60, 1]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 11, 38], ['wipe_front', 1, 0, 0, 0]), 0);
  assert.equal(prop(player, [38, 2, -1, 11, 56], 1), 1, 'front slot wipe_copy on');
  await cmd(player, [7], [0, 300]);
  assert.equal(
    player.objects[0].get(11)?.name,
    'wipe_back',
    'back object promoted over wipe_copy front',
  );
  assert.equal(player.objects[0].get(11)?.x, 50, 'promoted back object keeps x');
  assert.ok(calls.wipeShow.length >= 1, 'wipe handed the new page to the display');
});

test('alias create paths and child button state (cmd:49.-1.*.2.-1.*.38 cmd:49.-1.*.2.-1.*.93.-1.*.38 cmd:49.-1.*.2.-1.*.93.-1.*.96) mark dirty and persist select state', async () => {
  const {player} = makePlayer();
  // cmd:49.-1.*.2.-1.*.38: alias index 1 maps to front root 38.
  player.objectsDirty = false;
  assert.equal(
    await cmd(player, [49, -1, 1, 2, -1, 5, 38], ['alias_front', 1, 12, 34, 2]),
    0,
  );
  assert.equal(player.objectsDirty, true, 'front create marks main objects dirty');
  assert.equal(player.objects[0].get(5).name, 'alias_front');
  assert.equal(player.objects[0].get(5).x, 12);
  assert.equal(player.objects[0].get(5).pattern, 2);
  // Alias index 0 maps to back root 37.
  assert.equal(
    await cmd(player, [49, -1, 0, 2, -1, 6, 38], ['alias_back', 1, 5, 6, 1]),
    0,
  );
  assert.equal(player.objects[1].get(6)?.name, 'alias_back');
  assert.equal(player.objects[0].get(6), undefined, 'back alias did not create front slot');

  // cmd:49.-1.*.2.-1.*.93.-1.*.38: nested child create through alias.
  player.objectsDirty = false;
  assert.equal(
    await cmd(player, [49, -1, 1, 2, -1, 5, 93, -1, 7, 38], ['alias_child', 1, 21, 22, 3]),
    0,
  );
  assert.equal(player.objectsDirty, true, 'nested create marks main objects dirty');
  const child7 = player.objects[0].get(5).children.get(7);
  assert.equal(child7?.name, 'alias_child');
  assert.equal(child7?.x, 21);

  // cmd:49.-1.*.2.-1.*.93.-1.*.96: select button state 96 -> getter 118 returns 3.
  assert.equal(
    await cmd(player, [49, -1, 1, 2, -1, 5, 93, -1, 7, 96]),
    0,
    'button state 96 select',
  );
  assert.equal(
    await cmd(player, [49, -1, 1, 2, -1, 5, 93, -1, 7, 118]),
    3,
    'get_button_state reports select 3',
  );
  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 5, 93, -1, 7, 97]), 0);
  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 5, 93, -1, 7, 118]), 4);
  // Return to select so save/restore can round-trip the state.
  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 5, 93, -1, 7, 96]), 0);
  const snap = await saveRoundTrip(player);
  assert.ok(snap.stageObjects, 'stage objects serialized');
  assert.equal(
    await cmd(player, [49, -1, 1, 2, -1, 5, 93, -1, 7, 118]),
    3,
    'select state restored after load',
  );
  assert.equal(player.objects[0].get(5).children.get(7)?.x, 21);
});

test('weather type_a params and bright intevent (cmd:38.2.-1.*.130 cmd:37.2.-1.*.75.0) compose with save/restore and missing-object guard', async () => {
  const {player} = makePlayer();
  // cmd:38.2.-1.*.130: create_weather(129) then set_weather_param_type_a(130).
  assert.equal(await cmd(player, [38, 2, -1, 9, 129], ['rain', 1, 0, 0]), 0);
  const weather = player.objects[0].get(9);
  assert.equal(weather.type, 4);
  assert.equal(weather.weather.mode, 0, 'fresh weather object mode 0');
  assert.equal(
    await cmd(player, [38, 2, -1, 9, 130], [40, 7, 99], [0, 1, 15]),
    0,
    'weather type_a params',
  );
  assert.equal(weather.weather.mode, 1);
  assert.deepEqual(weather.weather.params, {0: 40, 1: 7}, 'type_a caps named ids above 0xe');
  assert.ok(Number.isFinite(weather.weather.started), 'weather spawn clock set');
  // Type B re-initializes params, skips id 6, and accepts id 15.
  assert.equal(await cmd(player, [38, 2, -1, 9, 131], [12, 34], [6, 15]), 0);
  assert.equal(weather.weather.mode, 2);
  assert.deepEqual(weather.weather.params, {15: 34});
  const snap = await saveRoundTrip(player);
  assert.ok(snap.stageObjects, 'weather object serialized in stage objects');
  const restored = player.objects[0].get(9);
  assert.equal(restored.weather.mode, 2, 'weather mode restored');
  assert.deepEqual(restored.weather.params, {15: 34}, 'weather params restored');

  // cmd:37.2.-1.*.75.0: bright intevent (75.0), check (75.5), wait_key (75.10).
  assert.equal(await cmd(player, [37, 2, -1, 5, 75, 0], [200, 1000, 0, 0]), 0);
  const back5 = player.objects[1].get(5);
  assert.equal(back5.colorProps.bright, 200, 'bright target stored immediately');
  assert.equal(back5.intEvents.has('ch:75'), true, 'ch:75 one-shot event recorded');
  // Missing target object: command 75 must stay a handled no-op (no throw).
  assert.equal(await cmd(player, [37, 2, -1, 77, 75, 0], [200, 1000, 0, 0]), 0);
  assert.equal(player.objects[1].has(77), false, 'missing object command 75 creates nothing');
  assert.equal(await cmd(player, [37, 2, -1, 5, 75, 5]), 1, 'active bright event checks 1');
  player.skipping = true;
  assert.equal(await cmd(player, [37, 2, -1, 5, 75, 10]), 1, 'skipped wait_key reports 1');
  assert.equal(back5.intEvents.has('ch:75'), false, 'wait_key clears the one-shot event');
  assert.equal(back5.colorProps.bright, 200, 'event clear keeps the base value');
});

test('EXCALL alloc/free, back set_pos and alias child/opacity/clip props (cmd:65.2.2.-1.*.93.-1.*.48 prop:65.-1.*.1.2.-1.*.93.-1.*.2 prop:65.-1.*.1.2.-1.*.93.-1.*.55 prop:65.-1.*.1.2.-1.*.93.-1.*.1 cmd:65.-1.*.1.2.-1.*.72.4 cmd:65.-1.*.1.2.-1.*.93.-1.*.72.4 prop:65.1.2.-1.*.2 prop:65.1.2.-1.*.93.-1.*.18 prop:65.1.2.-1.*.93.-1.*.19 prop:65.1.2.-1.*.93.-1.*.20 prop:65.1.2.-1.*.93.-1.*.22)', async () => {
  const {player} = makePlayer();
  assert.equal(await cmd(player, [65, 4]), 0, 'excall alloc');
  assert.equal(player.excallAllocated, true);

  // cmd:65.2.2.-1.*.93.-1.*.48: EXCALL back parent + missing child set_pos.
  assert.equal(await cmd(player, [65, 2, 2, -1, 5, 38], ['sys_back', 1, 0, 0, 0]), 0);
  assert.equal(player.systemBackObjects.get(5)?.name, 'sys_back');
  assert.equal(await cmd(player, [65, 2, 2, -1, 5, 93, -1, 9, 48], [321, 654, 77]), 0);
  const backChild = player.systemBackObjects.get(5).children.get(9);
  assert.ok(backChild, 'EXCALL back child materialized');
  assert.deepEqual([backChild.x, backChild.y, backChild.z], [321, 654, 77]);
  assert.equal(player.systemObjects?.has(5) ?? false, false, 'front system page untouched');

  // Story save excludes the EXCALL partition; restore frees the allocation.
  const snap = await saveRoundTrip(player);
  assert.ok(snap.stageObjects, 'stage objects serialized');
  assert.equal(player.excallAllocated, false, 'load reinit frees EXCALL');
  assert.equal(player.systemBackObjects, undefined, 'EXCALL back page discarded by story save');

  // Re-allocate and populate the EXCALL system-front page.
  assert.equal(await cmd(player, [65, 4]), 0, 're-alloc excall');
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 38], ['ex_p', 1, 10, 20, 0]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 93, -1, 0, 38], ['ex_c', 1, 1, 2, 3]), 0);
  const storyChild0 = player.objects[0].get(5).children.get(0);
  const exChild0 = player.systemObjects.get(5).children.get(0);

  // prop:65.-1.*.1.2.-1.*.93.-1.*.1: pattern 1 via story alias (z=0) and excall alias (z=1).
  assert.equal(prop(player, [65, -1, 0, 1, 2, -1, 5, 93, -1, 0, 1], 6), 6);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 1]), 6);
  assert.equal(storyChild0.pattern, 6, 'story alias child pattern field');
  assert.equal(storyChild0.x, 0, 'pattern write did not touch story child x');
  assert.equal(prop(player, [65, -1, 1, 1, 2, -1, 5, 93, -1, 0, 1], 8), 8);
  assert.equal(prop(player, [65, 1, 2, -1, 5, 93, -1, 0, 1]), 8);
  assert.equal(exChild0.pattern, 8, 'EXCALL alias child pattern field');
  assert.equal(exChild0.x, 1, 'pattern write did not touch EXCALL child x');
  assert.equal(storyChild0.pattern, 6, 'story child pattern untouched by EXCALL write');

  // prop:65.-1.*.1.2.-1.*.93.-1.*.2: child layer 2 via both alias routes.
  assert.equal(prop(player, [65, -1, 0, 1, 2, -1, 5, 93, -1, 0, 2], 21), 21);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 2]), 21);
  assert.equal(storyChild0.layer, 21, 'story child layer stored');
  assert.equal(storyChild0.order ?? 0, 0, 'layer write did not touch child order');
  assert.equal(prop(player, [65, -1, 1, 1, 2, -1, 5, 93, -1, 0, 2], 22), 22);
  assert.equal(prop(player, [65, 1, 2, -1, 5, 93, -1, 0, 2]), 22);
  assert.equal(exChild0.layer, 22);
  assert.equal(storyChild0.layer, 21, 'story child layer untouched by EXCALL alias');

  // prop:65.-1.*.1.2.-1.*.93.-1.*.55: child order 55 via both alias routes.
  assert.equal(prop(player, [65, -1, 0, 1, 2, -1, 5, 93, -1, 0, 55], 31), 31);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 55]), 31);
  assert.equal(storyChild0.order, 31);
  assert.equal(prop(player, [65, -1, 1, 1, 2, -1, 5, 93, -1, 0, 55], 63), 63);
  assert.equal(prop(player, [65, 1, 2, -1, 5, 93, -1, 0, 55]), 63);
  assert.equal(exChild0.order, 63);
  assert.equal(storyChild0.order, 31, 'story child order untouched by EXCALL alias');

  // prop:65.1.2.-1.*.2: EXCALL front flat object layer and front dirty tracking.
  assert.equal(prop(player, [65, 1, 2, -1, 5, 2]), 0, 'EXCALL front layer default');
  player.systemObjectsDirty = false;
  assert.equal(prop(player, [65, 1, 2, -1, 5, 2], 9), 9);
  assert.equal(prop(player, [65, 1, 2, -1, 5, 2]), 9);
  assert.equal(player.systemObjects.get(5).layer, 9, 'EXCALL front layer field stored');
  assert.equal(
    player.systemObjectsDirty,
    true,
    'EXCALL front edit marks systemObjectsDirty (65.1 member 1)',
  );
  assert.equal(player.objects[0].get(5).layer ?? 0, 0, 'story front layer untouched');

  // prop:65.1.2.-1.*.93.-1.*.18/19/20/22: clip_use + bounds on EXCALL front child.
  assert.equal(prop(player, [65, 1, 2, -1, 5, 93, -1, 0, 18]), 0, 'clip_use default');
  assert.equal(
    prop(player, [65, 1, 2, -1, 5, 93, -1, 0, 18], 7),
    1,
    'clip_use setne normalizes to 1',
  );
  assert.equal(prop(player, [65, 1, 2, -1, 5, 93, -1, 0, 18], 0), 0, 'clip_use zero clears');
  assert.equal(prop(player, [65, 1, 2, -1, 5, 93, -1, 0, 18], -3), 1);
  assert.equal(prop(player, [65, 1, 2, -1, 5, 93, -1, 0, 19]), 0, 'clip bound 19 default');
  assert.equal(prop(player, [65, 1, 2, -1, 5, 93, -1, 0, 19], -12), -12, 'clip bound 19 raw');
  assert.equal(prop(player, [65, 1, 2, -1, 5, 93, -1, 0, 20]), 0, 'clip bound 20 default');
  assert.equal(prop(player, [65, 1, 2, -1, 5, 93, -1, 0, 20], 34), 34, 'clip bound 20 raw');
  assert.equal(prop(player, [65, 1, 2, -1, 5, 93, -1, 0, 22]), 0, 'clip bound 22 default');
  assert.equal(prop(player, [65, 1, 2, -1, 5, 93, -1, 0, 22], -7), -7, 'clip bound 22 raw');
  assert.deepEqual(exChild0.clip, [1, -12, 34, 0, -7], 'clip vector fields independent');
  assert.equal(prop(player, [65, 1, 2, -1, 5, 93, -1, 0, 18]), 1);
  assert.equal(prop(player, [65, 1, 2, -1, 5, 93, -1, 0, 19]), -12);
  assert.equal(prop(player, [65, 1, 2, -1, 5, 93, -1, 0, 20]), 34);
  assert.equal(prop(player, [65, 1, 2, -1, 5, 93, -1, 0, 22]), -7);

  // cmd:65.-1.*.1.2.-1.*.72.4: flat opacity event wait via story alias (z=0).
  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 5, 72, 0], [64, 1000, 0, 0, 255]), 0);
  const story5 = player.objects[0].get(5);
  assert.equal(story5.transparency, 64, 'opacity target stored immediately');
  assert.ok(story5.opacity, 'opacity animation installed');
  player.objectsDirty = false;
  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 5, 72, 4]), 0);
  assert.equal(player.objectsDirty, false, 'opacity wait is read-only (no dirty re-mark)');
  assert.equal(story5.opacity, undefined, 'wait clears the opacity animation');
  assert.equal(story5.transparency, 64, 'target transparency remains after wait');

  // cmd:65.-1.*.1.2.-1.*.93.-1.*.72.4: nested child opacity wait via alias chain.
  assert.equal(
    await cmd(player, [65, -1, 0, 1, 2, -1, 5, 93, -1, 0, 72, 0], [96, 1000, 0, 0, 255]),
    0,
  );
  assert.equal(storyChild0.transparency, 96);
  assert.ok(storyChild0.opacity);
  player.objectsDirty = false;
  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 5, 93, -1, 0, 72, 4]), 0);
  assert.equal(player.objectsDirty, false, 'child opacity wait is read-only');
  assert.equal(storyChild0.opacity, undefined);
  assert.equal(story5.transparency, 64, 'parent opacity untouched by child wait');
});

test('EXCALL stage aliases route child offsets/button state/layer and 71.0/72.0 events (prop:65.0.-1.*.2.-1.*.93.-1.*.54.-1.* cmd:65.0.-1.*.2.-1.*.93.-1.*.95 cmd:65.1.2.-1.*.72.0 prop:65.1.2.-1.*.93.-1.*.2 prop:65.1.2.-1.*.93.-1.*.63.-1.* prop:65.1.2.-1.*.93.-1.*.93.-1.*.63.-1.* cmd:65.-1.*.1.2.-1.*.71.0 prop:65.-1.*.1.2.-1.*.93.-1.*.63.-1.*) through EXCALL alloc/free save round-trip', async () => {
  const {player} = makePlayer();
  assert.equal(await cmd(player, [65, 4]), 0, 'excall alloc');
  assert.equal(player.excallAllocated, true);

  // Populate EXCALL front and back stage object chains.
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 38], ['ex_front', 1, 10, 20, 0]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 93, -1, 1, 38], ['ex_child', 1, 1, 2, 0]), 0);
  assert.equal(
    await cmd(player, [65, 1, 2, -1, 5, 93, -1, 1, 93, -1, 2, 38], ['ex_grand', 1, 3, 4, 0]),
    0,
  );
  assert.equal(await cmd(player, [65, 0, -1, 0, 2, -1, 5, 38], ['ex_back', 1, 0, 0, 0]), 0);
  assert.equal(
    await cmd(player, [65, 0, -1, 0, 2, -1, 5, 93, -1, 1, 38], ['ex_back_child', 1, 1, 2, 0]),
    0,
  );
  const exFront = player.systemObjects.get(5);
  const exFrontChild = exFront.children.get(1);
  const exFrontGrand = exFrontChild.children.get(2);
  const exBack = player.systemBackObjects.get(5);
  const exBackChild = exBack.children.get(1);
  assert.equal(exFront.name, 'ex_front');
  assert.equal(exBack.name, 'ex_back');

  // cmd:65.0.-1.*.2.-1.*.93.-1.*.95: button state normal/select on EXCALL back and front aliases.
  assert.equal(await cmd(player, [65, 0, -1, 0, 2, -1, 5, 93, -1, 1, 96]), 0);
  assert.equal(await cmd(player, [65, 0, -1, 0, 2, -1, 5, 93, -1, 1, 118]), 3);
  assert.equal(await cmd(player, [65, 0, -1, 0, 2, -1, 5, 93, -1, 1, 95]), 0);
  assert.equal(await cmd(player, [65, 0, -1, 0, 2, -1, 5, 93, -1, 1, 118]), 0);
  assert.equal(exBackChild.disabled, false);
  assert.equal(exBackChild.buttonState, 'normal');
  assert.equal(await cmd(player, [65, 0, -1, 1, 2, -1, 5, 93, -1, 1, 96]), 0);
  assert.equal(await cmd(player, [65, 0, -1, 1, 2, -1, 5, 93, -1, 1, 118]), 3);
  assert.equal(await cmd(player, [65, 0, -1, 1, 2, -1, 5, 93, -1, 1, 95]), 0);
  assert.equal(await cmd(player, [65, 0, -1, 1, 2, -1, 5, 93, -1, 1, 118]), 0);
  assert.equal(exFrontChild.buttonState, 'normal');

  // prop:65.0.-1.*.2.-1.*.93.-1.*.54.-1.*: x offset vector on EXCALL back/front children.
  assert.equal(await cmd(player, [65, 0, -1, 0, 2, -1, 5, 93, -1, 1, 54, 2], [4]), 0);
  assert.equal(prop(player, [65, 0, -1, 0, 2, -1, 5, 93, -1, 1, 54, -1, 3], 321), 321);
  assert.equal(prop(player, [65, 0, -1, 0, 2, -1, 5, 93, -1, 1, 54, -1, 3]), 321);
  assert.equal(exBackChild.positionOffsets.x[3], 321, 'x offset stored in x vector');
  assert.equal(exBackChild.positionOffsets.y, undefined, 'x property 54 leaves y vector unset');
  assert.equal(await cmd(player, [65, 0, -1, 1, 2, -1, 5, 93, -1, 1, 54, 2], [3]), 0);
  assert.equal(prop(player, [65, 0, -1, 1, 2, -1, 5, 93, -1, 1, 54, -1, 1], 111), 111);
  assert.equal(prop(player, [65, 0, -1, 1, 2, -1, 5, 93, -1, 1, 54, -1, 1]), 111);
  assert.equal(exFrontChild.positionOffsets.x[1], 111);

  // prop:65.1.2.-1.*.93.-1.*.63.-1.*: y offset vector on EXCALL front child.
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 93, -1, 1, 63, 2], [4]), 0);
  assert.equal(prop(player, [65, 1, 2, -1, 5, 93, -1, 1, 63, -1, 2], 88), 88);
  assert.equal(prop(player, [65, 1, 2, -1, 5, 93, -1, 1, 63, -1, 2]), 88);
  assert.equal(exFrontChild.positionOffsets.y[2], 88, 'y offset stored in y vector');
  assert.equal(exFrontChild.positionOffsets.x[1], 111, 'y property preserved x offsets');

  // prop:65.1.2.-1.*.93.-1.*.93.-1.*.63.-1.*: y offset vector on EXCALL front grandchild.
  assert.equal(
    await cmd(player, [65, 1, 2, -1, 5, 93, -1, 1, 93, -1, 2, 63, 2], [3]),
    0,
  );
  assert.equal(
    prop(player, [65, 1, 2, -1, 5, 93, -1, 1, 93, -1, 2, 63, -1, 0], 67),
    67,
  );
  assert.equal(prop(player, [65, 1, 2, -1, 5, 93, -1, 1, 93, -1, 2, 63, -1, 0]), 67);
  assert.equal(exFrontGrand.positionOffsets.y[0], 67);
  assert.equal(exFrontChild.positionOffsets.y[2], 88, 'grandchild y offset leaves child slot');

  // cmd:65.1.2.-1.*.72.0: EXCALL front flat opacity event with 5 args.
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 72, 0], [128, 500, 0, 0, 255]), 0);
  assert.equal(exFront.transparency, 128, 'flat opacity event stores target transparency');
  assert.deepEqual(exFront.opacity, [128, 500, 0, 0, 255]);
  assert.ok(exFront.opacityStarted !== undefined);
  assert.equal(
    player.anchoredOpacities?.has(exFront.opacity),
    true,
    'EXCALL front opacity tuple is anchored',
  );
  assert.equal(exFront.intEvents?.get('ch:72')?.target, 128);

  // prop:65.1.2.-1.*.93.-1.*.2: EXCALL front child layer and dirty mark.
  player.systemObjectsDirty = false;
  assert.equal(prop(player, [65, 1, 2, -1, 5, 93, -1, 1, 2], 41), 41);
  assert.equal(prop(player, [65, 1, 2, -1, 5, 93, -1, 1, 2]), 41);
  assert.equal(exFrontChild.layer, 41);
  assert.equal(exFrontChild.order ?? 0, 0, 'layer write leaves child order untouched');
  assert.equal(exFront.layer ?? 0, 0, 'child layer write leaves parent layer untouched');
  assert.equal(player.systemObjectsDirty, true, 'EXCALL front child edit marks system dirty');

  // prop:65.-1.*.1.2.-1.*.93.-1.*.63.-1.*: next-stage alias child y offset vector.
  assert.equal(
    prop(player, [65, -1, 1, 1, 2, -1, 5, 93, -1, 1, 63, -1, 3], 53),
    53,
  );
  assert.equal(prop(player, [65, -1, 1, 1, 2, -1, 5, 93, -1, 1, 63, -1, 3]), 53);
  assert.equal(exFrontChild.positionOffsets.y[3], 53);
  assert.equal(exFrontChild.positionOffsets.y[2], 88, 'alias y offset leaves prior slot');

  // cmd:65.-1.*.1.2.-1.*.71.0: story alias rotate_z event.
  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 5, 71, 0], [90, 1000, 0, 0]), 0);
  const storyFront5 = player.objects[0].get(5);
  assert.equal(storyFront5.rotateZ, 90);
  const ev71 = storyFront5.intEvents?.get('ch:71');
  assert.equal(ev71?.mode, 0);
  assert.equal(ev71?.target, 90);
  assert.equal(ev71?.duration, 1000);
  assert.equal(ev71?.anchored, true);
  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 5, 71, 5]), 1);

  // Story save drops the EXCALL partition but keeps the story event state.
  const snap = await saveRoundTrip(player);
  assert.ok(snap.stageObjects, 'stage objects serialized');
  assert.equal(player.excallAllocated, false, 'load reinit frees EXCALL');
  assert.equal(player.systemBackObjects, undefined, 'EXCALL back page discarded by story save');
  assert.equal(player.objects[0].get(5).rotateZ, 90, 'story rotate_z restored');
  assert.equal(
    player.objects[0].get(5).intEvents?.get('ch:71')?.target,
    90,
    'story ch:71 event restored',
  );
  assert.equal(await cmd(player, [65, 4]), 0, 're-alloc excall');
  assert.equal(player.systemObjects.get(5), undefined, 'fresh EXCALL stage has no old object');
});

test('stage child chains, field setters, resize/init and 63.2/64.0/113.0 events (cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.38 cmd:65.-1.*.2.2.-1.*.93.-1.*.35 cmd:37.2.-1.*.93.4 prop:38.2.-1.*.93.-1.*.2 prop:37.2.-1.*.93.-1.*.2 cmd:37.2.-1.*.93.-1.*.49 cmd:38.2.-1.*.49 prop:38.2.-1.*.55 cmd:49.-1.*.2.-1.*.93.-1.*.95 cmd:38.2.-1.*.93.-1.*.63.2 cmd:38.2.-1.*.93.-1.*.64.0 cmd:38.2.-1.*.93.-1.*.113.-1.*.0 cmd:38.2.-1.*.93.-1.*.35) survive save/restore', async () => {
  const {player} = makePlayer();
  const front5 = player.objects[0].get(5);
  const back5 = player.objects[1].get(5);

  // cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.38: story-back alias creates grandchild under child 1.
  assert.equal(await cmd(player, [37, 2, -1, 5, 93, -1, 1, 38], ['back_child1', 1, 5, 6, 0]), 0);
  assert.equal(
    await cmd(
      player,
      [65, -1, 0, 2, 2, -1, 5, 93, -1, 1, 93, -1, 2, 38],
      ['grand_back', 1, 12, 34, 3],
    ),
    0,
  );
  const backChild1 = back5.children.get(1);
  const grandBack = backChild1.children.get(2);
  assert.equal(grandBack.name, 'grand_back');
  assert.equal(grandBack.type, 2);
  assert.equal(grandBack.x, 12);
  assert.equal(grandBack.y, 34);
  assert.equal(grandBack.pattern, 3, 'create 38 uses pattern argument 4');
  assert.equal(grandBack.frames[3]?.pattern, 3, 'grandchild frame loaded at pattern 3');
  assert.equal(grandBack.visible, true);
  assert.equal(backChild1.name, 'back_child1');
  assert.equal(back5.x, 0, 'grandchild create leaves parent x untouched');

  // cmd:65.-1.*.2.2.-1.*.93.-1.*.35: deleting child 1 keeps sibling child 3.
  assert.equal(await cmd(player, [37, 2, -1, 5, 93, -1, 3, 38], ['back_sib', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [65, -1, 0, 2, 2, -1, 5, 93, -1, 1, 35]), 0);
  assert.equal(back5.children.has(1), false, 'init command 35 deleted target child');
  assert.equal(back5.children.has(3), true, 'init command 35 kept sibling child');

  // cmd:37.2.-1.*.93.4: child-vector resize materializes missing parent and truncates children.
  assert.equal(await cmd(player, [37, 2, -1, 7, 93, 4], [2]), 0);
  const back7 = player.objects[1].get(7);
  assert.ok(back7, 'array 4 access materialized missing back parent');
  assert.equal(back7.childCount, 2);
  for (const id of [0, 1, 2]) {
    assert.equal(await cmd(player, [37, 2, -1, 7, 93, -1, id, 38], [`seven${id}`, 1, 0, 0, 0]), 0);
  }
  assert.equal(await cmd(player, [37, 2, -1, 7, 93, 4], [1]), 0);
  assert.equal(back7.childCount, 1);
  assert.equal(back7.children.has(0), true);
  assert.equal(back7.children.has(1), false);
  assert.equal(back7.children.has(2), false);

  // prop:38.2.-1.*.93.-1.*.2 and prop:37.2.-1.*.93.-1.*.2: child layer on both stages.
  player.objectsDirty = false;
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 2], 17), 17);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 2]), 17);
  assert.equal(front5.children.get(0).layer, 17);
  assert.equal(front5.children.get(0).order ?? 0, 0);
  assert.equal(player.objectsDirty, true);
  assert.equal(prop(player, [37, 2, -1, 5, 93, -1, 0, 2], 23), 23);
  assert.equal(prop(player, [37, 2, -1, 5, 93, -1, 0, 2]), 23);
  assert.equal(back5.children.get(0).layer, 23);
  assert.equal(back5.children.get(0).order ?? 0, 0);

  // cmd:37.2.-1.*.93.-1.*.49: back child set_scale, parent scale untouched.
  assert.equal(await cmd(player, [37, 2, -1, 5, 93, -1, 0, 49], [700, 800, 900]), 0);
  assert.deepEqual(back5.children.get(0).scale, [700, 800]);
  assert.equal(back5.children.get(0).scaleZ, 900);
  assert.equal(prop(player, [37, 2, -1, 5, 12]), 1000, 'back parent scale_x untouched');

  // cmd:38.2.-1.*.49: front flat set_scale.
  assert.equal(await cmd(player, [38, 2, -1, 5, 49], [1500, 1600, 1700]), 0);
  assert.deepEqual(front5.scale, [1500, 1600]);
  assert.equal(front5.scaleZ, 1700);
  assert.equal(prop(player, [38, 2, -1, 5, 12]), 1500);
  assert.equal(prop(player, [38, 2, -1, 5, 13]), 1600);
  assert.equal(prop(player, [38, 2, -1, 5, 14]), 1700);
  assert.equal(front5.children.get(0).scale, undefined, 'flat set_scale leaves child scale unset');

  // prop:38.2.-1.*.55: front flat order with dirty tracking.
  player.objectsDirty = false;
  assert.equal(prop(player, [38, 2, -1, 5, 55], 42), 42);
  assert.equal(prop(player, [38, 2, -1, 5, 55]), 42);
  assert.equal(front5.order, 42);
  assert.equal(front5.children.get(0).order ?? 0, 0);
  assert.equal(player.objectsDirty, true);

  // cmd:49.-1.*.2.-1.*.93.-1.*.95: alias child button state normal after select.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 2, 38], ['front_child2', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 5, 93, -1, 2, 96]), 0);
  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 5, 93, -1, 2, 118]), 3);
  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 5, 93, -1, 2, 95]), 0);
  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 5, 93, -1, 2, 118]), 0);
  assert.equal(front5.children.get(2).buttonState, 'normal');
  assert.equal(front5.children.get(2).disabled, false);

  // cmd:38.2.-1.*.93.-1.*.63.2 and cmd:38.2.-1.*.93.-1.*.113.-1.*.0: y offsets + offset event.
  const frontChild0 = front5.children.get(0);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 63, 2], [4]), 0);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 63, -1, 2], 77), 77);
  assert.equal(frontChild0.positionOffsets.y.length, 4);
  assert.equal(frontChild0.positionOffsets.y[2], 77);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 113, 1], [4]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 113, -1, 2, 0], [75, 500, 0, 0]), 0);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 63, -1, 2]), 75);
  const yOffsetEvent = frontChild0.offsetEvents.y.get(2);
  assert.equal(yOffsetEvent.time.duration, 500);
  assert.equal(yOffsetEvent.anchored, true);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 63, 2], [2]), 0);
  assert.equal(frontChild0.positionOffsets.y.length, 2);
  assert.equal(frontChild0.offsetEvents.y.has(2), false, 'resize 63.2 purges truncated event slot');
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 63, -1, 1]), 0);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 63, -1, 2]), 0);

  // cmd:38.2.-1.*.93.-1.*.64.0: child y position event installs DOM event and channel state.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 64, 0], [240, 1000, 0, 0]), 0);
  assert.equal(frontChild0.y, 240);
  assert.equal(front5.y, 0, 'child y event leaves parent y untouched');
  const ev64 = frontChild0.intEvents?.get('ch:64');
  assert.equal(ev64?.mode, 0);
  assert.equal(ev64?.target, 240);
  assert.equal(ev64?.anchored, true);
  const dom64 = frontChild0.positionEvents?.y;
  assert.ok(dom64, 'child y event records positionEvents.y');
  assert.equal(dom64.from, 0);
  assert.equal(dom64.time.duration, 1000);

  // cmd:38.2.-1.*.93.-1.*.35: front child init deletes only the target child.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 3, 38], ['front_del', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 4, 38], ['front_keep', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 3, 35]), 0);
  assert.equal(front5.children.has(3), false, 'init command 35 deleted target front child');
  assert.equal(front5.children.has(4), true, 'init command 35 kept sibling front child');
  assert.equal(front5.children.get(4).name, 'front_keep');

  const snap = await saveRoundTrip(player);
  assert.ok(snap.stageObjects, 'stage objects serialized');
  const restoredFront5 = player.objects[0].get(5);
  assert.equal(restoredFront5.order, 42);
  assert.deepEqual(restoredFront5.scale, [1500, 1600]);
  assert.equal(restoredFront5.scaleZ, 1700);
  assert.equal(restoredFront5.children.get(0).layer, 17);
  assert.equal(restoredFront5.children.get(0).y, 240);
  assert.equal(restoredFront5.children.get(2).buttonState, 'normal');
  assert.equal(restoredFront5.children.has(3), false);
  assert.equal(restoredFront5.children.has(4), true);
  const restoredBack5 = player.objects[1].get(5);
  assert.equal(restoredBack5.children.get(0).layer, 23);
  assert.deepEqual(restoredBack5.children.get(0).scale, [700, 800]);
  assert.equal(restoredBack5.children.get(0).scaleZ, 900);
  assert.equal(restoredBack5.children.has(1), false);
  assert.equal(restoredBack5.children.has(3), true);
  assert.equal(restoredBack5.children.get(3).name, 'back_sib');
});

test('movie create/resume and alias init paths compose across object media and stage aliases (cmd:37.2.-1.*.120 cmd:38.2.-1.*.126 cmd:65.-1.*.1.2.-1.*.35)', async () => {
  const {player, display} = makePlayer();
  const media = [];
  display.openMovie = async (name, loop) => ({
    name,
    loop,
    width: 640,
    height: 360,
    active: true,
    playing: false,
    duration: 1000,
    rawTime: 0,
    play() {
      media.push(['play', name]);
    },
    pause() {
      media.push(['pause', name]);
    },
    close() {
      media.push(['close', name]);
    },
    endLoop() {},
    seek() {},
    setVolume() {},
  });

  assert.equal(await cmd(player, [38, 2, -1, 4, 38], ['front_sib', 1, 0, 0, 0]), 0);

  // cmd:37.2.-1.*.120: create_movie on back object 5 opens, plays and registers the movie.
  assert.equal(await cmd(player, [37, 2, -1, 5, 120], ['movie.omv', 1, 30, 40]), 0);
  const backMovieObject = player.objects[1].get(5);
  assert.equal(backMovieObject.type, 9);
  assert.equal(backMovieObject.name, 'movie.omv');
  assert.equal(backMovieObject.x, 30);
  assert.equal(backMovieObject.y, 40);
  assert.equal(backMovieObject.visible, true);
  assert.deepEqual(backMovieObject.movieMeta, {
    loop: false,
    autoFree: true,
    readyOnly: false,
    realTime: true,
  });
  assert.equal(backMovieObject.movie.name, 'movie.omv');
  assert.equal(backMovieObject.movie.loop, false);
  assert.equal(player.objectMovies.has(backMovieObject.movie), true);
  assert.deepEqual(
    media.filter((entry) => entry[1] === 'movie.omv'),
    [['play', 'movie.omv']],
  );

  // cmd:38.2.-1.*.126: movie resume on front object 6 calls play without pausing.
  assert.equal(await cmd(player, [38, 2, -1, 6, 120], ['front.omv', 1, 0, 0]), 0);
  const frontMovieObject = player.objects[0].get(6);
  assert.equal(frontMovieObject.type, 9);
  const playsBefore = media.filter(
    (entry) => entry[0] === 'play' && entry[1] === 'front.omv',
  ).length;
  const pausesBefore = media.filter(
    (entry) => entry[0] === 'pause' && entry[1] === 'front.omv',
  ).length;
  assert.equal(await cmd(player, [38, 2, -1, 6, 126]), 0);
  assert.equal(
    media.filter((entry) => entry[0] === 'play' && entry[1] === 'front.omv').length,
    playsBefore + 1,
    'movie resume command 126 starts playback',
  );
  assert.equal(
    media.filter((entry) => entry[0] === 'pause' && entry[1] === 'front.omv').length,
    pausesBefore,
    'movie resume command 126 never pauses',
  );

  // cmd:65.-1.*.1.2.-1.*.35: story alias object init deletes only the targeted object.
  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 5, 35]), 0);
  assert.equal(player.objects[0].has(5), false, 'alias init 35 deleted story object 5');
  assert.equal(player.objects[0].has(4), true, 'alias init 35 kept sibling story object');

  // Same command via the EXCALL front alias after allocation.
  assert.equal(await cmd(player, [65, 4]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 38], ['ex_clear', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [65, -1, 1, 1, 2, -1, 5, 35]), 0);
  assert.equal(player.systemObjects.has(5), false, 'EXCALL alias init 35 deleted front object 5');
});

// --- Lane 1 slice 2: VM-driven object interaction coverage -----------------

const l1s2I32 = (value) => [
  value & 0xff,
  (value >>> 8) & 0xff,
  (value >>> 16) & 0xff,
  value >>> 24,
];
const l1s2PushInt = (value) => [0x02, ...l1s2I32(10), ...l1s2I32(value)];
const l1s2PushStr = (index) => [0x02, ...l1s2I32(20), ...l1s2I32(index)];
const l1s2ElementPath = (...segments) => [
  0x08,
  ...segments.flatMap((segment) => l1s2PushInt(segment)),
];

function l1s2ArgList(forms) {
  const out = [...l1s2I32(forms.length)];
  for (let i = forms.length - 1; i >= 0; i--) out.push(...l1s2I32(forms[i]));
  return out;
}

function l1s2Call(path, argBytes, forms, retForm = 0) {
  return [
    ...l1s2ElementPath(...path),
    ...argBytes,
    0x30,
    ...l1s2I32(0),
    ...l1s2ArgList(forms),
    ...l1s2I32(0),
    ...l1s2I32(retForm),
  ];
}

function l1s2Assign(path, valueBytes, form) {
  return [
    ...l1s2ElementPath(...path),
    ...valueBytes,
    0x20,
    ...l1s2I32(13),
    ...l1s2I32(form),
    ...l1s2I32(1),
  ];
}

async function l1s2RunVm(player, code, strings = []) {
  const scene = {
    name: 'l1s2',
    code: Uint8Array.from([...code, 0x16]),
    strings,
    labels: [],
    entries: [0],
    properties: [],
    commands: [],
    commandNames: [],
  };
  const pack = {
    sceneNames: ['l1s2'],
    properties: [],
    propertyNames: [],
    commands: [],
    commandNames: [],
    commandScenes: [],
    scene: (name) => (name === 'l1s2' ? scene : undefined),
  };
  const vm = new SiglusVm(
    pack,
    {
      command: (command) => player.command(command),
      property: (path, value) => player.property(path, value),
      message: () => {},
      trace: () => {},
    },
    new AbortController().signal,
  );
  await vm.run('l1s2', 0);
}

test('slice2: VM-driven child set_pos/set_string, alias flat layer/order and EXCALL back child state compose with audio, save/restore and wipe promotion (cmd:37.2.-1.*.93.-1.*.48 cmd:38.2.-1.*.93.-1.*.99 prop:65.-1.*.1.2.-1.*.2 prop:65.-1.*.1.2.-1.*.55 cmd:65.2.2.-1.*.93.-1.*.48 prop:65.1.2.-1.*.2)', async () => {
  const {player, calls} = makePlayer();
  // Seed the story front text child and the EXCALL back/front parent slots.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 1, 39], ['before', 1, 0, 0]), 0);
  assert.equal(await cmd(player, [65, 4]), 0, 'excall alloc');
  assert.equal(await cmd(player, [65, 2, 2, -1, 5, 38], ['sys_back', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 5, 38], ['ex_front', 1, 0, 0, 0]), 0);

  // SIGLUS_MUTATION_RUN guard: the VM script drives the production Player
  // command/property dispatch through real SiglusVm bytecode.
  const code = [
    ...l1s2Call(
      [37, 2, -1, 5, 93, -1, 9, 48],
      [...l1s2PushInt(111), ...l1s2PushInt(222), ...l1s2PushInt(333)],
      [10, 10, 10],
    ),
    ...l1s2Call([38, 2, -1, 5, 93, -1, 1, 99], l1s2PushStr(0), [20]),
    ...l1s2Assign([65, -1, 0, 1, 2, -1, 5, 2], l1s2PushInt(9), 10),
    ...l1s2Assign([65, -1, 0, 1, 2, -1, 5, 55], l1s2PushInt(42), 10),
    ...l1s2Call(
      [65, 2, 2, -1, 5, 93, -1, 9, 48],
      [...l1s2PushInt(321), ...l1s2PushInt(654), ...l1s2PushInt(77)],
      [10, 10, 10],
    ),
    ...l1s2Assign([65, 1, 2, -1, 5, 2], l1s2PushInt(13), 10),
    ...l1s2Call([42, 1], l1s2PushStr(1), [20]),
  ];
  await l1s2RunVm(player, code, ['after_vm', 'lane1_bgm']);

  // cmd:37.2.-1.*.93.-1.*.48: story back child materialized with x/y/z.
  const storyBackChild = player.objects[1].get(5).children.get(9);
  assert.ok(storyBackChild, 'back child 9 materialized by set_pos');
  assert.deepEqual(
    [storyBackChild.x, storyBackChild.y, storyBackChild.z],
    [111, 222, 333],
    'back child set_pos applied all three coordinates',
  );
  // cmd:38.2.-1.*.93.-1.*.99: set_string updated the text child.
  const storyTextChild = player.objects[0].get(5).children.get(1);
  assert.equal(storyTextChild.text.value, 'after_vm', 'set_string stored the VM string');
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 93, -1, 1, 135]),
    'after_vm',
    'set_string read back through get_string',
  );
  // prop:65.-1.*.1.2.-1.*.2 / .55: alias flat layer/order land on the story front page.
  assert.equal(
    prop(player, [65, -1, 0, 1, 2, -1, 5, 2]),
    9,
    'alias story layer reads back',
  );
  assert.equal(
    prop(player, [65, -1, 0, 1, 2, -1, 5, 55]),
    42,
    'alias story order reads back',
  );
  assert.equal(player.objects[0].get(5).layer, 9, 'story front object layer from alias');
  assert.equal(player.objects[0].get(5).order, 42, 'story front object order from alias');
  assert.equal(player.objects[1].get(5).layer ?? 0, 0, 'alias story layer left back untouched');
  assert.equal(player.objects[1].get(5).order ?? 0, 0, 'alias story order left back untouched');
  // cmd:65.2.2.-1.*.93.-1.*.48: EXCALL back child set_pos.
  const exBackChild = player.systemBackObjects.get(5).children.get(9);
  assert.ok(exBackChild, 'EXCALL back child 9 materialized');
  assert.deepEqual(
    [exBackChild.x, exBackChild.y, exBackChild.z],
    [321, 654, 77],
    'EXCALL back child set_pos kept x/y/z',
  );
  // prop:65.1.2.-1.*.2: EXCALL front flat layer stored on system front page.
  assert.equal(player.systemObjects.get(5).layer, 13, 'EXCALL front layer stored');
  assert.equal(player.systemBackObjects.get(5).layer ?? 0, 0, 'EXCALL back layer untouched');
  assert.equal(player.objects[0].get(5).layer, 9, 'story layer untouched by EXCALL write');
  // Audio command from the same VM script reached the real audio service.
  assert.equal(calls.bgmStart.at(-1)?.[0], 'lane1_bgm', 'VM BGM command reached audio');

  // Save round-trip: story state persists while EXCALL is freed on load reinit.
  const snap = await saveRoundTrip(player);
  assert.ok(snap.stageObjects, 'stage objects serialized');
  assert.equal(snap.bgm, 'lane1_bgm', 'audio checkpoint serialized');
  assert.equal(player.excallAllocated, false, 'load reinit frees EXCALL');
  const restoredFront5 = player.objects[0].get(5);
  assert.equal(restoredFront5.layer, 9, 'restored alias layer');
  assert.equal(restoredFront5.order, 42, 'restored alias order');
  assert.equal(restoredFront5.children.get(1).text.value, 'after_vm', 'restored text child');
  assert.deepEqual(
    [
      player.objects[1].get(5).children.get(9).x,
      player.objects[1].get(5).children.get(9).y,
      player.objects[1].get(5).children.get(9).z,
    ],
    [111, 222, 333],
    'restored back child set_pos',
  );

  // Wipe promotion composes the restored story state with wipe_copy.
  assert.equal(prop(player, [38, 2, -1, 11, 56], 1), 1, 'front slot wipe_copy on');
  assert.equal(await cmd(player, [37, 2, -1, 11, 38], ['wipe_back', 1, 50, 60, 1]), 0);
  await cmd(player, [7], [0, 300]);
  assert.equal(player.objects[0].get(11)?.name, 'wipe_back', 'back object promoted');
  assert.equal(player.objects[0].get(11)?.x, 50);
  assert.ok(calls.wipeShow.length >= 1, 'wipe handed page to display');
});

test('slice2: child chains, alias create/pattern/scale/opacity and EXCALL clip properties compose with authored delays and save/restore (cmd:38.2.-1.*.93.-1.*.99 cmd:38.2.-1.*.93.-1.*.49 prop:65.-1.*.1.2.-1.*.93.-1.*.1 prop:38.2.-1.*.93.-1.*.93.-1.*.1 prop:37.2.-1.*.93.-1.*.46 prop:49.-1.*.2.-1.*.93.-1.*.27 prop:38.2.-1.*.93.-1.*.56 cmd:49.-1.*.2.-1.*.93.-1.*.38 cmd:65.-1.*.1.2.-1.*.72.4 cmd:65.-1.*.1.2.-1.*.93.-1.*.72.4)', async () => {
  const {player} = makePlayer();
  const delays = [];
  player.delay = async (ms, skippable) => {
    delays.push([ms, skippable]);
    return 0;
  };
  const front = player.objects[0];
  const back = player.objects[1];

  // cmd:38.2.-1.*.93.-1.*.99: text child create_string then set_string.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 1, 39], ['before', 1, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 1, 99], ['after']), 0);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 1, 135]), 'after');
  assert.equal(front.get(5).children.get(1).text.value, 'after');

  // cmd:38.2.-1.*.93.-1.*.49: front child set_scale.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 2, 49], [700, 800, 900]), 0);
  const frontChild2 = front.get(5).children.get(2);
  assert.ok(frontChild2, 'front child 2 materialized');
  assert.deepEqual(frontChild2.scale, [700, 800], 'child scale x/y');
  assert.equal(frontChild2.scaleZ, 900, 'child scale z');
  assert.equal(prop(player, [38, 2, -1, 5, 12]), 1000, 'parent scale untouched');

  // prop:38.2.-1.*.93.-1.*.93.-1.*.1: grandchild create + pattern property 1.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 38], ['child0', 1, 0, 0, 0]), 0);
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 93, -1, 0, 93, -1, 2, 38], ['grand', 1, 31, 32, 4]),
    0,
  );
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 93, -1, 2, 1], 7), 7);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 93, -1, 2, 1]), 7);
  const frontChild0 = front.get(5).children.get(0);
  const grand2 = frontChild0.children.get(2);
  assert.equal(grand2.pattern, 7, 'grandchild pattern stored');
  assert.equal(grand2.x, 31, 'grandchild create x intact');
  assert.equal(frontChild0.pattern, 0, 'child pattern untouched by grandchild write');

  // prop:37.2.-1.*.93.-1.*.46: child blend clamp [0,4].
  assert.equal(prop(player, [37, 2, -1, 5, 93, -1, 3, 46], 99), 4, 'blend high clamp');
  assert.equal(prop(player, [37, 2, -1, 5, 93, -1, 3, 46], -1), 0, 'blend low clamp');
  assert.equal(prop(player, [37, 2, -1, 5, 93, -1, 3, 46], 2.9), 2, 'blend truncation');

  // prop:38.2.-1.*.93.-1.*.56: child wipe_copy normalization.
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 56], 5), 1, 'wipe_copy nonzero -> 1');
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 56], 0), 0, 'wipe_copy zero -> 0');
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 56], -3), 1, 'wipe_copy negative -> 1');

  // cmd:49.-1.*.2.-1.*.93.-1.*.38: alias child create loads requested pattern and x/y.
  assert.equal(
    await cmd(player, [49, -1, 1, 2, -1, 5, 93, -1, 7, 38], ['alias_child', 1, 21, 22, 3]),
    0,
  );
  const aliasChild = front.get(5).children.get(7);
  assert.equal(aliasChild.name, 'alias_child');
  assert.equal(aliasChild.x, 21);
  assert.equal(aliasChild.y, 22);
  assert.equal(aliasChild.pattern, 3);
  assert.equal(aliasChild.frames[3]?.pattern, 3, 'alias child loaded pattern 3 frame');

  // prop:65.-1.*.1.2.-1.*.93.-1.*.1: story alias child pattern.
  assert.equal(prop(player, [65, -1, 0, 1, 2, -1, 5, 93, -1, 7, 1], 6), 6);
  assert.equal(prop(player, [65, -1, 0, 1, 2, -1, 5, 93, -1, 7, 1]), 6);
  assert.equal(aliasChild.pattern, 6, 'alias child pattern stored');
  assert.equal(aliasChild.layer ?? 0, 0, 'pattern write left layer untouched');

  // prop:49.-1.*.2.-1.*.93.-1.*.27: alias child transparency clamp.
  assert.equal(prop(player, [49, -1, 1, 2, -1, 5, 93, -1, 7, 27], 300), 255);
  assert.equal(prop(player, [49, -1, 1, 2, -1, 5, 93, -1, 7, 27], -9), 0);
  assert.equal(prop(player, [49, -1, 1, 2, -1, 5, 93, -1, 7, 27], 88), 88);

  // cmd:65.-1.*.1.2.-1.*.72.4: story alias flat opacity wait runs delay, clears state.
  assert.equal(
    await cmd(player, [65, -1, 0, 1, 2, -1, 5, 72, 0], [64, 1000, 0, 0, 255]),
    0,
  );
  const story5 = front.get(5);
  assert.equal(story5.transparency, 64, 'flat opacity target stored');
  assert.ok(story5.opacity, 'flat opacity animation installed');
  const delaysBeforeFlat = delays.length;
  player.objectsDirty = false;
  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 5, 72, 4]), 0);
  assert.equal(delays.length, delaysBeforeFlat + 1, 'flat opacity wait awaited delay');
  assert.ok(delays.at(-1)[0] > 0 && delays.at(-1)[0] <= 1000, 'delay uses remaining time');
  assert.equal(player.objectsDirty, false, 'flat opacity wait is read-only');
  assert.equal(story5.opacity, undefined, 'flat opacity animation cleared');
  assert.equal(story5.transparency, 64, 'flat opacity keeps target transparency');
  assert.equal(story5.intEvents?.has('ch:72') ?? false, false, 'flat wait clears ch:72');

  // cmd:65.-1.*.1.2.-1.*.93.-1.*.72.4: alias child opacity wait clears child state.
  assert.equal(
    await cmd(player, [65, -1, 0, 1, 2, -1, 5, 93, -1, 0, 72, 0], [96, 1000, 0, 0, 255]),
    0,
  );
  assert.equal(frontChild0.transparency, 96, 'child opacity target stored');
  assert.ok(frontChild0.opacity, 'child opacity animation installed');
  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 5, 93, -1, 0, 72, 4]), 0);
  assert.equal(frontChild0.opacity, undefined, 'child opacity animation cleared');
  assert.equal(frontChild0.transparency, 96, 'child opacity keeps target transparency');
  assert.equal(frontChild0.intEvents?.has('ch:72') ?? false, false, 'child wait clears ch:72');
  assert.equal(story5.transparency, 64, 'parent transparency untouched by child wait');

  // prop:65.1.2.-1.*.93.-1.*.18/19/20/22: EXCALL front child clip stack.
  assert.equal(await cmd(player, [65, 4]), 0, 'excall alloc');
  assert.equal(await cmd(player, [65, 1, 2, -1, 6, 38], ['ex_parent', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 6, 93, -1, 0, 38], ['ex_child', 1, 0, 0, 0]), 0);
  const exChild = player.systemObjects.get(6).children.get(0);
  assert.equal(prop(player, [65, 1, 2, -1, 6, 93, -1, 0, 18], 7), 1, 'clip_use normalizes');
  assert.equal(prop(player, [65, 1, 2, -1, 6, 93, -1, 0, 18], 0), 0, 'clip_use clears');
  assert.equal(prop(player, [65, 1, 2, -1, 6, 93, -1, 0, 19], -12), -12, 'clip left bound');
  assert.equal(prop(player, [65, 1, 2, -1, 6, 93, -1, 0, 20], 34), 34, 'clip top bound');
  assert.equal(prop(player, [65, 1, 2, -1, 6, 93, -1, 0, 22], -7), -7, 'clip bottom bound');
  assert.equal(prop(player, [65, 1, 2, -1, 6, 93, -1, 0, 18], 5), 1, 'clip_use nonzero -> 1');
  assert.deepEqual(exChild.clip, [1, -12, 34, 0, -7], 'clip vector fields independent');

  // cmd:49.-1.*.2.-1.*.93.-1.*.96: alias child button select round-trips.
  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 5, 93, -1, 7, 96]), 0);
  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 5, 93, -1, 7, 118]), 3);
  assert.equal(aliasChild.buttonState, 'select');
  const snap = await saveRoundTrip(player);
  assert.ok(snap.stageObjects, 'stage objects serialized');
  assert.equal(player.excallAllocated, false, 'load reinit frees EXCALL');
  const restoredFront5 = player.objects[0].get(5);
  assert.equal(restoredFront5.children.get(1).text.value, 'after', 'text child restored');
  assert.deepEqual(restoredFront5.children.get(2).scale, [700, 800], 'child scale restored');
  assert.equal(restoredFront5.children.get(2).scaleZ, 900, 'child scale z restored');
  assert.equal(
    restoredFront5.children.get(0).children.get(2).pattern,
    7,
    'grandchild pattern restored',
  );
  assert.equal(restoredFront5.children.get(0).wipeCopy, true, 'child wipe_copy restored');
  assert.equal(restoredFront5.children.get(7).pattern, 6, 'alias child pattern restored');
  assert.equal(restoredFront5.children.get(7).transparency, 88, 'alias child transparency restored');
  assert.equal(restoredFront5.children.get(7).buttonState, 'select', 'button select restored');
  assert.equal(
    player.objects[1].get(5).children.get(3).blend,
    2,
    'back child blend restored',
  );
});

test('slice2: weather type_a bounds, back color_rate, bright event, alias create and button state compose with save/restore and wipe (cmd:38.2.-1.*.130 prop:37.2.-1.*.23 cmd:37.2.-1.*.75.0 cmd:49.-1.*.2.-1.*.38 cmd:49.-1.*.2.-1.*.93.-1.*.96)', async () => {
  const {player, calls} = makePlayer();

  // cmd:38.2.-1.*.130: create_weather then type_a caps named ids at 0xe.
  assert.equal(await cmd(player, [38, 2, -1, 9, 129], ['rain', 1, 0, 0]), 0);
  const weather = player.objects[0].get(9);
  assert.equal(weather.type, 4);
  assert.equal(
    await cmd(player, [38, 2, -1, 9, 130], [40, 7, 99], [0, 1, 15]),
    0,
    'weather type_a params',
  );
  assert.equal(weather.weather.mode, 1, 'type_a mode');
  assert.deepEqual(weather.weather.params, {0: 40, 1: 7}, 'type_a rejects id 15');

  // cmd:37.2.-1.*.75.0: bright intevent set/check/wait_key.
  assert.equal(await cmd(player, [37, 2, -1, 5, 75, 0], [200, 1000, 0, 0]), 0);
  const back5 = player.objects[1].get(5);
  assert.equal(back5.colorProps.bright, 200, 'bright target stored');
  assert.equal(back5.intEvents.has('ch:75'), true, 'ch:75 one-shot recorded');
  assert.equal(await cmd(player, [37, 2, -1, 5, 75, 5]), 1, 'bright event active check');
  player.skipping = true;
  assert.equal(await cmd(player, [37, 2, -1, 5, 75, 10]), 1, 'skipped wait_key reports 1');
  assert.equal(back5.intEvents.has('ch:75'), false, 'wait_key clears one-shot event');
  assert.equal(back5.colorProps.bright, 200, 'event clear keeps base value');
  player.skipping = false;

  // prop:37.2.-1.*.23: color_rate clamps [0,255] with int truncation.
  assert.equal(prop(player, [37, 2, -1, 5, 23], 300), 255, 'color_rate high clamp');
  assert.equal(prop(player, [37, 2, -1, 5, 23], -12), 0, 'color_rate low clamp');
  assert.equal(prop(player, [37, 2, -1, 5, 23], 42.9), 42, 'color_rate truncation');
  assert.equal(prop(player, [37, 2, -1, 5, 23]), 42);

  // cmd:49.-1.*.2.-1.*.38: alias create routing to front/back pages.
  player.objectsDirty = false;
  assert.equal(
    await cmd(player, [49, -1, 1, 2, -1, 5, 38], ['alias_front', 1, 12, 34, 2]),
    0,
  );
  assert.equal(player.objectsDirty, true, 'alias front create marks dirty');
  assert.equal(player.objects[0].get(5).name, 'alias_front');
  assert.equal(player.objects[0].get(5).x, 12);
  assert.equal(player.objects[0].get(5).pattern, 2);
  assert.equal(await cmd(player, [49, -1, 0, 2, -1, 6, 38], ['alias_back', 1, 5, 6, 1]), 0);
  assert.equal(player.objects[1].get(6).name, 'alias_back');
  assert.equal(player.objects[0].get(6), undefined, 'back alias did not create front slot');

  // cmd:49.-1.*.2.-1.*.93.-1.*.96: alias child button state select -> 3.
  assert.equal(
    await cmd(player, [49, -1, 1, 2, -1, 5, 93, -1, 7, 38], ['alias_child', 1, 1, 2, 0]),
    0,
  );
  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 5, 93, -1, 7, 96]), 0);
  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 5, 93, -1, 7, 118]), 3);
  assert.equal(player.objects[0].get(5).children.get(7).buttonState, 'select');
  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 5, 93, -1, 7, 97]), 0);
  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 5, 93, -1, 7, 118]), 4);
  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 5, 93, -1, 7, 96]), 0);
  assert.equal(player.objects[0].get(5).children.get(7).disabled, false);

  // Audio + wipe_copied slot compose with the saved story state.
  await cmd(player, [42, 1], ['slice2_bgm']);
  assert.equal(prop(player, [38, 2, -1, 11, 56], 1), 1, 'front 11 wipe_copy on');
  assert.equal(await cmd(player, [37, 2, -1, 11, 38], ['wipe_back', 1, 70, 80, 1]), 0);
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'slice2_bgm', 'bgm serialized');
  assert.equal(player.objects[0].get(9).weather.mode, 1, 'weather mode restored');
  assert.deepEqual(player.objects[0].get(9).weather.params, {0: 40, 1: 7}, 'weather params restored');
  assert.equal(player.objects[1].get(5).colorProps.bright, 200, 'bright restored');
  assert.equal(player.objects[1].get(5).colorProps.colorRate, 42, 'color_rate restored');
  assert.equal(player.objects[0].get(5).name, 'alias_front', 'alias front create restored');
  assert.equal(player.objects[1].get(6).name, 'alias_back', 'alias back create restored');
  assert.equal(
    await cmd(player, [49, -1, 1, 2, -1, 5, 93, -1, 7, 118]),
    3,
    'button select state restored',
  );
  await cmd(player, [7], [0, 300]);
  assert.equal(player.objects[0].get(11)?.name, 'wipe_back', 'back object promoted over wipe_copy');
  assert.equal(player.objects[0].get(11)?.x, 70);
  assert.ok(calls.wipeShow.length >= 1, 'wipe handed page to display');
});

// --- Lane 1 slice 3: remaining high-priority object interaction coverage ---

test('slice3: stage/back child rects, centers, scale events, all_eve and nested alias creates compose with audio, save/restore and wipe promotion (cmd:37.2.-1.*.93.-1.*.158 cmd:37.2.-1.*.93.-1.*.68.0 cmd:37.2.-1.*.93.-1.*.40 cmd:38.2.-1.*.40 cmd:38.2.-1.*.158 cmd:38.2.-1.*.93.-1.*.68.0 cmd:38.2.-1.*.93.-1.*.91.0 cmd:38.2.-1.*.93.-1.*.93.-1.*.38 cmd:38.2.-1.*.67.0 cmd:65.-1.*.1.2.-1.*.67.0 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.93.-1.*.38)', async () => {
  const {player, calls} = makePlayer();
  const front = player.objects[0];
  const back = player.objects[1];

  // cmd:37.2.-1.*.93.-1.*.40: back child create_rect byte-wraps colors and clamps reversed size.
  assert.equal(
    await cmd(
      player,
      [37, 2, -1, 5, 93, -1, 8, 40],
      [100, 200, 50, 20, 300, -1, 0x123, 0x1ff, 1, 7, 9],
    ),
    0,
  );
  const backRect = back.get(5).children.get(8);
  assert.ok(backRect, 'back child rect materialized');
  assert.equal(backRect.type, 1);
  assert.deepEqual(backRect.rect, {
    left: 100,
    top: 200,
    right: 50,
    bottom: 20,
    r: 44,
    g: 255,
    b: 35,
    a: 255,
  });
  assert.deepEqual(
    backRect.frames[0].rgba,
    [44, 255, 35, 255],
    'rect color bytes wrap modulo 256',
  );
  assert.equal(backRect.frames[0].width, 0, 'reversed rect width clamped to 0');
  assert.equal(backRect.frames[0].height, 0, 'reversed rect height clamped to 0');
  assert.equal(backRect.x, 7);
  assert.equal(backRect.y, 9);
  assert.equal(backRect.visible, true);

  // cmd:38.2.-1.*.40: front flat create_rect wraps color bytes and honors 9-arg visible form.
  assert.equal(
    await cmd(player, [38, 2, -1, 9, 40], [10, 20, 110, 220, 266, -2, 30, 40, 1]),
    0,
  );
  const frontRect = front.get(9);
  assert.ok(frontRect, 'front rect materialized');
  assert.equal(frontRect.type, 1);
  assert.deepEqual(frontRect.rect, {
    left: 10,
    top: 20,
    right: 110,
    bottom: 220,
    r: 10,
    g: 254,
    b: 30,
    a: 40,
  });
  assert.deepEqual(frontRect.frames[0].rgba, [10, 254, 30, 40]);
  assert.equal(frontRect.frames[0].width, 100);
  assert.equal(frontRect.frames[0].height, 200);
  assert.equal(frontRect.visible, true);
  assert.equal(frontRect.x, 0, 'short create_rect keeps x default 0');
  assert.equal(frontRect.y, 0);

  // cmd:37.2.-1.*.93.-1.*.158: back child set_center (x, y, z) materializes and stores center.
  assert.equal(await cmd(player, [37, 2, -1, 5, 93, -1, 10, 158], [111, 222, 333]), 0);
  const backChild10 = back.get(5).children.get(10);
  assert.ok(backChild10, 'set_center materialized missing back child');
  assert.deepEqual(backChild10.center, [111, 222]);
  assert.equal(backChild10.centerZ, 333);
  assert.equal(prop(player, [37, 2, -1, 5, 93, -1, 10, 6]), 111);
  assert.equal(prop(player, [37, 2, -1, 5, 93, -1, 10, 7]), 222);
  assert.equal(prop(player, [37, 2, -1, 5, 93, -1, 10, 8]), 333);
  assert.equal(backChild10.centerRep, undefined, 'set_center did not touch center_rep');

  // cmd:38.2.-1.*.158: front flat set_center stores [x, y] and z.
  assert.equal(await cmd(player, [38, 2, -1, 12, 158], [77, 88, 99]), 0);
  const frontCenter = front.get(12);
  assert.deepEqual(frontCenter.center, [77, 88]);
  assert.equal(frontCenter.centerZ, 99);
  assert.equal(prop(player, [38, 2, -1, 12, 6]), 77);
  assert.equal(prop(player, [38, 2, -1, 12, 7]), 88);
  assert.equal(prop(player, [38, 2, -1, 12, 8]), 99);

  // cmd:37.2.-1.*.93.-1.*.68.0: back child scale_y event updates y and keeps x.
  assert.equal(await cmd(player, [37, 2, -1, 5, 93, -1, 8, 49], [700, 800]), 0);
  assert.equal(await cmd(player, [37, 2, -1, 5, 93, -1, 8, 68, 0], [300, 1000, 0, 0]), 0);
  assert.deepEqual(backRect.scale, [700, 300], 'scale_y event preserved x scale');
  assert.equal(backRect.scaleEvents?.y?.from, 800);
  assert.equal(backRect.scaleEvents?.y?.time?.duration, 1000);
  assert.equal(backRect.scaleEvents?.x, undefined);
  assert.equal(backRect.intEvents?.get('ch:68')?.target, 300);
  assert.equal(backRect.intEvents?.get('ch:68')?.mode, 0);

  // cmd:38.2.-1.*.93.-1.*.68.0: front child scale_y event writes the y channel.
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 93, -1, 3, 38], ['front_child3', 1, 10, 20, 0]),
    0,
  );
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 3, 49], [650, 750]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 3, 68, 0], [250, 1000, 0, 0]), 0);
  const frontChild3 = front.get(5).children.get(3);
  assert.ok(frontChild3);
  assert.deepEqual(frontChild3.scale, [650, 250]);
  assert.equal(frontChild3.scaleEvents?.y?.from, 750);
  assert.equal(frontChild3.scaleEvents?.x, undefined);
  assert.equal(frontChild3.intEvents?.get('ch:68')?.target, 250);
  assert.equal(frontChild3.x, 10, 'scale event did not move x');
  assert.equal(frontChild3.y, 20, 'scale event did not move y');
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 3, 68, 5]), 1, 'scale_y event active');

  // cmd:38.2.-1.*.93.-1.*.91.0: all_eve.end clears opacity/events/scale events.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 3, 72, 0], [128, 500, 0, 0, 255]), 0);
  assert.ok(frontChild3.opacity, 'child opacity installed before all_eve');
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 3, 91, 0]), 0);
  assert.equal(frontChild3.opacity, undefined, 'all_eve cleared opacity');
  assert.equal(frontChild3.scaleEvents, undefined, 'all_eve cleared scale events');
  assert.equal(frontChild3.positionEvents, undefined);
  assert.equal(frontChild3.intEvents?.size ?? 0, 0, 'all_eve cleared intEvents');
  assert.deepEqual(frontChild3.scale, [650, 250], 'all_eve preserved base scale');

  // cmd:38.2.-1.*.67.0: front flat scale_x event updates x and keeps y.
  assert.equal(await cmd(player, [38, 2, -1, 6, 38], ['front_flat6', 1, 5, 6, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 6, 49], [800, 900]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 6, 67, 0], [500, 1000, 0, 0]), 0);
  const frontFlat6 = front.get(6);
  assert.deepEqual(frontFlat6.scale, [500, 900]);
  assert.equal(frontFlat6.scaleEvents?.x?.from, 800);
  assert.equal(frontFlat6.scaleEvents?.y, undefined);
  assert.equal(
    frontFlat6.positionEvents,
    undefined,
    'scale_x event did not become a position event',
  );
  assert.equal(frontFlat6.intEvents?.get('ch:67')?.target, 500);
  assert.equal(frontFlat6.x, 5);

  // cmd:65.-1.*.1.2.-1.*.67.0: story alias flat scale_x event + op 3 ends the x event.
  assert.equal(await cmd(player, [38, 2, -1, 7, 38], ['alias_scale7', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 7, 49], [400, 500]), 0);
  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 7, 67, 0], [120, 1000, 0, 0]), 0);
  const aliasScale7 = front.get(7);
  assert.deepEqual(aliasScale7.scale, [120, 500]);
  assert.equal(aliasScale7.scaleEvents?.x?.from, 400);
  assert.equal(aliasScale7.intEvents?.has('ch:67'), true);
  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 7, 67, 3]), 0);
  assert.equal(aliasScale7.scaleEvents?.x, undefined, 'event end cleared scaleEvents.x');
  assert.equal(aliasScale7.intEvents?.has('ch:67') ?? false, false, 'event end cleared ch:67');
  assert.deepEqual(aliasScale7.scale, [120, 500], 'event end preserved base scale');
  // A loop op (1) also replaces the DOM scale event before starting the channel.
  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 7, 67, 0], [150, 1000, 0, 0]), 0);
  assert.equal(aliasScale7.scaleEvents?.x?.from, 120);
  assert.deepEqual(aliasScale7.scale, [150, 500]);
  assert.equal(
    await cmd(player, [65, -1, 0, 1, 2, -1, 7, 67, 1], [150, 300, 500, 0, 0]),
    0,
  );
  assert.equal(aliasScale7.scaleEvents?.x, undefined, 'loop op cleared scaleEvents.x');
  assert.equal(aliasScale7.intEvents?.get('ch:67')?.mode, 1);
  assert.equal(aliasScale7.intEvents?.get('ch:67')?.target, 300);
  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 7, 67, 3]), 0);
  assert.equal(aliasScale7.intEvents?.has('ch:67') ?? false, false, 'loop end cleared ch:67');
  assert.deepEqual(aliasScale7.scale, [150, 500], 'loop end preserved base scale');

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.38: grandchild create loads requested pattern frame.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 38], ['child0', 1, 1, 2, 0]), 0);
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 93, -1, 0, 93, -1, 4, 38], ['grand4', 1, 31, 32, 4]),
    0,
  );
  const grand4 = front.get(5).children.get(0).children.get(4);
  assert.ok(grand4, 'grandchild 4 materialized');
  assert.equal(grand4.type, 2);
  assert.equal(grand4.name, 'grand4');
  assert.equal(grand4.x, 31);
  assert.equal(grand4.y, 32);
  assert.equal(grand4.visible, true);
  assert.equal(grand4.pattern, 4);
  assert.equal(grand4.frames[0], undefined, 'grandchild pattern 4 did not load frame 0');
  assert.equal(grand4.frames[4]?.pattern, 4, 'grandchild loaded pattern 4 frame');
  assert.equal(grand4.frames[4]?.name, 'grand4');

  // cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.93.-1.*.38: nested alias routes back/front grandchild creates.
  assert.equal(await cmd(player, [37, 2, -1, 5, 93, -1, 0, 38], ['back_child0', 1, 3, 4, 0]), 0);
  assert.equal(
    await cmd(
      player,
      [65, -1, 0, 0, -1, 0, 2, -1, 5, 93, -1, 0, 93, -1, 2, 38],
      ['alias_back_gc', 1, 21, 22, 1],
    ),
    0,
  );
  const backChild0 = back.get(5).children.get(0);
  const aliasBackGc = backChild0.children.get(2);
  assert.ok(aliasBackGc, 'nested alias routed back grandchild create to back page');
  assert.equal(aliasBackGc.name, 'alias_back_gc');
  assert.equal(aliasBackGc.x, 21);
  assert.equal(aliasBackGc.y, 22);
  assert.equal(aliasBackGc.pattern, 1);
  assert.equal(aliasBackGc.frames[1]?.pattern, 1);
  assert.equal(
    front.get(5).children.get(0).children.get(2),
    undefined,
    'back grandchild did not leak to front',
  );
  assert.equal(await cmd(player, [38, 2, -1, 6, 93, -1, 0, 38], ['front6_child0', 1, 0, 0, 0]), 0);
  assert.equal(
    await cmd(
      player,
      [65, -1, 0, 0, -1, 1, 2, -1, 6, 93, -1, 0, 93, -1, 3, 38],
      ['alias_front_gc', 1, 41, 42, 3],
    ),
    0,
  );
  const aliasFrontGc = front.get(6).children.get(0).children.get(3);
  assert.ok(aliasFrontGc, 'nested alias routed front grandchild create to front page');
  assert.equal(aliasFrontGc.name, 'alias_front_gc');
  assert.equal(aliasFrontGc.pattern, 3);
  assert.equal(
    back.get(6)?.children?.get(0)?.children?.get(3),
    undefined,
    'front grandchild did not leak to back',
  );

  // Cross-subsystem: audio + save/restore + wipe promotion over the authored state.
  assert.equal(await cmd(player, [42, 1], ['slice3_a']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'slice3_a', 'audio command reached real audio mock');
  assert.equal(prop(player, [38, 2, -1, 11, 56], 1), 1, 'front slot 11 wipe_copy on');
  assert.equal(await cmd(player, [37, 2, -1, 11, 38], ['wipe_back', 1, 70, 80, 1]), 0);
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'slice3_a', 'bgm checkpoint serialized');
  assert.ok(snap.stageObjects, 'stage objects serialized');
  const restoredFront = player.objects[0];
  const restoredBack = player.objects[1];
  assert.deepEqual(restoredBack.get(5).children.get(8).rect, {
    left: 100,
    top: 200,
    right: 50,
    bottom: 20,
    r: 44,
    g: 255,
    b: 35,
    a: 255,
  });
  assert.deepEqual(restoredBack.get(5).children.get(8).scale, [700, 300]);
  assert.deepEqual(restoredBack.get(5).children.get(10).center, [111, 222]);
  assert.equal(restoredBack.get(5).children.get(10).centerZ, 333);
  assert.deepEqual(restoredFront.get(12).center, [77, 88]);
  assert.deepEqual(restoredFront.get(9).frames[0].rgba, [10, 254, 30, 40]);
  assert.deepEqual(restoredFront.get(6).scale, [500, 900]);
  assert.deepEqual(restoredFront.get(7).scale, [150, 500]);
  assert.equal(restoredFront.get(5).children.get(0).children.get(4).pattern, 4);
  assert.equal(restoredBack.get(5).children.get(0).children.get(2).name, 'alias_back_gc');
  assert.equal(restoredFront.get(6).children.get(0).children.get(3).name, 'alias_front_gc');
  await cmd(player, [7], [0, 300]);
  assert.equal(player.objects[0].get(11)?.name, 'wipe_back', 'back object promoted over wipe_copy');
  assert.equal(player.objects[0].get(11)?.x, 70);
  assert.ok(calls.wipeShow.length >= 1, 'wipe handed page to display');
});

test('slice3: EXCALL alias stage create, button disable, child opacity event, object.f flags and grandchild number params compose with alloc/free save round-trip (cmd:65.0.-1.*.2.-1.*.38 cmd:65.0.-1.*.2.-1.*.93.-1.*.97 cmd:65.1.2.-1.*.93.-1.*.72.0 prop:65.1.2.-1.*.111.-1.* cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.132 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.134)', async () => {
  const {player} = makePlayer();
  const delays = [];
  player.delay = async (ms, skippable) => {
    delays.push([ms, skippable]);
    return 0;
  };
  assert.equal(await cmd(player, [65, 4]), 0, 'excall alloc');
  assert.equal(player.excallAllocated, true);

  // cmd:65.0.-1.*.2.-1.*.38: EXCALL alias back and front flat creates.
  assert.equal(
    await cmd(player, [65, 0, -1, 0, 2, -1, 5, 38], ['ex_back_obj', 1, 40, 50, 2]),
    0,
  );
  const exBack = player.systemBackObjects.get(5);
  assert.ok(exBack, 'EXCALL alias back create landed on systemBackObjects');
  assert.equal(exBack.name, 'ex_back_obj');
  assert.equal(exBack.x, 40);
  assert.equal(exBack.y, 50);
  assert.equal(exBack.pattern, 2);
  assert.equal(exBack.frames[2]?.pattern, 2);
  assert.equal(player.systemObjects.has(5), false, 'back alias create did not touch front system page');
  assert.equal(
    await cmd(player, [65, 0, -1, 1, 2, -1, 6, 38], ['ex_front_obj', 1, 60, 70, 3]),
    0,
  );
  const exFront = player.systemObjects.get(6);
  assert.ok(exFront, 'EXCALL alias front create landed on systemObjects');
  assert.equal(exFront.name, 'ex_front_obj');
  assert.equal(exFront.x, 60);
  assert.equal(exFront.y, 70);
  assert.equal(exFront.pattern, 3);
  assert.equal(exFront.frames[3]?.pattern, 3);
  assert.equal(
    player.systemBackObjects.has(6),
    false,
    'front alias create did not touch back system page',
  );
  assert.equal(player.objects[0].get(5).name === 'ex_front_obj', false);

  // cmd:65.0.-1.*.2.-1.*.93.-1.*.97: EXCALL alias child button disable form.
  assert.equal(
    await cmd(player, [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 38], ['ex_child7', 1, 1, 2, 0]),
    0,
  );
  const exChild7 = exFront.children.get(7);
  assert.ok(exChild7, 'EXCALL alias child materialized');
  assert.equal(await cmd(player, [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 97]), 0);
  assert.equal(exChild7.disabled, true, 'button 97 disabled the child');
  assert.equal(exChild7.buttonState, 'disable');
  assert.equal(await cmd(player, [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 118]), 4);
  assert.equal(await cmd(player, [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 96]), 0);
  assert.equal(await cmd(player, [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 118]), 3);
  assert.equal(exChild7.disabled, false);
  assert.equal(await cmd(player, [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 95]), 0);
  assert.equal(await cmd(player, [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 118]), 0);
  assert.equal(await cmd(player, [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 97]), 0);

  // cmd:65.1.2.-1.*.93.-1.*.72.0: EXCALL front child opacity set + wait.
  assert.equal(
    await cmd(player, [65, 1, 2, -1, 6, 93, -1, 7, 72, 0], [64, 1000, 0, 0, 200]),
    0,
  );
  assert.equal(exChild7.transparency, 64, 'EXCALL child opacity target stored');
  assert.deepEqual(exChild7.opacity, [64, 1000, 0, 0, 200], 'opacity tuple kept from value 200');
  assert.equal(exChild7.intEvents?.get('ch:72')?.from, 200);
  const delaysBefore = delays.length;
  assert.equal(await cmd(player, [65, 1, 2, -1, 6, 93, -1, 7, 72, 4]), 0);
  assert.equal(delays.length, delaysBefore + 1, 'EXCALL child opacity wait delayed');
  assert.ok(delays.at(-1)[0] > 0 && delays.at(-1)[0] <= 1000, 'wait used remaining time');
  assert.equal(exChild7.opacity, undefined, 'EXCALL child opacity wait cleared animation');
  assert.equal(exChild7.transparency, 64, 'EXCALL child opacity wait kept target');
  assert.equal(exChild7.intEvents?.has('ch:72') ?? false, false, 'EXCALL child wait cleared ch:72');

  // prop:65.1.2.-1.*.111.-1.*: EXCALL front object.f[] bound reads/writes.
  assert.equal(await cmd(player, [65, 1, 2, -1, 6, 111, 2], [2]), 0, 'flags resize');
  assert.deepEqual(exFront.flags, [0, 0]);
  assert.equal(prop(player, [65, 1, 2, -1, 6, 111, -1, 1], 77), 77);
  assert.equal(prop(player, [65, 1, 2, -1, 6, 111, -1, 1]), 77);
  assert.equal(exFront.flags[1], 77);
  assert.equal(prop(player, [65, 1, 2, -1, 6, 111, -1, 2], 99), 0, 'out-of-range write rejected');
  assert.equal(prop(player, [65, 1, 2, -1, 6, 111, -1, -1], 99), 0, 'negative index rejected');
  assert.equal(prop(player, [65, 1, 2, -1, 6, 111, -1, 2]), 0);
  assert.deepEqual(exFront.flags, [0, 77], 'flags vector did not expand past its bound');
  assert.equal(prop(player, [65, 1, 2, -1, 6, 111, -1, 0], 12), 12);
  assert.deepEqual(exFront.flags, [12, 77]);

  // cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.132: EXCALL alias grandchild create_number.
  assert.equal(
    await cmd(
      player,
      [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 93, -1, 2, 132],
      ['digits', 1, 12, 34],
    ),
    0,
  );
  const exGrandchild = exChild7.children.get(2);
  assert.ok(exGrandchild, 'EXCALL alias grandchild create_number materialized');
  assert.equal(exGrandchild.type, 5);
  assert.equal(exGrandchild.name, 'digits');
  assert.equal(exGrandchild.x, 12);
  assert.equal(exGrandchild.y, 34);
  assert.equal(exGrandchild.visible, true);
  assert.deepEqual(exGrandchild.number, {
    value: 0,
    ketaMax: 0,
    dispZero: 0,
    dispSign: 0,
    tumeruSign: 0,
    spaceMod: 0,
    space: 0,
  });
  assert.equal(exGrandchild.frames[0]?.name, 'digits');

  // cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.134: EXCALL alias grandchild set_number_param.
  assert.equal(
    await cmd(
      player,
      [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 93, -1, 2, 134],
      [4, 1, 0, 0, 0, 2],
    ),
    0,
  );
  assert.equal(exGrandchild.number.ketaMax, 4, 'set_number_param stored ketaMax');
  assert.equal(exGrandchild.number.dispZero, 1);
  assert.equal(exGrandchild.number.space, 2);
  assert.equal(exGrandchild.number.value, 0, 'param form did not change value');
  assert.equal(exGrandchild.frames[0]?.name, 'digits', 'number graphic rebuilt');
  assert.equal(exGrandchild.pattern, 0);

  // set_number (133) via the same grandchild path and read (136).
  assert.equal(
    await cmd(
      player,
      [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 93, -1, 2, 133],
      [456],
    ),
    0,
  );
  assert.equal(exGrandchild.number.value, 456);
  assert.equal(
    await cmd(player, [65, 0, -1, 1, 2, -1, 6, 93, -1, 7, 93, -1, 2, 136]),
    456,
  );

  // Story save discards EXCALL partition; re-allocation starts empty.
  const snap = await saveRoundTrip(player);
  assert.ok(snap.stageObjects, 'story objects serialized');
  assert.equal(player.excallAllocated, false, 'load reinit frees EXCALL');
  assert.equal(player.systemBackObjects, undefined, 'EXCALL back page discarded');
  assert.equal(player.systemObjects, undefined, 'EXCALL front page discarded');
  assert.equal(await cmd(player, [65, 4]), 0, 'excall can re-allocate after load');
  assert.equal(player.systemObjects.has(6), false, 'fresh EXCALL front page is empty');
});

test('slice3: child resize/size query, back tonecurve, y-offset event resize, alias center_rep props and x_rep offsets compose with save/restore and wipe (cmd:65.-1.*.1.2.-1.*.93.4 prop:37.2.-1.*.109 cmd:38.2.-1.*.93.-1.*.113.1 cmd:38.2.-1.*.93.3 prop:65.-1.*.1.2.-1.*.10 prop:65.-1.*.1.2.-1.*.9 prop:37.2.-1.*.54.-1.*)', async () => {
  const {player, calls} = makePlayer();
  const front = player.objects[0];
  const back = player.objects[1];

  // cmd:65.-1.*.1.2.-1.*.93.4: story alias child vector resize (shrink removes tail children).
  for (let i = 0; i <= 4; i++) {
    assert.equal(
      await cmd(player, [38, 2, -1, 5, 93, -1, i, 38], [`child${i}`, 1, i, 0, 0]),
      0,
    );
  }
  assert.equal(await cmd(player, [65, -1, 0, 1, 2, -1, 5, 93, 4], [3]), 0);
  const front5 = front.get(5);
  assert.equal(front5.childCount, 3);
  assert.equal(front5.children.get(2)?.name, 'child2');
  assert.equal(front5.children.has(3), false, 'resize removed child at boundary index 3');
  assert.equal(front5.children.has(4), false, 'resize removed child 4');
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 93, 3]),
    3,
    'child vector size query uses childCount',
  );

  // cmd:38.2.-1.*.93.3: child vector size query default max-key+1 and childCount paths.
  assert.equal(await cmd(player, [38, 2, -1, 14, 38], ['count_src', 1, 0, 0, 0]), 0);
  const countSrc = front.get(14);
  assert.equal(await cmd(player, [38, 2, -1, 14, 93, 3]), 0, 'empty child map size is 0');
  assert.equal(await cmd(player, [38, 2, -1, 14, 93, -1, 0, 38], ['c0', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 14, 93, -1, 2, 38], ['c2', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 14, 93, 3]), 3, 'size from max sparse key + 1');
  assert.equal(await cmd(player, [38, 2, -1, 14, 93, 4], [6]), 0);
  assert.equal(countSrc.childCount, 6);
  assert.equal(await cmd(player, [38, 2, -1, 14, 93, 3]), 6, 'size uses stored childCount');
  assert.equal(await cmd(player, [38, 2, -1, 14, 93, 4], [1]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 14, 93, 3]), 1);
  assert.equal(countSrc.children.has(0), true);
  assert.equal(countSrc.children.has(2), false);

  // prop:37.2.-1.*.109: back object tonecurve_no raw default -1 and stored int.
  assert.equal(prop(player, [37, 2, -1, 5, 109]), -1, 'tonecurve default -1');
  assert.equal(prop(player, [37, 2, -1, 5, 109], 7), 7);
  assert.equal(prop(player, [37, 2, -1, 5, 109]), 7);
  assert.equal(prop(player, [37, 2, -1, 5, 109], -2), -2);
  assert.equal(prop(player, [37, 2, -1, 5, 109]), -2);
  assert.equal(back.get(5).tonecurveNo, -2);
  assert.equal(prop(player, [37, 2, -1, 5, 109], 300), 300, 'tonecurve is raw int32, not clamped');
  assert.equal(prop(player, [37, 2, -1, 5, 109]), 300);

  // prop:65.-1.*.1.2.-1.*.9 / .10: alias story flat center_rep_x/y isolated axes.
  assert.equal(prop(player, [65, -1, 0, 1, 2, -1, 5, 9]), 0);
  assert.equal(prop(player, [65, -1, 0, 1, 2, -1, 5, 10]), 0);
  assert.equal(prop(player, [65, -1, 0, 1, 2, -1, 5, 9], 111), 111);
  assert.equal(prop(player, [65, -1, 0, 1, 2, -1, 5, 9]), 111);
  assert.equal(prop(player, [65, -1, 0, 1, 2, -1, 5, 10]), 0, 'center_rep_x untouched y');
  assert.equal(prop(player, [65, -1, 0, 1, 2, -1, 5, 10], 222), 222);
  assert.equal(prop(player, [65, -1, 0, 1, 2, -1, 5, 10]), 222);
  assert.equal(prop(player, [65, -1, 0, 1, 2, -1, 5, 9]), 111, 'center_rep_y untouched x');
  assert.deepEqual(front.get(5).centerRep, [111, 222]);
  assert.equal(prop(player, [38, 2, -1, 5, 9]), 111, 'alias write landed on story front object');
  assert.equal(prop(player, [38, 2, -1, 5, 10]), 222);
  assert.equal(back.get(5).centerRep, undefined, 'story alias center_rep did not touch back object');

  // prop:37.2.-1.*.54.-1.*: back x_rep offsets + property write clears offset event.
  assert.equal(await cmd(player, [37, 2, -1, 5, 54, 2], [3]), 0, 'x_rep resize');
  const back5 = back.get(5);
  assert.equal(back5.positionOffsets.x.length, 3);
  assert.equal(prop(player, [37, 2, -1, 5, 54, -1, 0]), 0);
  assert.equal(prop(player, [37, 2, -1, 5, 54, -1, 0], 55), 55);
  assert.equal(prop(player, [37, 2, -1, 5, 54, -1, 0]), 55);
  assert.equal(prop(player, [37, 2, -1, 5, 54, -1, 2], -9), -9);
  assert.equal(prop(player, [37, 2, -1, 5, 54, -1, 2]), -9);
  assert.equal(prop(player, [37, 2, -1, 5, 54, -1, 3], 99), 0, 'out-of-range offset write rejected');
  assert.equal(back5.positionOffsets.x.length, 3, 'x_rep did not expand');
  // 112.0 event at slot 0 then property write clears the event.
  assert.equal(await cmd(player, [37, 2, -1, 5, 112, -1, 0, 0], [123, 1000, 0, 0]), 0);
  assert.equal(back5.offsetEvents?.x?.has(0), true);
  assert.equal(back5.positionOffsets.x[0], 123);
  assert.equal(prop(player, [37, 2, -1, 5, 54, -1, 0], 77), 77);
  assert.equal(back5.offsetEvents?.x?.has(0) ?? false, false, 'property write cleared offset event');
  assert.equal(back5.positionOffsets.x[0], 77);

  // cmd:38.2.-1.*.93.-1.*.113.1: child y-offset event list resize purges tail events.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 1, 38], ['event_child', 1, 0, 0, 0]), 0);
  const eventChild = front.get(5).children.get(1);
  assert.ok(eventChild);
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 93, -1, 1, 113, -1, 0, 0], [90, 1000, 0, 0]),
    0,
  );
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 93, -1, 1, 113, -1, 1, 0], [180, 1000, 3, 0]),
    0,
  );
  assert.equal(eventChild.positionOffsets.y[0], 90);
  assert.equal(eventChild.positionOffsets.y[1], 180);
  assert.equal(eventChild.offsetEvents.y.has(0), true);
  assert.equal(eventChild.offsetEvents.y.has(1), true);
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 93, -1, 1, 112, -1, 0, 0], [40, 1000, 0, 0]),
    0,
  );
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 1, 113, 1], [1]), 0);
  assert.equal(eventChild.offsetEventCounts.y, 1);
  assert.equal(eventChild.offsetEvents.y.has(0), true);
  assert.equal(eventChild.offsetEvents.y.has(1), false, '113.1 resize purged event index 1');
  assert.equal(eventChild.offsetEvents.x?.has(0), true, '113.1 resize left x events intact');
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 93, -1, 1, 113, -1, 1, 5]),
    0,
    'purged slot not active',
  );
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 93, -1, 1, 113, -1, 0, 5]),
    1,
    'kept slot still active',
  );

  // Cross-subsystem: audio + save/restore + wipe promotion.
  assert.equal(await cmd(player, [42, 1], ['slice3_c']), 0);
  assert.equal(prop(player, [38, 2, -1, 11, 56], 1), 1);
  assert.equal(await cmd(player, [37, 2, -1, 11, 38], ['wipe_back_c', 1, 20, 30, 0]), 0);
  const snap = await saveRoundTrip(player);
  assert.ok(snap.stageObjects, 'stage objects serialized');
  assert.equal(snap.bgm, 'slice3_c', 'bgm checkpoint serialized');
  const restoredFront = player.objects[0];
  const restoredBack = player.objects[1];
  assert.equal(restoredFront.get(5).childCount, 3);
  assert.equal(restoredFront.get(5).children.has(3), false);
  assert.equal(restoredFront.get(14).childCount, 1);
  assert.equal(restoredFront.get(14).children.has(2), false);
  assert.equal(restoredBack.get(5).tonecurveNo, 300);
  assert.deepEqual(restoredFront.get(5).centerRep, [111, 222]);
  assert.equal(restoredBack.get(5).positionOffsets.x[0], 77);
  assert.equal(restoredBack.get(5).positionOffsets.x[2], -9);
  assert.equal(restoredFront.get(5).children.get(1).offsetEventCounts.y, 1);
  assert.equal(restoredFront.get(5).children.get(1).offsetEvents.y.has(0), true);
  assert.equal(restoredFront.get(5).children.get(1).offsetEvents.y.has(1), false);
  assert.equal(restoredFront.get(5).children.get(1).offsetEvents.x?.has(0), true);
  await cmd(player, [7], [0, 300]);
  assert.equal(
    player.objects[0].get(11)?.name,
    'wipe_back_c',
    'back object promoted over wipe_copy',
  );
  assert.equal(player.objects[0].get(11)?.x, 20);
  assert.ok(calls.wipeShow.length >= 1, 'wipe handed page to display');
});

test('slice3: VM-driven rect create, alias center_rep/tonecurve property writes and 67.0 event paths drive Player dispatch with audio and save/restore', async () => {
  const {player, calls} = makePlayer();
  assert.equal(await cmd(player, [38, 2, -1, 6, 38], ['vm_flat6', 1, 5, 6, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 7, 38], ['vm_alias7', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 7, 49], [400, 500]), 0);
  const code = [
    ...l1s2Call(
      [38, 2, -1, 9, 40],
      [10, 20, 110, 220, 266, -2, 30, 40, 1].flatMap(l1s2PushInt),
      [10, 10, 10, 10, 10, 10, 10, 10, 10],
    ),
    ...l1s2Assign([65, -1, 0, 1, 2, -1, 5, 9], l1s2PushInt(111), 10),
    ...l1s2Assign([65, -1, 0, 1, 2, -1, 5, 10], l1s2PushInt(222), 10),
    ...l1s2Assign([37, 2, -1, 5, 109], l1s2PushInt(5), 10),
    ...l1s2Call(
      [38, 2, -1, 6, 67, 0],
      [500, 1000, 0, 0].flatMap(l1s2PushInt),
      [10, 10, 10, 10],
    ),
    ...l1s2Call(
      [65, -1, 0, 1, 2, -1, 7, 67, 0],
      [120, 1000, 0, 0].flatMap(l1s2PushInt),
      [10, 10, 10, 10],
    ),
    ...l1s2Call([42, 1], l1s2PushStr(0), [20]),
  ];
  await l1s2RunVm(player, code, ['vm_bgm']);
  const frontRect = player.objects[0].get(9);
  assert.ok(frontRect, 'VM create_rect materialized');
  assert.equal(frontRect.frames[0].width, 100);
  assert.equal(frontRect.frames[0].height, 200);
  assert.deepEqual(frontRect.frames[0].rgba, [10, 254, 30, 40]);
  assert.deepEqual(player.objects[0].get(5).centerRep, [111, 222]);
  assert.equal(player.objects[1].get(5).tonecurveNo, 5);
  const vmFlat6 = player.objects[0].get(6);
  assert.deepEqual(vmFlat6.scale, [500, 1000]);
  assert.equal(vmFlat6.scaleEvents?.x?.from, 1000);
  assert.equal(vmFlat6.intEvents?.get('ch:67')?.target, 500);
  const vmAlias7 = player.objects[0].get(7);
  assert.deepEqual(vmAlias7.scale, [120, 500]);
  assert.equal(vmAlias7.scaleEvents?.x?.from, 400);
  assert.equal(vmAlias7.intEvents?.get('ch:67')?.target, 120);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'vm_bgm', 'VM audio command reached audio mock');
  const snap = await saveRoundTrip(player);
  assert.ok(snap.stageObjects, 'stage objects serialized');
  assert.equal(snap.bgm, 'vm_bgm', 'bgm checkpoint serialized');
  assert.deepEqual(player.objects[0].get(5).centerRep, [111, 222]);
  assert.equal(player.objects[1].get(5).tonecurveNo, 5);
  assert.deepEqual(player.objects[0].get(6).scale, [500, 1000]);
  assert.deepEqual(player.objects[0].get(7).scale, [120, 500]);
});

test('slice4: back alias triple-deep child create, alias child resize/flat props and grandchild layer/wipe_copy/init compose with audio, save/restore and wipe promotion (cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.93.-1.*.38 cmd:49.-1.*.2.-1.*.93.4 prop:65.-1.*.2.2.-1.*.2 prop:65.-1.*.2.2.-1.*.55 prop:65.-1.*.2.2.-1.*.56 cmd:38.2.-1.*.93.-1.*.93.-1.*.35 prop:49.-1.*.2.-1.*.3 prop:49.-1.*.2.-1.*.56 prop:49.-1.*.2.-1.*.93.-1.*.9 prop:38.2.-1.*.93.-1.*.93.-1.*.2 prop:38.2.-1.*.93.-1.*.93.-1.*.56)', async () => {
  const {player, calls} = makePlayer();
  const front = player.objects[0];
  const back = player.objects[1];

  // Seed the back parent and walk three child levels through the 65.-1.0 back alias.
  assert.equal(
    await cmd(player, [49, -1, 0, 2, -1, 5, 38], ['back_alias_parent', 1, 0, 0, 0]),
    0,
  );
  assert.equal(await cmd(player, [37, 2, -1, 5, 93, -1, 1, 38], ['deep_child1', 1, 1, 2, 0]), 0);
  assert.equal(
    await cmd(player, [37, 2, -1, 5, 93, -1, 1, 93, -1, 2, 38], ['deep_child2', 1, 3, 4, 0]),
    0,
  );
  // cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.93.-1.*.38
  assert.equal(
    await cmd(
      player,
      [65, -1, 0, 2, 2, -1, 5, 93, -1, 1, 93, -1, 2, 93, -1, 3, 38],
      ['deep_grand3', 1, 13, 14, 5],
    ),
    0,
  );
  const back5 = back.get(5);
  const deepChild1 = back5.children.get(1);
  const deepChild2 = deepChild1.children.get(2);
  const deepGrand3 = deepChild2.children.get(3);
  assert.ok(deepGrand3, 'third-level child created through back alias');
  assert.equal(deepGrand3.type, 2);
  assert.equal(deepGrand3.name, 'deep_grand3');
  assert.equal(deepGrand3.x, 13);
  assert.equal(deepGrand3.y, 14);
  assert.equal(deepGrand3.visible, true);
  assert.equal(deepGrand3.pattern, 5);
  assert.equal(deepGrand3.frames[5]?.pattern, 5, 'third-level create loaded pattern 5');
  assert.equal(deepGrand3.frames[0], undefined, 'third-level create did not load pattern 0');
  assert.equal(front.get(5).name, 'sprite_a', 'back alias chain did not touch front object 5');

  // cmd:49.-1.*.2.-1.*.93.4: alias child resize uses the front alias and removes
  // the child whose id equals the new length.
  assert.equal(await cmd(player, [38, 2, -1, 6, 38], ['resize_parent', 1, 0, 0, 0]), 0);
  for (let id = 0; id <= 3; id++) {
    assert.equal(
      await cmd(player, [38, 2, -1, 6, 93, -1, id, 38], [`resize_child${id}`, 1, id, 0, 0]),
      0,
    );
  }
  assert.equal(await cmd(player, [49, -1, 1, 2, -1, 6, 93, 4], [2]), 0);
  const resizeParent = front.get(6);
  assert.equal(resizeParent.childCount, 2);
  assert.equal(resizeParent.children.has(0), true);
  assert.equal(resizeParent.children.has(1), true);
  assert.equal(resizeParent.children.has(2), false, 'resize removed child at boundary index 2');
  assert.equal(resizeParent.children.has(3), false, 'resize removed child 3');

  // prop:65.-1.*.2.2.-1.*.2 / .55 / .56: flat layer/order/wipe_copy through the back alias.
  assert.equal(prop(player, [65, -1, 0, 2, 2, -1, 5, 2]), 0, 'alias back layer default');
  assert.equal(prop(player, [65, -1, 0, 2, 2, -1, 5, 2], 77), 77);
  assert.equal(prop(player, [65, -1, 0, 2, 2, -1, 5, 2]), 77);
  assert.equal(back5.layer, 77, 'alias back layer stored on back object 5');
  assert.equal(back5.order ?? 0, 0, 'layer write left order untouched');
  assert.equal(prop(player, [65, -1, 0, 2, 2, -1, 5, 55], 88), 88);
  assert.equal(prop(player, [65, -1, 0, 2, 2, -1, 5, 55]), 88);
  assert.equal(back5.order, 88, 'alias back order stored');
  assert.equal(back5.layer, 77, 'order write left layer untouched');
  assert.equal(prop(player, [65, -1, 0, 2, 2, -1, 5, 56], 1), 1);
  assert.equal(prop(player, [65, -1, 0, 2, 2, -1, 5, 56]), 1);
  assert.equal(back5.wipeCopy, true, 'alias back wipe_copy stored');

  // prop:49.-1.*.2.-1.*.3 / .56: alias flat x and wipe_copy on the resize parent.
  assert.equal(prop(player, [49, -1, 1, 2, -1, 6, 3], 123), 123);
  assert.equal(prop(player, [49, -1, 1, 2, -1, 6, 3]), 123);
  assert.equal(resizeParent.x, 123, 'alias flat x stored');
  assert.equal(resizeParent.y ?? 0, 0, 'alias flat x did not write y');
  assert.equal(prop(player, [49, -1, 1, 2, -1, 6, 56], 1), 1);
  assert.equal(prop(player, [49, -1, 1, 2, -1, 6, 56]), 1);
  assert.equal(resizeParent.wipeCopy, true, 'alias flat wipe_copy stored on front');
  assert.equal(prop(player, [49, -1, 0, 2, -1, 6, 56], 1), 1);
  assert.equal(back.get(6).wipeCopy, true, 'back alias flat wipe_copy stored');

  // prop:38.2.-1.*.93.-1.*.93.-1.*.2 / .56: grandchild layer and wipe_copy.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 4, 38], ['front_child4', 1, 1, 2, 0]), 0);
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 93, -1, 4, 93, -1, 2, 38], ['front_grand2', 1, 5, 6, 2]),
    0,
  );
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 93, -1, 4, 93, -1, 3, 38], ['front_grand3', 1, 7, 8, 0]),
    0,
  );
  const frontChild4 = front.get(5).children.get(4);
  const frontGrand2 = frontChild4.children.get(2);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 4, 93, -1, 2, 2], 33), 33);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 4, 93, -1, 2, 2]), 33);
  assert.equal(frontGrand2.layer, 33, 'grandchild layer stored');
  assert.equal(frontGrand2.order ?? 0, 0, 'grandchild layer write left order untouched');
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 4, 93, -1, 2, 56], 1), 1);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 4, 93, -1, 2, 56]), 1);
  assert.equal(frontGrand2.wipeCopy, true, 'grandchild wipe_copy stored');

  // cmd:38.2.-1.*.93.-1.*.93.-1.*.35: deleting grandchild 3 keeps sibling grandchild 2.
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 93, -1, 4, 93, -1, 3, 35]),
    0,
  );
  assert.equal(frontChild4.children.has(3), false, 'grandchild init command deleted target slot');
  assert.equal(frontChild4.children.has(2), true, 'grandchild init command kept sibling');
  assert.equal(frontChild4.children.get(2).name, 'front_grand2');

  // prop:49.-1.*.2.-1.*.93.-1.*.9: alias child center_rep_x/y on isolated axes.
  assert.equal(prop(player, [49, -1, 1, 2, -1, 5, 93, -1, 4, 9], 111), 111);
  assert.equal(prop(player, [49, -1, 1, 2, -1, 5, 93, -1, 4, 10], 222), 222);
  assert.equal(prop(player, [49, -1, 1, 2, -1, 5, 93, -1, 4, 9]), 111);
  assert.equal(prop(player, [49, -1, 1, 2, -1, 5, 93, -1, 4, 10]), 222);
  assert.deepEqual(frontChild4.centerRep, [111, 222]);
  assert.equal(front.get(5).centerRep, undefined, 'child center_rep did not touch parent');

  // Cross-subsystem: audio, save/restore and wipe promotion over the authored state.
  assert.equal(await cmd(player, [42, 1], ['slice4_objects_a']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'slice4_objects_a');
  assert.equal(prop(player, [38, 2, -1, 11, 56], 1), 1);
  assert.equal(await cmd(player, [37, 2, -1, 11, 38], ['back_wipe4', 1, 25, 35, 0]), 0);
  const snap = await saveRoundTrip(player);
  assert.ok(snap.stageObjects, 'stage objects serialized');
  assert.equal(snap.bgm, 'slice4_objects_a', 'bgm checkpoint serialized');
  const restoredFront = player.objects[0];
  const restoredBack = player.objects[1];
  const restoredBack5 = restoredBack.get(5);
  assert.equal(restoredBack5.layer, 77);
  assert.equal(restoredBack5.order, 88);
  assert.equal(restoredBack5.wipeCopy, true);
  const restoredGrand3 = restoredBack5.children
    .get(1)
    .children.get(2)
    .children.get(3);
  assert.equal(restoredGrand3.name, 'deep_grand3');
  assert.equal(restoredGrand3.pattern, 5);
  assert.equal(restoredGrand3.x, 13);
  assert.equal(restoredGrand3.y, 14);
  const restoredParent6 = restoredFront.get(6);
  assert.equal(restoredParent6.x, 123);
  assert.equal(restoredParent6.wipeCopy, true);
  assert.equal(restoredParent6.childCount, 2);
  assert.equal(restoredParent6.children.has(2), false);
  const restoredGrand2 = restoredFront.get(5).children.get(4).children.get(2);
  assert.equal(restoredGrand2.layer, 33);
  assert.equal(restoredGrand2.wipeCopy, true);
  assert.equal(restoredFront.get(5).children.get(4).children.has(3), false);
  assert.deepEqual(restoredFront.get(5).children.get(4).centerRep, [111, 222]);
  await cmd(player, [7], [0, 300]);
  assert.equal(player.objects[0].get(11)?.name, 'back_wipe4');
  assert.equal(player.objects[0].get(11)?.x, 25);
  assert.ok(calls.wipeShow.length >= 1, 'wipe handed the new page to the display');
});

test('slice4: EXCALL back/alias child create, grandchild set_string, flat x event and alias init compose with VM, audio and alloc/free save round-trip (cmd:65.2.2.-1.*.93.-1.*.38 cmd:65.0.-1.*.2.-1.*.93.-1.*.38 cmd:65.0.-1.*.2.-1.*.35 cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.99 cmd:65.0.-1.*.2.-1.*.51.0)', async () => {
  const {player, calls} = makePlayer();
  assert.equal(await cmd(player, [65, 4]), 0, 'excall alloc');
  assert.equal(player.excallAllocated, true);

  // cmd:65.2.2.-1.*.93.-1.*.38: EXCALL back parent and child create.
  assert.equal(await cmd(player, [65, 2, 2, -1, 5, 38], ['ex_alloc_back', 1, 10, 20, 1]), 0);
  assert.equal(
    await cmd(player, [65, 2, 2, -1, 5, 93, -1, 7, 38], ['ex_back_child7', 1, 30, 40, 3]),
    0,
  );
  const exBack5 = player.systemBackObjects.get(5);
  const exBackChild7 = exBack5.children.get(7);
  assert.ok(exBackChild7, 'EXCALL back child created');
  assert.equal(exBackChild7.type, 2);
  assert.equal(exBackChild7.name, 'ex_back_child7');
  assert.equal(exBackChild7.x, 30);
  assert.equal(exBackChild7.y, 40);
  assert.equal(exBackChild7.visible, true);
  assert.equal(exBackChild7.pattern, 3);
  assert.equal(exBackChild7.frames[3]?.pattern, 3);
  assert.equal(player.systemObjects?.get(5), undefined, 'back create did not touch EXCALL front');

  // cmd:65.0.-1.*.2.-1.*.93.-1.*.38: alias creates on both EXCALL stages.
  assert.equal(await cmd(player, [65, 0, -1, 1, 2, -1, 5, 38], ['ex_alias_front', 1, 2, 3, 0]), 0);
  assert.equal(
    await cmd(
      player,
      [65, 0, -1, 1, 2, -1, 5, 93, -1, 1, 38],
      ['ex_alias_front_child', 1, 21, 22, 4],
    ),
    0,
  );
  const exFront5 = player.systemObjects.get(5);
  const exFrontChild1 = exFront5.children.get(1);
  assert.ok(exFrontChild1, 'EXCALL alias child created on front system page');
  assert.equal(exFrontChild1.type, 2);
  assert.equal(exFrontChild1.name, 'ex_alias_front_child');
  assert.equal(exFrontChild1.x, 21);
  assert.equal(exFrontChild1.y, 22);
  assert.equal(exFrontChild1.visible, true);
  assert.equal(exFrontChild1.pattern, 4);
  assert.equal(exFrontChild1.frames[4]?.pattern, 4);
  assert.equal(exBack5.children.has(1), false, 'front alias child did not leak to EXCALL back');
  assert.equal(await cmd(player, [65, 0, -1, 0, 2, -1, 5, 93, -1, 1, 38], ['ex_alias_back_child', 1, 11, 12, 2]), 0);
  const exBackAliasChild = exBack5.children.get(1);
  assert.ok(exBackAliasChild, 'EXCALL back alias child created');
  assert.equal(exBackAliasChild.name, 'ex_alias_back_child');
  assert.equal(exBackAliasChild.x, 11);
  assert.equal(exBackAliasChild.y, 12);
  assert.equal(exFront5.children.has(2), false, 'back alias child did not leak to EXCALL front');

  // cmd:65.0.-1.*.2.-1.*.51.0: EXCALL alias flat x position event keeps horizontalMotion.
  assert.equal(await cmd(player, [65, 1, 2, -1, 6, 38], ['ex_front_evt', 1, 5, 6, 0]), 0);
  const exFront6 = player.systemObjects.get(6);
  assert.equal(
    await cmd(player, [65, 0, -1, 1, 2, -1, 6, 51, 0], [321, 1000, 0, 0]),
    0,
  );
  assert.equal(exFront6.x, 321, 'EXCALL alias x event target stored immediately');
  assert.ok(exFront6.horizontalMotion, 'EXCALL x event stored horizontalMotion');
  assert.equal(exFront6.horizontalMotion.from, 5);
  assert.equal(exFront6.horizontalMotion.duration, 1000);
  assert.equal(exFront6.horizontalMotion.anchored, true);
  const ev51 = exFront6.intEvents?.get('ch:51');
  assert.equal(ev51?.mode, 0);
  assert.equal(ev51?.from, 5);
  assert.equal(ev51?.target, 321);
  assert.equal(ev51?.anchored, true);
  assert.equal(await cmd(player, [65, 0, -1, 1, 2, -1, 6, 51, 5]), 1);
  player.skipping = true;
  assert.equal(await cmd(player, [65, 0, -1, 1, 2, -1, 6, 51, 10]), 1);
  assert.equal(exFront6.horizontalMotion, undefined, 'wait_key cleared horizontalMotion');
  assert.equal(exFront6.intEvents?.has('ch:51') ?? false, false);
  assert.equal(exFront6.x, 321, 'event end preserved base x');
  player.skipping = false;

  // cmd:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.99: VM-driven grandchild set_string.
  assert.equal(
    await cmd(
      player,
      [65, 0, -1, 1, 2, -1, 5, 93, -1, 1, 93, -1, 2, 39],
      ['before_vm', 1, 0, 0],
    ),
    0,
  );
  assert.equal(
    await cmd(
      player,
      [65, 0, -1, 1, 2, -1, 5, 93, -1, 1, 93, -1, 3, 39],
      ['keep_vm', 1, 0, 0],
    ),
    0,
  );
  const exGrand2 = exFrontChild1.children.get(2);
  assert.equal(exGrand2.text.value, 'before_vm');
  const vmCode = l1s2Call(
    [65, 0, -1, 1, 2, -1, 5, 93, -1, 1, 93, -1, 2, 99],
    l1s2PushStr(0),
    [20],
  );
  await l1s2RunVm(player, vmCode, ['after_vm']);
  assert.equal(exGrand2.text.value, 'after_vm', 'VM set_string updated grandchild text');
  assert.equal(
    await cmd(player, [65, 0, -1, 1, 2, -1, 5, 93, -1, 1, 93, -1, 2, 135]),
    'after_vm',
  );
  assert.equal(
    exFrontChild1.children.get(3).text.value,
    'keep_vm',
    'sibling grandchild text untouched',
  );

  // cmd:65.0.-1.*.2.-1.*.35: alias flat init deletes only the targeted EXCALL object.
  assert.equal(await cmd(player, [65, 0, -1, 0, 2, -1, 6, 38], ['ex_back_sibling', 1, 0, 0, 0]), 0);
  assert.equal(player.systemBackObjects.has(6), true);
  assert.equal(await cmd(player, [65, 0, -1, 0, 2, -1, 5, 35]), 0);
  assert.equal(player.systemBackObjects.has(5), false, 'EXCALL alias init deleted object 5');
  assert.equal(player.systemBackObjects.has(6), true, 'EXCALL alias init kept sibling object 6');
  assert.equal(player.systemObjects.has(5), true, 'EXCALL front page untouched by back init');

  // Cross-subsystem: audio + story/excall isolation across save/restore and re-alloc.
  assert.equal(await cmd(player, [38, 2, -1, 5, 38], ['story_keep', 1, 0, 0, 0]), 0);
  assert.equal(prop(player, [38, 2, -1, 5, 3], 99), 99);
  assert.equal(await cmd(player, [42, 1], ['slice4_excall_bgm']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'slice4_excall_bgm');
  const snap = await saveRoundTrip(player);
  assert.ok(snap.stageObjects, 'stage objects serialized');
  assert.equal(snap.bgm, 'slice4_excall_bgm', 'bgm checkpoint serialized');
  assert.equal(player.excallAllocated, false, 'load reinit frees EXCALL');
  assert.equal(player.systemObjects, undefined, 'EXCALL front page discarded by story save');
  assert.equal(player.systemBackObjects, undefined, 'EXCALL back page discarded by story save');
  assert.equal(player.objects[0].get(5).name, 'story_keep');
  assert.equal(player.objects[0].get(5).x, 99);
  assert.equal(await cmd(player, [65, 4]), 0, 're-alloc excall');
  assert.equal(player.systemObjects?.get(5), undefined, 'fresh EXCALL front page has no old object');
  assert.equal(player.systemBackObjects?.get(6), undefined, 'fresh EXCALL back page has no old object');
});

test('slice4: front child scale/opacity/offset/button, back y-offset/addR/addB/weather and VM property routing compose with audio, save/restore and wipe (prop:38.2.-1.*.93.-1.*.54.-1.* cmd:38.2.-1.*.93.-1.*.68.0 prop:37.2.-1.*.63.-1.* cmd:37.2.-1.*.84.0 cmd:38.2.-1.*.93.-1.*.72.4 cmd:37.2.-1.*.130 cmd:37.2.-1.*.86.0 cmd:38.2.-1.*.93.-1.*.42)', async () => {
  const {player, calls} = makePlayer();
  const front = player.objects[0];
  const back = player.objects[1];
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 38], ['front_child0', 1, 10, 20, 0]), 0);
  const child0 = front.get(5).children.get(0);
  assert.ok(child0);

  // cmd:38.2.-1.*.93.-1.*.68.0: front child scale_y event keeps x scale.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 49], [650, 750]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 68, 0], [250, 1000, 0, 0]), 0);
  assert.deepEqual(child0.scale, [650, 250], 'scale_y event preserved x scale');
  assert.equal(child0.scaleEvents?.y?.from, 750);
  assert.equal(child0.scaleEvents?.y?.time?.duration, 1000);
  assert.equal(child0.scaleEvents?.x, undefined);
  assert.equal(child0.intEvents?.get('ch:68')?.mode, 0);
  assert.equal(child0.intEvents?.get('ch:68')?.target, 250);
  assert.equal(child0.intEvents?.get('ch:68')?.anchored, true);
  assert.equal(child0.x, 10, 'scale event did not move child x');
  assert.equal(child0.y, 20, 'scale event did not move child y');
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 68, 5]), 1);
  player.skipping = true;
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 68, 10]), 1);
  assert.equal(child0.intEvents?.has('ch:68') ?? false, false, 'scale_y wait cleared ch:68');
  assert.equal(child0.scaleEvents?.y, undefined, 'scale_y wait cleared DOM event');
  assert.deepEqual(child0.scale, [650, 250], 'scale_y wait preserved base scale');
  player.skipping = false;

  // cmd:38.2.-1.*.93.-1.*.72.4: front child opacity wait clears animation and ch:72.
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 93, -1, 0, 72, 0], [128, 1000, 0, 0, 255]),
    0,
  );
  assert.deepEqual(child0.opacity, [128, 1000, 0, 0, 255]);
  assert.ok(child0.opacityStarted !== undefined);
  assert.equal(child0.transparency, 128);
  assert.equal(child0.intEvents?.get('ch:72')?.target, 128);
  player.objectsDirty = false;
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 72, 4]), 0);
  assert.equal(player.objectsDirty, false, 'child opacity wait is read-only');
  assert.equal(child0.opacity, undefined, 'opacity wait cleared animation');
  assert.equal(child0.opacityStarted, undefined);
  assert.equal(child0.transparency, 128, 'opacity wait preserved target transparency');
  assert.equal(child0.intEvents?.has('ch:72') ?? false, false, 'opacity wait cleared ch:72');

  // prop:38.2.-1.*.93.-1.*.54.-1.*: front child x offset property and event clearing.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 54, 2], [3]), 0);
  assert.equal(child0.positionOffsets.x.length, 3);
  assert.equal(
    await cmd(player, [38, 2, -1, 5, 93, -1, 0, 112, -1, 0, 0], [123, 1000, 0, 0]),
    0,
  );
  assert.equal(child0.positionOffsets.x[0], 123);
  assert.equal(child0.offsetEvents?.x?.has(0), true);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 54, -1, 0]), 123);
  player.objectsDirty = false;
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 54, -1, 0], 77), 77);
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 54, -1, 0]), 77);
  assert.equal(child0.positionOffsets.x[0], 77);
  assert.equal(child0.offsetEvents?.x?.has(0) ?? false, false, 'property write cleared offset event');
  assert.equal(player.objectsDirty, true, 'offset property write marked objects dirty');
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 54, -1, 3], 99), 0);
  assert.equal(child0.positionOffsets.x.length, 3, 'out-of-range offset write did not expand');

  // cmd:38.2.-1.*.93.-1.*.42: front child set_button and button getters.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 42], [7, 3, 9, 11]), 0);
  assert.deepEqual(child0.button, {id: 7, group: 3, groupNo: 3, actionNo: 9, seNo: 11});
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 188]), 7);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 189]), 3);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 190]), 9);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 191]), 11);

  // prop:37.2.-1.*.63.-1.*: back flat y offset vector via VM property assignment.
  const back5 = back.get(5);
  assert.equal(await cmd(player, [37, 2, -1, 5, 63, 2], [4]), 0);
  assert.equal(back5.positionOffsets.y.length, 4);
  await l1s2RunVm(
    player,
    l1s2Assign([37, 2, -1, 5, 63, -1, 2], l1s2PushInt(88), 10),
  );
  assert.equal(prop(player, [37, 2, -1, 5, 63, -1, 2]), 88);
  assert.equal(back5.positionOffsets.y[2], 88, 'back y offset stored in y vector');
  assert.equal(back5.positionOffsets.x, undefined, 'back y offset left x vector unset');
  assert.equal(prop(player, [37, 2, -1, 5, 63, -1, 4], 99), 0, 'out-of-range y offset rejected');
  assert.equal(back5.positionOffsets.y.length, 4);

  // cmd:37.2.-1.*.84.0: back flat addR event set/check/wait_key.
  assert.equal(await cmd(player, [37, 2, -1, 5, 84, 0], [200, 1000, 0, 0]), 0);
  assert.equal(back5.colorProps?.addR, 200);
  assert.equal(back5.colorProps?.addG, undefined);
  assert.equal(back5.intEvents?.get('ch:84')?.mode, 0);
  assert.equal(back5.intEvents?.get('ch:84')?.from, 0);
  assert.equal(back5.intEvents?.get('ch:84')?.target, 200);
  assert.equal(await cmd(player, [37, 2, -1, 5, 84, 5]), 1);
  player.skipping = true;
  assert.equal(await cmd(player, [37, 2, -1, 5, 84, 10]), 1);
  assert.equal(back5.intEvents?.has('ch:84') ?? false, false, 'addR wait_key cleared ch:84');
  assert.equal(back5.colorProps.addR, 200, 'addR wait preserved base value');
  player.skipping = false;

  // cmd:37.2.-1.*.86.0: VM-driven back flat addB event set/check/wait_key.
  const vmAddB = l1s2Call(
    [37, 2, -1, 5, 86, 0],
    [150, 1000, 0, 0].flatMap(l1s2PushInt),
    [10, 10, 10, 10],
    0,
  );
  await l1s2RunVm(player, vmAddB);
  assert.equal(back5.colorProps?.addB, 150);
  assert.equal(back5.colorProps?.addG, undefined);
  assert.equal(back5.intEvents?.get('ch:86')?.mode, 0);
  assert.equal(back5.intEvents?.get('ch:86')?.from, 0);
  assert.equal(back5.intEvents?.get('ch:86')?.target, 150);
  assert.equal(await cmd(player, [37, 2, -1, 5, 86, 5]), 1);
  player.skipping = true;
  assert.equal(await cmd(player, [37, 2, -1, 5, 86, 10]), 1);
  assert.equal(back5.intEvents?.has('ch:86') ?? false, false, 'addB wait_key cleared ch:86');
  assert.equal(back5.colorProps.addB, 150, 'addB wait preserved base value');
  player.skipping = false;

  // cmd:37.2.-1.*.130: back flat weather type_a params cap named ids at 0xe.
  assert.equal(await cmd(player, [37, 2, -1, 7, 129], ['rain_back', 1, 0, 0]), 0);
  const backWeather = back.get(7);
  assert.equal(backWeather.type, 4);
  assert.equal(backWeather.weather.mode, 0);
  assert.equal(
    await cmd(player, [37, 2, -1, 7, 130], [40, 7, 99], [0, 1, 15]),
    0,
  );
  assert.equal(backWeather.weather.mode, 1);
  assert.deepEqual(backWeather.weather.params, {0: 40, 1: 7}, 'type_a ignored named id 15');
  assert.ok(Number.isFinite(backWeather.weather.started), 'weather spawn clock set');

  // Cross-subsystem: audio + save/restore + wipe promotion over the authored state.
  assert.equal(await cmd(player, [42, 1], ['slice4_events_bgm']), 0);
  assert.equal(calls.bgmStart.at(-1)?.[0], 'slice4_events_bgm');
  assert.equal(prop(player, [38, 2, -1, 11, 56], 1), 1);
  assert.equal(await cmd(player, [37, 2, -1, 11, 38], ['back_wipe_events', 1, 45, 55, 0]), 0);
  const snap = await saveRoundTrip(player);
  assert.ok(snap.stageObjects, 'stage objects serialized');
  assert.equal(snap.bgm, 'slice4_events_bgm', 'bgm checkpoint serialized');
  const restoredChild0 = player.objects[0].get(5).children.get(0);
  assert.deepEqual(restoredChild0.scale, [650, 250]);
  assert.equal(restoredChild0.opacity, undefined);
  assert.equal(restoredChild0.transparency, 128);
  assert.equal(restoredChild0.positionOffsets.x[0], 77);
  assert.deepEqual(restoredChild0.button, {id: 7, group: 3, groupNo: 3, actionNo: 9, seNo: 11});
  const restoredBack5 = player.objects[1].get(5);
  assert.equal(restoredBack5.positionOffsets.y[2], 88);
  assert.equal(restoredBack5.positionOffsets.y.length, 4);
  assert.equal(restoredBack5.colorProps.addR, 200);
  assert.equal(restoredBack5.colorProps.addB, 150);
  assert.equal(restoredBack5.intEvents?.has('ch:68') ?? false, false);
  const restoredWeather = player.objects[1].get(7);
  assert.equal(restoredWeather.weather.mode, 1);
  assert.deepEqual(restoredWeather.weather.params, {0: 40, 1: 7});
  await cmd(player, [7], [0, 300]);
  assert.equal(player.objects[0].get(11)?.name, 'back_wipe_events');
  assert.equal(player.objects[0].get(11)?.x, 45);
  assert.ok(calls.wipeShow.length >= 1, 'wipe handed the new page to the display');
});
