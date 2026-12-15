import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import {PeImage} from '../dist/formats/pe/image.js';
import {SiglusDisplay} from '../dist/engines/siglus/display.js';
import {
  siglusDisposeWebGlCompositor,
  siglusFinishWebGlWipe,
  siglusInitWebGlCompositor,
  siglusPresentWebGlScene,
  siglusResolveWebGlLiveQuakes,
  siglusSetWebGlScenePaused,
  siglusStartWebGlWipe,
  siglusWebGlAdjustedNow,
  siglusWebGlCompositorStats,
  siglusWebGlWipeActive,
  siglusWebGlWipeSourceForStageSpec,
} from '../dist/engines/siglus/display-webgl.js';
import {
  siglusFinishWipe,
  siglusSaveGans,
  siglusSaveMovieEffects,
  siglusSaveRectangleEffects,
} from '../dist/engines/siglus/display-stage.js';
import {
  siglusClearQuakes,
  siglusEndShake,
  siglusQuakeAdjustedNow,
  siglusRestoreQuakes,
  siglusSaveQuakes,
  siglusStartQuake,
  siglusStartShakeSteps,
  siglusStartZoomQuake,
  siglusAnimateQuake,
} from '../dist/engines/siglus/display-quake.js';
import {serializeDrawObject} from '../dist/engines/siglus/object-events.js';
import {siglusDeserializeDrawObject} from '../dist/engines/siglus/save-slots.js';
import {siglusCaptureSave, siglusRestoreSave} from '../dist/engines/siglus/save-restore.js';
import {
  siglusMaskWipeSource,
  siglusWipeSourceForNativeType,
} from '../dist/engines/siglus/webgl/wipes.js';

/**
 * Phase 8 Option C slice 06: mid-transition save/reload/cancel/pause
 * equivalence across the DOM and WebGL2 presenter paths. The nasty
 * boundaries are the ones a real VN hits constantly: the player saves
 * (or a system menu interrupts) while a wipe, a quake, a looping
 * intEvent, a GAN, a weather emitter, a mask event or a staged stage
 * effect is still in flight; a load then replaces the running frames;
 * a scene pause freezes WAAPI animations while the GPU frame clock
 * would otherwise keep evaluating from wall-clock anchors.
 *
 * Native ground truth (anemoi SiglusEngine.exe 1.1.141.3, sha256
 * pinned below; `/usr/bin/objdump -d --x86-asm-syntax=intel`):
 * - Wipe progress leaf 0x630f54 seeds the elapsed clock from the
 *   authored start_time ([ecx+0x2c] -> [ecx+0x28], state 2), the
 *   duration test at 0x630f6c (`cmp [ecx+0x30],0`) falls through to
 *   an instant finish for zero durations, speed dispatch at 0x630f8d,
 *   and the finish gate at 0x630ff1 (`sub esi,[ecx+0x30]` / `js`
 *   skip) calls the finish leaf 0x6b37b0 once elapsed >= duration —
 *   a settled wipe is a pure function of the tick clock, so pausing
 *   the tick freezes progress and `finishWipe` settles at progress 1
 *   regardless of play state.
 * - Quakes are rebuilt on load: the restore dispatch (0x640590,
 *   `.quake` segment at 0x64105e) resets the quake containers and
 *   the load path re-inits the blocks (init leaf 0x60a1e0 writes
 *   type -1 at +0xa0 and outputs 0/0/1000 at +0xd8/+0xdc/+0xe0)
 *   before the saved state is copied back. The quake waveform
 *   itself is the calc leaf 0x60a3a0 (finite totals expire at the
 *   imul gate 0x60a3f1; the ending fade leaf is 0x60a2a0), ticked
 *   from the engine tick 0x62fc50 — which early-returns under
 *   time-stop at 0x62fdc2, before the wipe progress (0x630f33) and
 *   the quake calc (0x631192), so both clocks freeze while paused
 *   while explicit finish paths stay reachable.
 * - Weather particles are a pure function of the emitter elapsed
 *   (sampler 0x605e10 gates on mode [edx+0x1ac] == 4 and advances
 *   phase by elapsed), so rebasing `started = now - elapsed` on load
 *   reproduces the exact mid-emission field.
 * - Ranged/screen stage effects compose through the gate at
 *   0x61fe60..0x61fea0 into leaf 0x637ef0 (call at 0x61fead); staged
 *   (pending) effect checkpoints belong to the saved page exactly
 *   like applied ones.
 *
 * DOM/GPU equivalence under test: for every channel the settled
 * end-state after (a) natural completion, (b) `finishWipe`, (c) abort,
 * (d) dispose, (e) context loss, (f) scene pause/resume and
 * (g) save -> JSON -> reload must be identical on both presenter
 * paths, with no leaked FBO/texture handles and no double-applied
 * quake/effect offsets. All timestamps come from injected frozen
 * clocks — no assertion depends on real wall-clock time.
 */
const corpus = JSON.parse(
  fs.readFileSync(new URL('../tools/siglus-inventory/corpus.json', import.meta.url)),
);
const binary = corpus.binaries.find((b) => b.id === 'anemoi');
const exe = process.env.SIGLUS_ANEMOI_EXE ?? binary.exePath;
const optional = !process.env.SIGLUS_ANEMOI_EXE && !fs.existsSync(exe);

test('PE pin: wipe seed/finish gate and quake init/channel-copy leaves', {skip: optional}, () => {
  const bytes = fs.readFileSync(exe);
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '778e27f4e629ce8b35498d4788aaa825b0635c344d4ed49af13e851509406d28',
  );
  const image = PeImage.parse(bytes);
  const at = (va, length) => {
    const start = image.fileOffset(va - Number(image.imageBase), length);
    return [...bytes.subarray(start, start + length)]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join(' ');
  };
  // 0x630f54: mov eax,[ecx+0x2c] / mov [ecx+0x28],eax / mov [ecx+0x64],2
  assert.equal(at(0x630f54, 12), '8b 41 2c 89 41 28 c7 41 64 02 00 00');
  // 0x630ff1: sub esi,[ecx+0x30] (finish gate input)
  assert.equal(at(0x630ff1, 3), '2b 71 30');
  // 0x60a1e0: mov dword ptr [ecx+0xa0],-1 (quake block init)
  assert.equal(at(0x60a1e0, 10), 'c7 81 a0 00 00 00 ff ff ff ff');
  // 0x60a1b1: mov ecx,0xa0 (channel-block load copy count, rep movsd)
  assert.equal(at(0x60a1b1, 5), 'b9 a0 00 00 00');
  // 0x60a112: mov ecx,0xa0 (channel-block save copy count)
  assert.equal(at(0x60a112, 5), 'b9 a0 00 00 00');
});

async function flushMicrotasks(rounds = 60) {
  for (let i = 0; i < rounds; i++) await Promise.resolve();
}

// --- Fake WAAPI animation / target -------------------------------------------

function fakeAnim(overrides = {}) {
  return {
    playState: 'running',
    currentTime: 0,
    cancelled: false,
    finishedFlag: false,
    onfinish: null,
    cancel() {
      this.playState = 'idle';
      this.cancelled = true;
    },
    pause() {
      if (this.playState === 'running') this.playState = 'paused';
    },
    play() {
      if (this.playState === 'paused') this.playState = 'running';
    },
    finish() {
      this.playState = 'finished';
      this.finishedFlag = true;
    },
    ...overrides,
  };
}

function fakeTarget() {
  const target = {
    style: {},
    animations: [],
    animate() {
      const animation = fakeAnim();
      target.animations.push(animation);
      return animation;
    },
    getAnimations() {
      return target.animations;
    },
  };
  return target;
}

// --- Scene-pause frozen presenter clock ----------------------------------------

test('pause-frozen clock: pin while paused, span excluded after resume, idempotent', () => {
  let raw = 1000;
  const state = {webglNow: () => raw};
  assert.equal(siglusWebGlAdjustedNow(state), 1000, 'unpaused reading is the raw clock');
  siglusSetWebGlScenePaused(state, true);
  raw = 6000;
  assert.equal(siglusWebGlAdjustedNow(state), 1000, 'reading pinned at the pause instant');
  siglusSetWebGlScenePaused(state, true);
  raw = 7000;
  assert.equal(siglusWebGlAdjustedNow(state), 1000, 'repeated pause keeps the original instant');
  siglusSetWebGlScenePaused(state, false);
  assert.equal(siglusWebGlAdjustedNow(state), 1000, 'resume instant reads the pause instant');
  raw = 8000;
  assert.equal(siglusWebGlAdjustedNow(state), 2000, 'paused span (6000 ms) excluded forever');
  siglusSetWebGlScenePaused(state, false);
  raw = 9000;
  assert.equal(siglusWebGlAdjustedNow(state), 3000, 'repeated resume is a no-op');
  // Second pause/resume cycle accumulates.
  siglusSetWebGlScenePaused(state, true);
  raw = 20000;
  siglusSetWebGlScenePaused(state, false);
  raw = 21000;
  assert.equal(siglusWebGlAdjustedNow(state), 4000, 'second span excluded too');
  // An explicit raw reading gets the same adjustment.
  assert.equal(siglusWebGlAdjustedNow({}, 1234), 1234, 'stateless reading passes through');
});

test('pause-frozen clock: never throws for a broken clock source', () => {
  const state = {
    webglNow() {
      throw new Error('clock broke');
    },
  };
  assert.doesNotThrow(() => siglusSetWebGlScenePaused(state, true));
  assert.doesNotThrow(() => siglusSetWebGlScenePaused(state, false));
  assert.doesNotThrow(() => siglusSetWebGlScenePaused(null, true));
});

test('quake clock shares the pause freeze (spec anchors pin with WAAPI)', () => {
  let raw = 5000;
  const state = {webglNow: () => raw, webglPausedAt: 6000, webglPauseOffset: 500};
  assert.equal(siglusQuakeAdjustedNow(state), 5500, 'pinned at pause instant minus prior spans');
  state.webglPausedAt = undefined;
  raw = 9000;
  assert.equal(siglusQuakeAdjustedNow(state), 8500, 'span excluded after resume');
});

// --- Live GPU wipe: pause / finish / abort / dispose / loss ---------------------

test('GPU crossfade wipe freezes under scene pause and settles on finishWipe', async (t) => {
  const h = makeBareHarness(t, 100000);
  const outgoing = makeSprite('outgoing', makeGraphic());
  const incoming = makeSprite('incoming', makeGraphic());
  const sprite = h.markSprite('incoming');
  h.present([outgoing]);

  let resolved = false;
  const promise = siglusStartWebGlWipe(h.state, {
    objects: [incoming],
    duration: 400,
    source: {kind: 'crossfade'},
  });
  assert.ok(promise, 'crossfade wipe starts on GPU');
  void promise.then(() => {
    resolved = true;
  });
  assert.equal(siglusWebGlWipeActive(h.state), true);
  assert.equal(h.state.webglWipe.progress01, 0);

  h.setClock(100100);
  h.tick();
  assert.equal(h.state.webglWipe.progress01, 0.25, 'progress advances with the clock');

  // Scene pause mid-wipe: the DOM WAAPI wipe would freeze; the GPU
  // wipe must freeze identically (progress leaf 0x630f6c..0x630ff4
  // is a function of the tick clock only).
  siglusSetWebGlScenePaused(h.state, true);
  h.setClock(110100);
  h.tick();
  assert.equal(h.state.webglWipe.progress01, 0.25, 'wipe progress frozen while paused');
  assert.equal(siglusWebGlWipeActive(h.state), true, 'session survives the pause');
  assert.equal(resolved, false, 'promise not resolved by the pause');

  siglusSetWebGlScenePaused(h.state, false);
  h.setClock(110200);
  h.tick();
  assert.equal(h.state.webglWipe.progress01, 0.5, 'only unpaused time advances the wipe');

  // finishWipe lands mid-pause and settles instantly on the incoming page.
  siglusSetWebGlScenePaused(h.state, true);
  h.setClock(999999);
  assert.equal(siglusFinishWipe(h.state), true, 'stage finishWipe settles the GPU session');
  assert.equal(siglusWebGlWipeActive(h.state), false);
  await flushMicrotasks();
  assert.equal(resolved, true, 'session promise resolved exactly once on finish');
  assert.equal(
    h.state.webglPresenter.wipePresenter.stats.pairsInUse,
    0,
    'FBO pair released on settle',
  );
  assert.equal(sprite.style.display, 'none', 'incoming sprite drawn by the settled GL present');
});

test('GPU fan and custom-mask wipes settle identically under finishWipe', async (t) => {
  const sources = [
    siglusWebGlWipeSourceForStageSpec({softness: 0.25, quadrant: 1, reverse: false}),
    siglusMaskWipeSource({
      softness: 0,
      width: 2,
      height: 2,
      values: new Uint8Array([0, 85, 170, 255]),
    }),
    siglusWipeSourceForNativeType(20, []),
  ];
  for (const [index, source] of sources.entries()) {
    const h = makeBareHarness(t, 200000 + index * 100000);
    const outgoing = makeSprite('outgoing', makeGraphic());
    const incoming = makeSprite('incoming', makeGraphic());
    h.present([outgoing]);
    let resolved = false;
    const promise = siglusStartWebGlWipe(h.state, {objects: [incoming], duration: 600, source});
    assert.ok(promise, `wipe source ${index} starts on GPU`);
    void promise.then(() => {
      resolved = true;
    });
    assert.equal(siglusWebGlWipeActive(h.state), true);
    h.setClock(h.now() + 150);
    h.tick();
    assert.ok(h.state.webglWipe.progress01 > 0, 'wipe is mid-flight');
    // Pause, then finish: the settled page must be the incoming one.
    siglusSetWebGlScenePaused(h.state, true);
    h.setClock(h.now() + 50000);
    assert.equal(siglusFinishWebGlWipe(h.state), true, `source ${index} finishes mid-pause`);
    await flushMicrotasks();
    assert.equal(resolved, true);
    assert.equal(siglusWebGlWipeActive(h.state), false);
    assert.equal(h.state.webglPresenter.wipePresenter.stats.pairsInUse, 0, 'no FBO pair leaked');
    const names = h.quadNames(h.scenes.at(-1));
    assert.ok(names.includes('incoming'), 'settled frame draws the incoming page');
    siglusDisposeWebGlCompositor(h.state);
    assertZeroGlLeak(h.gl);
  }
});

test('GPU wipe abort and dispose both settle the session and release the pair', async (t) => {
  // Abort signal mid-wipe.
  const h1 = makeBareHarness(t, 400000);
  h1.present([makeSprite('outgoing', makeGraphic())]);
  const controller = new AbortController();
  let resolved1 = false;
  const p1 = siglusStartWebGlWipe(h1.state, {
    objects: [makeSprite('incoming', makeGraphic())],
    duration: 800,
    source: {kind: 'crossfade'},
    signal: controller.signal,
  });
  assert.ok(p1);
  void p1.then(() => {
    resolved1 = true;
  });
  h1.setClock(400200);
  h1.tick();
  controller.abort();
  await flushMicrotasks();
  assert.equal(resolved1, true, 'abort resolves the session promise');
  assert.equal(siglusWebGlWipeActive(h1.state), false, 'abort settles onto the incoming page');
  assert.equal(h1.state.webglPresenter.wipePresenter.stats.pairsInUse, 0, 'pair released on abort');
  siglusDisposeWebGlCompositor(h1.state);
  assertZeroGlLeak(h1.gl);

  // Dispose mid-wipe.
  const h2 = makeBareHarness(t, 500000);
  h2.present([makeSprite('outgoing', makeGraphic())]);
  let resolved2 = false;
  const p2 = siglusStartWebGlWipe(h2.state, {
    objects: [makeSprite('incoming', makeGraphic())],
    duration: 800,
    source: {kind: 'crossfade'},
  });
  assert.ok(p2);
  void p2.then(() => {
    resolved2 = true;
  });
  assert.equal(siglusWebGlWipeActive(h2.state), true);
  siglusDisposeWebGlCompositor(h2.state);
  await flushMicrotasks();
  assert.equal(resolved2, true, 'dispose resolves the session promise instead of leaking it');
  assert.equal(siglusWebGlWipeActive(h2.state), false);
  assertZeroGlLeak(h2.gl);
});

test('GPU wipe context loss settles without a final GL present', async (t) => {
  const h = makeBareHarness(t, 600000);
  h.present([makeSprite('outgoing', makeGraphic())]);
  let resolved = false;
  const promise = siglusStartWebGlWipe(h.state, {
    objects: [makeSprite('incoming', makeGraphic())],
    duration: 800,
    source: {kind: 'crossfade'},
  });
  assert.ok(promise);
  void promise.then(() => {
    resolved = true;
  });
  assert.equal(siglusWebGlWipeActive(h.state), true);
  h.canvas.dispatch('webglcontextlost');
  await flushMicrotasks();
  assert.equal(resolved, true, 'context loss resolves the session promise');
  assert.equal(siglusWebGlWipeActive(h.state), false, 'session dropped on context loss');
  assert.equal(h.state.webglFailed, true, 'presenter falls back to DOM after loss');
});

// --- DOM wipe: finishWipe under scene pause --------------------------------------

test('DOM finishWipe settles paused wipe animations (skip/load mid-pause)', () => {
  const pausedPrimary = fakeAnim({playState: 'paused'});
  const state1 = {wipe: pausedPrimary, wipeAnimations: []};
  assert.equal(siglusFinishWipe(state1), true, 'paused primary wipe finishes');
  assert.equal(pausedPrimary.finishedFlag, true);

  const pausedList = fakeAnim({playState: 'paused'});
  const runningList = fakeAnim({playState: 'running'});
  const state2 = {wipeAnimations: [pausedList, runningList]};
  assert.equal(siglusFinishWipe(state2), true, 'paused list animations finish');
  assert.equal(pausedList.finishedFlag, true);
  assert.equal(runningList.finishedFlag, true);

  const idle = fakeAnim({playState: 'idle'});
  assert.equal(
    siglusFinishWipe({wipe: idle, wipeAnimations: []}),
    false,
    'idle wipe: nothing to do',
  );
  assert.equal(idle.finishedFlag, false);
});

// --- Quake save / restore / clear ------------------------------------------------

function makeQuakeState(nowFn) {
  return {
    quakes: new Map(),
    sceneLayers: fakeTarget(),
    stageContent: fakeTarget(),
    layers: fakeTarget(),
    width: 800,
    height: 600,
    webglNow: nowFn,
  };
}

function resolvedQuake(state, now) {
  return siglusResolveWebGlLiveQuakes(state, now);
}

test('mid-quake save resumes the identical waveform phase after reload (XY finite)', () => {
  let now = 100000;
  const src = makeQuakeState(() => now);
  const total = siglusStartQuake(src, 3, 100, 2, 1, 40, [1, 0]);
  assert.equal(total, 300, 'finite total from the imul gate 0x60a3f1');
  now = 100130;
  const saved = siglusSaveQuakes(src, now);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].elapsed, 130);
  assert.equal(saved[0].slot, 3);
  assert.equal(saved[0].container, 'screen');
  assert.deepEqual(saved[0].spec.direction, [1, 0]);

  // JSON round trip (slot storage), restore at a far later instant.
  const blob = JSON.parse(JSON.stringify(saved));
  let now2 = 900000;
  const dst = makeQuakeState(() => now2);
  siglusRestoreQuakes(dst, blob, now2);
  const entry = dst.quakes.get('screen:3');
  assert.ok(entry, 'quake rebuilt on the restored page');
  assert.equal(entry.frameSpec.started, 900000 - 130, 'spec anchor rebased to now - elapsed');
  assert.equal(entry.animation.currentTime, 130, 'WAAPI animation seeked to the same elapsed');

  // GPU-resolved displacement must match the uninterrupted waveform.
  for (const dt of [0, 37, 100, 169]) {
    const expected = resolvedQuake(src, 100130 + dt).quake;
    const actual = resolvedQuake(dst, 900000 + dt).quake;
    assert.equal(actual.dx, expected.dx, `dx matches at +${dt} ms after reload`);
    assert.equal(actual.dy, expected.dy, `dy matches at +${dt} ms after reload`);
  }
});

test('mid-quake save: zoom, steps, infinite and object-container quakes round-trip', () => {
  let now = 200000;
  const src = makeQuakeState(() => now);
  siglusStartZoomQuake(src, 1, 120, 3, 1, 80, 24, -40, true);
  siglusStartShakeSteps(src, 2, [
    [5, -3, 50],
    [-5, 3, 50],
    [0, 0, 40],
  ]);
  siglusStartQuake(src, 7, 90, 0, 0, 30, [0, 1], false, false, 'object');
  now = 200050;
  const saved = siglusSaveQuakes(src, now);
  assert.equal(saved.length, 3, 'all three live quakes captured');
  const blob = JSON.parse(JSON.stringify(saved));

  let now2 = 400000;
  const dst = makeQuakeState(() => now2);
  siglusRestoreQuakes(dst, blob, now2);
  assert.ok(dst.quakes.has('screen:1') && dst.quakes.get('screen:1').frameSpec.type === 2);
  assert.ok(dst.quakes.has('screen:2'), 'steps quake rebuilt');
  assert.ok(dst.quakes.has('object:7'), 'object-container quake rebuilt');
  assert.equal(dst.quakes.get('screen:1').frameSpec.centerX, 24);
  for (const dt of [0, 25, 90]) {
    const expected = resolvedQuake(src, 200050 + dt).quake;
    const actual = resolvedQuake(dst, 400000 + dt).quake;
    assert.deepEqual(
      [actual.dx, actual.dy, actual.zoomPermille],
      [expected.dx, expected.dy, expected.zoomPermille],
      `stacked quakes match at +${dt} ms`,
    );
  }
});

test('mid-quake save: ending fade and paused quakes preserve their clocks', () => {
  let now = 300000;
  const src = makeQuakeState(() => now);
  siglusStartQuake(src, 4, 100, 0, 0, 40, [1, 0]);
  const entry = src.quakes.get('screen:4');
  entry.animation.currentTime = 50;
  siglusEndShake(src, 4, 200);
  const endingEntry = src.quakes.get('screen:4');
  assert.equal(endingEntry.ending, true);
  now = 300080;
  const saved = siglusSaveQuakes(src, now);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].ending, true);
  assert.equal(saved[0].endBaseElapsed, 50);
  assert.equal(saved[0].endElapsed, 80);
  assert.equal(saved[0].endDuration, 200);

  let now2 = 800000;
  const dst = makeQuakeState(() => now2);
  siglusRestoreQuakes(dst, JSON.parse(JSON.stringify(saved)), now2);
  const restored = dst.quakes.get('screen:4');
  assert.equal(restored.ending, true, 'ending fade rebuilt as ending');
  assert.equal(restored.frameSpec.endStarted, 800000 - 80, 'end clock rebased');
  assert.equal(restored.frameSpec.endBaseElapsed, 50);
  for (const dt of [0, 40, 119]) {
    const expected = resolvedQuake(src, 300080 + dt).quake;
    const actual = resolvedQuake(dst, 800000 + dt).quake;
    assert.equal(actual.dx, expected.dx, `ending fade matches at +${dt} ms`);
  }

  // Paused quake (scene pause holds playState at 'paused').
  let now3 = 500000;
  const srcP = makeQuakeState(() => now3);
  siglusStartQuake(srcP, 5, 100, 2, 1, 40, [1, 0]);
  srcP.quakes.get('screen:5').animation.playState = 'paused';
  now3 = 500040;
  const savedP = siglusSaveQuakes(srcP, now3);
  assert.equal(savedP[0].paused, true, 'paused flag captured');
  assert.equal(savedP[0].elapsed, 40, 'elapsed excludes the paused span (adjusted clock)');
  const dstP = makeQuakeState(() => now3);
  siglusRestoreQuakes(dstP, JSON.parse(JSON.stringify(savedP)), 700000);
  assert.equal(
    dstP.quakes.get('screen:5').animation.playState,
    'paused',
    'restored quake stays paused',
  );
  assert.equal(dstP.quakes.get('screen:5').frameSpec.started, 700000 - 40);
});

test('quake save skips settled/expired/custom entries; clear cancels overlays', () => {
  let now = 10000;
  const src = makeQuakeState(() => now);
  siglusStartQuake(src, 1, 100, 1, 1, 40, [1, 0]); // total 200
  siglusAnimateQuake(src, 9, 500, () => [3, 4]); // custom displacement: no spec
  src.quakes.get('screen:1').animation.playState = 'finished';

  now = 10200;
  assert.equal(siglusSaveQuakes(src, now), undefined, 'finished + custom entries settle');

  // A finished *infinite* quake is settled by playState alone (no
  // finite total could expire it).
  const srcF = makeQuakeState(() => now);
  siglusStartQuake(srcF, 8, 100, 0, 0, 40, [1, 0]);
  srcF.quakes.get('screen:8').animation.playState = 'finished';
  assert.equal(siglusSaveQuakes(srcF, now), undefined, 'finished infinite quake is not serialized');
  srcF.quakes.get('screen:8').animation.playState = 'idle';
  assert.equal(siglusSaveQuakes(srcF, now), undefined, 'idle infinite quake is not serialized');

  const src2 = makeQuakeState(() => now);
  siglusStartQuake(src2, 1, 100, 1, 1, 40, [1, 0]);
  now = 10400; // elapsed 400 >= total 200
  assert.equal(siglusSaveQuakes(src2, now), undefined, 'expired finite quake settles');

  // Hand-crafted expired checkpoint is dropped on restore.
  const dst = makeQuakeState(() => now);
  siglusRestoreQuakes(
    dst,
    [
      {
        slot: 1,
        container: 'screen',
        elapsed: 9999,
        spec: {type: 0, period: 100, cycles: 1, decayCycles: 1, power: 40, direction: [1, 0]},
      },
    ],
    500000,
  );
  assert.equal(dst.quakes.size, 0, 'checkpoint past its total settles to identity');

  // Clear cancels primary + overlay animations and the legacy shake.
  const src3 = makeQuakeState(() => now);
  siglusStartQuake(src3, 2, 100, 0, 0, 40, [1, 0], false, true);
  const entry3 = src3.quakes.get('screen:2');
  const overlay = fakeAnim();
  entry3.overlayAnimations = [overlay];
  const shakeAnim = fakeAnim();
  src3.shakeAnimation = shakeAnim;
  siglusClearQuakes(src3);
  assert.equal(entry3.animation.cancelled, true, 'primary animation cancelled');
  assert.equal(overlay.cancelled, true, 'overlay animation cancelled');
  assert.equal(shakeAnim.cancelled, true, 'legacy shake animation cancelled');
  assert.equal(src3.quakes.size, 0, 'quake map emptied');
  assert.equal(src3.shakeAnimation, undefined);

  // Restoring an empty checkpoint clears whatever the load replaced.
  const src4 = makeQuakeState(() => now);
  siglusStartQuake(src4, 6, 100, 0, 0, 40, [1, 0]);
  siglusRestoreQuakes(src4, undefined, 600000);
  assert.equal(src4.quakes.size, 0, 'no saved quakes -> identity after load');
});

// --- Weather emitter clock ---------------------------------------------------------

test('weather emitter clock survives save/reload at the same phase', async (t) => {
  const T0 = 10000;
  let perfNow = T0;
  t.mock.method(performance, 'now', () => perfNow);
  const obj = {
    type: 1,
    name: 'bg.bmp',
    frames: [],
    x: 0,
    y: 0,
    visible: true,
    layer: 0,
    order: 0,
    pattern: 0,
    transparency: 255,
    weather: {mode: 1, params: {1: 12, 2: 34}, started: T0 - 30},
  };
  const saved = JSON.parse(JSON.stringify(serializeDrawObject(obj, T0)));
  assert.equal(saved.weather.elapsed, 30, 'serialize captures emitter elapsed');

  const stubState = {
    game: {config: new Map(), files: new Map()},
    display: {
      rectangle: () => ({}),
      numberGraphic: async (name, spec) => ({name, spec}),
      objectGraphic: async (name, pattern) => ({name, pattern}),
      capturedGraphic: async (bytes, bmp) => ({bytes, bmp}),
    },
    controller: new AbortController(),
    objectMovies: new Set(),
  };
  perfNow = 555000;
  const restored = await siglusDeserializeDrawObject(stubState, saved, true);
  assert.equal(restored.weather.started, 555000 - 30, 'emitter clock rebased on load');
  assert.equal(
    555000 + 70 - restored.weather.started,
    T0 + 70 - obj.weather.started,
    'elapsed matches the uninterrupted emitter at T0+70',
  );

  // Legacy blob without elapsed restarts the emitter at the load instant.
  const legacy = JSON.parse(JSON.stringify(saved));
  delete legacy.weather.elapsed;
  const restoredLegacy = await siglusDeserializeDrawObject(stubState, legacy, true);
  assert.equal(restoredLegacy.weather.started, 555000, 'legacy weather restarts cleanly');
});

// --- Pending stage-effect checkpoints ----------------------------------------------

test('stage-effect save captures pending (mid-wipe staged) effects', () => {
  const ganAnim = (currentTime, duration) => ({
    currentTime,
    effect: {getTiming: () => ({duration})},
  });
  const ganCheckpoint = (slot) => ({
    slot,
    name: 'fx.gan',
    sequence: 0,
    loop: true,
    x: 0,
    y: 0,
    elapsed: 0,
  });
  const state = {
    activeEffects: new Map(),
    pendingEffects: new Map(),
  };
  // Active GAN on 200; pending GAN staged for the incoming page on 201.
  state.activeEffects.set(200, {
    checkpoint: ganCheckpoint(200),
    layer: {},
    animations: [ganAnim(40, 1000)],
  });
  state.pendingEffects.set(201, {
    checkpoint: ganCheckpoint(201),
    layer: {},
    animations: [ganAnim(120, 1000)],
  });
  // Pending movie effect on 202.
  state.pendingEffects.set(202, {
    checkpoint: {
      slot: 202,
      name: 'clip.omv',
      layer: 0,
      scale: [1000, 1000],
      loop: false,
      elapsed: 0,
    },
    layer: {},
    movie: {elapsed: 77},
  });
  // Rectangle on 203 retiring via pending null; pending geometry 204
  // staged over an active geometry with the same slot.
  const rect = (slot, rgba) => ({slot, layer: 0, rectangles: [[0, 0, 10, 10]], rgba});
  state.activeEffects.set(203, {geometry: rect(203, [255, 0, 0, 255])});
  state.pendingEffects.set(203, null);
  state.activeEffects.set(204, {geometry: rect(204, [1, 2, 3, 4])});
  state.pendingEffects.set(204, {geometry: rect(204, [9, 8, 7, 6])});

  const gans = siglusSaveGans(state);
  assert.deepEqual(
    gans.map((g) => [g.slot, g.elapsed]),
    [
      [200, 40],
      [201, 120],
    ],
    'pending GAN checkpoint captured with its animation elapsed',
  );
  const movies = siglusSaveMovieEffects(state);
  assert.deepEqual(
    movies.map((m) => [m.slot, m.elapsed]),
    [[202, 77]],
    'pending movie checkpoint captured',
  );
  const rects = siglusSaveRectangleEffects(state);
  const bySlot = new Map(rects.map((r) => [r.slot, r]));
  assert.equal(bySlot.get(203).retire, true, 'pending null still retires the active rectangle');
  assert.deepEqual(bySlot.get(204).rgba, [9, 8, 7, 6], 'pending geometry wins its slot');
  assert.equal(bySlot.get(204).retire, undefined, 'staged replacement does not retire itself');
});

// --- Save/restore wiring: presenter-clock domain + quake lifecycle -------------------

function makeWiringDisplay(calls, {presenterNowValue, quakes}) {
  return {
    presenterNow: () => presenterNowValue,
    saveQuakes: () => quakes,
    saveGans: () => undefined,
    saveMovieEffects: () => undefined,
    saveRectangleEffects: () => undefined,
    saveMessage: () => ({index: 0, text: []}),
    saveObjectMasks: () => [],
    sceneCovered: false,
    clearPreloadedMovie() {},
    clearEdits() {},
    clearMessageFilterFiles() {},
    clearMessageFrameFiles() {},
    setScenePaused(paused) {
      calls.push(['setScenePaused', paused]);
    },
    setMessageDisplayed() {},
    stage: {style: {}},
    finishWipe() {
      calls.push(['finishWipe']);
      return true;
    },
    endEffect() {
      calls.push(['endEffect']);
    },
    clearQuakes() {
      calls.push(['clearQuakes']);
    },
    restoreQuakes(saved) {
      calls.push(['restoreQuakes', saved]);
    },
    syncObjectButtonGroups() {},
    setBackground: async () => {},
    show: async () => {},
    loadStageEffects: async () => {
      calls.push(['loadStageEffects']);
    },
    loadMessage: async () => {},
    closeMessage() {},
    restoreMessageTextColors() {},
    repPosition() {},
    setMessageSlide() {},
    setObjectMaskEvent() {},
    restoreObjectMasks: async () => {},
    rectangle: () => ({}),
    numberGraphic: async (name, spec) => ({name, spec}),
    objectGraphic: async (name, pattern) => ({name, pattern}),
    capturedGraphic: async (bytes, bmp) => ({bytes, bmp}),
  };
}

function makeWiringState({display, presenterNowValue}) {
  const liveObj = {
    type: 1,
    name: 'hero',
    frames: [],
    x: 0,
    y: 0,
    visible: true,
    layer: 0,
    order: 0,
    pattern: 0,
    transparency: 255,
    intEvents: new Map([
      [
        'x',
        {
          mode: 1,
          from: 0,
          target: 10,
          duration: 100,
          delay: 0,
          easing: 0,
          started: presenterNowValue - 30,
          endAt: Infinity,
        },
      ],
    ]),
  };
  return {
    game: {config: new Map(), files: new Map(), pack: {propertyNames: []}},
    root: {dataset: {background: 'bg.bmp'}},
    controller: new AbortController(),
    signal: new AbortController().signal,
    display,
    audio: {
      bgmCheckpoint: () => undefined,
      channelLevel: () => 255,
      pcmCheckpoint: () => [],
      resetPlayback() {},
      restoreBgm: async () => {},
      restorePcm: async () => {},
      setChannelLevel() {},
      setScriptBgmFade() {},
    },
    vm: {
      checkpoint: () => ({frames: [], globals: []}),
      frames: [],
      callScene: async () => {},
    },
    stageProperties: new Map(),
    objects: [new Map([[1, liveObj]]), new Map()],
    objectMovies: new Set(),
    noSaveObjectIds: new Set(),
    worldsByPage: new Map([
      [
        0,
        [
          {
            values: [],
            extra234: 0,
            extra238: 0,
            flags: [],
            view240: 0,
            view244: 0,
            view24c: 0,
            extraBc: 0,
            extraC4: 0,
            extra114: 0,
            extra11c: 0,
            id0: 0,
            intEvents: new Map([
              [
                'w',
                {
                  mode: 1,
                  from: 0,
                  target: 5,
                  duration: 100,
                  delay: 0,
                  easing: 0,
                  started: presenterNowValue - 45,
                  endAt: Infinity,
                },
              ],
            ]),
          },
        ],
      ],
    ]),
    maskEvents: new Map(),
    stageEffects: new Map(),
    frameActions: new Map(),
    frameActionCounters: new Map(),
    frameActionsByWaku: new Map(),
    pcmEvents: new Map(),
    messageFaces: new Map(),
    messageObjects: new Map(),
    messageOpenAnimations: new Map(),
    messageCloseAnimations: new Map(),
    messagePointerAction: undefined,
    activeGroups: new Set(),
    cancelGroups: new Set(),
    groupCancelSe: new Map(),
    decisions: new Map(),
    lastGroupResults: new Map(),
    lastGroupActions: new Map(),
    groupHitNos: new Map(),
    groupPushedNos: new Map(),
    groupProps: new Map(),
    selectionSaves: [],
    pendingButtonCalls: [],
    disabledMessageButtons: new Set(),
    backButtonGroups: new Map(),
    sceneCounters: new Map(),
    backlog: [],
    historyPoints: new WeakMap(),
    readFlags: new Map(),
    excallFlags: new Map(),
    localExtraModeEnable: new Map(),
    localExtraModeExist: new Map(),
    localExtraModeValues: new Map(),
    localExtraSwitches: new Map(),
    localExtraSwitchEnable: new Map(),
    localExtraSwitchExist: new Map(),
    namaeValues: new Map(),
    namaeIds: new Map(),
    messageFilterFiles: new Map(),
    messageFrameFiles: new Map(),
    messageButtonOffsets: new Map(),
    currentCast: [],
    currentCastCostumes: [],
    speed: 0,
    skip: false,
    skipping: false,
    timeStopped: false,
    quakeStopped: false,
    messageHidden: false,
    userMessageHidden: false,
    systemSkipDisabled: false,
    pages: 0,
    pageCharacters: 0,
    pageAlreadyRead: false,
    pageReadFlags: [],
    pendingText: false,
    waitsForInput: true,
    saveTitle: '',
    savePoint: undefined,
    invalidateMainObjects() {},
    applyScreenEffects() {},
    releaseUnusedObjectMovies() {},
    releaseSystemObjects: async () => {},
    clearDayObjects() {},
    beginDayObjects() {},
    cast: async () => {},
    renderObjects: async () => {},
    renderMessageObjects: async () => {},
    tracePage() {},
    waitAtPage: async () => {},
    spriteCostume: async () => undefined,
    startPcmEventSequence() {},
    startPcmEventRandom() {},
    playSystemSound: async () => {},
    applyMessageFont() {},
  };
}

test('save/restore wiring: presenter-clock domain and quake lifecycle', async (t) => {
  const PIN = 777000;
  t.mock.method(performance, 'now', () => 10000);
  const quakes = [
    {
      slot: 3,
      container: 'screen',
      elapsed: 130,
      spec: {type: 0, period: 100, cycles: 2, decayCycles: 1, power: 40, direction: [1, 0]},
    },
  ];
  const calls = [];
  const display = makeWiringDisplay(calls, {presenterNowValue: PIN, quakes});
  const state = makeWiringState({display, presenterNowValue: PIN});

  const blob = JSON.parse(JSON.stringify(siglusCaptureSave(state, true, true, 0)));
  // The intEvent elapsed is computed in the presenter-clock domain:
  // started PIN-30 against presenterNow PIN (performance.now is 10000).
  const savedObj = blob.stageObjects[0].find(([id]) => id === 1)[1];
  assert.equal(
    savedObj.intEvents.find(([key]) => key === 'x')[1].elapsed,
    30,
    'capture now comes from presenterNow',
  );
  const savedWorld = blob.worlds[0][1][0];
  assert.equal(savedWorld.intEvents[0][1].elapsed, 45, 'world elapsed from presenterNow');
  assert.deepEqual(blob.quakes, quakes, 'live quakes ride the save blob');

  // Restore into a fresh state whose presenter clock reads PIN2.
  const PIN2 = 888000;
  const calls2 = [];
  const display2 = makeWiringDisplay(calls2, {presenterNowValue: PIN2, quakes: undefined});
  const state2 = makeWiringState({display: display2, presenterNowValue: PIN2});
  await siglusRestoreSave(state2, blob);

  const restoredWorld = state2.worldsByPage.get(0)[0];
  assert.equal(
    restoredWorld.intEvents.get('w').started,
    PIN2 - 45,
    'world clocks rebase in the presenter-clock domain',
  );
  const callNames = calls2.map((c) => c[0]);
  const clearAt = callNames.indexOf('clearQuakes');
  assert.ok(clearAt >= 0, 'load clears pre-load quakes');
  assert.ok(
    clearAt < callNames.indexOf('loadStageEffects'),
    'pre-load quakes are cleared before the restored page mounts effects',
  );
  assert.ok(
    callNames.indexOf('endEffect') > clearAt,
    'quake teardown lands with the other pre-load effect teardown',
  );
  const restoreCall = calls2.find((c) => c[0] === 'restoreQuakes');
  assert.ok(restoreCall, 'saved quakes rebuilt after load');
  assert.deepEqual(restoreCall[1], quakes, 'restore receives the captured quakes verbatim');
  assert.ok(callNames.includes('finishWipe'), 'load settles any in-flight wipe first');
});

// --- Full display: pause freeze + finishWipe through SiglusDisplay -------------------

test('SiglusDisplay: scene pause freezes GPU wipe progress; finishWipe settles mid-pause', async (t) => {
  const h = makeFullHarness(t, 3000000);
  const {display, gl} = h;
  assert.equal(display.resolvedCompositorMode, 'webgl2');
  await display.show([makeSprite('before', makeGraphic())], 0, () => {});

  const showPromise = display.show([makeSprite('after', makeGraphic())], 800, () => {});
  await flushMicrotasks(10);
  assert.equal(display.compositorStats().wipeActive, true, 'GPU wipe running');

  h.setClock(3000200);
  h.tickOnce();
  const progressAt200 = wipeDraws(gl).at(-1).uniforms.uProgress;
  assert.ok(
    Math.abs(progressAt200 - 0.25) < 1e-9,
    `progress 0.25 at +200 ms (got ${progressAt200})`,
  );

  // Pause mid-wipe: advancing the raw clock must not advance progress.
  display.setScenePaused(true);
  h.setClock(4000200);
  h.tickOnce();
  const progressPaused = wipeDraws(gl).at(-1).uniforms.uProgress;
  assert.equal(progressPaused, progressAt200, 'progress frozen while the scene is paused');

  // Resume: only unpaused time counts.
  display.setScenePaused(false);
  h.setClock(4000400);
  h.tickOnce();
  const progressResumed = wipeDraws(gl).at(-1).uniforms.uProgress;
  assert.ok(
    Math.abs(progressResumed - 0.5) < 1e-9,
    `progress 0.5 after 200 more unpaused ms (got ${progressResumed})`,
  );

  // Skip (finishWipe) mid-pause settles instantly on the incoming page.
  display.setScenePaused(true);
  h.setClock(9000000);
  assert.equal(display.finishWipe(), true, 'finishWipe works while paused');
  assert.equal(display.compositorStats().wipeActive, false);
  await showPromise;
  assert.equal(display.presenterNow(), 3000400, 'presenter clock excludes all paused spans');
});
// --- Recording mock WebGL2 -----------------------------------------------------

const GL_CONSTANTS = {
  VERTEX_SHADER: 0x8b31,
  FRAGMENT_SHADER: 0x8b30,
  COMPILE_STATUS: 0x8b81,
  LINK_STATUS: 0x8b82,
  ARRAY_BUFFER: 0x8892,
  ELEMENT_ARRAY_BUFFER: 0x8893,
  STATIC_DRAW: 0x88e4,
  DYNAMIC_DRAW: 0x88e8,
  FLOAT: 0x1406,
  UNSIGNED_INT: 0x1405,
  UNSIGNED_BYTE: 0x1401,
  TRIANGLES: 0x0004,
  TEXTURE0: 0x84c0,
  TEXTURE_2D: 0x0de1,
  RGBA8: 0x8058,
  RGBA: 0x1908,
  RED: 0x1903,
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
  SCISSOR_TEST: 0x0c11,
  BLEND: 0x0be2,
  MAX_TEXTURE_SIZE: 0x0d33,
  UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
  UNPACK_FLIP_Y_WEBGL: 0x9240,
  UNPACK_COLORSPACE_CONVERSION_WEBGL: 0x9243,
  UNPACK_ALIGNMENT: 0x0cf5,
  UNPACK_ROW_LENGTH: 0x0cf3,
  UNPACK_SKIP_PIXELS: 0x0cf4,
  UNPACK_SKIP_ROWS: 0x0cf6,
  PACK_ALIGNMENT: 0x0d05,
  ONE: 1,
  ZERO: 0,
  SRC_ALPHA: 0x0302,
  ONE_MINUS_SRC_ALPHA: 0x0303,
  FUNC_ADD: 0x8006,
  FUNC_SUBTRACT: 0x800a,
  FUNC_REVERSE_SUBTRACT: 0x800b,
  NONE: 0,
};

class MockGl {
  constructor(canvas) {
    Object.assign(this, GL_CONSTANTS);
    this.canvas = canvas;
    this.drawingBufferWidth = canvas?.width || 800;
    this.drawingBufferHeight = canvas?.height || 600;
    this.contextLostFlag = false;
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
    this.draws = [];
    this.uploads = [];
    this.readPixelsCalls = 0;
    this.clears = 0;
    this.uniformValues = new Map();
    this.locationCache = new Map();
    this.boundTextures = new Map();
    this.activeUnit = 0;
    this.framebuffer = null;
  }
  track(kind) {
    const object = {kind, id: this.nextId++};
    this.live[kind].add(object);
    this.created[kind].push(object);
    return object;
  }
  deleteKind(kind, object) {
    if (!object) return;
    this.deleted[kind].push(object);
    if (!this.live[kind].has(object)) throw new Error(`mock GL: double delete of ${kind}`);
    this.live[kind].delete(object);
  }
  createShader() {
    return this.track('shader');
  }
  shaderSource() {}
  compileShader() {}
  getShaderParameter() {
    return true;
  }
  getShaderInfoLog() {
    return '';
  }
  deleteShader(shader) {
    this.deleteKind('shader', shader);
  }
  createProgram() {
    return this.track('program');
  }
  attachShader() {}
  linkProgram() {}
  getProgramParameter() {
    return true;
  }
  getProgramInfoLog() {
    return '';
  }
  deleteProgram(program) {
    this.deleteKind('program', program);
  }
  useProgram(program) {
    this.currentProgram = program;
  }
  getUniformLocation(program, name) {
    const key = `${program?.id}:${name}`;
    if (!this.locationCache.has(key)) this.locationCache.set(key, {name, programId: program?.id});
    return this.locationCache.get(key);
  }
  uniform1i(loc, value) {
    this.uniformValues.set(`${loc?.programId}:${loc?.name}`, value);
  }
  uniform1f(loc, value) {
    this.uniformValues.set(`${loc?.programId}:${loc?.name}`, value);
  }
  uniform2f(loc, ...values) {
    this.uniformValues.set(`${loc?.programId}:${loc?.name}`, values);
  }
  uniform3f(loc, ...values) {
    this.uniformValues.set(`${loc?.programId}:${loc?.name}`, values);
  }
  uniform4f(loc, ...values) {
    this.uniformValues.set(`${loc?.programId}:${loc?.name}`, values);
  }
  uniformMatrix4fv(loc, _transpose, values) {
    this.uniformValues.set(`${loc?.programId}:${loc?.name}`, [...values]);
  }
  createVertexArray() {
    return this.track('vao');
  }
  bindVertexArray() {}
  deleteVertexArray(vao) {
    this.deleteKind('vao', vao);
  }
  createBuffer() {
    return this.track('buffer');
  }
  bindBuffer() {}
  bufferData() {}
  bufferSubData() {}
  deleteBuffer(buffer) {
    this.deleteKind('buffer', buffer);
  }
  enableVertexAttribArray() {}
  vertexAttribPointer() {}
  createTexture() {
    return this.track('texture');
  }
  bindTexture(_target, texture) {
    this.boundTextures.set(this.activeUnit, texture);
  }
  texImage2D(...args) {
    if (typeof args[3] === 'number' && typeof args[4] === 'number')
      this.uploads.push({
        texture: this.boundTextures.get(this.activeUnit),
        width: args[3],
        height: args[4],
      });
  }
  texSubImage2D() {}
  texStorage2D(_target, _levels, _format, width, height) {
    this.uploads.push({texture: this.boundTextures.get(this.activeUnit), width, height});
  }
  texParameteri() {}
  pixelStorei() {}
  deleteTexture(texture) {
    this.deleteKind('texture', texture);
  }
  createFramebuffer() {
    return this.track('framebuffer');
  }
  bindFramebuffer(_target, framebuffer) {
    this.framebuffer = framebuffer;
  }
  framebufferTexture2D() {}
  checkFramebufferStatus() {
    return this.FRAMEBUFFER_COMPLETE;
  }
  deleteFramebuffer(framebuffer) {
    this.deleteKind('framebuffer', framebuffer);
  }
  activeTexture(unit) {
    this.activeUnit = unit - this.TEXTURE0;
  }
  enable() {}
  disable() {}
  blendFuncSeparate() {}
  blendEquationSeparate() {}
  scissor() {}
  viewport() {}
  clearColor() {}
  clear() {
    this.clears++;
  }
  drawElements(mode, count, type, offset) {
    const uniforms = {};
    const prefix = `${this.currentProgram?.id}:`;
    for (const [key, value] of this.uniformValues) {
      if (!key.startsWith(prefix)) continue;
      const name = key.slice(prefix.length);
      uniforms[name] = Array.isArray(value) ? [...value] : value;
    }
    this.draws.push({
      mode,
      count,
      type,
      offset,
      framebuffer: this.framebuffer,
      texture0: this.boundTextures.get(0) ?? null,
      texture1: this.boundTextures.get(1) ?? null,
      texture2: this.boundTextures.get(2) ?? null,
      uniforms,
    });
  }
  readPixels(x, y, width, height, _format, _type, pixels) {
    this.readPixelsCalls++;
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const at = (row * width + col) * 4;
        pixels[at] = height - 1 - row;
        pixels[at + 1] = col % 256;
        pixels[at + 2] = 7;
        pixels[at + 3] = 255;
      }
    }
  }
  getParameter() {
    return 16384;
  }
  isContextLost() {
    return this.contextLostFlag;
  }
}

/** Wipe-composite draws (the ones carrying uMode), in issue order. */
function wipeDraws(gl) {
  return gl.draws.filter((draw) => draw.uniforms.uMode !== undefined);
}

function assertZeroGlLeak(gl) {
  for (const kind of ['shader', 'program', 'vao', 'buffer', 'texture', 'framebuffer']) {
    assert.equal(gl.live[kind].size, 0, `no live ${kind} leaks`);
    assert.equal(gl.deleted[kind].length, gl.created[kind].length, `${kind} delete count`);
    assert.deepEqual(new Set(gl.deleted[kind]), new Set(gl.created[kind]), `${kind} set`);
  }
}

/** Forget mock books after a simulated driver-level context loss. */
function resetGlBooks(gl) {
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
  gl.draws.length = 0;
}
function makeGraphic(width = 4, height = 4, fill = 255) {
  return {
    image: {width, height},
    width,
    height,
    x: 0,
    y: 0,
    centerX: 0,
    centerY: 0,
    pixels: new Uint8ClampedArray(width * height * 4).fill(fill),
  };
}

function makeSprite(name, graphic, extra = {}) {
  return {
    name,
    type: 0,
    frames: [graphic],
    x: 10,
    y: 20,
    visible: true,
    pattern: 0,
    layer: 0,
    order: 0,
    ...extra,
  };
}
// --- Bare presenter-state harness --------------------------------------------

class FakeGlCanvas {
  constructor() {
    this.width = 0;
    this.height = 0;
    this.style = {};
    this.dataset = {};
    this._listeners = new Map();
  }
  addEventListener(type, listener) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(listener);
  }
  removeEventListener(type, listener) {
    this._listeners.get(type)?.delete(listener);
  }
  dispatch(type) {
    const event = {type, preventDefault() {}};
    for (const listener of [...(this._listeners.get(type) ?? [])]) listener(event);
  }
  getContext() {
    return null;
  }
}

class FakeTarget {
  constructor(name) {
    this.name = name;
    this.style = {};
    this.children = [];
  }
  append(element) {
    element._parent = this;
    this.children.push(element);
    return element;
  }
  querySelectorAll(selector) {
    const match = /^\[data-([\w-]+)(?:="([^"]*)")?\]$/.exec(selector.trim());
    const found = [];
    const visit = (el) => {
      for (const child of el.children ?? []) {
        if (match) {
          const camel = match[1].replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
          if (
            camel in child.dataset &&
            (match[2] === undefined || child.dataset[camel] === match[2])
          )
            found.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return found;
  }
}

function makeBareHarness(t, startClock = 100000) {
  let clock = startClock;
  const canvas = new FakeGlCanvas();
  const gl = new MockGl(canvas);
  const raf = {requests: 0, cancelled: 0, pending: null};
  const layers = new FakeTarget('layers');
  const state = {
    width: 800,
    height: 600,
    stageContent: new FakeTarget('stageContent'),
    sceneLayers: new FakeTarget('sceneLayers'),
    layers,
    cast: new FakeTarget('cast'),
    effect: new FakeTarget('effect'),
    quakes: new Map(),
    compositorModeValue: 'webgl2',
    resolvedCompositorModeValue: 'dom',
    webglPresented: false,
    webglPresentCount: 0,
    webglPresentFailures: 0,
    webglDisposed: false,
  };
  const mode = siglusInitWebGlCompositor(state, {
    canvas,
    glFactory: () => gl,
    now: () => clock,
    requestAnimationFrame: (callback) => {
      raf.requests++;
      raf.pending = callback;
      return raf.requests;
    },
    cancelAnimationFrame: () => {
      raf.cancelled++;
      raf.pending = null;
    },
  });
  assert.equal(mode, 'webgl2');
  const scenes = [];
  const compositor = state.webglPresenter.compositor;
  const renderScene = compositor.renderScene.bind(compositor);
  compositor.renderScene = (scene, resolvers, options) => {
    scenes.push(scene);
    return renderScene(scene, resolvers, options);
  };
  t.after(() => {
    try {
      siglusDisposeWebGlCompositor(state);
    } catch {}
  });
  return {
    state,
    canvas,
    gl,
    raf,
    layers,
    scenes,
    setClock(value) {
      clock = value;
    },
    now() {
      return clock;
    },
    tick() {
      const pending = raf.pending;
      raf.pending = null;
      assert.ok(pending, 'expected a scheduled rAF tick');
      pending(clock);
    },
    present(objects, options) {
      assert.equal(siglusPresentWebGlScene(state, objects, options), true);
    },
    markSprite(name) {
      const element = {dataset: {siglusWebglSprite: name}, style: {}, children: []};
      layers.append(element);
      return element;
    },
    quadNames(scene) {
      return scene.quads.map((quad) => quad.name);
    },
  };
}
//
// Fake DOM copied from the display-integration harness pattern: the
// real SiglusDisplay constructor mounts its layer tree on FakeEl
// nodes, graphics are synthetic pixel buffers, and the GL canvas is
// served by the recording MockGl above.

function makeStyle() {
  const style = {
    cssText: '',
    setProperty(key, value) {
      style[key] = String(value);
    },
    removeProperty(key) {
      delete style[key];
    },
    getPropertyValue(key) {
      return style[key] ?? '';
    },
  };
  return style;
}

function makeContext2d(canvas) {
  return {
    canvas,
    fillStyle: '',
    drawImage() {},
    clearRect() {},
    fillRect() {},
    save() {},
    restore() {},
    translate() {},
    createImageData(width, height) {
      return {width, height, data: new Uint8ClampedArray(width * height * 4)};
    },
    putImageData(image) {
      canvas._putImageData = image;
      canvas._putCalls = (canvas._putCalls ?? 0) + 1;
    },
    getImageData(_x, _y, width, height) {
      return {width, height, data: new Uint8ClampedArray(width * height * 4)};
    },
    measureText(text) {
      return {width: String(text).length * 10};
    },
    fillText() {},
  };
}

class FakeEl {
  constructor(tag = 'div', harness) {
    this.tagName = String(tag).toUpperCase();
    this._harness = harness;
    this.style = makeStyle();
    this.dataset = {};
    this.children = [];
    this._parent = null;
    this._root = false;
    this.ownerDocument = null;
    this._listeners = [];
    this.classList = {
      add: () => {},
      remove: () => {},
      toggle: () => {},
      contains: () => false,
    };
    this.width = 0;
    this.height = 0;
    this.hidden = false;
    this.inert = false;
    this.disabled = false;
    this.textContent = '';
  }
  get parentElement() {
    return this._parent;
  }
  get firstChild() {
    return this.children[0] ?? null;
  }
  get firstElementChild() {
    return this.children[0] ?? null;
  }
  get childElementCount() {
    return this.children.length;
  }
  get isConnected() {
    for (let at = this; at; at = at._parent) if (at._root) return true;
    return false;
  }
  append(...nodes) {
    for (const node of nodes.flat()) {
      if (!node || typeof node !== 'object') continue;
      if (node.isFragment) {
        for (const child of [...node.children]) {
          child.remove?.();
          child._parent = this;
          this.children.push(child);
        }
        node.children = [];
        continue;
      }
      node.remove?.();
      node._parent = this;
      this.children.push(node);
    }
  }
  appendChild(node) {
    this.append(node);
    return node;
  }
  insertBefore(node, ref) {
    node.remove?.();
    node._parent = this;
    const index = ref ? this.children.indexOf(ref) : -1;
    if (index < 0) this.children.push(node);
    else this.children.splice(index, 0, node);
    return node;
  }
  after(...nodes) {
    if (!this._parent) return;
    for (const node of nodes.flat()) {
      node.remove?.();
      node._parent = this._parent;
      const index = this._parent.children.indexOf(this);
      this._parent.children.splice(index + 1, 0, node);
    }
  }
  replaceChildren(...nodes) {
    for (const child of [...this.children]) child._parent = null;
    this.children = [];
    this.append(...nodes);
  }
  remove() {
    if (!this._parent) return;
    const siblings = this._parent.children;
    const index = siblings.indexOf(this);
    if (index >= 0) siblings.splice(index, 1);
    this._parent = null;
  }
  setAttribute(key, value) {
    (this._attrs ??= {})[key] = String(value);
  }
  getAttribute(key) {
    return this._attrs?.[key] ?? null;
  }
  hasAttribute(key) {
    return key in (this._attrs ?? {});
  }
  toggleAttribute(key, force) {
    const present = this.hasAttribute(key);
    const next = force === undefined ? !present : Boolean(force);
    if (next) this.setAttribute(key, '');
    else delete this._attrs?.[key];
    return next;
  }
  addEventListener(type, fn, options) {
    this._listeners.push({type, fn, capture: Boolean(options?.capture)});
  }
  removeEventListener(type, fn) {
    this._listeners = this._listeners.filter((entry) => !(entry.type === type && entry.fn === fn));
  }
  focus() {}
  contains(node) {
    for (let at = node; at; at = at._parent) if (at === this) return true;
    return false;
  }
  getBoundingClientRect() {
    return {left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600};
  }
  getAnimations() {
    return [];
  }
  animate() {
    return {
      playState: 'finished',
      finished: Promise.resolve(),
      currentTime: 0,
      cancel() {},
      pause() {},
      play() {},
    };
  }
  querySelectorAll(selector) {
    const match = /^\[data-([\w-]+)(?:="([^"]*)")?\]$/.exec(selector.trim());
    const found = [];
    const visit = (el) => {
      for (const child of el.children) {
        if (match) {
          const camel = match[1].replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
          if (
            camel in child.dataset &&
            (match[2] === undefined || child.dataset[camel] === match[2])
          )
            found.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return found;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  getContext(type) {
    if (this.tagName !== 'CANVAS') return null;
    this._harness.getContextTypes.push(type);
    if (type === 'webgl2') {
      if (!this._harness.glAvailable) return null;
      this._gl ??= new MockGl(this);
      this._harness.glInstances.push(this._gl);
      return this._gl;
    }
    if (type === '2d') {
      this._ctx2d ??= makeContext2d(this);
      return this._ctx2d;
    }
    return null;
  }
  toDataURL() {
    return 'data:image/png;base64,FAKE';
  }
  toBlob(callback) {
    callback(new Blob(['fake-png'], {type: 'image/png'}));
  }
}

class FakeButtonEl extends FakeEl {
  constructor(harness) {
    super('button', harness);
  }
}

class FakeCanvasEl extends FakeEl {
  constructor(harness) {
    super('canvas', harness);
  }
}

function installFakeDom({glAvailable = true} = {}) {
  const harness = {glAvailable, glInstances: [], getContextTypes: []};
  harness.prevGlobals = {
    HTMLButtonElement: globalThis.HTMLButtonElement,
    HTMLCanvasElement: globalThis.HTMLCanvasElement,
    HTMLDivElement: globalThis.HTMLDivElement,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };
  globalThis.HTMLButtonElement = FakeButtonEl;
  globalThis.HTMLCanvasElement = FakeCanvasEl;
  globalThis.HTMLDivElement = FakeEl;
  if (typeof globalThis.requestAnimationFrame !== 'function') {
    let nextFrameId = 1;
    globalThis.requestAnimationFrame = () => nextFrameId++;
  }
  if (typeof globalThis.cancelAnimationFrame !== 'function') {
    globalThis.cancelAnimationFrame = () => {};
  }
  const fakeWin = {
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({matches: false, addEventListener() {}, removeEventListener() {}}),
    innerWidth: 800,
    innerHeight: 600,
    devicePixelRatio: 1,
    screen: {width: 1920, height: 1080},
  };
  const fakeDoc = {
    createElement: (tag) => {
      const el =
        tag === 'button'
          ? new FakeButtonEl(harness)
          : tag === 'canvas'
            ? new FakeCanvasEl(harness)
            : new FakeEl(tag, harness);
      el.ownerDocument = fakeDoc;
      return el;
    },
    createElementNS: (_ns, tag) => {
      const el = new FakeEl(tag, harness);
      el.ownerDocument = fakeDoc;
      return el;
    },
    createDocumentFragment: () => {
      const fragment = new FakeEl('#document-fragment', harness);
      fragment.isFragment = true;
      fragment.ownerDocument = fakeDoc;
      return fragment;
    },
    head: null,
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
    defaultView: fakeWin,
    activeElement: null,
    hasFocus: () => true,
    getSelection: () => null,
    fonts: {delete() {}, add() {}},
  };
  fakeDoc.head = new FakeEl('head', harness);
  fakeDoc.head.ownerDocument = fakeDoc;
  harness.fakeDoc = fakeDoc;
  harness.fakeWin = fakeWin;
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = fakeDoc;
  globalThis.window = fakeWin;
  harness.restore = () => {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    for (const [key, value] of Object.entries(harness.prevGlobals)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  };
  return harness;
}

function makeFullHarness(t, startClock, {glAvailable = true} = {}) {
  const harness = installFakeDom({glAvailable});
  t.after(() => harness.restore());
  let clock = startClock;
  let tick = null;
  const root = harness.fakeDoc.createElement('div');
  root._root = true;
  const display = new SiglusDisplay(
    root,
    new Map(),
    new Map(),
    800,
    600,
    new AbortController().signal,
    () => {},
    {root, changed() {}, report() {}},
    () => {},
    () => false,
    undefined,
    undefined,
    undefined,
    {
      compositorMode: 'webgl2',
      now: () => clock,
      requestAnimationFrame: (callback) => {
        tick = callback;
        return 1;
      },
      cancelAnimationFrame: () => {
        tick = null;
      },
    },
  );
  t.after(() => {
    try {
      display.dispose();
    } catch {}
  });
  return {
    harness,
    display,
    gl: harness.glInstances[0],
    setClock(value) {
      clock = value;
    },
    hasTick() {
      return !!tick;
    },
    tickOnce() {
      const pending = tick;
      tick = null;
      assert.ok(pending, 'expected a scheduled rAF tick');
      pending(clock);
    },
  };
}
