import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {SiglusDisplay} from '../dist/engines/siglus/display.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';

// Phase 9 slice "02-anemoi-all-538-scenes-deep-branch-and-webgl-pipeline":
// locks the four __sys_* crashes found by the 538-scene sweeps
// (__sys_extra_character, __sys_extra_sound, __sys_saveload_dialog and
// __sys_tablet_mode all died at __lib_input:30 with
// `Unsupported Siglus command 65.1.6.-1.*.10`), the __sys_dialog
// mainObjectsMutated leak, and the sweep headless-display proxy contract.
//
// Native 1.1.141.3 SiglusEngine.exe (sha256 pinned below; read statically
// via PeImage/objdump, never executed):
// - EXCALL root dispatcher 0x54cf80: member 4 -> alloc leaf 0x5cb5f0
//   (call at 0x54d031), member 5 -> free leaf 0x5cb710 (call at 0x54d042),
//   member 8 reads the allocated byte [receiver+0x868] (cmp at 0x54d072).
// - Allocation guard at 0x54d085: `test eax,eax` (0x54d085) /
//   `cmp byte [eax+0x868],0` (0x54d089) / jne to the member dispatch at
//   0x54d0bb when allocated; when clear, `cmp byte [edx+0x18],0` at
//   0x54d092 + `je` at 0x54d096 jumps to the success tail 0x54d3ff
//   (`mov al,1` at 0x54d3ff, ret at 0x54d41b): the command is HANDLED
//   with the zero result slot, never an error. With that context byte
//   set it instead logs the wide string at 0xa50a04
//   ("システムコールが準備されていません！", push at 0x54d09c) and
//   still returns through the same success tail. The web router must
//   therefore return 0 for guarded forms; `undefined` is the VM's
//   unhandled signal and surfaces as `Unsupported Siglus command`.
// - Members 1/2 dispatch to the stage dispatcher 0x566580 (calls at
//   0x54d1f2 with receiver+0x8fc / 0x54d1ba with receiver+0x6b8), whose
//   member 6 is the objbtngroup list; group dispatcher 0x5668e0 bounds
//   the op (`cmp edx,0x10` at 0x56692c, `jmp [4*edx+0x566bc8]` at
//   0x566935). Jump-table op 10 (start_cancel) is 0x566a4b: cancel_se
//   from arg0 or -1 (0x566a52/0x566a57), start leaf 0x5d1900 (call at
//   0x566a6a), cancel flag byte [esi+0x143]=1 (0x566a6f), cancel_se
//   dword [esi+0x130] (0x566a76), then the shared tail at 0x566a35 sets
//   active [esi+0x140]=1 and decided [esi+0x134]=-2 (0x566a3c).
// - Backlog-jump dialog YES path: syscom 310 tnm_syscom_msg_back_load
//   (dispatch case at 0x56b0f7 -> leaf 0x66c750) with a pinned
//   historyTarget queues selectedSave and unwinds the host scene
//   (returnFromHostScene); siglusRunSystemScene then loadSave()s the
//   checkpoint, replacing the stage and clearing the dialog overlay.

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
    binary.sha256,
    'anemoi SiglusEngine.exe identity',
  );
  const image = PeImage.parse(bytes);
  assert.equal(image.imageBase, 0x400000n);
  const offset = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
  const u32 = (va) => bytes.readUInt32LE(offset(va, 4));
  const relTarget = (at, len) => at + len + (bytes.readInt32LE(offset(at + len - 4, 4)) | 0);
  const callTarget = (at) => at + 5 + (bytes.readInt32LE(offset(at + 1, 4)) | 0);
  const byte = (va) => bytes[offset(va, 1)];
  return {u32, relTarget, callTarget, byte};
}

test(
  'PE pins: EXCALL allocation guard success tail and objbtngroup op-10/start_cancel (0x54d089, 0x54d3ff, 0x5668e0)',
  {skip: optional},
  () => {
    const {u32, relTarget, callTarget, byte} = openAnemoi();
    // Guard: allocated-byte displacement 0x868 at 0x54d08b; je at
    // 0x54d096 (6-byte encoding) targets the success tail 0x54d3ff.
    assert.equal(u32(0x54d08b), 0x868, 'allocated-byte offset at 0x54d089');
    assert.equal(relTarget(0x54d096, 6), 0x54d3ff, 'guard je -> success tail');
    // Success tail: `mov al,1` (b0 01) at 0x54d3ff — handled, no throw.
    assert.equal(byte(0x54d3ff), 0xb0, 'mov al,1 opcode at 0x54d3ff');
    assert.equal(byte(0x54d400), 0x01, 'mov al,1 imm8 at 0x54d400');
    // Members 1/2 reach the stage dispatcher 0x566580.
    assert.equal(u32(0x54d1ee), 0x8fc, 'front receiver add at 0x54d1ec');
    assert.equal(callTarget(0x54d1f2), 0x566580, 'front stage dispatch call');
    // Objbtngroup jump table at 0x566bc8: op 2 start, op 10 start_cancel.
    assert.equal(u32(0x566bc8 + 2 * 4), 0x566a20, 'JT[2] start handler');
    assert.equal(u32(0x566bc8 + 10 * 4), 0x566a4b, 'JT[10] start_cancel handler');
    // start_cancel stores cancel_se at +0x130 (disp at 0x566a79) after
    // setting the cancel flag byte at +0x143 (disp at 0x566a71).
    assert.equal(u32(0x566a78), 0x130, 'cancel_se offset store at 0x566a76');
    assert.equal(u32(0x566a71), 0x143, 'cancel flag offset store at 0x566a6f');
  },
);

function makePlayer(extra = {}) {
  const live = {hit: -1, pushed: -1};
  const player = Object.assign(Object.create(SiglusPlayer.prototype), {
    game: {
      config: new Map([
        ['FLAG.CNT', '4'],
        ['COUNTER.CNT', '4'],
      ]),
    },
    display: {
      buttonState: (_group, pressed) => (pressed ? live.pushed : live.hit),
      syncObjectButtonGroups: () => {},
      clearSystemObjects: () => {},
    },
    excallAllocated: false,
    systemObjects: undefined,
    systemBackObjects: undefined,
    excallFlags: new Map(),
    excallFlagSize: undefined,
    excallJoypadModeOverride: -1,
    worldsByPage: new Map(),
    stageEffects: new Map(),
    systemCounters: new Map(),
    sceneCounters: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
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
    unhandledCommands: new Map(),
    pendingButtonCalls: [],
    waitingForPage: false,
    decisionReady: undefined,
    renderObjects: async () => {},
    nextInput: async () => 0,
    releaseUnusedObjectMovies: () => {},
    ...extra,
  });
  const call = (path, ...args) => player.command({path, args, named: [], scene: 'main', line: 1});
  return {player, call, live};
}

test('deep: unallocated EXCALL objbtngroup forms incl. __lib_input start_cancel 10 are handled zero no-ops (0x54d089 -> 0x54d3ff)', async () => {
  const {player, call} = makePlayer();
  assert.equal(player.excallAllocated, false);
  // The exact crash paths: __sys_extra_character (group 1) and
  // __sys_extra_sound / __sys_saveload_dialog / __sys_tablet_mode
  // (group 2) reaching __lib_input:30 start_cancel before any alloc.
  assert.equal(await call([65, 1, 6, -1, 1, 10], 3), 0, '65.1.6.-1.1.10 start_cancel handled');
  assert.equal(await call([65, 1, 6, -1, 2, 10]), 0, '65.1.6.-1.2.10 start_cancel handled');
  assert.equal(await call([65, 2, 6, -1, 2, 10], 5), 0, '65.2.6.-1.2.10 start_cancel handled');
  assert.equal(await call([65, 1, 6, -1, 1, 2]), 0, 'start guarded');
  assert.equal(await call([65, 2, 6, -1, 2, 3]), 0, 'getter guarded, zero result slot');
  assert.equal(player.activeGroups.size, 0, 'guard created no groups');
  assert.equal(player.cancelGroups.size, 0, 'guard set no cancel flags');
  assert.equal(player.unhandledCommands.size, 0, 'guarded forms are handled, not unhandled');
  // Blocking select forms (0 plain / 1 cancel) must not wait unallocated:
  // the native guard precedes the stage dispatch entirely.
  let polls = 0;
  player.nextInput = async () => {
    polls++;
    throw new Error('unallocated select must not poll');
  };
  assert.equal(await call([65, 1, 6, -1, 1, 0]), 0, 'plain select guarded');
  assert.equal(await call([65, 1, 6, -1, 1, 1], 2), 0, 'cancel select guarded');
  assert.equal(polls, 0, 'guarded select never enters the poll loop');
});

test('deep: unallocated list/counter guards touch no seeded EXCALL state (0x54d089, 0x566580, 0x55ff80)', async () => {
  const {player, call} = makePlayer();
  // Seed live EXCALL-partition state, then drop the allocated byte the
  // way free (0x5cb710) would leave a stale partition behind.
  player.activeGroups.add(100002);
  player.cancelGroups.add(100002);
  player.groupProps.set('65.1.6.-1.2.8', 9);
  player.systemCounters.set(3, {start: 0, from: 11});
  assert.equal(await call([65, 1, 6, 1]), 0, 'objbtngroup list alloc guarded');
  assert.equal(await call([65, 2, 6, 2]), 0, 'objbtngroup list free guarded');
  assert.equal(player.activeGroups.has(100002), true, 'list guard resets no EXCALL groups');
  assert.equal(player.groupProps.get('65.1.6.-1.2.8'), 9, 'list guard keeps group props');
  assert.equal(await call([65, 6, -1, 3, 0], [77]), 0, 'counter set guarded');
  assert.equal(player.systemCounters.get(3).from, 11, 'counter guard leaves the counter untouched');
  assert.equal(await call([65, 6, -1, 3, 9]), 0, 'counter start_real guarded');
  assert.equal(player.systemCounters.get(3).from, 11, 'counter start_real not executed');
});

test('deep: allocated EXCALL start_cancel routes to the cancel partition (JT[10] 0x566a4b)', async () => {
  const {player, call} = makePlayer();
  assert.equal(await call([65, 4]), 0, 'excall alloc (0x5cb5f0)');
  assert.equal(await call([65, 1, 6, -1, 1, 10], 7), 0, 'start_cancel with SE');
  assert.equal(player.activeGroups.has(100001), true, 'group active in EXCALL partition (+0x140)');
  assert.equal(player.cancelGroups.has(100001), true, 'cancel flag +0x143 set (0x566a6f)');
  assert.equal(player.groupCancelSe.get(100001), 7, 'cancel_se +0x130 stored (0x566a76)');
  assert.equal(await call([65, 1, 6, -1, 2, 10]), 0, 'start_cancel without SE');
  assert.equal(player.groupCancelSe.has(100002), false, 'missing SE arg leaves cancel_se unset');
  assert.equal(await call([65, 1, 6, -1, 1, 3]), -2, 'undecided reads -2 (+0x134)');
});

test('deep: allocated EXCALL selects poll with the right cancel state (ops 0/1 -> JT[2]/JT[10])', async () => {
  const {player, call} = makePlayer();
  assert.equal(await call([65, 4]), 0, 'excall alloc');
  // Plain select (op 0): start without the cancel flag while polling.
  player.nextInput = async () => {
    assert.equal(player.activeGroups.has(100005), true, 'plain select group active while polling');
    assert.equal(player.cancelGroups.has(100005), false, 'plain select has no cancel flag');
    player.choose({id: 3, group: 100005});
    return 0;
  };
  assert.equal(await call([65, 1, 6, -1, 5, 0]), 3, 'plain select returns the decided id');
  assert.equal(player.activeGroups.has(100005), false, 'select ends its group');
  // Cancel select (op 1): start_cancel with the SE argument while polling.
  player.nextInput = async () => {
    assert.equal(player.cancelGroups.has(100005), true, 'cancel select sets +0x143 while polling');
    assert.equal(player.groupCancelSe.get(100005), 4, 'cancel select stores its SE argument');
    player.choose({id: -1, group: 100005}, true);
    return 0;
  };
  assert.equal(await call([65, 1, 6, -1, 5, 1], 4), -1, 'cancel select returns the cancel');
});

test('deep: syscom 310 with pinned historyTarget queues selectedSave inside a system call (0x56b0f7 -> 0x66c750)', async () => {
  const sentinel = new Error('returnFromHostScene sentinel');
  const player = Object.assign(Object.create(SiglusPlayer.prototype), {
    saveSlot: () => undefined,
    quickSaves: new Map(),
    pendingLoadSound: false,
    loadSave: () => {
      throw new Error('loadSave must not run directly inside the host scene');
    },
    systemCallDepth: 1,
    vm: {
      returnFromHostScene: () => {
        throw sentinel;
      },
    },
  });
  const target = {stage: []};
  const point = {};
  player.historyTarget = target;
  player.historyTargetPoint = point;
  await assert.rejects(
    player.command({path: [63, 310], args: [0, 1, 1], named: [], scene: '__sys_dialog', line: 1}),
    (err) => err === sentinel,
    'YES path unwinds the host scene after queueing the load',
  );
  assert.equal(player.selectedSave, target, 'checkpoint queued for siglusRunSystemScene loadSave');
  assert.equal(player.pendingLoadSound, true, 'se_flag arg1 queues the load sound');
  assert.equal(player.msgbackCurrentPoint, point, 'loaded point becomes the current snapshot');
});

test('deep: sweep headless display contract exposes presenterNow/saveQuakes/clearQuakes/restoreQuakes', () => {
  // Real display surface (display.ts) consumed by save-restore.ts via
  // optional calls; the sweep proxy must define them explicitly or they
  // are recorded as unknown display proxy calls.
  for (const name of ['presenterNow', 'saveQuakes', 'clearQuakes', 'restoreQuakes']) {
    assert.equal(
      typeof SiglusDisplay.prototype[name],
      'function',
      `SiglusDisplay.prototype.${name}`,
    );
  }
  const sweepline = fs.readFileSync(
    new URL('../tools/siglus-anemoi-sweep.mjs', import.meta.url),
    'utf8',
  );
  for (const name of ['presenterNow', 'saveQuakes', 'clearQuakes', 'restoreQuakes']) {
    assert.ok(
      sweepline.includes(`${name}:`),
      `tools/siglus-anemoi-sweep.mjs headless display defines ${name}:`,
    );
  }
  const corpusSweep = fs.readFileSync(
    new URL('../tools/siglus-corpus-sweep.mjs', import.meta.url),
    'utf8',
  );
  assert.ok(
    corpusSweep.includes('backlogJumpDialog') && corpusSweep.includes('historyTarget'),
    'corpus sweep emulates the MSGBK.LOAD_CALL caller contract',
  );
});
