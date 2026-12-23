import type {IndexedDbStore} from '../../platform/store.js';
import {siglusGameNow, siglusRealNow, type SiglusClockState} from './clock.js';
import type {WindowsMessageBoxHost} from '../../platform/windows-message-box.js';
import type {WindowsShellExecuteHost} from '../../platform/windows-process.js';
import type {BrowserFullscreenMoviePlayer} from '../../video/fullscreen-movie.js';
import {playSiglusBgm} from './audio-dispatch.js';
import type {SiglusAudio} from './audio.js';
import {
  updateMouseCursor as siglusUpdateMouseCursor,
  type SiglusCursorShortcutState,
} from './cursor-shortcuts.js';
import type {SiglusDisplay} from './display.js';
import {
  siglusAcos,
  siglusAngle,
  siglusAsin,
  siglusAtan,
  siglusCos,
  siglusLinear,
  siglusLog,
  siglusSin,
  siglusTan,
  siglusTostrPad,
  siglusTostrZen,
  siglusTostrZenZero,
  siglusTruncateInt32,
} from './math.js';
import {siglusScriptIsSkipping, type SiglusMwndFlowState} from './mwnd-flow.js';
import type {SiglusBackground} from './object-events.js';
import {siglusProperty, type SiglusObjectPropertiesState} from './object-properties.js';
import {siglusCaptureFileKey} from './save-slots.js';
import {
  configIntPrefix,
  fadeTimes,
  isEmptyStageSlot,
  messageFrameWatchers,
  scriptFlags,
  spriteActor,
  type ScriptFontOverride,
} from './syscom-state.js';
import type {SiglusHistoryEntry} from './text-layout.js';
import {timetable} from './timing.js';
import type {Argument, SiglusCommand, SiglusVm, Value} from './vm.js';

/**
 * math (root 39), script (root 64), system (root 92), mov (root 20), g00buf
 * (root 124), editbox (root 97), timewait (global 54/55) and the legacy
 * named-include dispatcher, extracted from SiglusPlayer.command() /
 * SiglusPlayer.include() / the movie helpers.
 *
 * Raw-x86 evidence (anemoi SiglusEngine.exe 1.1.141.3,
 * objdump -d --x86-asm-syntax=intel):
 * - math dispatcher 0x55eed0, jump table 0x55f714 members 0..23:
 *   rand 0x55efb6 (idiv span at 0x55efdd; CRT rand leaf 0x763c41:
 *   seed = seed*0x343fd + 0x269ec3 at 0x763c46, (seed>>16)&0x7fff;
 *   no srand call exists in this binary, so the CRT default seed 1 stands),
 *   abs 0x55ef9f (cdq/xor/sub int32 abs), limit 0x55ef5b (swaps bounds),
 *   sqrt 0x55efec (negative clamped to 0, cvtdq2pd + mulsd scale,
 *   cvttsd2si at 0x55f025), distance 0x55f26a (int32 imul squares, wrapped
 *   negative sum -> NaN sqrt -> INT32_MIN at 0x55f2b2), linear 0x55f333,
 *   timetable 0x55f397 (per-segment doubles; rounding cvttsd2si at
 *   0x55f4ba/0x55f4d0), sin/cos/tan 0x55f106/0x55f143/0x55f165 (shared
 *   mulss/divss/mulss tail 0x55f126), asin/acos 0x55f187/0x55f1f7
 *   (clamp [-1,1] via comisd/minsd at 0x55f1bf..0x55f1cd), atan 0x55f23a,
 *   log/log2/log10 0x55f033/0x55f06e/0x55f0cb, angle 0x55f2c0.
 * - script dispatcher 0x5631d0, jump table 0x563ad0 members 0..100:
 *   byte/int32 fields at script object [0xae1a84] +0x34d..+0x49f; members
 *   30/31 store +0x352 (0x5632ed/0x5632fe, only consumer is the save-state
 *   struct copy at 0x5a9537). Members 40/41 index the +0x38e key-disable
 *   mask with an unsigned <=0xff gate (ja at 0x563622/0x563646).
 * - system dispatcher 0x5692e0, jump table 0x569f04 members 0..21:
 *   members 7..11 are debug-only msgbox/log variants gated on byte
 *   [0xae1a34] (0x56995e/0x5699e8/0x569a7d; release byte is 0, so they push
 *   the untouched 0 result at 0x5699dc). Members 17..20 are the real
 *   msgbox_ok/okcancel/yesno/yesnocancel (flags 0/1/4/3 at
 *   0x56984b/0x5698d1; normalization 0x5698a8/0x56992d), member 14 fills a
 *   SYSTEMTIME (GetLocalTime call at 0x5694db) into arg refs through the
 *   bounded leaf 0x560da0, member 15 converts FILETIME via leaf 0x763c74.
 * - mov dispatcher 0x565100 (member 0 play at 0x56517d, member 2 play+wait
 *   at 0x5651e8, member 1 stop); volume leaf 0x5db3f0 converts the
 *   premultiplied 0..255 slot with truncating magic division by 255
 *   (imul 1000 + 0x80808081 sar 7 at 0x5db419, imul 100 at 0x5db4fc).
 * - g00buf slot accessor 0x561b70 bounds-checks with signed js/jle at
 *   0x561bb7/0x561bd2 against the vector count; G00BUF.CNT preset is 16
 *   (0x696542) and the loader parses it with %d + validator 0x6a2d80
 *   [0..256] at 0x69d862..0x69d8a4.
 * - editbox is global case 0x61 at 0x5503b4 (member 1 clears every box
 *   result at 0x550433; indexed access goes through leaf 0x553860);
 *   EDITBOX.CNT preset 4 with the same %d + [0..256] validator at
 *   0x6a1035..0x6a1068 (leaf 0x6a2d80).
 * - timewait is global case 54 at 0x54ffec and timewait_key case 55 at
 *   0x550057: wait descriptor type 0x14, deadline = int32 arg0 + base
 *   time at 0x550011/0x550019; case 55 sets the skippable byte at
 *   [ebp-0x128] (0x550069).
 *
 * All functions take the player state directly (plain-object `.call()`
 * compatible): SiglusPlayer command()/include()/movie helpers delegate with
 * `this as unknown as SiglusSystemCommandsState`. Player helper methods are
 * honored when present on the state (prototype receivers and test doubles);
 * otherwise the extracted fallbacks below run.
 */

export interface SiglusSystemCommandsState {
  game?: {
    config?: ReadonlyMap<string, string>;
    files?: ReadonlyMap<string, unknown>;
    pack?: {commandNames?: readonly string[]};
    title?: string;
    saveKey?: string;
  };
  display?: SiglusDisplay;
  audio?: SiglusAudio;
  movies?: BrowserFullscreenMoviePlayer;
  moviePlayer?: string;
  movieError?: Error;
  root?: HTMLElement;
  vm?: SiglusVm;
  messageBox?: WindowsMessageBoxHost;
  shellExecuteHost?: WindowsShellExecuteHost;
  saveStore?: IndexedDbStore;
  captureFileKey?: (name: string) => string | undefined;
  property?: (path: number[], value?: Value) => Value | undefined;
  runOriginalCommand?: (name: string, params?: readonly Argument[]) => Promise<void>;
  background?: (
    name: string,
    fade: number,
    pan?: SiglusBackground['pan'],
    clearCast?: boolean,
  ) => Promise<void>;
  cast?: (
    names: string[],
    fade: number,
    costumes?: readonly (string | null)[],
    publish?: boolean,
  ) => Promise<void>;
  fade?: (name: string, transition: number) => Promise<void>;
  wipe?: (ms: number, fan?: unknown) => Promise<void>;
  spriteCostume?: (name: string, slot: number, portrait: number) => Promise<string>;
  backgroundName?: (name: string) => string;
  addHistory?: (entry: SiglusHistoryEntry) => void;
  delay?: (time?: number, skippable?: boolean, skipImmediately?: boolean) => Promise<number>;
  renderObjects?: () => Promise<void>;
  applyMessageFont?: () => void;
  system?: Map<number, number>;
  stageProperties?: Map<string, Value>;
  pendingBackground?: SiglusBackground;
  stagedBackground?: SiglusBackground;
  currentCast?: string[];
  pendingText?: boolean;
  pageCharacters?: number;
  revealWholePage?: boolean;
  skipping?: boolean;
  skip?: boolean;
  readSkipEnabled?: boolean;
  objectsDirty?: boolean;
  readonly needsFrameTick?: boolean;
  tickFrameActions?: () => Promise<void>;
  globalExtraSwitches?: Map<number, boolean>;
  pendingFrameWatchers?: Set<{
    readonly flag: number;
    readonly slot: number;
    readonly command: string;
  }>;
  skipAllowed?: boolean;
  historyOpen?: boolean;
  skipTriggerFired?: boolean;
  keyWaitDisabled?: boolean;
  msgAsyncMode?: boolean;
  msgAsyncModeOnce?: boolean;
  msgAsyncMode377?: boolean;
  timeStopped?: boolean;
  scriptFont?: ScriptFontOverride;
  joypadModeOverride?: number;
  messageHidden?: boolean;
  userMessageHidden?: boolean;
  scriptAutoMode?: boolean;
  scriptAutoModeMojiWait?: number;
  scriptAutoModeMinWait?: number;
  scriptMwndOpenAnimeForce?: boolean;
  scriptFlag10?: boolean;
  scriptFlag30?: boolean;
  scriptHistoryRecordingDisabled?: boolean;
  scriptAutoSavePointDisabled?: boolean;
  scriptMouseCursorForceHidden?: boolean;
  scriptBgmFade?: boolean;
  scriptMessageAnimationsDisabled?: boolean;
  scriptMsgBackDispOff?: boolean;
  scriptFlag68?: boolean;
  scriptFlag69?: boolean;
  scriptFlag70?: boolean;
  scriptMouseCursorHideOnoff?: number;
  scriptMouseCursorHideTime?: number;
  quakeStopped?: boolean;
  speed?: number;
  scriptMessageNowait?: boolean;
  scriptKoeDontStopOn?: boolean;
  scriptKoeDontStopOff?: boolean;
  scriptHideMwndDisabled?: boolean;
  mouseCursorNo?: number;
  scriptMsgBackDisabled?: boolean;
  shortcutDisabled?: boolean;
  skipTriggerArmed?: boolean;
  endMsgByKeyDisabled?: boolean;
  autoModeMojiCnt?: number;
  skipUnreadOverride?: boolean;
  mouseMoveByKeyDisabled?: boolean;
  scriptFlag96?: boolean;
  systemSkipDisabled?: boolean;
  mathRandSeed?: number;
}

function argsOf(command: SiglusCommand): {
  args: SiglusCommand['args'];
  n: (i: number) => number;
  s: (i: number) => string;
} {
  const args = command.args;
  return {
    args,
    n: (i: number) => Number(args[i] ?? 0),
    s: (i: number) => String(args[i] ?? ''),
  };
}

/** CRT rand() leaf 0x763c41: seed = seed*0x343fd + 0x269ec3, (seed>>16)&0x7fff. */
function nativeRand15(state: SiglusSystemCommandsState): number {
  const next = (Math.imul((state.mathRandSeed ?? 1) | 0, 0x343fd) + 0x269ec3) | 0;
  state.mathRandSeed = next;
  return (next >>> 16) & 0x7fff;
}

/** Root 39 (`math`), dispatcher 0x55eed0. Undefined = fall through. */
export function siglusMathCommand(
  state: SiglusSystemCommandsState,
  member: number | undefined,
  command: SiglusCommand,
): Value | undefined {
  const {args, n} = argsOf(command);
  if (member === 0) {
    // 0x55efb6..0x55efe7 (math.rand): swaps [a, b] when a > b, then
    // lo + rand() % (hi-lo+1) with int32 span (idiv at 0x55efdd).
    const a = n(0) | 0;
    const b = n(1) | 0;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const span = (hi - lo + 1) | 0;
    if (span === 0) return lo; // native idiv-by-zero faults; the web port returns lo.
    return (lo + (nativeRand15(state) % span)) | 0;
  }
  if (member === 1) {
    // 0x55f4de: 0-arg itos (int32 dword at 0x55f4ea) / 1-arg padded helper.
    // Any other count (eax = count-1 outside {0,1}) jumps to the untouched
    // success tail 0x55f6e4 at 0x55f513, leaving the default '' result.
    if (args.length === 1) return String(n(0) | 0);
    if (args.length === 2) return siglusTostrPad(n(0), n(1), ' ');
    return '';
  }
  if (member === 3) return Math.max(n(0) | 0, n(1) | 0); // 0x55ef25
  if (member === 4) return Math.min(n(0) | 0, n(1) | 0); // 0x55ef40
  // 0x55ef9f: cdq/xor/sub int32 abs (INT32_MIN maps to itself).
  if (member === 5) return Math.abs(n(0) | 0) | 0;
  if (member === 2) {
    // 0x55f397 (math.timetable): elapsed is the double difference arg0-arg1.
    // Missing slots read as the zeroed argstruct defaults and the segment
    // loop jae-exits at 0x55f3cc when no segment slot exists, so fewer
    // than 3 args (e.g. reference-element calls with an empty arg list)
    // return 0 instead of falling through unhandled.
    if (args.length < 3) return 0;
    const segments = args.slice(3);
    if (!segments.every(Array.isArray)) return undefined;
    return timetable(n(0) - n(1), n(2), segments as readonly (readonly number[])[]);
  }
  if (member === 9) return siglusLinear(n(0), n(1), n(2), n(3), n(4));
  if (member === 11) return siglusTostrPad(n(0), n(1), '0');
  if (member === 6) return siglusSin(n(0), n(1));
  if (member === 7) return siglusCos(n(0), n(1));
  if (member === 8) return siglusTan(n(0), n(1));
  if (member === 12) {
    // 0x55f570: eax=count-1 outside {0,1} jumps untouched to 0x55f6e4
    // (0x55f5bb), leaving the default '' result; 1 arg unpadded, 2 padded.
    if (args.length === 1) return siglusTostrZen(n(0));
    if (args.length === 2) return siglusTostrZen(n(0), n(1));
    return '';
  }
  if (member === 13) return siglusTostrZenZero(n(0), n(1));
  if (member === 14) {
    // 0x55efec..0x55f02e (math.sqrt): negative clamped to 0, sqrt*scale truncated.
    const v = n(0) | 0;
    const scale = args.length >= 2 ? n(1) | 0 : 1;
    return v <= 0 ? 0 : siglusTruncateInt32(Math.sqrt(v) * scale);
  }
  if (member === 15) {
    // 0x55f26a (math.distance): int32 deltas squared with imul wrap.
    const dx = (n(2) - n(0)) | 0;
    const dy = (n(3) - n(1)) | 0;
    const squared = (Math.imul(dx, dx) + Math.imul(dy, dy)) | 0;
    return squared < 0 ? -0x80000000 : Math.trunc(Math.sqrt(squared));
  }
  if (member === 16) return siglusAsin(n(0), n(1));
  if (member === 17) return siglusAcos(n(0), n(1));
  if (member === 18) return siglusAtan(n(0), n(1));
  if (member === 19 || member === 20 || member === 21)
    return siglusLog(
      n(0),
      args.length >= 2 ? n(1) : 1,
      member === 20 ? 2 : member === 21 ? 10 : 'e',
    );
  if (member === 22) return siglusAngle(n(0), n(1), n(2), n(3));
  if (member === 23) {
    // 0x55f657 -> 0x6bace0 (math.tochar): swprintf("%c", code & 0xffff).
    const code = n(0) & 0xffff;
    return code === 0 ? '' : String.fromCharCode(code);
  }
  if (member === 10) {
    // 0x55ef5b..0x55ef9a (math.limit): swaps [min, max] when min > max.
    const a = n(0) | 0;
    const val = n(1) | 0;
    const b = n(2) | 0;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    return Math.min(Math.max(val, lo), hi) | 0;
  }
  return undefined;
}

/** Root 64 (`script`), dispatcher 0x5631d0. Undefined = fall through. */
export function siglusScriptCommand(
  state: SiglusSystemCommandsState,
  member: number | undefined,
  command: SiglusCommand,
): Value | undefined {
  const {n, s} = argsOf(command);
  if (member === 0 || member === 1) {
    // 0x563365/0x563376 & 0x62f100: script auto mode (+0x355).
    state.scriptAutoMode = member === 0;
    return 0;
  }
  if (member !== undefined && member >= 60 && member <= 65) {
    // 0x563387..0x5633fd & 0x62f130/0x62f160: auto moji wait (+0x358) / min wait (+0x35c).
    if (member === 60) state.scriptAutoModeMojiWait = n(0) | 0;
    else if (member === 62) state.scriptAutoModeMojiWait = -1;
    else if (member === 64) return state.scriptAutoModeMojiWait ?? -1;
    else if (member === 61) state.scriptAutoModeMinWait = n(0) | 0;
    else if (member === 63) state.scriptAutoModeMinWait = -1;
    else if (member === 65) return state.scriptAutoModeMinWait ?? -1;
    return 0;
  }
  if (member === 4 || member === 16) {
    // 0x563692/0x5636ac & 0x5e9d8f: force MWND open animation (+0x37d).
    if (member === 4) state.scriptMwndOpenAnimeForce = Boolean(n(0));
    else return Number(state.scriptMwndOpenAnimeForce);
    return 0;
  }
  if (member === 10 || member === 24) {
    // 0x56380e/0x563828: script flag at +0x49a.
    if (member === 10) state.scriptFlag10 = Boolean(n(0));
    else return Number(state.scriptFlag10);
    return 0;
  }
  if (member === 49 || member === 50) {
    // 0x563853/0x563864 & 0x65c105: key-wait disable flag (+0x499).
    state.keyWaitDisabled = member === 49;
    return 0;
  }
  if (member === 21 || member === 22) {
    // 0x563511/0x563537: start/end persistent async_msg_mode (+0x375/+0x376).
    state.msgAsyncMode = member === 21;
    state.msgAsyncModeOnce = false;
    return 0;
  }
  if (member === 18) {
    // 0x5632db -> leaf 0x62f000: history-open -> 0; ctrl-disable -> 0; skip -> 1;
    // skip-disable -> 0; trigger fired -> 1; else raw read-skip byte.
    return Number(siglusScriptIsSkipping(state as unknown as SiglusMwndFlowState));
  }
  if (member !== undefined && member >= 83 && member <= 86) {
    // 0x563251..0x5632c8: get/set skip_disable (+0x350) and ctrl_disable (+0x351).
    if (member === 83) return Number(state.systemSkipDisabled);
    // 0x5632c1 returns the +0x351 byte itself; skipAllowed is its inverse
    // (player inits it true, so a bare state reads the native 0 default).
    if (member === 84) return Number(state.skipAllowed === false);
    if (member === 85) state.systemSkipDisabled = Boolean(n(0));
    if (member === 86) state.skipAllowed = !Boolean(n(0));
    return 0;
  }
  if (member === 34 || member === 35) {
    // 0x56358e/0x56359f (+0x380): suppresses recording while displaying.
    state.scriptHistoryRecordingDisabled = member === 34;
    return 0;
  }
  if (member === 38 || member === 39) {
    // 0x56320d/0x56321e (+0x498) gates the automatic page save point.
    state.scriptAutoSavePointDisabled = member === 38;
    return 0;
  }
  if (member === 30 || member === 31) {
    // 0x5632ed/0x5632fe (script +0x352): save-state-only flag (copy at 0x5a9537).
    state.scriptFlag30 = member === 30;
    return 0;
  }
  if (member === 6 || member === 7) {
    // 0x563285/0x563296 (+0x351 ctrl-disable, inverted into skipAllowed).
    state.skipAllowed = member === 7;
    return 0;
  }
  if (member === 66) {
    // 0x5638a1 (+0x49c).
    state.timeStopped = Boolean(n(0));
    state.display?.setScenePaused(state.timeStopped);
    return 0;
  }
  if (member === 67) return Number(state.timeStopped); // 0x5638bb
  if (member !== undefined && member >= 87 && member <= 95) {
    // 0x563971..0x563a24: script font name / bold (+0x384) / shadow (+0x388).
    const font = (state.scriptFont ??= {});
    switch (member) {
      case 87:
        font.name = s(0);
        break;
      case 88:
        return font.name ?? '';
      case 89:
        font.name = undefined;
        break;
      case 90:
        font.bold = n(0) | 0;
        break;
      case 91:
        font.bold = undefined;
        break;
      case 92:
        return font.bold ?? -1;
      case 93:
        font.shadow = n(0) | 0;
        break;
      case 94:
        font.shadow = undefined;
        break;
      case 95:
        return font.shadow ?? -1;
    }
    if (typeof state.applyMessageFont === 'function') state.applyMessageFont();
    return 0;
  }
  if (member === 96) {
    // 0x5637b8/0x5637d2 (+0x495).
    state.scriptFlag96 = Boolean(n(0));
    return 0;
  }
  if (member === 97) return Number(state.scriptFlag96);
  if (member === 98 || member === 99) {
    // 0x563a37/0x563a4a (+0x490); -1 defers to Gameexe.dat (resolver 0x62f510).
    state.joypadModeOverride = member === 98 ? n(0) | 0 : -1;
    return 0;
  }
  if (member === 100) return state.joypadModeOverride ?? -1;
  if (member === 17) return Number(state.messageHidden); // 0x5636e0 (+0x37f get)
  if (member === 8) {
    // 0x5636c6 (+0x37f set).
    state.messageHidden = Boolean(n(0));
    state.display?.setMessageDisplayed(!state.messageHidden && !state.userMessageHidden);
    return 0;
  }
  if (member === 14 || member === 15) {
    // 0x5635d2/0x5635e3 (+0x38c force-hide); cursor updater applies it next frame.
    state.scriptMouseCursorForceHidden = member === 14;
    siglusUpdateMouseCursor(state as unknown as SiglusCursorShortcutState);
    return 0;
  }
  if (member === 36 || member === 37) {
    // 0x5637ec/0x5637fd -> 0x682379: persistent bgm fade (+0x497).
    state.scriptBgmFade = member === 36;
    state.audio?.setScriptBgmFade?.(state.scriptBgmFade);
    return 0;
  }
  if (member === 9) return Number(state.scriptMessageAnimationsDisabled); // 0x563678 (+0x37e get)
  if (member === 56 || member === 57) {
    // 0x5635b0/0x5635c1 -> 0x620b6b (+0x381).
    state.scriptMsgBackDispOff = member === 56;
    return 0;
  }
  if (member !== undefined && member >= 68 && member <= 73) {
    // 0x5638d5..0x563967: set/get +0x49d (68/73), +0x49e (69/72), +0x49f (70/71).
    if (member === 68) state.scriptFlag68 = Boolean(n(0));
    else if (member === 73) return Number(state.scriptFlag68);
    else if (member === 69) state.scriptFlag69 = Boolean(n(0));
    else if (member === 72) return Number(state.scriptFlag69);
    else if (member === 70) state.scriptFlag70 = Boolean(n(0));
    else return Number(state.scriptFlag70);
    return 0;
  }
  if (member !== undefined && member >= 77 && member <= 82) {
    // 0x56341d..0x563493: mouse_cursor_hide_onoff (+0x364) & hide_time (+0x368).
    if (member === 77) state.scriptMouseCursorHideOnoff = n(0) | 0;
    else if (member === 82) state.scriptMouseCursorHideOnoff = -1;
    else if (member === 78) return state.scriptMouseCursorHideOnoff ?? -1;
    else if (member === 79) state.scriptMouseCursorHideTime = n(0) | 0;
    else if (member === 80) state.scriptMouseCursorHideTime = -1;
    else return state.scriptMouseCursorHideTime ?? -1;
    return 0;
  }
  if (member === 23) return Number(state.quakeStopped); // 0x56379e (+0x494 get)
  if (member === 11) {
    state.quakeStopped = Boolean(n(0)); // 0x563784 (+0x494 set)
    return 0;
  }
  if (member === 2 || member === 5) {
    // 0x56322f/0x563240 (+0x350 skip-disable).
    state.systemSkipDisabled = member === 2;
    return 0;
  }
  if (member === 3) {
    state.scriptMessageAnimationsDisabled = Boolean(n(0)); // 0x56365e (+0x37e set)
    return 0;
  }
  if (member === 19 || member === 20) {
    // 0x5635f4/0x563605 (+0x38d mouse_move_by_key_disable).
    state.mouseMoveByKeyDisabled = member === 19;
    return 0;
  }
  if (member === 76) {
    state.autoModeMojiCnt = n(0) | 0; // 0x563407 (+0x360)
    return 0;
  }
  if (member === 74) {
    state.skipUnreadOverride = Boolean(n(0)); // 0x563331 (+0x354 set)
    return 0;
  }
  if (member === 75) return Number(Boolean(state.skipUnreadOverride)); // 0x56334b
  if (member === 25 || member === 27) {
    // 0x56349d/0x5634b3 (+0x370); -1 defers to the user's interval.
    state.speed = member === 25 ? n(0) | 0 : -1;
    return 0;
  }
  if (member === 26) return state.speed ?? -1; // 0x5634c7
  if (member === 28) {
    state.scriptMessageNowait = Boolean(n(0)); // 0x5634dd (+0x374 set)
    return 0;
  }
  if (member === 29) return Number(state.scriptMessageNowait); // 0x5634f7
  if (member === 40 || member === 41) {
    // 0x563616/0x56363a: per-key suppression table at +0x38e (unsigned vk <= 0xff).
    state.display?.setShortcutKeyDisabled(n(0) | 0, member === 40);
    return 0;
  }
  if (member !== undefined && member >= 42 && member <= 45) {
    // 0x5636fa..0x56375d: koe_dont_stop_on (+0x379) / off (+0x37a).
    if (member === 42) {
      state.scriptKoeDontStopOn = Boolean(n(0));
      return 0;
    }
    if (member === 43) return Number(state.scriptKoeDontStopOn);
    if (member === 44) {
      state.scriptKoeDontStopOff = Boolean(n(0));
      return 0;
    }
    return Number(state.scriptKoeDontStopOff);
  }
  if (member === 46 || member === 47) {
    // 0x56354a/0x56355b (+0x34d hide prohibition).
    state.scriptHideMwndDisabled = member === 46;
    return 0;
  }
  if (member === 52) {
    state.mouseCursorNo = n(0) | 0; // 0x563875 (+0x348)
    return 0;
  }
  if (member === 53) return state.mouseCursorNo ?? 0; // 0x56388b
  if (member !== undefined && scriptFlags.has(member)) {
    if (member === 12 || member === 13) state.scriptMsgBackDisabled = member === 12; // +0x34e
    if (member === 32 || member === 33) state.shortcutDisabled = member === 32; // +0x34f
    if (member === 48) state.skipTriggerArmed = true; // 0x563842 (+0x378)
    if (member === 51) {
      // 0x563524: word 0x0101 at +0x375 (async + async_once).
      state.msgAsyncMode = true;
      state.msgAsyncModeOnce = true;
    }
    if (member === 54 || member === 55) state.endMsgByKeyDisabled = member === 54; // +0x353
    return 0;
  }
  return undefined;
}

/** Root 92 (`system`), dispatcher 0x5692e0. Undefined = fall through. */
export async function siglusSystemCommand(
  state: SiglusSystemCommandsState,
  member: number | undefined,
  command: SiglusCommand,
): Promise<Value | undefined> {
  const {args, n, s} = argsOf(command);
  if (member === 0) {
    // 0x56966c: active/focus byte at [0xae1a34]+0xc8.
    const doc = state.root?.ownerDocument;
    return doc ? Number(!doc.hidden && doc.hasFocus()) : 0;
  }
  if (member === 5) {
    // 1.1.141.3 0x569738 -> 0x6c4900: ShellExecuteExW(NULL, L"open", url, NULL, NULL, SW_SHOWNORMAL).
    await state.shellExecuteHost?.shellExecuteW(null, 'open', s(0), null, null, 1);
    return 0;
  }
  if (member === 6) {
    // 0x569763: existence check under the game-folder prefix ([0xae1aa8]+0x18).
    return Number(
      state.game?.files?.has(
        s(0)
          .replace(/[\\/]+/g, '/')
          .toLowerCase(),
      ) ?? false,
    );
  }
  if (member === 12) {
    // 0x5697bd..0x569805: existence check under the capture prefix ([0xae1aa8]+0x48).
    const key =
      typeof state.captureFileKey === 'function'
        ? state.captureFileKey(s(0))
        : siglusCaptureFileKey(s(0));
    return key && state.saveStore ? Number((await state.saveStore.snapshot()).has(key)) : 0;
  }
  if (
    member === 2 ||
    member === 7 ||
    member === 8 ||
    member === 9 ||
    member === 10 ||
    member === 11 ||
    member === 13
  ) {
    // 2: platform boundary (0x569817). 7..10/11: debug-gated variants at
    // 0x56995e/0x5699e8/0x569a7d — release byte [0xae1a34] is 0, so the
    // dispatcher returns 0 at 0x5699dc without showing a dialog. 13 reads
    // that same release byte (0x569686).
    return 0;
  }
  if (member === 14) {
    // 0x569322 (get_calendar): GetLocalTime SYSTEMTIME order
    // (year, month, day, dayOfWeek, hour, min, sec, ms), stored through the
    // bounded leaf 0x560da0 — invalid refs are skipped by vm.assign. All
    // eight arg slots are always probed (stride 0x164 from +0x24 at
    // 0x569333); missing slots hold the zeroed default ref and skip.
    const now = new Date();
    const values = [
      now.getFullYear(),
      now.getMonth() + 1,
      now.getDate(),
      now.getDay(),
      now.getHours(),
      now.getMinutes(),
      now.getSeconds(),
      now.getMilliseconds(),
    ];
    for (let i = 0; i < 8; i++) {
      const ref = args[i];
      if (Array.isArray(ref)) state.vm?.assign(ref as readonly number[], values[i]!);
    }
    return 0;
  }
  // 0x569656 -> leaf 0x763c74 converts FILETIME to Unix seconds, low word returned.
  if (member === 15) return Math.floor(Date.now() / 1000) | 0;
  if (member === 16) return 'ja'; // 0x569e40: literal at 0xa5166c
  if (member !== undefined && member >= 17 && member <= 20) {
    // 0x56984b/0x5698d1: MB flags 17->0, 18->1, 19->4, 20->3; normalization
    // IDOK/IDYES->0, IDCANCEL/IDNO->1 (2 for yesnocancel cancel) at
    // 0x5698a8/0x56992d. Int text goes through the %d itos at 0x569886.
    if (!state.messageBox) return 0;
    const text = typeof args[0] === 'number' ? String(n(0) | 0) : s(0);
    const flags = member === 17 ? 0 : member === 18 ? 1 : member === 19 ? 4 : 3;
    const raw = await state.messageBox.messageBox(text, state.game?.title ?? '', flags);
    if (member <= 18) return raw === 2 ? 1 : 0;
    return raw === 2 ? 2 : raw === 7 ? 1 : 0;
  }
  if (member === 21) return 0; // 0x569837: clears debug log flag (+0xb80)
  return undefined;
}

/**
 * Native 1.1.141.3 0x5db3f0 sends the premultiplied MOV slot (0..255)
 * linearly: MCI mode trunc(slot*1000/255) on the 0..1000 setaudio scale
 * (0x5db419), WMP mode trunc(slot*100/255) percent via COM slot+0x64
 * (0x5db4fc) — not the DirectSound dB curve used for BGM/SE.
 * Returns hundredths of a decibel for the shared movie interface.
 */
export function siglusMovieAttenuation(state: SiglusSystemCommandsState): number {
  const volume = state.audio?.volume?.('MOV') ?? 1;
  const slot = Math.max(0, Math.min(255, Math.round(volume * 255)));
  const gain =
    state.moviePlayer === 'mci'
      ? Math.trunc((slot * 1000) / 255) / 1000
      : Math.trunc((slot * 100) / 255) / 100;
  return gain > 0 ? 2000 * Math.log10(gain) : -10000;
}

export function siglusApplyMovieVolume(state: SiglusSystemCommandsState): void {
  if (state.movies?.playing) state.movies.setVolume?.(siglusMovieAttenuation(state));
}

export async function siglusStartMovie(
  state: SiglusSystemCommandsState,
  name: string,
): Promise<void> {
  // 0x565100 case 0 (mov.play): starts non-blocking movie playback (0x5daee0).
  state.movieError = undefined;
  if (state.root) state.root.dataset.movie = name;
  state.display?.pageControls();
  const attenuation = siglusMovieAttenuation(state);
  if (!(await state.movies?.play({path: name, attenuation, renderer: 0}))) {
    if (state.root) delete state.root.dataset.movie;
    throw new Error('Missing Siglus movie ' + name);
  }
}

export function siglusStopMovie(state: SiglusSystemCommandsState): void {
  // 0x565100 case 1 (mov.stop): stops active fullscreen movie (0x5daf30).
  state.movies?.close();
  if (state.root) delete state.root.dataset.movie;
}

/** Blocking mov.play_wait / play_wait_key (members 2/3, wait loop at 0x5651e8). */
export async function siglusPlayMovie(
  state: SiglusSystemCommandsState,
  name: string,
  skippable: boolean,
): Promise<number> {
  state.skip = false;
  state.readSkipEnabled = false;
  state.movieError = undefined;
  if (state.root) state.root.dataset.movie = name;
  state.display?.pageControls();
  const attenuation = siglusMovieAttenuation(state);
  try {
    if (!(await state.movies?.play({path: name, attenuation, renderer: 0})))
      throw new Error('Missing Siglus movie ' + name);
    let progress: BrowserFullscreenMoviePlayer['progress'] = null;
    while (state.movies?.playing) {
      progress = state.movies.progress ?? progress;
      if (typeof state.delay !== 'function') break;
      if (await state.delay(40, skippable)) return 1;
    }
    if (state.movieError) throw state.movieError;
    state.root?.dispatchEvent(new CustomEvent('siglus-movie-ended', {detail: {name, ...progress}}));
    return 0;
  } finally {
    state.movies?.close();
    if (state.root) delete state.root.dataset.movie;
  }
}

/** Root 20 (`mov`), dispatcher 0x565100. Undefined = fall through. */
export async function siglusMovieCommand(
  state: SiglusSystemCommandsState,
  member: number | undefined,
  command: SiglusCommand,
): Promise<Value | undefined> {
  const {s} = argsOf(command);
  if (member === 0) {
    await siglusStartMovie(state, s(0));
    return 0;
  }
  if (member === 1) {
    siglusStopMovie(state);
    return 0;
  }
  if (member === 2 || member === 3) return siglusPlayMovie(state, s(0), member === 3);
  return undefined;
}

/**
 * G00BUF.CNT: preset 16 (0x696542), loader %d parse + validator 0x6a2d80
 * [0..256] at 0x69d862..0x69d8a4; invalid/OOB retains the preset.
 */
export function siglusG00bufCount(state: SiglusSystemCommandsState): number {
  const parsed = configIntPrefix(state.game?.config?.get('G00BUF.CNT'), 16);
  return parsed >= 0 && parsed <= 256 ? parsed : 16;
}

/** Root 124 (`g00buf`). Undefined = fall through. */
export async function siglusG00bufCommand(
  state: SiglusSystemCommandsState,
  member: number | undefined,
  path: readonly number[],
  command: SiglusCommand,
): Promise<Value | undefined> {
  const {s} = argsOf(command);
  if (path.length === 2 && member === 0) {
    state.display?.clearG00Buffers();
    return 0;
  }
  const count = siglusG00bufCount(state);
  if (path.length === 2 && member === 2) return count;
  if (member === -1 && path.length === 4) {
    const slot = path[2]!;
    const op = path[3];
    if (op === 0 || op === 1) {
      // 0x561bb2..0x561bd2: signed slot bounds against the configured count.
      if (slot >= 0 && slot < count)
        await state.display?.setG00Buffer(slot, op === 0 ? s(0) : undefined);
      return 0;
    }
  }
  return undefined;
}

/**
 * EDITBOX.CNT: preset 4 (0x697e8c), loader %d parse + validator 0x6a2d80
 * [0..256] at 0x6a1035..0x6a1068; invalid/OOB retains the preset.
 */
export function siglusEditboxCount(state: SiglusSystemCommandsState): number {
  const parsed = configIntPrefix(state.game?.config?.get('EDITBOX.CNT'), 4);
  return parsed >= 0 && parsed <= 256 ? parsed : 4;
}

/** Root 97 (`editbox`), global case 0x61 at 0x5503b4. Undefined = fall through. */
export function siglusEditboxCommand(
  state: SiglusSystemCommandsState,
  member: number | undefined,
  path: readonly number[],
  command: SiglusCommand,
): Value | undefined {
  const {n: rawN, s} = argsOf(command);
  // Native editbox dword args are int32 loads (0x5536c8..0x5536ed).
  const n = (index: number): number => rawN(index) | 0;
  if (member === 1 && path.length === 2) {
    // 0x550433: member 1 zeroes every box result (+0x14c via clear leaf).
    state.display?.clearEditBoxInputs();
    return 0;
  }
  if (member === -1 && path.length === 4) {
    const idx = path[2]! | 0;
    return idx >= 0 && idx < siglusEditboxCount(state)
      ? state.display?.editBox(idx, path[3]!, n, s)
      : path[3] === 3
        ? ''
        : 0;
  }
  return undefined;
}

/**
 * Global timewait (54, 0x54ffec) / timewait_key (55, 0x550057): descriptor
 * type 0x14 with deadline = int32 arg0 + base time (0x550011/0x550019);
 * case 55 sets the skippable byte (0x550069).
 */
export async function siglusTimewaitCommand(
  state: SiglusSystemCommandsState,
  skippable: boolean,
  command: SiglusCommand,
): Promise<number> {
  const {n} = argsOf(command);
  const ms = n(0) | 0;
  // The native main loop keeps ticking frame actions (accumulation 0x630870,
  // expiry pass 0x6311cc) while a wait is being skipped; only the VM wait
  // itself ends early. Flush one tick pass before every skipped return so
  // expiring end actions land exactly as the ticking slices below land them
  // in normal/auto playback.
  const flushSkippedFrameTicks = async (): Promise<void> => {
    if (state.needsFrameTick && state.tickFrameActions) await state.tickFrameActions();
  };
  // The VM waits on a deadline while native frame actions keep ticking.
  // Run callbacks serially on the suspended VM, including the first frame
  // before a newly created sprite is displayed. Nested waits must not reenter.
  if (ms > 0 && state.needsFrameTick && !state.skipping && state.tickFrameActions && state.delay) {
    const clockHost = state as unknown as SiglusClockState;
    // A script-owned stop (64.66) freezes stage actions but the VM must
    // still reach its own resume command. External modal pauses freeze waits.
    let remaining = ms;
    let lastReal = siglusRealNow(clockHost);
    let lastGame = siglusGameNow(clockHost);
    const accountTime = (): void => {
      const real = siglusRealNow(clockHost);
      const game = siglusGameNow(clockHost);
      remaining -= Math.max(0, state.timeStopped ? real - lastReal : game - lastGame);
      lastGame = game;
      lastReal = real;
    };
    do {
      await state.tickFrameActions();
      await state.renderObjects?.();
      accountTime();
      if (remaining <= 0 || state.skipping) {
        if (state.skipping) await flushSkippedFrameTicks();
        return Number(skippable && state.skipping);
      }
      const result = await state.delay(
        state.needsFrameTick ? Math.min(16, remaining) : remaining,
        skippable,
      );
      if (skippable && result) {
        await flushSkippedFrameTicks();
        return result;
      }
      accountTime();
    } while (remaining > 0);
    return 0;
  }
  if (state.objectsDirty && typeof state.renderObjects === 'function') await state.renderObjects();
  if (!skippable) {
    if (!state.skipping && typeof state.delay === 'function') await state.delay(ms);
    else await flushSkippedFrameTicks();
    return 0;
  }
  if (typeof state.delay !== 'function') return 0;
  const skippedResult = await state.delay(ms, true);
  if (state.skipping) await flushSkippedFrameTicks();
  return skippedResult;
}

async function runOriginalOf(
  state: SiglusSystemCommandsState,
  name: string,
  params?: readonly Argument[],
): Promise<void> {
  if (typeof state.runOriginalCommand === 'function') await state.runOriginalCommand(name, params);
}

function propertyOf(
  state: SiglusSystemCommandsState,
  path: number[],
  value?: Value,
): Value | undefined {
  if (typeof state.property === 'function') return state.property(path, value);
  return siglusProperty(state as unknown as SiglusObjectPropertiesState, path, value);
}

/**
 * Legacy named-include dispatcher ($sys_set_gsd, $bg_*, $pcmch_*, $fade, …),
 * formerly SiglusPlayer.include(). These are user-script commands defined by
 * the scene pack, not native receivers; undefined = not an include we handle.
 */
export async function siglusIncludeCommand(
  state: SiglusSystemCommandsState,
  command: SiglusCommand,
): Promise<Value | undefined> {
  const args = command.args;
  const n = (i: number) => Number(args[i] ?? 0);
  const s = (i: number) => String(args[i] ?? '');
  const display = state.display;
  switch (command.name) {
    case '$sys_set_gsd': {
      await runOriginalOf(state, '$sys_set_gsd');
      // Earlier browser profiles may have an initialization flag without this setting.
      if (state.system && !state.system.has(1330)) propertyOf(state, [31, -1, 1330], 1);
      for (const watcher of messageFrameWatchers) {
        const {flag, slot} = watcher;
        if (state.system && !state.system.has(flag)) propertyOf(state, [31, -1, flag], 1);
        if (state.globalExtraSwitches && !state.globalExtraSwitches.has(slot))
          state.globalExtraSwitches.set(slot, Boolean(state.system?.get(flag)));
        if (
          state.system?.get(flag) === 0 &&
          state.game?.pack?.commandNames?.includes(watcher.command) &&
          state.pendingFrameWatchers
        )
          state.pendingFrameWatchers.add(watcher);
      }
      return 0;
    }
    case '$bg_disp_in':
      if (typeof state.background === 'function')
        await state.background(s(0), n(1), undefined, !n(4));
      if (!n(4) && typeof state.cast === 'function') await state.cast([], -1);
      break;
    case '$bg_set':
      state.stageProperties?.set('$bg_name.-1.0', s(0));
      state.pendingBackground = {
        name: s(0),
        pan: {from: [n(2), n(3)], to: [n(2), n(3)], time: 0, scale: [n(6), n(6)]},
      };
      state.stageProperties?.set('$bg_set_ready', 1);
      break;
    case '$bg_disp_set': {
      if (state.pendingBackground) {
        const {name, pan} = state.pendingBackground;
        // The script uses both "none" and names containing it (for example
        // "b_none" from the blur macro) as empty background slots.
        if (!name.includes('none') && !isEmptyStageSlot(name)) {
          if (display?.hasStageEffectChanges) {
            state.stagedBackground = {
              name: typeof state.backgroundName === 'function' ? state.backgroundName(name) : name,
              pan,
            };
            state.stageProperties?.set('$bg_name_prev.-1.0', name);
          } else if (typeof state.background === 'function') await state.background(name, 0, pan);
        }
        state.pendingBackground = undefined;
        state.stageProperties?.set('$bg_set_ready', 0);
      }
      break;
    }
    case '$bs_disp_in':
      if (typeof state.cast === 'function')
        await state.cast(
          Array.from({length: 6}, (_, i) =>
            String(state.stageProperties?.get('$bs_name.-1.' + i) ?? 'none'),
          ),
          Number(state.stageProperties?.get('$bs_wipe_set') ?? 0),
          undefined,
          true,
        );
      break;
    case '$$change_bs_only_face': {
      if (typeof state.cast !== 'function') break;
      const names = [...(state.currentCast ?? [])];
      for (const [i, value] of args.entries()) {
        const face = String(value);
        if (isEmptyStageSlot(face)) break;
        const index = names.findIndex((name) => spriteActor(name) === spriteActor(face));
        const prefix = index < 0 ? undefined : /^bs\d_/.exec(names[index]!)?.[0];
        names[index < 0 ? i : index] = prefix && !face.startsWith('bs') ? prefix + face : face;
      }
      await state.cast(names, 0, undefined, true);
      break;
    }
    case '$bg_pan':
      if (typeof state.background === 'function')
        await state.background(s(0), n(1), {
          from: [n(2), n(4)],
          to: [n(3), n(5)],
          time: n(8),
          scale: [n(6), n(7)],
        });
      if (typeof state.cast === 'function') await state.cast([], -1);
      break;
    case '$check_file_exist': {
      const exists = state.game?.files?.has('g00/' + s(0).toLowerCase() + '.g00') ?? false;
      state.stageProperties?.set('$bg_file_exist', Number(exists));
      state.stageProperties?.set('$bg_type', exists ? 1 : 2);
      break;
    }
    case '$auto_save_disp':
      await display?.autosaveNotice();
      break;
    case '$scene_fade':
      state.audio?.stop('bgm', n(3));
      state.audio?.stopEffects();
      if (typeof state.fade === 'function') await state.fade('bg_kuro', n(0));
      if (typeof state.delay === 'function') await state.delay(n(2), true);
      break;
    case '$bg_pan_ud':
    case '$bg_pan_du':
    case '$bg_pan_lr':
    case '$bg_pan_rl': {
      const positions: Record<string, [number, number]> = {
        $bg_pan_ud: [0, 270],
        $bg_pan_du: [0, -270],
        $bg_pan_lr: [480, n(4)],
        $bg_pan_rl: [-480, 0],
      };
      const from = positions[command.name]!;
      const to: [number, number] = [-from[0], command.name === '$bg_pan_lr' ? from[1] : -from[1]];
      if (typeof state.background === 'function')
        await state.background(s(1), n(0), {from, to, time: n(2)});
      if (typeof state.cast === 'function') await state.cast([], -1);
      break;
    }
    case '$pcmch_play':
    case '$pcmch_play_loop':
      await state.audio?.pcm(
        n(0),
        {resource: s(1), loop: command.name === '$pcmch_play_loop'},
        false,
        Math.max(0, n(2)),
      );
      break;
    case '$pcmch_stop':
      state.audio?.stop(`pcm${n(0)}`, Math.max(0, n(1)));
      break;
    case '$bgm_play':
      await playSiglusBgm(
        state as unknown as Parameters<typeof playSiglusBgm>[0],
        s(0),
        Math.max(0, n(1)),
        Math.max(0, n(2)),
      );
      break;
    case '$pcm_stop':
      state.audio?.stop('pcm');
      break;
    case '$pcmch_stop_all':
      state.audio?.stopPcmChannels();
      break;
    case '$bgm_stop':
      state.audio?.stop('bgm', Math.max(0, n(0)));
      break;
    case '$ef_throb_start':
      display?.throb(n(2));
      break;
    case '$set_face': {
      if (!state.pendingText) {
        display?.clearText();
        state.pageCharacters = 0;
        state.revealWholePage = false;
      }
      const costume =
        typeof state.spriteCostume === 'function' ? await state.spriteCostume(s(0), 0, 1) : '';
      await display?.face(s(0), costume);
      state.pendingText = true;
      break;
    }
    case '$sc_recollect':
      // _effect creates a looping child in the requested back-page slot,
      // with the 1024 × 512 frame scaled in thousandths by the scene.
      if (display)
        await display.stageMovieEffect({
          slot: n(1),
          name: s(0) === '白' ? 'ef_rec_white00' : 'ef_rec_black00',
          layer: 5000,
          loop: true,
          scale: [
            Math.trunc((display.width * 1000) / 1024),
            Math.trunc((display.height * 1000) / 512),
          ],
          elapsed: 0,
        });
      break;
    case '$ef_end':
      display?.retireStageEffects(n(0), n(1));
      display?.endLayerEffects();
      break;
    case '$sc_sepia':
      display?.sepia(Boolean(n(0)));
      break;
    case '$fade':
      if (typeof state.fade === 'function') await state.fade(s(1), n(0));
      break;
    case '$sc_cinemascope': {
      if (!display) break;
      const {width, height} = display;
      const thickness = n(0);
      const vertical = n(2) !== 0;
      display.stageRectangleEffect({
        slot: vertical ? 164 : 163,
        layer: vertical ? -20 : n(6),
        rectangles: vertical
          ? [
              [0, 0, thickness, height],
              [width - thickness, 0, thickness, height],
            ]
          : [
              [0, 0, width, thickness],
              [0, height - thickness, width, thickness],
            ],
        rgba: [n(3), n(4), n(5), n(1)],
      });
      break;
    }
    case '$sc_cinemascope_off':
      display?.retireStageEffects(163, 2);
      break;
    case '$screen_shake':
      // Let the scene select the original parameters for translation quakes.
      if (!n(1) && [0, 1, 3, 4].includes(n(0))) return undefined;
      if (!state.skipping) display?.shake(n(0));
      if (n(2) && typeof state.delay === 'function') await state.delay(350, true);
      break;
    case '$ef_line_start1':
      await display?.stageGan({
        slot: n(1),
        name: n(2) ? 'ef_line02' : 'ef_line01',
        sequence: 0,
        loop: true,
        x: -64,
        y: -60,
        elapsed: 0,
      });
      break;
    case '$ef_dizzy_start':
      display?.dizzy(n(1), n(2));
      break;
    case '$$auto_centering':
      display?.centerText(Boolean(n(1)));
      break;
    case '$$add_msgback':
      state.addHistory?.({
        name: s(2),
        text: [{text: s(3)}],
        voices: n(0) < 0 ? [] : [{id: n(0), character: n(1)}],
      });
      break;
    case '$wait_bs_face_change_time':
      if (typeof state.delay === 'function') await state.delay(n(0), true);
      break;
    case '$wipe':
      if (n(0) === 121) await runOriginalOf(state, '$wipe', [...args]);
      else if (typeof state.wipe === 'function') await state.wipe(fadeTimes[n(0)] ?? 0);
      break;
    default:
      return undefined;
  }
  return 0;
}
