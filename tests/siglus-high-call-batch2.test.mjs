import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {siglusDispatchCommand} from '../dist/engines/siglus/command-router.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {siglusObjectCommand} from '../dist/engines/siglus/object-commands.js';
import {siglusProperty, siglusStagePath} from '../dist/engines/siglus/object-properties.js';
import {SiglusVm} from '../dist/engines/siglus/vm.js';

// PE-pinned + runtime boundary contracts for the next 25 highest-call
// entries in docs/siglus/verification-ledger.json with unit_tested=false
// and classification engine_semantic (not platform_boundary), sorted by
// corpusUsage.totalCalls descending after batch 1 (1149 tests in
// tests/siglus-high-call-batch1.test.mjs consumed the audit-zero queue;
// this slice follows the literal ledger filter in the task statement):
//
//   cmd:84                                  message_block (1,384,254 calls)
//                                           global JT[84]=0x551423 stores
//                                           mwnd member 0x31 at 0x551425 and
//                                           joins tail 0x5513a6 -> 0x6598f0
//                                           -> mwnd dispatcher 0x553e80
//                                           (JT idx member+5 at 0x555520,
//                                           [54]=0x55410e; [esi+0x1d4] guard
//                                           at 0x55410e, set 1 at 0x5541a8,
//                                           leaf 0x65ca00 at 0x5541af)
//   prop:83.2097152000..2097152007         cur_call declared locals 0..7
//                                           (0x54ce20 owner mask 0xff000000
//                                           at 0x54cede, cmp 0x7d000000 at
//                                           0x54cee3, stride 0x16c at
//                                           0x54cf10, vector +0x144, call
//                                           0x680060 at 0x54cf1c)
//   prop:83.1.-1.*                          cur_call.K element property
//                                           (member 1 -> strlist leaf
//                                           0x55dfe0 on [frame+0x210], call
//                                           at 0x54ced2)
//   cmd:83.1.-1.*.2 / .3 / .6               cur_call.K string element ops
//                                           left/mid/cnt via str dispatcher
//                                           0x55e150 (cmp 2 at 0x55e2b4,
//                                           cmp 3 at 0x55e55d, cmp 6 at
//                                           0x55e249 -> [edi+0x10] at
//                                           0x55e24e, ret leaf 0x682ea0)
//   prop:38.2.-1.*.56 / prop:37.2.-1.*.56   object wipe_copy (+0x1b0,
//                                           JT[56]=0x55947d, setne at
//                                           0x5594a8)
//   prop:37.2.-1.*.2                        object layer (+0x3a0,
//                                           JT[2]=0x5595fe)
//   prop:65.1.2.-1.*.93.-1.*.1              excall child pattern (+0x374
//                                           via setter 0x5ff2c0 at
//                                           0x55958c, JT[1]=0x559561)
//   prop:65.1.2.-1.*.93.-1.*.3              excall child x (+0x3b0,
//                                           JT[3]=0x559632)
//   prop:65.1.2.-1.*.93.-1.*.4              excall child y (+0x3dc,
//                                           JT[4]=0x559666)
//   cmd:65.1.2.-1.*.93.-1.*.25              excall child height query
//                                           (JT[25]=0x55a9d3 -> leaf
//                                           0x5ff5c0 at 0x55aa0e form 0 /
//                                           0x55a9f9 form 1)
//   cmd:158                                 get_line_no (JT[158]=0x550db0:
//                                           [0xae1a64]+0x68 -> int ret leaf
//                                           0x682ea0 at 0x550db9)
//   cmd:74                                  save_title set (JT[74]=0x550dc3:
//                                           [0xae1a84]+0x2e4 string assign
//                                           0x539b20 at 0x550dd6)
//   cmd:162                                 last selection message
//                                           (JT[162]=0x551acb:
//                                           [0xae1a34]+0x200 -> str ret leaf
//                                           0x682ef0 at 0x551ad7)
//   cmd:114                                 insert_msgbk_img
//                                           (JT[114]=0x5516f2: string assign
//                                           0x539b20 at 0x551721, backlog
//                                           leaf 0x680ee0 at 0x55172c, x
//                                           dword [arg+0x16c] at 0x551711)
//   cmd:4                                   jump (JT[4]=0x550be9: form 0
//                                           edx=0 / form 1 cmp 1 at
//                                           0x550bff edx=[arg+0x16c], both
//                                           call jump leaf 0x6697a0)
//
// All verified against raw x86 in anemoi SiglusEngine.exe 1.1.141.3
// (`/usr/bin/objdump -d --x86-asm-syntax=intel`, SHA-256 checked before
// any PE read; the binary is never executed). Global dispatcher bound
// 0xbd (`cmp eax,0xbd` at 0x54fceb) and table 0x551e5c (`jmp [4*eax +
// 0x551e5c]` at 0x54fcf6); object dispatcher bound 0xc1 at 0x559468 and
// table 0x55ca08 at 0x559476.
//
// cmd:84 runtime note: the TS router treats the message-block boundary
// as a no-op break (command-router.ts case 84) because the native
// mwnd-49 block-begin work (+0x1d4 guard/set, name-buffer clear, leaf
// 0x65ca00) is performed by the text-opcode path in the web player
// (SiglusPlayer.beginMessage pendingText guard, player.ts), not by this
// dispatch. The runtime test pins that boundary contract (returns 0,
// beginMessage untouched, no state mutation); the PE pins above cite
// the exact native chain.
//
// No native discrepancy was found in this slice: every runtime case
// below matched the disassembled handler (dword offsets, setne
// normalization, clamp bounds, tail-jump frame replacement, str
// left/mid/cnt slicing including the raw-start mid bound).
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
  const callTarget = (at) => at + 5 + (u32(at + 1) | 0);
  return {u32, byte, operand, bodyHash, callTarget};
}

// --- PE pins ---------------------------------------------------------------

test(
  'PE: global dispatcher bound/table and JT[4/74/84/114/158/162] handlers (cmd:4 cmd:74 cmd:84 cmd:114 cmd:158 cmd:162)',
  {skip: optional},
  () => {
    const {bodyHash, byte, callTarget, operand, u32} = openAnemoi();
    // Global dispatcher 0x54fc20: `cmp eax,0xbd` at 0x54fceb (imm at
    // 0x54fcec), `jmp [4*eax+0x551e5c]` at 0x54fcf6 (disp at 0x54fcf9).
    assert.equal(u32(0x54fcec), 0xbd, 'global bound imm at 0x54fceb');
    const globalTable = operand(0x54fcf9, 0x551e5c);
    const globalSlots = new Map([
      [4, 0x550be9],
      [74, 0x550dc3],
      [84, 0x551423],
      [114, 0x5516f2],
      [158, 0x550db0],
      [162, 0x551acb],
    ]);
    for (const [index, target] of globalSlots) {
      assert.equal(u32(globalTable + index * 4), target, 'global JT[' + index + ']');
    }
    // cmd:4 jump (0x550be9..0x550c1e): form 0 passes edx=0, form 1
    // (`cmp ecx,1` at 0x550bff, imm byte at 0x550c01) passes the raw
    // slot dword; both join leaf 0x6697a0.
    assert.equal(
      bodyHash(0x550be9, 0x35),
      'dbbc93623757e9c5d2fe07f8c70ffa827f1895cf1c2957c43c495c8cc6d4a2a0',
    );
    assert.equal(byte(0x550c01), 1, 'cmd:4 form-1 cmp imm at 0x550bff');
    assert.equal(callTarget(0x550bf5), 0x6697a0, 'cmd:4 form-0 leaf call at 0x550bf5');
    assert.equal(callTarget(0x550c14), 0x6697a0, 'cmd:4 form-1 leaf call at 0x550c14');
    // cmd:74 save_title set (0x550dc3..0x550de0): receiver
    // [0xae1a84]+0x2e4, string assign leaf 0x539b20 at 0x550dd6.
    assert.equal(
      bodyHash(0x550dc3, 0x1d),
      'f2d4f338a3008062d6cec2f33d92fd341bf914438d30c0704f3a5244c9c43092',
    );
    assert.equal(operand(0x550dc5, 0xae1a84), 0xae1a84, 'cmd:74 receiver global at 0x550dc3');
    assert.equal(u32(0x550dd2), 0x2e4, 'cmd:74 saveTitle disp at 0x550dd0');
    assert.equal(callTarget(0x550dd6), 0x539b20, 'cmd:74 assign call at 0x550dd6');
    // cmd:158 get_line_no (0x550db0..0x550dc3): [[0xae1a64]+0x68] via the
    // int-return leaf 0x682ea0 at 0x550db9.
    assert.equal(
      bodyHash(0x550db0, 0x13),
      'bba2af18e3867562ce268ddecf0dacb2ed32806c7bbc772efb7a8bc9452cde6d',
    );
    assert.equal(operand(0x550db2, 0xae1a64), 0xae1a64, 'cmd:158 receiver global at 0x550db0');
    assert.equal(byte(0x550db8), 0x68, 'cmd:158 line disp at 0x550db6');
    assert.equal(callTarget(0x550db9), 0x682ea0, 'cmd:158 int-ret call at 0x550db9');
    // cmd:162 (0x551acb..0x551ae1): [0xae1a34]+0x200 via the string-return
    // leaf 0x682ef0 at 0x551ad7.
    assert.equal(
      bodyHash(0x551acb, 0x16),
      '66b5e940e296ce6ed6ac5f2cc3e48ec420ef7d62e38658ef22ab038470a0adf3',
    );
    assert.equal(operand(0x551acd, 0xae1a34), 0xae1a34, 'cmd:162 receiver global at 0x551acb');
    assert.equal(u32(0x551ad3), 0x200, 'cmd:162 selection-message disp at 0x551ad1');
    assert.equal(callTarget(0x551ad7), 0x682ef0, 'cmd:162 str-ret call at 0x551ad7');
    // cmd:114 insert_msgbk_img (0x5516f2..0x55173c): form-1 x dword
    // [arg+0x16c] at 0x551711 (disp at 0x551713), string assign 0x539b20
    // at 0x551721, backlog image leaf 0x680ee0 at 0x55172c.
    assert.equal(
      bodyHash(0x5516f2, 0x4a),
      '379d59e6157ed9bfe13b467abd4ba71d95958b782ce476c52367bc4cf966b370',
    );
    assert.equal(u32(0x551713), 0x16c, 'cmd:114 x disp at 0x551711');
    assert.equal(callTarget(0x551721), 0x539b20, 'cmd:114 assign call at 0x551721');
    assert.equal(callTarget(0x55172c), 0x680ee0, 'cmd:114 backlog leaf call at 0x55172c');
  },
);

test(
  'PE: cmd:84 message_block stores mwnd 49 and joins the mwnd dispatcher tail',
  {skip: optional},
  () => {
    const {bodyHash, byte, callTarget, operand, u32} = openAnemoi();
    // Handler 0x551423: `mov dword [ebp-0x26c],0x31` (imm at 0x551429),
    // jmp shared tail 0x5513a6 at 0x55142d.
    assert.equal(
      bodyHash(0x551423, 0xf),
      '7773533ea9470ff2eb406a61c3b6a697e91a8e97e95a20963ad4a30dbc73195e',
    );
    assert.equal(u32(0x551429), 0x31, 'cmd:84 mwnd member imm at 0x551423');
    assert.equal(callTarget(0x55142d), 0x5513a6, 'cmd:84 tail jmp at 0x55142d');
    // Shared tail 0x5513a6: resolve current mwnd via 0x6598f0 at 0x5513b5,
    // dispatch member through 0x553e80 at 0x5513c2.
    assert.equal(callTarget(0x5513b5), 0x6598f0, 'mwnd resolve call at 0x5513b5');
    assert.equal(callTarget(0x5513c2), 0x553e80, 'mwnd dispatch call at 0x5513c2');
    // MWND dispatcher 0x553e80: index = member+5 (`add eax,5` at 0x553efc,
    // `cmp eax,0x5b` at 0x553eff), `jmp [4*eax+0x555520]` at 0x553f08
    // (disp at 0x553f0b). Member 49 -> JT[54] = 0x55410e.
    assert.equal(byte(0x553efe), 5, 'mwnd index bias imm at 0x553efc');
    assert.equal(operand(0x553f0b, 0x555520), 0x555520, 'mwnd table at 0x553f08');
    assert.equal(u32(0x555520 + 54 * 4), 0x55410e, 'mwnd JT[54] (member 49)');
    // Member-49 handler head: `cmp byte [esi+0x1d4],0` at 0x55410e (disp at
    // 0x554110, imm byte at 0x554114), early-out when already in a block.
    assert.equal(
      bodyHash(0x55410e, 0x19),
      '5c83b36ee78700e9e5404f2de6be49f9b6eafea046d4f3037fd066a0a6f0e8ba',
    );
    assert.equal(u32(0x554110), 0x1d4, 'mwnd49 in-block disp at 0x55410e');
    assert.equal(byte(0x554114), 0, 'mwnd49 in-block cmp imm at 0x55410e');
    // ...later `mov byte [esi+0x1d4],1` at 0x5541a8 (disp at 0x5541aa, imm
    // byte at 0x5541ae) then leaf 0x65ca00 at 0x5541af.
    assert.equal(u32(0x5541aa), 0x1d4, 'mwnd49 set-in-block disp at 0x5541a8');
    assert.equal(byte(0x5541ae), 1, 'mwnd49 set-in-block imm at 0x5541a8');
    assert.equal(callTarget(0x5541af), 0x65ca00, 'mwnd49 leaf call at 0x5541af');
  },
);

test(
  'PE: object dispatcher JT[1/2/3/4/25/56] and handler dwords (prop:65.1.2.-1.*.93.-1.*.1 prop:37.2.-1.*.2 prop:65.1.2.-1.*.93.-1.*.3 prop:65.1.2.-1.*.93.-1.*.4 cmd:65.1.2.-1.*.93.-1.*.25 prop:38.2.-1.*.56)',
  {skip: optional},
  () => {
    const {bodyHash, byte, callTarget, operand, u32} = openAnemoi();
    // Dispatcher 0x5593a0: `cmp [ecx],0xc1` at 0x559468 (imm dword at
    // 0x55946a), `jmp [4*edx+0x55ca08]` at 0x559476 (disp at 0x559479).
    assert.equal(u32(0x55946a), 0xc1, 'object bound imm at 0x559468');
    const objectTable = operand(0x559479, 0x55ca08);
    const objectSlots = new Map([
      [1, 0x559561],
      [2, 0x5595fe],
      [3, 0x559632],
      [4, 0x559666],
      [25, 0x55a9d3],
      [56, 0x55947d],
    ]);
    for (const [index, target] of objectSlots) {
      assert.equal(u32(objectTable + index * 4), target, 'object JT[' + index + ']');
    }
    // Prop 1 (pattern): get [esi+0x374] (disp at 0x55956d, int-ret call at
    // 0x559571); set form 1 pushes slot0 and calls setter 0x5ff2c0 at
    // 0x55958c.
    assert.equal(
      bodyHash(0x559561, 0x35),
      'bcf9f87634bd691292e5e2b9c2e639fb75e25add3f2c245f05b82e0afa6ebab6',
    );
    assert.equal(u32(0x55956d), 0x374, 'prop 1 get disp at 0x55956b');
    assert.equal(callTarget(0x559571), 0x682ea0, 'prop 1 get call at 0x559571');
    assert.equal(callTarget(0x55958c), 0x5ff2c0, 'prop 1 setter call at 0x55958c');
    // Prop 2 (layer): get/set raw dword [esi+0x3a0] at 0x559608/0x559627.
    assert.equal(
      bodyHash(0x5595fe, 0x34),
      '8deffdbb46d5cd695181d09623b05614ca30a985f76978e41113d2a9b035da5f',
    );
    assert.equal(u32(0x55960a), 0x3a0, 'prop 2 get disp at 0x559608');
    assert.equal(u32(0x559629), 0x3a0, 'prop 2 set disp at 0x559627');
    // Prop 4 (y): get/set raw dword [esi+0x3dc] at 0x559670/0x55968f.
    assert.equal(
      bodyHash(0x559666, 0x34),
      '4584977b1f6d882ba97c65e5e2e9f388998d9a7fb3107b2c70423e1c79f5efb5',
    );
    assert.equal(u32(0x559672), 0x3dc, 'prop 4 get disp at 0x559670');
    assert.equal(u32(0x559691), 0x3dc, 'prop 4 set disp at 0x55968f');
    // Prop 56 (wipe_copy): get [esi+0x1b0] at 0x559487; set normalizes
    // with setne (`0f 95` at 0x5594a8) and stores [esi+0x1b0] at 0x5594ab.
    assert.equal(
      bodyHash(0x55947d, 0x39),
      'f9618ba49fd974701bfd853b97cad653290797c539f2d54f34267499822f05b5',
    );
    assert.equal(u32(0x559489), 0x1b0, 'prop 56 get disp at 0x559487');
    assert.equal(byte(0x5594a9), 0x95, 'prop 56 setne opcode at 0x5594a8');
    assert.equal(u32(0x5594ad), 0x1b0, 'prop 56 set disp at 0x5594ab');
    // Cmd 25 (height query): form 0 pushes 0 -> leaf 0x5ff5c0 at
    // 0x55aa0e, form 1 pushes slot0 -> leaf at 0x55a9f9, other forms
    // return 0 at 0x55a9e3.
    assert.equal(
      bodyHash(0x55a9d3, 0x4c),
      '69a91247538c53f39c2d430c25096f3bb83665c0a44b426e1cec5cff42e4a633',
    );
    assert.equal(callTarget(0x55a9f9), 0x5ff5c0, 'cmd 25 form-1 leaf call at 0x55a9f9');
    assert.equal(callTarget(0x55aa0e), 0x5ff5c0, 'cmd 25 form-0 leaf call at 0x55aa0e');
  },
);

test(
  'PE: cur_call owner mask/stride and str dispatcher cmp 2/3/6 (prop:83.2097152000 prop:83.1.-1.* cmd:83.1.-1.*.2 cmd:83.1.-1.*.3 cmd:83.1.-1.*.6)',
  {skip: optional},
  () => {
    const {bodyHash, byte, callTarget, u32} = openAnemoi();
    // cur_call dispatcher 0x54ce20: member 0 -> intlist leaf 0x55d3d0 on
    // [frame+0x158] (call at 0x54ce98), member 1 -> strlist leaf 0x55dfe0
    // on [frame+0x210] (call at 0x54ced2); declared locals test
    // `(esi & 0xff000000) == 0x7d000000` at 0x54cede/0x54cee3, then
    // `imul ecx,0x16c` at 0x54cf10 over the vector at [frame+0x144],
    // calling 0x680060 at 0x54cf1c.
    assert.equal(callTarget(0x54ce98), 0x55d3d0, 'cur_call L leaf call at 0x54ce98');
    assert.equal(callTarget(0x54ced2), 0x55dfe0, 'cur_call K leaf call at 0x54ced2');
    assert.equal(u32(0x54ce91), 0x158, 'cur_call L receiver disp at 0x54ce8f');
    assert.equal(u32(0x54cece), 0x210, 'cur_call K receiver disp at 0x54cecc');
    assert.equal(u32(0x54cedf), 0xff000000, 'cur_call owner mask at 0x54cede');
    assert.equal(u32(0x54cee4), 0x7d000000, 'cur_call owner cmp at 0x54cee3');
    assert.equal(u32(0x54cf12), 0x16c, 'cur_call declaration stride at 0x54cf10');
    assert.equal(u32(0x54cf18), 0x144, 'cur_call declaration vector disp at 0x54cf16');
    assert.equal(callTarget(0x54cf1c), 0x680060, 'declared-local call at 0x54cf1c');
    // Str dispatcher 0x55e150 cmp chain on the element member in eax:
    // 6 -> cnt returns [edi+0x10] (disp byte at 0x55e250) via 0x682ea0 at
    // 0x55e251; 2 -> left at 0x55e2b4; 3 -> mid at 0x55e55d.
    assert.equal(byte(0x55e24b), 6, 'str cnt cmp imm at 0x55e249');
    assert.equal(byte(0x55e250), 0x10, 'str cnt length disp at 0x55e24e');
    assert.equal(callTarget(0x55e251), 0x682ea0, 'str cnt int-ret call at 0x55e251');
    assert.equal(byte(0x55e2b6), 2, 'str left cmp imm at 0x55e2b4');
    assert.equal(byte(0x55e55f), 3, 'str mid cmp imm at 0x55e55d');
    assert.equal(
      bodyHash(0x55e249, 0x13),
      'd62f6d71d7a4c12dd74cbec95744597dd876434268a56bffe3d1f6bdf4688fa9',
    );
    assert.equal(
      bodyHash(0x55e2b4, 0x58),
      '20c42409af91376424dabc5afe403c162de8a47a34446d439a8f01aa8781bdb2',
    );
    assert.equal(
      bodyHash(0x55e55d, 0x60),
      '8ad3bd55909b2d98a09d1f353547884f15cd577e34a5fb9b906565dea8514f2c',
    );
  },
);

// --- Runtime harnesses -------------------------------------------------------

function makeRouterState(overrides = {}) {
  const calls = [];
  const state = {
    calls,
    usesLegacyIncludes: false,
    stagePath: (path) => path,
    display: {messageWindow: 0},
    saveTitle: 'orig-title',
    lastSelectionMessage: 'sel-msg-1',
    appendHistory: (entry) => calls.push(['appendHistory', entry]),
    beginMessage: () => calls.push(['beginMessage']),
    ...overrides,
  };
  return state;
}

const routerCmd = (state, path, args = [], extra = {}) =>
  siglusDispatchCommand(state, {path, args, named: [], scene: 't', line: 0, ...extra});

// --- cmd:158 / cmd:74 / cmd:162 / cmd:114 / cmd:84 ---------------------------

test('cmd:158 cmd:74 cmd:162 global line/title/selection getters and setters', async () => {
  const state = makeRouterState();
  // cmd:158 get_line_no returns command.line verbatim (0x550db6 field).
  assert.equal(await routerCmd(state, [158], [], {line: 777}), 777);
  assert.equal(await routerCmd(state, [158], [], {line: 0}), 0);
  assert.equal(await routerCmd(state, [158], [], {line: -12}), -12, 'line is not clamped');
  // cmd:74 save_title set stores arg0 as the save title (0x539b20 assign).
  assert.equal(await routerCmd(state, [74], ['Chapter 3']), 0);
  assert.equal(state.saveTitle, 'Chapter 3');
  assert.equal(await routerCmd(state, [74], ['']), 0);
  assert.equal(state.saveTitle, '', 'empty title stored verbatim');
  assert.equal(await routerCmd(state, [74], []), 0);
  assert.equal(state.saveTitle, '', 'missing arg stores the empty default');
  // cmd:162 returns the last selection message string (0x682ef0 ret).
  assert.equal(await routerCmd(state, [162]), 'sel-msg-1');
  state.lastSelectionMessage = 'next-sel';
  assert.equal(await routerCmd(state, [162]), 'next-sel');
  state.lastSelectionMessage = undefined;
  assert.equal(await routerCmd(state, [162]), undefined, 'unset message reads undefined');
});

test('cmd:114 insert_msgbk_img appends a typed backlog image entry', async () => {
  const state = makeRouterState();
  assert.equal(await routerCmd(state, [114], ['ev01.png', 42]), 0);
  assert.deepEqual(state.calls, [
    ['appendHistory', {name: '', text: [{text: '', image: 'ev01.png', imageX: 42}], voices: []}],
  ]);
  assert.equal(await routerCmd(state, [114], ['bg.png']), 0, 'single-arg form defaults x to 0');
  assert.deepEqual(state.calls.at(-1), [
    'appendHistory',
    {name: '', text: [{text: '', image: 'bg.png', imageX: 0}], voices: []},
  ]);
  assert.equal(await routerCmd(state, [114], ['x.png', 12.9]), 0);
  assert.equal(state.calls.at(-1)[1].text[0].imageX, 12, 'x truncates to int32 (slot dword)');
  assert.equal(await routerCmd(state, [114], ['y.png', -7]), 0);
  assert.equal(state.calls.at(-1)[1].text[0].imageX, -7, 'negative x stored raw');
  assert.equal(state.calls.length, 4, 'exactly one backlog entry per call');
});

test('cmd:84 message_block dispatch is a boundary no-op returning 0', async () => {
  const state = makeRouterState();
  assert.equal(await routerCmd(state, [84]), 0, 'message-block boundary returns success');
  assert.equal(await routerCmd(state, [84], ['ignored', 5]), 0, 'args are ignored natively');
  assert.deepEqual(state.calls, [], 'dispatch never calls beginMessage or appendHistory');
  assert.equal(state.saveTitle, 'orig-title', 'no state mutation at the boundary');
  assert.equal(state.lastSelectionMessage, 'sel-msg-1');
});

// --- VM harness (shared with batch 1 encoding) -------------------------------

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

function makeVm(scenesByName, sceneNames) {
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
        return 0;
      },
      property: (p, v) => {
        if (p[0] === 83) return undefined; // VM owns cur_call storage
        const key = p.join('.');
        if (v !== undefined) props.set(key, v);
        return props.get(key);
      },
      message: () => {},
      trace: () => {},
    },
    new AbortController().signal,
  );
  return {vm, props, commandPaths};
}

function vmScene(name, code, strings = [], entries = [0]) {
  return {
    name,
    code: Uint8Array.from(code),
    strings,
    labels: [],
    entries,
    properties: [],
    commands: [],
    commandNames: [],
  };
}

// --- prop:83.2097152000..2007 (declared locals 0-7) --------------------------

test('prop:83.2097152000 prop:83.2097152001 prop:83.2097152002 prop:83.2097152003 prop:83.2097152004 prop:83.2097152005 prop:83.2097152006 prop:83.2097152007 cur_call declared locals 0-7 round-trip by declaration index', async () => {
  const CALL = 125 << 24;
  assert.equal(CALL | 0, 2097152000);
  assert.equal(CALL | 1, 2097152001);
  assert.equal(CALL | 2, 2097152002);
  assert.equal(CALL | 3, 2097152003);
  assert.equal(CALL | 4, 2097152004);
  assert.equal(CALL | 5, 2097152005);
  assert.equal(CALL | 6, 2097152006);
  assert.equal(CALL | 7, 2097152007);
  const code = [];
  // Declaration i lands at index i in the native vector (stride 0x16c at
  // 0x54cf10): slot 0 int scalar, slot 1 string scalar, slot 2 intlist of
  // initial size 3, slots 3-7 int scalars.
  code.push(0x07, ...vmI32(10), ...vmI32(0));
  code.push(0x07, ...vmI32(20), ...vmI32(1));
  code.push(...vmPushInt(3), 0x07, ...vmI32(11), ...vmI32(2));
  for (let i = 3; i <= 7; i++) code.push(0x07, ...vmI32(10), ...vmI32(i));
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
  // Defaults before any store: int slots read 0, string slot reads '',
  // intlist element reads 0.
  readInto(0, [83, CALL | 0]);
  readInto(1, [83, CALL | 1], 20);
  readInto(2, [83, CALL | 2, -1, 1]);
  readInto(3, [83, CALL | 3]);
  readInto(4, [83, CALL | 4]);
  readInto(5, [83, CALL | 5]);
  readInto(6, [83, CALL | 6]);
  readInto(7, [83, CALL | 7]);
  // Distinct round-trips per slot.
  assign([83, CALL | 0], vmPushInt(100), 10);
  assign([83, CALL | 1], vmPushStr(0), 20);
  assign([83, CALL | 2, -1, 1], vmPushInt(202), 10);
  assign([83, CALL | 3], vmPushInt(303), 10);
  assign([83, CALL | 4], vmPushInt(404), 10);
  assign([83, CALL | 5], vmPushInt(-505), 10);
  assign([83, CALL | 6], vmPushInt(606), 10);
  assign([83, CALL | 7], vmPushInt(707), 10);
  readInto(8, [83, CALL | 0]);
  readInto(9, [83, CALL | 1], 20);
  readInto(10, [83, CALL | 2, -1, 1]);
  readInto(11, [83, CALL | 3]);
  readInto(12, [83, CALL | 4]);
  readInto(13, [83, CALL | 5]);
  readInto(14, [83, CALL | 6]);
  readInto(15, [83, CALL | 7]);
  // Intlist slot 2 bounds: element 3 is out of the declared size 3, so
  // the bound leaf stores nothing and the read still defaults to 0;
  // get_size (member 9) reports the declared size.
  assign([83, CALL | 2, -1, 3], vmPushInt(999), 10);
  readInto(16, [83, CALL | 2, -1, 3]);
  assign([83, CALL | 2, -1, 0], vmPushInt(55), 10);
  readInto(17, [83, CALL | 2, -1, 0]);
  code.push(
    ...vmElm(25, -1, 18),
    ...vmElm(83, CALL | 2, 9),
    ...vmCmd(0, [], [], 10),
    0x20,
    ...vmI32(13),
    ...vmI32(10),
    ...vmI32(1),
  );
  code.push(0x16);
  const scene = vmScene('test', code, ['slot-one-string']);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6, 7].map((s) => props.get(`25.-1.${s}`)),
    [0, '', 0, 0, 0, 0, 0, 0],
    'declared-local defaults before any store',
  );
  assert.deepEqual(
    [8, 9, 10, 11, 12, 13, 14, 15].map((s) => props.get(`25.-1.${s}`)),
    [100, 'slot-one-string', 202, 303, 404, -505, 606, 707],
    'slots 0-7 round-trip independently by declaration index',
  );
  assert.equal(props.get('25.-1.16'), 0, 'intlist out-of-bounds element stays default');
  assert.equal(props.get('25.-1.17'), 55, 'intlist in-bounds element 0 stored');
  assert.equal(props.get('25.-1.18'), 3, 'intlist member 9 reports the declared size');
});

// --- prop:83.1.-1.* + cmd:83.1.-1.*.2/.3/.6 (cur_call.K) ---------------------

test('prop:83.1.-1.* cur_call.K string element property round-trips with default-size bounds', async () => {
  const code = [];
  const readInto = (slot, path, form = 20) => {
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
  const assign = (path, bytes, form = 20) => {
    code.push(...vmElm(...path), ...bytes, 0x20, ...vmI32(13), ...vmI32(form), ...vmI32(1));
  };
  assign([83, 1, -1, 0], vmPushStr(0));
  assign([83, 1, -1, 2], vmPushStr(1));
  assign([83, 1, -1, 5], vmPushStr(2));
  readInto(0, [83, 1, -1, 0]);
  readInto(1, [83, 1, -1, 2]);
  readInto(2, [83, 1, -1, 5]);
  readInto(3, [83, 1, -1, 7]); // unset but inside the default size 50
  // Out of bounds against the default CALL_FLAG.CNT size (50): the
  // bound leaf rejects the store and reads default ''.
  assign([83, 1, -1, 999], vmPushStr(3));
  readInto(4, [83, 1, -1, 999]);
  assign([83, 1, -1, 0], vmPushStr(3));
  readInto(5, [83, 1, -1, 0]);
  code.push(0x16);
  const scene = vmScene('test', code, ['hello world', 'srv', 'five', 'replaced']);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  assert.equal(props.get('25.-1.0'), 'hello world', 'K[0] round-trips');
  assert.equal(props.get('25.-1.1'), 'srv', 'K[2] round-trips independently');
  assert.equal(props.get('25.-1.2'), 'five', 'K[5] inside the default size stores');
  assert.equal(props.get('25.-1.3'), '', 'unset in-bounds element reads empty');
  assert.equal(props.get('25.-1.4'), '', 'out-of-bounds store is rejected');
  assert.equal(props.get('25.-1.5'), 'replaced', 'K[0] overwrite wins');
});

test('cmd:83.1.-1.*.2 cmd:83.1.-1.*.3 cmd:83.1.-1.*.6 cur_call.K element string left/mid/cnt', async () => {
  const code = [];
  const assign = (path, bytes, form = 20) => {
    code.push(...vmElm(...path), ...bytes, 0x20, ...vmI32(13), ...vmI32(form), ...vmI32(1));
  };
  const execStr = (storage, member, argBytes, forms, retForm) => {
    code.push(
      ...vmElm(25, -1, storage),
      ...vmElm(83, 1, -1, 0, member),
      ...argBytes,
      ...vmCmd(0, forms, [], retForm),
      0x20,
      ...vmI32(13),
      ...vmI32(retForm),
      ...vmI32(1),
    );
  };
  assign([83, 1, -1, 0], vmPushStr(0));
  execStr(0, 2, vmPushInt(5), [10], 20); // left(5)
  execStr(1, 2, vmPushInt(999), [10], 20); // left clamps to length
  execStr(2, 2, vmPushInt(-3), [10], 20); // left clamps count to [0,len]
  execStr(3, 3, [...vmPushInt(6), ...vmPushInt(5)], [10, 10], 20); // mid(6,5)
  execStr(4, 3, [...vmPushInt(-3), ...vmPushInt(5)], [10, 10], 20); // mid raw-start bound
  execStr(5, 3, vmPushInt(6), [10], 20); // mid(start) single-arg form
  execStr(6, 6, [], [], 10); // cnt
  code.push(0x16);
  const scene = vmScene('test', code, ['hello world']);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  assert.equal(props.get('25.-1.0'), 'hello', 'str.left takes the first N code units (0x55e2b4)');
  assert.equal(props.get('25.-1.1'), 'hello world', 'str.left count clamps to the length');
  assert.equal(props.get('25.-1.2'), '', 'str.left negative count clamps to 0');
  assert.equal(props.get('25.-1.3'), 'world', 'str.mid(start,len) slices the range (0x55e55d)');
  assert.equal(props.get('25.-1.4'), 'he', 'str.mid end uses the raw signed start (-3+5=2)');
  assert.equal(props.get('25.-1.5'), 'world', 'str.mid single-arg form slices to the end');
  assert.equal(props.get('25.-1.6'), 11, 'str.cnt returns the code-unit count (0x55e249)');
});

// --- cmd:4 (VM jump) ----------------------------------------------------------

test('cmd:4 jump tail-replaces the frame at the target entry with bound parameters', async () => {
  const readL0 = [
    ...vmElm(25, -1, 0),
    ...vmElm(83, 0, -1, 0),
    0x05,
    0x20,
    ...vmI32(13),
    ...vmI32(10),
    ...vmI32(1),
  ];
  const mainCode = [
    ...vmElm(4),
    ...vmPushStr(0),
    ...vmPushInt(1),
    ...vmPushInt(777),
    ...vmCmd(0, [20, 10, 10], [], 10),
    // Tail marker: if the jump fell through instead of replacing the
    // frame, this store would land in props['25.-1.1'].
    ...vmElm(25, -1, 1),
    ...vmPushInt(111),
    0x20,
    ...vmI32(13),
    ...vmI32(10),
    ...vmI32(1),
    0x16,
  ];
  const main = vmScene('main', mainCode, ['target'], [0]);
  // Target label 1 starts at offset 1 (after a leading end opcode at 0,
  // so entry 0 would terminate immediately if the label were ignored).
  const target = vmScene('target', [0x16, ...readL0, 0x16], [], [0, 1]);
  const {vm, props, commandPaths} = makeVm({main, target}, ['main', 'target']);
  await vm.run('main', 0);
  assert.equal(props.get('25.-1.0'), 777, 'jump binds int params into the target L list');
  assert.equal(props.get('25.-1.1'), undefined, 'main-scene tail after cmd:4 never runs');
  assert.deepEqual(commandPaths, [], 'cmd:4 is handled by the VM, never delegated to the host');
});

// --- Object harnesses ----------------------------------------------------------

function makeObjectState(overrides = {}) {
  const graphicCalls = [];
  const delayCalls = [];
  const faCalls = [];
  let renders = 0;
  const state = {
    game: {config: new Map([['OBJECT.CNT', '64']]), saveKey: 'batch2-test'},
    display: {
      objectGraphic: async (name, pattern) => {
        graphicCalls.push([name, pattern]);
        return {width: 32, height: 16, x: 0, y: 0, centerX: 0, centerY: 0, name, pattern};
      },
      graphicCutCount: async () => 4,
      graphicPixelChannel: () => 7,
      rectangle: (width, height) => ({width, height, x: 0, y: 0, centerX: 0, centerY: 0}),
      numberGraphic: async () => ({width: 8, height: 8, x: 0, y: 0, centerX: 0, centerY: 0}),
      numberedLooseGraphic: async () => undefined,
      savedThumbnail: async () => ({width: 1, height: 1, x: 0, y: 0, centerX: 0, centerY: 0}),
      openMovie: async () => ({playing: false, play() {}, pause() {}, close() {}}),
      buttonState: () => -1,
      offsetMessageButton: () => {},
      setMessageButtonProperty: () => 0,
      setObjectMaskOffset: () => 0,
      getObjectMaskOffset: () => 0,
    },
    objects: [new Map(), new Map()],
    systemObjects: new Map(),
    systemBackObjects: new Map(),
    excallAllocated: true,
    messageObjects: new Map(),
    messageFaces: new Map(),
    messageButtonOffsets: new Map(),
    excallFlags: new Map(),
    namaeValues: new Map(),
    cgFlags: new Map(),
    cgTable: new Map(),
    system: new Map(),
    galleryFlags: new Map(),
    groupProps: new Map(),
    castAnchors: new Map(),
    stageProperties: new Map(),
    unhandledProperties: new Map(),
    usesLegacyIncludes: false,
    frameActions: new Map(),
    frameActionCounters: new Map(),
    messageFont: {name: 'TestFont', bold: false, shadow: 0, showProportional: false},
    renderObjects: async () => {
      renders++;
    },
    delay: async (time, skippable) => {
      delayCalls.push([time, skippable]);
      return 0;
    },
    startFrameAction: async (...args) => {
      faCalls.push(args);
    },
    endFrameAction: async () => 0,
    isFrameActionEnding: () => 0,
    graphicCalls,
    delayCalls,
    faCalls,
    renderCount: () => renders,
    ...overrides,
  };
  return state;
}

const BACK = 37;
const FRONT = 38;

function seed(state, root, id, extra = {}) {
  const object = {...emptyDrawObject(), ...extra};
  (root === BACK ? state.objects[1] : state.objects[0]).set(id, object);
  return object;
}

function seedExcall(state, member, id, extra = {}) {
  const object = {...emptyDrawObject(), ...extra};
  (member === 1 ? state.systemObjects : state.systemBackObjects).set(id, object);
  return object;
}

function seedChild(parent, id, extra = {}) {
  const object = {...emptyDrawObject(), ...extra};
  (parent.children ??= new Map()).set(id, object);
  return object;
}

const objCmd = (state, rawPath, args = [], named = []) =>
  siglusObjectCommand(state, {path: siglusStagePath(rawPath), args, named, scene: 't'});

function resetDirty(state) {
  state.objectsDirty = false;
  state.objectMoves = undefined;
  state.systemObjectsDirty = false;
  state.systemObjectMoves = undefined;
}

// --- prop:38.2.-1.*.56 / prop:37.2.-1.*.56 (wipe_copy) ------------------------

test('prop:38.2.-1.*.56 prop:37.2.-1.*.56 object wipe_copy normalizes via setne (+0x1b0)', () => {
  const state = makeObjectState();
  const front = seed(state, FRONT, 5);
  const back = seed(state, BACK, 5);
  const front56 = (value) => siglusProperty(state, [38, 2, -1, 5, 56], value);
  const back56 = (value) => siglusProperty(state, [37, 2, -1, 5, 56], value);
  assert.equal(front56(), 0, 'unset wipe_copy reads 0');
  assert.equal(front56(2), 1, 'any nonzero store normalizes to 1 (setne at 0x5594a8)');
  assert.equal(front.wipeCopy, true);
  assert.equal(front56(-5), 1, 'negative store also normalizes to 1');
  assert.equal(front56(0), 0, 'zero store clears the flag');
  assert.equal(front.wipeCopy, false);
  assert.equal(back56(), 0, 'back object keeps its own flag');
  assert.equal(back56(1), 1);
  assert.equal(back.wipeCopy, true);
  assert.equal(front56(), 0, 'back write leaves the front object alone');
  // Missing object: get reads 0, set materializes the slot.
  assert.equal(siglusProperty(state, [38, 2, -1, 99, 56]), 0, 'missing object get reads 0');
  assert.equal(siglusProperty(state, [38, 2, -1, 99, 56], 3), 1);
  assert.equal(state.objects[0].get(99).wipeCopy, true, 'missing object set creates the slot');
});

// --- prop:37.2.-1.*.2 (back layer) --------------------------------------------

test('prop:37.2.-1.*.2 back object layer is a raw dword (+0x3a0)', () => {
  const state = makeObjectState();
  const back = seed(state, BACK, 5, {layer: 7});
  const front = seed(state, FRONT, 5, {layer: 3, x: 100});
  const layer = (value) => siglusProperty(state, [37, 2, -1, 5, 2], value);
  assert.equal(layer(), 7, 'back layer read (0x559608)');
  resetDirty(state);
  assert.equal(layer(12), 12, 'raw layer store (0x559627)');
  assert.equal(back.layer, 12);
  // siglusMarkObjectsDirty flags only the front page (root 38) and the
  // excall front page (65,1); back-page (root 37) changes flush through
  // the unconditional renderObjects() of the disp/flush commands, so a
  // back layer store leaves objectsDirty clear here.
  assert.equal(state.objectsDirty, false, 'back layer store does not flag the front dirty bit');
  seed(state, FRONT, 9, {layer: 1});
  assert.equal(
    siglusProperty(state, [38, 2, -1, 9, 2], 12),
    12,
    'front layer store through the same field',
  );
  assert.equal(state.objectsDirty, true, 'changed front layer invalidates');
  resetDirty(state);
  assert.equal(layer(12), 12);
  assert.equal(state.objectsDirty, false, 'unchanged back layer write stays clean');
  assert.equal(layer(-4), -4, 'negative layer stored raw, no clamp');
  assert.equal(front.layer, 3, 'front object layer untouched');
  assert.equal(front.x, 100, 'front object x untouched by the layer map');
  assert.equal(layer(0x100000007), 7, 'int32 wrap on store');
  assert.equal(layer(3.9), 3, 'float truncates to int32');
  assert.equal(siglusProperty(state, [37, 2, -1, 99, 2]), 0, 'missing object get reads 0');
  assert.equal(siglusProperty(state, [37, 2, -1, 99, 2], 4), 4);
  assert.equal(state.objects[1].get(99).layer, 4, 'missing object set creates the slot');
});

// --- prop:65.1.2.-1.*.93.-1.*.1/.3/.4 (excall child pattern/x/y) ---------------

test('prop:65.1.2.-1.*.93.-1.*.1 prop:65.1.2.-1.*.93.-1.*.3 prop:65.1.2.-1.*.93.-1.*.4 excall child pattern/x/y are raw fields', () => {
  const state = makeObjectState();
  const child = seedChild(seedExcall(state, 1, 5), 6, {pattern: 1, x: 10, y: 20, layer: 8});
  const backChild = seedChild(seedExcall(state, 2, 5), 6, {pattern: 2, x: 77, y: 88});
  const mainChild = seedChild(seed(state, FRONT, 5), 6, {pattern: 5, x: 55, y: 66});
  const childProp = (prop, value) =>
    siglusProperty(state, [65, 1, 2, -1, 5, 93, -1, 6, prop], value);
  assert.equal(childProp(1), 1, 'excall front child pattern read (+0x374)');
  assert.equal(childProp(1, 9), 9, 'pattern store via setter leaf field');
  assert.equal(child.pattern, 9);
  assert.equal(childProp(3), 10, 'excall front child x read (+0x3b0)');
  resetDirty(state);
  assert.equal(childProp(3, -9), -9, 'raw negative x store, no clamp');
  assert.equal(state.systemObjectsDirty, true, 'changed x invalidates excall objects');
  resetDirty(state);
  assert.equal(childProp(3, -9), -9);
  assert.equal(state.systemObjectsDirty, false, 'unchanged x write stays clean');
  assert.equal(childProp(4), 20, 'excall front child y read (+0x3dc)');
  assert.equal(childProp(4, 33), 33, 'raw y store (0x55968f)');
  assert.equal(child.x, -9, 'y store preserves x');
  assert.equal(childProp(1, 0x100000007), 7, 'pattern int32 wrap on store');
  assert.equal(childProp(4, 4.9), 4, 'y truncates float to int32');
  assert.deepEqual(
    [backChild.pattern, backChild.x, backChild.y],
    [2, 77, 88],
    'excall back child untouched',
  );
  assert.deepEqual(
    [mainChild.pattern, mainChild.x, mainChild.y],
    [5, 55, 66],
    'main front child untouched',
  );
  // Missing child: get reads 0, set materializes under the excall parent.
  const missing = (value) => siglusProperty(state, [65, 1, 2, -1, 5, 93, -1, 99, 3], value);
  assert.equal(missing(), 0, 'missing excall child get reads 0');
  assert.equal(missing(5), 5);
  assert.equal(state.systemObjects.get(5).children.get(99).x, 5, 'missing child slot created');
});

// --- cmd:65.1.2.-1.*.93.-1.*.25 (excall child height) --------------------------

test('cmd:65.1.2.-1.*.93.-1.*.25 excall child height query resolves pattern/movie/load', async () => {
  const frame = (width, height) => ({width, height, x: 0, y: 0, centerX: 0, centerY: 0});
  const state = makeObjectState();
  const excallParent = seedExcall(state, 1, 5);
  const child = seedChild(excallParent, 6, {
    frames: [frame(10, 11), frame(20, 22), frame(30, 33)],
  });
  const movieChild = seedChild(excallParent, 7, {
    movie: {width: 64, height: 48, playing: false, play() {}, pause() {}, close() {}},
  });
  const namedChild = seedChild(excallParent, 8, {type: 2, name: 'bgx', frames: []});
  const mainChild = seedChild(seed(state, FRONT, 5), 6, {frames: [frame(1, 99)]});
  const height = (id, ...args) => objCmd(state, [65, 1, 2, -1, 5, 93, -1, id, 25], args);
  assert.equal(await height(6, 2), 33, 'form-1 height for pattern 2 (leaf 0x5ff5c0)');
  assert.equal(await height(6), 11, 'form-0 height defaults to pattern 0');
  assert.equal(await height(6, 1), 22, 'pattern 1 height');
  assert.equal(await height(6, 99), 0, 'missing frame reads 0');
  assert.equal(await height(6, -1), 0, 'negative pattern reads 0 before any frame access');
  assert.equal(await height(7, 7), 48, 'movie child returns the movie height');
  assert.equal(await height(7, -1), 0, 'movie child with negative pattern still reads 0');
  assert.equal(await height(8, 3), 16, 'type-2 child loads the pattern frame on demand');
  assert.deepEqual(state.graphicCalls, [['bgx', 3]], 'load uses the requested pattern');
  assert.equal(namedChild.frames[3].height, 16, 'loaded frame is cached on the child');
  assert.equal(mainChild.frames[0].height, 99, 'main front child untouched');
  // Missing child / parent: handled 0, nothing materialized.
  assert.equal(await height(99, 0), 0, 'missing child height reads 0');
  assert.equal(state.systemObjects.get(5).children.has(99), false, 'query creates no child slot');
  assert.equal(await objCmd(state, [65, 1, 2, -1, 99, 93, -1, 6, 25], [0]), 0);
  assert.equal(state.systemObjects.has(99), false, 'missing parent creates nothing');
  void movieChild;
});
