import assert from 'node:assert/strict';
import test from 'node:test';
import {
  siglusCaptureSave,
  siglusPersistOptions,
  siglusRestoreSave,
} from '../dist/engines/siglus/save-restore.js';
import {siglusSyscomCommand} from '../dist/engines/siglus/syscom-commands.js';
import {systemOptions} from '../dist/engines/siglus/syscom-state.js';

// Unit + interaction coverage for the 32 previously untested root-63 (syscom)
// command entries against Anemoi SiglusEngine.exe 1.1.141.3 jump table
// 0x56db3c (dispatcher 0x569f60):
//   63.133/63.134 0x56a1b5/0x56a1c6 -> script touch gate [0xae1a84]+0x37c
//   63.82/63.91/63.92/63.93 0x56cd1f/0x56ce39/0x56ce4f/0x56ce65 (filter RGB/A)
//   63.110/63.112/63.113/63.114/63.115/63.116/63.117/63.109/63.122/63.123/
//   63.124/63.125/63.126/63.127 0x56d0c2..0x56d2d1 (CONFIG system options)
//   63.243/63.250 0x56d310/0x56d2eb (DirectSound PLAY_SILENT_SOUND +0xe)
//   63.221/63.222 0x56a3c5/0x56a3dc (user message hidden [0xae19e0]+2)
//   63.207 0x56a287 (auto-skip flag [0xae19e0]+1)
//   63.158 0x56ca97 (voice speed switch 1 [0xae1a24]+0x155)
//   63.329 0x56a6eb (history open flag [0xae1a90]+0x168)
//   63.167/63.138/63.140/63.142/63.334 0x56c1be/0x56c08a/0x56c16a/0x56c186/
//   0x56c1da (host settings modal boundaries; [0xae1aa0] vtable +0x10).
const cmd = (state, member, ...args) =>
  siglusSyscomCommand(state, member, {path: [63, member], args, named: []});

function installLocalStorage(t) {
  const values = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => (values.has(key) ? values.get(key) : null),
      setItem: (key, value) => values.set(key, String(value)),
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  return values;
}

function makeState(configEntries = [], extra = {}) {
  let persistCalls = 0;
  const filterCalls = [];
  const fontCalls = [];
  const displayCalls = [];
  const jointCalls = {
    joypad: [],
    screen: [],
    autoMode: [],
    font: [],
    moviePlayer: [],
  };
  const state = {
    game: {
      config: new Map(configEntries),
      pack: {sceneNames: ['main'], commandNames: []},
      appendDir: 'gdir',
      appendName: 'gname',
      saveKey: 'syscom-untested',
      files: new Map(),
    },
    root: {dataset: {}},
    controller: new AbortController(),
    audio: {
      calls: [],
      level: () => 255,
      setLevel: (...args) => state.audio.calls.push(['setLevel', ...args]),
      enabled: () => true,
      setEnabled: (...args) => state.audio.calls.push(['setEnabled', ...args]),
      voiceStart: (...args) => state.audio.calls.push(['voiceStart', ...args]),
      effectStart: (...args) => state.audio.calls.push(['effectStart', ...args]),
      setVoiceDuck: (...args) => state.audio.calls.push(['setVoiceDuck', ...args]),
      volume: () => 1,
      bgmCheckpoint: () => undefined,
      pcmCheckpoint: () => [],
      channelLevel: () => 255,
      resetPlayback() {},
      restoreBgm: async () => {},
      restorePcm: async () => {},
      setChannelLevel: () => {},
      setScriptBgmFade: () => {},
    },
    display: {
      stage: {
        focusCount: 0,
        style: {},
        focus() {
          this.focusCount++;
        },
      },
      fontChoices: [{name: 'Foo'}, {name: 'Bar'}],
      sceneCovered: false,
      filterCalls,
      fontCalls,
      displayCalls,
      setMessageFilter(color) {
        filterCalls.push([...color]);
      },
      setMessageFont(name, bold, shadow) {
        fontCalls.push([name, bold, shadow]);
      },
      setMessageDisplayed(shown) {
        displayCalls.push(shown);
      },
      setScenePaused() {},
      syncObjectButtonGroups() {},
      clearEdits() {},
      clearPreloadedMovie() {},
      clearMessageFilterFiles() {},
      clearMessageFrameFiles() {},
      setMessageFilterFile: async () => {},
      setMessageFrameFile: async () => {},
      offsetMessageButton() {},
      restoreObjectMasks: async () => {},
      setObjectMaskEvent() {},
      finishWipe() {},
      endEffect() {},
      setBackground: async () => {},
      show: async () => {},
      loadStageEffects: async () => {},
      loadMessage: async () => {},
      showMessageFaces: async () => {},
      closeMessage() {},
      restoreMessageTextColors() {},
      repPosition() {},
      setMessageSlide() {},
      saveMessage: () => ({
        index: 0,
        text: [{text: 'hello'}],
        textColors: [],
        position: [0, 0],
        slideTime: 0,
      }),
      saveGans: () => [],
      saveMovieEffects: () => [],
      saveRectangleEffects: () => [],
      saveObjectMasks: () => [],
    },
    configuration: {
      joypad: async (current, apply) => {
        jointCalls.joypad.push(current);
        apply(current);
      },
      screen: async (current, defaults, apply) => {
        jointCalls.screen.push([current, defaults]);
        apply(current);
      },
      autoMode: async (current, defaults, limits, apply) => {
        jointCalls.autoMode.push([current, defaults, limits]);
        apply(current);
      },
      font: async (current, defaults, choices, apply) => {
        jointCalls.font.push([current, defaults, choices]);
        apply(current);
      },
      moviePlayer: async (current) => {
        jointCalls.moviePlayer.push(current);
        return current;
      },
      shareCapture: async () => {},
    },
    jointCalls,
    vm: {
      checkpoint: () => ({
        frames: [{scene: 'main', line: 1, pc: 0}],
        globals: [],
        ints: [],
        system: [],
      }),
      callScene: async () => {},
      assign() {},
      readIntList: () => [],
      writeIntList() {},
      returnFromHostScene() {},
      returnToMenu() {},
    },
    joypad: {settings: {swapAB: false, swapXY: false}, active: false},
    windowDisplay: {
      isExpanded: false,
      fullscreenLayout: 'fit',
      presentCalls: 0,
      setPresentation() {
        this.presentCalls++;
      },
      setFullscreen(value) {
        this.isExpanded = value;
      },
    },
    playback: {
      messageSpeed: 20,
      autoCharacterWait: 70,
      autoMinimumWait: 300,
      voiceDuckLevel: 192,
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
      fullscreenLayout: 'fit',
      scaleX: 1,
      scaleY: 1,
      offsetX: 0,
      offsetY: 0,
      syncScale: true,
    },
    defaultScreenSettings: {
      fullscreen: true,
      windowScale: 1,
      fullscreenLayout: 'fit',
      scaleX: 1,
      scaleY: 1,
      offsetX: 0,
      offsetY: 0,
      syncScale: true,
    },
    messageFont: {name: 'Custom', bold: false, shadow: 1, showProportional: false},
    defaultMessageFont: {name: 'DefaultFont', bold: true, shadow: 2, showProportional: false},
    moviePlayer: 'wmp',
    filterColor: [10, 20, 30, 40],
    filterDefaults: [0, 0, 0, 255],
    backlog: [],
    historyPoints: new WeakMap(),
    historyOpen: false,
    saves: new Map(),
    quickSaves: new Map(),
    endSaves: new Map(),
    innerSaves: new Map(),
    selectionSaves: [],
    stagedSelectionSave: undefined,
    systemCallActive: false,
    pendingLoadSound: false,
    pendingLoadWipe: false,
    pages: 0,
    readSkipEnabled: false,
    autoSkipEnabled: false,
    autoEnabled: false,
    userMessageHidden: false,
    messageHidden: false,
    waitingForPage: true,
    waits: [],
    wait: (value) => state.waits.push(value),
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
    localExtraModes: undefined,
    objectDispFlags: undefined,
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
    scriptFlag10: false,
    skipTriggerArmed: false,
    skipTriggerFired: false,
    msgAsyncMode: false,
    msgAsyncModeOnce: false,
    scriptAutoMode: false,
    scriptAutoModeMojiWait: -1,
    scriptAutoModeMinWait: -1,
    scriptFlag96: false,
    scriptBgmFade: false,
    scriptFlag68: false,
    scriptFlag69: false,
    scriptFlag70: false,
    scriptMouseCursorHideOnoff: -1,
    scriptMouseCursorHideTime: -1,
    scriptMessageAnimationsDisabled: false,
    skipUnreadOverride: undefined,
    skipAllowed: true,
    mouseMoveByKeyDisabled: false,
    scriptFont: undefined,
    joypadModeOverride: -1,
    scriptMouseCursorForceHidden: false,
    cgTableDisabled: false,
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
    messageButtonOffsets: new Map(),
    mwndWindowOverrides: new Map(),
    sceneCounters: new Map(),
    worldByPage: undefined,
    worldsByPage: new Map(),
    btnSelItemsByPage: new Map(),
    messageFaces: new Map(),
    messageObjects: new Map(),
    messageOpenAnimations: new Map(),
    messageCloseAnimations: new Map(),
    stageProperties: new Map(),
    playTimeBase: 0n,
    stageEffects: new Map(),
    maskEvents: new Map(),
    excallFlags: new Map(),
    excallFlagSize: undefined,
    namaeValues: new Map(),
    namaeIds: new Map(),
    objects: [new Map(), new Map()],
    noSaveObjectIds: new Set(),
    currentCast: [],
    currentCastCostumes: [],
    historyNext: false,
    msgbackCurrentPoint: undefined,
    pageVoices: [],
    pageReadFlags: [],
    readFlags: new Map(),
    replayHistory: [],
    savePoint: undefined,
    saveTitle: '',
    messagePointerAction: undefined,
    messagePointerChanged: false,
    speed: -1,
    userMessageHidden: false,
    releaseSystemObjects: async () => {},
    cast: async () => {},
    renderObjects: async () => {},
    renderMessageObjects: async () => {},
    waitAtPage: async () => {},
    tracePage() {},
    applyScreenEffects() {},
    spriteCostume: async () => '',
    restoreCastCostumes: async () => {},
    playSystemSound: async () => {},
    choose() {},
    deserializeDrawObject: async (saved) => ({...saved}),
    startPcmEventSequence() {},
    startPcmEventRandom() {},
    persistOptions() {
      persistCalls++;
    },
    get persistCalls() {
      return persistCalls;
    },
    playSystemSoundCalls: [],
    writeSlot: async (slots, index, save) => slots.set(index, save),
    updateSlots: async (changes) => {
      for (const [slots, index, save] of changes) {
        if (save) slots.set(index, save);
        else slots.delete(index);
      }
    },
    loadSave: () => {},
    ...extra,
  };
  return state;
}

test('syscom 133/134 touch gate polarity at 0x56a1b5/0x56a1c6', async () => {
  const state = makeState();
  // 133 sets [0xae1a84]+0x37c = 0 (enable); 134 = 1 (disable).
  assert.equal(await cmd(state, 133, 0), 0);
  assert.equal(state.mwndBtnTouchEnabled, true, '133 enables touch (byte +0x37c = 0)');
  assert.equal(await cmd(state, 134, 1), 0);
  assert.equal(state.mwndBtnTouchEnabled, false, '134 disables touch (byte +0x37c = 1)');
  await cmd(state, 133, 99);
  assert.equal(state.mwndBtnTouchEnabled, true, '133 writes constant 0, ignores arg');
  await cmd(state, 134, 0);
  assert.equal(state.mwndBtnTouchEnabled, false, '134 writes constant 1, ignores arg');
});

test('syscom 82/91/92/93 filter RGB/A set clamp and getters at 0x56cd1f..0x56ce65', async () => {
  const state = makeState();
  state.filterColor = [10, 20, 30, 40];
  assert.equal(await cmd(state, 91), 20, '91 reads green byte +0x116 (0x56ce39)');
  assert.equal(await cmd(state, 92), 30, '92 reads blue byte +0x115 (0x56ce4f)');
  assert.equal(await cmd(state, 93), 40, '93 reads alpha byte +0x118 (0x56ce65)');
  assert.equal(await cmd(state, 82, 300), 0);
  assert.equal(state.filterColor[0], 255, '82 clamps red to 255 via leaf 0x54ef90');
  assert.deepEqual(state.display.filterCalls.at(-1), [255, 20, 30, 40]);
  await cmd(state, 82, -9);
  assert.equal(state.filterColor[0], 0, '82 clamps negative to 0');
  await cmd(state, 82, 42.9);
  assert.equal(state.filterColor[0], 42, '82 truncates the int32 argument before clamping');
  await cmd(state, 85, 123);
  assert.equal(await cmd(state, 91), 123, '91 tracks the green channel set by 85 (+0x116)');
  await cmd(state, 86, 234);
  assert.equal(await cmd(state, 92), 234, '92 tracks the blue channel set by 86 (+0x115)');
  await cmd(state, 87, 17);
  assert.equal(await cmd(state, 93), 17, '93 tracks the alpha channel set by 87 (+0x118)');
});

test('syscom system options 109/110/112/113/114/115/116/117/122/123/124/125/126/127', async () => {
  const state = makeState([
    ['CONFIG.SLEEP.ONOFF', '1'],
    ['CONFIG.NO_WIPE_ANIME.ONOFF', '2'],
    ['CONFIG.NO_MWND_ANIME.ONOFF', '1'],
    ['CONFIG.SKIP_WIPE_ANIME.ONOFF', '-1'],
    ['CONFIG.KOE_DONT_STOP.ONOFF', '1'],
    ['CONFIG.SKIP_UNREAD_MESSAGE.ONOFF', '01'],
  ]);
  // 109 init/reset copies cfg+0x14565 at 0x56d1c9 -> byte +0x197.
  await cmd(state, 8, 0);
  assert.equal(await cmd(state, 81), 0);
  assert.equal(await cmd(state, 109), 0);
  assert.equal(await cmd(state, 81), 1, '109 restores CONFIG.NO_MWND_ANIME.ONOFF');

  assert.equal(await cmd(state, 112), 1, '112 get SLEEP (+0x194, 0x56d0f7)');
  await cmd(state, 110, 0);
  assert.equal(await cmd(state, 112), 0, '110 set SLEEP setne 0 (0x56d0c2)');
  await cmd(state, 110, 7);
  assert.equal(await cmd(state, 112), 1, '110 setne stores 1 for nonzero');

  assert.equal(await cmd(state, 115), 1, '115 get NO_WIPE (+0x195, 0x56d146)');
  await cmd(state, 113, 0);
  assert.equal(await cmd(state, 115), 0, '113 set NO_WIPE 0 (0x56d111)');
  await cmd(state, 114);
  assert.equal(await cmd(state, 115), 1, '114 reset copies cfg+0x1452d (0x56d12b)');
  await cmd(state, 113, 2);
  assert.equal(await cmd(state, 115), 1);

  await cmd(state, 116, 0);
  assert.equal(await cmd(state, 118), 0, '116 set SKIP_WIPE 0 (0x56d160)');
  await cmd(state, 116, 5);
  assert.equal(await cmd(state, 118), 1);
  await cmd(state, 117);
  assert.equal(await cmd(state, 118), 1, '117 reset copies cfg+0x14549 (0x56d17a)');

  assert.equal(await cmd(state, 124), 1, '124 get KOE_DONT_STOP (+0x199, 0x56d282)');
  await cmd(state, 122, 0);
  assert.equal(await cmd(state, 124), 0, '122 set KOE_DONT_STOP 0 (0x56d24d)');
  await cmd(state, 122, 3);
  assert.equal(await cmd(state, 124), 1);
  await cmd(state, 123);
  assert.equal(await cmd(state, 124), 1, '123 reset copies cfg+0x1459d (0x56d267)');

  assert.equal(await cmd(state, 127), 1, '127 get SKIP_UNREAD (+0x19a, 0x56d2d1)');
  await cmd(state, 125, 0);
  assert.equal(await cmd(state, 127), 0, '125 set SKIP_UNREAD 0 (0x56d29c)');
  await cmd(state, 125, -1);
  assert.equal(await cmd(state, 127), 1);
  await cmd(state, 126);
  assert.equal(await cmd(state, 127), 1, '126 reset copies cfg+0x145b9 (0x56d2b6)');

  const bare = makeState();
  assert.equal(await cmd(bare, 112), 0, 'absent SLEEP cfg byte preset 0');
  assert.equal(await cmd(bare, 115), 0, 'absent NO_WIPE cfg byte preset 0');
  assert.equal(await cmd(bare, 118), 0, 'absent SKIP_WIPE cfg byte preset 0');
  assert.equal(await cmd(bare, 124), 0, 'absent KOE_DONT_STOP cfg byte preset 0');
  assert.equal(await cmd(bare, 127), 0, 'absent SKIP_UNREAD cfg byte preset 0');
  await cmd(bare, 110, 1);
  assert.equal(await cmd(bare, 112), 1, '110 runtime override works without Gameexe byte');
});

test('syscom 250/243/257 PLAY_SILENT_SOUND runtime byte +0xe at 0x56d2eb/0x56d310/0x56d302', async () => {
  const state = makeState([['CONFIG.PLAY_SILENT_SOUND.ONOFF', '1']]);
  assert.equal(
    await cmd(state, 243),
    0,
    'Gameexe CONFIG.PLAY_SILENT_SOUND.ONOFF is not the runtime byte; default 0',
  );
  await cmd(state, 250, 5);
  assert.equal(await cmd(state, 243), 1, '250 stores setne(arg) at [0xae1a30]+0xe');
  await cmd(state, 250, 0);
  assert.equal(await cmd(state, 243), 0);
  await cmd(state, 250, -1);
  assert.equal(await cmd(state, 243), 1);
  await cmd(state, 257);
  assert.equal(await cmd(state, 243), 0, '257 forces the byte to 0 (0x56d302), not cfg');
  const hookedPlayerLike = {
    options: new Map(),
    game: {config: new Map([['CONFIG.PLAY_SILENT_SOUND.ONOFF', '1']])},
    systemOption: () => true,
  };
  assert.equal(
    await cmd(hookedPlayerLike, 243),
    0,
    'runtime PLAY_SILENT byte default 0 ignores Gameexe even with a prototype hook',
  );
  hookedPlayerLike.options.set('PLAY_SILENT_SOUND_ONOFF', true);
  assert.equal(await cmd(hookedPlayerLike, 243), 1, 'runtime option true wins');
});

test('syscom 221/222 user message hidden (0x56a3c5/0x56a3dc) and 207/208 auto skip (0x56a287/0x56a29e)', async () => {
  const state = makeState([['SYSCOMMENU.HIDE_MWND', '1,0']]);
  state.readSkipEnabled = true;
  state.autoSkipEnabled = true;
  state.autoEnabled = true;
  state.waitingForPage = true;
  assert.equal(await cmd(state, 221, 1), 0);
  assert.equal(
    state.userMessageHidden,
    true,
    '221 writes byte +0x2 directly despite HIDE_MWND off',
  );
  assert.equal(state.readSkipEnabled, true, '221 does not clear read-skip');
  assert.equal(state.autoSkipEnabled, true, '221 does not clear auto-skip');
  assert.equal(state.autoEnabled, true, '221 does not clear auto mode');
  assert.equal(state.waits.length, 0, '221 does not advance/wait the page');
  assert.equal(state.display.displayCalls.at(-1), false);
  assert.equal(await cmd(state, 222), 1, '222 returns the byte +0x2 flag');
  await cmd(state, 221, 0);
  assert.equal(await cmd(state, 222), 0);
  assert.equal(state.display.displayCalls.at(-1), true);
  await cmd(state, 221, 7);
  assert.equal(await cmd(state, 222), 1, '221 setne stores 1 for nonzero');

  await cmd(state, 207, 1);
  assert.equal(state.autoSkipEnabled, true, '207 writes [0xae19e0]+1 setne');
  assert.equal(await cmd(state, 208), 1);
  await cmd(state, 207, 0);
  assert.equal(state.autoSkipEnabled, false);
  assert.equal(await cmd(state, 208), 0);
  await cmd(state, 207, -3);
  assert.equal(state.autoSkipEnabled, true, '207 setne(-3) = 1');
});

test('syscom 158 voice speed switch 1 getter at 0x56ca97 and 329 history open at 0x56a6eb', async () => {
  const state = makeState();
  state.voiceSpeedSwitches = [false, true, false];
  assert.equal(await cmd(state, 158), 1, '158 reads byte +0x155 (switch 1)');
  state.voiceSpeedSwitches = [true, false, true];
  assert.equal(await cmd(state, 158), 0);
  await cmd(state, 156, 1);
  assert.equal(await cmd(state, 158), 1, '156 sets switch 1 (+0x155)');
  await cmd(state, 157);
  assert.equal(await cmd(state, 158), 0, '157 reset restores switch 1 preset 0');

  state.historyOpen = false;
  assert.equal(await cmd(state, 329), 0, '329 reads [0xae1a90]+0x168 bool');
  state.historyOpen = true;
  assert.equal(await cmd(state, 329), 1);
  state.historyOpen = 5;
  assert.equal(await cmd(state, 329), 1, '329 setne normalizes nonzero byte to 1');
});

test('syscom modal boundaries 167/138/140/142/334 apply settings, persist and refocus', async () => {
  const state = makeState();
  const focusBefore = state.display.stage.focusCount;
  state.configuration.moviePlayer = async (current) => {
    state.jointCalls.moviePlayer.push(current);
    return 'mci';
  };
  assert.equal(await cmd(state, 167), 0);
  assert.deepEqual(state.jointCalls.moviePlayer, ['wmp']);
  assert.equal(state.moviePlayer, 'mci', '167 stores the modal movie player choice');
  assert.equal(state.persistCalls, 1);
  assert.equal(state.display.stage.focusCount, focusBefore + 1);

  state.screenSettings = {
    fullscreen: true,
    windowScale: 1,
    fullscreenLayout: 'native',
    scaleX: 1,
    scaleY: 1,
    offsetX: 0,
    offsetY: 0,
    syncScale: true,
  };
  state.windowDisplay.isExpanded = true;
  state.windowDisplay.fullscreenLayout = 'native';
  const presentBefore = state.windowDisplay.presentCalls;
  state.configuration.screen = async (current, defaults, apply) => {
    state.jointCalls.screen.push([current, defaults]);
    apply({...current, fullscreen: false, windowScale: 1.5});
  };
  assert.equal(await cmd(state, 138), 0);
  const [screenCurrent, screenDefaults] = state.jointCalls.screen[0];
  assert.equal(screenCurrent.fullscreen, true, '138 opens from live windowDisplay state');
  assert.equal(screenCurrent.fullscreenLayout, 'native');
  assert.equal(screenDefaults, state.defaultScreenSettings);
  assert.equal(state.screenSettings.fullscreen, false);
  assert.equal(state.screenSettings.windowScale, 1.5);
  assert.equal(state.windowDisplay.presentCalls, presentBefore + 1);
  assert.equal(state.windowDisplay.isExpanded, false, '138 applies fullscreen to windowDisplay');
  assert.equal(state.persistCalls, 2);

  state.configuration.autoMode = async (current, defaults, limits, apply) => {
    state.jointCalls.autoMode.push([current, defaults, limits]);
    apply({...current, autoCharacterWait: 222, autoMinimumWait: 3333});
  };
  assert.equal(await cmd(state, 140), 0);
  const autoCall = state.jointCalls.autoMode[0];
  assert.equal(autoCall[1], state.playbackDefaults);
  assert.deepEqual(autoCall[2], {
    messageSpeed: 100,
    autoCharacterWait: 500,
    autoMinimumWait: 5000,
    voiceDuckLevel: 255,
  });
  assert.equal(state.playback.autoCharacterWait, 222);
  assert.equal(state.playback.autoMinimumWait, 3333);
  assert.equal(state.persistCalls, 3);

  state.configuration.font = async (current, defaults, choices, apply) => {
    state.jointCalls.font.push([current, defaults, choices]);
    apply({...current, name: 'NewFont', bold: true, shadow: 3, showProportional: true});
  };
  assert.equal(await cmd(state, 142), 0);
  const fontCall = state.jointCalls.font[0];
  assert.equal(fontCall[1], state.defaultMessageFont);
  assert.equal(fontCall[2], state.display.fontChoices);
  assert.equal(state.messageFont.name, 'NewFont');
  assert.equal(state.messageFont.bold, true);
  assert.equal(state.messageFont.shadow, 3);
  assert.deepEqual(state.display.fontCalls.at(-1), ['NewFont', true, 3]);
  assert.equal(state.persistCalls, 4);

  state.configuration.joypad = async (current, apply) => {
    state.jointCalls.joypad.push(current);
    apply({swapAB: true, swapXY: true});
  };
  assert.equal(await cmd(state, 334), 0);
  assert.deepEqual(state.jointCalls.joypad[0], {swapAB: false, swapXY: false});
  assert.deepEqual(state.joypad.settings, {swapAB: true, swapXY: true});
  assert.equal(state.persistCalls, 5);
  assert.equal(state.display.stage.focusCount, focusBefore + 5);
});

test('syscom 133/134 touch gate survives save/restore controls roundtrip (0x5a95eb)', async () => {
  const disabled = makeState();
  await cmd(disabled, 134);
  assert.equal(disabled.mwndBtnTouchEnabled, false);
  const disabledSave = siglusCaptureSave(disabled, false, false);
  assert.equal(disabledSave.controls.mwndBtnTouchEnabled, false);
  const loaded = makeState();
  assert.equal(loaded.mwndBtnTouchEnabled, true);
  await siglusRestoreSave(loaded, disabledSave);
  assert.equal(loaded.mwndBtnTouchEnabled, false, 'restoreSave reinstates disabled touch gate');

  const enabled = makeState();
  await cmd(enabled, 133);
  assert.equal(enabled.mwndBtnTouchEnabled, true);
  const enabledSave = siglusCaptureSave(enabled, false, false);
  assert.equal(enabledSave.controls.mwndBtnTouchEnabled, true);
  const loaded2 = makeState();
  await cmd(loaded2, 134);
  assert.equal(loaded2.mwndBtnTouchEnabled, false);
  await siglusRestoreSave(loaded2, enabledSave);
  assert.equal(loaded2.mwndBtnTouchEnabled, true, 'roundtrip preserves enabled touch gate');
});

test('syscom 82/158/250 options persist through :options record and reload', async (t) => {
  const storage = installLocalStorage(t);
  const state = makeState([], {persistOptions: undefined});
  await cmd(state, 82, 77);
  await cmd(state, 156, 1);
  await cmd(state, 250, 1);
  const raw = storage.get('syscom-untested:options');
  assert.ok(raw, 'persistOptionsOf wrote the :options record');
  const values = JSON.parse(raw);
  assert.deepEqual(values.filter, [77, 20, 30, 40]);
  assert.deepEqual(values.voiceSpeedSwitches, [false, true, false]);
  assert.equal(values.PLAY_SILENT_SOUND_ONOFF, true);

  const reloaded = makeState([['CONFIG.PLAY_SILENT_SOUND.ONOFF', '1']], {
    persistOptions: undefined,
  });
  reloaded.filterColor.splice(0, 4, ...values.filter);
  reloaded.voiceSpeedSwitches = [...values.voiceSpeedSwitches];
  const optionNames = new Set(systemOptions.map(([option]) => option));
  for (const [key, value] of Object.entries(values))
    if (optionNames.has(key) && typeof value === 'boolean') reloaded.options.set(key, value);
  assert.equal(await cmd(reloaded, 91), 20);
  assert.equal(await cmd(reloaded, 92), 30);
  assert.equal(await cmd(reloaded, 93), 40);
  assert.equal(await cmd(reloaded, 158), 1);
  assert.equal(await cmd(reloaded, 243), 1);
  // Direct persistence helper still emits the same shape.
  siglusPersistOptions(reloaded);
  assert.deepEqual(JSON.parse(storage.get('syscom-untested:options')).filter, [77, 20, 30, 40]);
});
