import assert from 'node:assert/strict';
import test from 'node:test';
import {SiglusPlayer} from '../dist/engines/siglus/player.js';
import {
  siglusObjectIntEventCommand,
  siglusRunObjectIntEvent,
} from '../dist/engines/siglus/object-event-commands.js';
import {evaluateSiglusObjectFrame} from '../dist/engines/siglus/webgl/frame-clock.js';
import {
  siglusSceneContinuousFrameReasons,
  siglusSetWebGlScenePaused,
  siglusWebGlAdjustedNow,
} from '../dist/engines/siglus/display-webgl-dom-skip.js';
import {siglusApplyObjectOpacity} from '../dist/engines/siglus/display-object-render.js';

function makeImageGraphic(width = 100, height = 200) {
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

test('player.print splits plain-text runs per character while keeping emoji tokens atomic', async () => {
  const reveals = [];
  const delays = [];
  const fakePlayer = Object.create(SiglusPlayer.prototype);
  fakePlayer.pageCharacters = 0;
  fakePlayer.speed = -1;
  fakePlayer.playback = {messageSpeed: 40, messageNowait: false};
  fakePlayer.scriptMessageNowait = false;
  fakePlayer.skip = false;
  fakePlayer.readSkipEnabled = false;
  fakePlayer.revealWholePage = false;
  fakePlayer.msgAsyncMode = false;
  fakePlayer.msgAsyncMode377 = false;
  fakePlayer.messageButtonsEnabled = false;
  fakePlayer.controller = new AbortController();
  fakePlayer.display = {
    hasPendingRuby: false,
    append(text) {
      reveals.push({kind: 'instant', text});
    },
    appendRun(first) {
      reveals.push({kind: 'first', text: first});
      return {
        ruby: false,
        reveal(visible) {
          reveals.push({kind: 'reveal', text: visible});
        },
      };
    },
    pageControls() {},
  };
  fakePlayer.delay = async (ms) => {
    delays.push(ms);
    return 0;
  };
  fakePlayer.showMessageControls = () => {};

  const line = 'あいう＃Ａ０えお';
  const task = fakePlayer.print(line);
  assert.ok(task && typeof task.then === 'function', 'positive messageSpeed must animate text');
  await task;

  // 5 plain chars + 1 atomic emoji token = 6 glyph steps (NOT 3 segments or 1 run!)
  assert.equal(fakePlayer.pageCharacters, 6);
  assert.equal(reveals[0]?.kind, 'first');
  assert.equal(reveals[0]?.text, 'あ');
  assert.ok(delays.length >= 5, `expected >= 5 per-character delays, got ${delays.length}`);
  // Emoji token '＃Ａ０' must appear whole in a single step, never split as '＃' / '＃Ａ'.
  for (const step of reveals) {
    assert.ok(
      !step.text.endsWith('＃') && !step.text.endsWith('＃Ａ'),
      `emoji token must not split mid-reveal: ${JSON.stringify(step.text)}`,
    );
  }
  assert.equal(reveals.at(-1)?.text, line);
});

test('player.print respects messageSpeed=0 and messageNowait=true as instant', () => {
  const appended = [];
  const fakePlayer = Object.create(SiglusPlayer.prototype);
  fakePlayer.pageCharacters = 0;
  fakePlayer.speed = -1;
  fakePlayer.playback = {messageSpeed: 0, messageNowait: false};
  fakePlayer.scriptMessageNowait = false;
  fakePlayer.skip = false;
  fakePlayer.readSkipEnabled = false;
  fakePlayer.revealWholePage = false;
  fakePlayer.msgAsyncMode = false;
  fakePlayer.msgAsyncMode377 = false;
  fakePlayer.display = {
    append(text) {
      appended.push(text);
    },
  };

  assert.equal(fakePlayer.print('テスト文字列'), undefined);
  assert.deepEqual(appended, ['テスト文字列']);
  assert.equal(fakePlayer.pageCharacters, 6);

  fakePlayer.playback = {messageSpeed: 80, messageNowait: true};
  assert.equal(fakePlayer.print('即表示'), undefined);
  assert.deepEqual(appended, ['テスト文字列', '即表示']);
});

test('2-arg, 3-arg, and named-start tr_eve / x_eve / scale_x_eve animate smoothly on WebGL2 & DOM', async () => {
  let presenterTime = 10_000;
  const state = {
    frameActions: new Map(),
    frameActionCounters: new Map(),
    display: {presenterNow: () => presenterTime},
    renderObjects: async () => {},
    delay: async () => 0,
  };
  const object = {
    name: 'ch_sprite',
    visible: true,
    pattern: 0,
    x: 100,
    y: 50,
    transparency: 0,
    scale: [500, 1000],
    frames: [makeImageGraphic(200, 400)],
  };

  // 2-arg tr_eve.set(255, 400) — previously bypassed opacity & snapped to 255 in WebGL2!
  const r1 = await siglusObjectIntEventCommand(state, {
    object,
    command: 72,
    index: 1,
    path: [38, 0, 1, 72, 0],
    args: [255, 400],
    named: [],
    scene: 'test',
  });
  assert.equal(r1, 0);
  // 2-arg x_eve.set(500, 400)
  const r2 = await siglusObjectIntEventCommand(state, {
    object,
    command: 51,
    index: 1,
    path: [38, 0, 1, 51, 0],
    args: [500, 400],
    named: [],
    scene: 'test',
  });
  assert.equal(r2, 0);
  // 3-arg named-start scale_x_eve.set(1000, 400, start=200)
  const r3 = await siglusObjectIntEventCommand(state, {
    object,
    command: 67,
    index: 1,
    path: [38, 0, 1, 67, 0],
    args: [1000, 400, 200],
    named: [0],
    scene: 'test',
  });
  assert.equal(r3, 0);

  const q0 = evaluateSiglusObjectFrame(object, 10_000, {width: 1280, height: 720});
  assert.equal(q0.alphaByte, 0, 'tr_eve starts at 0, not snapped to 255');
  assert.equal(q0.x, 100, 'x_eve starts at 100');
  assert.equal(q0.scale[0], 200, 'named start=200 overrides base scaleX');

  const qMid = evaluateSiglusObjectFrame(object, 10_200, {width: 1280, height: 720});
  assert.ok(qMid.alphaByte > 100 && qMid.alphaByte < 160, `mid alpha=${qMid.alphaByte}`);
  assert.ok(qMid.x > 250 && qMid.x < 350, `mid x=${qMid.x}`);
  assert.ok(qMid.scale[0] > 500 && qMid.scale[0] < 700, `mid scaleX=${qMid.scale[0]}`);

  const qEnd = evaluateSiglusObjectFrame(object, 10_400, {width: 1280, height: 720});
  assert.equal(qEnd.alphaByte, 255);
  assert.equal(qEnd.x, 500);
  assert.equal(qEnd.scale[0], 1000);
});

test('mode-0 ch:72 intEvent without object.opacity still animates in WebGL2 & DOM', async () => {
  const now = performance.now();
  const object = {
    name: 'fade_sprite',
    visible: true,
    pattern: 0,
    x: 0,
    y: 0,
    transparency: 0,
    frames: [makeImageGraphic(100, 100)],
  };
  await siglusRunObjectIntEvent(
    {
      frameActions: new Map(),
      frameActionCounters: new Map(),
      display: {presenterNow: () => now},
      renderObjects: async () => {},
      delay: async () => 0,
    },
    object,
    'ch:72',
    0,
    [255, 500],
    () => object.transparency,
    (v) => {
      object.transparency = v;
    },
  );
  assert.equal(object.opacity, undefined);
  assert.equal(object.transparency, 255);
  const qStart = evaluateSiglusObjectFrame(object, now, {width: 1280, height: 720});
  const qMid = evaluateSiglusObjectFrame(object, now + 250, {width: 1280, height: 720});
  assert.equal(qStart.alphaByte, 0);
  assert.ok(qMid.alphaByte > 100 && qMid.alphaByte < 160, `mid alpha=${qMid.alphaByte}`);

  // DOM opacity path must also schedule a WAAPI animation instead of snapping.
  const calls = [];
  const styleMap = new Map();
  const fakeEl = {
    style: {
      setProperty(k, v) {
        styleMap.set(k, v);
      },
    },
    animate(keyframes, timing) {
      const anim = {keyframes, timing, currentTime: 0};
      calls.push(anim);
      return anim;
    },
  };
  siglusApplyObjectOpacity({}, fakeEl, object, true, 'opacity');
  assert.equal(calls.length, 1, 'DOM opacity must animate mode-0 ch:72');
  assert.deepEqual(calls[0].keyframes.opacity, ['0', '1']);
});

test('stage animations started after a modal pause stay in lockstep with presenterNow', async () => {
  let rawNow = 5_000;
  const webglState = {webglNow: () => rawNow};
  // Pause in Settings for 15 seconds, then resume!
  siglusSetWebGlScenePaused(webglState, true);
  rawNow = 20_000;
  siglusSetWebGlScenePaused(webglState, false);
  assert.equal(siglusWebGlAdjustedNow(webglState), 5_000);

  const playerState = {
    frameActions: new Map(),
    frameActionCounters: new Map(),
    display: {presenterNow: () => siglusWebGlAdjustedNow(webglState)},
    renderObjects: async () => {},
    delay: async () => 0,
  };
  const object = {
    name: 'post_settings_sprite',
    visible: true,
    pattern: 0,
    x: 0,
    y: 0,
    transparency: 0,
    frames: [makeImageGraphic(200, 300)],
  };

  const r = await siglusObjectIntEventCommand(playerState, {
    object,
    command: 72,
    index: 1,
    path: [38, 0, 2, 72, 0],
    args: [255, 400, 0, 0],
    named: [],
    scene: 'test',
  });
  assert.equal(r, 0);

  // Immediately after starting: elapsed = 0 -> alpha = 0
  const q0 = evaluateSiglusObjectFrame(object, siglusWebGlAdjustedNow(webglState), {
    width: 1280,
    height: 720,
  });
  assert.equal(q0.alphaByte, 0);

  // 200ms later in real time: presenterNow advances 200ms -> alpha ~ 127 (NOT stuck at 0!)
  rawNow += 200;
  const qMid = evaluateSiglusObjectFrame(object, siglusWebGlAdjustedNow(webglState), {
    width: 1280,
    height: 720,
  });
  assert.ok(qMid.alphaByte > 115 && qMid.alphaByte < 140, `mid alpha=${qMid.alphaByte}`);

  // 200ms more: animation reaches 255
  rawNow += 200;
  const qEnd = evaluateSiglusObjectFrame(object, siglusWebGlAdjustedNow(webglState), {
    width: 1280,
    height: 720,
  });
  assert.equal(qEnd.alphaByte, 255);
});

test('continuous frame predicate keeps rAF alive for animated parent containers and scale-from-0 sprites', () => {
  const now = 1_000;
  // Composite character sprite: parent container has no own frames, child has body sprite.
  const child = {
    name: 'body',
    visible: true,
    pattern: 0,
    x: 0,
    y: 0,
    frames: [makeImageGraphic(300, 600)],
  };
  const parent = {
    name: '',
    visible: true,
    pattern: 0,
    x: 200,
    y: 0,
    frames: [],
    children: new Map([[0, child]]),
    intEvents: new Map([
      [
        'ch:51',
        {
          mode: 0,
          from: 0,
          target: 200,
          duration: 500,
          delay: 0,
          easing: 0,
          started: now,
          endAt: now + 500,
          anchored: true,
        },
      ],
    ]),
  };
  const containerReasons = siglusSceneContinuousFrameReasons([parent], undefined, now + 100, {
    width: 1280,
    height: 720,
  });
  assert.ok(
    containerReasons.includes('intEvents'),
    `animated parent container must keep rAF alive, got ${JSON.stringify(containerReasons)}`,
  );

  // Sprite scaling up from scaleX=0 -> 1000
  const zeroScaleSprite = {
    name: 'pop_in',
    visible: true,
    pattern: 0,
    x: 400,
    y: 300,
    scale: [1000, 1000],
    frames: [makeImageGraphic(100, 100)],
    intEvents: new Map([
      [
        'ch:67',
        {
          mode: 0,
          from: 0,
          target: 1000,
          duration: 400,
          delay: 0,
          easing: 0,
          started: now,
          endAt: now + 400,
          anchored: true,
        },
      ],
    ]),
  };
  const scaleReasons = siglusSceneContinuousFrameReasons([zeroScaleSprite], undefined, now, {
    width: 1280,
    height: 720,
  });
  assert.ok(
    scaleReasons.includes('intEvents'),
    `scale-from-0 sprite must keep rAF alive, got ${JSON.stringify(scaleReasons)}`,
  );
});
