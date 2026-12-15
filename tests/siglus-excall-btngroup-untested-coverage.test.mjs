import assert from 'node:assert/strict';
import test from 'node:test';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {
  EXCALL_GROUP_OFFSET,
  executeSiglusButtonGroupCommand,
  releaseExcallButtonGroups,
} from '../dist/engines/siglus/button-groups.js';
import {siglusCaptureSave, siglusRestoreSave} from '../dist/engines/siglus/save-restore.js';

// Phase 7 Option B slice 01-excall-objbtngroup-and-excall-core.
//
// Closes the 22 implemented-but-untested ledger entries on surfaces
// excall.stage.objbtngroup, stage.objbtngroup and excall (440 corpus calls).
//
// Native 1.1.141.3 (SiglusEngine.exe, objdump -d --x86-asm-syntax=intel):
// - EXCALL root dispatcher 0x54cf80: [65,-1,idx,...] recurses with front
//   (ecx=0) for idx 0 and the EXCALL receiver [0xae1a54] for idx 1 (0x54cfea);
//   member 0 -> stage-list dispatcher 0x566490 (0x54d188), members 1/2 ->
//   stage dispatcher 0x566580 (0x54d1ba); the allocation guard at
//   0x54d089..0x54d096 (byte [receiver+0x868] clear) exits command forms
//   silently before any of those dispatches.
// - Stage dispatcher 0x566580 member 6 (objbtngroup list at +0x25c): token
//   -1 -> lookup 0x566dc0 then group dispatcher 0x5668e0 (0x56663f/0x56665a);
//   token 1 -> clear leaf 0x566ce0 + resize leaf 0x566c10 with arg0 (0x56666e);
//   token 2 -> clear leaf 0x566ce0 (0x56668c).
// - Group lookup 0x566dc0: negative index js at 0x566df3 and index >= size
//   jle at 0x566e0e both yield null, so the stage dispatcher no-ops.
// - Group dispatcher 0x5668e0 jump table at 0x566bc8 (17 entries):
//   0->0x56693c, 1->0x5669b1, 2->0x566a20 (start), 3->0x566ab4 (get_decided
//   +0x134), 4->0x566a14 (init 0x5d1860), 5->0x566a7e (end), 6->0x566a94
//   (get_hit +0x1cc), 7->0x566aa4 (get_pushed +0x1d0), 8/13/14 props
//   +0x124/+0x128/+0x12c (0x566ae4/0x566b12/0x566b39), 10->0x566a4b
//   (start_cancel: +0x130 = arg or -1, +0x143 = 1), 15->0x566ac4 (+0x138),
//   16->0x566ad4 (+0x13c); 9/11/12 fall to the error tail at 0x566b5d.
// - Init leaf 0x5d1860: order/layer/cancel_priority = 0 (0x5d186f/0x5d187f/
//   0x5d188c), cancel_se -1, decided -2, result/action 0, active 0,
//   hit/pushed (+0x1cc/+0x1d0) -1. Start leaf 0x5d1900: same minus
//   order/layer (cancel_priority 0x5d1900, cancel_se 0x5d190a, decided
//   0x5d1914, result 0x5d191e, action 0x5d1928, hit 0x5d193c).
// - Decide/cancel leaves record +0x134/+0x138/+0x13c (0x602a55..0x602a82
//   decide, 0x5d19ac..0x5d1a0d cancel) and clear the sticky fields.
// - EXCALL counters: member 6 in 0x54cf80 -> list dispatcher 0x55ff80 ->
//   counter dispatcher 0x560090: 2 reset (0x560104 word +0xa0 / byte +0xa2 /
//   dword +0xb0 cleared), 9 start_real (word 0x0101 at 0x56014c), 11
//   start_frame_real (dword 0x010101 at 0x5601a5, args at 0x5601f5), 14
//   check_active reads only the started byte +0xa0 (0x5603bb); get leaf
//   0x5c91e0 returns +0xb0 when frame_mode +0xa2 is clear (0x5c927d).
//
// All fixtures are authored in-memory doubles; no game assets are read.

function makePlayer(extra = {}) {
  const synced = [];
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
      syncObjectButtonGroups: (groups) => synced.push([...groups]),
      clearSystemObjects: () => synced.push(['clearSystemObjects']),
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
    pendingButtonCalls: [],
    waitingForPage: false,
    decisionReady: undefined,
    renderObjects: async () => {},
    nextInput: async () => 0,
    releaseUnusedObjectMovies: () => {},
    ...extra,
  });
  const call = (path, ...args) => player.command({path, args, named: []});
  return {player, call, live, synced};
}

test('btngroupcov: front select commands 38.6.-1.*.0/.1 block until decide/cancel (0x5668e0 cmds 0/1 -> 0x566a20/0x566a4b)', async () => {
  const {player, call} = makePlayer();
  // cmd:38.6.-1.*.0 plain blocking select (start + poll get_decided_no).
  player.nextInput = async () => {
    player.choose({id: 27, group: 2});
    return 0;
  };
  assert.equal(await call([38, 6, -1, 2, 0]), 27, 'select returns the decided button id');
  assert.equal(player.activeGroups.has(2), false, 'select ends the group in finally');
  assert.equal(await call([38, 6, -1, 2, 3]), -2, 'end (0x566a7e) clears decided to -2');
  assert.equal(await call([38, 6, -1, 2, 15]), 1, 'decide result +1 retained (0x566ac4)');
  assert.equal(await call([38, 6, -1, 2, 16]), 27, 'decide action is the button id (0x566ad4)');
  // cmd:38.6.-1.*.1 cancel-capable blocking select with explicit cancel SE.
  const second = makePlayer();
  second.player.nextInput = async () => {
    second.live.hit = 31;
    second.player.choose({id: -1, group: 2}, true);
    return 0;
  };
  assert.equal(await second.call([38, 6, -1, 2, 1], 9), -1, 'cancel select returns -1');
  assert.equal(second.player.cancelGroups.has(2), false, 'cancel flag consumed by decide');
  assert.equal(second.player.groupCancelSe.has(2), false, 'end clears the cancel SE entry');
  assert.equal(await second.call([38, 6, -1, 2, 15]), -1, 'cancel result is -1');
  assert.equal(await second.call([38, 6, -1, 2, 16]), 31, 'cancel action is the sticky hit');
  assert.equal(await second.call([38, 6, -1, 2, 3]), -2, 'end clears the cancel decision');
});

test('btngroupcov: EXCALL guard blocks group/counter forms until alloc (0x54d089..0x54d096)', async () => {
  const {player, call} = makePlayer();
  assert.equal(player.excallAllocated, false);
  // Direct member forms, indexed counters and list alloc are silent no-ops
  // while the allocated byte (+0x868) is clear; the get_size query is not.
  // Native guard 0x54d085..0x54d096 jumps to the success tail 0x54d3ff
  // (`mov al,1`): handled with the zero result slot, so the router returns
  // 0 (undefined would surface in the VM as an unsupported command).
  assert.equal(await call([65, 1, 6, -1, 2, 2]), 0, 'group start guarded');
  assert.equal(await call([65, 2, 6, -1, 2, 3]), 0, 'group getter guarded');
  assert.equal(await call([65, 1, 6, 1], 4), 0, 'list alloc guarded');
  assert.equal(await call([65, 2, 6, 2]), 0, 'list free guarded');
  assert.equal(await call([65, 6, -1, 0, 9]), 0, 'counter start_real guarded');
  assert.equal(await call([65, 6, 1]), 4, 'counter get_size reads the preset even unallocated');
  assert.equal(player.activeGroups.size, 0, 'guard created no groups');
  assert.equal(player.systemCounters.size, 0, 'guard created no counters');
  // Front stage groups are never subject to the EXCALL guard.
  assert.equal(await call([38, 6, -1, 2, 2]), 0, 'front start works unallocated');
  assert.equal(player.activeGroups.has(2), true);
  // Alloc (65.4, leaf 0x5cb5f0) lifts the guard for every form above.
  assert.equal(await call([65, 4]), 0);
  assert.equal(player.excallAllocated, true);
  assert.equal(await call([65, 1, 6, -1, 2, 2]), 0, 'group start works after alloc');
  assert.equal(player.activeGroups.has(100002), true, 'EXCALL group uses the offset partition');
  assert.equal(await call([65, 6, -1, 0, 9]), 0, 'counter start_real works after alloc');
  assert.equal(await call([65, 6, 1]), 4, 'counter count is COUNTER.CNT after alloc');
  assert.equal(player.activeGroups.has(2), true, 'front group untouched by excall alloc');
});

test('btngroupcov: negative and overflowing group indices no-op (lookup 0x566dc0)', async () => {
  const {player, call} = makePlayer();
  await call([65, 4]);
  // js at 0x566df3: a negative signed-dword index never reaches 0x5668e0.
  // The rejected lookup is a handled no-op on the dispatcher success tail
  // (zero result slot), so the router returns 0 — undefined would surface
  // in the VM as an unsupported command (same guard family as 0x54d089).
  assert.equal(await call([38, 6, -1, -1, 2]), 0, 'front negative start no-ops');
  assert.equal(await call([38, 6, -1, -1, 3]), 0, 'front negative getter no-ops');
  assert.equal(await call([65, 1, 6, -1, -1, 2]), 0, 'excall index -1 must not alias 99999');
  assert.equal(await call([65, 1, 6, -1, -1, 3]), 0, 'excall negative getter no-ops');
  assert.equal(player.activeGroups.has(99999), false, 'no front-partition pollution');
  assert.equal(await call([65, -1, 9, 1, 6, -1, -1, 2]), 0, 'indirect index -1 no-ops');
  assert.equal(player.activeGroups.size, 0);
  // The router guard also keeps negative select forms out of the blocking
  // poll loop entirely (native lookup null exits before any wait).
  let polls = 0;
  player.nextInput = async () => {
    polls++;
    throw new Error('negative select must not poll');
  };
  assert.equal(await call([38, 6, -1, -1, 0]), 0, 'front negative select no-ops');
  assert.equal(polls, 0, 'negative select never enters the poll loop');
  // int32 wrap of the partition offset: INT32_MAX + 100000 wraps negative,
  // which the size check (jle 0x566e0e) also rejects natively.
  assert.equal(await call([65, 1, 6, -1, 2147483647, 2]), 0, 'offset overflow no-ops');
  assert.equal(player.activeGroups.size, 0);
  // Index tokens are dwords: 2^32+2 truncates to index 2 on both receivers.
  assert.equal(await call([38, 6, -1, 4294967298, 2]), 0);
  assert.equal(player.activeGroups.has(2), true, 'front index truncates int32');
  assert.equal(await call([65, 1, 6, -1, 4294967298, 2]), 0);
  assert.equal(player.activeGroups.has(100002), true, 'excall index truncates int32');
  // The leaf itself applies the same guard for direct internal callers.
  const leaf = {
    activeGroups: new Set(),
    cancelGroups: new Set(),
    decisions: new Map(),
  };
  assert.equal(
    executeSiglusButtonGroupCommand(leaf, -1, 2, [], '38.6.-1.-1', () => -1).value,
    undefined,
    'leaf negative group no-ops',
  );
  assert.equal(leaf.activeGroups.size, 0);
});

test('btngroupcov: excall member-1 lifecycle start_cancel/decide/hit/init/end (0x5668e0, 0x5d1860, 0x5d1900)', async () => {
  const {player, call, live} = makePlayer();
  await call([65, 4]);
  const g = EXCALL_GROUP_OFFSET + 2;
  // cmd:65.1.6.-1.*.10 start_cancel stores the cancel SE int32 (+0x130).
  assert.equal(await call([65, 1, 6, -1, 2, 10], 7), 0);
  assert.equal(player.activeGroups.has(g), true);
  assert.equal(player.cancelGroups.has(g), true, 'byte +0x143 set (0x566a6f)');
  assert.equal(player.groupCancelSe.get(g), 7);
  // cmd:65.1.6.-1.*.3 undecided reads -2 (+0x134 after 0x5d1900).
  assert.equal(await call([65, 1, 6, -1, 2, 3]), -2);
  // Props: order survives start, cancel_priority is reset by the start leaf.
  assert.equal(await call([65, 1, 6, -1, 2, 8], 11), undefined, 'prop setter returns no value');
  assert.equal(await call([65, 1, 6, -1, 2, 14], 5), undefined);
  // cmd:65.-1.*.1.6.-1.*.2 start (indirect idx 9 -> member 1) clears the
  // cancel flag/SE/priority/result and leaves order alone (0x5d1900).
  assert.equal(await call([65, -1, 9, 1, 6, -1, 2, 2]), 0);
  assert.equal(player.cancelGroups.has(g), false, 'start clears +0x143 via 0x5d1900 dword');
  assert.equal(player.groupCancelSe.has(g), false, 'start resets cancel_se to -1/unset');
  assert.equal(await call([65, 1, 6, -1, 2, 14]), 0, 'start resets cancel_priority (+0x12c)');
  assert.equal(await call([65, 1, 6, -1, 2, 8]), 11, 'start leaves order (+0x124)');
  assert.equal(await call([65, 1, 6, -1, 2, 15]), 0, 'start resets result (+0x138)');
  // cmd:65.1.6.-1.*.6 / cmd:65.-1.*.1.6.-1.*.7 sticky hit/pushed (+0x1cc/+0x1d0).
  live.hit = 5;
  assert.equal(await call([65, 1, 6, -1, 2, 6]), 5, 'live hit recorded');
  live.hit = -1;
  assert.equal(await call([65, 1, 6, -1, 2, 6]), 5, 'hit_no is sticky after release');
  live.hit = 0;
  assert.equal(await call([65, 1, 6, -1, 2, 6]), 0, 'hit_no 0 is a real sticky value');
  live.hit = -1;
  live.pushed = 8;
  assert.equal(await call([65, -1, 9, 1, 6, -1, 2, 7]), 8, 'indirect pushed recorded');
  live.pushed = 0;
  assert.equal(await call([65, -1, 9, 1, 6, -1, 2, 7]), 0, 'pushed_no 0 overwrites the sticky');
  live.pushed = 8;
  assert.equal(await call([65, 1, 6, -1, 2, 7]), 8, 'direct get_pushed_no (0x566aa4)');
  live.pushed = -1;
  assert.equal(await call([65, 1, 6, -1, 2, 7]), 8, 'direct pushed_no is sticky');
  // Decide: records +0x134/+0x138=1/+0x13c=id and clears the sticky fields.
  player.choose({id: 12, group: g});
  assert.equal(await call([65, -1, 9, 1, 6, -1, 2, 3]), 12, 'indirect get_decided_no (0x566ab4)');
  assert.equal(await call([65, -1, 9, 1, 6, -1, 2, 3]), 12, 'get_decided_no does not consume');
  assert.equal(await call([65, 1, 6, -1, 2, 15]), 1, 'decide result +1');
  assert.equal(await call([65, 1, 6, -1, 2, 16]), 12, 'decide action is the id');
  assert.equal(await call([65, 1, 6, -1, 2, 6]), -1, 'decide clears the sticky hit');
  assert.equal(player.groupPushedNos.has(g), false, 'decide clears the sticky pushed');
  // cmd:65.1.6.-1.*.5 end (0x566a7e): only active+decided cleared.
  assert.equal(await call([65, 1, 6, -1, 2, 5]), 0);
  assert.equal(await call([65, 1, 6, -1, 2, 3]), -2, 'end resets decided to -2');
  assert.equal(await call([65, 1, 6, -1, 2, 15]), 1, 'end retains the last result');
  assert.equal(await call([65, 1, 6, -1, 2, 16]), 12, 'end retains the last action');
  // Re-arm, dirty the sticky again, then cmd:65.-1.*.1.6.-1.*.5 end via indirect.
  assert.equal(await call([65, 1, 6, -1, 2, 2]), 0);
  assert.equal(await call([65, 1, 6, -1, 2, 15]), 0, 'restart resets result via 0x5d1900');
  live.hit = 4;
  assert.equal(await call([65, 1, 6, -1, 2, 6]), 4);
  live.hit = -1;
  assert.equal(await call([65, -1, 9, 1, 6, -1, 2, 5]), 0, 'indirect end');
  assert.equal(await call([65, 1, 6, -1, 2, 6]), 4, 'end retains the sticky hit (0x566a7e)');
  // cmd:65.-1.*.1.6.-1.*.4 init (0x5d1860): order/result/sticky all reset.
  assert.equal(await call([65, -1, 9, 1, 6, -1, 2, 4]), 0);
  assert.equal(await call([65, 1, 6, -1, 2, 8]), 0, 'init zeroes order (+0x124)');
  assert.equal(await call([65, 1, 6, -1, 2, 15]), 0, 'init zeroes result (+0x138)');
  assert.equal(await call([65, 1, 6, -1, 2, 6]), -1, 'init clears the sticky hit (+0x1cc)');
  assert.equal(await call([65, 1, 6, -1, 2, 3]), -2, 'init decided -2');
  // cmd:65.1.6.-1.*.4 init direct form after a fresh decide.
  assert.equal(await call([65, 1, 6, -1, 2, 2]), 0);
  player.choose({id: 3, group: g});
  assert.equal(await call([65, 1, 6, -1, 2, 14], 6), undefined);
  assert.equal(await call([65, 1, 6, -1, 2, 4]), 0, 'direct init');
  assert.equal(await call([65, 1, 6, -1, 2, 14]), 0, 'init zeroes cancel_priority (+0x12c)');
  assert.equal(await call([65, 1, 6, -1, 2, 3]), -2, 'init clears the decision');
  // Decide on an inactive group is discarded by the decide leaf gate.
  player.choose({id: 5, group: 7});
  assert.equal(await call([38, 6, -1, 7, 3]), -2, 'inactive decide records nothing');
  assert.equal(await call([38, 6, -1, 7, 15]), 0, 'inactive decide leaves result 0');
});

test('btngroupcov: indirect/member0 excall forms share the offset partition but keep receiver props (0x54cf80, 0x566490)', async () => {
  const {player, call, live} = makePlayer();
  await call([65, 4]);
  const g = EXCALL_GROUP_OFFSET + 2;
  // cmd:65.-1.*.1.6.-1.*.10 with an overflowing SE argument truncates int32.
  assert.equal(await call([65, -1, 9, 1, 6, -1, 2, 10], 4294967299), 0);
  assert.equal(player.groupCancelSe.get(g), 3, 'cancel_se wraps int32 (0x566a76 dword store)');
  assert.equal(player.cancelGroups.has(g), true);
  // Cancel decide records result -1 and the sticky hit as the action.
  live.hit = 9;
  assert.equal(await call([65, -1, 9, 1, 6, -1, 2, 6]), 9, 'indirect get_hit_no (0x566a94)');
  player.choose({id: -1, group: g}, true);
  assert.equal(await call([65, -1, 9, 1, 6, -1, 2, 3]), -1, 'cancel still records decided id');
  assert.equal(await call([65, 1, 6, -1, 2, 15]), -1, 'cancel result -1');
  assert.equal(await call([65, 1, 6, -1, 2, 16]), 9, 'cancel action is the sticky hit');
  // cmd:65.0.-1.*.6.-1.*.4 (member 0 -> 0x566490 -> member 1) init clears
  // only the member-1 receiver properties.
  assert.equal(await call([65, 1, 6, -1, 2, 8], 11), undefined);
  assert.equal(await call([65, 2, 6, -1, 2, 8], 21), undefined);
  assert.equal(await call([65, 0, -1, 1, 6, -1, 2, 4]), 0, 'member0 init');
  assert.equal(await call([65, 1, 6, -1, 2, 8]), 0, 'member-1 order cleared');
  assert.equal(await call([65, 2, 6, -1, 2, 8]), 21, 'member-2 order survives member-1 init');
  assert.equal(await call([65, 1, 6, -1, 2, 3]), -2, 'init clears the cancel decision');
  // Front receiver isolation: same numeric index, disjoint prop keys/state.
  assert.equal(await call([38, 6, -1, 2, 8], 33), undefined);
  assert.equal(await call([38, 6, -1, 2, 2]), 0, 'front start');
  assert.equal(player.activeGroups.has(2), true);
  assert.equal(await call([65, 1, 6, -1, 2, 4]), 0, 'excall init');
  assert.equal(player.activeGroups.has(2), true, 'front group survives excall init');
  assert.equal(await call([38, 6, -1, 2, 8]), 33, 'front order survives excall init');
  // cmd:65.0.-1.*.6.-1.*.1 member0 select with cancel on the member-2 receiver.
  player.nextInput = async () => {
    player.choose({id: -1, group: g}, true);
    return 0;
  };
  assert.equal(await call([65, 0, -1, 0, 6, -1, 2, 1], 4), -1, 'member0 cancel select');
  assert.equal(player.activeGroups.has(g), false, 'select finally ends the excall group');
  assert.equal(player.activeGroups.has(2), true, 'front group still active');
  // cmd:65.-1.*.1.6.-1.*.1 indirect cancel select (idx 9 -> member 1 at 0x54cfea).
  const select = makePlayer();
  await select.call([65, 4]);
  select.player.nextInput = async () => {
    select.player.choose({id: -1, group: g}, true);
    return 0;
  };
  assert.equal(await select.call([65, -1, 9, 1, 6, -1, 2, 1], 4), -1, 'indirect cancel select');
  assert.equal(select.player.activeGroups.has(g), false, 'indirect select ends its group');
  assert.equal(select.player.cancelGroups.has(g), false, 'indirect cancel flag consumed');
  assert.equal(await select.call([65, 1, 6, -1, 2, 15]), -1, 'indirect cancel result retained');
});

test('btngroupcov: excall objbtngroup alloc/free list forms reset only the excall partition (0x566c10/0x566ce0)', async () => {
  const {player, call} = makePlayer();
  await call([65, 4]);
  assert.equal(await call([38, 6, -1, 2, 2]), 0);
  player.choose({id: 42, group: 2});
  assert.equal(await call([38, 6, -1, 2, 2]), 0, 'front group re-armed');
  assert.equal(await call([65, 1, 6, -1, 2, 2]), 0, 'excall group started');
  assert.equal(await call([65, 1, 6, -1, 2, 8], 17), undefined);
  assert.equal(await call([65, 2, 6, -1, 3, 8], 19), undefined);
  // [65,1,6,2] free (0x566ce0) resets every EXCALL group and 65.* props.
  assert.equal(await call([65, 1, 6, 2]), 0);
  assert.equal(player.activeGroups.has(100002), false, 'excall group reset by list free');
  assert.equal(await call([65, 1, 6, -1, 2, 8]), 0, 'member-1 props cleared');
  assert.equal(await call([65, 2, 6, -1, 3, 8]), 0, 'member-2 props cleared');
  assert.equal(player.activeGroups.has(2), true, 'front group survives excall list free');
  assert.equal(player.decisions.get(2), undefined, 'front decision was consumed by restart');
  // [65,2,6,1] alloc (0x566ce0 + 0x566c10) resets the partition again.
  assert.equal(await call([65, 2, 6, -1, 3, 2]), 0);
  assert.equal(player.activeGroups.has(100003), true);
  assert.equal(await call([65, 2, 6, 1], 8), 0);
  assert.equal(player.activeGroups.has(100003), false, 'excall group reset by list alloc');
  assert.equal(player.activeGroups.has(2), true, 'front group survives excall list alloc');
  // Front list alloc/free ([38,6,1]/[38,6,2]) reset front only.
  assert.equal(await call([65, 1, 6, -1, 2, 2]), 0);
  assert.equal(await call([38, 6, 1], 4), 0, 'front list alloc');
  assert.equal(player.activeGroups.has(2), false, 'front group reset');
  assert.equal(player.activeGroups.has(100002), true, 'excall group survives front alloc');
  assert.equal(await call([38, 6, -1, 2, 2]), 0);
  assert.equal(await call([38, 6, 2]), 0, 'front list free');
  assert.equal(player.activeGroups.has(2), false, 'front group freed');
  assert.equal(player.activeGroups.has(100002), true, 'excall group survives front free');
});

test('btngroupcov: excall alloc/free isolation interleaved with front state (0x5cb5f0/0x5cb710)', async () => {
  const {player, call} = makePlayer();
  player.stageEffects.set('65.1.slot', {});
  player.stageEffects.set('38.slot', {});
  assert.equal(await call([38, 6, -1, 2, 2]), 0);
  player.choose({id: 42, group: 2});
  assert.equal(await call([38, 6, -1, 2, 2]), 0, 'front group re-armed after decide');
  player.decisions.set(2, 42);
  assert.equal(await call([65, 4]), 0, 'excall alloc');
  assert.equal(await call([65, 7, 1], 0, 10, 20), 0, 'excall flags seeded');
  assert.equal(await call([65, 1, 6, -1, 5, 10], 3), 0, 'excall group 5 start_cancel');
  assert.equal(await call([65, 6, -1, 1, 9]), 0, 'excall counter 1 started');
  assert.equal(await call([65, 5]), 0, 'excall free (0x5cb710)');
  assert.equal(player.excallAllocated, false, 'free clears the allocated byte');
  assert.equal(player.excallFlags.size, 0, 'free clears excall flags');
  assert.equal(player.systemCounters.size, 0, 'free clears system counters');
  assert.equal(player.activeGroups.has(100005), false, 'free releases excall groups');
  assert.equal(player.cancelGroups.has(100005), false, 'free releases excall cancel flags');
  assert.equal(player.groupCancelSe.has(100005), false, 'free releases excall cancel SE');
  assert.equal(player.stageEffects.has('65.1.slot'), false, 'free clears 65.* effects');
  assert.equal(player.stageEffects.has('38.slot'), true, 'front effects survive');
  assert.equal(player.activeGroups.has(2), true, 'front group survives excall free');
  assert.equal(player.decisions.get(2), 42, 'front decision survives excall free');
  // Re-alloc starts from a clean excall partition but keeps the front group.
  assert.equal(await call([65, 4]), 0);
  assert.equal(player.systemObjects instanceof Map, true, 'alloc recreates system objects');
  assert.equal(player.activeGroups.has(2), true);
  assert.equal(player.decisions.get(2), 42);
});

test('btngroupcov: excall counters ops 2/9/11/14 (0x560090, 0x560104, 0x56014c, 0x5601a5, 0x5603bb)', async () => {
  const {player, call} = makePlayer();
  await call([65, 4]);
  // op9 start_real sets the started bytes; op14 reads only +0xa0.
  assert.equal(await call([65, 6, -1, 2, 14]), 0, 'never-started counter is inactive');
  assert.equal(await call([65, 6, -1, 2, 9]), 0, 'start_real');
  assert.equal(await call([65, 6, -1, 2, 14]), 1, 'started byte set (0x56014c)');
  const counter = player.systemCounters.get(2);
  counter.start -= 500;
  assert.equal(await call([65, 6, -1, 2, 4]), 0, 'stop freezes the value');
  const frozen = await call([65, 6, -1, 2, 1]);
  assert.ok(frozen >= 500, 'elapsed preserved across stop');
  assert.equal(await call([65, 6, -1, 2, 1]), frozen, 'paused get is frozen, not wall-clock');
  assert.equal(await call([65, 6, -1, 2, 14]), 0, 'stop clears the started byte (0x56021b)');
  assert.equal(await call([65, 6, -1, 2, 5]), 0, 'resume');
  assert.equal(await call([65, 6, -1, 2, 14]), 1, 'resume restores the started byte');
  // op2 reset zeroes started/frame_mode/elapsed (0x560104): get reads +0xb0.
  assert.equal(await call([65, 6, -1, 2, 2]), 0, 'reset');
  assert.equal(await call([65, 6, -1, 2, 14]), 0, 'reset clears started');
  assert.equal(await call([65, 6, -1, 2, 1]), 0, 'reset get returns 0 (0x5c927d)');
  assert.equal(player.systemCounters.has(2), false, 'reset drops the live entry');
  // op11 start_frame_real stores int32 from/to/duration (0x5601f5).
  assert.equal(await call([65, 6, -1, 3, 11], 10, 20, 1000), 0);
  assert.equal(await call([65, 6, -1, 3, 14]), 1, 'frame counter active');
  const frame = player.systemCounters.get(3);
  frame.start -= 500;
  assert.equal(await call([65, 6, -1, 3, 4]), 0, 'freeze the frame counter');
  assert.equal(await call([65, 6, -1, 3, 1]), 15, 'mid-range frame value (from + trunc)');
  frame.start -= 1000;
  assert.equal(await call([65, 6, -1, 3, 1]), 20, 'non-loop clamps at to');
  // int32 truncation of the frame arguments at the dword stores.
  assert.equal(await call([65, 6, -1, 1, 11], 4294967306, 4294967316, 1000), 0);
  const wrapped = player.systemCounters.get(1);
  assert.equal(wrapped.from, 10, 'from truncates int32');
  assert.equal(wrapped.range.to, 20, 'to truncates int32');
  // op11 with duration 0 returns `to` from the get leaf (0x5c91f7).
  assert.equal(await call([65, 6, -1, 0, 11], 4, 9, 0), 0);
  assert.equal(await call([65, 6, -1, 0, 1]), 9, 'duration<=0 get returns to');
  // Bounds: COUNTER.CNT=4, so id 99 and negative ids are handled 0s.
  assert.equal(await call([65, 6, -1, 99, 14]), 0, 'out-of-range check_active is 0');
  assert.equal(await call([65, 6, -1, -5, 9]), 0, 'negative id is 0');
  assert.equal(player.systemCounters.has(99), false);
  // Scene counters (root 40) are a separate partition from excall counters.
  assert.equal(await call([40, -1, 2, 3]), 0, 'scene counter 2 started');
  assert.equal(await call([65, 6, -1, 2, 2]), 0, 'excall reset of id 2');
  assert.equal(await call([40, -1, 2, 14]), 1, 'scene counter unaffected by excall reset');
  // Frame-loop context (op12): wraps instead of clamping (0x5c9249 idiv).
  assert.equal(await call([65, 6, -1, 1, 12], 0, 10, 1000), 0);
  const loop = player.systemCounters.get(1);
  loop.start -= 1500;
  assert.equal(await call([65, 6, -1, 1, 4]), 0);
  assert.equal(await call([65, 6, -1, 1, 1]), 5, 'loop value wraps modulo the range');
});

test('btngroupcov: excall counter wait op 8 renders first and delays the remainder (0x560268)', async () => {
  const order = [];
  const {player, call} = makePlayer();
  await call([65, 4]);
  player.renderObjects = async () => {
    order.push('render');
  };
  player.delay = async (ms, skippable) => {
    order.push(['delay', ms, skippable]);
    return 1;
  };
  assert.equal(await call([65, 6, -1, 2, 9]), 0, 'start_real');
  player.systemCounters.get(2).start -= 300;
  await call([65, 6, -1, 2, 4]);
  await call([65, 6, -1, 2, 8], 1000);
  assert.equal(order[0], 'render', 'wait renders before sampling elapsed');
  const [, waited, skippable] = order.find((entry) => Array.isArray(entry));
  assert.equal(skippable, true, 'op 8 is the skippable wait');
  assert.ok(waited >= 600 && waited <= 700, `delay is target minus elapsed, got ${waited}`);
});

function makeSaveState() {
  const state = {
    game: {
      config: new Map([
        ['MESSAGE_BACK_SAVE.CNT', '2'],
        ['COUNTER.CNT', '4'],
      ]),
      saveKey: 'btngroup-save',
      appendDir: 'appd',
      appendName: 'appn',
      files: new Map(),
      pack: {propertyNames: []},
    },
    root: {dataset: {background: 'bg1'}},
    controller: new AbortController(),
    audio: {
      bgmCheckpoint: () => undefined,
      pcmCheckpoint: () => undefined,
      channelLevel: () => 0,
      setChannelLevel: () => {},
      setScriptBgmFade: () => {},
      resetPlayback: () => {},
      restoreBgm: async () => {},
      restorePcm: async () => {},
    },
    vm: {
      checkpoint: (result = 0) => ({
        frames: [{scene: 'main', line: 1, pc: result}],
        globals: [],
        ints: [],
        system: [],
      }),
      callScene: async () => {},
    },
    display: {
      saveMessage: () => ({index: 0, text: [], textColors: []}),
      saveGans: () => [],
      saveMovieEffects: () => [],
      saveRectangleEffects: () => [],
      saveObjectMasks: () => [],
      sceneCovered: false,
      syncObjectButtonGroups: () => {},
      clearEdits: () => {},
      setScenePaused: () => {},
      setMessageDisplayed: () => {},
      stage: {style: {}},
      clearMessageFilterFiles: () => {},
      clearMessageFrameFiles: () => {},
      setBackground: async () => {},
      setMessageSlide: () => {},
      show: async () => {},
      restoreObjectMasks: async () => {},
      setScreenEffect: () => {},
      finishWipe: () => {},
      closeMessage: () => {},
      endEffect: () => {},
      loadMessage: () => {},
      loadStageEffects: () => {},
      offsetMessageButton: () => {},
      repPosition: () => {},
      restoreMessageTextColors: () => {},
      showMessageFaces: () => {},
    },
    stageProperties: new Map([['k', 'v']]),
    objects: [new Map(), new Map()],
    noSaveObjectIds: new Set(),
    worldsByPage: new Map(),
    btnSelItemsByPage: new Map(),
    messageFaces: new Map(),
    messageObjects: new Map(),
    messageOpenAnimations: new Map(),
    messageCloseAnimations: new Map(),
    currentCast: [],
    currentCastCostumes: [],
    stageEffects: new Map(),
    maskEvents: new Map(),
    excallFlags: new Map([
      [1, 77],
      [2, 88],
    ]),
    excallFlagSize: undefined,
    excallAllocated: true,
    pcmEvents: new Map(),
    namaeValues: new Map(),
    namaeIds: new Map(),
    messageFilterFiles: new Map(),
    messageFrameFiles: new Map(),
    messageButtonOffsets: new Map(),
    speed: -1,
    saveTitle: '',
    disabledMessageButtons: new Set(),
    localExtraSwitches: new Map(),
    localExtraSwitchEnable: new Map(),
    localExtraSwitchExist: new Map(),
    localExtraModeValues: new Map(),
    localExtraModeEnable: new Map(),
    localExtraModeExist: new Map(),
    backButtonGroups: new Map([
      [2, {cancelSe: 0}],
      [3, true],
      [EXCALL_GROUP_OFFSET + 2, {cancelSe: 5}],
    ]),
    activeGroups: new Set([2, EXCALL_GROUP_OFFSET + 2]),
    cancelGroups: new Set([EXCALL_GROUP_OFFSET + 2]),
    groupCancelSe: new Map([[EXCALL_GROUP_OFFSET + 2, 5]]),
    decisions: new Map([
      [2, 42],
      [EXCALL_GROUP_OFFSET + 2, 9],
    ]),
    lastGroupResults: new Map([[2, 1]]),
    lastGroupActions: new Map([[2, 42]]),
    groupHitNos: new Map([[2, 4]]),
    groupPushedNos: new Map([[2, 6]]),
    groupProps: new Map(),
    sceneCounters: new Map([[2, {start: 0, from: 3}]]),
    systemCounters: new Map([[2, {start: 0, from: 0}]]),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    pendingButtonCalls: [],
    backlog: [],
    historyPoints: new Map(),
    pageVoices: [],
    selectionSaves: [],
    stagedSelectionSave: undefined,
    mwndWindowOverrides: new Map(),
    releaseSystemObjects: async () => {
      state.systemCounters.clear();
      state.excallAllocated = false;
      releaseExcallButtonGroups(state);
    },
  };
  return state;
}

test('btngroupcov: save captures excall flags/back groups; load reinitializes excall (0x6321f0 -> 0x5bb740)', async () => {
  const state = makeSaveState();
  const save = siglusCaptureSave(state, false, false, 0);
  const roundTripped = JSON.parse(JSON.stringify(save));
  assert.deepEqual(roundTripped.excallFlags, [
    [1, 77],
    [2, 88],
  ]);
  assert.deepEqual(roundTripped.controls.backButtonGroups, [
    [2, {cancelSe: 0}],
    [3, true],
    [100002, {cancelSe: 5}],
  ]);
  // Mutate live state, then load: native load reinitializes G_excall and
  // clears active/decided group state while restoring the saved fields.
  state.excallFlags.set(1, -1);
  state.backButtonGroups.clear();
  state.backButtonGroups.set(9, false);
  await siglusRestoreSave(state, roundTripped);
  assert.deepEqual(
    [...state.excallFlags.entries()],
    [
      [1, 77],
      [2, 88],
    ],
    'excall flags restored from the save',
  );
  assert.deepEqual(
    [...state.backButtonGroups.entries()],
    [
      [2, {cancelSe: 0}],
      [3, true],
      [100002, {cancelSe: 5}],
    ],
    'pending back groups restored, including cancel SE 0',
  );
  assert.equal(state.activeGroups.size, 0, 'load clears active groups');
  assert.equal(state.cancelGroups.size, 0, 'load clears cancel groups');
  assert.equal(state.decisions.size, 0, 'load clears decisions');
  assert.equal(state.lastGroupResults.size, 0, 'load clears retained results');
  assert.equal(state.groupHitNos.size, 0, 'load clears sticky hit state');
  assert.equal(state.sceneCounters.size, 0, 'load clears scene counters');
  assert.equal(state.systemCounters.size, 0, 'load releases system counters');
  assert.equal(state.excallAllocated, false, 'load reinitializes the excall partition');
  // A second capture after load re-emits the restored save fields verbatim.
  const after = siglusCaptureSave(state, false, false, 0);
  assert.deepEqual(after.excallFlags, roundTripped.excallFlags, 'flags survive a full roundtrip');
  assert.deepEqual(after.controls.backButtonGroups, roundTripped.controls.backButtonGroups);
});
