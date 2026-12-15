import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {siglusDispatchCommand} from '../dist/engines/siglus/command-router.js';
import {
  siglusIsBuiltinPropertyRoot,
  siglusProperty,
} from '../dist/engines/siglus/object-properties.js';
import {SiglusVm} from '../dist/engines/siglus/vm.js';

// Coverage for the top 60 highest-call untested cur_call entries
// (status.implemented && !unit_tested && surface === 'cur_call', sorted by
// corpusUsage.totalCalls desc, id asc tie-break), audited against anemoi
// SiglusEngine.exe 1.1.141.3 (SHA-256 checked below; binary never executed;
// /usr/bin/objdump -d --x86-asm-syntax=intel):
//
//   cur_call root dispatcher 0x54ce20: single-segment paths write the
//     result dword ([ebx+0x14] at 0x54ce5e); member 0 -> L intlist leaf
//     0x55d3d0 on [frame+0x158] (call at 0x54ce98, disp imm at 0x54ce91),
//     member 1 -> K strlist leaf 0x55dfe0 on [frame+0x210] (call at
//     0x54ced2, disp imm at 0x54cece); declared locals test
//     (member & 0xff000000) == 0x7d000000 at 0x54cede/0x54cee3 (imms at
//     0x54cedf/0x54cee4), index via movzx si at 0x54cf0d, stride 0x16c
//     (`imul ecx,0x16c` at 0x54cf10, imm at 0x54cf12) over the declaration
//     vector at [frame+0x144] (disp at 0x54cf16, imm at 0x54cf18), then
//     call 0x680060 at 0x54cf1c; anything else logs severity 2 via
//     0x68f530 at 0x54cf46.
//   Declared-local dispatcher 0x680060 branches on the declaration form
//     dword [entry+0x4]: 10 (int scalar, cmp at 0x680092) reads/writes the
//     dword at +0x8 (get via 0x682ea0 at 0x68009e, set store at 0x6800c6);
//     20 (str scalar, cmp at 0x6800dd) calls the string dispatcher
//     0x55e150 on [entry+0xc] at 0x6800ec; 11 (intlist, cmp at 0x680108)
//     copies the vector at +0x160 and calls 0x55d3d0 with edx=0x20
//     (imm at 0x680127) at 0x680131; 21 (strlist, cmp at 0x680155) calls
//     0x55dfe0 at 0x68017a; forms 13/23/14/24 (cmp at
//     0x68019e/0x6801a3/0x6801a8/0x6801ad) join the object branch
//     0x682f20 at 0x6801ea on [entry+0x24].
//   String dispatcher 0x55e150: member 0 upper (test eax at 0x55e1de ->
//     0x6bba90 at 0x55e1ee), 1 lower (cmp 1 at 0x55e22a -> 0x6bbaf0 at
//     0x55e23b), 6 cnt ([edi+0x10] at 0x55e24e -> 0x682ea0 at 0x55e251),
//     5 len (cmp 5 at 0x55e25b, per-word width loop 0x55e284), 2 left
//     (cmp 2 at 0x55e2b4), 7 left-by-column (cmp 7 at 0x55e30c, movzx word
//     [esi] at 0x55e358), 4 right (cmp 4 at 0x55e3a7), 9 right-by-column
//     (cmp 9 at 0x55e3ec, movzx word [edx-2] at 0x55e450), 3 mid (cmp 3 at
//     0x55e55d), 8 mid_len (cmp 8 at 0x55e5fa), 10 find (cmp 0xa at
//     0x55e6d9, fold 0x6bbaf0 at 0x55e6ea/0x55e70b), 11 rfind (cmp 0xb at
//     0x55e73c), 13 code (cmp 0xd at 0x55e7f1), 12 toInt (cmp 0xc at
//     0x55e81e -> 0x6bb960 at 0x55e827).
//   Intlist dispatcher 0x55d3d0: element bit views 3/4/5/7/6 (cmp at
//     0x55d587/0x55d5a9/0x55d5cb/0x55d5ed/0x55d60f) recurse into 0x55d3d0;
//     10 clear-all (cmp at 0x55d631 -> clear leaf 0x560c70 at 0x55d638),
//     2 resize (cmp at 0x55d642 -> 0x560cd0 at 0x55d64f), 9 get_size (cmp
//     at 0x55d659), 8 clear-range (cmp at 0x55d720), 1 set-list (cmp at
//     0x55d7c6, argstruct stride 0x164 at 0x55d87a, element leaf 0x560da0
//     at 0x55d866, store [eax] at 0x55d872).
//   Strlist dispatcher 0x55dfe0: -1 element (cmp at 0x55e02e -> bound leaf
//     0x5610b0 at 0x55e03e, then string dispatcher 0x55e150 at 0x55e052
//     when more segments follow), 3 clear-all (cmp at 0x55e09d -> leaf
//     0x560f70 at 0x55e0a2), 2 resize (cmp at 0x55e0a9 -> leaf 0x560fe0 at
//     0x55e0b4), 4 get_size (cmp at 0x55e0bb -> 0x682ea0 at 0x55e0d5);
//     member 1 does not exist in the cmp chain.
//   Element bound leaves: int 0x560da0 (`js` at 0x560de7, count `jle` at
//     0x560dfc) and str 0x5610b0 (`js` at 0x5610f7, `jle` at 0x561112)
//     reject idx < 0 or idx >= size (get 0/'', set stores nothing).
//     Clear leaves 0x560c70/0x560f70 zero the vector and restore the
//     initial size stored at +0xb0 (locked-byte check [esi+0xb4] at
//     0x560c73/0x560f73); resize leaves 0x560cd0/0x560fe0 keep the size
//     and log severity 2 when the locked byte is clear ([edi+0xb4] cmp
//     at 0x560cfd / [esi+0xb4] at 0x56100d).
//
// Because the same path (e.g. cmd:83.2097152000.2) means str.left for a
// form-20 declaration, intlist resize for form 11 and strlist resize for
// form 21 natively (0x680060 form branch), the runtime tests below run
// each ambiguous member under every applicable declaration form in
// separate VM runs and pin all three routings.
//
// No native discrepancy was found in these paths: the VM matches the
// disassembled dispatch (form routing, signed/jle element bounds,
// display-column widths per UTF-16 code unit, int32 toInt wrap, clear
// restoring the initial size, per-frame locals/L/K isolation and
// checkpoint/restore of frame locals and L/K sizes).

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
  const bodyHash = (va, size) => {
    const start = offset(va, size);
    return createHash('sha256')
      .update(bytes.subarray(start, start + size))
      .digest('hex');
  };
  const callTarget = (at) => at + 5 + (u32(at + 1) | 0);
  return {u32, byte, bodyHash, callTarget};
}

// --- PE pins -----------------------------------------------------------------

test(
  'PE: cur_call dispatcher 0x54ce20 routes L/K/declared locals (prop:83.2097152018 prop:83.2097152009.-1.* cmd:83.2097152000.3 cmd:83.1.-1.*.12)',
  {skip: optional},
  () => {
    const {u32, byte, bodyHash, callTarget} = openAnemoi();
    // Member 0 -> L intlist on [frame+0x158] (disp imm at 0x54ce91, call
    // at 0x54ce98); member 1 -> K strlist on [frame+0x210] (disp imm at
    // 0x54cece, call at 0x54ced2); declared branch (0x54cedc..0x54cf24).
    assert.equal(u32(0x54ce91), 0x158, 'L receiver disp at 0x54ce8f');
    assert.equal(callTarget(0x54ce98), 0x55d3d0, 'L leaf call at 0x54ce98');
    assert.equal(byte(0x54cea7), 1, 'member-1 cmp imm at 0x54cea5');
    assert.equal(u32(0x54cece), 0x210, 'K receiver disp at 0x54cecc');
    assert.equal(callTarget(0x54ced2), 0x55dfe0, 'K leaf call at 0x54ced2');
    assert.equal(u32(0x54cedf), 0xff000000, 'owner mask at 0x54cede');
    assert.equal(u32(0x54cee4), 0x7d000000, 'owner cmp at 0x54cee3');
    assert.equal(u32(0x54cf12), 0x16c, 'declaration stride at 0x54cf10');
    assert.equal(u32(0x54cf18), 0x144, 'declaration vector disp at 0x54cf16');
    assert.equal(callTarget(0x54cf1c), 0x680060, 'declared-local call at 0x54cf1c');
    assert.equal(
      bodyHash(0x54cedc, 0x48),
      '2caadb9028c4cae5e67b41901b55a8f9f3026a3373112b805feb2392c4e40474',
    );
    assert.equal(
      bodyHash(0x54ce66, 0x42),
      'bf86257be6d70dd1cd0a8a91876919b2dfe97c3d7ade48d424f883abc8014401',
    );
  },
);

test(
  'PE: declared-local dispatcher 0x680060 form branches 10/20/11/21 (cmd:83.2097152000.1 cmd:83.2097152000.2 cmd:83.2097152002.9 cmd:83.2097152002.3)',
  {skip: optional},
  () => {
    const {u32, byte, bodyHash, callTarget} = openAnemoi();
    // Form dword at [entry+0x4] (load at 0x68008d).
    // Form 10 int scalar: get dword [+0x8] via 0x682ea0 at 0x68009e,
    // set store [ecx+0x8] at 0x6800c6 (disp byte at 0x6800c8).
    assert.equal(byte(0x680094), 0xa, 'form-10 cmp imm at 0x680092');
    assert.equal(byte(0x68009d), 8, 'int get disp at 0x68009b');
    assert.equal(callTarget(0x68009e), 0x682ea0, 'int get call at 0x68009e');
    assert.equal(byte(0x6800c8), 8, 'int set disp at 0x6800c6');
    assert.equal(
      bodyHash(0x680092, 0x16),
      'c997a827f325b7a55190f42ffff88d0d4ffce77760df23fc1938ab6326295f15',
    );
    // Form 20 str scalar: lea ecx,[entry+0xc] at 0x6800e6, call 0x55e150
    // at 0x6800ec.
    assert.equal(byte(0x6800df), 0x14, 'form-20 cmp imm at 0x6800dd');
    assert.equal(byte(0x6800e8), 0xc, 'str receiver add imm at 0x6800e6');
    assert.equal(callTarget(0x6800ec), 0x55e150, 'str dispatcher call at 0x6800ec');
    assert.equal(
      bodyHash(0x6800dd, 0x2b),
      '52077b1c2763cdf05de5d7d78337f04e67aba28aa20507ecd619a3d341246ddf',
    );
    // Form 11 intlist: vector copy at +0x160 (disp imm at 0x68010f),
    // edx=0x20 (imm at 0x680127), call 0x55d3d0 at 0x680131.
    assert.equal(byte(0x68010a), 0xb, 'form-11 cmp imm at 0x680108');
    assert.equal(u32(0x68010f), 0x160, 'intlist vector disp at 0x68010d');
    assert.equal(u32(0x680127), 0x20, 'intlist edx imm at 0x680126');
    assert.equal(callTarget(0x680131), 0x55d3d0, 'intlist call at 0x680131');
    assert.equal(
      bodyHash(0x680108, 0x4d),
      '91090d49175a4ffda42e26c18a37258b6cb9f9c046258eeb73bdf255774bfeb6',
    );
    // Form 21 strlist: call 0x55dfe0 at 0x68017a.
    assert.equal(byte(0x680157), 0x15, 'form-21 cmp imm at 0x680155');
    assert.equal(callTarget(0x68017a), 0x55dfe0, 'strlist call at 0x68017a');
    assert.equal(
      bodyHash(0x680155, 0x49),
      'd386b4f722171f26f86b085168ffcb6062b9d4457d74a7204dbfb8e41f8b3097',
    );
    // Forms 13/23/14/24 join the object branch: add ecx,0x24 at
    // 0x6801e7 (imm byte at 0x6801e9), call 0x682f20 at 0x6801ea.
    assert.equal(byte(0x6801a0), 0xd, 'form-13 cmp imm at 0x68019e');
    assert.equal(byte(0x6801a5), 0x17, 'form-23 cmp imm at 0x6801a3');
    assert.equal(byte(0x6801aa), 0xe, 'form-14 cmp imm at 0x6801a8');
    assert.equal(byte(0x6801af), 0x18, 'form-24 cmp imm at 0x6801ad');
    assert.equal(byte(0x6801e9), 0x24, 'object receiver add imm at 0x6801e7');
    assert.equal(callTarget(0x6801ea), 0x682f20, 'object branch call at 0x6801ea');
  },
);

test(
  'PE: string dispatcher 0x55e150 cmp chain members 0-13 (cmd:83.2097152000.5 cmd:83.2097152000.6 cmd:83.2097152001.11 cmd:83.2097152001.12 cmd:83.2097152002.7 cmd:83.1.-1.*.7)',
  {skip: optional},
  () => {
    const {byte, bodyHash, callTarget} = openAnemoi();
    // Member dispatch on eax (first path segment), reached after the
    // single-segment get/set forms at 0x55e18a/0x55e1c0.
    assert.equal(callTarget(0x55e1ee), 0x6bba90, 'member 0 upper call at 0x55e1ee');
    assert.equal(byte(0x55e22c), 1, 'member-1 cmp imm at 0x55e22a');
    assert.equal(callTarget(0x55e23b), 0x6bbaf0, 'member 1 lower call at 0x55e23b');
    assert.equal(byte(0x55e24b), 6, 'member-6 cmp imm at 0x55e249');
    assert.equal(byte(0x55e250), 0x10, 'member 6 length disp at 0x55e24e');
    assert.equal(callTarget(0x55e251), 0x682ea0, 'member 6 int-ret call at 0x55e251');
    assert.equal(
      bodyHash(0x55e249, 0x13),
      'd62f6d71d7a4c12dd74cbec95744597dd876434268a56bffe3d1f6bdf4688fa9',
    );
    assert.equal(byte(0x55e25d), 5, 'member-5 cmp imm at 0x55e25b');
    assert.equal(byte(0x55e2b6), 2, 'member-2 cmp imm at 0x55e2b4');
    assert.equal(byte(0x55e30e), 7, 'member-7 cmp imm at 0x55e30c');
    assert.equal(byte(0x55e3a9), 4, 'member-4 cmp imm at 0x55e3a7');
    assert.equal(byte(0x55e3ee), 9, 'member-9 cmp imm at 0x55e3ec');
    assert.equal(byte(0x55e55f), 3, 'member-3 cmp imm at 0x55e55d');
    assert.equal(byte(0x55e5fc), 8, 'member-8 cmp imm at 0x55e5fa');
    assert.equal(byte(0x55e6db), 0xa, 'member-10 cmp imm at 0x55e6d9');
    assert.equal(callTarget(0x55e6ea), 0x6bbaf0, 'member 10 needle fold at 0x55e6ea');
    assert.equal(byte(0x55e73e), 0xb, 'member-11 cmp imm at 0x55e73c');
    assert.equal(byte(0x55e820), 0xc, 'member-12 cmp imm at 0x55e81e');
    assert.equal(callTarget(0x55e827), 0x6bb960, 'member 12 toInt call at 0x55e827');
    assert.equal(
      bodyHash(0x55e81e, 0x1c),
      '7ec0da9f5eb714cc3e5a57c095696dcc8ab39d562a6ebb8c7452fdd5dd65cd2b',
    );
    assert.equal(byte(0x55e7f3), 0xd, 'member-13 cmp imm at 0x55e7f1');
  },
);

test(
  'PE: intlist 0x55d3d0 / strlist 0x55dfe0 member chains and bound leaves (cmd:83.2097152000.10 cmd:83.2097152003.3 cmd:83.2097152004.9 prop:83.2097152000.-1.* prop:83.2097152010.-1.*)',
  {skip: optional},
  () => {
    const {u32, byte, bodyHash, callTarget} = openAnemoi();
    // Intlist: bit members 3/4/5/7/6 recurse; 10 -> clear 0x560c70 at
    // 0x55d638, 2 -> resize 0x560cd0 at 0x55d64f, 9 get_size, 8 range
    // clear, 1 set-list via element leaf 0x560da0 at 0x55d866.
    assert.equal(byte(0x55d589), 3, 'bit-3 cmp imm at 0x55d587');
    assert.equal(byte(0x55d5ab), 4, 'bit-4 cmp imm at 0x55d5a9');
    assert.equal(byte(0x55d5cd), 5, 'bit-5 cmp imm at 0x55d5cb');
    assert.equal(byte(0x55d5ef), 7, 'bit-7 cmp imm at 0x55d5ed');
    assert.equal(byte(0x55d611), 6, 'bit-6 cmp imm at 0x55d60f');
    assert.equal(callTarget(0x55d59c), 0x55d3d0, 'bit recurse call at 0x55d59c');
    assert.equal(byte(0x55d633), 0xa, 'member-10 cmp imm at 0x55d631');
    assert.equal(callTarget(0x55d638), 0x560c70, 'int clear call at 0x55d638');
    assert.equal(byte(0x55d644), 2, 'member-2 cmp imm at 0x55d642');
    assert.equal(callTarget(0x55d64f), 0x560cd0, 'int resize call at 0x55d64f');
    assert.equal(byte(0x55d65b), 9, 'member-9 cmp imm at 0x55d659');
    assert.equal(
      bodyHash(0x55d631, 0xef),
      '9567e7516ea7bdbb0e9d1c1865c3cb391c99438532b1cdc59a7b6d72a48503df',
    );
    assert.equal(byte(0x55d722), 8, 'member-8 cmp imm at 0x55d720');
    assert.equal(byte(0x55d7c8), 1, 'member-1 cmp imm at 0x55d7c6');
    assert.equal(callTarget(0x55d866), 0x560da0, 'set-list element call at 0x55d866');
    assert.equal(
      bodyHash(0x55d7c6, 0xc0),
      '9746427a4b0cf6f2d34bf274126fb4b188df84f030f188059954821782a223d7',
    );
    // Strlist: -1 element via 0x5610b0 at 0x55e03e then 0x55e150 at
    // 0x55e052; 3 -> clear 0x560f70, 2 -> resize 0x560fe0, 4 get_size.
    assert.equal(byte(0x55e030), 0xff, 'element cmp -1 imm at 0x55e02e');
    assert.equal(callTarget(0x55e03e), 0x5610b0, 'str element call at 0x55e03e');
    assert.equal(callTarget(0x55e052), 0x55e150, 'str element dispatch at 0x55e052');
    assert.equal(byte(0x55e09f), 3, 'member-3 cmp imm at 0x55e09d');
    assert.equal(callTarget(0x55e0a2), 0x560f70, 'str clear call at 0x55e0a2');
    assert.equal(byte(0x55e0ab), 2, 'member-2 cmp imm at 0x55e0a9');
    assert.equal(callTarget(0x55e0b4), 0x560fe0, 'str resize call at 0x55e0b4');
    assert.equal(byte(0x55e0bd), 4, 'member-4 cmp imm at 0x55e0bb');
    assert.equal(callTarget(0x55e0d5), 0x682ea0, 'str get_size call at 0x55e0d5');
    assert.equal(
      bodyHash(0x55e09d, 0x40),
      '48cd54e0b5b93133cf3f5a5b6641fbf637c294cf55c2d99785fde22bf5c84867',
    );
    assert.equal(
      bodyHash(0x55e02e, 0x62),
      '5ec81bbd8174f86090b73a1197ccce14bd41a5012c906bca78ea1e4c1205744e',
    );
    // Bound leaves: signed `js` guards (0x560de7 / 0x5610f7) then count
    // `jle` (0x560dfc / 0x561112).
    assert.equal(byte(0x560de7), 0x78, 'int element js opcode at 0x560de7');
    assert.equal(byte(0x560dfc), 0x7e, 'int element jle opcode at 0x560dfc');
    assert.equal(byte(0x5610f7), 0x78, 'str element js opcode at 0x5610f7');
    assert.equal(byte(0x561112), 0x7e, 'str element jle opcode at 0x561112');
    // Clear leaves restore the initial size at +0xb0 (locked byte cmp at
    // 0x560c73 / 0x560f73); resize leaves refuse locked lists.
    assert.equal(u32(0x560c75), 0xb4, 'int clear locked disp at 0x560c73');
    assert.equal(u32(0x560f75), 0xb4, 'str clear locked disp at 0x560f73');
    assert.equal(
      bodyHash(0x560c70, 0x5d),
      'a771488b3107ec51fb5740857a8158cce691deae20d001dd6a03acd66aed56fc',
    );
    assert.equal(
      bodyHash(0x560f70, 0x66),
      '267ac9e8702d64f43ec7b97d1be68face1f65e39e8bdf566c9fc9ebe6ce61ba5',
    );
  },
);

// --- VM harness --------------------------------------------------------------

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

// Builder over one scene's bytecode with storage slots in global list A
// (25.-1.<n>) so every produced value is observable from the host props map.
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
  // Execute a retForm command and store its result into A[slot].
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
  // Execute a retForm-0 command (no value pushed).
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

// --- Scalar declared locals --------------------------------------------------

test('prop:83.2097152018 prop:83.2097152020 prop:83.2097152024 prop:83.2097152025 prop:83.2097152026 prop:83.2097152027 prop:83.2097152028 prop:83.2097152029 prop:83.2097152030 prop:83.2097152031 declared scalar locals 18/20/24-31 round-trip by declaration index', async () => {
  const CALL = 125 << 24;
  assert.equal(CALL | 18, 2097152018);
  assert.equal(CALL | 20, 2097152020);
  assert.equal(CALL | 24, 2097152024);
  assert.equal(CALL | 31, 2097152031);
  const b = makeBuilder();
  // 32 declarations in slot order; targets 18/26/29 are string scalars,
  // 20/24/25/27/28/30/31 are int scalars, slot 14 is a string filler.
  const forms = Array.from({length: 32}, (_, i) =>
    i === 14 || i === 18 || i === 26 || i === 29 ? 20 : 10,
  );
  b.declSlots(forms);
  // Defaults before any store: int slots read 0, string slots read ''.
  b.readInto(0, [83, 2097152018], 20);
  b.readInto(1, [83, 2097152020]);
  b.readInto(2, [83, 2097152024]);
  b.readInto(3, [83, 2097152025]);
  b.readInto(4, [83, 2097152026], 20);
  b.readInto(5, [83, 2097152027]);
  b.readInto(6, [83, 2097152028]);
  b.readInto(7, [83, 2097152029], 20);
  b.readInto(8, [83, 2097152030]);
  b.readInto(9, [83, 2097152031]);
  b.readInto(10, [83, CALL | 19]);
  b.readInto(11, [83, CALL | 14], 20);
  // Distinct round-trips per target slot.
  b.assignStr([83, 2097152018], 0);
  b.assignInt([83, 2097152020], 2020);
  b.assignInt([83, 2097152024], 2401);
  b.assignInt([83, 2097152025], -2502);
  b.assignStr([83, 2097152026], 1);
  b.assignInt([83, 2097152027], 2707);
  b.assignInt([83, 2097152028], 2808);
  b.assignStr([83, 2097152029], 2);
  b.assignInt([83, 2097152030], 2147483647);
  b.assignInt([83, 2097152031], -2147483648);
  b.readInto(12, [83, 2097152018], 20);
  b.readInto(13, [83, 2097152020]);
  b.readInto(14, [83, 2097152024]);
  b.readInto(15, [83, 2097152025]);
  b.readInto(16, [83, 2097152026], 20);
  b.readInto(17, [83, 2097152027]);
  b.readInto(18, [83, 2097152028]);
  b.readInto(19, [83, 2097152029], 20);
  b.readInto(20, [83, 2097152030]);
  b.readInto(21, [83, 2097152031]);
  // Neighbour isolation + overwrite wins.
  b.assignInt([83, 2097152024], 999);
  b.readInto(22, [83, 2097152024]);
  b.readInto(23, [83, CALL | 19]);
  b.readInto(24, [83, CALL | 14], 20);
  b.readInto(25, [83, CALL | 23]);
  b.code.push(0x16);
  const scene = vmScene('test', b.code, ['eighteen', 'twentysix', 'twentynine']);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((s) => props.get(b.out(s))),
    ['', 0, 0, 0, '', 0, 0, '', 0, 0],
    'scalar defaults by declared form before any store',
  );
  assert.deepEqual(
    [12, 13, 14, 15, 16, 17, 18, 19, 20, 21].map((s) => props.get(b.out(s))),
    ['eighteen', 2020, 2401, -2502, 'twentysix', 2707, 2808, 'twentynine', 2147483647, -2147483648],
    'slots 18/20/24-31 round-trip independently',
  );
  assert.equal(props.get(b.out(22)), 999, 'overwrite wins');
  assert.equal(props.get(b.out(23)), 0, 'filler slot 19 untouched');
  assert.equal(props.get(b.out(24)), '', 'string filler slot 14 untouched');
  assert.equal(props.get(b.out(25)), 0, 'filler slot 23 untouched');
});

// --- Declared-local element properties (intlist + strlist forms) ------------

test('prop:83.2097152000.-1.* prop:83.2097152009.-1.* prop:83.2097152010.-1.* prop:83.2097152011.-1.* intlist element properties honor per-slot sizes', async () => {
  assert.equal((125 << 24) | 0, 2097152000);
  const b = makeBuilder();
  // Slots 0..11 in order: intlist sizes P0=3, P9=4, P10=2, P11=5.
  const forms = Array.from({length: 12}, (_, i) => ([0, 9, 10, 11].includes(i) ? 11 : 10));
  b.declSlots(forms, {0: 3, 9: 4, 10: 2, 11: 5});
  const set = (path, value) => b.assignInt(path, value);
  const get = (slot, path) => b.readInto(slot, [83, ...path]);
  // Defaults: unset in-bounds elements read 0.
  get(0, [2097152000, -1, 0]);
  get(1, [2097152009, -1, 3]);
  get(2, [2097152010, -1, 1]);
  get(3, [2097152011, -1, 4]);
  // In-bounds stores, including last valid index per slot.
  set([83, 2097152000, -1, 0], 100);
  set([83, 2097152000, -1, 2], 102);
  set([83, 2097152009, -1, 3], 909);
  set([83, 2097152010, -1, 1], 1010);
  set([83, 2097152011, -1, 4], 1111);
  set([83, 2097152011, -1, 0], -111);
  // Out-of-bounds at exactly size and negative index drop silently.
  set([83, 2097152000, -1, 3], 999);
  set([83, 2097152009, -1, 4], 999);
  set([83, 2097152010, -1, 2], 999);
  set([83, 2097152011, -1, 5], 999);
  set([83, 2097152011, -1, -1], 999);
  get(4, [2097152000, -1, 0]);
  get(5, [2097152000, -1, 2]);
  get(6, [2097152000, -1, 3]);
  get(7, [2097152009, -1, 3]);
  get(8, [2097152009, -1, 4]);
  get(9, [2097152010, -1, 1]);
  get(10, [2097152010, -1, 2]);
  get(11, [2097152011, -1, 4]);
  get(12, [2097152011, -1, 0]);
  get(13, [2097152011, -1, 5]);
  get(14, [2097152011, -1, -1]);
  // Overwrite + cross-slot isolation.
  set([83, 2097152000, -1, 0], 777);
  get(15, [2097152000, -1, 0]);
  get(16, [2097152009, -1, 0]);
  b.code.push(0x16);
  const scene = vmScene('test', b.code, []);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  assert.deepEqual(
    [0, 1, 2, 3].map((s) => props.get(b.out(s))),
    [0, 0, 0, 0],
    'unset intlist elements read 0',
  );
  assert.deepEqual(
    [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14].map((s) => props.get(b.out(s))),
    [100, 102, 0, 909, 0, 1010, 0, 1111, -111, 0, 0],
    'intlist elements round-trip in bounds, OOB/negative stay 0',
  );
  assert.equal(props.get(b.out(15)), 777, 'element overwrite wins');
  assert.equal(props.get(b.out(16)), 0, 'slot 9 element 0 untouched by slot 0 writes');
});

test('prop:83.2097152000.-1.* prop:83.2097152009.-1.* prop:83.2097152010.-1.* prop:83.2097152011.-1.* strlist element properties honor per-slot sizes', async () => {
  const b = makeBuilder();
  const forms = Array.from({length: 12}, (_, i) => ([0, 9, 10, 11].includes(i) ? 21 : 20));
  b.declSlots(forms, {0: 3, 9: 4, 10: 2, 11: 5});
  const setS = (path, idx) => b.assignStr(path, idx);
  const get = (slot, path) => b.readInto(slot, [83, ...path], 20);
  get(0, [2097152000, -1, 0]);
  get(1, [2097152009, -1, 3]);
  get(2, [2097152010, -1, 1]);
  get(3, [2097152011, -1, 4]);
  setS([83, 2097152000, -1, 0], 0);
  setS([83, 2097152000, -1, 2], 1);
  setS([83, 2097152009, -1, 3], 2);
  setS([83, 2097152010, -1, 1], 3);
  setS([83, 2097152011, -1, 4], 4);
  setS([83, 2097152000, -1, 3], 5);
  setS([83, 2097152009, -1, 4], 5);
  setS([83, 2097152010, -1, 2], 5);
  setS([83, 2097152011, -1, 5], 5);
  setS([83, 2097152011, -1, -1], 5);
  get(4, [2097152000, -1, 0]);
  get(5, [2097152000, -1, 2]);
  get(6, [2097152000, -1, 3]);
  get(7, [2097152009, -1, 3]);
  get(8, [2097152009, -1, 4]);
  get(9, [2097152010, -1, 1]);
  get(10, [2097152010, -1, 2]);
  get(11, [2097152011, -1, 4]);
  get(12, [2097152011, -1, 5]);
  get(13, [2097152011, -1, -1]);
  setS([83, 2097152000, -1, 0], 5);
  get(14, [2097152000, -1, 0]);
  b.code.push(0x16);
  const scene = vmScene('test', b.code, ['p0a', 'p0c', 'p9d', 'p10b', 'p11e', 'oob']);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  assert.deepEqual(
    [0, 1, 2, 3].map((s) => props.get(b.out(s))),
    ['', '', '', ''],
    'unset strlist elements read empty string',
  );
  assert.deepEqual(
    [4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map((s) => props.get(b.out(s))),
    ['p0a', 'p0c', '', 'p9d', '', 'p10b', '', 'p11e', '', ''],
    'strlist elements round-trip in bounds, OOB/negative stay empty',
  );
  assert.equal(props.get(b.out(14)), 'oob', 'strlist element overwrite wins');
});

// --- String scalar commands on declared locals (form 20) ---------------------

test('cmd:83.2097152000.1 cmd:83.2097152000.2 cmd:83.2097152000.3 cmd:83.2097152000.4 cmd:83.2097152000.5 cmd:83.2097152000.6 cmd:83.2097152000.10 cmd:83.2097152001.1 cmd:83.2097152001.2 cmd:83.2097152001.5 cmd:83.2097152001.6 cmd:83.2097152001.11 cmd:83.2097152001.12 slot 0/1 string ops via 0x55e150', async () => {
  const b = makeBuilder();
  b.declSlots([20, 20]);
  const execS = (slot, member, path, argBytes, forms) =>
    b.execInto(slot, path, argBytes, forms, 20);
  const execN = (slot, member, path, argBytes, forms) =>
    b.execInto(slot, path, argBytes, forms, 10);
  // Slot 0 = 'Hello World'
  b.assignStr([83, 2097152000], 0);
  execS(0, 1, [83, 2097152000, 1], [], []);
  execS(1, 2, [83, 2097152000, 2], vmPushInt(5), [10]);
  execS(2, 2, [83, 2097152000, 2], vmPushInt(999), [10]);
  execS(3, 2, [83, 2097152000, 2], vmPushInt(-3), [10]);
  execS(4, 3, [83, 2097152000, 3], [...vmPushInt(6), ...vmPushInt(5)], [10, 10]);
  execS(5, 3, [83, 2097152000, 3], vmPushInt(6), [10]);
  execS(6, 3, [83, 2097152000, 3], [...vmPushInt(-3), ...vmPushInt(5)], [10, 10]);
  execS(7, 4, [83, 2097152000, 4], vmPushInt(5), [10]);
  execS(8, 4, [83, 2097152000, 4], vmPushInt(999), [10]);
  execS(9, 4, [83, 2097152000, 4], vmPushInt(-2), [10]);
  execN(10, 5, [83, 2097152000, 5], [], []);
  execN(11, 6, [83, 2097152000, 6], [], []);
  execN(12, 10, [83, 2097152000, 10], vmPushStr(1), [20]);
  execN(13, 10, [83, 2097152000, 10], vmPushStr(2), [20]);
  execN(14, 10, [83, 2097152000, 10], vmPushStr(3), [20]);
  execN(15, 10, [83, 2097152000, 10], vmPushStr(4), [20]);
  // Slot 1: lower keeps non-ASCII, then numeric receivers for rfind/toInt.
  b.assignStr([83, 2097152001], 5);
  execS(16, 1, [83, 2097152001, 1], [], []);
  execS(17, 2, [83, 2097152001, 2], vmPushInt(3), [10]);
  b.assignStr([83, 2097152001], 6);
  execN(18, 5, [83, 2097152001, 5], [], []);
  execN(19, 6, [83, 2097152001, 6], [], []);
  execN(20, 11, [83, 2097152001, 11], vmPushStr(7), [20]);
  execN(21, 11, [83, 2097152001, 11], vmPushStr(2), [20]);
  execN(22, 11, [83, 2097152001, 11], vmPushStr(8), [20]);
  b.assignStr([83, 2097152001], 9);
  execN(23, 12, [83, 2097152001, 12], [], []);
  b.assignStr([83, 2097152001], 10);
  execN(24, 12, [83, 2097152001, 12], [], []);
  b.assignStr([83, 2097152001], 11);
  execN(25, 12, [83, 2097152001, 12], [], []);
  b.assignStr([83, 2097152001], 12);
  execN(26, 12, [83, 2097152001, 12], [], []);
  b.assignStr([83, 2097152001], 13);
  execN(27, 12, [83, 2097152001, 12], [], []);
  b.assignStr([83, 2097152001], 14);
  execN(28, 12, [83, 2097152001, 12], [], []);
  // Slot isolation: slot 0 still holds its string after slot 1 churn.
  b.readInto(29, [83, 2097152000], 20);
  b.code.push(0x16);
  const scene = vmScene('test', b.code, [
    'Hello World',
    'WORLD',
    '',
    'x',
    'wo',
    'AbCÄDEF',
    '0123456789ABCDEF0123',
    '0',
    'B',
    '-37abc',
    '+42x',
    ' 42',
    '2147483648',
    '4294967297',
    'x9',
  ]);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  const got = (s) => props.get(b.out(s));
  assert.equal(got(0), 'hello world', 'member 1 lower folds ASCII only');
  assert.equal(got(1), 'Hello', 'member 2 left(5)');
  assert.equal(got(2), 'Hello World', 'member 2 left clamps to length');
  assert.equal(got(3), '', 'member 2 left negative clamps to 0');
  assert.equal(got(4), 'World', 'member 3 mid(6,5)');
  assert.equal(got(5), 'World', 'member 3 mid single-arg slices to end');
  assert.equal(got(6), 'He', 'member 3 mid end uses raw signed start (-3+5=2)');
  assert.equal(got(7), 'World', 'member 4 right(5)');
  assert.equal(got(8), 'Hello World', 'member 4 right clamps start to 0');
  assert.equal(got(9), '', 'member 4 right negative count reads empty');
  assert.equal(got(10), 11, 'member 5 len display width of ASCII');
  assert.equal(got(11), 11, 'member 6 cnt code units');
  assert.equal(got(12), 6, 'member 10 find folds case on both sides');
  assert.equal(got(13), 0, "member 10 find('') is 0");
  assert.equal(got(14), -1, 'member 10 find missing is -1');
  assert.equal(got(15), 6, 'member 10 find wo at 6 (start of World)');
  assert.equal(got(16), 'abcÄdef', 'member 1 lower leaves non-ASCII unchanged');
  assert.equal(got(17), 'AbC', 'member 2 left(3) on slot 1');
  assert.equal(got(18), 20, 'member 5 len of 20 ASCII chars');
  assert.equal(got(19), 20, 'member 6 cnt of 20 chars');
  assert.equal(got(20), 16, 'member 11 rfind returns last index');
  assert.equal(got(21), 20, "member 11 rfind('') returns the receiver length (0x55e792 cmovb)");
  assert.equal(got(22), 11, 'member 11 rfind folds case (b at 11)');
  assert.equal(got(23), -37, 'member 12 toInt parses optional minus, stops at letter');
  assert.equal(got(24), 42, 'member 12 toInt parses optional plus');
  assert.equal(got(25), 0, 'member 12 toInt does not skip leading space');
  assert.equal(got(26), -2147483648, 'member 12 toInt wraps int32');
  assert.equal(got(27), 1, 'member 12 toInt wraps past 2^32');
  assert.equal(got(28), 0, 'member 12 toInt non-digit start is 0');
  assert.equal(got(29), 'Hello World', 'slot 0 untouched by slot 1 operations');
});

test('cmd:83.2097152002.1 cmd:83.2097152002.2 cmd:83.2097152002.3 cmd:83.2097152002.5 cmd:83.2097152002.6 cmd:83.2097152002.7 cmd:83.2097152002.9 cmd:83.2097152002.10 cmd:83.2097152002.12 cmd:83.2097152003.1 cmd:83.2097152003.2 cmd:83.2097152003.3 cmd:83.2097152003.4 cmd:83.2097152003.5 cmd:83.2097152003.9 cmd:83.2097152003.10 cmd:83.2097152004.1 cmd:83.2097152004.2 cmd:83.2097152004.9 cmd:83.2097152005.1 cmd:83.2097152005.2 cmd:83.2097152005.9 cmd:83.2097152006.2 cmd:83.2097152007.2 cmd:83.2097152007.4 cmd:83.2097152008.2 cmd:83.2097152008.9 slots 2-8 string ops incl display columns', async () => {
  const b = makeBuilder();
  b.declSlots([10, 10, 20, 20, 20, 20, 20, 20, 20]);
  const execS = (slot, path, argBytes, forms) => b.execInto(slot, path, argBytes, forms, 20);
  const execN = (slot, path, argBytes, forms) => b.execInto(slot, path, argBytes, forms, 10);
  // Slot 2 = 'あいうえおabc' (5 fullwidth + 3 ASCII; 8 code units, width 13)
  b.assignStr([83, 2097152002], 0);
  execN(0, [83, 2097152002, 6], [], []);
  execN(1, [83, 2097152002, 5], [], []);
  execS(2, [83, 2097152002, 2], vmPushInt(2), [10]);
  execS(3, [83, 2097152002, 3], [...vmPushInt(2), ...vmPushInt(3)], [10, 10]);
  execS(4, [83, 2097152002, 7], vmPushInt(5), [10]);
  execS(5, [83, 2097152002, 7], vmPushInt(4), [10]);
  execS(6, [83, 2097152002, 7], vmPushInt(3), [10]);
  execS(7, [83, 2097152002, 7], vmPushInt(0), [10]);
  execS(8, [83, 2097152002, 7], vmPushInt(-1), [10]);
  execS(9, [83, 2097152002, 9], vmPushInt(5), [10]);
  execS(10, [83, 2097152002, 9], vmPushInt(6), [10]);
  execS(11, [83, 2097152002, 9], vmPushInt(999), [10]);
  execN(12, [83, 2097152002, 10], vmPushStr(1), [20]);
  execN(13, [83, 2097152002, 10], vmPushStr(2), [20]);
  execN(14, [83, 2097152002, 12], [], []);
  b.assignStr([83, 2097152002], 3);
  execS(15, [83, 2097152002, 1], [], []);
  execS(16, [83, 2097152002, 2], vmPushInt(4), [10]);
  // Astral pair counts as two width-2 code units (per-word native loop).
  b.assignStr([83, 2097152002], 4);
  execN(17, [83, 2097152002, 5], [], []);
  execN(18, [83, 2097152002, 6], [], []);
  // Slot 3 = 'Hello World'
  b.assignStr([83, 2097152003], 5);
  execS(19, [83, 2097152003, 1], [], []);
  execS(20, [83, 2097152003, 2], vmPushInt(5), [10]);
  execS(21, [83, 2097152003, 3], [...vmPushInt(6), ...vmPushInt(5)], [10, 10]);
  execS(22, [83, 2097152003, 4], vmPushInt(5), [10]);
  execN(23, [83, 2097152003, 5], [], []);
  execS(24, [83, 2097152003, 9], vmPushInt(5), [10]);
  execN(25, [83, 2097152003, 10], vmPushStr(6), [20]);
  // Slot 4 = 'AbCdEf'
  b.assignStr([83, 2097152004], 7);
  execS(26, [83, 2097152004, 1], [], []);
  execS(27, [83, 2097152004, 2], vmPushInt(3), [10]);
  execS(28, [83, 2097152004, 9], vmPushInt(2), [10]);
  // Slot 5 = 'XYZabc'
  b.assignStr([83, 2097152005], 8);
  execS(29, [83, 2097152005, 1], [], []);
  execS(30, [83, 2097152005, 2], vmPushInt(-1), [10]);
  execS(31, [83, 2097152005, 9], vmPushInt(10), [10]);
  // Slot 6 = 'abcdef'
  b.assignStr([83, 2097152006], 9);
  execS(32, [83, 2097152006, 2], vmPushInt(2), [10]);
  execS(33, [83, 2097152006, 2], vmPushInt(0), [10]);
  // Slot 7 = 'aBcDeFgH'
  b.assignStr([83, 2097152007], 10);
  execS(34, [83, 2097152007, 2], vmPushInt(4), [10]);
  execS(35, [83, 2097152007, 4], vmPushInt(3), [10]);
  execS(36, [83, 2097152007, 4], vmPushInt(0), [10]);
  // Slot 8 = '0123456789'
  b.assignStr([83, 2097152008], 11);
  execS(37, [83, 2097152008, 2], vmPushInt(4), [10]);
  execS(38, [83, 2097152008, 9], vmPushInt(3), [10]);
  b.code.push(0x16);
  const scene = vmScene('test', b.code, [
    'あいうえおabc',
    'abc',
    'x',
    'ABCあ',
    'a😀b',
    'Hello World',
    'o',
    'AbCdEf',
    'XYZabc',
    'abcdef',
    'aBcDeFgH',
    '0123456789',
  ]);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  const got = (s) => props.get(b.out(s));
  assert.equal(got(0), 8, 'slot2 cnt counts UTF-16 code units');
  assert.equal(got(1), 13, 'slot2 len counts fullwidth as 2 columns');
  assert.equal(got(2), 'あい', 'slot2 left(2) counts code units, not columns');
  assert.equal(got(3), 'うえお', 'slot2 mid(2,3)');
  assert.equal(got(4), 'あい', 'slot2 left-by-column(5): next fullwidth char would exceed');
  assert.equal(got(5), 'あい', 'slot2 left-by-column(4)');
  assert.equal(got(6), 'あ', 'slot2 left-by-column(3) excludes the second fullwidth char');
  assert.equal(got(7), '', 'slot2 left-by-column(0)');
  assert.equal(got(8), '', 'slot2 left-by-column(-1)');
  assert.equal(
    got(9),
    'おabc',
    'slot2 right-by-column(5): c,b,a,お = 5 columns, original order kept',
  );
  assert.equal(got(10), 'おabc', 'slot2 right-by-column(6) still stops before え (would be 7)');
  assert.equal(got(11), 'あいうえおabc', 'slot2 right-by-column clamps to the whole string');
  assert.equal(got(12), 5, 'slot2 find(abc)');
  assert.equal(got(13), -1, 'slot2 find(x) missing');
  assert.equal(got(14), 0, 'slot2 toInt on non-digit start');
  assert.equal(got(15), 'abcあ', 'slot2 lower folds ASCII only');
  assert.equal(got(16), 'ABCあ', 'slot2 left(4) after reassignment');
  assert.equal(got(17), 6, 'astral pair contributes two width-2 code units to len');
  assert.equal(got(18), 4, 'astral pair is two code units for cnt');
  assert.equal(got(19), 'hello world', 'slot3 lower');
  assert.equal(got(20), 'Hello', 'slot3 left');
  assert.equal(got(21), 'World', 'slot3 mid');
  assert.equal(got(22), 'World', 'slot3 right');
  assert.equal(got(23), 11, 'slot3 len');
  assert.equal(got(24), 'World', 'slot3 right-by-column(5) ASCII');
  assert.equal(got(25), 4, 'slot3 find(o) first index');
  assert.equal(got(26), 'abcdef', 'slot4 lower');
  assert.equal(got(27), 'AbC', 'slot4 left(3)');
  assert.equal(got(28), 'Ef', 'slot4 right-by-column(2)');
  assert.equal(got(29), 'xyzabc', 'slot5 lower');
  assert.equal(got(30), '', 'slot5 left(-1) clamps to empty');
  assert.equal(got(31), 'XYZabc', 'slot5 right-by-column over limit returns whole');
  assert.equal(got(32), 'ab', 'slot6 left(2)');
  assert.equal(got(33), '', 'slot6 left(0)');
  assert.equal(got(34), 'aBcD', 'slot7 left(4)');
  assert.equal(got(35), 'FgH', 'slot7 right(3)');
  assert.equal(got(36), '', 'slot7 right(0) is empty');
  assert.equal(got(37), '0123', 'slot8 left(4)');
  assert.equal(got(38), '789', 'slot8 right-by-column(3)');
});

// --- cur_call.K element string commands + L/K size commands -------------------

test('cmd:83.1.-1.*.12 cmd:83.1.-1.*.10 cmd:83.1.-1.*.7 cur_call.K element toInt/find/left-by-column with resize bounds', async () => {
  const b = makeBuilder();
  const execS = (slot, path, argBytes, forms) => b.execInto(slot, path, argBytes, forms, 20);
  const execN = (slot, path, argBytes, forms) => b.execInto(slot, path, argBytes, forms, 10);
  // K get_size defaults to CALL_FLAG.CNT (50).
  execN(0, [83, 1, 4], [], []);
  b.assignStr([83, 1, -1, 0], 0);
  b.assignStr([83, 1, -1, 1], 1);
  b.assignStr([83, 1, -1, 2], 2);
  b.assignStr([83, 1, -1, 6], 3);
  execN(1, [83, 1, -1, 0, 12], [], []);
  execN(2, [83, 1, -1, 6, 12], [], []);
  execN(3, [83, 1, -1, 1, 10], vmPushStr(4), [20]);
  execN(4, [83, 1, -1, 1, 10], vmPushStr(5), [20]);
  execN(5, [83, 1, -1, 1, 10], vmPushStr(6), [20]);
  execS(6, [83, 1, -1, 2, 7], vmPushInt(5), [10]);
  execS(7, [83, 1, -1, 2, 7], vmPushInt(4), [10]);
  // Out-of-bounds K element (999 >= 50) reads '' -> toInt 0, find('') 0.
  execN(8, [83, 1, -1, 999, 12], [], []);
  execN(9, [83, 1, -1, 999, 10], vmPushStr(6), [20]);
  // Resize K to 6: element 6 dropped, element 0 retained, size reports 6.
  b.execVoid([83, 1, 2], vmPushInt(6), [10]);
  execN(10, [83, 1, 4], [], []);
  b.readInto(11, [83, 1, -1, 0], 20);
  b.readInto(12, [83, 1, -1, 6], 20);
  execN(13, [83, 1, -1, 2, 12], [], []);
  // In-bounds K[5] stores after resize; clear restores default size 50.
  b.assignStr([83, 1, -1, 5], 7);
  b.readInto(14, [83, 1, -1, 5], 20);
  b.execVoid([83, 1, 3], [], []);
  execN(15, [83, 1, 4], [], []);
  b.readInto(16, [83, 1, -1, 0], 20);
  b.assignStr([83, 1, -1, 6], 3);
  b.readInto(17, [83, 1, -1, 6], 20);
  // L bounds mirror K: default 50, resize to 3 drops element 5.
  execN(18, [83, 0, 9], [], []);
  b.assignInt([83, 0, -1, 5], 505);
  b.execVoid([83, 0, 2], vmPushInt(3), [10]);
  execN(19, [83, 0, 9], [], []);
  b.readInto(20, [83, 0, -1, 5]);
  b.execVoid([83, 0, 10], [], []);
  execN(21, [83, 0, 9], [], []);
  b.code.push(0x16);
  const scene = vmScene('test', b.code, [
    '-37abc',
    'Hello World',
    'あいabc',
    '42x',
    'WORLD',
    'x',
    '',
    'five',
  ]);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  const got = (s) => props.get(b.out(s));
  assert.equal(got(0), 50, 'K get_size defaults to CALL_FLAG.CNT');
  assert.equal(got(1), -37, 'K[0] toInt');
  assert.equal(got(2), 42, 'K[6] toInt before resize');
  assert.equal(got(3), 6, 'K[1] find folds case');
  assert.equal(got(4), -1, 'K[1] find missing');
  assert.equal(got(5), 0, "K[1] find('') is 0");
  assert.equal(got(6), 'あいa', 'K[2] left-by-column(5)');
  assert.equal(got(7), 'あい', 'K[2] left-by-column(4)');
  assert.equal(got(8), 0, 'OOB K element toInt reads empty receiver');
  assert.equal(got(9), 0, "OOB K element find('') on empty receiver is 0");
  assert.equal(got(10), 6, 'K get_size after resize to 6');
  assert.equal(got(11), '-37abc', 'K[0] retained after resize');
  assert.equal(got(12), '', 'K[6] dropped by resize to 6');
  assert.equal(got(13), 0, 'K[2] toInt still runs in bounds (non-digit)');
  assert.equal(got(14), 'five', 'K[5] stores after resize to 6');
  assert.equal(got(15), 50, 'K clear restores default size');
  assert.equal(got(16), '', 'K clear drops elements');
  assert.equal(got(17), '42x', 'K[6] stores again after clear');
  assert.equal(got(18), 50, 'L get_size defaults to CALL_FLAG.CNT');
  assert.equal(got(19), 3, 'L get_size after resize to 3');
  assert.equal(got(20), 0, 'L[5] dropped by resize');
  assert.equal(got(21), 50, 'L clear restores default size');
});

// --- Declared intlist commands (form 11) --------------------------------------

test('cmd:83.2097152000.1 cmd:83.2097152000.2 cmd:83.2097152000.10 cmd:83.2097152001.1 cmd:83.2097152001.2 cmd:83.2097152002.1 cmd:83.2097152002.2 cmd:83.2097152002.9 cmd:83.2097152002.10 cmd:83.2097152003.1 cmd:83.2097152003.9 cmd:83.2097152003.10 cmd:83.2097152004.1 cmd:83.2097152004.9 cmd:83.2097152005.1 cmd:83.2097152005.9 cmd:83.2097152007.2 cmd:83.2097152008.9 declared intlist set/resize/get_size/clear', async () => {
  const b = makeBuilder();
  // Slots 0..11; intlists: P0=3,P1=2,P2=4,P3=2,P4=2,P5=3,P7=3,P8=4.
  const forms = Array.from({length: 12}, (_, i) =>
    [0, 1, 2, 3, 4, 5, 7, 8].includes(i) ? 11 : 10,
  );
  b.declSlots(forms, {0: 3, 1: 2, 2: 4, 3: 2, 4: 2, 5: 3, 7: 3, 8: 4});
  const setList = (path, values) =>
    b.execVoid(
      path,
      values.flatMap(vmPushInt),
      values.map(() => 10),
    );
  const resize = (path, size) => b.execVoid(path, vmPushInt(size), [10]);
  const getSize = (slot, path) => b.execInto(slot, path, [], [], 10);
  const clear = (path) => b.execVoid(path, [], []);
  const readElem = (slot, path) => b.readInto(slot, [83, ...path]);
  // Member 1 set-list writes consecutive entries from the start index;
  // entries past the declared size are dropped by the element leaf.
  b.assignInt([83, 2097152000, -1, 0], 10);
  setList([83, 2097152000, 1], [1, 21, 22, 23, 24]);
  readElem(0, [2097152000, -1, 0]);
  readElem(1, [2097152000, -1, 1]);
  readElem(2, [2097152000, -1, 2]);
  readElem(3, [2097152000, -1, 3]);
  // Negative start skips wrapped-negative targets, next lands at 0.
  setList([83, 2097152002, 1], [-1, 999, 202]);
  readElem(4, [2097152002, -1, 0]);
  setList([83, 2097152001, 1], [0, 77, 78]);
  readElem(5, [2097152001, -1, 0]);
  readElem(6, [2097152001, -1, 1]);
  setList([83, 2097152003, 1], [0, 31]);
  readElem(7, [2097152003, -1, 0]);
  setList([83, 2097152004, 1], [0, 44]);
  readElem(8, [2097152004, -1, 0]);
  setList([83, 2097152005, 1], [2, 55, 56]);
  readElem(9, [2097152005, -1, 2]);
  readElem(10, [2097152005, -1, 3]);
  // Member 9 get_size reports the current size.
  getSize(11, [83, 2097152002, 9]);
  getSize(12, [83, 2097152003, 9]);
  getSize(13, [83, 2097152004, 9]);
  getSize(14, [83, 2097152005, 9]);
  getSize(15, [83, 2097152008, 9]);
  // Member 2 resize grows (new elements default 0) and shrinks (drops).
  resize([83, 2097152000, 2], 5);
  getSize(16, [83, 2097152000, 9]);
  b.assignInt([83, 2097152000, -1, 4], 44);
  readElem(17, [2097152000, -1, 4]);
  readElem(18, [2097152000, -1, 3]);
  resize([83, 2097152000, 2], 2);
  readElem(19, [2097152000, -1, 2]);
  readElem(20, [2097152000, -1, 4]);
  resize([83, 2097152007, 2], 1);
  getSize(21, [83, 2097152007, 9]);
  resize([83, 2097152001, 2], 0);
  getSize(22, [83, 2097152001, 9]);
  readElem(23, [2097152001, -1, 0]);
  // Member 10 clear zeroes elements and restores the initial size
  // (clear leaf 0x560c70 initial size at +0xb0).
  clear([83, 2097152000, 10]);
  getSize(24, [83, 2097152000, 9]);
  readElem(25, [2097152000, -1, 0]);
  b.assignInt([83, 2097152000, -1, 2], 33);
  readElem(26, [2097152000, -1, 2]);
  clear([83, 2097152002, 10]);
  readElem(27, [2097152002, -1, 0]);
  getSize(28, [83, 2097152002, 9]);
  b.assignInt([83, 2097152003, -1, 1], 32);
  resize([83, 2097152003, 2], 5);
  clear([83, 2097152003, 10]);
  getSize(29, [83, 2097152003, 9]);
  readElem(30, [2097152003, -1, 1]);
  b.code.push(0x16);
  const scene = vmScene('test', b.code, []);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  const got = (s) => props.get(b.out(s));
  assert.equal(got(0), 10, 'set-list leaves element 0 outside its range alone');
  assert.equal(got(1), 21, 'set-list start index writes first value');
  assert.equal(got(2), 22, 'set-list writes consecutively');
  assert.equal(got(3), 0, 'set-list past declared size drops (23 at idx3, 24 at idx4)');
  assert.equal(got(4), 202, 'negative set-list start skips idx -1, lands at 0');
  assert.equal(got(5), 77, 'P1 set-list element 0');
  assert.equal(got(6), 78, 'P1 set-list element 1');
  assert.equal(got(7), 31, 'P3 set-list element 0');
  assert.equal(got(8), 44, 'P4 set-list element 0');
  assert.equal(got(9), 55, 'P5 set-list at start 2');
  assert.equal(got(10), 0, 'P5 set-list second value past size 3 dropped');
  assert.equal(got(11), 4, 'P2 get_size initial');
  assert.equal(got(12), 2, 'P3 get_size initial');
  assert.equal(got(13), 2, 'P4 get_size initial');
  assert.equal(got(14), 3, 'P5 get_size initial');
  assert.equal(got(15), 4, 'P8 get_size initial');
  assert.equal(got(16), 5, 'P0 get_size after grow');
  assert.equal(got(17), 44, 'grown P0 element 4 stores');
  assert.equal(got(18), 0, 'grown P0 element 3 defaults 0');
  assert.equal(got(19), 0, 'shrunk P0 element 2 dropped');
  assert.equal(got(20), 0, 'shrunk P0 element 4 dropped');
  assert.equal(got(21), 1, 'P7 resize to 1');
  assert.equal(got(22), 0, 'P1 resize to 0 (max(0,size))');
  assert.equal(got(23), 0, 'P1 element 0 OOB after resize to 0');
  assert.equal(got(24), 3, 'P0 clear restores initial size 3');
  assert.equal(got(25), 0, 'P0 clear zeroes elements');
  assert.equal(got(26), 33, 'P0 element 2 stores again after clear');
  assert.equal(got(27), 0, 'P2 clear zeroes element 0');
  assert.equal(got(28), 4, 'P2 clear restores initial size 4');
  assert.equal(got(29), 2, 'P3 clear restores initial size 2 after grow');
  assert.equal(got(30), 0, 'P3 clear zeroes element 1');
});

// --- Declared strlist commands (form 21) --------------------------------------

test('cmd:83.2097152005.-1.*.2 cmd:83.2097152008.-1.*.10 cmd:83.2097152008.-1.*.3 cmd:83.2097152000.4 cmd:83.2097152003.4 cmd:83.2097152007.4 cmd:83.2097152002.3 cmd:83.2097152003.3 cmd:83.2097152001.2 cmd:83.2097152002.2 cmd:83.2097152000.1 cmd:83.2097152001.1 cmd:83.2097152002.1 cmd:83.2097152003.1 cmd:83.2097152004.1 cmd:83.2097152005.1 declared strlist element ops/get_size/clear/resize + invalid member 1', async () => {
  const b = makeBuilder();
  // Slots 0..11 strlists with sizes P0=3,P1=2,P2=4,P3=3,P4=2,P5=4,P7=3,P8=4.
  const forms = Array.from({length: 12}, () => 21);
  b.declSlots(forms, {0: 3, 1: 2, 2: 4, 3: 3, 4: 2, 5: 4, 7: 3, 8: 4});
  const getSize = (slot, path) => b.execInto(slot, path, [], [], 10);
  const resize = (path, size) => b.execVoid(path, vmPushInt(size), [10]);
  const clear = (path) => b.execVoid(path, [], []);
  // Strlist element string ops run through 0x55e150 on the element.
  b.assignStr([83, 2097152005, -1, 1], 0);
  b.execInto(0, [83, 2097152005, -1, 1, 2], vmPushInt(5), [10], 20);
  b.assignStr([83, 2097152005, -1, 2], 1);
  b.execInto(1, [83, 2097152005, -1, 2, 2], vmPushInt(999), [10], 20);
  b.execInto(2, [83, 2097152008, -1, 0, 10], vmPushStr(2), [20], 10);
  b.assignStr([83, 2097152008, -1, 0], 0);
  b.execInto(3, [83, 2097152008, -1, 0, 10], vmPushStr(2), [20], 10);
  b.execInto(4, [83, 2097152008, -1, 0, 10], vmPushStr(3), [20], 10);
  b.execInto(5, [83, 2097152008, -1, 0, 3], [...vmPushInt(6), ...vmPushInt(5)], [10, 10], 20);
  b.execInto(6, [83, 2097152008, -1, 0, 3], [...vmPushInt(-2), ...vmPushInt(4)], [10, 10], 20);
  // Member 4 get_size (strlist cmp chain 3/2/4 at 0x55e09d..0x55e0bb).
  getSize(7, [83, 2097152000, 4]);
  getSize(8, [83, 2097152003, 4]);
  getSize(9, [83, 2097152007, 4]);
  // Member 1 does not exist for strlists: handled no-op returning 0,
  // nothing stored, host command never consulted.
  b.assignStr([83, 2097152004, -1, 0], 4);
  for (const [slotCode, outSlot] of [
    [2097152000, 10],
    [2097152004, 11],
  ]) {
    b.execInto(outSlot, [83, slotCode, 1], [...vmPushInt(0), ...vmPushStr(5)], [10, 20], 10);
  }
  b.readInto(12, [83, 2097152004, -1, 0], 20);
  b.readInto(13, [83, 2097152000, -1, 0], 20);
  // Member 2 resize: grow exposes new elements, shrink drops them.
  resize([83, 2097152001, 2], 5);
  getSize(14, [83, 2097152001, 4]);
  b.assignStr([83, 2097152001, -1, 4], 6);
  b.readInto(15, [83, 2097152001, -1, 4], 20);
  resize([83, 2097152001, 2], 1);
  b.readInto(16, [83, 2097152001, -1, 4], 20);
  // Member 3 clear restores the initial size (leaf 0x560f70, +0xb0).
  b.assignStr([83, 2097152002, -1, 0], 4);
  resize([83, 2097152002, 2], 1);
  b.assignStr([83, 2097152002, -1, 3], 5);
  b.readInto(17, [83, 2097152002, -1, 3], 20);
  clear([83, 2097152002, 3]);
  b.readInto(18, [83, 2097152002, -1, 0], 20);
  b.readInto(19, [83, 2097152002, -1, 3], 20);
  b.assignStr([83, 2097152002, -1, 3], 6);
  b.readInto(20, [83, 2097152002, -1, 3], 20);
  getSize(21, [83, 2097152002, 4]);
  b.assignStr([83, 2097152003, -1, 1], 4);
  clear([83, 2097152003, 3]);
  b.readInto(22, [83, 2097152003, -1, 1], 20);
  // Strlist member 1 on remaining slots also returns 0 without storing.
  for (const [slotCode, outSlot] of [
    [2097152001, 23],
    [2097152002, 24],
    [2097152003, 25],
    [2097152005, 26],
  ]) {
    b.execInto(outSlot, [83, slotCode, 1], [...vmPushInt(0), ...vmPushStr(5)], [10, 20], 10);
  }
  b.code.push(0x16);
  const scene = vmScene('test', b.code, [
    'Hello World',
    'abcdef',
    'WORLD',
    'x',
    'keep',
    'nope',
    'last',
  ]);
  const {vm, props, commandPaths} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  const got = (s) => props.get(b.out(s));
  assert.equal(got(0), 'Hello', 'P5 element 1 left(5)');
  assert.equal(got(1), 'abcdef', 'P5 element 2 left clamps');
  assert.equal(got(2), -1, 'P8 element 0 find before assignment reads empty receiver');
  assert.equal(got(3), 6, 'P8 element 0 find(WORLD) folds case');
  assert.equal(got(4), -1, 'P8 element 0 find(x) missing');
  assert.equal(got(5), 'World', 'P8 element 0 mid(6,5)');
  assert.equal(got(6), 'He', 'P8 element 0 mid(-2,4) raw-start end 2');
  assert.equal(got(7), 3, 'P0 strlist get_size');
  assert.equal(got(8), 3, 'P3 strlist get_size');
  assert.equal(got(9), 3, 'P7 strlist get_size');
  assert.equal(got(10), 0, 'P0 strlist member 1 invalid returns 0');
  assert.equal(got(11), 0, 'P4 strlist member 1 invalid returns 0');
  assert.equal(got(12), 'keep', 'P4 element unchanged by invalid member 1');
  assert.equal(got(13), '', 'P0 element unchanged by invalid member 1');
  assert.equal(got(14), 5, 'P1 get_size after resize to 5');
  assert.equal(got(15), 'last', 'P1 element 4 stores after grow');
  assert.equal(got(16), '', 'P1 element 4 dropped after shrink to 1');
  assert.equal(got(17), '', 'P2 element 3 dropped at size 1 before clear');
  assert.equal(got(18), '', 'P2 clear zeroes element 0');
  assert.equal(got(19), '', 'P2 clear zeroes element 3');
  assert.equal(got(20), 'last', 'P2 element 3 stores again after clear restores size 4');
  assert.equal(got(21), 4, 'P2 get_size restored to initial 4 by clear');
  assert.equal(got(22), '', 'P3 clear zeroes element 1');
  for (const s of [23, 24, 25, 26])
    assert.equal(got(s), 0, `strlist member 1 slot out ${s} returns 0`);
  assert.deepEqual(
    commandPaths.filter((p) => p.startsWith('83.')),
    [],
    'strlist member 1 and element ops never fall through to the host command service',
  );
});

// --- Frame isolation across gosub ---------------------------------------------

test('cmd:83.2097152000.1 cmd:83.2097152001.2 frame isolation: gosub locals/L/K do not leak into the caller', async () => {
  const b = makeBuilder();
  // Caller frame: slot0 int, slot1 string.
  b.declSlots([10, 20]);
  b.assignInt([83, 2097152000], 111);
  b.assignStr([83, 2097152001], 0);
  b.assignInt([83, 0, -1, 0], 1);
  b.assignStr([83, 1, -1, 0], 1);
  // Gosub to label 1 with args (222, 'subarg'): op 19, operands pushed
  // first, forms encoded reversed by vmEncodeArgList.
  const callerPrefix = [...b.code];
  void callerPrefix;
  b.code.push(...vmPushInt(222), ...vmPushStr(2));
  b.code.push(0x13, ...vmI32(1), ...vmEncodeArgList([10, 20]));
  b.code.push(0x03, ...vmI32(10)); // discard gosub result
  // Caller reads after return.
  b.readInto(0, [83, 2097152000]);
  b.readInto(1, [83, 2097152001], 20);
  b.readInto(2, [83, 0, -1, 0]);
  b.readInto(3, [83, 1, -1, 0], 20);
  b.execInto(4, [83, 0, 9], [], [], 10);
  b.code.push(0x16);
  const subOffset = b.code.length;
  const s = makeBuilder();
  s.declSlots([10, 20]);
  // Native gosub leaf 0x67fd50 binds scalar args into the callee L/K
  // lists only (type 10 cmp at 0x67fe2b, inc ebx at 0x67fe52; type 20
  // cmp at 0x67fe61, inc edi at 0x67fe87); ARG_BIND (op 9, leaf
  // 0x680470 via jump table 0x67f624) pops the int/string stacks, which
  // the argstruct builder 0x683190 already consumed for gosub calls, so
  // declared locals start at their defaults here.
  s.readInto(10, [83, 2097152000]);
  s.readInto(11, [83, 2097152001], 20);
  s.readInto(12, [83, 0, -1, 0]);
  s.readInto(13, [83, 1, -1, 0], 20);
  s.assignInt([83, 2097152000], 999);
  s.assignStr([83, 2097152001], 3);
  s.assignInt([83, 0, -1, 0], 333);
  s.assignStr([83, 1, -1, 0], 4);
  s.execVoid([83, 0, 2], vmPushInt(1), [10]);
  s.readInto(14, [83, 2097152000]);
  s.readInto(15, [83, 0, -1, 0]);
  s.code.push(0x16);
  const code = [...b.code, ...s.code];
  const scene = vmScene(
    'test',
    code,
    ['caller', 'callerK', 'subarg', 'subLocal', 'subK'],
    [0],
    [0, subOffset],
  );
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  const got = (slot) => props.get(b.out(slot));
  assert.equal(got(10), 0, 'sub declared slot 0 starts at the int default');
  assert.equal(got(11), '', 'sub declared slot 1 starts at the string default');
  assert.equal(got(12), 222, 'sub L[0] holds the int gosub param');
  assert.equal(got(13), 'subarg', 'sub K[0] holds the string gosub param');
  assert.equal(got(14), 999, 'sub overwrote its own slot 0');
  assert.equal(got(15), 333, 'sub overwrote its own L[0]');
  assert.equal(got(0), 111, 'caller slot 0 survives the gosub');
  assert.equal(got(1), 'caller', 'caller slot 1 survives the gosub');
  assert.equal(got(2), 1, 'caller L[0] survives the gosub');
  assert.equal(got(3), 'callerK', 'caller K[0] survives the gosub');
  assert.equal(got(4), 50, 'caller L size untouched by sub resize to 1');
});

// --- Checkpoint / restore roundtrip -------------------------------------------

test('prop:83.2097152000 prop:83.2097152001 prop:83.2097152002.-1.* checkpoint captures cur_call locals and restore discards the resumed frame locals', async () => {
  const buildScene = (name, slot0Value, markerIndex) => {
    const b = makeBuilder();
    b.declSlots([10, 20, 11], {2: 3});
    b.assignInt([83, 2097152000], slot0Value);
    b.assignStr([83, 2097152001], 0);
    b.assignInt([83, 2097152002, -1, 1], 77);
    b.assignInt([83, 0, -1, 0], 5);
    b.assignStr([83, 1, -1, 0], 1);
    b.execVoid([83, 0, 2], vmPushInt(7), [10]);
    b.execVoid([83, 1, 2], vmPushInt(6), [10]);
    // Host save point: elm storage, elm [999], cmd retForm 10, assign.
    b.code.push(
      ...vmElm(25, -1, 0),
      ...vmElm(999),
      ...vmCmd(0, [], [], 10),
      0x20,
      ...vmI32(13),
      ...vmI32(10),
      ...vmI32(1),
    );
    b.readInto(1, [83, 2097152000]);
    b.readInto(2, [83, 2097152001], 20);
    b.readInto(3, [83, 2097152002, -1, 1]);
    b.readInto(4, [83, 0, -1, 0]);
    b.readInto(5, [83, 1, -1, 0], 20);
    b.execInto(6, [83, 0, 9], [], [], 10);
    b.execInto(7, [83, 1, 4], [], [], 10);
    if (markerIndex >= 0) b.assignStr([25, -1, 50], markerIndex);
    b.code.push(0x16);
    return vmScene(name, b.code, ['snap', 'snapK']);
  };
  const sceneA = buildScene('mainA', 111, -1);
  const sceneB = buildScene('mainB', 999, 0);
  // First VM: run scene A, capture the checkpoint at the [999] host point.
  let saved;
  const first = makeVm({mainA: sceneA, mainB: sceneB}, ['mainA', 'mainB'], {
    command: (command, vm) => {
      if (command.path[0] === 999) saved = vm.checkpoint(0);
      return 0;
    },
  });
  await first.vm.run('mainA', 0);
  assert.ok(saved, 'checkpoint captured at host save point');
  const frame = saved.frames[0];
  const locals = new Map(frame.locals);
  assert.equal(locals.get('83.2097152000'), 111, 'checkpoint slot 0 int local');
  assert.equal(locals.get('83.2097152001'), 'snap', 'checkpoint slot 1 string local');
  assert.equal(locals.get('83.2097152002.-1.1'), 77, 'checkpoint intlist element');
  assert.equal(locals.get('83.0.-1.0'), 5, 'checkpoint L[0]');
  assert.equal(locals.get('83.1.-1.0'), 'snapK', 'checkpoint K[0]');
  assert.equal(frame.callIntListSize, 7, 'checkpoint L size after resize');
  assert.equal(frame.callStrListSize, 6, 'checkpoint K size after resize');
  assert.deepEqual(frame.localListSizes, [[2, 3]], 'checkpoint declared intlist size');
  assert.deepEqual(
    frame.declarations,
    [
      [0, 10],
      [1, 20],
      [2, 11],
    ],
    'checkpoint declarations',
  );
  assert.equal(first.props.get('25.-1.1'), 111, 'first run read-back slot 0');
  // Second VM: run scene B (slot 0 = 999), but at its [999] host point
  // requestLoad(saved): the B frame is discarded and execution resumes
  // inside scene A with the checkpoint locals.
  const second = makeVm({mainA: sceneA, mainB: sceneB}, ['mainA', 'mainB'], {
    command: (command, vm) => {
      if (command.path[0] === 999) vm.requestLoad(saved, () => {});
      return 0;
    },
  });
  await second.vm.run('mainB', 0);
  assert.equal(second.props.get('25.-1.1'), 111, 'restored slot 0 read (not B 999)');
  assert.equal(second.props.get('25.-1.2'), 'snap', 'restored slot 1');
  assert.equal(second.props.get('25.-1.3'), 77, 'restored intlist element');
  assert.equal(second.props.get('25.-1.4'), 5, 'restored L[0]');
  assert.equal(second.props.get('25.-1.5'), 'snapK', 'restored K[0]');
  assert.equal(second.props.get('25.-1.6'), 7, 'restored L size');
  assert.equal(second.props.get('25.-1.7'), 6, 'restored K size');
  assert.equal(
    second.props.get('25.-1.50'),
    undefined,
    'scene B marker after the save point never stored',
  );
});

// --- Host ownership of root 83 -------------------------------------------------

test('cmd:83.2097152000.3 prop:83.2097152018 root 83 is VM-owned: router records unhandled, property service returns undefined', async () => {
  assert.equal(siglusIsBuiltinPropertyRoot(83), false);
  assert.equal(siglusProperty({}, [83, 2097152018], 5), undefined);
  assert.equal(siglusProperty({}, [83, 2097152018]), undefined);
  assert.equal(siglusProperty({}, [83, 2097152000, -1, 0], 7), undefined);
  const recorded = [];
  const state = {
    usesLegacyIncludes: false,
    stagePath: (path) => path,
    display: {messageWindow: 0},
    unhandledCommands: new Map(),
    recordUnhandled: (map, path, scene, line) => recorded.push([path.join('.'), scene, line]),
  };
  assert.equal(
    await siglusDispatchCommand(state, {
      path: [83, 2097152000, 3],
      args: [6, 5],
      named: [],
      scene: 't',
      line: 9,
    }),
    undefined,
    'command router does not claim cur_call paths',
  );
  assert.deepEqual(recorded, [['83.2097152000.3', 't', 9]]);
});
