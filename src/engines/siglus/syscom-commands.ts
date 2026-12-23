import type {SiglusAudio} from './audio.js';
import type {SiglusMwndWindowOverride} from './mwnd-commands.js';
import {siglusRealNow, type SiglusClockState} from './clock.js';
import {executeSiglusChrkoeCommand, type SiglusAudioDispatchState} from './audio-dispatch.js';
import type {
  SiglusConfiguration,
  SiglusFontSettings,
  SiglusMoviePlayer,
  SiglusScreenSettings,
} from './configuration.js';
import {
  joypadModeActive as resolveJoypadModeActive,
  type SiglusCursorShortcutState,
} from './cursor-shortcuts.js';
import type {SiglusDisplay} from './display.js';
import type {SiglusJoypad} from './joypad.js';
import {
  siglusNewestSlot,
  siglusQuickSlotAt,
  siglusQuickUnifiedSlot,
  siglusSaveCount,
  siglusSaveSlot,
  siglusUnifiedSlot,
  type SiglusSaveSlotState,
  type SiglusSlotSave,
  type SiglusSlotChange,
} from './save-slots.js';
import {
  configIntPrefix,
  filterCommands,
  isSyscomHideMwndAvailable,
  isSyscomLoadAvailable,
  isSyscomMsgBackAvailable,
  isSyscomReadSkipAvailable,
  isSyscomReturnSelAvailable,
  isSyscomSaveAvailable,
  messageFrameWatchers,
  playbackLimits,
  readSyscomMenuFlags,
  soundLevels,
  soundSwitches,
  syscomMenuFirstMember,
  systemFlags,
  systemOptions,
  type PlaybackSettings,
  type ScriptFontOverride,
  type SyscomMenu,
  type SyscomMenuFlags,
  type SyscomMenus,
  type SystemOption,
} from './syscom-state.js';
import type {SiglusHistoryEntry} from './text-layout.js';
import type {Argument, SiglusCommand, SiglusVm, Value} from './vm.js';

/**
 * Root-63 (`syscom`) command dispatcher extracted from SiglusPlayer.command()
 * (anemoi SiglusEngine.exe 1.1.141.3, dispatcher 0x569f60, jump table
 * 0x56db3c for members 0..0x154; default at 0x56da53 logs and returns
 * success with the untouched return variant).
 *
 * Raw-x86 evidence (objdump -d --x86-asm-syntax=intel, anemoi):
 * - Menu flags 194..262: per-menu cases at 0x56a67d..0x56ad83 store setne
 *   bytes (op0=enable, op1=get enable, op2=exist, op3=get exist, op4=check
 *   leaf/inline). READ_SKIP setters 202/204 (0x56a21d/0x56a249) fall into
 *   the 0x56a1f3 gate that re-clears the read-skip byte via leaf 0x66b750.
 * - Config/volume/voice/font cases at 0x56c2b3..0x56d4d7 clamp through
 *   leaf 0x54ef90 (signed clamp: val<min=>min, val>max=>max): message speed
 *   46 [0..100] at 0x56cb52, auto char wait 51 [0..500] at 0x56cbf5, auto
 *   min wait 54 [0..5000] at 0x56cc3f, voice duck 94 [0..255] at 0x56c757,
 *   volumes [0..255], voice speed 152 [100..300] at 0x56caf8. Resets 52/55
 *   jmp into the set tails (0x56cc27->0x56cbfb, 0x56cc71->0x56cc45) so they
 *   clamp too; resets 47/95/162 copy raw cfg fields (0x56cb75, 0x56c797,
 *   0x56cb21). Fullscreen set 4 (0x56c1f6) acts only on arg 0/1.
 * - Koe mode 148 at 0x56c7fd keeps {0,1,2} else stores 0; init 149 at
 *   0x56c823 copies cfg+0xf858 raw (preset 0 at 0x695874, never re-stored or
 *   parsed in 1.1.141.3). Voice-speed
 *   switches 153..161 at 0x56ca17..0x56caf3 are plain bool bytes.
 * - Font cases 283..308/326 at 0x56d327..0x56d47c copy cfg name/bold/
 *   shadow fields; 285 (0x56d389) exact-searches the registered font list.
 * - Save/load cases at 0x56b151..0x56c017 load the zeroed 0x122c record
 *   via 0x65cf60; counts 68/168 read cfg fields +0x1482c/+0x14830 at
 *   0x56b151/0x56b167; append_dir/name fields at record +0x28/+0x228
 *   (0x56b721..0x56bdbe). Custom values 182..185 clamp count to 256
 *   (cmovg at 0x56b667) with ofs passed raw to leaf 0x560da0.
 * - Extra switch/mode: local cases 300..306/23/57..64 at
 *   0x56a461..0x56a664 bound idx unsigned <=3 and read the 3-byte
 *   exist/enable/value records (leaves 0x66cbe0/0x66cc00/0x66cc20/
 *   0x66cc50). Global switch 14/15/17 (0x56cf37) and global mode
 *   164/165/166 (0x56cfba) and object-disp 189/190/191 (0x56ce7b) bound
 *   idx signed < vector size; the vectors are built by 0x619720/0x6197a0/
 *   0x619820 with fixed cfg counts preset to 4 (0x6959a8/0x695b04) and
 *   ONOFF bytes parsed setne(%d) by the loader (e.g. 0x69b368/0x69b3c5).
 * - Extra values 330/331 at 0x56d9a5/0x56d9d6 both compare idx against
 *   cfg+0x194 (SYSTEM.EXTRA_INT_VALUE.CNT, validated [0..256] at
 *   0x69a3f6..0x69a406; the STR count at cfg+0x598 is not consulted).
 * - End game 242 at 0x56a882 calls leaf 0x66caa0: arg0 confirm prompt
 *   0x61ab30 cancels on IDNO=7 (0x66cad7), arg2 plays SE.004 (0x66cb02).
 *
 * All functions take the player state directly (plain-object `.call()`
 * compatible): SiglusPlayer.command() delegates with
 * `this as unknown as SiglusSyscomCommandsState`. Player helper methods
 * are honored when present on the state (prototype receivers and test
 * doubles); otherwise the extracted fallbacks below run.
 */

export interface SiglusSyscomSave extends SiglusSlotSave {
  customValues?: number[];
  message?: {text: readonly {text: string}[]};
  vm?: unknown;
}

export interface SiglusSyscomCommandsState {
  game: {
    config: ReadonlyMap<string, string>;
    pack: {sceneNames: string[]; commandNames: string[]};
    appendDir?: string;
    appendName?: string;
    saveKey: string;
  };
  audio: SiglusAudio;
  display: SiglusDisplay;
  configuration: SiglusConfiguration;
  vm: SiglusVm;
  root: HTMLElement;
  joypad: SiglusJoypad;
  windowDisplay?: SiglusDisplay['windowDisplay'];
  movies?: {playing: boolean; setVolume?: (attenuation: number) => void};
  playback: PlaybackSettings;
  playbackDefaults: PlaybackSettings;
  options?: Map<SystemOption, boolean>;
  screenSettings: SiglusScreenSettings;
  defaultScreenSettings: SiglusScreenSettings;
  messageFont: SiglusFontSettings;
  defaultMessageFont: SiglusFontSettings;
  moviePlayer: SiglusMoviePlayer;
  filterColor: [number, number, number, number];
  filterDefaults: [number, number, number, number];
  syscomMenus?: SyscomMenus;
  backlog: SiglusHistoryEntry[];
  historyPoints: WeakMap<SiglusHistoryEntry, unknown>;
  historyTarget?: SiglusSyscomSave;
  historyTargetPoint?: unknown;
  msgbackCurrentPoint?: unknown;
  historyOpen: boolean;
  pageAlreadyRead?: boolean;
  saves: Map<number, SiglusSyscomSave>;
  quickSaves: Map<number, SiglusSyscomSave>;
  endSaves: Map<number, SiglusSyscomSave>;
  innerSaves: Map<number, SiglusSyscomSave>;
  savePoint?: SiglusSyscomSave;
  saveTitle?: string;
  selectionSaves: SiglusSyscomSave[];
  selectedSave?: SiglusSyscomSave;
  systemCallActive: boolean;
  pendingLoadSound: boolean;
  pendingLoadWipe: boolean;
  pages: number;
  readSkipEnabled: boolean;
  autoSkipEnabled: boolean;
  autoEnabled: boolean;
  userMessageHidden: boolean;
  messageHidden: boolean;
  waitingForPage?: boolean;
  wait?: (value: number) => void;
  dialogConfirmEnabled: boolean;
  systemMenuEnabled: boolean;
  mwndBtnTouchEnabled: boolean;
  messageButtonsEnabled: boolean;
  disabledMessageButtons: Set<number>;
  localExtraSwitches: Map<number, number>;
  localExtraSwitchEnable: Map<number, number>;
  localExtraSwitchExist: Map<number, number>;
  localExtraModeValues: Map<number, number>;
  localExtraModeEnable: Map<number, number>;
  localExtraModeExist: Map<number, number>;
  localExtraModes?: Map<number, number>;
  objectDispFlags?: Map<number, number>;
  mouseCursorHideEnabled?: boolean;
  mouseCursorHideTime?: number;
  mouseCursorLastMoveAt?: number;
  closeHistory?: () => void;
  groupProps?: Map<string, number>;
  globalExtraSwitches: Map<number, boolean>;
  voiceMode: number;
  voiceSpeedRate: number;
  voiceSpeedSwitches: [boolean, boolean, boolean];
  lastKoeNo: number;
  lastKoeChar: number;
  activeKoeNo?: number;
  activeKoeCharaNo?: number;
  activeKoeJitanFlag?: number;
  captureBuffer?: Uint8Array;
  captureSize?: readonly [number, number];
  shareCapture?: Uint8Array;
  playTimeBase?: bigint;
  playTimeStartedAt?: number;
  pendingFrameWatchers: Set<{flag: number; slot: number; command: string}>;
  pendingText: boolean;
  objectsDirty: boolean;
  timeStopped: boolean;
  mouseCursorNo: number;
  scriptMsgBackDisabled?: boolean;
  scriptMsgBackDispOff?: boolean;
  shortcutDisabled?: boolean;
  scriptHideMwndDisabled?: boolean;
  endMsgByKeyDisabled?: boolean;
  scriptMessageNowait?: boolean;
  scriptHistoryRecordingDisabled?: boolean;
  scriptAutoSavePointDisabled?: boolean;
  scriptKoeDontStopOn?: boolean;
  scriptKoeDontStopOff?: boolean;
  scriptMwndOpenAnimeForce?: boolean;
  keyWaitDisabled?: boolean;
  scriptFlag10?: boolean;
  skipTriggerArmed?: boolean;
  skipTriggerFired?: boolean;
  msgAsyncMode?: boolean;
  msgAsyncModeOnce?: boolean;
  msgAsyncMode377?: boolean;
  scriptAutoMode?: boolean;
  scriptAutoModeMojiWait?: number;
  scriptAutoModeMinWait?: number;
  scriptFlag96?: boolean;
  scriptBgmFade?: boolean;
  scriptFlag68?: boolean;
  scriptFlag69?: boolean;
  scriptFlag70?: boolean;
  scriptMouseCursorHideOnoff?: number;
  scriptMouseCursorHideTime?: number;
  scriptMessageAnimationsDisabled?: boolean;
  skipUnreadOverride?: boolean;
  skipAllowed?: boolean;
  mouseMoveByKeyDisabled?: boolean;
  scriptFont?: ScriptFontOverride;
  joypadModeOverride?: number;
  scriptMouseCursorForceHidden?: boolean;
  cgTableDisabled?: boolean;
  pcmEvents: Map<number, {cancel: (stopSound?: boolean) => void}>;
  frameActions: Map<string, unknown>;
  frameActionCounters: Map<string, unknown>;
  pendingButtonCalls: {scene: string; command: string}[];
  lastSelectionMessage: string;
  activeGroups: Set<number>;
  cancelGroups: Set<number>;
  groupCancelSe: Map<number, number>;
  backButtonGroups: Map<number, import('./button-groups.js').SiglusPendingGroup>;
  decisions: Map<number, number>;
  lastGroupResults: Map<number, number>;
  groupHitNos: Map<number, number>;
  groupPushedNos: Map<number, number>;
  lastGroupActions: Map<number, number>;
  messageFilterFiles: Map<number, string>;
  messageFrameFiles: Map<number, string>;
  mwndWindowOverrides: Map<number, SiglusMwndWindowOverride>;
  stageEffects?: Map<string, unknown>;
  maskEvents?: Map<string, unknown>;
  worldsByPage?: Map<number, unknown>;
  btnSelItemsByPage?: Map<number, unknown>;
  sceneCounters: Map<number, unknown>;
  saveOverwriteConfirm?: (slot: number) => boolean | Promise<boolean>;
  endGameConfirm?: () => boolean | Promise<boolean>;
  /**
   * Host MessageBox hooks for the load-family confirm prompts (native leaf
   * 0x61ab30): load/quick_load/end_load/inner_load share cfg+0x1476c gated
   * by the confirm arg and the +0x19b dialog flag; return_sel (0x66c8f0,
   * cfg+0x147fc) and return_menu (0x66c9a0, cfg+0x147e4) prompt on arg0
   * with no +0x19b gate. IDNO (7) cancels before any wipe/SE/load queue.
   * Undefined (headless) proceeds, equivalent to IDYES.
   */
  loadConfirm?: () => boolean | Promise<boolean>;
  returnSelConfirm?: () => boolean | Promise<boolean>;
  returnMenuConfirm?: () => boolean | Promise<boolean>;
  saveCount?: (key: string, preset: number, max: number, min?: number) => number;
  syscomMenuFlags?: (menu: SyscomMenu) => SyscomMenuFlags;
  msgBackAvailable?: () => boolean;
  readSkipAvailable?: () => boolean;
  hideMwndAvailable?: () => boolean;
  returnSelAvailable?: () => boolean;
  saveAvailable?: () => boolean;
  loadAvailable?: () => boolean;
  setUserMessageHidden?: (hidden: boolean) => void;
  globalExtraSwitch?: (slot: number) => boolean;
  persistOptions?: () => void;
  persistPlayTime?: () => void;
  totalPlayTime?: () => bigint;
  applyMessageFont?: () => void;
  applyScreenSettings?: () => void;
  applyMovieVolume?: () => void;
  applyVoiceDuck?: () => void;
  setPlaybackOption?: <K extends keyof PlaybackSettings>(
    key: K,
    value: PlaybackSettings[K],
  ) => void;
  setSystemOption?: (option: SystemOption, value?: boolean) => void;
  systemOption?: (option: SystemOption) => boolean;
  joypadModeActive?: () => boolean;
  saveSlot?: (slot: number) => SiglusSyscomSave | undefined;
  newestSlot?: (
    slots: Map<number, SiglusSyscomSave>,
    start?: number,
    count?: number,
    base?: number,
  ) => number;
  writeSlot?: (
    slots: Map<number, SiglusSyscomSave>,
    slot: number,
    save: SiglusSyscomSave,
  ) => Promise<void>;
  updateSlots?: (changes: SiglusSlotChange<SiglusSyscomSave>[]) => Promise<void>;
  playSystemSound?: (id: number) => Promise<void>;
  loadSave?: (save: SiglusSyscomSave) => unknown;
  openHistory?: () => Promise<void>;
  runSystemScene?: (
    scene: string,
    entry: string | number,
    parameters: (string | number)[],
  ) => Promise<unknown>;
  callSystemScene?: (key: string) => Promise<void>;
  releaseSystemObjects?: () => Promise<void>;
  applyScreenEffects?: () => void;
  renderObjects?: () => Promise<void>;
  storeCapture?: (
    name: string,
    x: number,
    y: number,
    options?: {size?: readonly [number, number]},
  ) => Promise<Uint8Array | undefined>;
  captureFileCommand?: (
    member: number,
    args: Argument[],
    named: readonly number[],
  ) => Promise<number>;
  dispose?: () => Promise<void>;
}

type SyscomSaveSlotState = SiglusSaveSlotState<SiglusSyscomSave, unknown>;

function slotState(state: SiglusSyscomCommandsState): SyscomSaveSlotState {
  return state as unknown as SyscomSaveSlotState;
}

function saveCountOf(
  state: SiglusSyscomCommandsState,
  key: string,
  preset: number,
  max: number,
  min = 0,
): number {
  return typeof state.saveCount === 'function'
    ? state.saveCount(key, preset, max, min)
    : siglusSaveCount(slotState(state), key, preset, max, min);
}

function syscomMenuFlagsOf(state: SiglusSyscomCommandsState, menu: SyscomMenu): SyscomMenuFlags {
  if (typeof state.syscomMenuFlags === 'function') return state.syscomMenuFlags(menu);
  return readSyscomMenuFlags((state.syscomMenus ??= {}), state.game?.config, menu);
}

function msgBackAvailableOf(state: SiglusSyscomCommandsState): boolean {
  if (typeof state.msgBackAvailable === 'function') return state.msgBackAvailable();
  return isSyscomMsgBackAvailable(
    syscomMenuFlagsOf(state, 'MSG_BACK'),
    Boolean(state.scriptMsgBackDisabled),
    state.backlog?.length ?? 0,
  );
}

function saveAvailableOf(state: SiglusSyscomCommandsState): boolean {
  if (typeof state.saveAvailable === 'function') return state.saveAvailable();
  return isSyscomSaveAvailable(syscomMenuFlagsOf(state, 'SAVE'), Boolean(state.savePoint));
}

function loadAvailableOf(state: SiglusSyscomCommandsState): boolean {
  if (typeof state.loadAvailable === 'function') return state.loadAvailable();
  return isSyscomLoadAvailable(syscomMenuFlagsOf(state, 'LOAD'));
}

function hideMwndAvailableOf(state: SiglusSyscomCommandsState): boolean {
  if (typeof state.hideMwndAvailable === 'function') return state.hideMwndAvailable();
  return isSyscomHideMwndAvailable(
    syscomMenuFlagsOf(state, 'HIDE_MWND'),
    Boolean(state.scriptHideMwndDisabled),
  );
}

function returnSelAvailableOf(state: SiglusSyscomCommandsState): boolean {
  if (typeof state.returnSelAvailable === 'function') return state.returnSelAvailable();
  return isSyscomReturnSelAvailable(
    syscomMenuFlagsOf(state, 'RETURN_SEL'),
    state.selectionSaves?.length ?? 0,
  );
}

function readSkipAvailableOf(state: SiglusSyscomCommandsState): boolean {
  if (typeof state.readSkipAvailable === 'function') return state.readSkipAvailable();
  return isSyscomReadSkipAvailable(
    syscomMenuFlagsOf(state, 'READ_SKIP'),
    Boolean(state.pageAlreadyRead),
    Boolean(state.skipUnreadOverride),
    systemOptionOf(state, 'SKIP_UNREAD_MESSAGE_ONOFF'),
  );
}

function setUserMessageHiddenOf(state: SiglusSyscomCommandsState, hidden: boolean): void {
  if (typeof state.setUserMessageHidden === 'function') {
    state.setUserMessageHidden(hidden);
    return;
  }
  if (hidden && !syscomMenuFlagsOf(state, 'HIDE_MWND')[1]) return;
  if (hidden) state.readSkipEnabled = state.autoEnabled = false;
  state.userMessageHidden = hidden;
  state.display?.setMessageDisplayed(!hidden && !state.messageHidden);
  if (hidden && state.waitingForPage) state.wait?.(4);
}

function globalExtraSwitchOf(state: SiglusSyscomCommandsState, slot: number): boolean {
  if (typeof state.globalExtraSwitch === 'function') return state.globalExtraSwitch(slot);
  // Loader stores GLOBAL_EXTRA_SWITCH.%d.ONOFF setne(%d) (0x69b3c5).
  return (
    state.globalExtraSwitches?.get(slot) ??
    configIntPrefix(
      state.game?.config?.get(`CONFIG.GLOBAL_EXTRA_SWITCH.${String(slot).padStart(3, '0')}.ONOFF`),
      0,
    ) !== 0
  );
}

function systemOptionOf(state: SiglusSyscomCommandsState, option: SystemOption): boolean {
  // 1.1.141.3: PLAY_SILENT_SOUND is the runtime byte [0xae1a30]+0xe loaded from
  // system.ini (#DS.PLAY_SILENT_SOUND, 0x65f9e9/0x65fa1d), not a Gameexe
  // CONFIG option: the Gameexe PLAY_SILENT_SOUND . ONOFF branch (0x69b58f)
  // parses without storing, and syscom 257 (0x56d302) resets it to 0.
  if (option === 'PLAY_SILENT_SOUND_ONOFF') return state.options?.get(option) ?? false;
  if (typeof state.systemOption === 'function') return state.systemOption(option);
  // 1.1.141.3 loader stores setne(%d) for every CONFIG.*.ONOFF byte (e.g.
  // KOE_DONT_STOP at 0x69b54b), so any nonzero %d value is on.
  const configKey = 'CONFIG.' + option.replace(/_ONOFF$/, '.ONOFF');
  return (
    state.options?.get(option) ??
    configIntPrefix(
      state.game?.config?.get(configKey) ?? state.game?.config?.get('CONFIG.' + option),
      0,
    ) !== 0
  );
}

function persistOptionsOf(state: SiglusSyscomCommandsState): void {
  if (typeof state.persistOptions === 'function') {
    state.persistOptions();
    return;
  }
  try {
    const storage = (globalThis as {localStorage?: Storage}).localStorage;
    const saveKey = state.game?.saveKey;
    if (!storage || !saveKey) return;
    storage.setItem(
      saveKey + ':options',
      JSON.stringify({
        ...Object.fromEntries(state.options ?? []),
        globalExtraSwitches: Object.fromEntries(state.globalExtraSwitches ?? []),
        font: state.messageFont?.name,
        fontBold: state.messageFont?.bold,
        fontShadow: state.messageFont?.shadow,
        fontShowProportional: state.messageFont?.showProportional,
        fullscreen: state.screenSettings?.fullscreen,
        screen: state.screenSettings,
        moviePlayer: state.moviePlayer,
        playback: state.playback,
        joypad: state.joypad?.settings,
        filter: state.filterColor,
        voiceSpeedSwitches: state.voiceSpeedSwitches,
        voiceSpeedRate: state.voiceSpeedRate,
      }),
    );
  } catch {
    // Best-effort fallback for plain states; host persistence is optional.
  }
}

function setSystemOptionOf(
  state: SiglusSyscomCommandsState,
  option: SystemOption,
  value?: boolean,
): void {
  if (typeof state.setSystemOption === 'function') {
    state.setSystemOption(option, value);
    return;
  }
  const options = (state.options ??= new Map());
  if (value === undefined) options.delete(option);
  else options.set(option, value);
  persistOptionsOf(state);
}

function setPlaybackOptionOf<K extends keyof PlaybackSettings>(
  state: SiglusSyscomCommandsState,
  key: K,
  value: PlaybackSettings[K],
): void {
  if (typeof state.setPlaybackOption === 'function') {
    state.setPlaybackOption(key, value);
    return;
  }
  if (!state.playback || state.playback[key] === value) return;
  state.playback[key] = value;
  persistOptionsOf(state);
}

function windowDisplayOf(state: SiglusSyscomCommandsState): SiglusDisplay['windowDisplay'] {
  return state.windowDisplay ?? state.display.windowDisplay;
}

function applyScreenSettingsOf(state: SiglusSyscomCommandsState): void {
  if (typeof state.applyScreenSettings === 'function') {
    state.applyScreenSettings();
    return;
  }
  const windowDisplay = windowDisplayOf(state);
  windowDisplay.setPresentation(state.screenSettings);
  if (windowDisplay.isExpanded !== state.screenSettings.fullscreen)
    windowDisplay.setFullscreen(state.screenSettings.fullscreen);
}

function applyVoiceDuckOf(state: SiglusSyscomCommandsState): void {
  if (typeof state.applyVoiceDuck === 'function') {
    state.applyVoiceDuck();
    return;
  }
  state.audio?.setVoiceDuck(state.playback.voiceDuckEnabled ? state.playback.voiceDuckLevel : 255);
}

function applyMovieVolumeOf(state: SiglusSyscomCommandsState): void {
  if (typeof state.applyMovieVolume === 'function') {
    state.applyMovieVolume();
    return;
  }
  if (!state.movies?.playing || !state.audio) return;
  const slot = Math.max(0, Math.min(255, Math.round(state.audio.volume('MOV') * 255)));
  const gain =
    state.moviePlayer === 'mci'
      ? Math.trunc((slot * 1000) / 255) / 1000
      : Math.trunc((slot * 100) / 255) / 100;
  state.movies.setVolume?.(gain > 0 ? 2000 * Math.log10(gain) : -10000);
}

function applyMessageFontOf(state: SiglusSyscomCommandsState): void {
  if (typeof state.applyMessageFont === 'function') {
    state.applyMessageFont();
    return;
  }
  const base: SiglusFontSettings = state.messageFont ?? {
    name: '',
    bold: false,
    shadow: 0,
    showProportional: false,
  };
  const overrides = state.scriptFont;
  const font = overrides
    ? {
        ...base,
        name: overrides.name || base.name,
        bold:
          overrides.bold !== undefined && overrides.bold >= 0 ? Boolean(overrides.bold) : base.bold,
        shadow:
          overrides.shadow !== undefined && overrides.shadow >= 0 ? overrides.shadow : base.shadow,
      }
    : base;
  state.display?.setMessageFont(font.name, font.bold, font.shadow);
}

function joypadModeActiveOf(state: SiglusSyscomCommandsState): boolean {
  if (typeof state.joypadModeActive === 'function') return state.joypadModeActive();
  return resolveJoypadModeActive(state as unknown as SiglusCursorShortcutState);
}

function startPlayTimeOf(state: SiglusSyscomCommandsState): number {
  if (state.playTimeStartedAt === undefined) {
    const stored = globalThis.localStorage?.getItem(state.game.saveKey + ':play-time');
    state.playTimeBase =
      stored && /^-?\d{1,19}$/.test(stored) ? BigInt.asIntN(64, BigInt(stored)) : 0n;
    state.playTimeStartedAt = Math.trunc(siglusRealNow(state as unknown as SiglusClockState));
  }
  return state.playTimeStartedAt;
}

function totalPlayTimeOf(state: SiglusSyscomCommandsState): bigint {
  if (typeof state.totalPlayTime === 'function') return state.totalPlayTime();
  const startedAt = startPlayTimeOf(state);
  return BigInt.asIntN(
    64,
    (state.playTimeBase ?? 0n) +
      BigInt(Math.trunc(siglusRealNow(state as unknown as SiglusClockState)) - startedAt),
  );
}

function persistPlayTimeOf(state: SiglusSyscomCommandsState): void {
  if (typeof state.persistPlayTime === 'function') {
    state.persistPlayTime();
    return;
  }
  if (state.playTimeStartedAt === undefined) return;
  try {
    globalThis.localStorage?.setItem(
      state.game.saveKey + ':play-time',
      totalPlayTimeOf(state).toString(),
    );
  } catch (error) {
    console.warn('Could not save Siglus play time', error);
  }
}

function saveSlotOf(state: SiglusSyscomCommandsState, slot: number): SiglusSyscomSave | undefined {
  return typeof state.saveSlot === 'function'
    ? state.saveSlot(slot)
    : siglusSaveSlot(slotState(state), slot);
}

function newestSlotOf(
  state: SiglusSyscomCommandsState,
  slots: Map<number, SiglusSyscomSave>,
  start = 0,
  count = Infinity,
  base = 0,
): number {
  return typeof state.newestSlot === 'function'
    ? state.newestSlot(slots, start, count, base)
    : siglusNewestSlot(slotState(state), slots, start, count, base);
}

function requireSlotWriter(
  state: SiglusSyscomCommandsState,
): NonNullable<SiglusSyscomCommandsState['writeSlot']> {
  if (typeof state.writeSlot !== 'function')
    throw new Error('Siglus syscom save command requires writeSlot');
  // Bind: SiglusPlayer.writeSlot is a prototype method reached via
  // `this as unknown as SiglusSyscomCommandsState` (plain-object .call()
  // receivers included); returning it unbound loses `this.updateSlots`.
  // Native syscom 182/183/185 save-value paths: 0x568857, 0x56b64d, 0x56b57e.
  return state.writeSlot.bind(state);
}

async function writeSlotOf(
  state: SiglusSyscomCommandsState,
  slots: Map<number, SiglusSyscomSave>,
  slot: number,
  save: SiglusSyscomSave,
): Promise<void> {
  await requireSlotWriter(state)(slots, slot, save);
}

async function updateSlotsOf(
  state: SiglusSyscomCommandsState,
  changes: SiglusSlotChange<SiglusSyscomSave>[],
): Promise<void> {
  if (typeof state.updateSlots === 'function') {
    await state.updateSlots(changes);
    return;
  }
  const writeSlot = requireSlotWriter(state);
  for (const [slots, slot, save] of changes) {
    if (save) await writeSlot(slots, slot, save);
    else slots.delete(slot);
  }
}

async function playSystemSoundOf(state: SiglusSyscomCommandsState, id: number): Promise<void> {
  if (typeof state.playSystemSound === 'function') {
    await state.playSystemSound(id);
    return;
  }
  if (id < 0) return;
  const name = state.game?.config?.get(`SE.${String(id).padStart(3, '0')}`)?.split('"')[1];
  if (name) state.audio?.effectStart('se', name);
}

function loadSaveOf(state: SiglusSyscomCommandsState, save: SiglusSyscomSave): unknown {
  if (typeof state.loadSave !== 'function')
    throw new Error('Siglus syscom load command requires loadSave');
  return state.loadSave(save);
}

async function openHistoryOf(state: SiglusSyscomCommandsState): Promise<void> {
  if (typeof state.openHistory !== 'function')
    throw new Error('Siglus syscom open-history command requires openHistory');
  await state.openHistory();
}

async function runSystemSceneOf(
  state: SiglusSyscomCommandsState,
  scene: string,
  entry: string | number,
  parameters: (string | number)[],
): Promise<unknown> {
  if (typeof state.runSystemScene !== 'function')
    throw new Error('Siglus syscom call command requires runSystemScene');
  return state.runSystemScene(scene, entry, parameters);
}

async function callSystemSceneOf(state: SiglusSyscomCommandsState, key: string): Promise<void> {
  if (typeof state.callSystemScene === 'function') {
    await state.callSystemScene(key);
    return;
  }
  const [scene, label] = state.game.config.get(key)?.split(',') ?? [];
  const name = scene?.split('"')[1];
  if (!name) throw new Error(`Missing Siglus ${key}`);
  await runSystemSceneOf(state, name, label?.split('"')[1] ?? Number(label ?? 0), []);
}

async function releaseSystemObjectsOf(state: SiglusSyscomCommandsState): Promise<void> {
  if (typeof state.releaseSystemObjects !== 'function')
    throw new Error('Siglus syscom return-to-menu command requires releaseSystemObjects');
  await state.releaseSystemObjects();
}

function applyScreenEffectsOf(state: SiglusSyscomCommandsState): void {
  if (typeof state.applyScreenEffects === 'function') state.applyScreenEffects();
}

async function renderObjectsOf(state: SiglusSyscomCommandsState): Promise<void> {
  if (typeof state.renderObjects === 'function') await state.renderObjects();
}

async function storeCaptureOf(
  state: SiglusSyscomCommandsState,
  name: string,
  x: number,
  y: number,
  options?: {size?: readonly [number, number]},
): Promise<Uint8Array | undefined> {
  if (typeof state.storeCapture !== 'function') return undefined;
  return state.storeCapture(name, x, y, options);
}

async function captureFileCommandOf(
  state: SiglusSyscomCommandsState,
  member: number,
  args: Argument[],
  named: readonly number[],
): Promise<number> {
  if (typeof state.captureFileCommand !== 'function') return 0;
  return state.captureFileCommand(member, args, named);
}

function disposeOf(state: SiglusSyscomCommandsState): Promise<void> {
  return typeof state.dispose === 'function' ? state.dispose() : Promise.resolve();
}

/**
 * Native 0x56d9a5/0x56d9d6: both extra-value getters bound idx against the
 * SYSTEM.EXTRA_INT_VALUE.CNT field (cfg+0x194, loader-validated to
 * [0..256] at 0x69a3f6..0x69a406, preset 0 when absent/invalid).
 */
function systemExtraValueCount(state: SiglusSyscomCommandsState): number {
  const cnt = configIntPrefix(state.game?.config?.get('SYSTEM.EXTRA_INT_VALUE.CNT'), 0);
  return cnt >= 0 && cnt <= 256 ? cnt : 0;
}

export async function siglusSyscomCommand(
  state: SiglusSyscomCommandsState,
  member: number | undefined,
  command: SiglusCommand,
): Promise<Value | undefined> {
  const {args} = command;
  const n = (i: number) => Number(args[i] ?? 0);
  const s = (i: number) => String(args[i] ?? '');

  // 1.1.141.3 reads the configured normal and quick slot counts directly.
  if (member === 68) return saveCountOf(state, 'SAVE.CNT', 10, 10000);
  if (member === 168) return saveCountOf(state, 'QUICK_SAVE.CNT', 3, 10000);
  if (member === 208) return Number(state.autoSkipEnabled);
  if (member === 5) {
    // 1.1.141.3 0x66b460: reset runtime toggles (*DAT_00ae19e0 = 0: readSkip, autoSkip, hideMwnd),
    // all SYSCOMMENU exist/enable flags, and local_extra switch/mode state back to Gameexe defaults.
    state.readSkipEnabled = false;
    state.autoSkipEnabled = false;
    if (state.userMessageHidden) setUserMessageHiddenOf(state, false);
    state.syscomMenus = undefined;
    state.localExtraSwitches?.clear();
    state.localExtraSwitchEnable?.clear();
    state.localExtraSwitchExist?.clear();
    state.localExtraModeValues?.clear();
    state.localExtraModeEnable?.clear();
    state.localExtraModeExist?.clear();
    return 0;
  }
  if (member !== undefined) {
    const menuEntry = (
      Object.entries(syscomMenuFirstMember) as [keyof typeof syscomMenuFirstMember, number][]
    ).find(([, first]) => member >= first && member <= first + 4);
    if (menuEntry) {
      const [menu, first] = menuEntry;
      const operation = member - first;
      // 1.1.141.3 0x56a67d..0x56ad83: set/get enable, set/get exist, then check availability.
      const [exists, enabled] = syscomMenuFlagsOf(state, menu);
      if (operation === 1) return Number(enabled);
      if (operation === 3) return Number(exists);
      if (operation === 4) {
        if (menu === 'MSG_BACK') return Number(msgBackAvailableOf(state));
        if (menu === 'READ_SKIP') return Number(readSkipAvailableOf(state));
        if (menu === 'HIDE_MWND') return Number(hideMwndAvailableOf(state));
        if (menu === 'RETURN_SEL') return Number(returnSelAvailableOf(state));
        if (menu === 'SAVE') return Number(saveAvailableOf(state));
        if (menu === 'LOAD') return Number(loadAvailableOf(state));
        return Number(exists && enabled);
      }
      const flags: SyscomMenuFlags =
        operation === 0 ? [exists, Boolean(n(0))] : [Boolean(n(0)), enabled];
      state.syscomMenus = {...state.syscomMenus, [menu]: flags};
      // Native READ_SKIP setters 202/204 (0x56a21d/0x56a249) fall into the
      // 0x56a1f3 gate (leaf 0x66b750): clear the read-skip byte when the
      // menu is no longer available.
      if (menu === 'READ_SKIP' && !readSkipAvailableOf(state)) state.readSkipEnabled = false;
      return 0;
    }
  }
  // 1.1.141.3 0x56a6eb reads byte [0xae1a90]+0x168 with cmp/setne (1 for any nonzero).
  if (member === 329) return Number(Boolean(state.historyOpen));
  // 1.1.141.3 0x56da2d: clears the input-manager idle counter at
  // [0xae1a34]+0x110, which the cursor auto-hide compares at 0x68cf18.
  if (member === 332) {
    state.mouseCursorLastMoveAt = siglusRealNow(state as unknown as SiglusClockState);
    return 0;
  }
  // Native 0x62f510 tests the input mode in the current context.
  if (member === 333) return Number(joypadModeActiveOf(state));
  if (member === 334) {
    // 1.1.141.3 opens cfg_wnd_solo_joypad, resource 302 (0x56c1da, 0x54c760).
    await state.configuration.joypad(state.joypad.settings, (settings) => {
      state.joypad.settings = settings;
      persistOptionsOf(state);
    });
    state.display.stage.focus({preventScroll: true});
    return 0;
  }
  if (member !== undefined && member >= 300 && member <= 306) {
    // 1.1.141.3 0x56a461..0x56a54c & 0x699d00:
    // SYSCOMMENU.LOCAL_EXTRA_SWITCH.%03d = exist, enable, default_onoff, label (idx in 0..3).
    const idx = n(0) | 0;
    const cfgField = (field: number): number => {
      if (idx < 0 || idx > 3) return 0;
      const raw = state.game.config.get(
        `SYSCOMMENU.LOCAL_EXTRA_SWITCH.${String(idx).padStart(3, '0')}`,
      );
      const parts = raw?.split(',');
      return parts && parts.length > field
        ? Number((Number.parseInt(parts[field]!, 10) || 0) !== 0)
        : 0;
    };
    if (member === 300) {
      if (idx >= 0 && idx <= 3) state.localExtraSwitches.set(idx, Number(Boolean(n(1))));
      return 0;
    }
    if (member === 301) {
      if (idx < 0 || idx > 3) return 0;
      return state.localExtraSwitches.get(idx) ?? cfgField(2);
    }
    if (member === 302) {
      if (idx >= 0 && idx <= 3) state.localExtraSwitchEnable.set(idx, Number(Boolean(n(1))));
      return 0;
    }
    if (member === 303) {
      if (idx < 0 || idx > 3) return 0;
      return state.localExtraSwitchEnable.get(idx) ?? cfgField(1);
    }
    if (member === 304) {
      if (idx >= 0 && idx <= 3) state.localExtraSwitchExist.set(idx, Number(Boolean(n(1))));
      return 0;
    }
    if (member === 305) {
      if (idx < 0 || idx > 3) return 0;
      return state.localExtraSwitchExist.get(idx) ?? cfgField(0);
    }
    // member === 306: check_local_extra_switch_enable (0x66cc20: exist && enable)
    if (idx < 0 || idx > 3) return 0;
    const exist = state.localExtraSwitchExist.get(idx) ?? cfgField(0);
    const enable = state.localExtraSwitchEnable.get(idx) ?? cfgField(1);
    return Number(Boolean(exist && enable));
  }
  if (
    member === 23 ||
    member === 57 ||
    member === 58 ||
    member === 59 ||
    member === 62 ||
    member === 63 ||
    member === 64
  ) {
    // 1.1.141.3 0x56a564..0x56a651 & 0x66cc50 & 0x699d00 lines 3245-3249:
    // SYSCOMMENU.LOCAL_EXTRA_MODE.%03d = exist, enable, default_value, label (idx in 0..3).
    const idx = n(0) | 0;
    const cfgField = (field: number): number => {
      if (idx < 0 || idx > 3) return 0;
      const raw = state.game.config.get(
        `SYSCOMMENU.LOCAL_EXTRA_MODE.${String(idx).padStart(3, '0')}`,
      );
      const parts = raw?.split(',');
      if (!parts || parts.length <= field) return 0;
      const v = Number.parseInt(parts[field]!, 10) || 0;
      return field === 2 ? v : Number(v !== 0);
    };
    if (member === 23) {
      if (idx >= 0 && idx <= 3) state.localExtraModeValues.set(idx, n(1) | 0);
      return 0;
    }
    if (member === 57) {
      if (idx < 0 || idx > 3) return 0;
      return state.localExtraModeValues.get(idx) ?? cfgField(2);
    }
    if (member === 58) {
      if (idx >= 0 && idx <= 3) state.localExtraModeEnable.set(idx, Number(Boolean(n(1))));
      return 0;
    }
    if (member === 59) {
      if (idx < 0 || idx > 3) return 0;
      return state.localExtraModeEnable.get(idx) ?? cfgField(1);
    }
    if (member === 62) {
      if (idx >= 0 && idx <= 3) state.localExtraModeExist.set(idx, Number(Boolean(n(1))));
      return 0;
    }
    if (member === 63) {
      if (idx < 0 || idx > 3) return 0;
      return state.localExtraModeExist.get(idx) ?? cfgField(0);
    }
    // member === 64: check_local_extra_mode_enable (0x66cc50: exist && enable)
    if (idx < 0 || idx > 3) return 0;
    const exist = state.localExtraModeExist.get(idx) ?? cfgField(0);
    const enable = state.localExtraModeEnable.get(idx) ?? cfgField(1);
    return Number(Boolean(exist && enable));
  }
  if (member === 14 || member === 15 || member === 17) {
    // Native 0x56cf37..0x56cf96: slot is signed-checked against the
    // global-extra-switch vector (fixed count 4, preset at 0x695b04);
    // out-of-range sets/init are no-ops and gets return 0 (0x56a5a5).
    const slot = n(0) | 0;
    if (member === 17)
      return Number(slot >= 0 && slot <= 3 ? globalExtraSwitchOf(state, slot) : false);
    if (slot >= 0 && slot <= 3) {
      if (member === 15) state.globalExtraSwitches.delete(slot);
      else state.globalExtraSwitches.set(slot, Boolean(n(1)));
      persistOptionsOf(state);
      for (const watcher of messageFrameWatchers)
        if (watcher.slot === slot && state.game.pack.commandNames.includes(watcher.command))
          state.pendingFrameWatchers.add(watcher);
    }
    return 0;
  }
  const sceneKeys = ['CANCEL_SCENE', 'SAVE_SCENE', 'LOAD_SCENE', 'CONFIG_SCENE'] as const;
  const sceneKey = member === undefined ? undefined : sceneKeys[member];
  if (sceneKey) {
    // 1.1.141.3 system-menu cases 0..3 (0x56a0e3/0x56ac8e/0x56ad0e/0x56c067)
    // call leaves 0x66b680/0x66ba70/0x66bb00/0x66cb90, which search the
    // configured scene-name vector via 0x669940: a missing name logs at
    // severity 9 (0x6699a7) and the case still jumps to the success tail
    // 0x56db0f, so an absent CONFIG_SCENE-style key is a handled no-op
    // (never a throw / unhandled fall-through).
    if (!state.game.config.get(sceneKey)?.split(',')[0]?.split('"')[1]) return 0;
    await callSystemSceneOf(state, sceneKey);
    return 0;
  }
  if (member === 4 || member === 99) {
    if (member === 4) {
      // 1.1.141.3 0x56c1f6: arg 0 -> windowed leaf 0x6241e0, arg 1 -> fullscreen
      // leaf 0x6242e0, any other value jumps straight to the success tail
      // 0x56db0f (no state change, no apply). Boolean(n(0)) wrongly mapped
      // out-of-range args such as 2 or -1 to fullscreen.
      const arg = n(0) | 0;
      if (arg !== 0 && arg !== 1) return 0;
      state.screenSettings.fullscreen = arg === 1;
    } else {
      state.screenSettings.fullscreen = state.defaultScreenSettings.fullscreen;
    }
    state.screenSettings.fullscreenLayout = windowDisplayOf(state).fullscreenLayout;
    applyScreenSettingsOf(state);
    persistOptionsOf(state);
    return 0;
  }
  if (member === 9) return Number(windowDisplayOf(state).isExpanded);
  if (member === 138) {
    await state.configuration.screen(
      {
        ...state.screenSettings,
        fullscreen: windowDisplayOf(state).isExpanded,
        fullscreenLayout: windowDisplayOf(state).fullscreenLayout,
      },
      state.defaultScreenSettings,
      (settings) => {
        state.screenSettings = settings;
        applyScreenSettingsOf(state);
        persistOptionsOf(state);
      },
    );
    state.display.stage.focus({preventScroll: true});
    return 0;
  }
  if (member === 140) {
    // 1.1.102.1 (0x540cf6): Ccfg_wnd_solo_automode opens dialog resource 115.
    await state.configuration.autoMode(
      state.playback,
      state.playbackDefaults,
      playbackLimits,
      (settings) => {
        state.playback.autoCharacterWait = settings.autoCharacterWait;
        state.playback.autoMinimumWait = settings.autoMinimumWait;
        persistOptionsOf(state);
      },
    );
    state.display.stage.focus({preventScroll: true});
    return 0;
  }
  if (member === 142) {
    await state.configuration.font(
      state.messageFont,
      state.defaultMessageFont,
      state.display.fontChoices,
      (settings) => {
        state.messageFont = settings;
        applyMessageFontOf(state);
        persistOptionsOf(state);
      },
    );
    state.display.stage.focus({preventScroll: true});
    return 0;
  }
  if (member === 167) {
    state.moviePlayer = await state.configuration.moviePlayer(state.moviePlayer);
    persistOptionsOf(state);
    state.display.stage.focus({preventScroll: true});
    return 0;
  }
  if (member === 283) {
    state.messageFont.name = s(0);
    applyMessageFontOf(state);
    persistOptionsOf(state);
    return 0;
  }
  if (member === 326) {
    // 1.1.141.3 0x56d34b: init_font_name resets font name to Gameexe default.
    state.messageFont.name = state.defaultMessageFont.name;
    applyMessageFontOf(state);
    persistOptionsOf(state);
    return 0;
  }
  if (member === 284) return state.messageFont.name;
  if (member === 285) {
    // 1.1.141.3 0x56d389: exact length + word search (0x53df10) of the
    // registered font list; returns 1 iff found else 0 (no throw).
    return Number(state.display.fontChoices?.some((font) => font.name === s(0)) ?? false);
  }
  if (member === 296) {
    // 1.1.141.3 0x56d3eb: set_font_bold (+0x134).
    state.messageFont.bold = Boolean(n(0));
    applyMessageFontOf(state);
    persistOptionsOf(state);
    return 0;
  }
  if (member === 297) {
    // 1.1.141.3 0x56d43a: set_font_shadow (+0x138).
    state.messageFont.shadow = n(0) | 0;
    applyMessageFontOf(state);
    persistOptionsOf(state);
    return 0;
  }
  if (member === 298) {
    state.messageFont.bold = state.defaultMessageFont.bold;
    applyMessageFontOf(state);
    persistOptionsOf(state);
    return 0;
  }
  if (member === 299) {
    state.messageFont.shadow = state.defaultMessageFont.shadow;
    applyMessageFontOf(state);
    persistOptionsOf(state);
    return 0;
  }
  if (member === 307) return Number(state.messageFont.bold);
  if (member === 308) return state.messageFont.shadow;
  if (member === 10) return Number(state.dialogConfirmEnabled);
  if (member === 80 || member === 108) {
    // 1.1.141.3 0x56d073/0x56d08d: set/init confirmation dialog flag (+0x19b).
    state.dialogConfirmEnabled = member === 80 ? Boolean(n(0)) : true;
    return 0;
  }
  if (member === 189 || member === 190 || member === 191) {
    // 1.1.141.3 0x56ce7b..0x56cefc & 0x619720: object_disp_flag (+0x170), default CONFIG.OBJECT_DISP.%03d.ONOFF.
    // Native bounds idx against the vector (fixed count 4, preset at
    // 0x6959a8): negative/OOB sets are no-ops and gets return 0. The
    // loader stores ONOFF setne(%d) (0x69b368), so any nonzero %d wins.
    const idx = n(0) | 0;
    const map = (state.objectDispFlags ??= new Map());
    if (member === 191) {
      if (idx < 0 || idx > 3) return 0;
      return (
        map.get(idx) ??
        Number(
          configIntPrefix(
            state.game.config.get(`CONFIG.OBJECT_DISP.${String(idx).padStart(3, '0')}.ONOFF`),
            0,
          ) !== 0,
        )
      );
    }
    if (idx >= 0 && idx <= 3) {
      if (member === 189) map.set(idx, Number(Boolean(n(1))));
      else map.delete(idx);
    }
    return 0;
  }
  if (member === 164 || member === 165 || member === 166) {
    // 1.1.141.3 0x56cfba..0x56d03a & 0x619820: global_extra_mode (+0x188), default CONFIG.GLOBAL_EXTRA_MODE.%03d.MODE.
    const idx = n(0) | 0;
    const map = (state.localExtraModes ??= new Map());
    if (member === 166) {
      if (idx < 0 || idx > 3) return 0;
      const configured = state.game.config.get(
        `CONFIG.GLOBAL_EXTRA_MODE.${String(idx).padStart(3, '0')}.MODE`,
      );
      return map.get(idx) ?? (Number.parseInt(configured ?? '0', 10) || 0);
    }
    if (idx >= 0 && idx <= 3) {
      if (member === 164) map.set(idx, n(1) | 0);
      else map.delete(idx);
    }
    return 0;
  }
  if (member === 311 || member === 312 || member === 313) {
    // 1.1.141.3 0x56cc89..0x56ccbe & 0x619720: mouse_cursor_hide_onoff (+0x14c), default CONFIG.MOUSE_CURSOR_HIDE_ONOFF.
    if (member === 313) {
      // Native 0x56ccbe get (+0x14c); loader stores setne(%d) (0x69b2e7).
      return Number(
        state.mouseCursorHideEnabled ??
          configIntPrefix(state.game.config.get('CONFIG.MOUSE_CURSOR_HIDE_ONOFF'), 0) !== 0,
      );
    }
    state.mouseCursorHideEnabled = member === 311 ? Boolean(n(0)) : undefined;
    return 0;
  }
  if (member === 317 || member === 318 || member === 319) {
    // 1.1.141.3 0x56ccd8..0x56cd09 & 0x619720: mouse_cursor_hide_time (+0x150), default CONFIG.MOUSE_CURSOR_HIDE_TIME.
    if (member === 319) {
      // 1.1.141.3 loader stores the raw %d at +0xf84c (0x69b318) with preset
      // 5000 (0x695850), copied to script +0x150 by init at 0x56ccf3.
      return (
        state.mouseCursorHideTime ??
        configIntPrefix(state.game.config.get('CONFIG.MOUSE_CURSOR_HIDE_TIME'), 5000)
      );
    }
    state.mouseCursorHideTime = member === 317 ? n(0) | 0 : undefined;
    return 0;
  }
  // 1.1.141.3 0x56d9a5/0x56d9d6: both getters bound idx against the
  // SYSTEM.EXTRA_INT_VALUE.CNT field (cfg+0x194; see systemExtraValueCount).
  if (member === 330) {
    const idx = n(0) | 0;
    if (idx < 0 || idx >= systemExtraValueCount(state)) return 0;
    return (
      Number.parseInt(
        state.game.config.get(`SYSTEM.EXTRA_INT_VALUE.${String(idx).padStart(3, '0')}`) ?? '0',
        10,
      ) || 0
    );
  }
  if (member === 331) {
    const idx = n(0) | 0;
    if (idx < 0 || idx >= systemExtraValueCount(state)) return '';
    const raw = state.game.config.get(`SYSTEM.EXTRA_STR_VALUE.${String(idx).padStart(3, '0')}`);
    return raw?.match(/"([^"]*)"/)?.[1] ?? '';
  }
  if (member !== undefined && member >= 336 && member <= 339) {
    // 1.1.141.3 0x56bef2..0x56c017: msg_back entry namae(336), msg(337), has_koe(338), has_load(339).
    const idx = n(0) | 0;
    const entry = idx >= 0 ? state.backlog[idx] : undefined;
    if (member === 336) return entry?.name ?? '';
    if (member === 337) return entry ? entry.text.map((f) => f.text).join('') : '';
    if (member === 338) return Number(Boolean(entry && entry.voices.length > 0));
    return Number(Boolean(entry && state.historyPoints.has(entry)));
  }
  // Unified addressing via save-slots.ts: the same %d/range counts as
  // siglusSaveCount (loader 0x69cc29) instead of a configIntPrefix copy,
  // with the total bound of getter 0x6b2360 (0x6b23bf).
  const saveSlotState = state as unknown as SiglusSaveSlotState<SiglusSyscomSave, unknown>;
  const unifiedSlot = (absRaw: number): [Map<number, SiglusSyscomSave>, number] | undefined =>
    siglusUnifiedSlot(saveSlotState, absRaw);
  const quickUnifiedSlot = (rel: number): [Map<number, SiglusSyscomSave>, number] | undefined =>
    siglusQuickUnifiedSlot(saveSlotState, rel);
  const quickSlotAt = (rel: number): SiglusSyscomSave | undefined =>
    siglusQuickSlotAt(saveSlotState, rel);
  if (member === 69 || member === 169)
    return Number(Boolean(member === 69 ? saveSlotOf(state, n(0)) : quickSlotAt(n(0))));
  if (member === 79 || member === 170)
    return newestSlotOf(
      state,
      member === 79 ? state.saves : state.quickSaves,
      n(0),
      args.length > 1 ? n(1) : Infinity,
      member === 79 ? 0 : saveCountOf(state, 'SAVE.CNT', 10, 10000),
    );
  const slot = saveSlotOf(state, n(0));
  const quick = quickSlotAt(n(0));
  if (member === 78 || member === 179) return (member === 78 ? slot : quick)?.title ?? '';
  if (member === 320) return slot ? (slot.appendDir ?? state.game.appendDir ?? '') : '';
  if (member === 321) return slot ? (slot.appendName ?? state.game.appendName ?? '') : '';
  // 1.1.141.3 0x56bd71 / 0x56bdbe: quick-save append_dir (+0x28) / append_name (+0x228).
  if (member === 322) return quick ? (quick.appendDir ?? state.game.appendDir ?? '') : '';
  if (member === 323) return quick ? (quick.appendName ?? state.game.appendName ?? '') : '';
  if (member === 180 || member === 181) {
    const save = member === 180 ? slot : quick;
    if (save) {
      const addr = member === 180 ? unifiedSlot(n(0)) : quickUnifiedSlot(n(0));
      if (addr) await writeSlotOf(state, addr[0], addr[1], {...save, comment: s(1)});
    }
    return 0;
  }
  if (member === 131 || member === 132) return (member === 131 ? slot : quick)?.comment ?? '';
  if (member === 129 || member === 130 || member === 324 || member === 325) {
    const message = (member === 129 || member === 324 ? slot : quick)?.message;
    return (message?.text.map(({text}) => text).join('') ?? '').replace(/[\r\n]+/g, '');
  }
  if (
    member !== undefined &&
    ((member >= 70 && member <= 77) || (member >= 171 && member <= 178))
  ) {
    const save = member <= 77 ? slot : quick;
    if (save?.timestamp === undefined) return 0;
    const date = new Date(save.timestamp);
    return [
      date.getFullYear(),
      date.getMonth() + 1,
      date.getDate(),
      date.getDay(),
      date.getHours(),
      date.getMinutes(),
      date.getSeconds(),
      date.getMilliseconds(),
    ][member - (member <= 77 ? 70 : 171)]!;
  }
  if (member === 19 || member === 65) {
    // Native 0x56be5d/0x56becf -> 0x662330: quick_del adds SAVE.CNT and
    // bounds-checks 0 <= abs < SAVE.CNT + QUICK_SAVE.CNT + END_SAVE.CNT.
    const addr = member === 19 ? unifiedSlot(n(0)) : quickUnifiedSlot(n(0));
    if (!addr) return 0;
    const [slots, index] = addr;
    if (!slots.has(index)) return 0;
    await updateSlotsOf(state, [[slots, index, undefined]]);
    return 1;
  }
  if (member === 22 || member === 66) {
    // 1.1.141.3 0x56be3f/0x56bea2 -> 0x662780 swaps any two distinct in-bounds
    // indices in the unified slot space (quick_swap adds SAVE.CNT to both).
    const firstAddr = member === 22 ? unifiedSlot(n(0)) : quickUnifiedSlot(n(0));
    const secondAddr = member === 22 ? unifiedSlot(n(1)) : quickUnifiedSlot(n(1));
    if (!firstAddr || !secondAddr) return 0;
    const [slots, first] = firstAddr;
    const [other, second] = secondAddr;
    if (slots === other && first === second) return 0;
    const source = slots.get(first);
    const target = other.get(second);
    if (!source && !target) return 0;
    await updateSlotsOf(state, [
      [slots, first, target],
      [other, second, source],
    ]);
    return 1;
  }
  if (member === 67 || member === 128) {
    // 1.1.141.3 0x56be21/0x56be75 -> 0x6624f0 copies across the unified slot
    // space with 0 <= abs < total bounds (quick_copy adds SAVE.CNT to both).
    const srcAddr = member === 67 ? unifiedSlot(n(0)) : quickUnifiedSlot(n(0));
    const dstAddr = member === 67 ? unifiedSlot(n(1)) : quickUnifiedSlot(n(1));
    if (!srcAddr || !dstAddr) return 0;
    const [srcSlots, srcIndex] = srcAddr;
    const [dstSlots, dstIndex] = dstAddr;
    if (srcSlots === dstSlots && srcIndex === dstIndex) return 0;
    const save = srcSlots.get(srcIndex);
    if (!save) return 0;
    await writeSlotOf(state, dstSlots, dstIndex, save);
    return 1;
  }
  if (member === 249 || member === 18) {
    // Native leaves 0x66bc70/0x66bf30 read no SYSCOMMENU bytes: only the
    // snapshot stack ([0xae1aac]+0x98 vs +0x9c, 0x66bcb5/0x66bf87) gates the
    // write. Menu availability is the separate check op (255 / leaf 0x66bad0).
    if (!state.savePoint) return 0;
    // Native 0x56ad88 -> 0x66bc70 (save) & 0x56adf1 -> 0x66bf30 (quick_save,
    // adds SAVE.CNT at 0x66bf7f) both check 0 <= abs < total in 0x660cf0.
    const addr = member === 249 ? unifiedSlot(n(0)) : quickUnifiedSlot(n(0));
    if (!addr) return 0;
    const [slots, index] = addr;
    // Native prompt gate (0x66bf95-0x66bfef, twin 0x66bcc3+): caller
    // passes EDX=(arg1!=0) (0x56ad95/0x56ae0b); leaf additionally
    // requires the +0x19b confirmation flag and an existing regular
    // file. Declining returns 0 before the write and before SE.004.
    if (
      n(1) &&
      state.dialogConfirmEnabled &&
      slots.get(index) &&
      state.saveOverwriteConfirm &&
      !(await state.saveOverwriteConfirm(index))
    )
      return 0;
    await writeSlotOf(state, slots, index, {
      ...state.savePoint,
      timestamp: Date.now(),
      comment: slots.get(index)?.comment,
    });
    state.root.dataset.savedPage = String(state.pages);
    // Both save commands play SE.004 when the sound flag is set.
    if (n(2)) await playSystemSoundOf(state, 4);
    return 1;
  }
  if (member === 256 || member === 20) {
    const save = member === 256 ? slot : quick;
    if (save) {
      // Native tnm_syscom_load (0x66be60) & tnm_syscom_quick_load (0x66c150)
      // read no SYSCOMMENU bytes; after the unified exist check (0x6b24c0)
      // arg1 prompts cfg+0x1476c via 0x61ab30 when set with the +0x19b
      // dialog flag (0x66beb3/0x66c1b2), and IDNO (7) cancels before the
      // wipe queue, SE.005, and the load queue. args[2] (se_flag) plays
      // SE.005 ([ebp+8] at 0x66bf04/0x66c203); args[3] (wipe_flag) queues
      // LOAD.WIPE ([ebp+0xc] at 0x66beea / 0x66c1e9).
      if (
        n(1) &&
        state.dialogConfirmEnabled &&
        state.loadConfirm &&
        !(await state.loadConfirm())
      )
        return 0;
      state.pendingLoadSound = Boolean(n(2));
      state.pendingLoadWipe = args.length >= 4 && Boolean(n(3));
      if (state.systemCallActive) {
        state.selectedSave = save;
        state.vm.returnFromHostScene();
      } else loadSaveOf(state, save);
    }
    return 0;
  }
  for (const [index, [set, reset, get]] of filterCommands.entries()) {
    if (member === get) return state.filterColor[index]!;
    if (member === set || member === reset) {
      // 0x56cd1f/0x56cd45/0x56cd6b/0x56cd91 pass the raw int32 arg through
      // clamp leaf 0x54ef90 [0..255] and store the low byte.
      const value =
        member === set
          ? Math.max(0, Math.min(255, n(0) | 0))
          : state.filterDefaults[index]!;
      if (value !== state.filterColor[index]) {
        state.filterColor[index] = value;
        state.display.setMessageFilter(state.filterColor);
        persistOptionsOf(state);
      }
      return 0;
    }
  }
  for (const [option, set, reset, get] of systemOptions) {
    if (member === get) return Number(systemOptionOf(state, option));
    if (member === set || member === reset) {
      // 0x56d2eb setne(arg), 0x56d310 get; reset 0x56d302 forces byte 0
      // for PLAY_SILENT_SOUND, while resets 111/114/117/120/123/126 copy
      // their Gameexe CONFIG.*.ONOFF bytes (e.g. 0x56d0dc/0x56d12b).
      const resetValue: boolean | undefined =
        option === 'PLAY_SILENT_SOUND_ONOFF' ? false : undefined;
      setSystemOptionOf(
        state,
        option,
        member === set ? Boolean(n(0)) : resetValue,
      );
      return 0;
    }
  }
  if (member === 48) return state.playback.messageSpeed;
  if (member === 50) return Number(state.playback.messageNowait);
  if (member === 46 || member === 47) {
    setPlaybackOptionOf(
      state,
      'messageSpeed',
      member === 46
        ? Math.max(0, Math.min(playbackLimits.messageSpeed, n(0)))
        : state.playbackDefaults.messageSpeed,
    );
    return 0;
  }
  if (member === 49 || member === 107) {
    setPlaybackOptionOf(
      state,
      'messageNowait',
      member === 49 ? Boolean(n(0)) : state.playbackDefaults.messageNowait,
    );
    return 0;
  }
  for (const [kind, set, reset, get] of soundLevels) {
    if (member === get) return state.audio.level(kind);
    if (member === set || member === reset) {
      state.audio.setLevel(kind, member === set ? n(0) : undefined);
      // Native volume refresh 0x682050 re-sends the MOV slot to a
      // playing movie via 0x5db3f0 (Pillar2 #503).
      if (kind === 'ALL' || kind === 'MOV') applyMovieVolumeOf(state);
      return 0;
    }
  }
  for (const [kind, set, reset, get] of soundSwitches) {
    if (member === get) return Number(state.audio.enabled(kind));
    if (member === set || member === reset) {
      state.audio.setEnabled(kind, member === reset ? undefined : Boolean(n(0)));
      return 0;
    }
  }
  if (member === 182 || member === 185) {
    // Native 0x568857 offsets quick slots into the shared range used at 0x652bb0.
    const addr = member === 185 ? quickUnifiedSlot(n(0)) : unifiedSlot(n(0));
    if (!addr) return 0;
    const [slots, slotIndex] = addr;
    const listRef = args[1];
    // Native 0x56b64d/0x56b669 (182): ofs stored unclamped, passed raw as
    // ofs+i to element leaf 0x560da0 (0x56b6e7) which rejects negative/OOB.
    const ofs = n(2) | 0;
    const cnt = Math.max(0, Math.min(256, n(3)));
    const existing = slots.get(slotIndex);
    if (existing && Array.isArray(listRef)) {
      const values = state.vm.readIntList(listRef as readonly number[], ofs, cnt);
      const custom = [...(existing.customValues ?? [])];
      for (let i = 0; i < values.length; i++) custom[i] = values[i]!;
      await writeSlotOf(state, slots, slotIndex, {...existing, customValues: custom});
    }
    return 0;
  }
  if (member === 183 || member === 184) {
    // Native 0x56b57e (save) / 0x56bba5 (quick_save): leaves destination alone if slot missing.
    // ofs is likewise unclamped (0x56bbe8 resolve, 0x56bc67 leaf calls).
    const listRef = args[1];
    const ofs = n(2) | 0;
    const cnt = Math.max(0, Math.min(256, n(3)));
    const targetSave = member === 183 ? slot : quick;
    if (targetSave && Array.isArray(listRef)) {
      const custom = targetSave.customValues ?? [];
      const out = Array.from({length: cnt}, (_, i) => custom[i] ?? 0);
      state.vm.writeIntList(listRef as readonly number[], ofs, out);
    }
    return 0;
  }
  if (member === 207) {
    state.autoSkipEnabled = Boolean(n(0));
    return 0;
  }
  if (member === 228) {
    // Native tnm_syscom_return_to_sel (0x56a705 -> 0x66c8f0):
    // arg0=warning_flag prompts cfg+0x147fc via 0x61ab30 with no +0x19b
    // gate (test cl at 0x66c8fa); IDNO (7, cmp 0x66c90f) cancels before the
    // wipe queue and SE.007, leaving the selection stack untouched.
    // arg1=se_flag (SE.007 @ 0x66c94f), arg2=wipe_flag (LOAD.WIPE @ 0x66c92a).
    const target = state.selectionSaves.at(-1);
    if (!target) return 0;
    if (n(0) && state.returnSelConfirm && !(await state.returnSelConfirm())) return 0;
    state.selectionSaves.pop();
    state.pendingLoadWipe = args.length >= 3 && Boolean(n(2));
    if (n(1)) await playSystemSoundOf(state, 7);
    if (state.systemCallActive) {
      state.selectedSave = target;
      state.vm.returnFromHostScene();
    } else {
      loadSaveOf(state, target);
    }
    return 0;
  }
  if (member === 200) {
    state.readSkipEnabled = Boolean(n(0)) && readSkipAvailableOf(state);
    return 0;
  }
  if (member === 310) {
    // Native tnm_syscom_msg_back_load (0x56b0f7 -> 0x66c750):
    // arg0=confirm (bl=cl, prompt test at 0x66c7f2), arg1=se_flag (bh=dl,
    // SE.005 @ 0x66c8a2 via test bh at 0x66c897), arg2=wipe_flag
    // ([ebp+0x18] cmp at 0x66c87d).
    if (state.historyTarget) {
      // Native 1.1.141.3 0x66ac50: resolved snapshot == current
      // ([0xae19e8]) -> return without load/log (0x66ace6-0x66acf0);
      // dispatcher 0x6317c0 still returns 1 (0x632433) (Pillar2 #407).
      if (
        state.historyTargetPoint !== undefined &&
        state.historyTargetPoint === state.msgbackCurrentPoint
      ) {
        return 1;
      }
      // Native prompt gate (0x66c7f2-0x66c818): arg0 with the +0x19b
      // confirmation flag prompts cfg+0x1479c via 0x61ab30; IDNO (7, cmp
      // at 0x66c815) cancels to the leaf return 0, which the dispatcher
      // success tail 0x56db0f still reports as 1, before any wipe/SE/load.
      if (
        n(0) &&
        state.dialogConfirmEnabled &&
        state.loadConfirm &&
        !(await state.loadConfirm())
      )
        return 1;
      state.pendingLoadSound = Boolean(n(1));
      state.pendingLoadWipe = args.length >= 3 && Boolean(n(2));
      if (state.historyTargetPoint !== undefined) {
        state.msgbackCurrentPoint = state.historyTargetPoint;
      }
      if (state.systemCallActive) {
        state.selectedSave = state.historyTarget;
        state.vm.returnFromHostScene();
      } else {
        loadSaveOf(state, state.historyTarget);
      }
      return 1;
    }
    return 0;
  }
  if (member === 192) {
    // 1.1.141.3 0x56a669 -> 0x66b820 (open_msg_back): an empty backlog or the
    // script veto (+0x34e) returns before clearing the read-skip byte at
    // [0xae19e0]+0; a valid open clears read-skip/auto before showing the log.
    if (!state.backlog?.length || state.scriptMsgBackDisabled) return 0;
    state.readSkipEnabled = false;
    state.autoEnabled = false;
    await openHistoryOf(state);
    return 0;
  }
  if (member === 193) {
    // 1.1.141.3 0x56a673 -> 0x66b870 (close_msg_back): only an open history
    // view is closed; a stray close is a handled no-op.
    if (state.historyOpen) state.closeHistory?.();
    return 0;
  }
  if (member === 201) return Number(state.readSkipEnabled);
  if (member === 199) {
    // 1.1.141.3 0x56a9da converts signed accumulated milliseconds to five output refs.
    const time = totalPlayTimeOf(state);
    const parts = [
      time / 86_400_000n,
      (time / 3_600_000n) % 24n,
      (time / 60_000n) % 60n,
      (time / 1000n) % 60n,
      time % 1000n,
    ];
    for (const [index, part] of parts.entries()) {
      const ref = args[index];
      if (Array.isArray(ref))
        state.vm.assign(ref as readonly number[], Number(BigInt.asIntN(32, part)));
    }
    return 0;
  }
  if (member === 229) {
    // 1.1.141.3 0x56ac21 accepts day, hour, minute, second, and millisecond without clamping.
    state.playTimeBase =
      BigInt(n(0) | 0) * 86_400_000n +
      BigInt(n(1) | 0) * 3_600_000n +
      BigInt(n(2) | 0) * 60_000n +
      BigInt(n(3) | 0) * 1000n +
      BigInt(n(4) | 0);
    state.playTimeStartedAt = Math.trunc(siglusRealNow(state as unknown as SiglusClockState));
    persistPlayTimeOf(state);
    return 0;
  }
  if (member === 236) {
    // Native 0x649e80 resolves the scene name and starts a system call
    // at entry zero or the supplied index, with only int/string arguments.
    const scene = state.game.pack.sceneNames.find(
      (name) => name.toLowerCase() === s(0).toLowerCase(),
    );
    if (!scene) return 0;
    const values = args[2];
    const parameters = Array.isArray(values)
      ? values.filter((value) => typeof value === 'number' || typeof value === 'string')
      : [];
    await runSystemSceneOf(state, scene, n(1), parameters);
    return 1;
  }
  if (member === 288) {
    // 1.1.141.3 0x56a946 -> 0x66cb40: replay latest koe with replay jitan switch (+0x156 = voiceSpeedSwitches[2]).
    if (state.lastKoeNo >= 0) {
      const rate = state.voiceSpeedSwitches[2] ? state.voiceSpeedRate / 100 : 1;
      state.activeKoeNo = state.lastKoeNo | 0;
      state.activeKoeCharaNo = state.lastKoeChar | 0;
      state.activeKoeJitanFlag = state.voiceSpeedSwitches[2] ? 1 : 0;
      state.audio.voiceStart(
        state.lastKoeNo,
        'voice',
        state.lastKoeChar >= 0 ? state.lastKoeChar : undefined,
        undefined,
        rate,
      );
    }
    return 0;
  }
  // 1.1.141.3 0x56a950..0x56a9af: latest koe_no (+0x338), chara_no (+0x33c), check (>= 0), and clear (-1).
  if (member === 289) return state.lastKoeNo;
  if (member === 291) return state.lastKoeChar;
  if (member === 292) return Number(state.lastKoeNo >= 0);
  if (member === 293) {
    state.lastKoeNo = -1;
    state.lastKoeChar = -1;
    state.activeKoeNo = -1;
    state.activeKoeCharaNo = -1;
    state.activeKoeJitanFlag = 0;
    return 0;
  }
  // 1.1.141.3 0x56a9b4 / 0x56a9c7: current save-point title ([0xae1aa4]+0x40) and message ([0xae1aa4]+0x58).
  if (member === 294) return state.savePoint?.title ?? state.saveTitle ?? '';
  if (member === 295) {
    return (state.savePoint?.message?.text.map(({text}) => text).join('') ?? '').replace(
      /[\r\n]+/g,
      '',
    );
  }
  if (member === 221) {
    // 1.1.141.3 0x56a3c5 writes byte [0xae19e0]+0x2 = setne(arg) directly:
    // no HIDE_MWND gate, no read-skip/auto clear, no page wait/advance.
    const hidden = Boolean(n(0));
    state.userMessageHidden = hidden;
    state.display?.setMessageDisplayed(!hidden && !state.messageHidden);
    return 0;
  }
  if (member === 222) return Number(state.userMessageHidden);
  if (member === 148 || member === 149) {
    // 1.1.141.3 0x56c7fd: set_koe_mode keeps {0, 1, 2}, anything else stores 0.
    // 1.1.141.3 0x56c823: init_koe_mode copies cfg+0xf858 RAW (no {0,1,2}
    // re-clamp). That field is preset 0 at 0x695874 and never stored again
    // in 1.1.141.3 (the binary contains no KOE_MODE key string), so a real
    // Gameexe always inits to 0; plain states read the map key as the field.
    if (member === 149) {
      state.voiceMode = configIntPrefix(state.game?.config?.get('CONFIG.KOE_MODE'), 0);
    } else {
      const mode = n(0) | 0;
      state.voiceMode = mode === 0 || mode === 1 || mode === 2 ? mode : 0;
    }
    return 0;
  }
  if (member === 150) return state.voiceMode;
  if (member === 277 || member === 278) {
    state.audio.setSoundLevel(n(0), member === 277 ? n(1) : undefined);
    applyMovieVolumeOf(state);
    return 0;
  }
  if (member === 279) return state.audio.soundLevel(n(0));
  if (member === 280 || member === 281) {
    // 1.1.141.3 0x56c454/0x56c5d1: set/init sound_onoff(ch) for 0 <= ch < 32.
    state.audio.setSoundEnabled(n(0), member === 280 ? Boolean(n(1)) : true);
    return 0;
  }
  if (member === 282) return Number(state.audio.soundEnabled(n(0)));
  const chrkoeResult = executeSiglusChrkoeCommand(
    state as unknown as SiglusAudioDispatchState,
    member,
    args,
  );
  if (chrkoeResult !== undefined) return chrkoeResult;
  if (member === 96) return state.playback.voiceDuckLevel;
  if (member === 98) return Number(state.playback.voiceDuckEnabled);
  if (member === 94 || member === 95) {
    setPlaybackOptionOf(
      state,
      'voiceDuckLevel',
      member === 94
        ? Math.max(0, Math.min(playbackLimits.voiceDuckLevel, n(0)))
        : state.playbackDefaults.voiceDuckLevel,
    );
    applyVoiceDuckOf(state);
    return 0;
  }
  if (member === 97 || member === 106) {
    setPlaybackOptionOf(
      state,
      'voiceDuckEnabled',
      member === 97 ? Boolean(n(0)) : state.playbackDefaults.voiceDuckEnabled,
    );
    applyVoiceDuckOf(state);
    return 0;
  }
  if (member === 214) {
    state.autoEnabled = Boolean(n(0));
    return 0;
  }
  if (member === 215) return Number(state.autoEnabled);
  if (member === 53) return state.playback.autoCharacterWait;
  if (member === 56) return state.playback.autoMinimumWait;
  if (member === 51 || member === 52) {
    // Native reset 52 (0x56cc1b) loads cfg+0xf840 then jmps into the set tail
    // at 0x56cbfb, so the Gameexe value passes through the same [0..500]
    // clamp leaf 0x54ef90 as an explicit set (unlike message-speed reset 47
    // at 0x56cb75, which copies cfg+0xf838 raw).
    setPlaybackOptionOf(
      state,
      'autoCharacterWait',
      Math.max(
        0,
        Math.min(
          playbackLimits.autoCharacterWait,
          member === 51 ? n(0) : state.playbackDefaults.autoCharacterWait,
        ),
      ),
    );
    return 0;
  }
  if (member === 54 || member === 55) {
    // Native reset 55 (0x56cc65) likewise jmps to 0x56cc45: clamp [0..5000].
    setPlaybackOptionOf(
      state,
      'autoMinimumWait',
      Math.max(
        0,
        Math.min(
          playbackLimits.autoMinimumWait,
          member === 54 ? n(0) : state.playbackDefaults.autoMinimumWait,
        ),
      ),
    );
    return 0;
  }
  if (member === 152 || member === 162) {
    state.voiceSpeedRate = member === 152 ? Math.max(100, Math.min(300, n(0) | 0)) : 100;
    persistOptionsOf(state);
    return 0;
  }
  if (member === 163) return state.voiceSpeedRate;
  if (member !== undefined && member >= 153 && member <= 161) {
    const index = Math.trunc((member - 153) / 3);
    const op = (member - 153) % 3;
    if (op === 2) return Number(state.voiceSpeedSwitches[index]);
    state.voiceSpeedSwitches[index] = op === 0 ? Boolean(n(0)) : false;
    persistOptionsOf(state);
    return 0;
  }
  if (member === 269) {
    const endCount = saveCountOf(state, 'END_SAVE.CNT', 0, 1);
    const endSave = endCount > 0 ? state.endSaves.get(0) : undefined;
    if (!endSave) return 0;
    // Native tnm_syscom_end_load (0x66c480) reads no SYSCOMMENU bytes: arg0
    // prompts cfg+0x1476c via 0x61ab30 with the +0x19b gate (bl=cl at
    // 0x66c4d1, cmp byte +0x19b at 0x66c4da); IDNO (7, cmp 0x66c4f4) cancels
    // before the wipe queue and SE.005. arg1=se_flag (bh=dl, 0x66c529),
    // arg2=wipe_flag ([ebp+8] at 0x66c50f).
    if (n(0) && state.dialogConfirmEnabled && state.loadConfirm && !(await state.loadConfirm()))
      return 0;
    state.pendingLoadSound = Boolean(n(1));
    state.pendingLoadWipe = args.length >= 3 && Boolean(n(2));
    if (state.systemCallActive) {
      state.selectedSave = endSave;
      state.vm.returnFromHostScene();
    } else loadSaveOf(state, endSave);
    return 0;
  }
  if (member === 270) {
    // Native 0x56be0b: abs = arg0 + QUICK_SAVE.CNT (+0x14830) + SAVE.CNT
    // (+0x1482c, added at 0x56b7b0) through the unified exist leaf 0x65d000
    // (signed js fail at 0x65d003, total jle fail at 0x65d01e), so arg0=-1
    // probes the last quick slot and arg0=0 fails when END_SAVE.CNT=0.
    const addr = unifiedSlot(
      (saveCountOf(state, 'SAVE.CNT', 10, 10000) +
        saveCountOf(state, 'QUICK_SAVE.CNT', 3, 10000) +
        (n(0) | 0)) |
        0,
    );
    return Number(Boolean(addr && addr[0].has(addr[1])));
  }
  if (member === 271) {
    const endCount = saveCountOf(state, 'END_SAVE.CNT', 0, 1);
    // Native end_save leaf 0x66c370 reads no SYSCOMMENU bytes: the snapshot
    // stack ([0xae1aac]+0x98 vs +0x9c at 0x66c3b4) and the unified end index
    // SAVE+QUICK bounds inside 0x660cf0 gate the write.
    if (endCount <= 0 || !state.savePoint) return 0;
    // Native end_save leaf 0x66c370: arg0 is the overwrite-confirm flag
    // (EDX at 0x56ae6b); with the +0x19b dialog flag and an existing
    // end-save file it prompts via 0x61ab30 and IDNO (7, cmp at
    // 0x66c415) declines with return 0 before the write and SE.004.
    if (
      n(0) &&
      state.dialogConfirmEnabled &&
      state.endSaves.get(0) &&
      state.saveOverwriteConfirm &&
      !(await state.saveOverwriteConfirm(0))
    )
      return 0;
    await writeSlotOf(state, state.endSaves, 0, {...state.savePoint, timestamp: Date.now()});
    if (n(1)) await playSystemSoundOf(state, 4);
    return 1;
  }
  if (member !== undefined && member >= 272 && member <= 276) {
    // The inner-save receiver uses a separate, in-memory array (0x56aeaf–0x56b08b).
    const count = saveCountOf(state, 'INNER_SAVE.CNT', 0, 100);
    const index = n(0) | 0;
    const valid = index >= 0 && index < count;
    const save = valid ? state.innerSaves.get(index) : undefined;
    if (member === 272) {
      if (valid && state.savePoint) state.innerSaves.set(index, {...state.savePoint});
      return 1;
    }
    if (member === 273) {
      if (!save) return 0;
      // Native tnm_syscom_inner_load (0x66c560) reads no SYSCOMMENU bytes:
      // arg1 prompts cfg+0x1476c via 0x61ab30 with the +0x19b gate
      // (test dl at 0x66c5ac, cmp byte +0x19b at 0x66c5b5); IDNO (7,
      // cmp 0x66c5cf) returns 0 before the wipe queue and SE.005.
      // arg2=se_flag ([ebp+8] at 0x66c606), arg3=wipe_flag ([ebp+0xc] at 0x66c5ec).
      if (
        n(1) &&
        state.dialogConfirmEnabled &&
        state.loadConfirm &&
        !(await state.loadConfirm())
      )
        return 0;
      state.pendingLoadSound = Boolean(n(2));
      state.pendingLoadWipe = args.length >= 4 && Boolean(n(3));
      if (state.systemCallActive) {
        state.selectedSave = save;
        state.vm.returnFromHostScene();
      } else loadSaveOf(state, save);
      return 1;
    }
    if (member === 274) {
      const destination = n(1) | 0;
      if (valid && destination >= 0 && destination < count) {
        if (save) state.innerSaves.set(destination, save);
        else state.innerSaves.delete(destination);
      }
      return 1;
    }
    if (member === 275) return Number(Boolean(save));
    if (valid) state.innerSaves.delete(index);
    return 1;
  }
  if (member === 242) {
    // Native 0x56a882 -> leaf 0x66caa0: arg0 prompts (0x61ab30, IDNO=7
    // cancels at 0x66cad7); arg2 plays SE.004 (0x66cb02); then, when the
    // snapshot stack is nonempty (cmp at 0x66cb12), leaf 0x66c230 (cl=1)
    // writes the end slot at unified SAVE+QUICK (ecx at 0x66c29f, bounds
    // inside 0x660cf0) before ending.
    if (n(0) && state.endGameConfirm && !(await state.endGameConfirm())) return 0;
    if (n(2)) await playSystemSoundOf(state, 4);
    if (
      state.savePoint &&
      saveCountOf(state, 'END_SAVE.CNT', 0, 1) > 0 &&
      typeof state.writeSlot === 'function'
    )
      await writeSlotOf(state, state.endSaves, 0, {...state.savePoint, timestamp: Date.now()});
    void disposeOf(state);
    return 0;
  }
  if (member === 235) {
    // Native tnm_syscom_return_to_menu (0x56a7a2 -> 0x66c9a0): arg0 prompts
    // cfg+0x147e4 via 0x61ab30 with no +0x19b gate (test cl at 0x66c9ce);
    // IDNO (7, cmp 0x66c9e3) cancels before the wipe queue, SE.006, and the
    // title transition. arg1=se_flag (SE.006 @ 0x66ca64); arg2=wipe_flag
    // queues LOAD.WIPE ([ebp+8] at 0x66ca3f).
    if (n(0) && state.returnMenuConfirm && !(await state.returnMenuConfirm())) return 0;
    state.pendingLoadWipe = args.length >= 3 && Boolean(n(2));
    if (n(1)) await playSystemSoundOf(state, 6);
    for (const active of state.pcmEvents.values()) active.cancel();
    state.pcmEvents.clear();
    state.frameActions.clear();
    state.frameActionCounters.clear();
    state.pendingButtonCalls.length = 0;
    state.lastSelectionMessage = '';
    // Nested modal/load targets must not survive into the title menu.
    state.selectedSave = undefined;
    state.historyTarget = undefined;
    state.historyTargetPoint = undefined;
    state.msgbackCurrentPoint = undefined;
    state.pendingLoadSound = false;
    // Native 0x6321f0 -> 0x5bb740: reinit G_excall and modal state on return_to_menu.
    await releaseSystemObjectsOf(state);
    state.activeGroups.clear();
    state.cancelGroups.clear();
    state.groupCancelSe.clear();
    state.backButtonGroups.clear();
    // Native 0x6321f0 -> 0x5bb740 zeroes per-group order/layer/cancel_priority
    // (+0x124/+0x128/+0x12c); a load clears the same live map.
    state.groupProps?.clear();
    state.decisions.clear();
    state.lastGroupResults.clear();
    state.groupHitNos.clear();
    state.groupPushedNos.clear();
    state.lastGroupActions.clear();
    state.display.syncObjectButtonGroups(state.activeGroups);
    state.timeStopped = false;
    state.userMessageHidden = false;
    state.messageHidden = false;
    state.mwndBtnTouchEnabled = true;
    state.mouseCursorNo = 0;
    state.scriptMouseCursorForceHidden = false;
    state.display.setScenePaused(false);
    state.display.setMessageDisplayed(true);
    state.display.stage.style.cursor = '';
    state.messageFilterFiles.clear();
    state.display.clearMessageFilterFiles();
    state.messageFrameFiles.clear();
    state.display.clearMessageFrameFiles();
    if (state.mwndWindowOverrides.get(state.display.messageWindow)?.waku)
      state.display.selectMessageWindow(state.display.messageWindow);
    state.mwndWindowOverrides.clear();
    state.display.closeMessage();
    state.pendingText = false;
    state.readSkipEnabled = state.autoSkipEnabled = state.autoEnabled = false;
    state.scriptMsgBackDisabled = false;
    state.scriptMsgBackDispOff = false;
    state.shortcutDisabled = false;
    state.scriptHideMwndDisabled = false;
    state.endMsgByKeyDisabled = false;
    state.scriptMessageNowait = false;
    state.scriptHistoryRecordingDisabled = state.scriptAutoSavePointDisabled = false;
    state.scriptKoeDontStopOn = state.scriptKoeDontStopOff = false;
    state.scriptMwndOpenAnimeForce = false;
    state.keyWaitDisabled = false;
    state.scriptFlag10 = false;
    state.skipTriggerArmed = state.skipTriggerFired = false;
    state.msgAsyncMode = state.msgAsyncModeOnce = false;
    state.msgAsyncMode377 = false;
    state.scriptAutoMode = false;
    state.scriptAutoModeMojiWait = state.scriptAutoModeMinWait = -1;
    state.scriptFlag96 = false;
    state.scriptBgmFade = false;
    state.audio.setScriptBgmFade?.(false);
    state.scriptFlag68 = state.scriptFlag69 = state.scriptFlag70 = false;
    state.scriptMouseCursorHideOnoff = state.scriptMouseCursorHideTime = -1;
    state.scriptMessageAnimationsDisabled = false;
    state.skipUnreadOverride = undefined;
    state.skipAllowed = true;
    state.mouseMoveByKeyDisabled = false;
    state.scriptFont = undefined;
    state.joypadModeOverride = -1;
    if (state.stageEffects?.size) {
      state.stageEffects.clear();
      applyScreenEffectsOf(state);
    }
    state.maskEvents?.clear();
    state.worldsByPage?.clear();
    state.btnSelItemsByPage?.clear();
    void state.display.restoreObjectMasks?.([]);
    state.display.endEffect?.();
    state.lastKoeNo = -1;
    state.lastKoeChar = -1;
    state.cgTableDisabled = false;
    state.savePoint = undefined;
    state.sceneCounters.clear();
    state.vm.returnToMenu();
    return 0;
  }
  if (member === 11 || member === 12) {
    // Native 0x56a10f/0x56a162: al_id selects the form (0=global byte,
    // 1=per-button signed-bounds-checked; >=2 no-op). The global toggle
    // never clears the per-button vector (gate reads both at 0x615f75).
    const positional = args.length - command.named.length;
    if (positional === 0) {
      state.messageButtonsEnabled = member === 11;
    } else if (positional === 1) {
      const id = n(0) | 0;
      if (id >= 0 && id < 256) {
        if (member === 11) state.disabledMessageButtons.delete(id);
        else state.disabledMessageButtons.add(id);
      }
    }
    return 0;
  }
  if (member === 286) {
    // 1.1.102.1 (0x5eddb0) allocates the mode-4 targets at the requested dimensions.
    const width = n(0) | 0;
    const height = n(1) | 0;
    state.captureSize =
      width > 0 && height > 0 && width * height <= 16_777_216 ? [width, height] : undefined;
    state.captureBuffer = undefined;
    return 0;
  }
  if (member === 287) {
    state.captureSize = undefined;
    state.captureBuffer = undefined;
    return 0;
  }
  if (member === 316) {
    if (state.objectsDirty) await renderObjectsOf(state);
    state.captureBuffer = await state.display.capturePng(n(0) | 0, n(1) | 0, {
      size: state.captureSize,
    });
    return 0;
  }
  if (member === 290) {
    // 1.1.102.1 (0x635c50 -> 0x5e7ca0) writes a translated stage PNG
    // to the capture folder. The browser owns that folder in game storage.
    const capture = await storeCaptureOf(
      state,
      `${s(2)}.png`,
      n(0) | 0,
      n(1) | 0,
      state.captureSize ? {size: state.captureSize} : undefined,
    );
    if (capture) state.captureBuffer = capture;
    return 0;
  }
  if (member === 327) {
    // 1.1.102.1 (0x63cd20) opens the host's picture-sharing dialog for this capture.
    if (state.shareCapture) {
      await state.configuration.shareCapture(
        state.shareCapture,
        state.game.config.get('TWITTER.INITIAL_TWEET_TEXT')?.split('"')[1] ?? '',
      );
      state.display.stage.focus({preventScroll: true});
    }
    return 0;
  }
  if (member === 314 || member === 315)
    return captureFileCommandOf(state, member, args, command.named ?? []);
  if (systemFlags.has(member!)) {
    if (member === 6 || member === 7) state.systemMenuEnabled = member === 6;
    if (member === 133 || member === 134) state.mwndBtnTouchEnabled = member === 133;
    return 0;
  }
}
