import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearSiglusMessageWaitState,
  shouldStopSiglusVoiceOnClear,
  siglusAutoCharacterWait,
  siglusAutoMinimumWait,
  siglusAutoModeChars,
  siglusAutoModeEnabled,
  siglusAutoModeVoiceWaitMs,
  siglusAutoModeWaitMs,
  siglusMessageAnimation,
  siglusMessageRevealInstant,
  siglusMessageRevealSpeed,
  siglusMessageSkipUnread,
  siglusMessageSkipping,
  siglusPageControlsShown,
  siglusReadSkipping,
  siglusRevealRemainingMs,
  siglusRevealVisibleCount,
  siglusScriptIsSkipping,
  siglusShouldDisableReadSkip,
} from '../dist/engines/siglus/mwnd-flow.js';
import {
  SiglusPlayer,
  clearSiglusMessageWaitState as playerClearSiglusMessageWaitState,
  shouldStopSiglusVoiceOnClear as playerShouldStopSiglusVoiceOnClear,
  siglusAutoCharacterWait as playerSiglusAutoCharacterWait,
  siglusAutoMinimumWait as playerSiglusAutoMinimumWait,
  siglusAutoModeChars as playerSiglusAutoModeChars,
  siglusAutoModeEnabled as playerSiglusAutoModeEnabled,
  siglusAutoModeVoiceWaitMs as playerSiglusAutoModeVoiceWaitMs,
  siglusAutoModeWaitMs as playerSiglusAutoModeWaitMs,
  siglusMessageAnimation as playerSiglusMessageAnimation,
  siglusMessageRevealInstant as playerSiglusMessageRevealInstant,
  siglusMessageRevealSpeed as playerSiglusMessageRevealSpeed,
  siglusMessageSkipUnread as playerSiglusMessageSkipUnread,
  siglusMessageSkipping as playerSiglusMessageSkipping,
  siglusPageControlsShown as playerSiglusPageControlsShown,
  siglusReadSkipping as playerSiglusReadSkipping,
  siglusRevealRemainingMs as playerSiglusRevealRemainingMs,
  siglusRevealVisibleCount as playerSiglusRevealVisibleCount,
  siglusScriptIsSkipping as playerSiglusScriptIsSkipping,
  siglusShouldDisableReadSkip as playerSiglusShouldDisableReadSkip,
} from '../dist/engines/siglus/player.js';

test('mwnd-flow: player.ts re-exports are the extracted functions', () => {
  assert.equal(playerClearSiglusMessageWaitState, clearSiglusMessageWaitState);
  assert.equal(playerShouldStopSiglusVoiceOnClear, shouldStopSiglusVoiceOnClear);
  assert.equal(playerSiglusMessageAnimation, siglusMessageAnimation);
  assert.equal(playerSiglusMessageSkipping, siglusMessageSkipping);
  assert.equal(playerSiglusScriptIsSkipping, siglusScriptIsSkipping);
  assert.equal(playerSiglusMessageSkipUnread, siglusMessageSkipUnread);
  assert.equal(playerSiglusShouldDisableReadSkip, siglusShouldDisableReadSkip);
  assert.equal(playerSiglusAutoModeEnabled, siglusAutoModeEnabled);
  assert.equal(playerSiglusAutoCharacterWait, siglusAutoCharacterWait);
  assert.equal(playerSiglusAutoMinimumWait, siglusAutoMinimumWait);
  assert.equal(playerSiglusAutoModeChars, siglusAutoModeChars);
  assert.equal(playerSiglusAutoModeWaitMs, siglusAutoModeWaitMs);
  assert.equal(playerSiglusAutoModeVoiceWaitMs, siglusAutoModeVoiceWaitMs);
  assert.equal(playerSiglusMessageRevealSpeed, siglusMessageRevealSpeed);
  assert.equal(playerSiglusMessageRevealInstant, siglusMessageRevealInstant);
  assert.equal(playerSiglusRevealVisibleCount, siglusRevealVisibleCount);
  assert.equal(playerSiglusRevealRemainingMs, siglusRevealRemainingMs);
  assert.equal(playerSiglusReadSkipping, siglusReadSkipping);
  assert.equal(playerSiglusPageControlsShown, siglusPageControlsShown);
});

test('clearSiglusMessageWaitState: trigger/async-once/count/koe reset (0x55424e, 0x5542e0, 0x5542f4)', () => {
  const state = {
    skipTriggerFired: true,
    msgAsyncMode: true,
    msgAsyncModeOnce: true,
    autoModeMojiCnt: 12,
    voiceAutoWaitBypassWindow: 2,
    lastKoeNo: 500,
    lastKoeChar: 3,
  };
  clearSiglusMessageWaitState(state, 2);
  assert.deepEqual(state, {
    skipTriggerFired: false,
    msgAsyncMode: false,
    msgAsyncModeOnce: false,
    autoModeMojiCnt: 0,
    voiceAutoWaitBypassWindow: undefined,
    lastKoeNo: -1,
    lastKoeChar: -1,
  });

  // Persistent async mode survives when the once flag is not set (word clear gated at 0x554276).
  const persistent = {msgAsyncMode: true, msgAsyncModeOnce: false, voiceAutoWaitBypassWindow: 1};
  clearSiglusMessageWaitState(persistent, 0);
  assert.equal(persistent.msgAsyncMode, true);
  assert.equal(persistent.msgAsyncModeOnce, false);
  assert.equal(persistent.voiceAutoWaitBypassWindow, 1, 'non-matching bypass window is kept');
});

test('shouldStopSiglusVoiceOnClear: script dont-stop flags vs config (0x55429b..0x5542c9)', () => {
  const opt = (value) => ({systemOption: () => value});
  // Default: config allows stopping.
  assert.equal(shouldStopSiglusVoiceOnClear({...opt(false)}), true);
  assert.equal(shouldStopSiglusVoiceOnClear({...opt(true)}), false);
  // script_koe_dont_stop_on (+0x379) vetoes unconditionally.
  assert.equal(shouldStopSiglusVoiceOnClear({scriptKoeDontStopOn: true, ...opt(false)}), false);
  assert.equal(shouldStopSiglusVoiceOnClear({scriptKoeDontStopOn: true, ...opt(true)}), false);
  // script_koe_dont_stop_off (+0x37a) overrides a config keep-voice setting.
  assert.equal(shouldStopSiglusVoiceOnClear({scriptKoeDontStopOff: true, ...opt(true)}), true);
  // Gameexe fallback when no systemOption callback is present.
  const cfg = (v) => ({game: {config: new Map([['CONFIG.KOE_DONT_STOP.ONOFF', v]])}});
  assert.equal(shouldStopSiglusVoiceOnClear({...cfg('1')}), false);
  assert.equal(shouldStopSiglusVoiceOnClear({...cfg('0')}), true);
  // Runtime options map wins over Gameexe absence.
  assert.equal(
    shouldStopSiglusVoiceOnClear({options: new Map([['KOE_DONT_STOP_ONOFF', true]])}),
    false,
  );
});

test('siglusMessageAnimation: skipping/disabled/forced-open gates and config+override values', () => {
  const config = new Map([
    ['MWND.000.OPEN_ANIME_TYPE', '2'],
    ['MWND.000.OPEN_ANIME_TIME', '240'],
    ['MWND.000.CLOSE_ANIME_TYPE', '1'],
    ['MWND.000.CLOSE_ANIME_TIME', '180'],
  ]);
  const base = {game: {config}, display: {messageWindow: 0}};
  assert.deepEqual(siglusMessageAnimation({...base}, 'open'), {type: 2, time: 240});
  assert.deepEqual(siglusMessageAnimation({...base}, 'close'), {type: 1, time: 180});
  // Skipping forces instant animation (plain boolean field and computed fields).
  assert.deepEqual(siglusMessageAnimation({...base, skipping: true}, 'open'), {type: 0, time: 0});
  assert.deepEqual(siglusMessageAnimation({...base, skipAllowed: true, skip: true}, 'open'), {
    type: 0,
    time: 0,
  });
  // Script-disabled animations are instant, except a forced open.
  const disabled = {...base, scriptMessageAnimationsDisabled: true};
  assert.deepEqual(siglusMessageAnimation({...disabled}, 'open'), {type: 0, time: 0});
  assert.deepEqual(
    siglusMessageAnimation({...disabled, scriptMwndOpenAnimeForce: true}, 'open'),
    {type: 2, time: 240},
    'forced open plays even when animations are disabled',
  );
  assert.deepEqual(
    siglusMessageAnimation({...disabled, scriptMwndOpenAnimeForce: true, skipping: true}, 'open'),
    {type: 0, time: 0},
    'forced open does not override skipping',
  );
  // Runtime override wins over Gameexe config.
  const overridden = {
    ...base,
    messageOpenAnimations: new Map([[0, {type: 5, time: 60}]]),
  };
  assert.deepEqual(siglusMessageAnimation(overridden, 'open'), {type: 5, time: 60});
  assert.deepEqual(siglusMessageAnimation({...overridden}, 'close'), {type: 1, time: 180});
});

test('siglusMessageSkipping (0x62f0a0): history/ctrl gates, read-skip bypass, trigger vs skip-disable', () => {
  const on = {
    skipAllowed: true,
    skip: false,
    readSkipEnabled: false,
    systemSkipDisabled: false,
    skipTriggerFired: false,
    historyOpen: false,
  };
  assert.equal(siglusMessageSkipping({...on}), false);
  assert.equal(
    siglusMessageSkipping({...on, historyOpen: true, skip: true}),
    false,
    'history-open blocks all (0x62f0a5)',
  );
  assert.equal(
    siglusMessageSkipping({...on, skipAllowed: false, skip: true}),
    false,
    'ctrl-disable blocks all (0x62f0b4)',
  );
  assert.equal(
    siglusMessageSkipping({...on, skip: true, systemSkipDisabled: true}),
    true,
    'Ctrl bypasses skip-disable (0x62f0c2)',
  );
  assert.equal(
    siglusMessageSkipping({...on, readSkipEnabled: true, systemSkipDisabled: true}),
    true,
    'read-skip bypasses skip-disable (0x62f0cb)',
  );
  assert.equal(
    siglusMessageSkipping({...on, skipTriggerFired: true}),
    true,
    'fired trigger skips (0x62f0e0)',
  );
  assert.equal(
    siglusMessageSkipping({...on, skipTriggerFired: true, systemSkipDisabled: true}),
    false,
    'skip-disable blocks trigger (0x62f0d4)',
  );
});

test('siglusScriptIsSkipping (0x62f000): script query does not let read-skip bypass skip-disable', () => {
  const on = {
    skipAllowed: true,
    skip: false,
    readSkipEnabled: false,
    systemSkipDisabled: false,
    skipTriggerFired: false,
    historyOpen: false,
  };
  assert.equal(siglusScriptIsSkipping({...on, historyOpen: true, skip: true}), false);
  assert.equal(siglusScriptIsSkipping({...on, skipAllowed: false, skip: true}), false);
  assert.equal(
    siglusScriptIsSkipping({...on, skip: true, systemSkipDisabled: true}),
    true,
    'Ctrl still bypasses (0x62f022)',
  );
  assert.equal(
    siglusScriptIsSkipping({...on, readSkipEnabled: true, systemSkipDisabled: true}),
    false,
    'read-skip blocked by skip-disable (0x62f02b)',
  );
  assert.equal(
    siglusScriptIsSkipping({...on, readSkipEnabled: true}),
    true,
    'raw read-skip byte fallback (0x62f043)',
  );
  assert.equal(siglusScriptIsSkipping({...on, skipTriggerFired: true}), true);
  assert.equal(siglusScriptIsSkipping({...on}), false);
});

test('siglusMessageSkipUnread + siglusShouldDisableReadSkip: unread-skip gating', () => {
  assert.equal(
    siglusMessageSkipUnread({skipUnreadOverride: false, systemOption: () => true}),
    false,
    'override wins',
  );
  assert.equal(
    siglusMessageSkipUnread({skipUnreadOverride: true, systemOption: () => false}),
    true,
  );
  assert.equal(siglusMessageSkipUnread({systemOption: () => true}), true);
  assert.equal(
    siglusMessageSkipUnread({game: {config: new Map([['CONFIG.SKIP_UNREAD_MESSAGE.ONOFF', '1']])}}),
    true,
  );
  assert.equal(siglusShouldDisableReadSkip(false, false), true);
  assert.equal(siglusShouldDisableReadSkip(true, false), false);
  assert.equal(siglusShouldDisableReadSkip(false, true), false);
  assert.equal(siglusShouldDisableReadSkip(true, true), false);
});

test('auto-mode getters (0x62f100/0x62f130/0x62f160): script overrides only while script auto is active', () => {
  const playback = {autoCharacterWait: 70, autoMinimumWait: 300};
  assert.equal(siglusAutoModeEnabled({}), false);
  assert.equal(siglusAutoModeEnabled({autoEnabled: true}), true);
  assert.equal(siglusAutoModeEnabled({scriptAutoMode: true}), true);
  // Script overrides ignored while 64.0 (+0x355) is inactive.
  assert.equal(
    siglusAutoCharacterWait({playback, scriptAutoMode: false, scriptAutoModeMojiWait: 45}),
    70,
  );
  assert.equal(
    siglusAutoMinimumWait({playback, scriptAutoMode: false, scriptAutoModeMinWait: 800}),
    300,
  );
  // Negative script overrides fall back to playback (jns at 0x62f146/0x62f176).
  assert.equal(
    siglusAutoCharacterWait({playback, scriptAutoMode: true, scriptAutoModeMojiWait: -1}),
    70,
  );
  assert.equal(
    siglusAutoCharacterWait({playback, scriptAutoMode: true, scriptAutoModeMojiWait: 45}),
    45,
  );
  assert.equal(
    siglusAutoMinimumWait({playback, scriptAutoMode: true, scriptAutoModeMinWait: 800}),
    800,
  );
  assert.equal(
    siglusAutoMinimumWait({playback, scriptAutoMode: true, scriptAutoModeMinWait: 0}),
    0,
  );
});

test('auto-mode wait formula (0x67db21 imul/lea): positive count only, int32 wrap, voice-end raw minimum (0x67daec)', () => {
  const playback = {autoCharacterWait: 70, autoMinimumWait: 300};
  assert.equal(siglusAutoModeChars({autoModeMojiCnt: 12, pageCharacters: 30}), 12);
  assert.equal(siglusAutoModeChars({autoModeMojiCnt: 0, pageCharacters: 30}), 30);
  assert.equal(
    siglusAutoModeChars({autoModeMojiCnt: -5, pageCharacters: 30}),
    30,
    'negative count falls back to page delta (jle at 0x67db21), not the JS || result',
  );
  assert.equal(
    siglusAutoModeWaitMs({playback, autoModeMojiCnt: 12, pageCharacters: 30}),
    300 + 70 * 12,
  );
  assert.equal(
    siglusAutoModeWaitMs({playback, autoModeMojiCnt: -5, pageCharacters: 30}),
    300 + 70 * 30,
  );
  assert.equal(
    siglusAutoModeWaitMs({
      playback: {autoCharacterWait: 500, autoMinimumWait: 300},
      autoModeMojiCnt: 5000000,
    }),
    -1794966996,
    'imul wraps signed 32-bit like 0x67db23',
  );
  // Voice-end timer ignores the script minimum override (raw +0x148 at 0x67daec).
  const scripted = {
    playback,
    scriptAutoMode: true,
    scriptAutoModeMinWait: 9999,
    scriptAutoModeMojiWait: 45,
    autoModeMojiCnt: 10,
    pageCharacters: 10,
  };
  assert.equal(siglusAutoMinimumWait(scripted), 9999, 'formula branch uses the getter (0x62f160)');
  assert.equal(siglusAutoModeWaitMs(scripted), 9999 + 45 * 10);
  assert.equal(
    siglusAutoModeVoiceWaitMs(scripted),
    300,
    'voice-end branch uses raw config minimum',
  );
});

test('character reveal timing: speed resolution (0x56cb6a/0x56cbb5), instant gate, visible count, remaining', () => {
  const playback = {messageSpeed: 20, messageNowait: false};
  assert.equal(siglusMessageRevealSpeed({playback, speed: -1}), 20);
  assert.equal(
    siglusMessageRevealSpeed({playback: {...playback, messageNowait: true}, speed: -1}),
    0,
  );
  assert.equal(
    siglusMessageRevealSpeed({playback, speed: 7}),
    7,
    'script override wins over config',
  );
  assert.equal(siglusMessageRevealSpeed({playback, speed: 0}), 0);
  assert.equal(siglusMessageRevealSpeed({playback}), 20, 'missing override defers to config');

  assert.equal(siglusMessageRevealInstant(false, 20, 5, false, false), false);
  assert.equal(siglusMessageRevealInstant(true, 20, 5, false, false), true);
  assert.equal(siglusMessageRevealInstant(false, 0, 5, false, false), true);
  assert.equal(siglusMessageRevealInstant(false, 20, 0, false, false), true);
  assert.equal(siglusMessageRevealInstant(false, 20, 5, true, false), true);
  assert.equal(siglusMessageRevealInstant(false, 20, 5, false, true), true);

  assert.equal(siglusRevealVisibleCount(0, 20, 10), 1, 'first glyph immediate');
  assert.equal(siglusRevealVisibleCount(19, 20, 10), 1);
  assert.equal(siglusRevealVisibleCount(20, 20, 10), 2);
  assert.equal(siglusRevealVisibleCount(100, 20, 10), 6);
  assert.equal(siglusRevealVisibleCount(100000, 20, 10), 10, 'capped at segment length');
  assert.equal(siglusRevealVisibleCount(50, 0, 10), 10, 'non-positive speed shows all');

  assert.equal(siglusRevealRemainingMs(3, 20, 25), 35);
  assert.equal(siglusRevealRemainingMs(3, 20, 60), 0);
  assert.equal(siglusRevealRemainingMs(1, 20, 0), 20);
});

test('page control state: read-skip page keep-alive and control visibility gate', () => {
  assert.equal(siglusReadSkipping({skipping: true, readSkipEnabled: true, skip: false}), true);
  assert.equal(
    siglusReadSkipping({skipping: true, readSkipEnabled: true, skip: true}),
    false,
    'physical Ctrl skip hides controls',
  );
  assert.equal(siglusReadSkipping({skipping: true, readSkipEnabled: false, skip: false}), false);
  assert.equal(siglusReadSkipping({skipping: false, readSkipEnabled: true, skip: false}), false);
  // Computed from raw fields when no plain `skipping` boolean is present.
  assert.equal(
    siglusReadSkipping({
      skipAllowed: true,
      readSkipEnabled: true,
      skip: false,
      systemSkipDisabled: false,
      skipTriggerFired: false,
    }),
    true,
  );

  const shown = (overrides, readSkipping) =>
    siglusPageControlsShown(
      {messageButtonsEnabled: true, skipping: false, ...overrides},
      readSkipping,
    );
  assert.equal(shown({}, false), true);
  assert.equal(shown({messageButtonsEnabled: false}, false), false);
  assert.equal(shown({skipping: true}, false), false);
  assert.equal(shown({skipping: true}, true), true, 'read-skip keeps controls visible');
});

test('player integration: skipping getter history gate, 64.18 query, and plain-object mwnd clear via .call', async () => {
  const player = Object.assign(Object.create(SiglusPlayer.prototype), {
    skipAllowed: true,
    skip: true,
    readSkipEnabled: false,
    systemSkipDisabled: false,
    skipTriggerFired: false,
    historyOpen: false,
  });
  assert.equal(player.skipping, true);
  player.historyOpen = true;
  assert.equal(player.skipping, false, 'internal skipping honors history-open gate (0x62f0a5)');
  assert.equal(
    await player.command({path: [64, 18], args: [], named: [], scene: 'main', line: 1}),
    0,
  );
  player.historyOpen = false;
  assert.equal(
    await player.command({path: [64, 18], args: [], named: [], scene: 'main', line: 1}),
    1,
  );

  // Literal plain-object .call: the mwnd clear handler must not depend on
  // prototype helper methods such as this.clearMessageWaitState().
  const stops = [];
  const plain = {
    stagePath: (path) => path,
    messageFaces: new Map(),
    display: {messageWindow: 0, clearText() {}},
    pageVoices: [{id: 1}],
    pendingText: true,
    skipTriggerFired: true,
    msgAsyncMode: true,
    msgAsyncModeOnce: true,
    autoModeMojiCnt: 9,
    lastKoeNo: 42,
    lastKoeChar: 1,
    scriptKoeDontStopOn: false,
    scriptKoeDontStopOff: false,
    systemOption: () => false,
    audio: {stop: (...args) => stops.push(args)},
  };
  await SiglusPlayer.prototype.command.call(plain, {
    path: [38, 3, -1, 0, 3],
    args: [],
    named: [],
    scene: 'main',
    line: 1,
  });
  assert.equal(plain.skipTriggerFired, false);
  assert.equal(plain.msgAsyncMode, false);
  assert.equal(plain.msgAsyncModeOnce, false);
  assert.equal(plain.autoModeMojiCnt, 0);
  assert.equal(plain.lastKoeNo, -1);
  assert.deepEqual(stops, [['voice', 100]]);
});
