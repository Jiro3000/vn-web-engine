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

// PE-pinned + runtime boundary contracts for the NEXT 25 highest-call
// entries in docs/siglus/verification-ledger.json with unit_tested=false
// and classification engine_semantic (not platform_boundary), sorted by
// corpusUsage.totalCalls descending, after the 25 entries consumed by
// tests/siglus-high-call-batch2.test.mjs (ledger ranks 1-25):
//
//   cmd:65.1.2.-1.*.93.-1.*.24              excall child width query
//                                           (JT[24]=0x55a987 -> leaf
//                                           0x5ff3a0 at 0x55a9ad form 1 /
//                                           0x55a9c2 form 0)
//   prop:83.2097152012                      cur_call declared local 12
//                                           (0x54ce20 owner mask 0xff000000
//                                           at 0x54cede, cmp 0x7d000000 at
//                                           0x54cee3, stride 0x16c at
//                                           0x54cf10, vector +0x144, call
//                                           0x680060 at 0x54cf1c)
//   prop:38.2.-1.*.93.-1.*.1                front child pattern (+0x374
//                                           via setter 0x5ff2c0 at
//                                           0x55958c, JT[1]=0x559561)
//   prop:83.2097152011                      cur_call declared local 11
//   cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.38 excall grandchild create
//                                           (JT[38]=0x55abed -> init
//                                           0x5f5010, load 0x5fa4b0,
//                                           patno 0x5ff2c0)
//   cmd:72                                  face clear (JT[72]=0x5516ca
//                                           stores mwnd member 0x16 at
//                                           0x5516d0, joins tail 0x5513a6
//                                           -> mwnd dispatcher 0x553e80,
//                                           JT[27]=0x554fe8 -> leaf
//                                           0x5e9e80 at 0x554fea)
//   prop:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.1 excall grandchild pattern
//   cmd:45.0                                se.play (global JT[45]=
//                                           0x550790 -> receiver
//                                           [0xae1a70]+0x304 -> SE
//                                           dispatcher 0x564e00, member
//                                           0/9 leaf 0x60efe0 at
//                                           0x564f85)
//   prop:38.2.-1.*.93.-1.*.4                front child y (+0x3dc,
//                                           JT[4]=0x559666)
//   cmd:38.2.-1.*.93.-1.*.72.0               front child tr_eve.set
//                                           (JT[72]=0x55a67e, +0x7a8 ->
//                                           intEvent leaf 0x55db90)
//   cmd:37.2.-1.*.93.3                      back child count (object
//                                           JT[93]=0x55c8a6 detour:
//                                           receiver [esi+0x13a0] ->
//                                           0x559200 at 0x55c8be; member
//                                           3 at 0x559315 returns the
//                                           vector size via 0x682ea0)
//   cmd:53.-1.*.2                           frame_action_ch end
//                                           (dispatcher 0x560440 member
//                                           -1 -> channel -> leaf
//                                           0x560590 at 0x5604ab; leaf
//                                           member 2 at 0x5607bf ->
//                                           end call 0x5cfff0 at
//                                           0x5607c8)
//   cmd:3                                   return to scene/entry
//                                           (JT[3]=0x550b7c: form 0 ->
//                                           leaf 0x66c9a0 at 0x550b87,
//                                           forms 1/2 resolve at
//                                           0x6a5140 then leaf 0x66b3d0
//                                           with slot0/slot1)
//   cmd:37.2.-1.*.68.0                      back scale_y_eve.set
//                                           (JT[68]=0x55a49d, +0x564 ->
//                                           0x55db90)
//   cmd:37.2.-1.*.67.0                      back scale_x_eve.set
//                                           (JT[67]=0x55a478, +0x538 ->
//                                           0x55db90)
//   cmd:8                                   select message window
//                                           (JT[8]=0x5512aa: form 0
//                                           rep-movsd 0x20 dwords from
//                                           +0x24 to [0xae1a84]+0x164,
//                                           form 1 builds the element via
//                                           0x54f880 at 0x5512e6 then
//                                           copies the same 128 bytes)
//   prop:65.0.-1.*.2.-1.*.93.-1.*.54.-1.*   excall[0] child x_rep list
//                                           (JT[54]=0x5596ce: receiver
//                                           [esi+0x9dc] -> leaf 0x55d9f0
//                                           at 0x5596e0)
//   cmd:93                                  next_msg (JT[93]=0x551540
//                                           stores mwnd member 0x1d at
//                                           0x551546 -> tail 0x5513a6 ->
//                                           mwnd JT[34]=0x554a2a -> leaf
//                                           0x5ea320 at 0x554a2c)
//   cmd:38.2.-1.*.52.1                      front frame_action start
//                                           (JT[52]=0x55c352, +0xea4 ->
//                                           leaf 0x560590, op1 at
//                                           0x5605d7)
//   cmd:95                                  async message block
//                                           (JT[95]=0x551531 stores mwnd
//                                           member 0x1f at 0x551537 ->
//                                           tail 0x5513a6 -> mwnd
//                                           JT[36]=0x554a19 sets byte
//                                           [0xae1a84]+0x377 = 1 at
//                                           0x554a1e)
//   prop:29.-1.*                            F intlist element (bound
//                                           leaf 0x560da0: `js` at
//                                           0x560de7, count sar 2 at
//                                           0x560df7, `jle` at 0x560dfc)
//   prop:65.0.-1.*.2.-1.*.93.-1.*.1         excall[0] child pattern
//                                           (stagePath [65,0,-1,1,...] ->
//                                           [65,1,...] at 0x337 in
//                                           object-properties.ts; native
//                                           routing 0x54d0cc)
//   cmd:38.2.-1.*.93.-1.*.24                front child width query
//   cmd:38.2.-1.*.93.-1.*.25                front child height query
//                                           (JT[25]=0x55a9d3 -> leaf
//                                           0x5ff5c0)
//   prop:65.1.2.-1.*.93.-1.*.21             excall child clip rect[3]
//                                           (+0x6a0 raw dword,
//                                           JT[21]=0x559c26)
//
// All verified against raw x86 in anemoi SiglusEngine.exe 1.1.141.3
// (`/usr/bin/objdump -d --x86-asm-syntax=intel`, SHA-256 checked before
// any PE read; the binary is never executed). Global dispatcher bound
// 0xbd (`cmp eax,0xbd` at 0x54fceb) and table 0x551e5c (`jmp [4*eax +
// 0x551e5c]` at 0x54fcf6); object dispatcher bound 0xc1 at 0x559468 and
// table 0x55ca08 at 0x559476; mwnd dispatcher bias 5 / bound 0x5b at
// 0x553efc/0x553eff and table 0x555520 at 0x553f08.
//
// cmd:93 / cmd:95 runtime note: the TS router treats both as no-op
// breaks (command-router.ts cases 93/95) because the native mwnd-29
// next_msg advance (leaf 0x5ea320) and the mwnd-31 async byte set
// ([0xae1a84]+0x377 = 1, tested by the reveal gate at 0x65a79e) are
// performed by the text-opcode / scene-runner path in the web player,
// not by this dispatch. The runtime tests pin that boundary contract
// (return 0, no state mutation); the PE pins above cite the exact
// native chains, mirroring the cmd:84 note in batch 2.
//
// No native discrepancy was found in this slice: every runtime case
// below matched the disassembled handler (raw dword fields, intEvent
// unclamped stores, child-count vector size, declared-local stride
// indexing, F-list bounds, return-to-scene forms).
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
  'PE: global dispatcher bound/table and JT[3/8/45/72/93/95] handlers (cmd:3 cmd:8 cmd:45.0 cmd:72 cmd:93 cmd:95)',
  {skip: optional},
  () => {
    const {bodyHash, byte, callTarget, operand, u32} = openAnemoi();
    // Global dispatcher 0x54fc20: `cmp eax,0xbd` at 0x54fceb (imm at
    // 0x54fcec), `jmp [4*eax+0x551e5c]` at 0x54fcf6 (disp at 0x54fcf9).
    assert.equal(u32(0x54fcec), 0xbd, 'global bound imm at 0x54fceb');
    const globalTable = operand(0x54fcf9, 0x551e5c);
    const globalSlots = new Map([
      [3, 0x550b7c],
      [8, 0x5512aa],
      [45, 0x550790],
      [72, 0x5516ca],
      [93, 0x551540],
      [95, 0x551531],
    ]);
    for (const [index, target] of globalSlots) {
      assert.equal(u32(globalTable + index * 4), target, 'global JT[' + index + ']');
    }
    // cmd:3 return (0x550b7c..0x550be9): form 0 (`test ecx,ecx` at
    // 0x550b7c) calls leaf 0x66c9a0 at 0x550b87 with push 1 / push 0;
    // form 1 (`cmp ecx,1` at 0x550b94, imm at 0x550b96) and form 2
    // (`cmp ecx,2` at 0x550bb9, imm at 0x550bbb) resolve the scene via
    // 0x6a5140 at 0x550ba6/0x550bcf and call 0x66b3d0 with edx=0 (form 1,
    // call at 0x550baf) or edx=[slot0+0x16c] (form 2, disp at 0x550bdb,
    // call at 0x550bdf). All forms join the success tail 0x551e30.
    assert.equal(
      bodyHash(0x550b7c, 0x6d),
      'c2b4e849886d2708b7609f3db2e740a4a7345d7096f80108150b40be688b8527',
    );
    assert.equal(byte(0x550b96), 1, 'cmd:3 form-1 cmp imm at 0x550b94');
    assert.equal(byte(0x550bbb), 2, 'cmd:3 form-2 cmp imm at 0x550bb9');
    assert.equal(callTarget(0x550b87), 0x66c9a0, 'cmd:3 form-0 leaf call at 0x550b87');
    assert.equal(callTarget(0x550ba6), 0x6a5140, 'cmd:3 form-1 resolve call at 0x550ba6');
    assert.equal(callTarget(0x550baf), 0x66b3d0, 'cmd:3 form-1 leaf call at 0x550baf');
    assert.equal(callTarget(0x550bcf), 0x6a5140, 'cmd:3 form-2 resolve call at 0x550bcf');
    assert.equal(u32(0x550bdb), 0x16c, 'cmd:3 form-2 entry disp at 0x550bd9');
    assert.equal(callTarget(0x550bdf), 0x66b3d0, 'cmd:3 form-2 leaf call at 0x550bdf');
    // cmd:8 select window: form 0 (0x5512aa..0x5512cc) copies 0x20 dwords
    // (`mov ecx,0x20` imm at 0x5512b2, `rep movsd` at 0x5512c5) from
    // [arg+0x24] (imm8 at 0x5512be) to [0xae1a84]+0x164 (disp at
    // 0x5512c1); form 1 (`cmp ecx,1` at 0x5512cc, imm at 0x5512ce,
    // 0x5512cc..0x551305) builds the window element via 0x54f880 at
    // 0x5512e6 (pushes 0x26 / 3 / 1 / slot0) and copies the same struct.
    assert.equal(
      bodyHash(0x5512aa, 0x22),
      '9ad3ac8a707bb87cad96b374db98bb3aadb9ba2ce2e40a83d5a9a80ee4821959',
    );
    assert.equal(
      bodyHash(0x5512cc, 0x39),
      '363fc9c796006d456712d3a0d75acf1647f9791e75b1bd504c64c7094f6976c8',
    );
    assert.equal(u32(0x5512b2), 0x20, 'cmd:8 copy count imm at 0x5512b1');
    assert.equal(byte(0x5512be), 0x24, 'cmd:8 form-0 source disp at 0x5512bc');
    assert.equal(u32(0x5512c1), 0x164, 'cmd:8 current-window disp at 0x5512bf');
    assert.equal(byte(0x5512ce), 1, 'cmd:8 form-1 cmp imm at 0x5512cc');
    assert.equal(callTarget(0x5512e6), 0x54f880, 'cmd:8 form-1 builder call at 0x5512e6');
    // cmd:45 root (0x550790..0x5507af): receiver [0xae1a70]+0x304
    // (global operand at 0x550792, disp 0x304 at 0x55079e) into the SE
    // dispatcher 0x564e00 at 0x5507a2.
    assert.equal(
      bodyHash(0x550790, 0x1f),
      'c3c2cfd947a93e555a942d26c5fbb84727de776ef54a5d2875d3261443937e93',
    );
    assert.equal(operand(0x550792, 0xae1a70), 0xae1a70, 'cmd:45 receiver global at 0x550790');
    assert.equal(u32(0x55079e), 0x304, 'cmd:45 SE receiver disp at 0x55079c');
    assert.equal(callTarget(0x5507a2), 0x564e00, 'cmd:45 SE dispatcher call at 0x5507a2');
    // cmd:72 / cmd:93 / cmd:95 store the mwnd member and join the shared
    // tail 0x5513a6: [ebp-0x26c] = 0x16 / 0x1d / 0x1f respectively.
    for (const [va, member, name] of [
      [0x5516ca, 0x16, 'cmd:72'],
      [0x551540, 0x1d, 'cmd:93'],
      [0x551531, 0x1f, 'cmd:95'],
    ]) {
      assert.equal(u32(va + 6), member, name + ' mwnd member imm at 0x' + va.toString(16));
      assert.equal(
        callTarget(va + 10),
        0x5513a6,
        name + ' tail jmp at 0x' + (va + 10).toString(16),
      );
    }
    assert.equal(
      bodyHash(0x5516ca, 0xf),
      '5afe316345a033d7c4065dee71e13819aa98efe53de2312ed708c02c41ea923d',
    );
    assert.equal(
      bodyHash(0x551540, 0xf),
      '939e1c303a6191092fa031b46ff55e39cb7b2f2959cbe0aadfbf5332e89c727f',
    );
    assert.equal(
      bodyHash(0x551531, 0xf),
      '32cbb91c40eb01afa137bf2157b88924a323b6f358055dafbdd378ce66437e9d',
    );
  },
);

test(
  'PE: mwnd members 22/29/31 handlers behind cmd:72/93/95 (cmd:72 cmd:93 cmd:95)',
  {
    skip: optional,
  },
  () => {
    const {bodyHash, byte, callTarget, operand, u32} = openAnemoi();
    // MWND dispatcher 0x553e80: `add eax,5` at 0x553efc (imm8 at
    // 0x553efe), `cmp eax,0x5b` at 0x553eff (imm8 at 0x553f01),
    // `jmp [4*eax+0x555520]` at 0x553f08 (disp at 0x553f0b).
    assert.equal(byte(0x553efe), 5, 'mwnd index bias imm at 0x553efc');
    assert.equal(byte(0x553f01), 0x5b, 'mwnd bound imm8 at 0x553eff');
    const mwndTable = operand(0x553f0b, 0x555520);
    assert.equal(u32(mwndTable + 27 * 4), 0x554fe8, 'mwnd JT[27] (member 22)');
    assert.equal(u32(mwndTable + 34 * 4), 0x554a2a, 'mwnd JT[34] (member 29)');
    assert.equal(u32(mwndTable + 36 * 4), 0x554a19, 'mwnd JT[36] (member 31)');
    // Member 22 (0x554fe8): `mov ecx,esi` then clear-face leaf 0x5e9e80 at
    // 0x554fea, success tail 0x5554f1.
    assert.equal(
      bodyHash(0x554fe8, 0xc),
      'ceab3ebe3f2899cd728e9c636c58bb2a762ccf8207bc52609c70495c0cf7a357',
    );
    assert.equal(callTarget(0x554fea), 0x5e9e80, 'mwnd22 leaf call at 0x554fea');
    // Member 29 (0x554a2a): next_msg leaf 0x5ea320 at 0x554a2c.
    assert.equal(
      bodyHash(0x554a2a, 0xc),
      'eff5a7f39a7dd0786e30f81d778bf987af03e334893dc7e9f7a2128b8891befd',
    );
    assert.equal(callTarget(0x554a2c), 0x5ea320, 'mwnd29 leaf call at 0x554a2c');
    // Member 31 (0x554a19): `mov byte [0xae1a84 + 0x377],1` — global
    // operand at 0x554a1a, disp 0x377 at 0x554a20, imm8 1 at 0x554a24
    // (the async-mode byte tested by the reveal gate at 0x65a79e).
    assert.equal(
      bodyHash(0x554a19, 0x11),
      'e361eb7eab7638b626c5ecba5be1b90cb7c6d212afc7a7b7d288852048d7eb2d',
    );
    assert.equal(operand(0x554a1a, 0xae1a84), 0xae1a84, 'mwnd31 global at 0x554a19');
    assert.equal(u32(0x554a20), 0x377, 'mwnd31 async disp at 0x554a1e');
    assert.equal(byte(0x554a24), 1, 'mwnd31 async imm at 0x554a1e');
  },
);

test(
  'PE: object dispatcher JT[1/4/21/24/38/52/54/67/68/72/93] and handler bodies (prop:38.2.-1.*.93.-1.*.1 prop:38.2.-1.*.93.-1.*.4 prop:65.1.2.-1.*.93.-1.*.21 cmd:65.1.2.-1.*.93.-1.*.24 cmd:38.2.-1.*.93.-1.*.24 cmd:38.2.-1.*.93.-1.*.25 cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.38 cmd:38.2.-1.*.52.1 prop:65.0.-1.*.2.-1.*.93.-1.*.54.-1.* cmd:37.2.-1.*.67.0 cmd:37.2.-1.*.68.0 cmd:38.2.-1.*.93.-1.*.72.0 cmd:37.2.-1.*.93.3)',
  {skip: optional},
  () => {
    const {bodyHash, callTarget, operand, u32} = openAnemoi();
    // Dispatcher 0x5593a0: `cmp [ecx],0xc1` at 0x559468 (imm dword at
    // 0x55946a), `jmp [4*edx+0x55ca08]` at 0x559476 (disp at 0x559479).
    assert.equal(u32(0x55946a), 0xc1, 'object bound imm at 0x559468');
    const objectTable = operand(0x559479, 0x55ca08);
    const objectSlots = new Map([
      [1, 0x559561],
      [4, 0x559666],
      [21, 0x559c26],
      [24, 0x55a987],
      [38, 0x55abed],
      [52, 0x55c352],
      [54, 0x5596ce],
      [67, 0x55a478],
      [68, 0x55a49d],
      [72, 0x55a67e],
      [93, 0x55c8a6],
    ]);
    for (const [index, target] of objectSlots) {
      assert.equal(u32(objectTable + index * 4), target, 'object JT[' + index + ']');
    }
    // Prop 1 (pattern): get [esi+0x374] (disp at 0x55956d, int-ret call
    // at 0x559571); set form 1 calls setter 0x5ff2c0 at 0x55958c.
    assert.equal(
      bodyHash(0x559561, 0x35),
      'bcf9f87634bd691292e5e2b9c2e639fb75e25add3f2c245f05b82e0afa6ebab6',
    );
    assert.equal(u32(0x55956d), 0x374, 'prop 1 get disp at 0x55956b');
    assert.equal(callTarget(0x559571), 0x682ea0, 'prop 1 get call at 0x559571');
    assert.equal(callTarget(0x55958c), 0x5ff2c0, 'prop 1 setter call at 0x55958c');
    // Prop 4 (y): get/set raw dword [esi+0x3dc] at 0x559670/0x55968f.
    assert.equal(
      bodyHash(0x559666, 0x34),
      '4584977b1f6d882ba97c65e5e2e9f388998d9a7fb3107b2c70423e1c79f5efb5',
    );
    assert.equal(u32(0x559672), 0x3dc, 'prop 4 get disp at 0x559670');
    assert.equal(u32(0x559691), 0x3dc, 'prop 4 set disp at 0x55968f');
    // Prop 21 (clip rect[3]): get [esi+0x6a0] (disp at 0x559c32, int-ret
    // call at 0x559c36); raw setter store [esi+0x6a0] at 0x559c4f (disp
    // at 0x559c51). Form 0 = get, 1 = set, other forms fall to success.
    assert.equal(
      bodyHash(0x559c26, 0x34),
      '7a88ba463e0c493cc7e803fd3826d78cbb7b1494c4c8be5d1478c4d4c0ab6855',
    );
    assert.equal(u32(0x559c32), 0x6a0, 'prop 21 get disp at 0x559c30');
    assert.equal(callTarget(0x559c36), 0x682ea0, 'prop 21 get call at 0x559c36');
    assert.equal(u32(0x559c51), 0x6a0, 'prop 21 set disp at 0x559c4f');
    // Cmd 24 (width query, 0x55a987..0x55a9d3): form 0 pushes 0 -> leaf
    // 0x5ff3a0 at 0x55a9c2, form 1 pushes slot0 -> leaf at 0x55a9ad,
    // other forms return 0 at 0x55a997.
    assert.equal(
      bodyHash(0x55a987, 0x4c),
      '5010cb4134d2241038d02d5205c0b66761ad843cb070b70a9604b9a8ffaeea86',
    );
    assert.equal(callTarget(0x55a9ad), 0x5ff3a0, 'cmd 24 form-1 leaf call at 0x55a9ad');
    assert.equal(callTarget(0x55a9c2), 0x5ff3a0, 'cmd 24 form-0 leaf call at 0x55a9c2');
    // Prop 54 (x_rep list, 0x5596ce): `lea ecx,[esi+0x9dc]` (disp at
    // 0x5596dc) into the bound-list leaf 0x55d9f0 at 0x5596e0.
    assert.equal(
      bodyHash(0x5596ce, 0x1f),
      '16c62c3ab48d993ab04918f03d61ee30c86b8ae69fa2d844b54a6657613fcebb',
    );
    assert.equal(u32(0x5596dc), 0x9dc, 'prop 54 list disp at 0x5596da');
    assert.equal(callTarget(0x5596e0), 0x55d9f0, 'prop 54 leaf call at 0x5596e0');
    // Cmd 38 (create, 0x55abed..0x55acd6): init(1) call 0x5f5010 at
    // 0x55ac0d, graphic load 0x5fa4b0 at 0x55ac5f, patno setter
    // 0x5ff2c0 at 0x55ac84.
    assert.equal(
      bodyHash(0x55abed, 0xe9),
      'e389851b2685d3d4ae53bbf18f7a3e4704b670401b89caf80fa86b60146fbe36',
    );
    assert.equal(callTarget(0x55ac0d), 0x5f5010, 'cmd 38 init call at 0x55ac0d');
    assert.equal(callTarget(0x55ac5f), 0x5fa4b0, 'cmd 38 load call at 0x55ac5f');
    assert.equal(callTarget(0x55ac84), 0x5ff2c0, 'cmd 38 patno call at 0x55ac84');
    // Cmd 52 (frame_action): `lea ecx,[esi+0xea4]` at 0x55c35e (disp at
    // 0x55c360) into leaf 0x560590 at 0x55c364.
    assert.equal(
      bodyHash(0x55c352, 0x1f),
      '1f7a432cbca714e7aabd094ad8bab13be6f6db46423161d4f4ccd2707576be25',
    );
    assert.equal(u32(0x55c360), 0xea4, 'cmd 52 receiver disp at 0x55c35e');
    assert.equal(callTarget(0x55c364), 0x560590, 'cmd 52 leaf call at 0x55c364');
    // 93 detour (0x55c8a6): `lea ecx,[esi+0x13a0]` (children receiver,
    // disp at 0x55c8ba) into the shared receiver 0x559200 at 0x55c8be.
    assert.equal(
      bodyHash(0x55c8a6, 0x25),
      '8072b25d68709d431701dc07c7866dcc961e2a002116116f63edf1f27e0d04ed',
    );
    assert.equal(u32(0x55c8ba), 0x13a0, 'cmd 93 children disp at 0x55c8b8');
    assert.equal(callTarget(0x55c8be), 0x559200, 'cmd 93 receiver call at 0x55c8be');
  },
);

test(
  'PE: intEvent channels 67/68/72 lea into leaf 0x55db90 (cmd:37.2.-1.*.67.0 cmd:37.2.-1.*.68.0 cmd:38.2.-1.*.93.-1.*.72.0)',
  {skip: optional},
  () => {
    const {bodyHash, callTarget, u32} = openAnemoi();
    const channels = new Map([
      [0x55a478, [0x538, 'ff9766e29fc3a91ed7dd869882ee9256eaac992007a3bf2155b5cb20135f93c2']],
      [0x55a49d, [0x564, 'ada5e6cb909637494357471f510ef875d19d91432516a88121564e30d959a7ed']],
      [0x55a67e, [0x7a8, 'c535e0e99bea47477b3a5c4a9ea7019f46fe2189f095288d4bfcf8c82dc27c91']],
    ]);
    for (const [va, [disp, hash]] of channels) {
      assert.equal(bodyHash(va, 0x25), hash, 'intEvent handler at 0x' + va.toString(16));
      assert.equal(u32(va + 0x14), disp, 'channel disp at 0x' + (va + 0x12).toString(16));
      assert.equal(callTarget(va + 0x18), 0x55db90, 'intEvent leaf call');
    }
  },
);

test(
  'PE: SE 0/9 leaf, frame_action_ch -1 routing and leaf member 2, children receiver member 3, F bound leaf, cur_call stride (cmd:45.0 cmd:53.-1.*.2 cmd:37.2.-1.*.93.3 prop:29.-1.* prop:83.2097152011 prop:83.2097152012)',
  {skip: optional},
  () => {
    const {bodyHash, byte, callTarget, u32} = openAnemoi();
    // SE dispatcher 0x564e00 member dispatch on eax=[argstruct]:
    // 0 (`je` at 0x564e46) and 9 (`cmp eax,9` at 0x564f77, imm at
    // 0x564f79) share the block at 0x564f7c pushing slot0 ([eax+8]) to
    // leaf 0x60efe0 at 0x564f85; member 5 instead calls 0x60ee80 at
    // 0x564e66.
    assert.equal(byte(0x564f79), 9, 'SE member-9 cmp imm at 0x564f77');
    assert.equal(
      bodyHash(0x564f7c, 0x13),
      '9d3160607a27869b34675fb084e8492dacbded3455cd9a1cf60c63ce56293f8c',
    );
    assert.equal(callTarget(0x564f85), 0x60efe0, 'SE 0/9 leaf call at 0x564f85');
    assert.equal(callTarget(0x564e66), 0x60ee80, 'SE member-5 leaf call at 0x564e66');
    // frame_action_ch dispatcher 0x560440: first element -1
    // (`cmp eax,-1` at 0x560488, imm8 at 0x56048a) resolves the channel
    // at 0x5619a0 and calls leaf 0x560590 at 0x5604ab; first element 2
    // (`cmp eax,2` at 0x560505, imm at 0x560507) is the distinct
    // cmd:53.2 channel-count query (vector size at +0xa4/+0xa8).
    assert.equal(byte(0x56048a), 0xff, 'FA dispatcher -1 cmp imm at 0x560488');
    assert.equal(callTarget(0x5604ab), 0x560590, 'FA channel leaf call at 0x5604ab');
    assert.equal(byte(0x560507), 2, 'FA cmd:53.2 count cmp imm at 0x560505');
    // FA leaf 0x560590 member 2 (end): `cmp eax,2` at 0x5607bf (imm at
    // 0x5607c1), `push 1` at 0x5607c4, end call 0x5cfff0 at 0x5607c8.
    assert.equal(
      bodyHash(0x5607bf, 0x13),
      '2b9dca439db43525359c652245f74a2c97ecd2b57d44bf299cd4a439c83e18e4',
    );
    assert.equal(byte(0x5607c1), 2, 'FA leaf end cmp imm at 0x5607bf');
    assert.equal(callTarget(0x5607c8), 0x5cfff0, 'FA leaf end call at 0x5607c8');
    // Children receiver 0x559200 member 3 (count): `cmp eax,3` at
    // 0x559315 (imm at 0x559317), size from [ecx+0xa8]-[ecx+0xa4]
    // (disps at 0x55931c/0x559322) >>2 times magic 0xf37b312b (imm at
    // 0x55932b), int-ret call 0x682ea0 at 0x55932f.
    assert.equal(
      bodyHash(0x559315, 0x21),
      '958dd2b5cdedc8bf88a52351095a080567d49c9081986047bc3df0c40748fffc',
    );
    assert.equal(byte(0x559317), 3, 'children receiver count cmp imm at 0x559315');
    assert.equal(u32(0x55931c), 0xa8, 'children count end disp at 0x55931a');
    assert.equal(u32(0x559322), 0xa4, 'children count begin disp at 0x559320');
    assert.equal(u32(0x55932b), 0xf37b312b, 'children count magic at 0x559329');
    assert.equal(callTarget(0x55932f), 0x682ea0, 'children count ret call at 0x55932f');
    // F-list bound leaf 0x560da0 (prop:29): negative index `js` at
    // 0x560de7 (rel8 at 0x560de8), count = ([esi+0xa4]-[esi+0xa0])>>2
    // (disps at 0x560deb/0x560df1, sar imm at 0x560df9), signed bound
    // `jle` at 0x560dfc when idx >= count (0x560dfa cmp).
    assert.equal(
      bodyHash(0x560de0, 0x26),
      'db5e0ef152275cb16c39a4f0e71c3b4bb2a31e3365ba9210a3edd741e44a9159',
    );
    assert.equal(u32(0x560deb), 0xa4, 'F bound end disp at 0x560de9');
    assert.equal(u32(0x560df1), 0xa0, 'F bound begin disp at 0x560def');
    assert.equal(byte(0x560df9), 2, 'F bound count sar imm at 0x560df7');
    assert.equal(byte(0x560dfc), 0x7e, 'F bound jle opcode at 0x560dfc');
    // cur_call dispatcher 0x54ce20 declared-local path (slots 11/12 use
    // the same stride math as slots 0-7 in batch 2): owner mask
    // 0xff000000 at 0x54cede, cmp 0x7d000000 at 0x54cee3, stride 0x16c
    // (`imul` imm at 0x54cf12), vector +0x144 (disp at 0x54cf18), call
    // 0x680060 at 0x54cf1c.
    assert.equal(u32(0x54cedf), 0xff000000, 'cur_call owner mask at 0x54cede');
    assert.equal(u32(0x54cee4), 0x7d000000, 'cur_call owner cmp at 0x54cee3');
    assert.equal(u32(0x54cf12), 0x16c, 'cur_call declaration stride at 0x54cf10');
    assert.equal(u32(0x54cf18), 0x144, 'cur_call declaration vector disp at 0x54cf16');
    assert.equal(callTarget(0x54cf1c), 0x680060, 'declared-local call at 0x54cf1c');
  },
);

// --- Runtime harnesses -------------------------------------------------------

function makeRouterState(overrides = {}) {
  const calls = [];
  const faEnds = [];
  const state = {
    calls,
    faEnds,
    usesLegacyIncludes: false,
    stagePath: (path) => path,
    display: {
      messageWindow: 0,
      selectMessageWindow: (n) => calls.push(['selectMessageWindow', n]),
      clearFace: () => calls.push(['clearFace']),
    },
    saveTitle: 'orig-title',
    lastSelectionMessage: 'sel-msg-1',
    messageFaces: new Map([[3, new Map([[9, {}]])]]),
    messagePointerAction: undefined,
    messagePointerChanged: false,
    renderMessageObjects: async () => calls.push(['renderMessageObjects']),
    playSystemSound: async (id) => calls.push(['playSystemSound', id]),
    endFrameAction: async (path) => faEnds.push([...path]),
    isFrameActionEnding: (path) => {
      faEnds.push(['ending', ...path]);
      return 1;
    },
    unhandledCommands: new Map(),
    recordUnhandled: (bucket, path) => calls.push(['recordUnhandled', [...path]]),
    appendHistory: (entry) => calls.push(['appendHistory', entry]),
    beginMessage: () => calls.push(['beginMessage']),
    ...overrides,
  };
  return state;
}

const routerCmd = (state, path, args = [], extra = {}) =>
  siglusDispatchCommand(state, {path, args, named: [], scene: 't', line: 0, ...extra});

// --- cmd:8 / cmd:72 / cmd:93 / cmd:95 / cmd:45.0 ------------------------------

test('cmd:8 stores the selected message window, flags message objects dirty and renders', async () => {
  const state = makeRouterState();
  state.display = {
    messageWindow: 0,
    selectMessageWindow: (n) => state.calls.push(['selectMessageWindow', n]),
    clearFace: () => state.calls.push(['clearFace']),
  };
  assert.equal(await routerCmd(state, [8], [2]), 0);
  assert.deepEqual(state.calls, [['selectMessageWindow', 2], ['renderMessageObjects']]);
  assert.equal(state.messageObjectsDirty, true, 'window switch invalidates message objects');
  // Form 0 (no argument) selects window 0 in the TS form (native form 0
  // copies a ready-made 128-byte window element; the VM supplies the
  // index form in web paths).
  state.calls.length = 0;
  state.messageObjectsDirty = false;
  assert.equal(await routerCmd(state, [8], []), 0);
  assert.deepEqual(state.calls[0], ['selectMessageWindow', 0], 'missing arg reads window 0');
  assert.equal(state.messageObjectsDirty, true);
});

test('cmd:72 clears the current window faces only', async () => {
  const state = makeRouterState();
  state.display.messageWindow = 3;
  state.messageFaces.set(4, new Map([[1, {}]]));
  assert.equal(await routerCmd(state, [72]), 0);
  assert.equal(state.messageFaces.has(3), false, 'current window faces dropped (mwnd22 leaf)');
  assert.equal(state.messageFaces.has(4), true, 'other windows keep their faces');
  assert.deepEqual(state.calls, [['clearFace']], 'display face layer cleared exactly once');
  assert.equal(await routerCmd(state, [72], [99]), 0, 'args are ignored by the mwnd22 leaf');
  assert.equal(state.calls.length, 2, 'second clear still only touches the face layer');
});

test('cmd:93 cmd:95 message-block boundaries are router no-ops returning 0', async () => {
  const state = makeRouterState();
  assert.equal(await routerCmd(state, [93]), 0, 'next_msg boundary returns success');
  assert.equal(await routerCmd(state, [95]), 0, 'async block boundary returns success');
  assert.equal(await routerCmd(state, [93], ['ignored', 5]), 0);
  assert.equal(await routerCmd(state, [95], [1]), 0, 'args are ignored natively');
  assert.deepEqual(state.calls, [], 'dispatch never begins/clears messages at the boundary');
  assert.equal(state.saveTitle, 'orig-title', 'no state mutation at the boundary');
  assert.equal(state.lastSelectionMessage, 'sel-msg-1');
  assert.equal(state.messageFaces.has(3), true, 'faces untouched by 93/95');
});

test('cmd:45.0 cmd:45.9 se play forwards the system-sound id (shared leaf 0x60efe0)', async () => {
  const state = makeRouterState();
  assert.equal(await routerCmd(state, [45, 0], [7]), 0);
  assert.deepEqual(state.calls, [['playSystemSound', 7]], 'member 0 plays the id (0x564f85 leaf)');
  assert.equal(await routerCmd(state, [45, 9], [3]), 0);
  assert.deepEqual(
    state.calls.at(-1),
    ['playSystemSound', 3],
    'member 9 shares the 0/9 leaf block',
  );
  assert.equal(await routerCmd(state, [45, 0], []), 0);
  assert.deepEqual(state.calls.at(-1), ['playSystemSound', 0], 'missing arg reads id 0');
  assert.equal(await routerCmd(state, [45, 0], [-2]), 0);
  assert.deepEqual(state.calls.at(-1), ['playSystemSound', -2], 'negative id forwarded raw');
  assert.equal(state.calls.length, 4, 'exactly one play per dispatch');
});

// --- cmd:53.-1.*.2 (frame_action_ch end) --------------------------------------

test('cmd:53.-1.*.2 frame_action_ch end ends the channel and clears a matching pointer action', async () => {
  const state = makeRouterState();
  state.messagePointerAction = {channel: 5, scene: 't', command: 't_mwnd_btn_check'};
  state.messagePointerChanged = true;
  assert.equal(await routerCmd(state, [53, -1, 5, 2]), 0);
  assert.deepEqual(
    state.faEnds,
    [[53, -1, 5]],
    'channel end forwarded on the faPath (leaf 0x560590)',
  );
  assert.equal(state.messagePointerAction, undefined, 'matching pointer channel cleared');
  assert.equal(state.messagePointerChanged, false);
  // Non-matching channel: end still runs, pointer action preserved.
  state.messagePointerAction = {channel: 5, scene: 't', command: 't_mwnd_btn_check'};
  state.messagePointerChanged = true;
  assert.equal(await routerCmd(state, [53, -1, 6, 2]), 0);
  assert.deepEqual(state.faEnds.at(-1), [53, -1, 6]);
  assert.equal(state.messagePointerAction?.channel, 5, 'other channel leaves the pointer alone');
  assert.equal(state.messagePointerChanged, true);
  // Sibling end-check (member 4) forwards without ending.
  assert.equal(await routerCmd(state, [53, -1, 5, 4]), 1);
  assert.deepEqual(state.faEnds.at(-1), ['ending', 53, -1, 5]);
});

// --- VM harness (shared with batch 1/2 encoding) -------------------------------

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

function makeVm(scenesByName, sceneNames, options = {}) {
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
        if (p[0] === 83 || p[0] === 29) return undefined; // VM owns cur_call and F storage
        const key = p.join('.');
        if (v !== undefined) props.set(key, v);
        return props.get(key);
      },
      message: () => {},
      trace: () => {},
    },
    new AbortController().signal,
    options.menu,
    options.flagCounts,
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

const vmStoreInt = (slot, value) => [
  ...vmElm(25, -1, slot),
  ...vmPushInt(value),
  0x20,
  ...vmI32(13),
  ...vmI32(10),
  ...vmI32(1),
];

// --- cmd:3 (return to scene/entry) ---------------------------------------------

test('cmd:3 returns to the menu scene, or to the named scene/entry for the arg forms', async () => {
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
  // Form 0 (no args): native leaf 0x66c9a0 with menu defaults.
  const main0 = vmScene('main', [...vmElm(3), ...vmCmd(0, [], [], 0), 0x16]);
  const run0 = makeVm({main: main0, menu, other}, ['main', 'menu', 'other'], options);
  await run0.vm.run('main', 0);
  assert.equal(run0.props.get('25.-1.0'), 111, 'form 0 lands on menu entry 1');
  assert.deepEqual(run0.commandPaths, [], 'cmd:3 is handled by the VM, never the host');
  // Form 2 (scene, entry): resolve 0x6a5140 then leaf 0x66b3d0 with the
  // slot1 entry dword (0x16c at 0x550bd9).
  const main2 = vmScene(
    'main',
    [...vmElm(3), ...vmPushStr(0), ...vmPushInt(1), ...vmCmd(0, [20, 10], [], 0), 0x16],
    ['other'],
  );
  const run2 = makeVm({main: main2, menu, other}, ['main', 'menu', 'other'], options);
  await run2.vm.run('main', 0);
  assert.equal(run2.props.get('25.-1.0'), 222, 'form 2 lands on other entry 1');
  assert.deepEqual(run2.commandPaths, []);
  // Form 1 (scene only): entry defaults to 0 (edx=0 at 0x550bab).
  const main1 = vmScene(
    'main',
    [...vmElm(3), ...vmPushStr(0), ...vmCmd(0, [20], [], 0), 0x16],
    ['other'],
  );
  const run1 = makeVm({main: main1, menu, other}, ['main', 'menu', 'other'], options);
  await run1.vm.run('main', 0);
  assert.equal(run1.props.get('25.-1.0'), 333, 'form 1 lands on other entry 0');
  assert.deepEqual(run1.commandPaths, []);
});

// --- prop:83.2097152011 / prop:83.2097152012 (declared locals 11/12) ------------

test('prop:83.2097152011 prop:83.2097152012 cur_call declared locals 11/12 round-trip by declaration index', async () => {
  const CALL = 125 << 24;
  assert.equal(CALL | 11, 2097152011, 'slot 11 element encoding (owner 0x7d)');
  assert.equal(CALL | 12, 2097152012, 'slot 12 element encoding (owner 0x7d)');
  const code = [];
  // Declaration i lands at index i in the native vector (stride 0x16c at
  // 0x54cf10): filler int scalars 0..10, slot 11 intlist of size 4,
  // slot 12 string scalar.
  for (let i = 0; i <= 10; i++) code.push(0x07, ...vmI32(10), ...vmI32(i));
  code.push(...vmPushInt(4), 0x07, ...vmI32(11), ...vmI32(11));
  code.push(0x07, ...vmI32(20), ...vmI32(12));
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
  readInto(0, [83, CALL | 11, -1, 0]);
  readInto(1, [83, CALL | 12], 20);
  assign([83, CALL | 11, -1, 3], vmPushInt(313), 10);
  assign([83, CALL | 12], vmPushStr(0), 20);
  assign([83, CALL | 11, -1, 0], vmPushInt(-11), 10);
  // Out of the declared size 4: the bound leaf rejects the store.
  assign([83, CALL | 11, -1, 4], vmPushInt(999), 10);
  readInto(2, [83, CALL | 11, -1, 3]);
  readInto(3, [83, CALL | 12], 20);
  readInto(4, [83, CALL | 11, -1, 0]);
  readInto(5, [83, CALL | 11, -1, 4]);
  code.push(
    ...vmElm(25, -1, 6),
    ...vmElm(83, CALL | 11, 9),
    ...vmCmd(0, [], [], 10),
    0x20,
    ...vmI32(13),
    ...vmI32(10),
    ...vmI32(1),
  );
  code.push(0x16);
  const scene = vmScene('test', code, ['twelve-string']);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  assert.equal(props.get('25.-1.0'), 0, 'slot 11 intlist element default');
  assert.equal(props.get('25.-1.1'), '', 'slot 12 string default');
  assert.equal(props.get('25.-1.2'), 313, 'slot 11 element 3 round-trips by index 11');
  assert.equal(props.get('25.-1.3'), 'twelve-string', 'slot 12 string round-trips');
  assert.equal(props.get('25.-1.4'), -11, 'slot 11 element 0 stored independently');
  assert.equal(props.get('25.-1.5'), 0, 'slot 11 element 4 is out of the declared size');
  assert.equal(props.get('25.-1.6'), 4, 'slot 11 member 9 reports the declared size');
});

// --- prop:29.-1.* (F intlist) -----------------------------------------------------

test('prop:29.-1.* F elements are bounded by FLAG.CNT with get_size and clear', async () => {
  const code = [];
  const assign = (path, bytes, form = 10) => {
    code.push(...vmElm(...path), ...bytes, 0x20, ...vmI32(13), ...vmI32(form), ...vmI32(1));
  };
  const readInto = (slot, path) => {
    code.push(
      ...vmElm(25, -1, slot),
      ...vmElm(...path),
      0x05,
      0x20,
      ...vmI32(13),
      ...vmI32(10),
      ...vmI32(1),
    );
  };
  const execInto = (slot, path) => {
    code.push(
      ...vmElm(25, -1, slot),
      ...vmElm(...path),
      ...vmCmd(0, [], [], 10),
      0x20,
      ...vmI32(13),
      ...vmI32(10),
      ...vmI32(1),
    );
  };
  assign([29, -1, 2], vmPushInt(77));
  assign([29, -1, 0], vmPushInt(5));
  assign([29, -1, 4], vmPushInt(99)); // idx == FLAG.CNT (4): bound leaf rejects
  assign([29, -1, -1], vmPushInt(66)); // negative index: `js` at 0x560de7 rejects
  readInto(0, [29, -1, 2]);
  readInto(1, [29, -1, 4]);
  readInto(2, [29, -1, 0]);
  execInto(3, [29, 9]); // get_size
  execInto(4, [29, 10]); // clear all F elements
  readInto(5, [29, -1, 2]);
  code.push(0x16);
  const scene = vmScene('test', code);
  const {vm, props} = makeVm({test: scene}, ['test'], {
    flagCounts: {flag: 4, globalFlag: 7, callFlag: 50},
  });
  await vm.run('test', 0);
  assert.equal(props.get('25.-1.0'), 77, 'F[2] round-trips');
  assert.equal(props.get('25.-1.1'), 0, 'F[4] is out of bounds at FLAG.CNT=4 (jle at 0x560dfc)');
  assert.equal(props.get('25.-1.2'), 5, 'F[0] stored independently');
  assert.equal(props.get('25.-1.3'), 4, 'member 9 reports FLAG.CNT, not GLOBAL_FLAG.CNT');
  assert.equal(props.get('25.-1.4'), 0, 'member 10 clear returns success');
  assert.equal(props.get('25.-1.5'), 0, 'cleared F[2] reads default');
});

// --- Object harnesses ----------------------------------------------------------

function makeObjectState(overrides = {}) {
  const graphicCalls = [];
  const delayCalls = [];
  const faCalls = [];
  let renders = 0;
  const state = {
    game: {config: new Map([['OBJECT.CNT', '64']]), saveKey: 'batch3-test'},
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

// Runtime entry points receive the stagePath-resolved path (native excall
// routing at 0x54d0cc resolves the raw `-1.*` ledger chains before the
// object dispatcher at 0x5593a0 runs).
const objCmd = (state, rawPath, args = [], named = []) =>
  siglusObjectCommand(state, {path: siglusStagePath(rawPath), args, named, scene: 't'});

function resetDirty(state) {
  state.objectsDirty = false;
  state.objectMoves = undefined;
  state.systemObjectsDirty = false;
  state.systemObjectMoves = undefined;
}

// --- prop:38.2.-1.*.93.-1.*.1 / .4 (front child pattern/y) -----------------------

test('prop:38.2.-1.*.93.-1.*.1 prop:38.2.-1.*.93.-1.*.4 front child pattern/y are raw fields', () => {
  const state = makeObjectState();
  const child = seedChild(seed(state, FRONT, 5), 6, {pattern: 3, x: 40, y: 50});
  const backChild = seedChild(seed(state, BACK, 5), 6, {pattern: 8, y: 99});
  const pattern = (value) => siglusProperty(state, [38, 2, -1, 5, 93, -1, 6, 1], value);
  const y = (value) => siglusProperty(state, [38, 2, -1, 5, 93, -1, 6, 4], value);
  assert.equal(pattern(), 3, 'front child pattern read (+0x374)');
  resetDirty(state);
  assert.equal(pattern(9), 9, 'pattern store via setter leaf field');
  assert.equal(state.objectsDirty, true, 'changed pattern invalidates front objects');
  resetDirty(state);
  assert.equal(pattern(9), 9);
  assert.equal(state.objectsDirty, false, 'unchanged pattern write stays clean');
  assert.equal(pattern(0x100000007), 7, 'pattern int32 wrap on store');
  assert.equal(y(), 50, 'front child y read (+0x3dc)');
  resetDirty(state);
  assert.equal(y(-12), -12, 'raw negative y store, no clamp (0x55968f)');
  assert.equal(state.objectsDirty, true, 'changed y invalidates');
  assert.equal(y(4.9), 4, 'y truncates float to int32');
  assert.equal(child.x, 40, 'y store preserves x');
  assert.deepEqual([backChild.pattern, backChild.y], [8, 99], 'back child untouched');
  // Missing child: get reads 0, set materializes under the front parent.
  const missing = (value) => siglusProperty(state, [38, 2, -1, 5, 93, -1, 99, 4], value);
  assert.equal(missing(), 0, 'missing front child get reads 0');
  assert.equal(missing(5), 5);
  assert.equal(state.objects[0].get(5).children.get(99).y, 5, 'missing child slot created');
});

// --- prop:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.1 (excall grandchild pattern) ---------

test('prop:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.1 excall grandchild pattern resolves through two child hops', () => {
  assert.deepEqual(
    siglusStagePath([65, -1, 9, 1, 2, -1, 5, 93, -1, 6, 93, -1, 7, 1]),
    [65, 1, 2, -1, 5, 93, -1, 6, 93, -1, 7, 1],
  );
  const state = makeObjectState();
  const grandchild = seedChild(seedChild(seedExcall(state, 1, 5), 6), 7, {pattern: 4, x: 70});
  const mainGrandchild = seedChild(seedChild(seed(state, FRONT, 5), 6), 7, {pattern: 2});
  const pattern = (value) =>
    siglusProperty(state, [65, 1, 2, -1, 5, 93, -1, 6, 93, -1, 7, 1], value);
  assert.equal(pattern(), 4, 'excall grandchild pattern read (+0x374)');
  resetDirty(state);
  assert.equal(pattern(11), 11, 'grandchild pattern store');
  assert.equal(state.systemObjectsDirty, true, 'changed grandchild pattern invalidates excall');
  assert.equal(pattern(0x100000003), 3, 'int32 wrap on store');
  assert.equal(grandchild.x, 70, 'pattern store preserves x');
  assert.equal(mainGrandchild.pattern, 2, 'main front grandchild untouched');
});

// --- prop:65.0.-1.*.2.-1.*.93.-1.*.1 (excall[0] child pattern) -------------------

test('prop:65.0.-1.*.2.-1.*.93.-1.*.1 excall[0] child pattern routes front/back by the stage selector', () => {
  // [65,0,-1,sel,...]: sel 1 -> excall front [65,1,...], sel 0 -> back.
  assert.deepEqual(
    siglusStagePath([65, 0, -1, 1, 2, -1, 5, 93, -1, 6, 1]),
    [65, 1, 2, -1, 5, 93, -1, 6, 1],
  );
  assert.deepEqual(
    siglusStagePath([65, 0, -1, 0, 2, -1, 5, 93, -1, 6, 1]),
    [65, 2, 2, -1, 5, 93, -1, 6, 1],
  );
  const state = makeObjectState();
  const frontChild = seedChild(seedExcall(state, 1, 5), 6, {pattern: 6});
  const backChild = seedChild(seedExcall(state, 2, 5), 6, {pattern: 1});
  const front = (value) =>
    siglusProperty(state, siglusStagePath([65, 0, -1, 1, 2, -1, 5, 93, -1, 6, 1]), value);
  const back = (value) =>
    siglusProperty(state, siglusStagePath([65, 0, -1, 0, 2, -1, 5, 93, -1, 6, 1]), value);
  assert.equal(front(), 6, 'selector 1 reads the excall front child');
  assert.equal(back(), 1, 'selector 0 reads the excall back child');
  assert.equal(front(13), 13, 'front pattern store');
  assert.deepEqual([frontChild.pattern, backChild.pattern], [13, 1], 'back child untouched');
  assert.equal(back(0x100000009), 9, 'back pattern int32 wrap');
  assert.deepEqual([frontChild.pattern, backChild.pattern], [13, 9]);
});

// --- prop:65.1.2.-1.*.93.-1.*.21 (excall child clip rect[3]) ----------------------

test('prop:65.1.2.-1.*.93.-1.*.21 excall child clip rect dword is raw at +0x6a0', () => {
  const state = makeObjectState();
  const child = seedChild(seedExcall(state, 1, 5), 6, {clip: [1, 10, 20, 30, 40]});
  const mainChild = seedChild(seed(state, FRONT, 5), 6, {clip: [0, 1, 2, 3, 4]});
  const clip21 = (value) => siglusProperty(state, [65, 1, 2, -1, 5, 93, -1, 6, 21], value);
  assert.equal(clip21(), 30, 'clip[3] read (+0x6a0)');
  resetDirty(state);
  assert.equal(clip21(77), 77, 'raw clip[3] store (0x559c4f), no clamp');
  assert.deepEqual(child.clip, [1, 10, 20, 77, 40], 'sibling clip fields preserved');
  assert.equal(state.systemObjectsDirty, true, 'changed clip invalidates excall objects');
  resetDirty(state);
  assert.equal(clip21(77), 77);
  assert.equal(state.systemObjectsDirty, false, 'unchanged clip write stays clean');
  assert.equal(clip21(-5), -5, 'negative clip value stored raw');
  assert.equal(clip21(0x100000008), 8, 'int32 wrap on store');
  assert.equal(clip21(3.9), 3, 'float truncates to int32');
  assert.deepEqual(mainChild.clip, [0, 1, 2, 3, 4], 'main front child clip untouched');
  assert.equal(siglusProperty(state, [65, 1, 2, -1, 5, 93, -1, 99, 21]), 0, 'missing child get 0');
});

// --- prop:65.0.-1.*.2.-1.*.93.-1.*.54.-1.* (excall[0] child x_rep) ---------------

test('prop:65.0.-1.*.2.-1.*.93.-1.*.54.-1.* excall[0] child x_rep list is bound-checked (leaf 0x55d9f0)', () => {
  assert.deepEqual(
    siglusStagePath([65, 0, -1, 1, 2, -1, 5, 93, -1, 6, 54, -1, 2]),
    [65, 1, 2, -1, 5, 93, -1, 6, 54, -1, 2],
  );
  const state = makeObjectState();
  const child = seedChild(seedExcall(state, 1, 5), 6, {
    positionOffsets: {x: [10, 20, 30], y: [1, 2, 3]},
  });
  const rep = (index, value) =>
    siglusProperty(state, [65, 1, 2, -1, 5, 93, -1, 6, 54, -1, index], value);
  assert.equal(rep(2), 30, 'x_rep[2] read from the +0x9dc list');
  assert.equal(rep(0), 10);
  resetDirty(state);
  assert.equal(rep(1, -7), -7, 'in-bounds x_rep store (raw int32)');
  assert.deepEqual(child.positionOffsets.x, [10, -7, 30]);
  assert.equal(state.systemObjectsDirty, true, 'changed x_rep invalidates excall objects');
  assert.deepEqual(child.positionOffsets.y, [1, 2, 3], 'y_rep axis untouched');
  // Bound leaf: index == size (and beyond) reads 0 and stores nothing.
  assert.equal(rep(3), 0, 'x_rep[size] reads the bound-leaf default 0');
  assert.equal(rep(3, 99), 0, 'out-of-bounds store returns the default');
  assert.deepEqual(child.positionOffsets.x, [10, -7, 30], 'out-of-bounds store dropped');
  assert.equal(rep(5, 99), 0);
  assert.equal(child.positionOffsets.x.length, 3, 'list does not grow on a rejected store');
});

// --- cmd:...24/.25 width/height queries ------------------------------------------

test('cmd:65.1.2.-1.*.93.-1.*.24 excall child width query resolves pattern/movie/load', async () => {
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
  const width = (id, ...args) => objCmd(state, [65, 1, 2, -1, 5, 93, -1, id, 24], args);
  assert.equal(await width(6, 2), 30, 'form-1 width for pattern 2 (leaf 0x5ff3a0)');
  assert.equal(await width(6), 10, 'form-0 width defaults to pattern 0');
  assert.equal(await width(6, 1), 20, 'pattern 1 width');
  assert.equal(await width(6, 99), 0, 'missing frame reads 0');
  assert.equal(await width(6, -1), 0, 'negative pattern reads 0 before any frame access');
  assert.equal(await width(7, 7), 64, 'movie child returns the movie width');
  assert.equal(await width(7, -1), 0, 'movie child with negative pattern still reads 0');
  assert.equal(await width(8, 3), 32, 'type-2 child loads the pattern frame on demand');
  assert.deepEqual(state.graphicCalls, [['bgx', 3]], 'load uses the requested pattern');
  assert.equal(namedChild.frames[3].width, 32, 'loaded frame is cached on the child');
  void movieChild;
  assert.equal(await width(99, 0), 0, 'missing child width reads 0');
  assert.equal(state.systemObjects.get(5).children.has(99), false, 'query creates no child slot');
  assert.equal(await objCmd(state, [65, 1, 2, -1, 99, 93, -1, 6, 24], [0]), 0);
  assert.equal(state.systemObjects.has(99), false, 'missing parent creates nothing');
});

test('cmd:38.2.-1.*.93.-1.*.24 cmd:38.2.-1.*.93.-1.*.25 front child width/height queries', async () => {
  const frame = (width, height) => ({width, height, x: 0, y: 0, centerX: 0, centerY: 0});
  const state = makeObjectState();
  const child = seedChild(seed(state, FRONT, 5), 6, {
    frames: [frame(10, 11), frame(20, 22), frame(30, 33)],
  });
  const backChild = seedChild(seed(state, BACK, 5), 6, {frames: [frame(1, 99)]});
  const query = (command, id, ...args) => objCmd(state, [38, 2, -1, 5, 93, -1, id, command], args);
  assert.equal(await query(24, 6, 2), 30, 'front child width pattern 2 (leaf 0x5ff3a0)');
  assert.equal(await query(25, 6, 2), 33, 'front child height pattern 2 (leaf 0x5ff5c0)');
  assert.equal(await query(24, 6), 10, 'front child width form-0 pattern 0');
  assert.equal(await query(25, 6), 11, 'front child height form-0 pattern 0');
  assert.equal(await query(24, 6, 99), 0, 'missing frame width reads 0');
  assert.equal(await query(25, 6, -3), 0, 'negative pattern height reads 0');
  assert.equal(backChild.frames[0].height, 99, 'back child untouched by front queries');
  assert.equal(await query(24, 99, 0), 0, 'missing front child reads 0');
  assert.equal(
    await objCmd(state, [38, 2, -1, 99, 93, -1, 6, 25], [0]),
    0,
    'missing parent reads 0',
  );
});

// --- cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.38 (excall grandchild create) -----------

test('cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.38 excall grandchild create loads, positions and handles empty/missing parents', async () => {
  const state = makeObjectState();
  const inner = seedChild(seedExcall(state, 1, 5), 6);
  const create = (...args) =>
    objCmd(state, [65, -1, 9, 1, 2, -1, 5, 93, -1, 6, 93, -1, 7, 38], args);
  assert.equal(await create('bg1', 1, 10, 20, 3), 0);
  const created = inner.children.get(7);
  assert.equal(created.type, 2);
  assert.deepEqual(
    [created.name, created.visible, created.x, created.y, created.pattern],
    ['bg1', true, 10, 20, 3],
    'excall grandchild create stores type/name/visible/x/y/pattern (0x55abed)',
  );
  assert.deepEqual(state.graphicCalls, [['bg1', 3]], 'pattern load uses arg4 (0x5ff2c0)');
  assert.equal(created.frames[3].pattern, 3);
  assert.equal(await create('bg2', 0), 0);
  const short = inner.children.get(7);
  assert.deepEqual(
    [short.name, short.visible, short.x, short.y, short.pattern],
    ['bg2', false, 0, 0, 0],
    'two-argument form keeps init x/y and loads pattern 0',
  );
  // Name-only form: visible defaults to false, pattern 0 is loaded.
  assert.equal(await create('solo'), 0);
  const solo = inner.children.get(7);
  assert.deepEqual(
    [solo.name, solo.visible, solo.x, solo.y, solo.pattern],
    ['solo', false, 0, 0, 0],
    'one-argument create defaults visible to false',
  );
  const callsBefore = state.graphicCalls.length;
  assert.equal(await create(''), 0);
  assert.equal(inner.children.has(7), false, 'empty name drops the slot (0x55ac12)');
  assert.equal(state.graphicCalls.length, callsBefore, 'no load for the empty name');
  // Missing intermediate child: handled no-op, nothing created anywhere.
  assert.equal(
    await objCmd(state, [65, -1, 9, 1, 2, -1, 5, 93, -1, 99, 93, -1, 7, 38], ['bg3', 1, 1, 2, 0]),
    0,
  );
  assert.equal(state.systemObjects.get(5).children.has(99), false);
  assert.equal(state.graphicCalls.length, callsBefore);
});

// --- cmd:38.2.-1.*.93.-1.*.72.0 (front child tr_eve.set) ---------------------------

test('cmd:38.2.-1.*.93.-1.*.72.0 front child tr_eve.set stores unclamped values with signed delay', async (t) => {
  t.mock.method(performance, 'now', () => 3000);
  const state = makeObjectState();
  const child = seedChild(seed(state, FRONT, 5), 6, {transparency: 200});
  const setTr = (...args) =>
    objCmd(state, [38, 2, -1, 5, 93, -1, 6, 72, 0], args, args.length === 5 ? [0] : []);
  assert.equal(await setTr(100, 5000, -50, 2), 0);
  assert.equal(child.transparency, 100, 'event target stored raw (leaf 0x55db90)');
  const ev = child.intEvents.get('ch:72');
  assert.equal(ev.mode, 0, 'set form mode 0');
  assert.equal(ev.from, 200, 'base defaults to the current transparency');
  assert.deepEqual([ev.target, ev.duration, ev.delay, ev.easing], [100, 5000, -50, 2]);
  assert.ok(Math.abs(ev.endAt - ev.started - 4950) < 1e-6, 'signed delay folds into the end time');
  assert.equal(ev.anchored, true, 'front child events are anchored');
  assert.deepEqual(child.opacity.slice(0, 5), [100, 5000, -50, 2, 200]);
  // No [0,255] clamp on events (the clamp setter only applies to direct
  // property writes).
  assert.equal(await setTr(999, 100, 0, 0), 0);
  assert.equal(child.transparency, 999, 'event writes bypass the transparency clamp leaf');
  assert.equal(child.intEvents.get('ch:72').from, 100, 'second set re-bases from current value');
  // Five-argument form: named 0 supplies the explicit start value.
  assert.equal(await setTr(10, 100, 0, 0, 77), 0);
  assert.equal(child.intEvents.get('ch:72').from, 77, 'named-0 start overrides the base');
  // Missing child: handled no-op, no slot materialized.
  assert.equal(await objCmd(state, [38, 2, -1, 5, 93, -1, 99, 72, 0], [1, 2, 3, 4]), 0);
  assert.equal(state.objects[0].get(5).children.has(99), false);
  // A child with no transparency yet bases the event on the 255 default.
  const fresh = seedChild(state.objects[0].get(5), 7);
  assert.equal(await objCmd(state, [38, 2, -1, 5, 93, -1, 7, 72, 0], [50, 100, 0, 0]), 0);
  assert.equal(fresh.intEvents.get('ch:72').from, 255, 'unset transparency bases from 255');
});

// --- cmd:37.2.-1.*.67.0 / .68.0 (back scale_eve.set) --------------------------------

test('cmd:37.2.-1.*.67.0 cmd:37.2.-1.*.68.0 back scale events store per-axis with no anchor', async (t) => {
  t.mock.method(performance, 'now', () => 3000);
  const state = makeObjectState();
  const back = seed(state, BACK, 5, {scale: [1000, 1000]});
  const front = seed(state, FRONT, 5, {scale: [1000, 1000]});
  const setScaleX = (...args) =>
    objCmd(state, [37, 2, -1, 5, 67, 0], args, args.length === 5 ? [0] : []);
  const setScaleY = (...args) =>
    objCmd(state, [37, 2, -1, 5, 68, 0], args, args.length === 5 ? [0] : []);
  assert.equal(await setScaleX(2000, 300, -50, 2), 0);
  assert.deepEqual(back.scale, [2000, 1000], 'scale_x_eve.set stores axis 0 raw (+0x538)');
  const evX = back.intEvents.get('ch:67');
  assert.equal(evX.mode, 0);
  assert.equal(evX.from, 1000, 'base defaults to the previous scale_x');
  assert.deepEqual([evX.target, evX.duration, evX.delay, evX.easing], [2000, 300, -50, 2]);
  assert.ok(Math.abs(evX.endAt - evX.started - 250) < 1e-6, 'signed delay folds into the end time');
  assert.equal(evX.anchored, undefined, 'back stage events carry no anchor');
  assert.equal(back.scaleEvents.x.from, 1000);
  assert.equal(back.scaleEvents.x.started, 3000, 'frozen clock stamps the event start');
  assert.equal(await setScaleY(500, 400, 100, 1), 0);
  assert.deepEqual(back.scale, [2000, 500], 'scale_y_eve.set stores axis 1 raw (+0x564)');
  const evY = back.intEvents.get('ch:68');
  assert.equal(evY.from, 1000, 'scale_y base defaults to the previous scale_y');
  assert.deepEqual([evY.target, evY.duration, evY.delay, evY.easing], [500, 400, 100, 1]);
  assert.equal(evY.anchored, undefined);
  // Five-argument form: named 0 supplies the explicit start value.
  assert.equal(await setScaleX(1500, 100, 0, 0, 42), 0);
  assert.equal(back.intEvents.get('ch:67').from, 42, 'named-0 start overrides the base scale');
  assert.deepEqual(back.scale, [1500, 500], 'x set preserves the y scale');
  assert.deepEqual(front.scale, [1000, 1000], 'front object untouched by back events');
  // An object with no scale yet bases the event on the 1000/1000 default.
  const unscaled = seed(state, BACK, 7);
  assert.equal(await objCmd(state, [37, 2, -1, 7, 67, 0], [800, 100, 0, 0]), 0);
  assert.equal(unscaled.intEvents.get('ch:67').from, 1000, 'default previous scale_x is 1000');
  assert.deepEqual(unscaled.scale, [800, 1000], 'y scale defaults to 1000');
  // Missing object: handled no-op, no slot materialized by the event leaf.
  assert.equal(await objCmd(state, [37, 2, -1, 99, 67, 0], [1, 2, 3, 4]), 0);
  assert.equal(state.objects[1].has(99), false, 'missing back object is not created');
});

// --- cmd:37.2.-1.*.93.3 (back child count) -----------------------------------------

test('cmd:37.2.-1.*.93.3 back child count returns the children vector size', async () => {
  const state = makeObjectState();
  const parent = seed(state, BACK, 5);
  parent.children = new Map([
    [2, {...emptyDrawObject()}],
    [5, {...emptyDrawObject()}],
  ]);
  const count = (root, id) => objCmd(state, [root, 2, -1, id, 93, 3]);
  assert.equal(
    await count(37, 5),
    6,
    'sparse children {2,5} allocate size 6 (member 3 at 0x559315)',
  );
  // Resize (member 4, receiver leaf 0x55cda0) truncates and records the
  // count; the count query then reports the recorded size.
  assert.equal(await objCmd(state, [37, 2, -1, 5, 93, 4], [3]), 0);
  assert.equal(parent.childCount, 3, 'resize records the new vector size');
  assert.deepEqual([...parent.children.keys()], [2], 'children at/after the size are destroyed');
  assert.equal(await count(37, 5), 3, 'count after resize reports the recorded size');
  // Empty parent: size 0. Front parent uses the same receiver shape.
  const emptyParent = seed(state, BACK, 6, {children: new Map()});
  void emptyParent;
  assert.equal(await count(37, 6), 0, 'empty children vector reads 0');
  const frontParent = seed(state, FRONT, 5, {children: new Map([[0, {...emptyDrawObject()}]])});
  void frontParent;
  assert.equal(await count(38, 5), 1, 'front parent count through the same member');
  // Missing parent: handled 0, nothing materialized (receiver NULL path
  // at 0x5592c8 pushes 0).
  assert.equal(await count(37, 99), 0, 'missing parent count reads 0');
  assert.equal(state.objects[1].has(99), false);
});

// --- cmd:38.2.-1.*.52.1 (front frame_action start) ----------------------------------

test('cmd:38.2.-1.*.52.1 front frame_action start forwards time/name/extra args', async (t) => {
  t.mock.method(performance, 'now', () => 3000);
  const state = makeObjectState();
  const front = seed(state, FRONT, 5);
  const fa = (op, ...args) => objCmd(state, [38, 2, -1, 5, 52, op], args);
  assert.equal(await fa(1, 250, 'cb_main', 7, 8), 0);
  assert.deepEqual(
    state.faCalls,
    [[[38, 2, -1, 5, 52], 't', 250, 'cb_main', [7, 8], false]],
    'op1 starts a frame-clock action on the parent path (+0xea4 leaf 0x560590)',
  );
  assert.equal(await fa(3, 250, 'cb_loop'), 0);
  assert.deepEqual(state.faCalls.at(-1).slice(2), [250, 'cb_loop', [], true], 'op3 is start_real');
  // The $sys_change_mark system command arms the pattern cycle instead
  // of starting a frame action (TS branch at object-event-commands 52/op1).
  const before = state.faCalls.length;
  assert.equal(await fa(1, 0, '$sys_change_mark'), 0);
  assert.equal(state.faCalls.length, before, 'no frame action started for the mark');
  assert.deepEqual(front.patternCycle, {count: 11, duration: 1000, started: 3000, anchored: true});
  // Missing parent object: command 52 is a handled no-op (the
  // !object guard returns 0 before the frame-action leaf).
  const faBefore = state.faCalls.length;
  assert.equal(await objCmd(state, [38, 2, -1, 99, 52, 1], [125, 'cb_missing']), 0);
  assert.equal(state.faCalls.length, faBefore, 'missing object never reaches the leaf');
  assert.equal(state.objects[0].has(99), false, 'missing slot is not materialized');
});
