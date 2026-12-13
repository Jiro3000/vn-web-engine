import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {
  siglusMovieAttenuation,
  siglusScriptCommand,
  siglusSystemCommand,
  siglusTimewaitCommand,
} from '../dist/engines/siglus/system-commands.js';
import {
  runSiglusWipeCommand,
  siglusCanSkipWipe,
  siglusProceduralWipe,
  siglusPromoteWipeButtonGroups,
  siglusPromoteWipeFrameActions,
  siglusWipeDuration,
} from '../dist/engines/siglus/wipe-pipeline.js';
import {
  evalSiglusCounterValue,
  evalSiglusWorldValue,
  freshSiglusWorld,
  isInSiglusWipeRange,
  resetSiglusWorld,
} from '../dist/engines/siglus/world-state.js';
import {
  executeSiglusCounterCommand,
  runSiglusFrameActionEnd,
  siglusFrameActionCounter,
  siglusFrameActionKey,
  siglusIsFrameActionEnding,
  tickSiglusFrameActions,
} from '../dist/engines/siglus/frame-actions.js';
import {
  loadSiglusDatabase,
  recordSiglusCgSeen,
  siglusCgFlagCount,
  siglusDatabaseCnt,
  siglusMaskCnt,
  siglusNamaeKey,
} from '../dist/engines/siglus/namae-cgtable.js';
import {dbsMask} from '../dist/formats/siglus/tables.js';

// PE-pinned contracts for the global dispatcher (0x54fc20), script root 64
// (0x5631d0), system root 92 (0x5692e0, get_calendar case 0x569322), world
// (0x56e560 / reset leaf 0x617ad0), counter (dispatcher 0x560090, get leaf
// 0x5c91e0), mask (global case 135 at 0x5502dc -> lookup 0x561d60 ->
// dispatcher 0x560a20; the 0x55be20 address cited in older comments is the
// weather named-arg init, pinned below as such), database (0x55fb30),
// cgtable (dispatcher 0x55f780, name-map builder 0x68a4d0) and namae
// (resolve leaf 0x5ce060) on Anemoi SiglusEngine.exe 1.1.141.3. The binary
// is never executed; the SHA-256 is checked before any PE read.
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
  const offset = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
  const u32 = (va) => bytes.readUInt32LE(offset(va, 4));
  const byte = (va) => bytes[offset(va, 1)];
  const operand = (at, expected) => {
    const va = u32(at);
    assert.equal(va, expected, 'operand at 0x' + at.toString(16));
    return va;
  };
  const bodyHash = (va, size) => {
    const start = offset(va, size);
    return createHash('sha256')
      .update(bytes.subarray(start, start + size))
      .digest('hex');
  };
  return {u32, byte, operand, bodyHash};
}

// --- PE jump-table pins -----------------------------------------------------

test(
  'Anemoi global dispatcher 0x54fc20 bound and key case targets at 0x551e5c',
  {skip: optional},
  () => {
    const {operand, u32, byte} = openAnemoi();
    assert.equal(u32(0x54fcec), 0xbd, 'cmp eax,0xbd at 0x54fceb, unsigned ja at 0x54fcf0');
    const table = operand(0x54fcf9, 0x551e5c);
    const cases = new Map([
      [0, 0x55128c],
      [1, 0x550e4a], // selpoint
      [6, 0x550fc7], // disp
      [7, 0x55122a], // wipe -> 0x56e0d0
      [16, 0x551513],
      [17, 0x551522],
      [23, 0x55122a], // wipe_all shares the wipe case
      [33, 0x55123b], // wipe_end -> 0x6b37b0
      [36, 0x550df6], // savepoint
      [50, 0x55122a], // mask_wipe_all shares the wipe case
      [51, 0x55122a], // mask_wipe shares the wipe case
      [54, 0x54ffec], // timewait
      [55, 0x550057], // timewait_key
      [57, 0x55140b],
      [60, 0x551e30], // bare success tail
      [61, 0x55146e],
      [68, 0x551622], // koe_stop
      [80, 0x550fd6], // capture
      [81, 0x551072], // capture_free
      [97, 0x5503b4], // editbox (global case 0x61)
      [103, 0x55124b], // wait_wipe -> 0x6b3800(1)
      [104, 0x551e30], // bare success tail
      [105, 0x5500a0], // database / database.cnt
      [108, 0x54fec8], // namae
      [110, 0x550ea2], // check_selpoint
      [111, 0x550e5d], // clear_selpoint
      [112, 0x550e29],
      [113, 0x550e1f],
      [116, 0x551305],
      [135, 0x5502dc], // mask list
      [138, 0x551aed], // del_call_stack -> 0x5c71f0
      [139, 0x551b48], // get_call_stack_cnt
      [140, 0x551b1d], // set_call_stack_cnt -> 0x5c71f0
      [141, 0x551ae1], // clear_call_stack -> 0x5c71f0(1)
      [144, 0x55114d], // capture_to_file
      [149, 0x550ec3], // stage selpoint checkpoint
      [150, 0x550edd], // commit staged checkpoint
      [151, 0x551504], // bare pen-offset alias, stores mwnd member 0x54
      [158, 0x550db0], // get_line_no
      [162, 0x551acb],
      [164, 0x55112d],
      [165, 0x551137],
      [188, 0x550875],
      [189, 0x550072],
    ]);
    for (const [member, va] of cases) assert.equal(u32(table + member * 4), va, 'global.' + member);
    // Shared invalid-command tail 0x551cd0.
    for (const member of [66, 67, 129, 146, 157, 168, 187])
      assert.equal(u32(table + member * 4), 0x551cd0, 'global.' + member + ' invalid tail');
    // Bare 151 stores mwnd member 0x54 (84) and jumps to the shared tail 0x5513a6.
    assert.equal(u32(0x551504 + 6), 0x54, 'mov [ebp-0x26c],0x54 at 0x551504');
    assert.equal(0x551513 + (u32(0x55150f) | 0), 0x5513a6, 'jmp shared mwnd tail at 0x55150e');
    // del_call_stack clamp: cmovl eax,1 guarantees a target count of at least 1.
    assert.equal(byte(0x551b0f), 0x0f, 'cmovl opcode at 0x551b0f');
    assert.equal(byte(0x551b10), 0x4c, 'cmovl eax,ecx at 0x551b0f');
    // set_call_stack_cnt gates: arg<1 exits at 0x551b26, arg>=count exits at 0x551b37.
    assert.equal(byte(0x551b26), 0x0f, 'jl opcode at 0x551b26');
    assert.equal(byte(0x551b37), 0x0f, 'jge opcode at 0x551b37');
  },
);

const SCRIPT_TABLE = [
  0x563365, 0x563376, 0x56322f, 0x56365e, 0x563692, 0x563240, 0x563285, 0x563296, 0x5636c6,
  0x563678, 0x56380e, 0x563784, 0x56356c, 0x56357d, 0x5635d2, 0x5635e3, 0x5636ac, 0x5636e0,
  0x5632db, 0x5635f4, 0x563605, 0x563511, 0x563537, 0x56379e, 0x563828, 0x56349d, 0x5634c7,
  0x5634b3, 0x5634dd, 0x5634f7, 0x5632ed, 0x5632fe, 0x563773, 0x563762, 0x56358e, 0x56359f,
  0x5637ec, 0x5637fd, 0x56320d, 0x56321e, 0x563616, 0x56363a, 0x5636fa, 0x563714, 0x56372e,
  0x563748, 0x56354a, 0x56355b, 0x563842, 0x563853, 0x563864, 0x563524, 0x563875, 0x56388b,
  0x56330f, 0x563320, 0x5635b0, 0x5635c1, 0x563a6e, 0x563a6e, 0x563387, 0x5633c7, 0x56339d,
  0x5633dd, 0x5633b1, 0x5633f1, 0x5638a1, 0x5638bb, 0x5638d5, 0x563909, 0x56393d, 0x563957,
  0x563923, 0x5638ef, 0x563331, 0x56334b, 0x563407, 0x56341d, 0x563447, 0x56345d, 0x563473,
  0x563487, 0x563433, 0x56326b, 0x5632c1, 0x563251, 0x5632a7, 0x563971, 0x5639a4, 0x56398e,
  0x5639ba, 0x5639d0, 0x5639e4, 0x5639fa, 0x563a10, 0x563a24, 0x5637b8, 0x5637d2, 0x563a37,
  0x563a4a, 0x563a5b,
];

test(
  'Anemoi script dispatcher 0x5631d0 bound and all 101 targets at 0x563ad0',
  {skip: optional},
  () => {
    const {operand, u32, byte} = openAnemoi();
    assert.equal(byte(0x5631ff), 0x64, 'cmp ecx,0x64 at 0x5631fd, unsigned ja at 0x563200');
    const table = operand(0x563209, 0x563ad0);
    assert.equal(SCRIPT_TABLE.length, 101);
    SCRIPT_TABLE.forEach((va, member) => assert.equal(u32(table + member * 4), va, '64.' + member));
    // Members 58/59 share the dispatcher default tail 0x563a6e.
    assert.equal(SCRIPT_TABLE[58], 0x563a6e);
    assert.equal(SCRIPT_TABLE[59], 0x563a6e);
  },
);

const SYSTEM_TABLE = [
  0x56966c, 0x56969c, 0x569817, 0x569e15, 0x569dec, 0x569738, 0x569763, 0x56995e, 0x56995e,
  0x5699e8, 0x5699e8, 0x569a7d, 0x5697bd, 0x569686, 0x569322, 0x569656, 0x569e40, 0x56984b,
  0x56984b, 0x5698d1, 0x5698d1, 0x569837,
];

test(
  'Anemoi system dispatcher 0x5692e0 bound, targets at 0x569f04, calendar case 0x569322',
  {
    skip: optional,
  },
  () => {
    const {operand, u32, byte} = openAnemoi();
    assert.equal(byte(0x569314), 0x15, 'cmp ecx,0x15 at 0x569312, unsigned ja at 0x569315');
    const table = operand(0x56931e, 0x569f04);
    SYSTEM_TABLE.forEach((va, member) => assert.equal(u32(table + member * 4), va, '92.' + member));
    // Member 14 (get_calendar) is the first case after the jump at 0x56931b.
    assert.equal(u32(0x569322) & 0xffffff, 0x04478b, 'mov eax,[edi+4] at 0x569322');
    assert.equal(
      u32(0x569333) & 0xffffff,
      0x24708d,
      'lea esi,[eax+0x24] arg-slot stride at 0x569333',
    );
    // Members 17/18 share 0x56984b and 19/20 share 0x5698d1 by member-0x11 arithmetic.
    assert.equal(byte(0x56984f), 0x11, 'sub ecx,0x11 at 0x56984d');
  },
);

test(
  'Anemoi counter get leaf 0x5c91e0 body and dispatcher check_active at 0x5603bb',
  {
    skip: optional,
  },
  () => {
    const {u32, byte, bodyHash} = openAnemoi();
    assert.equal(
      bodyHash(0x5c91e0, 0xa4),
      '7c450149c008a269dd957d2ce1290af264f11d5e7a4730a1a022ed425437bd2e',
    );
    assert.equal(u32(0x5c91e2), 0xa2, 'frame_mode byte at [ecx+0xa2], cmp at 0x5c91e0');
    assert.equal(byte(0x5c91e6), 0, 'frame_mode imm at 0x5c91e6');
    assert.equal(u32(0x5c91ef), 0xac, 'duration at [ecx+0xac] tested at 0x5c91ed (jg to 0x5c91fe)');
    assert.equal(u32(0x5c920b) & 0xffff, 0xf23b, 'cmp esi,edx from==to test at 0x5c920b');
    // Dispatcher 0x560090: case 7 check_value cmp at 0x5602d2, case 14 cmp at 0x5603b6.
    assert.equal(byte(0x5602d4), 7, 'cmp eax,7 at 0x5602d2');
    assert.equal(byte(0x5603b8), 0xe, 'cmp eax,0xe at 0x5603b6');
    assert.equal(byte(0x5603c3), 0x0f, 'setne opcode at 0x5603c3 (started byte +0xa0)');
    assert.equal(byte(0x5603c4), 0x95, 'setne second byte at 0x5603c4');
  },
);

test(
  'Anemoi world reset leaf 0x617ad0 stores and dispatcher sub gates at 0x56e560',
  {
    skip: optional,
  },
  () => {
    const {u32, byte, bodyHash} = openAnemoi();
    assert.equal(
      bodyHash(0x617ad0, 0x32f),
      'b737a9cc13960efa2d053c1f182bb51b909d49d97ac181bdb697dcdf74e2c39b',
    );
    assert.equal(u32(0x617ad2), 0xa4, 'first store displacement +0xa4 at 0x617ad0');
    assert.equal(u32(0x617ad6), 1, 'store +0xa4 = 1 at 0x617ad0');
    assert.equal(u32(0x617bbc), 0xfffffc18, 'store +0x104 = -1000 at 0x617bb6 (channel 2 base)');
    assert.equal(u32(0x617bee), 0xfffffc18, 'store +0x114 = -1000 at 0x617be8');
    assert.equal(u32(0x617c02), 0xfffffc18, 'store +0x11c = -1000 at 0x617bfc');
    assert.equal(u32(0x617dec), 1, 'store +0x1e0 = 1 at 0x617de6 (channel 7 base)');
    assert.equal(u32(0x617eba), 0x234, 'store displacement +0x234 at 0x617eb8');
    assert.equal(u32(0x617ebe), 0x1c2, 'store +0x234 = 450 at 0x617eb8');
    assert.equal(u32(0x617efa), 0xffffffff, 'store +0x248 = -1 at 0x617ef4 (no TS field)');
    // Dispatcher 0x56e560: sub 15 reset (cmp 0xf) then sub 14 id (cmp 0xe, +0xa0).
    assert.equal(byte(0x56e5ab), 0xf, 'cmp ecx,0xf at 0x56e5a9');
    assert.equal(byte(0x56e5bc), 0xe, 'cmp ecx,0xe at 0x56e5ba');
    assert.equal(u32(0x56e5c1), 0xa0, 'mov ecx,[esi+0xa0] id read at 0x56e5bf');
    // Alloc grow stores the element index at +0xa0 (0x61867c) before calling reset.
    assert.equal(u32(0x61867e), 0xa0, 'mov [ecx+0xa0],esi at 0x61867c');
    assert.equal(0x618687 + (u32(0x618683) | 0), 0x617ad0, 'call reset leaf at 0x618682');
  },
);

test(
  'Anemoi mask dispatcher 0x560a20 members; 0x55be20 is the weather init, not mask',
  {
    skip: optional,
  },
  () => {
    const {u32, byte, bodyHash} = openAnemoi();
    assert.equal(
      bodyHash(0x560a20, 0x1d0),
      'd9dbdf41478b7382a97a21593723b129b8d3c57f9b3f351eb4b37d2fc5e4e3fc',
    );
    // Global case 135 at 0x5502dc resolves the slot through lookup 0x561d60.
    assert.equal(0x550304 + (u32(0x550300) | 0), 0x561d60, 'call lookup at 0x5502ff');
    assert.equal(byte(0x560a68), 1, 'cmp ecx,1 clear at 0x560a66');
    assert.equal(byte(0x560afc), 4, 'cmp ecx,4 x at 0x560afa');
    assert.equal(u32(0x560b07), 0xbc, 'x offset [esi+0xbc] at 0x560b05');
    assert.equal(byte(0x560b31), 5, 'cmp ecx,5 y at 0x560b2f');
    assert.equal(u32(0x560b3c), 0xe8, 'y offset [esi+0xe8] at 0x560b3a');
    assert.equal(byte(0x560b66), 2, 'cmp ecx,2 x_eve at 0x560b64');
    assert.equal(u32(0x560b73), 0xb8, 'x_eve channel lea [esi+0xb8] at 0x560b71');
    assert.equal(byte(0x560b83), 3, 'cmp ecx,3 y_eve at 0x560b81');
    assert.equal(u32(0x560b90), 0xe4, 'y_eve channel lea [esi+0xe4] at 0x560b8e');
    // The address older comments cited for mask is inside the weather setter:
    // named-arg defaults 1000/1000 and the 45000 hold cycle at 0x55be28.
    assert.equal(u32(0x55be1a), 1000, 'weather default imm at 0x55be14');
    assert.equal(u32(0x55be24), 1000, 'weather default imm at 0x55be1e');
    assert.equal(u32(0x55be2e), 0xafc8, 'weather hold-cycle 45000 at 0x55be28');
  },
);

test(
  'Anemoi database dispatcher 0x55fb30 targets, bound and signed lookup 0x5612a0',
  {
    skip: optional,
  },
  () => {
    const {operand, u32, byte} = openAnemoi();
    assert.equal(byte(0x55fb76), 7, 'cmp eax,7 at 0x55fb74, unsigned ja at 0x55fb77');
    const table = operand(0x55fb80, 0x55ff58);
    const targets = [
      0x55fb84, 0x55fc20, 0x55fede, 0x55fd3a, 0x55fd89, 0x55fdef, 0x55fea4, 0x55fec1,
    ];
    targets.forEach((va, member) =>
      assert.equal(u32(table + member * 4), va, 'database.' + member),
    );
    assert.equal(byte(0x5612d3), 0x78, 'js negative-index gate at 0x5612d3');
    assert.equal(byte(0x5612ee), 0x7e, 'jle count<=idx gate at 0x5612ec');
    assert.equal(u32(0x5612e8), 0xc28f5c29, 'count magic imul at 0x5612e6');
  },
);

test(
  'Anemoi cgtable dispatcher 0x55f780 gates and builder 0x68a4d0 stride/insert',
  {
    skip: optional,
  },
  () => {
    const {u32, byte, bodyHash} = openAnemoi();
    assert.equal(
      bodyHash(0x68a4d0, 0x80),
      'ce26ac3753139154d39caa78cd27ea202359acc18b95209421ab6c7960513170',
    );
    assert.equal(
      0x55f7df + (u32(0x55f7db) | 0),
      0x55d3d0,
      'member 0 delegates to intlist at 0x55f7da',
    );
    assert.equal(byte(0x55f7e9), 7, 'cmp eax,7 set_disable at 0x55f7e7');
    assert.equal(byte(0x55f7ff), 8, 'cmp eax,8 set_enable at 0x55f7fd');
    assert.equal(byte(0x55f815), 9, 'cmp eax,9 set_all at 0x55f813');
    assert.equal(byte(0x68a754), 0x4c, 'entry stride add 0x4c at 0x68a751');
    assert.equal(0x68a74b + (u32(0x68a747) | 0), 0x57e5c0, 'map insert call at 0x68a746');
  },
);

test('Anemoi namae resolve leaf 0x5ce060 length and letter gates', {skip: optional}, () => {
  const {u32, byte} = openAnemoi();
  assert.equal(byte(0x5ce0b4), 2, 'cmp eax,2 length gate at 0x5ce0b2');
  assert.equal(byte(0x5ce138), 3, 'cmp eax,3 length gate at 0x5ce136');
  assert.equal(u32(0x5cdf44), 0xffff00df, 'letter add 0xffff00df at 0x5cdf43');
  assert.equal(byte(0x5cdf4a), 0x19, 'letter cmp 0x19 at 0x5cdf48');
  assert.equal(byte(0x5ce29c), 0x1a, 'two-letter imul 0x1a at 0x5ce29a');
});

// --- Runtime fixtures ---------------------------------------------------------

const cmd = (path, ...args) => ({path, args, named: [], scene: 'main', line: 7});
const cmdNamed = (path, args, named) => ({path, args, named, scene: 'main', line: 7});

function scriptState(overrides = {}) {
  const calls = [];
  return {
    calls,
    display: {
      setMessageDisplayed: (v) => calls.push(['setMessageDisplayed', v]),
      setShortcutKeyDisabled: (vk, on) => calls.push(['setShortcutKeyDisabled', vk, on]),
      setScenePaused: (v) => calls.push(['setScenePaused', v]),
    },
    audio: {setScriptBgmFade: (v) => calls.push(['setScriptBgmFade', v])},
    skipAllowed: true,
    ...overrides,
  };
}
const script = (state, member, ...args) =>
  siglusScriptCommand(state, member, cmd([64, member], ...args));

test('script root 64 flag round-trips and fresh getter defaults (0x5631d0)', () => {
  const state = scriptState();
  // Auto mode members invert by member number (0x563365/0x563376).
  assert.equal(script(state, 0), 0);
  assert.equal(state.scriptAutoMode, true);
  assert.equal(script(state, 1), 0);
  assert.equal(state.scriptAutoMode, false);
  // Key-wait disable pair (0x563853/0x563864).
  assert.equal(script(state, 49), 0);
  assert.equal(state.keyWaitDisabled, true);
  assert.equal(script(state, 50), 0);
  assert.equal(state.keyWaitDisabled, false);
  // Joypad override sentinel -1 (0x563a37/0x563a4a, getter 0x563a5b).
  assert.equal(script(state, 100), -1, 'fresh joypad override defers (-1)');
  assert.equal(script(state, 98, 3), 0);
  assert.equal(script(state, 100), 3);
  assert.equal(script(state, 99), 0);
  assert.equal(script(state, 100), -1, 'member 99 resets the override to -1');
  // Speed sentinel (0x56349d/0x5634b3, getter 0x5634c7).
  assert.equal(script(state, 26), -1, 'fresh speed defers (-1)');
  assert.equal(script(state, 25, 250), 0);
  assert.equal(script(state, 26), 250);
  assert.equal(script(state, 27), 0);
  assert.equal(script(state, 26), -1);
  // Skip-disable / ctrl-disable pairs share +0x350/+0x351 (0x563251..0x5632c8).
  const bare = scriptState({skipAllowed: undefined});
  assert.equal(script(bare, 84), 0, 'bare state reads the native +0x351 default 0');
  assert.equal(script(bare, 85, 1), 0);
  assert.equal(script(bare, 83), 1);
  assert.equal(script(bare, 2), 0);
  assert.equal(bare.systemSkipDisabled, true);
  assert.equal(script(bare, 5), 0);
  assert.equal(script(bare, 83), 0);
  assert.equal(script(bare, 86, 1), 0);
  assert.equal(script(bare, 84), 1);
  assert.equal(script(bare, 6), 0);
  assert.equal(script(bare, 84), 1, 'member 6 sets ctrl-disable');
  assert.equal(script(bare, 7), 0);
  assert.equal(script(bare, 84), 0, 'member 7 clears ctrl-disable');
  // Boolean flag pairs via scriptFlags and direct members.
  for (const [on, off, field] of [
    [12, 13, 'scriptMsgBackDisabled'],
    [32, 33, 'shortcutDisabled'],
    [54, 55, 'endMsgByKeyDisabled'],
    [46, 47, 'scriptHideMwndDisabled'],
    [34, 35, 'scriptHistoryRecordingDisabled'],
    [38, 39, 'scriptAutoSavePointDisabled'],
    [30, 31, 'scriptFlag30'],
    [56, 57, 'scriptMsgBackDispOff'],
    [36, 37, 'scriptBgmFade'],
  ]) {
    assert.equal(script(state, on), 0, `64.${on}`);
    assert.equal(state[field], true, `64.${on} sets ${field}`);
    assert.equal(script(state, off), 0, `64.${off}`);
    assert.equal(state[field], false, `64.${off} clears ${field}`);
  }
  assert.equal(script(state, 48), 0);
  assert.equal(state.skipTriggerArmed, true, 'member 48 arms the skip trigger (+0x378)');
  // Paired word flags 68/69/70 with reversed getters 73/72/71.
  for (const [set, get, field] of [
    [68, 73, 'scriptFlag68'],
    [69, 72, 'scriptFlag69'],
    [70, 71, 'scriptFlag70'],
  ]) {
    assert.equal(script(state, set, 1), 0);
    assert.equal(script(state, get), 1, `64.${get} reads ${field}`);
    assert.equal(script(state, set, 0), 0);
    assert.equal(script(state, get), 0);
  }
  // Cursor number and hide timers keep -1/0 sentinels.
  assert.equal(script(state, 53), 0, 'fresh cursor number is 0');
  assert.equal(script(state, 52, 7), 0);
  assert.equal(script(state, 53), 7);
  assert.equal(script(state, 78), -1, 'fresh cursor-hide onoff is -1');
  assert.equal(script(state, 77, 5), 0);
  assert.equal(script(state, 78), 5);
  assert.equal(script(state, 82), 0);
  assert.equal(script(state, 78), -1);
  assert.equal(script(state, 81), -1, 'fresh cursor-hide time is -1');
  assert.equal(script(state, 79, 9), 0);
  assert.equal(script(state, 81), 9);
  assert.equal(script(state, 80), 0);
  assert.equal(script(state, 81), -1);
  // Auto-mode waits (0x563387..0x5633fd).
  assert.equal(script(state, 64), -1);
  assert.equal(script(state, 65), -1);
  assert.equal(script(state, 60, 123), 0);
  assert.equal(script(state, 64), 123);
  assert.equal(script(state, 62), 0);
  assert.equal(script(state, 64), -1);
  assert.equal(script(state, 61, 456), 0);
  assert.equal(script(state, 65), 456);
  assert.equal(script(state, 63), 0);
  assert.equal(script(state, 65), -1);
  // Voice-dont-stop, message flags, quake and time-stop getters.
  assert.equal(script(state, 42, 1), 0);
  assert.equal(script(state, 43), 1);
  assert.equal(script(state, 44, 0), 0);
  assert.equal(script(state, 45), 0);
  assert.equal(script(state, 3, 1), 0);
  assert.equal(script(state, 9), 1);
  assert.equal(script(state, 8, 1), 0);
  assert.equal(script(state, 17), 1);
  assert.deepEqual(state.calls.at(-1), ['setMessageDisplayed', false]);
  assert.equal(script(state, 11, 1), 0);
  assert.equal(script(state, 23), 1);
  assert.equal(script(state, 66, 0), 0);
  assert.equal(script(state, 67), 0);
  assert.deepEqual(state.calls.at(-1), ['setScenePaused', false]);
  assert.equal(script(state, 74, 1), 0);
  assert.equal(script(state, 75), 1);
  assert.equal(script(state, 76, 33), 0);
  assert.equal(state.autoModeMojiCnt, 33);
  assert.equal(script(state, 28, 1), 0);
  assert.equal(script(state, 29), 1);
  assert.equal(script(state, 96, 1), 0);
  assert.equal(script(state, 97), 1);
  assert.equal(script(state, 19), 0);
  assert.equal(state.mouseMoveByKeyDisabled, true);
  assert.equal(script(state, 20), 0);
  assert.equal(state.mouseMoveByKeyDisabled, false);
  assert.equal(script(state, 14), 0);
  assert.equal(state.scriptMouseCursorForceHidden, true);
  assert.equal(script(state, 15), 0);
  assert.equal(state.scriptMouseCursorForceHidden, false);
  assert.equal(script(state, 58), undefined, 'members 58/59 stay unhandled');
  assert.equal(script(state, 59), undefined);
  assert.equal(script(state, 101), undefined, 'past the unsigned bound falls through');
  assert.equal(script(state, -1), undefined);
});

test('system root 92 calendar order, msgbox normalization and existence keys (0x569322)', async () => {
  const calls = [];
  const RealDate = globalThis.Date;
  const fixed = new RealDate(2024, 1, 29, 23, 58, 57, 123);
  globalThis.Date = class extends RealDate {
    constructor(...a) {
      super(...(a.length === 0 ? [fixed.getTime()] : a));
    }
    static now() {
      return fixed.getTime();
    }
  };
  try {
    const state = {
      vm: {assign: (path, value) => calls.push(['assign', [...path], value])},
    };
    const refs = Array.from({length: 8}, (_, i) => [100 + i]);
    assert.equal(
      await siglusSystemCommand(state, 14, cmd([92, 14], ...refs)),
      0,
      'get_calendar resolves 0',
    );
    assert.deepEqual(
      calls.filter(([n]) => n === 'assign').map((c) => c[2]),
      [2024, 2, 29, 4, 23, 58, 57, 123],
      'SYSTEMTIME order year,month,day,dayOfWeek,hour,min,sec,ms',
    );
    assert.deepEqual(
      calls.filter(([n]) => n === 'assign').map((c) => c[1]),
      refs,
      'each of the eight arg refs is probed in order',
    );
    calls.length = 0;
    assert.equal(await siglusSystemCommand(state, 14, cmd([92, 14], refs[0], 42, refs[2])), 0);
    assert.deepEqual(
      calls.filter(([n]) => n === 'assign').map((c) => c[1]),
      [refs[0], refs[2]],
      'non-array slots are skipped by the bounded assign leaf',
    );
  } finally {
    globalThis.Date = RealDate;
  }

  const msgCalls = [];
  const raws = [1, 2, 7, 2, 6];
  const sys = {
    game: {title: 'T', files: new Map([['album/test.png', {}]])},
    root: {ownerDocument: {hidden: false, hasFocus: () => true}},
    captureFileKey: (name) => `capture:${name.replaceAll('\\', '/').toLowerCase()}`,
    saveStore: {snapshot: async () => new Map([['capture:album/test.png', new Uint8Array()]])},
    messageBox: {
      messageBox: async (text, title, flags) => {
        msgCalls.push([text, title, flags]);
        return raws.shift();
      },
    },
  };
  assert.equal(await siglusSystemCommand(sys, 0, cmd([92, 0])), 1, 'focused document reads 1');
  sys.root.ownerDocument = {hidden: false, hasFocus: () => false};
  assert.equal(await siglusSystemCommand(sys, 0, cmd([92, 0])), 0, 'unfocused document reads 0');
  assert.equal(
    await siglusSystemCommand(sys, 6, cmd([92, 6], 'Album\\Test.PNG')),
    1,
    'game-folder existence folds case and separators (0x569763)',
  );
  assert.equal(
    await siglusSystemCommand(sys, 12, cmd([92, 12], 'Album/Test.png')),
    1,
    'capture existence goes through captureFileKey + snapshot (0x5697bd)',
  );
  assert.equal(await siglusSystemCommand(sys, 12, cmd([92, 12], 'other.png')), 0);
  assert.equal(
    await siglusSystemCommand({...sys, saveStore: undefined}, 12, cmd([92, 12], 'Album/Test.png')),
    0,
  );
  for (const m of [2, 7, 8, 9, 10, 11, 13])
    assert.equal(await siglusSystemCommand(sys, m, cmd([92, m], 'x')), 0, `debug member ${m}`);
  assert.equal(msgCalls.length, 0, 'release debug members show no dialog');
  assert.equal(await siglusSystemCommand(sys, 1, cmd([92, 1], 'x')), undefined);
  assert.equal(await siglusSystemCommand(sys, 99, cmd([92, 99])), undefined);
  // Msgbox flags 17->0, 18->1, 19->4, 20->3; int text truncates via %d at 0x569886.
  assert.equal(await siglusSystemCommand(sys, 19, cmd([92, 19], 42.9)), 0, 'IDOK -> 0');
  assert.equal(
    await siglusSystemCommand(sys, 19, cmd([92, 19], 'yn')),
    2,
    'IDCANCEL on yesno -> 2',
  );
  assert.equal(
    await siglusSystemCommand(sys, 20, cmd([92, 20], 'ync')),
    1,
    'IDNO on yesnocancel -> 1',
  );
  assert.equal(await siglusSystemCommand(sys, 17, cmd([92, 17], 'ok')), 1, 'raw 2 on MB_OK -> 1');
  assert.equal(await siglusSystemCommand(sys, 18, cmd([92, 18], 'hi')), 0, 'IDOK on okcancel -> 0');
  assert.deepEqual(msgCalls, [
    ['42', 'T', 4],
    ['yn', 'T', 4],
    ['ync', 'T', 3],
    ['ok', 'T', 0],
    ['hi', 'T', 1],
  ]);
  assert.equal(await siglusSystemCommand(sys, 16, cmd([92, 16])), 'ja');
  assert.equal(await siglusSystemCommand(sys, 21, cmd([92, 21])), 0);
  const stamp = await siglusSystemCommand(sys, 15, cmd([92, 15]));
  assert.ok(
    Math.abs(stamp - Math.floor(Date.now() / 1000)) <= 2,
    'FILETIME leaf returns unix seconds',
  );
});

test('movie attenuation MCI scale and timewait int32 wrap (0x5db3f0/0x54ffec)', async () => {
  const mci = {audio: {volume: () => 128 / 255}, moviePlayer: 'mci'};
  const expected = 2000 * Math.log10(Math.trunc((128 * 1000) / 255) / 1000);
  assert.ok(Math.abs(siglusMovieAttenuation(mci) - expected) < 1e-9, 'MCI slot*1000/255 scale');
  const wmp = {audio: {volume: () => 128 / 255}, moviePlayer: 'wmp'};
  assert.ok(Math.abs(siglusMovieAttenuation(wmp) - 2000 * Math.log10(0.5)) < 1e-9);
  assert.equal(
    siglusMovieAttenuation({audio: {volume: () => 9}, moviePlayer: 'mci'}),
    0,
    'slot clamps at 255',
  );

  const calls = [];
  const state = {
    skipping: false,
    delay: async (...a) => {
      calls.push(a);
      return a[1] ? 1 : 0;
    },
  };
  assert.equal(await siglusTimewaitCommand(state, false, cmd([54], 4294967296 + 250)), 0);
  assert.deepEqual(calls, [[250]], 'deadline arg wraps through int32 at 0x550011');
  calls.length = 0;
  assert.equal(await siglusTimewaitCommand(state, true, cmd([55], 4294967296 + 250)), 1);
  assert.deepEqual(calls, [[250, true]], 'timewait_key sets the skippable byte (0x550069)');
});

// --- Plain-object player receiver for the bare global cases -------------------

function makePlayer(overrides = {}) {
  const calls = [];
  const display = {
    messageWindow: 0,
    finishWipe: () => calls.push(['finishWipe']),
    captureThumbnail: () => {
      calls.push(['captureThumbnail']);
      return 'thumb-url';
    },
    saveGans: () => ['gan'],
    saveMovieEffects: () => ['movie'],
    saveRectangleEffects: () => ['rect'],
    sceneCovered: true,
    loadMaskWipe: async (name, softness, reverse) => {
      calls.push(['loadMaskWipe', name, softness, reverse]);
      return {mask: name, softness, reverse};
    },
    setMwndPenOffset: (x, y) => calls.push(['setMwndPenOffset', x, y]),
    resetMwndPenOffset: () => calls.push(['resetMwndPenOffset']),
    setObjectMask: async (slot, name) => calls.push(['setObjectMask', slot, name]),
    setObjectMaskOffset: (slot, axis, value) =>
      calls.push(['setObjectMaskOffset', slot, axis, value]),
    getObjectMaskOffset: (slot, axis) => (axis === 'x' ? 11 : 22),
    setObjectMaskEvent: (slot, axis, ev) => calls.push(['setObjectMaskEvent', slot, axis, ev]),
  };
  const player = Object.assign(Object.create(SiglusPlayer.prototype), {
    stagePath: (p) => [...p],
    display,
    vm: {
      calls: [],
      count: 5,
      callStackCount() {
        return this.count;
      },
      delCallStack(n) {
        this.calls.push(['del', n]);
      },
      setCallStackCount(n) {
        this.calls.push(['set', n]);
      },
      clearCallStack() {
        this.calls.push(['clear']);
      },
    },
    audio: {
      bgmCheckpoint: () => ({name: 'bgmX'}),
      channelLevel: (ch) => `lvl-${ch}`,
      pcmCheckpoint: () => ({pcm: 1}),
    },
    game: {config: new Map(), files: new Map(), title: 'Title', saveKey: 'gs-test'},
    runWipeCommand: async (...a) => calls.push(['runWipe', ...a]),
    proceduralWipe: (type, options) => {
      calls.push(['proceduralWipe', type, options]);
      return {proc: type, options};
    },
    syscomMenuFlags: (menu) => (menu === 'SAVE' ? [true, true] : [true, true, true]),
    captureSave: (...a) => {
      calls.push(['captureSave', ...a]);
      return {thumbnail: 'cap'};
    },
    rememberSelection: (s) => calls.push(['remember', s]),
    selectionSaves: [],
    savePoint: {thumbnail: 'orig', keep: 1},
    stagedSelectionSave: undefined,
    systemCallDepth: 0,
    pendingWipe: undefined,
    wipeKeyWaitMode: -1,
    messageFaces: new Map(),
    pageVoices: [],
    pendingText: true,
    namaeValues: new Map(),
    databases: new Map(),
    cgTable: new Map(),
    cgNameByFlag: new Map(),
    cgFlags: new Map(),
    cgEntryFlags: undefined,
    cgTableLoaded: true,
    cgFlagLimit: 1000,
    cgTableDisabled: false,
    maskEvents: new Map(),
    worldsByPage: new Map(),
    storeCapture: async (name, x, y, options) => {
      calls.push(['storeCapture', name, x, y, options]);
      return new Uint8Array([1]);
    },
    delay: async (...a) => {
      calls.push(['delay', ...a]);
      return 0;
    },
    invalidateMainObjects: () => calls.push(['invalidateMainObjects']),
    objectsDirty: false,
    ...overrides,
  });
  return {player, calls, display};
}
const runGlobal = (player, path, args = [], named = []) =>
  SiglusPlayer.prototype.command.call(player, cmdNamed(path, args, named));

test('global wipe/wait_wipe/wipe_end parameter routing (0x55122a/0x55124b/0x55123b)', async () => {
  const {player, calls} = makePlayer();
  const fullLayers = {startLayer: -2147483648, endLayer: 2147483647};
  assert.equal(await runGlobal(player, [7]), 0);
  assert.deepEqual(calls.at(-1), [
    'runWipe',
    500,
    undefined,
    true,
    0,
    {startOrder: 0, endOrder: 0, ...fullLayers},
    -1,
    0,
  ]);
  assert.equal(await runGlobal(player, [23]), 0);
  assert.equal(calls.at(-1)[5].endOrder, 2147483647, 'wipe_all defaults end_order to INT32_MAX');
  assert.equal(await runGlobal(player, [7], [1, 999, 2]), 0);
  assert.deepEqual(calls.at(-1).slice(1, 5), [0, undefined, true, 2], 'type 1 is instant');
  assert.equal(await runGlobal(player, [7], [60, 300, 1, [-5, 9, 1]]), 0);
  assert.deepEqual(calls.at(-1)[2], {softness: 0, quadrant: 0, reverse: true}, 'type 60 spec');
  assert.equal(await runGlobal(player, [7], [30, 300, 0, [4]]), 0);
  assert.deepEqual(calls.at(-2), ['proceduralWipe', 30, [4]]);
  assert.deepEqual(calls.at(-1)[2], {proc: 30, options: [4]});
  // Named-only ids: 4=start_order 5=end_order 8=wait 9=key_wait_mode 11=start_time.
  assert.equal(await runGlobal(player, [7], [10, 20, 0, 1, 50], [4, 5, 8, 9, 11]), 0);
  assert.deepEqual(calls.at(-1).slice(1), [
    500,
    undefined,
    false,
    0,
    {startOrder: 10, endOrder: 20, ...fullLayers},
    1,
    50,
  ]);
  // mask_wipe_all (50) defaults end_order INT32_MAX and loads the named mask;
  // mask_wipe (51) defaults end_order 0; type 1 / empty name skip the load.
  assert.equal(await runGlobal(player, [50], ['mask1', 30, 700]), 0);
  assert.deepEqual(calls.at(-2), ['loadMaskWipe', 'mask1', 0, false]);
  assert.equal(calls.at(-1)[1], 700);
  assert.equal(calls.at(-1)[5].endOrder, 2147483647);
  const before = calls.length;
  assert.equal(await runGlobal(player, [51], ['mask1', 1, 700]), 0);
  assert.equal(calls.at(-1)[1], 0, 'type 1 mask wipe is instant');
  assert.equal(calls.at(-1)[2], undefined, 'type 1 uses no mask spec');
  assert.equal(calls.at(-1)[5].endOrder, 0, 'mask_wipe defaults end_order 0');
  assert.equal(calls.filter((c) => c[0] === 'loadMaskWipe').length, 1, 'type 1 does not load');
  assert.equal(await runGlobal(player, [51], ['m', 30, 500, 0, [3, 1]]), 0);
  assert.deepEqual(calls.at(-2), ['loadMaskWipe', 'm', 0.875, true], 'softness/reverse options');
  assert.equal(await runGlobal(player, [50], ['', 30]), 0);
  assert.equal(calls.at(-1)[1], 500, 'empty mask name still wipes with default time');
  assert.ok(calls.length > before);
  // wait_wipe (103): named(0) is key_wait_mode, default -1; mode is restored by prev rule.
  const noPending = makePlayer({wipeKeyWaitMode: 7});
  assert.equal(await runGlobal(noPending.player, [103], [1], [0]), 0);
  assert.equal(noPending.player.wipeKeyWaitMode, 7, 'no pending wipe: mode untouched');
  for (const [prev, keyWait, after] of [
    [-1, 1, -1],
    [5, 1, 5],
    [1, 1, -1],
  ]) {
    const p = makePlayer({wipeKeyWaitMode: prev});
    let release;
    p.player.pendingWipe = new Promise((r) => (release = r));
    const waiting = runGlobal(p.player, [103], [keyWait], [0]);
    assert.equal(p.player.wipeKeyWaitMode, keyWait, 'mode applies while waiting');
    release();
    assert.equal(await waiting, 0);
    assert.equal(p.player.pendingWipe, undefined);
    assert.equal(p.player.wipeKeyWaitMode, after, `prev=${prev} keyWait=${keyWait}`);
  }
  // wipe_end (33) finishes the display wipe and awaits the pending run.
  const ending = makePlayer();
  let finished = false;
  ending.player.pendingWipe = (async () => {
    finished = true;
  })();
  assert.equal(await runGlobal(ending.player, [33]), 0);
  assert.deepEqual(ending.calls, [['finishWipe']]);
  assert.equal(finished, true);
  assert.equal(ending.player.pendingWipe, undefined);
});

test('global capture/selpoint/call-stack/bare-151/namae/timewait (0x54fc20 cases)', async () => {
  // capture (80): thumbnail only outside a system call; full rebuild inside one.
  const cap = makePlayer();
  const original = cap.player.savePoint;
  assert.equal(await runGlobal(cap.player, [80]), 0);
  assert.equal(cap.player.savePoint, original, 'plain capture mutates the thumbnail in place');
  assert.equal(cap.player.savePoint.thumbnail, 'thumb-url');
  assert.equal(cap.player.savePoint.keep, 1);
  const sys = makePlayer({systemCallDepth: 1});
  const sysOriginal = sys.player.savePoint;
  assert.equal(await runGlobal(sys.player, [80]), 0);
  assert.notEqual(sys.player.savePoint, sysOriginal, 'system-call capture rebuilds the save point');
  assert.equal(sys.player.savePoint.thumbnail, 'thumb-url');
  assert.deepEqual(sys.player.savePoint.gans, ['gan']);
  assert.equal(sys.player.savePoint.bgm, 'bgmX');
  assert.equal(sys.player.savePoint.bgmLevel, 'lvl-bgm');
  assert.equal(sys.player.savePoint.voiceLevel, 'lvl-voice');
  const none = makePlayer({savePoint: undefined});
  assert.equal(await runGlobal(none.player, [80]), 0);
  assert.equal(await runGlobal(none.player, [81]), 0, 'capture_free resolves 0');
  assert.equal(none.calls.filter((c) => c[0] === 'captureThumbnail').length, 0);

  // selpoint (1) gates on SAVE menu flag [1]; 149 stages a shallow copy, 150 commits.
  const sel = makePlayer();
  assert.equal(await runGlobal(sel.player, [1]), 0);
  assert.deepEqual(sel.calls.at(-1), ['remember', {thumbnail: 'cap'}]);
  sel.player.syscomMenuFlags = () => [true, false];
  const selCalls = sel.calls.length;
  assert.equal(await runGlobal(sel.player, [1]), 0);
  assert.equal(sel.calls.length, selCalls, 'SAVE[1] off: no capture');
  sel.player.savePoint = {thumbnail: 'a', x: 1};
  assert.equal(await runGlobal(sel.player, [149]), 0);
  assert.deepEqual(sel.player.stagedSelectionSave, {thumbnail: 'a', x: 1});
  assert.notEqual(sel.player.stagedSelectionSave, sel.player.savePoint, 'staged copy is a copy');
  sel.player.savePoint.thumbnail = 'b';
  assert.equal(sel.player.stagedSelectionSave.thumbnail, 'a', 'later thumbnail edits do not leak');
  assert.equal(await runGlobal(sel.player, [110]), 0, 'empty selection history reads 0');
  assert.equal(await runGlobal(sel.player, [150]), 0);
  assert.deepEqual(sel.calls.at(-1), ['remember', {thumbnail: 'a', x: 1}]);
  assert.equal(sel.player.stagedSelectionSave, undefined, 'commit empties the staged slot');
  sel.player.selectionSaves.push({id: 1});
  assert.equal(await runGlobal(sel.player, [110]), 1);
  sel.player.stagedSelectionSave = {id: 2};
  assert.equal(await runGlobal(sel.player, [111]), 0);
  assert.equal(sel.player.selectionSaves.length, 0, 'clear_selpoint empties history');
  assert.equal(sel.player.stagedSelectionSave, undefined);

  // Call-stack cases route to the VM leaves with the native gates (0x551aed..0x551b48).
  const stack = makePlayer();
  assert.equal(await runGlobal(stack.player, [139]), 5);
  assert.equal(await runGlobal(stack.player, [138], [2]), 0);
  assert.equal(await runGlobal(stack.player, [138], [0]), 0);
  assert.equal(await runGlobal(stack.player, [138], [-3]), 0);
  assert.equal(await runGlobal(stack.player, [140], [3]), 0);
  assert.equal(await runGlobal(stack.player, [141]), 0);
  assert.deepEqual(stack.player.vm.calls, [['del', 2], ['set', 3], ['clear']]);
  const noVm = makePlayer({vm: undefined});
  assert.equal(await runGlobal(noVm.player, [139]), 1, 'no VM reads the depth-1 default');

  // Bare 151 (0x551504): 0 args resets, 2 args sets, other counts are no-ops.
  const pen = makePlayer();
  assert.equal(await runGlobal(pen.player, [151]), 0);
  assert.equal(await runGlobal(pen.player, [151], [3, 4]), 0);
  assert.equal(await runGlobal(pen.player, [151], [9]), 0);
  assert.equal(await runGlobal(pen.player, [151], [1, 2, 3]), 0);
  assert.deepEqual(pen.calls, [['resetMwndPenOffset'], ['setMwndPenOffset', 3, 4]]);

  // Namae (108), bare success (60) and timewait (54/55) through the same receiver.
  assert.deepEqual(await runGlobal(pen.player, [108], ['＊ＡＡ']), [107, 26]);
  assert.deepEqual(await runGlobal(pen.player, [108], ['％Ｂ']), [106, 1]);
  assert.deepEqual(await runGlobal(pen.player, [108], ['＊ａ']), [108, 0]);
  assert.equal(await runGlobal(pen.player, [60]), 0);
  assert.equal(await runGlobal(pen.player, [54], [4294967296 + 250]), 0);
  assert.deepEqual(pen.calls.at(-1), ['delay', 250]);
  pen.player.delay = async (...a) => {
    pen.calls.push(['delay', ...a]);
    return 1;
  };
  assert.equal(await runGlobal(pen.player, [55], [250]), 1);

  // capture_to_file (144): named defaults INT32_MAX, negative sizes clamp to 0.
  const capFile = makePlayer();
  const stamp = await runGlobal(capFile.player, [144], [5, 6, 1, -3, 700], [0, 1, 2, 3, 4]);
  assert.ok(
    Math.abs(stamp - Math.floor(Date.now() / 1000)) <= 2,
    'returns the timestamp name stem',
  );
  const stored = capFile.calls.find((c) => c[0] === 'storeCapture');
  assert.match(stored[1], /^\d+\.png$/);
  assert.deepEqual(stored.slice(2), [0, 700, {limit: [5, 6]}]);
  const capDefault = makePlayer();
  await runGlobal(capDefault.player, [144], [], []);
  assert.deepEqual(capDefault.calls.find((c) => c[0] === 'storeCapture').slice(2), [
    0,
    0,
    {limit: [2147483647, 2147483647]},
  ]);
});

// --- Wipe pipeline direct pins --------------------------------------------------

test('wipe-pipeline skip byte, duration gate, procedural key and promotion gates', async () => {
  const noWipe = {options: new Map([['NO_WIPE_ANIME_ONOFF', true]])};
  assert.equal(siglusWipeDuration(noWipe, 500), 0, 'NO_WIPE_ANIME collapses the duration');
  assert.equal(siglusWipeDuration({options: new Map()}, 500), 500);
  assert.equal(
    siglusCanSkipWipe({wipeKeyWaitMode: 0, options: new Map([['SKIP_WIPE_ANIME_ONOFF', true]])}),
    false,
  );

  const cacheState = {proceduralWipeMasks: new Map()};
  const first = siglusProceduralWipe(cacheState, 100, [0, 0]);
  assert.equal(
    siglusProceduralWipe(cacheState, 100, [0.9, 0.2]),
    first,
    'options truncate into the key',
  );
  assert.notEqual(siglusProceduralWipe(cacheState, 100, [1, 0]), first);

  // Modal-front frame actions are skipped by the main-stage promotion.
  const promoted = {
    frameActions: new Map([
      [
        '37.2.-1.7',
        {
          path: [37, 2, -1, 7],
          scene: 'm',
          command: 'x',
          args: [],
          endTime: 1,
          realTime: false,
          started: 0,
          modalFront: true,
        },
      ],
      [
        '37.2.-1.8',
        {
          path: [37, 2, -1, 8],
          scene: 'm',
          command: 'y',
          args: [],
          endTime: 1,
          realTime: false,
          started: 0,
          modalFront: false,
        },
      ],
    ]),
    frameActionCounters: new Map(),
  };
  siglusPromoteWipeFrameActions(promoted, new Set(), false);
  assert.equal(
    promoted.frameActions.has('37.2.-1.7'),
    true,
    'modal-front action stays on the back page',
  );
  assert.equal(promoted.frameActions.has('38.2.-1.8'), true, 'normal action promotes to front');

  // Back button groups: cancel=false clears the cancel flag, decisions drop.
  const groups = {
    display: {syncObjectButtonGroups: () => {}},
    objects: [
      new Map([
        [1, {button: {group: 5}}],
        [2, {button: {group: 6}}],
      ]),
      new Map(),
    ],
    activeGroups: new Set(),
    cancelGroups: new Set([5, 9]),
    backButtonGroups: new Map([
      [5, false],
      [6, true],
    ]),
    decisions: new Map([
      [5, 1],
      [6, 2],
    ]),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
  };
  siglusPromoteWipeButtonGroups(groups);
  assert.equal(groups.cancelGroups.has(5), false, 'cancel=false clears the back cancel flag');
  assert.equal(groups.cancelGroups.has(6), true);
  assert.equal(groups.decisions.size, 0);
  assert.equal(groups.backButtonGroups.size, 0);

  // Own-property wipe override still receives start_time (0x630f54 elapsed copy).
  const seen = [];
  const wipeState = {
    display: {
      finishWipe: () => {},
      show: async (...a) => seen.push(a),
      showSystemObjects: async () => {},
      closeMessage: () => {},
      syncObjectButtonGroups: () => {},
      messageWindow: 0,
    },
    objects: [new Map(), new Map()],
    activeGroups: new Set(),
    cancelGroups: new Set(),
    backButtonGroups: new Map(),
    decisions: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    currentCast: [],
    currentCastCostumes: [],
    wipe: async (...a) => seen.push(['own', ...a]),
  };
  await runSiglusWipeCommand(wipeState, 300, undefined, true, 1, undefined, 0, 40);
  assert.deepEqual(seen, [['own', 300, undefined, 1, undefined, 40]]);
});

// --- World / counter pins ---------------------------------------------------------

test('world fresh/reset defaults retain id and view fields (0x617ad0)', () => {
  const world = freshSiglusWorld();
  assert.equal(world.extra234, 450, 'fresh +0x234 = 450 (0x617eb8)');
  assert.equal(world.extra114, -1000, 'fresh +0x114 = -1000 (0x617be8)');
  assert.equal(world.extra11c, -1000, 'fresh +0x11c = -1000 (0x617bfc)');
  world.values[0] = 42;
  world.id0 = 7;
  world.view240 = 30;
  world.view244 = 40;
  world.view24c = 50;
  world.extra234 = 9;
  world.extra114 = 11;
  world.flags[1] = true;
  world.intEvents.set('w:0', {
    mode: 0,
    from: 0,
    target: 1,
    duration: 1,
    started: 0,
    endAt: 1,
    easing: 0,
  });
  resetSiglusWorld(world);
  assert.deepEqual(world.values, [0, 0, -1000, 0, 0, 0, 0, 1, 0]);
  assert.equal(world.extra234, 450, 'reset restores +0x234 = 450');
  assert.equal(world.extra114, -1000);
  assert.equal(world.extra11c, -1000);
  assert.equal(world.id0, 7, 'reset leaf does not store +0xa0 (id)');
  assert.equal(world.view240, 30, 'reset leaf leaves +0x240 untouched');
  assert.equal(world.view244, 40, 'reset leaf leaves +0x244 untouched');
  assert.equal(world.view24c, 50, 'reset leaf leaves +0x24c untouched');
  assert.deepEqual(world.flags, [false, false, false, false]);
  assert.equal(world.intEvents.size, 0);
});

test('world alloc stores the index at +0xa0 and sub gaps keep native results (0x56e560)', async () => {
  const {player} = makePlayer();
  const wcmd = (tail, ...args) => runGlobal(player, [38, 8, ...tail], args);
  assert.equal(await wcmd([1]), 0, 'alloc pushes the old count');
  assert.equal(await wcmd([1]), 1);
  assert.equal(await wcmd([-1, 1, 14]), 1, 'second world id is its index (0x61867c)');
  assert.equal(await wcmd([-1, 0, 14]), 0);
  assert.equal(await wcmd([-1, 0, 13]), 450, 'fresh sub 13 reads +0x234 = 450');
  assert.equal(await wcmd([-1, 9, 13]), 0, 'missing world reads 0');
  assert.equal(await wcmd([-1, 0, 27], 10, 20, 30, 40, 50), 0);
  assert.equal(await wcmd([-1, 0, 15]), 0, 'sub 15 resets through 0x617ad0');
  const world = player.worldsByPage.get(38)[0];
  assert.equal(world.view240, 30, 'view retained across reset');
  assert.equal(world.extra234, 450);
  assert.equal(world.id0, 0, 'first world keeps id 0 across reset');
  assert.equal(await wcmd([2]), 0, 'free pops');
  assert.equal(await player.worldsByPage.get(38).length, 1);
  assert.equal(await wcmd([1]), 1, 're-alloc reuses index 1');
  assert.equal(await wcmd([-1, 1, 14]), 1);
});

test('counter get leaf arithmetic: duration<=0, loop wrap, clamp and wipe-range endpoints', () => {
  assert.equal(
    evalSiglusCounterValue({from: 3, range: {to: 9, duration: 0, loop: true}}, 50),
    9,
    'duration 0 returns to before any loop handling (0x5c91f5 jg)',
  );
  assert.equal(evalSiglusCounterValue({from: 3, range: {to: 9, duration: -4}}, 50), 9);
  assert.equal(
    evalSiglusCounterValue({from: 0, range: {to: 10, duration: 100, loop: true}}, 150),
    5,
    'loop wraps q % diff (idiv at 0x5c924a)',
  );
  assert.equal(
    evalSiglusCounterValue({from: 10, range: {to: 0, duration: 100, loop: true}}, 150),
    5,
    'negative diff wraps with the dividend sign',
  );
  assert.equal(
    evalSiglusCounterValue({from: 0, range: {to: 10, duration: 100}}, 9999),
    10,
    'non-loop clamps high',
  );
  assert.equal(
    evalSiglusCounterValue({from: 10, range: {to: 0, duration: 100}}, 9999),
    0,
    'non-loop clamps low',
  );
  assert.equal(
    evalSiglusCounterValue({from: 4, range: {to: 4, duration: 100}}, 9999),
    4,
    'from==to early-out',
  );
  assert.equal(
    evalSiglusCounterValue({from: 5}, 7.9),
    12,
    'plain counter adds truncated elapsed (0x5c927d)',
  );
  assert.equal(evalSiglusCounterValue(undefined, 7), 0);

  const range = {startOrder: 5, startLayer: 3, endOrder: 9, endLayer: 4};
  assert.equal(isInSiglusWipeRange(5, 3, range), true, 'start layer inclusive');
  assert.equal(isInSiglusWipeRange(9, 4, range), true, 'end layer inclusive');
  assert.equal(isInSiglusWipeRange(9, 5, range), false);
  assert.equal(isInSiglusWipeRange(7, -999, range), true, 'interior order ignores layer');
  assert.equal(isInSiglusWipeRange(7, 0, undefined), true, 'no range accepts all');

  // One-shot world int-event expiry deletes at endAt when a value was produced
  // (a reanchored endAt can precede the natural duration end).
  const world = freshSiglusWorld();
  const worldEvent = {
    mode: 0,
    from: 0,
    target: 100,
    duration: 1000,
    delay: 0,
    easing: 0,
    started: 0,
    endAt: 400,
  };
  world.intEvents.set('w:0', worldEvent);
  assert.equal(evalSiglusWorldValue(world, 0, 399), 39);
  assert.equal(world.intEvents.has('w:0'), true, 'event survives before endAt');
  assert.equal(evalSiglusWorldValue(world, 0, 400), 40);
  assert.equal(world.intEvents.has('w:0'), false, 'mode-0 event expires at endAt');
});

test('counter set/check_value and frame-action key/end pins (0x560090/0x5c9290)', async (t) => {
  t.mock.method(performance, 'now', () => 1000);
  const counters = new Map();
  assert.equal(executeSiglusCounterCommand(counters, 'c', 12, [0, 10, 100]), 0, 'start_frame_loop');
  assert.equal(executeSiglusCounterCommand(counters, 'c', 0, [15]), 0, 'set beyond the range');
  assert.equal(
    executeSiglusCounterCommand(counters, 'c', 1, []),
    9,
    'loop set clamps elapsed to duration-1 (0x5c92db), get wraps to 9',
  );
  assert.equal(executeSiglusCounterCommand(counters, 'c', 7, [9]), 1, 'check_value is inclusive');
  assert.equal(executeSiglusCounterCommand(counters, 'c', 7, [10]), 0);
  assert.equal(
    executeSiglusCounterCommand(counters, 'c', 99, []),
    undefined,
    'unknown member falls through',
  );

  const faState = {modalFrontObjects: new Set([1])};
  assert.equal(
    siglusFrameActionKey(faState, [79]),
    'modal:79',
    'global frame_action is a modal root',
  );
  assert.equal(siglusFrameActionKey(faState, [53, -1, 2]), 'modal:53.-1.2');
  assert.equal(
    siglusFrameActionKey(faState, [37, 2, -1, 1]),
    '37.2.-1.1',
    'back page is not modal-front',
  );

  // End action pins the counter to 0 (not -1) for a -1 endTime (0x5d0090).
  const endState = {
    frameActions: new Map([
      [
        '79',
        {
          path: [79],
          scene: 'main',
          command: 'cb',
          args: [],
          endTime: -1,
          realTime: false,
          started: 0,
          modalFront: false,
        },
      ],
    ]),
    frameActionCounters: new Map([['79', {start: 0, from: 99}]]),
    endingFrameActions: new Set(),
    game: {
      pack: {
        commandNames: ['cb'],
        commandScenes: [0],
        sceneNames: ['main'],
        scene: () => ({commandNames: ['cb']}),
      },
    },
    vm: {
      callScene: async () => {
        endState.observed = siglusFrameActionCounter(endState, [79], 1, []);
        endState.observedEnding = siglusIsFrameActionEnding(endState, [79]);
      },
    },
  };
  await runSiglusFrameActionEnd(endState, '79', endState.frameActions.get('79'));
  assert.equal(endState.observed, 0, 'endTime -1 pins the counter to 0, observed by the callback');
  assert.equal(endState.observedEnding, 1, 'is_end_action byte is set during the callback');
  assert.equal(
    endState.frameActionCounters.has('79'),
    false,
    'counter cleared after the end callback',
  );

  // Tick expiry is inclusive: counter value == endTime expires before the normal pass.
  const tickState = {
    frameActions: new Map([
      [
        '79',
        {
          path: [79],
          scene: 'main',
          command: 'cb',
          args: [],
          endTime: 100,
          realTime: false,
          started: 0,
          modalFront: false,
        },
      ],
    ]),
    frameActionCounters: new Map([['79', {start: 900, from: 0}]]),
    endingFrameActions: new Set(),
    tickCalls: [],
    game: {
      pack: {
        commandNames: ['cb'],
        commandScenes: [0],
        sceneNames: ['main'],
        scene: () => ({commandNames: ['cb']}),
      },
    },
    vm: {
      callScene: async () => {
        tickState.tickCalls.push('cb');
      },
    },
  };
  await tickSiglusFrameActions(tickState);
  assert.deepEqual(
    tickState.tickCalls,
    ['cb'],
    'exactly the end callback runs at value == endTime',
  );
  assert.equal(tickState.frameActions.has('79'), false, 'expired action is removed by the tick');
});

// --- Cgtable / database / namae / mask runtime pins -----------------------------

function syntheticDbsBytes() {
  const str0 = Buffer.from('Alpha\0', 'utf16le');
  const rowIdsOff = 28;
  const colHdrOff = rowIdsOff + 4;
  const dataOff = colHdrOff + 16;
  const strOff = dataOff + 8;
  const rawBodyLen = strOff + str0.length;
  const bodyLen = Math.ceil(rawBodyLen / 4) * 4;
  const body = new Uint8Array(bodyLen);
  const bv = new DataView(body.buffer);
  bv.setUint32(4, 1, true);
  bv.setUint32(8, 2, true);
  bv.setUint32(12, rowIdsOff, true);
  bv.setUint32(16, colHdrOff, true);
  bv.setUint32(20, dataOff, true);
  bv.setUint32(24, strOff, true);
  bv.setInt32(rowIdsOff, 10, true);
  bv.setInt32(colHdrOff, 1, true);
  bv.setUint32(colHdrOff + 4, 'V'.charCodeAt(0), true);
  bv.setInt32(colHdrOff + 8, 2, true);
  bv.setUint32(colHdrOff + 12, 'S'.charCodeAt(0), true);
  bv.setInt32(dataOff, 111, true);
  bv.setUint32(dataOff + 4, 0, true);
  body.set(str0, strOff);
  for (let i = 0; i < bodyLen / 4; i++) {
    const r = Math.floor(i / 16);
    const c = i % 16;
    const key = dbsMask[(r % 5) * 5 + (c % 5)] >= 0x80 ? 0x7190c70e : 0x499bf135;
    bv.setUint32(i * 4, (bv.getUint32(i * 4, true) ^ key) >>> 0, true);
  }
  const lzBody = [];
  for (let p = 0; p < body.length; p += 8) {
    lzBody.push(0xff);
    for (let j = 0; j < 8 && p + j < body.length; j++) lzBody.push(body[p + j]);
  }
  const outer = new Uint8Array(8 + lzBody.length);
  const ov = new DataView(outer.buffer);
  ov.setUint32(0, outer.length, true);
  ov.setUint32(4, body.length, true);
  outer.set(lzBody, 8);
  for (let i = 0; i + 4 <= outer.length; i += 4)
    ov.setUint32(i, (ov.getUint32(i, true) ^ 0x89f4622d) >>> 0, true);
  const fileBuf = new Uint8Array(4 + outer.length);
  new DataView(fileBuf.buffer).setUint32(0, 1, true);
  fileBuf.set(outer, 4);
  return fileBuf;
}

function stubLocalStorage() {
  const saved = new Map();
  const prev = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => saved.get(k) ?? null,
    setItem: (k, v) => saved.set(k, String(v)),
    removeItem: (k) => saved.delete(k),
  };
  return {
    saved,
    restore: () => {
      if (prev === undefined) delete globalThis.localStorage;
      else globalThis.localStorage = prev;
    },
  };
}

test('cgtable counts, namae keys, cg-seen paren segments and database load precedence', async () => {
  assert.equal(
    siglusCgFlagCount(new Map([['CGTABLE_FLAG_CNT', '10000']])),
    10000,
    'validator max is inclusive',
  );
  assert.equal(siglusCgFlagCount(new Map([['CGTABLE_FLAG_CNT', '10001']])), 1000);
  assert.equal(
    siglusMaskCnt(new Map([['MASK.CNT', '9999']])),
    16,
    'MASK.CNT invalid retains preset 16',
  );
  assert.equal(
    siglusDatabaseCnt(new Map([['DATABASE.CNT', '9999']])),
    0,
    'DATABASE.CNT invalid retains preset 0',
  );
  assert.equal(siglusNamaeKey(107, 701), 1701);
  assert.equal(siglusNamaeKey(106, 701), 701);
  assert.equal(siglusNamaeKey(108, 5), 5, 'non-107 roots use the low strlist range');

  const storage = stubLocalStorage();
  try {
    const state = {
      game: {saveKey: 'gs-cgseen', config: new Map(), files: new Map()},
      cgTable: new Map([
        ['(ev_paren', 42],
        ['ev_ok', 7],
      ]),
      cgNameByFlag: new Map(),
      cgFlags: new Map(),
      cgTableDisabled: false,
      namaeValues: new Map(),
      databases: new Map(),
      cgTableLoaded: true,
    };
    recordSiglusCgSeen(state, 'EV_OK|(EV_PAREN');
    assert.equal(state.cgFlags.get(7), 1, 'plain segment is recorded');
    assert.equal(state.cgFlags.has(42), false, 'parenthesized segment is skipped (0x63779d scan)');
    recordSiglusCgSeen(state, 'ev_ok');
    assert.equal(storage.saved.size, 1, 'unchanged flag does not re-persist');
  } finally {
    storage.restore();
  }

  // DATABASE.<nnn> resolution prefers dat/<name>.dbs over dat/<name> (0x5500d0 order).
  const bytes = syntheticDbsBytes();
  let dbsReads = 0;
  let plainReads = 0;
  const dbState = {
    game: {
      saveKey: 'gs-db',
      config: new Map([['DATABASE.000', '"testdb"']]),
      files: new Map([
        ['dat/testdb.dbs', {size: bytes.length, read: async () => (dbsReads++, bytes)}],
        ['dat/testdb', {size: bytes.length, read: async () => (plainReads++, bytes)}],
      ]),
    },
    databases: new Map(),
    cgTable: new Map(),
    cgNameByFlag: new Map(),
    cgFlags: new Map(),
    cgTableLoaded: false,
    cgTableDisabled: false,
    namaeValues: new Map(),
  };
  const db = await loadSiglusDatabase(dbState, 0);
  assert.equal(dbsReads, 1, 'the .dbs candidate is read');
  assert.equal(plainReads, 0, 'the bare candidate is not consulted first');
  assert.equal(db.getNum(10, 1), 111);
});

test('database root 105 members and bounds through the player receiver (0x55fb30)', async () => {
  const bytes = syntheticDbsBytes();
  let reads = 0;
  const {player} = makePlayer({
    databases: new Map(),
    game: {
      config: new Map([
        ['DATABASE.CNT', '2'],
        ['DATABASE.000', '"testdb"'],
      ]),
      files: new Map([
        ['dat/testdb.dbs', {size: bytes.length, read: async () => (reads++, bytes)}],
      ]),
      title: 'T',
      saveKey: 'gs-db-player',
    },
  });
  assert.equal(await runGlobal(player, [105, 1]), 2, 'database.cnt reads the slot vector size');
  assert.equal(await runGlobal(player, [105, -1, 0, 0], [10, 1]), 111, 'get_num');
  assert.equal(await runGlobal(player, [105, -1, 0, 1], [10, 2]), 'Alpha', 'get_str');
  assert.equal(await runGlobal(player, [105, -1, 0, 3], [10]), 1, 'check_item_no hit');
  assert.equal(await runGlobal(player, [105, -1, 0, 3], [11]), 0, 'check_item_no miss');
  assert.equal(await runGlobal(player, [105, -1, 0, 4], [1]), 1, 'check_column_no V -> 1');
  assert.equal(await runGlobal(player, [105, -1, 0, 4], [2]), 2, 'check_column_no S -> 2');
  assert.equal(await runGlobal(player, [105, -1, 0, 4], [9]), 0);
  assert.equal(await runGlobal(player, [105, -1, 0, 5], [1, 111]), 10, 'find_num');
  assert.equal(await runGlobal(player, [105, -1, 0, 5], [1, 112]), -1);
  assert.equal(
    await runGlobal(player, [105, -1, 0, 6], [2, 'alpha']),
    10,
    'find_str folds ASCII case',
  );
  assert.equal(
    await runGlobal(player, [105, -1, 0, 7], [2, 'alpha']),
    -1,
    'find_str_real is exact',
  );
  assert.equal(await runGlobal(player, [105, -1, 0, 7], [2, 'Alpha']), 10);
  assert.equal(
    await runGlobal(player, [105, -1, 0, 2], [10, 1]),
    0,
    'member 2 is the untouched default',
  );
  assert.equal(reads, 1, 'the parsed database is cached after the first load');
  assert.equal(await runGlobal(player, [105, -1, 2, 0], [10, 1]), 0, 'slot == CNT is out of range');
  assert.equal(await runGlobal(player, [105, -1, 2, 1], [10, 2]), '', 'OOB get_str reads empty');
  assert.equal(await runGlobal(player, [105, -1, -1, 0], [10, 1]), 0, 'negative slot reads 0');
  assert.equal(await runGlobal(player, [105, -1, 1, 0], [10, 1]), 0, 'unloaded slot reads 0');
  assert.equal(await runGlobal(player, [105, -1, 1, 1], [10, 2]), '');
  const noCnt = makePlayer();
  assert.equal(await runGlobal(noCnt.player, [105, 1]), 0, 'DATABASE.CNT preset is 0');
});

test('cgtable root 78 members through the player receiver (0x55f780)', async () => {
  const storage = stubLocalStorage();
  try {
    const {player} = makePlayer({
      game: {
        config: new Map([['CGTABLE_FLAG_CNT', '1000']]),
        files: new Map(),
        title: 'T',
        saveKey: 'gs-cg',
      },
      cgTable: new Map([
        ['cg_a', 10],
        ['cg_oob', 5000],
        ['cg_neg', -3],
      ]),
      cgNameByFlag: new Map([[10, 'CG_A']]),
      cgFlags: new Map([
        [10, 1],
        [20, 7],
      ]),
      cgEntryFlags: [10, 20, 20, 5000],
    });
    const cg = (member, ...args) => runGlobal(player, [78, member], args);
    assert.equal(await cg(1, 'CG_A'), 10, 'get_flag_no_by_name');
    assert.equal(await cg(1, 'missing'), -1);
    assert.equal(await cg(1, 'CG_OOB'), 5000, 'out-of-range flagNo still resolves by name');
    assert.equal(await cg(2, 'CG_A'), 1, 'check_flag_by_name reads the stored dword');
    assert.equal(await cg(2, 'missing'), -1);
    assert.equal(await cg(2, 'CG_OOB'), 0, 'bound leaf rejects OOB flagNo');
    assert.equal(await cg(2, 'CG_NEG'), 0, 'bound leaf rejects negative flagNo');
    assert.equal(await cg(3, 'CG_A', 42), 0);
    assert.equal(player.cgFlags.get(10), 42, 'set_flag_value_by_name stores raw');
    assert.equal(await cg(3, 'CG_OOB', 1), 0);
    assert.equal(player.cgFlags.has(5000), false, 'OOB set is skipped');
    assert.equal(await cg(4), 4, 'row count includes duplicate and OOB rows');
    player.cgFlags.set(10, 1);
    player.cgFlags.set(20, 1);
    assert.equal(await cg(5), 3, 'viewed count visits duplicate rows (10,20,20)');
    assert.equal(await cg(6), 75, 'percentage truncates imul(viewed,100)/rows');
    player.cgEntryFlags = Array.from({length: 200}, (_, i) => (i === 0 ? 10 : 999));
    player.cgFlags.clear();
    player.cgFlags.set(10, 1);
    assert.equal(await cg(6), 1, 'nonzero viewed percentage floors at 1');
    player.cgFlags.clear();
    assert.equal(await cg(5), 0);
    assert.equal(await cg(6), 0, 'zero viewed stays 0');
    assert.equal(await cg(7), 0);
    assert.equal(player.cgTableDisabled, true, 'set_disable (+0x496)');
    assert.equal(await cg(8), 0);
    assert.equal(player.cgTableDisabled, false, 'set_enable (+0x496)');
    player.cgEntryFlags = [10, 20, 20, 5000];
    assert.equal(await cg(9, 9), 0);
    assert.equal(player.cgFlags.get(10), 9);
    assert.equal(player.cgFlags.get(20), 9);
    assert.equal(player.cgFlags.has(5000), false, 'set_all skips OOB rows');
    assert.equal(await cg(10, 10), 'CG_A', 'get_name_by_flag_no');
    assert.equal(await cg(10, 999), '');
    assert.equal(await runGlobal(player, [78, 0, 9]), 1000, 'embedded intlist get_size');
    assert.equal(await runGlobal(player, [78, 0, 10]), 0, 'embedded intlist clear');
    assert.equal(player.cgFlags.size, 0);
  } finally {
    storage.restore();
  }
});

test('mask root 135 count/set/clear and x_eve/y_eve through the player receiver (0x560a20)', async () => {
  const {player, calls} = makePlayer({
    game: {config: new Map([['MASK.CNT', '3']]), files: new Map(), title: 'T', saveKey: 'gs-mask'},
  });
  assert.equal(await runGlobal(player, [135, 1]), 3, 'mask.cnt');
  assert.equal(await runGlobal(player, [135, -1, 3, 0], ['m']), 0, 'slot == MASK.CNT is OOB');
  assert.equal(calls.filter((c) => c[0] === 'setObjectMask').length, 0);
  assert.equal(await runGlobal(player, [135, -1, 1, 0], ['MASK_A']), 0);
  assert.deepEqual(calls.at(-2), ['setObjectMask', 1, 'MASK_A']);
  assert.deepEqual(calls.at(-1), ['invalidateMainObjects']);
  player.maskEvents.set('1.x', {mode: 0});
  player.maskEvents.set('1.y', {mode: 1});
  assert.equal(await runGlobal(player, [135, -1, 1, 1]), 0);
  assert.deepEqual(calls.at(-2), ['setObjectMask', 1, undefined], 'member 1 clears the slot');
  assert.equal(player.maskEvents.size, 0, 'clear drops both axis events');

  const eve = (axisMember, op, ...args) => runGlobal(player, [135, -1, 2, axisMember, op], args);
  assert.equal(await eve(2, 0, 100, 1000, 5, 2, 40), 0, 'x_eve one-shot set (op 0)');
  const oneShot = player.maskEvents.get('2.x');
  assert.deepEqual(
    {
      mode: oneShot.mode,
      from: oneShot.from,
      target: oneShot.target,
      duration: oneShot.duration,
      delay: oneShot.delay,
      easing: oneShot.easing,
    },
    {mode: 0, from: 40, target: 100, duration: 1000, delay: 5, easing: 2},
  );
  assert.deepEqual(calls.at(-3), ['setObjectMaskOffset', 2, 'x', 100]);
  assert.equal(calls.at(-2)[0], 'setObjectMaskEvent');
  assert.equal(calls.at(-2)[3], oneShot, 'the same event object reaches the display');
  assert.deepEqual(calls.at(-1), ['invalidateMainObjects']);
  assert.equal(await eve(2, 5), 1, 'check reports the running one-shot');
  assert.equal(await eve(2, 1, 0, 10, 100, 5, 0), 0, 'loop set (op 1)');
  assert.equal(player.maskEvents.get('2.x').mode, 1);
  assert.equal(player.maskEvents.get('2.x').endAt, Infinity);
  assert.equal(await eve(3, 9, 0, 10, 0, 0), 0, 'zero-duration turn installs no event');
  assert.equal(player.maskEvents.has('2.y'), false);
  assert.equal(await eve(2, 3), 0, 'stop (op 3)');
  assert.equal(player.maskEvents.has('2.x'), false, 'stop restores the base offset state');
  player.maskEvents.set('2.x', {...oneShot, endAt: performance.now() - 1});
  assert.equal(await eve(2, 5), 0, 'expired one-shot checks inactive');
  assert.equal(player.maskEvents.has('2.x'), false, 'expired check clears the event');
  assert.equal(await eve(2, 0, 5, 0, 0, 0), 0, 'zero-duration one-shot installs nothing');
  assert.equal(player.maskEvents.has('2.x'), false);
  assert.equal(player.display.getObjectMaskOffset(2, 'x'), 11);
});
