import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';

// Deterministic coverage for the anemoi ops the 538-scene headless sweep
// (tools/siglus-anemoi-sweep.mjs --story --sys --minigames --extra-scenes
// --ops170) exercised only superficially: stage.objbtngroup back-page
// start/start_cancel, stage.effectlist layer range + reverse + wipe_erase,
// stage.object color/clip/intevent channels, bgm set-volume/pause, key
// on_down/is_down, and the bare global roots 60, 115 and 17. Native VAs are
// 1.1.141.3 (SHA-256 pinned below), read via objdump/PeImage, never executed.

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
  assert.equal(image.imageBase, 0x400000n);
  const u32 = (va) => bytes.readUInt32LE(image.fileOffset(va - Number(image.imageBase), 4));
  return {u32};
}

test('Anemoi PE pins: global roots 60/115/17, mwnd ops 8/0x36, system 15', {skip: optional}, () => {
  const {u32} = openAnemoi();
  // Global dispatcher 0x54fc20: `jmp [4*eax+0x551e5c]` at 0x54fcf6 (eax<=0xbd).
  assert.equal(u32(0x551e5c + 60 * 4), 0x551e30, 'root 60 -> success tail (mov al,1; ret)');
  assert.equal(u32(0x551e5c + 115 * 4), 0x5514f5, 'root 115 sets mwnd opcode 0x36 at 0x5514f5');
  assert.equal(u32(0x551e5c + 17 * 4), 0x551522, 'root 17 sets mwnd opcode 8 at 0x551522');
  assert.equal(u32(0x551e5c + 13 * 4), 0x5514d7, 'root 13 sets mwnd opcode 0x13 at 0x5514d7');
  // MWND dispatcher 0x553e80: `jmp [4*eax+0x555520]` at 0x553f08, eax = opcode+5.
  assert.equal(u32(0x555520 + (8 + 5) * 4), 0x554d43, 'mwnd op 8 (text color) case');
  assert.equal(u32(0x555520 + (0x36 + 5) * 4), 0x55481a, 'mwnd op 0x36 (pp wait) case');
  // System dispatcher 0x5692e0: `jmp [4*ecx+0x569f04]` at 0x56931b, member<=0x15.
  assert.equal(u32(0x569f04 + 15 * 4), 0x569656, 'system 15 (unix time) case');
  assert.equal(u32(0x569f04 + 14 * 4), 0x569322, 'system 14 (calendar) case');
});

if (!globalThis.localStorage) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
}

function frontObject() {
  return {
    ...emptyDrawObject(),
    visible: true,
    children: new Map([[0, {...emptyDrawObject(), visible: true}]]),
  };
}

function makePlayer(overrides = {}) {
  const calls = {
    bgmLevel: [],
    bgmPause: [],
    key: [],
    color: [],
    pageInput: [],
    ranged: [],
    screen: [],
  };
  const display = {
    messageWindow: 0,
    virtualKeyState(vk, op) {
      calls.key.push([vk, op]);
      return vk === 38 && (op === 1 || op === 6) ? 1 : 0;
    },
    clearKeyInput() {},
    sampleKeyInput() {},
    setMessageTextColor(c) {
      calls.color.push(c);
    },
    setTextSize() {},
    clearText() {},
    prepareOpenAnimation() {},
    finishMessageSlide() {},
    setScreenEffect(s) {
      calls.screen.push(s);
    },
    setRangedEffects(effects) {
      calls.ranged.push(effects);
    },
    buttonState: () => -1,
    syncObjectButtonGroups() {},
    setMessageButtonProperty: () => 0,
    offsetMessageButton() {},
    setObjectMaskOffset: () => 0,
    getObjectMaskOffset: () => 0,
  };
  const audio = {
    setChannelLevel(ch, level, fade) {
      calls.bgmLevel.push([ch, level, fade]);
    },
    pauseBgm(f) {
      calls.bgmPause.push(f);
    },
    stop() {},
    resumeBgm() {},
    bgmName: () => '',
    channelState: () => 0,
    channelLevel: () => 255,
    hasBgmTrack: () => false,
    isLoopingBgm: () => false,
    bgmStart() {},
    readyBgm: async () => {},
    fadeRemaining: () => 0,
    bgmPlayPosition: () => 0,
  };
  const player = Object.create(SiglusPlayer.prototype);
  Object.assign(player, {
    game: {
      config: new Map(),
      saveKey: 'sweep-test',
      pack: {commandNames: [], commandScenes: [], sceneNames: ['main'], propertyNames: []},
    },
    display,
    audio,
    objects: [new Map([[5, frontObject()]]), new Map([[5, frontObject()]])],
    systemObjects: new Map(),
    systemBackObjects: new Map(),
    messageObjects: new Map(),
    messageFaces: new Map(),
    messageButtonOffsets: new Map(),
    mwndWindowOverrides: new Map(),
    stageEffects: new Map(),
    excallAllocated: false,
    systemCallDepth: 0,
    excallFlags: new Map(),
    excallJoypadModeOverride: -1,
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
    backButtonGroups: new Map(),
    decisions: new Map(),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    groupProps: new Map(),
    namaeValues: new Map(),
    cgFlags: new Map(),
    system: new Map(),
    galleryFlags: new Map(),
    castAnchors: new Map(),
    stageProperties: new Map(),
    unhandledProperties: new Map(),
    unhandledCommands: new Map(),
    worldsByPage: new Map(),
    btnSelItemsByPage: new Map(),
    bgmListened: new Set(),
    pcmEvents: new Map(),
    controller: new AbortController(),
    readFlags: new Map(),
    pageReadFlags: [],
    pageVoices: [],
    readSkipEnabled: true,
    voiceMode: 0,
    voiceSpeedSwitches: [false, false],
    voiceSpeedRate: 100,
    lastKoeNo: -1,
    lastKoeChar: -1,
    mouseCursorNo: 0,
    renderObjects: async () => {},
    delay: async () => 0,
    nextInput: async () => {},
    waitAtPage: async () => {},
    sampleInputNow() {},
    pageInput: async (continues) => {
      calls.pageInput.push(continues);
    },
    vm: {
      currentPosition: () => ({scene: 'main', line: 1}),
      assign() {},
      callStackCount: () => 1,
    },
    ...overrides,
  });
  // Getter-only prototype fields: shadow them with own data properties.
  for (const [name, value] of [
    ['skipping', false],
    ['skipUnread', false],
    ['autoEnabled', false],
    ['scriptAutoMode', false],
  ]) {
    Object.defineProperty(player, name, {value, writable: true, configurable: true});
  }
  return {player, calls};
}

const cmd = (player, path, args = [], named = []) =>
  player.command({path, args, named, scene: 'main', line: 1});
const prop = (player, path, value) => player.property(path, value);

test('root 60 is the native success-return no-op (0x551e30)', async () => {
  const {player, calls} = makePlayer();
  assert.equal(await cmd(player, [60]), 0);
  assert.equal(await cmd(player, [60], [1, 2, 'ignored']), 0, 'args are not consumed');
  assert.deepEqual(calls.pageInput, [], 'no page wait');
  assert.deepEqual(calls.color, [], 'no display side effect');
  assert.equal(player.unhandledCommands.size, 0);
});

test('root 115 (mwnd 0x36) waits exactly like root 13 (mwnd 0x13)', async () => {
  const {player, calls} = makePlayer();
  assert.equal(await cmd(player, [115]), 0);
  assert.equal(await cmd(player, [13]), 0);
  assert.deepEqual(calls.pageInput, [true, true], 'both continue the current message');
  assert.equal(await cmd(player, [14]), 0);
  assert.deepEqual(calls.pageInput, [true, true, undefined], 'root 14 starts a new page wait');
});

test('root 17 text color: no-arg stores -1, arg stores the raw dword (0x554d43)', async () => {
  const {player, calls} = makePlayer();
  await cmd(player, [17]);
  await cmd(player, [17], [0x112233]);
  await cmd(player, [17], [-5]);
  assert.deepEqual(calls.color, [-1, 0x112233, -5]);
});

test('key list ops 1 (on_down) and 6 (is_down); vk>0xff rejected at 0x55302d', async () => {
  const {player, calls} = makePlayer();
  assert.equal(await cmd(player, [24, -1, 38, 1]), 1, 'op1 sampled press edge');
  assert.equal(await cmd(player, [24, -1, 38, 6]), 1, 'op6 is-down');
  assert.equal(await cmd(player, [24, -1, 39, 1]), 0);
  assert.deepEqual(calls.key, [
    [38, 1],
    [38, 6],
    [39, 1],
  ]);
  // Native 0x55302d `cmp esi,0xff; ja` error path: result 0, display untouched.
  assert.equal(await cmd(player, [24, -1, 256, 1]), 0);
  assert.equal(await cmd(player, [24, -1, -1, 6]), 0);
  assert.equal(calls.key.length, 3, 'out-of-range vk never reaches the display');
  assert.equal(await cmd(player, [24, -1, 255, 6]), 0, 'vk 255 is in range and sampled');
  assert.deepEqual(calls.key.at(-1), [255, 6]);
});

test('bgm 42.10 pause defaults to 100ms; 42.6 set-volume uses positional fade', async () => {
  const {player, calls} = makePlayer();
  assert.equal(await cmd(player, [42, 10]), 0);
  assert.equal(await cmd(player, [42, 10], [200]), 0);
  assert.equal(await cmd(player, [42, 10], [-5]), 0, 'negative fade clamps to 0');
  assert.deepEqual(calls.bgmPause, [100, 200, 0]);

  assert.equal(await cmd(player, [42, 6], [128]), 0);
  assert.equal(await cmd(player, [42, 6], [128, 500]), 0);
  assert.equal(await cmd(player, [42, 6]), 0, 'missing level reads the zeroed argstruct');
  assert.equal(await cmd(player, [42, 7]), 0);
  assert.equal(await cmd(player, [42, 8], [200]), 0);
  assert.deepEqual(calls.bgmLevel, [
    ['bgm', 128, 0],
    ['bgm', 128, 500],
    ['bgm', 0, 0],
    ['bgm', 255, 0],
    ['bgm', 0, 200],
  ]);
});

test('stage.effectlist (37.4): layer defaults are INT32 extremes, reverse clamps, wipe_erase setne', () => {
  const {player} = makePlayer();
  const p = (propNo, value) => prop(player, [37, 4, -1, 0, propNo], value);
  // effect.init 0x609350: slot 33 stores INT32_MIN at 0x609968, 34 INT32_MAX at 0x609972.
  assert.equal(p(33), -2147483648, 'fresh begin_layer default');
  assert.equal(p(34), 2147483647, 'fresh end_layer default');
  assert.equal(p(4), 0, 'fresh reverse default');
  assert.equal(p(32), 0, 'fresh wipe_erase default');
  assert.equal(p(28), 0, 'fresh begin_order default');
  // Layer endpoints store the raw signed dword (no clamp setters).
  assert.equal(p(33, -5), -5);
  assert.equal(p(34, 99), 99);
  assert.equal(p(33), -5);
  assert.equal(p(34), 99);
  // Reverse (prop 4) is one of the clamped setters 0x54d780: [0,255].
  assert.equal(p(4, 300), 255);
  assert.equal(p(4, -1), 0);
  assert.equal(p(4, 12), 12);
  // Wipe_erase (32) stores 0|1 via setne (0x54e2fb..0x54e301).
  assert.equal(p(32, 7), 1);
  assert.equal(p(32, -3), 1);
  assert.equal(p(32, 0), 0);
  // Front slot 38.0 is independent of back slot 37.0.
  assert.equal(prop(player, [38, 4, -1, 0, 33]), -2147483648);
  assert.equal(prop(player, [38, 4, -1, 0, 32]), 0);
  // Prop 30 re-inits the slot (0x609350): defaults restored.
  assert.equal(p(30), 0);
  assert.equal(p(33), -2147483648, 'init restores begin_layer default');
  assert.equal(p(34), 2147483647, 'init restores end_layer default');
  assert.equal(p(4), 0);
  assert.equal(p(32), 0);
});

test('stage.object color fields 23/28-34/57-59: zero defaults, [0,255] clamp, child isolation', () => {
  const {player} = makePlayer();
  const fields = [23, 28, 29, 30, 31, 32, 33, 34, 57, 58, 59];
  for (const root of [38, 37]) {
    for (const f of fields)
      assert.equal(prop(player, [root, 2, -1, 5, f]), 0, `${root} field ${f} default`);
  }
  // Native clamp setters 0x558b00..0x558c50 ([0,255] js/cmovg) incl. adds.
  for (const f of [32, 33, 34, 57, 58, 59]) {
    assert.equal(prop(player, [38, 2, -1, 5, f], 300), 255, `field ${f} high clamp`);
    assert.equal(prop(player, [38, 2, -1, 5, f], -5), 0, `field ${f} low clamp`);
    assert.equal(prop(player, [38, 2, -1, 5, f], 12.9), 12, `field ${f} int32 truncate`);
  }
  assert.deepEqual(player.objects[0].get(5).colorProps.colorR, 12);
  assert.equal(player.objects[0].get(5).colorProps.addB, 12);
  // Child (93-nested) writes do not touch the parent object.
  assert.equal(prop(player, [38, 2, -1, 5, 93, -1, 0, 32], 77), 77);
  assert.equal(player.objects[0].get(5).children.get(0).colorProps.colorR, 77);
  assert.equal(player.objects[0].get(5).colorProps.colorR, 12, 'parent unchanged');
});

test('stage.object clip fields 18-22 and mask 145: setne use flag, raw bounds, -1 mask default', () => {
  const {player} = makePlayer();
  for (const f of [18, 19, 20, 21, 22]) {
    assert.equal(prop(player, [38, 2, -1, 5, f]), 0, `clip field ${f} default`);
  }
  // clip_use (18, +0x640) normalizes via setne at 0x559bb0; bounds are raw dwords.
  assert.equal(prop(player, [38, 2, -1, 5, 18], -7), 1);
  assert.equal(prop(player, [38, 2, -1, 5, 18], 0), 0);
  assert.equal(prop(player, [38, 2, -1, 5, 19], -7), -7, 'clip_x raw');
  assert.equal(prop(player, [38, 2, -1, 5, 20], -123), -123, 'clip_y raw');
  assert.equal(prop(player, [38, 2, -1, 5, 22], 9999), 9999, 'clip_h raw');
  assert.deepEqual(player.objects[0].get(5).clip, [0, -7, -123, 0, 9999]);
  // Mask slot (145, +0x9b8 raw at 0x55a0e2) defaults to -1 and truncates.
  assert.equal(prop(player, [38, 2, -1, 5, 145]), -1);
  assert.equal(prop(player, [38, 2, -1, 5, 145], 4.9), 4);
  assert.equal(prop(player, [38, 2, -1, 5, 145]), 4);
});

test('stage.object intevents: bright 75 set/check/wait_key, adds 84-86, pattern loop 90, tr_rep_eve 140', async () => {
  const {player} = makePlayer();
  const obj = player.objects[0].get(5);
  // bright.set (75.0): base becomes target immediately; one-shot event stored.
  assert.equal(await cmd(player, [38, 2, -1, 5, 75, 0], [200, 1000, 0, 0]), 0);
  assert.equal(obj.colorProps.bright, 200);
  const ev = obj.intEvents.get('ch:75');
  assert.equal(ev.mode, 0);
  assert.equal(ev.target, 200);
  assert.equal(ev.anchored, true, 'front events anchor at set time');
  assert.equal(await cmd(player, [38, 2, -1, 5, 75, 5]), 1, 'bright check while active');
  // wait_key (75.10) with an uninterrupted delay clears the one-shot and returns 0.
  assert.equal(await cmd(player, [38, 2, -1, 5, 75, 10]), 0);
  assert.equal(obj.intEvents.has('ch:75'), false);
  // wait_key while skipping reports the interruption (1) for a live one-shot.
  await cmd(player, [38, 2, -1, 5, 75, 0], [90, 1000, 0, 0]);
  player.skipping = true;
  assert.equal(await cmd(player, [38, 2, -1, 5, 75, 10]), 1);
  player.skipping = false;
  assert.equal(obj.intEvents.has('ch:75'), false, 'interrupted wait still clears the event');

  // add_r/g/b sets (84/85/86.0) land on colorProps without clobbering bright.
  await cmd(player, [38, 2, -1, 5, 84, 0], [50, 1000, 0, 0]);
  await cmd(player, [38, 2, -1, 5, 85, 0], [51, 1000, 0, 0]);
  await cmd(player, [38, 2, -1, 5, 86, 0], [52, 1000, 0, 0]);
  assert.deepEqual([obj.colorProps.addR, obj.colorProps.addG, obj.colorProps.addB], [50, 51, 52]);

  // Back-stage bright set is unanchored (its clock starts at wipe promotion).
  await cmd(player, [37, 2, -1, 5, 75, 0], [77, 1000, 0, 0]);
  const backObj = player.objects[1].get(5);
  assert.equal(backObj.colorProps.bright, 77);
  assert.equal(backObj.intEvents.get('ch:75').anchored, undefined);

  // x.set_real (51.7) on the front page: immediate target + DOM position event.
  assert.equal(await cmd(player, [38, 2, -1, 5, 51, 7], [111, 1000, 0, 0]), 0);
  assert.equal(obj.x, 111);
  assert.equal(obj.intEvents.get('ch:51').target, 111);
  assert.ok(obj.positionEvents?.x, 'set_real keeps the specialized position event');

  // pattern loop (90.1): loop/turn preserve the base pattern, event mode 1.
  const patternBefore = obj.pattern;
  assert.equal(await cmd(player, [38, 2, -1, 5, 90, 1], [0, 9, 300, 0, 0]), 0);
  assert.equal(obj.pattern, patternBefore, 'loop does not overwrite the base');
  assert.equal(obj.intEvents.get('ch:90').mode, 1);

  // tr_rep_eve resize (140.1) then indexed set (140.-1.slot.0); OOB slot no-ops.
  assert.equal(await cmd(player, [38, 2, -1, 5, 140, 1], [2]), 0);
  assert.equal(await cmd(player, [38, 2, -1, 5, 140, -1, 1, 0], [123, 500, 0, 0]), 0);
  assert.equal(obj.trOffsets[1], 123);
  assert.ok(obj.intEvents.has('tr_rep:1'));
  assert.equal(await cmd(player, [38, 2, -1, 5, 140, -1, 5, 0], [1, 500, 0, 0]), 0);
  assert.equal(obj.intEvents.has('tr_rep:5'), false, 'slot >= resized count is a no-op');

  // Nested child intevent (93) writes only the child.
  assert.equal(await cmd(player, [38, 2, -1, 5, 93, -1, 0, 75, 0], [88, 1000, 0, 0]), 0);
  assert.equal(obj.children.get(0).colorProps.bright, 88);
  assert.equal(player.unhandledCommands.size, 0);
});

test('stage.objbtngroup back page: pending start/cancel forms, getters, init/end, alloc/free', async () => {
  const {player} = makePlayer();
  const g = (member, ...args) => cmd(player, [37, 6, -1, 3, member], args);
  // start (2): pending record is the legacy boolean false (no cancel sound).
  assert.equal(await g(2), 0);
  assert.equal(player.backButtonGroups.get(3), false);
  // start_cancel (10) with explicit sound 0 preserves zero (0x5d1900 family).
  assert.equal(await g(10, 0), 0);
  assert.deepEqual(player.backButtonGroups.get(3), {cancelSe: 0});
  // start_cancel without a sound argument keeps the boolean pending form.
  assert.equal(await g(10), 0);
  assert.equal(player.backButtonGroups.get(3), true);
  assert.equal(await g(10, 7), 0);
  assert.deepEqual(player.backButtonGroups.get(3), {cancelSe: 7});
  // Back-page getters never observe a front decision/hit while pending.
  assert.equal(await g(3), -2, 'get_decided_no stays undecided on the back page');
  assert.equal(await g(6), -1, 'get_hit_no');
  assert.equal(await g(7), -1, 'get_pushed_no');
  assert.equal(await g(15), 0, 'get_result');
  assert.equal(await g(16), 0, 'get_result_button_action');
  // order/layer set through the command form round-trip via the getter form.
  await g(8, 70);
  await g(13, 83);
  await g(14, 5);
  assert.equal(await g(8), 70);
  assert.equal(await g(13), 83);
  assert.equal(await g(14), 5);
  // start (2) clears only cancel_priority (14), preserving order/layer.
  assert.equal(await g(2), 0);
  assert.equal(await g(14), 0);
  assert.equal(await g(8), 70);
  // end (5) drops the pending record but keeps order; init (4) clears props too.
  assert.equal(await g(5), 0);
  assert.equal(player.backButtonGroups.has(3), false);
  assert.equal(await g(8), 70, 'end preserves order');
  assert.equal(await g(4), 0);
  assert.equal(await g(8), 0, 'init clears order (0x5d1860)');
  assert.equal(await g(13), 0, 'init clears layer (0x5d187f)');
  // alloc/free on the back page (37.6.1 / 37.6.2) clears pending + page props.
  await g(2);
  await g(8, 44);
  await cmd(player, [37, 6, 1]);
  assert.equal(player.backButtonGroups.size, 0);
  assert.equal(await g(8), 0);
  assert.equal(player.unhandledCommands.size, 0);
});

test('script 64.52 mouse cursor number round-trips through 64.53', async () => {
  const {player} = makePlayer();
  assert.equal(await cmd(player, [64, 53]), 0, 'default cursor number');
  // Native store at +0x348 (0x563875); the value is a raw signed dword.
  assert.equal(await cmd(player, [64, 52], [7]), 0);
  assert.equal(player.mouseCursorNo, 7);
  assert.equal(await cmd(player, [64, 53]), 7);
  assert.equal(await cmd(player, [64, 52], [-2]), 0);
  assert.equal(await cmd(player, [64, 53]), -2);
});

test('system 92.15 returns unix seconds as int32 (0x569656 -> leaf 0x763c74)', async (t) => {
  const {player} = makePlayer();
  t.mock.timers.enable({apis: ['Date']});
  try {
    t.mock.timers.setTime(1_700_000_000_999);
    assert.equal(await cmd(player, [92, 15]), 1700000000);
    t.mock.timers.setTime(2_147_483_648_000);
    assert.equal(await cmd(player, [92, 15]), -2147483648, 'unix seconds wrap to int32');
  } finally {
    t.mock.timers.reset();
  }
});

test('sweep headless display contract: ranged effects reach the display (setRangedEffects)', () => {
  // siglusApplyScreenEffects prefers display.setRangedEffects when present
  // (screen-effects.ts); the sweep stub previously lacked it and the proxy
  // recorded an unknown display call. Pin the player-side contract here:
  // front effects are delivered as ranged entries, screen effects global.
  const {player, calls} = makePlayer();
  prop(player, [38, 4, -1, 0, 3], 180);
  assert.ok(calls.ranged.length >= 1, 'setRangedEffects was invoked');
  assert.ok(calls.screen.length >= 1, 'setScreenEffect fallback still invoked');
  const entries = calls.ranged.at(-1);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].value.mono, 180);
  assert.equal(entries[0].includes(0, 0), true, 'default layer range includes (0,0)');
  assert.equal(entries[0].includes(1, 0), false, 'default order range is exactly [0,0]');
});
