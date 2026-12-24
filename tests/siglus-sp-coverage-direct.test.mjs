import assert from 'node:assert/strict';
import test from 'node:test';
import {siglusDispatchCommand} from '../dist/engines/siglus/command-router.js';
import {siglusStageMwndCommand} from '../dist/engines/siglus/mwnd-commands.js';
import {
  siglusMovieCommand,
  siglusScriptCommand,
  siglusSystemCommand,
} from '../dist/engines/siglus/system-commands.js';
import {siglusSyscomCommand} from '../dist/engines/siglus/syscom-commands.js';
import {siglusObjectCommand} from '../dist/engines/siglus/object-commands.js';
import {
  siglusObject,
  siglusProperty,
  siglusStagePath,
} from '../dist/engines/siglus/object-properties.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {SiglusJoypad} from '../dist/engines/siglus/joypad.js';
import {SiglusVm} from '../dist/engines/siglus/vm.js';
import {
  executeSiglusCounterCommand,
  siglusFrameActionCounter,
} from '../dist/engines/siglus/frame-actions.js';
import {
  readSiglusVirtualKeyState,
  recordSiglusKeyEvent,
  sampleSiglusKeyBank,
} from '../dist/engines/siglus/input-state.js';
import {parseObjectFlags, parseSpaceHideObjectIds} from '../dist/engines/siglus/mwnd.js';
import {siglusObjectPersisted} from '../dist/engines/siglus/save-slots.js';
import {executeSiglusPcmeventCommand} from '../dist/engines/siglus/audio-dispatch.js';
import {eventEasing} from '../dist/engines/siglus/timing.js';

// Direct native-parity closure for the 98 Summer Pockets REFLECTION BLUE /
// Sunnyside ledger entries that lacked unit/interaction/mutation evidence.
// Native anchors (anemoi 1.1.141.3, SHA-256
// 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28;
// SPRB 1.1.134.0 shares byte-identical .text/.rdata with ssr
// 5b1eb99e8bc9c2f17163636132ea46efce86e83ff962c66ab251850c11a63136):
//   global 0x54fc20 (roots 9/19/21/33/75/156/159/188 -> 0x553e80 /
//     0x552ff0 / 0x553230 / 0x5534c0 / 0x553580 / 0x659930)
//   stage.mwnd 0x566580 -> receiver 0x553d50 -> element dispatcher 0x553e80
//     (table 0x555520, op+5; ops 0/14/30/32/38/45/46/49/53/64/65/80/83)
//   script 0x5631d0 (members 4/16/18/22/46/47/68..70/95), excall script
//     0x54d24e (member 95)
//   syscom 0x569f60 (members 279/280/282/297/307/308/324)
//   cur_call 0x54ce20 -> declared locals 0x680060 / intlist 0x55d3d0 /
//     strlist 0x55dfe0 / string 0x55e150
//   stage.object 0x5593a0 (commands 25/36/52/64/67/68/69/73/75/76/113/115/
//     124/125/138/140/142/160/169/188; properties 15/55/57/58/59/92/111)
//   EXCALL stage.object 0x54cf80 -> 0x5593a0
//   Gameexe loader 0x699d00 / 0x69d250 / 0x6943d0 (OBJECT.NNN.USE)
//
// Ledger ids closed by the assertions below:
// cmd:9 cmd:19 cmd:21 cmd:33 cmd:75 cmd:156 cmd:159 cmd:92.5 cmd:20.1
// cmd:24.-1.*.5 cmd:35.-1.*.6 cmd:52.-1.*.1 cmd:65.6.-1.*.4 cmd:86.1.6
// prop:188.3.0 prop:188.4.0 gameexe:OBJECT.NNN.USE
// cmd:38.3.-1.*.0 cmd:38.3.-1.*.14 cmd:38.3.-1.*.30 cmd:38.3.-1.*.32
// cmd:38.3.-1.*.38 cmd:38.3.-1.*.45 cmd:38.3.-1.*.46 cmd:38.3.-1.*.49
// cmd:38.3.-1.*.53 cmd:38.3.-1.*.64 cmd:38.3.-1.*.65 cmd:38.3.-1.*.80
// cmd:38.3.-1.*.83 cmd:37.3.-1.*.83 cmd:38.3.-1.*.30.3 cmd:38.3.-1.*.53.3
// cmd:38.3.-1.*.30.-1.*.41 cmd:38.3.-1.*.53.-1.*.41
// cmd:38.3.-1.*.32.-1.*.41
// cmd:64.4 cmd:64.16 cmd:64.18 cmd:64.22 cmd:64.46 cmd:64.47 cmd:64.68
// cmd:64.69 cmd:64.70 cmd:64.95 cmd:65.13.95
// cmd:63.279 cmd:63.280 cmd:63.282 cmd:63.297 cmd:63.307 cmd:63.308 cmd:63.324
// cmd:83.2097152005.10 cmd:83.2097152007.12 cmd:83.2097152009.3
// cmd:83.2097152009.9 cmd:83.2097152010.12 cmd:83.2097152010.3
// cmd:83.2097152010.6 cmd:83.2097152011.12 cmd:83.2097152016.1
// cmd:83.2097152017.1 prop:83.2097152016.-1.* prop:83.2097152017.-1.*
// prop:83.2097152018.-1.*
// cmd:38.2.-1.*.25 cmd:38.2.-1.*.36 cmd:38.2.-1.*.52.0.14
// cmd:38.2.-1.*.64.7 cmd:38.2.-1.*.67.7 cmd:38.2.-1.*.68.7
// cmd:38.2.-1.*.69.0 cmd:38.2.-1.*.73.0 cmd:38.2.-1.*.75.7
// cmd:38.2.-1.*.75.9 cmd:38.2.-1.*.76.7 cmd:38.2.-1.*.113.-1.*.2
// cmd:38.2.-1.*.115.-1.*.3 cmd:38.2.-1.*.124 cmd:38.2.-1.*.125
// cmd:38.2.-1.*.138 cmd:38.2.-1.*.140.-1.*.7 cmd:38.2.-1.*.142
// cmd:38.2.-1.*.169 cmd:38.2.-1.*.188 cmd:65.1.2.-1.*.64.0
// cmd:65.1.2.-1.*.72.7 cmd:65.1.2.-1.*.160
// prop:37.2.-1.*.55 prop:37.2.-1.*.92 prop:38.2.-1.*.15
// prop:38.2.-1.*.57 prop:38.2.-1.*.58 prop:38.2.-1.*.59
// prop:38.2.-1.*.92 prop:65.1.2.-1.*.32 prop:65.1.2.-1.*.33
// prop:65.1.2.-1.*.34 prop:65.2.2.-1.*.111.-1.*
// cmd:38.3.-1.*.80 cmd:38.3.-1.*.83 cmd:37.3.-1.*.83

const command = (path, args = [], named = []) => ({
  path,
  args,
  named,
  scene: 'main',
  line: 1,
});
const dispatch = (state, path, args = [], named = []) =>
  siglusDispatchCommand(state, command(path, args, named));

// --- Shared plain-object fixtures -----------------------------------------

function makeRouterState(overrides = {}) {
  const calls = [];
  const display = {
    messageWindow: 2,
    openMessage: async (anime) => calls.push(['openMessage', anime]),
    closeMessage: () => calls.push(['closeMessage']),
    closeMessageWithAnimation: async (anime) => calls.push(['closeMessageWithAnimation', anime]),
    setMessageButtonProperty: (window, id, prop, value) => {
      calls.push(['setMessageButtonProperty', window, id, prop, value]);
      return value ?? 0;
    },
    setMessageWakus: (idx, frame, name) => calls.push(['setMessageWakus', idx, frame, name]),
    setMessageFrameFile: async (idx, file) => calls.push(['setMessageFrameFile', idx, file]),
    setMessageFilterFile: async (idx, file) => calls.push(['setMessageFilterFile', idx, file]),
    finishWipe: () => calls.push('finishWipe'),
    name: (value) => calls.push(['name', value]),
    virtualKeyState: () => 0,
    inputState: () => 0,
    sampleKeyInput: () => calls.push('sampleKeyInput'),
    clearKeyInput: () => calls.push('clearKeyInput'),
    messageButtonCount: () => 4,
    ...(overrides.display ?? {}),
  };
  const state = {
    calls,
    usesLegacyIncludes: false,
    stagePath: (path) => path,
    game: {
      config: new Map([
        ['MWND.000.WAKU_NO', '0'],
        ['MWND.000.NAME_WAKU_NO', '1'],
        ['WAKU.000.WAKU_FILE', '"waku_default"'],
        ['WAKU.000.FILTER_FILE', '"filter_default"'],
      ]),
      saveKey: 'sp-direct-router',
      pack: {sceneNames: ['main'], commandNames: [], propertyNames: []},
    },
    display,
    audio: {
      stop: (channel, fade) => calls.push(['audioStop', channel, fade]),
      channelLevel: (channel) => `level:${channel}`,
      channelState: (channel) => ['state', channel],
    },
    vm: {
      callStackCount: () => 1,
      delCallStack: (n) => calls.push(['delCallStack', n]),
      setCallStackCount: (n) => calls.push(['setCallStackCount', n]),
      clearCallStack: () => calls.push('clearCallStack'),
      assign: (path, value) => calls.push(['assign', path, value]),
    },
    joypad: {
      state: () => 0,
      axisValue: () => 0,
      triggerValue: () => 0,
      consumeHold: () => 0,
    },
    shellExecuteHost: {
      shellExecuteW: (...args) => {
        calls.push(['shellExecuteW', ...args]);
        return 33;
      },
    },
    movies: {close: () => calls.push('movieClose')},
    root: {dataset: {movie: 'playing'}},
    saveTitle: undefined,
    activeKoeNo: undefined,
    messageFaces: new Map(),
    messageObjects: new Map(),
    pageVoices: [],
    pendingText: true,
    pendingWipe: undefined,
    historyOpen: true,
    systemCallActive: false,
    systemCounters: new Map(),
    sceneCounters: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    endingFrameActions: new Set(),
    counterCount: () => 16,
    namaeValues: new Map(),
    namaeAliases: new Map(),
    msgAsyncMode: false,
    msgAsyncModeOnce: false,
    scriptAutoMode: false,
    skip: false,
    skipAllowed: true,
    readSkipEnabled: false,
    readFlags: new Map(),
    pageReadFlags: [],
    ...overrides,
  };
  state.counter = (counters, id, member, args) =>
    executeSiglusCounterCommand(
      counters,
      id,
      member,
      args,
      state,
      counters === state.systemCounters,
    );
  state.objectCommand = async (cmd) => siglusObjectCommand(state, cmd);
  return {state, calls};
}

function makeMwndState(overrides = {}) {
  const calls = [];
  const config = new Map([
    ['OBJECT.CNT', '16'],
    ['MWND.ORDER', '200'],
    ['MWND.000.WAKU_NO', '0'],
    ['MWND.000.NAME_WAKU_NO', '1'],
    ['MWND.000.OPEN_ANIME_TYPE', '2'],
    ['MWND.000.OPEN_ANIME_TIME', '250'],
    ['MWND.000.CLOSE_ANIME_TYPE', '3'],
    ['MWND.000.CLOSE_ANIME_TIME', '300'],
    ['MWND.000.MOJI_CNT', '28, 4'],
    ['MWND.000.WINDOW_POS', '10, 20'],
    ['MWND.000.WINDOW_SIZE', '800, 600'],
    ['WAKU.000.WAKU_FILE', '"waku_default"'],
    ['WAKU.000.FILTER_FILE', '"filter_default"'],
    ['WAKU.002.WAKU_FILE', '"waku_two"'],
    ['WAKU.002.FILTER_FILE', '"filter_two"'],
  ]);
  const buttonProps = new Map();
  const display = {
    messageWindow: 0,
    open: true,
    isMessageOpen() {
      return display.open;
    },
    openMessage: async (anime) => calls.push(['openMessage', anime]),
    closeMessage: () => calls.push('closeMessage'),
    closeMessageWithAnimation: async (anime) => calls.push(['closeMessageWithAnimation', anime]),
    finishMessageClose: () => calls.push('finishMessageClose'),
    setMessageWakus: (idx, frame, name) => calls.push(['setMessageWakus', idx, frame, name]),
    setMessageFrameFile: async (idx, file) => calls.push(['setMessageFrameFile', idx, file]),
    setMessageFilterFile: async (idx, file) => calls.push(['setMessageFilterFile', idx, file]),
    setMessageButtonProperty: (window, id, prop, value) => {
      calls.push(['setMessageButtonProperty', window, id, prop, value]);
      const key = `${window}.${id}.${prop}`;
      if (value !== undefined) buttonProps.set(key, value);
      return buttonProps.get(key) ?? 0;
    },
    messageButtonCount: (window) => {
      calls.push(['messageButtonCount', window]);
      return 4;
    },
    name: (value) => calls.push(['name', value]),
    objectGraphic: async (name, pattern) => ({
      width: 32 + pattern,
      height: 64 + pattern,
      name,
      pattern,
    }),
    graphicCutCount: async () => 3,
    buttonState: () => -1,
    ...(overrides.display ?? {}),
  };
  const state = {
    calls,
    stagePath: (path) => path,
    game: {config, saveKey: 'sp-direct-mwnd', pack: {sceneNames: ['main'], commandNames: []}},
    display,
    buttonProps,
    messageFaces: new Map(),
    messageObjects: new Map(),
    messageOpenAnimations: new Map(),
    messageCloseAnimations: new Map(),
    messageFrameFiles: new Map(),
    messageFilterFiles: new Map(),
    messageButtonOffsets: new Map(),
    mwndWindowOverrides: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    systemCounters: new Map(),
    sceneCounters: new Map(),
    objects: [new Map(), new Map()],
    messageButtonList: undefined,
    updateMessageButton: (path, list) => calls.push(['updateMessageButton', path, [...list]]),
    startFrameAction: async (...args) => calls.push(['startFrameAction', ...args]),
    beginMessage: () => {
      calls.push('beginMessage');
      state.pendingText = true;
    },
    pendingText: false,
    pageVoices: [],
    asyncReveal: undefined,
    skipAllowed: true,
    historyOpen: false,
    skipping: false,
    systemOption: () => false,
    releaseUnusedObjectMovies: () => calls.push('releaseUnusedObjectMovies'),
    objectCommand: undefined,
    ...overrides,
  };
  return {state, calls, config, display, buttonProps};
}

const mwnd = (state, path, args = []) =>
  siglusStageMwndCommand(state, command(path, args), path, args);

// --- Direct roots, global helpers and OBJECT.NNN.USE ----------------------

test('direct roots and globals: 9/19/21/33/75/156/159/92.5/20.1/24.5/65.6.4/86.1.6', async () => {
  const {state, calls} = makeRouterState();

  // cmd:9 -> mwnd op 1 waits for openMessage; cmd:21 -> mwnd op 18 awaits
  // asyncReveal; cmd:156 -> mwnd op 85 names the current window.
  assert.equal(await dispatch(state, [9]), 0);
  assert.equal(
    calls.some((c) => c[0] === 'openMessage'),
    true,
    'root 9 opens the window',
  );
  let release;
  let revealed = false;
  state.asyncReveal = new Promise((resolve) => {
    release = () => {
      revealed = true;
      resolve();
    };
  });
  const pendingReveal = dispatch(state, [21]);
  await Promise.resolve();
  assert.equal(revealed, false, 'root 21 waits for pending glyph reveal');
  release();
  assert.equal(await pendingReveal, 0);
  assert.equal(revealed, true);
  state.pendingText = true;
  state.namaeAliases = new Map([['alias', 'Speaker']]);
  assert.equal(await dispatch(state, [156], ['alias']), 0);
  assert.deepEqual(calls.at(-1), ['name', 'Speaker'], 'root 156 names the window');

  // cmd:19 delegates to mwnd selection when available, otherwise runSelbtn.
  state.mwndCommand = async (cmd) => {
    calls.push(['mwndCommand', cmd.path, cmd.args]);
    return 42;
  };
  assert.equal(await dispatch(state, [19], ['A', 'B']), 42);
  assert.deepEqual(calls.at(-1), ['mwndCommand', [19], ['A', 'B']]);
  delete state.mwndCommand;
  state.runSelbtn = async (cmd) => {
    calls.push(['runSelbtn', cmd.path]);
    return 7;
  };
  assert.equal(await dispatch(state, [19], ['A']), 7);

  // cmd:33 finishWipe awaits pendingWipe.
  let wipeDone = false;
  state.pendingWipe = new Promise((resolve) => {
    release = () => {
      wipeDone = true;
      resolve();
    };
  });
  const pendingWipe = dispatch(state, [33]);
  assert.equal(calls.at(-1), 'finishWipe');
  assert.equal(wipeDone, false);
  release();
  assert.equal(await pendingWipe, 0);
  assert.equal(state.pendingWipe, undefined);

  // cmd:75 save title default and post-set value.
  assert.equal(await dispatch(state, [75]), '');
  state.saveTitle = 'Chapter 2';
  assert.equal(await dispatch(state, [75]), 'Chapter 2');

  // cmd:159 reads the active voice record, default -1.
  assert.equal(await dispatch(state, [159]), -1);
  state.activeKoeNo = 14;
  assert.equal(await dispatch(state, [159]), 14);

  // cmd:92.5 ShellExecuteExW forwarding.
  assert.equal(await dispatch(state, [92, 5], ['http://example.test/']), 0);
  assert.deepEqual(calls.at(-1), [
    'shellExecuteW',
    null,
    'open',
    'http://example.test/',
    null,
    null,
    1,
  ]);

  // cmd:20.1 stops the movie and clears the dataset marker.
  assert.equal(await dispatch(state, [20, 1]), 0);
  assert.equal(calls.at(-1), 'movieClose');
  assert.equal('movie' in state.root.dataset, false);

  // cmd:24.-1.*.5 reads the sampled key on_down_up through the key bank.
  const bank = {
    vkDown: new Set(),
    vkPressed: new Set(),
    vkReleased: new Set(),
    vkSampledPressed: new Set(),
    vkSampledReleased: new Set(),
  };
  recordSiglusKeyEvent(bank, {type: 'keydown', keyCode: 13, repeat: false});
  recordSiglusKeyEvent(bank, {type: 'keyup', keyCode: 13, repeat: false});
  sampleSiglusKeyBank(bank, 100);
  state.display.virtualKeyState = (vk, op) => readSiglusVirtualKeyState(bank, vk, op);
  assert.equal(await dispatch(state, [24, -1, 13, 5]), 1, 'key 13 on_down_up');
  sampleSiglusKeyBank(bank, 100);
  assert.equal(await dispatch(state, [24, -1, 13, 1]), 0, 'edge cleared after sample');
  assert.equal(await dispatch(state, [24, -1, 256, 5]), 0, 'keylist bound rejects 256');
  assert.equal(await dispatch(state, [24, -1, -1, 5]), 0, 'negative key rejected');

  // cmd:65.6.-1.*.4 pauses an EXCALL counter only when allocated and in range.
  state.excallAllocated = false;
  state.systemCounters.set(2, {start: 0, from: 5});
  assert.equal(await dispatch(state, [65, 6, -1, 2, 4]), 0);
  assert.equal(state.systemCounters.get(2).pausedAt, undefined, 'unallocated guard no-op');
  state.excallAllocated = true;
  assert.equal(await dispatch(state, [65, 6, -1, 2, 4]), 0);
  assert.notEqual(state.systemCounters.get(2).pausedAt, undefined, 'op 4 pauses');
  assert.equal(await dispatch(state, [65, 6, -1, 16, 4]), 0, 'counter OOB no-op');
  assert.equal(state.systemCounters.has(16), false);

  // cmd:86.1.6 cancel input includes VK_ESCAPE/VK_Z and pad B, with key-disable gate.
  state.historyOpen = false;
  state.display.inputState = (button, op) => (button === 1 && op === 6 ? 1 : 0);
  state.display.virtualKeyState = () => 0;
  state.joypad.state = () => 0;
  assert.equal(await dispatch(state, [86, 1, 6]), 1, 'right mouse button is cancel');
  state.display.inputState = () => 0;
  state.display.virtualKeyState = (vk, op) => (vk === 27 && op === 6 ? 1 : 0);
  assert.equal(await dispatch(state, [86, 1, 6]), 1, 'Esc is cancel down');
  state.display.isShortcutKeyDisabled = (vk) => vk === 27;
  assert.equal(await dispatch(state, [86, 1, 6]), 0, 'disabled cancel key ignored');
  state.display.virtualKeyState = (vk, op) => (vk === 90 && op === 6 ? 1 : 0);
  assert.equal(await dispatch(state, [86, 1, 6]), 1, 'Z is cancel down');
  state.display.virtualKeyState = () => 0;
  state.joypad.state = (code, op) => (code === 5 && op === 6 ? 1 : 0);
  assert.equal(await dispatch(state, [86, 1, 6]), 1, 'pad B code 5 cancel down');
});

test('prop:188.3.0 prop:188.4.0 joypad trigger reads through siglusProperty and write no-ops', () => {
  const {state} = makeRouterState();
  const joypad = new SiglusJoypad();
  const buttons = Array.from({length: 16}, () => ({pressed: false, value: 0}));
  joypad.sample({mapping: 'standard', buttons, axes: [0, 0, 0, 0]});
  buttons[6] = {pressed: false, value: 128 / 255};
  buttons[7] = {pressed: false, value: 64 / 255};
  joypad.sample({mapping: 'standard', buttons, axes: [0, 0, 0, 0]});
  state.joypad = joypad;
  assert.equal(siglusProperty(state, [188, 3, 0]), 128, 'LT trigger through property path');
  assert.equal(siglusProperty(state, [188, 4, 0]), 64, 'RT trigger through property path');
  // A property write path returns the live value without corrupting the pad.
  assert.equal(siglusProperty(state, [188, 3, 0], 9), 128);
  assert.equal(siglusProperty(state, [188, 3, 0]), 128);
  assert.equal(siglusProperty(state, [188, 3, 1]), 0, 'invalid trigger op is handled 0');
  const axes = new SiglusJoypad();
  axes.sample({
    mapping: 'standard',
    buttons,
    axes: [0.25, -0.25, 0, 0],
  });
  state.joypad = axes;
  assert.equal(siglusProperty(state, [188, 1, 0]), 8192, 'axis_x property');
  assert.equal(siglusProperty(state, [188, 1, 1]), -8192, 'axis_y property');
});

test('gameexe:OBJECT.NNN.USE scalar/range flags gate persistence (0x699d00/0x69d250)', () => {
  const config = new Map([
    ['OBJECT.CNT', '12'],
    ['OBJECT.005.USE', '0'],
    ['OBJECT.006.USE', 'not-a-number'],
    ['OBJECT.007.USE', '4294967296'],
  ]);
  const flags = parseObjectFlags(config);
  assert.equal(flags.noUse.has(5), true, 'scalar USE=0 hides slot 5');
  assert.equal(flags.noUse.has(6), false, 'non-numeric USE retains preset 1');
  assert.equal(flags.noUse.has(7), true, 'digit string wrapping to 0 hides slot 7');
  const state = {game: {config}};
  assert.equal(siglusObjectPersisted(state, 5), false);
  assert.equal(siglusObjectPersisted(state, 6), true);
  assert.equal(siglusObjectPersisted(state, 7), false);
  assert.equal(siglusObjectPersisted(state, 8), true);
  const rangeConfig = new Map([
    ['OBJECT.CNT', '12'],
    ['OBJECT.000-010.USE', '0'],
    ['OBJECT.005.USE', '1'],
  ]);
  const rangeState = {game: {config: rangeConfig}};
  assert.equal(siglusObjectPersisted(rangeState, 0), false, 'range start hides');
  assert.equal(siglusObjectPersisted(rangeState, 10), false, 'range end hides');
  assert.equal(siglusObjectPersisted(rangeState, 5), true, 'later scalar USE=1 restores');
  assert.equal(siglusObjectPersisted(rangeState, 11), true, 'outside range untouched');
  rangeConfig.set('OBJECT.009-012.USE', '0');
  assert.equal(siglusObjectPersisted(rangeState, 9), false, 'second range hides');
  assert.equal(siglusObjectPersisted(rangeState, 12), true, 'range endpoint >= count rejected');
  rangeConfig.set('OBJECT.000-003.SPACE_HIDE', '1');
  assert.deepEqual(
    [...parseSpaceHideObjectIds(rangeConfig)].sort((a, b) => a - b),
    [0, 1, 2, 3],
  );
});

test('cmd:35.-1.*.6 VM global string-list element reports code-unit length', async () => {
  const b = makeBuilder();
  b.assignStr([35, -1, 2], 0); // global M[2] = 'A😀z' (4 UTF-16 code units)
  b.execInto(0, [35, -1, 2, 6], [], [], 10);
  b.execInto(1, [35, -1, 3, 6], [], [], 10); // unset element -> ''
  b.code.push(0x16);
  const scene = vmScene('test', b.code, ['A😀z']);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  assert.equal(props.get(b.out(0)), 4);
  assert.equal(props.get(b.out(1)), 0);
});

test('cmd:52.-1.*.1 pcmevent start_loop builds a looping PCM event sequence', async () => {
  const stopped = [];
  const state = {
    controller: new AbortController(),
    pcmEvents: new Map(),
    skipping: false,
    game: {config: new Map(), saveKey: 'sp-direct-pcm'},
    audio: {
      pcm: async () => {},
      effect: async () => {},
      effectDurationMs: async () => 0,
      stop: (channel, fade) => stopped.push([channel, fade]),
    },
  };
  try {
    const result = await executeSiglusPcmeventCommand(
      state,
      4,
      1,
      command([52, -1, 4, 1], [2, ['loop_a', 100, 200], ['loop_b', 300, 500]]),
    );
    assert.equal(result, 0);
    const config = state.pcmEvents.get(4)?.config;
    assert.equal(config?.mode, 'loop');
    assert.equal(config?.pcmchNo, 2);
    assert.deepEqual(config?.entries, [
      {file: 'loop_a', minTime: 100, maxTime: 200, probability: 1},
      {file: 'loop_b', minTime: 300, maxTime: 500, probability: 1},
    ]);
    // op 3 stop(1) fades the pcm channel and removes the slot.
    await executeSiglusPcmeventCommand(state, 4, 3, command([52, -1, 4, 3], [1]));
    assert.equal(state.pcmEvents.has(4), false);
    assert.deepEqual(stopped, [['pcm2', 100]]);
  } finally {
    state.controller.abort();
    for (const event of state.pcmEvents.values()) event.cancel(false);
  }
});

// --- stage.mwnd parity ------------------------------------------------------

test('mwnd target ops 0/14/38/45/46/49/64/65/80/83 execute native semantics', async () => {
  const {state, calls, config, display} = makeMwndState();
  const lastWaku = () => calls.filter((c) => Array.isArray(c) && c[0] === 'setMessageWakus').at(-1);

  // op 0 (0x553f4c -> 0x5e7e80): WAKU frame/name swap with -2 Gameexe defaults.
  assert.equal(await mwnd(state, [38, 3, -1, 0, 0], [2, 11]), 0);
  assert.deepEqual(lastWaku(), ['setMessageWakus', 0, 2, 11]);
  assert.deepEqual(state.mwndWindowOverrides.get(0).waku, [2, 11]);
  await mwnd(state, [38, 3, -1, 0, 0], [-2, -2]);
  assert.deepEqual(lastWaku(), ['setMessageWakus', 0, 0, 1], 'layout defaults for -2');
  await mwnd(state, [38, 3, -1, 0, 0], []);
  assert.deepEqual(lastWaku(), ['setMessageWakus', 0, 0, 1], 'argc 0 defaults');

  // op 14 (0x5540df): early-exit when already closed, full close otherwise.
  state.messageFaces.set(0, new Map([[1, {name: 'face'}]]));
  state.pageVoices = [{id: 1}];
  state.pendingText = true;
  display.open = false;
  assert.equal(await mwnd(state, [38, 3, -1, 0, 14]), 0);
  assert.equal(state.messageFaces.has(0), true, 'closed window exits before clearing faces');
  assert.equal(calls.includes('closeMessage'), false);
  display.open = true;
  assert.equal(await mwnd(state, [38, 3, -1, 0, 14]), 0);
  assert.equal(state.messageFaces.has(0), false);
  assert.equal(state.pageVoices.length, 0);
  assert.equal(state.pendingText, false);
  assert.equal(calls.includes('closeMessage'), true);

  // op 49 (0x55410e): begins a message block on the current window only.
  state.pendingText = false;
  assert.equal(await mwnd(state, [38, 3, -1, 0, 49]), 0);
  assert.equal(state.pendingText, true, 'beginMessage marks pending text');

  // ops 38/45/46: close animation type/time overrides.
  assert.equal(await mwnd(state, [38, 3, -1, 0, 38]), 3, 'default close anime type');
  assert.equal(await mwnd(state, [38, 3, -1, 0, 46]), 300, 'default close anime time');
  assert.equal(await mwnd(state, [38, 3, -1, 0, 45], [7.9]), 0);
  assert.equal(await mwnd(state, [38, 3, -1, 0, 38]), 7, 'close type override');
  assert.equal(await mwnd(state, [38, 3, -1, 0, 46]), 300, 'time override untouched');
  assert.equal(state.messageCloseAnimations.get(0).type, 7);

  // ops 64/65: finishMessageClose and check_open.
  display.open = true;
  assert.equal(await mwnd(state, [38, 3, -1, 0, 65]), 1);
  assert.equal(await mwnd(state, [38, 3, -1, 1, 65]), 0, 'other window check_open = 0');
  assert.equal(await mwnd(state, [38, 3, -1, 0, 64]), 0);
  assert.equal(calls.at(-1), 'finishMessageClose');
  display.open = false;
  assert.equal(await mwnd(state, [38, 3, -1, 0, 65]), 0);

  // ops 80/83: waku/filter file overrides vs Gameexe fallback, including
  // back-page 37.3.-1.*.83 isolation (reads Gameexe, ignores front override).
  config.set('MWND.000.WAKU_NO', '2');
  state.mwndWindowOverrides.clear();
  assert.equal(await mwnd(state, [38, 3, -1, 0, 80]), 'waku_two');
  assert.equal(await mwnd(state, [38, 3, -1, 0, 83]), 'filter_two');
  state.messageFrameFiles.set(0, 'custom_waku');
  state.messageFilterFiles.set(0, 'custom_filter');
  assert.equal(await mwnd(state, [38, 3, -1, 0, 80]), 'custom_waku');
  assert.equal(await mwnd(state, [38, 3, -1, 0, 83]), 'custom_filter');
  assert.equal(await mwnd(state, [37, 3, -1, 0, 83]), 'filter_two');
});

test('mwnd target ops 30/32/53 child receivers delegate and copy objects', async () => {
  const {state, calls, buttonProps} = makeMwndState();
  state.messageObjects.set(0, new Map());
  state.messageFaces.set(0, new Map());
  const source = {...emptyDrawObject(), name: 'src', x: 31, y: 42, visible: true, pattern: 2};
  state.messageObjects.get(0).set(2, source);
  const faceSource = {...emptyDrawObject(), name: 'face_src', x: 9, y: 8, visible: true};
  state.messageFaces.get(0).set(1, faceSource);

  // op 30 child copy 41: message object 2 -> 3.
  assert.equal(await mwnd(state, [38, 3, -1, 0, 30, -1, 3, 41], [[38, 3, -1, 0, 30, -1, 2]]), 0);
  const copied = state.messageObjects.get(0).get(3);
  assert.equal(copied?.x, 31);
  assert.equal(copied?.y, 42);
  assert.equal(copied?.visible, true);
  assert.equal(copied?.pattern, 2);

  // op 30.3 / op 53.3 report receiver slot counts.
  assert.equal(await mwnd(state, [38, 3, -1, 0, 30, 3]), 4, 'message object count');
  assert.equal(await mwnd(state, [38, 3, -1, 0, 53, 3]), 2, 'message face count');

  // op 53 child copy 41: face 1 -> 2.
  assert.equal(await mwnd(state, [38, 3, -1, 0, 53, -1, 2, 41], [[38, 3, -1, 0, 53, -1, 1]]), 0);
  const copiedFace = state.messageFaces.get(0).get(2);
  assert.equal(copiedFace?.x, 9);
  assert.equal(copiedFace?.y, 8);

  // op 32 button child rebuild property restore (0x555122 -> 0x559200 41).
  buttonProps.set('0.1.0', 1);
  buttonProps.set('0.1.1', 5);
  buttonProps.set('0.1.3', 7);
  buttonProps.set('0.1.4', 8);
  assert.equal(await mwnd(state, [38, 3, -1, 0, 32, -1, 2, 41], [[38, 3, -1, 0, 32, -1, 1]]), 0);
  assert.deepEqual(
    calls
      .filter((c) => c[0] === 'setMessageButtonProperty')
      .slice(-4)
      .map((c) => [c[1], c[2], c[3], c[4]]),
    [
      [0, 2, 0, 1],
      [0, 2, 1, 5],
      [0, 2, 3, 7],
      [0, 2, 4, 8],
    ],
  );
});

// --- Script and EXCALL script parity ---------------------------------------

function makeScriptState(overrides = {}) {
  const calls = [];
  const state = {
    calls,
    stagePath: (path) => path,
    usesLegacyIncludes: false,
    game: {config: new Map(), saveKey: 'sp-direct-script'},
    display: {
      setMessageFont: (...a) => calls.push(['setMessageFont', ...a]),
      setScenePaused: (v) => calls.push(['setScenePaused', v]),
      setMessageWakus: (...a) => calls.push(['setMessageWakus', ...a]),
      setMessageFrameFile: async (...a) => calls.push(['setMessageFrameFile', ...a]),
      setMessageFilterFile: async (...a) => calls.push(['setMessageFilterFile', ...a]),
      name: (v) => calls.push(['name', v]),
    },
    audio: {stop: (...a) => calls.push(['audioStop', ...a])},
    messageFaces: new Map(),
    messageObjects: new Map(),
    messageOpenAnimations: new Map(),
    messageCloseAnimations: new Map(),
    messageFrameFiles: new Map(),
    messageFilterFiles: new Map(),
    mwndWindowOverrides: new Map(),
    pendingText: true,
    pageVoices: [],
    skipAllowed: true,
    historyOpen: false,
    skip: false,
    readSkipEnabled: false,
    systemSkipDisabled: false,
    skipTriggerFired: false,
    msgAsyncMode: false,
    msgAsyncModeOnce: false,
    scriptAutoMode: false,
    scriptMwndOpenAnimeForce: false,
    scriptHideMwndDisabled: false,
    scriptFlag68: false,
    scriptFlag69: false,
    scriptFlag70: false,
    messageFont: {name: 'Base', bold: false, shadow: 0, showProportional: false},
    defaultMessageFont: {name: 'Default', bold: true, shadow: 2, showProportional: false},
    scriptFont: undefined,
    systemFont: undefined,
    options: new Map(),
    ...overrides,
  };
  return {state, calls};
}

test('script 64 and excall script 65.13 target members round-trip state', async () => {
  const {state, calls} = makeScriptState();

  // 64.4/64.16 force MWND open animation flag.
  assert.equal(await dispatch(state, [64, 16]), 0, 'force flag default');
  assert.equal(await dispatch(state, [64, 4], [1]), 0);
  assert.equal(await dispatch(state, [64, 16]), 1, 'force flag set');
  assert.equal(state.scriptMwndOpenAnimeForce, true);

  // 64.18 reads effective skip state (0x5632db -> 0x62f000).
  assert.equal(await dispatch(state, [64, 18]), 0);
  state.skip = true;
  assert.equal(await dispatch(state, [64, 18]), 1, 'physical skip reports 1');
  state.skip = false;
  state.readSkipEnabled = true;
  assert.equal(await dispatch(state, [64, 18]), 1, 'read-skip fallback');
  state.historyOpen = true;
  assert.equal(await dispatch(state, [64, 18]), 0, 'history open suppresses skip');
  state.historyOpen = false;

  // 64.22 ends persistent async_msg_mode (and once flag).
  state.msgAsyncMode = true;
  state.msgAsyncModeOnce = true;
  assert.equal(await dispatch(state, [64, 22]), 0);
  assert.equal(state.msgAsyncMode, false);
  assert.equal(state.msgAsyncModeOnce, false);

  // 64.46/47 hide-mwnd-disable on/off.
  assert.equal(await dispatch(state, [64, 46]), 0);
  assert.equal(state.scriptHideMwndDisabled, true);
  assert.equal(await dispatch(state, [64, 47]), 0);
  assert.equal(state.scriptHideMwndDisabled, false);

  // 64.68/69/70 script flags store and read back via 73/72/71.
  assert.equal(await dispatch(state, [64, 68], [1]), 0);
  assert.equal(await dispatch(state, [64, 69], [1]), 0);
  assert.equal(await dispatch(state, [64, 70], [0]), 0);
  assert.deepEqual(
    [
      await dispatch(state, [64, 73]),
      await dispatch(state, [64, 72]),
      await dispatch(state, [64, 71]),
    ],
    [1, 1, 0],
  );

  // 64.95 and 65.13.95 script font shadow getters (default -1, set, reset).
  assert.equal(await dispatch(state, [64, 95]), -1);
  assert.equal(await dispatch(state, [64, 93], [3]), 0);
  assert.equal(await dispatch(state, [64, 95]), 3);
  assert.equal(await dispatch(state, [64, 94]), 0);
  assert.equal(await dispatch(state, [64, 95]), -1);
  assert.equal(await dispatch(state, [65, 13, 95]), -1);
  assert.equal(await dispatch(state, [65, 13, 93], [5]), 0);
  assert.equal(await dispatch(state, [65, 13, 95]), 5);
  assert.equal(await dispatch(state, [65, 13, 94]), 0);
  assert.equal(await dispatch(state, [65, 13, 95]), -1);
  assert.equal(
    calls.some((c) => c[0] === 'setMessageFont'),
    false,
  );
});

// --- Syscom parity ---------------------------------------------------------

function makeSyscomState(overrides = {}) {
  const audioLevels = new Map([
    [0, 100],
    [5, 180],
  ]);
  const audioEnabled = new Map([
    [0, true],
    [5, false],
  ]);
  const calls = [];
  const state = {
    calls,
    stagePath: (path) => path,
    game: {
      config: new Map([
        ['SAVE.CNT', '4'],
        ['QUICK_SAVE.CNT', '2'],
        ['END_SAVE.CNT', '0'],
      ]),
      pack: {sceneNames: ['main'], commandNames: []},
      saveKey: 'sp-direct-syscom',
    },
    audio: {
      soundLevel: (type) => audioLevels.get(type) ?? 255,
      setSoundEnabled: (type, enabled) => {
        calls.push(['setSoundEnabled', type, enabled]);
        audioEnabled.set(type, enabled);
      },
      soundEnabled: (type) => audioEnabled.get(type) ?? true,
    },
    display: {
      fontChoices: [{name: 'Base'}, {name: 'Alt'}],
      setMessageFont: (...args) => calls.push(['setMessageFont', ...args]),
    },
    messageFont: {name: 'Base', bold: false, shadow: 0, showProportional: false},
    defaultMessageFont: {name: 'Default', bold: true, shadow: 2, showProportional: false},
    options: new Map(),
    saves: new Map(),
    quickSaves: new Map(),
    endSaves: new Map(),
    ...overrides,
  };
  return {state, calls, audioLevels, audioEnabled};
}

test('syscom target members 279/280/282/297/307/308/324 delegate audio, font and message slots', async () => {
  const {state, calls, audioEnabled} = makeSyscomState();

  assert.equal(await siglusSyscomCommand(state, 279, command([63, 279], [5])), 180);
  assert.equal(
    await siglusSyscomCommand(state, 279, command([63, 279], [31])),
    255,
    'OOB level 255',
  );
  assert.equal(await siglusSyscomCommand(state, 280, command([63, 280], [5, 1])), 0);
  assert.equal(audioEnabled.get(5), true);
  assert.deepEqual(calls.at(-1), ['setSoundEnabled', 5, true]);
  assert.equal(await siglusSyscomCommand(state, 282, command([63, 282], [5])), 1);
  assert.equal(await siglusSyscomCommand(state, 280, command([63, 280], [5, 0])), 0);
  assert.equal(await siglusSyscomCommand(state, 282, command([63, 282], [5])), 0);
  assert.equal(await siglusSyscomCommand(state, 282, command([63, 282], [32])), 1, 'OOB onoff 1');

  assert.equal(await siglusSyscomCommand(state, 297, command([63, 297], [4.9])), 0);
  assert.equal(state.messageFont.shadow, 4);
  assert.deepEqual(calls.at(-1), ['setMessageFont', 'Base', false, 4]);
  assert.equal(await siglusSyscomCommand(state, 308, command([63, 308])), 4);
  state.messageFont.bold = true;
  assert.equal(await siglusSyscomCommand(state, 307, command([63, 307])), 1);
  state.messageFont.bold = false;
  assert.equal(await siglusSyscomCommand(state, 307, command([63, 307])), 0);

  state.saves.set(1, {
    title: 'Save 1',
    comment: 'c',
    message: {text: [{text: 'Line1\r\n'}, {text: 'Line2\n'}]},
  });
  state.quickSaves.set(0, {title: 'Quick 0', message: {text: [{text: 'QuickMsg'}]}});
  assert.equal(await siglusSyscomCommand(state, 324, command([63, 324], [1])), 'Line1Line2');
  // 324 is the absolute save receiver, distinct from quick-relative 325.
  assert.equal(
    await siglusSyscomCommand(state, 324, command([63, 324], [4])),
    'QuickMsg',
    'absolute unified slot 4 crosses into quick space',
  );
  assert.equal(await siglusSyscomCommand(state, 325, command([63, 325], [0])), 'QuickMsg');
  assert.equal(await siglusSyscomCommand(state, 324, command([63, 324], [6])), '');
});

// --- VM bytecode helper (same encoding used by the cur_call batch suites) ----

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

function makeVm(scenesByName, sceneNames, hooks = {}) {
  const props = new Map();
  const commandPaths = [];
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
      command: async (command) => {
        commandPaths.push(command.path.join('.'));
        if (hooks.command) return hooks.command(command, vm, props);
        return 0;
      },
      property: (path, value) => {
        if (path[0] === 83) return undefined;
        const key = path.join('.');
        if (value !== undefined) props.set(key, value);
        return props.get(key);
      },
      message: () => {},
      trace: () => {},
    },
    new AbortController().signal,
  );
  return {vm, props, commandPaths, pack};
}

function vmScene(name, code, strings = [], entries = [0], labels = []) {
  return {
    name,
    code: Uint8Array.from(code),
    strings,
    labels,
    entries,
    properties: [],
    commands: [],
    commandNames: [],
  };
}

function makeBuilder() {
  const code = [];
  const readInto = (slot, path, form = 10) => {
    code.push(
      ...vmElm(25, -1, slot),
      ...vmElm(...path),
      0x05,
      0x20,
      ...vmI32(13),
      ...vmI32(form),
      ...vmI32(1),
    );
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

// --- cur_call declared-local target operations -----------------------------

test('cur_call string targets 83.2097152007.12/.2009.3/.2010.3/.2010.6/.2010.12/.2011.12', async () => {
  const strings = ['-42xyz', 'Hello World', 'abcdef', '999tail', '+7up'];
  const b = makeBuilder();
  const forms = Array.from({length: 12}, () => 10);
  for (const slot of [7, 9, 10, 11]) forms[slot] = 20;
  b.declSlots(forms);

  b.assignStr([83, 2097152007], 0);
  b.execInto(0, [83, 2097152007, 12], [], [], 10); // toInt -> -42
  b.assignStr([83, 2097152009], 1);
  b.execInto(1, [83, 2097152009, 3], [...vmPushInt(6), ...vmPushInt(5)], [10, 10], 20); // mid
  b.assignStr([83, 2097152010], 2);
  b.execInto(2, [83, 2097152010, 3], [...vmPushInt(2), ...vmPushInt(4)], [10, 10], 20); // mid
  b.execInto(3, [83, 2097152010, 6], [], [], 10); // cnt
  b.assignStr([83, 2097152010], 3);
  b.execInto(4, [83, 2097152010, 12], [], [], 10); // toInt
  b.assignStr([83, 2097152011], 4);
  b.execInto(5, [83, 2097152011, 12], [], [], 10); // toInt '+7up'
  b.code.push(0x16);

  const scene = vmScene('test', b.code, strings);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  assert.equal(props.get(b.out(0)), -42, 'slot7 toInt');
  assert.equal(props.get(b.out(1)), 'World', 'slot9 mid(6,5)');
  assert.equal(props.get(b.out(2)), 'cdef', 'slot10 mid(2,4)');
  assert.equal(props.get(b.out(3)), 6, 'slot10 cnt');
  assert.equal(props.get(b.out(4)), 999, 'slot10 toInt');
  assert.equal(props.get(b.out(5)), 7, 'slot11 toInt');
});

test('cur_call intlist targets .2005.10 clear, .2009.9 get_size, .2016.1/.2017.1 set-list and 2016/17/18 element props', async () => {
  const b = makeBuilder();
  const forms = Array.from({length: 19}, () => 10);
  for (const slot of [5, 9, 16, 17, 18]) forms[slot] = 11;
  b.declSlots(forms, {5: 3, 9: 4, 16: 3, 17: 2, 18: 4});

  b.assignInt([83, 2097152005, -1, 0], 10);
  b.assignInt([83, 2097152005, -1, 1], 11);
  b.execInto(0, [83, 2097152005, 9], [], [], 10); // initial size 3
  b.execVoid([83, 2097152005, 10], [], []); // clear-all
  b.execInto(1, [83, 2097152005, 9], [], [], 10); // restored size 3
  b.readInto(2, [83, 2097152005, -1, 0]); // cleared -> 0

  b.execInto(3, [83, 2097152009, 9], [], [], 10); // declared size 4

  b.execVoid(
    [83, 2097152016, 1],
    [...vmPushInt(1), ...vmPushInt(70), ...vmPushInt(71)],
    [10, 10, 10],
  );
  b.readInto(4, [83, 2097152016, -1, 0]);
  b.readInto(5, [83, 2097152016, -1, 1]);
  b.readInto(6, [83, 2097152016, -1, 2]);
  b.readInto(7, [83, 2097152016, -1, 3]);

  b.execVoid([83, 2097152017, 1], [...vmPushInt(1), ...vmPushInt(55)], [10, 10]);
  b.readInto(8, [83, 2097152017, -1, 1]);
  b.readInto(9, [83, 2097152017, -1, 0]);

  // prop:83.2097152016.-1.* / 2017 / 2018 element reads/writes and bounds.
  b.readInto(10, [83, 2097152018, -1, 0]);
  b.assignInt([83, 2097152018, -1, 0], 88);
  b.readInto(11, [83, 2097152018, -1, 0]);
  b.assignInt([83, 2097152018, -1, 4], 99); // idx >= declared size 4
  b.readInto(12, [83, 2097152018, -1, 4]);
  b.assignInt([83, 2097152018, -1, -1], 77); // negative index
  b.readInto(13, [83, 2097152018, -1, -1]);
  b.assignInt([83, 2097152017, -1, 1], 66);
  b.readInto(14, [83, 2097152017, -1, 1]);
  b.execInto(15, [83, 2097152018, 9], [], [], 10);
  b.code.push(0x16);

  const scene = vmScene('test', b.code, []);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  assert.equal(props.get(b.out(0)), 3, 'slot5 initial intlist size');
  assert.equal(props.get(b.out(1)), 3, 'slot5 clear restores initial size');
  assert.equal(props.get(b.out(2)), 0, 'slot5 clear zeroes elements');
  assert.equal(props.get(b.out(3)), 4, 'slot9 declared get_size');
  assert.deepEqual(
    [0, 1, 2, 3].map((slot) => props.get(b.out(4 + slot))),
    [0, 70, 71, 0],
    'slot16 set-list writes start 1..2 and drops OOB',
  );
  assert.equal(props.get(b.out(8)), 55, 'slot17 set-list element 1');
  assert.equal(props.get(b.out(9)), 0, 'slot17 element 0 untouched');
  assert.equal(props.get(b.out(10)), 0, '2018 element default 0');
  assert.equal(props.get(b.out(11)), 88, '2018 element stores/reads');
  assert.equal(props.get(b.out(12)), 0, '2018 OOB element rejected');
  assert.equal(props.get(b.out(13)), 0, '2018 negative element rejected');
  assert.equal(props.get(b.out(14)), 66, '2017 element property round-trips');
  assert.equal(props.get(b.out(15)), 4, '2018 list size survives writes');
});

// --- Stage-object / EXCALL object command + property parity ----------------

function makeObjectState(overridesHook = {}) {
  const calls = [];
  const dirtyCalls = [];
  const faStarts = [];
  const faEnds = [];
  const buttonStates = new Map();
  const movies = [];
  const frontRoot = {...emptyDrawObject(), name: 'front_root'};
  const backRoot = {...emptyDrawObject(), name: 'back_root'};
  const display = {
    objectGraphic: async (name, pattern) => ({
      width: 100 + pattern,
      height: 50 + pattern,
      x: 0,
      y: 0,
      centerX: 0,
      centerY: 0,
      name,
      pattern,
    }),
    graphicCutCount: async (name) => {
      calls.push(['graphicCutCount', name]);
      return 7;
    },
    graphicPixelChannel: () => 0,
    rectangle: (width, height) => ({
      width,
      height,
      x: 0,
      y: 0,
      centerX: 0,
      centerY: 0,
    }),
    numberGraphic: async () => ({width: 8, height: 8, x: 0, y: 0, centerX: 0, centerY: 0}),
    numberedLooseGraphic: async () => undefined,
    savedThumbnail: async () => ({width: 1, height: 1, x: 0, y: 0, centerX: 0, centerY: 0}),
    openMovie: async (name, loop) => {
      const movie = {
        name,
        loop,
        playing: false,
        play() {
          this.playing = true;
        },
        pause() {
          this.playing = false;
        },
        close() {},
      };
      movies.push(movie);
      return movie;
    },
    buttonState: (group, pressed) => buttonStates.get(`${group}.${pressed}`) ?? -1,
  };
  const state = {
    calls,
    stagePath: (path) => path,
    game: {
      config: new Map([
        ['OBJECT.CNT', '64'],
        ['BUTTON_ACTION.0', 'a'],
        ['BUTTON_ACTION.1', 'b'],
        ['BUTTON_ACTION.2', 'c'],
      ]),
      saveKey: 'sp-direct-object',
      pack: {sceneNames: ['main'], commandNames: [], propertyNames: []},
    },
    display,
    objects: [new Map([[5, frontRoot]]), new Map([[5, backRoot]])],
    messageObjects: new Map(),
    messageFaces: new Map(),
    excallFlags: new Map(),
    systemObjects: undefined,
    systemBackObjects: undefined,
    systemFrontObjects: undefined,
    frameActions: new Map(),
    frameActionCounters: new Map(),
    endingFrameActions: new Set(),
    objectMovies: new Set(),
    activeGroups: new Set(),
    decisions: new Map(),
    mwndBtnTouchEnabled: true,
    cgTable: new Map(),
    cgFlags: new Map(),
    namaeValues: new Map(),
    galleryFlags: new Map(),
    system: new Map(),
    groupProps: new Map(),
    castAnchors: new Map(),
    stageProperties: new Map(),
    unhandledProperties: new Map(),
    messageFont: {name: 'TestFont', bold: false, shadow: 0, showProportional: false},
    renderObjects: async () => {
      state.renderCount = (state.renderCount ?? 0) + 1;
    },
    delay: async (ms, skippable) => {
      calls.push(['delay', ms, skippable]);
      return state.delayResult ?? 0;
    },
    markObjectsDirty: (path, moved) => dirtyCalls.push({path: [...path], moved}),
    startFrameAction: async (...args) => {
      faStarts.push(args);
    },
    endFrameAction: async (path) => {
      faEnds.push([...path]);
    },
    ...(overridesHook ?? {}),
  };
  state.objectCommand = async (cmd) => siglusObjectCommand(state, cmd);
  state.frameActionCounter = (faPath, member, args = []) =>
    siglusFrameActionCounter(state, faPath, member, args);
  return {
    state,
    calls,
    dirtyCalls,
    faStarts,
    faEnds,
    buttonStates,
    movies,
    front: state.objects[0],
    back: state.objects[1],
    frontRoot,
    backRoot,
  };
}

test('stage.object command targets: 25/36/52.0.14/64.7/67.7/68.7/69.0/73.0/75.7/75.9/76.7/113/115/140', async (t) => {
  t.mock.method(performance, 'now', () => 1000);
  const {state, calls, faStarts, front} = makeObjectState();
  const cmd = (path, args = []) => siglusObjectCommand(state, command(path, args));

  // cmd:38.2.-1.*.25 width query (JT[25] 0x55a9d3 -> 0x5ff5c0).
  front.set(5, {
    ...emptyDrawObject(),
    type: 2,
    name: 'g',
    frames: [{width: 320, height: 240, x: 0, y: 0}],
  });
  assert.equal(await cmd([38, 2, -1, 5, 25]), 240, 'command 25 is height');
  assert.equal(await cmd([38, 2, -1, 5, 25], [0]), 240);
  assert.equal(await cmd([38, 2, -1, 5, 25], [-1]), 0, 'negative pattern rejected');

  // cmd:38.2.-1.*.36 free resource block keeps transform slot.
  const freed = front.get(5);
  assert.equal(await cmd([38, 2, -1, 5, 36]), 0);
  assert.equal(freed.type, 0, 'free clears type');
  assert.equal(front.has(5), true, 'free keeps slot record');

  // cmd:38.2.-1.*.52.0.14 frame_action check_active via py counter dispatcher.
  const faPath = [38, 2, -1, 5, 52];
  state.frameActions.set('38.2.-1.5.52', {path: faPath, realTime: false});
  state.frameActionCounters.set('38.2.-1.5.52', {start: 900, from: 0});
  assert.equal(await dispatch(state, [38, 2, -1, 5, 52, 0, 14]), 1, 'active before pause');
  assert.equal(await dispatch(state, [38, 2, -1, 5, 52, 0, 4]), 0, 'pause op4');
  assert.equal(await dispatch(state, [38, 2, -1, 5, 52, 0, 14]), 0, 'paused is inactive');
  assert.equal(await dispatch(state, [38, 2, -1, 5, 52, 0, 5]), 0, 'resume op5');
  assert.equal(await dispatch(state, [38, 2, -1, 5, 52, 0, 14]), 1, 'resumed active');
  state.frameActions.clear();
  state.frameActionCounters.clear();

  // Recreate object 5 for event/property tests.
  const obj = {
    ...emptyDrawObject(),
    name: 'ev',
    x: 0,
    y: 0,
    scale: [1000, 1000],
    transparency: 255,
  };
  front.set(5, obj);

  // cmd:38.2.-1.*.64.7 y set_real (fast DOM event path).
  assert.equal(await cmd([38, 2, -1, 5, 64, 7], [120, 300, 0, 1]), 0);
  assert.equal(obj.y, 120);
  assert.equal(obj.positionEvents?.y?.time?.duration, 300, 'fast DOM y position event');
  assert.deepEqual(
    {
      mode: obj.intEvents?.get('ch:64')?.mode,
      from: obj.intEvents?.get('ch:64')?.from,
      target: obj.intEvents?.get('ch:64')?.target,
      duration: obj.intEvents?.get('ch:64')?.duration,
      easing: obj.intEvents?.get('ch:64')?.easing,
    },
    {mode: 0, from: 0, target: 120, duration: 300, easing: 1},
  );

  // cmd:38.2.-1.*.67.7 scale_x set_real and .68.7 scale_y set_real.
  assert.equal(await cmd([38, 2, -1, 5, 67, 7], [2, 400, 0, 2]), 0);
  assert.equal(await cmd([38, 2, -1, 5, 68, 7], [3, 500, 10, 0]), 0);
  assert.deepEqual(obj.scale, [2, 3]);
  assert.equal(obj.intEvents.get('ch:67').target, 2);
  assert.equal(obj.intEvents.get('ch:68').delay, 10);
  assert.equal(obj.scaleEvents?.x?.time?.duration, 400, 'fast DOM scale_x event');
  assert.equal(obj.scaleEvents?.y?.time?.delay, 10, 'fast DOM scale_y event');

  // cmd:38.2.-1.*.69.0 rotate_x set, .73.0 mono set, .75.7 bright set_real.
  assert.equal(await cmd([38, 2, -1, 5, 69, 0], [15, 250, 5, 1]), 0);
  assert.equal(obj.rotateX, 15);
  assert.equal(obj.intEvents.get('ch:69').delay, 5);
  assert.equal(await cmd([38, 2, -1, 5, 73, 0], [77, 200, 0, 0]), 0);
  assert.equal(obj.colorProps.mono, 77);
  assert.equal(await cmd([38, 2, -1, 5, 75, 7], [88, 250, 0, 0]), 0);
  assert.equal(obj.colorProps.bright, 88);
  assert.equal(obj.intEvents.get('ch:75').target, 88);

  // cmd:38.2.-1.*.75.9 bright turn_real keeps base value, stores mode 2 event.
  assert.equal(await cmd([38, 2, -1, 5, 75, 9], [10, 90, 400, 20, 1]), 0);
  assert.equal(obj.colorProps.bright, 88, 'turn does not overwrite base value');
  assert.deepEqual(
    {
      mode: obj.intEvents.get('ch:75').mode,
      from: obj.intEvents.get('ch:75').from,
      target: obj.intEvents.get('ch:75').target,
      duration: obj.intEvents.get('ch:75').duration,
      delay: obj.intEvents.get('ch:75').delay,
      easing: obj.intEvents.get('ch:75').easing,
      endAt: obj.intEvents.get('ch:75').endAt,
    },
    {mode: 2, from: 10, target: 90, duration: 400, delay: 20, easing: 1, endAt: Infinity},
  );

  // cmd:38.2.-1.*.76.7 dark set_real.
  assert.equal(await cmd([38, 2, -1, 5, 76, 7], [66, 300, 0, 1]), 0);
  assert.equal(obj.colorProps.dark, 66);
  assert.equal(obj.intEvents.get('ch:76').target, 66);

  // cmd:38.2.-1.*.113.-1.*.2 y_rep_eve[0] turn stores offset event.
  obj.offsetEventCounts = {y: 2};
  assert.equal(await cmd([38, 2, -1, 5, 113, -1, 0, 2], [10, 90, 200, 5, 1]), 0);
  const offsetEvent = obj.offsetEvents.y.get(0);
  assert.equal(offsetEvent.from, 10);
  assert.equal(offsetEvent.to, 90);
  assert.equal(offsetEvent.time.duration, 200);
  assert.equal(offsetEvent.time.delay, 5);
  assert.equal(offsetEvent.time.easing, eventEasing(1));
  assert.equal(offsetEvent.time.direction, 'alternate');
  assert.equal(offsetEvent.time.iterations, Infinity);

  // cmd:38.2.-1.*.140.-1.*.7 tr_rep_eve[0] set_real stores transparency base.
  obj.offsetEventCounts.tr = 2;
  assert.equal(await cmd([38, 2, -1, 5, 140, -1, 0, 7], [200, 100, 0, 1]), 0);
  assert.equal(obj.trOffsets[0], 200);
  assert.equal(obj.intEvents.get('tr_rep:0').from, 255);
  assert.equal(obj.intEvents.get('tr_rep:0').target, 200);

  // cmd:38.2.-1.*.115.-1.*.3 frame_action_ch start_real forwards realTime true.
  obj.frameActionChannelCount = 2;
  assert.equal(await cmd([38, 2, -1, 5, 115, -1, 0, 3], [300, 'cb_frame', 7]), 0);
  assert.equal(faStarts.length, 1);
  assert.equal(faStarts[0][2], 300, 'endTime');
  assert.equal(faStarts[0][3], 'cb_frame', 'callback command');
  assert.deepEqual(faStarts[0][4], [7], 'extra args');
  assert.equal(faStarts[0][5], true, 'realTime overload');
  assert.equal(
    calls.some((c) => c[0] === 'delay'),
    false,
  );
});

test('stage.object targets 124/125/138/142/169/188 and EXCALL 64.0/72.7/160', async () => {
  const {state, calls, buttonStates, front} = makeObjectState();
  const obj = {
    ...emptyDrawObject(),
    name: 'movie_obj',
    type: 2,
    visible: true,
    button: {id: 77, group: 10, actionNo: 1},
    movie: {
      active: true,
      playing: true,
      duration: 1000,
      rawTime: 1250,
      pauses: 0,
      plays: 0,
      pause() {
        this.pauses++;
        this.playing = false;
      },
      play() {
        this.plays++;
        this.playing = true;
      },
    },
  };
  front.set(5, obj);
  const cmd = (path, args = []) => siglusObjectCommand(state, command(path, args));

  // cmd:38.2.-1.*.124 button result precedence + OOB action.
  assert.equal(await cmd([38, 2, -1, 5, 124]), 0, 'default no group');
  obj.buttonState = 'select';
  assert.equal(await cmd([38, 2, -1, 5, 124]), 3, 'select wins');
  obj.buttonState = 'normal';
  obj.disabled = true;
  assert.equal(await cmd([38, 2, -1, 5, 124]), 4, 'disabled');
  obj.disabled = false;
  state.decisions.set(10, 77);
  assert.equal(await cmd([38, 2, -1, 5, 124]), 2, 'decided group -> 2');
  state.decisions.delete(10);
  buttonStates.set('10.false', 77);
  assert.equal(await cmd([38, 2, -1, 5, 124]), 1, 'hovered -> 1');
  buttonStates.set('10.true', 77);
  buttonStates.delete('10.false');
  assert.equal(await cmd([38, 2, -1, 5, 124]), 2, 'pushed -> 2');
  buttonStates.delete('10.false');
  buttonStates.delete('10.true');
  obj.button.actionNo = 99;
  assert.equal(await cmd([38, 2, -1, 5, 124]), 0, 'OOB action number first');

  // cmd:38.2.-1.*.125 pause movie; cmd:38.2.-1.*.138 movie time.
  assert.equal(await cmd([38, 2, -1, 5, 125]), 0);
  assert.equal(obj.movie.pauses, 1, 'pause called');
  assert.equal(await cmd([38, 2, -1, 5, 138]), 250, 'rawTime % duration');
  obj.movie.rawTime = -250;
  assert.equal(await cmd([38, 2, -1, 5, 138]), -250, 'signed remainder');
  obj.movie.rawTime = 1250;

  // cmd:38.2.-1.*.142 movie_wait_key passes skippable true to waitObjectMovie.
  state.waitObjectMovie = async (movie, skippable) => {
    calls.push(['waitObjectMovie', skippable]);
    return 1;
  };
  assert.equal(await cmd([38, 2, -1, 5, 142]), 1);
  assert.deepEqual(calls.at(-1), ['waitObjectMovie', true]);

  // cmd:38.2.-1.*.169 cut count for type-2 graphic; non-graphic returns 0.
  assert.equal(await cmd([38, 2, -1, 5, 169]), 7);
  obj.type = 0;
  assert.equal(await cmd([38, 2, -1, 5, 169]), 0);

  // cmd:38.2.-1.*.188 get_button_no.
  assert.equal(await cmd([38, 2, -1, 5, 188]), 77);
  obj.button = undefined;
  assert.equal(await cmd([38, 2, -1, 5, 188]), 0, 'missing button -> 0');

  // EXCALL object receivers: systemObjects (front) and systemBackObjects (back).
  state.excallAllocated = true;
  const excallFront = {...emptyDrawObject(), name: 'exfront', y: 0, transparency: 255};
  const excallBack = {...emptyDrawObject(), name: 'exback', flags: [11, 22]};
  state.systemObjects = new Map([[5, excallFront]]);
  state.systemBackObjects = new Map([[5, excallBack]]);

  // cmd:65.1.2.-1.*.160 set_clip normalizes use flag (setne) and bounds.
  assert.equal(await dispatch(state, [65, 1, 2, -1, 5, 160], [2, 11, 22, 33, 44]), 0);
  assert.deepEqual(excallFront.clip, [1, 11, 22, 33, 44]);
  assert.equal(await dispatch(state, [65, 1, 2, -1, 5, 160], [0, 1, 2, 3, 4]), 0);
  assert.deepEqual(excallFront.clip, [0, 1, 2, 3, 4]);

  // cmd:65.1.2.-1.*.64.0 EXCALL y event set.
  assert.equal(await dispatch(state, [65, 1, 2, -1, 5, 64, 0], [55, 100, 0, 1]), 0);
  assert.equal(excallFront.y, 55);
  assert.equal(excallFront.intEvents.get('ch:64').target, 55);

  // cmd:65.1.2.-1.*.72.7 EXCALL opacity set_real.
  assert.equal(await dispatch(state, [65, 1, 2, -1, 5, 72, 7], [200, 300, 10, 1]), 0);
  assert.equal(excallFront.transparency, 200);
  assert.deepEqual(excallFront.opacity, [200, 300, 10, 1, 255]);
  assert.equal(excallFront.intEvents.get('ch:72').target, 200);

  // prop:65.2.2.-1.*.111.-1.* EXCALL back object.f intlist element.
  assert.equal(siglusProperty(state, [65, 2, 2, -1, 5, 111, -1, 1]), 22);
  assert.equal(siglusProperty(state, [65, 2, 2, -1, 5, 111, -1, 1], 77), 77);
  assert.deepEqual(excallBack.flags, [11, 77]);
  assert.equal(siglusProperty(state, [65, 2, 2, -1, 5, 111, -1, 2]), 0, 'OOB f[] -> 0');
  assert.equal(siglusProperty(state, [65, 2, 2, -1, 5, 111, -1, 2], 99), 0);
  assert.deepEqual(excallBack.flags, [11, 77], 'OOB write ignored');
});

test('stage.object property targets 55/92/15/57/58/59/32/33/34 clamp and dirty', () => {
  const {state, dirtyCalls, frontRoot, backRoot} = makeObjectState();
  const prop = (path, value) => siglusProperty(state, path, value);

  // prop:37.2.-1.*.55 order raw int32 round-trip.
  assert.equal(prop([37, 2, -1, 5, 55]), 0);
  assert.equal(prop([37, 2, -1, 5, 55], 150.9), 150);
  assert.equal(backRoot.order, 150);
  assert.equal(prop([37, 2, -1, 5, 55]), 150);
  const beforeOrder = dirtyCalls.length;
  assert.equal(prop([37, 2, -1, 5, 55], 150), 150);
  assert.equal(dirtyCalls.length, beforeOrder, 'no-op order write does not dirty');

  // prop:37.2.-1.*.92 and prop:38.2.-1.*.92 wipe_erase boolean.
  assert.equal(prop([37, 2, -1, 5, 92]), 0);
  assert.equal(prop([37, 2, -1, 5, 92], 3), 1);
  assert.equal(backRoot.wipeErase, true);
  assert.equal(prop([38, 2, -1, 5, 92], 1), 1);
  assert.equal(frontRoot.wipeErase, true);
  assert.equal(prop([38, 2, -1, 5, 92], 0), 0);

  // prop:38.2.-1.*.15 rotate_x int32 truncation and dirty on change.
  assert.equal(prop([38, 2, -1, 5, 15]), 0);
  const beforeRot = dirtyCalls.length;
  assert.equal(prop([38, 2, -1, 5, 15], 33.9), 33);
  assert.equal(frontRoot.rotateX, 33);
  assert.equal(dirtyCalls.length, beforeRot + 1);
  assert.equal(prop([38, 2, -1, 5, 15]), 33);

  // prop:38.2.-1.*.57/58/59 color add clamps [0,255] and int32 truncates.
  assert.equal(prop([38, 2, -1, 5, 57], 300), 255);
  assert.equal(prop([38, 2, -1, 5, 58], -5), 0);
  assert.equal(prop([38, 2, -1, 5, 59], 44.9), 44);
  assert.deepEqual(
    [frontRoot.colorProps.addR, frontRoot.colorProps.addG ?? 0, frontRoot.colorProps.addB],
    [255, 0, 44],
  );
  assert.equal(prop([38, 2, -1, 5, 57]), 255);
  assert.equal(prop([38, 2, -1, 5, 58]), 0);
  assert.equal(prop([38, 2, -1, 5, 59]), 44);

  // prop:65.1.2.-1.*.32/33/34 EXCALL front color RGB clamps.
  state.excallAllocated = true;
  const ex = {...emptyDrawObject(), name: 'excolor'};
  state.systemObjects = new Map([[5, ex]]);
  assert.equal(prop([65, 1, 2, -1, 5, 32], 256), 255);
  assert.equal(prop([65, 1, 2, -1, 5, 33], -1), 0);
  assert.equal(prop([65, 1, 2, -1, 5, 34], 128.9), 128);
  assert.deepEqual(
    [ex.colorProps.colorR, ex.colorProps.colorG ?? 0, ex.colorProps.colorB],
    [255, 0, 128],
  );
  assert.equal(prop([65, 1, 2, -1, 5, 32]), 255);
});
