import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {
  fanWipeMask,
  proceduralWipeMask,
  wipeProgress16,
  wipeSoftness,
} from '../dist/engines/siglus/wipe.js';
import {evaluateSiglusQuakeFrame} from '../dist/engines/siglus/webgl/frame-clock.js';
import {
  SIGLUS_WIPE_CONSTANTS,
  SIGLUS_WIPE_FRAGMENT_SHADER_SOURCE,
  SIGLUS_WIPE_PROCEDURAL_TYPES,
  SIGLUS_WIPE_TEXTURE_UNITS,
  SIGLUS_WIPE_UNIFORMS,
  SIGLUS_WIPE_VA,
  SIGLUS_WIPE_VERTEX_SHADER_SOURCE,
  SiglusWebGl2WipePresenter,
  siglusMaskWipeSource,
  siglusQuakeProjectStagePoint,
  siglusQuakeSampleUv,
  siglusWipeBlendPixel,
  siglusWipeMaskAlpha,
  siglusWipeMaskRgbaBytes,
  siglusWipeQuakeUvUniforms,
  siglusWipeResolveMask,
  siglusWipeSlopeIntercept,
  siglusWipeSoftnessSlope,
  siglusWipeSourceForNativeType,
  siglusWipeStateAt,
} from '../dist/engines/siglus/webgl/wipes.js';

/**
 * GPU wipe presenter tests: PE pins for the progress leaf
 * (0x630f6c..0x630ff4) and the quake zoom stage (0x60a6c3), frozen-
 * clock phase/softness/algebra (no wall clock anywhere — every
 * timestamp is the fixed T0 plus an integer offset), a pixel oracle
 * for the composite shader, quake uv-projection inverses, and a
 * strict recording mock WebGL2 for FBO capture, mask upload/cache,
 * single-clock presents and lifecycle. Mask expectations compare
 * against the pinned CPU generators in wipe.ts, never game assets.
 */
const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const optional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);
const T0 = 1_000_000;

function openAnemoi() {
  const bytes = fs.readFileSync(exe);
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
  );
  const image = PeImage.parse(bytes);
  assert.equal(image.imageBase, 0x400000n);
  const offset = (va, n) => image.fileOffset(va - Number(image.imageBase), n);
  const bodyHash = (va, size) => {
    const start = offset(va, size);
    return createHash('sha256')
      .update(bytes.subarray(start, start + size))
      .digest('hex');
  };
  const body = (va, size) => bytes.subarray(offset(va, size), offset(va, size) + size);
  return {bodyHash, body};
}

test(
  'PE pins: startTime seed 0x630f54, progress leaf 0x630f6c, quake zoom 0x60a6c3',
  {skip: optional},
  () => {
    const {bodyHash, body} = openAnemoi();
    assert.equal(SIGLUS_WIPE_VA.startTimeSeed, 0x630f54);
    assert.equal(SIGLUS_WIPE_VA.progressDurationTest, 0x630f6c);
    assert.equal(SIGLUS_WIPE_VA.progressSpeedDispatch, 0x630f8d);
    assert.equal(SIGLUS_WIPE_VA.progressStore, 0x630ff4);
    assert.equal(SIGLUS_WIPE_VA.quakeCalc, 0x60a3a0);
    assert.equal(SIGLUS_WIPE_VA.quakeZoomStage, 0x60a6c3);
    assert.equal(SIGLUS_WIPE_VA.quakeZoomPowerClamp, 0x60a6e1);
    assert.equal(SIGLUS_WIPE_VA.quakeZoomPeakDivide, 0x60a6f1);
    assert.equal(SIGLUS_WIPE_VA.softnessTable, 0x61c210);
    // Seed + duration test: mov eax,[ecx+0x2c] / mov [ecx+0x28],eax /
    // mov dword [ecx+0x64],2, then cmp dword [ecx+0x30],0 at 0x630f6c.
    assert.deepEqual(
      [...body(0x630f54, 0x18)],
      [
        0x8b, 0x41, 0x2c, 0x89, 0x41, 0x28, 0xc7, 0x41, 0x64, 0x02, 0x00, 0x00, 0x00, 0xeb, 0x09,
        0x83, 0xf8, 0x02, 0x0f, 0x85, 0x92, 0x00, 0x00, 0x00,
      ],
    );
    assert.deepEqual([...body(0x630f6c, 4)], [0x83, 0x79, 0x30, 0x00]);
    assert.equal(
      bodyHash(0x630f54, 24),
      'f11f5ffda09d8a6730470258ceca724476c6fcc6ee7b52b0a90da9acd57afde4',
    );
    // Speed dispatch through the result store and the finish gate:
    // sub esi,[ecx+0x30] at 0x630ff1, mov [ecx+0x68],edx at 0x630ff4,
    // js at 0x630ff7, call 0x6b37b0 at 0x630ff9.
    assert.equal(
      bodyHash(0x630f8d, 112),
      'cb5e774c8b061cb15607d76e5bcd8940c35a54d007cb531907abd624f765a813',
    );
    assert.equal(
      bodyHash(0x60a6c3, 96),
      'eea8eab5904f9188f697d0d6f0ffe4ee2cface444b0de28630a86edd3acf84ef',
    );
    assert.equal(
      bodyHash(0x60a3a0, 48),
      '2f50ec2f7021cc192d0cfcec2d667cb1fd890ad8ff35e086213cfea83216a6ce',
    );
  },
);

// --- Phase clock -------------------------------------------------------------

test('wipe clock: linear/quadratic speeds, startTime seed, finish gate (frozen timestamps)', () => {
  const linear = {started: T0, duration: 400, speedMode: 0};
  assert.deepEqual(
    {...siglusWipeStateAt(linear, T0)},
    {
      elapsed: 0,
      duration: 400,
      progress16: 0,
      progress01: 0,
      finished: false,
    },
  );
  assert.equal(siglusWipeStateAt(linear, T0 + 200).progress16, 32768);
  assert.equal(siglusWipeStateAt(linear, T0 + 200).progress01, 0.5);
  assert.equal(siglusWipeStateAt(linear, T0 + 400).finished, true);
  assert.equal(siglusWipeStateAt(linear, T0 + 400).progress01, 1);
  // Before the anchor the clock sits on the seed (max(0, ...) progression).
  assert.equal(siglusWipeStateAt(linear, T0 - 5000).elapsed, 0);

  // startTime seed (0x630f54): elapsed begins at the authored offset.
  const seeded = {started: T0, duration: 400, speedMode: 0, startTime: 100};
  assert.equal(siglusWipeStateAt(seeded, T0).elapsed, 100);
  assert.equal(siglusWipeStateAt(seeded, T0).progress16, 16384);
  assert.equal(siglusWipeStateAt(seeded, T0 + 300).finished, true, 'seed + 300 reaches 400');
  const spent = {started: T0, duration: 400, speedMode: 0, startTime: 400};
  assert.equal(siglusWipeStateAt(spent, T0).finished, true);
  assert.equal(siglusWipeStateAt(spent, T0).progress01, 1);

  // Speed dispatch at 0x630f8d: quadratic-in at half time is 1/4;
  // quadratic-out is 3/4; unknown modes store xor-edx 0.
  assert.equal(siglusWipeStateAt({...linear, speedMode: 1}, T0 + 200).progress16, 16384);
  assert.equal(siglusWipeStateAt({...linear, speedMode: 2}, T0 + 200).progress16, 49152);
  const unknown = siglusWipeStateAt({...linear, speedMode: 9}, T0 + 200);
  assert.equal(unknown.progress16, 0);
  assert.equal(unknown.finished, false);
  // The delegation agrees with the pinned leaf everywhere sampled.
  for (const elapsed of [0, 1, 37, 200, 399, 400, 801]) {
    assert.equal(
      siglusWipeStateAt(linear, T0 + elapsed).progress16,
      wipeProgress16(elapsed, 400, 0),
      `elapsed ${elapsed}`,
    );
  }
  // Nonpositive duration is the finished instant case (0x10000 at 0x630f86).
  const instant = siglusWipeStateAt({started: T0, duration: 0}, T0);
  assert.equal(instant.progress16, SIGLUS_WIPE_CONSTANTS.progressScale16);
  assert.equal(instant.finished, true);
  assert.ok(Object.isFrozen(instant));
  // Determinism at a frozen timestamp: identical snapshots, no clock reads.
  assert.deepEqual(siglusWipeStateAt(seeded, T0 + 123), siglusWipeStateAt(seeded, T0 + 123));
  assert.throws(() => siglusWipeStateAt(linear, Number.NaN), TypeError);
  assert.throws(() => siglusWipeStateAt(linear, Infinity), TypeError);
});

// --- Softness transfer ---------------------------------------------------------

test('softness slope/intercept and mask alpha follow the tex2_mask transfer', () => {
  assert.equal(wipeSoftness(-3), 0, 'negative softness is sharp (0x61c210)');
  assert.equal(wipeSoftness(0), 0);
  assert.equal(wipeSoftness(1), 0.5);
  assert.equal(wipeSoftness(8), 1);
  assert.equal(wipeSoftness(99), 1);
  assert.equal(siglusWipeSoftnessSlope(0), 255);
  assert.equal(siglusWipeSoftnessSlope(1), 1);
  assert.equal(siglusWipeSoftnessSlope(0.5), 128);
  assert.equal(siglusWipeSoftnessSlope(2), 1, 'softness clamps to [0, 1]');
  assert.equal(siglusWipeSoftnessSlope(-1), 255);
  assert.throws(() => siglusWipeSoftnessSlope(Number.NaN), TypeError);

  const sharpHalf = siglusWipeSlopeIntercept(0, 0.5);
  assert.equal(sharpHalf.slope, 255);
  assert.equal(sharpHalf.intercept, 256 * 0.5 - 255);
  const softStart = siglusWipeSlopeIntercept(1, 0);
  assert.deepEqual({...softStart}, {slope: 1, intercept: -1});
  const softEnd = siglusWipeSlopeIntercept(1, 1);
  assert.deepEqual({...softEnd}, {slope: 1, intercept: 1});

  // Sharp: hard threshold at mask >= 255 * (1 - p) for p = 0.5.
  assert.equal(siglusWipeMaskAlpha(255, sharpHalf.slope, sharpHalf.intercept), 1);
  assert.equal(siglusWipeMaskAlpha(127, sharpHalf.slope, sharpHalf.intercept), 0);
  assert.equal(siglusWipeMaskAlpha(128, sharpHalf.slope, sharpHalf.intercept), 1);
  assert.equal(siglusWipeMaskAlpha(0, sharpHalf.slope, sharpHalf.intercept), 0);
  // Fully soft at p = 0.5 is the identity crossfade by mask value.
  const softHalf = siglusWipeSlopeIntercept(1, 0.5);
  assert.equal(siglusWipeMaskAlpha(128, softHalf.slope, softHalf.intercept), 128 / 255);
  assert.equal(siglusWipeMaskAlpha(255, softHalf.slope, softHalf.intercept), 1);
  // Endpoints: nothing reveals at p = 0 sharp, everything at p = 1.
  const sharpStart = siglusWipeSlopeIntercept(0, 0);
  assert.equal(siglusWipeMaskAlpha(255, sharpStart.slope, sharpStart.intercept), 0);
  const sharpEnd = siglusWipeSlopeIntercept(0, 1);
  assert.equal(siglusWipeMaskAlpha(0, sharpEnd.slope, sharpEnd.intercept), 1);
});

// --- Pixel oracle ---------------------------------------------------------------

test('blend oracle: crossfade, sharp/soft mask transfer, transparent front over', () => {
  const front = [200, 100, 50, 255];
  const back = [0, 0, 0, 255];
  assert.deepEqual(siglusWipeBlendPixel(front, back, {progress01: 0}), [0, 0, 0, 255]);
  assert.deepEqual(siglusWipeBlendPixel(front, back, {progress01: 1}), [200, 100, 50, 255]);
  assert.deepEqual(siglusWipeBlendPixel(front, back, {progress01: 0.5}), [100, 50, 25, 255]);
  // Progress clamps into [0, 1].
  assert.deepEqual(siglusWipeBlendPixel(front, back, {progress01: 2}), [200, 100, 50, 255]);
  // Sharp mask at p = 0.5: byte 255 reveals fully, byte 0 hides fully.
  assert.deepEqual(
    siglusWipeBlendPixel(front, back, {progress01: 0.5, maskByte: 255, softness: 0}),
    [200, 100, 50, 255],
  );
  assert.deepEqual(
    siglusWipeBlendPixel(front, back, {progress01: 0.5, maskByte: 0, softness: 0}),
    [0, 0, 0, 255],
  );
  // Fully soft mask mixes by the mask byte itself.
  assert.deepEqual(
    siglusWipeBlendPixel([255, 255, 255, 255], [0, 0, 0, 255], {
      progress01: 0.5,
      maskByte: 128,
      softness: 1,
    }),
    [128, 128, 128, 255],
  );
  // Straight-alpha over: a half-alpha front texel at p = 1 halves toward back.
  assert.deepEqual(
    siglusWipeBlendPixel([255, 0, 0, 128], [0, 0, 255, 255], {progress01: 1}),
    [128, 0, 127, 255],
  );
  // Transparent front over transparent back stays transparent black.
  assert.deepEqual(
    siglusWipeBlendPixel([10, 20, 30, 0], [40, 50, 60, 0], {progress01: 1}),
    [40, 50, 60, 0],
  );
  assert.throws(() => siglusWipeBlendPixel(front, back, {progress01: Number.NaN}), TypeError);
});

// --- Source resolution ----------------------------------------------------------

test('source builder mirrors the router dispatch (0/1/60/procedural/custom mask)', () => {
  assert.deepEqual(siglusWipeSourceForNativeType(0), {kind: 'crossfade'});
  assert.deepEqual(siglusWipeSourceForNativeType(1), {kind: 'instant'});
  const fan = siglusWipeSourceForNativeType(60, [-2, 7, 1]);
  assert.equal(fan.kind, 'fan');
  assert.deepEqual({...fan.fan}, {softness: 0, quadrant: 0, reverse: true});
  const fan8 = siglusWipeSourceForNativeType(60, [9, 2, 0]);
  assert.deepEqual({...fan8.fan}, {softness: 1, quadrant: 2, reverse: false});
  const proc = siglusWipeSourceForNativeType(214, [11, 0, 7]);
  assert.equal(proc.kind, 'procedural');
  assert.equal(proc.wipeType, 214);
  assert.deepEqual([...proc.options], [11, 0, 7]);
  const mask = {softness: 0.5, width: 2, height: 2, values: new Uint8Array([0, 85, 170, 255])};
  const custom = siglusWipeSourceForNativeType(900, [], mask);
  assert.equal(custom.kind, 'mask');
  assert.equal(siglusMaskWipeSource(mask).kind, 'mask');
  assert.throws(() => siglusWipeSourceForNativeType(Number.NaN), TypeError);
  assert.throws(() => siglusMaskWipeSource(null), TypeError);
});

test('resolveMask: procedural/fan bytes equal the pinned CPU generators; all types resolve', () => {
  // Directional: type 100 dir 0 reveals left first (255), dir 1 right first.
  const lr = siglusWipeResolveMask(siglusWipeSourceForNativeType(100, [0, 0]), 16, 8);
  assert.equal(lr.values[0], 255);
  assert.equal(lr.values[15], 0);
  assert.deepEqual(
    [...lr.values],
    [...proceduralWipeMask(100, 16, 8, [0, 0]).values],
    'GPU mask bytes are the CPU raster verbatim',
  );
  // Fan type 60 equals fanWipeMask at the stage size.
  const fanSource = siglusWipeSourceForNativeType(60, [4, 1, 1]);
  const fanResolved = siglusWipeResolveMask(fanSource, 32, 24);
  assert.deepEqual([...fanResolved.values], [...fanWipeMask(32, 24, fanSource.fan)]);
  assert.equal(fanResolved.softness, wipeSoftness(4));
  // Custom mask keeps its own resolution and validates its length.
  const mask = {softness: 0.25, width: 2, height: 2, values: new Uint8Array([0, 85, 170, 255])};
  const custom = siglusWipeResolveMask(siglusMaskWipeSource(mask), 800, 600);
  assert.equal(custom.width, 2);
  assert.equal(custom.values, mask.values);
  assert.throws(
    () =>
      siglusWipeResolveMask(
        siglusMaskWipeSource({softness: 0, width: 3, height: 3, values: new Uint8Array(4)}),
        8,
        8,
      ),
    TypeError,
  );
  // Crossfade/instant and unknown procedural types resolve to the fallback.
  assert.equal(siglusWipeResolveMask({kind: 'crossfade'}, 8, 8), undefined);
  assert.equal(siglusWipeResolveMask({kind: 'instant'}, 8, 8), undefined);
  assert.equal(siglusWipeResolveMask(siglusWipeSourceForNativeType(999, []), 8, 8), undefined);
  assert.equal(siglusWipeResolveMask(siglusWipeSourceForNativeType(900, []), 8, 8), undefined);
  assert.throws(() => siglusWipeResolveMask({kind: 'crossfade'}, 0, 8), TypeError);

  // Every procedural type the CPU path generates resolves at 32x24.
  // Types 40-44 shuffle via Math.random (native CRT rand), so only
  // shape/range are pinned for them; the rest must match byte-exact.
  const shuffled = new Set([40, 41, 42, 43, 44]);
  const options = [8, 1, 2, 3, 0];
  assert.ok(SIGLUS_WIPE_PROCEDURAL_TYPES.length >= 21, 'covers the 21-type SSR census');
  for (const type of SIGLUS_WIPE_PROCEDURAL_TYPES) {
    const resolved = siglusWipeResolveMask(siglusWipeSourceForNativeType(type, options), 32, 24);
    assert.ok(resolved, `type ${type} resolves`);
    assert.equal(resolved.values.length, 32 * 24, `type ${type} byte count`);
    assert.ok(
      resolved.softness >= 0 && resolved.softness <= 1,
      `type ${type} softness ${resolved.softness} in [0, 1]`,
    );
    if (!shuffled.has(type)) {
      assert.deepEqual(
        [...resolved.values],
        [...proceduralWipeMask(type, 32, 24, options).values],
        `type ${type} bytes match the CPU generator`,
      );
    }
  }
  assert.deepEqual(
    [...siglusWipeMaskRgbaBytes(new Uint8Array([0, 128, 255]))],
    [0, 0, 0, 0, 0, 0, 0, 128, 0, 0, 0, 255],
  );
});

// --- Quake projection -------------------------------------------------------------

test('quake uv uniforms: centre/offset/zoom conversion and shader inverse', () => {
  const size = {width: 200, height: 100};
  const identity = siglusWipeQuakeUvUniforms(
    {dx: 0, dy: 0, zoomPermille: 1000, active: false},
    size,
  );
  assert.deepEqual(
    {...identity},
    {
      centerUv: [0.5, 0.5],
      offsetUv: [0, 0],
      zoom: 1,
      active: false,
    },
  );
  const moved = siglusWipeQuakeUvUniforms(
    {dx: 10, dy: 20, zoomPermille: 1500, active: true},
    size,
    [10, -25],
  );
  // Centre: ((100+10)/200, 1 - (50-25)/100); offset y flips stage->uv.
  assert.deepEqual([...moved.centerUv], [0.55, 0.75]);
  assert.deepEqual([...moved.offsetUv], [0.05, -0.2]);
  assert.equal(moved.zoom, 1.5);
  assert.equal(moved.active, true);
  assert.throws(
    () => siglusWipeQuakeUvUniforms({dx: 0, dy: 0, zoomPermille: 0, active: false}, size),
    RangeError,
  );

  // Forward stage projection == frame-clock corner order: zoom about
  // the centre, then translate.
  const quake = {dx: 10, dy: 20, zoomPermille: 2000, active: true};
  const projected = siglusQuakeProjectStagePoint([150, 75], quake, size, [0, 0]);
  assert.deepEqual([...projected], [100 + 50 * 2 + 10, 50 + 25 * 2 + 20]);
  // Inverse: sampling at the projected point's uv returns the source uv.
  const uniforms = siglusWipeQuakeUvUniforms(quake, size);
  const sourceUv = [150 / 200, 1 - 75 / 100];
  const projectedUv = [projected[0] / 200, 1 - projected[1] / 100];
  const recovered = siglusQuakeSampleUv(projectedUv, uniforms);
  assert.ok(Math.abs(recovered[0] - sourceUv[0]) < 1e-12, `u ${recovered[0]} ~ ${sourceUv[0]}`);
  assert.ok(Math.abs(recovered[1] - sourceUv[1]) < 1e-12, `v ${recovered[1]} ~ ${sourceUv[1]}`);
  // Explicit shader arithmetic: c + (uv - c - o) / zoom.
  const manual = siglusQuakeSampleUv([1, 1], {
    centerUv: [0.5, 0.5],
    offsetUv: [0.1, 0],
    zoom: 2,
    active: true,
  });
  assert.deepEqual([...manual], [0.7, 0.75]);
  assert.throws(() => siglusQuakeSampleUv([0, 0], {...uniforms, zoom: 0}), RangeError);
});

test('quake uniforms reuse the frame-clock waveform at the same frozen timestamp', () => {
  // Zoom quake power 128: peak 2000 / mid 1500 at 0x60a6f1..0x60a705.
  const zoomSpec = {
    started: T0,
    type: 2,
    period: 400,
    cycles: 1,
    decayCycles: 1,
    power: 128,
  };
  const vecSpec = {
    started: T0,
    type: 0,
    period: 400,
    cycles: 0,
    decayCycles: 0,
    power: 10,
    direction: [1, 0],
  };
  for (const elapsed of [0, 50, 100, 200, 300, 799, 900]) {
    const evaluated = evaluateSiglusQuakeFrame([zoomSpec, vecSpec], T0 + elapsed);
    const uniforms = siglusWipeQuakeUvUniforms(evaluated, {width: 200, height: 100});
    assert.equal(uniforms.zoom, evaluated.zoomPermille / 1000, `zoom at ${elapsed}ms`);
    const plusZero = (v) => (v === 0 ? 0 : v);
    assert.deepEqual(
      [...uniforms.offsetUv],
      [evaluated.dx / 200, plusZero(-evaluated.dy / 100)],
      `offset at ${elapsed}ms`,
    );
  }
  assert.equal(
    siglusWipeQuakeUvUniforms(evaluateSiglusQuakeFrame([zoomSpec], T0 + 200), {
      width: 200,
      height: 100,
    }).zoom,
    2,
    'peak permille 2000 at the half period',
  );
});

// --- Strict mock WebGL2 -----------------------------------------------------------

const GL_CONSTANTS = {
  VERTEX_SHADER: 0x8b31,
  FRAGMENT_SHADER: 0x8b30,
  COMPILE_STATUS: 0x8b81,
  LINK_STATUS: 0x8b82,
  ARRAY_BUFFER: 0x8892,
  ELEMENT_ARRAY_BUFFER: 0x8893,
  STATIC_DRAW: 0x88e4,
  FLOAT: 0x1406,
  UNSIGNED_INT: 0x1405,
  UNSIGNED_BYTE: 0x1401,
  TRIANGLES: 0x0004,
  TEXTURE0: 0x84c0,
  TEXTURE_2D: 0x0de1,
  RGBA8: 0x8058,
  RGBA: 0x1908,
  TEXTURE_MIN_FILTER: 0x2801,
  TEXTURE_MAG_FILTER: 0x2800,
  TEXTURE_WRAP_S: 0x2802,
  TEXTURE_WRAP_T: 0x2803,
  NEAREST: 0x2600,
  LINEAR: 0x2601,
  CLAMP_TO_EDGE: 0x812f,
  FRAMEBUFFER: 0x8d40,
  COLOR_ATTACHMENT0: 0x8ce0,
  FRAMEBUFFER_COMPLETE: 0x8d40,
  COLOR_BUFFER_BIT: 0x4000,
  BLEND: 0x0be2,
  SCISSOR_TEST: 0x0c11,
  UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
  UNPACK_FLIP_Y_WEBGL: 0x9240,
  UNPACK_ALIGNMENT: 0x0cf5,
};

class MockGl {
  constructor() {
    Object.assign(this, GL_CONSTANTS);
    this.contextLostFlag = false;
    this.failCompileType = null;
    this.failLink = false;
    this.incompleteFbo = false;
    this.nextId = 1;
    this.live = {
      shader: new Set(),
      program: new Set(),
      vao: new Set(),
      buffer: new Set(),
      texture: new Set(),
      framebuffer: new Set(),
    };
    this.created = {shader: [], program: [], vao: [], buffer: [], texture: [], framebuffer: []};
    this.deleted = {shader: [], program: [], vao: [], buffer: [], texture: [], framebuffer: []};
    this.doubleDeletes = [];
    this.draws = [];
    this.clears = [];
    this.texImages = new Map();
    this.texParams = [];
    this.program = null;
    this.vao = null;
    this.arrayBufferImpl = null;
    this.elementBuffer = null;
    this.elementBufferData = null;
    this.activeUnit = 0;
    this.boundTextures = new Map();
    this.framebuffer = null;
    this.viewportRect = null;
    this.blendEnabled = true;
    this.scissorEnabled = false;
    this.uniforms = new Map();
    this.attribs = new Map();
  }

  track(kind, object) {
    this.live[kind].add(object);
    this.created[kind].push(object);
    return object;
  }

  deleteKind(kind, object) {
    this.deleted[kind].push(object);
    if (!this.live[kind].has(object)) {
      this.doubleDeletes.push(object);
      throw new Error(`strict mock: double delete of ${kind}`);
    }
    this.live[kind].delete(object);
  }

  assertLive(kind, object, what) {
    if (object !== null && object !== undefined && !this.live[kind].has(object)) {
      throw new Error(`strict mock: ${what} is not a live ${kind}`);
    }
  }

  createShader(type) {
    assert.ok(type === this.VERTEX_SHADER || type === this.FRAGMENT_SHADER);
    return this.track('shader', {
      kind: 'shader',
      id: this.nextId++,
      type,
      source: null,
      compiled: false,
    });
  }
  shaderSource(shader, source) {
    this.assertLive('shader', shader, 'shaderSource');
    shader.source = source;
  }
  compileShader(shader) {
    this.assertLive('shader', shader, 'compileShader');
    shader.compiled = this.failCompileType !== shader.type;
  }
  getShaderParameter(shader, name) {
    this.assertLive('shader', shader, 'getShaderParameter');
    assert.equal(name, this.COMPILE_STATUS);
    return shader.compiled;
  }
  getShaderInfoLog() {
    return 'mock shader log';
  }
  deleteShader(shader) {
    this.deleteKind('shader', shader);
  }

  createProgram() {
    return this.track('program', {kind: 'program', id: this.nextId++});
  }
  attachShader(program, shader) {
    this.assertLive('program', program, 'attachShader(program)');
    this.assertLive('shader', shader, 'attachShader(shader)');
  }
  linkProgram(program) {
    this.assertLive('program', program, 'linkProgram');
  }
  getProgramParameter(program, name) {
    this.assertLive('program', program, 'getProgramParameter');
    assert.equal(name, this.LINK_STATUS);
    return !this.failLink;
  }
  getProgramInfoLog() {
    return 'mock link log';
  }
  deleteProgram(program) {
    this.deleteKind('program', program);
    if (this.program === program) this.program = null;
  }
  useProgram(program) {
    this.assertLive('program', program, 'useProgram');
    this.program = program;
  }
  getUniformLocation(program, name) {
    this.assertLive('program', program, 'getUniformLocation');
    return {program, name};
  }
  recordUniform(location, value) {
    if (this.program === null) throw new Error('strict mock: uniform set without a program');
    if (!location || location.program !== this.program)
      throw new Error('strict mock: uniform location for another program');
    this.uniforms.set(location.name, value);
  }
  uniform1i(loc, v) {
    this.recordUniform(loc, v);
  }
  uniform1f(loc, v) {
    this.recordUniform(loc, v);
  }
  uniform2f(loc, x, y) {
    this.recordUniform(loc, [x, y]);
  }

  createVertexArray() {
    return this.track('vao', {kind: 'vao', id: this.nextId++});
  }
  bindVertexArray(vao) {
    this.assertLive('vao', vao, 'bindVertexArray');
    this.vao = vao;
  }
  deleteVertexArray(vao) {
    this.deleteKind('vao', vao);
    if (this.vao === vao) this.vao = null;
  }

  createBuffer() {
    return this.track('buffer', {kind: 'buffer', id: this.nextId++});
  }
  bindBuffer(target, buffer) {
    assert.ok(target === this.ARRAY_BUFFER || target === this.ELEMENT_ARRAY_BUFFER);
    this.assertLive('buffer', buffer, 'bindBuffer');
    if (target === this.ARRAY_BUFFER) this.arrayBufferImpl = buffer;
    else this.elementBuffer = buffer;
  }
  deleteBuffer(buffer) {
    this.deleteKind('buffer', buffer);
  }
  bufferData(target, data, usage) {
    assert.ok(target === this.ARRAY_BUFFER || target === this.ELEMENT_ARRAY_BUFFER);
    const bound = target === this.ARRAY_BUFFER ? this.arrayBufferImpl : this.elementBuffer;
    assert.ok(bound, 'bufferData without a bound buffer');
    if (target === this.ELEMENT_ARRAY_BUFFER) this.elementBufferData = Array.from(data);
    assert.equal(usage, this.STATIC_DRAW);
  }
  enableVertexAttribArray(index) {
    assert.ok(this.vao, 'enableVertexAttribArray without VAO');
    this.attribs.set(index, this.attribs.get(index) ?? {});
  }
  vertexAttribPointer(index, size, type, normalized, stride, offset) {
    assert.ok(this.vao && this.arrayBufferImpl, 'vertexAttribPointer needs VAO+VBO');
    const record = this.attribs.get(index) ?? {};
    Object.assign(record, {size, type, normalized, stride, offset, buffer: this.arrayBufferImpl});
    this.attribs.set(index, record);
  }

  createTexture() {
    return this.track('texture', {kind: 'texture', id: this.nextId++});
  }
  deleteTexture(texture) {
    this.deleteKind('texture', texture);
  }
  bindTexture(target, texture) {
    assert.equal(target, this.TEXTURE_2D);
    this.assertLive('texture', texture, 'bindTexture');
    this.boundTextures.set(this.activeUnit, texture);
  }
  activeTexture(unit) {
    this.activeUnit = unit - this.TEXTURE0;
    assert.ok(this.activeUnit >= 0);
  }
  texImage2D(target, level, internalFormat, width, height, border, format, type, pixels) {
    assert.equal(target, this.TEXTURE_2D);
    assert.ok(width > 0 && height > 0);
    const bound = this.boundTextures.get(this.activeUnit);
    this.texImages.set(bound, {
      width,
      height,
      pixels: pixels ? Uint8Array.from(pixels) : null,
    });
  }
  texParameteri(target, name, value) {
    assert.equal(target, this.TEXTURE_2D);
    this.texParams.push({texture: this.boundTextures.get(this.activeUnit), name, value});
  }
  pixelStorei() {}

  createFramebuffer() {
    return this.track('framebuffer', {kind: 'framebuffer', id: this.nextId++});
  }
  bindFramebuffer(target, framebuffer) {
    assert.equal(target, this.FRAMEBUFFER);
    this.assertLive('framebuffer', framebuffer, 'bindFramebuffer');
    this.framebuffer = framebuffer;
  }
  framebufferTexture2D(target, attachment, textTarget, texture, level) {
    assert.equal(target, this.FRAMEBUFFER);
    assert.equal(attachment, this.COLOR_ATTACHMENT0);
    assert.ok(this.framebuffer, 'framebufferTexture2D without bound FBO');
    this.assertLive('texture', texture, 'framebufferTexture2D');
  }
  checkFramebufferStatus(target) {
    assert.equal(target, this.FRAMEBUFFER);
    assert.ok(this.framebuffer, 'checkFramebufferStatus without FBO');
    return this.incompleteFbo ? 0x8cd7 : this.FRAMEBUFFER_COMPLETE;
  }
  deleteFramebuffer(framebuffer) {
    this.deleteKind('framebuffer', framebuffer);
  }

  viewport(x, y, width, height) {
    this.viewportRect = [x, y, width, height];
  }
  enable(cap) {
    if (cap === this.BLEND) this.blendEnabled = true;
    else throw new Error(`strict mock: unexpected enable ${cap}`);
  }
  disable(cap) {
    if (cap === this.BLEND) this.blendEnabled = false;
    else if (cap === this.SCISSOR_TEST) this.scissorEnabled = false;
    else throw new Error(`strict mock: unexpected disable ${cap}`);
  }
  clearColor(r, g, b, a) {
    this.clearColorValue = [r, g, b, a];
  }
  clear(mask) {
    assert.equal(mask, this.COLOR_BUFFER_BIT);
    this.clears.push({color: this.clearColorValue, target: this.framebuffer});
  }

  drawElements(mode, count, type, offset) {
    assert.equal(mode, this.TRIANGLES);
    assert.equal(type, this.UNSIGNED_INT);
    assert.equal(offset, 0);
    assert.equal(count, 6, 'one fullscreen quad');
    assert.ok(this.program, 'drawElements needs a program');
    assert.ok(this.vao, 'drawElements needs a VAO');
    assert.ok(this.elementBuffer, 'drawElements needs an IBO');
    assert.deepEqual(this.elementBufferData, [0, 1, 2, 0, 2, 3]);
    const uniforms = {};
    for (const [name, value] of this.uniforms)
      uniforms[name] = Array.isArray(value) ? [...value] : value;
    this.draws.push({
      count,
      target: this.framebuffer,
      texture0: this.boundTextures.get(0) ?? null,
      texture1: this.boundTextures.get(1) ?? null,
      texture2: this.boundTextures.get(2) ?? null,
      blendEnabled: this.blendEnabled,
      viewport: this.viewportRect ? [...this.viewportRect] : null,
      uniforms,
    });
  }

  isContextLost() {
    return this.contextLostFlag;
  }
}

class MockContextTarget {
  constructor() {
    this.listeners = new Map();
    this.prevented = 0;
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
  }
  removeEventListener(type, listener) {
    this.listeners.get(type)?.delete(listener);
  }
  dispatch(type) {
    const event = {
      type,
      preventDefault: () => {
        this.prevented++;
      },
    };
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }
}

function texRef(gl, width = 4, height = 4) {
  return {texture: gl.createTexture(), width, height};
}

function assertZeroLeak(gl, callerRefs = []) {
  for (const ref of callerRefs) {
    if (ref?.texture && gl.live.texture.has(ref.texture)) gl.deleteTexture(ref.texture);
  }
  assert.deepEqual(gl.doubleDeletes, [], 'no GL object deleted twice');
  for (const kind of ['shader', 'program', 'vao', 'buffer', 'texture', 'framebuffer']) {
    assert.equal(gl.live[kind].size, 0, `no live ${kind} leaks`);
    assert.equal(gl.deleted[kind].length, gl.created[kind].length, `${kind} delete count`);
    assert.deepEqual(new Set(gl.deleted[kind]), new Set(gl.created[kind]), `${kind} set`);
  }
}

test('setup compiles the wipe program once, fixes the fullscreen quad and fallback mask', () => {
  const gl = new MockGl();
  assert.deepEqual(
    SIGLUS_WIPE_UNIFORMS.map((u) => [u.name, u.glslType, u.textureUnit ?? null]),
    [
      ['uFront', 'sampler2D', 0],
      ['uBack', 'sampler2D', 1],
      ['uMask', 'sampler2D', 2],
      ['uMode', 'int', null],
      ['uProgress', 'float', null],
      ['uSlope', 'float', null],
      ['uIntercept', 'float', null],
      ['uQuakeCenterUv', 'vec2', null],
      ['uQuakeOffsetUv', 'vec2', null],
      ['uQuakeZoom', 'float', null],
    ],
  );
  assert.equal(SIGLUS_WIPE_TEXTURE_UNITS.front, 0);
  assert.ok(SIGLUS_WIPE_FRAGMENT_SHADER_SOURCE.includes('clamp(uSlope * m + uIntercept'));
  assert.ok(SIGLUS_WIPE_FRAGMENT_SHADER_SOURCE.includes('/ uQuakeZoom'));
  assert.ok(SIGLUS_WIPE_VERTEX_SHADER_SOURCE.startsWith('#version 300 es'));
  const presenter = new SiglusWebGl2WipePresenter(gl);
  assert.equal(gl.created.program.length, 1);
  assert.equal(gl.created.vao.length, 1);
  assert.equal(gl.created.buffer.length, 2, 'VBO + IBO');
  assert.equal(gl.created.texture.length, 1, 'fallback mask only');
  assert.equal(gl.created.shader.length, 2);
  assert.equal(gl.deleted.shader.length, 2, 'shader objects deleted after link');
  const fragment = gl.created.shader.find((s) => s.type === gl.FRAGMENT_SHADER);
  assert.equal(fragment.source, SIGLUS_WIPE_FRAGMENT_SHADER_SOURCE);
  assert.deepEqual(gl.attribs.get(0), {
    size: 2,
    type: gl.FLOAT,
    normalized: false,
    stride: 8,
    offset: 0,
    buffer: gl.created.buffer[0],
  });
  assert.deepEqual(gl.elementBufferData, [0, 1, 2, 0, 2, 3]);
  const fallback = gl.created.texture[0];
  assert.deepEqual([...gl.texImages.get(fallback).pixels], [0, 0, 0, 0]);
  assert.deepEqual(
    {...presenter.stats},
    {
      presents: 0,
      captures: 0,
      maskUploads: 0,
      maskCacheHits: 0,
      fboCreated: 0,
      pairsAcquired: 0,
      pairsReleased: 0,
      pairsInUse: 0,
      pairsPooled: 0,
    },
  );
  presenter.dispose();
  assertZeroLeak(gl);
});

test('constructor rejects bad contexts/options; compile and link failures clean up', () => {
  assert.throws(() => new SiglusWebGl2WipePresenter(null), TypeError);
  assert.throws(() => new SiglusWebGl2WipePresenter({}), TypeError);
  const gl = new MockGl();
  assert.throws(() => new SiglusWebGl2WipePresenter(gl, {fboPoolSize: 0}), TypeError);
  assert.throws(() => new SiglusWebGl2WipePresenter(gl, {maskCacheSize: 0}), TypeError);
  assert.equal(gl.created.program.length, 0);

  const failCompile = new MockGl();
  failCompile.failCompileType = failCompile.FRAGMENT_SHADER;
  assert.throws(() => new SiglusWebGl2WipePresenter(failCompile), /compile failed/);
  assert.equal(failCompile.created.program.length, 0);
  assert.equal(failCompile.deleted.shader.length, 2);
  assert.deepEqual(failCompile.doubleDeletes, []);

  const failLink = new MockGl();
  failLink.failLink = true;
  assert.throws(() => new SiglusWebGl2WipePresenter(failLink), /link failed/);
  assert.equal(failLink.created.program.length, 1);
  assert.equal(failLink.deleted.program.length, 1);
  assert.equal(failLink.deleted.shader.length, 2);
  assert.deepEqual(failLink.doubleDeletes, []);
});

test('stage pair pool: capture binds/clears, reuse at size, recreate on resize, exhaustion', () => {
  const gl = new MockGl();
  const presenter = new SiglusWebGl2WipePresenter(gl, {fboPoolSize: 1});
  const pair = presenter.acquireStagePair(100, 50);
  assert.equal(presenter.stats.fboCreated, 2, 'front + back surfaces');
  assert.equal(gl.created.framebuffer.length, 2);
  assert.equal(pair.front.ref.width, 100);
  assert.equal(pair.back.ref.height, 50);
  // Stage textures sample LINEAR (native surface sampling); mask NEAREST is pinned below.
  assert.ok(
    gl.texParams.some(
      (p) =>
        p.texture === pair.front.ref.texture &&
        p.name === gl.TEXTURE_MAG_FILTER &&
        p.value === gl.LINEAR,
    ),
  );
  assert.throws(() => presenter.acquireStagePair(100, 50), /pool exhausted/);
  presenter.beginStageCapture(pair, 'back');
  assert.equal(gl.framebuffer, pair.back.framebuffer);
  assert.deepEqual(gl.viewportRect, [0, 0, 100, 50]);
  assert.ok(gl.clears.some((c) => c.target === pair.back.framebuffer && c.color[3] === 0));
  assert.throws(() => presenter.beginStageCapture(pair, 'front'), /already open/);
  assert.throws(() => presenter.releaseStagePair(pair), /during stage capture/);
  presenter.endStageCapture();
  assert.equal(gl.framebuffer, null);
  assert.throws(() => presenter.endStageCapture(), /no open stage capture/);
  presenter.releaseStagePair(pair);
  assert.throws(() => presenter.releaseStagePair(pair), TypeError);
  // Same size reuses the pooled surfaces.
  const again = presenter.acquireStagePair(100, 50);
  assert.equal(again, pair);
  assert.equal(presenter.stats.fboCreated, 2);
  presenter.releaseStagePair(again);
  // A different size deletes the free entry and recreates it.
  const resized = presenter.acquireStagePair(60, 40);
  assert.notEqual(resized, pair);
  assert.equal(presenter.stats.fboCreated, 4);
  assert.equal(gl.deleted.framebuffer.length, 2, 'old-size surfaces deleted');
  assert.equal(presenter.stats.captures, 1);
  presenter.releaseStagePair(resized);
  presenter.dispose();
  assertZeroLeak(gl);
});

test('incomplete FBO throws, deletes its allocations, and the presenter stays usable', () => {
  const gl = new MockGl();
  const presenter = new SiglusWebGl2WipePresenter(gl);
  gl.incompleteFbo = true;
  assert.throws(() => presenter.acquireStagePair(10, 10), /incomplete/);
  assert.equal(gl.created.framebuffer.length, gl.deleted.framebuffer.length);
  assert.equal(gl.created.texture.length, 1 + gl.deleted.texture.length, 'only fallback lives');
  assert.equal(presenter.stats.fboCreated, 0);
  assert.equal(presenter.stats.pairsPooled, 0);
  gl.incompleteFbo = false;
  const pair = presenter.acquireStagePair(10, 10);
  assert.equal(presenter.stats.pairsInUse, 1);
  presenter.releaseStagePair(pair);
  presenter.dispose();
  assertZeroLeak(gl);
});

test('present crossfade: uniforms, texture units, blend off, one fullscreen draw', () => {
  const gl = new MockGl();
  const presenter = new SiglusWebGl2WipePresenter(gl);
  const front = texRef(gl);
  const back = texRef(gl);
  const fallback = gl.created.texture[0];
  presenter.present({front, back, mode: 'crossfade', progress01: 0.25, width: 100, height: 50});
  assert.equal(gl.draws.length, 1);
  const draw = gl.draws[0];
  assert.equal(draw.texture0, front.texture);
  assert.equal(draw.texture1, back.texture);
  assert.equal(draw.texture2, fallback, 'mask unit falls back to the 1x1 transparent texture');
  assert.equal(draw.blendEnabled, false, 'present replaces; the shader evaluates the over step');
  assert.equal(draw.target, null);
  assert.deepEqual(draw.viewport, [0, 0, 100, 50]);
  assert.equal(draw.uniforms.uMode, 0);
  assert.equal(draw.uniforms.uProgress, 0.25);
  assert.equal(draw.uniforms.uFront, 0);
  assert.equal(draw.uniforms.uBack, 1);
  assert.equal(draw.uniforms.uMask, 2);
  assert.deepEqual(draw.uniforms.uQuakeCenterUv, [0.5, 0.5]);
  assert.deepEqual(draw.uniforms.uQuakeOffsetUv, [0, 0]);
  assert.equal(draw.uniforms.uQuakeZoom, 1);
  // Validation precedes any draw.
  assert.throws(
    () => presenter.present({front, back, mode: 'mask', progress01: 0.5, width: 10, height: 10}),
    /mask texture/,
  );
  assert.throws(
    () =>
      presenter.present({
        front,
        back,
        mode: 'crossfade',
        progress01: Number.NaN,
        width: 10,
        height: 10,
      }),
    TypeError,
  );
  assert.throws(
    () => presenter.present({front, back, mode: 'nope', progress01: 0, width: 10, height: 10}),
    TypeError,
  );
  assert.equal(gl.draws.length, 1);
  presenter.dispose();
  assertZeroLeak(gl, [front, back]);
});

test('present mask: slope/intercept uniforms match the CPU transfer; mask uploads NEAREST', () => {
  const gl = new MockGl();
  const presenter = new SiglusWebGl2WipePresenter(gl);
  const front = texRef(gl);
  const back = texRef(gl);
  const prepared = presenter.prepareWipeMask(siglusWipeSourceForNativeType(100, [0, 0]), 16, 8);
  assert.equal(prepared.width, 16);
  assert.equal(prepared.softness, 0);
  const uploaded = gl.texImages.get(prepared.ref.texture);
  assert.deepEqual(
    [...uploaded.pixels],
    [...siglusWipeMaskRgbaBytes(proceduralWipeMask(100, 16, 8, [0, 0]).values)],
    'uploaded RGBA alpha bytes equal the CPU raster',
  );
  assert.ok(
    gl.texParams.some(
      (p) =>
        p.texture === prepared.ref.texture &&
        p.name === gl.TEXTURE_MIN_FILTER &&
        p.value === gl.NEAREST,
    ),
    'mask samples NEAREST for texel-exactness',
  );
  presenter.present({
    front,
    back,
    mode: 'mask',
    progress01: 0.5,
    mask: prepared.ref,
    softness: prepared.softness,
    width: 16,
    height: 8,
  });
  const draw = gl.draws.at(-1);
  const {slope, intercept} = siglusWipeSlopeIntercept(0, 0.5);
  assert.equal(draw.uniforms.uMode, 1);
  assert.equal(draw.uniforms.uSlope, slope);
  assert.equal(draw.uniforms.uIntercept, intercept);
  assert.equal(draw.uniforms.uProgress, 0.5);
  assert.equal(draw.texture2, prepared.ref.texture);
  presenter.dispose();
  assertZeroLeak(gl, [front, back]);
});

test('presentFrame: one frozen timestamp drives wipe progress and quake together', () => {
  const gl = new MockGl();
  const presenter = new SiglusWebGl2WipePresenter(gl);
  const front = texRef(gl, 200, 100);
  const back = texRef(gl, 200, 100);
  const zoomSpec = {
    started: T0,
    type: 2,
    period: 400,
    cycles: 1,
    decayCycles: 1,
    power: 128,
  };
  const vecSpec = {
    started: T0,
    type: 0,
    period: 400,
    cycles: 0,
    decayCycles: 0,
    power: 10,
    direction: [1, 0],
  };
  const clock = {started: T0, duration: 400, speedMode: 0};
  const result = presenter.presentFrame({
    now: T0 + 200,
    clock,
    source: siglusWipeSourceForNativeType(100, [0, 0]),
    front,
    back,
    width: 200,
    height: 100,
    quakes: [zoomSpec, vecSpec],
  });
  assert.equal(result.mode, 'mask');
  assert.equal(result.progress01, 0.5);
  assert.equal(result.finished, false);
  assert.deepEqual({...result.state}, {...siglusWipeStateAt(clock, T0 + 200)});
  const evaluated = evaluateSiglusQuakeFrame([zoomSpec, vecSpec], T0 + 200);
  assert.deepEqual({...result.quake}, {...evaluated});
  assert.equal(result.quakeUniforms.zoom, evaluated.zoomPermille / 1000);
  assert.equal(result.quakeUniforms.zoom, 2, 'zoom peak at the half period (0x60a6f1)');
  const draw = gl.draws.at(-1);
  assert.equal(draw.uniforms.uProgress, result.progress01, 'shader progress is the clock read');
  assert.equal(draw.uniforms.uQuakeZoom, result.quakeUniforms.zoom, 'shader zoom is the same read');
  assert.deepEqual(draw.uniforms.uQuakeOffsetUv, [...result.quakeUniforms.offsetUv]);

  // Instant source: finished front, crossfade mode at progress 1.
  const instant = presenter.presentFrame({
    now: T0,
    clock: {started: T0, duration: 0},
    source: siglusWipeSourceForNativeType(1),
    front,
    back,
    width: 200,
    height: 100,
  });
  assert.equal(instant.mode, 'crossfade');
  assert.equal(instant.progress01, 1);
  assert.equal(instant.finished, true);
  assert.equal(gl.draws.at(-1).uniforms.uProgress, 1);

  // Unsupported procedural type falls back to crossfade (no raster).
  const fallback = presenter.presentFrame({
    now: T0 + 100,
    clock,
    source: siglusWipeSourceForNativeType(999, []),
    front,
    back,
    width: 200,
    height: 100,
  });
  assert.equal(fallback.mode, 'crossfade');
  assert.equal(fallback.progress01, 0.25);
  assert.equal(gl.draws.at(-1).uniforms.uMode, 0);

  // Finished mask wipe still presents the front page at progress 1.
  const done = presenter.presentFrame({
    now: T0 + 400,
    clock,
    source: siglusWipeSourceForNativeType(60, [2, 3, 0]),
    front,
    back,
    width: 200,
    height: 100,
  });
  assert.equal(done.mode, 'mask');
  assert.equal(done.finished, true);
  assert.equal(done.progress01, 1);
  assert.equal(gl.draws.at(-1).uniforms.uMode, 1);
  assert.equal(presenter.stats.presents, 4);
  presenter.dispose();
  assertZeroLeak(gl, [front, back]);
});

test('mask cache: identical specs reuse one upload; eviction and release are accounted', () => {
  const gl = new MockGl();
  const presenter = new SiglusWebGl2WipePresenter(gl, {maskCacheSize: 1});
  const a1 = presenter.prepareWipeMask(siglusWipeSourceForNativeType(100, [0, 0]), 16, 8);
  const a2 = presenter.prepareWipeMask(siglusWipeSourceForNativeType(100, [0, 0]), 16, 8);
  assert.equal(a2.ref, a1.ref, 'same spec returns the cached texture');
  assert.equal(presenter.stats.maskUploads, 1);
  assert.equal(presenter.stats.maskCacheHits, 1);
  const b = presenter.prepareWipeMask(siglusWipeSourceForNativeType(100, [0, 1]), 16, 8);
  assert.notEqual(b.ref, a1.ref);
  assert.equal(presenter.stats.maskUploads, 2);
  assert.equal(gl.deleted.texture.length, 1, 'oldest entry evicted and deleted at cap 1');

  // Fan cache key ignores softness (raster depends on quadrant/reverse/size).
  const fanA = presenter.prepareWipeMask(siglusWipeSourceForNativeType(60, [0, 2, 0]), 16, 16);
  const fanB = presenter.prepareWipeMask(siglusWipeSourceForNativeType(60, [8, 2, 0]), 16, 16);
  assert.equal(fanB.ref, fanA.ref, 'same quadrant/reverse/size reuses the fan raster');
  assert.equal(fanA.softness, 0);
  assert.equal(fanB.softness, 1, 'softness is per-call even when the raster is cached');

  // Custom mask keyed by values identity; a softness change re-uploads.
  const values = new Uint8Array([0, 85, 170, 255]);
  const m1 = presenter.prepareWipeMask(
    siglusMaskWipeSource({softness: 0.5, width: 2, height: 2, values}),
    8,
    8,
  );
  const m2 = presenter.prepareWipeMask(
    siglusMaskWipeSource({softness: 0.5, width: 2, height: 2, values}),
    8,
    8,
  );
  assert.equal(m2.ref, m1.ref);
  const m3 = presenter.prepareWipeMask(
    siglusMaskWipeSource({softness: 1, width: 2, height: 2, values}),
    8,
    8,
  );
  assert.notEqual(m3.ref, m1.ref, 'softness change replaces the cached entry');
  assert.equal(m3.softness, 1);
  // Uncached upload + release.
  const loose = presenter.uploadMask({
    softness: 0,
    width: 1,
    height: 1,
    values: new Uint8Array([7]),
  });
  presenter.releaseMask(loose);
  assert.equal(gl.deleted.texture.at(-1), loose.texture);
  assert.throws(() => presenter.releaseMask(loose), TypeError);
  presenter.dispose();
  assertZeroLeak(gl);
});

test('context loss drops records without GL deletes; restore rebuilds lazily', () => {
  const gl = new MockGl();
  const target = new MockContextTarget();
  const presenter = new SiglusWebGl2WipePresenter(gl, {contextTarget: target});
  const front = texRef(gl);
  const back = texRef(gl);
  presenter.present({front, back, mode: 'crossfade', progress01: 0.5, width: 10, height: 10});
  const programBefore = gl.created.program[0];
  const deletesBefore = gl.deleted.program.length;
  target.dispatch('webglcontextlost');
  assert.equal(target.prevented, 1);
  assert.equal(presenter.contextLost, true);
  assert.throws(
    () => presenter.present({front, back, mode: 'crossfade', progress01: 0, width: 10, height: 10}),
    /lost/,
  );
  assert.equal(gl.deleted.program.length, deletesBefore, 'no GL deletes on a lost context');
  // The driver destroyed the old objects; restart the mock books so
  // the post-restore rebuild can be leak-checked exactly.
  gl.live = {
    shader: new Set(),
    program: new Set(),
    vao: new Set(),
    buffer: new Set(),
    texture: new Set(),
    framebuffer: new Set(),
  };
  gl.created = {shader: [], program: [], vao: [], buffer: [], texture: [], framebuffer: []};
  gl.deleted = {shader: [], program: [], vao: [], buffer: [], texture: [], framebuffer: []};
  gl.doubleDeletes = [];
  gl.draws.length = 0;
  target.dispatch('webglcontextrestored');
  assert.equal(presenter.contextLost, false);
  const front2 = texRef(gl);
  const back2 = texRef(gl);
  presenter.present({
    front: front2,
    back: back2,
    mode: 'crossfade',
    progress01: 1,
    width: 10,
    height: 10,
  });
  assert.equal(gl.created.program.length, 1, 'program rebuilt lazily after restore');
  assert.notEqual(gl.created.program[0], programBefore);
  presenter.dispose();
  presenter.dispose();
  assert.equal(presenter.isDisposed, true);
  assert.throws(
    () =>
      presenter.present({
        front: front2,
        back: back2,
        mode: 'crossfade',
        progress01: 0,
        width: 1,
        height: 1,
      }),
    /disposed/,
  );
  assertZeroLeak(gl, [front2, back2]);
});

test('empty custom mask and capture misuse throw without allocating', () => {
  const gl = new MockGl();
  const presenter = new SiglusWebGl2WipePresenter(gl);
  assert.throws(
    () => presenter.uploadMask({softness: 0, width: 2, height: 2, values: new Uint8Array(3)}),
    TypeError,
  );
  assert.equal(presenter.stats.maskUploads, 0);
  const pair = presenter.acquireStagePair(10, 10);
  presenter.beginStageCapture(pair, 'front');
  const front = texRef(gl);
  assert.throws(
    () =>
      presenter.present({
        front,
        back: front,
        mode: 'crossfade',
        progress01: 0,
        width: 10,
        height: 10,
      }),
    /during stage capture/,
  );
  presenter.endStageCapture();
  presenter.releaseStagePair(pair);
  assert.throws(() => presenter.beginStageCapture(pair, 'front'), TypeError);
  presenter.dispose();
  assertZeroLeak(gl, [front]);
});
