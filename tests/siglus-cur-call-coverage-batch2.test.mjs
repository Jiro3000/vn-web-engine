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

// Coverage for the remaining untested cur_call entries
// (status.implemented && !unit_tested && surface === 'cur_call' after the
// batch1 top-60 slice), audited against anemoi SiglusEngine.exe 1.1.141.3
// (SHA-256 pinned below; binary never executed;
// /usr/bin/objdump -d --x86-asm-syntax=intel):
//
//   cur_call root dispatcher 0x54ce20: single-segment paths write the
//     result dword ([ebx+0x14] store at 0x54ce5e); member 0 -> L intlist
//     leaf 0x55d3d0 on [frame+0x158] (call at 0x54ce98, disp imm at
//     0x54ce91), member 1 -> K strlist leaf 0x55dfe0 on [frame+0x210]
//     (call at 0x54ced2, disp imm at 0x54cece); declared locals test
//     (member & 0xff000000) == 0x7d000000 at 0x54cede/0x54cee3 (imms at
//     0x54cedf/0x54cee4), index via movzx si at 0x54cf0d, stride 0x16c
//     (`imul ecx,0x16c` at 0x54cf10, imm at 0x54cf12) over the declaration
//     vector at [frame+0x144] (disp at 0x54cf16, imm at 0x54cf18), then
//     call 0x680060 at 0x54cf1c; anything else logs severity 2 via
//     0x68f530 at 0x54cf46.
//   Declared-local dispatcher 0x680060 branches on the declaration form
//     dword [entry+0x4] (load at 0x68008d): 10 (int scalar, cmp at
//     0x680092) gets/sets the dword at +0x8 (get via 0x682ea0 at 0x68009e,
//     set store at 0x6800c6); 20 (str scalar, cmp at 0x6800dd) calls the
//     string dispatcher 0x55e150 on [entry+0xc] at 0x6800ec; 11 (intlist,
//     cmp at 0x680108) calls 0x55d3d0 with edx=0x20 (imm at 0x680127) at
//     0x680131; 21 (strlist, cmp at 0x680155) calls 0x55dfe0 at 0x68017a;
//     forms 13/23/14/24 (cmp at 0x68019e/0x6801a3/0x6801a8/0x6801ad) join
//     the object branch 0x682f20 at 0x6801ea on [entry+0x24].
//   String dispatcher 0x55e150: member 1 lower (cmp 1 at 0x55e22a ->
//     0x6bbaf0 at 0x55e23b), 6 cnt ([edi+0x10] at 0x55e24e -> 0x682ea0 at
//     0x55e251), 5 len (cmp 5 at 0x55e25b, per-word width loop 0x55e284),
//     2 left (cmp 2 at 0x55e2b4), 7 left-by-column (cmp 7 at 0x55e30c,
//     movzx word [esi] at 0x55e358, signed `jg` at 0x55e384), 4 right (cmp
//     4 at 0x55e3a7), 9 right-by-column (cmp 9 at 0x55e3ec), 3 mid (cmp 3
//     at 0x55e55d), 8 mid_len (cmp 8 at 0x55e5fa; skip `jl` at 0x55e65e
//     against [arg+8], limit add at 0x55e68c, signed `jg` exit at
//     0x55e691, count gate `cmp [ebp-0x80],1` at 0x55e677), 11 rfind (cmp
//     0xb at 0x55e73c), 13 code (cmp 0xd at 0x55e7f1, length cmp at
//     0x55e7fc, signed `jge` to the -1 push at 0x55e7ff/0x55e814, movzx
//     word [edi+2*eax] at 0x55e809), 12 toInt (cmp 0xc at 0x55e81e ->
//     0x6bb960 at 0x55e827), 10 find (cmp 0xa at 0x55e6d9).
//   Intlist dispatcher 0x55d3d0: bit views 3/4/5/7/6 (cmp at
//     0x55d587/0x55d5a9/0x55d5cb/0x55d5ed/0x55d60f) recurse into 0x55d3d0;
//     10 clear-all (cmp at 0x55d631 -> clear leaf 0x560c70 at 0x55d638),
//     2 resize (cmp at 0x55d642 -> 0x560cd0 at 0x55d64f), 9 get_size (cmp
//     at 0x55d659), 8 clear-range (cmp at 0x55d720, first>last `jg` exit
//     at 0x55d745 on [eax+0x16c]), 1 set-list (cmp at 0x55d7c6).
//   Strlist dispatcher 0x55dfe0: -1 element (cmp at 0x55e02e -> bound
//     leaf 0x5610b0 at 0x55e03e, then string dispatcher 0x55e150 at
//     0x55e052 when more segments follow), 3 clear-all (cmp at 0x55e09d
//     -> leaf 0x560f70 at 0x55e0a2), 2 resize (cmp at 0x55e0a9 -> leaf
//     0x560fe0 at 0x55e0b4), 4 get_size (cmp at 0x55e0bb -> 0x682ea0 at
//     0x55e0d5); member 1 does not exist in the cmp chain.
//
// A ledger path such as cmd:83.2097152006.3 names one member number, but
// natively that member means str.mid for a form-20 declaration, intlist
// clear-range/bit views for form 11 and strlist clear for form 21
// (0x680060 form branch). The runtime tests below therefore run each
// remaining member under every declaration form where it is a defined
// terminal command, in separate VM runs, and pin each routing.
//
// No native discrepancy was found in these paths: the VM matches the
// disassembled dispatch (form routing, raw signed mid_len start/limit,
// code-unit vs display-column widths, int32 toInt wrap, clear-range
// clamping, clear restoring the initial size, resize dropping elements
// at and past the new size, and per-frame locals/L/K isolation).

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
  'PE: cur_call root 0x54ce20 and declared dispatch 0x680060 remaining-member routing (cmd:83.2097152000.8 cmd:83.2097152006.9 cmd:83.2097152006.10 prop:83.2097152033)',
  {skip: optional},
  () => {
    const {u32, byte, bodyHash, callTarget} = openAnemoi();
    // Single-segment result store: `mov [ebx+0x14],ecx` at 0x54ce5e.
    assert.equal(byte(0x54ce5e), 0x89, 'single-segment store opcode at 0x54ce5e');
    assert.equal(byte(0x54ce60), 0x14, 'single-segment store disp at 0x54ce5e');
    // Invalid-member fallthrough logs severity 2 via 0x68f530 at 0x54cf46.
    assert.equal(callTarget(0x54cf46), 0x68f530, 'invalid-member log call at 0x54cf46');
    assert.equal(
      bodyHash(0x54cf26, 0x2d),
      'b371ab79140c9995334326c5255c26041690696aed863f7051f72c118b62ffdb',
    );
    // L member 0 / K member 1 receivers and declared-local stride.
    assert.equal(u32(0x54ce91), 0x158, 'L receiver disp at 0x54ce8f');
    assert.equal(callTarget(0x54ce98), 0x55d3d0, 'L leaf call at 0x54ce98');
    assert.equal(u32(0x54cece), 0x210, 'K receiver disp at 0x54cecc');
    assert.equal(callTarget(0x54ced2), 0x55dfe0, 'K leaf call at 0x54ced2');
    assert.equal(u32(0x54cedf), 0xff000000, 'owner mask at 0x54cede');
    assert.equal(u32(0x54cee4), 0x7d000000, 'owner cmp at 0x54cee3');
    assert.equal(u32(0x54cf12), 0x16c, 'declaration stride at 0x54cf10');
    assert.equal(callTarget(0x54cf1c), 0x680060, 'declared-local call at 0x54cf1c');
    // Form 20/11/21 terminal routing from the declared-local dispatcher.
    assert.equal(byte(0x6800df), 0x14, 'form-20 cmp imm at 0x6800dd');
    assert.equal(callTarget(0x6800ec), 0x55e150, 'str dispatcher call at 0x6800ec');
    assert.equal(byte(0x68010a), 0xb, 'form-11 cmp imm at 0x680108');
    assert.equal(u32(0x680127), 0x20, 'intlist edx imm at 0x680126');
    assert.equal(callTarget(0x680131), 0x55d3d0, 'intlist call at 0x680131');
    assert.equal(byte(0x680157), 0x15, 'form-21 cmp imm at 0x680155');
    assert.equal(callTarget(0x68017a), 0x55dfe0, 'strlist call at 0x68017a');
    assert.equal(
      bodyHash(0x6800dd, 0x70),
      'ddf08b793171356bddc7bc50605a1f62abf54062d911c88acbc8ad1e94cd65d8',
    );
  },
);

test(
  'PE: string dispatcher 0x55e150 remaining members 1/4/5/6/7/8/9/11/13 (cmd:83.2097152000.13 cmd:83.2097152003.11 cmd:83.2097152004.4 cmd:83.2097152008.10 cmd:83.1.-1.*.5)',
  {skip: optional},
  () => {
    const {byte, bodyHash, callTarget} = openAnemoi();
    assert.equal(byte(0x55e22c), 1, 'member-1 cmp imm at 0x55e22a');
    assert.equal(callTarget(0x55e23b), 0x6bbaf0, 'member 1 lower call at 0x55e23b');
    assert.equal(byte(0x55e24b), 6, 'member-6 cmp imm at 0x55e249');
    assert.equal(byte(0x55e250), 0x10, 'member 6 length disp at 0x55e24e');
    assert.equal(byte(0x55e25d), 5, 'member-5 cmp imm at 0x55e25b');
    assert.equal(byte(0x55e3a9), 4, 'member-4 cmp imm at 0x55e3a7');
    assert.equal(byte(0x55e3ee), 9, 'member-9 cmp imm at 0x55e3ec');
    // Member 7 width loop: movzx word [esi] at 0x55e358, jg exit at
    // 0x55e384 (cmp ecx,[eax+8] at 0x55e381).
    assert.equal(byte(0x55e384), 0x7f, 'member 7 jg opcode at 0x55e384');
    assert.equal(
      bodyHash(0x55e30c, 0x9b),
      '655c9a2b5b93495eee02622aac53e87a475db462c41fe4f2f202188c98196f97',
    );
    assert.equal(
      bodyHash(0x55e3ec, 0x171),
      '26c555b118b71d9f30b31176b3f2150954f9da7977e0d3424ba5e043497868a1',
    );
    // Member 8 mid_len: limit add `add ecx,[eax+8]` at 0x55e68c, signed
    // jg exit at 0x55e691.
    assert.equal(byte(0x55e68c), 0x03, 'mid_len limit add opcode at 0x55e68c');
    assert.equal(byte(0x55e68e), 8, 'mid_len limit add disp at 0x55e68c');
    assert.equal(byte(0x55e691), 0x7f, 'mid_len limit jg opcode at 0x55e691');
    assert.equal(
      bodyHash(0x55e5fa, 0xdf),
      '0571469cf6fc66dff6a5e5c5c65d2b2dc2937cc828503b4c1d66e2f6247e2b1b',
    );
    // Member 11 rfind block ends where member 13 begins at 0x55e7f1.
    assert.equal(
      bodyHash(0x55e73c, 0xb5),
      '5b48ecd5d48f3f412e0d51f5af7c37a8454d5038f6af0c114b00ac56c827084b',
    );
    // Member 13 code: signed jge over the length cmp to the -1 push.
    assert.equal(byte(0x55e7f3), 0xd, 'member-13 cmp imm at 0x55e7f1');
    assert.equal(byte(0x55e7ff), 0x7d, 'member 13 jge opcode at 0x55e7ff');
    assert.equal(byte(0x55e816), 0xff, 'member 13 -1 imm at 0x55e814');
    assert.equal(
      bodyHash(0x55e7f1, 0x2d),
      '7ce74929c1e62496f2b20d48639c261e4d0147d3dd4897e4e938d6f7aa3fa1c6',
    );
    // Member 12 toInt leaf.
    assert.equal(byte(0x55e820), 0xc, 'member-12 cmp imm at 0x55e81e');
    assert.equal(callTarget(0x55e827), 0x6bb960, 'member 12 toInt call at 0x55e827');
    assert.equal(
      bodyHash(0x55e81e, 0x1c),
      '7ec0da9f5eb714cc3e5a57c095696dcc8ab39d562a6ebb8c7452fdd5dd65cd2b',
    );
  },
);

test(
  'PE: intlist 0x55d3d0 clear-range/clear/get_size and strlist 0x55dfe0 clear chain (cmd:83.2097152000.8 cmd:83.2097152001.10 cmd:83.2097152005.3 cmd:83.2097152005.-1.*.3)',
  {skip: optional},
  () => {
    const {byte, bodyHash, callTarget} = openAnemoi();
    assert.equal(byte(0x55d633), 0xa, 'intlist member-10 cmp imm at 0x55d631');
    assert.equal(callTarget(0x55d638), 0x560c70, 'int clear call at 0x55d638');
    assert.equal(byte(0x55d65b), 9, 'intlist member-9 cmp imm at 0x55d659');
    assert.equal(
      bodyHash(0x55d631, 0xef),
      '9567e7516ea7bdbb0e9d1c1865c3cb391c99438532b1cdc59a7b6d72a48503df',
    );
    // Clear-range member 8: cmp chain at 0x55d720, block ends at the
    // member-1 set-list cmp at 0x55d7c6.
    assert.equal(byte(0x55d722), 8, 'intlist member-8 cmp imm at 0x55d720');
    assert.equal(
      bodyHash(0x55d720, 0xa6),
      '79a1a3bf078e8c039f3cb2c68f26bbe7da4b043ad549f2bad4a1601837a28005',
    );
    // Strlist: member 3 clear, member 4 get_size.
    assert.equal(byte(0x55e09f), 3, 'strlist member-3 cmp imm at 0x55e09d');
    assert.equal(callTarget(0x55e0a2), 0x560f70, 'str clear call at 0x55e0a2');
    assert.equal(byte(0x55e0bd), 4, 'strlist member-4 cmp imm at 0x55e0bb');
    assert.equal(callTarget(0x55e0d5), 0x682ea0, 'str get_size call at 0x55e0d5');
    assert.equal(
      bodyHash(0x55e02e, 0x6a),
      '4fce42d6b0d4036e168fac04060e517956c569e6da68d6cc0fbd955ccd791d7e',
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

// --- String scalar commands on declared locals (form 20) ---------------------

test('cmd:83.2097152000.7 cmd:83.2097152000.8 cmd:83.2097152000.12 cmd:83.2097152000.13 cmd:83.2097152001.3 cmd:83.2097152001.7 cmd:83.2097152001.10 cmd:83.2097152003.6 cmd:83.2097152003.7 cmd:83.2097152003.11 cmd:83.2097152003.12 cmd:83.2097152004.3 cmd:83.2097152004.4 cmd:83.2097152004.6 cmd:83.2097152004.10 cmd:83.2097152004.12 slots 0/1/3/4 string ops via 0x55e150', async () => {
  const strings = [
    'Hello World',
    '-2147483649xyz',
    '4294967296',
    'a😀b',
    'AbCdef',
    'CD',
    'あいうえおabc',
    '0123-456-789',
    '007bond',
    'AbCdEfGh',
    'ef',
    '+0012x',
    ' 12',
    '-',
    'EF',
  ];
  const at = (s) => strings.indexOf(s);
  const b = makeBuilder();
  b.declSlots([20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20]);
  const execS = (slot, path, argBytes, forms) => b.execInto(slot, path, argBytes, forms, 20);
  const execN = (slot, path, argBytes, forms) => b.execInto(slot, path, argBytes, forms, 10);
  // Slot 0 = 'Hello World': left-by-column / mid_len / code / toInt.
  b.assignStr([83, 2097152000], at('Hello World'));
  execS(0, [83, 2097152000, 7], vmPushInt(5), [10]);
  execS(1, [83, 2097152000, 7], vmPushInt(11), [10]);
  execS(2, [83, 2097152000, 7], vmPushInt(0), [10]);
  execS(3, [83, 2097152000, 8], [...vmPushInt(6), ...vmPushInt(5)], [10, 10]);
  execS(4, [83, 2097152000, 8], [...vmPushInt(6), ...vmPushInt(3)], [10, 10]);
  execS(5, [83, 2097152000, 8], [...vmPushInt(-2), ...vmPushInt(4)], [10, 10]);
  execS(6, [83, 2097152000, 8], vmPushInt(2), [10]);
  execS(7, [83, 2097152000, 8], [], []);
  execN(8, [83, 2097152000, 13], vmPushInt(0), [10]);
  execN(9, [83, 2097152000, 13], vmPushInt(4), [10]);
  execN(10, [83, 2097152000, 13], vmPushInt(10), [10]);
  execN(11, [83, 2097152000, 13], vmPushInt(11), [10]);
  execN(12, [83, 2097152000, 13], vmPushInt(-1), [10]);
  execN(13, [83, 2097152000, 13], [], []);
  execN(14, [83, 2097152000, 12], [], []);
  b.assignStr([83, 2097152000], at('a😀b'));
  execN(15, [83, 2097152000, 13], vmPushInt(1), [10]);
  execN(16, [83, 2097152000, 13], vmPushInt(2), [10]);
  execN(17, [83, 2097152000, 13], vmPushInt(3), [10]);
  b.assignStr([83, 2097152000], at('-2147483649xyz'));
  execN(18, [83, 2097152000, 12], [], []);
  b.assignStr([83, 2097152000], at('4294967296'));
  execN(19, [83, 2097152000, 12], [], []);
  // Slot 1 = 'AbCdef': mid / left-by-column / find.
  b.assignStr([83, 2097152001], at('AbCdef'));
  execS(20, [83, 2097152001, 3], [...vmPushInt(2), ...vmPushInt(3)], [10, 10]);
  execS(21, [83, 2097152001, 3], [...vmPushInt(-4), ...vmPushInt(6)], [10, 10]);
  execS(22, [83, 2097152001, 3], vmPushInt(3), [10]);
  execS(23, [83, 2097152001, 7], vmPushInt(3), [10]);
  execN(24, [83, 2097152001, 10], vmPushStr(at('CD')), [20]);
  execN(25, [83, 2097152001, 10], vmPushStr(at('EF')), [20]);
  execN(26, [83, 2097152001, 10], [], []);
  // Slot 2 filler must stay isolated.
  b.assignStr([83, 2097152002], at('Hello World'));
  // Slot 3 = 'あいうえおabc' (5 fullwidth + 3 ASCII; 8 units, width 13).
  b.assignStr([83, 2097152003], at('あいうえおabc'));
  execN(27, [83, 2097152003, 6], [], []);
  execS(28, [83, 2097152003, 7], vmPushInt(6), [10]);
  execS(29, [83, 2097152003, 7], vmPushInt(5), [10]);
  execN(30, [83, 2097152003, 11], vmPushStr(at('ef')), [20]);
  execN(31, [83, 2097152003, 11], vmPushStr(at('CD')), [20]);
  execN(32, [83, 2097152003, 11], [], []);
  b.assignStr([83, 2097152003], at('0123-456-789'));
  execN(33, [83, 2097152003, 11], vmPushStr(at('-')), [20]);
  execN(34, [83, 2097152003, 12], [], []);
  b.assignStr([83, 2097152003], at('007bond'));
  execN(35, [83, 2097152003, 12], [], []);
  // Slot 4 = 'AbCdEfGh': mid / right / cnt / find / toInt.
  b.assignStr([83, 2097152004], at('AbCdEfGh'));
  execS(36, [83, 2097152004, 3], [...vmPushInt(3), ...vmPushInt(4)], [10, 10]);
  execS(37, [83, 2097152004, 4], vmPushInt(3), [10]);
  execS(38, [83, 2097152004, 4], vmPushInt(0), [10]);
  execS(39, [83, 2097152004, 4], vmPushInt(99), [10]);
  execS(40, [83, 2097152004, 4], vmPushInt(-5), [10]);
  execN(41, [83, 2097152004, 6], [], []);
  execN(42, [83, 2097152004, 10], vmPushStr(at('ef')), [20]);
  b.assignStr([83, 2097152004], at('+0012x'));
  execN(43, [83, 2097152004, 12], [], []);
  b.assignStr([83, 2097152004], at(' 12'));
  execN(44, [83, 2097152004, 12], [], []);
  b.readInto(45, [83, 2097152002], 20);
  b.code.push(0x16);
  const scene = vmScene('test', b.code, strings);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  const got = (s) => props.get(b.out(s));
  assert.equal(got(0), 'Hello', 'slot0 left-by-column(5) ASCII');
  assert.equal(got(1), 'Hello World', 'slot0 left-by-column(11) takes all');
  assert.equal(got(2), '', 'slot0 left-by-column(0)');
  assert.equal(got(3), 'World', 'slot0 mid_len(6,5) columns 6..11');
  assert.equal(got(4), 'Wor', 'slot0 mid_len(6,3) stops at column limit 9');
  assert.equal(got(5), 'He', 'slot0 mid_len(-2,4) limit uses raw start (2)');
  assert.equal(got(6), 'llo World', 'slot0 mid_len(2) single-arg has no limit');
  assert.equal(got(7), 'Hello World', 'slot0 mid_len() no args is identity');
  assert.equal(got(8), 72, 'slot0 code(0) is H');
  assert.equal(got(9), 111, 'slot0 code(4) is o');
  assert.equal(got(10), 100, 'slot0 code(10) is d');
  assert.equal(got(11), -1, 'slot0 code(11) at length is -1 (jge at 0x55e7ff)');
  assert.equal(got(12), -1, 'slot0 code(-1) is -1');
  assert.equal(got(13), 72, 'slot0 code() missing arg defaults to index 0');
  assert.equal(got(14), 0, 'slot0 toInt on non-digit start');
  assert.equal(got(15), 0xd83d, 'slot0 code(1) is the high surrogate unit');
  assert.equal(got(16), 0xde00, 'slot0 code(2) is the low surrogate unit');
  assert.equal(got(17), 98, 'slot0 code(3) is b after the astral pair');
  assert.equal(got(18), 2147483647, 'slot0 toInt -2147483649 wraps int32 then sign');
  assert.equal(got(19), 0, 'slot0 toInt 4294967296 wraps to 0');
  assert.equal(got(20), 'Cde', 'slot1 mid(2,3)');
  assert.equal(got(21), 'Ab', 'slot1 mid(-4,6) end uses raw start (2)');
  assert.equal(got(22), 'def', 'slot1 mid(3) single-arg to end');
  assert.equal(got(23), 'AbC', 'slot1 left-by-column(3)');
  assert.equal(got(24), 2, 'slot1 find(CD) folds needle case');
  assert.equal(got(25), 4, 'slot1 find(EF) folds needle case to index 4');
  assert.equal(got(26), 0, "slot1 find() missing needle is '' -> 0");
  assert.equal(got(27), 8, 'slot3 cnt counts code units');
  assert.equal(got(28), 'あいう', 'slot3 left-by-column(6) lands exactly on limit');
  assert.equal(got(29), 'あい', 'slot3 left-by-column(5) stops before third fullwidth');
  assert.equal(got(30), -1, 'slot3 rfind(ef) missing');
  assert.equal(got(31), -1, 'slot3 rfind(CD) missing (no c/d units)');
  assert.equal(got(32), 8, "slot3 rfind() missing needle '' returns length");
  assert.equal(got(33), 8, 'slot3 rfind(-) returns last index');
  assert.equal(got(34), 123, 'slot3 toInt parses digit prefix of 0123-456-789');
  assert.equal(got(35), 7, 'slot3 toInt 007bond is 7');
  assert.equal(got(36), 'dEfG', 'slot4 mid(3,4)');
  assert.equal(got(37), 'fGh', 'slot4 right(3)');
  assert.equal(got(38), '', 'slot4 right(0)');
  assert.equal(got(39), 'AbCdEfGh', 'slot4 right(99) clamps to whole');
  assert.equal(got(40), '', 'slot4 right(-5) clamps start to length');
  assert.equal(got(41), 8, 'slot4 cnt');
  assert.equal(got(42), 4, 'slot4 find(ef) folds case at 4');
  assert.equal(got(43), 12, 'slot4 toInt +0012x is 12');
  assert.equal(got(44), 0, 'slot4 toInt does not skip leading space');
  assert.equal(got(45), 'Hello World', 'slot2 filler untouched by slots 0/1/3/4');
});

test('cmd:83.2097152005.3 cmd:83.2097152005.5 cmd:83.2097152005.6 cmd:83.2097152005.7 cmd:83.2097152005.12 cmd:83.2097152006.1 cmd:83.2097152006.3 cmd:83.2097152006.5 cmd:83.2097152006.6 cmd:83.2097152006.7 cmd:83.2097152006.9 cmd:83.2097152006.10 cmd:83.2097152006.12 cmd:83.2097152007.1 cmd:83.2097152008.1 cmd:83.2097152008.4 cmd:83.2097152008.6 cmd:83.2097152008.10 cmd:83.2097152008.12 cmd:83.2097152009.1 cmd:83.2097152009.12 cmd:83.2097152010.1 cmd:83.2097152011.1 cmd:83.2097152012.1 slots 5-12 string ops incl lower on fresh slots', async () => {
  const strings = [
    'XYZxyz',
    'あa😀',
    '-99-red',
    'AbCあDEF',
    'def',
    '4294967297x',
    'AaBbCc',
    '0123456789',
    '-2147483648',
    'QWERTY',
    '+7up',
    'ÄÖÜABC',
    'Zebra',
    'UPPER',
  ];
  const at = (s) => strings.indexOf(s);
  const b = makeBuilder();
  b.declSlots(Array.from({length: 13}, () => 20));
  const execS = (slot, path, argBytes, forms) => b.execInto(slot, path, argBytes, forms, 20);
  const execN = (slot, path, argBytes, forms) => b.execInto(slot, path, argBytes, forms, 10);
  // Slot 5 = 'XYZxyz'.
  b.assignStr([83, 2097152005], at('XYZxyz'));
  execS(0, [83, 2097152005, 3], [...vmPushInt(1), ...vmPushInt(4)], [10, 10]);
  execN(1, [83, 2097152005, 5], [], []);
  execN(2, [83, 2097152005, 6], [], []);
  execS(3, [83, 2097152005, 7], vmPushInt(4), [10]);
  b.assignStr([83, 2097152005], at('-99-red'));
  execN(4, [83, 2097152005, 12], [], []);
  b.assignStr([83, 2097152005], at('あa😀'));
  execN(5, [83, 2097152005, 5], [], []);
  execN(6, [83, 2097152005, 6], [], []);
  // Slot 6 = 'AbCあDEF' (7 units, width 8).
  b.assignStr([83, 2097152006], at('AbCあDEF'));
  execS(7, [83, 2097152006, 1], [], []);
  execS(8, [83, 2097152006, 3], [...vmPushInt(3), ...vmPushInt(3)], [10, 10]);
  execN(9, [83, 2097152006, 5], [], []);
  execN(10, [83, 2097152006, 6], [], []);
  execS(11, [83, 2097152006, 7], vmPushInt(5), [10]);
  execS(12, [83, 2097152006, 9], vmPushInt(5), [10]);
  execS(13, [83, 2097152006, 9], vmPushInt(0), [10]);
  execS(14, [83, 2097152006, 9], vmPushInt(-1), [10]);
  execN(15, [83, 2097152006, 10], vmPushStr(at('def')), [20]);
  b.assignStr([83, 2097152006], at('4294967297x'));
  execN(16, [83, 2097152006, 12], [], []);
  // Slot 7 lower (first coverage on this slot).
  b.assignStr([83, 2097152007], at('AaBbCc'));
  execS(17, [83, 2097152007, 1], [], []);
  // Slot 8.
  b.assignStr([83, 2097152008], at('0123456789'));
  execS(18, [83, 2097152008, 1], [], []);
  execS(19, [83, 2097152008, 4], vmPushInt(4), [10]);
  execN(20, [83, 2097152008, 6], [], []);
  execN(21, [83, 2097152008, 10], vmPushStr(at('def')), [20]);
  b.assignStr([83, 2097152008], at('-2147483648'));
  execN(22, [83, 2097152008, 12], [], []);
  // Slot 9.
  b.assignStr([83, 2097152009], at('QWERTY'));
  execS(23, [83, 2097152009, 1], [], []);
  b.assignStr([83, 2097152009], at('+7up'));
  execN(24, [83, 2097152009, 12], [], []);
  // Slots 10/11/12 lower, each on a distinct receiver.
  b.assignStr([83, 2097152010], at('ÄÖÜABC'));
  execS(25, [83, 2097152010, 1], [], []);
  b.assignStr([83, 2097152011], at('Zebra'));
  execS(26, [83, 2097152011, 1], [], []);
  b.assignStr([83, 2097152012], at('UPPER'));
  execS(27, [83, 2097152012, 1], [], []);
  b.code.push(0x16);
  const scene = vmScene('test', b.code, strings);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  const got = (s) => props.get(b.out(s));
  assert.equal(got(0), 'YZxy', 'slot5 mid(1,4)');
  assert.equal(got(1), 6, 'slot5 len ASCII');
  assert.equal(got(2), 6, 'slot5 cnt ASCII');
  assert.equal(got(3), 'XYZx', 'slot5 left-by-column(4)');
  assert.equal(got(4), -99, 'slot5 toInt -99-red');
  assert.equal(got(5), 7, 'slot5 len of あ+a+astral pair is 2+1+2+2');
  assert.equal(got(6), 4, 'slot5 cnt of あ+a+astral pair is 4 units');
  assert.equal(got(7), 'abcあdef', 'slot6 lower folds ASCII only');
  assert.equal(got(8), 'あDE', 'slot6 mid(3,3) by code unit');
  assert.equal(got(9), 8, 'slot6 len width 3+2+3');
  assert.equal(got(10), 7, 'slot6 cnt units');
  assert.equal(got(11), 'AbCあ', 'slot6 left-by-column(5) stops before D');
  assert.equal(got(12), 'あDEF', 'slot6 right-by-column(5) keeps original order');
  assert.equal(got(13), '', 'slot6 right-by-column(0)');
  assert.equal(got(14), '', 'slot6 right-by-column(-1)');
  assert.equal(got(15), 4, 'slot6 find(def) folds receiver');
  assert.equal(got(16), 1, 'slot6 toInt 4294967297x wraps to 1');
  assert.equal(got(17), 'aabbcc', 'slot7 lower');
  assert.equal(got(18), '0123456789', 'slot8 lower leaves digits');
  assert.equal(got(19), '6789', 'slot8 right(4)');
  assert.equal(got(20), 10, 'slot8 cnt');
  assert.equal(got(21), -1, 'slot8 find(def) missing');
  assert.equal(got(22), -2147483648, 'slot8 toInt INT32_MIN wraps back to itself');
  assert.equal(got(23), 'qwerty', 'slot9 lower');
  assert.equal(got(24), 7, 'slot9 toInt +7up');
  assert.equal(got(25), 'ÄÖÜabc', 'slot10 lower leaves non-ASCII uppercase');
  assert.equal(got(26), 'zebra', 'slot11 lower');
  assert.equal(got(27), 'upper', 'slot12 lower');
});

// --- Declared intlist commands (form 11) -------------------------------------

test('cmd:83.2097152000.8 cmd:83.2097152001.10 cmd:83.2097152004.10 cmd:83.2097152006.1 cmd:83.2097152006.9 cmd:83.2097152006.10 cmd:83.2097152007.1 cmd:83.2097152008.1 cmd:83.2097152008.10 cmd:83.2097152009.1 cmd:83.2097152010.1 cmd:83.2097152011.1 cmd:83.2097152012.1 prop:83.2097152012.-1.* declared intlist clear-range/set-list/get_size/clear + slot12 elements', async () => {
  const b = makeBuilder();
  // Slots 0..12 intlists; sizes P0=6,P1=4,P4=3,P6=3,P7=4,P8=5,P9=2,P10=3,P11=4,P12=3.
  const forms = Array.from({length: 13}, () => 11);
  b.declSlots(forms, {
    0: 6,
    1: 4,
    2: 2,
    3: 5,
    4: 3,
    5: 4,
    6: 3,
    7: 4,
    8: 5,
    9: 2,
    10: 3,
    11: 4,
    12: 3,
  });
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
  // Slot 0 member 8 clear-range (cmp at 0x55d720).
  for (let i = 0; i < 6; i++) b.assignInt([83, 2097152000, -1, i], 10 + i);
  b.execVoid(
    [83, 2097152000, 8],
    [...vmPushInt(1), ...vmPushInt(3), ...vmPushInt(99)],
    [10, 10, 10],
  );
  readElem(0, [2097152000, -1, 0]);
  readElem(1, [2097152000, -1, 1]);
  readElem(2, [2097152000, -1, 3]);
  readElem(3, [2097152000, -1, 4]);
  // last < first is a no-op (jg exit at 0x55d745).
  b.execVoid(
    [83, 2097152000, 8],
    [...vmPushInt(4), ...vmPushInt(2), ...vmPushInt(77)],
    [10, 10, 10],
  );
  readElem(4, [2097152000, -1, 4]);
  // Range past the declared size clamps to the last element.
  b.execVoid(
    [83, 2097152000, 8],
    [...vmPushInt(3), ...vmPushInt(99), ...vmPushInt(7)],
    [10, 10, 10],
  );
  readElem(5, [2097152000, -1, 3]);
  readElem(6, [2097152000, -1, 5]);
  // Negative first clamps to 0.
  b.execVoid(
    [83, 2097152000, 8],
    [...vmPushInt(-3), ...vmPushInt(1), ...vmPushInt(55)],
    [10, 10, 10],
  );
  readElem(7, [2097152000, -1, 0]);
  readElem(8, [2097152000, -1, 1]);
  // Two-arg form fills with 0 (default argstruct entry).
  b.execVoid([83, 2097152000, 8], [...vmPushInt(0), ...vmPushInt(1)], [10, 10]);
  readElem(9, [2097152000, -1, 0]);
  readElem(10, [2097152000, -1, 1]);
  // Slot 0 member 7 bit8 view (prefix of the intlist dispatcher):
  // word 0, byte lanes at shifts 0 and 8.
  b.assignInt([83, 2097152000, 7, -1, 0], 0xab);
  readElem(11, [2097152000, 7, -1, 0]);
  b.assignInt([83, 2097152000, 7, -1, 1], 0xcd);
  readElem(12, [2097152000, 7, -1, 1]);
  readElem(13, [2097152000, -1, 0]);
  // Member 1 set-list on slots 6..12.
  setList([83, 2097152006, 1], [1, 61, 62, 63]);
  readElem(14, [2097152006, -1, 1]);
  readElem(15, [2097152006, -1, 2]);
  readElem(16, [2097152006, -1, 3]);
  setList([83, 2097152007, 1], [0, 70, 71]);
  readElem(17, [2097152007, -1, 0]);
  readElem(18, [2097152007, -1, 1]);
  setList([83, 2097152008, 1], [3, 83, 84]);
  readElem(19, [2097152008, -1, 3]);
  readElem(20, [2097152008, -1, 4]);
  setList([83, 2097152009, 1], [0, 90, 91, 92]);
  readElem(21, [2097152009, -1, 0]);
  readElem(22, [2097152009, -1, 1]);
  setList([83, 2097152010, 1], [-1, 999, 101]);
  readElem(23, [2097152010, -1, 0]);
  setList([83, 2097152011, 1], [2, 112]);
  readElem(24, [2097152011, -1, 2]);
  setList([83, 2097152012, 1], [1, 121, 122]);
  readElem(25, [2097152012, -1, 1]);
  readElem(26, [2097152012, -1, 2]);
  // Slot 10 shrink-then-regrow: element at the shrink boundary is gone.
  b.assignInt([83, 2097152010, -1, 2], 102);
  resize([83, 2097152010, 2], 2);
  resize([83, 2097152010, 2], 3);
  readElem(27, [2097152010, -1, 2]);
  // Slot 6 get_size (member 9) + clear (member 10) restores initial size.
  getSize(28, [83, 2097152006, 9]);
  resize([83, 2097152006, 2], 5);
  getSize(29, [83, 2097152006, 9]);
  clear([83, 2097152006, 10]);
  getSize(30, [83, 2097152006, 9]);
  readElem(31, [2097152006, -1, 1]);
  // Slot 1 clear restores initial size 4 after shrink.
  b.assignInt([83, 2097152001, -1, 0], 11);
  resize([83, 2097152001, 2], 1);
  clear([83, 2097152001, 10]);
  getSize(32, [83, 2097152001, 9]);
  readElem(33, [2097152001, -1, 0]);
  b.assignInt([83, 2097152001, -1, 3], 13);
  readElem(34, [2097152001, -1, 3]);
  // Slot 4 clear zeroes elements.
  b.assignInt([83, 2097152004, -1, 2], 44);
  clear([83, 2097152004, 10]);
  readElem(35, [2097152004, -1, 2]);
  // Slot 8 clear restores size 5 after shrink to 2.
  b.assignInt([83, 2097152008, -1, 4], 88);
  resize([83, 2097152008, 2], 2);
  clear([83, 2097152008, 10]);
  getSize(36, [83, 2097152008, 9]);
  b.assignInt([83, 2097152008, -1, 4], 888);
  readElem(37, [2097152008, -1, 4]);
  // Slot 12 element properties (prop:83.2097152012.-1.*) on the intlist form.
  readElem(38, [2097152012, -1, 0]);
  b.assignInt([83, 2097152012, -1, 0], 120);
  b.assignInt([83, 2097152012, -1, 2], 122);
  b.assignInt([83, 2097152012, -1, 3], 999);
  b.assignInt([83, 2097152012, -1, -1], 999);
  readElem(39, [2097152012, -1, 0]);
  readElem(40, [2097152012, -1, 2]);
  readElem(41, [2097152012, -1, 3]);
  readElem(42, [2097152012, -1, -1]);
  b.assignInt([83, 2097152012, -1, 0], 1212);
  readElem(43, [2097152012, -1, 0]);
  b.code.push(0x16);
  const scene = vmScene('test', b.code, []);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  const got = (s) => props.get(b.out(s));
  assert.equal(got(0), 10, 'clear-range leaves element 0 outside range');
  assert.equal(got(1), 99, 'clear-range fills element 1');
  assert.equal(got(2), 99, 'clear-range fills element 3');
  assert.equal(got(3), 14, 'clear-range leaves element 4 outside range');
  assert.equal(got(4), 14, 'clear-range last<first is a no-op');
  assert.equal(got(5), 7, 'clear-range clamped fill at element 3');
  assert.equal(got(6), 7, 'clear-range clamped fill at last element 5');
  assert.equal(got(7), 55, 'clear-range negative first clamps to 0');
  assert.equal(got(8), 55, 'clear-range negative first fills element 1');
  assert.equal(got(9), 0, 'clear-range two-arg fill defaults to 0 at element 0');
  assert.equal(got(10), 0, 'clear-range two-arg fill defaults to 0 at element 1');
  assert.equal(got(11), 0xab, 'bit8 view reads lane 0');
  assert.equal(got(12), 0xcd, 'bit8 view reads lane 1 (shift 8)');
  assert.equal(got(13), 0xcdab, 'bit8 lanes compose word 0');
  assert.equal(got(14), 61, 'slot6 set-list element 1');
  assert.equal(got(15), 62, 'slot6 set-list element 2');
  assert.equal(got(16), 0, 'slot6 set-list past size 3 drops');
  assert.equal(got(17), 70, 'slot7 set-list element 0');
  assert.equal(got(18), 71, 'slot7 set-list element 1');
  assert.equal(got(19), 83, 'slot8 set-list at start 3');
  assert.equal(got(20), 84, 'slot8 set-list element 4');
  assert.equal(got(21), 90, 'slot9 set-list element 0');
  assert.equal(got(22), 91, 'slot9 set-list last in-bounds');
  assert.equal(got(23), 101, 'slot10 set-list negative start skips to 0');
  assert.equal(got(24), 112, 'slot11 set-list at start 2');
  assert.equal(got(25), 121, 'slot12 set-list element 1');
  assert.equal(got(26), 122, 'slot12 set-list element 2');
  assert.equal(got(27), 0, 'slot10 element 2 dropped by shrink, not restored by regrow');
  assert.equal(got(28), 3, 'slot6 get_size initial');
  assert.equal(got(29), 5, 'slot6 get_size after resize to 5');
  assert.equal(got(30), 3, 'slot6 clear restores initial size 3');
  assert.equal(got(31), 0, 'slot6 clear zeroes element 1');
  assert.equal(got(32), 4, 'slot1 clear restores initial size 4');
  assert.equal(got(33), 0, 'slot1 clear zeroes element 0');
  assert.equal(got(34), 13, 'slot1 element 3 stores after clear');
  assert.equal(got(35), 0, 'slot4 clear zeroes element 2');
  assert.equal(got(36), 5, 'slot8 clear restores initial size 5');
  assert.equal(got(37), 888, 'slot8 element 4 stores after clear');
  assert.equal(got(38), 0, 'slot12 unset element 0 reads 0 (set-list wrote 1..2)');
  assert.equal(got(39), 120, 'slot12 element 0 round-trips before overwrite');
  assert.equal(got(40), 122, 'slot12 element 2 round-trips');
  assert.equal(got(41), 0, 'slot12 element at size is OOB and reads 0');
  assert.equal(got(42), 0, 'slot12 negative element reads 0');
  assert.equal(got(43), 1212, 'slot12 element 0 overwrite wins');
});

// --- Declared strlist commands (form 21) -------------------------------------

test('cmd:83.2097152001.3 cmd:83.2097152004.3 cmd:83.2097152004.4 cmd:83.2097152005.3 cmd:83.2097152005.-1.*.3 cmd:83.2097152006.1 cmd:83.2097152006.3 cmd:83.2097152007.-1.*.6 cmd:83.2097152007.1 cmd:83.2097152008.1 cmd:83.2097152008.4 cmd:83.2097152009.1 cmd:83.2097152010.1 cmd:83.2097152011.1 cmd:83.2097152012.1 prop:83.2097152012.-1.* declared strlist clear/get_size/invalid member1 + element mid/cnt + slot12 elements', async () => {
  const strings = [
    'Hello World',
    'abcdef',
    'keep9',
    'keep12',
    'nope',
    'edge8',
    'back1',
    'back6',
    'twelve0',
    'twelve2',
    'twelve0b',
    '42x',
  ];
  const at = (s) => strings.indexOf(s);
  const b = makeBuilder();
  // Slots 0..12 strlists; sizes P1=4,P4=5,P5=4,P6=3,P7=4,P8=5,P9=2,P12=3.
  const forms = Array.from({length: 13}, () => 21);
  b.declSlots(forms, {
    0: 3,
    1: 4,
    2: 2,
    3: 3,
    4: 5,
    5: 4,
    6: 3,
    7: 4,
    8: 5,
    9: 2,
    10: 3,
    11: 4,
    12: 3,
  });
  const getSize = (slot, path) => b.execInto(slot, path, [], [], 10);
  const resize = (path, size) => b.execVoid(path, vmPushInt(size), [10]);
  const clear = (path) => b.execVoid(path, [], []);
  const readElemS = (slot, path) => b.readInto(slot, [83, ...path], 20);
  // Slot 5 element mid (member 3 on the element string, via 0x55e150 at
  // 0x55e052 after the bound element leaf at 0x55e03e).
  b.assignStr([83, 2097152005, -1, 1], at('Hello World'));
  b.execInto(0, [83, 2097152005, -1, 1, 3], [...vmPushInt(6), ...vmPushInt(5)], [10, 10], 20);
  b.execInto(1, [83, 2097152005, -1, 1, 3], [...vmPushInt(-2), ...vmPushInt(4)], [10, 10], 20);
  b.assignStr([83, 2097152005, -1, 2], at('abcdef'));
  b.execInto(2, [83, 2097152005, -1, 2, 3], vmPushInt(2), [10], 20);
  // Slot 7 element cnt (member 6 on the element string).
  b.assignStr([83, 2097152007, -1, 0], at('Hello World'));
  b.execInto(3, [83, 2097152007, -1, 0, 6], [], [], 10);
  b.assignStr([83, 2097152007, -1, 3], at('abcdef'));
  b.execInto(4, [83, 2097152007, -1, 3, 6], [], [], 10);
  b.execInto(5, [83, 2097152007, -1, 1, 6], [], [], 10);
  // Member 3 clear on slots 1/4/5/6 restores the initial size
  // (clear leaf 0x560f70, initial size at +0xb0).
  b.assignStr([83, 2097152001, -1, 0], at('Hello World'));
  resize([83, 2097152001, 2], 1);
  clear([83, 2097152001, 3]);
  readElemS(6, [2097152001, -1, 0]);
  getSize(7, [83, 2097152001, 4]);
  b.assignStr([83, 2097152001, -1, 3], at('back1'));
  readElemS(8, [2097152001, -1, 3]);
  b.assignStr([83, 2097152004, -1, 4], at('Hello World'));
  clear([83, 2097152004, 3]);
  readElemS(9, [2097152004, -1, 4]);
  getSize(10, [83, 2097152004, 4]);
  b.assignStr([83, 2097152005, -1, 1], at('Hello World'));
  clear([83, 2097152005, 3]);
  readElemS(11, [2097152005, -1, 1]);
  b.assignStr([83, 2097152006, -1, 2], at('Hello World'));
  resize([83, 2097152006, 2], 2);
  readElemS(12, [2097152006, -1, 2]);
  clear([83, 2097152006, 3]);
  b.assignStr([83, 2097152006, -1, 2], at('back6'));
  readElemS(13, [2097152006, -1, 2]);
  // Member 4 get_size on slot 8 tracks resize; clear (member 3 on slot 8
  // is already covered by the routing above, slot 8 uses member 4 here).
  getSize(14, [83, 2097152008, 4]);
  b.assignStr([83, 2097152008, -1, 2], at('edge8'));
  resize([83, 2097152008, 2], 2);
  getSize(15, [83, 2097152008, 4]);
  // Slot 8 shrink-then-regrow boundary element is fresh.
  resize([83, 2097152008, 2], 5);
  readElemS(16, [2097152008, -1, 2]);
  // Member 1 invalid on slots 6..12: returns 0, stores nothing, and
  // never reaches the host command service.
  b.assignStr([83, 2097152009, -1, 0], at('keep9'));
  b.assignStr([83, 2097152012, -1, 0], at('keep12'));
  const invalidSlots = [
    [2097152006, 17],
    [2097152007, 18],
    [2097152008, 19],
    [2097152009, 20],
    [2097152010, 21],
    [2097152011, 22],
    [2097152012, 23],
  ];
  for (const [slotCode, outSlot] of invalidSlots) {
    b.execInto(
      outSlot,
      [83, slotCode, 1],
      [...vmPushInt(0), ...vmPushStr(at('nope'))],
      [10, 20],
      10,
    );
  }
  readElemS(24, [2097152009, -1, 0]);
  readElemS(25, [2097152012, -1, 0]);
  // Slot 12 element properties (prop:83.2097152012.-1.*) on the strlist form.
  readElemS(26, [2097152012, -1, 1]);
  b.assignStr([83, 2097152012, -1, 0], at('twelve0'));
  b.assignStr([83, 2097152012, -1, 2], at('twelve2'));
  b.assignStr([83, 2097152012, -1, 3], at('nope'));
  b.assignStr([83, 2097152012, -1, -1], at('nope'));
  readElemS(27, [2097152012, -1, 0]);
  readElemS(28, [2097152012, -1, 2]);
  readElemS(29, [2097152012, -1, 3]);
  readElemS(30, [2097152012, -1, -1]);
  b.assignStr([83, 2097152012, -1, 0], at('twelve0b'));
  readElemS(31, [2097152012, -1, 0]);
  b.code.push(0x16);
  const scene = vmScene('test', b.code, strings);
  const {vm, props, commandPaths} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  const got = (s) => props.get(b.out(s));
  assert.equal(got(0), 'World', 'slot5 element 1 mid(6,5)');
  assert.equal(got(1), 'He', 'slot5 element 1 mid(-2,4) raw-start end 2');
  assert.equal(got(2), 'cdef', 'slot5 element 2 mid(2) single-arg');
  assert.equal(got(3), 11, 'slot7 element 0 cnt');
  assert.equal(got(4), 6, 'slot7 element 3 cnt');
  assert.equal(got(5), 0, 'slot7 unset element 1 cnt is 0');
  assert.equal(got(6), '', 'slot1 clear zeroes element 0');
  assert.equal(got(7), 4, 'slot1 clear restores initial size 4');
  assert.equal(got(8), 'back1', 'slot1 element 3 stores after clear');
  assert.equal(got(9), '', 'slot4 clear zeroes element 4');
  assert.equal(got(10), 5, 'slot4 get_size initial 5');
  assert.equal(got(11), '', 'slot5 clear zeroes element 1');
  assert.equal(got(12), '', 'slot6 element 2 OOB after shrink to 2');
  assert.equal(got(13), 'back6', 'slot6 element 2 stores after clear restores size 3');
  assert.equal(got(14), 5, 'slot8 get_size initial 5');
  assert.equal(got(15), 2, 'slot8 get_size after resize to 2');
  assert.equal(got(16), '', 'slot8 element 2 fresh after shrink+regrow');
  for (const s of [17, 18, 19, 20, 21, 22, 23])
    assert.equal(got(s), 0, `strlist member 1 slot out ${s} returns 0`);
  assert.equal(got(24), 'keep9', 'slot9 element unchanged by invalid member 1');
  assert.equal(
    got(25),
    'keep12',
    'slot12 element unchanged by invalid member 1 (pre-prop section)',
  );
  assert.equal(got(26), '', 'slot12 element 1 unset before prop section reads empty');
  assert.equal(got(27), 'twelve0', 'slot12 element 0 round-trips before overwrite');
  assert.equal(got(28), 'twelve2', 'slot12 element 2 round-trips');
  assert.equal(got(29), '', 'slot12 element at size is OOB and reads empty');
  assert.equal(got(30), '', 'slot12 negative element reads empty');
  assert.equal(got(31), 'twelve0b', 'slot12 element 0 overwrite wins');
  assert.deepEqual(
    commandPaths.filter((p) => p.startsWith('83.')),
    [],
    'strlist member 1 / clear / element ops never fall through to the host command service',
  );
});

// --- cur_call.K element string commands --------------------------------------

test('cmd:83.1.-1.*.4 cmd:83.1.-1.*.5 cur_call.K element right/len with resize bounds', async () => {
  const strings = ['Hello World', 'あいうえお', 'a😀b', '42x'];
  const at = (s) => strings.indexOf(s);
  const b = makeBuilder();
  const execS = (slot, path, argBytes, forms) => b.execInto(slot, path, argBytes, forms, 20);
  const execN = (slot, path, argBytes, forms) => b.execInto(slot, path, argBytes, forms, 10);
  b.assignStr([83, 1, -1, 0], at('Hello World'));
  b.assignStr([83, 1, -1, 1], at('あいうえお'));
  b.assignStr([83, 1, -1, 2], at('a😀b'));
  // Member 4 right (code units) on K elements.
  execS(0, [83, 1, -1, 0, 4], vmPushInt(5), [10]);
  execS(1, [83, 1, -1, 0, 4], vmPushInt(0), [10]);
  execS(2, [83, 1, -1, 0, 4], vmPushInt(99), [10]);
  execS(3, [83, 1, -1, 0, 4], vmPushInt(-2), [10]);
  execS(4, [83, 1, -1, 1, 4], vmPushInt(2), [10]);
  execS(5, [83, 1, -1, 2, 4], vmPushInt(2), [10]);
  // Member 5 len (display columns) on K elements.
  execN(6, [83, 1, -1, 0, 5], [], []);
  execN(7, [83, 1, -1, 1, 5], [], []);
  execN(8, [83, 1, -1, 2, 5], [], []);
  execN(9, [83, 1, -1, 999, 5], [], []);
  execS(10, [83, 1, -1, 999, 4], vmPushInt(3), [10]);
  // Resize K to 2: elements at/past 2 drop; size reports 2.
  b.assignStr([83, 1, -1, 3], at('42x'));
  b.execVoid([83, 1, 2], vmPushInt(2), [10]);
  execN(11, [83, 1, -1, 2, 5], [], []);
  execN(12, [83, 1, -1, 0, 5], [], []);
  b.code.push(0x16);
  const scene = vmScene('test', b.code, strings);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  const got = (s) => props.get(b.out(s));
  assert.equal(got(0), 'World', 'K[0] right(5)');
  assert.equal(got(1), '', 'K[0] right(0)');
  assert.equal(got(2), 'Hello World', 'K[0] right(99) clamps to whole');
  assert.equal(got(3), '', 'K[0] right(-2) reads empty');
  assert.equal(got(4), 'えお', 'K[1] right(2) by code unit');
  assert.equal(got(5), '\uDE00b', 'K[2] right(2) splits the astral pair by code unit');
  assert.equal(got(6), 11, 'K[0] len ASCII');
  assert.equal(got(7), 10, 'K[1] len counts fullwidth as 2 columns');
  assert.equal(got(8), 6, 'K[2] len of a+astral+b is 1+2+2+1');
  assert.equal(got(9), 0, 'OOB K element len reads empty receiver');
  assert.equal(got(10), '', 'OOB K element right reads empty receiver');
  assert.equal(got(11), 0, 'K[2] dropped by resize to 2');
  assert.equal(got(12), 11, 'K[0] retained after resize');
});

// --- Declared slot 33 scalar properties --------------------------------------

test('prop:83.2097152033 declared slot 33 int scalar property round-trip', async () => {
  const b = makeBuilder();
  // 34 declarations in slot order; slot 33 is the last int scalar.
  const forms = Array.from({length: 34}, () => 10);
  b.declSlots(forms);
  b.readInto(0, [83, 2097152033]);
  b.assignInt([83, 2097152033], -33333);
  b.readInto(1, [83, 2097152033]);
  b.assignInt([83, 2097152033], 2147483647);
  b.readInto(2, [83, 2097152033]);
  b.assignInt([83, 2097152033], -2147483648);
  b.readInto(3, [83, 2097152033]);
  b.assignInt([83, 2097152032], 32);
  b.assignInt([83, 2097152000], 1);
  b.readInto(4, [83, 2097152033]);
  b.readInto(5, [83, 2097152032]);
  b.code.push(0x16);
  const scene = vmScene('test', b.code, []);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  const got = (s) => props.get(b.out(s));
  assert.equal(got(0), 0, 'slot 33 int default before store');
  assert.equal(got(1), -33333, 'slot 33 int round-trip');
  assert.equal(got(2), 2147483647, 'slot 33 int max');
  assert.equal(got(3), -2147483648, 'slot 33 int min');
  assert.equal(got(4), -2147483648, 'slot 33 untouched by slot 32/0 writes');
  assert.equal(got(5), 32, 'slot 32 isolation');
});

test('prop:83.2097152033 declared slot 33 string scalar property round-trip', async () => {
  const b = makeBuilder();
  const forms = Array.from({length: 34}, (_, i) => (i === 33 ? 20 : 10));
  b.declSlots(forms);
  b.readInto(0, [83, 2097152033], 20);
  b.assignStr([83, 2097152033], 0);
  b.readInto(1, [83, 2097152033], 20);
  b.assignStr([83, 2097152033], 1);
  b.readInto(2, [83, 2097152033], 20);
  b.assignInt([83, 2097152032], 32);
  b.readInto(3, [83, 2097152033], 20);
  b.code.push(0x16);
  const scene = vmScene('test', b.code, ['thirty-three', '33b']);
  const {vm, props} = makeVm({test: scene}, ['test']);
  await vm.run('test', 0);
  const got = (s) => props.get(b.out(s));
  assert.equal(got(0), '', 'slot 33 string default before store');
  assert.equal(got(1), 'thirty-three', 'slot 33 string round-trip by declaration index');
  assert.equal(got(2), '33b', 'slot 33 string overwrite wins');
  assert.equal(got(3), '33b', 'slot 33 untouched by slot 32 write');
});

// --- Checkpoint / host ownership interactions --------------------------------

test('prop:83.2097152033 prop:83.2097152012.-1.* checkpoint captures slot 33 and slot 12 elements', async () => {
  const buildScene = (name, slot33Value) => {
    const b = makeBuilder();
    const forms = Array.from({length: 34}, (_, i) => (i === 12 ? 11 : 10));
    b.declSlots(forms, {12: 3});
    b.assignInt([83, 2097152033], slot33Value);
    b.assignInt([83, 2097152012, -1, 1], 712);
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
    b.readInto(1, [83, 2097152033]);
    b.readInto(2, [83, 2097152012, -1, 1]);
    b.code.push(0x16);
    return vmScene(name, b.code, []);
  };
  const sceneA = buildScene('mainA', 777);
  const sceneB = buildScene('mainB', 999);
  let saved;
  const first = makeVm({mainA: sceneA, mainB: sceneB}, ['mainA', 'mainB'], {
    command: (command, vm) => {
      if (command.path[0] === 999) saved = vm.checkpoint(0);
      return 0;
    },
  });
  await first.vm.run('mainA', 0);
  assert.ok(saved, 'checkpoint captured at host save point');
  const locals = new Map(saved.frames[0].locals);
  assert.equal(locals.get('83.2097152033'), 777, 'checkpoint slot 33');
  assert.equal(locals.get('83.2097152012.-1.1'), 712, 'checkpoint slot 12 element 1');
  const second = makeVm({mainA: sceneA, mainB: sceneB}, ['mainA', 'mainB'], {
    command: (command, vm) => {
      if (command.path[0] === 999) vm.requestLoad(saved, () => {});
      return 0;
    },
  });
  await second.vm.run('mainB', 0);
  assert.equal(second.props.get('25.-1.1'), 777, 'restored slot 33 read (not B 999)');
  assert.equal(second.props.get('25.-1.2'), 712, 'restored slot 12 element 1');
});

test('cmd:83.2097152006.3 prop:83.2097152033 root 83 is VM-owned: router records unhandled, property service returns undefined', async () => {
  assert.equal(siglusIsBuiltinPropertyRoot(83), false);
  assert.equal(siglusProperty({}, [83, 2097152033], 5), undefined);
  assert.equal(siglusProperty({}, [83, 2097152033]), undefined);
  assert.equal(siglusProperty({}, [83, 2097152012, -1, 0], 7), undefined);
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
      path: [83, 2097152006, 3],
      args: [1, 2],
      named: [],
      scene: 't',
      line: 9,
    }),
    undefined,
    'command router does not claim cur_call paths',
  );
  assert.deepEqual(recorded, [['83.2097152006.3', 't', 9]]);
});
