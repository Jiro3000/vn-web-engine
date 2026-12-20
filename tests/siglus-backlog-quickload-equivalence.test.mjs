import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addSiglusHistory,
  appendSiglusHistory,
  clearSiglusHistory,
  executeSiglusMsgbkCommand,
  siglusHistoryCapacity,
  siglusMessageBackSaveInterval,
  siglusShouldCaptureHistoryPoint,
} from '../dist/engines/siglus/backlog-state.js';
import {
  siglusAttachHistoryToSave,
  siglusNewestSlot,
  siglusParseConfigInt32,
  siglusQuickSlotAt,
  siglusQuickUnifiedSlot,
  siglusSaveCount,
  siglusSaveHistorySlice,
  siglusSaveSlot,
  siglusUnifiedSlot,
} from '../dist/engines/siglus/save-slots.js';
import {
  siglusFlushReadFlags,
  siglusRestoreSave,
  siglusScheduleReadFlagsFlush,
} from '../dist/engines/siglus/save-restore.js';
import {siglusOpenHistory} from '../dist/engines/siglus/player-bootstrap.js';
import {siglusSyscomCommand} from '../dist/engines/siglus/syscom-commands.js';

/**
 * Phase 8 Option C (08-backlog-jump-and-quickload-history-equivalence):
 * backlog (MSGBK) recording, history jump, quicksave/quickload slot
 * rotation and read-flag persistence equivalence against native
 * SiglusEngine.exe 1.1.141.3 (anemoi, sha256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28).
 *
 * Pinned native evidence:
 * - Ring insert leaf 0x5e3ca0: capacity [mgr+0x138] test at 0x5e3cb6
 *   (`je 0x5e3e71` ret) precedes the reservation-flag clear at 0x5e3cbc,
 *   head/tail wrap at 0x5e3cc6..0x5e3cdd; go_next 0x680d40 sets +0x158 at
 *   0x680d72 only when the current slot carries text (0x680d62/0x680d68).
 * - Recorder 0x65a830 tail: MESSAGE_BACK_SAVE.CNT gate at 0x65a905,
 *   INTERVAL clamp cmovl at 0x65a95c, remainder idiv at 0x65a968 over the
 *   counter loaded at 0x65a95f BEFORE the +1 store at 0x65a96a/0x65a96d.
 * - msgbk dispatcher 0x555b20/0x555860: add_koe arg decoding at
 *   0x555bd9..0x555c01 (1 arg -> (id, char from arg slot), 2 -> (id, char),
 *   else (0,-1)); add_msg empty-string skip cmp at 0x65a85d; add_namae
 *   empty skip cmp at 0x680e50; unknown scene index -1 rejects at
 *   0x555bae/0x555c19 (js) while an empty scene_name keeps the current
 *   scene (0x555a15 je / 0x555a85).
 * - Gameexe loader validators: SAVE.CNT +0x1482c [0,10000] (push 0x2710
 *   at 0x69cc40), QUICK_SAVE.CNT +0x14830 [0,10000] (0x69cc87), END_SAVE.CNT
 *   +0x14834 [0,1] (0x69ccce), INNER_SAVE.CNT +0x14838 [0,100] (push 0x64
 *   at 0x69cd12), MESSAGE_BACK_SAVE.CNT +0x14840 [0,10000] (0x69cd56),
 *   INTERVAL +0x14844 raw store at 0x69cda0 (preset 1 at 0x696350),
 *   MSGBK.HISTORY_CNT [0,1024] preset 256 (0x69f2e7).
 * - msg_back_load leaf 0x66c750: snapshot equality early-out at
 *   0x66c7e6, confirm prompt (cfg+0x1479c via 0x61ab30, +0x19b gate at
 *   0x66c7fb) on arg0 with IDNO=7 cancel cmp at 0x66c815, wipe queue cmp
 *   [ebp+0x18] at 0x66c87d, SE.005 at 0x66c8a2; dispatcher cases
 *   0x56b0f7 (310) maps arg0->cl/bl, arg1->dl/bh, arg2->stack byte.
 * - Inner-save dispatcher 0x56aeaf..0x56b094 bounds indexes against the
 *   inner vector size and always returns 1 (mov ecx,1 / call 0x682ea0).
 */

const cfg = (entries) => new Map(entries);

const backlogState = (extra = {}) => ({
  backlog: [],
  historyNext: false,
  historyPoints: new WeakMap(),
  ...extra,
});

const flushMicrotasks = async (rounds = 30) => {
  for (let i = 0; i < rounds; i++) await Promise.resolve();
};

function installLocalStorage(t) {
  const values = new Map();
  const writes = [];
  const stub = {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => {
      writes.push([key, String(value)]);
      values.set(key, String(value));
    },
    removeItem: (key) => values.delete(key),
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {value: stub, configurable: true});
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  return {values, writes, stub};
}

/** Bare plain-object state for siglusRestoreSave with recording stubs. */
function makeRestoreState(configEntries = []) {
  const calls = {cast: [], loadMessage: [], background: [], masks: 0};
  const state = {
    game: {config: cfg(configEntries), saveKey: 'bk-equiv', pack: {propertyNames: []}},
    root: {dataset: {}},
    controller: new AbortController(),
    audio: {
      resetPlayback() {},
      restoreBgm: async () => {},
      setChannelLevel() {},
      restorePcm: async () => {},
      setScriptBgmFade() {},
    },
    vm: {
      checkpoint: () => ({
        frames: [{scene: 'main', line: 1, pc: 0}],
        globals: [],
        ints: [],
        system: [],
      }),
      callScene: async () => {},
    },
    display: {
      stage: {style: {}},
      clearPreloadedMovie() {},
      clearEdits() {},
      syncObjectButtonGroups() {},
      setScenePaused() {},
      setMessageDisplayed() {},
      clearMessageFilterFiles() {},
      setMessageFilterFile: async () => {},
      clearMessageFrameFiles() {},
      setMessageFrameFile: async () => {},
      offsetMessageButton() {},
      restoreObjectMasks: async () => {
        calls.masks++;
      },
      setObjectMaskEvent() {},
      finishWipe() {},
      endEffect() {},
      setBackground: async (name) => {
        calls.background.push(name);
      },
      show: async () => {},
      loadStageEffects: async () => {},
      loadMessage: async (message) => {
        calls.loadMessage.push(message);
      },
      showMessageFaces: async () => {},
      closeMessage() {},
      restoreMessageTextColors() {},
      repPosition() {},
      setMessageSlide() {},
    },
    releaseSystemObjects: async () => {},
    cast: async (names, fade, costumes) => {
      calls.cast.push([names, fade, costumes]);
    },
    renderObjects: async () => {},
    renderMessageObjects: async () => {},
    waitAtPage: async () => {},
    tracePage() {},
    applyScreenEffects() {},
    deserializeDrawObject: async (saved) => ({restored: saved.name}),
    restoreCastCostumes: async () => {},
    objects: [new Map(), new Map()],
    messageObjects: new Map(),
    messageFaces: new Map(),
    messageButtonOffsets: new Map(),
    messageOpenAnimations: new Map(),
    messageCloseAnimations: new Map(),
    mwndWindowOverrides: new Map(),
    stageEffects: new Map(),
    maskEvents: new Map(),
    selectionSaves: [],
    excallFlags: new Map(),
    pageReadFlags: [],
    pageVoices: [],
    readFlags: new Map(),
    sceneCounters: new Map(),
    worldsByPage: new Map(),
    btnSelItemsByPage: new Map(),
    currentCast: [],
    currentCastCostumes: [],
    noSaveObjectIds: new Set(),
    backlog: [],
    historyNext: false,
    historyPoints: new WeakMap(),
    activeGroups: new Set(),
    cancelGroups: new Set(),
    decisions: new Map(),
    pendingButtonCalls: [],
    frameActions: new Map(),
    frameActionCounters: new Map(),
    pcmEvents: new Map(),
    namaeValues: new Map(),
    namaeIds: new Map(),
    messageFilterFiles: new Map(),
    messageFrameFiles: new Map(),
    disabledMessageButtons: new Set(),
    skip: false,
    skipAllowed: true,
    readSkipEnabled: false,
    autoSkipEnabled: false,
    autoEnabled: false,
    joypadModeOverride: -1,
    backButtonGroups: new Map(),
    lastKoeNo: -1,
    lastKoeChar: -1,
    quakeStopped: false,
    systemSkipDisabled: false,
    cgTableDisabled: false,
    scriptKoeDontStopOn: false,
    scriptKoeDontStopOff: false,
    scriptBgmFade: false,
    scriptMsgBackDispOff: false,
    scriptFlag96: false,
    scriptFlag30: false,
    scriptFlag68: false,
    scriptFlag69: false,
    scriptFlag70: false,
    scriptMouseCursorHideOnoff: -1,
    scriptMouseCursorHideTime: -1,
    scriptMouseCursorForceHidden: false,
    mouseCursorNo: 0,
    scriptMessageAnimationsDisabled: false,
    scriptMsgBackDisabled: false,
    scriptHistoryRecordingDisabled: false,
    scriptAutoSavePointDisabled: false,
    shortcutDisabled: false,
    scriptHideMwndDisabled: false,
    mwndBtnTouchEnabled: true,
    endMsgByKeyDisabled: false,
    scriptMessageNowait: false,
    localExtraSwitches: new Map(),
    localExtraSwitchEnable: new Map(),
    localExtraSwitchExist: new Map(),
    localExtraModeValues: new Map(),
    localExtraModeEnable: new Map(),
    localExtraModeExist: new Map(),
    skipTriggerArmed: false,
    msgAsyncMode: false,
    msgAsyncMode377: false,
    scriptAutoMode: false,
    scriptMwndOpenAnimeForce: false,
    keyWaitDisabled: false,
    pageAlreadyRead: false,
    pageCharacters: 0,
    revealWholePage: false,
    messageObjectsDirty: false,
    objectsDirty: false,
    pendingText: false,
    pendingLoadSound: false,
    pendingLoadWipe: false,
    timeStopped: false,
    userMessageHidden: false,
    messageHidden: false,
    speed: 0,
    pages: 0,
    saveTitle: '',
    stageProperties: new Map(),
  };
  return {state, calls};
}

const baseSaveBlob = (overrides = {}) => ({
  version: 1,
  vm: {frames: [{scene: 'main', line: 1, pc: 0}], globals: [], ints: [], system: []},
  stage: [],
  message: {index: 0, text: [{text: 'now'}], textColors: []},
  cast: [],
  castCostumes: [],
  speed: 0,
  title: 'cp',
  waitsForInput: true,
  controls: {},
  ...overrides,
});

test('backlog: multi-page recording keeps speaker, ruby, emoji, overlong text and KOE ids (0x5e3ca0/0x6a1f20)', () => {
  const state = backlogState();
  const point1 = {id: 'p1'};
  const overlong = 'あ'.repeat(600);
  addSiglusHistory(
    state,
    {
      name: 'Rikka',
      text: [{text: '漢字', ruby: 'かんじ'}, {text: '😀😀'}, {text: overlong}],
      voices: [{id: 101, character: 2}],
    },
    true,
    256,
  );
  state.historyPoints.set(state.backlog.at(-1), point1);
  // Same speaker with MSG_BACK_INSERT_NL off merges into the open row.
  addSiglusHistory(
    state,
    {name: 'Rikka', text: [{text: 'つづき'}], voices: [{id: 102, character: 2}]},
    false,
    256,
  );
  assert.equal(state.backlog.length, 1, 'insertNl off + same name merges');
  assert.deepEqual(state.backlog[0].voices, [
    {id: 101, character: 2},
    {id: 102, character: 2},
  ]);
  assert.equal(state.backlog[0].text[0].ruby, 'かんじ');
  assert.equal(state.backlog[0].text[2].text, overlong);
  assert.equal(
    state.historyPoints.get(state.backlog[0]),
    point1,
    'merged row keeps its checkpoint point identity',
  );
  // insertNl on (native default 1) always opens a new row.
  addSiglusHistory(state, {name: 'Rikka', text: [{text: 'new row'}], voices: []}, true, 256);
  assert.equal(state.backlog.length, 2);
  // Different speaker never merges even with insertNl off.
  addSiglusHistory(state, {name: '_other', text: [{text: 'x'}], voices: []}, false, 256);
  assert.equal(state.backlog.length, 3);
  // Empty text rows are dropped (addSiglusHistory length gate).
  addSiglusHistory(state, {name: 'Rikka', text: [], voices: [{id: 1}]}, false, 256);
  assert.equal(state.backlog.length, 3);
  // A pending reservation (historyNext) forces a new row even on merge settings.
  state.historyNext = true;
  addSiglusHistory(state, {name: '_other', text: [{text: 'y'}], voices: []}, false, 256);
  assert.equal(state.backlog.length, 4);
  assert.equal(state.historyNext, false, 'append consumes the reservation');
});

test('backlog: msgbk script ops 1..6 decode KOE positional forms and scene gates (0x555860/0x680d90)', () => {
  const scenes = ['S01', 'S02'];
  const state = backlogState();
  // add_namae (5) + add_koe 2-arg (4) + add_msg (3) build one row.
  executeSiglusMsgbkCommand(state, 5, ['Rikka'], [], scenes, 256);
  executeSiglusMsgbkCommand(state, 4, [201, 3], [], scenes, 256);
  executeSiglusMsgbkCommand(state, 3, ['こんにちは'], [], scenes, 256);
  assert.equal(state.backlog.length, 1);
  assert.deepEqual(state.backlog[0], {
    name: 'Rikka',
    text: [{text: 'こんにちは'}],
    voices: [{id: 201, character: 3}],
  });
  // add_koe 1-arg leaves character undefined; >=3 positional collapses to (0,-1).
  executeSiglusMsgbkCommand(state, 4, [202], [], scenes, 256);
  executeSiglusMsgbkCommand(state, 4, [203, 9, 999], [], scenes, 256);
  executeSiglusMsgbkCommand(state, 4, [], [], scenes, 256);
  assert.deepEqual(state.backlog[0].voices.slice(1), [
    {id: 202, character: undefined},
    {id: 0, character: -1},
    {id: 0, character: -1},
  ]);
  // Negative KOE id is a no-op and creates no row on a fresh state (js 0x680da3).
  const fresh = backlogState();
  executeSiglusMsgbkCommand(fresh, 4, [-7, 1], [], scenes, 256);
  assert.equal(fresh.backlog.length, 0);
  // Empty add_msg / add_namae are no-ops (0x65a85d / 0x680e50).
  executeSiglusMsgbkCommand(fresh, 3, [''], [], scenes, 256);
  executeSiglusMsgbkCommand(fresh, 5, [''], [], scenes, 256);
  assert.equal(fresh.backlog.length, 0);
  // Unknown named scene_name rejects; empty scene_name keeps current scene.
  executeSiglusMsgbkCommand(fresh, 3, ['boo', 'nowhere'], [0], scenes, 256);
  assert.equal(fresh.backlog.length, 0, 'unknown scene index -1 rejects (0x555bae js)');
  executeSiglusMsgbkCommand(fresh, 3, ['ok', ''], [0], scenes, 256);
  assert.equal(fresh.backlog.length, 1);
  executeSiglusMsgbkCommand(fresh, 3, ['ok2', 's01'], [0], scenes, 256);
  assert.equal(fresh.backlog[0].text.length, 2, 'scene lookup is case-insensitive');
  // go_next (2) reserves only after text exists; insert_msg (1) then opens a row.
  const seq = backlogState();
  executeSiglusMsgbkCommand(seq, 5, ['A'], [], scenes, 256);
  executeSiglusMsgbkCommand(seq, 2, [], [], scenes, 256);
  assert.equal(seq.historyNext, false, 'name-only slot does not reserve (0x680d62)');
  executeSiglusMsgbkCommand(seq, 3, ['line'], [], scenes, 256);
  executeSiglusMsgbkCommand(seq, 2, [], [], scenes, 256);
  assert.equal(seq.historyNext, true);
  executeSiglusMsgbkCommand(seq, 1, ['next'], [], scenes, 256);
  assert.equal(seq.backlog.length, 2);
  assert.equal(seq.historyNext, false);
  // no_save_flag named(2) drops the checkpoint binding of the mutated row.
  const pin = {id: 'pin'};
  seq.historyPoints.set(seq.backlog[1], pin);
  executeSiglusMsgbkCommand(seq, 3, ['more'], [], scenes, 256);
  assert.equal(seq.historyPoints.get(seq.backlog[1]), pin, 'ordinary add_msg carries the point');
  executeSiglusMsgbkCommand(seq, 3, ['x', 1], [2], scenes, 256);
  assert.equal(
    seq.historyPoints.get(seq.backlog[1]),
    undefined,
    'no_save_flag=1 drops the row point binding',
  );
  // clear (6) empties the ring, the pin and the reservation (0x555d14 case 6).
  seq.msgbackCurrentPoint = pin;
  seq.historyNext = true;
  executeSiglusMsgbkCommand(seq, 6, [], [], scenes, 256);
  assert.equal(seq.backlog.length, 0);
  assert.equal(seq.historyNext, false);
  assert.equal(seq.msgbackCurrentPoint, undefined);
  clearSiglusHistory(seq);
  assert.equal(seq.backlog.length, 0);

  // Image rows (pct_flag != 0, 0x680d62 / 0x5e408e) advance go_next_msg / insert_msg and never merge.
  const imgState = backlogState();
  appendSiglusHistory(
    imgState,
    {name: '', text: [{text: '', image: 'ch01', imageX: 0}], voices: []},
    256,
  );
  executeSiglusMsgbkCommand(imgState, 2, [], [], scenes, 256);
  assert.equal(imgState.historyNext, true, 'go_next_msg advances past image-only row (0x680d62)');
  imgState.historyNext = false;
  addSiglusHistory(imgState, {name: '', text: [{text: 'first line'}], voices: []}, false, 256);
  assert.equal(imgState.backlog.length, 2, 'text row never merges into an image row');
  const imgInsert = backlogState();
  appendSiglusHistory(
    imgInsert,
    {name: '', text: [{text: '', image: 'ch02', imageX: 12}], voices: []},
    256,
  );
  executeSiglusMsgbkCommand(imgInsert, 1, ['after image'], [], scenes, 256);
  assert.equal(imgInsert.backlog.length, 2, 'insert_msg opens a fresh row after an image row');
});

test('backlog: ring truncation, HISTORY_CNT validator and zero-capacity reservation (0x5e3ca0/0x69f2e7)', () => {
  assert.equal(siglusHistoryCapacity(cfg([])), 256, 'preset 256');
  assert.equal(siglusHistoryCapacity(cfg([['MSGBK.HISTORY_CNT', '0']])), 0, 'validator admits 0');
  assert.equal(siglusHistoryCapacity(cfg([['MSGBK.HISTORY_CNT', '1024']])), 1024);
  assert.equal(siglusHistoryCapacity(cfg([['MSGBK.HISTORY_CNT', '1025']])), 256);
  assert.equal(siglusHistoryCapacity(cfg([['MSGBK.HISTORY_CNT', '-1']])), 256);
  assert.equal(siglusHistoryCapacity(cfg([['MSGBK.HISTORY_CNT', 'abc']])), 256);
  assert.equal(
    siglusHistoryCapacity(cfg([['MSGBK.HISTORY_CNT', ' 42x']])),
    42,
    '%d prefix (0x6be110)',
  );
  assert.equal(
    siglusHistoryCapacity(cfg([['MSGBK.HISTORY_CNT', '4294967296']])),
    0,
    '%d int32 wrap to 0 stays in [0,1024]',
  );

  const state = backlogState();
  for (const name of ['a', 'b', 'c', 'd', 'e'])
    appendSiglusHistory(state, {name, text: [{text: name}], voices: []}, 3);
  assert.deepEqual(
    state.backlog.map((e) => e.name),
    ['c', 'd', 'e'],
    'full ring rotates the oldest row out (0x5e3cd3 tail wrap)',
  );

  // Zero capacity: native je at 0x5e3cb6 returns BEFORE clearing +0x158.
  const zero = backlogState({historyNext: true});
  appendSiglusHistory(zero, {name: 'x', text: [{text: 'x'}], voices: []}, 0);
  assert.equal(zero.backlog.length, 0);
  assert.equal(zero.historyNext, true, 'capacity 0 preserves the reservation flag');
  executeSiglusMsgbkCommand(zero, 3, ['lost'], [], ['S01'], 0);
  assert.equal(zero.backlog.length, 0, 'writes land in the void slot, ring stays empty');
  assert.equal(zero.historyNext, true);
});

test('backlog: INTERVAL recorder captures on the pre-increment counter (0x65a949)', () => {
  assert.equal(siglusMessageBackSaveInterval(undefined), 1, 'preset 1 (0x696350)');
  assert.equal(siglusMessageBackSaveInterval(cfg([['MESSAGE_BACK_SAVE.INTERVAL', '0']])), 1);
  assert.equal(siglusMessageBackSaveInterval(cfg([['MESSAGE_BACK_SAVE.INTERVAL', '-9']])), 1);
  assert.equal(siglusMessageBackSaveInterval(cfg([['MESSAGE_BACK_SAVE.INTERVAL', '4']])), 4);

  const every3 = cfg([['MESSAGE_BACK_SAVE.INTERVAL', '3']]);
  const s3 = backlogState();
  assert.deepEqual(
    Array.from({length: 7}, () => siglusShouldCaptureHistoryPoint(s3, every3)),
    [true, false, false, true, false, false, true],
    'counter 0 captures first; idiv precedes the +1 store (0x65a968/0x65a96d)',
  );
  assert.equal(s3.messageBackSaveCounter, 7);
  const every2 = cfg([['MESSAGE_BACK_SAVE.INTERVAL', '2']]);
  const s2 = backlogState();
  assert.deepEqual(
    Array.from({length: 4}, () => siglusShouldCaptureHistoryPoint(s2, every2)),
    [true, false, true, false],
  );
  const every1 = backlogState();
  assert.deepEqual(
    Array.from({length: 4}, () => siglusShouldCaptureHistoryPoint(every1, undefined)),
    [true, true, true, true],
    'INTERVAL=1 captures every page',
  );
});

test('backlog: save slice reindexes points and the current pin (0x65a905/0x69cd56)', () => {
  const mk = (name) => ({name, text: [{text: name}], voices: []});
  const entries = [mk('a'), mk('b'), mk('c'), mk('d')];
  const pB = {id: 'pb'};
  const pD = {id: 'pd'};
  const points = new WeakMap([
    [entries[1], pB],
    [entries[3], pD],
  ]);
  const sliceState = (cnt, pin) => ({
    backlog: entries,
    historyPoints: points,
    msgbackCurrentPoint: pin,
    game: {config: cfg([['MESSAGE_BACK_SAVE.CNT', String(cnt)]])},
  });
  const two = siglusSaveHistorySlice(sliceState(2, pD));
  assert.deepEqual(
    two.history.map((e) => e.name),
    ['c', 'd'],
    'CNT=2 keeps the last two rows',
  );
  assert.deepEqual(two.historyPoints, [[1, pD]], 'points reindex from the slice base');
  assert.equal(two.historyCurrentIndex, 1);

  const pinOutside = siglusSaveHistorySlice(sliceState(2, pB));
  assert.equal(pinOutside.historyCurrentIndex, -1, 'pin older than the slice is dropped');

  const zero = siglusSaveHistorySlice(sliceState(0, pD));
  assert.equal(zero.history.length, 0, 'CNT=0 (preset) stores no history (0x65a905 jle)');
  assert.deepEqual(zero.historyPoints, []);
  assert.equal(zero.historyCurrentIndex, -1);

  const attached = siglusAttachHistoryToSave(sliceState(9, pD), {title: 't'});
  attached.historyNext = true;
  const withNext = siglusAttachHistoryToSave(
    {...sliceState(9, pD), historyNext: true},
    {title: 't'},
  );
  assert.equal(withNext.historyNext, true);
  const withoutNext = siglusAttachHistoryToSave(sliceState(9, pD), {title: 't'});
  assert.equal(withoutNext.historyNext, undefined, 'false historyNext serializes as absent');
  assert.equal(attached.history.length, 4);
});

test('backlog: JSON save -> restore reproduces rows, points, pin and pause state exactly', async () => {
  const rows = [
    {
      name: 'Rikka',
      text: [{text: '漢字', ruby: 'かんじ'}, {text: '😀'}],
      voices: [{id: 101, character: 2}],
    },
    {name: 'A', text: [{text: 'b'.repeat(300)}], voices: []},
    {name: 'B', text: [{text: 'tail'}], voices: [{id: 102, character: -1}]},
  ];
  const points = rows.map((_, i) => ({id: `p${i}`, vm: {frames: [{scene: 'main'}]}}));
  const direct = backlogState({backlog: [...rows], historyNext: true});
  rows.forEach((row, i) => direct.historyPoints.set(row, points[i]));
  direct.msgbackCurrentPoint = points[2];

  const blob = JSON.parse(
    JSON.stringify(
      baseSaveBlob({
        history: rows,
        historyPoints: rows.map((_, i) => [i, points[i]]),
        historyCurrentIndex: 2,
        historyNext: true,
        messagePause: {
          readFlags: [{scene: 's01', flag: 7}],
          voices: [{id: 55, character: 2}],
        },
      }),
    ),
  );
  const {state: restored} = makeRestoreState();
  await siglusRestoreSave(restored, blob);

  assert.deepEqual(restored.backlog, direct.backlog, 'rows survive the JSON round trip');
  assert.equal(restored.historyNext, true);
  rows.forEach((_, i) => {
    assert.deepEqual(
      restored.historyPoints.get(restored.backlog[i]),
      points[i],
      `point ${i} rebinds to the restored row`,
    );
  });
  assert.equal(
    restored.msgbackCurrentPoint,
    restored.historyPoints.get(restored.backlog[2]),
    'current pin is the restored row-2 point object',
  );
  assert.deepEqual(restored.msgbackCurrentPoint, points[2]);
  assert.deepEqual(restored.pageReadFlags, [{scene: 's01', flag: 7}]);
  assert.deepEqual(restored.pageVoices, [{id: 55, character: 2}]);
  assert.equal(restored.pageAlreadyRead, false, 'flag 7 not yet in the global read set');
  // Restored pause state is copied, not aliased to the blob.
  restored.pageReadFlags.push({scene: 's01', flag: 8});
  restored.pageVoices.push({id: 56});
  assert.equal(blob.messagePause.readFlags.length, 1);
  assert.equal(blob.messagePause.voices.length, 1);

  // Advance both timelines identically; observable backlog state stays equal.
  const next = {name: 'C', text: [{text: 'next'}], voices: [{id: 103}]};
  addSiglusHistory(direct, next, true, 256);
  addSiglusHistory(restored, {...next}, true, 256);
  assert.deepEqual(restored.backlog, direct.backlog);

  // Slice from the restored state matches the direct slice.
  const sliceOf = (s) =>
    siglusSaveHistorySlice({
      backlog: s.backlog,
      historyPoints: s.historyPoints,
      msgbackCurrentPoint: s.msgbackCurrentPoint,
      game: {config: cfg([['MESSAGE_BACK_SAVE.CNT', '10']])},
    });
  const a = sliceOf(direct);
  const b = sliceOf(restored);
  assert.deepEqual(b.history, a.history);
  assert.deepEqual(
    b.historyPoints.map(([i, p]) => [i, p.id]),
    a.historyPoints.map(([i, p]) => [i, p.id]),
  );
  assert.equal(b.historyCurrentIndex, a.historyCurrentIndex);
});

test('backlog: restore trims over-capacity blobs and legacy blobs fall back to the last point', async () => {
  const rows = ['a', 'b', 'c'].map((name) => ({name, text: [{text: name}], voices: []}));
  const pC = {id: 'pc'};
  const trimmed = JSON.parse(
    JSON.stringify(
      baseSaveBlob({
        history: rows,
        historyPoints: [
          [0, {id: 'pa'}],
          [2, pC],
        ],
        historyCurrentIndex: 2,
      }),
    ),
  );
  const {state: small} = makeRestoreState([['MSGBK.HISTORY_CNT', '2']]);
  await siglusRestoreSave(small, trimmed);
  assert.deepEqual(
    small.backlog.map((e) => e.name),
    ['b', 'c'],
    'HISTORY_CNT=2 keeps the newest two restored rows',
  );
  assert.deepEqual(small.msgbackCurrentPoint, pC, 'pin survives reindexing');
  assert.equal(small.historyPoints.get(small.backlog[1]), small.msgbackCurrentPoint);

  const legacy = JSON.parse(
    JSON.stringify(
      baseSaveBlob({
        history: rows.slice(0, 2),
        historyPoints: [
          [0, {id: 'pa'}],
          [1, {id: 'pb'}],
        ],
        // no historyCurrentIndex (legacy slot)
      }),
    ),
  );
  const {state: legacyState} = makeRestoreState();
  await siglusRestoreSave(legacyState, legacy);
  assert.deepEqual(legacyState.msgbackCurrentPoint, {id: 'pb'}, 'legacy pin = last saved point');

  const legacyPause = {...legacy, messagePause: {readFlags: [], voices: []}};
  const {state: pauseState} = makeRestoreState();
  await siglusRestoreSave(pauseState, legacyPause);
  assert.equal(
    pauseState.msgbackCurrentPoint,
    undefined,
    'a continuation/message pause never pins the last row',
  );
});

test('slots: Gameexe count validators, %d wrap and unified addressing (0x69cc29/0x660cf0)', () => {
  const state = {
    game: {
      config: cfg([
        ['SAVE.CNT', '2'],
        ['QUICK_SAVE.CNT', '1'],
        ['END_SAVE.CNT', '1'],
      ]),
    },
  };
  assert.equal(siglusSaveCount(state, 'SAVE.CNT', 10, 10000), 2);
  assert.equal(siglusSaveCount(state, 'END_SAVE.CNT', 0, 1), 1);
  assert.equal(siglusSaveCount(state, 'SAVE.CNT', 10, 10000), 2);
  assert.equal(
    siglusSaveCount({game: {config: cfg([['SAVE.CNT', '10001']])}}, 'SAVE.CNT', 10, 10000),
    10,
    'over max retains preset',
  );
  assert.equal(
    siglusSaveCount({game: {config: cfg([['SAVE.CNT', 'abc']])}}, 'SAVE.CNT', 10, 10000),
    10,
    'parse failure retains preset',
  );
  assert.equal(
    siglusSaveCount({game: {config: cfg([['SAVE.CNT', '-1']])}}, 'SAVE.CNT', 10, 10000),
    10,
  );
  assert.equal(
    siglusSaveCount({game: {config: cfg([['END_SAVE.CNT', '2']])}}, 'END_SAVE.CNT', 0, 1),
    0,
    'END max 1',
  );
  assert.equal(
    siglusSaveCount({game: {config: cfg([['INNER_SAVE.CNT', '100']])}}, 'INNER_SAVE.CNT', 0, 100),
    100,
    'INNER max 100 (0x69cd12)',
  );
  assert.equal(
    siglusSaveCount({game: {config: cfg([['INNER_SAVE.CNT', '101']])}}, 'INNER_SAVE.CNT', 0, 100),
    0,
  );

  assert.equal(siglusParseConfigInt32('  +12x'), 12);
  assert.equal(siglusParseConfigInt32('  -3 '), -3);
  assert.equal(siglusParseConfigInt32('4294967296'), 0, 'int32 accumulator wraps (0x6be24c)');
  assert.equal(siglusParseConfigInt32('x'), undefined);
  assert.equal(siglusParseConfigInt32(''), undefined);
  assert.equal(siglusParseConfigInt32(undefined), undefined);

  const saves = new Map([
    [0, {title: 's0'}],
    [1, {title: 's1'}],
  ]);
  const quickSaves = new Map([[0, {title: 'q0'}]]);
  const endSaves = new Map([[0, {title: 'e0'}]]);
  const slotState = {...state, saves, quickSaves, endSaves};
  assert.deepEqual(siglusUnifiedSlot(slotState, 0), [saves, 0]);
  assert.deepEqual(siglusUnifiedSlot(slotState, 1), [saves, 1]);
  assert.deepEqual(
    siglusUnifiedSlot(slotState, 2),
    [quickSaves, 0],
    'quick range starts at SAVE.CNT',
  );
  assert.deepEqual(
    siglusUnifiedSlot(slotState, 3),
    [endSaves, 0],
    'end slot follows the quick range',
  );
  assert.equal(siglusUnifiedSlot(slotState, 4), undefined, 'abs >= total fails (0x660d76 jle)');
  assert.equal(siglusUnifiedSlot(slotState, -1), undefined);
  assert.equal(siglusSaveSlot(slotState, 3), endSaves.get(0));
  assert.equal(siglusSaveSlot(slotState, 4), undefined);
  assert.equal(siglusQuickSlotAt(slotState, 0), quickSaves.get(0));
  // Native quick forms add SAVE.CNT only: rel 1 lands on the unified end slot.
  assert.deepEqual(siglusQuickUnifiedSlot(slotState, 1), [endSaves, 0]);
  assert.deepEqual(siglusQuickUnifiedSlot(slotState, -1), [saves, 1]);
  assert.equal(siglusQuickUnifiedSlot(slotState, 2), undefined);
});

test('slots: newest scans honor timestamp/title order and the ranged-quick missing rule (0x6b2630/0x65d130)', () => {
  const state = {
    game: {
      config: cfg([
        ['SAVE.CNT', '3'],
        ['QUICK_SAVE.CNT', '3'],
      ]),
    },
  };
  const saves = new Map([
    [0, {timestamp: 5, title: 'a'}],
    [1, {timestamp: 9, title: 'b'}],
    [2, {timestamp: 9, title: 'c'}],
  ]);
  assert.equal(
    siglusNewestSlot(state, saves),
    2,
    'equal timestamps accept the later title (0x65c760)',
  );
  const reversed = new Map([
    [0, {timestamp: 5, title: 'a'}],
    [1, {timestamp: 9, title: 'z'}],
    [2, {timestamp: 9, title: 'a'}],
  ]);
  assert.equal(siglusNewestSlot(state, reversed), 1, 'smaller later title does not replace');
  const equalTitles = new Map([
    [0, {timestamp: 5, title: 'a'}],
    [1, {timestamp: 9, title: 'b'}],
    [2, {timestamp: 9, title: 'b'}],
  ]);
  assert.equal(
    siglusNewestSlot(state, equalTitles),
    2,
    'exact tie accepts the later slot (0x65c760)',
  );
  assert.equal(siglusNewestSlot(state, saves, 0, 2), 1, 'finite save scan stops at start+count');
  assert.equal(siglusNewestSlot(state, saves, 0, 0), -1);
  assert.equal(siglusNewestSlot(state, new Map()), -1);

  const quickSaves = new Map([
    [0, {timestamp: 1, title: 'q0'}],
    [2, {timestamp: 50, title: 'q2'}],
  ]);
  const quickState = {...state, saves, quickSaves};
  assert.equal(
    siglusNewestSlot(quickState, quickSaves, 0, Infinity, 3),
    2,
    'overall quick newest (0x6b26e0)',
  );
  // Ranged quick finite form returns the LAST MISSING relative slot (0x65d1d8 inverted test).
  assert.equal(siglusNewestSlot(quickState, quickSaves, 0, 3, 3), 1);
  quickState.quickSaves = new Map([
    [0, {timestamp: 1}],
    [1, {timestamp: 2}],
    [2, {timestamp: 3}],
  ]);
  assert.equal(
    siglusNewestSlot(quickState, quickState.quickSaves, 0, 3, 3),
    -1,
    'no missing slot in range',
  );
  quickState.quickSaves = new Map([[0, {timestamp: 1}]]);
  assert.equal(
    siglusNewestSlot(quickState, quickState.quickSaves, 0, 3, 3),
    2,
    'last missing slot wins',
  );
});

function makeSyscomState(configEntries = []) {
  const calls = {
    writes: [],
    loads: [],
    sounds: [],
    confirmOk: true,
    confirms: 0,
    overwriteOk: true,
    overwrites: [],
  };
  const state = {
    game: {
      config: cfg(configEntries),
      pack: {sceneNames: ['s01'], commandNames: []},
      saveKey: 'bkq',
      appendDir: 'appd',
      appendName: 'appn',
    },
    saves: new Map(),
    quickSaves: new Map(),
    endSaves: new Map(),
    innerSaves: new Map(),
    savePoint: {
      title: 'cp1',
      comment: 'c0',
      message: {text: [{text: 'hello'}]},
      history: [{name: 'A', text: [{text: 'a'}], voices: []}],
    },
    root: {dataset: {}},
    pages: 7,
    dialogConfirmEnabled: true,
    loadConfirm: async () => {
      calls.confirms++;
      return calls.confirmOk;
    },
    saveOverwriteConfirm: async (slot) => {
      calls.overwrites.push(slot);
      return calls.overwriteOk;
    },
    writeSlot: async (slots, slot, save) => {
      calls.writes.push([slots, slot]);
      slots.set(slot, save);
    },
    playSystemSound: async (id) => {
      calls.sounds.push(id);
    },
    loadSave: (save) => {
      calls.loads.push(save);
      return 0;
    },
    vm: {returnFromHostScene() {}, assign() {}},
    systemCallActive: false,
    pendingLoadSound: false,
    pendingLoadWipe: false,
    backlog: [],
    historyPoints: new WeakMap(),
    historyOpen: false,
    historyTarget: undefined,
    historyTargetPoint: undefined,
    msgbackCurrentPoint: undefined,
    readSkipEnabled: false,
    pageAlreadyRead: false,
    skipUnreadOverride: undefined,
    options: new Map([['SKIP_UNREAD_MESSAGE_ONOFF', true]]),
    syscomMenus: {READ_SKIP: [true, true]},
    audio: {effectStart() {}, setVoiceDuck() {}, voiceStart() {}},
    lastKoeNo: -1,
    lastKoeChar: -1,
    voiceSpeedSwitches: [false, false, false],
    voiceSpeedRate: 100,
    saveTitle: '',
  };
  const cmd = (member, args) =>
    siglusSyscomCommand(state, member, {path: [63, member], args, named: []});
  return {state, calls, cmd};
}

test('syscom: save/quick roundtrips, slot limits, comment and SE preservation (0x66bc70/0x66bf30)', async () => {
  const {state, calls, cmd} = makeSyscomState([
    ['SAVE.CNT', '2'],
    ['QUICK_SAVE.CNT', '1'],
    ['END_SAVE.CNT', '1'],
  ]);
  assert.equal(await cmd(68, []), 2, 'syscom 68 reads SAVE.CNT (0x56b151)');
  assert.equal(await cmd(168, []), 1, 'syscom 168 reads QUICK_SAVE.CNT (0x56b167)');

  state.saves.set(0, {title: 'old', comment: 'keep-me'});
  assert.equal(await cmd(249, [0, 0, 1]), 1);
  assert.equal(state.saves.get(0).title, 'cp1');
  assert.equal(state.saves.get(0).comment, 'keep-me', 'overwrite preserves the slot comment');
  assert.equal(typeof state.saves.get(0).timestamp, 'number');
  assert.equal(state.root.dataset.savedPage, '7');
  assert.deepEqual(calls.sounds, [4], 'se_flag plays SE.004');

  // Overwrite decline: confirm arg + dialog flag + existing slot + IDNO.
  calls.overwriteOk = false;
  assert.equal(await cmd(249, [0, 1, 1]), 0);
  assert.equal(state.saves.get(0).title, 'cp1', 'declined overwrite leaves the slot intact');
  assert.deepEqual(calls.sounds, [4], 'no SE on decline');
  calls.overwriteOk = true;

  // Unified bounds: abs 4 is past SAVE(2)+QUICK(1)+END(1).
  assert.equal(await cmd(249, [4, 0, 0]), 0);
  assert.equal(await cmd(249, [-1, 0, 0]), 0);
  assert.equal(state.saves.has(4), false);

  // Quick form adds SAVE.CNT (0x66bf7f): rel 0 -> quick 0; rel 1 -> unified end slot.
  assert.equal(await cmd(18, [0, 0, 0]), 1);
  assert.equal(state.quickSaves.get(0).title, 'cp1');
  assert.equal(await cmd(18, [1, 0, 0]), 1);
  assert.equal(state.endSaves.get(0).title, 'cp1', 'quick rel 1 overflows into the end range');
  assert.equal(await cmd(18, [2, 0, 0]), 0, 'quick rel 2 is out of the unified total');

  // Existence/title readers follow the same addressing (69/169, 78/179).
  assert.equal(await cmd(69, [2]), 1);
  assert.equal(await cmd(169, [0]), Number(Boolean(state.quickSaves.get(0))));
  assert.equal(await cmd(78, [2]), 'cp1');
  assert.equal(await cmd(179, [0]), 'cp1');
  assert.equal(await cmd(69, [9]), 0);
});

test('syscom: quick rotation via newest/missing scans (0x6b26e0/0x65d130)', async () => {
  const {state, cmd} = makeSyscomState([
    ['SAVE.CNT', '10'],
    ['QUICK_SAVE.CNT', '3'],
  ]);
  state.quickSaves.set(0, {timestamp: 100, title: 'q0'});
  state.quickSaves.set(1, {timestamp: 300, title: 'q1'});
  state.quickSaves.set(2, {timestamp: 200, title: 'q2'});
  assert.equal(await cmd(170, [0]), 1, 'overall quick newest is slot 1');
  assert.equal(await cmd(170, [0, 3]), -1, 'finite ranged quick: no missing slot');
  state.quickSaves.delete(1);
  assert.equal(await cmd(170, [0, 3]), 1, 'finite ranged quick returns the missing slot');
  assert.equal(await cmd(170, [0]), 2, 'overall quick newest after delete');
  // Script rotation writes the missing slot through quick_save (18).
  assert.equal(await cmd(18, [1, 0, 0]), 1);
  assert.equal(state.quickSaves.get(1).title, 'cp1');
});

test('syscom: inner_save isolation and bounds (0x56aeaf) plus end_save/end_load (0x66c370/0x66c480)', async () => {
  const {state, calls, cmd} = makeSyscomState([
    ['INNER_SAVE.CNT', '2'],
    ['END_SAVE.CNT', '0'],
  ]);
  assert.equal(await cmd(271, [0, 1]), 0, 'END_SAVE.CNT=0 rejects end_save');
  assert.equal(await cmd(269, [0, 0, 0]), 0, 'END_SAVE.CNT=0 rejects end_load');
  assert.equal(state.endSaves.size, 0);

  assert.equal(await cmd(272, [1]), 1, 'inner_save always returns 1 (0x56af75)');
  assert.equal(state.innerSaves.get(1).title, 'cp1');
  state.savePoint.title = 'mutated-later';
  assert.equal(
    state.innerSaves.get(1).title,
    'cp1',
    'inner copy is isolated from savePoint rebinding',
  );
  assert.equal(await cmd(272, [2]), 1, 'out-of-range inner_save still returns 1');
  assert.equal(state.innerSaves.has(2), false, 'INNER_SAVE.CNT=2 bounds valid indexes to 0..1');
  assert.equal(await cmd(272, [-1]), 1);
  assert.equal(await cmd(275, [1]), 1, 'inner exist');
  assert.equal(await cmd(275, [2]), 0);

  assert.equal(await cmd(274, [1, 0]), 1, 'inner copy (0x56afdf) returns 1');
  assert.equal(state.innerSaves.get(0).title, 'cp1');
  assert.equal(await cmd(276, [1]), 1, 'inner delete returns 1');
  assert.equal(await cmd(275, [1]), 0);

  // inner_load decline: arg1 confirm + dialog flag + IDNO cancels before load (0x66c5cf).
  calls.confirmOk = false;
  assert.equal(await cmd(273, [0, 1, 1, 1]), 0);
  assert.equal(calls.loads.length, 0);
  assert.equal(state.pendingLoadSound, false);
  calls.confirmOk = true;
  assert.equal(await cmd(273, [0, 1, 1, 1]), 1);
  assert.equal(calls.loads.length, 1);
  assert.equal(calls.loads[0], state.innerSaves.get(0));
  assert.equal(state.pendingLoadSound, true, 'arg2 is the SE flag');
  assert.equal(state.pendingLoadWipe, true, 'arg3 is the wipe flag');

  const end = makeSyscomState([
    ['SAVE.CNT', '10'],
    ['QUICK_SAVE.CNT', '3'],
    ['END_SAVE.CNT', '1'],
  ]);
  assert.equal(await end.cmd(270, [-1]), 0, 'end exist probes SAVE+QUICK-1 unified (0x56be0b)');
  assert.equal(await end.cmd(271, [0, 1]), 1);
  assert.equal(end.state.endSaves.get(0).title, 'cp1');
  assert.deepEqual(end.calls.sounds, [4], 'end_save plays SE.004 on se_flag (0x66c415 gate)');
  assert.equal(await end.cmd(270, [0]), 1);

  end.calls.confirmOk = false;
  assert.equal(await end.cmd(269, [1, 1, 0]), 0, 'end_load IDNO cancels (0x66c4f4)');
  assert.equal(end.calls.loads.length, 0);
  end.calls.confirmOk = true;
  assert.equal(await end.cmd(269, [1, 1, 1]), 0);
  assert.equal(end.calls.loads.length, 1);
  assert.equal(end.calls.loads[0], end.state.endSaves.get(0), 'end_load loads slot 0');

  // End overwrite decline (0x66c415) keeps the previous end save.
  end.calls.overwriteOk = false;
  const before = end.state.endSaves.get(0);
  assert.equal(await end.cmd(271, [1, 0]), 0);
  assert.equal(end.state.endSaves.get(0), before);
});

test('syscom: msg_back_load confirm gate, equality no-op and pin advance (0x66c750)', async () => {
  const {state, calls, cmd} = makeSyscomState();
  const target = {title: 'hist'};
  const point = {id: 'hp'};
  assert.equal(await cmd(310, [0, 1, 1]), 0, 'no history target returns 0');
  assert.equal(state.pendingLoadSound, false);

  state.historyTarget = target;
  state.historyTargetPoint = point;
  state.msgbackCurrentPoint = point;
  assert.equal(await cmd(310, [1, 1, 1]), 1, 'already-current snapshot is a no-op returning 1');
  assert.equal(calls.loads.length, 0);
  assert.equal(calls.confirms, 0, 'equality check precedes the prompt (0x66c7e6)');
  assert.equal(state.pendingLoadSound, false);

  state.msgbackCurrentPoint = {id: 'other'};
  calls.confirmOk = false;
  assert.equal(await cmd(310, [1, 1, 1]), 1, 'IDNO cancel still reports handled (0x56db0f)');
  assert.equal(calls.loads.length, 0, 'declined confirm performs no load');
  assert.equal(state.pendingLoadSound, false, 'no SE flag queued on cancel');
  assert.notEqual(state.msgbackCurrentPoint, point, 'pin does not advance on cancel');

  calls.confirmOk = true;
  assert.equal(await cmd(310, [1, 1, 1]), 1);
  assert.equal(calls.loads.length, 1);
  assert.equal(calls.loads[0], target);
  assert.equal(state.pendingLoadSound, true, 'arg1 queues SE.005 at load');
  assert.equal(state.pendingLoadWipe, true, 'arg2 queues the load wipe');
  assert.equal(state.msgbackCurrentPoint, point, 'loaded point becomes current');

  // arg0=0 or dialog flag off skips the prompt entirely.
  const confirmsBefore = calls.confirms;
  state.msgbackCurrentPoint = {id: 'other2'};
  assert.equal(await cmd(310, [0, 0, 0]), 1);
  assert.equal(calls.confirms, confirmsBefore, 'arg0=0 never prompts (test bl 0x66c7f2)');
  state.msgbackCurrentPoint = {id: 'other3'};
  state.dialogConfirmEnabled = false;
  calls.confirmOk = false;
  assert.equal(await cmd(310, [1, 0, 0]), 1);
  assert.equal(calls.confirms, confirmsBefore, '+0x19b off never prompts');
  assert.equal(calls.loads.length, 3);
});

test('syscom: READ_SKIP menu setters gate the runtime read-skip byte (0x56a21d/0x66b750)', async () => {
  const {state, cmd} = makeSyscomState();
  assert.equal(await cmd(201, []), 0);
  assert.equal(await cmd(200, [1]), 0);
  assert.equal(state.readSkipEnabled, true, 'available read-skip can be enabled (200)');
  assert.equal(await cmd(201, []), 1);
  // Disabling the menu (202 setter) re-clears the byte through the 0x56a1f3 gate.
  assert.equal(await cmd(202, [0]), 0);
  assert.equal(state.readSkipEnabled, false);
  // Availability = exist && enable && (alreadyRead || unreadOverride || unreadOption):
  // with the unread-skip option off, only an already-read page enables it.
  state.syscomMenus.READ_SKIP = [true, true];
  state.options.set('SKIP_UNREAD_MESSAGE_ONOFF', false);
  state.pageAlreadyRead = false;
  assert.equal(await cmd(200, [1]), 0);
  assert.equal(state.readSkipEnabled, false, 'unread page without unread-skip stays unavailable');
  assert.equal(await cmd(201, []), 0);
  state.pageAlreadyRead = true;
  assert.equal(await cmd(200, [1]), 0);
  assert.equal(state.readSkipEnabled, true, 'already-read page enables read-skip');
  assert.equal(await cmd(201, []), 1);
});

test('history: open -> voice replay -> jump to an earlier entry -> sliced target (0x6348d4/0x66c750)', async () => {
  const entries = [
    {
      name: 'Rikka',
      text: [{text: 'one'}],
      voices: [{id: 101, character: 2}, {id: 999, character: 1}, {id: 102}],
    },
    {name: 'A', text: [{text: 'two'}], voices: []},
    {name: 'B', text: [{text: 'three'}], voices: [{id: 103, character: 0}]},
  ];
  const points = entries.map((_, i) => ({
    id: `hp${i}`,
    version: 1,
    vm: {frames: [{scene: 'main', line: i, pc: 0}], globals: [], ints: [], system: []},
    stage: [],
    message: {index: 0, text: [{text: `m${i}`}], textColors: []},
    cast: [],
    speed: 0,
    title: `t${i}`,
    waitsForInput: true,
    controls: {},
  }));
  const events = [];
  const state = {
    game: {config: cfg([]), saveKey: 'bkq', pack: {sceneNames: [], commandNames: []}},
    backlog: [...entries],
    historyPoints: new WeakMap(entries.map((e, i) => [e, points[i]])),
    msgbackCurrentPoint: points[2],
    scriptMsgBackDisabled: false,
    readSkipEnabled: true,
    autoEnabled: true,
    historyOpen: false,
    replayGeneration: 0,
    controller: new AbortController(),
    audio: {
      stop: (channel) => events.push(`stop:${channel}`),
      waitForEnd: async (channel) => {
        events.push(`wait:${channel}`);
      },
    },
    playVoiceSafe: async (id, channel, character) => {
      events.push(`play:${id}:${channel}:${character}`);
      return id !== 999;
    },
    loadAvailable: () => true,
    timeStopped: false,
    display: {
      setScenePaused: (v) => events.push(`paused:${v}`),
      stage: {style: {cursor: 'wait'}},
      showHistory: async (shown, play, canJump) => {
        events.push(
          `jumpable:${canJump(entries[0])},${canJump({name: 'x', text: [], voices: []})}`,
        );
        play(entries[0], -1);
        await flushMicrotasks();
        return entries[1];
      },
    },
    callSystemScene: async (key) => {
      events.push(`loadcall:${key}`);
      await siglusSyscomCommand(state, 310, {path: [63, 310], args: [0, 1, 1], named: []});
    },
    loadSave: (save) => {
      events.push(`loadsave:${save.historyCurrentIndex}:${state.msgbackCurrentPoint?.id}`);
      state.loadedSave = save;
    },
    vm: {returnFromHostScene() {}},
    systemCallActive: false,
    pendingLoadSound: false,
    pendingLoadWipe: false,
  };
  // Second opening (after LOAD_CALL handling) closes immediately.
  const firstShow = state.display.showHistory;
  let shows = 0;
  state.display.showHistory = async (...args) => {
    shows++;
    if (shows > 1) return undefined;
    return firstShow(...args);
  };

  await siglusOpenHistory(state);

  assert.equal(state.readSkipEnabled, false, 'opening disables read-skip (0x6348d4)');
  assert.equal(state.autoEnabled, false, 'opening disables auto');
  assert.deepEqual(
    events.filter((e) => e.startsWith('jumpable')),
    ['jumpable:true,false'],
    'only checkpointed rows can jump',
  );
  assert.deepEqual(
    events.filter((e) => e.startsWith('play:') || e.startsWith('wait:') || e.startsWith('stop:')),
    [
      'stop:voice',
      'play:101:history-voice:2',
      'wait:history-voice',
      'play:999:history-voice:1',
      'play:102:history-voice:undefined',
      'wait:history-voice',
      'stop:history-voice',
      'stop:history-voice',
    ],
    'voices replay sequentially on history-voice; a failed voice skips its wait; each open finally stops the channel',
  );
  assert.ok(events.includes('loadcall:MSGBK.LOAD_CALL'));
  assert.ok(events.includes('loadsave:1:hp1'), 'target point is pinned before the load queues');
  assert.equal(state.loadedSave.history.length, 2, 'jump slices the backlog at the target row');
  assert.deepEqual(state.loadedSave.history, entries.slice(0, 2));
  assert.equal(state.loadedSave.historyCurrentIndex, 1);
  assert.deepEqual(state.loadedSave.historyPoints, [
    [0, points[0]],
    [1, points[1]],
  ]);
  assert.equal(state.msgbackCurrentPoint, points[1]);
  assert.equal(state.historyTarget, undefined, 'history target clears after LOAD_CALL');
  assert.equal(state.historyTargetPoint, undefined);
  assert.equal(state.display.stage.style.cursor, 'wait', 'cursor restored on close');
  assert.equal(state.historyOpen, false);

  // The sliced target restores into a fresh state at the jumped row.
  const blob = JSON.parse(JSON.stringify(state.loadedSave));
  const {state: fresh} = makeRestoreState();
  await siglusRestoreSave(fresh, blob);
  assert.deepEqual(fresh.backlog, entries.slice(0, 2));
  assert.equal(fresh.msgbackCurrentPoint.id, 'hp1');
  // Advancing forward again appends after the jump point, like direct play to row 2.
  addSiglusHistory(fresh, entries[2], true, 256);
  assert.deepEqual(fresh.backlog, entries, 'jump + advance reproduces the direct-play backlog');
});

test('history: open is a no-op when script-disabled or empty (0x6348d4)', async () => {
  let shows = 0;
  const mk = (extra) => ({
    game: {config: cfg([]), pack: {sceneNames: [], commandNames: []}},
    backlog: [{name: 'A', text: [{text: 'a'}], voices: []}],
    readSkipEnabled: true,
    autoEnabled: true,
    controller: new AbortController(),
    audio: {stop() {}, waitForEnd: async () => {}},
    display: {
      setScenePaused() {},
      stage: {style: {}},
      showHistory: async () => {
        shows++;
      },
    },
    ...extra,
  });
  const disabled = mk({scriptMsgBackDisabled: true});
  await siglusOpenHistory(disabled);
  assert.equal(shows, 0);
  assert.equal(disabled.readSkipEnabled, true, 'disabled open leaves toggles untouched');

  const empty = mk({backlog: []});
  await siglusOpenHistory(empty);
  assert.equal(shows, 0);
});

test('read flags: debounced flush persists [scene, flags] and reloads identically', async (t) => {
  installLocalStorage(t);
  t.mock.timers.enable({apis: ['setTimeout']});
  const state = {
    game: {saveKey: 'bk-read'},
    readFlags: new Map([
      ['s01', new Set([1, 2])],
      ['s02', new Set([9])],
    ]),
    readFlagsDirty: false,
    readFlagsTimer: undefined,
  };
  siglusScheduleReadFlagsFlush(state);
  const timer = state.readFlagsTimer;
  assert.equal(state.readFlagsDirty, true);
  siglusScheduleReadFlagsFlush(state);
  assert.equal(state.readFlagsTimer, timer, 'second schedule keeps the pending timer');
  t.mock.timers.tick(1499);
  assert.equal(globalThis.localStorage.getItem('bk-read:read'), null, 'no write before 1500ms');
  t.mock.timers.tick(1);
  assert.deepEqual(JSON.parse(globalThis.localStorage.getItem('bk-read:read')), [
    ['s01', [1, 2]],
    ['s02', [9]],
  ]);
  assert.equal(state.readFlagsDirty, false);
  assert.equal(state.readFlagsTimer, undefined);

  // A manual flush cancels the pending timer and is a no-op when clean.
  state.readFlags.get('s01').add(3);
  siglusScheduleReadFlagsFlush(state);
  siglusFlushReadFlags(state);
  assert.deepEqual(JSON.parse(globalThis.localStorage.getItem('bk-read:read'))[0], [
    's01',
    [1, 2, 3],
  ]);
  const writesBefore = globalThis.localStorage.getItem('bk-read:read');
  siglusFlushReadFlags(state);
  assert.equal(globalThis.localStorage.getItem('bk-read:read'), writesBefore);
  t.mock.timers.tick(5000);
  assert.equal(
    globalThis.localStorage.getItem('bk-read:read'),
    writesBefore,
    'cancelled timer never refires',
  );

  // Reload: the player constructor parse rebuilds the same map shape.
  const reloaded = new Map(
    JSON.parse(globalThis.localStorage.getItem('bk-read:read')).map(([scene, flags]) => [
      scene,
      new Set(flags),
    ]),
  );
  assert.deepEqual([...reloaded.get('s01')], [1, 2, 3]);
  assert.deepEqual([...reloaded.get('s02')], [9]);
  t.mock.timers.reset();
});
