import assert from 'node:assert/strict';
import test from 'node:test';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {siglusSyscomCommand} from '../dist/engines/siglus/syscom-commands.js';

// Isolated unit tests for the extracted root-63 (syscom) dispatcher
// (src/engines/siglus/syscom-commands.ts, native dispatcher 0x569f60).
// States are plain objects (no SiglusPlayer prototype in the chain) unless
// noted; extracted fallbacks must carry the semantics.

function makeAudio() {
  const levels = new Map();
  const disabled = new Set();
  const soundLevels = new Map();
  const soundDisabled = new Set();
  const calls = [];
  return {
    calls,
    levels,
    disabled,
    soundLevels,
    soundDisabled,
    level: (kind) => levels.get(kind) ?? 255,
    setLevel: (kind, level) => {
      calls.push(['setLevel', kind, level]);
      if (level === undefined) levels.delete(kind);
      else levels.set(kind, Math.max(0, Math.min(255, level)));
    },
    enabled: (kind) => !disabled.has(kind),
    setEnabled: (kind, enabled) => {
      calls.push(['setEnabled', kind, enabled]);
      if (enabled ?? true) disabled.delete(kind);
      else disabled.add(kind);
    },
    soundLevel: (type) => soundLevels.get(type) ?? 255,
    setSoundLevel: (type, level) => {
      calls.push(['setSoundLevel', type, level]);
      if (level === undefined) soundLevels.delete(type);
      else soundLevels.set(type, level);
    },
    soundEnabled: (type) => !soundDisabled.has(type),
    setSoundEnabled: (type, enabled) => {
      calls.push(['setSoundEnabled', type, enabled]);
      if (enabled ?? true) soundDisabled.delete(type);
      else soundDisabled.add(type);
    },
    voiceStart: (...args) => calls.push(['voiceStart', ...args]),
    effectStart: (...args) => calls.push(['effectStart', ...args]),
    setVoiceDuck: (level) => calls.push(['setVoiceDuck', level]),
    volume: () => 1,
    characterLevel: () => 255,
    characterEnabled: () => true,
    setCharacterLevel: () => {},
    setCharacterEnabled: () => {},
  };
}

function makeState(configEntries = [], extra = {}) {
  const audio = makeAudio();
  const display = {
    stage: {focus() {}, style: {cursor: ''}},
    fontChoices: [{name: 'Foo'}, {name: 'Bar'}],
    setMessageFont() {},
    setMessageDisplayed() {},
    setMessageFilter() {},
    setScenePaused() {},
    syncObjectButtonGroups() {},
    clearMessageFilterFiles() {},
    clearMessageFrameFiles() {},
    closeMessage() {},
    capturePng: async () => new Uint8Array([1, 2, 3]),
  };
  const state = {
    game: {
      config: new Map([
        ['SAVE.CNT', '10'],
        ['QUICK_SAVE.CNT', '3'],
        ['END_SAVE.CNT', '1'],
        ['INNER_SAVE.CNT', '2'],
        ...configEntries,
      ]),
      pack: {sceneNames: ['main', '_Scene'], commandNames: []},
      appendDir: 'gdir',
      appendName: 'gname',
      saveKey: 'syscom-test',
    },
    audio,
    display,
    configuration: {
      joypad: async () => {},
      screen: async () => {},
      autoMode: async () => {},
      font: async () => {},
      moviePlayer: async (current) => current,
      shareCapture: async () => {},
    },
    vm: {
      assign() {},
      readIntList: (_ref, ofs, cnt) =>
        Array.from({length: cnt}, (_, i) => {
          const idx = ofs + i;
          return idx >= 0 && idx < 3 ? [7, 8, 9][idx] : 0;
        }),
      writeIntList() {},
      returnFromHostScene() {},
      returnToMenu() {},
    },
    root: {dataset: {}},
    joypad: {settings: {swapAB: false, swapXY: false}, active: false},
    windowDisplay: {
      isExpanded: false,
      fullscreenLayout: 0,
      setPresentation() {},
      setFullscreen() {},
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
    screenSettings: {fullscreen: false, fullscreenLayout: 0},
    defaultScreenSettings: {fullscreen: true, fullscreenLayout: 0},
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
    systemCallActive: false,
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
    playTimeBase: 0n,
    persistOptions() {},
    writeSlot: async (slots, index, save) => slots.set(index, save),
    updateSlots: async (changes) => {
      for (const [slots, index, save] of changes) {
        if (save) slots.set(index, save);
        else slots.delete(index);
      }
    },
    playSystemSound: async () => {},
    loadSave: (save) => {
      state.loadedSave = save;
    },
    stagePath: (path) => path,
    ...extra,
  };
  return state;
}

const cmd = (state, member, ...args) =>
  siglusSyscomCommand(state, member, {path: [63, member], args, named: []});

test('syscom config: playback clamps, getters and resets (0x54ef90 at 0x56cb52..0x56cc84)', async () => {
  const state = makeState();
  assert.equal(await cmd(state, 46, 200), 0);
  assert.equal(
    state.playback.messageSpeed,
    100,
    'set_message_speed clamps to 100 (0x56cb57 push 0x64)',
  );
  assert.equal(await cmd(state, 48), 100);
  await cmd(state, 46, -5);
  assert.equal(state.playback.messageSpeed, 0);
  await cmd(state, 47);
  assert.equal(state.playback.messageSpeed, 33, 'reset copies raw cfg default (0x56cb75)');

  await cmd(state, 51, 999);
  assert.equal(await cmd(state, 53), 500, 'auto char wait clamps to 500 (0x56cbfb push 0x1f4)');
  await cmd(state, 52);
  assert.equal(state.playback.autoCharacterWait, 71);

  await cmd(state, 54, 99999);
  assert.equal(await cmd(state, 56), 5000, 'auto min wait clamps to 5000 (0x56cc45 push 0x1388)');
  await cmd(state, 55);
  assert.equal(state.playback.autoMinimumWait, 301);

  await cmd(state, 49, 1);
  assert.equal(await cmd(state, 50), 1);
  await cmd(state, 107);
  assert.equal(state.playback.messageNowait, true, 'reset restores cfg byte default (0x56cbc0)');

  await cmd(state, 94, 300);
  assert.equal(await cmd(state, 96), 255, 'voice duck level clamps to 255 (0x56c75c push 0xff)');
  await cmd(state, 95);
  assert.equal(state.playback.voiceDuckLevel, 193, 'reset copies raw cfg+0xf7d8 (0x56c79c)');
  await cmd(state, 97, 0);
  assert.equal(await cmd(state, 98), 0);
  await cmd(state, 106);
  assert.equal(state.playback.voiceDuckEnabled, false);
});

test('syscom voice: koe_mode clamp, voice speed rate and jitan switches (0x56c7fd, 0x56caf8..0x56caf3)', async () => {
  const state = makeState();
  await cmd(state, 148, 2);
  assert.equal(await cmd(state, 150), 2);
  await cmd(state, 148, 99);
  assert.equal(state.voiceMode, 0, 'values outside {0,1,2} store 0 (0x56c811)');
  await cmd(state, 148, -1);
  assert.equal(state.voiceMode, 0);

  await cmd(state, 152, 999);
  assert.equal(await cmd(state, 163), 300, 'voice speed clamps [100..300] (0x56cafb/0x56cb00)');
  await cmd(state, 152, 5);
  assert.equal(state.voiceSpeedRate, 100);
  await cmd(state, 162);
  assert.equal(state.voiceSpeedRate, 100, 'reset copies cfg+0xf854 preset 100 (0x56cb26)');

  await cmd(state, 153, 1);
  assert.equal(await cmd(state, 155), 1, 'switch 0 set/get (0x56ca17/0x56ca4c)');
  await cmd(state, 154);
  assert.equal(await cmd(state, 155), 0, 'switch 0 reset clears (0x56ca31 cfg byte preset 0)');
  await cmd(state, 159, 1);
  assert.equal(await cmd(state, 161), 1, 'switch 2 (replay jitan, +0x156)');
});

test('syscom volume: level/switch tables and sound channel routing (0x56c2b3..0x56c752)', async () => {
  const state = makeState();
  await cmd(state, 39, 300);
  assert.deepEqual(
    state.audio.calls.at(-1),
    ['setLevel', 'ALL', 300],
    'dispatcher forwards raw; audio clamps',
  );
  assert.equal(state.audio.level('ALL'), 255);
  await cmd(state, 40);
  assert.deepEqual(
    state.audio.calls.at(-1),
    ['setLevel', 'ALL', undefined],
    'reset forwards undefined (0x56c47e)',
  );
  assert.equal(await cmd(state, 41), 255);

  await cmd(state, 60, 0);
  assert.equal(await cmd(state, 61), 0, 'ALL onoff set/get (0x56c3b8/0x56c691)');
  await cmd(state, 101);
  assert.equal(await cmd(state, 61), 1, 'init onoff restores true (0x56c52f)');

  await cmd(state, 277, 5, 123);
  assert.deepEqual(state.audio.calls.at(-1), ['setSoundLevel', 5, 123]);
  assert.equal(await cmd(state, 279, 5), 123);
  await cmd(state, 280, 5, 0);
  assert.equal(await cmd(state, 282, 5), 0);
  await cmd(state, 281, 5);
  assert.equal(await cmd(state, 282, 5), 1, 'init sound_onoff writes 1 (0x56c5e5)');
});

test('syscom font: name/bold/shadow set-get-reset and font-list search (0x56d327..0x56d47c)', async () => {
  const state = makeState();
  let applied = 0;
  state.applyMessageFont = () => applied++;
  await cmd(state, 283, 'Bar');
  assert.equal(state.messageFont.name, 'Bar');
  assert.equal(applied, 1);
  assert.equal(await cmd(state, 284), 'Bar');
  assert.equal(await cmd(state, 285, 'Foo'), 1, 'exact font-list hit (0x56d389)');
  assert.equal(await cmd(state, 285, 'Missing'), 0);
  await cmd(state, 296, 5);
  assert.equal(await cmd(state, 307), 1, 'set_font_bold setne (0x56d3eb)');
  await cmd(state, 297, 9);
  assert.equal(await cmd(state, 308), 9, 'set_font_shadow stores raw int (0x56d43a)');
  await cmd(state, 298);
  assert.equal(state.messageFont.bold, true, 'init bold from cfg byte +0xf800 (0x56d405)');
  await cmd(state, 299);
  assert.equal(state.messageFont.shadow, 2, 'init shadow from cfg +0xf804 (0x56d450)');
  await cmd(state, 326);
  assert.equal(state.messageFont.name, 'DefaultFont', 'init_font_name from cfg+0xf7e4 (0x56d34b)');
});

test('syscom menu: flag set/get/check per menu and READ_SKIP setter re-gate (0x56a1f3, leaf 0x66b750)', async () => {
  const state = makeState([
    ['SYSCOMMENU.MSG_BACK', '1,1'],
    ['SYSCOMMENU.READ_SKIP', '1,1'],
  ]);
  state.backlog = [{name: 'A', text: [{text: 'hi'}], voices: []}];
  assert.equal(await cmd(state, 195), 1, 'get enable (0x56a694)');
  await cmd(state, 194, 0);
  assert.equal(await cmd(state, 195), 0, 'set enable (0x56a67d)');
  assert.equal(await cmd(state, 198), 0, 'check requires enable (leaf 0x66b8d0)');
  await cmd(state, 194, 1);
  assert.equal(await cmd(state, 198), 1, 'check passes with backlog');
  assert.equal(await cmd(state, 197), 1, 'get exist (0x56a6c2)');
  await cmd(state, 196, 0);
  assert.equal(await cmd(state, 198), 0, 'check requires exist');

  // READ_SKIP: enable read-skip while available, then disabling the menu
  // exist flag (204) must clear the runtime byte (native gate 0x56a1f3).
  state.pageAlreadyRead = true;
  state.skipAllowed = true;
  assert.equal(await cmd(state, 206), 1, 'read-skip available (flags + read page)');
  await cmd(state, 200, 1);
  assert.equal(state.readSkipEnabled, true);
  await cmd(state, 204, 0);
  assert.equal(
    state.readSkipEnabled,
    false,
    'set exist 204 re-gates read-skip (0x56a249 -> 0x56a1f3)',
  );
  assert.equal(await cmd(state, 206), 0);
});

test('syscom save/load: counts, getters, newest and write paths (0x56b151..0x56c017)', async () => {
  const state = makeState();
  assert.equal(await cmd(state, 68), 10, 'SAVE.CNT from cfg+0x1482c (0x56b151)');
  assert.equal(await cmd(state, 168), 3, 'QUICK_SAVE.CNT from cfg+0x14830 (0x56b167)');
  state.game.config.set('SAVE.CNT', '99999');
  assert.equal(await cmd(state, 68), 10, 'out-of-range CNT retains preset (validator 0x6a2d80)');

  const ts = new Date(2024, 0, 2, 3, 4, 5, 6).getTime();
  state.saves.set(1, {
    timestamp: ts,
    title: 'T1',
    comment: 'C1',
    message: {text: [{text: 'a\r\n'}, {text: 'b\nc'}]},
    appendDir: 'd1',
  });
  state.quickSaves.set(0, {timestamp: ts + 1000, title: 'Q0', appendName: 'qn'});
  assert.equal(await cmd(state, 69, 1), 1, 'save exists (0x56b216)');
  assert.equal(await cmd(state, 69, 2), 0);
  assert.equal(await cmd(state, 78, 1), 'T1', 'save title (0x56b3e6)');
  assert.equal(await cmd(state, 70, 1), 2024, 'date fields from record (0x56b22e..)');
  assert.equal(await cmd(state, 76, 1), 5, 'seconds field');
  assert.equal(await cmd(state, 131, 1), 'C1', 'save comment (0x56b4b9)');
  assert.equal(await cmd(state, 129, 1), 'abc', 'save message strips CR/LF (0x56b438)');
  assert.equal(await cmd(state, 320, 1), 'd1', 'append_dir prefers slot field (0x56b721)');
  assert.equal(await cmd(state, 321, 1), 'gname', 'append_name falls back to game (0x56b763)');
  assert.equal(await cmd(state, 322, 0), 'gdir', 'quick append_dir (0x56bd71)');
  assert.equal(await cmd(state, 323, 0), 'qn', 'quick append_name (0x56bdbe)');
  assert.equal(await cmd(state, 322, 9), '', 'missing quick save returns empty');

  assert.equal(await cmd(state, 79), 1, 'newest save overall (0x56b17d form 0)');
  assert.equal(await cmd(state, 79, 0, 1), -1, 'ranged newest miss returns -1 (leaf 0x65d040)');

  let sounds = 0;
  state.playSystemSound = async (id) => {
    if (id === 4) sounds++;
  };
  state.savePoint = {version: 1, timestamp: 1};
  assert.equal(await cmd(state, 249, 2, 0, 1), 1, 'save writes and returns 1 (0x56ad88)');
  assert.equal(state.saves.get(2).timestamp > 1, true);
  assert.equal(sounds, 1, 'SE.004 when sound flag set');
  assert.equal(await cmd(state, 19, 2), 1, 'del returns 1 when present (0x56be5d)');
  assert.equal(await cmd(state, 19, 2), 0, 'del returns 0 when absent');

  assert.equal(await cmd(state, 256, 1, 0, 1, 1), 0, 'load returns 0 (0x56adbb)');
  assert.equal(state.pendingLoadSound, true, 'se flag queues SE.005 (args[2])');
  assert.equal(state.pendingLoadWipe, true, 'wipe flag queues LOAD.WIPE (args[3])');
  assert.equal(state.loadedSave, state.saves.get(1));
});

test('syscom local extra switch/mode: cfg field defaults and idx bounds (0x56a461..0x56a664, leaves 0x66cbe0..0x66cc50)', async () => {
  const state = makeState([
    ['SYSCOMMENU.LOCAL_EXTRA_SWITCH.001', '1,0,1,Label'],
    ['SYSCOMMENU.LOCAL_EXTRA_MODE.002', '1,1,7,Mode'],
  ]);
  assert.equal(await cmd(state, 301, 1), 1, 'default_onoff field 2 (leaf 0x66cbe0)');
  assert.equal(await cmd(state, 303, 1), 0, 'enable field 1 (0x56a483 byte +0x23)');
  assert.equal(await cmd(state, 305, 1), 1, 'exist field 0 (leaf 0x66cc00)');
  assert.equal(await cmd(state, 306, 1), 0, 'check requires exist && enable (0x66cc20)');
  await cmd(state, 302, 1, 1);
  assert.equal(await cmd(state, 306, 1), 1);
  await cmd(state, 300, 1, 0);
  assert.equal(await cmd(state, 301, 1), 0, 'runtime value wins over cfg default');
  assert.equal(await cmd(state, 301, 4), 0, 'unsigned idx >3 returns 0 (0x56a493)');
  assert.equal(await cmd(state, 301, -1), 0);

  assert.equal(await cmd(state, 57, 2), 7, 'mode default_value field 2 raw (0x56a587)');
  assert.equal(await cmd(state, 59, 2), 1, 'mode enable field 1');
  assert.equal(await cmd(state, 63, 2), 1, 'mode exist field 0 (0x56a628)');
  assert.equal(await cmd(state, 64, 2), 1, 'check mode enable (0x66cc50)');
  await cmd(state, 23, 2, 42);
  assert.equal(await cmd(state, 57, 2), 42, 'mode value stored unclamped (0x56a564)');
  assert.equal(await cmd(state, 57, 9), 0, 'mode idx >3 returns 0 (0x56a590 -> 0x56a5a5)');
});

test('syscom global extra switch/mode + object disp: vector bounds and ONOFF %d grammar (0x56cf37, 0x56cfba, 0x56ce7b)', async () => {
  const state = makeState([
    ['CONFIG.GLOBAL_EXTRA_SWITCH.001.ONOFF', '2'],
    ['CONFIG.GLOBAL_EXTRA_MODE.001.MODE', '4'],
    ['CONFIG.OBJECT_DISP.002.ONOFF', '2'],
  ]);
  assert.equal(await cmd(state, 17, 1), 1, 'ONOFF parsed setne(%d): "2" is on (loader 0x69b3c5)');
  assert.equal(
    await cmd(state, 17, 4),
    0,
    'slot >= vector size 4 returns 0 (0x56cf96 -> 0x56a5a5)',
  );
  assert.equal(await cmd(state, 17, -1), 0);
  await cmd(state, 14, 1, 0);
  assert.equal(await cmd(state, 17, 1), 0);
  await cmd(state, 15, 1);
  assert.equal(await cmd(state, 17, 1), 1, 'init restores cfg byte (0x56cf72)');
  await cmd(state, 14, 7, 1);
  assert.equal(state.globalExtraSwitches.has(7), false, 'OOB set is a no-op (0x56cf3f js/jge)');

  assert.equal(await cmd(state, 166, 1), 4, 'global mode cfg default (0x56d03a)');
  await cmd(state, 164, 1, 9);
  assert.equal(await cmd(state, 166, 1), 9);
  await cmd(state, 165, 1);
  assert.equal(await cmd(state, 166, 1), 4, 'init mode restores cfg+0x1419c (0x56cff4)');
  assert.equal(await cmd(state, 166, 4), 0, 'mode idx >= 4 returns 0 (0x56d060)');
  await cmd(state, 164, 4, 3);
  assert.equal(state.localExtraModes?.has(4) ?? false, false, 'OOB mode set is a no-op');

  assert.equal(await cmd(state, 191, 2), 1, 'object_disp ONOFF setne(%d) (loader 0x69b368)');
  assert.equal(await cmd(state, 191, 4), 0, 'object_disp idx >= 4 returns 0 (0x56cf1f)');
  await cmd(state, 189, 2, 0);
  assert.equal(await cmd(state, 191, 2), 0);
  await cmd(state, 190, 2);
  assert.equal(await cmd(state, 191, 2), 1, 'init restores Gameexe default');
  await cmd(state, 189, 9, 1);
  assert.equal(state.objectDispFlags?.has(9) ?? false, false, 'OOB object_disp set is a no-op');
});

test('syscom system extra values: shared INT count bounds both getters (0x56d9a5/0x56d9d6 cmp cfg+0x194)', async () => {
  const state = makeState([
    ['SYSTEM.EXTRA_INT_VALUE.CNT', '2'],
    ['SYSTEM.EXTRA_STR_VALUE.CNT', '5'],
    ['SYSTEM.EXTRA_INT_VALUE.000', '42'],
    ['SYSTEM.EXTRA_INT_VALUE.001', '-7'],
    ['SYSTEM.EXTRA_STR_VALUE.000', '"BG"'],
    ['SYSTEM.EXTRA_STR_VALUE.001', '"TK"'],
    ['SYSTEM.EXTRA_STR_VALUE.004', '"OOB"'],
  ]);
  assert.equal(await cmd(state, 330, 0), 42);
  assert.equal(await cmd(state, 330, 1), -7);
  assert.equal(await cmd(state, 330, 2), 0, 'idx >= INT CNT returns 0');
  assert.equal(await cmd(state, 330, -1), 0);
  assert.equal(await cmd(state, 331, 0), 'BG');
  assert.equal(
    await cmd(state, 331, 4),
    '',
    'STR getter also bounds by INT CNT 2 (0x56d9e6 cmp +0x194)',
  );
  state.game.config.set('SYSTEM.EXTRA_INT_VALUE.CNT', '999');
  assert.equal(
    await cmd(state, 330, 0),
    0,
    'CNT outside [0..256] retains preset 0 (validator 0x69a3f6)',
  );
});

test('syscom mouse cursor hide + dialog confirm (0x56cc89..0x56cd15, 0x56d073)', async () => {
  const state = makeState([
    ['CONFIG.MOUSE_CURSOR_HIDE_ONOFF', '2'],
    ['CONFIG.MOUSE_CURSOR_HIDE_TIME', '5000'],
  ]);
  assert.equal(await cmd(state, 313), 1, 'hide onoff defaults setne(%d) (loader 0x69b2e7)');
  await cmd(state, 311, 0);
  assert.equal(await cmd(state, 313), 0);
  await cmd(state, 312);
  assert.equal(await cmd(state, 313), 1, 'init restores cfg byte +0xf848 (0x56cca3)');
  assert.equal(await cmd(state, 319), 5000, 'hide time defaults cfg+0xf84c (0x56cd09)');
  await cmd(state, 317, 1500);
  assert.equal(await cmd(state, 319), 1500);
  await cmd(state, 318);
  assert.equal(await cmd(state, 319), 5000);

  assert.equal(await cmd(state, 10), 1, 'dialog confirm flag get (0x56d0a8)');
  await cmd(state, 80, 0);
  assert.equal(await cmd(state, 10), 0);
  await cmd(state, 108);
  assert.equal(await cmd(state, 10), 1, 'init flag sets true (0x56d08d)');
});

test('syscom end_game: arg0 confirm gate and arg2 SE (leaf 0x66caa0); call_excall scene routing (0x56a882, member 236)', async () => {
  const state = makeState();
  let disposed = 0;
  let confirmed = 0;
  const sounds = [];
  state.dispose = async () => disposed++;
  state.playSystemSound = async (id) => sounds.push(id);
  state.endGameConfirm = async () => {
    confirmed++;
    return false;
  };
  assert.equal(await cmd(state, 242, 1, 0, 1), 0);
  assert.equal(confirmed, 1, 'arg0=1 prompts (0x61ab30)');
  assert.equal(disposed, 0, 'IDNO cancels end (0x66cad7 cmp 7)');
  assert.deepEqual(sounds, [], 'no SE when cancelled');
  state.endGameConfirm = async () => true;
  assert.equal(await cmd(state, 242, 1, 0, 1), 0);
  assert.equal(disposed, 1, 'IDYES proceeds to end');
  assert.deepEqual(sounds, [4], 'arg2 plays SE.004 (0x66cb02)');
  state.endGameConfirm = async () => {
    throw new Error('must not prompt');
  };
  assert.equal(await cmd(state, 242, 0), 0, 'arg0=0 skips prompt (end_game(0) corpus form)');
  assert.equal(disposed, 2);

  const calls = [];
  state.runSystemScene = async (...call) => calls.push(call);
  assert.equal(await cmd(state, 236, '_scene', 4, [5, 'text', [27, -1, 1]]), 1);
  assert.deepEqual(calls, [['_Scene', 4, [5, 'text']]], 'scalar args forwarded (0x569fae)');
  assert.equal(await cmd(state, 236, '_missing'), 0);
});

test('syscom init (5): resets toggles, menus and local extras (leaf 0x66b460)', async () => {
  const state = makeState([['SYSCOMMENU.SAVE', '1,1']]);
  state.readSkipEnabled = true;
  state.autoSkipEnabled = true;
  state.localExtraSwitches.set(0, 1);
  state.localExtraModeValues.set(1, 9);
  await cmd(state, 251, 0);
  assert.equal(await cmd(state, 252), 0);
  assert.equal(await cmd(state, 5), 0);
  assert.equal(state.readSkipEnabled, false);
  assert.equal(state.autoSkipEnabled, false);
  assert.equal(state.syscomMenus, undefined, 'menu flags reset to Gameexe defaults');
  assert.equal(state.localExtraSwitches.size, 0);
  assert.equal(state.localExtraModeValues.size, 0);
  assert.equal(await cmd(state, 252), 1, 'SAVE enable back to cfg default after init');
});

test('syscom dispatcher: unhandled members fall through as undefined; plain-object prototype .call() compat', async () => {
  const state = makeState();
  assert.equal(
    await cmd(state, 13),
    undefined,
    'member 13 (window-size leaf) is not dispatched here',
  );
  assert.equal(
    await cmd(state, 999),
    undefined,
    'members beyond the 0x154 jump table are unhandled',
  );

  // SiglusPlayer.prototype.command.call(plainObj) must drive the extracted
  // dispatcher without any `this.helper()` indirection.
  const plain = makeState();
  plain.unhandledCommands = new Map();
  const viaProto = (member, ...args) =>
    SiglusPlayer.prototype.command.call(plain, {path: [63, member], args, named: []});
  assert.equal(await viaProto(46, 200), 0);
  assert.equal(plain.playback.messageSpeed, 100, 'clamp applies through prototype delegation');
  assert.equal(await viaProto(48), 100);
  assert.equal(await viaProto(148, 9), 0);
  assert.equal(plain.voiceMode, 0);
});

test('syscom return_to_menu (235): accepted return returns native 0 instead of falling through as undefined', async () => {
  const state = makeState();
  let returnedToMenu = 0;
  state.vm = {returnToMenu: () => returnedToMenu++};
  state.display.syncObjectButtonGroups = () => {};
  state.display.setScenePaused = () => {};
  state.display.setMessageDisplayed = () => {};
  state.display.clearMessageFilterFiles = () => {};
  state.display.clearMessageFrameFiles = () => {};
  state.display.closeMessage = () => {};
  state.display.stage = {style: {}};
  state.pcmEvents = new Map();
  state.frameActions = new Map();
  state.frameActionCounters = new Map();
  state.pendingButtonCalls = [];
  state.activeGroups = new Map();
  state.cancelGroups = new Set();
  state.groupCancelSe = new Map();
  state.backButtonGroups = new Set();
  state.decisions = new Map();
  state.lastGroupResults = new Map();
  state.groupHitNos = new Map();
  state.groupPushedNos = new Map();
  state.lastGroupActions = new Map();
  state.messageFilterFiles = new Map();
  state.messageFrameFiles = new Map();
  state.mwndWindowOverrides = new Map();
  state.sceneCounters = new Map();
  state.releaseSystemObjects = async () => {};
  const result = await cmd(state, 235, 0, 0, 1);
  assert.equal(result, 0, 'accepted return_to_menu returns 0, never undefined');
  assert.equal(returnedToMenu, 1);
  assert.equal(state.pendingLoadWipe, true);
});
