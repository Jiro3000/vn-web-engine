import {parseMwndAnimation, type MwndAnimation} from './mwnd.js';
import {configIntPrefix} from './syscom-state.js';

/**
 * Plain-object state for the message-window playback flow helpers extracted
 * from player.ts. Every field is optional so prototype-stubbed players and
 * literal `.call(plainObj)` states keep working; option reads fall back to
 * the `options` map / Gameexe `CONFIG.*.ONOFF` keys exactly like
 * `SiglusPlayer.systemOption` (1.1.141.3 0x699d00 / 0x6198b0).
 */
export interface SiglusMwndFlowState {
  game?: {config?: ReadonlyMap<string, string>};
  display?: {messageWindow?: number};
  playback?: {
    messageSpeed?: number;
    messageNowait?: boolean;
    autoCharacterWait?: number;
    autoMinimumWait?: number;
  };
  options?: ReadonlyMap<string, boolean>;
  systemOption?: (option: string) => boolean;
  // Skip / read-skip gating (native script player object).
  historyOpen?: boolean;
  skipAllowed?: boolean;
  skip?: boolean;
  readSkipEnabled?: boolean;
  systemSkipDisabled?: boolean;
  skipTriggerFired?: boolean;
  skipUnreadOverride?: boolean;
  // Message-clear / voice-stop state.
  msgAsyncMode?: boolean;
  msgAsyncModeOnce?: boolean;
  msgAsyncMode377?: boolean;
  autoModeMojiCnt?: number;
  voiceAutoWaitBypassWindow?: number;
  lastKoeNo?: number;
  lastKoeChar?: number;
  scriptKoeDontStopOn?: boolean;
  scriptKoeDontStopOff?: boolean;
  // Message-window animation gating.
  skipping?: boolean;
  scriptMwndOpenAnimeForce?: boolean;
  scriptMessageAnimationsDisabled?: boolean;
  messageOpenAnimations?: ReadonlyMap<number, {type?: number; time?: number}>;
  messageCloseAnimations?: ReadonlyMap<number, {type?: number; time?: number}>;
  // Auto-mode wait state.
  autoEnabled?: boolean;
  scriptAutoMode?: boolean;
  scriptAutoModeMojiWait?: number;
  scriptAutoModeMinWait?: number;
  pageCharacters?: number;
  userMessageHidden?: boolean;
  // Character reveal state.
  speed?: number;
  scriptMessageNowait?: boolean;
  // Page-control visibility.
  messageButtonsEnabled?: boolean;
}

const EMPTY_CONFIG: ReadonlyMap<string, string> = new Map();

function systemOptionFor(state: SiglusMwndFlowState, option: string): boolean {
  if (typeof state.systemOption === 'function') return state.systemOption(option);
  // Matches SiglusPlayer.systemOption: a stored runtime boolean wins as-is,
  // otherwise the Gameexe CONFIG.<NAME>.ONOFF byte is setne(%d) (1.1.141.3
  // loader, e.g. KOE_DONT_STOP at 0x69b54b), so any nonzero value is on.
  const stored = state.options?.get(option);
  if (stored !== undefined) return stored;
  const configKey = 'CONFIG.' + option.replace(/_ONOFF$/, '.ONOFF');
  return (
    configIntPrefix(
      state.game?.config?.get(configKey) ?? state.game?.config?.get('CONFIG.' + option),
      0,
    ) !== 0
  );
}

/**
 * Native 1.1.141.3 0x62f0a0 (`tnm_is_skipping`): history-open (+0x168 at
 * 0x62f0a5) blocks all skipping, ctrl_disable (+0x351 at 0x62f0b4) blocks
 * all skipping, physical skip (+0xcd at 0x62f0c2) and the read-skip byte
 * (+0xce at 0x62f0cb) bypass skip_disable (+0x350 at 0x62f0d4), which in
 * turn blocks the fired skip trigger (+0x1a5 at 0x62f0e0); otherwise the
 * raw read-skip byte (0x62f0ec) is returned. Reads only raw fields (never
 * `state.skipping`) so the player getter can delegate without recursing.
 */
export function siglusMessageSkipping(state: SiglusMwndFlowState): boolean {
  if (state.historyOpen) return false;
  if (!state.skipAllowed) return false;
  if (state.skip || state.readSkipEnabled) return true;
  if (state.systemSkipDisabled) return false;
  if (state.skipTriggerFired) return true;
  return Boolean(state.readSkipEnabled);
}

/**
 * Native 1.1.141.3 0x62f000 (script `is_skipping`, 64.18): history-open
 * (+0x168 at 0x62f005) -> 0, ctrl_disable (+0x351 at 0x62f013) -> 0,
 * physical skip (+0xcd at 0x62f022) -> 1, skip_disable (+0x350 at 0x62f02b)
 * -> 0 (the read-skip byte does NOT bypass it here, unlike 0x62f0a0),
 * trigger fired (+0x1a5 at 0x62f037) -> 1, else the raw read-skip byte
 * (0x62f043).
 */
export function siglusScriptIsSkipping(state: SiglusMwndFlowState): boolean {
  if (state.historyOpen) return false;
  if (!state.skipAllowed) return false;
  if (state.skip) return true;
  if (state.systemSkipDisabled) return false;
  if (state.skipTriggerFired) return true;
  return Boolean(state.readSkipEnabled);
}

function skippingNow(state: SiglusMwndFlowState): boolean {
  return typeof state.skipping === 'boolean' ? state.skipping : siglusMessageSkipping(state);
}

/** Effective unread-skip permission: script override (+0x354) wins over CONFIG.SKIP_UNREAD_MESSAGE_ONOFF. */
export function siglusMessageSkipUnread(state: SiglusMwndFlowState): boolean {
  return state.skipUnreadOverride ?? systemOptionFor(state, 'SKIP_UNREAD_MESSAGE_ONOFF');
}

/** Page entry disables read-skip unless the page was already read or unread pages may be skipped. */
export function siglusShouldDisableReadSkip(
  pageAlreadyRead: boolean,
  skipUnread: boolean,
): boolean {
  return !pageAlreadyRead && !skipUnread;
}

/**
 * Native 1.1.141.3 0x55424e message clear: resets the fired skip trigger
 * (+0x1a5 at 0x554294), clears the MWND async byte at +0x377 unconditionally
 * (0x55427d; 1.1.137.0 0x651088, 1.1.80.8 0x57e708 at +0x347), clears the
 * one-shot async word at +0x375 only when the once flag (+0x376 at 0x554276)
 * is set (0x554286), and zeroes the auto-mode character count (+0x360 at
 * 0x5542f4).
 */
export function clearSiglusMessageWaitState(state: SiglusMwndFlowState, window: number): void {
  state.skipTriggerFired = false;
  if (state.msgAsyncMode377) state.msgAsyncMode377 = false;
  if (state.msgAsyncModeOnce) {
    state.msgAsyncMode = false;
    state.msgAsyncModeOnce = false;
  }
  state.autoModeMojiCnt = 0;
  if (state.voiceAutoWaitBypassWindow === window) state.voiceAutoWaitBypassWindow = undefined;
  // 1.1.141.3 0x5542e0/0x5542ea: clear latest replayable koe (+0x338/+0x33c) on message clear.
  state.lastKoeNo = -1;
  state.lastKoeChar = -1;
}

/**
 * Native 1.1.141.3 0x55429b..0x5542c9: stop voice (100ms fade via 0x612760
 * at 0x5542c9) unless script_koe_dont_stop_on (+0x379 at 0x55429b), or when
 * script_koe_dont_stop_off (+0x37a at 0x5542a4) overrides the config flag
 * KOE_DONT_STOP_ONOFF (+0x199 at 0x5542b2).
 */
export function shouldStopSiglusVoiceOnClear(state: SiglusMwndFlowState): boolean {
  return (
    !state.scriptKoeDontStopOn &&
    (state.scriptKoeDontStopOff || !systemOptionFor(state, 'KOE_DONT_STOP_ONOFF'))
  );
}

/**
 * Resolves the MWND open/close animation: instant while skipping, or when
 * script/config message animations are disabled — except a forced open
 * animation (scriptMwndOpenAnimeForce), which plays even when disabled.
 */
export function siglusMessageAnimation(
  state: SiglusMwndFlowState,
  kind: 'open' | 'close',
  index?: number,
): MwndAnimation {
  const idx = index ?? state.display?.messageWindow ?? 0;
  const forceOpen = kind === 'open' && state.scriptMwndOpenAnimeForce;
  if (
    skippingNow(state) ||
    (!forceOpen &&
      (state.scriptMessageAnimationsDisabled || systemOptionFor(state, 'NO_MWND_ANIME_ONOFF')))
  ) {
    return {type: 0, time: 0};
  }
  const override =
    kind === 'open'
      ? state.messageOpenAnimations?.get(idx)
      : state.messageCloseAnimations?.get(idx);
  return parseMwndAnimation(state.game?.config ?? EMPTY_CONFIG, idx, kind, override);
}

/** Native 1.1.141.3 0x62f100: script auto mode (+0x355) or the user auto toggle (+0x141). */
export function siglusAutoModeEnabled(state: SiglusMwndFlowState): boolean {
  return Boolean(state.autoEnabled || state.scriptAutoMode);
}

/**
 * Native 1.1.141.3 0x62f130: while script auto mode (+0x355) is active, a
 * non-negative script override (+0x358, jns at 0x62f146) wins; otherwise
 * the configured per-character wait (+0x144 at 0x62f14d).
 */
export function siglusAutoCharacterWait(state: SiglusMwndFlowState): number {
  if (state.scriptAutoMode && (state.scriptAutoModeMojiWait ?? -1) >= 0)
    return state.scriptAutoModeMojiWait!;
  return state.playback?.autoCharacterWait ?? 0;
}

/**
 * Native 1.1.141.3 0x62f160: while script auto mode (+0x355) is active, a
 * non-negative script minimum (+0x35c, jns at 0x62f176) wins; otherwise
 * the configured minimum wait (+0x148 at 0x62f17d).
 */
export function siglusAutoMinimumWait(state: SiglusMwndFlowState): number {
  if (state.scriptAutoMode && (state.scriptAutoModeMinWait ?? -1) >= 0)
    return state.scriptAutoModeMinWait!;
  return state.playback?.autoMinimumWait ?? 0;
}

/**
 * Native 1.1.141.3 0x67db1f..0x67db42: the script character count (+0x360)
 * is used only when strictly positive (`test edi,edi` / `jle` at
 * 0x67db21); zero or negative falls back to this page's character delta.
 */
export function siglusAutoModeChars(state: SiglusMwndFlowState): number {
  const cnt = state.autoModeMojiCnt ?? 0;
  return cnt > 0 ? cnt : (state.pageCharacters ?? 0);
}

/**
 * Native 1.1.141.3 0x67db23..0x67db26: auto wait =
 * `imul(charWait, chars) + minWait` in signed 32-bit, so absurd script
 * counts wrap exactly like the native `imul`/`lea` pair.
 */
export function siglusAutoModeWaitMs(state: SiglusMwndFlowState): number {
  return (
    (Math.imul(siglusAutoCharacterWait(state), siglusAutoModeChars(state)) +
      siglusAutoMinimumWait(state)) |
    0
  );
}

/**
 * Native 1.1.141.3 0x67daec: after active voice ends, the auto timer
 * compares against the raw configured minimum (+0x148) — NOT the
 * script-aware getter at 0x62f160 used by the formula branch (0x67db1a).
 */
export function siglusAutoModeVoiceWaitMs(state: SiglusMwndFlowState): number {
  return state.playback?.autoMinimumWait ?? 0;
}

/**
 * Effective reveal interval: a script override other than -1 wins;
 * otherwise the configured nowait byte (+0x140, setter at 0x56cbb5) means
 * instant, else the configured message speed (+0x13c, setter at 0x56cb6a).
 */
export function siglusMessageRevealSpeed(state: SiglusMwndFlowState): number {
  const override = state.speed ?? -1;
  if (override !== -1) return override;
  return state.playback?.messageNowait ? 0 : (state.playback?.messageSpeed ?? 0);
}

/** Instant (non-animated) reveal gate: script nowait, non-positive interval, empty text, skipping, or a whole-page reveal request. */
export function siglusMessageRevealInstant(
  scriptMessageNowait: boolean,
  speed: number,
  characterCount: number,
  skipping: boolean,
  revealWholePage: boolean,
): boolean {
  return Boolean(
    scriptMessageNowait || speed <= 0 || !characterCount || skipping || revealWholePage,
  );
}

/**
 * Characters visible `elapsedMs` into a reveal at `speed` ms/character:
 * the first glyph is immediate (count 1 at elapsed 0), then one glyph per
 * interval, capped at the segment length.
 */
export function siglusRevealVisibleCount(
  elapsedMs: number,
  speed: number,
  totalCharacters: number,
): number {
  if (!(speed > 0)) return Math.max(0, totalCharacters | 0);
  return Math.min(totalCharacters, 1 + Math.floor(elapsedMs / speed));
}

/** Milliseconds remaining before `basisCount` glyphs are due at `speed` ms/character. */
export function siglusRevealRemainingMs(
  basisCount: number,
  speed: number,
  elapsedMs: number,
): number {
  return Math.max(basisCount * speed - elapsedMs, 0);
}

/** True while a page wait is being fast-forwarded by read-skip (not physical Ctrl skip). */
export function siglusReadSkipping(state: SiglusMwndFlowState): boolean {
  return skippingNow(state) && Boolean(state.readSkipEnabled) && !state.skip;
}

/** Page controls stay visible only with buttons enabled and not (non-read) skipping. */
export function siglusPageControlsShown(
  state: SiglusMwndFlowState,
  readSkipping: boolean,
): boolean {
  return Boolean(state.messageButtonsEnabled) && (!skippingNow(state) || readSkipping);
}
