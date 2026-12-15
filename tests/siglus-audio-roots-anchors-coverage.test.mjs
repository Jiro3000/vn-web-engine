import assert from 'node:assert/strict';
import test from 'node:test';
import {siglusDispatchCommand} from '../dist/engines/siglus/command-router.js';
import {
  executeSiglusKoeCommand,
  executeSiglusPcmchCommand,
} from '../dist/engines/siglus/audio-dispatch.js';
import {MissingSiglusVoiceError} from '../dist/engines/siglus/audio.js';
import {SiglusVm} from '../dist/engines/siglus/vm.js';
import {SiglusJoypad} from '../dist/engines/siglus/joypad.js';
import {siglusSyscomCommand} from '../dist/engines/siglus/syscom-commands.js';
import {siglusObjectCommand} from '../dist/engines/siglus/object-commands.js';
import {siglusStageMwndCommand} from '../dist/engines/siglus/mwnd-commands.js';
import {siglusObjectGraphic, siglusResource} from '../dist/engines/siglus/display-graphics.js';
import {MissingSiglusImageError} from '../dist/engines/siglus/display-masks.js';
import {decodeG00} from '../dist/formats/siglus/g00.js';
import {SiglusScenePack} from '../dist/formats/siglus/scene-pack.js';
import {xorCycle} from '../dist/formats/siglus/compression.js';
import {sceneXor, configXor} from '../dist/formats/siglus/tables.js';

// Coverage for the remaining untested implemented entries outside
// stage.object / excall.stage.object / cur_call / gameexe_key: se cases
// 45.2/45.5/45.8/45.11, koe 90/91/154, root_* singles 0/2/22/96/112/113/122,
// intlist 25.10/26.1/26.10/27.10/28.10/30.10/31.8, string list 34.-1.*.2/.6,
// joypad 188.0.-1.*.5, and the decoder.g00_loader, dispatcher.calllist,
// dispatcher.intlist_event, dispatcher.objectlist, dispatcher.pcmchlist,
// dispatcher.quakelist, loader.scene_pck and parser.gameexe.extended
// anchors. Every handler below was audited against anemoi SiglusEngine.exe
// 1.1.141.3 with /usr/bin/objdump -d --x86-asm-syntax=intel:
//   se dispatcher 0x564e00: case 2 set_volume_max at 0x56503c (al0 fade 0,
//     al1 fade=arg0, level 0xff), case 5 play_by_file_name at 0x564e4c
//     (-> 0x60ee80), case 8/10 wait at 0x564fc1/0x564fd4 (push 0/1 ->
//     0x60f150), case 11 check at 0x564fe7 (-> 0x60f220).
//   koe leaf 0x659930 (rate byte at 0x6599ae, named(1) bypass cmp at
//     0x659976); global jump table 0x551e5c: case 90 -> member 26 and
//     case 91 -> member 27 of mwnd receiver 0x553e80 at 0x55157c/0x55158b,
//     case 154 -> 0x5515f1 (push 0,0 / arg0,0 -> 0x60eaa0), 152 -> 0x55159a,
//     153 -> 0x5515cf, 155 -> 0x55160c.
//   global cases: 0 at 0x55128c (-> 0x6c1c50 MessageBoxW), 2 at 0x550b6b
//     (push 0, cl=0 -> 0x66caa0 owari), 22 at 0x55139c (-> mwnd receiver
//     member 22 at 0x554fe8 -> 0x5e9e80), 96 at 0x550fb9 (word +0x198 = 0,
//     falls into case 6 body at 0x550fc7), 112 at 0x550e29 (vector
//     nonempty setne), 113 at 0x550e1f (-> 0x65ca00), 122 at 0x55155e
//     (mwnd member 60).
//   intlist dispatcher 0x55d3d0: case 10 init at 0x55d631 (-> 0x560c70),
//     case 8 clear at 0x55d720 (first>last signed jg skip), case 1 set at
//     0x55d7c6, case 2 locked resize at 0x55d642, case 9 get_size at
//     0x55d659; string leaf 0x55e150 case 2 at 0x55e2b4 (clamp [0,len])
//     and case 6 at 0x55e249 (code-unit length at +0x10).
//   joypad receiver 0x553230: case 4 at 0x553310 tests entry+8==1 and
//     case 5 at 0x553328 tests entry+0xc==2; press leaf 0x6c0710 sets
//     +0xc=1 when 0, release leaf 0x6c0770 sets +0xc=2 when 1, tick leaf
//     0x6c0670 clears +8==1 and +0xc==2 one-shot edges.
//   quake list 0x54e8e0 -> 0x54ea00; pcmch list case 0x2c -> 0x5644d0;
//     calllist cases 0x8a..0x8d at jump table 0x551e5c (138->0x551aed,
//     140->0x551b1d, 141->0x551ae1, 139->0x551b48); object list 0x559200;
//     g00 loader 0x61b1f0 with resolution order at 0x636220; scene_pck
//     loader 0x639550 (signed word22 raw gate at 0x6a411a, size gate at
//     0x6a40f3); gameexe extended parser 0x69d250 with extra-value
//     getters at 0x56d9a5/0x56d9d6 bound by cfg+0x194.
// Known uncovered native form (no corpus path in any of the 8 games):
// global case 0x62 (98) at 0x55095c indexes 780-byte call-frame records
// via 0x54d470; the calllist anchor surface pinned here is the
// del/get/set/clear stack family (138-141) that scripts actually emit.

if (!globalThis.localStorage) {
  const store = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, String(value)),
    },
  });
}

// ---------------------------------------------------------------------------
// Router-level fake state (siglusDispatchCommand plain-object receivers)
// ---------------------------------------------------------------------------

function makeRouterState(overrides = {}) {
  const log = [];
  const rec =
    (name, ret) =>
    (...args) => {
      log.push([name, ...args]);
      return typeof ret === 'function' ? ret(...args) : ret;
    };
  const state = {
    log,
    usesLegacyIncludes: false,
    stagePath: (path) => path,
    game: {title: 'Ark Title', config: new Map([['MWND.ORDER', '200']]), saveKey: 'ark-test'},
    display: {
      messageWindow: 2,
      setMessageFrame: rec('setMessageFrame'),
      setMessageSlide: (...args) => log.push(['setMessageSlide', args]),
      startQuake: (...args) => {
        log.push(['startQuake', ...args]);
        return state._quakeDuration ?? 450;
      },
      startZoomQuake: (...args) => {
        log.push(['startZoomQuake', ...args]);
        return state._zoomDuration ?? 300;
      },
      endShake: rec('endShake'),
      quakeCheck: (...args) => {
        log.push(['quakeCheck', ...args]);
        return state._quakeCheck ?? 1;
      },
      quakeRemainingMs: (...args) => {
        log.push(['quakeRemainingMs', ...args]);
        return state._quakeRemaining ?? 0;
      },
      messageButtonCount: rec('messageButtonCount', 3),
      messageButtonPointerState: rec('messageButtonPointerState', 2),
    },
    audio: {
      setChannelLevel: rec('setChannelLevel'),
      channelLevel: rec('channelLevel', 42),
      effectStart: rec('effectStart'),
      voiceStart: rec('voiceStart'),
      stop: rec('stop'),
      channelState: (...args) => {
        log.push(['channelState', ...args]);
        return state._seState ?? 0;
      },
      pcmStart: rec('pcmStart'),
    },
    vm: {
      returnToMenu: (...args) => {
        log.push(['returnToMenu', ...args]);
        return 'MENU_SENTINEL';
      },
      callStackCount: () => state._stackCount ?? 1,
      delCallStack: (...args) => log.push(['delCallStack', ...args]),
      setCallStackCount: (...args) => log.push(['setCallStackCount', ...args]),
      clearCallStack: () => log.push(['clearCallStack']),
    },
    joypad: new SiglusJoypad(),
    playSystemSound: async (id) => log.push(['playSystemSound', id]),
    waitAudio: async (channel, skippable) => {
      log.push(['waitAudio', channel, skippable]);
      return 9;
    },
    delay: async (ms, skippable) => {
      log.push(['delay', ms, skippable]);
      return 0;
    },
    tickFrameActions: async () => log.push(['tickFrameActions']),
    renderObjects: async () => log.push(['renderObjects']),
    nextInput: async () => log.push(['nextInput']),
    sampleInputNow: () => log.push(['sampleInputNow']),
    inputSampled: true,
    systemCallActive: false,
    activeGroups: new Set(),
    savePoint: undefined,
    system: new Set([1, 2]),
    galleryFlags: new Set([5, 6]),
    persistGalleryFlags: () => log.push(['persistGalleryFlags']),
    systemOption: () => false,
    scriptMessageAnimationsDisabled: false,
    skipping: false,
    quakeStopped: false,
    recordUnhandled: (map, path) => log.push(['unhandled', ...path]),
    unhandledCommands: new Map(),
    scene: 'main',
    ...overrides,
  };
  return {state, log};
}

const rcmd = (path, args = [], named = []) => ({path, args, named, scene: 'main', line: 1});

// ---------------------------------------------------------------------------
// se (root 45) through the router
// ---------------------------------------------------------------------------

test('se 45.2 set_volume_max: level 255, fade is the sole positional arg (0x56503c)', async () => {
  const {state, log} = makeRouterState();
  assert.equal(await siglusDispatchCommand(state, rcmd([45, 2], [])), 0);
  assert.equal(await siglusDispatchCommand(state, rcmd([45, 2], [500])), 0);
  // Named-only args are not positional (al0): fade stays 0 like the native
  // edx==0 branch at 0x565041 pushing literal 0.
  assert.equal(await siglusDispatchCommand(state, rcmd([45, 2], [500], [0])), 0);
  // The fade argument is pushed raw natively (no clamp in the dispatcher).
  assert.equal(await siglusDispatchCommand(state, rcmd([45, 2], [-250])), 0);
  assert.deepEqual(log, [
    ['setChannelLevel', 'se', 255, 0],
    ['setChannelLevel', 'se', 255, 500],
    ['setChannelLevel', 'se', 255, 0],
    ['setChannelLevel', 'se', 255, -250],
  ]);
});

test('se 45.5 play_by_file_name: effectStart on the se channel with arg0 (0x564e66)', async () => {
  const {state, log} = makeRouterState();
  assert.equal(await siglusDispatchCommand(state, rcmd([45, 5], ['click.wav'])), 0);
  assert.equal(await siglusDispatchCommand(state, rcmd([45, 5], [])), 0);
  assert.deepEqual(log, [
    ['effectStart', 'se', 'click.wav'],
    ['effectStart', 'se', ''],
  ]);
});

test('se 45.8 wait and 45.11 check: non-skippable wait, state passthrough (0x564fc6/0x564fe7)', async () => {
  const {state, log} = makeRouterState();
  state._seState = 1;
  assert.equal(await siglusDispatchCommand(state, rcmd([45, 8], [])), 9);
  assert.equal(await siglusDispatchCommand(state, rcmd([45, 10], [])), 9);
  assert.equal(await siglusDispatchCommand(state, rcmd([45, 11], [])), 1);
  state._seState = 0;
  assert.equal(await siglusDispatchCommand(state, rcmd([45, 11], [])), 0);
  assert.deepEqual(log, [
    ['waitAudio', 'se', false],
    ['waitAudio', 'se', true],
    ['channelState', 'se'],
    ['channelState', 'se'],
  ]);
});

test('se interaction: set_volume_max -> play_by_file_name -> wait -> check ordering', async () => {
  const {state, log} = makeRouterState();
  state._seState = 1;
  await siglusDispatchCommand(state, rcmd([45, 2], [120]));
  await siglusDispatchCommand(state, rcmd([45, 5], ['hit.wav']));
  await siglusDispatchCommand(state, rcmd([45, 6], [12]));
  await siglusDispatchCommand(state, rcmd([45, 8], []));
  assert.equal(await siglusDispatchCommand(state, rcmd([45, 11], [])), 1);
  assert.deepEqual(log, [
    ['setChannelLevel', 'se', 255, 120],
    ['effectStart', 'se', 'hit.wav'],
    ['voiceStart', 12, 'se'],
    ['waitAudio', 'se', false],
    ['channelState', 'se'],
  ]);
});

// ---------------------------------------------------------------------------
// koe globals 90 / 91 / 154 through executeSiglusKoeCommand
// ---------------------------------------------------------------------------

function makeAudioState(overrides = {}) {
  const log = [];
  const audio = {
    stop: (...a) => log.push(['stop', ...a]),
    voiceStart: (...a) => log.push(['voiceStart', ...a]),
    voice: async (...a) => log.push(['voice', ...a]),
    channelState: () => 0,
    channelLevel: (...a) => {
      log.push(['channelLevel', ...a]);
      return 42;
    },
    setChannelLevel: (...a) => log.push(['setChannelLevel', ...a]),
    channelRemainingMs: () => 0,
    isPending: () => false,
  };
  const state = {
    audio,
    game: {config: new Map(), saveKey: 'ark-koe-test'},
    bgmListened: new Set(),
    pcmEvents: new Map(),
    controller: new AbortController(),
    delay: async () => 0,
    readFlags: new Map(),
    pageReadFlags: [],
    pageVoices: [],
    readSkipEnabled: true,
    voiceMode: 0,
    voiceSpeedSwitches: [false, false, false],
    voiceSpeedRate: 100,
    autoEnabled: false,
    scriptAutoMode: false,
    lastKoeNo: -1,
    lastKoeChar: -1,
    skipping: false,
    skipUnread: false,
    ...overrides,
  };
  return {state, log};
}

const acmd = (args, named = [], extra = {}) => ({
  path: [18],
  args,
  named,
  scene: 'main',
  line: 1,
  ...extra,
});

test('koe 90 koe_play_wait: awaited voice then non-skippable wait (member 26 at 0x554f52)', async () => {
  const {state, log} = makeAudioState({
    waitAudio: async (channel, skippable) => {
      log.push(['waitAudio', channel, skippable]);
      return 3;
    },
  });
  const result = await executeSiglusKoeCommand(state, 90, acmd([5001, 2]), 4);
  assert.equal(result, 3);
  assert.deepEqual(log, [
    ['voice', 5001, 'voice', 2, undefined, 1],
    ['waitAudio', 'voice', false],
  ]);
  assert.equal(state.lastKoeNo, 5001);
  assert.equal(state.lastKoeChar, 2);
  assert.deepEqual(state.pageVoices, [{id: 5001, character: 2}]);
});

test('koe 91 koe_play_wait_key: key-skippable wait; skipping stays silent (member 27 at 0x554fb2)', async () => {
  const {state, log} = makeAudioState({
    waitAudio: async (channel, skippable) => {
      log.push(['waitAudio', channel, skippable]);
      return 0;
    },
  });
  assert.equal(await executeSiglusKoeCommand(state, 91, acmd([5002]), 0), 0);
  assert.deepEqual(log.at(-1), ['waitAudio', 'voice', true]);
  // While skipping, op 27 does not play (the named(1) bypass at 0x659976
  // is only armed by the root-18 koe member passing that byte).
  log.length = 0;
  state.skipping = true;
  assert.equal(await executeSiglusKoeCommand(state, 91, acmd([5003, 1, 1], [1]), 0), 0);
  assert.deepEqual(log, []);
  assert.equal(state.lastKoeNo, 5003, 'latest koe is still recorded while skipping (0x659a63)');
});

test('koe 90 missing voice file: safe play returns 0 without waiting', async () => {
  const {state, log} = makeAudioState();
  state.audio.voice = async () => {
    throw new MissingSiglusVoiceError('no such voice');
  };
  assert.equal(await executeSiglusKoeCommand(state, 90, acmd([7777]), 0), 0);
  assert.deepEqual(log, [], 'no wait is entered for a missing cue');
  assert.equal(state.lastKoeNo, 7777);
});

test('koe 154 koe_set_volume_min: level 0 fade arg (case 0x9a at 0x5515f1)', async () => {
  const {state, log} = makeAudioState();
  assert.equal(await executeSiglusKoeCommand(state, 154, acmd([300]), 0), 0);
  assert.equal(await executeSiglusKoeCommand(state, 154, acmd([]), 0), 0);
  assert.equal(await executeSiglusKoeCommand(state, 152, acmd([128, 500]), 0), 0);
  assert.equal(await executeSiglusKoeCommand(state, 153, acmd([500]), 0), 0);
  assert.equal(await executeSiglusKoeCommand(state, 155, acmd([]), 0), 42);
  assert.deepEqual(log, [
    ['setChannelLevel', 'voice', 0, 300],
    ['setChannelLevel', 'voice', 0, 0],
    ['setChannelLevel', 'voice', 128, 500],
    ['setChannelLevel', 'voice', 255, 500],
    ['channelLevel', 'voice'],
  ]);
});

test('koe interaction: router [90] records the cue and router [154] drops voice level', async () => {
  const {state, log} = makeRouterState();
  Object.assign(state, makeAudioState().state);
  state.audio = {
    voice: async (...a) => log.push(['voice', ...a]),
    voiceStart: (...a) => log.push(['voiceStart', ...a]),
    setChannelLevel: (...a) => log.push(['setChannelLevel', ...a]),
    channelState: () => 0,
    channelRemainingMs: () => 0,
    isPending: () => false,
  };
  state.delay = async () => 0;
  state.waitAudio = async (channel, skippable) => {
    log.push(['waitAudio', channel, skippable]);
    return 0;
  };
  assert.equal(await siglusDispatchCommand(state, rcmd([90], [6001])), 0);
  assert.equal(await siglusDispatchCommand(state, rcmd([154], [80])), 0);
  assert.deepEqual(log, [
    ['voice', 6001, 'voice', undefined, undefined, 1],
    ['waitAudio', 'voice', false],
    ['setChannelLevel', 'voice', 0, 80],
  ]);
  assert.equal(state.lastKoeNo, 6001);
});

// ---------------------------------------------------------------------------
// Single-token root_* globals through the router
// ---------------------------------------------------------------------------

test('root 0 message_box: IDOK->0 IDCANCEL->1 normalization, %d text (case 0 at 0x55128c)', async () => {
  const {state, log} = makeRouterState();
  // No host dialog: native still calls MessageBoxW, TS records the OK
  // normalization 0 (router case 0 falls through to the shared return 0).
  assert.equal(await siglusDispatchCommand(state, rcmd([0], ['hello'])), 0);
  const seen = [];
  let raw = 1;
  state.messageBox = {
    messageBox: async (text, title, type) => {
      seen.push([text, title, type]);
      return raw;
    },
  };
  assert.equal(await siglusDispatchCommand(state, rcmd([0], ['hello'])), 0);
  raw = 2; // IDCANCEL
  assert.equal(await siglusDispatchCommand(state, rcmd([0], ['again?'])), 1);
  raw = 3; // IDABORT is not IDCANCEL: only raw 2 normalizes to 1 natively
  assert.equal(await siglusDispatchCommand(state, rcmd([0], [42])), 0);
  assert.deepEqual(seen, [
    ['hello', 'Ark Title', 0],
    ['again?', 'Ark Title', 0],
    ['42', 'Ark Title', 0],
  ]);
  assert.deepEqual(log, []);
});

test('root 2 owari: forwards to vm.returnToMenu with no args (case 2 at 0x550b6b)', async () => {
  const {state, log} = makeRouterState();
  // Native pushes literal 0 / cl=0 at 0x550b6b and ignores script args.
  assert.equal(await siglusDispatchCommand(state, rcmd([2], [9, 9])), 'MENU_SENTINEL');
  assert.deepEqual(log, [['returnToMenu']]);
});

test('root 22 set message frame: display.setMessageFrame(arg0) (member 22 at 0x554fe8)', async () => {
  const {state, log} = makeRouterState();
  assert.equal(await siglusDispatchCommand(state, rcmd([22], [7])), 0);
  assert.equal(await siglusDispatchCommand(state, rcmd([22], [])), 0);
  assert.deepEqual(log, [
    ['setMessageFrame', 7],
    ['setMessageFrame', 0],
  ]);
});

test('root 96 frame: ticks and renders, clears inputSampled, never samples input (case 96 at 0x550fb9)', async () => {
  const {state, log} = makeRouterState();
  state.systemCallActive = true;
  state.activeGroups = new Set([1]);
  state.inputSampled = true;
  assert.equal(await siglusDispatchCommand(state, rcmd([96], [])), 0);
  assert.deepEqual(log, [['tickFrameActions'], ['renderObjects']]);
  assert.equal(state.inputSampled, false);
  // Even with inputSampled already cleared, frame (96) never samples input.
  log.length = 0;
  assert.equal(await siglusDispatchCommand(state, rcmd([96], [])), 0);
  assert.deepEqual(log, [['tickFrameActions'], ['renderObjects']]);
  // Contrast disp (6): the shared body samples input only for root 6.
  log.length = 0;
  state.inputSampled = false;
  assert.equal(await siglusDispatchCommand(state, rcmd([6], [])), 0);
  assert.deepEqual(log, [
    ['tickFrameActions'],
    ['renderObjects'],
    ['nextInput'],
    ['sampleInputNow'],
  ]);
});

test('root 112/113 savepoint: presence check then clear (0x550e29 / 0x550e1f)', async () => {
  const {state} = makeRouterState();
  assert.equal(await siglusDispatchCommand(state, rcmd([112], [])), 0);
  state.savePoint = {scene: 'main'};
  assert.equal(await siglusDispatchCommand(state, rcmd([112], [])), 1);
  assert.equal(await siglusDispatchCommand(state, rcmd([113], [])), 0);
  assert.equal(state.savePoint, undefined);
  assert.equal(await siglusDispatchCommand(state, rcmd([112], [])), 0);
});

test('root 122 slide reset: setMessageSlide() with no time (mwnd member 60 at 0x55155e)', async () => {
  const {state, log} = makeRouterState();
  assert.equal(await siglusDispatchCommand(state, rcmd([122], [])), 0);
  assert.equal(await siglusDispatchCommand(state, rcmd([120], [250])), 0);
  state.scriptMessageAnimationsDisabled = true;
  assert.equal(await siglusDispatchCommand(state, rcmd([120], [250])), 0);
  assert.deepEqual(log, [
    ['setMessageSlide', []],
    ['setMessageSlide', [250]],
    ['setMessageSlide', [0]],
  ]);
});

// ---------------------------------------------------------------------------
// VM bytecode harness (intlist / string list / calllist depth)
// ---------------------------------------------------------------------------

const i32 = (v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, v >>> 24];
const pushInt = (v) => [2, ...i32(10), ...i32(v)];
const pushStr = (i) => [2, ...i32(20), ...i32(i)];
const elm = (...segs) => [8, ...segs.flatMap(pushInt)];
const cmdOp = (forms = [], retForm = 0) => [
  48,
  ...i32(0),
  ...i32(forms.length),
  ...[...forms].reverse().flatMap(i32),
  ...i32(0),
  ...i32(retForm),
];
const assignInt = (path, v) => [
  ...elm(...path),
  ...pushInt(v),
  32,
  ...i32(13),
  ...i32(10),
  ...i32(1),
];
const assignStr = (path, i) => [
  ...elm(...path),
  ...pushStr(i),
  32,
  ...i32(23),
  ...i32(20),
  ...i32(1),
];
const readProp = (path) => [...elm(...path), 5];

function makeVmPack(code, strings = [], labels = [0]) {
  const scene = {
    name: 'test',
    code: Uint8Array.from(code),
    strings,
    labels,
    entries: [0],
    properties: [],
    commands: [],
    commandNames: [],
  };
  return {
    sceneNames: ['test'],
    properties: [],
    propertyNames: [],
    commands: [],
    commandNames: [],
    commandScenes: [],
    scene: () => scene,
  };
}

async function runScene(code, {strings = [], command, flagCounts, labels} = {}) {
  const services = {
    command: command ?? (async () => 0),
    property: () => undefined,
    message: () => {},
    trace: () => {},
  };
  const vm = new SiglusVm(
    makeVmPack(code, strings, labels),
    services,
    new AbortController().signal,
    undefined,
    flagCounts,
  );
  await vm.run('test', 0);
  return vm;
}

test('intlist 26.1 set: consecutive writes, negative targets skipped, bounds enforced (0x55d7c6)', async () => {
  const flags = {flag: 8, globalFlag: 8, callFlag: 4};
  const vmA = await runScene(
    [
      ...elm(26, 1),
      ...pushInt(3),
      ...pushInt(10),
      ...pushInt(20),
      ...pushInt(30),
      ...cmdOp([10, 10, 10, 10]),
      ...elm(26, 1),
      ...pushInt(-2),
      ...pushInt(77),
      ...pushInt(88),
      ...pushInt(99),
      ...cmdOp([10, 10, 10, 10]),
      22,
    ],
    {flagCounts: flags},
  );
  assert.equal(vmA.globals.get('26.-1.3'), 10);
  assert.equal(vmA.globals.get('26.-1.4'), 20);
  assert.equal(vmA.globals.get('26.-1.5'), 30);
  assert.equal(
    vmA.globals.get('26.-1.0'),
    99,
    'negative indices are skipped by the set leaf, index 0 lands',
  );
  assert.equal(vmA.globals.has('26.-1.-1'), false);
  assert.equal(vmA.globals.has('26.-1.-2'), false);

  const vmB = await runScene(
    [...elm(26, 1), ...pushInt(7), ...pushInt(1), ...pushInt(2), ...cmdOp([10, 10, 10]), 22],
    {flagCounts: flags},
  );
  assert.equal(vmB.globals.get('26.-1.7'), 1);
  assert.equal(
    vmB.globals.has('26.-1.8'),
    false,
    'index == FLAG.CNT is out of bounds (signed jle leaf)',
  );
});

test('intlist 25.10/26.10/27.10/28.10/30.10 init: clears only its own root (0x55d631)', async () => {
  const code = [];
  for (const root of [25, 26, 27, 28, 29, 30]) code.push(...assignInt([root, -1, 0], 99));
  for (const root of [25, 26, 27, 28, 30]) code.push(...elm(root, 10), ...cmdOp([]));
  code.push(22);
  const vm = await runScene(code);
  for (const root of [25, 26, 27, 28, 30]) {
    assert.equal(vm.globals.has(`${root}.-1.0`), false, `root ${root} init deletes its keys`);
  }
  assert.equal(vm.globals.get('29.-1.0'), 99, 'untouched root 29 keeps its elements');
});

test('intlist 31.8 clear: default-zero fill, 3-arg fill, reversed range no-op (0x55d720)', async () => {
  const flags = {flag: 8, globalFlag: 8, callFlag: 4};
  const vm = await runScene(
    [
      ...assignInt([31, -1, 0], 7),
      ...assignInt([31, -1, 1], 7),
      ...assignInt([31, -1, 2], 7),
      ...assignInt([31, -1, 3], 7),
      ...elm(31, 8),
      ...pushInt(0),
      ...pushInt(1),
      ...cmdOp([10, 10]),
      ...elm(31, 8),
      ...pushInt(2),
      ...pushInt(3),
      ...pushInt(9),
      ...cmdOp([10, 10, 10]),
      ...elm(31, 8),
      ...pushInt(3),
      ...pushInt(2),
      ...pushInt(5),
      ...cmdOp([10, 10, 10]),
      ...elm(31, 8),
      ...pushInt(-3),
      ...pushInt(0),
      ...pushInt(4),
      ...cmdOp([10, 10, 10]),
      22,
    ],
    {flagCounts: flags},
  );
  assert.equal(vm.globals.get('31.-1.0'), 4, 'negative first clamps through the signed set leaf');
  assert.equal(vm.globals.get('31.-1.1'), 0, '2-arg clear fills 0');
  assert.equal(vm.globals.get('31.-1.2'), 9, '3-arg clear fills the value');
  assert.equal(vm.globals.get('31.-1.3'), 9, 'last<first clear is a no-op (signed jg at 0x55d745)');
});

test('anchor dispatcher.intlist_event: bit views, locked resize, get_size (0x55d3d0)', async () => {
  const flags = {flag: 8, globalFlag: 8, callFlag: 4};
  const saveBack = (slot, expr, retForm = 10) => [
    ...elm(29, -1, slot),
    ...expr,
    32,
    ...i32(13),
    ...i32(retForm),
    ...i32(1),
  ];
  const vm = await runScene(
    [
      // bit-view set: [26,3,1](start=8, value=1) sets bit 8 of word 0.
      ...elm(26, 3, 1),
      ...pushInt(8),
      ...pushInt(1),
      ...cmdOp([10, 10]),
      ...saveBack(0, readProp([26, -1, 0])),
      ...saveBack(1, readProp([26, 3, -1, 8])),
      // bit-view get_size: words * (32/width); width for member 3 is 1, member 4 is 2.
      ...saveBack(2, [...elm(26, 3, 9), ...cmdOp([], 10)]),
      ...saveBack(3, [...elm(26, 4, 9), ...cmdOp([], 10)]),
      // locked resize [26,2] keeps size and contents (leaf logs, no resize).
      ...assignInt([26, -1, 1], 55),
      ...elm(26, 2),
      ...pushInt(3),
      ...cmdOp([10]),
      ...saveBack(4, [...elm(26, 9), ...cmdOp([], 10)]),
      ...saveBack(5, readProp([26, -1, 1])),
      22,
    ],
    {flagCounts: flags},
  );
  assert.equal(vm.globals.get('29.-1.0'), 256, 'plain word readback shows bit 8 set');
  assert.equal(vm.globals.get('29.-1.1'), 1, 'bit-view readback masks to the view width');
  assert.equal(vm.globals.get('29.-1.2'), 256, 'get_size of the 1-bit view is 8 words * 32');
  assert.equal(vm.globals.get('29.-1.3'), 128, 'get_size of the 2-bit view is 8 words * 16');
  assert.equal(vm.globals.get('29.-1.4'), 8, 'locked resize leaves FLAG.CNT size unchanged');
  assert.equal(vm.globals.get('29.-1.5'), 55);
});

test('intlist_event init via router: 31.10 clears system, 32.10 clears gallery (0x55d631)', async () => {
  const {state, log} = makeRouterState();
  assert.equal(await siglusDispatchCommand(state, rcmd([31, 10], [])), 0);
  assert.equal(state.system.size, 0);
  assert.equal(await siglusDispatchCommand(state, rcmd([32, 10], [])), 0);
  assert.equal(state.galleryFlags.size, 0);
  assert.deepEqual(log, [['persistGalleryFlags']]);
});

test('string list 34.-1.*.2 left: count clamped to [0,len] (leaf case 2 at 0x55e2b4)', async () => {
  const leftPath = [34, -1, 2, 2];
  const vm = await runScene(
    [
      ...assignStr([34, -1, 2], 0),
      ...elm(34, -1, 9),
      ...elm(...leftPath),
      ...pushInt(2),
      ...cmdOp([10], 20),
      32,
      ...i32(23),
      ...i32(20),
      ...i32(1),
      ...elm(34, -1, 10),
      ...elm(...leftPath),
      ...pushInt(-4),
      ...cmdOp([10], 20),
      32,
      ...i32(23),
      ...i32(20),
      ...i32(1),
      ...elm(34, -1, 11),
      ...elm(...leftPath),
      ...pushInt(99),
      ...cmdOp([10], 20),
      32,
      ...i32(23),
      ...i32(20),
      ...i32(1),
      22,
    ],
    {strings: ['hello']},
  );
  assert.equal(vm.globals.get('34.-1.9'), 'he');
  assert.equal(
    vm.globals.get('34.-1.10'),
    '',
    'negative count clamps to 0 (jns/cmovg at 0x55e2c4)',
  );
  assert.equal(vm.globals.get('34.-1.11'), 'hello', 'oversized count clamps to the string length');
});

test('string list 34.-1.*.6 cnt: UTF-16 code-unit count (leaf case 6 at 0x55e249)', async () => {
  const cntPath = [34, -1, 3, 6];
  const vm = await runScene(
    [
      ...assignStr([34, -1, 3], 0),
      ...elm(29, -1, 0),
      ...elm(...cntPath),
      ...cmdOp([], 10),
      32,
      ...i32(13),
      ...i32(10),
      ...i32(1),
      ...elm(29, -1, 1),
      ...elm(34, -1, 4, 6),
      ...cmdOp([], 10),
      32,
      ...i32(13),
      ...i32(10),
      ...i32(1),
      ...elm(34, -1, 12),
      ...elm(34, -1, 3, 2),
      ...pushInt(2),
      ...cmdOp([10], 20),
      32,
      ...i32(23),
      ...i32(20),
      ...i32(1),
      22,
    ],
    {strings: ['a\uD83D\uDE00b']},
  );
  assert.equal(vm.globals.get('29.-1.0'), 4, 'astral character counts as two UTF-16 units');
  assert.equal(vm.globals.get('29.-1.1'), 0, 'unset element reads as empty string');
  assert.equal(
    vm.globals.get('34.-1.12'),
    'a\uD83D',
    'left(2) slices by code unit, splitting the pair',
  );
});

test('joypad 188.0.-1.*.5 released: press-cycle flag op5 vs edge op4 (0x55332f)', async () => {
  const {state} = makeRouterState();
  const joypad = state.joypad;
  const buttons = Array.from({length: 16}, () => ({pressed: false, value: 0}));
  const pad = {mapping: 'standard', buttons, axes: [0, 0, 0, 0]};
  const op = (code, operation) =>
    siglusDispatchCommand(state, rcmd([188, 0, -1, code, operation], []));
  joypad.sample(pad);
  assert.equal(await op(4, 5), 0, 'never pressed: no release-cycle flag');
  buttons[0] = {pressed: true, value: 1}; // standard A -> native code 4
  joypad.sample(pad);
  assert.equal(await op(4, 1), 1, 'press edge');
  assert.equal(await op(4, 5), 0, 'still held: +0xc is 1, not 2');
  joypad.sample(pad);
  assert.equal(await op(4, 1), 0, 'held button does not refire the press edge');
  buttons[0] = {pressed: false, value: 0};
  joypad.sample(pad);
  assert.equal(await op(4, 4), 1, 'released edge (+8==1 at 0x553317)');
  assert.equal(await op(4, 5), 1, 'press-cycle completed (+0xc==2 at 0x55332f)');
  assert.equal(await op(4, 6), 0);
  joypad.sample(pad);
  assert.equal(await op(4, 5), 0, 'tick leaf 0x6c0670 clears the one-shot +0xc==2 flag');
  assert.equal(await op(5, 5), 0, 'other codes stay clear');
});

// ---------------------------------------------------------------------------
// calllist stack ops (138-141) — router gates and real VM depth
// ---------------------------------------------------------------------------

test('anchor dispatcher.calllist: router gates for del/get/set/clear (cases 0x8a-0x8d)', async () => {
  const {state, log} = makeRouterState();
  state._stackCount = 7;
  assert.equal(await siglusDispatchCommand(state, rcmd([139], [])), 7);
  const vm = state.vm;
  state.vm = undefined;
  assert.equal(
    await siglusDispatchCommand(state, rcmd([139], [])),
    1,
    'missing vm defaults depth 1',
  );
  state.vm = vm;
  assert.equal(await siglusDispatchCommand(state, rcmd([138], [0])), 0);
  assert.equal(await siglusDispatchCommand(state, rcmd([138], [-3])), 0);
  assert.equal(await siglusDispatchCommand(state, rcmd([138], [2.9])), 0);
  assert.equal(await siglusDispatchCommand(state, rcmd([140], [3.9])), 0);
  assert.equal(await siglusDispatchCommand(state, rcmd([141], [])), 0);
  assert.deepEqual(log, [['delCallStack', 2], ['setCallStackCount', 3], ['clearCallStack']]);
});

test('calllist VM depth: gosub callee reads 139, del/140 gates prune the caller (0x5c71f0)', async () => {
  const save139 = (slot) => [
    ...elm(29, -1, slot),
    ...elm(139),
    ...cmdOp([], 10),
    32,
    ...i32(13),
    ...i32(10),
    ...i32(1),
  ];
  const entry = [19, ...i32(1), ...i32(0), 22];
  const callee = [
    ...save139(0),
    ...elm(140),
    ...pushInt(9),
    ...cmdOp([10]),
    ...save139(1),
    ...elm(140),
    ...pushInt(0),
    ...cmdOp([10]),
    ...save139(2),
    ...elm(138),
    ...pushInt(0),
    ...cmdOp([10]),
    ...save139(3),
    ...elm(138),
    ...pushInt(1),
    ...cmdOp([10]),
    ...save139(4),
    ...elm(141),
    ...cmdOp([]),
    ...save139(5),
    22,
  ];
  const code = [...entry, ...callee];
  let vmRef;
  const router = makeRouterState();
  const services = {
    command: async (c) => {
      router.state.vm = vmRef;
      return siglusDispatchCommand(router.state, c);
    },
    property: () => undefined,
    message: () => {},
    trace: () => {},
  };
  vmRef = new SiglusVm(
    makeVmPack(code, [], [0, entry.length]),
    services,
    new AbortController().signal,
  );
  await vmRef.run('test', 0);
  assert.equal(vmRef.globals.get('29.-1.0'), 2, 'depth inside one gosub is 2');
  assert.equal(vmRef.globals.get('29.-1.1'), 2, 'set_call_stack_cnt(9) cannot grow the stack');
  assert.equal(vmRef.globals.get('29.-1.2'), 2, 'set_call_stack_cnt(0) is a no-op, not a clamp');
  assert.equal(vmRef.globals.get('29.-1.3'), 2, 'del_call_stack(0) is router-gated off');
  assert.equal(vmRef.globals.get('29.-1.4'), 1, 'del_call_stack(1) prunes the caller frame');
  assert.equal(vmRef.globals.get('29.-1.5'), 1, 'clear_call_stack keeps the executing frame');
});

// ---------------------------------------------------------------------------
// objectlist / pcmchlist / quakelist anchors
// ---------------------------------------------------------------------------

test('anchor dispatcher.objectlist: get_size 3 and resize 4 on the 0x559200 receiver', async () => {
  const page = new Map([
    [0, {}],
    [3, {}],
    [9, {}],
  ]);
  const calls = [];
  const state = {
    game: {config: new Map([['OBJECT.CNT', '128']])},
    objectAddress: (path) =>
      path.length === 6
        ? {page, index: 5, parent: {childCount: 7}}
        : {page, index: 2, parent: {childCount: 99}},
    clearObjectFrameActions: (p) => calls.push(['clearFrameActions', ...p]),
    markObjectsDirty: (p) => calls.push(['markDirty', ...p]),
  };
  const cmd = (path, args = []) =>
    siglusObjectCommand(state, {path, args, named: [], scene: 'main', line: 1});
  assert.equal(await cmd([38, 2, 3]), 128, 'top-level get_size reads OBJECT.CNT');
  state.game.config.delete('OBJECT.CNT');
  assert.equal(await cmd([38, 2, 3]), 256, 'missing OBJECT.CNT defaults to 256');
  assert.equal(
    await cmd([37, 2, -1, 5, 93, 3]),
    7,
    'nested get_size reports the parent child count',
  );
  assert.equal(await cmd([38, 2, 4], [3]), 0);
  assert.deepEqual([...page.keys()], [0], 'resize purges entries at or beyond the new length');
  assert.deepEqual(calls, [
    ['clearFrameActions', 38, 2, -1, 3],
    ['clearFrameActions', 38, 2, -1, 9],
    ['markDirty', 38, 2, 4],
  ]);
});

test('objectlist mwnd buttons: count (33) and -1 pointer indexing via stage.mwnd (0x559315)', async () => {
  const calls = [];
  const state = {
    game: {config: new Map()},
    display: {
      messageButtonCount: (w) => {
        calls.push(['count', w]);
        return 3;
      },
      messageButtonPointerState: (w, id) => {
        calls.push(['pointer', w, id]);
        return 2;
      },
    },
  };
  const cmd = (path, args = []) =>
    siglusStageMwndCommand(state, {path, args, named: [], scene: 'main', line: 1}, path, args);
  assert.equal(await cmd([38, 3, -1, 0, 32, 3]), 3);
  assert.equal(await cmd([38, 3, -1, 0, 32, -1, 2, 124]), 2);
  assert.deepEqual(calls, [
    ['count', 0],
    ['pointer', 0, 2],
  ]);
});

test('anchor dispatcher.pcmchlist: indexed slot dispatch to the pcmch handler (case 0x2c)', async () => {
  const {state, log} = makeAudioState({
    waitAudio: async (channel, skippable) => {
      log.push(['waitAudio', channel, skippable]);
      return 5;
    },
  });
  state.audio.pcmStart = (...a) => log.push(['pcmStart', ...a]);
  state.audio.stop = (...a) => log.push(['stop', ...a]);
  assert.equal(await executeSiglusPcmchCommand(state, 2, 0, acmd(['wind.wav'])), 0);
  assert.equal(await executeSiglusPcmchCommand(state, 2, 5, acmd([])), 0);
  assert.equal(await executeSiglusPcmchCommand(state, 3, 6, acmd([])), 5);
  assert.deepEqual(log[0].slice(0, 2), ['pcmStart', 2]);
  assert.equal(log[0][2].resource, 'wind.wav');
  assert.equal(log[0][2].loop, false);
  assert.deepEqual(log.slice(1), [
    ['stop', 'pcm2', 100],
    ['waitAudio', 'pcm3', true],
  ]);

  const router = makeRouterState();
  Object.assign(router.state, state);
  router.state.audio = state.audio;
  router.state.stagePath = (p) => p;
  router.state.recordUnhandled = (m, p) => router.log.push(['unhandled', ...p]);
  assert.equal(await siglusDispatchCommand(router.state, rcmd([44, -1, 2, 0], ['rain.wav'])), 0);
  // The shared audio double records into the audio-state log.
  assert.equal(log.at(-1)[0], 'pcmStart');
  assert.equal(log.at(-1)[2].resource, 'rain.wav');
});

test('anchor dispatcher.quakelist: start/end/check/wait routing per container (0x54ea00)', async () => {
  const {state, log} = makeRouterState();
  // op 5 = start_all + wait (non-key): orders default to the full range,
  // so shakeAll is true even though MWND.ORDER is 200.
  assert.equal(
    await siglusDispatchCommand(state, rcmd([70, 25, -1, 2, 5], [0, 100, 3, [25, 2]])),
    0,
  );
  assert.deepEqual(log, [
    ['startQuake', 2, 100, 3, 0, 25, [1, 0], false, true, 'screen'],
    ['delay', 450, false],
  ]);
  // op 2 = start + wait_key, type 1 centered bidirectional, compass dir 3.
  log.length = 0;
  assert.equal(
    await siglusDispatchCommand(state, rcmd([70, 25, -1, 2, 2], [1, 100, 2, [10, 3]])),
    0,
  );
  assert.deepEqual(log, [
    ['startQuake', 2, 100, 2, 0, 10, [1, 1], true, false, 'screen'],
    ['delay', 450, true],
  ]);
  // op 0 with type 2 = zoom start, no wait.
  log.length = 0;
  assert.equal(
    await siglusDispatchCommand(state, rcmd([70, 25, -1, 2, 0], [2, 50, 1, [7, 11, 13]])),
    0,
  );
  assert.deepEqual(log, [['startZoomQuake', 2, 50, 1, 0, 7, 11, 13, false, 'screen']]);
  // Unknown quake type is a silent no-op return.
  log.length = 0;
  assert.equal(await siglusDispatchCommand(state, rcmd([70, 25, -1, 2, 0], [9, 50, 1, [7]])), 0);
  assert.deepEqual(log, []);
  // Explicit orders below MWND.ORDER clear shakeAll (positionalCount >= 7).
  log.length = 0;
  assert.equal(
    await siglusDispatchCommand(state, rcmd([70, 25, -1, 2, 4], [0, 100, 1, 0, 10, 20, [9, 0]])),
    0,
  );
  assert.deepEqual(log, [['startQuake', 2, 100, 1, 0, 9, [0, -1], false, false, 'screen']]);
  // Non-array parameter list: the native leaf reads the last argstruct's
  // element count (0x54ec6f..0x54ec9b); a scalar record has count 0 and
  // takes the defaults branch (cmp eax,1/jl at 0x54ecb4 -> power/dir 0 at
  // 0x54ecc9), so the quake still starts at zero power instead of throwing.
  log.length = 0;
  assert.equal(await siglusDispatchCommand(state, rcmd([70, 25, -1, 2, 0], [0, 100, 1, 7])), 0);
  assert.deepEqual(log, [['startQuake', 2, 100, 1, 0, 0, [0, -1], false, false, 'screen']]);
});

test('quakelist end/check/wait and container mapping (0x54e8e0 slots)', async () => {
  const {state, log} = makeRouterState();
  state._quakeCheck = 2;
  state._quakeRemaining = 120;
  assert.equal(await siglusDispatchCommand(state, rcmd([70, 25, -1, 2, 8], [0])), 0);
  assert.equal(await siglusDispatchCommand(state, rcmd([70, 25, -1, 2, 9], [])), 2);
  assert.equal(await siglusDispatchCommand(state, rcmd([70, 25, -1, 2, 10], [])), 0);
  assert.equal(await siglusDispatchCommand(state, rcmd([70, 25, -1, 2, 11], [])), 0);
  assert.equal(await siglusDispatchCommand(state, rcmd([37, 7, -1, 1, 9], [])), 2);
  assert.equal(await siglusDispatchCommand(state, rcmd([65, 2, 7, -1, 3, 9], [])), 2);
  state.skipping = true;
  assert.equal(await siglusDispatchCommand(state, rcmd([70, 25, -1, 2, 10], [])), 0);
  assert.deepEqual(log, [
    ['endShake', 2, 0, 'screen'],
    ['quakeCheck', 2, 'screen'],
    ['quakeRemainingMs', 2, 'screen'],
    ['delay', 120, false],
    ['quakeRemainingMs', 2, 'screen'],
    ['delay', 120, true],
    ['quakeCheck', 1, 'back'],
    ['quakeCheck', 3, 'excall-front'],
    ['quakeRemainingMs', 2, 'screen'],
  ]);
});

// ---------------------------------------------------------------------------
// decoder.g00_loader
// ---------------------------------------------------------------------------

function makeGraphicState(files) {
  const calls = [];
  const fileOf = (tag) => ({size: 1, tag, read: async () => Uint8Array.of(1)});
  const state = {
    signal: new AbortController().signal,
    config: new Map(),
    width: 200,
    height: 100,
    files: new Map(Object.entries(files).map(([k, v]) => [k, fileOf(v)])),
    resource: async (name) => {
      calls.push(['resource', name]);
      return {count: 4};
    },
    graphic: async (name, pattern = 0) => {
      calls.push(['graphic', name, pattern]);
      return {name, pattern};
    },
    compositeGraphic: async (name) => ({composite: name}),
    looseGraphic: async (name) => {
      calls.push(['loose', name]);
      return {name, loose: true};
    },
  };
  return {state, calls};
}

test('anchor decoder.g00_loader: split file beats base atlas, cut rewrite, loose bmp (0x61b1f0)', async () => {
  {
    const {state, calls} = makeGraphicState({
      'g00/atlas___001.g00': 'split',
      'g00/atlas.g00': 'base',
    });
    assert.deepEqual(await siglusObjectGraphic(state, 'Atlas', 1), {
      name: 'Atlas___001',
      pattern: 0,
    });
    assert.deepEqual(calls, [['graphic', 'Atlas___001', 0]]);
  }
  {
    // Split file with no base atlas present: the split candidate alone
    // decides the branch (a base-name probe would miss it).
    const {state, calls} = makeGraphicState({'g00/atlas___001.g00': 'split'});
    assert.deepEqual(await siglusObjectGraphic(state, 'Atlas', 1), {
      name: 'Atlas___001',
      pattern: 0,
    });
    assert.deepEqual(calls, [['graphic', 'Atlas___001', 0]]);
  }
  {
    const {state, calls} = makeGraphicState({'g00/atlas.g00': 'base'});
    // No atlas___002.g00 file: the embedded-cut suffix rewrites to the
    // base atlas at cut 2 instead of requesting a missing split file.
    assert.deepEqual(await siglusObjectGraphic(state, 'atlas___002', 0), {
      name: 'atlas',
      pattern: 2,
    });
    assert.deepEqual(calls, [
      ['resource', 'atlas'],
      ['graphic', 'atlas', 2],
    ]);
  }
  {
    const {state, calls} = makeGraphicState({'x.bmp': 'loose'});
    assert.deepEqual(await siglusObjectGraphic(state, 'X.BMP', 0), {name: 'X.BMP', loose: true});
    assert.deepEqual(calls, [['loose', 'X.BMP']]);
  }
  {
    const {state, calls} = makeGraphicState({'g00/atlas.g00': 'base'});
    assert.equal(await siglusObjectGraphic(state, 'atlas', 8), undefined, 'pattern >= cut count');
    assert.equal(await siglusObjectGraphic(state, 'atlas', -1), undefined, 'negative pattern');
    assert.deepEqual(calls, [['resource', 'atlas']], 'negative pattern never reaches the loader');
  }
});

test('g00_loader resource layer: g00/<lower>.g00 path, media cache, missing-file error', async () => {
  const reads = [];
  const state = {
    signal: new AbortController().signal,
    config: new Map(),
    files: new Map([
      ['g00/atlas.g00', {size: 3, tag: 'atlas-bytes', read: async () => Uint8Array.of(1, 2, 3)}],
    ]),
    readG00: async (file) => {
      reads.push(file.tag);
      return {count: 2};
    },
  };
  assert.deepEqual(await siglusResource(state, 'ATLAS'), {count: 2});
  assert.deepEqual(await siglusResource(state, 'atlas'), {count: 2});
  assert.deepEqual(reads, ['atlas-bytes'], 'second lookup is served from the decoded media cache');
  await assert.rejects(siglusResource(state, 'missing'), MissingSiglusImageError);
  // Loader type byte outside 0..3: native equality chain returns success
  // with an untouched empty cut vector (0x6f1150).
  const resource = decodeG00(Uint8Array.of(7, 3, 0, 2, 0, 9));
  assert.equal(resource.type, 7);
  assert.equal(resource.count, 0);
  assert.equal(resource.data.length, 0);
});

// ---------------------------------------------------------------------------
// loader.scene_pck + parser.gameexe.extended fixtures
// ---------------------------------------------------------------------------

function packLz(data) {
  const payload = [];
  for (let offset = 0; offset < data.length; offset += 8) {
    const group = data.subarray(offset, offset + 8);
    let flags = 0;
    group.forEach((byte, i) => {
      flags |= 1 << i;
    });
    payload.push(flags, ...group);
  }
  const out = new Uint8Array(8 + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.length, true);
  view.setUint32(4, data.length, true);
  out.set(payload, 8);
  return out;
}

function utf16le(text) {
  const out = new Uint8Array(text.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < text.length; i++) view.setUint16(i * 2, text.charCodeAt(i), true);
  return out;
}

function buildSceneBuffer() {
  const code = Uint8Array.of(2, 10, 0, 0, 0, 5, 0, 0, 0, 21, 0, 0, 0, 0);
  const strTableAt = 132 + code.length;
  const strDataAt = strTableAt + 16;
  const labelsAt = strDataAt + 18;
  const entriesAt = labelsAt + 8;
  const propsAt = entriesAt + 4;
  const cmdsAt = propsAt + 8;
  const cmdNamesAt = cmdsAt + 8;
  const cmdNameDataAt = cmdNamesAt + 8;
  const total = cmdNameDataAt + 4;
  const scene = new Uint8Array(total);
  const sv = new DataView(scene.buffer);
  const words = (base, values) => values.forEach((v, i) => sv.setUint32(base + i * 4, v, true));
  words(0, [
    132,
    132,
    code.length,
    strTableAt,
    2,
    strDataAt,
    0,
    labelsAt,
    2,
    entriesAt,
    1,
    0,
    0,
    propsAt,
    1,
    0,
    0,
    0,
    0,
    cmdsAt,
    2,
    cmdNamesAt,
    1,
    cmdNameDataAt,
  ]);
  scene.set(code, 132);
  words(strTableAt, [0, 5, 5, 4]);
  scene.set(utf16le('alpha'), strDataAt);
  const beta = utf16le('beta');
  const bv = new DataView(beta.buffer);
  for (let i = 0; i < 4; i++) bv.setUint16(i * 2, bv.getUint16(i * 2, true) ^ 0x7087, true);
  scene.set(beta, strDataAt + 10);
  words(labelsAt, [0, 8]);
  words(entriesAt, [0]);
  words(propsAt, [11, 22]);
  words(cmdsAt, [5, 9]);
  words(cmdNamesAt, [0, 2]);
  scene.set(utf16le('cb'), cmdNameDataAt);
  return scene;
}

function buildPack(sceneBytes, {word21 = 0, word22 = 0, entrySizeWord} = {}) {
  const pack = new Uint8Array(124 + sceneBytes.length);
  const pv = new DataView(pack.buffer);
  const words = (base, values) =>
    values.forEach((v, i) => pv.setUint32(base + i * 4, v >>> 0, true));
  const header = new Array(23).fill(0);
  header[0] = 92;
  header[3] = 92;
  header[9] = 92;
  header[13] = 92;
  header[14] = 1;
  header[15] = 100;
  header[17] = 116;
  header[18] = 1;
  header[19] = 124;
  header[21] = word21;
  header[22] = word22;
  words(0, header);
  words(92, [0, 7]);
  pack.set(utf16le('arkmain'), 100);
  words(116, [0, entrySizeWord ?? sceneBytes.length]);
  pack.set(sceneBytes, 124);
  return pack;
}

function buildConfigFile(text, encryptedWord = 0) {
  const payload = packLz(utf16le(text));
  xorCycle(payload, configXor);
  const file = new Uint8Array(8 + payload.length);
  new DataView(file.buffer).setUint32(4, encryptedWord, true);
  file.set(payload, 8);
  return file;
}

test('anchor loader.scene_pck: raw gate, scene sections, string multiplier (0x639550)', () => {
  const sceneBytes = buildSceneBuffer();
  const pack = new SiglusScenePack(buildPack(sceneBytes));
  assert.deepEqual(pack.sceneNames, ['arkmain']);
  const scene = pack.scene('ARKMAIN');
  assert.equal(scene.name, 'arkmain');
  assert.deepEqual([...scene.code], [2, 10, 0, 0, 0, 5, 0, 0, 0, 21, 0, 0, 0, 0]);
  assert.deepEqual(scene.strings, ['alpha', 'beta'], 'string 1 XORs with key 1*0x7087');
  assert.deepEqual(scene.labels, [0, 8]);
  assert.deepEqual(scene.entries, [0]);
  assert.deepEqual(scene.properties, [11, 22]);
  assert.deepEqual(scene.commands, [5, 9]);
  assert.deepEqual(scene.commandNames, ['cb']);
  assert.equal(pack.scene('arkmain'), scene, 'scene lookup is case-insensitive and cached');
});

test('loader.scene_pck gates: header checks, signed sizes, encrypted scene round-trip', () => {
  const sceneBytes = buildSceneBuffer();
  const badMagic = buildPack(sceneBytes);
  new DataView(badMagic.buffer).setUint32(0, 91, true);
  assert.throws(() => new SiglusScenePack(badMagic), /Invalid Siglus Scene.pck/);
  const badCount = buildPack(sceneBytes);
  new DataView(badCount.buffer).setUint32(18 * 4, 2, true);
  assert.throws(() => new SiglusScenePack(badCount), /Invalid Siglus Scene.pck/);
  // Signed size gate (0x6a40f3): a -4 entry size is rejected on lookup.
  const negative = new SiglusScenePack(buildPack(sceneBytes, {entrySizeWord: -4}));
  assert.throws(() => negative.scene('arkmain'), /Invalid Siglus scene arkmain/);
  // word22 = -1 (signed) still takes the raw-copy branch (0x6a411a cmp/jle).
  const rawNegative = new SiglusScenePack(buildPack(sceneBytes, {word22: -1, word21: 1}));
  assert.deepEqual(rawNegative.scene('arkmain').strings, ['alpha', 'beta']);
  // word22 > 0 with no embedded key (word21=0): sceneXor + LZSS decode.
  const packed = packLz(sceneBytes);
  xorCycle(packed, sceneXor);
  const encrypted = new SiglusScenePack(buildPack(packed, {word22: 1}));
  assert.deepEqual(encrypted.scene('arkmain').strings, ['alpha', 'beta']);
  assert.deepEqual(encrypted.scene('arkmain').labels, [0, 8]);
  // Encrypted configuration on a keyless pack cannot be keyed.
  assert.throws(
    () => encrypted.configuration(buildConfigFile('#FLAG.CNT=3\n', 1)),
    /Missing Siglus configuration key/,
  );
});

test('loader.scene_pck configuration: BOM, spaced dots, repeats, OBJECT order', () => {
  const pack = new SiglusScenePack(buildPack(buildSceneBuffer()));
  const config = pack.configuration(
    buildConfigFile(
      '\uFEFF#flag . cnt = 3\r\n#FLAG.CNT=9\n#NAMAE = "a"\n#namae.1 = "b"\n' +
        '#OBJECT.002 = "second"\n#OBJECT.001 = "first"\n#OBJECT.002 = "second-again"\n' +
        '#SYSTEM . EXTRA_INT_VALUE . 000 = 66\n',
    ),
  );
  assert.equal(config.get('FLAG.CNT'), '9', 'keys upper-case and spaced dots normalize; last wins');
  assert.deepEqual(config.nameEntries, ['"a"', '"b"']);
  assert.deepEqual(config.objectEntries, [
    ['OBJECT.002', '"second"'],
    ['OBJECT.001', '"first"'],
    ['OBJECT.002', '"second-again"'],
  ]);
  assert.equal(config.get('SYSTEM.EXTRA_INT_VALUE.000'), '66');
});

test('anchor parser.gameexe.extended: extra-value getters fed by the extended parser (0x69d250)', async () => {
  const pack = new SiglusScenePack(buildPack(buildSceneBuffer()));
  const config = pack.configuration(
    buildConfigFile(
      '#SYSTEM.EXTRA_INT_VALUE.CNT = 3\n' +
        '#SYSTEM . EXTRA_INT_VALUE . 000 = 12abc\n' +
        '#SYSTEM.EXTRA_INT_VALUE.001 = abc\n' +
        '#SYSTEM.EXTRA_STR_VALUE.000 = "hello" trailing\n' +
        '#SYSTEM.EXTRA_STR_VALUE.001 = noquotes\n',
    ),
  );
  const state = {game: {config}};
  const get = (member, ...args) =>
    siglusSyscomCommand(state, member, {
      path: [63, member],
      args,
      named: [],
      scene: 'main',
      line: 1,
    });
  assert.equal(await get(330, 0), 12, 'integer getter uses %d prefix parsing');
  assert.equal(await get(330, 1), 0, 'non-numeric row parses to 0');
  assert.equal(await get(330, 2), 0, 'missing row inside CNT reads 0');
  assert.equal(await get(330, 3), 0, 'idx == CNT is out of bounds');
  assert.equal(await get(331, 0), 'hello', 'string getter extracts the first quoted span');
  assert.equal(await get(331, 1), '', 'unquoted row reads empty');
  config.set('SYSTEM.EXTRA_INT_VALUE.CNT', '257');
  assert.equal(await get(330, 0), 0, 'CNT above the loader-validated 256 bound resets to 0');
  assert.equal(await get(331, 0), '');
  config.set('SYSTEM.EXTRA_INT_VALUE.CNT', 'abc');
  assert.equal(await get(330, 0), 0, 'non-numeric CNT retains the preset 0');
  config.set('SYSTEM.EXTRA_INT_VALUE.CNT', '256');
  config.set('SYSTEM.EXTRA_INT_VALUE.255', '99');
  assert.equal(await get(330, 255), 99, 'CNT=256 admits the last validated index');
  assert.equal(await get(330, 256), 0);
});
