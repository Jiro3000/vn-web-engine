import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {SiglusVm} from '../dist/engines/siglus/vm.js';
import {decodeG00, G00Image} from '../dist/formats/siglus/g00.js';
import {decodeNwa, decodeOwp, ovkIndex, readOvk} from '../dist/formats/siglus/sound.js';
import {readOmvHeader} from '../dist/formats/siglus/omv-index.js';
import {SiglusDbs} from '../dist/formats/siglus/dbs.js';
import {parseCgTable} from '../dist/formats/siglus/cgtable.js';
import {readGan} from '../dist/formats/siglus/gan.js';
import {readSiglusToneCurves} from '../dist/formats/siglus/tonecurve.js';
import {SiglusScenePack} from '../dist/formats/siglus/scene-pack.js';
import {xorCycle} from '../dist/formats/siglus/compression.js';
import {cgmXor, configXor} from '../dist/formats/siglus/tables.js';

// PE-pinned VM + binary-format contracts for Anemoi SiglusEngine.exe
// 1.1.141.3 (SHA-256 checked before any PE read; the binary is never
// executed). Coverage: the opcode dispatcher leaves at 0x67f335 (unary),
// 0x67f660 (int binary, jump table 0x67f95c / index table 0x67f9ac),
// 0x67f9f0 (string binary, tables 0x67fd10/0x67fd30), 0x67fd50 (gosub
// argument binding) and 0x67fea0..0x68005f (return), the intlist bit
// views in dispatcher 0x55d3d0, and the UTF-16 string dispatcher cases
// at 0x55e284..0x55e88e. Format loaders: G00 0x6f1150/0x6f1420, NWA
// validate 0x734320, OMV 0x6f67f0, DBS 0x5b98b0 (+0x5b9e00/0x5b9eb0 scans),
// CGTABLE 0x689b30/0x689e7c, GAN 0x6924ec, tone curve 0x6b30f0, Scene.pck
// loader 0x6a3ecc. Runtime fixtures below are authored independently of
// game files.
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
  const u16 = (va) => bytes.readUInt16LE(offset(va, 2));
  const byte = (va) => bytes[offset(va, 1)];
  const operand = (at, expected) => {
    const va = u32(at);
    assert.equal(va, expected, 'operand at 0x' + at.toString(16));
    return va;
  };
  const callTarget = (at) => at + 5 + bytes.readInt32LE(offset(at + 1, 4));
  const bodyHash = (va, size) => {
    const start = offset(va, size);
    return createHash('sha256')
      .update(bytes.subarray(start, start + size))
      .digest('hex');
  };
  return {bytes, offset, u32, u16, byte, operand, callTarget, bodyHash};
}

// --- PE pins (raw x86, verified with objdump -d --x86-asm-syntax=intel) ---

test(
  'Anemoi int binary leaf 0x67f660: jump/index tables, shifts and div-zero strings',
  {skip: optional},
  () => {
    const {byte, operand, u32, bodyHash} = openAnemoi();
    assert.equal(byte(0x67f6bb), 0x35, 'cmp eax,0x35 unsigned bound at 0x67f6b9');
    const table = operand(0x67f6cc, 0x67f95c);
    assert.equal(u32(0x67f6c5), 0x67f9ac, 'movzx index table base at 0x67f6c2');
    // Index byte table 0x67f9ac maps op-1 -> slot; slot 19 is the epilogue
    // no-push exit at 0x67f93f for every unlisted opcode.
    const idx = new Map([
      [1, 0],
      [2, 1],
      [3, 2],
      [4, 3],
      [5, 4],
      [16, 5],
      [17, 6],
      [18, 7],
      [19, 8],
      [20, 9],
      [21, 10],
      [32, 11],
      [33, 12],
      [49, 13],
      [50, 14],
      [51, 15],
      [52, 16],
      [53, 17],
      [54, 18],
    ]);
    const targets = new Map([
      [1, 0x67f6d0],
      [2, 0x67f6dd],
      [3, 0x67f6eb],
      [4, 0x67f7fc],
      [5, 0x67f848],
      [16, 0x67f6fa],
      [17, 0x67f70b],
      [18, 0x67f71c],
      [19, 0x67f72d],
      [20, 0x67f73e],
      [21, 0x67f74f],
      [32, 0x67f760],
      [33, 0x67f77f],
      [49, 0x67f7a2],
      [50, 0x67f7b0],
      [51, 0x67f7be],
      [52, 0x67f7cc],
      [53, 0x67f7dc],
      [54, 0x67f7ec],
    ]);
    for (const [op, slot] of idx) {
      assert.equal(byte(0x67f9ac + op - 1), slot, `index byte for op ${op}`);
      operand(table + slot * 4, targets.get(op));
    }
    assert.equal(byte(0x67f9ac + 5), 19, 'op 6 maps to epilogue slot 19');
    operand(table + 19 * 4, 0x67f93f);
    // Shifts use cl (count masked to 5 bits by the CPU): shl/sar/shr edx,cl.
    assert.deepEqual([byte(0x67f7ce), byte(0x67f7cf)], [0xd3, 0xe2], 'shl edx,cl 0x67f7ce');
    assert.deepEqual([byte(0x67f7de), byte(0x67f7df)], [0xd3, 0xfa], 'sar edx,cl 0x67f7de');
    assert.deepEqual([byte(0x67f7ee), byte(0x67f7ef)], [0xd3, 0xea], 'shr edx,cl 0x67f7ee');
    // Zero-divisor logs push 0xa73630 (div) / 0xa73650 (mod) at severity 6.
    operand(0x67f801, 0xa73630);
    operand(0x67f84d, 0xa73650);
    assert.equal(byte(0x67f81b), 6, 'push 6 severity at 0x67f81a');
    assert.equal(
      bodyHash(0x67f660, 0x2fa),
      '50bd400d5a6ece0eac4ceb70630dd61e5efc2d2031201406712279e42ae68985',
    );
  },
);

test(
  'Anemoi unary leaf 0x67f397: form gate, identity at 0x67f335, neg/not',
  {skip: optional},
  () => {
    const {bytes, offset, byte, bodyHash} = openAnemoi();
    assert.equal(byte(0x67f3b3), 0x0a, 'cmp ecx,0xa form gate at 0x67f3b1');
    const jne = 0x67f3ba + bytes.readInt32LE(offset(0x67f3b6, 4));
    assert.equal(jne, 0x67f5ae, 'form mismatch exits untouched before any pop');
    const je = 0x67f3d1 + bytes.readInt32LE(offset(0x67f3cb + 2, 4));
    assert.equal(je, 0x67f335, 'subop 1 jumps to the identity re-push at 0x67f335');
    assert.equal(byte(0x67f335), 0xe8, 'identity leaf calls the int push at 0x67f335');
    assert.deepEqual([byte(0x67f3eb), byte(0x67f3ec)], [0xf7, 0xd9], 'neg ecx at 0x67f3eb');
    assert.deepEqual([byte(0x67f3df), byte(0x67f3e0)], [0xf7, 0xd1], 'not ecx at 0x67f3df');
    assert.equal(
      bodyHash(0x67f397, 0x60),
      'b1a40513505872bd3be8893ed5b81acf834ba222912bfafab476ef2fa749cc6b',
    );
  },
);

test(
  'Anemoi string binary leaf 0x67f9f0: bound, tables, ASCII fold calls',
  {skip: optional},
  () => {
    const {byte, operand, callTarget, bodyHash} = openAnemoi();
    assert.equal(byte(0x67fa80), 0x14, 'cmp eax,0x14 bound at 0x67fa7e');
    const table = operand(0x67fa91, 0x67fd10);
    const targets = [
      0x67fa95, // op 1 concat
      0x67faba, // op 16 ==
      0x67faf6, // op 17 !=
      0x67fb32, // op 18 >
      0x67fbb6, // op 19 >=
      0x67fc25, // op 20 <
      0x67fc5e, // op 21 <=
    ];
    for (const [i, target] of targets.entries()) {
      assert.equal(byte(0x67fd30 + [0, 15, 16, 17, 18, 19, 20][i]), i, `str index byte slot ${i}`);
      operand(table + i * 4, target);
    }
    assert.equal(byte(0x67fd30 + 1), 7, 'op 2 maps to the epilogue slot 7');
    operand(table + 7 * 4, 0x67fce4);
    assert.equal(callTarget(0x67fac9), 0x6bbaf0, 'eq path folds lhs via 0x6bbaf0');
    assert.equal(callTarget(0x67fae1), 0x6bbaf0, 'eq path folds rhs via 0x6bbaf0');
    assert.equal(
      bodyHash(0x67f9f0, 0x320),
      '7730450e62125274699d87cf68d205614bc373e78597480422cbff6897c8d3e7',
    );
  },
);

test('Anemoi gosub binding 0x67fd50 and return 0x67fea0 type checks', {skip: optional}, () => {
  const {byte, operand, callTarget, bodyHash} = openAnemoi();
  assert.equal(byte(0x67fe2f), 0x0a, 'cmp type,0xa at 0x67fe2b binds ints');
  assert.equal(byte(0x67fe52), 0x43, 'inc ebx int slot counter at 0x67fe52');
  assert.equal(byte(0x67fe64), 0x14, 'cmp type,0x14 at 0x67fe61 binds strings');
  assert.equal(byte(0x67fe87), 0x47, 'inc edi string slot counter at 0x67fe87');
  assert.equal(callTarget(0x67fe41), 0x560da0, 'int bind leaf 0x560da0');
  assert.equal(callTarget(0x67fe70), 0x5610b0, 'string bind leaf 0x5610b0');
  assert.equal(
    bodyHash(0x67fd50, 0x50),
    '00a4e35fab397d53bef0ae6c106c6edc26cf48ca24137a32650983e9aacb2f9f',
  );
  assert.equal(byte(0x67ffba), 0x0a, 'expected retform cmp 0xa at 0x67ffb8');
  assert.equal(byte(0x67ffbf), 0x01, 'arg count cmp esi,1 at 0x67ffbd');
  assert.equal(byte(0x67fff0), 0x14, 'expected retform cmp 0x14 at 0x67ffee');
  operand(0x680015, 0xa500a0);
  assert.equal(
    bodyHash(0x67fea0, 0xbf),
    'feaf93fc90947594ad615d9f1a4d4790055b041a3650a2a392a0738e0e9220ca',
  );
});

test('Anemoi intlist dispatcher 0x55d3d0 bit widths and get_size shifts', {skip: optional}, () => {
  const {byte, u32, bodyHash} = openAnemoi();
  const widths = [
    [3, 0x55d587, 0x55d598, 1],
    [4, 0x55d5a9, 0x55d5ba, 2],
    [5, 0x55d5cb, 0x55d5dc, 4],
    [7, 0x55d5ed, 0x55d5fe, 8],
    [6, 0x55d60f, 0x55d620, 0x10],
  ];
  for (const [member, cmpAt, immAt, width] of widths) {
    assert.equal(byte(cmpAt + 2), member, `cmp eax,${member} at 0x${cmpAt.toString(16)}`);
    assert.equal(u32(immAt), width, `mov edx,${width} bit width`);
  }
  assert.equal(byte(0x55d68e + 2), 5, 'shl ecx,5 (1-bit get_size) at 0x55d68e');
  assert.equal(byte(0x55d6aa + 2), 4, 'shl ecx,4 (2-bit get_size) at 0x55d6aa');
  assert.equal(byte(0x55d6c6 + 2), 3, 'shl ecx,3 (4-bit get_size) at 0x55d6c6');
  assert.equal(
    bodyHash(0x55d587, 0xaa),
    'e9731c965414b9213e384bb2f9ca701f7b9eab9a1a3cf0928117782a092a7f4b',
  );
  assert.equal(
    bodyHash(0x55d3d0, 0x60),
    '288327310639b2d55febb9a4bcc48a48dfdbd9a4346c43516e98334099f2181f',
  );
});

test('Anemoi UTF-16 string dispatcher width loop and case blocks', {skip: optional}, () => {
  const {byte, callTarget, bodyHash} = openAnemoi();
  assert.equal(callTarget(0x55e28a), 0x563140, 'width table leaf 0x563140');
  assert.equal(byte(0x55e29a), 0x01, 'cmp byte width==1 at 0x55e297 (len)');
  assert.equal(byte(0x55e36e), 0x01, 'cmp byte width==1 at 0x55e36b (left_len)');
  assert.equal(byte(0x55e691), 0x7f, 'jg limit exit at 0x55e691 (mid_len)');
  assert.equal(byte(0x55e701), 0x0c, 'add eax,0xc needle slot at 0x55e6ff (find)');
  assert.equal(byte(0x55e7ff), 0x7d, 'jge out-of-bounds at 0x55e7ff (get_code)');
  assert.equal(callTarget(0x55e827), 0x6bb960, 'tonum wrapper 0x6bb960 at 0x55e827');
  assert.equal(
    bodyHash(0x55e30c, 0x9b),
    '655c9a2b5b93495eee02622aac53e87a475db462c41fe4f2f202188c98196f97',
  );
  assert.equal(
    bodyHash(0x55e5fa, 0xdf),
    '0571469cf6fc66dff6a5e5c5c65d2b2dc2937cc828503b4c1d66e2f6247e2b1b',
  );
  assert.equal(
    bodyHash(0x55e6d9, 0x63),
    '505bcc1a3217718cdeb2d6a749d2f979b229b3f08867dde38e3738012c9de796',
  );
  assert.equal(
    bodyHash(0x55e7f1, 0x44),
    '43c5b62f8d07efb349a5b775b52b707da6ca34de30724771ff5a5d584afe3c32',
  );
});

test(
  'Anemoi format loader bodies: g00, nwa, omv, dbs, cgtable, gan, tone, scene',
  {skip: optional},
  () => {
    const {byte, u32, u16, bodyHash} = openAnemoi();
    const pins = [
      [0x6f1150, 0x118, '53198e60f2e688fb689c118e0c75164e08d2082fc21899752bb219cbd42c9a3f'],
      [0x6f1420, 0x109, '6ee91478e754a9ad04be0ca5be1867fe5900a56815ad47c965d5428e40e93b53'],
      [0x734320, 0x33, 'e69182beb69e8567f7da7b4c61492fedee2aaf23a41c9cb11047559a62f38aef'],
      [0x6f67f0, 0x86b, 'e8d7c708408ae9b28cf7470abc3efb08088de70ff6a96b73fbfeae022befaec1'],
      [0x5b98b0, 0x100, '23ca9ee434134c1da9c8aefa4eb30ec41661cccdff3c78cc4c99c66e8081d739'],
      [0x689b30, 0x323, '5618f1f2eed0b83eeb47de400c594a0394cca47ce6c8ff34d4008973ae935781'],
      [0x689e7c, 0x62f, '60744e2a631d978e879076ea8151dbf202151d3c0cce4779ff9c06037e089af9'],
      [0x6924ec, 0x3d5, 'cc2861cbbdab08bec95ed2203c2e96c6bd4e307f28932eaa46d0de4329f3fe47'],
      [0x6b30f0, 0x2a6, 'ed4a7d176633fb84dc48713040222a44809835e1bbca619996d58a7ca95a5c77'],
      [0x6a3ecc, 0x400, '4763841791ed92978e6c0913a52c3ebc9a6ca3387dcdacefb7d399a49c48900d'],
    ];
    for (const [va, size, hash] of pins)
      assert.equal(bodyHash(va, size), hash, `body 0x${va.toString(16)}`);
    // OMV header word 257 checked as two byte compares against 1 (0x6f6930/0x6f693a).
    assert.equal(u32(0x6f6930), 0x011c7f80, 'cmp byte [edi+0x1c],1 at 0x6f6930');
    assert.equal(u32(0x6f693a), 0x011d7f80, 'cmp byte [edi+0x1d],1 at 0x6f693a');
    // Tone-curve count guard compares the signed dword at file+4 against 0x100.
    assert.equal(u16(0x6b31a1), 0x100, 'cmp dword [esi+4],0x100 count bound at 0x6b319e');
    // GAN signed sequence count: test eax,eax / jle at 0x69269f..0x6926a1.
    assert.deepEqual([byte(0x69269f), byte(0x6926a0)], [0x85, 0xc0], 'test eax,eax at 0x69269f');
    assert.deepEqual([byte(0x6926a1), byte(0x6926a2)], [0x0f, 0x8e], 'jle skip at 0x6926a1');
    // Scene.pck loader signed gates: size test/jle 0x6a40f3, word22 cmp/jle 0x6a411a.
    assert.deepEqual(
      [byte(0x6a40f3), byte(0x6a40f4), byte(0x6a40f5)],
      [0x85, 0xff, 0x0f],
      'test edi,edi/jle',
    );
    assert.equal(u32(0x6a411a), 0x00587983, 'cmp dword [ecx+0x58],0 at 0x6a411a');
    assert.deepEqual([byte(0x6a4124), byte(0x6a4125)], [0x0f, 0x8e], 'jle raw branch at 0x6a4124');
  },
);

// --- VM bytecode helpers (mirroring tests/siglus-vm-formats-parity.test.mjs) ---
const word = (value) => [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, value >>> 24];
const push = (form, value) => [2, ...word(form), ...word(value)];
const int = (value) => push(10, value);
const str = (index) => push(20, index);
const local = (list, index) => [8, ...int(83), ...int(list), ...int(-1), ...int(index), 5];
const args = (...forms) => [...word(forms.length), ...forms.toReversed().flatMap(word)];
const call = (...forms) => [48, ...word(0), ...args(...forms), ...word(0), ...word(10)];
const discard = [3, ...word(10)];
const bin = (form1, form2, op) => [34, ...word(form1), ...word(form2), op];
const unary = (op) => [33, ...word(10), op];

function makeVm(code, labels, onCommand, strings = []) {
  const scene = {
    name: 'main',
    code: Uint8Array.from(code),
    strings,
    labels,
    entries: [0],
    properties: [],
    commands: [],
    commandNames: [],
  };
  const pack = {scene: () => scene, commandNames: [], commandScenes: [], sceneNames: ['main']};
  return new SiglusVm(
    pack,
    {command: onCommand, property() {}, message() {}, trace() {}},
    new AbortController().signal,
  );
}

test('VM int binary wraps add/sub and truncates div toward zero (0x67f6d0/0x67f83a)', async () => {
  const capture = [];
  const body = [
    8,
    ...int(60),
    ...int(2147483647),
    ...int(1),
    ...bin(10, 10, 1),
    ...int(-2147483648),
    ...int(1),
    ...bin(10, 10, 2),
    ...int(-7),
    ...int(2),
    ...bin(10, 10, 4),
    ...int(7),
    ...int(2),
    ...bin(10, 10, 4),
    ...int(-7),
    ...int(2),
    ...bin(10, 10, 5),
    ...int(7),
    ...int(0),
    ...bin(10, 10, 4),
    ...call(10, 10, 10, 10, 10, 10),
    ...discard,
    22,
  ];
  await makeVm(body, [0], ({args}) => {
    capture.push(args);
    return 0;
  }).run('main');
  assert.deepEqual(capture, [
    [
      -2147483648, // add wraps int32
      2147483647, // sub wraps int32
      -3, // idiv truncates toward zero
      3,
      -1, // idiv remainder keeps the dividend sign
      0, // zero divisor pushes 0 (0x67f800 log path)
    ],
  ]);
});

test('VM shifts mask the count to 5 bits (shl/sar/shr edx,cl 0x67f7ce)', async () => {
  const capture = [];
  const body = [
    8,
    ...int(60),
    ...int(1),
    ...int(32),
    ...bin(10, 10, 52),
    ...int(-8),
    ...int(1),
    ...bin(10, 10, 53),
    ...int(-2147483648),
    ...int(4),
    ...bin(10, 10, 54),
    ...call(10, 10, 10),
    ...discard,
    22,
  ];
  await makeVm(body, [0], ({args}) => {
    capture.push(args);
    return 0;
  }).run('main');
  assert.deepEqual(capture, [[1, -4, 134217728]]);
});

test('VM comparisons/logic/bitops are strict signed 32-bit (0x67f6fa..0x67f7be)', async () => {
  const capture = [];
  const run = (op, a, b) => [...int(a), ...int(b), ...bin(10, 10, op)];
  const body = [
    8,
    ...int(60),
    ...run(18, 5, 5), // > is strict: equal operands give 0 (setg 0x67f71c)
    ...run(19, 5, 5), // >= gives 1 (setge 0x67f72d)
    ...run(16, -1, -1),
    ...run(32, 1, 0), // logical AND (0x67f760)
    ...run(33, 0, 0), // logical OR (0x67f77f)
    ...run(49, 12, 10), // bitwise AND (0x67f7a2)
    ...run(50, 12, 10), // bitwise OR (0x67f7b0)
    ...run(51, 12, 10), // bitwise XOR (0x67f7be)
    ...call(10, 10, 10, 10, 10, 10, 10, 10),
    ...discard,
    22,
  ];
  await makeVm(body, [0], ({args}) => {
    capture.push(args);
    return 0;
  }).run('main');
  assert.deepEqual(capture, [[0, 1, 1, 0, 0, 8, 14, 6]]);
});

test('VM unary neg/not and string binary fold/concat/repeat (0x67f3df, 0x67f9f0)', async () => {
  const capture = [];
  const body = [
    8,
    ...int(60),
    ...int(5),
    ...unary(48),
    ...int(5),
    ...unary(2),
    ...int(-2147483648),
    ...unary(2),
    ...str(0),
    ...str(1),
    ...bin(20, 20, 16),
    ...str(0),
    ...str(2),
    ...bin(20, 20, 1),
    ...str(3),
    ...int(3),
    ...bin(20, 10, 3),
    ...call(10, 10, 10, 10, 20, 20),
    ...discard,
    22,
  ];
  const vm = makeVm(
    body,
    [0],
    ({args}) => {
      capture.push(args);
      return 0;
    },
    ['AbC', 'aBc', '!', 'ab'],
  );
  await vm.run('main');
  assert.deepEqual(capture, [
    [
      -6, // not 5
      -5, // neg 5
      -2147483648, // neg wraps INT32_MIN (neg 0x67f3eb)
      1, // 'AbC' == 'aBc' after ASCII fold 0x6bbaf0
      'AbC!',
      'ababab',
    ],
  ]);
});

test('VM gosub binds interleaved int/str args to separate L/K slots (0x67fd50)', async () => {
  const capture = [];
  const caller = [
    8,
    ...int(11),
    ...str(0),
    ...int(22),
    19,
    ...word(0),
    ...args(10, 20, 10),
    ...discard,
    22,
  ];
  const callee = [
    8,
    ...int(61),
    ...local(0, 0),
    ...local(0, 1),
    ...local(1, 0),
    ...call(10, 10, 20),
    ...discard,
    22,
  ];
  const vm = makeVm(
    [...caller, ...callee],
    [caller.length],
    ({args}) => {
      capture.push(args);
      return 0;
    },
    ['s0'],
  );
  await vm.run('main');
  assert.deepEqual(capture, [[11, 22, 's0']]);
});

test('VM CD_RETURN (op 22) from a string gosub pushes the empty string (0x67fea0)', async () => {
  const capture = [];
  const caller = [8, ...int(62), 20, ...word(0), ...args(), ...call(10), ...discard, 22];
  const vm = makeVm([...caller, 22], [caller.length], ({args}) => {
    capture.push(args);
    return 0;
  });
  await vm.run('main');
  assert.deepEqual(capture, [['']]);
});

test('VM intlist bit16 view reads/writes the shared word (0x55d587..0x55d629)', async () => {
  const capture = [];
  const assign = (path, value) => [
    8,
    ...path.flatMap(int),
    ...int(value),
    32,
    ...word(0),
    ...word(10),
    ...word(0),
  ];
  const read = (path) => [8, ...path.flatMap(int), 5];
  const body = [
    8,
    ...int(60),
    ...assign([25, -1, 2], 0x1234),
    ...read([25, 6, -1, 4]),
    ...assign([25, 6, -1, 4], 0x1ffff),
    ...read([25, -1, 2]),
    ...assign([25, -1, 0], 0xabcd),
    ...read([25, 5, -1, 0x40000000]),
    ...call(10, 10, 10),
    ...discard,
    22,
  ];
  await makeVm(body, [0], ({args}) => {
    capture.push(args);
    return 0;
  }).run('main');
  assert.deepEqual(capture, [
    [
      0x1234, // bit16 idx 4 -> word 2, shift 0, mask 0xffff
      0xffff, // setter masks the value to 16 bits
      13, // bit4 idx 0x40000000: imul wraps bitPos to 0 -> word 0 low nibble
    ],
  ]);
});

test('VM string commands: tonum/get_code/left/mid/right/width/fold (0x55e284..0x55e835)', () => {
  const sc = (receiver, member, args) => SiglusVm.prototype.stringCommand(receiver, member, args);
  assert.equal(sc('-42xy', 12, []), -42, 'tonum sign + digit prefix (0x6bd940)');
  assert.equal(sc('+7', 12, []), 7);
  assert.equal(sc(' 7', 12, []), 0, 'tonum never skips leading space');
  assert.equal(sc('2147483648', 12, []), -2147483648, 'tonum wraps int32');
  assert.equal(sc('9999999999', 12, []), 1410065407, 'tonum wraps mod 2^32');
  assert.equal(sc('abc', 13, [0]), 97, 'get_code first unit');
  assert.equal(sc('abc', 13, [2]), 99);
  assert.equal(sc('abc', 13, [3]), -1, 'get_code at length is -1');
  assert.equal(sc('abc', 13, [-1]), -1, 'get_code negative is -1');
  assert.equal(sc('abc', 13, [4294967297]), 98, 'get_code index coerces int32');
  assert.equal(sc('abcdef', 2, [-1]), '', 'left clamps negative count to 0');
  assert.equal(sc('abcdef', 2, [3]), 'abc');
  assert.equal(sc('abcdef', 3, [2]), 'cdef', 'mid without length runs to the end');
  assert.equal(sc('abcdef', 3, [-2, 4]), 'ab', 'mid end uses the raw signed start');
  assert.equal(sc('abcdef', 3, [2, -1]), '', 'mid with negative length is empty');
  assert.equal(sc('abcdef', 4, [2]), 'ef', 'right keeps the last columns');
  assert.equal(sc('abcdef', 4, [99]), 'abcdef', 'right clamps overshoot to the whole string');
  assert.equal(sc('a\uFF71\u3042', 5, []), 4, 'len: ASCII 1 + halfwidth kana 1 + fullwidth 2');
  assert.equal(sc('\uFF71', 5, []), 1, 'halfwidth kana U+FF71 is one column');
  assert.equal(sc('\uFF21\uFF22C', 1, []), '\uFF21\uFF22c', 'lower folds ASCII A-Z only');
  assert.equal(sc('\uFF41\uFF42c', 0, []), '\uFF41\uFF42C', 'upper folds ASCII a-z only');
  assert.equal(sc('aBc', 10, ['B']), 1, 'find folds both sides');
  assert.equal(sc('abc', 11, ['']), 3, 'search_last empty needle is the length');
});

// --- binary format fixtures ---

function packLz(data, orgSize = data.length) {
  const payload = [];
  for (let offset = 0; offset < data.length; offset += 8) {
    const group = data.subarray(offset, offset + 8);
    let flags = 0;
    group.forEach((byte, i) => {
      flags |= 1 << i;
    });
    payload.push(flags, ...group);
  }
  const out = new Uint8Array(8 + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.length, true);
  view.setUint32(4, orgSize, true);
  out.set(payload, 8);
  return out;
}

function utf16le(text) {
  const out = new Uint8Array(text.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < text.length; i++) view.setUint16(i * 2, text.charCodeAt(i), true);
  return out;
}

function memorySource(bytes) {
  return {
    size: bytes.length,
    async read(offset, length) {
      return bytes.subarray(offset, offset + length).slice();
    },
  };
}

test('G00 unknown types are empty and signed Type-2 count clamps (0x6f1150 chain)', () => {
  const unknown = decodeG00(Uint8Array.from([4, 1, 0, 1, 0, 0]));
  assert.deepEqual([unknown.type, unknown.count, unknown.data.length], [4, 0, 0]);
  const negative = new Uint8Array(17);
  negative[0] = 2;
  const view = new DataView(negative.buffer);
  view.setUint16(1, 4, true);
  view.setUint16(3, 4, true);
  view.setInt32(5, -1, true);
  view.setUint32(9, 8, true);
  const resource = decodeG00(negative);
  assert.deepEqual([resource.type, resource.count, resource.data.length], [2, 0, 0]);
});

test('G00 Type 1 palette stride and Type 0 trailing padding (0x6f1420)', () => {
  const palette = new Uint8Array(14);
  const pv = new DataView(palette.buffer);
  pv.setUint16(0, 2, true);
  pv.setUint32(2, 0x11223344, true);
  pv.setUint32(6, 0x55667788, true);
  palette.set([1, 0, 1, 0], 10);
  const frame = new G00Image({type: 1, width: 2, height: 2, count: 1, data: palette}).frame(0);
  const words = Array.from({length: 4}, (_, i) =>
    new DataView(frame.bgra.buffer, frame.bgra.byteOffset).getUint32(i * 4, true),
  );
  assert.deepEqual(words, [0x55667788, 0x11223344, 0x55667788, 0x11223344]);

  const padded = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 99, 99, 99, 99]);
  const type0 = new G00Image({type: 0, width: 2, height: 1, count: 1, data: padded}).frame(0);
  assert.deepEqual(type0.bgra, Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]));
});

test('sound OWP/OVK round-trips and signed count gates (0x6119e3 search)', async () => {
  const plain = Uint8Array.from([0x4f, 0x67, 0x67, 0x53, 1, 2, 3]);
  const encoded = plain.map((byte) => byte ^ 0xaa);
  assert.deepEqual(decodeOwp(encoded.slice()), plain);

  const table = new Uint8Array(4 + 32);
  const tv = new DataView(table.buffer);
  tv.setInt32(0, 2, true);
  tv.setUint32(4, 100, true); // size
  tv.setUint32(8, 1000, true); // offset
  tv.setUint32(12, 7, true); // id
  tv.setUint32(20, 200, true);
  tv.setUint32(24, 2000, true);
  tv.setUint32(28, 7, true);
  const index = await ovkIndex(memorySource(table));
  assert.deepEqual(index.get(7), {offset: 1000, size: 100}, 'first duplicate id wins');

  const negative = Uint8Array.from([0xff, 0xff, 0xff, 0xff]);
  assert.equal((await ovkIndex(memorySource(negative))).size, 0, 'signed -1 count is empty');

  const entryBytes = plain.map((byte) => byte ^ 0x55);
  const round = await readOvk(memorySource(entryBytes), {offset: 0, size: 7});
  assert.deepEqual(round, plain);
});

test('NWA level -1 PCM paths: 8-bit unsigned scale and 16-bit passthrough (0x7343cc)', () => {
  const header = new Uint8Array(44 + 3);
  const hv = new DataView(header.buffer);
  hv.setUint16(0, 1, true);
  hv.setUint16(2, 8, true);
  hv.setUint32(4, 8000, true);
  hv.setInt32(8, -1, true);
  hv.setUint32(28, 3, true);
  header.set([128, 255, 0], 44);
  assert.deepEqual([...decodeNwa(header).pcm], [0, 32512, -32768]);

  const wide = new Uint8Array(44 + 6);
  const wv = new DataView(wide.buffer);
  wv.setUint16(0, 1, true);
  wv.setUint16(2, 16, true);
  wv.setUint32(4, 44100, true);
  wv.setInt32(8, -1, true);
  wv.setUint32(28, 3, true);
  wv.setInt16(44, 100, true);
  wv.setInt16(46, -200, true);
  wv.setInt16(48, 300, true);
  assert.deepEqual([...decodeNwa(wide).pcm], [100, -200, 300]);
});

test('OMV header: 257 word, table-offset strides and frame-time scale (0x6f67f0)', () => {
  const build = (word257) => {
    const bytes = new Uint8Array(400);
    const view = new DataView(bytes.buffer);
    view.setUint16(4, word257, true);
    view.setUint32(40, 3, true); // mode 3: not convertible, zero dims allowed
    view.setUint32(60, 40, true); // frame time 40 ms
    view.setUint32(76, 2, true); // pages
    view.setUint32(80, 3, true); // frames
    return bytes;
  };
  const header = readOmvHeader(build(257));
  assert.deepEqual(
    [header.mode, header.width, header.frameTime, header.pages, header.frames, header.offset],
    [3, 0, 0.04, 2, 3, 168 + 2 * 28 + 3 * 32],
  );
  assert.throws(() => readOmvHeader(build(256)), /Unsupported Siglus OMV header/);
  const convertible = build(257);
  new DataView(convertible.buffer).setUint32(40, 0, true);
  assert.throws(() => readOmvHeader(convertible), /Invalid Siglus OMV/);
});

function makeDbs({columns, rowIds, cells, stringBytes, encodingType}) {
  const bytes = new Uint8Array(24 + stringBytes.length);
  const view = new DataView(bytes.buffer);
  cells.forEach((value, i) => view.setInt32(i * 4, value, true));
  bytes.set(stringBytes, 16);
  const dbs = Object.create(SiglusDbs.prototype);
  Object.assign(dbs, {
    bytes,
    view,
    rowIds,
    columns,
    rowCount: rowIds.length,
    columnCount: columns.length,
    dataOffset: 0,
    stringOffset: 16,
    encodingType,
  });
  return dbs;
}

test('DBS find_num type guard, nonzero-encoding UTF-16 cells, full-dword column types', () => {
  const utf16 = Uint8Array.from([97, 0, 98, 0, 0, 0]); // "ab"
  const dbs = makeDbs({
    columns: [
      {id: 5, type: 'V', typeCode: 0x56},
      {id: 6, type: 'S', typeCode: 0x53},
    ],
    rowIds: [1, 20],
    cells: [111, 0, 222, 0],
    stringBytes: utf16,
    encodingType: 2, // any nonzero dword selects UTF-16LE natively (0x5c9ed9)
  });
  assert.equal(dbs.findNum(6, 0), -1, 'find_num on an S column never matches');
  assert.equal(dbs.findNum(5, 222), 20, 'find_num returns the first matching row id');
  assert.equal(dbs.getStr(20, 6), 'ab', 'encoding dword 2 still decodes UTF-16LE');
  const wide = makeDbs({
    columns: [{id: 6, type: 'S', typeCode: 0x10053}],
    rowIds: [1],
    cells: [0],
    stringBytes: utf16,
    encodingType: 1,
  });
  assert.equal(wide.checkColumn(6), 0, 'check_column compares the full type dword');
  assert.equal(dbs.hasRow(4294967316), true, 'row ids coerce to int32 dwords');
});

test('CGTABLE v1 stride, v2 code counts and packed payload forms (0x689e7c)', () => {
  const record = (name, flagNo, codes) => {
    const out = new Uint8Array(60);
    out.set([...name].map((c) => c.charCodeAt(0)));
    const view = new DataView(out.buffer);
    view.setInt32(32, flagNo, true);
    codes.forEach((code, i) => view.setInt32(36 + i * 4, code, true));
    view.setInt32(56, codes.length, true);
    return out;
  };
  const header = (magic, count, flag) => {
    const out = new Uint8Array(32);
    out.set([...magic].map((c) => c.charCodeAt(0)));
    const view = new DataView(out.buffer);
    view.setInt32(16, count, true);
    view.setInt32(20, flag, true);
    return out;
  };
  const v1 = parseCgTable(
    Uint8Array.from([
      ...header('CGTABLE', 2, 0),
      ...record('ev01', 10, []).subarray(0, 36),
      ...record('ev02', 20, []).subarray(0, 36),
    ]),
  );
  assert.deepEqual(v1.entries, [
    {name: 'ev01', flagNo: 10, codes: []},
    {name: 'ev02', flagNo: 20, codes: []},
  ]);
  const v2 = parseCgTable(
    Uint8Array.from([...header('CGTABLE2', 1, 0), ...record('ev03', 30, [11, 22])]),
  );
  assert.deepEqual(v2.entries, [{name: 'ev03', flagNo: 30, codes: [11, 22]}]);
  assert.equal(v2.byName.get('ev03'), 30);

  const packedRecords = record('ev04', 40, [7]).subarray(0, 36);
  const packedPayload = packLz(packedRecords);
  xorCycle(packedPayload, cgmXor);
  const packed = parseCgTable(Uint8Array.from([...header('CGTABLE', 1, 1), ...packedPayload]));
  assert.deepEqual(
    packed.entries,
    [{name: 'ev04', flagNo: 40, codes: []}],
    'flag-1 packed payload',
  );
});

test('GAN alpha masking, frame defaults and header chunk skipping (0x6924ec)', () => {
  const words = (...values) => {
    const out = new Uint8Array(values.length * 4);
    const view = new DataView(out.buffer);
    values.forEach((value, i) => view.setInt32(i * 4, value, true));
    return out;
  };
  assert.deepEqual(readGan(words(10000, 10000, 20000, 1, 30000, 1, 30104, 511, 30100, 3, 999999)), [
    [{pattern: 3, x: 0, y: 0, alpha: 255, duration: 0}],
  ]);
  assert.deepEqual(readGan(words(10000, 10000, 10100, 12, 999, 888, 777, 20000, 0)), []);
  assert.throws(
    () => readGan(words(10000, 10000, 20000, 1, 30000, 1, 30999, 1, 999999)),
    /Invalid Siglus GAN/,
  );
});

function toneCurveFile({count = 1, mode = 1, adjustment = 0}) {
  const recordAt = 8 + 256 * 4;
  const bytes = new Uint8Array(recordAt + 832 + 4);
  const view = new DataView(bytes.buffer);
  view.setInt32(4, count, true);
  view.setUint32(8, recordAt, true);
  view.setUint32(recordAt, mode, true);
  for (let i = 0; i < 256; i++) {
    bytes[recordAt + 64 + i] = i;
    bytes[recordAt + 64 + 256 + i] = 255 - i;
    bytes[recordAt + 64 + 512 + i] = 7;
  }
  view.setInt32(recordAt + 832, adjustment, true);
  return bytes;
}

test('tone curves clamp the adjustment and honour the signed 256 count (0x6b319e)', () => {
  const clamped = readSiglusToneCurves(toneCurveFile({mode: 1, adjustment: 50}));
  assert.equal(clamped.get(0).monochrome, 0, 'positive adjustment clamps to percent 100');
  assert.deepEqual([...clamped.get(0).channels[0].subarray(0, 4)], [0, 1, 2, 3]);
  assert.deepEqual([...clamped.get(0).channels[1].subarray(0, 4)], [255, 254, 253, 252]);
  const halved = readSiglusToneCurves(toneCurveFile({mode: 1, adjustment: -100}));
  assert.equal(halved.get(0).monochrome, 1, 'adjustment -100 gives percent 0');
  const full = readSiglusToneCurves(toneCurveFile({count: 256, mode: 0}));
  assert.ok(full.has(0), 'count 256 is accepted');
  assert.equal(full.get(0).monochrome, 0, 'mode 0 carries no adjustment');
  assert.equal(readSiglusToneCurves(toneCurveFile({mode: 2})).size, 0, 'mode 2 slots are skipped');
  assert.equal(readSiglusToneCurves(toneCurveFile({count: 257})).size, 0, 'count > 256 is empty');
});

function rawScenePack() {
  const sceneData = new Uint8Array(170);
  const sv = new DataView(sceneData.buffer);
  const setWords = (view, base, values) =>
    values.forEach((v, i) => view.setUint32(base + i * 4, v, true));
  sv.setUint32(0, 132, true);
  // code @132 len 0; strings table @132 (2 entries); string data @148.
  setWords(sv, 3 * 4, [132, 2, 148]);
  sv.setUint32(7 * 4, 170, true); // labels offset, count 0 (word 8)
  sv.setUint32(9 * 4, 170, true);
  sv.setUint32(13 * 4, 170, true);
  sv.setUint32(19 * 4, 170, true);
  sv.setUint32(21 * 4, 170, true);
  sv.setUint32(132, 0, true);
  sv.setUint32(136, 5, true);
  sv.setUint32(140, 5, true);
  sv.setUint32(144, 6, true);
  const hello = utf16le('hello');
  sceneData.set(hello, 148);
  const world = utf16le('world!');
  const wv = new DataView(world.buffer);
  for (let i = 0; i < 6; i++) wv.setUint16(i * 2, wv.getUint16(i * 2, true) ^ 0x7087, true);
  sceneData.set(world, 158);

  const pack = new Uint8Array(116 + sceneData.length);
  const pv = new DataView(pack.buffer);
  const header = new Array(23).fill(0);
  header[0] = 92;
  header[3] = 92; // propertyNames table (count 0)
  header[9] = 92; // commandNames table (count 0)
  header[13] = 92; // sceneNames table
  header[14] = 1;
  header[15] = 100;
  header[17] = 108; // entries
  header[18] = 1;
  header[19] = 116; // sceneBase
  header[21] = 0;
  header[22] = 0; // signed gate: raw scenes
  setWords(pv, 0, header);
  pv.setUint32(92, 0, true);
  pv.setUint32(96, 4, true);
  pack.set(utf16le('main'), 100);
  pv.setUint32(108, 0, true);
  pv.setUint32(112, sceneData.length, true);
  pack.set(sceneData, 116);
  return pack;
}

test('Scene.pck raw gate, case-insensitive scenes and multiplier string tables (0x6a40f3)', () => {
  const pack = new SiglusScenePack(rawScenePack());
  assert.deepEqual(pack.sceneNames, ['main']);
  const scene = pack.scene('MAIN');
  assert.equal(scene.name, 'main');
  assert.deepEqual(scene.strings, ['hello', 'world!'], 'string 1 XORs with key 1*0x7087');

  const text = utf16le('#FLAG . CNT = 7\r\n#NAMAE = "a"\r\n#NAMAE.1 = "b"\r\n');
  const payload = packLz(text);
  xorCycle(payload, configXor);
  const configFile = new Uint8Array(8 + payload.length);
  new DataView(configFile.buffer).setUint32(4, 0, true);
  configFile.set(payload, 8);
  const config = pack.configuration(configFile);
  assert.equal(config.get('FLAG.CNT'), '7', 'spaced-dot keys normalize');
  assert.deepEqual(config.nameEntries, ['"a"', '"b"']);
});
