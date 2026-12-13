import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {
  SIGLUS_CANCEL_KEYS,
  SIGLUS_CONFIRM_KEYS,
  SIGLUS_DIRECTION_KEYS,
  clearSiglusKeyBank,
  clearSiglusMouseKeys,
  consumeSiglusKeyHold,
  consumeSiglusMouseHold,
  createSiglusMouseKeyState,
  evalSiglusConfirmCancelInput,
  evalSiglusDirectionInput,
  readSiglusMouseButtonState,
  readSiglusVirtualKeyState,
  recordSiglusKeyEvent,
  resolveSiglusJoypadControlMode,
  sampleSiglusKeyBank,
  sampleSiglusMouseKeys,
} from '../dist/engines/siglus/input-state.js';
import {measureSiglusFlick} from '../dist/engines/siglus/flick.js';
import {
  SiglusJoypad,
  consumeSiglusHold,
  peekSiglusHold,
  updateSiglusHold,
} from '../dist/engines/siglus/joypad.js';
import {
  effectiveMouseCursor,
  joypadDirectionConsume,
  joypadDirectionState,
  joypadModeActive,
  mouseCursorHidden,
} from '../dist/engines/siglus/cursor-shortcuts.js';
import {
  EXCALL_GROUP_OFFSET,
  decideSiglusButtonGroup,
  executeSiglusButtonGroupCommand,
  releaseExcallButtonGroups,
  resetSiglusButtonGroups,
} from '../dist/engines/siglus/button-groups.js';

// PE-pinned contracts for EXCALL (root 65), mouse/key/joypad input and the
// mouse-cursor updater on Anemoi SiglusEngine.exe 1.1.141.3 (SHA-256 checked
// before any PE read; the binary is never executed). Native dispatchers:
// - EXCALL root dispatcher 0x54cf80: compare chain on member (4=alloc leaf
//   0x5cb5f0, 5=free leaf 0x5cb710, 12=system-call byte [mgr+0xcc],
//   8=allocated byte +0x868, 7=flags 0x55d3d0, 6=counters 0x55ff80,
//   9->0x560590, 10->0x560440, 0->0x566490, 2/1/3->stage dispatcher
//   0x566580 at receiver +0/+0x8fc/+0x11f8, 13->jump table 0x54d42c for
//   script ops 87..100). The [65,-1,0|1,...] forms recurse with the front
//   (ecx=0/default) or EXCALL ([0xae1a54]) receiver.
// - Stage dispatcher 0x566580: compare chain 2->0x559200 (object, +0xa0),
//   3->0x553d50 (mwnd, +0x394), 6->objbtngroup (+0x25c; -1 lookup 0x566dc0
//   then dispatcher 0x5668e0; 1=alloc leaves 0x566ce0+0x566c10, 2=free leaf
//   0x566ce0), 5->0x5556e0 (btnselitem, +0x4cc), 8->world (+0x6d4; lookup
//   0x56edc0, body 0x56e560, count leaves 0x56ecf0), 4->0x54e140 (effect,
//   +0x78c), 7->0x54e8e0 (quake, +0x844), 0->0x55cda0, 1->0x566f90.
// - Mouse dispatcher 0x552e20 (op4 clear -> 0x6c0a10 at 0x552e5d, op8 next
//   -> 0x6c0b60), key dispatcher 0x552ff0 (vk unsigned >0xff rejected),
//   unified indexed receiver 0x553230 (codes 1/2/4 = mouse entries at
//   mgr+0x10/+0x70/+0xd0, vk entries at +0x138+vk*0x60, joypad codes
//   >=0x200 below that base; ops 1/4/5/6/7 peek +0x04/+0x08/+0x0c==2/+0x00,
//   op16 -> hold peek 0x6c0910, op0 flick angle double +0x38, op10 +0x30,
//   op14/15 cvttsd2si at +0x40/+0x48) and aggregate codes 0x400..0x405 ->
//   0x645a20 -> matcher 0x645280 (second pass consumes via leaves
//   0x6c0940/0x6c0960/0x6c0980/0x6c09b0; key-disable mask byte
//   [script+0x38e+vk] at 0x645368/0x645521).
// - Per-entry leaves (stride 0x60): down 0x6c0710, up 0x6c0770, mouse next
//   0x6c0670, keylist next 0x6c0c00, hold peek 0x6c0910, hold consume
//   0x6c09b0, edge consumers 0x6c0940/0x6c0960/0x6c0980. Key-down message
//   handler 0x6c0cd0 suppresses autorepeat via lParam bit 0x40000000.
// - Joypad resolvers 0x62f450 (dpad) / 0x62f4b0 (stick): EXCALL/history
//   select MSGBK fields +0x79b4/+0x79b8 when != -1, else normal
//   +0x79a8/+0x79ac; both rewrite a resolved 0 to 1 (cmovel). Mode gate
//   0x62f510 ends in the device dword == 3 test at 0x62f57c.
// - Cursor updater 0x68cd60 tail: joypad-mode call at 0x68cead, hide gates
//   (+0xcc EXCALL / +0x168 history skip to select at 0x68cf29), script
//   cursor number [script+0x348] bounded by js 0x68cf31 / jle 0x68cf39,
//   null entry je 0x68cf52, IDC_ARROW push 0x7f00 at 0x68cf7a.
// Runtime fixtures below are authored independently of game files.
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
  const u8 = (va) => bytes[offset(va, 1)];
  const operand = (at, expected) => {
    const va = u32(at);
    assert.equal(va, expected, 'operand at 0x' + at.toString(16));
    return va;
  };
  const double = (at, expected) => bytes.readDoubleLE(offset(operand(at, expected), 8));
  const relTarget = (dispAt) => dispAt + 4 + (u32(dispAt) | 0);
  const bodyHash = (va, size) => {
    const start = offset(va, size);
    return createHash('sha256')
      .update(bytes.subarray(start, start + size))
      .digest('hex');
  };
  return {u32, u8, operand, double, relTarget, bodyHash};
}

test('Anemoi EXCALL dispatcher 0x54cf80 member chain and stage offsets', {skip: optional}, () => {
  const {u8, u32, operand, relTarget} = openAnemoi();
  // cmp ecx,imm8 sites (imm8 at instruction+2): 4=alloc, 5=free, 12, 8,
  // 7=flags, 6=counters, 9, 10, 2/1/3=stage, 13=script.
  const cmps = [
    [0x54d02c, 4],
    [0x54d03d, 5],
    [0x54d04e, 12],
    [0x54d06d, 8],
    [0x54d0bd, 7],
    [0x54d0f5, 6],
    [0x54d11d, 9],
    [0x54d145, 10],
    [0x54d197, 2],
    [0x54d1c9, 1],
    [0x54d201, 3],
    [0x54d239, 13],
  ];
  for (const [at, imm] of cmps) assert.equal(u8(at), imm, 'member cmp imm at 0x' + at.toString(16));
  assert.equal(relTarget(0x54d032), 0x5cb5f0, 'member 4 alloc leaf');
  assert.equal(relTarget(0x54d043), 0x5cb710, 'member 5 free leaf');
  // Member 12 reads the EXCALL-active byte at [0xae1a34]+0xcc.
  operand(0x54d052, 0xae1a34);
  assert.equal(u32(0x54d05a), 0xcc);
  // Member 8 reads the allocated byte at receiver+0x868.
  assert.equal(u32(0x54d074), 0x868);
  // Member 7 flags: receiver+0xa0 or [0xae1a50]+0x398, width 0x20, leaf 0x55d3d0.
  assert.equal(u32(0x54d0c6), 0xa0);
  operand(0x54d0ce, 0xae1a50);
  assert.equal(u32(0x54d0d4), 0x398);
  assert.equal(u32(0x54d0de), 0x20);
  assert.equal(relTarget(0x54d0e7), 0x55d3d0);
  // Members 6/9/10/0 receiver fields and leaves, with global fallbacks.
  assert.equal(u32(0x54d0fa), 0x158);
  operand(0x54d104, 0xae1a4c);
  assert.equal(relTarget(0x54d10f), 0x55ff80);
  assert.equal(u32(0x54d122), 0x210);
  operand(0x54d12c, 0xae1a48);
  assert.equal(relTarget(0x54d137), 0x560590);
  assert.equal(u32(0x54d14a), 0x4dc);
  operand(0x54d154, 0xae1a44);
  assert.equal(relTarget(0x54d15f), 0x560440);
  assert.equal(u32(0x54d171), 0x614);
  operand(0x54d17b, 0xae1a40);
  assert.equal(relTarget(0x54d189), 0x566490);
  // Members 2/1/3 select stage receivers at +0/+0x8fc/+0x11f8 of the
  // [receiver+0x6b8] stage group, all entering dispatcher 0x566580.
  assert.equal(u32(0x54d1ee), 0x8fc, 'member 1 (back) stage offset');
  assert.equal(u32(0x54d226), 0x11f8, 'member 3 stage offset');
  assert.equal(relTarget(0x54d1ba + 1), 0x566580, 'member 2 (front) stage leaf');
});

test(
  'Anemoi EXCALL member 13 jump table 0x54d42c (ops 87..100, 96/97 error)',
  {
    skip: optional,
  },
  () => {
    const {u8, u32, operand} = openAnemoi();
    assert.equal(u8(0x54d245), 0xa9, 'sub eax,-0x57 bias imm8 at 0x54d243');
    assert.equal(u8(0x54d249), 0x87, 'unsigned ja rel32 opcode at 0x54d248');
    const table = operand(0x54d251, 0x54d42c);
    const targets = [
      0x54d255, // 87 set_font_name
      0x54d288, // 88 get_font_name
      0x54d272, // 89 init_font_name
      0x54d29e, // 90 set_font_futoku ([mgr+0x74c])
      0x54d2b4, // 91 init_font_futoku (-1)
      0x54d2c8, // 92 get_font_futoku
      0x54d2de, // 93 set_font_shadow ([mgr+0x750])
      0x54d2f4, // 94 init_font_shadow (-1)
      0x54d308, // 95 get_font_shadow
      0x54d35e, // 96 -> error logger, no value pushed
      0x54d35e, // 97 -> error logger, no value pushed
      0x54d31e, // 98 set joypad override ([mgr+0x858])
      0x54d334, // 99 init joypad override (-1)
      0x54d348, // 100 get joypad override
    ];
    targets.forEach((target, i) => operand(table + i * 4, target));
    assert.equal(u32(0x54d2ab), 0x74c, 'futoku field disp at 0x54d2a9');
    assert.equal(u32(0x54d2eb), 0x750, 'shadow field disp at 0x54d2e9');
    assert.equal(u32(0x54d32b), 0x858, 'joypad override field disp at 0x54d329');
    assert.equal(u32(0x54d33f), 0xffffffff, 'joypad init stores -1');
    // Alloc leaf sets the allocated byte; free leaf first ends frame actions.
    assert.equal(u32(0x5cb6eb), 0x868, 'alloc allocated-byte disp at 0x5cb6e9');
    assert.equal(u8(0x5cb6ef), 1, 'alloc stores 1 at +0x868');
    assert.equal(0x5cb73e + 4 + (u32(0x5cb73e) | 0), 0x5cb590, 'free leaf first call');
  },
);

test('Anemoi stage dispatcher 0x566580 compare chain and group leaves', {skip: optional}, () => {
  const {u32, operand, relTarget} = openAnemoi();
  assert.equal(u32(0x5665ce), 0xa0, 'member 2 object receiver offset');
  assert.equal(relTarget(0x5665d7), 0x559200);
  assert.equal(u32(0x5665ee), 0x394, 'member 3 mwnd receiver offset');
  assert.equal(relTarget(0x5665f7), 0x553d50);
  assert.equal(u32(0x566611), 0x25c, 'member 6 objbtngroup list offset');
  assert.equal(relTarget(0x566640), 0x566dc0, 'member 6 -1 group lookup');
  assert.equal(relTarget(0x56665b), 0x5668e0, 'member 6 -1 group dispatcher');
  assert.equal(relTarget(0x56666f), 0x566ce0, 'member 6.1 reset leaf');
  assert.equal(relTarget(0x56667c), 0x566c10, 'member 6.1 alloc tail leaf');
  assert.equal(u32(0x5666e5), 0x4cc, 'member 5 btnselitem receiver offset');
  assert.equal(relTarget(0x5666ee), 0x5556e0);
  assert.equal(u32(0x566708), 0x6d4, 'member 8 world receiver offset');
  assert.equal(relTarget(0x566737), 0x56edc0, 'member 8 -1 world lookup');
  assert.equal(relTarget(0x566751), 0x56e560, 'member 8 world body');
  assert.equal(u32(0x566815), 0x78c, 'member 4 effect receiver offset');
  assert.equal(relTarget(0x56681e), 0x54e140);
  assert.equal(u32(0x566835), 0x844, 'member 7 quake receiver offset');
  assert.equal(relTarget(0x56683c), 0x54e8e0);
  // Objbtngroup dispatcher 0x5668e0: unsigned bound 0x10, table 0x566bc8.
  operand(0x566938, 0x566bc8);
  assert.equal(u32(0x566bc8 + 2 * 4), 0x566a20, 'group op 2 start case');
  assert.equal(u32(0x566bc8 + 10 * 4), 0x566a4b, 'group op 10 start_cancel case');
  assert.equal(u32(0x566bc8 + 15 * 4), 0x566ac4, 'group op 15 get_result case');
  assert.equal(u32(0x566bc8 + 16 * 4), 0x566ad4, 'group op 16 get_result_button_action case');
});

test(
  'Anemoi indexed input receiver 0x553230 codes, ops and flick doubles',
  {skip: optional},
  () => {
    const {u8, u32, operand, double, relTarget} = openAnemoi();
    // Mouse entries: code1 +0x10, code2 +0x70, code4 +0xd0 from the input mgr.
    assert.equal(u8(0x5532ad), 0x10, 'code 1 mouse-left entry add');
    assert.equal(u8(0x5532bd), 0x70, 'code 2 mouse-right entry add');
    assert.equal(u32(0x5532cd), 0xd0, 'code 4 mouse-middle entry add');
    // Keyboard entries below 0x200 at +0x138+vk*0x60; joypad codes at/above
    // 0x200 use the negative joypad-bank base.
    assert.equal(u32(0x5532e0), 0x200, 'joypad code threshold cmp');
    assert.equal(u32(0x5532ee), 0x138, 'keyboard bank base add');
    // Ops peek entry fields: 1->[+4], 4->[+8], 5->[+0xc]==2, 6->[+0]==1,
    // 7->[+0]==0, 10->[+0x30]==1, 16->hold peek leaf.
    assert.equal(u8(0x553302), 4, 'op 1 on_down field disp');
    assert.equal(u8(0x553319), 8, 'op 4 on_up field disp');
    assert.equal(u8(0x553331), 0xc, 'op 5 down_up field disp');
    assert.equal(u8(0x553332), 2, 'op 5 completed phase value');
    assert.equal(relTarget(0x55334b), 0x6c0910, 'op 16 hold peek call');
    assert.equal(u8(0x553392), 0x30, 'op 10 flick-active field disp');
    operand(0x5533ae, 0xa86d10);
    operand(0x5533b6, 0xa86d68);
    operand(0x5533c6, 0xa86d28);
    assert.equal(double(0x5533ae, 0xa86d10), Math.fround(Math.PI), 'op 0 pi operand');
    assert.equal(double(0x5533b6, 0xa86d68), 180, 'op 0 degrees operand');
    assert.equal(double(0x5533c6, 0xa86d28), 10, 'op 0 deci-degree scale');
    assert.equal(u8(0x5533e1), 0x40, 'op 14 pixels-per-second double disp');
    assert.equal(u8(0x5533f5), 0x48, 'op 15 mm-per-second double disp');
    // Aggregate codes 0x400..0x405 enter the matcher at 0x645a20.
    assert.equal(u32(0x55325a), 0x400, 'first aggregate code cmp');
    assert.equal(relTarget(0x553461), 0x645a20, 'aggregate matcher call');
    // Mouse dispatcher 0x552e20: op4 -> clear leaf 0x6c0a10, op8 -> next 0x6c0b60.
    assert.equal(u8(0x552e51), 4, 'mouse op 4 clear cmp');
    assert.equal(relTarget(0x552e5e), 0x6c0a10);
    assert.equal(u8(0x552e69), 8, 'mouse op 8 next cmp');
    assert.equal(relTarget(0x552e76), 0x6c0b60);
    // Key dispatcher 0x552ff0 rejects vk > 0xff unsigned before the receiver.
    assert.equal(u32(0x55302f), 0xff, 'key vk bound imm');
    assert.equal(u8(0x553033), 0x77, 'key vk bound ja opcode');
  },
);

test('Anemoi per-entry input leaves match the lifted bodies', {skip: optional}, () => {
  const {bodyHash, u8, u32, relTarget} = openAnemoi();
  const bodies = [
    [0x6c0710, 0x5b, '2dc9a6338b7a009ceb6ce036c6ed63fc0d6f7227d34add02a15df19e99791da3'],
    [0x6c0940, 0x1a, 'a1007efc5e469e5f6b5d5c539b47685017737ca86e27b5d944ff0f737246420a'],
    [0x6c0960, 0x1a, '62cdda888e213bc54487d528a30cf6f864bbf022ef286c35bd45a19c148c2624'],
    [0x6c0980, 0x21, '668a398cb89c3ba96c73b1e872282e991b59fe5abf6e963c042ecfd450750c19'],
    [0x6c0910, 0x27, 'd0e559f6f0d996d3c5d3fef4119065d977c37ad3391ec95efb11a3961b5dd8c9'],
    [0x6c09b0, 0x54, 'a1f04851c800772338f6d9292be301d035e1cd9f58134bd3f22fcfd414bd8374'],
    [0x6c0670, 0x95, '30afd4de7c0f123ea895a8fcb514a6be61c128ec597e8be87d09c84fe9b66a37'],
    [0x6c0c00, 0xc7, '582af6a0f6f9633039d4c15f66645c4bb5dc292be4998c3e7b101a1edb540393'],
  ];
  for (const [va, size, hash] of bodies) {
    assert.equal(bodyHash(va, size), hash, 'leaf at 0x' + va.toString(16));
  }
  // Down leaf: phase (+0xc) 0->1 store, on_down flag (+4) set only when 0.
  assert.equal(u8(0x6c0725), 0xc, 'down leaf phase cmp disp');
  assert.equal(u8(0x6c0726), 0, 'down leaf phase cmp value');
  assert.equal(u8(0x6c072c), 1, 'down leaf phase set value');
  assert.equal(u8(0x6c071f), 1, 'down leaf on_down set value');
  // Up leaf: phase 1->2, velocity gate operand is the 180 double.
  assert.equal(u8(0x6c079c), 2, 'up leaf phase-completed set value');
  assert.equal(u32(0x6c08f0), 0xa86d68, 'up leaf flick gate operand');
  // Keylist next clears a completed phase (+0x04 relative to esi=entry+8).
  assert.equal(u8(0x6c0c3a), 4, 'keylist next phase disp');
  assert.equal(u8(0x6c0c3b), 2, 'keylist next phase-completed value');
  assert.equal(u32(0x6c0c15), 0x100, 'keylist next sweeps 256 entries');
  // Hold peek thresholds: 500 (0x1f4) unsigned, then 30 (0x1e) setae.
  assert.equal(u32(0x6c091a), 0x1f4, 'hold peek first threshold');
  assert.equal(u8(0x6c092d), 0x1e, 'hold peek repeat threshold');
  // Key-down message handler suppresses autorepeat (lParam bit 0x40000000).
  assert.equal(u32(0x6c0cdb), 0x40000000, 'key repeat bit imm at 0x6c0cd9');
  assert.equal(relTarget(0x6c0cf0), 0x6c0710, 'key-down handler enters down leaf');
});

test(
  'Anemoi aggregate matcher tables, key-disable mask and confirm/cancel arrays',
  {
    skip: optional,
  },
  () => {
    const {u32, operand, relTarget} = openAnemoi();
    // 0x6451d0 mode tables: mode2 consuming [on_down, on_up, down_up, hold],
    // mode1 peeking the same four field tests.
    const consume = [0x6451f1, 0x6451f7, 0x6451fd, 0x645203];
    const peek = [0x645219, 0x645222, 0x64522b, 0x645234];
    consume.forEach((t, i) => operand(0x64525c + i * 4, t));
    peek.forEach((t, i) => operand(0x64526c + i * 4, t));
    assert.equal(relTarget(0x6451f3), 0x6c0940, 'consume on_down tail');
    assert.equal(relTarget(0x6451f9), 0x6c0960, 'consume on_up tail');
    assert.equal(relTarget(0x6451ff), 0x6c0980, 'consume down_up tail');
    assert.equal(relTarget(0x645207), 0x6c09b0, 'consume hold call');
    // 0x645280 second-pass tables per source kind (mouse-left, mouse-right,
    // keyboard, joypad): peek stubs then consume stubs for ops 0..3.
    const secondPass = [
      [0x6455c4, [0x6453ee, 0x6453f7, 0x645400, 0x645409]],
      [0x6455d4, [0x64542d, 0x6454bb, 0x645436, 0x64543f]],
      [0x6455e4, [0x64547c, 0x645485, 0x64548e, 0x645497]],
      [0x6455f4, [0x64542d, 0x6454bb, 0x645436, 0x64543f]],
      [0x645604, [0x6454ed, 0x6454f6, 0x6454ff, 0x645508]],
      [0x645614, [0x64559a, 0x6454bd, 0x645438, 0x645441]],
      [0x645624, [0x645568, 0x645571, 0x64557a, 0x645583]],
      [0x645634, [0x64559a, 0x6454bd, 0x645438, 0x645441]],
    ];
    for (const [table, targets] of secondPass) {
      targets.forEach((t, i) => operand(table + i * 4, t));
    }
    // Key-disable mask byte [script+0x38e+vk] in both matcher passes.
    assert.equal(u32(0x64536b), 0x38e, 'first-pass mask disp at 0x645368');
    assert.equal(u32(0x645524), 0x38e, 'second-pass mask disp at 0x645521');
    // Static confirm/cancel code arrays consumed by 0x645a20 fallbacks:
    // {mouse, VK_RETURN, 'X', joypad 0x204} and {mouse, VK_ESCAPE, 'Z', 0x205}.
    assert.deepEqual(
      [0, 1, 2, 3].map((i) => u32(0xa87540 + i * 4)),
      [1, 13, 88, 0x204],
      'confirm array at 0xa87540',
    );
    assert.deepEqual(
      [0, 1, 2, 3].map((i) => u32(0xa87550 + i * 4)),
      [2, 27, 90, 0x205],
      'cancel array at 0xa87550',
    );
    assert.deepEqual([...SIGLUS_CONFIRM_KEYS], [13, 88]);
    assert.deepEqual([...SIGLUS_CANCEL_KEYS], [27, 90]);
    // Direction aggregates 0x402..0x405 seed VK_UP/DOWN/LEFT/RIGHT then add
    // dpad (0x200+dir) and stick (0x210+dir) under resolvers 0x62f450/0x62f4b0.
    assert.equal(u32(0x645a7e), 0x400);
    assert.equal(u32(0x645ae7), 0x401);
    assert.equal(u32(0x645bb8 + 2), 0x402);
    assert.equal(u32(0x645bca), 38, 'direction 0 seeds VK_UP');
    assert.equal(u32(0x645c61), 40, 'direction 1 seeds VK_DOWN');
    assert.equal(u32(0x645cbe), 37, 'direction 2 seeds VK_LEFT');
    assert.equal(u32(0x645d1f), 39, 'direction 3 seeds VK_RIGHT');
    assert.deepEqual([...SIGLUS_DIRECTION_KEYS], [38, 40, 37, 39]);
    assert.equal(u32(0x645bf2), 0x200, 'dpad code base for direction 0');
    assert.equal(u32(0x645c0c), 0x210, 'stick code base for direction 0');
    assert.equal(relTarget(0x645be3), 0x62f450, 'dpad resolver call');
    assert.equal(relTarget(0x645c00), 0x62f4b0, 'stick resolver call');
    // Check flag: EXCALL byte +0xcc or history byte +0x168 clear the mask.
    assert.equal(u32(0x645a53), 0xcc);
    assert.equal(u32(0x645a65), 0x168);
  },
);

test(
  'Anemoi joypad resolvers 0x62f450/0x62f4b0/0x62f510 fields and cmovel',
  {skip: optional},
  () => {
    const {u8, u32, bodyHash} = openAnemoi();
    assert.equal(
      bodyHash(0x62f450, 0x54),
      '8dc7fdf8c7c96b0801e35ffe2e669b37ec73f187df7a3280835eed29759c82ef',
    );
    assert.equal(
      bodyHash(0x62f4b0, 0x54),
      'a8f862f2deafba404eac543fbb9df78ceb0511cdcb1891c76d9ff3c96eab2d7b',
    );
    assert.equal(
      bodyHash(0x62f510, 0x74),
      '444eebeaeabde7e7b4d26e3a0c02b4223ad3ae13bf89745ca45bd5ad5956b9e3',
    );
    for (const base of [0x62f450, 0x62f4b0]) {
      assert.equal(u32(base + 7), 0xcc, 'EXCALL byte disp');
      assert.equal(u32(base + 21), 0x168, 'history byte disp');
      assert.equal(u8(base + 0x3a), 0x0f, 'cmovel opcode byte 0');
      assert.equal(u8(base + 0x3b), 0x44, 'cmovel opcode byte 1');
      assert.equal(u8(base + 0x3c), 0xc1, 'cmovel operand (eax<-ecx)');
    }
    assert.equal(u32(0x62f474), 0x79b4, 'dpad MSGBK field');
    assert.equal(u32(0x62f47f), 0x79a8, 'dpad normal field');
    assert.equal(u32(0x62f4d4), 0x79b8, 'stick MSGBK field');
    assert.equal(u32(0x62f4df), 0x79ac, 'stick normal field');
    assert.equal(u32(0x62f525), 0x858, 'EXCALL joypad override field in 0x62f510');
    assert.equal(u32(0x62f540), 0x79b0, 'MSGBK allow field in 0x62f510');
    assert.equal(u32(0x62f568), 0x79a4, 'ALLOW_JOYPAD_MODE field in 0x62f510');
    assert.equal(u8(0x62f57e), 3, 'device dword == 3 gate imm');
  },
);

test('Anemoi cursor updater select bounds, hide tail and joypad gate', {skip: optional}, () => {
  const {u8, u32, operand, relTarget} = openAnemoi();
  assert.equal(relTarget(0x68ceae), 0x62f510, 'joypad-mode gate call at 0x68cead');
  assert.equal(u32(0x68ceeb), 0x364, 'script hide-mode field disp');
  assert.equal(u32(0x68cf09), 0x368, 'script hide-time field disp');
  assert.equal(u32(0x68cf14), 0x150, 'config hide-time field disp');
  assert.equal(u32(0x68cf1a), 0x110, 'idle-elapsed field disp');
  assert.equal(u8(0x68cf1e), 0x7d, 'signed jge hides at equality');
  assert.equal(u32(0x68cf22), 0x38c, 'force-hide byte disp');
  assert.equal(u32(0x68cec8), 0xcc, 'EXCALL skip-hide byte disp');
  assert.equal(u32(0x68ced5), 0x168, 'history skip-hide byte disp');
  assert.equal(u32(0x68cede), 0x10c, 'pre-tail hide gate byte disp');
  assert.equal(u32(0x68cf2b), 0x348, 'script cursor number field disp at 0x68cf29');
  assert.equal(u8(0x68cf31), 0x78, 'negative cursor number js opcode');
  assert.equal(u32(0x68cf3b), 0xf1c8, 'cursor CNT field disp');
  assert.equal(u8(0x68cf3f), 0x7e, 'CNT <= no jle opcode');
  assert.equal(u8(0x68cf52), 0x74, 'null entry je opcode');
  operand(0x68cf7b, 0x7f00);
  assert.equal(u32(0x68cf7b), 0x7f00, 'IDC_ARROW resource id push at 0x68cf7a');
});

// ---- Runtime fixtures (authored, independent of game files) ----

function makeKeyBank() {
  return {
    vkDown: new Set(),
    vkPressed: new Set(),
    vkReleased: new Set(),
    vkSampledPressed: new Set(),
    vkSampledReleased: new Set(),
    vkDownUpPhase: new Map(),
    vkSampledDownUp: new Set(),
    vkHolds: new Map(),
    disabledShortcutKeys: new Set(),
  };
}

const keyEvent = (type, keyCode, extra = {}) => ({type, keyCode, target: null, ...extra});
const mouseOps = (key) => [1, 4, 5, 6, 7].map((op) => readSiglusMouseButtonState(key, op));
const keyOps = (bank, vk) => [1, 4, 5, 6, 7].map((op) => readSiglusVirtualKeyState(bank, vk, op));

test('contracts input: mouse edge matrix interleaves left/right buttons independently', () => {
  const keys = [createSiglusMouseKeyState(), createSiglusMouseKeyState()];
  assert.deepEqual(mouseOps(keys[0]), [0, 0, 0, 0, 1], 'idle: only is_up');
  keys[0].pending.push(true);
  sampleSiglusMouseKeys(keys, 100);
  assert.deepEqual(mouseOps(keys[0]), [1, 0, 0, 1, 0], 'left down edge');
  assert.deepEqual(mouseOps(keys[1]), [0, 0, 0, 0, 1], 'right untouched');
  sampleSiglusMouseKeys(keys, 120);
  assert.deepEqual(mouseOps(keys[0]), [0, 0, 0, 1, 0], 'held: edges expire, phase persists');
  keys[1].pending.push(true);
  sampleSiglusMouseKeys(keys, 140);
  assert.deepEqual(mouseOps(keys[1]), [1, 0, 0, 1, 0], 'right down edge while left held');
  assert.deepEqual(mouseOps(keys[0]), [0, 0, 0, 1, 0], 'left still held, no new edge');
  keys[0].pending.push(false);
  sampleSiglusMouseKeys(keys, 160);
  assert.deepEqual(mouseOps(keys[0]), [0, 1, 1, 0, 1], 'left release: on_up + on_down_up');
  assert.deepEqual(mouseOps(keys[1]), [0, 0, 0, 1, 0], 'right unaffected by left release');
  sampleSiglusMouseKeys(keys, 180);
  assert.deepEqual(mouseOps(keys[0]), [0, 0, 0, 0, 1], 'completed click clears next sample');
  keys[1].pending.push(false);
  sampleSiglusMouseKeys(keys, 200);
  assert.deepEqual(mouseOps(keys[1]), [0, 1, 1, 0, 1]);
  // Stray release without a preceding down: on_up fires, on_down_up does not.
  keys[0].pending.push(false);
  sampleSiglusMouseKeys(keys, 220);
  assert.deepEqual(mouseOps(keys[0]), [0, 1, 0, 0, 1], 'stray release has no down_up');
});

test('contracts input: key edge matrix is independent of mouse buttons', () => {
  const bank = makeKeyBank();
  const keys = [createSiglusMouseKeyState()];
  assert.deepEqual(keyOps(bank, 13), [0, 0, 0, 0, 1], 'idle key: only is_up');
  recordSiglusKeyEvent(bank, keyEvent('keydown', 13));
  sampleSiglusKeyBank(bank, 100);
  assert.deepEqual(keyOps(bank, 13), [1, 0, 0, 1, 0], 'key down edge sampled');
  assert.deepEqual(mouseOps(keys[0]), [0, 0, 0, 0, 1], 'mouse untouched by key');
  // Non-destructive reads: repeated peeks inside one sampled frame agree.
  assert.equal(readSiglusVirtualKeyState(bank, 13, 1), 1, 'peek does not consume');
  sampleSiglusKeyBank(bank, 120);
  assert.deepEqual(keyOps(bank, 13), [0, 0, 0, 1, 0], 'held key edges expire at next sample');
  recordSiglusKeyEvent(bank, keyEvent('keydown', 13));
  sampleSiglusKeyBank(bank, 130);
  assert.deepEqual(keyOps(bank, 13), [0, 0, 0, 1, 0], 'second keydown while held does not refire');
  recordSiglusKeyEvent(bank, keyEvent('keyup', 13));
  sampleSiglusKeyBank(bank, 140);
  assert.deepEqual(keyOps(bank, 13), [0, 1, 1, 0, 1], 'key release: on_up + on_down_up');
  sampleSiglusKeyBank(bank, 160);
  assert.deepEqual(keyOps(bank, 13), [0, 0, 0, 0, 1]);
  recordSiglusKeyEvent(bank, keyEvent('keyup', 13));
  sampleSiglusKeyBank(bank, 180);
  assert.deepEqual(keyOps(bank, 13), [0, 1, 0, 0, 1], 'stray keyup: on_up only');
  // Out-of-range codes are ignored entirely (vk 0 and vk >= 256 never enter
  // the bank; the editing-target guard needs a DOM, so it is not faked here).
  recordSiglusKeyEvent(bank, keyEvent('keydown', 0));
  recordSiglusKeyEvent(bank, keyEvent('keydown', 256));
  sampleSiglusKeyBank(bank, 200);
  assert.deepEqual(keyOps(bank, 65), [0, 0, 0, 0, 1], 'vk 65 was never recorded');
  assert.deepEqual(keyOps(bank, 0), [0, 0, 0, 0, 1]);
});

test('contracts input: clear suppresses down_up, re-press after clear restores it (0x6c0710)', () => {
  const keys = [createSiglusMouseKeyState()];
  keys[0].pending.push(true);
  sampleSiglusMouseKeys(keys, 100);
  clearSiglusMouseKeys(keys, false);
  assert.equal(readSiglusMouseButtonState(keys[0], 6), 1, 'script clear keeps physical down');
  assert.equal(readSiglusMouseButtonState(keys[0], 1), 0, 'script clear drops the sampled edge');
  keys[0].pending.push(false);
  sampleSiglusMouseKeys(keys, 120);
  assert.deepEqual(mouseOps(keys[0]), [0, 1, 0, 0, 1], 'release after clear: on_up, no down_up');
  // Re-press while still marked down: the 0x6c0710 cmp [ecx+0xc],0 test
  // sets phase 1 again, so the following release completes a click.
  keys[0].pending.push(true);
  sampleSiglusMouseKeys(keys, 200);
  clearSiglusMouseKeys(keys, false);
  keys[0].pending.push(true, false);
  sampleSiglusMouseKeys(keys, 220);
  sampleSiglusMouseKeys(keys, 240);
  assert.equal(
    readSiglusMouseButtonState(keys[0], 5),
    1,
    're-press after clear re-arms down_up_phase',
  );

  const bank = makeKeyBank();
  recordSiglusKeyEvent(bank, keyEvent('keydown', 88));
  sampleSiglusKeyBank(bank, 100);
  clearSiglusKeyBank(bank, false);
  assert.equal(readSiglusVirtualKeyState(bank, 88, 6), 1, 'keylist.clear keeps down flag');
  recordSiglusKeyEvent(bank, keyEvent('keydown', 88));
  recordSiglusKeyEvent(bank, keyEvent('keyup', 88));
  sampleSiglusKeyBank(bank, 120);
  assert.equal(
    readSiglusVirtualKeyState(bank, 88, 5),
    1,
    'key re-press after clear re-arms down_up_phase',
  );
  sampleSiglusKeyBank(bank, 140);
  assert.deepEqual(keyOps(bank, 88), [0, 0, 0, 0, 1], 'key completed phase clears next sample');
});

test('contracts input: key autorepeat is suppressed like lParam bit 0x40000000 (0x6c0cd0)', () => {
  const bank = makeKeyBank();
  recordSiglusKeyEvent(bank, keyEvent('keydown', 65));
  sampleSiglusKeyBank(bank, 100);
  assert.equal(readSiglusVirtualKeyState(bank, 65, 1), 1);
  recordSiglusKeyEvent(bank, keyEvent('keydown', 65, {repeat: true}));
  sampleSiglusKeyBank(bank, 120);
  assert.deepEqual(keyOps(bank, 65), [0, 0, 0, 1, 0], 'repeat does not refire on_down');
  // After a browser reset dropped the down flag, a repeat keydown from the
  // still-held key must not register as a fresh press.
  clearSiglusKeyBank(bank, true);
  recordSiglusKeyEvent(bank, keyEvent('keydown', 65, {repeat: true}));
  sampleSiglusKeyBank(bank, 140);
  assert.deepEqual(keyOps(bank, 65), [0, 0, 0, 0, 1], 'repeat after reset is ignored');
  recordSiglusKeyEvent(bank, keyEvent('keydown', 65));
  recordSiglusKeyEvent(bank, keyEvent('keyup', 65));
  sampleSiglusKeyBank(bank, 160);
  assert.deepEqual(keyOps(bank, 65), [1, 1, 1, 0, 1], 'genuine press/release still completes');
});

test('contracts input: key ops 0/10/14/15 read the never-written angle double (0x5533a5)', () => {
  const bank = makeKeyBank();
  for (const vk of [13, 65, 255]) {
    assert.equal(readSiglusVirtualKeyState(bank, vk, 0), 1800, `key ${vk} op0 angle 0 -> 1800`);
    assert.equal(readSiglusVirtualKeyState(bank, vk, 10), 0);
    assert.equal(readSiglusVirtualKeyState(bank, vk, 14), 0);
    assert.equal(readSiglusVirtualKeyState(bank, vk, 15), 0);
    assert.equal(readSiglusVirtualKeyState(bank, vk, 99), 0, 'unknown op reads zero');
  }
  recordSiglusKeyEvent(bank, keyEvent('keydown', 13));
  recordSiglusKeyEvent(bank, keyEvent('keyup', 13));
  sampleSiglusKeyBank(bank, 100);
  assert.equal(readSiglusVirtualKeyState(bank, 13, 0), 1800, 'keyup measurement stays zero');
});

test('contracts input: mouse flick ops 0/10/14/15 boundaries and overflow', () => {
  const key = createSiglusMouseKeyState();
  assert.equal(readSiglusMouseButtonState(key, 0), 1800, 'no flick yet: angle 0');
  const release = (measurement) => {
    key.pending.push(true, measurement);
    sampleSiglusMouseKeys([key], 100);
    sampleSiglusMouseKeys([key], 120);
  };
  release(measureSiglusFlick(0, -100, 10)); // straight up
  assert.equal(readSiglusMouseButtonState(key, 10), 1, 'fast release activates flick');
  assert.equal(readSiglusMouseButtonState(key, 0), 0, 'angle pi -> (180-180)*10');
  assert.ok(readSiglusMouseButtonState(key, 14) > 0);
  release({angle: 0, pixelsPerSecond: 199.9, millimetresPerSecond: 180});
  assert.equal(readSiglusMouseButtonState(key, 10), 1, 'exactly 180 mm/s fires (comisd jb gate)');
  assert.equal(readSiglusMouseButtonState(key, 0), 1800);
  assert.equal(readSiglusMouseButtonState(key, 14), 199, 'op14 truncates toward zero');
  assert.equal(readSiglusMouseButtonState(key, 15), 180);
  release({angle: 0, pixelsPerSecond: -199.9, millimetresPerSecond: 179.999});
  assert.equal(readSiglusMouseButtonState(key, 10), 0, 'below gate stays inactive');
  assert.equal(readSiglusMouseButtonState(key, 14), -199, 'negative truncates toward zero');
  release({angle: 0, pixelsPerSecond: 3000000000, millimetresPerSecond: 0});
  assert.equal(
    readSiglusMouseButtonState(key, 14),
    -2147483648,
    'finite value above INT32_MAX is also indefinite',
  );
  release({angle: 0, pixelsPerSecond: Infinity, millimetresPerSecond: NaN});
  assert.equal(readSiglusMouseButtonState(key, 14), -2147483648, 'cvttsd2si overflow indefinite');
  assert.equal(readSiglusMouseButtonState(key, 15), -2147483648, 'NaN velocity indefinite');
  assert.equal(readSiglusMouseButtonState(key, 10), 0, 'NaN fails the comisd gate');
  release({angle: 0, pixelsPerSecond: 2147483647.9, millimetresPerSecond: -Infinity});
  assert.equal(readSiglusMouseButtonState(key, 14), 2147483647, 'INT32_MAX still representable');
  assert.equal(readSiglusMouseButtonState(key, 15), -2147483648);
  assert.equal(readSiglusMouseButtonState(key, 99), undefined, 'unknown mouse op is undefined');
});

test('contracts input: hold peek/consume thresholds for mouse and key (0x6c0910/0x6c09b0)', () => {
  const keys = [createSiglusMouseKeyState()];
  keys[0].pending.push(true);
  sampleSiglusMouseKeys(keys, 1000);
  assert.equal(readSiglusMouseButtonState(keys[0], 16), 0, 'first sample only initializes');
  sampleSiglusMouseKeys(keys, 1499);
  assert.equal(readSiglusMouseButtonState(keys[0], 16), 0, '499ms below first threshold');
  sampleSiglusMouseKeys(keys, 1500);
  assert.equal(readSiglusMouseButtonState(keys[0], 16), 1, '500ms peeks hold');
  assert.equal(readSiglusMouseButtonState(keys[0], 16), 1, 'peek is non-destructive');
  assert.equal(consumeSiglusMouseHold(keys[0]), 1, 'consume fires and clears downFlag');
  assert.equal(consumeSiglusMouseHold(keys[0]), 0, 'second consume blocked by downFlag');
  assert.equal(readSiglusMouseButtonState(keys[0], 16), 0, 'state1 accum 0 after consume');
  sampleSiglusMouseKeys(keys, 1529);
  assert.equal(readSiglusMouseButtonState(keys[0], 16), 1, 'state1 peeks at exactly 30ms accum');
  assert.equal(consumeSiglusMouseHold(keys[0]), 1, 'state1 fires at exactly 30ms accum');
  keys[0].pending.push(false);
  sampleSiglusMouseKeys(keys, 1600);
  assert.equal(readSiglusMouseButtonState(keys[0], 16), 0, 'release resets accum and state');

  const bank = makeKeyBank();
  recordSiglusKeyBank(bank, 1000);
  const entry = bank.vkHolds.get(13);
  assert.equal(peekSiglusHold(entry), 0);
  entry.accum = 500;
  assert.equal(readSiglusVirtualKeyState(bank, 13, 16), 1, 'key peek at exactly 500');
  entry.state = 1;
  entry.accum = 30;
  assert.equal(readSiglusVirtualKeyState(bank, 13, 16), 1, 'key peek at exactly 30 in state 1');
  entry.accum = 29;
  assert.equal(readSiglusVirtualKeyState(bank, 13, 16), 0);
  entry.state = 2;
  entry.accum = 100000;
  assert.equal(readSiglusVirtualKeyState(bank, 13, 16), 0, 'unknown hold state never peeks');
  assert.equal(consumeSiglusKeyHold(bank, 13), 0, 'unknown hold state never consumes');
  entry.state = 0;
  entry.downFlag = 0;
  entry.accum = 600;
  assert.equal(consumeSiglusKeyHold(bank, 13), 0, 'consume gated on downFlag == 1');
  entry.downFlag = 1;
  assert.equal(consumeSiglusKeyHold(bank, 13), 1);
  assert.equal(entry.accum, 100, 'consume subtracts the 500 threshold');
  assert.equal(entry.state, 1, 'consume advances state 0->1');
});

function recordSiglusKeyBank(bank, now) {
  recordSiglusKeyEvent(bank, keyEvent('keydown', 13));
  sampleSiglusKeyBank(bank, now);
}

test('contracts input: aggregate confirm/cancel sources, op7 conjunction and consume order', () => {
  const calls = [];
  const reader = (overrides = {}) => ({
    mouseState: (button, op) => {
      calls.push(['mouse', button, op]);
      return overrides.mouse?.[`${button}:${op}`] ?? 0;
    },
    consumeMouseHold: (button) => {
      calls.push(['consumeMouse', button]);
      return overrides.consumeMouse?.[button] ?? 0;
    },
    virtualKeyState: (vk, op) => {
      calls.push(['key', vk, op]);
      return overrides.key?.[`${vk}:${op}`] ?? 0;
    },
    consumeKeyHold: (vk) => {
      calls.push(['consumeKey', vk]);
      return overrides.consumeKey?.[vk] ?? 0;
    },
    isKeyDisabled: (vk) => overrides.disabled?.has(vk) ?? false,
    joypadState: (code, op) => {
      calls.push(['pad', code, op]);
      return overrides.pad?.[`${code}:${op}`] ?? 0;
    },
    joypadConsumeHold: (code) => {
      calls.push(['consumePad', code]);
      return overrides.consumePad?.[code] ?? 0;
    },
    joypadDirectionState: () => 0,
    joypadDirectionConsume: () => 0,
  });
  // Each source alone can fire confirm on_down; cancel uses mouse 1/pad 5.
  assert.equal(evalSiglusConfirmCancelInput(reader({mouse: {'0:1': 1}}), 0, 1, true), 1);
  assert.equal(evalSiglusConfirmCancelInput(reader({key: {'88:1': 1}}), 0, 1, true), 1);
  assert.equal(evalSiglusConfirmCancelInput(reader({pad: {'4:1': 1}}), 0, 1, true), 1);
  assert.equal(evalSiglusConfirmCancelInput(reader({pad: {'5:1': 1}}), 1, 1, true), 1);
  assert.equal(evalSiglusConfirmCancelInput(reader({mouse: {'1:1': 1}}), 0, 1, true), 0);
  // Disabled keys are filtered only when the mask check is active (story),
  // and bypassed under EXCALL/history (checkKeyDisable=false, 0x645a4c).
  const disabled = reader({key: {'13:1': 1}, disabled: new Set([13])});
  assert.equal(evalSiglusConfirmCancelInput(disabled, 0, 1, true), 0, 'mask blocks VK_RETURN');
  assert.equal(evalSiglusConfirmCancelInput(disabled, 0, 1, false), 1, 'EXCALL bypasses mask');
  // Op 7 conjunction: every source must be up (pad tested via is_down).
  const allUp = reader({
    mouse: {'0:7': 1},
    key: {'13:7': 1, '88:7': 1},
    pad: {'4:6': 0, '4:7': 1},
  });
  assert.equal(evalSiglusConfirmCancelInput(allUp, 0, 7, true), 1, 'all-up conjunction holds');
  assert.equal(
    evalSiglusConfirmCancelInput(
      reader({mouse: {'0:7': 0}, key: {'13:7': 1, '88:7': 1}}),
      0,
      7,
      true,
    ),
    0,
    'mouse held blocks is_up',
  );
  assert.equal(
    evalSiglusConfirmCancelInput(
      reader({mouse: {'0:7': 1}, key: {'13:7': 1, '88:7': 0}}),
      0,
      7,
      true,
    ),
    0,
    'one key held blocks is_up (every, not some)',
  );
  assert.equal(
    evalSiglusConfirmCancelInput(
      reader({mouse: {'0:7': 1}, key: {'13:7': 1, '88:7': 1}, pad: {'4:6': 1}}),
      0,
      7,
      true,
    ),
    0,
    'pad held blocks is_up',
  );
  // Op 16 consumes in list order and stops at the first hit (0x645280 pass 2).
  calls.length = 0;
  assert.equal(evalSiglusConfirmCancelInput(reader({consumeMouse: {0: 1}}), 0, 16, true), 1);
  assert.deepEqual(calls, [['consumeMouse', 0]], 'mouse hold hit skips key/pad consumes');
  calls.length = 0;
  assert.equal(evalSiglusConfirmCancelInput(reader({consumeKey: {88: 1}}), 0, 16, true), 1);
  assert.deepEqual(
    calls,
    [
      ['consumeMouse', 0],
      ['consumeKey', 13],
      ['consumeKey', 88],
    ],
    'key consumes run in confirm-array order',
  );
  assert.equal(
    evalSiglusConfirmCancelInput(reader({consumePad: {4: 1}}), 0, 16, true),
    1,
    'pad hold alone fires',
  );
  assert.equal(evalSiglusConfirmCancelInput(reader(), 0, 16, true), 0);
});

test('contracts input: direction aggregate keys, mask and consume order (0x645bb8)', () => {
  const calls = [];
  const reader = (overrides = {}) => ({
    mouseState: () => 0,
    consumeMouseHold: () => 0,
    virtualKeyState: (vk, op) => {
      calls.push(['key', vk, op]);
      return overrides.key?.[`${vk}:${op}`] ?? 0;
    },
    consumeKeyHold: (vk) => {
      calls.push(['consumeKey', vk]);
      return overrides.consumeKey?.[vk] ?? 0;
    },
    isKeyDisabled: (vk) => overrides.disabled?.has(vk) ?? false,
    joypadState: () => 0,
    joypadConsumeHold: () => 0,
    joypadDirectionState: (dir, op) => {
      calls.push(['padDir', dir, op]);
      return overrides.padDir?.[`${dir}:${op}`] ?? 0;
    },
    joypadDirectionConsume: (dir) => {
      calls.push(['consumePadDir', dir]);
      return overrides.consumePadDir?.[dir] ?? 0;
    },
  });
  const vkByDir = [38, 40, 37, 39];
  for (let dir = 0; dir < 4; dir++) {
    calls.length = 0;
    assert.equal(
      evalSiglusDirectionInput(reader({key: {[`${vkByDir[dir]}:1`]: 1}}), dir, 1, true),
      1,
      `direction ${dir} reads VK ${vkByDir[dir]}`,
    );
    assert.deepEqual(calls[0], ['key', vkByDir[dir], 1]);
  }
  assert.equal(
    evalSiglusDirectionInput(reader({key: {'38:1': 1}, disabled: new Set([38])}), 0, 1, true),
    0,
    'disabled direction key is masked',
  );
  assert.equal(
    evalSiglusDirectionInput(reader({key: {'38:1': 1}, disabled: new Set([38])}), 0, 1, false),
    1,
    'EXCALL bypasses the direction mask',
  );
  calls.length = 0;
  assert.equal(evalSiglusDirectionInput(reader(), 2, 16, true), 0);
  assert.deepEqual(
    calls,
    [
      ['consumeKey', 37],
      ['consumePadDir', 2],
    ],
    'direction hold consumes key before pad',
  );
  calls.length = 0;
  assert.equal(evalSiglusDirectionInput(reader({consumeKey: {37: 1}}), 2, 16, true), 1);
  assert.deepEqual(calls, [['consumeKey', 37]], 'key hold hit skips pad consume');
  assert.equal(
    evalSiglusDirectionInput(reader({padDir: {'3:5': 1}}), 3, 5, true),
    1,
    'pad direction alone fires on_down_up',
  );
});

test('contracts joypad: control-mode resolvers rewrite 0 to 1 and defer in history (0x62f450)', () => {
  const cfg = (entries) => new Map(entries);
  const resolve = (config, key, historyOpen, systemCallActive) =>
    resolveSiglusJoypadControlMode(config, key, historyOpen, systemCallActive);
  assert.equal(resolve(cfg([]), 'DPAD_CONTROL_MODE', false, false), 1, 'missing normal defaults 1');
  assert.equal(
    resolve(cfg([['JOYPAD.DPAD_CONTROL_MODE', '0']]), 'DPAD_CONTROL_MODE', false, false),
    1,
    'explicit 0 rewritten to 1 (cmovel)',
  );
  assert.equal(
    resolve(cfg([['JOYPAD.DPAD_CONTROL_MODE', '2']]), 'DPAD_CONTROL_MODE', false, false),
    2,
    'non-zero modes pass through',
  );
  assert.equal(
    resolve(cfg([['JOYPAD.DPAD_CONTROL_MODE', '-1']]), 'DPAD_CONTROL_MODE', false, false),
    -1,
    'normal -1 is not rewritten',
  );
  const hist = cfg([
    ['JOYPAD.DPAD_CONTROL_MODE', '2'],
    ['JOYPAD.MSGBK_DPAD_CONTROL_MODE', '0'],
  ]);
  assert.equal(resolve(hist, 'DPAD_CONTROL_MODE', true, false), 1, 'history 0 also rewritten');
  assert.equal(
    resolve(hist, 'DPAD_CONTROL_MODE', true, true),
    2,
    'EXCALL bypasses the history override (+0xcc first at 0x62f455)',
  );
  const defer = cfg([
    ['JOYPAD.LEFT_STICK_CONTROL_MODE', '2'],
    ['JOYPAD.MSGBK_LEFT_STICK_CONTROL_MODE', '-1'],
  ]);
  assert.equal(
    resolve(defer, 'LEFT_STICK_CONTROL_MODE', true, false),
    2,
    'history -1 defers to normal mode',
  );
  assert.equal(
    resolve(cfg([]), 'LEFT_STICK_CONTROL_MODE', true, false),
    1,
    'history -1 with missing normal defaults 1',
  );
});

test('contracts joypad: mode gate precedence EXCALL over history over story (0x62f510)', () => {
  const state = (overrides = {}, cfg = []) => ({
    game: {config: new Map(cfg)},
    joypad: {active: true, state: () => 0, consumeHold: () => 0},
    joypadModeOverride: -1,
    excallJoypadModeOverride: -1,
    systemCallActive: false,
    historyOpen: false,
    ...overrides,
  });
  // EXCALL wins over history: override 0 disables even though history allows.
  assert.equal(
    joypadModeActive(
      state({systemCallActive: true, historyOpen: true, excallJoypadModeOverride: 0}, [
        ['JOYPAD.ALLOW_JOYPAD_MODE', '1'],
        ['JOYPAD.MSGBK_ALLOW_JOYPAD_MODE', '1'],
      ]),
    ),
    false,
    'EXCALL override 0 beats history allow',
  );
  // EXCALL unset defers to ALLOW, never to the history field.
  assert.equal(
    joypadModeActive(
      state({systemCallActive: true, historyOpen: true, excallJoypadModeOverride: -1}, [
        ['JOYPAD.ALLOW_JOYPAD_MODE', '0'],
        ['JOYPAD.MSGBK_ALLOW_JOYPAD_MODE', '1'],
      ]),
    ),
    false,
    'EXCALL unset ignores MSGBK_ALLOW',
  );
  assert.equal(
    joypadModeActive(
      state({systemCallActive: true, excallJoypadModeOverride: 2}, [
        ['JOYPAD.ALLOW_JOYPAD_MODE', '1'],
      ]),
    ),
    true,
    'EXCALL override other than 0/1 defers to ALLOW (fallthrough at 0x62f558)',
  );
  assert.equal(
    joypadModeActive(state({historyOpen: true}, [['JOYPAD.MSGBK_ALLOW_JOYPAD_MODE', '-1']])),
    false,
    'history -1 defers to missing ALLOW (0)',
  );
  assert.equal(
    joypadModeActive(state({joypadModeOverride: 2}, [['JOYPAD.ALLOW_JOYPAD_MODE', '1']])),
    true,
    'story override 2 defers to ALLOW',
  );
  assert.equal(
    joypadModeActive(
      state({joypadModeOverride: 1, joypad: {active: false, state: () => 0, consumeHold: () => 0}}),
    ),
    false,
    'device gate (dword == 3 at 0x62f577) still applies',
  );
});

test('contracts joypad: sampler button order, swaps, triggers, sticks and edges', () => {
  const pad = (buttons, axes = [0, 0, 0, 0]) => ({mapping: 'standard', buttons, axes});
  const blank = () => Array.from({length: 17}, () => ({pressed: false, value: 0}));
  const joypad = new SiglusJoypad();
  let buttons = blank();
  joypad.sample(pad(buttons));
  assert.equal(joypad.active, false);
  assert.deepEqual(
    [0, 1, 4, 7, 10].map((c) => joypad.state(c, 7)),
    [1, 1, 1, 1, 1],
    'all codes start is_up',
  );
  // Standard dpad up (12) -> code 0; A (0) -> code 4; Start (9) -> code 12.
  buttons[12] = {pressed: true, value: 1};
  buttons[0] = {pressed: true, value: 1};
  buttons[9] = {pressed: true, value: 1};
  joypad.sample(pad(buttons));
  assert.equal(joypad.active, true);
  for (const code of [0, 4, 12]) {
    assert.deepEqual(
      [
        joypad.state(code, 1),
        joypad.state(code, 4),
        joypad.state(code, 5),
        joypad.state(code, 6),
        joypad.state(code, 7),
      ],
      [1, 0, 0, 1, 0],
      `code ${code} press edge`,
    );
  }
  joypad.sample(pad(buttons));
  assert.equal(joypad.state(4, 1), 0, 'held button does not refire press');
  buttons = blank();
  joypad.sample(pad(buttons));
  assert.deepEqual(
    [joypad.state(4, 1), joypad.state(4, 4), joypad.state(4, 5), joypad.state(4, 6)],
    [0, 1, 1, 0],
    'release: on_up and on_down_up both read the released sample',
  );
  // Swap AB exchanges A/B codes (4/5); swap XY exchanges X/Y codes (6/7).
  // LB/RB (codes 8/9) are unaffected by either swap byte (0x6c1740/0x6c177f).
  joypad.settings = {swapAB: true, swapXY: true};
  buttons = blank();
  buttons[5] = {pressed: true, value: 1}; // standard RB -> code 9 always
  buttons[2] = {pressed: true, value: 1}; // standard X -> code 7 when swapped
  buttons[1] = {pressed: true, value: 1}; // standard B -> code 4 when swapped
  joypad.sample(pad(buttons));
  assert.equal(joypad.state(9, 6), 1, 'RB stays code 9 under swaps');
  assert.equal(joypad.state(7, 6), 1, 'X moves to code 7 under swapXY');
  assert.equal(joypad.state(6, 6), 0);
  assert.equal(joypad.state(4, 6), 1, 'B moves to code 4 under swapAB');
  assert.equal(joypad.state(5, 6), 0);
  joypad.settings = {swapAB: false, swapXY: false};
  // L3/R3 standard buttons 10/11 -> codes 24/25 via their pressed flags.
  buttons = blank();
  buttons[10] = {pressed: true, value: 1};
  buttons[11] = {pressed: false, value: 1}; // RT is index 11? no: standard 11 = R3
  joypad.sample(pad(buttons));
  assert.equal(joypad.state(24, 6), 1, 'L3 pressed -> code 24');
  assert.equal(joypad.state(25, 6), 0, 'R3 value without pressed stays code 25 up');
  // Triggers are value-thresholded at exactly 128/255 (byte cmp -0x80).
  buttons = blank();
  buttons[6] = {pressed: false, value: 128 / 255};
  buttons[7] = {pressed: false, value: 127 / 255};
  joypad.sample(pad(buttons));
  assert.equal(joypad.state(10, 6), 1, 'LT at exactly 128/255 is down');
  assert.equal(joypad.state(11, 6), 0, 'RT below 128/255 is up');
  assert.equal(joypad.triggerValue(0, 0), 128, 'LT raw byte');
  assert.equal(joypad.triggerValue(1, 0), 127, 'RT raw byte');
  assert.equal(joypad.triggerValue(0, 1), undefined, 'trigger op other than 0 is undefined');
  assert.equal(joypad.triggerValue(2, 0), undefined, 'trigger selector other than 0/1');
  // Sticks: left Y<= -0.5 -> 16, Y>=0.5 -> 17, X<=-0.5 -> 18, X>=0.5 -> 19;
  // right stick mirrors at 20..23. Boundaries are inclusive.
  buttons = blank();
  joypad.sample(pad(buttons, [-0.5, 0.5, 0.4999, -0.5]));
  assert.equal(joypad.state(18, 6), 1, 'LX -0.5 -> code 18');
  assert.equal(joypad.state(17, 6), 1, 'LY +0.5 -> code 17');
  assert.equal(joypad.state(16, 6), 0);
  assert.equal(joypad.state(19, 6), 0);
  assert.equal(joypad.state(23, 6), 0, 'RX 0.4999 below threshold');
  assert.equal(joypad.state(20, 6), 1, 'RY -0.5 -> code 20');
  assert.equal(joypad.axisValue(0, 0), Math.round(-0.5 * 32767), 'LX raw value at -0.5');
  assert.equal(joypad.axisValue(0, 2), undefined, 'axis op other than 0/1');
  assert.equal(joypad.axisValue(2, 0), undefined, 'axis selector other than 0/1');
  // Flick-operand ops on joypad codes stay at their zero-entry values.
  assert.equal(joypad.state(4, 0), 1800, 'joypad op0 angle 0 -> 1800');
  assert.equal(joypad.state(4, 10), 0);
  assert.equal(joypad.state(4, 14), 0);
  assert.equal(joypad.state(4, 15), 0);
  assert.equal(joypad.state(4, 99), undefined);
  // Disconnect releases everything and clears the device-active flag.
  joypad.sample(undefined);
  assert.equal(joypad.active, false);
  assert.equal(joypad.state(18, 5), 1, 'disconnect release reads as on_down_up');
  assert.equal(joypad.axisValue(1, 1), 0, 'axes zero without a pad');
});

test('contracts joypad: hold accumulation through the sampler sweep (0x6c0670 family)', () => {
  const realNow = performance.now;
  let now = 1000;
  performance.now = () => now;
  try {
    const joypad = new SiglusJoypad();
    let buttons = Array.from({length: 17}, () => ({pressed: false, value: 0}));
    const pad = {mapping: 'standard', buttons, axes: [0, 0, 0, 0]};
    joypad.sample(pad); // sweep initializes every code timestamp at t=1000
    buttons[0] = {pressed: true, value: 1};
    now = 1400;
    joypad.sample(pad);
    assert.equal(joypad.state(4, 16), 0, '400ms accumulated from sweep init, below 500');
    now = 1500;
    joypad.sample(pad);
    assert.equal(joypad.state(4, 16), 1, '500ms peeks hold');
    assert.equal(joypad.consumeHold(4), 1);
    assert.equal(joypad.consumeHold(4), 0, 'consume clears downFlag until next sample');
    now = 1529;
    joypad.sample(pad);
    assert.equal(joypad.consumeHold(4), 0, 'state1 repeat below 30ms');
    now = 1530;
    joypad.sample(pad);
    assert.equal(joypad.consumeHold(4), 1, 'state1 consumes at exactly 30ms more');
    // A code never pressed still has a swept entry: press it late and the
    // accumulator starts from its sweep timestamp, not from session zero.
    now = 2000;
    joypad.sample(pad);
    buttons = Array.from({length: 17}, () => ({pressed: false, value: 0}));
    buttons[1] = {pressed: true, value: 1}; // B -> code 5
    now = 2400;
    joypad.sample({mapping: 'standard', buttons, axes: [0, 0, 0, 0]});
    assert.equal(joypad.state(5, 16), 0, 'late press accumulates only since its press sample');
    now = 2900;
    joypad.sample({mapping: 'standard', buttons, axes: [0, 0, 0, 0]});
    assert.equal(joypad.state(5, 16), 1, '500ms after the press sample peeks');
  } finally {
    performance.now = realNow;
  }
  // Direct leaf checks: signed delta wrap and the 10ms rotate gate.
  const entry = {accum: 0, state: 0, downFlag: 0, lastRotate: 0};
  updateSiglusHold(entry, true, 100);
  assert.equal(entry.lastRotate, 100, 'first sample initializes rotate timestamp');
  updateSiglusHold(entry, true, 105);
  assert.equal(entry.accum, 5, 'delta accumulates even below the rotate gate');
  assert.equal(entry.lastRotate, 100, 'timestamp does not rotate below 10ms');
  updateSiglusHold(entry, true, 110);
  assert.equal(entry.accum, 15, 'full delta since last rotate is added');
  assert.equal(entry.lastRotate, 110, 'timestamp rotates at exactly 10ms (jl at 0x6c06e1)');
  updateSiglusHold(entry, false, 200);
  assert.deepEqual(entry, {accum: 0, state: 0, downFlag: 0, lastRotate: 200});
  assert.equal(peekSiglusHold(undefined), 0);
  assert.equal(consumeSiglusHold(undefined), 0);
});

test('contracts cursor: effective number bounds never fall back to DEFAULT (0x68cf29)', () => {
  const table = {
    count: 2,
    def: 1,
    entries: new Map([
      [0, 'a.cur'],
      [1, 'b.cur'],
    ]),
  };
  const eff = (no, tbl = table) => effectiveMouseCursor({mouseCursorTable: tbl, mouseCursorNo: no});
  assert.equal(eff(0), 0);
  assert.equal(eff(1), 1);
  assert.equal(eff(2), -1, 'CNT <= no takes the jle to IDC_ARROW');
  assert.equal(eff(-1), -1, 'negative takes the js to IDC_ARROW');
  assert.equal(eff(-2147483648), -1);
  assert.equal(effectiveMouseCursor({mouseCursorNo: 0}), -1, 'no table -> arrow');
  assert.equal(eff(0, {count: 0, def: -1, entries: new Map()}), -1, 'empty table -> arrow');
});

test('contracts cursor: hide precedence EXCALL/history over force and timed (0x68ceba)', () => {
  const base = {
    game: {
      config: new Map([
        ['CONFIG.MOUSE_CURSOR_HIDE_ONOFF', '1'],
        ['CONFIG.MOUSE_CURSOR_HIDE_TIME', '1000'],
      ]),
    },
    scriptMouseCursorHideOnoff: 1,
    scriptMouseCursorHideTime: 100,
    mouseCursorLastMoveAt: 0,
    scriptMouseCursorForceHidden: true,
  };
  assert.equal(
    mouseCursorHidden({...base, systemCallActive: true}, 99999),
    false,
    'EXCALL skips hide',
  );
  assert.equal(mouseCursorHidden({...base, historyOpen: true}, 99999), false, 'history skips hide');
  assert.equal(mouseCursorHidden({...base}, 99999), true, 'story context hides');
  // Script time -1 defers to the syscom/config time, never hides at -1.
  const deferred = {
    ...base,
    scriptMouseCursorHideTime: -1,
    mouseCursorHideTime: 5000,
    scriptMouseCursorForceHidden: false,
  };
  assert.equal(mouseCursorHidden(deferred, 4999), false);
  assert.equal(mouseCursorHidden(deferred, 5000), true, 'deferred time hides at equality (jge)');
  // Mode 0 never timed-hides; only the force byte hides.
  const mode0 = {...base, scriptMouseCursorHideOnoff: 0, scriptMouseCursorForceHidden: false};
  assert.equal(mouseCursorHidden(mode0, 99999), false);
  assert.equal(mouseCursorHidden({...mode0, scriptMouseCursorForceHidden: true}, 0), true);
});

test('contracts cursor: direction state uses dpad/stick codes under the resolvers', () => {
  const mk = (cfg) => ({
    game: {config: new Map(cfg)},
    joypad: {active: true, state: () => 0, consumeHold: () => 0},
    historyOpen: false,
    systemCallActive: false,
  });
  const on = mk([
    ['JOYPAD.DPAD_CONTROL_MODE', '1'],
    ['JOYPAD.LEFT_STICK_CONTROL_MODE', '1'],
  ]);
  on.joypad.state = (code, op) => (code === 18 && op === 1 ? 1 : 0);
  assert.equal(joypadDirectionState(on, 2, 1), 1, 'stick-left code 16+2 fires direction 2');
  on.joypad.state = (code, op) => (code === 2 && op === 1 ? 1 : 0);
  assert.equal(joypadDirectionState(on, 2, 1), 1, 'dpad-left code 2 fires direction 2');
  assert.equal(joypadDirectionState(on, 0, 1), 0, 'other directions stay clear');
  const stickOnly = mk([
    ['JOYPAD.DPAD_CONTROL_MODE', '2'],
    ['JOYPAD.LEFT_STICK_CONTROL_MODE', '1'],
  ]);
  stickOnly.joypad.state = (code, op) => (code === 0 && op === 6 ? 1 : 0);
  assert.equal(joypadDirectionState(stickOnly, 0, 6), 0, 'dpad mode 2 disables code 0 source');
  stickOnly.joypad.state = (code, op) => (code === 16 && op === 6 ? 1 : 0);
  assert.equal(joypadDirectionState(stickOnly, 0, 6), 1, 'stick source still active');
  const consumed = [];
  on.joypad.consumeHold = (code) => {
    consumed.push(code);
    return code === 19 ? 1 : 0;
  };
  assert.equal(joypadDirectionConsume(on, 3), 1, 'stick-right hold consumes');
  assert.deepEqual(consumed, [3, 19], 'dpad then stick codes are probed in order');
});

function makeGroupState() {
  return {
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
  };
}

const groupCmd = (state, group, op, args = [], prefix = undefined, live = () => -1) =>
  executeSiglusButtonGroupCommand(state, group, op, args, prefix, live);

test('contracts groups: front/excall/back receivers stay interleaved-independent', () => {
  const state = makeGroupState();
  const front = '38.6.-1.2';
  const excallBack = '65.1.6.-1.2';
  const excallFront = '65.2.6.-1.2';
  const back = '37.6.-1.2';
  // Start the same index on three receivers; groups are offset for EXCALL.
  assert.equal(groupCmd(state, 2, 2, [], front).value, 0);
  assert.equal(groupCmd(state, EXCALL_GROUP_OFFSET + 2, 2, [], excallFront).value, 0);
  assert.equal(groupCmd(state, EXCALL_GROUP_OFFSET + 2, 2, [], excallBack).value, 0);
  assert.deepEqual(
    [...state.activeGroups].sort((a, b) => a - b),
    [2, 100002],
  );
  // Props are keyed by receiver prefix: order 8 stays per-receiver.
  groupCmd(state, 2, 8, [11], front);
  groupCmd(state, 100002, 8, [22], excallFront);
  groupCmd(state, 100002, 8, [33], excallBack);
  assert.equal(groupCmd(state, 2, 8, [], front).value, 11);
  assert.equal(groupCmd(state, 100002, 8, [], excallFront).value, 22);
  assert.equal(groupCmd(state, 100002, 8, [], excallBack).value, 33);
  // Back-page start only stages a pending group (wipe isolation), and its
  // getters report the un-decided defaults even after the front decides.
  assert.equal(groupCmd(state, 2, 2, [], back).value, 0);
  assert.equal(state.backButtonGroups.has(2), true, 'back start is pending, not active');
  assert.equal(decideSiglusButtonGroup(state, 2, 7, false, -1), true, 'front decides');
  assert.equal(groupCmd(state, 2, 3, [], front).value, 7, 'front decided_no');
  assert.equal(groupCmd(state, 2, 3, [], back).value, -2, 'back decided_no stays -2');
  assert.equal(groupCmd(state, 2, 15, [], back).value, 0, 'back result stays 0');
  assert.equal(groupCmd(state, 100002, 3, [], excallFront).value, -2, 'excall undecided');
  // Cancel decide on the EXCALL group records result -1 and sticky action.
  state.groupHitNos.set(100002, 5);
  assert.equal(decideSiglusButtonGroup(state, 100002, 9, true, -1), true);
  assert.equal(groupCmd(state, 100002, 15, [], excallFront).value, -1, 'cancel result');
  assert.equal(groupCmd(state, 100002, 16, [], excallFront).value, 5, 'cancel action = sticky hit');
  assert.equal(groupCmd(state, 100002, 3, [], excallFront).value, 9, 'cancel still records id');
  assert.equal(state.groupHitNos.has(100002), false, 'decide clears sticky hit');
});

test('contracts groups: start_cancel sound zero, sticky reads, init vs end', () => {
  const state = makeGroupState();
  // Explicit cancel sound 0 is retained (not legacy boolean true).
  groupCmd(state, 3, 10, [0], '38.6.-1.3');
  assert.deepEqual(state.groupCancelSe.get(3), 0, 'cancel sound 0 stored');
  assert.equal(state.cancelGroups.has(3), true);
  groupCmd(state, 3, 10, [-1], '38.6.-1.3');
  assert.equal(state.groupCancelSe.has(3), false, 'negative sound clears the entry');
  groupCmd(state, 3, 10, [], '38.6.-1.3');
  assert.equal(state.cancelGroups.has(3), true, 'no-arg start_cancel still cancels');
  // Back-page pending forms: sound 0 object vs legacy boolean.
  groupCmd(state, 4, 10, [0], '37.6.-1.4');
  assert.deepEqual(state.backButtonGroups.get(4), {cancelSe: 0});
  groupCmd(state, 5, 10, [], '37.6.-1.5');
  assert.equal(state.backButtonGroups.get(5), true, 'legacy pending form without sound arg');
  groupCmd(state, 6, 2, [], '37.6.-1.6');
  assert.equal(state.backButtonGroups.get(6), false, 'plain back start stages false');
  // Sticky hit/pushed: live -1 keeps the old value, live >=0 replaces it.
  let liveHit = 4;
  const readHit = () => groupCmd(state, 3, 6, [], '38.6.-1.3', () => liveHit).value;
  assert.equal(readHit(), 4);
  liveHit = -1;
  assert.equal(readHit(), 4, 'live -1 keeps sticky hit_no');
  let livePushed = -1;
  assert.equal(
    groupCmd(state, 3, 7, [], '38.6.-1.3', () => livePushed).value,
    -1,
    'pushed defaults -1 before any live push',
  );
  livePushed = 8;
  assert.equal(groupCmd(state, 3, 7, [], '38.6.-1.3', () => livePushed).value, 8);
  // End (5) keeps results; init (4) clears results and receiver props.
  decideSiglusButtonGroup(state, 3, 12, false, -1);
  groupCmd(state, 3, 2, [], '38.6.-1.3');
  decideSiglusButtonGroup(state, 3, 13, false, -1);
  groupCmd(state, 3, 5, [], '38.6.-1.3');
  assert.equal(groupCmd(state, 3, 15, [], '38.6.-1.3').value, 1, 'end keeps last result');
  groupCmd(state, 3, 8, [44], '38.6.-1.3');
  groupCmd(state, 3, 2, [], '38.6.-1.3');
  groupCmd(state, 3, 4, [], '38.6.-1.3');
  assert.equal(groupCmd(state, 3, 15, [], '38.6.-1.3').value, 0, 'init clears last result');
  assert.equal(groupCmd(state, 3, 8, [], '38.6.-1.3').value, 0, 'init clears receiver props');
  assert.equal(groupCmd(state, 3, 3, [], '38.6.-1.3').value, -2, 'init clears decision');
});

test('contracts groups: reset and release partitions respect the EXCALL offset', () => {
  const state = makeGroupState();
  groupCmd(state, 99999, 2, [], '38.6.-1.0');
  groupCmd(state, EXCALL_GROUP_OFFSET, 2, [], '65.1.6.-1.0');
  groupCmd(state, 5000, 2, [], '38.6.-1.5000');
  state.decisions.set(99999, 1);
  state.decisions.set(100000, 2);
  state.groupProps.set('38.6.-1.5000.8', 7);
  state.groupProps.set('65.1.6.-1.0.8', 9);
  state.groupProps.set('65.2.6.-1.0.8', 10);
  assert.equal(
    resetSiglusButtonGroups(state, true, () => -1),
    true,
  );
  assert.equal(state.activeGroups.has(100000), false, 'excall reset clears offset group');
  assert.equal(state.activeGroups.has(99999), true, 'excall reset keeps front group 99999');
  assert.equal(state.activeGroups.has(5000), true, 'excall reset keeps front group 5000');
  assert.equal(state.groupProps.has('65.1.6.-1.0.8'), false, 'excall reset clears 65.1 props');
  assert.equal(state.groupProps.has('65.2.6.-1.0.8'), false, 'excall reset clears 65.2 props');
  assert.equal(state.groupProps.has('38.6.-1.5000.8'), true, 'front props survive excall reset');
  assert.equal(
    resetSiglusButtonGroups(state, false, () => -1),
    true,
  );
  assert.equal(state.activeGroups.has(5000), false, 'front reset clears front groups');
  assert.equal(state.groupProps.has('38.6.-1.5000.8'), false, 'front reset clears 38 props');
  // Release (excall.free) clears every EXCALL map but leaves front decisions.
  const rel = makeGroupState();
  groupCmd(rel, 7, 2, [], '38.6.-1.7');
  groupCmd(rel, 100007, 10, [3], '65.2.6.-1.7');
  rel.backButtonGroups.set(100008, true);
  rel.backButtonGroups.set(8, true);
  rel.groupProps.set('65.2.6.-1.7.8', 4);
  rel.groupProps.set('38.6.-1.7.8', 5);
  releaseExcallButtonGroups(rel);
  assert.equal(rel.activeGroups.has(100007), false);
  assert.equal(rel.activeGroups.has(7), true, 'front group survives excall release');
  assert.equal(rel.groupCancelSe.has(100007), false);
  assert.equal(rel.backButtonGroups.has(100008), false, 'pending excall group released');
  assert.equal(rel.backButtonGroups.has(8), true, 'pending front group kept');
  assert.equal(rel.groupProps.has('65.2.6.-1.7.8'), false);
  assert.equal(rel.groupProps.has('38.6.-1.7.8'), true);
});

test('contracts excall: player alloc/free/flags/joypad isolation interleaved with front', async () => {
  const synced = [];
  const player = Object.assign(Object.create(SiglusPlayer.prototype), {
    game: {
      config: new Map([
        ['FLAG.CNT', '4'],
        ['COUNTER.CNT', '3'],
      ]),
    },
    display: {
      buttonState: () => -1,
      syncObjectButtonGroups: (groups) => synced.push([...groups]),
      clearSystemObjects: () => synced.push(['clearSystemObjects']),
    },
    releaseUnusedObjectMovies: () => {},
    excallAllocated: false,
    systemObjects: undefined,
    systemBackObjects: undefined,
    excallFlags: new Map(),
    excallFlagSize: undefined,
    worldsByPage: new Map(),
    stageEffects: new Map([
      ['65.1.0', {}],
      ['38.3.x', {}],
    ]),
    systemCounters: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    activeGroups: new Set([7]),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
    backButtonGroups: new Map(),
    decisions: new Map([[7, 42]]),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    groupProps: new Map(),
    systemCallDepth: 0,
    excallJoypadModeOverride: -1,
    joypadModeOverride: -1,
    joypad: Object.assign(new SiglusJoypad(), {active: true}),
  });
  const call = (path, ...args) => player.command({path, args, named: []});
  assert.equal(await call([65, 8]), 0, 'member 8 allocated byte starts 0');
  assert.equal(await call([65, 12]), 0, 'member 12 system-call byte starts 0');
  assert.equal(await call([65, 4]), 0, 'member 4 alloc');
  assert.equal(await call([65, 8]), 1, 'alloc sets +0x868');
  assert.equal(player.systemObjects instanceof Map, true);
  player.systemCallDepth = 1;
  assert.equal(await call([65, 12]), 1, 'member 12 tracks systemCallDepth');
  assert.equal(
    player.joypadModeActive(),
    false,
    'EXCALL unset override defers to missing ALLOW (0)',
  );
  player.game.config.set('JOYPAD.ALLOW_JOYPAD_MODE', '1');
  assert.equal(player.joypadModeActive(), true, 'EXCALL mode active with ALLOW=1');
  assert.equal(await call([65, 13, 100]), -1, 'joypad override init value');
  assert.equal(await call([65, 13, 98], 0), 0);
  assert.equal(await call([65, 13, 100]), 0, 'joypad override set stores raw');
  assert.equal(player.joypadModeActive(), false, 'EXCALL override 0 disables');
  assert.equal(await call([65, 13, 99]), 0);
  assert.equal(await call([65, 13, 100]), -1, 'joypad override init restores -1');
  player.systemCallDepth = 0;
  assert.equal(await call([65, 12]), 0);
  // Flags: bulk set respects FLAG.CNT=4, resize truncates, limit reports.
  assert.equal(await call([65, 7, 1], 0, 10, 20, 30, 40, 50), 0, 'flags bulk set (1st..5th)');
  assert.deepEqual(
    [...player.excallFlags.entries()],
    [
      [0, 10],
      [1, 20],
      [2, 30],
      [3, 40],
    ],
  );
  assert.equal(await call([65, 7, 9]), 4, 'flags size view is FLAG.CNT');
  assert.equal(await call([65, 7, 2], 2), 0, 'flags resize to 2');
  assert.deepEqual(
    [...player.excallFlags.entries()],
    [
      [0, 10],
      [1, 20],
    ],
    'resize drops tail',
  );
  assert.equal(await call([65, 7, 1], 1, 99), 0);
  assert.equal(player.excallFlags.get(1), 99);
  assert.equal(await call([65, 7, 10]), 0, 'flags clear');
  assert.equal(player.excallFlags.size, 0);
  // EXCALL stage groups use the offset partition; front group 7 is untouched.
  assert.equal(await call([65, 2, 6, -1, 5, 2]), 0, 'excall front group start');
  assert.equal(player.activeGroups.has(100005), true);
  assert.equal(player.activeGroups.has(7), true, 'front group survives excall start');
  assert.equal(await call([65, 2, 6, 1]), 0, 'excall objbtngroup alloc(1)');
  assert.equal(player.activeGroups.has(100005), false, 'excall alloc resets excall groups');
  assert.equal(player.activeGroups.has(7), true, 'front group survives excall alloc reset');
  assert.equal(await call([65, 2, 6, -1, 5, 2]), 0);
  player.stageEffects.set('65.2.9', {});
  assert.equal(await call([65, 5]), 0, 'member 5 free');
  assert.equal(await call([65, 8]), 0, 'free clears allocated byte');
  assert.equal(player.activeGroups.has(100005), false, 'free releases excall groups');
  assert.equal(player.activeGroups.has(7), true, 'front group survives excall free');
  assert.equal(player.decisions.get(7), 42, 'front decision survives excall free');
  assert.equal(player.excallJoypadModeOverride, -1, 'free resets joypad override');
  assert.equal(player.stageEffects.has('65.2.9'), false, 'free clears 65.* effects');
  assert.equal(player.stageEffects.has('38.3.x'), true, 'front effects survive');
});
