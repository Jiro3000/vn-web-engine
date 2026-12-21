import assert from 'node:assert/strict';
import test from 'node:test';
import {
  partitionSiglusHybridZOrder,
  siglusIsGlOwnedForHybridBarrier,
} from '../dist/engines/siglus/display-webgl-zorder.js';
import {siglusStartWebGlWipe} from '../dist/engines/siglus/display-webgl-wipes.js';
import {siglusReplaceLayer} from '../dist/engines/siglus/display-stage.js';
import {siglusRegisterWebGlSkippedGraphic} from '../dist/engines/siglus/display-webgl-dom-skip.js';
import {
  siglusApplyObjectClip,
  siglusApplyObjectOpacity,
  siglusApplyObjectPosition,
  siglusApplyObjectScale,
} from '../dist/engines/siglus/display-object-render.js';
import {siglusObjectIntEventCommand} from '../dist/engines/siglus/object-event-commands.js';
import {siglusEffectCommand} from '../dist/engines/siglus/screen-effects.js';

function makeGraphic(width = 1920, height = 1080) {
  return {
    image: {width, height},
    width,
    height,
    x: 0,
    y: 0,
    centerX: 0,
    centerY: 0,
  };
}

function makeSprite(name, extra = {}) {
  const frame = makeGraphic();
  return {
    name,
    type: 2,
    visible: true,
    x: 0,
    y: 0,
    pattern: 0,
    frames: [frame],
    ...extra,
  };
}

function makeFakeElement() {
  const animations = [];
  const attrs = new Map();
  const children = [];
  const styleProps = new Map();
  const style = new Proxy(
    {
      setProperty(k, v) {
        styleProps.set(k, v);
      },
      removeProperty(k) {
        styleProps.delete(k);
      },
    },
    {
      get(target, prop) {
        if (prop in target) return target[prop];
        return styleProps.get(String(prop)) ?? '';
      },
      set(_target, prop, value) {
        styleProps.set(String(prop), value);
        return true;
      },
    },
  );
  const el = {
    style,
    dataset: {},
    children,
    isConnected: true,
    inert: false,
    _animations: animations,
    _styleProps: styleProps,
    setAttribute(k, v) {
      attrs.set(k, v);
    },
    append(...nodes) {
      for (const n of nodes) {
        children.push(n);
        if (n && typeof n === 'object') n.parentElement = el;
      }
    },
    remove() {
      if (el.parentElement) {
        const idx = el.parentElement.children.indexOf(el);
        if (idx >= 0) el.parentElement.children.splice(idx, 1);
      }
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const child of node.children ?? []) {
          if (sel === '[data-siglus-webgl-sprite]' && child.dataset?.siglusWebglSprite !== undefined)
            out.push(child);
          if (
            sel === '[data-siglus-webgl-background]' &&
            child.dataset?.siglusWebglBackground !== undefined
          )
            out.push(child);
          walk(child);
        }
      };
      walk(el);
      return out;
    },
    animate(keyframes, timing) {
      let resolveFinished;
      const finished = new Promise((r) => {
        resolveFinished = r;
      });
      const anim = {
        keyframes,
        timing,
        currentTime: 0,
        playState: 'running',
        finished,
        finish() {
          anim.playState = 'finished';
          resolveFinished(anim);
        },
        cancel() {
          anim.playState = 'idle';
          resolveFinished(anim);
        },
      };
      animations.push(anim);
      return anim;
    },
  };
  return el;
}

test('partitionSiglusHybridZOrder keeps high-order container children at parent stage (order, layer)', () => {
  const bg = makeSprite('bg008_07', {slotId: 1, order: 0, layer: 0});
  const char = makeSprite('bs2_rk1', {slotId: 7, order: 0, layer: 302});
  const sidebarBg = makeSprite('_sidebar_bg_r', {order: 0, layer: 0});
  const sidebarBtn = makeSprite('_sidebar_save_btn', {
    order: 0,
    layer: 0,
    button: {id: 1, group: 100},
  });
  const sidebar = {
    name: '',
    visible: true,
    slotId: 506,
    order: 3,
    layer: 0,
    x: 0,
    y: 0,
    pattern: 0,
    frames: [],
    children: new Map([
      [0, sidebarBg],
      [1, sidebarBtn],
    ]),
  };

  const partition = partitionSiglusHybridZOrder([sidebar, bg, char], (object) =>
    siglusIsGlOwnedForHybridBarrier(undefined, object, object.frames?.[object.pattern]),
  );

  // Sidebar child button sits inside root order=3, so barrier must be [3, 0], NOT [0, 0].
  assert.deepEqual([...partition.barrier], [3, 0]);
  assert.deepEqual(partition.glBelowBarrier, [bg, char]);
  assert.deepEqual(partition.glAtOrAboveBarrier, [sidebar, sidebarBg]);
  assert.deepEqual(partition.domOwned, [sidebarBtn]);
});

test('siglusStartWebGlWipe declines GPU wipe when DOM-surface visuals change, but runs for identical persistent chrome', () => {
  const bgA = makeSprite('bg_a', {slotId: 1, order: 0, layer: 0});
  const bgB = makeSprite('bg_b', {slotId: 1, order: 0, layer: 0});
  const sidebarBtn = makeSprite('_sidebar_btn', {
    order: 0,
    layer: 0,
    button: {id: 1, group: 100},
  });
  const sidebar = {
    name: '',
    visible: true,
    slotId: 506,
    order: 3,
    layer: 0,
    x: 0,
    y: 0,
    pattern: 0,
    frames: [],
    children: new Map([[0, sidebarBtn]]),
  };
  const movie = makeSprite('ef_film_noise', {
    slotId: 90,
    order: 0,
    layer: 1400,
    frames: [],
    movie: {width: 1920, height: 1080},
  });

  // Minimal mock presenter to observe whether acquireStagePair is even reached.
  let acquireCalls = 0;
  const makeState = (outgoingObjects) => ({
    width: 1920,
    height: 1080,
    compositorModeValue: 'webgl2',
    resolvedCompositorModeValue: 'webgl2',
    webglPresented: true,
    webglPresentCount: 1,
    webglPresentFailures: 0,
    webglDisposed: false,
    webglObjects: outgoingObjects,
    webglNow: () => 1000,
    webglPresenter: {
      wipePresenter: {
        isDisposed: false,
        contextLost: false,
        acquireStagePair() {
          acquireCalls++;
          throw new Error('stop-after-gate');
        },
      },
    },
  });

  // Case 1: DOM movie entering on incoming page -> DOM-surface signature changed -> declines GPU wipe before acquireStagePair!
  acquireCalls = 0;
  const movieRes = siglusStartWebGlWipe(makeState([bgA, sidebar]), {
    objects: [bgB, movie, sidebar],
    duration: 1000,
    source: {kind: 'crossfade'},
  });
  assert.equal(movieRes, undefined);
  assert.equal(acquireCalls, 0, 'changed DOM overlay must decline before acquiring GPU wipe pair');

  // Case 2: GPU-owned button entering on incoming page -> no DOM-surface delta -> GPU wipe proceeds!
  acquireCalls = 0;
  siglusStartWebGlWipe(makeState([bgA]), {
    objects: [bgB, sidebar],
    duration: 1000,
    source: {kind: 'crossfade'},
  });
  assert.equal(acquireCalls, 1, 'GPU-owned button does not block GPU wipe');

  // Case 2b: DOM-only movie leaving on incoming page -> DOM-surface signature changed -> declines GPU wipe!
  acquireCalls = 0;
  const movieLeaveRes = siglusStartWebGlWipe(makeState([bgA, movie]), {
    objects: [bgB],
    duration: 1000,
    source: {kind: 'crossfade'},
  });
  assert.equal(movieLeaveRes, undefined);
  assert.equal(acquireCalls, 0);

  // Case 3: Persistent identical sidebar on both outgoing and incoming -> GPU wipe proceeds to acquireStagePair!
  acquireCalls = 0;
  siglusStartWebGlWipe(makeState([bgA, sidebar]), {
    objects: [bgB, sidebar],
    duration: 250,
    source: {kind: 'crossfade'},
  });
  assert.equal(acquireCalls, 1, 'identical persistent DOM chrome allows GPU wipe for GL sprites');
});

test('siglusReplaceLayer DOM wipe fallback hides WebGL canvas and restores skipped DOM placeholders', async () => {
  const layers = makeFakeElement();
  const prevPage = makeFakeElement();
  const prevPlaceholder = makeFakeElement();
  prevPlaceholder.dataset.siglusWebglSprite = 'bg_prev';
  prevPlaceholder.style.display = 'none';
  let prevFallbackPrepared = 0;
  siglusRegisterWebGlSkippedGraphic(prevPlaceholder, makeGraphic(4, 4), () => {
    prevFallbackPrepared++;
  });
  prevPage.append(prevPlaceholder);
  layers.append(prevPage);

  const nextPage = makeFakeElement();
  const nextPlaceholder = makeFakeElement();
  nextPlaceholder.dataset.siglusWebglSprite = 'bg_next';
  nextPlaceholder.style.display = 'none';
  let nextFallbackPrepared = 0;
  siglusRegisterWebGlSkippedGraphic(nextPlaceholder, makeGraphic(4, 4), () => {
    nextFallbackPrepared++;
  });
  nextPage.append(nextPlaceholder);

  const webglCanvas = makeFakeElement();
  webglCanvas.style.display = '';
  const stage = makeFakeElement();
  stage.ownerDocument = {activeElement: null};
  stage.contains = () => false;
  stage.focus = () => {};
  const state = {
    width: 1920,
    height: 1080,
    stage,
    layers,
    cast: makeFakeElement(),
    effect: makeFakeElement(),
    effectTint: makeFakeElement(),
    sceneLayers: makeFakeElement(),
    stageContent: makeFakeElement(),
    root: {dataset: {}},
    files: new Map(),
    webglPresenter: {},
    webglPresented: true,
    webglDisposed: false,
    webglCanvas,
    preserveStageFocus(mutate) {
      mutate();
    },
    refreshRangedEffects() {},
    syncHoverAfterDomUpdate() {},
    // No webglWipeRequest -> enters DOM crossfade fallback.
  };

  let mountedSawCanvasHidden = false;
  let mountedSawPlaceholdersVisible = false;
  const wipePromise = siglusReplaceLayer(state, nextPage, 500, undefined, 0, 0, () => {
    mountedSawCanvasHidden = webglCanvas.style.display === 'none';
    mountedSawPlaceholdersVisible =
      prevPlaceholder.style.display === '' && nextPlaceholder.style.display === '';
    state.wipe.finish();
  });
  await wipePromise;

  assert.equal(mountedSawCanvasHidden, true, 'WebGL canvas must hide during DOM fallback wipe');
  assert.equal(
    mountedSawPlaceholdersVisible,
    true,
    'skipped placeholders in both outgoing and incoming layers must be visible for DOM wipe',
  );
  assert.equal(prevFallbackPrepared, 1);
  assert.equal(nextFallbackPrepared, 1);
});

test('DOM object renderers use presenterNow for stage objects after modal pause (no snap) and raw clock for systemLayer', () => {
  const rawNow = performance.now();
  const pauseOffset = 10_000;
  const presenterNow = () => performance.now() - pauseOffset;
  const startedStage = presenterNow();
  const startedSystem = rawNow;

  const stageState = {
    width: 1920,
    height: 1080,
    stage: {ownerDocument: {createElement: makeFakeElement}, append() {}},
    presenterNow,
    positionTargets: new WeakMap(),
  };

  // Stage sprite with 1000ms pos.x, 1000ms opacity, 1000ms scale.x, 1000ms dstClip
  // After a 10s modal pause, performance.now() - startedStage == 10000ms >= 1000ms!
  // With presenterNow, elapsed is ~0ms so all 4 WAAPI animations MUST run (NOT snap!).
  const stageObj = makeSprite('bs_stage', {
    x: 400,
    y: 0,
    transparency: 255,
    scale: [1000, 1000],
    opacity: [255, 1000, 0, 0, 0],
    opacityStarted: startedStage,
    positionEvents: {
      x: {from: 100, started: startedStage, time: {duration: 1000, delay: 0, fill: 'backwards'}},
    },
    scaleEvents: {
      x: {from: 500, started: startedStage, time: {duration: 1000, delay: 0, fill: 'backwards'}},
    },
    intEvents: new Map([
      [
        'dstClip:0',
        {
          mode: 0,
          from: 0,
          target: 200,
          duration: 1000,
          delay: 0,
          easing: 0,
          started: startedStage,
          endAt: startedStage + 1000,
        },
      ],
    ]),
  });

  const posEl = makeFakeElement();
  siglusApplyObjectPosition(stageState, posEl, stageObj, 0, 0, false);
  assert.equal(posEl._animations.length, 1, 'stage pos.x must animate instead of snapping');
  assert.ok(posEl._animations[0].currentTime < 500, `expected cur < 500ms, got ${posEl._animations[0].currentTime}`);

  const opEl = makeFakeElement();
  siglusApplyObjectOpacity(stageState, opEl, stageObj, true, 'opacity', false);
  assert.equal(opEl._animations.length, 1, 'stage opacity must animate instead of snapping');
  assert.ok(opEl._animations[0].currentTime < 500);

  // CSS.registerProperty stub for scale/clip custom properties
  const prevCSS = globalThis.CSS;
  globalThis.CSS = {registerProperty() {}};
  try {
    const scaleEl = makeFakeElement();
    siglusApplyObjectScale(stageState, scaleEl, stageObj, [0, 0], false);
    assert.equal(scaleEl._animations.length, 1, 'stage scale.x must animate instead of snapping');
    assert.ok(scaleEl._animations[0].currentTime < 500);

    const clipEl = makeFakeElement();
    siglusApplyObjectClip(stageState, clipEl, stageObj, 'dstClip', [0, 0, 100, 100], 1920, 1080, false);
    assert.equal(clipEl._animations.length, 1, 'stage dstClip must animate instead of snapping');
    assert.ok(clipEl._animations[0].currentTime < 500);
  } finally {
    globalThis.CSS = prevCSS;
  }

  // System (EXCALL) sprite stamped with raw performance.now() must animate on raw clock too!
  const sysObj = makeSprite('_sys_btn', {
    x: 400,
    y: 0,
    positionEvents: {
      x: {from: 100, started: startedSystem, time: {duration: 1000, delay: 0, fill: 'backwards'}},
    },
  });
  const sysEl = makeFakeElement();
  siglusApplyObjectPosition(stageState, sysEl, sysObj, 0, 0, true);
  assert.equal(sysEl._animations.length, 1, 'EXCALL system pos.x must animate on raw clock');
  assert.ok(sysEl._animations[0].currentTime < 500);
});

test('tr_rep_eve, z_rep_eve, dstClip, sourceClip forward named start arg and excall clock domain', async () => {
  const stageTime = 50_000;
  const state = {
    frameActions: new Map(),
    frameActionCounters: new Map(),
    display: {presenterNow: () => stageTime},
    renderObjects: async () => {},
    delay: async () => 0,
  };
  const obj = makeSprite('bs_action', {trOffsets: [255]});

  // Main-stage tr_rep_eve[0].set(255, 400, start=0) with named=[0]
  await siglusObjectIntEventCommand(state, {
    object: obj,
    command: 140,
    index: 2,
    path: [38, 2, -1, 7, 140, -1, 0, 0],
    args: [255, 400, 0],
    named: [0],
    scene: '__lib_action_object',
  });
  const trEv = obj.intEvents?.get('tr_rep:0');
  assert.ok(trEv);
  assert.equal(trEv.from, 0, 'named arg 0 must set start=0 instead of keeping current 255');
  assert.equal(trEv.target, 255);
  assert.equal(trEv.duration, 400);
  assert.equal(trEv.delay, 0);
  assert.equal(trEv.started, stageTime, 'main-stage tr_rep_eve must use presenterNow');

  // EXCALL tr_rep_eve[0].set(0, 300, start=200) must use raw performance.now()
  const before = performance.now();
  await siglusObjectIntEventCommand(state, {
    object: obj,
    command: 140,
    index: 3,
    path: [65, 1, 2, -1, 7, 140, -1, 0, 0],
    args: [0, 300, 200],
    named: [0],
    scene: '__sys_menu',
  });
  const after = performance.now();
  const sysTrEv = obj.intEvents?.get('tr_rep:0');
  assert.ok(sysTrEv);
  assert.equal(sysTrEv.from, 200);
  assert.ok(sysTrEv.started >= before - 1 && sysTrEv.started <= after + 1);

  // Stage effect (38.0) uses presenterNow, EXCALL effect (65.1.0) uses raw performance.now()
  const fxState = {
    stageEffects: new Map(),
    display: {
      presenterNow: () => stageTime,
      setScreenEffect() {},
    },
  };
  await siglusEffectCommand(fxState, '38.0', [14, 0], [100, 500, 0, 0, 0]);
  assert.equal(fxState.stageEffects.get('38.0').events.get(14).started, stageTime);
  const fxBefore = performance.now();
  await siglusEffectCommand(fxState, '65.1.0', [14, 0], [100, 500, 0, 0, 0]);
  const fxAfter = performance.now();
  const sysFxEv = fxState.stageEffects.get('65.1.0').events.get(14);
  assert.ok(sysFxEv.started >= fxBefore - 1 && sysFxEv.started <= fxAfter + 1);
});
