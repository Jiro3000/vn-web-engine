import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MOTION_THRESHOLDS,
  evaluateMotionTrajectory,
  parseMotionOracleArgs,
} from '../tools/siglus-motion-oracle.mjs';

function makeCleanReport(overrides = {}) {
  return {
    gameId: 'synthetic-siglus',
    compositor: {
      mode: 'auto',
      resolvedMode: 'webgl2',
      presented: true,
      presentCount: 240,
      presentFailures: 0,
      failed: false,
      continuousFrames: 140,
      wipeCount: 6,
    },
    pageErrors: [],
    wipes: [
      {
        scene: 'sc001',
        line: 10,
        duration: 500,
        startTime: 0,
        effectiveDuration: 500,
        actualMs: 505,
        wipeDelta: 1,
        contDelta: 28,
        prePresented: true,
        preBarrier: null,
        postBarrier: null,
        hasDomSurfaceDelta: false,
        skipped: false,
        noWipeOption: false,
        afterPause: false,
        pauseOffset: 0,
      },
      {
        scene: 'sc001',
        line: 45,
        duration: 1000,
        startTime: 0,
        effectiveDuration: 1000,
        actualMs: 1002,
        wipeDelta: 1,
        contDelta: 56,
        prePresented: true,
        preBarrier: null,
        postBarrier: null,
        hasDomSurfaceDelta: false,
        skipped: false,
        noWipeOption: false,
        afterPause: true,
        pauseOffset: 2510,
      },
    ],
    animTracks: [
      {
        name: 'chr_a',
        channel: 'pos.x',
        duration: 600,
        fresh: true,
        afterPause: false,
        pauseOffset: 0,
        skipped: false,
        initialElapsed: 16,
        initialRem: 584,
        samples: [
          {t: 1000, elapsed: 16, rem: 584},
          {t: 1033, elapsed: 49, rem: 551},
          {t: 1066, elapsed: 82, rem: 518},
        ],
      },
      {
        name: 'chr_b',
        channel: 'int:64',
        duration: 1200,
        fresh: true,
        afterPause: true,
        pauseOffset: 2510,
        skipped: false,
        initialElapsed: 18,
        initialRem: 1182,
        samples: [
          {t: 5000, elapsed: 18, rem: 1182},
          {t: 5050, elapsed: 68, rem: 1132},
        ],
      },
    ],
    pauseTest: {
      pauseMs: 2500,
      pauseOffsetBefore: 0,
      pauseOffsetAfter: 2510,
      pauseDelta: 2510,
    },
    textSpeedTest: {
      slow: {
        speedMs: 55,
        nowait: false,
        scriptOverride: false,
        skipped: false,
        charCount: 16,
        revealMs: 830,
        partialSnapshots: 14,
      },
      fast: {
        speedMs: 12,
        nowait: false,
        scriptOverride: false,
        skipped: false,
        charCount: 18,
        revealMs: 210,
        partialSnapshots: 10,
      },
      instant: {
        speedMs: 0,
        nowait: true,
        scriptOverride: false,
        skipped: false,
        charCount: 15,
        revealMs: 3,
        partialSnapshots: 1,
      },
    },
    ...overrides,
  };
}

describe('siglus-motion-oracle', () => {
  it('passes a clean multi-wipe, post-pause, monotonic text-speed report', () => {
    const result = evaluateMotionTrajectory(makeCleanReport());
    assert.equal(result.ok, true);
    assert.deepEqual(result.violations, []);
    assert.equal(result.summary.authoredWipes, 2);
    assert.equal(result.summary.gpuWipes, 2);
    assert.equal(result.summary.postPauseAuthoredWipes, 1);
    assert.equal(result.summary.checkedAnims, 2);
    assert.equal(result.summary.textSpeedChecked, true);
  });

  it('catches snapped 0ms wipes via wipe-duration and wipe-frames', () => {
    const report = makeCleanReport({
      wipes: [
        {
          scene: 'sc001',
          line: 20,
          duration: 300,
          startTime: 0,
          effectiveDuration: 300,
          actualMs: 4,
          wipeDelta: 1,
          contDelta: 0,
          prePresented: true,
          hasDomSurfaceDelta: false,
          skipped: false,
          noWipeOption: false,
          afterPause: false,
        },
      ],
    });
    const result = evaluateMotionTrajectory(report);
    assert.equal(result.ok, false);
    const rules = new Set(result.violations.map((v) => v.rule));
    assert.ok(rules.has('wipe-duration'));
    assert.ok(rules.has('wipe-frames'));
  });

  it('catches unexpected DOM wipe fallback on pure-GL stages via wipe-gpu-path', () => {
    const report = makeCleanReport({
      wipes: [
        {
          scene: 'sc001',
          line: 25,
          duration: 500,
          startTime: 0,
          effectiveDuration: 500,
          actualMs: 502,
          wipeDelta: 0,
          contDelta: 0,
          prePresented: true,
          preBarrier: null,
          postBarrier: null,
          hasDomSurfaceDelta: false,
          skipped: false,
          noWipeOption: false,
          afterPause: false,
        },
      ],
    });
    const result = evaluateMotionTrajectory(report);
    assert.equal(result.ok, false);
    assert.ok(result.violations.some((v) => v.rule === 'wipe-gpu-path'));
  });

  it('allows skipped wipes and legitimate DOM-barrier wipes without false positives', () => {
    const report = makeCleanReport({
      wipes: [
        {
          scene: 'sc001',
          line: 12,
          duration: 500,
          actualMs: 2,
          wipeDelta: 0,
          contDelta: 0,
          skipped: true,
          noWipeOption: false,
        },
        {
          scene: 'sc001',
          line: 18,
          duration: 400,
          actualMs: 405,
          wipeDelta: 0,
          contDelta: 0,
          prePresented: true,
          hasDomSurfaceDelta: true,
          skipped: false,
          noWipeOption: false,
        },
      ],
    });
    const result = evaluateMotionTrajectory(report);
    assert.equal(result.ok, true);
  });

  it('catches post-pause clock mismatch snapping animations and wipes', () => {
    const report = makeCleanReport({
      wipes: [
        {
          scene: 'sc002',
          line: 77,
          duration: 1500,
          startTime: 0,
          effectiveDuration: 1500,
          actualMs: 6,
          wipeDelta: 1,
          contDelta: 0,
          prePresented: true,
          hasDomSurfaceDelta: false,
          skipped: false,
          noWipeOption: false,
          afterPause: true,
          pauseOffset: 3000,
        },
      ],
      animTracks: [
        {
          name: 'bg_pan',
          channel: 'int:64',
          duration: 1500,
          fresh: true,
          afterPause: true,
          pauseOffset: 3000,
          skipped: false,
          initialElapsed: 3000,
          initialRem: -1500,
          samples: [{t: 6000, elapsed: 3000, rem: -1500}],
        },
      ],
      pauseTest: {
        pauseMs: 2500,
        pauseOffsetBefore: 0,
        pauseOffsetAfter: 100,
        pauseDelta: 100,
      },
    });
    const result = evaluateMotionTrajectory(report);
    assert.equal(result.ok, false);
    const postPauseViolations = result.violations.filter((v) => v.rule === 'post-pause-no-snap');
    assert.equal(postPauseViolations.length, 3);
  });

  it('catches non-monotonic animation samples jumping backward', () => {
    const report = makeCleanReport({
      animTracks: [
        {
          name: 'chr_a',
          channel: 'pos.y',
          duration: 800,
          fresh: true,
          afterPause: false,
          skipped: false,
          initialElapsed: 20,
          samples: [
            {t: 100, elapsed: 20},
            {t: 150, elapsed: 120},
            {t: 200, elapsed: 40},
          ],
        },
      ],
    });
    const result = evaluateMotionTrajectory(report);
    assert.equal(result.ok, false);
    assert.ok(result.violations.some((v) => v.rule === 'anim-trajectory'));
  });

  it('catches immediate text reveal ignoring slow speed and slow instant mode', () => {
    const report = makeCleanReport({
      textSpeedTest: {
        slow: {
          speedMs: 55,
          nowait: false,
          scriptOverride: false,
          skipped: false,
          charCount: 16,
          revealMs: 4,
          partialSnapshots: 1,
        },
        fast: {
          speedMs: 12,
          nowait: false,
          scriptOverride: false,
          skipped: false,
          charCount: 16,
          revealMs: 4,
          partialSnapshots: 1,
        },
        instant: {
          speedMs: 0,
          nowait: true,
          scriptOverride: false,
          skipped: false,
          charCount: 16,
          revealMs: 320,
          partialSnapshots: 8,
        },
      },
    });
    const result = evaluateMotionTrajectory(report);
    assert.equal(result.ok, false);
    const textViolations = result.violations.filter((v) => v.rule === 'text-speed-monotonic');
    assert.equal(textViolations.length, 4);
  });

  it('catches WebGL2 fallback, present failures, and runtime page errors', () => {
    const report = makeCleanReport({
      compositor: {
        resolvedMode: 'dom',
        fallbackReason: 'context-lost',
        presentFailures: 2,
        failed: true,
      },
      pageErrors: ['TypeError: cannot read properties of undefined'],
    });
    const result = evaluateMotionTrajectory(report);
    assert.equal(result.ok, false);
    const glViolations = result.violations.filter((v) => v.rule === 'webgl2-active');
    assert.equal(glViolations.length, 3);
  });

  it('parses CLI arguments and validates bounds', () => {
    const parsed = parseMotionOracleArgs([
      '--game',
      'anemoi,tsukikana',
      '--pages',
      '40',
      '--pause-ms',
      '3000',
      '--json',
    ]);
    assert.deepEqual(parsed.games, ['anemoi', 'tsukikana']);
    assert.equal(parsed.pages, 40);
    assert.equal(parsed.pauseMs, 3000);
    assert.equal(parsed.json, true);
    assert.equal(DEFAULT_MOTION_THRESHOLDS.minAuthoredWipeDurationMs, 150);
    assert.throws(() => parseMotionOracleArgs(['--pages', '2']));
    assert.throws(() => parseMotionOracleArgs(['--unknown']));
  });
});

describe('Siglus motion measurement completeness', () => {
  it('distinguishes an active stall from a pause, delay or too short an observation', () => {
    const check = (samples, extra = {}) =>
      evaluateMotionTrajectory(
        makeCleanReport({
          animTracks: [{duration: 500, fresh: true, samples, ...extra}],
        }),
      );
    const still = [0, 100, 200, 300, 400, 500].map((t) => ({t, elapsed: 0}));
    const frozen = check(still);
    assert.equal(frozen.ok, false);
    assert.equal(frozen.summary.checkedAnims, 1);
    assert.ok(frozen.violations.some((v) => v.rule === 'anim-trajectory'));
    assert.equal(check(still.map((s) => ({...s, paused: true}))).ok, true);
    assert.equal(check(still.map((s) => ({...s, elapsed: -10}))).ok, true);
    assert.equal(check(still.slice(0, 1)).summary.insufficientAnims, 1);
    assert.equal(check(still.slice(0, 1), {longestStallMs: 200}).ok, false);
    assert.equal(check(still.map((s) => ({...s, elapsed: s.t}))).ok, true);
  });

  it('requires valid measurements for all requested speed profiles', () => {
    for (const name of ['slow', 'fast', 'instant']) {
      for (const invalid of [null, {skipped: true}, {ruby: true}, {charCount: 20, revealMs: NaN}]) {
        const report = makeCleanReport();
        report.textSpeedTest[name] = invalid;
        const result = evaluateMotionTrajectory(report);
        assert.equal(result.ok, false);
        assert.equal(result.summary.textSpeedChecked, false);
        assert.ok(
          result.violations.some(
            (v) => v.rule === 'text-speed-monotonic' && v.message.includes(name),
          ),
        );
      }
    }
    const report = makeCleanReport();
    const fast = report.textSpeedTest.fast;
    report.textSpeedTest = {fast, requireMeasurements: true};
    assert.equal(evaluateMotionTrajectory(report).ok, false);
    report.textSpeedTest.requireMeasurements = false;
    assert.equal(evaluateMotionTrajectory(report).ok, true);
    assert.equal(evaluateMotionTrajectory(report).summary.textSpeedChecked, false);
  });
});
