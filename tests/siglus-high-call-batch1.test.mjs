import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {executeSiglusButtonGroupCommand} from '../dist/engines/siglus/button-groups.js';
import {executeSiglusCounterCommand} from '../dist/engines/siglus/frame-actions.js';
import {emptyDrawObject} from '../dist/engines/siglus/object-events.js';
import {siglusObjectCommand} from '../dist/engines/siglus/object-commands.js';
import {
  siglusLoadObjectGan,
  siglusStartObjectGan,
} from '../dist/engines/siglus/object-media-commands.js';
import {siglusProperty, siglusStagePath} from '../dist/engines/siglus/object-properties.js';
import {SiglusVm} from '../dist/engines/siglus/vm.js';

// PE-pinned + runtime boundary contracts for the next Top 20 Unexercised
// High-Call entries printed by `node tools/siglus-contract-audit.mjs
// --skip-corpus` (ledger entries with 0 tests / 0 browser at audit time),
// verified against raw x86 in anemoi SiglusEngine.exe 1.1.141.3
// (`/usr/bin/objdump -d --x86-asm-syntax=intel`, SHA-256 checked before any
// PE read; the binary is never executed):
//
//   cmd:65.-1.*.1.2.-1.*.93.-1.*.76.0   excall child dark_eve.set
//                                       (JT[76]=0x55a737, +0x858 -> intEvent
//                                       leaf 0x55db90)
//   cmd:65.-1.*.1.2.-1.*.68.0           excall scale_y_eve.set
//                                       (JT[68]=0x55a49d, +0x564 -> 0x55db90)
//   cmd:40.-1.*.13                      counter start_frame_loop_real
//                                       (dispatcher 0x560090, cmp 0xd at
//                                       0x5601d4, flags 0x01010101 at
//                                       0x5601eb, stores 0x5601f5..0x560211)
//   cmd:38.2.-1.*.93.-1.*.16777216      child load_gan (0x1000000 detour
//                                       0x55c914: clear 0x691ea0, load
//                                       0x6922a0)
//   cmd:38.2.-1.*.93.-1.*.16777217      child start_gan (0x1000001 detour
//                                       0x55c994 -> leaf 0x6923b0)
//   cmd:38.2.-1.*.93.-1.*.83.0          child color_rate_eve.set
//                                       (JT[83]=0x55a7cb, +0x908 -> 0x55db90)
//   cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.16777216
//                                       excall grandchild load_gan
//   cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.16777217
//                                       excall grandchild start_gan
//   cmd:38.2.-1.*.93.-1.*.52.1          child frame_action start
//                                       (JT[52]=0x55c352, +0xea4 -> leaf
//                                       0x560590, op1 at 0x5605d7)
//   cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.38
//                                       excall[0] child create
//                                       (JT[38]=0x55abed -> init 0x5f5010,
//                                       load 0x5fa4b0, patno 0x5ff2c0)
//   cmd:65.-1.*.1.2.-1.*.93.-1.*.67.0   excall child scale_x_eve.set
//                                       (JT[67]=0x55a478, +0x538 -> 0x55db90)
//   prop:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.3
//                                       excall grandchild x
//                                       (JT[3]=0x559632, raw dword +0x3b0)
//   prop:49.-1.*.2.-1.*.93.-1.*.12      stage-alias child scale_x
//                                       (JT[12]=0x559989, raw dword +0x53c)
//   cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.35
//                                       excall back grandchild init
//                                       (JT[35]=0x55abc3 -> 0x5f5010(1))
//   cmd:65.-1.*.1.2.-1.*.48             excall set_pos
//                                       (JT[48]=0x55972b, stores +0x3b0/
//                                       +0x3dc, form1 also +0x408)
//   cmd:65.-1.*.1.2.-1.*.93.-1.*.48     excall child set_pos
//   prop:83.2097152021                  cur_call declared local slot 21
//                                       (0x54ce20 owner-mask 0x7d000000 at
//                                       0x54cede, index*0x16c at 0x54cf10,
//                                       call 0x680060)
//   prop:83.2097152022                  cur_call declared local slot 22
//   prop:83.2097152023                  cur_call declared local slot 23
//   prop:65.-1.*.1.6.-1.*.13            excall objbtngroup layer
//                                       (dispatcher 0x5668e0 bound 0x10,
//                                       JT[13]=0x566b12, raw dword +0x128)
//
// The `65.-1.*...` / `49.-1.*...` ledger IDs preserve the corpus scanner's
// raw `-1.*` deref chains (native excall routing at 0x54cf80: index 0
// recurses with ecx=0 at 0x54cfdd, index 1 uses [0xae1a54] at 0x54cffe,
// stage members 0/1/2 reach 0x566490/0x566580 at 0x54d188/0x54d1f2);
// runtime invocation paths below use the resolved forms produced by
// siglusStagePath (command-router resolution), with the stagePath pins
// asserted alongside, mirroring tests/siglus-high-call-coverage.test.mjs.
//
// Native discrepancy found and fixed in this slice: start_gan's dispatcher
// at 0x55c994 branches on the overload id in argstruct+0. Overload >=2 is
// the no-arg form: eax (sequence) stays 0 and the loop byte is preset to 1
// at 0x55c996, skipping the slot reads taken by overloads 0/1 at
// 0x55c9bc/0x55c9ac. siglusStartObjectGan now returns loop=true for the
// no-arg shape (see object-media-commands.ts).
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
  'PE: object dispatcher bound/table and JT slots for 3/12/35/38/48/52/67/68/76/83 (prop:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.3 prop:49.-1.*.2.-1.*.93.-1.*.12 cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.35 cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.38 cmd:65.-1.*.1.2.-1.*.48 cmd:38.2.-1.*.93.-1.*.52.1 cmd:65.-1.*.1.2.-1.*.93.-1.*.67.0 cmd:65.-1.*.1.2.-1.*.68.0 cmd:65.-1.*.1.2.-1.*.93.-1.*.76.0 cmd:38.2.-1.*.93.-1.*.83.0)',
  {skip: optional},
  () => {
    const {operand, u32} = openAnemoi();
    // Dispatcher 0x5593a0: `cmp [ecx],0xc1` at 0x559468, `ja` at 0x55946e,
    // `jmp [4*edx+0x55ca08]` at 0x559476.
    assert.equal(u32(0x55946a), 0xc1, 'object bound imm at 0x559468');
    const objectTable = operand(0x559479, 0x55ca08);
    const objectSlots = new Map([
      [3, 0x559632],
      [12, 0x559989],
      [35, 0x55abc3],
      [38, 0x55abed],
      [48, 0x55972b],
      [52, 0x55c352],
      [67, 0x55a478],
      [68, 0x55a49d],
      [76, 0x55a737],
      [83, 0x55a7cb],
    ]);
    for (const [index, target] of objectSlots) {
      assert.equal(u32(objectTable + index * 4), target, 'object JT[' + index + ']');
    }
  },
);

test(
  'PE: property 3/12 raw stores, init 35, set_pos 48 and frame_action 52 handler bodies',
  {skip: optional},
  () => {
    const {bodyHash, callTarget, u32} = openAnemoi();
    // Prop 3 (x): get `[esi+0x3b0]` at 0x55963c, raw setter store at
    // 0x55965b (form 0 = get, 1 = set, other forms fall to success).
    assert.equal(
      bodyHash(0x559632, 0x34),
      '69006b232168f2006e05f17768de2f4d5ea45dea44e2ef7ec9c0d444920e1005',
    );
    assert.equal(u32(0x55963e), 0x3b0, 'prop 3 get disp at 0x55963c');
    assert.equal(u32(0x55965d), 0x3b0, 'prop 3 set disp at 0x55965b');
    // Prop 12 (scale_x): get/set `[esi+0x53c]` at 0x559993/0x5599b2, raw.
    assert.equal(
      bodyHash(0x559989, 0x34),
      '6556bc4e1895d52820f3008954d5311a999abddcb94835b8592d56e6b2079d4a',
    );
    assert.equal(u32(0x559995), 0x53c, 'prop 12 get disp at 0x559993');
    assert.equal(u32(0x5599b4), 0x53c, 'prop 12 set disp at 0x5599b2');
    // 35 init: `push 1` at 0x55abc3, init call 0x5f5010 at 0x55abc7.
    assert.equal(
      bodyHash(0x55abc3, 0xe),
      '0446581fbb326386cb128c027698269889c6df1a82688d0d5ee63d1e6312399f',
    );
    assert.equal(callTarget(0x55abc7), 0x5f5010, '35 init call at 0x55abc7');
    // 48 set_pos: form 0 stores x [esi+0x3b0] (0x55973b) and y [esi+0x3dc]
    // from slot1 +0x16c (0x55974a); form 1 (cmp edi,1 at 0x559755) also
    // stores z [esi+0x408] from slot2 +0x2d0 at 0x559782.
    assert.equal(
      bodyHash(0x55972b, 0x62),
      'a14bf9b98aa98ec7bf8b5f02c395bf0f2390ab137222c939e1cd737aa46dfba7',
    );
    assert.equal(u32(0x55973d), 0x3b0, '48 form0 x disp at 0x55973b');
    assert.equal(u32(0x55974c), 0x3dc, '48 form0 y disp at 0x55974a');
    assert.equal(u32(0x559766), 0x3b0, '48 form1 x disp at 0x559764');
    assert.equal(u32(0x559775), 0x3dc, '48 form1 y disp at 0x559773');
    assert.equal(u32(0x559784), 0x408, '48 form1 z disp at 0x559782');
    // 52 frame_action: `lea ecx,[esi+0xea4]` at 0x55c35e into leaf 0x560590
    // at 0x55c364; the leaf branches cmp eax,1 (start) at 0x5605d7 and
    // cmp eax,3 (start_real) at 0x5606da on the path element after 52.
    assert.equal(
      bodyHash(0x55c352, 0x1f),
      '1f7a432cbca714e7aabd094ad8bab13be6f6db46423161d4f4ccd2707576be25',
    );
    assert.equal(u32(0x55c360), 0xea4, '52 receiver disp at 0x55c35e');
    assert.equal(callTarget(0x55c364), 0x560590, '52 leaf call at 0x55c364');
  },
);

test('PE: intEvent channels 67/68/76/83 lea into leaf 0x55db90', {skip: optional}, () => {
  const {bodyHash, callTarget, u32} = openAnemoi();
  const channels = new Map([
    [0x55a478, [0x538, 'ff9766e29fc3a91ed7dd869882ee9256eaac992007a3bf2155b5cb20135f93c2']],
    [0x55a49d, [0x564, 'ada5e6cb909637494357471f510ef875d19d91432516a88121564e30d959a7ed']],
    [0x55a737, [0x858, '3c7defe02d0bcf806e9adb8f9ca9fa351e21fad10885d65b4f1d2c9be3898657']],
    [0x55a7cb, [0x908, 'cdacaf9ab5587861faffcfc779b9e2fe03f428f00fe93f836c0be2a07fdbb94a']],
  ]);
  for (const [va, [disp, hash]] of channels) {
    assert.equal(bodyHash(va, 0x25), hash, 'intEvent handler at 0x' + va.toString(16));
    assert.equal(u32(va + 0x14), disp, 'channel disp at 0x' + (va + 0x12).toString(16));
    assert.equal(callTarget(va + 0x18), 0x55db90, 'intEvent leaf call');
  }
});

test(
  'PE: GAN detour selectors, load/start dispatcher and leaves (0x1000000/0x1000001)',
  {skip: optional},
  () => {
    const {bodyHash, byte, callTarget, u32} = openAnemoi();
    // Signed detour at 0x559456: `cmp [ecx],0x1000000` (jg start probe,
    // je load at 0x55c914), then `cmp 0x1000001` at 0x55c934 (je 0x55c994).
    assert.equal(u32(0x559458), 0x1000000, 'load_gan selector imm at 0x559456');
    assert.equal(0x559468 + (u32(0x559464) | 0), 0x55c914, 'je load_gan target');
    assert.equal(0x559462 + (u32(0x55945e) | 0), 0x55c934, 'jg start_gan probe');
    assert.equal(u32(0x55c93a), 0x1000001, 'start_gan selector imm at 0x55c934');
    assert.deepEqual([byte(0x55c93e), byte(0x55c93f)], [0x74, 0x54], 'je +0x54 -> 0x55c994');
    // Load handler (0x55c914..0x55c934): `lea edi,[esi+0x12a8]`, clear call
    // 0x691ea0 at 0x55c922, load call 0x6922a0 at 0x55c92a.
    assert.equal(
      bodyHash(0x55c914, 0x20),
      'd57d51fa3bca4d007fea11010ab415136458c088191ee2159fd8856d36def874',
    );
    assert.equal(u32(0x55c916), 0x12a8, 'load_gan GAN disp at 0x55c914');
    assert.equal(callTarget(0x55c922), 0x691ea0, 'load_gan clear call at 0x55c922');
    assert.equal(callTarget(0x55c92a), 0x6922a0, 'load_gan load call at 0x55c92a');
    // Start dispatcher (0x55c994..0x55c9e8): loop byte preset 1 at
    // 0x55c996, overload reads at 0x55c9ac/0x55c9bc, leaf call 0x6923b0 at
    // 0x55c9e3.
    assert.equal(
      bodyHash(0x55c994, 0x54),
      '087b97a8bb988de3ea5ee14affcdf3c2018db66be84c8474ccfcad241a3d091c',
    );
    assert.equal(byte(0x55c99c), 1, 'start overload>=2 loop preset at 0x55c996');
    assert.equal(callTarget(0x55c9e3), 0x6923b0, 'start_gan leaf call at 0x55c9e3');
    // Leaves: clear 0x691ea0 zeroes +0x28/+0x30; load 0x6922a0 early-outs on
    // an empty name (`cmp [ebx+0x10],0` at 0x6922d3); start 0x6923b0 stores
    // sequence dword [ecx+0x28] at 0x6923b6, loop byte [ecx+0x32] at
    // 0x6923bc, real byte [ecx+0x33] at 0x6923cf, playing word [ecx+0x30]=1.
    assert.equal(
      bodyHash(0x691ea0, 0xa7),
      '3a14ee43a9e82b28be11cd8749b03727a1b145ebd19869e425b4a4ac7c3e0f77',
    );
    assert.equal(byte(0x6922d5), 0x10, 'load_gan empty-name disp at 0x6922d3');
    assert.equal(
      bodyHash(0x6923b0, 0x28),
      '484854843223f1b39d8013999b269e2f4afeabb7d36185156316c262af07c029',
    );
    assert.equal(byte(0x6923b8), 0x28, 'start sequence disp at 0x6923b6');
    assert.equal(byte(0x6923be), 0x32, 'start loop disp at 0x6923bc');
    assert.equal(byte(0x6923d1), 0x33, 'start real disp at 0x6923cf');
    assert.equal(byte(0x6923cc), 0x30, 'start playing disp at 0x6923c9');
  },
);

test(
  'PE: counter 13 cmp/flags/stores and objbtngroup 13 dispatcher (cmd:40.-1.*.13 prop:65.-1.*.1.6.-1.*.13)',
  {skip: optional},
  () => {
    const {bodyHash, byte, operand, u32} = openAnemoi();
    // Counter case 13 at 0x5601d4: `cmp eax,0xd`, flags dword 0x01010101
    // (started/real/frame/loop bytes) stored at 0x5601eb, then shared tail
    // stores from/to/duration at +0xa4/+0xa8/+0xac and clears +0xb0.
    assert.equal(byte(0x5601d6), 0xd, 'counter 13 cmp imm at 0x5601d4');
    assert.equal(u32(0x5601f1), 0x01010101, 'counter 13 flags imm at 0x5601eb');
    assert.equal(
      bodyHash(0x5601d4, 0x42),
      'b9646c1be7ba13da0a82f660d258d1fe60aecf6260325eb302e05e6ceab93e51',
    );
    assert.equal(u32(0x5601f7), 0xa4, 'counter from disp at 0x5601f5');
    assert.equal(u32(0x5601fd), 0xa8, 'counter to disp at 0x5601fb');
    assert.equal(u32(0x560203), 0xac, 'counter duration disp at 0x560201');
    assert.equal(u32(0x560209), 0xb0, 'counter elapsed disp at 0x560207');
    // Objbtngroup dispatcher 0x5668e0: `cmp edx,0x10 / ja` error at
    // 0x56692c, `jmp [4*edx+0x566bc8]` at 0x566935. Member 13 (layer)
    // gets/stores the raw dword [esi+0x128] at 0x566b12.
    assert.equal(byte(0x56692e), 0x10, 'objbtngroup bound imm at 0x56692c');
    const groupTable = operand(0x566938, 0x566bc8);
    assert.equal(u32(groupTable + 8 * 4), 0x566ae4, 'objbtngroup JT[8]');
    assert.equal(u32(groupTable + 13 * 4), 0x566b12, 'objbtngroup JT[13]');
    assert.equal(
      bodyHash(0x566b12, 0x25),
      '6927e41a70190ea8a7f17237813d43395f46b2631e5b1ab1af84942f1cd96a84',
    );
    assert.equal(u32(0x566b18), 0x128, 'layer get disp at 0x566b16');
    assert.equal(u32(0x566b33), 0x128, 'layer set disp at 0x566b31');
  },
);

test(
  'PE: cur_call owner mask/index stride and excall routing calls (prop:83.2097152021 prop:83.2097152022 prop:83.2097152023)',
  {skip: optional},
  () => {
    const {bodyHash, callTarget, u32} = openAnemoi();
    // cur_call dispatcher 0x54ce20: member 0 -> intlist leaf 0x55d3d0 on
    // [frame+0x158] (call at 0x54ce98), member 1 -> strlist leaf 0x55dfe0
    // on [frame+0x210] (call at 0x54ced2); owner-0x7d declared locals test
    // `(esi & 0xff000000) == 0x7d000000` at 0x54cede/0x54cee3, then index
    // `movzx ecx,si` + `imul ecx,0x16c` at 0x54cf10 over the declaration
    // vector at [frame+0x144], calling 0x680060 at 0x54cf1c.
    assert.equal(callTarget(0x54ce98), 0x55d3d0, 'cur_call L leaf call at 0x54ce98');
    assert.equal(callTarget(0x54ced2), 0x55dfe0, 'cur_call K leaf call at 0x54ced2');
    assert.equal(u32(0x54ce91), 0x158, 'cur_call L receiver disp at 0x54ce8f');
    assert.equal(u32(0x54cece), 0x210, 'cur_call K receiver disp at 0x54cecc');
    assert.equal(u32(0x54cedf), 0xff000000, 'cur_call owner mask at 0x54cede');
    assert.equal(u32(0x54cee4), 0x7d000000, 'cur_call owner cmp at 0x54cee3');
    assert.equal(u32(0x54cf12), 0x16c, 'cur_call declaration stride at 0x54cf10');
    assert.equal(u32(0x54cf18), 0x144, 'cur_call declaration vector disp at 0x54cf16');
    assert.equal(callTarget(0x54cf1c), 0x680060, 'declared-local call at 0x54cf1c');
    assert.equal(
      bodyHash(0x54cedc, 0x48),
      '2caadb9028c4cae5e67b41901b55a8f9f3026a3373112b805feb2392c4e40474',
    );
    // EXCALL dispatcher 0x54cf80: `[49/-1]` deref recurses with ecx=0 for
    // index 0 (call at 0x54cfdd) and ecx=[0xae1a54] for index 1 (call at
    // 0x54cffe); stage member 0 -> 0x566490 on [eax+0x614] (call at
    // 0x54d188), member 2 -> 0x566580 (call at 0x54d1ba), member 1 ->
    // 0x566580 on receiver+0x8fc (call at 0x54d1f2).
    assert.equal(callTarget(0x54cfdd), 0x54cf80, 'excall index-0 recursion at 0x54cfdd');
    assert.equal(callTarget(0x54cffe), 0x54cf80, 'excall index-1 recursion at 0x54cffe');
    assert.equal(callTarget(0x54d188), 0x566490, 'excall member-0 call at 0x54d188');
    assert.equal(callTarget(0x54d1ba), 0x566580, 'excall member-2 call at 0x54d1ba');
    assert.equal(callTarget(0x54d1f2), 0x566580, 'excall member-1 call at 0x54d1f2');
    assert.equal(u32(0x54d171), 0x614, 'excall member-0 receiver disp at 0x54d16f');
    assert.equal(u32(0x54d1ee), 0x8fc, 'excall member-1 receiver add at 0x54d1ec');
  },
);

// --- Runtime harnesses -------------------------------------------------------

function makeObjectState(overrides = {}) {
  const graphicCalls = [];
  const delayCalls = [];
  const faCalls = [];
  let renders = 0;
  const state = {
    game: {config: new Map([['OBJECT.CNT', '64']]), saveKey: 'batch1-test'},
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
// routing at 0x54cf80 resolves the raw `-1.*` ledger chains before the
// object dispatcher at 0x5593a0 runs).
const objCmd = (state, rawPath, args = [], named = []) =>
  siglusObjectCommand(state, {path: siglusStagePath(rawPath), args, named, scene: 't'});

function resetDirty(state) {
  state.objectsDirty = false;
  state.objectMoves = undefined;
  state.systemObjectsDirty = false;
  state.systemObjectMoves = undefined;
}

// --- cmd:65.-1.*.1.2.-1.*.93.-1.*.76.0 (dark_eve.set) ------------------------

test('cmd:65.-1.*.1.2.-1.*.93.-1.*.76.0 excall child dark_eve.set stores raw with signed delay', async () => {
  assert.deepEqual(
    siglusStagePath([65, -1, 9, 1, 2, -1, 5, 93, -1, 6, 76, 0]),
    [65, 1, 2, -1, 5, 93, -1, 6, 76, 0],
  );
  assert.deepEqual(
    siglusStagePath([65, -1, 0, 1, 2, -1, 5, 93, -1, 6, 76, 0]),
    [38, 2, -1, 5, 93, -1, 6, 76, 0],
  );
  const state = makeObjectState();
  const child = seedChild(seedExcall(state, 1, 5), 6, {colorProps: {dark: 11}});
  const mainChild = seedChild(seed(state, FRONT, 5), 6, {colorProps: {dark: 3}});
  const dark = (...args) => objCmd(state, [65, -1, 9, 1, 2, -1, 5, 93, -1, 6, 76, 0], args);
  assert.equal(await dark(77, 300, -50, 2), 0);
  assert.equal(child.colorProps.dark, 77, 'event target stored raw (leaf 0x55db90)');
  const ev = child.intEvents.get('ch:76');
  assert.deepEqual(
    [ev.mode, ev.from, ev.target, ev.duration, ev.delay, ev.easing],
    [0, 11, 77, 300, -50, 2],
  );
  assert.ok(Math.abs(ev.endAt - ev.started - 250) < 1e-6, 'signed delay folds into end time');
  assert.equal(ev.anchored, true, 'excall front events are anchored');
  assert.equal(mainChild.colorProps.dark, 3, 'index-0 main receiver untouched');
  // Named-0 start override (0x55dbf0 scan) and no [0,255] clamp on events.
  assert.equal(
    await objCmd(state, [65, 1, 2, -1, 5, 93, -1, 6, 76, 0], [999, 100, 0, 0, 44], [0]),
    0,
  );
  assert.equal(child.colorProps.dark, 999, 'dark event bypasses the clamp setters');
  assert.equal(child.intEvents.get('ch:76').from, 44, 'named-0 start overrides the base');
  // Loop (op1, mode 1) then end (op3) replace/clear the one-shot event.
  assert.equal(await objCmd(state, [65, 1, 2, -1, 5, 93, -1, 6, 76, 1], [0, 99, 100, 0, 0]), 0);
  assert.equal(child.intEvents.get('ch:76').mode, 1, 'loop mode at 0x5d2100');
  assert.equal(await objCmd(state, [65, 1, 2, -1, 5, 93, -1, 6, 76, 3]), 0);
  assert.equal(child.intEvents.get('ch:76'), undefined, 'end clears the channel');
  // Missing child: handled no-op, nothing materialized.
  assert.equal(await objCmd(state, [65, 1, 2, -1, 5, 93, -1, 99, 76, 0], [1, 2, 3, 4]), 0);
  assert.equal(state.systemObjects.get(5).children.has(99), false);
});

// --- cmd:65.-1.*.1.2.-1.*.68.0 (scale_y_eve.set) -----------------------------

test('cmd:65.-1.*.1.2.-1.*.68.0 excall scale_y_eve.set animates scale[1] with named start', async (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const state = makeObjectState();
  const eo = seedExcall(state, 1, 7, {scale: [111, 222]});
  const back = seedExcall(state, 2, 7, {scale: [1, 2]});
  const setY = (...args) =>
    objCmd(state, [65, -1, 9, 1, 2, -1, 7, 68, 0], args, args.length === 5 ? [0] : []);
  assert.equal(await setY(555, 400, 10, 3), 0);
  assert.deepEqual(eo.scale, [111, 555], 'scale_y target stored, scale_x preserved');
  assert.equal(eo.scaleEvents.y.from, 222, 'base defaults to current scale_y (+0x568)');
  assert.deepEqual([eo.scaleEvents.y.time.duration, eo.scaleEvents.y.time.delay], [400, 10]);
  const ev = eo.intEvents.get('ch:68');
  assert.deepEqual([ev.mode, ev.from, ev.target, ev.duration, ev.delay], [0, 222, 555, 400, 10]);
  assert.equal(ev.endAt, 1410, 'frozen-clock end time (started 1000 + 400 + 10)');
  assert.deepEqual(back.scale, [1, 2], 'excall back receiver untouched');
  // Five-arg named-start form and the set_real op (7) share the branch.
  assert.equal(await setY(600, 100, 0, 0, 999), 0);
  assert.deepEqual(eo.scale, [111, 600]);
  assert.equal(eo.scaleEvents.y.from, 999, 'named-0 start overrides the base scale');
  assert.equal(await objCmd(state, [65, 1, 2, -1, 7, 68, 7], [601, 100, 0, 0]), 0, 'op7 set_real');
  assert.deepEqual(eo.scale, [111, 601]);
  // Wait (op4) at t=1050 drains the remainder once and clears the event.
  now = 1050;
  assert.equal(await objCmd(state, [65, 1, 2, -1, 7, 68, 4]), 0);
  assert.deepEqual(state.delayCalls, [[50, false]], 'wait delays endAt-now (1100-1050)');
  assert.equal(eo.intEvents.get('ch:68'), undefined, 'wait consumes the one-shot event');
  assert.equal(eo.scaleEvents.y, undefined, 'wait clears the DOM scale event');
  // Missing object: no slot materialized.
  assert.equal(await objCmd(state, [65, 1, 2, -1, 99, 68, 0], [1, 100, 0, 0]), 0);
  assert.equal(state.systemObjects.has(99), false);
});

// --- cmd:40.-1.*.13 (counter start_frame_loop_real) --------------------------

test('cmd:40.-1.*.13 counter start_frame_loop_real stores a looping range and wraps', (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const counters = new Map();
  const run = (member, args = []) => executeSiglusCounterCommand(counters, 'c', member, args);
  assert.equal(run(13, [10, 20, 1000]), 0, 'case 13 returns success (0x5601d4)');
  assert.deepEqual(counters.get('c'), {
    start: 1000,
    from: 10,
    range: {to: 20, duration: 1000, loop: true},
  });
  assert.equal(run(1), 10, 'elapsed 0 reads from');
  now = 1500;
  assert.equal(run(1), 15, 'half-way interpolation (0x5c9213 q=5)');
  now = 2500;
  assert.equal(run(1), 15, 'loop wraps q=15 to 10+(15%10) (0x5c9249)');
  now = 3500;
  assert.equal(run(1), 15, 'second wrap q=25 to 15');
  assert.equal(run(14), 1, 'looping counter stays check_active forever');
  // Reverse range wraps with the signed remainder.
  now = 1000;
  assert.equal(run(13, [20, 10, 1000]), 0);
  now = 1500;
  assert.equal(run(1), 15, 'reverse q=-5 wraps to 20+(-5)');
  now = 2500;
  assert.equal(run(1), 15, 'reverse q=-15 wraps to 20+(-5)');
  // Duration <= 0 returns `to` (0x5c91ed) and from==to returns `to`.
  const dur0 = new Map();
  assert.equal(executeSiglusCounterCommand(dur0, 'd', 13, [5, 9, 0]), 0);
  assert.equal(executeSiglusCounterCommand(dur0, 'd', 1, []), 9, 'duration 0 reads to');
  const same = new Map();
  assert.equal(executeSiglusCounterCommand(same, 'e', 13, [7, 7, 100]), 0);
  now = 99999;
  assert.equal(executeSiglusCounterCommand(same, 'e', 1, []), 7, 'from==to reads to');
  // Int32 truncation of the stored range inputs (raw dwords at 0x5601f5).
  const trunc = new Map();
  now = 1000;
  assert.equal(executeSiglusCounterCommand(trunc, 'f', 13, [10.9, 20.9, 1000.9]), 0);
  assert.deepEqual(
    [trunc.get('f').from, trunc.get('f').range.to, trunc.get('f').range.duration],
    [10, 20, 1000],
  );
});

// --- cmd:38.2.-1.*.93.-1.*.16777216 (child load_gan) -------------------------

test('cmd:38.2.-1.*.93.-1.*.16777216 child load_gan loads/clears GAN state on the child only', async () => {
  const state = makeObjectState();
  const child = seedChild(seed(state, FRONT, 5), 6, {name: 'kid'});
  const backChild = seedChild(seed(state, BACK, 5), 6, {name: 'back-kid'});
  const load = (path, file) => objCmd(state, path, [file]);
  const path = [FRONT, 2, -1, 5, 93, -1, 6, 0x1000000];
  assert.equal(await load(path, 'anim'), 0);
  assert.deepEqual(child.gan, {file: 'anim'}, 'load stores only the file (0x6922a0)');
  assert.equal(child.gan.sequence, undefined, 'sequence unset after load');
  assert.equal(await objCmd(state, [FRONT, 2, -1, 5, 93, -1, 6, 0x1000001], [2, 1]), 0);
  assert.equal(child.gan.sequence, 2);
  // Empty load: the clear leaf 0x691ea0 runs first (0x55c922) and the
  // empty-length early-out at 0x6922d9 leaves the slot stopped.
  assert.equal(await load(path, ''), 0);
  assert.deepEqual(child.gan, {file: ''}, 'empty load stops playback');
  assert.equal(child.gan.sequence, undefined, 'sequence cleared on stop');
  assert.equal(child.gan.started, undefined, 'clock cleared on stop');
  assert.equal(backChild.gan, undefined, 'back child untouched');
  // Missing child materializes (dispatcher receiver slot always exists);
  // missing parent is a handled no-op.
  assert.equal(await load([FRONT, 2, -1, 5, 93, -1, 99, 0x1000000], 'x.gan'), 0);
  assert.equal(state.objects[0].get(5).children.get(99).gan.file, 'x.gan');
  assert.equal(await load([FRONT, 2, -1, 99, 93, -1, 6, 0x1000000], 'y.gan'), 0);
  assert.equal(state.objects[0].has(99), false, 'missing parent creates nothing');
});

// --- cmd:38.2.-1.*.93.-1.*.16777217 (child start_gan) ------------------------

test('cmd:38.2.-1.*.93.-1.*.16777217 child start_gan stores sequence/loop with overload shapes', async (t) => {
  t.mock.method(performance, 'now', () => 4242);
  const state = makeObjectState();
  const child = seedChild(seed(state, FRONT, 5), 6, {name: 'kid'});
  const start = (...args) => objCmd(state, [FRONT, 2, -1, 5, 93, -1, 6, 0x1000001], args);
  assert.equal(await objCmd(state, [FRONT, 2, -1, 5, 93, -1, 6, 0x1000000], ['anim']), 0);
  assert.equal(await start(2.9, 1), 0);
  assert.equal(child.gan.file, 'anim', 'loaded file preserved by start (0x6923b0)');
  assert.equal(child.gan.sequence, 2, 'sequence truncates to int32 (dword at +0x28)');
  assert.equal(child.gan.loop, true, 'loop byte from slot1 (setne at 0x55c9bc)');
  assert.equal(child.gan.started, 4242, 'start stamps the frozen clock');
  assert.equal(await start(3, 0), 0);
  assert.equal(child.gan.loop, false, 'explicit 0 loop stays false');
  assert.equal(await start(4), 0);
  assert.equal(child.gan.loop, false, 'missing loop arg reads slot1 default 0');
  // Overload >=2 (no-arg form): dispatcher preset at 0x55c996 leaves
  // sequence 0 and the loop byte at 1 (0x55c994 branches on argstruct+0).
  assert.equal(await start(), 0);
  assert.deepEqual(
    [child.gan.sequence, child.gan.loop],
    [0, true],
    'no-arg start_gan starts sequence 0 looping',
  );
  // Three-arg overload 1 reads slot2 as the real byte; the TS clock is
  // wall-clock based, but sequence/loop still come from slots 0/1.
  assert.equal(await start(5, 0, 1), 0);
  assert.deepEqual([child.gan.sequence, child.gan.loop], [5, false]);
  // No loaded file (empty load): start falls back to the object name.
  assert.equal(await objCmd(state, [FRONT, 2, -1, 5, 93, -1, 6, 0x1000000], ['']), 0);
  assert.equal(await start(0, 0), 0);
  assert.equal(child.gan.file, 'kid', 'start falls back to the object name');
  // Direct leaf boundary: int32 wrap on the sequence dword.
  const direct = {...emptyDrawObject(), name: 'base'};
  siglusLoadObjectGan(direct, ['x.gan']);
  siglusStartObjectGan(direct, [0x100000007, 1]);
  assert.equal(direct.gan.sequence, 7, 'sequence wraps int32');
  assert.equal(direct.gan.loop, true);
});

// --- cmd:38.2.-1.*.93.-1.*.83.0 (color_rate_eve.set) -------------------------

test('cmd:38.2.-1.*.93.-1.*.83.0 child color_rate_eve.set bypasses the [0,255] clamp', async (t) => {
  let now = 2000;
  t.mock.method(performance, 'now', () => now);
  const state = makeObjectState();
  const child = seedChild(seed(state, FRONT, 5), 6, {colorProps: {colorRate: 9}});
  const setRate = (...args) =>
    objCmd(state, [FRONT, 2, -1, 5, 93, -1, 6, 83, 0], args, args.length === 5 ? [0] : []);
  assert.equal(await setRate(999, 100, -20, 1), 0);
  assert.equal(child.colorProps.colorRate, 999, 'event writes bypass the 0x558c50 clamp');
  const ev = child.intEvents.get('ch:83');
  assert.deepEqual(
    [ev.mode, ev.from, ev.target, ev.duration, ev.delay, ev.easing],
    [0, 9, 999, 100, -20, 1],
  );
  assert.equal(ev.endAt, 2080, 'signed delay folds into the end time (2000+100-20)');
  assert.equal(ev.anchored, true, 'front stage child events are anchored');
  assert.equal(await setRate(-5, 100, 0, 0, 44), 0);
  assert.equal(child.colorProps.colorRate, -5, 'negative event target stored raw');
  assert.equal(child.intEvents.get('ch:83').from, 44, 'named-0 start overrides the base');
  // Wait at t=2050 drains the one-shot event (endAt 2100) without touching
  // the stored color_rate value.
  now = 2050;
  assert.equal(await objCmd(state, [FRONT, 2, -1, 5, 93, -1, 6, 83, 4]), 0);
  assert.deepEqual(state.delayCalls, [[50, false]], 'wait delays the remainder once');
  assert.equal(child.intEvents.get('ch:83'), undefined, 'wait consumes the event');
  assert.equal(child.colorProps.colorRate, -5, 'wait does not rewrite the value');
  // Missing child / parent: handled no-ops.
  assert.equal(await objCmd(state, [FRONT, 2, -1, 5, 93, -1, 99, 83, 0], [1, 2, 3, 4]), 0);
  assert.equal(state.objects[0].get(5).children.has(99), false);
  assert.equal(await objCmd(state, [FRONT, 2, -1, 99, 93, -1, 6, 83, 0], [1, 2, 3, 4]), 0);
  assert.equal(state.objects[0].has(99), false);
});

// --- cmd:65...93...93...16777216/.16777217 (excall grandchild GAN) ----------

test('cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.16777216 excall grandchild load_gan targets the system grandchild', async () => {
  const state = makeObjectState();
  const gc = seedChild(seedChild(seedExcall(state, 1, 5), 6), 7, {name: 'gc'});
  const mainGc = seedChild(seedChild(seed(state, FRONT, 5), 6), 7, {name: 'main-gc'});
  assert.deepEqual(
    siglusStagePath([65, -1, 9, 1, 2, -1, 5, 93, -1, 6, 93, -1, 7, 0x1000000]),
    [65, 1, 2, -1, 5, 93, -1, 6, 93, -1, 7, 0x1000000],
  );
  assert.equal(
    await objCmd(state, [65, -1, 9, 1, 2, -1, 5, 93, -1, 6, 93, -1, 7, 0x1000000], ['ef.gan']),
    0,
  );
  assert.deepEqual(gc.gan, {file: 'ef.gan'}, 'excall grandchild GAN loaded');
  assert.equal(mainGc.gan, undefined, 'main front grandchild untouched');
  assert.equal(
    await objCmd(state, [65, -1, 9, 1, 2, -1, 5, 93, -1, 6, 93, -1, 99, 0x1000000], ['x.gan']),
    0,
  );
  assert.equal(
    state.systemObjects.get(5).children.get(6).children.get(99).gan.file,
    'x.gan',
    'missing grandchild materializes under the excall parent',
  );
  assert.equal(
    await objCmd(state, [65, 1, 2, -1, 99, 93, -1, 6, 93, -1, 7, 0x1000000], ['y.gan']),
    0,
  );
  assert.equal(state.systemObjects.has(99), false, 'missing excall parent creates nothing');
});

test('cmd:65.-1.*.1.2.-1.*.93.-1.*.93.-1.*.16777217 excall grandchild start_gan starts the system grandchild', async (t) => {
  t.mock.method(performance, 'now', () => 777);
  const state = makeObjectState();
  const gc = seedChild(seedChild(seedExcall(state, 1, 5), 6), 7, {name: 'gc'});
  const loadPath = [65, -1, 9, 1, 2, -1, 5, 93, -1, 6, 93, -1, 7, 0x1000000];
  const startPath = [65, -1, 9, 1, 2, -1, 5, 93, -1, 6, 93, -1, 7, 0x1000001];
  assert.equal(await objCmd(state, loadPath, ['ef.gan']), 0);
  assert.equal(await objCmd(state, startPath, [3, 1]), 0);
  assert.equal(gc.gan.file, 'ef.gan');
  assert.equal(gc.gan.sequence, 3, 'grandchild sequence stored at +0x28');
  assert.equal(gc.gan.loop, true);
  assert.equal(gc.gan.started, 777, 'frozen-clock start stamp');
  assert.equal(await objCmd(state, startPath, []), 0);
  assert.deepEqual(
    [gc.gan.sequence, gc.gan.loop],
    [0, true],
    'no-arg overload starts sequence 0 looping (0x55c996 preset)',
  );
  assert.equal(await objCmd(state, loadPath, ['']), 0);
  assert.equal(gc.gan.file, '', 'empty grandchild load stops playback');
  assert.equal(gc.gan.sequence, undefined);
});

// --- cmd:38.2.-1.*.93.-1.*.52.1 (child frame_action start) -------------------

test('cmd:38.2.-1.*.93.-1.*.52.1 child frame_action start forwards time/name/extra args', async (t) => {
  t.mock.method(performance, 'now', () => 3000);
  const state = makeObjectState();
  const child = seedChild(seed(state, FRONT, 5), 6);
  const fa = (op, ...args) => objCmd(state, [FRONT, 2, -1, 5, 93, -1, 6, 52, op], args);
  assert.equal(await fa(1, 250, 'cb_child', 7, 8), 0);
  assert.deepEqual(
    state.faCalls,
    [[[38, 2, -1, 5, 93, -1, 6, 52], 't', 250, 'cb_child', [7, 8], false]],
    'op1 starts a frame-clock action on the child path (leaf 0x560590)',
  );
  assert.equal(await fa(3, 250, 'cb_loop'), 0);
  assert.deepEqual(state.faCalls.at(-1).slice(2), [250, 'cb_loop', [], true], 'op3 is start_real');
  // The $sys_change_mark system command arms the pattern cycle instead of
  // starting a frame action (TS branch at object-event-commands 52/op1).
  const before = state.faCalls.length;
  assert.equal(await fa(1, 0, '$sys_change_mark'), 0);
  assert.equal(state.faCalls.length, before, 'no frame action started for the mark');
  assert.deepEqual(child.patternCycle, {count: 11, duration: 1000, started: 3000, anchored: true});
  // Missing child / parent never reach the leaf.
  assert.equal(await objCmd(state, [FRONT, 2, -1, 5, 93, -1, 99, 52, 1], [1, 'x']), 0);
  assert.equal(state.faCalls.length, before);
  assert.equal(await objCmd(state, [FRONT, 2, -1, 99, 93, -1, 6, 52, 1], [1, 'x']), 0);
  assert.equal(state.faCalls.length, before);
});

// --- cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.38 (excall[0] child create) ----------

test('cmd:65.-1.*.0.-1.*.2.-1.*.93.-1.*.38 excall[0] child create loads/positions and drops empty names', async () => {
  assert.deepEqual(
    siglusStagePath([65, -1, 9, 0, -1, 1, 2, -1, 5, 93, -1, 6, 38]),
    [65, 1, 2, -1, 5, 93, -1, 6, 38],
  );
  assert.deepEqual(
    siglusStagePath([65, -1, 0, 0, -1, 1, 2, -1, 5, 93, -1, 6, 38]),
    [38, 2, -1, 5, 93, -1, 6, 38],
  );
  assert.deepEqual(
    siglusStagePath([65, -1, 0, 0, -1, 0, 2, -1, 5, 93, -1, 6, 38]),
    [37, 2, -1, 5, 93, -1, 6, 38],
  );
  const state = makeObjectState();
  const sysParent = seedExcall(state, 1, 5);
  const mainParent = seed(state, FRONT, 5);
  const createSys = (...args) =>
    objCmd(state, [65, -1, 9, 0, -1, 1, 2, -1, 5, 93, -1, 6, 38], args);
  assert.equal(await createSys('bgx', 1, 10, 20, 3), 0);
  const created = sysParent.children.get(6);
  assert.deepEqual(
    [created.type, created.name, created.visible, created.x, created.y, created.pattern],
    [2, 'bgx', true, 10, 20, 3],
    'excall child create stores type/name/visible/x/y/pattern (0x55abed)',
  );
  assert.deepEqual(state.graphicCalls, [['bgx', 3]], 'pattern load uses arg4 (0x5ff2c0)');
  // Index-0 form aliases the main front stage, not system objects.
  assert.equal(await objCmd(state, [65, -1, 0, 0, -1, 1, 2, -1, 5, 93, -1, 6, 38], ['bgm', 0]), 0);
  const mainCreated = mainParent.children.get(6);
  assert.deepEqual(
    [mainCreated.name, mainCreated.visible, mainCreated.x, mainCreated.pattern],
    ['bgm', false, 0, 0],
  );
  assert.equal(sysParent.children.get(6).name, 'bgx', 'main create leaves excall child alone');
  // Empty filename: init(1) runs, the sev10 path leaves the slot empty.
  const callsBefore = state.graphicCalls.length;
  assert.equal(await createSys(''), 0);
  assert.equal(sysParent.children.has(6), false, 'empty name drops the excall child slot');
  assert.equal(state.graphicCalls.length, callsBefore, 'no load for the empty name');
  // Missing parent: handled no-op.
  assert.equal(await objCmd(state, [65, 1, 2, -1, 99, 93, -1, 6, 38], ['bgz', 1, 1, 2, 0]), 0);
  assert.equal(state.systemObjects.has(99), false);
});

// --- cmd:65.-1.*.1.2.-1.*.93.-1.*.67.0 (scale_x_eve.set) ---------------------

test('cmd:65.-1.*.1.2.-1.*.93.-1.*.67.0 excall child scale_x_eve.set animates scale[0]', async (t) => {
  t.mock.method(performance, 'now', () => 5000);
  const state = makeObjectState();
  const child = seedChild(seedExcall(state, 1, 5), 6, {scale: [100, 200]});
  const mainChild = seedChild(seed(state, FRONT, 5), 6, {scale: [7, 8]});
  const setX = (...args) =>
    objCmd(state, [65, -1, 9, 1, 2, -1, 5, 93, -1, 6, 67, 0], args, args.length === 5 ? [0] : []);
  assert.equal(await setX(333, 100, 0, 0), 0);
  assert.deepEqual(child.scale, [333, 200], 'scale_x target stored, scale_y preserved');
  assert.equal(child.scaleEvents.x.from, 100, 'base defaults to current scale_x (+0x53c)');
  assert.equal(child.intEvents.get('ch:67').target, 333);
  assert.deepEqual(mainChild.scale, [7, 8], 'main front child untouched');
  assert.equal(await setX(444, 100, 0, 0, 55), 0);
  assert.equal(child.scaleEvents.x.from, 55, 'named-0 start overrides the base scale');
  assert.deepEqual(child.scale, [444, 200]);
  assert.equal(await objCmd(state, [65, 1, 2, -1, 5, 93, -1, 6, 67, 7], [445, 100, 0, 0]), 0);
  assert.deepEqual(child.scale, [445, 200], 'op7 set_real writes scale_x too');
  // Short 2-arg form falls through the specialized guard to the shared
  // intEvent leaf: base reads scale[0] and the setter preserves scale[1].
  assert.equal(await objCmd(state, [65, 1, 2, -1, 5, 93, -1, 6, 67, 0], [888, 100]), 0);
  assert.deepEqual(child.scale, [888, 200], 'short-form set preserves scale_y');
  assert.equal(child.intEvents.get('ch:67').from, 445, 'short-form base reads scale_x');
  // Missing child: handled no-op.
  assert.equal(await objCmd(state, [65, 1, 2, -1, 5, 93, -1, 99, 67, 0], [1, 2, 3, 4]), 0);
  assert.equal(state.systemObjects.get(5).children.has(99), false);
});

// --- prop:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.3 (grandchild x) ------------------

test('prop:65.0.-1.*.2.-1.*.93.-1.*.93.-1.*.3 excall grandchild x is a raw dword (+0x3b0)', () => {
  const state = makeObjectState();
  const gc = seedChild(seedChild(seedExcall(state, 1, 5), 6), 7, {x: 42});
  const backGc = seedChild(seedChild(seedExcall(state, 2, 5), 6), 7, {x: 1});
  const x = (page, value) =>
    siglusProperty(state, [65, 0, -1, page, 2, -1, 5, 93, -1, 6, 93, -1, 7, 3], value);
  assert.equal(x(1), 42, 'excall front grandchild x read (0x55963c)');
  resetDirty(state);
  assert.equal(x(1, -9), -9, 'raw negative store (0x55965b), no clamp');
  assert.equal(state.systemObjectsDirty, true);
  assert.equal(backGc.x, 1, 'excall back grandchild untouched');
  resetDirty(state);
  assert.equal(x(1, -9), -9);
  assert.equal(state.systemObjectsDirty, false, 'unchanged write stays clean');
  assert.equal(x(0, 77), 77, 'index-0 form selects the back page');
  assert.equal(backGc.x, 77);
  assert.equal(gc.x, -9, 'front grandchild untouched by back write');
  assert.equal(x(1, 0x100000007), 7, 'int32 wrap on store');
  assert.equal(x(1, 3.9), 3, 'float truncates to int32');
  // Missing grandchild: get reads 0, set materializes the slot.
  const missing = (value) =>
    siglusProperty(state, [65, 1, 2, -1, 5, 93, -1, 6, 93, -1, 99, 3], value);
  assert.equal(missing(), 0, 'missing grandchild get reads 0');
  assert.equal(missing(5), 5);
  assert.equal(
    state.systemObjects.get(5).children.get(6).children.get(99).x,
    5,
    'missing grandchild set creates the slot',
  );
});

// --- prop:49.-1.*.2.-1.*.93.-1.*.12 (stage-alias child scale_x) -------------

test('prop:49.-1.*.2.-1.*.93.-1.*.12 stage-alias child scale_x resolves by index 0/1 (+0x53c)', () => {
  const state = makeObjectState();
  const frontChild = seedChild(seed(state, FRONT, 5), 6, {scale: [640, 480]});
  const backChild = seedChild(seed(state, BACK, 5), 6, {scale: [10, 20]});
  const unsetChild = seedChild(seed(state, FRONT, 9), 6);
  const scaleX = (idx, root, value) =>
    siglusProperty(state, [49, -1, idx, 2, -1, root, 93, -1, 6, 12], value);
  assert.equal(scaleX(1, 5), 640, 'index 1 aliases the front stage (0x566490->0x566580)');
  assert.equal(scaleX(0, 5), 10, 'index 0 aliases the back stage');
  assert.equal(scaleX(1, 9), 1000, 'unset scale defaults to 1000 (init +0x538)');
  resetDirty(state);
  assert.equal(scaleX(1, 5, 777), 777, 'raw scale_x store (0x5599b2)');
  assert.deepEqual(frontChild.scale, [777, 480], 'scale_y preserved');
  assert.equal(state.objectsDirty, true);
  resetDirty(state);
  assert.equal(scaleX(1, 5, 777), 777);
  assert.equal(state.objectsDirty, false, 'unchanged write stays clean');
  assert.equal(scaleX(0, 5, -5), -5, 'negative scale stored raw');
  assert.deepEqual(backChild.scale, [-5, 20]);
  assert.deepEqual(frontChild.scale, [777, 480], 'back write leaves front child alone');
  assert.equal(scaleX(1, 5, 0x100000007), 7, 'int32 wrap on store');
  assert.equal(scaleX(1, 99), 0, 'missing parent child get reads 0');
  assert.equal(scaleX(1, 5, 12.9), 12, 'float truncates to int32');
  void unsetChild;
});

// --- cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.35 (grandchild init) --------------

test('cmd:65.-1.*.2.2.-1.*.93.-1.*.93.-1.*.35 excall back grandchild init drops only that slot', async () => {
  const state = makeObjectState();
  const inner = seedChild(seedExcall(state, 2, 5), 6);
  seedChild(inner, 7, {x: 5});
  seedChild(inner, 8);
  seedChild(seedChild(seed(state, BACK, 5), 6), 7, {x: 9});
  state.frameActions.set('65.2.2.-1.5.93.-1.6.93.-1.7.52', {
    path: [65, 2, 2, -1, 5, 93, -1, 6, 93, -1, 7, 52],
  });
  state.frameActions.set('65.2.2.-1.5.93.-1.6.93.-1.8.52', {
    path: [65, 2, 2, -1, 5, 93, -1, 6, 93, -1, 8, 52],
  });
  assert.equal(
    await objCmd(state, [65, -1, 9, 2, 2, -1, 5, 93, -1, 6, 93, -1, 7, 35]),
    0,
    'init(1) via 0x5f5010 at 0x55abc7',
  );
  assert.equal(inner.children.has(7), false, 'grandchild slot dropped wholesale');
  assert.equal(inner.children.has(8), true, 'sibling grandchild survives');
  assert.equal(
    state.frameActions.has('65.2.2.-1.5.93.-1.6.93.-1.7.52'),
    false,
    'frame actions of the dropped grandchild are cleared',
  );
  assert.equal(state.frameActions.has('65.2.2.-1.5.93.-1.6.93.-1.8.52'), true);
  // Index-0 form aliases the main back stage grandchild instead.
  assert.equal(await objCmd(state, [65, -1, 0, 2, 2, -1, 5, 93, -1, 6, 93, -1, 7, 35]), 0);
  assert.equal(state.objects[1].get(5).children.get(6).children.has(7), false);
  assert.equal(inner.children.has(8), true, 'main-back init leaves excall back alone');
  // Missing intermediate parent: handled no-op.
  assert.equal(await objCmd(state, [65, 2, 2, -1, 99, 93, -1, 6, 93, -1, 7, 35]), 0);
  assert.equal(state.systemBackObjects.has(99), false);
});

// --- cmd:65.-1.*.1.2.-1.*.48 (excall set_pos) --------------------------------

test('cmd:65.-1.*.1.2.-1.*.48 excall set_pos stores x/y and form-1 z, dirty only on change', async () => {
  const state = makeObjectState();
  const eo = seedExcall(state, 1, 7, {x: 1, y: 2, z: 3});
  const back = seedExcall(state, 2, 7, {x: 9, y: 9, z: 9});
  assert.equal(await objCmd(state, [65, -1, 9, 1, 2, -1, 7, 48], [10, 20]), 0);
  assert.deepEqual([eo.x, eo.y, eo.z], [10, 20, 3], '2-arg form leaves z untouched (+0x408)');
  assert.equal(state.systemObjectsDirty, true);
  resetDirty(state);
  assert.equal(await objCmd(state, [65, 1, 2, -1, 7, 48], [10, 20]), 0);
  assert.equal(state.systemObjectsDirty, false, 'unchanged set_pos stays clean');
  assert.equal(await objCmd(state, [65, 1, 2, -1, 7, 48], [11, 22, 33]), 0);
  assert.deepEqual([eo.x, eo.y, eo.z], [11, 22, 33], '3-arg form stores z from slot2');
  assert.deepEqual([back.x, back.y, back.z], [9, 9, 9], 'excall back untouched');
  assert.equal(await objCmd(state, [65, 1, 2, -1, 7, 48], [0x100000007, -2.9, 4]), 0);
  assert.deepEqual([eo.x, eo.y], [7, -2], 'x/y int32-truncate on store');
  // Missing object materializes an empty slot first (native receiver).
  assert.equal(await objCmd(state, [65, 1, 2, -1, 99, 48], [1, 2]), 0);
  const created = state.systemObjects.get(99);
  assert.deepEqual([created.x, created.y, created.z], [1, 2, undefined]);
});

// --- cmd:65.-1.*.1.2.-1.*.93.-1.*.48 (excall child set_pos) ------------------

test('cmd:65.-1.*.1.2.-1.*.93.-1.*.48 excall child set_pos reorders only via z on sorted parents', async () => {
  const state = makeObjectState();
  const parent = seedExcall(state, 1, 5);
  parent.childSortType = 1;
  const child = seedChild(parent, 6, {x: 0, y: 0, z: 0});
  const plainParent = seedExcall(state, 1, 9);
  const plainChild = seedChild(plainParent, 6, {x: 0, y: 0, z: 0});
  // Sorted parent + z change: full reorder (moves cleared) at 0x55972b.
  resetDirty(state);
  assert.equal(await objCmd(state, [65, -1, 9, 1, 2, -1, 5, 93, -1, 6, 48], [44, 55, 66]), 0);
  assert.deepEqual([child.x, child.y, child.z], [44, 55, 66]);
  assert.equal(state.systemObjectsDirty, true);
  assert.equal(state.systemObjectMoves, undefined, 'z change on a sorted parent forces reorder');
  // Unsorted parent: patched move is tracked instead.
  resetDirty(state);
  assert.equal(await objCmd(state, [65, 1, 2, -1, 9, 93, -1, 6, 48], [44, 55, 66]), 0);
  assert.deepEqual([plainChild.x, plainChild.y, plainChild.z], [44, 55, 66]);
  assert.ok(state.systemObjectMoves?.has(plainChild), 'unsorted parent tracks the moved child');
  // Missing child materializes under the existing parent; missing parent no-ops.
  assert.equal(await objCmd(state, [65, 1, 2, -1, 5, 93, -1, 99, 48], [1, 2, 3]), 0);
  assert.deepEqual(
    (() => {
      const c = parent.children.get(99);
      return [c.x, c.y, c.z];
    })(),
    [1, 2, 3],
  );
  assert.equal(await objCmd(state, [65, 1, 2, -1, 99, 93, -1, 6, 48], [1, 2, 3]), 0);
  assert.equal(state.systemObjects.has(99), false);
});

// --- prop:83.2097152021/.2022/.2023 (cur_call declared locals) --------------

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

test('prop:83.2097152021 prop:83.2097152022 prop:83.2097152023 cur_call declared locals 21/22/23 round-trip by declaration index', async () => {
  const CALL = 125 << 24;
  assert.equal(CALL | 21, 2097152021);
  assert.equal(CALL | 22, 2097152022);
  assert.equal(CALL | 23, 2097152023);
  const code = [];
  // Declare slots 0..21 as int scalars (form 10), slot 22 as a string
  // scalar (form 20), slot 23 as an intlist (form 11) of initial size 3.
  // Declaration i lands at index i in the native vector (stride 0x16c at
  // 0x54cf10), so slots 21/22/23 are the 22nd/23rd/24th declarations.
  for (let i = 0; i <= 21; i++) code.push(0x07, ...vmI32(10), ...vmI32(i));
  code.push(0x07, ...vmI32(20), ...vmI32(22));
  code.push(...vmPushInt(3), 0x07, ...vmI32(11), ...vmI32(23));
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
  // Defaults before any store: int reads 0, string reads '', intlist reads 0.
  readInto(0, [83, CALL | 21]);
  readInto(1, [83, CALL | 22], 20);
  readInto(2, [83, CALL | 23, -1, 1]);
  // Scalar round-trips for slots 21 (int) and 22 (string).
  assign([83, CALL | 21], vmPushInt(12345), 10);
  assign([83, CALL | 22], vmPushStr(0), 20);
  readInto(3, [83, CALL | 21]);
  readInto(4, [83, CALL | 22], 20);
  // Intlist slot 23: element write/read, bounds, and get_size (member 9).
  assign([83, CALL | 23, -1, 2], vmPushInt(777), 10);
  readInto(5, [83, CALL | 23, -1, 2]);
  // Out-of-bounds element 3 (size 3): the bound leaf 0x560da0 stores
  // nothing, so the later read still defaults to 0.
  assign([83, CALL | 23, -1, 3], vmPushInt(999), 10);
  readInto(6, [83, CALL | 23, -1, 3]);
  code.push(
    ...vmElm(25, -1, 7),
    ...vmElm(83, CALL | 23, 9),
    ...vmCmd(0, [], [], 10),
    0x20,
    ...vmI32(13),
    ...vmI32(10),
    ...vmI32(1),
  );
  // Neighbour slot 20 is an independent int scalar (still default 0).
  readInto(8, [83, CALL | 20]);
  code.push(0x16);

  const scene = {
    name: 'test',
    code: Uint8Array.from(code),
    strings: ['hello'],
    labels: [],
    entries: [0],
    properties: [],
    commands: [],
    commandNames: [],
  };
  const pack = {
    sceneNames: ['test'],
    properties: [],
    propertyNames: [],
    commands: [],
    commandNames: [],
    commandScenes: [],
    scene: () => scene,
  };
  const props = new Map();
  const vm = new SiglusVm(
    pack,
    {
      command: async () => 0,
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
  await vm.run('test', 0);
  assert.equal(props.get('25.-1.0'), 0, 'slot 21 int default reads 0');
  assert.equal(props.get('25.-1.1'), '', 'slot 22 string default reads empty');
  assert.equal(props.get('25.-1.2'), 0, 'slot 23 intlist default element reads 0');
  assert.equal(props.get('25.-1.3'), 12345, 'slot 21 int round-trip');
  assert.equal(props.get('25.-1.4'), 'hello', 'slot 22 string round-trip');
  assert.equal(props.get('25.-1.5'), 777, 'slot 23 intlist element round-trip');
  assert.equal(props.get('25.-1.6'), 0, 'slot 23 out-of-bounds element reads 0');
  assert.equal(props.get('25.-1.7'), 3, 'slot 23 get_size reads the declared size');
  assert.equal(props.get('25.-1.8'), 0, 'slot 20 neighbour unaffected');
});

// --- prop:65.-1.*.1.6.-1.*.13 (objbtngroup layer) ---------------------------

test('prop:65.-1.*.1.6.-1.*.13 excall objbtngroup layer is a raw dword (+0x128, default 0)', () => {
  const state = makeObjectState();
  const layer = (path, value) => siglusProperty(state, path, value);
  assert.equal(layer([65, -1, 9, 1, 6, -1, 3, 13]), 0, 'unset layer reads 0');
  assert.equal(layer([65, -1, 9, 1, 6, -1, 3, 13], 17), 17, 'raw store at 0x566b31');
  assert.equal(layer([65, 1, 6, -1, 3, 13]), 17, 'resolved excall form reads the same slot');
  assert.equal(layer([65, -1, 5, 1, 6, -1, 3, 13]), 17, 'any nonzero excall index aliases front');
  assert.equal(layer([65, 1, 6, -1, 4, 13]), 0, 'other group keeps its own layer');
  assert.equal(layer([65, 2, 6, -1, 3, 13]), 0, 'excall back layer is independent');
  assert.equal(layer([65, 1, 6, -1, 3, 13], 0x100000005), 5, 'int32 wrap on store');
  assert.equal(layer([65, 1, 6, -1, 3, 13], -3), -3, 'negative layer stored raw');
  assert.equal(layer([38, 6, -1, 3, 13], 99), 99, 'main stage layer is independent');
  assert.equal(layer([65, 1, 6, -1, 3, 13]), -3, 'main write leaves excall layer alone');
  // The command-leaf form (member 13 through executeSiglusButtonGroupCommand)
  // shares the same keyed store: set with one arg, get with none.
  const gs = {
    groupProps: new Map(),
    activeGroups: new Set(),
    cancelGroups: new Set(),
    decisions: new Map(),
  };
  const prefix = '65.1.6.-1.3';
  assert.deepEqual(
    executeSiglusButtonGroupCommand(gs, 3, 13, [23], prefix, () => -1),
    {
      value: undefined,
      syncActive: false,
    },
  );
  assert.deepEqual(
    executeSiglusButtonGroupCommand(gs, 3, 13, [], prefix, () => -1),
    {
      value: 23,
      syncActive: false,
    },
  );
  assert.equal(gs.groupProps.get('65.1.6.-1.3.13'), 23);
  assert.deepEqual(
    executeSiglusButtonGroupCommand(gs, 3, 13, [1, 2], prefix, () => -1),
    {
      value: undefined,
      syncActive: false,
    },
  );
  assert.equal(gs.groupProps.get('65.1.6.-1.3.13'), 23, 'multi-arg form stores nothing');
});
