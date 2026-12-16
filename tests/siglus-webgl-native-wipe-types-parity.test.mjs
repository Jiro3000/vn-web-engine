import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  g00MaskValues,
  proceduralWipeMask,
  wipeSoftness,
  wipeSoftnessTable,
} from '../dist/engines/siglus/wipe.js';
import {
  SIGLUS_WIPE_CONSTANTS,
  SIGLUS_WIPE_CORPUS_TYPES,
  SIGLUS_WIPE_FRAGMENT_SHADER_SOURCE,
  SIGLUS_WIPE_NATIVE_MODES,
  SIGLUS_WIPE_PROCEDURAL_TYPES,
  SIGLUS_WIPE_VA,
  siglusMaskWipeSource,
  siglusWipeBlendPixel,
  siglusWipeMaskAlpha,
  siglusWipeResolveMask,
  siglusWipeSlopeIntercept,
  siglusWipeSoftnessSlope,
  siglusWipeSourceForNativeType,
  siglusWipeStateAt,
} from '../dist/engines/siglus/webgl/wipes.js';

// Phase 10 slice 07: native Siglus 1.1.141.3 wipe-type parity audit.
// Native reference: /Volumes/Transcend/Torrents/1GAMES/anemoi/SiglusEngine.exe
// SHA-256 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28.
// Disassembly citations are anemoi VAs verified with
// `/usr/bin/objdump -d --x86-asm-syntax=intel`.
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
  const body = (va, n) => bytes.subarray(offset(va, n), offset(va, n) + n);
  const u32 = (va) => bytes.readUInt32LE(offset(va, 4));
  return {bytes, body, u32};
}

// Types actually referenced by the eight commercial Scene.pck corpora via
// global.wipe/wipe_all/mask_wipe + the game preset wrappers (`$$wipe_Prm_set`,
// `$$set_wipe_data_default`, `$wipe`). The census resolves preset IDs through
// the Scene.pck script bodies (anemoi 0x629540 softness, 0x628c40 renderer
// dispatch, 0x627840 procedural dispatch).
const CORPUS_USED_TYPES = [
  0, 1, 10, 11, 20, 40, 41, 42, 50, 60, 70, 72, 73, 80, 81, 83, 100, 101, 102, 110, 120, 150, 200,
  214, 220, 221, 230, 231, 240, 241, 242, 301, 900, 901,
];

test(
  'PE pins: native anemoi wipe dispatch, softness transfer and stack patterns',
  {skip: optional},
  () => {
    const {body, u32} = openAnemoi();
    // Actual anemoi renderer dispatch 0x628c40 and procedural dispatcher
    // 0x6277c0 -> 0x627840 type switch.
    assert.deepEqual([...body(0x628c40, 6)], [0xa1, 0x5c, 0x1a, 0xae, 0x00, 0x56]);
    assert.deepEqual([...body(0x6277c0, 1)], [0x55]);
    assert.deepEqual([...body(0x627840, 8)], [0x8b, 0x35, 0x5c, 0x1a, 0xae, 0x00, 0x8b, 0x06]);
    // Byte table 0x628ba4[type-5] -> jump table 0x628ab8; type 10 row is
    // 0x62789b (dwords 0x20c040ff, 0xa080a060, 0x40e000c0, 0xa060a080),
    // type 11 row is 0x6278e2.
    assert.equal(u32(0x62789e), 0x20c040ff);
    assert.equal(u32(0x6278a5), 0xa080a060);
    assert.equal(u32(0x6278ac), 0x40e000c0);
    assert.equal(u32(0x6278b3), 0xa060a080);
    assert.equal(u32(0x6278e5), 0x00d52bff);
    assert.equal(u32(0x6278ec), 0xaa80aa55);
    // Softness transfer 0x629540 prologue and f32 band constants at
    // 0xa86b94..0xa86be8 + progress scale 1/65536 at 0xa86b0c.
    assert.deepEqual([...body(0x629540, 3)], [0x55, 0x8b, 0xec]);
    assert.deepEqual([...body(0x629587, 8)], [0xf3, 0x0f, 0x59, 0x0d, 0x0c, 0x6b, 0xa8, 0x00]);
    const floatAt = (va) => {
      const b = body(va, 4);
      return new DataView(b.buffer, b.byteOffset, 4).getFloat32(0, true);
    };
    assert.equal(floatAt(0xa86b0c), 1 / 65536);
    assert.deepEqual(
      [0xa86b94, 0xa86bb4, 0xa86bc0, 0xa86bc8, 0xa86bd8, 0xa86bdc, 0xa86be0, 0xa86be8].map(floatAt),
      [0.5, 0.75, 0.875, 0.9375, 0.96875, 0.984375, 0.9921875, 1],
    );
    // Handler VAs cited by SIGLUS_WIPE_VA.
    assert.equal(SIGLUS_WIPE_VA.rendererDispatch, 0x628c40);
    assert.equal(SIGLUS_WIPE_VA.proceduralDispatch, 0x6277c0);
    assert.equal(SIGLUS_WIPE_VA.proceduralTypeSwitch, 0x627840);
    assert.equal(SIGLUS_WIPE_VA.proceduralByteTable, 0x628ba4);
    assert.equal(SIGLUS_WIPE_VA.proceduralJumpTable, 0x628ab8);
    assert.equal(SIGLUS_WIPE_VA.softnessTransferAnemoi, 0x629540);
    assert.equal(SIGLUS_WIPE_VA.softnessTableAnemoi, 0xa86b94);
    assert.equal(SIGLUS_WIPE_VA.softnessJumpTableAnemoi, 0x6299a0);
    assert.equal(SIGLUS_WIPE_VA.progressScaleAnemoi, 0xa86b0c);
    assert.equal(SIGLUS_WIPE_VA.patternTiler, 0x650550);
    assert.equal(SIGLUS_WIPE_VA.type10PatternRow, 0x62789b);
    assert.equal(SIGLUS_WIPE_VA.type11PatternRow, 0x6278e2);
    assert.equal(SIGLUS_WIPE_VA.type0Crossfade, 0x629030);
    assert.equal(SIGLUS_WIPE_VA.type50Render, 0x6299d0);
    assert.equal(SIGLUS_WIPE_VA.type200Scroll, 0x62a360);
    assert.equal(SIGLUS_WIPE_VA.type200ScrollCore, 0x62a550);
    assert.equal(SIGLUS_WIPE_VA.type210Shutter, 0x62b5f0);
    assert.equal(SIGLUS_WIPE_VA.type220Wave, 0x629ce0);
    assert.equal(SIGLUS_WIPE_VA.type221Wave, 0x629f70);
    assert.equal(SIGLUS_WIPE_VA.type230Blind, 0x62d140);
    assert.equal(SIGLUS_WIPE_VA.type230BlindCore, 0x62d420);
    assert.equal(SIGLUS_WIPE_VA.type240Split, 0x62c540);
    assert.equal(SIGLUS_WIPE_VA.type900Mask, 0x6572f0);
    // Legacy table aliases remain pinned for older evidence.
    assert.equal(SIGLUS_WIPE_VA.softnessTable, 0x61c210);
    assert.equal(SIGLUS_WIPE_VA.softnessTableSecond, 0x61c64c);
  },
);

test('corpus census: every commercial wipe type routes to a native GPU path', () => {
  assert.deepEqual([...SIGLUS_WIPE_CORPUS_TYPES], CORPUS_USED_TYPES);
  for (const type of CORPUS_USED_TYPES) {
    const source = siglusWipeSourceForNativeType(type, [8, 1, 0, 0, 0]);
    if (type === 0) assert.equal(source.kind, 'crossfade');
    else if (type === 1) assert.equal(source.kind, 'instant');
    else if (type === 60) assert.equal(source.kind, 'fan');
    else if (type === 900 || type === 901) {
      assert.equal(source.kind, 'procedural');
      assert.equal(
        siglusWipeResolveMask(source, 32, 24),
        undefined,
        'mask_wipe types need the G00 mask supplied by mask_wipe',
      );
    } else {
      assert.equal(source.kind, 'procedural', `type ${type} must not fall back`);
      const mask = siglusWipeResolveMask(source, 32, 24);
      assert.ok(mask, `type ${type} resolves to a non-empty raster`);
      assert.equal(mask.values.length, 32 * 24);
    }
  }
  // Custom G00 masks (900/901) ride the explicit mask source.
  const mask = {softness: 0.5, width: 2, height: 2, values: new Uint8Array([0, 85, 170, 255])};
  for (const type of [900, 901]) {
    const source = siglusWipeSourceForNativeType(type, [8, 1], mask);
    assert.equal(source.kind, 'mask');
    assert.equal(siglusMaskWipeSource(mask).kind, 'mask');
    assert.equal(siglusWipeResolveMask(source, 800, 600).values, mask.values);
  }
  // Type 2 is the second single-pass native branch (inline at 0x628cba).
  assert.deepEqual(siglusWipeSourceForNativeType(2), {kind: 'instant'});
  // Native mode table classifies every corpus type and names all required families.
  for (const name of [
    'direction',
    'origin',
    'split',
    'mosaic',
    'shutter',
    'blind',
    'fan',
    'mask',
    'zoom',
    'scroll',
    'wave',
    'crossfade',
    'instant',
  ]) {
    assert.ok(Array.isArray(SIGLUS_WIPE_NATIVE_MODES[name]), `mode ${name}`);
  }
  const classified = new Set(Object.values(SIGLUS_WIPE_NATIVE_MODES).flat());
  for (const type of CORPUS_USED_TYPES) assert.ok(classified.has(type), `type ${type} classified`);
});

test('type 10 native stack pattern; type 11 unchanged; added active types defined', () => {
  // 0x62789b row from dwords 0x20c040ff/0xa080a060/0x40e000c0/0xa060a080;
  // tiler 0x650550 with selector 0 and reverse 0.
  const t10 = proceduralWipeMask(10, 4, 4, [0, 1, 1]);
  assert.deepEqual(
    [...t10.values],
    [255, 64, 192, 32, 96, 160, 128, 160, 192, 0, 224, 64, 128, 160, 96, 160],
  );
  const t10rep = proceduralWipeMask(10, 8, 8, [0, 1, 1]);
  assert.equal(t10rep.values[4], 255, '4x4 tile pattern repeats');
  const t128 = proceduralWipeMask(10, 130, 4, [0, 128, 8]);
  const t200 = proceduralWipeMask(10, 130, 4, [0, 200, 8]);
  const t64 = proceduralWipeMask(10, 130, 4, [0, 64, 8]);
  assert.deepEqual([...t200.values], [...t128.values], 'tile width clamps at 128');
  assert.notDeepEqual(
    [...t128.values],
    [...t64.values],
    'tile width 128 keeps cells distinct from 64',
  );
  const t11 = proceduralWipeMask(11, 4, 4, [0, 1, 1]);
  assert.deepEqual([...t11.values.subarray(0, 8)], [255, 43, 213, 0, 85, 170, 128, 170]);
  assert.notDeepEqual([...t10.values], [...proceduralWipeMask(11, 8, 8, [0, 1, 1]).values]);

  // All active procedural types from the byte table 0x628ba4 / jump table
  // 0x628ab8 are generated (no native procedural type falls back to DOM).
  for (const type of SIGLUS_WIPE_PROCEDURAL_TYPES) {
    const mask = proceduralWipeMask(type, 16, 12, [8, 2, 2, 0, 0]);
    assert.ok(mask, `active native type ${type} must generate a raster`);
    assert.equal(mask.values.length, 16 * 12);
    assert.ok(mask.softness >= 0 && mask.softness <= 1);
  }
  assert.notDeepEqual(
    [...proceduralWipeMask(90, 16, 12, [8, 2, 2, 0, 0]).values],
    [...proceduralWipeMask(91, 16, 12, [8, 2, 2, 0, 0]).values],
    'pattern table families 90/91 stay distinct',
  );
  for (const unsupported of [2, 3, 4]) {
    assert.equal(proceduralWipeMask(unsupported, 8, 8, [0]), undefined);
  }
  // Native mask_wipe types 900/901 only exist with a supplied G00 mask.
  assert.equal(proceduralWipeMask(900, 8, 8), undefined);
  assert.equal(proceduralWipeMask(901, 8, 8), undefined);
});

test('added corpus families: direction/reverse polarity for 50/230/231/300/301', () => {
  const at = (t, opts, x, y, w = 8, h = 8) => proceduralWipeMask(t, w, h, opts).values[y * w + x];
  assert.equal(at(50, [0, 0], 0, 4), 255);
  assert.equal(at(50, [0, 1], 7, 4), 255);
  assert.equal(at(230, [0, 0], 0, 4), 0, 'split edge byte is low');
  assert.ok(at(230, [0, 0], 4, 4) > 200, 'split centre is high');
  assert.ok(at(231, [0, 1], 4, 4) > 200, 'opt1 toggles split polarity');
  assert.notDeepEqual(
    [...proceduralWipeMask(231, 8, 8, [0, 0]).values],
    [...proceduralWipeMask(231, 8, 8, [0, 1]).values],
  );
  assert.equal(at(300, [0, 0], 0, 4), 255);
  assert.notDeepEqual(
    [...proceduralWipeMask(300, 8, 8, [0, 0]).values],
    [...proceduralWipeMask(300, 8, 8, [2, 0]).values],
    'direction 2 rotates to the vertical axis',
  );
  assert.equal(at(301, [0, 300], 0, 4), 255);
  assert.equal(at(301, [1, 300], 7, 4), 255);
});

test('softness table, slope/intercept and reverse polarity parity', () => {
  assert.deepEqual(
    [...wipeSoftnessTable],
    [0, 0.5, 0.75, 0.875, 0.9375, 0.96875, 0.984375, 0.9921875, 1],
  );
  for (let i = 0; i <= 8; i++) assert.equal(wipeSoftness(i), wipeSoftnessTable[i]);
  assert.equal(wipeSoftness(-1), 0);
  assert.equal(wipeSoftness(9), 1);
  for (const softness of [0, 0.25, 0.5, 0.75, 1]) {
    const slope = siglusWipeSoftnessSlope(softness);
    assert.equal(
      slope,
      SIGLUS_WIPE_CONSTANTS.slopeAtSharp - SIGLUS_WIPE_CONSTANTS.slopeSpan * softness,
    );
    for (const progress of [0, 0.25, 0.5, 1]) {
      const {slope: s, intercept} = siglusWipeSlopeIntercept(softness, progress);
      assert.equal(s, slope);
      assert.equal(intercept, (s + 1) * progress - s);
      assert.equal(
        siglusWipeMaskAlpha(128, s, intercept),
        Math.max(0, Math.min(1, s * (128 / 255) + intercept)),
      );
    }
  }
  // Reverse polarity of G00 mask luminance (0x6572f0 mask upload path).
  const bgra = new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255]);
  assert.deepEqual([...g00MaskValues(bgra, 2, 1)], [0, 255]);
  assert.deepEqual([...g00MaskValues(bgra, 2, 1, true)], [255, 0]);
});

test('CPU-vs-shader parity: mask transfer, crossfade and quake sampling expressions', () => {
  const shader = SIGLUS_WIPE_FRAGMENT_SHADER_SOURCE;
  assert.ok(shader.includes('clamp(uSlope * m + uIntercept, 0.0, 1.0)'));
  assert.ok(shader.includes('float fa = a * front.a;'));
  assert.ok(shader.includes('/ uQuakeZoom;'));
  const front = [200, 100, 50, 255];
  const back = [0, 0, 0, 255];
  // Evaluate the shader's mask expression directly and compare with the CPU
  // oracle at every quantized mask/progress/softness sample.
  for (const softness of [0, 0.5, 1]) {
    for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
      const {slope, intercept} = siglusWipeSlopeIntercept(softness, progress);
      for (let maskByte = 0; maskByte <= 255; maskByte += 15) {
        const shaderAlpha = Math.max(0, Math.min(1, slope * (maskByte / 255) + intercept));
        const cpuAlpha = siglusWipeMaskAlpha(maskByte, slope, intercept);
        assert.ok(Math.abs(shaderAlpha - cpuAlpha) <= 1e-12);
        const expected = siglusWipeBlendPixel(front, back, {
          progress01: progress,
          maskByte,
          softness,
        });
        const shaderRed = Math.round(back[0] + (front[0] - back[0]) * shaderAlpha);
        assert.ok(Math.abs(expected[0] - shaderRed) <= 1, 'byte rounding agrees within 1');
      }
    }
  }
  assert.deepEqual(siglusWipeBlendPixel(front, back, {progress01: 0.5}), [100, 50, 25, 255]);
  assert.deepEqual(siglusWipeBlendPixel(front, back, {progress01: 1}), [200, 100, 50, 255]);
  assert.equal(
    siglusWipeStateAt({started: 1000, duration: 400, speedMode: 1, startTime: 100}, 1200)
      .progress16,
    36864,
  );
});
