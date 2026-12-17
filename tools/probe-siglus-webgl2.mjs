#!/usr/bin/env node
/**
 * Synthetic Siglus WebGL2 pixel-parity probe: compiles and links every
 * `SiglusWebGl2Compositor` / wipe-presenter GLSL ES 3.00 shader on the real
 * GPU driver in headless Chromium and verifies `gl.readPixels` output
 * against the native CPU oracle (`siglusShadePixel` / `siglusBlendPixel` /
 * `siglusWipeBlendPixel` in `src/engines/siglus/webgl/`) within ±1 LSB.
 *
 * Modeled directly on `tools/probe-d3d9-webgl2.mjs` and driven through
 * `tools/lib/synthetic-browser-probe.mjs`: only generated RGBA test
 * patterns are drawn (built by `buildSiglusWebGlProbeFixture`), zero game
 * assets are loaded and zero screenshots are taken. Coverage:
 * - shader compile/link for the compositor and wipe programs;
 * - all five blend modes (NORMAL, ADD, REVSUBTRACT, MULTIPLY, SCREEN)
 *   over two destination colours, straight alpha throughout;
 * - the 0xa83fa0 stage chain (mono from the original texel, reverse,
 *   bright, dark, colour tint and adds) plus vertex colour and the
 *   transparency alpha byte;
 * - overlapping stage effects folded by compose leaf 0x637ef0 (an
 *   explicit `effect`, then ranged effects gated by order/layer);
 * - the 256-entry tonecurve LUT (identity, inverted, gamma, with the
 *   monochrome mix);
 * - mask clipping (offset mask, explicit mask uv transform, and a
 *   destination clip scissor);
 * - 3D rotate/scale/centre, both as baked stage corners and as a
 *   perspective MVP through the world camera;
 * - wipe softness bands from the table cited at 0x61c210, evaluated
 *   through the real `SiglusWebGl2WipePresenter` mask transfer.
 * - Phase 6 live GPU paths, evaluated through the real frame clock
 *   (`evaluateSiglusSceneFrame`) into `SiglusWebGl2Compositor.renderScene`
 *   and through the wipe presenter's single-clock `presentFrame`:
 *   multi-level parent->child transform folding (scale + rotate + pivot),
 *   live ranged (38.* / 65.1.*) and screen (70.*) stage effects with
 *   order/layer gating, live object masks (base + intEvent offsets) and
 *   GAN frame switching, live GPU quakes (vector/steps XY offsets plus
 *   zoom corner folding and zoom/offset UV sampling in the wipe shader),
 *   and live GPU wipes (crossfade + custom mask wipe mid-progress).
 *
 * Native evidence (anemoi SiglusEngine.exe 1.1.141.3, SHA-256
 * 778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28),
 * verified with `/usr/bin/objdump -d --x86-asm-syntax=intel`:
 * - Stage A HLSL string VA 0xa83fa0 pushed at 0x7250af (`push 0xa83fa0`
 *   at 0x7250af, bytes `68 a0 3f a8 00`); stage B string VA 0xa840c0
 *   pushed at 0x72514f (`68 c0 40 a8 00`).
 * - Compose leaf 0x637ef0: transparency multiply magic
 *   `mov eax, 0x80808081` at 0x63809d (operand dwords at 0x63809e),
 *   rate-weighted tint `imul eax, esi, 0xfe01` at 0x638191.
 * - Blend setter 0x70e010: `mov eax, [eax+0x98]` at 0x70e016 (operand
 *   dword at 0x70e018); REVSUBTRACT pushes DESTBLEND 2 at 0x70e05e,
 *   SRCBLEND 5 at 0x70e079, BLENDOP 3 at 0x70e0a7; MULTIPLY pushes
 *   DESTBLEND 3 at 0x70e0c5; SCREEN pushes DESTBLEND 4 at 0x70e104.
 * - Wipe softness band table cited at 0x61c210 (second site 0x61c64c):
 *   option 0..8 -> 0, 1/2, 3/4, 7/8, 15/16, 31/32, 63/64, 127/128, 1
 *   (`wipeSoftness` in wipe.ts, slope `255 - 254 * softness`).
 * - Parent->child folding: draw preparation calls the compose tick
 *   (`call 0x5fe5b0` at 0x5fc858, bytes `e8 53 1d 00 00`) then the
 *   snapshot-record compose leaf B (`call 0x638350` at 0x5fc875, bytes
 *   `e8 d6 ba 03 00`); leaf B scales the child position about the parent
 *   centreRep field (`mulss` by parent scaleX at 0x6383b0, bytes
 *   `f3 0f 59 4b 38`), rotates by parent Z only (cosf call 0x562ed0 at
 *   0x638405, sinf call 0x562ef0 at 0x638422, `subss` cos*dx-sin*dy at
 *   0x63843a), adds the parent position (`addss` at 0x63849a), multiplies
 *   scales (0x6384bd) and adds rotations (0x6384ea); the tick folds the
 *   parent record at +0x12b0 (`mov ecx,[esi+0x12b0]` at 0x5feb70).
 * - Ranged stage-effect gate 0x61fe60..0x61fea0: `cmp [edi+0x308],eax`
 *   at 0x61fe6e (bytes `39 87 08 03 00 00`), signed `jl` at 0x61fe74,
 *   `cmp ebx,[ecx+0x124]` at 0x61fe78, end-order compare at 0x61fe8e,
 *   signed `jg` at 0x61fea0; only in-range records reach the compose
 *   call `call 0x637ef0` at 0x61fead (bytes `e8 3e 80 01 00`).
 * - EXCALL allocation gate: `mov eax,[0xae1a54]` at 0x62036b (bytes
 *   `a1 54 1a ae 00`) gates the 65.1.* front slots.
 * - GAN tick 0x69243c: `cmp [esi+0xc],0` / `jle` at 0x69243c..0x692440
 *   still selects frame 0 for a nonpositive total, looping reduces the
 *   clock modulo the total (`idiv` at 0x6924a7), and the first cumulative
 *   end >= phase wins (`cmp [eax+0x18],edx` / `jge` at 0x6924b6..0x6924b9).
 * - Quake calc 0x60a3a0: zoom stage type test `cmp edx,2` at 0x60a6c3,
 *   power clamp `cmovg` at 0x60a6e1, peak `idiv` of 0x3e800 by
 *   (256-power) at 0x60a6f1, decay stage at 0x60a784.
 * - Wipe progress leaf 0x630f6c..0x630ff4: startTime seed
 *   `mov eax,[ecx+0x2c]` at 0x630f54, duration test `cmp [ecx+0x30],0`
 *   at 0x630f6c, speed dispatch on [ecx+0x4] at 0x630f8d, finish gate
 *   `sub esi,[ecx+0x30]` at 0x630ff1, result store at 0x630ff4; the
 *   front/back page swap loop is 0x616060.
 *
 * Usage:
 *   node tools/probe-siglus-webgl2.mjs [--browser path] [--output results.json] [--smoke] [--iterations N]
 * Build dist first (`npm run build:runtime`). Exits 0 only when every
 * case passes within ±1 LSB.
 */
import {resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {
  parseSyntheticBrowserOptions,
  runSyntheticBrowserProbe,
} from './lib/synthetic-browser-probe.mjs';

/** Native VAs this probe is verified against (anemoi 1.1.141.3). */
export const SIGLUS_WEBGL_PROBE_VA = Object.freeze({
  /** Stage A `MRBDColor` HLSL string (.rdata), pushed at 0x7250af. */
  stageA: 0xa83fa0,
  stageAPush: 0x7250af,
  /** Stage B `RGBColor` HLSL string (.rdata), pushed at 0x72514f. */
  stageB: 0xa840c0,
  stageBPush: 0x72514f,
  /** Effect/screen compose leaf. */
  effectCompose: 0x637ef0,
  /** `mov eax, 0x80808081` at 0x63809d; operand dword read at 0x63809e. */
  composeMagicOperand: 0x63809e,
  /** Rate-weighted tint `imul eax, esi, 0xfe01` at 0x638191 (operand +1). */
  composeTintImmediate: 0x638191,
  /** D3D9 blend setter (record blend dword at +0x98). */
  blendSetter: 0x70e010,
  /** `mov eax, [eax+0x98]` operand dword at 0x70e016+2. */
  blendRecordOffsetOperand: 0x70e018,
  /** Wipe softness band table (`wipeSoftness` domain). */
  softnessTable: 0x61c210,
  softnessTableSecond: 0x61c64c,
  /** Compose tick 0x5fe5b0 (channel currents -> snapshot floats). */
  composeTick: 0x5fe5b0,
  /** Draw-prep tick call site (`call 0x5fe5b0` at 0x5fc858). */
  drawPrepTickCall: 0x5fc858,
  /** Draw-prep compose-B call site (`call 0x638350` at 0x5fc875). */
  drawPrepComposeCall: 0x5fc875,
  /** Snapshot-record compose leaf B (parent->child folding). */
  composeRecordB: 0x638350,
  /** `mulss` by parent scaleX in compose B at 0x6383b0. */
  composeScaleX: 0x6383b0,
  /** cosf call (0x562ed0) for parent Z rotation in compose B at 0x638405. */
  composeCosZ: 0x638405,
  /** sinf call (0x562ef0) for parent Z rotation in compose B at 0x638422. */
  composeSinZ: 0x638422,
  /** Ranged stage-effect gate loop head 0x61fe60. */
  stageEffectGate: 0x61fe60,
  /** Compose-leaf call inside the gate (`call 0x637ef0` at 0x61fead). */
  stageEffectApply: 0x61fead,
  /** EXCALL allocation gate load `mov eax,[0xae1a54]` at 0x62036b. */
  excallGate: 0x62036b,
  /** GAN frame-selection tick 0x69243c. */
  ganTick: 0x69243c,
  /** GAN looping modulo `idiv` at 0x6924a7. */
  ganLoopDivide: 0x6924a7,
  /** Quake calculator 0x60a3a0 (x/y/zoom permille outputs). */
  quakeCalc: 0x60a3a0,
  /** Zoom stage type test `cmp edx,2` at 0x60a6c3. */
  quakeZoomStage: 0x60a6c3,
  /** Zoom peak `idiv` at 0x60a6f1. */
  quakeZoomPeakDivide: 0x60a6f1,
  /** Wipe startTime seed `mov eax,[ecx+0x2c]` at 0x630f54. */
  wipeStartTimeSeed: 0x630f54,
  /** Wipe progress duration test `cmp [ecx+0x30],0` at 0x630f6c. */
  wipeProgressDurationTest: 0x630f6c,
  /** Wipe finish gate (`sub esi,[ecx+0x30]` at 0x630ff1). */
  wipeProgressFinishGate: 0x630ff1,
  /** Stage front/back swap loop 0x616060 (the FBO pair analogue). */
  stageSwap: 0x616060,
});

/** Probe coverage categories, in execution order. */
export const SIGLUS_WEBGL_PROBE_CATEGORIES = Object.freeze([
  'shader-compile-link',
  'stage-color-0xa83fa0',
  'blend-modes',
  'stage-effects-0x637ef0',
  'tonecurve-lut',
  'mask-clip',
  'transform-3d-rotate-scale-center',
  'wipe-softness-0x61c210',
  'straight-alpha-no-premultiply',
  'live-parent-child-transforms-0x638350',
  'live-stage-effects-0x61fe60',
  'live-masks-gan-0x69243c',
  'live-gpu-quakes-0x60a3a0',
  'live-gpu-wipes-0x630f6c',
]);

/** Deterministic LCG (Numerical Recipes constants), returns uint32 values. */
export function createSeededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state;
  };
}

const HANDPICKED_TEXELS = [
  [200, 100, 50, 255],
  [200, 100, 50, 128],
  [0, 0, 0, 0],
  [255, 255, 255, 255],
  [1, 2, 3, 4],
  [10, 20, 30, 1],
  [254, 253, 252, 254],
  [128, 64, 32, 77],
];

const ALPHA_CHOICES = [0, 1, 4, 32, 77, 128, 200, 254, 255, 255];

function generatedRgba(random, width, height, {handpicked = false} = {}) {
  const data = [];
  for (let index = 0; index < width * height; index++) {
    if (handpicked && index < HANDPICKED_TEXELS.length) {
      data.push(...HANDPICKED_TEXELS[index]);
      continue;
    }
    data.push(
      random() & 255,
      random() & 255,
      random() & 255,
      ALPHA_CHOICES[random() % ALPHA_CHOICES.length],
    );
  }
  return data;
}

/**
 * Plain-JSON synthetic fixture handed to the in-page probe through
 * `/cases`: generated RGBA patterns only (no game assets). Pure and
 * deterministic — two calls return deep-equal fixtures.
 */
export function buildSiglusWebGlProbeFixture() {
  const random = createSeededRandom(0x516c75);
  const channel = (fn) => Array.from({length: 256}, (_, i) => fn(i));
  const wipeValues = [];
  for (let y = 0; y < 24; y++) {
    for (let x = 0; x < 32; x++) {
      // Diagonal ramp wrapping twice across the stage: exercises the
      // slope/intercept transfer across its full clamp range.
      wipeValues.push(Math.min(255, Math.max(0, Math.floor(((x + y * 2) * 255) / 41) % 256)));
    }
  }
  return {
    stage: {width: 64, height: 48},
    sprite: {width: 32, height: 24, data: generatedRgba(random, 32, 24, {handpicked: true})},
    mask: {width: 16, height: 12, data: generatedRgba(random, 16, 12)},
    front: {width: 32, height: 24, data: generatedRgba(random, 32, 24)},
    back: {width: 32, height: 24, data: generatedRgba(random, 32, 24)},
    wipeMask: {width: 32, height: 24, values: wipeValues},
    toneCurves: {
      identity: {
        channels: [channel((i) => i), channel((i) => i), channel((i) => i)],
        monochrome: 0,
      },
      inverted: {
        channels: [channel((i) => 255 - i), channel((i) => 255 - i), channel((i) => 255 - i)],
        monochrome: 0,
      },
      gamma: {
        channels: [1.25, 0.9, 1.5].map((power) =>
          channel((i) => Math.round(255 * Math.pow(i / 255, power))),
        ),
        monochrome: 0.35,
      },
    },
    handpickedTexels: HANDPICKED_TEXELS.map((texel) => [...texel]),
  };
}

/**
 * In-page probe. Self-contained by design: the synthetic probe embeds
 * `pageMain.toString()` into the probe page, so nothing from module scope
 * may be referenced here. Runtime modules are imported from `/runtime/`
 * (the compiled dist tree) exactly like probe-d3d9-webgl2.mjs.
 */
async function pageMain(fixture, _options) {
  const shaders = await import('/runtime/engines/siglus/webgl/shaders.js');
  const composerMod = await import('/runtime/engines/siglus/webgl/composer.js');
  const transforms = await import('/runtime/engines/siglus/webgl/transforms.js');
  const wipes = await import('/runtime/engines/siglus/webgl/wipes.js');
  const wipeMod = await import('/runtime/engines/siglus/wipe.js');
  const texCacheMod = await import('/runtime/engines/siglus/webgl/texture-cache.js');
  const frameClockMod = await import('/runtime/engines/siglus/webgl/frame-clock.js');

  const W = fixture.stage.width;
  const H = fixture.stage.height;
  const TOL = 1;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    alpha: true,
    premultipliedAlpha: false,
    preserveDrawingBuffer: true,
  });
  if (!gl) return {available: false, reason: 'WebGL2 unavailable'};

  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));

  const results = [];
  const record = (name, pass, extra = {}) => {
    results.push(pass ? {name, pass, ...extra} : {name, pass, ...extra});
  };
  const check = (name, pass, extra = {}) => record(name, Boolean(pass), extra);

  const texelOf = (data, width, x, y) => {
    const i = (y * width + x) * 4;
    return [data[i], data[i + 1], data[i + 2], data[i + 3]];
  };

  // --- 1. Raw shader compile/link on the real driver -------------------------
  const compileShader = (type, source) => {
    const shader = gl.createShader(type);
    if (!shader) return {ok: false, log: 'createShader returned null'};
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    const ok = Boolean(gl.getShaderParameter(shader, gl.COMPILE_STATUS));
    const log = gl.getShaderInfoLog(shader) ?? '';
    if (!ok) gl.deleteShader(shader);
    return {ok, log, shader};
  };
  const linkProgram = (vs, fs) => {
    const program = gl.createProgram();
    if (!program) return {ok: false, log: 'createProgram returned null'};
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    const ok = Boolean(gl.getProgramParameter(program, gl.LINK_STATUS));
    const log = gl.getProgramInfoLog(program) ?? '';
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (ok) gl.deleteProgram(program);
    return {ok, log};
  };

  const vsMain = compileShader(gl.VERTEX_SHADER, shaders.SIGLUS_VERTEX_SHADER_SOURCE);
  check('compile compositor vertex shader', vsMain.ok, vsMain.ok ? {} : {log: vsMain.log});
  const fsMain = compileShader(gl.FRAGMENT_SHADER, shaders.SIGLUS_FRAGMENT_SHADER_SOURCE);
  check('compile compositor fragment shader', fsMain.ok, fsMain.ok ? {} : {log: fsMain.log});
  if (vsMain.ok && fsMain.ok) {
    const linked = linkProgram(vsMain.shader, fsMain.shader);
    check('link compositor program', linked.ok, linked.ok ? {} : {log: linked.log});
  } else {
    check('link compositor program', false, {log: 'skipped: shader compile failed'});
  }
  const vsWipe = compileShader(gl.VERTEX_SHADER, wipes.SIGLUS_WIPE_VERTEX_SHADER_SOURCE);
  check('compile wipe vertex shader', vsWipe.ok, vsWipe.ok ? {} : {log: vsWipe.log});
  const fsWipe = compileShader(gl.FRAGMENT_SHADER, wipes.SIGLUS_WIPE_FRAGMENT_SHADER_SOURCE);
  check('compile wipe fragment shader', fsWipe.ok, fsWipe.ok ? {} : {log: fsWipe.log});
  if (vsWipe.ok && fsWipe.ok) {
    const linked = linkProgram(vsWipe.shader, fsWipe.shader);
    check('link wipe program', linked.ok, linked.ok ? {} : {log: linked.log});
  } else {
    check('link wipe program', false, {log: 'skipped: shader compile failed'});
  }
  const canvasAttrs = gl.getContextAttributes();
  check(
    'drawing buffer is straight alpha (premultipliedAlpha=false)',
    canvasAttrs && canvasAttrs.premultipliedAlpha === false,
    {premultipliedAlpha: canvasAttrs?.premultipliedAlpha ?? null},
  );

  // --- Texture uploads (generated patterns only, straight alpha) -------------
  const uploadTexture = (data, width, height, filter) => {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.PIXEL_UNPACK_BUFFER, 0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      width,
      height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array(data),
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return {texture, width, height};
  };
  const spriteTex = uploadTexture(fixture.sprite.data, 32, 24, gl.LINEAR);
  const maskTex = uploadTexture(fixture.mask.data, 16, 12, gl.NEAREST);
  const frontTex = uploadTexture(fixture.front.data, 32, 24, gl.LINEAR);
  const backTex = uploadTexture(fixture.back.data, 32, 24, gl.LINEAR);
  const solidData = [];
  for (let i = 0; i < 64; i++) solidData.push(200, 100, 50, 128);
  const solidTex = uploadTexture(solidData, 8, 8, gl.NEAREST);

  // Block texture for transform sampling: 8px solid blocks, opaque.
  const blockData = [];
  for (let y = 0; y < 24; y++) {
    for (let x = 0; x < 32; x++) {
      const block = (y >> 3) * 4 + (x >> 3);
      blockData.push(
        (block * 73 + 40) % 256,
        (block * 151 + 90) % 256,
        (block * 199 + 140) % 256,
        255,
      );
    }
  }
  const blockTex = uploadTexture(blockData, 32, 24, gl.LINEAR);

  // Second block pattern (back page) for quake-UV wipe sampling: 8px solid
  // blocks, opaque, distinct colours from the front block texture.
  const backBlockData = [];
  for (let y = 0; y < 24; y++) {
    for (let x = 0; x < 32; x++) {
      const block = (y >> 3) * 4 + (x >> 3);
      backBlockData.push(
        (block * 57 + 11) % 256,
        (block * 93 + 201) % 256,
        (block * 167 + 33) % 256,
        255,
      );
    }
  }
  const backBlockTex = uploadTexture(backBlockData, 32, 24, gl.LINEAR);

  // CPU bilinear sampler mirroring LINEAR texture filtering (clamp to edge).
  const bilinearByte = (data, width, height, u, v, channel) => {
    const tx = Math.min(Math.max(u * width - 0.5, 0), width - 1);
    const ty = Math.min(Math.max(v * height - 0.5, 0), height - 1);
    const x0 = Math.floor(tx);
    const y0 = Math.floor(ty);
    const x1 = Math.min(x0 + 1, width - 1);
    const y1 = Math.min(y0 + 1, height - 1);
    const fx = tx - x0;
    const fy = ty - y0;
    const at = (x, y) => data[(y * width + x) * 4 + channel];
    const top = at(x0, y0) + (at(x1, y0) - at(x0, y0)) * fx;
    const bottom = at(x0, y1) + (at(x1, y1) - at(x0, y1)) * fx;
    return shaders.siglusFloatToByte((top + (bottom - top) * fy) / 255);
  };

  let compositor = null;
  let wipePresenter = null;
  let toneCache = null;
  try {
    try {
      compositor = new composerMod.SiglusWebGl2Compositor(gl);
      check('SiglusWebGl2Compositor compile+link', true);
    } catch (error) {
      check('SiglusWebGl2Compositor compile+link', false, {
        error: String(error?.message ?? error),
      });
    }
    try {
      wipePresenter = new wipes.SiglusWebGl2WipePresenter(gl);
      check('SiglusWebGl2WipePresenter compile+link', true);
    } catch (error) {
      check('SiglusWebGl2WipePresenter compile+link', false, {
        error: String(error?.message ?? error),
      });
    }
    if (!compositor) throw new Error('compositor unavailable after compile/link failure');

    // --- Pixel comparison helpers -------------------------------------------
    const QUAD = {x: 16, y: 12, w: 32, h: 24};
    const readStage = () => compositor.snapshotPixels(); // top-down rows
    const comparePixels = (
      name,
      snap,
      rect,
      expectedAt,
      {blendMode = 'NORMAL', clear = [10, 20, 30, 255]} = {},
    ) => {
      let differing = 0;
      let checked = 0;
      let skipped = 0;
      let maxAbsDiff = 0;
      let first = null;
      for (let y = rect.y; y < rect.y + rect.h; y++) {
        for (let x = rect.x; x < rect.x + rect.w; x++) {
          const expected = expectedAt(x, y);
          if (expected === null) {
            skipped++;
            continue;
          }
          checked++;
          const i = (y * W + x) * 4;
          const actual = [snap[i], snap[i + 1], snap[i + 2], snap[i + 3]];
          let worst = 0;
          for (let ch = 0; ch < 4; ch++)
            worst = Math.max(worst, Math.abs(actual[ch] - expected[ch]));
          maxAbsDiff = Math.max(maxAbsDiff, worst);
          if (worst > TOL) {
            differing++;
            first ??= {x, y, expected, actual};
          }
        }
      }
      record(name, differing === 0, {
        ...(differing === 0
          ? {checked, skipped, maxAbsDiff}
          : {checked, skipped, maxAbsDiff, differing, first}),
      });
    };

    const drawQuadCase = ({clear = [10, 20, 30, 255], item, quad = QUAD}) => {
      compositor.beginFrame(W, H, {clearColor: clear});
      compositor.drawQuad({
        corners: [
          [quad.x, quad.y],
          [quad.x + quad.w, quad.y],
          [quad.x + quad.w, quad.y + quad.h],
          [quad.x, quad.y + quad.h],
        ],
        ...item,
      });
      const snap = readStage();
      compositor.endFrame();
      return snap;
    };

    const spriteTexel = (sx, sy) => texelOf(fixture.sprite.data, 32, sx, sy);
    const shadeExpected = (texel, shadeInput, clear, blendMode = 'NORMAL') => {
      const shaded = shaders.siglusShadePixel({texel, ...shadeInput});
      return shaded ? shaders.siglusBlendCoveragePixel(clear, shaded, blendMode) : [...clear];
    };

    // --- 2. 0xa83fa0 stage chain (mono/reverse/bright/dark/tint/adds) -------
    const stagePresets = [
      {name: 'stage identity', color: {}},
      {name: 'stage mono 255', color: {mono: 255}},
      {name: 'stage mono 128', color: {mono: 128}},
      {name: 'stage reverse 255', color: {reverse: 255}},
      {name: 'stage reverse+mono', color: {reverse: 255, mono: 128}},
      {name: 'stage bright 51', color: {bright: 51}},
      {name: 'stage dark 51', color: {dark: 51}},
      {name: 'stage bright200 dark180', color: {bright: 200, dark: 180}},
      {
        name: 'stage tint full + addG',
        color: {colorR: 255, colorG: 64, colorB: 0, colorRate: 255, addG: 51},
      },
      {name: 'stage tint half over mono', color: {mono: 255, colorR: 255, colorRate: 128}},
      {name: 'stage adds saturate', color: {addR: 250, addG: 250, addB: 250}},
      {name: 'stage alphaByte 200', color: {}, alphaByte: 200},
      {name: 'stage alphaByte 0 (discard)', color: {}, alphaByte: 0},
      {name: 'stage vertexRgb', color: {}, vertexRgb: [0.5, 0.75, 1]},
      {
        name: 'stage kitchen sink',
        color: {
          mono: 77,
          reverse: 33,
          bright: 19,
          dark: 7,
          colorR: 201,
          colorG: 55,
          colorB: 99,
          colorRate: 172,
          addR: 13,
          addG: 29,
          addB: 3,
        },
      },
    ];
    for (const preset of stagePresets) {
      const clear = [10, 20, 30, 255];
      const item = {texture: spriteTex, color: preset.color};
      if (preset.alphaByte !== undefined) item.alphaByte = preset.alphaByte;
      if (preset.vertexRgb) item.vertexRgb = preset.vertexRgb;
      const snap = drawQuadCase({clear, item});
      comparePixels(`0xa83fa0 ${preset.name}`, snap, QUAD, (x, y) =>
        shadeExpected(
          spriteTexel(x - QUAD.x, y - QUAD.y),
          {
            color: preset.color,
            ...(preset.alphaByte !== undefined ? {alphaByte: preset.alphaByte} : {}),
            ...(preset.vertexRgb ? {vertexRgb: preset.vertexRgb} : {}),
          },
          clear,
        ),
      );
    }

    // --- 3. All five blend modes over two destinations ----------------------
    for (const mode of ['NORMAL', 'ADD', 'REVSUBTRACT', 'MULTIPLY', 'SCREEN']) {
      for (const clear of [
        [10, 20, 30, 255],
        [200, 150, 100, 128],
      ]) {
        const snap = drawQuadCase({clear, item: {texture: spriteTex, blend: mode}});
        comparePixels(`blend ${mode} dst ${clear.join(',')}`, snap, QUAD, (x, y) =>
          shadeExpected(spriteTexel(x - QUAD.x, y - QUAD.y), {color: {}}, clear, mode),
        );
      }
    }

    // --- 4. Overlapping stage effects (compose leaf 0x637ef0) ---------------
    {
      const clear = [10, 20, 30, 255];
      const color = {mono: 100, colorR: 10};
      const effect = {mono: 100, colorRate: 128, colorR: 255, addR: 10, transparency: 100};
      const snap = drawQuadCase({
        clear,
        item: {texture: spriteTex, color, alphaByte: 200, effect},
      });
      comparePixels('0x637ef0 single effect fold', snap, QUAD, (x, y) =>
        shadeExpected(
          spriteTexel(x - QUAD.x, y - QUAD.y),
          {color, alphaByte: 200, overlay: effect},
          clear,
        ),
      );
    }
    {
      const clear = [40, 30, 20, 255];
      const color = {colorG: 90};
      const rangedEffects = [
        {
          range: {startOrder: 0, startLayer: 0, endOrder: 10, endLayer: 5},
          bytes: {mono: 120, bright: 10},
        },
        {
          range: {startOrder: 5, startLayer: 2, endOrder: 5, endLayer: 2},
          bytes: {colorR: 210, colorRate: 99, addB: 17},
        },
        {
          range: {startOrder: 6, startLayer: 0, endOrder: 9, endLayer: 9},
          bytes: {reverse: 255},
        },
      ];
      const resolved = composerMod.siglusComposerResolveColor({
        color,
        alphaByte: 255,
        rangedEffects,
        order: 5,
        layer: 2,
      });
      const snap = drawQuadCase({
        clear,
        item: {texture: spriteTex, color, rangedEffects, order: 5, layer: 2},
      });
      comparePixels('0x637ef0 ranged effects gate', snap, QUAD, (x, y) =>
        shadeExpected(
          spriteTexel(x - QUAD.x, y - QUAD.y),
          {color: resolved.bytes, alphaByte: resolved.alphaByte},
          clear,
        ),
      );
    }

    // --- 5. Tonecurve LUT -----------------------------------------------------
    toneCache = new texCacheMod.SiglusTextureCache(gl);
    const curveOf = (name, monochromeOverride) => {
      const src = fixture.toneCurves[name];
      return {
        channels: src.channels.map((ch) => Uint8Array.from(ch)),
        monochrome: monochromeOverride ?? src.monochrome,
      };
    };
    const toneRefOf = (name, curveNo, monochromeOverride) => {
      const curve = curveOf(name, monochromeOverride);
      const handle = toneCache.uploadToneCurve(curveNo, curve);
      return {
        ref: {texture: handle.texture, width: 256, height: 1, monochrome: curve.monochrome},
        curve,
      };
    };
    const toneCases = [
      {name: 'tonecurve identity mono0', curve: 'identity', color: {}},
      {name: 'tonecurve inverted + bright', curve: 'inverted', color: {bright: 51}},
      {name: 'tonecurve gamma mono0.35 + mono40', curve: 'gamma', color: {mono: 40}},
      {name: 'tonecurve gamma mono1', curve: 'gamma', color: {}, mono: 1},
    ];
    toneCases.forEach((toneCase, index) => {
      const clear = [12, 22, 32, 255];
      const {ref, curve} = toneRefOf(toneCase.curve, index + 1, toneCase.mono);
      const snap = drawQuadCase({
        clear,
        item: {texture: spriteTex, color: toneCase.color, tone: ref},
      });
      comparePixels(toneCase.name, snap, QUAD, (x, y) =>
        shadeExpected(
          spriteTexel(x - QUAD.x, y - QUAD.y),
          {color: toneCase.color, toneCurve: curve},
          clear,
        ),
      );
    });

    // --- 6. Mask clipping -----------------------------------------------------
    {
      const clear = [10, 20, 30, 255];
      const maskData = new Uint8Array(fixture.mask.data);
      const maskAt = (sx, sy) =>
        shaders.siglusMaskTexelAt({width: 16, height: 12, data: maskData}, sx - 6, sy - 5);
      const snap = drawQuadCase({
        clear,
        item: {
          texture: spriteTex,
          mask: {texture: maskTex.texture, width: 16, height: 12, x: 6, y: 5},
        },
      });
      comparePixels('mask offset clipping', snap, QUAD, (x, y) =>
        shadeExpected(
          spriteTexel(x - QUAD.x, y - QUAD.y),
          {color: {}, maskTexel: maskAt(x - QUAD.x, y - QUAD.y)},
          clear,
        ),
      );
    }
    {
      const clear = [10, 20, 30, 255];
      const maskTexelFor = (sx, sy) => {
        const mu = ((sx + 0.5) / 32) * 0.5 + 0.25;
        const mv = ((sy + 0.5) / 24) * 0.5 + 0.25;
        if (mu < 0 || mu > 1 || mv < 0 || mv > 1) return [0, 0, 0, 0];
        const col = Math.min(15, Math.floor(mu * 16));
        const row = Math.min(11, Math.floor(mv * 12));
        return texelOf(fixture.mask.data, 16, col, row);
      };
      const snap = drawQuadCase({
        clear,
        item: {
          texture: spriteTex,
          mask: {
            texture: maskTex.texture,
            width: 16,
            height: 12,
            uvScale: [0.5, 0.5],
            uvOffset: [0.25, 0.25],
          },
        },
      });
      comparePixels('mask uv transform clipping', snap, QUAD, (x, y) =>
        shadeExpected(
          spriteTexel(x - QUAD.x, y - QUAD.y),
          {color: {}, maskTexel: maskTexelFor(x - QUAD.x, y - QUAD.y)},
          clear,
        ),
      );
    }
    {
      const clear = [10, 20, 30, 255];
      const clip = {left: 20, top: 16, right: 40, bottom: 28};
      const snap = drawQuadCase({clear, item: {texture: spriteTex, dstClip: clip}});
      comparePixels('dst clip scissor', snap, {x: 0, y: 0, w: W, h: H}, (x, y) => {
        const inside = x >= clip.left && x < clip.right && y >= clip.top && y < clip.bottom;
        if (!inside) return [...clear];
        const sx = x - QUAD.x;
        const sy = y - QUAD.y;
        if (sx < 0 || sy < 0 || sx >= 32 || sy >= 24) return [...clear];
        return shadeExpected(spriteTexel(sx, sy), {color: {}}, clear);
      });
    }

    // --- 7. 3D rotate/scale/centre -------------------------------------------
    const CLEAR3D = [9, 9, 18, 255];
    const expectedBilinear = (lx, ly) => [
      bilinearByte(blockData, 32, 24, lx / 32, ly / 24, 0),
      bilinearByte(blockData, 32, 24, lx / 32, ly / 24, 1),
      bilinearByte(blockData, 32, 24, lx / 32, ly / 24, 2),
      255,
    ];
    {
      const spec = {
        placed: [18, 10, 0],
        pivotLocal: [16, 12, 0],
        scale: [1500, 750],
        rotateZ: 300,
        rotateX: 120,
        rotateY: -200,
        width: 32,
        height: 24,
      };
      const matrix = transforms.siglusObjectLocalMatrix(spec);
      const localPoints = [
        [0, 0, 0],
        [32, 0, 0],
        [32, 24, 0],
        [0, 24, 0],
      ];
      const corners = localPoints.map((p) => {
        const t = transforms.siglusMat4TransformPoint(matrix, p);
        return [t[0], t[1]];
      });
      // Baked corners are an affine 2D projection of the local rect, so
      // the GPU's uv interpolation inverts with the 2D corner affine
      // (TL origin, TR/BL edge vectors), not a z=0 3D inverse.
      const [tl, tr, , bl] = corners;
      const e1 = [tr[0] - tl[0], tr[1] - tl[1]];
      const e2 = [bl[0] - tl[0], bl[1] - tl[1]];
      const det = e1[0] * e2[1] - e1[1] * e2[0];
      compositor.beginFrame(W, H, {clearColor: CLEAR3D});
      compositor.drawQuad({texture: blockTex, corners});
      const snap = readStage();
      compositor.endFrame();
      comparePixels(
        '3d rotate/scale/centre baked corners',
        snap,
        {x: 0, y: 0, w: W, h: H},
        (x, y) => {
          const dx = x + 0.5 - tl[0];
          const dy = y + 0.5 - tl[1];
          const lx = ((dx * e2[1] - dy * e2[0]) / det) * 32;
          const ly = ((e1[0] * dy - e1[1] * dx) / det) * 24;
          if (lx > 1 && lx < 31 && ly > 1 && ly < 23) return expectedBilinear(lx, ly);
          if (lx < -1 || lx > 33 || ly < -1 || ly > 25) return [...CLEAR3D];
          return null;
        },
      );
    }
    {
      const spec = {
        placed: [16, 12, 0],
        pivotLocal: [16, 12, 0],
        scale: [1100, 900],
        rotateZ: 150,
        rotateX: 180,
        rotateY: 260,
        width: 32,
        height: 24,
      };
      const camera = {kind: 'default', anchor: [32, 24], viewAngleTenths: 450};
      const mvp = transforms.siglusObjectMvpMatrix(spec, camera, W, H);
      compositor.beginFrame(W, H, {clearColor: CLEAR3D});
      compositor.drawQuad({
        texture: blockTex,
        corners: [
          [0, 0],
          [32, 0],
          [32, 24],
          [0, 24],
        ],
        mvp,
      });
      const snap = readStage();
      compositor.endFrame();
      comparePixels(
        '3d rotate/scale/centre perspective MVP',
        snap,
        {x: 0, y: 0, w: W, h: H},
        (x, y) => {
          const local = transforms.siglusScreenToSpriteLocal(x + 0.5, y + 0.5, spec, camera, {
            width: W,
            height: H,
          });
          if (!local) return [...CLEAR3D];
          if (local.x > 1 && local.x < 31 && local.y > 1 && local.y < 23)
            return expectedBilinear(local.x, local.y);
          if (local.x < -1 || local.x > 33 || local.y < -1 || local.y > 25) return [...CLEAR3D];
          return null;
        },
      );
    }

    // --- 8. Wipe softness (0x61c210) through the real presenter -------------
    if (wipePresenter) {
      const wipeMaskRef = wipePresenter.uploadMask({
        width: 32,
        height: 24,
        softness: 0,
        values: new Uint8Array(fixture.wipeMask.values),
      });
      const wipeCase = (name, {mode, progress01, softnessOption}) => {
        const softness =
          softnessOption === undefined ? undefined : wipeMod.wipeSoftness(softnessOption);
        wipePresenter.present({
          front: frontTex,
          back: backTex,
          mode,
          progress01,
          ...(mode === 'mask' ? {mask: wipeMaskRef, softness} : {}),
          width: 32,
          height: 24,
        });
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        const buf = new Uint8Array(32 * 24 * 4);
        gl.readPixels(0, 0, 32, 24, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        let differing = 0;
        let maxAbsDiff = 0;
        let first = null;
        for (let row = 0; row < 24; row++) {
          for (let x = 0; x < 32; x++) {
            const front = texelOf(fixture.front.data, 32, x, row);
            const back = texelOf(fixture.back.data, 32, x, row);
            const expected = wipes.siglusWipeBlendPixel(front, back, {
              progress01,
              ...(mode === 'mask'
                ? {maskByte: fixture.wipeMask.values[row * 32 + x], softness}
                : {}),
            });
            const i = (row * 32 + x) * 4;
            const actual = [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]];
            let worst = 0;
            for (let ch = 0; ch < 4; ch++)
              worst = Math.max(worst, Math.abs(actual[ch] - expected[ch]));
            maxAbsDiff = Math.max(maxAbsDiff, worst);
            if (worst > TOL) {
              differing++;
              first ??= {x, y: row, expected, actual};
            }
          }
        }
        record(name, differing === 0, {
          checked: 32 * 24,
          maxAbsDiff,
          ...(differing ? {differing, first} : {}),
        });
      };
      wipeCase('wipe crossfade p0.3', {mode: 'crossfade', progress01: 0.3});
      wipeCase('wipe crossfade p0', {mode: 'crossfade', progress01: 0});
      wipeCase('wipe crossfade p1', {mode: 'crossfade', progress01: 1});
      for (const [option, progress01] of [
        [0, 0.4],
        [1, 0.4],
        [2, 0.5],
        [3, 0.25],
        [5, 0.6],
        [8, 0.4],
        [8, 0],
        [8, 1],
      ]) {
        wipeCase(`wipe softness option ${option} p${progress01} (0x61c210)`, {
          mode: 'mask',
          progress01,
          softnessOption: option,
        });
      }
    } else {
      check('wipe presenter cases', false, {error: 'wipe presenter unavailable'});
    }

    // --- 9. Straight alpha: a semi-transparent texel is never premultiplied -
    {
      const clear = [10, 20, 30, 255];
      const quad = {x: 8, y: 8, w: 8, h: 8};
      const snap = drawQuadCase({clear, item: {texture: solidTex}, quad});
      const expected = shaders.siglusBlendPixel(clear, [200, 100, 50, 128], 'NORMAL');
      comparePixels('straight alpha texel over dst', snap, quad, () => [...expected]);
    }

    // --- 10. Phase 6 live GPU paths (frame clock -> renderScene/presentFrame) --
    // Everything below evaluates synthetic live objects through the real
    // frame clock at the frozen timestamp T0 (no wall clock is read) and
    // draws the evaluated scene with the real compositor, or composites
    // through the wipe presenter's single-clock presentFrame. Hand-fold
    // assertions pin the evaluated fields; pixel comparisons pin the GPU
    // output against the CPU oracle fed with those hand-folded bytes.
    {
      const T0 = 10000;
      const synthGraphic = (width = 32, height = 24, extra = {}) => ({
        image: {},
        width,
        height,
        x: 0,
        y: 0,
        centerX: 0,
        centerY: 0,
        ...extra,
      });
      const synthObject = (extra = {}) => ({
        name: 'synth',
        frames: [synthGraphic()],
        x: 0,
        y: 0,
        visible: true,
        pattern: 0,
        ...extra,
      });
      const effectSlot = (props = {}) => ({
        props: new Map(Object.entries(props).map(([key, value]) => [Number(key), value])),
        events: new Map(),
      });
      const FULL_RANGE = {
        startOrder: -2147483648,
        startLayer: -2147483648,
        endOrder: 2147483647,
        endLayer: 2147483647,
      };
      const near = (actual, expected, tolerance = 1e-6) =>
        typeof actual === 'number' && Math.abs(actual - expected) <= tolerance;
      const renderSceneSnap = (scene, resolvers, clear) => {
        compositor.renderScene(scene, resolvers, {
          width: W,
          height: H,
          clearColor: clear,
        });
        return compositor.snapshotPixels();
      };
      const spriteResolvers = {
        textureForQuad: () => spriteTex,
      };
      // UV of a stage pixel under a quad's affine corners (TL origin).
      const quadUvAt = (quad, x, y) => {
        const [tl, tr, , bl] = quad.corners;
        const [tuv, truv, , bluv] = quad.uvs;
        const e1 = [tr[0] - tl[0], tr[1] - tl[1]];
        const e2 = [bl[0] - tl[0], bl[1] - tl[1]];
        const det = e1[0] * e2[1] - e1[1] * e2[0];
        if (!det) return null;
        const dx = x + 0.5 - tl[0];
        const dy = y + 0.5 - tl[1];
        const lx = (dx * e2[1] - dy * e2[0]) / det;
        const ly = (e1[0] * dy - e1[1] * dx) / det;
        return {
          lx,
          ly,
          u: tuv[0] + lx * (truv[0] - tuv[0]) + ly * (bluv[0] - tuv[0]),
          v: tuv[1] + lx * (truv[1] - tuv[1]) + ly * (bluv[1] - tuv[1]),
        };
      };
      const bilinearTexel = (data, width, height, u, v) => [
        bilinearByte(data, width, height, u, v, 0),
        bilinearByte(data, width, height, u, v, 1),
        bilinearByte(data, width, height, u, v, 2),
        bilinearByte(data, width, height, u, v, 3),
      ];
      // Compare a rect against a quad's bilinear texture sample, skipping
      // a margin at the quad edges (coverage/rounding there is not texel).
      const compareQuadTexture = (name, snap, rect, quad, data, texW, texH, clear) => {
        comparePixels(name, snap, rect, (x, y) => {
          const at = quadUvAt(quad, x, y);
          if (!at) return null;
          const tx = at.u * texW;
          const ty = at.v * texH;
          if (tx > 1.5 && tx < texW - 1.5 && ty > 1.5 && ty < texH - 1.5)
            return bilinearTexel(data, texW, texH, at.u, at.v);
          if (at.lx < -0.05 || at.lx > 1.05 || at.ly < -0.05 || at.ly > 1.05) return [...clear];
          return null;
        });
      };

      // -- 10a. Multi-level parent->child hierarchy (0x638350) ----------------
      {
        const leaf = synthObject({name: 'leaf', x: 4, y: 2, frames: [synthGraphic(16, 12)]});
        const parent = synthObject({
          name: 'parent',
          x: 2,
          y: 3,
          frames: [synthGraphic(2, 2)],
          centerRep: [1, 0],
          rotateZ: 900,
          children: new Map([[2, leaf]]),
        });
        const grandparent = synthObject({
          name: 'grandparent',
          x: 12,
          y: 10,
          frames: [synthGraphic(2, 2)],
          centerRep: [2, 2],
          scale: [1500, 1000],
          children: new Map([[1, parent]]),
        });
        const tree = frameClockMod.evaluateSiglusObjectFrame(grandparent, T0, {
          width: W,
          height: H,
        });
        const leafQuad = tree.children[0].children[0];
        // Hand fold (compose B): parent pos = (2,2)+((2,3)-(2,2))+(12,10) =
        // (14,13) at scale 1500/1000, rotZ 900; leaf scaled about the
        // parent centreRep (1,0): (5.5,2), rotated 90deg -> offset (-2,4.5),
        // plus parent pos -> (13,17.5); scales multiply, rotations add.
        check(
          'live hierarchy folded leaf pos/scale/rotate (0x638350)',
          near(leafQuad.x, 13) &&
            near(leafQuad.y, 17.5) &&
            leafQuad.scale[0] === 1500 &&
            leafQuad.scale[1] === 1000 &&
            leafQuad.rotateZ === 900,
          {x: leafQuad.x, y: leafQuad.y, scale: leafQuad.scale, rotateZ: leafQuad.rotateZ},
        );
        check(
          'live hierarchy folded leaf corners',
          near(leafQuad.corners[0][0], 13) &&
            near(leafQuad.corners[0][1], 17.5) &&
            near(leafQuad.corners[1][1], 41.5) &&
            near(leafQuad.corners[2][0], 1) &&
            near(leafQuad.corners[3][0], 1),
          {corners: leafQuad.corners},
        );
        // The transforms-module chain fold agrees with the frame clock.
        const foldedSpec = transforms.siglusFoldedTransformSpecFromChain([
          {x: 12, y: 10, centerRep: [2, 2], scale: [1500, 1000]},
          {x: 2, y: 3, centerRep: [1, 0], rotateZ: 900},
          {x: 4, y: 2},
        ]);
        check(
          'live hierarchy transforms chain fold (0x638350)',
          near(foldedSpec.x, 13, 1e-3) &&
            near(foldedSpec.y, 17.5, 1e-3) &&
            near(foldedSpec.scale[0], 1500, 1e-3) &&
            near(foldedSpec.rotateZ, 900, 1e-3),
          {x: foldedSpec.x, y: foldedSpec.y, scale: foldedSpec.scale, rotateZ: foldedSpec.rotateZ},
        );
        const clear = [9, 9, 18, 255];
        const scene = {
          now: T0,
          width: W,
          height: H,
          quads: [tree],
          stageEffects: [],
          quake: tree.quake,
        };
        const snap = renderSceneSnap(scene, {textureForQuad: () => blockTex}, clear);
        // Leaf-only rect (parents paint at y<=14.5, above this rect).
        compareQuadTexture(
          'live hierarchy grandparent->parent->leaf pixels',
          snap,
          {x: 0, y: 16, w: 14, h: 26},
          leafQuad,
          blockData,
          32,
          24,
          clear,
        );
      }
      {
        // Pivot variant: leaf centre + centreRep move the stage pivot, so
        // the rotated child lands on the hand-computed corners.
        const leaf = synthObject({
          name: 'leaf2',
          x: 4,
          y: 2,
          center: [8, 6],
          centerRep: [2, 1],
          frames: [synthGraphic(16, 12, {centerX: 8, centerY: 6})],
        });
        const parent = synthObject({
          name: 'parent',
          x: 2,
          y: 3,
          frames: [synthGraphic(2, 2)],
          centerRep: [1, 0],
          rotateZ: 900,
          children: new Map([[2, leaf]]),
        });
        const grandparent = synthObject({
          name: 'grandparent',
          x: 12,
          y: 10,
          frames: [synthGraphic(2, 2)],
          centerRep: [2, 2],
          scale: [1500, 1000],
          children: new Map([[1, parent]]),
        });
        const tree = frameClockMod.evaluateSiglusObjectFrame(grandparent, T0, {
          width: W,
          height: H,
        });
        const leafQuad = tree.children[0].children[0];
        check(
          'live hierarchy pivot leaf corners (centre+centreRep)',
          near(leafQuad.corners[0][0], 28) &&
            near(leafQuad.corners[0][1], -8.5) &&
            near(leafQuad.corners[1][1], 15.5) &&
            near(leafQuad.corners[2][0], 16),
          {corners: leafQuad.corners, placedX: leafQuad.placedX, placedY: leafQuad.placedY},
        );
        const clear = [9, 9, 18, 255];
        const scene = {
          now: T0,
          width: W,
          height: H,
          quads: [tree],
          stageEffects: [],
          quake: tree.quake,
        };
        const snap = renderSceneSnap(scene, {textureForQuad: () => blockTex}, clear);
        compareQuadTexture(
          'live hierarchy pivot leaf pixels',
          snap,
          {x: 16, y: 0, w: 12, h: 16},
          leafQuad,
          blockData,
          32,
          24,
          clear,
        );
      }

      // -- 10b. Live ranged & screen stage effects (gate 0x61fe60) -------------
      {
        const clear = [10, 20, 30, 255];
        const rangedSlot = effectSlot({3: 200, 28: 10, 33: 5, 29: 20, 34: 7});
        const gateCases = [
          [9, 5, 0],
          [10, 4, 0],
          [10, 5, 200],
          [15, 999, 200],
          [20, 7, 200],
          [20, 8, 0],
          [21, 0, 0],
        ];
        for (const [order, layer, mono] of gateCases) {
          const sprite = synthObject({name: 'gated', x: 16, y: 12, order, layer});
          const scene = frameClockMod.evaluateSiglusSceneFrame(new Map([[0, sprite]]), T0, {
            width: W,
            height: H,
            stageEffects: new Map([['38.0', rangedSlot]]),
          });
          const quad = scene.quads[0];
          check(
            `live ranged gate fold order${order} layer${layer}`,
            (quad.effect?.mono ?? 0) === mono,
            {mono: quad.effect?.mono ?? 0},
          );
          const snap = renderSceneSnap(scene, spriteResolvers, clear);
          comparePixels(
            `live ranged gate pixels order${order} layer${layer} mono${mono}`,
            snap,
            QUAD,
            (x, y) => shadeExpected(spriteTexel(x - QUAD.x, y - QUAD.y), {color: {mono}}, clear),
          );
        }
      }
      {
        // Stacked front slots: screen-blend mono, saturating add, tint.
        const clear = [10, 20, 30, 255];
        const sprite = synthObject({name: 'stacked', x: 16, y: 12});
        const scene = frameClockMod.evaluateSiglusSceneFrame(new Map([[0, sprite]]), T0, {
          width: W,
          height: H,
          stageEffects: new Map([
            ['38.0', effectSlot({3: 128, 10: 255, 7: 200, 8: 100, 9: 50, 11: 200})],
            ['38.1', effectSlot({3: 128, 11: 100})],
          ]),
        });
        const fx = scene.quads[0].effect;
        check(
          'live stacked effects fold (screen-blend/saturate/tint)',
          fx?.mono === 192 && fx?.addR === 255 && fx?.colorRate === 255 && fx?.colorR === 200,
          {effect: fx},
        );
        check(
          'live stacked effect colorMatrix present',
          Array.isArray(fx?.colorMatrix) &&
            fx.colorMatrix.length === 20 &&
            fx.colorMatrix.every((v) => Number.isFinite(v)),
          {},
        );
        const snap = renderSceneSnap(scene, spriteResolvers, clear);
        comparePixels('live stacked effects pixels', snap, QUAD, (x, y) =>
          shadeExpected(
            spriteTexel(x - QUAD.x, y - QUAD.y),
            {
              color: {
                mono: 192,
                colorR: 200,
                colorG: 100,
                colorB: 50,
                colorRate: 255,
                addR: 255,
              },
            },
            clear,
          ),
        );
      }
      {
        // EXCALL front slot gated by allocation (0x62036b).
        const clear = [10, 20, 30, 255];
        const excall = new Map([['65.1.0', effectSlot({3: 128})]]);
        for (const [allocated, mono] of [
          [false, 0],
          [true, 128],
        ]) {
          const sprite = synthObject({name: 'excall', x: 16, y: 12});
          const scene = frameClockMod.evaluateSiglusSceneFrame(new Map([[0, sprite]]), T0, {
            width: W,
            height: H,
            stageEffects: excall,
            excallAllocated: allocated,
          });
          check(
            `live EXCALL gate allocated=${allocated}`,
            (scene.quads[0].effect?.mono ?? 0) === mono,
            {mono: scene.quads[0].effect?.mono ?? 0},
          );
          const snap = renderSceneSnap(scene, spriteResolvers, clear);
          comparePixels(`live EXCALL pixels allocated=${allocated}`, snap, QUAD, (x, y) =>
            shadeExpected(spriteTexel(x - QUAD.x, y - QUAD.y), {color: {mono}}, clear),
          );
        }
      }
      {
        // Screen (70.*) effect over the sprite's own colour props, with a
        // screen x/y offset folding into the drawn corners.
        const clear = [12, 22, 32, 255];
        const sprite = synthObject({
          name: 'screenfx',
          x: 16,
          y: 12,
          colorProps: {mono: 40, bright: 20},
        });
        const scene = frameClockMod.evaluateSiglusSceneFrame(new Map([[0, sprite]]), T0, {
          width: W,
          height: H,
          stageEffects: new Map([
            [
              '70.0',
              effectSlot({
                0: 2,
                1: -1,
                3: 60,
                4: 30,
                5: 20,
                6: 10,
                7: 255,
                8: 0,
                9: 128,
                10: 200,
                11: 5,
                12: 6,
                13: 7,
              }),
            ],
          ]),
        });
        const fx = scene.effect;
        check(
          'live screen effect fold fields',
          fx?.mono === 60 &&
            fx?.reverse === 30 &&
            fx?.bright === 20 &&
            fx?.dark === 10 &&
            fx?.colorRate === 200 &&
            fx?.addB === 7 &&
            fx?.x === 2 &&
            fx?.y === -1 &&
            fx?.affectAll === true &&
            Array.isArray(fx?.colorMatrix) &&
            fx.colorMatrix.length === 20,
          {effect: fx},
        );
        const resolved = composerMod.siglusComposerResolveColor({
          color: scene.quads[0].color,
          alphaByte: 255,
          rangedEffects: [{range: FULL_RANGE, bytes: composerMod.siglusComposerEffectBytes(fx)}],
          order: 0,
          layer: 0,
        });
        const snap = renderSceneSnap(scene, spriteResolvers, clear);
        const shifted = {x: QUAD.x + 2, y: QUAD.y - 1, w: QUAD.w, h: QUAD.h};
        comparePixels(
          'live screen effect pixels (own mono/bright + screen)',
          snap,
          shifted,
          (x, y) =>
            shadeExpected(
              spriteTexel(x - shifted.x, y - shifted.y),
              {color: resolved.bytes, alphaByte: resolved.alphaByte},
              clear,
            ),
        );
      }
      {
        // Front + screen x/y offsets stack into the drawn corners.
        const clear = [10, 20, 30, 255];
        const sprite = synthObject({name: 'fxoffset', x: 10, y: 20});
        const scene = frameClockMod.evaluateSiglusSceneFrame(new Map([[0, sprite]]), T0, {
          width: W,
          height: H,
          stageEffects: new Map([
            ['38.0', effectSlot({0: 15, 1: -7})],
            ['70.0', effectSlot({0: 3, 1: 4, 3: 10})],
          ]),
        });
        check(
          'live effect offsets fold (front 15,-7 screen 3,4)',
          scene.quads[0].effect?.x === 15 &&
            scene.quads[0].effect?.y === -7 &&
            scene.effect?.x === 3 &&
            scene.effect?.y === 4,
          {quadEffect: scene.quads[0].effect, screen: scene.effect},
        );
        const snap = renderSceneSnap(scene, spriteResolvers, clear);
        const shifted = {x: 28, y: 17, w: 32, h: 24};
        comparePixels('live effect offset pixels', snap, shifted, (x, y) =>
          shadeExpected(spriteTexel(x - shifted.x, y - shifted.y), {color: {mono: 10}}, clear),
        );
      }

      // -- 10c. Live object masks + GAN switching (ticks 0x5d3d40 / 0x69243c) --
      {
        const clear = [10, 20, 30, 255];
        const xEvent = {
          mode: 0,
          from: 16,
          target: 28,
          duration: 1000,
          delay: 0,
          easing: 0,
          started: T0,
          endAt: T0 + 1000,
        };
        const sprite = synthObject({name: 'masked', x: 16, y: 12, mask: 1});
        const scene = frameClockMod.evaluateSiglusSceneFrame(new Map([[0, sprite]]), T0 + 500, {
          width: W,
          height: H,
          masks: new Map([[1, {name: 'synthetic-mask', x: 16, y: 17, xEvent}]]),
        });
        const quad = scene.quads[0];
        check(
          'live mask intEvent offset at midpoint (0x5d3d40)',
          quad.mask?.x === 22 && quad.mask?.y === 17 && quad.mask?.slot === 1,
          {mask: quad.mask},
        );
        const maskData = new Uint8Array(fixture.mask.data);
        const snap = renderSceneSnap(
          scene,
          {
            textureForQuad: () => spriteTex,
            maskForQuad: () => ({texture: maskTex.texture, width: 16, height: 12}),
          },
          clear,
        );
        comparePixels('live mask pixels (animated offset)', snap, QUAD, (x, y) => {
          const sx = x - QUAD.x;
          const sy = y - QUAD.y;
          return shadeExpected(
            spriteTexel(sx, sy),
            {
              color: {},
              maskTexel: shaders.siglusMaskTexelAt(
                {width: 16, height: 12, data: maskData},
                sx - 6,
                sy - 5,
              ),
            },
            clear,
          );
        });
      }
      {
        const clear = [10, 20, 30, 255];
        const ganFrames = [
          {pattern: 0, x: 0, y: 0, alpha: 255, duration: 100},
          {pattern: 1, x: 2, y: 1, alpha: 128, duration: 100},
        ];
        const ganContext = {
          width: W,
          height: H,
          ganSequences: new Map([
            [frameClockMod.siglusGanSequenceKey('synthetic.gan', 0), ganFrames],
          ]),
        };
        const ganObject = (loop) =>
          synthObject({
            name: 'gan',
            x: 10,
            y: 10,
            gan: {file: 'synthetic.gan', sequence: 0, loop, started: T0},
            frames: [synthGraphic(), synthGraphic()],
          });
        const ganCases = [
          {
            now: T0 + 50,
            frameIndex: 0,
            pattern: 0,
            alpha: 255,
            placed: [10, 10],
            tex: spriteTex,
            data: fixture.sprite.data,
          },
          {
            now: T0 + 150,
            frameIndex: 1,
            pattern: 1,
            alpha: 128,
            placed: [12, 11],
            tex: frontTex,
            data: fixture.front.data,
          },
          {
            now: T0 + 250,
            frameIndex: 0,
            pattern: 0,
            alpha: 255,
            placed: [10, 10],
            tex: spriteTex,
            data: fixture.sprite.data,
          },
        ];
        for (const ganCase of ganCases) {
          const scene = frameClockMod.evaluateSiglusSceneFrame(
            new Map([[0, ganObject(true)]]),
            ganCase.now,
            ganContext,
          );
          const quad = scene.quads[0];
          check(
            `live GAN frame at +${ganCase.now - T0}ms (0x69243c)`,
            quad.gan?.frameIndex === ganCase.frameIndex &&
              quad.pattern === ganCase.pattern &&
              quad.gan?.alpha === ganCase.alpha &&
              quad.placedX === ganCase.placed[0] &&
              quad.placedY === ganCase.placed[1],
            {gan: quad.gan, pattern: quad.pattern},
          );
          const snap = renderSceneSnap(
            scene,
            {
              textureForQuad: (q) =>
                q.gan && q.gan.frameIndex < 0 ? undefined : q.pattern === 1 ? frontTex : spriteTex,
            },
            clear,
          );
          const rect = {x: ganCase.placed[0], y: ganCase.placed[1], w: 32, h: 24};
          const alphaByte = Math.trunc((255 * ganCase.alpha) / 255);
          comparePixels(
            `live GAN pixels frame ${ganCase.frameIndex} alpha ${ganCase.alpha}`,
            snap,
            rect,
            (x, y) =>
              shadeExpected(
                texelOf(ganCase.data, 32, x - rect.x, y - rect.y),
                {color: {}, alphaByte},
                clear,
              ),
          );
        }
        // Finite GAN rests on its last frame past the total.
        const finiteScene = frameClockMod.evaluateSiglusSceneFrame(
          new Map([[0, ganObject(false)]]),
          T0 + 500,
          ganContext,
        );
        check(
          'live GAN finite rests on last frame',
          finiteScene.quads[0].gan?.frameIndex === 1 && finiteScene.quads[0].pattern === 1,
          {gan: finiteScene.quads[0].gan},
        );
        // Unresolved GAN (no frame table) draws nothing on GPU.
        const unresolved = frameClockMod.evaluateSiglusSceneFrame(
          new Map([[0, ganObject(true)]]),
          T0 + 150,
          {width: W, height: H},
        );
        check('live GAN unresolved frameIndex -1', unresolved.quads[0].gan?.frameIndex === -1, {
          gan: unresolved.quads[0].gan,
        });
        const snap = renderSceneSnap(
          unresolved,
          {
            textureForQuad: (q) => (q.gan && q.gan.frameIndex < 0 ? undefined : spriteTex),
          },
          clear,
        );
        comparePixels(
          'live GAN unresolved stays off GPU',
          snap,
          {x: 10, y: 10, w: 32, h: 24},
          () => [...clear],
        );
      }

      // -- 10d. Live GPU quakes: scene corners + wipe UV sampling (0x60a3a0) ----
      {
        const clear = [10, 20, 30, 255];
        const vecSpec = {
          started: T0,
          type: 0,
          period: 100,
          cycles: 1,
          decayCycles: 0,
          power: 20,
          direction: [1, 0],
        };
        const scene = frameClockMod.evaluateSiglusSceneFrame(
          new Map([[0, synthObject({name: 'vquake', x: 16, y: 12})]]),
          T0 + 50,
          {width: W, height: H, quakes: [vecSpec]},
        );
        check(
          'live vec quake peak dx20 at +50ms (0x60a3a0)',
          scene.quake.dx === 20 && scene.quake.dy === 0 && scene.quake.active === true,
          {quake: scene.quake},
        );
        const snap = renderSceneSnap(scene, spriteResolvers, clear);
        comparePixels(
          'live vec quake pixels (XY offset corners)',
          snap,
          {x: 0, y: 0, w: W, h: H},
          (x, y) => {
            const sx = x - 36;
            const sy = y - 12;
            if (sx < 0 || sy < 0 || sx >= 32 || sy >= 24) return [...clear];
            return shadeExpected(spriteTexel(sx, sy), {color: {}}, clear);
          },
        );
      }
      {
        const clear = [10, 20, 30, 255];
        const stepsSpec = {
          started: T0,
          type: 'steps',
          period: 0,
          cycles: 0,
          decayCycles: 0,
          power: 0,
          steps: [
            [3, -2, 100],
            [-5, 4, 100],
          ],
        };
        const scene = frameClockMod.evaluateSiglusSceneFrame(
          new Map([[0, synthObject({name: 'squake', x: 16, y: 12})]]),
          T0 + 150,
          {width: W, height: H, quakes: [stepsSpec]},
        );
        check(
          'live steps quake second step (-5,4)',
          scene.quake.dx === -5 && scene.quake.dy === 4 && scene.quake.active === true,
          {quake: scene.quake},
        );
        const snap = renderSceneSnap(scene, spriteResolvers, clear);
        comparePixels('live steps quake pixels', snap, {x: 0, y: 0, w: W, h: H}, (x, y) => {
          const sx = x - 11;
          const sy = y - 16;
          if (sx < 0 || sy < 0 || sx >= 32 || sy >= 24) return [...clear];
          return shadeExpected(spriteTexel(sx, sy), {color: {}}, clear);
        });
      }
      {
        const clear = [9, 9, 18, 255];
        const zoomSpec = {
          started: T0,
          type: 2,
          period: 200,
          cycles: 1,
          decayCycles: 0,
          power: 128,
          centerX: 0,
          centerY: 0,
        };
        const scene = frameClockMod.evaluateSiglusSceneFrame(
          new Map([[0, synthObject({name: 'zquake', x: 16, y: 12})]]),
          T0 + 100,
          {width: W, height: H, quakes: [zoomSpec]},
        );
        const quad = scene.quads[0];
        check(
          'live zoom quake peak 2000 permille full-stage corners (0x60a6f1)',
          scene.quake.zoomPermille === 2000 &&
            near(quad.corners[0][0], 0) &&
            near(quad.corners[0][1], 0) &&
            near(quad.corners[2][0], 64) &&
            near(quad.corners[2][1], 48),
          {quake: scene.quake, corners: quad.corners},
        );
        const snap = renderSceneSnap(scene, {textureForQuad: () => blockTex}, clear);
        compareQuadTexture(
          'live zoom quake pixels (UV sampling)',
          snap,
          {x: 0, y: 0, w: W, h: H},
          quad,
          blockData,
          32,
          24,
          clear,
        );
      }

      // -- 10e. Live GPU wipes via presentFrame (progress leaf 0x630f6c) -------
      if (wipePresenter) {
        const readWipeCanvas = () => {
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          const buf = new Uint8Array(32 * 24 * 4);
          gl.readPixels(0, 0, 32, 24, gl.RGBA, gl.UNSIGNED_BYTE, buf);
          return buf;
        };
        const compareWipeBuffer = (name, buf, expectedAt) => {
          let differing = 0;
          let checked = 0;
          let maxAbsDiff = 0;
          let first = null;
          for (let row = 0; row < 24; row++) {
            for (let x = 0; x < 32; x++) {
              const expected = expectedAt(x, row);
              if (expected === null) continue;
              checked++;
              const i = (row * 32 + x) * 4;
              const actual = [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]];
              let worst = 0;
              for (let ch = 0; ch < 4; ch++)
                worst = Math.max(worst, Math.abs(actual[ch] - expected[ch]));
              maxAbsDiff = Math.max(maxAbsDiff, worst);
              if (worst > TOL) {
                differing++;
                first ??= {x, y: row, expected, actual};
              }
            }
          }
          record(name, differing === 0, {
            checked,
            maxAbsDiff,
            ...(differing ? {differing, first} : {}),
          });
        };
        {
          // Crossfade mid-progress on the single wipe clock.
          const result = wipePresenter.presentFrame({
            front: frontTex,
            back: backTex,
            source: {kind: 'crossfade'},
            clock: {started: T0, duration: 1000, speedMode: 0},
            now: T0 + 300,
            width: 32,
            height: 24,
          });
          check(
            'live wipe crossfade progress at +300/1000ms (0x630f6c)',
            result.mode === 'crossfade' &&
              near(result.progress01, 0.3, 1 / 65536) &&
              result.finished === false,
            {progress01: result.progress01, mode: result.mode, finished: result.finished},
          );
          const buf = readWipeCanvas();
          compareWipeBuffer('live wipe crossfade mid-progress pixels', buf, (x, row) =>
            wipes.siglusWipeBlendPixel(
              texelOf(fixture.front.data, 32, x, row),
              texelOf(fixture.back.data, 32, x, row),
              {
                progress01: result.progress01,
              },
            ),
          );
        }
        {
          // Custom mask wipe mid-progress (softness option 2 -> 3/4).
          const softness = wipeMod.wipeSoftness(2);
          const result = wipePresenter.presentFrame({
            front: frontTex,
            back: backTex,
            source: wipes.siglusMaskWipeSource({
              softness,
              width: 32,
              height: 24,
              values: new Uint8Array(fixture.wipeMask.values),
            }),
            clock: {started: T0, duration: 1000, speedMode: 1},
            now: T0 + 500,
            width: 32,
            height: 24,
          });
          check(
            'live wipe custom mask quad-in progress at +500/1000ms',
            result.mode === 'mask' &&
              near(result.progress01, 0.25, 1 / 65536) &&
              result.finished === false,
            {progress01: result.progress01, mode: result.mode},
          );
          const buf = readWipeCanvas();
          compareWipeBuffer('live wipe custom mask mid-progress pixels', buf, (x, row) =>
            wipes.siglusWipeBlendPixel(
              texelOf(fixture.front.data, 32, x, row),
              texelOf(fixture.back.data, 32, x, row),
              {
                progress01: result.progress01,
                maskByte: fixture.wipeMask.values[row * 32 + x],
                softness,
              },
            ),
          );
        }
        {
          // Crossfade under a live steps quake: front/back sample at the
          // quake-inverse UV (offset folded into the shader uniforms).
          const stepsSpec = {
            started: T0,
            type: 'steps',
            period: 0,
            cycles: 0,
            decayCycles: 0,
            power: 0,
            steps: [[4, -3, 1000]],
          };
          const result = wipePresenter.presentFrame({
            front: blockTex,
            back: backBlockTex,
            source: {kind: 'crossfade'},
            clock: {started: T0, duration: 1000, speedMode: 0},
            now: T0 + 500,
            width: 32,
            height: 24,
            quakes: [stepsSpec],
          });
          check(
            'live wipe quake uniforms offset (dx/width, -dy/height)',
            result.quake.dx === 4 &&
              result.quake.dy === -3 &&
              near(result.quakeUniforms.offsetUv[0], 4 / 32) &&
              near(result.quakeUniforms.offsetUv[1], 3 / 24) &&
              near(result.quakeUniforms.zoom, 1),
            {quake: result.quake, uniforms: result.quakeUniforms},
          );
          const buf = readWipeCanvas();
          compareWipeBuffer('live wipe+quake UV sampling pixels', buf, (x, row) => {
            const suv = wipes.siglusQuakeSampleUv(
              [(x + 0.5) / 32, (row + 0.5) / 24],
              result.quakeUniforms,
            );
            const sx = suv[0] * 32;
            const sy = suv[1] * 24;
            if (sx < 1 || sx > 31 || sy < 1 || sy > 23) return null;
            return wipes.siglusWipeBlendPixel(
              bilinearTexel(blockData, 32, 24, suv[0], suv[1]),
              bilinearTexel(backBlockData, 32, 24, suv[0], suv[1]),
              {progress01: result.progress01},
            );
          });
        }
        {
          // Zoom quake UV sampling in the wipe shader (zoom 2x at peak).
          const zoomSpec = {
            started: T0,
            type: 2,
            period: 200,
            cycles: 1,
            decayCycles: 0,
            power: 128,
            centerX: 0,
            centerY: 0,
          };
          const result = wipePresenter.presentFrame({
            front: blockTex,
            back: backBlockTex,
            source: {kind: 'crossfade'},
            clock: {started: T0, duration: 1000, speedMode: 0},
            now: T0 + 100,
            width: 32,
            height: 24,
            quakes: [zoomSpec],
          });
          check(
            'live wipe zoom uniforms (2000 permille -> zoom 2)',
            result.quake.zoomPermille === 2000 && near(result.quakeUniforms.zoom, 2),
            {quake: result.quake, uniforms: result.quakeUniforms},
          );
          const buf = readWipeCanvas();
          compareWipeBuffer('live wipe zoom UV sampling pixels', buf, (x, row) => {
            const suv = wipes.siglusQuakeSampleUv(
              [(x + 0.5) / 32, (row + 0.5) / 24],
              result.quakeUniforms,
            );
            const sx = suv[0] * 32;
            const sy = suv[1] * 24;
            if (sx < 1 || sx > 31 || sy < 1 || sy > 23) return null;
            return wipes.siglusWipeBlendPixel(
              bilinearTexel(blockData, 32, 24, suv[0], suv[1]),
              bilinearTexel(backBlockData, 32, 24, suv[0], suv[1]),
              {progress01: result.progress01},
            );
          });
        }
      } else {
        check('live wipe presentFrame cases', false, {error: 'wipe presenter unavailable'});
      }
    }
  } catch (error) {
    record('probe execution', false, {error: String(error?.stack ?? error?.message ?? error)});
  } finally {
    try {
      toneCache?.dispose();
    } catch {}
    try {
      wipePresenter?.dispose();
    } catch {}
    try {
      compositor?.dispose();
    } catch {}
    for (const ref of [spriteTex, maskTex, frontTex, backTex, solidTex, blockTex, backBlockTex]) {
      try {
        gl.deleteTexture(ref.texture);
      } catch {}
    }
    console.warn = originalWarn;
  }
  const failedList = results.filter((r) => !r.pass);
  return {
    available: true,
    adapter: {
      renderer: String(gl.getParameter(gl.RENDERER) ?? ''),
      vendor: String(gl.getParameter(gl.VENDOR) ?? ''),
      version: String(gl.getParameter(gl.VERSION) ?? ''),
    },
    cases: results.length,
    failed: failedList.length,
    failures: failedList,
    warnings,
  };
}

export {pageMain};

function formatUsage() {
  return [
    'Usage: node tools/probe-siglus-webgl2.mjs [--browser path] [--output results.json] [--smoke] [--iterations N]',
    'Compiles/links the Siglus WebGL2 compositor and wipe shaders in headless Chromium and compares readPixels against the native CPU oracle (±1 LSB) over generated patterns only. Build dist first with npm run build:runtime.',
  ].join('\n');
}

function isMainModule() {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(resolve(entry)).href;
}

if (isMainModule()) {
  if (process.argv.includes('--help')) {
    console.log(formatUsage());
  } else {
    try {
      const result = await runSyntheticBrowserProbe({
        options: parseSyntheticBrowserOptions(process.argv.slice(2)),
        fixture: buildSiglusWebGlProbeFixture(),
        pageMain,
        runtimeRoot: fileURLToPath(new URL('../dist/', import.meta.url)),
        name: 'vn-siglus-webgl2',
      });
      console.log(
        JSON.stringify(
          {
            adapter: result.adapter,
            cases: result.cases,
            failed: result.failed,
            failures: result.failures,
            warnings: result.warnings,
          },
          null,
          2,
        ),
      );
      if (result.failed) process.exitCode = 1;
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
