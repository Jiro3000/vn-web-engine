import assert from 'node:assert/strict';
import test from 'node:test';
import {executeSiglusBgmCommand, waitSiglusAudio} from '../dist/engines/siglus/audio-dispatch.js';
import {siglusDispatchCommand} from '../dist/engines/siglus/command-router.js';
import {effectiveMouseCursor, updateMouseCursor} from '../dist/engines/siglus/cursor-shortcuts.js';
import {siglusEditBox} from '../dist/engines/siglus/display-ui.js';
import {executeSiglusCounterCommand} from '../dist/engines/siglus/frame-actions.js';
import {
  createSiglusMouseKeyState,
  readSiglusMouseButtonState,
  sampleSiglusMouseKeys,
} from '../dist/engines/siglus/input-state.js';
import {siglusStageMwndCommand} from '../dist/engines/siglus/mwnd-commands.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {
  siglusMessageButtonList,
  siglusProperty,
  siglusUpdateMessageButton,
} from '../dist/engines/siglus/object-properties.js';
import {siglusEditboxCommand, siglusEditboxCount} from '../dist/engines/siglus/system-commands.js';
import {SiglusVm} from '../dist/engines/siglus/vm.js';

// Unit + interaction coverage for the 49 previously untested entries on the
// stage.mwnd (33), jump (cmd:4), return (cmd:3), bgm (42.18/42.14), mouse
// (46.7.6/46.7.5/46.7.1/46.6.5), editbox (97.-1.*.1/.2/.6) and counter
// (40.-1.*.2/.3/.6/.9/.11) surfaces. Native references are against Anemoi
// SiglusEngine.exe 1.1.141.3:
//   stage.mwnd dispatcher 0x566580 -> receiver 0x553d50 -> element dispatcher
//     0x553e80 (92-entry jump table 0x555520; ops 30/53 child-object delegation
//     at 0x55516a/0x555146 into receiver 0x559200, op 32 button receiver at
//     0x555122 into 0x559200, button child-region lookup 0x55ce70)
//   object receiver 0x559200 / object dispatcher 0x5593a0 (JT 0x55ca08:
//     35=0x55abc3 free, 38=0x55abed create, 48=0x55972b set_pos,
//     49=0x559a25 set_scale, 52=0x55c352 frame_action, 54=0x5596ce x_rep,
//     63=0x5596ed y_rep, 113=0x55a350 y_rep_eve, 174=0x55bad2 type)
//   object properties 0x55947d..0x55a25e (visible/mask etc)
//   global dispatcher 0x54fc20 (return JT[3]=0x550b7c, jump JT[4]=0x550be9,
//     bgm JT[42]=0x5504cb -> 0x563ce0, mouse JT[46]=0x5507e1 -> 0x552e20,
//     editbox case 0x61 at 0x5503b4 -> 0x553860/0x553680,
//     counter JT[40]=0x54ffa1 -> 0x55ff80/0x560090 counter dispatcher)
//   counter dispatcher 0x560090 (0=set leaf 0x5c9290, 1=get leaf 0x5c91e0,
//     2=reset, 3=start, 6/8=wait, 9=start_real, 10/11 start_frame[_real])
//   editbox element dispatcher 0x553680 (0 create, 1 destroy, 2 set_text,
//     3 get_text, 4 enter, 5 escape, 6 focus, 7 clear result)

const i32 = (value) => [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, value >>> 24];
const vmPush = (form, value) => [0x02, ...i32(form), ...i32(value)];
const vmPushInt = (value) => vmPush(10, value);
const vmPushStr = (index) => vmPush(20, index);
const vmElm = (...segments) => [0x08, ...segments.flatMap((s) => vmPushInt(s))];
function vmEncodeArgList(forms) {
  const out = [...i32(forms.length)];
  for (let i = forms.length - 1; i >= 0; i--) {
    const f = forms[i];
    if (Array.isArray(f)) out.push(...i32(-1), ...vmEncodeArgList(f));
    else out.push(...i32(f));
  }
  return out;
}
function vmCmd(alId, forms, namedIds, retForm) {
  return [
    0x30,
    ...i32(alId),
    ...vmEncodeArgList(forms),
    ...i32(namedIds.length),
    ...namedIds.toReversed().flatMap(i32),
    ...i32(retForm),
  ];
}
function vmScene(name, code, strings = [], entries = [0]) {
  return {
    name,
    code: Uint8Array.from(code),
    strings,
    labels: {},
    entries,
    properties: [],
    commands: [],
    commandNames: [],
  };
}
function makeVm(scenes, sceneNames, options = {}) {
  const props = new Map();
  const commandPaths = [];
  const pack = {
    sceneNames,
    properties: [],
    propertyNames: [],
    commands: [],
    commandNames: [],
    commandScenes: [],
    scene: (name) => scenes[name],
    label: () => undefined,
  };
  const vm = new SiglusVm(
    pack,
    {
      command: async (command) => {
        commandPaths.push(command.path.join('.'));
        return 0;
      },
      property: (p, v) => {
        if (p[0] === 83) return undefined;
        const key = p.join('.');
        if (v !== undefined) props.set(key, v);
        return props.get(key);
      },
      message: () => {},
      trace: () => {},
      resetStageForMenu: () => {},
    },
    new AbortController().signal,
    options.menu,
  );
  return {vm, props, commandPaths};
}
const vmStoreInt = (slot, value) => [
  ...vmElm(25, -1, slot),
  ...vmPushInt(value),
  0x20,
  ...i32(13),
  ...i32(10),
  ...i32(1),
];

// --- cmd:3 / cmd:4 (VM scene jump/return stack cleanup) ----------------------

test('cmd:3 return forms and stack cleanup (0x550b7c / 0x550b99 / 0x550bc2, leaves 0x66c9a0 / 0x66b3d0)', async () => {
  const returnNoArgs = {path: [3], args: [], named: []};
  const returnSceneOnly = {path: [3], args: ['other'], named: []};
  const returnSceneEntry = {path: [3], args: ['other', 1], named: []};
  const menu = vmScene('menu', [0x16, ...vmStoreInt(0, 111), 0x16], [], [0, 1]);
  const otherStore0 = vmStoreInt(0, 333);
  const otherStore1 = vmStoreInt(0, 222);
  const other = vmScene(
    'other',
    [...otherStore0, 0x16, ...otherStore1, 0x16],
    [],
    [0, otherStore0.length + 1],
  );
  const options = {menu: {scene: 'menu', entry: 1}};

  // Form 0: no args returns to the configured menu scene/entry (0x66c9a0).
  const main0 = vmScene('main', [...vmElm(3), ...vmCmd(0, [], [], 0), 0x16]);
  const run0 = makeVm({main: main0, menu, other}, ['main', 'menu', 'other'], options);
  await run0.vm.run('main', 0);
  assert.equal(run0.props.get('25.-1.0'), 111, 'form 0 lands on menu entry 1');
  assert.deepEqual(run0.commandPaths, [], 'cmd:3 handled by VM, never host-delegated');
  assert.ok(returnNoArgs.path.length === 1);

  // Form 1 (scene only) defaults entry to 0 (0x550b99 lookup with edx=0).
  const main1 = vmScene(
    'main',
    [...vmElm(returnSceneOnly.path[0]), ...vmPushStr(0), ...vmCmd(0, [20], [], 0), 0x16],
    ['other'],
  );
  const run1 = makeVm({main: main1, menu, other}, ['main', 'menu', 'other'], options);
  await run1.vm.run('main', 0);
  assert.equal(run1.props.get('25.-1.0'), 333, 'form 1 lands on other entry 0');
  assert.deepEqual(run1.commandPaths, []);

  // Form 2 (scene, entry) uses arg1 entry (0x550bd9 disp +0x16c).
  const main2 = vmScene(
    'main',
    [
      ...vmElm(3),
      ...vmPushStr(0),
      ...vmPushInt(returnSceneEntry.args[1]),
      ...vmCmd(0, [20, 10], [], 0),
      0x16,
    ],
    ['other'],
  );
  const run2 = makeVm({main: main2, menu, other}, ['main', 'menu', 'other'], options);
  await run2.vm.run('main', 0);
  assert.equal(run2.props.get('25.-1.0'), 222, 'form 2 lands on other entry 1');
  assert.deepEqual(run2.commandPaths, []);

  // Nested label call: cmd:3 from a callee aborts the whole call stack, drops
  // the caller tail, and starts the target scene cleanly.
  const nestedTarget = vmScene('nested', [...vmStoreInt(0, 444), 0x16], []);
  const sub = vmScene(
    'sub',
    [0x09, ...vmElm(3), ...vmPushStr(0), ...vmCmd(0, [20], [], 0), ...vmStoreInt(1, 999), 0x16],
    ['nested'],
  );
  // main calls label entry 1 of label's own scene via GO_SUB (op19) then stores
  // a marker only if the callee unexpectedly returned normally.
  const callerScene = vmScene(
    'caller',
    [
      0x13,
      ...i32(0), // label index 0 (patched below via labels table)
      ...i32(0), // arg count
      ...vmStoreInt(2, 777),
      0x16,
      ...sub.code,
    ],
    ['nested'],
  );
  callerScene.labels[0] = sub.code.length;
  const subWithLabel = vmScene('caller', callerScene.code, ['nested']);
  // Build a callee frame using a label at the end of caller. Replace the
  // pseudo sub's CALL into cmd:3 with explicit nested scene strings.
  const nestedMainCode = [
    ...vmElm(3),
    ...vmPushStr(0),
    ...vmCmd(0, [20], [], 0),
    ...vmStoreInt(1, 999),
    0x16,
  ];
  subWithLabel.code = Uint8Array.from([
    // 0x13 GO_SUB label 0 (no args), then marker store, then end.
    0x13,
    ...i32(0),
    ...i32(0),
    ...vmStoreInt(2, 777),
    0x16,
    ...nestedMainCode,
  ]);
  subWithLabel.labels = {0: subWithLabel.code.length - nestedMainCode.length};
  const runNested = makeVm(
    {caller: subWithLabel, nested: nestedTarget},
    ['caller', 'nested'],
    options,
  );
  await runNested.vm.run('caller', 0);
  assert.equal(runNested.props.get('25.-1.0'), 444, 'nested return starts target scene');
  assert.equal(runNested.props.get('25.-1.1'), undefined, 'callee tail after cmd:3 is dropped');
  assert.equal(runNested.props.get('25.-1.2'), undefined, 'caller tail after cmd:3 is dropped');
  assert.deepEqual(runNested.commandPaths, []);
});

test('cmd:4 jump tail-replaces the frame, binds parameters, and preserves the caller stack (0x550be9 / 0x6697a0)', async () => {
  const jumpCommand = {path: [4], args: ['target', 1, 777], named: []};
  const readL0 = [
    ...vmElm(25, -1, 0),
    ...vmElm(83, 0, -1, 0),
    0x05,
    0x20,
    ...i32(13),
    ...i32(10),
    ...i32(1),
  ];
  const mainCode = [
    ...vmElm(jumpCommand.path[0]),
    ...vmPushStr(0),
    ...vmPushInt(jumpCommand.args[1]),
    ...vmPushInt(jumpCommand.args[2]),
    ...vmCmd(0, [20, 10, 10], [], 10),
    ...vmStoreInt(1, 111),
    0x16,
  ];
  const main = vmScene('main', mainCode, ['target'], [0]);
  const target = vmScene('target', [0x16, ...readL0, 0x16], [], [0, 1]);
  const run = makeVm({main, target}, ['main', 'target']);
  await run.vm.run('main', 0);
  assert.equal(run.props.get('25.-1.0'), 777, 'jump binds int parameters into target L list');
  assert.equal(run.props.get('25.-1.1'), undefined, 'tail after cmd:4 never runs');
  assert.deepEqual(run.commandPaths, []);

  // Form 0/1-equivalent single-scene jump defaults entry to 0.
  const jumpSceneOnly = {path: [4], args: ['zero'], named: []};
  const zero = vmScene('zero', [...vmStoreInt(0, 555), 0x16], [], [0]);
  const mainZero = vmScene(
    'main',
    [
      ...vmElm(jumpSceneOnly.path[0]),
      ...vmPushStr(0),
      ...vmCmd(0, [20], [], 0),
      ...vmStoreInt(1, 999),
      0x16,
    ],
    ['zero'],
  );
  const runZero = makeVm({main: mainZero, zero}, ['main', 'zero']);
  await runZero.vm.run('main', 0);
  assert.equal(runZero.props.get('25.-1.0'), 555, 'entry defaults to 0');
  assert.equal(runZero.props.get('25.-1.1'), undefined);

  // Nested GO_SUB (op19) around a jump: the jumped target's frame tail after
  // cmd:4 is dropped, the return crosses back to the caller, and the outer
  // caller tail resumes with no stale sceneJumps frame left behind.
  const callerHead = [0x13, ...i32(0), ...i32(0), ...vmStoreInt(2, 777), 0x16];
  const labelBody = [
    ...vmElm(4),
    ...vmPushStr(0),
    ...vmPushInt(0),
    ...vmCmd(0, [20, 10], [], 10),
    ...vmStoreInt(1, 888),
    0x16,
  ];
  const caller = vmScene('caller', [...callerHead, ...labelBody], ['retTarget'], [0]);
  caller.labels = {0: callerHead.length};
  const retTarget = vmScene('retTarget', [...vmStoreInt(0, 555), 0x16], [], [0]);
  const runNested = makeVm({caller, retTarget}, ['caller', 'retTarget'], {
    menu: {scene: 'caller', entry: 0},
  });
  await runNested.vm.run('caller', 0);
  assert.equal(runNested.props.get('25.-1.0'), 555, 'target body executes');
  assert.equal(runNested.props.get('25.-1.1'), undefined, 'label tail after jump never runs');
  assert.equal(runNested.props.get('25.-1.2'), 777, 'caller resumes after target returns');
});

// --- bgm root 42 entries ------------------------------------------------------

function makeBgmState(overrides = {}) {
  const log = [];
  const audio = {
    channelState: (channel) => {
      log.push(['channelState', channel]);
      return 1;
    },
    bgmStart: (...args) => log.push(['bgmStart', ...args]),
    readyBgm: async (...args) => log.push(['readyBgm', ...args]),
    isLoopingBgm: () => false,
    hasBgmTrack: () => true,
    bgmName: () => 'theme',
    stop: (...args) => log.push(['stop', ...args]),
    pauseBgm: (...args) => log.push(['pauseBgm', ...args]),
    resumeBgm: (...args) => log.push(['resumeBgm', ...args]),
    setChannelLevel: (...args) => log.push(['setChannelLevel', ...args]),
    channelLevel: () => 255,
    fadeRemaining: () => 0,
    bgmPlayPosition: () => 0,
    channelRemainingMs: () => 0,
    isPending: () => false,
  };
  const state = {
    stagePath: (p) => p,
    audio,
    game: {
      config: new Map([
        ['BGM.000', '"Theme", "theme", 48000, 480000, 96000'],
        ['SE.007', '"click"'],
      ]),
      saveKey: 'bgm-core-test',
    },
    bgmListened: new Set(),
    recordBgmListened: (name) => log.push(['recordBgmListened', name]),
    delay: async (...args) => {
      log.push(['delay', ...args]);
      return 0;
    },
    waitAudio: async (channel, skippable) => {
      log.push(['waitAudio', channel, skippable]);
      return 7;
    },
    readFlags: new Map(),
    pageReadFlags: [],
    pageVoices: [],
    readSkipEnabled: true,
    voiceMode: 0,
    voiceSpeedSwitches: [false, false],
    voiceSpeedRate: 100,
    autoEnabled: false,
    scriptAutoMode: false,
    skipping: false,
    skipUnread: false,
    ...overrides,
  };
  return {state, log};
}

test('cmd:42.18 bgm.state returns the native channel state 0/1/2 (0x563ce0 case 0x12 -> 0x60e130 -> 0x563c70)', async () => {
  const {state, log} = makeBgmState();
  const dispatch = (path, args = [], named = []) =>
    siglusDispatchCommand(state, {path, args, named, scene: 'main', line: 1});
  state.audio.channelState = (channel) => {
    log.push(['channelState', channel]);
    return 0;
  };
  assert.equal(await dispatch([42, 18]), 0, 'stopped bgm reports 0');
  state.audio.channelState = (channel) => {
    log.push(['channelState', channel]);
    return 1;
  };
  assert.equal(await dispatch([42, 18]), 1, 'playing bgm reports 1');
  state.audio.channelState = (channel) => {
    log.push(['channelState', channel]);
    return 2;
  };
  assert.equal(await dispatch([42, 18]), 2, 'paused/fading bgm reports 2');
  assert.deepEqual(log, [
    ['channelState', 'bgm'],
    ['channelState', 'bgm'],
    ['channelState', 'bgm'],
  ]);
});

test('cmd:42.14 bgm.wait joined wait is skippable (0x563ce0 case 0x0e -> 0x60df90 with flags 1,1)', async () => {
  const {state, log} = makeBgmState();
  const dispatch = (path, args = [], named = []) =>
    siglusDispatchCommand(state, {path, args, named, scene: 'main', line: 1});
  assert.equal(await dispatch([42, 14]), 7, 'returns the waitAudio skip result');
  assert.deepEqual(log, [['waitAudio', 'bgm', true]], 'member 14 passes skippable=true');
  log.length = 0;
  assert.equal(await dispatch([42, 3]), 7, 'member 3 waits non-skippably');
  assert.deepEqual(log, [['waitAudio', 'bgm', false]]);
});

test('bgm command flags: named(2) wait_flag forces non-loop and waits; named(1) loop default; ready fades', async () => {
  const {state, log} = makeBgmState();
  const dispatch = (path, args = [], named = []) =>
    siglusDispatchCommand(state, {path, args, named, scene: 'main', line: 1});
  assert.equal(await dispatch([42, 0], ['track', 1], [2]), 7, 'play with wait_flag waits');
  assert.deepEqual(log[0], ['recordBgmListened', 'track']);
  assert.deepEqual(log[1], ['bgmStart', 'track', false, 0, 0, 0, -1]);
  assert.deepEqual(log[2], ['waitAudio', 'bgm', false]);
  log.length = 0;
  assert.equal(await dispatch([42, 0], ['track', 1], [1]), 0, 'named(1) loop keeps loop=true');
  assert.deepEqual(log[0], ['recordBgmListened', 'track']);
  assert.deepEqual(log[1], ['bgmStart', 'track', true, 0, 0, 0, -1]);
  log.length = 0;
  await dispatch([42, 16], ['theme', 50], [5]);
  assert.deepEqual(log[0], ['readyBgm', 'theme', true, 50, -1], 'ready named(5) old-track fade');
  log.length = 0;
  await dispatch([42, 17], ['theme']);
  assert.deepEqual(log[0], ['readyBgm', 'theme', false, 0, -1], 'member 17 ready one-shot');
  // Real wait loop: never leaves a non-playing channel; skippable forwards to delay.
  const delays = [];
  const waitState = makeBgmState({
    audio: {channelState: () => 1, channelRemainingMs: () => 30, isPending: () => false},
  }).state;
  waitState.waitAudio = undefined;
  waitState.delay = async (ms, skippable) => {
    delays.push([Math.round(ms), skippable]);
    waitState.audio.channelState = () => 0;
    return 0;
  };
  assert.equal(await waitSiglusAudio(waitState, 'bgm', true), 0);
  assert.deepEqual(delays, [[30, true]]);
});

// --- mouse root 46 entries ----------------------------------------------------

test('cmd:46.7.6 / 46.7.5 / 46.7.1 / 46.6.5 mouse button state ops map member7=left, member6=right (0x552e20 -> 0x553230)', async () => {
  const keys = [createSiglusMouseKeyState(), createSiglusMouseKeyState()];
  const calls = [];
  const order = [];
  const state = {
    stagePath: (p) => p,
    display: {
      inputState: (index, command) => {
        calls.push(['inputState', index, command]);
        return readSiglusMouseButtonState(keys[index], command);
      },
      pointerPosition: (axis) => [11, 22][axis],
      inputWheel: () => 9,
      clearMouseInput: () => order.push('clearMouse'),
      sampleMouseInput: () => order.push('sampleMouse'),
      movePointer: (x, y) => order.push(['movePointer', x, y]),
    },
    vm: {assign: (ref, value) => order.push(['assign', ref, value])},
  };
  const dispatch = (path, args = []) =>
    siglusDispatchCommand(state, {path, args, named: [], scene: 'main', line: 1});

  keys[0].pending.push(true);
  sampleSiglusMouseKeys(keys, 100);
  assert.equal(await dispatch([46, 7, 6]), 1, 'left mouse is_down (op6)');
  assert.equal(await dispatch([46, 7, 1]), 1, 'left mouse on_down (op1)');
  keys[1].pending.push(true);
  sampleSiglusMouseKeys(keys, 100);
  keys[1].pending.push(false);
  sampleSiglusMouseKeys(keys, 120);
  assert.equal(await dispatch([46, 7, 5]), 0, 'left on_down_up not released');
  assert.equal(await dispatch([46, 6, 5]), 1, 'right mouse on_down_up (op5)');
  // Direct path forms also cover 46.6.5 / 46.7.5 after left release.
  keys[0].pending.push(false);
  sampleSiglusMouseKeys(keys, 140);
  assert.equal(await dispatch([46, 7, 5]), 1, 'left on_down_up after release');
  assert.deepEqual(
    calls,
    [
      ['inputState', 0, 6],
      ['inputState', 0, 1],
      ['inputState', 0, 5],
      ['inputState', 1, 5],
      ['inputState', 0, 5],
    ],
    'member7 addresses left (0) and member6 addresses right (1)',
  );

  // Companion mouse dispatcher operations.
  assert.equal(await dispatch([46, 0]), 11, 'x');
  assert.equal(await dispatch([46, 2]), 11, 'x alias');
  assert.equal(await dispatch([46, 1]), 22, 'y');
  assert.equal(await dispatch([46, 3]), 22, 'y alias');
  assert.equal(await dispatch([46, 5]), 9, 'wheel');
  assert.equal(await dispatch([46, 4]), 0, 'clear');
  assert.equal(await dispatch([46, 8]), 0, 'next');
  assert.equal(await dispatch([46, 10], [12.9, -7.8]), 0, 'set_pos truncates int32');
  assert.deepEqual(order.at(-1), ['movePointer', 12, -7]);
  await dispatch([46, 9], [[1], [2]]);
  assert.deepEqual(order.slice(-2), [
    ['assign', [1], 11],
    ['assign', [2], 22],
  ]);
});

test('cursor-shortcuts: mouse cursor selection and hide gate (0x68cd60/0x68cf29)', () => {
  const stage = {style: {cursor: ''}};
  const base = {
    display: {stage, pointerPosition: (axis) => [5, 6][axis]},
    game: {
      config: new Map([
        ['CONFIG.MOUSE_CURSOR_HIDE_ONOFF', '1'],
        ['CONFIG.MOUSE_CURSOR_HIDE_TIME', '5000'],
      ]),
    },
    mouseCursorTable: {count: 2, def: 0, entries: new Map()},
    mouseCursorNo: 0,
    mouseCursorLastMoveAt: 0,
    mouseCursorLastPointer: [5, 6],
  };
  assert.equal(effectiveMouseCursor(base), 0);
  assert.equal(effectiveMouseCursor({...base, mouseCursorNo: 2}), -1, 'out-of-range -> IDC_ARROW');
  assert.equal(effectiveMouseCursor({...base, mouseCursorNo: -1}), -1);
  updateMouseCursor(base, 1000);
  assert.equal(stage.style.cursor, '', 'no entry -> arrow');
  updateMouseCursor(base, 6001);
  assert.equal(stage.style.cursor, 'none', 'idle time elapsed -> hidden');
  updateMouseCursor({...base, systemCallActive: true}, 6001);
  assert.equal(stage.style.cursor, '', 'EXCALL bypasses hiding');
});

// --- editbox root 97 entries --------------------------------------------------

class FakeEditEl {
  constructor() {
    this.style = {};
    this.value = '';
    this.listeners = new Map();
    this.focusCalls = 0;
    this.removed = false;
    this.attrs = new Map();
  }
  setAttribute(name, value) {
    this.attrs.set(name, value);
  }
  addEventListener(name, fn) {
    this.listeners.set(name, fn);
  }
  remove() {
    this.removed = true;
  }
  focus() {
    this.focusCalls++;
  }
  setSelectionRange(a, b) {
    this.selection = [a, b];
  }
}

function installFakeDocument(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {createElement: () => new FakeEditEl()},
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
}

function makeEditboxState(overrides = {}) {
  const calls = [];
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
  const config = new Map([['EDITBOX.CNT', '4']]);
  const state = {
    stagePath: (p) => p,
    game: {config, saveKey: 'editbox-core-test'},
    display: {
      editBox: (idx, op, n, s) => {
        calls.push(['editBox', idx, op]);
        return siglusEditBox(ui, idx, op, n, s);
      },
      clearEditBoxInputs: () => {
        calls.push(['clearEditBoxInputs']);
        for (const edit of ui.edits.values()) edit.result = '';
      },
    },
    ui,
    ...overrides,
  };
  return {state, calls, ui, config};
}

test('cmd:97.-1.*.2 / 97.-1.*.1 / 97.-1.*.6 editbox set_text, destroy and focus route to native element ops (0x553680)', async (t) => {
  installFakeDocument(t);
  const {state, calls, ui} = makeEditboxState();
  const dispatch = (path, args = []) =>
    siglusDispatchCommand(state, {path, args, named: [], scene: 'main', line: 1});
  assert.equal(siglusEditboxCount(state), 4);
  // Create box 0: interpolated dword args truncate int32 (0x5536c8..0x5536ed).
  assert.equal(await dispatch([97, -1, 0, 0], [10.9, 20.8, 300.7, 40.6, 14.9]), 0);
  const entry = ui.edits.get(0);
  const edit = entry.input;
  assert.match(
    edit.style.cssText,
    /^position:absolute;left:10px;top:20px;width:300px;height:40px;font-size:14px/,
    'create args truncate to int32',
  );
  assert.equal(edit.style.fontFamily, 'Yu Gothic');
  // 97.-1.*.2 set_text (0x553721 -> 0x6d4030 + EM_SETSEL 0xb1 caret end).
  assert.equal(await dispatch([97, -1, 0, 2], ['UMA']), 0);
  assert.equal(edit.value, 'UMA');
  assert.deepEqual(edit.selection, [3, 3]);
  // 97.-1.*.1 destroy (0x553710 -> 0x5cacf0): removes input but keeps stale result.
  entry.result = 'Escape';
  assert.equal(await dispatch([97, -1, 0, 1]), 0);
  assert.equal(edit.removed, true);
  assert.equal(entry.result, 'Escape', 'destroy never clears +0x14c');
  assert.equal(await dispatch([97, -1, 0, 5]), 1, 'stale escape survives destroy');
  // 97.-1.*.6 focus (0x55379d SetFocus unconditionally).
  const focusBefore = edit.focusCalls;
  assert.equal(await dispatch([97, -1, 0, 6]), 0);
  assert.equal(edit.focusCalls, focusBefore + 1);
  // 97.-1.*.3 get_text and out-of-range 0x553860 fallback; 97.1 clear_input.
  assert.equal(await dispatch([97, -1, 0, 3]), '');
  assert.equal(await dispatch([97, -1, 4, 3]), '', 'OOB get_text pushes empty string');
  assert.equal(await dispatch([97, -1, 4, 2], ['x']), 0, 'OOB set_text is a handled 0');
  assert.equal(await dispatch([97, 1]), 0, '97.1 clear_input loops all boxes');
  assert.deepEqual(calls.at(-1), ['clearEditBoxInputs']);
  assert.equal(await siglusEditboxCommand(state, -1, [97, -1, -1, 3], {args: [], named: []}), '');
  assert.deepEqual(
    calls.filter((c) => c[0] === 'editBox').map((c) => [c[1], c[2]]),
    [
      [0, 0],
      [0, 2],
      [0, 1],
      [0, 5],
      [0, 6],
      [0, 3],
    ],
  );
});

// --- counter root 40 entries --------------------------------------------------

function makeCounterRouterState(overrides = {}) {
  const calls = [];
  const config = new Map([['COUNTER.CNT', '16']]);
  const state = {
    stagePath: (p) => p,
    game: {config, saveKey: 'counter-core-test'},
    sceneCounters: new Map(),
    counterCount: () => 16,
    counter: (counters, id, operation, args) =>
      executeSiglusCounterCommand(counters, id, operation, args),
    renderObjects: async () => {
      calls.push(['renderObjects']);
    },
    delay: async (ms, skippable) => {
      calls.push(['delay', ms, skippable]);
      return 1;
    },
    ...overrides,
  };
  return {state, calls, config};
}

test('cmd:40.-1.*.2 / .3 / .9 / .11 counter reset, start, start_real and start_frame_real (0x560090)', async (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const {state, calls} = makeCounterRouterState();
  const dispatch = (path, args = []) =>
    siglusDispatchCommand(state, {path, args, named: [], scene: 'main', line: 1});
  const counters = state.sceneCounters;

  // .9 start_real: started byte +0xa0=1, real byte +0xa1=1, frame_mode 0, elapsed 0.
  assert.equal(await dispatch([40, -1, 0, 9]), 0);
  assert.deepEqual(counters.get(0), {start: 1000, from: 0});
  assert.equal(await dispatch([40, -1, 0, 14]), 1, 'started counter check_active');
  assert.equal(await dispatch([40, -1, 0, 1]), 0, 'elapsed reads 0 after start_real');
  now = 1250;
  assert.equal(await dispatch([40, -1, 0, 1]), 250, 'start_real accumulates elapsed ms');
  // .3 start resets elapsed and started; prior real/range state is not active.
  assert.equal(await dispatch([40, -1, 0, 3]), 0);
  assert.equal(await dispatch([40, -1, 0, 1]), 0, 'start resets elapsed to 0');
  assert.equal(await dispatch([40, -1, 0, 14]), 1);
  // .2 reset clears started/frame_mode/elapsed; get 0 and check_active 0.
  assert.equal(await dispatch([40, -1, 0, 2]), 0);
  assert.equal(counters.has(0), false);
  assert.equal(await dispatch([40, -1, 0, 1]), 0, 'reset reads 0');
  assert.equal(await dispatch([40, -1, 0, 14]), 0, 'reset clears active');

  // .11 start_frame_real stores from/to/duration and elapsed reset at +0xb0.
  assert.equal(await dispatch([40, -1, 1, 11], [10.9, 20.8, 1000.7]), 0);
  assert.deepEqual(counters.get(1), {
    start: 1250,
    from: 10,
    range: {to: 20, duration: 1000},
  });
  assert.equal(await dispatch([40, -1, 1, 1]), 10, 'frame start reads from at elapsed 0');
  now = 1750;
  assert.equal(await dispatch([40, -1, 1, 1]), 15, 'mid-range interpolation');
  now = 2600;
  assert.equal(await dispatch([40, -1, 1, 1]), 20, 'non-loop clamps at to');
  assert.equal(await dispatch([40, -1, 1, 14]), 1, 'check_active reads started byte alone');
  assert.deepEqual(calls, [], 'no wait/render calls for non-wait counter ops');
});

test('cmd:40.-1.*.6 counter wait renders, reads elapsed via member 1, and delays target-elapsed (0x560090 case 6 -> descriptor 0x15)', async () => {
  const {state, calls} = makeCounterRouterState();
  const dispatch = (path, args = []) =>
    siglusDispatchCommand(state, {path, args, named: [], scene: 'main', line: 1});
  assert.equal(await dispatch([40, -1, 2, 0], [30]), 0, 'set counter 2 to 30');
  assert.equal(await dispatch([40, -1, 2, 6], [100]), 1, 'op 6 wait returns delay result');
  assert.deepEqual(calls, [['renderObjects'], ['delay', 70, false]]);
  calls.length = 0;
  // Operation 8 is the skippable twin, still rendering first.
  assert.equal(await dispatch([40, -1, 2, 8], [100]), 1);
  assert.deepEqual(calls, [['renderObjects'], ['delay', 70, true]]);
  // Out-of-range ids are bounded to 0 before any wait dispatch.
  calls.length = 0;
  assert.equal(await dispatch([40, -1, 16, 6], [100]), 0);
  assert.equal(await dispatch([40, -1, -1, 6], [100]), 0);
  assert.deepEqual(calls, []);
  // List size getter 40.1.
  assert.equal(await dispatch([40, 1]), 16);
});

// --- stage.mwnd commands ------------------------------------------------------

function makeMwndState() {
  const calls = [];
  const frames = [];
  let buttonEnds = new Map();
  const state = {
    stagePath: (p) => p,
    game: {
      config: new Map([
        ['OBJECT.CNT', '16'],
        ['MWND.ORDER', '200'],
        ['WAKU.000.WAKU_FILE', '"waku_default"'],
        ['WAKU.000.FILTER_FILE', '"filter_default"'],
      ]),
      saveKey: 'mwnd-core-test',
      pack: {sceneNames: ['main'], commandNames: [], propertyNames: []},
    },
    display: {
      messageWindow: 0,
      stage: {style: {}, addEventListener() {}, removeEventListener() {}},
      objectGraphic: async (name, pattern) => {
        calls.push(['objectGraphic', name, pattern]);
        return {width: 32, height: 16, x: 0, y: 0, centerX: 0, centerY: 0, name, pattern};
      },
      rectangle: (w, h, r, g, b, a) => {
        calls.push(['rectangle', w, h, r, g, b, a]);
        return {width: w, height: h, x: 0, y: 0, centerX: 0, centerY: 0};
      },
      graphicCutCount: async () => 1,
      graphicPixelChannel: () => 0,
      messageButtonCount: (window) => {
        calls.push(['messageButtonCount', window]);
        return 3;
      },
      messageButtonPointerState: (window, id) => {
        calls.push(['messageButtonPointerState', window, id]);
        return 2;
      },
      messageButtonPositionEventActive: (window, id, axis) =>
        (buttonEnds.get(`${window}.${id}.${axis}`) ?? 0) > performance.now(),
      endMessageButtonPositionEvent: (window, id, axis) => {
        calls.push(['endMessageButtonPositionEvent', window, id, axis]);
        buttonEnds.delete(`${window}.${id}.${axis}`);
      },
      offsetMessageButton: (window, id, axis, value, timing, kind = 'pos') => {
        calls.push(['offsetMessageButton', window, id, axis, value, timing, kind]);
        if (kind === 'pos') {
          if (timing)
            buttonEnds.set(
              `${window}.${id}.${axis}`,
              performance.now() + Number(timing.duration ?? 0) + Number(timing.delay ?? 0),
            );
          else buttonEnds.delete(`${window}.${id}.${axis}`);
        }
      },
      renderMessageObjects: async () => {},
      showMessageObjects: async () => {},
      showMessageFaces: async () => {},
    },
    messageObjects: new Map(),
    messageFaces: new Map(),
    messageButtonOffsets: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    btnSelItemsByPage: new Map(),
    worldsByPage: new Map(),
    cgTable: new Map(),
    cgFlags: new Map(),
    stageEffects: new Map(),
    objects: [new Map(), new Map()],
    startFrameAction: async (...args) => {
      frames.push(args);
    },
    markObjectsDirty: () => {},
    recordUnhandled: () => {},
    unhandledCommands: new Map(),
    renderObjects: async () => {},
    delay: async () => 0,
  };
  return {state, calls, frames, buttonEnds};
}

const mwndCommand = (state, path, args = []) =>
  siglusDispatchCommand(state, {path, args, named: [], scene: 'main', line: 1});

test('cmd:38.3.-1.*.30.-1.*.38 create graphic, .48 set_pos, .174 type, .35 free route through mwnd op30 child receiver (0x55516a -> 0x559200 -> 0x5593a0)', async () => {
  const {state, calls} = makeMwndState();
  const msgPath = [38, 3, -1, 0, 30];
  assert.equal(
    await mwndCommand(state, [...msgPath, -1, 2, 38], ['ev.png', 1, 10.9, 20.8, 2.7]),
    0,
  );
  const obj = state.messageObjects.get(0).get(2);
  assert.equal(obj.type, 2);
  assert.equal(obj.name, 'ev.png');
  assert.equal(obj.x, 10);
  assert.equal(obj.y, 20);
  assert.equal(obj.visible, true);
  assert.equal(obj.pattern, 2, 'create pattern arg4 truncates int32');
  assert.deepEqual(calls.at(-1), ['objectGraphic', 'ev.png', 2]);
  // .48 set_pos (0x55972b): x/y dword stores, 3-arg form stores z.
  assert.equal(await mwndCommand(state, [...msgPath, -1, 2, 48], [33.9, -4.2, 7.8]), 0);
  assert.deepEqual([obj.x, obj.y, obj.z], [33, -4, 7]);
  // .174 type query (0x55bad2) reports nonzero type for created types.
  assert.equal(await mwndCommand(state, [...msgPath, -1, 2, 174]), 1);
  assert.equal(await mwndCommand(state, [...msgPath, -1, 9, 174]), 0, 'missing object -> 0');
  // .35 free (0x55abc3 -> 0x5f5010) removes the slot wholesale.
  state.frameActions.set('38.3.-1.0.30.-1.2.52', {path: [38, 3, -1, 0, 30, -1, 2, 52]});
  assert.equal(await mwndCommand(state, [...msgPath, -1, 2, 35]), 0);
  assert.equal(state.messageObjects.get(0).has(2), false);
  assert.equal(state.frameActions.has('38.3.-1.0.30.-1.2.52'), false);
  assert.equal(await mwndCommand(state, [...msgPath, -1, 2, 174]), 0, 'freed slot -> 0');
});

test('cmd:38.3.-1.*.30.-1.*.52.1 frame-action start forwards path, time, command and args (0x55c352 -> 0x560590)', async () => {
  const {state, frames} = makeMwndState();
  // Frame-action storage requires an allocated object slot (0x55c352 lookup
  // returns NULL on a missing object before 0x560590 is reached).
  assert.equal(await mwndCommand(state, [38, 3, -1, 0, 30, -1, 4, 48], [0, 0]), 0);
  const path = [38, 3, -1, 0, 30, -1, 4, 52, 1];
  assert.equal(await mwndCommand(state, path, [250, 'cb_msg', 9, 8]), 0);
  assert.equal(frames.length, 1);
  const [faPath, scene, endTime, command, extraArgs, realTime] = frames[0];
  assert.deepEqual(faPath, [38, 3, -1, 0, 30, -1, 4, 52]);
  assert.equal(scene, 'main');
  assert.equal(endTime, 250);
  assert.equal(command, 'cb_msg');
  assert.deepEqual(extraArgs, [9, 8]);
  assert.equal(realTime, false);
  // Operation 3 is the real-time overload.
  assert.equal(await mwndCommand(state, [...path.slice(0, -1), 3], [12, 'cb_real']), 0);
  assert.equal(frames.at(-1)[5], true);
});

test('cmd:38.3.-1.*.53.-1.*.49 set_scale, .54.2/.63.2 x/y_rep resize, .35 free route through mwnd op53 face receiver (0x555146 -> receiver +0x64c)', async () => {
  const {state, calls} = makeMwndState();
  const facePath = [38, 3, -1, 0, 53];
  assert.equal(await mwndCommand(state, [...facePath, -1, 1, 49], [2.9, 3.1, 4.8]), 0);
  const face = state.messageFaces.get(0).get(1);
  assert.deepEqual(face.scale, [2, 3], 'set_scale truncates int32');
  assert.equal(face.scaleZ, 4);
  // x_rep resize 54.2 (0x5596ce -> 0x55d9f0) clamps negative/truncates int32.
  assert.equal(await mwndCommand(state, [...facePath, -1, 1, 54, 2], [2.9]), 0);
  assert.equal(face.positionOffsets.x.length, 2);
  assert.equal(await mwndCommand(state, [...facePath, -1, 1, 54, 2], [-5]), 0);
  assert.equal(face.positionOffsets.x.length, 0);
  // y_rep resize 63.2 (0x5596ed -> 0x55d9f0) likewise.
  assert.equal(await mwndCommand(state, [...facePath, -1, 1, 63, 2], [3.7]), 0);
  assert.equal(face.positionOffsets.y.length, 3);
  // .35 free removes the face object.
  assert.equal(await mwndCommand(state, [...facePath, -1, 1, 35]), 0);
  assert.equal(state.messageFaces.get(0).has(1), false);
  assert.equal(
    calls.some((c) => c[0] === 'rectangle'),
    false,
  );
  // .38 create graphic on the face receiver (0x55abed -> 0x5f5010(1)).
  assert.equal(
    await mwndCommand(state, [...facePath, -1, 2, 38], ['face.png', 1, 5.9, 6.8, 1.9]),
    0,
  );
  const created = state.messageFaces.get(0).get(2);
  assert.equal(created.type, 2);
  assert.equal(created.name, 'face.png');
  assert.deepEqual([created.x, created.y, created.pattern, created.visible], [5, 6, 1, true]);
  assert.deepEqual(calls.at(-1), ['objectGraphic', 'face.png', 1]);
});

test('cmd:38.3.-1.*.32.-1.*.63.2 button y_rep resize truncates count and updates rep sum (0x555122 -> 0x559200 -> 0x5593a0 command 63.2)', async () => {
  const {state, calls} = makeMwndState();
  const resizeY = [38, 3, -1, 0, 32, -1, 2, 63, 2];
  const resizeX = [38, 3, -1, 0, 32, -1, 2, 54, 2];
  assert.equal(await mwndCommand(state, resizeY, [2.9]), 0);
  assert.equal(state.messageButtonOffsets.get('0.2.63').length, 2, '63.2 truncates count');
  assert.deepEqual(calls.at(-1).slice(0, 7), [
    'offsetMessageButton',
    0,
    2,
    'y',
    0,
    undefined,
    'rep',
  ]);
  assert.equal(await mwndCommand(state, resizeY, [-3]), 0);
  assert.equal(state.messageButtonOffsets.get('0.2.63').length, 0, 'negative clears list');
  assert.equal(await mwndCommand(state, resizeX, [3.9]), 0);
  assert.equal(state.messageButtonOffsets.get('0.2.54').length, 3);
  assert.deepEqual(calls.at(-1).slice(0, 7), [
    'offsetMessageButton',
    0,
    2,
    'x',
    0,
    undefined,
    'rep',
  ]);
});

test('cmd:38.3.-1.*.32.-1.*.64.5 / .64.7 button y position event active/end/set (0x552e20/0x553230 -> 0x559200 command 64)', async (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const {state, calls} = makeMwndState();
  const activePath = [38, 3, -1, 0, 32, -1, 2, 64, 5];
  const setPath = [38, 3, -1, 0, 32, -1, 2, 64, 7];
  const endPath = [38, 3, -1, 0, 32, -1, 2, 64, 3];
  assert.equal(await mwndCommand(state, activePath), 0, 'no event active yet');
  assert.equal(await mwndCommand(state, setPath, [5.9, 100.2, 20.8, 1.2]), 0);
  const setCall = calls.at(-1);
  assert.equal(setCall[0], 'offsetMessageButton');
  assert.equal(setCall[2], 2);
  assert.equal(setCall[3], 'y', 'command 64 targets the y axis');
  assert.equal(setCall[4], 5);
  assert.deepEqual(setCall[5], {
    duration: 100,
    delay: 20,
    easing: 'cubic-bezier(0.3333333333, 0, 0.6666666667, 0.3333333333)',
    fill: 'backwards',
  });
  assert.equal(await mwndCommand(state, activePath), 1, 'event active before duration+delay');
  now = 1121;
  assert.equal(await mwndCommand(state, activePath), 0, 'expires at duration+delay');
  assert.equal(await mwndCommand(state, setPath, [7, 100, 20, 0]), 0);
  assert.equal(await mwndCommand(state, activePath), 1);
  assert.equal(await mwndCommand(state, endPath), 0);
  assert.deepEqual(calls.at(-1), ['endMessageButtonPositionEvent', 0, 2, 'y']);
  assert.equal(await mwndCommand(state, activePath), 0);
  // Metadata siblings: button count and pointer state.
  assert.equal(await mwndCommand(state, [38, 3, -1, 0, 32, 3]), 3);
  assert.equal(await mwndCommand(state, [38, 3, -1, 0, 32, -1, 2, 124]), 2);
});

test('cmd:38.3.-1.*.32.-1.*.113.-1.*.0 button y_rep_eve set truncates int32 and maps to y_rep list (0x555122 -> button receiver command 113)', async () => {
  const {state, calls} = makeMwndState();
  const eventPath = [38, 3, -1, 0, 32, -1, 2, 113, -1, 1, 0];
  assert.equal(await mwndCommand(state, eventPath, [7.9, 100.8, -50.7, 1.9]), 0);
  assert.equal(state.messageButtonOffsets.get('0.2.63')[1], 7, 'target truncates int32');
  const call = calls.at(-1);
  assert.equal(call[0], 'offsetMessageButton');
  assert.equal(call[3], 'y', '113 maps to y_rep');
  assert.equal(call[4], 7, 'rep sum uses the truncated slot value');
  assert.deepEqual(call[5], {
    duration: 100,
    delay: -50,
    easing: 'cubic-bezier(0.3333333333, 0, 0.6666666667, 0.3333333333)',
    fill: 'backwards',
  });
  // Negative event slot is rejected before touching the rep list.
  const before = state.messageButtonOffsets.get('0.2.63').slice();
  const callsBefore = calls.length;
  assert.equal(await mwndCommand(state, [38, 3, -1, 0, 32, -1, 2, 113, -1, -1, 0], [9]), 0);
  assert.deepEqual(state.messageButtonOffsets.get('0.2.63'), before);
  assert.equal(calls.length, callsBefore);
  // Sibling x_rep_eve (112) maps to x_rep list with the same slot semantics.
  assert.equal(await mwndCommand(state, [38, 3, -1, 0, 32, -1, 2, 112, -1, 0, 0], [11.9, 50.6]), 0);
  assert.equal(state.messageButtonOffsets.get('0.2.54')[0], 11);
  assert.equal(calls.at(-1)[0], 'offsetMessageButton');
  assert.equal(calls.at(-1)[1], 0);
  assert.equal(calls.at(-1)[2], 2);
  assert.equal(calls.at(-1)[3], 'x');
});

// --- stage.mwnd child-object properties --------------------------------------

test('prop:38.3.-1.*.30.-1.*.27 / .1 / .2 message object transparency clamp, pattern and layer stores', async () => {
  const {state} = makeMwndState();
  const base = [38, 3, -1, 0, 30, -1, 2];
  assert.equal(await mwndCommand(state, [...base, 38], ['ev.png', 1, 0, 0, 0]), 0);
  const obj = state.messageObjects.get(0).get(2);
  // 27 transparency: setter 0x558ad0 clamps [0,255] (js->0, cmovg 0xff).
  assert.equal(siglusProperty(state, [...base, 27]), 255, 'default transparency 255');
  assert.equal(siglusProperty(state, [...base, 27], 300.9), 255);
  assert.equal(siglusProperty(state, [...base, 27], -4.2), 0);
  assert.equal(siglusProperty(state, [...base, 27], 128.9), 128);
  // 1 pattern: raw int32 store 0x5ff2c0 -> +0x374.
  assert.equal(siglusProperty(state, [...base, 1]), 0);
  assert.equal(siglusProperty(state, [...base, 1], 4.9), 4);
  assert.equal(siglusProperty(state, [...base, 1], 0x100000003), 3);
  // 2 layer: raw int32 store 0x559627 -> +0x3a0.
  assert.equal(siglusProperty(state, [...base, 2]), 0);
  assert.equal(siglusProperty(state, [...base, 2], -7.8), -7);
  assert.deepEqual([obj.transparency, obj.pattern, obj.layer], [128, 3, -7]);
});

test('prop:38.3.-1.*.53.-1.* object fields: visible, x/y, tonecurve_no, mask, blend, color clamps (0x559528..0x55a25e)', async () => {
  const {state} = makeMwndState();
  const base = [38, 3, -1, 0, 53, -1, 1];
  assert.equal(await mwndCommand(state, [...base, 49], [1, 1]), 0);
  const face = state.messageFaces.get(0).get(1);
  // 0 visible setne-normalized boolean.
  assert.equal(siglusProperty(state, [...base, 0]), 0);
  assert.equal(siglusProperty(state, [...base, 0], 3), 1);
  assert.equal(siglusProperty(state, [...base, 0], 0), 0);
  // 3/4 x/y raw int32 stores (0x55965b/0x55968f).
  assert.equal(siglusProperty(state, [...base, 3], 12.9), 12);
  assert.equal(siglusProperty(state, [...base, 4], -3.9), -3);
  // 109 tonecurve_no + 145 mask default -1, raw int32.
  assert.equal(siglusProperty(state, [...base, 109]), -1);
  assert.equal(siglusProperty(state, [...base, 145]), -1);
  assert.equal(siglusProperty(state, [...base, 109], 7.9), 7);
  assert.equal(siglusProperty(state, [...base, 145], 5.9), 5);
  // 46 blend clamp [0,4] (0x558d10).
  assert.equal(siglusProperty(state, [...base, 46]), 0);
  assert.equal(siglusProperty(state, [...base, 46], 99), 4);
  assert.equal(siglusProperty(state, [...base, 46], -1), 0);
  assert.equal(siglusProperty(state, [...base, 46], 2.9), 2);
  // 28 mono, 31 dark, 57 addR, 58 addG, 59 addB all clamp [0,255].
  assert.equal(siglusProperty(state, [...base, 28], 300), 255);
  assert.equal(siglusProperty(state, [...base, 31], -3), 0);
  assert.equal(siglusProperty(state, [...base, 57], 260), 255);
  assert.equal(siglusProperty(state, [...base, 58], 2.9), 2);
  assert.equal(siglusProperty(state, [...base, 59], 70), 70);
  assert.equal(siglusProperty(state, [...base, 57]), 255);
  assert.equal(siglusProperty(state, [...base, 58]), 2);
  assert.equal(siglusProperty(state, [...base, 59]), 70);
  // 2 layer raw int32.
  assert.equal(siglusProperty(state, [...base, 2], 9.9), 9);
  assert.equal(siglusProperty(state, [...base, 2]), 9);
  assert.deepEqual(
    [face.visible, face.x, face.y, face.mask, face.tonecurveNo, face.blend],
    [false, 12, -3, 5, 7, 2],
  );
});

test('prop:38.3.-1.*.53.-1.*.54.-1.* / .63.-1.* face x_rep/y_rep element properties are bound and int32-truncated', async () => {
  const {state} = makeMwndState();
  const face = [38, 3, -1, 0, 53, -1, 1];
  assert.equal(await mwndCommand(state, [...face, 49], [1, 1]), 0);
  assert.equal(await mwndCommand(state, [...face, 54, 2], [2]), 0);
  assert.equal(await mwndCommand(state, [...face, 63, 2], [2]), 0);
  const xPath = [...face, 54, -1, 1];
  const yPath = [...face, 63, -1, 1];
  assert.equal(siglusProperty(state, xPath), 0, 'unset rep vector slot reads 0');
  assert.equal(siglusProperty(state, xPath, 14.9), 14);
  assert.equal(siglusProperty(state, xPath), 14);
  assert.equal(siglusProperty(state, [...face, 54, -1, 5], 99), 0, 'OOB slot set is ignored');
  assert.equal(siglusProperty(state, [...face, 54, -1, 5]), 0);
  assert.equal(siglusProperty(state, [...face, 54, -1, -1], 55), 0, 'negative slot ignored');
  assert.equal(siglusProperty(state, yPath, -8.9), -8);
  assert.equal(siglusProperty(state, yPath), -8);
  assert.equal(state.messageFaces.get(0).get(1).positionOffsets.x.length, 2);
  assert.equal(state.messageFaces.get(0).get(1).positionOffsets.x[0], undefined);
  assert.equal(state.messageFaces.get(0).get(1).positionOffsets.x[1], 14);
  assert.equal(state.messageFaces.get(0).get(1).positionOffsets.y.length, 2);
  assert.equal(state.messageFaces.get(0).get(1).positionOffsets.y[1], -8);
});

test('prop:38.3.-1.*.32.-1.*.63.-1.* / .54.-1.* button x/y_rep element properties bound and truncated to int32', async () => {
  const {state, calls} = makeMwndState();
  const resizeY = [38, 3, -1, 0, 32, -1, 2, 63, 2];
  const resizeX = [38, 3, -1, 0, 32, -1, 2, 54, 2];
  const yPath = [38, 3, -1, 0, 32, -1, 2, 63, -1, 1];
  const xPath = [38, 3, -1, 0, 32, -1, 2, 54, -1, 1];
  assert.equal(await mwndCommand(state, resizeY, [2]), 0);
  assert.equal(await mwndCommand(state, resizeX, [2]), 0);
  assert.equal(siglusProperty(state, yPath), 0);
  assert.equal(siglusProperty(state, yPath, 9.9), 9);
  assert.equal(siglusProperty(state, yPath), 9);
  assert.equal(calls.at(-1)[0], 'offsetMessageButton');
  assert.equal(calls.at(-1)[3], 'y');
  assert.equal(calls.at(-1)[4], 9);
  assert.equal(calls.at(-1)[6], 'rep');
  assert.equal(siglusProperty(state, [38, 3, -1, 0, 32, -1, 2, 63, -1, 5], 99), 0);
  assert.equal(siglusProperty(state, [38, 3, -1, 0, 32, -1, 2, 63, -1, 5]), 0);
  assert.equal(siglusProperty(state, xPath, -6.9), -6);
  assert.equal(siglusProperty(state, xPath), -6);
  assert.equal(calls.at(-1)[3], 'x');
  assert.equal(calls.at(-1)[4], -6);
  // The helper validates the button receiver path shape.
  assert.equal(siglusMessageButtonList(state, [37, 3, -1, 0, 32, -1, 2, 63]), undefined);
  const list = siglusMessageButtonList(state, [38, 3, -1, 0, 32, -1, 2, 63]);
  assert.equal(list, state.messageButtonOffsets.get('0.2.63'));
  siglusUpdateMessageButton(state, [38, 3, -1, 0, 32, -1, 2, 63], [undefined, 9]);
  assert.equal(calls.at(-1)[0], 'offsetMessageButton');
  assert.equal(calls.at(-1)[4], 9, 'hole/undefined rep entries contribute 0 to the sum');
});
