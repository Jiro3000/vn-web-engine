import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SIGLUS_MONO_WEIGHTS,
  siglusBlendGlState,
  siglusFloatToByte,
  siglusMaskFactorFloat,
  siglusMrbdFloat,
  siglusRgbTintFloat,
  siglusShaderConstants,
  siglusShadePixel,
  siglusToneCurveFloat,
} from '../dist/engines/siglus/webgl/shaders.js';
import {
  evaluateSiglusObjectFrame,
  siglusFrameEasingFunction,
  siglusGanSequenceKey,
} from '../dist/engines/siglus/webgl/frame-clock.js';
import {
  SiglusTextureCache,
  siglusToneCurveLutBytes,
} from '../dist/engines/siglus/webgl/texture-cache.js';
import {
  SIGLUS_TRANSFORM_CONSTANTS,
  siglusComposeTransformRecord,
  siglusLookAtLHMatrix,
  siglusPerspectiveFovLHMatrix,
  siglusPerspectiveOffCenterLHMatrix,
  siglusProjectToScreen,
  siglusRotateTenthsToRad,
  siglusRotationYMatrix,
  siglusRotationZMatrix,
  siglusScalePermilleToFloat,
} from '../dist/engines/siglus/webgl/transforms.js';
import {
  siglusQuakeSampleUv,
  siglusWipeBlendPixel,
  siglusWipeMaskRgbaBytes,
  siglusWipeQuakeUvUniforms,
  siglusWipeSlopeIntercept,
  siglusWipeSoftnessSlope,
  siglusWipeSourceForNativeType,
  siglusWipeStateAt,
} from '../dist/engines/siglus/webgl/wipes.js';
import {
  SIGLUS_HIT_ALPHA_THRESHOLD,
  siglusAlphaTestPasses,
  siglusButtonDrawState,
  siglusButtonHitContains,
  siglusHitTestQuad,
  siglusHitTestQuads,
} from '../dist/engines/siglus/webgl/hit-test.js';
import {
  siglusComposerClipEmpty,
  siglusComposerCornersFromRect,
  siglusComposerEffectBytes,
  siglusComposerEffectInRange,
  siglusComposerIntersectClip,
  siglusComposerResolveColor,
} from '../dist/engines/siglus/webgl/composer.js';
import {
  partitionSiglusHybridZOrder,
  siglusIntEventNeedsContinuousFrames,
  siglusObjectNeedsContinuousFrames,
  siglusWebGlLiveQuakeUniforms,
  siglusWebGlWipeSourceForStageSpec,
  siglusWipeNeedsContinuousFrames,
} from '../dist/engines/siglus/display-webgl.js';

/**
 * Slice 12 mutation killers for src/engines/siglus/webgl/*.ts.
 * Every expectation is derived from the native 1.1.141.3 semantics cited
 * in each module header (objdump-verified VAs in the mutant descriptions)
 * and evaluated at the frozen timestamp T0 — no wall clock is ever read.
 */
const T0 = 10000;

function assertNear(actual, expected, tolerance, message) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${message ?? 'near'}: expected ${actual} within ${tolerance} of ${expected}`,
  );
}

function makeObject(overrides = {}) {
  return {
    name: 'obj',
    frames: [{image: {}, width: 100, height: 50, x: 0, y: 0, centerX: 0, centerY: 0}],
    x: 0,
    y: 0,
    visible: true,
    pattern: 0,
    ...overrides,
  };
}

const ZERO_COLOR = {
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
};

// --- shaders.ts ------------------------------------------------------------

test('webgl-killer shaders: g_Mono weights and /255 constant packing (0xa8333c, 0x70e829)', () => {
  assert.deepEqual([...SIGLUS_MONO_WEIGHTS], [0.2989, 0.5886, 0.1145]);
  const {c0, c1, c2} = siglusShaderConstants({
    mono: 255,
    reverse: 0,
    bright: 128,
    dark: 255,
    colorR: 255,
    colorG: 0,
    colorB: 0,
    colorRate: 0,
    addR: 0,
    addG: 0,
    addB: 51,
  });
  assert.deepEqual([...c0], [1, 0, 128 / 255, 1]);
  assert.deepEqual([...c1], [1, 0, 0, 0]);
  assert.equal(c2[2], 51 / 255);
});

test('webgl-killer shaders: round-half-up byte conversion', () => {
  assert.equal(siglusFloatToByte(0), 0);
  assert.equal(siglusFloatToByte(1), 255);
  assert.equal(siglusFloatToByte(0.5), 128, '127.5 rounds half up to 128');
  assert.equal(siglusFloatToByte(0.25), 64, '63.75 rounds to 64');
});

test('webgl-killer shaders: MRBD mono dots the original texel (0xa83fa0)', () => {
  const monoOnly = siglusMrbdFloat([1, 0, 0, 0.5], [1, 0, 0, 0]);
  for (const ch of [0, 1, 2]) assertNear(monoOnly[ch], 0.2989, 1e-12, `mono channel ${ch}`);
  assert.equal(monoOnly[3], 0.5);
  const reversedThenMono = siglusMrbdFloat([1, 0, 0, 1], [1, 1, 0, 0]);
  for (const ch of [0, 1, 2])
    assertNear(reversedThenMono[ch], 0.2989, 1e-12, `reversed+mono channel ${ch}`);
});

test('webgl-killer shaders: RGB tint adds g_C2 after the lerp (0xa840c0)', () => {
  const out = siglusRgbTintFloat([0.2, 0.4, 0.6, 0.7], [1, 0, 0.5, 0.5], [0.1, 0.2, 0.3]);
  assertNear(out[0], 0.7, 1e-12, 'r tint+add');
  assertNear(out[1], 0.4, 1e-12, 'g tint+add');
  assertNear(out[2], 0.85, 1e-12, 'b tint+add');
  assert.equal(out[3], 0.7);
});

test('webgl-killer shaders: tonecurve retains alpha; mask factor uses mask alpha', () => {
  const curve = {
    monochrome: 0,
    channels: [
      Array.from({length: 256}, (_, i) => i),
      Array.from({length: 256}, (_, i) => 255 - i),
      Array.from({length: 256}, (_, i) => i),
    ],
  };
  const toned = siglusToneCurveFloat([0.5, 0.5, 0.5, 0.25], curve);
  assert.deepEqual([...toned], [128 / 255, 127 / 255, 128 / 255, 0.25]);
  assertNear(siglusMaskFactorFloat([255, 255, 255, 0]), 0, 1e-12, 'transparent mask kills alpha');
  assertNear(
    siglusMaskFactorFloat([255, 0, 0, 128]),
    0.2989 * (128 / 255),
    1e-12,
    'mask factor includes alpha',
  );
});

test('webgl-killer shaders: blend fallback is NORMAL; alpha==ref passes GREATEREQUAL', () => {
  assert.equal(siglusBlendGlState(99).mode, 'NORMAL');
  assert.equal(siglusBlendGlState(-1).mode, 'NORMAL');
  assert.equal(siglusBlendGlState(0).mode, 'NORMAL');
  assert.equal(siglusBlendGlState(2).mode, 'REVSUBTRACT');
  const atRef = siglusShadePixel({texel: [10, 20, 30, 1], color: {}});
  assert.notEqual(atRef, null, 'alpha byte 1 equals ref 1 and passes');
  assert.equal(atRef[3], 1);
  assert.equal(siglusShadePixel({texel: [10, 20, 30, 0], color: {}}), null, 'alpha 0 discards');
});

// --- frame-clock.ts --------------------------------------------------------

test('webgl-killer frame-clock: tuple quadratic easings and unknown-easing hold', () => {
  const withOpacity = (easing, start, target) =>
    makeObject({
      transparency: 255,
      opacity: [target, 1000, 0, easing, start],
      opacityStarted: T0,
    });
  assert.equal(
    evaluateSiglusObjectFrame(withOpacity(1, 0, 1000), T0 + 250).transparency,
    62,
    'quadratic-in trunc(1000*250^2/1000^2)=62',
  );
  assert.equal(
    evaluateSiglusObjectFrame(withOpacity(2, 0, 1000), T0 + 250).transparency,
    437,
    'quadratic-out 1000-trunc(1000*750^2/1000^2)=437',
  );
  assert.equal(
    evaluateSiglusObjectFrame(withOpacity(99, 200, 900), T0 + 250).transparency,
    200,
    'unknown easing holds the start value',
  );
});

test('webgl-killer frame-clock: transparency trunc-by-255 chain and alpha low byte', () => {
  const chained = makeObject({frames: [], transparency: 255, trOffsets: [128]});
  assert.equal(evaluateSiglusObjectFrame(chained, T0).transparency, 128, 'trunc(255*128/255)');
  const wrapped = makeObject({frames: [], transparency: 300});
  const quad = evaluateSiglusObjectFrame(wrapped, T0);
  assert.equal(quad.transparency, 300);
  assert.equal(quad.alphaByte, 44, '300 & 0xff keeps the low byte (0x6388e6)');
  assertNear(quad.alpha, 44 / 255, 1e-12, 'alpha from low byte');
});

test('webgl-killer frame-clock: GAN cumulative-end >= and nonpositive total frame 0', () => {
  const frames = [
    {pattern: 10, x: 1, y: 2, alpha: 200, duration: 100},
    {pattern: 11, x: 3, y: 4, alpha: 100, duration: 100},
    {pattern: 12, x: 5, y: 6, alpha: 50, duration: 100},
  ];
  const context = {ganSequences: new Map([[siglusGanSequenceKey('anim', 2), frames]])};
  const ganObject = makeObject({
    pattern: 99,
    gan: {file: 'anim', sequence: 2, loop: true, started: T0},
  });
  assert.equal(
    evaluateSiglusObjectFrame(ganObject, T0 + 100, context).gan.frameIndex,
    0,
    'first cumulative end >= phase wins at the boundary (0x6924b9)',
  );
  const zeroFrames = frames.map((f) => ({...f, duration: 0}));
  const zeroContext = {ganSequences: new Map([[siglusGanSequenceKey('anim', 2), zeroFrames]])};
  const zero = evaluateSiglusObjectFrame(ganObject, T0 + 500, zeroContext);
  assert.equal(zero.gan.frameIndex, 0, 'nonpositive total still selects frame 0 (0x692440)');
  assert.equal(zero.gan.pattern, 10);
});

test('webgl-killer frame-clock: steps jump-start, WAAPI alternate, rotateZ tenths', () => {
  const jumpStart = siglusFrameEasingFunction('steps(4, jump-start)');
  assert.equal(jumpStart(0), 0.25);
  assert.equal(jumpStart(0.26), 0.5);
  const alternate = makeObject({
    x: 200,
    positionEvents: {
      x: {
        from: 0,
        started: T0,
        time: {duration: 1000, iterations: Infinity, direction: 'alternate', easing: 'linear'},
      },
    },
  });
  assert.equal(
    evaluateSiglusObjectFrame(alternate, T0 + 1250).x,
    150,
    'second (odd) alternate iteration runs backwards: 200*0.75',
  );
  const rotated = evaluateSiglusObjectFrame(makeObject({rotateZ: 900}), T0);
  assertNear(rotated.corners[1][0], 0, 1e-6, '90 degree TR x');
  assertNear(rotated.corners[1][1], 100, 1e-6, '90 degree TR y (900 tenths = 90deg)');
});

// --- texture-cache.ts (compact mock GL) ------------------------------------

const GL_CONSTANTS = {
  TEXTURE_2D: 0x0de1,
  RGBA8: 0x8058,
  RGBA: 0x1908,
  UNSIGNED_BYTE: 0x1401,
  TEXTURE_MIN_FILTER: 0x2801,
  TEXTURE_MAG_FILTER: 0x2800,
  TEXTURE_WRAP_S: 0x2802,
  TEXTURE_WRAP_T: 0x2803,
  NEAREST: 0x2600,
  LINEAR: 0x2601,
  CLAMP_TO_EDGE: 0x812f,
  MAX_TEXTURE_SIZE: 0x0d33,
  UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
  UNPACK_FLIP_Y_WEBGL: 0x9240,
  UNPACK_COLORSPACE_CONVERSION_WEBGL: 0x9243,
  UNPACK_ALIGNMENT: 0x0cf5,
  UNPACK_ROW_LENGTH: 0x0cf3,
  UNPACK_SKIP_PIXELS: 0x0cf4,
  UNPACK_SKIP_ROWS: 0x0cf6,
  NONE: 0,
};

class MockGl {
  constructor() {
    Object.assign(this, GL_CONSTANTS);
    this.nextId = 1;
    this.bound = null;
    this.live = new Set();
    this.log = [];
    this.paramsByTexture = new Map();
  }
  createTexture() {
    const texture = {id: this.nextId++};
    this.live.add(texture);
    return texture;
  }
  deleteTexture(texture) {
    this.live.delete(texture);
  }
  bindTexture(_target, texture) {
    this.bound = texture;
  }
  pixelStorei(name, value) {
    this.log.push({type: 'pixelStore', name, value});
  }
  texImage2D() {
    this.log.push({type: 'texImage'});
  }
  texSubImage2D() {
    this.log.push({type: 'texSub'});
  }
  texParameteri(_target, name, value) {
    if (!this.paramsByTexture.has(this.bound)) this.paramsByTexture.set(this.bound, new Map());
    this.paramsByTexture.get(this.bound).set(name, value);
  }
  getParameter(name) {
    return name === this.MAX_TEXTURE_SIZE ? 16384 : null;
  }
  isContextLost() {
    return false;
  }
  paramsFor(texture) {
    return this.paramsByTexture.get(texture);
  }
}

function identityCurve() {
  return {
    monochrome: 0,
    channels: [
      Array.from({length: 256}, (_, i) => i),
      Array.from({length: 256}, (_, i) => i),
      Array.from({length: 256}, (_, i) => i),
    ],
  };
}

function rgbaBytes(width, height) {
  return new Uint8Array(width * height * 4);
}

test('webgl-killer texture-cache: LUT packing alpha 255 and 256-entry channels', () => {
  const lut = siglusToneCurveLutBytes(identityCurve());
  assert.equal(lut.length, 1024);
  assert.equal(lut[3], 255, 'LUT texel alpha is 255');
  assert.equal(lut[7], 255);
  assert.deepEqual([lut[0], lut[1], lut[2]], [0, 0, 0]);
  assert.deepEqual([lut[4], lut[5], lut[6]], [1, 1, 1]);
});

test('webgl-killer texture-cache: tonecurve NEAREST, key, no premultiply, RGBA bytes', () => {
  const gl = new MockGl();
  const cache = new SiglusTextureCache(gl, {maxBytes: 1 << 20});
  const handle = cache.uploadToneCurve(3, identityCurve());
  assert.equal(handle.key, 'tone-curve:3');
  assert.equal(gl.paramsFor(handle.texture).get(gl.TEXTURE_MIN_FILTER), gl.NEAREST);
  assert.equal(gl.paramsFor(handle.texture).get(gl.TEXTURE_MAG_FILTER), gl.NEAREST);
  const graphic = cache.upload('g', 'graphic', {width: 10, height: 5, data: rgbaBytes(10, 5)});
  assert.equal(graphic.bytes, 200, 'RGBA8 accounting is width*height*4');
  assert.equal(gl.paramsFor(graphic.texture).get(gl.TEXTURE_MIN_FILTER), gl.LINEAR);
  const premultiply = gl.log.filter(
    (e) => e.type === 'pixelStore' && e.name === gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,
  );
  assert.ok(premultiply.length > 0);
  assert.ok(
    premultiply.every((e) => e.value === false),
    'UNPACK_PREMULTIPLY_ALPHA_WEBGL=false (straight alpha)',
  );
});

test('webgl-killer texture-cache: get promotes to MRU; pinned survives eviction', () => {
  const gl = new MockGl();
  const cache = new SiglusTextureCache(gl, {maxBytes: 1 << 20});
  for (const key of ['a', 'b', 'c'])
    cache.upload(key, 'graphic', {width: 2, height: 2, data: rgbaBytes(2, 2)});
  cache.get('a');
  assert.deepEqual(cache.keys(), ['b', 'c', 'a'], 'get() touches the entry to MRU');
  assert.equal(cache.stats.entries, 3);

  const gl2 = new MockGl();
  const pinned = new SiglusTextureCache(gl2, {maxEntries: 2});
  pinned.upload('a', 'graphic', {width: 2, height: 2, data: rgbaBytes(2, 2)});
  pinned.upload('b', 'graphic', {width: 2, height: 2, data: rgbaBytes(2, 2)});
  assert.equal(pinned.pin('a'), true);
  pinned.upload('c', 'graphic', {width: 2, height: 2, data: rgbaBytes(2, 2)});
  assert.deepEqual(pinned.keys(), ['a', 'c'], 'pinned LRU entry survives; b is evicted');
});

// --- transforms.ts ---------------------------------------------------------

test('webgl-killer transforms: rotation signs, permille and tenths conversions', () => {
  const halfPi = Math.PI / 2;
  const rz = siglusRotationZMatrix(halfPi);
  assertNear(rz[1], 1, 1e-12, 'Rz _12 = sin');
  assertNear(rz[4], -1, 1e-12, 'Rz _21 = -sin');
  const ry = siglusRotationYMatrix(halfPi);
  assertNear(ry[2], -1, 1e-12, 'Ry _13 = -sin');
  assertNear(ry[8], 1, 1e-12, 'Ry _31 = sin');
  assert.equal(siglusScalePermilleToFloat(1500), 1.5);
  assert.equal(siglusScalePermilleToFloat(1000), 1);
  assertNear(siglusRotateTenthsToRad(900), Math.PI / 2, 1e-6, '900 tenths = 90 degrees');
  assertNear(siglusRotateTenthsToRad(450), Math.PI / 4, 1e-6, '450 tenths = 45 degrees');
});

test('webgl-killer transforms: LookAt translation, FovLH _43, OffCenter _31', () => {
  const look = siglusLookAtLHMatrix([10, 20, 30], [10, 20, 31], [0, 1, 0]);
  assert.equal(look[12], -10, '-dot(xaxis, eye)');
  assert.equal(look[13], -20);
  assert.equal(look[14], -30);
  const fov = siglusPerspectiveFovLHMatrix(halfPiSafe(), 2, 1, 11);
  assertNear(fov[5], 1, 1e-12, 'yScale at 90deg fov');
  assertNear(fov[14], -1.1, 1e-12, '_43 = -zn*zf/(zf-zn)');
  const off = siglusPerspectiveOffCenterLHMatrix(-1, 3, -2, 6, 1, 11);
  assert.equal(off[8], -0.5, '_31 = (l+r)/(l-r) = 2/-4');
  assert.equal(off[9], -0.5, '_32 = (t+b)/(b-t) = 4/-8');
  function halfPiSafe() {
    return Math.PI / 2;
  }
});

test('webgl-killer transforms: projection Y flip, record scale multiply, far-near 9999', () => {
  const projected = siglusProjectToScreen([0, 1, 0.5, 1], {width: 200, height: 100});
  assert.equal(projected.x, 100);
  assert.equal(projected.y, 0, 'ndcY=1 maps to screen top');
  const composed = siglusComposeTransformRecord(
    {pos: [0, 0, 0], pivot: [0, 0, 0], scale: [2, 3, 4], rotate: [0, 0, 0]},
    {pos: [1, 1, 1], pivot: [7, 8, 9], scale: [5, 6, 7], rotate: [0, 0, 0]},
  );
  assert.deepEqual([...composed.scale], [10, 18, 28], 'child scale multiplies parent scale');
  assert.deepEqual([...composed.pos], [2, 3, 4]);
  assert.equal(SIGLUS_TRANSFORM_CONSTANTS.farMinusNear, 9999);
  assert.equal(SIGLUS_TRANSFORM_CONSTANTS.near, 1);
  assert.equal(SIGLUS_TRANSFORM_CONSTANTS.far, 10000);
});

// --- wipes.ts --------------------------------------------------------------

test('webgl-killer wipes: slope span/intercept, startTime seed, finish boundary', () => {
  assert.equal(siglusWipeSoftnessSlope(0), 255);
  assert.equal(siglusWipeSoftnessSlope(1), 1, '255-254*1');
  assert.equal(siglusWipeSoftnessSlope(0.5), 128);
  assert.deepEqual({...siglusWipeSlopeIntercept(0, 0.5)}, {slope: 255, intercept: -127});
  assert.deepEqual({...siglusWipeSlopeIntercept(1, 1)}, {slope: 1, intercept: 1});
  const seeded = siglusWipeStateAt({started: 1000, duration: 1000, startTime: 100}, 1150);
  assert.equal(seeded.elapsed, 250, 'startTime seed 100 + 150ms elapsed (0x630f54)');
  assert.equal(seeded.progress16, 16384, 'trunc(250*65536/1000)');
  const atEnd = siglusWipeStateAt({started: 0, duration: 500}, 500);
  assert.equal(atEnd.finished, true, 'elapsed reaching duration finishes (0x630ff1)');
  assert.equal(siglusWipeStateAt({started: 0, duration: 500}, 499).finished, false);
});

test('webgl-killer wipes: fan quadrant 3, mask RGBA alpha channel, blend front alpha', () => {
  const fan = siglusWipeSourceForNativeType(60, [0, 3, 0]);
  assert.equal(fan.kind, 'fan');
  assert.equal(fan.fan.quadrant, 3, 'quadrant 3 is inside [0,4)');
  assert.equal(siglusWipeSourceForNativeType(60, [0, 4, 0]).fan.quadrant, 0);
  assert.deepEqual(
    [...siglusWipeMaskRgbaBytes(new Uint8Array([7, 9]))],
    [0, 0, 0, 7, 0, 0, 0, 9],
    'mask byte lands in the alpha channel',
  );
  assert.deepEqual(
    [...siglusWipeBlendPixel([200, 100, 50, 0], [10, 20, 30, 40], {progress01: 1})],
    [10, 20, 30, 40],
    'transparent front contributes nothing',
  );
});

test('webgl-killer wipes: quake offset Y sign and sample-uv centre inverse', () => {
  const uniforms = siglusWipeQuakeUvUniforms(
    {dx: 10, dy: 50, zoomPermille: 1000, active: true},
    {width: 200, height: 200},
  );
  assert.deepEqual([...uniforms.offsetUv], [0.05, -0.25], 'offset uv y is -dy/H');
  const zoomed = siglusWipeQuakeUvUniforms(
    {dx: 0, dy: 0, zoomPermille: 1500, active: true},
    {width: 200, height: 200},
  );
  const sampled = siglusQuakeSampleUv([0.8, 0.8], zoomed);
  assertNear(sampled[0], 0.7, 1e-12, 'center + (uv-center)/zoom');
  assertNear(sampled[1], 0.7, 1e-12, 'center + (uv-center)/zoom');
});

// --- hit-test.ts -----------------------------------------------------------

const DISABLED_CLIP = {enabled: false, left: 0, top: 0, right: 0, bottom: 0};

function makeQuad(overrides = {}) {
  return {
    name: 'btn',
    visible: true,
    pattern: 0,
    x: 0,
    y: 0,
    z: 0,
    offsetX: 0,
    offsetY: 0,
    horizontalOffset: 0,
    movementOffset: 0,
    scale: [1000, 1000],
    scaleZ: 1000,
    rotateX: 0,
    rotateY: 0,
    rotateZ: 0,
    center: [0, 0],
    centerZ: 0,
    centerRep: [0, 0],
    centerRepZ: 0,
    transparency: 255,
    alphaByte: 255,
    alpha: 1,
    color: {...ZERO_COLOR},
    clip: DISABLED_CLIP,
    sourceClip: DISABLED_CLIP,
    quake: {dx: 0, dy: 0, zoomPermille: 1000, active: false},
    width: 100,
    height: 50,
    corners: [
      [0, 0],
      [100, 0],
      [100, 50],
      [0, 50],
    ],
    events: {},
    children: [],
    ...overrides,
  };
}

test('webgl-killer hit-test: alpha threshold 1 and draw-state read order', () => {
  assert.equal(SIGLUS_HIT_ALPHA_THRESHOLD, 1);
  assert.equal(siglusAlphaTestPasses(0, true), false, 'byte 0 misses (setne copy 0x5fe427)');
  assert.equal(siglusAlphaTestPasses(1, true), true);
  assert.equal(siglusAlphaTestPasses(0, false), true);
  assert.equal(
    siglusButtonDrawState({decided: true, stickyHit: true, live: 0}),
    2,
    'decided/pushed (2) reads before sticky hit (1)',
  );
  assert.equal(siglusButtonDrawState({stickyHit: true, live: 2}), 1);
  assert.equal(siglusButtonDrawState({disabled: true, buttonState: 'select', live: 1}), 4);
});

test('webgl-killer hit-test: content bounds clamp, clip right edge, rect alpha byte 1', () => {
  assert.equal(
    siglusButtonHitContains({
      width: 10,
      height: 10,
      contentBounds: [0, 0, 100, 10],
      alphaTest: false,
      x: 10,
      y: 5,
    }),
    false,
    'content right clamps to frame width (min)',
  );
  assert.equal(
    siglusButtonHitContains({
      width: 10,
      height: 10,
      contentBounds: [0, 0, 100, 10],
      alphaTest: false,
      x: 9,
      y: 5,
    }),
    true,
  );
  const clipped = makeQuad({
    width: 100,
    height: 100,
    corners: [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
    ],
    clip: {enabled: true, left: 0, top: 0, right: 50, bottom: 100},
  });
  assert.equal(
    siglusHitTestQuad(50, 50, clipped, {id: 1, group: 0}),
    null,
    'clip right edge is outside',
  );
  assert.notEqual(siglusHitTestQuad(49, 50, clipped, {id: 1, group: 0}), null);
  const rectQuad = makeQuad({
    rect: {left: 0, top: 0, right: 10, bottom: 10, r: 255, g: 0, b: 0, a: 1},
  });
  const rectHit = siglusHitTestQuad(5, 5, rectQuad, {id: 1, group: 0, alphaTest: true});
  assert.notEqual(rectHit, null, 'rect alpha byte 1 passes the alpha test');
  assert.equal(rectHit.alpha, 1);
});

test('webgl-killer hit-test: scaleZ-transformed parent skips children; GAN quads skip', () => {
  const child = makeQuad({name: 'child'});
  const parent = makeQuad({name: 'parent', scaleZ: 2000, children: [child]});
  const resolve = (quad) => (quad === child ? {id: 2, group: 0} : null);
  assert.equal(
    siglusHitTestQuads(50, 25, [parent], resolve, {skipTransformedChildren: true}),
    null,
    'scaleZ ancestor marks the subtree transformed',
  );
  assert.notEqual(
    siglusHitTestQuads(50, 25, [parent], resolve, {skipTransformedChildren: false}),
    null,
    'opt-out restores the child pick',
  );
  const ganQuad = makeQuad({
    gan: {
      file: 'a.gan',
      loop: true,
      elapsed: 0,
      phase: 0,
      duration: 0,
      frameIndex: 0,
      pattern: 0,
      alpha: 255,
      x: 0,
      y: 0,
    },
  });
  assert.equal(siglusHitTestQuad(50, 25, ganQuad, {id: 1, group: 0}), null, 'GAN quads never pick');
  assert.notEqual(siglusHitTestQuad(50, 25, makeQuad(), {id: 1, group: 0}), null);
});

// --- composer.ts -----------------------------------------------------------

test('webgl-killer composer: clip intersect max-left, emptiness, rect corners', () => {
  assert.deepEqual(
    siglusComposerIntersectClip(
      {left: 10, top: 5, right: 100, bottom: 100},
      {left: 20, top: 15, right: 50, bottom: 60},
    ),
    {left: 20, top: 15, right: 50, bottom: 60},
    'max of lefts/tops, min of rights/bottoms (0x6382c9)',
  );
  assert.equal(siglusComposerClipEmpty({left: 10, top: 0, right: 10, bottom: 10}), true);
  assert.equal(siglusComposerClipEmpty({left: 10, top: 0, right: 11, bottom: 10}), false);
  assert.deepEqual(
    siglusComposerCornersFromRect(10, 20, 30, 40).map((p) => [...p]),
    [
      [10, 20],
      [40, 20],
      [40, 60],
      [10, 60],
    ],
  );
});

test('webgl-killer composer: ranged gate, alpha default, effect range order, dark byte', () => {
  const range = {startOrder: 0, startLayer: 0, endOrder: 10, endLayer: 10};
  const inRange = siglusComposerResolveColor({
    color: {...ZERO_COLOR},
    rangedEffects: [{range, bytes: {...ZERO_COLOR, addR: 100}}],
    order: 5,
    layer: 5,
  });
  assert.equal(inRange.bytes.addR, 100, 'in-range ranged effect folds');
  assert.equal(inRange.alphaByte, 255, 'alpha defaults opaque');
  const outRange = siglusComposerResolveColor({
    color: {...ZERO_COLOR},
    rangedEffects: [
      {
        range: {startOrder: 50, startLayer: 0, endOrder: 60, endLayer: 0},
        bytes: {...ZERO_COLOR, addR: 100},
      },
    ],
    order: 5,
    layer: 5,
  });
  assert.equal(outRange.bytes.addR, 0, 'out-of-range ranged effect does not fold');
  assert.equal(
    siglusComposerEffectInRange({startOrder: 2, startLayer: -5, endOrder: 3, endLayer: 5}, 2, -5),
    true,
    '(order, layer) tested in that order at the inclusive start (0x61fe60)',
  );
  const bytes = siglusComposerEffectBytes({
    x: 1,
    y: 2,
    z: 3,
    mono: 4,
    reverse: 5,
    bright: 6,
    dark: 77,
    colorR: 8,
    colorG: 9,
    colorB: 10,
    colorRate: 11,
    addR: 12,
    addG: 13,
    addB: 14,
    affectAll: false,
  });
  assert.equal(bytes.dark, 77, 'dark byte carries through verbatim');
  assert.equal(bytes.mono, 4);
});

// --- Phase 6 live paths (display-webgl dirty loop / z-order / wipe source) ---

test('p6-killer dirty loop: frozen saved clocks and tuple end boundary settle', () => {
  const liveEvent = {
    mode: 1,
    from: 0,
    target: 100,
    duration: 1000,
    delay: 0,
    easing: 0,
    started: T0,
    endAt: T0 + 1000,
  };
  assert.equal(
    siglusIntEventNeedsContinuousFrames(liveEvent, T0 + 100),
    true,
    'anchored looping intEvent stays live',
  );
  assert.equal(
    siglusIntEventNeedsContinuousFrames({...liveEvent, savedElapsed: 500}, T0 + 100),
    false,
    'savedElapsed freezes the clock: identical snapshot at every now',
  );
  const motionObject = makeObject({
    horizontalMotion: {from: 0, duration: 100, delay: 50, easing: 0, started: T0},
  });
  assert.equal(
    siglusObjectNeedsContinuousFrames(motionObject, T0 + 149),
    true,
    'tuple live one ms before duration+delay',
  );
  assert.equal(
    siglusObjectNeedsContinuousFrames(motionObject, T0 + 150),
    false,
    'tuple settles exactly at duration+delay (boundary)',
  );
});

test('p6-killer dirty loop: GAN finite total boundary and looping wrap', () => {
  const ganFrames = [
    {pattern: 0, x: 0, y: 0, alpha: 255, duration: 100},
    {pattern: 1, x: 0, y: 0, alpha: 255, duration: 100},
  ];
  const ganSequences = new Map([[siglusGanSequenceKey('a.gan', 0), ganFrames]]);
  const finite = makeObject({gan: {file: 'a.gan', sequence: 0, loop: false, started: T0}});
  assert.equal(
    siglusObjectNeedsContinuousFrames(finite, T0 + 199, ganSequences),
    true,
    'finite GAN live before its total',
  );
  assert.equal(
    siglusObjectNeedsContinuousFrames(finite, T0 + 200, ganSequences),
    false,
    'finite GAN settles exactly at its total (0x69243c rests on last frame)',
  );
  const looping = makeObject({gan: {file: 'a.gan', sequence: 0, loop: true, started: T0}});
  assert.equal(
    siglusObjectNeedsContinuousFrames(looping, T0 + 10000, ganSequences),
    true,
    'looping GAN wraps modulo its total forever (idiv at 0x6924a7)',
  );
});

test('p6-killer dirty loop: evaluated wipe finished flag inverts continuity', () => {
  assert.equal(
    siglusWipeNeedsContinuousFrames({finished: true, duration: 100, elapsed: 100}, T0),
    false,
    'finished wipe needs no continuous frames (finish gate 0x630ff1)',
  );
  assert.equal(
    siglusWipeNeedsContinuousFrames({finished: false, duration: 100, elapsed: 0}, T0),
    true,
    'unfinished wipe keeps compositing',
  );
});

test('p6-killer z-order: childSortType descendants sort by descending z, barrier tuple is (order, layer)', () => {
  const child = (name, z) => makeObject({name, z, order: 0, layer: 0});
  const parent = makeObject({
    name: 'parent',
    order: 0,
    layer: 0,
    childSortType: 1,
    children: new Map([
      [1, child('low', 5)],
      [2, child('high', 50)],
      [3, child('mid', 20)],
    ]),
  });
  const sorted = partitionSiglusHybridZOrder([parent]);
  assert.deepEqual(
    sorted.ordered.map((object) => object.name),
    ['parent', 'high', 'mid', 'low'],
    'childSortType 1 children draw descending-z first',
  );
  const glLow = makeObject({name: 'gllow', order: 1, layer: 10});
  const domBarrier = makeObject({name: 'domtext', order: 5, layer: 2, text: 'hi'});
  const glHigh = makeObject({name: 'glhigh', order: 9, layer: 0});
  const partition = partitionSiglusHybridZOrder([glHigh, domBarrier, glLow]);
  assert.deepEqual([...partition.barrier], [5, 2], 'barrier tuple is (order, layer)');
  assert.equal(partition.barrierIndex, 1, 'barrier is the first DOM-owned object in draw order');
  assert.deepEqual(
    partition.glBelowBarrier.map((object) => object.name),
    ['gllow'],
    'only the sprite strictly below the barrier draws in GL',
  );
});

test('p6-killer wipe source: fan quadrant and reverse survive stage-spec mapping', () => {
  const source = siglusWebGlWipeSourceForStageSpec({softness: 2, quadrant: 3, reverse: true});
  assert.equal(source.kind, 'fan');
  assert.equal(source.fan.quadrant, 3, 'fan quadrant passes through verbatim (clamped [0,4))');
  assert.equal(source.fan.reverse, true);
  assert.equal(source.fan.softness, 0.75, 'softness option 2 maps through the 0x61c210 table');
});

test('p6-killer wipe clock: startTime seed offsets elapsed (0x630f54)', () => {
  const state = siglusWipeStateAt({started: T0, duration: 1000, startTime: 200, speedMode: 0}, T0 + 100);
  assert.equal(state.elapsed, 300, 'elapsed = startTime + (now - started)');
  assert.equal(state.finished, false);
  const done = siglusWipeStateAt(
    {started: T0, duration: 1000, startTime: 200, speedMode: 0},
    T0 + 800,
  );
  assert.equal(done.elapsed, 1000);
  assert.equal(done.finished, true, 'seeded clock finishes at startTime+elapsed == duration');
});

test('p6-killer quake uniforms: unsupported entries force the identity uniforms', () => {
  const spec = {
    started: T0,
    type: 0,
    period: 100,
    cycles: 1,
    decayCycles: 0,
    power: 20,
    direction: [1, 0],
  };
  const validOnly = {
    width: 32,
    height: 24,
    quakes: new Map([['screen:0', {frameSpec: spec}]]),
  };
  const live = siglusWebGlLiveQuakeUniforms(validOnly, T0 + 50);
  assert.equal(live.active, true, 'valid spec quakes the wipe composite');
  assertNear(live.offsetUv[0], 20 / 32, 1e-9, 'dx20 on a 32px stage');
  const mixed = {
    width: 32,
    height: 24,
    quakes: new Map([
      ['screen:0', {frameSpec: spec}],
      ['legacy', {stop() {}}],
    ]),
  };
  const identity = siglusWebGlLiveQuakeUniforms(mixed, T0 + 50);
  assert.equal(identity.active, false, 'any unsupported entry withholds the GPU quake');
  assert.equal(identity.zoom, 1);
  assert.deepEqual([...identity.offsetUv], [0, 0]);
});
