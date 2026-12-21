import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SiglusClock,
  SiglusFrameLoop,
  siglusClockNow,
  siglusClockOf,
  siglusFrameLoopOf,
  siglusGameNow,
  siglusIsClockPaused,
  siglusRealNow,
  siglusScheduleClockDeadline,
  siglusSetClockPaused,
  siglusSubscribeFrame,
} from '../dist/engines/siglus/clock.js';
import {
  executeSiglusCounterCommand,
  siglusFrameActionCounter,
  startSiglusFrameAction,
  tickSiglusFrameActions,
} from '../dist/engines/siglus/frame-actions.js';
import {siglusDeserializeDrawObject} from '../dist/engines/siglus/save-slots.js';
import {siglusDisplayWebglHitAt} from '../dist/engines/siglus/display-webgl-hit.js';
import {siglusSelectionInputReady} from '../dist/engines/siglus/display-ui.js';
import {
  siglusMessageButtonPositionEventActive,
  siglusOffsetMessageButton,
} from '../dist/engines/siglus/display-mwnd.js';
import {siglusDisplayUpdateSlide, siglusDisplayResetSlide} from '../dist/engines/siglus/display-message-text.js';
import {siglusTimewaitCommand} from '../dist/engines/siglus/system-commands.js';

function makeClockHarness(initial = 1000) {
  let raw = initial;
  const queued = new Map();
  let nextHandle = 1;
  let cancelled = 0;
  const host = {
    webglNow: () => raw,
    webglRequestAnimationFrame: (cb) => {
      const id = nextHandle++;
      queued.set(id, cb);
      return id;
    },
    webglCancelAnimationFrame: (id) => {
      if (queued.delete(id)) cancelled++;
    },
  };
  const clock = siglusClockOf(host);
  const loop = siglusFrameLoopOf(host);
  const pump = (count = 1) => {
    for (let i = 0; i < count; i++) {
      const entries = [...queued.entries()];
      queued.clear();
      for (const [, cb] of entries) cb(raw);
    }
  };
  return {
    host,
    clock,
    loop,
    get raw() {
      return raw;
    },
    set raw(v) {
      raw = v;
    },
    get queuedCount() {
      return queued.size;
    },
    get cancelledCount() {
      return cancelled;
    },
    pump,
  };
}

test('SiglusClock separates pausable gameNow from unpaused realNow and syncs pause fields', () => {
  const h = makeClockHarness(1000);
  assert.equal(siglusRealNow(h.host), 1000);
  assert.equal(siglusGameNow(h.host), 1000);
  assert.equal(siglusIsClockPaused(h.host), false);

  h.raw = 1400;
  assert.equal(siglusRealNow(h.host), 1400);
  assert.equal(siglusGameNow(h.host), 1400);

  // Pause for 5000ms (e.g. modal Quick Menu / Load Screen).
  siglusSetClockPaused(h.host, true);
  assert.equal(siglusIsClockPaused(h.host), true);
  h.raw = 6400;
  // realNow advances; gameNow stays pinned at 1400.
  assert.equal(siglusRealNow(h.host), 6400);
  assert.equal(siglusGameNow(h.host), 1400);
  assert.equal(siglusClockNow(h.host, true), 6400);
  assert.equal(siglusClockNow(h.host, false), 1400);

  // Idempotent repeat pause must keep the original freeze instant.
  siglusSetClockPaused(h.host, true);
  assert.equal(siglusGameNow(h.host), 1400);

  // Unpause: the 5000ms paused span is permanently excluded from gameNow.
  siglusSetClockPaused(h.host, false);
  assert.equal(siglusIsClockPaused(h.host), false);
  h.raw = 6650;
  assert.equal(siglusRealNow(h.host), 6650);
  assert.equal(siglusGameNow(h.host), 1650);
  assert.equal(h.host.webglPauseOffset, 5000);

  // Unrelated non-SiglusClock `.clock` property on mock hosts never crashes.
  const oddMock = {display: {clock: 42, presenterNow: () => 777}};
  assert.equal(siglusGameNow(oddMock), 777);
});

test('SiglusFrameLoop multiplexes multiple subscribers onto a single rAF, pauses game ticks, and disposes cleanly', () => {
  const h = makeClockHarness(2000);
  const gameTicks = [];
  const realTicks = [];

  const unsubGame = siglusSubscribeFrame(
    h.host,
    (tick) => {
      gameTicks.push({realNow: tick.realNow, gameNow: tick.gameNow});
      return true;
    },
    {key: 'stage-anim', pauseWithGame: true},
  );
  const unsubReal = siglusSubscribeFrame(
    h.host,
    (tick) => {
      realTicks.push({realNow: tick.realNow, gameNow: tick.gameNow});
      return true;
    },
    {key: 'excall-anim', pauseWithGame: false},
  );

  // Two subscribers share ONE master rAF.
  assert.equal(h.queuedCount, 1);
  assert.equal(h.loop.activeCount, 2);

  h.raw = 2016;
  h.pump(1);
  assert.equal(gameTicks.length, 1);
  assert.equal(realTicks.length, 1);
  // Both received the exact same frame timestamp snapshot.
  assert.equal(gameTicks[0].realNow, realTicks[0].realNow);
  assert.equal(gameTicks[0].gameNow, realTicks[0].gameNow);

  // Pause game clock: game subscriber skips, real subscriber still ticks with frozen gameNow.
  siglusSetClockPaused(h.host, true);
  h.raw = 5016;
  h.pump(1);
  assert.equal(gameTicks.length, 1, 'pauseWithGame subscriber did not run while paused');
  assert.equal(realTicks.length, 2, 'real-time subscriber kept running while paused');
  assert.equal(realTicks[1].realNow, 5016);
  assert.equal(realTicks[1].gameNow, 2016);

  // Unsubscribing real subscriber while paused cancels the master rAF (0% idle CPU).
  unsubReal();
  assert.equal(h.queuedCount, 0, 'master rAF cancelled when only paused subscribers remain');
  assert.equal(h.cancelledCount, 1);

  // Unpausing automatically reschedules the paused game subscriber.
  siglusSetClockPaused(h.host, false);
  assert.equal(h.queuedCount, 1, 'master rAF resumed on unpause');
  h.raw = 5032;
  h.pump(1);
  assert.equal(gameTicks.length, 2);
  assert.equal(gameTicks[1].gameNow, 2032);

  unsubGame();
  assert.equal(h.queuedCount, 0, 'master rAF stopped when last subscriber unsubscribed');

  // Re-subscribe and verify dispose() tears down everything in one shot.
  h.loop.subscribe(() => true, {key: 'cleanup-check'});
  assert.equal(h.queuedCount, 1);
  h.loop.dispose();
  assert.equal(h.queuedCount, 0);
  assert.equal(h.loop.activeCount, 0);
});

test('restoreSiglusDrawObject anchors restored events in gameNow so saves loaded after a menu pause do not snap', async () => {
  const h = makeClockHarness(1000);
  // Simulate spending 10s inside the Load Screen modal before loading the save.
  siglusSetClockPaused(h.host, true);
  h.raw = 11000;
  siglusSetClockPaused(h.host, false);
  h.raw = 11050;
  // gameNow is 1050, while raw performance/realNow is 11050 (10,000ms offset!).
  assert.equal(siglusGameNow(h.host), 1050);

  const restored = await siglusDeserializeDrawObject(
    {display: {...h.host, objectGraphic: async () => undefined}, files: new Map()},
    {
      id: 1,
      name: 'bs2_rk1',
      x: 100,
      y: 200,
      z: 0,
      order: 0,
      layer: 302,
      alpha: 255,
      scaleX: 1000,
      scaleY: 1000,
      scaleZ: 1000,
      rotateX: 0,
      rotateY: 0,
      rotateZ: 0,
      centerX: 0,
      centerY: 0,
      centerZ: 0,
      centerRepX: 0,
      centerRepY: 0,
      centerRepZ: 0,
      positionEvents: {
        x: {from: 0, elapsed: 200, time: {duration: 3000, delay: 0, easing: 'linear', iterations: 1}},
      },
      intEvents: [
        [72, {mode: 0, from: 0, target: 255, duration: 1000, delay: 0, easing: 0, elapsed: 100}],
      ],
    },
    true,
  );

  // Restored anchors MUST be in gameNow (1050), NOT raw realNow (11050)!
  assert.equal(restored.positionEvents.x.started, 850);
  assert.equal(restored.intEvents.get(72).started, 950);
  assert.equal(restored.intEvents.get(72).endAt, 1950);
});

test('counters and frame_actions honor dual clock: game-time freezes across modal pause while start_real and EXCALL advance', async () => {
  const h = makeClockHarness(1000);
  const counters = new Map();

  // op 3 = start (game time), op 9 = start_real (real time).
  executeSiglusCounterCommand(counters, 0, 3, [], h.host);
  executeSiglusCounterCommand(counters, 1, 9, [], h.host);

  h.raw = 1200;
  assert.equal(executeSiglusCounterCommand(counters, 0, 1, [], h.host), 200);
  assert.equal(executeSiglusCounterCommand(counters, 1, 1, [], h.host), 200);

  // Pause stage clock for 4000ms.
  siglusSetClockPaused(h.host, true);
  h.raw = 5200;
  assert.equal(
    executeSiglusCounterCommand(counters, 0, 1, [], h.host),
    200,
    'game-time counter freezes during modal pause',
  );
  assert.equal(
    executeSiglusCounterCommand(counters, 1, 1, [], h.host),
    4200,
    'start_real counter advances during modal pause',
  );

  siglusSetClockPaused(h.host, false);
  h.raw = 5300;
  assert.equal(executeSiglusCounterCommand(counters, 0, 1, [], h.host), 300);
  assert.equal(executeSiglusCounterCommand(counters, 1, 1, [], h.host), 4300);

  // Timed stage frame_action vs EXCALL frame_action across a 5000ms pause.
  const ended = [];
  const faState = {
    display: h.host,
    frameActions: new Map(),
    frameActionCounters: new Map(),
    endingFrameActions: new Set(),
    excallAllocated: true,
    game: {pack: {commandNames: ['on_tick'], commandScenes: [0], sceneNames: ['sc0']}},
    vm: {
      canSuspend: true,
      callScene: async (_scene, _cmd, params) => {
        if (faState.endingFrameActions.size > 0) ended.push([...faState.endingFrameActions]);
        void params;
      },
    },
  };
  // Stage frame_action with endTime=1000 (not realTime), EXCALL frame_action with endTime=1000.
  await startSiglusFrameAction(faState, [79], 'sc0', 1000, 'on_tick', [], false);
  await startSiglusFrameAction(faState, [65, 5], 'sc0', 1000, 'on_tick', [], false);

  siglusSetClockPaused(h.host, true);
  h.raw = 10300; // +5000ms real time, +0ms game time!
  await tickSiglusFrameActions(faState);

  // EXCALL frame_action expired (5000 >= 1000), stage frame_action is STILL alive at elapsed=0!
  assert.equal(faState.frameActions.has('65.5'), false, 'EXCALL frame_action expired on realNow');
  assert.equal(faState.frameActions.has('79'), true, 'stage frame_action did NOT expire while paused');
  assert.equal(siglusFrameActionCounter(faState, [79], 1), 0);

  siglusSetClockPaused(h.host, false);
  h.raw = 11300; // +1000ms game time -> now stage frame_action expires!
  await tickSiglusFrameActions(faState);
  assert.equal(faState.frameActions.has('79'), false, 'stage frame_action expired after 1000ms game time');
  assert.equal(ended.length, 2);
});

test('siglusDisplayWebglHitAt evaluates moving button quad on pause-adjusted gameNow, not raw wall clock', () => {
  const h = makeClockHarness(1000);
  // Pause for 5000ms so raw=6100 while gameNow=1100.
  siglusSetClockPaused(h.host, true);
  h.raw = 6000;
  siglusSetClockPaused(h.host, false);
  h.raw = 6100; // gameNow = 1100!

  const buttonGraphic = {
    name: 'btn',
    width: 100,
    height: 100,
    x: 0,
    y: 0,
    centerX: 0,
    centerY: 0,
    pixels: new Uint8ClampedArray(100 * 100 * 4).fill(255),
  };
  // Button moves x: 0 -> 500 over [1000..2000] in gameNow.
  // At gameNow=1100, button is at x=50 (covering [50..150]).
  // At raw=6100, button would have already snapped to x=500 (covering [500..600]).
  const movingBtn = {
    id: 10,
    name: 'btn',
    x: 500,
    y: 0,
    z: 0,
    order: 0,
    layer: 0,
    opacityValue: 255,
    scale: [1000, 1000],
    scaleZ: 1000,
    rotate: [0, 0, 0],
    center: [0, 0, 0],
    centerRep: [0, 0, 0],
    visible: true,
    pattern: 0,
    graphic: buttonGraphic,
    frames: [buttonGraphic],
    button: {id: 1, group: 0, action: 0, se: 0, state: 0},
    positionEvents: {
      x: {from: 0, started: 1000, time: {duration: 1000, delay: 0, easing: 'linear', iterations: 1}},
    },
  };
  const state = {
    ...h.host,
    webglPresenter: {},
    webglPresented: true,
    webglDisposed: false,
    webglObjects: [movingBtn],
  };

  const hitAtActualRenderedPos = siglusDisplayWebglHitAt(state, 75, 50);
  const hitAtWrongFuturePos = siglusDisplayWebglHitAt(state, 550, 50);
  assert.ok(hitAtActualRenderedPos, 'hit-test hits moving button at pause-adjusted gameNow position');
  assert.equal(hitAtWrongFuturePos, null, 'hit-test does not hit stale future raw-clock position');
});

test('selection lockout, message slide, MWND button events, and siglusWaitCommand freeze across modal pause', async () => {
  const h = makeClockHarness(1000);

  // Selection open lockout uses gameNow.
  const uiState = {...h.host, selectionOpenUntil: 1500};
  assert.equal(siglusSelectionInputReady(uiState), false);
  siglusSetClockPaused(h.host, true);
  h.raw = 9000;
  assert.equal(siglusSelectionInputReady(uiState), false, 'selection lockout stays active while paused');
  siglusSetClockPaused(h.host, false);
  h.raw = 9600; // gameNow = 1600 >= 1500
  assert.equal(siglusSelectionInputReady(uiState), true);

  // MWND button position event uses gameNow.
  const mwndState = {...h.host, windowIndex: 0, messageButtonStates: new Map()};
  siglusOffsetMessageButton(mwndState, 0, 1, 'x', 20, {duration: 500});
  assert.equal(siglusMessageButtonPositionEventActive(mwndState, 0, 1, 'x'), true);
  siglusSetClockPaused(h.host, true);
  h.raw = 20000;
  assert.equal(
    siglusMessageButtonPositionEventActive(mwndState, 0, 1, 'x'),
    true,
    'MWND button event stays active while paused',
  );
  siglusSetClockPaused(h.host, false);
  h.raw = 20600; // +600ms game time
  assert.equal(siglusMessageButtonPositionEventActive(mwndState, 0, 1, 'x'), false);

  // Message slide runs on gameNow + master SiglusFrameLoop (and cancels cleanly on reset).
  const slideState = {
    ...h.host,
    slideTime: 500,
    slideFrame: 0,
    text: {style: {translate: '', clipPath: ''}},
    paintMessageText() {},
  };
  assert.equal(siglusDisplayUpdateSlide(slideState, 100), 0);
  assert.equal(h.queuedCount, 1, 'slide scheduled onto master frame loop');
  siglusDisplayResetSlide(slideState);
  assert.equal(h.queuedCount, 0, 'resetSlide unsubscribed from master frame loop');

  // siglusTimewaitCommand counts down on gameNow, not raw wall clock.
  const h2 = makeClockHarness(1000);
  let ticks = 0;
  await siglusTimewaitCommand(
    {
      display: h2.host,
      needsFrameTick: true,
      skipping: false,
      tickFrameActions: async () => {
        ticks++;
      },
      delay: async () => {
        if (ticks === 1) {
          // Simulate a 5000ms modal pause on tick 1: gameNow only moves 0ms!
          siglusSetClockPaused(h2.host, true);
          h2.raw += 5000;
          siglusSetClockPaused(h2.host, false);
          return 0;
        }
        h2.raw += 50;
        return 0;
      },
    },
    false,
    {path: [2], args: [100], named: []},
  );
  assert.ok(ticks >= 3, `wait survived 5000ms modal pause without expiring early (ticks=${ticks})`);
});

test('siglusScheduleClockDeadline waits through game-clock pause before firing', async () => {
  const h = makeClockHarness(1000);
  let fired = false;
  const cancel = siglusScheduleClockDeadline(
    h.host,
    200,
    () => {
      fired = true;
    },
    false,
  );

  // Freeze stage clock and advance raw clock by 5000ms.
  siglusSetClockPaused(h.host, true);
  h.raw = 6000;
  h.pump(2);
  assert.equal(fired, false, 'deadline does not fire while stage clock is paused');

  // Unpause and advance 100ms game time (still < 200ms).
  siglusSetClockPaused(h.host, false);
  h.raw = 6100;
  h.pump(1);
  assert.equal(fired, false);

  // Advance remaining 100ms game time -> fires immediately on the unified frame tick.
  h.raw = 6200;
  h.pump(1);
  assert.equal(fired, true);
  cancel();
});
