import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {SIGLUS_COMPOSER_VA} from '../dist/engines/siglus/webgl/composer.js';
import {SIGLUS_FRAME_CLOCK_VA} from '../dist/engines/siglus/webgl/frame-clock.js';
import {SIGLUS_TRANSFORM_VA} from '../dist/engines/siglus/webgl/transforms.js';
import {SIGLUS_WIPE_VA} from '../dist/engines/siglus/webgl/wipes.js';
import {
  SIGLUS_WEBGL_PROBE_CATEGORIES,
  SIGLUS_WEBGL_PROBE_VA,
  buildSiglusWebGlProbeFixture,
  createSeededRandom,
  pageMain as siglusWebGlProbePageMain,
} from '../tools/probe-siglus-webgl2.mjs';

/**
 * Phase 6 live-GPU pixel-parity probe contract (Node side). The probe
 * itself runs in real headless Chromium (`node
 * tools/probe-siglus-webgl2.mjs`, synthetic generated patterns only, no
 * screenshots and no game assets); this file pins its coverage
 * categories, native VA citations and fixture determinism so the live
 * Phase 6 cases (parent->child folding, ranged/screen stage effects,
 * masks + GAN, GPU quakes, GPU wipes) cannot silently drop out of the
 * probe, and re-verifies the newly cited native instruction bytes in
 * anemoi SiglusEngine.exe 1.1.141.3. No wall clock is read anywhere in
 * this file.
 */

const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const optional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);

test('probe covers Phase 5 categories plus the five Phase 6 live-GPU categories', () => {
  assert.deepEqual(
    [...SIGLUS_WEBGL_PROBE_CATEGORIES],
    [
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
    ],
  );
  assert.equal(typeof siglusWebGlProbePageMain, 'function');
});

test('probe VA pins match the dist frame-clock/transforms/composer/wipe exports', () => {
  // Phase 5 pins (unchanged).
  assert.equal(SIGLUS_WEBGL_PROBE_VA.stageA, 0xa83fa0);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.stageB, 0xa840c0);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.effectCompose, SIGLUS_COMPOSER_VA.effectCompose);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.blendSetter, SIGLUS_COMPOSER_VA.blendSetter);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.softnessTable, SIGLUS_WIPE_VA.softnessTable);
  // Phase 6 pins: parent->child folding (compose tick + leaf B).
  assert.equal(SIGLUS_WEBGL_PROBE_VA.composeTick, SIGLUS_FRAME_CLOCK_VA.composeTick);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.composeTick, 0x5fe5b0);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.drawPrepTickCall, SIGLUS_FRAME_CLOCK_VA.drawPrepTickCall);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.drawPrepTickCall, 0x5fc858);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.drawPrepComposeCall, 0x5fc875);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.composeRecordB, SIGLUS_TRANSFORM_VA.composeRecordB);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.composeRecordB, 0x638350);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.composeScaleX, SIGLUS_FRAME_CLOCK_VA.composeScaleX);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.composeScaleX, 0x6383b0);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.composeCosZ, 0x638405);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.composeSinZ, 0x638422);
  // Ranged stage-effect gate + EXCALL allocation gate.
  assert.equal(SIGLUS_WEBGL_PROBE_VA.stageEffectGate, SIGLUS_COMPOSER_VA.stageEffectGate);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.stageEffectGate, 0x61fe60);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.stageEffectApply, SIGLUS_COMPOSER_VA.stageEffectApply);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.stageEffectApply, 0x61fead);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.excallGate, 0x62036b);
  // GAN tick / quake calc / wipe progress.
  assert.equal(SIGLUS_WEBGL_PROBE_VA.ganTick, 0x69243c);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.ganLoopDivide, 0x6924a7);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.quakeCalc, SIGLUS_WIPE_VA.quakeCalc);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.quakeCalc, 0x60a3a0);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.quakeZoomStage, SIGLUS_WIPE_VA.quakeZoomStage);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.quakeZoomPeakDivide, 0x60a6f1);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.wipeStartTimeSeed, SIGLUS_WIPE_VA.startTimeSeed);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.wipeStartTimeSeed, 0x630f54);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.wipeProgressDurationTest, 0x630f6c);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.wipeProgressFinishGate, SIGLUS_WIPE_VA.progressFinishGate);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.stageSwap, SIGLUS_WIPE_VA.stageSwap);
  assert.equal(SIGLUS_WEBGL_PROBE_VA.stageSwap, 0x616060);
});

test('probe fixture stays synthetic, deterministic and fully sized', () => {
  const fixture = buildSiglusWebGlProbeFixture();
  assert.deepEqual(fixture.stage, {width: 64, height: 48});
  assert.equal(fixture.sprite.data.length, 32 * 24 * 4);
  assert.equal(fixture.mask.data.length, 16 * 12 * 4);
  assert.equal(fixture.front.data.length, 32 * 24 * 4);
  assert.equal(fixture.back.data.length, 32 * 24 * 4);
  assert.equal(fixture.wipeMask.values.length, 32 * 24);
  assert.deepEqual(fixture.handpickedTexels[0], [200, 100, 50, 255]);
  assert.deepEqual(buildSiglusWebGlProbeFixture(), fixture, 'fixture builder is deterministic');
  const a = createSeededRandom(0x516c75);
  const b = createSeededRandom(0x516c75);
  assert.deepEqual([a(), a(), a()], [b(), b(), b()]);
});

test('probe source drives the live Phase 6 paths and stays screenshot-free', () => {
  const source = fs.readFileSync(
    new URL('../tools/probe-siglus-webgl2.mjs', import.meta.url),
    'utf8',
  );
  assert.ok(source.includes('runSyntheticBrowserProbe'), 'probe uses the synthetic harness');
  assert.ok(source.includes('UNPACK_PREMULTIPLY_ALPHA_WEBGL'), 'probe uploads straight alpha');
  // Live paths: frame-clock evaluation into renderScene, single-clock
  // wipe presentFrame with quake UV sampling, transform chain folding.
  for (const required of [
    'evaluateSiglusSceneFrame',
    'evaluateSiglusObjectFrame',
    'renderScene',
    'presentFrame',
    'siglusQuakeSampleUv',
    'siglusMaskWipeSource',
    'siglusFoldedTransformSpecFromChain',
    'siglusGanSequenceKey',
    'live hierarchy',
    'live ranged gate',
    'live screen effect',
    'live EXCALL',
    'live mask intEvent',
    'live GAN frame',
    'live vec quake',
    'live zoom quake',
    'live wipe crossfade',
    'live wipe custom mask',
    'live wipe zoom',
  ]) {
    assert.ok(source.includes(required), `probe must contain live case marker ${required}`);
  }
  for (const forbidden of ['captureScreenshot', 'toDataURL', 'Page.capture', 'screenshot()']) {
    assert.equal(source.includes(forbidden), false, `probe must not contain ${forbidden}`);
  }
});

test(
  'PE pin: Phase 6 fold/gate/GAN/quake/wipe instruction bytes match anemoi 1.1.141.3',
  {skip: optional},
  () => {
    const bytes = fs.readFileSync(exe);
    assert.equal(
      createHash('sha256').update(bytes).digest('hex'),
      '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
    );
    const image = PeImage.parse(bytes);
    const at = (va, n) => {
      const off = image.fileOffset(va - Number(image.imageBase), n);
      return [...bytes.subarray(off, off + n)];
    };
    const callTarget = (va) => {
      const rel = bytes.readInt32LE(image.fileOffset(va - Number(image.imageBase) + 1, 4));
      return va + 5 + rel;
    };
    // Draw preparation: tick call then compose-B call (parent->child fold).
    assert.equal(callTarget(0x5fc858), 0x5fe5b0, 'draw prep calls the compose tick at 0x5fc858');
    assert.equal(callTarget(0x5fc875), 0x638350, 'draw prep calls compose B at 0x5fc875');
    assert.deepEqual(at(0x5feb70, 6), [0x8b, 0x8e, 0xb0, 0x12, 0x00, 0x00], 'tick parent fold');
    // Compose B: scale about parent centreRep, rotate by parent Z only.
    assert.deepEqual(at(0x6383b0, 5), [0xf3, 0x0f, 0x59, 0x4b, 0x38], 'mulss by parent scaleX');
    assert.equal(callTarget(0x638405), 0x562ed0, 'cosf for parent Z at 0x638405');
    assert.equal(callTarget(0x638422), 0x562ef0, 'sinf for parent Z at 0x638422');
    assert.deepEqual(at(0x63843a, 4), [0xf3, 0x0f, 0x5c, 0xc8], 'subss cos*dx - sin*dy');
    assert.deepEqual(at(0x63849a, 5), [0xf3, 0x0f, 0x58, 0x43, 0x14], 'addss parent pos x');
    // Ranged gate: begin/end order+layer compares, then compose call.
    assert.deepEqual(
      at(0x61fe6e, 6),
      [0x39, 0x87, 0x08, 0x03, 0x00, 0x00],
      'cmp [edi+0x308],eax begin-order at 0x61fe6e',
    );
    assert.deepEqual(at(0x61fe74, 2), [0x7c, 0x12], 'signed jl at 0x61fe74');
    assert.deepEqual(at(0x61fea0, 2), [0x7f, 0x13], 'signed jg at 0x61fea0');
    assert.equal(callTarget(0x61fead), 0x637ef0, 'in-range records reach compose at 0x61fead');
    // EXCALL allocation gate load.
    assert.deepEqual(at(0x62036b, 5), [0xa1, 0x54, 0x1a, 0xae, 0x00], 'mov eax,[0xae1a54]');
    // GAN tick: nonpositive total still selects, looping idiv, first-end wins.
    assert.deepEqual(at(0x69243c, 4), [0x83, 0x7e, 0x0c, 0x00], 'cmp [esi+0xc],0 at 0x69243c');
    assert.deepEqual(at(0x692440, 2), [0x7e, 0x57], 'jle still selects at 0x692440');
    assert.deepEqual(at(0x6924a7, 3), [0xf7, 0x7e, 0x0c], 'idiv modulo total at 0x6924a7');
    assert.deepEqual(at(0x6924b6, 3), [0x39, 0x50, 0x18], 'cmp cumulative end at 0x6924b6');
    // Quake calc: zoom type test, power clamp, peak divide.
    assert.deepEqual(at(0x60a6c3, 3), [0x83, 0xfa, 0x02], 'cmp edx,2 zoom stage at 0x60a6c3');
    assert.deepEqual(at(0x60a6e1, 3), [0x0f, 0x4f, 0xc1], 'cmovg power clamp at 0x60a6e1');
    assert.deepEqual(at(0x60a6f1, 2), [0xf7, 0xf9], 'idiv peak at 0x60a6f1');
    // Wipe progress: startTime seed, duration test, finish gate.
    assert.deepEqual(at(0x630f54, 3), [0x8b, 0x41, 0x2c], 'mov eax,[ecx+0x2c] seed at 0x630f54');
    assert.deepEqual(at(0x630f6c, 4), [0x83, 0x79, 0x30, 0x00], 'cmp [ecx+0x30],0 at 0x630f6c');
    assert.deepEqual(at(0x630ff1, 3), [0x2b, 0x71, 0x30], 'sub esi,[ecx+0x30] finish gate');
  },
);
