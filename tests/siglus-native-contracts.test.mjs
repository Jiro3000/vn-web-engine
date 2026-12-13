import {executeSiglusButtonGroupCommand} from '../dist/engines/siglus/button-groups.js';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {siglusMathCommand} from '../dist/engines/siglus/system-commands.js';
import {evalObjectIntEvent} from '../dist/engines/siglus/object-events.js';
import {measureSiglusFlick} from '../dist/engines/siglus/flick.js';

// Static verification only. Keep identity separate from the optional local path.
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
  // Absolute references at reviewed operand locations in this binary only.
  const operand = (at, expected) => {
    const va = u32(at);
    assert.equal(va, expected, 'operand at 0x' + at.toString(16));
    return va;
  };
  const double = (at, expected) => bytes.readDoubleLE(offset(operand(at, expected), 8));
  const bodyHash = (va, size) => {
    const start = offset(va, size);
    return createHash('sha256')
      .update(bytes.subarray(start, start + size))
      .digest('hex');
  };
  return {u32, operand, double, bodyHash};
}

test(
  'Anemoi turn initializer and event evaluator match the lifted bodies',
  {skip: optional},
  () => {
    const {bodyHash} = openAnemoi();
    assert.equal(
      bodyHash(0x5d2140, 0x3c),
      '98f2bf00a2cf9bccc06d077b67a35e90e279a8499648fae0cb7177326160904f',
    );
    assert.equal(
      bodyHash(0x5d3d40, 0x136),
      '19f53ed922c369ed481c5453785ab139d72354d1e8500cae5ed39b56fb806832',
    );
  },
);

test(
  'Anemoi weather named arguments, spawn, tick and draw match the lifted PE',
  {skip: optional},
  () => {
    const {bodyHash, u32} = openAnemoi();
    assert.equal(u32(0x55cd10 + 6 * 4), 0x55be97);
    assert.equal(u32(0x55cd4c + 6 * 4), 0x55c158);
    assert.equal(
      bodyHash(0x605930, 0x4da),
      '01fcf6b1ec07159ebf9fc80ce4c93039048c950334ce2396b089b202cef79984',
    );
    assert.equal(
      bodyHash(0x605e10, 0x168),
      '1c4eb7467ddd63bb9a756ec6101632a07f09fdaebb0870f78e2ddb7eb8f25b38',
    );
    assert.equal(
      bodyHash(0x605f80, 0x1081),
      '1fc27728b692868083283f7dcec590f6aa8b41b3f1fa474608b5bdc3a51d4a6c',
    );
  },
);

test(
  'Anemoi sprite shader uses the original RGB for mono and subtracts darkness',
  {skip: optional},
  () => {
    const {bodyHash, u32} = openAnemoi();
    assert.equal(
      bodyHash(0xa83fa0, 272),
      'd34499d5019cde595c7833720ada9b320d9670e45bc81e07be0f967c0ce80a34',
    );
    const weights = new Float32Array([0.2989, 0.5886, 0.1145]);
    assert.deepEqual(
      [u32(0x4e43f90), u32(0x4e43f94), u32(0x4e43f98)],
      [...new Uint32Array(weights.buffer)],
    );
  },
);

test(
  'Anemoi object advance visits child movie channels after checking the parent',
  {skip: optional},
  () => {
    const {bodyHash, u32} = openAnemoi();
    assert.equal(
      bodyHash(0x5fb290, 0x7fc),
      '01d63f0a779adc3b73b62eba4bda896ae8814927f961f054d6c57ef4eef05ca9',
    );
    assert.equal(0x5fba72 + (u32(0x5fba6e) | 0), 0x5fb290);
  },
);

test('turn uses the lifted signed remainder and reflection before easing', () => {
  const turn = {
    mode: 2,
    from: 0,
    target: 0x7fffffff,
    duration: 0x7fffffff,
    started: 0,
    delay: 0,
    endAt: Infinity,
    easing: 0,
  };
  // Signed divisor -2 at 0x5d3d9b, with the positive dividend's sign.
  assert.deepEqual(
    [1, 2, 3, 4].map((t) => evalObjectIntEvent(turn, t)),
    [1, 0, 1, 0],
  );
  // With a negative duration the reflection test itself can wrap.
  const negative = {...turn, duration: -0x7fffffff, target: -0x7fffffff};
  assert.equal(evalObjectIntEvent(negative, 1), 1);
  assert.equal(evalObjectIntEvent(negative, 2), 2);
  assert.equal(evalObjectIntEvent({...negative, easing: 2}, 2), 0);
});

// Slot, native case VA, discriminating arguments, script result.
// Test inputs and outputs are authored fixtures, independent of game files.
const mathCases = [
  [0, 0x55efb6, [0, 100], 41],
  [1, 0x55f4de, [7, 2], ' 7'],
  [2, 0x55f397, [5, 0, 10, [0, 10, 20, 0]], 15],
  [3, 0x55ef25, [2, 9], 9],
  [4, 0x55ef40, [2, 9], 2],
  [5, 0x55ef9f, [-17], 17],
  [6, 0x55f106, [300, 100], 50],
  [7, 0x55f143, [600, 100], 49],
  [8, 0x55f165, [450, 100], 99],
  [9, 0x55f333, [2, 0, 10, 4, 30], 20],
  [10, 0x55ef5b, [4, 9, 2], 4],
  [11, 0x55f54e, [7, 2], '07'],
  [12, 0x55f570, [7, 2], '　７'],
  [13, 0x55f60c, [7, 2], '０７'],
  [14, 0x55efec, [3, 10], 17],
  [15, 0x55f26a, [2, 1, 5, 5], 5],
  [16, 0x55f187, [170, 299], 346],
  [17, 0x55f1f7, [118, 309], 675],
  [18, 0x55f23a, [612, 847], 358],
  [19, 0x55f033, [10, 100], 230],
  [20, 0x55f06e, [8, 100], 299],
  [21, 0x55f0cb, [100, 100], 200],
  [22, 0x55f2c0, [0, 0, 847, -612], 3242],
  [23, 0x55f657, [65], 'A'],
];

const math = (member, args) =>
  siglusMathCommand({mathRandSeed: 1}, member, {path: [39, member], args, named: []});

test('Siglus root 39 exercises each native slot and rejects out-of-range members', () => {
  assert.equal(mathCases.length, 24);
  for (const [index, [member, va, args, expected]] of mathCases.entries()) {
    assert.equal(member, index);
    assert.equal(math(member, args), expected, '39.' + member + ' at 0x' + va.toString(16));
  }
  for (const member of [-1, 24]) assert.equal(math(member, []), undefined);
});

test(
  'Anemoi 1.1.141.3 root 39 case addresses and constants match the installed PE',
  {skip: optional},
  () => {
    const {u32, operand, double} = openAnemoi();
    const table = operand(0x55ef1e + 3, 0x55f714);
    for (const [member, va] of mathCases) assert.equal(u32(table + member * 4), va, '39.' + member);
    const degrees = double(0x55f1d6 + 4, 0xa86d50);
    assert.equal(double(0x55f305 + 4, 0xa86d50), degrees);
    const scale = double(0x55f1de + 4, 0xa86d28);
    const half = double(0x55eea9 + 4, 0xa86c50);
    // Compare the production dispatcher to the reviewed SSE order with PE
    // operands. Both sides use host transcendental functions, not native CRT code.
    const round = (value) => Math.trunc(value * degrees * scale + (value < 0 ? -half : half)) || 0;
    for (let denominator = 1; denominator <= 1024; denominator++) {
      for (const numerator of [
        -denominator,
        -denominator + 1,
        0,
        denominator - 1,
        denominator,
        denominator + 1,
        170,
        118,
        612,
      ]) {
        const ratio = numerator / denominator;
        const clamped = Math.min(1, Math.max(-1, ratio));
        assert.equal(math(16, [numerator, denominator]), round(Math.asin(clamped)));
        assert.equal(math(17, [numerator, denominator]), round(Math.acos(clamped)));
        assert.equal(math(18, [numerator, denominator]), round(Math.atan(ratio)));
        assert.equal(
          math(22, [0, 0, -denominator, numerator]),
          (3600 + round(Math.atan2(numerator, -denominator))) % 3600,
        );
      }
    }
  },
);

test(
  'Anemoi release measurement uses the physical units loaded at 0x6c081e and 0x6c0832',
  {skip: optional},
  () => {
    const {double} = openAnemoi();
    const inch = double(0x6c081e + 4, 0xa86c00);
    assert.equal(double(0x6c0832 + 4, 0xa86c00), inch);
    const scale = double(0x6c082a + 4, 0xa86d80);
    const gate = double(0x6c08ec + 4, 0xa86d68);
    for (const dpi of [96, 120, 144, 192]) {
      for (const ticks of [10, 16, 33, 127, 1000]) {
        const threshold = (gate * ticks * dpi) / (inch * scale * scale);
        for (const dx of [Math.floor(threshold), Math.ceil(threshold), 480]) {
          const distance = (dx / dpi) * inch * scale;
          assert.equal(
            measureSiglusFlick(dx, 0, ticks, dpi, dpi).millimetresPerSecond,
            (Math.sqrt(distance * distance) * scale) / ticks,
          );
        }
      }
    }
  },
);

test(
  'Anemoi objbtngroup dispatch and initial values match both native stage receivers',
  {skip: optional},
  () => {
    const {operand, u32} = openAnemoi();
    const table = operand(0x566935 + 3, 0x566bc8);
    const cases = [
      0x56693c, 0x5669b1, 0x566a20, 0x566ab4, 0x566a14, 0x566a7e, 0x566a94, 0x566aa4, 0x566ae4,
      0x566b5d, 0x566a4b, 0x566b5d, 0x566b5d, 0x566b12, 0x566b39, 0x566ac4, 0x566ad4,
    ];
    for (const [member, va] of cases.entries()) assert.equal(u32(table + member * 4), va);
    // 0x5d1900 contains ten consecutive mov [ecx+disp32],imm32 stores.
    // Read each reviewed field displacement and signed initializer directly.
    const defaults = new Map();
    for (let i = 0; i < 10; i++) {
      const store = 0x5d1900 + i * 10;
      defaults.set(u32(store + 2), u32(store + 6) | 0);
    }
    const state = {
      activeGroups: new Set(),
      cancelGroups: new Set(),
      decisions: new Map(),
      groupProps: new Map(),
    };
    for (const page of [37, 38]) {
      const cmd = (op, ...args) =>
        executeSiglusButtonGroupCommand(state, 3, op, args, page + '.6.-1.3', () => -1).value;
      for (const op of [8, 13, 14]) cmd(op, 99);
      cmd(2);
      for (const [op, offset] of [
        [3, 0x134],
        [6, 0x1cc],
        [7, 0x1d0],
        [14, 0x12c],
        [15, 0x138],
        [16, 0x13c],
      ]) {
        assert.ok(defaults.has(offset));
        assert.equal(cmd(op), defaults.get(offset));
      }
      assert.equal(cmd(8), 99);
      assert.equal(cmd(13), 99);
      cmd(4);
      assert.equal(cmd(8), u32(0x5d186f + 6));
      assert.equal(cmd(13), u32(0x5d187f + 6));
    }
  },
);

test(
  'Anemoi effect dispatch, layer defaults and signed draw-record comparisons',
  {skip: optional},
  () => {
    const {operand, u32} = openAnemoi();
    const table = operand(0x54e292, 0x54e84c);
    const targets = [
      0x54e30c, 0x54e33c, 0x54e36c, 0x54e39c, 0x54e3cd, 0x54e3fe, 0x54e42f, 0x54e460, 0x54e491,
      0x54e4c2, 0x54e4f3, 0x54e524, 0x54e555, 0x54e586, 0x54e5b7, 0x54e5d3, 0x54e5ef, 0x54e60b,
      0x54e627, 0x54e643, 0x54e65f, 0x54e67b, 0x54e697, 0x54e6b3, 0x54e6cf, 0x54e6eb, 0x54e707,
      0x54e723, 0x54e73f, 0x54e76f, 0x54e296, 0x54e2a2, 0x54e2d7, 0x54e79f, 0x54e7c5,
    ];
    targets.forEach((target, i) => operand(table + i * 4, target));
    operand(0x60996a, 0x30c);
    operand(0x60996e, 0x80000000);
    operand(0x609974, 0x314);
    operand(0x609978, 0x7fffffff);
    operand(0x61fe6a, 0x120);
    operand(0x61fe7a, 0x124);
    operand(0x61fe70, 0x308);
    operand(0x61fe64, 0x30c);
    operand(0x61fe90, 0x310);
    operand(0x61fe9a, 0x314);
    // Signed JL skips the layer test for interior orders, JG rejects outside layers.
    assert.deepEqual(
      [0x61fe74, 0x61fe84, 0x61fe94, 0x61fea0].map((at) => u32(at) & 255),
      [0x7c, 0x7f, 0x7c, 0x7f],
    );
  },
);

test(
  'Anemoi MWND draw selects MESSAGE_POS or MESSAGE_MARGIN by EXTEND_TYPE',
  {skip: optional},
  () => {
    const {operand, u32} = openAnemoi();
    operand(0x5e83a6, 0x134);
    assert.equal(u32(0x5e840c) & 0xffff, 0x850f);
    assert.equal(0x5e8412 + u32(0x5e840e), 0x5e8565);
    operand(0x5e841f, 0x148);
    operand(0x5e8425, 0x14c);
    operand(0x5e856d, 0x150);
  },
);

test(
  'Anemoi save-slot getter bounds, history gate and save/load IDNO checks match the lifted PE',
  {skip: optional},
  () => {
    const {u32} = openAnemoi();
    // Unified getter leaf 0x660cf0: test edx,edx at 0x660d55, js rel32 at
    // 0x660d57, total = END(+0x14834) + QUICK(+0x14830) + SAVE(+0x1482c) at
    // 0x660d62..0x660d6e, cmp ecx,edx at 0x660d74 + jle at 0x660d76.
    assert.equal(u32(0x660d55) & 0xffff, 0xd285);
    assert.equal(u32(0x660d57) & 0xffff, 0x880f);
    assert.equal(u32(0x660d64), 0x14834);
    assert.equal(u32(0x660d6a), 0x14830);
    assert.equal(u32(0x660d70), 0x1482c);
    assert.equal(u32(0x660d74) & 0xffff, 0xca3b);
    assert.equal(u32(0x660d76) & 0xffff, 0x8e0f);
    // Load leaf 0x66be60 recomputes the same total (0x66be7b..0x66be87)
    // before the unified bounds check.
    assert.equal(u32(0x66be7d), 0x14834);
    assert.equal(u32(0x66be83), 0x14830);
    assert.equal(u32(0x66be89), 0x1482c);
    // Snapshot recorder history gate 0x65a905: cmp [edi+0x14840],0 (the
    // MESSAGE_BACK_SAVE.CNT field) with jle skipping history at 0x65a90c.
    assert.equal(u32(0x65a907), 0x14840);
    assert.equal(u32(0x65a90c) & 0xffff, 0x8e0f);
    // Save leaf 0x66bc70 (cmp eax,7 at 0x66bd16) and load leaf 0x66be60
    // (cmp eax,7 at 0x66becd) abort on MessageBoxW IDNO (7).
    assert.equal(u32(0x66bd16) & 0xffffff, 0x07f883);
    assert.equal(u32(0x66becd) & 0xffffff, 0x07f883);
  },
);

test('Anemoi WAKU ICON_POS_TYPE selects a fixed anchor or the text pen', {skip: optional}, () => {
  const {operand, u32} = openAnemoi();
  operand(0x5ebdbe, 0x2447c);
  assert.equal(0x5ebdca + u32(0x5ebdc6), 0x5ebeaf);
  operand(0x5ebdcd, 0x24480);
  assert.equal(u32(0x5ebeaf) & 0xffffff, 0x01fa83);
  assert.equal(u32(0x5ebee3) & 0xffffff, 0x0c738b);
  assert.equal(u32(0x5ebee6) & 0xffffff, 0x107b8b);
});

test(
  'Anemoi page-input disarm, auto-mode getters, voice-end wait and message-clear gates match the lifted PE',
  {skip: optional},
  () => {
    const {u32} = openAnemoi();
    // Page-input leaf 0x67d6b4: mov byte ptr [eax+0x378],0 at 0x67d6b7
    // disarms skip_trigger (disp32 at 0x67d6b9) before the key wait.
    assert.equal(u32(0x67d6b9), 0x378);
    // Script-aware auto getters: char-wait leaf 0x62f130 gates on +0x355
    // (cmp disp32 at 0x62f137), prefers the +0x358 override (0x62f140) and
    // falls back to configured +0x144 (0x62f14f); min-wait leaf 0x62f160
    // mirrors it with +0x35c (0x62f170) and +0x148 (0x62f17f).
    assert.equal(u32(0x62f137), 0x355);
    assert.equal(u32(0x62f140), 0x358);
    assert.equal(u32(0x62f14f), 0x144);
    assert.equal(u32(0x62f167), 0x355);
    assert.equal(u32(0x62f170), 0x35c);
    assert.equal(u32(0x62f17f), 0x148);
    // Auto-mode page wait: voice channel state test cmp eax,1 at 0x67dab2,
    // then the voice-end timer compares against the raw configured minimum
    // [eax+0x148] at 0x67daec (disp32 at 0x67daee).
    assert.equal(u32(0x67dab2) & 0xffffff, 0x01f883);
    assert.equal(u32(0x67daee), 0x148);
    // Message-clear segment 0x55424e: cmp [ecx+0x376],0 at 0x554276 gates
    // clearing the async word at +0x375 (store disp32 at 0x554289); the
    // voice-stop gate compares +0x379 (0x55429d), +0x37a (0x5542a6) and
    // config +0x199 (0x5542b4).
    assert.equal(u32(0x554278), 0x376);
    assert.equal(u32(0x554289), 0x375);
    assert.equal(u32(0x55429d), 0x379);
    assert.equal(u32(0x5542a6), 0x37a);
    assert.equal(u32(0x5542b4), 0x199);
  },
);
