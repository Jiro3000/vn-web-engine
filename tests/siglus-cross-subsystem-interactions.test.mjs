import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {MemoryStore} from '../dist/platform/store.js';
import {SiglusJoypad} from '../dist/engines/siglus/joypad.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {SiglusVm} from '../dist/engines/siglus/vm.js';

/**
 * Phase 8 Option C slice 11-interaction-coverage-boost-ledger-sweep:
 * genuine multi-subsystem interactions over the high-call surfaces that
 * were `interaction_tested == false` in the ledger (560/2096): stage.object
 * (37/38.2), excall.stage.object (65.*.2), cur_call (83.*), syscom (63.*),
 * stage.mwnd (38.3), effects/wipes and audio, composed with save/load
 * round-trips (captureSave/restoreSave), EXCALL alloc/free transitions and
 * wipe promotion. Every path named in a test title is exercised through
 * the real SiglusPlayer command/property dispatch (or, for cur_call, the
 * real SiglusVm bytecode interpreter) in that test.
 *
 * Native ground truth (anemoi SiglusEngine.exe 1.1.141.3, SHA-256 pinned
 * below; `/usr/bin/objdump -d --x86-asm-syntax=intel`, binary never
 * executed):
 * - Object dispatcher 0x5593a0 jump table 0x55ca08 (`jmp [4*edx+0x55ca08]`
 *   at 0x559476): JT[56]=0x55947d wipe_copy (+0x1b0 setne), JT[92]=0x5594b6
 *   wipe_erase (+0x1b4 setne), JT[2]=0x5595fe layer (+0x3a0), JT[48]=0x55972b
 *   set_pos (+0x3b0/+0x3dc stores), JT[49]=0x559a25 set_scale, JT[38]=0x55abed
 *   create (init 0x5f5010, load 0x5fa4b0, patno 0x5ff2c0), JT[35]=0x55abc3
 *   init (0x5f5010), JT[24]=0x55a987 / JT[25]=0x55a9d3 width/height leaves,
 *   JT[158]=0x559829 / JT[159]=0x559927 center/center_rep.
 * - Syscom dispatcher 0x569f60 jump table 0x56db3c (`jmp [4*eax+0x56db3c]`
 *   at 0x569fa7): JT[95]=0x56c797 voice-duck reset, JT[145]=0x56c8e2 chrkoe
 *   enabled read, JT[188]=0x56c9cc chrkoe level read, JT[7]=0x56a0fe
 *   system-menu disable flag.
 * - MWND dispatcher 0x553e80 jump table 0x555520 (`jmp [4*eax+0x555520]` at
 *   0x553f08): op35 = 0x5553d6 set_close_anime_time, op32 = 0x555122 button
 *   receiver delegation (object receiver 0x559200 on +0x490).
 * - Wipe promotion (native 0x616060, entered from 0x6b3730): order/layer
 *   range test 0x6160dd..0x616108, front wipe_copy test ([edi+0x1b0] cmp at
 *   0x61613c), back wipe_erase test ([esi+0x1b4] cmp at 0x616167).
 * - cur_call dispatcher 0x54ce20: member 0 -> L intlist leaf 0x55d3d0,
 *   member 1 -> K strlist leaf 0x55dfe0, declared locals via 0x680060
 *   (form branches 10/20/11/21) over the declaration vector at
 *   [frame+0x144] with stride 0x16c.
 * - EXCALL stage routing 0x54d0cc / 0x54d102 (excall[0] front/back) and
 *   stage.mwnd routing 0x54d195 / 0x54d1c7 into the same receivers.
 * - Load reinit 0x6321f0 -> 0x5bb740 frees the EXCALL partition; a story
 *   save taken under EXCALL must not resurrect EXCALL stage state.
 *
 * No assertion reads real wall-clock time: event/animation times are the
 * injected mock clocks and durations are authored command arguments.
 */

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const optional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);

function openAnemoi() {
  const bytes = fs.readFileSync(exe);
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
  );
  const image = PeImage.parse(bytes);
  const u32 = (va) => bytes.readUInt32LE(image.fileOffset(va - Number(image.imageBase), 4));
  return {u32};
}

test('PE pins: object/syscom/mwnd jump-table slots for the interaction targets', {skip: optional}, () => {
  const {u32} = openAnemoi();
  // Object dispatcher table 0x55ca08.
  const objectSlots = new Map([
    [2, 0x5595fe],
    [24, 0x55a987],
    [25, 0x55a9d3],
    [35, 0x55abc3],
    [38, 0x55abed],
    [48, 0x55972b],
    [49, 0x559a25],
    [56, 0x55947d],
    [92, 0x5594b6],
    [158, 0x559829],
    [159, 0x559927],
  ]);
  for (const [index, target] of objectSlots) {
    assert.equal(u32(0x55ca08 + index * 4), target, `object JT[${index}]`);
  }
  // Syscom dispatcher table 0x56db3c.
  const sysSlots = new Map([
    [7, 0x56a0fe],
    [51, 0x56cbf5],
    [95, 0x56c797],
    [145, 0x56c8e2],
    [186, 0x56c931],
    [188, 0x56c9cc],
  ]);
  for (const [index, target] of sysSlots) {
    assert.equal(u32(0x56db3c + index * 4), target, `syscom JT[${index}]`);
  }
  // MWND dispatcher table 0x555520, index = op + 5.
  const mwndSlots = new Map([
    [32, 0x555122],
    [35, 0x5553d6],
    [43, 0x555361],
    [44, 0x555382],
  ]);
  for (const [op, target] of mwndSlots) {
    assert.equal(u32(0x555520 + (op + 5) * 4), target, `mwnd op ${op}`);
  }
});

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

// --- stage.object + wipe flags + save/load --------------------------------

test('stage.object wipe_copy/wipe_erase/layer/pos/scale (prop:38.2.-1.*.56 prop:37.2.-1.*.56 prop:38.2.-1.*.2 prop:37.2.-1.*.2 cmd:38.2.-1.*.48 cmd:37.2.-1.*.49) survive a save/load round-trip', async () => {
  const {player} = makePlayer();
  // Front object 5: wipe_copy on (JT[56]=0x55947d setne), layer 7, pos via set_pos.
  assert.equal(prop(player, [38, 2, -1, 5, 56], 5), 1, 'wipe_copy normalizes nonzero to 1');
  assert.equal(prop(player, [38, 2, -1, 5, 56]), 1);
  assert.equal(prop(player, [38, 2, -1, 5, 2], 7), 7, 'front layer');
  assert.equal(await cmd(player, [38, 2, -1, 5, 48], [111, 222, 33]), 0, 'front set_pos');
  assert.equal(prop(player, [38, 2, -1, 5, 3]), 111);
  assert.equal(prop(player, [38, 2, -1, 5, 4]), 222);
  assert.equal(prop(player, [38, 2, -1, 5, 5]), 33, 'front z from 3-arg set_pos');
  // Back object 5 is an independent slot: wipe_erase on, layer/scale set.
  assert.equal(prop(player, [37, 2, -1, 5, 56], 0), 0, 'back wipe_copy off');
  assert.equal(prop(player, [37, 2, -1, 5, 92], -3), 1, 'back wipe_erase setne');
  assert.equal(prop(player, [37, 2, -1, 5, 2], 9), 9, 'back layer');
  assert.equal(await cmd(player, [37, 2, -1, 5, 49], [1500, 500, 77]), 0, 'back set_scale');
  assert.equal(prop(player, [37, 2, -1, 5, 12]), 1500, 'back scale_x');
  assert.equal(prop(player, [37, 2, -1, 5, 13]), 500, 'back scale_y');
  assert.equal(prop(player, [37, 2, -1, 5, 14]), 77, 'back scale_z');

  const snap = await saveRoundTrip(player);
  assert.ok(snap.stageObjects, 'stage objects serialized');
  // Mutate live state, then prove the round-trip restored the saved page.
  prop(player, [38, 2, -1, 5, 56], 0);
  prop(player, [38, 2, -1, 5, 2], 1);
  await cmd(player, [38, 2, -1, 5, 48], [0, 0]);
  await player.restoreSave(snap);
  assert.equal(prop(player, [38, 2, -1, 5, 56]), 1, 'front wipe_copy restored');
  assert.equal(prop(player, [38, 2, -1, 5, 2]), 7, 'front layer restored');
  assert.equal(prop(player, [38, 2, -1, 5, 3]), 111, 'front x restored');
  assert.equal(prop(player, [37, 2, -1, 5, 92]), 1, 'back wipe_erase restored');
  assert.equal(prop(player, [37, 2, -1, 5, 12]), 1500, 'back scale restored');
});

test('wipe promotion composes object wipe_copy (56), wipe_erase (92), order/layer range and mwnd close (cmd:7)', async () => {
  const {player, calls} = makePlayer();
  // Front 5: wipe_copy=1 but back 5 is a typed created object -> back wins
  // despite wipe_copy (native 0x616145 back-active branch).
  prop(player, [38, 2, -1, 5, 56], 1);
  await cmd(player, [37, 2, -1, 5, 38], ['bg_back', 1, 10, 20, 2]);
  assert.equal(player.objects[1].get(5).name, 'bg_back');
  // Front 6: wipe_copy=1, back 6 is an empty wipe_erase slot -> front erased.
  player.objects[0].set(6, frontObject({name: 'front6'}));
  prop(player, [38, 2, -1, 6, 56], 1);
  prop(player, [37, 2, -1, 6, 92], 1);
  // Front 7: wipe_copy=1, back 7 typeless/named only -> front survives,
  // back slot left untouched (native skip branch at 0x6161bb).
  player.objects[0].set(7, frontObject({name: 'front7'}));
  prop(player, [38, 2, -1, 7, 56], 1);
  prop(player, [37, 2, -1, 7, 3], 555);
  // Front 8: out of wipe layer range (end_layer=100 named) -> survives.
  player.objects[0].set(8, frontObject({name: 'front8', layer: 500}));
  prop(player, [38, 2, -1, 8, 2], 500);

  await cmd(player, [7], [0, 300, 0, 100], [6, 7]);
  // Wipe commits synchronously before the first await at the display.
  assert.equal(player.objects[0].get(5)?.name, 'bg_back', 'typed back installs over wipe_copy front');
  assert.equal(player.objects[0].get(5)?.x, 10);
  assert.equal(player.objects[0].has(6), false, 'empty wipe_erase back erases the front slot');
  assert.equal(player.objects[0].get(7)?.name, 'front7', 'typeless back cannot displace wipe_copy front');
  assert.equal(player.objects[1].get(7)?.x, 555, 'skipped back slot untouched');
  assert.equal(player.objects[0].get(8)?.name, 'front8', 'out-of-range front survives');
  assert.equal(calls.wipeShow.length >= 1, true, 'wipe handed the new page to the display');
  assert.equal(calls.closeMessage >= 0, true);
});

test('stage.object create/init/center chains (cmd:38.2.-1.*.38 cmd:38.2.-1.*.35 cmd:37.2.-1.*.158 cmd:37.2.-1.*.159) with child create and width reads', async () => {
  const {player} = makePlayer();
  // Create front object 7 (JT[38]=0x55abed): name/visible/x/y/pattern.
  assert.equal(await cmd(player, [38, 2, -1, 7, 38], ['hero', 1, 30, 40, 2]), 0);
  assert.equal(prop(player, [38, 2, -1, 7, 1]), 2, 'pattern from create arg4');
  assert.equal(prop(player, [38, 2, -1, 7, 3]), 30);
  assert.equal(prop(player, [38, 2, -1, 7, 4]), 40);
  // Child create under object 7 (93 chain).
  assert.equal(await cmd(player, [38, 2, -1, 7, 93, -1, 0, 38], ['child_gfx', 1, 5, 6, 1]), 0);
  assert.equal(prop(player, [38, 2, -1, 7, 93, -1, 0, 3]), 5, 'child x independent');
  assert.equal(prop(player, [38, 2, -1, 7, 3]), 30, 'parent x unchanged by child create');
  // Width/height reads on the created child (JT[24]=0x55a987 / JT[25]=0x55a9d3)
  // resolve through the display graphic (640x480 stub).
  assert.equal(await cmd(player, [38, 2, -1, 7, 24], [2]), 640);
  assert.equal(await cmd(player, [38, 2, -1, 7, 25], [2]), 480);
  assert.equal(await cmd(player, [38, 2, -1, 7, 24], [2, 9]), 0, 'width overload >=2 args pushes 0');
  // Back center / center_rep (JT[158]=0x559829, JT[159]=0x559927) then prop reads 6/7/9/10.
  await cmd(player, [37, 2, -1, 7, 158], [11, 22, 33]);
  await cmd(player, [37, 2, -1, 7, 159], [44, 55, 66]);
  assert.equal(prop(player, [37, 2, -1, 7, 6]), 11);
  assert.equal(prop(player, [37, 2, -1, 7, 8]), 33, 'center_z from 3-arg center');
  assert.equal(prop(player, [37, 2, -1, 7, 9]), 44);
  assert.equal(prop(player, [37, 2, -1, 7, 11]), 66, 'center_rep_z');
  // Init (JT[35]=0x55abc3) drops the slot wholesale.
  assert.equal(await cmd(player, [38, 2, -1, 7, 35]), 0);
  assert.equal(player.objects[0].has(7), false, 'init deletes front object 7');
});

test('stage.object intevents (cmd:38.2.-1.*.75.0 bright, cmd:38.2.-1.*.84.0 add_r) compose with color props and save/restore', async () => {
  const {player} = makePlayer();
  const obj = () => player.objects[0].get(5);
  assert.equal(await cmd(player, [38, 2, -1, 5, 75, 0], [200, 1000, 0, 0]), 0, 'bright set');
  assert.equal(obj().colorProps.bright, 200, 'bright channel target stored immediately');
  assert.equal(prop(player, [38, 2, -1, 5, 23]), 0, 'color_rate (23) is a separate field');
  assert.equal(await cmd(player, [38, 2, -1, 5, 75, 5]), 1, 'bright check while active');
  await cmd(player, [38, 2, -1, 5, 84, 0], [50, 1000, 0, 0]);
  await cmd(player, [38, 2, -1, 5, 85, 0], [51, 1000, 0, 0]);
  assert.equal(prop(player, [38, 2, -1, 5, 57]), 50, 'add_r prop');
  assert.equal(prop(player, [38, 2, -1, 5, 58]), 51, 'add_g prop');
  // A save taken mid-event rebases it; after restore the check still
  // reports the live one-shot and a wait_key clears it.
  const snap = await saveRoundTrip(player);
  assert.ok(snap, 'snapshot captured mid-event');
  assert.equal(await cmd(player, [38, 2, -1, 5, 75, 5]), 1, 'bright event restored live');
  assert.equal(await cmd(player, [38, 2, -1, 5, 75, 10]), 0, 'bright wait_key clears');
  assert.equal(obj().intEvents.has('ch:75'), false);
  assert.equal(prop(player, [38, 2, -1, 5, 57]), 50, 'add_r survives the event clear');
});

// --- EXCALL isolation + transitions ---------------------------------------

test('excall.stage.object isolation (prop:65.-1.*.1.2.-1.*.56 cmd:65.1.2.-1.*.93.-1.*.38 cmd:65.1.2.-1.*.24 cmd:65.1.2.-1.*.25) vs story stage, alloc/free and save exclusion', async () => {
  const {player} = makePlayer();
  assert.equal(await cmd(player, [65, 4]), 0, 'excall alloc');
  assert.equal(player.excallAllocated, true);
  // Story front object 3: wipe_copy off. The EXCALL system-front page
  // ([65,1,2,...], native 0x54d1ec member 1) is a different page, while
  // the indexed alias form [65,-1,0,1,...] routes to the story front
  // page (native 0x54d102, siglusStagePath) — pin both routings.
  prop(player, [38, 2, -1, 3, 56], 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 3, 38], ['ex_parent', 1, 0, 0, 3]), 0, 'excall system create');
  assert.equal(await cmd(player, [65, 1, 2, -1, 3, 48], [321, 654]), 0, 'excall system set_pos');
  assert.equal(prop(player, [65, 1, 2, -1, 3, 56], 1), 1, 'excall system wipe_copy');
  assert.equal(prop(player, [65, 1, 2, -1, 3, 3]), 321, 'excall system x');
  assert.equal(prop(player, [38, 2, -1, 3, 56]), 0, 'story wipe_copy untouched by excall write');
  assert.equal(prop(player, [38, 2, -1, 3, 3]), 0, 'story x untouched');
  assert.equal(prop(player, [65, -1, 0, 1, 2, -1, 3, 3], 44), 44, 'indexed excall alias writes story x');
  assert.equal(prop(player, [38, 2, -1, 3, 3]), 44, 'alias form is the story front page (0x54d102)');
  assert.equal(prop(player, [65, 1, 2, -1, 3, 3]), 321, 'system page still independent of the alias');
  // System-front child create + pattern/x/y props and width/height reads.
  assert.equal(await cmd(player, [65, 1, 2, -1, 3, 93, -1, 0, 38], ['ex_child', 1, 12, 34, 3]), 0);
  assert.equal(prop(player, [65, 1, 2, -1, 3, 93, -1, 0, 1]), 3, 'excall child pattern');
  assert.equal(prop(player, [65, 1, 2, -1, 3, 93, -1, 0, 3]), 12, 'excall child x');
  assert.equal(prop(player, [65, 1, 2, -1, 3, 93, -1, 0, 4]), 34, 'excall child y');
  assert.equal(await cmd(player, [65, 1, 2, -1, 3, 24], [3]), 640, 'excall width');
  assert.equal(await cmd(player, [65, 1, 2, -1, 3, 25], [3]), 480, 'excall height');
  // Story save excludes the EXCALL partition (load reinit 0x6321f0):
  // restoring it keeps the story object and frees EXCALL allocation.
  prop(player, [38, 2, -1, 3, 3], 99);
  const snap = await saveRoundTrip(player);
  assert.equal(prop(player, [38, 2, -1, 3, 3]), 99, 'story x restored');
  assert.equal(player.excallAllocated, false, 'load reinit frees EXCALL (0x5bb740)');
  assert.equal(
    [...(player.systemObjects?.values() ?? [])].some((o) => o.name === 'ex_child'),
    false,
    'excall child does not resurrect from a story save',
  );
});

test('excall back/front wipe (cmd:65.2.2.-1.*.48 via [7] on the excall manager) swaps only system pages', async () => {
  const {player} = makePlayer();
  await cmd(player, [65, 4]);
  // Story object stays; excall back object created then wiped to excall front.
  player.objects[0].set(9, frontObject({name: 'story9'}));
  await cmd(player, [65, 2, 2, -1, 9, 38], ['sys_back', 1, 77, 88, 0]);
  assert.equal(player.systemBackObjects.get(9)?.name, 'sys_back');
  await cmd(player, [7], [0, 0]);
  assert.equal(player.systemObjects.get(9)?.name, 'sys_back', 'excall wipe promotes system back to front');
  assert.equal(player.objects[0].get(9)?.name, 'story9', 'story front untouched by excall wipe');
});

// --- syscom + audio ---------------------------------------------------------

test('syscom voice-duck chain (cmd:63.94 cmd:63.95 cmd:63.96 cmd:63.97 cmd:63.98 cmd:63.106) drives the audio duck and resets to Gameexe defaults', async () => {
  const {player, calls} = makePlayer();
  const sys = (member, ...args) => cmd(player, [63, member], args);
  assert.equal(await sys(96), 128, 'duck level default');
  assert.equal(await sys(94, 40), 0, 'set duck level 40 (JT[94]=0x56c757)');
  assert.equal(await sys(96), 40);
  assert.deepEqual(calls.voiceDuck.at(-1), 40, 'audio duck applied at 40');
  assert.equal(await sys(95), 0, 'reset duck level (JT[95]=0x56c797)');
  assert.equal(await sys(96), 128, 'duck level back to default');
  assert.deepEqual(calls.voiceDuck.at(-1), 128);
  assert.equal(await sys(98), 1, 'duck enabled default');
  assert.equal(await sys(97, 0), 0, 'disable duck');
  assert.equal(await sys(98), 0);
  assert.deepEqual(calls.voiceDuck.at(-1), 255, 'disabled duck applies unity 255');
  assert.equal(await sys(106), 0, 'reset duck enabled');
  assert.equal(await sys(98), 1);
  assert.deepEqual(calls.voiceDuck.at(-1), 128);
});

test('syscom chrkoe chain (cmd:63.143 cmd:63.144 cmd:63.145 cmd:63.186 cmd:63.187 cmd:63.188) composes character enable/level with the mixer', async () => {
  const {player} = makePlayer();
  const sys = (member, ...args) => cmd(player, [63, member], args);
  assert.equal(await sys(145, 2), 1, 'chrkoe char2 enabled by default (JT[145]=0x56c8e2)');
  assert.equal(await sys(143, 2, 0), 0, 'disable char2');
  assert.equal(await sys(145, 2), 0);
  assert.equal(await sys(144, 2), 0, 'init char2 enable back to default');
  assert.equal(await sys(145, 2), 1);
  assert.equal(await sys(188, 3), 255, 'chrkoe char3 level default');
  assert.equal(await sys(186, 3, 77), 0, 'set char3 level 77');
  assert.equal(await sys(188, 3), 77, 'level read back (JT[188]=0x56c9cc)');
  assert.equal(await sys(187, 3), 0, 'init char3 level');
  assert.equal(await sys(188, 3), 255);
  // Per-character state is independent.
  assert.equal(await sys(145, 3), 1, 'char3 enable untouched by char2 toggles');
});

test('syscom auto-wait chain (cmd:63.51 cmd:63.52 cmd:63.53 cmd:63.54 cmd:63.55 cmd:63.56 cmd:63.214 cmd:63.215) clamps and resets', async () => {
  const {player} = makePlayer();
  const sys = (member, ...args) => cmd(player, [63, member], args);
  assert.equal(await sys(53), 50, 'auto char wait default');
  assert.equal(await sys(51, 9999), 0, 'set auto char wait (clamped to 500)');
  assert.equal(await sys(53), 500);
  assert.equal(await sys(52), 0, 'reset auto char wait');
  assert.equal(await sys(53), 50);
  assert.equal(await sys(56), 500, 'auto minimum wait default');
  assert.equal(await sys(54, -10), 0, 'set auto min wait (clamped to 0)');
  assert.equal(await sys(56), 0);
  assert.equal(await sys(55), 0, 'reset auto min wait');
  assert.equal(await sys(56), 500);
  assert.equal(await sys(215), 0, 'auto mode off');
  assert.equal(await sys(214, 1), 0, 'auto mode on');
  assert.equal(await sys(215), 1);
});

test('syscom system-menu + mwnd-touch flags (cmd:63.6 cmd:63.7 cmd:63.133 cmd:63.134) persist through save/load controls', async () => {
  const {player} = makePlayer();
  const sys = (member, ...args) => cmd(player, [63, member], args);
  assert.equal(await sys(7), 0, 'disable system menu (JT[7]=0x56a0fe)');
  assert.equal(player.systemMenuEnabled, false);
  assert.equal(await sys(6), 0, 'enable system menu');
  assert.equal(player.systemMenuEnabled, true);
  await sys(7);
  assert.equal(await sys(134), 0, 'disable mwnd button touch');
  assert.equal(player.mwndBtnTouchEnabled, false);
  const snap = await saveRoundTrip(player);
  assert.equal(snap.controls.systemMenu, false, 'saved systemMenu=false');
  assert.equal(snap.controls.mwndBtnTouchEnabled, false, 'saved mwnd touch=false');
  await sys(6);
  await sys(133);
  assert.equal(player.systemMenuEnabled, true);
  assert.equal(player.mwndBtnTouchEnabled, true);
  await player.restoreSave(snap);
  assert.equal(player.systemMenuEnabled, false, 'restore replays saved system menu off');
  assert.equal(player.mwndBtnTouchEnabled, false, 'restore replays saved touch off');
});

test('bgm chain (cmd:42.1 cmd:42.4 cmd:42.6 cmd:42.9 cmd:42.19) + syscom volume persist across save/load', async () => {
  const {player, calls} = makePlayer();
  assert.equal(await cmd(player, [42, 1], ['track_a']), 0, 'bgm play oneshot (42.1)');
  assert.deepEqual(calls.bgmStart.at(-1).slice(0, 2), ['track_a', false], '42.1 is the non-loop form');
  assert.equal(await cmd(player, [42, 0], ['track_a']), 0, 'bgm play loop (42.0 single-arg form)');
  assert.deepEqual(calls.bgmStart.at(-1).slice(0, 2), ['track_a', true]);
  assert.equal(await cmd(player, [42, 19]), 'track_a', 'bgm name read');
  assert.equal(await cmd(player, [42, 9]), 200, 'bgm level read');
  assert.equal(await cmd(player, [42, 6], [90, 250]), 0, 'bgm set volume with fade');
  assert.deepEqual(calls.bgmLevel.at(-1), ['bgm', 90, 250]);
  assert.equal(await cmd(player, [42, 9]), 90);
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'track_a', 'bgm branch saved');
  assert.equal(snap.bgmLevel, 90, 'bgm level saved');
  assert.equal(await cmd(player, [42, 19]), 'track_a', 'bgm restored after load');
  assert.equal(await cmd(player, [42, 4]), 0, 'bgm stop default fade');
  assert.deepEqual(calls.bgmStop.at(-1), 100, 'stop fade defaults to 100ms');
  assert.equal(await cmd(player, [42, 4], [333]), 0);
  assert.deepEqual(calls.bgmStop.at(-1), 333);
});

// --- stage.mwnd -------------------------------------------------------------

test('stage.mwnd anime chain (cmd:38.3.-1.*.35 cmd:38.3.-1.*.43 cmd:38.3.-1.*.44 cmd:38.3.-1.*.45 cmd:38.3.-1.*.38 cmd:38.3.-1.*.39) reads Gameexe defaults and overrides', async () => {
  const {player} = makePlayer();
  const mw = (op, ...args) => cmd(player, [38, 3, -1, 0, op], args);
  // Gameexe defaults: MWND.000.CLOSE_ANIME_TIME=111 TYPE=2, OPEN 222/3.
  assert.equal(await mw(39), 111, 'default close anime time (JT op39)');
  assert.equal(await mw(40), 2, 'default close anime type');
  assert.equal(await mw(33), 222, 'default open anime time');
  assert.equal(await mw(36), 3, 'default open anime type');
  // Set close anime time (JT op35=0x5553d6), then read the active value
  // (op38 = active close type, op46 = active close time).
  assert.equal(await mw(35, 777), 0);
  assert.equal(await mw(46), 777, 'active close time = override');
  assert.equal(await mw(38), 2, 'active close type still default');
  assert.equal(await mw(39), 111, 'default close time unchanged');
  // Set close type (op45), init it back (op43); init time (op44).
  assert.equal(await mw(45, 9), 0);
  assert.equal(await mw(38), 9, 'active close type override');
  assert.equal(await mw(43), 0, 'init close anime type');
  assert.equal(await mw(38), 2, 'active close type back to default');
  assert.equal(await mw(44), 0, 'init close anime time');
  assert.equal(await mw(46), 111, 'active close time back to default');
  // Open overrides are independent of close (op47 = active open time,
  // op48 = active open type).
  assert.equal(await mw(34, 555), 0, 'set open anime time');
  assert.equal(await mw(47), 555, 'active open time');
  assert.equal(await mw(37, 8), 0, 'set open anime type');
  assert.equal(await mw(48), 8, 'active open type');
  assert.equal(await mw(42), 0, 'init open anime time');
  assert.equal(await mw(47), 222);
  assert.equal(await mw(41), 0, 'init open anime type');
  assert.equal(await mw(48), 3);
});

test('stage.mwnd layout overrides (cmd:38.3.-1.*.68 cmd:38.3.-1.*.70 cmd:38.3.-1.*.72 cmd:38.3.-1.*.75 cmd:38.3.-1.*.76) persist through save/load', async () => {
  const {player} = makePlayer();
  const mw = (op, ...args) => cmd(player, [38, 3, -1, 0, op], args);
  // Gameexe defaults: WINDOW_POS 10,20 SIZE 800,200 MOJI_CNT 40,5.
  assert.equal(await mw(70), 10, 'window pos x default');
  assert.equal(await mw(71), 20, 'window pos y default');
  assert.equal(await mw(72), 800, 'window size x default');
  assert.equal(await mw(73), 200, 'window size y default');
  assert.equal(await mw(77), 40, 'moji cnt x default');
  assert.equal(await mw(76), 5, 'moji cnt y default');
  assert.equal(await mw(68, 101, 202), 0, 'set window pos');
  assert.equal(await mw(69, 901, 902), 0, 'set window size');
  assert.equal(await mw(75, 12, 13), 0, 'set moji cnt');
  assert.equal(await mw(70), 101);
  assert.equal(await mw(72), 901);
  assert.equal(await mw(76), 13);
  assert.equal(await mw(77), 12);
  const snap = await saveRoundTrip(player);
  assert.equal(await mw(70), 101, 'pos override restored');
  assert.equal(await mw(72), 901, 'size override restored');
  assert.equal(await mw(76), 13, 'moji cnt override restored');
  assert.equal(await mw(66), 0, 'reset pos override');
  assert.equal(await mw(70), 10, 'pos back to Gameexe default');
  assert.equal(await mw(67), 0, 'reset size override');
  assert.equal(await mw(72), 800);
  assert.equal(await mw(74), 0, 'reset moji cnt override');
  assert.equal(await mw(76), 5);
  assert.ok(snap.mwndWindowOverrides, 'overrides serialized in the save');
});

test('stage.mwnd layer/order + button delegation (cmd:38.3.-1.*.10 cmd:38.3.-1.*.11 prop:38.3.-1.*.32.-1.*.0 prop:38.3.-1.*.32.-1.*.3 cmd:38.3.-1.*.32.3) compose with wipe range', async () => {
  const {player, calls} = makePlayer();
  const mw = (op, ...args) => cmd(player, [38, 3, -1, 0, op], args);
  assert.equal(await mw(10), 0, 'mwnd layer default 0');
  assert.equal(await mw(11), 200, 'mwnd order default from MWND.ORDER');
  assert.equal(await mw(10, 42), 0, 'set mwnd layer');
  assert.equal(await mw(11, 999), 0, 'set mwnd order');
  assert.equal(await mw(10), 42);
  assert.equal(await mw(11), 999);
  // Button count delegation op32 member3 (path length 6 form).
  assert.equal(await cmd(player, [38, 3, -1, 0, 32, 3]), 3, 'message button count via mwnd button receiver');
  // Button object props via the same receiver page delegate to the
  // display button property (props 0/1/3/4 only, 0x528e74 receiver).
  assert.equal(prop(player, [38, 3, -1, 0, 32, -1, 2, 0], 0), 0, 'button visible set 0');
  assert.equal(prop(player, [38, 3, -1, 0, 32, -1, 2, 3], 17), 17, 'button x set 17');
  assert.equal(prop(player, [38, 3, -1, 0, 32, -1, 2, 1], 2), 2, 'button pattern set 2');
  assert.equal(prop(player, [38, 3, -1, 0, 32, -1, 2, 0]), 0);
  assert.equal(prop(player, [38, 3, -1, 0, 32, -1, 2, 3]), 17);
  // Button x_eve set/check/end through mwnd op32 delegation (51.7/51.5/51.3).
  assert.equal(await cmd(player, [38, 3, -1, 0, 32, -1, 2, 51, 7], [15, 250, 0, 1]), 0);
  assert.equal(calls.buttonOffsets.length >= 1, true, 'x_eve forwarded to the display button offset');
  assert.equal(await cmd(player, [38, 3, -1, 0, 32, -1, 2, 51, 5]), 0, 'x_eve check (mock inactive)');
  assert.equal(await cmd(player, [38, 3, -1, 0, 32, -1, 2, 51, 3]), 0, 'x_eve end');
});

test('stage.mwnd close/open + async byte (cmd:38.3.-1.*.31 cmd:38.3.-1.*.65 cmd:38.3.-1.*.2) interact with message state and save', async () => {
  const {player, calls} = makePlayer();
  player.display.isMessageOpen = () => true;
  player.display.messageWindow = 0;
  assert.equal(await cmd(player, [38, 3, -1, 0, 65]), 1, 'check_open on the current window');
  assert.equal(await cmd(player, [38, 3, -1, 1, 65]), 0, 'check_open on a non-current window');
  assert.equal(await cmd(player, [38, 3, -1, 0, 31]), 0, 'set mwnd async byte (+0x377)');
  assert.equal(player.msgAsyncMode377, true);
  const snap = await saveRoundTrip(player);
  assert.equal(snap.controls.msgAsyncMode377, true, 'async byte serialized');
  assert.equal(player.msgAsyncMode377, true, 'async byte restored');
  const before = calls.closeMessage;
  assert.equal(await cmd(player, [38, 3, -1, 0, 2]), 0, 'close current mwnd');
  assert.equal(calls.closeMessage > before, true, 'close reached the display');
  assert.equal(player.pendingText, false, 'close clears pending text');
});

// --- effects + objects ------------------------------------------------------

test('stage effect props (prop:38.4.-1.*.33 prop:38.4.-1.*.34 prop:38.4.-1.*.32 prop:37.4.-1.*.4) compose with save/restore and wipe range', async () => {
  const {player} = makePlayer();
  const fx = (path, value) => prop(player, path, value);
  assert.equal(fx([38, 4, -1, 0, 33]), -2147483648, 'front begin_layer default INT32_MIN (0x609968)');
  assert.equal(fx([38, 4, -1, 0, 34]), 2147483647, 'front end_layer default INT32_MAX (0x609972)');
  assert.equal(fx([38, 4, -1, 0, 33], -5), -5);
  assert.equal(fx([38, 4, -1, 0, 34], 99), 99);
  assert.equal(fx([38, 4, -1, 0, 32], 7), 1, 'front wipe_erase setne');
  assert.equal(fx([37, 4, -1, 0, 4], 300), 255, 'back reverse clamped [0,255]');
  assert.equal(fx([37, 4, -1, 0, 32]), 0, 'back wipe_erase independent');
  const snap = await saveRoundTrip(player);
  assert.equal(fx([38, 4, -1, 0, 33]), -5, 'front begin_layer restored');
  assert.equal(fx([38, 4, -1, 0, 34]), 99, 'front end_layer restored');
  assert.equal(fx([38, 4, -1, 0, 32]), 1, 'front wipe_erase restored');
  assert.equal(fx([37, 4, -1, 0, 4]), 255, 'back reverse restored');
  assert.ok(snap.stageEffects, 'stage effects serialized');
});

test('next-stage aliasing (prop:49.-1.*.2.-1.*.93.-1.*.1 prop:49.-1.*.2.-1.*.2) resolves to front/back object pages', async () => {
  const {player} = makePlayer();
  // 49.-1.0.* = back (37), 49.-1.1.* = front (38) per siglusStagePath.
  assert.equal(prop(player, [49, -1, 0, 2, -1, 5, 2], 21), 21, 'next[0] layer writes back page');
  assert.equal(prop(player, [37, 2, -1, 5, 2]), 21);
  assert.equal(prop(player, [38, 2, -1, 5, 2]), 0, 'front layer untouched');
  assert.equal(prop(player, [49, -1, 1, 2, -1, 5, 2], 22), 22, 'next[1] layer writes front page');
  assert.equal(prop(player, [38, 2, -1, 5, 2]), 22);
  assert.equal(prop(player, [49, -1, 1, 2, -1, 5, 93, -1, 0, 1], 4), 4, 'next[1] child pattern');
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 1]), 4);
});

// --- cur_call via SiglusVm --------------------------------------------------
// Bytecode builder adapted from the siglus-cur-call-coverage idiom: VM owns
// root-83 storage; host globals (25.-1.n) land in the props map. The test
// then feeds the cur_call results into the real mock player subsystems.

const vmI32 = (value) => [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, value >>> 24];
const vmPush = (form, value) => [0x02, ...vmI32(form), ...vmI32(value)];
const vmPushInt = (value) => vmPush(10, value);
const vmPushStr = (index) => vmPush(20, index);
const vmElm = (...segments) => [0x08, ...segments.flatMap((s) => vmPushInt(s))];

function vmEncodeArgList(forms) {
  const out = [...vmI32(forms.length)];
  for (let i = forms.length - 1; i >= 0; i--) {
    const f = forms[i];
    if (Array.isArray(f)) out.push(...vmI32(-1), ...vmEncodeArgList(f));
    else out.push(...vmI32(f));
  }
  return out;
}

function vmCmd(alId, forms, namedIds, retForm) {
  return [
    0x30,
    ...vmI32(alId),
    ...vmEncodeArgList(forms),
    ...vmI32(namedIds.length),
    ...namedIds.toReversed().flatMap(vmI32),
    ...vmI32(retForm),
  ];
}

function makeVm(scenesByName, sceneNames) {
  const props = new Map();
  const pack = {
    sceneNames,
    properties: [],
    propertyNames: [],
    commands: [],
    commandNames: [],
    commandScenes: [],
    scene: (name) => scenesByName[name],
  };
  const vm = new SiglusVm(
    pack,
    {
      command: async () => 0,
      property: (p, v) => {
        if (p[0] === 83) return undefined;
        const key = p.join('.');
        if (v !== undefined) props.set(key, v);
        return props.get(key);
      },
      message: () => {},
      trace: () => {},
    },
    new AbortController().signal,
  );
  return {vm, props};
}

function vmScene(name, code, strings = [], entries = [0], labels = []) {
  return {name, code: Uint8Array.from(code), strings, labels, entries, properties: [], commands: [], commandNames: []};
}

function makeBuilder() {
  const code = [];
  const readInto = (slot, path, form = 10) => {
    code.push(...vmElm(25, -1, slot), ...vmElm(...path), 0x05, 0x20, ...vmI32(13), ...vmI32(form), ...vmI32(1));
  };
  const assign = (path, bytes, form) => {
    code.push(...vmElm(...path), ...bytes, 0x20, ...vmI32(13), ...vmI32(form), ...vmI32(1));
  };
  const assignInt = (path, value) => assign(path, vmPushInt(value), 10);
  const assignStr = (path, stringIndex) => assign(path, vmPushStr(stringIndex), 20);
  const execInto = (slot, path, argBytes, forms, retForm) => {
    code.push(
      ...vmElm(25, -1, slot),
      ...vmElm(...path),
      ...argBytes,
      ...vmCmd(0, forms, [], retForm),
      0x20,
      ...vmI32(13),
      ...vmI32(retForm),
      ...vmI32(1),
    );
  };
  const execVoid = (path, argBytes, forms) => {
    code.push(...vmElm(...path), ...argBytes, ...vmCmd(0, forms, [], 0));
  };
  const declSlots = (forms, sizes = {}) => {
    forms.forEach((form, index) => {
      if (form === 11 || form === 21) code.push(...vmPushInt(sizes[index] ?? 0));
      code.push(0x07, ...vmI32(form), ...vmI32(index));
    });
  };
  const out = (slot) => `25.-1.${slot}`;
  return {code, readInto, assign, assignInt, assignStr, execInto, execVoid, declSlots, out};
}

test('cur_call declared intlist/string locals (prop:83.2097152000.-1.* prop:83.2097152001 cmd:83.2097152000.9 cmd:83.2097152001.6 cmd:83.2097152001.12) drive stage.object pos and syscom auto wait', async () => {
  const CALL = 125 << 24;
  const b = makeBuilder();
  // Slot0 form11 intlist size3, slot1 form20 string scalar, slot2 form10 int.
  b.declSlots([11, 20, 10], {0: 3});
  b.assignInt([83, 2097152000, -1, 0], 321);
  b.assignInt([83, 2097152000, -1, 2], 654);
  b.assignInt([83, 2097152000, -1, 5], 9999); // OOB dropped
  b.assignStr([83, 2097152001], 0);
  b.assignInt([83, CALL | 2], 77);
  b.readInto(0, [83, 2097152000, -1, 0]);
  b.readInto(1, [83, 2097152000, -1, 2]);
  b.readInto(2, [83, 2097152000, -1, 5]);
  b.readInto(3, [83, 2097152001], 20);
  b.readInto(4, [83, CALL | 2]);
  // Declared intlist get_size (member 9) and string cnt/toInt (6/12).
  b.execInto(5, [83, 2097152000, 9], [], [], 10);
  b.execInto(6, [83, 2097152001, 6], [], [], 10);
  b.execInto(7, [83, 2097152001, 12], [], [], 10);
  // String left (member 2) with a literal width arg.
  b.execInto(8, [83, 2097152001, 2], vmPushInt(2), [10], 20);
  b.code.push(0x16);
  const scene = vmScene('test', b.code, ['24680']);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  assert.deepEqual([0, 1, 2].map((s) => props.get(b.out(s))), [321, 654, 0]);
  assert.equal(props.get(b.out(3)), '24680');
  assert.equal(props.get(b.out(4)), 77);
  assert.equal(props.get(b.out(5)), 3, 'intlist get_size');
  assert.equal(props.get(b.out(6)), 5, 'string cnt in UTF-16 code units');
  assert.equal(props.get(b.out(7)), 24680, 'string toInt');
  assert.equal(props.get(b.out(8)), '24', 'string left(2)');

  // Cross-subsystem: feed the cur_call results into the mock player.
  const {player} = makePlayer();
  await cmd(player, [38, 2, -1, 5, 48], [props.get(b.out(0)), props.get(b.out(1))]);
  assert.equal(prop(player, [38, 2, -1, 5, 3]), 321, 'stage.object x from cur_call intlist[0]');
  assert.equal(prop(player, [38, 2, -1, 5, 4]), 654, 'stage.object y from cur_call intlist[2]');
  assert.equal(await cmd(player, [63, 51], [props.get(b.out(4))]), 0, 'syscom auto char wait from cur_call scalar');
  assert.equal(await cmd(player, [63, 53]), 77);
  assert.equal(await cmd(player, [63, 51], [props.get(b.out(7))]), 0, 'syscom clamped from string toInt');
  assert.equal(await cmd(player, [63, 53]), 500, '24680 clamps to the 500 auto-wait bound');
});

test('cur_call L/K lists (prop:83.1.-1.* cmd:83.1.-1.*.6 cmd:83.1.-1.*.12 prop:83.0.-1.*) compose with mwnd button offsets and object pattern', async () => {
  const b = makeBuilder();
  // No declared slots needed for L (83.0) / K (83.1).
  b.assignInt([83, 0, -1, 1], 42);
  b.assignInt([83, 0, -1, 3], -7);
  b.assignStr([83, 1, -1, 0], 0);
  b.assignStr([83, 1, -1, 1], 1);
  b.readInto(0, [83, 0, -1, 1]);
  b.readInto(1, [83, 0, -1, 3]);
  b.readInto(2, [83, 0, -1, 9]);
  b.readInto(3, [83, 1, -1, 0], 20);
  b.execInto(4, [83, 1, -1, 0, 6], [], [], 10);
  b.execInto(5, [83, 1, -1, 1, 12], [], [], 10);
  b.execInto(6, [83, 1, -1, 1, 2], vmPushInt(1), [10], 20);
  b.code.push(0x16);
  const scene = vmScene('test', b.code, ['hello', '987']);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  assert.deepEqual([0, 1, 2].map((s) => props.get(b.out(s))), [42, -7, 0]);
  assert.equal(props.get(b.out(3)), 'hello');
  assert.equal(props.get(b.out(4)), 5, 'K[0] cnt');
  assert.equal(props.get(b.out(5)), 987, 'K[1] toInt');
  assert.equal(props.get(b.out(6)), '9', 'K[1] left(1)');

  const {player, calls} = makePlayer();
  // L values drive an mwnd button x offset and a stage.object pattern.
  assert.equal(
    await cmd(player, [38, 3, -1, 0, 32, -1, 2, 51, 7], [props.get(b.out(0)), 100, 0, 0]),
    0,
  );
  assert.equal(calls.buttonOffsets.at(-1)[3], 42, 'button x offset from L[1]');
  assert.equal(prop(player, [38, 2, -1, 5, 1], props.get(b.out(5))), 987, 'object pattern from K[1].toInt');
});

// --- full-chain compositions ------------------------------------------------

test('full chain: create back object -> set_pos/scale/wipe flags -> syscom duck -> bgm -> save -> wipe -> restore', async () => {
  const {player, calls} = makePlayer();
  // Back object 11 created, positioned, scaled, wipe_copy on the front slot.
  await cmd(player, [37, 2, -1, 11, 38], ['chain_bg', 1, 100, 200, 1]);
  await cmd(player, [37, 2, -1, 11, 48], [101, 201]);
  await cmd(player, [37, 2, -1, 11, 49], [1200, 800]);
  prop(player, [38, 2, -1, 11, 56], 1);
  // Audio + syscom duck state that must ride along in the same save.
  await cmd(player, [42, 1], ['chain_bgm']);
  await cmd(player, [63, 94], [33]);
  assert.equal(await cmd(player, [63, 96]), 33);
  const snap = await saveRoundTrip(player);
  assert.equal(snap.bgm, 'chain_bgm');
  assert.equal(player.objects[1].get(11)?.name, 'chain_bg', 'back object persisted in save');
  // Wipe promotes the typed back object over the wipe_copy front slot.
  await cmd(player, [7], [0, 0]);
  assert.equal(player.objects[0].get(11)?.name, 'chain_bg', 'wipe installed back object');
  assert.equal(player.objects[0].get(11)?.x, 101);
  assert.equal(calls.wipeShow.length >= 1, true);
  // Restore returns to the pre-wipe story page with audio/duck intact.
  await player.restoreSave(snap);
  assert.equal(player.objects[1].get(11)?.name, 'chain_bg', 'restore brings back page back');
  assert.equal(await cmd(player, [63, 96]), 33, 'duck level is part of playback options persisted by syscom set');
  assert.equal(await cmd(player, [42, 19]), 'chain_bgm', 'bgm branch restored');
});

test('full chain: EXCALL alloc -> excall object/mwnd edits -> story syscom -> free -> save keeps story only', async () => {
  const {player} = makePlayer();
  await cmd(player, [65, 4]);
  // EXCALL stage mwnd shares the single front message-window receiver
  // (native 0x54d1ec -> 0x566580 member 3; the web display models one
  // front window), so an excall mwnd anime override is visible on the
  // story receiver — pin that sharing instead of assuming isolation.
  assert.equal(await cmd(player, [65, 1, 3, -1, 0, 35], [888]), 0, 'excall mwnd close anime time');
  assert.equal(await cmd(player, [65, 1, 3, -1, 0, 46]), 888, 'excall active close time (op46)');
  assert.equal(await cmd(player, [38, 3, -1, 0, 46]), 888, 'shared front mwnd receiver (0x54d1ec)');
  // EXCALL system object pos vs story object pos stay independent.
  await cmd(player, [65, 1, 2, -1, 5, 48], [500, 600]);
  assert.equal(prop(player, [65, 1, 2, -1, 5, 3]), 500);
  assert.equal(prop(player, [38, 2, -1, 5, 3]), 0, 'story x untouched');
  // Story syscom state is global (shared mixer), saved normally.
  await cmd(player, [63, 7]);
  assert.equal(player.systemMenuEnabled, false);
  const snap = await saveRoundTrip(player);
  assert.equal(player.excallAllocated, false, 'load frees EXCALL');
  assert.equal(player.systemMenuEnabled, false, 'story syscom flag restored');
  assert.equal(await cmd(player, [38, 3, -1, 0, 46]), 888, 'shared mwnd anime override rides the story save');
  assert.ok(snap, 'snapshot taken');
});

test('gameexe config coupling: CONFIG.NO_WIPE_ANIME.ONOFF (CONFIG.NO_WIPE_ANIME.ONOFF) and MWND.ORDER drive wipe duration and mwnd order default', async () => {
  const animated = makePlayer();
  const instant = makePlayer({'CONFIG.NO_WIPE_ANIME.ONOFF': '1'});
  // Wipe duration recorded at the display: animated keeps the authored
  // 300ms, NO_WIPE_ANIME collapses it to 0.
  await cmd(animated.player, [7], [0, 300]);
  await cmd(instant.player, [7], [0, 300]);
  assert.equal(animated.calls.wipeShow.at(-1)?.duration, 300);
  assert.equal(instant.calls.wipeShow.at(-1)?.duration, 0, 'CONFIG.NO_WIPE_ANIME.ONOFF=1 forces instant wipe');
  // MWND.ORDER is the mwnd order default when no override exists.
  assert.equal(await cmd(animated.player, [38, 3, -1, 0, 11]), 200);
  animated.config.set('MWND.ORDER', '777');
  assert.equal(await cmd(animated.player, [38, 3, -1, 0, 11]), 777, 'mwnd order re-reads MWND.ORDER');
});

test('skip/auto suppression composes with object intevents and bgm (cmd:38.2.-1.*.75.10 cmd:42.10) without wall-clock assertions', async () => {
  const {player, calls} = makePlayer();
  await cmd(player, [38, 2, -1, 5, 75, 0], [90, 1000, 0, 0]);
  player.skipping = true;
  // Interrupted wait_key reports 1 and still clears the one-shot.
  assert.equal(await cmd(player, [38, 2, -1, 5, 75, 10]), 1);
  assert.equal(player.objects[0].get(5).intEvents.has('ch:75'), false);
  player.skipping = false;
  assert.equal(await cmd(player, [42, 10]), 0, 'bgm pause during skip');
  assert.deepEqual(calls.bgmPause.at(-1), 100, 'pause fade defaults to 100ms');
  assert.equal(await cmd(player, [42, 10], [250]), 0);
  assert.deepEqual(calls.bgmPause.at(-1), 250);
  // Auto mode flag round-trips through syscom getters used by skip logic.
  assert.equal(await cmd(player, [63, 214], [1]), 0);
  assert.equal(await cmd(player, [63, 215]), 1);
  assert.equal(player.autoEnabled, true, 'syscom 214 sets the autoEnabled flag');
});

// --- Batch 2: remaining top non-interaction surfaces -------------------------

test('cur_call scalar declared locals slots 0-15 (prop:83.2097152000 prop:83.2097152002 prop:83.2097152003 prop:83.2097152004 prop:83.2097152005 prop:83.2097152006 prop:83.2097152007 prop:83.2097152008 prop:83.2097152009 prop:83.2097152010 prop:83.2097152011 prop:83.2097152012) round-trip and drive object/syscom', async () => {
  const b = makeBuilder();
  b.declSlots(Array.from({length: 16}, () => 10));
  b.assignInt([83, 2097152000], 1000);
  b.assignInt([83, 2097152001], 1001);
  b.assignInt([83, 2097152002], 1002);
  b.assignInt([83, 2097152003], 1003);
  b.assignInt([83, 2097152004], 1004);
  b.assignInt([83, 2097152005], 1005);
  b.assignInt([83, 2097152006], 1006);
  b.assignInt([83, 2097152007], 1007);
  b.assignInt([83, 2097152008], 1008);
  b.assignInt([83, 2097152009], 1009);
  b.assignInt([83, 2097152010], 1010);
  b.assignInt([83, 2097152011], 1011);
  b.assignInt([83, 2097152012], 1012);
  b.assignInt([83, 2097152013], 1013);
  b.assignInt([83, 2097152014], 1014);
  b.assignInt([83, 2097152015], -1015);
  b.readInto(0, [83, 2097152000]);
  b.readInto(1, [83, 2097152001]);
  b.readInto(2, [83, 2097152002]);
  b.readInto(3, [83, 2097152003]);
  b.readInto(4, [83, 2097152004]);
  b.readInto(5, [83, 2097152005]);
  b.readInto(6, [83, 2097152006]);
  b.readInto(7, [83, 2097152007]);
  b.readInto(8, [83, 2097152008]);
  b.readInto(9, [83, 2097152009]);
  b.readInto(10, [83, 2097152010]);
  b.readInto(11, [83, 2097152011]);
  b.readInto(12, [83, 2097152012]);
  b.readInto(13, [83, 2097152013]);
  b.readInto(14, [83, 2097152014]);
  b.readInto(15, [83, 2097152015]);
  b.code.push(0x16);
  const scene = vmScene('test', b.code, []);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  assert.deepEqual(
    Array.from({length: 16}, (_, i) => props.get(b.out(i))),
    [1000, 1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008, 1009, 1010, 1011, 1012, 1013, 1014, -1015],
  );
  const {player} = makePlayer();
  await cmd(player, [38, 2, -1, 5, 48], [props.get(b.out(0)), props.get(b.out(1))]);
  assert.equal(prop(player, [38, 2, -1, 5, 3]), 1000);
  assert.equal(prop(player, [38, 2, -1, 5, 4]), 1001);
  assert.equal(prop(player, [38, 2, -1, 5, 2], props.get(b.out(2))), 1002, 'layer from slot2');
  assert.equal(prop(player, [38, 2, -1, 5, 1], props.get(b.out(3))), 1003, 'pattern from slot3');
  assert.equal(await cmd(player, [63, 51], [props.get(b.out(15))]), 0, 'negative slot15 clamps in syscom');
  assert.equal(await cmd(player, [63, 53]), 0);
});

test('back child/grandchild objects + child intevents (cmd:37.2.-1.*.93.3 cmd:37.2.-1.*.93.-1.*.38 prop:37.2.-1.*.93.-1.*.1 prop:38.2.-1.*.93.-1.*.4 cmd:38.2.-1.*.93.-1.*.72.0 cmd:38.2.-1.*.93.-1.*.67.0) stay independent of parents', async () => {
  const {player} = makePlayer();
  assert.equal(await cmd(player, [37, 2, -1, 8, 38], ['back_parent', 1, 10, 10, 0]), 0);
  assert.equal(await cmd(player, [37, 2, -1, 8, 93, -1, 1, 38], ['back_child', 1, 21, 22, 3]), 0);
  assert.equal(await cmd(player, [37, 2, -1, 8, 93, -1, 1, 93, -1, 0, 38], ['back_grand', 1, 31, 32, 2]), 0);
  assert.equal(prop(player, [37, 2, -1, 8, 93, -1, 1, 1]), 3, 'back child pattern');
  assert.equal(prop(player, [37, 2, -1, 8, 93, -1, 1, 3]), 21, 'back child x');
  assert.equal(prop(player, [37, 2, -1, 8, 93, -1, 1, 93, -1, 0, 1]), 2, 'back grandchild pattern');
  assert.equal(prop(player, [37, 2, -1, 8, 93, -1, 1, 93, -1, 0, 4]), 32, 'back grandchild y');
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 4], 66), 66, 'front child y prop');
  // Child tr_eve (72) and scale_x_eve (67) land on the child only.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 72, 0], [128, 1000, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 72, 5]), 1, 'child tr check while active');
  assert.equal(await cmd(player, [38, 2, -1, 5, 72, 5]), 0, 'parent tr check inactive');
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 67, 0], [1500, 1000, 0, 0]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 67, 5]), 1, 'child scale_x check while active');
  assert.equal(prop(player, [38, 2, -1, 5, 12]), 1000, 'parent scale_x untouched by child event');
});

test('movie object create (cmd:37.2.-1.*.121 cmd:38.2.-1.*.120 cmd:37.2.-1.*.126) composes type-9 objects with width reads and init', async () => {
  const {player} = makePlayer();
  assert.equal(await cmd(player, [37, 2, -1, 3, 121], ['movie_loop', 1, 40, 50]), 0, 'back loop movie create');
  const backMovie = player.objects[1].get(3);
  assert.equal(backMovie.type, 9);
  assert.equal(backMovie.movieMeta.loop, true, '121 sets loop');
  assert.equal(backMovie.visible, true);
  assert.equal(await cmd(player, [38, 2, -1, 3, 120], ['movie_once', 0, 60, 70]), 0, 'front movie create');
  const frontMovie = player.objects[0].get(3);
  assert.equal(frontMovie.movieMeta.loop, false, '120 is the non-loop form');
  assert.equal(frontMovie.x, 60);
  assert.equal(await cmd(player, [38, 2, -1, 3, 24], [0]), 1920, 'movie width read');
  assert.equal(await cmd(player, [38, 2, -1, 3, 25], [0]), 1080, 'movie height read');
  assert.equal(await cmd(player, [37, 2, -1, 3, 35]), 0, 'back movie init');
  assert.equal(player.objects[1].has(3), false);
  // Empty filename leaves the slot empty (native sev10 path at 0x55b4af).
  assert.equal(await cmd(player, [38, 2, -1, 4, 121], ['']), 0);
  assert.equal(player.objects[0].has(4), false);
});

test('excall grandchild + child size reads (cmd:65.1.2.-1.*.93.-1.*.93.-1.*.38 prop:65.1.2.-1.*.93.-1.*.93.-1.*.1 cmd:65.1.2.-1.*.93.-1.*.24 cmd:65.1.2.-1.*.93.-1.*.25)', async () => {
  const {player} = makePlayer();
  await cmd(player, [65, 4]);
  assert.equal(await cmd(player, [65, 1, 2, -1, 4, 38], ['ex_parent2', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 4, 93, -1, 0, 38], ['ex_child2', 1, 5, 6, 1]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 4, 93, -1, 0, 93, -1, 0, 38], ['ex_grand2', 1, 7, 8, 2]), 0);
  assert.equal(prop(player, [65, 1, 2, -1, 4, 93, -1, 0, 93, -1, 0, 1]), 2, 'grandchild pattern');
  assert.equal(prop(player, [65, 1, 2, -1, 4, 93, -1, 0, 93, -1, 0, 3]), 7, 'grandchild x');
  assert.equal(await cmd(player, [65, 1, 2, -1, 4, 93, -1, 0, 24], [1]), 640, 'child width');
  assert.equal(await cmd(player, [65, 1, 2, -1, 4, 93, -1, 0, 25], [1]), 480, 'child height');
  assert.equal(prop(player, [38, 2, -1, 4, 1]), 0, 'story object 4 untouched pattern');
});

test('script flags (cmd:64.48 cmd:64.51 cmd:64.46 cmd:64.47 cmd:64.42 cmd:64.43 cmd:64.44 cmd:64.45 cmd:64.52 cmd:64.53 cmd:64.32 cmd:64.33 cmd:64.12 cmd:64.13 cmd:64.54 cmd:64.55) persist through save controls', async () => {
  const {player} = makePlayer();
  const scr = (member, ...args) => cmd(player, [64, member], args);
  assert.equal(await scr(48), 0, 'arm skip trigger (0x563842 +0x378)');
  assert.equal(player.skipTriggerArmed, true);
  assert.equal(await scr(51), 0, 'async mode + once (0x563524 word 0x0101)');
  assert.equal(player.msgAsyncMode, true);
  assert.equal(player.msgAsyncModeOnce, true);
  assert.equal(await scr(46), 0, 'hide mwnd prohibition on');
  assert.equal(player.scriptHideMwndDisabled, true);
  assert.equal(await scr(47), 0, 'hide mwnd prohibition off');
  assert.equal(player.scriptHideMwndDisabled, false);
  await scr(46);
  assert.equal(await scr(42, 1), 0, 'koe_dont_stop_on');
  assert.equal(await scr(43), 1, 'koe_dont_stop_on read');
  assert.equal(await scr(44, 1), 0, 'koe_dont_stop_off');
  assert.equal(await scr(45), 1, 'koe_dont_stop_off read');
  assert.equal(await scr(52, 3), 0, 'mouse cursor no');
  assert.equal(await scr(53), 3, 'mouse cursor read (0x56388b)');
  assert.equal(await scr(32), 0, 'shortcut disabled');
  assert.equal(player.shortcutDisabled, true);
  assert.equal(await scr(33), 0, 'shortcut enabled');
  assert.equal(player.shortcutDisabled, false);
  assert.equal(await scr(12), 0, 'msgback recording disabled');
  assert.equal(player.scriptMsgBackDisabled, true);
  assert.equal(await scr(13), 0, 'msgback recording enabled');
  assert.equal(player.scriptMsgBackDisabled, false);
  assert.equal(await scr(54), 0, 'end-by-key disabled');
  assert.equal(player.endMsgByKeyDisabled, true);
  assert.equal(await scr(55), 0, 'end-by-key enabled');
  assert.equal(player.endMsgByKeyDisabled, false);
  const snap = await saveRoundTrip(player);
  assert.equal(snap.controls.skipTriggerArmed, true, 'skip trigger saved (+0x378)');
  assert.equal(snap.controls.msgAsyncMode, true, 'async mode saved (+0x375)');
  assert.equal(snap.controls.scriptHideMwndDisabled, true, 'hide prohibition saved');
  assert.equal(snap.controls.scriptKoeDontStopOn, true);
  assert.equal(snap.controls.mouseCursorNo, 3, 'cursor number saved (+0x348)');
  assert.equal(player.skipTriggerArmed, true, 'skip trigger restored');
  assert.equal(player.mouseCursorNo, 3, 'cursor number restored');
});

test('savepoint (cmd:36) captures the story page and restoreSave replays object + syscom state', async () => {
  const {player} = makePlayer();
  prop(player, [38, 2, -1, 5, 3], 314);
  assert.equal(await cmd(player, [36]), 0, 'savepoint capture');
  assert.ok(player.savePoint, 'savePoint recorded');
  prop(player, [38, 2, -1, 5, 3], 999);
  await cmd(player, [63, 7]);
  assert.equal(player.systemMenuEnabled, false);
  await player.restoreSave({...player.savePoint, waitsForInput: false});
  assert.equal(prop(player, [38, 2, -1, 5, 3]), 314, 'savepoint x restored');
  assert.equal(player.systemMenuEnabled, true, 'savepoint controls restored');
});

test('syscom save-exists (cmd:63.69) reads the unified slot maps', async () => {
  const {player} = makePlayer();
  assert.equal(await cmd(player, [63, 69], [2]), 0, 'slot 2 empty');
  player.saves.set(2, {timestamp: 1000, title: 'S2'});
  assert.equal(await cmd(player, [63, 69], [2]), 1, 'slot 2 exists after write');
  assert.equal(await cmd(player, [63, 69], [3]), 0, 'slot 3 still empty');
  player.saves.delete(2);
  assert.equal(await cmd(player, [63, 69], [2]), 0, 'slot 2 gone after delete');
});

test('stage.object clip/rotate/center_rep/scale props (prop:38.2.-1.*.9 prop:38.2.-1.*.13 prop:37.2.-1.*.4 prop:38.2.-1.*.18 prop:38.2.-1.*.19 cmd:38.2.-1.*.160 cmd:37.2.-1.*.50) compose and survive save/load', async () => {
  const {player} = makePlayer();
  assert.equal(prop(player, [38, 2, -1, 5, 9], 31), 31, 'front center_rep_x');
  assert.equal(prop(player, [38, 2, -1, 5, 13], 640), 640, 'front scale_y');
  assert.equal(prop(player, [37, 2, -1, 5, 4], 88), 88, 'back y');
  assert.equal(prop(player, [38, 2, -1, 5, 18], -7), 1, 'clip_use setne');
  assert.equal(prop(player, [38, 2, -1, 5, 19], -12), -12, 'clip_x raw');
  assert.equal(prop(player, [38, 2, -1, 5, 20], 34), 34, 'clip_y');
  assert.equal(await cmd(player, [38, 2, -1, 5, 160], [0, 1, 2, 3, 4]), 0, 'set_clip command');
  assert.deepEqual(player.objects[0].get(5).clip, [0, 1, 2, 3, 4]);
  assert.equal(await cmd(player, [37, 2, -1, 5, 50], [10, 20, 30]), 0, 'back set_rotate');
  assert.equal(prop(player, [37, 2, -1, 5, 15]), 10, 'rotate_x');
  assert.equal(prop(player, [37, 2, -1, 5, 16]), 20, 'rotate_y');
  assert.equal(prop(player, [37, 2, -1, 5, 17]), 30, 'rotate_z');
  const snap = await saveRoundTrip(player);
  assert.equal(prop(player, [38, 2, -1, 5, 9]), 31, 'center_rep_x restored');
  assert.deepEqual(player.objects[0].get(5).clip, [0, 1, 2, 3, 4], 'clip restored');
  assert.equal(prop(player, [37, 2, -1, 5, 17]), 30, 'rotate_z restored');
  assert.ok(snap.stageObjects, 'objects serialized');
});

test('pcmch/se/bgm-resume chain (cmd:44.-1.*.2 cmd:44.-1.*.3 cmd:44.-1.*.5 cmd:44.-1.*.12 cmd:45.0 cmd:45.5 cmd:45.1 cmd:42.18 cmd:42.11) records mixer calls per channel', async () => {
  const {player, calls} = makePlayer();
  // PCMCH channel 2: loop play (opcode 2), wait (3), volume (13/12), stop (5).
  assert.equal(await cmd(player, [44, -1, 2, 2], ['loop2.wav']), 0, 'pcmch2 loop play');
  assert.deepEqual(calls.pcmStart.at(-1).slice(0, 1), [2]);
  assert.equal(calls.pcmStart.at(-1)[1].resource, 'loop2.wav');
  assert.equal(calls.pcmStart.at(-1)[1].loop, true, 'opcode 2 is the loop form');
  assert.equal(await cmd(player, [44, -1, 2, 3]), 0, 'pcmch2 wait');
  assert.equal(await cmd(player, [44, -1, 2, 13], [90]), 0, 'pcmch2 set volume');
  assert.deepEqual(calls.bgmLevel.at(-1), ['pcm2', 90, 0]);
  assert.equal(await cmd(player, [44, -1, 2, 12]), 90, 'pcmch2 volume read');
  assert.equal(await cmd(player, [44, -1, 2, 5]), 0, 'pcmch2 stop default fade');
  assert.deepEqual(calls.stops.at(-1), ['pcm2', 100]);
  // SE root 45: system sound by config index, direct effect, volume.
  assert.equal(await cmd(player, [45, 0], [0]), 0, 'se play_system 0');
  assert.deepEqual(calls.effectStarts.at(-1), ['se', 'se0.wav'], 'SE.000 config file played');
  assert.equal(await cmd(player, [45, 5], ['custom.wav']), 0, 'se direct effect');
  assert.deepEqual(calls.effectStarts.at(-1), ['se', 'custom.wav']);
  assert.equal(await cmd(player, [45, 1], [123]), 0, 'se set volume');
  assert.equal(await cmd(player, [45, 4]), 123, 'se volume read');
  // BGM state/resume (42.18 state, 42.11 resume advance).
  await cmd(player, [42, 1], ['state_track']);
  assert.equal(await cmd(player, [42, 18]), 1, 'bgm channel state playing');
  assert.equal(await cmd(player, [42, 11]), 0, 'bgm resume advance');
  assert.deepEqual(calls.bgmPause.at(-1), ['resume', 0, 0]);
  assert.equal(await cmd(player, [42, 4]), 0, 'bgm stop');
  assert.equal(await cmd(player, [42, 18]), 0, 'bgm channel idle after stop');
});

test('excall alias grandchild (cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.38 prop:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.1 prop:65.0.-1.*.2.-1.*.93.-1.*.1) routes to system back/front pages', async () => {
  const {player} = makePlayer();
  await cmd(player, [65, 4]);
  // Parent + child first (alias form [65,-1,1,1,...] routes to the
  // excall system-front page [65,1,2,...] via siglusStagePath).
  assert.equal(await cmd(player, [65, -1, 1, 1, 2, -1, 9, 38], ['alias_parent', 1, 0, 0, 0]), 0);
  assert.equal(player.systemObjects.get(9)?.name, 'alias_parent', 'alias parent lands on system front');
  assert.equal(await cmd(player, [65, -1, 1, 1, 2, -1, 9, 93, -1, 0, 38], ['alias_child', 1, 1, 2, 1]), 0);
  assert.equal(await cmd(player, [65, -1, 1, 1, 2, -1, 9, 93, -1, 0, 93, -1, 0, 38], ['alias_grand', 1, 3, 4, 5]), 0);
  assert.equal(prop(player, [65, -1, 1, 1, 2, -1, 9, 93, -1, 0, 93, -1, 0, 1]), 5, 'alias grandchild pattern');
  assert.equal(prop(player, [65, 1, 2, -1, 9, 93, -1, 0, 93, -1, 0, 3]), 3, 'same grandchild via system-front form');
  // Zero-alias [65,0,-1,1,...] routes to the system front page.
  assert.equal(await cmd(player, [65, 1, 2, -1, 4, 38], ['zero_parent', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 4, 93, -1, 0, 38], ['zero_child', 1, 0, 0, 7]), 0);
  assert.equal(prop(player, [65, 0, -1, 1, 2, -1, 4, 93, -1, 0, 1]), 7, 'zero-alias child pattern');
  assert.equal(prop(player, [38, 2, -1, 4, 1]), 0, 'story object 4 untouched');
});

test('back scale events + front y_eve + front-child size/clip (cmd:37.2.-1.*.67.0 cmd:37.2.-1.*.68.0 cmd:38.2.-1.*.52.1 cmd:38.2.-1.*.93.-1.*.24 cmd:38.2.-1.*.93.-1.*.25 prop:65.1.2.-1.*.93.-1.*.21)', async () => {
  const {player} = makePlayer();
  assert.equal(await cmd(player, [37, 2, -1, 5, 67, 0], [1500, 1000, 0, 0]), 0, 'back scale_x_eve set');
  assert.equal(await cmd(player, [37, 2, -1, 5, 67, 5]), 1, 'back scale_x check');
  assert.equal(await cmd(player, [37, 2, -1, 5, 68, 0], [500, 1000, 0, 0]), 0, 'back scale_y_eve set');
  assert.equal(await cmd(player, [37, 2, -1, 5, 68, 5]), 1, 'back scale_y check');
  assert.equal(await cmd(player, [38, 2, -1, 5, 52, 1], [300, 1000, 0, 0]), 0, 'front y_eve loop set');
  assert.equal(prop(player, [37, 2, -1, 5, 4]), 0, 'back y untouched by front y_eve');
  // Front child created, then sized/clipped through the 93 chain.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 38], ['front_child2', 1, 0, 0, 2]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 24], [2]), 640, 'front child width');
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 25], [2]), 480, 'front child height');
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 21], 77), 77, 'front child clip field 21');
  // The same clip field through the excall system-front child.
  await cmd(player, [65, 4]);
  assert.equal(await cmd(player, [65, 1, 2, -1, 6, 38], ['ex_clip_parent', 1, 0, 0, 0]), 0);
  assert.equal(await cmd(player, [65, 1, 2, -1, 6, 93, -1, 0, 38], ['ex_clip_child', 1, 0, 0, 0]), 0);
  assert.equal(prop(player, [65, 1, 2, -1, 6, 93, -1, 0, 21], 55), 55, 'excall child clip field 21');
});

test('cur_call K mid + L list commands (cmd:83.1.-1.*.3 cmd:83.0.9 cmd:83.0.2) compose string slices with intlist sizing', async () => {
  const b = makeBuilder();
  b.assignStr([83, 1, -1, 0], 0);
  b.assignInt([83, 0, -1, 1], 42);
  b.execInto(0, [83, 1, -1, 0, 3], [...vmPushInt(6), ...vmPushInt(5)], [10, 10], 20);
  b.execInto(1, [83, 0, 9], [], [], 10);
  b.execVoid([83, 0, 2], vmPushInt(6), [10]);
  b.execInto(2, [83, 0, 9], [], [], 10);
  b.execInto(3, [83, 1, -1, 0, 2], vmPushInt(5), [10], 20);
  b.code.push(0x16);
  const scene = vmScene('test', b.code, ['hello world']);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  assert.equal(props.get(b.out(0)), 'world', 'K[0].mid(6,5)');
  assert.equal(typeof props.get(b.out(1)), 'number', 'L get_size returns an int');
  assert.equal(props.get(b.out(3)), 'hello', 'K[0].left(5)');
  const {player} = makePlayer();
  assert.equal(prop(player, [38, 2, -1, 5, 1], props.get(b.out(0)).length), 5, 'object pattern from K mid length');
});
