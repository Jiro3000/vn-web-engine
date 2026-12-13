import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {computeColorMatrix} from '../dist/engines/siglus/mwnd.js';
import {
  siglusApplyScreenEffects,
  siglusComposeEffectTintChannel,
  siglusEffectColorByte,
  siglusEffectCommand,
  siglusEffectProperty,
  siglusEffectTintWeights,
  siglusSaturatingAddEffectByte,
  siglusScreenBlendEffectByte,
} from '../dist/engines/siglus/screen-effects.js';
import {SiglusDisplay} from '../dist/engines/siglus/display.js';

// Static PE evidence only; the binary is never executed. Same corpus
// identity rule as tests/siglus-native-contracts.test.mjs.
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
  const i32 = (at) => bytes.readInt32LE(offset(at, 4));
  const bytesAt = (va, n) => bytes.subarray(offset(va, n), offset(va, n) + n);
  const bodyHash = (va, size) => {
    const start = offset(va, size);
    return createHash('sha256')
      .update(bytes.subarray(start, start + size))
      .digest('hex');
  };
  const textAt = (va) => {
    const start = offset(va, 512);
    const end = bytes.indexOf(0, start);
    return bytes.subarray(start, end).toString('ascii');
  };
  return {u32, i32, bytesAt, bodyHash, textAt};
}

test(
  'PE: embedded color shaders 0xa83fa0/0xa840c0 match the reviewed HLSL sources',
  {skip: optional},
  () => {
    const {bodyHash, textAt, u32} = openAnemoi();
    assert.equal(
      bodyHash(0xa83fa0, 272),
      'd34499d5019cde595c7833720ada9b320d9670e45bc81e07be0f967c0ce80a34',
    );
    assert.equal(
      textAt(0xa83fa0),
      [
        'float4 %s(float4 org) {',
        '\tfloat4 color = org;',
        '\tfloat4 reverse = 1.0f - org;',
        '\tcolor = lerp(color, reverse, g_C0.y);',
        '\tfloat mono_y = dot(g_Mono, org);',
        '\tcolor = lerp(color, mono_y, g_C0.x);',
        '\tcolor = color + g_C0.z;',
        '\tcolor = color - g_C0.w;',
        '\tcolor.a = org.a;',
        '\treturn color;',
        '}',
        '',
        '',
      ].join('\n'),
    );
    assert.equal(textAt(0xa840c0).length, 133);
    assert.equal(
      textAt(0xa840c0),
      [
        'float4 %s(float4 org) {',
        '\tfloat4 color = org;',
        '\tcolor = lerp(color, g_C1, g_C1.w);',
        '\tcolor += g_C2;',
        '\tcolor.a = org.a;',
        '\treturn color;',
        '}',
        '',
        '',
      ].join('\n'),
    );
    // g_Mono f32 weights read by the stage-A shader (same pin as native contracts).
    const weights = new Float32Array([0.2989, 0.5886, 0.1145]);
    assert.deepEqual(
      [u32(0x4e43f90), u32(0x4e43f94), u32(0x4e43f98)],
      [...new Uint32Array(weights.buffer)],
    );
  },
);

test(
  'PE: compose leaf 0x637ef0 pins magic division, tint weights and saturating adds',
  {skip: optional},
  () => {
    const {u32, i32, bytesAt} = openAnemoi();
    // 0x80808081 truncating /255 magic: mov eax,imm32 at 0x63809d (operand 0x63809e),
    // sar edx,7 at 0x6380d3 for the mono byte (+0x79).
    assert.equal(u32(0x63809e), 0x80808081);
    assert.deepEqual([...bytesAt(0x6380d3, 3)], [0xc1, 0xfa, 0x07]);
    // Tint weight idiv constants: imul eax,esi,0xfe01 at 0x638191 and
    // add ecx,0xfe01 at 0x6381a0 (65025 = 255*255).
    assert.equal(u32(0x638193), 0xfe01);
    assert.equal(u32(0x6381a2), 0xfe01);
    // Saturating add for add_r (+0x81): cmp eax,0xff at 0x638276, cmova at 0x63827b.
    assert.deepEqual([...bytesAt(0x638276, 5)], [0x3d, 0xff, 0x00, 0x00, 0x00]);
    assert.deepEqual([...bytesAt(0x63827b, 3)], [0x0f, 0x47, 0xc2]);
    // Per-record compose call inside ranged applier 0x61fcf0 and both caller passes.
    assert.equal(0x61feb2 + i32(0x61feae), 0x637ef0);
    assert.equal(0x6201d3 + i32(0x6201cf), 0x61fcf0, 'main front pass at 0x6201ce');
    assert.equal(0x6204dc + i32(0x6204d8), 0x61fcf0, 'EXCALL front pass at 0x6204d7');
    // EXCALL pass gate: cmp byte [eax+0x868],0 at 0x620370.
    assert.equal(u32(0x620372), 0x868);
    // Identity temp init: mov dword [ecx+0x78],0xff at 0x703897 (0x7037f0 leaf).
    assert.deepEqual([...bytesAt(0x703897, 7)], [0xc7, 0x41, 0x78, 0xff, 0x00, 0x00, 0x00]);
  },
);

test(
  'PE: draw-record gates are signed and inclusive (0x61fe60 ranged, 0x61fff2 screen)',
  {skip: optional},
  () => {
    const {u32, bytesAt} = openAnemoi();
    // Ranged gate operands: begin_order +0x308 / begin_layer +0x30c / end +0x310/+0x314.
    assert.equal(u32(0x61fe70), 0x308);
    assert.equal(u32(0x61fe64), 0x30c);
    assert.equal(u32(0x61fe90), 0x310);
    assert.equal(u32(0x61fe9a), 0x314);
    assert.deepEqual(
      [0x61fe74, 0x61fe84, 0x61fe94, 0x61fea0].map((at) => bytesAt(at, 1)[0]),
      [0x7c, 0x7f, 0x7c, 0x7f],
      'JL skips layer test for interior orders; JG rejects outside layers',
    );
    // Screen applier 0x61fee0 gates on order only: cmp [edi+0xd0] / [edi+0xd4], JG at 0x620000/0x620008.
    assert.equal(u32(0x61fffc), 0xd0);
    assert.equal(u32(0x620004), 0xd4);
    assert.equal(bytesAt(0x620000, 1)[0], 0x7f);
    assert.equal(bytesAt(0x620008, 1)[0], 0x7f);
    // Temp byte copies are movzx of the int32 currents (low byte wraps):
    // mono current +0x13c at 0x61fd9c, reverse +0x168 at 0x61fdae.
    assert.equal(u32(0x61fd9f), 0x13c);
    assert.equal(u32(0x61fdb1), 0x168);
    // g_C0 builder reads byte +0x79 first (0x70e7d0) and divides float4 by [0xa876d0] (0x70e922).
    assert.deepEqual([...bytesAt(0x70e7d0, 3)], [0x8a, 0x46, 0x79]);
    assert.equal(u32(0x70e925), 0xa876d0);
  },
);

test('fxcomp: screen-blend bytes match truncating 0x637ef0 division exhaustively', () => {
  assert.equal(siglusEffectColorByte(300), 44);
  assert.equal(siglusEffectColorByte(-1), 255);
  assert.equal(siglusEffectColorByte(256), 0);
  let mismatches = 0;
  for (let a = 0; a < 256; a++) {
    for (let b = 0; b < 256; b++) {
      const expected = 255 - Math.floor(((255 - a) * (255 - b)) / 255);
      if (siglusScreenBlendEffectByte(a, b) !== expected) mismatches++;
    }
  }
  assert.equal(mismatches, 0, 'all 65536 byte pairs follow the native truncating division');
  assert.equal(siglusScreenBlendEffectByte(128, 128), 192);
  assert.equal(siglusScreenBlendEffectByte(100, 100), 161);
  assert.equal(siglusScreenBlendEffectByte(0, 200), 200, 'zero is the identity');
  assert.equal(siglusScreenBlendEffectByte(255, 0), 255);
});

test('fxcomp: saturating adds and tint weights/channels match 0x637ef0', () => {
  assert.equal(siglusSaturatingAddEffectByte(200, 100), 255, 'adds saturate, not max (0x638276)');
  assert.equal(siglusSaturatingAddEffectByte(10, 20), 30);
  assert.equal(siglusSaturatingAddEffectByte(255, 1), 255);
  assert.equal(siglusSaturatingAddEffectByte(300, 0), 44, 'inputs wrap to bytes first');
  assert.deepEqual(siglusEffectTintWeights(255, 0), [255, 0]);
  assert.deepEqual(siglusEffectTintWeights(0, 255), [0, 255]);
  assert.deepEqual(siglusEffectTintWeights(200, 100), [230, 25]);
  assert.deepEqual(siglusEffectTintWeights(128, 128), [170, 85]);
  assert.deepEqual(siglusEffectTintWeights(1, 254), [1, 254]);
  assert.deepEqual(siglusEffectTintWeights(254, 1), [254, 1]);
  assert.equal(siglusComposeEffectTintChannel(10, 0, 230, 25), 9);
  assert.equal(siglusComposeEffectTintChannel(20, 255, 230, 25), 43);
  assert.equal(siglusComposeEffectTintChannel(1, 254, 1, 254), 253);
});

function fallbackState() {
  const applied = [];
  const state = {
    stageEffects: new Map(),
    game: {config: new Map([['MWND.ORDER', '200']])},
    display: {
      setScreenEffect(agg) {
        applied.push(agg);
      },
    },
    delay: async () => 0,
  };
  return {state, applied};
}

test('fxcomp: overlapping front slots fold screen/weighted/saturating (not max)', () => {
  const {state, applied} = fallbackState();
  for (const [prop, v] of [
    [0, 10],
    [3, 100],
    [5, 50],
    [7, 255],
    [10, 100],
    [11, 200],
  ])
    siglusEffectProperty(state, '38.0', prop, v);
  for (const [prop, v] of [
    [1, 5],
    [3, 100],
    [5, 60],
    [8, 10],
    [9, 20],
    [10, 200],
    [11, 100],
  ])
    siglusEffectProperty(state, '38.1', prop, v);
  siglusApplyScreenEffects(state);
  const agg = applied.at(-1);
  assert.equal(agg.x, 10, 'translations still sum (identity scale/rotation temps)');
  assert.equal(agg.y, 5);
  assert.equal(agg.mono, 161, 'mono 100+100 screen-blends to 161 at 0x6380b1');
  assert.equal(agg.bright, 99, 'bright 50+60 screen-blends to 99');
  assert.equal(agg.addR, 255, 'addR 200+100 saturates at 0x638276');
  assert.equal(agg.colorRate, 222, 'rates 100+200 screen-blend to 222');
  assert.deepEqual([agg.colorR, agg.colorG, agg.colorB], [25, 9, 18], 'tint folds by rate share');
});

test('fxcomp: tint fold follows slot order (later slot carries the larger share)', () => {
  const fold = (first, second) => {
    const {state, applied} = fallbackState();
    for (const [key, entries] of [
      ['38.0', first],
      ['38.1', second],
    ])
      for (const [prop, v] of entries) siglusEffectProperty(state, key, prop, v);
    siglusApplyScreenEffects(state);
    const agg = applied.at(-1);
    return [agg.colorR, agg.colorG, agg.colorB, agg.colorRate];
  };
  assert.deepEqual(
    fold(
      [
        [7, 255],
        [10, 128],
      ],
      [
        [8, 255],
        [10, 128],
      ],
    ),
    [85, 170, 0, 192],
  );
  assert.deepEqual(
    fold(
      [
        [8, 255],
        [10, 128],
      ],
      [
        [7, 255],
        [10, 128],
      ],
    ),
    [170, 85, 0, 192],
  );
});

test('fxcomp: intevent targets above 255 wrap to the low byte in aggregation (0x61fd9c)', async () => {
  const {state, applied} = fallbackState();
  await siglusEffectCommand(state, '38.0', [19, 0], [300, 60_000, 0, 0]);
  assert.equal(state.stageEffects.get('38.0').props.get(5), 300, 'base prop stores raw int32');
  assert.equal(applied.at(-1).bright, 44, 'temp byte is 300 & 0xff');
  await siglusEffectCommand(state, '38.0', [19, 0], [-1, 60_000, 0, 0]);
  assert.equal(applied.at(-1).bright, 255, 'negative current wraps to 0xff');
});

function rangedState(overrides = {}) {
  const captured = {};
  const state = {
    stageEffects: new Map(),
    game: {config: new Map([['MWND.ORDER', '200']])},
    excallAllocated: true,
    display: {
      setRangedEffects(effects, message) {
        captured.effects = effects;
        captured.message = message;
      },
      setScreenEffect() {},
    },
    delay: async () => 0,
    ...overrides,
  };
  return {state, captured};
}

test('fxcomp: EXCALL front slots join ranged effects only while allocated (0x62036b gate)', () => {
  const {state, captured} = rangedState();
  siglusEffectProperty(state, '65.1.0', 5, 80);
  siglusEffectProperty(state, '65.2.0', 5, 90);
  siglusApplyScreenEffects(state);
  assert.equal(captured.effects.length, 1, 'back EXCALL slot never becomes ranged');
  assert.equal(captured.effects[0].value.bright, 80);
  state.excallAllocated = false;
  siglusApplyScreenEffects(state);
  assert.equal(captured.effects.length, 0, 'unallocated EXCALL pass is skipped natively');
  // Fallback single-target adapters fold allocated EXCALL slots too.
  const fb = fallbackState();
  siglusEffectProperty(fb.state, '65.1.0', 3, 77);
  siglusApplyScreenEffects(fb.state);
  assert.equal(fb.applied.at(-1).mono, 77);
  fb.state.excallAllocated = false;
  siglusApplyScreenEffects(fb.state);
  assert.equal(fb.applied.at(-1).mono, 0);
});

test('fxcomp: message coords resolve per window index through overrides', () => {
  const {state, captured} = rangedState();
  for (const [prop, v] of [
    [5, 40],
    [28, 200],
    [29, 200],
    [33, 2],
    [34, 2],
  ])
    siglusEffectProperty(state, '38.0', prop, v);
  siglusApplyScreenEffects(state);
  const includes = captured.effects[0].includes;
  assert.deepEqual(captured.message(3), [200, 0], 'default MWND.ORDER with layer 0');
  assert.equal(includes(...captured.message(3)), false);
  state.mwndWindowOverrides = new Map([[3, {layer: 2}]]);
  siglusApplyScreenEffects(state);
  assert.deepEqual(captured.message(3), [200, 2]);
  assert.equal(captured.effects[0].includes(...captured.message(3)), true);
  assert.equal(
    captured.effects[0].includes(...captured.message(4)),
    false,
    'other windows unaffected',
  );
});

test('fxcomp: shader matrix for mono128+dark96 follows 0xa83fa0/0xa840c0 order', () => {
  // Stage A lerps from the original pixel (mono dot with org), adds bright,
  // subtracts dark; stage B then lerps toward tint and adds. Neutral gray
  // 128 with mono 128 and dark 96 lands near 32 per docs/siglus/anemoi-native-parity.md.
  const matrix = computeColorMatrix({mono: 128, dark: 96});
  assert.equal(
    matrix,
    '0.6481 0.2955 0.0575 0 -0.3765 0.15 0.7935 0.0575 0 -0.3765 0.15 0.2955 0.5555 0 -0.3765 0 0 0 1 0',
  );
  assert.equal(computeColorMatrix({}), undefined, 'neutral props produce no filter');
});

class FakeSvg {
  constructor(name) {
    this.name = name;
    this.attributes = {};
    this.children = [];
    this.style = {};
    this.id = '';
    this.firstChild = null;
  }
  get firstElementChild() {
    return this.firstChild;
  }
  remove() {
    this.removed = true;
  }
  setAttribute(key, value) {
    this.attributes[key] = value;
  }
  append(...elements) {
    for (const element of elements) this.appendChild(element);
  }
  appendChild(element) {
    this.children.push(element);
    this.firstChild ??= element;
    return element;
  }
}

test('fxcomp: display samples animated color currents as wrapped low bytes', (t) => {
  t.mock.method(performance, 'now', () => 500);
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    value: {createElementNS: (_ns, name) => new FakeSvg(name)},
    configurable: true,
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  const receiver = Object.assign(Object.create(SiglusDisplay.prototype), {
    stage: {append() {}},
    colorFilterSvg: undefined,
    dynamicColorFilterId: 0,
    colorFilterCache: new Map(),
    signal: {aborted: false},
  });
  const base = {
    x: 0,
    y: 0,
    z: 0,
    mono: 0,
    reverse: 0,
    bright: 0,
    dark: 0,
    colorR: 0,
    colorG: 0,
    colorB: 0,
    colorRate: 0,
    addR: 0,
    addG: 0,
    addB: 0,
    affectAll: false,
  };
  // Loop event 0 -> 600 over 1000 ms reads 300 at t=500; native byte is 44.
  const state = {
    ...base,
    events: new Map([
      [
        5,
        {
          mode: 1,
          from: 0,
          target: 600,
          duration: 1000,
          delay: 0,
          easing: 0,
          started: 0,
          endAt: Infinity,
        },
      ],
    ]),
  };
  let appliedFilter;
  SiglusDisplay.prototype.renderScreenEffect.call(receiver, state, (filter) => {
    appliedFilter = filter;
  });
  assert.match(appliedFilter, /^url\(#siglus-screen-fx-/);
  const matrixEl = receiver.colorFilterSvg.firstElementChild.children[0].children[0];
  assert.equal(
    matrixEl.attributes.values,
    '1 0 0 0 0.1725 0 1 0 0 0.1725 0 0 1 0 0.1725 0 0 0 1 0',
    'bright bias is 44/255 (wrapped), not clamped 255/255',
  );
});
